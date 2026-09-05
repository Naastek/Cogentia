import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '../client';
import type { ApiResponse } from '../types';
import type { TablePreferenceValue } from './tablePreferences';

export type TableViewScope = 'personal' | 'role' | 'system';

export interface TableViewDto {
  viewId: string;
  tableKey: string;
  scope: TableViewScope;
  name: string;
  layout: TablePreferenceValue;
  filters: Record<string, unknown>;
  version: number;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TableViewListDto {
  tableKey: string;
  pageKey: string;
  views: TableViewDto[];
  preferredViewId: string | null;
  preferredSource: 'personal' | 'role' | 'system' | 'legacy' | 'code';
}

export interface CreateTableViewInput extends Record<string, unknown> {
  name: string;
  scope: TableViewScope;
  ownerId?: string;
  layout: TablePreferenceValue;
  filters: Record<string, unknown>;
  isDefault?: boolean;
}

export interface UpdateTableViewInput extends Record<string, unknown> {
  version: number;
  name?: string;
  layout?: TablePreferenceValue;
  filters?: Record<string, unknown>;
  isDefault?: boolean;
}

function tableViewsPath(tableKey: string) {
  return `/table-views/${encodeURIComponent(tableKey)}`;
}

export function listTableViews(tableKey: string): Promise<ApiResponse<TableViewListDto>> {
  return apiGet(tableViewsPath(tableKey));
}

export function createTableView(tableKey: string, input: CreateTableViewInput): Promise<ApiResponse<TableViewDto>> {
  return apiPost(tableViewsPath(tableKey), input);
}

export function updateTableView(tableKey: string, viewId: string, input: UpdateTableViewInput): Promise<ApiResponse<TableViewDto>> {
  return apiPatch(`${tableViewsPath(tableKey)}/${encodeURIComponent(viewId)}`, input);
}

export function deleteTableView(tableKey: string, viewId: string, version: number): Promise<ApiResponse<{ deleted: true; viewId: string }>> {
  return apiDelete(`${tableViewsPath(tableKey)}/${encodeURIComponent(viewId)}?version=${encodeURIComponent(String(version))}`);
}

export function setPreferredTableView(tableKey: string, viewId: string | null): Promise<ApiResponse<TableViewListDto>> {
  return apiPut(`${tableViewsPath(tableKey)}/preferred`, { viewId });
}
