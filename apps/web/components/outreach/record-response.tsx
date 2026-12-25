'use client';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/ui/overlays';
import { Button, cx } from '@/components/ui/primitives';
import { Field, Textarea, Input, Select } from '@/components/ui/fields';
import { useToast } from '@/components/ui/toast';
import { recordResponse, classifyReply } from '@/app/(app)/actions/outreach';
import { useAnalysis } from './use-analysis';
import { toLocalInput, fromLocalInput } from './tz';

const OUTCOMES = [
  { v: 'positive', label: 'Positive', help: 'Interested or wants to talk' },
  { v: 'neutral', label: 'Neutral', help: 'Questions, not yet decided' },
  { v: 'negative', label: 'Negative', help: 'Not interested in this role' },
  { v: 'later', label: 'Later', help: 'Interested, but not now' },
  { v: 'no_response', label: 'No response', help: 'Close this outreach as unanswered' },
  { v: 'do_not_contact', label: 'Do not contact', help: 'Asked not to be contacted again' },
] as const;
type Outcome = (typeof OUTCOMES)[number]['v'];

export function RecordResponseDialog({ open, onOpenChange, candidateId, candidateJobId, tz, aiAvailable, defaultChannel }: {
  open: boolean; onOpenChange: (o: boolean) => void; candidateId: string; candidateJobId: string | null; tz: string; aiAvailable: boolean; defaultChannel?: string;
}) {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [text, setText] = useState('');
  const [when, setWhen] = useState(() => toLocalInput(new Date(), tz));
  const [channel, setChannel] = useState(defaultChannel ?? 'linkedin');
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const analysis = useAnalysis(null);
  const toast = useToast();
  const router = useRouter();
  const suggestion = analysis.data?.status === 'succeeded' ? (analysis.data.output as { outcome: Outcome; summary: string; suggested_reply_points: string[] }) : null;

  useEffect(() => { if (open) { setWhen(toLocalInput(new Date(), tz)); setErr(null); } }, [open, tz]);

  const submit = () => start(async () => {
    if (!outcome) { setErr('Choose an outcome.'); return; }
    const at = fromLocalInput(when, tz);
    if (!at || at.getTime() > Date.now() + 5 * 60_000) { setErr('Enter when the reply arrived (not in the future).'); return; }
    const r = await recordResponse({ candidateId, candidateJobId, outcome, responseText: text || null, respondedAt: at.toISOString(), channel, aiSuggestedOutcome: suggestion?.outcome ?? null, aiAnalysisId: suggestion ? analysis.id : null });
    if (!r.ok) { setErr(r.error); return; }
    toast({ tone: 'ok', title: 'Response recorded', body: outcome === 'do_not_contact' ? 'This person is now marked do not contact.' : undefined });
    onOpenChange(false); setOutcome(null); setText('');
    router.refresh();
  });

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Record candidate response" description="Choose an outcome, paste the response if appropriate, then confirm." wide
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" icon="check" loading={pending} onClick={submit}>Record response</Button></>}>
      <fieldset className="mb-4">
        <legend className="mb-2 text-[12.5px] font-semibold text-secondary">Outcome</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {OUTCOMES.map((o) => (
            <label key={o.v} className={cx('cursor-pointer rounded-lg border px-3 py-2 transition-colors', outcome === o.v ? 'border-action bg-selected' : 'border-line hover:bg-subtle', o.v === 'do_not_contact' && outcome === o.v && 'border-danger bg-danger-bg')}>
              <input type="radio" name="outcome" value={o.v} checked={outcome === o.v} onChange={() => setOutcome(o.v)} className="sr-only" />
              <span className="block text-[13px] font-bold text-ink">{o.label}{suggestion?.outcome === o.v && <span className="ml-1.5 rounded bg-ai-bg px-1 text-[10.5px] font-semibold text-ai">AI suggestion</span>}</span>
              <span className="block text-[11.5px] text-muted">{o.help}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Reply received">{(p) => <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} {...p} />}</Field>
        <Field label="Channel">{(p) => <Select value={channel} onChange={(e) => setChannel(e.target.value)} {...p}><option value="linkedin">LinkedIn</option><option value="email">Email</option><option value="phone">Phone</option><option value="other">Other</option></Select>}</Field>
      </div>
      <Field className="mt-3" label="Response text (optional)" help="Paste the reply so it is stored with the outreach. Contact details are removed before any AI suggestion.">
        {(p) => <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} {...p} />}
      </Field>
      {aiAvailable && (
        <div className="mt-3 rounded-lg border border-line bg-subtle p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ai" icon="sparkles" disabled={text.trim().length < 2 || (!!analysis.id && !analysis.data?.status?.match(/succeeded|failed/))}
              onClick={async () => { const r = await classifyReply(candidateId, candidateJobId, text); if (r.ok && r.data) analysis.start(r.data.analysisId); else if (!r.ok) setErr(r.error); }}>
              Suggest an outcome
            </Button>
            <span className="text-[12px] text-muted">AI-generated decision support. You choose the outcome.</span>
          </div>
          {analysis.id && !analysis.data?.status?.match(/succeeded|failed/) && <p className="mt-2 text-[12.5px] text-muted" aria-live="polite">Reading the reply…</p>}
          {analysis.data?.status === 'failed' && <p className="mt-2 text-[12.5px] text-danger">{analysis.data.errorText} Record the outcome yourself.</p>}
          {suggestion && (
            <div className="mt-2 text-[12.5px]" aria-live="polite">
              <p><span className="font-semibold">Suggested: {OUTCOMES.find((o) => o.v === suggestion.outcome)?.label}.</span> {suggestion.summary}</p>
              {suggestion.suggested_reply_points.length > 0 && <ul className="mt-1 list-disc pl-5 text-secondary">{suggestion.suggested_reply_points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
            </div>
          )}
        </div>
      )}
      {err && <p role="alert" className="mt-3 text-[13px] font-medium text-danger">{err}</p>}
    </Modal>
  );
}
