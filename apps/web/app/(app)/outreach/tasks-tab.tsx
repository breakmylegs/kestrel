'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Panel, EmptyState, StatusBadge, Button, cx } from '@/components/ui/primitives';
import { Input } from '@/components/ui/fields';
import { Modal } from '@/components/ui/overlays';
import { useToast } from '@/components/ui/toast';
import { dueLabel, fmtDate } from '@/lib/format';
import { TaskCheck } from '@/app/(app)/today/task-check';
import { rescheduleTask } from '@/app/(app)/actions/records';
import { toLocalInput, fromLocalInput } from '@/components/outreach/tz';

type Task = { id: string; title: string; taskType: string; dueAt: string | null; priority: string; status: string; source: string; candidateId: string | null; candidateName: string | null; jobTitle: string | null; completedAt: string | null };
const SOURCE: Record<string, string> = { manual: 'Manual', outreach_plan: 'Follow-up plan', krisp_action_item: 'Krisp action item', ai_suggestion: 'AI suggestion' };

export function TasksTab({ tasks, tz, status, canWrite }: { tasks: Task[]; tz: string; status: 'open' | 'done'; canWrite: boolean }) {
  const [edit, setEdit] = useState<Task | null>(null);
  return (
    <Panel title={status === 'open' ? 'Your open tasks' : 'Completed tasks'} subtitle="Follow-up plan steps, Krisp action items and manual tasks, ordered by due time."
      actions={<div className="flex rounded-lg border border-line bg-subtle p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Task status">
        <Link href="/outreach?tab=tasks" aria-pressed={status === 'open'} className={cx('rounded-md px-2.5 py-1', status === 'open' ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>Open</Link>
        <Link href="/outreach?tab=tasks&status=done" aria-pressed={status === 'done'} className={cx('rounded-md px-2.5 py-1', status === 'done' ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>Done</Link>
      </div>}>
      {tasks.length === 0 ? <EmptyState compact title={status === 'open' ? 'No open tasks' : 'No completed tasks yet'} body="Start a follow-up plan from the composer, or add tasks from a candidate's profile." /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]">
            <caption className="sr-only">Tasks</caption>
            <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted">
              <th className="w-12 px-4 py-2"><span className="sr-only">Done</span></th><th className="px-2 py-2">Task</th><th className="px-2 py-2">Source</th><th className="px-2 py-2">{status === 'open' ? 'Due' : 'Completed'}</th><th className="px-4 py-2"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {tasks.map((t) => {
                const due = dueLabel(t.dueAt, tz);
                return (
                  <tr key={t.id} className="h-[52px] hover:bg-subtle">
                    <td className="px-4">{status === 'open' && <TaskCheck id={t.id} title={t.title} disabled={!canWrite} />}</td>
                    <td className="px-2 py-2">
                      <p className="font-semibold text-ink">{t.candidateId ? <Link href={`/people/${t.candidateId}`} className="hover:underline">{t.title}</Link> : t.title}</p>
                      <p className="text-[12px] text-muted">{[t.candidateName, t.jobTitle].filter(Boolean).join(' · ') || 'General'}{t.priority === 'high' && <StatusBadge tone="warn" className="ml-2">High priority</StatusBadge>}</p>
                    </td>
                    <td className="px-2 py-2 text-secondary">{SOURCE[t.source] ?? t.source}</td>
                    <td className={cx('px-2 py-2 font-semibold', status === 'done' ? 'text-muted' : due.tone === 'danger' ? 'text-danger' : due.tone === 'ink' ? 'text-ink' : 'text-muted')}>
                      {status === 'done' ? fmtDate(t.completedAt, tz, { day: 'numeric', month: 'short' }) : <span title={fmtDate(t.dueAt, tz, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}>{due.text}</span>}
                    </td>
                    <td className="px-4 text-right">{status === 'open' && canWrite && <Button size="sm" variant="quiet" icon="calendar" onClick={() => setEdit(t)}>Reschedule</Button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {edit && <Reschedule task={edit} tz={tz} onClose={() => setEdit(null)} />}
    </Panel>
  );
}

function Reschedule({ task, tz, onClose }: { task: Task; tz: string; onClose: () => void }) {
  const [v, setV] = useState(toLocalInput(task.dueAt ? new Date(task.dueAt) : new Date(Date.now() + 86_400_000), tz));
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Reschedule task" description={task.title}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" loading={pending} onClick={() => start(async () => {
        const d = fromLocalInput(v, tz);
        const r = await rescheduleTask(task.id, d ? d.toISOString() : null);
        if (!r.ok) { toast({ tone: 'danger', title: 'Not rescheduled', body: r.error }); return; }
        toast({ tone: 'ok', title: 'Task rescheduled' }); onClose(); router.refresh();
      })}>Save</Button></>}>
      <label htmlFor="due" className="text-[12.5px] font-semibold text-secondary">New due date and time</label>
      <Input id="due" type="datetime-local" className="mt-1" value={v} onChange={(e) => setV(e.target.value)} />
    </Modal>
  );
}
