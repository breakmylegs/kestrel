/**
 * Server-rendered horizontal bars (no client JavaScript). Labels and values stay in ink; the bar carries identity.
 * Each row may link to the records behind it. Mirrors the dataviz rules: 4px rounded ends, recessive track, direct values.
 */
export type Bar = { label: string; value: number; display?: string; secondary?: string; href?: string | null };

export function Bars({ rows, colour = 'var(--color-chart-1)', note, caption }: { rows: Bar[]; colour?: string; note?: string; caption: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length || rows.every((r) => r.value === 0)) return <p className="py-4 text-center text-[13px] text-muted">No data for this period and filter.</p>;
  return (
    <figure className="m-0">
      <ul className="space-y-2" aria-label={caption}>
        {rows.map((r) => {
          const inner = (
            <>
              <span className="truncate text-[13px] text-secondary">{r.label}</span>
              <span className="relative h-2.5 rounded-[4px] bg-subtle" aria-hidden><span className="absolute inset-y-0 left-0 rounded-[4px]" style={{ width: `${r.value ? Math.max(3, (r.value / max) * 100) : 0}%`, background: colour }} /></span>
              <span className="text-right text-[13px] font-semibold tabular text-ink">{r.display ?? r.value}{r.secondary && <span className="ml-1.5 font-normal text-muted">{r.secondary}</span>}</span>
            </>
          );
          const cls = 'grid grid-cols-[minmax(90px,160px)_1fr_minmax(64px,auto)] items-center gap-3 rounded-md px-1 py-0.5';
          return <li key={r.label}>{r.href ? <a href={r.href} className={`${cls} hover:bg-subtle`} title={`Show the records behind ${r.label}`}>{inner}</a> : <div className={cls}>{inner}</div>}</li>;
        })}
      </ul>
      {note && <figcaption className="mt-2 text-[11.5px] text-muted">{note}</figcaption>}
    </figure>
  );
}
