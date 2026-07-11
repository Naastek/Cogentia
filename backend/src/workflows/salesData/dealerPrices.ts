import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import type { StagingDatabase } from '../../db/connection.js';
import { moneyCents } from './domain.js';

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

export class DealerPriceError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    public readonly publicMessage: string
  ) {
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
  data_json: string;
  created_at: string;
};

const businessDatePattern = /^\d{4}-\d{2}-\d{2}$/;

function requiredText(value: unknown, code: string, message: string) {
  const result = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  if (!result) throw new DealerPriceError(code, 400, message);
  return result;
}

function businessDate(value: unknown, required = true) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result && !required) return null;
  const parsed = new Date(`${result}T00:00:00Z`);
  if (!businessDatePattern.test(result) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result) {
    throw new DealerPriceError('DEALER_PRICE_INVALID_DATE', 400, '生效日期和结束日期必须是有效的 YYYY-MM-DD 日期。');
  }
  return result;
}

function withTransaction<T>(db: StagingDatabase, work: () => T): T {
  db.database.exec('BEGIN');
  try {
    const result = work();
    db.database.exec('COMMIT');
    return result;
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
}

function publicRecord(row: DealerPriceRow, salesUnit?: { sales_unit_code: string; data_json: string }): DealerPriceRecord {
  const stored = JSON.parse(row.data_json) as Record<string, unknown>;
  const salesUnitData = salesUnit ? (JSON.parse(salesUnit.data_json) as Record<string, unknown>) : {};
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

function loadRecord(db: StagingDatabase, priceId: string) {
  const row = db.database
    .prepare('SELECT id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at FROM dealer_price_versions WHERE id = ?')
    .get(priceId) as DealerPriceRow | undefined;
  if (!row) return undefined;
  const salesUnit = db.database.prepare('SELECT sales_unit_code, data_json FROM sales_units WHERE id = ?').get(row.sales_unit_id) as
    | { sales_unit_code: string; data_json: string }
    | undefined;
  return publicRecord(row, salesUnit);
}

function assertDealerShop(db: StagingDatabase, shopId: string) {
  const row = db.database.prepare('SELECT status, data_json FROM platform_shops WHERE id = ?').get(shopId) as { status: string; data_json: string } | undefined;
  if (!row) throw new DealerPriceError('DEALER_PRICE_SHOP_NOT_FOUND', 404, '店铺不存在。');
  const shop = JSON.parse(row.data_json) as Record<string, unknown>;
  if (row.status === '已归档' || row.status === 'archived') throw new DealerPriceError('DEALER_PRICE_SHOP_ARCHIVED', 409, '已归档店铺不能维护经销商价格。');
  if (shop.shopType !== 'dealer') throw new DealerPriceError('DEALER_PRICE_SHOP_NOT_DEALER', 409, '仅经销商店铺可以维护 SKU 价格。');
}

function activeSalesUnit(db: StagingDatabase, salesUnitId: string) {
  const row = db.database.prepare('SELECT sales_unit_code, status, data_json FROM sales_units WHERE id = ?').get(salesUnitId) as
    | { sales_unit_code: string; status: string; data_json: string }
    | undefined;
  if (!row || row.status !== '启用') throw new DealerPriceError('DEALER_PRICE_SALES_UNIT_INACTIVE', 409, '只能为启用中的正式商品维护经销商价格。');
  const data = JSON.parse(row.data_json) as Record<string, unknown>;
  return { code: row.sales_unit_code, name: String(data.name ?? row.sales_unit_code) };
}

export function listDealerPrices(db: StagingDatabase, shopId: string): DealerPriceRecord[] {
  const rows = db.database
    .prepare(
      `SELECT id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at
       FROM dealer_price_versions
       WHERE shop_id = ?
       ORDER BY version_no DESC, effective_from DESC, id DESC`
    )
    .all(shopId) as DealerPriceRow[];
  const salesUnitQuery = db.database.prepare('SELECT sales_unit_code, data_json FROM sales_units WHERE id = ?');
  return rows.map((row) => publicRecord(row, salesUnitQuery.get(row.sales_unit_id) as { sales_unit_code: string; data_json: string } | undefined));
}

export function createDealerPriceVersion(db: StagingDatabase, input: CreateDealerPriceInput, actor: DealerPriceActor): DealerPriceRecord {
  const shopId = requiredText(input.shopId, 'DEALER_PRICE_SHOP_REQUIRED', '店铺不能为空。');
  const salesUnitId = requiredText(input.salesUnitId, 'DEALER_PRICE_SALES_UNIT_REQUIRED', '商品不能为空。');
  const reason = requiredText(input.reason, 'DEALER_PRICE_REASON_REQUIRED', '价格原因不能为空。');
  let priceCents: number;
  try {
    priceCents = moneyCents(input.priceCents, '经销商价格');
  } catch {
    throw new DealerPriceError('DEALER_PRICE_INVALID_CENTS', 400, '经销商价格必须使用精确的整数分。');
  }
  if (priceCents <= 0) throw new DealerPriceError('DEALER_PRICE_INVALID_CENTS', 400, '经销商价格必须是大于 0 的整数分。');
  const effectiveFrom = businessDate(input.effectiveFrom) as string;
  const effectiveTo = businessDate(input.effectiveTo, false);
  if (effectiveTo && effectiveTo <= effectiveFrom) throw new DealerPriceError('DEALER_PRICE_INVALID_RANGE', 400, '结束日期必须晚于生效日期。');
  assertDealerShop(db, shopId);
  const salesUnit = activeSalesUnit(db, salesUnitId);

  return withTransaction(db, () => {
    const conflict = db.database
      .prepare(
        `SELECT id FROM dealer_price_versions
         WHERE shop_id = ? AND sales_unit_id = ? AND status = 'active'
           AND (? IS NULL OR effective_from < ?)
           AND (effective_to IS NULL OR effective_to > ?)
         LIMIT 1`
      )
      .get(shopId, salesUnitId, effectiveTo, effectiveTo, effectiveFrom);
    if (conflict) throw new DealerPriceError('DEALER_PRICE_RANGE_CONFLICT', 409, '该店铺与商品已有重叠的启用价格区间。');
    const version = ((db.database
      .prepare('SELECT COALESCE(MAX(version_no), 0) AS version FROM dealer_price_versions WHERE shop_id = ? AND sales_unit_id = ?')
      .get(shopId, salesUnitId) as { version: number }).version ?? 0) + 1;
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
    db.database
      .prepare(
        `INSERT INTO dealer_price_versions
           (id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      )
      .run(id, shopId, salesUnitId, effectiveFrom, effectiveTo, version, JSON.stringify(record), createdAt, createdAt);
    insertAuditLog(db, actor.name, '新增经销商价格版本', `经销商价格 ${id}`, { priceId: id, shopId, salesUnitId, version, effectiveFrom, effectiveTo });
    return record;
  });
}

export function archiveDealerPriceVersion(db: StagingDatabase, priceId: string, reasonValue: unknown, actor: DealerPriceActor): DealerPriceRecord {
  const reason = requiredText(reasonValue, 'DEALER_PRICE_ARCHIVE_REASON_REQUIRED', '归档原因不能为空。');
  return withTransaction(db, () => {
    const previous = loadRecord(db, priceId);
    if (!previous) throw new DealerPriceError('DEALER_PRICE_NOT_FOUND', 404, '经销商价格版本不存在。');
    if (previous.status !== 'active') throw new DealerPriceError('DEALER_PRICE_ALREADY_ARCHIVED', 409, '该经销商价格版本已经归档。');
    const archivedAt = new Date().toISOString();
    const next: DealerPriceRecord = { ...previous, status: 'archived', archiveReason: reason, archivedAt, archivedBy: actor.name };
    db.database.prepare("UPDATE dealer_price_versions SET status = 'archived', data_json = ?, updated_at = ? WHERE id = ? AND status = 'active'")
      .run(JSON.stringify(next), archivedAt, priceId);
    insertAuditLog(db, actor.name, '归档经销商价格版本', `经销商价格 ${priceId}`, {
      priceId,
      shopId: previous.shopId,
      salesUnitId: previous.salesUnitId,
      version: previous.version,
      reason
    });
    return next;
  });
}

export function resolveDealerPrice(db: StagingDatabase, shopId: string, salesUnitId: string, businessDateValue: unknown): DealerPriceRecord | undefined {
  const at = businessDate(businessDateValue) as string;
  const row = db.database
    .prepare(
      `SELECT id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at
       FROM dealer_price_versions
       WHERE shop_id = ? AND sales_unit_id = ? AND status = 'active'
         AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?)
       ORDER BY effective_from DESC, version_no DESC LIMIT 1`
    )
    .get(shopId, salesUnitId, at, at) as DealerPriceRow | undefined;
  if (!row) return undefined;
  const salesUnit = db.database.prepare('SELECT sales_unit_code, data_json FROM sales_units WHERE id = ?').get(salesUnitId) as
    | { sales_unit_code: string; data_json: string }
    | undefined;
  return publicRecord(row, salesUnit);
}
