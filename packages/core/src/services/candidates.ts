import { eq, and, desc, sql, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { schema, rows, type Db, type DbOrTx } from '@kestrel/db';
import { type Actor, requirePerm, isJobScoped, can } from '../permissions';
import { recordActivity, audit } from '../audit';
import { NotFoundError, ConflictError, ValidationError } from '../errors';
import { normaliseEmail, normalisePhone, canonicalLinkedIn, isEmail, normaliseTags, normaliseName } from '../normalise';
import { suppressionHash } from '../crypto';
import { assertJobAccess, defaultStageFor } from './pipeline-helpers';

const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

export const CandidateInput = z.object({
  fullName: z.string().trim().min(1, 'Enter a name').max(160),
  preferredName: opt(80),
  emails: z.array(z.object({ value: z.string().trim().max(200), label: z.string().max(20).default('personal') })).max(5).optional(),
  phones: z.array(z.object({ value: z.string().trim().max(40), label: z.string().max(20).default('mobile') })).max(5).optional(),
  linkedinUrl: opt(300),
  currentEmployer: opt(160),
  currentTitle: opt(160),
  location: opt(160),
  timezone: opt(60),
  noticePeriod: opt(120),
  compensationExpectation: opt(200),
  source: opt(80),
  ownerId: z.string().uuid().optional().nullable(),
  tags: z.any().optional(),
  generalNotes: opt(10_000),
  dataSource: opt(200),
  lawfulBasis: z.enum(['legitimate_interests', 'consent', 'contract', 'other']).optional().nullable(),
  noticeStatus: z.enum(['not_sent', 'sent', 'acknowledged', 'not_required']).optional(),
});
export type CandidateInputT = z.input<typeof CandidateInput>;

// ---------------------------------------------------------------- access
/** Throws NotFound unless the actor may see the candidate. Hiring managers only see candidates on their jobs. */
export async function assertCandidateAccess(db: DbOrTx, actor: Actor, candidateId: string) {
  requirePerm(actor, 'record.read');
  const [c] = await db.select().from(schema.candidate)
    .where(and(eq(schema.candidate.id, candidateId), eq(schema.candidate.workspaceId, actor.workspaceId), isNull(schema.candidate.mergedIntoId)));
  if (!c) throw new NotFoundError('Candidate');
  if (isJobScoped(actor)) {
    const r = await db.select({ id: schema.candidateJob.id }).from(schema.candidateJob)
      .innerJoin(schema.job, eq(schema.job.id, schema.candidateJob.jobId))
      .where(and(eq(schema.candidateJob.candidateId, candidateId), eq(schema.job.hiringManagerId, actor.userId))).limit(1);
    if (!r.length) throw new NotFoundError('Candidate');
  }
  return c;
}

// ---------------------------------------------------------------- duplicates and suppression
export type DuplicateMatch = { candidateId: string; fullName: string; currentEmployer: string | null; signal: 'email' | 'phone' | 'linkedin' | 'name'; exact: boolean; similarity?: number };

export async function findDuplicates(db: DbOrTx, workspaceId: string, probe: { emails?: string[]; phones?: string[]; linkedinUrl?: string | null; fullName?: string; currentEmployer?: string | null }, excludeId?: string): Promise<DuplicateMatch[]> {
  const out: DuplicateMatch[] = [];
  const seen = new Set<string>();
  const push = (m: DuplicateMatch) => { if (m.candidateId !== excludeId && !seen.has(m.candidateId + m.signal)) { seen.add(m.candidateId + m.signal); out.push(m); } };
  const emails = (probe.emails ?? []).filter(isEmail).map(normaliseEmail);
  const phones = (probe.phones ?? []).filter((p) => p.replace(/\D/g, '').length >= 7).map((p) => normalisePhone(p));
  const pairs: [string, string[]][] = [['email', emails], ['phone', phones]];
  for (const [kind, vals] of pairs) {
    if (!vals.length) continue;
    const r = await db.select({ candidateId: schema.candidate.id, fullName: schema.candidate.fullName, currentEmployer: schema.candidate.currentEmployer })
      .from(schema.candidateContactPoint).innerJoin(schema.candidate, eq(schema.candidate.id, schema.candidateContactPoint.candidateId))
      .where(and(eq(schema.candidateContactPoint.workspaceId, workspaceId), eq(schema.candidateContactPoint.kind, kind), inArray(schema.candidateContactPoint.normalised, vals), isNull(schema.candidate.mergedIntoId)));
    r.forEach((x) => push({ ...x, signal: kind as 'email' | 'phone', exact: true }));
  }
  const li = canonicalLinkedIn(probe.linkedinUrl);
  if (li) {
    const r = await db.select({ candidateId: schema.candidate.id, fullName: schema.candidate.fullName, currentEmployer: schema.candidate.currentEmployer })
      .from(schema.candidate).where(and(eq(schema.candidate.workspaceId, workspaceId), eq(schema.candidate.linkedinCanonical, li), isNull(schema.candidate.mergedIntoId)));
    r.forEach((x) => push({ ...x, signal: 'linkedin', exact: true }));
  }
  if (probe.fullName && probe.fullName.trim().length >= 3) {
    // Fuzzy: suggestion only, never merged automatically.
    const r = rows<{ id: string; full_name: string; current_employer: string | null; sim: number }>(await db.execute(sql`
      select id, full_name, current_employer, similarity(lower(full_name), ${normaliseName(probe.fullName)}) as sim
      from candidate where workspace_id = ${workspaceId} and merged_into_id is null
        and lower(full_name) % ${normaliseName(probe.fullName)}
      order by sim desc limit 5`));
    for (const x of r) {
      const sameCompany = probe.currentEmployer && x.current_employer && x.current_employer.toLowerCase() === probe.currentEmployer.toLowerCase();
      if (x.sim >= 0.75 || (sameCompany && x.sim >= 0.45)) push({ candidateId: x.id, fullName: x.full_name, currentEmployer: x.current_employer, signal: 'name', exact: false, similarity: Math.round(x.sim * 100) / 100 });
    }
  }
  return out;
}

export async function isSuppressed(db: DbOrTx, workspaceId: string, probe: { emails?: string[]; phones?: string[]; linkedinUrl?: string | null }) {
  const hashes = [
    ...(probe.emails ?? []).filter(isEmail).map((e) => suppressionHash('email:' + normaliseEmail(e))),
    ...(probe.phones ?? []).filter((p) => p.replace(/\D/g, '').length >= 7).map((p) => suppressionHash('phone:' + normalisePhone(p))),
    ...(canonicalLinkedIn(probe.linkedinUrl) ? [suppressionHash('linkedin:' + canonicalLinkedIn(probe.linkedinUrl))] : []),
  ];
  if (!hashes.length) return false;
  const r = await db.select({ id: schema.suppressionEntry.id }).from(schema.suppressionEntry)
    .where(and(eq(schema.suppressionEntry.workspaceId, workspaceId), inArray(schema.suppressionEntry.identifierHash, hashes))).limit(1);
  return r.length > 0;
}

// ---------------------------------------------------------------- create / update
async function writeContacts(tx: DbOrTx, workspaceId: string, candidateId: string, v: z.infer<typeof CandidateInput>) {
  if (v.emails) {
    await tx.delete(schema.candidateContactPoint).where(and(eq(schema.candidateContactPoint.candidateId, candidateId), eq(schema.candidateContactPoint.kind, 'email')));
    const list = v.emails.filter((e) => e.value);
    for (const [i, e] of list.entries()) {
      if (!isEmail(e.value)) throw new ValidationError(`"${e.value.slice(0, 60)}" is not a valid email address.`);
      await tx.insert(schema.candidateContactPoint).values({ workspaceId, candidateId, kind: 'email', label: e.label, value: e.value, normalised: normaliseEmail(e.value), isPrimary: i === 0 });
    }
  }
  if (v.phones) {
    await tx.delete(schema.candidateContactPoint).where(and(eq(schema.candidateContactPoint.candidateId, candidateId), eq(schema.candidateContactPoint.kind, 'phone')));
    for (const [i, p] of v.phones.filter((x) => x.value).entries()) {
      await tx.insert(schema.candidateContactPoint).values({ workspaceId, candidateId, kind: 'phone', label: p.label, value: p.value, normalised: normalisePhone(p.value), isPrimary: i === 0 });
    }
  }
}

export type CreateCandidateOpts = { jobId?: string | null; allowDuplicate?: boolean; source?: 'manual' | 'cv' | 'csv' | 'mcp' };

export async function createCandidate(db: Db, actor: Actor, input: CandidateInputT, opts: CreateCandidateOpts = {}) {
  requirePerm(actor, 'candidate.write');
  const v = CandidateInput.parse(input);
  const probe = { emails: v.emails?.map((e) => e.value), phones: v.phones?.map((p) => p.value), linkedinUrl: v.linkedinUrl };
  if (await isSuppressed(db, actor.workspaceId, probe)) {
    await audit(db, actor, 'candidate.create_suppressed', { outcome: 'denied' });
    throw new ValidationError('This person previously asked not to be contacted and their record was deleted. They cannot be added again.', { suppressed: true });
  }
  if (!opts.allowDuplicate) {
    const dups = (await findDuplicates(db, actor.workspaceId, { ...probe, fullName: v.fullName, currentEmployer: v.currentEmployer })).filter((d) => d.exact);
    if (dups.length) throw new ValidationError('A person with the same email, phone or LinkedIn profile already exists.', { duplicates: dups });
  }
  if (v.linkedinUrl && !canonicalLinkedIn(v.linkedinUrl)) throw new ValidationError('The LinkedIn URL must be a linkedin.com/in/ profile link.');
  if (opts.jobId) await assertJobAccess(db, actor, opts.jobId);
  return db.transaction(async (tx) => {
    const [c] = await tx.insert(schema.candidate).values({
      workspaceId: actor.workspaceId, fullName: v.fullName, preferredName: v.preferredName, linkedinUrl: canonicalLinkedIn(v.linkedinUrl),
      linkedinCanonical: canonicalLinkedIn(v.linkedinUrl), currentEmployer: v.currentEmployer, currentTitle: v.currentTitle, location: v.location,
      timezone: v.timezone, noticePeriod: v.noticePeriod, compensationExpectation: v.compensationExpectation, source: v.source,
      ownerId: v.ownerId ?? actor.userId, tags: normaliseTags(v.tags), generalNotes: v.generalNotes, dataSource: v.dataSource ?? v.source,
      lawfulBasis: v.lawfulBasis ?? null, noticeStatus: v.noticeStatus ?? 'not_sent', createdBy: actor.kind === 'user' || actor.kind === 'mcp' ? actor.userId : null,
    }).returning();
    await writeContacts(tx, actor.workspaceId, c!.id, v);
    await recordActivity(tx, actor, { type: opts.source === 'csv' ? 'candidate.imported' : 'candidate.created', summary: `${opts.source === 'csv' ? 'Imported' : 'Added'} ${c!.fullName}`, candidateId: c!.id });
    if (opts.jobId) await linkToJobTx(tx, actor, c!.id, opts.jobId, v.source);
    return c!;
  });
}

export async function updateCandidate(db: Db, actor: Actor, candidateId: string, expectedVersion: number, input: Partial<CandidateInputT>) {
  requirePerm(actor, 'candidate.write');
  await assertCandidateAccess(db, actor, candidateId);
  const v = CandidateInput.partial().parse(input);
  if (v.linkedinUrl && !canonicalLinkedIn(v.linkedinUrl)) throw new ValidationError('The LinkedIn URL must be a linkedin.com/in/ profile link.');
  return db.transaction(async (tx) => {
    const patch: Record<string, unknown> = { updatedAt: new Date(), version: sql`${schema.candidate.version} + 1` };
    for (const k of ['fullName', 'preferredName', 'currentEmployer', 'currentTitle', 'location', 'timezone', 'noticePeriod', 'compensationExpectation', 'source',
      'ownerId', 'generalNotes', 'dataSource', 'lawfulBasis', 'noticeStatus'] as const) {
      if (k in input && v[k] !== undefined) patch[k] = v[k];
    }
    if ('linkedinUrl' in input) { patch.linkedinUrl = canonicalLinkedIn(v.linkedinUrl); patch.linkedinCanonical = canonicalLinkedIn(v.linkedinUrl); }
    if ('tags' in input) patch.tags = normaliseTags(v.tags);
    if (v.noticeStatus === 'sent') patch.noticeSentAt = new Date();
    const res = await tx.update(schema.candidate).set(patch)
      .where(and(eq(schema.candidate.id, candidateId), eq(schema.candidate.workspaceId, actor.workspaceId), eq(schema.candidate.version, expectedVersion))).returning();
    if (!res.length) throw new ConflictError();
    await writeContacts(tx, actor.workspaceId, candidateId, v as z.infer<typeof CandidateInput>);
    await recordActivity(tx, actor, { type: 'candidate.updated', summary: 'Profile updated', candidateId, data: { fields: Object.keys(input).filter((k) => !['emails', 'phones'].includes(k)) } });
    return res[0]!;
  });
}

export async function setDoNotContact(db: Db, actor: Actor, candidateId: string, on: boolean, reason?: string) {
  requirePerm(actor, 'candidate.write');
  await assertCandidateAccess(db, actor, candidateId);
  await db.transaction(async (tx) => {
    await tx.update(schema.candidate).set({ doNotContact: on, doNotContactReason: on ? (reason?.slice(0, 500) ?? 'Requested') : null, updatedAt: new Date() }).where(eq(schema.candidate.id, candidateId));
    if (on) await tx.update(schema.candidateJob).set({ contactStatus: 'do_not_contact', updatedAt: new Date() }).where(eq(schema.candidateJob.candidateId, candidateId));
    await recordActivity(tx, actor, { type: 'candidate.do_not_contact', summary: on ? 'Marked do not contact' : 'Do-not-contact removed', candidateId, data: { reason: on ? reason?.slice(0, 200) : null } });
  });
}

// ---------------------------------------------------------------- job links
export async function linkToJobTx(tx: DbOrTx, actor: Actor, candidateId: string, jobId: string, source?: string | null) {
  const [existing] = await tx.select().from(schema.candidateJob).where(and(eq(schema.candidateJob.candidateId, candidateId), eq(schema.candidateJob.jobId, jobId)));
  if (existing) return { candidateJob: existing, created: false };
  const stage = await defaultStageFor(tx, jobId);
  const [cand] = await tx.select({ dnc: schema.candidate.doNotContact }).from(schema.candidate).where(eq(schema.candidate.id, candidateId));
  const [cj] = await tx.insert(schema.candidateJob).values({
    workspaceId: actor.workspaceId, candidateId, jobId, stageId: stage.id, ownerId: actor.kind === 'user' ? actor.userId : null, source: source ?? null,
    contactStatus: cand?.dnc ? 'do_not_contact' : 'not_contacted', createdBy: actor.kind === 'user' || actor.kind === 'mcp' ? actor.userId : null,
  }).returning();
  await tx.insert(schema.candidateJobStageHistory).values({ workspaceId: actor.workspaceId, candidateJobId: cj!.id, jobId, fromStageId: null, toStageId: stage.id, changedBy: actor.kind === 'user' ? actor.userId : null });
  const [j] = await tx.select({ title: schema.job.title }).from(schema.job).where(eq(schema.job.id, jobId));
  await recordActivity(tx, actor, { type: 'opportunity.created', summary: `Added to ${j?.title ?? 'job'}`, candidateId, jobId, candidateJobId: cj!.id });
  return { candidateJob: cj!, created: true };
}

export async function linkToJobs(db: Db, actor: Actor, candidateIds: string[], jobId: string) {
  requirePerm(actor, 'candidate.write');
  await assertJobAccess(db, actor, jobId);
  if (candidateIds.length > 500) throw new ValidationError('Add at most 500 people at a time.');
  let created = 0;
  await db.transaction(async (tx) => {
    for (const id of candidateIds) {
      const [c] = await tx.select({ id: schema.candidate.id }).from(schema.candidate).where(and(eq(schema.candidate.id, id), eq(schema.candidate.workspaceId, actor.workspaceId)));
      if (!c) throw new NotFoundError('Candidate');
      if ((await linkToJobTx(tx, actor, id, jobId)).created) created++;
    }
  });
  return { created, skipped: candidateIds.length - created };
}

// ---------------------------------------------------------------- reads
export type CandidateFilter = { q?: string; contactStatus?: string; jobId?: string; ownerId?: string; tag?: string; source?: string; limit?: number; offset?: number; sort?: 'updated' | 'name' | 'last_contacted' };

export async function listCandidates(db: Db, actor: Actor, f: CandidateFilter = {}) {
  requirePerm(actor, 'record.read');
  const limit = Math.min(200, f.limit ?? 50), offset = Math.max(0, f.offset ?? 0);
  const conds = [sql`c.workspace_id = ${actor.workspaceId}`, sql`c.merged_into_id is null`, sql`c.anonymised_at is null`];
  if (f.q) {
    const q = f.q.trim().slice(0, 100);
    conds.push(sql`(to_tsvector('simple', coalesce(c.full_name,'') || ' ' || coalesce(c.preferred_name,'') || ' ' || coalesce(c.current_title,'') || ' ' || coalesce(c.current_employer,'') || ' ' || coalesce(c.location,'') || ' ' || coalesce(c.source,'')) @@ plainto_tsquery('simple', ${q})
      or lower(c.full_name) like ${'%' + q.toLowerCase() + '%'}
      or exists (select 1 from candidate_contact_point p where p.candidate_id = c.id and p.normalised = ${q.includes('@') ? normaliseEmail(q) : q.toLowerCase()})
      or ${q.toLowerCase()} = any (select lower(t) from unnest(c.tags) t))`);
  }
  if (f.ownerId) conds.push(sql`c.owner_id = ${f.ownerId}`);
  if (f.tag) conds.push(sql`${f.tag} = any(c.tags)`);
  if (f.source) conds.push(sql`c.source = ${f.source}`);
  if (f.jobId) conds.push(sql`exists (select 1 from candidate_job x where x.candidate_id = c.id and x.job_id = ${f.jobId})`);
  if (f.contactStatus) conds.push(sql`exists (select 1 from candidate_job x where x.candidate_id = c.id and x.contact_status = ${f.contactStatus})`);
  if (isJobScoped(actor)) conds.push(sql`exists (select 1 from candidate_job x join job j on j.id = x.job_id where x.candidate_id = c.id and j.hiring_manager_id = ${actor.userId})`);
  const order = f.sort === 'name' ? sql`c.full_name asc` : f.sort === 'last_contacted' ? sql`c.last_contacted_at desc nulls last` : sql`c.updated_at desc`;
  const where = sql.join(conds, sql` and `);
  const list = rows<{
    id: string; full_name: string; preferred_name: string | null; current_title: string | null; current_employer: string | null; location: string | null;
    tags: string[]; do_not_contact: boolean; last_contacted_at: string | null; updated_at: string; owner_name: string | null; source: string | null;
    opp_job_id: string | null; opp_job_title: string | null; opp_company: string | null; opp_contact_status: string | null; opp_stage: string | null; opp_count: number; last_activity: string | null;
  }>(await db.execute(sql`
    select c.id, c.full_name, c.preferred_name, c.current_title, c.current_employer, c.location, c.tags, c.do_not_contact, c.last_contacted_at, c.updated_at, c.source,
      u.display_name as owner_name,
      o.job_id as opp_job_id, o.title as opp_job_title, o.company as opp_company, o.contact_status as opp_contact_status, o.stage as opp_stage,
      (select count(*)::int from candidate_job y where y.candidate_id = c.id) as opp_count,
      greatest(c.updated_at, o.last_activity_at) as last_activity
    from candidate c
    left join app_user u on u.id = c.owner_id
    left join lateral (
      select cj.job_id, j.title, co.name as company, cj.contact_status, ps.name as stage, cj.last_activity_at
      from candidate_job cj join job j on j.id = cj.job_id left join company co on co.id = j.company_id join pipeline_stage ps on ps.id = cj.stage_id
      where cj.candidate_id = c.id order by cj.last_activity_at desc limit 1
    ) o on true
    where ${where} order by ${order} limit ${limit} offset ${offset}`));
  const total = rows<{ n: number }>(await db.execute(sql`select count(*)::int as n from candidate c where ${where}`))[0]?.n ?? 0;
  return { total, items: list };
}

export async function getCandidate(db: Db, actor: Actor, candidateId: string) {
  const c = await assertCandidateAccess(db, actor, candidateId);
  const contacts = await db.select().from(schema.candidateContactPoint).where(eq(schema.candidateContactPoint.candidateId, candidateId)).orderBy(desc(schema.candidateContactPoint.isPrimary));
  const opportunities = rows<{
    id: string; job_id: string; job_title: string; company: string | null; stage_id: string; stage_name: string; stage_kind: string; contact_status: string;
    priority: string; next_action: string | null; next_action_due: string | null; last_activity_at: string; ai_assessment_status: string; human_review_status: string;
    outcome: string | null; outcome_reason: string | null; version: number; created_at: string; hiring_manager_id: string | null;
  }>(await db.execute(sql`
    select cj.id, cj.job_id, j.title as job_title, co.name as company, cj.stage_id, ps.name as stage_name, ps.kind as stage_kind, cj.contact_status, cj.priority,
      cj.next_action, cj.next_action_due, cj.last_activity_at, cj.ai_assessment_status, cj.human_review_status, cj.outcome, cj.outcome_reason, cj.version, cj.created_at,
      j.hiring_manager_id
    from candidate_job cj join job j on j.id = cj.job_id left join company co on co.id = j.company_id join pipeline_stage ps on ps.id = cj.stage_id
    where cj.candidate_id = ${candidateId} order by cj.last_activity_at desc`)).filter((o) => !isJobScoped(actor) || o.hiring_manager_id === actor.userId);
  const [owner] = c.ownerId ? await db.select({ name: schema.appUser.displayName }).from(schema.appUser).where(eq(schema.appUser.id, c.ownerId)) : [];
  const showComp = can(actor, 'compensation.read');
  return { ...c, compensationExpectation: showComp ? c.compensationExpectation : null, ownerName: owner?.name ?? null, contacts, opportunities };
}

// ---------------------------------------------------------------- merge
export const MERGE_FIELDS = ['fullName', 'preferredName', 'linkedinUrl', 'currentEmployer', 'currentTitle', 'location', 'timezone', 'noticePeriod', 'compensationExpectation', 'source', 'ownerId', 'generalNotes'] as const;

/**
 * Controlled merge: field-by-field choice, documents, notes, activity, outreach, calls and opportunities move to the
 * survivor. The merged record is kept (merged_into_id set) with a snapshot so the merge can be reviewed later.
 * Never automatic.
 */
export async function mergeCandidates(db: Db, actor: Actor, survivorId: string, mergedId: string, choices: Partial<Record<(typeof MERGE_FIELDS)[number], 'survivor' | 'merged'>>) {
  requirePerm(actor, 'candidate.merge');
  if (survivorId === mergedId) throw new ValidationError('Choose two different people to merge.');
  const s = await assertCandidateAccess(db, actor, survivorId);
  const m = await assertCandidateAccess(db, actor, mergedId);
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local kestrel.allow_rewrite = 'on'`);
    const patch: Record<string, unknown> = { updatedAt: new Date(), version: s.version + 1, tags: [...new Set([...s.tags, ...m.tags])] };
    for (const f of MERGE_FIELDS) if (choices[f] === 'merged') patch[f] = (m as Record<string, unknown>)[f];
    if (choices.linkedinUrl === 'merged') patch.linkedinCanonical = m.linkedinCanonical;
    patch.doNotContact = s.doNotContact || m.doNotContact;
    await tx.update(schema.candidate).set(patch).where(eq(schema.candidate.id, survivorId));
    const moved: Record<string, string[]> = {};
    const move = async (table: string, col = 'candidate_id') => {
      const r = rows<{ id: string }>(await tx.execute(sql`update ${sql.identifier(table)} set ${sql.identifier(col)} = ${survivorId} where ${sql.identifier(col)} = ${mergedId} returning id`));
      moved[table] = r.map((x) => x.id);
    };
    // Opportunities: move unless the survivor already has one for that job (then keep the survivor's and note it).
    const clash = rows<{ id: string }>(await tx.execute(sql`select m.id from candidate_job m join candidate_job s on s.job_id = m.job_id and s.candidate_id = ${survivorId} where m.candidate_id = ${mergedId}`));
    moved['candidate_job_kept_on_merged'] = clash.map((x) => x.id);
    const r = rows<{ id: string }>(await tx.execute(sql`update candidate_job set candidate_id = ${survivorId} where candidate_id = ${mergedId} and job_id not in (select job_id from candidate_job where candidate_id = ${survivorId}) returning id`));
    moved['candidate_job'] = r.map((x) => x.id);
    for (const t of ['candidate_document', 'candidate_note', 'task', 'activity', 'outreach_draft', 'outbound_message', 'recorded_response', 'ai_analysis']) await move(t);
    await move('krisp_meeting');
    // Contact points: move those the survivor does not already have.
    const cp = rows<{ id: string }>(await tx.execute(sql`update candidate_contact_point p set candidate_id = ${survivorId}, is_primary = false where candidate_id = ${mergedId}
      and not exists (select 1 from candidate_contact_point q where q.candidate_id = ${survivorId} and q.kind = p.kind and q.normalised = p.normalised) returning id`));
    moved['candidate_contact_point'] = cp.map((x) => x.id);
    await tx.update(schema.candidate).set({ mergedIntoId: survivorId, updatedAt: new Date() }).where(eq(schema.candidate.id, mergedId));
    const [rec] = await tx.insert(schema.mergeRecord).values({
      workspaceId: actor.workspaceId, survivorId, mergedId, fieldChoices: choices as Record<string, 'survivor' | 'merged'>,
      mergedSnapshot: { ...m, survivorBefore: s } as unknown as Record<string, unknown>, movedRefs: moved, mergedBy: actor.userId,
    }).returning();
    await recordActivity(tx, actor, { type: 'candidate.merged', summary: `Merged duplicate record "${m.fullName}" into this profile`, candidateId: survivorId, data: { mergeId: rec!.id, mergedId } });
    await audit(tx, actor, 'candidate.merge', { targetType: 'candidate', targetId: survivorId, detail: { mergedId, mergeId: rec!.id } });
    return rec!;
  });
}

export async function duplicatesFor(db: Db, actor: Actor, candidateId: string) {
  const c = await getCandidate(db, actor, candidateId);
  return findDuplicates(db, actor.workspaceId, {
    emails: c.contacts.filter((x) => x.kind === 'email').map((x) => x.value), phones: c.contacts.filter((x) => x.kind === 'phone').map((x) => x.value),
    linkedinUrl: c.linkedinUrl, fullName: c.fullName, currentEmployer: c.currentEmployer,
  }, candidateId);
}

export async function primaryEmail(db: DbOrTx, candidateId: string) {
  const [e] = await db.select().from(schema.candidateContactPoint)
    .where(and(eq(schema.candidateContactPoint.candidateId, candidateId), eq(schema.candidateContactPoint.kind, 'email'), eq(schema.candidateContactPoint.invalid, false)))
    .orderBy(desc(schema.candidateContactPoint.isPrimary)).limit(1);
  return e?.value ?? null;
}


