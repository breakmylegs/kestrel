import { randomUUID } from 'node:crypto';
import { eq, and, desc, sql } from 'drizzle-orm';
import { z } from 'zod';
import { schema, rows, type Db, type DbOrTx } from '@kestrel/db';
import { config } from '../config';
import { type Actor, requirePerm } from '../permissions';
import { recordActivity, audit } from '../audit';
import { NotFoundError, ValidationError, ConflictError, AppError, NotConfiguredError } from '../errors';
import { encryptSecret, decryptSecret } from '../crypto';
import { providers, GmailError } from '../providers';
import { scrub } from '../logger';
import { assertCandidateAccess, primaryEmail } from './candidates';
import { getOpportunity, setContactStatus } from './pipeline';
import { createTask } from './records';
import { settingsOf, getWorkspace } from './workspace';
import { cancelPlanStepsAfterReply } from './workflow';

export const CHANNEL_LABEL: Record<schema.Channel, string> = {
  linkedin_connection: 'LinkedIn connection note', linkedin_message: 'LinkedIn message', linkedin_followup: 'LinkedIn follow-up',
  email: 'Email', email_followup: 'Email follow-up', reply: 'Reply',
};
export const isLinkedIn = (c: string) => c.startsWith('linkedin');
export const isEmailChannel = (c: string) => c === 'email' || c === 'email_followup' || c === 'reply';

// ---------------------------------------------------------------- templates
export const TEMPLATE_VARIABLES = ['first_name', 'full_name', 'current_title', 'current_employer', 'job_title', 'company', 'location', 'recruiter_name', 'sell_points'] as const;

export function renderTemplate(body: string, vars: Partial<Record<(typeof TEMPLATE_VARIABLES)[number], string | null | undefined>>): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const text = body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, k: string) => {
    const v = (vars as Record<string, string | null | undefined>)[k];
    if (!v) { missing.add(k); return `[${k}]`; }
    return v;
  });
  return { text, missing: [...missing] };
}

export const TemplateInput = z.object({
  name: z.string().trim().min(1).max(120),
  channel: z.enum(schema.CHANNELS),
  purpose: z.string().trim().max(300).optional().nullable(),
  subject: z.string().trim().max(250).optional().nullable(),
  body: z.string().trim().min(1).max(10_000),
  scope: z.enum(['personal', 'shared']).default('shared'),
  active: z.boolean().default(true),
});

function variablesIn(body: string, subject?: string | null) {
  return [...new Set([...(body + ' ' + (subject ?? '')).matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]!))];
}

export async function saveTemplate(db: Db, actor: Actor, input: z.input<typeof TemplateInput>, templateId?: string) {
  requirePerm(actor, 'outreach.draft');
  const v = TemplateInput.parse(input);
  const unknown = variablesIn(v.body, v.subject).filter((x) => !(TEMPLATE_VARIABLES as readonly string[]).includes(x));
  if (unknown.length) throw new ValidationError(`Unknown template variables: ${unknown.join(', ')}`);
  return db.transaction(async (tx) => {
    if (!templateId) {
      const [t] = await tx.insert(schema.outreachTemplate).values({ workspaceId: actor.workspaceId, name: v.name, channel: v.channel, purpose: v.purpose, ownerId: actor.userId, scope: v.scope, active: v.active, currentVersion: 1 }).returning();
      await tx.insert(schema.outreachTemplateVersion).values({ workspaceId: actor.workspaceId, templateId: t!.id, version: 1, subject: v.subject, body: v.body, variables: variablesIn(v.body, v.subject), createdBy: actor.userId });
      return t!;
    }
    const [t] = await tx.select().from(schema.outreachTemplate).where(and(eq(schema.outreachTemplate.id, templateId), eq(schema.outreachTemplate.workspaceId, actor.workspaceId)));
    if (!t) throw new NotFoundError('Template');
    if (t.scope === 'personal' && t.ownerId !== actor.userId) throw new NotFoundError('Template');
    const ver = t.currentVersion + 1;
    await tx.insert(schema.outreachTemplateVersion).values({ workspaceId: actor.workspaceId, templateId, version: ver, subject: v.subject, body: v.body, variables: variablesIn(v.body, v.subject), createdBy: actor.userId });
    const [u] = await tx.update(schema.outreachTemplate).set({ name: v.name, channel: v.channel, purpose: v.purpose, scope: v.scope, active: v.active, currentVersion: ver, updatedAt: new Date() }).where(eq(schema.outreachTemplate.id, templateId)).returning();
    return u!;
  });
}

export async function listTemplates(db: Db, actor: Actor, opts: { channel?: string; includeInactive?: boolean } = {}) {
  requirePerm(actor, 'record.read');
  return rows<{ id: string; name: string; channel: string; purpose: string | null; scope: string; active: boolean; current_version: number; subject: string | null; body: string; owner_name: string | null; sent: number; replied: number; positive: number }>(await db.execute(sql`
    select t.id, t.name, t.channel, t.purpose, t.scope, t.active, t.current_version, v.subject, v.body, u.display_name as owner_name,
      (select count(*)::int from outbound_message m where m.template_id = t.id and m.status in ('sent','marked_sent')) as sent,
      (select count(distinct m.id)::int from outbound_message m join recorded_response r on r.outbound_message_id = m.id where m.template_id = t.id and r.outcome <> 'no_response') as replied,
      (select count(distinct m.id)::int from outbound_message m join recorded_response r on r.outbound_message_id = m.id where m.template_id = t.id and r.outcome = 'positive') as positive
    from outreach_template t join outreach_template_version v on v.template_id = t.id and v.version = t.current_version
    left join app_user u on u.id = t.owner_id
    where t.workspace_id = ${actor.workspaceId} and (t.scope = 'shared' or t.owner_id = ${actor.userId})
      ${opts.includeInactive ? sql`` : sql`and t.active`} ${opts.channel ? sql`and t.channel = ${opts.channel}` : sql``}
    order by t.name`));
}

export async function templateHistory(db: Db, actor: Actor, templateId: string) {
  requirePerm(actor, 'record.read');
  return db.select().from(schema.outreachTemplateVersion).where(and(eq(schema.outreachTemplateVersion.templateId, templateId), eq(schema.outreachTemplateVersion.workspaceId, actor.workspaceId))).orderBy(desc(schema.outreachTemplateVersion.version));
}

// ---------------------------------------------------------------- drafts
export const DraftInput = z.object({
  candidateId: z.string().uuid(),
  candidateJobId: z.string().uuid().optional().nullable(),
  channel: z.enum(schema.CHANNELS),
  subject: z.string().max(250).optional().nullable(),
  body: z.string().max(20_000),
  tone: z.enum(['concise', 'conversational', 'formal']).optional().nullable(),
  templateId: z.string().uuid().optional().nullable(),
  generatedBy: z.enum(['human', 'template', 'ai']).default('human'),
  aiAnalysisId: z.string().uuid().optional().nullable(),
});

export async function templateVars(db: DbOrTx, actor: Actor, candidateId: string, candidateJobId?: string | null) {
  const [c] = await db.select().from(schema.candidate).where(eq(schema.candidate.id, candidateId));
  let job: { title: string; companyName: string | null; location: string | null; sellPoints: string | null } | null = null;
  if (candidateJobId) {
    const r = rows<{ title: string; company: string | null; location: string | null; sell_points: string | null }>(await db.execute(sql`
      select j.title, co.name as company, j.location, j.sell_points from candidate_job cj join job j on j.id = cj.job_id left join company co on co.id = j.company_id where cj.id = ${candidateJobId}`))[0];
    if (r) job = { title: r.title, companyName: r.company, location: r.location, sellPoints: r.sell_points };
  }
  const [me] = await db.select({ name: schema.appUser.displayName }).from(schema.appUser).where(eq(schema.appUser.id, actor.userId));
  return {
    first_name: c?.preferredName || c?.fullName.split(/\s+/)[0], full_name: c?.fullName, current_title: c?.currentTitle, current_employer: c?.currentEmployer,
    job_title: job?.title, company: job?.companyName, location: job?.location, recruiter_name: me?.name, sell_points: job?.sellPoints,
  };
}

export async function createDraft(db: Db, actor: Actor, input: z.input<typeof DraftInput>) {
  requirePerm(actor, 'outreach.draft');
  const v = DraftInput.parse(input);
  const c = await assertCandidateAccess(db, actor, v.candidateId);
  let jobId: string | null = null;
  if (v.candidateJobId) { const cj = await getOpportunity(db, actor, v.candidateJobId); if (cj.candidateId !== c.id) throw new ValidationError('That opportunity belongs to someone else.'); jobId = cj.jobId; }
  let subject = v.subject ?? null, body = v.body, templateVersion: number | null = null;
  if (v.templateId && !body.trim()) {
    const [t] = await db.select().from(schema.outreachTemplate).where(and(eq(schema.outreachTemplate.id, v.templateId), eq(schema.outreachTemplate.workspaceId, actor.workspaceId)));
    if (!t) throw new NotFoundError('Template');
    const [tv] = await db.select().from(schema.outreachTemplateVersion).where(and(eq(schema.outreachTemplateVersion.templateId, t.id), eq(schema.outreachTemplateVersion.version, t.currentVersion)));
    const vars = await templateVars(db, actor, c.id, v.candidateJobId);
    body = renderTemplate(tv!.body, vars).text;
    subject = tv!.subject ? renderTemplate(tv!.subject, vars).text : null;
    templateVersion = t.currentVersion;
  }
  if (!body.trim()) throw new ValidationError('The message is empty.');
  return db.transaction(async (tx) => {
    const [d] = await tx.insert(schema.outreachDraft).values({
      workspaceId: actor.workspaceId, candidateId: c.id, jobId, candidateJobId: v.candidateJobId ?? null, channel: v.channel, subject, body, tone: v.tone ?? null,
      templateId: v.templateId ?? null, templateVersion, generatedBy: v.templateId ? 'template' : v.generatedBy, aiAnalysisId: v.aiAnalysisId ?? null, authorId: actor.userId,
    }).returning();
    if (v.candidateJobId) {
      const [cj] = await tx.select().from(schema.candidateJob).where(eq(schema.candidateJob.id, v.candidateJobId));
      if (cj && cj.contactStatus === 'not_contacted') await tx.update(schema.candidateJob).set({ contactStatus: 'draft_ready', updatedAt: new Date() }).where(eq(schema.candidateJob.id, cj.id));
    }
    await recordActivity(tx, actor, { type: 'draft.created', summary: `${CHANNEL_LABEL[v.channel]} draft created${d!.generatedBy === 'ai' ? ' (AI-assisted)' : ''}`, candidateId: c.id, jobId, candidateJobId: v.candidateJobId, channel: v.channel, data: { draftId: d!.id, generatedBy: d!.generatedBy } });
    return d!;
  });
}

export async function updateDraft(db: Db, actor: Actor, draftId: string, expectedVersion: number, patch: { subject?: string | null; body?: string; channel?: schema.Channel }) {
  requirePerm(actor, 'outreach.draft');
  const d = await getDraft(db, actor, draftId);
  if (d.status === 'sent' || d.status === 'discarded') throw new ValidationError('This draft can no longer be edited.');
  const res = await db.update(schema.outreachDraft).set({ ...patch, version: d.version + 1, updatedAt: new Date() })
    .where(and(eq(schema.outreachDraft.id, draftId), eq(schema.outreachDraft.version, expectedVersion))).returning();
  if (!res.length) throw new ConflictError();
  return res[0]!;
}

export async function getDraft(db: DbOrTx, actor: Actor, draftId: string) {
  const [d] = await db.select().from(schema.outreachDraft).where(and(eq(schema.outreachDraft.id, draftId), eq(schema.outreachDraft.workspaceId, actor.workspaceId)));
  if (!d) throw new NotFoundError('Draft');
  await assertCandidateAccess(db, actor, d.candidateId);
  return d;
}

export async function listDrafts(db: Db, actor: Actor, opts: { candidateId?: string; status?: string; mine?: boolean }) {
  requirePerm(actor, 'record.read');
  const conds = [eq(schema.outreachDraft.workspaceId, actor.workspaceId)];
  if (opts.candidateId) { await assertCandidateAccess(db, actor, opts.candidateId); conds.push(eq(schema.outreachDraft.candidateId, opts.candidateId)); }
  if (opts.status) conds.push(eq(schema.outreachDraft.status, opts.status));
  if (opts.mine) conds.push(eq(schema.outreachDraft.authorId, actor.userId));
  return db.select({
    id: schema.outreachDraft.id, channel: schema.outreachDraft.channel, subject: schema.outreachDraft.subject, body: schema.outreachDraft.body, status: schema.outreachDraft.status,
    generatedBy: schema.outreachDraft.generatedBy, createdAt: schema.outreachDraft.createdAt, updatedAt: schema.outreachDraft.updatedAt, version: schema.outreachDraft.version,
    candidateId: schema.outreachDraft.candidateId, candidateJobId: schema.outreachDraft.candidateJobId, candidateName: schema.candidate.fullName, jobTitle: schema.job.title,
  }).from(schema.outreachDraft).innerJoin(schema.candidate, eq(schema.candidate.id, schema.outreachDraft.candidateId)).leftJoin(schema.job, eq(schema.job.id, schema.outreachDraft.jobId))
    .where(and(...conds)).orderBy(desc(schema.outreachDraft.updatedAt)).limit(200);
}

export async function discardDraft(db: Db, actor: Actor, draftId: string) {
  requirePerm(actor, 'outreach.draft');
  const d = await getDraft(db, actor, draftId);
  if (d.status === 'sent') throw new ValidationError('A sent message cannot be discarded.');
  await db.update(schema.outreachDraft).set({ status: 'discarded', updatedAt: new Date() }).where(eq(schema.outreachDraft.id, draftId));
}

/** Copying is recorded, but it never means sent. */
export async function recordCopied(db: Db, actor: Actor, draftId: string) {
  requirePerm(actor, 'outreach.draft');
  const d = await getDraft(db, actor, draftId);
  await db.update(schema.outreachDraft).set({ status: d.status === 'sent' ? 'sent' : 'copied', copiedAt: new Date(), updatedAt: new Date() }).where(eq(schema.outreachDraft.id, draftId));
  await recordActivity(db, actor, { type: 'linkedin.copied', summary: `${CHANNEL_LABEL[d.channel]} copied (not yet marked sent)`, candidateId: d.candidateId, jobId: d.jobId, candidateJobId: d.candidateJobId, channel: d.channel, data: { draftId } });
}

/** LinkedIn messages are sent by the recruiter in LinkedIn; this records that they did so and when. */
export async function markLinkedInSent(db: Db, actor: Actor, draftId: string, sentAt: Date, finalBody?: string) {
  requirePerm(actor, 'outreach.send');
  const d = await getDraft(db, actor, draftId);
  if (!isLinkedIn(d.channel)) throw new ValidationError('Only LinkedIn drafts can be marked sent manually. Send emails through Gmail.');
  if (d.status === 'sent') throw new ValidationError('This message has already been marked sent.');
  if (sentAt.getTime() > Date.now() + 5 * 60_000) throw new ValidationError('The sent time cannot be in the future.');
  const [cand] = await db.select().from(schema.candidate).where(eq(schema.candidate.id, d.candidateId));
  if (cand?.doNotContact) throw new ValidationError('This person is marked do not contact.');
  return db.transaction(async (tx) => {
    const [m] = await tx.insert(schema.outboundMessage).values({
      workspaceId: actor.workspaceId, candidateId: d.candidateId, jobId: d.jobId, candidateJobId: d.candidateJobId, draftId, templateId: d.templateId, channel: d.channel,
      transport: 'linkedin_manual', sendAttemptId: randomUUID(), status: 'marked_sent', body: finalBody ?? d.body, sentAt, sentBy: actor.userId,
    }).returning();
    await tx.update(schema.outreachDraft).set({ status: 'sent', body: finalBody ?? d.body, updatedAt: new Date() }).where(eq(schema.outreachDraft.id, draftId));
    await afterSent(tx, actor, d.candidateId, d.candidateJobId, sentAt);
    await recordActivity(tx, actor, { type: 'linkedin.marked_sent', summary: `${CHANNEL_LABEL[d.channel]} marked sent`, candidateId: d.candidateId, jobId: d.jobId, candidateJobId: d.candidateJobId, channel: d.channel, occurredAt: sentAt, data: { messageId: m!.id, draftId } });
    return m!;
  });
}

async function afterSent(tx: DbOrTx, actor: Actor, candidateId: string, candidateJobId: string | null, sentAt: Date) {
  await tx.update(schema.candidate).set({ lastContactedAt: sentAt, updatedAt: new Date() }).where(eq(schema.candidate.id, candidateId));
  if (candidateJobId) {
    const [cj] = await tx.select().from(schema.candidateJob).where(eq(schema.candidateJob.id, candidateJobId));
    if (cj && !['replied_positive', 'replied_neutral', 'replied_negative', 'do_not_contact'].includes(cj.contactStatus)) {
      await setContactStatus(tx, actor, candidateJobId, 'contacted');
    }
    await tx.update(schema.candidateJob).set({ firstContactedAt: cj?.firstContactedAt ?? sentAt, lastActivityAt: new Date() }).where(eq(schema.candidateJob.id, candidateJobId));
  }
}

// ---------------------------------------------------------------- Gmail
export function encodeHeader(v: string): string {
  const clean = v.replace(/[\r\n]+/g, ' ').trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

export function buildMime(opts: { from: string; to: string; subject: string; body: string; messageId: string; date?: Date }): string {
  for (const a of [opts.from, opts.to]) if (/[\r\n<>,;]/.test(a) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a)) throw new ValidationError('Invalid email address.');
  const body64 = Buffer.from(opts.body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  return [
    `From: ${opts.from}`, `To: ${opts.to}`, `Subject: ${encodeHeader(opts.subject)}`, `Date: ${(opts.date ?? new Date()).toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${opts.messageId}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', body64,
  ].join('\r\n');
}

export async function gmailConnection(db: DbOrTx, workspaceId: string, userId: string) {
  const [c] = await db.select().from(schema.integrationConnection).where(and(eq(schema.integrationConnection.workspaceId, workspaceId), eq(schema.integrationConnection.userId, userId),
    eq(schema.integrationConnection.provider, 'google'), sql`${schema.integrationConnection.status} <> 'disconnected'`));
  return c ?? null;
}

export async function saveGmailConnection(db: Db, actor: Actor, tokens: { refreshToken?: string; scopes: string[]; email?: string }) {
  requirePerm(actor, 'integration.own');
  if (!tokens.scopes.includes('https://www.googleapis.com/auth/gmail.send')) throw new ValidationError('Gmail send permission was not granted. Connect again and allow "Send email on your behalf".');
  return db.transaction(async (tx) => {
    const existing = await gmailConnection(tx, actor.workspaceId, actor.userId);
    const refresh = tokens.refreshToken ?? (existing?.secretEnc ? decryptSecret(existing.secretEnc, 'credentials', `google:${actor.userId}`) : undefined);
    if (!refresh) throw new ValidationError('Google did not return an offline token. Disconnect Kestrel in your Google account settings, then connect again.');
    const values = {
      status: 'connected', accountEmail: tokens.email ?? existing?.accountEmail ?? null, scopes: tokens.scopes, secretEnc: encryptSecret(refresh, 'credentials', `google:${actor.userId}`),
      secretHint: null, connectedAt: new Date(), lastSuccessAt: new Date(), lastError: null, lastErrorAt: null, updatedAt: new Date(),
    };
    if (existing) await tx.update(schema.integrationConnection).set(values).where(eq(schema.integrationConnection.id, existing.id));
    else await tx.insert(schema.integrationConnection).values({ workspaceId: actor.workspaceId, userId: actor.userId, provider: 'google', ...values });
    await audit(tx, actor, 'integration.google.connect', { targetType: 'integration', targetId: 'google', detail: { scopes: tokens.scopes } });
  });
}

export async function disconnectGmail(db: Db, actor: Actor) {
  requirePerm(actor, 'integration.own');
  const c = await gmailConnection(db, actor.workspaceId, actor.userId);
  if (!c) return;
  if (c.secretEnc) {
    try { await providers().google.revoke(decryptSecret(c.secretEnc, 'credentials', `google:${actor.userId}`)); } catch { /* revoked locally regardless */ }
  }
  await db.transaction(async (tx) => {
    await tx.update(schema.integrationConnection).set({ status: 'disconnected', secretEnc: null, updatedAt: new Date() }).where(eq(schema.integrationConnection.id, c.id));
    await audit(tx, actor, 'integration.google.disconnect', { targetType: 'integration', targetId: 'google' });
  });
}

export async function testGmail(db: Db, actor: Actor) {
  requirePerm(actor, 'integration.own');
  const c = await gmailConnection(db, actor.workspaceId, actor.userId);
  if (!c?.secretEnc) throw new NotConfiguredError('Gmail');
  try {
    const email = await providers().google.profileEmail(decryptSecret(c.secretEnc, 'credentials', `google:${actor.userId}`));
    await db.update(schema.integrationConnection).set({ status: 'connected', accountEmail: email, lastSuccessAt: new Date(), lastError: null }).where(eq(schema.integrationConnection.id, c.id));
    await healthEvent(db, actor.workspaceId, 'google', true, actor.userId);
    return { ok: true, email };
  } catch (e) {
    const revoked = e instanceof GmailError && e.kind === 'revoked';
    await db.update(schema.integrationConnection).set({ status: revoked ? 'revoked' : 'error', lastError: scrub(e, 200), lastErrorAt: new Date() }).where(eq(schema.integrationConnection.id, c.id));
    await healthEvent(db, actor.workspaceId, 'google', false, actor.userId, revoked ? 'revoked' : 'error');
    return { ok: false, detail: revoked ? 'Google access was revoked. Reconnect Gmail.' : 'Gmail did not answer. Try again later.' };
  }
}

export async function healthEvent(db: DbOrTx, workspaceId: string, provider: string, ok: boolean, userId?: string | null, code?: string, detail?: string) {
  await db.insert(schema.integrationHealthEvent).values({ workspaceId, provider, ok, userId: userId ?? null, code: code ?? null, detail: detail ? scrub(detail, 200) : null });
}

/**
 * Send a reviewed email draft through the user's own Gmail. Exactly-once by design:
 *  1. A send attempt row is created under a row lock on the draft (status 'sending'); a second concurrent click finds it and stops.
 *  2. Gmail is called once. A definite rejection marks the attempt failed (safe to try again).
 *  3. A timeout or network error after the request may have been accepted marks it 'uncertain'. It is never retried
 *     automatically; a person checks their Gmail Sent folder and resolves it.
 *  4. Contact status changes only after Gmail confirms the send.
 */
export async function sendDraftViaGmail(db: Db, actor: Actor, draftId: string, confirm: { to: string; subject: string; body: string; expectedVersion: number }) {
  requirePerm(actor, 'outreach.send');
  const d = await getDraft(db, actor, draftId);
  if (!isEmailChannel(d.channel)) throw new ValidationError('Only email drafts can be sent through Gmail.');
  if (!confirm.subject.trim() || !confirm.body.trim()) throw new ValidationError('Add a subject and a message before sending.');
  const [cand] = await db.select().from(schema.candidate).where(eq(schema.candidate.id, d.candidateId));
  if (cand?.doNotContact) throw new ValidationError('This person is marked do not contact.');
  const conn = await gmailConnection(db, actor.workspaceId, actor.userId);
  if (!conn?.secretEnc || conn.status === 'revoked') throw new NotConfiguredError('Gmail for your account');
  const known = await db.select({ value: schema.candidateContactPoint.value }).from(schema.candidateContactPoint)
    .where(and(eq(schema.candidateContactPoint.candidateId, d.candidateId), eq(schema.candidateContactPoint.kind, 'email')));
  if (!known.some((k) => k.value.toLowerCase() === confirm.to.trim().toLowerCase())) throw new ValidationError('Send only to an email address stored on this person\'s record.');

  const attemptId = randomUUID();
  const domain = new URL(config().APP_PUBLIC_URL).hostname;
  const rfcMessageId = `<${attemptId}@${domain}>`;
  const message = await db.transaction(async (tx) => {
    const locked = rows<{ status: string; version: number }>(await tx.execute(sql`select status, version from outreach_draft where id = ${draftId} for update`))[0];
    if (!locked || locked.version !== confirm.expectedVersion) throw new ConflictError('This draft changed since you previewed it. Review it again before sending.');
    if (locked.status === 'sent') throw new ValidationError('This draft has already been sent.');
    const inflight = await tx.select({ id: schema.outboundMessage.id, status: schema.outboundMessage.status }).from(schema.outboundMessage)
      .where(and(eq(schema.outboundMessage.draftId, draftId), sql`${schema.outboundMessage.status} in ('sending','uncertain','sent')`));
    if (inflight.length) throw new AppError('send_in_progress', inflight[0]!.status === 'uncertain' ? 'A previous send of this draft has an uncertain result. Resolve it first.' : 'This draft is already being sent.', 409);
    const [m] = await tx.insert(schema.outboundMessage).values({
      workspaceId: actor.workspaceId, candidateId: d.candidateId, jobId: d.jobId, candidateJobId: d.candidateJobId, draftId, templateId: d.templateId, channel: d.channel,
      transport: 'gmail', sendAttemptId: attemptId, status: 'sending', fromAddress: conn.accountEmail, toAddress: confirm.to.trim(), subject: confirm.subject.trim(),
      body: confirm.body, rfcMessageId, sentBy: actor.userId,
    }).returning();
    await tx.update(schema.outreachDraft).set({ subject: confirm.subject.trim(), body: confirm.body, updatedAt: new Date() }).where(eq(schema.outreachDraft.id, draftId));
    return m!;
  });

  const mime = buildMime({ from: conn.accountEmail!, to: confirm.to.trim(), subject: confirm.subject.trim(), body: confirm.body, messageId: rfcMessageId });
  try {
    const res = await providers().google.send(decryptSecret(conn.secretEnc, 'credentials', `google:${actor.userId}`), mime);
    const sentAt = new Date();
    await db.transaction(async (tx) => {
      await tx.update(schema.outboundMessage).set({ status: 'sent', gmailMessageId: res.id, gmailThreadId: res.threadId ?? null, sentAt, updatedAt: new Date() }).where(eq(schema.outboundMessage.id, message.id));
      await tx.update(schema.outreachDraft).set({ status: 'sent', updatedAt: new Date() }).where(eq(schema.outreachDraft.id, draftId));
      await tx.update(schema.integrationConnection).set({ lastSuccessAt: sentAt, status: 'connected', lastError: null }).where(eq(schema.integrationConnection.id, conn.id));
      await afterSent(tx, actor, d.candidateId, d.candidateJobId, sentAt);
      await recordActivity(tx, actor, { type: 'gmail.sent', summary: `Email sent via Gmail: ${confirm.subject.trim().slice(0, 80)}`, candidateId: d.candidateId, jobId: d.jobId, candidateJobId: d.candidateJobId, channel: d.channel, data: { messageId: message.id, gmailMessageId: res.id } });
    });
    await healthEvent(db, actor.workspaceId, 'google', true, actor.userId);
    return { status: 'sent' as const, messageId: message.id };
  } catch (e) {
    const kind = e instanceof GmailError ? e.kind : 'ambiguous';
    const status = kind === 'ambiguous' ? 'uncertain' : 'failed';
    await db.update(schema.outboundMessage).set({ status, errorCode: kind, updatedAt: new Date() }).where(eq(schema.outboundMessage.id, message.id));
    if (kind === 'revoked') await db.update(schema.integrationConnection).set({ status: 'revoked', lastError: 'Access revoked', lastErrorAt: new Date() }).where(eq(schema.integrationConnection.id, conn.id));
    await healthEvent(db, actor.workspaceId, 'google', false, actor.userId, kind);
    await recordActivity(db, actor, { type: status === 'uncertain' ? 'gmail.uncertain' : 'gmail.failed', summary: status === 'uncertain' ? 'Email send result uncertain: check Gmail Sent before trying again' : 'Email was not sent', candidateId: d.candidateId, jobId: d.jobId, candidateJobId: d.candidateJobId, channel: d.channel, data: { messageId: message.id, kind } });
    return { status, messageId: message.id, detail: status === 'uncertain'
      ? 'Gmail did not confirm the send in time. It may have been sent. Check your Gmail Sent folder, then record what happened.'
      : kind === 'revoked' ? 'Gmail access was revoked. Reconnect Gmail in Settings and try again.' : 'Gmail refused the message. Nothing was sent.' };
  }
}

/** A person resolves an uncertain send after checking their Gmail Sent folder. */
export async function resolveUncertainSend(db: Db, actor: Actor, messageId: string, wasSent: boolean) {
  requirePerm(actor, 'outreach.send');
  const [m] = await db.select().from(schema.outboundMessage).where(and(eq(schema.outboundMessage.id, messageId), eq(schema.outboundMessage.workspaceId, actor.workspaceId)));
  if (!m) throw new NotFoundError('Message');
  if (m.status !== 'uncertain') throw new ValidationError('This message does not need resolving.');
  await db.transaction(async (tx) => {
    const sentAt = new Date();
    await tx.update(schema.outboundMessage).set({ status: wasSent ? 'sent' : 'failed', sentAt: wasSent ? sentAt : null, resolvedBy: actor.userId, updatedAt: new Date() }).where(eq(schema.outboundMessage.id, messageId));
    if (wasSent) {
      if (m.draftId) await tx.update(schema.outreachDraft).set({ status: 'sent' }).where(eq(schema.outreachDraft.id, m.draftId));
      await afterSent(tx, actor, m.candidateId, m.candidateJobId, sentAt);
    }
    await recordActivity(tx, actor, { type: 'gmail.resolved', summary: wasSent ? 'Uncertain email confirmed as sent' : 'Uncertain email confirmed as not sent', candidateId: m.candidateId, jobId: m.jobId, candidateJobId: m.candidateJobId, data: { messageId } });
  });
}

export async function outreachHistory(db: Db, actor: Actor, candidateId: string) {
  await assertCandidateAccess(db, actor, candidateId);
  const messages = await db.select({
    id: schema.outboundMessage.id, channel: schema.outboundMessage.channel, transport: schema.outboundMessage.transport, status: schema.outboundMessage.status,
    subject: schema.outboundMessage.subject, body: schema.outboundMessage.body, sentAt: schema.outboundMessage.sentAt, createdAt: schema.outboundMessage.createdAt,
    toAddress: schema.outboundMessage.toAddress, jobTitle: schema.job.title, candidateJobId: schema.outboundMessage.candidateJobId,
  }).from(schema.outboundMessage).leftJoin(schema.job, eq(schema.job.id, schema.outboundMessage.jobId)).where(eq(schema.outboundMessage.candidateId, candidateId)).orderBy(desc(schema.outboundMessage.createdAt));
  const responses = await db.select().from(schema.recordedResponse).where(eq(schema.recordedResponse.candidateId, candidateId)).orderBy(desc(schema.recordedResponse.respondedAt));
  return { messages, responses };
}

// ---------------------------------------------------------------- responses
export const ResponseInput = z.object({
  candidateId: z.string().uuid(),
  candidateJobId: z.string().uuid().optional().nullable(),
  outboundMessageId: z.string().uuid().optional().nullable(),
  channel: z.string().max(40).optional().nullable(),
  outcome: z.enum(schema.RESPONSE_OUTCOMES),
  responseText: z.string().max(20_000).optional().nullable(),
  respondedAt: z.coerce.date().optional(),
  aiSuggestedOutcome: z.string().max(40).optional().nullable(),
  aiAnalysisId: z.string().uuid().optional().nullable(),
});

const OUTCOME_STATUS: Record<schema.ResponseOutcome, schema.ContactStatus> = {
  positive: 'replied_positive', neutral: 'replied_neutral', negative: 'replied_negative', later: 'replied_neutral', no_response: 'no_response', do_not_contact: 'do_not_contact',
};

export async function recordResponse(db: Db, actor: Actor, input: z.input<typeof ResponseInput>) {
  requirePerm(actor, 'response.record');
  const v = ResponseInput.parse(input);
  await assertCandidateAccess(db, actor, v.candidateId);
  let jobId: string | null = null;
  if (v.candidateJobId) jobId = (await getOpportunity(db, actor, v.candidateJobId)).jobId;
  let msgId = v.outboundMessageId ?? null;
  if (!msgId) {
    const [last] = await db.select({ id: schema.outboundMessage.id }).from(schema.outboundMessage)
      .where(and(eq(schema.outboundMessage.candidateId, v.candidateId), sql`${schema.outboundMessage.status} in ('sent','marked_sent')`, v.candidateJobId ? eq(schema.outboundMessage.candidateJobId, v.candidateJobId) : sql`true`))
      .orderBy(desc(schema.outboundMessage.sentAt)).limit(1);
    msgId = last?.id ?? null;
  }
  const respondedAt = v.respondedAt ?? new Date();
  return db.transaction(async (tx) => {
    const [r] = await tx.insert(schema.recordedResponse).values({
      workspaceId: actor.workspaceId, candidateId: v.candidateId, jobId, candidateJobId: v.candidateJobId ?? null, outboundMessageId: msgId, channel: v.channel ?? null,
      outcome: v.outcome, responseText: v.responseText ?? null, respondedAt, aiSuggestedOutcome: v.aiSuggestedOutcome ?? null, aiAnalysisId: v.aiAnalysisId ?? null, recordedBy: actor.userId,
    }).returning();
    if (v.candidateJobId) {
      await setContactStatus(tx, actor, v.candidateJobId, OUTCOME_STATUS[v.outcome]);
      if (v.outcome !== 'no_response') {
        const [cj] = await tx.select().from(schema.candidateJob).where(eq(schema.candidateJob.id, v.candidateJobId));
        if (cj && !cj.firstRepliedAt) await tx.update(schema.candidateJob).set({ firstRepliedAt: respondedAt }).where(eq(schema.candidateJob.id, cj.id));
        await cancelPlanStepsAfterReply(tx, actor, v.candidateJobId);
      }
    }
    if (v.outcome === 'do_not_contact') {
      await tx.update(schema.candidate).set({ doNotContact: true, doNotContactReason: 'Asked not to be contacted', updatedAt: new Date() }).where(eq(schema.candidate.id, v.candidateId));
      await tx.update(schema.candidateJob).set({ contactStatus: 'do_not_contact' }).where(eq(schema.candidateJob.candidateId, v.candidateId));
    }
    await recordActivity(tx, actor, { type: 'response.recorded', summary: `Response recorded: ${v.outcome.replace(/_/g, ' ')}${v.aiSuggestedOutcome && v.aiSuggestedOutcome !== v.outcome ? ` (AI suggested ${v.aiSuggestedOutcome})` : ''}`, candidateId: v.candidateId, jobId, candidateJobId: v.candidateJobId, channel: v.channel, occurredAt: respondedAt, data: { responseId: r!.id, outcome: v.outcome } });
    return r!;
  });
}

// ---------------------------------------------------------------- outreach plans (tasks, never automation)
export const PLAN_PRESETS: Record<string, { day: number; type: 'linkedin' | 'email' | 'follow_up'; title: string }[]> = {
  standard: [
    { day: 0, type: 'linkedin', title: 'Send LinkedIn connection note' },
    { day: 2, type: 'email', title: 'Send introduction email' },
    { day: 6, type: 'linkedin', title: 'Send LinkedIn follow-up' },
    { day: 10, type: 'follow_up', title: 'Final email or close as no response' },
  ],
  email_only: [
    { day: 0, type: 'email', title: 'Send introduction email' },
    { day: 4, type: 'email', title: 'Send follow-up email' },
    { day: 9, type: 'follow_up', title: 'Close as no response or try LinkedIn' },
  ],
};

export async function startOutreachPlan(db: Db, actor: Actor, candidateJobId: string, preset: keyof typeof PLAN_PRESETS, start = new Date()) {
  requirePerm(actor, 'task.write');
  const cj = await getOpportunity(db, actor, candidateJobId);
  const steps = PLAN_PRESETS[preset];
  if (!steps) throw new ValidationError('Unknown outreach plan.');
  const tz = (await getWorkspace(db, actor.workspaceId)).timezone;
  const created = [];
  for (const s of steps) {
    const due = new Date(start.getTime() + s.day * 86_400_000);
    due.setUTCHours(9, 0, 0, 0);
    created.push(await createTask(db, actor, { title: s.title, taskType: s.type, dueAt: due, candidateId: cj.candidateId, jobId: cj.jobId, candidateJobId, source: 'outreach_plan', sourceRef: `${preset}:day${s.day}` }));
  }
  return { tasks: created.length, timezone: tz };
}

export function linkedInLimits(ws: { settings: schema.WorkspaceSettings }) {
  const s = settingsOf(ws);
  return { linkedin_connection: s.linkedinNoteLimit, linkedin_message: s.linkedinMessageLimit, linkedin_followup: s.linkedinMessageLimit };
}

/** Activate or deactivate a template without creating a new version. */
export async function setTemplateActive(db: Db, actor: Actor, templateId: string, active: boolean) {
  requirePerm(actor, 'outreach.draft');
  const [t] = await db.select().from(schema.outreachTemplate).where(and(eq(schema.outreachTemplate.id, templateId), eq(schema.outreachTemplate.workspaceId, actor.workspaceId)));
  if (!t) throw new NotFoundError('Template');
  if (t.scope === 'personal' && t.ownerId !== actor.userId) throw new NotFoundError('Template');
  await db.update(schema.outreachTemplate).set({ active, updatedAt: new Date() }).where(eq(schema.outreachTemplate.id, templateId));
}

/** One template with its current version, for editing. */
export async function getTemplate(db: Db, actor: Actor, templateId: string) {
  requirePerm(actor, 'record.read');
  const [t] = await db.select().from(schema.outreachTemplate).where(and(eq(schema.outreachTemplate.id, templateId), eq(schema.outreachTemplate.workspaceId, actor.workspaceId)));
  if (!t || (t.scope === 'personal' && t.ownerId !== actor.userId)) throw new NotFoundError('Template');
  const [v] = await db.select().from(schema.outreachTemplateVersion).where(and(eq(schema.outreachTemplateVersion.templateId, templateId), eq(schema.outreachTemplateVersion.version, t.currentVersion)));
  return { ...t, subject: v?.subject ?? null, body: v?.body ?? '' };
}

/** Uncertain Gmail sends for one person (to resolve from the composer). */
export async function uncertainSends(db: Db, actor: Actor, candidateId: string) {
  await assertCandidateAccess(db, actor, candidateId);
  return db.select({ id: schema.outboundMessage.id, subject: schema.outboundMessage.subject, createdAt: schema.outboundMessage.createdAt })
    .from(schema.outboundMessage).where(and(eq(schema.outboundMessage.candidateId, candidateId), eq(schema.outboundMessage.status, 'uncertain')));
}
