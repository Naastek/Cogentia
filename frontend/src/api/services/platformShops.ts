import { apiGet, apiPatch } from '../client';
import type { ApiResponse } from '../types';

export interface PlatformShopRecord extends Record<string, unknown> {
  id: string;
  shopCode: string;
  channel: string;
  platform: string;
  shop: string;
  owner: string;
  skuMappings: number;
  frontStoreUrl: string;
  importTemplate: string;
  salesReportScope: string;
  settlementEntity: string;
  status: string;
}

export function listPlatformShops(): Promise<ApiResponse<PlatformShopRecord[]>> {
  return apiGet('/platform-shops');
}

export function updatePlatformShop(shopId: string, input: Record<string, unknown>): Promise<ApiResponse<PlatformShopRecord>> {
  return apiPatch(`/platform-shops/${encodeURIComponent(shopId)}`, input);
}
