import { apiGet, apiPost } from '../client';
import type { ApiResponse } from '../types';

export type WarehouseRecord = Record<string, unknown>;
export type InventorySnapshotRecord = Record<string, unknown>;
export type InventorySnapshotPreview = Record<string, unknown>;
export type InventorySnapshotPayload = {
  cutoffDate: string;
  rows: Array<Record<string, unknown>>;
};

export function listWarehouses(): Promise<ApiResponse<WarehouseRecord[]>> {
  return apiGet('/inventory/warehouses');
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
