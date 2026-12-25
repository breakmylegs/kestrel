import type { ComponentProps, ReactNode } from 'react';
import { useId } from 'react';
import { cx } from './primitives';

export const inputClass = 'h-[38px] w-full rounded-[9px] border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-faint shadow-xs transition-[border,box-shadow] duration-[120ms] focus:border-action focus:outline-none focus:ring-4 focus:ring-action/15 disabled:bg-subtle disabled:text-muted aria-[invalid=true]:border-danger';

export function Field({ label, help, error, required, children, id, className }: { label: string; help?: ReactNode; error?: string | null; required?: boolean; children: (p: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode; id?: string; className?: string }) {
  const auto = useId();
  const fid = id ?? auto;
  const desc = [help ? `${fid}-help` : '', error ? `${fid}-err` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('flex flex-col gap-1', className)}>
      <label htmlFor={fid} className="text-[12.5px] font-semibold text-secondary">{label}{required && <span className="text-danger" aria-hidden> *</span>}</label>
      {children({ id: fid, 'aria-describedby': desc, 'aria-invalid': error ? true : undefined })}
      {help && !error && <p id={`${fid}-help`} className="text-xs text-muted">{help}</p>}
      {error && <p id={`${fid}-err`} className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
}

export function Input(p: ComponentProps<'input'>) { return <input {...p} className={cx(inputClass, p.className)} />; }
export function Textarea(p: ComponentProps<'textarea'>) { return <textarea {...p} className={cx(inputClass, 'h-auto min-h-24 py-2 leading-relaxed', p.className)} />; }
export function Select({ children, ...p }: ComponentProps<'select'>) {
  return <select {...p} className={cx(inputClass, 'appearance-none bg-[length:16px] bg-[right_10px_center] bg-no-repeat pr-9', p.className)} style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23667085' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}>{children}</select>;
}

export function Checkbox({ label, ...p }: ComponentProps<'input'> & { label?: ReactNode }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
      <input type="checkbox" {...p} className={cx('size-4 rounded border-line-strong accent-[var(--color-action)]', p.className)} />
      {label}
    </label>
  );
}

export function Switch({ checked, onChange, label, disabled, name }: { checked: boolean; onChange?: (v: boolean) => void; label: string; disabled?: boolean; name?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} name={name} onClick={() => onChange?.(!checked)}
      className={cx('relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors duration-[120ms] disabled:opacity-50', checked ? 'bg-action' : 'bg-line-strong')}>
      <span className={cx('inline-block size-5 rounded-full bg-white shadow-sm transition-transform duration-[180ms] ease-k', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  );
}

export function SearchField(p: ComponentProps<'input'> & { label: string }) {
  const { label, ...rest } = p;
  return (
    <div className="relative">
      <svg width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden><use href="/icons/sprite.svg#icon-search" /></svg>
      <input type="search" aria-label={label} {...rest} className={cx(inputClass, 'pl-9', rest.className)} />
    </div>
  );
}
