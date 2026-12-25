'use client';
import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Icon } from '@/components/ui/icon';
import { Button, Panel, StatusBadge, AlertBanner, EmptyState, cx } from '@/components/ui/primitives';
import { Field, Input, Select, Checkbox, SearchField } from '@/components/ui/fields';
import { Drawer, Modal } from '@/components/ui/overlays';
import { useToast } from '@/components/ui/toast';
import { fmtDate } from '@/lib/format';
import type { AnalysisView } from '@/components/outreach/use-analysis';
import { linkMeeting, ignoreMeeting, assignSpeakers, setConsent, actionItemsToTasks } from '@/app/(app)/actions/calls';
import { Transcript } from './transcript';
import { Findings } from './findings';

export type QueueItem = { id: string; title: string | null; startedAt: string | null; durationSeconds: number | null; matchStatus: string; candidateName: string | null; jobTitle: string | null; hasTranscript: boolean; speakersAssigned: boolean; analysisStatus: string; reviewStatus: string };
export type Segment = { seq: number; label: string; role: string; startMs: number | null; text: string };
export type CallData = {
  id: string; title: string | null; startedAt: string | null; durationSeconds: number | null; ownerName: string | null; krispUrl: string | null; attendees: { name?: string; email?: string }[];
  notes: string | null; actionItems: { text: string; assignee?: string }[]; matchStatus: string; matchReason: string | null; candidateId: string | null; candidateName: string | null;
  jobId: string | null; jobTitle: string | null; consentStatus: string; consentSource: string | null; speakersAssigned: boolean; hasTranscript: boolean; analysisStatus: string;
  opportunities: { id: string; jobId: string; jobTitle: string }[]; segments: Segment[];
  canReadTranscript: boolean; canLink: boolean; canRun: boolean; canReview: boolean; canNote: boolean; canTasks: boolean; aiAvailable: boolean; aiReason: string | null; blockOnConsent: boolean;
  versions: { id: string; version: number; status: string; createdAt: string }[]; analysis: AnalysisView | null;
};

export const mmss = (ms: number | null) => (ms === null ? '' : `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`);
const dur = (s: number | null) => (s ? `${Math.round(s / 60)} min` : '');

function statusOf(q: { matchStatus: string; speakersAssigned: boolean; analysisStatus: string; reviewStatus: string; hasTranscript: boolean }) {
  if (q.matchStatus === 'ignored') return { label: 'Ignored', tone: 'neutral' as const };
  if (q.matchStatus !== 'linked') return { label: 'Link', tone: 'warn' as const };
  if (!q.hasTranscript) return { label: 'No transcript', tone: 'neutral' as const };
  if (!q.speakersAssigned) return { label: 'Speakers', tone: 'neutral' as const };
  if (q.analysisStatus === 'queued') return { label: 'Analysing', tone: 'info' as const };
  if (q.analysisStatus !== 'complete') return { label: 'Analyse', tone: 'info' as const };
  if (q.reviewStatus !== 'complete') return { label: 'Review', tone: 'ai' as const };
  return { label: 'Reviewed', tone: 'ok' as const };
}

export function CallsWorkspace({ queue, call, notFound, filter, q, tz }: { queue: QueueItem[]; call: CallData | null; notFound: boolean; filter: string; q: string; tz: string }) {
  const [drawer, setDrawer] = useState<null | 'queue' | 'findings'>(null);
  const sp = useSearchParams();
  useEffect(() => setDrawer(null), [sp]);
  const queuePanel = <Queue queue={queue} selected={call?.id ?? null} filter={filter} q={q} tz={tz} />;
  const findingsPanel = call ? <Findings call={call} tz={tz} /> : null;
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2 lg:hidden">
        <Button size="sm" icon="calls" onClick={() => setDrawer('queue')}>Calls ({queue.length})</Button>
        {call && <Button size="sm" variant="ai" icon="sparkles" onClick={() => setDrawer('findings')}>Evidence findings</Button>}
      </div>
      <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)] 2xl:grid-cols-[300px_minmax(0,1fr)_400px]">
        <div className="hidden lg:block">{queuePanel}</div>
        <div className="min-w-0">
          {notFound ? <Panel><EmptyState compact title="Call not found" body="It may have been deleted with a candidate record, or you may not have access." /></Panel>
            : !call ? <Panel><EmptyState compact title="Choose a call" body="Select a call from the list to review it." /></Panel>
            : <CallMain call={call} tz={tz} />}
          {call && <div className="mt-4 hidden lg:block 2xl:hidden">{findingsPanel}</div>}
        </div>
        <div className="hidden 2xl:block">{findingsPanel}</div>
      </div>
      <Drawer open={drawer === 'queue'} onOpenChange={(o) => setDrawer(o ? 'queue' : null)} title="Calls">{queuePanel}</Drawer>
      <Drawer open={drawer === 'findings'} onOpenChange={(o) => setDrawer(o ? 'findings' : null)} title="Evidence findings" width="max-w-2xl">{findingsPanel}</Drawer>
    </>
  );
}

function Queue({ queue, selected, filter, q, tz }: { queue: QueueItem[]; selected: string | null; filter: string; q: string; tz: string }) {
  const router = useRouter();
  const [term, setTerm] = useState(q);
  const href = (f: string, s = term) => { const p = new URLSearchParams(); if (f !== 'all') p.set('filter', f); if (s) p.set('q', s); return `/calls${p.size ? `?${p}` : ''}`; };
  return (
    <Panel title="Recent calls" subtitle="Krisp meetings">
      <div className="space-y-2 border-b border-line p-3">
        <form onSubmit={(e) => { e.preventDefault(); router.push(href(filter)); }}><SearchField label="Search calls" placeholder="Search by title" value={term} onChange={(e) => setTerm(e.target.value)} /></form>
        <div className="flex rounded-lg border border-line bg-subtle p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Filter calls">
          {[['all', 'All'], ['unmatched', 'Unmatched'], ['linked', 'Linked']].map(([k, l]) => (
            <Link key={k} href={href(k!)} aria-pressed={filter === k} className={cx('flex-1 rounded-md px-2 py-1 text-center', filter === k ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>{l}</Link>
          ))}
        </div>
      </div>
      {queue.length === 0 ? <EmptyState compact title="No calls match" body="Try another filter or search." /> : (
        <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto">
          {queue.map((c) => {
            const s = statusOf(c);
            const p = new URLSearchParams(); p.set('meeting', c.id); if (filter !== 'all') p.set('filter', filter); if (q) p.set('q', q);
            return (
              <li key={c.id}>
                <Link href={`/calls?${p}`} aria-current={c.id === selected ? 'true' : undefined} className={cx('block px-3 py-2.5 hover:bg-subtle', c.id === selected && 'bg-selected')}>
                  <span className="flex items-start justify-between gap-2"><span className="min-w-0 truncate text-[13px] font-semibold text-ink">{c.title ?? 'Untitled call'}</span><StatusBadge tone={s.tone}>{s.label}</StatusBadge></span>
                  <span className="mt-0.5 block truncate text-[12px] text-muted">{c.candidateName ?? 'Not linked to a candidate'}{c.jobTitle ? ` · ${c.jobTitle}` : ''}</span>
                  <span className="block text-[11.5px] text-faint">{fmtDate(c.startedAt, tz, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{c.durationSeconds ? ` · ${dur(c.durationSeconds)}` : ''}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function CallMain({ call, tz }: { call: CallData; tz: string }) {
  const linked = call.matchStatus === 'linked';
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-[17px] font-bold text-ink">{call.title ?? 'Untitled call'}</h2>
            <p className="mt-0.5 text-[12.5px] text-muted">{fmtDate(call.startedAt, tz, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{call.durationSeconds ? ` · ${dur(call.durationSeconds)}` : ''}{call.ownerName ? ` · ${call.ownerName}` : ''}</p>
            {linked && call.candidateId && (
              <p className="mt-1 text-[13px]"><Link href={`/people/${call.candidateId}`} className="font-semibold text-link hover:underline">{call.candidateName ?? 'Candidate'}</Link>{call.jobId && <> · <Link href={`/jobs/${call.jobId}`} className="text-link hover:underline">{call.jobTitle ?? 'Job'}</Link></>}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {call.krispUrl && <a href={call.krispUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-line-strong px-2.5 text-[13px] font-semibold hover:bg-subtle"><Icon name="external" size={16} />Open in Krisp</a>}
            {call.canTasks && call.actionItems.length > 0 && <ActionItemsButton call={call} />}
          </div>
        </div>
        <ConsentRow call={call} />
      </Panel>

      {call.canLink && !linked && <LinkPanel call={call} />}
      {call.canLink && linked && !call.jobId && <AlertBanner tone="warn" title="Choose the job for this call">Analysis compares the transcript with a job&rsquo;s confirmed criteria. <LinkPanel call={call} compact /></AlertBanner>}
      {call.hasTranscript && call.canReadTranscript && call.canLink && <SpeakerPanel call={call} />}

      {!call.canReadTranscript ? (
        <Panel><EmptyState compact title="Transcript access is restricted" body="Your role can see call details and reviewed findings, but not full transcripts." /></Panel>
      ) : (
        <Transcript call={call} tz={tz} />
      )}
    </div>
  );
}

function ConsentRow({ call }: { call: CallData }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(call.consentStatus);
  const [source, setSource] = useState(call.consentSource ?? '');
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const tone = call.consentStatus === 'obtained' || call.consentStatus === 'not_required' ? 'ok' : call.consentStatus === 'declined' ? 'danger' : 'warn';
  const label = { obtained: 'Consent recorded', not_required: 'Consent not required', declined: 'Consent declined', unknown: 'Consent unknown' }[call.consentStatus] ?? call.consentStatus;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5 text-[12.5px]">
      <Icon name="shield" size={16} className="text-muted" />
      <span className="text-secondary">Recording and transcription consent:</span>
      <StatusBadge tone={tone}>{label}</StatusBadge>
      {call.consentSource && <span className="text-muted">({call.consentSource})</span>}
      {call.canLink && <Button size="sm" variant="quiet" onClick={() => setOpen(true)}>Edit</Button>}
      {call.blockOnConsent && tone !== 'ok' && <span className="text-muted">Workspace policy: analysis needs consent recorded first.</span>}
      <Modal open={open} onOpenChange={setOpen} title="Recording consent" description="Record what was agreed and how. Kestrel stores this status; it does not obtain legal consent itself."
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={pending} onClick={() => start(async () => {
          const r = await setConsent(call.id, status as 'unknown', source || null);
          if (!r.ok) { toast({ tone: 'danger', title: 'Not saved', body: r.error }); return; }
          toast({ tone: 'ok', title: 'Consent status saved' }); setOpen(false); router.refresh();
        })}>Save</Button></>}>
        <div className="space-y-3">
          <Field label="Status">{(p) => <Select value={status} onChange={(e) => setStatus(e.target.value)} {...p}><option value="unknown">Unknown</option><option value="obtained">Obtained</option><option value="declined">Declined</option><option value="not_required">Not required</option></Select>}</Field>
          <Field label="Source" help="For example: agreed verbally at the start of the call, or in the calendar invitation.">{(p) => <Input value={source} maxLength={200} onChange={(e) => setSource(e.target.value)} {...p} />}</Field>
        </div>
      </Modal>
    </div>
  );
}

function LinkPanel({ call, compact }: { call: CallData; compact?: boolean }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ id: string; full_name: string; current_employer: string | null }[]>([]);
  const [cand, setCand] = useState<{ id: string; name: string } | null>(call.candidateId ? { id: call.candidateId, name: call.candidateName ?? 'Candidate' } : null);
  const [opps, setOpps] = useState<{ id: string; jobId: string; jobTitle: string }[]>(call.opportunities);
  const [jobId, setJobId] = useState<string>(call.jobId ?? call.opportunities[0]?.jobId ?? '');
  const external = call.attendees.map((a) => a.email).filter((e): e is string => !!e);
  const [remember, setRemember] = useState(false);
  const [rememberEmail, setRememberEmail] = useState(external[0] ?? '');
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();

  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(async () => { const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`); if (r.ok) setResults((await r.json()).candidates ?? []); }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const choose = async (id: string, name: string) => {
    setCand({ id, name }); setResults([]); setQ('');
    const r = await fetch(`/api/calls/opportunities?candidate=${id}`);
    const list = r.ok ? ((await r.json()).opportunities as { id: string; jobId: string; jobTitle: string }[]) : [];
    setOpps(list); setJobId(list[0]?.jobId ?? '');
  };

  const body = (
    <div className={cx('space-y-3', !compact && 'p-4')}>
      {!compact && call.matchReason && <p className="text-[12.5px] text-muted">Not linked automatically: {call.matchReason}.</p>}
      {!compact && call.attendees.length > 0 && <p className="text-[12.5px] text-secondary">Attendees: {call.attendees.map((a) => a.name ?? a.email).filter(Boolean).join(', ')}</p>}
      {!cand || !compact ? (
        <div>
          {cand && <p className="mb-2 text-[13px]">Candidate: <span className="font-semibold">{cand.name}</span> <button className="ml-1 text-[12px] font-semibold text-link" onClick={() => setCand(null)}>Change</button></p>}
          {!cand && <>
            <SearchField label="Find the candidate" placeholder="Search people by name or company" value={q} onChange={(e) => setQ(e.target.value)} />
            {results.length > 0 && (
              <ul className="mt-1 max-h-56 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                {results.map((r) => <li key={r.id}><button className="w-full px-3 py-2 text-left text-[13px] hover:bg-subtle" onClick={() => choose(r.id, r.full_name)}><span className="font-semibold">{r.full_name}</span>{r.current_employer && <span className="text-muted"> · {r.current_employer}</span>}</button></li>)}
              </ul>
            )}
          </>}
        </div>
      ) : null}
      {cand && (
        <Field label="Job">{(p) => (
          <Select value={jobId} onChange={(e) => setJobId(e.target.value)} {...p}>
            <option value="">No job (link to the candidate only)</option>
            {opps.map((o) => <option key={o.id} value={o.jobId}>{o.jobTitle}</option>)}
          </Select>
        )}</Field>
      )}
      {cand && !compact && external.length > 0 && (
        <div className="rounded-lg border border-line bg-subtle p-3">
          <Checkbox checked={remember} onChange={(e) => setRemember(e.target.checked)} label="Remember this attendee email for future calls" />
          {remember && external.length > 1 && <Select className="mt-2" aria-label="Attendee email to remember" value={rememberEmail} onChange={(e) => setRememberEmail(e.target.value)}>{external.map((e) => <option key={e}>{e}</option>)}</Select>}
          <p className="mt-1 text-[11.5px] text-muted">Only when you tick this. Future calls with this address then link to {cand.name} automatically.</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon="link" disabled={!cand} loading={pending} onClick={() => start(async () => {
          const r = await linkMeeting(call.id, cand!.id, jobId || null, remember ? rememberEmail : null);
          if (!r.ok) { toast({ tone: 'danger', title: 'Call not linked', body: r.error }); return; }
          toast({ tone: 'ok', title: 'Call linked' }); router.refresh();
        })}>{compact ? 'Save job' : 'Link meeting'}</Button>
        {!compact && <Button variant="quiet" disabled={pending} onClick={() => start(async () => { const r = await ignoreMeeting(call.id); if (r.ok) { toast({ tone: 'info', title: 'Call ignored', body: 'It is hidden from the queue. Choose All to see it again.' }); router.refresh(); } })}>Ignore this call</Button>}
      </div>
    </div>
  );
  return compact ? <div className="mt-2">{body}</div> : <Panel title="Link this call" subtitle="Calls are never attached silently when the match is unclear.">{body}</Panel>;
}

function SpeakerPanel({ call }: { call: CallData }) {
  const labels = [...new Set(call.segments.map((s) => s.label))];
  const initial = Object.fromEntries(labels.map((l) => [l, call.segments.find((s) => s.label === l)?.role ?? 'unassigned']));
  const [map, setMap] = useState<Record<string, string>>(initial);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const changed = labels.some((l) => map[l] !== initial[l]);
  const hasCandidate = Object.values(map).includes('candidate');
  if (!labels.length) return null;
  return (
    <Panel title="Speakers" subtitle="Assign who is speaking. Only candidate statements count as candidate evidence.">
      <div className="space-y-3 p-4">
        {!call.speakersAssigned && <AlertBanner tone="warn" title="The candidate speaker has not been identified">Until you assign one, analysis cannot run, because recruiter statements must not be treated as candidate evidence.</AlertBanner>}
        <div className="grid gap-2 sm:grid-cols-2">
          {labels.map((l) => (
            <label key={l} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
              <span className="min-w-0"><span className="block truncate text-[13px] font-semibold">{l}</span><span className="block truncate text-[11.5px] text-muted">&ldquo;{call.segments.find((s) => s.label === l)?.text.slice(0, 60)}…&rdquo;</span></span>
              <Select aria-label={`Role for ${l}`} className="w-40" value={map[l]} onChange={(e) => setMap({ ...map, [l]: e.target.value })}>
                <option value="unassigned">Not assigned</option><option value="candidate">Candidate</option><option value="recruiter">Recruiter</option><option value="hiring_manager">Hiring manager</option><option value="other">Other</option>
              </Select>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={!changed} loading={pending} onClick={() => start(async () => {
            const r = await assignSpeakers(call.id, map as Record<string, 'candidate'>);
            if (!r.ok) { toast({ tone: 'danger', title: 'Speakers not saved', body: r.error }); return; }
            toast({ tone: 'ok', title: 'Speakers saved', body: call.analysisStatus === 'complete' ? 'Re-run the analysis so findings use the corrected labels.' : undefined }); router.refresh();
          })}>Save speakers</Button>
          {!hasCandidate && <span className="text-[12px] text-warn">No speaker is marked as the candidate.</span>}
        </div>
      </div>
    </Panel>
  );
}

function ActionItemsButton({ call }: { call: CallData }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <Button size="sm" icon="checklist" loading={pending} onClick={() => start(async () => {
      const r = await actionItemsToTasks(call.id);
      if (!r.ok) { toast({ tone: 'danger', title: 'Tasks not created', body: r.error }); return; }
      toast({ tone: 'ok', title: `${r.data!.created} tasks created`, body: 'They appear in your task list.' }); router.refresh();
    })}>Create tasks from action items</Button>
  );
}
