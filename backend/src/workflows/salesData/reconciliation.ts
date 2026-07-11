import { createHash, randomUUID } from 'node:crypto';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import type { StagingDatabase } from '../../db/connection.js';

export type SalesReconciliationState =
  | 'waiting_platform'
  | 'waiting_outbound'
  | 'amount_short'
  | 'amount_over'
  | 'identity_conflict'
  | 'ready'
  | 'posted';

export interface SalesOrderKey {
  platform: string;
  shopId: string;
  orderNo: string;
}

export interface SalesReconciliationActor {
  id?: string;
  name: string;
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
  amountMasked?: boolean;
  packageCount: number;
  warehouseCount: number;
  packages: string[];
  warehouses: string[];
  postedLineCount: number;
  settlementMonth: string;
  updatedAt: string;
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

function parseObject(value: string) {
  const parsed = JSON.parse(value) as unknown;
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}

function nowIso() {
  return new Date().toISOString();
}

function shopSnapshot(db: StagingDatabase, shopId: string) {
  const row = db.database.prepare(
    "SELECT platform, data_json FROM platform_shops WHERE id = ? AND status <> 'archived' AND status <> '已归档'"
  ).get(shopId) as { platform: string; data_json: string } | undefined;
  if (!row) return undefined;
  const data = parseObject(row.data_json);
  return { platform: row.platform, shopType: text(data.shopType) || 'unclassified' };
}

function platformSources(db: StagingDatabase, key: SalesOrderKey) {
  const normalizedOrderNo = normalizedIdentity(key.orderNo);
  const rows = db.database.prepare(
    `SELECT id, order_no, normalized_order_no, source_version, status, data_json
     FROM platform_orders
     WHERE platform = ? AND shop_id = ?
       AND (normalized_order_no = ? OR normalized_order_no IS NULL)
     ORDER BY source_version DESC, created_at DESC, id DESC`
  ).all(key.platform, key.shopId, normalizedOrderNo) as Array<{
    id: string;
    order_no: string;
    normalized_order_no: string | null;
    source_version: number;
    status: string;
    data_json: string;
  }>;
  const matching = rows.filter((row) => normalizedIdentity(row.order_no) === normalizedIdentity(key.orderNo));
  const exactIdentities = new Set(matching.map((row) => text(row.order_no)));
  const latest = matching[0];
  if (!latest) return { source: undefined, identityConflict: false };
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
    identityConflict: exactIdentities.size > 1 || latest.status !== 'active' || amountCents === undefined || amountCents < 0
  };
}

function outboundSources(db: StagingDatabase, key: SalesOrderKey) {
  const normalizedOrderNo = normalizedIdentity(key.orderNo);
  const rows = db.database.prepare(
    `SELECT line.id, line.batch_id, line.warehouse_id, warehouse.name AS warehouse_name,
            line.shop_id, line.sales_unit_id, line.source_sku_code, line.quantity,
            line.outbound_date, line.order_no, line.normalized_order_no, line.express_no, line.data_json
     FROM warehouse_outbound_lines AS line
     LEFT JOIN warehouses AS warehouse ON warehouse.id = line.warehouse_id
     WHERE line.status = 'active' AND line.order_no IS NOT NULL AND line.shop_id = ?
       AND (line.normalized_order_no = ? OR line.normalized_order_no IS NULL)`
  ).all(key.shopId, normalizedOrderNo) as Array<{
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
  for (const row of rows) {
    if (
      !row.shopId || !row.salesUnitId || !row.expressNo || !row.orderNo ||
      !Number.isFinite(row.quantity) || row.quantity < 0 || row.sourceAmountCents === null || row.sourceAmountCents < 0 ||
      (row.amountGranularity !== 'line' && row.amountGranularity !== 'package') ||
      !row.sourceAmountField
    ) {
      identityConflict = true;
      continue;
    }
    if (row.amountGranularity === 'line') {
      const nextAmount: number | undefined = amountCents === null ? undefined : checkedAdd(amountCents, row.sourceAmountCents);
      if (nextAmount === undefined) {
        amountCents = null;
        identityConflict = true;
      } else {
        amountCents = nextAmount;
      }
      continue;
    }
    const packageKey = [row.shopId, normalizedIdentity(row.orderNo), normalizedIdentity(row.expressNo)].join('\u001f');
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
  return { amountCents, identityConflict };
}

function sourceFingerprint(platform: PlatformSource | undefined, outbound: OutboundSource[]) {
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
    }))
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function latestStored(db: StagingDatabase, key: SalesOrderKey) {
  const rows = db.database.prepare(
    `SELECT data_json FROM staged_sales_orders
     WHERE platform = ? AND shop_id = ?
       AND (normalized_order_no = ? OR normalized_order_no IS NULL)
     ORDER BY version_no DESC, created_at DESC, id DESC`
  ).all(key.platform, key.shopId, normalizedIdentity(key.orderNo)) as Array<{ data_json: string }>;
  const matching = rows.map((row) => parseObject(row.data_json) as StoredReconciliation)
    .find((row) => normalizedIdentity(row.orderNo) === normalizedIdentity(key.orderNo));
  return matching;
}

function storedForFingerprint(db: StagingDatabase, key: SalesOrderKey, fingerprint: string) {
  const rows = db.database.prepare(
    `SELECT data_json FROM staged_sales_orders
     WHERE platform = ? AND shop_id = ? AND normalized_order_no = ? AND source_fingerprint = ?
     ORDER BY version_no DESC, created_at DESC, id DESC`
  ).all(key.platform, key.shopId, normalizedIdentity(key.orderNo), fingerprint) as Array<{ data_json: string }>;
  return rows.map((row) => parseObject(row.data_json) as StoredReconciliation)
    .find((row) => row.status === 'posted') ?? rows.map((row) => parseObject(row.data_json) as StoredReconciliation)[0];
}

function safePackageLabel(value: string) {
  const normalized = text(value);
  const suffix = normalized.slice(-4);
  return `包裹 · ${normalized.length > 4 ? `***${suffix}` : normalized}`;
}

function publicOrder(stored: StoredReconciliation, canViewAmounts = true): SalesReconciliationOrder {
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
    ...(!canViewAmounts ? { amountMasked: true } : {}),
    packageCount: stored.packageCount,
    warehouseCount: stored.warehouseCount,
    packages: stored.packages.map(safePackageLabel),
    warehouses: stored.warehouses,
    postedLineCount: stored.postedLineCount,
    settlementMonth: stored.settlementMonth,
    updatedAt: stored.updatedAt
  };
}

function nextVersion(db: StagingDatabase, key: SalesOrderKey) {
  const rows = db.database.prepare(
    `SELECT order_no, normalized_order_no, version_no FROM staged_sales_orders
     WHERE platform = ? AND shop_id = ? AND (normalized_order_no = ? OR normalized_order_no IS NULL)`
  ).all(key.platform, key.shopId, normalizedIdentity(key.orderNo)) as Array<{ order_no: string; normalized_order_no: string | null; version_no: number }>;
  const version = rows
    .filter((row) => normalizedIdentity(row.order_no) === normalizedIdentity(key.orderNo))
    .reduce((maximum, row) => Math.max(maximum, row.version_no), 0);
  return version + 1;
}

export function reconcileSalesOrder(
  db: StagingDatabase,
  key: SalesOrderKey,
  actor: SalesReconciliationActor
): SalesReconciliationOrder {
  db.database.exec('BEGIN IMMEDIATE');
  try {
    const normalizedKey = { platform: text(key.platform), shopId: text(key.shopId), orderNo: text(key.orderNo) };
    const normalizedOrderNo = normalizedIdentity(normalizedKey.orderNo);
    const shop = shopSnapshot(db, normalizedKey.shopId);
    const platformLookup = platformSources(db, normalizedKey);
    const outboundLookup = outboundSources(db, normalizedKey);
    const aggregate = outboundAggregate(outboundLookup.rows);
    const platform = platformLookup.source;
    const outbound = outboundLookup.rows;
    const fingerprint = sourceFingerprint(platform, outbound);
    const existingLatest = latestStored(db, normalizedKey);
    if (existingLatest?.sourceFingerprint === fingerprint) {
      db.database.exec('COMMIT');
      return publicOrder(existingLatest);
    }
    const existingFingerprint = storedForFingerprint(db, normalizedKey, fingerprint);
    if (existingFingerprint) {
      db.database.exec('COMMIT');
      return publicOrder(existingFingerprint);
    }

    const packages = Array.from(new Set(outbound.map((row) => row.expressNo).filter(Boolean))).sort();
    const warehouseIdentities = new Map(outbound.map((row) => [row.warehouseId, row.warehouseName]));
    const warehouses = Array.from(warehouseIdentities.values()).sort();
    const warehouseAmountCents = outbound.length > 0 ? aggregate.amountCents : null;
    const platformAmountCents = platform?.amountCents ?? null;
    const differenceCents = platformAmountCents === null || warehouseAmountCents === null ? null : warehouseAmountCents - platformAmountCents;
    const hasIdentityConflict =
      !shop || shop.platform !== normalizedKey.platform || shop.shopType !== 'self_operated' ||
      platformLookup.identityConflict || outboundLookup.identityConflict || aggregate.identityConflict;
    let calculatedStatus: SalesReconciliationState;
    if (hasIdentityConflict) calculatedStatus = 'identity_conflict';
    else if (!platform) calculatedStatus = 'waiting_platform';
    else if (outbound.length === 0) calculatedStatus = 'waiting_outbound';
    else if (differenceCents! < 0) calculatedStatus = 'amount_short';
    else if (differenceCents! > 0) calculatedStatus = 'amount_over';
    else calculatedStatus = 'ready';

    const firstVersion = nextVersion(db, normalizedKey);
    const updatedAt = nowIso();
    const baseStored = {
      ...normalizedKey,
      platformAmountCents,
      warehouseAmountCents,
      differenceCents,
      packageCount: packages.length,
      warehouseCount: warehouseIdentities.size,
      packages,
      warehouses,
      settlementMonth: platform?.settlementMonth || outbound.map((row) => row.outboundDate.slice(0, 7)).sort()[0] || '',
      updatedAt,
      sourceFingerprint: fingerprint,
      ...(platform ? { platformOrderSourceId: platform.id } : {}),
      sourceOutboundLineIds: outbound.map((row) => row.id).sort(),
      shopTypeSnapshot: shop?.shopType ?? 'missing'
    };
    const insertStage = db.database.prepare(
      `INSERT INTO staged_sales_orders
       (id, platform, shop_id, order_no, normalized_order_no, source_fingerprint, version_no, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertStored = (stored: StoredReconciliation) => insertStage.run(
      stored.id,
      stored.platform,
      stored.shopId,
      stored.orderNo,
      normalizedOrderNo,
      fingerprint,
      stored.version,
      stored.status,
      JSON.stringify(stored)
    );

    let finalStored: StoredReconciliation;
    let readyId: string | undefined;
    if (calculatedStatus === 'ready') {
      readyId = `SSO-${randomUUID()}`;
      const readyStored: StoredReconciliation = {
        id: readyId,
        ...baseStored,
        version: firstVersion,
        status: 'ready',
        postedLineCount: 0,
        readyAt: updatedAt
      };
      insertStored(readyStored);
      finalStored = {
        id: `SSO-${randomUUID()}`,
        ...baseStored,
        version: firstVersion + 1,
        status: 'posted',
        postedLineCount: outbound.length,
        readyAt: updatedAt,
        postedAt: updatedAt,
        postedBy: actor.name
      };
      insertStored(finalStored);
      const insertLine = db.database.prepare(
        `INSERT INTO posted_sales_lines
         (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json)
         VALUES (?, ?, ?, ?, 1, 'active', ?)`
      );
      for (const row of outbound) {
        const lineId = `PSL-${randomUUID()}`;
        insertLine.run(lineId, finalStored.id, row.salesUnitId, finalStored.settlementMonth, JSON.stringify({
          id: lineId,
          stagedOrderId: finalStored.id,
          platform: finalStored.platform,
          shopId: finalStored.shopId,
          orderNo: finalStored.orderNo,
          shopTypeSnapshot: 'self_operated',
          salesUnitId: row.salesUnitId,
          sourceSkuCode: row.sourceSkuCode,
          quantity: row.quantity,
          sourceOutboundLineId: row.id,
          sourceOutboundBatchId: row.batchId,
          warehouseId: row.warehouseId,
          expressNo: row.expressNo,
          sourceAmountCents: row.amountGranularity === 'line' ? row.sourceAmountCents : null,
          packageAmountCents: row.amountGranularity === 'package' ? row.sourceAmountCents : null,
          amountGranularity: row.amountGranularity,
          sourceAmountField: row.sourceAmountField,
          warehouseSalesRuleId: row.warehouseSalesRuleId,
          platformOrderSourceId: platform?.id,
          settlementMonth: finalStored.settlementMonth,
          status: 'active',
          createdAt: updatedAt
        }));
      }
    } else {
      finalStored = {
        id: `SSO-${randomUUID()}`,
        ...baseStored,
        version: firstVersion,
        status: calculatedStatus,
        postedLineCount: 0
      };
      insertStored(finalStored);
    }
    insertAuditLog(db, actor.name, finalStored.status === 'posted' ? '确认自营销售入账' : '自动对账销售订单', `销售订单 ${finalStored.orderNo}`, {
      stagedOrderId: finalStored.id,
      readyStageId: readyId,
      platform: finalStored.platform,
      shopId: finalStored.shopId,
      orderNo: finalStored.orderNo,
      status: finalStored.status,
      sourceOutboundLines: outbound.length,
      packages: packages.length,
      warehouses: warehouses.length,
      actorId: actor.id
    });
    db.database.exec('COMMIT');
    return publicOrder(finalStored);
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
}

export function reconcileOutboundBatch(db: StagingDatabase, batchId: string, actor: SalesReconciliationActor) {
  const rows = db.database.prepare(
    `SELECT DISTINCT line.shop_id, line.order_no, shop.platform
     FROM warehouse_outbound_lines AS line
     JOIN platform_shops AS shop ON shop.id = line.shop_id
     WHERE line.batch_id = ? AND line.status = 'active' AND line.shop_id IS NOT NULL AND line.order_no IS NOT NULL
     ORDER BY shop.platform, line.shop_id, line.order_no`
  ).all(batchId) as Array<{ shop_id: string; order_no: string; platform: string }>;
  return rows.map((row) => reconcileSalesOrder(db, { platform: row.platform, shopId: row.shop_id, orderNo: row.order_no }, actor));
}

export function reconcilePlatformOrderBatch(
  db: StagingDatabase,
  input: { platform: string; shopId: string; orderNos: string[] },
  actor: SalesReconciliationActor
) {
  return Array.from(new Set(input.orderNos.map(text).filter(Boolean))).sort()
    .map((orderNo) => reconcileSalesOrder(db, { platform: input.platform, shopId: input.shopId, orderNo }, actor));
}

export function listSalesReconciliationOrders(db: StagingDatabase, canViewAmounts: boolean) {
  const rows = db.database.prepare(
    `SELECT data_json
     FROM staged_sales_orders
     ORDER BY version_no DESC, updated_at DESC, id DESC`
  ).all() as Array<{ data_json: string }>;
  const latest = new Map<string, StoredReconciliation>();
  for (const row of rows) {
    const stored = parseObject(row.data_json) as StoredReconciliation;
    const identity = [stored.platform, stored.shopId, normalizedIdentity(stored.orderNo)].join('\u001f');
    if (!latest.has(identity)) latest.set(identity, stored);
  }
  return Array.from(latest.values())
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id))
    .map((stored) => publicOrder(stored, canViewAmounts));
}

export function listSalesReconciliationHistory(db: StagingDatabase, canViewAmounts: boolean) {
  const rows = db.database.prepare(
    `SELECT data_json
     FROM staged_sales_orders
     ORDER BY version_no DESC, updated_at DESC, id DESC`
  ).all() as Array<{ data_json: string }>;
  return rows.map((row) => publicOrder(parseObject(row.data_json) as StoredReconciliation, canViewAmounts));
}
