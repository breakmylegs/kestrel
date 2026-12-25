import { access, mkdir, writeFile, rm, constants } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { pendingMigrations, rows } from '@kestrel/db';
import { config } from '@kestrel/core';
import { boot } from '@/lib/server/runtime';

export const dynamic = 'force-dynamic';

// Readiness: boot complete, database reachable, migrations applied, document volume writable, worker heartbeat.
// Deliberately independent of Google, Krisp and the AI provider.
export async function GET() {
  // DEMO (reverted at once): readiness always fails, so the deployer must refuse this candidate at the smoke stage.
  if (process.env.NODE_ENV === 'production') return Response.json({ status: 'not_ready', checks: { demo: 'deliberate failure' } }, { status: 503 });
  const checks: Record<string, string> = {};
  let ok = true;
  try {
    const { db } = await boot();
    checks.boot = 'ok';
    await db.execute(sql`select 1`);
    checks.database = 'ok';
    const pending = await pendingMigrations(db);
    checks.migrations = pending.length ? `pending: ${pending.length}` : 'ok';
    if (pending.length) ok = false;
    const beat = rows<{ age: number }>(await db.execute(sql`select extract(epoch from now() - max(beat_at))::int as age from worker_heartbeat`))[0]?.age;
    checks.worker = beat === null || beat === undefined ? 'no heartbeat yet' : beat < 120 ? 'ok' : `stale (${beat}s)`;
    if (beat !== null && beat !== undefined && beat >= 600) ok = false;
  } catch {
    checks.database = checks.database ?? 'unreachable';
    ok = false;
  }
  try {
    const dir = config().DOCUMENT_DIR;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await access(dir, constants.W_OK);
    const probe = join(dir, `.ready-${process.pid}`);
    await writeFile(probe, 'ok'); await rm(probe, { force: true });
    checks.documents = 'ok';
  } catch { checks.documents = 'not writable'; ok = false; }
  return Response.json({ status: ok ? 'ready' : 'not_ready', checks }, { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
}
