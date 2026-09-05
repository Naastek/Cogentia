import type { StagingDatabase } from '../../db/connection.js';
import {
  ExternalReadContractError,
  paginateExternalRows,
  parseExternalPagination
} from './externalReadContract.js';

const MATERIAL_TYPES = ['原料', '包材', '成品', '其他'] as const;
const MAX_HISTORY_SOURCE_ROWS = 50_000;
const MAX_FACTORY_SOURCE_ROWS = 50_000;
const MAX_CURRENT_VALUE_PRODUCT_IDS = 5_000;

export class McpInventoryValidationError extends Error {
  constructor(readonly code: string, readonly publicMessage: string) {
    super(code);
  }
}

export function isMcpInventoryValidationError(error: unknown): error is McpInventoryValidationError {
  return error instanceof McpInventoryValidationError;
}

type SnapshotRow = {
  cutoff_date: string;
  warehouse_id: string;
  warehouse_name: string;
  warehouse_status: string;
  warehouse_data_json: string;
  item_id: string;
  item_code: string;
  item_name: string;
  quantity: number | string | null;
  item_grain: 'goods' | 'legacy_product';
  snapshot_id: string;
};

type FactorySnapshotRow = {
  cutoff_date: string;
  factory_id: string;
  factory_name: string;
  factory_status: string;
  factory_data_json: string;
  product_id: string;
  product_code: string;
  product_name: string;
  material_type: string;
  batch_no: string;
  status: string;
  data_json: string;
  snapshot_id: string;
};

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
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

function nonNegativeNumber(value: unknown) {
  const parsed = finiteNumber(value);
  return parsed !== undefined && parsed >= 0 ? parsed : null;
}

function requireOptionalText(query: Record<string, unknown>, field: string) {
  const value = query[field];
  if (value === undefined) return '';
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) {
    throw new McpInventoryValidationError(`MCP_INVENTORY_${field.toUpperCase()}_INVALID`, `${field} 必须是 1 至 200 个字符的文本。`);
  }
  return value.trim();
}

function parseSearch(query: Record<string, unknown>) {
  const value = query.q;
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') {
    throw new McpInventoryValidationError('MCP_INVENTORY_SEARCH_INVALID', 'q 必须是单个文本值。');
  }
  const normalized = value.trim().toLocaleLowerCase('zh-CN');
  if (normalized.length > 200) {
    throw new McpInventoryValidationError('MCP_INVENTORY_SEARCH_TOO_LONG', 'q 不能超过 200 个字符。');
  }
  return normalized;
}

function parseIsoDate(value: unknown, field: string, required = false) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string') {
    throw new McpInventoryValidationError(`MCP_INVENTORY_${field.toUpperCase()}_INVALID`, `${field} 必须是有效的 YYYY-MM-DD 日期。`);
  }
  const normalized = value.trim();
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!matched) {
    throw new McpInventoryValidationError(`MCP_INVENTORY_${field.toUpperCase()}_INVALID`, `${field} 必须是有效的 YYYY-MM-DD 日期。`);
  }
  const date = new Date(Date.UTC(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3])));
  if (date.toISOString().slice(0, 10) !== normalized) {
    throw new McpInventoryValidationError(`MCP_INVENTORY_${field.toUpperCase()}_INVALID`, `${field} 必须是有效的 YYYY-MM-DD 日期。`);
  }
  return normalized;
}

function parseHistoryRange(query: Record<string, unknown>) {
  const dateFrom = parseIsoDate(query.dateFrom, 'dateFrom', true);
  const dateTo = parseIsoDate(query.dateTo, 'dateTo', true);
  if (dateFrom > dateTo) {
    throw new McpInventoryValidationError('MCP_INVENTORY_DATE_RANGE_INVALID', 'dateFrom 不能晚于 dateTo。');
  }
  const days = (Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / 86_400_000 + 1;
  if (days > 366) {
    throw new McpInventoryValidationError('MCP_INVENTORY_DATE_RANGE_TOO_LARGE', '单次查询范围不能超过 366 天。');
  }
  return { dateFrom, dateTo };
}

function parsePagination(query: Record<string, unknown>) {
  try {
    return parseExternalPagination(query);
  } catch (error) {
    if (error instanceof ExternalReadContractError) {
      throw new McpInventoryValidationError(error.code.replace(/^EXTERNAL_/, 'MCP_INVENTORY_'), error.publicMessage);
    }
    throw error;
  }
}

function matchesSearch(search: string, fields: unknown[]) {
  return !search || fields.some((field) => text(field).toLocaleLowerCase('zh-CN').includes(search));
}

function warehouseSafeIdentity(row: Pick<SnapshotRow, 'warehouse_id' | 'warehouse_name' | 'warehouse_status' | 'warehouse_data_json'>) {
  const record = parseObject(row.warehouse_data_json);
  return {
    id: row.warehouse_id,
    name: row.warehouse_name,
    status: row.warehouse_status,
    region: text(record.region) || null,
    type: text(record.type) || null
  };
}

function factorySafeIdentity(row: Pick<FactorySnapshotRow, 'factory_id' | 'factory_name' | 'factory_status' | 'factory_data_json'>) {
  const record = parseObject(row.factory_data_json);
  return {
    id: row.factory_id,
    name: row.factory_name,
    status: row.factory_status,
    region: text(record.region) || null,
    materialScope: text(record.materialScope) || null
  };
}

function currentValue(
  status: 'configured' | 'not_configured',
  amountCents: number | null,
  options: { message?: string | null; reason?: 'unit_mismatch' | 'unit_unknown' | null } = {}
) {
  return status === 'configured'
    ? { status, amountCents, message: null, reason: null }
    : { status, amountCents: null, message: options.message ?? '没有配置', reason: options.reason ?? null };
}

type CurrentProductValue = {
  amount: number | undefined;
  unit: string | null;
};

function normalizedUnit(value: string) {
  return value.toLocaleLowerCase('zh-CN');
}

function valueFor(
  quantity: number | null,
  snapshotUnit: string | null,
  unitValue: CurrentProductValue,
  valueLabel: '成本' | '售价'
) {
  if (quantity === null) return currentValue('not_configured', null);
  if (!snapshotUnit || !unitValue.unit) {
    return currentValue('not_configured', null, {
      message: `缺少快照或产品${valueLabel}计量单位，无法验证估值口径。`,
      reason: 'unit_unknown'
    });
  }
  if (normalizedUnit(snapshotUnit) !== normalizedUnit(unitValue.unit)) {
    return currentValue('not_configured', null, {
      message: `快照单位“${snapshotUnit}”与产品${valueLabel}计量单位“${unitValue.unit}”不一致，无法估值。`,
      reason: 'unit_mismatch'
    });
  }
  if (unitValue.amount === undefined) return currentValue('not_configured', null);
  const amountCents = Math.round(quantity * unitValue.amount * 100);
  return Number.isSafeInteger(amountCents)
    ? currentValue('configured', amountCents)
    : currentValue('not_configured', null);
}

function firstNumber(snapshot: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = finiteNumber(snapshot[key]);
    if (value !== undefined && value >= 0) return value;
  }
  return undefined;
}

async function currentProductValues(db: StagingDatabase, productIds: string[]) {
  const ids = Array.from(new Set(productIds.filter(Boolean)));
  if (ids.length > MAX_CURRENT_VALUE_PRODUCT_IDS) {
    throw new McpInventoryValidationError('MCP_INVENTORY_FACTORY_PRODUCT_SCOPE_TOO_LARGE', `当前估值最多支持 ${MAX_CURRENT_VALUE_PRODUCT_IDS} 个产品，请缩小工厂、产品或文本筛选范围。`);
  }
  const costs = new Map<string, CurrentProductValue>();
  const prices = new Map<string, CurrentProductValue>();
  if (ids.length === 0) return { costs, prices };
  const placeholders = ids.map(() => '?').join(', ');
  const load = async (table: 'product_cost_versions' | 'product_price_versions', keys: string[]) => {
    const rows = await db.database.prepare(`SELECT DISTINCT ON (product_id) product_id, data_json
      FROM ${table}
      WHERE product_id IN (${placeholders})
      ORDER BY product_id, effective_from DESC,
        CASE WHEN version_no ~ '^[Vv][0-9]+$' THEN CAST(SUBSTR(version_no, 2) AS NUMERIC) ELSE -1 END DESC,
        version_no DESC`).all(...ids) as Array<{ product_id: string; data_json: string }>;
    const values = new Map<string, number | undefined>();
    for (const row of rows) values.set(row.product_id, firstNumber(parseObject(parseObject(row.data_json).snapshot), keys));
    return values;
  };
  const [loadedCosts, loadedPrices, productRows] = await Promise.all([
    load('product_cost_versions', ['factoryCost', 'estimatedBomCost', 'offlineCost', 'onlineCost']),
    load('product_price_versions', ['standardPrice', 'expectedDealPrice', 'msrp']),
    db.database.prepare(`SELECT product_id, data_json FROM products WHERE product_id IN (${placeholders})`).all(...ids) as Promise<Array<{ product_id: string; data_json: string }>>
  ]);
  const productUnits = new Map(productRows.map((row) => [row.product_id, text(parseObject(row.data_json).unit) || null]));
  for (const id of ids) {
    const unit = productUnits.get(id) ?? null;
    costs.set(id, { amount: loadedCosts.get(id), unit });
    prices.set(id, { amount: loadedPrices.get(id), unit });
  }
  return { costs, prices };
}

/** Safe warehouse directory. Snapshot dates are actual source dates, never as-of substitutions. */
export async function getMcpInventoryWarehouses(db: StagingDatabase, query: Record<string, unknown>) {
  const search = parseSearch(query);
  const rows = await db.database.prepare(`WITH goods_dates AS (
      SELECT warehouse_id, MAX(cutoff_date) AS latest_date
      FROM warehouse_goods_inventory_snapshots
      WHERE status IN ('active', '有效', '启用')
      GROUP BY warehouse_id
    ), legacy_dates AS (
      SELECT warehouse_id, MAX(cutoff_date) AS latest_date
      FROM inventory_snapshots
      WHERE status IN ('active', '有效', '启用')
      GROUP BY warehouse_id
    )
    SELECT warehouses.id, warehouses.name, warehouses.status, warehouses.data_json::text AS data_json,
      goods_dates.latest_date AS goods_latest_date, legacy_dates.latest_date AS legacy_latest_date
    FROM warehouses
    LEFT JOIN goods_dates ON goods_dates.warehouse_id = warehouses.id
    LEFT JOIN legacy_dates ON legacy_dates.warehouse_id = warehouses.id
    ORDER BY warehouses.name, warehouses.id`).all() as Array<{
      id: string; name: string; status: string; data_json: string;
      goods_latest_date: string | null; legacy_latest_date: string | null;
    }>;
  const filtered = rows.map((row) => {
    const record = parseObject(row.data_json);
    const goodsLatestDate = row.goods_latest_date;
    const legacyProductLatestDate = row.legacy_latest_date;
    // This is the latest readable source date.  Goods only win over legacy rows
    // when both sources have this same warehouse/date, matching externalInventory.
    const authoritativeLatestDate = !goodsLatestDate || (legacyProductLatestDate !== null && legacyProductLatestDate > goodsLatestDate)
      ? legacyProductLatestDate
      : goodsLatestDate;
    return {
      warehouse: {
        id: row.id,
        name: row.name,
        status: row.status,
        region: text(record.region) || null,
        type: text(record.type) || null
      },
      snapshotCoverage: {
        goodsLatestDate,
        legacyProductLatestDate,
        authoritativeLatestDate,
        state: authoritativeLatestDate ? 'has_snapshot' as const : 'no_snapshot' as const
      }
    };
  }).filter((row) => matchesSearch(search, [
    row.warehouse.id, row.warehouse.name, row.warehouse.status, row.warehouse.region, row.warehouse.type,
    row.snapshotCoverage.goodsLatestDate, row.snapshotCoverage.legacyProductLatestDate
  ]));
  const { rows: pageRows, pagination } = paginateExternalRows(filtered, { ...query, ...parsePagination(query) });
  return {
    metricBasis: 'warehouse_directory_with_actual_active_snapshot_dates',
    filters: { q: search || null },
    summary: {
      warehouseCount: filtered.length,
      warehousesWithSnapshotCount: filtered.filter((row) => row.snapshotCoverage.state === 'has_snapshot').length,
      warehousesWithoutSnapshotCount: filtered.filter((row) => row.snapshotCoverage.state === 'no_snapshot').length
    },
    rows: pageRows,
    pagination
  };
}

/** Actual daily balances. Dates are independent stock snapshots and must not be summed across dates. */
export async function getMcpInventorySnapshotHistory(db: StagingDatabase, query: Record<string, unknown>) {
  const { dateFrom, dateTo } = parseHistoryRange(query);
  const warehouseId = requireOptionalText(query, 'warehouseId');
  const goodsId = requireOptionalText(query, 'goodsId');
  const search = parseSearch(query);
  const warehouseClause = warehouseId ? ' AND snapshot.warehouse_id = ?' : '';
  const sourceParameters = warehouseId ? [dateFrom, dateTo, warehouseId] : [dateFrom, dateTo];
  const sourceCount = await db.database.prepare(`SELECT COUNT(*)::int AS count FROM (
      SELECT snapshot.id
      FROM warehouse_goods_inventory_snapshots snapshot
      WHERE snapshot.status IN ('active', '有效', '启用')
        AND snapshot.cutoff_date >= ? AND snapshot.cutoff_date <= ?${warehouseClause}
      UNION ALL
      SELECT snapshot.id
      FROM inventory_snapshots snapshot
      WHERE snapshot.status IN ('active', '有效', '启用')
        AND snapshot.cutoff_date >= ? AND snapshot.cutoff_date <= ?${warehouseClause}
    ) AS candidate_snapshots`).get(...sourceParameters, ...sourceParameters) as { count: number } | undefined;
  if ((sourceCount?.count ?? 0) > MAX_HISTORY_SOURCE_ROWS) {
    throw new McpInventoryValidationError(
      'MCP_INVENTORY_HISTORY_SCOPE_TOO_LARGE',
      `历史快照候选行超过 ${MAX_HISTORY_SOURCE_ROWS} 行，请缩小日期或仓库范围。`
    );
  }
  const [goodsRows, legacyRows] = await Promise.all([
    db.database.prepare(`SELECT snapshot.cutoff_date, snapshot.warehouse_id, warehouse.name AS warehouse_name,
        warehouse.status AS warehouse_status, warehouse.data_json::text AS warehouse_data_json,
        snapshot.goods_id AS item_id, snapshot.goods_code AS item_code, snapshot.goods_name AS item_name,
        snapshot.quantity, snapshot.id AS snapshot_id, 'goods' AS item_grain
      FROM warehouse_goods_inventory_snapshots snapshot
      JOIN warehouses warehouse ON warehouse.id = snapshot.warehouse_id
      WHERE snapshot.status IN ('active', '有效', '启用')
        AND snapshot.cutoff_date >= ? AND snapshot.cutoff_date <= ?${warehouseClause}
      ORDER BY snapshot.cutoff_date, warehouse.name, snapshot.warehouse_id, snapshot.goods_code, snapshot.goods_id, snapshot.id`).all(...sourceParameters) as Promise<SnapshotRow[]>,
    db.database.prepare(`SELECT snapshot.cutoff_date, snapshot.warehouse_id, warehouse.name AS warehouse_name,
        warehouse.status AS warehouse_status, warehouse.data_json::text AS warehouse_data_json,
        snapshot.product_id AS item_id, snapshot.product_code AS item_code, snapshot.product_name AS item_name,
        snapshot.data_json->>'pieceQuantity' AS quantity,
        snapshot.id AS snapshot_id, 'legacy_product' AS item_grain
      FROM inventory_snapshots snapshot
      JOIN warehouses warehouse ON warehouse.id = snapshot.warehouse_id
      WHERE snapshot.status IN ('active', '有效', '启用')
        AND snapshot.cutoff_date >= ? AND snapshot.cutoff_date <= ?${warehouseClause}
      ORDER BY snapshot.cutoff_date, warehouse.name, snapshot.warehouse_id, snapshot.product_code, snapshot.product_id, snapshot.id`).all(...sourceParameters) as Promise<SnapshotRow[]>
  ]);
  const authoritativeDates = new Set(goodsRows.map((row) => `${row.warehouse_id}\u001f${row.cutoff_date}`));
  const selected = [...goodsRows, ...legacyRows.filter((row) => !authoritativeDates.has(`${row.warehouse_id}\u001f${row.cutoff_date}`))]
    .filter((row) => !goodsId || row.item_id === goodsId)
    .filter((row) => matchesSearch(search, [
      row.cutoff_date, row.warehouse_id, row.warehouse_name, row.item_grain, row.item_id, row.item_code, row.item_name
    ]))
    .sort((left, right) => left.cutoff_date.localeCompare(right.cutoff_date)
      || left.warehouse_name.localeCompare(right.warehouse_name, 'zh-CN')
      || left.warehouse_id.localeCompare(right.warehouse_id)
      || left.item_grain.localeCompare(right.item_grain)
      || left.item_code.localeCompare(right.item_code, 'zh-CN')
      || left.item_id.localeCompare(right.item_id)
      || left.snapshot_id.localeCompare(right.snapshot_id));
  const rows = selected.map((row) => ({
    cutoffDate: row.cutoff_date,
    warehouse: warehouseSafeIdentity(row),
    item: { grain: row.item_grain, id: row.item_id, code: row.item_code, name: row.item_name },
    quantity: nonNegativeNumber(row.quantity),
    quantityOnly: true,
    valuationBasis: 'not_evaluated_for_history' as const
  }));
  const { rows: pageRows, pagination } = paginateExternalRows(rows, { ...query, ...parsePagination(query) });
  return {
    metricBasis: 'actual_inventory_snapshot_rows_goods_first_legacy_fallback',
    filters: { dateFrom, dateTo, warehouseId: warehouseId || null, goodsId: goodsId || null, q: search || null },
    summary: {
      snapshotDateCount: new Set(rows.map((row) => row.cutoffDate)).size,
      warehouseCount: new Set(rows.map((row) => row.warehouse.id)).size,
      rowsCount: rows.length,
      goodsRowsCount: rows.filter((row) => row.item.grain === 'goods').length,
      legacyProductRowsCount: rows.filter((row) => row.item.grain === 'legacy_product').length,
      quantityAcrossSnapshots: 'non_additive'
    },
    rows: pageRows,
    pagination
  };
}

/** Safe factory directory, including factories with no inventory snapshot. */
export async function getMcpInventoryFactories(db: StagingDatabase, query: Record<string, unknown>) {
  const search = parseSearch(query);
  const rows = await db.database.prepare(`WITH latest AS (
      SELECT factory_id, MAX(cutoff_date) AS latest_date
      FROM factory_inventory_snapshots
      WHERE status IN ('active', '有效', '启用')
      GROUP BY factory_id
    ), latest_products AS (
      SELECT snapshots.factory_id, snapshots.cutoff_date, COUNT(DISTINCT snapshots.product_id) AS product_count
      FROM factory_inventory_snapshots snapshots
      JOIN latest ON latest.factory_id = snapshots.factory_id AND latest.latest_date = snapshots.cutoff_date
      WHERE snapshots.status IN ('active', '有效', '启用')
      GROUP BY snapshots.factory_id, snapshots.cutoff_date
    )
    SELECT factories.id, factories.name, factories.status, factories.data_json::text AS data_json,
      latest.latest_date, latest_products.product_count
    FROM factories
    LEFT JOIN latest ON latest.factory_id = factories.id
    LEFT JOIN latest_products ON latest_products.factory_id = factories.id
    ORDER BY factories.name, factories.id`).all() as Array<{
      id: string; name: string; status: string; data_json: string; latest_date: string | null; product_count: number | null;
    }>;
  const filtered = rows.map((row) => {
    const record = parseObject(row.data_json);
    return {
      factory: {
        id: row.id,
        name: row.name,
        status: row.status,
        region: text(record.region) || null,
        materialScope: text(record.materialScope) || null
      },
      snapshotCoverage: {
        latestDate: row.latest_date,
        productCount: row.latest_date ? Number(row.product_count ?? 0) : 0,
        state: row.latest_date ? 'has_snapshot' as const : 'no_snapshot' as const
      }
    };
  }).filter((row) => matchesSearch(search, [
    row.factory.id, row.factory.name, row.factory.status, row.factory.region, row.factory.materialScope, row.snapshotCoverage.latestDate
  ]));
  const { rows: pageRows, pagination } = paginateExternalRows(filtered, { ...query, ...parsePagination(query) });
  return {
    metricBasis: 'factory_directory_with_actual_latest_snapshot_date',
    filters: { q: search || null },
    summary: {
      factoryCount: filtered.length,
      factoriesWithSnapshotCount: filtered.filter((row) => row.snapshotCoverage.state === 'has_snapshot').length,
      factoriesWithoutSnapshotCount: filtered.filter((row) => row.snapshotCoverage.state === 'no_snapshot').length
    },
    rows: pageRows,
    pagination
  };
}

/** Factory balances use each factory's latest date before any product or material filter. */
export async function getMcpFactoryInventory(db: StagingDatabase, query: Record<string, unknown>) {
  const cutoffDate = parseIsoDate(query.cutoffDate, 'cutoffDate');
  const factoryId = requireOptionalText(query, 'factoryId');
  const productId = requireOptionalText(query, 'productId');
  const materialType = requireOptionalText(query, 'materialType');
  if (materialType && !MATERIAL_TYPES.includes(materialType as typeof MATERIAL_TYPES[number])) {
    throw new McpInventoryValidationError('MCP_INVENTORY_MATERIALTYPE_INVALID', 'materialType 必须是原料、包材、成品或其他。');
  }
  const search = parseSearch(query);
  const factorySourceClause = factoryId ? ' AND snapshot.factory_id = ?' : '';
  const narrowedClauses: string[] = [];
  const narrowedParameters: unknown[] = [];
  if (productId) {
    narrowedClauses.push('snapshot.product_id = ?');
    narrowedParameters.push(productId);
  }
  if (materialType) {
    narrowedClauses.push('snapshot.material_type = ?');
    narrowedParameters.push(materialType);
  }
  if (search) {
    narrowedClauses.push(`(
      POSITION(? IN LOWER(snapshot.cutoff_date)) > 0 OR POSITION(? IN LOWER(snapshot.factory_id)) > 0 OR POSITION(? IN LOWER(factory.name)) > 0
      OR POSITION(? IN LOWER(snapshot.product_id)) > 0 OR POSITION(? IN LOWER(snapshot.product_code)) > 0 OR POSITION(? IN LOWER(snapshot.product_name)) > 0
      OR POSITION(? IN LOWER(snapshot.material_type)) > 0 OR POSITION(? IN LOWER(COALESCE(snapshot.batch_no, ''))) > 0
    )`);
    narrowedParameters.push(...Array.from({ length: 8 }, () => search));
  }
  const narrowedSourceClause = narrowedClauses.length ? ` AND ${narrowedClauses.join(' AND ')}` : '';
  const sourceRows = cutoffDate
    ? await db.database.prepare(`SELECT snapshot.cutoff_date, snapshot.factory_id, factory.name AS factory_name,
        factory.status AS factory_status, factory.data_json::text AS factory_data_json, snapshot.product_id,
        snapshot.product_code, snapshot.product_name, snapshot.material_type, snapshot.batch_no, snapshot.status,
        snapshot.data_json::text AS data_json, snapshot.id AS snapshot_id
      FROM factory_inventory_snapshots snapshot
      JOIN factories factory ON factory.id = snapshot.factory_id
      WHERE snapshot.cutoff_date = ? AND snapshot.status IN ('active', '有效', '启用')${factorySourceClause}${narrowedSourceClause}
      ORDER BY factory.name, snapshot.factory_id, snapshot.product_code, snapshot.product_id, snapshot.material_type, snapshot.batch_no, snapshot.id
      LIMIT ${MAX_FACTORY_SOURCE_ROWS + 1}`).all(cutoffDate, ...(factoryId ? [factoryId] : []), ...narrowedParameters) as FactorySnapshotRow[]
    : await db.database.prepare(`WITH latest AS (
        SELECT factory_id, MAX(cutoff_date) AS cutoff_date
        FROM factory_inventory_snapshots
        WHERE status IN ('active', '有效', '启用')
          ${factoryId ? 'AND factory_id = ?' : ''}
        GROUP BY factory_id
      )
      SELECT snapshot.cutoff_date, snapshot.factory_id, factory.name AS factory_name,
        factory.status AS factory_status, factory.data_json::text AS factory_data_json, snapshot.product_id,
        snapshot.product_code, snapshot.product_name, snapshot.material_type, snapshot.batch_no, snapshot.status,
        snapshot.data_json::text AS data_json, snapshot.id AS snapshot_id
      FROM factory_inventory_snapshots snapshot
      JOIN latest ON latest.factory_id = snapshot.factory_id AND latest.cutoff_date = snapshot.cutoff_date
      JOIN factories factory ON factory.id = snapshot.factory_id
      WHERE snapshot.status IN ('active', '有效', '启用')${narrowedSourceClause}
      ORDER BY factory.name, snapshot.factory_id, snapshot.product_code, snapshot.product_id, snapshot.material_type, snapshot.batch_no, snapshot.id
      LIMIT ${MAX_FACTORY_SOURCE_ROWS + 1}`).all(...(factoryId ? [factoryId] : []), ...narrowedParameters) as FactorySnapshotRow[];
  if (sourceRows.length > MAX_FACTORY_SOURCE_ROWS) {
    throw new McpInventoryValidationError(
      'MCP_INVENTORY_FACTORY_SCOPE_TOO_LARGE',
      `工厂库存候选行超过 ${MAX_FACTORY_SOURCE_ROWS} 行，请缩小筛选范围。`
    );
  }
  const filtered = sourceRows
    .filter((row) => !factoryId || row.factory_id === factoryId)
    .filter((row) => !productId || row.product_id === productId)
    .filter((row) => !materialType || row.material_type === materialType)
    .filter((row) => matchesSearch(search, [
      row.cutoff_date, row.factory_id, row.factory_name, row.product_id, row.product_code, row.product_name, row.material_type, row.batch_no
    ]));
  const values = await currentProductValues(db, filtered.map((row) => row.product_id));
  const rows = filtered.map((row) => {
    const snapshot = parseObject(row.data_json);
    const quantity = nonNegativeNumber(snapshot.quantity ?? snapshot.pieceQuantity);
    const unit = text(snapshot.unit) || null;
    const cost = values.costs.get(row.product_id) ?? { amount: undefined, unit: null };
    const price = values.prices.get(row.product_id) ?? { amount: undefined, unit: null };
    const productUnit = cost.unit ?? price.unit;
    return {
      cutoffDate: row.cutoff_date,
      factory: factorySafeIdentity(row),
      item: { id: row.product_id, code: row.product_code, name: row.product_name, unit: productUnit },
      materialType: row.material_type,
      batchNo: row.batch_no || null,
      quantity,
      unit,
      quantityStatus: quantity === null ? 'not_available' as const : 'configured' as const,
      valuationBasis: 'current_product_versions' as const,
      costValue: valueFor(quantity, unit, cost, '成本'),
      salesPriceValue: valueFor(quantity, unit, price, '售价')
    };
  });
  const quantityByUnit = Array.from(rows.reduce((groups, row) => {
    if (!row.unit) return groups;
    const key = normalizedUnit(row.unit);
    const group = groups.get(key) ?? {
      unit: row.unit,
      quantityAvailableRows: 0,
      quantityNotConfiguredRows: 0,
      knownQuantity: 0,
      totalQuantity: null as number | null
    };
    if (row.quantity === null) group.quantityNotConfiguredRows += 1;
    else {
      group.quantityAvailableRows += 1;
      group.knownQuantity += row.quantity;
    }
    group.totalQuantity = group.quantityNotConfiguredRows === 0 ? group.knownQuantity : null;
    groups.set(key, group);
    return groups;
  }, new Map<string, {
    unit: string;
    quantityAvailableRows: number;
    quantityNotConfiguredRows: number;
    knownQuantity: number;
    totalQuantity: number | null;
  }>() ).values());
  const rowsWithoutUnit = rows.filter((row) => row.unit === null).length;
  const unitsAreUniform = rows.length > 0 && rowsWithoutUnit === 0 && quantityByUnit.length === 1;
  const quantityAggregationReason = unitsAreUniform
    ? null
    : rowsWithoutUnit > 0
      ? `有 ${rowsWithoutUnit} 行未配置计量单位，不能形成整体数量汇总。`
      : quantityByUnit.length > 1
        ? `存在多个计量单位（${quantityByUnit.map((group) => group.unit).join('、')}），不能跨单位汇总数量。`
        : '当前筛选范围没有可汇总的库存计量单位。';
  const { rows: pageRows, pagination } = paginateExternalRows(rows, { ...query, ...parsePagination(query) });
  return {
    metricBasis: cutoffDate ? 'exact_factory_inventory_snapshot_date' : 'latest_factory_inventory_snapshot_per_factory',
    filters: { cutoffDate: cutoffDate || null, factoryId: factoryId || null, productId: productId || null, materialType: materialType || null, q: search || null },
    valuationBasis: 'current_product_versions',
    summary: {
      factoryCount: new Set(rows.map((row) => row.factory.id)).size,
      snapshotDateCount: new Set(rows.map((row) => row.cutoffDate)).size,
      rowsCount: rows.length,
      quantityAvailableRows: rows.filter((row) => row.quantity !== null).length,
      quantityNotConfiguredRows: rows.filter((row) => row.quantity === null).length,
      quantityByUnit,
      quantityAggregationStatus: unitsAreUniform ? 'configured' as const : 'not_additive' as const,
      quantityAggregationReason,
      knownQuantity: unitsAreUniform ? quantityByUnit[0]!.knownQuantity : null,
      totalQuantity: unitsAreUniform ? quantityByUnit[0]!.totalQuantity : null,
      configuredCostValueCents: rows.reduce((sum, row) => sum + (row.costValue.amountCents ?? 0), 0),
      costValueNotConfiguredRows: rows.filter((row) => row.costValue.status === 'not_configured').length,
      configuredSalesPriceValueCents: rows.reduce((sum, row) => sum + (row.salesPriceValue.amountCents ?? 0), 0),
      salesPriceValueNotConfiguredRows: rows.filter((row) => row.salesPriceValue.status === 'not_configured').length
    },
    rows: pageRows,
    pagination
  };
}
