import { apiGet, apiPatch, apiPost, apiPostBinary } from '../client';
import type { ApiResponse } from '../types';

export type ContentSourceKind = 'douyin_open' | 'oceanengine' | 'douyin_shop' | 'selected_alliance' | 'douyin_miniprogram' | 'manual' | string;
export type ContentOwnership = 'self_operated' | 'selected_alliance' | 'douyin_miniprogram';
export interface ContentOption { id: string; label: string; value?: string; type?: string; }
export interface ContentFreshness { latestAt?: string | null; status?: 'fresh' | 'delayed' | 'stale' | 'unavailable'; coverage?: string; missingReason?: string | null; }
export interface ContentMetric { available: boolean; views: number | null; likes?: number | null; comments?: number | null; shares?: number | null; completes?: number | null; adSpendCents?: number | null; paymentCents?: number | null; paymentRoi?: number | null; }
export interface ContentMetricContext {
  sourceKind: string;
  sourceKeys: string[];
  reportTypes: string[];
  reportTypeStatus: string;
  grains: string[];
  businessDateStart: string | null;
  businessDateEnd: string | null;
  latestObservationAt: string | null;
  latestSnapshotAt: string | null;
  latestImportConfirmedAt: string | null;
  importConfirmationStatus: string;
  availabilityStatus: string;
  continuityStatus: string;
  missingReasons: Record<string, string>;
}
export interface ContentVideoRow extends Record<string, unknown> { id: string; title: string; coverUrl?: string | null; accountId?: string | null; accountName?: string | null; accountGroups?: string[]; creatorId?: string | null; creatorName?: string | null; ownerName?: string | null; ownership: ContentOwnership; productId?: string | null; productName?: string | null; promotionScenes?: string[]; promotionSceneIds?: string[]; labels?: string[]; labelIds?: string[]; reviewStatus?: string; promotionStatus?: string; note?: string | null; publishedAt?: string | null; status?: string; sourceKinds?: ContentSourceKind[]; identityStatus?: 'confirmed' | 'pending' | 'unmatched'; freshness?: ContentFreshness; metrics: ContentMetric; trend?: Array<{ date: string; views: number | null; paymentRoi?: number | null; adSpendCents?: number | null; paymentCents?: number | null }>; identities?: Array<{ source: string; externalId: string; status?: string }>; updatedAt?: string | null; }
export interface ContentDashboard { summary: { videoCount: number | null; accountCount: number | null; views: number | null; interactions: number | null; paymentRoi?: number | null; adSpendCents?: number | null; paymentCents?: number | null; }; trend: Array<{ date: string; views: number | null; paymentRoi?: number | null; adSpendCents?: number | null; paymentCents?: number | null }>; groupRows: Array<{ key: string; label: string; videoCount: number | null; views: number | null; interactions: number | null; paymentRoi?: number | null; adSpendCents?: number | null; paymentCents?: number | null }>; rankings: ContentVideoRow[]; freshness?: ContentFreshness; coverage?: Array<{ label: string; value: string; status?: string }>; coverageCode?: string; metricContext?: ContentMetricContext; }
export interface ContentFilterOptions { accounts?: ContentOption[]; accountGroups?: ContentOption[]; products?: ContentOption[]; creators?: ContentOption[]; scenes?: ContentOption[]; labels?: ContentOption[]; sourceKinds?: ContentOption[]; owners?: ContentOption[]; }
export interface ContentVideoPage { rows: ContentVideoRow[]; total: number; canViewMetrics?: boolean; freshness?: ContentFreshness; }
export interface ContentSavedView { id: string; name: string; config: { filters?: Record<string, unknown>; groupBy?: string; sort?: { field: string; direction: 'asc' | 'desc' }; table?: Record<string, unknown> }; }
export interface ContentAccountGroup extends Record<string, unknown> { id: string; name: string; accountIds: string[]; }
export interface ContentDirectoryRow extends Record<string, unknown> { id: string; sourceId: string; entityKind: 'account' | 'creator'; name: string; handle?: string | null; type: string; groups: string[]; videoCount: number; freshnessAt?: string | null; status: string; }
export interface ContentAccountDirectory { accounts: ContentDirectoryRow[]; creators: ContentDirectoryRow[]; }
export interface ContentImportCoverageOrigin {
  originPlatform: string;
  originPlatformLabel: string;
  coverageStart: string | null;
  coverageEnd: string | null;
  lastDataDate: string | null;
  confirmedBatches: number;
  confirmedRows: number;
}
export interface ContentImportSummary {
  coverageStart: string | null;
  coverageEnd: string | null;
  lastDataDate: string | null;
  nextSuggestedDate: string | null;
  confirmedBatches: number;
  confirmedRows: number;
  lastConfirmedAt: string | null;
  byOrigin: ContentImportCoverageOrigin[];
  breakdown: ContentImportCoverageBreakdown[];
}
export interface ContentImportCoverageBreakdown {
  originPlatform: string;
  originPlatformLabel: string;
  reportType: string;
  reportTypeLabel: string;
  reportLevel: string | null;
  reportLevelLabel: string | null;
  coverageStart: string | null;
  coverageEnd: string | null;
  lastDataDate: string | null;
  nextSuggestedDate: string | null;
  confirmedBatches: number;
  confirmedRows: number;
  lastConfirmedAt: string | null;
}
export interface ContentImportValidation {
  status: 'ready' | 'needs_decision' | 'failed' | string;
  recognition?: 'header' | 'manual_selection' | null;
  headerContract?: { version?: string; match?: 'full_header_fingerprint' | null; fingerprint?: string | null };
  duplicateFile?: boolean;
  requiredInputs?: Array<{ kind: string; fields: string[] }>;
  rejectedRows?: {
    total: number;
    summaryRowsExcluded: number;
    invalidOrIncompleteRows: number;
    // Check responses intentionally include no source cell values. These are
    // safe reason-code aggregates that let the operator fix the workbook.
    issues?: Array<{ code: string; count: number; sampleRowNumbers: number[] }>;
  } | null;
}
export interface ContentImportBatch extends Record<string, unknown> {
  id: string;
  sourceFilename: string;
  status: string;
  storageStage: string | null;
  originPlatform: string;
  originPlatformLabel: string;
  reportType: string;
  reportTypeLabel: string;
  reportLevel: string;
  reportLevelLabel: string;
  sheetName: string | null;
  headerRow: number | null;
  detectedDateStart: string | null;
  detectedDateEnd: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  recordsRead: number;
  recordsAccepted: number;
  recordsRejected: number;
  projectedFacts: number;
  ignoredSummaryRows: number;
  canConfirm: boolean;
  requiresPeriodConfirmation: boolean;
  validation: ContentImportValidation | null;
  warnings: string[];
  createdAt: string | null;
  confirmedAt: string | null;
}
/** `percent` is stored as [0,1]; `ratio` is reserved for ROI-style multiples. */
export type ContentFactUnit = 'count' | 'cents' | 'percent' | 'ratio' | 'seconds' | string;
export interface ContentFactMetricDefinition { key: string; label: string; unit: ContentFactUnit; aggregation: string; sensitive: boolean; }
export interface ContentFactDimensionDefinition { key: string; label: string; }
export interface ContentFactReportType { reportType: string; label: string; originPlatform: string; grain: string; entityKind: string; dimensions: ContentFactDimensionDefinition[]; metrics: ContentFactMetricDefinition[]; factCount: number; latestConfirmedAt: string | null; }
export interface ContentFactCatalog { mappingVersion: string; reportTypes: ContentFactReportType[]; }
export interface ContentFactRow extends Record<string, unknown> { id: string; source: string; reportType: string; grain: string; date: string | null; period: { start: string | null; end: string | null }; entity: Record<string, unknown>; classification: { productId: string | null; productName: string | null } | null; dimensions: Record<string, unknown>; metrics: Record<string, number | null>; attributes: Record<string, unknown>; mappingVersion: string; }
export interface ContentFactPage { rows: ContentFactRow[]; page: number; pageSize: number; total: number; canViewSensitiveMetrics: boolean; }
export interface ContentFactSeriesPagination { page: number; pageSize: number; total: number; totalPages: number; hasMore: boolean; }
export interface ContentFactSummary { selection: Record<string, unknown>; metric: ContentFactMetricDefinition | null; coverage: Record<string, unknown>; totals: { value: number | null; entityCount?: number | null }; series: Array<{ key: string; label: string; value: number | null }>; seriesPagination: ContentFactSeriesPagination | null; warnings: string[]; canViewSensitiveMetrics: boolean; }
/** A content row is the durable entity keyed by a platform content/video ID. */
export interface ContentEntityField {
  key: string;
  label: string;
  value: unknown;
  kind: string;
  unit: ContentFactUnit | null;
  sensitive: boolean;
  reportType: string | null;
  sourceHeader: string | null;
  observedAt: string | null;
  originPlatform: string | null;
  sourceSystem: string | null;
}
export interface ContentEntityRow extends Record<string, unknown> {
  id: string;
  platform: string;
  contentId: string;
  title: string | null;
  publishedAt: string | null;
  latestObservedAt: string | null;
  sourceReportTypes: string[];
  sourceOrigins: string[];
  ingestionMethod: string | null;
  observationCount: number;
  fields: Record<string, ContentEntityField>;
}
export interface ContentEntityFieldDefinition { key: string; label: string; kind?: string; unit?: ContentFactUnit | null; sensitive?: boolean; }
export interface ContentEntityPage { rows: ContentEntityRow[]; total: number; page: number; pageSize: number; fieldDefinitions: ContentEntityFieldDefinition[]; unmatchedFactCount: number; canViewSensitiveMetrics: boolean; }

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => value && typeof value === 'object' ? value as Raw : {};
const jsonObject = (value: unknown): Raw => {
  if (typeof value !== 'string') return object(value);
  try { return object(JSON.parse(value)); } catch { return {}; }
};
const stringValue = (value: unknown) => typeof value === 'string' ? value : '';
const numberValue = (value: unknown) => typeof value === 'number' ? value : Number(value ?? 0) || 0;
const optionalNumberValue = (value: unknown) => value == null ? null : numberValue(value);
const completeMetricTotal = (...values: unknown[]) => values.every((value) => value != null)
  ? values.reduce<number>((total, value) => total + numberValue(value), 0)
  : null;
const array = (value: unknown) => Array.isArray(value) ? value : [];
const option = (value: unknown): ContentOption => { const row = object(value); return { id: stringValue(row.id), label: stringValue(row.name ?? row.label ?? row.code ?? row.id), value: stringValue(row.id), type: stringValue(row.type) || undefined }; };
const labels = (value: unknown) => array(value).map((item) => typeof item === 'string' ? item : stringValue(object(item).name ?? object(item).label)).filter(Boolean);
const ids = (value: unknown) => array(value).map((item) => typeof item === 'string' ? item : stringValue(object(item).id)).filter(Boolean);
const coverageText = (value: unknown) => {
  const code = stringValue(value);
  return ({
    not_imported: '尚未导入数据',
    not_configured: '暂无已确认导入',
    not_available: '暂无可用指标',
    manual_only: '仅手工报表导入',
    partial: '部分数据已覆盖',
    complete: '数据覆盖完整'
  } as Record<string, string>)[code] ?? code;
};
const coverageStatusText = (value: unknown) => {
  const code = stringValue(value);
  return ({ connected: '已有导入数据', pending_verification: '待核验', complete: '完整覆盖', partial: '部分覆盖', manual_only: '手工报表', not_available: '暂无指标', not_imported: '尚未导入', not_configured: '暂无已确认导入' } as Record<string, string>)[code] ?? '待核验';
};
const paymentRoi = (spend: number | null, payment: number | null) => spend != null && spend > 0 && payment != null ? payment / spend : null;
function derivedFreshness(latestAt: string | null): ContentFreshness {
  if (!latestAt) return { latestAt: null, status: 'unavailable' };
  const age = Date.now() - new Date(latestAt).getTime();
  return { latestAt, status: age <= 6 * 60 * 60 * 1000 ? 'fresh' : age <= 48 * 60 * 60 * 1000 ? 'delayed' : 'stale' };
}

function normalizeVideo(value: unknown): ContentVideoRow {
  const row = object(value); const source = row.source; const sourceKinds = array(row.sourceKinds ?? row.sources ?? (source ? [source] : [])).map((item) => stringValue(typeof item === 'string' ? item : object(item).key ?? object(item).kind)).filter(Boolean);
  const rawOwnership = stringValue(row.ownership ?? row.ownershipType); const ownership: ContentOwnership = rawOwnership === 'selected_alliance' ? 'selected_alliance' : rawOwnership === 'miniprogram_promotion' || rawOwnership === 'miniprogram' || rawOwnership === 'douyin_miniprogram' ? 'douyin_miniprogram' : 'self_operated';
  const fresh = object(row.freshness); const identity = stringValue(row.identityStatus ?? row.mappingStatus);
  const latestAt = stringValue(fresh.latestAt ?? row.freshnessAt) || null;
  const coverage = stringValue(fresh.coverage ?? row.coverage);
  const views = optionalNumberValue(row.playCount ?? row.views);
  const likes = optionalNumberValue(row.likeCount ?? row.likes);
  const comments = optionalNumberValue(row.commentCount ?? row.comments);
  const shares = optionalNumberValue(row.shareCount ?? row.shares);
  const metricsAvailable = [views, likes, comments, shares].some((metric) => metric != null);
  return { id: stringValue(row.id ?? row.videoId), title: stringValue(row.title ?? row.videoTitle ?? '未命名视频'), coverUrl: stringValue(row.coverUrl ?? row.cover_url) || null, accountId: stringValue(row.accountId) || null, accountName: stringValue(row.accountName), accountGroups: labels(row.accountGroups ?? row.groups), creatorId: stringValue(row.creatorId) || null, creatorName: stringValue(row.creatorName), ownerName: stringValue(row.ownerName ?? row.owner), ownership, productId: stringValue(row.productId) || null, productName: stringValue(row.productName), promotionScenes: labels(row.promotionScenes ?? row.scenes), promotionSceneIds: ids(row.promotionSceneIds ?? row.sceneIds ?? row.scenes), labels: labels(row.labels), labelIds: ids(row.labelIds ?? row.labels), reviewStatus: stringValue(row.reviewStatus), promotionStatus: stringValue(row.promotionStatus), note: stringValue(row.note) || null, publishedAt: stringValue(row.publishedAt) || null, status: stringValue(row.status), sourceKinds, identityStatus: identity === 'confirmed' ? 'confirmed' : identity === 'unmatched' ? 'unmatched' : 'pending', freshness: { ...derivedFreshness(latestAt), coverage, missingReason: stringValue(fresh.missingReason) || null }, metrics: { available: metricsAvailable, views, likes, comments, shares, completes: optionalNumberValue(row.completeCount), adSpendCents: optionalNumberValue(row.adSpendCents), paymentCents: optionalNumberValue(row.attributedPaymentCents ?? row.paymentCents), paymentRoi: optionalNumberValue(row.paymentRoi) }, updatedAt: stringValue(row.updatedAt) || null };
}
function normalizeMetricContext(value: unknown): ContentMetricContext | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = object(value); const missingReasons = object(row.missingReasons);
  return {
    sourceKind: stringValue(row.sourceKind), sourceKeys: array(row.sourceKeys).map(stringValue).filter(Boolean), reportTypes: array(row.reportTypes).map(stringValue).filter(Boolean), reportTypeStatus: stringValue(row.reportTypeStatus), grains: array(row.grains).map(stringValue).filter(Boolean),
    businessDateStart: nullableString(row.businessDateStart), businessDateEnd: nullableString(row.businessDateEnd), latestObservationAt: nullableString(row.latestObservationAt), latestSnapshotAt: nullableString(row.latestSnapshotAt), latestImportConfirmedAt: nullableString(row.latestImportConfirmedAt), importConfirmationStatus: stringValue(row.importConfirmationStatus), availabilityStatus: stringValue(row.availabilityStatus), continuityStatus: stringValue(row.continuityStatus),
    missingReasons: Object.fromEntries(Object.entries(missingReasons).map(([key, reason]) => [key, stringValue(reason)]).filter(([, reason]) => Boolean(reason)))
  };
}
function normalizeResponse<T>(response: ApiResponse<unknown>, mapper: (data: unknown) => T): ApiResponse<T> { return { ...response, data: mapper(response.data) }; }
function nullableString(value: unknown) { const text = stringValue(value); return text || null; }
const numericOrNull = (value: unknown) => value == null || value === '' ? null : (typeof value === 'number' ? Number.isFinite(value) ? value : null : Number.isFinite(Number(value)) ? Number(value) : null);
const recordValues = (value: unknown): Record<string, unknown> => object(value);
function normalizeFactMetric(value: unknown): ContentFactMetricDefinition { const row = object(value); return { key: stringValue(row.key), label: stringValue(row.label ?? row.key), unit: stringValue(row.unit) || 'count', aggregation: stringValue(row.aggregation) || 'sum', sensitive: row.sensitive === true }; }
function normalizeFactDimension(value: unknown): ContentFactDimensionDefinition {
  const row = object(value);
  const key = typeof value === 'string' ? value : stringValue(row.key);
  return { key, label: stringValue(row.label) || key };
}
function normalizeFactReport(value: unknown): ContentFactReportType { const row = object(value); return { reportType: stringValue(row.reportType), label: stringValue(row.label ?? row.reportType), originPlatform: stringValue(row.originPlatform), grain: stringValue(row.grain), entityKind: stringValue(row.entityKind), dimensions: array(row.dimensions).map(normalizeFactDimension).filter((dimension) => Boolean(dimension.key)), metrics: array(row.metrics).map(normalizeFactMetric), factCount: numberValue(row.factCount ?? row.currentFactCount), latestConfirmedAt: nullableString(row.latestConfirmedAt) }; }
function normalizeFactClassification(value: unknown): ContentFactRow['classification'] {
  if (!value || typeof value !== 'object') return null;
  const row = object(value);
  return { productId: nullableString(row.productId), productName: nullableString(row.productName) };
}
function normalizeFactRow(value: unknown): ContentFactRow { const row = object(value); const period = object(row.period); return { id: stringValue(row.id), source: stringValue(row.source), reportType: stringValue(row.reportType), grain: stringValue(row.grain), date: nullableString(row.date), period: { start: nullableString(period.start ?? row.periodStart), end: nullableString(period.end ?? row.periodEnd) }, entity: recordValues(row.entity), classification: normalizeFactClassification(row.classification), dimensions: recordValues(row.dimensions), metrics: Object.fromEntries(Object.entries(recordValues(row.metrics)).map(([key, item]) => [key, numericOrNull(item)])), attributes: recordValues(row.attributes), mappingVersion: stringValue(row.mappingVersion) }; }
function normalizeEntityField(value: unknown, fallbackKey: string): ContentEntityField {
  const row = object(value);
  return { key: stringValue(row.key) || fallbackKey, label: stringValue(row.label) || fallbackKey, value: row.value ?? null, kind: stringValue(row.kind) || 'value', unit: nullableString(row.unit), sensitive: row.sensitive === true, reportType: nullableString(row.reportType), sourceHeader: nullableString(row.sourceHeader), observedAt: nullableString(row.observedAt), originPlatform: nullableString(row.originPlatform), sourceSystem: nullableString(row.sourceSystem) };
}
function normalizeEntityRow(value: unknown): ContentEntityRow {
  const row = object(value); const fields = recordValues(row.fields);
  const sourceReportTypes = array(row.sourceReportTypes).map((item) => typeof item === 'string' ? item : stringValue(object(item).label ?? object(item).reportType)).filter(Boolean);
  const sourceOrigins = array(row.sourceOrigins ?? row.originPlatforms).map(stringValue).filter(Boolean);
  return { id: stringValue(row.id), platform: stringValue(row.platform), contentId: stringValue(row.contentId ?? row.videoId ?? row.workId), title: nullableString(row.title), publishedAt: nullableString(row.publishedAt), latestObservedAt: nullableString(row.latestObservedAt), sourceReportTypes, sourceOrigins, ingestionMethod: nullableString(row.ingestionMethod ?? row.uploadMethod ?? row.sourceMethod), observationCount: numberValue(row.observationCount), fields: Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, normalizeEntityField(field, key)])) };
}
function nextDateString(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
function normalizeImportOrigin(value: unknown): ContentImportCoverageOrigin {
  const row = object(value);
  return {
    originPlatform: stringValue(row.originPlatform),
    originPlatformLabel: stringValue(row.originPlatformLabel ?? row.originPlatform),
    coverageStart: nullableString(row.coverageStart),
    coverageEnd: nullableString(row.coverageEnd),
    lastDataDate: nullableString(row.lastDataDate),
    confirmedBatches: numberValue(row.confirmedBatches),
    confirmedRows: numberValue(row.confirmedRows)
  };
}
function normalizeImportSummary(value: unknown): ContentImportSummary {
  const row = object(value);
  const origins = row.byOrigin;
  const byOrigin = Array.isArray(origins)
    ? origins.map(normalizeImportOrigin)
    : Object.entries(object(origins)).map(([originPlatform, origin]) => normalizeImportOrigin({ originPlatform, ...object(origin) }));
  return {
    coverageStart: nullableString(row.coverageStart),
    coverageEnd: nullableString(row.coverageEnd),
    lastDataDate: nullableString(row.lastDataDate),
    nextSuggestedDate: nullableString(row.nextSuggestedDate),
    confirmedBatches: numberValue(row.confirmedBatches),
    confirmedRows: numberValue(row.confirmedRows),
    lastConfirmedAt: nullableString(row.lastConfirmedAt),
    byOrigin,
    breakdown: array(row.breakdown).map((value): ContentImportCoverageBreakdown => {
      const breakdown = object(value);
      const coverageEnd = nullableString(breakdown.coverageEnd);
      const lastDataDate = nullableString(breakdown.lastDataDate) ?? coverageEnd;
      return {
        originPlatform: stringValue(breakdown.originPlatform),
        originPlatformLabel: stringValue(breakdown.originPlatformLabel ?? breakdown.originPlatform),
        reportType: stringValue(breakdown.reportType),
        reportTypeLabel: stringValue(breakdown.reportTypeLabel ?? breakdown.reportType),
        reportLevel: nullableString(breakdown.reportLevel),
        reportLevelLabel: nullableString(breakdown.reportLevelLabel ?? breakdown.reportLevel),
        coverageStart: nullableString(breakdown.coverageStart), coverageEnd, lastDataDate,
        nextSuggestedDate: nullableString(breakdown.nextSuggestedDate) ?? (lastDataDate ? nextDateString(lastDataDate) : null),
        confirmedBatches: numberValue(breakdown.confirmedBatches ?? breakdown.batches),
        confirmedRows: numberValue(breakdown.confirmedRows ?? breakdown.rows),
        lastConfirmedAt: nullableString(breakdown.lastConfirmedAt)
      };
    })
  };
}
function normalizeImportBatch(value: unknown): ContentImportBatch {
  const row = object(value);
  const validation = object(row.validation);
  return {
    id: stringValue(row.id), sourceFilename: stringValue(row.sourceFilename), status: stringValue(row.status), storageStage: nullableString(row.storageStage),
    originPlatform: stringValue(row.originPlatform), originPlatformLabel: stringValue(row.originPlatformLabel ?? row.originPlatform),
    reportType: stringValue(row.reportType), reportTypeLabel: stringValue(row.reportTypeLabel ?? row.reportType),
    reportLevel: stringValue(row.reportLevel), reportLevelLabel: stringValue(row.reportLevelLabel ?? row.reportLevel),
    sheetName: nullableString(row.sheetName), headerRow: row.headerRow == null ? null : numberValue(row.headerRow),
    detectedDateStart: nullableString(row.detectedDateStart), detectedDateEnd: nullableString(row.detectedDateEnd),
    periodStart: nullableString(row.periodStart), periodEnd: nullableString(row.periodEnd),
    recordsRead: numberValue(row.recordsRead), recordsAccepted: numberValue(row.recordsAccepted), recordsRejected: numberValue(row.recordsRejected), projectedFacts: numberValue(row.projectedFacts), ignoredSummaryRows: numberValue(row.ignoredSummaryRows),
    canConfirm: row.canConfirm === true, requiresPeriodConfirmation: row.requiresPeriodConfirmation === true,
    validation: Object.keys(validation).length ? {
      status: stringValue(validation.status), recognition: nullableString(validation.recognition) as ContentImportValidation['recognition'],
      headerContract: Object.keys(object(validation.headerContract)).length ? { version: nullableString(object(validation.headerContract).version) ?? undefined, match: nullableString(object(validation.headerContract).match) as NonNullable<ContentImportValidation['headerContract']>['match'], fingerprint: nullableString(object(validation.headerContract).fingerprint) } : undefined,
      duplicateFile: validation.duplicateFile === true,
      requiredInputs: array(validation.requiredInputs).map((input) => ({ kind: stringValue(object(input).kind), fields: array(object(input).fields).map(stringValue).filter(Boolean) })),
      rejectedRows: Object.keys(object(validation.rejectedRows)).length ? {
        total: numberValue(object(validation.rejectedRows).total),
        summaryRowsExcluded: numberValue(object(validation.rejectedRows).summaryRowsExcluded),
        invalidOrIncompleteRows: numberValue(object(validation.rejectedRows).invalidOrIncompleteRows),
        issues: array(object(validation.rejectedRows).issues).map((issue) => ({
          code: stringValue(object(issue).code),
          count: numberValue(object(issue).count),
          sampleRowNumbers: array(object(issue).sampleRowNumbers).map(numberValue).filter((rowNo) => Number.isInteger(rowNo) && rowNo > 0)
        })).filter((issue) => Boolean(issue.code) && issue.count > 0)
      } : null
    } : null,
    warnings: array(row.warnings).map(stringValue).filter(Boolean), createdAt: nullableString(row.createdAt), confirmedAt: nullableString(row.confirmedAt)
  };
}
export async function getContentDashboard(params = '') { const response = await apiGet<unknown>(`/content/dashboard${params}`); return normalizeResponse(response, (value): ContentDashboard => { const row = object(value); const summary = object(row.summary); const freshness = object(row.freshness); const coverage = object(row.coverage); const coverageCode = stringValue(coverage.status) || 'not_available'; return { summary: { videoCount: optionalNumberValue(summary.videos ?? summary.videoCount), accountCount: optionalNumberValue(summary.accounts ?? summary.accountCount), views: optionalNumberValue(summary.playCount ?? summary.views), interactions: completeMetricTotal(summary.likeCount, summary.commentCount, summary.shareCount), paymentRoi: optionalNumberValue(summary.paymentRoi), adSpendCents: optionalNumberValue(summary.adSpendCents), paymentCents: optionalNumberValue(summary.attributedPaymentCents) }, trend: array(row.trend).map((item) => { const point = object(item); const spend = optionalNumberValue(point.adSpendCents); const payment = optionalNumberValue(point.attributedPaymentCents); return { date: stringValue(point.date), views: optionalNumberValue(point.playCount ?? point.views), paymentRoi: paymentRoi(spend, payment), adSpendCents: spend, paymentCents: payment }; }), groupRows: array(row.groupRows).map((item) => { const group = object(item); return { key: stringValue(group.key ?? group.value), label: stringValue(group.value ?? group.label ?? group.key), videoCount: optionalNumberValue(group.videos ?? group.videoCount), views: optionalNumberValue(group.playCount ?? group.views), interactions: completeMetricTotal(group.likeCount, group.commentCount, group.shareCount), paymentRoi: optionalNumberValue(group.paymentRoi), adSpendCents: optionalNumberValue(group.adSpendCents), paymentCents: optionalNumberValue(group.attributedPaymentCents) }; }), rankings: array(row.rankings).map(normalizeVideo), freshness: { ...derivedFreshness(stringValue(freshness.latestAt) || null), coverage: coverageText(freshness.sources), missingReason: null }, coverage: [{ label: '数据覆盖', value: stringValue(coverage.note) || coverageText(coverageCode) || '暂无覆盖说明', status: coverageStatusText(coverageCode) }], coverageCode, metricContext: normalizeMetricContext(row.metricContext) }; }); }
export async function getContentVideos(params = '') { const response = await apiGet<unknown>(`/content/videos${params}`); return normalizeResponse(response, (value): ContentVideoPage => ({ rows: array(value).map(normalizeVideo), total: numberValue(response.meta?.total), canViewMetrics: response.meta?.fieldAccess?.contentMetrics === true })); }
export async function getContentVideo(id: string) { const response = await apiGet<unknown>(`/content/videos/${encodeURIComponent(id)}`); return normalizeResponse(response, (value) => { const row = object(value); const video = normalizeVideo(row.video ?? row); return { ...video, promotionScenes: labels(row.scenes ?? video.promotionScenes), promotionSceneIds: ids(row.scenes ?? video.promotionSceneIds), labels: labels(row.labels ?? video.labels), labelIds: ids(row.labels ?? video.labelIds), trend: array(row.trend).map((item) => { const point = object(item); const spend = optionalNumberValue(point.adSpendCents); const payment = optionalNumberValue(point.attributedPaymentCents); return { date: stringValue(point.date), views: optionalNumberValue(point.playCount ?? point.views), paymentRoi: paymentRoi(spend, payment), adSpendCents: spend, paymentCents: payment }; }), identities: array(row.identities).map((item) => { const identity = object(item); return { source: stringValue(identity.sourceKey ?? identity.source), externalId: stringValue(identity.externalVideoId ?? identity.externalId ?? identity.id), status: stringValue(identity.status) }; }) }; }); }
export async function patchContentVideo(id: string, body: Record<string, unknown>) { await apiPatch<unknown>(`/content/videos/${encodeURIComponent(id)}`, body); return getContentVideo(id); }
export async function patchContentObjectClassification(body: { objectKind: 'material' | 'plan'; objectKey: string; productId: string | null }) {
  const response = await apiPatch<unknown>('/content/object-classifications', body);
  return normalizeResponse(response, (value) => {
    const row = object(value);
    return { objectKind: stringValue(row.objectKind), objectKey: stringValue(row.objectKey), productId: nullableString(row.productId), productName: nullableString(row.productName) };
  });
}
export interface ContentWorkbenchProduct { productId: string; productCode: string; productName: string; }
export interface ContentWorkbenchVideoRow extends Record<string, unknown> {
  id: string;
  title: string;
  ownershipType: string;
  publishedAt: string | null;
  shopProductId?: string | null;
  shopProductName?: string | null;
  suggestedProductId?: string | null;
  suggestedProductName?: string | null;
}
export interface ContentWorkbenchObjectRow extends Record<string, unknown> {
  objectKind: 'material' | 'plan' | string;
  objectKey: string;
  entityName: string | null;
  lastObservedOn: string | null;
  originPlatform: string | null;
  factCount: number;
}
export interface ContentWorkbenchShopProductRow extends Record<string, unknown> {
  shopProductId: string;
  shopProductName: string | null;
  lastObservedOn: string | null;
  factCount: number;
  unlinkedVideoCount: number;
  productId: string | null;
  productName: string | null;
  status: 'unmapped' | 'confirmed' | string;
}
export interface ContentWorkbenchPane<T> { total: number; rows: T[]; }
export interface ContentProductWorkbench {
  product: ContentWorkbenchProduct | null;
  products: ContentWorkbenchProduct[];
  panes: {
    videos: ContentWorkbenchPane<ContentWorkbenchVideoRow>;
    materials: ContentWorkbenchPane<ContentWorkbenchObjectRow>;
    plans: ContentWorkbenchPane<ContentWorkbenchObjectRow>;
  };
  queue: {
    videos: ContentWorkbenchPane<ContentWorkbenchVideoRow>;
    materials: ContentWorkbenchPane<ContentWorkbenchObjectRow>;
    plans: ContentWorkbenchPane<ContentWorkbenchObjectRow>;
  };
  shopProducts: ContentWorkbenchPane<ContentWorkbenchShopProductRow>;
}
function normalizeWorkbenchProduct(value: unknown): ContentWorkbenchProduct {
  const row = object(value);
  return { productId: stringValue(row.productId), productCode: stringValue(row.productCode), productName: stringValue(row.productName) };
}
function normalizeWorkbenchVideo(value: unknown): ContentWorkbenchVideoRow {
  const row = object(value);
  return {
    id: stringValue(row.id), title: stringValue(row.title), ownershipType: stringValue(row.ownershipType), publishedAt: nullableString(row.publishedAt),
    shopProductId: nullableString(row.shopProductId), shopProductName: nullableString(row.shopProductName),
    suggestedProductId: nullableString(row.suggestedProductId), suggestedProductName: nullableString(row.suggestedProductName)
  };
}
function normalizeWorkbenchObject(value: unknown): ContentWorkbenchObjectRow {
  const row = object(value);
  return {
    objectKind: stringValue(row.objectKind), objectKey: stringValue(row.objectKey), entityName: nullableString(row.entityName),
    lastObservedOn: nullableString(row.lastObservedOn), originPlatform: nullableString(row.originPlatform), factCount: numberValue(row.factCount)
  };
}
function normalizeWorkbenchShopProduct(value: unknown): ContentWorkbenchShopProductRow {
  const row = object(value);
  const status = stringValue(row.status);
  return {
    shopProductId: stringValue(row.shopProductId), shopProductName: nullableString(row.shopProductName), lastObservedOn: nullableString(row.lastObservedOn),
    factCount: numberValue(row.factCount), unlinkedVideoCount: numberValue(row.unlinkedVideoCount),
    productId: nullableString(row.productId), productName: nullableString(row.productName),
    status: status === 'confirmed' ? 'confirmed' : 'unmapped'
  };
}
function normalizeWorkbenchPane<T>(value: unknown, mapRow: (item: unknown) => T): ContentWorkbenchPane<T> {
  const row = object(value);
  return { total: numberValue(row.total), rows: array(row.rows).map(mapRow) };
}
export async function getContentProductWorkbench(productId?: string) {
  const query = productId ? `?productId=${encodeURIComponent(productId)}` : '';
  const response = await apiGet<unknown>(`/content/product-workbench${query}`);
  return normalizeResponse(response, (value): ContentProductWorkbench => {
    const row = object(value);
    const panes = object(row.panes);
    const queue = object(row.queue);
    return {
      product: row.product ? normalizeWorkbenchProduct(row.product) : null,
      products: array(row.products).map(normalizeWorkbenchProduct).filter((item) => Boolean(item.productId)),
      panes: {
        videos: normalizeWorkbenchPane(panes.videos, normalizeWorkbenchVideo),
        materials: normalizeWorkbenchPane(panes.materials, normalizeWorkbenchObject),
        plans: normalizeWorkbenchPane(panes.plans, normalizeWorkbenchObject)
      },
      queue: {
        videos: normalizeWorkbenchPane(queue.videos, normalizeWorkbenchVideo),
        materials: normalizeWorkbenchPane(queue.materials, normalizeWorkbenchObject),
        plans: normalizeWorkbenchPane(queue.plans, normalizeWorkbenchObject)
      },
      shopProducts: normalizeWorkbenchPane(row.shopProducts, normalizeWorkbenchShopProduct)
    };
  });
}
export async function patchContentShopProductMap(body: { shopProductId: string; productId: string | null }) {
  const response = await apiPatch<unknown>('/content/shop-product-maps', body);
  return normalizeResponse(response, (value) => {
    const row = object(value);
    const status = stringValue(row.status);
    return {
      shopProductId: stringValue(row.shopProductId),
      shopProductName: nullableString(row.shopProductName),
      productId: nullableString(row.productId),
      productName: nullableString(row.productName),
      status: status === 'confirmed' ? 'confirmed' as const : 'unmapped' as const
    };
  });
}
export async function getContentFilterOptions() { const response = await apiGet<unknown>('/content/filter-options'); return normalizeResponse(response, (value): ContentFilterOptions => { const row = object(value); return { accounts: array(row.accounts).map(option), accountGroups: array(row.groups ?? row.accountGroups).map(option), creators: array(row.creators).map(option), products: array(row.products).map(option), scenes: array(row.scenes).map(option), labels: array(row.labels).map(option), sourceKinds: array(row.sourceKinds).map(option), owners: array(row.owners).map(option) }; }); }
export async function getContentAccounts() { const response = await apiGet<unknown>('/content/accounts'); return normalizeResponse(response, (value): ContentAccountDirectory => { const directory = object(value); return { accounts: array(directory.rows).map((item): ContentDirectoryRow => { const row = object(item); return { id: stringValue(row.id), sourceId: stringValue(row.id), entityKind: 'account', name: stringValue(row.accountName), handle: stringValue(row.accountHandle) || null, type: stringValue(row.platform) || 'douyin', groups: labels(row.groups), videoCount: numberValue(row.videoCount), freshnessAt: stringValue(row.freshnessAt) || null, status: stringValue(row.status) }; }), creators: array(directory.creators).map((item): ContentDirectoryRow => { const row = object(item); const sourceId = stringValue(row.id); return { id: `creator:${sourceId}`, sourceId, entityKind: 'creator', name: stringValue(row.creatorName), handle: stringValue(row.creatorHandle) || null, type: stringValue(row.creatorType), groups: [], videoCount: numberValue(row.videoCount), freshnessAt: stringValue(row.freshnessAt) || null, status: stringValue(row.status) }; }) }; }); }
export async function getContentAccountGroups() { const response = await apiGet<unknown>('/content/account-groups'); return normalizeResponse(response, (value) => array(object(value).rows ?? value).map((item) => { const row = object(item); return { id: stringValue(row.id), name: stringValue(row.name), accountIds: array(row.accountIds).map(stringValue) } as ContentAccountGroup; })); }
export function createContentAccountGroup(body: { name: string; accountIds: string[] }) { return apiPost<ContentAccountGroup>('/content/account-groups', body); }
export function patchContentAccountGroup(id: string, body: { name?: string; accountIds?: string[] }) { return apiPatch<ContentAccountGroup>(`/content/account-groups/${encodeURIComponent(id)}`, body); }
export async function getContentImportSummary() {
  const response = await apiGet<unknown>('/content/imports/summary');
  return normalizeResponse(response, normalizeImportSummary);
}
export async function getContentImportBatches() {
  const response = await apiGet<unknown>('/content/imports?limit=50');
  return normalizeResponse(response, (value) => array(object(value).rows ?? value).map(normalizeImportBatch));
}
export async function checkContentImportFile(file: File) {
  const query = new URLSearchParams({ sourceFilename: file.name });
  const response = await apiPostBinary<unknown>(`/content/imports/check-file?${query.toString()}`, file, file.type || 'application/octet-stream');
  return normalizeResponse(response, normalizeImportBatch);
}
export async function confirmContentImport(id: string, body: { periodStart?: string; periodEnd?: string; rejectedRowsAction?: 'import_accepted_rows'; replaceOverlappingPeriods?: boolean }) {
  const response = await apiPost<unknown>(`/content/imports/${encodeURIComponent(id)}/confirm`, body);
  return normalizeResponse(response, normalizeImportBatch);
}
export async function getContentFactCatalog() {
  const response = await apiGet<unknown>('/content/analysis/catalog');
  return normalizeResponse(response, (value): ContentFactCatalog => { const row = object(value); return { mappingVersion: stringValue(row.mappingVersion), reportTypes: array(row.reportTypes).map(normalizeFactReport) }; });
}
export async function getContentFacts(params: { reportType: string; dateFrom?: string; dateTo?: string; entity?: string; productId?: string; productStatus?: 'linked' | 'unlinked' | 'all'; page?: number; pageSize?: number }) {
  const query = new URLSearchParams({ reportType: params.reportType, page: String(params.page ?? 1), pageSize: String(params.pageSize ?? 50) });
  if (params.dateFrom) query.set('dateFrom', params.dateFrom); if (params.dateTo) query.set('dateTo', params.dateTo); if (params.entity) query.set('entity', params.entity);
  if (params.productId) query.set('productId', params.productId); if (params.productStatus && params.productStatus !== 'all') query.set('productStatus', params.productStatus);
  const response = await apiGet<unknown>(`/content/analysis/facts?${query}`);
  return normalizeResponse(response, (value): ContentFactPage => { const row = object(value); return { rows: array(row.rows ?? value).map(normalizeFactRow), page: numberValue(row.page) || (params.page ?? 1), pageSize: numberValue(row.pageSize) || (params.pageSize ?? 50), total: numberValue(row.total ?? response.meta?.total), canViewSensitiveMetrics: row.canViewSensitiveMetrics === true || object(response.meta).canViewSensitiveMetrics === true }; });
}
export async function getContentFactSummary(params: { reportType: string; metricKey: string; groupBy: 'date' | 'entity'; dateFrom?: string; dateTo?: string; entity?: string; productId?: string; productStatus?: 'linked' | 'unlinked' | 'all'; page?: number; pageSize?: number }) {
  const query = new URLSearchParams({ reportType: params.reportType, metricKey: params.metricKey, groupBy: params.groupBy });
  if (params.dateFrom) query.set('dateFrom', params.dateFrom); if (params.dateTo) query.set('dateTo', params.dateTo); if (params.entity) query.set('entity', params.entity); if (params.page) query.set('page', String(params.page)); if (params.pageSize) query.set('pageSize', String(params.pageSize));
  if (params.productId) query.set('productId', params.productId); if (params.productStatus && params.productStatus !== 'all') query.set('productStatus', params.productStatus);
  const response = await apiGet<unknown>(`/content/analysis/summary?${query}`);
  return normalizeResponse(response, (value): ContentFactSummary => { const row = object(value); const totals = object(row.totals); const pagination = object(row.seriesPagination); const page = numberValue(pagination.page); const pageSize = numberValue(pagination.pageSize); return { selection: recordValues(row.selection), metric: row.metric ? normalizeFactMetric(row.metric) : null, coverage: recordValues(row.coverage), totals: { value: numericOrNull(totals.value ?? totals.total), entityCount: numericOrNull(totals.entityCount) }, series: array(row.series).map((item) => { const series = object(item); return { key: stringValue(series.key ?? series.date ?? series.entityKey), label: stringValue(series.label ?? series.date ?? series.entityName ?? series.key), value: numericOrNull(series.value) }; }), seriesPagination: page > 0 && pageSize > 0 ? { page, pageSize, total: numberValue(pagination.total), totalPages: numberValue(pagination.totalPages), hasMore: pagination.hasMore === true } : null, warnings: array(row.warnings).map(stringValue).filter(Boolean), canViewSensitiveMetrics: row.canViewSensitiveMetrics === true || object(response.meta).canViewSensitiveMetrics === true }; });
}
export async function getContentEntities(params: { page?: number; pageSize?: number; q?: string; contentId?: string } = {}) {
  const query = new URLSearchParams({ page: String(params.page ?? 1), pageSize: String(params.pageSize ?? 50) });
  if (params.q?.trim()) query.set('q', params.q.trim());
  if (params.contentId?.trim()) query.set('contentId', params.contentId.trim());
  const response = await apiGet<unknown>(`/content/entities?${query}`);
  return normalizeResponse(response, (value): ContentEntityPage => {
    const row = object(value);
    return {
      rows: array(row.rows ?? value).map(normalizeEntityRow), total: numberValue(row.total ?? response.meta?.total), page: numberValue(row.page ?? response.meta?.page) || (params.page ?? 1), pageSize: numberValue(row.pageSize ?? response.meta?.pageSize) || (params.pageSize ?? 50),
      fieldDefinitions: array(row.fieldDefinitions).map((field) => { const item = object(field); return { key: stringValue(item.key), label: stringValue(item.label ?? item.key), kind: stringValue(item.kind) || undefined, unit: nullableString(item.unit), sensitive: item.sensitive === true }; }).filter((field) => Boolean(field.key)),
      unmatchedFactCount: numberValue(row.unmatchedFactCount), canViewSensitiveMetrics: row.canViewSensitiveMetrics === true || object(response.meta).canViewSensitiveMetrics === true
    };
  });
}
export async function getContentSavedViews() { const response = await apiGet<unknown>('/content/saved-views'); return normalizeResponse(response, (value) => array(object(value).rows).map((item): ContentSavedView => { const row = object(item); return { id: stringValue(row.id), name: stringValue(row.name), config: jsonObject(row.config) as ContentSavedView['config'] }; })); }
export async function createContentSavedView(body: { name: string; viewKind: 'videos' | 'dashboard'; config: Record<string, unknown>; isShared?: boolean }) { const response = await apiPost<unknown>('/content/saved-views', body); return normalizeResponse(response, (value): ContentSavedView => { const row = object(value); const returnedConfig = object(row.config); return { id: stringValue(row.id), name: stringValue(row.name) || body.name, config: (Object.keys(returnedConfig).length ? returnedConfig : body.config) as ContentSavedView['config'] }; }); }
export async function createContentLabel(name: string) { const response = await apiPost<unknown>('/content/labels', { name }); return normalizeResponse(response, option); }
