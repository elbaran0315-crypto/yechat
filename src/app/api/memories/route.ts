import { NextResponse, type NextRequest } from 'next/server';
import { deleteAllMemories, listMemories } from '@/lib/chat/store';
import { getAllowedEmail } from '@/lib/sessionEmail';

const fail = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function GET(request: NextRequest) {
  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');
  return NextResponse.json({ memories: await listMemories(email) });
}

export async function DELETE(request: NextRequest) {
  const email = await getAllowedEmail(request);
  if (!email) return fail(401, '로그인이 필요해요');
  await deleteAllMemories(email);
  return NextResponse.json({ ok: true });
}
