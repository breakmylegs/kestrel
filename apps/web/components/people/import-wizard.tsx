'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { Button, Panel, StatusBadge, AlertBanner, ButtonLink } from '@/components/ui/primitives';
import { Field, Textarea, Select } from '@/components/ui/fields';
import { previewImportAction, commitImportAction } from '@/app/(app)/actions/people';

const FIELD_LABEL: Record<string, string> = {
  fullName: 'Full name', preferredName: 'Preferred name', email: 'Email (personal)', workEmail: 'Email (work)', phone: 'Phone', linkedinUrl: 'LinkedIn URL',
  currentEmployer: 'Current employer', currentTitle: 'Current title', location: 'Location', source: 'Source', tags: 'Tags', generalNotes: 'Notes',
};
type Preview = { headers: string[]; mapping: Record<string, string>; total: number; preview: { row: number; input: { fullName: string; emails: { value: string }[]; currentEmployer: string | null; currentTitle: string | null }; issues: string[]; exactDuplicate: { candidateId: string; fullName: string } | null; possibleDuplicate: { candidateId: string; fullName: string } | null }[] };
type Result = { created: number; skipped: number; errors: { row: number; message: string }[] };

export function ImportWizard({ jobs, fields }: { jobs: { id: string; title: string }[]; fields: string[] }) {
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Set<number>>(new Set());
  const [jobId, setJobId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, start] = useTransition();

  const runPreview = (map?: Record<string, string>) => start(async () => {
    setError(null); setResult(null);
    const r = await previewImportAction(csv, map);
    if (!r.ok) { setError(r.error); return; }
    const p = r.data as Preview;
    setPreview(p); setMapping(p.mapping);
    setSkip(new Set(p.preview.filter((x) => x.exactDuplicate || x.issues.length).map((x) => x.row)));
  });

  if (result) {
    return (
      <Panel title="Import finished">
        <div className="flex flex-col gap-3 p-4">
          <AlertBanner tone={result.errors.length ? 'warn' : 'ok'} title={`${result.created} ${result.created === 1 ? 'person' : 'people'} added, ${result.skipped} skipped`}>
            {result.errors.length ? 'Some rows were not imported. The reasons are listed below; nothing else was changed.' : 'Every selected row was imported.'}
          </AlertBanner>
          {result.errors.length > 0 && <ul className="max-h-64 overflow-auto rounded-lg border border-line text-[13px]">{result.errors.map((e) => <li key={e.row} className="border-b border-line px-3 py-1.5 last:border-0"><strong>Row {e.row}:</strong> {e.message}</li>)}</ul>}
          <div className="flex gap-2"><ButtonLink href="/people" variant="primary">View people</ButtonLink><Button onClick={() => { setResult(null); setPreview(null); setCsv(''); }}>Import another file</Button></div>
        </div>
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Panel title="1. Choose the file" subtitle="The first row must hold column names. Up to 2,000 rows.">
        <div className="flex flex-col gap-3 p-4">
          <Field label="CSV file">{(p) => <input {...p} type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} className="text-sm file:mr-3 file:rounded-lg file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:font-semibold" />}</Field>
          <Field label="Or paste CSV">{(p) => <Textarea {...p} rows={5} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'Name,Email,Company,Title\nAlex Example,alex@example.test,Example Ltd,Architect'} className="font-mono text-[12.5px]" />}</Field>
          {error && <p role="alert" className="text-[13px] font-semibold text-danger">{error}</p>}
          <Button variant="primary" className="self-start" disabled={!csv.trim()} loading={pending && !preview} onClick={() => runPreview()}>Preview rows</Button>
        </div>
      </Panel>

      {preview && (
        <>
          <Panel title="2. Map columns" subtitle="Unmapped columns are ignored.">
            <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
              {preview.headers.map((h) => (
                <Field key={h} label={h}>{(p) => (
                  <Select {...p} value={mapping[h] ?? ''} onChange={(e) => setMapping({ ...mapping, [h]: e.target.value })}>
                    <option value="">Ignore</option>
                    {fields.map((f) => <option key={f} value={f}>{FIELD_LABEL[f] ?? f}</option>)}
                  </Select>
                )}</Field>
              ))}
              <div className="flex items-end"><Button loading={pending} onClick={() => runPreview(mapping)}>Refresh preview</Button></div>
            </div>
          </Panel>

          <Panel title={`3. Review ${preview.total} ${preview.total === 1 ? 'row' : 'rows'}`} subtitle={preview.total > preview.preview.length ? `Showing the first ${preview.preview.length}; every row is checked again when you import.` : 'Untick rows you do not want to import.'}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-[13px]">
                <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="px-3 py-2">Import</th><th className="px-3 py-2">Row</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Email</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Checks</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {preview.preview.map((r) => (
                    <tr key={r.row} className={skip.has(r.row) ? 'opacity-60' : ''}>
                      <td className="px-3 py-2"><input type="checkbox" aria-label={`Import row ${r.row}`} checked={!skip.has(r.row)} disabled={!!r.exactDuplicate} onChange={(e) => { const s = new Set(skip); if (e.target.checked) s.delete(r.row); else s.add(r.row); setSkip(s); }} className="size-4 accent-[var(--color-action)]" /></td>
                      <td className="px-3 py-2 tabular text-muted">{r.row}</td>
                      <td className="px-3 py-2 font-semibold">{r.input.fullName || <span className="text-danger">Missing</span>}</td>
                      <td className="px-3 py-2 text-secondary">{r.input.emails.map((e) => e.value).join(', ')}</td>
                      <td className="px-3 py-2 text-secondary">{[r.input.currentTitle, r.input.currentEmployer].filter(Boolean).join(' at ')}</td>
                      <td className="px-3 py-2">
                        <span className="flex flex-wrap gap-1">
                          {r.exactDuplicate && <Link href={`/people/${r.exactDuplicate.candidateId}`}><StatusBadge tone="danger">Exists: {r.exactDuplicate.fullName}</StatusBadge></Link>}
                          {!r.exactDuplicate && r.possibleDuplicate && <Link href={`/people/${r.possibleDuplicate.candidateId}`}><StatusBadge tone="warn">Possible duplicate</StatusBadge></Link>}
                          {r.issues.map((i) => <StatusBadge key={i} tone="warn">{i}</StatusBadge>)}
                          {!r.exactDuplicate && !r.possibleDuplicate && !r.issues.length && <StatusBadge tone="ok">Ready</StatusBadge>}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-end gap-3 border-t border-line p-4">
              <Field label="Add everyone imported to a job" className="min-w-[240px]">{(p) => <Select {...p} value={jobId} onChange={(e) => setJobId(e.target.value)}><option value="">Not now</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}</Select>}</Field>
              <Button variant="primary" icon="upload" loading={pending} onClick={() => start(async () => {
                const r = await commitImportAction({ csv, mapping, jobId: jobId || null, skipRows: [...skip] });
                if (!r.ok) { setError(r.error); return; }
                setResult(r.data as Result);
              })}>Import {preview.total - [...skip].length} {preview.total - [...skip].length === 1 ? 'row' : 'rows'}</Button>
              {error && <p role="alert" className="text-[13px] font-semibold text-danger">{error}</p>}
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
