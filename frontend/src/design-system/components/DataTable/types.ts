import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import type { StatusSemantic, TableDensity } from '../../tokens';

export interface Column<T = Record<string, unknown>> {
  key: keyof T & string;
  title: string;
  /** Columns in a group are kept adjacent and are moved or frozen together. */
  columnGroup?: string;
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

export type FrozenColumnSide = 'left' | 'right';

export interface FrozenColumnSelection {
  key: string;
  side: FrozenColumnSide;
}

export function isColumnReorderable<T>(column: Column<T>) {
  return column.reorderable !== false && column.title !== '操作';
}

export function isColumnHideable<T>(column: Column<T>) {
  return column.hideable !== false && column.title !== '操作';
}

export function normalizeHiddenColumnKeys<T>(columns: Column<T>[], requestedKeys: readonly string[] = []) {
  const columnsByKey = new Map<string, Column<T>>(columns.map((column) => [column.key, column]));
  const groupMembers = new Map<string, Column<T>[]>();
  for (const column of columns) {
    if (!column.columnGroup) continue;
    const members = groupMembers.get(column.columnGroup) ?? [];
    members.push(column);
    groupMembers.set(column.columnGroup, members);
  }
  const hiddenGroups = new Set<string>();
  const hiddenKeys = new Set<string>();
  for (const key of requestedKeys) {
    const column = columnsByKey.get(key);
    if (!column || !isColumnHideable(column)) continue;
    if (!column.columnGroup) {
      hiddenKeys.add(column.key);
      continue;
    }
    const members = groupMembers.get(column.columnGroup) ?? [];
    if (members.every(isColumnHideable)) {
      hiddenGroups.add(column.columnGroup);
    }
  }
  const normalized = columns.flatMap((column) => {
    if (column.columnGroup && hiddenGroups.has(column.columnGroup)) return [column.key];
    return hiddenKeys.has(column.key) ? [column.key] : [];
  });
  const businessColumns = columns.filter((column) => column.title !== '操作');
  if (businessColumns.length > 0 && businessColumns.every((column) => normalized.includes(column.key))) {
    const firstBusinessColumn = businessColumns[0];
    const visibleKeys = firstBusinessColumn?.columnGroup
      ? (groupMembers.get(firstBusinessColumn.columnGroup) ?? []).map((column) => column.key)
      : [firstBusinessColumn?.key];
    return normalized.filter((key) => !visibleKeys.includes(key));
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
  return normalizeColumnGroups(columns, normalizedKeys);
}

/**
 * A column group is an atomic layout unit.  The declaration order is its
 * canonical internal order, which also repairs preferences saved before the
 * group existed.
 */
export function normalizeColumnGroups<T>(columns: Column<T>[], order: readonly string[]) {
  const groupMembers = new Map<string, string[]>();
  const groupForKey = new Map<string, string>();
  for (const column of columns) {
    if (!column.columnGroup) continue;
    const members = groupMembers.get(column.columnGroup) ?? [];
    members.push(column.key);
    groupMembers.set(column.columnGroup, members);
    groupForKey.set(column.key, column.columnGroup);
  }
  const emittedGroups = new Set<string>();
  const normalized: string[] = [];
  for (const key of order) {
    const group = groupForKey.get(key);
    if (!group) {
      normalized.push(key);
      continue;
    }
    if (emittedGroups.has(group)) continue;
    normalized.push(...(groupMembers.get(group) ?? []));
    emittedGroups.add(group);
  }
  return normalized;
}

export function columnKeysForGroup<T>(columns: Column<T>[], key: string) {
  const column = columns.find((candidate) => candidate.key === key);
  if (!column?.columnGroup) return [key];
  return columns.filter((candidate) => candidate.columnGroup === column.columnGroup).map((candidate) => candidate.key);
}

export function normalizeFrozenColumns<T>(columns: Column<T>[], requested: readonly FrozenColumnSelection[] = []) {
  const columnKeys = new Set<string>(columns.map((column) => column.key));
  const requestedSideByKey = new Map<string, FrozenColumnSide>();
  for (const selection of requested) {
    if (columnKeys.has(selection.key) && (selection.side === 'left' || selection.side === 'right')) {
      requestedSideByKey.set(selection.key, selection.side);
    }
  }
  // A group cannot span frozen partitions.  The first declared group member
  // with a saved placement determines the group placement.
  for (const column of columns) {
    if (!column.columnGroup) continue;
    const keys = columnKeysForGroup(columns, column.key);
    const side = keys.map((key) => requestedSideByKey.get(key)).find(Boolean);
    if (side) keys.forEach((key) => requestedSideByKey.set(key, side));
  }
  return columns.flatMap((column) => {
    const side = requestedSideByKey.get(column.key);
    return side ? [{ key: column.key, side }] : [];
  });
}

/**
 * Pinned columns are an ordered leading partition. They are persisted
 * separately from column order so unpinning restores the base layout position.
 * A grouped column is an atomic pinning unit and retains declaration order.
 */
export function normalizePinnedColumns<T>(columns: Column<T>[], requested: readonly string[] = []) {
  const columnsByKey = new Map<string, Column<T>>(columns.map((column) => [column.key, column]));
  const emittedKeys = new Set<string>();
  const emittedGroups = new Set<string>();
  const normalized: string[] = [];

  for (const key of requested) {
    const column = columnsByKey.get(key);
    if (!column || !isColumnReorderable(column)) continue;
    if (!column.columnGroup) {
      if (!emittedKeys.has(column.key)) {
        normalized.push(column.key);
        emittedKeys.add(column.key);
      }
      continue;
    }
    if (emittedGroups.has(column.columnGroup)) continue;
    for (const member of columns) {
      if (member.columnGroup === column.columnGroup && isColumnReorderable(member) && !emittedKeys.has(member.key)) {
        normalized.push(member.key);
        emittedKeys.add(member.key);
      }
    }
    emittedGroups.add(column.columnGroup);
  }
  return normalized;
}

export interface SortState {
  field: string;
  direction: 'asc' | 'desc';
}

export interface DataTableLayout extends Record<string, unknown> {
  columnOrder: string[];
  columnWidths?: Record<string, number>;
  hiddenColumnKeys?: string[];
  frozenColumns?: FrozenColumnSelection[];
  pinnedColumns?: string[];
  sorts: SortState[];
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

export interface DataTableBuiltInView {
  /** Stable across releases; changing the label must not change this identifier. */
  viewId: string;
  name: string;
  layout: DataTableLayout;
  filters?: DataTableFilterValue;
}

export const standardDataTableTaskViewIds = {
  daily: 'task.daily',
  amountReview: 'task.amount-review',
  sourceTrace: 'task.source-trace'
} as const;

export interface DataTableSavedViewsConfig {
  builtInViews?: readonly DataTableBuiltInView[];
}

export interface DataTableProps<T = Record<string, unknown>> {
  columns: Column<T>[];
  preferenceKey?: string;
  /** Disable saved layout reads/writes for focused task tables. */
  preferences?: boolean;
  savedViews?: DataTableSavedViewsConfig;
  columnOrder?: string[];
  defaultColumnOrder?: string[];
  onColumnOrderChange?: (columnOrder: string[]) => void;
  hiddenColumnKeys?: string[];
  defaultHiddenColumnKeys?: string[];
  onHiddenColumnKeysChange?: (hiddenColumnKeys: string[]) => void;
  pinnedColumns?: string[];
  defaultPinnedColumns?: string[];
  onPinnedColumnsChange?: (pinnedColumns: string[]) => void;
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
  /** `true` keeps generated column filters local; `all` treats every filter as server-owned. */
  manualFiltering?: boolean | 'all';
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
