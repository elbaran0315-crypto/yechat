import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { isAllowedEmail } from '@/lib/allowedEmails';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Browsers attach an Origin header to every cross-origin write. The session cookie is
// SameSite=Lax, which does not stop a sibling site under the same registrable domain
// (the diary app) from posting here, so writes must come from this app's own origin.
// Requests without an Origin header (curl, scripts) are not a browser being tricked.
function isSameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const ownHosts = [req.headers.get('x-forwarded-host'), req.headers.get('host')];
  try {
    if (process.env.NEXTAUTH_URL) ownHosts.push(new URL(process.env.NEXTAUTH_URL).host);
  } catch {
    // malformed NEXTAUTH_URL — the request's own Host header still applies
  }
  return ownHosts.includes(originHost);
}

export async function proxy(req: NextRequest) {
  const isApi = req.nextUrl.pathname.startsWith('/api/');

  if (isApi && !SAFE_METHODS.has(req.method) && !isSameOrigin(req)) {
    return NextResponse.json({ error: '허용되지 않은 요청이에요' }, { status: 403 });
  }

  // A valid session is not enough: someone removed from ALLOWED_EMAILS keeps a signed
  // token until it expires (30 days), so the list is checked on every request.
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  if (!token || !isAllowedEmail(token.email)) {
    // The client shows `{ error }` as-is; a redirect would hand it the login page's HTML.
    if (isApi) return NextResponse.json({ error: '로그인이 필요해요. 새로고침해서 다시 로그인해주세요' }, { status: 401 });
    return NextResponse.redirect(new URL('/login', req.url));
  }

  return NextResponse.next();
}

export const config = {
  // manifest/icons/service worker must stay reachable without a session — the browser
  // and OS fetch these to decide whether the app is installable, before any login happens.
  matcher: [
    '/((?!api/auth|_next/static/|_next/image$|favicon\\.ico$|login$|manifest\\.webmanifest$|sw\\.js$|icon$|icon-192$|icon-512$|apple-icon$).*)',
  ],
};
