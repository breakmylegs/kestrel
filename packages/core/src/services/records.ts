import { eq, and, desc, sql, or, lte, gte, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Db } from '@kestrel/db';
import { type Actor, requirePerm, can, isJobScoped } from '../permissions';
import { recordActivity } from '../audit';
import { NotFoundError, ConflictError, ValidationError } from '../errors';
import { assertCandidateAccess } from './candidates';
import { assertJobAccess } from './jobs';

// ---------------------------------------------------------------- notes
export const NoteInput = z.object({
  body: z.string().trim().min(1, 'Write something first').max(20_000),
  candidateId: z.string().uuid().optional().nullable(),
  jobId: z.string().uuid().optional().nullable(),
  confidentiality: z.enum(['standard', 'internal', 'confidential']).default('internal'),
  relatedType: z.enum(['call', 'document', 'message', 'criterion']).optional().nullable(),
  relatedId: z.string().uuid().optional().nullable(),
});

export async function addNote(db: Db, actor: Actor, input: z.input<typeof NoteInput>) {
  requirePerm(actor, 'note.write');
  const v = NoteInput.parse(input);
  if (!v.candidateId && !v.jobId) throw new ValidationError('A note needs a candidate or a job.');
  if (v.candidateId) await assertCandidateAccess(db, actor, v.candidateId);
  if (v.jobId) await assertJobAccess(db, actor, v.jobId);
  return db.transaction(async (tx) => {
    const [n] = await tx.insert(schema.candidateNote).values({ workspaceId: actor.workspaceId, ...v, authorId: actor.userId }).returning();
    await recordActivity(tx, actor, { type: 'note.added', summary: actor.role === 'hiring_manager' ? 'Hiring manager feedback added' : 'Note added', candidateId: v.candidateId, jobId: v.jobId, data: { noteId: n!.id, confidentiality: v.confidentiality } });
    return n!;
  });
}

export async function editNote(db: Db, actor: Actor, noteId: string, expectedVersion: number, body: string) {
  requirePerm(actor, 'note.write');
  const [n] = await db.select().from(schema.candidateNote).where(and(eq(schema.candidateNote.id, noteId), eq(schema.candidateNote.workspaceId, actor.workspaceId)));
  if (!n) throw new NotFoundError('Note');
  if (n.authorId !== actor.userId && actor.role !== 'workspace_admin') throw new ValidationError('Only the author or an administrator can edit this note.');
  const text = z.string().trim().min(1).max(20_000).parse(body);
  return db.transaction(async (tx) => {
    await tx.insert(schema.noteRevision).values({ workspaceId: actor.workspaceId, noteId, body: n.body, editedBy: actor.userId });
    const res = await tx.update(schema.candidateNote).set({ body: text, version: n.version + 1, updatedAt: new Date() })
      .where(and(eq(schema.candidateNote.id, noteId), eq(schema.candidateNote.version, expectedVersion))).returning();
    if (!res.length) throw new ConflictError();
    return res[0]!;
  });
}

export async function listNotes(db: Db, actor: Actor, opts: { candidateId?: string; jobId?: string }) {
  if (opts.candidateId) await assertCandidateAccess(db, actor, opts.candidateId);
  if (opts.jobId) await assertJobAccess(db, actor, opts.jobId);
  const conds = [eq(schema.candidateNote.workspaceId, actor.workspaceId)];
  if (opts.candidateId) conds.push(eq(schema.candidateNote.candidateId, opts.candidateId));
  if (opts.jobId) conds.push(eq(schema.candidateNote.jobId, opts.jobId));
  // Read-only users and hiring managers do not see confidential notes unless they wrote them.
  if (!can(actor, 'candidate.write')) conds.push(or(sql`${schema.candidateNote.confidentiality} <> 'confidential'`, eq(schema.candidateNote.authorId, actor.userId))!);
  return db.select({
    id: schema.candidateNote.id, body: schema.candidateNote.body, confidentiality: schema.candidateNote.confidentiality, createdAt: schema.candidateNote.createdAt,
    updatedAt: schema.candidateNote.updatedAt, version: schema.candidateNote.version, authorId: schema.candidateNote.authorId, authorName: schema.appUser.displayName,
    candidateId: schema.candidateNote.candidateId, jobId: schema.candidateNote.jobId, relatedType: schema.candidateNote.relatedType,
  }).from(schema.candidateNote).leftJoin(schema.appUser, eq(schema.appUser.id, schema.candidateNote.authorId)).where(and(...conds)).orderBy(desc(schema.candidateNote.createdAt)).limit(200);
}

// ---------------------------------------------------------------- tasks
export const TaskInput = z.object({
  title: z.string().trim().min(1, 'Describe the task').max(300),
  taskType: z.enum(['general', 'follow_up', 'linkedin', 'email', 'call', 'review']).default('general'),
  dueAt: z.coerce.date().optional().nullable(),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
  candidateId: z.string().uuid().optional().nullable(),
  jobId: z.string().uuid().optional().nullable(),
  candidateJobId: z.string().uuid().optional().nullable(),
  ownerId: z.string().uuid().optional().nullable(),
  source: z.enum(['manual', 'outreach_plan', 'krisp_action_item', 'ai_suggestion']).default('manual'),
  sourceRef: z.string().max(200).optional().nullable(),
});

export async function createTask(db: Db, actor: Actor, input: z.input<typeof TaskInput>) {
  requirePerm(actor, 'task.write');
  const v = TaskInput.parse(input);
  if (v.candidateId) await assertCandidateAccess(db, actor, v.candidateId);
  if (v.jobId) await assertJobAccess(db, actor, v.jobId);
  return db.transaction(async (tx) => {
    const [t] = await tx.insert(schema.task).values({ workspaceId: actor.workspaceId, ...v, ownerId: v.ownerId ?? actor.userId, createdBy: actor.userId }).returning();
    await recordActivity(tx, actor, { type: 'task.created', summary: `Task: ${v.title}`, candidateId: v.candidateId, jobId: v.jobId, candidateJobId: v.candidateJobId, data: { taskId: t!.id, source: v.source } });
    return t!;
  });
}

export async function setTaskStatus(db: Db, actor: Actor, taskId: string, status: 'open' | 'done' | 'cancelled') {
  requirePerm(actor, 'task.write');
  const [t] = await db.select().from(schema.task).where(and(eq(schema.task.id, taskId), eq(schema.task.workspaceId, actor.workspaceId)));
  if (!t) throw new NotFoundError('Task');
  return db.transaction(async (tx) => {
    const [u] = await tx.update(schema.task).set({ status, completedAt: status === 'done' ? new Date() : null, completedBy: status === 'done' ? actor.userId : null, updatedAt: new Date() })
      .where(eq(schema.task.id, taskId)).returning();
    if (status === 'done') {
      await recordActivity(tx, actor, { type: 'task.completed', summary: `Completed: ${t.title}`, candidateId: t.candidateId, jobId: t.jobId, candidateJobId: t.candidateJobId, data: { taskId, taskType: t.taskType, source: t.source } });
      if (t.candidateJobId) await tx.update(schema.candidateJob).set({ lastActivityAt: new Date() }).where(eq(schema.candidateJob.id, t.candidateJobId));
    }
    return u!;
  });
}

export async function rescheduleTask(db: Db, actor: Actor, taskId: string, dueAt: Date | null) {
  requirePerm(actor, 'task.write');
  const res = await db.update(schema.task).set({ dueAt, updatedAt: new Date() }).where(and(eq(schema.task.id, taskId), eq(schema.task.workspaceId, actor.workspaceId))).returning();
  if (!res.length) throw new NotFoundError('Task');
  return res[0]!;
}

export type TaskFilter = { mine?: boolean; candidateId?: string; jobId?: string; status?: 'open' | 'done' | 'all'; dueBefore?: Date; dueAfter?: Date; limit?: number };

export async function listTasks(db: Db, actor: Actor, f: TaskFilter = {}) {
  requirePerm(actor, 'record.read');
  const conds = [eq(schema.task.workspaceId, actor.workspaceId)];
  if (f.mine) conds.push(eq(schema.task.ownerId, actor.userId));
  if (f.candidateId) conds.push(eq(schema.task.candidateId, f.candidateId));
  if (f.jobId) conds.push(eq(schema.task.jobId, f.jobId));
  if (!f.status || f.status === 'open') conds.push(eq(schema.task.status, 'open'));
  else if (f.status === 'done') conds.push(eq(schema.task.status, 'done'));
  if (f.dueBefore) conds.push(lte(schema.task.dueAt, f.dueBefore));
  if (f.dueAfter) conds.push(gte(schema.task.dueAt, f.dueAfter));
  if (isJobScoped(actor)) conds.push(eq(schema.task.ownerId, actor.userId));
  return db.select({
    id: schema.task.id, title: schema.task.title, taskType: schema.task.taskType, dueAt: schema.task.dueAt, priority: schema.task.priority,
    status: schema.task.status, source: schema.task.source, candidateId: schema.task.candidateId, jobId: schema.task.jobId, candidateJobId: schema.task.candidateJobId,
    completedAt: schema.task.completedAt, ownerId: schema.task.ownerId, candidateName: schema.candidate.fullName, jobTitle: schema.job.title, companyName: schema.company.name,
  }).from(schema.task)
    .leftJoin(schema.candidate, eq(schema.candidate.id, schema.task.candidateId))
    .leftJoin(schema.job, eq(schema.job.id, schema.task.jobId))
    .leftJoin(schema.company, eq(schema.company.id, schema.job.companyId))
    .where(and(...conds)).orderBy(sql`${schema.task.dueAt} asc nulls last`, desc(schema.task.createdAt)).limit(Math.min(500, f.limit ?? 200));
}

// ---------------------------------------------------------------- timeline
export async function timeline(db: Db, actor: Actor, opts: { candidateId?: string; jobId?: string; limit?: number; before?: Date }) {
  if (opts.candidateId) await assertCandidateAccess(db, actor, opts.candidateId);
  if (opts.jobId) await assertJobAccess(db, actor, opts.jobId);
  const conds = [eq(schema.activity.workspaceId, actor.workspaceId)];
  if (opts.candidateId) conds.push(eq(schema.activity.candidateId, opts.candidateId));
  if (opts.jobId) conds.push(eq(schema.activity.jobId, opts.jobId));
  if (opts.before) conds.push(sql`${schema.activity.occurredAt} < ${opts.before}`);
  if (isJobScoped(actor)) conds.push(inArray(schema.activity.jobId, db.select({ id: schema.job.id }).from(schema.job).where(eq(schema.job.hiringManagerId, actor.userId))));
  return db.select({
    id: schema.activity.id, occurredAt: schema.activity.occurredAt, type: schema.activity.type, summary: schema.activity.summary, channel: schema.activity.channel,
    actorKind: schema.activity.actorKind, actorName: schema.appUser.displayName, candidateId: schema.activity.candidateId, jobId: schema.activity.jobId,
  }).from(schema.activity).leftJoin(schema.appUser, eq(schema.appUser.id, schema.activity.actorId))
    .where(and(...conds)).orderBy(desc(schema.activity.occurredAt)).limit(Math.min(200, opts.limit ?? 50));
}

export async function touchRecent(db: Db, actor: Actor, recordType: 'candidate' | 'job' | 'call', recordId: string, label: string) {
  if (actor.kind !== 'user') return;
  await db.insert(schema.recentRecord).values({ workspaceId: actor.workspaceId, userId: actor.userId, recordType, recordId, label: label.slice(0, 120) })
    .onConflictDoUpdate({ target: [schema.recentRecord.userId, schema.recentRecord.recordType, schema.recentRecord.recordId], set: { viewedAt: new Date(), label: label.slice(0, 120) } });
}

export async function recentRecords(db: Db, actor: Actor, limit = 8) {
  return db.select().from(schema.recentRecord).where(and(eq(schema.recentRecord.userId, actor.userId), eq(schema.recentRecord.workspaceId, actor.workspaceId)))
    .orderBy(desc(schema.recentRecord.viewedAt)).limit(limit);
}

// ---------------------------------------------------------------- saved filters
export async function saveFilter(db: Db, actor: Actor, scope: 'people' | 'jobs' | 'tasks', name: string, query: Record<string, unknown>, shared = false) {
  requirePerm(actor, 'record.read');
  const n = z.string().trim().min(1).max(80).parse(name);
  const [f] = await db.insert(schema.savedFilter).values({ workspaceId: actor.workspaceId, userId: actor.userId, scope, name: n, query, shared }).returning();
  return f!;
}

export async function listSavedFilters(db: Db, actor: Actor, scope: string) {
  return db.select().from(schema.savedFilter).where(and(eq(schema.savedFilter.workspaceId, actor.workspaceId), eq(schema.savedFilter.scope, scope),
    or(eq(schema.savedFilter.userId, actor.userId), eq(schema.savedFilter.shared, true)))).orderBy(schema.savedFilter.name);
}

export async function deleteSavedFilter(db: Db, actor: Actor, id: string) {
  await db.delete(schema.savedFilter).where(and(eq(schema.savedFilter.id, id), eq(schema.savedFilter.userId, actor.userId)));
}
