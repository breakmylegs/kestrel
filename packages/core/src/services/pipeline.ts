import { eq, and, sql } from 'drizzle-orm';
import { schema, rows, type Db, type DbOrTx } from '@kestrel/db';
import { type Actor, requirePerm } from '../permissions';
import { recordActivity } from '../audit';
import { NotFoundError, ConflictError, ValidationError } from '../errors';
import { assertJobAccess } from './jobs';
import { stagesForJob } from './pipeline-helpers';

const CONTACT_LABEL: Record<schema.ContactStatus, string> = {
  not_contacted: 'Not contacted', draft_ready: 'Draft ready', contacted: 'Contacted', follow_up_due: 'Follow-up due',
  replied_positive: 'Replied positive', replied_neutral: 'Replied neutral', replied_negative: 'Replied negative',
  no_response: 'No response', do_not_contact: 'Do not contact', invalid_contact: 'Invalid contact details',
};
export const contactStatusLabel = (s: string) => CONTACT_LABEL[s as schema.ContactStatus] ?? s;

export async function getOpportunity(db: DbOrTx, actor: Actor, candidateJobId: string) {
  const [cj] = await db.select().from(schema.candidateJob).where(and(eq(schema.candidateJob.id, candidateJobId), eq(schema.candidateJob.workspaceId, actor.workspaceId)));
  if (!cj) throw new NotFoundError('Opportunity');
  await assertJobAccess(db, actor, cj.jobId);
  return cj;
}

/**
 * Move an opportunity to another stage. Always a deliberate human (or MCP-confirmed) action: AI never calls this.
 * Terminal stages record the outcome and reason. Transactional with history and activity.
 */
export async function moveStage(db: Db, actor: Actor, candidateJobId: string, toStageId: string, opts: { expectedVersion?: number; reason?: string } = {}) {
  requirePerm(actor, 'pipeline.move');
  const cj = await getOpportunity(db, actor, candidateJobId);
  const stages = await stagesForJob(db, cj.jobId);
  const to = stages.find((s) => s.id === toStageId);
  if (!to) throw new ValidationError('That stage is not part of this job pipeline.');
  if (actor.kind === 'mcp' && (to.kind === 'hired' || to.kind === 'rejected')) throw new ValidationError('Hired and rejected can only be set in the app.');
  if (cj.stageId === toStageId) return cj;
  const from = stages.find((s) => s.id === cj.stageId);
  if ((to.kind === 'rejected' || to.kind === 'withdrawn') && !opts.reason?.trim()) throw new ValidationError('Give a reason for this outcome.');
  return db.transaction(async (tx) => {
    const conds = [eq(schema.candidateJob.id, candidateJobId)];
    if (opts.expectedVersion !== undefined) conds.push(eq(schema.candidateJob.version, opts.expectedVersion));
    const terminal = to.kind === 'hired' || to.kind === 'rejected' || to.kind === 'withdrawn';
    const res = await tx.update(schema.candidateJob).set({
      stageId: toStageId, stageEnteredAt: new Date(), lastActivityAt: new Date(), updatedAt: new Date(),
      version: sql`${schema.candidateJob.version} + 1` as unknown as number,
      outcome: terminal ? to.kind : null, outcomeReason: terminal ? (opts.reason?.slice(0, 500) ?? null) : null,
    }).where(and(...conds)).returning();
    if (!res.length) throw new ConflictError();
    await tx.insert(schema.candidateJobStageHistory).values({
      workspaceId: actor.workspaceId, candidateJobId, jobId: cj.jobId, fromStageId: cj.stageId, toStageId, changedBy: actor.kind === 'system' ? null : actor.userId, reason: opts.reason?.slice(0, 500) ?? null,
    });
    await recordActivity(tx, actor, {
      type: 'stage.changed', summary: `Moved from ${from?.name ?? 'start'} to ${to.name}`, candidateId: cj.candidateId, jobId: cj.jobId, candidateJobId,
      data: { from: from?.key, to: to.key, reason: opts.reason?.slice(0, 200) ?? null },
    });
    return res[0]!;
  });
}

export async function setContactStatus(db: DbOrTx, actor: Actor, candidateJobId: string, status: schema.ContactStatus, note?: string) {
  requirePerm(actor, 'response.record');
  if (!schema.CONTACT_STATUSES.includes(status)) throw new ValidationError('Unknown contact status.');
  const cj = await getOpportunity(db, actor, candidateJobId);
  if (cj.contactStatus === status) return cj;
  const patch: Partial<schema.CandidateJobRow> = { contactStatus: status, lastActivityAt: new Date(), updatedAt: new Date() };
  if (status === 'contacted' && !cj.firstContactedAt) patch.firstContactedAt = new Date();
  if (status.startsWith('replied') && !cj.firstRepliedAt) patch.firstRepliedAt = new Date();
  const [u] = await db.update(schema.candidateJob).set(patch).where(eq(schema.candidateJob.id, candidateJobId)).returning();
  await recordActivity(db, actor, {
    type: 'contact_status.changed', summary: `Contact status: ${contactStatusLabel(cj.contactStatus)} → ${contactStatusLabel(status)}`,
    candidateId: cj.candidateId, jobId: cj.jobId, candidateJobId, data: { from: cj.contactStatus, to: status, note: note?.slice(0, 200) ?? null },
  });
  return u!;
}

export async function setNextAction(db: Db, actor: Actor, candidateJobId: string, nextAction: string | null, due: Date | null, priority?: 'low' | 'normal' | 'high') {
  requirePerm(actor, 'candidate.write');
  await getOpportunity(db, actor, candidateJobId);
  const [u] = await db.update(schema.candidateJob).set({ nextAction: nextAction?.slice(0, 300) ?? null, nextActionDue: due, ...(priority ? { priority } : {}), updatedAt: new Date() })
    .where(eq(schema.candidateJob.id, candidateJobId)).returning();
  return u!;
}

export async function removeFromJob(db: Db, actor: Actor, candidateJobId: string) {
  requirePerm(actor, 'pipeline.move');
  const cj = await getOpportunity(db, actor, candidateJobId);
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local kestrel.allow_rewrite = 'on'`);
    await recordActivity(tx, actor, { type: 'opportunity.removed', summary: 'Removed from job', candidateId: cj.candidateId, jobId: cj.jobId });
    await tx.delete(schema.candidateJob).where(eq(schema.candidateJob.id, candidateJobId));
  });
}

/** Board data: stages with their opportunities (candidate card fields, latest evidence coverage). */
export async function jobBoard(db: Db, actor: Actor, jobId: string, opts: { q?: string; ownerId?: string; contactStatus?: string } = {}) {
  await assertJobAccess(db, actor, jobId);
  const stages = await stagesForJob(db, jobId);
  const conds = [sql`cj.job_id = ${jobId}`, sql`cj.workspace_id = ${actor.workspaceId}`];
  if (opts.q) conds.push(sql`(lower(c.full_name) like ${'%' + opts.q.toLowerCase() + '%'} or lower(coalesce(c.current_employer,'')) like ${'%' + opts.q.toLowerCase() + '%'})`);
  if (opts.ownerId) conds.push(sql`cj.owner_id = ${opts.ownerId}`);
  if (opts.contactStatus) conds.push(sql`cj.contact_status = ${opts.contactStatus}`);
  const cards = rows<{
    id: string; candidate_id: string; stage_id: string; full_name: string; current_title: string | null; current_employer: string | null; tags: string[];
    contact_status: string; priority: string; next_action: string | null; next_action_due: string | null; last_activity_at: string; stage_entered_at: string;
    coverage: number | null; review: string; version: number; owner_name: string | null;
  }>(await db.execute(sql`
    select cj.id, cj.candidate_id, cj.stage_id, c.full_name, c.current_title, c.current_employer, c.tags, cj.contact_status, cj.priority, cj.next_action,
      cj.next_action_due, cj.last_activity_at, cj.stage_entered_at, cj.human_review_status as review, cj.version, u.display_name as owner_name,
      (select a.coverage from ai_analysis a where a.candidate_job_id = cj.id and a.kind = 'cv_assessment' and a.status = 'succeeded' order by a.created_at desc limit 1) as coverage
    from candidate_job cj join candidate c on c.id = cj.candidate_id left join app_user u on u.id = cj.owner_id
    where ${sql.join(conds, sql` and `)}
    order by case cj.priority when 'high' then 0 when 'normal' then 1 else 2 end, cj.last_activity_at desc`));
  return { stages, cards };
}
