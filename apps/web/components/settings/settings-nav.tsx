'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from '@/components/ui/icon';
import { cx } from '@/components/ui/primitives';

export type SettingsLink = { href: string; label: string; icon: IconName; hint: string };

export function SettingsNav({ links }: { links: SettingsLink[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Settings sections" className="lg:sticky lg:top-24">
      <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
        {links.map((l) => {
          const active = path === l.href || path.startsWith(l.href + '/');
          return (
            <li key={l.href} className="shrink-0">
              <Link href={l.href} aria-current={active ? 'page' : undefined}
                className={cx('flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] font-semibold transition-colors duration-[120ms]', active ? 'bg-selected text-brand-700 dark:text-brand-300' : 'text-secondary hover:bg-subtle hover:text-ink')}>
                <Icon name={l.icon} size={18} />
                <span className="min-w-0"><span className="block">{l.label}</span><span className="hidden text-[11.5px] font-normal text-muted lg:block">{l.hint}</span></span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
