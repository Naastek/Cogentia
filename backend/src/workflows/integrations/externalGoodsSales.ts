import type { StagingDatabase } from '../../db/connection.js';
import {
  getSalesDataWorkspaceAmounts,
  listOutboundDashboardShopSku,
  listOutboundDashboardSku,
  listOutboundDashboardWarehouse
} from '../outboundImport.js';
import { listNetSalesDimensions, type SalesDashboardDimension } from '../salesData/dashboard.js';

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

function positiveInteger(value: unknown, fallback: number, maximum: number) {
  const parsed = Number(text(value));
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}

function pagination(total: number, page: number, pageSize: number, returned: number) {
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const hasMore = page < totalPages;
  return {
    total,
    page,
    pageSize,
    totalPages,
    returned,
    hasMore,
    nextPage: hasMore ? page + 1 : null
  };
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

type AmountDimensionRow = { id: string; name: string; salesAmountCents: number };

function mergeDynamicRows(
  quantities: Map<string, { code: string | null; name: string; quantity: number }>,
  amounts: Map<string, { name: string; salesAmountCents: number }>
) {
  return Array.from(new Set([...quantities.keys(), ...amounts.keys()])).map((id): DynamicRow => {
    const quantity = quantities.get(id);
    const amount = amounts.get(id);
    return {
      id,
      code: quantity?.code ?? null,
      name: quantity?.name || amount?.name || id,
      quantity: quantity?.quantity ?? 0,
      salesAmountCents: amount?.salesAmountCents ?? null
    };
  });
}

function addQuantity(
  target: Map<string, { code: string | null; name: string; quantity: number }>,
  id: string,
  name: string,
  quantity: number,
  code: string | null = null
) {
  if (!id) return;
  const previous = target.get(id);
  target.set(id, { code: previous?.code ?? code, name: previous?.name || name || id, quantity: (previous?.quantity ?? 0) + quantity });
}

function addAmount(
  target: Map<string, { name: string; salesAmountCents: number }>,
  id: string,
  name: string,
  salesAmountCents: number
) {
  if (!id) return;
  const previous = target.get(id);
  target.set(id, { name: previous?.name || name || id, salesAmountCents: (previous?.salesAmountCents ?? 0) + salesAmountCents });
}

async function dynamicGoodsSales(
  db: StagingDatabase,
  input: { dateFrom: string; dateTo: string; groupBy: string; goodsId: string }
) {
  const filters = {
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    granularity: 'total',
    ...(input.goodsId ? { salesUnitId: input.goodsId } : {})
  };
  const amountData = await getSalesDataWorkspaceAmounts(db, filters);
  const quantities = new Map<string, { code: string | null; name: string; quantity: number }>();
  const amounts = new Map<string, { name: string; salesAmountCents: number }>();

  if (input.groupBy === 'goods') {
    const rows = await listOutboundDashboardSku(db, filters);
    for (const row of rows) addQuantity(
      quantities,
      text(row.salesUnitId),
      text(row.salesUnitName) || text(row.salesUnitCode),
      Number(row.quantity),
      text(row.salesUnitCode) || null
    );
    for (const row of amountData.dimensions.salesUnits as AmountDimensionRow[]) {
      addAmount(amounts, row.id, row.name, row.salesAmountCents);
    }
  } else if (input.groupBy === 'warehouse') {
    const rows = await listOutboundDashboardWarehouse(db, filters);
    for (const row of rows) addQuantity(quantities, row.warehouseId, row.warehouseName, Number(row.quantity));
    for (const row of amountData.dimensions.warehouses as AmountDimensionRow[]) {
      addAmount(amounts, row.id, row.name, row.salesAmountCents);
    }
  } else {
    const shopSkuRows = await listOutboundDashboardShopSku(db, filters);
    const shopRows = amountData.dimensions.shops as AmountDimensionRow[];
    const shopIds = Array.from(new Set([
      ...shopSkuRows.map((row) => text(row.shopId)),
      ...shopRows.map((row) => row.id)
    ].filter(Boolean)));
    const shopMetadataRows = shopIds.length === 0 ? [] : await db.database.prepare(`SELECT id, platform, shop, data_json
      FROM platform_shops WHERE id IN (${shopIds.map(() => '?').join(', ')})`).all(...shopIds) as Array<{
        id: string; platform: string; shop: string; data_json: string;
      }>;
    const shopMetadata = new Map(shopMetadataRows.map((row) => [row.id, {
      platform: text(row.platform) || '未分类平台',
      shop: text(row.shop) || row.id,
      shopType: text(parseObject(row.data_json).shopType) || 'unclassified'
    }]));
    const identity = (shopId: string, fallbackName: string, fallbackPlatform = '') => {
      const metadata = shopMetadata.get(shopId);
      if (input.groupBy === 'shop') return { id: shopId, name: metadata?.shop || fallbackName || shopId };
      if (input.groupBy === 'platform') {
        const platform = metadata?.platform || fallbackPlatform || '未分类平台';
        return { id: platform, name: platform };
      }
      const shopType = metadata?.shopType || 'unclassified';
      return {
        id: shopType,
        name: shopType === 'dealer' ? '经销商店铺' : shopType === 'self_operated' ? '自营店铺' : '未分类店铺'
      };
    };
    for (const row of shopSkuRows) {
      const group = identity(text(row.shopId), text(row.shop), text(row.platform));
      addQuantity(quantities, group.id, group.name, Number(row.quantity));
    }
    for (const row of shopRows) {
      const group = identity(row.id, row.name);
      addAmount(amounts, group.id, group.name, row.salesAmountCents);
    }
  }

  return {
    rows: mergeDynamicRows(quantities, amounts),
    quality: {
      amountMissingRows: amountData.summary.amountMissingRows,
      amountConflictRows: amountData.summary.amountIdentityConflict,
      unattributedSalesAmountCents: Math.max(0, amountData.summary.salesAmountCents
        - Array.from(amounts.values()).reduce((sum, row) => sum + row.salesAmountCents, 0))
    }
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
  const goodsId = text(query.goodsId);
  const result = await listNetSalesDimensions(db, {
    dateFrom,
    dateTo,
    dimension,
    sku: goodsId || undefined,
    page: query.page,
    pageSize: query.pageSize,
    sortBy: query.sortBy,
    sortDirection: query.sortDirection
  });
  if (result.total === 0) {
    const dynamic = await dynamicGoodsSales(db, { dateFrom, dateTo, groupBy, goodsId });
    const supportedSorts = new Set(['grossSalesCents', 'grossQuantity', 'netSalesCents', 'netQuantity']);
    const sortBy = supportedSorts.has(text(query.sortBy)) ? text(query.sortBy) : 'netSalesCents';
    const direction = text(query.sortDirection) === 'asc' ? 1 : -1;
    const valueForSort = (row: DynamicRow) => sortBy.includes('Quantity') ? row.quantity : row.salesAmountCents ?? -1;
    dynamic.rows.sort((left, right) => direction * (valueForSort(left) - valueForSort(right)) || left.name.localeCompare(right.name, 'zh-CN'));
    const page = positiveInteger(query.page, 1, Number.MAX_SAFE_INTEGER);
    const pageSize = positiveInteger(query.pageSize, 20, 100);
    const rows = dynamic.rows.slice((page - 1) * pageSize, page * pageSize).map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      groupBy,
      grossQuantity: row.quantity,
      returnedQuantity: 0,
      netQuantity: row.quantity,
      grossSalesCents: row.salesAmountCents,
      confirmedRefundCents: 0,
      netSalesCents: row.salesAmountCents,
      salesAmountStatus: row.salesAmountCents === null ? 'not_configured' : 'configured',
      salesAmountMessage: row.salesAmountCents === null ? '没有配置' : null
    }));
    return {
      metricBasis: 'current_dynamic_sales',
      basisReason: '查询范围内没有正式过账销售，已使用当前有效的仓库出库数量与最新导入销售金额。',
      period: { dateFrom, dateTo },
      groupBy,
      goodsId: goodsId || null,
      dataQuality: dynamic.quality,
      rows,
      pagination: pagination(dynamic.rows.length, page, pageSize, rows.length)
    };
  }
  const rows = result.rows.map((row) => ({
    id: row.key,
    code: row.code ?? null,
    name: row.label,
    groupBy,
    grossQuantity: row.grossQuantity,
    returnedQuantity: row.returnedQuantity,
    netQuantity: row.netQuantity,
    grossSalesCents: row.grossSalesCents,
    confirmedRefundCents: row.confirmedRefundCents,
    netSalesCents: row.netSalesCents
  }));
  return {
    metricBasis: 'formal_posted_sales',
    basisReason: '查询范围内存在正式过账销售，已采用正式过账口径。',
    period: { dateFrom, dateTo },
    groupBy,
    goodsId: goodsId || null,
    rows,
    pagination: pagination(result.total, result.page, result.pageSize, rows.length)
  };
}
