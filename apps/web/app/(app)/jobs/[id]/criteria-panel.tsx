'use client';
import { useState, useTransition, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Panel, Button, StatusBadge, AiBanner, AlertBanner, EmptyState, cx } from '@/components/ui/primitives';
import { Input, Textarea, Select, Switch } from '@/components/ui/fields';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { addCriterionAction, updateCriterionAction, reviewProposalAction, requestCriteriaAction } from '@/app/(app)/actions/jobs';

export type CriterionView = { id: string; key: string; name: string; description: string | null; requirement: 'required' | 'preferred'; weight: number; evidenceGuidance: string | null; active: boolean; status: 'proposed' | 'confirmed'; origin: string; updatedAt: string };
export type ProposalAnalysis = { id: string; status: string; createdAt: string; errorText: string | null; model: string | null; ambiguities: string[]; conflicts: string[]; questions: string[]; excluded: string[] };

type Draft = { name: string; description: string; requirement: 'required' | 'preferred'; weight: number; evidenceGuidance: string };
const toDraft = (c?: CriterionView): Draft => ({ name: c?.name ?? '', description: c?.description ?? '', requirement: c?.requirement ?? 'required', weight: c?.weight ?? 3, evidenceGuidance: c?.evidenceGuidance ?? '' });

function CriterionEditor({ value, onChange, idPrefix }: { value: Draft; onChange: (d: Draft) => void; idPrefix: string }) {
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-2.5 sm:grid-cols-[1fr_140px_110px]">
      <label className="flex flex-col gap-1 text-[12px] font-semibold text-secondary sm:col-span-1">Name<Input id={`${idPrefix}-name`} value={value.name} onChange={(e) => set('name', e.target.value)} maxLength={160} /></label>
      <label className="flex flex-col gap-1 text-[12px] font-semibold text-secondary">Type
        <Select value={value.requirement} onChange={(e) => set('requirement', e.target.value as Draft['requirement'])}><option value="required">Required</option><option value="preferred">Preferred</option></Select>
      </label>
      <label className="flex flex-col gap-1 text-[12px] font-semibold text-secondary" title="Recruiter-authored weight used for evidence coverage">Weight (1 to 5)
        <Select value={value.weight} onChange={(e) => set('weight', Number(e.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
      </label>
      <label className="flex flex-col gap-1 text-[12px] font-semibold text-secondary sm:col-span-3">Description<Textarea rows={2} className="min-h-0" value={value.description} onChange={(e) => set('description', e.target.value)} /></label>
      <label className="flex flex-col gap-1 text-[12px] font-semibold text-secondary sm:col-span-3">Evidence guidance<Input value={value.evidenceGuidance} onChange={(e) => set('evidenceGuidance', e.target.value)} placeholder="What counts as evidence, for example: led a team of five or more" /></label>
    </div>
  );
}

export function CriteriaPanel({ jobId, criteria, analysis, canEdit, canRunAi, aiAvailable, aiReason, hasSources }: {
  jobId: string; criteria: CriterionView[]; analysis: ProposalAnalysis | null; canEdit: boolean; canRunAi: boolean; aiAvailable: boolean; aiReason: string | null; hasSources: boolean;
}) {
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(toDraft());
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const toast = useToast();
  const confirmed = criteria.filter((c) => c.status === 'confirmed');
  const proposed = criteria.filter((c) => c.status === 'proposed');
  const waiting = analysis && (analysis.status === 'queued' || analysis.status === 'running');

  // While the AI request is queued, refresh every few seconds so the suggestions appear without a manual reload.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [waiting, router]);

  const act = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, after?: () => void) => start(async () => {
    setError(null);
    const r = await fn();
    if (!r.ok) { setError(r.error ?? 'Not saved.'); toast({ tone: 'danger', title: 'Not saved', body: r.error }); return; }
    if (r.message) toast({ tone: 'ok', title: r.message });
    after?.();
    router.refresh();
  });

  const totalWeight = confirmed.filter((c) => c.active).reduce((n, c) => n + c.weight, 0);

  return (
    <Panel id="criteria" title="Assessment criteria" subtitle={`${confirmed.filter((c) => c.active).length} active, total weight ${totalWeight}. Only confirmed, active criteria are used for evidence coverage.`}
      actions={canRunAi && (
        <Button variant="ai" size="sm" icon="sparkles" loading={pending && !editing && !adding} disabled={!aiAvailable || !hasSources || !!waiting}
          title={!aiAvailable ? aiReason ?? undefined : !hasSources ? 'Add a job description or notes first' : undefined}
          onClick={() => act(() => requestCriteriaAction(jobId))}>
          {waiting ? 'Structuring…' : 'Structure criteria with AI'}
        </Button>
      )}>
      <div className="flex flex-col gap-3 p-4">
        {canRunAi && !aiAvailable && aiReason && <p className="text-[12.5px] text-muted"><Icon name="info" size={14} className="mr-1 inline align-[-2px]" />{aiReason}</p>}
        {error && <AlertBanner tone="danger" title="Change not saved">{error}</AlertBanner>}

        {confirmed.length === 0 && proposed.length === 0 && !adding && (
          <EmptyState compact title="No criteria yet" body="Criteria are what evidence is checked against. Add them yourself, or ask AI to suggest some from the brief and confirm each one."
            action={canEdit && <Button size="sm" variant="primary" icon="plus" onClick={() => { setAdding(true); setDraft(toDraft()); }}>Add criterion</Button>} />
        )}

        {confirmed.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {confirmed.map((c) => (
              <li key={c.id} className={cx('px-3 py-2.5', !c.active && 'opacity-60')}>
                {editing === c.id ? (
                  <div className="flex flex-col gap-2.5">
                    <CriterionEditor value={draft} onChange={setDraft} idPrefix={c.id} />
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="quiet" onClick={() => setEditing(null)}>Cancel</Button>
                      <Button size="sm" variant="primary" loading={pending} onClick={() => act(() => updateCriterionAction(jobId, c.id, { ...draft, description: draft.description || null, evidenceGuidance: draft.evidenceGuidance || null }), () => setEditing(null))}>Save criterion</Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 rounded-md bg-subtle px-1.5 py-0.5 font-mono text-[11px] font-semibold text-secondary" title="Stable criterion ID">{c.key}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-semibold text-ink">{c.name}</p>
                      {c.description && <p className="text-[12.5px] text-muted">{c.description}</p>}
                      {c.evidenceGuidance && <p className="mt-0.5 text-[12px] text-secondary"><span className="font-semibold">Evidence:</span> {c.evidenceGuidance}</p>}
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                        <StatusBadge tone={c.requirement === 'required' ? 'brand' : 'neutral'} dot={false}>{c.requirement === 'required' ? 'Required' : 'Preferred'}</StatusBadge>
                        <span>Weight {c.weight}</span>{c.origin === 'ai_proposal' && <span>Suggested by AI, confirmed by a recruiter</span>}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-2">
                        <Switch checked={c.active} label={`${c.active ? 'Deactivate' : 'Activate'} ${c.name}`} disabled={pending} onChange={(v) => act(() => updateCriterionAction(jobId, c.id, { active: v }))} />
                        <button className="grid size-8 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-ink" aria-label={`Edit ${c.name}`} onClick={() => { setEditing(c.id); setDraft(toDraft(c)); }}><Icon name="edit" size={16} /></button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {canEdit && (adding ? (
          <div className="rounded-lg border border-line bg-subtle p-3">
            <CriterionEditor value={draft} onChange={setDraft} idPrefix="new" />
            <div className="mt-2.5 flex justify-end gap-2">
              <Button size="sm" variant="quiet" onClick={() => setAdding(false)}>Cancel</Button>
              <Button size="sm" variant="primary" loading={pending} disabled={!draft.name.trim()} onClick={() => act(() => addCriterionAction(jobId, { ...draft, description: draft.description || null, evidenceGuidance: draft.evidenceGuidance || null }), () => setAdding(false))}>Add criterion</Button>
            </div>
          </div>
        ) : (confirmed.length > 0 || proposed.length > 0) && <div><Button size="sm" variant="secondary" icon="plus" onClick={() => { setAdding(true); setDraft(toDraft()); }}>Add criterion</Button></div>)}

        {(proposed.length > 0 || analysis) && (
          <div className="mt-1 flex flex-col gap-3 border-t border-line pt-4">
            <AiBanner extra="Suggested criteria are not used until you confirm them." />
            {analysis?.status === 'failed' && <AlertBanner tone="warn" title="The AI suggestion failed">{analysis.errorText ?? 'Try again later.'} Your existing criteria are unchanged.</AlertBanner>}
            {waiting && <p className="flex items-center gap-2 text-[13px] text-muted"><span className="size-3.5 animate-spin rounded-full border-2 border-action border-r-transparent" aria-hidden />AI is reading the brief. Suggestions appear here when ready.</p>}
            {proposed.length > 0 && (
              <div>
                <h3 className="mb-2 text-[13px] font-bold text-ink">Suggested criteria awaiting your decision ({proposed.length})</h3>
                <ul className="flex flex-col gap-2">
                  {proposed.map((c) => <Proposal key={c.id} c={c} canEdit={canEdit} pending={pending} onDecide={(d, edits) => act(() => reviewProposalAction(jobId, c.id, d, edits))} />)}
                </ul>
              </div>
            )}
            {analysis?.status === 'succeeded' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Notes title="Questions to resolve" items={analysis.questions} />
                <Notes title="Ambiguities" items={analysis.ambiguities} />
                <Notes title="Conflicts between the description and notes" items={analysis.conflicts} />
                <Notes title="Preferences not turned into criteria" items={analysis.excluded} tone="warn" help="These looked unlawful or not job-relevant, so AI did not propose them." />
              </div>
            )}
            {analysis && <p className="text-[11.5px] text-muted">Suggestion requested {new Date(analysis.createdAt).toLocaleString('en-GB')}{analysis.model ? ` · model ${analysis.model}` : ''}</p>}
          </div>
        )}
      </div>
    </Panel>
  );
}

function Proposal({ c, canEdit, pending, onDecide }: { c: CriterionView; canEdit: boolean; pending: boolean; onDecide: (d: 'confirm' | 'reject', edits?: Partial<Draft>) => void }) {
  const [edit, setEdit] = useState(false);
  const [d, setD] = useState<Draft>(toDraft(c));
  return (
    <li className="rounded-lg border border-brand-200 bg-ai-bg p-3 dark:border-brand-800">
      {edit ? <CriterionEditor value={d} onChange={setD} idPrefix={c.id} /> : (
        <div>
          <p className="text-[13.5px] font-semibold text-ink">{c.name} <span className="ml-1 text-[11.5px] font-normal text-muted">{c.requirement === 'required' ? 'Required' : 'Preferred'} · suggested weight {c.weight}</span></p>
          {c.description && <p className="text-[12.5px] text-secondary">{c.description}</p>}
          {c.evidenceGuidance && <p className="mt-0.5 text-[12px] text-muted">Evidence: {c.evidenceGuidance}</p>}
        </div>
      )}
      {canEdit && (
        <div className="mt-2.5 flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="quiet" disabled={pending} onClick={() => onDecide('reject')}>Reject</Button>
          {!edit && <Button size="sm" variant="secondary" icon="edit" onClick={() => setEdit(true)}>Edit first</Button>}
          <Button size="sm" variant="primary" icon="check" loading={pending} onClick={() => onDecide('confirm', edit ? { ...d, description: d.description || null, evidenceGuidance: d.evidenceGuidance || null } as Partial<Draft> : undefined)}>{edit ? 'Confirm edited' : 'Confirm'}</Button>
        </div>
      )}
    </li>
  );
}

function Notes({ title, items, tone, help }: { title: string; items: string[]; tone?: 'warn'; help?: string }) {
  if (!items.length) return null;
  return (
    <div className={cx('rounded-lg border p-3', tone === 'warn' ? 'border-warn/25 bg-warn-bg' : 'border-line bg-surface')}>
      <p className="text-[12.5px] font-bold text-ink">{title}</p>
      {help && <p className="text-[11.5px] text-muted">{help}</p>}
      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12.5px] text-secondary">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  );
}
