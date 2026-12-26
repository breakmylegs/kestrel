'use server';
import { workflow, lint } from '@kestrel/core';
import { run } from '@/lib/server/action';

export async function draftCloseOuts(jobId: string) { return run((c, db) => workflow.draftCloseOuts(db, c.actor, jobId)); }
export async function getContactWarnings(candidateId: string, candidateJobId: string | null) { return run((c, db) => workflow.contactWarnings(db, c.actor, candidateId, candidateJobId)); }
export async function checkFeedback(text: string) { return { ok: true as const, data: lint.lintFeedback(text.slice(0, 20_000)) }; }
