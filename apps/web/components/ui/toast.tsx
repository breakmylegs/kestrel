'use client';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Icon } from './icon';
import { cx } from './primitives';

type Toast = { id: number; tone: 'ok' | 'danger' | 'info' | 'warn'; title: string; body?: string };
const Ctx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-3), { ...t, id }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), t.tone === 'danger' ? 9000 : 5000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div aria-live="polite" aria-atomic="false" className="pointer-events-none fixed bottom-20 right-3 z-[60] flex w-[min(380px,calc(100vw-24px))] flex-col gap-2 md:bottom-4 md:right-4">
        {items.map((t) => (
          <div key={t.id} role={t.tone === 'danger' ? 'alert' : 'status'} className="pointer-events-auto flex gap-3 rounded-xl border border-line bg-raised p-3 shadow-lg">
            <span className={cx('grid size-7 shrink-0 place-items-center rounded-lg', t.tone === 'ok' ? 'bg-ok-bg text-ok' : t.tone === 'danger' ? 'bg-danger-bg text-danger' : t.tone === 'warn' ? 'bg-warn-bg text-warn' : 'bg-info-bg text-info')}>
              <Icon name={t.tone === 'ok' ? 'check' : t.tone === 'info' ? 'info' : 'alert'} size={16} />
            </span>
            <div className="min-w-0">
              <p className="text-[13.5px] font-bold text-ink">{t.title}</p>
              {t.body && <p className="text-[12.5px] text-muted">{t.body}</p>}
            </div>
            <button className="ml-auto self-start text-faint hover:text-ink" aria-label="Dismiss" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))}><Icon name="close" size={16} /></button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
