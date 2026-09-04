import { createContext, useContext } from 'react';
import type { FrozenColumnSelection, SortState } from './types';

export interface TablePreferenceValue extends Record<string, unknown> {
  columnOrder: string[];
  columnWidths?: Record<string, number>;
  hiddenColumnKeys?: string[];
  frozenColumns?: FrozenColumnSelection[];
  pinnedColumns?: string[];
  sorts: SortState[];
}

export interface TablePreferenceAdapter {
  load: (tableKey: string) => Promise<TablePreferenceValue | null>;
  reset: (tableKey: string) => Promise<TablePreferenceValue | null>;
  save: (
    tableKey: string,
    value: TablePreferenceValue,
    scope: 'personal' | 'system'
  ) => Promise<TablePreferenceValue | null>;
}

export const TablePreferenceContext = createContext<TablePreferenceAdapter | null>(null);

export function useTablePreferenceAdapter() {
  return useContext(TablePreferenceContext);
}
