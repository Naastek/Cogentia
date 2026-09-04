import { apiDelete, apiGet, apiPut } from '../client';
import type { ApiResponse } from '../types';

export interface TablePreferenceSort {
  field: string;
  direction: 'asc' | 'desc';
}

export interface TablePreferenceFrozenColumn {
  key: string;
  side: 'left' | 'right';
}

export interface TablePreferenceValue extends Record<string, unknown> {
  columnOrder: string[];
  columnWidths?: Record<string, number>;
  hiddenColumnKeys?: string[];
  frozenColumns?: TablePreferenceFrozenColumn[];
  pinnedColumns?: string[];
  sorts: TablePreferenceSort[];
}

export interface ResolvedTablePreference {
  tableKey: string;
  source: 'personal' | 'system' | 'code';
  value: TablePreferenceValue | null;
}

function preferencePath(tableKey: string) {
  return `/table-preferences/${encodeURIComponent(tableKey)}`;
}

export function getTablePreference(tableKey: string): Promise<ApiResponse<ResolvedTablePreference>> {
  return apiGet(preferencePath(tableKey));
}

export function saveTablePreference(tableKey: string, value: TablePreferenceValue): Promise<ApiResponse<ResolvedTablePreference>> {
  return apiPut(preferencePath(tableKey), value);
}

export function deleteTablePreference(tableKey: string): Promise<ApiResponse<ResolvedTablePreference>> {
  return apiDelete(preferencePath(tableKey));
}

export function saveSystemTablePreference(tableKey: string, value: TablePreferenceValue): Promise<ApiResponse<ResolvedTablePreference>> {
  return apiPut(`${preferencePath(tableKey)}/system`, value);
}
