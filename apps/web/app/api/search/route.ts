import { NextResponse } from 'next/server';
import { todaySvc, records } from '@kestrel/core';
import { query } from '@/lib/server/http';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return query(async (ctx) => {
    const { db } = await boot();
    const q = new URL(req.url).searchParams.get('q') ?? '';
    const res = await todaySvc.globalSearch(db, ctx.actor, q);
    const recent = q ? [] : await records.recentRecords(db, ctx.actor);
    return NextResponse.json({ ...res, recent }, { headers: { 'cache-control': 'no-store' } });
  });
}
