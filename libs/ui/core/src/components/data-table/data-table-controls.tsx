'use client';

import * as React from 'react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react';
import { cn } from '../../utils/cn';
import { Button } from '../button';
import { useDataTable } from './data-table.context';
import type {
  DataTableEmptyProps,
  DataTablePaginationProps,
  DataTableSearchProps,
  DataTableSelectAllProps,
  DataTableSelectRowProps,
  DataTableToolbarProps,
} from './data-table.types';

/** Flexible top toolbar slot for `DataTable` filters, search, and bulk actions. */
export function DataTableToolbar({
  className,
  ...props
}: DataTableToolbarProps) {
  return (
    <div
      data-slot="data-table-toolbar"
      className={cn(
        'flex flex-wrap items-center justify-between gap-3',
        className,
      )}
      {...props}
    />
  );
}

/** Search input connected to `DataTable` search state with optional clear button. */
export function DataTableSearch({
  className,
  label = 'Search table',
  placeholder = 'Search…',
  value: valueProp,
  onValueChange,
  clearable = true,
  ...props
}: DataTableSearchProps) {
  const { search, setSearch } = useDataTable();
  const resolvedValue = valueProp !== undefined ? valueProp : search;
  const handleChange = onValueChange ?? setSearch;

  return (
    <div
      data-slot="data-table-search"
      className={cn('relative flex w-full items-center sm:max-w-72', className)}
    >
      <SearchIcon
        className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={resolvedValue}
        onChange={(event) => handleChange(event.target.value)}
        className={cn(
          'h-9 w-full rounded-[var(--radius-input,6px)] border border-input bg-card pr-8 pl-9 text-sm text-foreground transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
        )}
        {...props}
      />
      {clearable && resolvedValue.length > 0 && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => handleChange('')}
          className="absolute right-2 rounded-[var(--radius-tag,4px)] p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <XIcon className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** Select-all header checkbox supporting mixed indeterminate selection across pages. */
export function DataTableSelectAll({
  rowIds,
  label = 'Select all rows',
  className,
  ...props
}: DataTableSelectAllProps) {
  const { selectedIds, toggleAllSelection } = useDataTable();
  const ref = React.useRef<HTMLInputElement>(null);
  const selectedSet = React.useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedCount = rowIds.filter((id) => selectedSet.has(id)).length;
  const allSelected = rowIds.length > 0 && selectedCount === rowIds.length;
  const indeterminate = selectedCount > 0 && selectedCount < rowIds.length;

  React.useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={allSelected}
      disabled={rowIds.length === 0}
      onChange={() => toggleAllSelection(rowIds)}
      className={cn(
        'size-4 rounded-[4px] border border-[var(--border-strong)] accent-primary focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      {...props}
    />
  );
}

/** Per-row selection checkbox connected to `DataTable` selection state. */
export function DataTableSelectRow({
  rowId,
  label,
  className,
  ...props
}: DataTableSelectRowProps) {
  const { isSelected, toggleRowSelection } = useDataTable();

  return (
    <input
      type="checkbox"
      aria-label={label ?? `Select row ${rowId}`}
      checked={isSelected(rowId)}
      onChange={() => toggleRowSelection(rowId)}
      className={cn(
        'size-4 rounded-[4px] border border-[var(--border-strong)] accent-primary focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      {...props}
    />
  );
}

/** Full-width table empty row wrapper. */
export function DataTableEmpty({
  colSpan,
  className,
  children,
  ...props
}: DataTableEmptyProps) {
  return (
    <tr data-slot="data-table-empty" className={className} {...props}>
      <td colSpan={colSpan} className="p-6 text-center">
        {children}
      </td>
    </tr>
  );
}

/** Pagination footer bar connected to `DataTable` page state. */
export function DataTablePagination({
  className,
  itemLabel = 'records',
  ...props
}: DataTablePaginationProps) {
  const { page, pageSize, totalCount, totalPages, setPage } = useDataTable();

  const start = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(totalCount, page * pageSize);

  return (
    <div
      data-slot="data-table-pagination"
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground',
        className,
      )}
      {...props}
    >
      <p className="tabular-mono">
        {totalCount === 0
          ? `0 ${itemLabel}`
          : `Showing ${start}–${end} of ${totalCount} ${itemLabel}`}
      </p>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => setPage(Math.max(1, page - 1))}
          aria-label="Previous page"
        >
          <ChevronLeftIcon className="size-4" aria-hidden="true" />
          Previous
        </Button>
        <span className="tabular-mono px-2 font-medium text-foreground">
          Page {page} of {totalPages}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => setPage(Math.min(totalPages, page + 1))}
          aria-label="Next page"
        >
          Next
          <ChevronRightIcon className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
