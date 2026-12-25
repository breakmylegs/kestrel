'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Panel, Button, StatusBadge, KeyValue, AlertBanner, buttonClass } from '@/components/ui/primitives';
import { Field, Input, Select, Textarea, Switch } from '@/components/ui/fields';
import { ConfirmDialog, Modal } from '@/components/ui/overlays';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { updateCandidateAction, setDoNotContactAction, scheduleDeletionAction, cancelDeletionAction, deleteNowAction, mergeAction } from '@/app/(app)/actions/people';

type Fields = Record<string, string | null>;
type Person = { fullName: string; version: number; dataSource: string | null; lawfulBasis: string | null; noticeStatus: string; noticeSentAt: string | null; dnc: boolean; dncReason: string | null; retentionReviewDate: string | null; purgeScheduledAt: string | null; createdAt: string; updatedAt: string; current: Fields };
type Dup = { candidateId: string; fullName: string; currentEmployer: string | null; signal: string; exact: boolean; similarity?: number; record: Fields };

const FIELD_LABEL: Record<string, string> = { fullName: 'Full name', preferredName: 'Preferred name', linkedinUrl: 'LinkedIn URL', currentEmployer: 'Current employer', currentTitle: 'Current title', location: 'Location', timezone: 'Time zone', noticePeriod: 'Notice period', compensationExpectation: 'Compensation expectation', source: 'Source', ownerId: 'Owner', generalNotes: 'General notes' };

export function PrivacyTab({ candidateId, person: p, duplicates, canEdit, isAdmin, canExport, canMerge, tz }: { candidateId: string; person: Person; duplicates: Dup[]; canEdit: boolean; isAdmin: boolean; canExport: boolean; canMerge: boolean; tz: string }) {
  const [f, setF] = useState({ dataSource: p.dataSource ?? '', lawfulBasis: p.lawfulBasis ?? '', noticeStatus: p.noticeStatus });
  const [dnc, setDnc] = useState(p.dnc);
  const [reason, setReason] = useState(p.dncReason ?? '');
  const [days, setDays] = useState('7');
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const done = (r: { ok: boolean; error?: string }, ok: string) => { toast(r.ok ? { tone: 'ok', title: ok } : { tone: 'danger', title: 'Not saved', body: r.error }); router.refresh(); };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Data source and notice" subtitle="Why this data is held and whether the person has been told">
        <div className="flex flex-col gap-3 p-4">
          <Field label="Data source">{(pp) => <Input {...pp} disabled={!canEdit} value={f.dataSource} onChange={(e) => setF({ ...f, dataSource: e.target.value })} placeholder="Public LinkedIn profile, referral, application…" />}</Field>
          <Field label="Lawful basis">{(pp) => <Select {...pp} disabled={!canEdit} value={f.lawfulBasis} onChange={(e) => setF({ ...f, lawfulBasis: e.target.value })}><option value="">Not recorded</option><option value="legitimate_interests">Legitimate interests</option><option value="consent">Consent</option><option value="contract">Contract</option><option value="other">Other</option></Select>}</Field>
          <Field label="Privacy notice" help={p.noticeSentAt ? `Marked sent ${fmtDateTime(p.noticeSentAt, tz)}` : undefined}>{(pp) => <Select {...pp} disabled={!canEdit} value={f.noticeStatus} onChange={(e) => setF({ ...f, noticeStatus: e.target.value })}><option value="not_sent">Not sent yet</option><option value="sent">Sent</option><option value="acknowledged">Acknowledged</option><option value="not_required">Not required</option></Select>}</Field>
          {canEdit && <Button variant="primary" className="self-start" loading={pending} onClick={() => start(async () => done(await updateCandidateAction(candidateId, p.version, { dataSource: f.dataSource || null, lawfulBasis: (f.lawfulBasis || null) as 'consent' | null, noticeStatus: f.noticeStatus as 'sent' }), 'Privacy details saved'))}>Save</Button>}
          <KeyValue items={[['Record created', fmtDateTime(p.createdAt, tz)], ['Last updated', fmtDateTime(p.updatedAt, tz)], ['Retention review', p.retentionReviewDate ? fmtDate(p.retentionReviewDate, tz) : 'Not set: an administrator has not adopted a retention policy yet']]} />
        </div>
      </Panel>

      <Panel title="Do not contact" subtitle="Stops outreach on every job. Kept as a suppression record if the person is later deleted.">
        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-center gap-3">
            <Switch checked={dnc} disabled={!canEdit} onChange={setDnc} label="Do not contact" />
            <span className="text-[13.5px] font-semibold text-ink">{dnc ? 'Do not contact' : 'Contact permitted'}</span>
            {p.dnc && <StatusBadge tone="danger">Active</StatusBadge>}
          </div>
          {dnc && <Field label="Reason">{(pp) => <Textarea {...pp} rows={2} disabled={!canEdit} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: asked by email on 3 March" />}</Field>}
          {canEdit && dnc !== p.dnc || (canEdit && dnc && reason !== (p.dncReason ?? '')) ? (
            <Button variant={dnc ? 'destructive' : 'primary'} className="self-start" loading={pending} onClick={() => start(async () => done(await setDoNotContactAction(candidateId, dnc, reason), dnc ? 'Marked do not contact' : 'Do-not-contact removed'))}>{dnc ? 'Confirm do not contact' : 'Allow contact again'}</Button>
          ) : null}
        </div>
      </Panel>

      {(canExport || isAdmin) && (
        <Panel title="Export and deletion" subtitle="Administrators only. Every action here is written to the audit log.">
          <div className="flex flex-col gap-4 p-4">
            {canExport && (
              <div>
                <p className="text-[13.5px] font-semibold text-ink">Data export</p>
                <p className="text-[12.5px] text-muted">A ZIP with the profile, opportunities, notes, outreach, responses, calls and transcripts, AI assessments, activity and original CV files. Review notes flagged confidential before sharing it with the person.</p>
                <a href={`/api/candidates/${candidateId}/export`} className={`${buttonClass('secondary', 'sm')} mt-2`}><Icon name="download" size={16} />Download export</a>
              </div>
            )}
            {isAdmin && (
              <div className="border-t border-line pt-4">
                <p className="text-[13.5px] font-semibold text-ink">Deletion</p>
                {p.purgeScheduledAt ? (
                  <AlertBanner tone="warn" title={`Deletion scheduled for ${fmtDateTime(p.purgeScheduledAt, tz)}`} action={<Button size="sm" loading={pending} onClick={() => start(async () => done(await cancelDeletionAction(candidateId), 'Scheduled deletion cancelled'))}>Cancel</Button>}>
                    CV files will be cryptographically destroyed, transcripts and direct identifiers deleted; anonymous aggregate history is kept.
                  </AlertBanner>
                ) : (
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <Field label="Delete after">{(pp) => <Select {...pp} value={days} onChange={(e) => setDays(e.target.value)} className="!w-40"><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option></Select>}</Field>
                    <Button loading={pending} onClick={() => start(async () => done(await scheduleDeletionAction(candidateId, Number(days)), 'Deletion scheduled'))}>Schedule deletion</Button>
                  </div>
                )}
                <div className="mt-3">
                  <ConfirmDialog destructive title={`Delete ${p.fullName} now`} confirmLabel="Delete permanently" requireText={p.fullName}
                    body={<>This cannot be undone. CV files are cryptographically destroyed, transcripts, messages, notes and contact details are deleted, and only anonymous aggregate history remains. {p.dnc ? 'Because this person asked not to be contacted, a one-way hash of their identifiers is kept so they are not imported again.' : ''}</>}
                    trigger={<Button variant="destructive" icon="trash">Delete now</Button>}
                    onConfirm={async (typed) => { const r = await deleteNowAction(candidateId, typed); if (!r.ok) { toast({ tone: 'danger', title: 'Not deleted', body: r.error }); return; } toast({ tone: 'ok', title: 'Person deleted' }); router.push('/people'); }} />
                </div>
              </div>
            )}
          </div>
        </Panel>
      )}

      {canMerge && (
        <Panel title="Possible duplicates" subtitle="Exact matches share an email, phone or LinkedIn URL. Name matches are suggestions only; nothing is merged automatically.">
          {duplicates.length === 0 ? <p className="p-4 text-[13px] text-muted">No duplicates found.</p> : (
            <ul className="divide-y divide-line">
              {duplicates.map((d) => (
                <li key={d.candidateId + d.signal} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1"><Link href={`/people/${d.candidateId}`} className="text-[13.5px] font-semibold text-link hover:underline">{d.fullName}</Link><span className="block text-[12px] text-muted">{d.currentEmployer ?? 'No employer'} · {d.exact ? `same ${d.signal}` : `similar name (${Math.round((d.similarity ?? 0) * 100)}%)`}</span></span>
                  <StatusBadge tone={d.exact ? 'danger' : 'warn'}>{d.exact ? 'Exact match' : 'Possible'}</StatusBadge>
                  <MergeDialog candidateId={candidateId} current={p.current} dup={d} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}

function MergeDialog({ candidateId, current, dup }: { candidateId: string; current: Fields; dup: Dup }) {
  const keys = Object.keys(FIELD_LABEL).filter((k) => (current[k] ?? '') !== (dup.record[k] ?? '') && (current[k] || dup.record[k]));
  const [choice, setChoice] = useState<Record<string, 'survivor' | 'merged'>>(() => Object.fromEntries(keys.map((k) => [k, current[k] ? 'survivor' : 'merged'])));
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  return (
    <Modal open={open} onOpenChange={setOpen} wide title={`Merge ${dup.fullName} into this record`} description="This record is kept. Choose which value to keep for each differing field. Documents, notes, outreach, calls, activity and opportunities move across; the other record is kept as merged history."
      trigger={<Button size="sm" icon="user-check">Review merge</Button>}
      footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={pending} onClick={() => start(async () => {
        const r = await mergeAction(candidateId, dup.candidateId, choice);
        if (!r.ok) { toast({ tone: 'danger', title: 'Not merged', body: r.error }); return; }
        toast({ tone: 'ok', title: 'Records merged', body: 'An audit event and the merge details were recorded.' }); setOpen(false); router.refresh();
      })}>Merge records</Button></>}>
      {keys.length === 0 ? <p className="text-[13px] text-muted">The profile fields are identical. Merging moves the other record&rsquo;s documents, notes, outreach, calls and activity here.</p> : (
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="py-1.5">Field</th><th className="py-1.5">This record</th><th className="py-1.5">{dup.fullName}</th></tr></thead>
          <tbody className="divide-y divide-line">
            {keys.map((k) => (
              <tr key={k}>
                <th scope="row" className="py-2 pr-3 text-left font-semibold text-secondary">{FIELD_LABEL[k]}</th>
                {(['survivor', 'merged'] as const).map((side) => (
                  <td key={side} className="py-2 pr-3">
                    <label className="flex items-start gap-2"><input type="radio" name={`m-${k}`} checked={choice[k] === side} onChange={() => setChoice({ ...choice, [k]: side })} className="mt-1 accent-[var(--color-action)]" /><span className="break-words">{(side === 'survivor' ? current[k] : dup.record[k]) || <span className="text-faint">Empty</span>}</span></label>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
