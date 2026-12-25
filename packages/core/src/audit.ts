import { schema, type DbOrTx } from '@kestrel/db';
import type { Actor } from './permissions';
import { logger } from './logger';

export async function audit(db: DbOrTx, actor: Partial<Actor> | null, action: string, opts: {
  targetType?: string; targetId?: string; outcome?: 'success' | 'denied' | 'failure'; detail?: Record<string, unknown>; workspaceId?: string;
} = {}) {
  await db.insert(schema.auditEvent).values({
    workspaceId: opts.workspaceId ?? actor?.workspaceId ?? null,
    actorId: actor?.userId ?? null,
    actorKind: actor?.kind ?? 'system',
    action,
    targetType: opts.targetType,
    targetId: opts.targetId,
    outcome: opts.outcome ?? 'success',
    ip: actor?.ip,
    detail: opts.detail ?? {},
  });
  logger.info({ action, targetType: opts.targetType, targetId: opts.targetId, outcome: opts.outcome ?? 'success' }, 'audit');
}

export type ActivityInput = {
  type: string;
  summary: string;
  candidateId?: string | null;
  jobId?: string | null;
  candidateJobId?: string | null;
  channel?: string | null;
  data?: Record<string, unknown>;
  occurredAt?: Date;
};

/** Append one immutable business activity entry. */
export async function recordActivity(db: DbOrTx, actor: Actor, a: ActivityInput) {
  const [row] = await db.insert(schema.activity).values({
    workspaceId: actor.workspaceId,
    actorId: actor.kind === 'system' || actor.kind === 'webhook' ? null : actor.userId,
    actorKind: actor.kind,
    type: a.type,
    summary: a.summary,
    candidateId: a.candidateId ?? null,
    jobId: a.jobId ?? null,
    candidateJobId: a.candidateJobId ?? null,
    channel: a.channel ?? null,
    data: a.data ?? {},
    occurredAt: a.occurredAt ?? new Date(),
  }).returning({ id: schema.activity.id });
  return row!.id;
}

export const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
export function systemActor(workspaceId: string, kind: 'system' | 'webhook' = 'system'): Actor {
  return { userId: SYSTEM_USER, workspaceId, role: 'workspace_admin', kind };
}
