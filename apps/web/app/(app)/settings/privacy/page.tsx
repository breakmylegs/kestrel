import Link from 'next/link';
import { can, privacy } from '@kestrel/core';
import { requireCtx } from '@/lib/server/session';
import { boot } from '@/lib/server/runtime';
import { AlertBanner, EmptyState, Panel, StatusBadge } from '@/components/ui/primitives';
import { NoAccess } from '@/components/settings/no-access';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { AdoptPolicyForm, QueueActions } from './privacy-client';

export const metadata = { title: 'Privacy and retention' };

export default async function PrivacyPage() {
  const ctx = await requireCtx();
  if (!can(ctx.actor, 'admin.retention')) return <NoAccess area="Privacy and retention" />;
  const { db } = await boot();
  const tz = ctx.user.timezone;
  const policies = await privacy.listRetentionPolicies(db, ctx.actor);
  const q = await privacy.retentionQueue(db, ctx.actor);
  return (
    <div className="flex flex-col gap-4">
      {!q.policy ? (
        <AlertBanner tone="warn" title="No retention policy adopted yet">Kestrel does not choose a retention period for you. Until an administrator adopts and documents a policy, no review dates are set and nothing is deleted automatically.</AlertBanner>
      ) : (
        <AlertBanner tone="ok" title={`Policy in force: ${q.policy.name}`}>Review {q.policy.reviewAfterDays} days after last activity, reminders {q.policy.reminderDaysBefore} days before. Adopted {q.confirmedAt ? fmtDateTime(q.confirmedAt, tz) : ''}.</AlertBanner>
      )}

      <Panel title="Retention policies" subtitle="The examples are starting points only. They are not legal advice and are never applied unless you adopt your own documented policy.">
        <ul className="divide-y divide-line">
          {policies.map((p) => (
            <li key={p.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold">{p.name}</p>
                <p className="text-[12.5px] text-muted">{p.description ?? `Review after ${p.reviewAfterDays} days.`} Action: {p.action}. Reminder {p.reminderDaysBefore} days before.</p>
              </div>
              {p.isExample ? <StatusBadge tone="neutral">Example, not legal advice</StatusBadge> : q.policy?.id === p.id ? <StatusBadge tone="ok">In force</StatusBadge> : <StatusBadge tone="info">Previously adopted</StatusBadge>}
            </li>
          ))}
        </ul>
        <div className="border-t border-line p-4">
          <h3 className="mb-3 text-[13.5px] font-bold">Adopt your organisation&rsquo;s policy</h3>
          <AdoptPolicyForm />
        </div>
      </Panel>

      <Panel title="Retention review queue" subtitle="People whose review date falls within the reminder window, and scheduled deletions. Deletion crypto-shreds CV files, removes transcripts and direct identifiers, and keeps only anonymised aggregates.">
        {q.items.length === 0 ? <EmptyState compact title="Nothing to review" body={q.policy ? 'No candidate is due for retention review in the reminder window.' : 'Adopt a policy first; review dates are calculated from it.'} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[13px]">
              <caption className="sr-only">Retention review queue</caption>
              <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted"><th className="px-4 py-2">Person</th><th className="px-2 py-2">Review date</th><th className="px-2 py-2">Last contacted</th><th className="px-2 py-2">Open jobs</th><th className="px-2 py-2">Status</th><th className="px-4 py-2"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody className="divide-y divide-line">
                {q.items.map((c) => (
                  <tr key={c.id} className="h-[52px]">
                    <td className="px-4 py-2"><Link href={`/people/${c.id}?tab=privacy`} className="font-semibold hover:underline">{c.full_name}</Link>{c.do_not_contact && <StatusBadge tone="danger" className="ml-2">Do not contact</StatusBadge>}</td>
                    <td className="px-2 py-2 tabular">{fmtDate(c.retention_review_date, tz)}</td>
                    <td className="px-2 py-2 text-secondary">{c.last_contacted_at ? fmtDate(c.last_contacted_at, tz) : 'Never'}</td>
                    <td className="px-2 py-2 tabular">{c.open_opps}</td>
                    <td className="px-2 py-2">{c.purge_scheduled_at ? <StatusBadge tone="danger">Deletion {fmtDate(c.purge_scheduled_at, tz)}</StatusBadge> : <StatusBadge tone="warn">Review due</StatusBadge>}</td>
                    <td className="px-4 py-2 text-right"><QueueActions id={c.id} name={c.full_name} scheduled={!!c.purge_scheduled_at} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-line px-4 py-3 text-[12px] text-muted">If a deleted person had asked not to be contacted, a keyed hash of their email, phone and LinkedIn address is kept so they are not imported again. No readable identifier is kept.</p>
      </Panel>
    </div>
  );
}
