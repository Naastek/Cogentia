import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase, type StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  getMcpFactoryInventory,
  getMcpInventoryFactories,
  getMcpInventorySnapshotHistory,
  getMcpInventoryWarehouses,
  isMcpInventoryValidationError
} from '../src/workflows/integrations/mcpInventory.js';
import { getExternalInventory } from '../src/workflows/integrations/externalInventory.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

describe('MCP inventory read loaders', () => {
  const databases: StagingDatabase[] = [];
  const directories: string[] = [];

  afterEach(async () => {
    for (const database of databases.splice(0)) await database.close();
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  });

  async function setup() {
    const directory = mkdtempSync(join(tmpdir(), 'cogentia-mcp-inventory-'));
    directories.push(directory);
    const db = openStagingDatabase(await testDatabaseUrl(join(directory, 'inventory')));
    databases.push(db);
    await runMigrations(db);

    await db.database.prepare(`INSERT INTO warehouses (id, name, status, data_json) VALUES
      ('WH-A', '甲仓', '启用', ?::jsonb),
      ('WH-B', '乙仓', '停用', ?::jsonb),
      ('WH-EMPTY', '空仓', '启用', ?::jsonb)`).run(
      JSON.stringify({ region: '华东', type: '履约仓库', contactPhone: 'should-not-leak' }),
      JSON.stringify({ region: '华南', type: '中转仓' }),
      JSON.stringify({ region: '西南', type: '履约仓库' })
    );
    await db.database.prepare(`INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES
      ('P-1', 'P1', '产品一', '启用', ?::jsonb), ('P-2', 'P2', '产品二', '启用', ?::jsonb),
      ('P-3', 'P3', '产品三', '启用', ?::jsonb), ('P-4', 'P4', '产品四', '启用', ?::jsonb)`).run(
      JSON.stringify({ unit: 'kg' }), JSON.stringify({ unit: '箱' }), JSON.stringify({ unit: '件' }), JSON.stringify({ unit: '件' })
    );
    await db.database.prepare(`INSERT INTO warehouse_goods_inventory_snapshots
      (id, cutoff_date, warehouse_id, goods_id, goods_code, goods_name, quantity, status, data_json) VALUES
      ('G-A-01', '2026-08-01', 'WH-A', 'G-1', 'G1', '货品一', 5, 'active', '{}'),
      ('G-A-02', '2026-08-02', 'WH-A', 'G-2', 'G2', '货品二', 6, '有效', '{}')`).run();
    await db.database.prepare(`INSERT INTO inventory_snapshots
      (id, cutoff_date, warehouse_id, product_id, product_code, product_name, status, data_json) VALUES
      ('L-A-01', '2026-08-01', 'WH-A', 'P-1', 'P1', '应被货品快照覆盖的旧产品', 'active', ?::jsonb),
      ('L-B-01', '2026-08-01', 'WH-B', 'P-1', 'P1', '乙仓旧产品', '启用', ?::jsonb),
      ('L-A-03', '2026-08-03', 'WH-A', 'P-1', 'P1', '甲仓较新旧产品', 'active', ?::jsonb),
      ('L-A-03-MISSING', '2026-08-03', 'WH-A', 'P-2', 'P2', '甲仓未配置数量旧产品', 'active', ?::jsonb),
      ('L-A-INACTIVE-FUTURE', '2026-08-05', 'WH-A', 'P-1', 'P1', '不应影响最新有效日期', '停用', ?::jsonb)`).run(
      JSON.stringify({ pieceQuantity: 99 }), JSON.stringify({ pieceQuantity: 7 }), JSON.stringify({ pieceQuantity: 8 }),
      JSON.stringify({}), JSON.stringify({ pieceQuantity: 999 })
    );

    await db.database.prepare(`INSERT INTO factories (id, name, status, data_json) VALUES
      ('FA-A', '甲工厂', '启用', ?::jsonb), ('FA-B', '乙工厂', '启用', ?::jsonb), ('FA-EMPTY', '空工厂', '停用', ?::jsonb)`).run(
      JSON.stringify({ region: '安徽', materialScope: '原料、成品', contact: 'should-not-leak' }),
      JSON.stringify({ region: '江苏', materialScope: '原料' }),
      JSON.stringify({ region: '浙江', materialScope: '包材' })
    );
    await db.database.prepare(`INSERT INTO factory_inventory_snapshots
      (id, cutoff_date, factory_id, product_id, product_code, product_name, material_type, batch_no, status, data_json) VALUES
      ('F-A-OLD', '2026-08-01', 'FA-A', 'P-1', 'P1', '产品一', '原料', 'OLD', 'active', ?::jsonb),
      ('F-A-NEW', '2026-08-02', 'FA-A', 'P-1', 'P1', '产品一', '成品', 'NEW', '有效', ?::jsonb),
      ('F-A-MISSING', '2026-08-02', 'FA-A', 'P-2', 'P2', '产品二', '包材', 'PKG', '启用', ?::jsonb),
      ('F-A-NULL-COST', '2026-08-02', 'FA-A', 'P-3', 'P3', '产品三', '包材', 'NULL-COST', '启用', ?::jsonb),
      ('F-A-NULL-QUANTITY', '2026-08-02', 'FA-A', 'P-4', 'P4', '产品四', '包材', 'NULL-QUANTITY', '启用', ?::jsonb),
      ('F-B-RAW', '2026-08-01', 'FA-B', 'P-1', 'P1', '产品一', '原料', 'B-RAW', 'active', ?::jsonb)`).run(
      JSON.stringify({ quantity: 2, unit: 'kg' }), JSON.stringify({ quantity: 3, unit: 'kg' }), JSON.stringify({ quantity: 4, unit: '箱' }),
      JSON.stringify({ quantity: 5, unit: '箱' }), JSON.stringify({ quantity: null, unit: '件' }), JSON.stringify({ quantity: 1, unit: 'kg' })
    );
    await db.database.prepare(`INSERT INTO product_cost_versions
      (id, product_id, version_no, status, effective_from, data_json) VALUES
      ('C-1', 'P-1', 'V1', 'active', '2026-08-01', ?::jsonb),
      ('C-3', 'P-3', 'V1', 'active', '2026-08-01', ?::jsonb),
      ('C-4', 'P-4', 'V1', 'active', '2026-08-01', ?::jsonb)`).run(
      JSON.stringify({ snapshot: { factoryCost: 0 } }),
      JSON.stringify({ snapshot: { factoryCost: null } }),
      JSON.stringify({ snapshot: { factoryCost: 0 } })
    );
    await db.database.prepare(`INSERT INTO product_price_versions
      (id, product_id, version_no, status, effective_from, data_json) VALUES
      ('S-1', 'P-1', 'V1', 'active', '2026-08-01', ?::jsonb),
      ('S-3', 'P-3', 'V1', 'active', '2026-08-01', ?::jsonb),
      ('S-4', 'P-4', 'V1', 'active', '2026-08-01', ?::jsonb)`).run(
      JSON.stringify({ snapshot: { standardPrice: 4 } }),
      JSON.stringify({ snapshot: { standardPrice: 0 } }),
      JSON.stringify({ snapshot: { standardPrice: 0 } })
    );
    return db;
  }

  it('lists safe warehouse and factory directories with actual snapshot coverage', async () => {
    const db = await setup();
    const warehouses = await getMcpInventoryWarehouses(db, { page: 1, pageSize: 2 });
    expect(warehouses.summary).toMatchObject({ warehouseCount: 3, warehousesWithSnapshotCount: 2, warehousesWithoutSnapshotCount: 1 });
    expect(warehouses.pagination).toMatchObject({ total: 3, returned: 2, hasMore: true, nextPage: 2 });
    expect(warehouses.rows.find((row) => row.warehouse.id === 'WH-A')).toMatchObject({
      warehouse: { name: '甲仓', region: '华东', type: '履约仓库' },
      snapshotCoverage: { goodsLatestDate: '2026-08-02', legacyProductLatestDate: '2026-08-03', authoritativeLatestDate: '2026-08-03', state: 'has_snapshot' }
    });
    expect(JSON.stringify(warehouses)).not.toContain('should-not-leak');

    const factories = await getMcpInventoryFactories(db, { q: '空工厂' });
    expect(factories.rows).toEqual([expect.objectContaining({
      factory: { id: 'FA-EMPTY', name: '空工厂', status: '停用', region: '浙江', materialScope: '包材' },
      snapshotCoverage: { latestDate: null, productCount: 0, state: 'no_snapshot' }
    })]);
  });

  it('returns actual history rows with goods precedence and non-additive snapshot semantics', async () => {
    const db = await setup();
    const history = await getMcpInventorySnapshotHistory(db, {
      dateFrom: '2026-08-01', dateTo: '2026-08-03', page: 1, pageSize: 2
    });
    expect(history.summary).toMatchObject({
      snapshotDateCount: 3, warehouseCount: 2, rowsCount: 5, goodsRowsCount: 2, legacyProductRowsCount: 3,
      quantityAcrossSnapshots: 'non_additive'
    });
    expect(history.pagination).toMatchObject({ total: 5, returned: 2, hasMore: true, nextPage: 2 });
    expect(history.rows).toContainEqual(expect.objectContaining({ cutoffDate: '2026-08-01', warehouse: expect.objectContaining({ id: 'WH-A' }), item: expect.objectContaining({ grain: 'goods', id: 'G-1' }), quantity: 5, quantityOnly: true, valuationBasis: 'not_evaluated_for_history' }));
    expect(history.rows).toContainEqual(expect.objectContaining({ cutoffDate: '2026-08-01', warehouse: expect.objectContaining({ id: 'WH-B' }), item: expect.objectContaining({ grain: 'legacy_product', id: 'P-1' }), quantity: 7 }));
    expect(history.rows.some((row) => row.item.name === '应被货品快照覆盖的旧产品')).toBe(false);

    const filtered = await getMcpInventorySnapshotHistory(db, {
      dateFrom: '2026-08-01', dateTo: '2026-08-03', warehouseId: 'WH-A', goodsId: 'G-2'
    });
    expect(filtered.rows).toEqual([expect.objectContaining({ cutoffDate: '2026-08-02', item: expect.objectContaining({ grain: 'goods', id: 'G-2' }) })]);
    const newerLegacy = await getMcpInventorySnapshotHistory(db, {
      dateFrom: '2026-08-03', dateTo: '2026-08-03', warehouseId: 'WH-A'
    });
    expect(newerLegacy.rows).toEqual([
      expect.objectContaining({ cutoffDate: '2026-08-03', item: expect.objectContaining({ grain: 'legacy_product', id: 'P-1' }), quantity: 8 }),
      expect.objectContaining({ cutoffDate: '2026-08-03', item: expect.objectContaining({ grain: 'legacy_product', id: 'P-2' }), quantity: null })
    ]);
    const existingExactRead = await getExternalInventory(db, { cutoffDate: '2026-08-03', warehouseId: 'WH-A' });
    expect(existingExactRead.rows).toContainEqual(expect.objectContaining({ cutoffDate: '2026-08-03', item: expect.objectContaining({ id: 'P-1' }), quantity: 8, costValue: expect.objectContaining({ status: 'configured', amountCents: 0 }) }));
    const existingLatestRead = await getExternalInventory(db, { warehouseId: 'WH-A' });
    expect(existingLatestRead.rows).toContainEqual(expect.objectContaining({ cutoffDate: '2026-08-03', item: expect.objectContaining({ id: 'P-1' }), quantity: 8 }));
    expect(existingLatestRead.rows.every((row) => row.cutoffDate === '2026-08-03')).toBe(true);
    await expect(getMcpInventorySnapshotHistory(db, { dateFrom: '2026-01-01', dateTo: '2027-01-02' }))
      .rejects.toSatisfy(isMcpInventoryValidationError);
    await db.database.prepare("UPDATE inventory_snapshots SET data_json = ?::jsonb WHERE id = 'L-A-03-MISSING'")
      .run(JSON.stringify({ pieceQuantity: 'unknown legacy quantity' }));
    const malformed = await getMcpInventorySnapshotHistory(db, { dateFrom: '2026-08-03', dateTo: '2026-08-03', warehouseId: 'WH-A', goodsId: 'P-2' });
    expect(malformed.rows).toEqual([expect.objectContaining({ quantity: null })]);
  });

  it('selects latest factory snapshots before filters and marks current valuation gaps', async () => {
    const db = await setup();
    const inventory = await getMcpFactoryInventory(db, { page: 1, pageSize: 5 });
    expect(inventory.metricBasis).toBe('latest_factory_inventory_snapshot_per_factory');
    expect(inventory.summary).toMatchObject({
      factoryCount: 2, snapshotDateCount: 2, rowsCount: 5, quantityAvailableRows: 4, quantityNotConfiguredRows: 1,
      knownQuantity: null, totalQuantity: null, quantityAggregationStatus: 'not_additive',
      quantityAggregationReason: '存在多个计量单位（kg、箱、件），不能跨单位汇总数量。',
      costValueNotConfiguredRows: 3, salesPriceValueNotConfiguredRows: 3
    });
    expect(inventory.summary.quantityByUnit).toEqual([
      { unit: 'kg', quantityAvailableRows: 2, quantityNotConfiguredRows: 0, knownQuantity: 4, totalQuantity: 4 },
      { unit: '箱', quantityAvailableRows: 2, quantityNotConfiguredRows: 0, knownQuantity: 9, totalQuantity: 9 },
      { unit: '件', quantityAvailableRows: 0, quantityNotConfiguredRows: 1, knownQuantity: 0, totalQuantity: null }
    ]);
    expect(inventory.pagination).toMatchObject({ total: 5, returned: 5, hasMore: false });
    expect(inventory.rows).toContainEqual(expect.objectContaining({ factory: expect.objectContaining({ id: 'FA-A' }), item: expect.objectContaining({ id: 'P-1', unit: 'kg' }), batchNo: 'NEW', quantity: 3, unit: 'kg', costValue: expect.objectContaining({ status: 'configured', amountCents: 0 }), salesPriceValue: expect.objectContaining({ status: 'configured', amountCents: 1200 }) }));
    expect(inventory.rows).toContainEqual(expect.objectContaining({ factory: expect.objectContaining({ id: 'FA-A' }), item: expect.objectContaining({ id: 'P-2' }), batchNo: 'PKG', quantity: 4, costValue: expect.objectContaining({ status: 'not_configured', amountCents: null }) }));
    expect(inventory.rows).toContainEqual(expect.objectContaining({ item: expect.objectContaining({ id: 'P-3', unit: '件' }), batchNo: 'NULL-COST', quantity: 5, unit: '箱', costValue: expect.objectContaining({ status: 'not_configured', amountCents: null, reason: 'unit_mismatch' }), salesPriceValue: expect.objectContaining({ status: 'not_configured', amountCents: null, reason: 'unit_mismatch' }) }));
    expect(inventory.rows).toContainEqual(expect.objectContaining({ item: expect.objectContaining({ id: 'P-4' }), batchNo: 'NULL-QUANTITY', quantity: null, quantityStatus: 'not_available', costValue: expect.objectContaining({ status: 'not_configured', amountCents: null }) }));
    expect(JSON.stringify(inventory)).not.toContain('should-not-leak');

    const rawOnly = await getMcpFactoryInventory(db, { materialType: '原料' });
    expect(rawOnly.rows).toEqual([expect.objectContaining({ factory: expect.objectContaining({ id: 'FA-B' }), batchNo: 'B-RAW' })]);
    const exact = await getMcpFactoryInventory(db, { cutoffDate: '2026-08-01', factoryId: 'FA-A' });
    expect(exact.metricBasis).toBe('exact_factory_inventory_snapshot_date');
    expect(exact.rows).toEqual([expect.objectContaining({ batchNo: 'OLD', quantity: 2 })]);
  });

  it('keeps a same-unit overall total, but fails closed for rows without a snapshot unit across all pages', async () => {
    const db = await setup();
    await db.database.prepare("UPDATE factory_inventory_snapshots SET data_json = jsonb_set(data_json, '{unit}', '\"kg\"'::jsonb) WHERE id IN ('F-A-MISSING', 'F-A-NULL-COST', 'F-A-NULL-QUANTITY')").run();
    const sameUnit = await getMcpFactoryInventory(db, { factoryId: 'FA-A', page: 2, pageSize: 1 });
    expect(sameUnit.pagination).toMatchObject({ total: 4, returned: 1, hasMore: true });
    expect(sameUnit.summary).toMatchObject({ knownQuantity: 12, totalQuantity: null, quantityAggregationStatus: 'configured', quantityAggregationReason: null });
    expect(sameUnit.summary.quantityByUnit).toEqual([
      { unit: 'kg', quantityAvailableRows: 3, quantityNotConfiguredRows: 1, knownQuantity: 12, totalQuantity: null }
    ]);

    await db.database.prepare("UPDATE factory_inventory_snapshots SET data_json = data_json - 'unit' WHERE id = 'F-A-MISSING'").run();
    const unknownUnit = await getMcpFactoryInventory(db, { factoryId: 'FA-A', page: 1, pageSize: 1 });
    expect(unknownUnit.summary).toMatchObject({ knownQuantity: null, totalQuantity: null, quantityAggregationStatus: 'not_additive', quantityAggregationReason: '有 1 行未配置计量单位，不能形成整体数量汇总。' });
    expect(unknownUnit.rows).toContainEqual(expect.objectContaining({ batchNo: 'NEW', unit: 'kg' }));
  });
});
