import 'server-only';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { schema, type Db, type Role } from '@kestrel/db';
import { config, audit, jobs, candidates, pipeline, records, outreach, reports, krisp, todaySvc, ai, type Actor, AppError, scrub, logger } from '@kestrel/core';

// Optional MCP server for ChatGPT (MCP_ENABLED=false by default). Every call: a ZITADEL-issued JWT access token for the
// dedicated audience, the user's own Kestrel role, explicit OAuth scopes per capability, workspace scope, an audit event,
// a rate limit and a per-tool timeout. No send, delete, export, role, integration or hired/rejected tools exist here.

export const MCP_SCOPES = ['kestrel:read', 'kestrel:write', 'kestrel:documents', 'kestrel:transcripts'] as const;
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export type McpAuth = { actor: Actor; scopes: string[] };

export async function authenticate(db: Db, workspaceId: string, header: string | null): Promise<McpAuth | null> {
  const c = config();
  if (!header?.startsWith('Bearer ') || !c.OIDC_ISSUER || !c.MCP_AUDIENCE) return null;
  jwks ??= createRemoteJWKSet(new URL(`${c.OIDC_ISSUER.replace(/\/$/, '')}/oauth/v2/keys`));
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(header.slice(7), jwks, { issuer: c.OIDC_ISSUER, audience: c.MCP_AUDIENCE, clockTolerance: 30 }));
  } catch { return null; }
  const sub = String(payload.sub ?? '');
  const [u] = await db.select({ id: schema.appUser.id, name: schema.appUser.displayName, disabled: schema.appUser.disabledAt, role: schema.workspaceMembership.role })
    .from(schema.appUser).innerJoin(schema.workspaceMembership, and(eq(schema.workspaceMembership.userId, schema.appUser.id), eq(schema.workspaceMembership.workspaceId, workspaceId)))
    .where(and(eq(schema.appUser.issuer, String(payload.iss)), eq(schema.appUser.subject, sub)));
  if (!u || u.disabled) return null;
  const raw = [String(payload.scope ?? ''), ...(Array.isArray(payload['urn:kestrel:scopes']) ? (payload['urn:kestrel:scopes'] as string[]) : [])].join(' ');
  const scopes = raw.split(/\s+/).filter((s) => (MCP_SCOPES as readonly string[]).includes(s));
  if (!scopes.length) scopes.push('kestrel:read'); // no explicit grant: read-only summaries
  return { actor: { userId: u.id, workspaceId, role: u.role as Role, kind: 'mcp', displayName: u.name, scopes }, scopes };
}

const TIMEOUT_MS = 15_000;
function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new AppError('timeout', 'The tool took too long.', 504)), TIMEOUT_MS))]);
}

const json = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 1) }], structuredContent: data as Record<string, unknown> });

export function buildServer(db: Db, auth: McpAuth) {
  const server = new McpServer({ name: 'kestrel', version: process.env.KESTREL_VERSION ?? '0.1.0' });
  const { actor } = auth;
  const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, write: boolean, fn: (a: z.infer<z.ZodObject<S>>) => Promise<unknown>) => {
    server.registerTool(name, {
      description, inputSchema: shape,
      annotations: { readOnlyHint: !write, destructiveHint: false, idempotentHint: !write, openWorldHint: false },
    }, (async (args: z.infer<z.ZodObject<S>>) => {
      try {
        const result = await withTimeout(fn(args));
        await audit(db, actor, `mcp.${name}`, { targetType: 'mcp_tool', targetId: name });
        return json({ ok: true, result });
      } catch (e) {
        const message = e instanceof AppError ? e.message : 'The tool failed. Nothing was changed.';
        await audit(db, actor, `mcp.${name}`, { targetType: 'mcp_tool', targetId: name, outcome: e instanceof AppError && e.status === 403 ? 'denied' : 'failure', detail: { error: scrub(e, 120) } });
        if (!(e instanceof AppError)) logger.warn({ tool: name, err: scrub(e) }, 'mcp tool failed');
        return { ...json({ ok: false, error: message }), isError: true };
      }
    }) as never);
  };

  // ---------------------------------------------------------------- read tools (kestrel:read)
  tool('list_jobs', 'List jobs with pipeline counts. Defaults to open and paused jobs.', { state: z.enum(['open', 'paused', 'filled', 'cancelled', 'archived', 'all']).optional() }, false,
    async ({ state }) => (await jobs.listJobs(db, actor, { state })).map((j) => ({ id: j.id, title: j.title, company: j.companyName, state: j.state, active: j.pipelineActive, stalled: j.stalled, replyRate: j.replyRate })));
  tool('get_job', 'Get a job: details, sources and confirmed criteria.', { job_id: z.string().uuid() }, false, async ({ job_id }) => {
    const j = await jobs.getJob(db, actor, job_id);
    return { id: j.id, title: j.title, company: j.companyName, location: j.location, arrangement: j.workArrangement, state: j.state, description: j.description, recruiterNotes: j.recruiterNotes, sellPoints: j.sellPoints,
      criteria: j.criteria.filter((c) => c.status === 'confirmed' && c.active).map((c) => ({ id: c.key, name: c.name, requirement: c.requirement, weight: c.weight })) };
  });
  tool('list_job_pipeline', 'List the opportunities on a job by stage (no contact details).', { job_id: z.string().uuid() }, false, async ({ job_id }) => {
    const b = await pipeline.jobBoard(db, actor, job_id);
    return b.stages.map((s) => ({ stage: s.name, people: b.cards.filter((c) => c.stage_id === s.id).map((c) => ({ opportunityId: c.id, candidateId: c.candidate_id, name: c.full_name, title: c.current_title, employer: c.current_employer, contactStatus: c.contact_status, evidenceCoverage: c.coverage })) }));
  });
  tool('search_candidates', 'Search people by name, title, employer, location, tag or source. Returns summaries without contact details.', { query: z.string().min(2).max(100), limit: z.number().int().min(1).max(25).optional() }, false,
    async ({ query, limit }) => (await candidates.listCandidates(db, actor, { q: query, limit: limit ?? 10 })).items.map((c) => ({ id: c.id, name: c.full_name, title: c.current_title, employer: c.current_employer, location: c.location, currentJob: c.opp_job_title, stage: c.opp_stage, contactStatus: c.opp_contact_status })));
  tool('get_candidate_summary', 'Professional summary of a person: role, opportunities, latest evidence coverage and recent activity. Contact details are never returned. CV excerpts need the kestrel:documents scope.', { candidate_id: z.string().uuid(), include_cv_excerpt: z.boolean().optional() }, false, async ({ candidate_id, include_cv_excerpt }) => {
    const c = await candidates.getCandidate(db, actor, candidate_id);
    const tl = await records.timeline(db, actor, { candidateId: candidate_id, limit: 10 });
    let cv: string | null = null;
    if (include_cv_excerpt) {
      if (!auth.scopes.includes('kestrel:documents')) throw new AppError('forbidden', 'CV text needs the kestrel:documents scope.', 403);
      const { latestCv } = await import('@kestrel/core/services/documents');
      const d = await latestCv(db, candidate_id);
      cv = d?.extractedText?.slice(0, 2000) ?? null;
      await audit(db, actor, 'mcp.document_excerpt', { targetType: 'candidate', targetId: candidate_id });
    }
    return { id: c.id, name: c.fullName, title: c.currentTitle, employer: c.currentEmployer, location: c.location, tags: c.tags, doNotContact: c.doNotContact,
      opportunities: c.opportunities.map((o) => ({ id: o.id, job: o.job_title, stage: o.stage_name, contactStatus: o.contact_status, aiAssessment: o.ai_assessment_status, humanReview: o.human_review_status, nextAction: o.next_action })),
      recentActivity: tl.map((a) => ({ at: a.occurredAt, summary: a.summary })), cvExcerpt: cv };
  });
  tool('list_stalled_candidates', 'Open opportunities with no activity beyond the workspace threshold.', {}, false, async () => (await todaySvc.today(db, actor)).stalled.map((o) => ({ opportunityId: o.id, candidateId: o.candidate_id, name: o.full_name, job: o.job_title, stage: o.stage, lastActivity: o.last_activity_at })));
  tool('list_follow_ups', 'Your open tasks due today, tomorrow or overdue.', {}, false, async () => (await todaySvc.today(db, actor)).tasks.map((t) => ({ id: t.id, title: t.title, due: t.due_at, overdue: t.overdue, candidate: t.candidate_name, job: t.job_title })));
  tool('get_outreach_metrics', 'Outreach metrics for a period (no open or click tracking exists).', { days: z.number().int().min(1).max(365).optional(), job_id: z.string().uuid().optional() }, false, async ({ days, job_id }) => {
    const r = await reports.outreachReport(db, actor, { from: new Date(Date.now() - (days ?? 30) * 86_400_000), jobId: job_id });
    return { peopleContacted: r.peopleContacted, gmailSent: r.gmailSent, linkedinSent: r.linkedinSent, responseRatePercent: r.responseRate, positiveRatePercent: r.positiveRate, responses: r.responses, medianHoursToResponse: r.medianHoursToResponse, byChannel: r.byChannel };
  });
  tool('get_pipeline_metrics', 'Pipeline metrics: candidates by stage, funnel conversion, stalled count.', { days: z.number().int().min(1).max(365).optional(), job_id: z.string().uuid().optional() }, false, async ({ days, job_id }) => {
    const r = await reports.pipelineReport(db, actor, { from: new Date(Date.now() - (days ?? 30) * 86_400_000), jobId: job_id });
    return { byStage: r.byStage, funnel: r.funnel, stalled: r.stalled, additions: r.additions, exits: r.exits };
  });
  tool('list_unmatched_calls', 'Krisp calls not yet linked to a candidate.', {}, false, async () => (await krisp.listMeetings(db, actor, { status: 'unmatched' })).map((m) => ({ id: m.id, title: m.title, startedAt: m.started_at, reason: m.match_reason })));
  tool('get_call_summary', 'Summary of a call: linked person and job, consent, and the latest reviewed AI call summary. Transcript lines need the kestrel:transcripts scope.', { meeting_id: z.string().uuid(), include_transcript: z.boolean().optional() }, false, async ({ meeting_id, include_transcript }) => {
    if (include_transcript && !auth.scopes.includes('kestrel:transcripts')) throw new AppError('forbidden', 'Transcript text needs the kestrel:transcripts scope.', 403);
    const m = await krisp.getMeeting(db, actor, meeting_id, { withTranscript: !!include_transcript });
    const list = await ai.latestAnalyses(db, actor, { meetingId: meeting_id, kind: 'call_assessment' });
    const latest = list.find((x) => x.status === 'succeeded');
    const out = latest ? ((await ai.getAnalysis(db, actor, latest.id)).output as { call_summary?: string; suggested_next_step?: unknown } | null) : null;
    if (include_transcript) await audit(db, actor, 'mcp.transcript_read', { targetType: 'meeting', targetId: meeting_id });
    return { id: m.id, title: m.title, startedAt: m.startedAt, candidateId: m.candidateId, jobId: m.jobId, consent: m.consentStatus,
      aiSummary: out?.call_summary ?? null, aiDisclaimer: 'AI-generated decision support. Review the source evidence and make an independent human decision.', humanReview: latest?.humanReviewStatus ?? null,
      transcript: include_transcript ? m.segments.slice(0, 400).map((s) => ({ t: s.startMs, role: s.speakerRole, text: s.text })) : undefined };
  });

  // ---------------------------------------------------------------- controlled write tools (kestrel:write)
  tool('create_task', 'Create a task (follow-up) for yourself, optionally about a person or job.', { title: z.string().min(1).max(300), due_at: z.string().datetime().optional(), candidate_id: z.string().uuid().optional(), job_id: z.string().uuid().optional() }, true,
    async ({ title, due_at, candidate_id, job_id }) => { const t = await records.createTask(db, actor, { title, dueAt: due_at ? new Date(due_at) : null, candidateId: candidate_id ?? null, jobId: job_id ?? null }); return { taskId: t.id }; });
  tool('create_note', 'Add an internal note to a person or job.', { body: z.string().min(1).max(5000), candidate_id: z.string().uuid().optional(), job_id: z.string().uuid().optional() }, true,
    async ({ body, candidate_id, job_id }) => { const n = await records.addNote(db, actor, { body, candidateId: candidate_id ?? null, jobId: job_id ?? null, confidentiality: 'internal' }); return { noteId: n.id }; });
  tool('create_outreach_draft', 'Save an outreach draft for a person. It is NOT sent: a recruiter reviews, edits and sends or marks it sent in Kestrel.', { candidate_id: z.string().uuid(), opportunity_id: z.string().uuid().optional(), channel: z.enum(['linkedin_connection', 'linkedin_message', 'linkedin_followup', 'email', 'email_followup']), subject: z.string().max(250).optional(), body: z.string().min(1).max(6000) }, true,
    async ({ candidate_id, opportunity_id, channel, subject, body }) => { const d = await outreach.createDraft(db, actor, { candidateId: candidate_id, candidateJobId: opportunity_id ?? null, channel, subject: subject ?? null, body }); return { draftId: d.id, status: 'draft (not sent)' }; });
  tool('update_contact_status', 'Update the contact status of an opportunity (never hired or rejected; stages are changed in Kestrel).', { opportunity_id: z.string().uuid(), status: z.enum(['draft_ready', 'contacted', 'follow_up_due', 'replied_positive', 'replied_neutral', 'replied_negative', 'no_response', 'do_not_contact', 'invalid_contact']), note: z.string().max(200).optional() }, true,
    async ({ opportunity_id, status, note }) => { const r = await pipeline.setContactStatus(db, actor, opportunity_id, status, note); return { opportunityId: r.id, contactStatus: r.contactStatus }; });
  return server;
}
