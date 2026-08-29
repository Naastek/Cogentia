import type { StagingDatabase } from '../../db/connection.js';
import { analyzeOutboundDetailAmounts, type OutboundAmountAnalysisRow } from '../outboundImport.js';
import { listNetSalesCoverageFacts, listNetSalesDimensions, type SalesDashboardDimension } from '../salesData/dashboard.js';
import { paginateExternalRows } from './externalReadContract.js';

export class ExternalGoodsSalesError extends Error {
  constructor(readonly code: string, readonly publicMessage: string) {
    super(code);
  }
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function isoCalendarDate(value: unknown) {
  const normalized = text(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === normalized ? normalized : '';
}

function inclusiveDays(dateFrom: string, dateTo: string) {
  return Math.floor((Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / 86_400_000) + 1;
}

function parseObject(value: unknown) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

type DynamicRow = {
  id: string;
  code: string | null;
  name: string;
  quantity: number;
  salesAmountCents: number | null;
};
type DynamicSourceRow = {
  id: string;
  warehouseId: string;
  warehouseName: string;
  shopId: string;
  shopName: string;
  platform: string;
  shopType: string;
  salesUnitId: string;
  salesUnitCode: string;
  salesUnitName: string;
  quantity: number;
  outboundDate: string;
  orderNo: string;
  expressNo: string;
  data: Record<string, unknown>;
  amountAnalysis: OutboundAmountAnalysisRow;
};

type DynamicGroup = { code: string | null; name: string; quantity: number; amountCents: number; amountKnown: boolean };

function normalizedIdentity(value: unknown) {
  return text(value).normalize('NFKC').replace(/[\s\-_]/g, '').toLocaleLowerCase('zh-CN');
}

function formalOrderIdentity(input: { platform: unknown; shopId: unknown; orderNo: unknown }) {
  const platform = text(input.platform).normalize('NFKC').toLocaleLowerCase('zh-CN');
  const shopId = text(input.shopId);
  const orderNo = normalizedIdentity(input.orderNo);
  return platform && shopId && orderNo ? [platform, shopId, orderNo].join('\u001f') : '';
}

function formalGoodsOrderIdentities(input: {
  platform: unknown;
  shopId: unknown;
  orderNo: unknown;
  salesUnitId: unknown;
  salesUnitCode: unknown;
}) {
  const orderIdentity = formalOrderIdentity(input);
  if (!orderIdentity) return [];
  const identities: string[] = [];
  const salesUnitId = normalizedIdentity(input.salesUnitId);
  const salesUnitCode = normalizedIdentity(input.salesUnitCode);
  if (salesUnitId) identities.push(`${orderIdentity}\u001fid:${salesUnitId}`);
  if (salesUnitCode) identities.push(`${orderIdentity}\u001fcode:${salesUnitCode}`);
  return identities;
}

function selectedForGoods(row: DynamicSourceRow, goodsId: string) {
  return !goodsId || row.salesUnitId === goodsId || row.salesUnitCode === goodsId;
}

function dynamicIdentity(row: DynamicSourceRow, groupBy: string) {
  if (groupBy === 'goods') return row.salesUnitId ? { id: row.salesUnitId, code: row.salesUnitCode || null, name: row.salesUnitName || row.salesUnitCode || row.salesUnitId } : undefined;
  if (groupBy === 'warehouse') return { id: row.warehouseId, code: null, name: row.warehouseName || row.warehouseId };
  if (groupBy === 'shop') return row.shopId ? { id: row.shopId, code: null, name: row.shopName || row.shopId } : undefined;
  if (groupBy === 'platform') {
    const platform = row.platform || '未分类平台';
    return { id: platform, code: null, name: platform };
  }
  const shopType = row.shopType || 'unclassified';
  return {
    id: shopType,
    code: null,
    name: shopType === 'dealer' ? '经销商店铺' : shopType === 'self_operated' ? '自营店铺' : '未分类店铺'
  };
}

function addDynamicQuantity(groups: Map<string, DynamicGroup>, row: DynamicSourceRow, groupBy: string) {
  const identity = dynamicIdentity(row, groupBy);
  if (!identity) return;
  const current = groups.get(identity.id) ?? { code: identity.code, name: identity.name, quantity: 0, amountCents: 0, amountKnown: true };
  current.quantity += Number.isFinite(row.quantity) ? row.quantity : 0;
  groups.set(identity.id, current);
}

function addDynamicAmount(groups: Map<string, DynamicGroup>, row: DynamicSourceRow, groupBy: string, amountCents: number) {
  const identity = dynamicIdentity(row, groupBy);
  if (!identity) return false;
  const current = groups.get(identity.id) ?? { code: identity.code, name: identity.name, quantity: 0, amountCents: 0, amountKnown: true };
  current.amountCents += amountCents;
  groups.set(identity.id, current);
  return true;
}

function markDynamicAmountUnknown(groups: Map<string, DynamicGroup>, row: DynamicSourceRow, groupBy: string) {
  const identity = dynamicIdentity(row, groupBy);
  if (!identity) return;
  const current = groups.get(identity.id) ?? { code: identity.code, name: identity.name, quantity: 0, amountCents: 0, amountKnown: true };
  current.amountKnown = false;
  groups.set(identity.id, current);
}

async function formalSalesCoverage(db: StagingDatabase, input: { dateFrom: string; dateTo: string }) {
  // Reuse the exact formal-line eligibility and date projection used by the
  // net-sales dashboard. A malformed formal row must never suppress a valid
  // current outbound fact when it contributes no formal amount itself.
  const formalFacts = await listNetSalesCoverageFacts(db, { dateFrom: input.dateFrom, dateTo: input.dateTo });
  const sourceIds = new Set<string>();
  const goodsOrderIdentities = new Set<string>();
  for (const fact of formalFacts) {
    for (const id of fact.sourceOutboundLineIds) sourceIds.add(id);
    const orderIdentities = formalGoodsOrderIdentities({
      platform: fact.platform,
      shopId: fact.shopId,
      orderNo: fact.orderNo,
      salesUnitId: fact.salesUnitId,
      salesUnitCode: fact.salesUnitCode
    });
    for (const orderIdentity of orderIdentities) goodsOrderIdentities.add(orderIdentity);
  }
  return { sourceIds, goodsOrderIdentities };
}

async function dynamicGoodsSales(
  db: StagingDatabase,
  input: {
    dateFrom: string;
    dateTo: string;
    groupBy: string;
    goodsId: string;
    excludedSourceLineIds: Set<string>;
    excludedGoodsOrderIdentities: Set<string>;
  }
) {
  // Source identity remains available for formal/dynamic deduplication, while
  // amount inclusion is delegated to the same canonical analyzer used by the sales workspace.
  const rawRows = await db.database.prepare(`SELECT line.id, line.warehouse_id,
      COALESCE(warehouse.name, line.warehouse_id) AS warehouse_name,
      COALESCE(line.shop_id, '') AS shop_id,
      COALESCE(shop.shop, line.raw_shop_name, line.shop_id, '未关联店铺') AS shop_name,
      COALESCE(shop.platform, '') AS platform,
      COALESCE(shop.data_json ->> 'shopType', '') AS shop_type,
      COALESCE(line.sales_unit_id, '') AS sales_unit_id,
      COALESCE(unit.sales_unit_code, line.source_sku_code, '') AS sales_unit_code,
      COALESCE(unit.data_json ->> 'name', unit.sales_unit_code, line.source_sku_code, '未关联货品') AS sales_unit_name,
      line.quantity, line.outbound_date, COALESCE(line.order_no, '') AS order_no, COALESCE(line.express_no, '') AS express_no,
      line.system_order_no, line.source_sub_order_no, line.source_sku_code,
      remark.imported_allocation_cents AS remark_imported_allocation_cents,
      remark.allocation_is_explicit AS remark_allocation_is_explicit,
      line.data_json
    FROM warehouse_outbound_lines AS line
    LEFT JOIN warehouses AS warehouse ON warehouse.id = line.warehouse_id
    LEFT JOIN platform_shops AS shop ON shop.id = line.shop_id
    LEFT JOIN (
      SELECT id, sales_unit_code, data_json FROM sales_units
      UNION ALL
      SELECT id, sales_unit_code, data_json FROM sales_units_optional
    ) AS unit ON unit.id = line.sales_unit_id
    LEFT JOIN outbound_line_remarks AS remark ON remark.line_id = line.id
    WHERE line.status = 'active' AND line.outbound_date >= ? AND line.outbound_date <= ?
    ORDER BY line.outbound_date, line.id`).all(input.dateFrom, input.dateTo) as Array<{
      id: string; warehouse_id: string; warehouse_name: string; shop_id: string; shop_name: string; platform: string; shop_type: string;
      sales_unit_id: string; sales_unit_code: string; sales_unit_name: string; quantity: number; outbound_date: string; order_no: string; express_no: string;
      system_order_no: string | null; source_sub_order_no: string | null; source_sku_code: string | null;
      remark_imported_allocation_cents: number | null; remark_allocation_is_explicit: boolean | null; data_json: string;
    }>;
  const rows: DynamicSourceRow[] = rawRows.map((row) => ({
    id: row.id, warehouseId: row.warehouse_id, warehouseName: row.warehouse_name, shopId: row.shop_id, shopName: row.shop_name,
    platform: row.platform, shopType: row.shop_type, salesUnitId: row.sales_unit_id, salesUnitCode: row.sales_unit_code,
    salesUnitName: row.sales_unit_name, quantity: Number(row.quantity), outboundDate: row.outbound_date, orderNo: row.order_no, expressNo: row.express_no,
    data: parseObject(row.data_json),
    amountAnalysis: {
      id: row.id,
      warehouse_id: row.warehouse_id,
      shop_id: row.shop_id,
      system_order_no: row.system_order_no,
      source_sub_order_no: row.source_sub_order_no,
      source_sku_code: row.source_sku_code,
      outbound_date: row.outbound_date,
      order_no: row.order_no,
      express_no: row.express_no,
      remark_imported_allocation_cents: row.remark_imported_allocation_cents,
      remark_allocation_is_explicit: row.remark_allocation_is_explicit,
      data_json: row.data_json
    }
  }));
  const coveredByFormalSales = (row: DynamicSourceRow) => input.excludedSourceLineIds.has(row.id)
    || formalGoodsOrderIdentities({
      platform: row.platform,
      shopId: row.shopId,
      orderNo: row.orderNo,
      salesUnitId: row.salesUnitId,
      salesUnitCode: row.salesUnitCode
    }).some((identity) => input.excludedGoodsOrderIdentities.has(identity));
  const eligible = rows.filter((row) => !coveredByFormalSales(row));
  const groups = new Map<string, DynamicGroup>();
  for (const row of eligible) {
    if (selectedForGoods(row, input.goodsId)) addDynamicQuantity(groups, row, input.groupBy);
  }

  let amountMissingRows = 0;
  let amountConflictRows = 0;
  let unattributedSalesAmountCents = 0;
  const amountStates = analyzeOutboundDetailAmounts(rows.map((row) => row.amountAnalysis));
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const handledPackages = new Set<string>();
  for (const row of rows) {
    if (coveredByFormalSales(row) || !selectedForGoods(row, input.goodsId)) continue;
    const state = amountStates.get(row.id);
    if (!state || state.status === 'missing') {
      amountMissingRows += 1;
      markDynamicAmountUnknown(groups, row, input.groupBy);
      continue;
    }
    if (state.status === 'conflict') {
      amountConflictRows += 1;
      markDynamicAmountUnknown(groups, row, input.groupBy);
      continue;
    }
    if (state.status === 'included') {
      const amount = state.importedAllocationCents ?? state.amountCents;
      if (amount === undefined || !addDynamicAmount(groups, row, input.groupBy, amount)) {
        unattributedSalesAmountCents += amount ?? 0;
        markDynamicAmountUnknown(groups, row, input.groupBy);
      }
      continue;
    }
    const packageId = state.amountGroupId;
    if (!packageId || handledPackages.has(packageId)) continue;
    handledPackages.add(packageId);
    const packageRows = (state.peerIds ?? [row.id]).map((id) => rowsById.get(id)).filter((peer): peer is DynamicSourceRow => Boolean(peer));
    const selectedRows = packageRows.filter((peer) => !coveredByFormalSales(peer) && selectedForGoods(peer, input.goodsId));
    if (selectedRows.length === 0) continue;
    const amount = state.amountCents;
    if (amount === undefined || packageRows.some(coveredByFormalSales)) {
      amountConflictRows += selectedRows.length;
      for (const selected of selectedRows) markDynamicAmountUnknown(groups, selected, input.groupBy);
      continue;
    }
    const unitIds = new Set(packageRows.map((row) => row.salesUnitId).filter(Boolean));
    const hasExplicitAllocation = packageRows.every((peer) => peer.amountAnalysis.remark_allocation_is_explicit === true
      && Number.isSafeInteger(peer.amountAnalysis.remark_imported_allocation_cents));
    if (input.groupBy === 'goods' && unitIds.size !== 1 && !hasExplicitAllocation) {
      unattributedSalesAmountCents += amount;
      for (const selected of selectedRows) markDynamicAmountUnknown(groups, selected, input.groupBy);
      continue;
    }
    if (input.groupBy === 'goods' && hasExplicitAllocation) {
      for (const selected of selectedRows) {
        const allocation = amountStates.get(selected.id)?.importedAllocationCents;
        if (allocation === undefined || !addDynamicAmount(groups, selected, input.groupBy, allocation)) {
          unattributedSalesAmountCents += allocation ?? 0;
          markDynamicAmountUnknown(groups, selected, input.groupBy);
        }
      }
      continue;
    }
    if (!addDynamicAmount(groups, selectedRows[0]!, input.groupBy, amount)) unattributedSalesAmountCents += amount;
  }

  return {
    rows: Array.from(groups, ([id, group]): DynamicRow => ({
      id, code: group.code, name: group.name, quantity: group.quantity,
      salesAmountCents: group.amountKnown ? group.amountCents : null
    })),
    quality: { amountMissingRows, amountConflictRows, unattributedSalesAmountCents }
  };
}

export async function getExternalGoodsSales(db: StagingDatabase, query: Record<string, unknown>) {
  const dateFrom = isoCalendarDate(query.dateFrom);
  const dateTo = isoCalendarDate(query.dateTo);
  if (!dateFrom || !dateTo || dateFrom > dateTo) {
    throw new ExternalGoodsSalesError('EXTERNAL_GOODS_SALES_DATE_RANGE_INVALID', '必须提供有效的 dateFrom 和 dateTo，格式为 YYYY-MM-DD。');
  }
  if (inclusiveDays(dateFrom, dateTo) > 366) {
    throw new ExternalGoodsSalesError('EXTERNAL_GOODS_SALES_DATE_RANGE_TOO_LARGE', '单次查询范围不能超过 366 天。');
  }
  const dimensions: Record<string, SalesDashboardDimension> = {
    goods: 'sku', platform: 'platform', shop: 'shop', shopType: 'shopType', warehouse: 'warehouse'
  };
  const groupBy = text(query.groupBy) || 'goods';
  const dimension = dimensions[groupBy];
  if (!dimension) {
    throw new ExternalGoodsSalesError('EXTERNAL_GOODS_SALES_GROUP_INVALID', 'groupBy 只能是 goods、platform、shop、shopType 或 warehouse。');
  }
  const supportedSorts = new Set(['grossSalesCents', 'grossQuantity', 'netSalesCents', 'netQuantity']);
  const requestedSort = text(query.sortBy);
  if (query.sortBy !== undefined && !supportedSorts.has(requestedSort)) {
    throw new ExternalGoodsSalesError('EXTERNAL_GOODS_SALES_SORT_INVALID', 'sortBy 只能是 grossSalesCents、grossQuantity、netSalesCents 或 netQuantity。');
  }
  const requestedDirection = text(query.sortDirection);
  if (query.sortDirection !== undefined && requestedDirection !== 'asc' && requestedDirection !== 'desc') {
    throw new ExternalGoodsSalesError('EXTERNAL_GOODS_SALES_SORT_DIRECTION_INVALID', 'sortDirection 只能是 asc 或 desc。');
  }
  const sortBy = requestedSort || 'netSalesCents';
  const sortDirection = requestedDirection || 'desc';
  const goodsId = text(query.goodsId);
  const firstFormalPage = await listNetSalesDimensions(db, {
    dateFrom,
    dateTo,
    dimension,
    sku: goodsId || undefined,
    page: 1,
    pageSize: 100,
    sortBy,
    sortDirection
  });
  const formalRows = [...firstFormalPage.rows];
  const formalPages = Math.ceil(firstFormalPage.total / firstFormalPage.pageSize);
  for (let page = 2; page <= formalPages; page += 1) {
    const next = await listNetSalesDimensions(db, {
      dateFrom, dateTo, dimension, sku: goodsId || undefined, page, pageSize: firstFormalPage.pageSize,
      sortBy, sortDirection
    });
    formalRows.push(...next.rows);
  }
  const formalCoverage = await formalSalesCoverage(db, { dateFrom, dateTo });
  const dynamic = await dynamicGoodsSales(db, {
    dateFrom,
    dateTo,
    groupBy,
    goodsId,
    excludedSourceLineIds: formalCoverage.sourceIds,
    excludedGoodsOrderIdentities: formalCoverage.goodsOrderIdentities
  });
  type OutputRow = {
    id: string; code: string | null; name: string; groupBy: string;
    grossQuantity: number; returnedQuantity: number; netQuantity: number;
    grossSalesCents: number | null; confirmedRefundCents: number; netSalesCents: number | null;
    salesAmountStatus?: 'configured' | 'not_configured'; salesAmountMessage?: string | null;
  };
  const merged = new Map<string, OutputRow>();
  for (const row of formalRows) {
    merged.set(row.key, {
      id: row.key, code: row.code ?? null, name: row.label, groupBy,
      grossQuantity: row.grossQuantity, returnedQuantity: row.returnedQuantity, netQuantity: row.netQuantity,
      grossSalesCents: row.grossSalesCents, confirmedRefundCents: row.confirmedRefundCents, netSalesCents: row.netSalesCents
    });
  }
  for (const row of dynamic.rows) {
    const current = merged.get(row.id);
    if (!current) {
      merged.set(row.id, {
        id: row.id, code: row.code, name: row.name, groupBy,
        grossQuantity: row.quantity, returnedQuantity: 0, netQuantity: row.quantity,
        grossSalesCents: row.salesAmountCents, confirmedRefundCents: 0, netSalesCents: row.salesAmountCents,
        salesAmountStatus: row.salesAmountCents === null ? 'not_configured' : 'configured',
        salesAmountMessage: row.salesAmountCents === null ? '没有配置' : null
      });
      continue;
    }
    current.grossQuantity += row.quantity;
    current.netQuantity += row.quantity;
    if (row.salesAmountCents === null || current.grossSalesCents === null || current.netSalesCents === null) {
      current.grossSalesCents = null;
      current.netSalesCents = null;
      current.salesAmountStatus = 'not_configured';
      current.salesAmountMessage = '部分当前出库没有可用金额，不能将正式销售与未配置金额相加。';
    } else {
      current.grossSalesCents += row.salesAmountCents;
      current.netSalesCents += row.salesAmountCents;
      current.salesAmountStatus = 'configured';
      current.salesAmountMessage = null;
    }
  }
  const direction = sortDirection === 'asc' ? 1 : -1;
  const rows = Array.from(merged.values()).sort((left, right) => {
    const leftValue = left[sortBy as keyof OutputRow];
    const rightValue = right[sortBy as keyof OutputRow];
    const leftNumber = typeof leftValue === 'number' ? leftValue : -1;
    const rightNumber = typeof rightValue === 'number' ? rightValue : -1;
    return direction * (leftNumber - rightNumber) || left.name.localeCompare(right.name, 'zh-CN');
  });
  const page = paginateExternalRows(rows, query);
  const hasFormal = formalRows.length > 0;
  const hasDynamic = dynamic.rows.length > 0;
  return {
    metricBasis: hasFormal && hasDynamic ? 'mixed_formal_and_current_dynamic_sales' : hasFormal ? 'formal_posted_sales' : 'current_dynamic_sales',
    basisReason: hasFormal && hasDynamic
      ? '已保留正式过账销售及其退款语义，并优先按来源行、无来源行时按订单与货品权威身份，仅补入尚未正式过账的当前出库。'
      : hasFormal ? '查询范围内存在正式过账销售，已采用正式过账口径。'
        : '查询范围内没有正式过账销售，已使用当前有效的仓库出库数量与最新导入销售金额。',
    period: { dateFrom, dateTo },
    groupBy,
    goodsId: goodsId || null,
    ...(hasFormal || hasDynamic ? { dataQuality: dynamic.quality } : {}),
    rows: page.rows,
    pagination: page.pagination
  };
}
