import { apiDelete, apiGet, apiPatch, apiPost } from '../client';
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
  createdAt?: string;
  canHardDelete?: boolean;
  deleteMode?: 'archived' | 'hard_deleted';
  hasReferences?: boolean;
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

export interface PlatformShopOwnerOptionRecord {
  id: string;
  name: string;
  role: string;
  status: string;
}

export function listPlatformShops(): Promise<ApiResponse<PlatformShopRecord[]>> {
  return apiGet('/platform-shops');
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

export function deletePlatformShop(shopId: string, options: { hard?: boolean } = {}): Promise<ApiResponse<PlatformShopRecord>> {
  return apiDelete(`/platform-shops/${encodeURIComponent(shopId)}${options.hard === true ? '?hard=true' : ''}`);
}

export function updatePlatformShop(shopId: string, input: Record<string, unknown>): Promise<ApiResponse<PlatformShopRecord>> {
  return apiPatch(`/platform-shops/${encodeURIComponent(shopId)}`, input);
}
