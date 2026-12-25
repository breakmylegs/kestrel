'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/primitives';
import { Field, Input, Select, Textarea } from '@/components/ui/fields';
import { ConfirmDialog, Modal } from '@/components/ui/overlays';
import { useRun } from '@/components/settings/use-run';
import { adoptPolicy, retainCandidate, scheduleDeletion, cancelDeletion } from '@/app/(app)/actions/settings';

export function AdoptPolicyForm() {
  const [f, set] = useState({ name: '', description: '', reviewAfterDays: 365, reminderDaysBefore: 14, action: 'review' as 'review' | 'anonymise' | 'delete' });
  const { pending, exec } = useRun();
  return (
    <form className="grid max-w-3xl gap-4 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); exec(() => adoptPolicy(f), { failTitle: 'Policy not adopted', onOk: () => set({ ...f, name: '', description: '' }) }); }}>
      <Field label="Policy name" className="sm:col-span-3">{(p) => <Input {...p} required minLength={3} maxLength={120} value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} />}</Field>
      <Field label="Basis and reasoning" help="Record why this period is appropriate for your organisation (for example your privacy notice and lawful basis)." className="sm:col-span-3">
        {(p) => <Textarea {...p} required minLength={10} value={f.description} onChange={(e) => set({ ...f, description: e.target.value })} />}
      </Field>
      <Field label="Review after (days of inactivity)">{(p) => <Input {...p} type="number" min={30} max={3650} value={f.reviewAfterDays} onChange={(e) => set({ ...f, reviewAfterDays: Number(e.target.value) })} />}</Field>
      <Field label="Remind before (days)">{(p) => <Input {...p} type="number" min={1} max={90} value={f.reminderDaysBefore} onChange={(e) => set({ ...f, reminderDaysBefore: Number(e.target.value) })} />}</Field>
      <Field label="When due" help="Review always puts people in the queue first.">{(p) => <Select {...p} value={f.action} onChange={(e) => set({ ...f, action: e.target.value as typeof f.action })}><option value="review">Review by an administrator</option><option value="anonymise">Anonymise after review</option><option value="delete">Delete after review</option></Select>}</Field>
      <div className="sm:col-span-3"><Button type="submit" variant="primary" loading={pending}>Adopt and document policy</Button></div>
    </form>
  );
}

export function QueueActions({ id, name, scheduled }: { id: string; name: string; scheduled: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const { pending, exec } = useRun();
  if (scheduled) return <Button size="sm" disabled={pending} onClick={() => exec(() => cancelDeletion(id), { failTitle: 'Not cancelled' })}>Cancel deletion</Button>;
  return (
    <div className="flex justify-end gap-2">
      <Modal open={open} onOpenChange={setOpen} title={`Keep ${name}'s data`} description="Record why the data is still needed. Their next review is set six months from today."
        trigger={<Button size="sm">Keep</Button>}
        footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={pending} disabled={reason.trim().length < 5} onClick={() => exec(() => retainCandidate(id, reason), { failTitle: 'Not saved', onOk: () => { setOpen(false); setReason(''); } })}>Keep and record reason</Button></>}>
        <Field label="Reason">{(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </Modal>
      <ConfirmDialog destructive title={`Schedule deletion of ${name}?`} confirmLabel="Schedule deletion in 7 days"
        body="The record is deleted in seven days unless the deletion is cancelled. CV files are crypto-shredded, transcripts and direct identifiers removed. Older backups keep a copy until they expire."
        onConfirm={() => new Promise<void>((res) => exec(() => scheduleDeletion(id, 7), { failTitle: 'Not scheduled', onOk: () => res() }))}
        trigger={<Button size="sm" variant="destructive">Schedule deletion</Button>} />
    </div>
  );
}
