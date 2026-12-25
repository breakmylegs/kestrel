import { NextResponse } from 'next/server';
import { createHash, randomBytes } from 'node:crypto';
import { schema } from '@kestrel/db';
import { config, can, providers, randomToken, audit } from '@kestrel/core';
import { getCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { rateLimit } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

// Server-side Google OAuth web flow: state (single use, bound to this user and session), PKCE S256, exact redirect URI.
export async function GET() {
  const base = config().APP_PUBLIC_URL;
  const back = (q: string) => NextResponse.redirect(new URL(`/settings/integrations?${q}#gmail`, base));
  const ctx = await getCtx();
  if (!ctx) return NextResponse.redirect(new URL('/login?returnTo=/settings/integrations', base));
  if (!can(ctx.actor, 'integration.own')) return back('google_error=forbidden');
  if (!providers().google.configured()) return back('google_error=not_configured');
  if (!(await rateLimit(`google-start:${ctx.user.id}`, 10, 600))) return back('google_error=rate_limited');
  const { db } = await boot();
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomToken(24);
  await db.insert(schema.oauthFlow).values({ state, kind: 'google', codeVerifier: verifier, userId: ctx.user.id, workspaceId: ctx.actor.workspaceId, returnTo: '/settings/integrations', expiresAt: new Date(Date.now() + 10 * 60_000) });
  await audit(db, ctx.actor, 'integration.google.connect_started', { targetType: 'integration', targetId: 'google' });
  return NextResponse.redirect(providers().google.authUrl(state, challenge, ctx.user.email ?? undefined));
}
