import { NextResponse, type NextRequest } from 'next/server';
import { chatConfig } from '@/lib/chat/config';
import { getUsageReport, isMonthKey } from '@/lib/chat/usage';
import { kstDateKey } from '@/lib/kst';
import { getAllowedEmail } from '@/lib/sessionEmail';

export async function GET(request: NextRequest) {
  const email = await getAllowedEmail(request);
  if (!email) return NextResponse.json({ error: '로그인이 필요해요' }, { status: 401 });
  const requested = request.nextUrl.searchParams.get('month');
  const month = isMonthKey(requested) ? requested : kstDateKey().slice(0, 7);
  return NextResponse.json(await getUsageReport(chatConfig(), email, month));
}
