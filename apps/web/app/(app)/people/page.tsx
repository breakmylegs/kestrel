import Link from 'next/link';
import { candidates, jobs, identity, records, can } from '@kestrel/core';
import { CONTACT_STATUSES } from '@kestrel/db';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { PageHeader, Panel, ButtonLink, EmptyState, buttonClass } from '@/components/ui/primitives';
import { contact } from '@/lib/format';
import { PeopleTable } from '@/components/people/people-table';
import { SavedViews } from '@/components/people/saved-views';

export const metadata = { title: 'People' };
const PAGE = 50;

export default async function PeoplePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireCtx();
  const { db } = await boot();
  const sp = await searchParams;
  const offset = Math.max(0, Number(sp.offset ?? 0) || 0);
  const filter = { q: sp.q, contactStatus: sp.status, jobId: sp.jobId, ownerId: sp.ownerId, tag: sp.tag, source: sp.source, sort: (sp.sort as 'updated' | 'name' | 'last_contacted') ?? 'updated' };
  const [list, jobList, users, views] = await Promise.all([
    candidates.listCandidates(db, ctx.actor, { ...filter, limit: PAGE, offset }),
    jobs.listJobs(db, ctx.actor, { state: 'all' }),
    identity.listAssignableUsers(db, ctx.actor),
    records.listSavedFilters(db, ctx.actor, 'people'),
  ]);
  const canWrite = can(ctx.actor, 'candidate.write');
  const active = Object.entries(filter).filter(([k, v]) => v && !(k === 'sort' && v === 'updated'));
  const qs = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/people?${p.toString()}`;
  };
  const query: Record<string, string> = Object.fromEntries(Object.entries(sp).filter(([k, v]) => v && k !== 'offset')) as Record<string, string>;

  return (
    <>
      <PageHeader title="People" subtitle="One record per person across every job, CV, call and outreach thread."
        actions={canWrite && <>
          {can(ctx.actor, 'candidate.import') && <ButtonLink href="/people/import" icon="upload">Import CSV</ButtonLink>}
          <ButtonLink href="/people/new" variant="primary" icon="user-plus">Add person</ButtonLink>
        </>} />

      <Panel>
        <form method="get" action="/people" className="flex flex-wrap items-end gap-2 border-b border-line p-3" role="search" aria-label="Filter people">
          <label className="flex min-w-[220px] flex-1 flex-col gap-1 text-[12px] font-semibold text-secondary">Search
            <input name="q" defaultValue={sp.q ?? ''} placeholder="Name, title, company, email or tag" className="h-[38px] rounded-[9px] border border-line-strong bg-surface px-3 text-sm font-normal text-ink placeholder:text-faint focus:border-action focus:outline-none focus:ring-4 focus:ring-action/15" />
          </label>
          <Sel name="status" label="Contact status" value={sp.status} options={CONTACT_STATUSES.map((s) => [s, contact(s).label])} />
          <Sel name="jobId" label="Job" value={sp.jobId} options={jobList.map((j) => [j.id, j.title])} />
          <Sel name="ownerId" label="Owner" value={sp.ownerId} options={users.map((u) => [u.id, u.name])} className="hidden md:flex" />
          <Sel name="source" label="Source" value={sp.source} options={['LinkedIn', 'Referral', 'CV database', 'Event', 'Inbound', 'CSV import'].map((s) => [s, s])} className="hidden lg:flex" />
          <Sel name="sort" label="Sort" value={sp.sort} options={[['updated', 'Recently updated'], ['name', 'Name'], ['last_contacted', 'Last contacted']]} noAll className="hidden md:flex" />
          {sp.tag && <input type="hidden" name="tag" value={sp.tag} />}
          <button className={buttonClass('secondary', 'md')} type="submit">Apply</button>
          {active.length > 0 && <Link href="/people" className="h-[38px] px-2 text-[13px] font-semibold leading-[38px] text-link">Clear filters</Link>}
          <div className="ml-auto"><SavedViews views={views.map((v) => ({ id: v.id, name: v.name, query: v.query as Record<string, string>, mine: v.userId === ctx.actor.userId, shared: v.shared }))} current={query} /></div>
        </form>

        {list.items.length === 0 ? (
          <EmptyState illustration="empty-candidates" title={active.length ? 'No people match these filters' : 'No people yet'}
            body={active.length ? 'Try removing a filter or searching for part of a name, company or tag.' : 'Add the people you intend to contact. Each person gets one record that follows them across every job.'}
            action={active.length ? <ButtonLink href="/people">Clear filters</ButtonLink> : canWrite && <ButtonLink href="/people/new" variant="primary" icon="user-plus">Add person</ButtonLink>} />
        ) : (
          <PeopleTable
            rows={list.items.map((c) => ({
              id: c.id, name: c.full_name, title: c.current_title, employer: c.current_employer, tags: c.tags ?? [], dnc: c.do_not_contact,
              job: c.opp_job_title, jobId: c.opp_job_id, stage: c.opp_stage, oppCount: c.opp_count, status: c.do_not_contact ? 'do_not_contact' : c.opp_contact_status, lastActivity: c.last_activity ? new Date(c.last_activity).toISOString() : null,
            }))}
            jobs={jobList.filter((j) => j.state === 'open' || j.state === 'paused').map((j) => ({ id: j.id, title: j.title }))}
            canWrite={canWrite}
            tz={ctx.user.timezone}
          />
        )}

        {list.total > PAGE && (
          <nav aria-label="Pagination" className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[13px] text-muted">
            <span>Showing {offset + 1}&ndash;{Math.min(offset + PAGE, list.total)} of {list.total}</span>
            <span className="flex gap-2">
              {offset > 0 ? <Link className={buttonClass('secondary', 'sm')} href={qs({ offset: String(Math.max(0, offset - PAGE)) })}>Previous</Link> : <span className={buttonClass('secondary', 'sm', 'opacity-45')} aria-disabled>Previous</span>}
              {offset + PAGE < list.total ? <Link className={buttonClass('secondary', 'sm')} href={qs({ offset: String(offset + PAGE) })}>Next</Link> : <span className={buttonClass('secondary', 'sm', 'opacity-45')} aria-disabled>Next</span>}
            </span>
          </nav>
        )}
        {list.total > 0 && list.total <= PAGE && <p className="border-t border-line px-4 py-2.5 text-[12.5px] text-muted">{list.total} {list.total === 1 ? 'person' : 'people'}</p>}
      </Panel>
    </>
  );
}

function Sel({ name, label, value, options, noAll, className }: { name: string; label: string; value?: string; options: [string, string][]; noAll?: boolean; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 text-[12px] font-semibold text-secondary ${className ?? ''}`}>{label}
      <select name={name} defaultValue={value ?? ''} className="h-[38px] max-w-[190px] rounded-[9px] border border-line-strong bg-surface px-2.5 text-sm font-normal text-ink focus:border-action focus:outline-none focus:ring-4 focus:ring-action/15">
        {!noAll && <option value="">All</option>}
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}
