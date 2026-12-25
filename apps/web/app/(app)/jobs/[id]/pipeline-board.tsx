'use client';
import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, closestCorners, type DragEndEvent, type Announcements } from '@dnd-kit/core';
import { Icon } from '@/components/ui/icon';
import { Button, StatusBadge, Tag, Avatar, EmptyState, ButtonLink, cx } from '@/components/ui/primitives';
import { Input, Select, Textarea } from '@/components/ui/fields';
import { Menu, Modal, Drawer } from '@/components/ui/overlays';
import { useToast } from '@/components/ui/toast';
import { contact, ago, CONTACT } from '@/lib/format';
import { moveStageAction } from '@/app/(app)/actions/jobs';

type Stage = { id: string; key: string; name: string; kind: string };
export type Card = {
  id: string; candidateId: string; stageId: string; name: string; title: string | null; employer: string | null; tags: string[]; contactStatus: string; priority: string;
  nextAction: string | null; nextActionDue: string | null; lastActivityAt: string; stageEnteredAt: string; coverage: number | null; review: string; version: number; ownerName: string | null;
};

export function PipelineBoard({ jobId, stages, cards: initial, canMove, users }: { jobId: string; stages: Stage[]; cards: Card[]; canMove: boolean; users: { id: string; name: string }[] }) {
  const [cards, setCards] = useState(initial);
  const [view, setView] = useState<'board' | 'table'>('board');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState('');
  const [status, setStatus] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<{ card: Card; stage: Stage } | null>(null);
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState<Card | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const stageById = useMemo(() => new Map(stages.map((s) => [s.id, s])), [stages]);
  const ownerName = users.find((u) => u.id === owner)?.name;

  const visible = cards.filter((c) =>
    (!q || `${c.name} ${c.employer ?? ''} ${c.title ?? ''} ${c.tags.join(' ')}`.toLowerCase().includes(q.toLowerCase())) &&
    (!owner || c.ownerName === ownerName) && (!status || c.contactStatus === status));

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));

  function requestMove(card: Card, stage: Stage) {
    if (card.stageId === stage.id) return;
    if (stage.kind === 'rejected' || stage.kind === 'withdrawn') { setReason(''); setReasonFor({ card, stage }); return; }
    doMove(card, stage);
  }

  function doMove(card: Card, stage: Stage, why?: string) {
    const before = cards;
    setCards((cs) => cs.map((c) => (c.id === card.id ? { ...c, stageId: stage.id, stageEnteredAt: new Date().toISOString() } : c)));
    start(async () => {
      const r = await moveStageAction(jobId, card.id, stage.id, card.version, why);
      if (!r.ok) {
        setCards(before);
        toast({ tone: 'danger', title: `${card.name} was not moved`, body: r.error });
        router.refresh();
        return;
      }
      const v = (r.data as { version: number }).version;
      setCards((cs) => cs.map((c) => (c.id === card.id ? { ...c, version: v } : c)));
      toast({ tone: 'ok', title: `${card.name} moved to ${stage.name}` });
      router.refresh();
    });
  }

  function onDragEnd(e: DragEndEvent) {
    setDragId(null);
    if (!e.over) return;
    const card = cards.find((c) => c.id === e.active.id);
    const stage = stageById.get(String(e.over.id));
    if (card && stage) requestMove(card, stage);
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${cards.find((c) => c.id === active.id)?.name ?? 'card'}. Use arrow keys to move between stages, space to drop, escape to cancel.`,
    onDragOver: ({ active, over }) => over ? `${cards.find((c) => c.id === active.id)?.name} is over ${stageById.get(String(over.id))?.name}.` : 'Not over a stage.',
    onDragEnd: ({ active, over }) => over ? `${cards.find((c) => c.id === active.id)?.name} dropped on ${stageById.get(String(over.id))?.name}.` : 'Dropped outside a stage. Nothing changed.',
    onDragCancel: ({ active }) => `Move of ${cards.find((c) => c.id === active.id)?.name} cancelled. Nothing changed.`,
  };

  const dragged = cards.find((c) => c.id === dragId);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-[12px] font-semibold text-secondary sm:max-w-xs">Search this pipeline
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, company, title or tag" />
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-semibold text-secondary">Owner
          <Select value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Anyone</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-semibold text-secondary">Contact status
          <Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option>{Object.entries(CONTACT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
        </label>
        <div className="ml-auto flex rounded-lg border border-line bg-subtle p-0.5" role="group" aria-label="Pipeline view">
          {(['board', 'table'] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cx('flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-semibold', view === v ? 'bg-surface text-ink shadow-xs' : 'text-muted')}>
              <Icon name={v === 'board' ? 'kanban' : 'table'} size={16} />{v === 'board' ? 'Board' : 'Table'}
            </button>
          ))}
        </div>
      </div>

      {cards.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface"><EmptyState illustration="empty-candidates" title="This pipeline is empty" body="Add people to this job from their profile, the People list or a CSV import. Each person becomes a card here." action={<ButtonLink href={`/people/new?jobId=${jobId}`} variant="primary" icon="user-plus">Add person</ButtonLink>} /></div>
      ) : view === 'board' ? (
        <DndContext id="kestrel-pipeline" sensors={sensors} collisionDetection={closestCorners} onDragStart={(e) => setDragId(String(e.active.id))} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}
          accessibility={{ announcements, screenReaderInstructions: { draggable: 'To move a candidate, press space or enter, use the arrow keys to choose a stage, then press space again. You can also use the Move to menu on each card.' } }}>
          <div className="-mx-3 overflow-x-auto px-3 pb-2 md:-mx-6 md:px-6" tabIndex={0} aria-label="Pipeline stages, scroll horizontally">
            <div className="flex gap-3" style={{ minWidth: `${stages.length * 264}px` }}>
              {stages.map((s) => (
                <Column key={s.id} stage={s} cards={visible.filter((c) => c.stageId === s.id)} total={cards.filter((c) => c.stageId === s.id).length}>
                  {visible.filter((c) => c.stageId === s.id).map((c) => (
                    <DraggableCard key={c.id} card={c} disabled={!canMove || pending} onOpen={() => setOpen(c)}
                      menu={canMove ? <Menu trigger={<button className="grid size-7 place-items-center rounded-md text-muted hover:bg-subtle hover:text-ink" aria-label={`Move ${c.name} to another stage`}><Icon name="more" size={16} /></button>}
                        items={stages.filter((x) => x.id !== c.stageId).map((x) => ({ label: `Move to ${x.name}`, destructive: x.kind === 'rejected', onSelect: () => requestMove(c, x) }))} /> : null} />
                  ))}
                </Column>
              ))}
            </div>
          </div>
          <DragOverlay dropAnimation={null}>{dragged ? <CardBody card={dragged} lifted /> : null}</DragOverlay>
        </DndContext>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full min-w-[820px] text-[13px]">
            <caption className="sr-only">Pipeline as a table</caption>
            <thead className="sticky top-0 bg-surface"><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted">
              <th className="px-4 py-2.5">Person</th><th className="px-3 py-2.5">Stage</th><th className="px-3 py-2.5">Contact status</th><th className="px-3 py-2.5 text-right">Evidence coverage</th><th className="px-3 py-2.5">Next action</th><th className="px-3 py-2.5">In stage since</th><th className="px-3 py-2.5"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {visible.map((c) => (
                <tr key={c.id} className="h-[52px] hover:bg-subtle">
                  <td className="px-4 py-2"><button type="button" onClick={() => setOpen(c)} className="text-left font-semibold text-ink hover:underline">{c.name}</button><div className="text-[12px] text-muted">{[c.title, c.employer].filter(Boolean).join(' at ')}</div></td>
                  <td className="px-3 py-2">{canMove ? (
                    <Select aria-label={`Stage for ${c.name}`} value={c.stageId} disabled={pending} onChange={(e) => { const s = stageById.get(e.target.value); if (s) requestMove(c, s); }} className="h-8 w-44 text-[13px]">
                      {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </Select>) : stageById.get(c.stageId)?.name}</td>
                  <td className="px-3 py-2"><StatusBadge tone={contact(c.contactStatus).tone}>{contact(c.contactStatus).label}</StatusBadge></td>
                  <td className="px-3 py-2 text-right tabular">{c.coverage === null ? <span className="text-faint">Not assessed</span> : `${c.coverage}%`}</td>
                  <td className="px-3 py-2 text-secondary">{c.nextAction ?? <span className="text-faint">None</span>}</td>
                  <td className="px-3 py-2 text-secondary">{ago(c.stageEnteredAt)}</td>
                  <td className="px-3 py-2 text-right"><Link href={`/people/${c.candidateId}`} className="text-[12.5px] font-semibold text-link">Profile</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
          {visible.length === 0 && <p className="px-4 py-6 text-center text-[13px] text-muted">No one matches these filters.</p>}
        </div>
      )}

      <Modal open={!!reasonFor} onOpenChange={(o) => !o && setReasonFor(null)} title={reasonFor ? `Move ${reasonFor.card.name} to ${reasonFor.stage.name}` : ''}
        description="Record the reason. It is kept with the outcome for reporting and audit."
        footer={<>
          <Button variant="secondary" onClick={() => setReasonFor(null)}>Cancel</Button>
          <Button variant={reasonFor?.stage.kind === 'rejected' ? 'destructive' : 'primary'} disabled={!reason.trim()} loading={pending} onClick={() => { if (reasonFor) { doMove(reasonFor.card, reasonFor.stage, reason.trim()); setReasonFor(null); } }}>Move to {reasonFor?.stage.name}</Button>
        </>}>
        <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-secondary">Reason
          <Textarea autoFocus rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={reasonFor?.stage.kind === 'withdrawn' ? 'For example: accepted another offer' : 'For example: role requires on-site work three days a week'} />
        </label>
        <p className="mt-2 text-[12px] text-muted">This is a human decision. AI assessments never move or reject candidates.</p>
      </Modal>

      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.name ?? ''} description={open ? [open.title, open.employer].filter(Boolean).join(' at ') : undefined}
        footer={open && <><ButtonLink href={`/outreach?candidate=${open.candidateId}&opp=${open.id}`} icon="send">Create message</ButtonLink><ButtonLink href={`/people/${open.candidateId}?opp=${open.id}`} variant="primary" icon="arrow-right">Open full profile</ButtonLink></>}>
        {open && (
          <dl className="grid grid-cols-[130px_1fr] gap-x-4 gap-y-3 text-[13px]">
            <dt className="text-muted">Stage</dt><dd>{stageById.get(open.stageId)?.name} <span className="text-muted">since {ago(open.stageEnteredAt)}</span></dd>
            <dt className="text-muted">Contact status</dt><dd><StatusBadge tone={contact(open.contactStatus).tone}>{contact(open.contactStatus).label}</StatusBadge></dd>
            <dt className="text-muted">Evidence coverage</dt><dd>{open.coverage === null ? 'Not assessed yet' : <><span className="font-bold">{open.coverage}%</span> <span className="text-muted">of weighted criteria have supporting evidence (AI-assisted, review status: {open.review.replace('_', ' ')})</span></>}</dd>
            <dt className="text-muted">Next action</dt><dd>{open.nextAction ?? 'None set'}</dd>
            <dt className="text-muted">Priority</dt><dd className="capitalize">{open.priority}</dd>
            <dt className="text-muted">Owner</dt><dd>{open.ownerName ?? 'Unassigned'}</dd>
            <dt className="text-muted">Last activity</dt><dd>{ago(open.lastActivityAt)}</dd>
            {open.tags.length > 0 && <><dt className="text-muted">Tags</dt><dd className="flex flex-wrap gap-1">{open.tags.map((t) => <Tag key={t}>{t}</Tag>)}</dd></>}
          </dl>
        )}
      </Drawer>
    </div>
  );
}

function Column({ stage, cards, total, children }: { stage: Stage; cards: Card[]; total: number; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const terminal = stage.kind !== 'open';
  return (
    <section ref={setNodeRef} aria-label={`${stage.name}, ${total} ${total === 1 ? 'person' : 'people'}`}
      className={cx('flex w-[252px] shrink-0 flex-col rounded-xl border bg-subtle transition-colors duration-[120ms]', isOver ? 'border-action bg-selected' : 'border-line')}>
      <header className="sticky top-0 flex items-center justify-between gap-2 rounded-t-xl border-b border-line bg-subtle px-3 py-2.5">
        <h3 className={cx('truncate text-[13px] font-bold', terminal ? 'text-secondary' : 'text-ink')}>{stage.name}</h3>
        <span className="rounded-full bg-surface px-2 text-[11.5px] font-bold text-secondary tabular">{cards.length === total ? total : `${cards.length}/${total}`}</span>
      </header>
      <div className="flex min-h-24 flex-col gap-2 p-2">{children}{cards.length === 0 && <p className="px-2 py-4 text-center text-[12px] text-faint">Drop here</p>}</div>
    </section>
  );
}

function DraggableCard({ card, disabled, onOpen, menu }: { card: Card; disabled: boolean; onOpen: () => void; menu: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.id, disabled });
  return (
    <div ref={setNodeRef} className={cx('relative', isDragging && 'opacity-40')}>
      <CardBody card={card} onOpen={onOpen} menu={menu} handle={!disabled ? <button type="button" {...attributes} {...listeners} aria-label={`Drag ${card.name}`} className="grid size-7 cursor-grab touch-none place-items-center rounded-md text-faint hover:bg-subtle hover:text-ink active:cursor-grabbing"><Icon name="drag" size={16} /></button> : null} />
    </div>
  );
}

function CardBody({ card, onOpen, menu, handle, lifted }: { card: Card; onOpen?: () => void; menu?: React.ReactNode; handle?: React.ReactNode; lifted?: boolean }) {
  const st = contact(card.contactStatus);
  return (
    <article className={cx('rounded-[10px] border border-line bg-surface p-2.5', lifted ? 'shadow-lg' : 'shadow-xs')}>
      <div className="flex items-start gap-2">
        <Avatar name={card.name} size={28} />
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onOpen} className="block max-w-full truncate text-left text-[13px] font-bold text-ink hover:underline">{card.name}</button>
          <p className="truncate text-[11.5px] text-muted">{[card.title, card.employer].filter(Boolean).join(' · ') || 'No current role recorded'}</p>
        </div>
        {card.priority === 'high' && <span className="mt-0.5 rounded bg-warn-bg px-1 text-[10.5px] font-bold text-warn">High</span>}
        <div className="flex">{handle}{menu}</div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
        {card.coverage !== null && <span className="rounded-full bg-ai-bg px-2 py-0.5 text-[11px] font-semibold text-ai" title="Evidence coverage from the latest AI-assisted CV assessment. Review the evidence before relying on it.">{card.coverage}% evidence coverage</span>}
      </div>
      {card.tags.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{card.tags.slice(0, 3).map((t) => <Tag key={t}>{t}</Tag>)}</div>}
      <p className={cx('mt-1.5 truncate text-[11.5px]', card.nextAction ? 'text-secondary' : 'text-faint')}><span className="font-semibold">Next:</span> {card.nextAction ?? 'no next action set'}</p>
    </article>
  );
}
