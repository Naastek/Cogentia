import { createHash, randomUUID } from 'node:crypto';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import { OUTBOUND_AMOUNT_GRANULARITY } from '../../data/salesAmountPolicy.js';
import type { StagingDatabase } from '../../db/connection.js';
import { listOutboundBatchAffectedOrders } from '../outboundBatchAffectedOrders.js';
export type SalesReconciliationState = 'waiting_platform' | 'waiting_outbound' | 'amount_short' | 'amount_over' | 'identity_conflict' | 'amount_attribution_pending' | 'historical_adjustment_pending' | 'price_missing' | 'reference_amount_warning' | 'ready' | 'posted';
export type DealerPricingDateSource = 'platform_payment_date' | 'earliest_outbound_date';
export type MissingDealerPrice = {
    salesUnitId: string;
    salesUnitCode: string;
    pricingDate: string;
};
export interface SalesOrderKey {
    platform: string;
    shopId: string;
    orderNo: string;
}
export interface SalesReconciliationActor {
    id?: string;
    name: string;
    auditAction?: '重新计算经销商销售订单' | '重新计算销售异常';
}
export class SalesReconciliationError extends Error {
    constructor(public readonly code: string, public readonly statusCode: number, public readonly publicMessage: string) {
        super(code);
        this.name = 'SalesReconciliationError';
    }
}
export interface SalesReconciliationOrder extends Record<string, unknown> {
    id: string;
    platform: string;
    shopId: string;
    orderNo: string;
    version: number;
    status: SalesReconciliationState;
    platformAmountCents: number | null;
    warehouseAmountCents: number | null;
    differenceCents: number | null;
    dealerRevenueCents?: number | null;
    pricingDate?: string;
    pricingDateSource?: DealerPricingDateSource;
    missingPrices?: MissingDealerPrice[];
    shopName?: string;
    amountMasked?: boolean;
    packageCount: number;
    warehouseCount: number;
    packages: string[];
    warehouses: string[];
    postedLineCount: number;
    settlementMonth: string;
    updatedAt: string;
    historicalAdjustmentPending?: boolean;
}
type PlatformSource = {
    id: string;
    sourceVersion: number;
    status: string;
    paidDate: string;
    settlementMonth: string;
    amountCents: number;
};
type OutboundSource = {
    id: string;
    batchId: string;
    warehouseId: string;
    warehouseName: string;
    shopId: string | null;
    salesUnitId: string | null;
    sourceSkuCode: string;
    quantity: number;
    outboundDate: string;
    orderNo: string;
    expressNo: string;
    sourceAmountCents: number | null;
    sourceAmountField: string;
    amountGranularity: string;
    warehouseSalesRuleId: string;
};
type StoredReconciliation = SalesReconciliationOrder & {
    sourceFingerprint: string;
    platformOrderSourceId?: string;
    sourceOutboundLineIds: string[];
    shopTypeSnapshot: string;
    readyAt?: string;
    postedAt?: string;
    postedBy?: string;
};
type ResolvedDealerLine = {
    candidate: SalesLineCandidate;
    salesUnitCode: string;
    unitPriceCents: number;
    priceVersionId: string;
    revenueCents: number;
};
type SalesLineCandidate = {
    salesUnitId: string;
    sourceSkuCode: string;
    quantity: number;
    outbound: OutboundSource[];
    packageAmountCents: number | null;
    sourceAmountCents: number | null;
    amountGranularity: 'line' | typeof OUTBOUND_AMOUNT_GRANULARITY;
    componentQuantities?: Array<{
        productId: string;
        quantity: number;
    }>;
};
type AmountAttributionIssue = {
    reason: 'combination_not_matched' | 'combination_ambiguous';
    packageKey: string;
    sourceOutboundLineIds: string[];
    componentQuantities: Array<{
        productId: string;
        quantity: number;
    }>;
    candidateSalesUnitIds: string[];
};
type DuplicateSourceGroup = {
    businessIdentity: {
        warehouseId: string;
        shopId: string;
        normalizedOrderNo: string;
        normalizedExpressNo: string;
        normalizedSkuCode: string;
    };
    sourceOutboundLineIds: string[];
    facts: Array<{
        sourceOutboundLineId: string;
        batchId: string;
        quantity: number;
        sourceAmountCents: number | null;
        amountGranularity: string;
        salesUnitId: string | null;
    }>;
};
type PriorDealerLineSnapshot = {
    salesUnitId: string;
    sourceOutboundLineIds: string[];
    unitPriceCents: number;
    priceVersionId: string;
    pricingDate: string;
    pricingDateSource: DealerPricingDateSource;
};
export type SalesSourceChange = {
    type: 'outbound_batch';
    batchId: string;
} | {
    type: 'platform_orders';
    platform: string;
    shopId: string;
    orderNos: string[];
} | {
    type: 'orders';
    keys: SalesOrderKey[];
};
function text(value: unknown) {
    return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}
function normalizedIdentity(value: unknown) {
    return text(value).normalize('NFKC').trim().toLocaleLowerCase();
}
function safeInteger(value: unknown) {
    const result = typeof value === 'number' ? value : Number(value);
    return Number.isSafeInteger(result) ? result : undefined;
}
function checkedAdd(left: number, right: number) {
    const result = left + right;
    return Number.isSafeInteger(left) && Number.isSafeInteger(right) && Number.isSafeInteger(result) ? result : undefined;
}
function parseObject(value: unknown) {
    const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}
function nowIso() {
    return new Date().toISOString();
}
async function shopSnapshot(db: StagingDatabase, shopId: string) {
    const row = await db.database.prepare("SELECT platform, shop, data_json FROM platform_shops WHERE id = ? AND status <> 'archived' AND status <> '已归档'").get(shopId) as {
        platform: string;
        shop: string;
        data_json: string;
    } | undefined;
    if (!row)
        return undefined;
    const data = parseObject(row.data_json);
    return { platform: row.platform, shopName: text(row.shop) || text(data.shop), shopType: text(data.shopType) || 'unclassified' };
}
async function platformSources(db: StagingDatabase, key: SalesOrderKey) {
    const normalizedOrderNo = normalizedIdentity(key.orderNo);
    const rows = await db.database.prepare(`SELECT id, order_no, normalized_order_no, source_version, status, data_json
     FROM platform_orders
     WHERE platform = ? AND shop_id = ?
       AND (normalized_order_no = ? OR normalized_order_no IS NULL)
     ORDER BY source_version DESC, created_at DESC, id DESC`).all(key.platform, key.shopId, normalizedOrderNo) as Array<{
        id: string;
        order_no: string;
        normalized_order_no: string | null;
        source_version: number;
        status: string;
        data_json: string;
    }>;
    const matching = rows.filter((row) => normalizedIdentity(row.order_no) === normalizedIdentity(key.orderNo));
    const activeRows = matching.filter((row) => row.status === 'active');
    const exactIdentities = new Set(activeRows.map((row) => text(row.order_no)));
    const latest = activeRows[0];
    if (!latest)
        return { source: undefined, identityConflict: false };
    const data = parseObject(latest.data_json);
    const amountCents = safeInteger(data.amountCents);
    const source = amountCents === undefined ? undefined : {
        id: latest.id,
        sourceVersion: latest.source_version,
        status: latest.status,
        paidDate: text(data.paidDate),
        settlementMonth: text(data.settlementMonth),
        amountCents
    } satisfies PlatformSource;
    return {
        source,
        identityConflict: exactIdentities.size > 1 || activeRows.length > 1 || amountCents === undefined || amountCents < 0
    };
}
async function outboundSources(db: StagingDatabase, key: SalesOrderKey) {
    const normalizedOrderNo = normalizedIdentity(key.orderNo);
    const rows = await db.database.prepare(`SELECT line.id, line.batch_id, line.warehouse_id, warehouse.name AS warehouse_name,
            line.shop_id, line.sales_unit_id, line.source_sku_code, line.quantity,
            line.outbound_date, line.order_no, line.normalized_order_no, line.express_no, line.data_json
     FROM warehouse_outbound_lines AS line
     LEFT JOIN warehouses AS warehouse ON warehouse.id = line.warehouse_id
     WHERE line.status = 'active' AND line.order_no IS NOT NULL AND line.shop_id = ?
       AND (line.normalized_order_no = ? OR line.normalized_order_no IS NULL)`).all(key.shopId, normalizedOrderNo) as Array<{
        id: string;
        batch_id: string;
        warehouse_id: string;
        warehouse_name: string | null;
        shop_id: string | null;
        sales_unit_id: string | null;
        source_sku_code: string | null;
        quantity: number;
        outbound_date: string;
        order_no: string;
        normalized_order_no: string | null;
        express_no: string | null;
        data_json: string;
    }>;
    const matchingOrder = rows.filter((row) => normalizedIdentity(row.order_no) === normalizedOrderNo);
    return {
        identityConflict: false,
        rows: matchingOrder.map((row): OutboundSource => {
            const data = parseObject(row.data_json);
            return {
                id: row.id,
                batchId: row.batch_id,
                warehouseId: row.warehouse_id,
                warehouseName: text(row.warehouse_name) || row.warehouse_id,
                shopId: row.shop_id,
                salesUnitId: row.sales_unit_id,
                sourceSkuCode: text(row.source_sku_code),
                quantity: row.quantity,
                outboundDate: row.outbound_date,
                orderNo: row.order_no,
                expressNo: text(row.express_no),
                sourceAmountCents: safeInteger(data.sourceAmountCents) ?? null,
                sourceAmountField: text(data.sourceAmountField),
                amountGranularity: text(data.amountGranularity),
                warehouseSalesRuleId: text(data.warehouseSalesRuleId)
            };
        })
    };
}
function outboundAggregate(rows: OutboundSource[]) {
    let amountCents: number | null = 0;
    let identityConflict = false;
    const packageAmounts = new Map<string, number>();
    const sourceGroups = new Map<string, OutboundSource[]>();
    for (const row of rows) {
        if (!row.shopId || !row.orderNo || !row.expressNo || !row.sourceSkuCode)
            continue;
        const businessIdentity = [
            row.warehouseId,
            row.shopId,
            normalizedIdentity(row.orderNo),
            normalizedIdentity(row.expressNo),
            normalizedIdentity(row.sourceSkuCode)
        ].join('\u001f');
        const group = sourceGroups.get(businessIdentity) ?? [];
        group.push(row);
        sourceGroups.set(businessIdentity, group);
    }
    const duplicateSourceGroups: DuplicateSourceGroup[] = [];
    for (const [businessIdentity, group] of sourceGroups) {
        if (group.length < 2)
            continue;
        const [warehouseId, shopId, normalizedOrderNo, normalizedExpressNo, normalizedSkuCode] = businessIdentity.split('\u001f');
        duplicateSourceGroups.push({
            businessIdentity: { warehouseId: warehouseId!, shopId: shopId!, normalizedOrderNo: normalizedOrderNo!, normalizedExpressNo: normalizedExpressNo!, normalizedSkuCode: normalizedSkuCode! },
            sourceOutboundLineIds: group.map((row) => row.id).sort(),
            facts: group.map((row) => ({
                sourceOutboundLineId: row.id,
                batchId: row.batchId,
                quantity: row.quantity,
                sourceAmountCents: row.sourceAmountCents,
                amountGranularity: row.amountGranularity,
                salesUnitId: row.salesUnitId
            })).sort((left, right) => left.sourceOutboundLineId.localeCompare(right.sourceOutboundLineId))
        });
    }
    duplicateSourceGroups.sort((left, right) => left.sourceOutboundLineIds.join('\u001f').localeCompare(right.sourceOutboundLineIds.join('\u001f')));
    const granularitiesByPackage = new Map<string, Set<string>>();
    for (const row of rows) {
        if (!row.shopId || !row.orderNo || !row.expressNo) continue;
        if (row.amountGranularity !== 'line' && row.amountGranularity !== OUTBOUND_AMOUNT_GRANULARITY) continue;
        const packageKey = [row.warehouseId, row.shopId, normalizedIdentity(row.orderNo), normalizedIdentity(row.expressNo)].join('\u001f');
        const granularities = granularitiesByPackage.get(packageKey) ?? new Set<string>();
        granularities.add(row.amountGranularity);
        granularitiesByPackage.set(packageKey, granularities);
    }
    const mixedGranularityPackages = new Set(
        [...granularitiesByPackage]
            .filter(([, granularities]) => granularities.has('line') && granularities.has(OUTBOUND_AMOUNT_GRANULARITY))
            .map(([packageKey]) => packageKey)
    );
    if (mixedGranularityPackages.size > 0) identityConflict = true;
    for (const row of rows) {
        // Amount de-duplication deliberately uses only the four-part package identity,
        // but posting still requires a complete goods attribution for every source line.
        if (!row.salesUnitId || !row.sourceSkuCode) {
            identityConflict = true;
        }
        if (!row.shopId || !row.expressNo || !row.orderNo ||
            !Number.isFinite(row.quantity) || row.quantity < 0 || row.sourceAmountCents === null || row.sourceAmountCents < 0 ||
            (row.amountGranularity !== 'line' && row.amountGranularity !== OUTBOUND_AMOUNT_GRANULARITY) ||
            !row.sourceAmountField) {
            identityConflict = true;
            continue;
        }
        const packageKey = [row.warehouseId, row.shopId, normalizedIdentity(row.orderNo), normalizedIdentity(row.expressNo)].join('\u001f');
        if (mixedGranularityPackages.has(packageKey)) {
            continue;
        }
        if (row.amountGranularity === 'line') {
            const nextAmount: number | undefined = amountCents === null ? undefined : checkedAdd(amountCents, row.sourceAmountCents);
            if (nextAmount === undefined) {
                amountCents = null;
                identityConflict = true;
            }
            else {
                amountCents = nextAmount;
            }
            continue;
        }
        const previous = packageAmounts.get(packageKey);
        if (previous !== undefined && previous !== row.sourceAmountCents) {
            identityConflict = true;
            continue;
        }
        packageAmounts.set(packageKey, row.sourceAmountCents);
    }
    for (const amount of packageAmounts.values()) {
        const nextAmount: number | undefined = amountCents === null ? undefined : checkedAdd(amountCents, amount);
        if (nextAmount === undefined) {
            amountCents = null;
            identityConflict = true;
            break;
        }
        amountCents = nextAmount;
    }
    return { amountCents, identityConflict, duplicateSourceGroups };
}
async function productQuantitiesForRows(db: StagingDatabase, rows: OutboundSource[]) {
    const salesUnit = db.database.prepare('SELECT product_id FROM sales_units WHERE id = ?');
    const quantities = new Map<string, number>();
    for (const row of rows) {
        if (!row.salesUnitId)
            continue;
        const unit = await salesUnit.get(row.salesUnitId) as {
            product_id: string;
        } | undefined;
        if (!unit?.product_id)
            continue;
        quantities.set(unit.product_id, (quantities.get(unit.product_id) ?? 0) + row.quantity);
    }
    return quantities;
}
async function combinationMatches(db: StagingDatabase, quantities: Map<string, number>) {
    const rows = await db.database.prepare(`SELECT component.sales_unit_id, component.product_id, component.quantity
     FROM sales_unit_components AS component
     JOIN sales_units AS unit ON unit.id = component.sales_unit_id
     WHERE unit.status IN ('active', '\u542f\u7528')
     ORDER BY component.sales_unit_id, component.product_id`).all() as Array<{
        sales_unit_id: string;
        product_id: string;
        quantity: number;
    }>;
    const definitions = new Map<string, Map<string, number>>();
    for (const row of rows) {
        const definition = definitions.get(row.sales_unit_id) ?? new Map<string, number>();
        definition.set(row.product_id, row.quantity);
        definitions.set(row.sales_unit_id, definition);
    }
    const matches: Array<{
        salesUnitId: string;
        quantity: number;
    }> = [];
    for (const [salesUnitId, definition] of definitions) {
        if (definition.size !== quantities.size || [...definition.keys()].some((productId) => !quantities.has(productId)))
            continue;
        let multiplier: number | undefined;
        let matchesExactly = true;
        for (const [productId, componentQuantity] of definition) {
            const actualQuantity = quantities.get(productId)!;
            const candidate = actualQuantity / componentQuantity;
            if (!Number.isSafeInteger(candidate) || candidate <= 0 || (multiplier !== undefined && multiplier !== candidate)) {
                matchesExactly = false;
                break;
            }
            multiplier = candidate;
        }
        if (matchesExactly && multiplier !== undefined)
            matches.push({ salesUnitId, quantity: multiplier });
    }
    return matches.sort((left, right) => left.salesUnitId.localeCompare(right.salesUnitId));
}
async function buildSalesLineCandidates(db: StagingDatabase, outbound: OutboundSource[]) {
    const candidates: SalesLineCandidate[] = [];
    const issues: AmountAttributionIssue[] = [];
    const packageGroups = new Map<string, OutboundSource[]>();
    for (const row of outbound) {
        if (row.amountGranularity === 'line') {
            if (row.salesUnitId)
                candidates.push({
                    salesUnitId: row.salesUnitId,
                    sourceSkuCode: row.sourceSkuCode,
                    quantity: row.quantity,
                    outbound: [row],
                    sourceAmountCents: row.sourceAmountCents,
                    packageAmountCents: null,
                    amountGranularity: 'line'
                });
            continue;
        }
        const packageKey = [row.warehouseId, row.shopId, normalizedIdentity(row.orderNo), normalizedIdentity(row.expressNo)].join('\u001f');
        const group = packageGroups.get(packageKey) ?? [];
        group.push(row);
        packageGroups.set(packageKey, group);
    }
    for (const [packageKey, rows] of [...packageGroups].sort(([left], [right]) => left.localeCompare(right))) {
        const salesUnitIds = Array.from(new Set(rows.map((row) => row.salesUnitId).filter((value): value is string => Boolean(value))));
        const sourceOutboundLineIds = rows.map((row) => row.id).sort();
        const packageAmountCents = rows[0]?.sourceAmountCents ?? null;
        if (salesUnitIds.length === 1) {
            candidates.push({
                salesUnitId: salesUnitIds[0]!,
                sourceSkuCode: rows.map((row) => row.sourceSkuCode).sort()[0] ?? '',
                quantity: rows.reduce((total, row) => total + row.quantity, 0),
                outbound: [...rows].sort((left, right) => left.id.localeCompare(right.id)),
                sourceAmountCents: null,
                packageAmountCents,
                amountGranularity: 'package'
            });
            continue;
        }
        const productQuantities = await productQuantitiesForRows(db, rows);
        const componentQuantities = [...productQuantities].sort(([left], [right]) => left.localeCompare(right))
            .map(([productId, quantity]) => ({ productId, quantity }));
        const matches = await combinationMatches(db, productQuantities);
        if (matches.length !== 1) {
            issues.push({
                reason: matches.length === 0 ? 'combination_not_matched' : 'combination_ambiguous',
                packageKey,
                sourceOutboundLineIds,
                componentQuantities,
                candidateSalesUnitIds: matches.map((match) => match.salesUnitId)
            });
            continue;
        }
        candidates.push({
            salesUnitId: matches[0]!.salesUnitId,
            sourceSkuCode: matches[0]!.salesUnitId,
            quantity: matches[0]!.quantity,
            outbound: [...rows].sort((left, right) => left.id.localeCompare(right.id)),
            sourceAmountCents: null,
            packageAmountCents,
            amountGranularity: 'package',
            componentQuantities
        });
    }
    return { candidates, issues };
}
function sourceFingerprint(platform: PlatformSource | undefined, outbound: OutboundSource[], dealerPricing?: Record<string, unknown>) {
    const payload = {
        platform: platform ? { id: platform.id, version: platform.sourceVersion, status: platform.status, amountCents: platform.amountCents } : null,
        outbound: [...outbound].sort((left, right) => left.id.localeCompare(right.id)).map((row) => ({
            id: row.id,
            batchId: row.batchId,
            shopId: row.shopId,
            warehouseId: row.warehouseId,
            salesUnitId: row.salesUnitId,
            quantity: row.quantity,
            orderNo: row.orderNo,
            expressNo: row.expressNo,
            sourceAmountCents: row.sourceAmountCents,
            sourceAmountField: row.sourceAmountField,
            amountGranularity: row.amountGranularity,
            warehouseSalesRuleId: row.warehouseSalesRuleId
        })),
        dealerPricing: dealerPricing ?? null
    };
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
async function latestStored(db: StagingDatabase, key: SalesOrderKey) {
    const rows = await db.database.prepare(`SELECT data_json FROM staged_sales_orders
     WHERE platform = ? AND shop_id = ?
       AND (normalized_order_no = ? OR normalized_order_no IS NULL)
     ORDER BY version_no DESC, created_at DESC, id DESC`).all(key.platform, key.shopId, normalizedIdentity(key.orderNo)) as Array<{
        data_json: string;
    }>;
    const matching = rows.map((row) => parseObject(row.data_json) as StoredReconciliation)
        .find((row) => normalizedIdentity(row.orderNo) === normalizedIdentity(key.orderNo));
    return matching;
}
async function activePostedSnapshot(db: StagingDatabase, key: SalesOrderKey) {
    const rows = await db.database.prepare(`SELECT staged.data_json
     FROM posted_sales_lines AS posted
     JOIN staged_sales_orders AS staged ON staged.id = posted.staged_order_id
     WHERE posted.status = 'active' AND staged.platform = ? AND staged.shop_id = ?
       AND (staged.normalized_order_no = ? OR staged.normalized_order_no IS NULL)
     ORDER BY staged.version_no DESC, staged.created_at DESC, staged.id DESC`).all(key.platform, key.shopId, normalizedIdentity(key.orderNo)) as Array<{
        data_json: string;
    }>;
    return rows.map((row) => parseObject(row.data_json) as StoredReconciliation)
        .find((stored) => normalizedIdentity(stored.orderNo) === normalizedIdentity(key.orderNo) && stored.status === 'posted');
}
function safePackageLabel(value: string) {
    const normalized = text(value);
    const suffix = normalized.slice(-4);
    return `包裹 · ${normalized.length > 4 ? `***${suffix}` : normalized}`;
}
function publicOrder(stored: StoredReconciliation, canViewAmounts = true, historicalAdjustmentPending = false): SalesReconciliationOrder {
    return {
        id: stored.id,
        platform: stored.platform,
        shopId: stored.shopId,
        orderNo: stored.orderNo,
        version: stored.version,
        status: stored.status,
        platformAmountCents: canViewAmounts ? stored.platformAmountCents : null,
        warehouseAmountCents: canViewAmounts ? stored.warehouseAmountCents : null,
        differenceCents: canViewAmounts ? stored.differenceCents : null,
        ...(stored.dealerRevenueCents !== undefined ? { dealerRevenueCents: canViewAmounts ? stored.dealerRevenueCents : null } : {}),
        ...(stored.pricingDate ? { pricingDate: stored.pricingDate } : {}),
        ...(stored.pricingDateSource ? { pricingDateSource: stored.pricingDateSource } : {}),
        ...(stored.missingPrices ? { missingPrices: stored.missingPrices } : {}),
        ...(stored.shopName ? { shopName: stored.shopName } : {}),
        ...(!canViewAmounts ? { amountMasked: true } : {}),
        packageCount: stored.packageCount,
        warehouseCount: stored.warehouseCount,
        packages: stored.packages.map(safePackageLabel),
        warehouses: stored.warehouses,
        postedLineCount: stored.postedLineCount,
        settlementMonth: stored.settlementMonth,
        updatedAt: stored.updatedAt,
        ...(stored.historicalAdjustmentPending || historicalAdjustmentPending ? { historicalAdjustmentPending: true } : {})
    };
}
async function pendingHistoricalAdjustments(db: StagingDatabase) {
    const rows = await db.database.prepare("SELECT order_key, data_json FROM sales_historical_source_adjustments WHERE status = 'pending_review' ORDER BY created_at DESC, id DESC").all() as Array<{
        order_key: string;
        data_json: string;
    }>;
    const pending = new Map<string, StoredReconciliation | undefined>();
    for (const row of rows) {
        if (pending.has(row.order_key))
            continue;
        const data = parseObject(row.data_json);
        const projection = data.projection;
        pending.set(row.order_key, projection && typeof projection === 'object' && !Array.isArray(projection)
            ? projection as StoredReconciliation
            : undefined);
    }
    return pending;
}
export function sanitizeSalesReconciliationOrder(order: SalesReconciliationOrder, canViewAmounts: boolean) {
    if (canViewAmounts)
        return order;
    return {
        ...order,
        platformAmountCents: null,
        warehouseAmountCents: null,
        differenceCents: null,
        ...(order.dealerRevenueCents !== undefined ? { dealerRevenueCents: null } : {}),
        amountMasked: true
    };
}
function dealerPricingDate(platform: PlatformSource | undefined, outbound: OutboundSource[]) {
    if (platform?.paidDate) {
        return { pricingDate: platform.paidDate, pricingDateSource: 'platform_payment_date' as const };
    }
    const pricingDate = outbound.map((row) => row.outboundDate).filter(Boolean).sort()[0];
    return pricingDate ? { pricingDate, pricingDateSource: 'earliest_outbound_date' as const } : undefined;
}
function validBusinessDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day!));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day;
}
function candidateSettlementMonth(platform: PlatformSource | undefined, outbound: OutboundSource[]) {
    if (platform?.paidDate && validBusinessDate(platform.paidDate))
        return platform.paidDate.slice(0, 7);
    const earliestOutboundDate = outbound.map((row) => row.outboundDate).filter(validBusinessDate).sort()[0];
    return earliestOutboundDate?.slice(0, 7) ?? '';
}
async function postedDealerLineSnapshots(db: StagingDatabase, key: SalesOrderKey) {
    const rows = await db.database.prepare(`SELECT posted.data_json, staged.data_json AS staged_data_json
     FROM posted_sales_lines AS posted
     JOIN staged_sales_orders AS staged ON staged.id = posted.staged_order_id
     WHERE posted.status IN ('active', 'superseded') AND staged.platform = ? AND staged.shop_id = ?
       AND (staged.normalized_order_no = ? OR staged.normalized_order_no IS NULL)
     ORDER BY staged.version_no DESC, posted.created_at DESC, posted.id DESC`).all(key.platform, key.shopId, normalizedIdentity(key.orderNo)) as Array<{
        data_json: string;
        staged_data_json: string;
    }>;
    const snapshots: PriorDealerLineSnapshot[] = [];
    for (const row of rows) {
        const staged = parseObject(row.staged_data_json) as StoredReconciliation;
        if (normalizedIdentity(staged.orderNo) !== normalizedIdentity(key.orderNo))
            continue;
        const line = parseObject(row.data_json);
        const salesUnitId = text(line.salesUnitId);
        const unitPriceCents = safeInteger(line.unitPriceCents);
        const priceVersionId = text(line.priceVersionId);
        const pricingDate = text(line.pricingDate);
        const pricingDateSource = text(line.pricingDateSource);
        const sourceIds = Array.isArray(line.sourceOutboundLineIds)
            ? line.sourceOutboundLineIds.map(text).filter(Boolean)
            : [text(line.sourceOutboundLineId)].filter(Boolean);
        if (!salesUnitId || unitPriceCents === undefined || unitPriceCents <= 0 || !priceVersionId || !pricingDate ||
            (pricingDateSource !== 'platform_payment_date' && pricingDateSource !== 'earliest_outbound_date') || sourceIds.length === 0)
            continue;
        snapshots.push({
            salesUnitId,
            sourceOutboundLineIds: sourceIds.sort(),
            unitPriceCents,
            priceVersionId,
            pricingDate,
            pricingDateSource
        });
    }
    return snapshots;
}
function priorDealerPriceForCandidate(candidate: SalesLineCandidate, snapshots: PriorDealerLineSnapshot[], pricingDate: string) {
    const candidateIds = candidate.outbound.map((row) => row.id).sort();
    const candidateIdSet = new Set(candidateIds);
    const selectedBySourceId = new Map<string, PriorDealerLineSnapshot>();
    for (const snapshot of snapshots) {
        if (snapshot.salesUnitId !== candidate.salesUnitId || snapshot.pricingDate !== pricingDate)
            continue;
        for (const id of snapshot.sourceOutboundLineIds) {
            if (candidateIdSet.has(id) && !selectedBySourceId.has(id))
                selectedBySourceId.set(id, snapshot);
        }
    }
    const relevant = Array.from(new Set(selectedBySourceId.values()));
    const covered = Array.from(selectedBySourceId.keys()).sort();
    if (covered.join('\u001f') !== candidateIds.join('\u001f') || relevant.length === 0)
        return undefined;
    const priceIdentity = new Set(relevant.map((snapshot) => [snapshot.unitPriceCents, snapshot.priceVersionId, snapshot.pricingDateSource].join('\u001f')));
    return priceIdentity.size === 1 ? relevant[0] : undefined;
}
function checkedMultiplyCents(unitPriceCents: number, quantity: number) {
    if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents <= 0 || !Number.isSafeInteger(quantity) || quantity < 0)
        return undefined;
    const result = BigInt(unitPriceCents) * BigInt(quantity);
    return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : undefined;
}
async function resolveDealerLines(db: StagingDatabase, shopId: string, candidates: SalesLineCandidate[], pricingDate: string, priorSnapshots: PriorDealerLineSnapshot[] = []) {
    const salesUnitQuery = db.database.prepare('SELECT sales_unit_code, status FROM sales_units WHERE id = ?');
    const priceQuery = db.database.prepare(`SELECT id, version_no, data_json FROM dealer_price_versions
     WHERE shop_id = ? AND sales_unit_id = ? AND status = 'active'
       AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?)
     ORDER BY effective_from DESC, version_no DESC LIMIT 1`);
    const missing = new Map<string, MissingDealerPrice>();
    const resolved: ResolvedDealerLine[] = [];
    let identityConflict = false;
    let dealerRevenueCents = 0;
    for (const candidate of candidates) {
        const row = candidate.outbound[0];
        if (!row || !row.shopId || !candidate.salesUnitId || !row.expressNo || !row.orderNo || !row.outboundDate) {
            identityConflict = true;
            continue;
        }
        const salesUnit = await salesUnitQuery.get(candidate.salesUnitId) as {
            sales_unit_code: string;
            status: string;
        } | undefined;
        if (!salesUnit || (salesUnit.status !== '启用' && salesUnit.status !== 'active')) {
            identityConflict = true;
            continue;
        }
        const prior = priorDealerPriceForCandidate(candidate, priorSnapshots, pricingDate);
        const priceRow = prior ? undefined : await priceQuery.get(shopId, candidate.salesUnitId, pricingDate, pricingDate) as {
            id: string;
            version_no: number;
            data_json: string;
        } | undefined;
        const priceData = priceRow ? parseObject(priceRow.data_json) : undefined;
        const unitPriceCents = prior?.unitPriceCents ?? safeInteger(priceData?.priceCents);
        const priceVersionId = prior?.priceVersionId ?? priceRow?.id;
        if (!priceVersionId || unitPriceCents === undefined || unitPriceCents <= 0) {
            missing.set(candidate.salesUnitId, { salesUnitId: candidate.salesUnitId, salesUnitCode: salesUnit.sales_unit_code, pricingDate });
            continue;
        }
        const revenueCents = checkedMultiplyCents(unitPriceCents, candidate.quantity);
        if (revenueCents === undefined) {
            identityConflict = true;
            continue;
        }
        const nextRevenue = checkedAdd(dealerRevenueCents, revenueCents);
        if (nextRevenue === undefined) {
            identityConflict = true;
            continue;
        }
        dealerRevenueCents = nextRevenue;
        resolved.push({ candidate, salesUnitCode: salesUnit.sales_unit_code, unitPriceCents, priceVersionId, revenueCents });
    }
    return {
        resolved,
        missingPrices: Array.from(missing.values()).sort((left, right) => left.salesUnitCode.localeCompare(right.salesUnitCode)),
        identityConflict,
        dealerRevenueCents
    };
}
function orderKey(key: SalesOrderKey) {
    return [key.platform, key.shopId, normalizedIdentity(key.orderNo)].join('\u001f');
}
async function updateDealerPriceException(db: StagingDatabase, stored: StoredReconciliation, missingPrices: MissingDealerPrice[], actor: SalesReconciliationActor) {
    const identity = orderKey(stored);
    const existing = await db.database.prepare("SELECT id FROM sales_data_exceptions WHERE exception_type = 'dealer_price_missing' AND order_key = ? AND status = 'open' ORDER BY created_at DESC, id DESC LIMIT 1").get(identity) as {
        id: string;
    } | undefined;
    const updatedAt = nowIso();
    if (missingPrices.length === 0) {
        await db.database.prepare("UPDATE sales_data_exceptions SET status = 'resolved', updated_at = ? WHERE exception_type = 'dealer_price_missing' AND order_key = ? AND status = 'open'").run(updatedAt, identity);
        return;
    }
    const id = existing?.id ?? `SDE-${randomUUID()}`;
    const data = {
        id,
        exceptionType: 'dealer_price_missing',
        orderKey: identity,
        platform: stored.platform,
        shopId: stored.shopId,
        shopName: stored.shopName,
        orderNo: stored.orderNo,
        pricingDate: stored.pricingDate,
        missingPrices,
        status: 'open',
        updatedAt,
        actorId: actor.id
    };
    if (existing) {
        await db.database.prepare("UPDATE sales_data_exceptions SET data_json = ?, updated_at = ? WHERE id = ? AND status = 'open'")
            .run(JSON.stringify(data), updatedAt, id);
    }
    else {
        await db.database.prepare(`INSERT INTO sales_data_exceptions (id, exception_type, order_key, severity, status, data_json, created_at, updated_at)
       VALUES (?, 'dealer_price_missing', ?, 'blocking', 'open', ?, ?, ?)`).run(id, identity, JSON.stringify(data), updatedAt, updatedAt);
    }
}
async function updateReaggregationException(db: StagingDatabase, stored: StoredReconciliation, exceptionType: 'amount_attribution_pending' | 'duplicate_sales_fact', details: Record<string, unknown> | undefined, actor: SalesReconciliationActor) {
    const identity = orderKey(stored);
    const existing = await db.database.prepare('SELECT id FROM sales_data_exceptions WHERE exception_type = ? AND order_key = ? AND status = \'open\' ORDER BY created_at DESC, id DESC LIMIT 1').get(exceptionType, identity) as {
        id: string;
    } | undefined;
    const updatedAt = nowIso();
    if (!details) {
        await db.database.prepare("UPDATE sales_data_exceptions SET status = 'resolved', updated_at = ? WHERE exception_type = ? AND order_key = ? AND status = 'open'").run(updatedAt, exceptionType, identity);
        return;
    }
    const id = existing?.id ?? `SDE-${randomUUID()}`;
    const data = {
        id,
        exceptionType,
        orderKey: identity,
        platform: stored.platform,
        shopId: stored.shopId,
        shopName: stored.shopName,
        orderNo: stored.orderNo,
        ...details,
        status: 'open',
        updatedAt,
        actorId: actor.id
    };
    if (existing) {
        await db.database.prepare("UPDATE sales_data_exceptions SET data_json = ?, updated_at = ? WHERE id = ? AND status = 'open'")
            .run(JSON.stringify(data), updatedAt, id);
    }
    else {
        await db.database.prepare(`INSERT INTO sales_data_exceptions (id, exception_type, order_key, severity, status, data_json, created_at, updated_at)
       VALUES (?, ?, ?, 'blocking', 'open', ?, ?, ?)`).run(id, exceptionType, identity, JSON.stringify(data), updatedAt, updatedAt);
    }
}
async function createHistoricalSourceAdjustment(db: StagingDatabase, input: {
    key: SalesOrderKey;
    settlementMonth: string;
    sourceFingerprintValue: string;
    sourceOutboundLineIds: string[];
    actor: SalesReconciliationActor;
    original?: StoredReconciliation;
    projection: StoredReconciliation;
}) {
    const identity = orderKey(input.key);
    const existing = await db.database.prepare('SELECT id, data_json FROM sales_historical_source_adjustments WHERE order_key = ? AND source_fingerprint = ?').get(identity, input.sourceFingerprintValue) as {
        id: string;
        data_json: string;
    } | undefined;
    if (existing)
        return { id: existing.id, data: parseObject(existing.data_json) };
    const id = `HSA-${randomUUID()}`;
    const createdAt = nowIso();
    const projection: StoredReconciliation = {
        ...input.projection,
        id,
        version: input.original?.version ?? 0,
        status: 'historical_adjustment_pending',
        postedLineCount: 0,
        settlementMonth: input.settlementMonth,
        historicalAdjustmentPending: true
    };
    const data = {
        id,
        type: 'historical_source_change',
        platform: input.key.platform,
        shopId: input.key.shopId,
        orderNo: input.key.orderNo,
        settlementMonth: input.settlementMonth,
        ...(input.original ? { originalStagedOrderId: input.original.id, originalSourceFingerprint: input.original.sourceFingerprint } : {}),
        sourceFingerprint: input.sourceFingerprintValue,
        sourceOutboundLineIds: [...input.sourceOutboundLineIds].sort(),
        projection,
        allowedAction: 'review_historical_source_change',
        status: 'pending_review',
        createdAt,
        createdBy: input.actor.name,
        createdById: input.actor.id
    };
    await db.database.prepare(`INSERT INTO sales_historical_source_adjustments
     (id, order_key, settlement_month, source_fingerprint, status, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending_review', ?, ?, ?)`).run(id, identity, input.settlementMonth, input.sourceFingerprintValue, JSON.stringify(data), createdAt, createdAt);
    await insertAuditLog(db, input.actor.name, '\u521b\u5efa\u5386\u53f2\u9500\u552e\u6765\u6e90\u8c03\u6574\u8bf7\u6c42', `\u9500\u552e\u8ba2\u5355 ${input.key.orderNo}`, {
        adjustmentId: id,
        stagedOrderId: input.original?.id,
        platform: input.key.platform,
        shopId: input.key.shopId,
        orderNo: input.key.orderNo,
        settlementMonth: input.settlementMonth,
        sourceOutboundLineCount: input.sourceOutboundLineIds.length,
        actorId: input.actor.id
    });
    return { id, data };
}
async function nextVersion(db: StagingDatabase, key: SalesOrderKey) {
    const rows = await db.database.prepare(`SELECT order_no, normalized_order_no, version_no FROM staged_sales_orders
     WHERE platform = ? AND shop_id = ? AND (normalized_order_no = ? OR normalized_order_no IS NULL)`).all(key.platform, key.shopId, normalizedIdentity(key.orderNo)) as Array<{
        order_no: string;
        normalized_order_no: string | null;
        version_no: number;
    }>;
    const version = rows
        .filter((row) => normalizedIdentity(row.order_no) === normalizedIdentity(key.orderNo))
        .reduce((maximum, row) => Math.max(maximum, Number(row.version_no)), 0);
    return version + 1;
}
async function markPriorStageColumnsHistorical(db: StagingDatabase, key: SalesOrderKey) {
    const rows = await db.database.prepare(`SELECT id, order_no, version_no, status FROM staged_sales_orders
     WHERE platform = ? AND shop_id = ? AND (normalized_order_no = ? OR normalized_order_no IS NULL)`).all(key.platform, key.shopId, normalizedIdentity(key.orderNo)) as Array<{
        id: string;
        order_no: string;
        version_no: number;
        status: string;
    }>;
    const update = db.database.prepare('UPDATE staged_sales_orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    for (const row of rows) {
        if (normalizedIdentity(row.order_no) !== normalizedIdentity(key.orderNo) || row.status.startsWith('historical:'))
            continue;
        await update.run(`historical:${row.version_no}:${row.status}`, row.id);
    }
}
async function supersedeActivePostedLines(db: StagingDatabase, key: SalesOrderKey, supersededByStagedOrderId: string) {
    const normalizedOrderNo = normalizedIdentity(key.orderNo);
    const supersededAt = nowIso();
    const priorLines = await db.database.prepare(`SELECT posted.id, posted.data_json, staged.data_json AS staged_data_json FROM posted_sales_lines AS posted
     JOIN staged_sales_orders AS staged ON staged.id = posted.staged_order_id
     WHERE posted.status = 'active' AND staged.platform = ? AND staged.shop_id = ?
       AND (staged.normalized_order_no = ? OR staged.normalized_order_no IS NULL)`).all(key.platform, key.shopId, normalizedOrderNo) as Array<{
        id: string;
        data_json: string;
        staged_data_json: string;
    }>;
    const supersede = db.database.prepare("UPDATE posted_sales_lines SET status = 'superseded', data_json = ?, updated_at = ? WHERE id = ? AND status = 'active'");
    for (const prior of priorLines) {
        const priorStage = parseObject(prior.staged_data_json) as StoredReconciliation;
        if (normalizedIdentity(priorStage.orderNo) !== normalizedOrderNo)
            continue;
        const priorData = parseObject(prior.data_json);
        await supersede.run(JSON.stringify({
            ...priorData,
            status: 'superseded',
            supersededByStagedOrderId,
            supersededAt
        }), supersededAt, prior.id);
    }
    return priorLines.length;
}
async function insertReconciliationAudit(db: StagingDatabase, actor: SalesReconciliationActor, stored: StoredReconciliation, input: {
    readyStageId?: string;
    warningStageId?: string;
    sourceOutboundLines?: number;
    packages?: number;
    warehouses?: number;
} = {}) {
    const action = actor.auditAction ?? (stored.status === 'posted'
        ? (stored.shopTypeSnapshot === 'dealer' ? '确认经销商销售入账' : '确认自营销售入账')
        : '自动对账销售订单');
    const data = actor.auditAction ? {
        stagedOrderId: stored.id,
        platform: stored.platform,
        shopId: stored.shopId,
        orderNo: stored.orderNo,
        status: stored.status,
        actorId: actor.id
    } : {
        stagedOrderId: stored.id,
        readyStageId: input.readyStageId,
        warningStageId: input.warningStageId,
        platform: stored.platform,
        shopId: stored.shopId,
        orderNo: stored.orderNo,
        status: stored.status,
        sourceOutboundLines: input.sourceOutboundLines,
        packages: input.packages,
        warehouses: input.warehouses,
        actorId: actor.id
    };
    await insertAuditLog(db, actor.name, action, `销售订单 ${stored.orderNo}`, data);
}
async function lockSettlementMonthState(db: StagingDatabase, settlementMonth: string) {
    // Month advisory lock covers absent status rows; FOR UPDATE keeps the lock decision stable through reconciliation writes.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`settlement-month:${settlementMonth}`]);
    const batch = await db.database.prepare('SELECT locked FROM month_close_batches WHERE settlement_month = ? FOR UPDATE').get<{ locked: number }>(settlementMonth);
    const snapshot = await db.database.prepare("SELECT locked FROM month_close_snapshots WHERE settlement_month = ? AND snapshot_type = 'month_close' FOR UPDATE").get<{ locked: number }>(settlementMonth);
    return Boolean(batch?.locked || snapshot?.locked);
}
export async function reconcileSalesOrder(db: StagingDatabase, key: SalesOrderKey, actor: SalesReconciliationActor, options: {
    reaggregatePostedSources?: boolean;
    /** Only a ledger created by the current transaction may override month-close protection. */
    shopMappingCorrectionId?: string;
} = {}): Promise<SalesReconciliationOrder> {
    return db.transaction(async () => {
        const normalizedKey = { platform: text(key.platform), shopId: text(key.shopId), orderNo: text(key.orderNo) };
        const normalizedOrderNo = normalizedIdentity(normalizedKey.orderNo);
        if (options.shopMappingCorrectionId) {
            if (!db.database.isTransaction)
                throw new SalesReconciliationError('SHOP_MAPPING_CORRECTION_TRANSACTION_REQUIRED', 409, '店铺历史归属纠正必须在同一事务中完成。');
            const ledger = await db.database.prepare('SELECT data_json FROM warehouse_shop_corrections WHERE id = ?').get(options.shopMappingCorrectionId) as { data_json: unknown } | undefined;
            const data = parseObject(ledger?.data_json);
            const currentTransaction = await db.query<{ id: string }>('SELECT txid_current()::text AS id');
            const ledgerKeys = Array.isArray(data.orders) ? data.orders.map(parseObject) : [];
            if (!ledger || text(data.transactionId) !== currentTransaction.rows[0]?.id ||
                !ledgerKeys.some((order) => text(order.platform) === normalizedKey.platform && text(order.shopId) === normalizedKey.shopId
                    && normalizedIdentity(order.orderNo) === normalizedOrderNo)) {
                throw new SalesReconciliationError('SHOP_MAPPING_CORRECTION_LEDGER_INVALID', 409, '店铺历史归属纠正记录与当前事务或订单不一致，请重新保存。');
            }
        }
        // Order-scoped advisory lock serializes fingerprint, version allocation, supersession, and reaggregation.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-reconciliation:${normalizedKey.platform}:${normalizedKey.shopId}:${normalizedOrderNo}`]);
        const shop = await shopSnapshot(db, normalizedKey.shopId);
        const latestBeforeReconciliation = await latestStored(db, normalizedKey);
        if (actor.auditAction === '重新计算经销商销售订单') {
            if (!latestBeforeReconciliation) {
                throw new SalesReconciliationError('DEALER_RECALCULATION_ORDER_NOT_FOUND', 404, '未找到可重新计算的经销商销售订单。');
            }
            if (shop?.shopType !== 'dealer') {
                throw new SalesReconciliationError('DEALER_RECALCULATION_SHOP_REQUIRED', 409, '仅经销商订单可以执行价格重新计算。');
            }
            if (latestBeforeReconciliation.status !== 'price_missing') {
                throw new SalesReconciliationError('DEALER_RECALCULATION_STATE_INVALID', 409, '仅当前状态为经销商价格缺失的订单可以重新计算。');
            }
        }
        else if (actor.auditAction === '重新计算销售异常' && !latestBeforeReconciliation) {
            throw new SalesReconciliationError('SALES_EXCEPTION_ORDER_NOT_FOUND', 404, '未找到可重新计算的销售订单。');
        }
        const existingActivePosting = await activePostedSnapshot(db, normalizedKey);
        const currentShopType = shop?.shopType ?? 'missing';
        const postedShopTypeChanged = existingActivePosting?.shopTypeSnapshot !== undefined && existingActivePosting.shopTypeSnapshot !== currentShopType;
        const protectsImmutablePostingBeforeSourceReaggregation = existingActivePosting && !options.reaggregatePostedSources && (postedShopTypeChanged || existingActivePosting.shopTypeSnapshot === 'dealer');
        if (existingActivePosting && protectsImmutablePostingBeforeSourceReaggregation) {
            if (actor.auditAction === '重新计算经销商销售订单') {
                throw new SalesReconciliationError('DEALER_RECALCULATION_STATE_INVALID', 409, '已入账经销商订单不能作为价格缺失订单重新计算。');
            }
            return publicOrder(existingActivePosting);
        }
        const platformLookup = await platformSources(db, normalizedKey);
        const outboundLookup = await outboundSources(db, normalizedKey);
        const aggregate = outboundAggregate(outboundLookup.rows);
        const platform = platformLookup.source;
        const outbound = outboundLookup.rows;
        const materialization = await buildSalesLineCandidates(db, outbound);
        const isDealer = shop?.shopType === 'dealer';
        const pricing = isDealer ? dealerPricingDate(platform, outbound) : undefined;
        const priorDealerLineSnapshots = isDealer && latestBeforeReconciliation
            ? await postedDealerLineSnapshots(db, normalizedKey) : [];
        const dealerLines = isDealer && pricing
            ? await resolveDealerLines(db, normalizedKey.shopId, materialization.candidates, pricing.pricingDate, priorDealerLineSnapshots) : undefined;
        const fingerprint = sourceFingerprint(platform, outbound, {
            materialization: {
                candidates: materialization.candidates.map((candidate) => ({
                    salesUnitId: candidate.salesUnitId,
                    quantity: candidate.quantity,
                    sourceOutboundLineIds: candidate.outbound.map((row) => row.id).sort(),
                    componentQuantities: candidate.componentQuantities ?? []
                })),
                issues: materialization.issues
            },
            ...(isDealer ? {
                pricingDate: pricing?.pricingDate ?? null,
                pricingDateSource: pricing?.pricingDateSource ?? null,
                resolvedPrices: dealerLines?.resolved.map((line) => ({
                    sourceOutboundLineIds: line.candidate.outbound.map((row) => row.id).sort(),
                    priceVersionId: line.priceVersionId,
                    unitPriceCents: line.unitPriceCents
                })) ?? [],
                missingPrices: dealerLines?.missingPrices ?? []
            } : {})
        });
        const existingLatest = latestBeforeReconciliation;
        if (existingLatest?.sourceFingerprint === fingerprint) {
            if (actor.auditAction)
                await insertReconciliationAudit(db, actor, existingLatest);
            return publicOrder(existingLatest);
        }
        const packages = Array.from(new Set(outbound.map((row) => row.expressNo).filter(Boolean))).sort();
        const warehouseIdentities = new Map(outbound.map((row) => [row.warehouseId, row.warehouseName]));
        const warehouses = Array.from(warehouseIdentities.values()).sort();
        const warehouseAmountCents = outbound.length > 0 ? aggregate.amountCents : null;
        const platformAmountCents = platform?.amountCents ?? null;
        const differenceCents = platformAmountCents === null || warehouseAmountCents === null ? null : warehouseAmountCents - platformAmountCents;
        const hasBaseIdentityConflict = !shop || shop.platform !== normalizedKey.platform || outboundLookup.identityConflict;
        let calculatedStatus: SalesReconciliationState;
        let hasReferenceAmountWarning = false;
        if (isDealer) {
            if (hasBaseIdentityConflict || aggregate.identityConflict || aggregate.duplicateSourceGroups.length > 0)
                calculatedStatus = 'identity_conflict';
            else if (outbound.length === 0)
                calculatedStatus = 'waiting_outbound';
            else if (materialization.issues.length > 0)
                calculatedStatus = 'amount_attribution_pending';
            else if (!dealerLines || dealerLines.identityConflict || !pricing)
                calculatedStatus = 'identity_conflict';
            else if (dealerLines.missingPrices.length > 0)
                calculatedStatus = 'price_missing';
            else {
                calculatedStatus = 'ready';
                hasReferenceAmountWarning =
                    (platformAmountCents !== null && platformAmountCents !== dealerLines.dealerRevenueCents) ||
                        (warehouseAmountCents !== null && warehouseAmountCents !== dealerLines.dealerRevenueCents) ||
                        aggregate.identityConflict || platformLookup.identityConflict;
            }
        }
        else {
            const hasIdentityConflict = hasBaseIdentityConflict || shop?.shopType !== 'self_operated' ||
                platformLookup.identityConflict || aggregate.identityConflict || aggregate.duplicateSourceGroups.length > 0;
            if (hasIdentityConflict)
                calculatedStatus = 'identity_conflict';
            else if (!platform)
                calculatedStatus = 'waiting_platform';
            else if (outbound.length === 0)
                calculatedStatus = 'waiting_outbound';
            else if (materialization.issues.length > 0)
                calculatedStatus = 'amount_attribution_pending';
            else if (differenceCents! < 0)
                calculatedStatus = 'amount_short';
            else if (differenceCents! > 0)
                calculatedStatus = 'amount_over';
            else
                calculatedStatus = 'ready';
        }
        const updatedAt = nowIso();
        const settlementMonth = candidateSettlementMonth(platform, outbound);
        const baseStored = {
            ...normalizedKey,
            platformAmountCents,
            warehouseAmountCents,
            differenceCents,
            ...(isDealer ? { dealerRevenueCents: dealerLines?.dealerRevenueCents ?? null } : {}),
            ...(pricing ? pricing : {}),
            ...(dealerLines?.missingPrices.length ? { missingPrices: dealerLines.missingPrices } : {}),
            ...(shop?.shopName ? { shopName: shop.shopName } : {}),
            packageCount: packages.length,
            warehouseCount: warehouseIdentities.size,
            packages,
            warehouses,
            settlementMonth,
            updatedAt,
            sourceFingerprint: fingerprint,
            ...(platform ? { platformOrderSourceId: platform.id } : {}),
            sourceOutboundLineIds: outbound.map((row) => row.id).sort(),
            shopTypeSnapshot: shop?.shopType ?? 'missing'
        };
        if (settlementMonth && await lockSettlementMonthState(db, settlementMonth) && !options.shopMappingCorrectionId) {
            const projection: StoredReconciliation = {
                id: existingLatest?.id ?? '',
                ...baseStored,
                version: existingLatest?.version ?? 0,
                status: calculatedStatus,
                postedLineCount: 0
            };
            const adjustment = await createHistoricalSourceAdjustment(db, {
                key: normalizedKey,
                settlementMonth,
                sourceFingerprintValue: fingerprint,
                sourceOutboundLineIds: outbound.map((row) => row.id),
                actor,
                original: existingLatest,
                projection
            });
            const storedProjection = adjustment.data.projection;
            return existingLatest
                ? publicOrder({ ...existingLatest, historicalAdjustmentPending: true })
                : publicOrder(storedProjection && typeof storedProjection === 'object' && !Array.isArray(storedProjection)
                    ? storedProjection as StoredReconciliation
                    : { ...projection, id: adjustment.id, status: 'historical_adjustment_pending', historicalAdjustmentPending: true });
        }
        if (existingActivePosting && postedShopTypeChanged) {
            if (options.shopMappingCorrectionId) {
                throw new SalesReconciliationError('SHOP_MAPPING_CORRECTION_SHOP_TYPE_CHANGED', 409,
                    '受影响订单的店铺结算类型在入账后已变化，不能自动纠正历史入账，请先核对结算类型和价格。');
            }
            return publicOrder(existingActivePosting);
        }
        if (existingLatest)
            await markPriorStageColumnsHistorical(db, normalizedKey);
        const firstVersion = await nextVersion(db, normalizedKey);
        const insertStage = db.database.prepare(`INSERT INTO staged_sales_orders
       (id, platform, shop_id, order_no, normalized_order_no, source_fingerprint, version_no, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        const insertStored = async (stored: StoredReconciliation) => insertStage.run(stored.id, stored.platform, stored.shopId, stored.orderNo, normalizedOrderNo, fingerprint, stored.version, stored.status, JSON.stringify(stored));
        let finalStored: StoredReconciliation;
        let readyId: string | undefined;
        let warningId: string | undefined;
        if (calculatedStatus === 'ready') {
            let readyVersion = firstVersion;
            if (hasReferenceAmountWarning) {
                warningId = `SSO-${randomUUID()}`;
                await insertStored({
                    id: warningId,
                    ...baseStored,
                    version: readyVersion,
                    status: 'reference_amount_warning',
                    postedLineCount: 0
                });
                readyVersion += 1;
            }
            readyId = `SSO-${randomUUID()}`;
            const readyStored: StoredReconciliation = {
                id: readyId,
                ...baseStored,
                version: readyVersion,
                status: 'ready',
                postedLineCount: 0,
                readyAt: updatedAt
            };
            await insertStored(readyStored);
            finalStored = {
                id: `SSO-${randomUUID()}`,
                ...baseStored,
                version: readyVersion + 1,
                status: 'posted',
                postedLineCount: materialization.candidates.length,
                readyAt: updatedAt,
                postedAt: updatedAt,
                postedBy: actor.name
            };
            await insertStored(finalStored);
            const insertLine = db.database.prepare(`INSERT INTO posted_sales_lines
         (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json)
         VALUES (?, ?, ?, ?, 1, 'active', ?)`);
            if (existingActivePosting)
                await supersedeActivePostedLines(db, normalizedKey, finalStored.id);
            for (const candidate of materialization.candidates) {
                const row = candidate.outbound[0]!;
                const lineId = `PSL-${randomUUID()}`;
                const sourceOutboundLineIds = candidate.outbound.map((source) => source.id).sort();
                const dealerLine = dealerLines?.resolved.find((resolved) => resolved.candidate.salesUnitId === candidate.salesUnitId &&
                    resolved.candidate.outbound.map((source) => source.id).sort().join('\u001f') === sourceOutboundLineIds.join('\u001f'));
                await insertLine.run(lineId, finalStored.id, candidate.salesUnitId, finalStored.settlementMonth, JSON.stringify({
                    id: lineId,
                    stagedOrderId: finalStored.id,
                    platform: finalStored.platform,
                    shopId: finalStored.shopId,
                    orderNo: finalStored.orderNo,
                    shopTypeSnapshot: isDealer ? 'dealer' : 'self_operated',
                    salesUnitId: candidate.salesUnitId,
                    sourceSkuCode: candidate.sourceSkuCode,
                    quantity: candidate.quantity,
                    ...(sourceOutboundLineIds.length === 1 ? { sourceOutboundLineId: sourceOutboundLineIds[0] } : {}),
                    sourceOutboundLineIds,
                    sourceOutboundBatchIds: Array.from(new Set(candidate.outbound.map((source) => source.batchId))).sort(),
                    ...(candidate.outbound.length === 1 ? { sourceOutboundBatchId: row.batchId } : {}),
                    warehouseId: row.warehouseId,
                    expressNo: row.expressNo,
                    sourceAmountCents: candidate.sourceAmountCents,
                    packageAmountCents: candidate.packageAmountCents,
                    amountGranularity: candidate.amountGranularity,
                    ...(candidate.componentQuantities ? { componentQuantities: candidate.componentQuantities } : {}),
                    sourceAmountField: row.sourceAmountField,
                    warehouseSalesRuleId: row.warehouseSalesRuleId,
                    platformOrderSourceId: platform?.id,
                    ...(dealerLine ? {
                        unitPriceCents: dealerLine.unitPriceCents,
                        priceVersionId: dealerLine.priceVersionId,
                        pricingDate: pricing?.pricingDate,
                        pricingDateSource: pricing?.pricingDateSource,
                        revenueCents: dealerLine.revenueCents
                    } : {}),
                    settlementMonth: finalStored.settlementMonth,
                    status: 'active',
                    createdAt: updatedAt
                }));
            }
        }
        else {
            finalStored = {
                id: `SSO-${randomUUID()}`,
                ...baseStored,
                version: firstVersion,
                status: calculatedStatus,
                postedLineCount: 0
            };
            await insertStored(finalStored);
            if (existingActivePosting)
                await supersedeActivePostedLines(db, normalizedKey, finalStored.id);
        }
        if (isDealer)
            await updateDealerPriceException(db, finalStored, finalStored.status === 'price_missing' ? dealerLines?.missingPrices ?? [] : [], actor);
        const attributionIssue = materialization.issues[0];
        await updateReaggregationException(db, finalStored, 'amount_attribution_pending', attributionIssue ? {
            reason: attributionIssue.reason,
            packageKey: attributionIssue.packageKey,
            sourceOutboundLineIds: attributionIssue.sourceOutboundLineIds,
            componentQuantities: attributionIssue.componentQuantities,
            candidateSalesUnitIds: attributionIssue.candidateSalesUnitIds
        } : undefined, actor);
        await updateReaggregationException(db, finalStored, 'duplicate_sales_fact', aggregate.duplicateSourceGroups.length > 0 ? {
            duplicateSourceGroups: aggregate.duplicateSourceGroups
        } : undefined, actor);
        await insertReconciliationAudit(db, actor, finalStored, {
            readyStageId: readyId,
            warningStageId: warningId,
            sourceOutboundLines: outbound.length,
            packages: packages.length,
            warehouses: warehouses.length
        });
        return publicOrder(finalStored);
    });
}
const MAX_BATCH_RECONCILIATION_CONCURRENCY = 4;
type BatchReconciliationLimiter = {
    active: number;
    limit: number;
    waiters: Array<() => void>;
};
const batchReconciliationLimiters = new WeakMap<StagingDatabase, BatchReconciliationLimiter>();
function batchReconciliationConcurrency(db: StagingDatabase) {
    const poolMax = Number(db.pool.options.max);
    const available = Number.isFinite(poolMax) ? Math.max(1, poolMax - 1) : MAX_BATCH_RECONCILIATION_CONCURRENCY;
    return Math.min(MAX_BATCH_RECONCILIATION_CONCURRENCY, available);
}
function batchReconciliationLimiter(db: StagingDatabase) {
    const existing = batchReconciliationLimiters.get(db);
    if (existing)
        return existing;
    const created: BatchReconciliationLimiter = {
        active: 0,
        limit: batchReconciliationConcurrency(db),
        waiters: []
    };
    batchReconciliationLimiters.set(db, created);
    return created;
}
async function withBatchReconciliationPermit<Output>(db: StagingDatabase, work: () => Promise<Output>) {
    const limiter = batchReconciliationLimiter(db);
    if (limiter.active >= limiter.limit) {
        await new Promise<void>((resolve) => limiter.waiters.push(resolve));
    }
    else {
        limiter.active += 1;
    }
    try {
        return await work();
    }
    finally {
        const next = limiter.waiters.shift();
        if (next)
            next();
        else
            limiter.active -= 1;
    }
}
async function mapWithConcurrency<Input, Output>(items: readonly Input[], concurrency: number, mapper: (item: Input) => Promise<Output>) {
    if (items.length === 0)
        return [];
    const results = new Array<Output>(items.length);
    let cursor = 0;
    let failed = false;
    let failure: unknown;
    async function worker() {
        while (!failed) {
            const index = cursor;
            cursor += 1;
            if (index >= items.length)
                return;
            try {
                results[index] = await mapper(items[index]!);
            }
            catch (error) {
                failed = true;
                failure = error;
            }
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
    if (failed)
        throw failure;
    return results;
}
function reconcileOrderKeys(db: StagingDatabase, keys: readonly SalesOrderKey[], actor: SalesReconciliationActor, options: {
    reaggregatePostedSources?: boolean;
} = {}) {
    return mapWithConcurrency(keys, batchReconciliationConcurrency(db), async (key) => await withBatchReconciliationPermit(
        db,
        async () => await reconcileSalesOrder(db, key, actor, options)
    ));
}
export async function reconcileOutboundBatch(db: StagingDatabase, batchId: string, actor: SalesReconciliationActor) {
    const rows = await db.database.prepare(`SELECT DISTINCT line.shop_id, line.order_no, shop.platform
     FROM warehouse_outbound_lines AS line
     JOIN platform_shops AS shop ON shop.id = line.shop_id
     WHERE line.batch_id = ? AND line.status = 'active' AND line.shop_id IS NOT NULL AND line.order_no IS NOT NULL
     ORDER BY shop.platform, line.shop_id, line.order_no`).all(batchId) as Array<{
        shop_id: string;
        order_no: string;
        platform: string;
    }>;
    return reconcileOrderKeys(db, rows.map((row) => ({ platform: row.platform, shopId: row.shop_id, orderNo: row.order_no })), actor);
}
export async function reaggregateAffectedOrders(db: StagingDatabase, sourceChange: SalesSourceChange, actor: SalesReconciliationActor) {
    let keys: SalesOrderKey[];
    if (sourceChange.type === 'outbound_batch') {
        const projectedKeys = await listOutboundBatchAffectedOrders(db, sourceChange.batchId);
        const batchRow = await db.database.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(sourceChange.batchId) as { data_json: unknown } | undefined;
        const batchData = parseObject(batchRow?.data_json);
        const batchSummary = parseObject(batchData.summary);
        const storedAffectedOrders = Array.isArray(batchSummary.affectedOrders) ? batchSummary.affectedOrders : [];
        const storedKeys = storedAffectedOrders.flatMap((value): SalesOrderKey[] => {
            const row = parseObject(value);
            const platform = text(row.platform);
            const shopId = text(row.shopId);
            const orderNo = text(row.orderNo);
            return platform && shopId && orderNo ? [{ platform, shopId, orderNo }] : [];
        });
        const rows = await db.database.prepare(`SELECT DISTINCT line.shop_id, line.order_no, shop.platform
       FROM warehouse_outbound_lines AS line
       JOIN platform_shops AS shop ON shop.id = line.shop_id
       WHERE (line.batch_id = ? OR line.superseded_by_batch_id = ?)
         AND line.shop_id IS NOT NULL AND line.order_no IS NOT NULL
       ORDER BY shop.platform, line.shop_id, line.order_no`).all(sourceChange.batchId, sourceChange.batchId) as Array<{
            shop_id: string;
            order_no: string;
            platform: string;
        }>;
        keys = projectedKeys.length > 0
            ? projectedKeys
            : storedKeys.length > 0
                ? storedKeys
            : rows.map((row) => ({ platform: row.platform, shopId: row.shop_id, orderNo: row.order_no }));
    }
    else if (sourceChange.type === 'platform_orders') {
        keys = sourceChange.orderNos.map((orderNo) => ({
            platform: sourceChange.platform,
            shopId: sourceChange.shopId,
            orderNo
        }));
    }
    else {
        keys = sourceChange.keys;
    }
    const unique = new Map<string, SalesOrderKey>();
    for (const key of keys) {
        const normalized = { platform: text(key.platform), shopId: text(key.shopId), orderNo: text(key.orderNo) };
        if (!normalized.platform || !normalized.shopId || !normalized.orderNo)
            continue;
        unique.set(orderKey(normalized), normalized);
    }
    return reconcileOrderKeys(db, Array.from(unique.values())
        .sort((left, right) => orderKey(left).localeCompare(orderKey(right))), actor, { reaggregatePostedSources: true });
}
export async function reconcilePlatformOrderBatch(db: StagingDatabase, input: {
    platform: string;
    shopId: string;
    orderNos: string[];
}, actor: SalesReconciliationActor) {
    return reconcileOrderKeys(db, Array.from(new Set(input.orderNos.map(text).filter(Boolean))).sort()
        .map((orderNo) => ({ platform: input.platform, shopId: input.shopId, orderNo })), actor);
}
export async function reconcileDealerPriceMissingOrders(db: StagingDatabase, input: {
    shopId: string;
    salesUnitId?: string;
}, actor: SalesReconciliationActor) {
    const rows = await db.database.prepare(`SELECT data_json FROM staged_sales_orders
     WHERE shop_id = ? ORDER BY version_no DESC, updated_at DESC, id DESC`).all(input.shopId) as Array<{
        data_json: string;
    }>;
    const latest = new Map<string, StoredReconciliation>();
    for (const row of rows) {
        const stored = parseObject(row.data_json) as StoredReconciliation;
        const identity = orderKey(stored);
        if (!latest.has(identity))
            latest.set(identity, stored);
    }
    return reconcileOrderKeys(db, Array.from(latest.values())
        .filter((stored) => stored.status === 'price_missing')
        .filter((stored) => !input.salesUnitId || stored.missingPrices?.some((missing) => missing.salesUnitId === input.salesUnitId))
        .sort((left, right) => left.orderNo.localeCompare(right.orderNo))
        .map((stored) => ({ platform: stored.platform, shopId: stored.shopId, orderNo: stored.orderNo })), actor);
}
export async function listSalesReconciliationOrders(db: StagingDatabase, canViewAmounts: boolean) {
    const rows = await db.database.prepare(`SELECT data_json
     FROM staged_sales_orders
     ORDER BY version_no DESC, updated_at DESC, id DESC`).all() as Array<{
        data_json: string;
    }>;
    const latest = new Map<string, StoredReconciliation>();
    for (const row of rows) {
        const stored = parseObject(row.data_json) as StoredReconciliation;
        const identity = [stored.platform, stored.shopId, normalizedIdentity(stored.orderNo)].join('\u001f');
        if (!latest.has(identity))
            latest.set(identity, stored);
    }
    const pending = await pendingHistoricalAdjustments(db);
    for (const [identity, projection] of pending) {
        if (!latest.has(identity) && projection)
            latest.set(identity, projection);
    }
    return Array.from(latest.values())
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id))
        .map((stored) => publicOrder(stored, canViewAmounts, pending.has(orderKey(stored))));
}
export async function listSalesReconciliationHistory(db: StagingDatabase, canViewAmounts: boolean) {
    const rows = await db.database.prepare(`SELECT data_json
     FROM staged_sales_orders
     ORDER BY version_no DESC, updated_at DESC, id DESC`).all() as Array<{
        data_json: string;
    }>;
    const pending = await pendingHistoricalAdjustments(db);
    return rows.map((row) => {
        const stored = parseObject(row.data_json) as StoredReconciliation;
        return publicOrder(stored, canViewAmounts, pending.has(orderKey(stored)) && stored.status === 'posted');
    });
}
