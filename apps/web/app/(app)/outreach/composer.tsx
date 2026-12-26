'use client';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Channel } from '@kestrel/db';
import { Icon, type IconName } from '@/components/ui/icon';
import { Button, ButtonLink, Panel, StatusBadge, AlertBanner, Avatar, EmptyState, cx, AI_BANNER_TEXT } from '@/components/ui/primitives';
import { Field, Input, Textarea, Select, Checkbox, SearchField } from '@/components/ui/fields';
import { Modal, Drawer } from '@/components/ui/overlays';
import { useToast } from '@/components/ui/toast';
import { contact, fmtDate, CHANNEL_LABEL } from '@/lib/format';
import { RecordResponseDialog } from '@/components/outreach/record-response';
import { useAnalysis } from '@/components/outreach/use-analysis';
import { ContactWarnings } from '@/components/outreach/contact-warnings';
import { toLocalInput, fromLocalInput } from '@/components/outreach/tz';
import { saveDraft, draftFromTemplate, requestAiDraft, recordCopied, markSent, sendViaGmail, resolveUncertain, startPlan, type DraftState } from '@/app/(app)/actions/outreach';

export type ComposeData = {
  tz: string; aiAvailable: boolean; aiReason: string | null; limits: Record<string, number>;
  gmail: { configured: boolean; connected: boolean; email: string | null; status: string | null };
  candidate: { id: string; fullName: string; preferredName: string | null; currentTitle: string | null; currentEmployer: string | null; location: string | null; linkedinUrl: string | null; doNotContact: boolean; emails: string[] } | null;
  opportunities: { id: string; jobTitle: string; company: string | null; stage: string; contactStatus: string }[];
  opp: string | null;
  job: { id: string; title: string; company: string | null; location: string | null; workArrangement: string | null; sellPoints: string | null; criteria: { key: string; name: string; requirement: string }[] } | null;
  reasons: { name: string; excerpt: string; locator: string }[];
  history: { messages: { id: string; channel: string; status: string; subject: string | null; at: string; jobTitle: string | null }[]; responses: { id: string; outcome: string; at: string }[] };
  templates: { id: string; name: string; channel: string }[];
  draft: (DraftState & { aiAnalysisId: string | null }) | null;
  uncertain: { id: string; subject: string | null; at: string }[];
  canSend: boolean; canPlan: boolean;
};

const CHANNELS: { v: Channel; label: string; icon: IconName }[] = [
  { v: 'linkedin_connection', label: 'LinkedIn note', icon: 'link' },
  { v: 'linkedin_message', label: 'LinkedIn message', icon: 'outreach' },
  { v: 'linkedin_followup', label: 'LinkedIn follow-up', icon: 'reply' },
  { v: 'email', label: 'Email', icon: 'mail' },
  { v: 'email_followup', label: 'Email follow-up', icon: 'send' },
  { v: 'reply', label: 'Reply to response', icon: 'reply' },
];
const isLinkedIn = (c: string) => c.startsWith('linkedin');
type Tone = 'concise' | 'conversational' | 'formal';
type DraftOutput = { variants: { subject: string; body: string; reason_for_contact: string; facts_used: string[] }[]; warnings: string[] };

export function Composer({ data }: { data: ComposeData }) {
  const router = useRouter();
  const toast = useToast();
  const [channel, setChannel] = useState<Channel>(data.draft?.channel ?? 'linkedin_connection');
  const [subject, setSubject] = useState(data.draft?.subject ?? '');
  const [body, setBody] = useState(data.draft?.body ?? '');
  const [draft, setDraft] = useState<(DraftState & { aiAnalysisId: string | null }) | null>(data.draft);
  const [dirty, setDirty] = useState(false);
  const [tone, setTone] = useState<Tone>('conversational');
  const [length, setLength] = useState<'short' | 'medium' | 'long'>('short');
  const [variants, setVariants] = useState(1);
  const [instructions, setInstructions] = useState('');
  const [pasted, setPasted] = useState('');
  const [busy, start] = useTransition();
  const [dlg, setDlg] = useState<null | 'sent' | 'gmail' | 'response' | 'context' | 'assist'>(null);
  const analysis = useAnalysis(data.draft?.aiAnalysisId ?? null);
  const aiOut = analysis.data?.status === 'succeeded' ? (analysis.data.output as DraftOutput) : null;
  const sent = draft?.status === 'sent';
  const limit = data.limits[channel];
  const c = data.candidate;

  const mark = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };

  /** Persist the current text and return the saved draft, or null (with a toast) on failure. */
  const ensureSaved = async (extra?: { generatedBy?: 'human' | 'ai'; aiAnalysisId?: string | null; text?: { subject: string; body: string } }) => {
    if (!c) return null;
    if (draft && !dirty && !extra) return draft;
    const s = extra?.text?.subject ?? subject, b = extra?.text?.body ?? body;
    if (!b.trim()) { toast({ tone: 'warn', title: 'The message is empty', body: 'Write or generate a message first.' }); return null; }
    const r = await saveDraft({ draftId: draft?.id ?? null, version: draft?.version, candidateId: c.id, candidateJobId: data.opp, channel, subject: isLinkedIn(channel) ? null : s, body: b, tone, generatedBy: extra?.generatedBy, aiAnalysisId: extra?.aiAnalysisId });
    if (!r.ok) { toast({ tone: 'danger', title: 'Draft not saved', body: r.error }); return null; }
    const next = { ...r.data!, aiAnalysisId: extra?.aiAnalysisId ?? draft?.aiAnalysisId ?? null };
    setDraft(next); setDirty(false);
    if (!draft) router.replace(`/outreach?draft=${next.id}`, { scroll: false });
    return next;
  };

  if (!c) return <CandidatePicker />;

  const applyTemplate = (id: string) => start(async () => {
    const r = await draftFromTemplate(c.id, data.opp, channel, id);
    if (!r.ok) { toast({ tone: 'danger', title: 'Template not applied', body: r.error }); return; }
    setDraft({ ...r.data!, aiAnalysisId: null }); setSubject(r.data!.subject ?? ''); setBody(r.data!.body); setDirty(false);
    router.replace(`/outreach?draft=${r.data!.id}`, { scroll: false });
    if (/\[[a-z_]+\]/.test(r.data!.body)) toast({ tone: 'warn', title: 'Some template fields are missing', body: 'Replace the [bracketed] placeholders before sending.' });
  });

  const generate = () => start(async () => {
    const r = await requestAiDraft({ candidateId: c.id, candidateJobId: data.opp, channel, tone, length, variants, pastedReply: channel === 'reply' ? pasted : null, instructions: instructions || null });
    if (!r.ok) { toast({ tone: 'danger', title: 'AI draft not started', body: r.error }); return; }
    analysis.start(r.data!.analysisId);
    setDlg((d) => (d === null && typeof window !== 'undefined' && window.innerWidth < 1440 ? 'assist' : d));
  });

  const useVariant = (v: DraftOutput['variants'][number]) => start(async () => {
    setSubject(v.subject); setBody(v.body);
    const saved = await ensureSaved({ generatedBy: 'ai', aiAnalysisId: analysis.id, text: { subject: v.subject, body: v.body } });
    if (saved) toast({ tone: 'ok', title: 'AI draft added', body: 'Review and edit it before copying or sending.' });
  });

  const copy = () => start(async () => {
    const d = await ensureSaved();
    if (!d) return;
    try { await navigator.clipboard.writeText(body); } catch { toast({ tone: 'danger', title: 'Copy failed', body: 'Your browser blocked clipboard access. Select the text and copy it manually.' }); return; }
    await recordCopied(d.id);
    toast({ tone: 'info', title: 'Copied to clipboard', body: 'Copying does not mean sent. Use Mark sent after you send it in LinkedIn.' });
  });

  const save = () => start(async () => { if (await ensureSaved()) toast({ tone: 'ok', title: 'Draft saved' }); });

  const counter = body.length;
  const over = limit !== undefined && counter > limit;
  const emailish = !isLinkedIn(channel);

  const contextPanel = <ContextColumn data={data} />;
  const assistPanel = (
    <AssistColumn data={data} channel={channel} tone={tone} setTone={setTone} length={length} setLength={setLength} variants={variants} setVariants={setVariants}
      instructions={instructions} setInstructions={setInstructions} analysis={analysis} aiOut={aiOut} onGenerate={generate} onUse={useVariant} busy={busy}
      generatedByAi={draft?.generatedBy === 'ai'} disabled={sent || (channel === 'reply' && pasted.trim().length < 2)} />
  );

  return (
    <>
      {data.uncertain.length > 0 && (
        <div className="mb-4"><UncertainBanner items={data.uncertain} tz={data.tz} /></div>
      )}
      {c.doNotContact && <div className="mb-4"><AlertBanner tone="danger" title="This person is marked do not contact">Drafts can be kept for the record, but nothing can be marked sent or sent through Gmail.</AlertBanner></div>}
      <div className="mb-3 flex flex-wrap gap-2 xl:hidden">
        <Button size="sm" icon="people" onClick={() => setDlg('context')}>Candidate context</Button>
        <Button size="sm" variant="ai" icon="sparkles" onClick={() => setDlg('assist')}>Draft assistant</Button>
      </div>
      <div className="grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)_320px]">
        <div className="hidden xl:block">{contextPanel}</div>

        <section aria-label="Message composer" className="flex min-w-0 flex-col rounded-xl border border-line bg-surface">
          <div role="tablist" aria-label="Channel" className="flex gap-1 overflow-x-auto border-b border-line px-3 py-2">
            {CHANNELS.map((ch) => (
              <button key={ch.v} role="tab" aria-selected={channel === ch.v} disabled={sent} onClick={() => { setChannel(ch.v); setDirty(true); }}
                className={cx('flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold transition-colors', channel === ch.v ? 'bg-selected text-action' : 'text-muted hover:bg-subtle hover:text-ink')}>
                <Icon name={ch.icon} size={16} />{ch.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2 border-b border-line px-4 py-3">
            <div className="min-w-[200px] flex-1">
              <label htmlFor="tpl" className="sr-only">Template</label>
              <Select id="tpl" defaultValue="" disabled={sent || busy} onChange={(e) => { if (e.target.value) { applyTemplate(e.target.value); e.target.value = ''; } }}>
                <option value="">Apply a template…</option>
                {data.templates.filter((t) => t.channel === channel || (emailish && !isLinkedIn(t.channel)) || (!emailish && isLinkedIn(t.channel))).map((t) => <option key={t.id} value={t.id}>{t.name} ({CHANNEL_LABEL[t.channel]})</option>)}
              </Select>
            </div>
            <Button variant="ai" icon="sparkles" onClick={generate} loading={busy && !!analysis.id && !aiOut} disabled={sent || !data.aiAvailable || (channel === 'reply' && pasted.trim().length < 2)} title={data.aiReason ?? undefined}>
              {aiOut ? 'Regenerate' : 'Draft with AI'}
            </Button>
          </div>

          {channel === 'reply' && !sent && (
            <div className="border-b border-line px-4 py-3">
              <Field label="Candidate's reply" help="Paste the response you received. It is used only to draft your answer; contact details are removed before any AI request.">
                {(p) => <Textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} {...p} />}
              </Field>
            </div>
          )}

          <div className="flex flex-1 flex-col gap-3 px-4 py-3">
            {emailish && (
              <Field label="Subject">{(p) => <Input value={subject} onChange={(e) => mark(setSubject)(e.target.value)} readOnly={sent} maxLength={250} {...p} />}</Field>
            )}
            <Field label="Message" help={isLinkedIn(channel) ? 'Plain text. Formatting is not kept when pasted into LinkedIn.' : undefined}>
              {(p) => <Textarea value={body} onChange={(e) => mark(setBody)(e.target.value)} readOnly={sent} rows={14} className="min-h-[280px] flex-1 text-[14px]" {...p} />}
            </Field>
            {sent && <AlertBanner tone="ok" title="This message has been sent">It is recorded in the outreach history. <Link href={`/outreach?candidate=${c.id}${data.opp ? `&opp=${data.opp}` : ''}`} className="font-semibold underline">Start a new message</Link></AlertBanner>}
          </div>

          {!sent && <ContactWarnings candidateId={c.id} candidateJobId={data.opp ?? null} />}
          <div className="sticky bottom-16 flex flex-wrap items-center gap-2 border-t border-line bg-surface px-4 py-3 md:bottom-0 rounded-b-xl">
            <p className={cx('mr-auto text-[12px] tabular', over ? 'font-semibold text-danger' : 'text-muted')} aria-live="polite">
              {counter} characters{limit !== undefined ? ` of ${limit}` : ''}{over ? ' · over the LinkedIn limit' : ''}{dirty ? ' · unsaved changes' : draft ? ' · saved' : ''}
            </p>
            {!sent && <Button variant="quiet" icon="archive" onClick={save} disabled={busy || !body.trim()}>Save draft</Button>}
            {isLinkedIn(channel) ? (
              <>
                {c.linkedinUrl && <a href={c.linkedinUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-[38px] items-center gap-2 rounded-[9px] border border-line-strong bg-surface px-3.5 text-sm font-semibold text-ink hover:bg-subtle"><Icon name="external" size={16} />Open LinkedIn profile</a>}
                <Button icon="copy" onClick={copy} disabled={busy || !body.trim()}>Copy</Button>
                {data.canSend && !sent && <Button variant="primary" icon="check" disabled={busy || !body.trim() || c.doNotContact} onClick={async () => { if (await ensureSaved()) setDlg('sent'); }}>Mark sent</Button>}
              </>
            ) : (
              <>
                <Button icon="copy" onClick={copy} disabled={busy || !body.trim()}>Copy</Button>
                {data.canSend && !sent && <Button variant="primary" icon="send" disabled={busy || !body.trim() || !subject.trim() || c.doNotContact} onClick={async () => { if (await ensureSaved()) setDlg('gmail'); }}>Send via Gmail</Button>}
              </>
            )}
          </div>
        </section>

        <div className="hidden xl:block">{assistPanel}</div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button icon="reply" onClick={() => setDlg('response')}>Record response</Button>
        {data.canPlan && data.opp && <PlanButtons oppId={data.opp} />}
      </div>

      <Drawer open={dlg === 'context'} onOpenChange={(o) => setDlg(o ? 'context' : null)} title="Candidate context">{contextPanel}</Drawer>
      <Drawer open={dlg === 'assist'} onOpenChange={(o) => setDlg(o ? 'assist' : null)} title="Draft assistant">{assistPanel}</Drawer>
      {draft && <MarkSentDialog open={dlg === 'sent'} onOpenChange={(o) => setDlg(o ? 'sent' : null)} tz={data.tz} draftId={draft.id} body={body} onDone={() => { setDraft({ ...draft, status: 'sent' }); router.refresh(); }} />}
      {draft && <GmailDialog open={dlg === 'gmail'} onOpenChange={(o) => setDlg(o ? 'gmail' : null)} data={data} draft={draft} subject={subject} body={body} onSent={() => { setDraft({ ...draft, status: 'sent' }); router.refresh(); }} />}
      <RecordResponseDialog open={dlg === 'response'} onOpenChange={(o) => setDlg(o ? 'response' : null)} candidateId={c.id} candidateJobId={data.opp} tz={data.tz} aiAvailable={data.aiAvailable} defaultChannel={isLinkedIn(channel) ? 'linkedin' : 'email'} />
    </>
  );
}

// ---------------------------------------------------------------- candidate picker
function CandidatePicker() {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ id: string; full_name: string; current_title: string | null; current_employer: string | null }[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2) { setItems([]); return; }
    const t = setTimeout(async () => {
      setLoading(true);
      try { const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`); if (r.ok) setItems((await r.json()).candidates ?? []); } finally { setLoading(false); }
    }, 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <Panel title="Who are you writing to?" subtitle="Choose a person. Their job opportunities, criteria and history give the draft its context.">
      <div className="p-4">
        <SearchField label="Search people" placeholder="Search by name, company or title" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <ul className="mt-3 divide-y divide-line" aria-live="polite" aria-busy={loading}>
          {items.map((c) => (
            <li key={c.id}><Link href={`/outreach?candidate=${c.id}`} className="flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-subtle">
              <Avatar name={c.full_name} size={32} />
              <span className="min-w-0"><span className="block text-[13.5px] font-semibold">{c.full_name}</span><span className="block truncate text-[12px] text-muted">{[c.current_title, c.current_employer].filter(Boolean).join(' at ')}</span></span>
            </Link></li>
          ))}
          {q.trim().length >= 2 && !loading && items.length === 0 && <li className="py-6 text-center text-[13px] text-muted">No people match. <Link href="/people/new" className="font-semibold text-link">Add a person</Link></li>}
        </ul>
        {q.trim().length < 2 && <EmptyState compact title="Start with a person" body="You can also open the composer from a candidate's profile or from Today, which fills this in for you." />}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- context column
function ContextColumn({ data }: { data: ComposeData }) {
  const router = useRouter();
  const c = data.candidate!;
  const opp = data.opportunities.find((o) => o.id === data.opp);
  return (
    <div className="flex flex-col gap-3">
      <Panel title="Candidate context">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <Avatar name={c.fullName} size={38} />
          <div className="min-w-0">
            <Link href={`/people/${c.id}`} className="block truncate text-[14px] font-bold hover:underline">{c.fullName}</Link>
            <p className="truncate text-[12px] text-muted">{[c.currentTitle, c.currentEmployer].filter(Boolean).join(' · ') || 'No current role recorded'}</p>
          </div>
        </div>
        <div className="border-b border-line px-4 py-3">
          <label htmlFor="opp" className="text-[11px] font-bold uppercase tracking-wide text-muted">Opportunity</label>
          {data.opportunities.length === 0 ? <p className="mt-1 text-[12.5px] text-muted">Not linked to a job. The draft uses profile facts only.</p> : (
            <Select id="opp" className="mt-1" value={data.opp ?? ''} onChange={(e) => router.push(`/outreach?candidate=${c.id}${e.target.value ? `&opp=${e.target.value}` : ''}`)}>
              {data.opportunities.map((o) => <option key={o.id} value={o.id}>{o.jobTitle}{o.company ? `, ${o.company}` : ''}</option>)}
            </Select>
          )}
          {opp && <p className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted">{opp.stage}<StatusBadge tone={contact(opp.contactStatus).tone}>{contact(opp.contactStatus).label}</StatusBadge></p>}
          {data.job && (
            <ul className="mt-2 space-y-1 text-[12.5px] text-secondary">
              {data.job.location && <li className="flex items-center gap-2"><Icon name="location" size={14} className="text-faint" />{data.job.location}{data.job.workArrangement ? ` · ${data.job.workArrangement}` : ''}</li>}
              {data.job.company && <li className="flex items-center gap-2"><Icon name="building" size={14} className="text-faint" />{data.job.company}</li>}
            </ul>
          )}
        </div>
        {data.job && (
          <div className="border-b border-line px-4 py-3">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-muted">Grounded reasons to contact</h3>
            {data.reasons.length === 0 ? <p className="mt-1 text-[12.5px] text-muted">No reviewed CV evidence yet. Run an evidence assessment on the person&rsquo;s profile to ground the message in their CV.</p> : (
              <ul className="mt-2 space-y-2">
                {data.reasons.map((r, i) => (
                  <li key={i} className="rounded-lg border border-line p-2.5">
                    <p className="text-[12.5px] font-bold">{r.name}</p>
                    <p className="mt-0.5 text-[12px] text-secondary">&ldquo;{r.excerpt}&rdquo;</p>
                    <p className="mt-0.5 text-[11px] font-semibold text-link">CV · {r.locator}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {data.job && data.job.criteria.length > 0 && (
          <div className="border-b border-line px-4 py-3">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-muted">Confirmed criteria</h3>
            <ul className="mt-1.5 space-y-1 text-[12.5px]">{data.job.criteria.map((k) => <li key={k.key} className="flex gap-2"><span className="font-semibold text-faint">{k.key}</span><span className="min-w-0">{k.name}{k.requirement === 'preferred' && <span className="text-muted"> (preferred)</span>}</span></li>)}</ul>
          </div>
        )}
        {data.job?.sellPoints && (
          <div className="border-b border-line px-4 py-3">
            <h3 className="text-[11px] font-bold uppercase tracking-wide text-muted">Sell points</h3>
            <p className="mt-1 whitespace-pre-line text-[12.5px] text-secondary">{data.job.sellPoints}</p>
          </div>
        )}
        <div className="px-4 py-3">
          <h3 className="text-[11px] font-bold uppercase tracking-wide text-muted">Previous contact</h3>
          {data.history.messages.length === 0 && data.history.responses.length === 0 ? <p className="mt-1 flex items-center gap-2 text-[12.5px] text-muted"><Icon name="activity" size={14} />No previous outreach in this workspace.</p> : (
            <ul className="mt-1.5 space-y-1.5 text-[12.5px]">
              {data.history.messages.map((m) => <li key={m.id} className="flex justify-between gap-2"><span className="min-w-0 truncate">{CHANNEL_LABEL[m.channel] ?? m.channel}{m.status === 'uncertain' ? ' (uncertain)' : m.status === 'failed' ? ' (not sent)' : ''}</span><span className="shrink-0 text-muted">{fmtDate(m.at, data.tz, { day: 'numeric', month: 'short' })}</span></li>)}
              {data.history.responses.map((r) => <li key={r.id} className="flex justify-between gap-2"><span>Reply: {r.outcome.replace(/_/g, ' ')}</span><span className="text-muted">{fmtDate(r.at, data.tz, { day: 'numeric', month: 'short' })}</span></li>)}
            </ul>
          )}
        </div>
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- assistant column
function AssistColumn(p: {
  data: ComposeData; channel: Channel; tone: Tone; setTone: (t: Tone) => void; length: 'short' | 'medium' | 'long'; setLength: (l: 'short' | 'medium' | 'long') => void;
  variants: number; setVariants: (n: number) => void; instructions: string; setInstructions: (s: string) => void; analysis: ReturnType<typeof useAnalysis>; aiOut: DraftOutput | null;
  onGenerate: () => void; onUse: (v: DraftOutput['variants'][number]) => void; busy: boolean; generatedByAi: boolean; disabled: boolean;
}) {
  const pending = !!p.analysis.id && !p.aiOut && p.analysis.data?.status !== 'failed' && !p.analysis.stalled;
  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <div className="flex gap-3 border-b border-line bg-ai-bg px-4 py-3 rounded-t-xl">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-action text-white"><Icon name="sparkles" size={16} /></span>
          <div><p className="text-[14px] font-bold text-ai">Draft assistant</p><p className="text-[12px] text-secondary">Uses confirmed job details and source-linked professional evidence only.</p></div>
        </div>
        {!p.data.aiAvailable ? (
          <div className="p-4"><AlertBanner tone="info" title="AI drafting is unavailable">{p.data.aiReason} Templates and manual drafting work as normal.</AlertBanner></div>
        ) : (
          <div className="space-y-3 p-4">
            <fieldset>
              <legend className="mb-1.5 text-[12.5px] font-semibold text-secondary">Tone</legend>
              <div className="flex flex-wrap gap-1.5">
                {(['conversational', 'concise', 'formal'] as Tone[]).map((t) => (
                  <button key={t} type="button" aria-pressed={p.tone === t} onClick={() => p.setTone(t)} className={cx('rounded-md border px-2.5 py-1 text-[12.5px] font-semibold capitalize', p.tone === t ? 'border-brand-300 bg-selected text-action' : 'border-line text-secondary hover:bg-subtle')}>{t}</button>
                ))}
              </div>
            </fieldset>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Length">{(f) => <Select value={p.length} onChange={(e) => p.setLength(e.target.value as 'short')} {...f}><option value="short">Short</option><option value="medium">Medium</option><option value="long">Long</option></Select>}</Field>
              <Field label="Variants">{(f) => <Select value={p.variants} onChange={(e) => p.setVariants(Number(e.target.value))} {...f}><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option></Select>}</Field>
            </div>
            <Field label="Instruction (optional)" help="For example: mention the hybrid pattern.">{(f) => <Input value={p.instructions} maxLength={300} onChange={(e) => p.setInstructions(e.target.value)} {...f} />}</Field>
            <Button variant="ai" icon="sparkles" className="w-full" onClick={p.onGenerate} disabled={p.disabled || pending} loading={pending}>{p.aiOut ? 'Regenerate' : 'Draft with AI'}</Button>
            {pending && <p className="text-[12.5px] text-muted" aria-live="polite">Drafting from the job and evidence… usually under a minute.</p>}
            {p.analysis.stalled && <p className="text-[12.5px] text-warn">Still waiting for the AI provider. You can keep writing; the result will appear when ready.</p>}
            {p.analysis.data?.status === 'failed' && <AlertBanner tone="warn" title="No AI draft this time">{p.analysis.data.errorText} Write the message yourself or use a template.</AlertBanner>}
          </div>
        )}
      </Panel>

      {p.aiOut && (
        <Panel title="Suggested drafts" subtitle={`AI-generated decision support. ${AI_BANNER_TEXT}`}>
          <ul className="divide-y divide-line">
            {p.aiOut.variants.map((v, i) => (
              <li key={i} className="space-y-2 px-4 py-3">
                {p.aiOut!.variants.length > 1 && <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Variant {i + 1}</p>}
                {v.subject && <p className="text-[12.5px] font-semibold">{v.subject}</p>}
                <p className="line-clamp-5 whitespace-pre-line text-[12.5px] text-secondary">{v.body}</p>
                <p className="text-[12px]"><span className="font-semibold">Reason for contact: </span><span className="text-secondary">{v.reason_for_contact}</span></p>
                {v.facts_used.length > 0 && <details className="text-[12px]"><summary className="cursor-pointer font-semibold text-link">Facts used ({v.facts_used.length})</summary><ul className="mt-1 list-disc pl-5 text-secondary">{v.facts_used.map((f, j) => <li key={j}>{f}</li>)}</ul></details>}
                <Button size="sm" variant="secondary" icon="check" onClick={() => p.onUse(v)} disabled={p.busy}>Use this draft</Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel title="Message checks">
        <ul className="space-y-2 p-4 text-[12.5px]">
          {p.aiOut?.warnings.map((w, i) => <li key={i} className="flex gap-2 rounded-lg border border-warn/25 bg-warn-bg p-2 text-warn"><Icon name="alert" size={16} />{w}</li>)}
          <Check title="Evidence grounded" body="Claims about experience should match the CV or call evidence. No invented mutual contacts." />
          <Check title="No invented salary, location or flexibility" body="Only state terms recorded on the job." />
          <Check title="No protected characteristics" body="Do not mention age, nationality, health or similar." />
          <Check title="Clear next action" body="Ask for a short conversation without creating urgency or pressure." />
          {p.generatedByAi && <li className="rounded-lg border border-brand-200 bg-ai-bg p-2 text-ai dark:border-brand-800">This draft started as AI-generated text. You are responsible for its final wording.</li>}
        </ul>
        <div className="mx-4 mb-4 flex gap-2 rounded-lg border border-warn/25 bg-warn-bg p-3 text-[12px] text-warn"><Icon name="shield" size={16} />Human review is required before sending. The assistant never sends or records a message as sent on its own.</div>
      </Panel>
    </div>
  );
}

function Check({ title, body }: { title: string; body: string }) {
  return <li className="rounded-lg border border-line p-2.5"><p className="font-semibold text-link">{title}</p><p className="text-[12px] text-muted">{body}</p></li>;
}

// ---------------------------------------------------------------- dialogs
function MarkSentDialog({ open, onOpenChange, tz, draftId, body, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; tz: string; draftId: string; body: string; onDone: () => void }) {
  const [when, setWhen] = useState(() => toLocalInput(new Date(), tz));
  const [confirmed, setConfirmed] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  useEffect(() => { if (open) { setWhen(toLocalInput(new Date(), tz)); setConfirmed(false); setErr(null); } }, [open, tz]);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Mark LinkedIn message as sent" description="Record that you sent this message in LinkedIn yourself."
      footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" icon="check" loading={pending} disabled={!confirmed} onClick={() => start(async () => {
        const at = fromLocalInput(when, tz);
        if (!at) { setErr('Enter the date and time you sent it.'); return; }
        const r = await markSent(draftId, at.toISOString(), body);
        if (!r.ok) { setErr(r.error); return; }
        toast({ tone: 'ok', title: 'Marked sent', body: 'Contact status updated and the message added to the history.' });
        onOpenChange(false); onDone();
      })}>Mark sent</Button></>}>
      <Field label="When did you send it?" help={`Your time zone: ${tz}`}>{(p) => <Input type="datetime-local" value={when} max={toLocalInput(new Date(), tz)} onChange={(e) => setWhen(e.target.value)} {...p} />}</Field>
      <div className="mt-3"><Checkbox checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} label="I sent this message in LinkedIn." /></div>
      {err && <p role="alert" className="mt-3 text-[13px] text-danger">{err}</p>}
    </Modal>
  );
}

function GmailDialog({ open, onOpenChange, data, draft, subject, body, onSent }: { open: boolean; onOpenChange: (o: boolean) => void; data: ComposeData; draft: DraftState; subject: string; body: string; onSent: () => void }) {
  const emails = data.candidate!.emails;
  const [to, setTo] = useState(emails[0] ?? '');
  const [result, setResult] = useState<null | { status: string; messageId?: string; detail?: string }>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  useEffect(() => { if (open) { setResult(null); setErr(null); setTo(emails[0] ?? ''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const g = data.gmail;
  const ready = g.connected && !!to;
  const footer = result?.status === 'uncertain' ? (
    <>
      <Button variant="secondary" onClick={() => start(async () => { const r = await resolveUncertain(result.messageId!, false); if (r.ok) { toast({ tone: 'info', title: 'Recorded as not sent' }); onOpenChange(false); } else setErr(r.error); })}>It was not sent</Button>
      <Button variant="primary" onClick={() => start(async () => { const r = await resolveUncertain(result.messageId!, true); if (r.ok) { toast({ tone: 'ok', title: 'Recorded as sent' }); onOpenChange(false); onSent(); } else setErr(r.error); })}>It is in my Sent mail</Button>
    </>
  ) : result ? <Button onClick={() => onOpenChange(false)}>Close</Button> : (
    <>
      <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
      <Button variant="primary" icon="send" loading={pending} disabled={!ready} onClick={() => start(async () => {
        setErr(null);
        const r = await sendViaGmail(draft.id, { to, subject, body, expectedVersion: draft.version });
        if (!r.ok) { setErr(r.error); return; }
        const res = r.data!;
        if (res.status === 'sent') { toast({ tone: 'ok', title: 'Email sent via Gmail', body: `To ${to}` }); onOpenChange(false); onSent(); return; }
        setResult(res);
      })}>Send now</Button>
    </>
  );
  return (
    <Modal open={open} onOpenChange={onOpenChange} wide title="Review and send via Gmail" description="Nothing is sent until you choose Send now. No tracking pixels or link tracking are added." footer={footer}>
      {!g.configured ? <AlertBanner tone="info" title="Gmail is not configured">An administrator needs to add the Google OAuth settings. You can still copy the message and send it from your own mail client.</AlertBanner>
        : !g.connected ? <AlertBanner tone="warn" title={g.status === 'revoked' ? 'Gmail needs reconnecting' : 'Gmail is not connected'} action={<ButtonLink size="sm" href="/settings/integrations">Connect Gmail</ButtonLink>}>Connect your own Gmail account once in Settings. Kestrel only asks for permission to send.</AlertBanner> : null}
      {result?.status === 'uncertain' && <div className="mt-3"><AlertBanner tone="warn" title="Send status uncertain">Gmail may have accepted this message, but {''}Kestrel could not confirm the result. Check Sent mail before trying again, then record what happened.</AlertBanner></div>}
      {result && result.status !== 'uncertain' && <div className="mt-3"><AlertBanner tone="danger" title="Email not sent">{result.detail}</AlertBanner></div>}
      <dl className="mt-3 grid grid-cols-[72px_1fr] gap-x-3 gap-y-2 text-[13px]">
        <dt className="pt-2 text-muted">From</dt><dd className="pt-2 font-semibold">{g.email ?? 'Not connected'}</dd>
        <dt className="pt-2 text-muted"><label htmlFor="gm-to">To</label></dt>
        <dd>{emails.length === 0 ? <p className="pt-2 text-danger">No email address is stored for this person. Add one on their profile first.</p> : (
          <Select id="gm-to" value={to} onChange={(e) => setTo(e.target.value)} disabled={!!result}>{emails.map((e) => <option key={e} value={e}>{e}</option>)}</Select>
        )}</dd>
        <dt className="text-muted">Subject</dt><dd className="font-semibold">{subject}</dd>
      </dl>
      <div className="mt-3 max-h-[40vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-line bg-subtle p-3 text-[13.5px] leading-relaxed">{body}</div>
      {err && <p role="alert" className="mt-3 text-[13px] text-danger">{err}</p>}
    </Modal>
  );
}

function UncertainBanner({ items, tz }: { items: ComposeData['uncertain']; tz: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  return (
    <AlertBanner tone="warn" title="An earlier email has an uncertain send result">
      <span>Gmail may have accepted it, but Kestrel could not confirm. Check your Sent mail, then record what happened.</span>
      <ul className="mt-2 space-y-1.5">
        {items.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-2 text-ink">
            <span className="min-w-0 flex-1 truncate">{u.subject ?? 'Email'} · {fmtDate(u.at, tz, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
            {[true, false].map((sent) => (
              <Button key={String(sent)} size="sm" disabled={pending} onClick={() => start(async () => { const r = await resolveUncertain(u.id, sent); if (r.ok) { toast({ tone: 'ok', title: sent ? 'Recorded as sent' : 'Recorded as not sent' }); router.refresh(); } else toast({ tone: 'danger', title: 'Not recorded', body: r.error }); })}>{sent ? 'It was sent' : 'It was not sent'}</Button>
            ))}
          </li>
        ))}
      </ul>
    </AlertBanner>
  );
}

function PlanButtons({ oppId }: { oppId: string }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const presets = useMemo(() => [
    { v: 'standard' as const, label: 'LinkedIn and email (10 days)', steps: ['Day 0: LinkedIn connection note', 'Day 2: Introduction email', 'Day 6: LinkedIn follow-up', 'Day 10: Final email or close as no response'] },
    { v: 'email_only' as const, label: 'Email only (9 days)', steps: ['Day 0: Introduction email', 'Day 4: Follow-up email', 'Day 9: Close or try LinkedIn'] },
  ], []);
  const ref = useRef<'standard' | 'email_only'>('standard');
  const [choice, setChoice] = useState<'standard' | 'email_only'>('standard');
  return (
    <>
      <Button icon="calendar" onClick={() => setOpen(true)}>Start follow-up plan</Button>
      <Modal open={open} onOpenChange={setOpen} title="Start a follow-up plan" description="Creates dated tasks in your Today queue. Nothing is sent automatically; each step waits for you."
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={pending} onClick={() => start(async () => {
          ref.current = choice;
          const r = await startPlan(oppId, choice);
          if (!r.ok) { toast({ tone: 'danger', title: 'Plan not started', body: r.error }); return; }
          toast({ tone: 'ok', title: `${r.data!.tasks} tasks added`, body: 'They appear in Today on their due dates.' }); setOpen(false); router.refresh();
        })}>Add tasks</Button></>}>
        <fieldset className="space-y-2">
          <legend className="sr-only">Plan</legend>
          {presets.map((p) => (
            <label key={p.v} className={cx('block cursor-pointer rounded-lg border p-3', choice === p.v ? 'border-action bg-selected' : 'border-line')}>
              <input type="radio" name="plan" className="sr-only" checked={choice === p.v} onChange={() => setChoice(p.v)} />
              <span className="block text-[13.5px] font-bold">{p.label}</span>
              <ul className="mt-1 text-[12.5px] text-secondary">{p.steps.map((s) => <li key={s}>{s}</li>)}</ul>
            </label>
          ))}
        </fieldset>
      </Modal>
    </>
  );
}
