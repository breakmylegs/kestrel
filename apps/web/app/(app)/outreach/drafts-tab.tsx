'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Panel, StatusBadge, EmptyState, ButtonLink, IconButton, cx } from '@/components/ui/primitives';
import { Select } from '@/components/ui/fields';
import { ConfirmDialog } from '@/components/ui/overlays';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { fmtDate, CHANNEL_LABEL } from '@/lib/format';
import { discardDraft } from '@/app/(app)/actions/outreach';

type Draft = { id: string; channel: string; subject: string | null; body: string; status: string; generatedBy: string; createdAt: string; updatedAt: string; candidateId: string; candidateJobId: string | null; candidateName: string; jobTitle: string | null };
const GROUPS = { open: ['draft', 'approved', 'copied'], sent: ['sent'], discarded: ['discarded'] } as const;
const STATUS: Record<string, { label: string; tone: 'brand' | 'info' | 'ok' | 'neutral' }> = { draft: { label: 'Draft', tone: 'brand' }, approved: { label: 'Approved', tone: 'brand' }, copied: { label: 'Copied, not marked sent', tone: 'info' }, sent: { label: 'Sent', tone: 'ok' }, discarded: { label: 'Discarded', tone: 'neutral' } };

export function DraftsTab({ drafts, tz, canDraft }: { drafts: Draft[]; tz: string; canDraft: boolean }) {
  const [group, setGroup] = useState<keyof typeof GROUPS>('open');
  const [, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const list = drafts.filter((d) => (GROUPS[group] as readonly string[]).includes(d.status));
  return (
    <Panel title="Drafts" subtitle="Messages you have started. Copied LinkedIn drafts stay open until you mark them sent."
      actions={<div className="w-44"><label htmlFor="dg" className="sr-only">Show</label><Select id="dg" value={group} onChange={(e) => setGroup(e.target.value as 'open')}><option value="open">Open ({drafts.filter((d) => (GROUPS.open as readonly string[]).includes(d.status)).length})</option><option value="sent">Sent</option><option value="discarded">Discarded</option></Select></div>}>
      {list.length === 0 ? <EmptyState compact title={group === 'open' ? 'No open drafts' : `No ${group} drafts`} body="Drafts are created from the composer, from a template or with the draft assistant." action={canDraft && <ButtonLink href="/outreach" size="sm" variant="primary" icon="plus">New message</ButtonLink>} /> : (
        <ul className="divide-y divide-line">
          {list.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-4 py-3">
              <Icon name={d.channel.startsWith('linkedin') ? 'link' : 'mail'} className="text-muted" />
              <Link href={`/outreach?draft=${d.id}`} className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-semibold text-ink">{d.candidateName}{d.jobTitle ? <span className="font-normal text-muted"> · {d.jobTitle}</span> : null}</span>
                <span className="block truncate text-[12.5px] text-muted">{CHANNEL_LABEL[d.channel] ?? d.channel} · {d.subject ? `${d.subject} · ` : ''}{d.body.slice(0, 120)}</span>
              </Link>
              <span className="hidden text-[12px] text-muted sm:block">{fmtDate(d.updatedAt, tz, { day: 'numeric', month: 'short' })}</span>
              {d.generatedBy === 'ai' && <StatusBadge tone="ai" dot={false}>AI-assisted</StatusBadge>}
              <StatusBadge tone={STATUS[d.status]?.tone ?? 'neutral'}>{STATUS[d.status]?.label ?? d.status}</StatusBadge>
              {canDraft && d.status !== 'sent' && d.status !== 'discarded' && (
                <ConfirmDialog title="Discard this draft?" body="The draft is kept in the record as discarded and can no longer be edited or sent." confirmLabel="Discard" destructive
                  onConfirm={() => new Promise<void>((res) => start(async () => { const r = await discardDraft(d.id); if (!r.ok) toast({ tone: 'danger', title: 'Not discarded', body: r.error }); router.refresh(); res(); }))}
                  trigger={<span><IconButton icon="trash" label={`Discard draft to ${d.candidateName}`} size="sm" className={cx('text-muted')} /></span>} />
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
