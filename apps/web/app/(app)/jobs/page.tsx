import Link from 'next/link';
import { jobs, identity, can } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { PageHeader, Panel, StatusBadge, ButtonLink, EmptyState, buttonClass } from '@/components/ui/primitives';
import { JOB_STATE, ago, fmtDate } from '@/lib/format';
import { inputClass } from '@/components/ui/fields';

export const metadata = { title: 'Jobs' };

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ state?: string; owner?: string; q?: string }> }) {
  const ctx = await requireCtx();
  const { db } = await boot();
  const sp = await searchParams;
  const list = await jobs.listJobs(db, ctx.actor, { state: sp.state || undefined, ownerId: sp.owner || undefined, q: sp.q || undefined });
  const users = await identity.listAssignableUsers(db, ctx.actor);
  const tz = ctx.user.timezone;
  const canWrite = can(ctx.actor, 'job.write');
  const filtered = !!(sp.state || sp.owner || sp.q);

  return (
    <>
      <PageHeader title="Jobs" subtitle={`${list.length} ${sp.state === 'all' ? 'jobs' : sp.state ? `${JOB_STATE[sp.state]?.label.toLowerCase() ?? sp.state} jobs` : 'open and paused jobs'}`}
        actions={canWrite && <ButtonLink href="/jobs/new" variant="primary" icon="plus">Create job</ButtonLink>} />

      <form method="get" className="mb-3 flex flex-wrap items-end gap-2" role="search" aria-label="Filter jobs">
        <label className="flex min-w-[220px] flex-1 flex-col gap-1 text-[12.5px] font-semibold text-secondary sm:max-w-xs">Search
          <input name="q" defaultValue={sp.q} placeholder="Title or reference" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-secondary">State
          <select name="state" defaultValue={sp.state ?? ''} className={inputClass}>
            <option value="">Open and paused</option>
            {Object.entries(JOB_STATE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            <option value="all">All states</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-secondary">Owner
          <select name="owner" defaultValue={sp.owner ?? ''} className={inputClass}>
            <option value="">Anyone</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <button className={buttonClass('secondary')} type="submit">Apply</button>
        {filtered && <Link href="/jobs" className={buttonClass('quiet')}>Clear</Link>}
      </form>

      <Panel>
        {list.length === 0 ? (
          <EmptyState illustration="empty-candidates" title={filtered ? 'No jobs match these filters' : 'No jobs yet'}
            body={filtered ? 'Change or clear the filters to see more jobs.' : 'A job holds the brief, the confirmed criteria and the pipeline of people you are approaching.'}
            action={canWrite && !filtered && <ButtonLink href="/jobs/new" variant="primary" icon="plus">Create job</ButtonLink>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-[13px]">
              <caption className="sr-only">Jobs</caption>
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-2.5">Job</th>
                  <th scope="col" className="px-3 py-2.5">State</th>
                  <th scope="col" className="px-3 py-2.5">Owner</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Active</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Stalled</th>
                  <th scope="col" className="px-3 py-2.5 text-right" title="Opportunities with a recorded reply divided by opportunities contacted">Reply rate</th>
                  <th scope="col" className="px-3 py-2.5">Target fill</th>
                  <th scope="col" className="px-4 py-2.5">Last activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((j) => (
                  <tr key={j.id} className="h-[52px] hover:bg-subtle">
                    <td className="px-4 py-2">
                      <Link href={`/jobs/${j.id}`} className="font-semibold text-ink hover:underline">{j.title}</Link>
                      <div className="text-[12px] text-muted">{[j.companyName, j.location, j.reference].filter(Boolean).join(' · ') || 'No company'}</div>
                    </td>
                    <td className="px-3 py-2"><StatusBadge tone={JOB_STATE[j.state]?.tone ?? 'neutral'}>{JOB_STATE[j.state]?.label ?? j.state}</StatusBadge></td>
                    <td className="px-3 py-2 text-secondary">{j.ownerName ?? 'Unassigned'}</td>
                    <td className="px-3 py-2 text-right tabular"><Link className="hover:underline" href={`/jobs/${j.id}?tab=pipeline`}>{j.pipelineActive}</Link><span className="text-faint"> / {j.pipelineTotal}</span></td>
                    <td className="px-3 py-2 text-right tabular">{j.stalled ? <span className="font-semibold text-warn">{j.stalled}</span> : <span className="text-faint">0</span>}</td>
                    <td className="px-3 py-2 text-right tabular">{j.replyRate === null ? <span className="text-faint">-</span> : `${j.replyRate}%`}</td>
                    <td className="px-3 py-2 text-secondary">{j.targetFillDate ? fmtDate(j.targetFillDate, tz) : <span className="text-faint">-</span>}</td>
                    <td className="px-4 py-2 text-secondary">{j.lastActivityAt ? ago(j.lastActivityAt) : 'No activity yet'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
