import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/components/ui/icon';
import { StatusBadge, type Tone } from '@/components/ui/primitives';

export type IntegrationState = 'Connected' | 'Configured' | 'Healthy' | 'Needs reconnection' | 'Disabled' | 'Not configured' | 'Not connected';
const TONE: Record<IntegrationState, Tone> = { Connected: 'ok', Configured: 'info', Healthy: 'ok', 'Needs reconnection': 'warn', Disabled: 'neutral', 'Not configured': 'neutral', 'Not connected': 'neutral' };

/** One external connection: purpose, state, account, last event, and its actions. Never shows secrets. */
export function IntegrationCard({ icon, name, purpose, state, children, actions, id }: { icon: IconName; name: string; purpose: string; state: IntegrationState; children?: ReactNode; actions?: ReactNode; id?: string }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-h` : undefined} className="rounded-xl border border-line bg-surface">
      <header className="flex flex-wrap items-start gap-3 px-4 py-3.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-[10px] border border-line bg-subtle text-secondary"><Icon name={icon} size={20} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={id ? `${id}-h` : undefined} className="text-[15px] font-bold text-ink">{name}</h2>
            <StatusBadge tone={TONE[state]}>{state}</StatusBadge>
          </div>
          <p className="mt-0.5 text-[12.5px] text-muted">{purpose}</p>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children && <div className="border-t border-line px-4 py-3.5">{children}</div>}
    </section>
  );
}
