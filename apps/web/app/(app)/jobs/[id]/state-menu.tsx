'use client';
import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Menu } from '@/components/ui/overlays';
import { Button } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { setJobStateAction } from '@/app/(app)/actions/jobs';

const STATES = [['open', 'Open'], ['paused', 'Paused'], ['filled', 'Filled'], ['cancelled', 'Cancelled'], ['archived', 'Archived']] as const;

export function StateMenu({ jobId, state }: { jobId: string; state: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  return (
    <Menu trigger={<Button icon="refresh" loading={pending} iconRight="chevron-down">Change state</Button>}
      items={STATES.filter(([k]) => k !== state).map(([k, label]) => ({
        label: `Mark as ${label.toLowerCase()}`,
        destructive: k === 'cancelled',
        onSelect: () => start(async () => {
          const r = await setJobStateAction(jobId, k);
          if (!r.ok) toast({ tone: 'danger', title: 'State not changed', body: r.error });
          else { toast({ tone: 'ok', title: `Job marked ${label.toLowerCase()}` }); router.refresh(); }
        }),
      }))} />
  );
}
