import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, migrate, pendingMigrations, rows } from '@kestrel/db';

describe('migrations', () => {
  it('apply cleanly to an empty database and are idempotent', async () => {
    const { db, close } = await createDb('pglite://memory');
    try {
      expect(await migrate(db)).toBeGreaterThanOrEqual(2);
      expect(await migrate(db)).toBe(0);
      expect(await pendingMigrations(db)).toEqual([]);
      const t = rows<{ n: number }>(await db.execute(sql`select count(*)::int as n from information_schema.tables where table_name in ('candidate','job_queue','audit_event')`));
      expect(t[0]?.n).toBe(3);
    } finally {
      await close();
    }
  });
});
