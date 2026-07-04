import { randomUUID } from 'node:crypto';
import type { StagingDatabase } from '../db/connection.js';

type JsonRow = { data_json: string };

type SalesOrderSource = 'import' | 'manual';
type SalesOrderStatus = '已入账' | '已退款' | '已退货' | '已取消';

export interface SalesOrderRecord extends Record<string, unknown> {
  id: string;
  orderNo: string;
  platform: string;
  channel: string;
  shop: string;
  salesUnitCode: string;
  ownerUser: string;
  settlementMonth: string;
  orderDate: string;
  status: SalesOrderStatus;
  source: SalesOrderSource;
  amount: number;
  quantity: number;
  refundAmount: number;
  returnQuantity: number;
  returned: boolean;
  importBatchId?: string;
  rowNo?: number;
  productId?: string;
  createdBy?: string;
}

export interface OwnerAssignmentRule extends Record<string, unknown> {
  id: string;
  platform: string;
  shop: string;
  salesUnitCode: string;
  keyword: string;
  priority: number;
  ownerUser: string;
  enabled: boolean;
}

export interface SkippedSalesOrderImportRow extends Record<string, unknown> {
  rowNo?: number;
  orderNo: string;
  platform: string;
  shop: string;
  reason: 'DUPLICATE_SALES_ORDER';
  message: string;
}

export class SalesOperationError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    public readonly publicMessage: string
  ) {
    super(publicMessage);
  }
}

function fail(statusCode: number, code: string, publicMessage: string): never {
  throw new SalesOperationError(statusCode, code, publicMessage);
}

function json(value: unknown) {
  return JSON.stringify(value);
}

function text(value: unknown, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function parseJson<T>(row: JsonRow | undefined) {
  return row ? (JSON.parse(row.data_json) as T) : undefined;
}

function listJson<T>(rows: JsonRow[]) {
  return rows.map((row) => JSON.parse(row.data_json) as T);
}

function nowIso() {
  return new Date().toISOString();
}

function numberValue(value: unknown, label: string, options: { fallback?: number; min?: number; max?: number } = {}) {
  const empty = value === undefined || value === null || (typeof value === 'string' && !value.trim());
  if (empty && options.fallback === undefined) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', `${label}必须是有效数字。`);
  }
  const parsed = empty && options.fallback !== undefined ? options.fallback : typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', `${label}必须是有效数字。`);
  }
  if (options.min !== undefined && parsed < options.min) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', `${label}不能小于 ${options.min}。`);
  }
  if (options.max !== undefined && parsed > options.max) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', `${label}不能大于 ${options.max}。`);
  }
  return parsed;
}

function optionalNumber(value: unknown) {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return undefined;
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function positiveInteger(value: unknown, fallback: number) {
  const parsed = optionalNumber(value) ?? fallback;
  if (!Number.isInteger(parsed) || parsed < 0) {
    fail(400, 'INVALID_OWNER_RULE_PAYLOAD', '规则优先级必须是非负整数。');
  }
  return parsed;
}

function dateValue(value: unknown, fallback = '') {
  const raw = text(value, fallback);
  if (!raw) {
    return '';
  }
  const normalized = raw.replace(/\//g, '-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', '订单日期必须是 YYYY-MM-DD。');
  }
  const date = new Date(`${normalized}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', '订单日期必须是有效日期。');
  }
  return normalized;
}

function settlementMonthValue(input: Record<string, unknown>, orderDate: string, fallback = '') {
  const explicit = text(input.settlementMonth ?? input.settlement_month);
  const assertValidMonth = (month: string) => {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      fail(400, 'INVALID_SALES_ORDER_PAYLOAD', '结算月份必须是 YYYY-MM。');
    }
    const monthNumber = Number(month.slice(5, 7));
    if (monthNumber < 1 || monthNumber > 12) {
      fail(400, 'INVALID_SALES_ORDER_PAYLOAD', '结算月份必须是有效月份。');
    }
    return month;
  };
  if (explicit) {
    return assertValidMonth(explicit);
  }
  if (orderDate) {
    return orderDate.slice(0, 7);
  }
  if (fallback && /^\d{4}-\d{2}$/.test(fallback)) {
    return assertValidMonth(fallback);
  }
  return new Date().toISOString().slice(0, 7);
}

function booleanValue(value: unknown, fallback = false) {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return value !== 0;
  }
  if (typeof value === 'string' && value.trim()) {
    return ['true', '1', 'yes', 'y', '是', '已退货'].includes(value.trim().toLowerCase());
  }
  return fallback;
}

function statusValue(value: unknown, refundAmount: number, returnQuantity: number, returned: boolean): SalesOrderStatus {
  const fallback: SalesOrderStatus = returned || returnQuantity > 0 ? '已退货' : refundAmount > 0 ? '已退款' : '已入账';
  const status = text(value, fallback);
  if (['已入账', '已退款', '已退货', '已取消'].includes(status)) {
    return status as SalesOrderStatus;
  }
  fail(400, 'INVALID_SALES_ORDER_PAYLOAD', '销售订单状态不在允许范围内。');
}

function audit(db: StagingDatabase, operator: string, action: string, target: string, payload: Record<string, unknown>) {
  db.database
    .prepare(
      `INSERT INTO audit_logs (id, at, operator, action, target, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(`AUDIT-${randomUUID()}`, nowIso(), operator, action, target, json(payload));
}

export function isSettlementMonthLockedForSales(db: StagingDatabase, settlementMonth: string) {
  const row = db.database
    .prepare(
      `SELECT (
         EXISTS(SELECT 1 FROM month_close_batches WHERE settlement_month = ? AND locked = 1)
         OR EXISTS(SELECT 1 FROM month_close_snapshots WHERE settlement_month = ? AND snapshot_type = 'month_close' AND locked = 1)
       ) AS locked`
    )
    .get(settlementMonth, settlementMonth) as { locked: number } | undefined;
  return row?.locked === 1;
}

function assertSettlementMonthOpen(db: StagingDatabase, settlementMonth: string) {
  if (isSettlementMonthLockedForSales(db, settlementMonth)) {
    fail(409, 'SETTLEMENT_MONTH_LOCKED', `结算月份 ${settlementMonth} 已锁账，不能继续写入。`);
  }
}

function ownerRules(db: StagingDatabase) {
  return listJson<OwnerAssignmentRule>(
    db.database
      .prepare(
        `SELECT data_json FROM owner_assignment_rules
         ORDER BY enabled DESC, priority DESC, created_at ASC, id ASC`
      )
      .all() as JsonRow[]
  );
}

function rowSearchText(row: Record<string, unknown>) {
  return Object.values(row)
    .map((value) => (value === undefined || value === null ? '' : String(value)))
    .join('\n');
}

function ruleMatches(rule: OwnerAssignmentRule, row: Record<string, unknown>) {
  if (!rule.enabled) {
    return false;
  }
  const platform = text(row.platform ?? row.channelLabel ?? row.channel);
  const shop = text(row.shop);
  const salesUnitCode = text(row.salesUnitCode ?? row.sales_unit_code ?? row.sku);
  if (rule.platform && rule.platform !== platform) {
    return false;
  }
  if (rule.shop && rule.shop !== shop) {
    return false;
  }
  if (rule.salesUnitCode && rule.salesUnitCode !== salesUnitCode) {
    return false;
  }
  if (rule.keyword && !rowSearchText(row).includes(rule.keyword)) {
    return false;
  }
  return true;
}

function defaultShopOwner(db: StagingDatabase, row: Record<string, unknown>) {
  const platform = text(row.platform ?? row.channelLabel ?? row.channel);
  const channel = text(row.channel);
  const shop = text(row.shop);
  const shopCode = text(row.shopCode ?? row.shop_code);
  const rows = listJson<Record<string, unknown>>(
    db.database.prepare('SELECT data_json FROM platform_shops ORDER BY channel, shop').all() as JsonRow[]
  );
  const matched = rows.find((candidate) => {
    const codeMatches = shopCode && text(candidate.shopCode ?? candidate.id) === shopCode;
    const shopMatches = shop && text(candidate.shop) === shop;
    const platformMatches = !platform || text(candidate.platform) === platform || text(candidate.channel) === platform;
    const channelMatches = !channel || text(candidate.channel) === channel;
    return Boolean(codeMatches || (shopMatches && (platformMatches || channelMatches)));
  });
  return text(matched?.owner);
}

export function resolveOwnerForImportRow(db: StagingDatabase, row: Record<string, unknown>) {
  const explicit = text(row.ownerUser ?? row.owner_user ?? row.owner);
  if (explicit) {
    return explicit;
  }
  const rule = ownerRules(db).find((candidate) => ruleMatches(candidate, row));
  return rule?.ownerUser ?? defaultShopOwner(db, row);
}

function salesUnitProductId(db: StagingDatabase, salesUnitCode: string) {
  if (!salesUnitCode) {
    return '';
  }
  const row =
    parseJson<{ productId?: string }>(
      db.database.prepare('SELECT data_json FROM sales_units WHERE sales_unit_code = ? ORDER BY id LIMIT 1').get(salesUnitCode) as JsonRow | undefined
    ) ??
    parseJson<{ productId?: string }>(
      db.database.prepare('SELECT data_json FROM sales_units_optional WHERE sales_unit_code = ? ORDER BY id LIMIT 1').get(salesUnitCode) as
        | JsonRow
        | undefined
    );
  return text(row?.productId);
}

function normalizeSalesOrder(
  db: StagingDatabase,
  input: Record<string, unknown>,
  options: { source: SalesOrderSource; operator: string; importBatchId?: string; fallbackSettlementMonth?: string; sequence?: number }
): SalesOrderRecord {
  const orderNo = text(input.orderNo ?? input.order_no);
  if (!orderNo) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', '订单号不能为空。');
  }
  const rawOrderDate = text(input.orderDate ?? input.order_date);
  const preliminaryMonth = text(input.settlementMonth ?? input.settlement_month, options.fallbackSettlementMonth);
  const orderDate = dateValue(rawOrderDate, preliminaryMonth ? `${preliminaryMonth}-01` : '');
  const settlementMonth = settlementMonthValue(input, orderDate, options.fallbackSettlementMonth);
  const amount = numberValue(input.amount ?? input.salesAmount, '销售金额', { min: 0 });
  const quantity = numberValue(input.quantity, '数量', { min: 0, fallback: 1 });
  const refundAmount = numberValue(input.refundAmount ?? input.refund_amount, '退款金额', { min: 0, fallback: 0 });
  const returnQuantity = numberValue(input.returnQuantity ?? input.return_quantity, '退货数量', { min: 0, fallback: 0 });
  if (refundAmount > amount) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', '退款金额不能大于销售金额。');
  }
  if (returnQuantity > quantity) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', '退货数量不能大于销售数量。');
  }
  const returned = booleanValue(input.returned ?? input.isReturned ?? input.returned_flag, returnQuantity > 0);
  const platform = text(input.platform ?? input.channelLabel ?? input.channel, '未归属平台');
  const channel = text(input.channel, platform);
  const shop = text(input.shop, '未填写店铺');
  const salesUnitCode = text(input.salesUnitCode ?? input.sales_unit_code ?? input.sku);
  const ownerUser = text(input.ownerUser ?? input.owner_user ?? input.owner, resolveOwnerForImportRow(db, input));
  const rowNo = optionalNumber(input.rowNo);
  const id =
    options.source === 'import' && options.importBatchId
      ? `SO-${options.importBatchId}-${String(rowNo ?? options.sequence ?? 0).padStart(4, '0')}`
      : `SO-${randomUUID().slice(0, 8).toUpperCase()}`;
  return {
    id,
    orderNo,
    platform,
    channel,
    shop,
    salesUnitCode,
    productId: salesUnitProductId(db, salesUnitCode),
    ownerUser,
    settlementMonth,
    orderDate: orderDate || `${settlementMonth}-01`,
    status: statusValue(input.status, refundAmount, returnQuantity, returned),
    source: options.source,
    amount,
    quantity,
    refundAmount,
    returnQuantity,
    returned,
    importBatchId: options.importBatchId,
    rowNo: rowNo === undefined ? undefined : Number(rowNo),
    createdBy: options.operator
  };
}

const salesOrderRecordKeys = [
  'id',
  'orderNo',
  'platform',
  'channel',
  'shop',
  'salesUnitCode',
  'productId',
  'ownerUser',
  'settlementMonth',
  'orderDate',
  'status',
  'source',
  'amount',
  'quantity',
  'refundAmount',
  'returnQuantity',
  'returned',
  'importBatchId',
  'rowNo',
  'createdBy'
];

function sanitizeSalesOrderRecord(order: SalesOrderRecord) {
  const sanitized: Record<string, unknown> = {};
  for (const key of salesOrderRecordKeys) {
    const value = order[key];
    if (value !== undefined) {
      sanitized[key] = value;
    }
  }
  return sanitized as SalesOrderRecord;
}

function insertSalesOrder(db: StagingDatabase, order: SalesOrderRecord) {
  db.database
    .prepare(
      `INSERT INTO sales_orders (
         id, order_no, platform, channel, shop, sales_unit_code, owner_user,
         settlement_month, order_date, status, source, import_batch_id, data_json, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
    )
    .run(
      order.id,
      order.orderNo,
      order.platform,
      order.channel,
      order.shop,
      order.salesUnitCode,
      order.ownerUser || null,
      order.settlementMonth,
      order.orderDate || null,
      order.status,
      order.source,
      order.importBatchId ?? null,
      json(sanitizeSalesOrderRecord(order))
    );
}

function findSalesOrderByScope(db: StagingDatabase, order: SalesOrderRecord) {
  const found = parseJson<SalesOrderRecord>(
    db.database
      .prepare('SELECT data_json FROM sales_orders WHERE order_no = ? AND platform = ? AND shop = ? LIMIT 1')
      .get(order.orderNo, order.platform, order.shop) as JsonRow | undefined
  );
  return found ? sanitizeSalesOrderRecord(found) : undefined;
}

function salesOrderScopeKey(order: SalesOrderRecord) {
  return JSON.stringify([order.orderNo, order.platform, order.shop]);
}

function duplicateSalesOrderMessage(order: SalesOrderRecord) {
  return `销售订单 ${order.orderNo} / ${order.platform} / ${order.shop} 已存在，不能重复保存。`;
}

function failDuplicateSalesOrder(order: SalesOrderRecord): never {
  fail(409, 'DUPLICATE_SALES_ORDER', duplicateSalesOrderMessage(order));
}

export function materializeImportedSalesOrders(
  db: StagingDatabase,
  batchId: string,
  rows: Array<Record<string, unknown>>,
  operator: string,
  fallbackSettlementMonth = ''
) {
  const saved: SalesOrderRecord[] = [];
  const skipped: SkippedSalesOrderImportRow[] = [];
  rows.forEach((row, index) => {
    const order = normalizeSalesOrder(db, row, {
      source: 'import',
      operator,
      importBatchId: batchId,
      fallbackSettlementMonth: text(row.settlementMonth ?? row.settlement_month, fallbackSettlementMonth),
      sequence: index + 1
    });
    if (findSalesOrderByScope(db, order)) {
      skipped.push({
        rowNo: order.rowNo,
        orderNo: order.orderNo,
        platform: order.platform,
        shop: order.shop,
        reason: 'DUPLICATE_SALES_ORDER',
        message: duplicateSalesOrderMessage(order)
      });
      return;
    }
    insertSalesOrder(db, order);
    saved.push(findSalesOrderByScope(db, order) ?? order);
  });
  return { saved, skipped };
}

export function createManualSalesOrders(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
  const rawOrders = Array.isArray(input.orders) ? (input.orders as Array<Record<string, unknown>>) : [input];
  if (rawOrders.length === 0 || rawOrders.length > 100) {
    fail(400, 'INVALID_SALES_ORDER_PAYLOAD', '手工订单批量数量必须在 1 到 100 之间。');
  }
  const orders = rawOrders.map((row, index) => normalizeSalesOrder(db, row, { source: 'manual', operator, sequence: index + 1 }));
  for (const settlementMonth of Array.from(new Set(orders.map((order) => order.settlementMonth)))) {
    assertSettlementMonthOpen(db, settlementMonth);
  }
  const seenScopes = new Set<string>();
  for (const order of orders) {
    const scopeKey = salesOrderScopeKey(order);
    if (seenScopes.has(scopeKey) || findSalesOrderByScope(db, order)) {
      failDuplicateSalesOrder(order);
    }
    seenScopes.add(scopeKey);
  }
  const saved: SalesOrderRecord[] = [];
  db.database.exec('BEGIN');
  try {
    for (const order of orders) {
      insertSalesOrder(db, order);
      saved.push(findSalesOrderByScope(db, order) ?? order);
    }
    audit(db, operator, '新增手工销售订单', `销售订单 ${saved.length} 条`, {
      orderNos: saved.map((order) => order.orderNo),
      settlementMonths: Array.from(new Set(saved.map((order) => order.settlementMonth)))
    });
    db.database.exec('COMMIT');
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
  return saved;
}

function periodKey(order: SalesOrderRecord, period: string) {
  const dateText = order.orderDate || `${order.settlementMonth}-01`;
  if (period === 'week') {
    const date = new Date(`${dateText}T00:00:00Z`);
    const day = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
    return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
  }
  return dateText.slice(0, 7) || order.settlementMonth;
}

function allSalesOrders(db: StagingDatabase) {
  return listJson<SalesOrderRecord>(
    db.database.prepare('SELECT data_json FROM sales_orders ORDER BY order_date DESC, created_at DESC, id DESC').all() as JsonRow[]
  ).map((order) => sanitizeSalesOrderRecord(order));
}

function salesOrderFilters(query: Record<string, unknown>) {
  const page = Math.max(1, Math.floor(optionalNumber(query.page) ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(optionalNumber(query.pageSize) ?? 20)));
  return {
    owner: text(query.owner ?? query.ownerUser),
    platform: text(query.platform),
    month: text(query.month ?? query.settlementMonth),
    period: text(query.period, 'month') === 'week' ? 'week' : 'month',
    periodKey: text(query.periodKey),
    keyword: text(query.keyword),
    page,
    pageSize
  };
}

function matchesSalesOrder(order: SalesOrderRecord, filters: ReturnType<typeof salesOrderFilters>) {
  if (filters.owner && order.ownerUser !== filters.owner) {
    return false;
  }
  if (filters.platform && order.platform !== filters.platform && order.channel !== filters.platform) {
    return false;
  }
  if (filters.month && order.settlementMonth !== filters.month) {
    return false;
  }
  if (filters.periodKey && periodKey(order, filters.period) !== filters.periodKey) {
    return false;
  }
  if (filters.keyword) {
    const haystack = [order.orderNo, order.platform, order.channel, order.shop, order.salesUnitCode, order.ownerUser].join('\n');
    if (!haystack.includes(filters.keyword)) {
      return false;
    }
  }
  return true;
}

export function listSalesOrders(db: StagingDatabase, query: Record<string, unknown>) {
  const filters = salesOrderFilters(query);
  const rows = allSalesOrders(db).filter((order) => matchesSalesOrder(order, filters));
  const start = (filters.page - 1) * filters.pageSize;
  return {
    rows: rows.slice(start, start + filters.pageSize),
    total: rows.length,
    page: filters.page,
    pageSize: filters.pageSize
  };
}

function round2(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

type SalesSummaryGroup = {
  id: string;
  period: string;
  periodKey: string;
  ownerUser: string;
  platform: string;
  channel: string;
  shop: string;
  salesUnitCode: string;
  productId: string;
  salesAmount: number;
  orderCount: number;
  refundAmount: number;
  returnQuantity: number;
};

export function listSalesDashboardSummary(db: StagingDatabase, query: Record<string, unknown>) {
  const filters = salesOrderFilters(query);
  const groups = new Map<string, SalesSummaryGroup>();
  for (const order of allSalesOrders(db).filter((row) => matchesSalesOrder(row, filters))) {
    const keyParts = [periodKey(order, filters.period), order.ownerUser, order.platform, order.salesUnitCode];
    const key = keyParts.join('__');
    let group = groups.get(key);
    if (!group) {
      group = {
        id: `SALES-${keyParts.join('-')}`,
        period: filters.period,
        periodKey: keyParts[0],
        ownerUser: order.ownerUser,
        platform: order.platform,
        channel: order.channel,
        shop: order.shop,
        salesUnitCode: order.salesUnitCode,
        productId: text(order.productId),
        salesAmount: 0,
        orderCount: 0,
        refundAmount: 0,
        returnQuantity: 0
      };
      groups.set(key, group);
    }
    group.salesAmount += order.amount;
    group.orderCount += 1;
    group.refundAmount += order.refundAmount;
    group.returnQuantity += order.returnQuantity;
  }
  return Array.from(groups.values())
    .map((row) => ({
      ...row,
      salesAmount: round2(row.salesAmount),
      refundAmount: round2(row.refundAmount),
      returnQuantity: round2(row.returnQuantity)
    }))
    .sort(
      (left, right) =>
        left.periodKey.localeCompare(right.periodKey) ||
        left.salesUnitCode.localeCompare(right.salesUnitCode)
    );
}

export function listSalesRefunds(db: StagingDatabase, query: Record<string, unknown>) {
  const filters = salesOrderFilters(query);
  const orders = allSalesOrders(db);
  const byOrderNo = new Map(orders.map((order) => [order.orderNo, order]));
  const rows: Array<Record<string, unknown>> = [];
  for (const order of orders.filter((row) => matchesSalesOrder(row, filters))) {
    if (order.refundAmount > 0 || order.returnQuantity > 0 || order.returned) {
      rows.push({
        id: `SOR-${order.id}`,
        source: 'sales_order',
        orderNo: order.orderNo,
        ownerUser: order.ownerUser,
        platform: order.platform,
        shop: order.shop,
        settlementMonth: order.settlementMonth,
        refundAmount: order.refundAmount,
        returnQuantity: order.returnQuantity,
        reason: order.returned || order.returnQuantity > 0 ? '订单退货/退款' : '订单退款'
      });
    }
  }
  const corrections = db.database
    .prepare('SELECT id, order_no, settlement_month, partial_refund_amount, reason, status, data_json FROM correction_rows ORDER BY created_at, id')
    .all() as Array<{ id: string; order_no: string; settlement_month: string; partial_refund_amount: number; reason: string; status: string; data_json: string }>;
  for (const correction of corrections) {
    const order = byOrderNo.get(correction.order_no);
    const row = {
      id: correction.id,
      source: 'correction',
      orderNo: correction.order_no,
      ownerUser: order?.ownerUser ?? '',
      platform: order?.platform ?? '',
      shop: order?.shop ?? '',
      settlementMonth: correction.settlement_month,
      refundAmount: correction.partial_refund_amount,
      returnQuantity: 0,
      reason: correction.reason,
      status: correction.status
    };
    if (filters.owner && row.ownerUser !== filters.owner) {
      continue;
    }
    if (filters.platform && row.platform !== filters.platform) {
      continue;
    }
    if (filters.month && row.settlementMonth !== filters.month) {
      continue;
    }
    if (filters.periodKey) {
      if (filters.period === 'week') {
        // Correction rows have no independent order date; weekly views only include corrections linked to an order in that week.
        if (!order || periodKey(order, 'week') !== filters.periodKey) {
          continue;
        }
      } else if (row.settlementMonth !== filters.periodKey) {
        continue;
      }
    }
    if (filters.keyword && ![row.orderNo, row.reason, row.ownerUser, row.platform, row.shop].join('\n').includes(filters.keyword)) {
      continue;
    }
    rows.push(row);
  }
  const orderRefundAmount = rows.filter((row) => row.source === 'sales_order').reduce((sum, row) => sum + Number(row.refundAmount ?? 0), 0);
  const correctionRefundAmount = rows.filter((row) => row.source === 'correction').reduce((sum, row) => sum + Number(row.refundAmount ?? 0), 0);
  const returnQuantity = rows.reduce((sum, row) => sum + Number(row.returnQuantity ?? 0), 0);
  return {
    summary: {
      refundAmount: round2(orderRefundAmount + correctionRefundAmount),
      orderRefundAmount: round2(orderRefundAmount),
      correctionRefundAmount: round2(correctionRefundAmount),
      returnQuantity: round2(returnQuantity)
    },
    rows
  };
}

function ownerRulePayload(input: Record<string, unknown>, previous?: OwnerAssignmentRule): OwnerAssignmentRule {
  const ownerUser = text(input.ownerUser ?? input.owner_user, previous?.ownerUser ?? '');
  if (!ownerUser) {
    fail(400, 'INVALID_OWNER_RULE_PAYLOAD', '目标负责人不能为空。');
  }
  return {
    id: text(input.id, previous?.id ?? `RULE-${randomUUID().slice(0, 8).toUpperCase()}`),
    platform: text(input.platform, previous?.platform ?? ''),
    shop: text(input.shop, previous?.shop ?? ''),
    salesUnitCode: text(input.salesUnitCode ?? input.sales_unit_code ?? input.sku, previous?.salesUnitCode ?? ''),
    keyword: text(input.keyword, previous?.keyword ?? ''),
    priority: positiveInteger(input.priority, previous?.priority ?? 0),
    ownerUser,
    enabled: booleanValue(input.enabled, previous?.enabled ?? true)
  };
}

export function listOwnerAssignmentRules(db: StagingDatabase) {
  return ownerRules(db);
}

export function createOwnerAssignmentRule(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
  const rule = ownerRulePayload(input);
  db.database.exec('BEGIN');
  try {
    db.database
      .prepare(
        `INSERT INTO owner_assignment_rules (id, platform, shop, sales_unit_code, keyword, priority, owner_user, enabled, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
      )
      .run(rule.id, rule.platform, rule.shop, rule.salesUnitCode, rule.keyword, rule.priority, rule.ownerUser, rule.enabled ? 1 : 0, json(rule));
    audit(db, operator, '创建销售负责人规则', `负责人规则 ${rule.id}`, { rule });
    db.database.exec('COMMIT');
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
  return rule;
}

export function updateOwnerAssignmentRule(db: StagingDatabase, ruleId: string, input: Record<string, unknown>, operator: string) {
  const previous = parseJson<OwnerAssignmentRule>(
    db.database.prepare('SELECT data_json FROM owner_assignment_rules WHERE id = ?').get(ruleId) as JsonRow | undefined
  );
  if (!previous) {
    return undefined;
  }
  const rule = ownerRulePayload({ ...previous, ...input, id: previous.id }, previous);
  db.database.exec('BEGIN');
  try {
    db.database
      .prepare(
        `UPDATE owner_assignment_rules
         SET platform = ?, shop = ?, sales_unit_code = ?, keyword = ?, priority = ?, owner_user = ?, enabled = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .run(rule.platform, rule.shop, rule.salesUnitCode, rule.keyword, rule.priority, rule.ownerUser, rule.enabled ? 1 : 0, json(rule), ruleId);
    audit(db, operator, '更新销售负责人规则', `负责人规则 ${rule.id}`, { before: previous, after: rule });
    db.database.exec('COMMIT');
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
  return rule;
}
