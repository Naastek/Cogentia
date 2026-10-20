import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import type { StagingDatabase } from '../db/connection.js';
import { getOutboundReportReadiness } from './outboundCoverage.js';

export class SalesAttributionError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, public readonly publicMessage: string) {
    super(publicMessage);
  }
}

function fail(statusCode: number, code: string, message: string): never {
  throw new SalesAttributionError(statusCode, code, message);
}

function month(value: unknown) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(result)) fail(400, 'INVALID_SETTLEMENT_MONTH', '结算月份必须是有效的 YYYY-MM。');
  return result;
}

function normalizedOrderNo(value: unknown) {
  return typeof value === 'string' ? value.normalize('NFKC').trim().toLocaleLowerCase() : '';
}

function orderNumbers(value: unknown) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\n,，;；]+/) : [];
  const seen = new Set<string>();
  return values.flatMap((item) => {
    const display = typeof item === 'string' ? item.trim() : '';
    const normalized = normalizedOrderNo(display);
    if (!normalized || seen.has(normalized)) return [];
    seen.add(normalized);
    return [{ display, normalized }];
  });
}

async function serializeSettlementMonthWrites(db: StagingDatabase, settlementMonth: string) {
  // Serialize writes without treating historical month-close state as a write restriction.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`settlement-month:${settlementMonth}`]);
}

type OrderRow = {
  shop_id: string;
  shop_name: string;
  order_no: string;
  normalized_order_no: string;
  quantity: number;
  first_date: string;
  last_date: string;
  attributed_user_id: string | null;
  attributed_user_name: string | null;
  attributed_user_role: string | null;
  version: number | null;
};

async function monthlyOrders(db: StagingDatabase, settlementMonth: string): Promise<OrderRow[]> {
  const result = await db.query<OrderRow>(`SELECT
      line.shop_id,
      COALESCE(MAX(shop.shop), MAX(line.raw_shop_name), line.shop_id) AS shop_name,
      MAX(line.order_no) AS order_no,
      line.normalized_order_no,
      SUM(line.quantity)::double precision AS quantity,
      MIN(line.outbound_date) AS first_date,
      MAX(line.outbound_date) AS last_date,
      attribution.attributed_user_id,
      attribution.attributed_user_name,
      attribution.attributed_user_role,
      attribution.version
    FROM warehouse_outbound_lines line
    LEFT JOIN platform_shops shop ON shop.id = line.shop_id
    LEFT JOIN sales_order_attributions attribution
      ON attribution.settlement_month = $1
     AND attribution.shop_id = line.shop_id
     AND attribution.normalized_order_no = line.normalized_order_no
     AND attribution.status = 'active'
    WHERE line.status = 'active'
      AND LEFT(line.outbound_date, 7) = $1
      AND line.shop_id IS NOT NULL
      AND line.normalized_order_no IS NOT NULL
      AND line.normalized_order_no <> ''
    GROUP BY line.shop_id, line.normalized_order_no, attribution.attributed_user_id,
      attribution.attributed_user_name, attribution.attributed_user_role, attribution.version
    ORDER BY MAX(line.outbound_date) DESC, MAX(line.order_no)`, [settlementMonth]);
  return result.rows;
}

export async function listSalesAttributionUsers(db: StagingDatabase) {
  const result = await db.query<{ id: string; name: string; role_id: string; role_label: string }>(`SELECT user_account.id, user_account.name, user_account.role_id, role.label AS role_label
    FROM users user_account
    JOIN roles role ON role.id = user_account.role_id
    WHERE user_account.status = '启用'
      AND COALESCE(role.data_json ->> 'status', '启用') = '启用'
    ORDER BY user_account.name, user_account.id`);
  return result.rows.map((row) => ({ id: row.id, name: row.name, roleId: row.role_id, roleLabel: row.role_label }));
}

export async function listSalesAttributions(db: StagingDatabase, settlementMonthInput: unknown) {
  const settlementMonth = month(settlementMonthInput);
  const rows = await monthlyOrders(db, settlementMonth);
  const missingResult = await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM warehouse_outbound_lines
    WHERE status = 'active' AND LEFT(outbound_date, 7) = $1
      AND (order_no IS NULL OR BTRIM(order_no) = '' OR normalized_order_no IS NULL OR normalized_order_no = '')`, [settlementMonth]);
  const assigned = rows.filter((row) => row.attributed_user_id).length;
  const users = new Map<string, { userId: string; userName: string; roleLabel: string; orderCount: number; quantity: number }>();
  rows.filter((row) => row.attributed_user_id).forEach((row) => {
    const userId = row.attributed_user_id!;
    const current = users.get(userId) ?? { userId, userName: row.attributed_user_name ?? userId, roleLabel: row.attributed_user_role ?? '', orderCount: 0, quantity: 0 };
    current.orderCount += 1;
    current.quantity += Number(row.quantity);
    users.set(userId, current);
  });
  return {
    settlementMonth,
    locked: await isSalesMonthLocked(db, settlementMonth),
    summary: { totalOrders: rows.length, assignedOrders: assigned, unassignedOrders: rows.length - assigned, missingOrderNumberLines: missingResult.rows[0]?.count ?? 0 },
    userSummary: Array.from(users.values()).sort((left, right) => right.quantity - left.quantity || left.userName.localeCompare(right.userName, 'zh-Hans-CN')),
    rows: rows.map((row) => ({
      id: `${row.shop_id}:${row.normalized_order_no}`, shopId: row.shop_id, shopName: row.shop_name, orderNo: row.order_no,
      quantity: row.quantity, firstDate: row.first_date, lastDate: row.last_date,
      attributedUserId: row.attributed_user_id, attributedUserName: row.attributed_user_name,
      attributedUserRole: row.attributed_user_role, version: row.version ?? 0
    }))
  };
}

export async function isSalesMonthLocked(db: StagingDatabase, settlementMonth: string) {
  const result = await db.query<{ locked: boolean }>(`SELECT (
    EXISTS(SELECT 1 FROM month_close_batches WHERE settlement_month = $1 AND locked = 1)
    OR EXISTS(SELECT 1 FROM month_close_snapshots WHERE settlement_month = $1 AND snapshot_type = 'month_close' AND locked = 1)
  ) AS locked`, [settlementMonth]);
  return Boolean(result.rows[0]?.locked);
}

async function preview(db: StagingDatabase, settlementMonth: string, targetUserId: string, inputOrders: ReturnType<typeof orderNumbers>) {
  const rows = await monthlyOrders(db, settlementMonth);
  const byNumber = new Map<string, OrderRow[]>();
  rows.forEach((row) => byNumber.set(row.normalized_order_no, [...(byNumber.get(row.normalized_order_no) ?? []), row]));
  return inputOrders.map((input) => {
    const matches = byNumber.get(input.normalized) ?? [];
    if (matches.length === 0) return { orderNo: input.display, status: 'not_found' as const };
    if (matches.length > 1) return { orderNo: input.display, status: 'ambiguous' as const, shopNames: matches.map((row) => row.shop_name) };
    const row = matches[0];
    const status = row.attributed_user_id === targetUserId ? 'unchanged' : row.attributed_user_id ? 'reassign' : 'ready';
    return { orderNo: row.order_no, shopId: row.shop_id, shopName: row.shop_name, quantity: row.quantity, status, currentUserId: row.attributed_user_id, currentUserName: row.attributed_user_name };
  });
}

export async function previewSalesAttributions(db: StagingDatabase, input: Record<string, unknown>) {
  const settlementMonth = month(input.settlementMonth);
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const orders = orderNumbers(input.orderNumbers);
  if (!userId) fail(400, 'TARGET_USER_REQUIRED', '请选择销售归属用户。');
  if (orders.length === 0) fail(400, 'ORDER_NUMBERS_REQUIRED', '请至少输入一个订单号。');
  const user = (await listSalesAttributionUsers(db)).find((candidate) => candidate.id === userId);
  if (!user) fail(404, 'TARGET_USER_NOT_FOUND', '所选用户不存在或已停用。');
  const rows = await preview(db, settlementMonth, userId, orders);
  return { settlementMonth, user, locked: await isSalesMonthLocked(db, settlementMonth), rows, summary: summarizePreview(rows) };
}

function summarizePreview(rows: Array<{ status: string }>) {
  return {
    total: rows.length,
    ready: rows.filter((row) => row.status === 'ready').length,
    reassign: rows.filter((row) => row.status === 'reassign').length,
    unchanged: rows.filter((row) => row.status === 'unchanged').length,
    blocked: rows.filter((row) => row.status === 'not_found' || row.status === 'ambiguous').length
  };
}

export async function assignSalesAttributions(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
  const settlementMonth = month(input.settlementMonth);
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const orders = orderNumbers(input.orderNumbers);
  const changeReason = typeof input.changeReason === 'string' ? input.changeReason.trim() : '';
  if (!userId || orders.length === 0) fail(400, 'INVALID_ASSIGNMENT', '请选择用户并至少输入一个订单号。');
  return db.transaction(async () => {
    await serializeSettlementMonthWrites(db, settlementMonth);
    const user = (await listSalesAttributionUsers(db)).find((candidate) => candidate.id === userId);
    if (!user) fail(404, 'TARGET_USER_NOT_FOUND', '所选用户不存在或已停用。');
    const rows = await preview(db, settlementMonth, userId, orders);
    const summary = summarizePreview(rows);
    if (summary.blocked > 0) fail(422, 'ORDER_MATCH_FAILED', '存在未找到或跨店铺重复的订单，请处理后再确认。');
    if (summary.reassign > 0 && !changeReason) fail(400, 'CHANGE_REASON_REQUIRED', '改派已有销售归属时必须填写原因。');
    let changed = 0;
    for (const row of rows) {
      if (row.status === 'unchanged' || !('shopId' in row)) continue;
      const existing = await db.query<{ id: string; version: number; attributed_user_id: string; attributed_user_name: string }>(`SELECT id, version, attributed_user_id, attributed_user_name FROM sales_order_attributions
        WHERE settlement_month = $1 AND shop_id = $2 AND normalized_order_no = $3 FOR UPDATE`, [settlementMonth, row.shopId, normalizedOrderNo(row.orderNo)]);
      const version = (existing.rows[0]?.version ?? 0) + 1;
      const attributionId = existing.rows[0]?.id ?? `ATTR-${randomUUID()}`;
      const payload = { settlementMonth, shopId: row.shopId, orderNo: row.orderNo, fromUserId: existing.rows[0]?.attributed_user_id ?? null, fromUserName: existing.rows[0]?.attributed_user_name ?? null, toUser: user, version, changeReason: changeReason || null, assignedBy: operator };
      await db.query(`INSERT INTO sales_order_attributions
        (id, settlement_month, shop_id, normalized_order_no, display_order_no, attributed_user_id, attributed_user_name,
         attributed_user_role, version, status, change_reason, assigned_by, data_json)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active',$10,$11,$12)
        ON CONFLICT (settlement_month, shop_id, normalized_order_no) DO UPDATE SET
          display_order_no = EXCLUDED.display_order_no, attributed_user_id = EXCLUDED.attributed_user_id,
          attributed_user_name = EXCLUDED.attributed_user_name, attributed_user_role = EXCLUDED.attributed_user_role,
          version = EXCLUDED.version, status = 'active', change_reason = EXCLUDED.change_reason,
          assigned_by = EXCLUDED.assigned_by, assigned_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP,
          data_json = EXCLUDED.data_json`, [attributionId, settlementMonth, row.shopId, normalizedOrderNo(row.orderNo), row.orderNo, user.id, user.name, user.roleLabel, version, changeReason || null, operator, JSON.stringify(payload)]);
      await db.query(`INSERT INTO sales_order_attribution_revisions
        (id, attribution_id, settlement_month, shop_id, normalized_order_no, display_order_no, version,
         from_user_id, from_user_name, to_user_id, to_user_name, to_user_role, change_reason, changed_by, data_json)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [`ATTR-REV-${randomUUID()}`, attributionId, settlementMonth, row.shopId, normalizedOrderNo(row.orderNo), row.orderNo, version,
          existing.rows[0]?.attributed_user_id ?? null, existing.rows[0]?.attributed_user_name ?? null, user.id, user.name, user.roleLabel,
          changeReason || null, operator, JSON.stringify(payload)]);
      changed += 1;
    }
    await insertAuditLog(db, operator, '批量设置销售归属', `销售归属 ${settlementMonth}`, { settlementMonth, targetUserId: user.id, orderCount: rows.length, changed, changeReason: changeReason || null });
    return { settlementMonth, user, changed, unchanged: summary.unchanged };
  });
}

export async function getSalesMonthClosePreflight(db: StagingDatabase, settlementMonthInput: unknown) {
  const settlementMonth = month(settlementMonthInput);
  const dateFrom = `${settlementMonth}-01`;
  const monthEnd = new Date(`${dateFrom}T00:00:00.000Z`);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  const readiness = await getOutboundReportReadiness(db, dateFrom, monthEnd.toISOString().slice(0, 10));
  const coverage = {
    verified: readiness.coverageVerified,
    status: readiness.coverageVerified ? 'verified_expected_coverage' as const : 'unverified_expected_coverage' as const,
    reasonCodes: [...new Set(readiness.coverageGaps.flatMap(day => day.reasonCodes))],
    reason: readiness.reason
  };
  const warnings = coverage.verified ? [] : [`本月出库覆盖尚未核验：${coverage.reason}月结条件通过不代表本月出库数据齐全。`];
  const attribution = await listSalesAttributions(db, settlementMonth);
  const batches = await db.query<{ confirmed: number; pending: number; latest_posted_at: string | null }>(`SELECT
      COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
      COUNT(*) FILTER (WHERE status <> 'confirmed')::int AS pending,
      MAX(posted_at) FILTER (WHERE status = 'confirmed') AS latest_posted_at
    FROM warehouse_outbound_import_batches
    WHERE settlement_month = $1 OR period_start LIKE $2 OR period_end LIKE $2`, [settlementMonth, `${settlementMonth}%`]);
  const row = batches.rows[0] ?? { confirmed: 0, pending: 0, latest_posted_at: null };
  const blockers = [
    ...(row.confirmed === 0 ? ['本月还没有已确认的销售数据导入'] : []),
    ...(row.pending > 0 ? [`仍有 ${row.pending} 个未确认导入`] : []),
    ...(attribution.summary.missingOrderNumberLines > 0 ? [`有 ${attribution.summary.missingOrderNumberLines} 条销售数据缺少订单号`] : []),
    ...(attribution.summary.unassignedOrders > 0 ? [`仍有 ${attribution.summary.unassignedOrders} 个订单未设置销售归属`] : [])
  ];
  return {
    settlementMonth,
    locked: attribution.locked,
    canClose: blockers.length === 0,
    confirmedImportBatches: row.confirmed,
    pendingImportBatches: row.pending,
    latestConfirmedAt: row.latest_posted_at,
    ...attribution.summary,
    blockers,
    coverage,
    warnings
  };
}
