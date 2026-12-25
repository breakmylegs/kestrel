import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { schema } from '@kestrel/db';
import { krisp, config, audit, AppError, ValidationError, logger, scrub } from '@kestrel/core';
import { boot } from '@/lib/server/runtime';
import { rateLimit, readLimited } from '@/lib/server/http';
import { clientIp } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

const json = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

/**
 * Krisp webhook. Public through Caddy, no interactive sign-in. Authenticated only by the generated secret in the
 * Authorization (Bearer) or X-Api-Key header, compared in constant time. Validated, size-limited, rate-limited,
 * idempotent by event id. Processing (and any AI) is queued for the worker; this returns quickly.
 * The body is never logged.
 */
export async function POST(req: Request, { params }: { params: Promise<{ workspace: string }> }) {
  try {
    const { workspace: slug } = await params;
    const url = new URL(req.url);
    // Secrets never travel in the URL.
    for (const k of url.searchParams.keys()) {
      if (/secret|token|key|auth|password/i.test(k)) return json(400, { error: 'bad_request', message: 'Send the webhook secret in a header, never in the URL.' });
    }
    if (!/^[a-z0-9-]{1,60}$/.test(slug)) return json(404, { error: 'not_found' });
    const ip = clientIp(req.headers) ?? 'unknown';
    if (!(await rateLimit(`krisp-ip:${ip}`, 60, 60))) return json(429, { error: 'rate_limited', message: 'Too many requests.' });
    const { db } = await boot();
    const [ws] = await db.select({ id: schema.workspace.id }).from(schema.workspace).where(eq(schema.workspace.slug, slug));
    if (!ws) return json(404, { error: 'not_found' });
    if (!(await rateLimit(`krisp-ws:${ws.id}`, 300, 60))) return json(429, { error: 'rate_limited', message: 'Too many requests.' });

    const ct = (req.headers.get('content-type') ?? '').toLowerCase();
    if (!ct.startsWith('application/json')) return json(415, { error: 'unsupported_media_type', message: 'Content-Type must be application/json.' });

    const auth = req.headers.get('authorization');
    const presented = auth?.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : req.headers.get('x-api-key')?.trim() ?? null;
    let body: Buffer;
    try { body = await readLimited(req, config().WEBHOOK_MAX_BYTES); } catch (e) {
      if (e instanceof AppError && e.status === 413) return json(413, { error: 'too_large', message: 'Payload too large.' });
      throw e;
    }
    const conn = await krisp.authenticateWebhook(db, ws.id, presented);
    if (!conn) {
      // Audit failed attempts sparingly (one per address per 10 minutes).
      if (await rateLimit(`krisp-auditfail:${ip}`, 1, 600)) await audit(db, null, 'webhook.krisp.auth_failed', { workspaceId: ws.id, outcome: 'denied', detail: { ip: ip.slice(0, 64) } });
      return json(401, { error: 'unauthorized', message: 'Missing or invalid webhook secret.' });
    }
    let payload: unknown;
    try { payload = JSON.parse(body.toString('utf8')); } catch { return json(400, { error: 'bad_request', message: 'Body is not valid JSON.' }); }
    const res = await krisp.ingestWebhook(db, ws.id, conn, payload);
    return res.status === 'accepted' ? json(202, { status: 'accepted' }) : json(200, { status: 'duplicate' });
  } catch (e) {
    if (e instanceof ValidationError) return json(422, { error: 'invalid_payload', message: e.message });
    logger.error({ err: scrub(e) }, 'krisp webhook failed');
    return json(500, { error: 'server_error', message: 'The event was not stored. Krisp may retry it.' });
  }
}

export function GET() { return json(405, { error: 'method_not_allowed', message: 'POST only.' }); }
