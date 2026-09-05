import { apiGet } from '../client';
import type { ApiResponse } from '../types';
import type { RefundWorkbenchFilters, RefundOrderStatus } from './salesData';

export interface RefundWorkbenchSummary extends Record<string, unknown> {
  totalOrders: number;
  draftOrders: number;
  pendingOrders: number;
  confirmedOrders: number;
  reversedOrders: number;
  noRefundOrders: number;
  originalAmountCents?: number;
  confirmedRefundAmountCents?: number;
  remainingRefundAmountCents?: number;
  amountMasked?: boolean;
}

export interface RefundWorkbenchSummaryFilters extends RefundWorkbenchFilters {
  refundStatus?: RefundOrderStatus | '';
}

function summaryQuery(filters: RefundWorkbenchSummaryFilters) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (key === 'page' || key === 'pageSize') continue;
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return query.toString();
}

/** Requests the backend's complete filtered aggregate; table pagination is intentionally excluded. */
export function getRefundWorkbenchSummary(filters: RefundWorkbenchSummaryFilters = {}): Promise<ApiResponse<RefundWorkbenchSummary>> {
  const query = summaryQuery(filters);
  return apiGet(`/refund-workbench/summary${query ? `?${query}` : ''}`);
}
