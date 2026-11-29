import { NextResponse, type NextRequest } from 'next/server';
import { chatConfig } from '@/lib/chat/config';
import { end, tryBegin } from '@/lib/chat/inflight';
import { memorySnapshot, summarizeForHandoff } from '@/lib/chat/memory';
import { buildSystemPrompt } from '@/lib/chat/prompt';
import { createConversation, findContinuation, getConversation, toConversationView } from '@/lib/chat/store';
import { MAX_TITLE_LENGTH } from '@/lib/chat/types';
import { getStatus } from '@/lib/chat/usage';
import { getAllowedEmail } from '@/lib/sessionEmail';

const fail = (status: number, error: string) => NextResponse.json({ error }, { status });
const SUFFIX = ' (이어서)';

// "요약하고 새 대화로 이어가기": summarises this conversation and opens a new one that
// starts from the summary. Pressing it again returns the conversation made the first time.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const config = chatConfig();
  if (!config.enabled) return fail(503, 'Claude 연결이 설정되어 있지 않아요');
  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');

  const conversation = await getConversation(email, (await params).id);
  if (!conversation) return fail(404, '대화를 찾을 수 없어요');
  if (conversation.turnCount === 0) return fail(400, '아직 이어갈 내용이 없어요');

  const existing = await findContinuation(email, conversation.id);
  if (existing) return NextResponse.json({ conversation: toConversationView(existing) });

  const status = await getStatus(config, email);
  if (status.budgetState === 'blocked') return fail(429, `이번 달 예산($${config.monthlyBudgetUsd})을 다 썼어요`);

  const key = `continue:${conversation.id}`;
  if (tryBegin(key, email) !== 'ok') return fail(409, '요약하는 중이에요. 잠시만 기다려주세요');
  try {
    const handoff = await summarizeForHandoff(config, email, conversation);
    if (!handoff) return fail(502, '대화를 요약하지 못했어요. 잠시 후 다시 시도해주세요');
    const memory = await memorySnapshot(email, conversation.id);
    const baseTitle = (conversation.title || '대화').replace(/( \(이어서\))+$/, '');
    const next = await createConversation({
      email,
      systemPrompt: buildSystemPrompt({ memory, handoff }),
      memorySnapshot: memory,
      searchEnabled: conversation.searchEnabled,
      excludeFromMemory: conversation.excludeFromMemory,
      title: `${baseTitle.slice(0, MAX_TITLE_LENGTH - SUFFIX.length)}${SUFFIX}`,
      continuedFrom: conversation.id,
    });
    return NextResponse.json({ conversation: toConversationView(next) });
  } finally {
    end(key);
  }
}
