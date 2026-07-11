import { apiGet, apiPost, apiPostBinary } from '../client';
import type { ApiResponse } from '../types';

export interface SalesDataReadiness extends Record<string, unknown> {
  platformOrders: number;
  stagedOrders: number;
  postedOrders: number;
  blockingExceptions: number;
}

export interface SalesDataTaskHistoryItem extends Record<string, unknown> {
  batchId: string;
  taskType: 'warehouse_outbound' | 'platform_order';
  taskLabel: string;
  status: string;
  sourceFilename: string;
  sourceMasked?: boolean;
  sourceType?: string;
  sourceLabel?: string;
  settlementMonth?: string;
  warehouseId?: string;
  warehouseName?: string;
  platform?: string;
  shopId?: string;
  shopName?: string;
  period?: { start: string | null; end: string | null };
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

export interface DealerPriceImportIssue extends Record<string, unknown> {
  rowNo: number;
  skuCode: string;
  effectiveFrom?: string;
  code: string;
  message: string;
}

export interface DealerPriceImportResult extends Record<string, unknown> {
  batchId: string;
  shopId: string;
  status: 'checked' | 'confirmed';
  canConfirm: boolean;
  summary: { additions: number; priceChanges: number; deactivations: number; conflicts: number; errors: number };
  conflicts: DealerPriceImportIssue[];
  errors: DealerPriceImportIssue[];
}

export function checkDealerPriceWorkbook(shopId: string, file: File): Promise<ApiResponse<DealerPriceImportResult>> {
  const path = `/dealer-price-import/check-file?shopId=${encodeURIComponent(shopId)}&sourceFilename=${encodeURIComponent(file.name)}`;
  return apiPostBinary(path, file, file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export function confirmDealerPriceWorkbook(batchId: string): Promise<ApiResponse<DealerPriceImportResult>> {
  return apiPost(`/dealer-price-import/${encodeURIComponent(batchId)}/confirm`, {});
}

export interface PlatformOrderImportRow extends Record<string, unknown> {
  rowNo: number;
  orderNo: string;
  paidDate: string;
  amountCents: number;
  refundReference: { status: string; amountText: string };
  changeType: 'addition' | 'unchanged' | 'source_change';
  priorVersion: number;
}

export interface PlatformOrderImportResult extends Record<string, unknown> {
  batchId: string;
  platform: string;
  shopId: string;
  settlementMonth: string;
  amountField: string;
  status: 'checked' | 'confirmed';
  canConfirm: boolean;
  rows: PlatformOrderImportRow[];
  issues: Array<{ rowNo: number; orderNo: string; code: string; message: string }>;
  summary: { additions: number; unchanged: number; sourceChanges: number; errors: number };
}

export interface PlatformOrderImportScope extends Record<string, unknown> {
  platform: string;
  shopId: string;
  settlementMonth: string;
  amountField: string;
}

export function checkPlatformOrderWorkbook(scope: PlatformOrderImportScope, file: File): Promise<ApiResponse<PlatformOrderImportResult>> {
  const query = new URLSearchParams({ ...scope, sourceFilename: file.name });
  return apiPostBinary(
    `/platform-order-import/check-file?${query.toString()}`,
    file,
    file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

export function confirmPlatformOrderWorkbook(batchId: string): Promise<ApiResponse<PlatformOrderImportResult>> {
  return apiPost(`/platform-order-import/${encodeURIComponent(batchId)}/confirm`, {});
}
