import { NextResponse } from 'next/server';
import { eq, lt } from 'drizzle-orm';
import { schema } from '@kestrel/db';
import { config, identity, audit, logger, scrub, AppError } from '@kestrel/core';
import { boot } from '@/lib/server/runtime';
import { oidc, redirectUri, client } from '@/lib/server/oidc';
import { createSession } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const base = config().APP_PUBLIC_URL;
  const fail = (code: string) => NextResponse.redirect(new URL(`/login?error=${code}`, base));
  const { db, workspaceId } = await boot();
  const current = new URL(req.url);
  // Rebuild the callback URL on the public origin (the app sits behind Caddy; the inner URL is not the public one).
  const callbackUrl = new URL(redirectUri());
  callbackUrl.search = current.search;
  const state = current.searchParams.get('state') ?? '';
  if (current.searchParams.get('error')) return fail('idp_' + (current.searchParams.get('error') ?? 'error').replace(/[^a-z_]/g, '').slice(0, 30));
  await db.delete(schema.oauthFlow).where(lt(schema.oauthFlow.expiresAt, new Date()));
  const [flow] = await db.select().from(schema.oauthFlow).where(eq(schema.oauthFlow.state, state));
  if (!flow || flow.kind !== 'login') return fail('state');
  await db.delete(schema.oauthFlow).where(eq(schema.oauthFlow.state, state)); // single use
  try {
    const cfg = await oidc();
    const tokens = await client.authorizationCodeGrant(cfg, callbackUrl, { pkceCodeVerifier: flow.codeVerifier, expectedNonce: flow.nonce ?? undefined, expectedState: state, idTokenExpected: true });
    const claims = tokens.claims()!;
    // Roles may only be in userinfo depending on the client's settings; merge them (the subject must match).
    let merged: Record<string, unknown> = { ...claims };
    try {
      const info = await client.fetchUserInfo(cfg, tokens.access_token, claims.sub);
      merged = { ...info, ...claims, ...Object.fromEntries(Object.entries(info).filter(([k]) => k.startsWith('urn:zitadel'))) };
    } catch { /* userinfo optional */ }
    const { user } = await identity.upsertLogin(db, workspaceId, String(claims.iss), merged, config().OIDC_ROLE_CLAIM);
    await createSession(user.id, workspaceId, tokens.id_token);
    return NextResponse.redirect(new URL(flow.returnTo ?? '/today', base));
  } catch (e) {
    if (e instanceof AppError && e.status === 403) { await audit(db, null, 'auth.login_failed', { workspaceId, outcome: 'denied' }); return fail('no_role'); }
    logger.warn({ err: scrub(e) }, 'oidc callback failed');
    await audit(db, null, 'auth.login_failed', { workspaceId, outcome: 'failure', detail: { reason: scrub(e, 120) } });
    return fail('callback');
  }
}
