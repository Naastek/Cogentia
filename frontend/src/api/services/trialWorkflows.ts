import { apiGet, apiPost } from '../client';
import type { ApiResponse } from '../types';

export function createCorrection(input: Record<string, unknown>): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost('/corrections', input);
}

export function createMonthCloseBatch(settlementMonth: string): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost('/month-close', { settlementMonth });
}

export function getMonthCloseBatch(settlementMonth: string): Promise<ApiResponse<Record<string, unknown>>> {
  return apiGet(`/month-close/${encodeURIComponent(settlementMonth)}`);
}

export interface MonthClosePreflight {
  settlementMonth: string;
  locked: boolean;
  canClose: boolean;
  confirmedImportBatches: number;
  pendingImportBatches: number;
  totalOrders: number;
  assignedOrders: number;
  unassignedOrders: number;
  missingOrderNumberLines: number;
  latestConfirmedAt: string | null;
  blockers: string[];
}

export function getMonthClosePreflight(settlementMonth: string): Promise<ApiResponse<MonthClosePreflight>> {
  return apiGet(`/month-close/${encodeURIComponent(settlementMonth)}/preflight`);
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
