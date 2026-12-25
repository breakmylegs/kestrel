import { crc32 } from 'node:zlib';
import { eq, and, sql, desc } from 'drizzle-orm';
import { z } from 'zod';
import { schema, rows, type Db } from '@kestrel/db';
import { type Actor, requirePerm } from '../permissions';
import { recordActivity, audit, systemActor } from '../audit';
import { NotFoundError, ValidationError } from '../errors';
import { suppressionHash } from '../crypto';
import { normaliseEmail, normalisePhone } from '../normalise';
import { enqueue } from '../queue';
import { assertCandidateAccess } from './candidates';
import { readDocumentBytes, destroyDocument } from './documents';
import { getWorkspace, settingsOf } from './workspace';

// ---------------------------------------------------------------- policy
export async function listRetentionPolicies(db: Db, actor: Actor) {
  requirePerm(actor, 'record.read');
  return db.select().from(schema.retentionPolicy).where(eq(schema.retentionPolicy.workspaceId, actor.workspaceId)).orderBy(schema.retentionPolicy.reviewAfterDays);
}

export const PolicyInput = z.object({
  name: z.string().trim().min(3).max(120), description: z.string().trim().min(10, 'Document the basis for this policy').max(4000),
  reviewAfterDays: z.coerce.number().int().min(30).max(3650), reminderDaysBefore: z.coerce.number().int().min(1).max(90), action: z.enum(['review', 'anonymise', 'delete']),
});

/** An administrator chooses and documents the organisation's policy. Examples are never applied by default. */
export async function adoptRetentionPolicy(db: Db, actor: Actor, input: z.input<typeof PolicyInput>) {
  requirePerm(actor, 'admin.retention');
  const v = PolicyInput.parse(input);
  return db.transaction(async (tx) => {
    const [p] = await tx.insert(schema.retentionPolicy).values({ workspaceId: actor.workspaceId, ...v, isExample: false }).returning();
    const ws = await getWorkspace(tx as unknown as Db, actor.workspaceId);
    await tx.update(schema.workspace).set({ settings: { ...ws.settings, retentionPolicyId: p!.id, retentionPolicyConfirmedAt: new Date().toISOString(), retentionPolicyConfirmedBy: actor.userId } }).where(eq(schema.workspace.id, actor.workspaceId));
    await audit(tx, actor, 'retention.policy_adopted', { targetType: 'retention_policy', targetId: p!.id, detail: { reviewAfterDays: v.reviewAfterDays, action: v.action } });
    await enqueue(tx, 'retention.sweep', { workspaceId: actor.workspaceId }, { singletonKey: `sweep:${actor.workspaceId}` });
    return p!;
  });
}

/** Worker: recompute review dates and queue reminders/purges that are due. Only runs once a policy is adopted. */
export async function retentionSweep(db: Db, workspaceId: string) {
  const ws = await getWorkspace(db, workspaceId);
  const s = settingsOf(ws);
  if (!s.retentionPolicyId) return { updated: 0, purged: 0 };
  const [p] = await db.select().from(schema.retentionPolicy).where(eq(schema.retentionPolicy.id, s.retentionPolicyId));
  if (!p) return { updated: 0, purged: 0 };
  const upd = rows(await db.execute(sql`
    update candidate c set retention_review_date = (greatest(c.updated_at, coalesce(c.last_contacted_at, c.created_at),
      coalesce((select max(last_activity_at) from candidate_job where candidate_id = c.id), c.created_at)) + make_interval(days => ${p.reviewAfterDays}))::date
    where c.workspace_id = ${workspaceId} and c.anonymised_at is null and c.merged_into_id is null returning c.id`));
  // Scheduled deletions that are due.
  const due = rows<{ id: string }>(await db.execute(sql`select id from candidate where workspace_id = ${workspaceId} and purge_scheduled_at is not null and purge_scheduled_at <= now() and anonymised_at is null`));
  for (const d of due) await enqueue(db, 'retention.purge_candidate', { workspaceId, candidateId: d.id, reason: 'scheduled' }, { singletonKey: `purge:${d.id}` });
  // Clear expired raw Krisp payloads (troubleshooting window).
  await db.execute(sql`update krisp_webhook_event set payload_enc = null where workspace_id = ${workspaceId} and payload_expires_at < now()`);
  await db.execute(sql`update krisp_meeting set raw_payload_enc = null where workspace_id = ${workspaceId} and raw_payload_expires_at < now()`);
  return { updated: upd.length, purged: due.length };
}

export async function retentionQueue(db: Db, actor: Actor) {
  requirePerm(actor, 'admin.retention');
  const ws = await getWorkspace(db, actor.workspaceId);
  const s = settingsOf(ws);
  const [p] = s.retentionPolicyId ? await db.select().from(schema.retentionPolicy).where(eq(schema.retentionPolicy.id, s.retentionPolicyId)) : [];
  const reminder = p?.reminderDaysBefore ?? 14;
  const items = rows<{ id: string; full_name: string; retention_review_date: string | null; purge_scheduled_at: string | null; last_contacted_at: string | null; do_not_contact: boolean; open_opps: number }>(await db.execute(sql`
    select c.id, c.full_name, c.retention_review_date, c.purge_scheduled_at, c.last_contacted_at, c.do_not_contact,
      (select count(*)::int from candidate_job cj join pipeline_stage ps on ps.id = cj.stage_id where cj.candidate_id = c.id and ps.kind = 'open') as open_opps
    from candidate c where c.workspace_id = ${actor.workspaceId} and c.anonymised_at is null and c.merged_into_id is null
      and (c.purge_scheduled_at is not null or c.retention_review_date <= current_date + make_interval(days => ${reminder}))
    order by coalesce(c.purge_scheduled_at::date, c.retention_review_date) asc limit 500`));
  return { policy: p ?? null, confirmedAt: s.retentionPolicyConfirmedAt ?? null, items };
}

export async function retainCandidate(db: Db, actor: Actor, candidateId: string, reason: string) {
  requirePerm(actor, 'admin.retention');
  await assertCandidateAccess(db, actor, candidateId);
  const r = z.string().trim().min(5, 'Record why the data is kept').max(500).parse(reason);
  await db.update(schema.candidate).set({ purgeScheduledAt: null, retentionReviewDate: sql`current_date + 180` as unknown as string, updatedAt: new Date() }).where(eq(schema.candidate.id, candidateId));
  await recordActivity(db, actor, { type: 'retention.retained', summary: `Retention reviewed: kept (${r.slice(0, 80)})`, candidateId });
}

export async function scheduleDeletion(db: Db, actor: Actor, candidateId: string, days = 7) {
  requirePerm(actor, 'candidate.delete');
  await assertCandidateAccess(db, actor, candidateId);
  const when = new Date(Date.now() + Math.max(0, Math.min(90, days)) * 86_400_000);
  await db.update(schema.candidate).set({ purgeScheduledAt: when, updatedAt: new Date() }).where(eq(schema.candidate.id, candidateId));
  await recordActivity(db, actor, { type: 'retention.deletion_scheduled', summary: `Deletion scheduled for ${when.toISOString().slice(0, 10)}`, candidateId });
  await audit(db, actor, 'candidate.deletion_scheduled', { targetType: 'candidate', targetId: candidateId, detail: { when: when.toISOString() } });
  return when;
}

export async function cancelDeletion(db: Db, actor: Actor, candidateId: string) {
  requirePerm(actor, 'candidate.delete');
  await assertCandidateAccess(db, actor, candidateId);
  await db.update(schema.candidate).set({ purgeScheduledAt: null }).where(eq(schema.candidate.id, candidateId));
  await recordActivity(db, actor, { type: 'retention.deletion_cancelled', summary: 'Scheduled deletion cancelled', candidateId });
}

/**
 * Delete a candidate. Documents are crypto-shredded, transcripts and messages removed, direct identifiers deleted.
 * Aggregate history survives as anonymised activity (identifiers stripped). A keyed-hash suppression entry is kept only
 * when the person asked not to be contacted, so they are not imported again.
 */
export async function purgeCandidate(db: Db, actor: Actor, candidateId: string, reason: string) {
  const [c] = await db.select().from(schema.candidate).where(and(eq(schema.candidate.id, candidateId), eq(schema.candidate.workspaceId, actor.workspaceId)));
  if (!c) throw new NotFoundError('Candidate');
  const docs = await db.select().from(schema.candidateDocument).where(eq(schema.candidateDocument.candidateId, candidateId));
  const contacts = await db.select().from(schema.candidateContactPoint).where(eq(schema.candidateContactPoint.candidateId, candidateId));
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local kestrel.allow_rewrite = 'on'`);
    for (const d of docs) await destroyDocument(tx, d);
    if (c.doNotContact) {
      const ids = [
        ...contacts.filter((x) => x.kind === 'email').map((x) => ['email', 'email:' + normaliseEmail(x.value)]),
        ...contacts.filter((x) => x.kind === 'phone').map((x) => ['phone', 'phone:' + normalisePhone(x.value)]),
        ...(c.linkedinCanonical ? [['linkedin', 'linkedin:' + c.linkedinCanonical]] : []),
      ];
      for (const [kind, value] of ids) await tx.insert(schema.suppressionEntry).values({ workspaceId: c.workspaceId, identifierHash: suppressionHash(value!), kind: kind! }).onConflictDoNothing();
    }
    // Calls: delete transcripts and meeting content linked to this person.
    const meetings = await tx.select({ id: schema.krispMeeting.id }).from(schema.krispMeeting).where(eq(schema.krispMeeting.candidateId, candidateId));
    for (const m of meetings) {
      await tx.delete(schema.transcriptSegment).where(eq(schema.transcriptSegment.meetingId, m.id));
      await tx.update(schema.krispMeeting).set({ notes: null, actionItems: [], attendees: [], rawPayloadEnc: null, title: '[deleted]', hasTranscript: false, candidateId: null }).where(eq(schema.krispMeeting.id, m.id));
    }
    await tx.delete(schema.aiAnalysis).where(eq(schema.aiAnalysis.candidateId, candidateId));
    await tx.delete(schema.recordedResponse).where(eq(schema.recordedResponse.candidateId, candidateId));
    await tx.delete(schema.outboundMessage).where(eq(schema.outboundMessage.candidateId, candidateId));
    await tx.delete(schema.outreachDraft).where(eq(schema.outreachDraft.candidateId, candidateId));
    await tx.delete(schema.candidateNote).where(eq(schema.candidateNote.candidateId, candidateId));
    await tx.delete(schema.task).where(eq(schema.task.candidateId, candidateId));
    await tx.delete(schema.candidateContactPoint).where(eq(schema.candidateContactPoint.candidateId, candidateId));
    await tx.delete(schema.recentRecord).where(eq(schema.recentRecord.recordId, candidateId));
    await tx.delete(schema.meetingMappingRule).where(eq(schema.meetingMappingRule.candidateId, candidateId));
    // Keep pipeline rows (anonymous) for aggregate reporting; strip activity text that could identify the person.
    await tx.execute(sql`update activity set summary = '[removed]', data = '{}'::jsonb where candidate_id = ${candidateId}`);
    await tx.update(schema.candidate).set({
      fullName: 'Deleted person', preferredName: null, linkedinUrl: null, linkedinCanonical: null, currentEmployer: null, currentTitle: null, location: null, timezone: null,
      noticePeriod: null, compensationExpectation: null, generalNotes: null, tags: [], doNotContactReason: null, dataSource: null, anonymisedAt: new Date(), purgeScheduledAt: null, updatedAt: new Date(),
    }).where(eq(schema.candidate.id, candidateId));
    await audit(tx, actor, 'candidate.purged', { targetType: 'candidate', targetId: candidateId, detail: { reason: reason.slice(0, 100), documents: docs.length, suppressed: c.doNotContact } });
  });
}

export async function deleteCandidateNow(db: Db, actor: Actor, candidateId: string, confirmName: string) {
  requirePerm(actor, 'candidate.delete');
  const c = await assertCandidateAccess(db, actor, candidateId);
  if (confirmName.trim().toLowerCase() !== c.fullName.trim().toLowerCase()) throw new ValidationError('Type the person\'s full name exactly to confirm deletion.');
  await purgeCandidate(db, actor, candidateId, 'deleted by administrator');
}

export async function purgeScheduled(db: Db, workspaceId: string, candidateId: string) {
  const [c] = await db.select().from(schema.candidate).where(eq(schema.candidate.id, candidateId));
  if (!c || c.anonymisedAt || !c.purgeScheduledAt || c.purgeScheduledAt > new Date()) return;
  await purgeCandidate(db, systemActor(workspaceId), candidateId, 'scheduled retention deletion');
}

// ---------------------------------------------------------------- DSAR-style export
/** Minimal ZIP writer (stored, no compression): enough for JSON plus original CV files. */
export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(f.data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(f.data.length, 18); local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    chunks.push(local, name, f.data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(0, 10);
    cen.writeUInt32LE(0, 12); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(f.data.length, 20); cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += 30 + name.length + f.data.length;
  }
  const cdir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cdir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdir, end]);
}

export async function exportCandidate(db: Db, actor: Actor, candidateId: string) {
  requirePerm(actor, 'candidate.export');
  const c = await assertCandidateAccess(db, actor, candidateId);
  const q = async (table: string) => rows(await db.execute(sql`select * from ${sql.identifier(table)} where candidate_id = ${candidateId}`));
  const strip = (r: Record<string, unknown>) => { const { wrapped_key: _w, storage_name: _s, raw_payload_enc: _r, ...rest } = r; return rest; };
  const contacts = await q('candidate_contact_point');
  const opportunities = rows(await db.execute(sql`select cj.*, j.title as job_title, ps.name as stage_name from candidate_job cj join job j on j.id = cj.job_id join pipeline_stage ps on ps.id = cj.stage_id where cj.candidate_id = ${candidateId}`));
  const notes = (await q('candidate_note')).map((n) => ({ ...n, review_before_disclosure: n.confidentiality !== 'standard' }));
  const meetings = (await q('krisp_meeting')).map(strip);
  const segments = meetings.length ? rows(await db.execute(sql`select meeting_id, seq, speaker_label, speaker_role, start_ms, end_ms, text from transcript_segment where meeting_id in (${sql.join(meetings.map((m) => sql`${m.id as string}`), sql`, `)}) order by meeting_id, seq`)) : [];
  const docs = await db.select().from(schema.candidateDocument).where(and(eq(schema.candidateDocument.candidateId, candidateId), eq(schema.candidateDocument.retentionState, 'active'))).orderBy(desc(schema.candidateDocument.version));
  const data = {
    exportedAt: new Date().toISOString(), note: 'Notes marked review_before_disclosure must be reviewed before this export is shared with the person.',
    profile: { ...c, contacts }, opportunities, notes, outreach: { drafts: await q('outreach_draft'), messages: await q('outbound_message'), responses: await q('recorded_response') },
    calls: meetings.map((m) => ({ ...m, transcript: segments.filter((s) => s.meeting_id === m.id) })), aiAssessments: await q('ai_analysis'),
    tasks: await q('task'), activity: rows(await db.execute(sql`select occurred_at, type, summary, channel from activity where candidate_id = ${candidateId} order by occurred_at`)),
    documents: docs.map((d) => strip(d as unknown as Record<string, unknown>)),
  };
  const files: { name: string; data: Buffer }[] = [{ name: 'candidate.json', data: Buffer.from(JSON.stringify(data, null, 2)) }];
  for (const d of docs) {
    try { files.push({ name: `documents/v${d.version}-${d.originalFilename.replace(/[^\w.\- ]/g, '_')}`, data: await readDocumentBytes(d) }); } catch { /* purged or unreadable: listed in JSON */ }
  }
  await audit(db, actor, 'candidate.export', { targetType: 'candidate', targetId: candidateId, detail: { files: files.length } });
  await recordActivity(db, actor, { type: 'candidate.exported', summary: 'Data export created', candidateId });
  return { filename: `export-${candidateId.slice(0, 8)}-${new Date().toISOString().slice(0, 10)}.zip`, data: zip(files) };
}
