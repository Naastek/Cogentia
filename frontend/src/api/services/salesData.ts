import { apiGet, apiPatch, apiPost, apiPostBinary } from '../client';
import type { ApiResponse } from '../types';

const DASHBOARD_READ_CACHE_TTL_MS = 5 * 60_000;
const DASHBOARD_FILTER_CACHE_TTL_MS = 5 * 60_000;

export interface SalesDataReadiness extends Record<string, unknown> {
  platformOrders: number;
  stagedOrders: number;
  postedOrders: number;
  blockingExceptions: number;
}

export interface SalesDataTaskHistoryItem extends Record<string, unknown> {
  batchId: string;
  taskType: 'warehouse_outbound' | 'platform_order';
  taskLabel: string;
  status: string;
  sourceFilename: string;
  sourceMasked?: boolean;
  sourceType?: string;
  sourceLabel?: string;
  settlementMonth?: string;
  warehouseId?: string;
  warehouseName?: string;
  platform?: string;
  shopId?: string;
  shopName?: string;
  period?: { start: string | null; end: string | null };
  rowCount: number;
  issueCount: number;
  createdAt: string;
  postedAt?: string;
}

export function getSalesDataReadiness(): Promise<ApiResponse<SalesDataReadiness>> {
  return apiGet('/sales-data/readiness');
}

export type SalesRefundStatus = 'draft' | 'pending' | 'confirmed' | 'reversed';
export type SalesRefundType = 'refund_only' | 'return_refund';
export type RefundOrderStatus = 'none' | SalesRefundStatus;

export interface RefundWorkbenchOrder extends Record<string, unknown> {
  id: string;
  platform: string;
  shopId: string;
  shopName: string;
  orderNo: string;
  settlementMonth: string;
  orderDate: string;
  postedAt: string;
  refundStatus: RefundOrderStatus;
  lineCount: number;
  skuCodes: string[];
  expressNos: string[];
  draftCount: number;
  pendingCount: number;
  originalAmountCents?: number;
  amountMasked?: boolean;
}

export interface RefundWorkbenchLine extends Record<string, unknown> {
  id: string;
  salesUnitId: string;
  skuCode: string;
  quantity: number;
  settlementMonth: string;
  expressNo: string;
  warehouseId: string;
  originalAmountCents?: number;
  confirmedRefundAmountCents?: number;
  remainingRefundAmountCents?: number;
  confirmedReturnQuantity: number;
  remainingReturnQuantity: number;
  amountMasked?: boolean;
}

export interface SalesRefundLine extends Record<string, unknown> {
  id?: string;
  postedSalesLineId: string;
  salesUnitId?: string;
  skuCode?: string;
  settlementMonth?: string;
  refundAmountCents: number;
  returnQuantity: number;
  amountMasked?: boolean;
}

export interface SalesRefundRecord extends Record<string, unknown> {
  id: string;
  postedOrderId: string;
  status: SalesRefundStatus;
  refundType: SalesRefundType;
  handler: string;
  notes: string;
  totalRefundAmountCents?: number;
  totalReturnQuantity: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
  confirmedAt?: string;
  confirmedBy?: string;
  reversedAt?: string;
  reversedBy?: string;
  reversalReason?: string;
  adjustments?: SalesRefundAdjustment[];
  lines: SalesRefundLine[];
  amountMasked?: boolean;
}

export interface SalesRefundAdjustment extends Record<string, unknown> {
  id: string;
  refundRecordId: string;
  settlementMonth: string;
  status: 'pending_adjustment' | 'approved';
  requestedAt: string;
  requestedBy: string;
  approvedAt?: string;
  approvedBy?: string;
  approvalReason?: string;
  versionNo?: number;
  totalRefundAmountCents?: number;
  totalReturnQuantity?: number;
  effects: Array<{
    postedSalesLineId: string;
    salesUnitId: string;
    settlementMonth: string;
    refundAmountCents?: number;
    returnQuantity: number;
    amountMasked?: boolean;
  }>;
  amountMasked?: boolean;
}

export interface RefundWorkbenchOrderDetail extends RefundWorkbenchOrder {
  lines: RefundWorkbenchLine[];
  refundableLineIds?: string[];
  refundRecords: SalesRefundRecord[];
  confirmedRefundAmountCents?: number;
  remainingRefundAmountCents?: number;
}

export interface RefundWorkbenchFilters extends Record<string, string | number | undefined> {
  page?: number;
  pageSize?: number;
  keyword?: string;
  platform?: string;
  shopId?: string;
  sku?: string;
  month?: string;
  refundStatus?: RefundOrderStatus | '';
  dateFrom?: string;
  dateTo?: string;
}

export interface SaveSalesRefundDraftInput extends Record<string, unknown> {
  postedOrderId: string;
  refundType: SalesRefundType;
  handler: string;
  notes: string;
  lines: Array<{ postedSalesLineId: string; refundAmountCents: number; returnQuantity: number }>;
}

function refundQuery(filters: RefundWorkbenchFilters) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return query.toString();
}

export function listRefundWorkbenchOrders(filters: RefundWorkbenchFilters = {}): Promise<ApiResponse<RefundWorkbenchOrder[]>> {
  const query = refundQuery(filters);
  return apiGet(`/refund-workbench/orders${query ? `?${query}` : ''}`);
}

export function getRefundWorkbenchOrder(orderId: string): Promise<ApiResponse<RefundWorkbenchOrderDetail>> {
  return apiGet(`/refund-workbench/orders/${encodeURIComponent(orderId)}`);
}

export function createSalesRefundDraft(input: SaveSalesRefundDraftInput): Promise<ApiResponse<SalesRefundRecord>> {
  return apiPost('/sales-refund-records', input);
}

export function updateSalesRefundDraft(id: string, input: SaveSalesRefundDraftInput): Promise<ApiResponse<SalesRefundRecord>> {
  return apiPatch(`/sales-refund-records/${encodeURIComponent(id)}`, input);
}

export function submitSalesRefundDraft(id: string): Promise<ApiResponse<SalesRefundRecord>> {
  return apiPost(`/sales-refund-records/${encodeURIComponent(id)}/submit`, {});
}

export function confirmSalesRefundRecord(id: string): Promise<ApiResponse<SalesRefundRecord>> {
  return apiPost(`/sales-refund-records/${encodeURIComponent(id)}/confirm`, { confirm: true });
}

export function approveSalesRefundAdjustment(id: string, reason: string): Promise<ApiResponse<SalesRefundAdjustment>> {
  return apiPost(`/sales-refund-adjustments/${encodeURIComponent(id)}/approve`, { confirm: true, reason });
}

export function reverseSalesRefundRecord(id: string, reason: string): Promise<ApiResponse<SalesRefundRecord>> {
  return apiPost(`/sales-refund-records/${encodeURIComponent(id)}/reverse`, { confirm: true, reason });
}

export function correctSalesRefundRecord(id: string, reason: string, correction: SaveSalesRefundDraftInput): Promise<ApiResponse<{ original: SalesRefundRecord; correction: SalesRefundRecord | null; pendingAdjustment?: boolean }>> {
  return apiPost(`/sales-refund-records/${encodeURIComponent(id)}/correct`, { confirm: true, reason, correction });
}

export type SalesExceptionSeverity = 'blocking' | 'warning';

export interface SalesExceptionItem extends Record<string, unknown> {
  id: string;
  type: string;
  title: string;
  severity: SalesExceptionSeverity;
  state: string;
  status: 'open' | 'pending_review';
  platform: string;
  shopId: string;
  shopName?: string;
  orderNo: string;
  skuCodes: string[];
  warehouses: string[];
  settlementMonth: string;
  updatedAt: string;
  recalculable: boolean;
  resolvable?: boolean;
  resolutionActions?: Array<'apply' | 'dismiss'>;
  amountMasked?: boolean;
  platformAmountCents?: number | null;
  warehouseAmountCents?: number | null;
  differenceCents?: number | null;
  sourceDetails?: { sourceCount: number; sourceIds?: string[]; sourceIdsMasked: boolean };
  resolutionTarget: { label: string; href: string };
}

export interface SalesExceptionFilters extends Record<string, string | number | undefined> {
  page?: number;
  pageSize?: number;
  state?: string;
  platform?: string;
  shopId?: string;
  orderNo?: string;
  sku?: string;
  warehouse?: string;
  month?: string;
  severity?: SalesExceptionSeverity | '';
}

export interface SalesExceptionListResponse extends ApiResponse<SalesExceptionItem[]> {
  summary: { total: number; blocking: number; warning: number };
}

function exceptionQuery(filters: SalesExceptionFilters) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return query.toString();
}

export function listSalesExceptions(filters: SalesExceptionFilters = {}): Promise<SalesExceptionListResponse> {
  const query = exceptionQuery(filters);
  return apiGet<SalesExceptionItem[]>(`/sales-exceptions${query ? `?${query}` : ''}`) as Promise<SalesExceptionListResponse>;
}

export function getSalesException(id: string): Promise<ApiResponse<SalesExceptionItem>> {
  return apiGet(`/sales-exceptions/${encodeURIComponent(id)}`);
}

export interface SalesExceptionRecalculation extends Record<string, unknown> {
  authoritative: true;
  outcome: 'open' | 'resolved';
  exception: SalesExceptionItem | null;
}

export function recalculateSalesException(id: string): Promise<ApiResponse<SalesExceptionRecalculation>> {
  return apiPost(`/sales-exceptions/${encodeURIComponent(id)}/recalculate`, {});
}

export function resolveSalesExceptionHistory(id: string, action: 'apply' | 'dismiss'): Promise<ApiResponse<{ id: string; status: string; outcome: string }>> {
  return apiPost(`/sales-exceptions/${encodeURIComponent(id)}/resolve`, { action });
}

export function listSalesDataTasks(): Promise<ApiResponse<SalesDataTaskHistoryItem[]>> {
  return apiGet('/sales-data/tasks');
}

export type SalesReconciliationState =
  | 'waiting_platform'
  | 'waiting_outbound'
  | 'amount_short'
  | 'amount_over'
  | 'identity_conflict'
  | 'amount_attribution_pending'
  | 'historical_adjustment_pending'
  | 'price_missing'
  | 'reference_amount_warning'
  | 'ready'
  | 'posted';

export interface SalesReconciliationOrder extends Record<string, unknown> {
  id: string;
  platform: string;
  shopId: string;
  orderNo: string;
  version: number;
  status: SalesReconciliationState;
  platformAmountCents: number | null;
  warehouseAmountCents: number | null;
  differenceCents: number | null;
  dealerRevenueCents?: number | null;
  pricingDate?: string;
  pricingDateSource?: 'platform_payment_date' | 'earliest_outbound_date';
  missingPrices?: Array<{ salesUnitId: string; salesUnitCode: string; pricingDate: string }>;
  shopName?: string;
  amountMasked?: boolean;
  packageCount: number;
  warehouseCount: number;
  packages: string[];
  warehouses: string[];
  postedLineCount: number;
  settlementMonth: string;
  updatedAt: string;
  historicalAdjustmentPending?: boolean;
}

export function listSalesReconciliationOrders(): Promise<ApiResponse<SalesReconciliationOrder[]>> {
  return apiGet('/sales-data/reconciliation');
}

export function recalculateSalesReconciliation(input: Pick<SalesReconciliationOrder, 'platform' | 'shopId' | 'orderNo'>): Promise<ApiResponse<SalesReconciliationOrder>> {
  return apiPost('/sales-data/reconciliation/recalculate', input);
}

export interface DealerPriceRecord extends Record<string, unknown> {
  id: string;
  shopId: string;
  salesUnitId: string;
  salesUnitCode: string;
  salesUnitName: string;
  priceCents: number | null;
  priceMasked?: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: 'active' | 'archived';
  version: number;
  reason: string;
  archiveReason?: string;
}

export interface CreateDealerPriceInput extends Record<string, unknown> {
  salesUnitId: string;
  priceCents: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string;
}

export function listDealerPrices(shopId: string): Promise<ApiResponse<DealerPriceRecord[]>> {
  return apiGet(`/platform-shops/${encodeURIComponent(shopId)}/dealer-prices`);
}

export function createDealerPrice(shopId: string, input: CreateDealerPriceInput): Promise<ApiResponse<DealerPriceRecord>> {
  return apiPost(`/platform-shops/${encodeURIComponent(shopId)}/dealer-prices`, input);
}

export function archiveDealerPrice(priceId: string, reason: string): Promise<ApiResponse<DealerPriceRecord>> {
  return apiPost(`/dealer-prices/${encodeURIComponent(priceId)}/archive`, { reason });
}

export interface DealerPriceImportIssue extends Record<string, unknown> {
  rowNo: number;
  skuCode: string;
  effectiveFrom?: string;
  code: string;
  message: string;
}

export interface DealerPriceImportResult extends Record<string, unknown> {
  batchId: string;
  shopId: string;
  status: 'checked' | 'confirmed';
  canConfirm: boolean;
  summary: { additions: number; priceChanges: number; deactivations: number; conflicts: number; errors: number };
  conflicts: DealerPriceImportIssue[];
  errors: DealerPriceImportIssue[];
}

export function checkDealerPriceWorkbook(shopId: string, file: File): Promise<ApiResponse<DealerPriceImportResult>> {
  const path = `/dealer-price-import/check-file?shopId=${encodeURIComponent(shopId)}&sourceFilename=${encodeURIComponent(file.name)}`;
  return apiPostBinary(path, file, file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export function confirmDealerPriceWorkbook(batchId: string): Promise<ApiResponse<DealerPriceImportResult>> {
  return apiPost(`/dealer-price-import/${encodeURIComponent(batchId)}/confirm`, {});
}

export interface PlatformOrderImportRow extends Record<string, unknown> {
  rowNo: number;
  orderNo: string;
  paidDate: string;
  amountCents: number;
  refundReference: { status: string; amountText: string };
  changeType: 'addition' | 'unchanged' | 'source_change';
  priorVersion: number;
}

export interface PlatformOrderImportResult extends Record<string, unknown> {
  batchId: string;
  platform: string;
  shopId: string;
  settlementMonth: string;
  amountField: string;
  status: 'checked' | 'confirmed';
  canConfirm: boolean;
  rows: PlatformOrderImportRow[];
  issues: Array<{ rowNo: number; orderNo: string; code: string; message: string }>;
  summary: { additions: number; unchanged: number; sourceChanges: number; errors: number };
}

export interface PlatformOrderImportScope extends Record<string, unknown> {
  platform: string;
  shopId: string;
  settlementMonth: string;
  amountField: string;
}

export function checkPlatformOrderWorkbook(scope: PlatformOrderImportScope, file: File): Promise<ApiResponse<PlatformOrderImportResult>> {
  const query = new URLSearchParams({ ...scope, sourceFilename: file.name });
  return apiPostBinary(
    `/platform-order-import/check-file?${query.toString()}`,
    file,
    file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

export function confirmPlatformOrderWorkbook(batchId: string): Promise<ApiResponse<PlatformOrderImportResult>> {
  return apiPost(`/platform-order-import/${encodeURIComponent(batchId)}/confirm`, {});
}

export interface NetSalesSummary extends Record<string, unknown> {
  lineCount: number;
  grossSalesCents: number;
  grossQuantity: number;
  confirmedRefundCents: number;
  returnedQuantity: number;
  netSalesCents: number;
  netQuantity: number;
}

export type SalesDashboardDimension = 'platform' | 'shop' | 'shopType' | 'sku' | 'combination' | 'warehouse';
export type SalesDashboardSort = keyof Pick<NetSalesSummary,
  'grossSalesCents' | 'grossQuantity' | 'confirmedRefundCents' | 'returnedQuantity' | 'netSalesCents' | 'netQuantity'>;

export interface NetSalesTrendRow extends NetSalesSummary {
  period: string;
}

export interface NetSalesDimensionRow extends NetSalesSummary {
  key: string;
  label: string;
  dimension: SalesDashboardDimension;
  combination: boolean;
  unitPriceCents?: number | null;
  unitPriceMasked?: boolean;
}

export interface NetSalesDataQuality extends Record<string, unknown> {
  missingPriceOrders: number;
  missingPriceSkus: number;
  blockingOrders: number;
  fallbackDateOrders: number;
  excludedGrossQuantity: number;
}

export interface SalesDashboardV2Filters extends Record<string, string | number | undefined> {
  platform?: string;
  shopId?: string;
  shopType?: string;
  sku?: string;
  combination?: string;
  warehouse?: string;
  dateFrom?: string;
  dateTo?: string;
}
export interface SalesFilterOption extends Record<string, unknown> {
  value: string;
  label: string;
  platform?: string;
}
export interface NetSalesFilterOptions extends Record<string, unknown> {
  platforms: SalesFilterOption[];
  shops: SalesFilterOption[];
  salesUnits: SalesFilterOption[];
  combinations: SalesFilterOption[];
  warehouses: SalesFilterOption[];
}
export interface SalesExceptionFilterOptions extends Record<string, unknown> {
  states: SalesFilterOption[];
  platforms: SalesFilterOption[];
  shops: SalesFilterOption[];
  salesUnits: SalesFilterOption[];
  warehouses: SalesFilterOption[];
}

export interface SalesDashboardDimensionQuery extends SalesDashboardV2Filters {
  dimension: SalesDashboardDimension;
  sortBy: SalesDashboardSort;
  sortDirection: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

function dashboardQuery(filters: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const value = query.toString();
  return value ? `?${value}` : '';
}

export function getSalesDashboardV2Summary(filters: SalesDashboardV2Filters = {}): Promise<ApiResponse<NetSalesSummary>> {
  return apiGet(`/sales-dashboard-v2/summary${dashboardQuery(filters)}`, { cacheTtlMs: DASHBOARD_READ_CACHE_TTL_MS, cacheWarmDomain: 'sales-dashboard' });
}

export function getSalesDashboardV2FilterOptions(): Promise<ApiResponse<NetSalesFilterOptions>> {
  return apiGet('/sales-dashboard-v2/filter-options', { cacheTtlMs: DASHBOARD_FILTER_CACHE_TTL_MS });
}

export function getSalesExceptionFilterOptions(): Promise<ApiResponse<SalesExceptionFilterOptions>> {
  return apiGet('/sales-exceptions/filter-options');
}

export function listSalesDashboardV2Trend(filters: SalesDashboardV2Filters = {}): Promise<ApiResponse<NetSalesTrendRow[]>> {
  return apiGet(`/sales-dashboard-v2/trend${dashboardQuery({ ...filters, granularity: 'day' })}`, { cacheTtlMs: DASHBOARD_READ_CACHE_TTL_MS, cacheWarmDomain: 'sales-dashboard' });
}

export function listSalesDashboardV2Dimensions(query: SalesDashboardDimensionQuery): Promise<ApiResponse<NetSalesDimensionRow[]>> {
  return apiGet(`/sales-dashboard-v2/dimensions${dashboardQuery(query)}`);
}

export function getSalesDashboardV2DataQuality(filters: SalesDashboardV2Filters = {}): Promise<ApiResponse<NetSalesDataQuality>> {
  return apiGet(`/sales-dashboard-v2/data-quality${dashboardQuery(filters)}`);
}
