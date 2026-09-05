import { createContext, useContext } from 'react';
import type { DataTableLayout } from './types';

export type TablePreferenceValue = DataTableLayout;

export type SavedTableViewScope = 'personal' | 'role' | 'system';

export interface SavedTableView {
  viewId: string;
  tableKey: string;
  scope: SavedTableViewScope;
  name: string;
  layout: TablePreferenceValue;
  filters: Record<string, unknown>;
  version: number;
  isDefault: boolean;
}

export interface SavedTableViewList {
  views: SavedTableView[];
  preferredViewId: string | null;
  preferredSource: 'personal' | 'role' | 'system' | 'legacy' | 'code';
}

export interface SaveTableViewInput extends Record<string, unknown> {
  name: string;
  scope: SavedTableViewScope;
  ownerId?: string;
  layout: TablePreferenceValue;
  filters: Record<string, unknown>;
  isDefault?: boolean;
}

export interface TablePreferenceAdapter {
  load: (tableKey: string) => Promise<TablePreferenceValue | null>;
  reset: (tableKey: string) => Promise<TablePreferenceValue | null>;
  save: (
    tableKey: string,
    value: TablePreferenceValue,
    scope: 'personal' | 'system'
  ) => Promise<TablePreferenceValue | null>;
  listViews?: (tableKey: string) => Promise<SavedTableViewList>;
  createView?: (tableKey: string, input: SaveTableViewInput) => Promise<SavedTableView>;
  updateView?: (tableKey: string, viewId: string, input: { version: number; name?: string; layout?: TablePreferenceValue; filters?: Record<string, unknown>; isDefault?: boolean }) => Promise<SavedTableView>;
  deleteView?: (tableKey: string, viewId: string, version: number) => Promise<void>;
  setPreferredView?: (tableKey: string, viewId: string | null) => Promise<SavedTableViewList>;
}

export const TablePreferenceContext = createContext<TablePreferenceAdapter | null>(null);

export function useTablePreferenceAdapter() {
  return useContext(TablePreferenceContext);
}
