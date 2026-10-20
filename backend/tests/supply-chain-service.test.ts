import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase, type StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { encryptCredentialPayload } from '../src/workflows/integrations/credentialVault.js';
import { getSupplyChainConfig, getSupplyChainDashboard, saveSupplyChainConfig, syncSupplyChain, type SupplyChainSourceLoader } from '../src/workflows/supplyChain/service.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const key = Buffer.alloc(32, 7);
const tableIds = { warehouses: 'tblWarehouses', batches: 'tblBatches', periods: 'tblPeriods', policies: 'tblPolicies', arrivals: 'tblArrivals' };
const configuration = { expectedRevision: 0, enabled: true, sourceUrl: 'https://demo.feishu.cn/base/BaseSupply123', tableIds, syncIntervalMinutes: 1440 };
const warehouse = { record_id: 'recWarehouse', fields: { 仓库编号: 'WH-SC-01', 仓库名称: '本地测试仓', 填报频率: '每周', 状态: '启用' } };
const batch = { record_id: 'recBatch', fields: { 批次编号: 'LOT-01', 仓库: { record_ids: ['recWarehouse'] }, 货品编号: 'GOOD-01', 生产日期: '2026-01-01', 到期日期: '2027-01-01', 单位货值: 12, 币种: 'CNY', 状态: '可用' } };
const period = { record_id: 'recPeriod', fields: { 所属批次: { record_ids: ['recBatch'] }, 开始日期: '2026-09-01', 结束日期: '2026-09-07', 期初: 10, 入库: 2, 销售出库: 1, 其他出库: 0, 调整: 0, 盘点结存: 11, 已确认: true } };
type Records = Awaited<ReturnType<SupplyChainSourceLoader>>['records'];
function loader(records: Partial<Records> = {}): SupplyChainSourceLoader {
  return async () => ({ baseToken: 'BaseSupply123', tableRevisions: {}, fields: {}, records: {
    warehouseRecords: [warehouse], batchRecords: [batch], periodRecords: [period], policyRecords: [], arrivalRecords: [], ...records
  } });
}

describe('supply-chain Feishu snapshots', () => {
  const databases: StagingDatabase[] = [];
  const directories: string[] = [];
  afterEach(async () => {
    for (const db of databases.splice(0)) await db.close();
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  });
  async function setup() {
    const directory = mkdtempSync(join(tmpdir(), 'supply-chain-test-'));
    directories.push(directory);
    const db = openStagingDatabase(await testDatabaseUrl(join(directory, 'db')));
    databases.push(db);
    await runMigrations(db);
    const encrypted = encryptCredentialPayload({ appSecret: 'synthetic-secret' }, key, 'feishu-assessment').encryptedPayload;
    await db.query("INSERT INTO assessment_integrations (id,config_json,secret,revision) VALUES ('feishu',$1::jsonb,$2,1)", [JSON.stringify({ appId: 'cli_test' }), encrypted]);
    await db.query("INSERT INTO products (product_id,product_code,product_name,status,data_json) VALUES ('PROD-1','PROD-1','测试产品','启用',$1::jsonb)", [JSON.stringify({ productId: 'PROD-1', productCode: 'PROD-1', productName: '测试产品', unit: '件' })]);
    await db.query("INSERT INTO sales_units (id,product_id,sales_unit_code,status,data_json) VALUES ('GOOD-1','PROD-1','GOOD-01','启用',$1::jsonb)", [JSON.stringify({ id: 'GOOD-1', name: '测试货品', unit: '件' })]);
    return db;
  }

  it('uses config CAS, keeps immutable versions, and preserves the last snapshot on failure', async () => {
    const db = await setup();
    expect((await getSupplyChainConfig(db)).configured).toBe(false);
    await saveSupplyChainConfig(db, configuration, 'test-user');
    await expect(saveSupplyChainConfig(db, configuration, 'test-user')).rejects.toMatchObject({ code: 'CONFIG_CHANGED' });
    const initialEmpty = await syncSupplyChain(db, key, 'test-user', loader({ warehouseRecords: [], batchRecords: [], periodRecords: [] }));
    expect(initialEmpty?.versionId).toBeNull();
    const first = await syncSupplyChain(db, key, 'test-user', loader());
    expect(first).toMatchObject({ unchanged: false, issueCount: 0 });
    const second = await syncSupplyChain(db, key, 'test-user', loader());
    expect(second).toMatchObject({ unchanged: true, versionId: first?.versionId });
    expect((await db.query('SELECT id FROM supply_chain_versions')).rows).toHaveLength(1);
    const dashboard = await getSupplyChainDashboard(db, '2026-09-08', false);
    expect(dashboard.batches[0]?.unitValue).toBeNull();
    expect(dashboard.batches[0]?.inventoryValue).toBeNull();
    expect(dashboard.summary?.inventoryValueByCurrency?.[0]?.total).toBeNull();
    await expect(syncSupplyChain(db, key, 'test-user', async () => { throw new Error('synthetic-secret-must-stay-private'); })).rejects.toMatchObject({ code: 'SYNC_FAILED' });
    const config = await getSupplyChainConfig(db);
    expect(config.lastSyncStatus).toBe('failed');
    expect(JSON.stringify(config)).not.toContain('synthetic-secret');
    const failedDashboard = await getSupplyChainDashboard(db, '2026-09-08');
    expect(failedDashboard.versionId).toBe(first?.versionId);
    expect(failedDashboard.reliable).toBe(false);
    expect(failedDashboard.lastSyncStatus).toBe('failed');
    expect(failedDashboard.forecasts.every(forecast => forecast.status === 'blocked' && forecast.suggestedProduction === null)).toBe(true);
    await expect(syncSupplyChain(db, key, 'test-user', loader({ warehouseRecords: [], batchRecords: [], periodRecords: [] }))).rejects.toMatchObject({ code: 'CONFIRMED_PERIOD_REMOVED' });
    expect((await db.query('SELECT id FROM supply_chain_versions')).rows).toHaveLength(1);
  });

  it('rejects removal of a confirmed period but permits updates in historical months', async () => {
    const db = await setup();
    await saveSupplyChainConfig(db, configuration, 'test-user');
    const first = await syncSupplyChain(db, key, 'test-user', loader());
    const replacement = { ...period, record_id: 'recReplacement', fields: { ...period.fields, 开始日期: '2026-09-08', 结束日期: '2026-09-14' } };
    await expect(syncSupplyChain(db, key, 'test-user', loader({ periodRecords: [replacement] }))).rejects.toMatchObject({ code: 'CONFIRMED_PERIOD_REMOVED' });
    await db.query("INSERT INTO month_close_batches (id,settlement_month,locked,status,diff_json,data_json) VALUES ('CLOSE-1','2026-09',1,'已锁账','{}'::jsonb,'{}'::jsonb)");
    const invalidPeriod = { ...period, fields: { ...period.fields, 盘点结存: 10 } };
    await expect(syncSupplyChain(db, key, 'test-user', loader({ periodRecords: [invalidPeriod] }))).rejects.toMatchObject({ code: 'LEDGER_INVALID' });
    const changedPeriod = { ...period, fields: { ...period.fields, 销售出库: 2, 盘点结存: 10 } };
    await expect(syncSupplyChain(db, key, 'test-user', loader({ periodRecords: [changedPeriod] }))).resolves.toMatchObject({ versionId: expect.any(String) });
    expect((await getSupplyChainDashboard(db, '2026-09-08')).versionId).not.toBe(first?.versionId);
  });

  it('serializes concurrent pulls and permits historical good renames while rejecting changed composition or units', async () => {
    const db = await setup();
    await saveSupplyChainConfig(db, configuration, 'test-user');
    let release!: () => void;
    let entered!: () => void;
    const waitForLoader = new Promise<void>(resolve => { release = resolve; });
    const loaderEntered = new Promise<void>(resolve => { entered = resolve; });
    const held: SupplyChainSourceLoader = async (config, client) => {
      entered();
      await waitForLoader;
      return loader()(config, client);
    };
    const pending = syncSupplyChain(db, key, 'first', held);
    await loaderEntered;
    await expect(syncSupplyChain(db, key, 'second', loader())).rejects.toMatchObject({ code: 'SYNC_RUNNING' });
    await db.query("UPDATE assessment_integrations SET revision=revision+1 WHERE id='feishu'");
    release();
    await expect(pending).rejects.toMatchObject({ code: 'CREDENTIAL_CHANGED' });
    expect((await db.query('SELECT id FROM supply_chain_versions')).rows).toHaveLength(0);
    await syncSupplyChain(db, key, 'test-user', loader());
    await db.query("UPDATE sales_units SET data_json=$1::jsonb WHERE id='GOOD-1'", [JSON.stringify({ id: 'GOOD-1', name: '已更名货品', unit: '件' })]);
    const renamed = await syncSupplyChain(db, key, 'test-user', loader());
    expect(renamed).toMatchObject({ versionId: expect.any(String) });
    await db.query("UPDATE sales_units SET data_json=$1::jsonb WHERE id='GOOD-1'", [JSON.stringify({ id: 'GOOD-1', name: '已更名货品', unit: '箱' })]);
    await expect(syncSupplyChain(db, key, 'test-user', loader())).rejects.toMatchObject({ code: 'HISTORICAL_GOOD_CHANGED' });
    await db.query("UPDATE sales_units SET data_json=$1::jsonb WHERE id='GOOD-1'", [JSON.stringify({ id: 'GOOD-1', name: '已更名货品', unit: '件' })]);
    await db.query("INSERT INTO sales_unit_components (id,sales_unit_id,product_id,quantity,data_json) VALUES ('COMP-1','GOOD-1','PROD-1',2,'{}'::jsonb)");
    await expect(syncSupplyChain(db, key, 'test-user', loader())).rejects.toMatchObject({ code: 'HISTORICAL_GOOD_CHANGED' });
    expect((await getSupplyChainDashboard(db, '2026-09-08')).versionId).toBe(renamed?.versionId);
  });

  it('excludes Chinese-archived goods and products, failing closed for their Feishu references', async () => {
    const archivedGoodDb = await setup();
    await saveSupplyChainConfig(archivedGoodDb, configuration, 'test-user');
    await archivedGoodDb.query("UPDATE sales_units SET status='已归档' WHERE id='GOOD-1'");
    await expect(syncSupplyChain(archivedGoodDb, key, 'test-user', loader())).rejects.toMatchObject({ code: 'SOURCE_RECORDS_INVALID' });
    expect(await getSupplyChainDashboard(archivedGoodDb, '2026-09-08')).toMatchObject({ versionId: null, reliable: false });

    const archivedProductDb = await setup();
    await saveSupplyChainConfig(archivedProductDb, configuration, 'test-user');
    await archivedProductDb.query("UPDATE products SET status='已归档' WHERE product_id='PROD-1'");
    await expect(syncSupplyChain(archivedProductDb, key, 'test-user', loader())).rejects.toMatchObject({ code: 'LEDGER_INVALID' });
    expect(await getSupplyChainDashboard(archivedProductDb, '2026-09-08')).toMatchObject({ versionId: null, reliable: false });
  });

  it('rejects invalid source records but permits first imports into historical months', async () => {
    const db = await setup();
    await saveSupplyChainConfig(db, configuration, 'test-user');
    const badBatch = { ...batch, fields: { ...batch.fields, 货品编号: 'UNKNOWN-GOOD' } };
    await expect(syncSupplyChain(db, key, 'test-user', loader({ batchRecords: [badBatch] }))).rejects.toMatchObject({ code: 'SOURCE_RECORDS_INVALID' });
    expect((await getSupplyChainDashboard(db)).issues.length).toBeGreaterThan(0);
    expect((await db.query('SELECT id FROM supply_chain_versions')).rows).toHaveLength(0);
    await db.query("INSERT INTO month_close_batches (id,settlement_month,locked,status,diff_json,data_json) VALUES ('CLOSE-2','2026-09',1,'已锁账','{}'::jsonb,'{}'::jsonb)");
    await expect(syncSupplyChain(db, key, 'test-user', loader())).resolves.toMatchObject({ versionId: expect.any(String) });
    expect((await db.query('SELECT id FROM supply_chain_versions')).rows).toHaveLength(1);
  });

  it('ignores unrelated incomplete sales units while retaining source record links', async () => {
    const db = await setup();
    await db.query("INSERT INTO sales_units (id,product_id,sales_unit_code,status,data_json) VALUES ('UNRELATED','PROD-1','UNRELATED-01','启用','{}'::jsonb)");
    await saveSupplyChainConfig(db, configuration, 'test-user');
    await syncSupplyChain(db, key, 'test-user', loader());
    const dashboard = await getSupplyChainDashboard(db, '2026-09-08', true);
    expect(dashboard.goods.map(good => good.code)).toEqual(['GOOD-01']);
    expect(dashboard.batches[0]?.sourceRecordUrl).toContain('record=recBatch');
    expect(dashboard.periods[0]?.sourceRecordUrl).toContain('record=recPeriod');
  });

  it('keeps a successful snapshot current when only enablement or cadence changes', async () => {
    const db = await setup();
    await saveSupplyChainConfig(db, configuration, 'test-user');
    const synced = await syncSupplyChain(db, key, 'test-user', loader());
    await saveSupplyChainConfig(db, { ...configuration, expectedRevision: 1, enabled: false, syncIntervalMinutes: 720 }, 'test-user');
    const config = await getSupplyChainConfig(db);
    expect(config).toMatchObject({ enabled: false, revision: 2, lastSyncStatus: 'success' });
    const dashboard = await getSupplyChainDashboard(db, '2026-09-08');
    expect(dashboard).toMatchObject({ versionId: synced?.versionId, dataStatus: 'current', reliable: true, sourceChanged: false });
  });

  it('keeps quality warnings visible without globally invalidating the saved snapshot', async () => {
    const db = await setup();
    await saveSupplyChainConfig(db, configuration, 'test-user');
    const draft = { ...period, record_id: 'recDraft', fields: { ...period.fields, 开始日期: '2026-09-08', 结束日期: '2026-09-14', 期初: 11, 入库: 0, 销售出库: 0, 盘点结存: 11, 已确认: false } };
    await syncSupplyChain(db, key, 'test-user', loader({ periodRecords: [period, draft] }));
    const dashboard = await getSupplyChainDashboard(db, '2026-09-08');
    expect(dashboard.issues.some(issue => issue.code === 'PERIOD_UNCONFIRMED' && issue.severity === 'warning')).toBe(true);
    expect(dashboard).toMatchObject({ dataStatus: 'current', reliable: true });
  });

  it('marks a snapshot with no confirmed periods as incomplete and blocks production recommendations', async () => {
    const db = await setup();
    await saveSupplyChainConfig(db, configuration, 'test-user');
    const draft = { ...period, fields: { ...period.fields, 已确认: false } };
    await syncSupplyChain(db, key, 'test-user', loader({ periodRecords: [draft] }));
    const dashboard = await getSupplyChainDashboard(db, '2026-09-08');
    expect(dashboard).toMatchObject({ reliable: false, summary: expect.objectContaining({ confirmedPeriodCount: 0, readyForecastCount: 0 }) });
    expect(dashboard.forecasts.every(forecast => forecast.status === 'blocked' && forecast.suggestedProduction === null)).toBe(true);
  });

  it('uses the current configured source as the dashboard entry while retaining historical record links', async () => {
    const db = await setup();
    await saveSupplyChainConfig(db, configuration, 'test-user');
    await syncSupplyChain(db, key, 'test-user', loader());
    const nextSourceUrl = 'https://demo.feishu.cn/base/BaseSupply456';
    await saveSupplyChainConfig(db, { ...configuration, expectedRevision: 1, sourceUrl: nextSourceUrl }, 'test-user');
    const dashboard = await getSupplyChainDashboard(db, '2026-09-08', true);
    expect(dashboard).toMatchObject({ sourceUrl: nextSourceUrl, versionSourceUrl: configuration.sourceUrl, sourceChanged: true });
    expect(dashboard.batches[0]?.sourceRecordUrl).toContain('BaseSupply123');
    expect(dashboard.periods[0]?.sourceRecordUrl).toContain('BaseSupply123');
  });
});
