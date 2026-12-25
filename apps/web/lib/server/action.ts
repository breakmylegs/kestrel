import 'server-only';
import { AppError, logger, scrub } from '@kestrel/core';
import type { Db } from '@kestrel/db';
import { getCtx, type Ctx } from './session';
import { boot } from './runtime';

export type ActionResult<T = unknown> = { ok: true; data?: T; message?: string } | { ok: false; error: string; detail?: unknown };

/**
 * Server action wrapper. Next.js checks the Origin of every server action against the host (CSRF protection);
 * this adds the session lookup, server-side permission errors mapped to plain messages, and no stack traces to the client.
 */
export async function run<T>(fn: (ctx: Ctx, db: Db) => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    const ctx = await getCtx();
    if (!ctx) return { ok: false, error: 'Your session has ended. Sign in again.' };
    const { db } = await boot();
    const data = await fn(ctx, db);
    return { ok: true, data, message };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, error: e.message, detail: e.detail };
    logger.error({ err: scrub(e) }, 'action failed');
    return { ok: false, error: 'Something went wrong on the server. Nothing further was changed. Try again.' };
  }
}

export function str(f: FormData, k: string): string | null {
  const v = f.get(k);
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
