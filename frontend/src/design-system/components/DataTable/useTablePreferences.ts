import { useEffect, useMemo, useRef, useState } from 'react';
import { getRuntimeUser } from '@lib/permission';
import { notification } from '../../overlays';
import { useTablePreferenceAdapter, type TablePreferenceValue } from './TablePreferenceAdapter';
import { normalizeColumnOrder, normalizeFrozenColumns, normalizeHiddenColumnKeys, normalizePinnedColumns, type Column, type FrozenColumnSelection, type SortState } from './types';

const validTableKeyPattern = /^(?=.{1,200}$)(?=.*[A-Za-z0-9])[A-Za-z0-9._:/,|=-]+$/;
const maximumSavedColumns = 1024;

function stableHash(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function validLengthTableKey(value: string) {
  if (value && value.length <= 200 && validTableKeyPattern.test(value)) {
    return value;
  }
  const cleaned = value.replace(/[^A-Za-z0-9._:/,|=-]+/g, '_') || 'table';
  const suffix = `:h${stableHash(value)}`;
  return `${cleaned.slice(0, 200 - suffix.length)}${suffix}`;
}

export function deriveTablePreferenceKey(route: string, rowKey: string, explicitKey?: string) {
  return validLengthTableKey(explicitKey?.trim() || `${route || '/'}:${rowKey}`);
}

function normalizeSorts<T>(columns: Column<T>[], requestedSorts: readonly SortState[], sortMode: 'single' | 'multiple') {
  const sortableKeys = new Set(columns.filter((column) => column.sortable).map((column) => column.key));
  const seen = new Set<string>();
  const normalized = requestedSorts.filter((sort) => {
    if (!sortableKeys.has(sort.field as keyof T & string) || seen.has(sort.field)) {
      return false;
    }
    seen.add(sort.field);
    return true;
  });
  return sortMode === 'single' ? normalized.slice(0, 1) : normalized;
}

function sameColumnOrder(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

function sameSorts(left: readonly SortState[], right: readonly SortState[]) {
  return left.length === right.length && left.every((sort, index) => sort.field === right[index]?.field && sort.direction === right[index]?.direction);
}

function normalizeColumnWidths<T>(columns: Column<T>[], requestedWidths: Readonly<Record<string, number>> | undefined) {
  const columnKeys = new Set<string>(columns.map((column) => column.key));
  return Object.fromEntries(
    Object.entries(requestedWidths ?? {}).filter(([key, width]) => columnKeys.has(key) && Number.isFinite(width) && width >= 48 && width <= 1200)
  );
}

function sameColumnWidths(left: Readonly<Record<string, number>>, right: Readonly<Record<string, number>>) {
  const leftEntries = Object.entries(left);
  return leftEntries.length === Object.keys(right).length && leftEntries.every(([key, width]) => right[key] === width);
}

function sameFrozenColumns(left: readonly FrozenColumnSelection[], right: readonly FrozenColumnSelection[]) {
  return left.length === right.length && left.every((selection, index) => selection.key === right[index]?.key && selection.side === right[index]?.side);
}

function withoutPinnedFrozenColumns<T>(columns: Column<T>[], frozenColumns: readonly FrozenColumnSelection[], pinnedColumns: readonly string[]) {
  const pinnedKeys = new Set(pinnedColumns);
  return normalizeFrozenColumns(columns, frozenColumns.filter((selection) => !pinnedKeys.has(selection.key)));
}

interface TableDefaults {
  tableKey: string;
  value: TablePreferenceValue;
}

interface UseTablePreferencesOptions<T> {
  columns: Column<T>[];
  currentColumnOrder: string[];
  currentColumnWidths: Record<string, number>;
  currentHiddenColumnKeys: string[];
  currentFrozenColumns: FrozenColumnSelection[];
  currentPinnedColumns: string[];
  currentSorts: SortState[];
  defaultColumnOrder: string[];
  defaultColumnWidths: Record<string, number>;
  defaultHiddenColumnKeys: string[];
  defaultFrozenColumns: FrozenColumnSelection[];
  defaultPinnedColumns?: string[];
  defaultSorts: SortState[];
  enabled?: boolean;
  onApplyColumnOrder: (columnOrder: string[]) => void;
  onApplyColumnWidths: (columnWidths: Record<string, number>) => void;
  onApplyHiddenColumnKeys: (hiddenColumnKeys: string[]) => void;
  onApplyFrozenColumns: (frozenColumns: FrozenColumnSelection[]) => void;
  onApplyPinnedColumns: (pinnedColumns: string[]) => void;
  onApplySorts: (sorts: SortState[]) => void;
  preferenceKey?: string;
  rowKey: string;
  sortMode: 'single' | 'multiple';
}

export function useTablePreferences<T>(options: UseTablePreferencesOptions<T>) {
  const adapter = useTablePreferenceAdapter();
  const runtimeUser = getRuntimeUser();
  const routePathname = window.location.pathname;
  const tableKey = useMemo(
    () => deriveTablePreferenceKey(routePathname, options.rowKey, options.preferenceKey),
    [options.preferenceKey, options.rowKey, routePathname]
  );
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const defaultsRef = useRef<TableDefaults | null>(null);
  const resolvedPreferenceRef = useRef<TablePreferenceValue | null>(null);
  const appliedPreferenceForKnownColumnsRef = useRef<TablePreferenceValue | null>(null);
  const knownColumnKeysRef = useRef<string[]>(options.columns.map((column) => column.key));
  if (defaultsRef.current?.tableKey !== tableKey) {
    defaultsRef.current = {
      tableKey,
      value: {
        columnOrder: normalizeColumnOrder(options.columns, options.defaultColumnOrder),
        columnWidths: normalizeColumnWidths(options.columns, options.defaultColumnWidths),
        hiddenColumnKeys: normalizeHiddenColumnKeys(options.columns, options.defaultHiddenColumnKeys),
        frozenColumns: normalizeFrozenColumns(options.columns, options.defaultFrozenColumns),
        pinnedColumns: normalizePinnedColumns(options.columns, options.defaultPinnedColumns),
        sorts: normalizeSorts(options.columns, options.defaultSorts, options.sortMode)
      }
    };
  }
  const [pending, setPending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const requestGenerationRef = useRef(0);
  const preferenceContextRef = useRef<string | null>(null);
  const runtimeUserId = runtimeUser?.id;
  const enabled = Boolean(adapter && options.enabled !== false);
  const canWrite = Boolean(enabled && runtimeUser && !runtimeUser.impersonation?.readOnly);
  const canSetSystem = Boolean(canWrite && runtimeUser?.roleId === 'system_admin');

  function applyValue(value: TablePreferenceValue) {
    const current = optionsRef.current;
    const nextColumnOrder = normalizeColumnOrder(current.columns, value.columnOrder);
    const activeColumnOrder = normalizeColumnOrder(current.columns, current.currentColumnOrder);
    const nextColumnWidths = normalizeColumnWidths(current.columns, value.columnWidths);
    const activeColumnWidths = normalizeColumnWidths(current.columns, current.currentColumnWidths);
    const nextHiddenColumnKeys = normalizeHiddenColumnKeys(current.columns, value.hiddenColumnKeys);
    const activeHiddenColumnKeys = normalizeHiddenColumnKeys(current.columns, current.currentHiddenColumnKeys);
    // Older saved layouts omit this field. Keep the code default for those
    // records; an explicit empty array is the user's unpin action.
    const nextPinnedColumns = normalizePinnedColumns(
      current.columns,
      value.pinnedColumns === undefined ? current.defaultPinnedColumns : value.pinnedColumns
    );
    const activePinnedColumns = normalizePinnedColumns(current.columns, current.currentPinnedColumns);
    // Preferences created before frozen placements were introduced have no
    // `frozenColumns` field. Preserve the code defaults for those layouts;
    // an explicit empty array still means that the user unfroze every column.
    const nextFrozenColumns = withoutPinnedFrozenColumns(
      current.columns,
      value.frozenColumns === undefined ? current.defaultFrozenColumns : value.frozenColumns,
      nextPinnedColumns
    );
    const activeFrozenColumns = withoutPinnedFrozenColumns(current.columns, current.currentFrozenColumns, activePinnedColumns);
    const nextSorts = normalizeSorts(current.columns, value.sorts, current.sortMode);
    const activeSorts = normalizeSorts(current.columns, current.currentSorts, current.sortMode);
    appliedPreferenceForKnownColumnsRef.current = {
      columnOrder: nextColumnOrder,
      columnWidths: nextColumnWidths,
      hiddenColumnKeys: nextHiddenColumnKeys,
      frozenColumns: nextFrozenColumns,
      pinnedColumns: nextPinnedColumns,
      sorts: nextSorts
    };
    if (!sameColumnOrder(activeColumnOrder, nextColumnOrder)) {
      current.onApplyColumnOrder(nextColumnOrder);
    }
    if (!sameColumnWidths(activeColumnWidths, nextColumnWidths)) {
      current.onApplyColumnWidths(nextColumnWidths);
    }
    if (!sameColumnOrder(activeHiddenColumnKeys, nextHiddenColumnKeys)) {
      current.onApplyHiddenColumnKeys(nextHiddenColumnKeys);
    }
    if (!sameFrozenColumns(activeFrozenColumns, nextFrozenColumns)) {
      current.onApplyFrozenColumns(nextFrozenColumns);
    }
    if (!sameColumnOrder(activePinnedColumns, nextPinnedColumns)) {
      current.onApplyPinnedColumns(nextPinnedColumns);
    }
    if (!sameSorts(activeSorts, nextSorts)) {
      current.onApplySorts(nextSorts);
    }
  }

  function currentLayoutMatches(value: TablePreferenceValue) {
    const current = optionsRef.current;
    return sameColumnOrder(normalizeColumnOrder(current.columns, current.currentColumnOrder), normalizeColumnOrder(current.columns, value.columnOrder))
      && sameColumnWidths(normalizeColumnWidths(current.columns, current.currentColumnWidths), normalizeColumnWidths(current.columns, value.columnWidths))
      && sameColumnOrder(normalizeHiddenColumnKeys(current.columns, current.currentHiddenColumnKeys), normalizeHiddenColumnKeys(current.columns, value.hiddenColumnKeys))
      && sameFrozenColumns(
        withoutPinnedFrozenColumns(current.columns, current.currentFrozenColumns, normalizePinnedColumns(current.columns, current.currentPinnedColumns)),
        withoutPinnedFrozenColumns(
          current.columns,
          value.frozenColumns === undefined ? current.defaultFrozenColumns : value.frozenColumns,
          normalizePinnedColumns(current.columns, value.pinnedColumns === undefined ? current.defaultPinnedColumns : value.pinnedColumns)
        )
      )
      && sameColumnOrder(
        normalizePinnedColumns(current.columns, current.currentPinnedColumns),
        normalizePinnedColumns(current.columns, value.pinnedColumns === undefined ? current.defaultPinnedColumns : value.pinnedColumns)
      )
      && sameSorts(normalizeSorts(current.columns, current.currentSorts, current.sortMode), normalizeSorts(current.columns, value.sorts, current.sortMode));
  }

  function currentValue(): TablePreferenceValue {
    const current = optionsRef.current;
    const columnOrder = normalizeColumnOrder(current.columns, current.currentColumnOrder);
    if (columnOrder.length > maximumSavedColumns) {
      throw new Error(`当前表格共有 ${columnOrder.length} 列，超过可保存布局的 ${maximumSavedColumns} 列上限。`);
    }
    const pinnedColumns = normalizePinnedColumns(current.columns, current.currentPinnedColumns);
    return {
      columnOrder,
      columnWidths: normalizeColumnWidths(current.columns, current.currentColumnWidths),
      hiddenColumnKeys: normalizeHiddenColumnKeys(current.columns, current.currentHiddenColumnKeys),
      frozenColumns: withoutPinnedFrozenColumns(current.columns, current.currentFrozenColumns, pinnedColumns),
      pinnedColumns,
      sorts: normalizeSorts(current.columns, current.currentSorts, current.sortMode)
    };
  }

  useEffect(() => {
    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    setPending(false);
    setLoaded(false);
    const codeDefaults = defaultsRef.current?.tableKey === tableKey ? defaultsRef.current.value : { columnOrder: [], columnWidths: {}, hiddenColumnKeys: [], frozenColumns: [], pinnedColumns: [], sorts: [] };
    resolvedPreferenceRef.current = codeDefaults;
    appliedPreferenceForKnownColumnsRef.current = null;
    knownColumnKeysRef.current = optionsRef.current.columns.map((column) => column.key);
    const preferenceContext = `${enabled ? 'enabled' : 'disabled'}:${runtimeUserId ?? 'anonymous'}:${tableKey}`;
    const contextChanged = preferenceContextRef.current !== null && preferenceContextRef.current !== preferenceContext;
    preferenceContextRef.current = preferenceContext;
    if (enabled && contextChanged) {
      applyValue(codeDefaults);
    }
    if (!adapter || !enabled || !runtimeUserId) {
      setLoaded(true);
      return undefined;
    }
    void adapter.load(tableKey)
      .then((value) => {
        if (requestGenerationRef.current === generation) {
          const resolvedValue = value ?? codeDefaults;
          resolvedPreferenceRef.current = resolvedValue;
          applyValue(resolvedValue);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (requestGenerationRef.current === generation) {
          resolvedPreferenceRef.current = codeDefaults;
          applyValue(codeDefaults);
          notification.error('表格个性化设置加载失败，已使用当前默认设置。');
          setLoaded(true);
        }
      });
    return () => {
      requestGenerationRef.current += 1;
    };
  }, [adapter, enabled, runtimeUserId, tableKey]);

  // A table may resolve its account layout before asynchronous data reveals
  // conditional columns (for example, raw-source fields). Keep that raw
  // layout until those keys exist, then reconcile it once instead of losing
  // widths, visibility, order, or frozen placement for the late columns.
  useEffect(() => {
    const currentColumns = options.columns.map((column) => column.key);
    const previousKeys = knownColumnKeysRef.current;
    if (sameColumnOrder(previousKeys, currentColumns)) return;
    knownColumnKeysRef.current = currentColumns;
    const previousKeySet = new Set(previousKeys);
    if (!currentColumns.some((key) => !previousKeySet.has(key))) return;
    const appliedValue = appliedPreferenceForKnownColumnsRef.current;
    if (!resolvedPreferenceRef.current || !appliedValue || !currentLayoutMatches(appliedValue)) return;
    applyValue(resolvedPreferenceRef.current);
  }, [options.columns, tableKey]);

  async function savePersonal() {
    if (!adapter || !canWrite || pending) {
      return;
    }
    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    setPending(true);
    try {
      await adapter.save(tableKey, currentValue(), 'personal');
      if (requestGenerationRef.current === generation) {
        notification.success('已保存为你的默认视图。');
      }
    } catch (error) {
      if (requestGenerationRef.current === generation) {
        notification.error(preferenceErrorMessage(error, '保存我的布局失败，请稍后重试。'));
      }
    } finally {
      if (requestGenerationRef.current === generation) {
        setPending(false);
      }
    }
  }

  async function restoreSystem() {
    if (!adapter || !canWrite || pending) {
      return;
    }
    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    setPending(true);
    try {
      const value = await adapter.reset(tableKey);
      if (requestGenerationRef.current === generation) {
        const codeDefaults = defaultsRef.current?.tableKey === tableKey ? defaultsRef.current.value : { columnOrder: [], columnWidths: {}, hiddenColumnKeys: [], frozenColumns: [], pinnedColumns: [], sorts: [] };
        const resolvedValue = value ?? codeDefaults;
        resolvedPreferenceRef.current = resolvedValue;
        applyValue(resolvedValue);
        notification.success('已恢复系统默认。');
      }
    } catch (error) {
      if (requestGenerationRef.current === generation) {
        notification.error(preferenceErrorMessage(error, '恢复默认布局失败，请稍后重试。'));
      }
    } finally {
      if (requestGenerationRef.current === generation) {
        setPending(false);
      }
    }
  }

  async function saveSystem() {
    if (!adapter || !canSetSystem || pending) {
      return;
    }
    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    setPending(true);
    try {
      const savedValue = currentValue();
      const value = await adapter.save(tableKey, savedValue, 'system');
      if (requestGenerationRef.current === generation) {
        const resolvedValue = value ?? savedValue;
        resolvedPreferenceRef.current = resolvedValue;
        applyValue(resolvedValue);
        notification.success('系统默认已保存。');
      }
    } catch (error) {
      if (requestGenerationRef.current === generation) {
        notification.error(preferenceErrorMessage(error, '设为全员默认布局失败，请稍后重试。'));
      }
    } finally {
      if (requestGenerationRef.current === generation) {
        setPending(false);
      }
    }
  }

  return {
    applyLayout: applyValue,
    canSetSystem,
    canWrite,
    loaded,
    pending,
    restoreSystem,
    savePersonal,
    saveSystem,
    snapshotLayout: currentValue,
    tableKey
  };
}

function preferenceErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message.trim() && error.message.length <= 120) {
    return error.message;
  }
  return fallback;
}
