import { jobs, can, importer } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { NoPermission } from '@/components/ui/no-permission';
import { boot } from '@/lib/server/runtime';
import { Breadcrumbs, PageHeader } from '@/components/ui/primitives';
import { ImportWizard } from '@/components/people/import-wizard';

export const metadata = { title: 'Import people' };

export default async function ImportPage() {
  const ctx = await requireCtx();
  if (!can(ctx.actor, 'candidate.import')) return <NoPermission what="import people" back="/people" />;
  const { db } = await boot();
  const jobList = await jobs.listJobs(db, ctx.actor, {});
  return (
    <>
      <div className="mb-3"><Breadcrumbs items={[{ label: 'People', href: '/people' }, { label: 'Import CSV' }]} /></div>
      <PageHeader title="Import people from CSV" subtitle="Preview every row and map columns before anything is saved. Duplicates and people who asked not to be contacted are flagged." />
      <ImportWizard jobs={jobList.map((j) => ({ id: j.id, title: j.title }))} fields={[...importer.IMPORT_FIELDS]} />
    </>
  );
}
