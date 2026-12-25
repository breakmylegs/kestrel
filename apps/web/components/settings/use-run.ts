'use client';
import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/toast';

type Result<T> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

/** Run a server action with pending state, a toast for the outcome and a refresh of server data. */
export function useRun() {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const exec = <T,>(fn: () => Promise<Result<T>>, opts: { failTitle: string; okTitle?: string; onOk?: (data: T | undefined) => void } ) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) { toast({ tone: 'danger', title: opts.failTitle, body: r.error }); return; }
      if (opts.okTitle ?? r.message) toast({ tone: 'ok', title: (opts.okTitle ?? r.message)! });
      opts.onOk?.(r.data);
      router.refresh();
    });
  return { pending, exec };
}
