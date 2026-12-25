'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Field, Input, Textarea, Select, Checkbox } from '@/components/ui/fields';
import { Button, AlertBanner } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { createJobAction, updateJobAction } from '@/app/(app)/actions/jobs';

export type JobFormValues = {
  title: string; reference: string; companyName: string; location: string; workArrangement: string; employmentType: string;
  compensationNotes: string; compensationRestricted: boolean; ownerId: string; hiringManagerId: string; hiringManagerName: string;
  targetFillDate: string; description: string; recruiterNotes: string; hiringManagerNotes: string; sellPoints: string; disqualifiers: string;
  tags: string; retentionPolicyId: string;
};

export const emptyJob: JobFormValues = {
  title: '', reference: '', companyName: '', location: '', workArrangement: '', employmentType: '', compensationNotes: '', compensationRestricted: true,
  ownerId: '', hiringManagerId: '', hiringManagerName: '', targetFillDate: '', description: '', recruiterNotes: '', hiringManagerNotes: '', sellPoints: '',
  disqualifiers: '', tags: '', retentionPolicyId: '',
};

export function JobForm({ initial, users, policies, mode, jobId, version, canSeeComp = true }: {
  initial: JobFormValues; users: { id: string; name: string; role: string }[]; policies: { id: string; name: string }[];
  mode: 'create' | 'edit'; jobId?: string; version?: number; canSeeComp?: boolean;
}) {
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [ver, setVer] = useState(version ?? 1);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const set = <K extends keyof JobFormValues>(k: K) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const hms = users.filter((u) => u.role === 'hiring_manager' || u.role === 'workspace_admin' || u.role === 'recruiter');

  function payload() {
    const n = (s: string) => (s.trim() ? s.trim() : null);
    return {
      title: v.title, reference: n(v.reference), companyName: n(v.companyName), location: n(v.location),
      workArrangement: (n(v.workArrangement) as 'remote' | 'hybrid' | 'office' | null), employmentType: (n(v.employmentType) as 'permanent' | null),
      ...(canSeeComp ? { compensationNotes: n(v.compensationNotes), compensationRestricted: v.compensationRestricted } : {}),
      ownerId: n(v.ownerId), hiringManagerId: n(v.hiringManagerId), hiringManagerName: n(v.hiringManagerName), targetFillDate: n(v.targetFillDate),
      description: n(v.description), recruiterNotes: n(v.recruiterNotes), hiringManagerNotes: n(v.hiringManagerNotes), sellPoints: n(v.sellPoints),
      disqualifiers: n(v.disqualifiers), tags: v.tags, retentionPolicyId: n(v.retentionPolicyId),
    };
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({}); setFormError(null);
    if (!v.title.trim()) { setErrors({ title: 'Enter a job title' }); return; }
    start(async () => {
      const r = mode === 'create' ? await createJobAction(payload()) : await updateJobAction(jobId!, ver, payload());
      if (!r.ok) {
        const fields = (r.detail as { fields?: Record<string, string> } | undefined)?.fields;
        if (fields) setErrors(fields);
        setFormError(r.error);
        return;
      }
      if (mode === 'create') { toast({ tone: 'ok', title: 'Job created', body: v.title }); router.push(`/jobs/${(r.data as { id: string }).id}`); }
      else { setVer((r.data as { version: number }).version); toast({ tone: 'ok', title: 'Job saved' }); router.refresh(); }
    });
  }

  const err = (k: string) => errors[k] ?? null;
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {formError && <AlertBanner tone="danger" title="The job was not saved">{formError}</AlertBanner>}

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-[13px] font-bold text-ink">Role</legend>
        <Field label="Job title" required error={err('title')} className="sm:col-span-2">{(p) => <Input {...p} value={v.title} onChange={set('title')} maxLength={200} />}</Field>
        <Field label="Client or company" error={err('companyName')}>{(p) => <Input {...p} value={v.companyName} onChange={set('companyName')} />}</Field>
        <Field label="Reference" help="Your own job code. Used to match call titles." error={err('reference')}>{(p) => <Input {...p} value={v.reference} onChange={set('reference')} />}</Field>
        <Field label="Location" error={err('location')}>{(p) => <Input {...p} value={v.location} onChange={set('location')} />}</Field>
        <Field label="Work arrangement">{(p) => (
          <Select {...p} value={v.workArrangement} onChange={set('workArrangement')}><option value="">Not stated</option><option value="remote">Remote</option><option value="hybrid">Hybrid</option><option value="office">Office</option></Select>
        )}</Field>
        <Field label="Employment type">{(p) => (
          <Select {...p} value={v.employmentType} onChange={set('employmentType')}><option value="">Not stated</option><option value="permanent">Permanent</option><option value="contract">Contract</option><option value="fixed_term">Fixed term</option><option value="part_time">Part time</option></Select>
        )}</Field>
        <Field label="Target fill date" error={err('targetFillDate')}>{(p) => <Input {...p} type="date" value={v.targetFillDate} onChange={set('targetFillDate')} />}</Field>
        <Field label="Tags" help="Comma separated, for example: Azure, Leadership">{(p) => <Input {...p} value={v.tags} onChange={set('tags')} />}</Field>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-[13px] font-bold text-ink">People</legend>
        <Field label="Owner (recruiter)">{(p) => (
          <Select {...p} value={v.ownerId} onChange={set('ownerId')}><option value="">{mode === 'create' ? 'Me' : 'Unassigned'}</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
        )}</Field>
        <Field label="Hiring manager (workspace user)" help="A hiring-manager user can then see this job and its candidates.">{(p) => (
          <Select {...p} value={v.hiringManagerId} onChange={set('hiringManagerId')}><option value="">None</option>{hms.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
        )}</Field>
        <Field label="Hiring manager name" help="When the hiring manager has no account." className="sm:col-span-2">{(p) => <Input {...p} value={v.hiringManagerName} onChange={set('hiringManagerName')} />}</Field>
      </fieldset>

      {canSeeComp && (
        <fieldset className="grid gap-3">
          <legend className="mb-2 text-[13px] font-bold text-ink">Compensation</legend>
          <Field label="Compensation notes">{(p) => <Textarea {...p} value={v.compensationNotes} onChange={set('compensationNotes')} rows={2} />}</Field>
          <Checkbox label="Restrict compensation notes to recruiters and administrators" checked={v.compensationRestricted} onChange={(e) => setV((x) => ({ ...x, compensationRestricted: e.target.checked }))} />
        </fieldset>
      )}

      <fieldset className="grid gap-4">
        <legend className="mb-2 text-[13px] font-bold text-ink">Brief (kept as separate sources)</legend>
        <Field label="Original job description" help="Kept verbatim as one source. AI may suggest criteria from it; you confirm them.">{(p) => <Textarea {...p} value={v.description} onChange={set('description')} rows={7} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Recruiter briefing notes">{(p) => <Textarea {...p} value={v.recruiterNotes} onChange={set('recruiterNotes')} rows={4} />}</Field>
          <Field label="Hiring-manager notes">{(p) => <Textarea {...p} value={v.hiringManagerNotes} onChange={set('hiringManagerNotes')} rows={4} />}</Field>
        </div>
        <Field label="Sell points" help="Why someone would want this role. Used in outreach drafts.">{(p) => <Textarea {...p} value={v.sellPoints} onChange={set('sellPoints')} rows={3} />}</Field>
        <Field label="Disqualifying constraints" help="Must be lawful and job-relevant, such as a required right to work or a security clearance. Never age, health, family status, nationality or other protected characteristics.">{(p) => <Textarea {...p} value={v.disqualifiers} onChange={set('disqualifiers')} rows={2} />}</Field>
      </fieldset>

      {policies.length > 0 && (
        <Field label="Retention policy" help="Leave as the workspace default unless this job has its own documented policy.">{(p) => (
          <Select {...p} value={v.retentionPolicyId} onChange={set('retentionPolicyId')}><option value="">Workspace default</option>{policies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
        )}</Field>
      )}

      <div className="sticky bottom-16 flex justify-end gap-2 border-t border-line bg-canvas/95 py-3 md:bottom-0">
        <Button type="button" variant="secondary" onClick={() => router.back()}>Cancel</Button>
        <Button type="submit" variant="primary" loading={pending} icon="check">{mode === 'create' ? 'Create job' : 'Save changes'}</Button>
      </div>
    </form>
  );
}
