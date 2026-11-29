import { blocksText, stripThinking, type ApiBlock, type ApiMessage } from '@/lib/chat/blocks';
import type { ChatConfig } from '@/lib/chat/config';
import { addUsage, NO_USAGE, type TokenUsage } from '@/lib/chat/pricing';
import { MessageAccumulator, SseParser, StreamError } from '@/lib/chat/sse';

// Calls the Claude Messages API directly with fetch (no SDK dependency), the same way
// YeBudgetBook does. Only server files import this — the API key never reaches the browser.

const API_VERSION = '2023-06-01';
// No data for this long means the connection is dead (the API sends pings while it works).
const IDLE_TIMEOUT_MS = 120_000;
// One answer, searches and thinking included.
const TOTAL_TIMEOUT_MS = 10 * 60_000;
const JSON_TIMEOUT_MS = 90_000;
// A long search turn can come back as `pause_turn`; it is resumed by sending it back.
const MAX_CONTINUATIONS = 3;

export class ClaudeCallError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    // true when another try (e.g. with the fallback model) might succeed
    readonly retryable: boolean,
    // What the failed attempt still cost, when the API reported it.
    readonly usage: TokenUsage = NO_USAGE,
    readonly model: string = '',
  ) {
    super(message);
  }
}

function headers(apiKey: string): Record<string, string> {
  return { 'x-api-key': apiKey, 'anthropic-version': API_VERSION, 'content-type': 'application/json' };
}

async function errorFromResponse(response: Response): Promise<{ type: string; message: string }> {
  try {
    const body = (await response.json()) as { error?: { type?: string; message?: string } };
    return { type: body.error?.type ?? '', message: body.error?.message ?? '' };
  } catch {
    return { type: '', message: '' }; // non-JSON error body
  }
}

const isRetryableStatus = (status: number) => status === 408 || status === 409 || status === 429 || status >= 500;

export interface TurnProgress {
  onText(text: string): void;
  onStatus(status: 'thinking' | 'searching' | 'writing', query?: string): void;
  // Text sent so far must be thrown away (the attempt failed and another follows).
  onReset(): void;
}

export interface TurnRequest {
  config: ChatConfig;
  system: string;
  messages: ApiMessage[];
  searchEnabled: boolean;
}

export interface TurnResult {
  content: ApiBlock[];
  model: string;
  stopReason: string;
  usage: TokenUsage;
}

function requestBody(request: TurnRequest, model: string, messages: ApiMessage[]) {
  const { config } = request;
  return {
    model,
    max_tokens: config.maxTokens,
    stream: true,
    // Automatic prompt caching: the breakpoint follows the end of the conversation, so
    // each question re-reads everything before it at the cache price (within 5 minutes).
    cache_control: { type: 'ephemeral' },
    system: [{ type: 'text', text: request.system }],
    messages,
    // The tool list never changes within a conversation — removing the tool when search is
    // switched off would change the request prefix, which breaks the prompt cache and
    // invalidates earlier thinking blocks. `tool_choice: none` switches it off instead.
    tools: [
      {
        type: config.searchTool,
        name: 'web_search',
        max_uses: config.searchMaxUses,
        user_location: { type: 'approximate', country: 'KR', timezone: 'Asia/Seoul' },
      },
    ],
    ...(request.searchEnabled ? {} : { tool_choice: { type: 'none' } }),
    ...(config.effort ? { output_config: { effort: config.effort } } : {}),
  };
}

// One streamed request. Resolves with whatever the API produced, including a
// `pause_turn` or `refusal` stop — the caller decides what those mean.
async function streamOnce(request: TurnRequest, model: string, messages: ApiMessage[], progress: TurnProgress): Promise<MessageAccumulator> {
  const { config } = request;
  const controller = new AbortController();
  const total = setTimeout(() => controller.abort(), TOTAL_TIMEOUT_MS);
  let idle: ReturnType<typeof setTimeout> | undefined;
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => controller.abort(), IDLE_TIMEOUT_MS);
  };
  const accumulator = new MessageAccumulator();
  try {
    touch();
    let response: Response;
    try {
      response = await fetch(`${config.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: headers(config.apiKey),
        body: JSON.stringify(requestBody(request, model, messages)),
        signal: controller.signal,
      });
    } catch (error) {
      throw new ClaudeCallError(`Claude API request failed: ${(error as Error).name}`, null, true, NO_USAGE, model);
    }
    if (!response.ok || !response.body) {
      const error = await errorFromResponse(response);
      throw new ClaudeCallError(
        `Claude API ${response.status} ${error.type} ${error.message}`.trim(),
        response.status,
        isRetryableStatus(response.status),
        NO_USAGE,
        model,
      );
    }

    const parser = new SseParser();
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        touch();
        for (const event of parser.push(decoder.decode(value, { stream: true }))) {
          const block = accumulator.apply(event);
          if (event.type === 'content_block_start' && block) {
            if (block.type === 'thinking' || block.type === 'redacted_thinking') progress.onStatus('thinking');
            else if (block.type === 'text') progress.onStatus('writing');
            else if (block.type === 'server_tool_use') progress.onStatus('searching');
          } else if (event.type === 'content_block_delta') {
            const delta = event.delta as { type?: string; text?: string };
            if (delta.type === 'text_delta' && delta.text) progress.onText(delta.text);
          } else if (event.type === 'content_block_stop' && block?.type === 'server_tool_use' && block.name === 'web_search') {
            const query = (block.input as { query?: unknown } | undefined)?.query;
            progress.onStatus('searching', typeof query === 'string' ? query : undefined);
          }
        }
      }
    } catch (error) {
      if (error instanceof ClaudeCallError) throw error;
      // An `error` event inside the stream (e.g. overloaded), or the connection dropped.
      const type = error instanceof StreamError ? error.errorType : (error as Error).name;
      throw new ClaudeCallError(`Claude stream failed: ${type}`, null, type !== 'invalid_request_error', accumulator.usage, model);
    }
    if (!accumulator.complete || !accumulator.stopReason) {
      throw new ClaudeCallError('Claude stream ended early', null, true, accumulator.usage, model);
    }
    return accumulator;
  } finally {
    clearTimeout(total);
    clearTimeout(idle);
  }
}

// A 400 that says an earlier thinking block no longer matches the conversation it was
// produced in. Should not happen (the app only ever appends), but a restored backup or a
// future change could cause it, and the conversation would otherwise be stuck for good.
function isThinkingMismatch(error: ClaudeCallError): boolean {
  return error.status === 400 && /thinking/i.test(error.message) && /signature|bound to|block/i.test(error.message);
}

// One answer on one model: resumes paused search turns, and adds up what every request cost.
async function runOnModel(request: TurnRequest, model: string, progress: TurnProgress): Promise<TurnResult> {
  let history = request.messages;
  let content: ApiBlock[] = [];
  let usage = NO_USAGE;
  let strippedThinking = false;
  for (let attempt = 0; ; attempt += 1) {
    const messages: ApiMessage[] = content.length > 0 ? [...history, { role: 'assistant', content }] : history;
    let step: MessageAccumulator;
    try {
      step = await streamOnce(request, model, messages, progress);
    } catch (error) {
      if (error instanceof ClaudeCallError && isThinkingMismatch(error) && !strippedThinking && content.length === 0) {
        strippedThinking = true;
        history = stripThinking(history);
        console.error(`chat: thinking blocks rejected, retrying without them (${error.message})`);
        continue;
      }
      if (error instanceof ClaudeCallError) {
        throw new ClaudeCallError(error.message, error.status, error.retryable, addUsage(usage, error.usage), model);
      }
      throw error;
    }
    usage = addUsage(usage, step.usage);
    content = [...content, ...step.content];
    const answeredBy = step.model || model;
    if (step.stopReason === 'pause_turn' && attempt < MAX_CONTINUATIONS) continue;
    if (step.stopReason === 'refusal') {
      // Safety classifiers declined (possibly after some text). Another model may answer.
      throw new ClaudeCallError(`Claude stop_reason refusal (${step.stopCategory ?? 'no category'})`, 200, true, usage, answeredBy);
    }
    if (step.stopReason !== 'end_turn' && step.stopReason !== 'max_tokens') {
      throw new ClaudeCallError(`Claude stop_reason ${step.stopReason}`, 200, true, usage, answeredBy);
    }
    if (step.stopReason === 'max_tokens') {
      // Cut off at the ceiling. Keep what ends in visible text; a dangling search call or a
      // lone thinking block at the tail could not be sent back on the next question.
      while (content.length > 0 && content[content.length - 1].type !== 'text') content = content.slice(0, -1);
      if (content.length === 0) throw new ClaudeCallError('Claude hit max_tokens before answering', 200, false, usage, answeredBy);
    }
    // Seen with the real API: a turn that wanted a tool it wasn't allowed ends "normally"
    // with only a thinking block. An answer with no words is a failed attempt, not an answer.
    if (blocksText(content).trim() === '') throw new ClaudeCallError('Claude returned no text', 200, true, usage, answeredBy);
    return { content, model: answeredBy, stopReason: step.stopReason as string, usage };
  }
}

export interface TurnOutcome {
  result: TurnResult | null;
  // Attempts that failed but may still have been billed.
  failures: ClaudeCallError[];
}

// Tries the main model, then the fallback. Never throws for API failures: the caller gets
// the answer (or null) plus every failed attempt, so their cost can be recorded too.
export async function runTurn(request: TurnRequest, models: string[], progress: TurnProgress): Promise<TurnOutcome> {
  const failures: ClaudeCallError[] = [];
  for (const model of models) {
    try {
      return { result: await runOnModel(request, model, progress), failures };
    } catch (error) {
      const callError =
        error instanceof ClaudeCallError ? error : new ClaudeCallError(`unexpected: ${(error as Error).name}`, null, false, NO_USAGE, model);
      failures.push(callError);
      // Logged without the key, the conversation or the model output.
      console.error(`chat turn failed (${model}): ${callError.message}`);
      progress.onReset();
      if (!callError.retryable) break;
    }
  }
  return { result: null, failures };
}

export interface JsonResult {
  output: unknown;
  usage: TokenUsage;
}

// A short non-streamed call whose answer is forced into a JSON schema (titles, summaries).
export async function callJson(options: {
  config: ChatConfig;
  model: string;
  system: string;
  text: string;
  schema: object;
  maxTokens?: number;
}): Promise<JsonResult> {
  const { config, model, system, text, schema } = options;
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: headers(config.apiKey),
      body: JSON.stringify({
        model,
        // Thinking counts toward max_tokens on current models; this is only a ceiling.
        max_tokens: options.maxTokens ?? 8000,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text }] }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
      }),
      signal: AbortSignal.timeout(JSON_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ClaudeCallError(`Claude API request failed: ${(error as Error).name}`, null, true, NO_USAGE, model);
  }
  if (!response.ok) {
    const error = await errorFromResponse(response);
    throw new ClaudeCallError(`Claude API ${response.status} ${error.type}`.trim(), response.status, isRetryableStatus(response.status), NO_USAGE, model);
  }
  const data = (await response.json()) as {
    content?: { type: string; text?: string }[];
    stop_reason?: string;
    usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
  };
  const usage: TokenUsage = {
    ...NO_USAGE,
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? 0,
    cacheWriteTokens: data.usage?.cache_creation_input_tokens ?? 0,
    cacheReadTokens: data.usage?.cache_read_input_tokens ?? 0,
  };
  // max_tokens / refusal can leave output that doesn't match the schema.
  if (data.stop_reason !== 'end_turn') throw new ClaudeCallError(`Claude stop_reason ${data.stop_reason}`, 200, true, usage, model);
  const outputText = data.content?.find((block) => block.type === 'text')?.text;
  try {
    return { output: JSON.parse(outputText ?? ''), usage };
  } catch {
    throw new ClaudeCallError('Claude output was not JSON', 200, true, usage, model);
  }
}
