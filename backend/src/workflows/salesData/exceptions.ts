import type { StagingDatabase } from '../../db/connection.js';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import { reaggregateAffectedOrders, reconcileSalesOrder, type SalesReconciliationActor, type SalesReconciliationState } from './reconciliation.js';
export type SalesExceptionSeverity = 'blocking' | 'warning';
export interface SalesExceptionItem extends Record<string, unknown> {
    id: string;
    type: string;
    title: string;
    severity: SalesExceptionSeverity;
    state: string;
    status: 'open' | 'pending_review';
    platform: string;
    shopId: string;
    shopName?: string;
    orderNo: string;
    skuCodes: string[];
    warehouses: string[];
    settlementMonth: string;
    updatedAt: string;
    recalculable: boolean;
    resolvable?: boolean;
    resolutionActions?: Array<'apply' | 'dismiss'>;
    amountMasked?: boolean;
    platformAmountCents?: number | null;
    warehouseAmountCents?: number | null;
    differenceCents?: number | null;
    sourceDetails?: {
        sourceCount: number;
        sourceIds?: string[];
        sourceIdsMasked: boolean;
    };
    resolutionTarget: {
        label: string;
        href: string;
    };
}
export interface SalesExceptionFilters {
    page?: unknown;
    pageSize?: unknown;
    state?: unknown;
    platform?: unknown;
    shopId?: unknown;
    orderNo?: unknown;
    sku?: unknown;
    warehouse?: unknown;
    month?: unknown;
    severity?: unknown;
}
export class SalesExceptionError extends Error {
    constructor(public readonly code: string, public readonly statusCode: number, public readonly publicMessage: string) {
        super(code);
        this.name = 'SalesExceptionError';
    }
}
type JsonObject = Record<string, unknown>;
function object(value: string): JsonObject {
    try {
        const parsed = JSON.parse(value) as unknown;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as JsonObject : {};
    }
    catch {
        return {};
    }
}
function text(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
}
function strings(value: unknown) {
    return Array.isArray(value) ? value.map(text).filter(Boolean) : [];
}
function pageNumber(value: unknown, fallback: number, maximum: number) {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}
const titles: Record<string, string> = {
    dealer_price_missing: '经销商价格缺失',
    duplicate_sales_fact: '重复销售事实待核对',
    amount_attribution_pending: '组合商品金额归属待处理',
    waiting_platform: '等待平台订单',
    waiting_outbound: '等待仓库出库',
    amount_short: '仓库金额少于平台订单',
    amount_over: '仓库金额高于平台订单',
    identity_conflict: '订单或来源身份冲突',
    price_missing: '经销商价格缺失',
    reference_amount_warning: '参考金额与入账价格不同',
    historical_adjustment_pending: '历史来源调整待处理'
};
function resolution(type: string, data: JsonObject, shopId: string) {
    if (type === 'dealer_price_missing' || type === 'price_missing') {
        return { label: '维护经销商价格', href: `/sales/shops?shopId=${encodeURIComponent(shopId)}&panel=dealer-prices` };
    }
    if (type === 'identity_conflict' || type === 'duplicate_sales_fact') {
        return { label: '维护店铺别名', href: `/sales/shops?shopId=${encodeURIComponent(shopId)}&panel=aliases` };
    }
    if (type === 'amount_attribution_pending') {
        return { label: '维护商品组合', href: '/sales-units?panel=combinations' };
    }
    if (type === 'historical_adjustment_pending') {
        return { label: '查看历史调整', href: `/month-close/${encodeURIComponent(text(data.settlementMonth))}` };
    }
    return { label: '查看来源导入', href: '/sales/data-import' };
}
function skuCodes(data: JsonObject) {
    const missing = Array.isArray(data.missingPrices) ? data.missingPrices : [];
    return Array.from(new Set([
        ...strings(data.skuCodes),
        ...missing.map((entry) => entry && typeof entry === 'object' ? text((entry as JsonObject).salesUnitCode) : '').filter(Boolean),
        text(data.sourceSkuCode)
    ].filter(Boolean))).sort();
}
function sourceIds(data: JsonObject) {
    return Array.from(new Set([
        ...strings(data.sourceOutboundLineIds),
        ...strings(data.sourceLineIds),
        ...strings(data.outboundLineIds)
    ])).sort();
}
function amounts(data: JsonObject, canViewAmounts: boolean) {
    if (!canViewAmounts)
        return { amountMasked: true };
    const numberOrNull = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
    return {
        platformAmountCents: numberOrNull(data.platformAmountCents),
        warehouseAmountCents: numberOrNull(data.warehouseAmountCents),
        differenceCents: numberOrNull(data.differenceCents)
    };
}
function commonItem(input: {
    id: string;
    type: string;
    severity: SalesExceptionSeverity;
    status: 'open' | 'pending_review';
    data: JsonObject;
    canViewAmounts: boolean;
    fallbackUpdatedAt: string;
    recalculable: boolean;
}): SalesExceptionItem {
    const platform = text(input.data.platform);
    const shopId = text(input.data.shopId);
    const ids = sourceIds(input.data);
    return {
        id: input.id,
        type: input.type,
        title: titles[input.type] ?? '销售数据异常',
        severity: input.severity,
        state: input.type === 'dealer_price_missing' ? 'price_missing' : input.type === 'duplicate_sales_fact' ? 'identity_conflict' : input.type,
        status: input.status,
        platform,
        shopId,
        ...(text(input.data.shopName) ? { shopName: text(input.data.shopName) } : {}),
        orderNo: text(input.data.orderNo),
        skuCodes: skuCodes(input.data),
        warehouses: strings(input.data.warehouses),
        settlementMonth: text(input.data.settlementMonth) || text(input.data.pricingDate).slice(0, 7),
        updatedAt: text(input.data.updatedAt) || input.fallbackUpdatedAt,
        recalculable: input.recalculable,
        ...amounts(input.data, input.canViewAmounts),
        sourceDetails: {
            sourceCount: ids.length,
            ...(input.canViewAmounts ? { sourceIds: ids } : {}),
            sourceIdsMasked: !input.canViewAmounts
        },
        resolutionTarget: resolution(input.type, input.data, shopId)
    };
}
async function collect(db: StagingDatabase, canViewAmounts: boolean) {
    const items: SalesExceptionItem[] = [];
    const coveredOrderKeys = new Set<string>();
    const exceptionRows = await db.database.prepare(`SELECT id, exception_type, order_key, severity, status, data_json, updated_at
     FROM sales_data_exceptions WHERE status NOT IN ('resolved', 'archived')`).all() as Array<{
        id: string;
        exception_type: string;
        order_key: string;
        severity: string;
        status: string;
        data_json: string;
        updated_at: string;
    }>;
    for (const row of exceptionRows) {
        const data = object(row.data_json);
        coveredOrderKeys.add(row.order_key);
        items.push(commonItem({
            id: `exception:${row.id}`,
            type: row.exception_type,
            severity: row.severity === 'warning' ? 'warning' : 'blocking',
            status: 'open',
            data,
            canViewAmounts,
            fallbackUpdatedAt: row.updated_at,
            recalculable: Boolean(text(data.platform) && text(data.shopId) && text(data.orderNo))
        }));
    }
    const stages = await db.database.prepare(`SELECT current.id, current.platform, current.shop_id, current.order_no, current.status, current.data_json, current.updated_at
     FROM staged_sales_orders AS current
     WHERE current.status IN ('waiting_platform','waiting_outbound','amount_short','amount_over','identity_conflict','amount_attribution_pending','price_missing','reference_amount_warning')
       AND current.version_no = (SELECT MAX(candidate.version_no) FROM staged_sales_orders AS candidate
         WHERE candidate.platform = current.platform AND candidate.shop_id = current.shop_id
           AND COALESCE(candidate.normalized_order_no, candidate.order_no) = COALESCE(current.normalized_order_no, current.order_no))`).all() as Array<{
        id: string;
        platform: string;
        shop_id: string;
        order_no: string;
        status: SalesReconciliationState;
        data_json: string;
        updated_at: string;
    }>;
    for (const row of stages) {
        const key = [row.platform, row.shop_id, row.order_no.trim().toLocaleLowerCase()].join('\u001f');
        if (coveredOrderKeys.has(key))
            continue;
        const data = { ...object(row.data_json), platform: row.platform, shopId: row.shop_id, orderNo: row.order_no };
        items.push(commonItem({
            id: `reconciliation:${row.id}:${row.status}`,
            type: row.status,
            severity: row.status === 'reference_amount_warning' ? 'warning' : 'blocking',
            status: 'open',
            data,
            canViewAmounts,
            fallbackUpdatedAt: row.updated_at,
            recalculable: true
        }));
    }
    const adjustments = await db.database.prepare(`SELECT id, settlement_month, status, data_json, updated_at FROM sales_historical_source_adjustments
     WHERE status = 'pending_review'`).all() as Array<{
        id: string;
        settlement_month: string;
        status: string;
        data_json: string;
        updated_at: string;
    }>;
    for (const row of adjustments) {
        const data = { ...object(row.data_json), settlementMonth: row.settlement_month };
        items.push({ ...commonItem({
            id: `adjustment:${row.id}`,
            type: 'historical_adjustment_pending',
            severity: 'warning',
            status: 'pending_review',
            data,
            canViewAmounts,
            fallbackUpdatedAt: row.updated_at,
            recalculable: false
        }), resolvable: true, resolutionActions: ['apply', 'dismiss'] });
    }
    return items.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id));
}
function contains(value: string, query: string) {
    return !query || value.toLocaleLowerCase().includes(query.toLocaleLowerCase());
}
function filtered(items: SalesExceptionItem[], filters: SalesExceptionFilters) {
    const severity = text(filters.severity);
    const state = text(filters.state);
    const platform = text(filters.platform);
    const shopId = text(filters.shopId);
    const orderNo = text(filters.orderNo);
    const sku = text(filters.sku);
    const warehouse = text(filters.warehouse);
    const month = text(filters.month);
    return items.filter((item) => (!severity || item.severity === severity) &&
        (!state || item.state === state || item.status === state) &&
        contains(item.platform, platform) && contains(item.shopId, shopId) && contains(item.orderNo, orderNo) &&
        (!sku || item.skuCodes.some((value) => contains(value, sku))) &&
        (!warehouse || item.warehouses.some((value) => contains(value, warehouse))) &&
        (!month || item.settlementMonth === month));
}
export async function listSalesExceptions(db: StagingDatabase, filters: SalesExceptionFilters, canViewAmounts: boolean) {
    const page = pageNumber(filters.page, 1, Number.MAX_SAFE_INTEGER);
    const pageSize = pageNumber(filters.pageSize, 20, 100);
    const matching = filtered(await collect(db, canViewAmounts), filters);
    const offset = (page - 1) * pageSize;
    return {
        rows: matching.slice(offset, offset + pageSize),
        total: matching.length,
        page,
        pageSize,
        summary: {
            total: matching.length,
            blocking: matching.filter((item) => item.severity === 'blocking').length,
            warning: matching.filter((item) => item.severity === 'warning').length
        }
    };
}
type ExceptionFilterOption = { value: string; label: string; platform?: string };
function uniqueFilterOptions(options: ExceptionFilterOption[]) {
    return Array.from(new Map(options.filter((option) => option.value).map((option) => [option.value, option])).values())
        .sort((left, right) => left.label.localeCompare(right.label, 'zh-CN') || left.value.localeCompare(right.value));
}
export async function listSalesExceptionFilterOptions(db: StagingDatabase, canViewAmounts: boolean) {
    const items = await collect(db, canViewAmounts);
    return {
        states: uniqueFilterOptions(items.map((item) => ({ value: item.state, label: item.title }))),
        platforms: uniqueFilterOptions(items.map((item) => ({ value: item.platform, label: item.platform }))),
        shops: uniqueFilterOptions(items.map((item) => ({ value: item.shopId, label: item.shopName || item.shopId, platform: item.platform }))),
        salesUnits: uniqueFilterOptions(items.flatMap((item) => item.skuCodes.map((value) => ({ value, label: value })))),
        warehouses: uniqueFilterOptions(items.flatMap((item) => item.warehouses.map((value) => ({ value, label: value }))))
    };
}
export async function getSalesException(db: StagingDatabase, id: string, canViewAmounts: boolean) {
    const item = (await collect(db, canViewAmounts)).find((candidate) => candidate.id === id);
    if (!item)
        throw new SalesExceptionError('SALES_EXCEPTION_NOT_FOUND', 404, '销售异常不存在或已由服务器解决。');
    return item;
}
export async function recalculateSalesException(db: StagingDatabase, id: string, actor: SalesReconciliationActor, canViewAmounts: boolean) {
    const item = await getSalesException(db, id, canViewAmounts);
    if (!item.recalculable || !item.platform || !item.shopId || !item.orderNo) {
        throw new SalesExceptionError('SALES_EXCEPTION_NOT_RECALCULABLE', 409, '该异常只能通过对应的业务流程处理，不能在异常中心重新计算。');
    }
    const order = await reconcileSalesOrder(db, { platform: item.platform, shopId: item.shopId, orderNo: item.orderNo }, actor, { reaggregatePostedSources: true });
    const remaining = (await collect(db, canViewAmounts)).find((candidate) => candidate.platform === item.platform && candidate.shopId === item.shopId && candidate.orderNo === item.orderNo) ?? null;
    return { authoritative: true, outcome: remaining ? 'open' as const : 'resolved' as const, exception: remaining, order };
}

export async function resolveHistoricalSourceAdjustment(db: StagingDatabase, id: string, action: unknown, actor: SalesReconciliationActor, canViewAmounts: boolean) {
    if (action !== 'apply' && action !== 'dismiss')
        throw new SalesExceptionError('SALES_HISTORICAL_ADJUSTMENT_ACTION_INVALID', 422, '请选择应用或忽略历史来源调整。');
    const adjustmentId = id.startsWith('adjustment:') ? id.slice('adjustment:'.length) : id;
    return db.transaction(async () => {
        const row = await db.database.prepare(`SELECT id, status, data_json FROM sales_historical_source_adjustments WHERE id = ? FOR UPDATE`)
            .get<{ id: string; status: string; data_json: string }>(adjustmentId);
        if (!row)
            throw new SalesExceptionError('SALES_HISTORICAL_ADJUSTMENT_NOT_FOUND', 404, '历史来源调整不存在。');
        if (row.status !== 'pending_review')
            throw new SalesExceptionError('SALES_HISTORICAL_ADJUSTMENT_NOT_PENDING', 409, '该历史来源调整已处理，请刷新后查看。');
        const data = object(row.data_json);
        if (action === 'apply') {
            const key = { platform: text(data.platform), shopId: text(data.shopId), orderNo: text(data.orderNo) };
            if (!key.platform || !key.shopId || !key.orderNo)
                throw new SalesExceptionError('SALES_HISTORICAL_ADJUSTMENT_SOURCE_INVALID', 422, '历史来源调整缺少有效的订单身份，无法应用。');
            await reaggregateAffectedOrders(db, { type: 'orders', keys: [key] }, actor);
        }
        const status = action === 'apply' ? 'applied' as const : 'dismissed' as const;
        const resolution = { action, resolvedAt: new Date().toISOString(), resolvedBy: actor.name, resolvedById: actor.id ?? null };
        await db.database.prepare(`UPDATE sales_historical_source_adjustments SET status = ?, data_json = ?, updated_at = ? WHERE id = ?`)
            .run(status, JSON.stringify({ ...data, resolution }), resolution.resolvedAt, adjustmentId);
        await insertAuditLog(db, actor.name, action === 'apply' ? '应用历史来源调整' : '忽略历史来源调整',
            `历史来源调整 ${adjustmentId}`, { adjustmentId, status, resolution });
        return { id: `adjustment:${adjustmentId}`, status, resolution, ...(!canViewAmounts ? { amountMasked: true } : {}) };
    });
}
