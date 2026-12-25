import Link from 'next/link';
import { Fragment, type ComponentProps, type ReactNode } from 'react';
import { Icon, type IconName } from './icon';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ---------------------------------------------------------------- Button
type Variant = 'primary' | 'secondary' | 'quiet' | 'ai' | 'destructive';
type Size = 'sm' | 'md' | 'lg';
const V: Record<Variant, string> = {
  primary: 'bg-action text-on-action hover:bg-action-hover shadow-xs border border-transparent',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-subtle shadow-xs',
  quiet: 'bg-transparent text-secondary hover:bg-subtle hover:text-ink border border-transparent',
  ai: 'bg-surface text-ai border border-brand-200 hover:bg-ai-bg dark:border-brand-800',
  destructive: 'bg-surface text-danger border border-danger/30 hover:bg-danger-bg',
};
const S: Record<Size, string> = { sm: 'h-8 px-2.5 text-[13px] gap-1.5', md: 'h-[38px] px-3.5 text-sm gap-2', lg: 'h-11 px-4 text-sm gap-2' };
export function buttonClass(variant: Variant = 'secondary', size: Size = 'md', extra?: string) {
  return cx('inline-flex items-center justify-center rounded-[9px] font-semibold whitespace-nowrap select-none transition-colors duration-[120ms] ease-k disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-focus', V[variant], S[size], extra);
}

export function Button({ variant = 'secondary', size = 'md', icon, iconRight, loading, children, className, ...p }: ComponentProps<'button'> & { variant?: Variant; size?: Size; icon?: IconName; iconRight?: IconName; loading?: boolean }) {
  return (
    <button {...p} disabled={p.disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, size, className)}>
      {loading ? <span className="size-4 rounded-full border-2 border-current border-r-transparent animate-spin" aria-hidden /> : icon && <Icon name={icon} size={size === 'sm' ? 16 : 18} />}
      {children}
      {iconRight && <Icon name={iconRight} size={16} />}
    </button>
  );
}

export function ButtonLink({ href, variant = 'secondary', size = 'md', icon, children, className, ...p }: ComponentProps<typeof Link> & { variant?: Variant; size?: Size; icon?: IconName }) {
  return <Link href={href} {...p} className={buttonClass(variant, size, className)}>{icon && <Icon name={icon} size={size === 'sm' ? 16 : 18} />}{children}</Link>;
}

export function IconButton({ icon, label, size = 'md', variant = 'quiet', className, ...p }: ComponentProps<'button'> & { icon: IconName; label: string; size?: Size; variant?: Variant }) {
  const dim = size === 'sm' ? 'size-8' : size === 'lg' ? 'size-11' : 'size-[38px]';
  return <button {...p} aria-label={label} title={label} className={cx(buttonClass(variant, size, className), dim, '!px-0')}><Icon name={icon} size={size === 'sm' ? 16 : 18} /></button>;
}

// ---------------------------------------------------------------- Badges and tags
export type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'ai' | 'neutral' | 'brand';
const TONE: Record<Tone, string> = {
  ok: 'bg-ok-bg text-ok', warn: 'bg-warn-bg text-warn', danger: 'bg-danger-bg text-danger', info: 'bg-info-bg text-info', ai: 'bg-ai-bg text-ai',
  neutral: 'bg-subtle text-secondary border border-line', brand: 'bg-selected text-brand-700 dark:text-brand-300',
};
const DOT: Record<Tone, string> = { ok: 'bg-ok', warn: 'bg-warn', danger: 'bg-danger', info: 'bg-info', ai: 'bg-ai', neutral: 'bg-faint', brand: 'bg-action' };

export function StatusBadge({ tone = 'neutral', children, dot = true, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap', TONE[tone], className)}>
      {dot && <span className={cx('size-1.5 rounded-full', DOT[tone])} aria-hidden />}{children}
    </span>
  );
}

export function Tag({ children, tone = 'brand' }: { children: ReactNode; tone?: 'brand' | 'mint' | 'info' | 'warn' | 'neutral' }) {
  const t = { brand: 'border-brand-200 text-brand-700 bg-brand-50 dark:bg-transparent dark:text-brand-300 dark:border-brand-800', mint: 'border-mint-100 text-mint-700 bg-mint-50 dark:bg-transparent dark:text-mint-500 dark:border-mint-700', info: 'border-info/20 text-info bg-info-bg', warn: 'border-warn/25 text-warn bg-warn-bg', neutral: 'border-line text-secondary bg-subtle' }[tone];
  return <span className={cx('inline-flex items-center rounded-md border px-1.5 py-px text-[11.5px] font-semibold', t)}>{children}</span>;
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?';
  let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span aria-hidden className="inline-grid place-items-center rounded-full font-semibold text-white shrink-0" style={{ width: size, height: size, fontSize: size * 0.38, background: `hsl(${(h % 60) + 225} 45% 52%)` }}>
      {initials}
    </span>
  );
}

// ---------------------------------------------------------------- Panels
export function Panel({ title, subtitle, actions, children, className, bodyClass, id, as: As = 'section' }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; id?: string; as?: 'section' | 'div' }) {
  return (
    <As id={id} className={cx('rounded-xl border border-line bg-surface', className)} aria-labelledby={title && id ? `${id}-title` : undefined}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {title && <h2 id={id ? `${id}-title` : undefined} className="text-[15px] font-bold leading-tight text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[12.5px] text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </As>
  );
}

export function PageHeader({ title, subtitle, actions, children }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-extrabold tracking-[-0.02em] text-ink md:text-2xl">{title}</h1>
        {subtitle && <p className="mt-1 text-[13.5px] text-muted">{subtitle}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function MetricCard({ label, value, hint, hintTone, icon, href, definition }: { label: string; value: ReactNode; hint?: ReactNode; hintTone?: 'ok' | 'danger' | 'muted'; icon?: IconName; href?: string; definition?: string }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-secondary" title={definition}>{label}</span>
        {icon && <span className="grid size-8 place-items-center rounded-lg border border-line bg-subtle text-secondary"><Icon name={icon} size={16} /></span>}
      </div>
      <div className="mt-1.5 text-[26px] font-extrabold leading-none tracking-[-0.02em] text-ink tabular">{value}</div>
      {hint && <div className={cx('mt-1.5 text-xs', hintTone === 'ok' ? 'font-semibold text-ok' : hintTone === 'danger' ? 'font-semibold text-danger' : 'text-muted')}>{hint}</div>}
    </>
  );
  const cls = 'block rounded-xl border border-line bg-surface p-3.5 transition-colors duration-[120ms]';
  return href ? <Link href={href} className={cx(cls, 'hover:border-brand-300 hover:bg-subtle')}>{body}</Link> : <div className={cls}>{body}</div>;
}

export function AlertBanner({ tone = 'info', title, children, icon, action }: { tone?: 'info' | 'warn' | 'danger' | 'ok' | 'ai'; title?: ReactNode; children?: ReactNode; icon?: IconName; action?: ReactNode }) {
  const t = { info: 'bg-info-bg border-info/20 text-info', warn: 'bg-warn-bg border-warn/25 text-warn', danger: 'bg-danger-bg border-danger/25 text-danger', ok: 'bg-ok-bg border-ok/20 text-ok', ai: 'bg-ai-bg border-brand-200 dark:border-brand-800 text-ai' }[tone];
  const ic: IconName = icon ?? (tone === 'ai' ? 'sparkles' : tone === 'ok' ? 'check' : tone === 'info' ? 'info' : 'alert');
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-[10px] border px-3.5 py-3', t)}>
      <span className={cx('grid size-7 shrink-0 place-items-center rounded-lg', tone === 'ai' ? 'bg-action text-white' : '')}><Icon name={ic} size={tone === 'ai' ? 16 : 18} /></span>
      <div className="min-w-0 flex-1">
        {title && <p className="text-[13.5px] font-bold">{title}</p>}
        {children && <div className="text-[12.5px] text-secondary">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export const AI_BANNER_TEXT = 'Review the source evidence and make an independent human decision.';
export function AiBanner({ extra }: { extra?: string }) {
  return <AlertBanner tone="ai" title="AI-generated decision support">{AI_BANNER_TEXT}{extra ? ` ${extra}` : ''}</AlertBanner>;
}

export function EmptyState({ title, body, illustration, action, compact }: { title: string; body: string; illustration?: 'empty-candidates' | 'empty-calls' | 'empty-reports' | 'integration-hub' | 'secure-data' | 'ai-evidence'; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={cx('flex flex-col items-center text-center', compact ? 'px-4 py-6' : 'px-6 py-10')}>
      {illustration && !compact && <img src={`/illustrations/${illustration}.svg`} alt="" className="mb-4 h-28 w-auto opacity-95" />}
      <p className="text-[15px] font-bold text-ink">{title}</p>
      <p className="mt-1 max-w-[46ch] text-[13px] text-muted">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) { return <div className={cx('k-skeleton', className)} aria-hidden />; }

export function Breadcrumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-[13px]">
        {items.map((it, i) => (
          <li key={i} className="flex min-w-0 items-center gap-1.5">
            {i > 0 && <Icon name="chevron-right" size={14} className="text-faint" />}
            {it.href && i < items.length - 1 ? <Link href={it.href} className="truncate text-muted hover:text-ink">{it.label}</Link> : <span aria-current={i === items.length - 1 ? 'page' : undefined} className="truncate font-semibold text-ink">{it.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(110px,max-content)_1fr] gap-x-4 gap-y-1.5 text-[13px]">
      {items.map(([k, v]) => (<Fragment key={k}><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words text-ink">{v ?? <span className="text-faint">Not recorded</span>}</dd></Fragment>))}
    </dl>
  );
}
