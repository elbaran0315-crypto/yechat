import type { PoolClient } from 'pg';
import pool from '@/lib/db';
import { blocksSearches, blocksSources, blocksText, type ApiBlock, type ApiMessage, type StoredUserBlock } from '@/lib/chat/blocks';
import { isConversationId } from '@/lib/chat/ids';
import { readImageBase64, type StoredImage } from '@/lib/chat/images';
import { isBusy } from '@/lib/chat/inflight';
import { costUsd, type TokenUsage } from '@/lib/chat/pricing';
import type { ChatImage, ConversationView, MemoryView, MessageView } from '@/lib/chat/types';

// Every query takes the signed-in email and filters by it: conversations, memories and
// photos are private to the person who made them, even within the family.

interface ConversationRow {
  id: string;
  user_email: string;
  title: string;
  turn_count: number;
  system_prompt: string;
  continued_from: string | null;
  search_enabled: boolean;
  exclude_from_memory: boolean;
  last_message_at: Date | null;
  created_at: Date;
}

export interface Conversation extends ConversationView {
  systemPrompt: string;
}

const CONVERSATION_COLUMNS =
  'id, user_email, title, turn_count, system_prompt, continued_from, search_enabled, exclude_from_memory, last_message_at, created_at';

function toConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    title: row.title,
    turnCount: row.turn_count,
    searchEnabled: row.search_enabled,
    excludeFromMemory: row.exclude_from_memory,
    continuedFrom: row.continued_from,
    lastMessageAt: row.last_message_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    busy: isBusy(row.id),
    systemPrompt: row.system_prompt,
  };
}

export function toConversationView(conversation: Conversation): ConversationView {
  const { systemPrompt: _systemPrompt, ...view } = conversation;
  void _systemPrompt;
  return view;
}


// Conversations with at least one question, newest first. One that was opened but never
// used is not listed (and is cleaned up after a day).
export async function listConversations(email: string): Promise<ConversationView[]> {
  await pool.query(
    `DELETE FROM conversations WHERE user_email = $1 AND turn_count = 0 AND created_at < now() - interval '1 day'`,
    [email],
  );
  const { rows } = await pool.query<ConversationRow>(
    `SELECT ${CONVERSATION_COLUMNS} FROM conversations
     WHERE user_email = $1 AND turn_count > 0
     ORDER BY last_message_at DESC NULLS LAST, created_at DESC
     LIMIT 300`,
    [email],
  );
  return rows.map((row) => toConversationView(toConversation(row)));
}

export async function getConversation(email: string, id: string): Promise<Conversation | null> {
  if (!isConversationId(id)) return null;
  const { rows } = await pool.query<ConversationRow>(
    `SELECT ${CONVERSATION_COLUMNS} FROM conversations WHERE id = $1 AND user_email = $2`,
    [id, email],
  );
  return rows[0] ? toConversation(rows[0]) : null;
}

export async function createConversation(options: {
  email: string;
  systemPrompt: string;
  memorySnapshot: string;
  searchEnabled: boolean;
  excludeFromMemory?: boolean;
  title?: string;
  continuedFrom?: string;
}): Promise<Conversation> {
  const { rows } = await pool.query<ConversationRow>(
    `INSERT INTO conversations (user_email, system_prompt, memory_snapshot, search_enabled, exclude_from_memory, title, continued_from)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${CONVERSATION_COLUMNS}`,
    [
      options.email,
      options.systemPrompt,
      options.memorySnapshot,
      options.searchEnabled,
      options.excludeFromMemory ?? false,
      options.title ?? '',
      options.continuedFrom ?? null,
    ],
  );
  return toConversation(rows[0]);
}

export async function findContinuation(email: string, id: string): Promise<Conversation | null> {
  const { rows } = await pool.query<ConversationRow>(
    `SELECT ${CONVERSATION_COLUMNS} FROM conversations WHERE continued_from = $1 AND user_email = $2 ORDER BY created_at LIMIT 1`,
    [id, email],
  );
  return rows[0] ? toConversation(rows[0]) : null;
}

export async function updateConversation(
  email: string,
  id: string,
  patch: { title?: string; searchEnabled?: boolean; excludeFromMemory?: boolean },
): Promise<Conversation | null> {
  if (!isConversationId(id)) return null;
  const { rows } = await pool.query<ConversationRow>(
    `UPDATE conversations SET
       title = COALESCE($3, title),
       search_enabled = COALESCE($4, search_enabled),
       exclude_from_memory = COALESCE($5, exclude_from_memory),
       updated_at = now()
     WHERE id = $1 AND user_email = $2
     RETURNING ${CONVERSATION_COLUMNS}`,
    [id, email, patch.title ?? null, patch.searchEnabled ?? null, patch.excludeFromMemory ?? null],
  );
  // Switching "don't remember this conversation" on also forgets what was already kept.
  if (rows[0] && patch.excludeFromMemory === true) {
    await pool.query('DELETE FROM memories WHERE conversation_id = $1 AND user_email = $2', [id, email]);
    await pool.query('UPDATE conversations SET summarized_at = NULL WHERE id = $1', [id]);
  }
  return rows[0] ? toConversation(rows[0]) : null;
}

// Sets the title only while it is still empty, so an automatic title never overwrites
// one the person typed in the meantime.
export async function setTitleIfEmpty(id: string, title: string): Promise<boolean> {
  const result = await pool.query(`UPDATE conversations SET title = $2, updated_at = now() WHERE id = $1 AND title = ''`, [id, title]);
  return (result.rowCount ?? 0) > 0;
}

// Deletes the conversation with its messages and returns the photo files to remove.
export async function deleteConversation(email: string, id: string): Promise<string[] | null> {
  if (!isConversationId(id)) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const files = await client.query<{ path: string; thumb_path: string }>(
      `SELECT a.path, a.thumb_path FROM attachments a
       JOIN messages m ON m.id = a.message_id
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.id = $1 AND c.user_email = $2`,
      [id, email],
    );
    const deleted = await client.query('DELETE FROM conversations WHERE id = $1 AND user_email = $2', [id, email]);
    await client.query('COMMIT');
    if ((deleted.rowCount ?? 0) === 0) return null;
    return files.rows.flatMap((row) => [row.path, row.thumb_path]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ---- messages ----

interface MessageRow {
  id: string; // BIGSERIAL arrives as a string
  role: 'user' | 'assistant';
  content: ApiBlock[];
  model: string | null;
  cost_usd: string;
  created_at: Date;
}

interface AttachmentRow {
  message_id: string;
  path: string;
  thumb_path: string;
  width: number;
  height: number;
}

export interface StoredMessage {
  id: number;
  role: 'user' | 'assistant';
  content: ApiBlock[];
  model: string | null;
  costUsd: number;
  createdAt: string;
  images: ChatImage[];
}

const imageUrl = (name: string) => `/api/uploads/${name}`;

export async function listMessages(conversationId: string): Promise<StoredMessage[]> {
  const [messages, attachments] = await Promise.all([
    pool.query<MessageRow>(
      'SELECT id, role, content, model, cost_usd, created_at FROM messages WHERE conversation_id = $1 ORDER BY id',
      [conversationId],
    ),
    pool.query<AttachmentRow>(
      `SELECT a.message_id, a.path, a.thumb_path, a.width, a.height FROM attachments a
       JOIN messages m ON m.id = a.message_id WHERE m.conversation_id = $1 ORDER BY a.id`,
      [conversationId],
    ),
  ]);
  const byMessage = new Map<string, ChatImage[]>();
  for (const row of attachments.rows) {
    const list = byMessage.get(row.message_id) ?? [];
    list.push({ url: imageUrl(row.path), thumbUrl: imageUrl(row.thumb_path), width: row.width, height: row.height });
    byMessage.set(row.message_id, list);
  }
  return messages.rows.map((row) => ({
    id: Number(row.id),
    role: row.role,
    content: row.content,
    model: row.model,
    costUsd: Number(row.cost_usd),
    createdAt: row.created_at.toISOString(),
    images: byMessage.get(row.id) ?? [],
  }));
}

// What the browser gets: the readable parts only. Thinking signatures and the encrypted
// search results stay on the server.
export function toMessageView(message: StoredMessage): MessageView {
  const isAssistant = message.role === 'assistant';
  return {
    id: message.id,
    role: message.role,
    text: blocksText(message.content),
    images: message.images,
    sources: isAssistant ? blocksSources(message.content) : [],
    searches: isAssistant ? blocksSearches(message.content) : [],
    model: message.model,
    costUsd: message.costUsd,
    createdAt: message.createdAt,
  };
}

// A stored user turn → the blocks the API accepts (photos as base64, read from disk).
export async function expandUserContent(blocks: StoredUserBlock[]): Promise<ApiBlock[]> {
  const result: ApiBlock[] = [];
  for (const block of blocks) {
    if (block.type === 'image') {
      const data = await readImageBase64(block.file);
      if (data) result.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });
      else result.push({ type: 'text', text: '[첨부했던 사진 파일이 서버에 남아 있지 않음]' });
    } else {
      result.push({ type: 'text', text: block.text });
    }
  }
  return result;
}

export async function toApiMessages(messages: StoredMessage[]): Promise<ApiMessage[]> {
  const result: ApiMessage[] = [];
  for (const message of messages) {
    result.push({
      role: message.role,
      content: message.role === 'user' ? await expandUserContent(message.content as StoredUserBlock[]) : message.content,
    });
  }
  return result;
}

// ---- usage ledger ----

export type UsageKind = 'chat' | 'chat_failed' | 'title' | 'summary';

export async function recordUsage(
  event: { email: string; kind: UsageKind; model: string; usage: TokenUsage; conversationId?: string | null; conversationTitle?: string },
  client: Pick<PoolClient, 'query'> = pool,
): Promise<void> {
  await client.query(
    `INSERT INTO usage_events
       (user_email, kind, model, conversation_id, conversation_title, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, web_searches, cost_usd)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      event.email,
      event.kind,
      event.model,
      event.conversationId ?? null,
      event.conversationTitle ?? '',
      event.usage.inputTokens,
      event.usage.outputTokens,
      event.usage.cacheWriteTokens,
      event.usage.cacheReadTokens,
      event.usage.webSearches,
      costUsd(event.model, event.usage).toFixed(6),
    ],
  );
}

// Saves one finished exchange — the question, its photos, the answer, the counters and the
// ledger row — in a single transaction, so a conversation never holds a question without
// its answer (the API rejects two user turns in a row).
export async function saveExchange(options: {
  email: string;
  conversation: Conversation;
  userContent: StoredUserBlock[];
  images: StoredImage[];
  assistantContent: ApiBlock[];
  model: string;
  stopReason: string;
  usage: TokenUsage;
  searchEnabled: boolean;
}): Promise<void> {
  const { conversation, usage, model } = options;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user = await client.query<{ id: string }>(
      `INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', $2::jsonb) RETURNING id`,
      [conversation.id, JSON.stringify(options.userContent)],
    );
    for (const image of options.images) {
      await client.query(
        'INSERT INTO attachments (message_id, path, thumb_path, mime, width, height) VALUES ($1, $2, $3, $4, $5, $6)',
        [user.rows[0].id, image.path, image.thumbPath, image.mime, image.width, image.height],
      );
    }
    await client.query(
      `INSERT INTO messages
         (conversation_id, role, content, model, stop_reason, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, web_searches, cost_usd)
       VALUES ($1, 'assistant', $2::jsonb, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        conversation.id,
        JSON.stringify(options.assistantContent),
        model,
        options.stopReason,
        usage.inputTokens,
        usage.outputTokens,
        usage.cacheWriteTokens,
        usage.cacheReadTokens,
        usage.webSearches,
        costUsd(model, usage).toFixed(6),
      ],
    );
    await client.query(
      `UPDATE conversations SET turn_count = turn_count + 1, search_enabled = $2, last_message_at = now(), updated_at = now() WHERE id = $1`,
      [conversation.id, options.searchEnabled],
    );
    await recordUsage(
      { email: options.email, kind: 'chat', model, usage, conversationId: conversation.id, conversationTitle: conversation.title },
      client,
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ---- photos ----

// True when the file is a photo in one of this person's conversations.
export async function ownsUpload(email: string, filename: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM attachments a
     JOIN messages m ON m.id = a.message_id
     JOIN conversations c ON c.id = m.conversation_id
     WHERE c.user_email = $1 AND (a.path = $2 OR a.thumb_path = $2) LIMIT 1`,
    [email, filename],
  );
  return rows.length > 0;
}

// ---- memories ----

interface MemoryRow {
  id: string;
  content: string;
  conversation_id: string | null;
  conversation_title: string | null;
  updated_at: Date;
}

export async function listMemories(email: string): Promise<MemoryView[]> {
  const { rows } = await pool.query<MemoryRow>(
    `SELECT m.id, m.content, m.conversation_id, c.title AS conversation_title, m.updated_at
     FROM memories m LEFT JOIN conversations c ON c.id = m.conversation_id
     WHERE m.user_email = $1 ORDER BY m.updated_at DESC`,
    [email],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    content: row.content,
    conversationId: row.conversation_id,
    conversationTitle: row.conversation_title,
    updatedAt: row.updated_at.toISOString(),
  }));
}

// One memory per conversation: summarising again replaces the earlier text.
export async function saveMemory(email: string, conversationId: string, content: string): Promise<void> {
  await pool.query(
    `INSERT INTO memories (user_email, conversation_id, content) VALUES ($1, $2, $3)
     ON CONFLICT (conversation_id) DO UPDATE SET content = EXCLUDED.content, updated_at = now()`,
    [email, conversationId, content],
  );
}

export async function markSummarized(conversationId: string): Promise<void> {
  await pool.query('UPDATE conversations SET summarized_at = now() WHERE id = $1', [conversationId]);
}

export async function deleteMemory(email: string, id: number): Promise<boolean> {
  const result = await pool.query('DELETE FROM memories WHERE id = $1 AND user_email = $2', [id, email]);
  return (result.rowCount ?? 0) > 0;
}

export async function deleteAllMemories(email: string): Promise<void> {
  await pool.query('DELETE FROM memories WHERE user_email = $1', [email]);
}

// Conversations that went quiet without being summarised (or continued after the last
// summary). Oldest first, a few at a time.
export async function listStaleConversations(email: string, quietHours: number, limit: number): Promise<Conversation[]> {
  const { rows } = await pool.query<ConversationRow>(
    `SELECT ${CONVERSATION_COLUMNS} FROM conversations
     WHERE user_email = $1 AND turn_count > 0 AND NOT exclude_from_memory
       AND last_message_at < now() - make_interval(hours => $2)
       AND (summarized_at IS NULL OR summarized_at < last_message_at)
     ORDER BY last_message_at LIMIT $3`,
    [email, quietHours, limit],
  );
  return rows.map(toConversation);
}
