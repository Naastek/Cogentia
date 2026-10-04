import type { StagingDatabase } from '../../db/connection.js';
import { readExternalApiDataRevisionToken } from '../../db/externalApiDataRevision.js';

export const EXTERNAL_API_DEFAULT_PAGE_SIZE = 100;
export const EXTERNAL_API_MAX_PAGE_SIZE = 100;

export class ExternalReadContractError extends Error {
  constructor(
    readonly statusCode: 409 | 422,
    readonly code: string,
    readonly publicMessage: string
  ) {
    super(code);
  }
}

export type ExternalPagination = {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  returned: number;
  hasMore: boolean;
  nextPage: number | null;
};

function positiveInteger(value: unknown, fallback: number, field: string) {
  if (value === undefined || value === null || value === '') return fallback;
  const text = Array.isArray(value) ? '' : String(value).trim();
  if (!/^\d+$/.test(text)) {
    throw new ExternalReadContractError(422, `EXTERNAL_${field.toUpperCase()}_INVALID`, `${field} 必须是正整数。`);
  }
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new ExternalReadContractError(422, `EXTERNAL_${field.toUpperCase()}_INVALID`, `${field} 必须是正整数。`);
  }
  return parsed;
}

export function parseExternalPagination(query: Record<string, unknown>) {
  const page = positiveInteger(query.page, 1, 'page');
  const pageSize = positiveInteger(query.pageSize, EXTERNAL_API_DEFAULT_PAGE_SIZE, 'pageSize');
  if (pageSize > EXTERNAL_API_MAX_PAGE_SIZE) {
    throw new ExternalReadContractError(
      422,
      'EXTERNAL_PAGESIZE_TOO_LARGE',
      `pageSize 不能超过 ${EXTERNAL_API_MAX_PAGE_SIZE}。`
    );
  }
  return { page, pageSize };
}

export function parseExternalSearch(value: unknown) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') {
    throw new ExternalReadContractError(422, 'EXTERNAL_SEARCH_INVALID', 'q 必须是单个文本值。');
  }
  const search = value.trim().toLocaleLowerCase('zh-CN');
  if (search.length > 200) {
    throw new ExternalReadContractError(422, 'EXTERNAL_SEARCH_TOO_LONG', 'q 不能超过 200 个字符。');
  }
  return search;
}

export function paginateExternalRows<T>(rows: T[], query: Record<string, unknown>) {
  const { page, pageSize } = parseExternalPagination(query);
  const total = rows.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const offset = (page - 1) * pageSize;
  const selected = rows.slice(offset, offset + pageSize);
  const pagination: ExternalPagination = {
    total,
    page,
    pageSize,
    totalPages,
    returned: selected.length,
    hasMore: page < totalPages,
    nextPage: page < totalPages ? page + 1 : null
  };
  return { rows: selected, pagination };
}

function singleQueryValue(value: unknown) {
  if (Array.isArray(value)) return '';
  return typeof value === 'string' ? value.trim() : '';
}

export function requestedExternalDataRevision(query: Record<string, unknown>) {
  const revision = singleQueryValue(query.dataRevision);
  if (!revision) return null;
  if (!/^v1\.[A-Za-z0-9_-]{32,64}$/.test(revision)) {
    throw new ExternalReadContractError(422, 'EXTERNAL_DATA_REVISION_INVALID', 'dataRevision 格式无效，请使用上一页响应 meta.dataRevision 的原值。');
  }
  return revision;
}

/**
 * A revision over the business facts exposed by the external read API. Access
 * logs, rate limits and API-key last-used writes are deliberately excluded, so
 * paging a result does not invalidate itself.
 */
export async function externalApiDataRevision(db: StagingDatabase) {
  return readExternalApiDataRevisionToken(db);
}

export async function consistentExternalRead<T>(
  db: StagingDatabase,
  query: Record<string, unknown>,
  loader: () => Promise<T>,
  options: { requireSettledOutbound?: boolean; allowWarehouseIsolation?: boolean } = {}
) {
  const assertSettledOutbound = async () => {
    if (!options.requireSettledOutbound) return;
    // Only the source-outbound tools are warehouse-isolated. Sales projections
    // may combine warehouses and keep their global guard. Unknown/all-warehouse
    // requests also remain global; dates and goods cannot prove isolation.
    const warehouseId = options.allowWarehouseIsolation ? singleQueryValue(query.warehouseId) : '';
    const pending = await db.database.prepare(`SELECT id
      FROM warehouse_outbound_import_batches
      WHERE status IN ('confirming', 'reconciling')
        ${warehouseId ? "AND (warehouse_id = ? OR warehouse_id IS NULL OR warehouse_id = '')" : ''}
      ORDER BY created_at, id
      LIMIT 1`).get(...(warehouseId ? [warehouseId] : [])) as { id: string } | undefined;
    if (pending) {
      throw new ExternalReadContractError(
        409,
        'EXTERNAL_SALES_RECONCILIATION_PENDING',
        '查询范围内的销售来源正在确认或等待重聚合恢复。请在导入记录检查相关仓库的批次状态，处理后从第一页或第一个时间段重新读取。'
      );
    }
  };
  await assertSettledOutbound();
  const requestedRevision = requestedExternalDataRevision(query);
  const before = await externalApiDataRevision(db);
  if (requestedRevision && requestedRevision !== before) {
    throw new ExternalReadContractError(
      409,
      'EXTERNAL_DATA_REVISION_CHANGED',
      '数据已在分页或分段读取期间更新，请从第一页或第一个时间段重新读取，勿合并不同版本的数据。'
    );
  }
  const data = await loader();
  await assertSettledOutbound();
  const after = await externalApiDataRevision(db);
  if (after !== before) {
    throw new ExternalReadContractError(
      409,
      'EXTERNAL_DATA_REVISION_CHANGED',
      '数据在本次读取期间发生更新，请重新读取，勿使用本次不完整结果。'
    );
  }
  return {
    data,
    dataRevision: after,
    generatedAt: new Date().toISOString()
  };
}
