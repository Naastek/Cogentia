import type { StagingDatabase } from '../../db/connection.js';
import {
  getContentDashboard,
  listContentSources,
  listContentVideos
} from '../contentManagement.js';
import {
  parseExternalPagination,
  parseExternalSearch,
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

const ownershipTypes = ['self_operated', 'selected_alliance', 'douyin_miniprogram'] as const;
const identityStatuses = ['unmatched', 'pending', 'confirmed'] as const;
const reviewStatuses = ['pending', 'reviewed', 'approved'] as const;
const promotionStatuses = ['pending_mapping', 'none', 'confirmed', 'promoting', 'promoted', 'paused', 'organic'] as const;
const contentGroupFields = [
  'account',
  'accountGroup',
  'creator',
  'ownershipType',
  'product',
  'promotionScene',
  'label',
  'reviewStatus',
  'promotionStatus',
  'owner',
  'source',
  'identityStatus',
  'publishedDay',
  'publishedMonth'
] as const;
const contentSortFields = ['publishedAt', 'views'] as const;
const sortDirections = ['asc', 'desc'] as const;

type ContentSource = Awaited<ReturnType<typeof listContentSources>>[number];

function singleText(value: unknown, field: string, maximumLength = 160) {
  if (value === undefined || value === null || value === '') return '';
  if (Array.isArray(value) || typeof value !== 'string') {
    throw new ExternalContentError('EXTERNAL_CONTENT_FILTER_INVALID', `${field} 必须是单个文本值。`);
  }
  const candidate = value.trim();
  if (candidate.length > maximumLength) {
    throw new ExternalContentError('EXTERNAL_CONTENT_FILTER_TOO_LONG', `${field} 不能超过 ${maximumLength} 个字符。`);
  }
  return candidate;
}

function dateValue(value: unknown, field: string) {
  const candidate = singleText(value, field, 10);
  if (!candidate) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
    throw new ExternalContentError('EXTERNAL_CONTENT_DATE_INVALID', `${field} 必须是有效的 YYYY-MM-DD 日期。`);
  }
  const parsed = new Date(`${candidate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== candidate) {
    throw new ExternalContentError('EXTERNAL_CONTENT_DATE_INVALID', `${field} 必须是有效的 YYYY-MM-DD 日期。`);
  }
  return candidate;
}

function enumValue<const Value extends string>(
  value: unknown,
  field: string,
  allowed: readonly Value[],
  fallback = ''
) {
  const candidate = singleText(value, field, 80) || fallback;
  if (!candidate) return '';
  if (!allowed.includes(candidate as Value)) {
    throw new ExternalContentError('EXTERNAL_CONTENT_FILTER_INVALID', `${field} 不受支持。`);
  }
  return candidate as Value;
}

function normalizedContentQuery(input: Record<string, unknown>, includePagination: boolean) {
  const query: Record<string, unknown> = {};
  const search = parseExternalSearch(input.q);
  const publishedFrom = dateValue(input.publishedFrom, 'publishedFrom');
  const publishedTo = dateValue(input.publishedTo, 'publishedTo');
  if (publishedFrom && publishedTo && publishedFrom > publishedTo) {
    throw new ExternalContentError('EXTERNAL_CONTENT_DATE_RANGE_INVALID', 'publishedFrom 不能晚于 publishedTo。');
  }
  if (search) query.search = search;
  if (publishedFrom) query.publishedFrom = publishedFrom;
  if (publishedTo) query.publishedTo = publishedTo;

  for (const field of ['accountId', 'creatorId', 'productId', 'source', 'ownerName'] as const) {
    const value = singleText(input[field], field);
    if (value) query[field] = value;
  }
  const ownershipType = enumValue(input.ownershipType, 'ownershipType', ownershipTypes);
  const identityStatus = enumValue(input.identityStatus, 'identityStatus', identityStatuses);
  const reviewStatus = enumValue(input.reviewStatus, 'reviewStatus', reviewStatuses);
  const promotionStatus = enumValue(input.promotionStatus, 'promotionStatus', promotionStatuses);
  if (ownershipType) query.ownershipType = ownershipType;
  if (identityStatus) query.identityStatus = identityStatus;
  if (reviewStatus) query.reviewStatus = reviewStatus;
  if (promotionStatus) query.promotionStatus = promotionStatus;

  if (includePagination) {
    const pagination = parseExternalPagination(input);
    const sortBy = enumValue(input.sortBy, 'sortBy', contentSortFields, 'publishedAt');
    const sortDirection = enumValue(input.sortDirection, 'sortDirection', sortDirections, 'desc');
    Object.assign(query, pagination, { sortBy, sortDirection });
  }
  return query;
}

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

function sourceAvailability(sources: ContentSource[]) {
  const externalSources = sources.filter((source) => source.key !== 'manual');
  const connectedExternalSources = externalSources.filter((source) => String(source.status) === 'connected');
  const manual = sources.find((source) => source.key === 'manual');
  const status = connectedExternalSources.length > 0
    ? 'connected'
    : manual?.status === 'available'
      ? 'manual_only'
      : 'not_configured';
  return {
    status,
    externalSourcesConfigured: connectedExternalSources.length > 0,
    connectedExternalSourceKeys: connectedExternalSources.map((source) => source.key),
    manualStatus: manual?.status ?? 'not_configured',
    note: status === 'connected'
      ? '仅将经过授权且由服务端确认的来源视为已连接。'
      : status === 'manual_only'
        ? '当前只有明确标记的手工数据可用；外部平台仍未配置。'
        : '内容读取契约已开放，但外部平台和手工导入均尚未配置。'
  };
}

function availableContentSourceKeys(availability: ReturnType<typeof sourceAvailability>) {
  if (availability.status === 'manual_only') return ['manual'];
  if (availability.status === 'connected') {
    return [
      ...availability.connectedExternalSourceKeys,
      ...(availability.manualStatus === 'available' ? ['manual'] : [])
    ];
  }
  return [];
}

/**
 * The external API may only read facts that are backed by a source the server
 * currently considers available. In particular, a manually imported video
 * with a pending/confirmed platform identity does not make that platform
 * readable: asking for the platform must fail closed rather than falling back
 * to the video's other source evidence.
 */
export function queryForAvailableContentSources(
  query: Record<string, unknown>,
  availability: ReturnType<typeof sourceAvailability>
) {
  const allowedSourceKeys = availableContentSourceKeys(availability);
  if (!allowedSourceKeys.length) return null;
  const requestedSource = typeof query.source === 'string' ? query.source : '';
  if (requestedSource && !allowedSourceKeys.includes(requestedSource)) return null;
  return { ...query, source: requestedSource || allowedSourceKeys.join(',') };
}

function rowsOnlyUseAvailableSources(rows: Array<Record<string, unknown>>, allowedSourceKeys: string[]) {
  return rows.every((row) => {
    const sourceKinds = Array.isArray(row.sourceKinds) ? row.sourceKinds : [];
    return sourceKinds.length > 0
      && sourceKinds.every((sourceKey) => typeof sourceKey === 'string' && allowedSourceKeys.includes(sourceKey));
  });
}

/**
 * `listContentVideos` aggregates a video's source evidence and its daily
 * metrics. Before returning those derived facts through the external API, make
 * sure every matched row is wholly backed by the currently available sources.
 * If we cannot prove that for the complete result set, return no facts rather
 * than accidentally relabeling a pending platform row as manual data.
 */
async function contentFactsAreSourceScoped(
  database: StagingDatabase,
  query: Record<string, unknown>,
  availability: ReturnType<typeof sourceAvailability>
) {
  const allowedSourceKeys = availableContentSourceKeys(availability);
  const pageSize = 200;
  for (let page = 1; ; page += 1) {
    const probe = await listContentVideos(database, { ...query, page, pageSize }, { canViewMetrics: false });
    if (!rowsOnlyUseAvailableSources(probe.rows, allowedSourceKeys)) return false;
    if (page * pageSize >= probe.total) return true;
  }
}

function metricAccess(canViewSensitiveMetrics: boolean) {
  return {
    sensitiveMetrics: canViewSensitiveMetrics ? 'available' : 'masked',
    requiredScope: 'content.metrics.read',
    maskedFields: canViewSensitiveMetrics ? [] : ['adSpendCents', 'attributedPaymentCents', 'ordersCount', 'paymentRoi']
  };
}

function unavailableMetrics() {
  return {
    summary: {
      videos: 0,
      accounts: 0,
      playCount: 0,
      likeCount: 0,
      commentCount: 0,
      shareCount: 0,
      adSpendCents: null,
      attributedPaymentCents: null,
      ordersCount: null,
      paymentRoi: null
    },
    trend: [],
    groupRows: [],
    rankings: [],
    freshness: { latestAt: null, status: 'not_available', sources: 'unconfigured' },
    coverage: {
      status: 'not_available',
      note: '尚无经过服务端确认的内容来源；空结果和零计数不代表业务活动为零。'
    }
  };
}

export async function getExternalContentVideos(
  database: StagingDatabase,
  input: Record<string, unknown>,
  canViewSensitiveMetrics: boolean
) {
  const query = normalizedContentQuery(input, true);
  const sources = await listContentSources(database);
  const availability = sourceAvailability(sources);
  const availableQuery = queryForAvailableContentSources(query, availability);
  if (!availableQuery) {
    return {
      rows: [],
      pagination: pagination(0, Number(query.page), Number(query.pageSize), 0),
      sourceAvailability: availability,
      metricAccess: metricAccess(canViewSensitiveMetrics)
    };
  }
  if (!await contentFactsAreSourceScoped(database, availableQuery, availability)) {
    return {
      rows: [],
      pagination: pagination(0, Number(query.page), Number(query.pageSize), 0),
      sourceAvailability: availability,
      metricAccess: metricAccess(canViewSensitiveMetrics)
    };
  }
  const result = await listContentVideos(database, availableQuery, { canViewMetrics: canViewSensitiveMetrics });
  return {
    rows: result.rows,
    pagination: pagination(result.total, result.page, result.pageSize, result.rows.length),
    sourceAvailability: availability,
    metricAccess: metricAccess(canViewSensitiveMetrics)
  };
}

export async function getExternalContentMetrics(
  database: StagingDatabase,
  input: Record<string, unknown>,
  canViewSensitiveMetrics: boolean
) {
  const query = normalizedContentQuery(input, false);
  const groupBy = enumValue(input.groupBy, 'groupBy', contentGroupFields, 'account');
  const sources = await listContentSources(database);
  const availability = sourceAvailability(sources);
  const availableQuery = queryForAvailableContentSources(query, availability);
  let resolvedDashboard: Record<string, unknown> = unavailableMetrics();
  if (availableQuery && await contentFactsAreSourceScoped(database, availableQuery, availability)) {
    const dashboard = await getContentDashboard(database, { ...availableQuery, groupBy }, { canViewMetrics: canViewSensitiveMetrics });
    resolvedDashboard = {
        summary: dashboard.summary,
        trend: dashboard.trend,
        groupRows: dashboard.groupRows,
        rankings: dashboard.rankings,
        freshness: dashboard.freshness,
        coverage: dashboard.coverage
    };
  }
  const overlapping = ['accountGroup', 'promotionScene', 'label', 'source'].includes(groupBy);
  return {
    ...resolvedDashboard,
    sourceAvailability: availability,
    metricAccess: metricAccess(canViewSensitiveMetrics),
    grouping: {
      field: groupBy,
      overlapping,
      warning: overlapping ? '该多选维度可能重复计入同一视频；各分组之和不可直接作为整体总数。' : null
    }
  };
}

export async function getExternalContentSources(database: StagingDatabase) {
  const rows = await listContentSources(database);
  return {
    rows: rows.map((row) => ({
      key: row.key,
      label: row.label,
      capability: row.capability,
      status: row.status,
      integration: row.integration,
      lastRunStatus: row.lastRunStatus,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      freshnessAt: row.freshnessAt,
      coverage: row.coverage,
      summary: row.summary
    })),
    sourceAvailability: sourceAvailability(rows)
  };
}
