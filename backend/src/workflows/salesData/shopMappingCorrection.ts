import type { StagingDatabase } from '../../db/connection.js';
import { reconcileSalesOrder, SalesReconciliationError, type SalesOrderKey, type SalesReconciliationOrder } from './reconciliation.js';

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function record(value: unknown): Record<string, unknown> {
  const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value;
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}

function identity(key: SalesOrderKey) {
  return `${text(key.platform)}\u001f${text(key.shopId)}\u001f${text(key.orderNo).normalize('NFKC').toLocaleLowerCase()}`;
}

function invalidLedger(): never {
  throw new SalesReconciliationError('SHOP_MAPPING_CORRECTION_LEDGER_INVALID', 409,
    '店铺历史归属纠正记录与本次订单不一致，请刷新后重新保存。');
}

/**
 * Reaggregate only the exact old/new order identities recorded by the mapping
 * correction in the current transaction. The caller owns warehouse, order and
 * settlement-month locks and must have already updated its outbound lines.
 */
export async function reaggregateShopMappingCorrection(
  db: StagingDatabase, correctionId: string, keys: SalesOrderKey[], operator: string
): Promise<SalesReconciliationOrder[]> {
  if (!db.database.isTransaction) {
    throw new SalesReconciliationError('SHOP_MAPPING_CORRECTION_TRANSACTION_REQUIRED', 409,
      '店铺历史归属纠正必须在同一事务中完成。');
  }
  const ledger = await db.database.prepare(`SELECT warehouse_id, data_json
    FROM warehouse_shop_corrections WHERE id = ? FOR UPDATE`).get(correctionId) as {
    warehouse_id: string;
    data_json: unknown;
  } | undefined;
  if (!ledger) invalidLedger();
  const data = record(ledger.data_json);
  const transaction = await db.query<{ id: string }>('SELECT txid_current()::text AS id');
  if (text(data.transactionId) !== transaction.rows[0]?.id) invalidLedger();
  const recordedOrders = Array.isArray(data.orders) ? data.orders.map(record) : [];
  const expected = recordedOrders.map((order): SalesOrderKey => ({
    platform: text(order.platform), shopId: text(order.shopId), orderNo: text(order.orderNo)
  }));
  const actual = keys.map((key) => ({ platform: text(key.platform), shopId: text(key.shopId), orderNo: text(key.orderNo) }));
  const expectedIds = expected.map(identity).sort();
  const actualIds = actual.map(identity).sort();
  if (expected.some((key) => !key.platform || !key.shopId || !key.orderNo) ||
      actual.some((key) => !key.platform || !key.shopId || !key.orderNo) ||
      expectedIds.length !== actualIds.length || new Set(expectedIds).size !== expectedIds.length ||
      expectedIds.some((id, index) => id !== actualIds[index])) invalidLedger();
  if (!Array.isArray(data.lines) || (expected.length > 0 && data.lines.length === 0)) invalidLedger();
  const changedLines = data.lines.map(record);
  const changedIds = changedLines.map((line) => text(line.id));
  if (changedLines.some((line) => !text(line.id) || !text(line.newShopId)) ||
      new Set(changedIds).size !== changedIds.length) invalidLedger();
  if (changedIds.length > 0) {
    const currentLines = await db.query<{ id: string; warehouse_id: string; shop_id: string | null; order_no: string | null; status: string }>(
      'SELECT id, warehouse_id, shop_id, order_no, status FROM warehouse_outbound_lines WHERE id = ANY($1::text[])', [changedIds]
    );
    const byId = new Map(currentLines.rows.map((line) => [line.id, line]));
    if (currentLines.rows.length !== changedIds.length || changedLines.some((changed) => {
      const current = byId.get(text(changed.id));
      return !current || current.warehouse_id !== ledger.warehouse_id || current.shop_id !== text(changed.newShopId);
    })) invalidLedger();
    const changedShopIds = [...new Set(changedLines.flatMap((line) => [text(line.oldShopId), text(line.newShopId)]).filter(Boolean))];
    const shopRows = await db.query<{ id: string; platform: string }>(
      'SELECT id, platform FROM platform_shops WHERE id = ANY($1::text[])', [changedShopIds]
    );
    const platforms = new Map(shopRows.rows.map((row) => [row.id, row.platform]));
    const derived = new Set<string>();
    for (const changed of changedLines) {
      const current = byId.get(text(changed.id))!;
      if (current.status !== 'active' || !text(current.order_no)) continue;
      for (const shopId of [text(changed.oldShopId), text(changed.newShopId)]) {
        const platform = platforms.get(shopId);
        if (platform) derived.add(identity({ platform, shopId, orderNo: current.order_no! }));
      }
    }
    if (derived.size !== expectedIds.length || expectedIds.some((id) => !derived.has(id))) invalidLedger();
  }

  // A posted-line replacement would orphan refund records, even if the refund
  // is still a draft. Fail the outer mapping transaction before any re-posting.
  for (const key of actual) {
    const normalizedOrderNo = text(key.orderNo).normalize('NFKC').toLocaleLowerCase();
    const refunds = await db.database.prepare(`SELECT staged.order_no
      FROM staged_sales_orders staged
      JOIN posted_sales_lines posted ON posted.staged_order_id = staged.id AND posted.status = 'active'
      WHERE staged.platform = ? AND staged.shop_id = ?
        AND (staged.normalized_order_no = ? OR staged.normalized_order_no IS NULL)
        AND (EXISTS (SELECT 1 FROM sales_refund_records refund WHERE refund.posted_order_id = staged.id)
          OR EXISTS (SELECT 1 FROM sales_refund_lines refund_line WHERE refund_line.posted_sales_line_id = posted.id))
      `).all(key.platform, key.shopId, normalizedOrderNo) as Array<{ order_no: string }>;
    if (refunds.some((row) => text(row.order_no).normalize('NFKC').toLocaleLowerCase() === normalizedOrderNo)) {
      throw new SalesReconciliationError('SHOP_MAPPING_CORRECTION_REFUND_CONFLICT', 409,
        '受影响的销售订单已有退款关联，不能自动改配店铺；请先处理该订单的退款关联。');
    }
  }

  const results: SalesReconciliationOrder[] = [];
  for (const key of actual.sort((left, right) => identity(left).localeCompare(identity(right)))) {
    results.push(await reconcileSalesOrder(db, key, { name: operator }, {
      reaggregatePostedSources: true,
      shopMappingCorrectionId: correctionId
    }));
  }
  return results;
}
