import { NextResponse, type NextRequest } from 'next/server';
import { removeImages } from '@/lib/chat/images';
import { isBusy } from '@/lib/chat/inflight';
import { deleteConversation, getConversation, listMessages, toConversationView, toMessageView, updateConversation } from '@/lib/chat/store';
import { MAX_TITLE_LENGTH } from '@/lib/chat/types';
import { getAllowedEmail } from '@/lib/sessionEmail';

const fail = (status: number, error: string) => NextResponse.json({ error }, { status });
type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');
  const conversation = await getConversation(email, (await params).id);
  if (!conversation) return fail(404, '대화를 찾을 수 없어요');
  const messages = await listMessages(conversation.id);
  return NextResponse.json({ conversation: toConversationView(conversation), messages: messages.map(toMessageView) });
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(400, '잘못된 요청이에요');

  const patch: { title?: string; searchEnabled?: boolean; excludeFromMemory?: boolean } = {};
  if (body.title !== undefined) {
    const title = typeof body.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : '';
    if (!title) return fail(400, '제목을 입력해주세요');
    if (title.length > MAX_TITLE_LENGTH) return fail(400, `제목은 ${MAX_TITLE_LENGTH}자까지예요`);
    patch.title = title;
  }
  if (typeof body.searchEnabled === 'boolean') patch.searchEnabled = body.searchEnabled;
  if (typeof body.excludeFromMemory === 'boolean') patch.excludeFromMemory = body.excludeFromMemory;

  const conversation = await updateConversation(email, (await params).id, patch);
  if (!conversation) return fail(404, '대화를 찾을 수 없어요');
  return NextResponse.json({ conversation: toConversationView(conversation) });
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');
  const { id } = await params;
  if (isBusy(id)) return fail(409, '답변을 만드는 중이에요. 끝난 뒤 다시 시도해주세요');
  const files = await deleteConversation(email, id);
  if (!files) return fail(404, '대화를 찾을 수 없어요');
  await removeImages(files);
  return NextResponse.json({ ok: true });
}
