import { jobs, identity, can } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { NoPermission } from '@/components/ui/no-permission';
import { boot } from '@/lib/server/runtime';
import { Breadcrumbs, PageHeader } from '@/components/ui/primitives';
import { NewPersonForm } from '@/components/people/new-person-form';

export const metadata = { title: 'Add person' };

export default async function NewPersonPage({ searchParams }: { searchParams: Promise<{ jobId?: string; mode?: string }> }) {
  const ctx = await requireCtx();
  if (!can(ctx.actor, 'candidate.write')) return <NoPermission what="add people" back="/people" />;
  const { db } = await boot();
  const sp = await searchParams;
  const [jobList, users] = await Promise.all([jobs.listJobs(db, ctx.actor, {}), identity.listAssignableUsers(db, ctx.actor)]);
  return (
    <>
      <div className="mb-3"><Breadcrumbs items={[{ label: 'People', href: '/people' }, { label: 'Add person' }]} /></div>
      <PageHeader title="Add person" subtitle="Record someone you intend to contact. Only add details the person has made available or supplied." />
      <NewPersonForm jobs={jobList.map((j) => ({ id: j.id, title: j.title }))} users={users.map((u) => ({ id: u.id, name: u.name }))} me={ctx.actor.userId} defaultJobId={sp.jobId ?? ''} defaultMode={sp.mode === 'cv' ? 'cv' : 'manual'} />
    </>
  );
}
