import { createOutboundSourceReadCache, hydrateOutboundLineSources, readOutboundSourceRows,
    outboundSourceHash, parseSourceReference, referenceOutboundLineData, saveOutboundSourceRows,
    validateSourceRowReference, type SourceReference } from './outboundSourceStorage.js';
import { outboundSourceReferenceWritesEnabled } from './outboundSourceStoragePolicy.js';
import { normalizeLookupValue, resolveWarehouseShopValues } from './warehouseShopResolution.js';
import { createHash, randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import { OUTBOUND_AMOUNT_GRANULARITY } from '../data/salesAmountPolicy.js';
import type { StagingDatabase } from '../db/connection.js';
import { readExternalApiDataRevisionToken } from '../db/externalApiDataRevision.js';
import { WorkflowError } from './trialWorkflows.js';
import type { OutboundTemplateType, StandardOutboundImportRow } from './outboundXlsx.js';
import { nonNegativeMoneyFromDecimal } from './salesData/domain.js';
import { ensureGoodsCorrectionTask } from './masterDataCorrections.js';
import { getWarehouseImportTemplateBinding } from './importTemplates.js';
import { outboundAmountGroupId, outboundPackageIdentity } from './outboundAmountIdentity.js';
import { persistOutboundBatchAffectedOrders, uniqueOutboundBatchAffectedOrders, type OutboundBatchAffectedOrder } from './outboundBatchAffectedOrders.js';
import { preserveOutboundReconciliationDuring } from './outboundReconciliationProtection.js';
import { persistOutboundLineRegionProjection } from './outboundLineRegionProjection.js';
import { appendOutboundSourceFileAttempt, assertOutboundSourceFileWarehouse, completeOutboundSourceFileAttempt, restartOutboundSourceFileAttempt, type OutboundSourceFileOperator } from './outboundSourceFiles.js';
import { buildOutboundImportTaskEvidence, getEquivalentCompletedOutboundImportBatchId, getOutboundImportTaskMetadata, listOutboundImportTasks, type OutboundImportTaskMetadata, type OutboundImportTaskView } from './outboundImportTasks.js';
import { correctedSalesRegion, isSalesRegionMatch, isTerminalSalesRegion, listSalesRegionOptions, listSalesRegionProvinces, matchSalesRegion, SALES_REGION_DATASET_VERSION, type SalesRegionMatch } from './salesRegions.js';
type WarehouseResolution = {
    warehouseId: string;
    warehouseName: string;
    templateType: OutboundTemplateType;
    matchedBy: string;
};
type OutboundSourceType = 'manual_order' | 'offline_shop';
type StoredOutboundImportRow = StandardOutboundImportRow & { sourceIndex: number };
type MatchedOutboundRow = {
    sourceIndex: number;
    rowNo: number;
    systemOrderNo: string;
    sourceDocumentNo: string;
    sourceSubOrderNo: string;
    sourceLineKey: string;
    shopName: string;
    skuCode: string;
    productName: string;
    quantity: number;
    orderNo: string;
    expressNo: string;
    paidDate: string | null;
    outboundDate: string;
    shopId: string | null;
    salesUnitId: string | null;
    sourceValues?: Record<string, string | number | boolean | null>;
    sourceAmountCents?: number;
    sourceAmountDecimal?: string;
    sourceAmountField?: string;
    amountGranularity?: typeof OUTBOUND_AMOUNT_GRANULARITY;
    warehouseSalesRuleId?: string;
    region: SalesRegionMatch;
};
type ValidationError = {
    rowNo: number;
    field: string;
    code: string;
    message: string;
    value?: unknown;
    nonBlocking?: boolean;
};
type SkippedRows = {
    total: number;
    byReason: {
        empty: number;
        na: number;
        total: number;
    };
};
type PreviewValidation = {
    unmatchedSkuCodes: string[];
    blockedSkuCodes: string[];
    unmatchedSkuMappings: Array<{
        skuCode: string;
        productName: string;
    }>;
    unmatchedShops: string[];
    validationErrors: ValidationError[];
    matched: PreviewMatched;
};
type ImportMappingSnapshot = {
    templateId?: string;
    templateVersion?: number;
    templateBindingVersion?: number;
    templateOverride?: boolean;
    sheetName?: string;
    headerRow?: number;
    fields?: Record<string, string>;
    workbookFingerprint?: string;
    detectedAmountColumns?: string[];
    quantityOnly?: boolean;
    amountGranularity?: typeof OUTBOUND_AMOUNT_GRANULARITY;
};
type PublicImportMappingSummary = {
    sheetName?: string;
    headerRow?: number;
    fields: Record<string, string>;
    quantityOnly?: boolean;
    amount: {
        mapped: boolean;
        sourceColumn?: string;
        granularity?: typeof OUTBOUND_AMOUNT_GRANULARITY;
        snapshotRows: number;
        missingRows: number;
    };
};
type PreviewMatched = {
    rows: number;
    skuCodes: number;
    shops: number;
};
type PublicRegionMatchSummary = {
    datasetVersion: string;
    exact: number;
    partial: number;
    ambiguous: number;
    missing: number;
    unmatched: number;
};
type OverwriteImpactScope = {
    warehouseId: string;
    outboundDate: string;
    sourceDocumentNo?: string;
    orderNo?: string;
    expressNo?: string;
    rowCount: number;
    quantity: number;
};
type OverwriteImpact = {
    totalRows: number;
    totalQuantity: number;
    scopes: OverwriteImpactScope[];
};
type OutboundImportWriteMode = 'incremental' | 'replace_month' | 'replace_scope';
type OutboundImportScope = { mode: 'month_range' | 'exact_date'; start: string; end: string };

function isOverwriteWriteMode(mode: OutboundImportWriteMode | undefined): mode is Exclude<OutboundImportWriteMode, 'incremental'> {
    return mode === 'replace_month' || mode === 'replace_scope';
}
export type OutboundImportBatchPublic = {
    batchId: string;
    status: string;
    sourceFilename: string;
    sourceType?: string;
    sourceLabel?: string;
    settlementMonth?: string;
    importScope?: OutboundImportScope;
    writeMode: OutboundImportWriteMode;
    overwriteConfirmationRequired?: boolean;
    templateType: string;
    warehouse: {
        id: string;
        name: string;
        matchedBy: string;
    };
    period: {
        start: string | null;
        end: string | null;
    };
    rowCount: number;
    skippedRows: SkippedRows;
    unmatchedSkuCodes: string[];
    autoCreatableSkuCodes: string[];
    blockedSkuCodes: string[];
    unmatchedSkuMappings: Array<{
        skuCode: string;
        productName: string;
    }>;
    unmatchedShops: string[];
    validationErrors: ValidationError[];
    matched: PreviewMatched;
    overwriteImpact: OverwriteImpact;
    confirmable: boolean;
    recheckable: boolean;
    sourceFileRequired: boolean;
    processing?: {
        stage: 'queued' | 'matching' | 'confirming' | 'reconciling' | 'failed';
        processedRows: number;
        totalRows: number;
        progress: number;
        errorCode?: string;
        errorMessage?: string;
        remarkCount?: number;
    };
    mapping?: PublicImportMappingSummary;
    region?: PublicRegionMatchSummary;
    insertedRows?: number;
    updatedRows?: number;
    unchangedRows?: number;
    supersededRows?: number;
    removedRows?: number;
    replacedBatchCount?: number;
    deletedRemarkCount?: number;
    replacedByBatchId?: string;
    replacedAt?: string;
    postedAt?: string;
    postedBy?: string;
    outboundDates?: string[];
    recoveryTask?: Pick<OutboundImportTaskMetadata, 'taskState' | 'reason' | 'relatedBatchId'>;
    affectedOrders?: Array<{
        platform: string;
        shopId: string;
        orderNo: string;
    }>;
};
export type OutboundImportTaskHistoryItem = {
    batchId: string;
    taskType: 'warehouse_outbound';
    taskLabel: '仓库出库';
    status: string;
    sourceFilename: string;
    sourceType?: string;
    sourceLabel?: string;
    settlementMonth?: string;
    warehouseId: string;
    warehouseName: string;
    period: {
        start: string | null;
        end: string | null;
    };
    rowCount: number;
    issueCount: number;
    createdAt: string;
    postedAt?: string;
};
type StoredOutboundImportBatch = {
    id: string;
    warehouse_id: string;
    source_file_id?: string | null;
    source_filename: string;
    template_type: string;
    status: string;
    period_start: string | null;
    period_end: string | null;
    row_count: number;
    validation_json: string;
    data_json: unknown;
};
type OutboundDashboardFilters = {
    dateFrom?: string;
    dateTo?: string;
    warehouseId?: string;
    shopId?: string;
    productId?: string;
    salesUnitId?: string;
    includeGifts?: boolean;
    granularity?: OutboundDashboardGranularity;
};
type OutboundDashboardGranularity = 'total' | 'day' | 'week' | 'biweek' | 'month' | 'quarter' | 'year';
type OutboundDashboardPeriod = {
    periodStart?: string;
    periodEnd?: string;
};
type SalesAmountContribution = {
    amountCents: number;
    outboundDate: string;
    warehouseId: string;
    warehouseName: string;
    shopId: string;
    shopName: string;
    salesUnitId: string | null;
    salesUnitName: string;
    attributedUserId: string;
    attributedUserName: string;
    attributedUserRole: string;
    region?: SalesRegionMatch;
};
export type OutboundDetailAmountStatus = 'included' | 'package_shared' | 'missing' | 'conflict';
export type OutboundAmountAnalysisRow = {
    id: string;
    warehouse_id: string;
    shop_id: string;
    system_order_no?: string | null;
    source_sub_order_no?: string | null;
    source_sku_code?: string | null;
    outbound_date: string;
    order_no?: string | null;
    express_no?: string | null;
    remark_imported_allocation_cents?: number | null;
    remark_allocation_is_explicit?: boolean | null;
    data_json: unknown;
};
type OutboundDetailSourceRow = {
    id: string;
    batch_id: string;
    source_filename: string;
    warehouse_id: string;
    warehouse_name: string;
    shop_id: string;
    shop_name: string;
    shop_platform?: string | null;
    sales_unit_id: string | null;
    sales_unit_code: string;
    sales_unit_name: string;
    source_sku_code: string;
    source_product_name: string;
    source_document_no?: string | null;
    system_order_no?: string | null;
    source_sub_order_no?: string | null;
    quantity: number | string;
    outbound_date: string;
    paid_date: string | null;
    order_no: string | null;
    express_no: string | null;
    attributed_user_id?: string | null;
    attributed_user_name?: string | null;
    attributed_user_role?: string | null;
    remark_option_id?: string | null;
    remark_label?: string | null;
    remark_updated_by?: string | null;
    remark_updated_at?: string | null;
    remark_amount_rule_snapshot?: string | null;
    remark_imported_allocation_cents?: number | null;
    remark_allocation_is_explicit?: boolean | null;
    remark_reconciled_amount_cents?: number | null;
    remark_amount_is_manual?: boolean | null;
    data_json: unknown;
    region_correction_json?: unknown;
};
export type OutboundDetailAmountState = {
    status: OutboundDetailAmountStatus;
    amountCents?: number;
    issueId?: string;
    issueType?: 'missing_amount' | 'missing_identity' | 'invalid_granularity' | 'mixed_granularity' | 'package_amount_mismatch' | 'stale_allocation';
    issueMessage?: string;
    peerIds?: string[];
    amountGroupId?: string;
    importedAllocationCents?: number;
};
type SqlFilter = {
    whereSql: string;
    params: Array<string | number>;
};
type JsonRow = {
    data_json: unknown;
};
type NamedOption = {
    id: string;
    name: string;
    platform?: string;
};
const sourceTypeLabels: Record<OutboundSourceType, string> = {
    manual_order: '导入手工订单',
    offline_shop: '线下店铺'
};
const templateTypes: OutboundTemplateType[] = ['runjia_chuzhou', 'jingfa_chenzhou'];
const terminalSalesRegionCityCodes = listSalesRegionProvinces().flatMap((province) =>
    listSalesRegionOptions('city', province.code)
        .filter((city) => listSalesRegionOptions('district', city.code).length === 0)
        .map((city) => city.code)
);
function json(value: unknown) {
    return JSON.stringify(value);
}
function jsonValue<T>(value: unknown): T {
    return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}
function regionFromDataJson(value: unknown): SalesRegionMatch | undefined {
    try {
        const data = plainRecord(jsonValue<unknown>(value));
        return isSalesRegionMatch(data?.region) ? data.region : undefined;
    }
    catch {
        return undefined;
    }
}
function effectiveRegion(dataJson: unknown, correctionJson?: unknown) {
    return regionFromDataJson(correctionJson) ?? regionFromDataJson(dataJson);
}
function nowIso() {
    return new Date().toISOString();
}
function text(value: unknown, fallback = '') {
    if (value === undefined || value === null) {
        return fallback;
    }
    const normalized = String(value).trim();
    return normalized || fallback;
}
function skippedRows(): SkippedRows {
    return { total: 0, byReason: { empty: 0, na: 0, total: 0 } };
}
function isNaText(value: string) {
    return value.toLocaleLowerCase() === 'na';
}
function isMissingOrNa(value: unknown) {
    const normalized = text(value);
    return !normalized || isNaText(normalized);
}
function isTotalLabel(value: unknown) {
    const normalized = text(value).normalize('NFKC').replace(/\s+/g, '').replace(/[：:]$/, '');
    return normalized === '合计' || normalized === '总计';
}
function nonDataRowReason(row: StandardOutboundImportRow): keyof SkippedRows['byReason'] | undefined {
    const firstSourceValue = Object.values(row.sourceValues ?? {}).find((value) => text(value));
    const totalLabel = isTotalLabel(row.systemOrderNo) || isTotalLabel(firstSourceValue);
    if (totalLabel && [row.sourceSubOrderNo, row.skuCode, row.shippedAt].every(isMissingOrNa)) {
        return 'total';
    }
    const retainedValues = [
        row.systemOrderNo, row.sourceDocumentNo, row.sourceSubOrderNo, row.shopName,
        row.skuCode, row.productName, row.quantity, row.orderNo, row.expressNo,
        row.paidAt, row.shippedAt, row.salesAmount, row.shippingAddress,
        row.shippingProvince, row.shippingCity, row.shippingDistrict,
        ...Object.values(row.sourceValues ?? {})
    ].map((value) => text(value));
    if (!retainedValues.every((value) => !value || isNaText(value))) {
        return undefined;
    }
    return retainedValues.some(isNaText) ? 'na' : 'empty';
}
function plainRecord(value: unknown) {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
function fail(statusCode: number, code: string, publicMessage: string, details?: unknown): never {
    throw new WorkflowError(statusCode, code, publicMessage, details);
}
function normalizedOrderIdentity(value: unknown) {
    return text(value).normalize('NFKC').trim().toLocaleLowerCase();
}
function normalizedSourceDocumentIdentity(value: unknown) {
    return normalizedOrderIdentity(value);
}
function sourceLineIdentity(systemOrderNo: unknown, sourceSubOrderNo: unknown, skuCode: unknown) {
    return [systemOrderNo, sourceSubOrderNo, skuCode].map(normalizedOrderIdentity).join('\u001f');
}
function isOutboundSourceType(value: string): value is OutboundSourceType {
    return value === 'manual_order' || value === 'offline_shop';
}
function sourceTypeFromInput(input: Record<string, unknown>) {
    const value = text(input.sourceType ?? input.source_type);
    if (!value) {
        return undefined;
    }
    if (isOutboundSourceType(value)) {
        return value;
    }
    fail(400, 'OUTBOUND_IMPORT_SOURCE_TYPE_INVALID', '导入设定只能是导入手工订单或线下店铺。');
}
function templateTypeFromInput(input: Record<string, unknown>) {
    const value = text(input.templateType ?? input.template_type);
    return templateTypes.includes(value as OutboundTemplateType) ? (value as OutboundTemplateType) : undefined;
}
function settlementMonthFromInput(input: Record<string, unknown>) {
    const value = text(input.settlementMonth ?? input.settlement_month);
    if (!value) {
        return '';
    }
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
        return value;
    }
    fail(400, 'OUTBOUND_IMPORT_SETTLEMENT_MONTH_INVALID', '数据月份格式必须是 YYYY-MM。');
}
function importScopeFromInput(input: Record<string, unknown>, settlementMonth: string): OutboundImportScope | undefined {
    const start = text(input.dateFrom ?? input.date_from);
    const end = text(input.dateTo ?? input.date_to);
    if (!start && !end && settlementMonth) {
        const lastDay = new Date(Date.UTC(Number(settlementMonth.slice(0, 4)), Number(settlementMonth.slice(5, 7)), 0)).getUTCDate();
        return { mode: 'month_range', start: `${settlementMonth}-01`, end: `${settlementMonth}-${String(lastDay).padStart(2, '0')}` };
    }
    if (!start && !end) return undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || !dateValue(start) || !dateValue(end)) {
        fail(400, 'OUTBOUND_IMPORT_DATE_RANGE_INVALID', '导入日期范围必须是有效的 YYYY-MM-DD 日期。');
    }
    if (start > end) fail(422, 'OUTBOUND_IMPORT_DATE_RANGE_REVERSED', '导入开始日期不能晚于结束日期。');
    const mode = text(input.scopeMode ?? input.scope_mode) === 'exact_date' ? 'exact_date' : 'month_range';
    return { mode, start, end };
}
function monthsInDateRange(start: string, end: string) {
    const startYear = Number(start.slice(0, 4));
    const startMonth = Number(start.slice(5, 7));
    const endYear = Number(end.slice(0, 4));
    const endMonth = Number(end.slice(5, 7));
    const months: string[] = [];
    for (let value = startYear * 12 + startMonth - 1; value <= endYear * 12 + endMonth - 1; value += 1) {
        const year = Math.floor(value / 12);
        const month = value % 12 + 1;
        months.push(`${year}-${String(month).padStart(2, '0')}`);
    }
    return months;
}
function uniqueSorted(values: string[]) {
    return Array.from(new Set(values.filter(Boolean))).sort((left, right) => left.localeCompare(right, 'zh-Hans-CN'));
}
function placeholders(values: unknown[]) {
    return values.map(() => '?').join(', ');
}
function uniqueSkuMappings(values: Array<{
    skuCode: string;
    productName: string;
}>) {
    const bySkuCode = new Map<string, {
        skuCode: string;
        productName: string;
    }>();
    for (const value of values) {
        if (!value.skuCode || bySkuCode.has(value.skuCode)) {
            continue;
        }
        bySkuCode.set(value.skuCode, value);
    }
    return Array.from(bySkuCode.values()).sort((left, right) => left.skuCode.localeCompare(right.skuCode, 'zh-Hans-CN'));
}
function sortedOptions(options: NamedOption[]) {
    const seen = new Set<string>();
    return options
        .filter((option) => {
        if (!option.id || seen.has(option.id)) {
            return false;
        }
        seen.add(option.id);
        return true;
    })
        .sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN') || left.id.localeCompare(right.id));
}
function batchId() {
    return `OBI-${randomUUID().slice(0, 8).toUpperCase()}`;
}
function lineId() {
    return `OBL-${randomUUID().slice(0, 10).toUpperCase()}`;
}
async function audit(db: StagingDatabase, operator: string, action: string, target: string, payload: Record<string, unknown>) {
    await insertAuditLog(db, operator, action, target, payload);
}
async function withTransaction<T>(db: StagingDatabase, work: () => Promise<T>): Promise<T> {
    return db.transaction(async () => work());
}
function parseJson<T>(row: JsonRow | undefined) {
    return row ? ((typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json) as T) : undefined;
}
async function lockOpenSettlementMonth(db: StagingDatabase, settlementMonth: string) {
    // Advisory lock covers absent month rows; FOR UPDATE makes the month lock check atomic with outbound replacement writes.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`settlement-month:${settlementMonth}`]);
    const batch = await db.database.prepare('SELECT locked FROM month_close_batches WHERE settlement_month = ? FOR UPDATE').get<{ locked: number }>(settlementMonth);
    const snapshot = await db.database.prepare("SELECT locked FROM month_close_snapshots WHERE settlement_month = ? AND snapshot_type = 'month_close' FOR UPDATE").get<{ locked: number }>(settlementMonth);
    if (batch?.locked || snapshot?.locked)
        fail(409, 'SETTLEMENT_MONTH_LOCKED', `结算月份 ${settlementMonth} 已锁账，不能继续写入。`);
}
async function allWarehouses(db: StagingDatabase) {
    return await db.database
        .prepare("SELECT id, name, status, data_json FROM warehouses WHERE status <> 'archived' AND status <> '已归档' ORDER BY id")
        .all() as Array<{
        id: string;
        name: string;
        status: string;
        data_json: string;
    }>;
}
async function findWarehouseByImportName(db: StagingDatabase, importName: string) {
    const normalizedImportName = normalizeLookupValue(importName);
    const exact = (await allWarehouses(db)).find((row) => normalizeLookupValue(row.name) === normalizedImportName);
    if (exact) {
        return exact;
    }
    if (normalizedImportName.length < 2) {
        return undefined;
    }
    const matches = (await allWarehouses(db)).filter((row) => {
        const normalizedStoredName = normalizeLookupValue(row.name);
        return normalizedStoredName && (normalizedImportName.includes(normalizedStoredName) || normalizedStoredName.includes(normalizedImportName));
    });
    return matches.length === 1 ? matches[0] : undefined;
}
async function findWarehouseById(db: StagingDatabase, warehouseId: string) {
    if (!warehouseId) {
        return undefined;
    }
    return (await allWarehouses(db)).find((warehouse) => warehouse.id === warehouseId);
}
async function identifyWarehouseFromFilename(db: StagingDatabase, sourceFilename: string): Promise<WarehouseResolution> {
    const filename = text(sourceFilename);
    const normalized = normalizeLookupValue(filename);
    const candidates: Array<{
        keywords: string[];
        templateType: OutboundTemplateType;
        warehouseNames: string[];
        matchedBy: string;
    }> = [
        {
            keywords: ['润佳', '山药米饮'],
            templateType: 'runjia_chuzhou',
            warehouseNames: ['安徽滁州润佳仓', '滁州润佳仓', '润佳'],
            matchedBy: '润佳/山药米饮'
        },
        {
            keywords: ['郴州', '豆奶', '景发'],
            templateType: 'jingfa_chenzhou',
            warehouseNames: ['湖南郴州景发仓', '郴州景发仓', '景发'],
            matchedBy: '郴州/豆奶/景发'
        }
    ];
    const candidate = candidates.find((item) => item.keywords.some((keyword) => normalized.includes(normalizeLookupValue(keyword))));
    if (!candidate) {
        fail(422, 'OUTBOUND_IMPORT_WAREHOUSE_UNRECOGNIZED', '无法从文件名识别仓库，请确认文件名包含润佳、山药米饮、郴州、豆奶或景发。');
    }
    const warehouse = (await Promise.all(candidate.warehouseNames.map(async (name) => await findWarehouseByImportName(db, name)))).find(Boolean);
    if (!warehouse) {
        fail(422, 'OUTBOUND_IMPORT_WAREHOUSE_NOT_FOUND', `已识别模板 ${candidate.matchedBy}，但系统中没有对应仓库主数据。`);
    }
    return {
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        templateType: candidate.templateType,
        matchedBy: candidate.matchedBy
    };
}
async function resolveWarehouse(db: StagingDatabase, input: Record<string, unknown>, sourceFilename: string): Promise<WarehouseResolution> {
    const explicitWarehouseId = text(input.warehouseId ?? input.warehouse_id);
    if (!explicitWarehouseId) {
        return await identifyWarehouseFromFilename(db, sourceFilename);
    }
    const warehouse = await findWarehouseById(db, explicitWarehouseId);
    if (!warehouse) {
        fail(422, 'OUTBOUND_IMPORT_WAREHOUSE_NOT_FOUND', '所选导入仓库不存在或已归档。');
    }
    const templateType = templateTypeFromInput(input) ?? (await identifyWarehouseFromFilename(db, sourceFilename)).templateType;
    return {
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        templateType,
        matchedBy: '页面选择'
    };
}
function numberValue(value: unknown) {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === 'string' && value.trim()) {
        const parsed = Number(value.trim());
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}
function excelSerialDate(serial: number) {
    const utc = Math.round((serial - 25569) * 86400 * 1000);
    const date = new Date(utc);
    if (!Number.isFinite(date.getTime())) {
        return '';
    }
    return date.toISOString().slice(0, 10);
}
function formatCalendarDate(year: number, month: number, day: number) {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        return '';
    }
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function dateValue(value: unknown) {
    if (value instanceof Date && Number.isFinite(value.getTime())) {
        return value.toISOString().slice(0, 10);
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return excelSerialDate(value);
    }
    const valueText = text(value);
    if (!valueText) {
        return '';
    }
    const normalized = valueText.replace(/\//g, '-');
    const direct = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (direct) {
        return formatCalendarDate(Number(direct[1]), Number(direct[2]), Number(direct[3]));
    }
    const chinese = normalized.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日/);
    if (chinese) {
        return formatCalendarDate(Number(chinese[1]), Number(chinese[2]), Number(chinese[3]));
    }
    return '';
}
type OutboundRowLookupContext = {
    salesUnitIdsBySkuCode: Map<string, string>;
    knownSkuCodes: Set<string>;
    shopIdsByRawName: Map<string, string>;
    warehouseRulesByDate: Map<string, EffectiveWarehouseSalesRule>;
};
async function preloadOutboundRowLookups(db: StagingDatabase, sourceRows: StandardOutboundImportRow[], warehouseId: string, templateType?: OutboundTemplateType): Promise<OutboundRowLookupContext> {
    const skuCodes = uniqueSorted(sourceRows.map((row) => text(row.skuCode)));
    const salesUnitIdsBySkuCode = new Map<string, string>();
    const knownSkuCodes = new Set<string>();
    if (skuCodes.length > 0) {
        const normalizedSkuCodes = skuCodes.map((skuCode) => skuCode.toLocaleUpperCase());
        const rows = await db.database
            .prepare(`WITH active_units AS (
         SELECT id, sales_unit_code
         FROM sales_units
         WHERE status <> 'archived' AND status <> '已归档'
         UNION ALL
         SELECT id, sales_unit_code
         FROM sales_units_optional
         WHERE status <> 'archived' AND status <> '已归档'
       ),
       candidates AS (
         SELECT unit.id AS sales_unit_id,
                unit.sales_unit_code AS lookup_code,
                'direct' AS match_kind,
                unit.id AS candidate_order
         FROM active_units unit
         WHERE upper(unit.sales_unit_code) IN (${placeholders(normalizedSkuCodes)})
         UNION ALL
         SELECT codes.sales_unit_id,
                codes.shipping_code AS lookup_code,
                'legacy_mapping' AS match_kind,
                codes.id AS candidate_order
         FROM sales_unit_warehouse_codes codes
         JOIN active_units unit ON unit.id = codes.sales_unit_id
         WHERE upper(codes.shipping_code) IN (${placeholders(normalizedSkuCodes)})
           AND (codes.warehouse_id = ? OR codes.warehouse_id IS NULL OR codes.warehouse_id = '')
           AND codes.status <> 'archived'
           AND codes.status <> '已归档'
       )
       SELECT sales_unit_id, lookup_code, match_kind
       FROM candidates
       ORDER BY upper(lookup_code), match_kind, candidate_order`)
            .all(...normalizedSkuCodes, ...normalizedSkuCodes, warehouseId) as Array<{
            sales_unit_id: string | null;
            lookup_code: string;
            match_kind: 'direct' | 'legacy_mapping';
        }>;
        const directCandidatesBySkuCode = new Map<string, string[]>();
        const legacyCandidatesBySkuCode = new Map<string, string[]>();
        for (const row of rows) {
            const lookupKey = text(row.lookup_code).toLocaleUpperCase();
            const target = row.match_kind === 'direct' ? directCandidatesBySkuCode : legacyCandidatesBySkuCode;
            const candidates = target.get(lookupKey) ?? [];
            candidates.push(text(row.sales_unit_id));
            target.set(lookupKey, candidates);
        }
        for (const skuCode of skuCodes) {
            const lookupKey = skuCode.toLocaleUpperCase();
            const directMatches = uniqueSorted(directCandidatesBySkuCode.get(lookupKey) ?? []);
            const matches = directMatches.length > 0
                ? directMatches
                : uniqueSorted(legacyCandidatesBySkuCode.get(lookupKey) ?? []);
            if (matches.length === 1) {
                salesUnitIdsBySkuCode.set(skuCode, matches[0]);
            }
        }
        const knownRows = await db.database.prepare(`SELECT lookup_code
       FROM (
         SELECT sales_unit_code AS lookup_code FROM sales_units
         UNION ALL
         SELECT sales_unit_code AS lookup_code FROM sales_units_optional
         UNION ALL
         SELECT shipping_code AS lookup_code FROM sales_unit_warehouse_codes
       ) known_codes
       WHERE upper(lookup_code) IN (${placeholders(normalizedSkuCodes)})`).all(...normalizedSkuCodes) as Array<{ lookup_code: string }>;
        for (const row of knownRows) {
            knownSkuCodes.add(text(row.lookup_code).toLocaleUpperCase());
        }
    }
    const shopIdsByRawName = await resolveWarehouseShopValues(db, warehouseId, sourceRows.map((row) => text(row.shopName)));
    const warehouseRulesByDate = new Map<string, EffectiveWarehouseSalesRule>();
    const outboundDates = uniqueSorted(sourceRows.map((row) => dateValue(row.shippedAt)));
    if (templateType && outboundDates.length > 0) {
        const candidates = await db.database.prepare(`SELECT id, amount_field, amount_granularity, effective_from
     FROM warehouse_sales_rules
     WHERE warehouse_id = ? AND template_type = ? AND effective_from <= ? AND status = 'active'
     ORDER BY effective_from DESC, version_no DESC, created_at DESC, id DESC`).all(warehouseId, templateType, outboundDates[outboundDates.length - 1]) as Array<EffectiveWarehouseSalesRule & {
            effective_from: string;
        }>;
        for (const outboundDate of outboundDates) {
            const effective = candidates.find((candidate) => candidate.effective_from <= outboundDate);
            if (effective) {
                warehouseRulesByDate.set(outboundDate, effective);
            }
        }
    }
    return { salesUnitIdsBySkuCode, knownSkuCodes, shopIdsByRawName, warehouseRulesByDate };
}
function importMappingSnapshotFromInput(input: Record<string, unknown>): ImportMappingSnapshot {
    const raw = plainRecord(input.mappingSnapshot) ?? plainRecord(input.mapping_snapshot) ?? {};
    const rawFields = plainRecord(raw.fields);
    const fields = rawFields ? Object.fromEntries(Object.entries(rawFields).map(([key, value]) => [key, text(value)]).filter(([, value]) => value)) : undefined;
    return {
        ...(text(raw.templateId) ? { templateId: text(raw.templateId) } : {}),
        ...(Number.isInteger(numberValue(raw.templateVersion)) && Number(raw.templateVersion) > 0 ? { templateVersion: Number(raw.templateVersion) } : {}),
        ...(Number.isInteger(numberValue(raw.templateBindingVersion)) && Number(raw.templateBindingVersion) > 0 ? { templateBindingVersion: Number(raw.templateBindingVersion) } : {}),
        ...(typeof raw.templateOverride === 'boolean' ? { templateOverride: raw.templateOverride } : {}),
        ...(text(raw.sheetName) ? { sheetName: text(raw.sheetName) } : {}),
        ...(Number.isInteger(numberValue(raw.headerRow)) && Number(raw.headerRow) > 0 ? { headerRow: Number(raw.headerRow) } : {}),
        ...(fields ? { fields } : {}),
        ...(text(input.workbookFingerprint ?? input.workbook_fingerprint) ? { workbookFingerprint: text(input.workbookFingerprint ?? input.workbook_fingerprint) } : {}),
        ...(Array.isArray(raw.detectedAmountColumns) ? { detectedAmountColumns: raw.detectedAmountColumns.map((value) => text(value)).filter(Boolean) } : {}),
        ...(raw.quantityOnly === true ? { quantityOnly: true } : {}),
        amountGranularity: OUTBOUND_AMOUNT_GRANULARITY,
    };
}
function publicMappingSummary(snapshot: ImportMappingSnapshot | undefined, matchedRows: unknown[], totalRows: number): PublicImportMappingSummary | undefined {
    if (!snapshot?.fields) return undefined;
    const rows = matchedRows.map((value) => plainRecord(value) ?? {});
    const snapshotRows = rows.filter((row) => Number.isSafeInteger(row.sourceAmountCents) && Number(row.sourceAmountCents) >= 0).length;
    const sourceColumn = text(snapshot.fields.salesAmount);
    const regionFieldKeys = new Set(['shippingAddress', 'shippingProvince', 'shippingCity', 'shippingDistrict']);
    const publicFields = Object.fromEntries(Object.entries(snapshot.fields).filter(([key]) => !regionFieldKeys.has(key)));
    return {
        ...(snapshot.sheetName ? { sheetName: snapshot.sheetName } : {}),
        ...(snapshot.headerRow ? { headerRow: snapshot.headerRow } : {}),
        fields: publicFields,
        ...(snapshot.quantityOnly ? { quantityOnly: true } : {}),
        amount: {
            mapped: Boolean(sourceColumn) && !snapshot.quantityOnly,
            ...(sourceColumn ? { sourceColumn } : {}),
            granularity: OUTBOUND_AMOUNT_GRANULARITY,
            snapshotRows: snapshot.quantityOnly ? 0 : snapshotRows,
            missingRows: snapshot.quantityOnly ? 0 : sourceColumn ? Math.max(totalRows - snapshotRows, 0) : totalRows
        }
    };
}
function hasEffectiveMappingSnapshot(snapshot: ImportMappingSnapshot | undefined) {
    return Boolean(snapshot?.sheetName && snapshot.headerRow && snapshot.fields?.systemOrderNo && snapshot.fields?.sourceSubOrderNo && snapshot.fields?.skuCode && snapshot.fields?.quantity && snapshot.fields?.shippedAt);
}
function sourceRowsFromInput(input: Record<string, unknown>): StoredOutboundImportRow[] {
    const rawRows = Array.isArray(input.rows) ? input.rows : [];
    return rawRows.map((rawRow, index) => {
        const row = plainRecord(rawRow) ?? {};
        const rawSourceValues = plainRecord(row.sourceValues);
        const sourceValues = rawSourceValues
            ? Object.fromEntries(Object.entries(rawSourceValues).map(([key, value]) => [key, value === undefined ? null : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null ? value : String(value)]))
            : undefined;
        return {
            sourceIndex: index + 1,
            rowNo: Math.max(Math.trunc(numberValue(row.rowNo) ?? index + 1), 1),
            systemOrderNo: text(row.systemOrderNo),
            sourceDocumentNo: text(row.sourceDocumentNo),
            sourceSubOrderNo: text(row.sourceSubOrderNo),
            shopName: text(row.shopName),
            skuCode: text(row.skuCode),
            productName: text(row.productName),
            quantity: row.quantity,
            orderNo: text(row.orderNo),
            expressNo: text(row.expressNo),
            paidAt: row.paidAt,
            shippedAt: row.shippedAt,
            salesAmount: row.salesAmount,
            shippingAddress: row.shippingAddress,
            shippingProvince: row.shippingProvince,
            shippingCity: row.shippingCity,
            shippingDistrict: row.shippingDistrict,
            ...(sourceValues ? { sourceValues } : {}),
            ...(isSalesRegionMatch(row.regionMatch) ? { regionMatch: row.regionMatch } : {})
        };
    });
}
function sanitizedSourceRows(rows: StandardOutboundImportRow[]) {
    return rows.map((row, index) => ({
        sourceIndex: Math.max(Math.trunc(numberValue((row as StoredOutboundImportRow).sourceIndex) ?? index + 1), 1),
        rowNo: row.rowNo,
        systemOrderNo: row.systemOrderNo,
        sourceDocumentNo: row.sourceDocumentNo,
        sourceSubOrderNo: row.sourceSubOrderNo,
        shopName: row.shopName,
        skuCode: row.skuCode,
        productName: row.productName,
        quantity: row.quantity,
        orderNo: row.orderNo,
        expressNo: row.expressNo,
        paidAt: row.paidAt,
        shippedAt: row.shippedAt,
        salesAmount: row.salesAmount,
        ...(row.sourceValues ? { sourceValues: row.sourceValues } : {}),
        regionMatch: matchSalesRegion({
            address: row.shippingAddress,
            province: row.shippingProvince,
            city: row.shippingCity,
            district: row.shippingDistrict,
            snapshot: row.regionMatch
        })
    } satisfies StoredOutboundImportRow));
}
const OUTBOUND_IMPORT_ROW_CHUNK_SIZE = 500;

function matchedRowWithoutSourceValues(row: MatchedOutboundRow) {
    const stored = { ...row };
    delete stored.sourceValues;
    return stored;
}

async function persistOutboundImportRows(
    db: StagingDatabase,
    batchId: string,
    sourceRows: StandardOutboundImportRow[],
    matchedRows: MatchedOutboundRow[] = []
) {
    const matchedBySourceIndex = new Map(matchedRows.map((row) => [row.sourceIndex, matchedRowWithoutSourceValues(row)]));
    const sanitized = sanitizedSourceRows(sourceRows);
    const batch = await db.database.prepare(`SELECT warehouse_id, template_type, data_json
      FROM warehouse_outbound_import_batches WHERE id = ?`).get<{ warehouse_id: string; template_type: string; data_json: unknown }>(batchId);
    if (!batch) fail(409, 'OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED', '来源批次不存在。');
    const existing = await db.database.prepare(`SELECT row_no, source_json FROM warehouse_outbound_import_rows
      WHERE batch_id = ?`).all<{ row_no: number; source_json: unknown }>(batchId);
    const priorByIndex = new Map(existing.map(row => [row.row_no, plainRecord(jsonValue(row.source_json))]));
    // Old inline rows retain their representation. Only new source-bearing rows
    // or rows already using the versioned reader are saved as immutable artifacts.
    const hasRawCells = sanitized.some(row => row.sourceValues !== undefined);
    const referenceWritesEnabled = outboundSourceReferenceWritesEnabled(db);
    const needsArtifact = referenceWritesEnabled && sanitized.some(row => {
        const prior = priorByIndex.get(row.sourceIndex);
        return prior ? Boolean(prior.sourceStorage) : hasRawCells;
    });
    const batchData = plainRecord(jsonValue(batch.data_json));
    const references: Array<SourceReference | undefined> = needsArtifact ? await saveOutboundSourceRows(db, batch.warehouse_id,
        JSON.parse(JSON.stringify(sanitized)) as Record<string, unknown>[], {
            parserVersion: 'outbound-source-v1', schemaVersion: 'outbound-source-v1',
            templateType: batch.template_type, mappingSnapshot: batchData?.mappingSnapshot ?? null
        }) : sanitized.map(row => {
            const prior = priorByIndex.get(row.sourceIndex)?.sourceStorage;
            if (!prior) return undefined;
            // Disabling new writes never rewrites existing references. The
            // unchanged immutable source can still be rechecked and confirmed.
            return validateSourceRowReference(JSON.parse(JSON.stringify(row)) as Record<string, unknown>, prior);
        });
    // This table is new in the current release. Keep local/pre-release databases
    // created by an earlier iteration readable without rewriting a potentially
    // large payload column during normal startup migration.
    const payloadColumn = await db.query<{ data_type: string }>(`SELECT data_type
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'warehouse_outbound_import_rows'
        AND column_name = 'source_json'`);
    const jsonbPayload = payloadColumn.rows[0]?.data_type === 'jsonb';
    const sourceExpression = jsonbPayload ? "entry -> 'source'" : "(entry -> 'source')::text";
    const matchedExpression = jsonbPayload
        ? "entry -> 'matched'"
        : "CASE WHEN entry -> 'matched' = 'null'::jsonb THEN NULL ELSE (entry -> 'matched')::text END";
    for (let offset = 0; offset < sanitized.length; offset += OUTBOUND_IMPORT_ROW_CHUNK_SIZE) {
        const chunk = sanitized.slice(offset, offset + OUTBOUND_IMPORT_ROW_CHUNK_SIZE).map((sourceRow, index) => ({
            // row_no is the stable source order, not the workbook's displayed row
            // number. Programmatic imports can legally contain repeated rowNo values,
            // and skipped summary rows must not consume a matched data-row result.
            storageRowNo: sourceRow.sourceIndex ?? offset + index + 1,
            source: references[offset + index] && (priorByIndex.get(sourceRow.sourceIndex)?.sourceStorage
                || !priorByIndex.has(sourceRow.sourceIndex))
                ? { sourceStorage: references[offset + index] } : sourceRow,
            matched: matchedBySourceIndex.get(sourceRow.sourceIndex) ?? null
        }));
        await db.query(`INSERT INTO warehouse_outbound_import_rows
          (batch_id, row_no, source_json, matched_json, created_at, updated_at)
          SELECT $1, (entry ->> 'storageRowNo')::integer, ${sourceExpression},
            ${matchedExpression},
            CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
          FROM jsonb_array_elements($2::jsonb) AS entry
          ON CONFLICT (batch_id, row_no) DO UPDATE SET
            source_json = EXCLUDED.source_json,
            matched_json = COALESCE(EXCLUDED.matched_json, warehouse_outbound_import_rows.matched_json),
            updated_at = CURRENT_TIMESTAMP`, [batchId, json(chunk)]);
    }
}

async function persistedOutboundImportSourceRows(db: StagingDatabase, batchId: string) {
    const rows = await db.database.prepare(`SELECT source.source_json, batch.warehouse_id
      FROM warehouse_outbound_import_rows source
      JOIN warehouse_outbound_import_batches batch ON batch.id = source.batch_id
      WHERE source.batch_id = ?
      ORDER BY source.row_no`).all(batchId) as Array<{ source_json: unknown; warehouse_id: string }>;
    if (rows.length === 0) return undefined;
    const decoded = await readOutboundSourceRows(db, rows[0]!.warehouse_id, rows.map(row => jsonValue(row.source_json)));
    return sourceRowsFromInput({ rows: decoded });
}
async function outboundImportSourceReferences(db: StagingDatabase, batchId: string) {
    const rows = await db.database.prepare(`SELECT row_no, source_json FROM warehouse_outbound_import_rows
      WHERE batch_id = ? ORDER BY row_no`).all<{ row_no: number; source_json: unknown }>(batchId);
    const references = new Map<number, SourceReference>();
    for (const row of rows) {
        const data = plainRecord(jsonValue(row.source_json));
        if (data?.sourceStorage) references.set(row.row_no, data.sourceStorage as SourceReference);
    }
    return references;
}

async function sourceRowsForStoredBatch(db: StagingDatabase, batchId: string, storedData: Record<string, unknown>) {
    const persisted = await persistedOutboundImportSourceRows(db, batchId);
    if (persisted) return persisted;
    return Array.isArray(storedData.sourceRows)
        ? sourceRowsFromInput({ rows: storedData.sourceRows })
        : undefined;
}
async function recordWarehouseShopFieldHistory(
    db: StagingDatabase,
    batchId: string,
    warehouseId: string,
    rows: StandardOutboundImportRow[]
) {
    const counts = new Map<string, number>();
    for (const row of rows) {
        const sourceShopValue = text(row.shopName);
        if (sourceShopValue) counts.set(sourceShopValue, (counts.get(sourceShopValue) ?? 0) + 1);
    }
    const insert = db.database.prepare(`INSERT INTO warehouse_shop_field_history
      (id, warehouse_id, batch_id, source_shop_value, occurrence_count, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT (id) DO NOTHING`);
    for (const [sourceShopValue, occurrenceCount] of counts) {
        const identity = createHash('md5').update(`${warehouseId}\u001f${batchId}\u001f${sourceShopValue}`).digest('hex');
        await insert.run(`WH-SHOP-HIST-${identity}`, warehouseId, batchId, sourceShopValue, occurrenceCount);
    }
}
function publicRegionSummary(rows: MatchedOutboundRow[]): PublicRegionMatchSummary {
    const summary: PublicRegionMatchSummary = {
        datasetVersion: SALES_REGION_DATASET_VERSION,
        exact: 0,
        partial: 0,
        ambiguous: 0,
        missing: 0,
        unmatched: 0
    };
    for (const row of rows) summary[row.region.status] += 1;
    return summary;
}
type EffectiveWarehouseSalesRule = {
    id: string;
    amount_field: string;
    amount_granularity: 'line' | 'package';
};
function dataRowsFromSourceRows(sourceRows: StandardOutboundImportRow[]) {
    const skipped = skippedRows();
    const rows: StandardOutboundImportRow[] = [];
    for (const row of sourceRows) {
        const reason = nonDataRowReason(row);
        if (reason) {
            skipped.total += 1;
            skipped.byReason[reason] += 1;
            continue;
        }
        rows.push(row);
    }
    return { rows, skipped };
}
async function validateAndMatchRows(db: StagingDatabase, sourceRows: StandardOutboundImportRow[], warehouseId: string, settlementMonth = '', templateType?: OutboundTemplateType, mappingSnapshot?: ImportMappingSnapshot, importScope?: OutboundImportScope) {
    const validationErrors: ValidationError[] = [];
    const matchedRows: MatchedOutboundRow[] = [];
    const unmatchedSkuCodes: string[] = [];
    const blockedSkuCodes: string[] = [];
    const unmatchedSkuMappings: Array<{
        skuCode: string;
        productName: string;
    }> = [];
    const unmatchedShops: string[] = [];
    let matchedSkuCodes = 0;
    let matchedShops = 0;
    const lookupContext = await preloadOutboundRowLookups(db, sourceRows, warehouseId, templateType);
    const amountSelected = Boolean(mappingSnapshot?.fields?.salesAmount) && !mappingSnapshot?.quantityOnly;
    for (const row of sourceRows) {
        const rowNo = row.rowNo;
        const systemOrderNo = text(row.systemOrderNo);
        const sourceDocumentNo = text(row.sourceDocumentNo);
        const sourceSubOrderNo = text(row.sourceSubOrderNo);
        const shopName = text(row.shopName);
        const skuCode = text(row.skuCode);
        const quantity = numberValue(row.quantity);
        const outboundDate = dateValue(row.shippedAt);
        const paidDate = dateValue(row.paidAt);
        const salesUnitId = skuCode ? lookupContext.salesUnitIdsBySkuCode.get(skuCode) : undefined;
        const shopId = shopName ? lookupContext.shopIdsByRawName.get(shopName) : undefined;
        const orderNo = text(row.orderNo);
        const expressNo = text(row.expressNo);
        const warehouseRule = lookupContext.warehouseRulesByDate.get(outboundDate);
        const region = matchSalesRegion({
            address: row.shippingAddress,
            province: row.shippingProvince,
            city: row.shippingCity,
            district: row.shippingDistrict,
            snapshot: row.regionMatch
        });
        let amountSnapshot: Pick<MatchedOutboundRow, 'sourceAmountCents' | 'sourceAmountDecimal' | 'sourceAmountField' | 'amountGranularity' | 'warehouseSalesRuleId'> = {};
        const amountGranularity = OUTBOUND_AMOUNT_GRANULARITY;
        if (amountSelected) {
            try {
                const amount = nonNegativeMoneyFromDecimal(row.salesAmount, '仓库销售金额');
                amountSnapshot = {
                    sourceAmountCents: amount.cents,
                    sourceAmountDecimal: amount.sourceDecimal,
                    sourceAmountField: mappingSnapshot!.fields!.salesAmount,
                    amountGranularity,
                    ...(warehouseRule ? { warehouseSalesRuleId: warehouseRule.id } : {})
                };
            }
            catch {
                validationErrors.push({
                    rowNo,
                    field: 'salesAmount',
                    code: 'WAREHOUSE_SALES_AMOUNT_INVALID',
                    message: `已选择的销售金额列「${mappingSnapshot!.fields!.salesAmount}」必须是非负有效数字。`,
                    value: row.salesAmount,
                    nonBlocking: true
                });
            }
        }
        if (!shopName) {
            validationErrors.push({ rowNo, field: 'shopName', code: 'SHOP_REQUIRED', message: '店铺为空；原表行仍会导入，店铺暂不关联。', nonBlocking: true });
        }
        else if (!shopId) {
            unmatchedShops.push(shopName);
        }
        else {
            matchedShops += 1;
        }
        if (!skuCode) {
            validationErrors.push({ rowNo, field: 'skuCode', code: 'SKU_REQUIRED', message: '货品编号不能为空。' });
        }
        if (!systemOrderNo) validationErrors.push({ rowNo, field: 'systemOrderNo', code: 'SYSTEM_ORDER_NO_REQUIRED', message: '系统单号不能为空；它与明细子单号、货品编号共同构成唯一身份。' });
        if (!sourceSubOrderNo) validationErrors.push({ rowNo, field: 'sourceSubOrderNo', code: 'SOURCE_SUB_ORDER_NO_REQUIRED', message: '明细子单号不能为空；它与系统单号、货品编号共同构成唯一身份。' });
        if (!salesUnitId) {
            unmatchedSkuCodes.push(skuCode);
            unmatchedSkuMappings.push({ skuCode, productName: text(row.productName, skuCode) });
            if (lookupContext.knownSkuCodes.has(skuCode.toLocaleUpperCase())) {
                blockedSkuCodes.push(skuCode);
            }
        }
        else {
            matchedSkuCodes += 1;
        }
        if (quantity === undefined) {
            validationErrors.push({ rowNo, field: 'quantity', code: 'QUANTITY_INVALID', message: '货品数量必须是有效数字。', value: row.quantity });
        }
        else if (quantity < 0) {
            validationErrors.push({ rowNo, field: 'quantity', code: 'QUANTITY_NEGATIVE', message: '货品数量不能小于 0。', value: row.quantity });
        }
        if (!outboundDate) {
            validationErrors.push({ rowNo, field: 'shippedAt', code: 'SHIPPED_AT_INVALID', message: '发货时间必须是可解析日期。', value: row.shippedAt });
        }
        else if (importScope && settlementMonth && importScope.start === `${settlementMonth}-01` && importScope.end.startsWith(`${settlementMonth}-`) && !outboundDate.startsWith(`${settlementMonth}-`)) {
            validationErrors.push({
                rowNo,
                field: 'settlementMonth',
                code: 'OUTBOUND_MONTH_MISMATCH',
                message: `发货日期不属于所选数据月份 ${settlementMonth}。`,
                value: outboundDate
            });
        }
        else if (importScope && (outboundDate < importScope.start || outboundDate > importScope.end)) {
            validationErrors.push({
                rowNo,
                field: 'importScope',
                code: 'OUTBOUND_DATE_OUT_OF_RANGE',
                message: `发货日期不属于所选导入范围 ${importScope.start} 至 ${importScope.end}。`,
                value: outboundDate
            });
        }
        else if (!importScope && settlementMonth && !outboundDate.startsWith(`${settlementMonth}-`)) {
            validationErrors.push({
                rowNo,
                field: 'settlementMonth',
                code: 'OUTBOUND_MONTH_MISMATCH',
                message: `发货日期不属于所选数据月份 ${settlementMonth}。`,
                value: outboundDate
            });
        }
        if (row.paidAt !== undefined && text(row.paidAt) && !paidDate) {
            validationErrors.push({ rowNo, field: 'paidAt', code: 'PAID_AT_INVALID', message: '付款时间无法识别；原值仍会保留并继续导入。', value: row.paidAt, nonBlocking: true });
        }
        if (!orderNo) {
            validationErrors.push({ rowNo, field: 'orderNo', code: 'ORDER_NO_REQUIRED', message: '订单编号为空；原表行仍会按唯一身份导入。', nonBlocking: true });
        }
        if (!expressNo) {
            validationErrors.push({
                rowNo,
                field: 'expressNo',
                code: 'EXPRESS_NO_REQUIRED',
                message: '出库单号/快递单号为空；原表行仍会按唯一身份导入。',
                nonBlocking: true
            });
        }
        matchedRows.push({
            sourceIndex: Math.max(Math.trunc(numberValue((row as StoredOutboundImportRow).sourceIndex) ?? rowNo), 1),
            rowNo,
            systemOrderNo,
            sourceDocumentNo,
            sourceSubOrderNo,
            sourceLineKey: sourceLineIdentity(systemOrderNo, sourceSubOrderNo, skuCode),
            shopName,
            skuCode,
            productName: text(row.productName),
            quantity: quantity ?? 0,
            orderNo,
            expressNo,
            paidDate: paidDate || null,
            outboundDate,
            shopId: shopId ?? null,
            salesUnitId: salesUnitId ?? null,
            ...(row.sourceValues ? { sourceValues: row.sourceValues } : {}),
            region,
            ...amountSnapshot
        });
    }
    const sourceLineRows = new Map<string, number>();
    for (const row of matchedRows) {
        if (!row.systemOrderNo || !row.sourceSubOrderNo || !row.skuCode) continue;
        const key = row.sourceLineKey;
        const firstRowNo = sourceLineRows.get(key);
        if (firstRowNo !== undefined) {
            validationErrors.push({
                rowNo: row.rowNo,
                field: 'sourceSubOrderNo',
                code: 'SOURCE_LINE_IDENTITY_DUPLICATE',
                message: `与第 ${firstRowNo} 行的系统单号、明细子单号和货品编号完全相同，不能重复导入。`
            });
        }
        else {
            sourceLineRows.set(key, row.rowNo);
        }
    }
    const detectedAmountColumns = mappingSnapshot?.detectedAmountColumns ?? [];
    if (!mappingSnapshot?.quantityOnly && !mappingSnapshot?.fields?.salesAmount && detectedAmountColumns.length > 0) {
        validationErrors.push({
            rowNo: mappingSnapshot?.headerRow ?? 1,
            field: 'salesAmount',
            code: 'SALES_AMOUNT_MAPPING_REQUIRED',
            message: `文件包含金额列“${detectedAmountColumns.join('、')}”但未设置销售金额识别；原表仍会完整导入，销售金额暂留空。`,
            nonBlocking: true
        });
    }
    return {
        matchedRows,
        validation: {
            unmatchedSkuCodes: uniqueSorted(unmatchedSkuCodes),
            blockedSkuCodes: uniqueSorted(blockedSkuCodes),
            unmatchedSkuMappings: uniqueSkuMappings(unmatchedSkuMappings),
            unmatchedShops: uniqueSorted(unmatchedShops),
            validationErrors,
            matched: {
                rows: sourceRows.length,
                skuCodes: matchedSkuCodes,
                shops: matchedShops
            }
        } satisfies PreviewValidation
    };
}
function confirmable(validation: PreviewValidation) {
    return (validation.blockedSkuCodes ?? []).length === 0
        && validation.validationErrors.every((error) => error.nonBlocking === true);
}
function autoCreatableSkuCodes(validation: PreviewValidation) {
    const blocked = new Set(validation.blockedSkuCodes ?? []);
    return validation.unmatchedSkuCodes.filter((code) => !blocked.has(code));
}
function confirmedPendingGoodsCodes(input: Record<string, unknown>, validation: PreviewValidation) {
    const expected = uniqueSorted(autoCreatableSkuCodes(validation).map((code) => code.toLocaleUpperCase()));
    const confirmed = uniqueSorted(stringValues(input.confirmedPendingGoodsCodes ?? input.confirmed_pending_goods_codes)
        .map((code) => code.toLocaleUpperCase()));
    if (expected.length !== confirmed.length || expected.some((code, index) => code !== confirmed[index])) {
        const confirmedSet = new Set(confirmed);
        const missing = expected.filter((code) => !confirmedSet.has(code));
        fail(
            422,
            'OUTBOUND_IMPORT_PENDING_GOODS_CONFIRMATION_REQUIRED',
            missing.length > 0
                ? `请逐条确认本次将创建的待校正货品：${missing.join('、')}。`
                : '待创建货品确认与当前批次不一致，请重新检查后逐条确认。'
        );
    }
    return new Set(confirmed);
}
async function provisionPendingGoodsForOutbound(
    db: StagingDatabase,
    warehouseId: string,
    sourceBatchId: string,
    mappings: PreviewValidation['unmatchedSkuMappings'],
    operator: string
) {
    const created: Array<{ salesUnitId: string; goodsCode: string }> = [];
    const activeEcommerceManagers = await db.database.prepare(`SELECT users.id, users.name
       FROM users
       JOIN roles ON roles.id = users.role_id
       WHERE users.status = '启用'
         AND roles.id = 'ecommerce_manager'
         AND COALESCE(roles.data_json ->> 'status', '启用') = '启用'
       ORDER BY users.id`).all() as Array<{ id: string; name: string }>;
    const pendingGoodsOwner = activeEcommerceManagers.length === 1
        ? `${activeEcommerceManagers[0].id} / ${activeEcommerceManagers[0].name}`
        : '';
    for (const mapping of uniqueSkuMappings(mappings)) {
        const goodsCode = text(mapping.skuCode);
        if (!goodsCode) continue;
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit-code:${goodsCode.toLocaleUpperCase()}`]);
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit-warehouse-code:${goodsCode.toLocaleUpperCase()}`]);
        const existing = await db.database.prepare(`SELECT id
       FROM (
         SELECT id, sales_unit_code FROM sales_units WHERE status <> 'archived' AND status <> '已归档'
         UNION ALL
         SELECT id, sales_unit_code FROM sales_units_optional WHERE status <> 'archived' AND status <> '已归档'
       ) units
       WHERE upper(sales_unit_code) = upper(?)
       ORDER BY id
       LIMIT 1`).get(goodsCode) as { id: string } | undefined;
        if (existing) continue;
        const existingMapping = await db.database.prepare(
            'SELECT id FROM sales_unit_warehouse_codes WHERE upper(shipping_code) = upper(?) ORDER BY id LIMIT 1'
        ).get(goodsCode) as { id: string } | undefined;
        // An existing mapping outside the selected warehouse is a real identity conflict,
        // not a new SKU. Keep the import fail-closed instead of creating a duplicate good.
        if (existingMapping) continue;

        const salesUnitId = `SU-${randomUUID().slice(0, 8).toUpperCase()}`;
        const goodsName = text(mapping.productName, goodsCode);
        const row = {
            salesUnitId,
            salesUnitCode: goodsCode,
            name: goodsName,
            productId: '',
            productCode: '',
            productName: '',
            components: [],
            componentsSummary: '',
            owner: pendingGoodsOwner,
            listingStatus: '停用',
            status: '停用',
            codeReviewStatus: 'pending',
            codeReviewLabel: '待校正货品编号与组成产品',
            importedSourceCode: goodsCode,
            importedWarehouseId: warehouseId,
            createdFrom: 'outbound_import',
            qty30d: 0,
            netSales30d: 0,
            grossProfit30d: 0
        };
        await db.database.prepare(`INSERT INTO sales_units_optional
       (id, product_id, sales_unit_code, status, data_json, updated_at)
       VALUES (?, '', ?, '停用', ?, CURRENT_TIMESTAMP)`).run(salesUnitId, goodsCode, json(row));

        const mappingId = `SUWC-${randomUUID().slice(0, 8).toUpperCase()}`;
        await db.database.prepare(`INSERT INTO sales_unit_warehouse_codes
         (id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, '有效', ?, CURRENT_TIMESTAMP)`).run(
            mappingId,
            goodsCode,
            goodsName,
            warehouseId,
            salesUnitId,
            json({
                id: mappingId,
                shippingCode: goodsCode,
                productName: goodsName,
                warehouseId,
                salesUnitId,
                source: 'outbound_import',
                reviewStatus: 'pending'
            })
        );
        await ensureGoodsCorrectionTask(db, {
            goodsId: salesUnitId,
            sourceBatchId,
            goodsCode,
            goodsName,
            requestedBy: operator
        });
        created.push({ salesUnitId, goodsCode });
    }
    if (created.length > 0) {
        await audit(db, operator, '确认创建待校正货品', `仓库 ${warehouseId}`, {
            warehouseId,
            createdCount: created.length,
            goodsCodes: created.map((item) => item.goodsCode)
        });
    }
    return created;
}
function periodFromRows(rows: MatchedOutboundRow[]) {
    const dates = uniqueSorted(rows.map((row) => row.outboundDate));
    return {
        periodStart: dates[0] ?? null,
        periodEnd: dates[dates.length - 1] ?? null
    };
}
type AffectedOutboundOrder = OutboundBatchAffectedOrder;
async function affectedOrdersForConfirmation(
    db: StagingDatabase,
    rows: MatchedOutboundRow[],
    warehouseId: string,
    settlementMonth: string,
    replacementScope?: { start: string; end: string }
) {
    const shopIds = uniqueSorted(rows.map((row) => text(row.shopId)).filter(Boolean));
    const shops = shopIds.length > 0
        ? await db.database.prepare(`SELECT id, platform FROM platform_shops WHERE id IN (${placeholders(shopIds)})`).all(...shopIds) as Array<{ id: string; platform: string }>
        : [];
    const platforms = new Map(shops.map((row) => [row.id, text(row.platform)]));
    const incoming = rows.map((row) => ({
        platform: platforms.get(text(row.shopId)) ?? '',
        shopId: text(row.shopId),
        orderNo: text(row.orderNo)
    }));
    const systemOrders = uniqueSorted(rows.map((row) => normalizedOrderIdentity(row.systemOrderNo)).filter(Boolean));
    const replaced = replacementScope
        ? await db.database.prepare(`SELECT DISTINCT shop.platform, line.shop_id AS "shopId", line.order_no AS "orderNo"
          FROM warehouse_outbound_lines line
          JOIN platform_shops shop ON shop.id = line.shop_id
          WHERE line.warehouse_id = ? AND line.outbound_date BETWEEN ? AND ? AND line.status = 'active'
            AND line.order_no IS NOT NULL AND TRIM(line.order_no) <> ''`).all(warehouseId, replacementScope.start, replacementScope.end) as AffectedOutboundOrder[]
        : systemOrders.length > 0
        ? await db.database.prepare(`SELECT DISTINCT shop.platform, line.shop_id AS "shopId", line.order_no AS "orderNo"
          FROM warehouse_outbound_lines line
          JOIN platform_shops shop ON shop.id = line.shop_id
          WHERE line.warehouse_id = ? AND line.normalized_system_order_no IN (${placeholders(systemOrders)}) AND line.status = 'active'
            AND line.order_no IS NOT NULL AND TRIM(line.order_no) <> ''`).all(warehouseId, ...systemOrders) as AffectedOutboundOrder[]
        : settlementMonth
        ? await db.database.prepare(`SELECT DISTINCT shop.platform, line.shop_id AS "shopId", line.order_no AS "orderNo"
          FROM warehouse_outbound_lines line
          JOIN platform_shops shop ON shop.id = line.shop_id
          WHERE line.warehouse_id = ? AND line.outbound_date LIKE ? AND line.status = 'active'
            AND line.order_no IS NOT NULL AND TRIM(line.order_no) <> ''`).all(warehouseId, `${settlementMonth}-%`) as AffectedOutboundOrder[]
        : [];
    return uniqueOutboundBatchAffectedOrders([...replaced, ...incoming]);
}
function compactedBatchAuditSummary(batch: OutboundImportBatchPublic, input: {
    replacementBatchId: string;
    replacedAt: string;
    removedScope: { start: string; end: string };
    removedMonth?: string;
    fullyReplaced: boolean;
}) {
    return {
        batchId: batch.batchId,
        status: input.fullyReplaced ? 'replaced' : batch.status,
        sourceFilename: batch.sourceFilename,
        ...(batch.sourceType ? { sourceType: batch.sourceType } : {}),
        ...(batch.sourceLabel ? { sourceLabel: batch.sourceLabel } : {}),
        ...(batch.settlementMonth ? { settlementMonth: batch.settlementMonth } : {}),
        writeMode: batch.writeMode,
        templateType: batch.templateType,
        warehouse: batch.warehouse,
        period: batch.period,
        rowCount: batch.rowCount,
        skippedRows: batch.skippedRows,
        matched: batch.matched,
        overwriteImpact: {
            totalRows: batch.overwriteImpact.totalRows,
            totalQuantity: batch.overwriteImpact.totalQuantity,
            scopes: []
        },
        confirmable: false,
        recheckable: false,
        sourceFileRequired: false,
        ...(batch.insertedRows !== undefined ? { insertedRows: batch.insertedRows } : {}),
        ...(batch.supersededRows !== undefined ? { supersededRows: batch.supersededRows } : {}),
        ...(batch.postedAt ? { postedAt: batch.postedAt } : {}),
        ...(batch.postedBy ? { postedBy: batch.postedBy } : {}),
        ...(input.fullyReplaced ? {
            replacedByBatchId: input.replacementBatchId,
            replacedAt: input.replacedAt
        } : input.removedMonth ? {
            monthlyDetailsRemoved: {
                settlementMonth: input.removedMonth,
                replacementBatchId: input.replacementBatchId,
                removedAt: input.replacedAt
            }
        } : {
            detailsRemoved: {
                dateFrom: input.removedScope.start,
                dateTo: input.removedScope.end,
                replacementBatchId: input.replacementBatchId,
                removedAt: input.replacedAt
            }
        })
    };
}
function outboundLineData(row: MatchedOutboundRow) {
    return {
        ...(row.systemOrderNo ? { systemOrderNo: row.systemOrderNo } : {}),
        ...(row.sourceAmountCents !== undefined ? { sourceAmountCents: row.sourceAmountCents } : {}),
        ...(row.sourceAmountDecimal !== undefined ? { sourceAmountDecimal: row.sourceAmountDecimal } : {}),
        ...(row.sourceAmountField ? { sourceAmountField: row.sourceAmountField } : {}),
        ...(row.amountGranularity ? { amountGranularity: row.amountGranularity } : {}),
        ...(row.warehouseSalesRuleId ? { warehouseSalesRuleId: row.warehouseSalesRuleId } : {}),
        ...(row.sourceDocumentNo ? { sourceDocumentNo: row.sourceDocumentNo } : {}),
        ...(row.sourceSubOrderNo ? { sourceSubOrderNo: row.sourceSubOrderNo } : {}),
        ...(row.systemOrderNo && row.sourceSubOrderNo ? { sourceLineKey: row.sourceLineKey } : {}),
        ...(row.sourceValues ? { sourceValues: row.sourceValues } : {}),
        region: row.region
    };
}
type IncrementalWriteResult = {
    insertedRows: number;
    updatedRows: number;
    unchangedRows: number;
    supersededRows: number;
    removedRows: number;
    replacedBatchCount: number;
};
async function applyIncrementalOutboundDetails(
    db: StagingDatabase,
    warehouseId: string,
    rows: MatchedOutboundRow[],
    replacementBatchId: string,
    sourceReferences: Map<number, SourceReference>
): Promise<IncrementalWriteResult> {
    const grouped = new Map<string, MatchedOutboundRow[]>();
    for (const row of rows) {
        const identity = normalizedOrderIdentity(row.systemOrderNo);
        grouped.set(identity, [...(grouped.get(identity) ?? []), row]);
    }
    let insertedRows = 0;
    let updatedRows = 0;
    let unchangedRows = 0;
    const supersededRows = 0;
    const insert = db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, normalized_source_sku_code, source_product_name,
       system_order_no, normalized_system_order_no, source_sub_order_no, normalized_source_sub_order_no,
       source_document_no, normalized_source_document_no, source_line_key,
       quantity, outbound_date, paid_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`);
    const update = db.database.prepare(`UPDATE warehouse_outbound_lines
      SET batch_id = ?, shop_id = ?, sales_unit_id = ?, raw_shop_name = ?, source_sku_code = ?, normalized_source_sku_code = ?, source_product_name = ?,
          system_order_no = ?, normalized_system_order_no = ?, source_sub_order_no = ?, normalized_source_sub_order_no = ?,
          source_document_no = ?, normalized_source_document_no = ?, source_line_key = ?, quantity = ?, outbound_date = ?,
          paid_date = ?, order_no = ?, normalized_order_no = ?, express_no = ?, data_json = ?
      WHERE id = ?
        AND (shop_id IS DISTINCT FROM ? OR sales_unit_id IS DISTINCT FROM ? OR raw_shop_name IS DISTINCT FROM ?
          OR source_sku_code IS DISTINCT FROM ? OR normalized_source_sku_code IS DISTINCT FROM ? OR source_product_name IS DISTINCT FROM ? OR source_document_no IS DISTINCT FROM ?
          OR system_order_no IS DISTINCT FROM ? OR normalized_system_order_no IS DISTINCT FROM ?
          OR source_sub_order_no IS DISTINCT FROM ? OR normalized_source_sub_order_no IS DISTINCT FROM ?
          OR normalized_source_document_no IS DISTINCT FROM ? OR source_line_key IS DISTINCT FROM ? OR quantity IS DISTINCT FROM ?
          OR outbound_date IS DISTINCT FROM ? OR paid_date IS DISTINCT FROM ? OR order_no IS DISTINCT FROM ?
          OR normalized_order_no IS DISTINCT FROM ? OR express_no IS DISTINCT FROM ? OR (data_json - 'sourceReference') IS DISTINCT FROM (?::jsonb - 'sourceReference'))`);
    for (const [groupIdentity, incomingRows] of [...grouped].sort(([left], [right]) => left.localeCompare(right))) {
        const existingRows = await db.database.prepare(`SELECT id, source_line_key, outbound_date, order_no, express_no, source_sku_code,
            system_order_no, source_sub_order_no, data_json
          FROM warehouse_outbound_lines
          WHERE warehouse_id = ? AND normalized_system_order_no = ? AND status = 'active'
          FOR UPDATE`).all(warehouseId, groupIdentity) as Array<{
            id: string;
            source_line_key: string | null;
            outbound_date: string;
            order_no: string | null;
            express_no: string | null;
            source_sku_code: string | null;
            system_order_no: string | null;
            source_sub_order_no: string | null;
            data_json: unknown;
        }>;
        for (const month of uniqueSorted(existingRows.map((row) => text(row.outbound_date).slice(0, 7)).filter(Boolean))) {
            await lockOpenSettlementMonth(db, month);
        }
        const existingByLineKey = new Map(existingRows.map((row) => [text(row.source_line_key), row]));
        const existingByBusinessIdentity = new Map<string, typeof existingRows>();
        for (const existing of existingRows) {
            const storedData = plainRecord(jsonValue(existing.data_json));
            const sourceSubOrderNo = text(existing.source_sub_order_no ?? storedData?.sourceSubOrderNo);
            const systemOrderNo = text(existing.system_order_no ?? storedData?.systemOrderNo);
            const identity = sourceLineIdentity(systemOrderNo, sourceSubOrderNo, existing.source_sku_code);
            existingByBusinessIdentity.set(identity, [...(existingByBusinessIdentity.get(identity) ?? []), existing]);
        }
        // Incremental imports only upsert identities present in this file. A file
        // may cover a precise or multi-month range, so absence is never treated
        // as a deletion signal; full-scope replacement remains the explicit path.
        for (const row of incomingRows.sort((left, right) => left.sourceLineKey.localeCompare(right.sourceLineKey))) {
            const normalizedSystemOrderNo = normalizedOrderIdentity(row.systemOrderNo);
            const normalizedSourceDocumentNo = normalizedSourceDocumentIdentity(row.sourceDocumentNo);
            const businessIdentityMatches = existingByBusinessIdentity.get(row.sourceLineKey) ?? [];
            if (businessIdentityMatches.length > 1) {
                fail(409, 'OUTBOUND_INCREMENTAL_SOURCE_IDENTITY_AMBIGUOUS', '同一仓库内存在多条系统单号、明细子单号和货品编号完全相同的历史明细，请先核对数据。');
            }
            const existing = existingByLineKey.get(row.sourceLineKey) ?? businessIdentityMatches[0];
            const existingReferenceValue = existing && plainRecord(jsonValue(existing.data_json))?.sourceReference;
            const existingReference = existingReferenceValue ? parseSourceReference(existingReferenceValue) : undefined;
            const lineData = outboundLineData(row);
            const reference = sourceReferences.get(row.sourceIndex)
                ?? (existingReference && outboundSourceHash(lineData.sourceValues) === existingReference.sourceHash
                    ? existingReference : undefined);
            const referenced = reference && (!existing || existingReference);
            const data = json(referenced ? referenceOutboundLineData(lineData, reference) : lineData);
            if (!existing) {
                await insert.run(
                    lineId(), replacementBatchId, warehouseId, row.shopId, row.salesUnitId, row.shopName, row.skuCode, normalizedOrderIdentity(row.skuCode), row.productName,
                    row.systemOrderNo || null, normalizedSystemOrderNo, row.sourceSubOrderNo || null, row.sourceSubOrderNo ? normalizedOrderIdentity(row.sourceSubOrderNo) : null,
                    row.sourceDocumentNo, normalizedSourceDocumentNo, row.sourceLineKey, row.quantity, row.outboundDate, row.paidDate,
                    row.orderNo, normalizedOrderIdentity(row.orderNo), row.expressNo, data
                );
                insertedRows += 1;
                continue;
            }
            const args = [
                replacementBatchId, row.shopId, row.salesUnitId, row.shopName, row.skuCode, normalizedOrderIdentity(row.skuCode), row.productName,
                row.systemOrderNo || null, normalizedSystemOrderNo, row.sourceSubOrderNo || null, row.sourceSubOrderNo ? normalizedOrderIdentity(row.sourceSubOrderNo) : null,
                row.sourceDocumentNo, normalizedSourceDocumentNo, row.sourceLineKey, row.quantity, row.outboundDate, row.paidDate,
                row.orderNo, normalizedOrderIdentity(row.orderNo), row.expressNo, data, existing.id,
                row.shopId, row.salesUnitId, row.shopName, row.skuCode, normalizedOrderIdentity(row.skuCode), row.productName, row.sourceDocumentNo,
                row.systemOrderNo || null, normalizedSystemOrderNo, row.sourceSubOrderNo || null, row.sourceSubOrderNo ? normalizedOrderIdentity(row.sourceSubOrderNo) : null,
                normalizedSourceDocumentNo, row.sourceLineKey, row.quantity, row.outboundDate, row.paidDate, row.orderNo,
                normalizedOrderIdentity(row.orderNo), row.expressNo, data
            ];
            const result = await update.run(...args) as { changes?: number };
            if ((result.changes ?? 0) > 0) updatedRows += 1;
            else unchangedRows += 1;
        }
    }
    return { insertedRows, updatedRows, unchangedRows, supersededRows, removedRows: 0, replacedBatchCount: 0 };
}
async function replaceOutboundDetailsInScope(db: StagingDatabase, warehouseId: string, scope: { start: string; end: string }, replacementBatchId: string, replacedAt: string, legacyAuditMonth?: string) {
    const obsolete = await db.database.prepare(`SELECT id, batch_id, status
      FROM warehouse_outbound_lines
      WHERE warehouse_id = ? AND outbound_date BETWEEN ? AND ?
      FOR UPDATE`).all(warehouseId, scope.start, scope.end) as Array<{ id: string; batch_id: string; status: string }>;
    if (obsolete.length === 0) {
        return { supersededRows: 0, removedRows: 0, replacedBatchCount: 0, deletedRemarkCount: 0 };
    }
    const remarkRows = await db.database.prepare(`SELECT remark.line_id
      FROM outbound_line_remarks remark
      JOIN warehouse_outbound_lines line ON line.id = remark.line_id
      WHERE line.warehouse_id = ? AND line.outbound_date BETWEEN ? AND ?
      FOR UPDATE OF remark`).all(warehouseId, scope.start, scope.end) as Array<{ line_id: string }>;
    const remarkCount = remarkRows.length;
    if (remarkCount > 0) {
        fail(409, 'OUTBOUND_IMPORT_RECONCILIATION_PROTECTED', '所选范围已有人工对账记录，不能覆盖删除。请改用增量导入以保留对账项目和人工金额。', { remarkCount });
    }
    await db.database.prepare(`DELETE FROM outbound_line_duplicate_resolutions resolution
      WHERE EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(resolution.line_ids_json::jsonb) line_id(value)
        JOIN warehouse_outbound_lines line ON line.id = line_id.value
        WHERE line.warehouse_id = ? AND line.outbound_date BETWEEN ? AND ?
      )`).run(warehouseId, scope.start, scope.end);
    await db.database.prepare('DELETE FROM warehouse_outbound_lines WHERE warehouse_id = ? AND outbound_date BETWEEN ? AND ?').run(warehouseId, scope.start, scope.end);
    let replacedBatchCount = 0;
    for (const batchId of uniqueSorted(obsolete.map((row) => row.batch_id).filter((batchId) => batchId !== replacementBatchId))) {
        const remaining = await db.database.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE batch_id = ?').get(batchId) as { count: number };
        const stored = await loadOutboundImportBatch(db, batchId, true);
        if (!stored)
            continue;
        const fullyReplaced = Number(remaining.count) === 0;
        const auditSummary = compactedBatchAuditSummary(publicBatchFromStored(stored), {
            replacementBatchId,
            replacedAt,
            removedScope: scope,
            ...(legacyAuditMonth ? { removedMonth: legacyAuditMonth } : {}),
            fullyReplaced
        });
        await db.database.prepare(`UPDATE warehouse_outbound_import_batches
          SET status = ?, validation_json = ?, data_json = ?
          WHERE id = ?`).run(fullyReplaced ? 'replaced' : stored.status, json({
            unmatchedSkuCodes: [],
            blockedSkuCodes: [],
            unmatchedSkuMappings: [],
            unmatchedShops: [],
            validationErrors: [],
            matched: auditSummary.matched
        }), json({ summary: auditSummary }), batchId);
        if (fullyReplaced) {
            replacedBatchCount += 1;
        }
    }
    return {
        supersededRows: obsolete.filter((row) => row.status === 'active').length,
        removedRows: obsolete.length,
        replacedBatchCount,
        deletedRemarkCount: remarkCount
    };
}
function hasIncrementalSourceIdentity(rows: MatchedOutboundRow[]) {
    if (rows.length === 0) return false;
    return rows.every((row) => Boolean(row.systemOrderNo && row.sourceSubOrderNo && row.skuCode && row.sourceLineKey));
}
async function incrementalReplacementScopes(db: StagingDatabase, warehouseId: string, rows: MatchedOutboundRow[]) {
    const systemOrders = uniqueSorted(rows.map((row) => normalizedOrderIdentity(row.systemOrderNo)).filter(Boolean));
    if (systemOrders.length === 0) return [];
    const existingRows = await db.database.prepare(`SELECT source_document_no AS "sourceDocumentNo", outbound_date AS "outboundDate",
        order_no AS "orderNo", express_no AS "expressNo", COUNT(*) AS "rowCount", COALESCE(SUM(quantity), 0) AS quantity
      FROM warehouse_outbound_lines
      WHERE warehouse_id = ? AND normalized_system_order_no IN (${placeholders(systemOrders)}) AND status = 'active'
      GROUP BY source_document_no, outbound_date, order_no, express_no
      ORDER BY source_document_no, outbound_date`).all(warehouseId, ...systemOrders) as Array<{
        sourceDocumentNo: string; outboundDate: string; orderNo: string | null; expressNo: string | null; rowCount: number; quantity: number | null;
    }>;
    return existingRows.map((row) => ({
        warehouseId,
        sourceDocumentNo: text(row.sourceDocumentNo),
        outboundDate: text(row.outboundDate),
        ...(text(row.orderNo) ? { orderNo: text(row.orderNo) } : {}),
        ...(text(row.expressNo) ? { expressNo: text(row.expressNo) } : {}),
        rowCount: Number(row.rowCount),
        quantity: Number(row.quantity ?? 0)
    }));
}
async function replacementScopes(db: StagingDatabase, warehouseId: string, scope: { start: string; end: string }) {
    return await db.database.prepare(`SELECT outbound_date AS "outboundDate", COUNT(*) AS "rowCount", COALESCE(SUM(quantity), 0) AS quantity
     FROM warehouse_outbound_lines
     WHERE warehouse_id = ? AND outbound_date BETWEEN ? AND ? AND status = 'active'
     GROUP BY outbound_date
     ORDER BY outbound_date`).all(warehouseId, scope.start, scope.end) as Array<{
        outboundDate: string;
        rowCount: number;
        quantity: number;
    }>;
}
async function overwriteImpactForRows(db: StagingDatabase, warehouseId: string, rows: MatchedOutboundRow[], settlementMonth = '', writeMode: OutboundImportWriteMode = 'incremental', importScope?: OutboundImportScope): Promise<OverwriteImpact> {
    const replacementScope = writeMode === 'replace_scope'
        ? importScope
        : writeMode === 'replace_month' && settlementMonth
            ? importScope ?? importScopeFromInput({}, settlementMonth)
            : undefined;
    const scopes = replacementScope
        ? (await replacementScopes(db, warehouseId, replacementScope)).map((scope) => ({ ...scope, warehouseId }))
        : hasIncrementalSourceIdentity(rows)
        ? await incrementalReplacementScopes(db, warehouseId, rows)
        : [];
    return {
        totalRows: scopes.reduce((sum, scope) => sum + scope.rowCount, 0),
        totalQuantity: scopes.reduce((sum, scope) => sum + scope.quantity, 0),
        scopes
    };
}
function publicBatchSummary(storedData: Record<string, unknown>) {
    const summary = plainRecord(storedData.summary);
    if (summary) {
        const publicSummary = { ...summary };
        const mapping = plainRecord(publicSummary.mapping);
        const amount = plainRecord(mapping?.amount);
        if (mapping && amount) {
            publicSummary.mapping = { ...mapping, amount: { ...amount, granularity: OUTBOUND_AMOUNT_GRANULARITY } };
        }
        delete publicSummary.rows;
        delete publicSummary.raw;
        return publicSummary;
    }
    const fallback = { ...storedData };
    delete fallback.rows;
    delete fallback.raw;
    return fallback;
}
function outboundImportBatchSummary(storedData: Record<string, unknown>): OutboundImportBatchPublic {
    const summary = publicBatchSummary(storedData);
    if (summary.writeMode !== 'incremental' && summary.writeMode !== 'replace_month' && summary.writeMode !== 'replace_scope') {
        const storedRows = Array.isArray(storedData.rows)
            ? storedData.rows.map((row) => plainRecord(row)).filter((row): row is Record<string, unknown> => Boolean(row))
            : [];
        const hasIncrementalIdentity = storedData.identityMode === 'incremental'
            || (storedRows.length > 0 && storedRows.every((row) => Boolean(
                text(row.systemOrderNo) && text(row.sourceSubOrderNo) && text(row.sourceLineKey)
            )));
        summary.writeMode = text(summary.settlementMonth) && !hasIncrementalIdentity ? 'replace_month' : 'incremental';
        if (summary.writeMode === 'replace_month') summary.overwriteConfirmationRequired = true;
    }
    return summary as unknown as OutboundImportBatchPublic;
}
function stringValues(value: unknown) {
    return Array.isArray(value) ? value.map((item) => text(item)).filter(Boolean) : [];
}
function validationFromJson(value: string): PreviewValidation {
    const stored = plainRecord(JSON.parse(value)) ?? {};
    const mappings = Array.isArray(stored.unmatchedSkuMappings) ? stored.unmatchedSkuMappings : [];
    const errors = Array.isArray(stored.validationErrors) ? stored.validationErrors : [];
    const matched = plainRecord(stored.matched) ?? {};
    return {
        unmatchedSkuCodes: stringValues(stored.unmatchedSkuCodes),
        blockedSkuCodes: stringValues(stored.blockedSkuCodes),
        unmatchedSkuMappings: mappings.map((item) => {
            const mapping = plainRecord(item) ?? {};
            return { skuCode: text(mapping.skuCode), productName: text(mapping.productName) };
        }),
        unmatchedShops: stringValues(stored.unmatchedShops),
        validationErrors: errors.map((item) => {
            const error = plainRecord(item) ?? {};
            return {
                rowNo: Math.max(Math.trunc(numberValue(error.rowNo) ?? 1), 1),
                field: text(error.field),
                code: text(error.code),
                message: text(error.message),
                ...(Object.prototype.hasOwnProperty.call(error, 'value') ? { value: error.value } : {}),
                ...(error.nonBlocking === true ? { nonBlocking: true } : {})
            };
        }),
        matched: {
            rows: Math.max(Math.trunc(numberValue(matched.rows) ?? 0), 0),
            skuCodes: Math.max(Math.trunc(numberValue(matched.skuCodes) ?? 0), 0),
            shops: Math.max(Math.trunc(numberValue(matched.shops) ?? 0), 0)
        }
    };
}
function skippedRowsFromSummary(summary: Record<string, unknown>): SkippedRows {
    const stored = plainRecord(summary.skippedRows) ?? {};
    const byReason = plainRecord(stored.byReason) ?? {};
    return {
        total: Math.max(Math.trunc(numberValue(stored.total) ?? 0), 0),
        byReason: {
            empty: Math.max(Math.trunc(numberValue(byReason.empty) ?? 0), 0),
            na: Math.max(Math.trunc(numberValue(byReason.na) ?? 0), 0),
            total: Math.max(Math.trunc(numberValue(byReason.total) ?? 0), 0)
        }
    };
}
function overwriteImpactFromSummary(summary: Record<string, unknown>): OverwriteImpact {
    const stored = plainRecord(summary.overwriteImpact) ?? {};
    const scopes = Array.isArray(stored.scopes) ? stored.scopes : [];
    return {
        totalRows: Math.max(Math.trunc(numberValue(stored.totalRows) ?? 0), 0),
        totalQuantity: numberValue(stored.totalQuantity) ?? 0,
        scopes: scopes.map((item) => {
            const scope = plainRecord(item) ?? {};
            return {
                warehouseId: text(scope.warehouseId),
                outboundDate: text(scope.outboundDate),
                ...(text(scope.sourceDocumentNo) ? { sourceDocumentNo: text(scope.sourceDocumentNo) } : {}),
                ...(text(scope.orderNo) ? { orderNo: text(scope.orderNo) } : {}),
                ...(text(scope.expressNo) ? { expressNo: text(scope.expressNo) } : {}),
                rowCount: Math.max(Math.trunc(numberValue(scope.rowCount) ?? 0), 0),
                quantity: numberValue(scope.quantity) ?? 0
            };
        })
    };
}
function publicBatchFromStored(stored: StoredOutboundImportBatch): OutboundImportBatchPublic {
    const storedData = plainRecord(jsonValue(stored.data_json)) ?? {};
    const summary = plainRecord(storedData.summary) ?? {};
    const warehouse = plainRecord(summary.warehouse) ?? {};
    const validation = validationFromJson(stored.validation_json);
    const insertedRows = numberValue(summary.insertedRows);
    const updatedRows = numberValue(summary.updatedRows);
    const unchangedRows = numberValue(summary.unchangedRows);
    const supersededRows = numberValue(summary.supersededRows);
    const removedRows = numberValue(summary.removedRows);
    const replacedBatchCount = numberValue(summary.replacedBatchCount);
    const deletedRemarkCount = numberValue(summary.deletedRemarkCount);
    const replacedByBatchId = text(summary.replacedByBatchId);
    const replacedAt = text(summary.replacedAt);
    const outboundDates = stringValues(summary.outboundDates);
    const sourceType = text(summary.sourceType);
    const sourceLabel = text(summary.sourceLabel);
    const settlementMonth = text(summary.settlementMonth);
    const storedImportScope = plainRecord(summary.importScope);
    const storedProcessing = plainRecord(summary.processing);
    const importScope = storedImportScope && text(storedImportScope.start) && text(storedImportScope.end)
        ? { mode: text(storedImportScope.mode) === 'exact_date' ? 'exact_date' as const : 'month_range' as const, start: text(storedImportScope.start), end: text(storedImportScope.end) }
        : undefined;
    const normalizedSummary = outboundImportBatchSummary(storedData);
    const writeMode = normalizedSummary.writeMode;
    const overwriteConfirmationRequired = normalizedSummary.overwriteConfirmationRequired === true;
    const mapping = plainRecord(summary.mapping) as PublicImportMappingSummary | undefined;
    const region = plainRecord(summary.region) as PublicRegionMatchSummary | undefined;
    const sourceRowsAvailable = storedData.rowStorage === 'table' || Array.isArray(storedData.sourceRows);
    const previewed = stored.status === 'previewed';
    return {
        batchId: stored.id,
        status: stored.status,
        sourceFilename: stored.source_filename,
        ...(sourceType ? { sourceType } : {}),
        ...(sourceLabel ? { sourceLabel } : {}),
        ...(settlementMonth ? { settlementMonth } : {}),
        ...(importScope ? { importScope } : {}),
        writeMode,
        ...(overwriteConfirmationRequired ? { overwriteConfirmationRequired: true } : {}),
        templateType: stored.template_type,
        warehouse: {
            id: stored.warehouse_id,
            name: text(warehouse.name),
            matchedBy: text(warehouse.matchedBy)
        },
        period: {
            start: text(stored.period_start) || null,
            end: text(stored.period_end) || null
        },
        rowCount: Math.max(Math.trunc(numberValue(stored.row_count) ?? 0), 0),
        skippedRows: skippedRowsFromSummary(summary),
        unmatchedSkuCodes: validation.unmatchedSkuCodes,
        autoCreatableSkuCodes: autoCreatableSkuCodes(validation),
        blockedSkuCodes: validation.blockedSkuCodes,
        unmatchedSkuMappings: validation.unmatchedSkuMappings,
        unmatchedShops: validation.unmatchedShops,
        validationErrors: validation.validationErrors,
        matched: validation.matched,
        ...(region ? { region } : {}),
        overwriteImpact: overwriteImpactFromSummary(summary),
        confirmable: summary.confirmable === true && previewed && sourceRowsAvailable,
        recheckable: previewed && sourceRowsAvailable,
        sourceFileRequired: previewed && !sourceRowsAvailable,
        ...(storedProcessing ? {
            processing: {
                stage: text(storedProcessing.stage) === 'failed' ? 'failed' as const
                    : text(storedProcessing.stage) === 'matching' ? 'matching' as const
                        : text(storedProcessing.stage) === 'confirming' ? 'confirming' as const
                            : text(storedProcessing.stage) === 'reconciling' ? 'reconciling' as const
                                : 'queued' as const,
                processedRows: Math.max(Math.trunc(numberValue(storedProcessing.processedRows) ?? 0), 0),
                totalRows: Math.max(Math.trunc(numberValue(storedProcessing.totalRows) ?? 0), 0),
                progress: Math.min(Math.max(Math.trunc(numberValue(storedProcessing.progress) ?? 0), 0), 100),
                ...(text(storedProcessing.errorCode) ? { errorCode: text(storedProcessing.errorCode) } : {}),
                ...(text(storedProcessing.errorMessage) ? { errorMessage: text(storedProcessing.errorMessage) } : {}),
                ...(numberValue(storedProcessing.remarkCount) !== undefined ? { remarkCount: Math.max(Math.trunc(numberValue(storedProcessing.remarkCount) ?? 0), 0) } : {})
            }
        } : {}),
        ...(mapping ? { mapping } : {}),
        ...(insertedRows !== undefined ? { insertedRows } : {}),
        ...(updatedRows !== undefined ? { updatedRows } : {}),
        ...(unchangedRows !== undefined ? { unchangedRows } : {}),
        ...(supersededRows !== undefined ? { supersededRows } : {}),
        ...(removedRows !== undefined ? { removedRows } : {}),
        ...(replacedBatchCount !== undefined ? { replacedBatchCount } : {}),
        ...(deletedRemarkCount !== undefined ? { deletedRemarkCount } : {}),
        ...(replacedByBatchId ? { replacedByBatchId } : {}),
        ...(replacedAt ? { replacedAt } : {}),
        ...(outboundDates.length > 0 ? { outboundDates } : {})
    };
}
async function loadOutboundImportBatch(db: StagingDatabase, id: string, forUpdate = false) {
    return await db.database
        .prepare(`SELECT id, warehouse_id, source_file_id, source_filename, template_type, status, period_start, period_end, row_count, validation_json, data_json
       FROM warehouse_outbound_import_batches
       WHERE id = ?${forUpdate ? ' FOR UPDATE' : ''}`)
        .get(id) as StoredOutboundImportBatch | undefined;
}
function staleImportMessage(validation: PreviewValidation) {
    const details = [
        validation.unmatchedShops.length > 0 ? `未匹配店铺：${validation.unmatchedShops.join('、')}` : '',
        validation.unmatchedSkuCodes.length > 0 ? `未匹配货品编号：${validation.unmatchedSkuCodes.join('、')}` : '',
        validation.validationErrors.length > 0
            ? `校验错误：${validation.validationErrors.map((error) => `第 ${error.rowNo} 行 ${error.field}`).join('、')}`
            : ''
    ].filter(Boolean);
    return `当前主数据已变化，无法确认这次导入。${details.join('；')}`;
}
export async function previewOutboundImport(db: StagingDatabase, input: Record<string, unknown>, operator: string, sourceFileId?: string, sourceAttemptId?: string) {
    const sourceFilename = text(input.sourceFilename ?? input.source_filename);
    if (!sourceFilename) {
        fail(400, 'OUTBOUND_IMPORT_FILENAME_REQUIRED', 'source_filename 不能为空。');
    }
    const sourceType = sourceTypeFromInput(input);
    const settlementMonth = settlementMonthFromInput(input);
    const importScope = importScopeFromInput(input, settlementMonth);
    const requestedWriteMode = text(input.writeMode ?? input.write_mode);
    if (requestedWriteMode && requestedWriteMode !== 'incremental' && requestedWriteMode !== 'replace_month' && requestedWriteMode !== 'replace_scope') {
        fail(422, 'OUTBOUND_IMPORT_WRITE_MODE_INVALID', '写入方式必须选择增量导入或覆盖数据。');
    }
    if (requestedWriteMode === 'replace_month' && !settlementMonth) {
        fail(422, 'OUTBOUND_IMPORT_REPLACE_MONTH_REQUIRED', '覆盖数据必须先选择数据月份。');
    }
    const settlementMonthLastDay = settlementMonth
        ? new Date(Date.UTC(Number(settlementMonth.slice(0, 4)), Number(settlementMonth.slice(5, 7)), 0)).getUTCDate()
        : 0;
    const settlementMonthEnd = settlementMonth ? `${settlementMonth}-${String(settlementMonthLastDay).padStart(2, '0')}` : '';
    if (requestedWriteMode === 'replace_month' && importScope && (importScope.start !== `${settlementMonth}-01` || importScope.end !== settlementMonthEnd)) {
        fail(422, 'OUTBOUND_IMPORT_REPLACE_RANGE_UNSUPPORTED', '覆盖以前的记录只支持完整单月；多月或精确日期请使用增量导入。');
    }
    if (requestedWriteMode === 'replace_scope' && importScope?.mode !== 'exact_date') {
        fail(422, 'OUTBOUND_IMPORT_REPLACE_SCOPE_REQUIRED', '覆盖数据必须先选择有效的精确日期范围。');
    }
    const resolvedWarehouse = await resolveWarehouse(db, input, sourceFilename);
    if (sourceFileId) await assertOutboundSourceFileWarehouse(db, sourceFileId, resolvedWarehouse.warehouseId);
    const sourceRows = sourceRowsFromInput(input);
    const requestedMappingSnapshot = importMappingSnapshotFromInput(input);
    if (requestedMappingSnapshot.templateOverride === true) {
        fail(422, 'IMPORT_TEMPLATE_OVERRIDE_DISABLED', '导入只能使用该仓库当前出库模板；如需调整，请先在仓库设置中更新模板。');
    }
    const currentTemplate = await getWarehouseImportTemplateBinding(db, resolvedWarehouse.warehouseId, 'outbound');
    if (!currentTemplate) {
        fail(422, 'IMPORT_TEMPLATE_USAGE_REQUIRED', '该仓库尚未设置当前出库模板，请先在仓库设置中上传模板。');
    }
    if (requestedMappingSnapshot.templateId && (
        requestedMappingSnapshot.templateId !== currentTemplate.templateId
        || requestedMappingSnapshot.templateVersion !== currentTemplate.template.version
        || requestedMappingSnapshot.templateBindingVersion !== currentTemplate.bindingVersion
    )) {
        fail(409, 'IMPORT_TEMPLATE_BINDING_CHANGED', '该仓库的当前出库模板已经更新，请重新加载后再导入。');
    }
    const currentTemplateType = currentTemplate.template.legacyTemplateType ?? 'runjia_chuzhou';
    const requestedTemplateType = templateTypeFromInput(input);
    if (requestedTemplateType && requestedTemplateType !== currentTemplateType) {
        fail(409, 'IMPORT_TEMPLATE_BINDING_CHANGED', '请求的出库模板类型与该仓库当前模板不一致，请重新加载后再导入。');
    }
    const warehouse: WarehouseResolution = { ...resolvedWarehouse, templateType: currentTemplateType };
    const mappingSnapshot: ImportMappingSnapshot = {
        ...requestedMappingSnapshot,
        templateId: currentTemplate.templateId,
        templateVersion: currentTemplate.template.version,
        templateBindingVersion: currentTemplate.bindingVersion,
        templateOverride: false
    };
    if (mappingSnapshot.quantityOnly && !hasEffectiveMappingSnapshot(mappingSnapshot)) {
        fail(422, 'OUTBOUND_IMPORT_MAPPING_SNAPSHOT_REQUIRED', '仅导入数量也必须提供完整的工作表、表头行和必填字段映射，请重新读取工作簿。');
    }
    if (mappingSnapshot.quantityOnly && mappingSnapshot.fields?.salesAmount) {
        fail(422, 'OUTBOUND_IMPORT_QUANTITY_ONLY_CONFLICT', '仅导入数量不能同时映射销售金额列，请取消金额映射后重新检查。');
    }
    if (sourceRows.length === 0) {
        fail(400, 'OUTBOUND_IMPORT_ROWS_REQUIRED', '导入行不能为空。');
    }
    const { rows, skipped } = dataRowsFromSourceRows(sourceRows);
    const { matchedRows, validation } = await validateAndMatchRows(db, rows, warehouse.warehouseId, settlementMonth, warehouse.templateType, mappingSnapshot, importScope);
    // Requests made before write modes existed are incremental only when every
    // row has the current three-field identity; CK/order/express never substitute.
    const writeMode: OutboundImportWriteMode = requestedWriteMode
        ? requestedWriteMode as OutboundImportWriteMode
        : hasIncrementalSourceIdentity(matchedRows)
            ? 'incremental'
            : settlementMonth
                ? 'replace_month'
                : 'incremental';
    const overwriteConfirmationRequired = isOverwriteWriteMode(writeMode);
    if (!mappingSnapshot.quantityOnly && sourceRows.some((row) => row.salesAmount !== undefined && text(row.salesAmount)) && !mappingSnapshot.fields?.salesAmount) {
        validation.validationErrors.push({ rowNo: mappingSnapshot.headerRow ?? 1, field: 'salesAmount', code: 'SALES_AMOUNT_MAPPING_REQUIRED', message: '文件包含金额值但未设置销售金额识别；原表仍会完整导入，销售金额暂留空。', nonBlocking: true });
    }
    const { periodStart, periodEnd } = periodFromRows(matchedRows);
    const overwriteImpact = await overwriteImpactForRows(db, warehouse.warehouseId, matchedRows, settlementMonth, writeMode, importScope);
    const existingBatchId = text(input.existingBatchId);
    const id = existingBatchId || batchId();
    const sourceLabel = sourceType ? sourceTypeLabels[sourceType] : undefined;
    const preview = {
        batchId: id,
        status: 'previewed',
        sourceFilename,
        ...(sourceType ? { sourceType, sourceLabel } : {}),
        settlementMonth: settlementMonth || undefined,
        ...(importScope ? { importScope } : {}),
        writeMode,
        ...(overwriteConfirmationRequired ? { overwriteConfirmationRequired: true } : {}),
        templateType: warehouse.templateType,
        warehouse: {
            id: warehouse.warehouseId,
            name: warehouse.warehouseName,
            matchedBy: warehouse.matchedBy
        },
        period: {
            start: periodStart,
            end: periodEnd
        },
        rowCount: rows.length,
        skippedRows: skipped,
        unmatchedSkuCodes: validation.unmatchedSkuCodes,
        autoCreatableSkuCodes: autoCreatableSkuCodes(validation),
        blockedSkuCodes: validation.blockedSkuCodes,
        unmatchedSkuMappings: validation.unmatchedSkuMappings,
        unmatchedShops: validation.unmatchedShops,
        validationErrors: validation.validationErrors,
        matched: validation.matched,
        region: publicRegionSummary(matchedRows),
        overwriteImpact,
        ...(publicMappingSummary(mappingSnapshot, matchedRows, rows.length) ? { mapping: publicMappingSummary(mappingSnapshot, matchedRows, rows.length) } : {}),
        confirmable: confirmable(validation),
        recheckable: true,
        sourceFileRequired: false
    };
    const data = {
        summary: preview,
        rowStorage: 'table',
        identityMode: writeMode === 'incremental' ? 'incremental' : 'replacement',
        mappingSnapshot,
        taskEvidence: buildOutboundImportTaskEvidence(
            sanitizedSourceRows(sourceRows),
            matchedRows.map(matchedRowWithoutSourceValues)
        )
    };
    await withTransaction(db, async () => {
        if (existingBatchId) {
            const updated = await db.database.prepare(`UPDATE warehouse_outbound_import_batches
              SET warehouse_id = ?, source_filename = ?, template_type = ?, source_type = ?, source_label = ?, settlement_month = ?,
                  status = 'previewed', period_start = ?, period_end = ?, row_count = ?, validation_json = ?, operator = ?, data_json = ?
              WHERE id = ? AND status = 'processing'`).run(
                warehouse.warehouseId, sourceFilename, warehouse.templateType, sourceType ?? null, sourceLabel ?? null, settlementMonth || null,
                periodStart, periodEnd, rows.length, json(validation), operator, json(data), id
            );
            if (Number(updated.changes ?? 0) !== 1) {
                fail(409, 'OUTBOUND_IMPORT_PROCESSING_STATE_CHANGED', '这次导入的处理状态已经变化，请刷新后查看。');
            }
        }
        else await db.database
            .prepare(`INSERT INTO warehouse_outbound_import_batches
           (id, warehouse_id, source_filename, template_type, source_type, source_label, settlement_month,
            status, period_start, period_end, row_count, validation_json, operator, data_json, source_file_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, warehouse.warehouseId, sourceFilename, warehouse.templateType, sourceType ?? null, sourceLabel ?? null, settlementMonth || null, 'previewed', periodStart, periodEnd, rows.length, json(validation), operator, json(data), sourceFileId ?? null);
        await persistOutboundImportRows(db, id, sourceRows, matchedRows);
        await recordWarehouseShopFieldHistory(db, id, warehouse.warehouseId, rows);
        await audit(db, operator, '检查仓库出库文件', `出库导入 ${id}`, {
            batchId: id,
            warehouseId: warehouse.warehouseId,
            rowCount: rows.length,
            skippedRows: skipped.total,
            unmatchedSkuCodes: validation.unmatchedSkuCodes.length,
            unmatchedShops: validation.unmatchedShops.length,
            validationErrors: validation.validationErrors.length,
            overwriteRows: overwriteImpact.totalRows,
            overwriteQuantity: overwriteImpact.totalQuantity,
            writeMode,
            overwriteConfirmationRequired,
            ...(sourceType ? { sourceType } : {}),
            settlementMonth: settlementMonth || undefined,
            importScope,
            mappingSnapshot
        });
        if (sourceAttemptId) {
            await completeOutboundSourceFileAttempt(db, sourceAttemptId, { status: 'succeeded', batchId: id });
        }
    });
    ;
    return preview;
}
export const OUTBOUND_ASYNC_PREVIEW_ROW_THRESHOLD = 2_000;

function emptyPreviewValidation(): PreviewValidation {
    return {
        unmatchedSkuCodes: [],
        blockedSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        validationErrors: [],
        matched: { rows: 0, skuCodes: 0, shops: 0 }
    };
}

function queuedPreviewInput(input: Record<string, unknown>, sourceFilename: string, warehouseId: string, templateType: OutboundTemplateType, mappingSnapshot: ImportMappingSnapshot) {
    return {
        sourceFilename,
        warehouseId,
        templateType,
        ...(text(input.sourceType ?? input.source_type) ? { sourceType: text(input.sourceType ?? input.source_type) } : {}),
        ...(text(input.settlementMonth ?? input.settlement_month) ? { settlementMonth: text(input.settlementMonth ?? input.settlement_month) } : {}),
        ...(text(input.dateFrom ?? input.date_from) ? { dateFrom: text(input.dateFrom ?? input.date_from) } : {}),
        ...(text(input.dateTo ?? input.date_to) ? { dateTo: text(input.dateTo ?? input.date_to) } : {}),
        ...(text(input.scopeMode ?? input.scope_mode) ? { scopeMode: text(input.scopeMode ?? input.scope_mode) } : {}),
        ...(text(input.writeMode ?? input.write_mode) ? { writeMode: text(input.writeMode ?? input.write_mode) } : {}),
        mappingSnapshot
    };
}

export async function queueOutboundImportPreview(db: StagingDatabase, input: Record<string, unknown>, operator: string, sourceFileId?: string, sourceAttemptId?: string) {
    const sourceFilename = text(input.sourceFilename ?? input.source_filename);
    if (!sourceFilename) fail(400, 'OUTBOUND_IMPORT_FILENAME_REQUIRED', 'source_filename 不能为空。');
    const sourceRows = sourceRowsFromInput(input);
    if (sourceRows.length === 0) fail(400, 'OUTBOUND_IMPORT_ROWS_REQUIRED', '导入行不能为空。');
    const { rows, skipped } = dataRowsFromSourceRows(sourceRows);
    if (rows.length === 0) fail(400, 'OUTBOUND_IMPORT_ROWS_REQUIRED', '导入行不能为空。');
    const sourceType = sourceTypeFromInput(input);
    const settlementMonth = settlementMonthFromInput(input);
    const importScope = importScopeFromInput(input, settlementMonth);
    const requestedWriteMode = text(input.writeMode ?? input.write_mode);
    if (requestedWriteMode && !['incremental', 'replace_month', 'replace_scope'].includes(requestedWriteMode)) {
        fail(422, 'OUTBOUND_IMPORT_WRITE_MODE_INVALID', '写入方式必须选择增量导入或覆盖数据。');
    }
    const resolvedWarehouse = await resolveWarehouse(db, input, sourceFilename);
    if (sourceFileId) await assertOutboundSourceFileWarehouse(db, sourceFileId, resolvedWarehouse.warehouseId);
    const currentTemplate = await getWarehouseImportTemplateBinding(db, resolvedWarehouse.warehouseId, 'outbound');
    if (!currentTemplate) fail(422, 'IMPORT_TEMPLATE_USAGE_REQUIRED', '该仓库尚未设置当前出库模板，请先在仓库设置中上传模板。');
    const requestedMappingSnapshot = importMappingSnapshotFromInput(input);
    if (requestedMappingSnapshot.templateId && (
        requestedMappingSnapshot.templateId !== currentTemplate.templateId
        || requestedMappingSnapshot.templateVersion !== currentTemplate.template.version
        || requestedMappingSnapshot.templateBindingVersion !== currentTemplate.bindingVersion
    )) {
        fail(409, 'IMPORT_TEMPLATE_BINDING_CHANGED', '该仓库的当前出库模板已经更新，请重新加载后再导入。');
    }
    const templateType = currentTemplate.template.legacyTemplateType ?? 'runjia_chuzhou';
    const mappingSnapshot: ImportMappingSnapshot = {
        ...requestedMappingSnapshot,
        templateId: currentTemplate.templateId,
        templateVersion: currentTemplate.template.version,
        templateBindingVersion: currentTemplate.bindingVersion,
        templateOverride: false
    };
    const writeMode: OutboundImportWriteMode = requestedWriteMode
        ? requestedWriteMode as OutboundImportWriteMode
        : rows.every((row) => text(row.systemOrderNo) && text(row.sourceSubOrderNo) && text(row.skuCode))
            ? 'incremental'
            : settlementMonth ? 'replace_month' : 'incremental';
    const id = batchId();
    const sourceLabel = sourceType ? sourceTypeLabels[sourceType] : undefined;
    const queuedInput = queuedPreviewInput(input, sourceFilename, resolvedWarehouse.warehouseId, templateType, mappingSnapshot);
    const summary: OutboundImportBatchPublic = {
        batchId: id,
        status: 'processing',
        sourceFilename,
        ...(sourceType ? { sourceType, sourceLabel } : {}),
        ...(settlementMonth ? { settlementMonth } : {}),
        ...(importScope ? { importScope } : {}),
        writeMode,
        ...(isOverwriteWriteMode(writeMode) ? { overwriteConfirmationRequired: true } : {}),
        templateType,
        warehouse: { id: resolvedWarehouse.warehouseId, name: resolvedWarehouse.warehouseName, matchedBy: resolvedWarehouse.matchedBy },
        period: { start: null, end: null },
        rowCount: rows.length,
        skippedRows: skipped,
        unmatchedSkuCodes: [],
        autoCreatableSkuCodes: [],
        blockedSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        validationErrors: [],
        matched: { rows: 0, skuCodes: 0, shops: 0 },
        overwriteImpact: { totalRows: 0, totalQuantity: 0, scopes: [] },
        confirmable: false,
        recheckable: false,
        sourceFileRequired: false,
        processing: { stage: 'queued', processedRows: 0, totalRows: rows.length, progress: 0 }
    };
    const data = {
        summary,
        rowStorage: 'table',
        identityMode: writeMode === 'incremental' ? 'incremental' : 'replacement',
        queuedInput,
        mappingSnapshot,
        ...(sourceAttemptId ? { sourceAttemptId } : {})
    };
    const validation = emptyPreviewValidation();
    await withTransaction(db, async () => {
        await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
          (id, warehouse_id, source_filename, template_type, source_type, source_label, settlement_month,
           status, period_start, period_end, row_count, validation_json, operator, data_json, source_file_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'processing', NULL, NULL, ?, ?, ?, ?, ?)`).run(
            id, resolvedWarehouse.warehouseId, sourceFilename, templateType, sourceType ?? null, sourceLabel ?? null,
            settlementMonth || null, rows.length, json(validation), operator, json(data), sourceFileId ?? null
        );
        await persistOutboundImportRows(db, id, sourceRows);
        await audit(db, operator, '提交仓库出库文件检查', `出库导入 ${id}`, {
            batchId: id,
            warehouseId: resolvedWarehouse.warehouseId,
            rowCount: rows.length,
            skippedRows: skipped.total
        });
    });
    scheduleOutboundImportPreview(db, id);
    return summary;
}

const scheduledOutboundImportPreviews = new Set<string>();

function queuedPreviewError(error: unknown) {
    if (error instanceof WorkflowError) return { code: error.code, message: error.publicMessage };
    return { code: 'OUTBOUND_IMPORT_PROCESSING_FAILED', message: '文件后台检查失败，请重新上传后再试。' };
}

async function processQueuedOutboundImportPreview(db: StagingDatabase, id: string) {
    await db.transaction(async () => {
        const lock = await db.query<{ locked: boolean }>('SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked', [`outbound-import-processing:${id}`]);
        if (lock.rows[0]?.locked !== true) return;
        const stored = await db.database.prepare(`SELECT status, operator, source_file_id, data_json
          FROM warehouse_outbound_import_batches WHERE id = ? FOR UPDATE`).get(id) as { status: string; operator: string | null; source_file_id: string | null; data_json: unknown } | undefined;
        if (!stored || stored.status !== 'processing') return;
        const storedData = plainRecord(jsonValue(stored.data_json)) ?? {};
        const summary = plainRecord(storedData.summary) ?? {};
        const processingSummary = {
            ...summary,
            processing: { stage: 'matching', processedRows: 0, totalRows: Number(summary.rowCount ?? 0), progress: 35 }
        };
        await db.database.prepare('UPDATE warehouse_outbound_import_batches SET data_json = ? WHERE id = ? AND status = ?')
            .run(json({ ...storedData, summary: processingSummary }), id, 'processing');
        const sourceRows = await persistedOutboundImportSourceRows(db, id);
        const queuedInput = plainRecord(storedData.queuedInput);
        if (!sourceRows || !queuedInput) fail(409, 'OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED', '后台任务缺少原始文件行，请重新上传文件。');
        await previewOutboundImport(
            db,
            { ...queuedInput, rows: sourceRows, existingBatchId: id },
            text(stored.operator, '系统后台'),
            stored.source_file_id ?? undefined,
            text(storedData.sourceAttemptId) || undefined
        );
    });
}

export function scheduleOutboundImportPreview(db: StagingDatabase, id: string) {
    const key = `${db.databaseUrl}\u001f${id}`;
    if (scheduledOutboundImportPreviews.has(key)) return;
    scheduledOutboundImportPreviews.add(key);
    setImmediate(() => {
        void processQueuedOutboundImportPreview(db, id)
            .catch(async (error) => {
                const failure = queuedPreviewError(error);
                const stored = await db.database.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(id) as { data_json: unknown } | undefined;
                const storedData = plainRecord(jsonValue(stored?.data_json ?? {})) ?? {};
                const summary = plainRecord(storedData.summary) ?? {};
                await withTransaction(db, async () => {
                    const updated = await db.database.prepare(`UPDATE warehouse_outbound_import_batches
                      SET status = 'failed', data_json = ? WHERE id = ? AND status = 'processing'`).run(json({
                        ...storedData,
                        summary: {
                            ...summary,
                            status: 'failed',
                            confirmable: false,
                            recheckable: false,
                            processing: {
                                stage: 'failed',
                                processedRows: 0,
                                totalRows: Number(summary.rowCount ?? 0),
                                progress: 100,
                                errorCode: failure.code,
                                errorMessage: failure.message
                            }
                        }
                    }), id);
                    const sourceAttemptId = text(storedData.sourceAttemptId);
                    if (Number(updated.changes ?? 0) === 1 && sourceAttemptId) {
                        await completeOutboundSourceFileAttempt(db, sourceAttemptId, { status: 'failed', batchId: id, errorCode: failure.code });
                    }
                });
            })
            .finally(() => scheduledOutboundImportPreviews.delete(key));
    });
}

export async function resumeOutboundImportPreviews(db: StagingDatabase) {
    const rows = await db.database.prepare("SELECT id FROM warehouse_outbound_import_batches WHERE status = 'processing' ORDER BY created_at, id").all() as Array<{ id: string }>;
    for (const row of rows) scheduleOutboundImportPreview(db, row.id);
}
export async function getOutboundImportBatch(db: StagingDatabase, id: string): Promise<OutboundImportBatchPublic | undefined> {
    const stored = await loadOutboundImportBatch(db, id);
    if (!stored) return undefined;
    const batch = publicBatchFromStored(stored);
    const task = await getOutboundImportTaskMetadata(db, id);
    if (!task) return batch;
    const recoveryTask = {
        taskState: task.taskState,
        reason: task.reason,
        relatedBatchId: task.relatedBatchId
    };
    return task.taskState === 'completed_elsewhere'
        ? { ...batch, confirmable: false, recheckable: false, recoveryTask }
        : { ...batch, recoveryTask };
}

async function rejectCompletedElsewhere(db: StagingDatabase, id: string) {
    const relatedBatchId = await getEquivalentCompletedOutboundImportBatchId(db, id);
    if (!relatedBatchId) return;
    fail(
        409,
        'OUTBOUND_IMPORT_COMPLETED_ELSEWHERE',
        '相同原件及导入设置已经由另一个批次完成，请查看完成记录，不要重复确认。',
        { relatedBatchId }
    );
}

export async function queueOutboundImportRecheck(db: StagingDatabase, id: string, operator: string, sourceAttemptId?: string): Promise<OutboundImportBatchPublic | undefined> {
    const queued = await withTransaction(db, async () => {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`outbound-import:${id}`]);
        const stored = await loadOutboundImportBatch(db, id, true);
        if (!stored) return undefined;
        if (stored.status !== 'previewed') fail(409, 'OUTBOUND_IMPORT_ALREADY_CONFIRMED', '已确认的导入不能重新检查。');
        await rejectCompletedElsewhere(db, id);
        const storedData = plainRecord(jsonValue(stored.data_json)) ?? {};
        const sourceRows = await sourceRowsForStoredBatch(db, id, storedData);
        if (!sourceRows) fail(409, 'OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED', '这次历史导入缺少原始文件行，请重新上传文件。');
        const previous = publicBatchFromStored(stored);
        const mappingSnapshot = importMappingSnapshotFromInput({ mappingSnapshot: plainRecord(storedData.mappingSnapshot) });
        if (!hasEffectiveMappingSnapshot(mappingSnapshot) && sourceRows.some((row) => row.salesAmount !== undefined && text(row.salesAmount))) {
            fail(409, 'OUTBOUND_IMPORT_MAPPING_SNAPSHOT_REQUIRED', '这次历史导入缺少金额字段映射快照，请重新上传并读取工作簿。');
        }
        const queuedInput = queuedPreviewInput({
            sourceType: previous.sourceType,
            settlementMonth: previous.settlementMonth,
            dateFrom: previous.importScope?.start,
            dateTo: previous.importScope?.end,
            scopeMode: previous.importScope?.mode,
            writeMode: previous.writeMode
        }, stored.source_filename, stored.warehouse_id, stored.template_type as OutboundTemplateType, mappingSnapshot);
        const summary: OutboundImportBatchPublic = {
            ...previous,
            status: 'processing',
            confirmable: false,
            recheckable: false,
            processing: { stage: 'queued', processedRows: 0, totalRows: stored.row_count, progress: 0 }
        };
        const result = await db.database.prepare("UPDATE warehouse_outbound_import_batches SET status = 'processing', operator = ?, data_json = ? WHERE id = ? AND status = 'previewed'")
            .run(operator, json({ ...storedData, summary, queuedInput, mappingSnapshot, ...(sourceAttemptId ? { sourceAttemptId } : {}) }), id) as { changes?: number | bigint };
        if (Number(result.changes ?? 0) !== 1) fail(409, 'OUTBOUND_IMPORT_ALREADY_CONFIRMED', '已确认的导入不能重新检查。');
        await audit(db, operator, '提交重新检查仓库出库文件', `出库导入 ${id}`, { batchId: id, rowCount: stored.row_count });
        return summary;
    });
    if (queued) scheduleOutboundImportPreview(db, id);
    return queued;
}
export function readOnlyOutboundImportBatch(batch: OutboundImportBatchPublic): OutboundImportBatchPublic {
    return {
        ...batch,
        unmatchedSkuCodes: [],
        autoCreatableSkuCodes: [],
        blockedSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        validationErrors: [],
        overwriteImpact: {
            totalRows: batch.overwriteImpact.totalRows,
            totalQuantity: batch.overwriteImpact.totalQuantity,
            scopes: []
        },
        confirmable: false,
        recheckable: false
    };
}
export function sanitizeOutboundImportBatch(batch: OutboundImportBatchPublic, canViewSensitiveAmounts: boolean): OutboundImportBatchPublic {
    if (canViewSensitiveAmounts) {
        return batch;
    }
    return {
        ...batch,
        ...(batch.mapping ? (() => {
            const amount = Object.fromEntries(Object.entries(batch.mapping.amount).filter(([key]) => key !== 'sourceColumn')) as PublicImportMappingSummary['amount'];
            return { mapping: { ...batch.mapping, fields: Object.fromEntries(Object.entries(batch.mapping.fields).filter(([key]) => key !== 'salesAmount')), amount } };
        })() : {}),
        validationErrors: batch.validationErrors.map((error) => {
            if (error.field !== 'salesAmount') {
                return error;
            }
            const sanitized = { ...error, ...(error.code.startsWith('WAREHOUSE_SALES_') ? { message: '销售金额字段或仓库金额规则校验未通过，请联系具备金额权限的管理员处理。' } : {}) };
            delete sanitized.value;
            return sanitized;
        })
    };
}
export async function listPendingOutboundImports(db: StagingDatabase, page = 1, view: OutboundImportTaskView = 'actionable') {
    return listOutboundImportTasks(db, { page, view });
}
export async function listOutboundImportTaskHistory(db: StagingDatabase, limit = 100): Promise<OutboundImportTaskHistoryItem[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    const rows = await db.database
        .prepare(`SELECT batch.id, batch.warehouse_id, batch.source_filename, batch.status,
              batch.period_start, batch.period_end, batch.row_count,
              COALESCE(batch.source_type, batch.data_json #>> '{summary,sourceType}') AS source_type,
              COALESCE(batch.source_label, batch.data_json #>> '{summary,sourceLabel}') AS source_label,
              COALESCE(batch.settlement_month, batch.data_json #>> '{summary,settlementMonth}') AS settlement_month,
              jsonb_array_length(COALESCE(batch.validation_json::jsonb -> 'unmatchedSkuCodes', '[]'::jsonb))
                + jsonb_array_length(COALESCE(batch.validation_json::jsonb -> 'unmatchedShops', '[]'::jsonb))
                + jsonb_array_length(COALESCE(batch.validation_json::jsonb -> 'validationErrors', '[]'::jsonb)) AS issue_count,
              batch.created_at, batch.posted_at, warehouse.name AS warehouse_name
       FROM warehouse_outbound_import_batches AS batch
       LEFT JOIN warehouses AS warehouse ON warehouse.id = batch.warehouse_id
       ORDER BY batch.created_at DESC, batch.id DESC
       LIMIT ?`)
        .all(safeLimit) as Array<{
        id: string;
        warehouse_id: string;
        source_filename: string;
        status: string;
        period_start: string | null;
        period_end: string | null;
        row_count: number;
        source_type: string | null;
        source_label: string | null;
        settlement_month: string | null;
        issue_count: number;
        created_at: string;
        posted_at: string | null;
        warehouse_name: string | null;
    }>;
    return rows.map((row) => {
        const sourceType = text(row.source_type);
        const sourceLabel = text(row.source_label);
        const settlementMonth = text(row.settlement_month);
        return {
            batchId: row.id,
            taskType: 'warehouse_outbound',
            taskLabel: '仓库出库',
            status: row.status,
            sourceFilename: row.source_filename,
            ...(sourceType ? { sourceType } : {}),
            ...(sourceLabel ? { sourceLabel } : {}),
            ...(settlementMonth ? { settlementMonth } : {}),
            warehouseId: row.warehouse_id,
            warehouseName: row.warehouse_name ?? '',
            period: { start: row.period_start, end: row.period_end },
            rowCount: Math.max(Math.trunc(numberValue(row.row_count) ?? 0), 0),
            issueCount: Math.max(Math.trunc(numberValue(row.issue_count) ?? 0), 0),
            createdAt: row.created_at,
            ...(row.posted_at ? { postedAt: row.posted_at } : {})
        };
    });
}
export async function recheckOutboundImport(db: StagingDatabase, id: string, operator: string, sourceAttemptId?: string): Promise<OutboundImportBatchPublic | undefined> {
    return db.transaction(async () => {
    // Batch advisory/row locks serialize recheck with concurrent recheck or confirmation.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`outbound-import:${id}`]);
    const stored = await loadOutboundImportBatch(db, id, true);
    if (!stored) {
        return undefined;
    }
    if (stored.status !== 'previewed') {
        fail(409, 'OUTBOUND_IMPORT_ALREADY_CONFIRMED', '已确认的导入不能重新检查。');
    }
    await rejectCompletedElsewhere(db, id);
    const storedData = plainRecord(jsonValue(stored.data_json)) ?? {};
    const sourceRows = await sourceRowsForStoredBatch(db, id, storedData);
    if (!sourceRows) {
        fail(409, 'OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED', '这次历史导入缺少原始文件行，请重新上传文件。');
    }
    if (!hasEffectiveMappingSnapshot(importMappingSnapshotFromInput({ mappingSnapshot: plainRecord(storedData.mappingSnapshot) })) && sourceRows.some((row) => row.salesAmount !== undefined && text(row.salesAmount))) {
        fail(409, 'OUTBOUND_IMPORT_MAPPING_SNAPSHOT_REQUIRED', '这次历史导入缺少金额字段映射快照，请重新上传并读取工作簿。');
    }
    const mappingSnapshot = importMappingSnapshotFromInput({
        mappingSnapshot: plainRecord(storedData.mappingSnapshot),
        workbookFingerprint: plainRecord(storedData.mappingSnapshot)?.workbookFingerprint
    });
    const { rows, skipped } = dataRowsFromSourceRows(sourceRows);
    const previous = publicBatchFromStored(stored);
    const { matchedRows, validation } = await validateAndMatchRows(db, rows, stored.warehouse_id, previous.settlementMonth, stored.template_type as OutboundTemplateType, mappingSnapshot, previous.importScope);
    const { periodStart, periodEnd } = periodFromRows(matchedRows);
    const overwriteImpact = await overwriteImpactForRows(db, stored.warehouse_id, matchedRows, text(previous.settlementMonth), previous.writeMode ?? 'incremental', previous.importScope);
    const summary: OutboundImportBatchPublic = {
        ...previous,
        status: 'previewed',
        period: { start: periodStart, end: periodEnd },
        rowCount: rows.length,
        skippedRows: skipped,
        unmatchedSkuCodes: validation.unmatchedSkuCodes,
        autoCreatableSkuCodes: autoCreatableSkuCodes(validation),
        blockedSkuCodes: validation.blockedSkuCodes,
        unmatchedSkuMappings: validation.unmatchedSkuMappings,
        unmatchedShops: validation.unmatchedShops,
        validationErrors: validation.validationErrors,
        matched: validation.matched,
        region: publicRegionSummary(matchedRows),
        overwriteImpact,
        confirmable: confirmable(validation),
        recheckable: true,
        sourceFileRequired: false
    };
    const refreshedMapping = publicMappingSummary(mappingSnapshot, matchedRows, rows.length);
    if (refreshedMapping) summary.mapping = refreshedMapping;
    const data = {
        summary,
        rowStorage: 'table',
        identityMode: summary.writeMode === 'incremental' ? 'incremental' : 'replacement',
        mappingSnapshot,
        taskEvidence: buildOutboundImportTaskEvidence(
            sanitizedSourceRows(sourceRows),
            matchedRows.map(matchedRowWithoutSourceValues)
        )
    };
    const validationJson = json(validation);
    const dataJson = json(data);
        const result = await db.database
            .prepare(`UPDATE warehouse_outbound_import_batches
         SET period_start = ?, period_end = ?, row_count = ?, validation_json = ?, data_json = ?
         WHERE id = ? AND status = 'previewed'`)
            .run(periodStart, periodEnd, rows.length, validationJson, dataJson, id) as {
            changes?: number | bigint;
        };
        if (Number(result.changes ?? 0) !== 1) {
            fail(409, 'OUTBOUND_IMPORT_ALREADY_CONFIRMED', '已确认的导入不能重新检查。');
        }
        await persistOutboundImportRows(db, id, sourceRows, matchedRows);
        await recordWarehouseShopFieldHistory(db, id, stored.warehouse_id, rows);
        await audit(db, operator, '重新检查仓库出库文件', `出库导入 ${id}`, {
            batchId: id,
            warehouseId: stored.warehouse_id,
            rowCount: rows.length,
            skippedRows: skipped.total,
            unmatchedSkuCodes: validation.unmatchedSkuCodes.length,
            unmatchedShops: validation.unmatchedShops.length,
            validationErrors: validation.validationErrors.length,
            overwriteRows: overwriteImpact.totalRows,
            overwriteQuantity: overwriteImpact.totalQuantity,
            sourceType: summary.sourceType,
            settlementMonth: summary.settlementMonth
        });
        if (sourceAttemptId) {
            await completeOutboundSourceFileAttempt(db, sourceAttemptId, { status: 'succeeded', batchId: id });
        }
        return publicBatchFromStored({
            ...stored,
            period_start: periodStart,
            period_end: periodEnd,
            row_count: rows.length,
            validation_json: validationJson,
            data_json: dataJson
        });
    });
}
export async function confirmOutboundImport(db: StagingDatabase, input: Record<string, unknown>, operator: string): Promise<OutboundImportBatchPublic | undefined> {
    const id = text(input.batchId ?? input.batch_id);
    if (!id) {
        fail(400, 'OUTBOUND_IMPORT_BATCH_REQUIRED', 'batchId 不能为空。');
    }
    const stored = await db.database
        .prepare(`SELECT id, warehouse_id, source_filename, template_type, status, validation_json, data_json
       FROM warehouse_outbound_import_batches
       WHERE id = ?`)
        .get(id) as {
        id: string;
        warehouse_id: string;
        source_filename: string;
        template_type: string;
        status: string;
        validation_json: string;
        data_json: unknown;
    } | undefined;
    if (!stored) {
        return undefined;
    }
    const storedData = jsonValue<Record<string, unknown>>(stored.data_json);
    const storedPreview = outboundImportBatchSummary(storedData);
    if (stored.status === 'confirmed') {
        return {
            ...outboundImportBatchSummary(storedData),
            status: 'confirmed',
            confirmable: false,
            recheckable: false,
            sourceFileRequired: false
        };
    }
    const backgroundConfirmation = input.backgroundConfirmation === true;
    if (stored.status !== 'previewed' && !(backgroundConfirmation && stored.status === 'confirming')) {
        fail(409, 'OUTBOUND_IMPORT_BATCH_NOT_CONFIRMABLE', '这次导入不是可确认状态。');
    }
    if (stored.status === 'previewed') await rejectCompletedElsewhere(db, id);
    if (isOverwriteWriteMode(storedPreview.writeMode) && storedPreview.overwriteConfirmationRequired === true && input.confirmScopeOverwrite !== true && input.confirmMonthlyOverwrite !== true) {
        fail(422, 'OUTBOUND_IMPORT_REPLACE_CONFIRMATION_REQUIRED', '覆盖数据需要再次确认后才能写入。');
    }
    const sourceRows = await sourceRowsForStoredBatch(db, id, storedData);
    if (!sourceRows) {
        fail(409, 'OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED', '这次历史导入缺少原始文件行，请重新上传文件。');
    }
    const validation = validationFromJson(stored.validation_json);
    if (!confirmable(validation)) {
        fail(422, 'OUTBOUND_IMPORT_UNMATCHED', '这次导入存在未匹配或校验错误，不能确认。');
    }
    confirmedPendingGoodsCodes(input, validation);
    if (!hasEffectiveMappingSnapshot(importMappingSnapshotFromInput({ mappingSnapshot: plainRecord(storedData.mappingSnapshot) })) && sourceRows.some((row) => row.salesAmount !== undefined && text(row.salesAmount))) {
        fail(409, 'OUTBOUND_IMPORT_MAPPING_SNAPSHOT_REQUIRED', '这次历史导入缺少金额字段映射快照，不能重新检查或确认。请重新上传并读取工作簿。');
    }
    let { rows: sourceDataRows } = dataRowsFromSourceRows(sourceRows);
    const confirmedAt = nowIso();
    let supersededRows = 0;
    let removedRows = 0;
    let replacedBatchCount = 0;
    let deletedRemarkCount = 0;
    let insertedRows = 0;
    let updatedRows = 0;
    let unchangedRows = 0;
    let incrementalIdentity = false;
    let rows: MatchedOutboundRow[] = [];
    let affectedOrders: AffectedOutboundOrder[] = [];
    let outboundDates: string[] = [];
    let overwriteImpact: OverwriteImpact = { totalRows: 0, totalQuantity: 0, scopes: [] };
    let previewSummary = outboundImportBatchSummary(storedData);
    let replaySummary: OutboundImportBatchPublic | undefined;
    await withTransaction(db, async () => {
        // Batch row lock serializes confirmation; warehouse lock serializes replacement/supersession scopes.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`outbound-import:${id}`]);
        const lockedBatch = await db.database.prepare('SELECT status, validation_json, data_json FROM warehouse_outbound_import_batches WHERE id = ? FOR UPDATE').get(id) as {
            status: string;
            validation_json: string;
            data_json: unknown;
        } | undefined;
        if (!lockedBatch) {
            return;
        }
        if (lockedBatch.status === 'confirmed') {
            replaySummary = {
                ...outboundImportBatchSummary(jsonValue<Record<string, unknown>>(lockedBatch.data_json)),
                status: 'confirmed',
                confirmable: false,
                recheckable: false,
                sourceFileRequired: false
            };
            return;
        }
        if (lockedBatch.status !== 'previewed' && !(backgroundConfirmation && lockedBatch.status === 'confirming')) {
            fail(409, 'OUTBOUND_IMPORT_BATCH_NOT_CONFIRMABLE', '这次导入不是可确认状态。');
        }
        if (lockedBatch.status === 'previewed') await rejectCompletedElsewhere(db, id);
        const lockedData = jsonValue<Record<string, unknown>>(lockedBatch.data_json);
        const lockedSourceRows = await sourceRowsForStoredBatch(db, id, lockedData);
        if (!lockedSourceRows) {
            fail(409, 'OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED', '这次历史导入缺少原始文件行，请重新上传文件。');
        }
        const lockedValidation = validationFromJson(lockedBatch.validation_json);
        if (!confirmable(lockedValidation)) {
            fail(422, 'OUTBOUND_IMPORT_UNMATCHED', '这次导入存在未匹配或校验错误，不能确认。');
        }
        const confirmedGoodsCodes = confirmedPendingGoodsCodes(input, lockedValidation);
        sourceDataRows = dataRowsFromSourceRows(lockedSourceRows).rows;
        const mappingSnapshot = importMappingSnapshotFromInput({
            mappingSnapshot: plainRecord(lockedData.mappingSnapshot),
            workbookFingerprint: plainRecord(lockedData.mappingSnapshot)?.workbookFingerprint
        });
        previewSummary = outboundImportBatchSummary(lockedData);
        if (isOverwriteWriteMode(previewSummary.writeMode) && previewSummary.overwriteConfirmationRequired === true && input.confirmScopeOverwrite !== true && input.confirmMonthlyOverwrite !== true) {
            fail(422, 'OUTBOUND_IMPORT_REPLACE_CONFIRMATION_REQUIRED', '覆盖数据需要再次确认后才能写入。');
        }
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-outbound:${stored.warehouse_id}`]);
        // A different but equivalent preview may have completed while this batch
        // waited for the warehouse lock. Recheck after acquiring the shared write
        // lock so only the first equivalent confirmation can write business rows.
        await rejectCompletedElsewhere(db, id);
        let current = await validateAndMatchRows(db, sourceDataRows, stored.warehouse_id, text(previewSummary.settlementMonth), stored.template_type as OutboundTemplateType, mappingSnapshot, previewSummary.importScope);
        if (current.validation.unmatchedSkuMappings.length > 0) {
            const staleUnmatchedCodes = current.validation.unmatchedSkuCodes.filter((code) => !confirmedGoodsCodes.has(code.toLocaleUpperCase()));
            if (staleUnmatchedCodes.length > 0) {
                fail(422, 'OUTBOUND_IMPORT_STALE', staleImportMessage(current.validation));
            }
            await provisionPendingGoodsForOutbound(
                db,
                stored.warehouse_id,
                id,
                current.validation.unmatchedSkuMappings.filter((mapping) => confirmedGoodsCodes.has(mapping.skuCode.toLocaleUpperCase())),
                operator
            );
            current = await validateAndMatchRows(db, sourceDataRows, stored.warehouse_id, text(previewSummary.settlementMonth), stored.template_type as OutboundTemplateType, mappingSnapshot, previewSummary.importScope);
        }
        if (!confirmable(current.validation)) {
            fail(422, 'OUTBOUND_IMPORT_STALE', staleImportMessage(current.validation));
        }
        if (current.validation.unmatchedSkuCodes.length > 0) {
            fail(422, 'OUTBOUND_IMPORT_PENDING_GOODS_CREATE_FAILED', '创建待校正货品失败，请重新检查后再确认。');
        }
        rows = current.matchedRows;
        const refreshedMapping = publicMappingSummary(mappingSnapshot, rows, sourceDataRows.length);
        if (refreshedMapping) previewSummary.mapping = refreshedMapping;
        outboundDates = uniqueSorted(rows.map((row) => text(row.outboundDate)));
        for (const month of uniqueSorted(outboundDates.map((date) => date.slice(0, 7))))
            await lockOpenSettlementMonth(db, month);
        const settlementMonth = text(previewSummary.settlementMonth);
        const writeMode = previewSummary.writeMode ?? 'incremental';
        const replacementScope = writeMode === 'replace_scope'
            ? previewSummary.importScope
            : writeMode === 'replace_month'
                ? previewSummary.importScope ?? importScopeFromInput({}, settlementMonth)
                : undefined;
        overwriteImpact = await overwriteImpactForRows(db, stored.warehouse_id, rows, settlementMonth, writeMode, previewSummary.importScope);
        affectedOrders = await affectedOrdersForConfirmation(db, rows, stored.warehouse_id, settlementMonth, replacementScope);
        await persistOutboundBatchAffectedOrders(db, id, affectedOrders);
        for (const month of uniqueSorted(overwriteImpact.scopes.map((scope) => text(scope.outboundDate).slice(0, 7)).filter(Boolean)))
            await lockOpenSettlementMonth(db, month);
        const dateRange = {
            start: replacementScope?.start ?? outboundDates[0] ?? null,
            end: replacementScope?.end ?? outboundDates[outboundDates.length - 1] ?? null
        };
        incrementalIdentity = writeMode === 'incremental' && hasIncrementalSourceIdentity(rows);
        const protectedMonths = uniqueSorted([
            ...outboundDates.map((date) => date.slice(0, 7)),
            ...overwriteImpact.scopes.map((scope) => text(scope.outboundDate).slice(0, 7)),
            ...(replacementScope ? monthsInDateRange(replacementScope.start, replacementScope.end) : [])
        ].filter(Boolean));
        for (const month of protectedMonths) await lockOpenSettlementMonth(db, month);
        const sourceReferences = await outboundImportSourceReferences(db, id);
        await preserveOutboundReconciliationDuring(db, stored.warehouse_id, protectedMonths, async () => {
            if (isOverwriteWriteMode(writeMode)) {
                if (writeMode === 'replace_month' && !settlementMonth) {
                    fail(422, 'OUTBOUND_IMPORT_REPLACE_MONTH_REQUIRED', '覆盖数据必须先选择数据月份。');
                }
                if (!replacementScope) {
                    fail(422, 'OUTBOUND_IMPORT_REPLACE_SCOPE_REQUIRED', '覆盖数据必须先选择有效的日期范围。');
                }
                const replacement = await replaceOutboundDetailsInScope(db, stored.warehouse_id, replacementScope, id, confirmedAt, writeMode === 'replace_month' ? settlementMonth : undefined);
                supersededRows = replacement.supersededRows;
                removedRows = replacement.removedRows;
                replacedBatchCount = replacement.replacedBatchCount;
                deletedRemarkCount = replacement.deletedRemarkCount;
            }
            else if (incrementalIdentity) {
                const result = await applyIncrementalOutboundDetails(db, stored.warehouse_id, rows, id, sourceReferences);
                insertedRows = result.insertedRows;
                updatedRows = result.updatedRows;
                unchangedRows = result.unchangedRows;
                supersededRows = result.supersededRows;
                removedRows = result.removedRows;
                replacedBatchCount = result.replacedBatchCount;
            }
            else {
                fail(422, 'OUTBOUND_IMPORT_IDENTITY_REQUIRED', '增量导入必须为每行提供系统单号、明细子单号和货品编号。');
            }
            const insertStatement = db.database.prepare(`INSERT INTO warehouse_outbound_lines
             (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, normalized_source_sku_code, source_product_name,
              system_order_no, normalized_system_order_no, source_sub_order_no, normalized_source_sub_order_no,
              source_document_no, normalized_source_document_no, source_line_key,
              quantity, outbound_date, paid_date, order_no, normalized_order_no, express_no, status, data_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`);
            if (!incrementalIdentity) {
                for (const row of rows) {
                    const hasBusinessIdentity = Boolean(row.systemOrderNo && row.sourceSubOrderNo);
                    await insertStatement.run(
                        lineId(), id, stored.warehouse_id, row.shopId, row.salesUnitId, row.shopName,
                        row.skuCode, hasBusinessIdentity ? normalizedOrderIdentity(row.skuCode) : null, row.productName,
                        hasBusinessIdentity ? row.systemOrderNo : null, hasBusinessIdentity ? normalizedOrderIdentity(row.systemOrderNo) : null,
                        hasBusinessIdentity ? row.sourceSubOrderNo : null, hasBusinessIdentity ? normalizedOrderIdentity(row.sourceSubOrderNo) : null,
                        hasBusinessIdentity ? row.sourceDocumentNo : null, hasBusinessIdentity ? normalizedSourceDocumentIdentity(row.sourceDocumentNo) : null,
                        hasBusinessIdentity ? row.sourceLineKey : null,
                        row.quantity, row.outboundDate, row.paidDate, row.orderNo, normalizedOrderIdentity(row.orderNo),
                        row.expressNo, json(sourceReferences.has(row.sourceIndex)
                            ? referenceOutboundLineData(outboundLineData(row), sourceReferences.get(row.sourceIndex)!)
                            : outboundLineData(row))
                    );
                    insertedRows += 1;
                }
            }
        });
        await persistOutboundLineRegionProjection(db, id);
        const confirmedStatus = backgroundConfirmation ? 'reconciling' : 'confirmed';
        const confirmedSummary = {
            ...previewSummary,
            status: confirmedStatus,
            confirmable: false,
            recheckable: false,
            sourceFileRequired: false,
            postedAt: confirmedAt,
            postedBy: operator,
            overwriteImpact: { ...overwriteImpact, scopes: [] },
            insertedRows,
            ...(incrementalIdentity ? { updatedRows, unchangedRows } : {}),
            supersededRows,
            removedRows,
            replacedBatchCount,
            deletedRemarkCount,
            outboundDates,
            ...(backgroundConfirmation ? {
                processing: {
                    stage: 'reconciling' as const,
                    processedRows: rows.length,
                    totalRows: rows.length,
                    progress: 90
                }
            } : { processing: undefined })
        };
        await persistOutboundImportRows(db, id, lockedSourceRows, rows);
        const queuedConfirmation = plainRecord(lockedData.queuedConfirmation)
            ?? (backgroundConfirmation ? {
                operator,
                ...(text(input.sourceAttemptId) ? { sourceAttemptId: text(input.sourceAttemptId) } : {})
            } : undefined);
        const confirmedData = {
            summary: confirmedSummary,
            rowStorage: 'table',
            identityMode: previewSummary.writeMode === 'incremental' ? 'incremental' : 'replacement',
            mappingSnapshot,
            taskEvidence: buildOutboundImportTaskEvidence(
                sanitizedSourceRows(lockedSourceRows),
                rows.map(matchedRowWithoutSourceValues)
            ),
            ...(queuedConfirmation ? { queuedConfirmation } : {})
        };
        await db.database
            .prepare('UPDATE warehouse_outbound_import_batches SET status = ?, data_json = ?, posted_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run(confirmedStatus, json(confirmedData), id);
        await audit(db, operator, '确认仓库出库导入', `出库导入 ${id}`, {
            batchId: id,
            warehouseId: stored.warehouse_id,
            rowCount: rows.length,
            dateRange,
            outboundDates,
            supersededRows,
            overwrittenRows: supersededRows,
            removedRows,
            replacedBatchCount,
            deletedRemarkCount,
            overwrittenQuantity: overwriteImpact.totalQuantity,
            insertedRows,
            updatedRows,
            unchangedRows,
            overwriteScopes: overwriteImpact.scopes,
            operator
        });
    });
    if (replaySummary) {
        return replaySummary;
    }
    return {
        ...previewSummary,
        status: backgroundConfirmation ? 'reconciling' : 'confirmed',
        confirmable: false,
        recheckable: false,
        sourceFileRequired: false,
        postedAt: confirmedAt,
        postedBy: operator,
        overwriteImpact,
        insertedRows,
        ...(incrementalIdentity ? { updatedRows, unchangedRows } : {}),
        supersededRows,
        removedRows,
        replacedBatchCount,
        deletedRemarkCount,
        outboundDates,
        affectedOrders,
        ...(backgroundConfirmation ? {
            processing: {
                stage: 'reconciling',
                processedRows: rows.length,
                totalRows: rows.length,
                progress: 90
            }
        } : { processing: undefined })
    };
}

export const OUTBOUND_ASYNC_CONFIRM_ROW_THRESHOLD = 2_000;

export async function queueOutboundImportConfirmation(db: StagingDatabase, input: Record<string, unknown>, operator: string, sourceAttemptOperator?: OutboundSourceFileOperator) {
    const id = text(input.batchId ?? input.batch_id);
    if (!id) fail(400, 'OUTBOUND_IMPORT_BATCH_REQUIRED', 'batchId 不能为空。');
    return await withTransaction(db, async () => {
        const stored = await db.database.prepare(`SELECT id, warehouse_id, source_filename, template_type, status,
          period_start, period_end, row_count, validation_json, data_json, source_file_id
          FROM warehouse_outbound_import_batches WHERE id = ? FOR UPDATE`).get(id) as StoredOutboundImportBatch | undefined;
        if (!stored) return undefined;
        if (stored.status === 'confirmed') return publicBatchFromStored(stored);
        if (stored.status === 'confirming' || stored.status === 'reconciling') return publicBatchFromStored(stored);
        if (stored.status !== 'previewed') fail(409, 'OUTBOUND_IMPORT_BATCH_NOT_CONFIRMABLE', '这次导入不是可确认状态。');
        await rejectCompletedElsewhere(db, id);
        const storedData = plainRecord(jsonValue(stored.data_json)) ?? {};
        const preview = outboundImportBatchSummary(storedData);
        if (isOverwriteWriteMode(preview.writeMode) && preview.overwriteConfirmationRequired === true
            && input.confirmScopeOverwrite !== true && input.confirmMonthlyOverwrite !== true) {
            fail(422, 'OUTBOUND_IMPORT_REPLACE_CONFIRMATION_REQUIRED', '覆盖数据需要再次确认后才能写入。');
        }
        const validation = validationFromJson(stored.validation_json);
        if (!confirmable(validation)) fail(422, 'OUTBOUND_IMPORT_UNMATCHED', '这次导入存在未匹配或校验错误，不能确认。');
        confirmedPendingGoodsCodes(input, validation);
        const sourceAttemptId = stored.source_file_id && sourceAttemptOperator
            ? (await appendOutboundSourceFileAttempt(db, stored.source_file_id, {
                stage: 'confirm', status: 'started', operator: sourceAttemptOperator, batchId: id
            })).attemptId
            : undefined;
        const queuedConfirmation = {
            batchId: id,
            confirmedPendingGoodsCodes: stringValues(input.confirmedPendingGoodsCodes),
            ...(input.confirmScopeOverwrite === true ? { confirmScopeOverwrite: true } : {}),
            ...(input.confirmMonthlyOverwrite === true ? { confirmMonthlyOverwrite: true } : {}),
            operator,
            ...(sourceAttemptId ? { sourceAttemptId } : {})
        };
        const summary = {
            ...preview,
            status: 'confirming',
            confirmable: false,
            recheckable: false,
            processing: {
                stage: 'confirming' as const,
                processedRows: 0,
                totalRows: stored.row_count,
                progress: 5
            }
        };
        const data = { ...storedData, summary, queuedConfirmation };
        await db.database.prepare("UPDATE warehouse_outbound_import_batches SET status = 'confirming', data_json = ? WHERE id = ? AND status = 'previewed'")
            .run(json(data), id);
        return publicBatchFromStored({ ...stored, status: 'confirming', data_json: data });
    });
}

type OutboundConfirmationCompletion = (batchId: string, operator: string) => Promise<void>;
const scheduledOutboundImportConfirmations = new Set<string>();

export async function finalizeOutboundImportConfirmation(db: StagingDatabase, id: string, sourceAttemptId?: string) {
    await withTransaction(db, async () => {
        const stored = await db.database.prepare('SELECT status, data_json FROM warehouse_outbound_import_batches WHERE id = ? FOR UPDATE').get(id) as { status: string; data_json: unknown } | undefined;
        if (!stored || stored.status !== 'reconciling') return;
        const data = plainRecord(jsonValue(stored.data_json)) ?? {};
        const summary = plainRecord(data.summary) ?? {};
        const confirmedSummary = { ...summary };
        delete confirmedSummary.processing;
        const confirmedData = { ...data };
        delete confirmedData.queuedConfirmation;
        await db.database.prepare("UPDATE warehouse_outbound_import_batches SET status = 'confirmed', data_json = ? WHERE id = ? AND status = 'reconciling'")
            .run(json({ ...confirmedData, summary: { ...confirmedSummary, status: 'confirmed' } }), id);
        if (sourceAttemptId) {
            await completeOutboundSourceFileAttempt(db, sourceAttemptId, { status: 'succeeded', batchId: id });
        }
    });
}

async function processQueuedOutboundImportConfirmation(db: StagingDatabase, id: string, onConfirmed: OutboundConfirmationCompletion) {
    const lockClient = await db.pool.connect();
    let locked = false;
    try {
        const lock = await lockClient.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [`outbound-import-confirmation:${id}`]);
        locked = lock.rows[0]?.locked === true;
        if (!locked) return;
        const stored = await db.database.prepare('SELECT status, operator, data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(id) as { status: string; operator: string | null; data_json: unknown } | undefined;
        if (!stored || !['confirming', 'reconciling'].includes(stored.status)) return;
        const storedData = plainRecord(jsonValue(stored.data_json)) ?? {};
        const queued = plainRecord(storedData.queuedConfirmation);
        if (stored.status === 'confirming' && !queued) fail(409, 'OUTBOUND_IMPORT_CONFIRMATION_TASK_MISSING', '后台确认任务缺少必要信息，请刷新后重试。');
        const operator = text(queued?.operator ?? stored.operator, '系统后台');
        let sourceAttemptId = text(queued?.sourceAttemptId) || undefined;
        if (sourceAttemptId) {
            const activeAttemptId = await restartOutboundSourceFileAttempt(db, sourceAttemptId);
            if (activeAttemptId && activeAttemptId !== sourceAttemptId) {
                sourceAttemptId = activeAttemptId;
                const refreshedData = {
                    ...storedData,
                    queuedConfirmation: { ...queued, sourceAttemptId: activeAttemptId }
                };
                await db.database.prepare('UPDATE warehouse_outbound_import_batches SET data_json = ? WHERE id = ?')
                    .run(json(refreshedData), id);
            }
            else if (!activeAttemptId) sourceAttemptId = undefined;
        }
        if (stored.status === 'confirming') {
            await confirmOutboundImport(db, { ...queued!, batchId: id, backgroundConfirmation: true }, operator);
        }
        await onConfirmed(id, operator);
        await finalizeOutboundImportConfirmation(db, id, sourceAttemptId);
    }
    finally {
        try {
            if (locked) await lockClient.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [`outbound-import-confirmation:${id}`]);
        }
        finally {
            lockClient.release();
        }
    }
}

export function scheduleOutboundImportConfirmation(db: StagingDatabase, id: string, onConfirmed: OutboundConfirmationCompletion) {
    const key = `${db.databaseUrl}\u001f${id}`;
    if (scheduledOutboundImportConfirmations.has(key)) return;
    scheduledOutboundImportConfirmations.add(key);
    setImmediate(() => {
        void processQueuedOutboundImportConfirmation(db, id, onConfirmed)
            .catch(async (error) => {
                const failure = queuedPreviewError(error);
                await withTransaction(db, async () => {
                    const stored = await db.database.prepare('SELECT status, data_json FROM warehouse_outbound_import_batches WHERE id = ? FOR UPDATE').get(id) as { status: string; data_json: unknown } | undefined;
                    if (!stored || !['confirming', 'reconciling'].includes(stored.status)) return;
                    const data = plainRecord(jsonValue(stored.data_json)) ?? {};
                    const summary = plainRecord(data.summary) ?? {};
                    const remarkCount = error instanceof WorkflowError && ['OUTBOUND_IMPORT_RECONCILIATION_PROTECTED', 'OUTBOUND_IMPORT_RECONCILIATION_BASIS_CHANGED'].includes(error.code)
                        ? numberValue(plainRecord(error.details)?.remarkCount)
                        : undefined;
                    const retryablePreview = stored.status === 'confirming';
                    const updated = await db.database.prepare("UPDATE warehouse_outbound_import_batches SET status = ?, data_json = ? WHERE id = ? AND status = ?").run(
                        retryablePreview ? 'previewed' : 'reconciling',
                        json({
                            ...data,
                            summary: {
                                ...summary,
                                status: retryablePreview ? 'previewed' : 'reconciling',
                                confirmable: retryablePreview,
                                recheckable: retryablePreview,
                                processing: {
                                    stage: 'failed',
                                    processedRows: 0,
                                    totalRows: Number(summary.rowCount ?? 0),
                                    progress: 100,
                                    errorCode: failure.code,
                                    errorMessage: failure.message,
                                    ...(remarkCount !== undefined ? { remarkCount } : {})
                                }
                            }
                        }),
                        id,
                        stored.status
                    );
                    const sourceAttemptId = text(plainRecord(data.queuedConfirmation)?.sourceAttemptId);
                    if (Number(updated.changes ?? 0) === 1 && sourceAttemptId) {
                        await completeOutboundSourceFileAttempt(db, sourceAttemptId, { status: 'failed', batchId: id, errorCode: failure.code });
                    }
                });
            })
            .finally(() => scheduledOutboundImportConfirmations.delete(key));
    });
}

export async function resumeOutboundImportConfirmations(db: StagingDatabase, onConfirmed: OutboundConfirmationCompletion) {
    const rows = await db.database.prepare("SELECT id FROM warehouse_outbound_import_batches WHERE status IN ('confirming', 'reconciling') ORDER BY created_at, id").all() as Array<{ id: string }>;
    for (const row of rows) scheduleOutboundImportConfirmation(db, row.id, onConfirmed);
}
function dateFilterValue(query: Record<string, unknown>, camel: string, snake: string) {
    const value = text(query[camel] ?? query[snake]);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}
const UNLINKED_SHOP_FILTER = '__unlinked__';
function filtersFromQuery(query: Record<string, unknown>): OutboundDashboardFilters {
    const requestedGranularity = text(query.granularity).toLowerCase();
    const granularity: OutboundDashboardGranularity = ['day', 'week', 'biweek', 'month', 'quarter', 'year'].includes(requestedGranularity)
        ? requestedGranularity as Exclude<OutboundDashboardGranularity, 'total'>
        : 'total';
    return {
        dateFrom: dateFilterValue(query, 'dateFrom', 'date_from') || dateFilterValue(query, 'startDate', 'start_date'),
        dateTo: dateFilterValue(query, 'dateTo', 'date_to') || dateFilterValue(query, 'endDate', 'end_date'),
        warehouseId: text(query.warehouseId ?? query.warehouse_id),
        shopId: text(query.shopId ?? query.shop_id),
        productId: text(query.productId ?? query.product_id ?? query.product),
        salesUnitId: text(query.salesUnitId ?? query.sales_unit_id ?? query.salesUnit),
        includeGifts: query.includeGifts !== false && query.includeGifts !== 'false',
        granularity
    };
}
function lineFilters(filters: OutboundDashboardFilters): SqlFilter {
    const where = ["line.status = 'active'"];
    const params: Array<string | number> = [];
    if (filters.dateFrom) {
        where.push('line.outbound_date >= ?');
        params.push(filters.dateFrom);
    }
    if (filters.dateTo) {
        where.push('line.outbound_date <= ?');
        params.push(filters.dateTo);
    }
    if (filters.warehouseId) {
        where.push('line.warehouse_id = ?');
        params.push(filters.warehouseId);
    }
    if (filters.shopId === UNLINKED_SHOP_FILTER) {
        where.push("(line.shop_id IS NULL OR line.shop_id = '')");
    }
    else if (filters.shopId) {
        where.push('line.shop_id = ?');
        params.push(filters.shopId);
    }
    if (filters.salesUnitId) {
        where.push('line.sales_unit_id = ?');
        params.push(filters.salesUnitId);
    }
    if (filters.productId) {
        where.push(`EXISTS (
         SELECT 1
         FROM sales_units filter_unit
         LEFT JOIN sales_unit_components filter_component ON filter_component.sales_unit_id = filter_unit.id
         WHERE filter_unit.id = line.sales_unit_id
           AND (filter_unit.product_id = ? OR filter_component.product_id = ?)
       )`);
        params.push(filters.productId, filters.productId);
    }
    return {
        whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '',
        params
    };
}
function lineFiltersWithoutProduct(filters: OutboundDashboardFilters): SqlFilter {
    return lineFilters({ ...filters, productId: '' });
}
async function shopRecord(db: StagingDatabase, shopId: string | null) {
    return parseJson<Record<string, unknown>>(shopId ? (await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ?').get(shopId) as JsonRow | undefined) : undefined);
}
async function salesUnitRecord(db: StagingDatabase, salesUnitId: string | null) {
    return parseJson<Record<string, unknown>>(salesUnitId
        ? (await db.database
            .prepare(`SELECT data_json
             FROM sales_units
             WHERE id = ?
             UNION ALL
             SELECT data_json
             FROM sales_units_optional
             WHERE id = ?
             LIMIT 1`)
            .get(salesUnitId, salesUnitId) as JsonRow | undefined)
        : undefined);
}
const salesUnitLookupSql = `(
  SELECT id, product_id, sales_unit_code, data_json
  FROM sales_units
  UNION ALL
  SELECT id, product_id, sales_unit_code, data_json
  FROM sales_units_optional
 )`;
const UNMAINTAINED_PRODUCT_ID = '__unmaintained__';

function outboundDashboardProductIdentity(row: { product_id: string; product_code: string | null; product_name: string | null }) {
    const unmaintained = row.product_id === UNMAINTAINED_PRODUCT_ID;
    return {
        productId: row.product_id,
        productCode: unmaintained ? '' : row.product_code ?? row.product_id,
        productName: unmaintained ? '未维护' : row.product_name ?? row.product_id
    };
}
function isoDate(value: Date) {
    return value.toISOString().slice(0, 10);
}
function utcDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return undefined;
    }
    const result = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(result.getTime()) || isoDate(result) !== value ? undefined : result;
}
function addUtcDays(value: Date, days: number) {
    const result = new Date(value.getTime());
    result.setUTCDate(result.getUTCDate() + days);
    return result;
}
function isoWeekIdentity(weekStart: Date) {
    const thursday = addUtcDays(weekStart, 3);
    const isoYear = thursday.getUTCFullYear();
    const januaryFourth = new Date(Date.UTC(isoYear, 0, 4));
    const weekOneStart = addUtcDays(januaryFourth, -((januaryFourth.getUTCDay() + 6) % 7));
    const week = Math.floor((weekStart.getTime() - weekOneStart.getTime()) / (7 * 86_400_000)) + 1;
    return { isoYear, week };
}
function outboundDashboardPeriod(outboundDate: string, granularity: Exclude<OutboundDashboardGranularity, 'total'>): Required<OutboundDashboardPeriod> | undefined {
    const date = utcDate(outboundDate);
    if (!date) {
        return undefined;
    }
    if (granularity === 'day') {
        return { periodStart: outboundDate, periodEnd: outboundDate };
    }
    if (granularity === 'month') {
        const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
        return { periodStart: isoDate(start), periodEnd: isoDate(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))) };
    }
    if (granularity === 'quarter') {
        const quarterStartMonth = Math.floor(date.getUTCMonth() / 3) * 3;
        const start = new Date(Date.UTC(date.getUTCFullYear(), quarterStartMonth, 1));
        return { periodStart: isoDate(start), periodEnd: isoDate(new Date(Date.UTC(date.getUTCFullYear(), quarterStartMonth + 3, 0))) };
    }
    if (granularity === 'year') {
        return {
            periodStart: `${date.getUTCFullYear()}-01-01`,
            periodEnd: `${date.getUTCFullYear()}-12-31`
        };
    }
    const weekStart = addUtcDays(date, -((date.getUTCDay() + 6) % 7));
    if (granularity === 'week') {
        return { periodStart: isoDate(weekStart), periodEnd: isoDate(addUtcDays(weekStart, 6)) };
    }
    const { week } = isoWeekIdentity(weekStart);
    const start = week % 2 === 0 ? addUtcDays(weekStart, -7) : weekStart;
    // ISO years with Week 53 leave it as a final single-week bucket before the next year's Week 1.
    const duration = week === 53 ? 6 : 13;
    return { periodStart: isoDate(start), periodEnd: isoDate(addUtcDays(start, duration)) };
}
function clippedOutboundDashboardPeriod(period: Required<OutboundDashboardPeriod>, filters: OutboundDashboardFilters): Required<OutboundDashboardPeriod> {
    return {
        periodStart: filters.dateFrom && filters.dateFrom > period.periodStart ? filters.dateFrom : period.periodStart,
        periodEnd: filters.dateTo && filters.dateTo < period.periodEnd ? filters.dateTo : period.periodEnd
    };
}
function outboundDashboardPeriodStartSql(dateSql: string, granularity: Exclude<OutboundDashboardGranularity, 'total'>) {
    if (granularity === 'day') return dateSql;
    if (granularity === 'week') return `TO_CHAR(date_trunc('week', ${dateSql}::date), 'YYYY-MM-DD')`;
    if (granularity === 'month') return `TO_CHAR(date_trunc('month', ${dateSql}::date), 'YYYY-MM-DD')`;
    if (granularity === 'quarter') return `TO_CHAR(date_trunc('quarter', ${dateSql}::date), 'YYYY-MM-DD')`;
    if (granularity === 'year') return `TO_CHAR(date_trunc('year', ${dateSql}::date), 'YYYY-MM-DD')`;
    return `TO_CHAR(date_trunc('week', ${dateSql}::date) - CASE WHEN MOD(EXTRACT(WEEK FROM ${dateSql}::date)::integer, 2) = 0 THEN INTERVAL '7 days' ELSE INTERVAL '0 days' END, 'YYYY-MM-DD')`;
}
async function productRecord(db: StagingDatabase, productId: string | null) {
    return parseJson<Record<string, unknown>>(productId ? (await db.database.prepare('SELECT data_json FROM products WHERE product_id = ?').get(productId) as JsonRow | undefined) : undefined);
}
function groupedOptions(value: string | null | undefined) {
    if (!value) {
        return [];
    }
    return sortedOptions(value
        .split(',')
        .map((entry) => {
        const [id, name] = entry.split('\u001F');
        return { id: text(id), name: text(name, text(id)) };
    })
        .filter((option) => option.id));
}
async function listOutboundDashboardShopSkuByPeriod(db: StagingDatabase, filters: OutboundDashboardFilters & {
    granularity: Exclude<OutboundDashboardGranularity, 'total'>;
}) {
    const sqlFilter = lineFilters(filters);
    const periodSql = outboundDashboardPeriodStartSql('line.outbound_date', filters.granularity);
    const rows = await db.database.prepare(`SELECT
         ${periodSql} AS period_start,
         line.shop_id,
         shop.shop AS shop_name,
         shop.platform AS shop_platform,
         line.sales_unit_id,
         unit.sales_unit_code,
         unit.data_json AS unit_data_json,
         string_agg(DISTINCT line.warehouse_id || chr(31) || COALESCE(warehouse.name, line.warehouse_id), ',') AS warehouses,
         SUM(line.quantity) AS quantity
       FROM warehouse_outbound_lines line
       LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
       LEFT JOIN platform_shops shop ON shop.id = line.shop_id
       LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
       ${sqlFilter.whereSql}
       GROUP BY ${periodSql}, line.shop_id, shop.shop, shop.platform, line.sales_unit_id, unit.sales_unit_code, unit.data_json
       ORDER BY period_start, line.shop_id, line.sales_unit_id`).all(...sqlFilter.params) as Array<{
        period_start: string;
        shop_id: string | null;
        shop_name: string | null;
        shop_platform: string | null;
        sales_unit_id: string | null;
        sales_unit_code: string | null;
        unit_data_json: string | null;
        warehouses: string | null;
        quantity: number;
    }>;
    return Promise.all(rows.map(async (row) => {
        const naturalPeriod = outboundDashboardPeriod(row.period_start, filters.granularity);
        if (!naturalPeriod) return undefined;
        const salesUnitCode = row.sales_unit_code || text(parseJson<Record<string, unknown>>(row.unit_data_json ? { data_json: row.unit_data_json } : undefined)?.salesUnitCode);
        return {
            ...clippedOutboundDashboardPeriod(naturalPeriod, filters),
            shopId: row.shop_id,
            shop: row.shop_name ? row.shop_name : text((await shopRecord(db, row.shop_id))?.shop),
            platform: text(row.shop_platform),
            salesUnitId: row.sales_unit_id,
            salesUnitCode,
            salesUnitName: text(parseJson<Record<string, unknown>>(row.unit_data_json ? { data_json: row.unit_data_json } : undefined)?.name, salesUnitCode),
            warehouses: groupedOptions(row.warehouses),
            quantity: Number(row.quantity)
        };
    })).then((result) => result.filter((row): row is NonNullable<typeof row> => Boolean(row)));
}
export async function listOutboundDashboardShopSku(db: StagingDatabase, query: Record<string, unknown>) {
    const filters = filtersFromQuery(query);
    if (filters.granularity !== 'total') {
        return listOutboundDashboardShopSkuByPeriod(db, filters as OutboundDashboardFilters & { granularity: Exclude<OutboundDashboardGranularity, 'total'> });
    }
    const sqlFilter = lineFilters(filters);
    const rows = await db.database
        .prepare(`SELECT
         line.shop_id,
         shop.shop AS shop_name,
         shop.platform AS shop_platform,
         line.sales_unit_id,
         unit.sales_unit_code,
         unit.data_json AS unit_data_json,
         string_agg(DISTINCT line.warehouse_id || chr(31) || COALESCE(warehouse.name, line.warehouse_id), ',') AS warehouses,
         SUM(line.quantity) AS quantity
       FROM warehouse_outbound_lines line
       LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
       LEFT JOIN platform_shops shop ON shop.id = line.shop_id
       LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
       ${sqlFilter.whereSql}
       GROUP BY line.shop_id, shop.shop, shop.platform, line.sales_unit_id, unit.sales_unit_code, unit.data_json
       ORDER BY line.shop_id, line.sales_unit_id`)
        .all(...sqlFilter.params) as Array<{
        shop_id: string | null;
        shop_name: string | null;
        shop_platform: string | null;
        sales_unit_id: string | null;
        sales_unit_code: string | null;
        unit_data_json: string | null;
        warehouses: string | null;
        quantity: number;
    }>;
    return Promise.all(rows.map(async (row) => {
        const shop = row.shop_name ? row.shop_name : text((await shopRecord(db, row.shop_id))?.shop);
        const salesUnitCode = row.sales_unit_code
            ? row.sales_unit_code
            : text((await salesUnitRecord(db, row.sales_unit_id))?.salesUnitCode);
        return {
            shopId: row.shop_id,
            shop,
            platform: text(row.shop_platform),
            salesUnitId: row.sales_unit_id,
            salesUnitCode,
            salesUnitName: text(parseJson<Record<string, unknown>>(row.unit_data_json ? { data_json: row.unit_data_json } : undefined)?.name, salesUnitCode),
            warehouses: groupedOptions(row.warehouses),
            quantity: Number(row.quantity)
        };
    }));
}
async function listOutboundDashboardSkuByPeriod(db: StagingDatabase, filters: OutboundDashboardFilters & {
    granularity: Exclude<OutboundDashboardGranularity, 'total'>;
}) {
    const sqlFilter = lineFilters(filters);
    const periodSql = outboundDashboardPeriodStartSql('line.outbound_date', filters.granularity);
    const rows = await db.database.prepare(`SELECT
         ${periodSql} AS period_start,
         line.sales_unit_id,
         unit.sales_unit_code,
         unit.data_json AS unit_data_json,
         string_agg(DISTINCT line.warehouse_id || chr(31) || COALESCE(warehouse.name, line.warehouse_id), ',') AS warehouses,
         SUM(line.quantity) AS quantity
       FROM warehouse_outbound_lines line
       LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
       LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
       ${sqlFilter.whereSql}
       GROUP BY ${periodSql}, line.sales_unit_id, unit.sales_unit_code, unit.data_json
       ORDER BY period_start, line.sales_unit_id`).all(...sqlFilter.params) as Array<{
        period_start: string;
        sales_unit_id: string | null;
        sales_unit_code: string | null;
        unit_data_json: string | null;
        warehouses: string | null;
        quantity: number;
    }>;
    return rows.flatMap((row) => {
        const naturalPeriod = outboundDashboardPeriod(row.period_start, filters.granularity);
        if (!naturalPeriod) return [];
        const salesUnitCode = row.sales_unit_code || text(parseJson<Record<string, unknown>>(row.unit_data_json ? { data_json: row.unit_data_json } : undefined)?.salesUnitCode);
        return [{
            ...clippedOutboundDashboardPeriod(naturalPeriod, filters),
            salesUnitId: row.sales_unit_id,
            salesUnitCode,
            salesUnitName: text(parseJson<Record<string, unknown>>(row.unit_data_json ? { data_json: row.unit_data_json } : undefined)?.name, salesUnitCode),
            warehouses: groupedOptions(row.warehouses),
            quantity: Number(row.quantity)
        }];
    });
}
export async function listOutboundDashboardSku(db: StagingDatabase, query: Record<string, unknown>) {
    const filters = filtersFromQuery(query);
    if (filters.granularity !== 'total') {
        return listOutboundDashboardSkuByPeriod(db, filters as OutboundDashboardFilters & { granularity: Exclude<OutboundDashboardGranularity, 'total'> });
    }
    const sqlFilter = lineFilters(filters);
    const rows = await db.database
        .prepare(`SELECT
         line.sales_unit_id,
         unit.sales_unit_code,
         unit.data_json AS unit_data_json,
         string_agg(DISTINCT line.warehouse_id || chr(31) || COALESCE(warehouse.name, line.warehouse_id), ',') AS warehouses,
         SUM(line.quantity) AS quantity
       FROM warehouse_outbound_lines line
       LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
       LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
       ${sqlFilter.whereSql}
       GROUP BY line.sales_unit_id, unit.sales_unit_code, unit.data_json
       ORDER BY line.sales_unit_id`)
        .all(...sqlFilter.params) as Array<{
        sales_unit_id: string | null;
        sales_unit_code: string | null;
        unit_data_json: string | null;
        warehouses: string | null;
        quantity: number;
    }>;
    return Promise.all(rows.map(async (row) => {
        const salesUnitCode = row.sales_unit_code
            ? row.sales_unit_code
            : text((await salesUnitRecord(db, row.sales_unit_id))?.salesUnitCode);
        return {
            salesUnitId: row.sales_unit_id,
            salesUnitCode,
            salesUnitName: text(parseJson<Record<string, unknown>>(row.unit_data_json ? { data_json: row.unit_data_json } : undefined)?.name, salesUnitCode),
            warehouses: groupedOptions(row.warehouses),
            quantity: Number(row.quantity)
        };
    }));
}
async function listOutboundDashboardProductByPeriod(db: StagingDatabase, filters: OutboundDashboardFilters & {
    granularity: Exclude<OutboundDashboardGranularity, 'total'>;
}) {
    const sqlFilter = lineFiltersWithoutProduct(filters);
    const productWhere = filters.productId ? 'AND expanded.product_id = ?' : '';
    const params = filters.productId ? [...sqlFilter.params, filters.productId] : sqlFilter.params;
    const periodSql = outboundDashboardPeriodStartSql('expanded.outbound_date', filters.granularity);
    const rows = await db.database.prepare(`WITH expanded AS (
         SELECT
           line.outbound_date,
           line.warehouse_id,
           line.quantity,
           COALESCE(component.product_id, unit.product_id, '${UNMAINTAINED_PRODUCT_ID}') AS product_id,
           COALESCE(component.quantity, 1) AS component_quantity
         FROM warehouse_outbound_lines line
         LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
         LEFT JOIN sales_unit_components component ON component.sales_unit_id = line.sales_unit_id
         ${sqlFilter.whereSql}
       )
       SELECT
         ${periodSql} AS period_start,
         expanded.product_id,
         product.product_code,
         product.product_name,
         string_agg(DISTINCT expanded.warehouse_id || chr(31) || COALESCE(warehouse.name, expanded.warehouse_id), ',') AS warehouses,
         SUM(expanded.quantity * expanded.component_quantity) AS quantity
       FROM expanded
       LEFT JOIN products product ON product.product_id = expanded.product_id
       LEFT JOIN warehouses warehouse ON warehouse.id = expanded.warehouse_id
       WHERE 1 = 1
         ${productWhere}
       GROUP BY ${periodSql}, expanded.product_id, product.product_code, product.product_name
       ORDER BY period_start, expanded.product_id`).all(...params) as Array<{
        period_start: string;
        product_id: string;
        product_code: string | null;
        product_name: string | null;
        warehouses: string | null;
        quantity: number;
    }>;
    return rows.flatMap((row) => {
        const naturalPeriod = outboundDashboardPeriod(row.period_start, filters.granularity);
        if (!naturalPeriod) return [];
        return [{
            ...clippedOutboundDashboardPeriod(naturalPeriod, filters),
            ...outboundDashboardProductIdentity(row),
            warehouses: groupedOptions(row.warehouses),
            quantity: Number(row.quantity)
        }];
    });
}
export async function listOutboundDashboardProduct(db: StagingDatabase, query: Record<string, unknown>) {
    const filters = filtersFromQuery(query);
    if (filters.granularity !== 'total') {
        return listOutboundDashboardProductByPeriod(db, filters as OutboundDashboardFilters & { granularity: Exclude<OutboundDashboardGranularity, 'total'> });
    }
    const sqlFilter = lineFiltersWithoutProduct(filters);
    const productWhere = filters.productId ? 'AND expanded.product_id = ?' : '';
    const params = filters.productId ? [...sqlFilter.params, filters.productId] : sqlFilter.params;
    const rows = await db.database
        .prepare(`WITH expanded AS (
         SELECT
           line.warehouse_id,
           line.quantity,
           COALESCE(component.product_id, unit.product_id, '${UNMAINTAINED_PRODUCT_ID}') AS product_id,
           COALESCE(component.quantity, 1) AS component_quantity
         FROM warehouse_outbound_lines line
         LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
         LEFT JOIN sales_unit_components component ON component.sales_unit_id = line.sales_unit_id
         ${sqlFilter.whereSql}
       )
       SELECT
         expanded.product_id,
         product.product_code,
         product.product_name,
         string_agg(DISTINCT expanded.warehouse_id || chr(31) || COALESCE(warehouse.name, expanded.warehouse_id), ',') AS warehouses,
         SUM(quantity * component_quantity) AS quantity
       FROM expanded
       LEFT JOIN products product ON product.product_id = expanded.product_id
       LEFT JOIN warehouses warehouse ON warehouse.id = expanded.warehouse_id
       WHERE 1 = 1
         ${productWhere}
       GROUP BY expanded.product_id, product.product_code, product.product_name
       ORDER BY expanded.product_id`)
        .all(...params) as Array<{
        product_id: string;
        product_code: string | null;
        product_name: string | null;
        warehouses: string | null;
        quantity: number;
    }>;
    return Promise.all(rows.map(async (row) => {
        const fallback = row.product_id === UNMAINTAINED_PRODUCT_ID || (row.product_code && row.product_name) ? undefined : await productRecord(db, row.product_id);
        const identity = outboundDashboardProductIdentity({
            ...row,
            product_code: row.product_code || text(fallback?.productCode) || null,
            product_name: row.product_name || text(fallback?.productName) || null
        });
        return {
            ...identity,
            warehouses: groupedOptions(row.warehouses),
            quantity: Number(row.quantity)
        };
    }));
}
async function listOutboundDashboardShopProductByPeriod(db: StagingDatabase, filters: OutboundDashboardFilters & {
    granularity: Exclude<OutboundDashboardGranularity, 'total'>;
}) {
    const sqlFilter = lineFiltersWithoutProduct(filters);
    const productWhere = filters.productId ? 'AND expanded.product_id = ?' : '';
    const params = filters.productId ? [...sqlFilter.params, filters.productId] : sqlFilter.params;
    const periodSql = outboundDashboardPeriodStartSql('expanded.outbound_date', filters.granularity);
    const rows = await db.database.prepare(`WITH expanded AS (
         SELECT
           line.outbound_date,
           line.warehouse_id,
           line.shop_id,
           line.quantity,
           COALESCE(component.product_id, unit.product_id, '${UNMAINTAINED_PRODUCT_ID}') AS product_id,
           COALESCE(component.quantity, 1) AS component_quantity
         FROM warehouse_outbound_lines line
         LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
         LEFT JOIN sales_unit_components component ON component.sales_unit_id = line.sales_unit_id
         ${sqlFilter.whereSql}
       )
       SELECT
         ${periodSql} AS period_start,
         expanded.shop_id,
         shop.shop AS shop_name,
         shop.platform AS shop_platform,
         expanded.product_id,
         product.product_code,
         product.product_name,
         string_agg(DISTINCT expanded.warehouse_id || chr(31) || COALESCE(warehouse.name, expanded.warehouse_id), ',') AS warehouses,
         SUM(expanded.quantity * expanded.component_quantity) AS quantity
       FROM expanded
       LEFT JOIN platform_shops shop ON shop.id = expanded.shop_id
       LEFT JOIN products product ON product.product_id = expanded.product_id
       LEFT JOIN warehouses warehouse ON warehouse.id = expanded.warehouse_id
       WHERE 1 = 1
         ${productWhere}
       GROUP BY ${periodSql}, expanded.shop_id, shop.shop, shop.platform, expanded.product_id, product.product_code, product.product_name
       ORDER BY period_start, expanded.shop_id, expanded.product_id`).all(...params) as Array<{
        period_start: string;
        shop_id: string | null;
        shop_name: string | null;
        shop_platform: string | null;
        product_id: string;
        product_code: string | null;
        product_name: string | null;
        warehouses: string | null;
        quantity: number;
    }>;
    return rows.flatMap((row) => {
        const naturalPeriod = outboundDashboardPeriod(row.period_start, filters.granularity);
        if (!naturalPeriod) return [];
        return [{
            ...clippedOutboundDashboardPeriod(naturalPeriod, filters),
            shopId: row.shop_id,
            shop: text(row.shop_name, row.shop_id ?? ''),
            platform: text(row.shop_platform),
            ...outboundDashboardProductIdentity(row),
            warehouses: groupedOptions(row.warehouses),
            quantity: Number(row.quantity)
        }];
    });
}
export async function listOutboundDashboardShopProduct(db: StagingDatabase, query: Record<string, unknown>) {
    const filters = filtersFromQuery(query);
    if (filters.granularity !== 'total') {
        return listOutboundDashboardShopProductByPeriod(db, filters as OutboundDashboardFilters & { granularity: Exclude<OutboundDashboardGranularity, 'total'> });
    }
    const sqlFilter = lineFiltersWithoutProduct(filters);
    const productWhere = filters.productId ? 'AND expanded.product_id = ?' : '';
    const params = filters.productId ? [...sqlFilter.params, filters.productId] : sqlFilter.params;
    const rows = await db.database.prepare(`WITH expanded AS (
         SELECT
           line.warehouse_id,
           line.shop_id,
           line.quantity,
           COALESCE(component.product_id, unit.product_id, '${UNMAINTAINED_PRODUCT_ID}') AS product_id,
           COALESCE(component.quantity, 1) AS component_quantity
         FROM warehouse_outbound_lines line
         LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
         LEFT JOIN sales_unit_components component ON component.sales_unit_id = line.sales_unit_id
         ${sqlFilter.whereSql}
       )
       SELECT
         expanded.shop_id,
         shop.shop AS shop_name,
         shop.platform AS shop_platform,
         expanded.product_id,
         product.product_code,
         product.product_name,
         string_agg(DISTINCT expanded.warehouse_id || chr(31) || COALESCE(warehouse.name, expanded.warehouse_id), ',') AS warehouses,
         SUM(expanded.quantity * expanded.component_quantity) AS quantity
       FROM expanded
       LEFT JOIN platform_shops shop ON shop.id = expanded.shop_id
       LEFT JOIN products product ON product.product_id = expanded.product_id
       LEFT JOIN warehouses warehouse ON warehouse.id = expanded.warehouse_id
       WHERE 1 = 1
         ${productWhere}
       GROUP BY expanded.shop_id, shop.shop, shop.platform, expanded.product_id, product.product_code, product.product_name
       ORDER BY expanded.shop_id, expanded.product_id`).all(...params) as Array<{
        shop_id: string | null;
        shop_name: string | null;
        shop_platform: string | null;
        product_id: string;
        product_code: string | null;
        product_name: string | null;
        warehouses: string | null;
        quantity: number;
    }>;
    return rows.map((row) => ({
        shopId: row.shop_id,
        shop: text(row.shop_name, row.shop_id ?? ''),
        platform: text(row.shop_platform),
        ...outboundDashboardProductIdentity(row),
        warehouses: groupedOptions(row.warehouses),
        quantity: Number(row.quantity)
    }));
}
export async function getOutboundDashboardSummary(db: StagingDatabase, query: Record<string, unknown>) {
    const filters = filtersFromQuery(query);
    const sqlFilter = lineFilters(filters);
    const row = await db.database.prepare(`WITH filtered_lines AS MATERIALIZED (
         SELECT line.quantity, line.sales_unit_id, line.shop_id, line.warehouse_id, line.outbound_date, line.batch_id
         FROM warehouse_outbound_lines line
         ${sqlFilter.whereSql}
       ),
       summary AS (
         SELECT
           COALESCE(SUM(quantity), 0) AS total_quantity,
           COUNT(DISTINCT NULLIF(sales_unit_id, '')) AS goods_count,
           COUNT(DISTINCT NULLIF(shop_id, '')) AS shops_count,
           COUNT(DISTINCT NULLIF(warehouse_id, '')) AS warehouses_count,
           COALESCE(MAX(outbound_date), '') AS latest_outbound_date
         FROM filtered_lines
       ),
       latest_batch AS (
         SELECT
           batch.posted_at,
           NULLIF(batch.data_json #>> '{summary,postedBy}', '') AS posted_by
         FROM warehouse_outbound_import_batches batch
         JOIN (SELECT DISTINCT batch_id FROM filtered_lines WHERE batch_id IS NOT NULL) filtered_batch
           ON filtered_batch.batch_id = batch.id
         WHERE batch.posted_at IS NOT NULL
         ORDER BY batch.posted_at DESC, batch.id DESC
         LIMIT 1
       )
       SELECT
         summary.*,
         COALESCE(latest_batch.posted_at::text, '') AS latest_confirmed_at,
         COALESCE(latest_batch.posted_by, '') AS latest_confirmed_by
       FROM summary
       LEFT JOIN latest_batch ON TRUE`)
        .get(...sqlFilter.params) as {
        total_quantity: number | string;
        goods_count: number | string;
        shops_count: number | string;
        warehouses_count: number | string;
        latest_outbound_date: string | null;
        latest_confirmed_at: string | null;
        latest_confirmed_by: string | null;
    };
    return {
        totalQuantity: Number(row.total_quantity),
        goodsCount: Number(row.goods_count),
        shopsCount: Number(row.shops_count),
        warehousesCount: Number(row.warehouses_count),
        latestOutboundDate: text(row.latest_outbound_date),
        latestConfirmedAt: text(row.latest_confirmed_at),
        latestConfirmedBy: text(row.latest_confirmed_by)
    };
}
function amountIssueId(type: NonNullable<OutboundDetailAmountState['issueType']>, identity: string) {
    return `AMT-${createHash('sha256').update(`${type}\u001f${identity}`).digest('hex').slice(0, 16).toUpperCase()}`;
}
function detailAmountSnapshot(row: OutboundAmountAnalysisRow) {
    const data = parseJson<Record<string, unknown>>({ data_json: row.data_json }) ?? {};
    const amount = data.sourceAmountCents;
    return {
        amountCents: Number.isSafeInteger(amount) && Number(amount) >= 0 ? Number(amount) : undefined,
        sourceAmountField: text(data.sourceAmountField),
        granularity: text(data.amountGranularity)
    };
}
export function analyzeOutboundDetailAmounts(rows: OutboundAmountAnalysisRow[]) {
    const states = new Map<string, OutboundDetailAmountState>();
    const packageGroups = new Map<string, OutboundAmountAnalysisRow[]>();
    const allAmountGroups = new Map<string, OutboundAmountAnalysisRow[]>();
    const snapshots = new Map(rows.map((row) => [row.id, detailAmountSnapshot(row)]));
    for (const row of rows) {
        const snapshot = snapshots.get(row.id)!;
        if (snapshot.amountCents === undefined || !snapshot.sourceAmountField) {
            const issueId = amountIssueId('missing_amount', row.id);
            states.set(row.id, {
                status: 'missing', issueId, issueType: 'missing_amount', peerIds: [row.id],
                issueMessage: '该行没有可用的导入金额快照。数量已保留，金额未计入。'
            });
            continue;
        }
        const normalizedOrder = normalizedOrderIdentity(row.order_no);
        const normalizedExpress = normalizedOrderIdentity(row.express_no);
        if (!row.shop_id || !normalizedOrder || !normalizedExpress) {
            const issueId = amountIssueId('missing_identity', row.id);
            states.set(row.id, {
                status: 'conflict', amountCents: snapshot.amountCents, issueId, issueType: 'missing_identity', peerIds: [row.id],
                issueMessage: `缺少${[!row.shop_id ? '已关联店铺' : '', !normalizedOrder ? '订单号' : '', !normalizedExpress ? '快递单号' : ''].filter(Boolean).join('、')}，系统无法确定金额属于哪个包裹。数量已保留，金额未计入。`
            });
            continue;
        }
        const packageIdentity = outboundPackageIdentity({
            warehouseId: row.warehouse_id,
            shopId: row.shop_id,
            orderNo: normalizedOrder,
            expressNo: normalizedExpress,
            settlementMonth: row.outbound_date.slice(0, 7)
        });
        const allAmountGroup = allAmountGroups.get(packageIdentity);
        if (allAmountGroup) allAmountGroup.push(row);
        else allAmountGroups.set(packageIdentity, [row]);
        if (snapshot.granularity === 'line') {
            states.set(row.id, { status: 'included', amountCents: snapshot.amountCents, importedAllocationCents: snapshot.amountCents });
            continue;
        }
        if (snapshot.granularity !== OUTBOUND_AMOUNT_GRANULARITY) {
            const issueId = amountIssueId('invalid_granularity', row.id);
            states.set(row.id, {
                status: 'conflict', amountCents: snapshot.amountCents, issueId, issueType: 'invalid_granularity', peerIds: [row.id],
                issueMessage: '该行缺少可识别的历史金额口径，系统无法安全归并金额。'
            });
            continue;
        }
        states.set(row.id, { status: 'package_shared', amountCents: snapshot.amountCents });
        const packageGroup = packageGroups.get(packageIdentity);
        if (packageGroup) packageGroup.push(row);
        else packageGroups.set(packageIdentity, [row]);
    }
    const mixedIdentities = new Set<string>();
    for (const [identity, group] of allAmountGroups) {
        const granularities = new Set(group.map((row) => snapshots.get(row.id)!.granularity));
        if (!(granularities.has('line') && granularities.has(OUTBOUND_AMOUNT_GRANULARITY))) continue;
        mixedIdentities.add(identity);
        const issueId = amountIssueId('mixed_granularity', identity);
        const peerIds = group.map((row) => row.id);
        for (const row of group) {
            states.set(row.id, {
                status: 'conflict', amountCents: snapshots.get(row.id)!.amountCents, issueId, issueType: 'mixed_granularity', peerIds,
                issueMessage: '同一仓库、店铺、订单号和快递单号同时存在历史按行金额与按包裹金额，请先完成历史口径修复。'
            });
        }
    }
    for (const [identity, group] of packageGroups) {
        if (mixedIdentities.has(identity)) continue;
        const amounts = new Set(group.map((row) => snapshots.get(row.id)!.amountCents));
        const peerIds = group.map((row) => row.id);
        if (amounts.size > 1) {
            const issueId = amountIssueId('package_amount_mismatch', identity);
            for (const row of group) {
                states.set(row.id, {
                    status: 'conflict', amountCents: snapshots.get(row.id)!.amountCents, issueId, issueType: 'package_amount_mismatch', peerIds,
                    issueMessage: '同一仓库、店铺、订单号和快递单号下出现了不同的包裹金额，系统无法选择其中一个金额。'
                });
            }
            continue;
        }
        const sourceAmount = snapshots.get(group[0]!.id)!.amountCents!;
        const sorted = [...group].sort((left, right) => {
            const leftKey = [left.system_order_no, left.source_sub_order_no, left.source_sku_code, left.id].map((value) => text(value)).join('\u001f');
            const rightKey = [right.system_order_no, right.source_sub_order_no, right.source_sku_code, right.id].map((value) => text(value)).join('\u001f');
            return leftKey.localeCompare(rightKey, 'zh-Hans-CN');
        });
        const hasStoredAllocation = sorted.some((row) => Boolean(row.remark_allocation_is_explicit));
        const explicit = sorted.every((row) => Boolean(row.remark_allocation_is_explicit) && Number.isSafeInteger(row.remark_imported_allocation_cents));
        const explicitTotal = explicit ? sorted.reduce((sum, row) => sum + Number(row.remark_imported_allocation_cents), 0) : -1;
        const useExplicit = explicit && explicitTotal === sourceAmount && sorted.every((row) => Number(row.remark_imported_allocation_cents) >= 0);
        const groupId = outboundAmountGroupId(identity);
        if (hasStoredAllocation && !useExplicit) {
            const issueId = amountIssueId('stale_allocation', identity);
            for (const row of sorted) {
                states.set(row.id, {
                    status: 'conflict', amountCents: sourceAmount, issueId, issueType: 'stale_allocation', peerIds,
                    amountGroupId: groupId,
                    issueMessage: '历史金额分配与当前导入金额不一致，请联系管理员核对。'
                });
            }
            continue;
        }
        for (const [index, row] of sorted.entries()) {
            states.set(row.id, {
                status: 'package_shared', amountCents: sourceAmount, peerIds, amountGroupId: groupId,
                importedAllocationCents: useExplicit ? Number(row.remark_imported_allocation_cents) : index === 0 ? sourceAmount : 0
            });
        }
    }
    return states;
}
export async function resolveOutboundDuplicateIssue(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
    void db;
    void input;
    void operator;
    fail(409, 'DUPLICATE_RESOLUTION_DISABLED', '金额按订单与快递单自动去重，不支持人工合并出库记录。');
}
type OutboundDashboardFieldAccess = {
    canViewSourceValues: boolean;
    canViewQuoteAmounts: boolean;
    canViewCost: boolean;
    canViewPrice: boolean;
    canViewProfit: boolean;
};
type SourceHeaderPermission = keyof Pick<OutboundDashboardFieldAccess, 'canViewQuoteAmounts' | 'canViewCost' | 'canViewPrice' | 'canViewProfit'> | 'operational';
function sourceHeaderPermission(header: string): SourceHeaderPermission | undefined {
    const normalized = header.normalize('NFKC').replace(/[\s_\-()（）]/g, '').toLocaleLowerCase();
    if (/(成本|采购价|采购金额|进货价|进价|供货价|出厂价|费用|费率|平台费|服务费|运费|扣点|扣费|税额|税率|cost|expense|fee)/i.test(normalized)) return 'canViewCost';
    if (/(利润|毛利|净利|收益率|毛利率|profit|margin)/i.test(normalized)) return 'canViewProfit';
    if (/(佣金|提成|返佣|commission)/i.test(normalized)) return 'canViewProfit';
    if (/(成交总价|支付金额|买家实付|销售金额|订单金额|应付金额|实付金额|结算金额|回款|收入|金额|salesamount|revenue)/i.test(normalized)) return 'canViewQuoteAmounts';
    if (/(结算价|单价|售价|零售价|价格|报价|折扣|货值|price|quote)/i.test(normalized)) return 'canViewPrice';
    if (/(编号|单号|订单|子单|货品|商品|产品|规格|编码|条码|店铺|仓库|状态|数量|重量|体积|品牌|分类|名称|简称|平台|物流|快递|地区|地址|收件人|客户|账号|电话|手机|证件|时间|日期|人员|制单|打单|拣货|打包|检视|验货|业务员|波次|打印|备注|留言|包装|赠品|组合装|分销商|发票|来源|序号|identity|order|sku|goods|product|shop|warehouse|status|quantity|weight|volume|name|logistics|express|address|phone|date|time|note)/i.test(normalized)) return 'operational';
    return undefined;
}
function visibleSourceValues(value: unknown, access: OutboundDashboardFieldAccess) {
    if (!access.canViewSourceValues) return undefined;
    const sourceValues = plainRecord(value);
    if (!sourceValues) return undefined;
    const canViewUnclassified = access.canViewQuoteAmounts && access.canViewCost && access.canViewPrice && access.canViewProfit;
    return Object.fromEntries(Object.entries(sourceValues).filter(([header]) => {
        const permission = sourceHeaderPermission(header);
        if (permission === 'operational') return true;
        if (!permission) return canViewUnclassified;
        return access[permission];
    }));
}
function outboundDetailRow(row: OutboundDetailSourceRow, state: OutboundDetailAmountState | undefined, states: Map<string, OutboundDetailAmountState>, rowsById: Map<string, OutboundDetailSourceRow>, access: OutboundDashboardFieldAccess, summaryOnly = false) {
    const canViewAmounts = access.canViewQuoteAmounts;
    const storedData = plainRecord(jsonValue(row.data_json));
    const sourceValues = visibleSourceValues(storedData?.sourceValues, access);
    const peerRows = canViewAmounts && !summaryOnly && state?.peerIds ? state.peerIds.map((id) => rowsById.get(id)).filter((peer): peer is OutboundDetailSourceRow => Boolean(peer)).map((peer) => {
        const peerState = states.get(peer.id);
        return {
            id: peer.id, batchId: peer.batch_id, sourceFilename: peer.source_filename, outboundDate: peer.outbound_date,
            warehouseName: peer.warehouse_name, shopName: peer.shop_name, shopPlatform: text(peer.shop_platform), orderNo: text(peer.order_no), expressNo: text(peer.express_no),
            salesUnitCode: peer.sales_unit_code, salesUnitName: peer.sales_unit_name, quantity: Number(peer.quantity),
            amountCents: peerState?.amountCents, amountStatus: peerState?.status,
            importedAllocationCents: peerState?.importedAllocationCents,
            reconciledAmountCents: peerState?.status !== 'conflict' && Number.isSafeInteger(peer.remark_reconciled_amount_cents)
                ? Number(peer.remark_reconciled_amount_cents)
                : peerState?.importedAllocationCents,
            paidDate: text(peer.paid_date), sourceSkuCode: peer.source_sku_code, sourceProductName: peer.source_product_name
        };
    }) : undefined;
    const importedAllocationCents = state?.importedAllocationCents;
    const hasRemark = Boolean(text(row.remark_option_id));
    const rule = text(row.remark_amount_rule_snapshot) || 'keep_source';
    const pendingManualAmount = hasRemark && ['manual', 'manual_actual', 'manual_refund'].includes(rule)
        && !Number.isSafeInteger(row.remark_reconciled_amount_cents);
    const reconciledAmountCents = pendingManualAmount || state?.status === 'conflict'
        ? undefined
        : Number.isSafeInteger(row.remark_reconciled_amount_cents)
            ? Number(row.remark_reconciled_amount_cents)
            : importedAllocationCents;
    return {
        id: row.id, batchId: row.batch_id, sourceFilename: row.source_filename,
        warehouseId: row.warehouse_id, warehouseName: row.warehouse_name,
        shopId: row.shop_id, shopName: row.shop_name, shopPlatform: text(row.shop_platform),
        salesUnitId: row.sales_unit_id, salesUnitCode: row.sales_unit_code, salesUnitName: row.sales_unit_name,
        sourceSkuCode: row.source_sku_code, sourceProductName: row.source_product_name,
        systemOrderNo: text(row.system_order_no ?? storedData?.systemOrderNo),
        sourceDocumentNo: text(row.source_document_no), sourceSubOrderNo: text(row.source_sub_order_no ?? storedData?.sourceSubOrderNo),
        quantity: Number(row.quantity), outboundDate: row.outbound_date, paidDate: text(row.paid_date),
        orderNo: text(row.order_no), expressNo: text(row.express_no),
        attributedUserId: text(row.attributed_user_id), attributedUserName: text(row.attributed_user_name), attributedUserRole: text(row.attributed_user_role),
        remarkOptionId: text(row.remark_option_id), remarkLabel: text(row.remark_label),
        remarkUpdatedBy: text(row.remark_updated_by), remarkUpdatedAt: text(row.remark_updated_at),
        ...(sourceValues ? { sourceValues } : {}),
        ...(canViewAmounts ? {
            amountCents: state?.amountCents, amountStatus: state?.status ?? 'missing', amountIssueId: state?.issueId,
            amountIssueType: state?.issueType, amountIssueMessage: state?.issueMessage, amountIssuePeers: peerRows,
            amountGroupId: state?.amountGroupId,
            amountGroupPeers: state?.amountGroupId ? peerRows : undefined,
            importedAllocationCents,
            amountInputCents: Number.isSafeInteger(row.remark_reconciled_amount_cents) && importedAllocationCents !== undefined
                ? rule === 'manual_refund'
                    ? importedAllocationCents - Number(row.remark_reconciled_amount_cents)
                    : (rule === 'manual_actual' || rule === 'manual') ? Number(row.remark_reconciled_amount_cents) : undefined
                : undefined,
            reconciledAmountCents,
            reconciliationDifferenceCents: reconciledAmountCents !== undefined && importedAllocationCents !== undefined
                ? reconciledAmountCents - importedAllocationCents : undefined,
            amountRule: rule,
            amountIsManual: Boolean(row.remark_amount_is_manual)
        } : {})
    };
}
export async function listOutboundDashboardLines(
    db: StagingDatabase,
    query: Record<string, unknown>,
    accessInput: OutboundDashboardFieldAccess | boolean,
    options: { allRows?: boolean; maxRows?: number; confirmedOnly?: boolean; materializeSourceValues?: boolean; summaryOnly?: boolean } = {}
) {
    const access = typeof accessInput === 'boolean'
        ? {
            canViewSourceValues: accessInput,
            canViewQuoteAmounts: accessInput,
            canViewCost: accessInput,
            canViewPrice: accessInput,
            canViewProfit: accessInput
        }
        : accessInput;
    const canViewAmounts = access.canViewQuoteAmounts;
    const filters = filtersFromQuery(query);
    const baseFilter = lineFilters({ ...filters, productId: '', salesUnitId: '' });
    if (options.confirmedOnly) {
        baseFilter.whereSql += " AND EXISTS (SELECT 1 FROM warehouse_outbound_import_batches confirmed_batch WHERE confirmed_batch.id = line.batch_id AND confirmed_batch.status IN ('confirmed', 'replaced'))";
    }
    if (options.maxRows !== undefined) {
        const boundedMaxRows = Math.max(1, Math.trunc(options.maxRows));
        const countRow = await db.database.prepare(`SELECT COUNT(*) AS total
          FROM warehouse_outbound_lines line
          ${baseFilter.whereSql}`).get(...baseFilter.params) as { total: number | string };
        if (Number(countRow.total) > boundedMaxRows) {
            fail(422, 'OUTBOUND_EXPORT_ROW_LIMIT_EXCEEDED', `当前筛选超过 ${boundedMaxRows} 行，请缩小导出范围。`);
        }
    }
    const baseRows = await db.database.prepare(`SELECT line.id, line.batch_id, batch.source_filename,
         line.warehouse_id, COALESCE(warehouse.name, line.warehouse_id) AS warehouse_name,
         COALESCE(line.shop_id, '') AS shop_id, COALESCE(shop.shop, line.raw_shop_name, line.shop_id, '未关联店铺') AS shop_name,
         shop.platform AS shop_platform,
         line.sales_unit_id, COALESCE(unit.sales_unit_code, line.source_sku_code, '') AS sales_unit_code,
         COALESCE(unit.data_json ->> 'name', unit.sales_unit_code, line.source_sku_code, '未关联货品') AS sales_unit_name,
         COALESCE(line.source_sku_code, '') AS source_sku_code, COALESCE(line.source_product_name, '') AS source_product_name,
         line.system_order_no, line.source_sub_order_no, line.source_document_no,
         line.quantity, line.outbound_date, line.paid_date, line.order_no, line.express_no,
         attribution.attributed_user_id, attribution.attributed_user_name, attribution.attributed_user_role,
         line_remark.option_id AS remark_option_id, line_remark.option_label_snapshot AS remark_label,
         line_remark.updated_by AS remark_updated_by, line_remark.updated_at AS remark_updated_at,
         line_remark.amount_rule_snapshot AS remark_amount_rule_snapshot,
         line_remark.imported_allocation_cents AS remark_imported_allocation_cents,
         line_remark.allocation_is_explicit AS remark_allocation_is_explicit,
         line_remark.reconciled_amount_cents AS remark_reconciled_amount_cents,
         line_remark.amount_is_manual AS remark_amount_is_manual,
         ${access.canViewSourceValues && (options.materializeSourceValues !== false || text(query.search))
            ? 'line.data_json' : "(line.data_json - 'sourceValues')"} AS data_json,
         region_correction.data_json AS region_correction_json
       FROM warehouse_outbound_lines line
       LEFT JOIN warehouse_outbound_import_batches batch ON batch.id = line.batch_id
       LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
       LEFT JOIN platform_shops shop ON shop.id = line.shop_id
       LEFT JOIN sales_order_attributions attribution
         ON attribution.settlement_month = LEFT(line.outbound_date, 7)
        AND attribution.shop_id = line.shop_id
        AND attribution.normalized_order_no = line.normalized_order_no
        AND attribution.status = 'active'
       LEFT JOIN outbound_line_region_corrections region_correction ON region_correction.line_id = line.id
       LEFT JOIN outbound_line_remarks line_remark ON line_remark.line_id = line.id
       LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
       ${baseFilter.whereSql}
       ORDER BY line.outbound_date, line.id`).all(...baseFilter.params) as OutboundDetailSourceRow[];
    // Keep one parsed hot object per row for amount grouping, search and DTOs.
    // Reference hydration adds sourceValues only to the permitted result rows.
    for (const row of baseRows) row.data_json = jsonValue(row.data_json);
    const states = canViewAmounts ? analyzeOutboundDetailAmounts(baseRows) : new Map<string, OutboundDetailAmountState>();
    const selectedFilter = lineFilters(filters);
    const selectedRows = filters.productId || filters.salesUnitId
        ? await db.database.prepare(`SELECT line.id FROM warehouse_outbound_lines line ${selectedFilter.whereSql}`).all(...selectedFilter.params) as Array<{ id: string }>
        : baseRows.map((row) => ({ id: row.id }));
    const selectedIds = new Set(selectedRows.map((row) => row.id));
    const issueFilter = text(query.amountIssue ?? query.amount_issue).toLowerCase();
    let visibleRows = baseRows.filter((row) => selectedIds.has(row.id));
    const remarkOptionId = text(query.remarkOptionId ?? query.remark_option_id);
    if (remarkOptionId === '__set__') visibleRows = visibleRows.filter((row) => Boolean(text(row.remark_option_id)));
    else if (remarkOptionId === '__none__') visibleRows = visibleRows.filter((row) => !text(row.remark_option_id));
    else if (remarkOptionId) visibleRows = visibleRows.filter((row) => text(row.remark_option_id) === remarkOptionId);
    const sourceReadCache = createOutboundSourceReadCache();
    const search = text(query.search).toLocaleLowerCase();
    if (search) {
        if (access.canViewSourceValues) await hydrateOutboundLineSources(db, visibleRows, sourceReadCache);
        const terms = search.split(/\s+/).filter(Boolean);
        visibleRows = visibleRows.filter((row) => {
            const storedData = plainRecord(jsonValue(row.data_json));
            const sourceSubOrderNo = text(row.source_sub_order_no ?? storedData?.sourceSubOrderNo);
            const originalValues = Object.values(visibleSourceValues(storedData?.sourceValues, access) ?? {});
            const searchableValues = [row.system_order_no, row.source_document_no, row.order_no, sourceSubOrderNo, row.express_no, row.source_sku_code, row.source_product_name, row.sales_unit_code, row.sales_unit_name, row.shop_name, row.warehouse_name, row.source_filename, row.attributed_user_name, row.attributed_user_role, row.remark_label, ...originalValues]
                .map((value) => text(value).toLocaleLowerCase());
            return terms.every((term) => searchableValues.some((value) => value.includes(term)));
        });
    }
    if (canViewAmounts && issueFilter === 'conflict') visibleRows = visibleRows.filter((row) => states.get(row.id)?.status === 'conflict');
    if (canViewAmounts && issueFilter === 'missing') visibleRows = visibleRows.filter((row) => states.get(row.id)?.status === 'missing');
    if (canViewAmounts && issueFilter === 'any') visibleRows = visibleRows.filter((row) => ['missing', 'conflict'].includes(states.get(row.id)?.status ?? ''));
    visibleRows.sort((left, right) => right.outbound_date.localeCompare(left.outbound_date) || right.id.localeCompare(left.id));
    const total = visibleRows.length;
    const allIssues = canViewAmounts
        && ['any', 'missing', 'conflict'].includes(issueFilter)
        && text(query.allIssues ?? query.all_issues).toLowerCase() === 'true';
    const page = options.allRows ? 1 : Math.max(1, Math.trunc(Number(query.page) || 1));
    const pageSize = options.allRows
        ? Math.max(1, total)
        : allIssues
            ? Math.min(100, Math.max(1, total))
            : Math.min(100, Math.max(10, Math.trunc(Number(query.pageSize ?? query.page_size) || 50)));
    const pageRows = options.allRows ? visibleRows : visibleRows.slice((page - 1) * pageSize, page * pageSize);
    if (access.canViewSourceValues && options.materializeSourceValues !== false) {
        await hydrateOutboundLineSources(db, pageRows, sourceReadCache);
    }
    const rowsById = new Map(baseRows.map((row) => [row.id, row]));
    const resultAccess = options.materializeSourceValues === false ? { ...access, canViewSourceValues: false } : access;
    return {
        rows: pageRows.map((row) => outboundDetailRow(row, states.get(row.id), states, rowsById, resultAccess, options.summaryOnly === true)),
        total, page, pageSize
    };
}

export async function getOutboundReconciliationSummary(
    db: StagingDatabase,
    query: Record<string, unknown>,
    access: OutboundDashboardFieldAccess
) {
    if (!access.canViewQuoteAmounts) {
        return { totalRows: 0, importedAmountCents: null, reconciledAmountCents: null, differenceCents: null, unresolvedAmountRows: 0,
            involvedOrderCount: 0, reconciledOrderCount: 0, pendingOrderCount: 0, statisticsSource: 'draft' };
    }
    const requestedMonth = text(query.dateFrom ?? query.date_from).slice(0, 7);
    const exactMonth = /^\d{4}-\d{2}$/.test(requestedMonth)
        && text(query.dateTo ?? query.date_to).slice(0, 7) === requestedMonth;
    const lockedSnapshotRow = exactMonth
        ? await db.database.prepare(`SELECT data_json FROM month_close_snapshots
            WHERE settlement_month = ? AND snapshot_type = 'month_close' AND locked = 1
            ORDER BY created_at DESC, id DESC LIMIT 1`).get<{ data_json: unknown }>(requestedMonth)
        : undefined;
    const lockedBatchRow = exactMonth && !lockedSnapshotRow
        ? await db.database.prepare(`SELECT data_json FROM month_close_batches WHERE settlement_month = ? AND locked = 1`)
            .get<{ data_json: unknown }>(requestedMonth)
        : undefined;
    const protectedSnapshotRow = exactMonth
        ? await db.database.prepare(`SELECT data_json FROM outbound_reconciliation_month_snapshots WHERE settlement_month = ?`)
            .get<{ data_json: unknown }>(requestedMonth)
        : undefined;
    const reconciliationSnapshot = plainRecord(jsonValue(protectedSnapshotRow?.data_json));
    const snapshotFacts = Array.isArray(reconciliationSnapshot?.facts)
        ? reconciliationSnapshot.facts.map(plainRecord).filter((fact): fact is Record<string, unknown> => Boolean(fact))
        : [];
    const result = snapshotFacts.length > 0 ? undefined : await listOutboundDashboardLines(db, query, access, { allRows: true, materializeSourceValues: false, summaryOnly: true });
    const searchTerms = text(query.search).normalize('NFKC').toLocaleLowerCase('zh-CN').split(/\s+/).filter(Boolean);
    const remarkOptionId = text(query.remarkOptionId ?? query.remark_option_id);
    const amountIssue = text(query.amountIssue ?? query.amount_issue);
    const filteredSnapshotFacts = snapshotFacts.filter((fact) => {
        const outboundDate = text(fact.outboundDate);
        const factRemarkOptionId = text(fact.remarkOptionId);
        const amountStatus = text(fact.amountStatus);
        if (text(query.dateFrom ?? query.date_from) && outboundDate < text(query.dateFrom ?? query.date_from)) return false;
        if (text(query.dateTo ?? query.date_to) && outboundDate > text(query.dateTo ?? query.date_to)) return false;
        if (text(query.warehouseId ?? query.warehouse_id) && text(fact.warehouseId) !== text(query.warehouseId ?? query.warehouse_id)) return false;
        const requestedShop = text(query.shopId ?? query.shop_id);
        if (requestedShop === '__unlinked__' && text(fact.shopId)) return false;
        if (requestedShop && requestedShop !== '__unlinked__' && text(fact.shopId) !== requestedShop) return false;
        if (text(query.salesUnitId ?? query.sales_unit_id) && text(fact.salesUnitId) !== text(query.salesUnitId ?? query.sales_unit_id)) return false;
        if (remarkOptionId === '__set__' && !factRemarkOptionId) return false;
        if (remarkOptionId === '__none__' && factRemarkOptionId) return false;
        if (remarkOptionId && !['__set__', '__none__'].includes(remarkOptionId) && factRemarkOptionId !== remarkOptionId) return false;
        if (amountIssue === 'any' && !['missing', 'conflict'].includes(amountStatus)) return false;
        if (amountIssue === 'missing' && amountStatus !== 'missing') return false;
        if (amountIssue === 'conflict' && amountStatus !== 'conflict') return false;
        const searchText = [
            text(fact.operationalSearchText),
            access.canViewSourceValues ? text(fact.sourceSearchText) : ''
        ].filter(Boolean).join('\u001f');
        return searchTerms.every((term) => searchText.includes(term));
    });
    const aggregationRows = snapshotFacts.length > 0
        ? filteredSnapshotFacts.map((fact) => ({
            id: text(fact.lineId), warehouseId: text(fact.warehouseId), shopId: text(fact.shopId),
            orderNo: text(fact.orderNo), systemOrderNo: text(fact.systemOrderNo),
            importedAllocationCents: fact.importedAllocationCents,
            reconciledAmountCents: fact.reconciledAmountCents
        }))
        : result!.rows;
    let importedAmountCents = 0;
    let reconciledAmountCents = 0;
    let unresolvedAmountRows = 0;
    const orders = new Map<string, boolean>();
    for (const row of aggregationRows) {
        const orderKey = [row.warehouseId, row.shopId, row.orderNo || row.systemOrderNo || row.id]
            .map((value) => text(value)).join('\u001f');
        const imported = row.importedAllocationCents;
        const reconciled = row.reconciledAmountCents;
        if (!Number.isSafeInteger(imported) || !Number.isSafeInteger(reconciled)) {
            unresolvedAmountRows += 1;
            orders.set(orderKey, false);
            continue;
        }
        if (!orders.has(orderKey)) orders.set(orderKey, true);
        importedAmountCents += Number(imported);
        reconciledAmountCents += Number(reconciled);
        if (!Number.isSafeInteger(importedAmountCents) || !Number.isSafeInteger(reconciledAmountCents)) {
            fail(500, 'OUTBOUND_RECONCILIATION_SUMMARY_OVERFLOW', '月度对账金额超出安全范围，请缩小筛选范围。');
        }
    }
    const locked = Boolean(lockedSnapshotRow || lockedBatchRow);
    const reconciledOrderCount = [...orders.values()].filter(Boolean).length;
    return {
        totalRows: snapshotFacts.length > 0 ? filteredSnapshotFacts.length : result!.total,
        importedAmountCents,
        reconciledAmountCents,
        differenceCents: reconciledAmountCents - importedAmountCents,
        unresolvedAmountRows,
        involvedOrderCount: orders.size,
        reconciledOrderCount,
        pendingOrderCount: orders.size - reconciledOrderCount,
        statisticsSource: locked ? 'locked' : 'draft'
    };
}

export async function captureOutboundReconciliationSnapshot(db: StagingDatabase, settlementMonth: string, shopCorrectionId?: string) {
    if (shopCorrectionId) {
        const correction = await db.database.prepare(`SELECT id FROM warehouse_shop_corrections
            WHERE id = ? AND data_json->>'transactionId' = txid_current()::text
              AND jsonb_exists(data_json->'months', ?)`).get(shopCorrectionId, settlementMonth);
        if (!correction) fail(409, 'SHOP_CORRECTION_INVALID', '店铺更正记录无效。');
    }
    const [year, month] = settlementMonth.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
    const result = await listOutboundDashboardLines(db, {
        dateFrom: `${settlementMonth}-01`, dateTo: `${settlementMonth}-${String(lastDay).padStart(2, '0')}`
    }, {
        canViewSourceValues: true, canViewQuoteAmounts: true, canViewCost: false, canViewPrice: false, canViewProfit: false
    }, { allRows: true });
    const capturedAt = new Date().toISOString();
    const facts = result.rows.map((row) => ({
        lineId: row.id, warehouseId: row.warehouseId, shopId: row.shopId,
        salesUnitId: row.salesUnitId, outboundDate: row.outboundDate,
        orderNo: row.orderNo, systemOrderNo: row.systemOrderNo,
        remarkOptionId: row.remarkOptionId, amountStatus: row.amountStatus,
        importedAllocationCents: row.importedAllocationCents,
        reconciledAmountCents: row.reconciledAmountCents,
        operationalSearchText: [
            row.systemOrderNo, row.sourceDocumentNo, row.orderNo, row.sourceSubOrderNo,
            row.expressNo, row.sourceSkuCode, row.sourceProductName, row.salesUnitCode,
            row.salesUnitName, row.shopName, row.warehouseName, row.sourceFilename,
            row.attributedUserName, row.attributedUserRole, row.remarkLabel
        ].map((value) => text(value)).filter(Boolean).join('\u001f').normalize('NFKC').toLocaleLowerCase('zh-CN'),
        sourceSearchText: Object.values(plainRecord(row.sourceValues) ?? {})
            .map((value) => text(value)).filter(Boolean).join('\u001f').normalize('NFKC').toLocaleLowerCase('zh-CN')
    }));
    const previous = shopCorrectionId ? await db.database.prepare('SELECT snapshot_version FROM outbound_reconciliation_month_snapshots WHERE settlement_month = ?')
        .get<{ snapshot_version: number }>(settlementMonth) : undefined;
    const version = shopCorrectionId ? (previous?.snapshot_version ?? 0) + 1 : 1;
    await db.database.prepare(`INSERT INTO outbound_reconciliation_month_snapshots
      (settlement_month, snapshot_version, captured_at, data_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (settlement_month) ${shopCorrectionId ? 'DO UPDATE SET snapshot_version = EXCLUDED.snapshot_version, captured_at = EXCLUDED.captured_at, data_json = EXCLUDED.data_json' : 'DO NOTHING'}`)
        .run(settlementMonth, version, capturedAt, JSON.stringify({ version, capturedAt, facts, ...(shopCorrectionId ? { shopCorrectionId } : {}) }));
    return {
        version,
        capturedAt,
        factCount: facts.length
    };
}
async function loadSalesDataWorkspaceAmountBase(db: StagingDatabase, filters: OutboundDashboardFilters) {
    // Package-level amounts must be grouped before a goods filter is applied, otherwise
    // the full package amount could be attributed to one line in a mixed-goods package.
    const sqlFilter = lineFilters({ ...filters, productId: '', salesUnitId: '' });
    const rows = await db.database.prepare(`SELECT line.id, line.batch_id, COALESCE(batch.source_filename, '') AS source_filename, line.warehouse_id,
         COALESCE(warehouse.name, line.warehouse_id) AS warehouse_name,
         COALESCE(line.shop_id, '') AS shop_id,
         COALESCE(shop.shop, line.raw_shop_name, line.shop_id, '未关联店铺') AS shop_name,
         line.sales_unit_id, COALESCE(unit.sales_unit_code, line.source_sku_code, '') AS sales_unit_code,
         COALESCE(unit.data_json ->> 'name', unit.sales_unit_code, line.source_sku_code, '未关联货品') AS sales_unit_name,
         COALESCE(line.source_sku_code, '') AS source_sku_code, COALESCE(line.source_product_name, '') AS source_product_name,
         line.quantity, line.outbound_date, line.paid_date, line.order_no, line.express_no,
         attribution.attributed_user_id, attribution.attributed_user_name, attribution.attributed_user_role,
         jsonb_build_object(
           'sourceAmountCents', line.data_json -> 'sourceAmountCents',
           'sourceAmountField', line.data_json -> 'sourceAmountField',
           'amountGranularity', line.data_json -> 'amountGranularity',
           'region', line.data_json -> 'region'
         ) AS data_json,
         region_correction.data_json AS region_correction_json
       FROM warehouse_outbound_lines line
       LEFT JOIN warehouse_outbound_import_batches batch ON batch.id = line.batch_id
       LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
       LEFT JOIN platform_shops shop ON shop.id = line.shop_id
       LEFT JOIN sales_order_attributions attribution
         ON attribution.settlement_month = LEFT(line.outbound_date, 7)
        AND attribution.shop_id = line.shop_id
        AND attribution.normalized_order_no = line.normalized_order_no
        AND attribution.status = 'active'
       LEFT JOIN outbound_line_region_corrections region_correction ON region_correction.line_id = line.id
       LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
       ${sqlFilter.whereSql}
       ORDER BY line.outbound_date, line.id`).all(...sqlFilter.params) as OutboundDetailSourceRow[];
    const states = analyzeOutboundDetailAmounts(rows);
    const contributions: SalesAmountContribution[] = [];
    const packageGroups = new Map<string, typeof rows>();
    let amountMissingRows = 0;
    let amountIdentityConflict = 0;
    for (const row of rows) {
        const state = states.get(row.id);
        if (state?.status === 'missing') {
            amountMissingRows += 1;
            continue;
        }
        if (state?.status === 'conflict') {
            amountIdentityConflict += 1;
            continue;
        }
        if (state?.status === 'included') {
            contributions.push({
                amountCents: Number(state.amountCents), outboundDate: row.outbound_date,
                warehouseId: row.warehouse_id, warehouseName: row.warehouse_name,
                shopId: row.shop_id, shopName: row.shop_name, salesUnitId: row.sales_unit_id,
                salesUnitName: row.sales_unit_name, attributedUserId: text(row.attributed_user_id),
                attributedUserName: text(row.attributed_user_name), attributedUserRole: text(row.attributed_user_role),
                region: effectiveRegion(row.data_json, row.region_correction_json)
            });
            continue;
        }
        if (state?.status !== 'package_shared') continue;
        const packageKey = [row.warehouse_id, row.shop_id, normalizedOrderIdentity(row.order_no), normalizedOrderIdentity(row.express_no)].join('\u001f');
        const group = packageGroups.get(packageKey) ?? [];
        group.push(row);
        packageGroups.set(packageKey, group);
    }
    for (const group of packageGroups.values()) {
        const salesUnitIds = new Set(group.map((row) => row.sales_unit_id).filter(Boolean));
        const first = group[0]!;
        contributions.push({
            amountCents: Number(states.get(first.id)?.amountCents),
            outboundDate: group.map((row) => row.outbound_date).sort()[0]!,
            warehouseId: first.warehouse_id, warehouseName: first.warehouse_name,
            shopId: first.shop_id, shopName: first.shop_name,
            salesUnitId: salesUnitIds.size === 1 ? Array.from(salesUnitIds)[0]! : null,
            salesUnitName: salesUnitIds.size === 1 ? first.sales_unit_name : '多货品包裹',
            attributedUserId: text(first.attributed_user_id), attributedUserName: text(first.attributed_user_name), attributedUserRole: text(first.attributed_user_role),
            region: effectiveRegion(first.data_json, first.region_correction_json)
        });
    }
    const productRows = await db.database.prepare(`SELECT unit.id AS sales_unit_id,
         COALESCE(component.product_id, unit.product_id) AS product_id,
         COALESCE(product.product_code, COALESCE(component.product_id, unit.product_id)) AS product_code,
         COALESCE(product.product_name, COALESCE(component.product_id, unit.product_id)) AS product_name
       FROM sales_units unit
       LEFT JOIN sales_unit_components component ON component.sales_unit_id = unit.id
       LEFT JOIN products product ON product.product_id = COALESCE(component.product_id, unit.product_id)
       WHERE COALESCE(component.product_id, unit.product_id) IS NOT NULL
         AND COALESCE(component.product_id, unit.product_id) <> ''
       ORDER BY unit.id, product_name, product_id`).all() as Array<{
        sales_unit_id: string;
        product_id: string;
        product_code: string;
        product_name: string;
    }>;
    return { contributions, amountMissingRows, amountIdentityConflict, productRows };
}

type SalesDataWorkspaceAmountBase = Awaited<ReturnType<typeof loadSalesDataWorkspaceAmountBase>>;
type SalesDataWorkspaceAmountCacheEntry = { expiresAt: number; promise: Promise<SalesDataWorkspaceAmountBase> };
const salesDataWorkspaceAmountCache = new Map<string, SalesDataWorkspaceAmountCacheEntry>();
const SALES_DATA_WORKSPACE_AMOUNT_CACHE_TTL_MS = 5 * 60 * 1000;
const SALES_DATA_WORKSPACE_AMOUNT_CACHE_MAX_ENTRIES = 4;

export function clearSalesDataWorkspaceAmountCache() {
    salesDataWorkspaceAmountCache.clear();
}

async function salesDataWorkspaceAmountRevision(db: StagingDatabase) {
    return readExternalApiDataRevisionToken(db);
}

async function cachedSalesDataWorkspaceAmountBase(db: StagingDatabase, filters: OutboundDashboardFilters) {
    const now = Date.now();
    for (const [key, entry] of salesDataWorkspaceAmountCache) {
        if (entry.expiresAt <= now) salesDataWorkspaceAmountCache.delete(key);
    }
    const revision = await salesDataWorkspaceAmountRevision(db);
    const key = JSON.stringify({
        databaseUrl: db.databaseUrl,
        revision,
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
        warehouseId: filters.warehouseId,
        shopId: filters.shopId,
        includeGifts: filters.includeGifts
    });
    const cached = salesDataWorkspaceAmountCache.get(key);
    if (cached) return cached.promise;
    const promise = loadSalesDataWorkspaceAmountBase(db, filters);
    salesDataWorkspaceAmountCache.set(key, { expiresAt: now + SALES_DATA_WORKSPACE_AMOUNT_CACHE_TTL_MS, promise });
    void promise.catch(() => {
        if (salesDataWorkspaceAmountCache.get(key)?.promise === promise) salesDataWorkspaceAmountCache.delete(key);
    });
    while (salesDataWorkspaceAmountCache.size > SALES_DATA_WORKSPACE_AMOUNT_CACHE_MAX_ENTRIES) {
        const oldestKey = salesDataWorkspaceAmountCache.keys().next().value as string | undefined;
        if (!oldestKey) break;
        salesDataWorkspaceAmountCache.delete(oldestKey);
    }
    return promise;
}

export async function getSalesDataWorkspaceAmounts(db: StagingDatabase, query: Record<string, unknown>) {
    const filters = filtersFromQuery(query);
    const { contributions, amountMissingRows, amountIdentityConflict, productRows } = await cachedSalesDataWorkspaceAmountBase(db, filters);
    const selected = contributions.filter((item) => {
        if (filters.salesUnitId && item.salesUnitId !== filters.salesUnitId) return false;
        if (!filters.productId) return true;
        return item.salesUnitId !== null;
    });
    if (filters.productId) {
        const unitRows = await db.database.prepare(`SELECT DISTINCT unit.id
          FROM sales_units unit LEFT JOIN sales_unit_components component ON component.sales_unit_id = unit.id
          WHERE unit.product_id = ? OR component.product_id = ?`).all(filters.productId, filters.productId) as Array<{ id: string }>;
        const allowed = new Set(unitRows.map((row) => row.id));
        selected.splice(0, selected.length, ...selected.filter((item) => item.salesUnitId && allowed.has(item.salesUnitId)));
    }
    const aggregate = (items: SalesAmountContribution[]) => ({
        salesAmountCents: items.reduce((sum, item) => sum + item.amountCents, 0)
    });
    const productsBySalesUnit = new Map<string, typeof productRows>();
    for (const row of productRows) {
        const group = productsBySalesUnit.get(row.sales_unit_id);
        if (group) group.push(row);
        else productsBySalesUnit.set(row.sales_unit_id, [row]);
    }
    const requestedRegionLevel = ['province', 'city', 'district'].includes(text(query.regionLevel ?? query.region_level))
        ? text(query.regionLevel ?? query.region_level) as 'province' | 'city' | 'district'
        : 'province';
    const requestedRegionParent = text(query.regionParentCode ?? query.region_parent_code);
    const regionIdentity = (item: SalesAmountContribution) => {
        const region = item.region;
        if (requestedRegionLevel === 'city' && requestedRegionParent && region?.provinceCode !== requestedRegionParent) return undefined;
        if (requestedRegionLevel === 'district' && requestedRegionParent && region?.cityCode !== requestedRegionParent) return undefined;
        if (!region) return { id: '__unknown__', name: '待识别地域' };
        if (requestedRegionLevel === 'district') {
            if (region.districtCode && region.districtName) return { id: region.districtCode, name: region.districtName };
            if (isTerminalSalesRegion(region) && region.cityCode && region.cityName) return { id: region.cityCode, name: region.cityName };
            return { id: '__unknown__', name: '待识别区县' };
        }
        if (requestedRegionLevel === 'city') return region.cityCode && region.cityName ? { id: region.cityCode, name: region.cityName } : { id: '__unknown__', name: '待识别城市' };
        return region.provinceCode && region.provinceName ? { id: region.provinceCode, name: region.provinceName } : { id: '__unknown__', name: '待识别省份' };
    };
    const dimension = (key: 'warehouse' | 'shop' | 'salesUnit' | 'shopSalesUnit' | 'salesAttribution' | 'region') => {
        const groups = new Map<string, SalesAmountContribution[]>();
        for (const item of selected) {
            const region = key === 'region' ? regionIdentity(item) : undefined;
            if (key === 'region' && !region) continue;
            const id = key === 'warehouse' ? item.warehouseId
                : key === 'shop' ? item.shopId
                    : key === 'salesAttribution' ? item.attributedUserId
                    : key === 'shopSalesUnit' && item.salesUnitId ? `${item.shopId}\u001e${item.salesUnitId}`
                        : key === 'region' ? region!.id : item.salesUnitId;
            if (!id) continue;
            const period = filters.granularity && filters.granularity !== 'total'
                ? outboundDashboardPeriod(item.outboundDate, filters.granularity)
                : undefined;
            const clipped = period ? clippedOutboundDashboardPeriod(period, filters) : undefined;
            const groupKey = `${clipped?.periodStart ?? 'total'}\u001f${id}`;
            const group = groups.get(groupKey);
            if (group) group.push(item);
            else groups.set(groupKey, [item]);
        }
        return Array.from(groups, ([groupKey, items]) => ({
            periodStart: groupKey.split('\u001f')[0] === 'total' ? undefined : groupKey.split('\u001f')[0],
            periodEnd: filters.granularity && filters.granularity !== 'total'
                ? clippedOutboundDashboardPeriod(outboundDashboardPeriod(items[0]!.outboundDate, filters.granularity)!, filters).periodEnd
                : undefined,
            id: groupKey.split('\u001f')[1]!,
            name: key === 'warehouse' ? items[0]!.warehouseName
                : key === 'shop' ? items[0]!.shopName
                    : key === 'salesAttribution' ? items[0]!.attributedUserName
                        : key === 'region' ? regionIdentity(items[0]!)!.name : items[0]!.salesUnitName,
            ...(key === 'salesAttribution' ? { roleLabel: items[0]!.attributedUserRole } : {}),
            ...aggregate(items)
        })).sort((left, right) => right.salesAmountCents - left.salesAmountCents || left.name.localeCompare(right.name, 'zh-Hans-CN'));
    };
    const productDimension = () => {
        const groups = new Map<string, Array<{ item: SalesAmountContribution; product: typeof productRows[number] }>>();
        for (const item of selected) {
            if (!item.salesUnitId) continue;
            for (const product of productsBySalesUnit.get(item.salesUnitId) ?? []) {
                if (filters.productId && product.product_id !== filters.productId) continue;
                const period = filters.granularity && filters.granularity !== 'total'
                    ? outboundDashboardPeriod(item.outboundDate, filters.granularity)
                    : undefined;
                const clipped = period ? clippedOutboundDashboardPeriod(period, filters) : undefined;
                const groupKey = `${clipped?.periodStart ?? 'total'}\u001f${product.product_id}`;
                const group = groups.get(groupKey);
                const entry = { item, product };
                if (group) group.push(entry);
                else groups.set(groupKey, [entry]);
            }
        }
        return Array.from(groups, ([groupKey, entries]) => {
            const first = entries[0]!;
            const period = filters.granularity && filters.granularity !== 'total'
                ? clippedOutboundDashboardPeriod(outboundDashboardPeriod(first.item.outboundDate, filters.granularity)!, filters)
                : undefined;
            return {
                periodStart: groupKey.split('\u001f')[0] === 'total' ? undefined : groupKey.split('\u001f')[0],
                periodEnd: period?.periodEnd,
                id: first.product.product_id,
                code: first.product.product_code,
                name: first.product.product_name,
                salesAmountCents: entries.reduce((sum, entry) => sum + entry.item.amountCents, 0),
                associatedSalesUnitCount: new Set(entries.map((entry) => entry.item.salesUnitId)).size,
                salesAmountMode: 'associated' as const
            };
        }).sort((left, right) => right.salesAmountCents - left.salesAmountCents || left.name.localeCompare(right.name, 'zh-Hans-CN'));
    };
    const trendGroups = new Map<string, SalesAmountContribution[]>();
    if (filters.granularity && filters.granularity !== 'total') {
        for (const item of selected) {
            const period = outboundDashboardPeriod(item.outboundDate, filters.granularity);
            if (!period) continue;
            const clipped = clippedOutboundDashboardPeriod(period, filters);
            const group = trendGroups.get(clipped.periodStart);
            if (group) group.push(item);
            else trendGroups.set(clipped.periodStart, [item]);
        }
    }
    const trend = Array.from(trendGroups, ([periodStart, items]) => {
        const period = clippedOutboundDashboardPeriod(outboundDashboardPeriod(items[0]!.outboundDate, filters.granularity as Exclude<OutboundDashboardGranularity, 'total'>)!, filters);
        return { periodStart, periodEnd: period.periodEnd, ...aggregate(items) };
    }).sort((left, right) => left.periodStart.localeCompare(right.periodStart));
    return {
        summary: { ...aggregate(selected), amountMissingRows, amountIdentityConflict },
        trend,
        dimensions: {
            warehouses: dimension('warehouse'),
            shops: dimension('shop'),
            salesUnits: dimension('salesUnit'),
            products: productDimension(),
            shopSalesUnits: dimension('shopSalesUnit'),
            salesAttributions: dimension('salesAttribution'),
            regions: dimension('region')
        }
    };
}
export async function listOutboundDashboardRegions(db: StagingDatabase, query: Record<string, unknown>, canViewAmounts: boolean) {
    const filters = filtersFromQuery(query);
    const level = ['province', 'city', 'district'].includes(text(query.level))
        ? text(query.level) as 'province' | 'city' | 'district'
        : 'province';
    const parentCode = text(query.parentCode ?? query.parent_code);
    const sqlFilter = lineFilters(filters);
    const codeColumn = level === 'province' ? 'province_code' : level === 'city' ? 'city_code' : 'district_code';
    const nameColumn = level === 'province' ? 'province_name' : level === 'city' ? 'city_name' : 'district_name';
    const terminalCitySql = terminalSalesRegionCityCodes.length > 0
        ? `city_code IN (${placeholders(terminalSalesRegionCityCodes)})`
        : 'FALSE';
    const terminalDistrictCode = `(district_code IS NULL AND terminal_city)`;
    const selectedCode = level === 'district' ? `CASE WHEN ${terminalDistrictCode} THEN city_code ELSE ${codeColumn} END` : codeColumn;
    const selectedName = level === 'district' ? `CASE WHEN ${terminalDistrictCode} THEN city_name ELSE ${nameColumn} END` : nameColumn;
    const parentWhere = level === 'city' && parentCode
        ? 'WHERE province_code = ?'
        : level === 'district' && parentCode
            ? 'WHERE city_code = ?'
            : '';
    const rows = await db.database.prepare(`WITH effective AS MATERIALIZED (
        SELECT line.quantity,
          CASE WHEN correction.line_id IS NOT NULL THEN NULLIF(correction.province_code, '') WHEN projected.line_id IS NOT NULL THEN projected.province_code ELSE NULLIF(line.data_json #>> '{region,provinceCode}', '') END AS province_code,
          CASE WHEN correction.line_id IS NOT NULL THEN NULLIF(correction.province_name, '') WHEN projected.line_id IS NOT NULL THEN projected.province_name ELSE NULLIF(line.data_json #>> '{region,provinceName}', '') END AS province_name,
          CASE WHEN correction.line_id IS NOT NULL THEN NULLIF(correction.city_code, '') WHEN projected.line_id IS NOT NULL THEN projected.city_code ELSE NULLIF(line.data_json #>> '{region,cityCode}', '') END AS city_code,
          CASE WHEN correction.line_id IS NOT NULL THEN NULLIF(correction.city_name, '') WHEN projected.line_id IS NOT NULL THEN projected.city_name ELSE NULLIF(line.data_json #>> '{region,cityName}', '') END AS city_name,
          CASE WHEN correction.line_id IS NOT NULL THEN NULLIF(correction.district_code, '') WHEN projected.line_id IS NOT NULL THEN projected.district_code ELSE NULLIF(line.data_json #>> '{region,districtCode}', '') END AS district_code,
          CASE WHEN correction.line_id IS NOT NULL THEN NULLIF(correction.district_name, '') WHEN projected.line_id IS NOT NULL THEN projected.district_name ELSE NULLIF(line.data_json #>> '{region,districtName}', '') END AS district_name
        FROM warehouse_outbound_lines line
        LEFT JOIN warehouse_outbound_line_regions projected ON projected.line_id = line.id
        LEFT JOIN outbound_line_region_corrections correction ON correction.line_id = line.id
        ${sqlFilter.whereSql}
      ), classified AS (
        SELECT effective.*, ${terminalCitySql} AS terminal_city
        FROM effective
      ), selected AS (
        SELECT ${selectedCode} AS code, ${selectedName} AS name, quantity
        FROM classified
        ${parentWhere}
      )
      SELECT
        CASE WHEN code IS NULL OR name IS NULL THEN '__unknown__' ELSE code END AS code,
        CASE WHEN code IS NULL OR name IS NULL THEN ? ELSE name END AS name,
        COALESCE(SUM(quantity), 0) AS quantity,
        COUNT(*) AS row_count
      FROM selected
      GROUP BY 1, 2`).all(
            ...sqlFilter.params,
            ...terminalSalesRegionCityCodes,
            ...(parentWhere ? [parentCode] : []),
            level === 'province' ? '待识别省份' : level === 'city' ? '待识别城市' : '待识别区县'
        ) as Array<{ code: string; name: string; quantity: number | string; row_count: number | string }>;
    const amountRows = canViewAmounts
        ? (await getSalesDataWorkspaceAmounts(db, {
            ...query,
            regionLevel: level,
            regionParentCode: parentCode
        })).dimensions.regions as Array<{ id: string; name: string; salesAmountCents: number }>
        : [];
    const amounts = new Map(amountRows.map((row) => [row.id, row.salesAmountCents]));
    const result = rows.map((group) => ({
        code: group.code,
        name: group.name,
        quantity: Number(group.quantity),
        recordCount: Number(group.row_count),
        // Backward-compatible alias for clients released before the row-level regional definition.
        orderCount: Number(group.row_count),
        rowCount: Number(group.row_count),
        matchRate: group.code === '__unknown__' ? 0 : 1,
        ...(canViewAmounts ? { salesAmountCents: amounts.get(group.code) ?? 0 } : {})
    })).sort((left, right) => right.quantity - left.quantity || left.name.localeCompare(right.name, 'zh-Hans-CN'));
    const unknown = result.find((row) => row.code === '__unknown__');
    const recognized = result.filter((row) => row.code !== '__unknown__');
    return {
        datasetVersion: SALES_REGION_DATASET_VERSION,
        level,
        parentCode: parentCode || undefined,
        groups: [...recognized, ...(unknown ? [unknown] : [])],
        summary: {
            quantity: result.reduce((sum, row) => sum + row.quantity, 0),
            recordCount: result.reduce((sum, row) => sum + row.recordCount, 0),
            // Backward-compatible alias for clients released before the row-level regional definition.
            orderCount: result.reduce((sum, row) => sum + row.orderCount, 0),
            recognizedRows: recognized.reduce((sum, row) => sum + row.rowCount, 0),
            unknownRows: unknown?.rowCount ?? 0,
            ...(canViewAmounts ? { salesAmountCents: result.reduce((sum, row) => sum + (row.salesAmountCents ?? 0), 0) } : {})
        }
    };
}

function unresolvedRegionIdentity(region: SalesRegionMatch | undefined, level: 'province' | 'city' | 'district') {
    if (level === 'province') return Boolean(region?.provinceCode && region.provinceName);
    if (level === 'city') return Boolean(region?.cityCode && region.cityName);
    return Boolean((region?.districtCode && region.districtName) || isTerminalSalesRegion(region));
}

export async function listOutboundRegionCorrections(db: StagingDatabase, query: Record<string, unknown>) {
    const filters = filtersFromQuery(query);
    const level = ['province', 'city', 'district'].includes(text(query.level))
        ? text(query.level) as 'province' | 'city' | 'district'
        : 'province';
    const parentCode = text(query.parentCode ?? query.parent_code);
    const sqlFilter = lineFilters(filters);
    const rows = await db.database.prepare(`SELECT line.id, line.batch_id, batch.source_filename,
         line.warehouse_id, COALESCE(warehouse.name, line.warehouse_id) AS warehouse_name,
         COALESCE(line.shop_id, '') AS shop_id, COALESCE(shop.shop, line.raw_shop_name, line.shop_id, '未关联店铺') AS shop_name,
         line.source_sku_code, line.source_product_name, line.quantity, line.outbound_date, line.order_no, line.express_no,
         line.data_json, correction.data_json AS correction_json
       FROM warehouse_outbound_lines line
       LEFT JOIN warehouse_outbound_import_batches batch ON batch.id = line.batch_id
       LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
       LEFT JOIN platform_shops shop ON shop.id = line.shop_id
       LEFT JOIN outbound_line_region_corrections correction ON correction.line_id = line.id
       ${sqlFilter.whereSql}
       ORDER BY line.outbound_date DESC, line.id DESC`).all(...sqlFilter.params) as Array<{
        id: string; batch_id: string; source_filename: string; warehouse_id: string; warehouse_name: string;
        shop_id: string; shop_name: string; source_sku_code: string; source_product_name: string;
        quantity: number | string; outbound_date: string; order_no: string | null; express_no: string | null;
        data_json: unknown; correction_json?: unknown;
    }>;
    return rows.flatMap((row) => {
        const sourceRegion = regionFromDataJson(row.data_json);
        const region = effectiveRegion(row.data_json, row.correction_json);
        if (level === 'city' && parentCode && region?.provinceCode !== parentCode) return [];
        if (level === 'district' && parentCode && region?.cityCode !== parentCode) return [];
        if (unresolvedRegionIdentity(region, level)) return [];
        return [{
            lineId: row.id,
            batchId: row.batch_id,
            sourceFilename: row.source_filename,
            warehouseId: row.warehouse_id,
            warehouseName: row.warehouse_name,
            shopId: row.shop_id,
            shopName: row.shop_name,
            sourceSkuCode: row.source_sku_code,
            sourceProductName: row.source_product_name,
            quantity: Number(row.quantity),
            outboundDate: row.outbound_date,
            orderNo: text(row.order_no),
            expressNo: text(row.express_no),
            status: sourceRegion?.status ?? 'missing',
            reason: sourceRegion?.reason ?? '未提供可用于地域匹配的字段',
            region: region ?? null
        }];
    });
}

export async function saveOutboundRegionCorrection(db: StagingDatabase, lineIdValue: string, input: Record<string, unknown>, operator: string) {
    const lineIdValueText = text(lineIdValue);
    const provinceCode = text(input.provinceCode ?? input.province_code);
    const cityCode = text(input.cityCode ?? input.city_code);
    const districtCode = text(input.districtCode ?? input.district_code);
    const reason = text(input.reason);
    if (!lineIdValueText) fail(422, 'REGION_CORRECTION_LINE_REQUIRED', '请选择需要修正的出库行。');
    if (!reason) fail(422, 'REGION_CORRECTION_REASON_REQUIRED', '请填写地域修正原因。');
    if (reason.length > 500) fail(422, 'REGION_CORRECTION_REASON_TOO_LONG', '地域修正原因不能超过 500 个字符。');
    const region = correctedSalesRegion({ provinceCode, cityCode, ...(districtCode ? { districtCode } : {}) });
    if (!region) fail(422, 'REGION_CORRECTION_INVALID', '请选择同一行政层级中的有效省、市和区县。');
    return await withTransaction(db, async () => {
        const row = await db.database.prepare(`SELECT line.id, line.outbound_date, line.data_json,
            (SELECT correction.data_json FROM outbound_line_region_corrections correction WHERE correction.line_id = line.id) AS correction_json
          FROM warehouse_outbound_lines line WHERE line.id = ? AND line.status = 'active' FOR UPDATE`).get(lineIdValueText) as { id: string; outbound_date: string; data_json: unknown; correction_json?: unknown } | undefined;
        if (!row) fail(404, 'REGION_CORRECTION_LINE_NOT_FOUND', '需要修正的出库行不存在或已被替换。');
        await lockOpenSettlementMonth(db, row.outbound_date.slice(0, 7));
        const sourceRegion = regionFromDataJson(row.data_json);
        const previousRegion = effectiveRegion(row.data_json, row.correction_json);
        const correctionData = { region, reason, sourceStatus: sourceRegion?.status, sourceReason: sourceRegion?.reason };
        await db.database.prepare(`INSERT INTO outbound_line_region_corrections
          (line_id, dataset_version, province_code, province_name, city_code, city_name, district_code, district_name,
           reason, corrected_by, corrected_at, updated_at, data_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?)
          ON CONFLICT (line_id) DO UPDATE SET dataset_version = excluded.dataset_version,
            province_code = excluded.province_code, province_name = excluded.province_name,
            city_code = excluded.city_code, city_name = excluded.city_name,
            district_code = excluded.district_code, district_name = excluded.district_name,
            reason = excluded.reason, corrected_by = excluded.corrected_by,
            corrected_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP, data_json = excluded.data_json`).run(
            row.id, SALES_REGION_DATASET_VERSION, region.provinceCode, region.provinceName, region.cityCode, region.cityName,
            region.districtCode ?? null, region.districtName ?? null, reason, operator, json(correctionData)
        );
        await audit(db, operator, '修正出库地域', `出库行 ${row.id}`, {
            lineId: row.id,
            settlementMonth: row.outbound_date.slice(0, 7),
            fromStatus: sourceRegion?.status ?? 'missing',
            fromProvinceCode: previousRegion?.provinceCode ?? null,
            fromCityCode: previousRegion?.cityCode ?? null,
            fromDistrictCode: previousRegion?.districtCode ?? null,
            provinceCode: region.provinceCode,
            cityCode: region.cityCode,
            districtCode: region.districtCode ?? null,
            reason
        });
        return { lineId: row.id, region, reason };
    });
}
export async function listOutboundDashboardWarehouse(db: StagingDatabase, query: Record<string, unknown>) {
    const filters = filtersFromQuery(query);
    const sqlFilter = lineFilters(filters);
    const rows = await db.database.prepare(`SELECT
         line.warehouse_id,
         COALESCE(warehouse.name, line.warehouse_id) AS warehouse_name,
         SUM(line.quantity) AS quantity
       FROM warehouse_outbound_lines line
       LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
       ${sqlFilter.whereSql}
       GROUP BY line.warehouse_id, warehouse.name
       ORDER BY quantity DESC, warehouse_name, line.warehouse_id`)
        .all(...sqlFilter.params) as Array<{
        warehouse_id: string;
        warehouse_name: string;
        quantity: number | string;
    }>;
    return rows.map((row) => ({
        warehouseId: row.warehouse_id,
        warehouseName: row.warehouse_name,
        quantity: Number(row.quantity)
    }));
}
export async function listOutboundDashboardFilters(db: StagingDatabase) {
    const warehouses = sortedOptions(await db.database
        .prepare(`SELECT DISTINCT line.warehouse_id AS id, COALESCE(warehouse.name, line.warehouse_id) AS name
         FROM warehouse_outbound_lines line
         LEFT JOIN warehouses warehouse ON warehouse.id = line.warehouse_id
         WHERE line.status = 'active'
         ORDER BY name, id`)
        .all() as NamedOption[]);
    const shops = sortedOptions(await db.database
        .prepare(`SELECT DISTINCT line.shop_id AS id, COALESCE(shop.shop, line.shop_id) AS name,
           COALESCE(shop.platform, '') AS platform
         FROM warehouse_outbound_lines line
         LEFT JOIN platform_shops shop ON shop.id = line.shop_id
         WHERE line.status = 'active' AND line.shop_id IS NOT NULL AND line.shop_id <> ''
         ORDER BY name, id`)
        .all() as NamedOption[]);
    const products = sortedOptions(await db.database
        .prepare(`WITH outbound_products AS (
           SELECT DISTINCT COALESCE(component.product_id, unit.product_id) AS product_id
           FROM warehouse_outbound_lines line
           JOIN sales_units unit ON unit.id = line.sales_unit_id
           LEFT JOIN sales_unit_components component ON component.sales_unit_id = line.sales_unit_id
           WHERE line.status = 'active'
         )
         SELECT outbound_products.product_id AS id, COALESCE(product.product_name, outbound_products.product_id) AS name
         FROM outbound_products
         LEFT JOIN products product ON product.product_id = outbound_products.product_id
         WHERE outbound_products.product_id IS NOT NULL AND outbound_products.product_id <> ''
         ORDER BY name, id`)
        .all() as NamedOption[]);
    const salesUnits = sortedOptions(await db.database
        .prepare(`SELECT DISTINCT line.sales_unit_id AS id,
           COALESCE(unit.data_json ->> 'name', unit.sales_unit_code, line.sales_unit_id) AS name
         FROM warehouse_outbound_lines line
         LEFT JOIN ${salesUnitLookupSql} unit ON unit.id = line.sales_unit_id
         WHERE line.status = 'active' AND line.sales_unit_id IS NOT NULL AND line.sales_unit_id <> ''
         ORDER BY name, id`)
        .all() as NamedOption[]);
    return { warehouses, shops, products, salesUnits };
}
export { identifyWarehouseFromFilename, normalizeLookupValue };
