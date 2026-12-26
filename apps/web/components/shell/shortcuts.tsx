'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/ui/overlays';
import { Switch } from '@/components/ui/fields';

// Keyboard-first working. Two-key "go to" sequences (G then a letter), "/" for search, "?" for this cheat sheet,
// N then P or J to create. Letters are ignored while typing, and the whole layer can be switched off (WCAG 2.1.4).
export const GO: Record<string, { href: string; label: string }> = {
  t: { href: '/today', label: 'Today' }, j: { href: '/jobs', label: 'Jobs' }, p: { href: '/people', label: 'People' },
  o: { href: '/outreach', label: 'Outreach' }, c: { href: '/calls', label: 'Calls' }, r: { href: '/reports', label: 'Reports' },
  s: { href: '/settings', label: 'Settings' }, h: { href: '/help', label: 'Help' },
};
export const NEW: Record<string, { href: string; label: string }> = {
  p: { href: '/people/new', label: 'New person' }, j: { href: '/jobs/new', label: 'New job' }, i: { href: '/people/import', label: 'Import people from CSV' },
  m: { href: '/outreach', label: 'New message' },
};

export const shortcutsEnabled = () => { try { return localStorage.getItem('k-shortcuts') !== 'off'; } catch { return true; } };
export const openShortcuts = () => window.dispatchEvent(new Event('kestrel:shortcuts'));
export const openSearch = () => window.dispatchEvent(new Event('kestrel:search'));

function typing(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || !!el.closest('[role="dialog"] input, [role="combobox"]');
}

function Kbd({ k }: { k: string }) {
  return <kbd className="inline-grid min-w-6 place-items-center rounded-md border border-line-strong bg-subtle px-1.5 py-0.5 font-sans text-[11.5px] font-semibold text-ink">{k}</kbd>;
}

export function KeyboardShortcuts() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    setEnabled(shortcutsEnabled());
    let pending: 'g' | 'n' | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || !shortcutsEnabled()) return;
      const k = e.key.toLowerCase();
      if (pending) {
        const map = pending === 'g' ? GO : NEW;
        pending = null; clearTimeout(timer);
        if (map[k]) { e.preventDefault(); router.push(map[k]!.href); }
        return;
      }
      if (k === 'g' || k === 'n') { pending = k; timer = setTimeout(() => { pending = null; }, 1200); return; }
      if (e.key === '/') { e.preventDefault(); openSearch(); return; }
      if (e.key === '?') { e.preventDefault(); setOpen(true); }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('kestrel:shortcuts', onOpen);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('kestrel:shortcuts', onOpen); clearTimeout(timer); };
  }, [router]);

  const toggle = (v: boolean) => { setEnabled(v); try { localStorage.setItem('k-shortcuts', v ? 'on' : 'off'); } catch { /* private mode */ } };
  const row = (keys: string[], label: string) => (
    <li key={label} className="flex items-center justify-between gap-3 py-1.5 text-[13px]"><span className="text-secondary">{label}</span><span className="flex items-center gap-1">{keys.map((k, i) => <Kbd key={i} k={k} />)}</span></li>
  );
  return (
    <Modal open={open} onOpenChange={setOpen} title="Keyboard shortcuts" description="Letters are ignored while you type in a field." wide>
      <div className="grid gap-6 sm:grid-cols-2">
        <section>
          <h3 className="mb-1 text-[12px] font-bold uppercase tracking-wide text-muted">Anywhere</h3>
          <ul className="divide-y divide-line">
            {row(['Ctrl', 'K'], 'Search and commands')}
            {row(['/'], 'Search')}
            {row(['?'], 'Show this list')}
            {row(['Esc'], 'Close a dialog or panel')}
          </ul>
          <h3 className="mb-1 mt-4 text-[12px] font-bold uppercase tracking-wide text-muted">Create</h3>
          <ul className="divide-y divide-line">{Object.entries(NEW).map(([k, v]) => row(['N', k.toUpperCase()], v.label))}</ul>
        </section>
        <section>
          <h3 className="mb-1 text-[12px] font-bold uppercase tracking-wide text-muted">Go to</h3>
          <ul className="divide-y divide-line">{Object.entries(GO).map(([k, v]) => row(['G', k.toUpperCase()], v.label))}</ul>
          <h3 className="mb-1 mt-4 text-[12px] font-bold uppercase tracking-wide text-muted">Pipeline board</h3>
          <ul className="divide-y divide-line">
            {row(['Space'], 'Pick up or drop a card')}
            {row(['←', '→'], 'Move a picked-up card between stages')}
          </ul>
        </section>
      </div>
      <div className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-line bg-subtle px-3 py-2.5">
        <span className="text-[13px] text-secondary">Single-key shortcuts (turn off if you use speech input)</span>
        <Switch checked={enabled} onChange={toggle} label="Single-key shortcuts" />
      </div>
    </Modal>
  );
}
