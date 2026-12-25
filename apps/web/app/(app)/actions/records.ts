'use server';
import { revalidatePath } from 'next/cache';
import { records } from '@kestrel/core';
import { run } from '@/lib/server/action';

export async function completeTask(id: string) { return run((c, db) => records.setTaskStatus(db, c.actor, id, 'done').then(() => undefined)); }
export async function reopenTask(id: string) { return run((c, db) => records.setTaskStatus(db, c.actor, id, 'open').then(() => undefined)); }
export async function cancelTask(id: string) { return run((c, db) => records.setTaskStatus(db, c.actor, id, 'cancelled').then(() => undefined)); }

export async function createTask(input: { title: string; dueAt?: string | null; priority?: 'low' | 'normal' | 'high'; taskType?: string; candidateId?: string | null; jobId?: string | null; candidateJobId?: string | null }) {
  return run(async (c, db) => {
    const t = await records.createTask(db, c.actor, { ...input, taskType: (input.taskType ?? 'general') as 'general', dueAt: input.dueAt ? new Date(input.dueAt) : null });
    revalidatePath('/today');
    return { id: t.id };
  }, 'Task added');
}

export async function rescheduleTask(id: string, dueAt: string | null) {
  return run((c, db) => records.rescheduleTask(db, c.actor, id, dueAt ? new Date(dueAt) : null).then(() => undefined));
}

export async function addNote(input: { body: string; candidateId?: string | null; jobId?: string | null; confidentiality?: 'standard' | 'internal' | 'confidential' }) {
  return run(async (c, db) => { const n = await records.addNote(db, c.actor, input); return { id: n.id }; }, 'Note added');
}

export async function editNote(id: string, version: number, body: string) {
  return run((c, db) => records.editNote(db, c.actor, id, version, body).then(() => undefined), 'Note updated');
}

export async function saveFilter(scope: 'people' | 'jobs' | 'tasks', name: string, query: Record<string, string>, shared: boolean) {
  return run(async (c, db) => { const f = await records.saveFilter(db, c.actor, scope, name, query, shared); return { id: f.id }; }, 'View saved');
}

export async function deleteFilter(id: string) { return run((c, db) => records.deleteSavedFilter(db, c.actor, id)); }
