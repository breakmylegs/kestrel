'use server';
import { revalidatePath } from 'next/cache';
import { ZodError } from 'zod';
import { jobs, pipeline, ai, ValidationError } from '@kestrel/core';
import type { JobState } from '@kestrel/db';
import { run } from '@/lib/server/action';

type JobForm = Parameters<typeof jobs.createJob>[2];

/** Turn schema errors into a ValidationError with per-field messages the form can show inline. */
async function v<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const i of e.issues) { const k = String(i.path[0] ?? 'form'); if (!fields[k]) fields[k] = i.message; }
      throw new ValidationError('Check the highlighted fields.', { fields });
    }
    throw e;
  }
}

export async function createJobAction(input: JobForm) {
  return run(async (c, db) => {
    const j = await v(() => jobs.createJob(db, c.actor, input));
    revalidatePath('/jobs');
    return { id: j.id };
  }, 'Job created');
}

export async function updateJobAction(jobId: string, version: number, input: Partial<JobForm>) {
  return run(async (c, db) => {
    const j = await v(() => jobs.updateJob(db, c.actor, jobId, version, input));
    revalidatePath(`/jobs/${jobId}`);
    return { version: j.version };
  }, 'Job saved');
}

export async function setJobStateAction(jobId: string, state: JobState) {
  return run(async (c, db) => { await jobs.setJobState(db, c.actor, jobId, state); revalidatePath(`/jobs/${jobId}`); revalidatePath('/jobs'); }, 'Job state changed');
}

type CritInput = Parameters<typeof jobs.addCriterion>[3];
export async function addCriterionAction(jobId: string, input: CritInput) {
  return run(async (c, db) => { await v(() => jobs.addCriterion(db, c.actor, jobId, input)); revalidatePath(`/jobs/${jobId}`); }, 'Criterion added');
}

export async function updateCriterionAction(jobId: string, criterionId: string, input: Partial<CritInput>) {
  return run(async (c, db) => { await v(() => jobs.updateCriterion(db, c.actor, criterionId, input)); revalidatePath(`/jobs/${jobId}`); }, 'Criterion saved');
}

export async function reviewProposalAction(jobId: string, criterionId: string, decision: 'confirm' | 'reject', edits?: Partial<CritInput>) {
  return run(async (c, db) => { await v(() => jobs.reviewProposedCriterion(db, c.actor, criterionId, decision, edits)); revalidatePath(`/jobs/${jobId}`); }, decision === 'confirm' ? 'Criterion confirmed' : 'Suggestion rejected');
}

export async function requestCriteriaAction(jobId: string) {
  return run(async (c, db) => { const a = await ai.requestCriteriaExtraction(db, c.actor, jobId); revalidatePath(`/jobs/${jobId}`); return { id: a.id }; }, 'AI suggestion requested');
}

export async function moveStageAction(jobId: string, candidateJobId: string, toStageId: string, expectedVersion: number, reason?: string) {
  return run(async (c, db) => {
    const r = await pipeline.moveStage(db, c.actor, candidateJobId, toStageId, { expectedVersion, reason });
    revalidatePath(`/jobs/${jobId}`);
    return { version: r.version };
  }, 'Stage updated');
}
