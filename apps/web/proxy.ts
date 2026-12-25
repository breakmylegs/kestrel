import { NextResponse, type NextRequest } from 'next/server';

// Per-request nonce-based Content Security Policy. Next applies the nonce to its own scripts when it finds it in
// the request's CSP header. No third-party origins: no analytics, no CDNs, no external fonts at runtime.
export function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
  const dev = process.env.NODE_ENV !== 'production';
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self'`,
    `connect-src 'self'`,
    `frame-src 'self'`,
    `object-src 'none'`,
    `base-uri 'none'`,
    `form-action 'self' ${process.env.OIDC_ISSUER ?? ''} https://accounts.google.com`.trim(),
    `frame-ancestors 'none'`,
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
  // Never let a client supply identity headers; the app reads identity only from its own session cookie.
  const h = new Headers(req.headers);
  for (const k of ['x-user', 'x-user-id', 'remote-user', 'x-remote-user', 'x-forwarded-user', 'x-auth-request-user', 'x-auth-request-email']) h.delete(k);
  h.set('x-nonce', nonce);
  h.set('content-security-policy', csp);
  const res = NextResponse.next({ request: { headers: h } });
  res.headers.set('Content-Security-Policy', csp);
  return res;
}

export const config = {
  // Document routes set their own sandbox CSP; webhooks, health and MCP are not HTML pages.
  matcher: [{ source: '/((?!_next/static|_next/image|brand/|icons/|illustrations/|health/|api/webhooks/|api/documents/|mcp).*)' }],
};
