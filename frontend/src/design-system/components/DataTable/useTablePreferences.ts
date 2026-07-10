import { useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteTablePreference,
  getTablePreference,
  saveSystemTablePreference,
  saveTablePreference,
  type TablePreferenceValue
} from '../../../api/services/tablePreferences';
import { getRuntimeUser } from '@lib/permission';
import { showToast } from '../../overlays';
import { normalizeColumnOrder, type Column, type SortState } from './types';

const validTableKeyPattern = /^[A-Za-z0-9._:/,|=-]+$/;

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

export function deriveTablePreferenceKey(route: string, rowKey: string, columnKeys: readonly string[], explicitKey?: string) {
  return validLengthTableKey(explicitKey?.trim() || `${route || '/'}:${rowKey}:${columnKeys.join(',')}`);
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

interface TableDefaults {
  tableKey: string;
  value: TablePreferenceValue;
}

interface UseTablePreferencesOptions<T> {
  columns: Column<T>[];
  currentColumnOrder: string[];
  currentSorts: SortState[];
  defaultColumnOrder: string[];
  defaultSorts: SortState[];
  onApplyColumnOrder: (columnOrder: string[]) => void;
  onApplySorts: (sorts: SortState[]) => void;
  preferenceKey?: string;
  rowKey: string;
  sortMode: 'single' | 'multiple';
}

export function useTablePreferences<T>(options: UseTablePreferencesOptions<T>) {
  const runtimeUser = getRuntimeUser();
  const columnKeySignature = options.columns.map((column) => column.key).join(',');
  const tableKey = useMemo(
    () => deriveTablePreferenceKey(window.location.pathname, options.rowKey, columnKeySignature.split(','), options.preferenceKey),
    [columnKeySignature, options.preferenceKey, options.rowKey]
  );
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const defaultsRef = useRef<TableDefaults | null>(null);
  if (defaultsRef.current?.tableKey !== tableKey) {
    defaultsRef.current = {
      tableKey,
      value: {
        columnOrder: normalizeColumnOrder(options.columns, options.defaultColumnOrder),
        sorts: normalizeSorts(options.columns, options.defaultSorts, options.sortMode)
      }
    };
  }
  const [pending, setPending] = useState(false);
  const runtimeUserId = runtimeUser?.id;
  const canWrite = Boolean(runtimeUser && !runtimeUser.impersonation?.readOnly);
  const canSetSystem = Boolean(canWrite && runtimeUser?.roleId === 'system_admin');

  function applyValue(value: TablePreferenceValue) {
    const current = optionsRef.current;
    current.onApplyColumnOrder(normalizeColumnOrder(current.columns, value.columnOrder));
    current.onApplySorts(normalizeSorts(current.columns, value.sorts, current.sortMode));
  }

  function currentValue(): TablePreferenceValue {
    const current = optionsRef.current;
    return {
      columnOrder: normalizeColumnOrder(current.columns, current.currentColumnOrder),
      sorts: normalizeSorts(current.columns, current.currentSorts, current.sortMode)
    };
  }

  useEffect(() => {
    if (!runtimeUserId) {
      return undefined;
    }
    let active = true;
    void getTablePreference(tableKey)
      .then((response) => {
        if (active && response.data.value) {
          applyValue(response.data.value);
        }
      })
      .catch(() => {
        if (active) {
          showToast('error', '表格个性化设置加载失败，已使用当前默认设置。');
        }
      });
    return () => {
      active = false;
    };
  }, [runtimeUserId, tableKey]);

  async function savePersonal() {
    if (!canWrite || pending) {
      return;
    }
    setPending(true);
    try {
      await saveTablePreference(tableKey, currentValue());
      showToast('success', '本表排序个性化设置已保存。');
    } catch {
      showToast('error', '表格个性化设置保存失败，请稍后重试。');
    } finally {
      setPending(false);
    }
  }

  async function restoreSystem() {
    if (!canWrite || pending) {
      return;
    }
    setPending(true);
    try {
      const response = await deleteTablePreference(tableKey);
      applyValue(response.data.value ?? defaultsRef.current?.value ?? { columnOrder: [], sorts: [] });
      showToast('success', '已恢复系统默认。');
    } catch {
      showToast('error', '恢复系统默认失败，请稍后重试。');
    } finally {
      setPending(false);
    }
  }

  async function saveSystem() {
    if (!canSetSystem || pending) {
      return;
    }
    setPending(true);
    try {
      await saveSystemTablePreference(tableKey, currentValue());
      showToast('success', '系统默认已保存。');
    } catch {
      showToast('error', '系统默认保存失败，请稍后重试。');
    } finally {
      setPending(false);
    }
  }

  return { canSetSystem, canWrite, pending, restoreSystem, savePersonal, saveSystem, tableKey };
}
