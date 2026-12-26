import { eq, sql } from 'drizzle-orm';
import { schema, rows, type Db, type DbOrTx } from '@kestrel/db';
import { type Actor, requirePerm } from '../permissions';
import { recordActivity } from '../audit';
import { assertCandidateAccess } from './candidates';
import { assertJobAccess } from './jobs';

// Workflow helpers from the feature research: pre-send guard, close-out drafts, follow-up cancellation on reply and
// "strong runner-up" resurfacing. None of them sends, ranks or moves a candidate on its own.

export type ContactWarning = { level: 'block' | 'caution'; message: string };

/** Reasons to pause before contacting someone. Do-not-contact also blocks on the server when sending. */
export async function contactWarnings(db: Db, actor: Actor, candidateId: string, candidateJobId?: string | null): Promise<ContactWarning[]> {
  const c = await assertCandidateAccess(db, actor, candidateId);
  const out: ContactWarning[] = [];
  if (c.doNotContact) out.push({ level: 'block', message: `Marked do not contact${c.doNotContactReason ? ` (${c.doNotContactReason})` : ''}. Sending is blocked.` });
  const r = rows<{ outcome: string; responded_at: string; job: string | null }>(await db.execute(sql`
    select r.outcome, r.responded_at, j.title as job from recorded_response r left join job j on j.id = r.job_id
    where r.candidate_id = ${candidateId} and r.outcome in ('negative','do_not_contact') order by r.responded_at desc limit 1`))[0];
  if (r) out.push({ level: 'caution', message: `Replied "${r.outcome.replace('_', ' ')}" on ${new Date(r.responded_at).toISOString().slice(0, 10)}${r.job ? ` (${r.job})` : ''}.` });
  const recent = rows<{ n: number; last: string | null }>(await db.execute(sql`
    select count(*)::int as n, max(sent_at) as last from outbound_message where candidate_id = ${candidateId} and status in ('sent','marked_sent') and sent_at > now() - interval '7 days'`))[0];
  if (recent && recent.n > 0) out.push({ level: 'caution', message: `Contacted ${recent.n === 1 ? 'once' : `${recent.n} times`} in the last 7 days (last on ${new Date(recent.last!).toISOString().slice(0, 10)}).` });
  const other = rows<{ title: string; stage: string }>(await db.execute(sql`
    select j.title, ps.name as stage from candidate_job cj join job j on j.id = cj.job_id join pipeline_stage ps on ps.id = cj.stage_id
    where cj.candidate_id = ${candidateId} and ps.kind = 'open' and ps.milestone in ('screen','submitted','interview','offer')
      ${candidateJobId ? sql`and cj.id <> ${candidateJobId}` : sql``} limit 3`));
  for (const o of other) out.push({ level: 'caution', message: `Already in process for ${o.title} (${o.stage}).` });
  const withdrawn = rows<{ title: string }>(await db.execute(sql`
    select j.title from candidate_job cj join job j on j.id = cj.job_id where cj.candidate_id = ${candidateId} and cj.outcome = 'withdrawn' order by cj.updated_at desc limit 1`))[0];
  if (withdrawn) out.push({ level: 'caution', message: `Withdrew from ${withdrawn.title} previously.` });
  return out;
}

/** After a reply, remaining outreach-plan steps for that opportunity are cancelled so nobody chases a person who answered. */
export async function cancelPlanStepsAfterReply(tx: DbOrTx, actor: Actor, candidateJobId: string) {
  const cancelled = rows<{ id: string }>(await tx.execute(sql`
    update task set status = 'cancelled', updated_at = now() where candidate_job_id = ${candidateJobId} and source = 'outreach_plan' and status = 'open' returning id`));
  if (cancelled.length) {
    const [cj] = await tx.select().from(schema.candidateJob).where(eq(schema.candidateJob.id, candidateJobId));
    await recordActivity(tx, actor, { type: 'task.plan_cancelled', summary: `Reply recorded: ${cancelled.length} remaining follow-up ${cancelled.length === 1 ? 'step' : 'steps'} cancelled`, candidateId: cj?.candidateId, jobId: cj?.jobId, candidateJobId });
  }
  return cancelled.length;
}

const CLOSE_OUT = (first: string, title: string, company: string | null, reason: string) =>
  `Hi ${first},\n\nThank you for your time and interest in the ${title} role${company ? ` with ${company}` : ''}. ${reason} I wanted to let you know rather than leave you waiting.\n\nI enjoyed learning about your experience and would like to stay in touch about future roles that suit it. If you would rather I did not, just reply and I will note that.\n\nBest wishes`;

/** Draft (never send) a kind close-out email for every opportunity on a closed job that is still open and has been in contact. */
export async function draftCloseOuts(db: Db, actor: Actor, jobId: string) {
  requirePerm(actor, 'outreach.draft');
  const job = await assertJobAccess(db, actor, jobId);
  const reason = job.state === 'filled' ? 'The position has now been filled.' : job.state === 'cancelled' ? 'The client has decided not to go ahead with the role for now.' : 'The role is no longer open.';
  const [co] = job.companyId ? await db.select().from(schema.company).where(eq(schema.company.id, job.companyId)) : [];
  const opps = rows<{ id: string; candidate_id: string; full_name: string; preferred_name: string | null }>(await db.execute(sql`
    select cj.id, cj.candidate_id, c.full_name, c.preferred_name from candidate_job cj join candidate c on c.id = cj.candidate_id join pipeline_stage ps on ps.id = cj.stage_id
    where cj.job_id = ${jobId} and ps.kind = 'open' and cj.first_contacted_at is not null and not c.do_not_contact and c.anonymised_at is null
      and not exists (select 1 from outreach_draft d where d.candidate_job_id = cj.id and d.status in ('draft','approved','copied') and d.subject like 'Update on the %')
      and exists (select 1 from candidate_contact_point p where p.candidate_id = c.id and p.kind = 'email' and not p.invalid)`));
  for (const o of opps) {
    const first = o.preferred_name || o.full_name.split(/\s+/)[0]!;
    await db.insert(schema.outreachDraft).values({
      workspaceId: actor.workspaceId, candidateId: o.candidate_id, jobId, candidateJobId: o.id, channel: 'email', subject: `Update on the ${job.title} role`,
      body: CLOSE_OUT(first, job.title, co?.name ?? null, reason), generatedBy: 'template', authorId: actor.userId,
    });
  }
  if (opps.length) await recordActivity(db, actor, { type: 'job.close_out_drafted', summary: `${opps.length} close-out ${opps.length === 1 ? 'email' : 'emails'} drafted for review`, jobId });
  return { drafted: opps.length };
}

/** People who reached a late stage on another job that closed without hiring them, for a similar job. Newest first;
 *  a suggestion list, never a ranking or a shortlist. */
export async function strongRunnersUp(db: Db, actor: Actor, jobId: string) {
  const job = await assertJobAccess(db, actor, jobId);
  const words = job.title.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4 && !['senior', 'lead', 'head', 'principal', 'manager', 'junior'].includes(w));
  if (!words.length && !job.tags.length) return [];
  const like = sql.join(words.map((w) => sql`lower(j.title) like ${'%' + w + '%'}`), sql` or `);
  return rows<{ candidate_id: string; full_name: string; current_title: string | null; job_title: string; stage: string; reached_at: string }>(await db.execute(sql`
    select distinct on (c.id) c.id as candidate_id, c.full_name, c.current_title, j.title as job_title, ps.name as stage, h.changed_at as reached_at
    from candidate_job_stage_history h
    join candidate_job cj on cj.id = h.candidate_job_id join job j on j.id = cj.job_id join candidate c on c.id = cj.candidate_id
    join pipeline_stage ps on ps.id = h.to_stage_id
    where cj.workspace_id = ${actor.workspaceId} and j.id <> ${jobId} and ps.milestone in ('submitted','interview','offer')
      and coalesce(cj.outcome, '') <> 'hired' and not c.do_not_contact and c.anonymised_at is null and c.merged_into_id is null
      and (j.state in ('filled','cancelled','archived') or cj.outcome in ('rejected','withdrawn'))
      and not exists (select 1 from candidate_job x where x.candidate_id = c.id and x.job_id = ${jobId})
      and (${words.length ? like : sql`false`} ${job.tags.length ? sql`or j.tags && array[${sql.join(job.tags.map((t) => sql`${t}`), sql`, `)}]::text[]` : sql``})
    order by c.id, h.changed_at desc limit 25`)).sort((a, b) => b.reached_at.localeCompare(a.reached_at));
}


