import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import type { StagingDatabase } from '../../db/connection.js';
import { isSettlementMonthLocked } from '../trialWorkflows.js';
import { assertNonNegativeQuantity, moneyCents } from './domain.js';

export type RefundStatus = 'draft' | 'pending' | 'confirmed' | 'reversed';
export type RefundType = 'refund_only' | 'return_refund';

interface StoredObject extends Record<string, unknown> {
  id?: string;
}

interface StoredPostedLine extends StoredObject {
  id: string;
  stagedOrderId: string;
  salesUnitId: string;
  sourceSkuCode?: string;
  quantity: number;
  sourceAmountCents?: number;
  packageAmountCents?: number;
  revenueCents?: number;
  expressNo?: string;
  warehouseId?: string;
  settlementMonth: string;
  status: string;
}

interface StoredOrder extends StoredObject {
  id: string;
  platform: string;
  shopId: string;
  shopName?: string;
  orderNo: string;
  status: string;
  settlementMonth?: string;
  paidDate?: string;
  postedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface StoredRefundLine extends StoredObject {
  id: string;
  refundRecordId: string;
  postedSalesLineId: string;
  salesUnitId: string;
  skuCode: string;
  settlementMonth: string;
  refundAmountCents: number;
  returnQuantity: number;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

interface StoredRefundRecord extends StoredObject {
  id: string;
  postedOrderId: string;
  status: RefundStatus;
  refundType: RefundType;
  handler: string;
  notes: string;
  totalRefundAmountCents: number;
  totalReturnQuantity: number;
  createdBy: string;
  createdById?: string;
  createdAt: string;
  updatedBy: string;
  updatedById?: string;
  updatedAt: string;
  submittedAt?: string;
  submittedBy?: string;
  submittedById?: string;
  confirmedAt?: string;
  confirmedBy?: string;
  confirmedById?: string;
  effectSettlementMonths?: string[];
}

export interface RefundActor {
  id?: string;
  name: string;
}

export class SalesRefundError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    public readonly publicMessage: string
  ) {
    super(code);
    this.name = 'SalesRefundError';
  }
}

function parseObject(value: string): StoredObject {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as StoredObject : {};
  } catch {
    return {};
  }
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveInteger(value: unknown, fallback: number, maximum: number) {
  const parsed = typeof value === 'string' || typeof value === 'number' ? Number(value) : Number.NaN;
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}

function lineAmount(line: StoredPostedLine) {
  const candidate = line.revenueCents ?? line.sourceAmountCents ?? line.packageAmountCents ?? 0;
  try {
    return Math.max(0, moneyCents(candidate, '原销售金额'));
  } catch {
    return 0;
  }
}

function checkedCentsSum(values: number[], label: string) {
  let total = 0;
  for (const value of values) {
    const cents = moneyCents(value, label);
    if (!Number.isSafeInteger(total + cents)) {
      throw new SalesRefundError('SALES_REFUND_AMOUNT_UNSAFE', 422, `${label}超出安全金额范围。`);
    }
    total += cents;
  }
  return total;
}

function activePostedLines(db: StagingDatabase, postedOrderId?: string) {
  const rows = db.database.prepare(
    `SELECT posted.id, posted.staged_order_id, posted.sales_unit_id, posted.settlement_month,
            posted.data_json, staged.platform, staged.shop_id, staged.order_no, staged.status AS order_status,
            staged.data_json AS order_data_json, staged.created_at AS order_created_at,
            staged.updated_at AS order_updated_at, shop.shop AS current_shop_name
       FROM posted_sales_lines AS posted
       JOIN staged_sales_orders AS staged ON staged.id = posted.staged_order_id
       LEFT JOIN platform_shops AS shop ON shop.id = staged.shop_id
      WHERE posted.status = 'active' AND staged.status = 'posted'
        ${postedOrderId ? 'AND staged.id = ?' : ''}
      ORDER BY staged.updated_at DESC, staged.id, posted.id`
  ).all(...(postedOrderId ? [postedOrderId] : [])) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const storedLine = parseObject(String(row.data_json)) as StoredPostedLine;
    const storedOrder = parseObject(String(row.order_data_json)) as StoredOrder;
    return {
      order: {
        ...storedOrder,
        id: String(row.staged_order_id),
        platform: String(row.platform),
        shopId: String(row.shop_id),
        shopName: text(storedOrder.shopName) || text(row.current_shop_name),
        orderNo: String(row.order_no),
        status: String(row.order_status),
        createdAt: text(storedOrder.createdAt) || String(row.order_created_at),
        updatedAt: text(storedOrder.updatedAt) || String(row.order_updated_at)
      } satisfies StoredOrder,
      line: {
        ...storedLine,
        id: String(row.id),
        stagedOrderId: String(row.staged_order_id),
        salesUnitId: String(row.sales_unit_id),
        settlementMonth: String(row.settlement_month),
        status: 'active'
      } satisfies StoredPostedLine
    };
  });
}

function orderExists(db: StagingDatabase, orderId: string) {
  return db.database.prepare('SELECT id, status FROM staged_sales_orders WHERE id = ?').get(orderId) as { id: string; status: string } | undefined;
}

function refundRecordsForOrder(db: StagingDatabase, orderId: string) {
  return (db.database.prepare('SELECT status, data_json FROM sales_refund_records WHERE posted_order_id = ? ORDER BY created_at DESC, id DESC')
    .all(orderId) as Array<{ status: RefundStatus; data_json: string }>).map((row) => ({
      ...parseObject(row.data_json),
      status: row.status
    }) as StoredRefundRecord);
}

function orderRefundStatus(records: StoredRefundRecord[]) {
  if (records.some((record) => record.status === 'pending')) return 'pending';
  if (records.some((record) => record.status === 'confirmed')) return 'confirmed';
  if (records.some((record) => record.status === 'draft')) return 'draft';
  if (records.some((record) => record.status === 'reversed')) return 'reversed';
  return 'none';
}

function confirmedByLine(db: StagingDatabase, orderId: string) {
  const result = new Map<string, { amountCents: number; returnQuantity: number }>();
  const rows = db.database.prepare(
    `SELECT refund_line.posted_sales_line_id, refund_line.data_json
       FROM sales_refund_lines AS refund_line
       JOIN sales_refund_records AS refund_record ON refund_record.id = refund_line.refund_record_id
      WHERE refund_record.posted_order_id = ? AND refund_record.status = 'confirmed' AND refund_line.status = 'active'`
  ).all(orderId) as Array<{ posted_sales_line_id: string; data_json: string }>;
  for (const row of rows) {
    const line = parseObject(row.data_json) as StoredRefundLine;
    const current = result.get(row.posted_sales_line_id) ?? { amountCents: 0, returnQuantity: 0 };
    const refundAmountCents = Number.isSafeInteger(line.refundAmountCents) ? line.refundAmountCents : 0;
    if (!Number.isSafeInteger(current.amountCents + refundAmountCents)) {
      throw new SalesRefundError('SALES_REFUND_AMOUNT_UNSAFE', 500, '已确认退款金额超出安全范围。');
    }
    current.amountCents += refundAmountCents;
    const returnQuantity = Number.isFinite(line.returnQuantity) ? line.returnQuantity : 0;
    if (!Number.isFinite(current.returnQuantity + returnQuantity)) {
      throw new SalesRefundError('SALES_REFUND_QUANTITY_UNSAFE', 500, '已确认退货数量超出安全范围。');
    }
    current.returnQuantity += returnQuantity;
    result.set(row.posted_sales_line_id, current);
  }
  return result;
}

function amountFields(canViewAmounts: boolean, fields: Record<string, number>) {
  return canViewAmounts ? fields : { amountMasked: true };
}

export function listRefundWorkbenchOrders(db: StagingDatabase, query: Record<string, unknown>, canViewAmounts: boolean) {
  const page = positiveInteger(query.page, 1, 100_000);
  const pageSize = positiveInteger(query.pageSize, 20, 100);
  const keyword = (text(query.keyword) || text(query.q)).toLocaleLowerCase('zh-CN');
  const platform = text(query.platform);
  const shopId = text(query.shopId);
  const sku = text(query.sku).toLocaleLowerCase('zh-CN');
  const orderNo = text(query.orderNo).toLocaleLowerCase('zh-CN');
  const expressNo = text(query.expressNo).toLocaleLowerCase('zh-CN');
  const month = text(query.month);
  const refundStatus = text(query.refundStatus) || text(query.status);
  const dateFrom = text(query.dateFrom) || text(query.orderDateFrom) || text(query.startDate);
  const dateTo = text(query.dateTo) || text(query.orderDateTo) || text(query.endDate);
  const grouped = new Map<string, { order: StoredOrder; lines: StoredPostedLine[] }>();
  for (const row of activePostedLines(db)) {
    const group = grouped.get(row.order.id) ?? { order: row.order, lines: [] as StoredPostedLine[] };
    group.lines.push(row.line);
    grouped.set(row.order.id, group);
  }
  const rows = Array.from(grouped.values()).map(({ order, lines }) => {
    const records = refundRecordsForOrder(db, order.id);
    const status = orderRefundStatus(records);
    const originalAmountCents = lines.reduce((sum, line) => sum + lineAmount(line), 0);
    return {
      id: order.id,
      platform: order.platform,
      shopId: order.shopId,
      shopName: order.shopName ?? '',
      orderNo: order.orderNo,
      settlementMonth: order.settlementMonth ?? lines[0]?.settlementMonth ?? '',
      orderDate: order.paidDate ?? order.postedAt?.slice(0, 10) ?? order.createdAt?.slice(0, 10) ?? '',
      postedAt: order.postedAt ?? order.updatedAt ?? '',
      refundStatus: status,
      lineCount: lines.length,
      skuCodes: Array.from(new Set(lines.map((line) => line.sourceSkuCode || line.salesUnitId))).sort(),
      expressNos: Array.from(new Set(lines.map((line) => text(line.expressNo)).filter(Boolean))).sort(),
      draftCount: records.filter((record) => record.status === 'draft').length,
      pendingCount: records.filter((record) => record.status === 'pending').length,
      ...amountFields(canViewAmounts, { originalAmountCents })
    };
  }).filter((row) => {
    if (platform && row.platform !== platform) return false;
    if (shopId && row.shopId !== shopId) return false;
    if (month && row.settlementMonth !== month) return false;
    if (refundStatus && row.refundStatus !== refundStatus) return false;
    if (sku && !row.skuCodes.some((value) => value.toLocaleLowerCase('zh-CN').includes(sku))) return false;
    if (orderNo && !row.orderNo.toLocaleLowerCase('zh-CN').includes(orderNo)) return false;
    if (expressNo && !row.expressNos.some((value) => value.toLocaleLowerCase('zh-CN').includes(expressNo))) return false;
    if (dateFrom && row.orderDate < dateFrom) return false;
    if (dateTo && row.orderDate > dateTo) return false;
    if (keyword) {
      const haystack = [row.orderNo, row.platform, row.shopName, row.settlementMonth, ...row.skuCodes, ...row.expressNos]
        .join('\u001f').toLocaleLowerCase('zh-CN');
      if (!haystack.includes(keyword)) return false;
    }
    return true;
  });
  const total = rows.length;
  return { rows: rows.slice((page - 1) * pageSize, page * pageSize), total, page, pageSize };
}

function publicRefundRecord(db: StagingDatabase, record: StoredRefundRecord, canViewAmounts: boolean) {
  const lines = (db.database.prepare("SELECT data_json FROM sales_refund_lines WHERE refund_record_id = ? AND status = 'active' ORDER BY created_at, id")
    .all(record.id) as Array<{ data_json: string }>).map((row) => parseObject(row.data_json) as StoredRefundLine);
  return {
    id: record.id,
    postedOrderId: record.postedOrderId,
    status: record.status,
    refundType: record.refundType,
    handler: record.handler,
    notes: record.notes,
    totalReturnQuantity: record.totalReturnQuantity,
    createdBy: record.createdBy,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    submittedAt: record.submittedAt,
    confirmedAt: record.confirmedAt,
    confirmedBy: record.confirmedBy,
    effectSettlementMonths: record.effectSettlementMonths,
    lines: lines.map((line) => ({
      id: line.id,
      postedSalesLineId: line.postedSalesLineId,
      salesUnitId: line.salesUnitId,
      skuCode: line.skuCode,
      settlementMonth: line.settlementMonth,
      returnQuantity: line.returnQuantity,
      ...amountFields(canViewAmounts, { refundAmountCents: line.refundAmountCents })
    })),
    ...amountFields(canViewAmounts, { totalRefundAmountCents: record.totalRefundAmountCents })
  };
}

export function getRefundWorkbenchOrder(db: StagingDatabase, orderId: string, canViewAmounts: boolean) {
  const rows = activePostedLines(db, orderId);
  if (rows.length === 0) {
    const existing = orderExists(db, orderId);
    throw existing
      ? new SalesRefundError('SALES_REFUND_ORDER_NOT_POSTED', 409, '只有已正式入账的销售订单可以登记退款。')
      : new SalesRefundError('SALES_REFUND_ORDER_NOT_FOUND', 404, '未找到销售订单。');
  }
  const order = rows[0]!.order;
  const confirmed = confirmedByLine(db, orderId);
  const lines = rows.map(({ line }) => {
    const originalAmountCents = lineAmount(line);
    const effect = confirmed.get(line.id) ?? { amountCents: 0, returnQuantity: 0 };
    return {
      id: line.id,
      salesUnitId: line.salesUnitId,
      skuCode: line.sourceSkuCode || line.salesUnitId,
      quantity: line.quantity,
      settlementMonth: line.settlementMonth,
      expressNo: line.expressNo ?? '',
      warehouseId: line.warehouseId ?? '',
      confirmedReturnQuantity: effect.returnQuantity,
      remainingReturnQuantity: Math.max(0, line.quantity - effect.returnQuantity),
      ...amountFields(canViewAmounts, {
        originalAmountCents,
        confirmedRefundAmountCents: effect.amountCents,
        remainingRefundAmountCents: Math.max(0, originalAmountCents - effect.amountCents)
      })
    };
  });
  const originalAmountCents = rows.reduce((sum, row) => sum + lineAmount(row.line), 0);
  const confirmedRefundAmountCents = Array.from(confirmed.values()).reduce((sum, value) => sum + value.amountCents, 0);
  const records = refundRecordsForOrder(db, orderId).map((record) => publicRefundRecord(db, record, canViewAmounts));
  return {
    id: order.id,
    platform: order.platform,
    shopId: order.shopId,
    shopName: order.shopName ?? '',
    orderNo: order.orderNo,
    settlementMonth: order.settlementMonth ?? rows[0]!.line.settlementMonth,
    orderDate: order.paidDate ?? order.postedAt?.slice(0, 10) ?? order.createdAt?.slice(0, 10) ?? '',
    refundStatus: orderRefundStatus(refundRecordsForOrder(db, orderId)),
    refundableLineIds: lines.map((line) => line.id),
    lines,
    refundRecords: records,
    ...amountFields(canViewAmounts, {
      originalAmountCents,
      confirmedRefundAmountCents,
      remainingRefundAmountCents: Math.max(0, originalAmountCents - confirmedRefundAmountCents)
    })
  };
}

interface RefundLineInput {
  postedSalesLineId: string;
  refundAmountCents: number;
  returnQuantity: number;
}

interface RefundDraftInput {
  postedOrderId: string;
  refundType: RefundType;
  handler: string;
  notes: string;
  lines: RefundLineInput[];
}

function validateDraftInput(db: StagingDatabase, raw: unknown, existingOrderId?: string): RefundDraftInput {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const postedOrderId = existingOrderId ?? (text(input.postedOrderId) || text(input.orderId));
  if (!postedOrderId) throw new SalesRefundError('SALES_REFUND_ORDER_REQUIRED', 400, '请选择已入账销售订单。');
  if (existingOrderId && input.postedOrderId !== undefined && text(input.postedOrderId) !== existingOrderId) {
    throw new SalesRefundError('SALES_REFUND_ORDER_IMMUTABLE', 409, '退款草稿不能改绑其他销售订单。');
  }
  const existing = orderExists(db, postedOrderId);
  if (!existing) throw new SalesRefundError('SALES_REFUND_ORDER_NOT_FOUND', 404, '未找到销售订单。');
  const posted = activePostedLines(db, postedOrderId);
  if (posted.length === 0) throw new SalesRefundError('SALES_REFUND_ORDER_NOT_POSTED', 409, '只有已正式入账的销售订单可以登记退款。');
  const refundType = text(input.refundType);
  if (refundType !== 'refund_only' && refundType !== 'return_refund') {
    throw new SalesRefundError('SALES_REFUND_TYPE_INVALID', 422, '退款类型必须是仅退款或退货退款。');
  }
  const handler = text(input.handler);
  if (!handler) throw new SalesRefundError('SALES_REFUND_HANDLER_REQUIRED', 422, '经办人不能为空。');
  if (handler.length > 100) throw new SalesRefundError('SALES_REFUND_HANDLER_INVALID', 422, '经办人不能超过 100 个字符。');
  const notes = text(input.notes);
  if (notes.length > 2000) throw new SalesRefundError('SALES_REFUND_NOTES_INVALID', 422, '备注不能超过 2000 个字符。');
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new SalesRefundError('SALES_REFUND_LINES_REQUIRED', 422, '请至少选择一条销售明细。');
  }
  const postedById = new Map(posted.map(({ line }) => [line.id, line]));
  const seen = new Set<string>();
  const lines = input.lines.map((rawLine) => {
    const source = rawLine && typeof rawLine === 'object' && !Array.isArray(rawLine) ? rawLine as Record<string, unknown> : {};
    const postedSalesLineId = text(source.postedSalesLineId);
    const postedLine = postedById.get(postedSalesLineId);
    if (!postedLine) throw new SalesRefundError('SALES_REFUND_LINE_NOT_REFUNDABLE', 422, '所选销售明细不属于该已入账订单。');
    if (seen.has(postedSalesLineId)) throw new SalesRefundError('SALES_REFUND_LINE_DUPLICATE', 422, '同一销售明细不能重复选择。');
    seen.add(postedSalesLineId);
    let refundAmountCents: number;
    let returnQuantity: number;
    try {
      refundAmountCents = moneyCents(source.refundAmountCents, '实际退款金额');
      returnQuantity = assertNonNegativeQuantity(source.returnQuantity ?? 0, '退货数量');
    } catch (error) {
      throw new SalesRefundError('SALES_REFUND_LINE_INVALID', 422, error instanceof Error ? error.message : '退款明细格式不正确。');
    }
    if (refundAmountCents < 0) throw new SalesRefundError('SALES_REFUND_AMOUNT_NEGATIVE', 422, '实际退款金额不能为负数。');
    if (returnQuantity > postedLine.quantity) throw new SalesRefundError('SALES_REFUND_QUANTITY_EXCEEDED', 422, '退货数量不能超过原销售数量。');
    if (refundType === 'refund_only' && returnQuantity !== 0) throw new SalesRefundError('SALES_REFUND_ONLY_QUANTITY_INVALID', 422, '仅退款的退货数量必须为零。');
    if (refundType === 'return_refund' && returnQuantity <= 0) throw new SalesRefundError('SALES_RETURN_QUANTITY_REQUIRED', 422, '退货退款必须填写大于零的退货数量。');
    return { postedSalesLineId, refundAmountCents, returnQuantity };
  });
  if (lines.reduce((sum, line) => sum + line.refundAmountCents, 0) <= 0) {
    throw new SalesRefundError('SALES_REFUND_AMOUNT_REQUIRED', 422, '实际退款金额合计必须大于零。');
  }
  return { postedOrderId, refundType, handler, notes, lines };
}

function loadRefundRecord(db: StagingDatabase, id: string) {
  const row = db.database.prepare('SELECT status, data_json FROM sales_refund_records WHERE id = ?').get(id) as { status: string; data_json: string } | undefined;
  if (!row) throw new SalesRefundError('SALES_REFUND_RECORD_NOT_FOUND', 404, '退款记录不存在。');
  return { ...parseObject(row.data_json), status: row.status } as StoredRefundRecord;
}

type RefundEventType = 'created' | 'updated' | 'submitted' | 'confirmed';

function appendRefundEvent(
  db: StagingDatabase,
  record: StoredRefundRecord,
  eventType: RefundEventType,
  actor: RefundActor,
  at: string,
  effects?: Array<{ postedSalesLineId: string; salesUnitId: string; settlementMonth: string; refundAmountCents: number; returnQuantity: number }>
) {
  const id = `SRE-${randomUUID()}`;
  const effectsBySettlementMonth = effects ? Object.fromEntries(Array.from(new Set(effects.map((effect) => effect.settlementMonth))).sort()
    .map((month) => [month, effects.filter((effect) => effect.settlementMonth === month)])) : undefined;
  const data = {
    id,
    refundRecordId: record.id,
    eventType,
    fromStatus: eventType === 'submitted' ? 'draft' : eventType === 'confirmed' ? 'pending' : record.status,
    toStatus: record.status,
    postedOrderId: record.postedOrderId,
    lineIds: (db.database.prepare("SELECT posted_sales_line_id FROM sales_refund_lines WHERE refund_record_id = ? AND status = 'active' ORDER BY posted_sales_line_id")
      .all(record.id) as Array<{ posted_sales_line_id: string }>).map((row) => row.posted_sales_line_id),
    actorId: actor.id,
    actorName: actor.name,
    ...(effects ? { effects, effectsBySettlementMonth } : {}),
    at
  };
  db.database.prepare(`INSERT INTO sales_refund_events
    (id, refund_record_id, event_type, status, data_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, record.id, eventType, record.status, JSON.stringify(data), at, at);
}

function replaceDraftLines(db: StagingDatabase, recordId: string, input: RefundDraftInput, at: string) {
  const priorRows = db.database.prepare("SELECT id, data_json FROM sales_refund_lines WHERE refund_record_id = ? AND status = 'active'")
    .all(recordId) as Array<{ id: string; data_json: string }>;
  const archive = db.database.prepare("UPDATE sales_refund_lines SET status = 'archived', data_json = ?, updated_at = ? WHERE id = ? AND status = 'active'");
  for (const prior of priorRows) {
    archive.run(JSON.stringify({ ...parseObject(prior.data_json), status: 'archived', archivedAt: at }), at, prior.id);
  }
  const posted = new Map(activePostedLines(db, input.postedOrderId).map(({ line }) => [line.id, line]));
  const insert = db.database.prepare(`INSERT INTO sales_refund_lines
    (id, refund_record_id, posted_sales_line_id, status, data_json, created_at, updated_at)
    VALUES (?, ?, ?, 'active', ?, ?, ?)`);
  for (const line of input.lines) {
    const source = posted.get(line.postedSalesLineId)!;
    const id = `SRL-${randomUUID()}`;
    const stored: StoredRefundLine = {
      id,
      refundRecordId: recordId,
      postedSalesLineId: line.postedSalesLineId,
      salesUnitId: source.salesUnitId,
      skuCode: source.sourceSkuCode || source.salesUnitId,
      settlementMonth: source.settlementMonth,
      refundAmountCents: line.refundAmountCents,
      returnQuantity: line.returnQuantity,
      status: 'active',
      createdAt: at,
      updatedAt: at
    };
    insert.run(id, recordId, line.postedSalesLineId, JSON.stringify(stored), at, at);
  }
}

function auditRefund(db: StagingDatabase, actor: RefundActor, action: string, record: StoredRefundRecord) {
  insertAuditLog(db, actor.name, action, `退款记录 ${record.id}`, {
    refundRecordId: record.id,
    postedOrderId: record.postedOrderId,
    status: record.status,
    refundType: record.refundType,
    handler: record.handler,
    lineCount: (db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_lines WHERE refund_record_id = ? AND status = 'active'").get(record.id) as { count: number }).count,
    actorId: actor.id
  });
}

export function createRefundDraft(db: StagingDatabase, raw: unknown, actor: RefundActor) {
  const input = validateDraftInput(db, raw);
  const id = `SRR-${randomUUID()}`;
  const at = new Date().toISOString();
  const record: StoredRefundRecord = {
    id,
    postedOrderId: input.postedOrderId,
    status: 'draft',
    refundType: input.refundType,
    handler: input.handler,
    notes: input.notes,
    totalRefundAmountCents: input.lines.reduce((sum, line) => sum + line.refundAmountCents, 0),
    totalReturnQuantity: input.lines.reduce((sum, line) => sum + line.returnQuantity, 0),
    createdBy: actor.name,
    createdById: actor.id,
    createdAt: at,
    updatedBy: actor.name,
    updatedById: actor.id,
    updatedAt: at
  };
  db.database.exec('BEGIN IMMEDIATE');
  try {
    db.database.prepare(`INSERT INTO sales_refund_records
      (id, posted_order_id, status, data_json, created_at, updated_at)
      VALUES (?, ?, 'draft', ?, ?, ?)`).run(id, input.postedOrderId, JSON.stringify(record), at, at);
    replaceDraftLines(db, id, input, at);
    appendRefundEvent(db, record, 'created', actor, at);
    auditRefund(db, actor, '创建销售退款草稿', record);
    db.database.exec('COMMIT');
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
  return publicRefundRecord(db, record, true);
}

export function updateRefundDraft(db: StagingDatabase, id: string, raw: unknown, actor: RefundActor) {
  const current = loadRefundRecord(db, id);
  if (current.status !== 'draft') throw new SalesRefundError('SALES_REFUND_RECORD_NOT_EDITABLE', 409, '只有草稿退款可以修改。');
  const input = validateDraftInput(db, raw, current.postedOrderId);
  const at = new Date().toISOString();
  const record: StoredRefundRecord = {
    ...current,
    refundType: input.refundType,
    handler: input.handler,
    notes: input.notes,
    totalRefundAmountCents: input.lines.reduce((sum, line) => sum + line.refundAmountCents, 0),
    totalReturnQuantity: input.lines.reduce((sum, line) => sum + line.returnQuantity, 0),
    updatedBy: actor.name,
    updatedById: actor.id,
    updatedAt: at
  };
  db.database.exec('BEGIN IMMEDIATE');
  try {
    replaceDraftLines(db, id, input, at);
    db.database.prepare("UPDATE sales_refund_records SET data_json = ?, updated_at = ? WHERE id = ? AND status = 'draft'")
      .run(JSON.stringify(record), at, id);
    appendRefundEvent(db, record, 'updated', actor, at);
    auditRefund(db, actor, '更新销售退款草稿', record);
    db.database.exec('COMMIT');
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
  return publicRefundRecord(db, record, true);
}

export function submitRefundDraft(db: StagingDatabase, id: string, actor: RefundActor) {
  const current = loadRefundRecord(db, id);
  if (current.status !== 'draft') throw new SalesRefundError('SALES_REFUND_RECORD_NOT_SUBMITTABLE', 409, '只有草稿退款可以提交待核实。');
  const activeLineCount = (db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_lines WHERE refund_record_id = ? AND status = 'active'").get(id) as { count: number }).count;
  if (activeLineCount === 0) throw new SalesRefundError('SALES_REFUND_LINES_REQUIRED', 422, '请至少选择一条销售明细。');
  const at = new Date().toISOString();
  const record: StoredRefundRecord = {
    ...current,
    status: 'pending',
    submittedAt: at,
    submittedBy: actor.name,
    submittedById: actor.id,
    updatedBy: actor.name,
    updatedById: actor.id,
    updatedAt: at
  };
  db.database.exec('BEGIN IMMEDIATE');
  try {
    const changed = db.database.prepare("UPDATE sales_refund_records SET status = 'pending', data_json = ?, updated_at = ? WHERE id = ? AND status = 'draft'")
      .run(JSON.stringify(record), at, id);
    if (Number(changed.changes) !== 1) throw new SalesRefundError('SALES_REFUND_RECORD_NOT_SUBMITTABLE', 409, '退款草稿状态已变化，请刷新后重试。');
    appendRefundEvent(db, record, 'submitted', actor, at);
    auditRefund(db, actor, '提交销售退款待核实', record);
    db.database.exec('COMMIT');
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
  return publicRefundRecord(db, record, true);
}

export function confirmRefundRecord(db: StagingDatabase, id: string, raw: unknown, actor: RefundActor) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  if (input.confirm !== true) {
    throw new SalesRefundError('SALES_REFUND_CONFIRMATION_REQUIRED', 422, '请明确确认本次退款。');
  }
  const at = new Date().toISOString();
  let confirmed!: StoredRefundRecord;
  db.database.exec('BEGIN IMMEDIATE');
  try {
    const current = loadRefundRecord(db, id);
    if (current.status === 'confirmed') {
      confirmed = current;
      db.database.exec('COMMIT');
      return publicRefundRecord(db, confirmed, true);
    }
    if (current.status !== 'pending') {
      throw new SalesRefundError('SALES_REFUND_RECORD_NOT_CONFIRMABLE', 409, '只有待核实退款可以确认。');
    }
    const postedRows = activePostedLines(db, current.postedOrderId);
    if (postedRows.length === 0) {
      throw new SalesRefundError('SALES_REFUND_ORDER_NOT_POSTED', 409, '原销售订单已不再处于可退款的正式入账状态。');
    }
    const postedById = new Map(postedRows.map(({ line }) => [line.id, line]));
    const storedLines = (db.database.prepare(
      "SELECT posted_sales_line_id, data_json FROM sales_refund_lines WHERE refund_record_id = ? AND status = 'active' ORDER BY created_at, id"
    ).all(id) as Array<{ posted_sales_line_id: string; data_json: string }>).map((row) => ({
      postedSalesLineId: row.posted_sales_line_id,
      line: parseObject(row.data_json) as StoredRefundLine
    }));
    if (storedLines.length === 0) {
      throw new SalesRefundError('SALES_REFUND_LINES_REQUIRED', 422, '退款记录没有可确认的销售明细。');
    }
    const confirmedEffects = confirmedByLine(db, current.postedOrderId);
    const effects = storedLines.map(({ postedSalesLineId, line }) => {
      const posted = postedById.get(postedSalesLineId);
      if (!posted || line.postedSalesLineId !== postedSalesLineId) {
        throw new SalesRefundError('SALES_REFUND_LINE_NOT_REFUNDABLE', 409, '退款明细对应的原销售明细已变化，请重新核对。');
      }
      let refundAmountCents: number;
      let returnQuantity: number;
      try {
        refundAmountCents = moneyCents(line.refundAmountCents, '实际退款金额');
        returnQuantity = assertNonNegativeQuantity(line.returnQuantity, '退货数量');
      } catch (error) {
        throw new SalesRefundError('SALES_REFUND_LINE_INVALID', 422, error instanceof Error ? error.message : '退款明细格式不正确。');
      }
      if (refundAmountCents < 0) {
        throw new SalesRefundError('SALES_REFUND_AMOUNT_NEGATIVE', 422, '实际退款金额不能为负数。');
      }
      if (current.refundType === 'refund_only' && returnQuantity !== 0) {
        throw new SalesRefundError('SALES_REFUND_ONLY_QUANTITY_INVALID', 422, '仅退款的退货数量必须为零。');
      }
      if (current.refundType === 'return_refund' && returnQuantity <= 0) {
        throw new SalesRefundError('SALES_RETURN_QUANTITY_REQUIRED', 422, '退货退款必须填写大于零的退货数量。');
      }
      const prior = confirmedEffects.get(postedSalesLineId) ?? { amountCents: 0, returnQuantity: 0 };
      const originalAmountCents = lineAmount(posted);
      const cumulativeAmount = checkedCentsSum([prior.amountCents, refundAmountCents], '累计确认退款金额');
      if (cumulativeAmount > originalAmountCents) {
        throw new SalesRefundError('SALES_REFUND_AMOUNT_EXCEEDED', 409, `销售明细 ${line.skuCode || postedSalesLineId} 的累计确认退款不能超过原销售金额。`);
      }
      const cumulativeReturnQuantity = prior.returnQuantity + returnQuantity;
      if (!Number.isFinite(cumulativeReturnQuantity)) {
        throw new SalesRefundError('SALES_REFUND_QUANTITY_UNSAFE', 422, '累计退货数量超出安全范围。');
      }
      if (cumulativeReturnQuantity > posted.quantity) {
        throw new SalesRefundError('SALES_REFUND_QUANTITY_EXCEEDED', 409, `销售明细 ${line.skuCode || postedSalesLineId} 的累计退货数量不能超过原销售数量。`);
      }
      return {
        postedSalesLineId,
        salesUnitId: posted.salesUnitId,
        settlementMonth: posted.settlementMonth,
        refundAmountCents,
        returnQuantity
      };
    });
    const totalRefundAmountCents = checkedCentsSum(effects.map((effect) => effect.refundAmountCents), '实际退款金额合计');
    if (totalRefundAmountCents <= 0) {
      throw new SalesRefundError('SALES_REFUND_AMOUNT_REQUIRED', 422, '实际退款金额合计必须大于零。');
    }
    const totalReturnQuantity = effects.reduce((sum, effect) => sum + effect.returnQuantity, 0);
    if (!Number.isFinite(totalReturnQuantity)) {
      throw new SalesRefundError('SALES_REFUND_QUANTITY_UNSAFE', 422, '退货数量合计超出安全范围。');
    }
    const lockedMonth = Array.from(new Set(effects.map((effect) => effect.settlementMonth))).find((month) => isSettlementMonthLocked(db, month));
    if (lockedMonth) {
      throw new SalesRefundError('SETTLEMENT_MONTH_LOCKED', 409, `结算月份 ${lockedMonth} 已锁账，请使用历史月份退款调整流程。`);
    }
    confirmed = {
      ...current,
      status: 'confirmed',
      totalRefundAmountCents,
      totalReturnQuantity,
      confirmedAt: at,
      confirmedBy: actor.name,
      confirmedById: actor.id,
      effectSettlementMonths: Array.from(new Set(effects.map((effect) => effect.settlementMonth))).sort(),
      updatedBy: actor.name,
      updatedById: actor.id,
      updatedAt: at
    };
    const changed = db.database.prepare(
      "UPDATE sales_refund_records SET status = 'confirmed', data_json = ?, updated_at = ? WHERE id = ? AND status = 'pending'"
    ).run(JSON.stringify(confirmed), at, id);
    if (Number(changed.changes) !== 1) {
      throw new SalesRefundError('SALES_REFUND_RECORD_NOT_CONFIRMABLE', 409, '退款记录状态已变化，请刷新后重试。');
    }
    appendRefundEvent(db, confirmed, 'confirmed', actor, at, effects);
    auditRefund(db, actor, '确认销售退款', confirmed);
    db.database.exec('COMMIT');
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
  return publicRefundRecord(db, confirmed, true);
}
