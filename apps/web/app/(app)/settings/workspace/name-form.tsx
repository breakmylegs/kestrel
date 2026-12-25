'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/primitives';
import { Field, Input } from '@/components/ui/fields';
import { useToast } from '@/components/ui/toast';
import { renameWorkspace } from '@/app/(app)/actions/settings';

export function WorkspaceNameForm({ initial }: { initial: string }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); start(async () => {
      const r = await renameWorkspace(name);
      if (!r.ok) { setError(r.error); return; }
      setError(null); toast({ tone: 'ok', title: 'Workspace renamed', body: name.trim() }); router.refresh();
    }); }}>
      <Field label="Workspace name" help="Shown in the navigation rail for everyone in this workspace." error={error} className="min-w-[260px] flex-1">
        {(p) => <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required />}
      </Field>
      <Button type="submit" variant="primary" loading={pending} disabled={name.trim() === initial || name.trim().length < 2}>Save name</Button>
    </form>
  );
}
