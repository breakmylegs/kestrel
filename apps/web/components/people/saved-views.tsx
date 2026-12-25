'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/primitives';
import { Menu, Modal } from '@/components/ui/overlays';
import { Field, Input, Checkbox } from '@/components/ui/fields';
import { useToast } from '@/components/ui/toast';
import { saveFilter, deleteFilter } from '@/app/(app)/actions/records';

type View = { id: string; name: string; query: Record<string, string>; mine: boolean; shared: boolean };

/** Saved filters for People: open, save the current filters, delete your own. */
export function SavedViews({ views, current }: { views: View[]; current: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const hasFilters = Object.keys(current).length > 0;
  const href = (q: Record<string, string>) => `/people?${new URLSearchParams(q).toString()}`;

  return (
    <>
      <Menu items={[
        ...(views.length ? views.map((v) => ({ label: `${v.name}${v.shared && !v.mine ? ' (shared)' : ''}`, icon: 'filter' as const, onSelect: () => router.push(href(v.query)) })) : [{ label: 'No saved views yet', disabled: true }]),
        'separator',
        { label: 'Save current filters', icon: 'plus', disabled: !hasFilters, onSelect: () => setOpen(true) },
        ...views.filter((v) => v.mine).map((v) => ({ label: `Delete "${v.name}"`, icon: 'trash' as const, destructive: true, onSelect: () => start(async () => { const r = await deleteFilter(v.id); toast(r.ok ? { tone: 'ok', title: 'View deleted' } : { tone: 'danger', title: 'View not deleted', body: r.error }); router.refresh(); }) })),
      ]} trigger={<Button type="button" icon="filter" iconRight="chevron-down">Saved views</Button>} />
      <Modal open={open} onOpenChange={setOpen} title="Save view" description="Saves the current search and filters so you can reopen them from Saved views."
        footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={pending} disabled={!name.trim()} onClick={() => start(async () => {
          const r = await saveFilter('people', name, current, shared);
          if (!r.ok) { toast({ tone: 'danger', title: 'View not saved', body: r.error }); return; }
          toast({ tone: 'ok', title: 'View saved' }); setOpen(false); setName(''); router.refresh();
        })}>Save view</Button></>}>
        <div className="flex flex-col gap-3">
          <Field label="Name" required>{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="For example: Edinburgh architects, not contacted" />}</Field>
          <Checkbox label="Share with the workspace" checked={shared} onChange={(e) => setShared(e.target.checked)} />
        </div>
      </Modal>
    </>
  );
}
