import writeExcelFile from 'write-excel-file/node';
import type { StagingDatabase } from '../db/connection.js';
import { listOutboundDashboardLines } from './outboundImport.js';
import { WorkflowError } from './trialWorkflows.js';

// The confirmed active line ledger is the durable monthly merge. Reuse its
// identity/upsert and month-lock rules instead of maintaining a second ledger.
export async function listOutboundMonthlyData(db: StagingDatabase, page = 1) {
  const result = await db.query(`WITH months AS (
    SELECT line.warehouse_id, COALESCE(warehouse.name, line.warehouse_id) AS warehouse_name,
      LEFT(line.outbound_date, 7) AS month, COUNT(*)::integer AS row_count,
      SUM(line.quantity) AS total_quantity, MAX(batch.posted_at) AS last_confirmed_at
    FROM warehouse_outbound_lines line
    JOIN warehouse_outbound_import_batches batch ON batch.id = line.batch_id
    LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
    WHERE line.status = 'active' AND batch.status IN ('confirmed', 'replaced')
    GROUP BY line.warehouse_id, warehouse.name, LEFT(line.outbound_date, 7)
  ), totals AS (SELECT COUNT(*)::integer AS total FROM months)
  SELECT totals.total, selected.* FROM totals LEFT JOIN LATERAL (
    SELECT * FROM months ORDER BY month DESC, warehouse_id LIMIT 20 OFFSET $1
  ) selected ON true`, [(page - 1) * 20]);
  return {
    months: result.rows.filter((row) => row.warehouse_id != null).map((row) => ({
      warehouseId: String(row.warehouse_id),
      warehouseName: String(row.warehouse_name),
      month: String(row.month),
      rowCount: Number(row.row_count),
      totalQuantity: Number(row.total_quantity),
      lastConfirmedAt: row.last_confirmed_at == null ? null : String(row.last_confirmed_at)
    })),
    total: Number(result.rows[0]?.total ?? 0)
  };
}

export async function buildOutboundMonthlyDataWorkbook(db: StagingDatabase, warehouseId: string, month: string, canViewAmounts: boolean) {
  if (!warehouseId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new WorkflowError(422, 'OUTBOUND_MONTHLY_DATA_SCOPE_INVALID', '请选择有效的仓库和月份。');
  }
  const end = new Date(`${month}-01T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  const result = await listOutboundDashboardLines(db, {
    warehouseId, dateFrom: `${month}-01`, dateTo: end.toISOString().slice(0, 10)
  }, {
    canViewSourceValues: false,
    canViewQuoteAmounts: canViewAmounts,
    canViewCost: false,
    canViewPrice: false,
    canViewProfit: false
  }, { allRows: true, maxRows: 50_000, confirmedOnly: true });
  if (result.rows.length === 0) throw new WorkflowError(404, 'OUTBOUND_MONTHLY_DATA_EMPTY', '该仓库月份尚无已确认的出库数据。');
  const header = ['出库日期', '仓库', '系统单号', '明细子单号', '货品编号', '货品名称', '店铺', '平台', '订单号', '出库单号', '快递单号', '数量'];
  if (canViewAmounts) header.push('包裹金额（不可逐行求和）', '导入分配金额', '金额状态');
  header.push('来源文件', '导入编号');
  const amount = (value: unknown): string | number => Number.isSafeInteger(value) ? Number(value) / 100 : '';
  const amountLabels: Record<string, string> = { included: '已计入', package_shared: '包裹计入一次', conflict: '待处理冲突', missing: '缺少金额' };
  const data = result.rows.map((row) => {
    const values: Array<string | number> = [
      row.outboundDate, row.warehouseName, row.systemOrderNo, row.sourceSubOrderNo,
      row.sourceSkuCode || row.salesUnitCode, row.sourceProductName || row.salesUnitName,
      row.shopName, row.shopPlatform, row.orderNo, row.sourceDocumentNo, row.expressNo, row.quantity
    ];
    if (canViewAmounts) values.push(amount(row.amountCents), amount(row.importedAllocationCents), amountLabels[row.amountStatus ?? 'missing'] ?? '待确认');
    values.push(row.sourceFilename || '', row.batchId);
    return values;
  });
  return writeExcelFile([header, ...data], { sheet: '已确认月度数据', columns: header.map(() => ({ width: 24 })) }).toBuffer();
}
