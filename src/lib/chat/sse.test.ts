import { describe, expect, it } from 'vitest';
import { blocksSearches, blocksSources, blocksText, stripThinking, type ApiBlock } from '@/lib/chat/blocks';
import { MessageAccumulator, SseParser, StreamError } from '@/lib/chat/sse';

const sse = (events: object[]) => events.map((event) => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join('');

// A search turn as the API streams it: thinking → search call → results → cited answer.
const SEARCH_TURN = [
  { type: 'message_start', message: { model: 'claude-opus-5-5', usage: { input_tokens: 2679, cache_creation_input_tokens: 0, cache_read_input_tokens: 1200, output_tokens: 3 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG123' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'ping' },
  { type: 'content_block_start', index: 1, content_block: { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"query": "서울 ' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '날씨"}' } },
  { type: 'content_block_stop', index: 1 },
  {
    type: 'content_block_start',
    index: 2,
    content_block: {
      type: 'web_search_tool_result',
      tool_use_id: 'srvtoolu_1',
      content: [{ type: 'web_search_result', url: 'https://weather.example/seoul', title: '서울 날씨', encrypted_content: 'ENC', page_age: null }],
    },
  },
  { type: 'content_block_stop', index: 2 },
  { type: 'content_block_start', index: 3, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 3, delta: { type: 'text_delta', text: '오늘 서울은 ' } },
  { type: 'content_block_stop', index: 3 },
  { type: 'content_block_start', index: 4, content_block: { type: 'text', text: '', citations: [] } },
  {
    type: 'content_block_delta',
    index: 4,
    delta: {
      type: 'citations_delta',
      citation: { type: 'web_search_result_location', url: 'https://weather.example/seoul', title: '서울 날씨', encrypted_index: 'IDX', cited_text: '맑음' },
    },
  },
  { type: 'content_block_delta', index: 4, delta: { type: 'text_delta', text: '맑아요.' } },
  { type: 'content_block_stop', index: 4 },
  {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { input_tokens: 10682, cache_creation_input_tokens: 300, cache_read_input_tokens: 1200, output_tokens: 510, server_tool_use: { web_search_requests: 1 } },
  },
  { type: 'message_stop' },
];

function accumulate(text: string, chunkSize: number): MessageAccumulator {
  const parser = new SseParser();
  const accumulator = new MessageAccumulator();
  for (let i = 0; i < text.length; i += chunkSize) {
    for (const event of parser.push(text.slice(i, i + chunkSize))) accumulator.apply(event);
  }
  return accumulator;
}

describe('MessageAccumulator', () => {
  it('rebuilds the message exactly, whatever the chunk boundaries', () => {
    for (const chunkSize of [1, 7, 64, 100_000]) {
      const result = accumulate(sse(SEARCH_TURN), chunkSize);
      expect(result.complete).toBe(true);
      expect(result.stopReason).toBe('end_turn');
      expect(result.model).toBe('claude-opus-5-5');
      expect(result.content).toEqual([
        { type: 'thinking', thinking: '', signature: 'SIG123' },
        { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: '서울 날씨' } },
        {
          type: 'web_search_tool_result',
          tool_use_id: 'srvtoolu_1',
          content: [{ type: 'web_search_result', url: 'https://weather.example/seoul', title: '서울 날씨', encrypted_content: 'ENC', page_age: null }],
        },
        { type: 'text', text: '오늘 서울은 ' },
        {
          type: 'text',
          text: '맑아요.',
          citations: [{ type: 'web_search_result_location', url: 'https://weather.example/seoul', title: '서울 날씨', encrypted_index: 'IDX', cited_text: '맑음' }],
        },
      ]);
    }
  });

  it('takes the final cumulative usage, including searches', () => {
    expect(accumulate(sse(SEARCH_TURN), 50).usage).toEqual({
      inputTokens: 10682,
      outputTokens: 510,
      cacheWriteTokens: 300,
      cacheReadTokens: 1200,
      webSearches: 1,
    });
  });

  it('keeps input counts from message_start when message_delta only has output', () => {
    const result = accumulate(
      sse([
        { type: 'message_start', message: { model: 'm', usage: { input_tokens: 25, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 15 } },
        { type: 'message_stop' },
      ]),
      30,
    );
    expect(result.usage).toMatchObject({ inputTokens: 25, outputTokens: 15, webSearches: 0 });
  });

  it('reports a refusal with its category', () => {
    const result = accumulate(
      sse([
        { type: 'message_start', message: { model: 'm', usage: { input_tokens: 5, output_tokens: 0 } } },
        { type: 'message_delta', delta: { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' } }, usage: { output_tokens: 0 } },
        { type: 'message_stop' },
      ]),
      1000,
    );
    expect(result.stopReason).toBe('refusal');
    expect(result.stopCategory).toBe('cyber');
    expect(result.content).toEqual([]);
  });

  it('throws on an error event in the stream', () => {
    expect(() => accumulate(sse([{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]), 1000)).toThrow(StreamError);
  });

  it('is incomplete when the stream stops before message_stop', () => {
    expect(accumulate(sse(SEARCH_TURN.slice(0, 10)), 1000).complete).toBe(false);
  });
});

describe('block helpers', () => {
  const content = accumulate(sse(SEARCH_TURN), 1000).content;

  it('joins text blocks split by citations', () => {
    expect(blocksText(content)).toBe('오늘 서울은 맑아요.');
  });

  it('lists each cited page once, http(s) only', () => {
    const extra: ApiBlock = {
      type: 'text',
      text: 'x',
      citations: [
        { type: 'web_search_result_location', url: 'https://weather.example/seoul', title: '서울 날씨' },
        { type: 'web_search_result_location', url: 'javascript:alert(1)', title: 'bad' },
        { type: 'web_search_result_location', url: 'https://b.example/', title: '' },
      ],
    };
    expect(blocksSources([...content, extra])).toEqual([
      { url: 'https://weather.example/seoul', title: '서울 날씨' },
      { url: 'https://b.example/', title: 'https://b.example/' },
    ]);
  });

  it('lists search queries', () => {
    expect(blocksSearches(content)).toEqual(['서울 날씨']);
  });

  it('strips thinking from assistant turns only and drops turns left empty', () => {
    const stripped = stripThinking([
      { role: 'user', content: [{ type: 'text', text: 'q' }] },
      { role: 'assistant', content },
      { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 's' }] },
    ]);
    expect(stripped).toHaveLength(2);
    expect(stripped[1].content.some((block) => block.type === 'thinking')).toBe(false);
    expect(stripped[1].content).toHaveLength(4);
  });
});
