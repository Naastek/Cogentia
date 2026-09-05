import type { StagingDatabase } from '../../db/connection.js';
import { parseExternalSearch } from './externalReadContract.js';

export class ExternalInventoryError extends Error {
  constructor(readonly code: string, readonly publicMessage: string) {
    super(code);
  }
}

type SnapshotRow = {
  cutoff_date: string;
  warehouse_id: string;
  warehouse_name: string;
  item_id: string;
  item_code: string;
  item_name: string;
  quantity: number;
  item_type: 'goods' | 'product';
};

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function isoCalendarDate(value: unknown) {
  const normalized = text(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === normalized ? normalized : '';
}

function parseObject(value: unknown) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function finiteNumber(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  if (!normalized || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(normalized)) return undefined;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function firstNumber(snapshot: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = finiteNumber(snapshot[key]);
    if (value !== undefined && value >= 0) return value;
  }
  return undefined;
}

type ProductComponent = { productId: string; quantity: number };

function inventoryValue(item: SnapshotRow, components: ProductComponent[], values: Map<string, number | undefined>) {
  if (components.length === 0) return { status: 'not_configured' as const, amountCents: null, message: '没有配置' };
  let unitValue = 0;
  for (const component of components) {
    const value = values.get(component.productId);
    if (value === undefined) return { status: 'not_configured' as const, amountCents: null, message: '没有配置' };
    unitValue += value * component.quantity;
  }
  return { status: 'configured' as const, amountCents: Math.round(unitValue * item.quantity * 100), message: null };
}

export async function getExternalInventory(db: StagingDatabase, query: Record<string, unknown>) {
  const requestedDate = query.cutoffDate === undefined ? '' : isoCalendarDate(query.cutoffDate);
  if (query.cutoffDate !== undefined && !requestedDate) {
    throw new ExternalInventoryError('EXTERNAL_INVENTORY_CUTOFF_DATE_INVALID', 'cutoffDate 必须是有效的 YYYY-MM-DD 日期。');
  }
  const warehouseId = text(query.warehouseId);
  const goodsId = text(query.goodsId);
  const search = parseExternalSearch(query.q);
  const parameters: unknown[] = [];
  const warehouseFilter = warehouseId ? 'AND snapshot.warehouse_id = ?' : '';
  if (warehouseId) parameters.push(warehouseId);
  const dateFilter = requestedDate
    ? 'snapshot.cutoff_date = ?'
    : `snapshot.cutoff_date = (SELECT MAX(candidate.cutoff_date) FROM (
        SELECT cutoff_date, warehouse_id FROM warehouse_goods_inventory_snapshots
          WHERE status IN ('active', '有效', '启用')
        UNION ALL SELECT cutoff_date, warehouse_id FROM inventory_snapshots
          WHERE status IN ('active', '有效', '启用')
      ) candidate WHERE candidate.warehouse_id = snapshot.warehouse_id)`;
  if (requestedDate) parameters.push(requestedDate);
  const goodsRows = await db.database.prepare(`SELECT snapshot.cutoff_date, snapshot.warehouse_id,
      warehouse.name AS warehouse_name, snapshot.goods_id AS item_id, snapshot.goods_code AS item_code,
      snapshot.goods_name AS item_name, snapshot.quantity, 'goods' AS item_type
    FROM warehouse_goods_inventory_snapshots snapshot JOIN warehouses warehouse ON warehouse.id = snapshot.warehouse_id
    WHERE snapshot.status IN ('active', '有效', '启用') ${warehouseFilter} AND ${dateFilter}
    ORDER BY warehouse.name, snapshot.goods_code`).all(...parameters) as SnapshotRow[];

  const authoritative = new Set(goodsRows.map((row) => `${row.warehouse_id}\u001f${row.cutoff_date}`));
  const legacyParameters: unknown[] = [];
  const legacyWarehouseFilter = warehouseId ? 'AND snapshot.warehouse_id = ?' : '';
  if (warehouseId) legacyParameters.push(warehouseId);
  const legacyDateFilter = requestedDate
    ? 'snapshot.cutoff_date = ?'
    : `snapshot.cutoff_date = (SELECT MAX(candidate.cutoff_date) FROM (
        SELECT cutoff_date, warehouse_id FROM warehouse_goods_inventory_snapshots
          WHERE status IN ('active', '有效', '启用')
        UNION ALL SELECT cutoff_date, warehouse_id FROM inventory_snapshots
          WHERE status IN ('active', '有效', '启用')
      ) candidate WHERE candidate.warehouse_id = snapshot.warehouse_id)`;
  if (requestedDate) legacyParameters.push(requestedDate);
  const legacyRows = await db.database.prepare(`SELECT snapshot.cutoff_date, snapshot.warehouse_id,
      warehouse.name AS warehouse_name, snapshot.product_id AS item_id, snapshot.product_code AS item_code,
      snapshot.product_name AS item_name, COALESCE((snapshot.data_json->>'pieceQuantity')::double precision, 0) AS quantity,
      'product' AS item_type
    FROM inventory_snapshots snapshot JOIN warehouses warehouse ON warehouse.id = snapshot.warehouse_id
    WHERE snapshot.status IN ('active', '有效', '启用') ${legacyWarehouseFilter} AND ${legacyDateFilter}
    ORDER BY warehouse.name, snapshot.product_code`).all(...legacyParameters) as SnapshotRow[];
  const selected = [...goodsRows, ...legacyRows.filter((row) => !authoritative.has(`${row.warehouse_id}\u001f${row.cutoff_date}`))]
    .filter((row) => !goodsId || row.item_id === goodsId)
    .filter((row) => !search || [
      row.cutoff_date,
      row.warehouse_id,
      row.warehouse_name,
      row.item_type,
      row.item_id,
      row.item_code,
      row.item_name
    ].some((value) => text(value).toLocaleLowerCase('zh-CN').includes(search)));
  const goodsIds = Array.from(new Set(selected.filter((row) => row.item_type === 'goods').map((row) => row.item_id)));
  const placeholders = goodsIds.map(() => '?').join(', ');
  const unitRows = goodsIds.length === 0 ? [] : await db.database.prepare(`SELECT id, product_id, data_json FROM (
      SELECT id, product_id, data_json, 1 AS priority FROM sales_units WHERE id IN (${placeholders})
      UNION ALL
      SELECT id, product_id, data_json, 2 AS priority FROM sales_units_optional WHERE id IN (${placeholders})
    ) units ORDER BY priority`).all(...goodsIds, ...goodsIds) as Array<{ id: string; product_id: string | null; data_json: string }>;
  const unitById = new Map<string, { product_id: string | null; data_json: string }>();
  for (const unit of unitRows) if (!unitById.has(unit.id)) unitById.set(unit.id, unit);
  const componentRows = goodsIds.length === 0 ? [] : await db.database.prepare(`SELECT sales_unit_id, product_id, quantity, data_json
    FROM sales_unit_components WHERE sales_unit_id IN (${placeholders}) ORDER BY sales_unit_id, id`).all(...goodsIds) as Array<{
      sales_unit_id: string; product_id: string; quantity: number; data_json: string;
    }>;
  const storedComponents = new Map<string, ProductComponent[]>();
  for (const component of componentRows) {
    const quantity = finiteNumber(parseObject(component.data_json).quantity) ?? Number(component.quantity);
    if (!component.product_id || quantity === undefined || quantity <= 0) continue;
    storedComponents.set(component.sales_unit_id, [
      ...(storedComponents.get(component.sales_unit_id) ?? []),
      { productId: component.product_id, quantity }
    ]);
  }
  const componentsByItem = new Map<string, ProductComponent[]>();
  for (const item of selected) {
    if (item.item_type === 'product') {
      componentsByItem.set(item.item_id, [{ productId: item.item_id, quantity: 1 }]);
      continue;
    }
    const stored = storedComponents.get(item.item_id);
    if (stored?.length) {
      componentsByItem.set(item.item_id, stored);
      continue;
    }
    const unit = unitById.get(item.item_id);
    const embedded = Array.isArray(parseObject(unit?.data_json).components)
      ? (parseObject(unit?.data_json).components as unknown[]).flatMap((value) => {
          const record = parseObject(value);
          const productId = text(record.productId);
          const quantity = finiteNumber(record.quantity) ?? 1;
          return productId && quantity > 0 ? [{ productId, quantity }] : [];
        })
      : [];
    componentsByItem.set(item.item_id, embedded.length ? embedded : unit?.product_id ? [{ productId: unit.product_id, quantity: 1 }] : []);
  }
  const productIds = Array.from(new Set(Array.from(componentsByItem.values()).flat().map((component) => component.productId)));
  const productPlaceholders = productIds.map(() => '?').join(', ');
  const loadValues = async (table: 'product_cost_versions' | 'product_price_versions') => {
    const result = new Map<string, number | undefined>();
    if (productIds.length === 0) return result;
    const versionRows = await db.database.prepare(`SELECT DISTINCT ON (product_id) product_id, data_json FROM ${table}
      WHERE product_id IN (${productPlaceholders}) ORDER BY product_id, effective_from DESC,
        CASE WHEN version_no ~ '^[Vv][0-9]+$' THEN CAST(SUBSTR(version_no, 2) AS NUMERIC) ELSE -1 END DESC, version_no DESC`)
      .all(...productIds) as Array<{ product_id: string; data_json: string }>;
    for (const version of versionRows) {
      const snapshot = parseObject(parseObject(version.data_json).snapshot);
      result.set(version.product_id, table === 'product_cost_versions'
        ? firstNumber(snapshot, ['factoryCost', 'estimatedBomCost', 'offlineCost', 'onlineCost'])
        : firstNumber(snapshot, ['standardPrice', 'expectedDealPrice', 'msrp']));
    }
    return result;
  };
  const [costValues, priceValues] = await Promise.all([loadValues('product_cost_versions'), loadValues('product_price_versions')]);
  const rows = selected.map((row) => ({
    cutoffDate: row.cutoff_date,
    warehouse: { id: row.warehouse_id, name: row.warehouse_name },
    item: { type: row.item_type, id: row.item_id, code: row.item_code, name: row.item_name },
    quantity: Number(row.quantity),
    costValue: inventoryValue(row, componentsByItem.get(row.item_id) ?? [], costValues),
    salesPriceValue: inventoryValue(row, componentsByItem.get(row.item_id) ?? [], priceValues)
  }));
  return {
    metricBasis: 'latest_inventory_snapshot_per_warehouse',
    filters: { cutoffDate: requestedDate || null, warehouseId: warehouseId || null, goodsId: goodsId || null, q: search || null },
    summary: {
      rowCount: rows.length,
      totalQuantity: rows.reduce((sum, row) => sum + row.quantity, 0),
      configuredCostValueCents: rows.reduce((sum, row) => sum + (row.costValue.amountCents ?? 0), 0),
      costValueNotConfiguredRows: rows.filter((row) => row.costValue.status === 'not_configured').length,
      configuredSalesPriceValueCents: rows.reduce((sum, row) => sum + (row.salesPriceValue.amountCents ?? 0), 0),
      salesPriceValueNotConfiguredRows: rows.filter((row) => row.salesPriceValue.status === 'not_configured').length
    },
    rows
  };
}
