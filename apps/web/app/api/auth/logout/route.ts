import { NextResponse } from 'next/server';
import { config, decryptSecret, audit } from '@kestrel/core';
import { destroySession, getCtx } from '@/lib/server/session';
import { sameOrigin } from '@/lib/server/http';
import { oidc, oidcConfigured, client } from '@/lib/server/oidc';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

// POST only (a form button), same-origin. Clears the app session, then RP-initiated logout at ZITADEL.
export async function POST(req: Request) {
  const base = config().APP_PUBLIC_URL;
  if (!sameOrigin(req)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const ctx = await getCtx();
  const idTokenEnc = await destroySession();
  if (ctx) { const { db } = await boot(); await audit(db, ctx.actor, 'auth.logout'); }
  if (oidcConfigured()) {
    try {
      const cfg = await oidc();
      const url = client.buildEndSessionUrl(cfg, {
        post_logout_redirect_uri: new URL('/login?signed_out=1', base).toString(),
        ...(idTokenEnc ? { id_token_hint: decryptSecret(idTokenEnc, 'credentials', 'id_token') } : {}),
      });
      return NextResponse.redirect(url, 303);
    } catch { /* fall through to the local page */ }
  }
  return NextResponse.redirect(new URL('/login?signed_out=1', base), 303);
}
