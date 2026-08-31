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

function inclusiveMonths(dateFrom: string, dateTo: string) {
  const result: string[] = [];
  const cursor = new Date(`${dateFrom.slice(0, 7)}-01T00:00:00Z`);
  const last = dateTo.slice(0, 7);
  while (cursor.toISOString().slice(0, 7) <= last) {
    result.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return result;
}

function record(value: unknown) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function calendarMonthEnd(month: string) {
  const next = new Date(`${month}-01T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  next.setUTCDate(0);
  return next.toISOString().slice(0, 10);
}

function authoritativeCoveredMonths(dataJson: unknown, expectedMonths: string[]) {
  const summary = record(record(dataJson).summary);
  const writeMode = String(summary.writeMode ?? '');
  const importScope = record(summary.importScope);
  let start = String(importScope.start ?? '');
  let end = String(importScope.end ?? '');
  if (writeMode === 'replace_month') {
    const month = String(summary.settlementMonth ?? '');
    if (!/^\d{4}-\d{2}$/.test(month)) return [];
    start ||= `${month}-01`;
    end ||= calendarMonthEnd(month);
  } else if (writeMode !== 'replace_scope') {
    return [];
  }
  if (!isoCalendarDate(start) || !isoCalendarDate(end) || start > end) return [];
  return expectedMonths.filter((month) => start <= `${month}-01` && end >= calendarMonthEnd(month));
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
  const [summary, amountData, quantityRows, warehouseRows, activeWarehouses, sourceMonthRows, confirmedBatches] = await Promise.all([
    getOutboundDashboardSummary(db, filters),
    getSalesDataWorkspaceAmounts(db, filters),
    listOutboundDashboardSku(db, filters),
    listOutboundDashboardWarehouse(db, filters),
    db.database.prepare(`SELECT id, name
      FROM warehouses
      WHERE status IN ('active', '启用')
      ORDER BY name, id`).all() as Promise<Array<{ id: string; name: string }>>,
    db.database.prepare(`SELECT warehouse_id, SUBSTR(outbound_date, 1, 7) AS source_month
      FROM warehouse_outbound_lines
      WHERE status = 'active' AND outbound_date BETWEEN ? AND ?
      GROUP BY warehouse_id, SUBSTR(outbound_date, 1, 7)
      ORDER BY warehouse_id, source_month`).all(dateFrom, dateTo) as Promise<Array<{ warehouse_id: string; source_month: string }>>,
    db.database.prepare(`SELECT warehouse_id, data_json
      FROM warehouse_outbound_import_batches
      WHERE status = 'confirmed'
      ORDER BY posted_at, id`).all() as Promise<Array<{ warehouse_id: string; data_json: unknown }>>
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
  const warehouseById = new Map(warehouseRows.map((row) => [row.warehouseId, row]));
  const expectedMonths = inclusiveMonths(dateFrom, dateTo);
  const sourceMonthsByWarehouse = new Map<string, Set<string>>();
  for (const row of sourceMonthRows) {
    const months = sourceMonthsByWarehouse.get(row.warehouse_id) ?? new Set<string>();
    months.add(row.source_month);
    sourceMonthsByWarehouse.set(row.warehouse_id, months);
  }
  const coveredMonthsByWarehouse = new Map<string, Set<string>>();
  for (const batch of confirmedBatches) {
    const months = coveredMonthsByWarehouse.get(batch.warehouse_id) ?? new Set<string>();
    for (const month of authoritativeCoveredMonths(batch.data_json, expectedMonths)) months.add(month);
    coveredMonthsByWarehouse.set(batch.warehouse_id, months);
  }
  // Source completeness is evidence based: an incremental import or the mere
  // presence of one row in a month cannot prove that the rest of that month was loaded.
  // Only a confirmed replacement whose declared scope covers the full month counts.
  const sourceComplete = activeWarehouses.every((warehouse) => {
    const covered = coveredMonthsByWarehouse.get(warehouse.id) ?? new Set<string>();
    return expectedMonths.every((month) => covered.has(month));
  });

  return {
    metricBasis: {
      outboundQuantity: 'confirmed_warehouse_outbound',
      salesAmount: 'active_imported_amount_snapshots'
    },
    period: { dateFrom, dateTo },
    granularity,
    coverage: {
      warehouseScope: 'all',
      completeness: amountComplete && sourceComplete ? 'complete' : 'partial',
      amountCompleteness: amountComplete ? 'complete' : 'partial',
      sourceCompleteness: sourceComplete ? 'complete' : 'partial',
      aggregation: {
        coverageStatusEffect: 'does_not_change_aggregation',
        outboundQuantity: {
          input: 'confirmed_warehouse_outbound',
          coverageStatusEffect: 'none'
        },
        salesAmount: {
          input: 'resolved_active_imported_amount_contributions',
          coverageStatusEffect: 'none',
          unresolvedSourceRowCounts: {
            missingAmount: amountData.summary.amountMissingRows,
            identityConflict: amountData.summary.amountIdentityConflict
          }
        }
      },
      warehouseCount: activeWarehouses.length,
      warehouses: activeWarehouses.map((warehouse) => {
        const source = warehouseById.get(warehouse.id);
        const observedMonths = sourceMonthsByWarehouse.get(warehouse.id) ?? new Set<string>();
        const coveredMonths = coveredMonthsByWarehouse.get(warehouse.id) ?? new Set<string>();
        const allMonthsCovered = expectedMonths.every((month) => coveredMonths.has(month));
        return {
          id: warehouse.id,
          name: warehouse.name,
          outboundQuantity: source ? source.quantity : 0,
          configuredSalesAmountCents: source ? configuredAmountByWarehouse.get(warehouse.id) ?? null : null,
          sourceDataStatus: allMonthsCovered
            ? 'covered'
            : observedMonths.size === 0 && coveredMonths.size === 0
              ? 'no_source_rows'
              : coveredMonths.size === 0 ? 'observed_only' : 'partial_month_coverage',
          coveredMonths: Array.from(coveredMonths).sort(),
          observedMonths: Array.from(observedMonths).sort(),
          expectedMonths
        };
      })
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
