'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Panel, StatusBadge, EmptyState, Button, Avatar } from '@/components/ui/primitives';
import { Textarea, Select } from '@/components/ui/fields';
import { lintFeedback } from '@kestrel/core/lint/criteria';
import { useToast } from '@/components/ui/toast';
import { fmtDateTime } from '@/lib/format';
import { addNote, editNote } from '@/app/(app)/actions/records';

type Note = { id: string; body: string; confidentiality: string; createdAt: string; updatedAt: string; version: number; authorId: string | null; authorName: string | null; jobId: string | null };
const CONF: Record<string, 'neutral' | 'info' | 'warn'> = { standard: 'neutral', internal: 'info', confidential: 'warn' };

export function NotesTab({ candidateId, notes, me, isAdmin, canWrite, feedbackOnly, tz }: { candidateId: string; notes: Note[]; me: string; isAdmin: boolean; canWrite: boolean; feedbackOnly: boolean; tz: string }) {
  const [body, setBody] = useState('');
  const [conf, setConf] = useState<'standard' | 'internal' | 'confidential'>('internal');
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Panel title="Notes" subtitle="Edits keep the previous text in the note's history">
        {notes.length === 0 ? <EmptyState compact title="No notes yet" body="Record what you learn: availability, motivation, questions to ask. Keep notes factual and job-relevant." /> : (
          <ul className="divide-y divide-line">{notes.map((n) => <NoteRow key={n.id} n={n} canEdit={canWrite && (n.authorId === me || isAdmin)} tz={tz} />)}</ul>
        )}
      </Panel>
      {canWrite && (
        <Panel title={feedbackOnly ? 'Add feedback' : 'Add note'}>
          <form className="flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); start(async () => {
            const r = await addNote({ candidateId, body, confidentiality: conf });
            if (!r.ok) { toast({ tone: 'danger', title: 'Note not saved', body: r.error }); return; }
            setBody(''); toast({ tone: 'ok', title: 'Note added' }); router.refresh();
          }); }}>
            <label htmlFor="note-body" className="text-[12.5px] font-semibold text-secondary">Note</label>
            <Textarea id="note-body" rows={6} value={body} onChange={(e) => setBody(e.target.value)} aria-describedby="note-nudge" />
            {(() => { const f = lintFeedback(body); return f.length ? (
              <div id="note-nudge" role="status" className="rounded-lg border border-warn/25 bg-warn-bg px-3 py-2 text-[12.5px] text-secondary">
                <p className="font-bold text-warn">Make this feedback evidence-based</p>
                <ul className="mt-1 list-disc pl-5">{f.map((x, i) => <li key={i}><strong>{x.term}</strong>: {x.reason} {x.suggestion}</li>)}</ul>
              </div>) : null; })()}
            <label htmlFor="note-conf" className="text-[12.5px] font-semibold text-secondary">Confidentiality</label>
            <Select id="note-conf" value={conf} onChange={(e) => setConf(e.target.value as typeof conf)}><option value="standard">Standard</option><option value="internal">Internal</option><option value="confidential">Confidential</option></Select>
            <p className="text-[12px] text-muted">Notes may be disclosed if the person asks for their data. Confidential notes are flagged for review first.</p>
            <Button type="submit" variant="primary" loading={pending} disabled={!body.trim()}>Save note</Button>
          </form>
        </Panel>
      )}
    </div>
  );
}

function NoteRow({ n, canEdit, tz }: { n: Note; canEdit: boolean; tz: string }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(n.body);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  return (
    <li className="flex gap-3 px-4 py-3">
      <Avatar name={n.authorName ?? '?'} size={30} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-[12.5px]"><span className="font-semibold text-ink">{n.authorName ?? 'Former user'}</span><span className="text-muted">{fmtDateTime(n.createdAt, tz)}{n.version > 1 ? ` · edited ${fmtDateTime(n.updatedAt, tz)}` : ''}</span><StatusBadge tone={CONF[n.confidentiality] ?? 'neutral'} dot={false}>{n.confidentiality}</StatusBadge></p>
        {edit ? (
          <div className="mt-2 flex flex-col gap-2">
            <label htmlFor={`edit-${n.id}`} className="sr-only">Edit note</label>
            <Textarea id={`edit-${n.id}`} rows={4} value={text} onChange={(e) => setText(e.target.value)} />
            <div className="flex gap-2"><Button size="sm" variant="primary" loading={pending} onClick={() => start(async () => {
              const r = await editNote(n.id, n.version, text);
              if (!r.ok) { toast({ tone: 'danger', title: 'Note not saved', body: r.error }); return; }
              setEdit(false); router.refresh();
            })}>Save</Button><Button size="sm" onClick={() => { setEdit(false); setText(n.body); }}>Cancel</Button></div>
          </div>
        ) : <p className="mt-1 whitespace-pre-wrap text-[13.5px] text-ink">{n.body}</p>}
        {canEdit && !edit && <button className="mt-1 text-[12.5px] font-semibold text-link" onClick={() => setEdit(true)}>Edit</button>}
      </div>
    </li>
  );
}
