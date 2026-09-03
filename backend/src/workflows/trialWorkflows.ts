import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import type { StagingDatabase } from '../db/connection.js';
import { loadOwnerResolutionContext, materializeImportedSalesOrders, resolveOwnerForImportRowFromContext } from './salesOperations.js';
import { getSalesMonthClosePreflight } from './salesAttribution.js';
function json(value: unknown) {
    return JSON.stringify(value);
}
function parseJson<T>(value: unknown): T {
    return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}
function nowIso() {
    return new Date().toISOString();
}
function text(value: unknown, fallback = '') {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}
function optionalImportNumber(value: unknown) {
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
        return undefined;
    }
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}
function settlementMonthValue(row: Record<string, unknown>, fallback: string) {
    const explicit = text(row.settlement_month ?? row.settlementMonth);
    const orderDate = text(row.order_date ?? row.orderDate);
    const month = explicit || (/^\d{4}-\d{2}-\d{2}$/.test(orderDate) ? orderDate.slice(0, 7) : fallback);
    return isValidSettlementMonth(month) ? month : '';
}
export class WorkflowError extends Error {
    constructor(public readonly statusCode: number, public readonly code: string, public readonly publicMessage: string, public readonly details?: unknown) {
        super(publicMessage);
    }
}
function fail(statusCode: number, code: string, publicMessage: string): never {
    throw new WorkflowError(statusCode, code, publicMessage);
}
async function withTransaction<T>(db: StagingDatabase, work: () => Promise<T>): Promise<T> {
    return db.transaction(async () => work());
}
function isValidSettlementMonth(month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) {
        return false;
    }
    const monthNumber = Number(month.slice(5, 7));
    return monthNumber >= 1 && monthNumber <= 12;
}
function requireSettlementMonth(value: unknown, fallback = new Date().toISOString().slice(0, 7)) {
    const settlementMonth = text(value, fallback);
    if (!isValidSettlementMonth(settlementMonth)) {
        fail(400, 'INVALID_SETTLEMENT_MONTH', '结算月份必须是有效的 YYYY-MM。');
    }
    return settlementMonth;
}
function requireExplicitSettlementMonth(value: unknown) {
    if (typeof value !== 'string') {
        fail(400, 'INVALID_SETTLEMENT_MONTH', '结算月份必须是有效的 YYYY-MM。');
    }
    const settlementMonth = value.trim();
    if (!settlementMonth || !isValidSettlementMonth(settlementMonth)) {
        fail(400, 'INVALID_SETTLEMENT_MONTH', '结算月份必须是有效的 YYYY-MM。');
    }
    return settlementMonth;
}
function strictNumberValue(value: unknown, label: string, options: {
    min?: number;
    max?: number;
    fallback?: number;
} = {}) {
    const empty = value === undefined || value === null || (typeof value === 'string' && !value.trim());
    if (empty && options.fallback === undefined) {
        fail(400, 'INVALID_NUMERIC_VALUE', `${label}必须是有效数字。`);
    }
    const parsed = empty && options.fallback !== undefined
        ? options.fallback
        : typeof value === 'number'
            ? value
            : typeof value === 'string'
                ? Number(value.trim())
                : Number.NaN;
    if (!Number.isFinite(parsed)) {
        fail(400, 'INVALID_NUMERIC_VALUE', `${label}必须是有效数字。`);
    }
    if (options.min !== undefined && parsed < options.min) {
        fail(400, 'INVALID_NUMERIC_VALUE', `${label}不能小于 ${options.min}。`);
    }
    if (options.max !== undefined && parsed > options.max) {
        fail(400, 'INVALID_NUMERIC_VALUE', `${label}不能大于 ${options.max}。`);
    }
    return parsed;
}
export async function isSettlementMonthLocked(db: StagingDatabase, settlementMonth: string) {
    const row = await db.database
        .prepare(`SELECT (
         EXISTS(SELECT 1 FROM month_close_batches WHERE settlement_month = ? AND locked = 1)
         OR EXISTS(SELECT 1 FROM month_close_snapshots WHERE settlement_month = ? AND snapshot_type = 'month_close' AND locked = 1)
       ) AS locked`)
        .get(settlementMonth, settlementMonth) as {
        locked: boolean;
    } | undefined;
    return Boolean(row?.locked);
}
async function assertSettlementMonthOpen(db: StagingDatabase, settlementMonth: string) {
    const normalizedSettlementMonth = requireSettlementMonth(settlementMonth);
    if (await isSettlementMonthLocked(db, normalizedSettlementMonth)) {
        fail(409, 'SETTLEMENT_MONTH_LOCKED', `结算月份 ${normalizedSettlementMonth} 已锁账，不能继续写入。`);
    }
    return normalizedSettlementMonth;
}
async function lockSettlementMonthState(db: StagingDatabase, settlementMonth: string) {
    // Advisory lock covers the no-row-yet case; FOR UPDATE locks any existing month status rows before check-and-write.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`settlement-month:${settlementMonth}`]);
    const batch = await db.database
        .prepare('SELECT locked FROM month_close_batches WHERE settlement_month = ? FOR UPDATE')
        .get<{ locked: number }>(settlementMonth);
    const snapshot = await db.database
        .prepare("SELECT locked FROM month_close_snapshots WHERE settlement_month = ? AND snapshot_type = 'month_close' FOR UPDATE")
        .get<{ locked: number }>(settlementMonth);
    return Boolean(batch?.locked || snapshot?.locked);
}
export async function assertSettlementMonthOpenForWrite(db: StagingDatabase, settlementMonth: string) {
    const normalizedSettlementMonth = requireSettlementMonth(settlementMonth);
    if (!db.database.isTransaction) {
        throw new Error('Settlement-month write checks must run inside a transaction.');
    }
    if (await lockSettlementMonthState(db, normalizedSettlementMonth)) {
        fail(409, 'SETTLEMENT_MONTH_LOCKED', `结算月份 ${normalizedSettlementMonth} 已锁账，不能继续写入。`);
    }
    return normalizedSettlementMonth;
}
async function audit(db: StagingDatabase, operator: string, action: string, target: string, payload: Record<string, unknown>) {
    await insertAuditLog(db, operator, action, target, payload);
}
function parseCsv(csv: string) {
    const lines = csv
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    const headers = lines[0]?.split(',').map((header) => header.trim()) ?? [];
    return lines.slice(1).map((line, rowIndex): Record<string, string | number> => {
        const cells = line.split(',').map((cell) => cell.trim());
        return { ...Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex] ?? ''])), rowNo: rowIndex + 2 };
    });
}
export async function previewSalesImport(db: StagingDatabase, input: Record<string, unknown> | undefined, operator: string) {
    const payload = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const hasExplicitFallbackSettlementMonth = Object.prototype.hasOwnProperty.call(payload, 'settlementMonth');
    const fallbackSettlementMonth = hasExplicitFallbackSettlementMonth
        ? requireExplicitSettlementMonth(payload.settlementMonth)
        : new Date().toISOString().slice(0, 7);
    const ownerResolutionContext = await loadOwnerResolutionContext(db);
    const rows: Array<Record<string, unknown>> = parseCsv(text(payload.csv)).map((row): Record<string, unknown> => ({
        ...row,
        ownerUser: resolveOwnerForImportRowFromContext(ownerResolutionContext, row)
    }));
    if (rows.length === 0) {
        fail(400, 'EMPTY_SALES_IMPORT', '销售导入文件没有可导入的数据行。');
    }
    if (hasExplicitFallbackSettlementMonth) {
        await assertSettlementMonthOpen(db, fallbackSettlementMonth);
    }
    const validationErrors = rows.flatMap((row) => {
        const errors: Array<{
            rowNo: number;
            field: string;
            message: string;
        }> = [];
        if (!row.order_no) {
            errors.push({ rowNo: Number(row.rowNo ?? 0), field: 'order_no', message: '订单号不能为空' });
        }
        const amount = optionalImportNumber(row.amount);
        if (amount === undefined) {
            errors.push({ rowNo: Number(row.rowNo ?? 0), field: 'amount', message: '销售金额不能为空' });
        }
        else if (amount < 0) {
            errors.push({ rowNo: Number(row.rowNo ?? 0), field: 'amount', message: '销售金额不能小于 0' });
        }
        const refundAmount = optionalImportNumber(row.refund_amount ?? row.refundAmount);
        if ((row.refund_amount !== undefined || row.refundAmount !== undefined) && refundAmount === undefined) {
            errors.push({ rowNo: Number(row.rowNo ?? 0), field: 'refund_amount', message: '退款金额必须是有效数字' });
        }
        else if (refundAmount !== undefined && refundAmount < 0) {
            errors.push({ rowNo: Number(row.rowNo ?? 0), field: 'refund_amount', message: '退款金额不能小于 0' });
        }
        if (!settlementMonthValue(row, fallbackSettlementMonth)) {
            errors.push({ rowNo: Number(row.rowNo ?? 0), field: 'settlement_month', message: '结算月份必须是 YYYY-MM' });
        }
        const orderDate = text(row.order_date ?? row.orderDate);
        if (orderDate && !/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) {
            errors.push({ rowNo: Number(row.rowNo ?? 0), field: 'order_date', message: '订单日期必须是 YYYY-MM-DD' });
        }
        return errors;
    });
    const settlementMonths = Array.from(new Set(rows.map((row) => settlementMonthValue(row, fallbackSettlementMonth)).filter(Boolean)));
    for (const settlementMonth of settlementMonths) {
        await assertSettlementMonthOpen(db, settlementMonth);
    }
    const mapping = [
        { sourceField: 'order_no', targetField: '订单号', required: true },
        { sourceField: 'platform', targetField: '平台', required: false },
        { sourceField: 'channel', targetField: '渠道', required: false },
        { sourceField: 'shop', targetField: '店铺', required: false },
        { sourceField: 'sales_unit_code', targetField: '货品编号', required: false },
        { sourceField: 'amount', targetField: '销售金额', required: true },
        { sourceField: 'quantity', targetField: '数量', required: false },
        { sourceField: 'settlement_month', targetField: '结算月份', required: true },
        { sourceField: 'order_date', targetField: '订单日期', required: false },
        { sourceField: 'owner', targetField: '归因人', required: false },
        { sourceField: 'ownerUser', targetField: '识别负责人', required: false },
        { sourceField: 'refund_amount', targetField: '部分退款金额', required: false },
        { sourceField: 'return_quantity', targetField: '退货数量', required: false }
    ];
    const batch = {
        batchId: `IMP-${randomUUID().slice(0, 8).toUpperCase()}`,
        status: validationErrors.length > 0 ? '待修正' : '待确认',
        rows,
        fieldMapping: mapping,
        validationErrors,
        settlementMonths,
        fallbackSettlementMonth,
        createdBy: operator
    };
    await withTransaction(db, async () => {
        for (const settlementMonth of Array.from(new Set(settlementMonths)).sort()) {
            await assertSettlementMonthOpenForWrite(db, settlementMonth);
        }
        await db.database
            .prepare(`INSERT INTO sales_import_batches (id, status, rows_json, mapping_json, validation_json, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(batch.batchId, batch.status, json(rows), json(mapping), json(validationErrors), json(batch));
        await audit(db, operator, '检查销售导入文件', `销售导入 ${batch.batchId}`, { batchId: batch.batchId, rowCount: rows.length, errorCount: validationErrors.length });
    });
    return batch;
}
export async function confirmSalesImport(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
    const batchId = text(input.batchId);
    return db.transaction(async () => {
    // Row lock makes repeated confirmations serialize on the import batch.
    const row = await db.database.prepare('SELECT status, validation_json, data_json FROM sales_import_batches WHERE id = ? FOR UPDATE').get(batchId) as {
        status: string;
        validation_json: unknown;
        data_json: unknown;
    } | undefined;
    if (!row) {
        return undefined;
    }
    const validationErrors = parseJson<unknown[]>(row.validation_json);
    const existingBatch = parseJson<Record<string, unknown>>(row.data_json);
    if (row.status === '已保存') {
        return existingBatch;
    }
    if (row.status !== '待确认' || validationErrors.length > 0) {
        fail(409, 'IMPORT_BATCH_NOT_CONFIRMABLE', '这次导入仍有校验错误或不是待确认状态，不能保存。');
    }
    const settlementMonths = Array.isArray(existingBatch.settlementMonths)
        ? existingBatch.settlementMonths.map((month) => text(month)).filter(Boolean)
        : [];
    for (const settlementMonth of Array.from(new Set(settlementMonths)).sort()) {
        await assertSettlementMonthOpenForWrite(db, settlementMonth);
    }
    const batch = { ...existingBatch, status: '已保存', postedAt: nowIso(), postedBy: operator };
    const importedRows = Array.isArray(existingBatch.rows) ? (existingBatch.rows as Array<Record<string, unknown>>) : [];
    const fallbackSettlementMonth = text(existingBatch.fallbackSettlementMonth) ||
        (settlementMonths.length === 1 ? settlementMonths[0] : '');
        const salesOrders = await materializeImportedSalesOrders(db, batchId, importedRows, operator, fallbackSettlementMonth);
        const orderCount = salesOrders.saved.length;
        Object.assign(batch, {
            orderCount,
            savedCount: salesOrders.saved.length,
            skippedCount: salesOrders.skipped.length,
            skippedRows: salesOrders.skipped
        });
        await db.database
            .prepare('UPDATE sales_import_batches SET status = ?, data_json = ?, posted_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run('已保存', json(batch), batchId);
        await audit(db, operator, '保存销售导入记录', `销售导入 ${batchId}`, { batchId, orderCount, skippedCount: salesOrders.skipped.length });
    return batch;
    });
}
export async function createCorrection(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
    const settlementMonth = requireSettlementMonth(text(input.settlementMonth, new Date().toISOString().slice(0, 7)));
    const correction = {
        id: `COR-${randomUUID().slice(0, 8).toUpperCase()}`,
        orderNo: text(input.orderNo),
        partialRefundAmount: strictNumberValue(input.partialRefundAmount, '部分退款金额', { min: 0, fallback: 0 }),
        reason: text(input.reason, '手工校正'),
        settlementMonth,
        status: '待复核',
        createdBy: operator
    };
    await withTransaction(db, async () => {
        await assertSettlementMonthOpenForWrite(db, settlementMonth);
        await db.database
            .prepare(`INSERT INTO correction_rows (id, order_no, settlement_month, partial_refund_amount, reason, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(correction.id, correction.orderNo, correction.settlementMonth, correction.partialRefundAmount, correction.reason, correction.status, json(correction));
        await audit(db, operator, '新增退款校正', `校正 ${correction.id}`, { correctionId: correction.id, orderNo: correction.orderNo });
    });
    return correction;
}
async function createMonthCloseBatchInTransaction(db: StagingDatabase, settlementMonth: string, operator: string) {
    const existing = await db.database.prepare('SELECT data_json FROM month_close_batches WHERE settlement_month = ?').get(settlementMonth) as {
        data_json: unknown;
    } | undefined;
    if (existing) {
        return parseJson<Record<string, unknown>>(existing.data_json);
    }
    const diffSummary = { salesAmountDiff: 0, refundDiff: 0, expenseDiff: 0, pendingCorrections: 1 };
    const batch = {
        id: `MC-${settlementMonth}`,
        settlementMonth,
        locked: false,
        status: '待锁账',
        diffSummary,
        createdBy: operator
    };
    await db.database
        .prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`)
        .run(batch.id, settlementMonth, 0, batch.status, json(diffSummary), json(batch));
    await audit(db, operator, '创建月结批次', `月结 ${settlementMonth}`, { settlementMonth });
    return batch;
}
export async function createMonthCloseBatch(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
    const settlementMonth = requireSettlementMonth(input.settlementMonth);
    return await withTransaction(db, async () => {
        // Serialize creation with a concurrent lock request even before the month row exists.
        await lockSettlementMonthState(db, settlementMonth);
        return createMonthCloseBatchInTransaction(db, settlementMonth, operator);
    });
}
export async function lockMonthClose(
    db: StagingDatabase,
    settlementMonth: string,
    operator: string,
    captureOutboundReconciliation: (database: StagingDatabase, month: string) => Promise<Record<string, unknown>>
) {
    const normalizedSettlementMonth = requireSettlementMonth(settlementMonth);
    return await withTransaction(db, async () => {
        // Serialize month-close creation and locking on the same month-scoped advisory/status-row locks.
        const alreadyLocked = await lockSettlementMonthState(db, normalizedSettlementMonth);
        if (alreadyLocked) {
            return (await getMonthCloseBatch(db, normalizedSettlementMonth)) ?? { settlementMonth: normalizedSettlementMonth, locked: true, status: '已锁账' };
        }
        const preflight = await getSalesMonthClosePreflight(db, normalizedSettlementMonth);
        if (!preflight.canClose) {
            fail(409, 'MONTH_CLOSE_NOT_READY', `本月尚不能月结：${preflight.blockers.join('；')}`);
        }
        const batch = await createMonthCloseBatchInTransaction(db, normalizedSettlementMonth, operator);
        const outboundReconciliation = await captureOutboundReconciliation(db, normalizedSettlementMonth);
        const locked = { ...batch, locked: true, status: '已锁账', lockedAt: nowIso(), lockedBy: operator, preflight, outboundReconciliation };
        await db.database
            .prepare('UPDATE month_close_batches SET locked = 1, status = ?, data_json = ?, locked_at = CURRENT_TIMESTAMP WHERE settlement_month = ?')
            .run('已锁账', json(locked), normalizedSettlementMonth);
        await db.database
            .prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`)
            .run(`month-close-${normalizedSettlementMonth}`, normalizedSettlementMonth, 1, 'month_close', json(locked));
        await audit(db, operator, '锁定月结', `月结 ${normalizedSettlementMonth}`, { settlementMonth: normalizedSettlementMonth });
        return locked;
    });
}
export async function getMonthCloseBatch(db: StagingDatabase, settlementMonth: string) {
    const row = await db.database.prepare('SELECT data_json FROM month_close_batches WHERE settlement_month = ?').get(settlementMonth) as {
        data_json: unknown;
    } | undefined;
    return row ? parseJson<Record<string, unknown>>(row.data_json) : undefined;
}
export async function createPerformanceAttribution(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
    const settlementMonth = requireSettlementMonth(text(input.settlementMonth, new Date().toISOString().slice(0, 7)));
    const salesAmount = strictNumberValue(input.salesAmount, '销售金额', { min: 0 });
    const ratio = strictNumberValue(input.ratio, '归因比例', { min: 0, max: 100 });
    const row = {
        id: `ATTR-${randomUUID().slice(0, 8).toUpperCase()}`,
        owner: text(input.owner, operator),
        role: text(input.role, '销售'),
        salesAmount,
        ratio,
        attributionAmount: (salesAmount * ratio) / 100,
        settlementMonth,
        status: '待确认'
    };
    await withTransaction(db, async () => {
        await assertSettlementMonthOpenForWrite(db, settlementMonth);
        await db.database
            .prepare(`INSERT INTO performance_attributions (id, owner, attribution_ratio, attribution_amount, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(row.id, row.owner, row.ratio, row.attributionAmount, row.status, json(row));
        await audit(db, operator, '新增业绩归因', `归因 ${row.id}`, { attributionId: row.id });
    });
    return row;
}
const maxCommissionPlanNameLength = 120;
const maxCommissionTierCount = 50;
export function previewCommission(input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        fail(400, 'INVALID_COMMISSION_PLAN', '提成试算请求必须是有效对象。');
    }
    const inputRecord = input as Record<string, unknown>;
    const planName = text(inputRecord.planName);
    if (!planName) {
        fail(400, 'INVALID_COMMISSION_PLAN', '提成方案名称不能为空。');
    }
    if (planName.length > maxCommissionPlanNameLength) {
        fail(400, 'INVALID_COMMISSION_PLAN', `提成方案名称不能超过 ${maxCommissionPlanNameLength} 个字符。`);
    }
    const baseAmount = strictNumberValue(inputRecord.baseAmount, '提成基数', { min: 0 });
    const tiers = Array.isArray(inputRecord.tiers) ? inputRecord.tiers : [];
    if (tiers.length === 0) {
        fail(400, 'INVALID_COMMISSION_PLAN', '提成方案必须包含至少一个有效费率档。');
    }
    if (tiers.length > maxCommissionTierCount) {
        fail(400, 'INVALID_COMMISSION_PLAN', `提成方案最多包含 ${maxCommissionTierCount} 个费率档。`);
    }
    const normalizedTiers = tiers.map((tier) => {
        if (!tier || typeof tier !== 'object' || Array.isArray(tier)) {
            fail(400, 'INVALID_COMMISSION_PLAN', '每个提成费率档必须是包含门槛与比例的对象。');
        }
        const tierRecord = tier as Record<string, unknown>;
        return {
            threshold: strictNumberValue(tierRecord.threshold, '阶梯门槛', { min: 0 }),
            rate: strictNumberValue(tierRecord.rate, '提成比例', { min: 0, max: 1 })
        };
    });
    const selectedTier = normalizedTiers
        .sort((a, b) => b.threshold - a.threshold)
        .find((tier) => baseAmount >= tier.threshold) ?? { threshold: 0, rate: 0 };
    return {
        previewId: `CPV-${randomUUID().toUpperCase()}`,
        planName,
        baseAmount,
        tiers: normalizedTiers,
        appliedRate: selectedTier.rate,
        commissionAmount: Math.round(baseAmount * selectedTier.rate),
        status: '试算完成'
    };
}
export async function snapshotCommission(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
    const settlementMonth = requireSettlementMonth(text(input.settlementMonth, new Date().toISOString().slice(0, 7)));
    const preview = input.preview && typeof input.preview === 'object' && !Array.isArray(input.preview) ? (input.preview as Record<string, unknown>) : undefined;
    const previewId = text(input.previewId);
    if (!preview || !previewId || text(preview.previewId) !== previewId) {
        fail(400, 'INVALID_COMMISSION_PREVIEW', '提成试算不存在或已失效，请重新试算。');
    }
    const row = {
        id: `CSS-${randomUUID().slice(0, 8).toUpperCase()}`,
        settlementMonth,
        previewId,
        planName: text(preview.planName),
        baseAmount: strictNumberValue(preview.baseAmount, '提成基数', { min: 0 }),
        tiers: preview.tiers,
        appliedRate: strictNumberValue(preview.appliedRate, '命中费率', { min: 0, max: 1 }),
        commissionAmount: strictNumberValue(preview.commissionAmount, '提成金额', { min: 0 }),
        status: '已生成快照',
        createdBy: operator
    };
    await withTransaction(db, async () => {
        await assertSettlementMonthOpenForWrite(db, settlementMonth);
        await db.database
            .prepare(`INSERT INTO commission_settlement_snapshots (id, settlement_month, status, data_json)
         VALUES (?, ?, ?, ?)`)
            .run(row.id, row.settlementMonth, row.status, json(row));
        await audit(db, operator, '生成提成快照', `提成快照 ${row.id}`, { snapshotId: row.id, previewId: row.previewId });
    });
    return row;
}
