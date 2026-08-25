import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import type { StatusSemantic, TableDensity } from '../../tokens';

export interface Column<T = Record<string, unknown>> {
  key: keyof T & string;
  title: string;
  width?: number | 'auto';
  minWidth?: number;
  maxWidth?: number;
  align?: 'left' | 'right' | 'center';
  frozen?: 'left' | 'right' | boolean;
  reorderable?: boolean;
  hideable?: boolean;
  sortable?: boolean;
  type?: 'text' | 'money' | 'percent' | 'date' | 'quantity' | 'status';
  sensitive?: boolean;
  render?: (row: T) => ReactNode;
  truncate?: (row: T) => string;
}

export function isColumnReorderable<T>(column: Column<T>) {
  return column.reorderable !== false && column.title !== '操作';
}

export function isColumnHideable<T>(column: Column<T>) {
  return column.hideable !== false && column.title !== '操作';
}

export function normalizeHiddenColumnKeys<T>(columns: Column<T>[], requestedKeys: readonly string[] = []) {
  const hideableKeys = new Set<string>(columns.filter(isColumnHideable).map((column) => column.key));
  const normalized = requestedKeys.filter((key, index) => hideableKeys.has(key) && requestedKeys.indexOf(key) === index);
  const businessColumns = columns.filter((column) => column.title !== '操作');
  if (businessColumns.length > 0 && businessColumns.every((column) => normalized.includes(column.key))) {
    return normalized.filter((key) => key !== businessColumns[0]?.key);
  }
  return normalized;
}

export function normalizeColumnOrder<T>(columns: Column<T>[], requestedOrder: readonly string[] = []) {
  const columnsByKey = new Map<string, Column<T>>(columns.map((column) => [column.key, column]));
  const normalizedKeys: string[] = [];
  const seen = new Set<string>();

  for (const key of requestedOrder) {
    const column = columnsByKey.get(key);
    if (column && isColumnReorderable(column) && !seen.has(key)) {
      normalizedKeys.push(key);
      seen.add(key);
    }
  }
  for (const column of columns) {
    if (isColumnReorderable(column) && !seen.has(column.key)) {
      normalizedKeys.push(column.key);
      seen.add(column.key);
    }
  }
  for (const column of columns) {
    if (!isColumnReorderable(column) && !seen.has(column.key)) {
      normalizedKeys.push(column.key);
      seen.add(column.key);
    }
  }
  return normalizedKeys;
}

export interface SortState {
  field: string;
  direction: 'asc' | 'desc';
}

export type DataTableFilterValue = Record<string, unknown>;

export interface DataTableDateRange {
  from: string;
  to?: string | null;
}

export interface DataTableFilterDef<T = Record<string, unknown>> {
  key: string;
  label: string;
  type: 'select' | 'multiSelect' | 'dateRange' | 'boolean' | 'search' | 'numberRange';
  options?: Array<{ label: string; value: string | number }>;
  placeholder?: string;
  field?: keyof T & string;
  getRowRange?: (row: T) => DataTableDateRange;
  match?: (row: T, value: unknown, filterValue: DataTableFilterValue) => boolean;
}

export interface SelectionState<T = Record<string, unknown>> {
  selectedKeys: Array<string | number>;
  onChange: (keys: Array<string | number>, rows: T[]) => void;
}

export interface DataTableExportPayload<T = Record<string, unknown>> {
  scope: string;
  columns: Column<T>[];
  rows: T[];
}

export type DataTableRowActivationEvent = MouseEvent<HTMLTableRowElement> | KeyboardEvent<HTMLTableRowElement>;
export type DataTableRowPopup = boolean | 'menu' | 'listbox' | 'tree' | 'grid' | 'dialog';

export interface DataTableProps<T = Record<string, unknown>> {
  columns: Column<T>[];
  preferenceKey?: string;
  columnOrder?: string[];
  defaultColumnOrder?: string[];
  onColumnOrderChange?: (columnOrder: string[]) => void;
  hiddenColumnKeys?: string[];
  defaultHiddenColumnKeys?: string[];
  onHiddenColumnKeysChange?: (hiddenColumnKeys: string[]) => void;
  rows: T[];
  rowKey: keyof T & string;
  density?: TableDensity | 'default';
  fit?: 'fill' | 'content';
  sort?: SortState;
  sorts?: SortState[];
  sortMode?: 'single' | 'multiple';
  onSortChange?: (sort: SortState) => void;
  onSortsChange?: (sorts: SortState[]) => void;
  filters?: DataTableFilterDef<T>[];
  filterValue?: DataTableFilterValue;
  defaultFilterValue?: DataTableFilterValue;
  filterMode?: 'instant' | 'apply';
  manualFiltering?: boolean;
  quickSearch?: boolean;
  onFilterChange?: (value: DataTableFilterValue) => void;
  onFilteredRowsChange?: (rows: T[]) => void;
  filterPredicate?: (row: T, value: DataTableFilterValue) => boolean;
  selection?: SelectionState<T>;
  pagination?: { page: number; pageSize: number; total: number; mode?: 'paged' | 'virtual' };
  loading?: boolean;
  error?: { message: string; code?: string } | null;
  noPermission?: boolean;
  requiredPermission?: string;
  emptyState?: { title: string; description?: string; action?: { label: string; onClick: () => void } };
  rowStatus?: (row: T) => StatusSemantic | undefined;
  toolbar?: {
    accessory?: ReactNode;
    densityToggle?: boolean;
    columnToggle?: boolean;
    export?: {
      scope: string;
      permission?: string;
      onExport?: (payload: DataTableExportPayload<T>) => void | Promise<void>;
    };
  };
  frozenLeft?: number;
  frozenRight?: number;
  onRowClick?: (row: T, event: DataTableRowActivationEvent) => void;
  rowActivationDescription?: (row: T) => string;
  rowActivationHasPopup?: DataTableRowPopup;
}
