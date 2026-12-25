import { eq, and } from 'drizzle-orm';
import { schema, type Db, type DbOrTx, type WorkspaceSettings } from '@kestrel/db';
import { config } from '../config';
import { type Actor, requirePerm } from '../permissions';
import { audit } from '../audit';
import { ValidationError } from '../errors';

export const DEFAULT_STAGES: { key: string; name: string; kind: schema.StageKind; milestone: string | null }[] = [
  { key: 'identified', name: 'Identified', kind: 'open', milestone: 'identified' },
  { key: 'to_contact', name: 'To contact', kind: 'open', milestone: null },
  { key: 'contacted', name: 'Contacted', kind: 'open', milestone: 'contacted' },
  { key: 'replied', name: 'Replied', kind: 'open', milestone: 'replied' },
  { key: 'recruiter_screen', name: 'Recruiter screen', kind: 'open', milestone: 'screen' },
  { key: 'submitted', name: 'Submitted', kind: 'open', milestone: 'submitted' },
  { key: 'client_interview', name: 'Client interview', kind: 'open', milestone: 'interview' },
  { key: 'final_interview', name: 'Final interview', kind: 'open', milestone: 'interview' },
  { key: 'offer', name: 'Offer', kind: 'open', milestone: 'offer' },
  { key: 'hired', name: 'Hired', kind: 'hired', milestone: 'hired' },
  { key: 'rejected', name: 'Rejected', kind: 'rejected', milestone: null },
  { key: 'withdrawn', name: 'Withdrawn', kind: 'withdrawn', milestone: null },
  { key: 'on_hold', name: 'On hold', kind: 'on_hold', milestone: null },
];

// Examples only. An administrator must choose and document the organisation's own policy; none is presented as
// legally correct.
export const EXAMPLE_RETENTION = [
  { name: 'Example: review 6 months after last activity', reviewAfterDays: 183, action: 'review' },
  { name: 'Example: review 12 months after last activity', reviewAfterDays: 365, action: 'review' },
  { name: 'Example: review 24 months after last activity', reviewAfterDays: 730, action: 'review' },
];

export const DEFAULT_SETTINGS: Required<Pick<WorkspaceSettings, 'stalledDays' | 'linkedinNoteLimit' | 'linkedinMessageLimit' | 'blockAiOnUnknownConsent' | 'rawPayloadRetentionDays' | 'aiEnabled'>> = {
  stalledDays: 10,
  linkedinNoteLimit: 300,
  linkedinMessageLimit: 1900,
  blockAiOnUnknownConsent: true,
  rawPayloadRetentionDays: 7,
  aiEnabled: true,
};

export function settingsOf(w: { settings: WorkspaceSettings }) {
  return { ...DEFAULT_SETTINGS, ...w.settings };
}

/** Idempotent: creates the single seeded workspace, its default pipeline, example retention options and the
 *  default IdP role mappings (claim values equal to the application role keys). */
export async function ensureWorkspace(db: Db): Promise<schema.InferWorkspace> {
  const cfg = config();
  let [w] = await db.select().from(schema.workspace).where(eq(schema.workspace.slug, cfg.WORKSPACE_SLUG));
  if (!w) {
    [w] = await db.insert(schema.workspace).values({ name: cfg.WORKSPACE_NAME, slug: cfg.WORKSPACE_SLUG, settings: {} })
      .onConflictDoNothing().returning();
    if (!w) [w] = await db.select().from(schema.workspace).where(eq(schema.workspace.slug, cfg.WORKSPACE_SLUG));
  }
  const workspaceId = w!.id;
  const pipes = await db.select().from(schema.pipelineDefinition).where(eq(schema.pipelineDefinition.workspaceId, workspaceId));
  if (!pipes.length) {
    await db.transaction(async (tx) => {
      const [p] = await tx.insert(schema.pipelineDefinition).values({ workspaceId, name: 'Default pipeline', isDefault: true }).returning();
      await tx.insert(schema.pipelineStage).values(DEFAULT_STAGES.map((s, i) => ({ workspaceId, pipelineId: p!.id, position: i, ...s })));
      await tx.insert(schema.retentionPolicy).values(EXAMPLE_RETENTION.map((r) => ({ workspaceId, ...r, isExample: true })));
      await tx.insert(schema.roleMapping).values(schema.ROLES.map((role) => ({ workspaceId, claimValue: role, role }))).onConflictDoNothing();
    });
  }
  return w! as schema.InferWorkspace;
}

export async function getWorkspace(db: DbOrTx, id: string) {
  const [w] = await db.select().from(schema.workspace).where(eq(schema.workspace.id, id));
  return w!;
}

export async function defaultPipeline(db: DbOrTx, workspaceId: string) {
  const [p] = await db.select().from(schema.pipelineDefinition)
    .where(and(eq(schema.pipelineDefinition.workspaceId, workspaceId), eq(schema.pipelineDefinition.isDefault, true)));
  return p!;
}

export async function updateSettings(db: Db, actor: Actor, patch: Partial<WorkspaceSettings>) {
  requirePerm(actor, 'admin.settings');
  const w = await getWorkspace(db, actor.workspaceId);
  const next = { ...w.settings, ...patch };
  if (next.stalledDays !== undefined) next.stalledDays = Math.max(1, Math.min(120, Math.round(next.stalledDays)));
  if (next.rawPayloadRetentionDays !== undefined) next.rawPayloadRetentionDays = Math.max(0, Math.min(30, Math.round(next.rawPayloadRetentionDays)));
  await db.update(schema.workspace).set({ settings: next, updatedAt: new Date() }).where(eq(schema.workspace.id, actor.workspaceId));
  await audit(db, actor, 'settings.update', { targetType: 'workspace', targetId: actor.workspaceId, detail: { keys: Object.keys(patch) } });
  return next;
}

/** Rename the workspace (shown in the navigation rail and page titles). Administrators only, audited. */
export async function renameWorkspace(db: Db, actor: Actor, name: string) {
  requirePerm(actor, 'admin.settings');
  const n = name.trim().replace(/\s+/g, ' ');
  if (n.length < 2 || n.length > 80) throw new ValidationError('Use a workspace name of 2 to 80 characters.');
  const w = await getWorkspace(db, actor.workspaceId);
  await db.update(schema.workspace).set({ name: n, updatedAt: new Date() }).where(eq(schema.workspace.id, actor.workspaceId));
  await audit(db, actor, 'workspace.rename', { targetType: 'workspace', targetId: actor.workspaceId, detail: { from: w.name, to: n } });
  return n;
}
