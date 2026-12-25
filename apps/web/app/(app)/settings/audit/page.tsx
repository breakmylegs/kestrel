import Link from 'next/link';
import { can, reports } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { EmptyState, Panel, StatusBadge, cx } from '@/components/ui/primitives';
import { NoAccess } from '@/components/settings/no-access';
import { fmtDateTime } from '@/lib/format';

export const metadata = { title: 'Audit log' };

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string; page?: string }> }) {
  const ctx = await requireCtx();
  if (!can(ctx.actor, 'admin.audit')) return <NoAccess area="The audit log" />;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const { db } = await boot();
  const log = await reports.auditLog(db, ctx.actor, { action: sp.action, offset: (page - 1) * 50, limit: 50 });
  const tz = ctx.user.timezone;
  const q = (p: Record<string, string | number | undefined>) => '?' + new URLSearchParams(Object.entries({ action: sp.action, ...p }).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
  const pages = Math.max(1, Math.ceil(log.total / 50));
  return (
    <Panel title="Audit log" subtitle="Security events: sign-ins, exports, document access, integration and role changes, deletions. Append-only; separate from the business activity timeline.">
      <div className="flex flex-wrap gap-1.5 border-b border-line px-4 py-3" role="group" aria-label="Filter by area">
        {['', ...log.actions].map((a) => (
          <Link key={a || 'all'} href={q({ action: a || undefined, page: undefined })} aria-pressed={(sp.action ?? '') === a}
            className={cx('rounded-full border px-2.5 py-1 text-[12px] font-semibold', (sp.action ?? '') === a ? 'border-action bg-selected text-brand-700 dark:text-brand-300' : 'border-line text-secondary hover:bg-subtle')}>{a || 'All'}</Link>
        ))}
      </div>
      {log.items.length === 0 ? <EmptyState compact title="No events" body="No audit events match this filter." /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13px]">
            <caption className="sr-only">Audit events</caption>
            <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="px-4 py-2">Time</th><th className="px-2 py-2">Actor</th><th className="px-2 py-2">Action</th><th className="px-2 py-2">Target</th><th className="px-2 py-2">Outcome</th><th className="px-4 py-2">Address</th></tr></thead>
            <tbody className="divide-y divide-line">
              {log.items.map((e) => (
                <tr key={e.id} className="h-11">
                  <td className="whitespace-nowrap px-4 py-1.5 tabular text-secondary">{fmtDateTime(e.occurred_at, tz)}</td>
                  <td className="px-2 py-1.5">{e.actor_name ?? <span className="text-muted">{e.actor_kind}</span>}</td>
                  <td className="px-2 py-1.5 font-mono text-[12px]">{e.action}</td>
                  <td className="px-2 py-1.5 text-secondary">{e.target_type ? `${e.target_type}${e.target_id ? ` ${e.target_id.slice(0, 8)}` : ''}` : ''}</td>
                  <td className="px-2 py-1.5"><StatusBadge tone={e.outcome === 'success' ? 'ok' : e.outcome === 'denied' ? 'warn' : 'danger'}>{e.outcome}</StatusBadge></td>
                  <td className="px-4 py-1.5 tabular text-muted">{e.ip ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[13px]">
        <span className="text-muted">{log.total} events · page {page} of {pages}</span>
        <span className="flex gap-2">
          {page > 1 && <Link className="font-semibold text-link" href={q({ page: page - 1 })}>Newer</Link>}
          {page < pages && <Link className="font-semibold text-link" href={q({ page: page + 1 })}>Older</Link>}
        </span>
      </div>
    </Panel>
  );
}
