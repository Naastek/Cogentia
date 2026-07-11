import { apiGet } from '../client';
import type { ApiResponse } from '../types';

export interface SalesDataReadiness extends Record<string, unknown> {
  platformOrders: number;
  stagedOrders: number;
  postedOrders: number;
  blockingExceptions: number;
}

export interface SalesDataTaskHistoryItem extends Record<string, unknown> {
  batchId: string;
  taskType: 'warehouse_outbound';
  taskLabel: string;
  status: string;
  sourceFilename: string;
  sourceType?: string;
  sourceLabel?: string;
  settlementMonth?: string;
  warehouseId: string;
  warehouseName: string;
  period: { start: string | null; end: string | null };
  rowCount: number;
  issueCount: number;
  createdAt: string;
  postedAt?: string;
}

export function getSalesDataReadiness(): Promise<ApiResponse<SalesDataReadiness>> {
  return apiGet('/sales-data/readiness');
}

export function listSalesDataTasks(): Promise<ApiResponse<SalesDataTaskHistoryItem[]>> {
  return apiGet('/sales-data/tasks');
}
