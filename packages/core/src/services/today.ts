import { sql } from 'drizzle-orm';
import { rows, type Db } from '@kestrel/db';
import { type Actor, requirePerm, isJobScoped, can } from '../permissions';
import { getWorkspace, settingsOf } from './workspace';
import { aiAvailability } from '../ai/service';
import { config } from '../config';
import { providers } from '../providers';

/**
 * "What deserves my attention now?" Every item links to its record. No opaque priority score: queues are ordered by
 * due date and age, both visible.
 */
export async function today(db: Db, actor: Actor, opts: { scope?: 'mine' | 'team' } = {}) {
  requirePerm(actor, 'record.read');
  const ws = await getWorkspace(db, actor.workspaceId);
  const s = settingsOf(ws);
  const mine = opts.scope !== 'team' || !can(actor, 'report.read_all');
  const own = (col: string) => (mine ? sql`and ${sql.raw(col)} = ${actor.userId}` : sql``);
  const hm = isJobScoped(actor) ? sql`and j.hiring_manager_id = ${actor.userId}` : sql``;

  const tasks = rows<{ id: string; title: string; task_type: string; due_at: string | null; priority: string; source: string; candidate_id: string | null; candidate_name: string | null; job_id: string | null; job_title: string | null; company: string | null; overdue: boolean }>(await db.execute(sql`
    select t.id, t.title, t.task_type, t.due_at, t.priority, t.source, t.candidate_id, c.full_name as candidate_name, t.job_id, j.title as job_title, co.name as company,
      (t.due_at < date_trunc('day', now() at time zone ${ws.timezone}) at time zone ${ws.timezone}) as overdue
    from task t left join candidate c on c.id = t.candidate_id left join job j on j.id = t.job_id left join company co on co.id = j.company_id
    where t.workspace_id = ${actor.workspaceId} and t.status = 'open' ${own('t.owner_id')}
      and (t.due_at is null or t.due_at < (date_trunc('day', now() at time zone ${ws.timezone}) + interval '2 day') at time zone ${ws.timezone})
    order by t.due_at asc nulls last limit 60`));

  const opp = (cond: ReturnType<typeof sql>, limit = 25) => db.execute(sql`
    select cj.id, cj.candidate_id, c.full_name, c.current_title, cj.job_id, j.title as job_title, co.name as company, cj.contact_status, cj.last_activity_at, cj.created_at, ps.name as stage
    from candidate_job cj join candidate c on c.id = cj.candidate_id join job j on j.id = cj.job_id left join company co on co.id = j.company_id join pipeline_stage ps on ps.id = cj.stage_id
    where cj.workspace_id = ${actor.workspaceId} and j.state = 'open' and ps.kind = 'open' ${own('cj.owner_id')} ${hm} and ${cond}
    order by cj.last_activity_at asc limit ${limit}`);
  type Opp = { id: string; candidate_id: string; full_name: string; current_title: string | null; job_id: string; job_title: string; company: string | null; contact_status: string; last_activity_at: string; created_at: string; stage: string };

  const [waiting, awaiting, positive, stalled] = await Promise.all([
    opp(sql`cj.contact_status = 'not_contacted' and not c.do_not_contact`).then((r) => rows<Opp>(r)),
    opp(sql`cj.contact_status in ('contacted','follow_up_due')`).then((r) => rows<Opp>(r)),
    opp(sql`cj.contact_status = 'replied_positive' and not exists (select 1 from candidate_job_stage_history h join pipeline_stage p2 on p2.id = h.to_stage_id where h.candidate_job_id = cj.id and p2.milestone in ('screen','submitted','interview','offer') )`).then((r) => rows<Opp>(r)),
    opp(sql`cj.last_activity_at < now() - make_interval(days => ${s.stalledDays})`).then((r) => rows<Opp>(r)),
  ]);

  const drafts = rows<{ id: string; channel: string; candidate_id: string; full_name: string; job_title: string | null; updated_at: string }>(await db.execute(sql`
    select d.id, d.channel, d.candidate_id, c.full_name, j.title as job_title, d.updated_at from outreach_draft d join candidate c on c.id = d.candidate_id left join job j on j.id = d.job_id
    where d.workspace_id = ${actor.workspaceId} and d.status in ('draft','approved','copied') ${own('d.author_id')} order by d.updated_at desc limit 20`));

  const calls = rows<{ id: string; title: string | null; started_at: string | null; match_status: string; analysis_status: string; review_status: string; candidate_id: string | null; candidate_name: string | null; speakers_assigned: boolean }>(await db.execute(sql`
    select m.id, m.title, m.started_at, m.match_status, m.analysis_status, m.review_status, m.candidate_id, c.full_name as candidate_name, m.speakers_assigned
    from krisp_meeting m left join candidate c on c.id = m.candidate_id
    where m.workspace_id = ${actor.workspaceId} ${mine ? sql`and (m.owner_user_id = ${actor.userId} or m.owner_user_id is null)` : sql``}
      and (m.match_status in ('unmatched','suggested') or (m.match_status = 'linked' and (m.review_status <> 'complete')))
    order by coalesce(m.started_at, m.created_at) desc limit 30`));

  const uncertain = rows<{ id: string; candidate_id: string; full_name: string; subject: string | null; created_at: string }>(await db.execute(sql`
    select m.id, m.candidate_id, c.full_name, m.subject, m.created_at from outbound_message m join candidate c on c.id = m.candidate_id
    where m.workspace_id = ${actor.workspaceId} and m.status = 'uncertain' ${own('m.sent_by')} order by m.created_at desc limit 10`));

  const reviews = rows<{ id: string; kind: string; candidate_id: string | null; full_name: string | null; candidate_job_id: string | null; meeting_id: string | null; created_at: string }>(await db.execute(sql`
    select a.id, a.kind, a.candidate_id, c.full_name, a.candidate_job_id, a.meeting_id, a.created_at from ai_analysis a left join candidate c on c.id = a.candidate_id
    where a.workspace_id = ${actor.workspaceId} and a.status = 'succeeded' and a.human_review_status <> 'complete' and a.kind in ('cv_assessment','call_assessment') ${own('a.requested_by')}
    order by a.created_at desc limit 15`));

  const jobs = rows<{ id: string; title: string; company: string | null; owner_name: string | null; active: number; contacted: number; replied: number; stalled: number; no_next_action: number }>(await db.execute(sql`
    select j.id, j.title, co.name as company, u.display_name as owner_name,
      count(cj.id) filter (where ps.kind = 'open')::int as active,
      count(cj.id) filter (where cj.first_contacted_at is not null)::int as contacted,
      count(cj.id) filter (where cj.first_replied_at is not null)::int as replied,
      count(cj.id) filter (where ps.kind = 'open' and cj.last_activity_at < now() - make_interval(days => ${s.stalledDays}))::int as stalled,
      count(cj.id) filter (where ps.kind = 'open' and cj.next_action is null and not exists (select 1 from task t where t.candidate_job_id = cj.id and t.status = 'open'))::int as no_next_action
    from job j left join company co on co.id = j.company_id left join app_user u on u.id = j.owner_id
    left join candidate_job cj on cj.job_id = j.id left join pipeline_stage ps on ps.id = cj.stage_id
    where j.workspace_id = ${actor.workspaceId} and j.state = 'open' ${mine && !isJobScoped(actor) ? sql`and j.owner_id = ${actor.userId}` : sql``} ${hm}
    group by j.id, j.title, co.name, u.display_name order by j.created_at desc limit 12`));

  const week = rows<{ day: string; sent: number; replies: number; positive: number }>(await db.execute(sql`
    with days as (select generate_series(date_trunc('day', now()) - interval '13 day', date_trunc('day', now()), interval '1 day') as d)
    select to_char(d, 'YYYY-MM-DD') as day,
      (select count(*)::int from outbound_message m where m.workspace_id = ${actor.workspaceId} and m.status in ('sent','marked_sent') and date_trunc('day', m.sent_at) = d ${own('m.sent_by')}) as sent,
      (select count(*)::int from recorded_response r where r.workspace_id = ${actor.workspaceId} and r.outcome in ('positive','neutral','negative','later') and date_trunc('day', r.responded_at) = d ${own('r.recorded_by')}) as replies,
      (select count(*)::int from recorded_response r where r.workspace_id = ${actor.workspaceId} and r.outcome = 'positive' and date_trunc('day', r.responded_at) = d ${own('r.recorded_by')}) as positive
    from days order by d`));

  const pulse = rows<{ stage: string; n: number; position: number; kind: string }>(await db.execute(sql`
    select ps.name as stage, min(ps.position) as position, ps.kind, count(*)::int as n from candidate_job cj join job j on j.id = cj.job_id join pipeline_stage ps on ps.id = cj.stage_id
    where cj.workspace_id = ${actor.workspaceId} and j.state = 'open' and ps.kind = 'open' ${hm} group by ps.name, ps.kind order by position`));

  // Integration problems for this user (no secrets, statuses only).
  const conns = rows<{ provider: string; status: string; account_email: string | null; last_success_at: string | null; last_error_at: string | null; user_id: string | null }>(await db.execute(sql`
    select provider, status, account_email, last_success_at, last_error_at, user_id from integration_connection
    where workspace_id = ${actor.workspaceId} and status <> 'disconnected' and (user_id = ${actor.userId} or user_id is null)`));
  const ai = aiAvailability(ws);
  const lastAi = rows<{ ok_at: string | null; fail_at: string | null; code: string | null }>(await db.execute(sql`
    select max(occurred_at) filter (where ok) as ok_at, max(occurred_at) filter (where not ok) as fail_at, (array_agg(code order by occurred_at desc) filter (where not ok))[1] as code
    from integration_health_event where workspace_id = ${actor.workspaceId} and provider = 'ai' and occurred_at > now() - interval '7 days'`))[0];
  const gmail = conns.find((c) => c.provider === 'google');
  const krisp = conns.filter((c) => c.provider.startsWith('krisp'));
  const integrations = [
    { key: 'gmail', name: 'Gmail', state: !providers().google.configured() ? 'not_configured' : !gmail ? 'not_connected' : gmail.status === 'connected' ? 'healthy' : 'attention', detail: gmail?.account_email ? `Connected as ${gmail.account_email}` : providers().google.configured() ? 'Connect your Gmail to send email from Kestrel' : 'Google OAuth is not configured for this installation', at: gmail?.last_success_at ?? null },
    { key: 'krisp', name: 'Krisp', state: krisp.length ? (krisp.some((k) => k.status !== 'connected') ? 'attention' : 'healthy') : 'not_connected', detail: krisp.length ? `Last event ${krisp.map((k) => k.last_success_at).filter(Boolean).sort().pop() ?? 'not received yet'}` : 'Add a webhook or API key in Settings', at: krisp.map((k) => k.last_success_at).filter(Boolean).sort().pop() ?? null },
    { key: 'ai', name: `AI (${config().AI_PROVIDER === 'litellm' ? 'LiteLLM gateway' : config().AI_PROVIDER})`, state: !ai.available ? 'not_configured' : lastAi?.fail_at && (!lastAi.ok_at || lastAi.fail_at > lastAi.ok_at) ? 'attention' : 'healthy', detail: !ai.available ? ai.reason! : lastAi?.ok_at ? 'Last request succeeded' : 'No requests yet', at: lastAi?.ok_at ?? null },
    { key: 'idp', name: 'ZITADEL', state: 'healthy', detail: 'Signed in through OIDC', at: null },
  ];

  return {
    tasks, overdue: tasks.filter((t) => t.overdue), dueToday: tasks.filter((t) => !t.overdue),
    waiting, awaiting, positive, stalled, drafts, calls, uncertain, reviews, jobs, week, pulse, integrations, stalledDays: s.stalledDays, timezone: ws.timezone, scope: mine ? 'mine' : 'team',
  };
}

export async function globalSearch(db: Db, actor: Actor, q: string) {
  requirePerm(actor, 'record.read');
  const term = q.trim().slice(0, 100);
  if (term.length < 2) return { candidates: [], jobs: [], calls: [] };
  const like = '%' + term.toLowerCase() + '%';
  const hm = isJobScoped(actor);
  const candidates = rows<{ id: string; full_name: string; current_title: string | null; current_employer: string | null }>(await db.execute(sql`
    select c.id, c.full_name, c.current_title, c.current_employer from candidate c
    where c.workspace_id = ${actor.workspaceId} and c.merged_into_id is null and c.anonymised_at is null
      and (lower(c.full_name) like ${like} or lower(coalesce(c.current_employer,'')) like ${like} or lower(coalesce(c.current_title,'')) like ${like}
        or exists (select 1 from candidate_contact_point p where p.candidate_id = c.id and lower(p.value) like ${like})
        ${can(actor, 'document.read') ? sql`or exists (select 1 from candidate_document d where d.candidate_id = c.id and d.retention_state = 'active' and to_tsvector('english', coalesce(d.extracted_text,'')) @@ plainto_tsquery('english', ${term}))` : sql``})
      ${hm ? sql`and exists (select 1 from candidate_job x join job j on j.id = x.job_id where x.candidate_id = c.id and j.hiring_manager_id = ${actor.userId})` : sql``}
    order by (lower(c.full_name) like ${like}) desc, c.updated_at desc limit 8`));
  const jobs = rows<{ id: string; title: string; company: string | null; state: string }>(await db.execute(sql`
    select j.id, j.title, co.name as company, j.state from job j left join company co on co.id = j.company_id
    where j.workspace_id = ${actor.workspaceId} and (lower(j.title) like ${like} or lower(coalesce(co.name,'')) like ${like} or lower(coalesce(j.reference,'')) like ${like})
      ${hm ? sql`and j.hiring_manager_id = ${actor.userId}` : sql``} order by j.created_at desc limit 6`));
  const calls = hm ? [] : rows<{ id: string; title: string | null; started_at: string | null }>(await db.execute(sql`
    select id, title, started_at from krisp_meeting where workspace_id = ${actor.workspaceId} and lower(coalesce(title,'')) like ${like} order by started_at desc nulls last limit 5`));
  return { candidates, jobs, calls };
}

/** Small counts for the navigation rail (real work only, never decorative). */
export async function navCounts(db: Db, actor: Actor) {
  const r = rows<{ tasks: number; drafts: number; calls: number; reviews: number }>(await db.execute(sql`
    select
      (select count(*)::int from task where workspace_id = ${actor.workspaceId} and owner_id = ${actor.userId} and status = 'open' and due_at < now() + interval '1 day') as tasks,
      (select count(*)::int from outreach_draft where workspace_id = ${actor.workspaceId} and author_id = ${actor.userId} and status in ('draft','approved','copied')) as drafts,
      (select count(*)::int from krisp_meeting where workspace_id = ${actor.workspaceId} and match_status in ('unmatched','suggested')) as calls,
      (select count(*)::int from ai_analysis where workspace_id = ${actor.workspaceId} and status = 'succeeded' and human_review_status <> 'complete' and kind in ('cv_assessment','call_assessment')) as reviews`))[0];
  return r ?? { tasks: 0, drafts: 0, calls: 0, reviews: 0 };
}
