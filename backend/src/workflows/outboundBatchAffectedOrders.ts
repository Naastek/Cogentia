import type { StagingDatabase } from '../db/connection.js';

export type OutboundBatchAffectedOrder = {
    platform: string;
    shopId: string;
    orderNo: string;
};

const AFFECTED_ORDER_CHUNK_SIZE = 500;

function text(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizedOrderIdentity(value: unknown) {
    return text(value).normalize('NFKC').toLocaleLowerCase();
}

export function uniqueOutboundBatchAffectedOrders(rows: OutboundBatchAffectedOrder[]) {
    const orders = new Map<string, OutboundBatchAffectedOrder>();
    for (const row of rows) {
        const platform = text(row.platform);
        const shopId = text(row.shopId);
        const orderNo = text(row.orderNo);
        const normalizedOrderNo = normalizedOrderIdentity(orderNo);
        if (!platform || !shopId || !normalizedOrderNo) continue;
        orders.set(`${platform}\u001f${shopId}\u001f${normalizedOrderNo}`, { platform, shopId, orderNo });
    }
    return Array.from(orders.values()).sort((left, right) => left.platform.localeCompare(right.platform)
        || left.shopId.localeCompare(right.shopId)
        || left.orderNo.localeCompare(right.orderNo));
}

export async function persistOutboundBatchAffectedOrders(
    db: StagingDatabase,
    batchId: string,
    rows: OutboundBatchAffectedOrder[]
) {
    const uniqueRows = uniqueOutboundBatchAffectedOrders(rows);
    for (let offset = 0; offset < uniqueRows.length; offset += AFFECTED_ORDER_CHUNK_SIZE) {
        const chunk = uniqueRows.slice(offset, offset + AFFECTED_ORDER_CHUNK_SIZE).map((row) => ({
            ...row,
            normalizedOrderNo: normalizedOrderIdentity(row.orderNo)
        }));
        await db.query(`INSERT INTO warehouse_outbound_batch_affected_orders
          (batch_id, platform, shop_id, normalized_order_no, order_no)
          SELECT $1, entry ->> 'platform', entry ->> 'shopId', entry ->> 'normalizedOrderNo', entry ->> 'orderNo'
          FROM jsonb_array_elements($2::jsonb) AS entry
          ON CONFLICT (batch_id, platform, shop_id, normalized_order_no) DO UPDATE SET
            order_no = EXCLUDED.order_no`, [batchId, JSON.stringify(chunk)]);
    }
}

export async function listOutboundBatchAffectedOrders(db: StagingDatabase, batchId: string) {
    return await db.database.prepare(`SELECT platform, shop_id AS "shopId", order_no AS "orderNo"
      FROM warehouse_outbound_batch_affected_orders
      WHERE batch_id = ?
      ORDER BY platform, shop_id, normalized_order_no`).all(batchId) as OutboundBatchAffectedOrder[];
}
