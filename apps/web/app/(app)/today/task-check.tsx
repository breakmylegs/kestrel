'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { completeTask, reopenTask } from '@/app/(app)/actions/records';

/** Complete a task with a short undo window. */
export function TaskCheck({ id, title, disabled }: { id: string; title: string; disabled?: boolean }) {
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  return (
    <button type="button" disabled={disabled || pending} aria-pressed={done} aria-label={done ? `Reopen task: ${title}` : `Complete task: ${title}`}
      onClick={() => start(async () => {
        const r = done ? await reopenTask(id) : await completeTask(id);
        if (!r.ok) { toast({ tone: 'danger', title: 'Task not updated', body: r.error }); return; }
        setDone(!done);
        if (!done) toast({ tone: 'ok', title: 'Task completed', body: title });
        router.refresh();
      })}
      className={`grid size-7 shrink-0 place-items-center rounded-lg border transition-colors duration-[120ms] ${done ? 'border-ok bg-ok text-white' : 'border-line-strong text-faint hover:border-action hover:text-action'} disabled:opacity-40`}>
      <Icon name="check" size={16} />
    </button>
  );
}
