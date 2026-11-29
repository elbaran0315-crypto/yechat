import type { ChatSource } from '@/lib/chat/types';

// Content blocks as the Messages API sends and accepts them. Deliberately loose: the app
// stores an assistant turn exactly as it arrived and sends it back unchanged, so block
// types it has never heard of (new server tools, thinking variants) must pass through.
export type ApiBlock = { type: string } & Record<string, unknown>;

export interface ApiMessage {
  role: 'user' | 'assistant';
  content: ApiBlock[];
}

// What the app stores for a user turn. Images are kept as a file reference (the bytes
// live in uploads/) and turned into base64 only when the request is built.
export type StoredUserBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; file: string }
  // "Today is …", added when the calendar day changed since the previous question, so the
  // system prompt can stay frozen. Sent to the API as text, hidden in the UI.
  | { type: 'date_note'; text: string };

const isString = (value: unknown): value is string => typeof value === 'string';

// The visible answer: every text block joined. Citations split one sentence across
// several blocks, so they join without a separator.
export function blocksText(blocks: ApiBlock[]): string {
  return blocks
    .filter((block) => block.type === 'text' && isString(block.text))
    .map((block) => block.text as string)
    .join('');
}

// Pages the answer cites, in first-cited order, without duplicates.
export function blocksSources(blocks: ApiBlock[]): ChatSource[] {
  const seen = new Map<string, ChatSource>();
  for (const block of blocks) {
    if (block.type !== 'text' || !Array.isArray(block.citations)) continue;
    for (const citation of block.citations as Record<string, unknown>[]) {
      if (!citation || !isString(citation.url) || !/^https?:\/\//i.test(citation.url)) continue;
      if (!seen.has(citation.url)) {
        seen.set(citation.url, { url: citation.url, title: isString(citation.title) && citation.title ? citation.title : citation.url });
      }
    }
  }
  return [...seen.values()];
}

export function searchQuery(block: ApiBlock): string | null {
  if (block.type !== 'server_tool_use' || block.name !== 'web_search') return null;
  const query = (block.input as { query?: unknown } | null | undefined)?.query;
  return isString(query) && query.trim() ? query.trim() : null;
}

export function blocksSearches(blocks: ApiBlock[]): string[] {
  return blocks.map(searchQuery).filter(isString);
}

// Recovery for "thinking block is bound to a different conversation" (a 400): the
// documented fix is to send the history once without any thinking blocks.
export function stripThinking(messages: ApiMessage[]): ApiMessage[] {
  return messages
    .map((message) =>
      message.role === 'assistant'
        ? { ...message, content: message.content.filter((block) => block.type !== 'thinking' && block.type !== 'redacted_thinking') }
        : message,
    )
    .filter((message) => message.content.length > 0);
}
