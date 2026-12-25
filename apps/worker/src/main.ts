import { hostname } from 'node:os';
import { writeFile } from 'node:fs/promises';
import { sql, eq, and } from 'drizzle-orm';
import { getDb, closeDb, schema, rows, type Db } from '@kestrel/db';
import {
  config, logger, scrub, claim, complete, fail, enqueue, pruneQueue, documents, ai, krisp, privacy, workspaceSvc, AiProviderError, type ClaimedJob, type QueueName,
} from '@kestrel/core';
import { installProviders } from '@kestrel/integrations';

// Kestrel background worker: one process, a small concurrency, durable jobs in PostgreSQL. Restart-safe: an unfinished
// job is reclaimed after its lock expires. Never runs anything for a request synchronously.

const WORKER_ID = `${hostname()}-${process.pid}`;
const QUEUES: QueueName[] = ['document.process', 'krisp.process_event', 'ai.criteria', 'ai.cv_assessment', 'ai.call_assessment', 'ai.draft', 'ai.reply_classify', 'retention.sweep', 'retention.purge_candidate', 'krisp.sync', 'housekeeping'];
const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 2);
let stopping = false;
const inflight = new Set<Promise<void>>();

async function handle(db: Db, job: ClaimedJob) {
  const p = job.payload as Record<string, string>;
  switch (job.queue) {
    case 'document.process': return documents.processDocument(db, p.documentId!);
    case 'krisp.process_event': return krisp.processWebhookEvent(db, p.eventRowId!);
    case 'ai.criteria': case 'ai.cv_assessment': case 'ai.call_assessment': case 'ai.draft': case 'ai.reply_classify':
      return ai.runAnalysis(db, p.analysisId!, job.payload);
    case 'retention.sweep': await privacy.retentionSweep(db, p.workspaceId!); return;
    case 'retention.purge_candidate': return privacy.purgeScheduled(db, p.workspaceId!, p.candidateId!);
    case 'krisp.sync': {
      const [conn] = await db.select().from(schema.integrationConnection).where(eq(schema.integrationConnection.id, p.connectionId!));
      if (conn?.status === 'connected' && conn.secretEnc) await krisp.syncConnection(db, conn);
      return;
    }
    case 'housekeeping': return housekeeping(db);
  }
}

async function housekeeping(db: Db) {
  await db.execute(sql`delete from session where expires_at < now() or last_seen_at < now() - interval '12 hours'`);
  await db.execute(sql`delete from oauth_flow where expires_at < now()`);
  await db.execute(sql`delete from rate_limit_bucket where window_start < now() - interval '1 day'`);
  await db.execute(sql`delete from integration_health_event where occurred_at < now() - interval '90 days'`);
  await db.execute(sql`update krisp_webhook_event set payload_enc = null where payload_expires_at < now() and payload_enc is not null`);
  await db.execute(sql`update krisp_meeting set raw_payload_enc = null where raw_payload_expires_at < now() and raw_payload_enc is not null`);
  await db.execute(sql`delete from worker_heartbeat where beat_at < now() - interval '1 day'`);
  await pruneQueue(db, 14);
}

/** Time-based work, enqueued with singleton keys so several workers never duplicate it. */
async function schedule(db: Db) {
  const hour = new Date().toISOString().slice(0, 13);
  await enqueue(db, 'housekeeping', {}, { singletonKey: `housekeeping:${hour}` });
  const wss = await db.select({ id: schema.workspace.id }).from(schema.workspace);
  const day = new Date().toISOString().slice(0, 10);
  for (const w of wss) await enqueue(db, 'retention.sweep', { workspaceId: w.id }, { singletonKey: `sweep:${w.id}:${day}` });
  // Krisp polling fallback every 30 minutes for API-key connections (webhooks are the primary path).
  const slot = Math.floor(Date.now() / 1_800_000);
  const conns = await db.select({ id: schema.integrationConnection.id }).from(schema.integrationConnection)
    .where(and(eq(schema.integrationConnection.provider, 'krisp_api'), eq(schema.integrationConnection.status, 'connected')));
  for (const c of conns) await enqueue(db, 'krisp.sync', { connectionId: c.id }, { singletonKey: `ksync:${c.id}:${slot}`, maxAttempts: 1 });
}

async function heartbeat(db: Db) {
  // A file the container health check can read (no HTTP port on the worker).
  await writeFile('/tmp/kestrel-worker-heartbeat', new Date().toISOString()).catch(() => {});
  await db.execute(sql`insert into worker_heartbeat (worker_id, beat_at, started_at, version) values (${WORKER_ID}, now(), now(), ${process.env.KESTREL_COMMIT ?? 'dev'})
    on conflict (worker_id) do update set beat_at = now()`);
}

async function loop(db: Db) {
  while (!stopping) {
    if (inflight.size >= CONCURRENCY) { await Promise.race(inflight); continue; }
    let job: ClaimedJob | null = null;
    try { job = await claim(db, WORKER_ID, QUEUES); } catch (e) { logger.error({ err: scrub(e) }, 'claim failed'); await sleep(5000); continue; }
    if (!job) { await sleep(1500); continue; }
    const j = job;
    const p = (async () => {
      const started = Date.now();
      try {
        await handle(db, j);
        await complete(db, j.id);
        logger.info({ queue: j.queue, id: j.id, ms: Date.now() - started }, 'job done');
      } catch (e) {
        const retry = !(e instanceof AiProviderError) || e.retryable;
        const dead = await fail(db, j, e, retry);
        logger.warn({ queue: j.queue, id: j.id, attempt: j.attempts, dead, err: scrub(e) }, 'job failed');
      }
    })();
    inflight.add(p);
    p.finally(() => inflight.delete(p));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  process.env.KESTREL_PROCESS = 'worker';
  config();
  installProviders();
  const db = await getDb();
  await workspaceSvc.ensureWorkspace(db);
  await heartbeat(db);
  const hb = setInterval(() => heartbeat(db).catch((e) => logger.warn({ err: scrub(e) }, 'heartbeat failed')), 30_000);
  const sc = setInterval(() => schedule(db).catch((e) => logger.warn({ err: scrub(e) }, 'schedule failed')), 60_000);
  await schedule(db);
  logger.info({ worker: WORKER_ID, concurrency: CONCURRENCY }, 'worker started');
  const stop = async (sig: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ sig }, 'worker stopping: finishing in-flight jobs');
    clearInterval(hb); clearInterval(sc);
    await Promise.race([Promise.allSettled([...inflight]), sleep(25_000)]);
    await db.execute(sql`delete from worker_heartbeat where worker_id = ${WORKER_ID}`).catch(() => {});
    await closeDb();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
  await loop(db);
}

void rows;
main().catch((e) => { logger.fatal({ err: scrub(e) }, 'worker crashed'); process.exit(1); });
