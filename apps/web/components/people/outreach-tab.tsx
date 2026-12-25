'use client';
import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Panel, EmptyState, StatusBadge, Button, ButtonLink, AlertBanner } from '@/components/ui/primitives';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { fmtDateTime, CHANNEL_LABEL } from '@/lib/format';
import { resolveUncertainAction } from '@/app/(app)/actions/people';

type Msg = { id: string; channel: string; transport: string; status: string; subject: string | null; body: string; sentAt: string | null; createdAt: string; toAddress: string | null; jobTitle: string | null };
type Resp = { id: string; outcome: string; responseText: string | null; respondedAt: string; channel: string | null; aiSuggestedOutcome: string | null };
const STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' | 'info' }> = { sent: { label: 'Sent via Gmail', tone: 'ok' }, marked_sent: { label: 'Marked sent', tone: 'info' }, failed: { label: 'Not sent', tone: 'danger' }, uncertain: { label: 'Send result uncertain', tone: 'warn' }, sending: { label: 'Sending', tone: 'neutral' } };
const OUT: Record<string, 'ok' | 'info' | 'neutral' | 'danger' | 'warn'> = { positive: 'ok', neutral: 'info', later: 'info', negative: 'neutral', no_response: 'neutral', do_not_contact: 'danger' };

export function OutreachTab({ candidateId, messages, responses, tz, canSend, canDraft }: { candidateId: string; messages: Msg[]; responses: Resp[]; tz: string; canSend: boolean; canDraft: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const items = [...messages.map((m) => ({ kind: 'm' as const, at: m.sentAt ?? m.createdAt, m })), ...responses.map((r) => ({ kind: 'r' as const, at: r.respondedAt, r }))].sort((a, b) => b.at.localeCompare(a.at));
  const resolve = (id: string, sent: boolean) => start(async () => {
    const r = await resolveUncertainAction(id, sent, candidateId);
    toast(r.ok ? { tone: 'ok', title: sent ? 'Recorded as sent' : 'Recorded as not sent' } : { tone: 'danger', title: 'Not recorded', body: r.error }); router.refresh();
  });
  return (
    <Panel title="Outreach history" subtitle="Messages sent through Gmail, LinkedIn messages marked sent, and recorded replies" actions={canDraft && <ButtonLink size="sm" icon="send" href={`/outreach?candidate=${candidateId}`}>Create message</ButtonLink>}>
      {items.length === 0 ? <EmptyState compact title="No outreach yet" body="Drafts become history once a Gmail send is confirmed or a LinkedIn message is marked sent. Copying a draft never counts as sent." /> : (
        <ol className="divide-y divide-line">
          {items.map((it) => it.kind === 'm' ? (
            <li key={it.m.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Icon name={it.m.transport === 'gmail' ? 'mail' : 'link'} size={16} className="text-muted" />
                <span className="text-[13.5px] font-semibold text-ink">{CHANNEL_LABEL[it.m.channel] ?? it.m.channel}</span>
                <StatusBadge tone={(STATUS[it.m.status] ?? STATUS.sending!).tone}>{(STATUS[it.m.status] ?? STATUS.sending!).label}</StatusBadge>
                <span className="ml-auto text-[12px] text-muted">{fmtDateTime(it.at, tz)}</span>
              </div>
              <p className="mt-0.5 text-[12px] text-muted">{[it.m.jobTitle, it.m.toAddress ? `to ${it.m.toAddress}` : null].filter(Boolean).join(' · ')}</p>
              {it.m.subject && <p className="mt-1 text-[13px] font-semibold text-ink">{it.m.subject}</p>}
              <details className="mt-1"><summary className="cursor-pointer text-[12.5px] font-semibold text-link">Show message</summary><p className="mt-1 whitespace-pre-wrap rounded-md bg-subtle p-2.5 text-[13px] text-ink">{it.m.body}</p></details>
              {it.m.status === 'uncertain' && (
                <div className="mt-2"><AlertBanner tone="warn" title="Gmail may have accepted this message, but Kestrel could not confirm the result." action={canSend && <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row"><Button size="sm" loading={pending} onClick={() => resolve(it.m.id, true)}>It was sent</Button><Button size="sm" loading={pending} onClick={() => resolve(it.m.id, false)}>It was not sent</Button></div>}>Check your Gmail Sent folder before trying again, then record what happened.</AlertBanner></div>
              )}
            </li>
          ) : (
            <li key={it.r.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Icon name="reply" size={16} className="text-muted" />
                <span className="text-[13.5px] font-semibold text-ink">Response recorded</span>
                <StatusBadge tone={OUT[it.r.outcome] ?? 'neutral'}>{it.r.outcome.replace(/_/g, ' ')}</StatusBadge>
                {it.r.aiSuggestedOutcome && it.r.aiSuggestedOutcome !== it.r.outcome && <span className="text-[11.5px] text-muted">AI suggested {it.r.aiSuggestedOutcome}; recruiter chose otherwise</span>}
                <span className="ml-auto text-[12px] text-muted">{fmtDateTime(it.at, tz)}</span>
              </div>
              {it.r.responseText && <p className="mt-1 whitespace-pre-wrap rounded-md bg-subtle p-2.5 text-[13px] text-ink">{it.r.responseText}</p>}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
