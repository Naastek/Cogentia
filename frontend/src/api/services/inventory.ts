import { apiDelete, apiGet, apiPatch, apiPost } from '../client';
import type { ApiResponse } from '../types';

export type WarehouseWritableStatus = '启用' | '停用';
export type WarehouseStatus = WarehouseWritableStatus | 'archived' | string;

export interface WarehouseRecord extends Record<string, unknown> {
  id: string;
  code?: string;
  name: string;
  status: WarehouseStatus;
  region?: string;
  type?: string;
  productCount?: number;
  archivedAt?: string;
  archivedBy?: string;
  outboundImportSettings?: WarehouseOutboundImportSettings;
}

export type WarehouseOutboundImportFieldKey =
  | 'shopName'
  | 'skuCode'
  | 'productName'
  | 'quantity'
  | 'orderNo'
  | 'expressNo'
  | 'paidAt'
  | 'shippedAt'
  | 'salesAmount'
  | 'shippingAddress'
  | 'shippingProvince'
  | 'shippingCity'
  | 'shippingDistrict';

export type WarehouseOutboundImportSettings = {
  templateType: 'runjia_chuzhou' | 'jingfa_chenzhou';
  sheetName: string;
  fields: Record<WarehouseOutboundImportFieldKey, string>;
};

export interface WarehouseInput extends Record<string, unknown> {
  name: string;
  code?: string;
  status?: WarehouseWritableStatus;
  region?: string;
  type?: string;
}

export interface WarehouseUpdateInput extends Record<string, unknown> {
  name?: string;
  status?: WarehouseWritableStatus;
  region?: string;
  type?: string;
  outboundImportSettings?: WarehouseOutboundImportSettings;
}

export interface WarehouseProductRecord extends Record<string, unknown> {
  warehouseId: string;
  warehouseName: string;
  productId: string;
  productCode: string;
  productName: string;
  reportProductName?: string;
  unitsPerBox?: number | string | null;
  pieceQuantity?: number | null;
  boxQuantity?: number | null;
  expiryDate?: string | null;
  productionDate?: string | null;
  remark?: string | null;
  status?: string;
  shippingCodes: string[];
  source?: string;
  currentCost?: number;
  remainingValue?: number;
}

export type InventorySnapshotRecord = Record<string, unknown>;
export type InventorySnapshotPreview = Record<string, unknown>;
export type InventorySnapshotPayload = {
  cutoffDate: string;
  rows: Array<Record<string, unknown>>;
};

export function listWarehouses(filters: { includeArchived?: boolean } = {}): Promise<ApiResponse<WarehouseRecord[]>> {
  const params = new URLSearchParams();
  if (filters.includeArchived === true) {
    params.set('includeArchived', 'true');
  }
  const query = params.toString();
  return apiGet(`/inventory/warehouses${query ? `?${query}` : ''}`);
}

export function createWarehouse(input: WarehouseInput): Promise<ApiResponse<WarehouseRecord>> {
  return apiPost('/inventory/warehouses', input);
}

export function updateWarehouse(warehouseId: string, input: WarehouseUpdateInput): Promise<ApiResponse<WarehouseRecord>> {
  return apiPatch(`/inventory/warehouses/${encodeURIComponent(warehouseId)}`, input);
}

export function archiveWarehouse(warehouseId: string): Promise<ApiResponse<WarehouseRecord>> {
  return apiDelete(`/inventory/warehouses/${encodeURIComponent(warehouseId)}`);
}

export function listWarehouseProducts(warehouseId: string): Promise<ApiResponse<WarehouseProductRecord[]>> {
  return apiGet(`/inventory/warehouses/${encodeURIComponent(warehouseId)}/products`);
}

export function listInventorySnapshots(filters: { cutoffDate?: string; warehouseId?: string } = {}): Promise<ApiResponse<InventorySnapshotRecord[]>> {
  const params = new URLSearchParams();
  if (filters.cutoffDate) {
    params.set('cutoffDate', filters.cutoffDate);
  }
  if (filters.warehouseId) {
    params.set('warehouseId', filters.warehouseId);
  }
  const query = params.toString();
  return apiGet(`/inventory/snapshots${query ? `?${query}` : ''}`);
}

export function previewInventorySnapshot(input: InventorySnapshotPayload): Promise<ApiResponse<InventorySnapshotPreview>> {
  return apiPost('/inventory/snapshots/preview', input);
}

export function confirmInventorySnapshot(input: InventorySnapshotPayload): Promise<ApiResponse<InventorySnapshotRecord[]>> {
  return apiPost('/inventory/snapshots/confirm', input);
}
