// End-to-end smoke test against a running dev server and the fake Claude API. No browser,
// no Google login, no money spent. In three terminals:
//   node scripts/fake-claude.mjs
//   ANTHROPIC_BASE_URL=http://127.0.0.1:4010 ANTHROPIC_API_KEY=fake ADMIN_EMAILS=tester@example.com \
//     ALLOWED_EMAILS=tester@example.com,other@example.com CHAT_TURN_LIMIT=4 npm run dev
//   npm run smoke
// It signs its own session cookie with NEXTAUTH_SECRET from .env.local, and deletes the
// conversations it made. Uses the development database only.
import { readFileSync, existsSync } from 'node:fs';
import { encode } from 'next-auth/jwt';
import sharp from 'sharp';

const BASE = process.env.SMOKE_BASE ?? 'http://localhost:3003';
const FAKE = process.env.SMOKE_FAKE ?? 'http://127.0.0.1:4010';
const secret = readFileSync('.env.local', 'utf8').match(/^NEXTAUTH_SECRET=(.*)$/m)?.[1];
if (!secret) throw new Error('NEXTAUTH_SECRET not found in .env.local');

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? '  ok ' : 'FAIL '} ${name}${ok || !detail ? '' : ` — ${detail}`}`);
};

async function cookieFor(email) {
  const token = await encode({ token: { email, name: 'smoke', sub: email }, secret });
  return `next-auth.session-token=${token}`;
}
const tester = await cookieFor('tester@example.com');
const other = await cookieFor('other@example.com');

const call = (path, init = {}, cookie = tester) => fetch(`${BASE}${path}`, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
const json = async (path, init, cookie) => {
  const response = await call(path, init, cookie);
  return { status: response.status, body: await response.json().catch(() => null) };
};
const jsonBody = (value) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });

async function ask(id, text, { images = [], search = 'on' } = {}) {
  const form = new FormData();
  form.set('text', text);
  form.set('search', search);
  images.forEach((buffer, index) => form.append('images', new Blob([buffer], { type: 'image/png' }), `p${index}.png`));
  const response = await call(`/api/conversations/${id}/messages`, { method: 'POST', body: form });
  if (!response.ok) return { status: response.status, error: (await response.json().catch(() => null))?.error, events: [] };
  const events = (await response.text()).split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return {
    status: response.status,
    headers: response.headers,
    events,
    text: events.reduce((acc, event) => (event.type === 'reset' ? '' : event.type === 'text' ? acc + event.text : acc), ''),
    done: events.find((event) => event.type === 'done'),
    title: events.find((event) => event.type === 'title')?.title,
    error: events.find((event) => event.type === 'error')?.error,
  };
}
const fakeRequests = async () => (await fetch(`${FAKE}/_requests`)).json();
const lastStreamRequest = async () => (await fakeRequests()).filter((request) => request.stream).at(-1);

const photo = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#3b82f6' } }).png().toBuffer();
const created = [];

// ---- access ----
check('page redirects to login without a session', (await fetch(`${BASE}/`, { redirect: 'manual' })).status === 307);
check('API answers 401 without a session', (await fetch(`${BASE}/api/conversations`)).status === 401);
check('a write from another origin is refused', (await call('/api/conversations', { method: 'POST', headers: { origin: 'https://diary.yedhfamily.com' } })).status === 403);

const first = await json('/api/conversations');
check('list loads with status', first.status === 200 && first.body.status.enabled === true && first.body.status.turnLimit === 4, JSON.stringify(first.body?.status));
check('admin flag follows ADMIN_EMAILS', first.body.status.isAdmin === true && (await json('/api/conversations', {}, other)).body.status.isAdmin === false);

// ---- first question, with a photo ----
const { body: made } = await json('/api/conversations', { method: 'POST', ...jsonBody({ searchEnabled: true }) });
const id = made.conversation.id;
created.push(id);
check('an unused conversation is not listed', !(await json('/api/conversations')).body.conversations.some((item) => item.id === id));

const one = await ask(id, '안녕, 이 사진 뭐야?', { images: [photo] });
check('answer streams and completes', one.status === 200 && one.done && one.text.includes('가짜 답변 1번'), one.error ?? '');
check('stream is marked unbuffered for nginx', one.headers?.get('x-accel-buffering') === 'no');
check('done carries the saved question and answer', one.done?.messages.length === 2 && one.done.messages[0].role === 'user' && one.done.messages[1].text === one.text);
check('title is generated after the first exchange', one.title === '가짜 제목');
check('turn counter went up', one.done?.conversation.turnCount === 1);
const image = one.done?.messages[0].images[0];
check('photo is resized to 1568px', image?.width === 1568 && image?.height === 1045, JSON.stringify(image));
check('photo is served to its owner', (await call(image.url)).status === 200 && (await call(image.thumbUrl)).headers.get('content-type') === 'image/jpeg');
check('photo is hidden from another signed-in person', (await call(image.url, {}, other)).status === 404);
check('conversation is hidden from another person', (await json(`/api/conversations/${id}`, {}, other)).status === 404);

let sent = await lastStreamRequest();
check('request uses key, version, auto caching', sent.hasKey && sent.version === '2023-06-01' && sent.cacheControl?.type === 'ephemeral' && sent.model === 'claude-opus-5-5');
check('web search tool is declared with a use limit', sent.tools?.[0]?.type === 'web_search_20250305' && sent.tools[0].max_uses === 3 && sent.toolChoice === null);
check('photo goes out as base64 JPEG before the text', sent.messages[0].blocks[0].type === 'image' && sent.messages[0].blocks[0].mediaType === 'image/jpeg' && sent.messages[0].blocks[1].type === 'text');
const systemPrompt = sent.system;

// ---- second question: search, history replay ----
const two = await ask(id, '서울 날씨 검색 해줘');
check('search answer has sources and queries', two.done?.messages[1].sources[0]?.url === 'https://weather.example/seoul' && two.done.messages[1].searches[0] === '서울 날씨', JSON.stringify(two.done?.messages[1]));
check('search progress is streamed', two.events.some((event) => event.type === 'status' && event.status === 'searching' && event.query === '서울 날씨'));
sent = await lastStreamRequest();
check('history is replayed with the thinking block intact', sent.messages.length === 3 && sent.messages[1].blocks[0].type === 'thinking' && sent.messages[1].blocks[0].signature === 'sig-turn-1');
check('system prompt is byte-identical on the next turn', sent.system === systemPrompt);
check('the photo is re-sent with the same bytes', sent.messages[0].blocks[0].type === 'image' && sent.messages[0].blocks[0].bytes > 1000);

// ---- third: search off, overloaded main model → fallback ----
const three = await ask(id, '과부하 상황에서 검색', { search: 'off' });
check('fallback model answers when the main one is overloaded', three.done?.messages[1].model === 'claude-sonnet-5-5' && three.text.includes('검색 꺼짐'), three.error ?? three.text);
sent = await lastStreamRequest();
check('search off keeps the tool and sets tool_choice none', sent.toolChoice?.type === 'none' && sent.tools?.length === 1);
check('search results are replayed unchanged', sent.messages[3].blocks.some((block) => block.type === 'web_search_tool_result' && block.content[0].encrypted_content === 'ENCRYPTED'));
check('the off switch is remembered', three.done?.conversation.searchEnabled === false);

// ---- fourth: pause_turn; then the limit ----
const four = await ask(id, '멈춤 테스트');
check('a paused turn is resumed into one answer', four.done?.messages[1].text.startsWith('먼저 찾아볼게요. 이어서 답합니다.'), four.done?.messages[1].text);
check('limit reached after 4 questions', four.done?.conversation.turnCount === 4);
const five = await ask(id, '한 번 더');
check('a question past the limit is refused', five.status === 409, String(five.status));

// ---- continue in a new conversation ----
const cont = await json(`/api/conversations/${id}/continue`, { method: 'POST' });
const nextId = cont.body?.conversation?.id;
created.push(nextId);
check('continue makes a linked conversation', cont.status === 200 && cont.body.conversation.continuedFrom === id && cont.body.conversation.title === '가짜 제목 (이어서)', JSON.stringify(cont.body));
check('continue is idempotent', (await json(`/api/conversations/${id}/continue`, { method: 'POST' })).body.conversation.id === nextId);
const memories = await json('/api/memories');
check('the summary became a memory', memories.body.memories.length >= 1 && memories.body.memories.some((memory) => memory.conversationId === id && memory.content.includes('가짜 기억')));
check("another person's memories are separate", !(await json('/api/memories', {}, other)).body.memories.some((memory) => memory.conversationId === id));

const refused = await ask(nextId, '거절 당할 질문');
check('a refusal ends with a readable error', refused.error?.includes('답하지 않았어요') && !refused.done, JSON.stringify(refused.events.at(-1)));
check('nothing is saved for a refused question', (await json(`/api/conversations/${nextId}`)).body.messages.length === 0);

const six = await ask(nextId, '이어서 질문');
sent = await lastStreamRequest();
check('the new conversation starts from the handoff summary', six.done && sent.system.includes('가짜 인계 요약') && sent.messages.length === 1);
check('the continued conversation does not repeat its own memory', !sent.system.includes('가짜 기억'));

// A fresh conversation gets the memory snapshot.
const fresh = (await json('/api/conversations', { method: 'POST', ...jsonBody({}) })).body.conversation.id;
created.push(fresh);
await ask(fresh, '새 대화');
check('a new conversation carries remembered notes', (await lastStreamRequest()).system.includes('가짜 기억'));

// ---- settings, usage ----
const renamed = await json(`/api/conversations/${id}`, { method: 'PATCH', ...jsonBody({ title: '  바꾼   제목 ' }) });
check('rename trims and saves', renamed.body?.conversation.title === '바꾼 제목');
check('empty title is rejected', (await json(`/api/conversations/${id}`, { method: 'PATCH', ...jsonBody({ title: '  ' }) })).status === 400);
await json(`/api/conversations/${id}`, { method: 'PATCH', ...jsonBody({ excludeFromMemory: true }) });
check('"do not remember" also forgets', !(await json('/api/memories')).body.memories.some((memory) => memory.conversationId === id));

const usage = await json('/api/usage');
const kinds = Object.fromEntries((usage.body?.kinds ?? []).map((kind) => [kind.kind, kind.calls]));
check('usage report adds up', usage.status === 200 && usage.body.totalUsd > 0 && kinds.chat >= 6 && kinds.title >= 2 && kinds.summary >= 1, JSON.stringify(usage.body?.kinds));
check('usage lists conversations and users for the admin', usage.body.conversations.some((item) => item.id === id) && usage.body.users?.length >= 1);
check('non-admin sees no per-user list', (await json('/api/usage', {}, other)).body.users === null);
check('bad month falls back to the current one', (await json('/api/usage?month=nope')).body.month === usage.body.month);

// ---- cleanup ----
const before = usage.body.totalUsd;
for (const conversationId of created) await call(`/api/conversations/${conversationId}`, { method: 'DELETE' });
check('deleted conversation is gone', (await json(`/api/conversations/${id}`)).status === 404);
check('its photo file is removed', !existsSync(`uploads/${image.url.split('/').pop()}`) && (await call(image.url)).status === 404);
const after = await json('/api/usage');
check('usage survives deletion', Math.abs(after.body.totalUsd - before) < 1e-9 && after.body.conversations.some((item) => item.deleted));
await call('/api/memories', { method: 'DELETE' });
check('memories can be cleared', (await json('/api/memories')).body.memories.length === 0);

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
