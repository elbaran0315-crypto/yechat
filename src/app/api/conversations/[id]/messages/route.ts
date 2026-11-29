import { NextResponse, type NextRequest } from 'next/server';
import { runTurn, type TurnProgress } from '@/lib/chat/anthropic';
import { blocksText, type StoredUserBlock } from '@/lib/chat/blocks';
import { chatConfig, chatModels, type ChatConfig } from '@/lib/chat/config';
import { removeImages, storeImage, type StoredImage } from '@/lib/chat/images';
import { end, tryBegin } from '@/lib/chat/inflight';
import { generateTitle } from '@/lib/chat/memory';
import { hasUsage } from '@/lib/chat/pricing';
import { dateNote } from '@/lib/chat/prompt';
import {
  expandUserContent,
  getConversation,
  listMessages,
  recordUsage,
  saveExchange,
  toApiMessages,
  toConversationView,
  toMessageView,
  type Conversation,
} from '@/lib/chat/store';
import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_MESSAGE, MAX_TEXT_LENGTH, type StreamEvent } from '@/lib/chat/types';
import { getStatus } from '@/lib/chat/usage';
import { kstDateKey } from '@/lib/kst';
import { getAllowedEmail } from '@/lib/sessionEmail';

const fail = (status: number, error: string) => NextResponse.json({ error }, { status });
const HEARTBEAT_MS = 15_000;

// One question → one streamed answer. The response body is NDJSON (one StreamEvent per
// line). Nothing is saved until the answer is complete; then the question, its photos and
// the answer are stored together.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const config = chatConfig();
  if (!config.enabled) return fail(503, 'Claude 연결이 설정되어 있지 않아요');

  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');

  const conversation = await getConversation(email, (await params).id);
  if (!conversation) return fail(404, '대화를 찾을 수 없어요');
  if (conversation.turnCount >= config.turnLimit) {
    return fail(409, `이 대화는 질문 ${config.turnLimit}번을 다 썼어요. 요약하고 새 대화로 이어가 주세요`);
  }

  const status = await getStatus(config, email);
  if (status.budgetState === 'blocked') {
    return fail(429, `이번 달 예산($${config.monthlyBudgetUsd})을 다 썼어요. 다음 달에 다시 쓸 수 있어요`);
  }
  if (status.todayCount >= config.dailyLimit) {
    return fail(429, `질문은 하루에 ${config.dailyLimit}번까지예요. 내일 다시 시도해주세요`);
  }

  // ---- text + photos (at least one of them) ----
  const formData = await request.formData().catch(() => null);
  if (!formData) return fail(400, '잘못된 요청이에요');
  const rawText = formData.get('text');
  const text = typeof rawText === 'string' ? rawText.replace(/\r\n?/g, '\n').trim() : '';
  const files = formData.getAll('images').filter((value): value is File => value instanceof File);
  const searchEnabled = formData.get('search') !== 'off';
  if (text.length > MAX_TEXT_LENGTH) return fail(400, `질문은 ${MAX_TEXT_LENGTH.toLocaleString('ko-KR')}자까지 쓸 수 있어요`);
  if (text === '' && files.length === 0) return fail(400, '질문을 입력해주세요');
  if (files.length > MAX_IMAGES_PER_MESSAGE) return fail(400, `사진은 한 번에 ${MAX_IMAGES_PER_MESSAGE}장까지 보낼 수 있어요`);
  if (files.some((file) => file.size > MAX_IMAGE_BYTES)) return fail(400, '사진 한 장이 너무 커요');

  // One answer at a time per conversation: a double tap must not become two paid calls.
  const began = tryBegin(conversation.id, email);
  if (began === 'busy') return fail(409, '이 대화의 답변을 만드는 중이에요. 끝난 뒤 다시 보내주세요');
  if (began === 'too_many') return fail(429, '동시에 진행 중인 답변이 많아요. 끝난 뒤 다시 보내주세요');

  let images: StoredImage[] = [];
  try {
    try {
      for (const file of files) images.push(await storeImage(Buffer.from(await file.arrayBuffer())));
    } catch {
      await removeImages(images.flatMap((image) => [image.path, image.thumbPath]));
      images = [];
      end(conversation.id);
      return fail(400, '읽을 수 없는 사진이 있어요. JPEG나 PNG로 다시 골라주세요');
    }
  } catch (error) {
    end(conversation.id);
    throw error;
  }

  const userContent: StoredUserBlock[] = images.map((image) => ({ type: 'image', file: image.path }));
  if (text) userContent.push({ type: 'text', text });
  // The system prompt carries the day the conversation started and is never rebuilt, so
  // a question asked on a later day says what day it is now.
  const previousDay = kstDateKey(new Date(conversation.lastMessageAt ?? conversation.createdAt));
  if (previousDay !== kstDateKey()) userContent.push({ type: 'date_note', text: dateNote() });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // The reader may go away (phone locked, tab closed) while the answer is still being
      // written. The answer is paid for either way, so the work carries on and is saved;
      // the browser picks it up when it comes back.
      let open = true;
      const send = (event: StreamEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false;
        }
      };
      const heartbeat = setInterval(() => send({ type: 'ping' }), HEARTBEAT_MS);
      void answer({ config, email, conversation, text, userContent, images, searchEnabled, send })
        .catch((error) => {
          console.error(`chat answer crashed: ${(error as Error).name}`);
          send({ type: 'error', error: '답변을 만들지 못했어요. 잠시 후 다시 시도해주세요' });
        })
        .finally(() => {
          clearInterval(heartbeat);
          end(conversation.id);
          if (open) {
            try {
              controller.close();
            } catch {
              // already closed by the reader
            }
          }
        });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      // Tells nginx not to hold the stream back in its buffer.
      'X-Accel-Buffering': 'no',
    },
  });
}

async function answer(options: {
  config: ChatConfig;
  email: string;
  conversation: Conversation;
  text: string;
  userContent: StoredUserBlock[];
  images: StoredImage[];
  searchEnabled: boolean;
  send: (event: StreamEvent) => void;
}) {
  const { config, email, conversation, userContent, images, searchEnabled, send } = options;
  const imageFiles = images.flatMap((image) => [image.path, image.thumbPath]);
  let saved = false;
  try {
    const history = await toApiMessages(await listMessages(conversation.id));
    const messages = [...history, { role: 'user' as const, content: await expandUserContent(userContent) }];

    send({ type: 'status', status: 'thinking' });
    const progress: TurnProgress = {
      onText: (text) => send({ type: 'text', text }),
      onStatus: (status, query) => send({ type: 'status', status, query }),
      onReset: () => send({ type: 'reset' }),
    };
    const { result, failures } = await runTurn({ config, system: conversation.systemPrompt, messages, searchEnabled }, chatModels(config), progress);

    // Failed attempts can still be billed (tokens read before an error or a refusal).
    for (const failure of failures) {
      if (!hasUsage(failure.usage)) continue;
      await recordUsage({
        email,
        kind: 'chat_failed',
        model: failure.model || config.model,
        usage: failure.usage,
        conversationId: conversation.id,
        conversationTitle: conversation.title,
      }).catch(() => {});
    }

    if (!result) {
      const last = failures[failures.length - 1];
      const refused = last?.message.includes('refusal');
      const tooLong = last?.message.includes('max_tokens');
      send({
        type: 'error',
        error: refused
          ? 'Claude가 이 질문에는 답하지 않았어요. 질문을 바꿔서 다시 시도해주세요'
          : tooLong
            ? '답변이 너무 길어져 끝까지 만들지 못했어요. 질문을 나눠서 다시 시도해주세요'
            : last?.status === 429 || last?.status === 529
              ? 'Claude가 지금 많이 바빠요. 잠시 후 다시 시도해주세요'
              : '답변을 받지 못했어요. 잠시 후 다시 시도해주세요',
      });
      return;
    }

    await saveExchange({
      email,
      conversation,
      userContent,
      images,
      assistantContent: result.content,
      model: result.model,
      stopReason: result.stopReason,
      usage: result.usage,
      searchEnabled,
    });
    saved = true;

    const [updated, stored, status] = await Promise.all([
      getConversation(email, conversation.id),
      listMessages(conversation.id),
      getStatus(config, email),
    ]);
    if (updated) {
      send({ type: 'done', conversation: toConversationView(updated), messages: stored.slice(-2).map(toMessageView), status });
    }

    // Name the conversation after its first exchange. The answer is already on screen;
    // the title follows on the same stream a moment later.
    if (conversation.turnCount === 0 && conversation.title === '') {
      const title = await generateTitle(config, email, conversation, options.text, blocksText(result.content));
      if (title) send({ type: 'title', title });
    }
  } finally {
    if (!saved) await removeImages(imageFiles);
  }
}
