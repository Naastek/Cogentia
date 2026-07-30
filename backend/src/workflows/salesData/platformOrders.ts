import { createHash, randomUUID } from 'node:crypto';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import type { StagingDatabase } from '../../db/connection.js';
import { normalizeXlsxDateCell, OUTBOUND_WORKBOOK_UPLOAD_LIMITS, parseXlsxWorksheet } from '../outboundXlsx.js';
import { moneyFromDecimal } from './domain.js';
export interface PlatformOrderActor {
    id?: string;
    name: string;
}
export interface PlatformOrderImportRow extends Record<string, unknown> {
    '平台订单号'?: unknown;
    '订单号'?: unknown;
    '付款时间'?: unknown;
    '支付时间'?: unknown;
    '退款状态'?: unknown;
    '退款金额'?: unknown;
    rowNo?: number;
}
export interface PlatformOrderImportInput {
    platform: unknown;
    shopId: unknown;
    settlementMonth: unknown;
    amountField: unknown;
}
export interface PlatformOrderImportIssue extends Record<string, unknown> {
    rowNo: number;
    orderNo: string;
    code: string;
    message: string;
}
export interface CheckedPlatformOrderRow extends Record<string, unknown> {
    rowNo: number;
    orderNo: string;
    paidDate: string;
    amountCents: number;
    refundReference: {
        status: string;
        amountText: string;
    };
    changeType: 'addition' | 'unchanged' | 'source_change';
    priorVersion: number;
}
export interface PlatformOrderImportResult extends Record<string, unknown> {
    batchId: string;
    platform: string;
    shopId: string;
    settlementMonth: string;
    amountField: string;
    sourceFilename?: string;
    status: 'checked' | 'confirmed';
    canConfirm: boolean;
    rows: CheckedPlatformOrderRow[];
    issues: PlatformOrderImportIssue[];
    summary: {
        additions: number;
        unchanged: number;
        sourceChanges: number;
        errors: number;
    };
    createdAt: string;
    createdBy: string;
    confirmedAt?: string;
    confirmedBy?: string;
}
export interface PlatformOrderRecord extends Record<string, unknown> {
    id: string;
    platform: string;
    shopId: string;
    orderNo: string;
    paidDate: string;
    settlementMonth: string;
    amountField: string;
    amountCents: number | null;
    amountMasked?: boolean;
    refundReference: {
        status: string;
        amountText: string;
    };
    sourceVersion: number;
    status: string;
    source?: {
        batchId: string;
        sourceFilename?: string;
        rowNo: number;
    };
    createdAt: string;
}
export class PlatformOrderImportError extends Error {
    constructor(public readonly code: string, public readonly statusCode: number, public readonly publicMessage: string) {
        super(code);
        this.name = 'PlatformOrderImportError';
    }
}
type PlatformOrderRow = {
    id: string;
    platform: string;
    shop_id: string;
    order_no: string;
    source_version: number;
    status: string;
    data_json: unknown;
    created_at: string;
};
type StoredBatch = PlatformOrderImportResult & {
    stateFingerprint: string;
};
type NormalizedPlatformOrderInput = {
    platform: string;
    shopId: string;
    settlementMonth: string;
    amountField: string;
};
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
function text(value: unknown) {
    return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}
function normalizedOrderIdentity(value: unknown) {
    return text(value).normalize('NFKC').trim().toLocaleLowerCase();
}
function requiredText(value: unknown, code: string, message: string) {
    const result = text(value);
    if (!result)
        throw new PlatformOrderImportError(code, 400, message);
    return result;
}
function safeFilename(value: unknown) {
    const raw = text(value).replace(/\\/g, '/');
    return raw ? raw.split('/').filter(Boolean).at(-1) : undefined;
}
function businessDate(value: unknown) {
    const normalized = typeof value === 'number' ? normalizeXlsxDateCell(value, false) : value;
    const raw = text(normalized);
    const candidate = raw.slice(0, 10);
    const parsed = new Date(`${candidate}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== candidate) {
        throw new PlatformOrderImportError('PLATFORM_ORDER_INVALID_PAYMENT_DATE', 400, '付款时间必须是有效日期。');
    }
    return candidate;
}
function amountCents(value: unknown) {
    let cents: number;
    try {
        cents = moneyFromDecimal(value, '平台订单金额');
    }
    catch {
        throw new PlatformOrderImportError('PLATFORM_ORDER_INVALID_AMOUNT', 400, '订单金额必须是非负数且最多保留两位小数。');
    }
    if (cents < 0)
        throw new PlatformOrderImportError('PLATFORM_ORDER_INVALID_AMOUNT', 400, '订单金额必须是非负数且最多保留两位小数。');
    return cents;
}
function issue(rowNo: number, orderNo: string, code: string, message: string): PlatformOrderImportIssue {
    return { rowNo, orderNo, code, message };
}
async function latestOrderRow(db: StagingDatabase, platform: string, shopId: string, orderNo: string) {
    const rows = await db.database.prepare(`SELECT id, platform, shop_id, order_no, source_version, status, data_json, created_at
     FROM platform_orders
     WHERE platform = ? AND shop_id = ? AND (normalized_order_no = ? OR normalized_order_no IS NULL)
     ORDER BY source_version DESC, created_at DESC, id DESC`).all(platform, shopId, normalizedOrderIdentity(orderNo)) as PlatformOrderRow[];
    return rows.find((row) => normalizedOrderIdentity(row.order_no) === normalizedOrderIdentity(orderNo));
}
function parseStoredOrder(row: PlatformOrderRow) {
    return (typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json) as Record<string, unknown>;
}
function sameSource(row: PlatformOrderRow, checked: Pick<CheckedPlatformOrderRow, 'paidDate' | 'amountCents'>, amountField: string) {
    const stored = parseStoredOrder(row);
    return stored.paidDate === checked.paidDate && stored.amountCents === checked.amountCents && stored.amountField === amountField;
}
async function stateFingerprint(db: StagingDatabase, platform: string, shopId: string, orderNos: string[]) {
    const uniqueOrderNos = [...new Set(orderNos)].sort();
    const normalizedOrderNos = [...new Set(uniqueOrderNos.map(normalizedOrderIdentity))];
    const candidates = normalizedOrderNos.length > 0
        ? await db.database.prepare(`SELECT id, platform, shop_id, order_no, source_version, status, data_json, created_at
       FROM platform_orders
       WHERE platform = ? AND shop_id = ?
         AND (normalized_order_no IN (${normalizedOrderNos.map(() => '?').join(', ')}) OR normalized_order_no IS NULL)
       ORDER BY source_version DESC, created_at DESC, id DESC`).all(platform, shopId, ...normalizedOrderNos) as PlatformOrderRow[]
        : [];
    const state = uniqueOrderNos.map((orderNo) => {
        const normalizedOrderNo = normalizedOrderIdentity(orderNo);
        const row = candidates.find((candidate) => normalizedOrderIdentity(candidate.order_no) === normalizedOrderNo);
        return row ? `${orderNo}\u0000${row.id}\u0000${row.source_version}\u0000${row.status}` : `${orderNo}\u0000missing`;
    }).join('\u0001');
    return createHash('sha256').update(state).digest('hex');
}
async function assertShop(db: StagingDatabase, platform: string, shopId: string) {
    const row = await db.database.prepare('SELECT platform, status FROM platform_shops WHERE id = ?').get(shopId) as {
        platform: string;
        status: string;
    } | undefined;
    if (!row || row.status === '已归档' || row.status === 'archived') {
        throw new PlatformOrderImportError('PLATFORM_ORDER_SHOP_NOT_FOUND', 404, '店铺不存在或已归档。');
    }
    if (row.platform !== platform) {
        throw new PlatformOrderImportError('PLATFORM_ORDER_SHOP_PLATFORM_MISMATCH', 409, '所选平台与店铺的平台不一致。');
    }
}
async function analyzeRows(db: StagingDatabase, rawRows: PlatformOrderImportRow[], input: NormalizedPlatformOrderInput) {
    const counts = new Map<string, number>();
    rawRows.forEach((row) => {
        const orderNo = text(row['平台订单号'] ?? row['订单号']);
        const identity = normalizedOrderIdentity(orderNo);
        if (identity)
            counts.set(identity, (counts.get(identity) ?? 0) + 1);
    });
    const rows: CheckedPlatformOrderRow[] = [];
    const issues: PlatformOrderImportIssue[] = [];
    for (const [index, raw] of rawRows.entries()) {
        const rowNo = Number(raw.rowNo) || index + 2;
        const orderNo = text(raw['平台订单号'] ?? raw['订单号']);
        if (!orderNo) {
            issues.push(issue(rowNo, '', 'PLATFORM_ORDER_ORDER_NO_REQUIRED', '平台订单号不能为空。'));
            continue;
        }
        if ((counts.get(normalizedOrderIdentity(orderNo)) ?? 0) > 1) {
            issues.push(issue(rowNo, orderNo, 'PLATFORM_ORDER_DUPLICATE_ROW', '同一文件中平台订单号重复。'));
            continue;
        }
        try {
            const paidDate = businessDate(raw['付款时间'] ?? raw['支付时间']);
            if (!paidDate.startsWith(`${input.settlementMonth}-`)) {
                throw new PlatformOrderImportError('PLATFORM_ORDER_DATE_OUTSIDE_MONTH', 400, '付款日期不属于所选数据月份。');
            }
            const amount = amountCents(raw[input.amountField]);
            const prior = await latestOrderRow(db, input.platform, input.shopId, orderNo);
            const candidate = { paidDate, amountCents: amount };
            const changeType = !prior ? 'addition' : sameSource(prior, candidate, input.amountField) ? 'unchanged' : 'source_change';
            rows.push({
                rowNo,
                orderNo,
                paidDate,
                amountCents: amount,
                refundReference: { status: text(raw['退款状态']), amountText: text(raw['退款金额']) },
                changeType,
                priorVersion: prior?.source_version ?? 0
            });
        }
        catch (error) {
            const typed = error instanceof PlatformOrderImportError
                ? error
                : new PlatformOrderImportError('PLATFORM_ORDER_INVALID_ROW', 400, '平台订单行数据无效。');
            issues.push(issue(rowNo, orderNo, typed.code, typed.publicMessage));
        }
    }
    return {
        rows,
        issues,
        summary: {
            additions: rows.filter((row) => row.changeType === 'addition').length,
            unchanged: rows.filter((row) => row.changeType === 'unchanged').length,
            sourceChanges: rows.filter((row) => row.changeType === 'source_change').length,
            errors: issues.length
        }
    };
}
async function loadBatch(db: StagingDatabase, batchId: string, forUpdate = false) {
    const row = await db.database.prepare(`SELECT status, data_json FROM platform_order_import_batches WHERE id = ?${forUpdate ? ' FOR UPDATE' : ''}`).get(batchId) as {
        status: string;
        data_json: unknown;
    } | undefined;
    if (!row)
        throw new PlatformOrderImportError('PLATFORM_ORDER_BATCH_NOT_FOUND', 404, '找不到这次平台订单导入。');
    return (typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json) as StoredBatch;
}
async function lockOpenSettlementMonth(db: StagingDatabase, settlementMonth: string) {
    // Advisory lock covers missing month rows; FOR UPDATE makes lock check and order writes one atomic transaction.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`settlement-month:${settlementMonth}`]);
    const batch = await db.database.prepare('SELECT locked FROM month_close_batches WHERE settlement_month = ? FOR UPDATE').get<{ locked: number }>(settlementMonth);
    const snapshot = await db.database.prepare("SELECT locked FROM month_close_snapshots WHERE settlement_month = ? AND snapshot_type = 'month_close' FOR UPDATE").get<{ locked: number }>(settlementMonth);
    if (batch?.locked || snapshot?.locked) {
        throw new PlatformOrderImportError('SETTLEMENT_MONTH_LOCKED', 409, `结算月份 ${settlementMonth} 已锁账，不能继续写入。`);
    }
}
export function parsePlatformOrderWorkbookBuffer(buffer: Buffer | Uint8Array): PlatformOrderImportRow[] {
    const parsed = parseXlsxWorksheet(buffer, '平台订单', OUTBOUND_WORKBOOK_UPLOAD_LIMITS);
    const headerIndex = parsed.rows.findIndex((row) => row.cells.some((cell) => text(cell)));
    if (headerIndex < 0)
        throw new Error('XLSX 文件中的"平台订单"工作表为空');
    const headers = parsed.rows[headerIndex].cells.map((cell) => text(cell));
    return parsed.rows.slice(headerIndex + 1)
        .filter((row) => row.cells.some((cell) => text(cell)))
        .map((row) => {
        const result: PlatformOrderImportRow = { rowNo: row.rowNo };
        headers.forEach((header, index) => {
            if (!header)
                return;
            const raw = row.cells[index];
            result[header] = header === '付款时间' || header === '支付时间' ? normalizeXlsxDateCell(raw, parsed.date1904) : raw;
        });
        return result;
    });
}
export async function checkPlatformOrderImport(db: StagingDatabase, rawRows: PlatformOrderImportRow[], rawInput: PlatformOrderImportInput, actor: PlatformOrderActor, sourceFilename?: unknown): Promise<PlatformOrderImportResult> {
    const platform = requiredText(rawInput.platform, 'PLATFORM_ORDER_PLATFORM_REQUIRED', '平台不能为空。');
    const shopId = requiredText(rawInput.shopId, 'PLATFORM_ORDER_SHOP_REQUIRED', '店铺不能为空。');
    const settlementMonth = requiredText(rawInput.settlementMonth, 'PLATFORM_ORDER_MONTH_REQUIRED', '数据月份不能为空。');
    const amountField = requiredText(rawInput.amountField, 'PLATFORM_ORDER_AMOUNT_FIELD_REQUIRED', '必须明确选择订单金额字段。');
    if (!monthPattern.test(settlementMonth))
        throw new PlatformOrderImportError('PLATFORM_ORDER_INVALID_MONTH', 400, '数据月份必须是 YYYY-MM。');
    await assertShop(db, platform, shopId);
    if (!Array.isArray(rawRows) || rawRows.length === 0)
        throw new PlatformOrderImportError('PLATFORM_ORDER_ROWS_REQUIRED', 400, '平台订单文件没有数据行。');
    const normalizedInput = { platform, shopId, settlementMonth, amountField };
    const analyzed = await analyzeRows(db, rawRows, normalizedInput);
    const batchId = `POI-${randomUUID()}`;
    const createdAt = new Date().toISOString();
    const result: StoredBatch = {
        batchId,
        ...normalizedInput,
        ...(safeFilename(sourceFilename) ? { sourceFilename: safeFilename(sourceFilename) } : {}),
        status: 'checked',
        canConfirm: analyzed.issues.length === 0 && analyzed.rows.length > 0,
        ...analyzed,
        createdAt,
        createdBy: actor.name,
        stateFingerprint: await stateFingerprint(db, platform, shopId, analyzed.rows.map((row) => row.orderNo))
    };
    await db.database.prepare(`INSERT INTO platform_order_import_batches (id, platform, shop_id, settlement_month, status, data_json)
     VALUES (?, ?, ?, ?, 'checked', ?)`).run(batchId, platform, shopId, settlementMonth, JSON.stringify(result));
    return result;
}
export async function confirmPlatformOrderImport(db: StagingDatabase, batchId: string, actor: PlatformOrderActor): Promise<PlatformOrderImportResult> {
    return db.transaction(async () => {
        // Batch row lock serializes confirmation; shop advisory lock stabilizes source-version fingerprint and inserts.
        const stored = await loadBatch(db, batchId, true);
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`platform-orders:${stored.platform}:${stored.shopId}`]);
        await lockOpenSettlementMonth(db, stored.settlementMonth);
        if (stored.status === 'confirmed') {
            return stored;
        }
        if (!stored.canConfirm || stored.issues.length > 0) {
            throw new PlatformOrderImportError('PLATFORM_ORDER_IMPORT_NOT_CLEAN', 409, '该批次仍有错误，不能确认。');
        }
        const currentFingerprint = await stateFingerprint(db, stored.platform, stored.shopId, stored.rows.map((row) => row.orderNo));
        if (currentFingerprint !== stored.stateFingerprint) {
            throw new PlatformOrderImportError('PLATFORM_ORDER_IMPORT_STALE_CHECK', 409, '来源数据已变化，请重新检查文件后再确认。');
        }
        const insert = db.database.prepare(`INSERT INTO platform_orders (id, platform, shop_id, order_no, normalized_order_no, source_version, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of stored.rows) {
            if (row.changeType === 'unchanged')
                continue;
            const id = `PO-${randomUUID()}`;
            const sourceVersion = row.priorVersion + 1;
            const status = row.changeType === 'source_change' ? 'source_change_pending' : 'active';
            await insert.run(id, stored.platform, stored.shopId, row.orderNo, normalizedOrderIdentity(row.orderNo), sourceVersion, status, JSON.stringify({
                id,
                platform: stored.platform,
                shopId: stored.shopId,
                orderNo: row.orderNo,
                paidDate: row.paidDate,
                settlementMonth: stored.settlementMonth,
                amountField: stored.amountField,
                amountCents: row.amountCents,
                refundReference: row.refundReference,
                sourceVersion,
                status,
                source: { batchId, ...(stored.sourceFilename ? { sourceFilename: stored.sourceFilename } : {}), rowNo: row.rowNo },
                createdAt: new Date().toISOString(),
                createdBy: actor.name
            }));
        }
        const confirmed: StoredBatch = { ...stored, status: 'confirmed', confirmedAt: new Date().toISOString(), confirmedBy: actor.name };
        await db.database.prepare(`UPDATE platform_order_import_batches SET status = 'confirmed', data_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'checked'`).run(JSON.stringify(confirmed), batchId);
        await insertAuditLog(db, actor.name, '确认平台订单导入', `平台订单批次 ${batchId}`, {
            batchId,
            platform: stored.platform,
            shopId: stored.shopId,
            settlementMonth: stored.settlementMonth,
            rowCount: stored.rows.length,
            additions: stored.summary.additions,
            sourceChanges: stored.summary.sourceChanges
        });
        return confirmed;
    });
}
export async function listPlatformOrderBatches(db: StagingDatabase) {
    const rows = await db.database.prepare(`SELECT batch.id, batch.platform, batch.shop_id, batch.settlement_month, batch.status,
            batch.data_json ->> 'amountField' AS amount_field,
            batch.data_json ->> 'sourceFilename' AS source_filename,
            COALESCE((batch.data_json ->> 'canConfirm')::boolean, false) AS can_confirm,
            jsonb_array_length(COALESCE(batch.data_json -> 'rows', '[]'::jsonb)) AS row_count,
            jsonb_array_length(COALESCE(batch.data_json -> 'issues', '[]'::jsonb)) AS issue_count,
            COALESCE((batch.data_json #>> '{summary,additions}')::integer, 0) AS additions,
            COALESCE((batch.data_json #>> '{summary,unchanged}')::integer, 0) AS unchanged,
            COALESCE((batch.data_json #>> '{summary,sourceChanges}')::integer, 0) AS source_changes,
            COALESCE((batch.data_json #>> '{summary,errors}')::integer, 0) AS errors,
            COALESCE(batch.data_json ->> 'createdAt', batch.created_at) AS created_at,
            COALESCE(batch.data_json ->> 'createdBy', '') AS created_by,
            batch.data_json ->> 'confirmedAt' AS confirmed_at,
            batch.data_json ->> 'confirmedBy' AS confirmed_by,
            shop.shop AS shop_name
     FROM platform_order_import_batches AS batch
     LEFT JOIN platform_shops AS shop ON shop.id = batch.shop_id
     ORDER BY batch.created_at DESC, batch.id DESC`).all() as Array<{
        id: string;
        platform: string;
        shop_id: string;
        settlement_month: string;
        status: 'checked' | 'confirmed';
        amount_field: string;
        source_filename: string | null;
        can_confirm: boolean;
        row_count: number;
        issue_count: number;
        additions: number;
        unchanged: number;
        source_changes: number;
        errors: number;
        created_at: string;
        created_by: string;
        confirmed_at: string | null;
        confirmed_by: string | null;
        shop_name: string | null;
    }>;
    return rows.map((row) => ({
        batchId: row.id,
        platform: row.platform,
        shopId: row.shop_id,
        shopName: row.shop_name ?? '',
        settlementMonth: row.settlement_month,
        amountField: row.amount_field,
        ...(row.source_filename ? { sourceFilename: row.source_filename } : {}),
        status: row.status,
        canConfirm: Boolean(row.can_confirm),
        rowCount: Math.max(0, Math.trunc(Number(row.row_count))),
        issueCount: Math.max(0, Math.trunc(Number(row.issue_count))),
        summary: {
            additions: Number(row.additions),
            unchanged: Number(row.unchanged),
            sourceChanges: Number(row.source_changes),
            errors: Number(row.errors)
        },
        createdAt: row.created_at,
        createdBy: row.created_by,
        ...(row.confirmed_at ? { confirmedAt: row.confirmed_at } : {}),
        ...(row.confirmed_by ? { confirmedBy: row.confirmed_by } : {})
    }));
}
export async function getPlatformOrder(db: StagingDatabase, key: {
    platform: string;
    shopId: string;
    orderNo: string;
}, canViewSensitive = false): Promise<PlatformOrderRecord | undefined> {
    const row = await latestOrderRow(db, key.platform, key.shopId, key.orderNo);
    if (!row)
        return undefined;
    const stored = parseStoredOrder(row);
    return {
        id: row.id,
        platform: row.platform,
        shopId: row.shop_id,
        orderNo: row.order_no,
        paidDate: text(stored.paidDate),
        settlementMonth: text(stored.settlementMonth),
        amountField: text(stored.amountField),
        amountCents: canViewSensitive ? Number(stored.amountCents) : null,
        ...(!canViewSensitive ? { amountMasked: true } : {}),
        refundReference: (stored.refundReference as {
            status: string;
            amountText: string;
        }) ?? { status: '', amountText: '' },
        sourceVersion: row.source_version,
        status: row.status,
        ...(canViewSensitive ? { source: stored.source as PlatformOrderRecord['source'] } : { source: undefined }),
        createdAt: text(stored.createdAt) || row.created_at
    };
}
