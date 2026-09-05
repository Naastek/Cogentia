import { apiGet } from '../client';
import type { ApiResponse } from '../types';

export type WorkbenchTaskStatus = 'available' | 'empty' | 'unavailable' | 'error';
export type WorkbenchTaskKind =
  | 'reconciliation_waiting_platform'
  | 'reconciliation_waiting_outbound'
  | 'sales_amount_attribution_pending'
  | 'sales_price_missing'
  | 'sales_identity_conflict'
  | 'goods_correction_pending'
  | 'content_identity_unmatched'
  | 'content_identity_pending'
  | 'warehouse_snapshot_missing';

export interface WorkbenchTask extends Record<string, unknown> {
  kind: WorkbenchTaskKind;
  title: string;
  objectType: 'sales_order' | 'goods' | 'content_video' | 'warehouse';
  unit: 'orders' | 'goods' | 'videos' | 'warehouses';
  reason: string;
  count: number | null;
  status: WorkbenchTaskStatus;
  scope: {
    dateBasis: 'settlement_month' | 'content_identity_status' | 'goods_correction_status' | 'current_warehouse_snapshot';
    period: string | null;
    allowedFilters: string[];
    filters: Record<string, string>;
  };
  deepLink: string;
}

export interface WorkbenchTasksResult extends Record<string, unknown> {
  month: string | null;
  tasks: WorkbenchTask[];
}

export function getWorkbenchTasks(input: { month?: string } = {}): Promise<ApiResponse<WorkbenchTasksResult>> {
  const params = new URLSearchParams();
  if (input.month) params.set('month', input.month);
  const query = params.toString();
  return apiGet(`/workbench/tasks${query ? `?${query}` : ''}`, { dedupeInFlight: true });
}
