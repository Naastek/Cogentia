import { createHash } from 'node:crypto';
import { outboundPackageIdentitySql } from '../../db/outboundPackageSql.js';
import { getOutboundReportReadiness } from '../outboundCoverage.js';
import type { StagingDatabase } from '../../db/connection.js';
import { analyzeOutboundDetailAmounts, type OutboundAmountAnalysisRow, type OutboundDetailAmountStatus } from '../outboundImport.js';
import { ExternalReadContractError, parseExternalPagination, parseExternalSearch } from './externalReadContract.js';

const MAX_CONTEXT_ROWS = 50_000;
const METRIC_BASIS = 'confirmed_active_warehouse_outbound_imports';
const SOURCE_COVERAGE_STATUS = 'observed_active_confirmed_imports';
const reportReadiness = {
  status: 'unverified_expected_coverage',
  formalReportEligible: false,
  expectedWarehouseDates: null,
  zeroActivityConfirmed: false,
  reason: '请指定业务日期后查询覆盖核验；已观察到的导入记录不代表应到范围，无记录不代表零出库。'
} as const;

function sourceCoverageStatus(lineCount: number) {
  return lineCount > 0 ? SOURCE_COVERAGE_STATUS : 'no_observed_rows';
}

export class McpOutboundValidationError extends Error {
  constructor(readonly code: string, readonly publicMessage: string) {
    super(code);
  }
}

export function isMcpOutboundValidationError(error: unknown): error is McpOutboundValidationError | ExternalReadContractError {
  return error instanceof McpOutboundValidationError || error instanceof ExternalReadContractError;
}

type GroupBy = 'goods' | 'shop' | 'platform' | 'warehouse';
type Granularity = 'day' | 'week' | 'month';
type FilterDimension = GroupBy;

type SourceRow = OutboundAmountAnalysisRow & {
  selected_for_page: boolean;
  batch_id: string;
  batch_posted_at: string | null;
  warehouse_name: string;
  shop_name: string;
  platform: string;
  sales_unit_id: string;
  sales_unit_code: string;
  sales_unit_name: string;
  quantity: number;
};

type Selection = {
  dateFrom: string;
  dateTo: string;
  warehouseId: string;
  shopId: string;
  goodsId: string;
  productId: string;
  platform: string;
};

type AmountCell = { quantity: number; knownAmountCents: number; hasUnknownAmount: boolean };

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function singleText(value: unknown, field: string) {
  if (value === undefined || value === null || value === '') return '';
  if (Array.isArray(value) || typeof value !== 'string') {
    throw new McpOutboundValidationError('MCP_OUTBOUND_QUERY_INVALID', `${field} 必须是单个文本值。`);
  }
  return value.trim();
}

function isoDate(value: unknown) {
  const result = text(value);
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(result);
  if (!matched) return '';
  const date = new Date(Date.UTC(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3])));
  return date.toISOString().slice(0, 10) === result ? result : '';
}

function inclusiveDays(dateFrom: string, dateTo: string) {
  return Math.floor((Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / 86_400_000) + 1;
}

function startOfMonth(date: string) {
  return `${date.slice(0, 7)}-01`;
}

function endOfMonth(date: string) {
  const cursor = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  cursor.setUTCDate(0);
  return cursor.toISOString().slice(0, 10);
}

function selectionFromQuery(query: Record<string, unknown>): Selection {
  const dateFrom = isoDate(query.dateFrom);
  const dateTo = isoDate(query.dateTo);
  if (!dateFrom || !dateTo || dateFrom > dateTo) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_DATE_RANGE_INVALID', '必须提供有效的 dateFrom 和 dateTo，格式为 YYYY-MM-DD。');
  }
  if (inclusiveDays(dateFrom, dateTo) > 366) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_DATE_RANGE_TOO_LARGE', '单次查询范围不能超过 366 天。');
  }
  return {
    dateFrom,
    dateTo,
    warehouseId: singleText(query.warehouseId, 'warehouseId'),
    shopId: singleText(query.shopId, 'shopId'),
    goodsId: singleText(query.goodsId, 'goodsId'),
    productId: singleText(query.productId, 'productId'),
    platform: singleText(query.platform, 'platform')
  };
}

function groupByFromQuery(value: unknown): GroupBy {
  const result = singleText(value, 'groupBy') || 'goods';
  if (!['goods', 'shop', 'platform', 'warehouse'].includes(result)) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_GROUP_BY_INVALID', 'groupBy 只能是 goods、shop、platform 或 warehouse。');
  }
  return result as GroupBy;
}

function granularityFromQuery(value: unknown): Granularity {
  const result = singleText(value, 'granularity') || 'day';
  if (!['day', 'week', 'month'].includes(result)) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_GRANULARITY_INVALID', 'granularity 只能是 day、week 或 month。');
  }
  return result as Granularity;
}

function sortFromQuery(query: Record<string, unknown>) {
  const sortBy = singleText(query.sortBy, 'sortBy') || 'quantity';
  if (!['quantity', 'importedAmountCents'].includes(sortBy)) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_SORT_INVALID', 'sortBy 只能是 quantity 或 importedAmountCents。');
  }
  const sortDirection = singleText(query.sortDirection, 'sortDirection') || 'desc';
  if (!['asc', 'desc'].includes(sortDirection)) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_SORT_DIRECTION_INVALID', 'sortDirection 只能是 asc 或 desc。');
  }
  return { sortBy: sortBy as 'quantity' | 'importedAmountCents', sortDirection: sortDirection as 'asc' | 'desc' };
}

function quantityValue(value: unknown) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_QUANTITY_INVALID', '出库数量必须是有效的非负数。');
  }
  return quantity;
}

function addQuantity(cell: AmountCell, quantity: unknown) {
  cell.quantity += quantityValue(quantity);
}

function addKnownAmount(cell: AmountCell, amountCents: number) {
  const next = cell.knownAmountCents + amountCents;
  if (!Number.isSafeInteger(next)) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_AMOUNT_OVERFLOW', '导入金额累计超出安全整数范围，请缩小查询范围。');
  }
  cell.knownAmountCents = next;
}

function markUnknown(cell: AmountCell) {
  cell.hasUnknownAmount = true;
}

function amountOutput(cell: AmountCell) {
  return { importedAmountCents: cell.hasUnknownAmount ? null : cell.knownAmountCents, knownAmountCents: cell.knownAmountCents };
}

function newCell(): AmountCell {
  return { quantity: 0, knownAmountCents: 0, hasUnknownAmount: false };
}

function rowGroup(row: SourceRow, groupBy: GroupBy) {
  if (groupBy === 'warehouse') return { id: row.warehouse_id, code: null, name: row.warehouse_name || row.warehouse_id };
  if (groupBy === 'shop') return row.shop_id
    ? { id: row.shop_id, code: null, name: row.shop_name || row.shop_id }
    : { id: '__unlinked__', code: null, name: '未关联店铺' };
  if (groupBy === 'platform') {
    return row.platform
      ? { id: row.platform, code: null, name: row.platform }
      : { id: '__unlinked__', code: null, name: '未分类平台' };
  }
  return row.sales_unit_id
    ? { id: row.sales_unit_id, code: row.sales_unit_code || null, name: row.sales_unit_name || row.sales_unit_code || row.sales_unit_id }
    : { id: '__unlinked__', code: null, name: '未关联货品' };
}

function periodFor(date: string, granularity: Granularity) {
  if (granularity === 'day') return { periodStart: date, periodEnd: date, key: date };
  if (granularity === 'month') return { periodStart: startOfMonth(date), periodEnd: endOfMonth(date), key: date.slice(0, 7) };
  const cursor = new Date(`${date}T00:00:00Z`);
  const day = cursor.getUTCDay() || 7;
  cursor.setUTCDate(cursor.getUTCDate() - day + 1);
  const periodStart = cursor.toISOString().slice(0, 10);
  cursor.setUTCDate(cursor.getUTCDate() + 6);
  return { periodStart, periodEnd: cursor.toISOString().slice(0, 10), key: periodStart };
}

function selected(row: SourceRow, selection: Selection) {
  const selectedIdentity = (requested: string, actual: string) => {
    if (!requested) return true;
    return requested === '__unlinked__' ? !actual : actual === requested;
  };
  return row.outbound_date >= selection.dateFrom
    && row.outbound_date <= selection.dateTo
    && (!selection.warehouseId || row.warehouse_id === selection.warehouseId)
    && selectedIdentity(selection.shopId, row.shop_id)
    && selectedIdentity(selection.goodsId, row.sales_unit_id)
    && selectedIdentity(selection.platform, row.platform);
}

function sourceSelectionSql(selection: Selection) {
  const filters = ["line.status = 'active'", 'line.outbound_date BETWEEN ? AND ?'];
  const params: unknown[] = [selection.dateFrom, selection.dateTo];
  for (const [value, column] of [
    [selection.warehouseId, 'line.warehouse_id'], [selection.shopId, 'line.shop_id'],
    [selection.goodsId, 'line.sales_unit_id'], [selection.platform, 'shop.platform']
  ]) {
    if (!value) continue;
    if (value === '__unlinked__' && column !== 'line.warehouse_id') filters.push(`(${column} IS NULL OR ${column} = '')`);
    else { filters.push(`${column} = ?`); params.push(value); }
  }
  if (selection.productId) {
    filters.push(`EXISTS (SELECT 1 FROM sales_units filter_unit
      LEFT JOIN sales_unit_components filter_component ON filter_component.sales_unit_id = filter_unit.id
      WHERE filter_unit.id = line.sales_unit_id
        AND (filter_unit.product_id = ? OR filter_component.product_id = ?))`);
    params.push(selection.productId, selection.productId);
  }
  return { where: filters.join(' AND '), params };
}

async function loadContextRows(db: StagingDatabase, selection: Selection, page?: { page: number; pageSize: number }) {
  const { where, params } = sourceSelectionSql(selection);
  // Start with the requested dates and goods, then include their package peers
  // across the month. Unrelated orders never count toward the bounded context.
  const rows = await db.database.prepare(`WITH selected_lines AS MATERIALIZED (
      SELECT line.* FROM warehouse_outbound_lines line
      JOIN warehouse_outbound_import_batches batch ON batch.id = line.batch_id AND batch.status = 'confirmed'
      LEFT JOIN platform_shops shop ON shop.id = line.shop_id
      WHERE ${where}
      ${page ? 'ORDER BY line.outbound_date DESC, line.id DESC LIMIT ? OFFSET ?' : ''}
    ), package_keys AS MATERIALIZED (
      SELECT DISTINCT ${outboundPackageIdentitySql('selected').map((expression, index) => `${expression} AS key_${index}`).join(', ')} FROM selected_lines selected
      WHERE NULLIF(btrim(selected.shop_id), '') IS NOT NULL
        AND NULLIF(btrim(selected.order_no), '') IS NOT NULL
        AND NULLIF(btrim(selected.express_no), '') IS NOT NULL
    ), context_lines AS (
      SELECT * FROM selected_lines
      UNION
      SELECT line.* FROM warehouse_outbound_lines line
      JOIN warehouse_outbound_import_batches batch ON batch.id = line.batch_id AND batch.status = 'confirmed'
      WHERE line.status = 'active' AND line.outbound_date BETWEEN ? AND ?
        AND EXISTS (SELECT 1 FROM package_keys package WHERE ${outboundPackageIdentitySql('line').map((expression, index) => `${expression} = package.key_${index}`).join(' AND ')})
    )
    SELECT line.id, line.batch_id, line.warehouse_id,
      EXISTS (SELECT 1 FROM selected_lines selected WHERE selected.id = line.id) AS selected_for_page,
      batch.posted_at::text AS batch_posted_at,
      COALESCE(warehouse.name, line.warehouse_id) AS warehouse_name,
      COALESCE(line.shop_id, '') AS shop_id,
      COALESCE(shop.shop, line.raw_shop_name, line.shop_id, '未关联店铺') AS shop_name,
      COALESCE(shop.platform, '') AS platform,
      COALESCE(line.sales_unit_id, '') AS sales_unit_id,
      COALESCE(unit.sales_unit_code, line.source_sku_code, '') AS sales_unit_code,
      COALESCE(unit.data_json ->> 'name', unit.sales_unit_code, line.source_sku_code, '未关联货品') AS sales_unit_name,
      line.quantity, line.outbound_date, line.order_no, line.express_no,
      line.system_order_no, line.source_sub_order_no, line.source_sku_code,
      remark.imported_allocation_cents AS remark_imported_allocation_cents,
      remark.allocation_is_explicit AS remark_allocation_is_explicit,
      line.data_json
    FROM context_lines line
    JOIN warehouse_outbound_import_batches batch ON batch.id = line.batch_id
    LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
    LEFT JOIN platform_shops shop ON shop.id = line.shop_id
    LEFT JOIN (
      SELECT DISTINCT ON (id) id, sales_unit_code, data_json
      FROM (
        SELECT id, sales_unit_code, data_json, 1 AS priority FROM sales_units
        UNION ALL
        SELECT id, sales_unit_code, data_json, 2 AS priority FROM sales_units_optional
      ) candidate
      ORDER BY id, priority
    ) unit ON unit.id = line.sales_unit_id
    LEFT JOIN outbound_line_remarks remark ON remark.line_id = line.id
    ORDER BY line.outbound_date, line.id
    LIMIT ?`).all(...params, ...(page ? [page.pageSize, (page.page - 1) * page.pageSize] : []), startOfMonth(selection.dateFrom), endOfMonth(selection.dateTo), MAX_CONTEXT_ROWS + 1) as SourceRow[];
  if (rows.length > MAX_CONTEXT_ROWS) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_READ_TOO_LARGE', `所选明细及其同月包裹关联行超过 ${MAX_CONTEXT_ROWS} 行，请缩小日期、仓库、店铺或货品范围；同一包裹关联行不能拆开计价。`);
  }
  return rows;
}

function coverage(rows: SourceRow[]) {
  const batches = new Set<string>();
  // Batch IDs are intentionally not exposed. The selected source rows all join
  // a confirmed batch; only the aggregate count is published.
  for (const row of rows) batches.add(row.batch_id);
  return {
    status: sourceCoverageStatus(rows.length),
    scope: 'observed_import_rows_only',
    reportReadiness,
    activeLineCount: rows.length,
    confirmedBatchCount: batches.size,
    latestConfirmedAt: rows.reduce<string | null>((latest, row) => row.batch_posted_at && (!latest || row.batch_posted_at > latest) ? row.batch_posted_at : latest, null)
  };
}

function publicFilters(selection: Selection) {
  return {
    warehouseId: selection.warehouseId || null,
    shopId: selection.shopId || null,
    goodsId: selection.goodsId || null,
    productId: selection.productId || null,
    platform: selection.platform || null
  };
}

function amountStatus(status: OutboundDetailAmountStatus | undefined, selectedPeersComplete: boolean) {
  if (!selectedPeersComplete && status === 'package_shared') return 'unallocated';
  return status ?? 'missing';
}

type CalculatedOutbound = ReturnType<typeof calculateOutbound>;

function calculateOutbound(rows: SourceRow[], selection: Selection, groupBy: GroupBy, granularity: Granularity) {
  const selectedRows = rows.filter((row) => row.selected_for_page && selected(row, selection));
  const selectedIds = new Set(selectedRows.map((row) => row.id));
  const states = analyzeOutboundDetailAmounts(rows);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const summary = newCell();
  const trend = new Map<string, AmountCell & { periodStart: string; periodEnd: string }>();
  const groups = new Map<string, AmountCell & { id: string; code: string | null; name: string }>();
  const selectedGroupKeys = new Map<string, string>();
  const selectedPeriodKeys = new Map<string, string>();
  const lineAmount = new Map<string, number | null>();
  const lineStatus = new Map<string, string>();
  const completeness = {
    missingAmountRows: 0,
    conflictAmountRows: 0,
    unallocatedAmountRows: 0,
    unallocatedGoodsPackages: 0,
    unallocatedTrendPackages: 0
  };

  for (const row of selectedRows) {
    addQuantity(summary, row.quantity);
    const naturalPeriod = periodFor(row.outbound_date, granularity);
    const period = {
      ...naturalPeriod,
      periodStart: naturalPeriod.periodStart < selection.dateFrom ? selection.dateFrom : naturalPeriod.periodStart,
      periodEnd: naturalPeriod.periodEnd > selection.dateTo ? selection.dateTo : naturalPeriod.periodEnd
    };
    const trendCell = trend.get(period.key) ?? { ...newCell(), periodStart: period.periodStart, periodEnd: period.periodEnd };
    addQuantity(trendCell, row.quantity);
    trend.set(period.key, trendCell);
    selectedPeriodKeys.set(row.id, period.key);
    const identity = rowGroup(row, groupBy);
    const groupCell = groups.get(identity.id) ?? { ...newCell(), ...identity };
    addQuantity(groupCell, row.quantity);
    groups.set(identity.id, groupCell);
    selectedGroupKeys.set(row.id, identity.id);
  }

  const markRowUnknown = (row: SourceRow, kind: 'missing' | 'conflict' | 'unallocated') => {
    markUnknown(summary);
    const period = trend.get(selectedPeriodKeys.get(row.id) ?? '');
    const group = groups.get(selectedGroupKeys.get(row.id) ?? '');
    if (period) markUnknown(period);
    if (group) markUnknown(group);
    if (kind === 'missing') completeness.missingAmountRows += 1;
    if (kind === 'conflict') completeness.conflictAmountRows += 1;
    if (kind === 'unallocated') completeness.unallocatedAmountRows += 1;
  };

  const handledPackages = new Set<string>();
  for (const row of selectedRows) {
    const state = states.get(row.id);
    if (!state || state.status === 'missing') {
      lineAmount.set(row.id, null);
      lineStatus.set(row.id, 'missing');
      markRowUnknown(row, 'missing');
      continue;
    }
    if (state.status === 'conflict') {
      lineAmount.set(row.id, null);
      lineStatus.set(row.id, 'conflict');
      markRowUnknown(row, 'conflict');
      continue;
    }
    if (state.status === 'included') {
      const amount = state.importedAllocationCents ?? state.amountCents;
      if (!Number.isSafeInteger(amount) || amount === undefined) {
        lineAmount.set(row.id, null);
        lineStatus.set(row.id, 'missing');
        markRowUnknown(row, 'missing');
        continue;
      }
      addKnownAmount(summary, amount);
      const period = trend.get(selectedPeriodKeys.get(row.id) ?? '');
      const group = groups.get(selectedGroupKeys.get(row.id) ?? '');
      if (period) addKnownAmount(period, amount);
      if (group) addKnownAmount(group, amount);
      lineAmount.set(row.id, amount);
      lineStatus.set(row.id, 'included');
      continue;
    }

    const packageId = state.amountGroupId ?? `row:${row.id}`;
    if (handledPackages.has(packageId)) continue;
    handledPackages.add(packageId);
    const peers = (state.peerIds ?? [row.id]).map((id) => byId.get(id)).filter((peer): peer is SourceRow => Boolean(peer));
    const selectedPeers = peers.filter((peer) => selectedIds.has(peer.id));
    const allPeersSelected = peers.length > 0 && selectedPeers.length === peers.length;
    const explicitlyAllocated = peers.every((peer) => peer.remark_allocation_is_explicit === true
      && Number.isSafeInteger(states.get(peer.id)?.importedAllocationCents));
    for (const peer of selectedPeers) {
      const peerState = states.get(peer.id);
      const explicitAmount = peerState?.importedAllocationCents;
      const explicit = explicitlyAllocated && Number.isSafeInteger(explicitAmount);
      lineAmount.set(peer.id, explicit ? explicitAmount! : null);
      lineStatus.set(peer.id, explicit ? 'included' : amountStatus(peerState?.status, allPeersSelected));
    }
    const amount = state.amountCents;
    const onePeerAmount = typeof amount === 'number' && Number.isSafeInteger(amount) ? amount : undefined;
    if (peers.length === 1 && selectedPeers.length === 1 && onePeerAmount !== undefined) {
      const peer = selectedPeers[0]!;
      addKnownAmount(summary, onePeerAmount);
      const period = trend.get(selectedPeriodKeys.get(peer.id) ?? '');
      const group = groups.get(selectedGroupKeys.get(peer.id) ?? '');
      if (period) addKnownAmount(period, onePeerAmount);
      if (group) addKnownAmount(group, onePeerAmount);
      lineAmount.set(peer.id, onePeerAmount);
      lineStatus.set(peer.id, 'included');
      continue;
    }
    if (explicitlyAllocated) {
      for (const peer of selectedPeers) {
        const allocated = states.get(peer.id)!.importedAllocationCents!;
        addKnownAmount(summary, allocated);
        const period = trend.get(selectedPeriodKeys.get(peer.id) ?? '');
        const group = groups.get(selectedGroupKeys.get(peer.id) ?? '');
        if (period) addKnownAmount(period, allocated);
        if (group) addKnownAmount(group, allocated);
      }
      continue;
    }
    if (!allPeersSelected) {
      for (const peer of selectedPeers) markRowUnknown(peer, 'unallocated');
      continue;
    }
    if (!Number.isSafeInteger(amount) || amount === undefined) {
      for (const peer of selectedPeers) markRowUnknown(peer, 'conflict');
      continue;
    }
    addKnownAmount(summary, amount);
    const groupIds = new Set(selectedPeers.map((peer) => selectedGroupKeys.get(peer.id)));
    if (groupIds.size === 1) {
      const group = groups.get(Array.from(groupIds)[0] ?? '');
      if (group) addKnownAmount(group, amount);
    } else {
      completeness.unallocatedGoodsPackages += groupBy === 'goods' ? 1 : 0;
      for (const peer of selectedPeers) {
        const group = groups.get(selectedGroupKeys.get(peer.id) ?? '');
        if (group) markUnknown(group);
      }
    }
    const periodIds = new Set(selectedPeers.map((peer) => selectedPeriodKeys.get(peer.id)));
    if (periodIds.size === 1) {
      const period = trend.get(Array.from(periodIds)[0] ?? '');
      if (period) addKnownAmount(period, amount);
    } else {
      completeness.unallocatedTrendPackages += 1;
      for (const peer of selectedPeers) {
        const period = trend.get(selectedPeriodKeys.get(peer.id) ?? '');
        if (period) markUnknown(period);
      }
    }
  }

  return { selectedRows, summary, trend, groups, lineAmount, lineStatus, completeness, states, byId, selectedIds };
}

function completenessOutput(calculated: CalculatedOutbound) {
  const { completeness, summary } = calculated;
  const statuses = calculated.selectedRows.map((row) => calculated.lineStatus.get(row.id) ?? 'missing');
  const includedLineCount = statuses.filter((status) => status === 'included').length;
  const missingLineCount = statuses.filter((status) => status === 'missing').length;
  const conflictLineCount = statuses.filter((status) => status === 'conflict').length;
  const unallocatedLineCount = statuses.filter((status) => status === 'package_shared' || status === 'unallocated').length;
  return {
    amount: {
      amountComplete: !summary.hasUnknownAmount,
      knownAmountCents: summary.knownAmountCents,
      includedLineCount,
      missingLineCount,
      conflictLineCount,
      unallocatedLineCount,
      groupedAmountComplete: Array.from(calculated.groups.values()).every((cell) => !cell.hasUnknownAmount),
      trendAmountComplete: Array.from(calculated.trend.values()).every((cell) => !cell.hasUnknownAmount),
      unallocatedGoodsPackages: completeness.unallocatedGoodsPackages,
      unallocatedTrendPackages: completeness.unallocatedTrendPackages,
      note: 'knownAmountCents 仅累计可安全归并的导入金额；importedAmountCents 为 null 时不得按零处理。'
    }
  };
}

function sortGroups<T extends AmountCell & { id: string; name: string }>(rows: T[], sortBy: 'quantity' | 'importedAmountCents', sortDirection: 'asc' | 'desc') {
  const direction = sortDirection === 'asc' ? 1 : -1;
  return rows.sort((left, right) => {
    if (sortBy === 'importedAmountCents' && left.hasUnknownAmount !== right.hasUnknownAmount) {
      return left.hasUnknownAmount ? 1 : -1;
    }
    const leftValue = sortBy === 'quantity' ? left.quantity : left.knownAmountCents;
    const rightValue = sortBy === 'quantity' ? right.quantity : right.knownAmountCents;
    return direction * (leftValue - rightValue) || left.name.localeCompare(right.name, 'zh-Hans-CN') || left.id.localeCompare(right.id);
  });
}

function paginate<T>(rows: T[], query: Record<string, unknown>) {
  const { page, pageSize } = parseExternalPagination(query);
  const total = rows.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  return {
    rows: rows.slice((page - 1) * pageSize, page * pageSize),
    pagination: { total, page, pageSize, totalPages, returned: Math.min(pageSize, Math.max(0, total - (page - 1) * pageSize)), hasMore: page < totalPages, nextPage: page < totalPages ? page + 1 : null }
  };
}

export async function getMcpOutboundFilters(db: StagingDatabase, query: Record<string, unknown>) {
  const dimension = (singleText(query.dimension, 'dimension') || 'warehouse') as FilterDimension;
  if (!['warehouse', 'shop', 'goods', 'platform'].includes(dimension)) {
    throw new McpOutboundValidationError('MCP_OUTBOUND_FILTER_DIMENSION_INVALID', 'dimension 只能是 warehouse、shop、goods 或 platform。');
  }
  const q = parseExternalSearch(query.q);
  const { page, pageSize } = parseExternalPagination(query);
  const base = `FROM warehouse_outbound_lines line
    JOIN warehouse_outbound_import_batches batch ON batch.id = line.batch_id AND batch.status = 'confirmed'
    LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
    LEFT JOIN platform_shops shop ON shop.id = line.shop_id
    LEFT JOIN (
      SELECT DISTINCT ON (id) id, sales_unit_code, data_json
      FROM (
        SELECT id, sales_unit_code, data_json, 1 AS priority FROM sales_units
        UNION ALL SELECT id, sales_unit_code, data_json, 2 AS priority FROM sales_units_optional
      ) candidate
      ORDER BY id, priority
    ) unit ON unit.id = line.sales_unit_id
    WHERE line.status = 'active'`;
  const definitions: Record<FilterDimension, { select: string; group: string }> = {
    warehouse: { select: "line.warehouse_id AS id, COALESCE(MAX(warehouse.name), line.warehouse_id) AS name, NULL::text AS code, NULL::text AS platform", group: 'line.warehouse_id' },
    shop: { select: "line.shop_id AS id, COALESCE(MAX(shop.shop), MIN(NULLIF(line.raw_shop_name, '')), line.shop_id) AS name, NULL::text AS code, COALESCE(MAX(shop.platform), '') AS platform", group: 'line.shop_id' },
    goods: { select: "line.sales_unit_id AS id, COALESCE(MAX(unit.data_json ->> 'name'), MAX(unit.sales_unit_code), MIN(NULLIF(line.source_sku_code, '')), line.sales_unit_id) AS name, COALESCE(MAX(unit.sales_unit_code), MIN(NULLIF(line.source_sku_code, '')), '') AS code, NULL::text AS platform", group: 'line.sales_unit_id' },
    platform: { select: "shop.platform AS id, shop.platform AS name, NULL::text AS code, shop.platform AS platform", group: 'shop.platform' }
  };
  const definition = definitions[dimension];
  const filters = [`${dimension === 'shop' ? "line.shop_id IS NOT NULL AND line.shop_id <> ''" : dimension === 'goods' ? "line.sales_unit_id IS NOT NULL AND line.sales_unit_id <> ''" : dimension === 'platform' ? "shop.platform IS NOT NULL AND shop.platform <> ''" : 'TRUE'}`];
  const params: unknown[] = [];
  const where = filters.length ? ` AND ${filters.join(' AND ')}` : '';
  const optionFilter = q ? "WHERE LOWER(id || ' ' || name || ' ' || COALESCE(code, '') || ' ' || COALESCE(platform, '')) LIKE ?" : '';
  if (q) params.push(`%${q}%`);
  const options = `WITH options AS (SELECT ${definition.select} ${base}${where} GROUP BY ${definition.group})`;
  const count = await db.database.prepare(`${options} SELECT COUNT(*) AS total FROM options ${optionFilter}`).get(...params) as { total: number | string };
  const rows = await db.database.prepare(`${options} SELECT id, name, code, platform FROM options ${optionFilter}
    ORDER BY name, id LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize) as Array<{ id: string; name: string; code: string | null; platform: string | null }>;
  const total = Number(count.total);
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const coverageRow = await db.database.prepare(`SELECT COUNT(*) AS active_line_count, COUNT(DISTINCT line.batch_id) AS confirmed_batch_count,
      MAX(batch.posted_at)::text AS latest_confirmed_at ${base}`).get() as { active_line_count: number | string; confirmed_batch_count: number | string; latest_confirmed_at: string | null };
  return {
    metricBasis: METRIC_BASIS,
    filters: { dimension, q: q || null },
    sourceCoverage: {
      status: sourceCoverageStatus(Number(coverageRow.active_line_count)),
      scope: 'observed_import_rows_only',
      reportReadiness,
      activeLineCount: Number(coverageRow.active_line_count),
      confirmedBatchCount: Number(coverageRow.confirmed_batch_count),
      latestConfirmedAt: coverageRow.latest_confirmed_at ?? null
    },
    rows: rows.map((row) => ({ id: row.id, name: row.name, ...(row.code ? { code: row.code } : {}), ...(dimension === 'shop' && row.platform ? { platform: row.platform } : {}) })),
    pagination: { total, page, pageSize, totalPages, returned: rows.length, hasMore: page < totalPages, nextPage: page < totalPages ? page + 1 : null }
  };
}

export async function getMcpOutboundSummary(db: StagingDatabase, query: Record<string, unknown>) {
  const selection = selectionFromQuery(query);
  const groupBy = groupByFromQuery(query.groupBy);
  const granularity = granularityFromQuery(query.granularity);
  const sorting = sortFromQuery(query);
  const rows = await loadContextRows(db, selection);
  const calculated = calculateOutbound(rows, selection, groupBy, granularity);
  const sortedGroups = sortGroups(Array.from(calculated.groups.values()), sorting.sortBy, sorting.sortDirection);
  const grouped = paginate(sortedGroups, query);
  const readiness = await getOutboundReportReadiness(db, selection.dateFrom, selection.dateTo);
  const amount = completenessOutput(calculated).amount;
  const reportReadiness = { ...readiness, formalReportEligible: readiness.coverageVerified && amount.amountComplete && amount.groupedAmountComplete && amount.trendAmountComplete };
  return {
    metricBasis: METRIC_BASIS,
    dateRange: { dateFrom: selection.dateFrom, dateTo: selection.dateTo },
    filters: { ...publicFilters(selection), granularity, groupBy, ...sorting },
    units: { quantity: 'units', importedAmount: 'cents' },
    sourceCoverage: { ...coverage(calculated.selectedRows), reportReadiness },
    completeness: completenessOutput(calculated),
    summary: { quantity: calculated.summary.quantity, ...amountOutput(calculated.summary) },
    trend: Array.from(calculated.trend.values()).sort((left, right) => left.periodStart.localeCompare(right.periodStart)).map((cell) => ({ periodStart: cell.periodStart, periodEnd: cell.periodEnd, quantity: cell.quantity, ...amountOutput(cell) })),
    groups: {
      sort: {
        by: sorting.sortBy,
        direction: sorting.sortDirection,
        amountNullPolicy: 'rows_with_null_importedAmountCents_sort_last'
      },
      rows: grouped.rows.map((cell) => ({ id: cell.id, ...(cell.code ? { code: cell.code } : {}), name: cell.name, quantity: cell.quantity, ...amountOutput(cell) })),
      pagination: grouped.pagination
    }
  };
}

export async function getMcpOutboundLines(db: StagingDatabase, query: Record<string, unknown>) {
  const selection = selectionFromQuery(query);
  const page = parseExternalPagination(query);
  const { where, params } = sourceSelectionSql(selection);
  const totalRow = await db.database.prepare(`SELECT COUNT(*) AS total, COUNT(DISTINCT line.batch_id) AS batches,
      MAX(batch.posted_at)::text AS latest_confirmed_at
    FROM warehouse_outbound_lines line
    JOIN warehouse_outbound_import_batches batch ON batch.id = line.batch_id AND batch.status = 'confirmed'
    LEFT JOIN platform_shops shop ON shop.id = line.shop_id
    WHERE ${where}`).get(...params) as { total: number; batches: number; latest_confirmed_at: string | null };
  const issue = singleText(query.amountStatus, 'amountStatus');
  if (issue && !['conflict','missing','unallocated','package_shared','any'].includes(issue)) throw new McpOutboundValidationError('MCP_OUTBOUND_AMOUNT_STATUS_INVALID', '金额状态筛选无效。');
  const rows = await loadContextRows(db, selection, issue ? undefined : page);
  const calculated = calculateOutbound(rows, selection, 'goods', 'day');
  const matching = [...calculated.selectedRows].filter(row => !issue || (issue === 'any' ? calculated.lineStatus.get(row.id) !== 'included' : issue === 'unallocated' ? ['unallocated','package_shared'].includes(calculated.lineStatus.get(row.id) ?? '') : calculated.lineStatus.get(row.id) === issue)).sort((left, right) => right.outbound_date.localeCompare(left.outbound_date) || right.id.localeCompare(left.id));
  const total = issue ? matching.length : Number(totalRow.total);
  const ordered = issue ? matching.slice((page.page-1)*page.pageSize,page.page*page.pageSize) : matching;
  const totalPages = Math.ceil(total / page.pageSize);
  const readiness = await getOutboundReportReadiness(db, selection.dateFrom, selection.dateTo);
  return {
    metricBasis: METRIC_BASIS,
    dateRange: { dateFrom: selection.dateFrom, dateTo: selection.dateTo },
    filters: publicFilters(selection),
    units: { quantity: 'units', importedAmount: 'cents' },
    sourceCoverage: {
      ...coverage(calculated.selectedRows), reportReadiness: { ...readiness, formalReportEligible: false, reason: readiness.reason + ' 明细分页不能单独证明整份报表金额完整，请使用汇总资格。' }, status: sourceCoverageStatus(Number(totalRow.total)),
      activeLineCount: Number(totalRow.total), confirmedBatchCount: Number(totalRow.batches), latestConfirmedAt: totalRow.latest_confirmed_at
    },
    completeness: { ...completenessOutput(calculated), scope: issue ? 'filtered_range_with_package_context' : 'returned_page_with_package_context' },
    rows: ordered.map((row) => ({
      id: row.id,
      outboundDate: row.outbound_date,
      warehouse: { id: row.warehouse_id, name: row.warehouse_name || row.warehouse_id },
      shop: row.shop_id ? { id: row.shop_id, name: row.shop_name || row.shop_id } : null,
      goods: row.sales_unit_id ? { id: row.sales_unit_id, code: row.sales_unit_code || null, name: row.sales_unit_name || row.sales_unit_code || row.sales_unit_id } : null,
      platform: row.platform || null,
      quantity: Number(row.quantity),
      importedAmountCents: calculated.lineAmount.get(row.id) ?? null,
      amountStatus: calculated.lineStatus.get(row.id) ?? 'missing',
      ...amountDiagnostics(row, calculated, Boolean(issue))
    })),
    pagination: { ...page, total, totalPages, returned: ordered.length, hasMore: page.page < totalPages, nextPage: page.page < totalPages ? page.page + 1 : null }
  };
}

function amountDiagnostics(row: SourceRow, calculated: CalculatedOutbound, filteredRange: boolean) {
  const state=calculated.states.get(row.id);
  const peerIds=state?.peerIds??[row.id];
  const packageId=peerIds.length>1 || state?.amountGroupId
    ? createHash('sha256').update(state?.amountGroupId??[...peerIds].sort().join('\u001f')).digest('hex') : null;
  return { packageId, amountIssueType:state?.issueType??null,
    amountIssueMessage:state?.issueMessage??(calculated.lineStatus.get(row.id)==='unallocated'?(filteredRange?'同包裹部分行在当前筛选范围之外，金额尚未显式分配。':'本页未覆盖同包裹全部行；相关行已参与包裹核对，但不能把本页金额当作整包金额。'):state?.status==='package_shared'?'金额按包裹记录；总额去重，不代表已按货品或行分配。':null),
    packagePeerCount:peerIds.length, packagePeersTruncated:peerIds.length>100,
    packagePeers:peerIds.slice(0,100).map(id=>calculated.byId.get(id)).filter((peer):peer is SourceRow=>Boolean(peer)).map(peer=>({
      id:peer.id,outboundDate:peer.outbound_date,warehouse:{id:peer.warehouse_id,name:peer.warehouse_name},
      goods:peer.sales_unit_id?{id:peer.sales_unit_id,code:peer.sales_unit_code,name:peer.sales_unit_name}:null,
      quantity:Number(peer.quantity),selected:calculated.selectedIds.has(peer.id)
    })) };
}
