'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Panel, StatusBadge, EmptyState, Button } from '@/components/ui/primitives';
import { Select } from '@/components/ui/fields';
import { Modal } from '@/components/ui/overlays';
import { useToast } from '@/components/ui/toast';
import { contact, CONTACT, dueLabel, ago } from '@/lib/format';
import { setContactStatusAction, linkToJobAction } from '@/app/(app)/actions/people';

export type Opp = { id: string; jobId: string; jobTitle: string; company: string | null; stage: string; stageKind: string; contactStatus: string; priority: string; nextAction: string | null; nextActionDue: string | null; ai: string; review: string; outcome: string | null; outcomeReason: string | null; lastActivity: string };

const AI_LABEL: Record<string, string> = { none: 'Not assessed', queued: 'Assessment queued', complete: 'Assessed', failed: 'Assessment failed' };
const REVIEW_LABEL: Record<string, string> = { not_started: 'Human review not started', in_progress: 'Human review in progress', complete: 'Review complete' };

export function OpportunitiesTab({ candidateId, opps, jobs, canWrite, canRecord, tz }: { candidateId: string; opps: Opp[]; jobs: { id: string; title: string }[]; canWrite: boolean; canRecord: boolean; tz: string }) {
  return (
    <Panel title="Opportunities" subtitle="Stage and contact status are tracked separately for each job" actions={canWrite && <AddToJob candidateId={candidateId} jobs={jobs.filter((j) => !opps.some((o) => o.jobId === j.id))} compact />}>
      {opps.length === 0 ? <EmptyState compact title="Not on any job" body="Add this person to a job to start tracking stage, contact status and evidence." /> : (
        <ul className="divide-y divide-line">
          {opps.map((o) => <OppRow key={o.id} candidateId={candidateId} o={o} canRecord={canRecord} tz={tz} />)}
        </ul>
      )}
    </Panel>
  );
}

function OppRow({ candidateId, o, canRecord, tz }: { candidateId: string; o: Opp; canRecord: boolean; tz: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const d = dueLabel(o.nextActionDue, tz);
  return (
    <li className="grid gap-3 px-4 py-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <Link href={`/jobs/${o.jobId}`} className="text-[14px] font-bold text-ink hover:underline">{o.jobTitle}</Link>
        <p className="text-[12.5px] text-muted">{o.company ?? 'No company'} · Stage <span className="font-semibold text-secondary">{o.stage}</span>{o.priority !== 'normal' ? ` · ${o.priority} priority` : ''}</p>
        {o.outcome && <p className="mt-1 text-[12.5px] text-secondary">Outcome: <strong>{o.outcome}</strong>{o.outcomeReason ? ` (${o.outcomeReason})` : ''}</p>}
        <p className="mt-1 text-[12px] text-muted">Last activity {ago(o.lastActivity)}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-bold uppercase tracking-wide text-muted">Contact status</span>
        {canRecord ? (
          <Select aria-label={`Contact status for ${o.jobTitle}`} value={o.contactStatus} disabled={pending} className="!h-8 text-[13px]"
            onChange={(e) => { const v = e.target.value; start(async () => { const r = await setContactStatusAction(o.id, v as 'contacted', candidateId); if (!r.ok) toast({ tone: 'danger', title: 'Status not changed', body: r.error }); router.refresh(); }); }}>
            {Object.entries(CONTACT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        ) : <StatusBadge tone={contact(o.contactStatus).tone}>{contact(o.contactStatus).label}</StatusBadge>}
        <span className="text-[12px] text-muted">Next: {o.nextAction ? `${o.nextAction} · ${d.text}` : 'none set'}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-bold uppercase tracking-wide text-muted">Evidence</span>
        <span className="flex flex-wrap gap-1.5">
          <StatusBadge tone={o.ai === 'complete' ? 'ai' : o.ai === 'failed' ? 'warn' : 'neutral'}>{AI_LABEL[o.ai] ?? o.ai}</StatusBadge>
          <StatusBadge tone={o.review === 'complete' ? 'ok' : o.ai === 'complete' ? 'warn' : 'neutral'}>{REVIEW_LABEL[o.review] ?? o.review}</StatusBadge>
        </span>
        <Link href={`/people/${candidateId}?opp=${o.id}#evidence`} className="text-[12.5px] font-semibold text-link">Open evidence review</Link>
      </div>
    </li>
  );
}

export function AddToJob({ candidateId, jobs, compact }: { candidateId: string; jobs: { id: string; title: string }[]; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [jobId, setJobId] = useState('');
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  return (
    <Modal open={open} onOpenChange={setOpen} title="Add to job" description="Creates an opportunity at the first stage of the job's pipeline."
      trigger={<Button size={compact ? 'sm' : 'md'} icon="plus">Add to job</Button>}
      footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" disabled={!jobId} loading={pending} onClick={() => start(async () => {
        const r = await linkToJobAction([candidateId], jobId);
        if (!r.ok) { toast({ tone: 'danger', title: 'Not added', body: r.error }); return; }
        toast({ tone: 'ok', title: r.data!.created ? 'Added to the job' : 'Already on this job' }); setOpen(false); router.refresh();
      })}>Add to job</Button></>}>
      {jobs.length === 0 ? <p className="text-[13px] text-muted">There are no other open jobs. Create a job first.</p> : (
        <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-secondary">Job
          <Select value={jobId} onChange={(e) => setJobId(e.target.value)}><option value="">Choose a job</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}</Select>
        </label>
      )}
    </Modal>
  );
}
