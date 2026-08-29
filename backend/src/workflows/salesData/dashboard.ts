import type { StagingDatabase } from '../../db/connection.js';
export interface NetSalesSummary extends Record<string, unknown> {
    lineCount: number;
    grossSalesCents: number;
    grossQuantity: number;
    confirmedRefundCents: number;
    returnedQuantity: number;
    netSalesCents: number;
    netQuantity: number;
}
export type SalesDashboardDimension = 'platform' | 'shop' | 'shopType' | 'sku' | 'combination' | 'warehouse';
export interface NetSalesDimensionRow extends NetSalesSummary {
    key: string;
    label: string;
    code?: string;
    dimension: SalesDashboardDimension;
    combination: boolean;
    unitPriceCents?: number | null;
    unitPriceMasked?: boolean;
}
export interface NetSalesDashboardFilters {
    platform?: unknown;
    shop?: unknown;
    shopId?: unknown;
    shopType?: unknown;
    sku?: unknown;
    combination?: unknown;
    warehouse?: unknown;
    dateFrom?: unknown;
    dateTo?: unknown;
}
export interface SalesFilterOption {
    value: string;
    label: string;
    platform?: string;
}
export interface NetSalesFilterOptions {
    platforms: SalesFilterOption[];
    shops: SalesFilterOption[];
    salesUnits: SalesFilterOption[];
    combinations: SalesFilterOption[];
    warehouses: SalesFilterOption[];
}
type DashboardLine = {
    id: string;
    stagedOrderId: string;
    platform: string;
    shopId: string;
    shopName: string;
    shopType: string;
    orderNo: string;
    salesUnitId: string;
    salesUnitCode: string;
    salesUnitName: string;
    combination: boolean;
    warehouseId: string;
    warehouseName: string;
    businessDate: string;
    sourceOutboundLineIds: string[];
    grossSalesCents: number;
    grossQuantity: number;
    confirmedRefundCents: number;
    returnedQuantity: number;
    unitPriceCents: number | null;
};
function parseObject(value: unknown) {
    try {
        const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    }
    catch {
        return {};
    }
}
function text(value: unknown) {
    return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}
function safeInteger(value: unknown) {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
    return Number.isSafeInteger(parsed) ? parsed : undefined;
}
function finiteQuantity(value: unknown) {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}
function stringArray(value: unknown) {
    return Array.isArray(value) ? value.map(text).filter(Boolean) : [];
}
function queryText(value: unknown) {
    return text(Array.isArray(value) ? value[0] : value);
}
function emptySummary(): NetSalesSummary {
    return {
        lineCount: 0,
        grossSalesCents: 0,
        grossQuantity: 0,
        confirmedRefundCents: 0,
        returnedQuantity: 0,
        netSalesCents: 0,
        netQuantity: 0
    };
}
function summaryFor(lines: DashboardLine[]): NetSalesSummary {
    const summary = emptySummary();
    summary.lineCount = lines.length;
    for (const line of lines) {
        summary.grossSalesCents += line.grossSalesCents;
        summary.grossQuantity += line.grossQuantity;
        summary.confirmedRefundCents += line.confirmedRefundCents;
        summary.returnedQuantity += line.returnedQuantity;
    }
    summary.netSalesCents = summary.grossSalesCents - summary.confirmedRefundCents;
    summary.netQuantity = summary.grossQuantity - summary.returnedQuantity;
    return summary;
}
async function refundEffects(db: StagingDatabase) {
    const adjustmentStatuses = new Map<string, {
        status: string;
        action: string;
    }>();
    const adjustmentRows = await db.database.prepare('SELECT refund_record_id, settlement_month, status, data_json FROM sales_refund_adjustments').all() as Array<{
        refund_record_id: string;
        settlement_month: string;
        status: string;
        data_json: string;
    }>;
    for (const row of adjustmentRows)
        adjustmentStatuses.set(`${row.refund_record_id}\u001f${row.settlement_month}`, { status: row.status, action: text(parseObject(row.data_json).action) });
    const rows = await db.database.prepare(`SELECT record.id AS refund_record_id, line.posted_sales_line_id, line.data_json
     FROM sales_refund_lines AS line
     JOIN sales_refund_records AS record ON record.id = line.refund_record_id
     WHERE record.status = 'confirmed' AND line.status = 'active'`).all() as Array<{
        refund_record_id: string;
        posted_sales_line_id: string;
        data_json: string;
    }>;
    const effects = new Map<string, {
        refundCents: number;
        returnedQuantity: number;
    }>();
    for (const row of rows) {
        const data = parseObject(row.data_json);
        const adjustment = adjustmentStatuses.get(`${row.refund_record_id}\u001f${text(data.settlementMonth)}`);
        if (adjustment && adjustment.action !== 'reverse' && adjustment.action !== 'correct' && adjustment.status !== 'approved')
            continue;
        const refundCents = safeInteger(data.refundAmountCents) ?? 0;
        const returnedQuantity = finiteQuantity(data.returnQuantity) ?? finiteQuantity(data.returnedQuantity) ?? 0;
        if (refundCents < 0)
            continue;
        const current = effects.get(row.posted_sales_line_id) ?? { refundCents: 0, returnedQuantity: 0 };
        current.refundCents += refundCents;
        current.returnedQuantity += returnedQuantity;
        effects.set(row.posted_sales_line_id, current);
    }
    return effects;
}
async function dashboardLines(db: StagingDatabase) {
    const outboundDates = new Map<string, string>();
    for (const row of await db.database.prepare('SELECT id, outbound_date FROM warehouse_outbound_lines').all() as Array<{
        id: string;
        outbound_date: string;
    }>) {
        outboundDates.set(row.id, row.outbound_date);
    }
    const warehouseNames = new Map<string, string>();
    for (const row of await db.database.prepare('SELECT id, name FROM warehouses').all() as Array<{
        id: string;
        name: string;
    }>) {
        warehouseNames.set(row.id, row.name);
    }
    const unitMetadata = new Map<string, {
        code: string;
        name: string;
        combination: boolean;
    }>();
    const unitRows = await db.database.prepare(`SELECT unit.id, unit.sales_unit_code, unit.data_json, product.product_name,
            EXISTS(SELECT 1 FROM sales_unit_components AS component WHERE component.sales_unit_id = unit.id) AS is_combination
     FROM sales_units AS unit
     LEFT JOIN products AS product ON product.product_id = unit.product_id`).all() as Array<{
        id: string;
        sales_unit_code: string;
        data_json: string;
        product_name: string | null;
        is_combination: boolean;
    }>;
    for (const row of unitRows) {
        const data = parseObject(row.data_json);
        unitMetadata.set(row.id, {
            code: row.sales_unit_code,
            name: text(data.name) || text(row.product_name) || row.sales_unit_code,
            combination: row.is_combination
        });
    }
    const effects = await refundEffects(db);
    const rows = await db.database.prepare(`SELECT posted.id, posted.staged_order_id, posted.sales_unit_id, posted.data_json,
            staged.platform, staged.shop_id, staged.order_no, staged.data_json AS staged_data_json
     FROM posted_sales_lines AS posted
     JOIN staged_sales_orders AS staged ON staged.id = posted.staged_order_id
     WHERE posted.status = 'active' AND staged.status = 'posted'
     ORDER BY posted.created_at, posted.id`).all() as Array<{
        id: string;
        staged_order_id: string;
        sales_unit_id: string;
        data_json: string;
        platform: string;
        shop_id: string;
        order_no: string;
        staged_data_json: string;
    }>;
    const result: DashboardLine[] = [];
    for (const row of rows) {
        const line = parseObject(row.data_json);
        const staged = parseObject(row.staged_data_json);
        const shopType = text(line.shopTypeSnapshot) || text(staged.shopTypeSnapshot);
        const gross = shopType === 'dealer'
            ? safeInteger(line.revenueCents)
            : safeInteger(line.sourceAmountCents) ?? safeInteger(line.packageAmountCents);
        const quantity = finiteQuantity(line.quantity);
        if (gross === undefined || gross < 0 || quantity === undefined)
            continue;
        const sourceIds = stringArray(line.sourceOutboundLineIds);
        if (sourceIds.length === 0 && text(line.sourceOutboundLineId))
            sourceIds.push(text(line.sourceOutboundLineId));
        const dates = sourceIds.map((id) => outboundDates.get(id) ?? '').filter(Boolean).sort();
        const metadata = unitMetadata.get(row.sales_unit_id) ?? { code: row.sales_unit_id, name: row.sales_unit_id, combination: false };
        const warehouseId = text(line.warehouseId);
        const effect = effects.get(row.id) ?? { refundCents: 0, returnedQuantity: 0 };
        const explicitPrice = safeInteger(line.unitPriceCents);
        const calculatedPrice = Number.isSafeInteger(quantity) && quantity > 0 && gross % quantity === 0 ? gross / quantity : null;
        result.push({
            id: row.id,
            stagedOrderId: row.staged_order_id,
            platform: row.platform,
            shopId: row.shop_id,
            shopName: text(staged.shopName) || row.shop_id,
            shopType,
            orderNo: row.order_no,
            salesUnitId: row.sales_unit_id,
            salesUnitCode: metadata.code,
            salesUnitName: metadata.name,
            combination: metadata.combination || Array.isArray(line.componentQuantities),
            warehouseId,
            warehouseName: warehouseNames.get(warehouseId) ?? warehouseId,
            businessDate: dates[0] ?? `${text(line.settlementMonth || staged.settlementMonth)}-01`,
            sourceOutboundLineIds: sourceIds,
            grossSalesCents: gross,
            grossQuantity: quantity,
            confirmedRefundCents: effect.refundCents,
            returnedQuantity: effect.returnedQuantity,
            unitPriceCents: explicitPrice ?? calculatedPrice
        });
    }
    return result;
}
function uniqueOptions(options: SalesFilterOption[]) {
    return Array.from(new Map(options.filter((option) => option.value).map((option) => [option.value, option])).values())
        .sort((left, right) => left.label.localeCompare(right.label, 'zh-CN') || left.value.localeCompare(right.value));
}
export async function listNetSalesFilterOptions(db: StagingDatabase): Promise<NetSalesFilterOptions> {
    const lines = await dashboardLines(db);
    return {
        platforms: uniqueOptions(lines.map((line) => ({ label: line.platform, value: line.platform }))),
        shops: uniqueOptions(lines.map((line) => ({ label: line.shopName || line.shopId, value: line.shopId, platform: line.platform }))),
        salesUnits: uniqueOptions(lines.filter((line) => !line.combination).map((line) => ({ label: `${line.salesUnitName} · ${line.salesUnitCode}`, value: line.salesUnitCode }))),
        combinations: uniqueOptions(lines.filter((line) => line.combination).map((line) => ({ label: `${line.salesUnitName} · ${line.salesUnitCode}`, value: line.salesUnitCode }))),
        warehouses: uniqueOptions(lines.map((line) => ({ label: line.warehouseName || line.warehouseId, value: line.warehouseId })))
    };
}
function matchesFilter(line: DashboardLine, filters: NetSalesDashboardFilters) {
    const platform = queryText(filters.platform);
    const shop = queryText(filters.shopId) || queryText(filters.shop);
    const shopType = queryText(filters.shopType);
    const sku = queryText(filters.sku);
    const combination = queryText(filters.combination);
    const warehouse = queryText(filters.warehouse);
    const dateFrom = queryText(filters.dateFrom);
    const dateTo = queryText(filters.dateTo);
    if (platform && line.platform !== platform)
        return false;
    if (shop && line.shopId !== shop && line.shopName !== shop)
        return false;
    if (shopType && line.shopType !== shopType)
        return false;
    if (sku && line.salesUnitId !== sku && line.salesUnitCode !== sku)
        return false;
    if (combination && (!line.combination || (line.salesUnitId !== combination && line.salesUnitCode !== combination)))
        return false;
    if (warehouse && line.warehouseId !== warehouse && line.warehouseName !== warehouse)
        return false;
    if (dateFrom && line.businessDate < dateFrom)
        return false;
    if (dateTo && line.businessDate > dateTo)
        return false;
    return true;
}
async function filteredLines(db: StagingDatabase, filters: NetSalesDashboardFilters) {
    return (await dashboardLines(db)).filter((line) => matchesFilter(line, filters));
}
export async function listNetSalesCoverageFacts(db: StagingDatabase, filters: NetSalesDashboardFilters = {}) {
    return (await filteredLines(db, filters)).map((line) => ({
        platform: line.platform,
        shopId: line.shopId,
        orderNo: line.orderNo,
        salesUnitId: line.salesUnitId,
        salesUnitCode: line.salesUnitCode,
        businessDate: line.businessDate,
        sourceOutboundLineIds: [...line.sourceOutboundLineIds]
    }));
}
export async function getNetSalesSummary(db: StagingDatabase, filters: NetSalesDashboardFilters = {}) {
    return summaryFor(await filteredLines(db, filters));
}
export async function listNetSalesTrend(db: StagingDatabase, filters: NetSalesDashboardFilters & {
    granularity?: unknown;
} = {}) {
    const granularity = queryText(filters.granularity) === 'month' ? 'month' : 'day';
    const groups = new Map<string, DashboardLine[]>();
    for (const line of await filteredLines(db, filters)) {
        const period = granularity === 'month' ? line.businessDate.slice(0, 7) : line.businessDate;
        const rows = groups.get(period) ?? [];
        rows.push(line);
        groups.set(period, rows);
    }
    return Array.from(groups.entries()).sort(([left], [right]) => left.localeCompare(right))
        .map(([period, lines]) => ({ period, ...summaryFor(lines) }));
}
function positiveInteger(value: unknown, fallback: number, maximum: number) {
    const parsed = Number(queryText(value));
    return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}
export async function listNetSalesDimensions(db: StagingDatabase, filters: NetSalesDashboardFilters & {
    dimension?: unknown;
    sortBy?: unknown;
    sortDirection?: unknown;
    page?: unknown;
    pageSize?: unknown;
} = {}, canViewUnitPrices = false) {
    const supportedDimensions = new Set<SalesDashboardDimension>(['platform', 'shop', 'shopType', 'sku', 'combination', 'warehouse']);
    const requestedDimension = queryText(filters.dimension) as SalesDashboardDimension;
    const dimension = supportedDimensions.has(requestedDimension) ? requestedDimension : 'platform';
    const groups = new Map<string, {
        label: string;
        lines: DashboardLine[];
    }>();
    for (const line of await filteredLines(db, filters)) {
        if (dimension === 'combination' && !line.combination)
            continue;
        const identity = dimension === 'platform' ? [line.platform, line.platform]
            : dimension === 'shop' ? [line.shopId, line.shopName]
                : dimension === 'shopType' ? [line.shopType, line.shopType === 'dealer' ? '经销商店铺' : '自营店铺']
                    : dimension === 'warehouse' ? [line.warehouseId, line.warehouseName]
                        : [line.salesUnitId, line.salesUnitName];
        const group = groups.get(identity[0]!) ?? { label: identity[1]!, lines: [] };
        group.lines.push(line);
        groups.set(identity[0]!, group);
    }
    const rows: NetSalesDimensionRow[] = Array.from(groups.entries()).map(([key, group]) => {
        const prices = Array.from(new Set(group.lines.map((line) => line.unitPriceCents).filter((value): value is number => value !== null)));
        const combination = dimension === 'combination' || group.lines.every((line) => line.combination);
        return {
            key,
            label: group.label,
            ...(dimension === 'sku' || dimension === 'combination' ? { code: group.lines[0]?.salesUnitCode } : {}),
            dimension,
            combination,
            ...summaryFor(group.lines),
            ...(combination ? canViewUnitPrices
                ? { unitPriceCents: prices.length === 1 ? prices[0]! : null }
                : { unitPriceCents: null, unitPriceMasked: true }
                : {})
        };
    });
    const supportedSorts = new Set<keyof NetSalesSummary>([
        'grossSalesCents', 'grossQuantity', 'confirmedRefundCents', 'returnedQuantity', 'netSalesCents', 'netQuantity'
    ]);
    const requestedSort = queryText(filters.sortBy) as keyof NetSalesSummary;
    const sortBy = supportedSorts.has(requestedSort) ? requestedSort : 'netSalesCents';
    const direction = queryText(filters.sortDirection) === 'asc' ? 1 : -1;
    rows.sort((left, right) => direction * ((left[sortBy] as number) - (right[sortBy] as number)) || left.label.localeCompare(right.label, 'zh-CN'));
    const page = positiveInteger(filters.page, 1, Number.MAX_SAFE_INTEGER);
    const pageSize = positiveInteger(filters.pageSize, 20, 100);
    return {
        rows: rows.slice((page - 1) * pageSize, page * pageSize),
        total: rows.length,
        page,
        pageSize,
        dimension,
        sortBy,
        sortDirection: direction === 1 ? 'asc' as const : 'desc' as const
    };
}
export async function getNetSalesDataQuality(db: StagingDatabase, filters: NetSalesDashboardFilters = {}) {
    const allFormalLines = await filteredLines(db, filters);
    const fallbackDateOrders = new Set<string>();
    const stages = await db.database.prepare("SELECT id, data_json FROM staged_sales_orders WHERE status = 'posted'").all() as Array<{
        id: string;
        data_json: string;
    }>;
    const selectedStageIds = new Set(allFormalLines.map((line) => line.stagedOrderId));
    for (const row of stages) {
        if (!selectedStageIds.has(row.id))
            continue;
        const data = parseObject(row.data_json);
        if (text(data.pricingDateSource) === 'earliest_outbound_date')
            fallbackDateOrders.add(row.id);
    }
    const exceptions = await db.database.prepare("SELECT order_key, exception_type, data_json FROM sales_data_exceptions WHERE severity = 'blocking' AND status = 'open'").all() as Array<{
        order_key: string;
        exception_type: string;
        data_json: string;
    }>;
    const coveredKeys = new Set(exceptions.map((row) => row.order_key));
    const blockingStates = ['waiting_platform', 'waiting_outbound', 'amount_short', 'amount_over', 'identity_conflict', 'amount_attribution_pending', 'price_missing'];
    const latestStages = await db.database.prepare(`SELECT current.platform, current.shop_id, current.order_no, current.status, current.data_json
     FROM staged_sales_orders AS current
     WHERE current.status IN (${blockingStates.map(() => '?').join(',')})
       AND current.version_no = (SELECT MAX(candidate.version_no) FROM staged_sales_orders AS candidate
         WHERE candidate.platform = current.platform AND candidate.shop_id = current.shop_id
           AND COALESCE(candidate.normalized_order_no, candidate.order_no) = COALESCE(current.normalized_order_no, current.order_no))`).all(...blockingStates) as Array<{
        platform: string;
        shop_id: string;
        order_no: string;
        status: string;
        data_json: string;
    }>;
    for (const row of latestStages) {
        const orderKey = [row.platform, row.shop_id, row.order_no.trim().toLocaleLowerCase()].join('\u001f');
        if (coveredKeys.has(orderKey))
            continue;
        exceptions.push({
            order_key: orderKey,
            exception_type: row.status,
            data_json: JSON.stringify({ ...parseObject(row.data_json), platform: row.platform, shopId: row.shop_id, orderNo: row.order_no })
        });
    }
    const outboundRows = await db.database.prepare(`SELECT line.id, line.shop_id, line.sales_unit_id, line.source_sku_code, line.quantity, line.outbound_date,
            line.order_no, line.warehouse_id, warehouse.name AS warehouse_name
     FROM warehouse_outbound_lines AS line
     LEFT JOIN warehouses AS warehouse ON warehouse.id = line.warehouse_id
     WHERE line.status = 'active'`).all() as Array<{
        id: string;
        shop_id: string | null;
        sales_unit_id: string | null;
        source_sku_code: string | null;
        quantity: number;
        outbound_date: string;
        order_no: string | null;
        warehouse_id: string;
        warehouse_name: string | null;
    }>;
    const shopMetadata = new Map<string, {
        name: string;
        type: string;
    }>();
    for (const row of await db.database.prepare('SELECT id, shop, data_json FROM platform_shops').all() as Array<{
        id: string;
        shop: string;
        data_json: string;
    }>) {
        const data = parseObject(row.data_json);
        shopMetadata.set(row.id, { name: row.shop, type: text(data.shopType) });
    }
    const unitMetadata = new Map<string, {
        code: string;
        combination: boolean;
    }>();
    for (const row of await db.database.prepare(`SELECT unit.id, unit.sales_unit_code,
            EXISTS(SELECT 1 FROM sales_unit_components AS component WHERE component.sales_unit_id = unit.id) AS is_combination
     FROM sales_units AS unit`).all() as Array<{
        id: string;
        sales_unit_code: string;
        is_combination: boolean;
    }>) {
        unitMetadata.set(row.id, { code: row.sales_unit_code, combination: row.is_combination });
    }
    const blockingOrders = new Set<string>();
    const missingPriceOrders = new Set<string>();
    const missingPriceSkus = new Set<string>();
    const excludedSourceIds = new Set<string>();
    for (const row of exceptions) {
        const data = parseObject(row.data_json);
        const [platform = '', shopId = '', normalizedOrderNo = ''] = row.order_key.split('\u001f');
        const sources = outboundRows.filter((source) => source.shop_id === shopId && text(source.order_no).normalize('NFKC').toLocaleLowerCase() === normalizedOrderNo);
        const shop = shopMetadata.get(shopId);
        if (queryText(filters.platform) && platform !== queryText(filters.platform))
            continue;
        const shopFilter = queryText(filters.shopId) || queryText(filters.shop);
        if (shopFilter && shopId !== shopFilter && text(data.shopName) !== shopFilter && shop?.name !== shopFilter)
            continue;
        if (queryText(filters.shopType) && text(data.shopTypeSnapshot) !== queryText(filters.shopType) && shop?.type !== queryText(filters.shopType))
            continue;
        const skuFilter = queryText(filters.sku);
        if (skuFilter && !sources.some((source) => {
            const unit = source.sales_unit_id ? unitMetadata.get(source.sales_unit_id) : undefined;
            return source.sales_unit_id === skuFilter || unit?.code === skuFilter || text(source.source_sku_code) === skuFilter;
        }))
            continue;
        const combinationFilter = queryText(filters.combination);
        if (combinationFilter && !sources.some((source) => {
            const unit = source.sales_unit_id ? unitMetadata.get(source.sales_unit_id) : undefined;
            return unit?.combination && (source.sales_unit_id === combinationFilter || unit.code === combinationFilter);
        }))
            continue;
        const warehouseFilter = queryText(filters.warehouse);
        if (warehouseFilter && !sources.some((source) => source.warehouse_id === warehouseFilter || source.warehouse_name === warehouseFilter))
            continue;
        const dateFrom = queryText(filters.dateFrom);
        const dateTo = queryText(filters.dateTo);
        if (dateFrom && !sources.some((source) => source.outbound_date >= dateFrom && (!dateTo || source.outbound_date <= dateTo)))
            continue;
        if (!dateFrom && dateTo && !sources.some((source) => source.outbound_date <= dateTo))
            continue;
        blockingOrders.add(row.order_key);
        if (row.exception_type === 'dealer_price_missing') {
            missingPriceOrders.add(row.order_key);
            const missing = Array.isArray(data.missingPrices) ? data.missingPrices : [];
            for (const item of missing) {
                if (item && typeof item === 'object') {
                    const value = item as Record<string, unknown>;
                    const sku = text(value.salesUnitId) || text(value.salesUnitCode);
                    if (sku)
                        missingPriceSkus.add(sku);
                }
            }
        }
        const explicitSourceIds = stringArray(data.sourceOutboundLineIds);
        for (const id of explicitSourceIds.length > 0 ? explicitSourceIds : sources.map((source) => source.id))
            excludedSourceIds.add(id);
    }
    let excludedGrossQuantity = 0;
    if (excludedSourceIds.size > 0) {
        for (const row of outboundRows) {
            if (excludedSourceIds.has(row.id) && Number.isFinite(row.quantity))
                excludedGrossQuantity += row.quantity;
        }
    }
    return {
        missingPriceOrders: missingPriceOrders.size,
        missingPriceSkus: missingPriceSkus.size,
        blockingOrders: blockingOrders.size,
        fallbackDateOrders: fallbackDateOrders.size,
        excludedGrossQuantity
    };
}
