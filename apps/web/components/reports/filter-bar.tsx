'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Select, Input } from '@/components/ui/fields';
import { Button } from '@/components/ui/primitives';

type Opt = { id: string; name: string };
const CHANNELS: [string, string][] = [['linkedin_connection', 'LinkedIn connection note'], ['linkedin_message', 'LinkedIn message'], ['linkedin_followup', 'LinkedIn follow-up'], ['email', 'Email'], ['email_followup', 'Email follow-up']];

/** One row of report filters, kept in the URL so every view and drill-down is shareable and reproducible. */
export function FilterBar({ recruiters, jobsList, companies, sources }: { recruiters: Opt[]; jobsList: Opt[]; companies: Opt[]; sources: string[] }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [range, setRange] = useState(sp.get('range') ?? '30');
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v); else p.delete(k);
    if (k === 'range' && v !== 'custom') { p.delete('from'); p.delete('to'); }
    router.push(`?${p.toString()}`);
  };
  const sel = 'h-9 text-[13px]';
  return (
    <div className="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-line bg-surface p-3" role="search" aria-label="Report filters">
      <label className="flex flex-col gap-1 text-[11.5px] font-semibold text-muted">Date range
        <Select className={sel} value={range} onChange={(e) => { setRange(e.target.value); if (e.target.value !== 'custom') set('range', e.target.value); }}>
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 12 months</option><option value="custom">Custom range</option>
        </Select>
      </label>
      {range === 'custom' && (
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); const p = new URLSearchParams(sp.toString()); p.set('range', 'custom'); p.set('from', String(f.get('from'))); if (f.get('to')) p.set('to', String(f.get('to'))); else p.delete('to'); router.push(`?${p}`); }}>
          <label className="flex flex-col gap-1 text-[11.5px] font-semibold text-muted">From<Input className={sel} type="date" name="from" required defaultValue={sp.get('from') ?? ''} /></label>
          <label className="flex flex-col gap-1 text-[11.5px] font-semibold text-muted">To<Input className={sel} type="date" name="to" defaultValue={sp.get('to') ?? ''} /></label>
          <Button type="submit" size="sm">Apply</Button>
        </form>
      )}
      <Pick label="Recruiter" value={sp.get('recruiterId') ?? ''} onChange={(v) => set('recruiterId', v)} options={recruiters.map((r) => [r.id, r.name])} all="All recruiters" />
      <Pick label="Job" value={sp.get('jobId') ?? ''} onChange={(v) => set('jobId', v)} options={jobsList.map((j) => [j.id, j.name])} all="All jobs" />
      <Pick label="Client" value={sp.get('companyId') ?? ''} onChange={(v) => set('companyId', v)} options={companies.map((c) => [c.id, c.name])} all="All clients" />
      <Pick label="Source" value={sp.get('source') ?? ''} onChange={(v) => set('source', v)} options={sources.map((s) => [s, s])} all="All sources" />
      <Pick label="Channel" value={sp.get('channel') ?? ''} onChange={(v) => set('channel', v)} options={CHANNELS} all="All channels" />
      {[...sp.keys()].some((k) => k !== 'tab') && <Button size="sm" variant="quiet" onClick={() => { const t = sp.get('tab'); router.push(t ? `?tab=${t}` : '?'); setRange('30'); }}>Clear filters</Button>}
    </div>
  );
}

function Pick({ label, value, onChange, options, all }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; all: string }) {
  return (
    <label className="flex min-w-36 flex-col gap-1 text-[11.5px] font-semibold text-muted">{label}
      <Select className="h-9 text-[13px]" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all}</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select>
    </label>
  );
}
