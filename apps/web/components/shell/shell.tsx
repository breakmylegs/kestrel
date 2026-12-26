'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui/icon';
import { Avatar, cx } from '@/components/ui/primitives';
import { Menu, Tip } from '@/components/ui/overlays';
import * as M from '@radix-ui/react-dropdown-menu';
import { savePreferences } from '@/app/(app)/actions/settings';
import { GlobalSearch } from './search';
import { KeyboardShortcuts } from './shortcuts';
import { applyTheme, applyDensity, currentDensity, type Density } from '@/lib/client/prefs';

type Counts = { tasks: number; drafts: number; calls: number; reviews: number };
const NAV: { href: string; label: string; icon: IconName; count?: keyof Counts }[] = [
  { href: '/today', label: 'Today', icon: 'today', count: 'tasks' },
  { href: '/jobs', label: 'Jobs', icon: 'jobs' },
  { href: '/people', label: 'People', icon: 'people' },
  { href: '/outreach', label: 'Outreach', icon: 'outreach', count: 'drafts' },
  { href: '/calls', label: 'Calls', icon: 'calls', count: 'calls' },
  { href: '/reports', label: 'Reports', icon: 'reports' },
  { href: '/settings', label: 'Settings', icon: 'settings' },
];

const PermCtx = createContext<string[]>([]);
/** Client-side permission hints hide controls the user cannot use. The server enforces every permission regardless. */
export const usePerms = () => { const p = useContext(PermCtx); return (perm: string) => p.includes(perm); };

export function Shell({ children, appName, tagline, workspace, user, counts, perms }: {
  children: ReactNode; appName: string; tagline: string; workspace: string; user: { name: string; role: string; theme: string }; counts: Counts; perms: string[];
}) {
  const path = usePathname();
  const [more, setMore] = useState(false);
  const active = (href: string) => path === href || path.startsWith(href + '/');
  useEffect(() => setMore(false), [path]);

  return (
    <PermCtx.Provider value={perms}>
      <KeyboardShortcuts />
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-md">Skip to content</a>
      <div className="min-h-dvh md:grid md:grid-cols-[72px_1fr] lg:grid-cols-[240px_1fr]">
        {/* Rail: icons on tablet, labelled on desktop, hidden on phone. */}
        <aside className="sticky top-0 hidden h-dvh flex-col bg-rail text-rail-text md:flex" aria-label="Workspace navigation">
          <Link href="/today" className="flex h-16 items-center gap-2.5 px-4 lg:px-5">
            <img src="/brand/logo-mark.svg" alt="" className="size-8" />
            <span className="hidden min-w-0 lg:block">
              <span className="block text-[15px] font-bold leading-tight text-white">{appName}</span>
              <span className="block truncate text-[11px] text-rail-text/70">{tagline}</span>
            </span>
            <span className="sr-only lg:hidden">{appName}</span>
          </Link>
          <div className="mx-3 mb-4 hidden items-center gap-2.5 rounded-xl border border-white/10 bg-rail-raised px-3 py-2 lg:flex">
            <span className="grid size-7 place-items-center rounded-md bg-action text-[11px] font-bold text-white">{workspace.slice(0, 2).toUpperCase()}</span>
            <span className="min-w-0"><span className="block truncate text-[13px] font-semibold text-white">{workspace}</span><span className="block text-[11px] text-rail-text/70">Workspace</span></span>
          </div>
          <nav className="flex-1 px-3">
            <ul className="flex flex-col gap-1">
              {NAV.map((n) => {
                const c = n.count ? counts[n.count] : 0;
                const link = (
                  <Link href={n.href} aria-current={active(n.href) ? 'page' : undefined}
                    className={cx('relative flex h-11 items-center gap-3 rounded-[10px] px-3 text-[14px] font-medium transition-colors duration-[120ms] md:justify-center lg:justify-start',
                      active(n.href) ? 'bg-rail-raised text-white before:absolute before:-left-3 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r before:bg-brand-400' : 'hover:bg-white/5 hover:text-white')}>
                    <Icon name={n.icon} size={20} />
                    <span className="hidden lg:inline">{n.label}</span>
                    {c > 0 && <span className={cx('ml-auto rounded-full px-1.5 text-[11px] font-bold tabular md:absolute md:right-1 md:top-1 md:ml-0 lg:static lg:ml-auto', active(n.href) ? 'bg-action text-white' : 'bg-white/10 text-rail-text')}>{c}<span className="sr-only"> waiting</span></span>}
                  </Link>
                );
                return <li key={n.href}><span className="lg:hidden"><Tip label={n.label}>{link}</Tip></span><span className="hidden lg:block">{link}</span></li>;
              })}
            </ul>
          </nav>
          {counts.reviews > 0 && (
            <div className="mx-3 mb-3 hidden rounded-xl border border-white/10 bg-rail-raised p-3 lg:block">
              <p className="flex items-center gap-1.5 text-[13px] font-bold text-white"><Icon name="sparkles" size={16} />Human review needed</p>
              <p className="mt-1 text-[12px] leading-snug text-rail-text/80">{counts.reviews} AI {counts.reviews === 1 ? 'assessment is' : 'assessments are'} waiting for your evidence review.</p>
              <Link href="/today#reviews" className="mt-2 inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[12px] font-semibold text-rail">Review now</Link>
            </div>
          )}
          <UserMenu user={user} compact />
        </aside>

        <div className="flex min-w-0 flex-col">
          <TopBar appName={appName} user={user} />
          <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1600px] flex-1 px-3 pb-24 pt-4 sm:px-4 md:px-6 md:pb-10 md:pt-6 focus:outline-none">{children}</main>
        </div>
      </div>

      {/* Phone bottom navigation: five destinations, "More" for the rest. */}
      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur md:hidden k-safe-bottom">
        <ul className="grid h-16 grid-cols-5">
          {NAV.slice(0, 4).map((n) => (
            <li key={n.href}>
              <Link href={n.href} aria-current={active(n.href) ? 'page' : undefined} className={cx('flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold', active(n.href) ? 'text-action' : 'text-muted')}>
                <span className="relative"><Icon name={n.icon} size={24} />{n.count && counts[n.count] > 0 && <span className="absolute -right-2 -top-1 rounded-full bg-action px-1 text-[10px] text-white">{counts[n.count]}</span>}</span>{n.label}
              </Link>
            </li>
          ))}
          <li>
            <button onClick={() => setMore((m) => !m)} aria-expanded={more} className={cx('flex h-full w-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold', more || ['/calls', '/reports', '/settings'].some(active) ? 'text-action' : 'text-muted')}>
              <Icon name="menu" size={24} />More
            </button>
          </li>
        </ul>
        {more && (
          <ul className="grid grid-cols-3 gap-2 border-t border-line p-3">
            {NAV.slice(4).map((n) => (
              <li key={n.href}><Link href={n.href} className="flex h-14 flex-col items-center justify-center gap-1 rounded-lg border border-line bg-subtle text-[12px] font-semibold text-ink"><Icon name={n.icon} size={20} />{n.label}{n.count && counts[n.count] > 0 ? ` (${counts[n.count]})` : ''}</Link></li>
            ))}
          </ul>
        )}
      </nav>
    </PermCtx.Provider>
  );
}

function TopBar({ appName, user }: { appName: string; user: { name: string; role: string; theme: string } }) {
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-surface/90 px-3 backdrop-blur sm:px-4 md:h-16 md:px-6">
      <Link href="/today" className="flex items-center gap-2 md:hidden"><img src="/brand/logo-mark.svg" alt="" className="size-7" /><span className="text-[15px] font-bold">{appName}</span></Link>
      <div className="hidden min-w-0 flex-1 md:block"><GlobalSearch /></div>
      <div className="ml-auto flex items-center gap-1.5">
        <span className="md:hidden"><GlobalSearch compact /></span>
        <ThemeMenu initial={user.theme} />
        <Link href="/help" className="grid size-9 place-items-center rounded-lg border border-line text-secondary hover:bg-subtle" aria-label="Help"><Icon name="help" size={18} /></Link>
        <span className="hidden md:block lg:hidden"><UserMenu user={user} /></span>
      </div>
    </header>
  );
}

export const THEMES = [
  { value: 'fightmilk', label: 'Fight Milk', swatch: ['#f5ea14', '#1f45d6'] },
  { value: 'light', label: 'Light', swatch: ['#f6f7fb', '#5b5ce2'] },
  { value: 'dark', label: 'Dark', swatch: ['#0b1020', '#7072ec'] },
  { value: 'celtic', label: 'Celtic FC', swatch: ['#ffffff', '#0b7a3e'] },
  { value: 'system', label: 'Match system', swatch: ['#f6f7fb', '#0b1020'] },
] as const;

function ThemeMenu({ initial }: { initial: string }) {
  const [theme, setTheme] = useState(() => (typeof window !== 'undefined' && localStorage.getItem('k-theme-v2')) || initial || 'fightmilk');
  const current = THEMES.find((t) => t.value === theme) ?? THEMES[0];
  const [density, setDensity] = useState<Density>('comfortable');
  useEffect(() => {
    setDensity(currentDensity());
    const onTheme = (e: Event) => setTheme((e as CustomEvent<string>).detail);
    const onDensity = (e: Event) => setDensity((e as CustomEvent<Density>).detail);
    window.addEventListener('kestrel:theme', onTheme); window.addEventListener('kestrel:density', onDensity);
    return () => { window.removeEventListener('kestrel:theme', onTheme); window.removeEventListener('kestrel:density', onDensity); };
  }, []);
  const choose = (t: string) => {
    setTheme(t);
    applyTheme(t);
    void savePreferences({ theme: t }); // remembered on the profile; the page has already changed
  };
  return (
    <M.Root>
      <M.Trigger asChild>
        <button className="flex h-9 items-center gap-2 rounded-lg border border-line px-2.5 text-[13px] font-semibold text-secondary hover:bg-subtle" aria-label={`Theme: ${current.label}. Change theme`}>
          <span aria-hidden className="relative size-4 overflow-hidden rounded-full border border-line-strong" style={{ background: `linear-gradient(135deg, ${current.swatch[0]} 50%, ${current.swatch[1]} 50%)` }} />
          <span className="hidden sm:inline">{current.label}</span>
          <Icon name="chevron-down" size={14} />
        </button>
      </M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={6} className="z-50 min-w-48 rounded-xl border border-line bg-raised p-1 shadow-md">
          <M.Label className="px-2.5 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-wide text-muted">Theme</M.Label>
          <M.RadioGroup value={theme} onValueChange={choose}>
            {THEMES.map((t) => (
              <M.RadioItem key={t.value} value={t.value} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-ink outline-none data-[highlighted]:bg-subtle">
                <span aria-hidden className="size-4 shrink-0 rounded-full border border-line-strong" style={{ background: `linear-gradient(135deg, ${t.swatch[0]} 50%, ${t.swatch[1]} 50%)` }} />
                <span className="flex-1">{t.label}</span>
                <M.ItemIndicator><Icon name="check" size={16} className="text-action" /></M.ItemIndicator>
              </M.RadioItem>
            ))}
          </M.RadioGroup>
          <M.Separator className="my-1 h-px bg-line" />
          <M.Label className="px-2.5 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-wide text-muted">Density</M.Label>
          <M.RadioGroup value={density} onValueChange={(v) => { setDensity(v as Density); applyDensity(v as Density); }}>
            {(['comfortable', 'compact'] as const).map((d) => (
              <M.RadioItem key={d} value={d} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-ink outline-none data-[highlighted]:bg-subtle">
                <span className="flex-1">{d === 'comfortable' ? 'Comfortable' : 'Compact'}</span>
                <M.ItemIndicator><Icon name="check" size={16} className="text-action" /></M.ItemIndicator>
              </M.RadioItem>
            ))}
          </M.RadioGroup>
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

function UserMenu({ user, compact }: { user: { name: string; role: string }; compact?: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  return (
    <div className={cx(compact && 'border-t border-white/10 p-3')}>
      <form ref={form} action="/api/auth/logout" method="post" className="hidden" />
      <Menu align="start" items={[
        { label: 'Your preferences', icon: 'settings', onSelect: () => router.push('/settings/profile') },
        { label: 'Help and guides', icon: 'help', onSelect: () => router.push('/help') },
        'separator',
        { label: 'Sign out', icon: 'external', onSelect: () => form.current?.submit() },
      ]} trigger={
        <button className={cx('flex w-full items-center gap-2.5 rounded-lg text-left', compact ? 'p-1.5 hover:bg-white/5 md:justify-center lg:justify-start' : 'p-1')} aria-label={`Account menu for ${user.name}`}>
          <Avatar name={user.name} size={34} />
          {compact && <span className="hidden min-w-0 flex-1 lg:block"><span className="block truncate text-[13px] font-semibold text-white">{user.name}</span><span className="block text-[11.5px] text-rail-text/70">{user.role}</span></span>}
          {compact && <Icon name="more" size={18} className="hidden lg:block" />}
        </button>
      } />
    </div>
  );
}
