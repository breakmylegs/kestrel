import { eq, and, desc, sql, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { schema, rows, type Db, type DbOrTx } from '@kestrel/db';
import { type Actor, requirePerm, can } from '../permissions';
import { recordActivity, audit, systemActor } from '../audit';
import { NotFoundError, ValidationError, NotConfiguredError } from '../errors';
import { encryptSecret, decryptSecret, safeEqual, randomToken } from '../crypto';
import { enqueue } from '../queue';
import { providers } from '../providers';
import { scrub } from '../logger';
import { normaliseEmail, isEmail } from '../normalise';
import { assertCandidateAccess } from './candidates';
import { assertJobAccess } from './jobs';
import { settingsOf, getWorkspace } from './workspace';
import { healthEvent } from './outreach';
import { createTask } from './records';

// ---------------------------------------------------------------- payload schema (versioned)
// Kestrel's Krisp adapter v1 accepts the fields Krisp's Meeting Assistant webhooks and API return for meetings,
// transcripts, notes and action items. Unknown event types are rejected; unknown extra fields are ignored and never stored
// outside the short-lived encrypted raw copy.
export const KRISP_EVENT_TYPES = ['transcript.created', 'transcript_created', 'note.generated', 'notes_generated', 'action_items.generated', 'action_items_generated', 'meeting.ended', 'meeting.updated'] as const;

const Speaker = z.union([z.string(), z.object({ name: z.string().optional(), id: z.union([z.string(), z.number()]).optional(), email: z.string().optional() })]);
const Segment = z.object({
  speaker: Speaker.optional(), speaker_name: z.string().optional(), speaker_id: z.union([z.string(), z.number()]).optional(),
  start: z.number().optional(), end: z.number().optional(), start_time: z.number().optional(), end_time: z.number().optional(), timestamp: z.number().optional(),
  text: z.string().max(20_000),
});
const Person = z.object({ name: z.string().max(200).optional().nullable(), email: z.string().max(200).optional().nullable() });

export const KrispMeetingPayload = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  title: z.string().max(500).optional().nullable(),
  name: z.string().max(500).optional().nullable(),
  start_time: z.string().optional().nullable(), started_at: z.string().optional().nullable(),
  end_time: z.string().optional().nullable(), ended_at: z.string().optional().nullable(),
  duration: z.number().optional().nullable(),
  url: z.string().url().max(1000).optional().nullable(), meeting_url: z.string().url().max(1000).optional().nullable(),
  owner: Person.optional().nullable(), organizer: Person.optional().nullable(),
  attendees: z.array(Person).max(200).optional().nullable(), participants: z.array(Person).max(200).optional().nullable(),
  transcript: z.union([z.array(Segment).max(20_000), z.object({ segments: z.array(Segment).max(20_000) }), z.string().max(2_000_000)]).optional().nullable(),
  notes: z.union([z.string().max(200_000), z.object({ content: z.string().max(200_000).optional(), summary: z.string().max(200_000).optional() })]).optional().nullable(),
  summary: z.string().max(200_000).optional().nullable(),
  action_items: z.array(z.union([z.string().max(2000), z.object({ text: z.string().max(2000).optional(), title: z.string().max(2000).optional(), assignee: z.string().max(200).optional().nullable() })])).max(500).optional().nullable(),
});

export const KrispWebhookPayload = z.object({
  id: z.union([z.string(), z.number()]).transform(String).optional(),
  event_id: z.union([z.string(), z.number()]).transform(String).optional(),
  event: z.string().max(80).optional(),
  type: z.string().max(80).optional(),
  data: z.object({ meeting: KrispMeetingPayload.optional() }).passthrough().optional(),
  meeting: KrispMeetingPayload.optional(),
}).refine((p) => p.id || p.event_id, { message: 'missing event id' }).refine((p) => p.event || p.type, { message: 'missing event type' });

export type NormalisedMeeting = {
  krispMeetingId: string; title: string | null; ownerEmail: string | null; attendees: { name?: string; email?: string }[]; startedAt: Date | null; endedAt: Date | null;
  durationSeconds: number | null; krispUrl: string | null; notes: string | null; actionItems: { text: string; assignee?: string }[];
  segments: { speakerLabel: string; startMs: number | null; endMs: number | null; text: string }[] | null;
};

const date = (s?: string | null) => { if (!s) return null; const d = new Date(s); return isNaN(d.getTime()) ? null : d; };

export function normaliseMeeting(m: z.infer<typeof KrispMeetingPayload>): NormalisedMeeting {
  const people = (m.attendees ?? m.participants ?? []).map((p) => ({ name: p.name ?? undefined, email: p.email && isEmail(p.email) ? p.email : undefined }));
  let segments: NormalisedMeeting['segments'] = null;
  const t = m.transcript;
  const segList = Array.isArray(t) ? t : t && typeof t === 'object' ? t.segments : null;
  if (segList) {
    segments = segList.map((s) => {
      const label = typeof s.speaker === 'string' ? s.speaker : s.speaker?.name ?? s.speaker_name ?? (s.speaker_id !== undefined ? `Speaker ${s.speaker_id}` : 'Speaker');
      const start = s.start ?? s.start_time ?? s.timestamp ?? null;
      const end = s.end ?? s.end_time ?? null;
      // Krisp reports seconds; values above a day are treated as milliseconds.
      const ms = (v: number | null) => (v === null ? null : v > 86_400 ? Math.round(v) : Math.round(v * 1000));
      return { speakerLabel: label.slice(0, 80), startMs: ms(start), endMs: ms(end), text: s.text.trim() };
    }).filter((s) => s.text);
  } else if (typeof t === 'string' && t.trim()) {
    // Plain text "Speaker: words" lines, optionally prefixed with [mm:ss].
    segments = t.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
      const ts = line.match(/^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*/);
      let rest = ts ? line.slice(ts[0].length) : line;
      let startMs: number | null = null;
      if (ts) startMs = ts[3] ? (+ts[1]! * 3600 + +ts[2]! * 60 + +ts[3]) * 1000 : (+ts[1]! * 60 + +ts[2]!) * 1000;
      const sp = rest.match(/^([^:]{1,60}):\s+/);
      const speakerLabel = sp ? sp[1]!.trim() : 'Speaker';
      if (sp) rest = rest.slice(sp[0].length);
      return { speakerLabel, startMs, endMs: null, text: rest };
    }).filter((s) => s.text);
  }
  const notes = typeof m.notes === 'string' ? m.notes : m.notes?.content ?? m.notes?.summary ?? m.summary ?? null;
  const actionItems = (m.action_items ?? []).map((a) => typeof a === 'string' ? { text: a } : { text: (a.text ?? a.title ?? '').trim(), assignee: a.assignee ?? undefined }).filter((a) => a.text);
  const startedAt = date(m.start_time ?? m.started_at), endedAt = date(m.end_time ?? m.ended_at);
  return {
    krispMeetingId: m.id, title: (m.title ?? m.name ?? null)?.slice(0, 300) ?? null, ownerEmail: (m.owner ?? m.organizer)?.email ?? null, attendees: people,
    startedAt, endedAt, durationSeconds: m.duration ?? (startedAt && endedAt ? Math.round((endedAt.getTime() - startedAt.getTime()) / 1000) : null),
    krispUrl: m.url ?? m.meeting_url ?? null, notes, actionItems, segments,
  };
}

// ---------------------------------------------------------------- connections
export async function createWebhookSecret(db: Db, actor: Actor, scope: 'workspace' | 'user') {
  requirePerm(actor, scope === 'workspace' ? 'integration.admin' : 'integration.own');
  const secret = randomToken(32);
  await db.transaction(async (tx) => {
    const userId = scope === 'workspace' ? null : actor.userId;
    await tx.update(schema.integrationConnection).set({ status: 'disconnected', secretEnc: null, updatedAt: new Date() })
      .where(and(eq(schema.integrationConnection.workspaceId, actor.workspaceId), eq(schema.integrationConnection.provider, 'krisp_webhook'),
        userId ? eq(schema.integrationConnection.userId, userId) : sql`${schema.integrationConnection.userId} is null`, sql`${schema.integrationConnection.status} <> 'disconnected'`));
    await tx.insert(schema.integrationConnection).values({ workspaceId: actor.workspaceId, userId, provider: 'krisp_webhook', status: 'connected', secretEnc: encryptSecret(secret, 'credentials', 'krisp_webhook'), secretHint: secret.slice(-4), meta: { scope } });
    await audit(tx, actor, 'integration.krisp.webhook_secret_rotated', { targetType: 'integration', targetId: 'krisp_webhook', detail: { scope } });
  });
  return secret; // shown once to the user, never again
}

export async function saveKrispApiKey(db: Db, actor: Actor, apiKey: string, expiresAt?: Date | null) {
  requirePerm(actor, 'integration.own');
  const key = z.string().trim().min(10).max(500).parse(apiKey);
  const test = await providers().krisp.testKey(key);
  if (!test.ok) throw new ValidationError(`Krisp did not accept that key${test.detail ? `: ${test.detail}` : ''}.`);
  await db.transaction(async (tx) => {
    await tx.update(schema.integrationConnection).set({ status: 'disconnected', secretEnc: null, updatedAt: new Date() })
      .where(and(eq(schema.integrationConnection.workspaceId, actor.workspaceId), eq(schema.integrationConnection.userId, actor.userId), eq(schema.integrationConnection.provider, 'krisp_api'), sql`${schema.integrationConnection.status} <> 'disconnected'`));
    await tx.insert(schema.integrationConnection).values({ workspaceId: actor.workspaceId, userId: actor.userId, provider: 'krisp_api', status: 'connected', secretEnc: encryptSecret(key, 'credentials', `krisp_api:${actor.userId}`), secretHint: key.slice(-4), expiresAt: expiresAt ?? null, lastSuccessAt: new Date() });
    await audit(tx, actor, 'integration.krisp.api_key_saved', { targetType: 'integration', targetId: 'krisp_api' });
  });
}

export async function removeKrispConnection(db: Db, actor: Actor, provider: 'krisp_api' | 'krisp_webhook', scope: 'user' | 'workspace' = 'user') {
  requirePerm(actor, scope === 'workspace' ? 'integration.admin' : 'integration.own');
  await db.update(schema.integrationConnection).set({ status: 'disconnected', secretEnc: null, updatedAt: new Date() })
    .where(and(eq(schema.integrationConnection.workspaceId, actor.workspaceId), eq(schema.integrationConnection.provider, provider),
      scope === 'workspace' ? sql`${schema.integrationConnection.userId} is null` : eq(schema.integrationConnection.userId, actor.userId)));
  await audit(db, actor, `integration.${provider}.removed`, { targetType: 'integration', targetId: provider });
}

/** Find the webhook connection whose secret matches the presented header value, in constant time per candidate. */
export async function authenticateWebhook(db: Db, workspaceId: string, presented: string | null) {
  if (!presented || presented.length < 20 || presented.length > 200) return null;
  const conns = await db.select().from(schema.integrationConnection)
    .where(and(eq(schema.integrationConnection.workspaceId, workspaceId), eq(schema.integrationConnection.provider, 'krisp_webhook'), eq(schema.integrationConnection.status, 'connected')));
  let match: schema.ConnectionRow | null = null;
  for (const c of conns) {
    if (!c.secretEnc) continue;
    if (safeEqual(decryptSecret(c.secretEnc, 'credentials', 'krisp_webhook'), presented)) match = c; // no early exit
  }
  return match;
}

/**
 * Webhook ingestion: validated, recorded once per event id, raw payload encrypted, processing queued. Returns quickly;
 * no AI runs here.
 */
export async function ingestWebhook(db: Db, workspaceId: string, connection: schema.ConnectionRow, raw: unknown): Promise<{ status: 'accepted' | 'duplicate' }> {
  const parsed = KrispWebhookPayload.safeParse(raw);
  if (!parsed.success) throw new ValidationError('Payload does not match the Krisp webhook schema (v1).');
  const p = parsed.data;
  const eventType = (p.event ?? p.type)!;
  if (!(KRISP_EVENT_TYPES as readonly string[]).includes(eventType)) throw new ValidationError(`Unsupported Krisp event type "${eventType.slice(0, 40)}".`);
  const meeting = p.data?.meeting ?? p.meeting;
  if (!meeting) throw new ValidationError('The event has no meeting.');
  const eventId = (p.event_id ?? p.id)!;
  const ws = await getWorkspace(db, workspaceId);
  const days = settingsOf(ws).rawPayloadRetentionDays;
  return db.transaction(async (tx) => {
    const ins = await tx.insert(schema.krispWebhookEvent).values({
      workspaceId, eventId, eventType, meetingId: meeting.id, connectionId: connection.id,
      payloadEnc: encryptSecret(JSON.stringify(raw), 'payloads', `krisp:${workspaceId}`), payloadExpiresAt: new Date(Date.now() + Math.max(1, days) * 86_400_000),
    }).onConflictDoNothing().returning({ id: schema.krispWebhookEvent.id });
    if (!ins.length) return { status: 'duplicate' as const };
    await tx.update(schema.integrationConnection).set({ lastSuccessAt: new Date() }).where(eq(schema.integrationConnection.id, connection.id));
    await enqueue(tx, 'krisp.process_event', { eventRowId: ins[0]!.id, workspaceId, ownerUserId: connection.userId });
    return { status: 'accepted' as const };
  });
}

/** Worker: turn a recorded webhook event into a meeting with transcript segments, then attempt a safe match. */
export async function processWebhookEvent(db: Db, eventRowId: string) {
  const [ev] = await db.select().from(schema.krispWebhookEvent).where(eq(schema.krispWebhookEvent.id, eventRowId));
  if (!ev || ev.status === 'processed' || !ev.payloadEnc) return;
  try {
    const raw = JSON.parse(decryptSecret(ev.payloadEnc, 'payloads', `krisp:${ev.workspaceId}`));
    const p = KrispWebhookPayload.parse(raw);
    const m = normaliseMeeting((p.data?.meeting ?? p.meeting)!);
    const [conn] = ev.connectionId ? await db.select().from(schema.integrationConnection).where(eq(schema.integrationConnection.id, ev.connectionId)) : [];
    await upsertMeeting(db, ev.workspaceId, m, { ownerUserId: conn?.userId ?? null, rawEnc: ev.payloadEnc, rawExpiresAt: ev.payloadExpiresAt });
    await db.update(schema.krispWebhookEvent).set({ status: 'processed', processedAt: new Date() }).where(eq(schema.krispWebhookEvent.id, eventRowId));
    await healthEvent(db, ev.workspaceId, 'krisp', true, conn?.userId ?? null, 'webhook');
  } catch (e) {
    await db.update(schema.krispWebhookEvent).set({ status: 'failed', error: scrub(e, 200) }).where(eq(schema.krispWebhookEvent.id, eventRowId));
    await healthEvent(db, ev.workspaceId, 'krisp', false, null, 'webhook_processing', scrub(e));
    throw e;
  }
}

export async function upsertMeeting(db: Db, workspaceId: string, m: NormalisedMeeting, opts: { ownerUserId?: string | null; rawEnc?: string | null; rawExpiresAt?: Date | null }) {
  const actor = systemActor(workspaceId, 'webhook');
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(schema.krispMeeting).where(and(eq(schema.krispMeeting.workspaceId, workspaceId), eq(schema.krispMeeting.krispMeetingId, m.krispMeetingId)));
    // Owner: the connection's user, else a workspace user with the owner's email.
    let ownerUserId = opts.ownerUserId ?? existing?.ownerUserId ?? null;
    if (!ownerUserId && m.ownerEmail) {
      const [u] = await tx.select({ id: schema.appUser.id }).from(schema.appUser).innerJoin(schema.workspaceMembership, eq(schema.workspaceMembership.userId, schema.appUser.id))
        .where(and(eq(schema.workspaceMembership.workspaceId, workspaceId), sql`lower(${schema.appUser.email}) = lower(${m.ownerEmail})`));
      ownerUserId = u?.id ?? null;
    }
    const values = {
      title: m.title ?? existing?.title ?? null, ownerEmail: m.ownerEmail ?? existing?.ownerEmail ?? null, ownerUserId,
      attendees: m.attendees.length ? m.attendees : existing?.attendees ?? [], startedAt: m.startedAt ?? existing?.startedAt ?? null, endedAt: m.endedAt ?? existing?.endedAt ?? null,
      durationSeconds: m.durationSeconds ?? existing?.durationSeconds ?? null, krispUrl: m.krispUrl ?? existing?.krispUrl ?? null, notes: m.notes ?? existing?.notes ?? null,
      actionItems: m.actionItems.length ? m.actionItems : existing?.actionItems ?? [], hasTranscript: (m.segments?.length ?? 0) > 0 || (existing?.hasTranscript ?? false),
      rawPayloadEnc: opts.rawEnc ?? existing?.rawPayloadEnc ?? null, rawPayloadExpiresAt: opts.rawExpiresAt ?? existing?.rawPayloadExpiresAt ?? null, updatedAt: new Date(),
    };
    let meeting: schema.MeetingRow;
    if (existing) [meeting] = await tx.update(schema.krispMeeting).set(values).where(eq(schema.krispMeeting.id, existing.id)).returning() as [schema.MeetingRow];
    else [meeting] = await tx.insert(schema.krispMeeting).values({ workspaceId, krispMeetingId: m.krispMeetingId, ...values }).returning() as [schema.MeetingRow];
    if (m.segments?.length) {
      // Replace segments only if speakers have not been assigned yet; otherwise keep the recruiter's labelling.
      if (!meeting.speakersAssigned) {
        await tx.delete(schema.transcriptSegment).where(eq(schema.transcriptSegment.meetingId, meeting.id));
        for (let i = 0; i < m.segments.length; i += 500) {
          await tx.insert(schema.transcriptSegment).values(m.segments.slice(i, i + 500).map((s, j) => ({ workspaceId, meetingId: meeting.id, seq: i + j + 1, ...s })));
        }
      }
      if (!existing?.hasTranscript) await recordActivity(tx, actor, { type: 'transcript.received', summary: `Krisp transcript received: ${meeting.title ?? 'meeting'}`, candidateId: meeting.candidateId, jobId: meeting.jobId, data: { meetingId: meeting.id } });
    }
    if (meeting.matchStatus === 'unmatched') await autoMatch(tx, workspaceId, meeting);
    return meeting;
  });
}

/**
 * Safe matching only. A meeting is linked automatically when exactly one known candidate attends (by email or a
 * remembered mapping). Anything ambiguous stays in the Unmatched calls queue with suggestions.
 */
export async function autoMatch(tx: DbOrTx, workspaceId: string, meeting: schema.MeetingRow) {
  const emails = (meeting.attendees ?? []).map((a) => a.email).filter((e): e is string => !!e && isEmail(e)).map(normaliseEmail);
  const userEmails = rows<{ e: string }>(await tx.execute(sql`select lower(u.email) as e from app_user u join workspace_membership m on m.user_id = u.id where m.workspace_id = ${workspaceId} and u.email is not null`)).map((r) => normaliseEmail(r.e));
  const external = emails.filter((e) => !userEmails.includes(e));
  const ids = new Set<string>();
  if (external.length) {
    const r = await tx.select({ id: schema.candidateContactPoint.candidateId }).from(schema.candidateContactPoint).innerJoin(schema.candidate, eq(schema.candidate.id, schema.candidateContactPoint.candidateId))
      .where(and(eq(schema.candidateContactPoint.workspaceId, workspaceId), eq(schema.candidateContactPoint.kind, 'email'), inArray(schema.candidateContactPoint.normalised, external), sql`${schema.candidate.mergedIntoId} is null`));
    r.forEach((x) => ids.add(x.id));
    const rules = await tx.select({ id: schema.meetingMappingRule.candidateId }).from(schema.meetingMappingRule)
      .where(and(eq(schema.meetingMappingRule.workspaceId, workspaceId), inArray(schema.meetingMappingRule.attendeeEmail, external)));
    rules.forEach((x) => ids.add(x.id));
  }
  if (ids.size !== 1) {
    await tx.update(schema.krispMeeting).set({ matchStatus: ids.size > 1 ? 'suggested' : 'unmatched', matchReason: ids.size > 1 ? `${ids.size} known people attended; choose one` : external.length ? 'No attendee email matches a candidate' : 'No external attendee emails' }).where(eq(schema.krispMeeting.id, meeting.id));
    return null;
  }
  const candidateId = [...ids][0]!;
  // Job: only when the candidate has exactly one open opportunity, or the title names one of their jobs.
  const opps = rows<{ job_id: string; title: string; reference: string | null }>(await tx.execute(sql`
    select cj.job_id, j.title, j.reference from candidate_job cj join job j on j.id = cj.job_id join pipeline_stage ps on ps.id = cj.stage_id
    where cj.candidate_id = ${candidateId} and ps.kind = 'open' and j.state in ('open','paused')`));
  const title = (meeting.title ?? '').toLowerCase();
  const byTitle = opps.filter((o) => (o.reference && title.includes(o.reference.toLowerCase())) || (o.title.length > 6 && title.includes(o.title.toLowerCase())));
  const jobId = byTitle.length === 1 ? byTitle[0]!.job_id : opps.length === 1 ? opps[0]!.job_id : null;
  await tx.update(schema.krispMeeting).set({ candidateId, jobId, matchStatus: 'linked', matchReason: jobId ? 'Attendee email matched one candidate and one job' : 'Attendee email matched one candidate; choose the job', linkedAt: new Date() }).where(eq(schema.krispMeeting.id, meeting.id));
  await recordActivity(tx, systemActor(workspaceId, 'webhook'), { type: 'call.linked', summary: `Call linked automatically: ${meeting.title ?? 'meeting'}`, candidateId, jobId, data: { meetingId: meeting.id, reason: 'attendee email' } });
  return { candidateId, jobId };
}

// ---------------------------------------------------------------- recruiter actions
export async function listMeetings(db: Db, actor: Actor, opts: { status?: 'unmatched' | 'linked' | 'all'; candidateId?: string; q?: string } = {}) {
  requirePerm(actor, 'record.read');
  const conds = [sql`m.workspace_id = ${actor.workspaceId}`];
  if (opts.status === 'unmatched') conds.push(sql`m.match_status in ('unmatched','suggested')`);
  if (opts.status === 'linked') conds.push(sql`m.match_status = 'linked'`);
  if (opts.candidateId) { await assertCandidateAccess(db, actor, opts.candidateId); conds.push(sql`m.candidate_id = ${opts.candidateId}`); }
  if (opts.q) conds.push(sql`lower(coalesce(m.title,'')) like ${'%' + opts.q.toLowerCase() + '%'}`);
  if (actor.role === 'hiring_manager') conds.push(sql`m.job_id in (select id from job where hiring_manager_id = ${actor.userId})`);
  return rows<{ id: string; title: string | null; started_at: string | null; duration_seconds: number | null; match_status: string; match_reason: string | null; candidate_id: string | null; candidate_name: string | null; job_id: string | null; job_title: string | null; has_transcript: boolean; speakers_assigned: boolean; analysis_status: string; review_status: string; consent_status: string; owner_name: string | null; attendees: { name?: string; email?: string }[] }>(await db.execute(sql`
    select m.id, m.title, m.started_at, m.duration_seconds, m.match_status, m.match_reason, m.candidate_id, c.full_name as candidate_name, m.job_id, j.title as job_title,
      m.has_transcript, m.speakers_assigned, m.analysis_status, m.review_status, m.consent_status, u.display_name as owner_name, m.attendees
    from krisp_meeting m left join candidate c on c.id = m.candidate_id left join job j on j.id = m.job_id left join app_user u on u.id = m.owner_user_id
    where ${sql.join(conds, sql` and `)} order by coalesce(m.started_at, m.created_at) desc limit 200`));
}

export async function getMeeting(db: Db, actor: Actor, meetingId: string, opts: { withTranscript?: boolean } = {}) {
  requirePerm(actor, 'record.read');
  const [m] = await db.select().from(schema.krispMeeting).where(and(eq(schema.krispMeeting.id, meetingId), eq(schema.krispMeeting.workspaceId, actor.workspaceId)));
  if (!m) throw new NotFoundError('Call');
  if (m.candidateId) await assertCandidateAccess(db, actor, m.candidateId);
  else if (actor.role === 'hiring_manager') throw new NotFoundError('Call');
  const segments = opts.withTranscript && can(actor, 'call.read_transcript')
    ? await db.select().from(schema.transcriptSegment).where(eq(schema.transcriptSegment.meetingId, meetingId)).orderBy(schema.transcriptSegment.seq)
    : [];
  const { rawPayloadEnc: _r, ...safe } = m;
  return { ...safe, segments };
}

export async function linkMeeting(db: Db, actor: Actor, meetingId: string, candidateId: string, jobId: string | null, rememberAttendeeEmail?: string | null) {
  requirePerm(actor, 'call.link');
  await getMeeting(db, actor, meetingId);
  await assertCandidateAccess(db, actor, candidateId);
  if (jobId) await assertJobAccess(db, actor, jobId);
  await db.transaction(async (tx) => {
    const [m] = await tx.update(schema.krispMeeting).set({ candidateId, jobId, matchStatus: 'linked', matchReason: 'Linked by a recruiter', linkedBy: actor.userId, linkedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.krispMeeting.id, meetingId)).returning();
    if (rememberAttendeeEmail && isEmail(rememberAttendeeEmail)) {
      await tx.insert(schema.meetingMappingRule).values({ workspaceId: actor.workspaceId, attendeeEmail: normaliseEmail(rememberAttendeeEmail), candidateId, createdBy: actor.userId })
        .onConflictDoUpdate({ target: [schema.meetingMappingRule.workspaceId, schema.meetingMappingRule.attendeeEmail], set: { candidateId } });
    }
    await recordActivity(tx, actor, { type: 'call.linked', summary: `Call linked: ${m!.title ?? 'meeting'}`, candidateId, jobId, data: { meetingId, remembered: !!rememberAttendeeEmail } });
    if (jobId) {
      const [cj] = await tx.select().from(schema.candidateJob).where(and(eq(schema.candidateJob.candidateId, candidateId), eq(schema.candidateJob.jobId, jobId)));
      if (cj) await tx.update(schema.candidateJob).set({ lastActivityAt: new Date() }).where(eq(schema.candidateJob.id, cj.id));
    }
  });
}

export async function ignoreMeeting(db: Db, actor: Actor, meetingId: string) {
  requirePerm(actor, 'call.link');
  await getMeeting(db, actor, meetingId);
  await db.update(schema.krispMeeting).set({ matchStatus: 'ignored', updatedAt: new Date() }).where(eq(schema.krispMeeting.id, meetingId));
}

export const SPEAKER_ROLES = ['candidate', 'recruiter', 'hiring_manager', 'other', 'unassigned'] as const;

export async function assignSpeakers(db: Db, actor: Actor, meetingId: string, mapping: Record<string, (typeof SPEAKER_ROLES)[number]>) {
  requirePerm(actor, 'call.link');
  const m = await getMeeting(db, actor, meetingId);
  for (const r of Object.values(mapping)) if (!SPEAKER_ROLES.includes(r)) throw new ValidationError('Unknown speaker role.');
  await db.transaction(async (tx) => {
    for (const [label, role] of Object.entries(mapping)) {
      await tx.update(schema.transcriptSegment).set({ speakerRole: role }).where(and(eq(schema.transcriptSegment.meetingId, meetingId), eq(schema.transcriptSegment.speakerLabel, label)));
    }
    const assigned = Object.values(mapping).includes('candidate');
    await tx.update(schema.krispMeeting).set({ speakersAssigned: assigned, updatedAt: new Date() }).where(eq(schema.krispMeeting.id, meetingId));
    await recordActivity(tx, actor, { type: 'call.speakers', summary: 'Speakers assigned', candidateId: m.candidateId, jobId: m.jobId, data: { meetingId, roles: mapping } });
  });
}

export async function setConsent(db: Db, actor: Actor, meetingId: string, status: 'unknown' | 'obtained' | 'declined' | 'not_required', source: string | null) {
  requirePerm(actor, 'call.link');
  const m = await getMeeting(db, actor, meetingId);
  await db.update(schema.krispMeeting).set({ consentStatus: status, consentSource: source?.slice(0, 200) ?? null, updatedAt: new Date() }).where(eq(schema.krispMeeting.id, meetingId));
  await recordActivity(db, actor, { type: 'call.consent', summary: `Recording consent recorded as ${status.replace('_', ' ')}`, candidateId: m.candidateId, jobId: m.jobId, data: { meetingId, source } });
}

/** Turn Krisp action items into tasks, only when a recruiter asks. */
export async function actionItemsToTasks(db: Db, actor: Actor, meetingId: string) {
  const m = await getMeeting(db, actor, meetingId);
  let n = 0;
  for (const [i, a] of (m.actionItems ?? []).entries()) {
    await createTask(db, actor, { title: a.text.slice(0, 300), taskType: 'general', candidateId: m.candidateId, jobId: m.jobId, source: 'krisp_action_item', sourceRef: `${meetingId}:${i}` });
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- polling (fallback / on demand)
export async function syncKrisp(db: Db, actor: Actor) {
  requirePerm(actor, 'integration.own');
  const [conn] = await db.select().from(schema.integrationConnection).where(and(eq(schema.integrationConnection.workspaceId, actor.workspaceId), eq(schema.integrationConnection.userId, actor.userId), eq(schema.integrationConnection.provider, 'krisp_api'), eq(schema.integrationConnection.status, 'connected')));
  if (!conn?.secretEnc) throw new NotConfiguredError('Krisp API for your account');
  return syncConnection(db, conn);
}

export async function syncConnection(db: Db, conn: schema.ConnectionRow) {
  const key = decryptSecret(conn.secretEnc!, 'credentials', `krisp_api:${conn.userId}`);
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  try {
    const list = await providers().krisp.listRecentMeetings(key, since);
    let imported = 0;
    for (const s of list.slice(0, 50)) {
      const raw = await providers().krisp.getMeeting(key, s.id);
      const parsed = KrispMeetingPayload.safeParse(raw);
      if (!parsed.success) continue;
      await upsertMeeting(db, conn.workspaceId, normaliseMeeting(parsed.data), { ownerUserId: conn.userId });
      imported++;
    }
    await db.update(schema.integrationConnection).set({ lastSuccessAt: new Date(), lastError: null, status: 'connected' }).where(eq(schema.integrationConnection.id, conn.id));
    await healthEvent(db, conn.workspaceId, 'krisp', true, conn.userId, 'sync');
    return { imported };
  } catch (e) {
    await db.update(schema.integrationConnection).set({ lastError: scrub(e, 200), lastErrorAt: new Date() }).where(eq(schema.integrationConnection.id, conn.id));
    await healthEvent(db, conn.workspaceId, 'krisp', false, conn.userId, 'sync', scrub(e));
    throw new ValidationError('Krisp could not be reached. Your existing calls are unaffected.');
  }
}

export async function webhookStatus(db: Db, actor: Actor) {
  return db.select({ id: schema.integrationConnection.id, userId: schema.integrationConnection.userId, hint: schema.integrationConnection.secretHint, lastSuccessAt: schema.integrationConnection.lastSuccessAt, createdAt: schema.integrationConnection.createdAt })
    .from(schema.integrationConnection).where(and(eq(schema.integrationConnection.workspaceId, actor.workspaceId), eq(schema.integrationConnection.provider, 'krisp_webhook'), eq(schema.integrationConnection.status, 'connected')))
    .orderBy(desc(schema.integrationConnection.createdAt));
}
