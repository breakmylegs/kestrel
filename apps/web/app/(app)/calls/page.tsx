import { krisp, ai, candidates, workspaceSvc, can, AppError } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { PageHeader, EmptyState } from '@/components/ui/primitives';
import { CallsWorkspace, type CallData, type QueueItem } from './workspace';

export const metadata = { title: 'Calls' };

export default async function CallsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireCtx();
  const { db } = await boot();
  const sp = await searchParams;
  const filter = sp.filter === 'linked' ? 'linked' : sp.filter === 'all' ? 'all' : sp.filter === 'unmatched' ? 'unmatched' : undefined;
  const list = await krisp.listMeetings(db, ctx.actor, { status: filter ?? 'all', q: sp.q });
  const queue: QueueItem[] = list.map((m) => ({
    id: m.id, title: m.title, startedAt: m.started_at ? new Date(m.started_at).toISOString() : null, durationSeconds: m.duration_seconds, matchStatus: m.match_status, candidateName: m.candidate_name,
    jobTitle: m.job_title, hasTranscript: m.has_transcript, speakersAssigned: m.speakers_assigned, analysisStatus: m.analysis_status, reviewStatus: m.review_status,
  })).filter((m) => filter || m.matchStatus !== 'ignored');
  const selectedId = sp.meeting ?? queue.find((q) => q.matchStatus !== 'linked')?.id ?? queue[0]?.id ?? null;

  let call: CallData | null = null;
  let notFound = false;
  if (selectedId) {
    try {
      const m = await krisp.getMeeting(db, ctx.actor, selectedId, { withTranscript: true });
      const listed = list.find((x) => x.id === m.id);
      const versions = await ai.latestAnalyses(db, ctx.actor, { meetingId: m.id, kind: 'call_assessment' });
      const pick = versions.find((v) => v.id === sp.analysis) ?? versions[0] ?? null;
      const a = pick ? await ai.getAnalysis(db, ctx.actor, pick.id) : null;
      let opps: { id: string; jobId: string; jobTitle: string }[] = [];
      let candidateName: string | null = listed?.candidate_name ?? null;
      if (m.candidateId) {
        try { const cand = await candidates.getCandidate(db, ctx.actor, m.candidateId); opps = cand.opportunities.map((o) => ({ id: o.id, jobId: o.job_id, jobTitle: o.job_title })); candidateName = cand.fullName; } catch { /* access handled above */ }
      }
      const ws = await workspaceSvc.getWorkspace(db, ctx.actor.workspaceId);
      const availability = ai.aiAvailability(ws);
      call = {
        id: m.id, title: m.title, startedAt: m.startedAt?.toISOString() ?? null, durationSeconds: m.durationSeconds, ownerName: listed?.owner_name ?? null, krispUrl: m.krispUrl,
        attendees: m.attendees, notes: m.notes, actionItems: m.actionItems, matchStatus: m.matchStatus, matchReason: m.matchReason, candidateId: m.candidateId, candidateName,
        jobId: m.jobId, jobTitle: listed?.job_title ?? null, consentStatus: m.consentStatus, consentSource: m.consentSource, speakersAssigned: m.speakersAssigned, hasTranscript: m.hasTranscript,
        analysisStatus: m.analysisStatus, opportunities: opps, segments: m.segments.map((s) => ({ seq: s.seq, label: s.speakerLabel, role: s.speakerRole, startMs: s.startMs, text: s.text })),
        canReadTranscript: can(ctx.actor, 'call.read_transcript'), canLink: can(ctx.actor, 'call.link'), canRun: can(ctx.actor, 'ai.run'), canReview: can(ctx.actor, 'ai.review'), canNote: can(ctx.actor, 'note.write'),
        canTasks: can(ctx.actor, 'task.write'), aiAvailable: availability.available, aiReason: availability.reason, blockOnConsent: workspaceSvc.settingsOf(ws).blockAiOnUnknownConsent,
        versions: versions.map((v) => ({ id: v.id, version: v.version, status: v.status, createdAt: v.createdAt.toISOString() })),
        analysis: a ? {
          id: a.id, kind: a.kind, status: a.status as 'succeeded', errorText: a.errorText, output: a.status === 'succeeded' ? a.output : null, coverage: a.coverage, version: a.version, model: a.model,
          humanReviewStatus: a.humanReviewStatus, humanConclusion: a.humanConclusion, createdAt: a.createdAt.toISOString(),
          reviews: a.reviews.map((r) => ({ itemPath: r.itemPath, verdict: r.verdict, comment: r.comment, reviewerName: r.reviewerName, createdAt: r.createdAt.toISOString() })),
        } : null,
      };
    } catch (e) { if (e instanceof AppError) notFound = true; else throw e; }
  }

  return (
    <>
      <PageHeader title="Call review" subtitle="Krisp supplies the transcript. Link the call, label the speakers, then review job-relevant evidence with timestamps." />
      {queue.length === 0 && !filter && !sp.q ? (
        <EmptyState illustration="empty-calls" title="No calls yet" body="Krisp meetings arrive through the webhook or an API sync. Set up Krisp in Settings, then calls appear here for linking and review."
          action={can(ctx.actor, 'integration.own') && <a href="/settings/integrations" className="text-[13px] font-semibold text-link">Set up Krisp</a>} />
      ) : (
        <CallsWorkspace queue={queue} call={call} notFound={notFound} filter={filter ?? 'all'} q={sp.q ?? ''} tz={ctx.user.timezone} />
      )}
    </>
  );
}
