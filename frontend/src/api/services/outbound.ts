import { apiDownload, apiGet, apiPatch, apiPost, apiPostBinary } from '../client';
import type { ApiResponse } from '../types';

const DASHBOARD_READ_CACHE_TTL_MS = 5 * 60_000;
const DASHBOARD_FILTER_CACHE_TTL_MS = 5 * 60_000;

export interface StandardOutboundImportRow extends Record<string, unknown> {
  rowNo: number;
  systemOrderNo?: string;
  sourceDocumentNo?: string;
  sourceSubOrderNo?: string;
  shopName: string;
  skuCode: string;
  productName?: string;
  quantity: unknown;
  orderNo: string;
  expressNo?: string;
  paidAt?: unknown;
  shippedAt?: unknown;
  shippingAddress?: unknown;
  shippingProvince?: unknown;
  shippingCity?: unknown;
  shippingDistrict?: unknown;
}

export interface OutboundSkippedRows {
  total: number;
  byReason: {
    empty: number;
    na: number;
    total?: number;
  };
}

export interface OutboundValidationError {
  rowNo: number;
  field: string;
  code: string;
  message: string;
  value?: unknown;
  nonBlocking?: boolean;
}

export interface OutboundOverwriteImpact {
  totalRows: number;
  totalQuantity: number;
  scopes: Array<{
    warehouseId: string;
    outboundDate: string;
    sourceDocumentNo?: string;
    orderNo?: string;
    expressNo?: string;
    legacyMissingKey?: boolean;
    rowCount: number;
    quantity: number;
  }>;
}

export interface OutboundImportPreview extends Record<string, unknown> {
  batchId: string;
  sourceFileId?: string;
  status: string;
  sourceFilename: string;
  sourceType?: 'manual_order' | 'offline_shop' | string;
  sourceLabel?: string;
  settlementMonth?: string;
  importScope?: { mode: 'month_range' | 'exact_date'; start: string; end: string };
  writeMode: 'incremental' | 'replace_month' | 'replace_scope';
  templateType: string;
  warehouse: {
    id: string;
    name: string;
    matchedBy: string;
  };
  period: {
    start: string | null;
    end: string | null;
  };
  rowCount: number;
  skippedRows: OutboundSkippedRows;
  unmatchedSkuCodes: string[];
  autoCreatableSkuCodes: string[];
  blockedSkuCodes: string[];
  unmatchedSkuMappings: Array<{ skuCode: string; productName: string }>;
  unmatchedShops: string[];
  validationErrors: OutboundValidationError[];
  matched: {
    rows: number;
    skuCodes: number;
    shops: number;
  };
  overwriteImpact: OutboundOverwriteImpact;
  confirmable: boolean;
  recheckable: boolean;
  sourceFileRequired: boolean;
  recoveryTask?: Pick<PendingOutboundImportBatch, 'taskState' | 'reason' | 'relatedBatchId'>;
  processing?: {
    stage: 'queued' | 'matching' | 'confirming' | 'reconciling' | 'failed';
    processedRows: number;
    totalRows: number;
    progress: number;
    errorCode?: string;
    errorMessage?: string;
    remarkCount?: number;
  };
  mapping?: {
    sheetName?: string;
    headerRow?: number;
    quantityOnly?: boolean;
    fields: Record<string, string>;
    amount: {
      mapped: boolean;
      sourceColumn?: string;
      granularity?: 'package';
      snapshotRows: number;
      missingRows: number;
    };
  };
  region?: {
    datasetVersion: string;
    exact: number;
    partial: number;
    ambiguous: number;
    missing: number;
    unmatched: number;
  };
  insertedRows?: number;
  updatedRows?: number;
  unchangedRows?: number;
  supersededRows?: number;
  removedRows?: number;
  replacedBatchCount?: number;
  deletedRemarkCount?: number;
  replacedByBatchId?: string;
  replacedAt?: string;
  outboundDates?: string[];
}

export type OutboundImportFieldKey = 'systemOrderNo' | 'sourceDocumentNo' | 'sourceSubOrderNo' | 'shopName' | 'skuCode' | 'productName' | 'quantity' | 'orderNo' | 'expressNo' | 'paidAt' | 'shippedAt' | 'salesAmount' | 'shippingAddress' | 'shippingProvince' | 'shippingCity' | 'shippingDistrict';
export interface OutboundWorkbookInspection extends Record<string, unknown> {
  sourceFilename: string;
  sourceFileId?: string;
  fingerprint: string;
  sheets: Array<{
    name: string;
    headerCandidates: Array<{
      rowNo: number;
      columns: string[];
      sampleRows: Array<Record<string, string | number | boolean | null>>;
      recommendedFields: Partial<Record<OutboundImportFieldKey, string>>;
      detectedAmountColumns: string[];
      matchLevel: 'recommended' | 'manual';
    }>;
  }>;
}

export interface OutboundImportSourceFile {
  sourceFileId: string;
  sourceFilename: string;
  warehouseId: string | null;
  createdAt: string;
  uploadedBy: string;
  byteSize: number;
  sha256: string;
}

export interface OutboundImportSourceFileHistoryItem extends OutboundImportSourceFile {
  batchId?: string | null;
  batchStatus?: string | null;
  latestAttempt?: { stage: string; status: string; errorCode?: string } | null;
  contentAvailable: boolean;
  canDownload: boolean;
}

export interface OutboundImportSourceFileHistory {
  files: OutboundImportSourceFileHistoryItem[];
  total: number;
}

export interface OutboundImportMonthlyData {
  warehouseId: string;
  warehouseName: string;
  month: string;
  rowCount: number;
  totalQuantity: number;
  lastConfirmedAt: string | null;
  canExport: boolean;
}

export interface OutboundImportMonthlyDataHistory {
  months: OutboundImportMonthlyData[];
  total: number;
}

export type OutboundDashboardGranularity = 'total' | 'day' | 'week' | 'biweek' | 'month' | 'quarter' | 'year';

export interface OutboundDashboardFilters {
  dateFrom?: string;
  dateTo?: string;
  warehouseId?: string;
  shopId?: string;
  productId?: string;
  salesUnitId?: string;
  granularity?: OutboundDashboardGranularity;
}

export type OutboundAmountStatus = 'included' | 'package_shared' | 'missing' | 'conflict';
export type OutboundReconciliationAmountRule = 'keep_source' | 'manual_actual' | 'manual_refund' | 'zero' | 'negate_source' | 'manual';
export type OutboundConfigurableReconciliationAmountRule = Exclude<OutboundReconciliationAmountRule, 'negate_source' | 'manual'>;
export interface OutboundDashboardLine extends Record<string, unknown> {
  id: string;
  batchId: string;
  sourceFilename: string;
  warehouseId: string;
  warehouseName: string;
  shopId: string;
  shopName: string;
  shopPlatform?: string;
  salesUnitId: string | null;
  salesUnitCode: string;
  salesUnitName: string;
  sourceSkuCode: string;
  sourceProductName: string;
  systemOrderNo: string;
  sourceDocumentNo: string;
  sourceSubOrderNo: string;
  sourceValues?: Record<string, string | number | boolean | null>;
  quantity: number;
  outboundDate: string;
  paidDate: string;
  orderNo: string;
  expressNo: string;
  attributedUserId?: string;
  attributedUserName?: string;
  attributedUserRole?: string;
  remarkOptionId?: string;
  remarkLabel?: string;
  remarkUpdatedBy?: string;
  remarkUpdatedAt?: string;
  amountCents?: number;
  amountStatus?: OutboundAmountStatus;
  amountIssueId?: string;
  amountIssueType?: 'missing_amount' | 'missing_identity' | 'invalid_granularity' | 'mixed_granularity' | 'package_amount_mismatch' | 'stale_allocation';
  amountIssueMessage?: string;
  amountIssuePeers?: Array<{
    id: string;
    batchId: string;
    sourceFilename: string;
    outboundDate: string;
    warehouseName: string;
    shopName: string;
    shopPlatform?: string;
    orderNo: string;
    expressNo: string;
    salesUnitCode: string;
    salesUnitName: string;
    quantity: number;
    paidDate?: string;
    sourceSkuCode?: string;
    sourceProductName?: string;
    amountCents?: number;
    amountStatus?: OutboundAmountStatus;
    importedAllocationCents?: number;
    reconciledAmountCents?: number;
  }>;
  amountGroupId?: string;
  amountGroupPeers?: Array<{
    id: string;
    salesUnitCode: string;
    salesUnitName: string;
    quantity: number;
    importedAllocationCents?: number;
    reconciledAmountCents?: number;
  }>;
  importedAllocationCents?: number;
  amountInputCents?: number;
  reconciledAmountCents?: number;
  reconciliationDifferenceCents?: number;
  amountRule?: OutboundReconciliationAmountRule;
  amountIsManual?: boolean;
}

export interface OutboundRemarkOption extends Record<string, unknown> {
  id: string;
  label: string;
  amountRule: OutboundReconciliationAmountRule;
  allowAmountOverride: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface OutboundReconciliationSummary extends Record<string, unknown> {
  totalRows: number;
  importedAmountCents: number | null;
  reconciledAmountCents: number | null;
  differenceCents: number | null;
  unresolvedAmountRows: number;
  involvedOrderCount: number;
  reconciledOrderCount: number;
  pendingOrderCount: number;
  statisticsSource: 'locked' | 'draft';
}

export interface OutboundDashboardLineFilters extends OutboundDashboardFilters {
  page?: number;
  pageSize?: number;
  allIssues?: boolean;
  amountIssue?: 'any' | 'missing' | 'conflict';
  remarkOptionId?: string;
  search?: string;
}

export interface OutboundDashboardFilterOption extends Record<string, unknown> {
  id: string;
  name: string;
  platform?: string;
}

export interface OutboundDashboardFilterOptions extends Record<string, unknown> {
  warehouses: OutboundDashboardFilterOption[];
  shops: OutboundDashboardFilterOption[];
  products: OutboundDashboardFilterOption[];
  salesUnits: OutboundDashboardFilterOption[];
}

export interface OutboundDashboardSummary extends Record<string, unknown> {
  totalQuantity: number;
  goodsCount: number;
  shopsCount: number;
  warehousesCount: number;
  latestOutboundDate: string;
  latestConfirmedAt: string;
  latestConfirmedBy: string;
}

export interface SalesDataAmountSummary extends Record<string, unknown> {
  salesAmountCents: number;
  amountMissingRows: number;
  amountIdentityConflict: number;
}

export interface SalesDataAmountRow extends Record<string, unknown> {
  id?: string;
  name?: string;
  periodStart?: string;
  periodEnd?: string;
  salesAmountCents: number;
  roleLabel?: string;
  code?: string;
  associatedSalesUnitCount?: number;
  salesAmountMode?: 'associated';
}

export interface SalesDataWorkspaceAmounts extends Record<string, unknown> {
  summary: SalesDataAmountSummary;
  trend: SalesDataAmountRow[];
  dimensions: {
    warehouses: SalesDataAmountRow[];
    shops: SalesDataAmountRow[];
    salesUnits: SalesDataAmountRow[];
    products: SalesDataAmountRow[];
    shopSalesUnits: SalesDataAmountRow[];
    salesAttributions: SalesDataAmountRow[];
    regions: SalesDataAmountRow[];
  };
}

export type OutboundRegionLevel = 'province' | 'city' | 'district';
export interface OutboundRegionGroup extends Record<string, unknown> {
  code: string;
  name: string;
  quantity: number;
  recordCount: number;
  /** @deprecated Use recordCount. Retained for rolling-deploy compatibility. */
  orderCount: number;
  rowCount: number;
  matchRate: number;
  salesAmountCents?: number;
}
export interface OutboundRegionDashboard extends Record<string, unknown> {
  datasetVersion: string;
  level: OutboundRegionLevel;
  parentCode?: string;
  groups: OutboundRegionGroup[];
  summary: {
    quantity: number;
    recordCount: number;
    /** @deprecated Use recordCount. Retained for rolling-deploy compatibility. */
    orderCount: number;
    recognizedRows: number;
    unknownRows: number;
    salesAmountCents?: number;
  };
}

export interface OutboundRegionCorrection extends Record<string, unknown> {
  lineId: string;
  batchId: string;
  sourceFilename: string;
  warehouseId: string;
  warehouseName: string;
  shopId: string;
  shopName: string;
  sourceSkuCode: string;
  sourceProductName: string;
  quantity: number;
  outboundDate: string;
  orderNo: string;
  expressNo: string;
  status: 'exact' | 'partial' | 'ambiguous' | 'missing' | 'unmatched';
  reason: string;
  region: {
    provinceCode?: string;
    provinceName?: string;
    cityCode?: string;
    cityName?: string;
    districtCode?: string;
    districtName?: string;
  } | null;
}

export interface SalesRegionOption extends Record<string, unknown> {
  code: string;
  name: string;
}

export interface OutboundWarehouseRow extends Record<string, unknown> {
  warehouseId: string;
  warehouseName: string;
  quantity: number;
}

export interface OutboundShopSkuRow extends Record<string, unknown> {
  id?: string;
  periodStart?: string;
  periodEnd?: string;
  shopId: string | null;
  shop: string;
  platform?: string;
  salesUnitId: string | null;
  salesUnitCode: string;
  salesUnitName?: string;
  warehouses?: OutboundDashboardFilterOption[];
  quantity: number;
}

export interface OutboundSkuRow extends Record<string, unknown> {
  id?: string;
  periodStart?: string;
  periodEnd?: string;
  salesUnitId: string | null;
  salesUnitCode: string;
  salesUnitName?: string;
  warehouses?: OutboundDashboardFilterOption[];
  quantity: number;
}

export interface OutboundProductRow extends Record<string, unknown> {
  id?: string;
  periodStart?: string;
  periodEnd?: string;
  productId: string;
  productCode: string;
  productName: string;
  warehouses?: OutboundDashboardFilterOption[];
  quantity: number;
}

export interface OutboundShopProductRow extends OutboundProductRow {
  shopId: string | null;
  shop: string;
  platform?: string;
}

function queryString(filters: OutboundDashboardLineFilters) {
  const params = new URLSearchParams();
  if (filters.dateFrom) {
    params.set('dateFrom', filters.dateFrom);
  }
  if (filters.dateTo) {
    params.set('dateTo', filters.dateTo);
  }
  if (filters.warehouseId) {
    params.set('warehouseId', filters.warehouseId);
  }
  if (filters.shopId) {
    params.set('shopId', filters.shopId);
  }
  if (filters.productId) {
    params.set('productId', filters.productId);
  }
  if (filters.salesUnitId) {
    params.set('salesUnitId', filters.salesUnitId);
  }
  if (filters.granularity) {
    params.set('granularity', filters.granularity);
  }
  if (filters.page) params.set('page', String(filters.page));
  if (filters.pageSize) params.set('pageSize', String(filters.pageSize));
  if (filters.allIssues) params.set('allIssues', 'true');
  if (filters.amountIssue) params.set('amountIssue', filters.amountIssue);
  if (filters.remarkOptionId) params.set('remarkOptionId', filters.remarkOptionId);
  if (filters.search) params.set('search', filters.search);
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function previewOutboundImport(input: {
  sourceFilename: string;
  sourceType?: string;
  settlementMonth?: string;
  dateFrom?: string;
  dateTo?: string;
  scopeMode?: 'month_range' | 'exact_date';
  writeMode?: 'incremental' | 'replace_month' | 'replace_scope';
  warehouseId?: string;
  templateType?: string;
  rows: StandardOutboundImportRow[];
}): Promise<ApiResponse<OutboundImportPreview>> {
  return apiPost('/outbound-import/preview', input);
}

function fileArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
        return;
      }
      reject(new Error('XLSX 文件读取失败。'));
    });
    reader.addEventListener('error', () => reject(reader.error ?? new Error('XLSX 文件读取失败。')));
    reader.readAsArrayBuffer(file);
  });
}

export async function previewOutboundImportFile(input: {
  sourceFilename: string;
  sourceType?: string;
  settlementMonth?: string;
  dateFrom?: string;
  dateTo?: string;
  scopeMode?: 'month_range' | 'exact_date';
  writeMode?: 'incremental' | 'replace_month' | 'replace_scope';
  warehouseId?: string;
  sheetName?: string;
  headerRow?: number;
  fields?: Partial<Record<OutboundImportFieldKey, string>>;
  templateId?: string;
  templateBindingVersion?: number;
  templateOverride?: boolean;
  workbookFingerprint?: string;
  detectedAmountColumns?: string[];
  file?: File;
  sourceFileId?: string;
}): Promise<ApiResponse<OutboundImportPreview>> {
  const params = new URLSearchParams({ sourceFilename: input.sourceFilename });
  if (input.sourceFileId) params.set('sourceFileId', input.sourceFileId);
  if (input.warehouseId) {
    params.set('warehouseId', input.warehouseId);
  }
  if (input.settlementMonth) {
    params.set('settlementMonth', input.settlementMonth);
  }
  if (input.dateFrom) params.set('dateFrom', input.dateFrom);
  if (input.dateTo) params.set('dateTo', input.dateTo);
  if (input.scopeMode) params.set('scopeMode', input.scopeMode);
  if (input.writeMode) params.set('writeMode', input.writeMode);
  if (input.sourceType) {
    params.set('sourceType', input.sourceType);
  }
  if (input.sheetName) params.set('sheetName', input.sheetName);
  if (input.headerRow) params.set('headerRow', String(input.headerRow));
  if (input.fields && Object.keys(input.fields).length > 0) params.set('fields', JSON.stringify(input.fields));
  if (input.templateId) params.set('templateId', input.templateId);
  if (input.templateBindingVersion !== undefined) params.set('templateBindingVersion', String(input.templateBindingVersion));
  if (input.templateOverride) params.set('templateOverride', 'true');
  if (input.workbookFingerprint) params.set('workbookFingerprint', input.workbookFingerprint);
  if (input.detectedAmountColumns?.length) params.set('detectedAmountColumns', JSON.stringify(input.detectedAmountColumns));
  if (input.sourceFileId) {
    return apiPost(`/outbound-import/preview-file?${params.toString()}`, {});
  }
  if (!input.file) throw new Error('请选择需要检查的 xlsx 文件。');
  return apiPostBinary(`/outbound-import/preview-file?${params.toString()}`, await fileArrayBuffer(input.file), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export async function inspectOutboundImportFile(input: { sourceFilename: string; warehouseId?: string; templateId?: string; file?: File; sourceFileId?: string }): Promise<ApiResponse<OutboundWorkbookInspection>> {
  const params = new URLSearchParams({ sourceFilename: input.sourceFilename });
  if (input.warehouseId) params.set('warehouseId', input.warehouseId);
  if (input.templateId) params.set('templateId', input.templateId);
  if (input.sourceFileId) {
    params.set('sourceFileId', input.sourceFileId);
    return apiPost(`/outbound-import/inspect-file?${params.toString()}`, {});
  }
  if (!input.file) throw new Error('请选择需要读取的 xlsx 文件。');
  return apiPostBinary(`/outbound-import/inspect-file?${params.toString()}`, await fileArrayBuffer(input.file), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export async function archiveOutboundImportSourceFile(input: { sourceFilename: string; warehouseId?: string; file: File }): Promise<ApiResponse<OutboundImportSourceFile>> {
  const params = new URLSearchParams({ sourceFilename: input.sourceFilename });
  if (input.warehouseId) params.set('warehouseId', input.warehouseId);
  return apiPostBinary(`/outbound-import/source-files?${params.toString()}`, await fileArrayBuffer(input.file), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export function listOutboundImportSourceFiles(page = 1): Promise<ApiResponse<OutboundImportSourceFileHistory>> {
  return apiGet(`/outbound-import/source-files?page=${Math.max(1, Math.trunc(page) || 1)}`);
}

export function downloadOutboundImportSourceFile(sourceFileId: string, sourceFilename: string) {
  return apiDownload(`/outbound-import/source-files/${encodeURIComponent(sourceFileId)}/download`, sourceFilename);
}

export function listOutboundImportMonthlyData(page = 1): Promise<ApiResponse<OutboundImportMonthlyDataHistory>> {
  return apiGet(`/outbound-import/monthly-data?page=${Math.max(1, Math.trunc(page) || 1)}`);
}

export function downloadOutboundImportMonthlyData(warehouseId: string, month: string) {
  const params = new URLSearchParams({ warehouseId, month });
  return apiDownload(`/outbound-import/monthly-data/export?${params.toString()}`, `${month}-已确认出库数据.xlsx`);
}

export function confirmOutboundImport(batchId: string, confirmedPendingGoodsCodes: string[] = [], confirmScopeOverwrite = false): Promise<ApiResponse<OutboundImportPreview>> {
  return apiPost('/outbound-import/confirm', {
    batchId,
    confirmedPendingGoodsCodes,
    ...(confirmScopeOverwrite ? { confirmScopeOverwrite: true } : {})
  });
}

export function getOutboundImportBatch(batchId: string): Promise<ApiResponse<OutboundImportPreview>> {
  return apiGet(`/outbound-import/batches/${encodeURIComponent(batchId)}`);
}

export interface PendingOutboundImportBatch {
  batchId: string;
  status: 'previewed' | 'processing' | 'confirming' | 'reconciling';
  sourceFilename: string;
  warehouseId: string;
  warehouseName: string;
  periodStart: string | null;
  periodEnd: string | null;
  rowCount: number;
  createdAt: string;
  taskState: 'ready' | 'needs_attention' | 'running' | 'completed_elsewhere' | 'historical_review';
  reason: string;
  relatedBatchId?: string | null;
}

export type OutboundImportTaskView = 'actionable' | 'history';

export interface OutboundImportTaskCounts {
  actionable: number;
  history: number;
  running: number;
  ready: number;
  needsAttention: number;
  completedElsewhere: number;
  historicalReview: number;
}

export interface PendingOutboundImportBatches {
  batches: PendingOutboundImportBatch[];
  total: number;
  counts: OutboundImportTaskCounts;
}

export function listPendingOutboundImportBatches(page = 1, view: OutboundImportTaskView = 'actionable'): Promise<ApiResponse<PendingOutboundImportBatches>> {
  return apiGet(`/outbound-import/pending?page=${Math.max(1, Math.trunc(page) || 1)}&view=${view}`);
}

export function recheckOutboundImport(batchId: string): Promise<ApiResponse<OutboundImportPreview>> {
  return apiPost(`/outbound-import/batches/${encodeURIComponent(batchId)}/recheck`, {});
}

export function listOutboundDashboardShopSku(filters: OutboundDashboardFilters): Promise<ApiResponse<OutboundShopSkuRow[]>> {
  return apiGet(`/outbound-dashboard/shop-sku${queryString(filters)}`, { cacheTtlMs: DASHBOARD_READ_CACHE_TTL_MS, cacheWarmDomain: 'sales-dashboard' });
}

export function listOutboundDashboardSku(filters: OutboundDashboardFilters): Promise<ApiResponse<OutboundSkuRow[]>> {
  return apiGet(`/outbound-dashboard/sku${queryString(filters)}`, { cacheTtlMs: DASHBOARD_READ_CACHE_TTL_MS });
}

export function getOutboundDashboardSummary(filters: OutboundDashboardFilters): Promise<ApiResponse<OutboundDashboardSummary>> {
  return apiGet(`/outbound-dashboard/summary${queryString(filters)}`, { cacheTtlMs: DASHBOARD_READ_CACHE_TTL_MS, cacheWarmDomain: 'sales-dashboard' });
}

export function listOutboundDashboardRegions(filters: OutboundDashboardFilters & { level?: OutboundRegionLevel; parentCode?: string; includeAmounts?: boolean }): Promise<ApiResponse<OutboundRegionDashboard>> {
  const params = new URLSearchParams(queryString(filters).replace(/^\?/, ''));
  if (filters.level) params.set('level', filters.level);
  if (filters.parentCode) params.set('parentCode', filters.parentCode);
  if (filters.includeAmounts === false) params.set('includeAmounts', 'false');
  const query = params.toString();
  return apiGet(`/outbound-dashboard/regions${query ? `?${query}` : ''}`, { cacheTtlMs: DASHBOARD_READ_CACHE_TTL_MS, cacheWarmDomain: 'sales-dashboard' });
}

export function listOutboundRegionCorrections(filters: OutboundDashboardFilters & { level?: OutboundRegionLevel; parentCode?: string }): Promise<ApiResponse<OutboundRegionCorrection[]>> {
  const params = new URLSearchParams(queryString(filters).replace(/^\?/, ''));
  if (filters.level) params.set('level', filters.level);
  if (filters.parentCode) params.set('parentCode', filters.parentCode);
  const query = params.toString();
  return apiGet(`/outbound-dashboard/region-corrections${query ? `?${query}` : ''}`);
}

export function listSalesRegionOptions(level: OutboundRegionLevel, parentCode = ''): Promise<ApiResponse<SalesRegionOption[]>> {
  const params = new URLSearchParams({ level });
  if (parentCode) params.set('parentCode', parentCode);
  return apiGet(`/sales-regions/options?${params.toString()}`);
}

export function saveOutboundRegionCorrection(lineId: string, input: {
  provinceCode: string;
  cityCode: string;
  districtCode?: string;
  reason: string;
}): Promise<ApiResponse<{ lineId: string; region: OutboundRegionCorrection['region']; reason: string }>> {
  return apiPatch(`/outbound-dashboard/region-corrections/${encodeURIComponent(lineId)}`, input);
}

export function listOutboundDashboardWarehouse(filters: OutboundDashboardFilters): Promise<ApiResponse<OutboundWarehouseRow[]>> {
  return apiGet(`/outbound-dashboard/warehouse${queryString(filters)}`);
}

export function listOutboundDashboardProduct(filters: OutboundDashboardFilters): Promise<ApiResponse<OutboundProductRow[]>> {
  return apiGet(`/outbound-dashboard/product${queryString(filters)}`, { cacheTtlMs: DASHBOARD_READ_CACHE_TTL_MS });
}

export function listOutboundDashboardShopProduct(filters: OutboundDashboardFilters): Promise<ApiResponse<OutboundShopProductRow[]>> {
  return apiGet(`/outbound-dashboard/shop-product${queryString(filters)}`, { cacheTtlMs: DASHBOARD_READ_CACHE_TTL_MS });
}

export function listOutboundDashboardFilters(): Promise<ApiResponse<OutboundDashboardFilterOptions>> {
  return apiGet('/outbound-dashboard/filters', { cacheTtlMs: DASHBOARD_FILTER_CACHE_TTL_MS });
}

/** Dedicated monthly-reconciliation projection. Unlike the outbound dashboard it is authorized by reconciliation.view. */
export function listReconciliationFilters(): Promise<ApiResponse<OutboundDashboardFilterOptions>> {
  return apiGet('/reconciliation/filters', { cacheTtlMs: DASHBOARD_FILTER_CACHE_TTL_MS });
}

export function listOutboundDashboardLines(filters: OutboundDashboardLineFilters): Promise<ApiResponse<OutboundDashboardLine[]>> {
  return apiGet(`/outbound-dashboard/lines${queryString(filters)}`);
}

/** Dedicated monthly-reconciliation projection. Amount fields are omitted unless separately authorized. */
export function listReconciliationLines(filters: OutboundDashboardLineFilters): Promise<ApiResponse<OutboundDashboardLine[]>> {
  return apiGet(`/reconciliation/lines${queryString(filters)}`);
}

export function getOutboundReconciliationSummary(filters: OutboundDashboardLineFilters): Promise<ApiResponse<OutboundReconciliationSummary>> {
  return apiGet(`/outbound-dashboard/reconciliation-summary${queryString(filters)}`);
}

export function downloadOutboundDashboardLines(filters: OutboundDashboardLineFilters, fallbackFilename: string) {
  return apiDownload(`/outbound-dashboard/lines/export${queryString(filters)}`, fallbackFilename);
}

export function listOutboundRemarkOptions(): Promise<ApiResponse<OutboundRemarkOption[]>> {
  return apiGet('/outbound-dashboard/remark-options');
}

export function createOutboundRemarkOption(input: { label: string; amountRule: OutboundConfigurableReconciliationAmountRule }): Promise<ApiResponse<OutboundRemarkOption>> {
  return apiPost('/outbound-dashboard/remark-options', input);
}

export function updateOutboundRemarkOption(optionId: string, input: { label: string; amountRule: OutboundConfigurableReconciliationAmountRule; confirmActiveDraftRecalculation?: boolean }): Promise<ApiResponse<OutboundRemarkOption>> {
  return apiPatch(`/outbound-dashboard/remark-options/${encodeURIComponent(optionId)}`, input);
}

export function saveOutboundLineRemark(lineId: string, input: { optionId: string; amountInputCents?: number }): Promise<ApiResponse<{
  lineId: string;
  remarkOptionId: string | null;
  remarkLabel: string | null;
  amountRule: OutboundReconciliationAmountRule;
  importedAllocationCents: number;
  amountInputCents?: number;
  reconciledAmountCents: number;
  reconciliationDifferenceCents: number;
  amountIsManual: boolean;
  remarkUpdatedBy: string;
  remarkUpdatedAt: string;
}>> {
  return apiPatch(`/outbound-dashboard/lines/${encodeURIComponent(lineId)}/remark`, input);
}

export function getSalesDataWorkspaceAmounts(filters: OutboundDashboardFilters): Promise<ApiResponse<SalesDataWorkspaceAmounts>> {
  return apiGet(`/sales-data-workspace/amounts${queryString(filters)}`, { cacheTtlMs: DASHBOARD_READ_CACHE_TTL_MS });
}
