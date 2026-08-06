import { apiGet, apiPost } from '../client';
import type { ApiResponse } from '../types';

export interface SalesAttributionUser {
  id: string;
  name: string;
  roleId: string;
  roleLabel: string;
}

export interface SalesAttributionRow extends Record<string, unknown> {
  id: string;
  shopId: string;
  shopName: string;
  orderNo: string;
  quantity: number;
  firstDate: string;
  lastDate: string;
  attributedUserId: string | null;
  attributedUserName: string | null;
  attributedUserRole: string | null;
  version: number;
}

export interface SalesAttributionList {
  settlementMonth: string;
  locked: boolean;
  summary: { totalOrders: number; assignedOrders: number; unassignedOrders: number; missingOrderNumberLines: number };
  userSummary: Array<Record<string, unknown> & { userId: string; userName: string; roleLabel: string; orderCount: number; quantity: number }>;
  rows: SalesAttributionRow[];
}

export interface SalesAttributionPreviewRow extends Record<string, unknown> {
  orderNo: string;
  shopId?: string;
  shopName?: string;
  quantity?: number;
  status: 'ready' | 'reassign' | 'unchanged' | 'not_found' | 'ambiguous';
  currentUserName?: string | null;
}

export interface SalesAttributionPreview {
  settlementMonth: string;
  user: SalesAttributionUser;
  locked: boolean;
  rows: SalesAttributionPreviewRow[];
  summary: { total: number; ready: number; reassign: number; unchanged: number; blocked: number };
}

export function listSalesAttributionUsers(): Promise<ApiResponse<SalesAttributionUser[]>> {
  return apiGet('/sales-attributions/user-options');
}

export function listSalesAttributions(month: string): Promise<ApiResponse<SalesAttributionList>> {
  return apiGet(`/sales-attributions?month=${encodeURIComponent(month)}`);
}

export function previewSalesAttributions(input: Record<string, unknown>): Promise<ApiResponse<SalesAttributionPreview>> {
  return apiPost('/sales-attributions/preview', input);
}

export function assignSalesAttributions(input: Record<string, unknown>): Promise<ApiResponse<{ changed: number; unchanged: number }>> {
  return apiPost('/sales-attributions/assign', input);
}
