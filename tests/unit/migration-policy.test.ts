import { describe, it, expect } from 'vitest';
import { classifyMigration, listMigrations } from '@kestrel/db';

describe('migration approval policy', () => {
  it('flags bulk updates with quoted, schema-qualified and plain names', () => {
    expect(classifyMigration(`UPDATE "app_user" SET "theme" = 'x';`)).toContain('bulk-updates rows');
    expect(classifyMigration(`update public.app_user set theme = 'x'`)).toContain('bulk-updates rows');
    expect(classifyMigration(`UPDATE "public"."app_user" SET a = 1`)).toContain('bulk-updates rows');
    expect(classifyMigration(`ALTER TABLE "job" DROP COLUMN "x"`)).toContain('drops a column or constraint');
    expect(classifyMigration(`DROP TABLE "x"`)).toContain('drops an object');
  });
  it('treats additive changes and comments as safe', () => {
    expect(classifyMigration(`ALTER TABLE "app_user" ALTER COLUMN "theme" SET DEFAULT 'x';\n-- UPDATE "x" SET y = 1 (comment only)`)).toEqual([]);
    expect(classifyMigration(`CREATE TABLE "t" ("id" uuid PRIMARY KEY)`)).toEqual([]);
  });
  it('classifies the shipped migrations as expected', () => {
    const byName = Object.fromEntries(listMigrations().map((m) => [m.name, classifyMigration(m.body)]));
    expect(byName['0000_init.sql']).toEqual([]);
    expect(byName['0001_webhook_payload.sql']).toEqual([]);
    expect(byName['0002_fightmilk_default.sql']).toEqual(['bulk-updates rows']);
  });
});
