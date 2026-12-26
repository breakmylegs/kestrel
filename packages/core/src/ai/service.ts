import { eq, and, desc, sql, asc } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Db, type DbOrTx } from '@kestrel/db';
import { config } from '../config';
import { type Actor, requirePerm } from '../permissions';
import { recordActivity, audit } from '../audit';
import { NotFoundError, ValidationError, AppError } from '../errors';
import { sha256Hex } from '../crypto';
import { enqueue } from '../queue';
import { providers, AiProviderError } from '../providers';
import { scrub } from '../logger';
import { redact, categoriesFor } from './redact';
import {
  SYSTEM_RULES, TASK_INSTRUCTIONS, PROMPT_VERSION, SCHEMA_VERSION, sourceBlock, BANNED_CONCLUSIONS,
  CRITERIA_SCHEMA, CV_SCHEMA, CALL_SCHEMA, DRAFT_SCHEMA, REPLY_SCHEMA, CriteriaOut, CvOut, CallOut, DraftOut, ReplyOut, type CvOutT,
} from './prompts';
import { assertJobAccess, activeCriteria, insertProposedCriteria } from '../services/jobs';
import { assertCandidateAccess } from '../services/candidates';
import { getOpportunity } from '../services/pipeline';
import { latestCv } from '../services/documents';
import { healthEvent } from '../services/outreach';
import { settingsOf, getWorkspace } from '../services/workspace';

export type AnalysisKind = 'criteria_extraction' | 'cv_assessment' | 'call_assessment' | 'draft' | 'reply_classification';
const MAX_SOURCE_CHARS = 60_000; // keeps every request well under the gateway's 256 KB body limit

// ---------------------------------------------------------------- deterministic evidence coverage
const STATUS_SCORE: Record<string, number> = { met: 1, partially_met: 0.5, not_evidenced: 0, contradictory: 0 };

/** Evidence coverage = weighted share of confirmed criteria with supporting evidence. Application logic, not the model. */
export function evidenceCoverage(criteria: { key: string; weight: number }[], statuses: { criterion_id: string; status: string }[]): number | null {
  if (!criteria.length) return null;
  let total = 0, got = 0;
  for (const c of criteria) {
    const s = statuses.find((x) => x.criterion_id === c.key)?.status ?? 'not_evidenced';
    total += c.weight;
    got += c.weight * (STATUS_SCORE[s] ?? 0);
  }
  return total ? Math.round((got / total) * 100) : null;
}

export function aiAvailability(ws?: { settings: schema.WorkspaceSettings }) {
  const cfg = config();
  if (cfg.AI_PROVIDER === 'none') return { available: false, reason: 'AI is switched off for this installation.' };
  if (ws && settingsOf(ws).aiEnabled === false) return { available: false, reason: 'An administrator has switched AI off for this workspace.' };
  if (!providers().ai.configured()) return { available: false, reason: 'The AI provider is not configured. The CRM works normally without it.' };
  return { available: true, reason: null as string | null };
}

async function guard(db: Db, actor: Actor) {
  requirePerm(actor, 'ai.run');
  const ws = await getWorkspace(db, actor.workspaceId);
  const a = aiAvailability(ws);
  if (!a.available) throw new AppError('ai_unavailable', a.reason!, 409);
  return ws;
}

async function createAnalysis(tx: DbOrTx, actor: Actor, kind: AnalysisKind, refs: Partial<typeof schema.aiAnalysis.$inferInsert>, queue: Parameters<typeof enqueue>[1], extra: Record<string, unknown> = {}) {
  const prev = await tx.select({ v: schema.aiAnalysis.version }).from(schema.aiAnalysis).where(and(eq(schema.aiAnalysis.kind, kind),
    refs.candidateJobId ? eq(schema.aiAnalysis.candidateJobId, refs.candidateJobId) : refs.meetingId ? eq(schema.aiAnalysis.meetingId, refs.meetingId) : refs.jobId ? eq(schema.aiAnalysis.jobId, refs.jobId) : sql`false`))
    .orderBy(desc(schema.aiAnalysis.version)).limit(1);
  const cfg = config();
  const [a] = await tx.insert(schema.aiAnalysis).values({
    workspaceId: actor.workspaceId, kind, ...refs, version: (prev[0]?.v ?? 0) + 1, status: 'queued', provider: cfg.AI_PROVIDER,
    model: kind === 'draft' || kind === 'reply_classification' ? cfg.AI_MODEL_DRAFTING : cfg.AI_MODEL_ANALYSIS,
    promptVersion: PROMPT_VERSION, schemaVersion: SCHEMA_VERSION, inputCategories: categoriesFor(kind), requestedBy: actor.userId,
  }).returning();
  await enqueue(tx, queue, { analysisId: a!.id, workspaceId: actor.workspaceId, ...extra }, { maxAttempts: 2 });
  await recordActivity(tx, actor, { type: 'ai.requested', summary: `AI ${kind.replace(/_/g, ' ')} requested`, candidateId: refs.candidateId, jobId: refs.jobId, candidateJobId: refs.candidateJobId, data: { analysisId: a!.id } });
  return a!;
}

// ---------------------------------------------------------------- requests (web / MCP)
export async function requestCriteriaExtraction(db: Db, actor: Actor, jobId: string) {
  await guard(db, actor);
  requirePerm(actor, 'criteria.write');
  const j = await assertJobAccess(db, actor, jobId);
  if (!(j.description || j.recruiterNotes || j.hiringManagerNotes)?.trim()) throw new ValidationError('Add a job description or notes first.');
  return db.transaction((tx) => createAnalysis(tx, actor, 'criteria_extraction', { jobId }, 'ai.criteria'));
}

export async function requestCvAssessment(db: Db, actor: Actor, candidateJobId: string) {
  await guard(db, actor);
  const cj = await getOpportunity(db, actor, candidateJobId);
  const crit = await activeCriteria(db, cj.jobId);
  if (!crit.length) throw new ValidationError('Confirm at least one job criterion before running an assessment.');
  const cv = await latestCv(db, cj.candidateId);
  if (!cv || cv.extractionStatus !== 'complete') throw new ValidationError('Upload a CV with readable text first.');
  return db.transaction(async (tx) => {
    const a = await createAnalysis(tx, actor, 'cv_assessment', { candidateId: cj.candidateId, jobId: cj.jobId, candidateJobId, documentId: cv.id }, 'ai.cv_assessment');
    await tx.update(schema.candidateJob).set({ aiAssessmentStatus: 'queued' }).where(eq(schema.candidateJob.id, candidateJobId));
    return a;
  });
}

export async function requestCallAssessment(db: Db, actor: Actor, meetingId: string) {
  const ws = await guard(db, actor);
  const [m] = await db.select().from(schema.krispMeeting).where(and(eq(schema.krispMeeting.id, meetingId), eq(schema.krispMeeting.workspaceId, actor.workspaceId)));
  if (!m) throw new NotFoundError('Call');
  if (!m.candidateId || !m.jobId) throw new ValidationError('Link the call to a candidate and a job first.');
  await assertCandidateAccess(db, actor, m.candidateId);
  if (!m.hasTranscript) throw new ValidationError('This call has no transcript yet.');
  if (!m.speakersAssigned) throw new ValidationError('Assign the candidate speaker first, so recruiter statements are not treated as candidate evidence.');
  if (settingsOf(ws).blockAiOnUnknownConsent && m.consentStatus !== 'obtained' && m.consentStatus !== 'not_required') {
    throw new ValidationError('Recording consent is not recorded for this call. Record the consent status before running analysis (workspace policy).');
  }
  const [cj] = await db.select().from(schema.candidateJob).where(and(eq(schema.candidateJob.candidateId, m.candidateId), eq(schema.candidateJob.jobId, m.jobId)));
  return db.transaction(async (tx) => {
    const a = await createAnalysis(tx, actor, 'call_assessment', { candidateId: m.candidateId, jobId: m.jobId, candidateJobId: cj?.id ?? null, meetingId }, 'ai.call_assessment');
    await tx.update(schema.krispMeeting).set({ analysisStatus: 'queued' }).where(eq(schema.krispMeeting.id, meetingId));
    return a;
  });
}

export const DraftRequest = z.object({
  candidateId: z.string().uuid(), candidateJobId: z.string().uuid().optional().nullable(),
  channel: z.enum(schema.CHANNELS), tone: z.enum(['concise', 'conversational', 'formal']).default('conversational'),
  length: z.enum(['short', 'medium', 'long']).default('short'), variants: z.coerce.number().int().min(1).max(3).default(1),
  pastedReply: z.string().max(10_000).optional().nullable(), instructions: z.string().max(500).optional().nullable(),
});

export async function requestDraft(db: Db, actor: Actor, input: z.input<typeof DraftRequest>) {
  await guard(db, actor);
  requirePerm(actor, 'outreach.draft');
  const v = DraftRequest.parse(input);
  await assertCandidateAccess(db, actor, v.candidateId);
  let jobId: string | null = null;
  if (v.candidateJobId) jobId = (await getOpportunity(db, actor, v.candidateJobId)).jobId;
  return db.transaction((tx) => createAnalysis(tx, actor, 'draft', { candidateId: v.candidateId, jobId, candidateJobId: v.candidateJobId ?? null }, 'ai.draft', { request: v }));
}

export async function requestReplyClassification(db: Db, actor: Actor, candidateId: string, candidateJobId: string | null, text: string) {
  await guard(db, actor);
  requirePerm(actor, 'response.record');
  await assertCandidateAccess(db, actor, candidateId);
  const t = z.string().trim().min(2).max(10_000).parse(text);
  return db.transaction((tx) => createAnalysis(tx, actor, 'reply_classification', { candidateId, candidateJobId }, 'ai.reply_classify', { text: redact(t).text }));
}

// ---------------------------------------------------------------- execution (worker)
type Built = { system: string; input: string; schemaName: string; jsonSchema: Record<string, unknown>; validate: (o: unknown) => unknown; model: string; maxOutputTokens: number; criteria?: schema.CriterionRow[] };

/** Whitespace-, case- and punctuation-insensitive check that a quoted excerpt appears in the source the model saw. */
export function quoteFound(source: string, excerpt: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[‘’“”]/g, "'").replace(/[^a-z0-9\[\]' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const s = norm(source);
  // An excerpt may join parts with an ellipsis; every substantial part must appear in the source.
  const parts = excerpt.split(/\.\.\.|…/).map(norm).filter((p) => p.length >= 8);
  if (!parts.length) return true; // too short to judge either way
  return parts.every((p) => s.includes(p));
}

function clip(s: string, n = MAX_SOURCE_CHARS) { return s.length > n ? s.slice(0, n) + '\n[truncated]' : s; }
const mmss = (ms: number | null) => (ms === null ? '' : `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`);

function criteriaBlock(crit: schema.CriterionRow[]) {
  return sourceBlock('confirmed_criteria', {}, crit.map((c) => `${c.key} [${c.requirement}, weight ${c.weight}] ${c.name}${c.description ? `: ${c.description}` : ''}${c.evidenceGuidance ? `\n   Evidence guidance: ${c.evidenceGuidance}` : ''}`).join('\n'));
}

async function cvBlock(db: DbOrTx, doc: schema.DocumentRow, candidateName: string) {
  const blocks = (doc.pageMap ?? []).map((b) => `[page ${b.page}, paragraph ${b.paragraph}] ${b.text}`).join('\n');
  return sourceBlock('cv', { document_id: doc.id }, clip(redact(blocks, { names: [candidateName] }).text));
}

async function build(db: Db, a: schema.AnalysisRow, extra: Record<string, unknown>): Promise<Built> {
  const cfg = config();
  if (a.kind === 'criteria_extraction') {
    const [j] = await db.select().from(schema.job).where(eq(schema.job.id, a.jobId!));
    const input = [
      sourceBlock('job_description', { provenance: 'original job description' }, clip(j!.description ?? '', 30_000)),
      sourceBlock('recruiter_notes', {}, clip(j!.recruiterNotes ?? '', 10_000)),
      sourceBlock('hiring_manager_notes', {}, clip(j!.hiringManagerNotes ?? '', 10_000)),
      sourceBlock('disqualifiers', {}, clip(j!.disqualifiers ?? '', 3000)),
    ].join('\n\n');
    return { system: `${SYSTEM_RULES}\n\nTask: ${TASK_INSTRUCTIONS.criteria}`, input: `Job title: ${j!.title}\n\n${input}`, schemaName: 'job_criteria', jsonSchema: CRITERIA_SCHEMA, validate: (o) => CriteriaOut.parse(o), model: cfg.AI_MODEL_ANALYSIS, maxOutputTokens: 4000 };
  }
  if (a.kind === 'cv_assessment') {
    const crit = await activeCriteria(db, a.jobId!);
    const [doc] = await db.select().from(schema.candidateDocument).where(eq(schema.candidateDocument.id, a.documentId!));
    const [c] = await db.select().from(schema.candidate).where(eq(schema.candidate.id, a.candidateId!));
    const [j] = await db.select().from(schema.job).where(eq(schema.job.id, a.jobId!));
    if (!doc?.pageMap?.length) throw new AiProviderError('invalid_output', 'CV has no extracted text');
    const input = [
      `Job title: ${j!.title}`, criteriaBlock(crit),
      sourceBlock('recruiter_notes', { precedence: '2' }, clip(redact(`${j!.recruiterNotes ?? ''}\n${j!.hiringManagerNotes ?? ''}`).text, 8000)),
      sourceBlock('job_description', { precedence: '3' }, clip(j!.description ?? '', 15_000)),
      await cvBlock(db, doc, c!.fullName),
    ].join('\n\n');
    return { system: `${SYSTEM_RULES}\n\nTask: ${TASK_INSTRUCTIONS.cv}\nPrecedence: confirmed criteria first, then recruiter and hiring-manager notes, then the job description wording.`, input, schemaName: 'cv_assessment', jsonSchema: CV_SCHEMA, validate: (o) => CvOut.parse(o), model: cfg.AI_MODEL_ANALYSIS, maxOutputTokens: 6000, criteria: crit };
  }
  if (a.kind === 'call_assessment') {
    const crit = await activeCriteria(db, a.jobId!);
    const [c] = await db.select().from(schema.candidate).where(eq(schema.candidate.id, a.candidateId!));
    const segs = await db.select().from(schema.transcriptSegment).where(eq(schema.transcriptSegment.meetingId, a.meetingId!)).orderBy(asc(schema.transcriptSegment.seq));
    const role = (r: string) => (r === 'candidate' ? 'CANDIDATE' : r === 'recruiter' ? 'RECRUITER' : r === 'hiring_manager' ? 'HIRING MANAGER' : 'OTHER');
    const transcript = segs.map((s) => `#${s.seq} [${mmss(s.startMs)}] ${role(s.speakerRole)}: ${s.text}`).join('\n');
    const cv = await latestCv(db, a.candidateId!);
    const parts = [criteriaBlock(crit), sourceBlock('transcript', { meeting_id: a.meetingId! }, clip(redact(transcript, { names: [c!.fullName] }).text, 45_000))];
    if (cv?.pageMap?.length) parts.push(await cvBlock(db, cv, c!.fullName));
    return { system: `${SYSTEM_RULES}\n\nTask: ${TASK_INSTRUCTIONS.call}`, input: parts.join('\n\n'), schemaName: 'call_assessment', jsonSchema: CALL_SCHEMA, validate: (o) => CallOut.parse(o), model: cfg.AI_MODEL_ANALYSIS, maxOutputTokens: 7000, criteria: crit };
  }
  if (a.kind === 'draft') {
    const req = DraftRequest.parse(extra.request);
    const [c] = await db.select().from(schema.candidate).where(eq(schema.candidate.id, a.candidateId!));
    const parts: string[] = [];
    const first = c!.preferredName || c!.fullName.split(/\s+/)[0]!;
    parts.push(sourceBlock('candidate', {}, `First name: ${first}\nCurrent title: ${c!.currentTitle ?? 'unknown'}\nCurrent employer: ${c!.currentEmployer ?? 'unknown'}`));
    if (a.jobId) {
      const [j] = await db.select().from(schema.job).where(eq(schema.job.id, a.jobId));
      const [co] = j!.companyId ? await db.select().from(schema.company).where(eq(schema.company.id, j!.companyId)) : [];
      parts.push(sourceBlock('job', {}, `Title: ${j!.title}\nCompany: ${co?.name ?? 'confidential'}\nLocation: ${j!.location ?? 'not stated'}\nWork arrangement: ${j!.workArrangement ?? 'not stated'}\nSell points: ${j!.sellPoints ?? 'none recorded'}`));
      parts.push(criteriaBlock(await activeCriteria(db, a.jobId)));
    }
    const cv = await latestCv(db, a.candidateId!);
    if (cv?.pageMap?.length) parts.push(await cvBlock(db, { ...cv, pageMap: cv.pageMap.slice(0, 40) }, c!.fullName));
    if (a.candidateJobId) {
      const prior = await db.select({ channel: schema.outboundMessage.channel, body: schema.outboundMessage.body, sentAt: schema.outboundMessage.sentAt }).from(schema.outboundMessage)
        .where(and(eq(schema.outboundMessage.candidateJobId, a.candidateJobId), sql`${schema.outboundMessage.status} in ('sent','marked_sent')`)).orderBy(desc(schema.outboundMessage.sentAt)).limit(3);
      if (prior.length) parts.push(sourceBlock('previous_outreach', {}, prior.map((p) => `${p.channel} on ${p.sentAt?.toISOString().slice(0, 10)}: ${redact(p.body).text}`).join('\n---\n')));
    }
    if (req.pastedReply) parts.push(sourceBlock('candidate_reply', {}, redact(req.pastedReply, { names: [] }).text));
    const limit = req.channel === 'linkedin_connection' ? 300 : req.channel.startsWith('linkedin') ? 1900 : req.length === 'short' ? 900 : req.length === 'medium' ? 1600 : 2500;
    const ask = `Channel: ${req.channel}. Tone: ${req.tone}. Length: ${req.length}, at most ${limit} characters. Variants: ${req.variants}. Sign off as the recruiter (no name needed).${req.instructions ? `\nRecruiter instruction: ${req.instructions.replace(/[<>]/g, '')}` : ''}`;
    return { system: `${SYSTEM_RULES}\n\nTask: ${TASK_INSTRUCTIONS.draft}`, input: `${ask}\n\n${parts.join('\n\n')}`, schemaName: 'outreach_draft', jsonSchema: DRAFT_SCHEMA, validate: (o) => DraftOut.parse(o), model: cfg.AI_MODEL_DRAFTING, maxOutputTokens: 3000 };
  }
  const text = String(extra.text ?? '');
  return { system: `${SYSTEM_RULES}\n\nTask: ${TASK_INSTRUCTIONS.reply}`, input: sourceBlock('candidate_reply', {}, clip(text, 10_000)), schemaName: 'reply_classification', jsonSchema: REPLY_SCHEMA, validate: (o) => ReplyOut.parse(o), model: cfg.AI_MODEL_DRAFTING, maxOutputTokens: 1500 };
}

function checkBanned(o: unknown) {
  const s = JSON.stringify(o);
  for (const re of BANNED_CONCLUSIONS) if (re.test(s)) throw new AiProviderError('invalid_output', 'Output contained a prohibited conclusion');
}

/** Worker entry point. Never throws for AI failures: they are recorded on the analysis and the CRM carries on. */
export async function runAnalysis(db: Db, analysisId: string, extra: Record<string, unknown> = {}) {
  const [a] = await db.select().from(schema.aiAnalysis).where(eq(schema.aiAnalysis.id, analysisId));
  if (!a || a.status === 'succeeded') return;
  const started = new Date();
  await db.update(schema.aiAnalysis).set({ status: 'running', startedAt: started }).where(eq(schema.aiAnalysis.id, analysisId));
  try {
    const b = await build(db, a, extra);
    const inputHash = sha256Hex(b.system + '\n' + b.input + '\n' + b.model);
    const res = await providers().ai.run({ model: b.model, system: b.system, input: b.input, schemaName: b.schemaName, jsonSchema: b.jsonSchema, maxOutputTokens: b.maxOutputTokens });
    let output: unknown;
    try { output = b.validate(res.output); } catch { throw new AiProviderError('invalid_output', 'The model reply did not match the required schema'); }
    checkBanned(output);
    // Every quoted excerpt is checked against the exact (redacted) source text the model was given.
    let unverified = 0;
    if (a.kind === 'cv_assessment') {
      for (const c of (output as CvOutT).criteria) for (const ev of c.evidence as (typeof c.evidence[number] & { verified?: boolean })[]) { ev.verified = quoteFound(b.input, ev.excerpt); if (!ev.verified) unverified++; }
    }
    if (a.kind === 'call_assessment') {
      const o = output as Record<string, unknown>;
      for (const v of Object.values(o)) if (Array.isArray(v)) for (const f of v as { excerpt?: string; verified?: boolean }[]) if (f && typeof f === 'object' && typeof f.excerpt === 'string' && f.excerpt) { f.verified = quoteFound(b.input, f.excerpt); if (!f.verified) unverified++; }
    }
    if (unverified) (output as Record<string, unknown>).unverified_quotes = unverified;
    let coverage: number | null = null;
    if (a.kind === 'cv_assessment' && b.criteria) {
      const o = output as CvOutT;
      o.criteria = o.criteria.filter((x) => b.criteria!.some((c) => c.key === x.criterion_id)); // drop invented criteria
      coverage = evidenceCoverage(b.criteria, o.criteria);
    }
    await db.transaction(async (tx) => {
      await tx.update(schema.aiAnalysis).set({
        status: 'succeeded', output, coverage, model: res.model, requestId: res.requestId ?? null, inputHash, inputTokens: res.inputTokens ?? null, outputTokens: res.outputTokens ?? null,
        finishedAt: new Date(), criteriaSnapshot: b.criteria?.map((c) => ({ key: c.key, name: c.name, requirement: c.requirement, weight: c.weight })) ?? null,
      }).where(eq(schema.aiAnalysis.id, analysisId));
      if (a.kind === 'criteria_extraction') {
        const o = output as z.infer<typeof CriteriaOut>;
        await insertProposedCriteria(tx, a.workspaceId, a.jobId!, analysisId, [
          ...o.required.map((r) => ({ name: r.name, description: r.description, requirement: 'required' as const, evidenceGuidance: r.evidence_guidance })),
          ...o.preferred.map((r) => ({ name: r.name, description: r.description, requirement: 'preferred' as const, evidenceGuidance: r.evidence_guidance })),
        ]);
      }
      if (a.kind === 'cv_assessment' && a.candidateJobId) await tx.update(schema.candidateJob).set({ aiAssessmentStatus: 'complete', humanReviewStatus: 'not_started' }).where(eq(schema.candidateJob.id, a.candidateJobId));
      if (a.kind === 'call_assessment' && a.meetingId) await tx.update(schema.krispMeeting).set({ analysisStatus: 'complete', reviewStatus: 'not_started' }).where(eq(schema.krispMeeting.id, a.meetingId));
      await tx.insert(schema.activity).values({ workspaceId: a.workspaceId, actorKind: 'system', type: 'ai.completed', summary: `AI ${a.kind.replace(/_/g, ' ')} ready for human review`, candidateId: a.candidateId, jobId: a.jobId, candidateJobId: a.candidateJobId, data: { analysisId } });
    });
    await healthEvent(db, a.workspaceId, 'ai', true);
  } catch (e) {
    const code = e instanceof AiProviderError ? e.code : 'provider_error';
    await db.update(schema.aiAnalysis).set({ status: 'failed', errorCode: code, errorDetail: scrub(e, 300), finishedAt: new Date() }).where(eq(schema.aiAnalysis.id, analysisId));
    if (a.kind === 'cv_assessment' && a.candidateJobId) await db.update(schema.candidateJob).set({ aiAssessmentStatus: 'failed' }).where(eq(schema.candidateJob.id, a.candidateJobId));
    if (a.kind === 'call_assessment' && a.meetingId) await db.update(schema.krispMeeting).set({ analysisStatus: 'failed' }).where(eq(schema.krispMeeting.id, a.meetingId));
    await healthEvent(db, a.workspaceId, 'ai', false, null, code, scrub(e));
    if (e instanceof AiProviderError && e.retryable) throw e; // let the queue retry rate limits and outages once
  }
}

export const AI_ERROR_TEXT: Record<string, string> = {
  not_configured: 'The AI provider is not configured.', insufficient_quota: 'The AI budget is used up. Ask an administrator to review it.',
  rate_limited: 'The AI provider is busy. Try again in a minute.', timeout: 'The AI provider did not answer in time.',
  invalid_output: 'The AI reply was not in the required format, so it was discarded.', model_unavailable: 'The configured AI model is unavailable.',
  context_too_large: 'The sources are too long for the model. Shorten the CV or notes.', provider_error: 'The AI provider returned an error.',
  refused: 'The AI provider declined this request.',
};

// ---------------------------------------------------------------- reads and human review
export async function getAnalysis(db: Db, actor: Actor, analysisId: string) {
  requirePerm(actor, 'record.read');
  const [a] = await db.select().from(schema.aiAnalysis).where(and(eq(schema.aiAnalysis.id, analysisId), eq(schema.aiAnalysis.workspaceId, actor.workspaceId)));
  if (!a) throw new NotFoundError('Assessment');
  if (a.candidateId) await assertCandidateAccess(db, actor, a.candidateId);
  else if (a.jobId) await assertJobAccess(db, actor, a.jobId);
  const reviews = await db.select({ id: schema.aiAnalysisReview.id, itemPath: schema.aiAnalysisReview.itemPath, verdict: schema.aiAnalysisReview.verdict, comment: schema.aiAnalysisReview.comment, addedEvidence: schema.aiAnalysisReview.addedEvidence, createdAt: schema.aiAnalysisReview.createdAt, reviewerName: schema.appUser.displayName })
    .from(schema.aiAnalysisReview).leftJoin(schema.appUser, eq(schema.appUser.id, schema.aiAnalysisReview.reviewerId)).where(eq(schema.aiAnalysisReview.analysisId, analysisId)).orderBy(desc(schema.aiAnalysisReview.createdAt));
  return { ...a, reviews, errorText: a.errorCode ? AI_ERROR_TEXT[a.errorCode] ?? 'The analysis failed.' : null };
}

export async function latestAnalyses(db: Db, actor: Actor, where: { candidateJobId?: string; meetingId?: string; jobId?: string; kind: AnalysisKind }) {
  requirePerm(actor, 'record.read');
  const conds = [eq(schema.aiAnalysis.workspaceId, actor.workspaceId), eq(schema.aiAnalysis.kind, where.kind)];
  if (where.candidateJobId) conds.push(eq(schema.aiAnalysis.candidateJobId, where.candidateJobId));
  if (where.meetingId) conds.push(eq(schema.aiAnalysis.meetingId, where.meetingId));
  if (where.jobId) conds.push(eq(schema.aiAnalysis.jobId, where.jobId));
  return db.select({ id: schema.aiAnalysis.id, version: schema.aiAnalysis.version, status: schema.aiAnalysis.status, createdAt: schema.aiAnalysis.createdAt, coverage: schema.aiAnalysis.coverage, humanReviewStatus: schema.aiAnalysis.humanReviewStatus, errorCode: schema.aiAnalysis.errorCode })
    .from(schema.aiAnalysis).where(and(...conds)).orderBy(desc(schema.aiAnalysis.version)).limit(20);
}

export async function reviewItem(db: Db, actor: Actor, analysisId: string, itemPath: string, verdict: 'confirmed' | 'challenged' | 'incorrect' | 'evidence_added', comment?: string, addedEvidence?: string) {
  requirePerm(actor, 'ai.review');
  const a = await getAnalysis(db, actor, analysisId);
  if (a.status !== 'succeeded') throw new ValidationError('Only completed assessments can be reviewed.');
  if (!/^[a-z_]+(\[[A-Za-z0-9_-]+\])?$/.test(itemPath)) throw new ValidationError('Unknown finding.');
  if ((verdict === 'challenged' || verdict === 'incorrect') && !comment?.trim()) throw new ValidationError('Say why you are challenging this finding.');
  await db.transaction(async (tx) => {
    await tx.insert(schema.aiAnalysisReview).values({ workspaceId: actor.workspaceId, analysisId, itemPath, verdict, comment: comment?.slice(0, 2000) ?? null, addedEvidence: addedEvidence?.slice(0, 2000) ?? null, reviewerId: actor.userId });
    if (a.humanReviewStatus === 'pending') {
      await tx.update(schema.aiAnalysis).set({ humanReviewStatus: 'in_progress' }).where(eq(schema.aiAnalysis.id, analysisId));
      if (a.candidateJobId && a.kind === 'cv_assessment') await tx.update(schema.candidateJob).set({ humanReviewStatus: 'in_progress' }).where(eq(schema.candidateJob.id, a.candidateJobId));
      if (a.meetingId) await tx.update(schema.krispMeeting).set({ reviewStatus: 'in_progress' }).where(eq(schema.krispMeeting.id, a.meetingId));
    }
    await recordActivity(tx, actor, { type: 'ai.finding_reviewed', summary: `AI finding ${verdict.replace('_', ' ')}: ${itemPath}`, candidateId: a.candidateId, jobId: a.jobId, candidateJobId: a.candidateJobId, data: { analysisId, itemPath, verdict } });
  });
}

/** The human conclusion is stored separately from model output and never changes stage or contact status. */
export async function completeReview(db: Db, actor: Actor, analysisId: string, conclusion: string) {
  requirePerm(actor, 'ai.review');
  const a = await getAnalysis(db, actor, analysisId);
  const text = z.string().trim().min(3, 'Write your own conclusion').max(4000).parse(conclusion);
  await db.transaction(async (tx) => {
    await tx.update(schema.aiAnalysis).set({ humanReviewStatus: 'complete', humanConclusion: text, humanConclusionBy: actor.userId, humanConclusionAt: new Date() }).where(eq(schema.aiAnalysis.id, analysisId));
    if (a.candidateJobId && a.kind === 'cv_assessment') await tx.update(schema.candidateJob).set({ humanReviewStatus: 'complete', lastActivityAt: new Date() }).where(eq(schema.candidateJob.id, a.candidateJobId));
    if (a.meetingId) await tx.update(schema.krispMeeting).set({ reviewStatus: 'complete' }).where(eq(schema.krispMeeting.id, a.meetingId));
    await recordActivity(tx, actor, { type: 'ai.review_completed', summary: 'Human review completed', candidateId: a.candidateId, jobId: a.jobId, candidateJobId: a.candidateJobId, data: { analysisId } });
    await audit(tx, actor, 'ai.review_completed', { targetType: 'ai_analysis', targetId: analysisId });
  });
}
