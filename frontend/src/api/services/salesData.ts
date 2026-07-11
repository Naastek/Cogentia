import { apiGet, apiPost } from '../client';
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

export interface DealerPriceRecord extends Record<string, unknown> {
  id: string;
  shopId: string;
  salesUnitId: string;
  salesUnitCode: string;
  salesUnitName: string;
  priceCents: number | null;
  priceMasked?: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: 'active' | 'archived';
  version: number;
  reason: string;
  archiveReason?: string;
}

export interface CreateDealerPriceInput extends Record<string, unknown> {
  salesUnitId: string;
  priceCents: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string;
}

export function listDealerPrices(shopId: string): Promise<ApiResponse<DealerPriceRecord[]>> {
  return apiGet(`/platform-shops/${encodeURIComponent(shopId)}/dealer-prices`);
}

export function createDealerPrice(shopId: string, input: CreateDealerPriceInput): Promise<ApiResponse<DealerPriceRecord>> {
  return apiPost(`/platform-shops/${encodeURIComponent(shopId)}/dealer-prices`, input);
}

export function archiveDealerPrice(priceId: string, reason: string): Promise<ApiResponse<DealerPriceRecord>> {
  return apiPost(`/dealer-prices/${encodeURIComponent(priceId)}/archive`, { reason });
}
