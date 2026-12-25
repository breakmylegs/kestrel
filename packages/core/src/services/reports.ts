import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { rows, type Db } from '@kestrel/db';
import { type Actor, requirePerm, can, isJobScoped } from '../permissions';
import { audit } from '../audit';
import { queueStats } from '../queue';

export const ReportFilter = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  recruiterId: z.string().uuid().optional().or(z.literal('').transform(() => undefined)),
  jobId: z.string().uuid().optional().or(z.literal('').transform(() => undefined)),
  companyId: z.string().uuid().optional().or(z.literal('').transform(() => undefined)),
  source: z.string().max(80).optional().or(z.literal('').transform(() => undefined)),
  channel: z.string().max(40).optional().or(z.literal('').transform(() => undefined)),
});
export type ReportFilterT = z.infer<typeof ReportFilter>;

/** Metric definitions shown as tooltips and in docs/REPORT_DEFINITIONS.md. */
export const METRIC_DEFINITIONS: Record<string, string> = {
  people_contacted: 'Distinct people with at least one email sent through Gmail or LinkedIn message marked sent in the period.',
  response_rate: 'Opportunities with a recorded reply (positive, neutral, negative or later) divided by opportunities contacted in the period.',
  positive_rate: 'Opportunities with a recorded positive reply divided by opportunities contacted in the period.',
  median_time_to_response: 'Median time from the first message sent to the first recorded reply, for replies recorded in the period.',
  screens: 'Opportunities that entered a stage with the "screen" milestone in the period.',
  time_to_first_contact: 'Median days from adding a person to a job to the first message sent.',
  time_in_stage: 'Average and median days opportunities spent in each stage, for stage exits in the period.',
  stalled: 'Open opportunities with no activity for longer than the workspace stall threshold.',
  conversion: 'Share of opportunities that reached a milestone having reached the previous one, by milestone dates in the period.',
  time_to_fill: 'Days from the job opening to it being marked filled, for jobs filled in the period.',
  drafts_created: 'Outreach drafts created in the period, by channel.',
  dnc_rate: 'Responses recorded as do-not-contact divided by all responses recorded in the period.',
  no_response: 'Responses recorded as no response in the period.',
  ai_requests: 'AI analyses requested in the period and their outcome. There is no AI accuracy measure.',
  ai_challenged: 'AI findings that a reviewer marked challenged or incorrect.',
};

function range(f: ReportFilterT) {
  const to = f.to ?? new Date();
  const from = f.from ?? new Date(to.getTime() - 30 * 86_400_000);
  return { from, to };
}

/** Conditions on an opportunity alias `cj` joined to `job j`. */
function oppScope(actor: Actor, f: ReportFilterT): SQL {
  const c: SQL[] = [sql`cj.workspace_id = ${actor.workspaceId}`];
  if (f.recruiterId) c.push(sql`cj.owner_id = ${f.recruiterId}`);
  if (f.jobId) c.push(sql`cj.job_id = ${f.jobId}`);
  if (f.companyId) c.push(sql`j.company_id = ${f.companyId}`);
  if (f.source) c.push(sql`coalesce(cj.source, (select source from candidate where id = cj.candidate_id)) = ${f.source}`);
  if (!can(actor, 'report.read_all')) c.push(isJobScoped(actor) ? sql`j.hiring_manager_id = ${actor.userId}` : sql`cj.owner_id = ${actor.userId}`);
  return sql.join(c, sql` and `);
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function outreachReport(db: Db, actor: Actor, filter: ReportFilterT) {
  requirePerm(actor, 'report.read');
  const { from, to } = range(filter);
  const scope = oppScope(actor, filter);
  const chan = filter.channel ? sql`and m.channel = ${filter.channel}` : sql``;
  const r = rows<Record<string, unknown>>(await db.execute(sql`
    with msgs as (
      select m.* from outbound_message m join candidate_job cj on cj.id = m.candidate_job_id join job j on j.id = cj.job_id
      where ${scope} and m.status in ('sent','marked_sent') and m.sent_at between ${from} and ${to} ${chan}
    ), resp as (
      select r.* from recorded_response r join candidate_job cj on cj.id = r.candidate_job_id join job j on j.id = cj.job_id
      where ${scope} and r.responded_at between ${from} and ${to}
    ), contacted as (select distinct candidate_job_id from msgs)
    select
      (select count(distinct candidate_id) from msgs) as people_contacted,
      (select count(*) from msgs where transport = 'gmail') as gmail_sent,
      (select count(*) from msgs where transport = 'linkedin_manual') as linkedin_sent,
      (select count(*) from contacted) as opps_contacted,
      (select count(distinct r.candidate_job_id) from resp r join contacted c on c.candidate_job_id = r.candidate_job_id where r.outcome in ('positive','neutral','negative','later')) as opps_replied,
      (select count(distinct r.candidate_job_id) from resp r join contacted c on c.candidate_job_id = r.candidate_job_id where r.outcome = 'positive') as opps_positive,
      (select count(*) from resp where outcome = 'positive') as positive, (select count(*) from resp where outcome = 'neutral') as neutral,
      (select count(*) from resp where outcome = 'negative') as negative, (select count(*) from resp where outcome = 'later') as later,
      (select count(*) from resp where outcome = 'no_response') as no_response, (select count(*) from resp where outcome = 'do_not_contact') as dnc,
      (select count(*) from resp) as responses,
      (select percentile_cont(0.5) within group (order by greatest(0, extract(epoch from cj.first_replied_at - cj.first_contacted_at)) / 3600)
         from candidate_job cj join job j on j.id = cj.job_id where ${scope} and cj.first_replied_at between ${from} and ${to} and cj.first_contacted_at is not null) as median_hours_to_response,
      (select count(*) from outreach_draft d where d.workspace_id = ${actor.workspaceId} and d.created_at between ${from} and ${to} ${filter.channel ? sql`and d.channel = ${filter.channel}` : sql``}) as drafts_created,
      (select count(*) from task t where t.workspace_id = ${actor.workspaceId} and t.status = 'done' and t.task_type in ('follow_up','linkedin','email') and t.completed_at between ${from} and ${to}) as follow_ups_completed`));
  const x = r[0] ?? {};
  const contacted = Number(x.opps_contacted ?? 0);
  const byChannel = rows<{ channel: string; sent: number; replied: number }>(await db.execute(sql`
    select m.channel, count(distinct m.candidate_job_id)::int as sent,
      count(distinct m.candidate_job_id) filter (where exists (select 1 from recorded_response r where r.candidate_job_id = m.candidate_job_id and r.responded_at >= m.sent_at and r.outcome in ('positive','neutral','negative','later')))::int as replied
    from outbound_message m join candidate_job cj on cj.id = m.candidate_job_id join job j on j.id = cj.job_id
    where ${scope} and m.status in ('sent','marked_sent') and m.sent_at between ${from} and ${to} group by m.channel order by sent desc`));
  const byTemplate = rows<{ template_id: string; name: string; sent: number; replied: number; positive: number }>(await db.execute(sql`
    select t.id as template_id, t.name, count(distinct m.id)::int as sent,
      count(distinct m.id) filter (where exists (select 1 from recorded_response r where r.outbound_message_id = m.id and r.outcome in ('positive','neutral','negative','later')))::int as replied,
      count(distinct m.id) filter (where exists (select 1 from recorded_response r where r.outbound_message_id = m.id and r.outcome = 'positive'))::int as positive
    from outbound_message m join outreach_template t on t.id = m.template_id join candidate_job cj on cj.id = m.candidate_job_id join job j on j.id = cj.job_id
    where ${scope} and m.status in ('sent','marked_sent') and m.sent_at between ${from} and ${to} group by t.id, t.name order by sent desc limit 20`));
  const byJob = rows<{ job_id: string; title: string; contacted: number; replied: number }>(await db.execute(sql`
    select j.id as job_id, j.title, count(distinct cj.id) filter (where cj.first_contacted_at between ${from} and ${to})::int as contacted,
      count(distinct cj.id) filter (where cj.first_contacted_at between ${from} and ${to} and cj.first_replied_at is not null)::int as replied
    from candidate_job cj join job j on j.id = cj.job_id where ${scope} group by j.id, j.title having count(distinct cj.id) filter (where cj.first_contacted_at between ${from} and ${to}) > 0 order by contacted desc limit 20`));
  const byRecruiter = rows<{ user_id: string; name: string; contacted: number; replied: number }>(await db.execute(sql`
    select u.id as user_id, u.display_name as name, count(distinct cj.id) filter (where cj.first_contacted_at between ${from} and ${to})::int as contacted,
      count(distinct cj.id) filter (where cj.first_contacted_at between ${from} and ${to} and cj.first_replied_at is not null)::int as replied
    from candidate_job cj join job j on j.id = cj.job_id join app_user u on u.id = cj.owner_id where ${scope} group by u.id, u.display_name
    having count(distinct cj.id) filter (where cj.first_contacted_at between ${from} and ${to}) > 0 order by contacted desc`));
  const trend = rows<{ day: string; sent: number; replies: number }>(await db.execute(sql`
    with days as (select generate_series(date_trunc('day', ${from}::timestamptz), date_trunc('day', ${to}::timestamptz), interval '1 day') as d)
    select to_char(d, 'YYYY-MM-DD') as day,
      (select count(*)::int from outbound_message m join candidate_job cj on cj.id = m.candidate_job_id join job j on j.id = cj.job_id where ${scope} and m.status in ('sent','marked_sent') and date_trunc('day', m.sent_at) = d ${chan}) as sent,
      (select count(*)::int from recorded_response r join candidate_job cj on cj.id = r.candidate_job_id join job j on j.id = cj.job_id where ${scope} and r.outcome in ('positive','neutral','negative','later') and date_trunc('day', r.responded_at) = d) as replies
    from days order by d`));
  const weekday = rows<{ dow: number; positive: number }>(await db.execute(sql`
    select extract(isodow from r.responded_at)::int as dow, count(*)::int as positive from recorded_response r join candidate_job cj on cj.id = r.candidate_job_id join job j on j.id = cj.job_id
    where ${scope} and r.outcome = 'positive' and r.responded_at between ${from} and ${to} group by 1 order by 1`));
  return {
    range: { from, to },
    peopleContacted: Number(x.people_contacted ?? 0), gmailSent: Number(x.gmail_sent ?? 0), linkedinSent: Number(x.linkedin_sent ?? 0),
    oppsContacted: contacted, responseRate: contacted ? Math.round((Number(x.opps_replied) / contacted) * 100) : null, positiveRate: contacted ? Math.round((Number(x.opps_positive) / contacted) * 100) : null,
    responses: { positive: Number(x.positive ?? 0), neutral: Number(x.neutral ?? 0), negative: Number(x.negative ?? 0), later: Number(x.later ?? 0), noResponse: Number(x.no_response ?? 0), dnc: Number(x.dnc ?? 0), total: Number(x.responses ?? 0) },
    dncRate: Number(x.responses) ? Math.round((Number(x.dnc) / Number(x.responses)) * 100) : null,
    medianHoursToResponse: num(x.median_hours_to_response), draftsCreated: Number(x.drafts_created ?? 0), followUpsCompleted: Number(x.follow_ups_completed ?? 0),
    byChannel, byTemplate, byJob, byRecruiter, trend, weekday,
  };
}

export const MILESTONES = ['identified', 'contacted', 'replied', 'screen', 'submitted', 'interview', 'offer', 'hired'] as const;

export async function pipelineReport(db: Db, actor: Actor, filter: ReportFilterT) {
  requirePerm(actor, 'report.read');
  const { from, to } = range(filter);
  const scope = oppScope(actor, filter);
  const byStage = rows<{ stage: string; kind: string; position: number; n: number }>(await db.execute(sql`
    select ps.name as stage, ps.kind, min(ps.position) as position, count(*)::int as n from candidate_job cj join job j on j.id = cj.job_id join pipeline_stage ps on ps.id = cj.stage_id
    where ${scope} and j.state in ('open','paused') group by ps.name, ps.kind order by position`));
  // Funnel by milestone: an opportunity reached a milestone if its stage history entered a stage with that milestone
  // (contacted and replied also count from first_contacted_at / first_replied_at), with the date in range.
  const funnel = rows<{ milestone: string; n: number }>(await db.execute(sql`
    with reached as (
      select cj.id, 'identified' as m from candidate_job cj join job j on j.id = cj.job_id where ${scope} and cj.created_at between ${from} and ${to}
      union select cj.id, 'contacted' from candidate_job cj join job j on j.id = cj.job_id where ${scope} and cj.first_contacted_at between ${from} and ${to}
      union select cj.id, 'replied' from candidate_job cj join job j on j.id = cj.job_id where ${scope} and cj.first_replied_at between ${from} and ${to}
      union select cj.id, ps.milestone from candidate_job_stage_history h join candidate_job cj on cj.id = h.candidate_job_id join job j on j.id = cj.job_id join pipeline_stage ps on ps.id = h.to_stage_id
        where ${scope} and ps.milestone is not null and h.changed_at between ${from} and ${to}
    ) select m as milestone, count(distinct id)::int as n from reached group by m`));
  const fm = Object.fromEntries(funnel.map((f) => [f.milestone, f.n]));
  const funnelOrdered = MILESTONES.map((m, i) => {
    const n = fm[m] ?? 0, prev = i ? fm[MILESTONES[i - 1]!] ?? 0 : null;
    return { milestone: m, n, conversionFromPrevious: prev ? Math.round((n / prev) * 100) : null };
  });
  const timeInStage = rows<{ stage: string; avg_days: number; median_days: number; exits: number }>(await db.execute(sql`
    with spans as (
      select h.to_stage_id, h.changed_at as entered, lead(h.changed_at) over (partition by h.candidate_job_id order by h.changed_at) as exited
      from candidate_job_stage_history h join candidate_job cj on cj.id = h.candidate_job_id join job j on j.id = cj.job_id where ${scope}
    ) select ps.name as stage, round(avg(extract(epoch from exited - entered) / 86400)::numeric, 1)::float as avg_days,
        round((percentile_cont(0.5) within group (order by extract(epoch from exited - entered) / 86400))::numeric, 1)::float as median_days, count(*)::int as exits
      from spans s join pipeline_stage ps on ps.id = s.to_stage_id where exited between ${from} and ${to} group by ps.name, ps.position order by ps.position`));
  const stalled = rows<{ n: number }>(await db.execute(sql`
    select count(*)::int as n from candidate_job cj join job j on j.id = cj.job_id join pipeline_stage ps on ps.id = cj.stage_id join workspace w on w.id = cj.workspace_id
    where ${scope} and ps.kind = 'open' and j.state = 'open' and cj.last_activity_at < now() - make_interval(days => coalesce((w.settings->>'stalledDays')::int, 10))`))[0]?.n ?? 0;
  const flows = rows<{ additions: number; exits: number }>(await db.execute(sql`
    select (select count(*)::int from candidate_job cj join job j on j.id = cj.job_id where ${scope} and cj.created_at between ${from} and ${to}) as additions,
      (select count(*)::int from candidate_job_stage_history h join candidate_job cj on cj.id = h.candidate_job_id join job j on j.id = cj.job_id join pipeline_stage ps on ps.id = h.to_stage_id
        where ${scope} and ps.kind in ('hired','rejected','withdrawn') and h.changed_at between ${from} and ${to}) as exits`))[0];
  const durations = rows<{ first_contact_days: number | null; reply_to_screen_days: number | null }>(await db.execute(sql`
    select (select round((percentile_cont(0.5) within group (order by greatest(0, extract(epoch from cj.first_contacted_at - cj.created_at)) / 86400))::numeric, 1)::float
        from candidate_job cj join job j on j.id = cj.job_id where ${scope} and cj.first_contacted_at between ${from} and ${to}) as first_contact_days,
      (select round((percentile_cont(0.5) within group (order by greatest(0, extract(epoch from h.changed_at - cj.first_replied_at)) / 86400))::numeric, 1)::float
        from candidate_job_stage_history h join candidate_job cj on cj.id = h.candidate_job_id join job j on j.id = cj.job_id join pipeline_stage ps on ps.id = h.to_stage_id
        where ${scope} and ps.milestone = 'screen' and cj.first_replied_at is not null and h.changed_at between ${from} and ${to}) as reply_to_screen_days`))[0];
  const ttf = rows<{ median_days: number | null; filled: number }>(await db.execute(sql`
    select round((percentile_cont(0.5) within group (order by extract(epoch from closed_at - coalesce(opened_at, created_at)) / 86400))::numeric, 1)::float as median_days, count(*)::int as filled
    from job j where j.workspace_id = ${actor.workspaceId} and j.state = 'filled' and j.closed_at between ${from} and ${to} ${filter.jobId ? sql`and j.id = ${filter.jobId}` : sql``} ${filter.companyId ? sql`and j.company_id = ${filter.companyId}` : sql``}`))[0];
  const quietJobs = rows<{ id: string; title: string; last_activity: string | null }>(await db.execute(sql`
    select j.id, j.title, max(a.occurred_at) as last_activity from job j left join activity a on a.job_id = j.id
    where j.workspace_id = ${actor.workspaceId} and j.state = 'open' ${isJobScoped(actor) ? sql`and j.hiring_manager_id = ${actor.userId}` : sql``}
    group by j.id, j.title having max(a.occurred_at) is null or max(a.occurred_at) < now() - interval '7 days' order by last_activity nulls first limit 20`));
  const reasons = rows<{ outcome: string; reason: string; n: number }>(await db.execute(sql`
    select cj.outcome, coalesce(cj.outcome_reason, 'Not recorded') as reason, count(*)::int as n from candidate_job cj join job j on j.id = cj.job_id
    where ${scope} and cj.outcome in ('rejected','withdrawn') and cj.updated_at between ${from} and ${to} group by 1, 2 order by n desc limit 20`));
  return { range: { from, to }, byStage, funnel: funnelOrdered, timeInStage, stalled, additions: flows?.additions ?? 0, exits: flows?.exits ?? 0, medianDaysToFirstContact: durations?.first_contact_days ?? null, medianDaysReplyToScreen: durations?.reply_to_screen_days ?? null, timeToFill: ttf, quietJobs, reasons };
}

export async function sourceReport(db: Db, actor: Actor, filter: ReportFilterT) {
  requirePerm(actor, 'report.read');
  const { from, to } = range(filter);
  const scope = oppScope(actor, filter);
  return rows<{ source: string; candidates: number; positive: number; screens: number; submissions: number; interviews: number; hires: number; median_days: number | null }>(await db.execute(sql`
    select coalesce(cj.source, c.source, 'Unknown') as source, count(distinct cj.candidate_id)::int as candidates,
      count(distinct cj.id) filter (where exists (select 1 from recorded_response r where r.candidate_job_id = cj.id and r.outcome = 'positive'))::int as positive,
      count(distinct cj.id) filter (where exists (select 1 from candidate_job_stage_history h join pipeline_stage ps on ps.id = h.to_stage_id where h.candidate_job_id = cj.id and ps.milestone = 'screen'))::int as screens,
      count(distinct cj.id) filter (where exists (select 1 from candidate_job_stage_history h join pipeline_stage ps on ps.id = h.to_stage_id where h.candidate_job_id = cj.id and ps.milestone = 'submitted'))::int as submissions,
      count(distinct cj.id) filter (where exists (select 1 from candidate_job_stage_history h join pipeline_stage ps on ps.id = h.to_stage_id where h.candidate_job_id = cj.id and ps.milestone = 'interview'))::int as interviews,
      count(distinct cj.id) filter (where cj.outcome = 'hired')::int as hires,
      round((percentile_cont(0.5) within group (order by extract(epoch from cj.stage_entered_at - cj.created_at) / 86400))::numeric, 1)::float as median_days
    from candidate_job cj join job j on j.id = cj.job_id join candidate c on c.id = cj.candidate_id
    where ${scope} and cj.created_at between ${from} and ${to} group by 1 order by candidates desc`));
}

export async function recruiterActivityReport(db: Db, actor: Actor, filter: ReportFilterT) {
  requirePerm(actor, 'report.read_all');
  const { from, to } = range(filter);
  return rows<{ user_id: string; name: string; candidates_added: number; outreach_sent: number; follow_ups: number; calls_reviewed: number; screens: number; moves: number; overdue: number }>(await db.execute(sql`
    select u.id as user_id, u.display_name as name,
      (select count(*)::int from activity a where a.actor_id = u.id and a.type in ('candidate.created','candidate.imported') and a.occurred_at between ${from} and ${to}) as candidates_added,
      (select count(*)::int from outbound_message m where m.sent_by = u.id and m.status in ('sent','marked_sent') and m.sent_at between ${from} and ${to}) as outreach_sent,
      (select count(*)::int from task t where t.completed_by = u.id and t.task_type in ('follow_up','linkedin','email') and t.completed_at between ${from} and ${to}) as follow_ups,
      (select count(*)::int from ai_analysis x where x.human_conclusion_by = u.id and x.kind = 'call_assessment' and x.human_conclusion_at between ${from} and ${to}) as calls_reviewed,
      (select count(*)::int from candidate_job_stage_history h join pipeline_stage ps on ps.id = h.to_stage_id where h.changed_by = u.id and ps.milestone = 'screen' and h.changed_at between ${from} and ${to}) as screens,
      (select count(*)::int from candidate_job_stage_history h where h.changed_by = u.id and h.changed_at between ${from} and ${to}) as moves,
      (select count(*)::int from task t where t.owner_id = u.id and t.status = 'open' and t.due_at < now()) as overdue
    from workspace_membership wm join app_user u on u.id = wm.user_id where wm.workspace_id = ${actor.workspaceId} and wm.role in ('recruiter','workspace_admin') order by u.display_name`));
}

export async function aiOpsReport(db: Db, actor: Actor, filter: ReportFilterT) {
  requirePerm(actor, 'report.read');
  const { from, to } = range(filter);
  const byKind = rows<{ kind: string; requested: number; succeeded: number; failed: number; avg_seconds: number | null; input_tokens: number; output_tokens: number; reviewed: number }>(await db.execute(sql`
    select kind, count(*)::int as requested, count(*) filter (where status = 'succeeded')::int as succeeded, count(*) filter (where status = 'failed')::int as failed,
      round(avg(extract(epoch from finished_at - started_at)) filter (where status = 'succeeded')::numeric, 1)::float as avg_seconds,
      coalesce(sum(input_tokens), 0)::int as input_tokens, coalesce(sum(output_tokens), 0)::int as output_tokens,
      count(*) filter (where human_review_status = 'complete')::int as reviewed
    from ai_analysis where workspace_id = ${actor.workspaceId} and created_at between ${from} and ${to} group by kind order by kind`));
  const byModel = rows<{ model: string; provider: string; n: number; tokens: number }>(await db.execute(sql`
    select coalesce(model, 'unknown') as model, provider, count(*)::int as n, (coalesce(sum(input_tokens),0) + coalesce(sum(output_tokens),0))::int as tokens
    from ai_analysis where workspace_id = ${actor.workspaceId} and created_at between ${from} and ${to} group by 1, 2 order by n desc`));
  const reviews = rows<{ verdict: string; n: number }>(await db.execute(sql`
    select r.verdict, count(*)::int as n from ai_analysis_review r where r.workspace_id = ${actor.workspaceId} and r.created_at between ${from} and ${to} group by 1`));
  const failures = rows<{ error_code: string; n: number }>(await db.execute(sql`
    select coalesce(error_code, 'unknown') as error_code, count(*)::int as n from ai_analysis where workspace_id = ${actor.workspaceId} and status = 'failed' and created_at between ${from} and ${to} group by 1 order by n desc`));
  return { byKind, byModel, reviews, failures };
}

export async function integrationHealth(db: Db, actor: Actor) {
  requirePerm(actor, 'report.read');
  const conns = rows<{ provider: string; status: string; n: number; last_success: string | null }>(await db.execute(sql`
    select provider, status, count(*)::int as n, max(last_success_at) as last_success from integration_connection
    where workspace_id = ${actor.workspaceId} and status <> 'disconnected' group by 1, 2`));
  const last = rows<{ provider: string; ok_at: string | null; fail_at: string | null; last_code: string | null }>(await db.execute(sql`
    select provider, max(occurred_at) filter (where ok) as ok_at, max(occurred_at) filter (where not ok) as fail_at,
      (array_agg(code order by occurred_at desc) filter (where not ok))[1] as last_code
    from integration_health_event where workspace_id = ${actor.workspaceId} and occurred_at > now() - interval '30 days' group by provider`));
  const krispLast = rows<{ at: string | null }>(await db.execute(sql`select max(received_at) as at from krisp_webhook_event where workspace_id = ${actor.workspaceId}`))[0]?.at ?? null;
  const worker = rows<{ beat_at: string; version: string | null }>(await db.execute(sql`select beat_at, version from worker_heartbeat order by beat_at desc limit 1`))[0] ?? null;
  const backup = rows<{ occurred_at: string; ok: boolean; detail: string | null }>(await db.execute(sql`select occurred_at, ok, detail from integration_health_event where workspace_id = ${actor.workspaceId} and provider = 'backup' order by occurred_at desc limit 1`))[0] ?? null;
  return { connections: conns, last, krispLastWebhook: krispLast, queue: await queueStats(db), worker, backup };
}

// ---------------------------------------------------------------- drill-down
export const DRILL_METRICS = ['contacted', 'replied', 'positive', 'no_response', 'dnc', 'stage', 'milestone', 'stalled', 'source', 'gmail_sent', 'linkedin_sent'] as const;

/** Underlying opportunity rows for a metric, with the same filters as the report. */
export async function drilldown(db: Db, actor: Actor, metric: (typeof DRILL_METRICS)[number], filter: ReportFilterT, arg?: string) {
  requirePerm(actor, 'report.read');
  const { from, to } = range(filter);
  const scope = oppScope(actor, filter);
  let cond: SQL;
  switch (metric) {
    case 'contacted': cond = sql`cj.first_contacted_at between ${from} and ${to}`; break;
    case 'replied': cond = sql`exists (select 1 from recorded_response r where r.candidate_job_id = cj.id and r.outcome in ('positive','neutral','negative','later') and r.responded_at between ${from} and ${to})`; break;
    case 'positive': cond = sql`exists (select 1 from recorded_response r where r.candidate_job_id = cj.id and r.outcome = 'positive' and r.responded_at between ${from} and ${to})`; break;
    case 'no_response': cond = sql`exists (select 1 from recorded_response r where r.candidate_job_id = cj.id and r.outcome = 'no_response' and r.responded_at between ${from} and ${to})`; break;
    case 'dnc': cond = sql`exists (select 1 from recorded_response r where r.candidate_job_id = cj.id and r.outcome = 'do_not_contact' and r.responded_at between ${from} and ${to})`; break;
    case 'gmail_sent': cond = sql`exists (select 1 from outbound_message m where m.candidate_job_id = cj.id and m.transport = 'gmail' and m.status = 'sent' and m.sent_at between ${from} and ${to})`; break;
    case 'linkedin_sent': cond = sql`exists (select 1 from outbound_message m where m.candidate_job_id = cj.id and m.transport = 'linkedin_manual' and m.sent_at between ${from} and ${to})`; break;
    case 'stage': cond = sql`ps.name = ${arg ?? ''} and j.state in ('open','paused')`; break;
    case 'milestone': cond = arg === 'identified' ? sql`cj.created_at between ${from} and ${to}` : arg === 'contacted' ? sql`cj.first_contacted_at between ${from} and ${to}` : arg === 'replied' ? sql`cj.first_replied_at between ${from} and ${to}`
      : sql`exists (select 1 from candidate_job_stage_history h join pipeline_stage p2 on p2.id = h.to_stage_id where h.candidate_job_id = cj.id and p2.milestone = ${arg ?? ''} and h.changed_at between ${from} and ${to})`; break;
    case 'stalled': cond = sql`ps.kind = 'open' and j.state = 'open' and cj.last_activity_at < now() - make_interval(days => coalesce((select (settings->>'stalledDays')::int from workspace where id = cj.workspace_id), 10))`; break;
    case 'source': cond = sql`coalesce(cj.source, c.source, 'Unknown') = ${arg ?? ''} and cj.created_at between ${from} and ${to}`; break;
    default: cond = sql`false`;
  }
  return rows<{ candidate_job_id: string; candidate_id: string; full_name: string; job_id: string; job_title: string; stage: string; contact_status: string; last_activity_at: string; owner_name: string | null }>(await db.execute(sql`
    select cj.id as candidate_job_id, c.id as candidate_id, c.full_name, j.id as job_id, j.title as job_title, ps.name as stage, cj.contact_status, cj.last_activity_at, u.display_name as owner_name
    from candidate_job cj join job j on j.id = cj.job_id join candidate c on c.id = cj.candidate_id join pipeline_stage ps on ps.id = cj.stage_id left join app_user u on u.id = cj.owner_id
    where ${scope} and ${cond} order by cj.last_activity_at desc limit 500`));
}

export function toCsv(rowsIn: Record<string, unknown>[]): string {
  if (!rowsIn.length) return '';
  const cols = Object.keys(rowsIn[0]!);
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formula injection guard
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rowsIn.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n');
}

export async function exportReportCsv(db: Db, actor: Actor, name: string, data: Record<string, unknown>[]) {
  requirePerm(actor, 'report.export');
  await audit(db, actor, 'report.export', { targetType: 'report', targetId: name, detail: { rows: data.length } });
  return toCsv(data);
}

// ---------------------------------------------------------------- audit log and AI health (settings)
export async function auditLog(db: Db, actor: Actor, opts: { action?: string; offset?: number; limit?: number } = {}) {
  requirePerm(actor, 'admin.audit');
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50)), offset = Math.max(0, opts.offset ?? 0);
  const act = opts.action?.trim().slice(0, 80);
  const where = act ? sql`a.workspace_id = ${actor.workspaceId} and a.action like ${act + '%'}` : sql`a.workspace_id = ${actor.workspaceId}`;
  const items = rows<{ id: string; occurred_at: string; actor_kind: string; actor_name: string | null; action: string; target_type: string | null; target_id: string | null; outcome: string; ip: string | null }>(await db.execute(sql`
    select a.id, a.occurred_at, a.actor_kind, u.display_name as actor_name, a.action, a.target_type, a.target_id, a.outcome, a.ip
    from audit_event a left join app_user u on u.id = a.actor_id where ${where} order by a.occurred_at desc limit ${limit} offset ${offset}`));
  const total = rows<{ n: number }>(await db.execute(sql`select count(*)::int as n from audit_event a where ${where}`))[0]?.n ?? 0;
  const actions = rows<{ action: string }>(await db.execute(sql`select distinct split_part(action, '.', 1) as action from audit_event where workspace_id = ${actor.workspaceId} order by 1`)).map((r) => r.action);
  return { items, total, actions, limit, offset };
}

export async function providerHealth(db: Db, workspaceId: string, provider: string) {
  return rows<{ ok_at: string | null; fail_at: string | null; last_code: string | null; failures_7d: number }>(await db.execute(sql`
    select max(occurred_at) filter (where ok) as ok_at, max(occurred_at) filter (where not ok) as fail_at,
      (array_agg(code order by occurred_at desc) filter (where not ok))[1] as last_code,
      count(*) filter (where not ok and occurred_at > now() - interval '7 days')::int as failures_7d
    from integration_health_event where workspace_id = ${workspaceId} and provider = ${provider}`))[0] ?? { ok_at: null, fail_at: null, last_code: null, failures_7d: 0 };
}
