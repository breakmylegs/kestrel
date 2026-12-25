'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Panel, Button, ButtonLink, IconButton } from '@/components/ui/primitives';
import { Field, Input } from '@/components/ui/fields';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { dueLabel } from '@/lib/format';
import { setNextActionAction } from '@/app/(app)/actions/people';
import { createTask } from '@/app/(app)/actions/records';

export function ContactCard({ emails, phones, linkedinUrl }: { emails: string[]; phones: string[]; linkedinUrl: string | null }) {
  const toast = useToast();
  const copy = async (v: string, what: string) => { try { await navigator.clipboard.writeText(v); toast({ tone: 'ok', title: `${what} copied` }); } catch { toast({ tone: 'warn', title: 'Copy failed', body: 'Select the text and copy it manually.' }); } };
  const row = (icon: 'mail' | 'phone', v: string, what: string) => (
    <li key={v} className="flex items-center gap-2.5 text-[13px]">
      <Icon name={icon} size={16} className="text-muted" /><span className="min-w-0 flex-1 truncate text-ink">{v}</span>
      <IconButton icon="copy" size="sm" label={`Copy ${what.toLowerCase()} ${v}`} onClick={() => copy(v, what)} />
    </li>
  );
  return (
    <Panel title="Contact">
      <ul className="flex flex-col gap-1 p-4 pt-3">
        {emails.map((e) => row('mail', e, 'Email'))}
        {phones.map((p) => row('phone', p, 'Phone'))}
        {!emails.length && !phones.length && <li className="text-[12.5px] text-faint">No contact details recorded</li>}
        {linkedinUrl ? (
          <li className="mt-1"><a href={linkedinUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2.5 text-[13px] font-semibold text-link hover:underline"><Icon name="external" size={16} />Open LinkedIn profile<span className="sr-only"> (opens in a new tab)</span></a></li>
        ) : <li className="mt-1 text-[12.5px] text-faint">No LinkedIn profile link</li>}
      </ul>
    </Panel>
  );
}

export function LatestCvCard({ candidateId, doc, canUpload }: { candidateId: string; doc: { id: string; filename: string; version: number; mime: string; extraction: string; uploadedAt: string } | null; canUpload: boolean }) {
  return (
    <Panel title="Latest CV">
      <div className="p-4 pt-3">
        {doc ? (
          <>
            <Link href={`/people/${candidateId}?tab=cvs&doc=${doc.id}`} className="flex items-center gap-3 rounded-lg border border-line bg-subtle p-3 hover:border-brand-300">
              <Icon name="document" size={24} className="text-secondary" />
              <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-ink">{doc.filename}</span><span className="block text-[12px] text-muted">{doc.mime.includes('pdf') ? 'PDF' : doc.mime.includes('word') ? 'DOCX' : 'Text'} · v{doc.version} · {doc.uploadedAt}</span></span>
            </Link>
            {doc.extraction !== 'complete' && <p className="mt-2 text-[12px] text-warn">{doc.extraction === 'pending' ? 'Text extraction in progress.' : 'Needs manual review: little or no readable text.'}</p>}
          </>
        ) : <p className="text-[12.5px] text-muted">No CV uploaded yet.</p>}
        <div className="mt-3 flex gap-2">
          {doc && <ButtonLink size="sm" icon="eye" href={`/people/${candidateId}?tab=cvs&doc=${doc.id}`}>Open CV</ButtonLink>}
          {canUpload && <ButtonLink size="sm" icon="upload" href={`/people/${candidateId}?tab=cvs#upload`}>Upload new</ButtonLink>}
        </div>
      </div>
    </Panel>
  );
}

export function NextActionCard({ candidateId, opp, canWrite, tz }: { candidateId: string; opp: { id: string; jobId: string; jobTitle: string; nextAction: string | null; nextActionDue: string | null }; canWrite: boolean; tz: string }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(opp.nextAction ?? '');
  const [due, setDue] = useState(opp.nextActionDue ? opp.nextActionDue.slice(0, 10) : '');
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const d = dueLabel(opp.nextActionDue, tz);
  return (
    <Panel title="Next action" subtitle={opp.jobTitle}>
      <div className="flex flex-col gap-3 p-4 pt-3">
        {!edit && (opp.nextAction ? (
          <div className={`rounded-lg border px-3 py-2.5 ${d.tone === 'danger' ? 'border-warn/30 bg-warn-bg' : 'border-line bg-subtle'}`}>
            <p className="text-[13px] font-semibold text-ink">{opp.nextAction}</p>
            <p className={`text-[12px] ${d.tone === 'danger' ? 'text-warn' : 'text-muted'}`}>{opp.nextActionDue ? d.text : 'No date set'}</p>
          </div>
        ) : <p className="text-[12.5px] text-muted">No next action recorded. Every open opportunity should have one.</p>)}
        {edit && (
          <div className="flex flex-col gap-2">
            <Field label="Next action">{(p) => <Input {...p} value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Follow up by email" />}</Field>
            <Field label="Due">{(p) => <Input {...p} type="date" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
          </div>
        )}
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            {edit ? (
              <>
                <Button size="sm" variant="primary" loading={pending} onClick={() => start(async () => {
                  const r = await setNextActionAction(opp.id, text.trim() || null, due ? new Date(`${due}T09:00:00`).toISOString() : null, candidateId);
                  if (!r.ok) { toast({ tone: 'danger', title: 'Not saved', body: r.error }); return; }
                  setEdit(false); router.refresh();
                })}>Save</Button>
                <Button size="sm" onClick={() => setEdit(false)}>Cancel</Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="primary" icon="send" loading={pending} onClick={() => start(async () => {
                  const r = await createTask({ title: opp.nextAction || 'Follow up', taskType: 'follow_up', candidateId, jobId: opp.jobId, candidateJobId: opp.id, dueAt: opp.nextActionDue ?? new Date(Date.now() + 86_400_000).toISOString() });
                  toast(r.ok ? { tone: 'ok', title: 'Follow-up task created', body: 'It appears in Today when due.' } : { tone: 'danger', title: 'Task not created', body: r.error });
                  router.refresh();
                })}>Create follow-up</Button>
                <Button size="sm" icon="calendar" onClick={() => setEdit(true)}>{opp.nextAction ? 'Reschedule' : 'Set next action'}</Button>
              </>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
