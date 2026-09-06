import { apiDelete, apiGet, apiGetBlob, apiPost, apiPostBinary, apiPut } from '../client';
import type { ApiResponse } from '../types';

export interface SalesMonthlyStatsSheet extends Record<string, unknown> {
  sheetName: string;
  lastRowNo: number;
  quantity: string;
  amount: string;
}

export interface SalesMonthlyStatsFeeAttachment {
  id: string;
  name: string;
  url: string;
}

export interface SalesMonthlyStatsFee {
  id: string;
  label: string;
  amount: string;
  direction: 'add' | 'subtract';
  note: string;
  sortOrder: number;
  attachments?: SalesMonthlyStatsFeeAttachment[];
}

export interface SalesMonthlyStatsPerson extends Record<string, unknown> {
  id: string;
  settlementMonth: string;
  salespersonUserId: string | null;
  salespersonName: string;
  sourceFilename: string;
  grossAmount: string;
  totalQuantity: string;
  feeNetAmount: string;
  commissionAmount: string;
  hasRawFile?: boolean;
  sheets: SalesMonthlyStatsSheet[];
  fees: SalesMonthlyStatsFee[];
  settlementBlock: string;
}

export interface SalesMonthlyStatsOverview {
  settlementMonth: string;
  locked: boolean;
  title: string;
  settlementCopy: string;
  summary: {
    personCount: number;
    totalQuantity: string;
    grossAmount: string;
    feeNetAmount: string;
    commissionAmount: string;
  };
  people: SalesMonthlyStatsPerson[];
}

export interface SalesMonthlyStatsSalesperson {
  id: string;
  name: string;
  roleId: string;
  roleLabel: string;
}

export interface SalesMonthlyStatsPreview {
  id: string;
  settlementMonth: string;
  salespersonUserId: string;
  salespersonName: string;
  sourceFilename: string;
  fingerprint: string;
  sheets: SalesMonthlyStatsSheet[];
  skippedSheets: Array<{ sheetName: string; reason: string }>;
  totalQuantity: string;
  grossAmount: string;
  existingPerson: { id: string; sourceFilename: string; grossAmount: string } | null;
}

export interface SalesMonthlyStatsPendingPreview {
  id: string;
  settlementMonth: string;
  salespersonUserId: string;
  salespersonName: string;
  sourceFilename: string;
  createdAt: string;
}

export interface SalesMonthlyStatsFeeInput {
  label: string;
  amount: string;
  direction: 'add' | 'subtract';
  note?: string;
  attachments?: SalesMonthlyStatsFeeAttachment[];
}

export function listSalesMonthlyStats(settlementMonth: string): Promise<ApiResponse<SalesMonthlyStatsOverview>> {
  return apiGet(`/sales-monthly-stats?settlementMonth=${encodeURIComponent(settlementMonth)}`);
}

export function listSalesMonthlyStatsSalespeople(): Promise<ApiResponse<SalesMonthlyStatsSalesperson[]>> {
  return apiGet('/sales-monthly-stats/salespeople');
}

export function previewSalesMonthlyStatsWorkbook(
  settlementMonth: string,
  salespersonUserId: string,
  file: File
): Promise<ApiResponse<SalesMonthlyStatsPreview>> {
  const query = new URLSearchParams({
    settlementMonth,
    salespersonUserId,
    sourceFilename: file.name
  });
  return apiPostBinary(
    `/sales-monthly-stats/previews?${query.toString()}`,
    file,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

export function listSalesMonthlyStatsPendingPreviews(
  settlementMonth: string,
  page = 1,
  pageSize = 20
): Promise<ApiResponse<SalesMonthlyStatsPendingPreview[]>> {
  const query = new URLSearchParams({
    settlementMonth,
    page: String(page),
    pageSize: String(pageSize)
  });
  return apiGet(`/sales-monthly-stats/previews?${query.toString()}`);
}

export function getSalesMonthlyStatsPendingPreview(previewId: string): Promise<ApiResponse<SalesMonthlyStatsPreview>> {
  return apiGet(`/sales-monthly-stats/previews/${encodeURIComponent(previewId)}`);
}

export function confirmSalesMonthlyStatsPreview(previewId: string): Promise<ApiResponse<SalesMonthlyStatsOverview>> {
  return apiPost(`/sales-monthly-stats/previews/${encodeURIComponent(previewId)}/confirm`, {});
}

export function saveSalesMonthlyStatsFees(personId: string, fees: SalesMonthlyStatsFeeInput[]): Promise<ApiResponse<SalesMonthlyStatsOverview>> {
  return apiPut(`/sales-monthly-stats/people/${encodeURIComponent(personId)}/fees`, { fees });
}

export function deleteSalesMonthlyStatsPerson(personId: string): Promise<ApiResponse<SalesMonthlyStatsOverview>> {
  return apiDelete(`/sales-monthly-stats/people/${encodeURIComponent(personId)}`);
}

export function fetchSalesMonthlyStatsPersonSourceFile(personId: string): Promise<Blob> {
  return apiGetBlob(`/sales-monthly-stats/people/${encodeURIComponent(personId)}/source-file`);
}
