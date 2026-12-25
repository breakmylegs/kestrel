import { readFileSync } from 'node:fs';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema';

export type Schema = typeof schema;
export type Db = PgDatabase<PgQueryResultHKT, Schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type DbOrTx = Db | Tx;

let cached: { db: Db; close: () => Promise<void> } | null = null;

/**
 * DATABASE_URL forms:
 *   postgres://user:pass@host:5432/db  production (node-postgres pool, modest size)
 *   pglite://<dir> or pglite://memory   tests and local end-to-end runs (embedded PostgreSQL)
 */
function urlFromEnv(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const file = process.env.DATABASE_URL_FILE;
  if (file) { try { return readFileSync(file, 'utf8').trim(); } catch { return ''; } }
  return '';
}

export async function createDb(url = urlFromEnv()): Promise<{ db: Db; close: () => Promise<void> }> {
  if (!url) throw new Error('DATABASE_URL is not set');
  if (url.startsWith('pglite://')) {
    const { PGlite } = await import('@electric-sql/pglite');
    const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
    const { drizzle } = await import('drizzle-orm/pglite');
    const dir = url.slice('pglite://'.length);
    const client = new PGlite({ ...(dir === 'memory' ? {} : { dataDir: dir }), extensions: { pg_trgm } });
    await client.waitReady;
    const db = drizzle(client, { schema }) as unknown as Db;
    return { db, close: () => client.close() };
  }
  const { Pool } = await import('pg');
  const pool = new Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX ?? 5),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: process.env.KESTREL_PROCESS ?? 'kestrel',
  });
  const db = drizzlePg(pool, { schema }) as unknown as Db;
  return { db, close: () => pool.end() };
}

/** Process-wide singleton (web and worker). */
export async function getDb(): Promise<Db> {
  const g = globalThis as unknown as { __kestrelDb?: Promise<{ db: Db; close: () => Promise<void> }> };
  if (!g.__kestrelDb) g.__kestrelDb = createDb();
  cached = await g.__kestrelDb;
  return cached.db;
}

export async function closeDb() {
  const g = globalThis as unknown as { __kestrelDb?: Promise<{ db: Db; close: () => Promise<void> }> };
  if (g.__kestrelDb) {
    const c = await g.__kestrelDb;
    await c.close();
    g.__kestrelDb = undefined;
  }
}

export { schema };
