import Link from 'next/link';
import { notFound } from 'next/navigation';
import { jobs, pipeline, identity, privacy, records, krisp, reports, ai, jobViews, can, NotFoundError } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { Breadcrumbs, StatusBadge, Panel, ButtonLink, EmptyState, cx } from '@/components/ui/primitives';
import { Icon } from '@/components/ui/icon';
import { BarLinks } from '@/components/jobs/bar-links';
import { JOB_STATE, CHANNEL_LABEL, contact, fmtDate, fmtDateTime, ago } from '@/lib/format';
import { JobForm, type JobFormValues } from '@/components/jobs/job-form';
import { StateMenu } from './state-menu';
import { CriteriaPanel, type CriterionView, type ProposalAnalysis } from './criteria-panel';
import { JobInsights } from './insights';
import { PipelineBoard } from './pipeline-board';

const TABS = [
  ['overview', 'Overview'], ['pipeline', 'Pipeline'], ['people', 'People'], ['outreach', 'Outreach'], ['calls', 'Calls'], ['metrics', 'Metrics'], ['activity', 'Activity'], ['settings', 'Settings'],
] as const;
type Tab = (typeof TABS)[number][0];

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try { const ctx = await requireCtx(); const { db } = await boot(); const j = await jobs.getJob(db, ctx.actor, id); return { title: j.title }; } catch { return { title: 'Job' }; }
}

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireCtx();
  const { db } = await boot();
  const { id } = await params;
  const sp = await searchParams;
  const tab: Tab = (TABS.some(([k]) => k === sp.tab) ? sp.tab : 'overview') as Tab;
  let job: Awaited<ReturnType<typeof jobs.getJob>>;
  try { job = await jobs.getJob(db, ctx.actor, id); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
  await records.touchRecent(db, ctx.actor, 'job', id, job.title);
  const tz = ctx.user.timezone;
  const canWrite = can(ctx.actor, 'job.write');
  const st = JOB_STATE[job.state] ?? { label: job.state, tone: 'neutral' as const };

  return (
    <>
      <div className="mb-3"><Breadcrumbs items={[{ label: 'Jobs', href: '/jobs' }, { label: job.title }]} /></div>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-surface p-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-selected text-action"><Icon name="jobs" size={20} /></span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[20px] font-extrabold tracking-[-0.02em] text-ink md:text-[22px]">{job.title}</h1>
              <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
            </div>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted">
              {[job.companyName, job.location, job.workArrangement && job.workArrangement[0]!.toUpperCase() + job.workArrangement.slice(1), job.employmentType?.replace('_', ' ')].filter(Boolean).map((x) => <span key={x as string}>{x}</span>)}
              <span>Owner: {job.ownerName ?? 'Unassigned'}</span>
              {(job.hiringManagerUserName || job.hiringManagerName) && <span>Hiring manager: {job.hiringManagerUserName ?? job.hiringManagerName}</span>}
              {job.targetFillDate && <span>Target fill {fmtDate(job.targetFillDate, tz)}</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWrite && <StateMenu jobId={job.id} state={job.state} />}
          {can(ctx.actor, 'candidate.write') && <ButtonLink href={`/people/new?jobId=${job.id}`} variant="primary" icon="user-plus">Add person</ButtonLink>}
        </div>
      </header>

      <nav aria-label="Job sections" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.filter(([k]) => k !== 'settings' || canWrite).map(([k, label]) => (
          <Link key={k} href={`/jobs/${job.id}?tab=${k}`} aria-current={tab === k ? 'page' : undefined}
            className={cx('-mb-px shrink-0 border-b-2 px-3 py-2.5 text-[13.5px] font-semibold', tab === k ? 'border-action text-action' : 'border-transparent text-muted hover:text-ink')}>{label}</Link>
        ))}
      </nav>

      {tab === 'overview' && <Overview job={job} ctxCan={{ criteria: can(ctx.actor, 'criteria.write'), ai: can(ctx.actor, 'ai.run') }} />}
      {tab === 'pipeline' && <PipelineTab jobId={job.id} />}
      {tab === 'people' && <PeopleTab jobId={job.id} />}
      {tab === 'outreach' && <OutreachTab jobId={job.id} />}
      {tab === 'calls' && <CallsTab jobId={job.id} />}
      {tab === 'metrics' && <MetricsTab jobId={job.id} />}
      {tab === 'activity' && <ActivityTab jobId={job.id} />}
      {tab === 'settings' && canWrite && <SettingsTab job={job} />}
    </>
  );

  // ---------------------------------------------------------------- tabs (closures over ctx/db/tz)
  async function Overview({ job, ctxCan }: { job: Awaited<ReturnType<typeof jobs.getJob>>; ctxCan: { criteria: boolean; ai: boolean } }) {
    const extractions = await ai.latestAnalyses(db, ctx.actor, { jobId: job.id, kind: 'criteria_extraction' });
    let analysis: ProposalAnalysis | null = null;
    if (extractions[0]) {
      const a = await ai.getAnalysis(db, ctx.actor, extractions[0].id);
      const o = (a.output ?? {}) as { ambiguities?: string[]; conflicts?: string[]; questions_for_recruiter?: string[]; excluded_preferences?: string[] };
      analysis = { id: a.id, status: a.status, createdAt: a.createdAt.toISOString(), errorText: a.errorText, model: a.model, ambiguities: o.ambiguities ?? [], conflicts: o.conflicts ?? [], questions: o.questions_for_recruiter ?? [], excluded: o.excluded_preferences ?? [] };
    }
    const avail = ai.aiAvailability();
    const crit: CriterionView[] = job.criteria.filter((c) => c.status !== 'rejected').map((c) => ({
      id: c.id, key: c.key, name: c.name, description: c.description, requirement: c.requirement as 'required' | 'preferred', weight: c.weight, evidenceGuidance: c.evidenceGuidance,
      active: c.active, status: c.status as 'proposed' | 'confirmed', origin: c.origin, updatedAt: c.updatedAt.toISOString(),
    }));
    const Source = ({ title, provenance, body, icon }: { title: string; provenance: string; body: string | null; icon: 'document' | 'note' | 'user-check' | 'trend-up' }) => (
      <Panel title={<span className="flex items-center gap-2"><Icon name={icon} size={16} className="text-muted" />{title}</span>} subtitle={provenance}>
        {body ? <div className="max-h-80 overflow-y-auto whitespace-pre-wrap px-4 py-3 text-[13.5px] leading-relaxed text-ink">{body}</div> : <p className="px-4 py-4 text-[13px] text-muted">Not recorded yet. Add it in Settings.</p>}
      </Panel>
    );
    return (
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <CriteriaPanel jobId={job.id} criteria={crit} analysis={analysis} canEdit={ctxCan.criteria} canRunAi={ctxCan.ai && ctxCan.criteria} aiAvailable={avail.available} aiReason={avail.reason}
            hasSources={!!(job.description || job.recruiterNotes || job.hiringManagerNotes)} />
          <JobInsights db={db} actor={ctx.actor} job={job} />
          {job.disqualifiers && (
            <Panel title="Disqualifying constraints" subtitle="Recruiter-authored. Must be lawful and job-relevant.">
              <p className="whitespace-pre-wrap px-4 py-3 text-[13.5px]">{job.disqualifiers}</p>
            </Panel>
          )}
          {(job.compensationNotes || !job.compensationRestricted) && (
            <Panel title="Compensation notes" subtitle={job.compensationRestricted ? 'Restricted to recruiters and administrators' : 'Visible to everyone in the workspace'}>
              <p className="whitespace-pre-wrap px-4 py-3 text-[13.5px]">{job.compensationNotes ?? 'Not recorded.'}</p>
            </Panel>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Source title="Original job description" provenance="Source 3 in assessment precedence: general wording" body={job.description} icon="document" />
          <Source title="Recruiter briefing notes" provenance="Source 2: explicit recruiter notes refine the description" body={job.recruiterNotes} icon="note" />
          <Source title="Hiring-manager notes" provenance="Source 2: explicit hiring-manager notes" body={job.hiringManagerNotes} icon="user-check" />
          <Source title="Sell points" provenance="Used to ground outreach drafts" body={job.sellPoints} icon="trend-up" />
          {job.tags.length > 0 && <Panel title="Tags"><div className="flex flex-wrap gap-1.5 px-4 py-3">{job.tags.map((t) => <span key={t} className="rounded-md border border-brand-200 bg-brand-50 px-1.5 py-px text-[11.5px] font-semibold text-brand-700 dark:border-brand-800 dark:bg-transparent dark:text-brand-300">{t}</span>)}</div></Panel>}
        </div>
      </div>
    );
  }

  async function PipelineTab({ jobId }: { jobId: string }) {
    const board = await pipeline.jobBoard(db, ctx.actor, jobId);
    const users = await identity.listAssignableUsers(db, ctx.actor);
    return (
      <PipelineBoard jobId={jobId} canMove={can(ctx.actor, 'pipeline.move')} users={users.map((u) => ({ id: u.id, name: u.name }))}
        stages={board.stages.map((s) => ({ id: s.id, key: s.key, name: s.name, kind: s.kind }))}
        cards={board.cards.map((c) => ({
          id: c.id, candidateId: c.candidate_id, stageId: c.stage_id, name: c.full_name, title: c.current_title, employer: c.current_employer, tags: c.tags ?? [],
          contactStatus: c.contact_status, priority: c.priority, nextAction: c.next_action, nextActionDue: c.next_action_due ? String(c.next_action_due) : null,
          lastActivityAt: String(c.last_activity_at), stageEnteredAt: String(c.stage_entered_at), coverage: c.coverage, review: c.review, version: c.version, ownerName: c.owner_name,
        }))} />
    );
  }

  async function PeopleTab({ jobId }: { jobId: string }) {
    const board = await pipeline.jobBoard(db, ctx.actor, jobId);
    const stageName = new Map(board.stages.map((s) => [s.id, s.name]));
    return (
      <Panel title="People on this job" subtitle={`${board.cards.length} opportunities. Each row is this person's opportunity for this job; their profile is shared across jobs.`}
        actions={<Link href={`/people?jobId=${jobId}`} className="text-[13px] font-semibold text-link">Open in People</Link>}>
        {board.cards.length === 0 ? <EmptyState compact title="Nobody on this job yet" body="Add people from their profile or the People list, or import a CSV straight into this job." action={can(ctx.actor, 'candidate.import') && <ButtonLink size="sm" href={`/people/import?jobId=${jobId}`} icon="upload">Import CSV</ButtonLink>} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-[13px]">
              <caption className="sr-only">People on this job</caption>
              <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="px-4 py-2.5">Person</th><th className="px-3 py-2.5">Stage</th><th className="px-3 py-2.5">Contact status</th><th className="px-3 py-2.5 text-right">Evidence coverage</th><th className="px-3 py-2.5">Owner</th><th className="px-4 py-2.5">Last activity</th></tr></thead>
              <tbody className="divide-y divide-line">
                {board.cards.map((c) => (
                  <tr key={c.id} className="h-[52px] hover:bg-subtle">
                    <td className="px-4 py-2"><Link className="font-semibold hover:underline" href={`/people/${c.candidate_id}?opp=${c.id}`}>{c.full_name}</Link><div className="text-[12px] text-muted">{[c.current_title, c.current_employer].filter(Boolean).join(' at ')}</div></td>
                    <td className="px-3 py-2">{stageName.get(c.stage_id)}</td>
                    <td className="px-3 py-2"><StatusBadge tone={contact(c.contact_status).tone}>{contact(c.contact_status).label}</StatusBadge></td>
                    <td className="px-3 py-2 text-right tabular">{c.coverage === null ? <span className="text-faint">Not assessed</span> : `${c.coverage}%`}</td>
                    <td className="px-3 py-2 text-secondary">{c.owner_name ?? '-'}</td>
                    <td className="px-4 py-2 text-secondary">{ago(String(c.last_activity_at))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    );
  }

  async function OutreachTab({ jobId }: { jobId: string }) {
    const { drafts, messages } = await jobViews.jobOutreach(db, ctx.actor, jobId);
    return (
      <div className="grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Panel title="Open drafts" subtitle="Created but not yet sent or marked sent">
          {drafts.length === 0 ? <EmptyState compact title="No open drafts" body="Create a message from a candidate's opportunity on this job." /> : (
            <ul className="divide-y divide-line">{drafts.map((d) => (
              <li key={d.id}><Link href={`/outreach?draft=${d.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-subtle">
                <Icon name={d.channel.startsWith('linkedin') ? 'link' : 'mail'} className="text-muted" />
                <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{d.full_name}</span><span className="block text-[12px] text-muted">{CHANNEL_LABEL[d.channel] ?? d.channel}{d.generated_by === 'ai' ? ' · AI-assisted' : ''}</span></span>
                <span className="text-[12px] text-muted">{ago(d.updated_at)}</span>
              </Link></li>))}</ul>
          )}
        </Panel>
        <Panel title="Sent and recorded" subtitle="Gmail sends and LinkedIn messages marked sent. No open or click tracking.">
          {messages.length === 0 ? <EmptyState compact title="Nothing sent yet" body="Messages appear here after a Gmail send or after you mark a LinkedIn message sent." /> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-[13px]">
              <caption className="sr-only">Sent outreach</caption>
              <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="px-4 py-2.5">Person</th><th className="px-3 py-2.5">Channel</th><th className="px-3 py-2.5">Result</th><th className="px-4 py-2.5">Sent</th></tr></thead>
              <tbody className="divide-y divide-line">{messages.map((m) => (
                <tr key={m.id} className="hover:bg-subtle">
                  <td className="px-4 py-2"><Link className="font-semibold hover:underline" href={`/people/${m.candidate_id}?tab=outreach`}>{m.full_name}</Link></td>
                  <td className="px-3 py-2 text-secondary">{CHANNEL_LABEL[m.channel] ?? m.channel}</td>
                  <td className="px-3 py-2">{m.status === 'uncertain' ? <StatusBadge tone="warn">Send uncertain</StatusBadge> : m.status === 'failed' ? <StatusBadge tone="danger">Not sent</StatusBadge> : m.replied ? <StatusBadge tone="ok">Replied</StatusBadge> : <StatusBadge tone="info">Sent</StatusBadge>}</td>
                  <td className="px-4 py-2 text-secondary">{fmtDateTime(m.sent_at ?? m.created_at, tz)}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </Panel>
      </div>
    );
  }

  async function CallsTab({ jobId }: { jobId: string }) {
    const calls = (await krisp.listMeetings(db, ctx.actor, { status: 'all' })).filter((m) => m.job_id === jobId);
    return (
      <Panel title="Calls for this job" subtitle="Krisp meetings linked to this job">
        {calls.length === 0 ? <EmptyState compact illustration="empty-calls" title="No calls linked" body="Calls appear here once a Krisp meeting is linked to a candidate and this job." action={<ButtonLink size="sm" href="/calls">Open calls</ButtonLink>} /> : (
          <ul className="divide-y divide-line">{calls.map((c) => (
            <li key={c.id}><Link href={`/calls?meeting=${c.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5 hover:bg-subtle">
              <Icon name="transcript" className="text-muted" />
              <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{c.title ?? 'Untitled call'}</span><span className="block text-[12px] text-muted">{c.candidate_name ?? 'Not linked'} · {fmtDateTime(c.started_at, tz)}{c.duration_seconds ? ` · ${Math.round(c.duration_seconds / 60)} min` : ''}</span></span>
              {!c.speakers_assigned ? <StatusBadge tone="neutral">Speakers not assigned</StatusBadge> : c.review_status === 'complete' ? <StatusBadge tone="ok">Review complete</StatusBadge> : c.analysis_status === 'complete' ? <StatusBadge tone="ai">Human review needed</StatusBadge> : <StatusBadge tone="info">Ready to analyse</StatusBadge>}
            </Link></li>))}</ul>
        )}
      </Panel>
    );
  }

  async function MetricsTab({ jobId }: { jobId: string }) {
    const from = new Date(Date.now() - 90 * 86_400_000);
    const [pipe, out] = await Promise.all([reports.pipelineReport(db, ctx.actor, { jobId, from }), reports.outreachReport(db, ctx.actor, { jobId, from })]);
    const drill = (metric: string, arg?: string) => `/reports/drill?metric=${metric}&jobId=${jobId}&from=${from.toISOString().slice(0, 10)}${arg ? `&arg=${encodeURIComponent(arg)}` : ''}`;
    const MILE: Record<string, string> = { identified: 'Identified', contacted: 'Contacted', replied: 'Replied', screen: 'Recruiter screen', submitted: 'Submitted', interview: 'Interview', offer: 'Offer', hired: 'Hired' };
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Candidates by stage" subtitle="Current position of every opportunity. Select a stage to see the people." bodyClass="p-4">
          <BarLinks rows={pipe.byStage.map((s) => ({ label: s.stage, value: s.n, href: drill('stage', s.stage) }))} />
        </Panel>
        <Panel title="Funnel, last 90 days" subtitle="Opportunities reaching each milestone, with conversion from the previous step" bodyClass="p-4">
          <BarLinks colour="var(--color-chart-2)" rows={pipe.funnel.map((f) => ({ label: MILE[f.milestone] ?? f.milestone, value: f.n, secondary: f.conversionFromPrevious === null ? undefined : `${f.conversionFromPrevious}%`, href: drill('milestone', f.milestone) }))}
            note="Percentages show conversion from the step above." />
        </Panel>
        <Panel title="Time in stage" subtitle="Days spent in a stage, for stage exits in the last 90 days" bodyClass="p-4">
          {pipe.timeInStage.length === 0 ? <p className="py-4 text-center text-[13px] text-muted">No stage exits yet.</p> : (
            <table className="w-full text-[13px]"><caption className="sr-only">Time in stage</caption>
              <thead><tr className="text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="py-1.5">Stage</th><th className="py-1.5 text-right">Average days</th><th className="py-1.5 text-right">Median days</th><th className="py-1.5 text-right">Exits</th></tr></thead>
              <tbody className="divide-y divide-line">{pipe.timeInStage.map((t) => <tr key={t.stage}><td className="py-1.5">{t.stage}</td><td className="py-1.5 text-right tabular">{t.avg_days}</td><td className="py-1.5 text-right tabular">{t.median_days}</td><td className="py-1.5 text-right tabular">{t.exits}</td></tr>)}</tbody>
            </table>
          )}
        </Panel>
        <Panel title="Outreach, last 90 days" subtitle="Real recorded events only. There are no email open or click metrics." bodyClass="p-4">
          <dl className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-3">
            {([['People contacted', out.peopleContacted, 'contacted'], ['Gmail sent', out.gmailSent, 'gmail_sent'], ['LinkedIn marked sent', out.linkedinSent, 'linkedin_sent'], ['Response rate', out.responseRate === null ? '-' : `${out.responseRate}%`, 'replied'], ['Positive rate', out.positiveRate === null ? '-' : `${out.positiveRate}%`, 'positive'], ['Stalled now', pipe.stalled, 'stalled']] as const).map(([label, value, metric]) => (
              <div key={label} className="rounded-lg border border-line p-3"><dt className="text-[12px] text-muted">{label}</dt><dd className="mt-1 text-xl font-extrabold tabular"><Link href={drill(metric)} className="hover:underline">{value}</Link></dd></div>
            ))}
          </dl>
          <p className="mt-3 text-[12px] text-muted">Median days to first contact: {pipe.medianDaysToFirstContact ?? 'not enough data'}. Median days from reply to screen: {pipe.medianDaysReplyToScreen ?? 'not enough data'}.</p>
        </Panel>
      </div>
    );
  }

  async function ActivityTab({ jobId }: { jobId: string }) {
    const items = await records.timeline(db, ctx.actor, { jobId, limit: 100 });
    return (
      <Panel title="Activity" subtitle="Immutable timeline of business events on this job">
        {items.length === 0 ? <EmptyState compact title="No activity yet" body="Every change to the job and its pipeline is recorded here." /> : (
          <ol className="relative px-4 py-3">
            {items.map((a) => (
              <li key={a.id} className="relative flex gap-3 pb-4 pl-5 before:absolute before:left-[5px] before:top-2 before:h-full before:w-px before:bg-line last:pb-0 last:before:hidden">
                <span aria-hidden className={cx('absolute left-0 top-1.5 size-[11px] rounded-full border-2 border-surface', a.type.startsWith('ai') ? 'bg-ai' : a.type.startsWith('stage') ? 'bg-action' : a.type.includes('response') ? 'bg-ok' : 'bg-faint')} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-ink">{a.candidateId ? <Link href={`/people/${a.candidateId}`} className="hover:underline">{a.summary}</Link> : a.summary}</p>
                  <p className="text-[12px] text-muted">{a.actorKind === 'user' ? a.actorName ?? 'Someone' : a.actorKind === 'webhook' ? 'Krisp' : a.actorKind === 'mcp' ? `${a.actorName ?? 'User'} via ChatGPT` : 'System'} · <time dateTime={new Date(a.occurredAt).toISOString()}>{fmtDateTime(a.occurredAt, tz)}</time></p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    );
  }

  async function SettingsTab({ job }: { job: Awaited<ReturnType<typeof jobs.getJob>> }) {
    const users = await identity.listAssignableUsers(db, ctx.actor);
    const policies = await privacy.listRetentionPolicies(db, ctx.actor);
    const initial: JobFormValues = {
      title: job.title, reference: job.reference ?? '', companyName: job.companyName ?? '', location: job.location ?? '', workArrangement: job.workArrangement ?? '',
      employmentType: job.employmentType ?? '', compensationNotes: job.compensationNotes ?? '', compensationRestricted: job.compensationRestricted, ownerId: job.ownerId ?? '',
      hiringManagerId: job.hiringManagerId ?? '', hiringManagerName: job.hiringManagerName ?? '', targetFillDate: job.targetFillDate ?? '', description: job.description ?? '',
      recruiterNotes: job.recruiterNotes ?? '', hiringManagerNotes: job.hiringManagerNotes ?? '', sellPoints: job.sellPoints ?? '', disqualifiers: job.disqualifiers ?? '',
      tags: job.tags.join(', '), retentionPolicyId: job.retentionPolicyId ?? '',
    };
    return (
      <div className="mx-auto max-w-3xl">
        <Panel title="Job details" subtitle={`Version ${job.version}. If someone else saves first you will be asked to reload, so no edit is lost silently.`} bodyClass="p-4 md:p-5">
          <JobForm mode="edit" jobId={job.id} version={job.version} initial={initial} users={users.map((u) => ({ id: u.id, name: u.name, role: u.role }))}
            policies={policies.map((p) => ({ id: p.id, name: p.isExample ? `${p.name} (example)` : p.name }))} canSeeComp={can(ctx.actor, 'compensation.read')} />
        </Panel>
        <p className="mt-3 text-[12px] text-muted">Created {fmtDateTime(job.createdAt, tz)}{job.openedAt ? ` · opened ${fmtDate(job.openedAt, tz)}` : ''}{job.closedAt ? ` · closed ${fmtDate(job.closedAt, tz)}` : ''}. Pipeline stages are defined per workspace in Settings.</p>
      </div>
    );
  }
}

