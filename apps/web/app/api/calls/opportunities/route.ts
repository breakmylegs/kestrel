import { NextResponse } from 'next/server';
import { candidates } from '@kestrel/core';
import { query } from '@/lib/server/http';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

// Opportunities of one candidate, for choosing the job when linking a call.
export async function GET(req: Request) {
  return query(async (ctx) => {
    const id = new URL(req.url).searchParams.get('candidate') ?? '';
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ opportunities: [] });
    const { db } = await boot();
    const c = await candidates.getCandidate(db, ctx.actor, id);
    return NextResponse.json({ opportunities: c.opportunities.map((o) => ({ id: o.id, jobId: o.job_id, jobTitle: o.job_title })) }, { headers: { 'cache-control': 'no-store' } });
  });
}
