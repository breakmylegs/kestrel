import { eq, and, desc, asc, sql, inArray, ilike, or } from 'drizzle-orm';
import { z } from 'zod';
import { schema, rows, type Db, type DbOrTx } from '@kestrel/db';
import { type Actor, requirePerm, can, isJobScoped } from '../permissions';
import { recordActivity, audit } from '../audit';
import { NotFoundError, ConflictError, ValidationError } from '../errors';
import { normaliseTags } from '../normalise';
import { defaultPipeline } from './workspace';

const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

export const JobInput = z.object({
  title: z.string().trim().min(1, 'Enter a job title').max(200),
  reference: opt(60),
  companyName: opt(160),
  location: opt(160),
  workArrangement: z.enum(['remote', 'hybrid', 'office']).optional().nullable(),
  employmentType: z.enum(['permanent', 'contract', 'fixed_term', 'part_time']).optional().nullable(),
  compensationNotes: opt(2000),
  compensationRestricted: z.boolean().optional(),
  ownerId: z.string().uuid().optional().nullable(),
  hiringManagerId: z.string().uuid().optional().nullable(),
  hiringManagerName: opt(160),
  targetFillDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('').transform(() => null)),
  description: opt(50_000),
  recruiterNotes: opt(20_000),
  hiringManagerNotes: opt(20_000),
  sellPoints: opt(10_000),
  disqualifiers: opt(5_000),
  tags: z.any().optional(),
  customFields: z.record(z.string(), z.string().max(500)).optional(),
  retentionPolicyId: z.string().uuid().optional().nullable(),
});
export type JobInputT = z.input<typeof JobInput>;

async function companyId(db: DbOrTx, workspaceId: string, name: string | null | undefined) {
  if (!name) return null;
  const [existing] = await db.select({ id: schema.company.id }).from(schema.company)
    .where(and(eq(schema.company.workspaceId, workspaceId), sql`lower(${schema.company.name}) = lower(${name})`));
  if (existing) return existing.id;
  const [c] = await db.insert(schema.company).values({ workspaceId, name }).onConflictDoNothing().returning({ id: schema.company.id });
  if (c) return c.id;
  const [again] = await db.select({ id: schema.company.id }).from(schema.company)
    .where(and(eq(schema.company.workspaceId, workspaceId), sql`lower(${schema.company.name}) = lower(${name})`));
  return again!.id;
}

/** Throws NotFound unless the actor can see this job (workspace and hiring-manager scope). */
export async function assertJobAccess(db: DbOrTx, actor: Actor, jobId: string) {
  requirePerm(actor, 'record.read');
  const [j] = await db.select().from(schema.job).where(and(eq(schema.job.id, jobId), eq(schema.job.workspaceId, actor.workspaceId)));
  if (!j) throw new NotFoundError('Job');
  if (isJobScoped(actor) && j.hiringManagerId !== actor.userId) throw new NotFoundError('Job');
  return j;
}

export function redactJob<T extends { compensationNotes: string | null; compensationRestricted: boolean }>(actor: Actor, j: T): T {
  if (j.compensationRestricted && !can(actor, 'compensation.read')) return { ...j, compensationNotes: null };
  return j;
}

export type JobListFilter = { state?: string; q?: string; ownerId?: string; companyId?: string };

export async function listJobs(db: Db, actor: Actor, f: JobListFilter = {}) {
  requirePerm(actor, 'record.read');
  const conds = [eq(schema.job.workspaceId, actor.workspaceId)];
  if (f.state && f.state !== 'all') conds.push(eq(schema.job.state, f.state as schema.JobState));
  else if (!f.state) conds.push(inArray(schema.job.state, ['open', 'paused']));
  if (f.ownerId) conds.push(eq(schema.job.ownerId, f.ownerId));
  if (f.companyId) conds.push(eq(schema.job.companyId, f.companyId));
  if (f.q) conds.push(or(ilike(schema.job.title, `%${f.q}%`), ilike(schema.job.reference, `%${f.q}%`))!);
  if (isJobScoped(actor)) conds.push(eq(schema.job.hiringManagerId, actor.userId));
  const list = await db.select({
    id: schema.job.id, title: schema.job.title, reference: schema.job.reference, state: schema.job.state, location: schema.job.location,
    workArrangement: schema.job.workArrangement, companyName: schema.company.name, companyId: schema.job.companyId, ownerId: schema.job.ownerId,
    ownerName: schema.appUser.displayName, openedAt: schema.job.openedAt, targetFillDate: schema.job.targetFillDate, createdAt: schema.job.createdAt,
    tags: schema.job.tags,
  }).from(schema.job)
    .leftJoin(schema.company, eq(schema.company.id, schema.job.companyId))
    .leftJoin(schema.appUser, eq(schema.appUser.id, schema.job.ownerId))
    .where(and(...conds)).orderBy(desc(schema.job.createdAt)).limit(500);
  if (!list.length) return [];
  const ids = list.map((j) => j.id);
  const stats = rows<{ job_id: string; total: number; active: number; replied: number; contacted: number; last_activity: string | null; stalled: number }>(await db.execute(sql`
    select cj.job_id, count(*)::int as total,
      count(*) filter (where ps.kind = 'open')::int as active,
      count(*) filter (where cj.first_replied_at is not null)::int as replied,
      count(*) filter (where cj.first_contacted_at is not null)::int as contacted,
      max(cj.last_activity_at) as last_activity,
      count(*) filter (where ps.kind = 'open' and cj.last_activity_at < now() - make_interval(days => coalesce((w.settings->>'stalledDays')::int, 10))))::int as stalled
    from candidate_job cj join pipeline_stage ps on ps.id = cj.stage_id join workspace w on w.id = cj.workspace_id
    where cj.workspace_id = ${actor.workspaceId} and cj.job_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
    group by cj.job_id`));
  const byJob = new Map(stats.map((s) => [s.job_id, s]));
  return list.map((j) => {
    const s = byJob.get(j.id);
    return {
      ...j,
      pipelineTotal: s?.total ?? 0, pipelineActive: s?.active ?? 0, stalled: s?.stalled ?? 0,
      replyRate: s && s.contacted ? Math.round((s.replied / s.contacted) * 100) : null,
      lastActivityAt: s?.last_activity ?? null,
    };
  });
}

export async function getJob(db: Db, actor: Actor, jobId: string) {
  const j = await assertJobAccess(db, actor, jobId);
  const [co] = j.companyId ? await db.select().from(schema.company).where(eq(schema.company.id, j.companyId)) : [];
  const criteria = await db.select().from(schema.jobCriterion).where(eq(schema.jobCriterion.jobId, jobId)).orderBy(asc(schema.jobCriterion.key));
  const userIds = [j.ownerId, j.hiringManagerId].filter(Boolean) as string[];
  const users = userIds.length
    ? await db.select({ id: schema.appUser.id, name: schema.appUser.displayName }).from(schema.appUser).where(inArray(schema.appUser.id, userIds))
    : [];
  const name = (id: string | null) => users.find((u) => u.id === id)?.name ?? null;
  return { ...redactJob(actor, j), companyName: co?.name ?? null, criteria, ownerName: name(j.ownerId), hiringManagerUserName: name(j.hiringManagerId) };
}

export async function createJob(db: Db, actor: Actor, input: JobInputT) {
  requirePerm(actor, 'job.write');
  const v = JobInput.parse(input);
  return db.transaction(async (tx) => {
    const pipe = await defaultPipeline(tx, actor.workspaceId);
    const [j] = await tx.insert(schema.job).values({
      workspaceId: actor.workspaceId, title: v.title, reference: v.reference, companyId: await companyId(tx, actor.workspaceId, v.companyName),
      location: v.location, workArrangement: v.workArrangement ?? null, employmentType: v.employmentType ?? null,
      compensationNotes: v.compensationNotes, compensationRestricted: v.compensationRestricted ?? true,
      ownerId: v.ownerId ?? actor.userId, hiringManagerId: v.hiringManagerId ?? null, hiringManagerName: v.hiringManagerName,
      targetFillDate: v.targetFillDate ?? null, description: v.description, recruiterNotes: v.recruiterNotes,
      hiringManagerNotes: v.hiringManagerNotes, sellPoints: v.sellPoints, disqualifiers: v.disqualifiers,
      tags: normaliseTags(v.tags), customFields: v.customFields ?? {}, pipelineId: pipe.id, state: 'open', openedAt: new Date(),
      retentionPolicyId: v.retentionPolicyId ?? null,
    }).returning();
    await recordActivity(tx, actor, { type: 'job.created', summary: `Job created: ${j!.title}`, jobId: j!.id });
    return j!;
  });
}

export async function updateJob(db: Db, actor: Actor, jobId: string, expectedVersion: number, input: Partial<JobInputT>) {
  requirePerm(actor, 'job.write');
  await assertJobAccess(db, actor, jobId);
  const v = JobInput.partial().parse(input);
  return db.transaction(async (tx) => {
    const patch: Partial<typeof schema.job.$inferInsert> = { updatedAt: new Date(), version: sql`${schema.job.version} + 1` as unknown as number };
    for (const k of ['title', 'reference', 'location', 'workArrangement', 'employmentType', 'compensationNotes', 'compensationRestricted', 'ownerId',
      'hiringManagerId', 'hiringManagerName', 'targetFillDate', 'description', 'recruiterNotes', 'hiringManagerNotes', 'sellPoints', 'disqualifiers',
      'customFields', 'retentionPolicyId'] as const) {
      if (k in v && v[k] !== undefined) (patch as Record<string, unknown>)[k] = v[k];
    }
    if ('tags' in input) patch.tags = normaliseTags(v.tags);
    if ('companyName' in input) patch.companyId = await companyId(tx, actor.workspaceId, v.companyName);
    const res = await tx.update(schema.job).set(patch)
      .where(and(eq(schema.job.id, jobId), eq(schema.job.workspaceId, actor.workspaceId), eq(schema.job.version, expectedVersion))).returning();
    if (!res.length) throw new ConflictError();
    await recordActivity(tx, actor, { type: 'job.updated', summary: 'Job details updated', jobId, data: { fields: Object.keys(input) } });
    return res[0]!;
  });
}

export async function setJobState(db: Db, actor: Actor, jobId: string, state: schema.JobState) {
  requirePerm(actor, 'job.write');
  const j = await assertJobAccess(db, actor, jobId);
  if (!schema.JOB_STATES.includes(state)) throw new ValidationError('Unknown job state.');
  const closed = ['filled', 'cancelled', 'archived'].includes(state);
  await db.transaction(async (tx) => {
    await tx.update(schema.job).set({
      state, updatedAt: new Date(), closedAt: closed ? (j.closedAt ?? new Date()) : null, openedAt: state === 'open' ? (j.openedAt ?? new Date()) : j.openedAt,
    }).where(eq(schema.job.id, jobId));
    await recordActivity(tx, actor, { type: 'job.state', summary: `Job ${state}`, jobId, data: { from: j.state, to: state } });
  });
}

// ---------------------------------------------------------------- criteria
export const CriterionInput = z.object({
  name: z.string().trim().min(1, 'Name the criterion').max(160),
  description: z.string().trim().max(2000).optional().nullable(),
  requirement: z.enum(['required', 'preferred']),
  weight: z.coerce.number().int().min(1).max(5),
  evidenceGuidance: z.string().trim().max(2000).optional().nullable(),
  active: z.boolean().optional(),
});

async function nextKey(tx: DbOrTx, jobId: string) {
  const r = rows<{ n: number }>(await tx.execute(sql`select coalesce(max(nullif(regexp_replace(key, '\\D', '', 'g'), '')::int), 0) + 1 as n from job_criterion where job_id = ${jobId}`));
  return `C${r[0]?.n ?? 1}`;
}

export async function addCriterion(db: Db, actor: Actor, jobId: string, input: z.input<typeof CriterionInput>) {
  requirePerm(actor, 'criteria.write');
  await assertJobAccess(db, actor, jobId);
  const v = CriterionInput.parse(input);
  return db.transaction(async (tx) => {
    const [c] = await tx.insert(schema.jobCriterion).values({
      workspaceId: actor.workspaceId, jobId, key: await nextKey(tx, jobId), ...v, active: v.active ?? true, status: 'confirmed', origin: 'manual',
      createdBy: actor.userId, updatedBy: actor.userId, confirmedBy: actor.userId, confirmedAt: new Date(),
    }).returning();
    await recordActivity(tx, actor, { type: 'criterion.added', summary: `Criterion added: ${v.name}`, jobId, data: { key: c!.key } });
    return c!;
  });
}

export async function updateCriterion(db: Db, actor: Actor, criterionId: string, input: Partial<z.input<typeof CriterionInput>>) {
  requirePerm(actor, 'criteria.write');
  const [c] = await db.select().from(schema.jobCriterion).where(and(eq(schema.jobCriterion.id, criterionId), eq(schema.jobCriterion.workspaceId, actor.workspaceId)));
  if (!c) throw new NotFoundError('Criterion');
  await assertJobAccess(db, actor, c.jobId);
  const v = CriterionInput.partial().parse(input);
  const [u] = await db.update(schema.jobCriterion).set({ ...v, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(schema.jobCriterion.id, criterionId)).returning();
  await recordActivity(db, actor, { type: 'criterion.updated', summary: `Criterion edited: ${u!.name}`, jobId: c.jobId, data: { key: c.key } });
  return u!;
}

/** Confirm (optionally edited) or reject an AI-proposed criterion. Only confirmed, active criteria are used. */
export async function reviewProposedCriterion(db: Db, actor: Actor, criterionId: string, decision: 'confirm' | 'reject', edits?: Partial<z.input<typeof CriterionInput>>) {
  requirePerm(actor, 'criteria.write');
  const [c] = await db.select().from(schema.jobCriterion).where(and(eq(schema.jobCriterion.id, criterionId), eq(schema.jobCriterion.workspaceId, actor.workspaceId)));
  if (!c) throw new NotFoundError('Criterion');
  await assertJobAccess(db, actor, c.jobId);
  if (c.status !== 'proposed') throw new ValidationError('This criterion has already been reviewed.');
  const v = edits ? CriterionInput.partial().parse(edits) : {};
  const [u] = await db.update(schema.jobCriterion).set(decision === 'confirm'
    ? { ...v, status: 'confirmed', active: true, confirmedBy: actor.userId, confirmedAt: new Date(), updatedBy: actor.userId, updatedAt: new Date() }
    : { status: 'rejected', active: false, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(schema.jobCriterion.id, criterionId)).returning();
  await recordActivity(db, actor, { type: decision === 'confirm' ? 'criterion.confirmed' : 'criterion.rejected', summary: `${decision === 'confirm' ? 'Confirmed' : 'Rejected'} suggested criterion: ${u!.name}`, jobId: c.jobId, data: { key: c.key } });
  return u!;
}

export async function activeCriteria(db: DbOrTx, jobId: string) {
  return db.select().from(schema.jobCriterion)
    .where(and(eq(schema.jobCriterion.jobId, jobId), eq(schema.jobCriterion.status, 'confirmed'), eq(schema.jobCriterion.active, true)))
    .orderBy(asc(schema.jobCriterion.key));
}

/** Insert AI-proposed criteria as 'proposed' (inactive) rows. Called by the worker. */
export async function insertProposedCriteria(tx: DbOrTx, workspaceId: string, jobId: string, analysisId: string, items: { name: string; description?: string; requirement: 'required' | 'preferred'; evidenceGuidance?: string }[]) {
  // Replace previous unreviewed proposals.
  await tx.delete(schema.jobCriterion).where(and(eq(schema.jobCriterion.jobId, jobId), eq(schema.jobCriterion.status, 'proposed')));
  for (const it of items.slice(0, 20)) {
    await tx.insert(schema.jobCriterion).values({
      workspaceId, jobId, key: await nextKey(tx, jobId), name: it.name.slice(0, 160), description: it.description?.slice(0, 2000) ?? null,
      requirement: it.requirement, weight: it.requirement === 'required' ? 4 : 2, evidenceGuidance: it.evidenceGuidance?.slice(0, 2000) ?? null,
      active: false, status: 'proposed', origin: 'ai_proposal', sourceAnalysisId: analysisId,
    });
  }
}

export async function listCompanies(db: Db, actor: Actor) {
  requirePerm(actor, 'record.read');
  return db.select({ id: schema.company.id, name: schema.company.name }).from(schema.company).where(eq(schema.company.workspaceId, actor.workspaceId)).orderBy(schema.company.name);
}
