import { NextResponse } from 'next/server';
import { eq, lt } from 'drizzle-orm';
import { schema } from '@kestrel/db';
import { config, providers, outreach, audit, logger, scrub, AppError } from '@kestrel/core';
import { getCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const base = config().APP_PUBLIC_URL;
  const back = (q: string) => NextResponse.redirect(new URL(`/settings/integrations?${q}#gmail`, base));
  const url = new URL(req.url);
  const ctx = await getCtx();
  if (!ctx) return NextResponse.redirect(new URL('/login?returnTo=/settings/integrations', base));
  const { db } = await boot();
  const state = url.searchParams.get('state') ?? '';
  await db.delete(schema.oauthFlow).where(lt(schema.oauthFlow.expiresAt, new Date()));
  const [flow] = state ? await db.select().from(schema.oauthFlow).where(eq(schema.oauthFlow.state, state)) : [];
  if (flow) await db.delete(schema.oauthFlow).where(eq(schema.oauthFlow.state, state)); // single use
  if (!flow || flow.kind !== 'google' || flow.userId !== ctx.user.id || flow.workspaceId !== ctx.actor.workspaceId) {
    await audit(db, ctx.actor, 'integration.google.connect_failed', { outcome: 'denied', detail: { reason: 'state' } });
    return back('google_error=state');
  }
  const err = url.searchParams.get('error');
  if (err) return back(`google_error=${err === 'access_denied' ? 'access_denied' : 'exchange'}`);
  const code = url.searchParams.get('code');
  if (!code) return back('google_error=exchange');
  try {
    const tokens = await providers().google.exchange(code, flow.codeVerifier);
    await outreach.saveGmailConnection(db, ctx.actor, { refreshToken: tokens.refreshToken, scopes: tokens.scopes, email: tokens.email });
    return back('google=connected');
  } catch (e) {
    const msg = e instanceof AppError ? e.message : '';
    const codeOut = /permission was not granted/i.test(msg) ? 'no_send_scope' : /offline token/i.test(msg) ? 'no_offline' : 'exchange';
    logger.warn({ err: scrub(e) }, 'google oauth callback failed');
    await audit(db, ctx.actor, 'integration.google.connect_failed', { outcome: 'failure', detail: { reason: codeOut } });
    return back(`google_error=${codeOut}`);
  }
}
