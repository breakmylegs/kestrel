import { sql, eq, and, inArray } from 'drizzle-orm';
import { schema, rows, type DbOrTx, type Db } from '@kestrel/db';
import { scrub } from './logger';

// Durable PostgreSQL-backed job queue (no Redis). Jobs survive restarts: a job claimed by a worker that died is
// reclaimed after its lock expires. FOR UPDATE SKIP LOCKED lets several workers share the table safely.

export type QueueName =
  | 'document.process' | 'ai.criteria' | 'ai.cv_assessment' | 'ai.call_assessment' | 'ai.draft' | 'ai.reply_classify'
  | 'krisp.process_event' | 'krisp.sync' | 'retention.sweep' | 'retention.purge_candidate' | 'housekeeping';

export async function enqueue(db: DbOrTx, queue: QueueName, payload: Record<string, unknown>, opts: { runAfter?: Date; maxAttempts?: number; singletonKey?: string } = {}) {
  const res = await db.insert(schema.jobQueue).values({
    queue, payload, runAfter: opts.runAfter ?? new Date(), maxAttempts: opts.maxAttempts ?? 3, singletonKey: opts.singletonKey ?? null,
  }).onConflictDoNothing().returning({ id: schema.jobQueue.id });
  return res[0]?.id ?? null;
}

export type ClaimedJob = { id: string; queue: QueueName; payload: Record<string, unknown>; attempts: number; maxAttempts: number };

export async function claim(db: Db, workerId: string, queues: QueueName[], lockSeconds = 300): Promise<ClaimedJob | null> {
  const list = sql.join(queues.map((q) => sql`${q}`), sql`, `);
  const res = await db.execute(sql`
    update job_queue set status = 'running', locked_at = now(), locked_by = ${workerId}, attempts = attempts + 1
    where id = (
      select id from job_queue
      where queue in (${list})
        and ((status = 'pending' and run_after <= now())
          or (status = 'running' and locked_at < now() - make_interval(secs => ${lockSeconds})))
      order by run_after
      for update skip locked
      limit 1
    )
    returning id, queue, payload, attempts, max_attempts`);
  const r = rows<{ id: string; queue: QueueName; payload: Record<string, unknown>; attempts: number; max_attempts: number }>(res)[0];
  return r ? { id: r.id, queue: r.queue, payload: r.payload, attempts: r.attempts, maxAttempts: r.max_attempts } : null;
}

export async function complete(db: DbOrTx, id: string) {
  await db.update(schema.jobQueue).set({ status: 'done', finishedAt: new Date(), lockedAt: null }).where(eq(schema.jobQueue.id, id));
}

/** Retry with exponential backoff, or mark dead after maxAttempts. `retry=false` fails immediately (no retry). */
export async function fail(db: DbOrTx, job: ClaimedJob, err: unknown, retry = true) {
  const dead = !retry || job.attempts >= job.maxAttempts;
  const delay = Math.min(3600, 15 * 2 ** job.attempts);
  await db.update(schema.jobQueue).set({
    status: dead ? 'dead' : 'pending',
    lastError: scrub(err),
    lockedAt: null,
    runAfter: new Date(Date.now() + delay * 1000),
    finishedAt: dead ? new Date() : null,
  }).where(eq(schema.jobQueue.id, job.id));
  return dead;
}

export async function queueStats(db: DbOrTx) {
  const res = await db.execute(sql`select status, count(*)::int as n from job_queue where status in ('pending','running','dead') group by status`);
  const out = { pending: 0, running: 0, dead: 0 };
  for (const r of rows<{ status: keyof typeof out; n: number }>(res)) out[r.status] = r.n;
  return out;
}

export async function pruneQueue(db: DbOrTx, days = 14) {
  await db.delete(schema.jobQueue).where(and(inArray(schema.jobQueue.status, ['done', 'dead']), sql`finished_at < now() - make_interval(days => ${days})`));
}
