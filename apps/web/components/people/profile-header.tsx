'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Avatar, Button, ButtonLink, StatusBadge, AiBanner } from '@/components/ui/primitives';
import { Modal, Drawer } from '@/components/ui/overlays';
import { Field, Input, Textarea, Select } from '@/components/ui/fields';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { addNote } from '@/app/(app)/actions/records';
import { recordResponseAction, suggestReplyOutcomeAction, analysisStatusAction, updateCandidateAction } from '@/app/(app)/actions/people';

type Multi = { value: string; label: string }[];
export type PersonHeader = {
  id: string; fullName: string; preferredName: string | null; title: string | null; employer: string | null; location: string | null; dnc: boolean; deletionAt: string | null;
  email: string | null; phone: string | null; lastContact: string | null; version: number;
  edit: Record<'fullName' | 'preferredName' | 'currentTitle' | 'currentEmployer' | 'location' | 'timezone' | 'linkedinUrl' | 'noticePeriod' | 'compensationExpectation' | 'source' | 'tags' | 'generalNotes', string> & { emails: Multi; phones: Multi };
};

const OUTCOMES: [string, string][] = [['positive', 'Positive: interested'], ['neutral', 'Neutral: wants more information'], ['later', 'Later: not now, maybe in future'], ['negative', 'Negative: not interested'], ['no_response', 'No response'], ['do_not_contact', 'Do not contact again']];

export function ProfileHeader({ person: p, opps, defaultOpp, perms }: { person: PersonHeader; opps: { id: string; label: string }[]; defaultOpp: string | null; perms: string[] }) {
  const can = (x: string) => perms.includes(x);
  return (
    <header className="mb-4 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start gap-4">
        <Avatar name={p.fullName} size={56} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-extrabold tracking-[-0.02em] text-ink">{p.fullName}</h1>
            {p.preferredName && <span className="text-[13px] text-muted">({p.preferredName})</span>}
            {p.dnc ? <StatusBadge tone="danger">Do not contact</StatusBadge> : <StatusBadge tone="ok">Active</StatusBadge>}
            {p.deletionAt && <StatusBadge tone="warn">Deletion scheduled</StatusBadge>}
          </div>
          <p className="text-[14px] text-secondary">{[p.title, p.employer].filter(Boolean).join(' at ') || 'No current role recorded'}</p>
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
            {p.location && <li className="flex items-center gap-1.5"><Icon name="location" size={14} />{p.location}</li>}
            {p.email && <li className="flex items-center gap-1.5"><Icon name="mail" size={14} />{p.email}</li>}
            {p.phone && <li className="flex items-center gap-1.5"><Icon name="phone" size={14} />{p.phone}</li>}
            <li className="flex items-center gap-1.5"><Icon name="clock" size={14} />{p.lastContact ? `Last contact ${p.lastContact}` : 'Not contacted yet'}</li>
          </ul>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {can('candidate.write') && <EditDrawer person={p} />}
          {can('note.write') && <NoteDialog candidateId={p.id} feedback={!can('candidate.write')} />}
          {can('outreach.draft') && !p.dnc && <ButtonLink href={`/outreach?candidate=${p.id}${defaultOpp ? `&opp=${defaultOpp}` : ''}`} icon="send">Create message</ButtonLink>}
          {can('response.record') && <ResponseDialog candidateId={p.id} opps={opps} defaultOpp={defaultOpp} canAi={can('ai.run')} />}
        </div>
      </div>
    </header>
  );
}

function NoteDialog({ candidateId, feedback }: { candidateId: string; feedback: boolean }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [conf, setConf] = useState<'standard' | 'internal' | 'confidential'>('internal');
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  return (
    <Modal open={open} onOpenChange={setOpen} title={feedback ? 'Add feedback' : 'Add note'} trigger={<Button icon="note">{feedback ? 'Add feedback' : 'Add note'}</Button>}
      footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={pending} disabled={!body.trim()} onClick={() => start(async () => {
        const r = await addNote({ candidateId, body, confidentiality: conf });
        if (!r.ok) { toast({ tone: 'danger', title: 'Note not saved', body: r.error }); return; }
        toast({ tone: 'ok', title: 'Note added' }); setOpen(false); setBody(''); router.refresh();
      })}>Save note</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Note" required>{(pp) => <Textarea {...pp} rows={5} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        <Field label="Confidentiality" help="Confidential notes are hidden from read-only users and flagged for review before any data export is shared.">{(pp) => (
          <Select {...pp} value={conf} onChange={(e) => setConf(e.target.value as typeof conf)}><option value="standard">Standard</option><option value="internal">Internal</option><option value="confidential">Confidential</option></Select>
        )}</Field>
      </div>
    </Modal>
  );
}

function ResponseDialog({ candidateId, opps, defaultOpp, canAi }: { candidateId: string; opps: { id: string; label: string }[]; defaultOpp: string | null; canAi: boolean }) {
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState('');
  const [opp, setOpp] = useState(defaultOpp ?? '');
  const [text, setText] = useState('');
  const [channel, setChannel] = useState('linkedin');
  const [at, setAt] = useState(() => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16));
  const [ai, setAi] = useState<{ id: string; outcome?: string; summary?: string; state: 'running' | 'done' | 'failed'; error?: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();

  const suggest = () => start(async () => {
    const r = await suggestReplyOutcomeAction(candidateId, opp || null, text);
    if (!r.ok) { toast({ tone: 'warn', title: 'AI suggestion unavailable', body: r.error }); return; }
    const id = r.data!.analysisId;
    setAi({ id, state: 'running' });
    for (let i = 0; i < 30; i++) {
      await new Promise((res) => setTimeout(res, 2000));
      const s = await analysisStatusAction(id);
      if (!s.ok) break;
      if (s.data!.status === 'succeeded') { const o = s.data!.output as { outcome?: string; summary?: string }; setAi({ id, state: 'done', outcome: o.outcome, summary: o.summary }); if (!outcome && o.outcome) setOutcome(o.outcome); return; }
      if (s.data!.status === 'failed') { setAi({ id, state: 'failed', error: s.data!.errorText ?? 'The AI provider returned an error.' }); return; }
    }
    setAi((x) => x && x.state === 'running' ? { ...x, state: 'failed', error: 'The suggestion is taking too long. Choose the outcome yourself.' } : x);
  });

  return (
    <Modal open={open} onOpenChange={setOpen} title="Record candidate response" description="Choose an outcome, paste the response if appropriate, then confirm." trigger={<Button variant="primary" icon="reply">Record response</Button>}
      footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" icon="check" loading={pending && ai?.state !== 'running'} disabled={!outcome} onClick={() => start(async () => {
        const r = await recordResponseAction({ candidateId, candidateJobId: opp || null, outcome: outcome as 'positive', responseText: text || null, respondedAt: at ? new Date(at).toISOString() : null, channel, aiSuggestedOutcome: ai?.outcome ?? null, aiAnalysisId: ai?.state === 'done' ? ai.id : null });
        if (!r.ok) { toast({ tone: 'danger', title: 'Response not recorded', body: r.error }); return; }
        toast({ tone: 'ok', title: 'Response recorded' }); setOpen(false); setText(''); setOutcome(''); setAi(null); router.refresh();
      })}>Record</Button></>}>
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Opportunity">{(pp) => <Select {...pp} value={opp} onChange={(e) => setOpp(e.target.value)}><option value="">Not tied to a job</option>{opps.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select>}</Field>
          <Field label="Channel">{(pp) => <Select {...pp} value={channel} onChange={(e) => setChannel(e.target.value)}><option value="linkedin">LinkedIn</option><option value="email">Email</option><option value="phone">Phone</option><option value="other">Other</option></Select>}</Field>
        </div>
        <Field label="Response text" help="Optional. Paste only what is needed.">{(pp) => <Textarea {...pp} rows={4} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
        {canAi && text.trim().length > 1 && (
          <div className="flex flex-col gap-2">
            <Button size="sm" variant="ai" icon="sparkles" className="self-start" loading={ai?.state === 'running'} onClick={suggest}>Suggest outcome with AI</Button>
            {ai?.state === 'done' && <AiBanner extra={`Suggested: ${ai.outcome?.replace('_', ' ')}. ${ai.summary ?? ''} Check the outcome below before recording.`} />}
            {ai?.state === 'failed' && <p role="status" className="text-[12.5px] text-warn">{ai.error}</p>}
          </div>
        )}
        <fieldset>
          <legend className="mb-1.5 text-[12.5px] font-semibold text-secondary">Outcome <span className="text-danger">*</span></legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {OUTCOMES.map(([v, l]) => (
              <label key={v} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] ${outcome === v ? 'border-action bg-selected' : 'border-line'}`}>
                <input type="radio" name="outcome" value={v} checked={outcome === v} onChange={() => setOutcome(v)} className="accent-[var(--color-action)]" />{l}
                {ai?.outcome === v && <span className="ml-auto text-[11px] font-semibold text-ai">AI suggestion</span>}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Responded at">{(pp) => <Input {...pp} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} max={new Date(Date.now() + 3600_000).toISOString().slice(0, 16)} />}</Field>
        {outcome === 'do_not_contact' && <p className="rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger">This marks the person do not contact on every job and stops outreach.</p>}
      </div>
    </Modal>
  );
}

function EditDrawer({ person }: { person: PersonHeader }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(person.edit);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const set = (k: keyof PersonHeader['edit']) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const txt: [keyof PersonHeader['edit'], string, string?][] = [['fullName', 'Full name'], ['preferredName', 'Preferred name'], ['currentTitle', 'Current title'], ['currentEmployer', 'Current employer'], ['location', 'Location'], ['timezone', 'Time zone'], ['linkedinUrl', 'LinkedIn profile URL', 'A manually supplied link, never fetched.'], ['source', 'Source'], ['tags', 'Tags', 'Comma separated'], ['noticePeriod', 'Notice period', 'Only when explicitly supplied'], ['compensationExpectation', 'Compensation expectation', 'Only when explicitly supplied']];
  return (
    <>
      <Button icon="edit" onClick={() => { setF(person.edit); setOpen(true); }}>Edit</Button>
      <Drawer open={open} onOpenChange={setOpen} title="Edit profile" description={person.fullName}
        footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={pending} onClick={() => start(async () => {
          const r = await updateCandidateAction(person.id, person.version, { ...f, emails: f.emails.filter((e) => e.value.trim()), phones: f.phones.filter((p) => p.value.trim()) });
          if (!r.ok) { toast({ tone: 'danger', title: 'Profile not saved', body: r.error }); return; }
          toast({ tone: 'ok', title: 'Profile updated' }); setOpen(false); router.refresh();
        })}>Save changes</Button></>}>
        <div className="flex flex-col gap-3">
          {txt.map(([k, l, h]) => <Field key={k} label={l} help={h} required={k === 'fullName'}>{(pp) => <Input {...pp} value={f[k] as string} onChange={set(k)} />}</Field>)}
          {(['emails', 'phones'] as const).map((k) => (
            <fieldset key={k} className="flex flex-col gap-2">
              <legend className="mb-1 text-[12.5px] font-semibold text-secondary">{k === 'emails' ? 'Email addresses' : 'Phone numbers'}</legend>
              {f[k].map((it, i) => (
                <div key={i} className="flex gap-2">
                  <Input aria-label={`${k} ${i + 1}`} value={it.value} onChange={(e) => setF((x) => ({ ...x, [k]: x[k].map((y, j) => j === i ? { ...y, value: e.target.value } : y) }))} />
                  <Button variant="quiet" icon="minus" aria-label={`Remove ${k} ${i + 1}`} onClick={() => setF((x) => ({ ...x, [k]: x[k].filter((_, j) => j !== i) }))} />
                </div>
              ))}
              <button type="button" className="self-start text-[13px] font-semibold text-link" onClick={() => setF((x) => ({ ...x, [k]: [...x[k], { value: '', label: k === 'emails' ? 'personal' : 'mobile' }] }))}>Add</button>
            </fieldset>
          ))}
          <Field label="General notes">{(pp) => <Textarea {...pp} rows={3} value={f.generalNotes} onChange={set('generalNotes')} />}</Field>
        </div>
      </Drawer>
    </>
  );
}
