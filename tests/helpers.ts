import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, migrate, schema, type Db, type Role } from '@kestrel/db';
import { workspaceSvc, resetProviders, setProviders, resetConfigForTests, type Actor, type Providers, AiProviderError, GmailError } from '@kestrel/core';

export type TestEnv = { db: Db; close: () => Promise<void>; workspaceId: string; actors: Record<Role, Actor>; dir: string; other: { workspaceId: string; admin: Actor } };

let counter = 0;

export async function setup(): Promise<TestEnv> {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-test-'));
  process.env.DOCUMENT_DIR = join(dir, 'docs');
  process.env.QUARANTINE_DIR = join(dir, 'q');
  process.env.WORKSPACE_SLUG = 'test';
  process.env.AI_PROVIDER = 'litellm';
  process.env.LITELLM_BASE_URL = 'http://127.0.0.1:9/v1';
  process.env.APP_PUBLIC_URL = 'https://kestrel.example.test';
  resetConfigForTests();
  resetProviders();
  const { db, close } = await createDb('pglite://memory');
  await migrate(db);
  const ws = await workspaceSvc.ensureWorkspace(db);
  const mk = async (workspaceId: string, role: Role, name: string): Promise<Actor> => {
    const [u] = await db.insert(schema.appUser).values({ issuer: 'https://id.example.test', subject: `sub-${++counter}`, email: `${name.toLowerCase().replace(/\s/g, '.')}@example.test`, displayName: name }).returning();
    await db.insert(schema.workspaceMembership).values({ workspaceId, userId: u!.id, role });
    return { userId: u!.id, workspaceId, role, kind: 'user', displayName: name };
  };
  const actors = {
    workspace_admin: await mk(ws.id, 'workspace_admin', 'Ada Admin'),
    recruiter: await mk(ws.id, 'recruiter', 'Riley Recruiter'),
    hiring_manager: await mk(ws.id, 'hiring_manager', 'Harper Manager'),
    read_only: await mk(ws.id, 'read_only', 'Robin Reader'),
  };
  // A second workspace to prove isolation.
  const [w2] = await db.insert(schema.workspace).values({ name: 'Other', slug: `other-${counter}` }).returning();
  const [p2] = await db.insert(schema.pipelineDefinition).values({ workspaceId: w2!.id, name: 'Default', isDefault: true }).returning();
  await db.insert(schema.pipelineStage).values(workspaceSvc.DEFAULT_STAGES.map((s, i) => ({ workspaceId: w2!.id, pipelineId: p2!.id, position: i, ...s })));
  const admin2 = await mk(w2!.id, 'workspace_admin', 'Other Admin');
  return { db, close: async () => { await close(); rmSync(dir, { recursive: true, force: true }); }, workspaceId: ws.id, actors, dir, other: { workspaceId: w2!.id, admin: admin2 } };
}

export function mockProviders(over: Partial<Providers> = {}) {
  const sent: { raw: string }[] = [];
  const aiCalls: { system: string; input: string; schemaName: string }[] = [];
  const p: Providers = {
    ai: { configured: () => true, run: async (req) => { aiCalls.push(req); throw new AiProviderError('not_configured', 'no mock output'); } },
    google: {
      configured: () => true,
      authUrl: (state) => `https://accounts.example.test/auth?state=${state}`,
      exchange: async () => ({ refreshToken: 'rt-test-token', accessToken: 'at', scopes: ['openid', 'email', 'https://www.googleapis.com/auth/gmail.send'], email: 'riley@example.test' }),
      send: async (_rt, raw) => { sent.push({ raw }); return { id: `gm-${sent.length}`, threadId: 'th-1' }; },
      profileEmail: async () => 'riley@example.test',
      revoke: async () => {},
    },
    krisp: { testKey: async () => ({ ok: true }), listRecentMeetings: async () => [], getMeeting: async () => ({}) },
    scanner: { configured: () => true, scan: async (d) => (d.includes(Buffer.from('X5O!P%@AP')) ? { status: 'infected', detail: 'Eicar-Test-Signature' } : { status: 'clean' }) },
    ...over,
  };
  setProviders(p);
  return { sent, aiCalls, p };
}

export { GmailError, AiProviderError };
