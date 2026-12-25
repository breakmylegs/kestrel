'use client';
import * as D from '@radix-ui/react-dialog';
import * as M from '@radix-ui/react-dropdown-menu';
import * as T from '@radix-ui/react-tooltip';
import * as Tb from '@radix-ui/react-tabs';
import { useState, type ReactNode } from 'react';
import { Icon, type IconName } from './icon';
import { Button, cx } from './primitives';

// ---------------------------------------------------------------- Modal (focus trapped, restored on close by Radix)
export function Modal({ open, onOpenChange, title, description, children, footer, wide, trigger }: {
  open?: boolean; onOpenChange?: (o: boolean) => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; wide?: boolean; trigger?: ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[rgb(11_16_32/0.52)] data-[state=open]:animate-[k-fade_180ms_ease-out]" />
        <D.Content className={cx('fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-line bg-surface shadow-lg focus:outline-none', wide ? 'max-w-3xl' : 'max-w-lg')}>
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div>
              <D.Title className="text-base font-bold text-ink">{title}</D.Title>
              {description ? <D.Description className="mt-0.5 text-[13px] text-muted">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
            </div>
            <D.Close className="grid size-8 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-ink" aria-label="Close"><Icon name="close" size={18} /></D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

// ---------------------------------------------------------------- Drawer (side panel; full sheet on phones)
export function Drawer({ open, onOpenChange, title, description, children, footer, width = 'max-w-xl' }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; width?: string;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[rgb(11_16_32/0.4)]" />
        <D.Content className={cx('fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-line bg-surface shadow-lg focus:outline-none data-[state=open]:animate-[k-slide_180ms_cubic-bezier(.2,.8,.2,1)]', width)}>
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <D.Title className="truncate text-base font-bold text-ink">{title}</D.Title>
              {description ? <D.Description className="mt-0.5 text-[13px] text-muted">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
            </div>
            <D.Close className="grid size-8 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-ink" aria-label="Close"><Icon name="close" size={18} /></D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3 k-safe-bottom">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function ConfirmDialog({ trigger, title, body, confirmLabel, destructive, onConfirm, requireText }: {
  trigger: ReactNode; title: string; body: ReactNode; confirmLabel: string; destructive?: boolean; onConfirm: (typed: string) => Promise<void> | void; requireText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const ok = !requireText || typed.trim().toLowerCase() === requireText.trim().toLowerCase();
  return (
    <Modal open={open} onOpenChange={(o) => { setOpen(o); if (!o) setTyped(''); }} title={title} trigger={trigger}
      footer={<>
        <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
        <Button variant={destructive ? 'destructive' : 'primary'} loading={busy} disabled={!ok} onClick={async () => { setBusy(true); try { await onConfirm(typed); setOpen(false); } finally { setBusy(false); } }}>{confirmLabel}</Button>
      </>}>
      <div className="text-[13.5px] text-secondary">{body}</div>
      {requireText && (
        <label className="mt-3 block text-[12.5px] font-semibold text-secondary">Type <span className="font-bold text-ink">{requireText}</span> to confirm
          <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 h-[38px] w-full rounded-[9px] border border-line-strong bg-surface px-3 text-sm" autoComplete="off" />
        </label>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- Menu
export type MenuItem = { label: string; icon?: IconName; onSelect?: () => void; href?: string; destructive?: boolean; disabled?: boolean } | 'separator';
export function Menu({ trigger, items, align = 'end' }: { trigger: ReactNode; items: MenuItem[]; align?: 'start' | 'end' }) {
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align={align} sideOffset={6} className="z-50 min-w-48 rounded-xl border border-line bg-raised p-1 shadow-md">
          {items.map((it, i) => it === 'separator' ? <M.Separator key={i} className="my-1 h-px bg-line" /> : (
            <M.Item key={i} disabled={it.disabled} onSelect={() => { if (it.href) window.location.assign(it.href); it.onSelect?.(); }}
              className={cx('flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-subtle', it.destructive ? 'text-danger' : 'text-ink')}>
              {it.icon && <Icon name={it.icon} size={16} className="text-muted" />}{it.label}
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

export function Tip({ label, children, side = 'right' }: { label: string; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left' }) {
  return (
    <T.Root delayDuration={250}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal><T.Content side={side} sideOffset={8} className="z-50 rounded-md bg-rail px-2 py-1 text-xs font-medium text-white shadow-md">{label}</T.Content></T.Portal>
    </T.Root>
  );
}
export const TipProvider = T.Provider;

export function Tabs({ tabs, value, onValueChange, children, label }: { tabs: { value: string; label: string; count?: number }[]; value?: string; onValueChange?: (v: string) => void; children: ReactNode; label: string }) {
  return (
    <Tb.Root value={value} defaultValue={tabs[0]?.value} onValueChange={onValueChange}>
      <Tb.List aria-label={label} className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((t) => (
          <Tb.Trigger key={t.value} value={t.value} className="-mb-px flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 py-2.5 text-[13.5px] font-semibold text-muted hover:text-ink data-[state=active]:border-action data-[state=active]:text-action">
            {t.label}{t.count !== undefined && <span className="rounded-full bg-subtle px-1.5 text-[11px] text-secondary">{t.count}</span>}
          </Tb.Trigger>
        ))}
      </Tb.List>
      {children}
    </Tb.Root>
  );
}
export const TabPanel = Tb.Content;
