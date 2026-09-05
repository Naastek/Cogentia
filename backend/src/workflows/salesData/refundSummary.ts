import type { StagingDatabase } from '../../db/connection.js';
import { confirmedRefundAmountsByOrder, listRefundWorkbenchFilteredOrders } from './refunds.js';

export interface RefundWorkbenchSummary {
    totalOrders: number;
    draftOrders: number;
    pendingOrders: number;
    confirmedOrders: number;
    reversedOrders: number;
    noRefundOrders: number;
    /** Present only for users with salesRefund.manage or quote.field.view. */
    originalAmountCents?: number;
    /** Present only for users with salesRefund.manage or quote.field.view. */
    confirmedRefundAmountCents?: number;
    /** Present only for users with salesRefund.manage or quote.field.view. */
    remainingRefundAmountCents?: number;
    amountMasked?: true;
}

function sumCents(values: number[], label: string) {
    let total = 0;
    for (const value of values) {
        if (!Number.isSafeInteger(value) || !Number.isSafeInteger(total + value)) {
            throw new RangeError(`${label}超出安全金额范围。`);
        }
        total += value;
    }
    return total;
}

/**
 * Returns an aggregate over the complete filtered order set. Pagination is deliberately
 * ignored: page/pageSize affect the workbench table only, never this summary.
 */
export async function getRefundWorkbenchSummary(db: StagingDatabase, query: Record<string, unknown>, canViewAmounts: boolean): Promise<RefundWorkbenchSummary> {
    if (db.database.isTransaction) {
        return await summarizeRefundWorkbench(db, query, canViewAmounts);
    }
    return await db.transaction(async (transaction) => {
        await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        return await summarizeRefundWorkbench(db, query, canViewAmounts);
    });
}

async function summarizeRefundWorkbench(db: StagingDatabase, query: Record<string, unknown>, canViewAmounts: boolean): Promise<RefundWorkbenchSummary> {
    const rows = await listRefundWorkbenchFilteredOrders(db, query);
    const summary: RefundWorkbenchSummary = {
        totalOrders: rows.length,
        draftOrders: rows.filter((row) => row.refundStatus === 'draft').length,
        pendingOrders: rows.filter((row) => row.refundStatus === 'pending').length,
        confirmedOrders: rows.filter((row) => row.refundStatus === 'confirmed').length,
        reversedOrders: rows.filter((row) => row.refundStatus === 'reversed').length,
        noRefundOrders: rows.filter((row) => row.refundStatus === 'none').length
    };
    if (!canViewAmounts) {
        return { ...summary, amountMasked: true };
    }
    const originalAmountCents = sumCents(rows.map((row) => row.originalAmountCents), '原销售金额');
    const confirmedRefundAmounts = await confirmedRefundAmountsByOrder(db, rows.map((row) => row.id));
    const confirmedRefundAmountCents = sumCents(rows.map((row) => confirmedRefundAmounts.get(row.id) ?? 0), '已确认退款金额');
    return {
        ...summary,
        originalAmountCents,
        confirmedRefundAmountCents,
        remainingRefundAmountCents: sumCents(rows.map((row) => Math.max(0, row.originalAmountCents - (confirmedRefundAmounts.get(row.id) ?? 0))), '可退款金额')
    };
}
