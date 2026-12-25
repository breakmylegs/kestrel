import type { ReactNode } from 'react';
import { Icon } from '@/components/ui/icon';

/** A report section: title, plain definition, CSV export when permitted, and drill-down guidance. */
export function ReportSection({ title, definition, exportHref, children, id }: { title: string; definition?: string; exportHref?: string | null; children: ReactNode; id?: string }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-h` : undefined} className="rounded-xl border border-line bg-surface">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id={id ? `${id}-h` : undefined} className="text-[15px] font-bold text-ink">{title}</h2>
          {definition && <p className="mt-0.5 max-w-[80ch] text-[12.5px] text-muted">{definition}</p>}
        </div>
        {exportHref && <a href={exportHref} className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-line-strong bg-surface px-2.5 text-[13px] font-semibold text-ink shadow-xs hover:bg-subtle"><Icon name="download" size={16} />Export CSV</a>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

/** Tabular breakdown with optional drill-down links. Numbers right-aligned, tabular figures. */
export function BreakdownTable({ caption, columns, rows }: { caption: string; columns: { key: string; label: string; numeric?: boolean }[]; rows: { key: string; href?: string | null; cells: Record<string, ReactNode> }[] }) {
  if (!rows.length) return <p className="py-4 text-center text-[13px] text-muted">No data for this period and filter.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-[13px]">
        <caption className="sr-only">{caption}</caption>
        <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wide text-muted">{columns.map((c) => <th key={c.key} scope="col" className={`px-2 py-2 first:pl-0 ${c.numeric ? 'text-right' : ''}`}>{c.label}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.key} className="hover:bg-subtle">
              {columns.map((c, i) => (
                <td key={c.key} className={`px-2 py-2 first:pl-0 ${c.numeric ? 'text-right tabular' : ''}`}>
                  {i === 0 && r.href ? <a href={r.href} className="font-semibold text-ink hover:underline">{r.cells[c.key]}</a> : r.cells[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
