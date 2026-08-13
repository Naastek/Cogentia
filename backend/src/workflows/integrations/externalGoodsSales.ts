import type { StagingDatabase } from '../../db/connection.js';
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
  return {
    metricBasis: 'formal_posted_sales',
    period: { dateFrom, dateTo },
    groupBy,
    goodsId: goodsId || null,
    rows: result.rows.map((row) => ({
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
    })),
    pagination: { total: result.total, page: result.page, pageSize: result.pageSize }
  };
}
