'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Panel, AlertBanner, cx } from '@/components/ui/primitives';
import { Field, Input, Textarea, Select } from '@/components/ui/fields';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/client/api';
import { createCandidateAction } from '@/app/(app)/actions/people';

type Dup = { candidateId: string; fullName: string; currentEmployer: string | null; signal: string; exact: boolean; similarity?: number };
type Multi = { value: string; label: string }[];

export function NewPersonForm({ jobs, users, me, defaultJobId, defaultMode }: { jobs: { id: string; title: string }[]; users: { id: string; name: string }[]; me: string; defaultJobId: string; defaultMode: 'manual' | 'cv' }) {
  const [mode, setMode] = useState<'manual' | 'cv'>(defaultMode);
  const [f, setF] = useState({ fullName: '', preferredName: '', linkedinUrl: '', currentEmployer: '', currentTitle: '', location: '', timezone: '', noticePeriod: '', compensationExpectation: '', source: 'LinkedIn', ownerId: me, tags: '', generalNotes: '', dataSource: '', lawfulBasis: 'legitimate_interests', noticeStatus: 'not_sent' });
  const [emails, setEmails] = useState<Multi>([{ value: '', label: 'personal' }]);
  const [phones, setPhones] = useState<Multi>([{ value: '', label: 'mobile' }]);
  const [jobId, setJobId] = useState(defaultJobId);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dups, setDups] = useState<Dup[]>([]);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = (allowDuplicate: boolean) => start(async () => {
    setError(null);
    if (!f.fullName.trim()) { setError('Enter a name.'); return; }
    if (mode === 'cv' && !file) { setError('Choose the CV file to upload.'); return; }
    const r = await createCandidateAction({
      ...f, ownerId: f.ownerId || null, lawfulBasis: f.lawfulBasis as 'legitimate_interests', noticeStatus: f.noticeStatus as 'not_sent',
      emails: emails.filter((e) => e.value.trim()), phones: phones.filter((p) => p.value.trim()), tags: f.tags,
    }, { jobId: jobId || null, allowDuplicate });
    if (!r.ok) {
      const d = (r.detail as { duplicates?: Dup[] } | undefined)?.duplicates;
      setDups(d ?? []);
      setError(r.error);
      return;
    }
    const id = r.data!.id;
    if (mode === 'cv' && file) {
      const fd = new FormData(); fd.set('file', file);
      try { await api(`/api/candidates/${id}/documents`, { form: fd }); }
      catch (e) { toast({ tone: 'warn', title: 'Person added, but the CV was not stored', body: (e as Error).message }); router.push(`/people/${id}?tab=cvs`); return; }
    }
    toast({ tone: 'ok', title: 'Person added', body: f.fullName });
    router.push(`/people/${id}`);
  });

  const multi = (label: string, list: Multi, setList: (l: Multi) => void, labels: string[], type: string) => (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-[12.5px] font-semibold text-secondary">{label}</legend>
      {list.map((it, i) => (
        <div key={i} className="flex gap-2">
          <Input type={type} aria-label={`${label} ${i + 1}`} value={it.value} onChange={(e) => setList(list.map((x, j) => j === i ? { ...x, value: e.target.value } : x))} className="flex-1" />
          <Select aria-label={`${label} ${i + 1} type`} value={it.label} onChange={(e) => setList(list.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} className="!w-32">
            {labels.map((l) => <option key={l} value={l}>{l[0]!.toUpperCase() + l.slice(1)}</option>)}
          </Select>
          {list.length > 1 && <Button type="button" variant="quiet" aria-label={`Remove ${label.toLowerCase()} ${i + 1}`} onClick={() => setList(list.filter((_, j) => j !== i))} icon="minus" />}
        </div>
      ))}
      {list.length < 5 && <button type="button" onClick={() => setList([...list, { value: '', label: labels[0]! }])} className="self-start text-[13px] font-semibold text-link">Add another</button>}
    </fieldset>
  );

  const exactDups = dups.filter((d) => d.exact);
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(false); }} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]" noValidate>
      <div className="flex flex-col gap-4">
        <div role="radiogroup" aria-label="How to add" className="flex gap-2">
          {(['manual', 'cv'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
              className={cx('flex flex-1 items-center gap-2.5 rounded-xl border px-3.5 py-3 text-left', mode === m ? 'border-action bg-selected' : 'border-line bg-surface hover:bg-subtle')}>
              <Icon name={m === 'manual' ? 'user-plus' : 'upload'} className={mode === m ? 'text-action' : 'text-muted'} />
              <span><span className="block text-[13.5px] font-bold text-ink">{m === 'manual' ? 'Enter details' : 'Create from CV'}</span><span className="block text-[12px] text-muted">{m === 'manual' ? 'Type the profile yourself' : 'Upload a CV with the name; contact details are read from it locally'}</span></span>
            </button>
          ))}
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-danger/25 bg-danger-bg p-3.5">
            <p className="text-[13.5px] font-bold text-danger">{error}</p>
            {dups.length > 0 && (
              <ul className="mt-2 space-y-1 text-[13px]">
                {dups.map((d) => (
                  <li key={d.candidateId + d.signal} className="flex flex-wrap items-center gap-2">
                    <Link href={`/people/${d.candidateId}`} className="font-semibold text-link underline">{d.fullName}</Link>
                    <span className="text-secondary">{d.currentEmployer ?? ''} · {d.exact ? `same ${d.signal}` : `similar name${d.similarity ? ` (${Math.round(d.similarity * 100)}%)` : ''}`}</span>
                  </li>
                ))}
              </ul>
            )}
            {dups.length > 0 && exactDups.length === 0 && (
              <Button type="button" size="sm" className="mt-3" onClick={() => submit(true)}>Create anyway (this is a different person)</Button>
            )}
            {exactDups.length > 0 && <p className="mt-2 text-[12.5px] text-secondary">Open the existing record instead. Exact email, phone or LinkedIn matches are never duplicated.</p>}
          </div>
        )}

        <Panel title="Identity and role">
          <div className="grid gap-3 p-4 sm:grid-cols-2">
            <Field label="Full name" required>{(p) => <Input {...p} value={f.fullName} onChange={set('fullName')} autoComplete="off" />}</Field>
            <Field label="Preferred name">{(p) => <Input {...p} value={f.preferredName} onChange={set('preferredName')} />}</Field>
            <Field label="Current title">{(p) => <Input {...p} value={f.currentTitle} onChange={set('currentTitle')} />}</Field>
            <Field label="Current employer">{(p) => <Input {...p} value={f.currentEmployer} onChange={set('currentEmployer')} />}</Field>
            <Field label="Location">{(p) => <Input {...p} value={f.location} onChange={set('location')} />}</Field>
            <Field label="Time zone" help="For example Europe/London">{(p) => <Input {...p} value={f.timezone} onChange={set('timezone')} />}</Field>
            {mode === 'cv' && (
              <Field label="CV file" required help="PDF, DOCX or plain text, up to 15 MB. Scanned for malware and stored encrypted." className="sm:col-span-2">
                {(p) => <input {...p} type="file" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm file:mr-3 file:rounded-lg file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:font-semibold" />}
              </Field>
            )}
          </div>
        </Panel>

        <Panel title="Contact details" subtitle="Used for duplicate checks. Only store details the person has made available.">
          <div className="grid gap-4 p-4 sm:grid-cols-2">
            {multi('Email', emails, setEmails, ['personal', 'work', 'other'], 'email')}
            {multi('Phone', phones, setPhones, ['mobile', 'work', 'other'], 'tel')}
            <Field label="LinkedIn profile URL" help="A manually supplied link, never fetched by Kestrel." className="sm:col-span-2">{(p) => <Input {...p} type="url" value={f.linkedinUrl} onChange={set('linkedinUrl')} placeholder="https://www.linkedin.com/in/…" />}</Field>
          </div>
        </Panel>

        <Panel title="Only when explicitly supplied" subtitle="Leave blank unless the person told you.">
          <div className="grid gap-3 p-4 sm:grid-cols-2">
            <Field label="Notice period">{(p) => <Input {...p} value={f.noticePeriod} onChange={set('noticePeriod')} />}</Field>
            <Field label="Compensation expectation">{(p) => <Input {...p} value={f.compensationExpectation} onChange={set('compensationExpectation')} />}</Field>
            <Field label="General notes" className="sm:col-span-2">{(p) => <Textarea {...p} value={f.generalNotes} onChange={set('generalNotes')} rows={3} />}</Field>
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-4">
        <Panel title="Sourcing">
          <div className="flex flex-col gap-3 p-4">
            <Field label="Add to job">{(p) => <Select {...p} value={jobId} onChange={(e) => setJobId(e.target.value)}><option value="">Not now</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}</Select>}</Field>
            <Field label="Source">{(p) => <Select {...p} value={f.source} onChange={set('source')}>{['LinkedIn', 'Referral', 'CV database', 'Event', 'Inbound', 'Other'].map((s) => <option key={s}>{s}</option>)}</Select>}</Field>
            <Field label="Owner">{(p) => <Select {...p} value={f.ownerId} onChange={set('ownerId')}>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>}</Field>
            <Field label="Tags" help="Comma separated">{(p) => <Input {...p} value={f.tags} onChange={set('tags')} placeholder="CCaaS, Azure" />}</Field>
          </div>
        </Panel>
        <Panel title="Privacy">
          <div className="flex flex-col gap-3 p-4">
            <Field label="Data source" help="Where these details came from">{(p) => <Input {...p} value={f.dataSource} onChange={set('dataSource')} placeholder="Public LinkedIn profile" />}</Field>
            <Field label="Lawful basis">{(p) => <Select {...p} value={f.lawfulBasis} onChange={set('lawfulBasis')}><option value="legitimate_interests">Legitimate interests</option><option value="consent">Consent</option><option value="contract">Contract</option><option value="other">Other</option></Select>}</Field>
            <Field label="Privacy notice">{(p) => <Select {...p} value={f.noticeStatus} onChange={set('noticeStatus')}><option value="not_sent">Not sent yet</option><option value="sent">Sent</option><option value="acknowledged">Acknowledged</option><option value="not_required">Not required</option></Select>}</Field>
          </div>
        </Panel>
        <AlertBanner tone="info" icon="shield">Duplicate checks use email, phone and LinkedIn URL. People who asked not to be contacted and were deleted cannot be added again.</AlertBanner>
        <div className="sticky bottom-20 flex gap-2 md:bottom-4">
          <Button type="submit" variant="primary" icon="user-plus" loading={pending} className="flex-1">Add person</Button>
          <Button type="button" onClick={() => router.back()}>Cancel</Button>
        </div>
      </div>
    </form>
  );
}
