'use server';
import { revalidatePath } from 'next/cache';
import { outreach, ai } from '@kestrel/core';
import type { Channel } from '@kestrel/db';
import { run } from '@/lib/server/action';

export type DraftState = { id: string; version: number; subject: string | null; body: string; channel: Channel; status: string; generatedBy: string };
const shape = (d: { id: string; version: number; subject: string | null; body: string; channel: Channel; status: string; generatedBy: string }): DraftState =>
  ({ id: d.id, version: d.version, subject: d.subject, body: d.body, channel: d.channel, status: d.status, generatedBy: d.generatedBy });

export async function saveDraft(input: {
  draftId?: string | null; version?: number; candidateId: string; candidateJobId?: string | null; channel: Channel; subject?: string | null; body: string;
  tone?: 'concise' | 'conversational' | 'formal' | null; generatedBy?: 'human' | 'ai'; aiAnalysisId?: string | null;
}) {
  return run(async (c, db) => {
    if (input.draftId && input.version !== undefined) {
      return shape(await outreach.updateDraft(db, c.actor, input.draftId, input.version, { subject: input.subject ?? null, body: input.body, channel: input.channel }));
    }
    return shape(await outreach.createDraft(db, c.actor, {
      candidateId: input.candidateId, candidateJobId: input.candidateJobId ?? null, channel: input.channel, subject: input.subject ?? null, body: input.body,
      tone: input.tone ?? null, generatedBy: input.generatedBy ?? 'human', aiAnalysisId: input.aiAnalysisId ?? null,
    }));
  }, 'Draft saved');
}

export async function draftFromTemplate(candidateId: string, candidateJobId: string | null, channel: Channel, templateId: string) {
  return run(async (c, db) => shape(await outreach.createDraft(db, c.actor, { candidateId, candidateJobId, channel, body: '', templateId })), 'Template applied');
}

export async function requestAiDraft(input: { candidateId: string; candidateJobId?: string | null; channel: Channel; tone: 'concise' | 'conversational' | 'formal'; length: 'short' | 'medium' | 'long'; variants: number; pastedReply?: string | null; instructions?: string | null }) {
  return run(async (c, db) => { const a = await ai.requestDraft(db, c.actor, input); return { analysisId: a.id }; });
}

export async function recordCopied(draftId: string) { return run((c, db) => outreach.recordCopied(db, c.actor, draftId)); }

export async function markSent(draftId: string, sentAtIso: string, body: string) {
  return run(async (c, db) => {
    const d = new Date(sentAtIso);
    if (isNaN(d.getTime())) throw new Error('bad date');
    await outreach.markLinkedInSent(db, c.actor, draftId, d, body);
    revalidatePath('/outreach'); revalidatePath('/today');
  }, 'Marked sent');
}

export async function sendViaGmail(draftId: string, confirm: { to: string; subject: string; body: string; expectedVersion: number }) {
  return run(async (c, db) => { const r = await outreach.sendDraftViaGmail(db, c.actor, draftId, confirm); revalidatePath('/today'); return r; });
}

export async function resolveUncertain(messageId: string, wasSent: boolean) {
  return run(async (c, db) => { await outreach.resolveUncertainSend(db, c.actor, messageId, wasSent); revalidatePath('/today'); }, wasSent ? 'Recorded as sent' : 'Recorded as not sent');
}

export async function recordResponse(input: { candidateId: string; candidateJobId?: string | null; outcome: 'positive' | 'neutral' | 'negative' | 'later' | 'no_response' | 'do_not_contact'; responseText?: string | null; respondedAt?: string | null; channel?: string | null; aiSuggestedOutcome?: string | null; aiAnalysisId?: string | null }) {
  return run(async (c, db) => {
    await outreach.recordResponse(db, c.actor, { ...input, respondedAt: input.respondedAt ? new Date(input.respondedAt) : undefined });
    revalidatePath('/today');
  }, 'Response recorded');
}

export async function classifyReply(candidateId: string, candidateJobId: string | null, text: string) {
  return run(async (c, db) => { const a = await ai.requestReplyClassification(db, c.actor, candidateId, candidateJobId, text); return { analysisId: a.id }; });
}

export async function startPlan(candidateJobId: string, preset: 'standard' | 'email_only') {
  return run(async (c, db) => { const r = await outreach.startOutreachPlan(db, c.actor, candidateJobId, preset); revalidatePath('/today'); return r; }, 'Follow-up plan added as tasks');
}

export async function discardDraft(draftId: string) {
  return run(async (c, db) => { await outreach.discardDraft(db, c.actor, draftId); revalidatePath('/outreach'); }, 'Draft discarded');
}

export async function saveTemplate(input: { name: string; channel: Channel; purpose?: string | null; subject?: string | null; body: string; scope: 'personal' | 'shared'; active?: boolean }, templateId?: string | null) {
  return run(async (c, db) => { const t = await outreach.saveTemplate(db, c.actor, input, templateId ?? undefined); revalidatePath('/outreach'); return { id: t.id }; }, 'Template saved');
}

export async function setTemplateActive(templateId: string, active: boolean) {
  return run(async (c, db) => { await outreach.setTemplateActive(db, c.actor, templateId, active); revalidatePath('/outreach'); }, active ? 'Template activated' : 'Template deactivated');
}

export async function templateHistory(templateId: string) {
  return run(async (c, db) => (await outreach.templateHistory(db, c.actor, templateId)).map((v) => ({ version: v.version, subject: v.subject, body: v.body, createdAt: v.createdAt.toISOString() })));
}

export async function getTemplate(templateId: string) {
  return run(async (c, db) => { const t = await outreach.getTemplate(db, c.actor, templateId); return { id: t.id, name: t.name, channel: t.channel as Channel, purpose: t.purpose, scope: t.scope as 'personal' | 'shared', active: t.active, subject: t.subject, body: t.body }; });
}
