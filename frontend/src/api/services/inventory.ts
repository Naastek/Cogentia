import { apiDelete, apiGet, apiPatch, apiPost } from '../client';
import type { ApiResponse } from '../types';

const INVENTORY_SNAPSHOT_CACHE_TTL_MS = 5 * 60_000;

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
  inventoryImportSettings?: WarehouseInventoryImportSettings;
}

export type WarehouseInventoryImportSettings = {
  fields: {
    goodsCode: string;
    goodsName: string;
    quantity: string;
  };
};

export type WarehouseOutboundImportFieldKey =
  | 'systemOrderNo'
  | 'sourceDocumentNo'
  | 'sourceSubOrderNo'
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
  inventoryImportSettings?: WarehouseInventoryImportSettings;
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
  costValue?: number;
  currentSalesPrice?: number;
  salesPriceValue?: number;
}

export interface FactoryRecord extends Record<string, unknown> {
  id: string;
  code?: string;
  name: string;
  status: WarehouseStatus;
  region?: string;
  materialScope?: string;
  productCount?: number;
  latestInventoryDate?: string | null;
}

export interface FactoryInput extends Record<string, unknown> {
  name: string;
  code?: string;
  status?: WarehouseWritableStatus;
  region?: string;
  materialScope?: string;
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
  return apiGet(`/inventory/snapshots${query ? `?${query}` : ''}`, { cacheTtlMs: INVENTORY_SNAPSHOT_CACHE_TTL_MS, cacheWarmDomain: 'inventory-dashboard' });
}

export function previewInventorySnapshot(input: InventorySnapshotPayload): Promise<ApiResponse<InventorySnapshotPreview>> {
  return apiPost('/inventory/snapshots/preview', input);
}

export function confirmInventorySnapshot(input: InventorySnapshotPayload): Promise<ApiResponse<InventorySnapshotRecord[]>> {
  return apiPost('/inventory/snapshots/confirm', input);
}

export interface GoodsInventorySnapshotRecord extends Record<string, unknown> {
  id?: string;
  cutoffDate: string;
  warehouseId: string;
  warehouseName: string;
  importedGoodsCode?: string;
  importedGoodsName?: string;
  importedGoodsIdentities?: Array<{ code: string; name: string }>;
  importedGoodsCodes?: string[];
  importedGoodsNames?: string[];
  goodsId: string;
  goodsCode: string;
  goodsName: string;
  quantity: number;
  matchStatus?: 'matched' | 'manual' | 'unmatched';
  nameMismatch?: boolean;
  missingProductData?: boolean;
  sourceRowCount?: number;
  status?: string;
}

export type GoodsInventorySnapshotPayload = {
  cutoffDate: string;
  warehouseId: string;
  rows: Array<Record<string, unknown>>;
  importTemplate: {
    templateId: string;
    templateBindingVersion?: number;
    sourceColumns: string[];
    fields: WarehouseInventoryImportSettings['fields'];
    override: boolean;
  };
};

export function listGoodsInventorySnapshots(filters: { cutoffDate?: string; warehouseId?: string } = {}): Promise<ApiResponse<GoodsInventorySnapshotRecord[]>> {
  const params = new URLSearchParams();
  if (filters.cutoffDate) params.set('cutoffDate', filters.cutoffDate);
  if (filters.warehouseId) params.set('warehouseId', filters.warehouseId);
  const query = params.toString();
  return apiGet(`/inventory/goods-snapshots${query ? `?${query}` : ''}`);
}

export function previewGoodsInventorySnapshot(input: GoodsInventorySnapshotPayload): Promise<ApiResponse<Record<string, unknown> & { rows?: GoodsInventorySnapshotRecord[] }>> {
  return apiPost('/inventory/goods-snapshots/preview', input);
}

export function confirmGoodsInventorySnapshot(input: GoodsInventorySnapshotPayload): Promise<ApiResponse<GoodsInventorySnapshotRecord[]>> {
  return apiPost('/inventory/goods-snapshots/confirm', input);
}

export function listFactories(filters: { includeArchived?: boolean } = {}): Promise<ApiResponse<FactoryRecord[]>> {
  const query = filters.includeArchived ? '?includeArchived=true' : '';
  return apiGet(`/inventory/factories${query}`);
}

export function createFactory(input: FactoryInput): Promise<ApiResponse<FactoryRecord>> {
  return apiPost('/inventory/factories', input);
}

export function updateFactory(factoryId: string, input: Partial<FactoryInput>): Promise<ApiResponse<FactoryRecord>> {
  return apiPatch(`/inventory/factories/${encodeURIComponent(factoryId)}`, input);
}

export function archiveFactory(factoryId: string): Promise<ApiResponse<FactoryRecord>> {
  return apiDelete(`/inventory/factories/${encodeURIComponent(factoryId)}`);
}

export function listFactoryInventorySnapshots(filters: { cutoffDate?: string; factoryId?: string } = {}): Promise<ApiResponse<InventorySnapshotRecord[]>> {
  const params = new URLSearchParams();
  if (filters.cutoffDate) params.set('cutoffDate', filters.cutoffDate);
  if (filters.factoryId) params.set('factoryId', filters.factoryId);
  const query = params.toString();
  return apiGet(`/inventory/factory-snapshots${query ? `?${query}` : ''}`);
}

export function previewFactoryInventorySnapshot(input: InventorySnapshotPayload): Promise<ApiResponse<InventorySnapshotPreview>> {
  return apiPost('/inventory/factory-snapshots/preview', input);
}

export function confirmFactoryInventorySnapshot(input: InventorySnapshotPayload): Promise<ApiResponse<InventorySnapshotRecord[]>> {
  return apiPost('/inventory/factory-snapshots/confirm', input);
}
