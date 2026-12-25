// node migrate.mjs            apply pending migrations (one transaction per file), print what ran
// node migrate.mjs --status   print JSON {applied:[...], pending:[{name, destructive, reasons}]} and change nothing
import { createDb } from './client';
import { migrate, pendingMigrations, listMigrations } from './migrate';

// Expand-and-contract policy: anything that drops, rewrites or bulk-deletes data needs a person's approval first.
const DESTRUCTIVE: [RegExp, string][] = [
  [/\bDROP\s+(TABLE|SCHEMA|DATABASE|INDEX\s+CONCURRENTLY|VIEW|TYPE)\b/i, 'drops an object'],
  [/\bALTER\s+TABLE\b[^;]*\bDROP\s+(COLUMN|CONSTRAINT)\b/i, 'drops a column or constraint'],
  [/\bALTER\s+TABLE\b[^;]*\bALTER\s+COLUMN\b[^;]*\b(TYPE|SET\s+DATA\s+TYPE)\b/i, 'changes a column type'],
  [/\bALTER\s+TABLE\b[^;]*\bRENAME\b/i, 'renames a table or column (old code breaks)'],
  [/\bTRUNCATE\b/i, 'truncates data'],
  [/\bDELETE\s+FROM\b/i, 'deletes rows'],
  [/\bUPDATE\s+\w+\s+SET\b/i, 'bulk-updates rows'],
  [/\bALTER\s+TABLE\b[^;]*\bSET\s+NOT\s+NULL\b/i, 'adds NOT NULL to an existing column'],
];

const { db, close } = await createDb();
try {
  if (process.argv.includes('--status')) {
    const pending = await pendingMigrations(db);
    const all = listMigrations();
    const out = pending.map((name) => {
      const body = all.find((m) => m.name === name)?.body ?? '';
      const reasons = DESTRUCTIVE.filter(([re]) => re.test(body)).map(([, why]) => why);
      return { name, destructive: reasons.length > 0, reasons };
    });
    process.stdout.write(JSON.stringify({ total: all.length, pending: out }) + '\n');
  } else {
    const n = await migrate(db, (m) => console.log(m));
    console.log(n ? `migrations applied: ${n}` : 'database is up to date');
  }
} finally {
  await close();
}
