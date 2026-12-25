import { privacy } from '@kestrel/core';
import { query, rateLimit } from '@/lib/server/http';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

// DSAR-style export (administrators only; the service enforces candidate.export and writes audit events).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return query(async (ctx) => {
    const { id } = await params;
    if (!(await rateLimit(`export:${ctx.actor.userId}`, 20, 3600))) return Response.json({ error: 'rate_limited', message: 'Too many exports in the last hour. Try again later.' }, { status: 429 });
    const { db } = await boot();
    const { filename, data } = await privacy.exportCandidate(db, ctx.actor, id);
    return new Response(new Uint8Array(data), {
      headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff' },
    });
  });
}
