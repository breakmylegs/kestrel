import Link from 'next/link';
import { reports, can } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { PageHeader, Panel, StatusBadge, EmptyState, Breadcrumbs, ButtonLink } from '@/components/ui/primitives';
import { parseFilters, qs, type RawParams } from '@/components/reports/filters';
import { contact, fmtDate, ago } from '@/lib/format';

export const metadata = { title: 'Report records' };

const TITLE: Record<string, (arg?: string) => string> = {
  contacted: () => 'Opportunities first contacted', replied: () => 'Opportunities with a recorded reply', positive: () => 'Opportunities with a positive reply',
  no_response: () => 'Opportunities recorded as no response', dnc: () => 'Do-not-contact responses', gmail_sent: () => 'Opportunities emailed through Gmail',
  linkedin_sent: () => 'Opportunities with LinkedIn messages marked sent', stage: (a) => `Opportunities in ${a ?? 'stage'}`, milestone: (a) => `Opportunities reaching ${a ?? 'milestone'}`,
  stalled: () => 'Stalled opportunities', source: (a) => `Opportunities from ${a ?? 'source'}`,
};

export default async function DrillPage({ searchParams }: { searchParams: Promise<RawParams & { metric?: string; arg?: string }> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const metric = (reports.DRILL_METRICS as readonly string[]).includes(sp.metric ?? '') ? (sp.metric as (typeof reports.DRILL_METRICS)[number]) : null;
  const tz = ctx.user.timezone;
  const { filter } = parseFilters(sp);
  const back = `/reports${qs(sp)}`;
  if (!metric) return <Panel><EmptyState title="Unknown report figure" body="This link does not name a report figure. Go back to Reports and choose a figure." action={<ButtonLink href="/reports">Back to reports</ButtonLink>} /></Panel>;
  const { db } = await boot();
  const rowsOut = await reports.drilldown(db, ctx.actor, metric, filter, sp.arg);
  const title = TITLE[metric]!(sp.arg);
  return (
    <>
      <div className="mb-3"><Breadcrumbs items={[{ label: 'Reports', href: back }, { label: title }]} /></div>
      <PageHeader title={title} subtitle={`${rowsOut.length} record${rowsOut.length === 1 ? '' : 's'}, ${fmtDate(filter.from, tz)} to ${fmtDate(filter.to, tz)}, with the report's filters.${rowsOut.length === 500 ? ' Showing the first 500.' : ''}`}
        actions={can(ctx.actor, 'report.export') && rowsOut.length > 0 && <a className="inline-flex h-[38px] items-center rounded-[9px] border border-line-strong bg-surface px-3.5 text-sm font-semibold shadow-xs hover:bg-subtle" href={`/api/reports/export${qs(sp, { section: 'drill', metric, arg: sp.arg })}`}>Export CSV</a>} />
      <Panel>
        {rowsOut.length === 0 ? <EmptyState title="No records" body="No opportunities match this figure for the chosen period and filters." action={<ButtonLink href={back}>Back to reports</ButtonLink>} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-[13px]">
              <caption className="sr-only">{title}</caption>
              <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="px-4 py-2">Person</th><th className="px-2 py-2">Job</th><th className="px-2 py-2">Stage</th><th className="px-2 py-2">Contact status</th><th className="hidden px-2 py-2 md:table-cell">Owner</th><th className="px-4 py-2">Last activity</th></tr></thead>
              <tbody className="divide-y divide-line">
                {rowsOut.map((r) => (
                  <tr key={r.candidate_job_id} className="h-[52px] hover:bg-subtle">
                    <td className="px-4 py-2"><Link className="font-semibold hover:underline" href={`/people/${r.candidate_id}?opp=${r.candidate_job_id}`}>{r.full_name}</Link></td>
                    <td className="px-2 py-2"><Link className="hover:underline" href={`/jobs/${r.job_id}`}>{r.job_title}</Link></td>
                    <td className="px-2 py-2 text-secondary">{r.stage}</td>
                    <td className="px-2 py-2"><StatusBadge tone={contact(r.contact_status).tone}>{contact(r.contact_status).label}</StatusBadge></td>
                    <td className="hidden px-2 py-2 text-secondary md:table-cell">{r.owner_name ?? ''}</td>
                    <td className="px-4 py-2 text-secondary" title={fmtDate(r.last_activity_at, tz, { dateStyle: 'medium', timeStyle: 'short' })}>{ago(r.last_activity_at)}</td>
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
