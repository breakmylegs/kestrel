import 'server-only';
import { getDb, type Db } from '@kestrel/db';
import { workspaceSvc, config } from '@kestrel/core';
import { installProviders } from '@kestrel/integrations';

type Boot = { db: Db; workspaceId: string; bootedAt: Date };
const g = globalThis as unknown as { __kestrelBoot?: Promise<Boot> };

/** One-time process boot: database handle, providers, the seeded workspace. Migrations run in the separate
 *  migrate step before the web process starts (never from a request). */
export function boot(): Promise<Boot> {
  if (!g.__kestrelBoot) {
    g.__kestrelBoot = (async () => {
      config();
      installProviders();
      const db = await getDb();
      const ws = await workspaceSvc.ensureWorkspace(db);
      return { db, workspaceId: ws.id, bootedAt: new Date() };
    })();
    g.__kestrelBoot.catch(() => { g.__kestrelBoot = undefined; });
  }
  return g.__kestrelBoot;
}
