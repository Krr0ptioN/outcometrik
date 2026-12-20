'use client';

import { useMemo, useState } from 'react';
import {
  Button,
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableContainer,
  DataTableContent,
  DataTableEmpty,
  DataTableHead,
  DataTableHeader,
  DataTablePagination,
  DataTableRow,
  DataTableSearch,
  DataTableToolbar,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@outcometrik/ui';
import type { CatalogResource, CatalogRow } from './api';
import { CatalogRecordForm } from './catalog-record-form';
import {
  CATALOG_RESOURCE_COLUMNS,
  CATALOG_RESOURCES,
  recordLabel,
  type CatalogData,
} from './catalog-schema';

function statusTone(value: string) {
  if (['active', 'approved', 'completed', 'enrolled'].includes(value)) {
    return 'bg-[var(--status-success-fg)]';
  }
  if (['proposed', 'pending'].includes(value)) {
    return 'bg-[var(--status-warn-fg)]';
  }
  if (['withdrawn', 'incomplete', 'inactive'].includes(value)) {
    return 'bg-[var(--status-danger-fg)]';
  }
  return 'bg-muted-foreground';
}

function cellText(
  resource: CatalogResource,
  key: string,
  row: CatalogRow,
  data: CatalogData,
) {
  const value = row[key];
  if (value === undefined || value === null || value === '') return '—';
  if (key === 'active') return value ? 'Active' : 'Inactive';

  if (key === 'program' || key === 'course') {
    const relatedResource = key === 'program' ? 'programs' : 'courses';
    const related = data[relatedResource].find(
      (record) => record.id === String(value),
    );
    return related
      ? recordLabel(relatedResource, related, data)
      : String(value);
  }

  if (key === 'term' || key === 'admitted_term') {
    const term = data.terms.find((record) => record.id === String(value));
    return term
      ? [term.year, term.season].filter(Boolean).join(' · ')
      : String(value);
  }

  if (key === 'offering') {
    const offering = data.offerings.find(
      (record) => record.id === String(value),
    );
    return offering ? recordLabel('offerings', offering, data) : String(value);
  }

  if (key === 'effective_from' || key === 'effective_to') {
    return String(value).slice(0, 10);
  }

  return String(value);
}

export function CatalogResourceTable({
  resource,
  data,
  institutionId,
  onSaved,
}: {
  resource: CatalogResource;
  data: CatalogData;
  institutionId: string;
  onSaved: (resource: CatalogResource) => void;
}) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const rows = data[resource];
  const columns = CATALOG_RESOURCE_COLUMNS[resource];
  const definition = CATALOG_RESOURCES.find((item) => item.id === resource);
  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) =>
      columns.some((column) =>
        cellText(resource, column.key, row, data).toLowerCase().includes(query),
      ),
    );
  }, [columns, data, resource, rows, search]);
  const pageRows = filteredRows.slice((page - 1) * 25, page * 25);

  return (
    <Dialog open={createOpen} onOpenChange={setCreateOpen}>
      <DataTable
        density="compact"
        search={search}
        onSearchChange={setSearch}
        page={page}
        onPageChange={setPage}
        pageSize={25}
        totalCount={filteredRows.length}
      >
        <DataTableToolbar>
          <div>
            <h2 className="text-sm font-semibold tracking-tight">
              {definition?.label} records
            </h2>
            <p className="text-xs text-muted-foreground">
              {filteredRows.length}{' '}
              {filteredRows.length === 1 ? 'record' : 'records'}
              {search && ` matching “${search}”`}
            </p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <DataTableSearch
              label={`Search ${definition?.label.toLowerCase()} records`}
              placeholder="Search records…"
            />
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              Add new
            </Button>
          </div>
        </DataTableToolbar>

        <DataTableContainer>
          <DataTableContent aria-label={`${definition?.label} records`}>
            <DataTableHeader>
              <DataTableRow interactive={false}>
                {columns.map((column) => (
                  <DataTableHead key={column.key} numeric={column.numeric}>
                    {column.label}
                  </DataTableHead>
                ))}
              </DataTableRow>
            </DataTableHeader>
            <DataTableBody>
              {pageRows.length === 0 ? (
                <DataTableEmpty colSpan={columns.length}>
                  {rows.length === 0
                    ? `No ${definition?.label.toLowerCase()} records yet.`
                    : `No ${definition?.label.toLowerCase()} records match “${search}”.`}
                </DataTableEmpty>
              ) : (
                pageRows.map((row) => (
                  <DataTableRow key={row.id} rowId={row.id}>
                    {columns.map((column) => {
                      const value = cellText(resource, column.key, row, data);
                      return (
                        <DataTableCell
                          key={column.key}
                          numeric={column.numeric}
                          className={
                            column.numeric || column.monospace
                              ? 'font-mono text-xs tabular-nums'
                              : undefined
                          }
                        >
                          {column.key === 'status' ||
                          column.key === 'active' ? (
                            <span className="inline-flex items-center gap-2 text-xs">
                              <span
                                aria-hidden="true"
                                className={`size-1.5 rounded-full ${statusTone(value.toLowerCase())}`}
                              />
                              {value}
                            </span>
                          ) : (
                            value
                          )}
                        </DataTableCell>
                      );
                    })}
                  </DataTableRow>
                ))
              )}
            </DataTableBody>
          </DataTableContent>
        </DataTableContainer>
        {filteredRows.length > 25 && (
          <DataTablePagination
            itemLabel={`${definition?.label.toLowerCase()} records`}
          />
        )}
      </DataTable>

      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add {definition?.label.toLowerCase()}</DialogTitle>
          <DialogDescription>{definition?.description}</DialogDescription>
        </DialogHeader>
        <CatalogRecordForm
          key={`${institutionId}-${resource}`}
          resource={resource}
          institutionId={institutionId}
          data={data}
          onSaved={() => {
            onSaved(resource);
            setCreateOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
