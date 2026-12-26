'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as D from '@radix-ui/react-dialog';
import { Icon } from '@/components/ui/icon';
import { cx } from '@/components/ui/primitives';
import { GO, NEW, openShortcuts } from './shortcuts';
import { applyTheme, applyDensity } from '@/lib/client/prefs';

type Item = { label: string; sub: string; kind: string; href?: string; run?: () => void };
const THEME_NAMES: [string, string][] = [['fightmilk', 'Fight Milk'], ['light', 'Light'], ['dark', 'Dark'], ['celtic', 'Celtic FC'], ['system', 'Match system']];
const COMMANDS: (Item & { keywords: string })[] = [
  ...Object.entries(GO).map(([k, v]) => ({ label: `Go to ${v.label}`, sub: `G then ${k.toUpperCase()}`, kind: 'Go to', href: v.href, keywords: `go open navigate ${v.label}` })),
  ...Object.entries(NEW).map(([k, v]) => ({ label: v.label, sub: `N then ${k.toUpperCase()}`, kind: 'Create', href: v.href, keywords: `new create add ${v.label}` })),
  ...THEME_NAMES.map(([t, n]) => ({ label: `Theme: ${n}`, sub: 'Change how Kestrel looks', kind: 'Theme', run: () => applyTheme(t), keywords: `theme colour color appearance ${n} dark light` })),
  { label: 'Density: comfortable', sub: 'More space between rows', kind: 'Display', run: () => applyDensity('comfortable'), keywords: 'density spacing comfortable roomy' },
  { label: 'Density: compact', sub: 'More rows on screen', kind: 'Display', run: () => applyDensity('compact'), keywords: 'density spacing compact dense rows' },
  { label: 'Keyboard shortcuts', sub: 'Press ? anywhere', kind: 'Help', run: () => openShortcuts(), keywords: 'keyboard shortcuts keys hotkeys help' },
];
function matchCommands(q: string) {
  const t = q.trim().toLowerCase();
  if (!t) return COMMANDS.filter((c) => c.kind === 'Create' || c.kind === 'Help');
  return COMMANDS.filter((c) => `${c.label} ${c.keywords}`.toLowerCase().includes(t)).slice(0, 8);
}

type Result = { candidates: { id: string; full_name: string; current_title: string | null; current_employer: string | null }[]; jobs: { id: string; title: string; company: string | null; state: string }[]; calls: { id: string; title: string | null }[]; recent?: { recordType: string; recordId: string; label: string }[] };

/** Global search (Ctrl/Cmd K): people, jobs, calls and recently viewed records. */
export function GlobalSearch({ compact }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [idx, setIdx] = useState(0);
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); } };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('kestrel:search', onOpen);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('kestrel:search', onOpen); };
  }, []);

  useEffect(() => {
    if (!open) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setLoading(true);
      try { const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { credentials: 'same-origin' }); if (r.ok) setRes(await r.json()); } finally { setLoading(false); }
    }, q ? 180 : 0);
  }, [q, open]);

  const items: Item[] = [
    ...(q.trim().length >= 1 ? matchCommands(q) : []),
    ...(res?.candidates ?? []).map((c) => ({ href: `/people/${c.id}`, label: c.full_name, sub: [c.current_title, c.current_employer].filter(Boolean).join(' at '), kind: 'Person' })),
    ...(res?.jobs ?? []).map((j) => ({ href: `/jobs/${j.id}`, label: j.title, sub: j.company ?? '', kind: 'Job' })),
    ...(res?.calls ?? []).map((c) => ({ href: `/calls?meeting=${c.id}`, label: c.title ?? 'Untitled call', sub: '', kind: 'Call' })),
    ...(!q ? matchCommands('') : []),
    ...(!q ? (res?.recent ?? []).map((r) => ({ href: r.recordType === 'candidate' ? `/people/${r.recordId}` : r.recordType === 'job' ? `/jobs/${r.recordId}` : `/calls?meeting=${r.recordId}`, label: r.label, sub: 'Recently viewed', kind: r.recordType === 'candidate' ? 'Person' : r.recordType === 'job' ? 'Job' : 'Call' })) : []),
  ];
  const go = (it: Item) => { setOpen(false); setQ(''); if (it.run) it.run(); else if (it.href) router.push(it.href); };

  return (
    <D.Root open={open} onOpenChange={setOpen}>
      <D.Trigger asChild>
        {compact ? (
          <button className="grid size-9 place-items-center rounded-lg border border-line text-secondary" aria-label="Search"><Icon name="search" size={18} /></button>
        ) : (
          <button className="flex h-10 w-full max-w-[460px] items-center gap-2.5 rounded-[10px] border border-line bg-subtle px-3 text-left text-[13.5px] text-faint hover:border-line-strong">
            <Icon name="search" size={16} /><span className="flex-1">Search people, jobs, calls or CV text</span>
            <kbd className="rounded border border-line bg-surface px-1.5 font-sans text-[11px] text-muted">Ctrl K</kbd>
          </button>
        )}
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[rgb(11_16_32/0.45)]" />
        <D.Content className="fixed left-1/2 top-[10vh] z-50 w-[calc(100vw-24px)] max-w-xl -translate-x-1/2 overflow-hidden rounded-2xl border border-line bg-surface shadow-lg" aria-describedby={undefined}>
          <D.Title className="sr-only">Search</D.Title>
          <div className="flex items-center gap-2.5 border-b border-line px-4">
            <Icon name="search" size={18} className="text-faint" />
            <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }} placeholder="Search, or type a command such as new, theme or go to"
              aria-label="Search" role="combobox" aria-expanded="true" aria-controls="k-search-list" aria-activedescendant={items[idx] ? `k-s-${idx}` : undefined}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
                if (e.key === 'Enter' && items[idx]) go(items[idx]!);
              }}
              className="h-14 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
            {loading && <span className="size-4 animate-spin rounded-full border-2 border-action border-r-transparent" aria-label="Searching" />}
          </div>
          <ul id="k-search-list" role="listbox" className="max-h-[60vh] overflow-y-auto p-2">
            {items.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-muted">{q.length < 2 ? 'Type at least two characters. Recently viewed records appear here.' : 'Nothing matches. Try a name, company, job title or a skill from a CV.'}</li>}
            {items.map((it, i) => (
              <li key={(it.href ?? it.label) + i} id={`k-s-${i}`} role="option" aria-selected={i === idx}>
                <button onMouseEnter={() => setIdx(i)} onClick={() => go(it)} className={cx('flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left', i === idx && 'bg-selected')}>
                  <span className="w-14 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-faint">{it.kind}</span>
                  <span className="min-w-0"><span className="block truncate text-[13.5px] font-semibold text-ink">{it.label}</span>{it.sub && <span className="block truncate text-[12px] text-muted">{it.sub}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
