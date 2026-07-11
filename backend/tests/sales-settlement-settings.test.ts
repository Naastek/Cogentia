import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveAuditActionPage } from '../src/auth/pagePermissionMap.js';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('sales settlement settings', () => {
  type TestApp = ReturnType<typeof createApp>;
  const apps: TestApp[] = [];
  const dirs: string[] = [];

  afterEach(() => {
    for (const app of apps.splice(0)) {
      app.locals.stagingDatabase?.close();
    }
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function appForTest(options: { futureWriteApisEnabled?: boolean } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sales-settlement-settings-'));
    dirs.push(dir);
    const app = createApp({ dbPath: join(dir, 'staging.sqlite'), futureWriteApisEnabled: options.futureWriteApisEnabled ?? true });
    seedDefaultTestUsers(app.locals.stagingDatabase);
    apps.push(app);
    return app;
  }

  async function tokenFor(app: TestApp, loginAccount: string, password: string, nextPassword?: string) {
    const initial = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
    if (!nextPassword) {
      return initial.body.data.token as string;
    }
    await request(app)
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${initial.body.data.token as string}`)
      .send({ currentPassword: password, newPassword: nextPassword })
      .expect(200);
    const active = await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200);
    return active.body.data.token as string;
  }

  async function salesAssistantToken(app: TestApp) {
    return tokenFor(app, 'wangjiaojiao', 'Demo123!', 'SalesSettlement123!');
  }

  function insertShop(app: TestApp, input: { id: string; category: '自营' | '渠道'; shopType?: string }) {
    const row = {
      id: input.id,
      shopCode: input.id,
      channel: 'manual',
      category: input.category,
      platform: '手工渠道',
      shop: `${input.id} 店铺`,
      owner: 'U-ECM-01 / 陈君权',
      skuMappings: 0,
      frontStoreUrl: '',
      importTemplate: '手工模板',
      salesReportScope: '手工报表',
      settlementEntity: '手工渠道',
      status: '启用',
      ...(input.shopType ? { shopType: input.shopType } : {})
    };
    app.locals.stagingDatabase.database
      .prepare(
        `INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(row.id, row.channel, row.platform, row.shop, row.status, JSON.stringify(row));
  }

  function insertWarehouses(app: TestApp) {
    const insert = app.locals.stagingDatabase.database.prepare(
      `INSERT OR IGNORE INTO warehouses (id, name, status, data_json)
       VALUES (?, ?, '启用', ?)`
    );
    insert.run('WH-AH-CZ', '安徽滁州润佳仓', JSON.stringify({ id: 'WH-AH-CZ', name: '安徽滁州润佳仓', status: '启用' }));
    insert.run('WH-HN-CZ', '湖南郴州景发仓', JSON.stringify({ id: 'WH-HN-CZ', name: '湖南郴州景发仓', status: '启用' }));
  }

  it('preserves legacy channel shops as unclassified while legacy self-operated shops remain self-operated', async () => {
    const app = appForTest();
    insertShop(app, { id: 'SHOP-LEGACY-CHANNEL', category: '渠道' });
    insertShop(app, { id: 'SHOP-LEGACY-SELF', category: '自营' });
    const token = await salesAssistantToken(app);

    const response = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);

    expect(response.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'SHOP-LEGACY-CHANNEL', category: '渠道', shopType: 'unclassified' }),
        expect.objectContaining({ id: 'SHOP-LEGACY-SELF', category: '自营', shopType: 'self_operated' })
      ])
    );
    const stored = app.locals.stagingDatabase.database
      .prepare('SELECT data_json FROM platform_shops WHERE id = ?')
      .get('SHOP-LEGACY-CHANNEL') as { data_json: string };
    expect(JSON.parse(stored.data_json)).not.toHaveProperty('shopType');
  });

  it('allows only dealer price managers to explicitly confirm a shop settlement type', async () => {
    const app = appForTest();
    insertShop(app, { id: 'SHOP-SETTLEMENT', category: '渠道' });
    const salesAssistant = await salesAssistantToken(app);
    const supplyChain = await tokenFor(app, 'liuxiaoyang', 'Demo123!', 'SupplySettlement123!');

    await request(app)
      .patch('/api/platform-shops/SHOP-SETTLEMENT/settlement-type')
      .set('Authorization', `Bearer ${supplyChain}`)
      .send({ shopType: 'dealer' })
      .expect(403);

    const updated = await request(app)
      .patch('/api/platform-shops/SHOP-SETTLEMENT/settlement-type')
      .set('Authorization', `Bearer ${salesAssistant}`)
      .send({ shopType: 'dealer' })
      .expect(200);

    expect(updated.body.data).toMatchObject({ id: 'SHOP-SETTLEMENT', shopType: 'dealer', shopTypeConfirmedBy: '王娇娇' });
    expect(updated.body.data.shopTypeConfirmedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const audit = app.locals.stagingDatabase.database
      .prepare("SELECT action, data_json FROM audit_logs WHERE action = '确认店铺类型' ORDER BY at DESC LIMIT 1")
      .get() as { action: string; data_json: string };
    expect(audit.action).toBe('确认店铺类型');
    expect(JSON.parse(audit.data_json)).toMatchObject({ shopId: 'SHOP-SETTLEMENT', before: 'unclassified', after: 'dealer' });
  });

  it('rejects invalid shop types and keeps the existing type unchanged', async () => {
    const app = appForTest();
    insertShop(app, { id: 'SHOP-INVALID-TYPE', category: '自营' });
    const token = await salesAssistantToken(app);

    const response = await request(app)
      .patch('/api/platform-shops/SHOP-INVALID-TYPE/settlement-type')
      .set('Authorization', `Bearer ${token}`)
      .send({ shopType: 'channel' })
      .expect(400);

    expect(response.body.error.code).toBe('INVALID_PLATFORM_SHOP_TYPE');
    const listed = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
    expect(listed.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'SHOP-INVALID-TYPE', shopType: 'self_operated' })]));
  });

  it('preserves an explicitly confirmed type when an unrelated shop profile field changes', async () => {
    const app = appForTest();
    insertShop(app, { id: 'SHOP-TYPE-SNAPSHOT', category: '渠道' });
    const salesAssistant = await salesAssistantToken(app);
    const admin = await tokenFor(app, 'junyu', 'Admin123321');
    await request(app)
      .patch('/api/platform-shops/SHOP-TYPE-SNAPSHOT/settlement-type')
      .set('Authorization', `Bearer ${salesAssistant}`)
      .send({ shopType: 'dealer' })
      .expect(200);

    const updated = await request(app)
      .patch('/api/platform-shops/SHOP-TYPE-SNAPSHOT')
      .set('Authorization', `Bearer ${admin}`)
      .send({ shop: '经销商档案新名称' })
      .expect(200);

    expect(updated.body.data).toMatchObject({ shop: '经销商档案新名称', shopType: 'dealer', shopTypeConfirmedBy: '王娇娇' });
  });

  it('creates additive indexed warehouse sales rule storage', () => {
    const app = appForTest();
    const columns = app.locals.stagingDatabase.database.prepare('PRAGMA table_info(warehouse_sales_rules)').all() as Array<{ name: string }>;
    const indexes = app.locals.stagingDatabase.database.prepare('PRAGMA index_list(warehouse_sales_rules)').all() as Array<{ name: string }>;

    expect(columns.map((column) => column.name)).toEqual(
      expect.arrayContaining(['id', 'warehouse_id', 'template_type', 'amount_field', 'amount_granularity', 'effective_from', 'version_no', 'status', 'data_json', 'created_at'])
    );
    expect(indexes.length).toBeGreaterThan(0);
  });

  it('rejects a warehouse amount field outside the template allowlist', async () => {
    const app = appForTest();
    insertWarehouses(app);
    const token = await salesAssistantToken(app);

    const response = await request(app)
      .post('/api/warehouse-sales-rules')
      .set('Authorization', `Bearer ${token}`)
      .send({ warehouseId: 'WH-HN-CZ', templateType: 'chenzhou', amountField: '任意金额', amountGranularity: 'package' })
      .expect(400);

    expect(response.body.error.code).toBe('INVALID_WAREHOUSE_SALES_AMOUNT_FIELD');
  });

  it('rejects invalid effective dates instead of normalizing them silently', async () => {
    const app = appForTest();
    insertWarehouses(app);
    const token = await salesAssistantToken(app);

    const response = await request(app)
      .post('/api/warehouse-sales-rules')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warehouseId: 'WH-AH-CZ',
        templateType: 'runjia_chuzhou',
        amountField: '货品成交总价',
        amountGranularity: 'line',
        effectiveFrom: '2026-02-31'
      })
      .expect(400);

    expect(response.body.error.code).toBe('INVALID_WAREHOUSE_SALES_EFFECTIVE_FROM');
  });

  it('creates versioned allowlisted warehouse rules and keeps earlier versions immutable', async () => {
    const app = appForTest();
    insertWarehouses(app);
    const token = await salesAssistantToken(app);

    const runjia = await request(app)
      .post('/api/warehouse-sales-rules')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warehouseId: 'WH-AH-CZ',
        templateType: 'runjia_chuzhou',
        amountField: '货品成交总价',
        amountGranularity: 'line',
        effectiveFrom: '2026-07-01',
        status: 'active'
      })
      .expect(201);
    const chenzhou = await request(app)
      .post('/api/warehouse-sales-rules')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warehouseId: 'WH-HN-CZ',
        templateType: 'chenzhou',
        amountField: '买家实付',
        amountGranularity: 'package',
        effectiveFrom: '2026-07-01',
        status: 'active'
      })
      .expect(201);

    expect(runjia.body.data).toMatchObject({ warehouseId: 'WH-AH-CZ', amountField: '货品成交总价', amountGranularity: 'line', version: 1 });
    expect(chenzhou.body.data).toMatchObject({ warehouseId: 'WH-HN-CZ', amountField: '买家实付', amountGranularity: 'package', version: 1 });

    const identityChange = await request(app)
      .patch('/api/warehouse-sales-rules')
      .set('Authorization', `Bearer ${token}`)
      .send({ ruleId: chenzhou.body.data.id, warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: '货品成交总价' })
      .expect(400);
    expect(identityChange.body.error.code).toBe('WAREHOUSE_SALES_RULE_IDENTITY_IMMUTABLE');

    const archived = await request(app)
      .patch('/api/warehouse-sales-rules')
      .set('Authorization', `Bearer ${token}`)
      .send({ ruleId: chenzhou.body.data.id, status: 'archived', effectiveFrom: '2026-08-01' })
      .expect(200);
    expect(archived.body.data).toMatchObject({ warehouseId: 'WH-HN-CZ', amountField: '买家实付', amountGranularity: 'package', status: 'archived', version: 2 });

    const storedVersions = app.locals.stagingDatabase.database
      .prepare('SELECT version_no, status, amount_field FROM warehouse_sales_rules WHERE warehouse_id = ? AND template_type = ? ORDER BY version_no')
      .all('WH-HN-CZ', 'chenzhou');
    expect(storedVersions).toEqual([
      { version_no: 1, status: 'active', amount_field: '买家实付' },
      { version_no: 2, status: 'archived', amount_field: '买家实付' }
    ]);

    const listed = await request(app).get('/api/warehouse-sales-rules').set('Authorization', `Bearer ${token}`).expect(200);
    expect(listed.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: runjia.body.data.id, version: 1, status: 'active' }),
        expect.objectContaining({ id: archived.body.data.id, version: 2, status: 'archived' })
      ])
    );
  });

  it('enforces the future-write capability and dealerPrice.manage on warehouse rule writes', async () => {
    const enabled = appForTest();
    insertWarehouses(enabled);
    const supplyChain = await tokenFor(enabled, 'liuxiaoyang', 'Demo123!', 'SupplyRules123!');
    await request(enabled)
      .post('/api/warehouse-sales-rules')
      .set('Authorization', `Bearer ${supplyChain}`)
      .send({ warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: '货品成交总价', amountGranularity: 'line' })
      .expect(403);

    const disabled = appForTest({ futureWriteApisEnabled: false });
    insertWarehouses(disabled);
    const salesAssistant = await salesAssistantToken(disabled);
    const response = await request(disabled)
      .post('/api/warehouse-sales-rules')
      .set('Authorization', `Bearer ${salesAssistant}`)
      .send({ warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: '货品成交总价', amountGranularity: 'line' })
      .expect(404);
    expect(response.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
  });

  it('owns settlement setting audit activity under sales data import', () => {
    expect(resolveAuditActionPage('确认店铺类型')).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
    expect(resolveAuditActionPage('新增仓库销售规则')).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
    expect(resolveAuditActionPage('更新仓库销售规则')).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
  });
});
