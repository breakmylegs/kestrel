'use client';
import { useState, useTransition } from 'react';
import { Panel, EmptyState, Button } from '@/components/ui/primitives';
import { fmtDateTime } from '@/lib/format';
import { loadTimelineAction } from '@/app/(app)/actions/people';

type Item = { id: string; occurredAt: string; type: string; summary: string; channel: string | null; actorKind: string; actorName: string | null };

export function ActivityTab({ candidateId, initial, tz }: { candidateId: string; initial: Item[]; tz: string }) {
  const [items, setItems] = useState(initial);
  const [more, setMore] = useState(initial.length >= 50);
  const [pending, start] = useTransition();
  return (
    <Panel title="Activity" subtitle="Append-only record of everything that happened with this person">
      {items.length === 0 ? <EmptyState compact title="No activity" body="Every change, message, call and review is recorded here." /> : (
        <ol className="relative px-4 py-3">
          {items.map((a) => (
            <li key={a.id} className="relative flex gap-3 pb-3 pl-5 before:absolute before:left-[5px] before:top-2 before:h-full before:w-px before:bg-line last:before:hidden">
              <span aria-hidden className="absolute left-0 top-1.5 size-[11px] rounded-full border-2 border-surface bg-action" />
              <div className="min-w-0">
                <p className="text-[13.5px] text-ink">{a.summary}</p>
                <p className="text-[12px] text-muted"><time dateTime={a.occurredAt}>{fmtDateTime(a.occurredAt, tz)}</time> · {a.actorName ?? (a.actorKind === 'system' ? 'System' : a.actorKind === 'webhook' ? 'Krisp' : a.actorKind === 'mcp' ? 'ChatGPT connector' : 'Former user')}{a.channel ? ` · ${a.channel.replace(/_/g, ' ')}` : ''}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {more && (
        <div className="border-t border-line p-3 text-center">
          <Button size="sm" loading={pending} onClick={() => start(async () => {
            const r = await loadTimelineAction(candidateId, items[items.length - 1]!.occurredAt);
            if (r.ok) { setItems((x) => [...x, ...(r.data as Item[])]); setMore((r.data as Item[]).length >= 50); }
          })}>Load older activity</Button>
        </div>
      )}
    </Panel>
  );
}
