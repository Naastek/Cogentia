import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { verifiedMaintenanceBackupEnv } from './helpers/maintenanceBackup.js';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'repair-legacy-pending-goods.mjs');
const wrapperPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'repair-legacy-pending-goods.sh');

function goodsData(input: {
  id: string;
  code: string;
  name: string;
  status?: string;
  components?: Array<{ productId: string; productCode: string; productName: string; quantity: number }>;
}) {
  return JSON.stringify({
    salesUnitId: input.id,
    salesUnitCode: input.code,
    name: input.name,
    status: input.status ?? '启用',
    listingStatus: input.status ?? '启用',
    components: input.components ?? [],
    componentsSummary: ''
  });
}

describe('legacy pending goods repair script', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('requires explicit post-backup confirmation and is executable', () => {
    expect(() => accessSync(scriptPath, constants.X_OK)).not.toThrow();
    expect(() => accessSync(wrapperPath, constants.X_OK)).not.toThrow();
    const result = spawnSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://unused' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_PENDING_GOODS_REPAIR=YES');
  });

  it('uses the application lock order for explicit status backfills', () => {
    const source = readFileSync(scriptPath, 'utf8');
    const domainLock = source.indexOf("sales-unit-warehouse-code-import', 0");
    const goodsLock = source.indexOf('`sales-unit:${id}`', domainLock);
    const codeLock = source.indexOf('`sales-unit-code:${code}`', goodsLock);
    const warehouseCodeLock = source.indexOf('`sales-unit-warehouse-code:${code}`', codeLock);
    const lockedValidation = source.indexOf('FOR UPDATE OF legacy, mapping', warehouseCodeLock);
    expect([domainLock, goodsLock, codeLock, warehouseCodeLock, lockedValidation].every((index) => index >= 0)).toBe(true);
    expect(domainLock).toBeLessThan(goodsLock);
    expect(goodsLock).toBeLessThan(codeLock);
    expect(codeLock).toBeLessThan(warehouseCodeLock);
    expect(warehouseCodeLock).toBeLessThan(lockedValidation);
  });

  it('merges duplicate SU placeholders, repairs standalone codes and names, and is idempotent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-repair-pending-goods-'));
    dirs.push(dir);
    const databaseUrl = await testDatabaseUrl(join(dir, 'repair-pending-goods.sqlite'));
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    await seedDefaultTestUsers(db);

    await db.database.prepare(
      `INSERT INTO products (product_id, product_code, product_name, status, data_json)
       VALUES ('P-HMR', 'P-HMR', '黑米奶', '启用', '{"productId":"P-HMR","productCode":"P-HMR","productName":"黑米奶","status":"启用"}')`
    ).run();
    await db.database.prepare(
      `INSERT INTO warehouses (id, name, status, data_json)
       VALUES ('WH-1', '测试仓库', 'active', '{"id":"WH-1","name":"测试仓库","status":"active"}')`
    ).run();
    await db.database.prepare(
      `INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json)
       VALUES (?, 'P-HMR', ?, '启用', ?)`
    ).run(
      'SU-FORMAL-HMR2',
      'FZ-HMR-1BAG*2',
      goodsData({
        id: 'SU-FORMAL-HMR2',
        code: 'FZ-HMR-1BAG*2',
        name: '黑米奶*2袋',
        components: [{ productId: 'P-HMR', productCode: 'P-HMR', productName: '黑米奶', quantity: 2 }]
      })
    );
    await db.database.prepare(
      `INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json)
       VALUES ('SUC-HMR2', 'SU-FORMAL-HMR2', 'P-HMR', 2, '{}')`
    ).run();

    for (const [id, importedName] of [
      ['SU-059B70DE', '馥植黑米奶180g*2袋'],
      ['SU-ABCDEF12', '导入的新货品名称']
    ]) {
      await db.database.prepare(
        `INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
         VALUES (?, '', ?, '停用', ?)`
      ).run(id, id, goodsData({ id, code: id, name: importedName, status: '停用' }));
    }
    await db.database.prepare(
      `INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
       VALUES ('SU-LEGACY-STATUS', '', 'FZ-LEGACY-STATUS', '停用', ?)`
    ).run(goodsData({ id: 'SU-LEGACY-STATUS', code: 'FZ-LEGACY-STATUS', name: '历史待校正货品', status: '停用' }));
    await db.database.prepare(
      `INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
       VALUES ('SU-NORMAL', '', 'FZ-NORMAL', '启用', ?)`
    ).run(goodsData({ id: 'SU-NORMAL', code: 'FZ-NORMAL', name: '普通启用货品' }));
    await db.database.prepare(
      `INSERT INTO sales_unit_warehouse_codes
       (id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json)
       VALUES
       ('SUWC-HMR2', 'FZ-HMR-1BAG*2', '馥植黑米奶180g*2袋', 'WH-1', 'SU-059B70DE', '有效', '{}'),
       ('SUWC-NEW', 'FZ-NEW-2BAG', '导入的新货品名称', 'WH-1', 'SU-ABCDEF12', '有效', '{}'),
       ('SUWC-LEGACY-STATUS', 'FZ-LEGACY-STATUS', '历史待校正货品', 'WH-1', 'SU-LEGACY-STATUS', '有效', '{}'),
       ('SUWC-NORMAL', 'FZ-NORMAL', '普通启用货品', 'WH-1', 'SU-NORMAL', '有效', '{}')`
    ).run();
    await db.database.prepare(
      `INSERT INTO warehouse_outbound_lines
       (id, batch_id, warehouse_id, sales_unit_id, source_sku_code, source_product_name, quantity, outbound_date, status, data_json)
       VALUES ('OBL-HMR2', 'OBI-1', 'WH-1', 'SU-059B70DE', 'FZ-HMR-1BAG*2', '馥植黑米奶180g*2袋', 1, '2026-07-30', 'active', '{}')`
    ).run();
    await db.close();

    const env = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      CONFIRM_PENDING_GOODS_REPAIR: 'YES',
      PENDING_STATUS_BACKFILL_CODES: 'FZ-LEGACY-STATUS',
      EXPECTED_PENDING_STATUS_BACKFILL_COUNT: '1',
      ...verifiedMaintenanceBackupEnv(dir)
    };
    const dryRun = execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', env });
    expect(dryRun).toContain('mode: dry-run');
    const afterDryRun = openStagingDatabase(databaseUrl);
    expect(await afterDryRun.database.prepare("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '修正历史待维护货品'").get()).toEqual({ count: 0 });
    await afterDryRun.close();
    const firstOutput = execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env });
    expect(firstOutput).toContain('merged into existing goods: 1');
    expect(firstOutput).toContain('repaired as pending goods: 1');
    expect(firstOutput).toContain('backfilled missing pending status: 1');

    const repaired = openStagingDatabase(databaseUrl);
    expect(await repaired.database.prepare(
      "SELECT sales_unit_id FROM sales_unit_warehouse_codes WHERE id = 'SUWC-HMR2'"
    ).get()).toEqual({ sales_unit_id: 'SU-FORMAL-HMR2' });
    expect(await repaired.database.prepare(
      "SELECT sales_unit_id FROM warehouse_outbound_lines WHERE id = 'OBL-HMR2'"
    ).get()).toEqual({ sales_unit_id: 'SU-FORMAL-HMR2' });
    const archived = await repaired.database.prepare(
      "SELECT status, data_json FROM sales_units_optional WHERE id = 'SU-059B70DE'"
    ).get() as { status: string; data_json: string };
    expect(archived.status).toBe('已归档');
    expect(typeof archived.data_json === 'string' ? JSON.parse(archived.data_json) : archived.data_json).toMatchObject({
      status: '已归档',
      mergedIntoSalesUnitId: 'SU-FORMAL-HMR2',
      mergedIntoGoodsCode: 'FZ-HMR-1BAG*2'
    });

    const pending = await repaired.database.prepare(
      "SELECT sales_unit_code, status, data_json FROM sales_units_optional WHERE id = 'SU-ABCDEF12'"
    ).get() as { sales_unit_code: string; status: string; data_json: string };
    expect(pending.sales_unit_code).toBe('FZ-NEW-2BAG');
    expect(pending.status).toBe('停用');
    expect(typeof pending.data_json === 'string' ? JSON.parse(pending.data_json) : pending.data_json).toMatchObject({
      salesUnitId: 'SU-ABCDEF12',
      salesUnitCode: 'FZ-NEW-2BAG',
      name: '导入的新货品名称',
      codeReviewStatus: 'pending',
      codeReviewLabel: '待校正货品编号与组成产品',
      owner: 'U-ECM-01 / 陈君权',
      importedSourceCode: 'FZ-NEW-2BAG',
      createdFrom: 'legacy_warehouse_code_repair'
    });
    const statusBackfill = await repaired.database.prepare(
      "SELECT status, data_json FROM sales_units_optional WHERE id = 'SU-LEGACY-STATUS'"
    ).get() as { status: string; data_json: string };
    expect(statusBackfill.status).toBe('停用');
    expect(typeof statusBackfill.data_json === 'string' ? JSON.parse(statusBackfill.data_json) : statusBackfill.data_json).toMatchObject({
      salesUnitId: 'SU-LEGACY-STATUS',
      salesUnitCode: 'FZ-LEGACY-STATUS',
      name: '历史待校正货品',
      codeReviewStatus: 'pending',
      codeReviewLabel: '待校正货品编号与组成产品'
    });
    const normal = await repaired.database.prepare(
      "SELECT status, data_json FROM sales_units_optional WHERE id = 'SU-NORMAL'"
    ).get() as { status: string; data_json: string };
    expect(normal.status).toBe('启用');
    expect(typeof normal.data_json === 'string' ? JSON.parse(normal.data_json) : normal.data_json).not.toHaveProperty('codeReviewStatus');
    expect(await repaired.database.prepare(
      "SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '修正历史待维护货品'"
    ).get()).toEqual({ count: 3 });
    await repaired.close();

    const secondOutput = execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env });
    expect(secondOutput).toContain('all legacy pending goods already current');
    const afterSecond = openStagingDatabase(databaseUrl);
    expect(await afterSecond.database.prepare(
      "SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '修正历史待维护货品'"
    ).get()).toEqual({ count: 3 });
    await afterSecond.close();
  });
});
