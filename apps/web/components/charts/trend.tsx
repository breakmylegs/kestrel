'use client';
import { useState } from 'react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';

const COLORS = ['var(--color-chart-1)', 'var(--color-chart-2)', 'var(--color-chart-3)', 'var(--color-chart-4)'];

/** Change over time: 2px lines, recessive grid, crosshair tooltip, legend with names (never colour alone), table view. */
export function TrendChart({ data, series, height = 220, summary }: { data: Record<string, string | number>[]; series: string[]; height?: number; summary?: string }) {
  const [table, setTable] = useState(false);
  const totals = series.map((s) => data.reduce((n, d) => n + Number(d[s] ?? 0), 0));
  return (
    <figure className="m-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-2 text-[12px] text-secondary">
        {series.map((s, i) => (
          <span key={s} className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-4 rounded-full" style={{ background: COLORS[i] }} />{s} <span className="font-semibold text-ink tabular">{totals[i]}</span></span>
        ))}
        <button type="button" onClick={() => setTable((t) => !t)} className="ml-auto text-[12px] font-semibold text-link hover:underline" aria-pressed={table}>{table ? 'Show chart' : 'Show table'}</button>
      </div>
      {table ? (
        <div className="max-h-[260px] overflow-auto px-2">
          <table className="w-full text-[12.5px]">
            <thead><tr className="text-left text-muted"><th className="py-1 font-semibold">Date</th>{series.map((s) => <th key={s} className="py-1 text-right font-semibold">{s}</th>)}</tr></thead>
            <tbody>{data.map((d) => <tr key={String(d.label)} className="border-t border-line"><td className="py-1">{d.label}</td>{series.map((s) => <td key={s} className="py-1 text-right tabular">{d[s]}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div style={{ height }} role="img" aria-label={summary ?? `${series.map((s, i) => `${s}: ${totals[i]}`).join(', ')} over ${data.length} days`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 6, right: 12, bottom: 0, left: -18 }}>
              <CartesianGrid vertical={false} stroke="var(--k-grid)" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} minTickGap={18} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} width={40} />
              <Tooltip cursor={{ stroke: 'var(--color-line-strong)', strokeWidth: 1 }} contentStyle={{ background: 'var(--color-raised)', border: '1px solid var(--color-line)', borderRadius: 10, fontSize: 12, color: 'var(--color-ink)' }} labelStyle={{ fontWeight: 700, color: 'var(--color-ink)' }} itemStyle={{ color: 'var(--color-secondary)' }} />
              {series.map((s, i) => <Line key={s} type="monotone" dataKey={s} stroke={COLORS[i]} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--color-surface)' }} isAnimationActive={false} />)}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
}

/** Horizontal bars as plain HTML (funnels, channel or source splits): labels and values in ink, bars carry identity. */
export function BarList({ rows, colour = 'var(--color-chart-1)', format = (n: number) => String(n), hrefFor, note }: {
  rows: { label: string; value: number; secondary?: string }[]; colour?: string; format?: (n: number) => string; hrefFor?: (label: string) => string | null; note?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="px-4 py-6 text-center text-[13px] text-muted">No data for this period.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => {
        const href = hrefFor?.(r.label);
        const inner = (
          <>
            <span className="truncate text-[13px] text-secondary">{r.label}</span>
            <span className="relative h-2.5 rounded-[4px] bg-subtle" aria-hidden><span className="absolute inset-y-0 left-0 rounded-[4px]" style={{ width: `${Math.max(r.value ? 3 : 0, (r.value / max) * 100)}%`, background: colour }} /></span>
            <span className="text-right text-[13px] font-semibold tabular text-ink">{format(r.value)}{r.secondary && <span className="ml-1.5 font-normal text-muted">{r.secondary}</span>}</span>
          </>
        );
        const cls = 'grid grid-cols-[minmax(90px,150px)_1fr_minmax(64px,auto)] items-center gap-3 rounded-md px-1 py-0.5';
        return <li key={r.label}>{href ? <a href={href} className={`${cls} hover:bg-subtle`} title={`Show the records behind ${r.label}`}>{inner}</a> : <div className={cls}>{inner}</div>}</li>;
      })}
      {note && <li className="pt-1 text-[11.5px] text-muted">{note}</li>}
    </ul>
  );
}
