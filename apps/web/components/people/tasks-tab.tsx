'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Panel, EmptyState, Button, StatusBadge, cx } from '@/components/ui/primitives';
import { Field, Input, Select } from '@/components/ui/fields';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { dueLabel, fmtDateTime } from '@/lib/format';
import { createTask, completeTask, reopenTask } from '@/app/(app)/actions/records';

type Task = { id: string; title: string; status: string; dueAt: string | null; priority: string; source: string; jobTitle: string | null; completedAt: string | null };
const SOURCE: Record<string, string> = { manual: 'Manual', outreach_plan: 'Outreach plan', krisp_action_item: 'Krisp action item', ai_suggestion: 'AI suggestion' };

export function TasksTab({ candidateId, opps, tasks, canWrite, tz }: { candidateId: string; opps: { id: string; jobId: string; label: string }[]; tasks: Task[]; canWrite: boolean; tz: string }) {
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [opp, setOpp] = useState(opps[0]?.id ?? '');
  const [priority, setPriority] = useState<'low' | 'normal' | 'high'>('normal');
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const open = tasks.filter((t) => t.status === 'open'), done = tasks.filter((t) => t.status !== 'open');
  const toggle = (t: Task) => start(async () => {
    const r = t.status === 'open' ? await completeTask(t.id) : await reopenTask(t.id);
    if (!r.ok) toast({ tone: 'danger', title: 'Task not updated', body: r.error }); router.refresh();
  });
  const row = (t: Task) => {
    const d = dueLabel(t.dueAt, tz);
    return (
      <li key={t.id} className="flex items-center gap-3 px-4 py-2.5">
        <button disabled={!canWrite || pending} onClick={() => toggle(t)} aria-label={t.status === 'open' ? `Complete task: ${t.title}` : `Reopen task: ${t.title}`} aria-pressed={t.status === 'done'}
          className={cx('grid size-7 shrink-0 place-items-center rounded-lg border', t.status === 'done' ? 'border-ok bg-ok text-white' : 'border-line-strong text-faint hover:border-action hover:text-action')}><Icon name="check" size={16} /></button>
        <span className="min-w-0 flex-1">
          <span className={cx('block truncate text-[13.5px] font-semibold', t.status !== 'open' && 'text-muted line-through')}>{t.title}</span>
          <span className="block text-[12px] text-muted">{[t.jobTitle, SOURCE[t.source] ?? t.source, t.priority !== 'normal' ? `${t.priority} priority` : null].filter(Boolean).join(' · ')}</span>
        </span>
        {t.status === 'open' ? <span className={cx('text-[12.5px] font-semibold', d.tone === 'danger' ? 'text-danger' : 'text-secondary')}>{d.text}</span> : <StatusBadge tone={t.status === 'done' ? 'ok' : 'neutral'}>{t.status === 'done' ? `Done ${t.completedAt ? fmtDateTime(t.completedAt, tz) : ''}` : 'Cancelled'}</StatusBadge>}
      </li>
    );
  };
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex flex-col gap-4">
        <Panel title="Open tasks">{open.length ? <ul className="divide-y divide-line">{open.map(row)}</ul> : <EmptyState compact title="No open tasks" body="Add a follow-up so this person appears in your Today queue when it is due." />}</Panel>
        {done.length > 0 && <Panel title="Completed">{<ul className="divide-y divide-line">{done.map(row)}</ul>}</Panel>}
      </div>
      {canWrite && (
        <Panel title="Add task">
          <form className="flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); start(async () => {
            const o = opps.find((x) => x.id === opp);
            const r = await createTask({ title, dueAt: due ? new Date(due).toISOString() : null, priority, taskType: 'follow_up', candidateId, jobId: o?.jobId ?? null, candidateJobId: o?.id ?? null });
            if (!r.ok) { toast({ tone: 'danger', title: 'Task not added', body: r.error }); return; }
            setTitle(''); setDue(''); toast({ tone: 'ok', title: 'Task added' }); router.refresh();
          }); }}>
            <Field label="Task" required>{(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Follow up about the screen" />}</Field>
            <Field label="Due">{(p) => <Input {...p} type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
            {opps.length > 0 && <Field label="Job">{(p) => <Select {...p} value={opp} onChange={(e) => setOpp(e.target.value)}><option value="">Not tied to a job</option>{opps.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select>}</Field>}
            <Field label="Priority">{(p) => <Select {...p} value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></Select>}</Field>
            <Button type="submit" variant="primary" icon="plus" loading={pending} disabled={!title.trim()}>Add task</Button>
          </form>
        </Panel>
      )}
    </div>
  );
}
