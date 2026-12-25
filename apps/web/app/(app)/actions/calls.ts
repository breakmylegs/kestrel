'use server';
import { revalidatePath } from 'next/cache';
import { krisp, ai, records } from '@kestrel/core';
import { run } from '@/lib/server/action';

const refresh = () => { revalidatePath('/calls'); revalidatePath('/today'); };

export async function linkMeeting(meetingId: string, candidateId: string, jobId: string | null, rememberEmail: string | null) {
  return run(async (c, db) => { await krisp.linkMeeting(db, c.actor, meetingId, candidateId, jobId, rememberEmail); refresh(); }, 'Call linked');
}

export async function ignoreMeeting(meetingId: string) {
  return run(async (c, db) => { await krisp.ignoreMeeting(db, c.actor, meetingId); refresh(); }, 'Call ignored');
}

export async function assignSpeakers(meetingId: string, mapping: Record<string, 'candidate' | 'recruiter' | 'hiring_manager' | 'other' | 'unassigned'>) {
  return run(async (c, db) => { await krisp.assignSpeakers(db, c.actor, meetingId, mapping); refresh(); }, 'Speakers saved');
}

export async function setConsent(meetingId: string, status: 'unknown' | 'obtained' | 'declined' | 'not_required', source: string | null) {
  return run(async (c, db) => { await krisp.setConsent(db, c.actor, meetingId, status, source); refresh(); }, 'Consent status saved');
}

export async function actionItemsToTasks(meetingId: string) {
  return run(async (c, db) => { const n = await krisp.actionItemsToTasks(db, c.actor, meetingId); refresh(); return { created: n }; });
}

export async function runCallAnalysis(meetingId: string) {
  return run(async (c, db) => { const a = await ai.requestCallAssessment(db, c.actor, meetingId); refresh(); return { analysisId: a.id }; });
}

export async function reviewFinding(analysisId: string, itemPath: string, verdict: 'confirmed' | 'challenged' | 'incorrect' | 'evidence_added', comment?: string) {
  return run(async (c, db) => { await ai.reviewItem(db, c.actor, analysisId, itemPath, verdict, comment); refresh(); }, 'Review recorded');
}

export async function completeReview(analysisId: string, conclusion: string) {
  return run(async (c, db) => { await ai.completeReview(db, c.actor, analysisId, conclusion); refresh(); }, 'Human review completed');
}

export async function saveCallNote(meetingId: string, candidateId: string, jobId: string | null, body: string) {
  return run(async (c, db) => {
    const n = await records.addNote(db, c.actor, { body, candidateId, jobId, confidentiality: 'internal', relatedType: 'call', relatedId: meetingId });
    return { id: n.id };
  }, 'Call note saved');
}
