import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import type { Db } from './client';

/**
 * Explicit SQL migrations: every *.sql file in packages/db/migrations, applied in name order inside one transaction
 * each, recorded in kestrel_migration with its checksum. A changed, already-applied file stops the run.
 * Statements are separated by drizzle-kit's "--> statement-breakpoint" marker or by blank-line-terminated semicolons.
 */
export function migrationsDir(): string {
  if (process.env.KESTREL_MIGRATIONS_DIR) return process.env.KESTREL_MIGRATIONS_DIR;
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, '..', 'migrations');
}

export function listMigrations(dir = migrationsDir()) {
  return readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((name) => {
    const body = readFileSync(join(dir, name), 'utf8');
    return { name, body, checksum: createHash('sha256').update(body).digest('hex') };
  });
}

function split(body: string): string[] {
  const parts = body.includes('--> statement-breakpoint') ? body.split('--> statement-breakpoint') : body.split(/;\s*\n(?=\s*\n|--|\s*[A-Za-z])/);
  return parts.map((s) => s.trim().replace(/;$/, '')).filter((s) => s && !/^(--[^\n]*\n?)+$/.test(s));
}

export async function migrate(db: Db, log: (m: string) => void = () => {}) {
  await db.execute(sql`create table if not exists kestrel_migration (name text primary key, checksum text not null, applied_at timestamptz not null default now())`);
  const applied = new Map<string, string>();
  const rows = await db.execute(sql`select name, checksum from kestrel_migration`);
  for (const r of (rows as unknown as { rows: { name: string; checksum: string }[] }).rows ?? (rows as unknown as { name: string; checksum: string }[])) applied.set(r.name, r.checksum);
  let count = 0;
  for (const m of listMigrations()) {
    const prev = applied.get(m.name);
    if (prev) {
      if (prev !== m.checksum) throw new Error(`migration ${m.name} changed after it was applied`);
      continue;
    }
    await db.transaction(async (tx) => {
      for (const stmt of split(m.body)) await tx.execute(sql.raw(stmt));
      await tx.execute(sql`insert into kestrel_migration (name, checksum) values (${m.name}, ${m.checksum})`);
    });
    log(`applied ${m.name}`);
    count++;
  }
  return count;
}

export async function pendingMigrations(db: Db): Promise<string[]> {
  try {
    const rows = await db.execute(sql`select name from kestrel_migration`);
    const list = ((rows as unknown as { rows: { name: string }[] }).rows ?? (rows as unknown as { name: string }[])).map((r) => r.name);
    return listMigrations().map((m) => m.name).filter((n) => !list.includes(n));
  } catch {
    return listMigrations().map((m) => m.name);
  }
}
