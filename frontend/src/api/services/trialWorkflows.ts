import { apiGet, apiPost } from '../client';
import type { ApiResponse } from '../types';

export interface SalesImportPreview {
  batchId: string;
  status: string;
  rows: Array<Record<string, string | number>>;
  fieldMapping: Array<Record<string, string | boolean>>;
  validationErrors: Array<{ rowNo: number; field: string; message: string }>;
}

export function previewSalesImport(csv: string): Promise<ApiResponse<SalesImportPreview>> {
  return apiPost('/sales-import/preview', { csv });
}

export function confirmSalesImport(batchId: string): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost('/sales-import/confirm', { batchId });
}

export function createCorrection(input: Record<string, unknown>): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost('/corrections', input);
}

export function createMonthCloseBatch(settlementMonth: string): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost('/month-close', { settlementMonth });
}

export function getMonthCloseBatch(settlementMonth: string): Promise<ApiResponse<Record<string, unknown>>> {
  return apiGet(`/month-close/${encodeURIComponent(settlementMonth)}`);
}

export function lockMonthClose(settlementMonth: string): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost(`/month-close/${encodeURIComponent(settlementMonth)}/lock`, {});
}

export function createPerformanceAttribution(input: Record<string, unknown>): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost('/performance-attributions', input);
}

export function previewCommission(input: Record<string, unknown>): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost('/commission/preview', input);
}

export function snapshotCommission(input: Record<string, unknown>): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost('/commission/snapshot', input);
}
