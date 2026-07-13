import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import type { StagingDatabase } from '../../db/connection.js';
import { normalizeXlsxDateCell, OUTBOUND_WORKBOOK_UPLOAD_LIMITS, parseXlsxWorksheet } from '../outboundXlsx.js';
import { moneyCents } from './domain.js';
import { reconcileDealerPriceMissingOrders } from './reconciliation.js';
export type DealerPriceStatus = 'active' | 'archived';
export interface DealerPriceActor {
    id?: string;
    name: string;
}
export interface DealerPriceRecord extends Record<string, unknown> {
    id: string;
    shopId: string;
    salesUnitId: string;
    salesUnitCode: string;
    salesUnitName: string;
    priceCents: number;
    effectiveFrom: string;
    effectiveTo: string | null;
    status: DealerPriceStatus;
    version: number;
    reason: string;
    archiveReason?: string;
    archivedAt?: string;
    archivedBy?: string;
    createdAt: string;
    createdBy: string;
}
export interface CreateDealerPriceInput {
    shopId: unknown;
    salesUnitId: unknown;
    priceCents: unknown;
    effectiveFrom: unknown;
    effectiveTo?: unknown;
    reason: unknown;
}
export interface DealerPriceImportRow extends Record<string, unknown> {
    '货品编号': unknown;
    '经销商单价': unknown;
    '生效日期': unknown;
    '失效日期': unknown;
    '修改原因': unknown;
}
export type DealerPriceImportSummary = {
    additions: number;
    priceChanges: number;
    deactivations: number;
    conflicts: number;
    errors: number;
};
export type DealerPriceImportIssue = {
    rowNo: number;
    skuCode: string;
    effectiveFrom?: string;
    code: string;
    message: string;
};
export type DealerPriceImportResult = {
    batchId: string;
    shopId: string;
    status: 'checked' | 'confirmed';
    canConfirm: boolean;
    summary: DealerPriceImportSummary;
    conflicts: DealerPriceImportIssue[];
    errors: DealerPriceImportIssue[];
    createdAt: string;
    createdBy: string;
    confirmedAt?: string;
    confirmedBy?: string;
    sourceFilename?: string;
};
export class DealerPriceError extends Error {
    constructor(public readonly code: string, public readonly statusCode: number, public readonly publicMessage: string) {
        super(code);
        this.name = 'DealerPriceError';
    }
}
type DealerPriceRow = {
    id: string;
    shop_id: string;
    sales_unit_id: string;
    effective_from: string;
    effective_to: string | null;
    version_no: number;
    status: DealerPriceStatus;
    data_json: unknown;
    created_at: string;
};
type DealerPriceImportOperation = {
    rowNo: number;
    skuCode: string;
    salesUnitId: string;
    kind: 'addition' | 'price_change' | 'deactivation';
    priceCents: number | null;
    effectiveFrom: string;
    effectiveTo: string | null;
    reason: string;
    priorPriceId?: string;
    priorEffectiveFrom?: string;
    priorEffectiveTo?: string | null;
};
type StoredDealerPriceImport = DealerPriceImportResult & {
    rows: DealerPriceImportRow[];
    fingerprint: string;
};
const businessDatePattern = /^\d{4}-\d{2}-\d{2}$/;
function requiredText(value: unknown, code: string, message: string) {
    const result = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    if (!result)
        throw new DealerPriceError(code, 400, message);
    return result;
}
function businessDate(value: unknown, required = true) {
    const result = typeof value === 'string' ? value.trim() : '';
    if (!result && !required)
        return null;
    const parsed = new Date(`${result}T00:00:00Z`);
    if (!businessDatePattern.test(result) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result) {
        throw new DealerPriceError('DEALER_PRICE_INVALID_DATE', 400, '生效日期和结束日期必须是有效的 YYYY-MM-DD 日期。');
    }
    return result;
}
async function withTransaction<T>(db: StagingDatabase, work: () => Promise<T>): Promise<T> {
    return db.transaction(async () => work());
}
function jsonRecord(value: unknown) {
    return (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>;
}
function publicRecord(row: DealerPriceRow, salesUnit?: {
    sales_unit_code: string;
    data_json: string;
}): DealerPriceRecord {
    const stored = jsonRecord(row.data_json);
    const salesUnitData = salesUnit ? jsonRecord(salesUnit.data_json) : {};
    return {
        ...stored,
        id: row.id,
        shopId: row.shop_id,
        salesUnitId: row.sales_unit_id,
        salesUnitCode: String(salesUnit?.sales_unit_code ?? stored.salesUnitCode ?? row.sales_unit_id),
        salesUnitName: String(salesUnitData.name ?? stored.salesUnitName ?? row.sales_unit_id),
        priceCents: moneyCents(stored.priceCents, '经销商价格'),
        effectiveFrom: row.effective_from,
        effectiveTo: row.effective_to,
        status: row.status,
        version: row.version_no,
        reason: String(stored.reason ?? ''),
        createdAt: String(stored.createdAt ?? row.created_at),
        createdBy: String(stored.createdBy ?? '')
    };
}
async function loadRecord(db: StagingDatabase, priceId: string) {
    const row = await db.database
        .prepare('SELECT id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at FROM dealer_price_versions WHERE id = ?')
        .get(priceId) as DealerPriceRow | undefined;
    if (!row)
        return undefined;
    const salesUnit = await db.database.prepare('SELECT sales_unit_code, data_json FROM sales_units WHERE id = ?').get(row.sales_unit_id) as {
        sales_unit_code: string;
        data_json: string;
    } | undefined;
    return publicRecord(row, salesUnit);
}
async function assertDealerShop(db: StagingDatabase, shopId: string) {
    const row = await db.database.prepare(`SELECT status, data_json FROM platform_shops WHERE id = ?${db.database.isTransaction ? ' FOR SHARE' : ''}`).get(shopId) as {
        status: string;
        data_json: string;
    } | undefined;
    if (!row)
        throw new DealerPriceError('DEALER_PRICE_SHOP_NOT_FOUND', 404, '店铺不存在。');
    const shop = jsonRecord(row.data_json);
    if (row.status === '已归档' || row.status === 'archived')
        throw new DealerPriceError('DEALER_PRICE_SHOP_ARCHIVED', 409, '已归档店铺不能维护经销商价格。');
    if (shop.shopType !== 'dealer')
        throw new DealerPriceError('DEALER_PRICE_SHOP_NOT_DEALER', 409, '仅经销商店铺可以维护 SKU 价格。');
}
async function activeSalesUnit(db: StagingDatabase, salesUnitId: string) {
    const row = await db.database.prepare(`SELECT sales_unit_code, status, data_json FROM sales_units WHERE id = ?${db.database.isTransaction ? ' FOR SHARE' : ''}`).get(salesUnitId) as {
        sales_unit_code: string;
        status: string;
        data_json: string;
    } | undefined;
    if (!row || row.status !== '启用')
        throw new DealerPriceError('DEALER_PRICE_SALES_UNIT_INACTIVE', 409, '只能为启用中的正式商品维护经销商价格。');
    const data = jsonRecord(row.data_json);
    return { code: row.sales_unit_code, name: String(data.name ?? row.sales_unit_code) };
}
async function activeSalesUnitByCode(db: StagingDatabase, skuCode: string) {
    const row = await db.database.prepare(`SELECT id, sales_unit_code, status, data_json FROM sales_units WHERE sales_unit_code = ?${db.database.isTransaction ? ' FOR SHARE' : ''}`).get(skuCode) as {
        id: string;
        sales_unit_code: string;
        status: string;
        data_json: string;
    } | undefined;
    if (!row || row.status !== '启用')
        return undefined;
    return { id: row.id, code: row.sales_unit_code };
}
const dealerPriceImportColumns = ['货品编号', '经销商单价', '生效日期', '失效日期', '修改原因'] as const;
function decimalPriceCents(value: unknown) {
    const raw = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    if (!raw)
        return null;
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
    if (!match)
        throw new DealerPriceError('DEALER_PRICE_INVALID_DECIMAL', 400, '经销商单价必须大于 0 且最多保留两位小数。');
    const cents = Number(BigInt(match[1] ?? '0') * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0'));
    if (!Number.isSafeInteger(cents) || cents <= 0)
        throw new DealerPriceError('DEALER_PRICE_INVALID_DECIMAL', 400, '经销商单价必须大于 0 且最多保留两位小数。');
    return cents;
}
function importIssue(rowNo: number, skuCode: string, code: string, message: string, effectiveFrom?: string): DealerPriceImportIssue {
    return { rowNo, skuCode, ...(effectiveFrom ? { effectiveFrom } : {}), code, message };
}
async function activePriceRows(db: StagingDatabase, shopId: string, salesUnitId: string) {
    return await db.database.prepare(`SELECT id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at
     FROM dealer_price_versions WHERE shop_id = ? AND sales_unit_id = ? AND status = 'active'
     ORDER BY effective_from, version_no`).all(shopId, salesUnitId) as DealerPriceRow[];
}
function intervalsOverlap(startA: string, endA: string | null, startB: string, endB: string | null) {
    return (endA === null || startB < endA) && (endB === null || startA < endB);
}
async function analyzeDealerPriceImport(db: StagingDatabase, rows: DealerPriceImportRow[], shopId: string) {
    await assertDealerShop(db, shopId);
    const summary: DealerPriceImportSummary = { additions: 0, priceChanges: 0, deactivations: 0, conflicts: 0, errors: 0 };
    const conflicts: DealerPriceImportIssue[] = [];
    const errors: DealerPriceImportIssue[] = [];
    const operations: DealerPriceImportOperation[] = [];
    const duplicateCounts = new Map<string, number>();
    const prospectiveByUnit = new Map<string, DealerPriceImportOperation[]>();
    const indexedRows = rows.map((row, index) => ({ ...row, rowNo: Number((row as Record<string, unknown>).rowNo) || index + 2 }));
    indexedRows.forEach((row) => {
        const skuCode = String(row['货品编号'] ?? '').trim();
        const effectiveFrom = String(row['生效日期'] ?? '').trim();
        if (skuCode && effectiveFrom)
            duplicateCounts.set(`${skuCode}\u0000${effectiveFrom}`, (duplicateCounts.get(`${skuCode}\u0000${effectiveFrom}`) ?? 0) + 1);
    });
    const orderedRows = [...indexedRows].sort((left, right) => {
        const skuOrder = String(left['货品编号'] ?? '').trim().localeCompare(String(right['货品编号'] ?? '').trim(), 'zh-CN');
        if (skuOrder !== 0)
            return skuOrder;
        const dateOrder = String(left['生效日期'] ?? '').trim().localeCompare(String(right['生效日期'] ?? '').trim());
        return dateOrder !== 0 ? dateOrder : left.rowNo - right.rowNo;
    });
    for (const row of orderedRows) {
        const rowNo = row.rowNo;
        const skuCode = String(row['货品编号'] ?? '').trim();
        const effectiveFromRaw = String(row['生效日期'] ?? '').trim();
        const reason = String(row['修改原因'] ?? '').trim();
        if (!skuCode || !effectiveFromRaw || !reason) {
            errors.push(importIssue(rowNo, skuCode, 'DEALER_PRICE_IMPORT_REQUIRED_FIELD', '货品编号、生效日期和修改原因不能为空。', effectiveFromRaw));
            continue;
        }
        if ((duplicateCounts.get(`${skuCode}\u0000${effectiveFromRaw}`) ?? 0) > 1) {
            conflicts.push(importIssue(rowNo, skuCode, 'DEALER_PRICE_IMPORT_DUPLICATE_SKU_DATE', '同一文件中货品编号与生效日期重复。', effectiveFromRaw));
            continue;
        }
        const salesUnit = await activeSalesUnitByCode(db, skuCode);
        if (!salesUnit) {
            errors.push(importIssue(rowNo, skuCode, 'DEALER_PRICE_IMPORT_SKU_NOT_FOUND', '货品编号未匹配到启用中的正式商品。', effectiveFromRaw));
            continue;
        }
        let effectiveFrom: string;
        let effectiveTo: string | null;
        let priceCents: number | null;
        try {
            effectiveFrom = businessDate(effectiveFromRaw) as string;
            effectiveTo = businessDate(row['失效日期'], false);
            if (effectiveTo && effectiveTo <= effectiveFrom)
                throw new DealerPriceError('DEALER_PRICE_INVALID_RANGE', 400, '失效日期必须晚于生效日期。');
            priceCents = decimalPriceCents(row['经销商单价']);
        }
        catch (error) {
            const typed = error instanceof DealerPriceError ? error : new DealerPriceError('DEALER_PRICE_IMPORT_INVALID_ROW', 400, '价格行数据无效。');
            errors.push(importIssue(rowNo, skuCode, typed.code, typed.publicMessage, effectiveFromRaw));
            continue;
        }
        const existing = await activePriceRows(db, shopId, salesUnit.id);
        const prospective = prospectiveByUnit.get(salesUnit.id) ?? [];
        if (priceCents === null) {
            if (prospective.length > 0) {
                conflicts.push(importIssue(rowNo, skuCode, 'DEALER_PRICE_IMPORT_INTRA_WORKBOOK_OVERLAP', '同一文件中该 SKU 的价格区间或停用操作相互冲突。', effectiveFrom));
                continue;
            }
            const prior = existing.find((candidate) => candidate.effective_from < effectiveFrom && (candidate.effective_to === null || candidate.effective_to > effectiveFrom));
            if (!prior) {
                conflicts.push(importIssue(rowNo, skuCode, 'DEALER_PRICE_DEACTIVATION_TARGET_NOT_FOUND', '未找到可在该日期停用的生效价格版本。', effectiveFrom));
                continue;
            }
            const operation: DealerPriceImportOperation = {
                rowNo, skuCode, salesUnitId: salesUnit.id, kind: 'deactivation', priceCents, effectiveFrom, effectiveTo: null, reason,
                priorPriceId: prior.id, priorEffectiveFrom: prior.effective_from, priorEffectiveTo: prior.effective_to
            };
            operations.push(operation);
            prospectiveByUnit.set(salesUnit.id, [operation]);
            summary.deactivations += 1;
            continue;
        }
        if (prospective.some((candidate) => candidate.kind === 'deactivation' || intervalsOverlap(effectiveFrom, effectiveTo, candidate.effectiveFrom, candidate.effectiveTo))) {
            conflicts.push(importIssue(rowNo, skuCode, 'DEALER_PRICE_IMPORT_INTRA_WORKBOOK_OVERLAP', '同一文件中该 SKU 的价格区间相互重叠。', effectiveFrom));
            continue;
        }
        const virtualExisting = existing.map((candidate) => {
            const priorChange = prospective.find((operation) => operation.priorPriceId === candidate.id);
            return priorChange ? { ...candidate, effective_to: priorChange.effectiveFrom } : candidate;
        });
        const exact = virtualExisting.find((candidate) => candidate.effective_from === effectiveFrom);
        const overlaps = virtualExisting.filter((candidate) => intervalsOverlap(effectiveFrom, effectiveTo, candidate.effective_from, candidate.effective_to));
        const truncatable = overlaps.length === 1 && overlaps[0]?.effective_to === null && overlaps[0].effective_from < effectiveFrom;
        if (exact || (overlaps.length > 0 && !truncatable)) {
            conflicts.push(importIssue(rowNo, skuCode, 'DEALER_PRICE_RANGE_CONFLICT', '价格区间与现有版本重叠。', effectiveFrom));
            continue;
        }
        const kind = truncatable || existing.length > 0 || prospective.length > 0 ? 'price_change' : 'addition';
        const operation: DealerPriceImportOperation = {
            rowNo, skuCode, salesUnitId: salesUnit.id, kind, priceCents, effectiveFrom, effectiveTo, reason,
            ...(truncatable ? {
                priorPriceId: overlaps[0]?.id,
                priorEffectiveFrom: overlaps[0]?.effective_from,
                priorEffectiveTo: overlaps[0]?.effective_to
            } : {})
        };
        operations.push(operation);
        prospectiveByUnit.set(salesUnit.id, [...prospective, operation]);
        if (kind === 'addition')
            summary.additions += 1;
        else
            summary.priceChanges += 1;
    }
    summary.conflicts = conflicts.length;
    summary.errors = errors.length;
    const fingerprint = JSON.stringify({ summary, conflicts, errors, operations });
    return { summary, conflicts, errors, operations, fingerprint, canConfirm: conflicts.length === 0 && errors.length === 0 && operations.length > 0 };
}
function publicImport(stored: StoredDealerPriceImport): DealerPriceImportResult {
    const result = { ...stored } as Partial<StoredDealerPriceImport>;
    delete result.rows;
    delete result.fingerprint;
    return result as DealerPriceImportResult;
}
export function parseDealerPriceWorkbookBuffer(buffer: Buffer | Uint8Array): DealerPriceImportRow[] {
    const parsed = parseXlsxWorksheet(buffer, '经销商价格', OUTBOUND_WORKBOOK_UPLOAD_LIMITS);
    const worksheet = parsed.rows;
    const headerIndex = worksheet.findIndex((row) => row.cells.some((cell) => String(cell ?? '').trim()));
    if (headerIndex < 0)
        throw new Error('XLSX 经销商价格工作表为空。');
    const headers = worksheet[headerIndex].cells.map((cell) => String(cell ?? '').trim());
    if (headers.length !== dealerPriceImportColumns.length || headers.some((header, index) => header !== dealerPriceImportColumns[index])) {
        throw new Error(`XLSX 经销商价格表仅允许以下列：${dealerPriceImportColumns.join('、')}。`);
    }
    return worksheet.slice(headerIndex + 1)
        .filter((row) => row.cells.some((cell) => String(cell ?? '').trim()))
        .map((row) => ({
        '货品编号': row.cells[0],
        '经销商单价': row.cells[1],
        '生效日期': normalizeXlsxDateCell(row.cells[2], parsed.date1904),
        '失效日期': normalizeXlsxDateCell(row.cells[3], parsed.date1904),
        '修改原因': row.cells[4],
        rowNo: row.rowNo
    }));
}
function safeSourceFilename(value: unknown) {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (!raw)
        return undefined;
    const leaf = raw.split(/[\\/]/).pop() ?? '';
    const withoutControls = Array.from(leaf).filter((character) => character.charCodeAt(0) > 31 && character.charCodeAt(0) !== 127).join('');
    const sanitized = withoutControls.replace(/[^\p{L}\p{N}._() -]/gu, '_').slice(0, 180);
    return sanitized || undefined;
}
function dealerPriceShopLockKey(shopId: string) {
    return `dealer-price-shop:${shopId}`;
}
export async function checkDealerPriceImport(db: StagingDatabase, rows: DealerPriceImportRow[], shopIdValue: unknown, actor: DealerPriceActor, sourceFilenameValue?: unknown): Promise<DealerPriceImportResult> {
    const shopId = requiredText(shopIdValue, 'DEALER_PRICE_SHOP_REQUIRED', '店铺不能为空。');
    const analysis = await analyzeDealerPriceImport(db, rows, shopId);
    const batchId = `DPI-${randomUUID().slice(0, 12).toUpperCase()}`;
    const createdAt = new Date().toISOString();
    const stored: StoredDealerPriceImport = {
        batchId,
        shopId,
        status: 'checked',
        canConfirm: analysis.canConfirm,
        summary: analysis.summary,
        conflicts: analysis.conflicts,
        errors: analysis.errors,
        createdAt,
        createdBy: actor.name,
        rows,
        fingerprint: analysis.fingerprint
    };
    const sourceFilename = safeSourceFilename(sourceFilenameValue);
    if (sourceFilename)
        stored.sourceFilename = sourceFilename;
    await db.database.prepare(`INSERT INTO dealer_price_import_batches (id, shop_id, status, data_json, created_at, updated_at)
     VALUES (?, ?, 'checked', ?, ?, ?)`).run(batchId, shopId, JSON.stringify(stored), createdAt, createdAt);
    return publicImport(stored);
}
async function updatePriorEffectiveTo(db: StagingDatabase, operation: DealerPriceImportOperation) {
    const priceId = operation.priorPriceId as string;
    const row = await db.database.prepare('SELECT data_json FROM dealer_price_versions WHERE id = ? AND status = \'active\' AND effective_from = ? AND effective_to IS NOT DISTINCT FROM ? FOR UPDATE').get(priceId, operation.priorEffectiveFrom as string, operation.priorEffectiveTo ?? null) as {
        data_json: unknown;
    } | undefined;
    if (!row)
        throw new DealerPriceError('DEALER_PRICE_IMPORT_DIRTY_CONFIRM', 409, '价格版本已变化，请重新检查文件。');
    const data = { ...jsonRecord(row.data_json), effectiveTo: operation.effectiveFrom };
    const changed = await db.database.prepare('UPDATE dealer_price_versions SET effective_to = ?, data_json = ?, updated_at = ? WHERE id = ? AND status = \'active\' AND effective_from = ? AND effective_to IS NOT DISTINCT FROM ?').run(operation.effectiveFrom, JSON.stringify(data), new Date().toISOString(), priceId, operation.priorEffectiveFrom as string, operation.priorEffectiveTo ?? null);
    if (changed.changes !== 1)
        throw new DealerPriceError('DEALER_PRICE_IMPORT_DIRTY_CONFIRM', 409, '价格版本已变化，请重新检查文件。');
}
async function insertImportedVersion(db: StagingDatabase, shopId: string, operation: DealerPriceImportOperation, actor: DealerPriceActor) {
    if (operation.priceCents === null)
        return;
    const unit = await activeSalesUnit(db, operation.salesUnitId);
    const version = Number((await db.database.prepare('SELECT COALESCE(MAX(version_no), 0) AS version FROM dealer_price_versions WHERE shop_id = ? AND sales_unit_id = ?')
        .get(shopId, operation.salesUnitId) as {
        version: number;
    }).version ?? 0) + 1;
    const id = `DP-${randomUUID().slice(0, 12).toUpperCase()}`;
    const createdAt = new Date().toISOString();
    const record: DealerPriceRecord = {
        id, shopId, salesUnitId: operation.salesUnitId, salesUnitCode: unit.code, salesUnitName: unit.name,
        priceCents: operation.priceCents, effectiveFrom: operation.effectiveFrom, effectiveTo: operation.effectiveTo,
        status: 'active', version, reason: operation.reason, createdAt, createdBy: actor.name
    };
    await db.database.prepare(`INSERT INTO dealer_price_versions
       (id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`).run(id, shopId, operation.salesUnitId, operation.effectiveFrom, operation.effectiveTo, version, JSON.stringify(record), createdAt, createdAt);
}
export async function confirmDealerPriceImport(db: StagingDatabase, batchIdValue: unknown, actor: DealerPriceActor): Promise<DealerPriceImportResult> {
    const batchId = requiredText(batchIdValue, 'DEALER_PRICE_IMPORT_BATCH_REQUIRED', '导入批次不能为空。');
    let shopId = '';
    const confirmed = await withTransaction(db, async () => {
        // FOR UPDATE serializes repeat confirmation of one checked import batch.
        const batch = await db.database.prepare('SELECT status, data_json FROM dealer_price_import_batches WHERE id = ? FOR UPDATE').get(batchId) as {
            status: string;
            data_json: unknown;
        } | undefined;
        if (!batch)
            throw new DealerPriceError('DEALER_PRICE_IMPORT_BATCH_NOT_FOUND', 404, '经销商价格导入批次不存在。');
        const stored = (typeof batch.data_json === 'string' ? JSON.parse(batch.data_json) : batch.data_json) as StoredDealerPriceImport;
        shopId = stored.shopId;
        // Shop-scoped advisory lock makes price interval revalidation and writes atomic across batches/manual edits.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [dealerPriceShopLockKey(shopId)]);
        if (batch.status === 'confirmed' || stored.status === 'confirmed')
            return publicImport(stored);
        if (!stored.canConfirm)
            throw new DealerPriceError('DEALER_PRICE_IMPORT_NOT_CLEAN', 409, '导入检查存在冲突或错误，不能确认。');
        const current = await analyzeDealerPriceImport(db, stored.rows, stored.shopId);
        if (!current.canConfirm || current.fingerprint !== stored.fingerprint) {
            throw new DealerPriceError('DEALER_PRICE_IMPORT_DIRTY_CONFIRM', 409, '价格数据已变化，请重新检查文件。');
        }
        for (const operation of current.operations) {
            if (operation.priorPriceId)
                await updatePriorEffectiveTo(db, operation);
            await insertImportedVersion(db, stored.shopId, operation, actor);
            await insertAuditLog(db, actor.name, '导入经销商价格', `经销商价格导入 ${batchId}`, {
                batchId, shopId: stored.shopId, salesUnitId: operation.salesUnitId, operation: operation.kind,
                effectiveFrom: operation.effectiveFrom, effectiveTo: operation.effectiveTo
            });
        }
        const confirmedAt = new Date().toISOString();
        const confirmed: StoredDealerPriceImport = { ...stored, status: 'confirmed', canConfirm: false, confirmedAt, confirmedBy: actor.name };
        const changed = await db.database.prepare("UPDATE dealer_price_import_batches SET status = 'confirmed', data_json = ?, updated_at = ? WHERE id = ? AND status = 'checked'")
            .run(JSON.stringify(confirmed), confirmedAt, batchId);
        if (changed.changes !== 1)
            throw new DealerPriceError('DEALER_PRICE_IMPORT_DIRTY_CONFIRM', 409, '导入批次状态已变化，请刷新后重试。');
        return publicImport(confirmed);
    });
    await reconcileDealerPriceMissingOrders(db, { shopId }, actor);
    return confirmed;
}
export async function listDealerPrices(db: StagingDatabase, shopId: string): Promise<DealerPriceRecord[]> {
    const rows = await db.database
        .prepare(`SELECT price.id, price.shop_id, price.sales_unit_id, price.effective_from, price.effective_to,
              price.version_no, price.status, price.data_json, price.created_at,
              unit.sales_unit_code, unit.data_json AS sales_unit_data_json
       FROM dealer_price_versions AS price
       LEFT JOIN sales_units AS unit ON unit.id = price.sales_unit_id
       WHERE price.shop_id = ?
       ORDER BY price.version_no DESC, price.effective_from DESC, price.id DESC`)
        .all(shopId) as Array<DealerPriceRow & { sales_unit_code: string | null; sales_unit_data_json: string | null }>;
    return rows.map((row) => publicRecord(row, row.sales_unit_code && row.sales_unit_data_json ? {
        sales_unit_code: row.sales_unit_code,
        data_json: row.sales_unit_data_json
    } : undefined));
}
export async function createDealerPriceVersion(db: StagingDatabase, input: CreateDealerPriceInput, actor: DealerPriceActor): Promise<DealerPriceRecord> {
    const shopId = requiredText(input.shopId, 'DEALER_PRICE_SHOP_REQUIRED', '店铺不能为空。');
    const salesUnitId = requiredText(input.salesUnitId, 'DEALER_PRICE_SALES_UNIT_REQUIRED', '商品不能为空。');
    const reason = requiredText(input.reason, 'DEALER_PRICE_REASON_REQUIRED', '价格原因不能为空。');
    let priceCents: number;
    try {
        priceCents = moneyCents(input.priceCents, '经销商价格');
    }
    catch {
        throw new DealerPriceError('DEALER_PRICE_INVALID_CENTS', 400, '经销商价格必须使用精确的整数分。');
    }
    if (priceCents <= 0)
        throw new DealerPriceError('DEALER_PRICE_INVALID_CENTS', 400, '经销商价格必须是大于 0 的整数分。');
    const effectiveFrom = businessDate(input.effectiveFrom) as string;
    const effectiveTo = businessDate(input.effectiveTo, false);
    if (effectiveTo && effectiveTo <= effectiveFrom)
        throw new DealerPriceError('DEALER_PRICE_INVALID_RANGE', 400, '结束日期必须晚于生效日期。');
    await assertDealerShop(db, shopId);
    await activeSalesUnit(db, salesUnitId);
    const record = await withTransaction(db, async () => {
        // Shared shop lock plus FOR SHARE rereads keep the dealer shop and active SKU valid through the price insert.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [dealerPriceShopLockKey(shopId)]);
        await assertDealerShop(db, shopId);
        const salesUnit = await activeSalesUnit(db, salesUnitId);
        const conflict = await db.database
            .prepare(`SELECT id FROM dealer_price_versions
         WHERE shop_id = ? AND sales_unit_id = ? AND status = 'active'
           AND (CAST(? AS TEXT) IS NULL OR effective_from < ?)
           AND (effective_to IS NULL OR effective_to > ?)
         LIMIT 1`)
            .get(shopId, salesUnitId, effectiveTo, effectiveTo, effectiveFrom);
        if (conflict)
            throw new DealerPriceError('DEALER_PRICE_RANGE_CONFLICT', 409, '该店铺与商品已有重叠的启用价格区间。');
        const version = Number((await db.database
            .prepare('SELECT COALESCE(MAX(version_no), 0) AS version FROM dealer_price_versions WHERE shop_id = ? AND sales_unit_id = ?')
            .get(shopId, salesUnitId) as {
            version: number;
        }).version ?? 0) + 1;
        const id = `DP-${randomUUID().slice(0, 12).toUpperCase()}`;
        const createdAt = new Date().toISOString();
        const record: DealerPriceRecord = {
            id,
            shopId,
            salesUnitId,
            salesUnitCode: salesUnit.code,
            salesUnitName: salesUnit.name,
            priceCents,
            effectiveFrom,
            effectiveTo,
            status: 'active',
            version,
            reason,
            createdAt,
            createdBy: actor.name
        };
        await db.database
            .prepare(`INSERT INTO dealer_price_versions
           (id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`)
            .run(id, shopId, salesUnitId, effectiveFrom, effectiveTo, version, JSON.stringify(record), createdAt, createdAt);
        await insertAuditLog(db, actor.name, '新增经销商价格版本', `经销商价格 ${id}`, { priceId: id, shopId, salesUnitId, version, effectiveFrom, effectiveTo });
        return record;
    });
    await reconcileDealerPriceMissingOrders(db, { shopId, salesUnitId }, actor);
    return record;
}
export async function archiveDealerPriceVersion(db: StagingDatabase, priceId: string, reasonValue: unknown, actor: DealerPriceActor): Promise<DealerPriceRecord> {
    const reason = requiredText(reasonValue, 'DEALER_PRICE_ARCHIVE_REASON_REQUIRED', '归档原因不能为空。');
    return await withTransaction(db, async () => {
        // Row lock prevents concurrent archive/update from auditing a stale active version.
        await db.database.prepare('SELECT id FROM dealer_price_versions WHERE id = ? FOR UPDATE').get(priceId);
        const previous = await loadRecord(db, priceId);
        if (!previous)
            throw new DealerPriceError('DEALER_PRICE_NOT_FOUND', 404, '经销商价格版本不存在。');
        if (previous.status !== 'active')
            throw new DealerPriceError('DEALER_PRICE_ALREADY_ARCHIVED', 409, '该经销商价格版本已经归档。');
        const archivedAt = new Date().toISOString();
        const next: DealerPriceRecord = { ...previous, status: 'archived', archiveReason: reason, archivedAt, archivedBy: actor.name };
        await db.database.prepare("UPDATE dealer_price_versions SET status = 'archived', data_json = ?, updated_at = ? WHERE id = ? AND status = 'active'")
            .run(JSON.stringify(next), archivedAt, priceId);
        await insertAuditLog(db, actor.name, '归档经销商价格版本', `经销商价格 ${priceId}`, {
            priceId,
            shopId: previous.shopId,
            salesUnitId: previous.salesUnitId,
            version: previous.version,
            reason
        });
        return next;
    });
}
export async function resolveDealerPrice(db: StagingDatabase, shopId: string, salesUnitId: string, businessDateValue: unknown): Promise<DealerPriceRecord | undefined> {
    const at = businessDate(businessDateValue) as string;
    const row = await db.database
        .prepare(`SELECT id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at
       FROM dealer_price_versions
       WHERE shop_id = ? AND sales_unit_id = ? AND status = 'active'
         AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?)
       ORDER BY effective_from DESC, version_no DESC LIMIT 1`)
        .get(shopId, salesUnitId, at, at) as DealerPriceRow | undefined;
    if (!row)
        return undefined;
    const salesUnit = await db.database.prepare('SELECT sales_unit_code, data_json FROM sales_units WHERE id = ?').get(salesUnitId) as {
        sales_unit_code: string;
        data_json: string;
    } | undefined;
    return publicRecord(row, salesUnit);
}
