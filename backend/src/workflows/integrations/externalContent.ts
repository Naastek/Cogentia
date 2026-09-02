import type { StagingDatabase } from '../../db/connection.js';
import {
  CONTENT_ANALYSIS_MAPPING_VERSION,
  contentAnalysisOriginPlatformForReportType,
  contentAnalysisMetricCatalog,
  contentAnalysisReportLabelForType,
  contentAnalysisReportProfiles,
  getContentAnalysisSummary,
  listContentCanonicalEntities,
  listContentAnalysisFacts,
  sourceSystemForReportType
} from '../contentAnalysis.js';
import {
  parseExternalPagination,
  type ExternalPagination
} from './externalReadContract.js';

export class ExternalContentError extends Error {
  constructor(
    readonly code: string,
    readonly publicMessage: string
  ) {
    super(code);
  }
}

const externalContentMaximumPage = 10_000;

function pagination(total: number, page: number, pageSize: number, returned: number): ExternalPagination {
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  return {
    total,
    page,
    pageSize,
    totalPages,
    returned,
    hasMore: page < totalPages,
    nextPage: page < totalPages ? page + 1 : null
  };
}

/**
 * External routes must not inherit the internal convenience behaviour that
 * clamps a page number. A caller either receives the exact requested page or
 * a 422, so it cannot mistake a truncated read for a complete collection.
 */
function strictContentPagination(input: Record<string, unknown>) {
  const parsed = parseExternalPagination(input);
  if (parsed.page > externalContentMaximumPage) {
    throw new ExternalContentError(
      'EXTERNAL_PAGE_TOO_LARGE',
      `page 不能超过 ${externalContentMaximumPage}。`
    );
  }
  return parsed;
}

/**
 * Do this at the HTTP-facing workflow seam rather than relying on downstream
 * readers to happen to inspect every key. In particular, analytics has no
 * pagination reader and must never ignore a misspelled selector then aggregate
 * the full report. Query values originate from Express and must be singular
 * strings; repeated query keys are represented as arrays.
 */
function assertKnownExternalContentQuery(
  input: Record<string, unknown>,
  allowed: readonly string[]
) {
  for (const [key, value] of Object.entries(input)) {
    if (!allowed.includes(key)) {
      throw new ExternalContentError('CONTENT_ANALYSIS_QUERY_UNKNOWN', `不支持查询参数 ${key}。`);
    }
    if (value != null && typeof value !== 'string') {
      throw new ExternalContentError('CONTENT_ANALYSIS_QUERY_INVALID', `${key} 只能提供一个字符串值。`);
    }
  }
}

/**
 * The analysis workflow owns the SQL LIMIT/OFFSET for non-additive
 * observations.  This external seam only completes its metadata into the
 * public pagination shape; slicing here would page an already-paged result.
 */
function externalAnalyticsPagination(
  series: unknown[],
  internal: { total: number | null; page: number; pageSize: number } | null
) {
  return internal
    ? pagination(internal.total ?? 0, internal.page, internal.pageSize, series.length)
    : null;
}

export type ContentSourceAvailability = {
  status: 'available' | 'not_available';
  confirmedImportAvailable: boolean;
  confirmedBatchCount: number;
  currentFactCount: number;
  latestConfirmedAt: string | null;
  note: string;
};

export type ContentReportTypeAvailability = {
  reportType: string;
  label: string;
  originPlatform: string;
  sourceSystem: string;
  reportLevel: string;
  entityKind: string;
  grain: 'daily' | 'period_snapshot' | 'work_snapshot';
  metricKeys: string[];
  status: 'available' | 'not_available';
  confirmedBatchCount: number;
  currentFactCount: number;
  latestConfirmedAt: string | null;
};

type ContentSourceEvidence = {
  sourceAvailability: ContentSourceAvailability;
  reportTypes: ContentReportTypeAvailability[];
};

async function contentSourceEvidence(database: StagingDatabase): Promise<ContentSourceEvidence> {
  const evidence = await database.query<{ report_type: string; confirmed_batches: string; current_facts: string; latest_confirmed_at: string | null }>(`
    SELECT
      f.report_type,
      COUNT(DISTINCT b.id)::text AS confirmed_batches,
      COUNT(f.id)::text AS current_facts,
      MAX(b.confirmed_at) AS latest_confirmed_at
    FROM content_analysis_facts f
    JOIN content_import_batches b ON b.id=f.batch_id AND b.status='confirmed'
    WHERE f.is_current=true
    GROUP BY f.report_type
  `);
  const byReportType = new Map(evidence.rows.map((row) => [row.report_type, row]));
  const reportTypes = contentAnalysisReportProfiles.map((profile): ContentReportTypeAvailability => {
    const row = byReportType.get(profile.reportType);
    const confirmedBatchCount = Number(row?.confirmed_batches ?? 0);
    const currentFactCount = Number(row?.current_facts ?? 0);
    return {
      reportType: profile.reportType,
      label: contentAnalysisReportLabelForType(profile.reportType),
      originPlatform: contentAnalysisOriginPlatformForReportType(profile.reportType),
      sourceSystem: sourceSystemForReportType(profile.reportType),
      reportLevel: profile.reportLevel,
      entityKind: profile.entityKind,
      grain: profile.grain,
      metricKeys: [...profile.metricKeys],
      status: confirmedBatchCount > 0 && currentFactCount > 0 ? 'available' : 'not_available',
      confirmedBatchCount,
      currentFactCount,
      latestConfirmedAt: row?.latest_confirmed_at ?? null
    };
  });
  const confirmedBatches = reportTypes.reduce((sum, row) => sum + row.confirmedBatchCount, 0);
  const currentFacts = reportTypes.reduce((sum, row) => sum + row.currentFactCount, 0);
  const latestConfirmedAt = reportTypes.reduce<string | null>((latest, row) => {
    if (!row.latestConfirmedAt) return latest;
    return !latest || row.latestConfirmedAt > latest ? row.latestConfirmedAt : latest;
  }, null);
  const confirmedImportAvailable = confirmedBatches > 0 && currentFacts > 0;
  const status = confirmedImportAvailable ? 'available' : 'not_available';
  return {
    reportTypes,
    sourceAvailability: {
      status,
      confirmedImportAvailable,
      confirmedBatchCount: confirmedBatches,
      currentFactCount: currentFacts,
      latestConfirmedAt,
      note: confirmedImportAvailable
        ? '仅提供受支持报表类型中，由已确认手工报表导入投影出的当前内容事实；不表达任何平台连接或授权状态。'
        : '受支持报表类型中，尚无同时具备已确认导入记录和当前分析事实的手工报表数据；空结果不代表业务指标为零。'
    }
  };
}

export async function contentSourceAvailability(database: StagingDatabase): Promise<ContentSourceAvailability> {
  return (await contentSourceEvidence(database)).sourceAvailability;
}

function metricAccess(canViewSensitiveMetrics: boolean) {
  // This is a capability declaration, not a reflection of only the current
  // response rows.  A key holding content.read can discover every canonical
  // fact metric that would be null without content.metrics.read, including
  // future reports whose rows are not present in this particular page.
  const sensitiveFields = Array.from(new Set([
    'adSpendCents',
    'attributedPaymentCents',
    'ordersCount',
    'paymentRoi',
    ...contentAnalysisMetricCatalog.filter((metric) => metric.sensitive).map((metric) => metric.key)
  ])).sort();
  return {
    sensitiveMetrics: canViewSensitiveMetrics ? 'available' : 'masked',
    requiredScope: 'content.metrics.read',
    maskedFields: canViewSensitiveMetrics ? [] : sensitiveFields
  };
}

export async function getExternalContentSources(database: StagingDatabase) {
  const evidence = await contentSourceEvidence(database);
  const availability = evidence.sourceAvailability;
  return {
    rows: [{
      key: 'manual_xlsx',
      label: '已确认手工 Excel 报表导入',
      capability: '已确认批次投影出的内容分析事实',
      status: availability.status,
      transport: 'manual_xlsx',
      confirmedBatchCount: availability.confirmedBatchCount,
      currentFactCount: availability.currentFactCount,
      latestConfirmedAt: availability.latestConfirmedAt,
      summary: availability.note
    }],
    reportTypes: evidence.reportTypes,
    sourceAvailability: availability
  };
}

export async function getExternalContentFacts(
  database: StagingDatabase,
  input: Record<string, unknown>,
  canViewSensitiveMetrics: boolean
) {
  assertKnownExternalContentQuery(input, ['reportType', 'entity', 'contentId', 'dateFrom', 'dateTo', 'page', 'pageSize', 'dataRevision']);
  if ((typeof input.reportType !== 'string' || !input.reportType.trim()) && (typeof input.contentId !== 'string' || !input.contentId.trim())) {
    throw new ExternalContentError('EXTERNAL_CONTENT_FACTS_SELECTOR_REQUIRED', 'content-facts 必须指定 reportType 或 canonical contentId。');
  }
  const page = strictContentPagination(input);
  // Validate the complete selector contract before checking source availability.
  // A malformed report type or calendar date must remain 422 in both empty and
  // populated databases; availability must not change query semantics.
  const facts = await listContentAnalysisFacts(database, { ...input, ...page }, canViewSensitiveMetrics);
  const availability = await contentSourceAvailability(database);
  if (!availability.confirmedImportAvailable) {
    return {
      rows: [], pagination: pagination(0, page.page, page.pageSize, 0),
      sourceAvailability: availability, metricAccess: metricAccess(canViewSensitiveMetrics)
    };
  }
  return { rows: facts.rows, pagination: pagination(facts.total, facts.page, facts.pageSize, facts.rows.length), sourceAvailability: availability, metricAccess: metricAccess(canViewSensitiveMetrics) };
}

export async function getExternalContentEntities(
  database: StagingDatabase,
  input: Record<string, unknown>,
  canViewSensitiveMetrics: boolean
) {
  // Parse complete selectors before source availability, so malformed or
  // repeated inputs never turn into an ambiguous empty 200 response.
  assertKnownExternalContentQuery(input, ['q', 'contentId', 'page', 'pageSize', 'dataRevision']);
  const requestedPage = strictContentPagination(input);
  const entities = await listContentCanonicalEntities(database, input, canViewSensitiveMetrics);
  const availability = await contentSourceAvailability(database);
  if (!availability.confirmedImportAvailable) {
    return {
      rows: [], fieldDefinitions: [], unmatchedFactCount: 0,
      pagination: pagination(0, requestedPage.page, requestedPage.pageSize, 0),
      canViewSensitiveMetrics, sourceAvailability: availability,
      metricAccess: metricAccess(canViewSensitiveMetrics)
    };
  }
  const { page, pageSize, total, ...entityData } = entities;
  return {
    ...entityData,
    pagination: pagination(total, page, pageSize, entities.rows.length),
    sourceAvailability: availability,
    metricAccess: metricAccess(canViewSensitiveMetrics)
  };
}

export async function getExternalContentAnalytics(
  database: StagingDatabase,
  input: Record<string, unknown>,
  canViewSensitiveMetrics: boolean
) {
  // Validate required report/metric/grouping even before a manual source has
  // been confirmed; an unavailable source must not turn malformed input into a
  // misleading successful response.
  assertKnownExternalContentQuery(input, ['reportType', 'metricKey', 'dateFrom', 'dateTo', 'groupBy', 'page', 'pageSize', 'dataRevision']);
  const requestedPage = strictContentPagination(input);
  const validated = await getContentAnalysisSummary(database, input, canViewSensitiveMetrics);
  const availability = await contentSourceAvailability(database);
  if (!availability.confirmedImportAvailable) {
    return {
      selection: { reportType: typeof input.reportType === 'string' ? input.reportType : null, metricKey: typeof input.metricKey === 'string' ? input.metricKey : null, groupBy: typeof input.groupBy === 'string' ? input.groupBy : 'date', mappingVersion: CONTENT_ANALYSIS_MAPPING_VERSION, dateFrom: null, dateTo: null },
      metric: null, coverage: { status: 'not_available', factRows: 0, latestConfirmedAt: null }, totals: { value: null, entityCount: 0 }, series: [],
      seriesPagination: pagination(0, requestedPage.page, requestedPage.pageSize, 0),
      warnings: ['尚无已确认的手工内容事实；空结果不代表业务指标为零。'], canViewSensitiveMetrics, sourceAvailability: availability, metricAccess: metricAccess(canViewSensitiveMetrics)
    };
  }
  return {
    ...validated,
    seriesPagination: externalAnalyticsPagination(validated.series, validated.seriesPagination),
    sourceAvailability: availability,
    metricAccess: metricAccess(canViewSensitiveMetrics)
  };
}
