import { sql } from 'drizzle-orm';
import { rows, type Db } from '@kestrel/db';
import type { Actor } from '../permissions';
import { assertJobAccess } from './jobs';

/** Outreach drafts and sent messages for one job, newest first. */
export async function jobOutreach(db: Db, actor: Actor, jobId: string) {
  await assertJobAccess(db, actor, jobId);
  const drafts = rows<{ id: string; channel: string; status: string; generated_by: string; updated_at: string; candidate_id: string; full_name: string }>(await db.execute(sql`
    select d.id, d.channel, d.status, d.generated_by, d.updated_at, d.candidate_id, c.full_name from outreach_draft d join candidate c on c.id = d.candidate_id
    where d.workspace_id = ${actor.workspaceId} and d.job_id = ${jobId} and d.status in ('draft','approved','copied') order by d.updated_at desc limit 100`));
  const messages = rows<{ id: string; channel: string; transport: string; status: string; sent_at: string | null; created_at: string; candidate_id: string; full_name: string; replied: boolean }>(await db.execute(sql`
    select m.id, m.channel, m.transport, m.status, m.sent_at, m.created_at, m.candidate_id, c.full_name,
      exists (select 1 from recorded_response r where r.outbound_message_id = m.id and r.outcome in ('positive','neutral','negative','later')) as replied
    from outbound_message m join candidate c on c.id = m.candidate_id
    where m.workspace_id = ${actor.workspaceId} and m.job_id = ${jobId} order by coalesce(m.sent_at, m.created_at) desc limit 200`));
  return { drafts, messages };
}
