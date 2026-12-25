import { NextResponse } from 'next/server';
import { ai } from '@kestrel/core';
import { query } from '@/lib/server/http';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

// Polling endpoint for queued AI analyses. Same permission layer as every other read.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return query(async (ctx) => {
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'not_found', message: 'Assessment was not found.' }, { status: 404 });
    const { db } = await boot();
    const a = await ai.getAnalysis(db, ctx.actor, id);
    return NextResponse.json({
      id: a.id, kind: a.kind, status: a.status, errorText: a.errorText, output: a.status === 'succeeded' ? a.output : null, coverage: a.coverage, version: a.version,
      model: a.model, humanReviewStatus: a.humanReviewStatus, humanConclusion: a.humanConclusion, createdAt: a.createdAt,
      reviews: a.reviews.map((r) => ({ itemPath: r.itemPath, verdict: r.verdict, comment: r.comment, reviewerName: r.reviewerName, createdAt: r.createdAt })),
    }, { headers: { 'cache-control': 'no-store' } });
  });
}
