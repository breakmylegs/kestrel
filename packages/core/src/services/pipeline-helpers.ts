import { eq, and, asc } from 'drizzle-orm';
import { schema, type DbOrTx } from '@kestrel/db';
import { NotFoundError } from '../errors';
export { assertJobAccess } from './jobs';

export async function stagesForJob(db: DbOrTx, jobId: string) {
  const [j] = await db.select({ pipelineId: schema.job.pipelineId, workspaceId: schema.job.workspaceId }).from(schema.job).where(eq(schema.job.id, jobId));
  if (!j) throw new NotFoundError('Job');
  let pipelineId = j.pipelineId;
  if (!pipelineId) {
    const [p] = await db.select().from(schema.pipelineDefinition).where(and(eq(schema.pipelineDefinition.workspaceId, j.workspaceId), eq(schema.pipelineDefinition.isDefault, true)));
    pipelineId = p!.id;
  }
  return db.select().from(schema.pipelineStage)
    .where(and(eq(schema.pipelineStage.pipelineId, pipelineId), eq(schema.pipelineStage.active, true))).orderBy(asc(schema.pipelineStage.position));
}

export async function defaultStageFor(db: DbOrTx, jobId: string) {
  const stages = await stagesForJob(db, jobId);
  const first = stages.find((s) => s.kind === 'open') ?? stages[0];
  if (!first) throw new NotFoundError('Pipeline stage');
  return first;
}
