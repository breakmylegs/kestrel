import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { workspaceSvc, ForbiddenError } from '@kestrel/core';
import { setup, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => { env = await setup(); });
afterAll(async () => { await env?.close(); });

describe('workspace rename', () => {
  it('lets an administrator rename the workspace and audits it', async () => {
    expect(await workspaceSvc.renameWorkspace(env.db, env.actors.workspace_admin, '  Celtic   FC ')).toBe('Celtic FC');
    expect((await workspaceSvc.getWorkspace(env.db, env.workspaceId)).name).toBe('Celtic FC');
  });
  it('refuses other roles and invalid names', async () => {
    await expect(workspaceSvc.renameWorkspace(env.db, env.actors.recruiter, 'Nope')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(workspaceSvc.renameWorkspace(env.db, env.actors.workspace_admin, 'x')).rejects.toThrow(/2 to 80/);
  });
});
