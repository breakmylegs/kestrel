'use client';
import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AiBanner, Button, Panel, StatusBadge, EmptyState, AlertBanner, cx } from '@/components/ui/primitives';
import { Textarea, Select } from '@/components/ui/fields';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { EVIDENCE } from '@/lib/format';
import { requestCvAssessmentAction, reviewItemAction, completeReviewAction } from '@/app/(app)/actions/people';

export type EvidenceOutput = {
  summary: string; recommendation: 'strong_evidence' | 'possible' | 'weak_evidence' | 'insufficient_evidence'; confidence: 'high' | 'medium' | 'low';
  criteria: { criterion_id: string; status: string; reasoning: string; evidence: { source: string; document_id: string; locator: string; excerpt: string }[]; follow_up_question: string }[];
  strengths: string[]; gaps: string[]; possible_contradictions: string[]; questions_for_screen: string[]; limitations: string[];
};
type Review = { id: string; itemPath: string; verdict: string; comment: string | null; addedEvidence: string | null; reviewerName: string | null; createdAt: string };
export type EvidenceData = {
  candidateId: string; candidateJobId: string; jobTitle: string; company: string | null;
  availability: { available: boolean; reason: string | null }; criteriaCount: number; hasCv: boolean;
  versions: { id: string; version: number; status: string; createdAt: string }[];
  analysis: null | {
    id: string; version: number; status: string; provider: string; model: string | null; coverage: number | null; errorText: string | null; createdAt: string; finishedAt: string | null;
    inputCategories: string[]; humanReviewStatus: string; humanConclusion: string | null; humanConclusionAt: string | null;
    criteria: { key: string; name: string; requirement: string; weight: number }[]; output: EvidenceOutput | null; reviews: Review[];
  };
  canRun: boolean; canReview: boolean;
};

const REC_LABEL: Record<string, string> = { strong_evidence: 'Strong evidence', possible: 'Some evidence, with areas to clarify', weak_evidence: 'Weak evidence', insufficient_evidence: 'Insufficient evidence' };
const VERDICT: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'info' }> = { confirmed: { label: 'Confirmed', tone: 'ok' }, challenged: { label: 'Challenged', tone: 'warn' }, incorrect: { label: 'Marked incorrect', tone: 'danger' }, evidence_added: { label: 'Evidence added', tone: 'info' } };

/** "page 2, paragraph 4" → CV anchor #p2-4. */
function locatorHref(candidateId: string, ev: { source: string; document_id: string; locator: string }) {
  if (ev.source !== 'cv') return null;
  const m = ev.locator.match(/page\s*(\d+)\D+paragraph\s*(\d+)/i);
  return `/people/${candidateId}?tab=cvs&doc=${encodeURIComponent(ev.document_id)}${m ? `#p${m[1]}-${m[2]}` : ''}`;
}

function CoverageRing({ value }: { value: number }) {
  const r = 42, c = 2 * Math.PI * r;
  return (
    <figure className="relative m-0 grid size-[112px] shrink-0 place-items-center" aria-label={`${value}% evidence coverage`}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--color-line)" strokeWidth="9" />
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--color-action)" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(value / 100) * c} ${c}`} />
      </svg>
      <figcaption className="text-center"><span className="block text-[24px] font-extrabold leading-none tabular text-ink">{value}%</span><span className="mt-0.5 block text-[10.5px] font-semibold text-muted">evidence coverage</span></figcaption>
    </figure>
  );
}

export function EvidenceReview({ data }: { data: EvidenceData }) {
  const a = data.analysis;
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const busy = a && (a.status === 'queued' || a.status === 'running');

  // Poll while the worker runs the assessment.
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [busy, router]);

  const runBlock = !data.availability.available ? data.availability.reason : !data.criteriaCount ? 'Confirm at least one job criterion first.' : !data.hasCv ? 'Upload a CV with readable text first.' : null;
  const run = () => start(async () => {
    const r = await requestCvAssessmentAction(data.candidateJobId, data.candidateId);
    if (!r.ok) toast({ tone: 'danger', title: 'Assessment not started', body: r.error });
    else { toast({ tone: 'info', title: 'Assessment queued', body: 'It usually takes under a minute. The CRM keeps working meanwhile.' }); router.refresh(); }
  });

  const header = (
    <div className="flex flex-wrap items-center gap-2">
      {a?.status === 'succeeded' && <StatusBadge tone={a.humanReviewStatus === 'complete' ? 'ok' : 'warn'}>{a.humanReviewStatus === 'complete' ? 'Review complete' : 'Human review needed'}</StatusBadge>}
      {data.versions.length > 1 && (
        <Select aria-label="Assessment version" value={a?.id} onChange={(e) => router.push(`/people/${data.candidateId}?opp=${data.candidateJobId}&analysis=${e.target.value}`)} className="!h-8 !w-auto text-[12.5px]">
          {data.versions.map((v) => <option key={v.id} value={v.id}>Version {v.version} · {v.status}</option>)}
        </Select>
      )}
      {data.canRun && <Button size="sm" variant="ai" icon="sparkles" onClick={run} loading={pending} disabled={!!runBlock || !!busy} title={runBlock ?? undefined}>{a ? 'Re-run assessment' : 'Run assessment'}</Button>}
    </div>
  );

  return (
    <Panel id="evidence" title={`${data.jobTitle}${data.company ? ` · ${data.company}` : ''}`} subtitle="AI-assisted evidence review against confirmed criteria" actions={header} className="border-brand-200 dark:border-brand-800">
      <div className="flex flex-col gap-4 p-4">
        <AiBanner extra="The model has not ranked, rejected or progressed this person." />
        {runBlock && data.canRun && !a && <p className="text-[13px] text-muted">{runBlock}</p>}
        {!a && <EmptyState compact title="No assessment yet" body="Run an assessment to compare the CV with this job's confirmed criteria. Every finding will link to the CV text it relies on." />}
        {busy && <div role="status" aria-live="polite" className="flex items-center gap-3 rounded-lg border border-line bg-subtle p-3 text-[13px] text-secondary"><span className="size-4 animate-spin rounded-full border-2 border-action border-r-transparent" />Assessment {a!.status === 'queued' ? 'queued' : 'running'}. This page refreshes on its own.</div>}
        {a?.status === 'failed' && <AlertBanner tone="warn" title="The assessment did not complete">{a.errorText ?? 'The AI provider returned an error.'} Nothing else changed; you can review manually or try again.</AlertBanner>}
        {a?.status === 'succeeded' && a.output && <Findings data={data} a={a} out={a.output} />}
      </div>
    </Panel>
  );
}

function Findings({ data, a, out }: { data: EvidenceData; a: NonNullable<EvidenceData['analysis']>; out: EvidenceOutput }) {
  const counts = { met: 0, partially_met: 0, not_evidenced: 0, contradictory: 0 } as Record<string, number>;
  const rows = a.criteria.map((c) => {
    const f = out.criteria.find((x) => x.criterion_id === c.key);
    const status = f?.status ?? 'not_evidenced';
    counts[status] = (counts[status] ?? 0) + 1;
    return { c, f, status };
  });
  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        {a.coverage !== null && <CoverageRing value={a.coverage} />}
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold text-muted">{REC_LABEL[out.recommendation] ?? out.recommendation} · {out.confidence} confidence in this summary</p>
          <p className="mt-1 text-[13.5px] text-secondary">{out.summary}</p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <Count n={counts.met ?? 0} label="criteria met" tone="text-ok" />
            <Count n={counts.partially_met ?? 0} label="partial" tone="text-warn" />
            <Count n={(counts.not_evidenced ?? 0) + (counts.contradictory ?? 0)} label="not evidenced or contradictory" tone="text-secondary" />
          </div>
        </div>
      </div>
      <p className="text-[11.5px] text-muted">Evidence coverage is calculated by the application from your criterion weights and the statuses below. It is not a suitability score.</p>

      <ol className="divide-y divide-line rounded-xl border border-line" aria-label="Criterion findings">
        {rows.map(({ c, f, status }) => <FindingRow key={c.key} data={data} a={a} criterion={c} finding={f} status={status} />)}
      </ol>

      {[['Strengths', out.strengths], ['Gaps', out.gaps], ['Possible contradictions', out.possible_contradictions], ['Questions for the screen', out.questions_for_screen], ['Limitations', out.limitations]].some(([, l]) => (l as string[]).length) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {([['Strengths', out.strengths], ['Gaps', out.gaps], ['Possible contradictions', out.possible_contradictions], ['Questions for the screen', out.questions_for_screen], ['Limitations', out.limitations]] as [string, string[]][]).filter(([, l]) => l.length).map(([t, l]) => (
            <div key={t} className="rounded-lg border border-line p-3"><p className="text-[12.5px] font-bold text-ink">{t}</p><ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12.5px] text-secondary">{l.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
          ))}
        </div>
      )}

      <Conclusion data={data} a={a} />
      <p className="border-t border-line pt-3 text-[11.5px] text-muted">
        Assessment v{a.version} · {a.provider === 'litellm' ? 'LiteLLM gateway' : a.provider}{a.model ? ` · ${a.model}` : ''} · source text minimised · sent: {a.inputCategories.join('; ') || 'not recorded'}
      </p>
    </>
  );
}

function Count({ n, label, tone }: { n: number; label: string; tone: string }) {
  return <div className="rounded-lg border border-line px-3 py-2"><span className={cx('block text-[18px] font-extrabold tabular', tone)}>{n}</span><span className="text-[11.5px] text-muted">{label}</span></div>;
}

function FindingRow({ data, a, criterion, finding, status }: { data: EvidenceData; a: NonNullable<EvidenceData['analysis']>; criterion: { key: string; name: string; requirement: string; weight: number }; finding?: EvidenceOutput['criteria'][number]; status: string }) {
  const path = `criteria[${criterion.key}]`;
  const reviews = a.reviews.filter((r) => r.itemPath === path);
  const [mode, setMode] = useState<null | 'challenged' | 'incorrect' | 'evidence_added'>(null);
  const [text, setText] = useState('');
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const ev = EVIDENCE[status] ?? EVIDENCE.not_evidenced!;
  const submit = (verdict: 'confirmed' | 'challenged' | 'incorrect' | 'evidence_added') => start(async () => {
    const r = await reviewItemAction(a.id, path, verdict, verdict === 'evidence_added' ? 'Evidence added by reviewer' : text, verdict === 'evidence_added' ? text : undefined);
    if (!r.ok) { toast({ tone: 'danger', title: 'Review not saved', body: r.error }); return; }
    setMode(null); setText(''); router.refresh();
  });
  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <span className={cx('mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg', status === 'met' ? 'bg-ok-bg text-ok' : status === 'partially_met' ? 'bg-warn-bg text-warn' : status === 'contradictory' ? 'bg-danger-bg text-danger' : 'bg-subtle text-muted')}>
          <Icon name={status === 'met' ? 'check' : status === 'partially_met' || status === 'contradictory' ? 'alert' : 'minus'} size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[13.5px] font-bold text-ink">{criterion.name}</p>
            <span className="text-[11.5px] text-muted">{criterion.key} · {criterion.requirement} · weight {criterion.weight}</span>
            <StatusBadge tone={ev.tone} className="ml-auto">{ev.label}</StatusBadge>
          </div>
          {finding?.reasoning && <p className="mt-1 text-[13px] text-secondary">{finding.reasoning}</p>}
          {finding?.evidence.length ? (
            <ul className="mt-2 space-y-1.5">
              {finding.evidence.map((e, i) => {
                const href = locatorHref(data.candidateId, e);
                return (
                  <li key={i} className={cx('flex gap-2 rounded-md border px-3 py-1.5', (e as { verified?: boolean }).verified === false ? 'border-warn/30 bg-warn-bg' : 'border-line bg-subtle')}>
                    <span aria-hidden className={cx('mt-1.5 size-1.5 shrink-0 rounded-full', (e as { verified?: boolean }).verified === false ? 'bg-warn' : 'bg-evidence')} />
                    <span className="min-w-0"><q className="text-[12.5px] text-ink">{e.excerpt}</q>
                    {(e as { verified?: boolean }).verified === false && <span className="mt-0.5 block text-[11.5px] font-semibold text-warn">This quote was not found word for word in the CV text. Check the CV before relying on it.</span>}
                    <span className="mt-0.5 block text-[11.5px] font-semibold">{href ? <Link href={href} className="text-link hover:underline">{e.source.toUpperCase()} · {e.locator}</Link> : <span className="text-muted">{e.source} · {e.locator}</span>}</span></span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="mt-1 text-[12.5px] text-muted">No supporting excerpt in the CV.</p>}
          {finding?.follow_up_question && <p className="mt-1.5 text-[12.5px]"><span className="font-semibold text-link">Ask at next conversation:</span> <span className="text-secondary">{finding.follow_up_question}</span></p>}
          {reviews.length > 0 && (
            <ul className="mt-2 space-y-1">
              {reviews.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2 text-[12px]"><StatusBadge tone={VERDICT[r.verdict]?.tone ?? 'info'}>{VERDICT[r.verdict]?.label ?? r.verdict}</StatusBadge><span className="text-secondary">{r.addedEvidence ?? r.comment}</span><span className="text-faint">{r.reviewerName}</span></li>)}
            </ul>
          )}
          {data.canReview && !mode && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button size="sm" variant="quiet" icon="check" loading={pending} onClick={() => submit('confirmed')}>Confirm</Button>
              <Button size="sm" variant="quiet" icon="edit" onClick={() => setMode('challenged')}>Challenge finding</Button>
              <Button size="sm" variant="quiet" icon="close" onClick={() => setMode('incorrect')}>Mark incorrect</Button>
              <Button size="sm" variant="quiet" icon="plus" onClick={() => setMode('evidence_added')}>Add evidence</Button>
            </div>
          )}
          {mode && (
            <div className="mt-2 flex flex-col gap-2">
              <label className="text-[12px] font-semibold text-secondary" htmlFor={`rv-${criterion.key}`}>{mode === 'evidence_added' ? 'Evidence the AI missed (quote or describe the source)' : 'Why? (kept with the assessment)'}</label>
              <Textarea id={`rv-${criterion.key}`} rows={2} value={text} onChange={(e) => setText(e.target.value)} />
              <div className="flex gap-2"><Button size="sm" variant="primary" loading={pending} disabled={!text.trim()} onClick={() => submit(mode)}>Save</Button><Button size="sm" onClick={() => setMode(null)}>Cancel</Button></div>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

function Conclusion({ data, a }: { data: EvidenceData; a: NonNullable<EvidenceData['analysis']> }) {
  const [text, setText] = useState(a.humanConclusion ?? '');
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  return (
    <section aria-labelledby="hc-title" className="rounded-xl border border-line bg-subtle p-4">
      <h3 id="hc-title" className="text-[13.5px] font-bold text-ink">Your conclusion</h3>
      <p className="text-[12px] text-muted">Recorded separately from the AI output. It does not change the stage or contact status; move the candidate yourself if you decide to.</p>
      {a.humanReviewStatus === 'complete' && a.humanConclusion && <p className="mt-2 rounded-md bg-surface p-2.5 text-[13px] text-ink">{a.humanConclusion}</p>}
      {data.canReview && (
        <div className="mt-2 flex flex-col gap-2">
          <label htmlFor="hc" className="sr-only">Your conclusion</label>
          <Textarea id="hc" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: worth a recruiter screen; confirm team size and commercial ownership." />
          <Button variant="primary" icon="check" className="self-end" loading={pending} disabled={text.trim().length < 3} onClick={() => start(async () => {
            const r = await completeReviewAction(a.id, text, data.candidateId);
            if (!r.ok) toast({ tone: 'danger', title: 'Review not completed', body: r.error }); else { toast({ tone: 'ok', title: 'Review completed' }); router.refresh(); }
          })}>{a.humanReviewStatus === 'complete' ? 'Update conclusion' : 'Complete review'}</Button>
        </div>
      )}
    </section>
  );
}
