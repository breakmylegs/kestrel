import { redirect } from 'next/navigation';
import { identity, privacy, can } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { PageHeader, Panel, Breadcrumbs } from '@/components/ui/primitives';
import { JobForm, emptyJob } from '@/components/jobs/job-form';

export const metadata = { title: 'Create job' };

export default async function NewJobPage() {
  const ctx = await requireCtx();
  if (!can(ctx.actor, 'job.write')) redirect('/jobs');
  const { db } = await boot();
  const users = await identity.listAssignableUsers(db, ctx.actor);
  const policies = await privacy.listRetentionPolicies(db, ctx.actor);
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-3"><Breadcrumbs items={[{ label: 'Jobs', href: '/jobs' }, { label: 'Create job' }]} /></div>
      <PageHeader title="Create job" subtitle="Record the brief as separate sources. Criteria come next, on the job page." />
      <Panel bodyClass="p-4 md:p-5">
        <JobForm mode="create" initial={emptyJob} users={users.map((u) => ({ id: u.id, name: u.name, role: u.role }))} policies={policies.filter((p) => !p.isExample).map((p) => ({ id: p.id, name: p.name }))} canSeeComp={can(ctx.actor, 'compensation.read')} />
      </Panel>
    </div>
  );
}
