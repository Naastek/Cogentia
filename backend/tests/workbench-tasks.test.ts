import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { listSalesExceptions } from '../src/workflows/salesData/exceptions.js';
import { getWorkbenchTasks, type WorkbenchTaskActor } from '../src/workflows/workbenchTasks.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const salesActor: WorkbenchTaskActor = { id: 'U-SALES', roleId: 'sales', permissions: ['salesData.view'], visiblePages: ['sales.sales-exceptions'] };
const contentActor: WorkbenchTaskActor = { id: 'U-CONTENT', roleId: 'content', permissions: ['content.view'], visiblePages: ['content.content-videos'] };
const inventoryActor: WorkbenchTaskActor = { id: 'U-INVENTORY', roleId: 'inventory', permissions: ['inventory.view'], visiblePages: ['inventory.inventory'] };

describe('workbench task read model', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-workbench-tasks-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'workbench.sqlite')) });
    apps.push(app);
    return app.locals.stagingDatabase as StagingDatabase;
  }

  async function seedSalesExceptions(database: StagingDatabase) {
    const insert = database.database.prepare(`INSERT INTO staged_sales_orders
      (id, platform, shop_id, order_no, normalized_order_no, version_no, status, data_json)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)`);
    const order = (id: string, status: string, settlementMonth: string) => ({
      id,
      platform: 'douyin',
      shopId: 'SHOP-1',
      orderNo: id,
      status,
      settlementMonth,
      sourceFingerprint: id,
      packageCount: 1,
      warehouseCount: 1,
      packages: [`PKG-${id}`],
      warehouses: ['华东仓'],
      postedLineCount: 1,
      updatedAt: '2026-08-18T00:00:00.000Z',
      platformAmountCents: 12345,
      warehouseAmountCents: 0,
      differenceCents: -12345
    });
    for (const [id, status, month] of [
      ['ORDER-WAIT-1', 'waiting_platform', '2026-08'],
      ['ORDER-WAIT-2', 'waiting_platform', '2026-08'],
      ['ORDER-WAIT-OLD', 'waiting_platform', '2026-07'],
      ['ORDER-IDENTITY', 'identity_conflict', '2026-08']
    ]) {
      await insert.run(id, 'douyin', 'SHOP-1', id, id.toLowerCase(), status, JSON.stringify(order(id, status, month)));
    }
  }

  it('uses the target exception filter for order counts and never returns monetary fields', async () => {
    const database = await setup();
    await seedSalesExceptions(database);

    const result = await getWorkbenchTasks(database, salesActor, { month: '2026-08' });
    const platformWaiting = result.tasks.find((item) => item.kind === 'reconciliation_waiting_platform');
    const identityConflict = result.tasks.find((item) => item.kind === 'sales_identity_conflict');
    const targetQueue = await listSalesExceptions(database, { month: '2026-08', state: 'waiting_platform', page: 1, pageSize: 20 }, false);

    expect(platformWaiting).toMatchObject({
      count: 2,
      status: 'available',
      unit: 'orders',
      scope: { dateBasis: 'settlement_month', period: '2026-08', filters: { month: '2026-08', state: 'waiting_platform' } },
      deepLink: '/sales/exceptions?month=2026-08&state=waiting_platform'
    });
    expect(identityConflict).toMatchObject({ count: 1, deepLink: '/sales/exceptions?month=2026-08&state=identity_conflict' });
    expect(platformWaiting?.count).toBe(targetQueue.total);
    expect(JSON.stringify(result)).not.toMatch(/Amount|Cents|12345|PKG-/);
  });

  it('omits task sources the effective actor cannot access', async () => {
    const database = await setup();
    await seedSalesExceptions(database);
    await database.database.prepare("INSERT INTO warehouses(id, name, status, data_json) VALUES ('WH-SNAPSHOT', '有最新快照仓', 'active', '{}'), ('WH-EMPTY', '缺最新快照仓', 'active', '{}')").run();
    await database.database.prepare(`INSERT INTO warehouse_goods_inventory_snapshots
      (id, cutoff_date, warehouse_id, goods_id, goods_code, goods_name, quantity, status, data_json)
      VALUES ('WGIS-LATEST', '2099-01-01', 'WH-SNAPSHOT', 'G-1', 'G-1', '快照货品', 1, 'active', '{}')`).run();
    const activeWarehouseCount = await database.database.prepare("SELECT COUNT(*)::int AS count FROM warehouses WHERE status IN ('active', '启用')").get<{ count: number }>();

    const result = await getWorkbenchTasks(database, inventoryActor);

    expect(result.tasks.map((item) => item.kind)).toEqual(['warehouse_snapshot_missing']);
    expect(result.tasks[0]).toMatchObject({
      count: Number(activeWarehouseCount?.count ?? 0) - 1,
      unit: 'warehouses',
      status: 'available',
      scope: { period: '2099-01-01', filters: { workspace: 'warehouses', snapshot: 'missing', cutoffDate: '2099-01-01' } },
      deepLink: '/inventory?workspace=warehouses&snapshot=missing&cutoffDate=2099-01-01'
    });
  });

  it('distinguishes empty queues and an unavailable source error from a zero count', async () => {
    const database = await setup();
    const empty = await getWorkbenchTasks(database, contentActor);
    expect(empty.tasks).toHaveLength(2);
    expect(empty.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'content_identity_unmatched', count: 0, status: 'empty' }),
      expect.objectContaining({ kind: 'content_identity_pending', count: 0, status: 'empty' })
    ]));

    const unavailableDatabase = {
      database: { prepare: () => { throw new Error('inventory source unavailable'); } }
    } as unknown as StagingDatabase;
    const failed = await getWorkbenchTasks(unavailableDatabase, inventoryActor);
    expect(failed.tasks).toEqual([expect.objectContaining({ kind: 'warehouse_snapshot_missing', count: null, status: 'error' })]);
  });

  it('rejects a global month that is not a calendar month', async () => {
    const database = await setup();
    await expect(getWorkbenchTasks(database, salesActor, { month: '2026-13' })).rejects.toThrow('month 必须是 YYYY-MM。');
  });
});
