import type { ApiBlock } from '@/lib/chat/blocks';
import { NO_USAGE, type TokenUsage } from '@/lib/chat/pricing';

// Turns the Messages API's server-sent events back into the message they describe.
// Pure (no network), so the reassembly rules are unit-tested in sse.test.ts.

export interface SseEvent {
  type: string;
  [key: string]: unknown;
}

// Splits a text stream into SSE events. Feed it chunks as they arrive; it returns the
// events completed so far and keeps the unfinished tail.
export class SseParser {
  private buffer = '';

  push(chunk: string): SseEvent[] {
    this.buffer += chunk.replace(/\r\n/g, '\n');
    const events: SseEvent[] = [];
    let end: number;
    while ((end = this.buffer.indexOf('\n\n')) !== -1) {
      const raw = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const data = raw
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data) continue;
      try {
        const parsed = JSON.parse(data) as SseEvent;
        if (parsed && typeof parsed.type === 'string') events.push(parsed);
      } catch {
        // A malformed event is skipped; a missing piece shows up as an incomplete message.
      }
    }
    return events;
  }
}

interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  server_tool_use?: { web_search_requests?: number } | null;
}

export class StreamError extends Error {
  constructor(readonly errorType: string, message: string) {
    super(message);
  }
}

export class MessageAccumulator {
  model = '';
  stopReason: string | null = null;
  stopCategory: string | null = null;
  complete = false;
  private readonly blocks: ApiBlock[] = [];
  private readonly partialJson = new Map<number, string>();
  private rawUsage: RawUsage = {};

  // Applies one event. Returns the block the event belongs to (for progress display).
  apply(event: SseEvent): ApiBlock | null {
    switch (event.type) {
      case 'message_start': {
        const message = event.message as { model?: string; usage?: RawUsage } | undefined;
        this.model = message?.model ?? '';
        this.rawUsage = { ...message?.usage };
        return null;
      }
      case 'content_block_start': {
        const index = event.index as number;
        const block = structuredClone(event.content_block) as ApiBlock;
        this.blocks[index] = block;
        // Tool input arrives as JSON fragments; the start event only has a placeholder.
        if (block.type === 'server_tool_use' || block.type === 'tool_use') this.partialJson.set(index, '');
        return block;
      }
      case 'content_block_delta': {
        const index = event.index as number;
        const block = this.blocks[index];
        const delta = event.delta as { type?: string } & Record<string, unknown>;
        if (!block || !delta) return null;
        if (delta.type === 'text_delta') block.text = `${(block.text as string | undefined) ?? ''}${delta.text as string}`;
        else if (delta.type === 'thinking_delta') block.thinking = `${(block.thinking as string | undefined) ?? ''}${delta.thinking as string}`;
        else if (delta.type === 'signature_delta') block.signature = delta.signature;
        else if (delta.type === 'input_json_delta') this.partialJson.set(index, `${this.partialJson.get(index) ?? ''}${delta.partial_json as string}`);
        else if (delta.type === 'citations_delta') block.citations = [...((block.citations as unknown[] | null | undefined) ?? []), delta.citation];
        return block;
      }
      case 'content_block_stop': {
        const index = event.index as number;
        const block = this.blocks[index];
        const json = this.partialJson.get(index);
        if (block && json) block.input = JSON.parse(json);
        this.partialJson.delete(index);
        return block ?? null;
      }
      case 'message_delta': {
        const delta = event.delta as { stop_reason?: string | null; stop_details?: { category?: string | null } | null } | undefined;
        if (delta?.stop_reason) this.stopReason = delta.stop_reason;
        if (delta?.stop_details?.category) this.stopCategory = delta.stop_details.category;
        // Cumulative counts: later values replace earlier ones.
        this.rawUsage = { ...this.rawUsage, ...(event.usage as RawUsage | undefined) };
        return null;
      }
      case 'message_stop':
        this.complete = true;
        return null;
      case 'error': {
        const error = event.error as { type?: string; message?: string } | undefined;
        throw new StreamError(error?.type ?? 'error', error?.message ?? 'stream error');
      }
      default:
        return null; // ping and anything new
    }
  }

  get content(): ApiBlock[] {
    return this.blocks.filter(Boolean);
  }

  get usage(): TokenUsage {
    return {
      ...NO_USAGE,
      inputTokens: this.rawUsage.input_tokens ?? 0,
      outputTokens: this.rawUsage.output_tokens ?? 0,
      cacheWriteTokens: this.rawUsage.cache_creation_input_tokens ?? 0,
      cacheReadTokens: this.rawUsage.cache_read_input_tokens ?? 0,
      webSearches: this.rawUsage.server_tool_use?.web_search_requests ?? 0,
    };
  }
}
