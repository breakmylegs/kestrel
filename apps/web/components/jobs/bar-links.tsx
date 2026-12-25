import Link from 'next/link';

/** Server-rendered horizontal bars with drill-down links (labels and values in ink; the bar carries no meaning alone). */
export function BarLinks({ rows, colour = 'var(--color-chart-1)', note }: { rows: { label: string; value: number; secondary?: string; href?: string | null }[]; colour?: string; note?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="px-4 py-6 text-center text-[13px] text-muted">No data for this period.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => {
        const inner = (
          <>
            <span className="truncate text-[13px] text-secondary">{r.label}</span>
            <span className="relative h-2.5 rounded-[4px] bg-subtle" aria-hidden><span className="absolute inset-y-0 left-0 rounded-[4px]" style={{ width: `${Math.max(r.value ? 3 : 0, (r.value / max) * 100)}%`, background: colour }} /></span>
            <span className="text-right text-[13px] font-semibold tabular text-ink">{r.value}{r.secondary && <span className="ml-1.5 font-normal text-muted">{r.secondary}</span>}</span>
          </>
        );
        const cls = 'grid grid-cols-[minmax(90px,150px)_1fr_minmax(64px,auto)] items-center gap-3 rounded-md px-1 py-0.5';
        return <li key={r.label}>{r.href ? <Link href={r.href} className={`${cls} hover:bg-subtle`} title={`Show the records behind ${r.label}`}>{inner}</Link> : <div className={cls}>{inner}</div>}</li>;
      })}
      {note && <li className="pt-1 text-[11.5px] text-muted">{note}</li>}
    </ul>
  );
}
