'use client';
import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DataTable, type ColumnDef } from '@/components/ui/data-table';
import { Avatar, StatusBadge, Tag, Button } from '@/components/ui/primitives';
import { Menu } from '@/components/ui/overlays';
import { IconButton } from '@/components/ui/primitives';
import { Select } from '@/components/ui/fields';
import { useToast } from '@/components/ui/toast';
import { contact, ago } from '@/lib/format';
import { linkToJobAction } from '@/app/(app)/actions/people';

export type PersonRow = { id: string; name: string; title: string | null; employer: string | null; tags: string[]; dnc: boolean; job: string | null; jobId: string | null; stage: string | null; oppCount: number; status: string | null; lastActivity: string | null };

export function PeopleTable({ rows, jobs, canWrite, tz }: { rows: PersonRow[]; jobs: { id: string; title: string }[]; canWrite: boolean; tz: string }) {
  void tz;
  const [selected, setSelected] = useState<string[]>([]);
  const [jobId, setJobId] = useState('');
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();

  const columns = useMemo<ColumnDef<PersonRow, unknown>[]>(() => [
    {
      id: 'person', header: 'Person', accessorFn: (r) => r.name,
      cell: ({ row: { original: r } }) => (
        <span className="flex min-w-0 items-center gap-2.5">
          <Avatar name={r.name} size={32} />
          <span className="min-w-0">
            <Link href={`/people/${r.id}`} className="block truncate font-semibold text-ink hover:underline">{r.name}</Link>
            <span className="block max-w-[260px] truncate text-[12px] text-muted">{[r.title, r.employer].filter(Boolean).join(' at ') || 'No current role recorded'}</span>
          </span>
        </span>
      ),
    },
    {
      id: 'opportunity', header: 'Current opportunity', accessorFn: (r) => r.job ?? '', meta: { phone: false },
      cell: ({ row: { original: r } }) => r.job ? (
        <span className="block min-w-0">
          <Link href={`/jobs/${r.jobId}`} className="block max-w-[220px] truncate text-ink hover:underline">{r.job}</Link>
          <span className="text-[12px] text-muted">{r.stage}{r.oppCount > 1 ? ` · +${r.oppCount - 1} more` : ''}</span>
        </span>
      ) : <span className="text-[12.5px] text-faint">Not on a job</span>,
    },
    {
      id: 'status', header: 'Contact status', accessorFn: (r) => r.status ?? '',
      cell: ({ row: { original: r } }) => r.status ? <StatusBadge tone={contact(r.status).tone}>{contact(r.status).label}</StatusBadge> : <span className="text-[12.5px] text-faint">-</span>,
    },
    {
      id: 'tags', header: 'Tags', enableSorting: false, meta: { phone: false },
      cell: ({ row: { original: r } }) => <span className="flex max-w-[220px] flex-wrap gap-1">{r.tags.slice(0, 3).map((t) => <Link key={t} href={`/people?tag=${encodeURIComponent(t)}`}><Tag>{t}</Tag></Link>)}{r.tags.length > 3 && <span className="text-[12px] text-muted">+{r.tags.length - 3}</span>}</span>,
    },
    {
      id: 'activity', header: 'Last activity', accessorFn: (r) => r.lastActivity ?? '', meta: { phone: false },
      cell: ({ row: { original: r } }) => <span className="whitespace-nowrap text-[12.5px] text-secondary" title={r.lastActivity ?? undefined}>{ago(r.lastActivity)}</span>,
    },
    {
      id: 'menu', header: () => <span className="sr-only">Actions</span>, enableSorting: false, meta: { phone: false },
      cell: ({ row: { original: r } }) => (
        <Menu items={[
          { label: 'Open profile', icon: 'eye', href: `/people/${r.id}` },
          ...(canWrite ? [{ label: 'Create message', icon: 'send' as const, href: `/outreach?candidate=${r.id}` }, { label: 'Add note', icon: 'note' as const, href: `/people/${r.id}?tab=notes` }] : []),
        ]} trigger={<IconButton icon="more" label={`Actions for ${r.name}`} size="sm" />} />
      ),
    },
  ], [canWrite]);

  return (
    <>
      {canWrite && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-selected px-3 py-2" role="region" aria-label="Bulk actions">
          <span className="text-[13px] font-semibold text-ink">{selected.length} selected</span>
          <label className="sr-only" htmlFor="bulk-job">Job</label>
          <Select id="bulk-job" value={jobId} onChange={(e) => setJobId(e.target.value)} className="!h-8 max-w-[260px] text-[13px]">
            <option value="">Choose a job</option>
            {jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
          </Select>
          <Button size="sm" variant="primary" icon="plus" disabled={!jobId} loading={pending}
            onClick={() => start(async () => {
              const r = await linkToJobAction(selected, jobId);
              if (!r.ok) { toast({ tone: 'danger', title: 'Not added to the job', body: r.error }); return; }
              const d = r.data!;
              toast({ tone: 'ok', title: `Added ${d.created} ${d.created === 1 ? 'person' : 'people'} to the job`, body: d.skipped ? `${d.skipped} already on it were left unchanged.` : undefined });
              router.refresh();
            })}>Add to job</Button>
        </div>
      )}
      <DataTable caption="People" data={rows} columns={columns} selectable={canWrite} onSelectionChange={setSelected} />
    </>
  );
}
