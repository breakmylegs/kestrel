import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { rows } from '@kestrel/db';
import { reports, identity, jobs, can } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { PageHeader, MetricCard, StatusBadge, AlertBanner, cx } from '@/components/ui/primitives';
import { TrendChart } from '@/components/charts/trend';
import { Bars } from '@/components/reports/bars';
import { FilterBar } from '@/components/reports/filter-bar';
import { ReportSection, BreakdownTable } from '@/components/reports/section';
import { parseFilters, qs, type RawParams } from '@/components/reports/filters';
import { fmtDate, fmtDateTime, ago, CHANNEL_LABEL } from '@/lib/format';

export const metadata = { title: 'Reports' };

const TABS = [
  ['pipeline', 'Pipeline health'], ['outreach', 'Outreach'], ['funnel', 'Funnel'], ['sources', 'Sources'], ['recruiters', 'Recruiter activity'], ['ai', 'AI operations'], ['integrations', 'Integration health'],
] as const;
const D = reports.METRIC_DEFINITIONS;
const MILESTONE_LABEL: Record<string, string> = { identified: 'Identified', contacted: 'Contacted', replied: 'Replied', screen: 'Recruiter screen', submitted: 'Submitted', interview: 'Interview', offer: 'Offer', hired: 'Hired' };
const pct = (n: number | null) => (n === null ? 'n/a' : `${n}%`);
const days = (n: number | null | undefined) => (n === null || n === undefined ? 'n/a' : `${n} d`);
const hours = (h: number | null) => (h === null ? 'n/a' : h < 48 ? `${Math.round(h)} h` : `${(h / 24).toFixed(1)} d`);
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default async function ReportsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const a = ctx.actor;
  const { db } = await boot();
  const tz = ctx.user.timezone;
  const { filter } = parseFilters(sp);
  const canAll = can(a, 'report.read_all');
  const tabs = TABS.filter(([k]) => k !== 'recruiters' || canAll);
  const tab = (tabs.find(([k]) => k === sp.tab)?.[0] ?? 'pipeline') as (typeof TABS)[number][0];
  const canExport = can(a, 'report.export');
  const drill = (metric: string, arg?: string) => `/reports/drill${qs(sp, { metric, arg, tab: undefined })}`;
  const exp = (section: string, extra: Record<string, string> = {}) => (canExport ? `/api/reports/export${qs(sp, { section, ...extra })}` : null);

  const [users, jobList, companies, out, pipe] = await Promise.all([
    identity.listAssignableUsers(db, a), jobs.listJobs(db, a, { state: 'all' }), jobs.listCompanies(db, a),
    reports.outreachReport(db, a, filter), reports.pipelineReport(db, a, filter),
  ]);
  const sources = rows<{ s: string }>(await db.execute(sql`select distinct coalesce(source, 'Unknown') as s from candidate where workspace_id = ${a.workspaceId} order by 1 limit 50`)).map((r) => r.s);
  const screens = pipe.funnel.find((f) => f.milestone === 'screen')?.n ?? 0;
  const periodText = `${fmtDate(pipe.range.from, tz)} to ${fmtDate(pipe.range.to, tz)}`;

  return (
    <>
      <PageHeader title="Reports" subtitle={`Recruiting performance from real records, ${periodText}. Every figure opens the records behind it.`}
        actions={<details className="relative"><summary className="flex h-[38px] cursor-pointer list-none items-center rounded-[9px] border border-line-strong bg-surface px-3.5 text-sm font-semibold shadow-xs hover:bg-subtle">Definitions</summary>
          <div className="absolute right-0 z-20 mt-2 w-[min(520px,90vw)] rounded-xl border border-line bg-raised p-4 shadow-md">
            <dl className="max-h-[60vh] space-y-2 overflow-y-auto text-[12.5px]">{Object.entries(D).map(([k, v]) => <div key={k}><dt className="font-semibold text-ink">{k.replace(/_/g, ' ')}</dt><dd className="text-secondary">{v}</dd></div>)}</dl>
            <p className="mt-3 border-t border-line pt-2 text-[12px] text-muted">There are no email open or click rates: Kestrel deliberately uses no tracking pixels or link tracking.</p>
          </div></details>} />
      <FilterBar recruiters={users.map((u) => ({ id: u.id, name: u.name }))} jobsList={jobList.map((j) => ({ id: j.id, name: j.title }))} companies={companies} sources={sources} />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard label="People contacted" value={out.peopleContacted} hint={`${out.gmailSent} Gmail · ${out.linkedinSent} LinkedIn`} icon="send" href={drill('contacted')} definition={D.people_contacted} />
        <MetricCard label="Response rate" value={pct(out.responseRate)} hint={`${pct(out.positiveRate)} positive`} hintTone={out.positiveRate ? 'ok' : 'muted'} icon="reply" href={drill('replied')} definition={D.response_rate} />
        <MetricCard label="Median time to response" value={hours(out.medianHoursToResponse)} hint="First message to first reply" icon="clock" definition={D.median_time_to_response} />
        <MetricCard label="Screens" value={screens} hint={`${pipe.stalled} stalled now`} hintTone={pipe.stalled ? 'danger' : 'muted'} icon="user-check" href={drill('milestone', 'screen')} definition={D.screens} />
      </div>

      <nav aria-label="Report sections" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map(([k, l]) => (
          <Link key={k} href={qs(sp, { tab: k })} aria-current={tab === k ? 'page' : undefined}
            className={cx('-mb-px shrink-0 border-b-2 px-3 py-2.5 text-[13.5px] font-semibold', tab === k ? 'border-action text-action' : 'border-transparent text-muted hover:text-ink')}>{l}</Link>
        ))}
      </nav>

      {tab === 'pipeline' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <ReportSection title="Candidates by stage" definition="Opportunities currently in each stage on open and paused jobs." exportHref={exp('pipeline-stages')}>
            <Bars caption="Candidates by stage" rows={pipe.byStage.map((s) => ({ label: s.stage, value: s.n, href: drill('stage', s.stage) }))} />
          </ReportSection>
          <ReportSection title="Time in stage" definition={D.time_in_stage}>
            <BreakdownTable caption="Time in stage" columns={[{ key: 'stage', label: 'Stage' }, { key: 'avg', label: 'Average', numeric: true }, { key: 'median', label: 'Median', numeric: true }, { key: 'exits', label: 'Exits', numeric: true }]}
              rows={pipe.timeInStage.map((s) => ({ key: s.stage, cells: { stage: s.stage, avg: days(s.avg_days), median: days(s.median_days), exits: s.exits } }))} />
          </ReportSection>
          <ReportSection title="Flow and speed" definition="Additions and exits in the period, and median durations between milestones.">
            <div className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-3">
              <Stat label="Added to pipelines" value={pipe.additions} href={drill('milestone', 'identified')} />
              <Stat label="Exits (hired, rejected, withdrawn)" value={pipe.exits} />
              <Stat label="Stalled now" value={pipe.stalled} href={drill('stalled')} help={D.stalled} />
              <Stat label="Identified to first contact" value={days(pipe.medianDaysToFirstContact)} help={D.time_to_first_contact} />
              <Stat label="Reply to recruiter screen" value={days(pipe.medianDaysReplyToScreen)} />
              <Stat label="Time to fill (median)" value={days(pipe.timeToFill?.median_days)} help={`${D.time_to_fill} ${pipe.timeToFill?.filled ?? 0} filled.`} />
            </div>
          </ReportSection>
          <ReportSection title="Open jobs without recent activity" definition="Open jobs with no recorded activity in the last 7 days.">
            {pipe.quietJobs.length === 0 ? <p className="py-3 text-center text-[13px] text-muted">Every open job had activity in the last week.</p> : (
              <ul className="divide-y divide-line">{pipe.quietJobs.map((j) => <li key={j.id} className="flex items-center justify-between gap-3 py-2 text-[13px]"><Link href={`/jobs/${j.id}`} className="font-semibold hover:underline">{j.title}</Link><span className="text-muted">{j.last_activity ? `Last activity ${ago(j.last_activity)}` : 'No activity yet'}</span></li>)}</ul>
            )}
          </ReportSection>
        </div>
      )}

      {tab === 'outreach' && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <ReportSection title="Outreach and replies" definition="Messages sent (Gmail sends and LinkedIn messages marked sent) and replies recorded per day.">
            <TrendChart data={out.trend.map((d) => ({ label: d.day.slice(5), Sent: d.sent, Replies: d.replies }))} series={['Sent', 'Replies']} height={240} />
          </ReportSection>
          <ReportSection title="Responses by outcome" definition="Responses recorded in the period. No-response and do-not-contact are recorded outcomes, not inferred.">
            <Bars caption="Responses by outcome" colour="var(--color-chart-2)" rows={[
              { label: 'Positive', value: out.responses.positive, href: drill('positive') }, { label: 'Neutral', value: out.responses.neutral }, { label: 'Later', value: out.responses.later },
              { label: 'Negative', value: out.responses.negative }, { label: 'No response', value: out.responses.noResponse, href: drill('no_response') }, { label: 'Do not contact', value: out.responses.dnc, href: drill('dnc') },
            ]}
              note={`Do-not-contact rate ${pct(out.dncRate)} · ${out.draftsCreated} drafts created · ${out.followUpsCompleted} follow-ups completed`} />
          </ReportSection>
          <ReportSection title="Response rate by channel" definition={D.response_rate} exportHref={exp('outreach-by-channel')}>
            <Bars caption="Response rate by channel" colour="var(--color-chart-3)" rows={out.byChannel.map((c) => { const v = c.sent ? Math.round((c.replied / c.sent) * 100) : 0; return { label: CHANNEL_LABEL[c.channel] ?? c.channel, value: v, display: `${v}%`, secondary: `${c.replied} of ${c.sent}` }; })} />
          </ReportSection>
          <ReportSection title="Positive replies by weekday" definition="When positive replies were recorded, in UTC weekdays.">
            <Bars caption="Positive replies by weekday" colour="var(--color-chart-2)" rows={WEEKDAYS.map((d, i) => ({ label: d, value: out.weekday.find((w) => w.dow === i + 1)?.positive ?? 0 }))} />
          </ReportSection>
          <ReportSection title="By template" definition="Messages sent from each template and the share that received a reply." exportHref={exp('by-template')}>
            <BreakdownTable caption="Outreach by template" columns={[{ key: 'name', label: 'Template' }, { key: 'sent', label: 'Sent', numeric: true }, { key: 'rate', label: 'Reply rate', numeric: true }, { key: 'pos', label: 'Positive', numeric: true }]}
              rows={out.byTemplate.map((t) => ({ key: t.template_id, cells: { name: t.name, sent: t.sent, rate: t.sent ? `${Math.round((t.replied / t.sent) * 100)}%` : 'n/a', pos: t.positive } }))} />
          </ReportSection>
          <ReportSection title="By job" definition="Opportunities first contacted in the period, and the share that replied." exportHref={exp('by-job')}>
            <BreakdownTable caption="Outreach by job" columns={[{ key: 'title', label: 'Job' }, { key: 'c', label: 'Contacted', numeric: true }, { key: 'rate', label: 'Reply rate', numeric: true }]}
              rows={out.byJob.map((j) => ({ key: j.job_id, href: `/jobs/${j.job_id}`, cells: { title: j.title, c: j.contacted, rate: j.contacted ? `${Math.round((j.replied / j.contacted) * 100)}%` : 'n/a' } }))} />
          </ReportSection>
          {canAll && (
            <ReportSection title="By recruiter" definition="Reply rate on opportunities each recruiter owns. Context, not a performance score." exportHref={exp('by-recruiter')}>
              <BreakdownTable caption="Outreach by recruiter" columns={[{ key: 'name', label: 'Recruiter' }, { key: 'c', label: 'Contacted', numeric: true }, { key: 'rate', label: 'Reply rate', numeric: true }]}
                rows={out.byRecruiter.map((r) => ({ key: r.user_id, href: drill('contacted') + `&recruiterId=${r.user_id}`, cells: { name: r.name, c: r.contacted, rate: r.contacted ? `${Math.round((r.replied / r.contacted) * 100)}%` : 'n/a' } }))} />
            </ReportSection>
          )}
          <p className="text-[12px] text-muted xl:col-span-2">Email open and click rates are not shown because Kestrel uses no tracking pixels or link tracking.</p>
        </div>
      )}

      {tab === 'funnel' && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <ReportSection title="Recruiting funnel" definition={D.conversion}>
            <Bars caption="Recruiting funnel" rows={pipe.funnel.map((f) => ({ label: MILESTONE_LABEL[f.milestone] ?? f.milestone, value: f.n, secondary: f.conversionFromPrevious !== null ? `${f.conversionFromPrevious}% of previous` : undefined, href: drill('milestone', f.milestone) }))} />
          </ReportSection>
          <ReportSection title="Rejection and withdrawal reasons" definition="Outcomes recorded on opportunities closed in the period, as entered by recruiters.">
            <BreakdownTable caption="Reasons" columns={[{ key: 'o', label: 'Outcome' }, { key: 'r', label: 'Reason' }, { key: 'n', label: 'Count', numeric: true }]}
              rows={pipe.reasons.map((r, i) => ({ key: `${i}`, cells: { o: <StatusBadge tone="neutral">{r.outcome}</StatusBadge>, r: r.reason, n: r.n } }))} />
          </ReportSection>
        </div>
      )}

      {tab === 'sources' && <SourcesSection sp={sp} filter={filter} exp={exp('sources')} drill={drill} />}
      {tab === 'recruiters' && canAll && <RecruitersSection filter={filter} exp={exp('recruiter-activity')} />}
      {tab === 'ai' && <AiSection filter={filter} />}
      {tab === 'integrations' && <IntegrationsSection tz={tz} />}
    </>
  );

  async function SourcesSection({ filter: f, exp: e, drill: d }: { sp: RawParams; filter: typeof filter; exp: string | null; drill: (m: string, a?: string) => string }) {
    const src = await reports.sourceReport(db, a, f);
    return (
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <ReportSection title="Candidates by source" definition="Distinct people added to a pipeline in the period, by source.">
          <Bars caption="Candidates by source" rows={src.map((s) => ({ label: s.source, value: s.candidates, href: d('source', s.source) }))} />
        </ReportSection>
        <ReportSection title="Source effectiveness" definition="What happened next for opportunities from each source. Median days is time from adding to the current stage." exportHref={e}>
          <BreakdownTable caption="Source effectiveness" columns={[{ key: 's', label: 'Source' }, { key: 'c', label: 'People', numeric: true }, { key: 'p', label: 'Positive', numeric: true }, { key: 'sc', label: 'Screens', numeric: true }, { key: 'sub', label: 'Submitted', numeric: true }, { key: 'i', label: 'Interviews', numeric: true }, { key: 'h', label: 'Hires', numeric: true }, { key: 'm', label: 'Median days', numeric: true }]}
            rows={src.map((s) => ({ key: s.source, href: d('source', s.source), cells: { s: s.source, c: s.candidates, p: s.positive, sc: s.screens, sub: s.submissions, i: s.interviews, h: s.hires, m: s.median_days ?? 'n/a' } }))} />
        </ReportSection>
      </div>
    );
  }

  async function RecruitersSection({ filter: f, exp: e }: { filter: typeof filter; exp: string | null }) {
    const r = await reports.recruiterActivityReport(db, a, f);
    return (
      <ReportSection title="Recruiter activity" definition="Counts of recorded work in the period. Activity volume depends on role, jobs and market: it is context for planning, not a performance score." exportHref={e}>
        <AlertBanner tone="info" title="Read with context">Raw activity counts are not a measure of anyone&rsquo;s performance. Use them to balance workload and spot blocked work.</AlertBanner>
        <div className="mt-3">
          <BreakdownTable caption="Recruiter activity" columns={[{ key: 'n', label: 'Recruiter' }, { key: 'a', label: 'People added', numeric: true }, { key: 'o', label: 'Outreach sent', numeric: true }, { key: 'f', label: 'Follow-ups', numeric: true }, { key: 'c', label: 'Calls reviewed', numeric: true }, { key: 's', label: 'Screens', numeric: true }, { key: 'm', label: 'Stage moves', numeric: true }, { key: 'od', label: 'Overdue now', numeric: true }]}
            rows={r.map((x) => ({ key: x.user_id, cells: { n: x.name, a: x.candidates_added, o: x.outreach_sent, f: x.follow_ups, c: x.calls_reviewed, s: x.screens, m: x.moves, od: x.overdue } }))} />
        </div>
      </ReportSection>
    );
  }

  async function AiSection({ filter: f }: { filter: typeof filter }) {
    const r = await reports.aiOpsReport(db, a, f);
    const challenged = r.reviews.filter((v) => v.verdict === 'challenged' || v.verdict === 'incorrect').reduce((n, v) => n + v.n, 0);
    const confirmed = r.reviews.find((v) => v.verdict === 'confirmed')?.n ?? 0;
    const KIND: Record<string, string> = { criteria_extraction: 'Criteria suggestions', cv_assessment: 'CV assessments', call_assessment: 'Call assessments', draft: 'Drafts', reply_classification: 'Reply classification' };
    return (
      <div className="grid gap-4 xl:grid-cols-2">
        <ReportSection title="AI requests" definition={D.ai_requests}>
          <BreakdownTable caption="AI requests by task" columns={[{ key: 'k', label: 'Task' }, { key: 'r', label: 'Requested', numeric: true }, { key: 's', label: 'Succeeded', numeric: true }, { key: 'f', label: 'Failed', numeric: true }, { key: 't', label: 'Avg time', numeric: true }, { key: 'h', label: 'Human-reviewed', numeric: true }]}
            rows={r.byKind.map((k) => ({ key: k.kind, cells: { k: KIND[k.kind] ?? k.kind, r: k.requested, s: k.succeeded, f: k.failed, t: k.avg_seconds !== null ? `${k.avg_seconds}s` : 'n/a', h: k.reviewed } }))} />
        </ReportSection>
        <ReportSection title="Human review of AI findings" definition={D.ai_challenged}>
          <div className="grid grid-cols-2 gap-3 text-[13px]">
            <Stat label="Findings confirmed" value={confirmed} />
            <Stat label="Findings challenged or marked incorrect" value={challenged} />
          </div>
          <p className="mt-3 text-[12px] text-muted">No AI accuracy figure is shown: there is no defined and validated accuracy measure.</p>
        </ReportSection>
        <ReportSection title="Model and token usage" definition="Requests and tokens by model, as reported by the provider.">
          <BreakdownTable caption="Model usage" columns={[{ key: 'm', label: 'Model' }, { key: 'p', label: 'Provider' }, { key: 'n', label: 'Requests', numeric: true }, { key: 't', label: 'Tokens', numeric: true }]}
            rows={r.byModel.map((m) => ({ key: `${m.provider}:${m.model}`, cells: { m: m.model, p: m.provider, n: m.n, t: m.tokens.toLocaleString('en-GB') } }))} />
        </ReportSection>
        <ReportSection title="Failures by reason" definition="Failed requests never block the CRM; they are recorded so an administrator can act.">
          <Bars caption="Failures by reason" colour="var(--color-chart-4)" rows={r.failures.map((x) => ({ label: x.error_code.replace(/_/g, ' '), value: x.n }))} />
        </ReportSection>
      </div>
    );
  }

  async function IntegrationsSection({ tz: z }: { tz: string }) {
    const h = await reports.integrationHealth(db, a);
    const workerAge = h.worker ? Math.round((Date.now() - new Date(h.worker.beat_at).getTime()) / 1000) : null;
    const LAST: Record<string, string> = { google: 'Gmail', krisp: 'Krisp', ai: 'AI provider', backup: 'Backup' };
    return (
      <div className="grid gap-4 xl:grid-cols-2">
        <ReportSection title="Connections" definition="Active connections by provider and state. Secrets are never shown.">
          <BreakdownTable caption="Connections" columns={[{ key: 'p', label: 'Provider' }, { key: 's', label: 'State' }, { key: 'n', label: 'Count', numeric: true }, { key: 'l', label: 'Last success' }]}
            rows={h.connections.map((c) => ({ key: `${c.provider}:${c.status}`, cells: { p: c.provider.replace('_', ' '), s: <StatusBadge tone={c.status === 'connected' ? 'ok' : 'warn'}>{c.status === 'connected' ? 'Connected' : 'Needs reconnection'}</StatusBadge>, n: c.n, l: c.last_success ? fmtDateTime(c.last_success, z) : 'Never' } }))} />
          <p className="mt-3 text-[13px] text-secondary">Last Krisp webhook: {h.krispLastWebhook ? `${fmtDateTime(h.krispLastWebhook, z)} (${ago(h.krispLastWebhook)})` : 'none received'}</p>
        </ReportSection>
        <ReportSection title="Provider events (30 days)" definition="Most recent success and failure recorded for each external service.">
          <BreakdownTable caption="Provider events" columns={[{ key: 'p', label: 'Service' }, { key: 'ok', label: 'Last success' }, { key: 'f', label: 'Last failure' }, { key: 'c', label: 'Reason' }]}
            rows={h.last.map((l) => ({ key: l.provider, cells: { p: LAST[l.provider] ?? l.provider, ok: l.ok_at ? fmtDateTime(l.ok_at, z) : 'None', f: l.fail_at ? fmtDateTime(l.fail_at, z) : 'None', c: l.last_code?.replace(/_/g, ' ') ?? '' } }))} />
        </ReportSection>
        <ReportSection title="Background work" definition="The worker processes documents, Krisp events, AI requests and retention. Readiness never depends on Google, Krisp or the AI provider.">
          <div className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
            <Stat label="Queued" value={h.queue.pending} />
            <Stat label="Running" value={h.queue.running} />
            <Stat label="Failed permanently" value={h.queue.dead} />
            <Stat label="Worker heartbeat" value={workerAge === null ? 'None yet' : workerAge < 120 ? `${workerAge}s ago` : `Stale (${ago(h.worker!.beat_at)})`} />
          </div>
        </ReportSection>
        <ReportSection title="Backups" definition="Last backup status reported by the home-lab backup job, when available.">
          {h.backup ? <p className="text-[13px]"><StatusBadge tone={h.backup.ok ? 'ok' : 'danger'}>{h.backup.ok ? 'Succeeded' : 'Failed'}</StatusBadge> <span className="ml-2 text-secondary">{fmtDateTime(h.backup.occurred_at, z)}{h.backup.detail ? ` · ${h.backup.detail}` : ''}</span></p>
            : <p className="text-[13px] text-muted">No backup status has been reported to Kestrel yet. Backups are run and monitored by Home Ops.</p>}
        </ReportSection>
      </div>
    );
  }
}

function Stat({ label, value, href, help }: { label: string; value: React.ReactNode; href?: string; help?: string }) {
  const body = <><p className="text-[12px] text-muted" title={help}>{label}</p><p className="mt-0.5 text-[20px] font-extrabold tabular text-ink">{value}</p></>;
  return href ? <a href={href} className="rounded-lg border border-line p-3 hover:border-brand-300 hover:bg-subtle" title="Show the records behind this figure">{body}</a> : <div className="rounded-lg border border-line p-3">{body}</div>;
}
