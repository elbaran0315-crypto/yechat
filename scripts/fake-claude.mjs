// A stand-in for the Claude Messages API, for exercising the app without spending money:
//   node scripts/fake-claude.mjs            (listens on 127.0.0.1:4010)
//   ANTHROPIC_BASE_URL=http://127.0.0.1:4010 ANTHROPIC_API_KEY=fake npm run dev
// It speaks just enough of the wire format (SSE streaming, JSON-schema output, usage)
// and logs the shape of every request, so the smoke test can check what the app sends.
// The question text picks the behaviour: "검색" → a search turn with a citation,
// "과부하" → 529 on the main model (the fallback then answers), "거절" → a refusal,
// "멈춤" → pause_turn once, then the rest of the answer.
import { createServer } from 'node:http';

const PORT = Number(process.env.FAKE_CLAUDE_PORT ?? 4010);
const requests = [];

const sse = (res, event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function lastUserText(body) {
  const users = body.messages.filter((message) => message.role === 'user');
  const last = users[users.length - 1];
  return (Array.isArray(last?.content) ? last.content : []).filter((block) => block.type === 'text').map((block) => block.text).join(' ');
}

async function streamText(res, index, text, citations) {
  sse(res, { type: 'content_block_start', index, content_block: citations ? { type: 'text', text: '', citations: [] } : { type: 'text', text: '' } });
  for (const citation of citations ?? []) sse(res, { type: 'content_block_delta', index, delta: { type: 'citations_delta', citation } });
  for (const piece of text.match(/.{1,6}/gsu) ?? []) {
    sse(res, { type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } });
    await sleep(15);
  }
  sse(res, { type: 'content_block_stop', index });
}

async function streamAnswer(res, body) {
  const question = lastUserText(body);
  const resumed = body.messages[body.messages.length - 1].role === 'assistant';
  const images = body.messages.flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((block) => block.type === 'image').length;
  const turn = body.messages.filter((message) => message.role === 'user').length;
  const searchAllowed = body.tool_choice?.type !== 'none';

  res.writeHead(200, { 'content-type': 'text/event-stream' });
  sse(res, {
    type: 'message_start',
    message: { id: 'msg_fake', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 900 + turn * 150, cache_creation_input_tokens: 200, cache_read_input_tokens: turn > 1 ? 800 : 0, output_tokens: 1 } },
  });
  sse(res, { type: 'ping' });

  if (question.includes('거절')) {
    sse(res, { type: 'message_delta', delta: { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' } }, usage: { output_tokens: 0 } });
    sse(res, { type: 'message_stop' });
    return res.end();
  }

  let index = 0;
  let searches = 0;
  if (!resumed) {
    sse(res, { type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } });
    sse(res, { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: '' } });
    sse(res, { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: `sig-turn-${turn}` } });
    sse(res, { type: 'content_block_stop', index });
    index += 1;
    await sleep(150);
  }

  if (question.includes('멈춤') && !resumed) {
    await streamText(res, index, '먼저 찾아볼게요. ');
    sse(res, { type: 'message_delta', delta: { stop_reason: 'pause_turn' }, usage: { output_tokens: 20 } });
    sse(res, { type: 'message_stop' });
    return res.end();
  }

  if (question.includes('검색') && searchAllowed) {
    const id = `srvtoolu_${turn}`;
    sse(res, { type: 'content_block_start', index, content_block: { type: 'server_tool_use', id, name: 'web_search', input: {} } });
    sse(res, { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: '{"query": "' } });
    sse(res, { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: '서울 날씨"}' } });
    sse(res, { type: 'content_block_stop', index });
    index += 1;
    await sleep(300);
    sse(res, {
      type: 'content_block_start',
      index,
      content_block: { type: 'web_search_tool_result', tool_use_id: id, content: [{ type: 'web_search_result', url: 'https://weather.example/seoul', title: '서울 날씨 예보', encrypted_content: 'ENCRYPTED', page_age: null }] },
    });
    sse(res, { type: 'content_block_stop', index });
    index += 1;
    searches = 1;
    await streamText(res, index, '검색해 보니 ');
    index += 1;
    await streamText(res, index, '오늘 서울은 **맑고** 낮 최고 12도예요.', [
      { type: 'web_search_result_location', url: 'https://weather.example/seoul', title: '서울 날씨 예보', encrypted_index: 'IDX', cited_text: '맑음, 최고 12도' },
    ]);
  } else {
    await streamText(res, index, `${resumed ? '이어서 답합니다. ' : ''}가짜 답변 ${turn}번입니다 (모델 ${body.model}, 사진 ${images}장, 검색 ${searchAllowed ? '가능' : '꺼짐'}).\n\n- 질문: ${question.slice(0, 80)}`);
  }

  sse(res, {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 120, ...(searches ? { server_tool_use: { web_search_requests: searches } } : {}) },
  });
  sse(res, { type: 'message_stop' });
  res.end();
}

function jsonAnswer(res, body) {
  const properties = body.output_config?.format?.schema?.properties ?? {};
  const output = {};
  if ('title' in properties) output.title = '가짜 제목';
  if ('memory' in properties) output.memory = '- 가짜 기억 한 줄\n- 사용자는 테스트 중';
  if ('handoff' in properties) output.handoff = '가짜 인계 요약: 지금까지 테스트 질문을 주고받았다.';
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ id: 'msg_fake_json', model: body.model, content: [{ type: 'text', text: JSON.stringify(output) }], stop_reason: 'end_turn', usage: { input_tokens: 400, output_tokens: 60 } }));
}

createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/_requests') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(requests));
  }
  if (req.method !== 'POST' || req.url !== '/v1/messages') {
    res.writeHead(404);
    return res.end();
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  // Shapes only — enough for the smoke test to verify what the app sent.
  requests.push({
    model: body.model,
    stream: body.stream === true,
    hasKey: Boolean(req.headers['x-api-key']),
    version: req.headers['anthropic-version'],
    cacheControl: body.cache_control ?? null,
    system: Array.isArray(body.system) ? body.system.map((block) => block.text).join('') : body.system,
    tools: body.tools ?? null,
    toolChoice: body.tool_choice ?? null,
    maxTokens: body.max_tokens,
    outputConfig: body.output_config ?? null,
    messages: body.messages.map((message) => ({
      role: message.role,
      blocks: (Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }]).map((block) =>
        block.type === 'image' ? { type: 'image', mediaType: block.source?.media_type, bytes: Math.round(((block.source?.data ?? '').length * 3) / 4) } : block,
      ),
    })),
  });
  if (!body.stream) return jsonAnswer(res, body);
  if (lastUserText(body).includes('과부하') && body.model.includes('opus')) {
    res.writeHead(529, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }));
  }
  await streamAnswer(res, body);
}).listen(PORT, '127.0.0.1', () => console.log(`fake Claude API on http://127.0.0.1:${PORT}`));
