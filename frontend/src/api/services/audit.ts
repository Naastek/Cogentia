import { apiGet } from '../client';
import type { ApiResponse } from '../types';

export interface AuditPageRef {
  pageKey?: string;
  fallbackLabel: string;
}

export interface AuditLogDto extends Record<string, unknown> {
  id: string;
  at: string;
  operator: string;
  action: string;
  target: string;
  sessionJti: string | null;
  page?: AuditPageRef;
  payload: Record<string, unknown>;
}

export interface AuditPageSummaryDto extends AuditPageRef {
  count: number;
}

export interface LoginRecordDto extends Record<string, unknown> {
  id: string;
  at: string;
  operator: string;
  action: string;
  account: string;
  sessionType?: 'normal' | 'switch-user' | 'exit-switch' | 'failed';
  sessionTypeLabel?: '正常登录' | '切换账户' | '退出切换(恢复会话)' | '登录失败';
  ip?: string;
  userAgent?: string;
  sessionJti: string | null;
  isFailed: boolean;
  isImpersonated: boolean;
  pageSummaries: AuditPageSummaryDto[];
}

export interface AuditLogFilters {
  limit?: number;
  offset?: number;
  from?: string;
  to?: string;
  operator?: string;
  action?: string;
  user?: string;
}

function queryString(params: AuditLogFilters = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  });
  const query = search.toString();
  return query ? `?${query}` : '';
}

export function listAuditLogs(filters: AuditLogFilters = {}): Promise<ApiResponse<AuditLogDto[]>> {
  return apiGet(`/audit-logs${queryString(filters)}`);
}

export function listLoginRecords(filters: Pick<AuditLogFilters, 'limit' | 'offset' | 'user'> = {}): Promise<ApiResponse<LoginRecordDto[]>> {
  return apiGet(`/login-records${queryString(filters)}`);
}

export function listLoginRecordActions(sessionJti: string): Promise<ApiResponse<AuditLogDto[]>> {
  return apiGet(`/login-records/${encodeURIComponent(sessionJti)}/actions`);
}
