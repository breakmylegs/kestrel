import 'server-only';
import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { AppError, config, logger, scrub, safeEqual } from '@kestrel/core';
import { getCtx, type Ctx } from './session';
import { boot } from './runtime';

/** Same-origin check for state-changing route handlers (in addition to SameSite cookies and the CSRF header). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  const allowed = config().publicOrigins;
  if (origin) return allowed.includes(origin);
  const ref = req.headers.get('referer');
  if (ref) { try { return allowed.includes(new URL(ref).origin); } catch { return false; } }
  return false;
}

export function errorResponse(e: unknown) {
  if (e instanceof AppError) return NextResponse.json({ error: e.code, message: e.message, detail: e.detail ?? null }, { status: e.status });
  logger.error({ err: scrub(e) }, 'request failed');
  return NextResponse.json({ error: 'server_error', message: 'Something went wrong on the server. Nothing further was changed. Try again.' }, { status: 500 });
}

/** Wrap a state-changing API handler: session, origin, CSRF token header. */
export async function mutation(req: Request, fn: (ctx: Ctx) => Promise<Response>) {
  try {
    if (!sameOrigin(req)) return NextResponse.json({ error: 'forbidden', message: 'Cross-site request refused.' }, { status: 403 });
    const ctx = await getCtx();
    if (!ctx) return NextResponse.json({ error: 'unauthenticated', message: 'Your session has ended. Sign in again.' }, { status: 401 });
    const token = req.headers.get('x-csrf-token') ?? '';
    if (!safeEqual(token, ctx.csrf)) return NextResponse.json({ error: 'forbidden', message: 'Security token missing or out of date. Reload the page.' }, { status: 403 });
    return await fn(ctx);
  } catch (e) { return errorResponse(e); }
}

export async function query(fn: (ctx: Ctx) => Promise<Response>) {
  try {
    const ctx = await getCtx();
    if (!ctx) return NextResponse.json({ error: 'unauthenticated', message: 'Sign in again.' }, { status: 401 });
    return await fn(ctx);
  } catch (e) { return errorResponse(e); }
}

/** Fixed-window rate limit stored in PostgreSQL (works across web replicas, survives restarts). */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const { db } = await boot();
  const res = await db.execute(sql`
    insert into rate_limit_bucket (key, window_start, count) values (${key}, now(), 1)
    on conflict (key) do update set
      count = case when rate_limit_bucket.window_start < now() - make_interval(secs => ${windowSeconds}) then 1 else rate_limit_bucket.count + 1 end,
      window_start = case when rate_limit_bucket.window_start < now() - make_interval(secs => ${windowSeconds}) then now() else rate_limit_bucket.window_start end
    returning count`);
  const n = Number(((res as unknown as { rows: { count: number }[] }).rows ?? [])[0]?.count ?? 0);
  return n <= limit;
}

export async function readLimited(req: Request, max: number): Promise<Buffer> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > max) throw new AppError('too_large', 'Request body too large.', 413);
  const reader = req.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { await reader.cancel(); throw new AppError('too_large', 'Request body too large.', 413); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
