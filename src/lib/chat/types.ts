// Shapes shared by the server routes and the browser. Nothing here touches the database
// or the API key, so client components may import it.

export interface ConversationView {
  id: string;
  title: string;
  turnCount: number;
  searchEnabled: boolean;
  excludeFromMemory: boolean;
  continuedFrom: string | null;
  lastMessageAt: string | null;
  createdAt: string;
  // An answer is being generated right now (possibly started from another tab or device).
  busy: boolean;
}

export interface ChatImage {
  url: string;
  thumbUrl: string;
  width: number;
  height: number;
}

export interface ChatSource {
  url: string;
  title: string;
}

export interface MessageView {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  images: ChatImage[];
  // Pages the answer cites (web search). Shown under the answer.
  sources: ChatSource[];
  // What was searched for, in order.
  searches: string[];
  model: string | null;
  costUsd: number;
  createdAt: string;
}

export type BudgetState = 'ok' | 'warn' | 'blocked';

export interface ChatStatus {
  enabled: boolean;
  turnLimit: number;
  monthUsd: number;
  budgetUsd: number;
  budgetState: BudgetState;
  todayCount: number;
  dailyLimit: number;
  isAdmin: boolean;
}

export interface MemoryView {
  id: number;
  content: string;
  conversationId: string | null;
  conversationTitle: string | null;
  updatedAt: string;
}

// One line of the NDJSON stream that POST /api/conversations/[id]/messages answers with.
export type StreamEvent =
  | { type: 'status'; status: 'thinking' | 'searching' | 'writing'; query?: string }
  | { type: 'text'; text: string }
  // Everything streamed so far for this answer is void (a retry on another model follows).
  | { type: 'reset' }
  | { type: 'done'; conversation: ConversationView; messages: MessageView[]; status: ChatStatus }
  | { type: 'title'; title: string }
  | { type: 'error'; error: string }
  // Sent every few seconds while nothing else is: keeps nginx (60s read timeout) and phone
  // networks from closing a connection that is only waiting for a long think or search.
  | { type: 'ping' };

export const MAX_IMAGES_PER_MESSAGE = 5;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_TEXT_LENGTH = 20_000;
export const MAX_TITLE_LENGTH = 60;
