'use server';
import { revalidatePath } from 'next/cache';
import { candidates, pipeline, outreach, ai, privacy, importer, records } from '@kestrel/core';
import type { ContactStatus, ResponseOutcome } from '@kestrel/db';
import { run } from '@/lib/server/action';

type CandidateForm = Parameters<typeof candidates.createCandidate>[2];

export async function createCandidateAction(input: CandidateForm, opts: { jobId?: string | null; allowDuplicate?: boolean }) {
  return run(async (c, db) => {
    const cand = await candidates.createCandidate(db, c.actor, input, { jobId: opts.jobId || null, allowDuplicate: !!opts.allowDuplicate, source: 'manual' });
    revalidatePath('/people');
    return { id: cand.id };
  }, 'Person added');
}

export async function checkDuplicatesAction(probe: { emails?: string[]; phones?: string[]; linkedinUrl?: string | null; fullName?: string; currentEmployer?: string | null }) {
  return run(async (c, db) => candidates.findDuplicates(db, c.actor.workspaceId, probe));
}

export async function updateCandidateAction(id: string, version: number, input: Partial<CandidateForm>) {
  return run(async (c, db) => { await candidates.updateCandidate(db, c.actor, id, version, input); revalidatePath(`/people/${id}`); }, 'Profile updated');
}

export async function setDoNotContactAction(id: string, on: boolean, reason?: string) {
  return run(async (c, db) => { await candidates.setDoNotContact(db, c.actor, id, on, reason); revalidatePath(`/people/${id}`); }, on ? 'Marked do not contact' : 'Do-not-contact removed');
}

export async function linkToJobAction(candidateIds: string[], jobId: string) {
  return run(async (c, db) => { const r = await candidates.linkToJobs(db, c.actor, candidateIds, jobId); revalidatePath('/people'); return r; });
}

export async function mergeAction(survivorId: string, mergedId: string, choices: Record<string, 'survivor' | 'merged'>) {
  return run(async (c, db) => { await candidates.mergeCandidates(db, c.actor, survivorId, mergedId, choices as never); revalidatePath(`/people/${survivorId}`); }, 'Records merged');
}

export async function previewImportAction(csv: string, mapping?: Record<string, string>) {
  return run(async (c, db) => importer.previewImport(db, c.actor, csv, mapping as Record<string, importer.ImportField | ''> | undefined));
}

export async function commitImportAction(input: { csv: string; mapping: Record<string, string>; jobId?: string | null; skipRows: number[] }) {
  return run(async (c, db) => { const r = await importer.commitImport(db, c.actor, input); revalidatePath('/people'); return r; });
}

export async function setContactStatusAction(candidateJobId: string, status: ContactStatus, candidateId: string) {
  return run(async (c, db) => { await pipeline.setContactStatus(db, c.actor, candidateJobId, status); revalidatePath(`/people/${candidateId}`); }, 'Contact status updated');
}

export async function setNextActionAction(candidateJobId: string, next: string | null, due: string | null, candidateId: string) {
  return run(async (c, db) => { await pipeline.setNextAction(db, c.actor, candidateJobId, next, due ? new Date(due) : null); revalidatePath(`/people/${candidateId}`); }, 'Next action saved');
}

export async function recordResponseAction(input: { candidateId: string; candidateJobId?: string | null; outcome: ResponseOutcome; responseText?: string | null; respondedAt?: string | null; channel?: string | null; aiSuggestedOutcome?: string | null; aiAnalysisId?: string | null }) {
  return run(async (c, db) => {
    await outreach.recordResponse(db, c.actor, { ...input, respondedAt: input.respondedAt ? new Date(input.respondedAt) : undefined });
    revalidatePath(`/people/${input.candidateId}`);
  }, 'Response recorded');
}

export async function suggestReplyOutcomeAction(candidateId: string, candidateJobId: string | null, text: string) {
  return run(async (c, db) => { const a = await ai.requestReplyClassification(db, c.actor, candidateId, candidateJobId, text); return { analysisId: a.id }; });
}

export async function analysisStatusAction(analysisId: string) {
  return run(async (c, db) => {
    const a = await ai.getAnalysis(db, c.actor, analysisId);
    return { status: a.status, output: a.status === 'succeeded' ? (a.output as Record<string, unknown>) : null, errorText: a.errorText };
  });
}

export async function requestCvAssessmentAction(candidateJobId: string, candidateId: string) {
  return run(async (c, db) => { const a = await ai.requestCvAssessment(db, c.actor, candidateJobId); revalidatePath(`/people/${candidateId}`); return { analysisId: a.id }; }, 'Assessment queued');
}

export async function reviewItemAction(analysisId: string, itemPath: string, verdict: 'confirmed' | 'challenged' | 'incorrect' | 'evidence_added', comment?: string, addedEvidence?: string) {
  return run(async (c, db) => { await ai.reviewItem(db, c.actor, analysisId, itemPath, verdict, comment, addedEvidence); }, 'Review recorded');
}

export async function completeReviewAction(analysisId: string, conclusion: string, candidateId: string) {
  return run(async (c, db) => { await ai.completeReview(db, c.actor, analysisId, conclusion); revalidatePath(`/people/${candidateId}`); }, 'Review completed');
}

export async function resolveUncertainAction(messageId: string, wasSent: boolean, candidateId: string) {
  return run(async (c, db) => { await outreach.resolveUncertainSend(db, c.actor, messageId, wasSent); revalidatePath(`/people/${candidateId}`); }, 'Send result recorded');
}

export async function scheduleDeletionAction(candidateId: string, days: number) {
  return run(async (c, db) => { const d = await privacy.scheduleDeletion(db, c.actor, candidateId, days); revalidatePath(`/people/${candidateId}`); return { when: d.toISOString() }; }, 'Deletion scheduled');
}

export async function cancelDeletionAction(candidateId: string) {
  return run(async (c, db) => { await privacy.cancelDeletion(db, c.actor, candidateId); revalidatePath(`/people/${candidateId}`); }, 'Scheduled deletion cancelled');
}

export async function deleteNowAction(candidateId: string, confirmName: string) {
  return run(async (c, db) => { await privacy.deleteCandidateNow(db, c.actor, candidateId, confirmName); revalidatePath('/people'); }, 'Person deleted');
}

export async function loadTimelineAction(candidateId: string, before: string) {
  return run(async (c, db) => (await records.timeline(db, c.actor, { candidateId, before: new Date(before), limit: 50 })).map((a) => ({ ...a, occurredAt: a.occurredAt.toISOString() })));
}


