import { useEffect, useMemo, useRef, useState } from 'react';
import { getRuntimeUser } from '@lib/permission';
import { notification } from '../../overlays';
import { useTablePreferenceAdapter, type TablePreferenceValue } from './TablePreferenceAdapter';
import { normalizeColumnOrder, normalizeHiddenColumnKeys, type Column, type SortState } from './types';

const validTableKeyPattern = /^(?=.{1,200}$)(?=.*[A-Za-z0-9])[A-Za-z0-9._:/,|=-]+$/;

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

interface TableDefaults {
  tableKey: string;
  value: TablePreferenceValue;
}

interface UseTablePreferencesOptions<T> {
  columns: Column<T>[];
  currentColumnOrder: string[];
  currentColumnWidths: Record<string, number>;
  currentHiddenColumnKeys: string[];
  currentSorts: SortState[];
  defaultColumnOrder: string[];
  defaultColumnWidths: Record<string, number>;
  defaultHiddenColumnKeys: string[];
  defaultSorts: SortState[];
  enabled?: boolean;
  onApplyColumnOrder: (columnOrder: string[]) => void;
  onApplyColumnWidths: (columnWidths: Record<string, number>) => void;
  onApplyHiddenColumnKeys: (hiddenColumnKeys: string[]) => void;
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
  if (defaultsRef.current?.tableKey !== tableKey) {
    defaultsRef.current = {
      tableKey,
      value: {
        columnOrder: normalizeColumnOrder(options.columns, options.defaultColumnOrder),
        columnWidths: normalizeColumnWidths(options.columns, options.defaultColumnWidths),
        hiddenColumnKeys: normalizeHiddenColumnKeys(options.columns, options.defaultHiddenColumnKeys),
        sorts: normalizeSorts(options.columns, options.defaultSorts, options.sortMode)
      }
    };
  }
  const [pending, setPending] = useState(false);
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
    const nextSorts = normalizeSorts(current.columns, value.sorts, current.sortMode);
    const activeSorts = normalizeSorts(current.columns, current.currentSorts, current.sortMode);
    if (!sameColumnOrder(activeColumnOrder, nextColumnOrder)) {
      current.onApplyColumnOrder(nextColumnOrder);
    }
    if (!sameColumnWidths(activeColumnWidths, nextColumnWidths)) {
      current.onApplyColumnWidths(nextColumnWidths);
    }
    if (!sameColumnOrder(activeHiddenColumnKeys, nextHiddenColumnKeys)) {
      current.onApplyHiddenColumnKeys(nextHiddenColumnKeys);
    }
    if (!sameSorts(activeSorts, nextSorts)) {
      current.onApplySorts(nextSorts);
    }
  }

  function currentValue(): TablePreferenceValue {
    const current = optionsRef.current;
    return {
      columnOrder: normalizeColumnOrder(current.columns, current.currentColumnOrder),
      columnWidths: normalizeColumnWidths(current.columns, current.currentColumnWidths),
      hiddenColumnKeys: normalizeHiddenColumnKeys(current.columns, current.currentHiddenColumnKeys),
      sorts: normalizeSorts(current.columns, current.currentSorts, current.sortMode)
    };
  }

  useEffect(() => {
    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    setPending(false);
    const codeDefaults = defaultsRef.current?.tableKey === tableKey ? defaultsRef.current.value : { columnOrder: [], columnWidths: {}, hiddenColumnKeys: [], sorts: [] };
    const preferenceContext = `${enabled ? 'enabled' : 'disabled'}:${runtimeUserId ?? 'anonymous'}:${tableKey}`;
    const contextChanged = preferenceContextRef.current !== null && preferenceContextRef.current !== preferenceContext;
    preferenceContextRef.current = preferenceContext;
    if (enabled && contextChanged) {
      applyValue(codeDefaults);
    }
    if (!adapter || !enabled || !runtimeUserId) {
      return undefined;
    }
    void adapter.load(tableKey)
      .then((value) => {
        if (requestGenerationRef.current === generation) {
          applyValue(value ?? codeDefaults);
        }
      })
      .catch(() => {
        if (requestGenerationRef.current === generation) {
          applyValue(codeDefaults);
          notification.error('表格个性化设置加载失败，已使用当前默认设置。');
        }
      });
    return () => {
      requestGenerationRef.current += 1;
    };
  }, [adapter, enabled, runtimeUserId, tableKey]);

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
    } catch {
      if (requestGenerationRef.current === generation) {
        notification.error('表格个性化设置保存失败，请稍后重试。');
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
        const codeDefaults = defaultsRef.current?.tableKey === tableKey ? defaultsRef.current.value : { columnOrder: [], columnWidths: {}, hiddenColumnKeys: [], sorts: [] };
        applyValue(value ?? codeDefaults);
        notification.success('已恢复系统默认。');
      }
    } catch {
      if (requestGenerationRef.current === generation) {
        notification.error('恢复系统默认失败，请稍后重试。');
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
      const value = await adapter.save(tableKey, currentValue(), 'system');
      if (requestGenerationRef.current === generation) {
        if (value) {
          applyValue(value);
        }
        notification.success('系统默认已保存。');
      }
    } catch {
      if (requestGenerationRef.current === generation) {
        notification.error('系统默认保存失败，请稍后重试。');
      }
    } finally {
      if (requestGenerationRef.current === generation) {
        setPending(false);
      }
    }
  }

  return { canSetSystem, canWrite, pending, restoreSystem, savePersonal, saveSystem, tableKey };
}
