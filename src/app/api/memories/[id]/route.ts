import { NextResponse, type NextRequest } from 'next/server';
import { deleteMemory } from '@/lib/chat/store';
import { getAllowedEmail } from '@/lib/sessionEmail';

const fail = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return fail(400, '잘못된 요청이에요');
  if (!(await deleteMemory(email, id))) return fail(404, '기억을 찾을 수 없어요');
  return NextResponse.json({ ok: true });
}
