import type { StagingDatabase } from '../../db/connection.js';
import {
  getOutboundDashboardSummary,
  getSalesDataWorkspaceAmounts,
  listOutboundDashboardSku,
  listOutboundDashboardWarehouse
} from '../outboundImport.js';

export class ExternalSalesMetricsError extends Error {
  constructor(readonly code: string, readonly publicMessage: string) {
    super(code);
  }
}

function isoCalendarDate(value: unknown) {
  if (typeof value !== 'string') return '';
  const normalized = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === normalized ? normalized : '';
}

function inclusiveDays(dateFrom: string, dateTo: string) {
  return Math.floor((Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / 86_400_000) + 1;
}

export async function getExternalSalesMetrics(db: StagingDatabase, query: Record<string, unknown>) {
  const dateFrom = isoCalendarDate(query.dateFrom ?? query.date_from);
  const dateTo = isoCalendarDate(query.dateTo ?? query.date_to);
  const granularity = query.granularity === 'month' ? 'month' : query.granularity === 'day' ? 'day' : '';
  if (!dateFrom || !dateTo || dateFrom > dateTo) {
    throw new ExternalSalesMetricsError('EXTERNAL_SALES_DATE_RANGE_INVALID', '必须提供有效的 dateFrom 和 dateTo，格式为 YYYY-MM-DD。');
  }
  if (inclusiveDays(dateFrom, dateTo) > 366) {
    throw new ExternalSalesMetricsError('EXTERNAL_SALES_DATE_RANGE_TOO_LARGE', '单次查询范围不能超过 366 天。');
  }
  if (!granularity) {
    throw new ExternalSalesMetricsError('EXTERNAL_SALES_GRANULARITY_INVALID', 'granularity 只能是 day 或 month。');
  }

  const filters = { dateFrom, dateTo, granularity };
  const [summary, amountData, quantityRows, warehouseRows] = await Promise.all([
    getOutboundDashboardSummary(db, filters),
    getSalesDataWorkspaceAmounts(db, filters),
    listOutboundDashboardSku(db, filters),
    listOutboundDashboardWarehouse(db, filters)
  ]);
  const quantityByPeriod = new Map<string, { periodEnd: string; outboundQuantity: number }>();
  for (const row of quantityRows as Array<Record<string, unknown>>) {
    const periodStart = String(row.periodStart ?? '');
    if (!periodStart) continue;
    const previous = quantityByPeriod.get(periodStart);
    quantityByPeriod.set(periodStart, {
      periodEnd: String(row.periodEnd ?? periodStart),
      outboundQuantity: (previous?.outboundQuantity ?? 0) + Number(row.quantity ?? 0)
    });
  }
  const amountByPeriod = new Map(amountData.trend.map((row) => [row.periodStart, row]));
  const periodStarts = Array.from(new Set([...quantityByPeriod.keys(), ...amountByPeriod.keys()])).sort();
  const configuredAmountByWarehouse = new Map<string, number>();
  for (const row of amountData.dimensions.warehouses) {
    configuredAmountByWarehouse.set(row.id, (configuredAmountByWarehouse.get(row.id) ?? 0) + row.salesAmountCents);
  }
  const amountComplete = amountData.summary.amountMissingRows === 0 && amountData.summary.amountIdentityConflict === 0;

  return {
    metricBasis: {
      outboundQuantity: 'confirmed_warehouse_outbound',
      salesAmount: 'active_imported_amount_snapshots'
    },
    period: { dateFrom, dateTo },
    granularity,
    coverage: {
      warehouseScope: 'all',
      completeness: amountComplete ? 'complete' : 'partial',
      warehouseCount: warehouseRows.length,
      warehouses: warehouseRows.map((row) => ({
        id: row.warehouseId,
        name: row.warehouseName,
        outboundQuantity: row.quantity,
        configuredSalesAmountCents: configuredAmountByWarehouse.get(row.warehouseId) ?? null
      }))
    },
    summary: {
      outboundQuantity: summary.totalQuantity,
      salesAmountCents: amountData.summary.salesAmountCents,
      amountMissingRows: amountData.summary.amountMissingRows,
      amountConflictRows: amountData.summary.amountIdentityConflict
    },
    trend: periodStarts.map((periodStart) => ({
      periodStart,
      periodEnd: quantityByPeriod.get(periodStart)?.periodEnd ?? amountByPeriod.get(periodStart)?.periodEnd ?? periodStart,
      outboundQuantity: quantityByPeriod.get(periodStart)?.outboundQuantity ?? 0,
      salesAmountCents: amountByPeriod.get(periodStart)?.salesAmountCents ?? 0
    }))
  };
}
