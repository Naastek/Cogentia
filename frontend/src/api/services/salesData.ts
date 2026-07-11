import { apiGet } from '../client';
import type { ApiResponse } from '../types';

export interface SalesDataReadiness extends Record<string, unknown> {
  platformOrders: number;
  stagedOrders: number;
  postedOrders: number;
  blockingExceptions: number;
}

export function getSalesDataReadiness(): Promise<ApiResponse<SalesDataReadiness>> {
  return apiGet('/sales-data/readiness');
}
