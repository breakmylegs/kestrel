import { NextResponse } from 'next/server';
import { schema } from '@kestrel/db';
import { config, randomToken, audit } from '@kestrel/core';
import { boot } from '@/lib/server/runtime';
import { oidc, oidcConfigured, redirectUri, client } from '@/lib/server/oidc';
import { rateLimit } from '@/lib/server/http';
import { clientIp } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

function safeReturn(v: string | null) {
  return v && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') ? v.slice(0, 300) : '/today';
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  if (!oidcConfigured()) return NextResponse.redirect(new URL('/login?error=not_configured', config().APP_PUBLIC_URL));
  if (!(await rateLimit(`login:${clientIp(req.headers) ?? 'unknown'}`, 30, 300))) return NextResponse.redirect(new URL('/login?error=rate_limited', config().APP_PUBLIC_URL));
  const { db, workspaceId } = await boot();
  const verifier = client.randomPKCECodeVerifier();
  const challenge = await client.calculatePKCECodeChallenge(verifier);
  const state = randomToken(24), nonce = randomToken(24);
  await db.insert(schema.oauthFlow).values({ state, kind: 'login', codeVerifier: verifier, nonce, returnTo: safeReturn(url.searchParams.get('returnTo')), workspaceId, expiresAt: new Date(Date.now() + 10 * 60_000) });
  const cfg = await oidc();
  const target = client.buildAuthorizationUrl(cfg, {
    redirect_uri: redirectUri(), scope: config().OIDC_SCOPES, code_challenge: challenge, code_challenge_method: 'S256', state, nonce,
  });
  await audit(db, null, 'auth.login_started', { workspaceId });
  return NextResponse.redirect(target);
}
