import { getSalesMonthClosePreflight } from './salesAttribution.js';
import { randomUUID } from 'node:crypto';
import type { StagingDatabase } from '../db/connection.js';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import { normalizeLookupValue } from './warehouseShopResolution.js';
import { captureOutboundReconciliationSnapshot } from './outboundImport.js';
import { WorkflowError } from './trialWorkflows.js';
import { reaggregateShopMappingCorrection } from './salesData/shopMappingCorrection.js';
import type { SalesOrderKey } from './salesData/reconciliation.js';

type Assignment = { normalizedSourceShopValue: string; shopId: string };
type Line = { id: string; shop_id: string | null; raw_shop_name: string; outbound_date: string; order_no: string | null; normalized_order_no: string | null; platform: string | null };

/** Runs in the mapping transaction, after the warehouse import lock is acquired.
 * Ordinary month writes remain locked; this is an audited identity correction. */
export async function correctWarehouseShopHistory(db: StagingDatabase, warehouseId: string, assignments: Assignment[], operator: string) {
    const targets = new Map(assignments.map((row) => [row.normalizedSourceShopValue, row.shopId]));
    const allLines = await db.database.prepare(`SELECT line.id, line.shop_id, line.raw_shop_name,
        line.outbound_date, line.order_no, line.normalized_order_no, shop.platform
        FROM warehouse_outbound_lines line LEFT JOIN platform_shops shop ON shop.id = line.shop_id
        WHERE line.warehouse_id = ? AND line.status = 'active'
          AND lower(regexp_replace(normalize(line.raw_shop_name, NFKC), '[[:space:]]+', '', 'g')) = ANY(?::text[])
        ORDER BY line.id`).all(warehouseId, [...targets.keys()]) as Line[];
    const lines = allLines.filter((line) => {
        const target = targets.get(normalizeLookupValue(line.raw_shop_name));
        return target && target !== line.shop_id;
    });
    if (!lines.length) return;
    const shops = await db.database.prepare('SELECT id, platform FROM platform_shops').all() as Array<{ id: string; platform: string }>;
    const platforms = new Map(shops.map((shop) => [shop.id, shop.platform]));
    const keyMap = new Map<string, SalesOrderKey>();
    for (const line of lines) {
        if (!line.order_no) continue;
        const newShopId = targets.get(normalizeLookupValue(line.raw_shop_name))!;
        for (const key of [{ platform: line.platform, shopId: line.shop_id, orderNo: line.order_no },
            { platform: platforms.get(newShopId), shopId: newShopId, orderNo: line.order_no }]) {
            if (key.platform && key.shopId) keyMap.set(`${key.platform}:${key.shopId}:${key.orderNo.normalize('NFKC').toLocaleLowerCase()}`, key as SalesOrderKey);
        }
    }
    const orders = [...keyMap.values()];
    const lockKeys = [...keyMap.keys()].map((key) => `sales-reconciliation:${key}`).sort();
    for (const key of lockKeys) await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
    // Include previously posted months: a source order may have a settlement month different from its outbound date.
    const monthSet = new Set(lines.map((line) => line.outbound_date.slice(0, 7)));
    if (orders.length) {
        const identities = JSON.stringify(orders.map((order) => ({ platform: order.platform, shop_id: order.shopId,
            normalized_order_no: order.orderNo.trim().normalize('NFKC').toLocaleLowerCase() })));
        const postedMonths = await db.query<{ month: string }>(`SELECT DISTINCT posted.settlement_month AS month
            FROM jsonb_to_recordset($1::jsonb) AS input(platform text, shop_id text, normalized_order_no text)
            JOIN staged_sales_orders staged ON staged.platform = input.platform AND staged.shop_id = input.shop_id
             AND (staged.normalized_order_no = input.normalized_order_no OR (staged.normalized_order_no IS NULL
               AND lower(normalize(btrim(staged.order_no), NFKC)) = input.normalized_order_no))
            JOIN posted_sales_lines posted ON posted.staged_order_id = staged.id`, [identities]);
        const sourceMonths = await db.query<{ month: string }>(`SELECT DISTINCT LEFT(source.data_json->>'paidDate', 7) AS month
            FROM jsonb_to_recordset($1::jsonb) AS input(platform text, shop_id text, normalized_order_no text)
            JOIN platform_orders source ON source.platform = input.platform AND source.shop_id = input.shop_id
             AND (source.normalized_order_no = input.normalized_order_no OR (source.normalized_order_no IS NULL
               AND lower(normalize(btrim(source.order_no), NFKC)) = input.normalized_order_no))
            WHERE source.status = 'active'`, [identities]);
        for (const row of [...postedMonths.rows, ...sourceMonths.rows]) if (/^\d{4}-\d{2}$/.test(row.month)) monthSet.add(row.month);
    }
    const months = [...monthSet].sort();
    for (const month of months) await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`settlement-month:${month}`]);
    const id = `WSC-${randomUUID()}`;
    const transaction = await db.query<{ id: string }>('SELECT txid_current()::text AS id');
    const originalSnapshots = await db.query(`SELECT * FROM outbound_reconciliation_month_snapshots WHERE settlement_month = ANY($1::text[]) FOR UPDATE`, [months]);
    const originalCloseBatches = await db.query(`SELECT * FROM month_close_batches WHERE settlement_month = ANY($1::text[]) FOR UPDATE`, [months]);
    const originalCloseSnapshots = await db.query(`SELECT * FROM month_close_snapshots WHERE settlement_month = ANY($1::text[]) FOR UPDATE`, [months]);
    const evidence = { transactionId: transaction.rows[0]!.id, orders, months,
        lines: lines.map((line) => ({ ...line, oldShopId: line.shop_id, newShopId: targets.get(normalizeLookupValue(line.raw_shop_name))! })),
        originalSnapshots: originalSnapshots.rows, originalCloseBatches: originalCloseBatches.rows, originalCloseSnapshots: originalCloseSnapshots.rows };
    await db.database.prepare('INSERT INTO warehouse_shop_corrections (id, warehouse_id, operator, data_json) VALUES (?, ?, ?, ?)')
        .run(id, warehouseId, operator, JSON.stringify(evidence));
    const transferredAttributions = new Set<string>();
    for (const line of lines) {
        const shopId = targets.get(normalizeLookupValue(line.raw_shop_name))!;
        // Transfer explicit salesperson attribution without guessing or overwriting a target attribution.
        const attributionKey = `${line.outbound_date.slice(0, 7)}:${line.shop_id}:${shopId}:${line.normalized_order_no}`;
        if (line.shop_id && line.normalized_order_no && !transferredAttributions.has(attributionKey)) {
            transferredAttributions.add(attributionKey);
            const month = line.outbound_date.slice(0, 7);
            const previous = await db.database.prepare(`SELECT * FROM sales_order_attributions
                WHERE settlement_month = ? AND shop_id = ? AND normalized_order_no = ? AND status = 'active' FOR UPDATE`)
                .get<Record<string, unknown>>(month, line.shop_id, line.normalized_order_no);
            const target = await db.database.prepare(`SELECT * FROM sales_order_attributions
                WHERE settlement_month = ? AND shop_id = ? AND normalized_order_no = ? FOR UPDATE`)
                .get<Record<string, unknown>>(month, shopId, line.normalized_order_no);
            if (previous && target && (target.status !== 'active' || target.attributed_user_id !== previous.attributed_user_id)) {
                throw new WorkflowError(409, 'SHOP_CORRECTION_ATTRIBUTION_CONFLICT', '目标店铺同一订单已有不同的销售归属，匹配未保存。请先核对订单归属。');
            }
            if (previous && !target) {
                const attributionId = `SOA-${randomUUID()}`;
                await db.query(`INSERT INTO sales_order_attributions
                    (id, settlement_month, shop_id, normalized_order_no, display_order_no, attributed_user_id,
                     attributed_user_name, attributed_user_role, version, status, change_reason, assigned_by, data_json)
                    SELECT $1, settlement_month, $2, normalized_order_no, display_order_no, attributed_user_id,
                     attributed_user_name, attributed_user_role, 1, status, '仓库店铺匹配纠正', $3,
                     data_json || jsonb_build_object('id',$1::text,'shopId',$2::text,'version',1,'correctionId',$4::text)
                    FROM sales_order_attributions WHERE id = $5`, [attributionId, shopId, operator, id, previous.id]);
            }
        }
        await db.database.prepare(`UPDATE warehouse_outbound_lines SET shop_id = ?,
            data_json = data_json || jsonb_build_object('shopId', ?::text, 'shopCorrectionId', ?::text)
            WHERE id = ?`).run(shopId, shopId, id, line.id);
    }
    await reaggregateShopMappingCorrection(db, id, orders, operator);
    for (const row of originalSnapshots.rows) {
        const month = String(row.settlement_month);
        await captureOutboundReconciliationSnapshot(db, month, id);
    }
    // Preserve the original close documents in the immutable correction record, retaining their locked state.
    for (const month of months) {
        const preflight = await getSalesMonthClosePreflight(db, month);
        for (const table of ['month_close_batches', 'month_close_snapshots']) {
            await db.query(`UPDATE ${table} SET data_json = data_json || jsonb_build_object('shopCorrectionId', $1::text,
                'shopCorrectedAt', CURRENT_TIMESTAMP, 'preflight', $3::jsonb, 'outboundReconciliation', COALESCE((SELECT jsonb_build_object(
                'version', snapshot_version, 'capturedAt', captured_at, 'factCount', jsonb_array_length(data_json->'facts'))
                FROM outbound_reconciliation_month_snapshots snapshot WHERE snapshot.settlement_month = ${table}.settlement_month), data_json->'outboundReconciliation'))
                WHERE settlement_month = $2 ${table === 'month_close_snapshots' ? "AND snapshot_type = 'month_close'" : ''}`, [id, month, JSON.stringify(preflight)]);
        }
    }
    await insertAuditLog(db, operator, '纠正仓库店铺历史归属', `仓库 ${warehouseId}`, { correctionId: id, warehouseId, lineCount: lines.length, months });
}
