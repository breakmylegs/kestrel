import Link from 'next/link';
import { todaySvc, can } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { PageHeader, Panel, MetricCard, StatusBadge, ButtonLink, EmptyState, cx } from '@/components/ui/primitives';
import { Icon } from '@/components/ui/icon';
import { contact, dueLabel, fmtDate, ago, CHANNEL_LABEL } from '@/lib/format';
import { TaskCheck } from './task-check';
import { TrendChart } from '@/components/charts/trend';

export const metadata = { title: 'Today' };

function greeting(tz: string) {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', hour12: false }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const ctx = await requireCtx();
  const { db } = await boot();
  const sp = await searchParams;
  const t = await todaySvc.today(db, ctx.actor, { scope: sp.scope === 'team' ? 'team' : 'mine' });
  const tz = ctx.user.timezone;
  const first = ctx.user.name.split(/\s+/)[0];
  const replies7 = t.week.slice(-7).reduce((n, d) => n + d.replies, 0);
  const sent7 = t.week.slice(-7).reduce((n, d) => n + d.sent, 0);
  const positive7 = t.week.slice(-7).reduce((n, d) => n + d.positive, 0);
  const unmatched = t.calls.filter((c) => c.match_status !== 'linked');
  const toReview = t.calls.filter((c) => c.match_status === 'linked');
  const canWrite = can(ctx.actor, 'candidate.write');
  const maxPulse = Math.max(1, ...t.pulse.map((p) => p.n));
  const pulseTone = ['bg-chart-1', 'bg-chart-2', 'bg-chart-3', 'bg-chart-4', 'bg-chart-2'];

  return (
    <>
      <PageHeader
        title={`${greeting(tz)}, ${first}`}
        subtitle={`${fmtDate(new Date(), tz, { weekday: 'long', day: 'numeric', month: 'long' })} · ${t.overdue.length ? `${t.overdue.length} overdue, ` : ''}${t.dueToday.length} due today or tomorrow`}
        actions={canWrite && <>
          <ButtonLink href="/people/import" icon="upload">Import candidates</ButtonLink>
          <ButtonLink href="/people/new" variant="primary" icon="user-plus">Add person</ButtonLink>
        </>}
      />

      {t.uncertain.length > 0 && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-warn/30 bg-warn-bg px-4 py-3">
          <Icon name="alert" className="text-warn" />
          <p className="flex-1 text-[13.5px] text-ink"><strong>{t.uncertain.length} email {t.uncertain.length === 1 ? 'send has' : 'sends have'} an uncertain result.</strong> Gmail may have accepted {t.uncertain.length === 1 ? 'it' : 'them'}. Check your Sent mail, then record what happened.</p>
          <ButtonLink size="sm" href={`/people/${t.uncertain[0]!.candidate_id}?tab=outreach`}>Resolve</ButtonLink>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MetricCard label="Follow-ups due" value={t.tasks.length} hint={t.overdue.length ? `${t.overdue.length} overdue` : 'None overdue'} hintTone={t.overdue.length ? 'danger' : 'muted'} icon="clock" href="#queue" />
        <MetricCard label="Waiting for first contact" value={t.waiting.length} hint={t.waiting.length >= 25 ? 'Showing the oldest 25' : 'Across your open jobs'} icon="user-plus" href="/people?status=not_contacted" />
        <MetricCard label="Positive replies to action" value={t.positive.length} hint={`${positive7} positive in 7 days`} hintTone={t.positive.length ? 'ok' : 'muted'} icon="reply" href="#positive" definition="Positive replies whose opportunity has not yet reached a recruiter screen." />
        <MetricCard label="Calls to review" value={t.calls.length} hint={`${unmatched.length} not linked to a candidate`} icon="transcript" href="/calls" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel id="queue" title="Your priority queue" subtitle="Overdue first, then due today and tomorrow. Ordered by due time, not by a hidden score."
            actions={can(ctx.actor, 'report.read_all') && (
              <div className="flex rounded-lg border border-line bg-subtle p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Queue scope">
                <Link href="/today" aria-pressed={t.scope === 'mine'} className={cx('rounded-md px-2.5 py-1', t.scope === 'mine' ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>Mine</Link>
                <Link href="/today?scope=team" aria-pressed={t.scope === 'team'} className={cx('rounded-md px-2.5 py-1', t.scope === 'team' ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>Team</Link>
              </div>
            )}>
            {t.tasks.length === 0 ? (
              <EmptyState compact title="Nothing due" body="No tasks are due today or overdue. Start an outreach plan from a candidate to fill this queue with dated steps." />
            ) : (
              <ul className="divide-y divide-line">
                {t.tasks.slice(0, 12).map((task) => {
                  const due = dueLabel(task.due_at, tz);
                  return (
                    <li key={task.id} className="flex items-center gap-3 px-4 py-2.5">
                      <TaskCheck id={task.id} title={task.title} disabled={!can(ctx.actor, 'task.write')} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-semibold text-ink">
                          {task.candidate_id ? <Link className="hover:underline" href={`/people/${task.candidate_id}`}>{task.title}{task.candidate_name ? ` · ${task.candidate_name}` : ''}</Link> : task.title}
                        </p>
                        <p className="truncate text-[12px] text-muted">{[task.job_title, task.source === 'outreach_plan' ? 'Outreach plan step' : task.source === 'krisp_action_item' ? 'From a Krisp action item' : null].filter(Boolean).join(' · ') || 'Task'}</p>
                      </div>
                      <span className="hidden w-36 truncate text-[12.5px] text-secondary sm:block">{task.company}</span>
                      <span className={cx('w-20 text-right text-[12.5px] font-semibold', due.tone === 'danger' ? 'text-danger' : due.tone === 'ink' ? 'text-ink' : 'text-muted')}>{due.text}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {t.tasks.length > 12 && <div className="border-t border-line px-4 py-2.5 text-right text-[13px]"><Link className="font-semibold text-link" href="/outreach?tab=tasks">View all {t.tasks.length} tasks</Link></div>}
          </Panel>

          <div className="grid gap-4 xl:grid-cols-2">
            <OppList id="positive" title="Positive replies needing action" subtitle="Replied positively, not yet screened" items={t.positive} tz={tz} empty="No positive replies are waiting. Recorded replies appear here until a screen is booked." />
            <OppList title="Waiting for first contact" subtitle="Oldest first" items={t.waiting.slice(0, 8)} tz={tz} empty="Everyone on your open jobs has been contacted." />
            <OppList title="Contacted, awaiting response" subtitle="Record replies as they arrive" items={t.awaiting.slice(0, 8)} tz={tz} empty="No outreach is waiting for a reply." />
            <OppList title={`Stalled for ${t.stalledDays}+ days`} subtitle="No activity beyond the workspace threshold" items={t.stalled.slice(0, 8)} tz={tz} empty="Nothing has stalled. Every open opportunity had activity recently." warn />
          </div>

          <Panel title="Active job health" subtitle="Pipeline movement and next-action coverage" actions={<Link href="/jobs" className="text-[13px] font-semibold text-link">View jobs</Link>}>
            {t.jobs.length === 0 ? <EmptyState compact title="No open jobs" body="Create a job to start building a pipeline." action={canWrite && <ButtonLink href="/jobs/new" variant="primary" icon="plus" size="sm">Create job</ButtonLink>} /> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-[13px]">
                  <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted">
                    <th className="px-4 py-2">Job</th><th className="px-2 py-2">Owner</th><th className="px-2 py-2 text-right">Active</th><th className="px-2 py-2 text-right">Reply rate</th><th className="px-4 py-2">Next action</th>
                  </tr></thead>
                  <tbody className="divide-y divide-line">
                    {t.jobs.map((j) => (
                      <tr key={j.id} className="hover:bg-subtle">
                        <td className="px-4 py-2.5"><Link href={`/jobs/${j.id}`} className="font-semibold text-ink hover:underline">{j.title}</Link><div className="text-[12px] text-muted">{j.company ?? 'No company'}</div></td>
                        <td className="px-2 py-2.5 text-secondary">{j.owner_name ?? '-'}</td>
                        <td className="px-2 py-2.5 text-right tabular">{j.active}</td>
                        <td className="px-2 py-2.5 text-right tabular">{j.contacted ? `${Math.round((j.replied / j.contacted) * 100)}%` : '-'}</td>
                        <td className="px-4 py-2.5">{j.stalled ? <StatusBadge tone="warn">{j.stalled} stalled</StatusBadge> : j.no_next_action ? <StatusBadge tone="neutral">{j.no_next_action} without next step</StatusBadge> : <StatusBadge tone="ok">On track</StatusBadge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Pipeline pulse" subtitle="Active opportunities on open jobs">
            {t.pulse.length === 0 ? <EmptyState compact title="No active opportunities" body="Add people to a job to see stage counts." /> : (
              <ul className="space-y-2.5 px-4 py-3">
                {t.pulse.map((p, i) => (
                  <li key={p.stage} className="grid grid-cols-[1fr_auto_88px] items-center gap-3 text-[13px]">
                    <span className="truncate text-secondary">{p.stage}</span><span className="font-bold tabular">{p.n}</span>
                    <span className="h-2 rounded-full bg-subtle"><span className={cx('block h-2 rounded-full', pulseTone[i % pulseTone.length])} style={{ width: `${Math.max(6, (p.n / maxPulse) * 100)}%` }} /></span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel id="calls" title="Calls" subtitle="Unmatched or waiting for review" actions={<Link href="/calls" className="text-[13px] font-semibold text-link">Open calls</Link>}>
            {t.calls.length === 0 ? <EmptyState compact title="No calls waiting" body="Krisp transcripts appear here when they arrive. Unmatched calls need linking to a candidate." /> : (
              <ul className="divide-y divide-line">
                {[...unmatched, ...toReview].slice(0, 6).map((c) => (
                  <li key={c.id}><Link href={`/calls?meeting=${c.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-subtle">
                    <Icon name="transcript" className="text-muted" />
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{c.title ?? 'Untitled call'}</span><span className="block text-[12px] text-muted">{c.candidate_name ?? 'Not linked'} · {fmtDate(c.started_at, tz, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></span>
                    {c.match_status !== 'linked' ? <StatusBadge tone="warn">Link</StatusBadge> : !c.speakers_assigned ? <StatusBadge tone="neutral">Speakers</StatusBadge> : c.analysis_status === 'complete' ? <StatusBadge tone="ai">Review</StatusBadge> : <StatusBadge tone="info">Analyse</StatusBadge>}
                  </Link></li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel id="reviews" title="Human review needed" subtitle="AI assessments waiting for your evidence review">
            {t.reviews.length === 0 ? <EmptyState compact title="Nothing to review" body="Completed AI assessments appear here until a person records their own conclusion." /> : (
              <ul className="divide-y divide-line">
                {t.reviews.map((r) => (
                  <li key={r.id}><Link href={r.meeting_id ? `/calls?meeting=${r.meeting_id}` : `/people/${r.candidate_id}?opp=${r.candidate_job_id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-subtle">
                    <Icon name="sparkles" className="text-ai" />
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{r.full_name ?? 'Candidate'}</span><span className="block text-[12px] text-muted">{r.kind === 'cv_assessment' ? 'CV evidence review' : 'Call evidence review'} · {ago(r.created_at)}</span></span>
                    <Icon name="chevron-right" size={16} className="text-faint" />
                  </Link></li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Drafts awaiting approval" actions={<Link href="/outreach" className="text-[13px] font-semibold text-link">Outreach</Link>}>
            {t.drafts.length === 0 ? <EmptyState compact title="No open drafts" body="Drafts you create but have not sent or marked sent stay here." /> : (
              <ul className="divide-y divide-line">
                {t.drafts.slice(0, 6).map((d) => (
                  <li key={d.id}><Link href={`/outreach?draft=${d.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-subtle">
                    <Icon name={d.channel.startsWith('linkedin') ? 'link' : 'mail'} className="text-muted" />
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{d.full_name}</span><span className="block text-[12px] text-muted">{CHANNEL_LABEL[d.channel] ?? d.channel}{d.job_title ? ` · ${d.job_title}` : ''}</span></span>
                  </Link></li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Integration health" subtitle="External services and data flow" actions={can(ctx.actor, 'integration.own') && <Link href="/settings/integrations" className="text-[13px] font-semibold text-link">Manage</Link>}>
            <ul className="divide-y divide-line">
              {t.integrations.map((i) => (
                <li key={i.key} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="grid size-9 place-items-center rounded-lg border border-line bg-subtle text-secondary"><Icon name={i.key === 'gmail' ? 'mail' : i.key === 'krisp' ? 'microphone' : i.key === 'ai' ? 'sparkles' : 'shield'} size={18} /></span>
                  <span className="min-w-0 flex-1"><span className="block text-[13px] font-bold">{i.name}</span><span className="block truncate text-[12px] text-muted">{i.detail}</span></span>
                  <StatusBadge tone={i.state === 'healthy' ? 'ok' : i.state === 'attention' ? 'warn' : 'neutral'}>{i.state === 'healthy' ? 'Healthy' : i.state === 'attention' ? 'Needs attention' : i.state === 'not_connected' ? 'Not connected' : 'Not configured'}</StatusBadge>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Outreach and replies" subtitle={`Last 14 days · ${sent7} sent and ${replies7} replies in the last 7`}>
            <div className="px-2 py-3"><TrendChart data={t.week.map((d) => ({ label: d.day.slice(5), Sent: d.sent, Replies: d.replies }))} series={['Sent', 'Replies']} height={170} /></div>
          </Panel>
        </div>
      </div>
    </>
  );
}

function OppList({ id, title, subtitle, items, tz, empty, warn }: { id?: string; title: string; subtitle: string; items: { id: string; candidate_id: string; full_name: string; job_title: string; contact_status: string; last_activity_at: string; stage: string }[]; tz: string; empty: string; warn?: boolean }) {
  void tz;
  return (
    <Panel id={id} title={title} subtitle={subtitle}>
      {items.length === 0 ? <EmptyState compact title="All clear" body={empty} /> : (
        <ul className="divide-y divide-line">
          {items.map((o) => (
            <li key={o.id}><Link href={`/people/${o.candidate_id}?opp=${o.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-subtle">
              <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{o.full_name}</span><span className="block truncate text-[12px] text-muted">{o.job_title} · {o.stage}</span></span>
              {warn ? <span className="text-[12px] font-semibold text-warn">{ago(o.last_activity_at)}</span> : <StatusBadge tone={contact(o.contact_status).tone}>{contact(o.contact_status).label}</StatusBadge>}
            </Link></li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
