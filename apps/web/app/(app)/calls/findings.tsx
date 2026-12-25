'use client';
import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/ui/icon';
import { Button, Panel, StatusBadge, AlertBanner, AiBanner, EmptyState, cx } from '@/components/ui/primitives';
import { Textarea, Select } from '@/components/ui/fields';
import { useToast } from '@/components/ui/toast';
import { fmtDate, ago } from '@/lib/format';
import { useAnalysis } from '@/components/outreach/use-analysis';
import { runCallAnalysis, reviewFinding, completeReview, saveCallNote } from '@/app/(app)/actions/calls';
import type { CallData, Segment } from './workspace';
import { mmss } from './workspace';

type Finding = { text: string; criterion_id: string; timestamps: string[]; excerpt: string };
type CallOut = {
  call_summary: string; requirements_confirmed: Finding[]; requirements_unclear: Finding[]; experience_examples: Finding[]; cv_call_differences: Finding[];
  candidate_questions: Finding[]; unanswered_questions: Finding[]; motivation: Finding[]; availability: Finding[]; location_constraints: Finding[]; compensation: Finding[];
  concerns: Finding[]; follow_up_questions: string[]; draft_call_note: string; suggested_next_step: { value: string; reason: string }; limitations: string[];
};

const SECTIONS: { key: keyof CallOut; title: string; tone: 'ok' | 'warn' | 'info' | 'neutral' | 'danger'; optional?: boolean }[] = [
  { key: 'requirements_confirmed', title: 'Requirements confirmed by the candidate', tone: 'ok' },
  { key: 'requirements_unclear', title: 'Requirements still unclear', tone: 'warn' },
  { key: 'experience_examples', title: 'Explicit experience examples', tone: 'info' },
  { key: 'cv_call_differences', title: 'Differences from the CV', tone: 'danger' },
  { key: 'candidate_questions', title: 'Questions the candidate asked', tone: 'neutral' },
  { key: 'unanswered_questions', title: 'Questions left unanswered', tone: 'warn' },
  { key: 'motivation', title: 'Candidate-stated motivation', tone: 'neutral' },
  { key: 'availability', title: 'Candidate-stated availability', tone: 'neutral' },
  { key: 'location_constraints', title: 'Location or work-pattern constraints', tone: 'neutral' },
  { key: 'compensation', title: 'Compensation (only when the candidate discussed it)', tone: 'neutral', optional: true },
  { key: 'concerns', title: 'Concerns to follow up', tone: 'warn' },
];
const NEXT: Record<string, string> = { progress: 'Progress', follow_up: 'Follow up first', hold: 'Hold', insufficient_evidence: 'Insufficient evidence' };
const VERDICT: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'info' }> = { confirmed: { label: 'Confirmed', tone: 'ok' }, challenged: { label: 'Challenged', tone: 'warn' }, incorrect: { label: 'Marked incorrect', tone: 'danger' }, evidence_added: { label: 'Evidence added', tone: 'info' } };

/** Resolve a model timestamp ("mm:ss" or "#seq") to the transcript segment it refers to. */
function segmentFor(ts: string, segs: Segment[]): Segment | null {
  const hash = ts.match(/#?(\d+)$/);
  if (/^#/.test(ts) && hash) return segs.find((s) => s.seq === Number(hash[1])) ?? null;
  const m = ts.match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const ms = (+m[1]! * 60 + +m[2]!) * 1000;
  let best: Segment | null = null;
  for (const s of segs) if (s.startMs !== null && s.startMs <= ms + 999) best = s;
  return best;
}

export function Findings({ call, tz }: { call: CallData; tz: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const run = useAnalysis(null);
  const a = call.analysis;
  const out = a?.status === 'succeeded' ? (a.output as CallOut) : null;
  const running = (call.analysisStatus === 'queued' && (!a || a.status === 'queued' || a.status === 'running')) || (!!run.id && !run.data?.status.match(/succeeded|failed/));
  const linkedReady = call.matchStatus === 'linked' && !!call.jobId;

  useEffect(() => { if (run.data && (run.data.status === 'succeeded' || run.data.status === 'failed')) router.refresh(); }, [run.data?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  // Poll the server-rendered state while a queued analysis started elsewhere is still running.
  useEffect(() => {
    if (!(call.analysisStatus === 'queued' && !run.id)) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [call.analysisStatus, run.id, router]);

  const start_ = () => start(async () => {
    const r = await runCallAnalysis(call.id);
    if (!r.ok) { toast({ tone: 'danger', title: 'Analysis not started', body: r.error }); return; }
    run.start(r.data!.analysisId);
    toast({ tone: 'info', title: 'Analysis queued', body: 'Findings appear here when ready. The rest of the app keeps working.' });
  });

  const blockers: string[] = [];
  if (!linkedReady) blockers.push('Link the call to a candidate and a job.');
  if (!call.hasTranscript) blockers.push('Wait for the Krisp transcript.');
  if (call.hasTranscript && !call.speakersAssigned) blockers.push('Assign the candidate speaker.');
  if (call.blockOnConsent && !['obtained', 'not_required'].includes(call.consentStatus)) blockers.push('Record the recording consent status (workspace policy).');

  return (
    <div className="flex flex-col gap-3">
      <Panel title="Evidence findings" subtitle={a ? `Assessment v${a.version} · ${fmtDate(a.createdAt, tz, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'AI-assisted review of the transcript against confirmed criteria'}
        actions={call.versions.length > 1 && (
          <Select aria-label="Assessment version" className="h-8 w-28 text-[12.5px]" value={a?.id ?? ''} onChange={(e) => router.push(`/calls?meeting=${call.id}&analysis=${e.target.value}`)}>
            {call.versions.map((v) => <option key={v.id} value={v.id}>v{v.version}{v.status !== 'succeeded' ? ` (${v.status})` : ''}</option>)}
          </Select>
        )}>
        <div className="space-y-3 p-4">
          <AiBanner />
          {!call.aiAvailable ? <AlertBanner tone="info" title="AI analysis is unavailable">{call.aiReason} You can still read the transcript, link the call and write your own notes.</AlertBanner>
            : call.canRun && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant={out ? 'secondary' : 'ai'} icon={out ? 'refresh' : 'sparkles'} onClick={start_} loading={pending || running} disabled={blockers.length > 0 || running}>
                  {out ? 'Re-run analysis' : 'Run analysis'}
                </Button>
                {out && <span className="text-[12px] text-muted">Re-run after correcting speakers, criteria or the CV. Earlier versions are kept.</span>}
              </div>
            )}
          {blockers.length > 0 && call.aiAvailable && call.canRun && <ul className="space-y-1 text-[12.5px] text-muted">{blockers.map((b) => <li key={b} className="flex gap-2"><Icon name="info" size={14} className="mt-0.5" />{b}</li>)}</ul>}
          {running && <p className="text-[12.5px] text-muted" aria-live="polite">Analysing the transcript… this usually takes under a minute.</p>}
          {a?.status === 'failed' && <AlertBanner tone="warn" title="The last analysis failed">{a.errorText} Nothing else was changed.</AlertBanner>}
          {run.data?.status === 'failed' && <AlertBanner tone="warn" title="Analysis failed">{run.data.errorText}</AlertBanner>}
        </div>
      </Panel>

      {!out && !running && a?.status !== 'failed' && <Panel><EmptyState compact illustration="ai-evidence" title="No findings yet" body="When the call is linked, speakers are assigned and analysis runs, source-linked findings appear here for your review." /></Panel>}

      {out && a && (
        <>
          <Panel title="Summary">
            <div className="space-y-3 p-4 text-[13px]">
              <p className="text-secondary">{out.call_summary}</p>
              <div className="rounded-lg border border-line bg-subtle p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Suggested next step (advisory)</p>
                <p className="mt-1 font-semibold">{NEXT[out.suggested_next_step.value] ?? out.suggested_next_step.value}</p>
                <p className="text-[12.5px] text-secondary">{out.suggested_next_step.reason}</p>
                <p className="mt-1 text-[11.5px] text-muted">This never changes the candidate&rsquo;s stage. You decide.</p>
              </div>
            </div>
          </Panel>

          {SECTIONS.map((s) => {
            const items = (out[s.key] as Finding[]) ?? [];
            if (!items.length && s.optional) return null;
            return (
              <Panel key={s.key} title={s.title} actions={<StatusBadge tone={items.length ? s.tone : 'neutral'} dot={false}>{items.length}</StatusBadge>}>
                {items.length === 0 ? <p className="px-4 py-3 text-[12.5px] text-muted">None found in this call.</p> : (
                  <ul className="divide-y divide-line">
                    {items.map((f, i) => <FindingRow key={i} f={f} path={`${s.key}[${i}]`} call={call} analysisId={a.id} reviews={a.reviews.filter((r) => r.itemPath === `${s.key}[${i}]`)} />)}
                  </ul>
                )}
              </Panel>
            );
          })}

          {out.follow_up_questions.length > 0 && (
            <Panel title="Suggested next questions">
              <ol className="list-decimal space-y-1 py-3 pl-9 pr-4 text-[13px] text-secondary">{out.follow_up_questions.map((q, i) => <li key={i}>{q}</li>)}</ol>
            </Panel>
          )}

          <CallNote call={call} note={out.draft_call_note} />

          {out.limitations.length > 0 && (
            <Panel title="Limitations">
              <ul className="list-disc space-y-1 py-3 pl-9 pr-4 text-[12.5px] text-muted">{out.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </Panel>
          )}

          <HumanReview call={call} a={a} tz={tz} />
          <p className="px-1 text-[11.5px] text-muted">Assessment v{a.version}{a.model ? ` · model ${a.model}` : ''} · source text minimised before sending.</p>
        </>
      )}
    </div>
  );
}

function FindingRow({ f, path, call, analysisId, reviews }: { f: Finding; path: string; call: CallData; analysisId: string; reviews: CallData['analysis'] extends null ? never : NonNullable<CallData['analysis']>['reviews'] }) {
  const [mode, setMode] = useState<null | 'challenged' | 'incorrect'>(null);
  const [comment, setComment] = useState('');
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const latest = reviews[0];
  const send = (verdict: 'confirmed' | 'challenged' | 'incorrect') => start(async () => {
    const r = await reviewFinding(analysisId, path, verdict, verdict === 'confirmed' ? undefined : comment);
    if (!r.ok) { toast({ tone: 'danger', title: 'Review not saved', body: r.error }); return; }
    setMode(null); setComment(''); router.refresh();
  });
  return (
    <li className="space-y-1.5 px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-semibold text-ink">{f.text}</p>
        {latest && <StatusBadge tone={VERDICT[latest.verdict]?.tone ?? 'info'}>{VERDICT[latest.verdict]?.label ?? latest.verdict}</StatusBadge>}
      </div>
      {f.excerpt && <blockquote className="border-l border-line-strong pl-2.5 text-[12.5px] text-secondary">&ldquo;{f.excerpt}&rdquo;</blockquote>}
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
        {f.criterion_id && <span className="font-semibold text-muted">{f.criterion_id}</span>}
        {f.timestamps.length === 0 ? <span className="text-warn">No timestamp given: check the transcript</span> : f.timestamps.map((t) => {
          const seg = segmentFor(t, call.segments);
          return seg ? <a key={t} href={`#t${seg.seq}`} className="font-semibold text-link hover:underline">Transcript · {mmss(seg.startMs) || `#${seg.seq}`}</a> : <span key={t} className="text-muted">Transcript · {t}</span>;
        })}
      </p>
      {latest?.comment && <p className="text-[12px] text-muted">&ldquo;{latest.comment}&rdquo; · {latest.reviewerName ?? 'Reviewer'} · {ago(latest.createdAt)}</p>}
      {call.canReview && (
        mode ? (
          <div className="space-y-2">
            <label className="sr-only" htmlFor={`c-${path}`}>Why</label>
            <Textarea id={`c-${path}`} rows={2} placeholder={mode === 'incorrect' ? 'What is wrong with this statement?' : 'What needs checking, and why?'} value={comment} onChange={(e) => setComment(e.target.value)} />
            <div className="flex gap-2"><Button size="sm" variant={mode === 'incorrect' ? 'destructive' : 'primary'} loading={pending} disabled={comment.trim().length < 3} onClick={() => send(mode)}>{mode === 'incorrect' ? 'Mark incorrect' : 'Challenge finding'}</Button><Button size="sm" variant="quiet" onClick={() => setMode(null)}>Cancel</Button></div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="quiet" icon="check" disabled={pending} onClick={() => send('confirmed')}>Confirm</Button>
            <Button size="sm" variant="quiet" icon="alert" onClick={() => setMode('challenged')}>Challenge</Button>
            <Button size="sm" variant="quiet" icon="close" onClick={() => setMode('incorrect')}>Incorrect</Button>
          </div>
        )
      )}
    </li>
  );
}

function CallNote({ call, note }: { call: CallData; note: string }) {
  const [text, setText] = useState(note);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const toast = useToast();
  if (!note) return null;
  return (
    <Panel title="Draft recruiter call note" subtitle="AI-drafted from the transcript. Edit before saving.">
      <div className="space-y-2 p-4">
        <label className="sr-only" htmlFor="call-note">Call note</label>
        <Textarea id="call-note" rows={6} value={text} onChange={(e) => setText(e.target.value)} />
        {call.canNote && call.candidateId && (
          <Button size="sm" icon="note" loading={pending} disabled={saved || !text.trim()} onClick={() => start(async () => {
            const r = await saveCallNote(call.id, call.candidateId!, call.jobId, text);
            if (!r.ok) { toast({ tone: 'danger', title: 'Note not saved', body: r.error }); return; }
            setSaved(true); toast({ tone: 'ok', title: 'Call note saved to the candidate' });
          })}>{saved ? 'Saved as note' : 'Save as note'}</Button>
        )}
      </div>
    </Panel>
  );
}

function HumanReview({ call, a, tz }: { call: CallData; a: NonNullable<CallData['analysis']>; tz: string }) {
  const [text, setText] = useState('');
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const counts = a.reviews.reduce<Record<string, number>>((m, r) => ({ ...m, [r.verdict]: (m[r.verdict] ?? 0) + 1 }), {});
  return (
    <Panel title="Human review" subtitle="Your own conclusion, stored separately from the AI output.">
      <div className="space-y-3 p-4 text-[13px]">
        <p className="text-[12.5px] text-muted">{a.reviews.length ? `${counts.confirmed ?? 0} confirmed, ${counts.challenged ?? 0} challenged, ${counts.incorrect ?? 0} marked incorrect.` : 'No findings reviewed yet.'}</p>
        {a.humanReviewStatus === 'complete' ? (
          <div className="rounded-lg border border-ok/25 bg-ok-bg p-3">
            <p className="flex items-center gap-1.5 font-bold text-ok"><Icon name="user-check" size={16} />Review complete</p>
            <p className="mt-1 whitespace-pre-line text-secondary">{a.humanConclusion}</p>
          </div>
        ) : call.canReview ? (
          <>
            <label htmlFor="conclusion" className="text-[12.5px] font-semibold text-secondary">Your conclusion</label>
            <Textarea id="conclusion" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="What did you conclude from the call, in your own words?" />
            <Button variant="primary" icon="check" loading={pending} disabled={text.trim().length < 3} onClick={() => start(async () => {
              const r = await completeReview(a.id, text);
              if (!r.ok) { toast({ tone: 'danger', title: 'Review not completed', body: r.error }); return; }
              toast({ tone: 'ok', title: 'Human review completed', body: 'The candidate’s stage is unchanged; move them yourself if appropriate.' }); router.refresh();
            })}>Complete review</Button>
          </>
        ) : <p className="text-muted">Review is waiting for a recruiter.</p>}
        {call.candidateId && <Link href={`/people/${call.candidateId}`} className={cx('inline-block text-[12.5px] font-semibold text-link')}>Open the candidate to move their stage</Link>}
        <span className="sr-only">{fmtDate(a.createdAt, tz)}</span>
      </div>
    </Panel>
  );
}
