'use client';

import * as React from 'react';
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react';
import { useControllableState } from '../../hooks/use-controllable-state';
import { cn } from '../../utils/cn';
import { Button } from '../button';
import { DataTableContext, useDataTable } from './data-table.context';
import type {
  DataTableBodyProps,
  DataTableCaptionProps,
  DataTableCellProps,
  DataTableContainerProps,
  DataTableContentProps,
  DataTableEmptyProps,
  DataTableFooterProps,
  DataTableHeadProps,
  DataTableHeaderProps,
  DataTablePaginationProps,
  DataTableProps,
  DataTableRowProps,
  DataTableSearchProps,
  DataTableSelectAllProps,
  DataTableSelectRowProps,
  DataTableSort,
  DataTableToolbarProps,
} from './data-table.types';
import {
  dataTableHeadVariants,
  dataTableRowVariants,
  dataTableVariants,
} from './data-table.variants';

/**
 * Pure helper to advance a sort cycle (`none` -> `asc` -> `desc` -> `none`).
 */
export function nextSortState(
  current: DataTableSort | null,
  key: string,
): DataTableSort | null {
  if (!current || current.key !== key) {
    return { key, direction: 'asc' };
  }
  if (current.direction === 'asc') {
    return { key, direction: 'desc' };
  }
  return null;
}

/**
 * Pure helper to sort rows deterministically given an accessor map.
 */
export function sortDataRows<T>(
  rows: readonly T[],
  sort: DataTableSort | null,
  accessors: Record<string, (row: T) => string | number | null | undefined>,
): T[] {
  if (!sort) return [...rows];
  const accessor = accessors[sort.key];
  if (!accessor) return [...rows];

  const factor = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = accessor(a);
    const bv = accessor(b);
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (typeof av === 'number' && typeof bv === 'number') {
      return (av - bv) * factor;
    }
    return String(av).localeCompare(String(bv)) * factor;
  });
}

/**
 * Pure helper to slice rows for a 1-indexed page.
 */
export function paginateDataRows<T>(
  rows: readonly T[],
  page: number,
  pageSize: number,
): T[] {
  const safePage = Math.max(1, page);
  const start = (safePage - 1) * pageSize;
  return rows.slice(start, start + pageSize);
}

/**
 * Compound DataTable root coordinating controlled/uncontrolled sort, search, selection, and pagination.
 */
export function DataTable({
  className,
  density = 'default',
  sort: sortProp,
  defaultSort = null,
  onSortChange,
  search: searchProp,
  defaultSearch = '',
  onSearchChange,
  selectedIds: selectedIdsProp,
  defaultSelectedIds = [],
  onSelectedIdsChange,
  page: pageProp,
  defaultPage = 1,
  pageSize = 25,
  totalCount = 0,
  onPageChange,
  children,
  ...props
}: DataTableProps) {
  const [sort, setSort] = useControllableState<DataTableSort | null>({
    prop: sortProp,
    defaultProp: defaultSort,
    onChange: onSortChange,
  });

  const [search, setSearchState] = useControllableState<string>({
    prop: searchProp,
    defaultProp: defaultSearch,
    onChange: onSearchChange,
  });

  const [selectedIds, setSelectedIds] = useControllableState<string[]>({
    prop: selectedIdsProp,
    defaultProp: defaultSelectedIds,
    onChange: onSelectedIdsChange,
  });

  const [page, setPage] = useControllableState<number>({
    prop: pageProp,
    defaultProp: defaultPage,
    onChange: onPageChange,
  });

  const totalPages = Math.max(1, Math.ceil(totalCount / Math.max(1, pageSize)));

  const toggleSort = React.useCallback(
    (key: string) => {
      setSort((prev) => nextSortState(prev, key));
    },
    [setSort],
  );

  const setSearch = React.useCallback(
    (value: string) => {
      setSearchState(value);
      setPage(1);
    },
    [setSearchState, setPage],
  );

  const selectedSet = React.useMemo(() => new Set(selectedIds), [selectedIds]);

  const isSelected = React.useCallback(
    (id: string) => selectedSet.has(id),
    [selectedSet],
  );

  const toggleRowSelection = React.useCallback(
    (id: string) => {
      setSelectedIds((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
      );
    },
    [setSelectedIds],
  );

  const toggleAllSelection = React.useCallback(
    (allIds: string[]) => {
      setSelectedIds((prev) => {
        const prevSet = new Set(prev);
        const allSelected =
          allIds.length > 0 && allIds.every((id) => prevSet.has(id));
        if (allSelected) {
          const allIdSet = new Set(allIds);
          return prev.filter((id) => !allIdSet.has(id));
        }
        const merged = new Set(prev);
        for (const id of allIds) merged.add(id);
        return Array.from(merged);
      });
    },
    [setSelectedIds],
  );

  const clearSelection = React.useCallback(() => {
    setSelectedIds([]);
  }, [setSelectedIds]);

  const ctx = React.useMemo(
    () => ({
      density: density ?? 'default',
      sort,
      toggleSort,
      search,
      setSearch,
      selectedIds,
      isSelected,
      toggleRowSelection,
      toggleAllSelection,
      clearSelection,
      page,
      pageSize,
      totalCount,
      totalPages,
      setPage,
    }),
    [
      density,
      sort,
      toggleSort,
      search,
      setSearch,
      selectedIds,
      isSelected,
      toggleRowSelection,
      toggleAllSelection,
      clearSelection,
      page,
      pageSize,
      totalCount,
      totalPages,
      setPage,
    ],
  );

  return (
    <DataTableContext.Provider value={ctx}>
      <div
        data-slot="data-table"
        data-density={density ?? 'default'}
        className={cn(dataTableVariants({ density }), className)}
        {...props}
      >
        {children}
      </div>
    </DataTableContext.Provider>
  );
}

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

export function DataTableContainer({
  className,
  ...props
}: DataTableContainerProps) {
  return (
    <div
      data-slot="data-table-container"
      className={cn(
        'relative w-full overflow-x-auto rounded-[var(--radius-card,10px)] border border-border bg-card [scrollbar-gutter:stable]',
        className,
      )}
      {...props}
    />
  );
}

export function DataTableContent({
  className,
  ...props
}: DataTableContentProps) {
  return (
    <table
      data-slot="data-table-content"
      className={cn('w-full caption-bottom text-sm', className)}
      {...props}
    />
  );
}

export function DataTableHeader({
  className,
  sticky = true,
  ...props
}: DataTableHeaderProps) {
  return (
    <thead
      data-slot="data-table-header"
      data-sticky={sticky ? 'true' : undefined}
      className={cn(
        'bg-[var(--surface-subtle)] [&_tr]:border-b [&_tr]:border-border',
        sticky && 'sticky top-0 z-10',
        className,
      )}
      {...props}
    />
  );
}

export function DataTableBody({ className, ...props }: DataTableBodyProps) {
  return (
    <tbody
      data-slot="data-table-body"
      className={cn('[&_tr:last-child]:border-0', className)}
      {...props}
    />
  );
}

export function DataTableFooter({ className, ...props }: DataTableFooterProps) {
  return (
    <tfoot
      data-slot="data-table-footer"
      className={cn(
        'border-t border-border bg-[var(--surface-subtle)] font-medium [&>tr]:last:border-b-0',
        className,
      )}
      {...props}
    />
  );
}

export function DataTableRow({
  className,
  interactive = true,
  rowId,
  ...props
}: DataTableRowProps) {
  const ctx = React.useContext(DataTableContext);
  const selected = rowId && ctx ? ctx.isSelected(rowId) : false;

  return (
    <tr
      data-slot="data-table-row"
      data-state={selected ? 'selected' : undefined}
      className={cn(dataTableRowVariants({ interactive }), className)}
      {...props}
    />
  );
}

export function DataTableHead({
  className,
  numeric = false,
  sortKey,
  scope = 'col',
  children,
  ...props
}: DataTableHeadProps) {
  const ctx = React.useContext(DataTableContext);
  const isSortable = Boolean(sortKey && ctx);
  const activeSort =
    sortKey && ctx?.sort?.key === sortKey ? ctx.sort.direction : null;
  const ariaSort = isSortable
    ? activeSort === 'asc'
      ? 'ascending'
      : activeSort === 'desc'
        ? 'descending'
        : 'none'
    : undefined;

  return (
    <th
      data-slot="data-table-head"
      data-numeric={numeric ? 'true' : undefined}
      scope={scope}
      aria-sort={ariaSort}
      className={cn(dataTableHeadVariants({ numeric }), className)}
      {...props}
    >
      {isSortable && sortKey && ctx ? (
        <button
          type="button"
          onClick={() => ctx.toggleSort(sortKey)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-[var(--radius-tag,4px)] py-1 font-medium text-inherit transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            numeric && 'flex-row-reverse',
          )}
        >
          <span>{children}</span>
          {activeSort === 'asc' ? (
            <ArrowUpIcon className="size-3.5 text-primary" aria-hidden="true" />
          ) : activeSort === 'desc' ? (
            <ArrowDownIcon
              className="size-3.5 text-primary"
              aria-hidden="true"
            />
          ) : (
            <ArrowUpDownIcon
              className="size-3.5 opacity-45"
              aria-hidden="true"
            />
          )}
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function DataTableCell({
  className,
  numeric = false,
  ...props
}: DataTableCellProps) {
  return (
    <td
      data-slot="data-table-cell"
      data-numeric={numeric ? 'true' : undefined}
      className={cn(
        'px-3.5 py-2.5 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]',
        numeric &&
          'text-right font-mono [font-variant-numeric:tabular-nums_slashed-zero]',
        className,
      )}
      {...props}
    />
  );
}

export function DataTableCaption({
  className,
  ...props
}: DataTableCaptionProps) {
  return (
    <caption
      data-slot="data-table-caption"
      className={cn('mt-3 text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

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
