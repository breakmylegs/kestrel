// node migrate.mjs            apply pending migrations (one transaction per file), print what ran
// node migrate.mjs --status   print JSON {applied:[...], pending:[{name, destructive, reasons}]} and change nothing
import { createDb } from './client';
import { migrate, pendingMigrations, listMigrations, classifyMigration } from './migrate';

const { db, close } = await createDb();
try {
  if (process.argv.includes('--status')) {
    const pending = await pendingMigrations(db);
    const all = listMigrations();
    const out = pending.map((name) => {
      const body = all.find((m) => m.name === name)?.body ?? '';
      const reasons = classifyMigration(body);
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
