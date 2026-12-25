'use client';
import { useState, type ReactNode } from 'react';
import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState, type RowSelectionState } from '@tanstack/react-table';
import { Icon } from './icon';
import { cx } from './primitives';

/**
 * Dense, keyboard-operable table (TanStack Table v8). Sortable headers are buttons; rows can be selected with
 * checkboxes; the header is sticky. Columns marked meta.phone=false are hidden below 801px, so phones get a
 * deliberately reduced column set instead of a squeezed table.
 */
export function DataTable<T extends { id: string }>({ data, columns, selectable, onSelectionChange, empty, rowHref, caption, initialSort }: {
  data: T[]; columns: ColumnDef<T, unknown>[]; selectable?: boolean; onSelectionChange?: (ids: string[]) => void; empty?: ReactNode;
  rowHref?: (row: T) => string | null; caption: string; initialSort?: SortingState;
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSort ?? []);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const table = useReactTable({
    data, columns, state: { sorting, rowSelection: selection }, getRowId: (r) => r.id, enableRowSelection: !!selectable,
    onSortingChange: setSorting,
    onRowSelectionChange: (u) => { const next = typeof u === 'function' ? u(selection) : u; setSelection(next); onSelectionChange?.(Object.keys(next).filter((k) => next[k])); },
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(),
  });
  const hide = (meta: unknown) => (meta as { phone?: boolean } | undefined)?.phone === false ? 'hidden md:table-cell' : '';
  if (!data.length && empty) return <>{empty}</>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 z-[1] bg-surface">
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id} className="border-b border-line">
              {selectable && (
                <th className="w-10 px-3 py-2.5">
                  <input type="checkbox" aria-label="Select all rows" checked={table.getIsAllRowsSelected()} ref={(el) => { if (el) el.indeterminate = table.getIsSomeRowsSelected(); }}
                    onChange={table.getToggleAllRowsSelectedHandler()} className="size-4 accent-[var(--color-action)]" />
                </th>
              )}
              {hg.headers.map((h) => {
                const sortable = h.column.getCanSort();
                const dir = h.column.getIsSorted();
                return (
                  <th key={h.id} scope="col" aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined}
                    className={cx('px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-wide text-muted', hide(h.column.columnDef.meta))}>
                    {sortable ? (
                      <button type="button" onClick={h.column.getToggleSortingHandler()} className="inline-flex items-center gap-1 uppercase hover:text-ink">
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        <Icon name={dir === 'asc' ? 'chevron-down' : dir === 'desc' ? 'chevron-down' : 'sort'} size={14} className={dir === 'asc' ? 'rotate-180' : ''} />
                      </button>
                    ) : flexRender(h.column.columnDef.header, h.getContext())}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-line">
          {table.getRowModel().rows.map((row) => {
            const href = rowHref?.(row.original);
            return (
              <tr key={row.id} data-selected={row.getIsSelected() || undefined} className="h-[52px] hover:bg-subtle data-[selected]:bg-selected">
                {selectable && (
                  <td className="px-3"><input type="checkbox" aria-label="Select row" checked={row.getIsSelected()} onChange={row.getToggleSelectedHandler()} className="size-4 accent-[var(--color-action)]" /></td>
                )}
                {row.getVisibleCells().map((cell, i) => (
                  <td key={cell.id} className={cx('px-3 py-2 align-middle', hide(cell.column.columnDef.meta))}>
                    {i === 0 && href ? <a href={href} className="block focus-visible:outline-2">{flexRender(cell.column.columnDef.cell, cell.getContext())}</a> : flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export type { ColumnDef };
