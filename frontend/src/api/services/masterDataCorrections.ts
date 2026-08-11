import { apiDelete, apiGet, apiPatch, apiPost } from '../client';
import type { ApiResponse } from '../types';
import type { NormalizedProductRecord } from './products';

export type GoodsCorrectionProductComponent = {
  kind: 'product';
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
};

export type GoodsCorrectionRequestComponent = {
  kind: 'product_request';
  requestId: string;
  requestedName: string;
  quantity: number;
};

export type GoodsCorrectionComponent = GoodsCorrectionProductComponent | GoodsCorrectionRequestComponent;

export interface ProductCreationRequest extends Record<string, unknown> {
  requestId: string;
  parentTaskId?: string;
  goodsId: string;
  goodsCode: string;
  goodsName: string;
  requestedName: string;
  quantity: number;
  sourceBatchId?: string;
  status: 'pending' | 'completed' | 'rejected';
  requestedBy: string;
  createdAt: string;
  rejectionReason?: string;
}

export interface GoodsCorrectionTask extends Record<string, unknown> {
  taskId: string;
  persisted: boolean;
  goodsId: string;
  goodsCode: string;
  goodsName: string;
  sourceBatchId?: string;
  status: 'pending' | 'blocked' | 'ready';
  components: GoodsCorrectionComponent[];
  productRequests: ProductCreationRequest[];
  createdAt: string;
  updatedAt: string;
}

export function listGoodsCorrectionTasks(): Promise<ApiResponse<GoodsCorrectionTask[]>> {
  return apiGet('/master-data-corrections/goods');
}

export function saveGoodsCorrectionTask(goodsId: string, input: {
  goodsName: string;
  components: GoodsCorrectionComponent[];
  complete?: boolean;
}): Promise<ApiResponse<{ completed: boolean }>> {
  return apiPatch(`/master-data-corrections/goods/${encodeURIComponent(goodsId)}`, input);
}

export function createProductCreationRequest(goodsId: string, input: {
  requestedName: string;
  quantity: number;
  goodsName?: string;
  goodsCode?: string;
  owner?: string;
  listingStatus?: string;
  goodsStatus?: string;
  components?: Array<{ kind: 'product'; productId: string; quantity: number }>;
}): Promise<ApiResponse<ProductCreationRequest & { goods: Record<string, unknown> }>> {
  return apiPost(`/master-data-corrections/goods/${encodeURIComponent(goodsId)}/product-requests`, input);
}

export function listProductCreationRequests(): Promise<ApiResponse<ProductCreationRequest[]>> {
  return apiGet('/master-data-corrections/product-requests');
}

export function completeProductCreationRequest(requestId: string, input: Record<string, unknown>): Promise<ApiResponse<{
  product: NormalizedProductRecord;
  goodsCorrectionCompleted: boolean;
}>> {
  return apiPost(`/master-data-corrections/product-requests/${encodeURIComponent(requestId)}/complete`, input);
}

export function rejectProductCreationRequest(requestId: string, reason: string): Promise<ApiResponse<ProductCreationRequest>> {
  return apiPost(`/master-data-corrections/product-requests/${encodeURIComponent(requestId)}/reject`, { reason });
}

export function deleteProductCreationRequest(requestId: string): Promise<ApiResponse<{
  requestId: string;
  deleted: true;
  goodsCorrectionStatus: 'pending' | 'blocked' | 'ready';
}>> {
  return apiDelete(`/master-data-corrections/product-requests/${encodeURIComponent(requestId)}`);
}
