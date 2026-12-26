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

// Expand-and-contract policy: anything that drops, rewrites or bulk-deletes data needs a person's approval first.
export const DESTRUCTIVE: [RegExp, string][] = [
  [/\bDROP\s+(TABLE|SCHEMA|DATABASE|INDEX\s+CONCURRENTLY|VIEW|TYPE)\b/i, 'drops an object'],
  [/\bALTER\s+TABLE\b[^;]*\bDROP\s+(COLUMN|CONSTRAINT)\b/i, 'drops a column or constraint'],
  [/\bALTER\s+TABLE\b[^;]*\bALTER\s+COLUMN\b[^;]*\b(TYPE|SET\s+DATA\s+TYPE)\b/i, 'changes a column type'],
  [/\bALTER\s+TABLE\b[^;]*\bRENAME\b/i, 'renames a table or column (old code breaks)'],
  [/\bTRUNCATE\b/i, 'truncates data'],
  [/\bDELETE\s+FROM\b/i, 'deletes rows'],
  [/\bUPDATE\s+(?:ONLY\s+)?(?:"[^"]+"|[\w.]+)(?:\s*\.\s*(?:"[^"]+"|\w+))?\s+SET\b/i, 'bulk-updates rows'],
  [/\bALTER\s+TABLE\b[^;]*\bSET\s+NOT\s+NULL\b/i, 'adds NOT NULL to an existing column'],
];

/** Reasons a migration needs a person's approval before it deploys (empty when it is additive only). */
export function classifyMigration(body: string): string[] {
  const code = body.replace(/--[^\n]*/g, '');
  return DESTRUCTIVE.filter(([re]) => re.test(code)).map(([, why]) => why);
}
