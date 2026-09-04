import { createHash } from 'node:crypto';
import type { StagingDatabase } from '../db/connection.js';
import { normalizeOutboundAmountIdentity, outboundPackageIdentity } from './outboundAmountIdentity.js';
import { WorkflowError } from './trialWorkflows.js';

type BasisRow = {
    id: string;
    warehouse_id: string;
    shop_id: string | null;
    order_no: string | null;
    express_no: string | null;
    outbound_date: string;
    maintained: boolean;
    basis: unknown;
};

async function snapshot(db: StagingDatabase, warehouseId: string, months: string[]) {
    // The EXISTS gate avoids reading a month's lines when nobody has reconciled
    // them. Project only financial basis, never the potentially huge sourceValues.
    const result = await db.query<BasisRow>(`SELECT line.id, line.warehouse_id, line.shop_id,
        line.order_no, line.express_no, line.outbound_date,
        EXISTS (SELECT 1 FROM outbound_line_remarks remark WHERE remark.line_id = line.id) AS maintained,
        jsonb_build_array(line.id, line.sales_unit_id, line.shop_id, line.quantity,
            line.system_order_no, line.source_sub_order_no, line.source_sku_code,
            line.order_no, line.express_no, line.outbound_date, line.paid_date,
            line.data_json->'sourceAmountCents', line.data_json->'sourceAmountDecimal',
            line.data_json->'sourceAmountField', line.data_json->'amountGranularity') AS basis
      FROM warehouse_outbound_lines line
      WHERE line.warehouse_id = $1 AND line.status = 'active'
        AND LEFT(line.outbound_date, 7) = ANY($2::text[])
        AND EXISTS (
            SELECT 1 FROM outbound_line_remarks remark
            JOIN warehouse_outbound_lines reviewed ON reviewed.id = remark.line_id
            WHERE reviewed.warehouse_id = $1 AND reviewed.status = 'active'
                AND LEFT(reviewed.outbound_date, 7) = ANY($2::text[])
        )`, [warehouseId, months]);
    const groups = new Map<string, BasisRow[]>();
    const groupFor = (row: BasisRow) => row.shop_id && normalizeOutboundAmountIdentity(row.order_no)
        && normalizeOutboundAmountIdentity(row.express_no)
        ? outboundPackageIdentity({ warehouseId: row.warehouse_id, shopId: row.shop_id,
            orderNo: row.order_no, expressNo: row.express_no, settlementMonth: row.outbound_date.slice(0, 7) })
        : `line:${row.id}`;
    for (const row of result.rows) {
        const key = groupFor(row);
        const group = groups.get(key);
        if (group) group.push(row);
        else groups.set(key, [row]);
    }
    const protectedBasis = new Map<string, string>();
    for (const group of groups.values()) {
        const maintained = group.filter((row) => row.maintained);
        if (maintained.length === 0) continue;
        // A new peer may change the carrier/allocation even when the reviewed
        // row itself is untouched. Raw ordering keys are part of that basis.
        const digest = createHash('sha256').update(JSON.stringify(
            group.sort((left, right) => left.id.localeCompare(right.id)).map((row) => row.basis)
        )).digest('hex');
        for (const row of maintained) protectedBasis.set(row.id, digest);
    }
    return protectedBasis;
}

/** Caller must hold the warehouse and all old/new settlement-month locks and
 * run this inside the import transaction, so a rejection rolls back every write. */
export async function preserveOutboundReconciliationDuring<T>(
    db: StagingDatabase, warehouseId: string, months: string[], write: () => Promise<T>
): Promise<T> {
    const before = await snapshot(db, warehouseId, months);
    const result = await write();
    if (before.size === 0) return result;
    const after = await snapshot(db, warehouseId, months);
    const changed = [...before].filter(([id, basis]) => after.get(id) !== basis).length;
    if (changed > 0) {
        throw new WorkflowError(409, 'OUTBOUND_IMPORT_RECONCILIATION_BASIS_CHANGED',
            '本次导入会改变已人工对账明细或同包裹的数量、金额、日期或归属，已取消整批写入。请先核对源文件，保留已对账数据的原有依据。',
            { remarkCount: changed });
    }
    return result;
}
