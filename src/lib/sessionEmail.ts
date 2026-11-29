import type { NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { isAllowedEmail } from '@/lib/allowedEmails';

// What getToken actually reads at runtime: the cookies and headers. Its declared type
// is narrower (NextRequest / NextApiRequest), so server components pass a plain
// `{ cookies: name→value record, headers }` and the call site casts once.
type RequestLike = { cookies: Partial<Record<string, string>> | NextRequest['cookies']; headers: Headers };
type GetTokenRequest = Parameters<typeof getToken>[0]['req'];

// proxy.ts already turns away requests without an allowed session; code that spends
// money (receipt analysis, report summaries) or embeds data in HTML checks again here
// and also gets the email (for per-person usage counts). Returns the signed-in email
// only if it is still in ALLOWED_EMAILS.
export async function getAllowedEmail(request: RequestLike): Promise<string | null> {
  const token = await getToken({ req: request as unknown as GetTokenRequest, secret: process.env.NEXTAUTH_SECRET });
  return isAllowedEmail(token?.email) ? token.email : null;
}
