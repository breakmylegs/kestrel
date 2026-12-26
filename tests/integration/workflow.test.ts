import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { schema } from '@kestrel/db';
import { jobs, candidates, pipeline, outreach, workflow, searchStrings } from '@kestrel/core';
import { setup, mockProviders, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => { env = await setup(); mockProviders(); });
afterAll(async () => { await env?.close(); });

describe('workflow features from the research', () => {
  it('warns before contacting, cancels follow-ups on reply, drafts close-outs and resurfaces runners-up', async () => {
    const r = env.actors.recruiter;
    const oldJob = await jobs.createJob(env.db, r, { title: 'Senior Data Engineer', tags: ['Kafka'] });
    const newJob = await jobs.createJob(env.db, r, { title: 'Lead Data Engineer', tags: ['Kafka'] });
    await jobs.addCriterion(env.db, r, newJob.id, { name: 'Kafka', requirement: 'required', weight: 4 });
    const c = await candidates.createCandidate(env.db, r, { fullName: 'Pat Synthetic', emails: [{ value: 'pat@example.test', label: 'personal' }] }, { jobId: oldJob.id });
    const cj = (await candidates.getCandidate(env.db, r, c.id)).opportunities[0]!;

    // contact, plan, reply -> plan steps cancelled
    const d = await outreach.createDraft(env.db, r, { candidateId: c.id, candidateJobId: cj.id, channel: 'linkedin_message', body: 'Hello Pat' });
    await outreach.markLinkedInSent(env.db, r, d.id, new Date());
    await outreach.startOutreachPlan(env.db, r, cj.id, 'standard');
    expect((await workflow.contactWarnings(env.db, r, c.id)).some((w) => /last 7 days/.test(w.message))).toBe(true);
    await outreach.recordResponse(env.db, r, { candidateId: c.id, candidateJobId: cj.id, outcome: 'positive' });
    const open = await env.db.select().from(schema.task).where(eq(schema.task.candidateJobId, cj.id));
    expect(open.filter((t) => t.source === 'outreach_plan' && t.status === 'open')).toHaveLength(0);

    // move to interview, close the old job, draft close-outs (nothing sent)
    const stages = (await pipeline.jobBoard(env.db, r, oldJob.id)).stages;
    await pipeline.moveStage(env.db, r, cj.id, stages.find((s) => s.key === 'client_interview')!.id);
    await jobs.setJobState(env.db, r, oldJob.id, 'filled');
    const sentBefore = (await env.db.select().from(schema.outboundMessage)).length;
    expect((await workflow.draftCloseOuts(env.db, r, oldJob.id)).drafted).toBe(1);
    expect((await workflow.draftCloseOuts(env.db, r, oldJob.id)).drafted).toBe(0); // idempotent
    expect((await env.db.select().from(schema.outboundMessage)).length).toBe(sentBefore);

    // runner-up suggested for the similar new job
    const ru = await workflow.strongRunnersUp(env.db, r, newJob.id);
    expect(ru.map((x) => x.candidate_id)).toContain(c.id);

    // search strings for the new job
    const s = await searchStrings.jobSearchStrings(env.db, r, newJob.id);
    expect(s.boolean).toMatch(/kafka/i);
  });
});
