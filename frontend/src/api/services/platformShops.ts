import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '../client';
import type { ApiResponse } from '../types';

export interface PlatformShopRecord extends Record<string, unknown> {
  id: string;
  shopCode: string;
  channel: string;
  category: string;
  platform: string;
  shop: string;
  owner: string;
  skuMappings: number;
  frontStoreUrl: string;
  importTemplate: string;
  salesReportScope: string;
  settlementEntity: string;
  status: string;
  shopType: PlatformShopType;
  shopTypeConfirmedAt?: string;
  shopTypeConfirmedBy?: string;
  createdAt?: string;
  canHardDelete?: boolean;
  deleteMode?: 'archived' | 'hard_deleted';
  hasReferences?: boolean;
}

export type PlatformShopType = 'self_operated' | 'dealer' | 'unclassified';

export type WarehouseSalesAmountGranularity = 'package';

export interface WarehouseSalesRuleRecord extends Record<string, unknown> {
  id: string;
  warehouseId: string;
  warehouseName: string;
  templateType: string;
  amountField: string;
  amountGranularity: WarehouseSalesAmountGranularity;
  effectiveFrom: string;
  version: number;
  status: 'active' | 'archived';
}

export interface PlatformShopAliasRecord extends Record<string, unknown> {
  id: string;
  shopId: string;
  shopCode: string;
  platform: string;
  shop: string;
  rawShopName: string;
  normalizedRawShopName: string;
  status: string;
}

export interface WarehouseShopMappingRecord extends Record<string, unknown> {
  id: string;
  warehouseId: string;
  warehouseName: string;
  shopId: string;
  shopCode: string;
  platform: string;
  shop: string;
  matchingCode: string;
  normalizedMatchingCode: string;
  status: string;
}

export interface WarehouseShopFieldValueRecord extends Record<string, unknown> {
  sourceShopValue: string;
  sourceVariants: string[];
  normalizedSourceShopValue: string;
  occurrenceCount: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  mappingId: string | null;
  shopId: string | null;
  shopCode: string | null;
  platform: string | null;
  shop: string | null;
}

export interface PlatformShopOwnerOptionRecord {
  id: string;
  name: string;
  role: string;
  status: string;
}

export function listPlatformShops(): Promise<ApiResponse<PlatformShopRecord[]>> {
  return apiGet('/platform-shops', { dedupeInFlight: true });
}

export function getPlatformShopDeletionCheck(shopId: string): Promise<ApiResponse<PlatformShopRecord & { canHardDelete: boolean; hasReferences: boolean }>> {
  return apiGet(`/platform-shops/${encodeURIComponent(shopId)}/deletion-check`, { dedupeInFlight: true });
}

export function listPlatformShopOwnerOptions(): Promise<ApiResponse<PlatformShopOwnerOptionRecord[]>> {
  return apiGet('/platform-shops/owner-options');
}

export function createPlatformShop(input: Record<string, unknown>): Promise<ApiResponse<PlatformShopRecord>> {
  return apiPost('/platform-shops', input);
}

export function listPlatformShopAliases(): Promise<ApiResponse<PlatformShopAliasRecord[]>> {
  return apiGet('/platform-shop-aliases');
}

export function createPlatformShopAlias(input: { shopId: string; rawShopName: string }): Promise<ApiResponse<PlatformShopAliasRecord>> {
  return apiPost('/platform-shop-aliases', input);
}

export function deletePlatformShopAlias(id: string): Promise<ApiResponse<PlatformShopAliasRecord>> {
  return apiDelete(`/platform-shop-aliases/${encodeURIComponent(id)}`);
}

export function listWarehouseShopMappings(warehouseId?: string): Promise<ApiResponse<WarehouseShopMappingRecord[]>> {
  return apiGet(warehouseId
    ? `/warehouse-shop-mappings?warehouseId=${encodeURIComponent(warehouseId)}`
    : '/warehouse-shop-mappings');
}

export function createWarehouseShopMapping(input: { warehouseId: string; shopId: string; matchingCode: string }): Promise<ApiResponse<WarehouseShopMappingRecord>> {
  return apiPost('/warehouse-shop-mappings', input);
}

export function deleteWarehouseShopMapping(id: string): Promise<ApiResponse<WarehouseShopMappingRecord>> {
  return apiDelete(`/warehouse-shop-mappings/${encodeURIComponent(id)}`);
}

export function listWarehouseShopFieldValues(warehouseId: string): Promise<ApiResponse<WarehouseShopFieldValueRecord[]>> {
  return apiGet(`/inventory/warehouses/${encodeURIComponent(warehouseId)}/shop-field-values`);
}

export function saveWarehouseShopFieldMappings(
  warehouseId: string,
  assignments: Array<{ sourceShopValue: string; shopId: string; expectedShopId?: string | null }>
): Promise<ApiResponse<WarehouseShopFieldValueRecord[]>> {
  return apiPut(`/inventory/warehouses/${encodeURIComponent(warehouseId)}/shop-field-mappings`, { assignments });
}

export function deletePlatformShop(shopId: string, options: { hard?: boolean } = {}): Promise<ApiResponse<PlatformShopRecord>> {
  return apiDelete(`/platform-shops/${encodeURIComponent(shopId)}${options.hard === true ? '?hard=true' : ''}`);
}

export function updatePlatformShop(shopId: string, input: Record<string, unknown>): Promise<ApiResponse<PlatformShopRecord>> {
  return apiPatch(`/platform-shops/${encodeURIComponent(shopId)}`, input);
}

export function updatePlatformShopSettlementType(shopId: string, shopType: PlatformShopType): Promise<ApiResponse<PlatformShopRecord>> {
  return apiPatch(`/platform-shops/${encodeURIComponent(shopId)}/settlement-type`, { shopType });
}

export function listWarehouseSalesRules(): Promise<ApiResponse<WarehouseSalesRuleRecord[]>> {
  return apiGet('/warehouse-sales-rules');
}

export function createWarehouseSalesRule(input: {
  warehouseId: string;
  templateType: string;
  amountField: string;
  effectiveFrom: string;
  status: 'active' | 'archived';
}): Promise<ApiResponse<WarehouseSalesRuleRecord>> {
  return apiPost('/warehouse-sales-rules', input);
}

export function updateWarehouseSalesRule(
  ruleId: string,
  input: Partial<Pick<WarehouseSalesRuleRecord, 'amountField' | 'effectiveFrom' | 'status'>>
): Promise<ApiResponse<WarehouseSalesRuleRecord>> {
  return apiPatch('/warehouse-sales-rules', { ruleId, ...input });
}

export function listShopMappingWarehouses(): Promise<ApiResponse<Array<{ id: string; name: string; status: string }>>> {
  return apiGet('/warehouse-shop-mappings/warehouses');
}
