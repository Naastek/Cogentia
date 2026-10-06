import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createPostgresRepositories } from '../src/db/repositories/postgresRepositories.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import request from './helpers/request.js';

describe('inventory batch read contract', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  beforeAll(async () => {
    app = await createApp({ databaseUrl: await testDatabaseUrl() });
    const db = app.locals.stagingDatabase!;
    await seedDefaultTestUsers(db);
    await db.query(`INSERT INTO warehouses(id,name,status,data_json) VALUES ('W-BATCH','当前仓库','启用','{}')`);
    await db.query(`INSERT INTO factories(id,name,status,data_json) VALUES ('F-BATCH','当前工厂','启用','{}')`);
    await db.query(`INSERT INTO products(product_id,product_code,product_name,status,data_json)
      SELECT 'P-BATCH-' || i, 'BATCH-' || i, '批量产品' || i, '启用', '{}'::jsonb FROM generate_series(0,999) i`);
    await db.query(`INSERT INTO inventory_snapshots(id,cutoff_date,warehouse_id,product_id,product_code,product_name,status,data_json)
      SELECT 'I-' || i,'2026-10-01','W-BATCH','P-BATCH-' || i,'BATCH-' || i,'批量产品' || i,'启用',
        jsonb_build_object('productId','P-BATCH-' || i,'warehouseId','W-BATCH','warehouseName','旧仓库','pieceQuantity',3)
      FROM generate_series(0,999) i`);
    await db.query(`INSERT INTO factory_inventory_snapshots(id,cutoff_date,factory_id,product_id,product_code,product_name,material_type,status,data_json)
      SELECT 'F-I-' || i,'2026-10-01','F-BATCH','P-BATCH-' || i,'BATCH-' || i,'批量产品' || i,'原料','启用',
        jsonb_build_object('productId','P-BATCH-' || i,'factoryId','F-BATCH','factoryName','旧工厂','pieceQuantity',3)
      FROM generate_series(0,999) i`);
    // Latest means the existing date/numeric-version ordering, including future and archived versions.
    for (const table of ['product_cost_versions', 'product_price_versions']) {
      await db.query(`INSERT INTO ${table}(id,product_id,version_no,status,effective_from,data_json)
        SELECT '${table}-' || i || '-' || v, 'P-BATCH-' || i, v, '已归档', '2099-01-01',
          jsonb_build_object('snapshot',CASE
            WHEN v = 'V2' THEN '{"factoryCost":99,"standardPrice":99}'::jsonb
            WHEN i = 1 THEN '{"factoryCost":0,"standardPrice":0}'::jsonb
            WHEN i = 2 THEN '{"factoryCost":"7","estimatedBomCost":2.5,"standardPrice":"8","expectedDealPrice":17}'::jsonb
            ELSE '{"factoryCost":9.99,"standardPrice":10.99}'::jsonb END)
        FROM generate_series(1,999) i CROSS JOIN (VALUES ('V2'), ('V10')) versions(v)`);
    }
  });
  afterAll(async () => { await app?.locals.stagingDatabase?.close(); });

  it.each(['warehouse', 'factory'] as const)('loads 1000 %s snapshots in at most four database queries without changing values', async (kind) => {
    const db = app.locals.stagingDatabase!;
    const repository = createPostgresRepositories(db).inventory;
    const query = vi.spyOn(db.pool, 'query');
    let rows: Array<Record<string, unknown>>;
    try {
      rows = kind === 'warehouse' ? await repository.listSnapshots() : await repository.listFactorySnapshots();
      expect(query.mock.calls.length).toBeLessThanOrEqual(4);
    } finally { query.mockRestore(); }
    expect(rows).toHaveLength(1000);
    const byId = new Map(rows.map(row => [row.productId, row]));
    expect(byId.get('P-BATCH-0')).toMatchObject({ currentCost: null, currentSalesPrice: null, costValue: null, salesPriceValue: null });
    expect(byId.get('P-BATCH-1')).toMatchObject({ currentCost: 0, currentSalesPrice: 0, costValue: 0, remainingValue: 0, salesPriceValue: 0 });
    expect(byId.get('P-BATCH-2')).toMatchObject({ currentCost: 2.5, currentSalesPrice: 17, costValue: 7.5, salesPriceValue: 51 });
    expect(byId.get('P-BATCH-3')).toMatchObject({ currentCost: 9.99, currentSalesPrice: 10.99, costValue: 29.97, salesPriceValue: 32.97 });
    expect(rows.every(row => kind === 'warehouse' ? row.warehouseName === '当前仓库' : row.factoryName === '当前工厂')).toBe(true);
    const empty = kind === 'warehouse' ? await repository.listSnapshots({ warehouseId: 'missing' }) : await repository.listFactorySnapshots({ factoryId: 'missing' });
    expect(empty).toEqual([]);
  });

  it('does not reuse sensitive values across requests', async () => {
    const db = app.locals.stagingDatabase!;
    const repository = createPostgresRepositories(db).inventory;
    const before = await repository.listSnapshots();
    expect(before.find(row => row.productId === 'P-BATCH-4')?.currentCost).toBe(9.99);
    await db.query(`UPDATE product_cost_versions SET data_json = '{"snapshot":{"factoryCost":12}}' WHERE id = 'product_cost_versions-4-V10'`);
    const after = await repository.listSnapshots();
    expect(after.find(row => row.productId === 'P-BATCH-4')?.currentCost).toBe(12);
  });

  it('reads current transaction values with the full version tiebreaker and does not retain them after rollback', async () => {
    const db = app.locals.stagingDatabase!;
    const repository = createPostgresRepositories(db).inventory;
    await expect(db.transaction(async () => {
      await db.query(`INSERT INTO product_cost_versions(id,product_id,version_no,status,effective_from,data_json)
        VALUES ('batch-tiebreak','P-BATCH-3','V010','启用','2099-01-01','{"snapshot":{"factoryCost":77}}')`);
      const tied = await repository.listSnapshots();
      expect(tied.find(row => row.productId === 'P-BATCH-3')?.currentCost).toBe(9.99);
      await db.query(`UPDATE product_cost_versions SET data_json = '{"snapshot":{"factoryCost":12}}' WHERE id = 'product_cost_versions-3-V10'`);
      const changed = await repository.listFactorySnapshots();
      expect(changed.find(row => row.productId === 'P-BATCH-3')?.currentCost).toBe(12);
      throw new Error('synthetic rollback');
    })).rejects.toThrow('synthetic rollback');
    const restored = await repository.listSnapshots();
    expect(restored.find(row => row.productId === 'P-BATCH-3')?.currentCost).toBe(9.99);
  });

  it('preserves historical location names and null values when legacy JSON identities are absent', async () => {
    const db = app.locals.stagingDatabase!;
    const repository = createPostgresRepositories(db).inventory;
    await expect(db.transaction(async () => {
      await db.query(`UPDATE inventory_snapshots SET data_json = data_json || '{"warehouseId":"missing","warehouseName":"历史仓库","productId":""}'::jsonb WHERE id = 'I-999'`);
      await db.query(`UPDATE factory_inventory_snapshots SET data_json = data_json || '{"factoryId":"missing","factoryName":"历史工厂","productId":""}'::jsonb WHERE id = 'F-I-999'`);
      const warehouse = await repository.listSnapshots();
      const factory = await repository.listFactorySnapshots();
      expect(warehouse.find(row => row.warehouseId === 'missing')).toMatchObject({ warehouseName: '历史仓库', currentCost: null, currentSalesPrice: null });
      expect(factory.find(row => row.factoryId === 'missing')).toMatchObject({ factoryName: '历史工厂', currentCost: null, currentSalesPrice: null });
      throw new Error('synthetic rollback');
    })).rejects.toThrow('synthetic rollback');
  });

  it.each([[false,false],[true,false],[false,true],[true,true]])('keeps cost=%s and price=%s independently masked over HTTP', async (cost, price) => {
    const db = app.locals.stagingDatabase!;
    const permissions = ['inventory.view', 'product.view', ...(cost ? ['cost.field.view'] : []), ...(price ? ['price.field.view'] : [])];
    await db.query('UPDATE roles SET permissions_json = $1::jsonb WHERE id = $2', [JSON.stringify(permissions), 'system_admin']);
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
    for (const path of ['/api/inventory/snapshots', '/api/inventory/factory-snapshots']) {
      const response = await request(app).get(path).set('Authorization', `Bearer ${login.body.data.token}`).expect(200);
      const row = response.body.data.find((item: { productId: string }) => item.productId === 'P-BATCH-1');
      for (const key of ['currentCost','costValue','remainingValue']) expect(key in row).toBe(cost);
      for (const key of ['currentSalesPrice','salesPriceValue']) expect(key in row).toBe(price);
    }
  });
});
