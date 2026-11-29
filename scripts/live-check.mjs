// A short conversation against the REAL Claude API through the dev server — costs a few
// cents. Use after changing how requests are built (search on/off, notes, caching):
//   npm run dev            (with a real ANTHROPIC_API_KEY in .env.local)
//   node scripts/live-check.mjs
// Signs in as the first ALLOWED_EMAILS account, asks four questions that mix search on and
// off in one conversation, prints what came back, then deletes the conversation.
import { readFileSync } from 'node:fs';
import { encode } from 'next-auth/jwt';

const env = readFileSync('.env.local', 'utf8');
const secret = env.match(/^NEXTAUTH_SECRET=(.*)$/m)[1];
const email = env.match(/^ALLOWED_EMAILS=(.*)$/m)[1].split(',')[0].trim();
const cookie = `next-auth.session-token=${await encode({ token: { email }, secret })}`;
const BASE = process.env.SMOKE_BASE ?? 'http://localhost:3003';
const call = (path, init = {}) => fetch(BASE + path, { ...init, headers: { cookie, ...(init.headers ?? {}) } });

const created = await call('/api/conversations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
const id = (await created.json()).conversation.id;
let failures = 0;

const QUESTIONS = process.env.ONLY ? [[process.env.ONLY, 'on']] : [
  ['지금 몇시야?', 'on'],
  ['오늘 서울 날씨는 알수있어?', 'off'],
  ['그럼 검색해서 알려줘', 'on'],
  ['고마워. 방금 답을 한 줄로 줄여줘', 'off'],
];
for (const [text, search] of QUESTIONS) {
  const form = new FormData();
  form.set('text', text);
  form.set('search', search);
  const response = await call(`/api/conversations/${id}/messages`, { method: 'POST', body: form });
  const events = (await response.text()).split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const done = events.find((event) => event.type === 'done');
  const answer = done?.messages[1];
  const error = events.find((event) => event.type === 'error')?.error;
  if (!answer?.text.trim()) failures += 1;
  console.log(`[검색 ${search}] ${text}`);
  console.log(`  → ${response.status} 출처 ${answer?.sources.length ?? '-'}개, 검색어 ${JSON.stringify(answer?.searches ?? [])}, $${answer?.costUsd ?? '-'}${error ? `, 오류: ${error}` : ''}`);
  console.log(`  ${JSON.stringify(answer?.text.slice(0, 160) ?? '')}`);
}

// KEEP=1 leaves the conversation in the dev database for a closer look.
if (process.env.KEEP) console.log('남겨 둠:', id);
else console.log('정리:', (await call(`/api/conversations/${id}`, { method: 'DELETE' })).status);
console.log(failures === 0 ? '\n모든 질문에 답이 왔어요' : `\n답이 비어 있거나 실패한 질문 ${failures}개`);
process.exit(failures === 0 ? 0 : 1);
