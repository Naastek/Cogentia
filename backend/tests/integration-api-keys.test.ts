import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import request from './helpers/request.js';
import { mcpRead } from './helpers/mcpRead.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { authenticateIntegrationApiKey, consumeIntegrationApiRateLimit, EXTERNAL_API_CONTRACT_VERSION, integrationApiRateLimitIdentityHash } from '../src/workflows/integrations/apiKeys.js';

describe('integration API keys and external sales metrics', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function login(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, password: string) {
    return (await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200)).body.data.token as string;
  }

  async function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-integration-api-keys-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'integration-api.sqlite')) });
    apps.push(app);
    const db = app.locals.stagingDatabase as StagingDatabase;
    await seedDefaultTestUsers(db);
    await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-EXT', '外部接口仓', '启用', '{}')").run();
    await db.database.prepare("INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES ('SHOP-EXT', '线上', '天猫', '外部接口店', '启用', '{}')").run();
    await db.database.prepare("INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES ('P-EXT', 'P-EXT', '接口产品', '启用', '{}')").run();
    await db.database.prepare("INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES ('P-LEGACY', 'P-LEGACY', '历史组合产品', '启用', '{}')").run();
    await db.database.prepare("INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES ('SU-EXT', 'P-EXT', 'SKU-EXT', '启用', '{\"name\":\"接口货品\"}')").run();
    await db.database.prepare("INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json) VALUES ('SU-NO-VALUE', NULL, 'SKU-NO-VALUE', '启用', '{\"name\":\"未配置货品\"}')").run();
    await db.database.prepare("INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json) VALUES ('SU-LEGACY', NULL, 'SKU-LEGACY', '启用', ?::jsonb)")
      .run(JSON.stringify({ name: '历史组合货品', components: [{ productId: 'P-EXT', quantity: 2 }, { productId: 'P-LEGACY', quantity: 1 }] }));
    await db.database.prepare(`INSERT INTO product_cost_versions
      (id, product_id, version_no, status, effective_from, data_json)
      VALUES ('PCV-EXT', 'P-EXT', 'V1', 'active', '2026-08-01', ?::jsonb)`).run(JSON.stringify({ snapshot: { factoryCost: 12.5 } }));
    await db.database.prepare(`INSERT INTO product_price_versions
      (id, product_id, version_no, status, effective_from, data_json)
      VALUES ('PPV-EXT', 'P-EXT', 'V1', 'active', '2026-08-01', ?::jsonb)`).run(JSON.stringify({ snapshot: { standardPrice: 20 } }));
    await db.database.prepare(`INSERT INTO product_cost_versions
      (id, product_id, version_no, status, effective_from, data_json)
      VALUES ('PCV-LEGACY', 'P-LEGACY', 'V1', 'active', '2026-08-01', ?::jsonb)`).run(JSON.stringify({ snapshot: { factoryCost: 5 } }));
    await db.database.prepare(`INSERT INTO product_price_versions
      (id, product_id, version_no, status, effective_from, data_json)
      VALUES ('PPV-LEGACY', 'P-LEGACY', 'V1', 'active', '2026-08-01', ?::jsonb)`).run(JSON.stringify({ snapshot: { standardPrice: 10 } }));
    await db.database.prepare(`INSERT INTO warehouse_goods_inventory_snapshots
      (id, cutoff_date, warehouse_id, goods_id, goods_code, goods_name, quantity, status, data_json)
      VALUES ('WGIS-EXT', '2026-08-10', 'WH-EXT', 'SU-EXT', 'SKU-EXT', '接口货品', 4, 'active', '{}'),
             ('WGIS-NO-VALUE', '2026-08-10', 'WH-EXT', 'SU-NO-VALUE', 'SKU-NO-VALUE', '未配置货品', 3, 'active', '{}')`).run();
    await db.database.prepare(`INSERT INTO warehouse_goods_inventory_snapshots
      (id, cutoff_date, warehouse_id, goods_id, goods_code, goods_name, quantity, status, data_json)
      VALUES ('WGIS-LEGACY', '2026-08-10', 'WH-EXT', 'SU-LEGACY', 'SKU-LEGACY', '历史组合货品', 2, '有效', '{}')`).run();
    await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
      (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
      VALUES ('OBI-EXT', 'WH-EXT', 'external.xlsx', 'test', 'confirmed', 2, '{}',
        '{"summary":{"writeMode":"replace_month","settlementMonth":"2026-08","importScope":{"start":"2026-08-01","end":"2026-08-31"}}}')`).run();
    const insertLine = db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES (?, 'OBI-EXT', 'WH-EXT', 'SHOP-EXT', 'SU-EXT', '外部接口店', 'SKU-EXT', ?, ?, ?, ?, ?, 'active', ?)`);
    await insertLine.run('OUT-EXT-1', 2, '2026-08-01', 'SECRET-ORDER-1', 'secret-order-1', 'SECRET-EXPRESS-1', JSON.stringify({
      sourceAmountCents: 12000,
      sourceAmountField: '销售金额',
      amountGranularity: 'line'
    }));
    await insertLine.run('OUT-EXT-2', 3, '2026-08-02', 'SECRET-ORDER-2', 'secret-order-2', 'SECRET-EXPRESS-2', JSON.stringify({
      sourceAmountCents: 18000,
      sourceAmountField: '销售金额',
      amountGranularity: 'line'
    }));
    await db.database.prepare(`INSERT INTO staged_sales_orders
      (id, platform, shop_id, order_no, normalized_order_no, version_no, status, data_json)
      VALUES ('SSO-EXT', '天猫', 'SHOP-EXT', 'SECRET-ORDER-1', 'secret-order-1', 1, 'posted', ?::jsonb)`).run(JSON.stringify({
        shopName: '外部接口店', shopTypeSnapshot: 'self_operated', settlementMonth: '2026-08'
      }));
    await db.database.prepare(`INSERT INTO posted_sales_lines
      (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json)
      VALUES ('PSL-EXT', 'SSO-EXT', 'SU-EXT', '2026-08', 1, 'active', ?::jsonb)`).run(JSON.stringify({
        quantity: 2, sourceAmountCents: 12000, warehouseId: 'WH-EXT', sourceOutboundLineIds: ['OUT-EXT-1'], shopTypeSnapshot: 'self_operated'
      }));
    return app;
  }

  it('applies owner status, current field permissions, dependent scopes and purpose page access on every key use', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const token = await login(app, 'junyu', 'Admin123321');
    const issuedScopes = ['products.read', 'costs.read', 'sales.metrics.read', 'content.read', 'content.metrics.read'];
    const created = await request(app).post('/api/integration/api-keys').set('Authorization', `Bearer ${token}`)
      .send({ name: '个人凭证生命周期回归', purpose: 'external_api', scopes: issuedScopes }).expect(201);
    const secret = created.body.data.secret as string;
    const ownerId = created.body.data.createdByUserId as string;
    expect((await authenticateIntegrationApiKey(db, secret))?.scopes).toEqual(issuedScopes);
    await db.query("UPDATE users SET status = '停用' WHERE id = $1", [ownerId]);
    expect(await authenticateIntegrationApiKey(db, secret)).toBeUndefined();
    await db.query("UPDATE users SET status = '启用' WHERE id = $1", [ownerId]);
    await db.query(`INSERT INTO roles (id, name, label, permissions_json, data_json)
      SELECT 'key-owner-role', 'key-owner-role', '凭证测试角色', permissions_json, '{}'::jsonb FROM roles WHERE id = 'system_admin'`);
    await db.query("UPDATE users SET role_id = 'key-owner-role' WHERE id = $1", [ownerId]);
    await db.query(`UPDATE roles SET permissions_json = (
      SELECT jsonb_agg(permission) FROM jsonb_array_elements_text(permissions_json::jsonb) permission
      WHERE permission NOT IN ('api.salesAmount.field.view', 'cost.field.view', 'product.field.view', 'content.view')
    ) WHERE id = 'key-owner-role'`);
    const narrowed = await authenticateIntegrationApiKey(db, secret);
    expect(narrowed?.scopes).toEqual(['products.read']);
    await db.query(`UPDATE roles SET data_json = '{"visiblePages":["integration.ai-data-analysis"]}' WHERE id = 'key-owner-role'`);
    expect(await authenticateIntegrationApiKey(db, secret)).toBeUndefined();
    await db.query(`UPDATE roles SET data_json = '{"status":"停用"}' WHERE id = 'key-owner-role'`);
    expect(await authenticateIntegrationApiKey(db, secret)).toBeUndefined();
    await db.query(`UPDATE roles SET data_json = '{}' WHERE id = 'key-owner-role'`);
    await db.query(`UPDATE roles SET permissions_json = '["product.view"]' WHERE id = 'key-owner-role'`);
    expect(await authenticateIntegrationApiKey(db, secret)).toBeUndefined();
    await db.query(`UPDATE roles SET permissions_json = '["api.view","product.view"]' WHERE id = 'key-owner-role'`);
    expect((await authenticateIntegrationApiKey(db, secret))?.scopes).toEqual(['products.read']);
    await db.query(`UPDATE users SET data_json = jsonb_set(data_json, '{passwordResetRequired}', 'true') WHERE id = $1`, [ownerId]);
    expect(await authenticateIntegrationApiKey(db, secret)).toBeUndefined();
    // Runtime narrowing never rewrites the issued scope or audit history.
    const saved = await db.query<{ scopes_json: string }>('SELECT scopes_json FROM integration_api_keys WHERE id = $1', [created.body.data.id]);
    expect(JSON.parse(saved.rows[0].scopes_json)).toEqual(issuedScopes);
  });

  it('requires a stable encryption key in production before creating or supplementing recoverable credentials', async () => {
    const prior = { NODE_ENV: process.env.NODE_ENV, AUTH_SECRET: process.env.AUTH_SECRET, INTEGRATION_CREDENTIALS_KEY: process.env.INTEGRATION_CREDENTIALS_KEY, ENABLE_INTEGRATION_WRITES: process.env.ENABLE_INTEGRATION_WRITES };
    try {
      process.env.NODE_ENV = 'production';
      process.env.AUTH_SECRET = 'mcp-key-regression-production-secret-32-characters';
      process.env.ENABLE_INTEGRATION_WRITES = 'false';
      delete process.env.INTEGRATION_CREDENTIALS_KEY;
      const app = await setup();
      const token = await login(app, 'junyu', 'Admin123321');
      const result = await request(app).post('/api/integration/api-keys').set('Authorization', `Bearer ${token}`)
        .send({ name: '应被阻止的生产凭证', scopes: ['products.read'] }).expect(503);
      expect(result.body.error.code).toBe('API_KEY_SECRET_STORAGE_NOT_CONFIGURED');
      const db = app.locals.stagingDatabase as StagingDatabase;
      expect(await db.database.prepare('SELECT id FROM integration_api_keys').all()).toEqual([]);
      await request(app).post('/api/integration/api-keys/legacy/secret/store').set('Authorization', `Bearer ${token}`).send({ secret: 'legacy' }).expect(503);
      process.env.INTEGRATION_CREDENTIALS_KEY = Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString('hex');
      const configuredApp = await createApp({ databaseUrl: db.databaseUrl });
      apps.push(configuredApp);
      const configuredToken = await login(configuredApp, 'junyu', 'Admin123321');
      const created = await request(configuredApp).post('/api/integration/api-keys').set('Authorization', `Bearer ${configuredToken}`)
        .send({ name: '独立加密密钥轮换回归', scopes: ['products.read'] }).expect(201);
      process.env.AUTH_SECRET = 'rotated-mcp-key-regression-auth-secret-32-characters';
      const restarted = await createApp({ databaseUrl: db.databaseUrl });
      apps.push(restarted);
      const nextToken = await login(restarted, 'junyu', 'Admin123321');
      const recovered = await request(restarted).post(`/api/integration/api-keys/${created.body.data.id}/secret`).set('Authorization', `Bearer ${nextToken}`).send({}).expect(200);
      expect(recovered.body.data.secret).toBe(created.body.data.secret);

    } finally {
      for (const [key, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  it('lets the owner reveal an encrypted secret without exposing it in lists or audits, and denies other users and switched sessions', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app).post('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`)
      .send({ name: '本人密钥查看回归', scopes: ['products.read'] }).expect(201);
    const { id, secret } = created.body.data;
    const stored = await db.database.prepare('SELECT encrypted_secret FROM integration_api_keys WHERE id = ?').get(id) as { encrypted_secret: string };
    expect(stored.encrypted_secret).toContain('aes-256-gcm');
    expect(stored.encrypted_secret).not.toContain(secret);
    const read = await request(app).post(`/api/integration/api-keys/${id}/secret`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);
    expect(read.body.data).toEqual({ secret });
    expect(read.headers['cache-control']).toBe('no-store');
    await request(app).post(`/api/integration/api-keys/${id}/secret`).send({}).expect(401);
    const updated = await request(app).patch(`/api/integration/api-keys/${id}/scopes`).set('Authorization', `Bearer ${admin}`).send({ scopes: ['products.read', 'goods.read'] }).expect(200);
    expect(updated.body.data.secretAvailable).toBe(true);
    const list = await request(app).get('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(list.body.data[0].secretAvailable).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain(secret);
    expect(JSON.stringify(list.body)).not.toContain('encrypted_secret');
    await db.database.prepare("UPDATE users SET role_id = 'system_admin', data_json = data_json || '{\"roleId\":\"system_admin\",\"passwordResetRequired\":false}'::jsonb WHERE id = 'U-PM-01'").run();
    const other = await login(app, 'caiyan', 'Demo123!');
    await request(app).post(`/api/integration/api-keys/${id}/secret`).set('Authorization', `Bearer ${other}`).send({}).expect(404);
    await request(app).post(`/api/integration/api-keys/${id}/secret/store`).set('Authorization', `Bearer ${other}`).send({ secret }).expect(404);
    const switched = await request(app).post('/api/auth/switch-user').set('Authorization', `Bearer ${other}`).send({ userId: 'U-ADMIN-01' }).expect(200);
    await request(app).post(`/api/integration/api-keys/${id}/secret`).set('Authorization', `Bearer ${switched.body.data.token}`).send({}).expect(403);
    const audit = await db.database.prepare('SELECT * FROM audit_logs').all();
    expect(JSON.stringify(audit)).not.toContain(secret);
    await request(app).post(`/api/integration/api-keys/${id}/revoke`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);
    await request(app).post(`/api/integration/api-keys/${id}/secret`).set('Authorization', `Bearer ${admin}`).send({}).expect(409);
  });

  it('preserves legacy keys and only stores an original matching the existing hash', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app).post('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`)
      .send({ name: '旧密钥补存回归', scopes: ['products.read'] }).expect(201);
    const { id, secret } = created.body.data;
    await db.database.prepare('UPDATE integration_api_keys SET encrypted_secret = NULL WHERE id = ?').run(id);
    const before = await db.database.prepare('SELECT key_hash, scopes_json, key_prefix FROM integration_api_keys WHERE id = ?').get(id);
    const unavailable = await request(app).post(`/api/integration/api-keys/${id}/secret`).set('Authorization', `Bearer ${admin}`).send({}).expect(409);
    expect(unavailable.body.error.code).toBe('API_KEY_SECRET_UNAVAILABLE');
    for (const body of [{ secret: 'wrong' }, {}, { secret: {} }]) {
      await request(app).post(`/api/integration/api-keys/${id}/secret/store`).set('Authorization', `Bearer ${admin}`).send(body).expect(422);
    }
    const saved = await request(app).post(`/api/integration/api-keys/${id}/secret/store`).set('Authorization', `Bearer ${admin}`).send({ secret }).expect(200);
    expect(saved.body.data).toEqual({ id, secretAvailable: true });
    expect(await db.database.prepare('SELECT key_hash, scopes_json, key_prefix FROM integration_api_keys WHERE id = ?').get(id)).toEqual(before);
    const read = await request(app).post(`/api/integration/api-keys/${id}/secret`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);
    expect(read.body.data.secret).toBe(secret);
    await db.database.prepare("UPDATE integration_api_keys SET encrypted_secret = '{}' WHERE id = ?").run(id);
    const failed = await request(app).post(`/api/integration/api-keys/${id}/secret`).set('Authorization', `Bearer ${admin}`).send({}).expect(503);
    expect(failed.body.error.code).toBe('API_KEY_SECRET_DECRYPT_FAILED');
    expect(JSON.stringify(failed.body)).not.toContain(secret);
  });

  it('creates a one-time secret and exposes only aggregated read-only metrics', async () => {
    const app = await setup();
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: 'Claw Config 销售读取', expiresInDays: 30, purpose: 'internal_ai' })
      .expect(201);

    expect(created.body.data).toMatchObject({
      name: 'Claw Config 销售读取',
      purpose: 'internal_ai',
      scopes: ['sales.metrics.read', 'inventory.read', 'goods.sales.read'],
      status: 'active'
    });
    expect(created.body.data.secret).toMatch(/^cog_sk_[A-Za-z0-9_-]{10}_[A-Za-z0-9_-]{32,}$/);

    const listed = await request(app).get('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(listed.body.data).toHaveLength(1);
    expect(listed.body.data[0]).not.toHaveProperty('secret');
    expect(listed.body.data[0]).not.toHaveProperty('keyHash');

    await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=day')
      .expect(401);
    const metrics = await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=day')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);
    expect(metrics.body.data).toEqual({
      metricBasis: {
        outboundQuantity: 'confirmed_warehouse_outbound',
        salesAmount: 'active_imported_amount_snapshots'
      },
      period: { dateFrom: '2026-08-01', dateTo: '2026-08-31' },
      granularity: 'day',
      coverage: expect.objectContaining({
        warehouseScope: 'all',
        completeness: 'partial',
        amountCompleteness: 'complete',
        sourceCompleteness: 'partial',
        warehouseCount: 3,
        warehouses: expect.arrayContaining([expect.objectContaining({
          id: 'WH-EXT', name: '外部接口仓', outboundQuantity: 5, configuredSalesAmountCents: 30000,
          sourceDataStatus: 'covered', coveredMonths: ['2026-08'], observedMonths: ['2026-08'], expectedMonths: ['2026-08']
        })])
      }),
      summary: {
        outboundQuantity: 5,
        salesAmountCents: 30000,
        amountMissingRows: 0,
        amountConflictRows: 0
      },
      trend: [
        { periodStart: '2026-08-01', periodEnd: '2026-08-01', outboundQuantity: 2, salesAmountCents: 12000 },
        { periodStart: '2026-08-02', periodEnd: '2026-08-02', outboundQuantity: 3, salesAmountCents: 18000 }
      ]
    });
    expect(JSON.stringify(metrics.body)).not.toContain('SECRET-ORDER');
    expect(JSON.stringify(metrics.body)).not.toContain('SECRET-EXPRESS');

    const logs = await request(app).get('/api/integration/api-access-logs').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(logs.body.data).toEqual([
      expect.objectContaining({
        keyName: 'Claw Config 销售读取',
        method: 'POST',
        path: '/api/external/v1/mcp',
        requestQuery: expect.objectContaining({ mcpMethod: 'tools/call', mcpTool: 'cogentia_get_sales_metrics' }),
        statusCode: 200
      })
    ]);
    expect(logs.body.meta).toEqual(expect.objectContaining({
      page: 1,
      pageSize: 100,
      returned: 1,
      snapshot: expect.any(String)
    }));
    expect(JSON.stringify(logs.body)).not.toContain(created.body.data.secret);
    await request(app).get('/api/integration/api-access-logs?page=0')
      .set('Authorization', `Bearer ${admin}`).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('API_ACCESS_LOG_PAGINATION_INVALID'));
    await request(app).get('/api/integration/api-access-logs?pageSize=101')
      .set('Authorization', `Bearer ${admin}`).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('API_ACCESS_LOG_PAGINATION_INVALID'));
    await request(app).get('/api/integration/api-access-logs?snapshot=invalid')
      .set('Authorization', `Bearer ${admin}`).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('API_ACCESS_LOG_SNAPSHOT_INVALID'));
  });

  it('defaults internal AI credentials to 90 days and external API credentials to 365 days', async () => {
    const app = await setup();
    const admin = await login(app, 'junyu', 'Admin123321');
    const internal = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '内部默认有效期', purpose: 'internal_ai' })
      .expect(201);
    const external = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '外部默认有效期', purpose: 'external_api' })
      .expect(201);

    const internalDays = (new Date(internal.body.data.expiresAt).getTime() - Date.now()) / 86_400_000;
    const externalDays = (new Date(external.body.data.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(internalDays).toBeGreaterThan(89.9);
    expect(internalDays).toBeLessThanOrEqual(90);
    expect(externalDays).toBeGreaterThan(364.9);
    expect(externalDays).toBeLessThanOrEqual(365);
  });

  it('fails closed when an active warehouse has no source rows in the requested period', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '仓库覆盖核验', expiresInDays: 30, purpose: 'internal_ai' })
      .expect(201);
    await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-NO-IMPORT', '未导入仓', 'active', '{}')").run();
    await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-DISABLED', '已停用仓', '停用', '{}')").run();

    const metrics = await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-09-30&granularity=month')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);

    expect(metrics.body.data.coverage).toMatchObject({
      completeness: 'partial',
      amountCompleteness: 'complete',
      sourceCompleteness: 'partial',
      warehouseCount: 4,
      warehouses: expect.arrayContaining([
        expect.objectContaining({ id: 'WH-NO-IMPORT', name: '未导入仓', sourceDataStatus: 'no_source_rows', outboundQuantity: 0, configuredSalesAmountCents: null, coveredMonths: [], observedMonths: [], expectedMonths: ['2026-08', '2026-09'] }),
        expect.objectContaining({ id: 'WH-EXT', sourceDataStatus: 'partial_month_coverage', coveredMonths: ['2026-08'], observedMonths: ['2026-08'], expectedMonths: ['2026-08', '2026-09'] })
      ])
    });
    expect(JSON.stringify(metrics.body.data.coverage)).not.toContain('WH-DISABLED');
  });

  it('keeps an unposted goods line when another goods item in the same order is already posted', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '同单多货品核验', expiresInDays: 30, purpose: 'external_api' })
      .expect(201);
    await db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES ('OUT-EXT-SAME-ORDER-OTHER-GOODS', 'OBI-EXT', 'WH-EXT', 'SHOP-EXT', 'SU-NO-VALUE', '外部接口店', 'SKU-NO-VALUE', 1,
        '2026-08-01', 'SECRET-ORDER-1', 'secret-order-1', 'SECRET-EXPRESS-OTHER', 'active',
        '{"sourceAmountCents":700,"sourceAmountField":"销售金额","amountGranularity":"line"}')`).run();

    const allGoods = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-01&dateTo=2026-08-31&groupBy=goods')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);
    expect(allGoods.body.data).toMatchObject({
      metricBasis: 'mixed_formal_and_current_dynamic_sales',
      rows: expect.arrayContaining([
        expect.objectContaining({ id: 'SU-EXT', netQuantity: 5, netSalesCents: 30_000 }),
        expect.objectContaining({ id: 'SU-NO-VALUE', netQuantity: 1, netSalesCents: 700 })
      ])
    });

    const onlyOtherGoods = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-01&dateTo=2026-08-31&groupBy=goods&goodsId=SU-NO-VALUE')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);
    expect(onlyOtherGoods.body.data.rows).toEqual([
      expect.objectContaining({ id: 'SU-NO-VALUE', netQuantity: 1, netSalesCents: 700 })
    ]);
  });

  it('falls back to valid current outbound data when a matching formal line is malformed', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '正式行异常回退', expiresInDays: 30, purpose: 'external_api' })
      .expect(201);
    await db.database.prepare(`UPDATE posted_sales_lines
      SET data_json = data_json - 'sourceAmountCents' - 'packageAmountCents'
      WHERE id = 'PSL-EXT'`).run();

    const result = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-01&dateTo=2026-08-01&groupBy=goods')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);

    expect(result.body.data).toMatchObject({
      metricBasis: 'current_dynamic_sales',
      rows: [expect.objectContaining({ id: 'SU-EXT', netQuantity: 2, netSalesCents: 12_000 })]
    });
  });

  it('marks source coverage complete only for confirmed full replacement scopes', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '来源覆盖证据', expiresInDays: 30, purpose: 'internal_ai' })
      .expect(201);
    await db.database.prepare("UPDATE warehouses SET status = 'archived' WHERE id <> 'WH-EXT'").run();

    const complete = await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);
    expect(complete.body.data.coverage).toMatchObject({
      completeness: 'complete',
      sourceCompleteness: 'complete',
      warehouseCount: 1,
      aggregation: {
        coverageStatusEffect: 'does_not_change_aggregation',
        outboundQuantity: {
          input: 'confirmed_warehouse_outbound',
          coverageStatusEffect: 'none'
        },
        salesAmount: {
          input: 'resolved_active_imported_amount_contributions',
          coverageStatusEffect: 'none',
          unresolvedSourceRowCounts: { missingAmount: 0, identityConflict: 0 }
        }
      },
      warehouses: [expect.objectContaining({
        id: 'WH-EXT',
        sourceDataStatus: 'covered',
        coveredMonths: ['2026-08'],
        observedMonths: ['2026-08']
      })]
    });

    await db.database.prepare(`UPDATE warehouse_outbound_import_batches
      SET data_json = '{"summary":{"writeMode":"incremental"}}'::jsonb
      WHERE id = 'OBI-EXT'`).run();
    const unverified = await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);
    expect(unverified.body.data.coverage).toMatchObject({
      completeness: 'partial',
      sourceCompleteness: 'partial',
      aggregation: {
        coverageStatusEffect: 'does_not_change_aggregation',
        outboundQuantity: {
          input: 'confirmed_warehouse_outbound',
          coverageStatusEffect: 'none'
        },
        salesAmount: {
          input: 'resolved_active_imported_amount_contributions',
          coverageStatusEffect: 'none',
          unresolvedSourceRowCounts: { missingAmount: 0, identityConflict: 0 }
        }
      },
      warehouses: [expect.objectContaining({
        id: 'WH-EXT',
        sourceDataStatus: 'observed_only',
        coveredMonths: [],
        observedMonths: ['2026-08']
      })]
    });
    expect(unverified.body.data.summary).toEqual(complete.body.data.summary);
    expect(unverified.body.data.trend).toEqual(complete.body.data.trend);
  });

  it('aggregates every warehouse and month to the source-sheet SUMIFS totals', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '全仓月度核数', expiresInDays: 30, purpose: 'internal_ai' })
      .expect(201);

    await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-RUNJIA', '润佳仓', '启用', '{}'), ('WH-CHENZHOU', '郴州仓', '启用', '{}')").run();
    await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
      (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
      VALUES ('OBI-RUNJIA-SUMIFS', 'WH-RUNJIA', '25年-26润佳销售报表.xlsx', 'test', 'confirmed', 6, '{}', '{}'),
             ('OBI-CHENZHOU-SUMIFS', 'WH-CHENZHOU', '25年-26郴州销售报表.xlsx', 'test', 'confirmed', 6, '{}', '{}')`).run();
    const insertLine = db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES (?, ?, ?, 'SHOP-EXT', 'SU-EXT', '外部接口店', 'SKU-EXT', 1, ?, ?, ?, ?, 'active', ?)`);
    const monthlyAmounts = [
      ['2025-03', 12_887_029],
      ['2025-04', 13_855_578],
      ['2025-05', 15_917_567],
      ['2025-06', 18_186_310],
      ['2025-07', 3_062_243],
      ['2025-08', 172_908]
    ] as const;
    for (const [month, totalCents] of monthlyAmounts) {
      const runjiaCents = Math.floor(totalCents * 0.7);
      const chenzhouCents = totalCents - runjiaCents;
      for (const [warehouseId, batchId, suffix, amountCents] of [
        ['WH-RUNJIA', 'OBI-RUNJIA-SUMIFS', 'RJ', runjiaCents],
        ['WH-CHENZHOU', 'OBI-CHENZHOU-SUMIFS', 'CZ', chenzhouCents]
      ] as const) {
        const identity = `${month}-${suffix}`;
        await insertLine.run(
          `OUT-SUMIFS-${identity}`,
          batchId,
          warehouseId,
          `${month}-15`,
          `ORDER-${identity}`,
          `order-${identity.toLowerCase()}`,
          `EXP-${identity}`,
          JSON.stringify({ sourceAmountCents: amountCents, sourceAmountField: '金额', amountGranularity: 'line' })
        );
      }
    }

    const metrics = await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2025-03-01&dateTo=2025-08-31&granularity=month')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);
    expect(metrics.body.data.summary.salesAmountCents).toBe(64_081_635);
    expect(metrics.body.data.coverage).toMatchObject({
      warehouseScope: 'all',
      completeness: 'partial',
      amountCompleteness: 'complete',
      sourceCompleteness: 'partial',
      warehouseCount: 5,
      warehouses: expect.arrayContaining([
        expect.objectContaining({ id: 'WH-RUNJIA', name: '润佳仓', sourceDataStatus: 'observed_only', coveredMonths: [], observedMonths: ['2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08'] }),
        expect.objectContaining({ id: 'WH-CHENZHOU', name: '郴州仓', sourceDataStatus: 'observed_only', coveredMonths: [], observedMonths: ['2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08'] })
      ])
    });
    expect(metrics.body.data.trend.map((row: { periodStart: string; salesAmountCents: number }) => [row.periodStart, row.salesAmountCents])).toEqual([
      ['2025-03-01', 12_887_029],
      ['2025-04-01', 13_855_578],
      ['2025-05-01', 15_917_567],
      ['2025-06-01', 18_186_310],
      ['2025-07-01', 3_062_243],
      ['2025-08-01', 172_908]
    ]);
  });

  it('returns warehouse inventory values and goods-level categorized sales without sensitive order data', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app).post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '库存与货品销售读取', expiresInDays: 30, purpose: 'external_api' })
      .expect(201);
    const secret = created.body.data.secret as string;

    await mcpRead(app, '/api/external/v1/goods').set('X-API-Key', secret).expect(403)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_SCOPE_FORBIDDEN'));
    const upgradedScopes = await request(app)
      .patch(`/api/integration/api-keys/${created.body.data.id}/scopes`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ scopes: ['goods.read', 'sales.metrics.read', 'inventory.read', 'goods.sales.read'] })
      .expect(200);
    expect(upgradedScopes.body.data.scopes).toEqual(['goods.read', 'sales.metrics.read', 'inventory.read', 'goods.sales.read']);
    await mcpRead(app, '/api/external/v1/goods').set('X-API-Key', secret).expect(200)
      .expect((response) => expect(response.body.data.rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'SU-EXT', code: 'SKU-EXT', name: '接口货品' })
      ])));

    const inventory = await mcpRead(app, '/api/external/v1/inventory?warehouseId=WH-EXT')
      .set('X-API-Key', secret).expect(200);
    expect(inventory.body.meta.apiContract).toEqual({ version: EXTERNAL_API_CONTRACT_VERSION, discoveryPath: '/api/external/v1/mcp', discoveryTool: 'cogentia_get_capabilities' });
    expect(inventory.body.data.summary).toMatchObject({
      rowCount: 3,
      totalQuantity: 9,
      configuredCostValueCents: 11000,
      costValueNotConfiguredRows: 1,
      configuredSalesPriceValueCents: 18000,
      salesPriceValueNotConfiguredRows: 1
    });
    expect(inventory.body.data.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        warehouse: { id: 'WH-EXT', name: '外部接口仓' },
        item: { type: 'goods', id: 'SU-EXT', code: 'SKU-EXT', name: '接口货品' },
        quantity: 4,
        costValue: { status: 'configured', amountCents: 5000, message: null },
        salesPriceValue: { status: 'configured', amountCents: 8000, message: null }
      }),
      expect.objectContaining({
        item: expect.objectContaining({ id: 'SU-NO-VALUE' }),
        costValue: { status: 'not_configured', amountCents: null, message: '没有配置' },
        salesPriceValue: { status: 'not_configured', amountCents: null, message: '没有配置' }
      }),
      expect.objectContaining({
        item: expect.objectContaining({ id: 'SU-LEGACY' }),
        quantity: 2,
        costValue: { status: 'configured', amountCents: 6000, message: null },
        salesPriceValue: { status: 'configured', amountCents: 10000, message: null }
      })
    ]));

    const filteredInventory = await mcpRead(app, '/api/external/v1/inventory?warehouseId=WH-EXT&q=未配置')
      .set('X-API-Key', secret).expect(200);
    expect(filteredInventory.body.data.summary).toMatchObject({
      rowCount: 1,
      totalQuantity: 3,
      configuredCostValueCents: 0,
      costValueNotConfiguredRows: 1,
      configuredSalesPriceValueCents: 0,
      salesPriceValueNotConfiguredRows: 1
    });
    expect(filteredInventory.body.data.rows).toHaveLength(1);
    expect(filteredInventory.body.data.rows[0].item.id).toBe('SU-NO-VALUE');

    await db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES ('OUT-EXT-REPLACEMENT', 'OBI-EXT', 'WH-EXT', 'SHOP-EXT', 'SU-EXT', '外部接口店', 'SKU-EXT', 2,
        '2026-08-01', 'SECRET-ORDER-1', 'secret-order-1', 'SECRET-EXPRESS-1', 'active',
        '{"sourceAmountCents":12000,"sourceAmountField":"销售金额","amountGranularity":"line"}')`).run();

    const byGoods = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-01&dateTo=2026-08-31&groupBy=goods')
      .set('Authorization', `Bearer ${secret}`).expect(200);
    expect(byGoods.body.data).toMatchObject({
      metricBasis: 'mixed_formal_and_current_dynamic_sales',
      groupBy: 'goods',
      rows: [{ id: 'SU-EXT', code: 'SKU-EXT', name: '接口货品', grossQuantity: 5, netQuantity: 5, grossSalesCents: 30000, netSalesCents: 30000 }],
      pagination: { total: 1, page: 1, pageSize: 100, totalPages: 1, returned: 1, hasMore: false, nextPage: null }
    });
    const byWarehouse = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-01&dateTo=2026-08-31&groupBy=warehouse&goodsId=SU-EXT')
      .set('X-API-Key', secret).expect(200);
    expect(byWarehouse.body.data.rows[0]).toMatchObject({ id: 'WH-EXT', name: '外部接口仓', netQuantity: 5, netSalesCents: 30000 });
    const byPlatformForGoods = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-01&dateTo=2026-08-31&goodsId=SU-EXT&groupBy=platform')
      .set('X-API-Key', secret).expect(200);
    expect(byPlatformForGoods.body.data).toMatchObject({
      metricBasis: 'mixed_formal_and_current_dynamic_sales',
      goodsId: 'SU-EXT',
      groupBy: 'platform',
      rows: [{ id: '天猫', name: '天猫', netQuantity: 5, netSalesCents: 30000 }]
    });

    await db.database.prepare(`INSERT INTO sales_refund_records (id, posted_order_id, status, data_json)
      VALUES ('REF-EXT', 'SSO-EXT', 'confirmed', '{}'::jsonb)`).run();
    await db.database.prepare(`INSERT INTO sales_refund_lines (id, refund_record_id, posted_sales_line_id, status, data_json)
      VALUES ('RFL-EXT', 'REF-EXT', 'PSL-EXT', 'active', ?::jsonb)`)
      .run(JSON.stringify({ refundAmountCents: 2_000, returnedQuantity: 1 }));
    const mixedWithFormalRefund = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-01&dateTo=2026-08-31&groupBy=goods')
      .set('X-API-Key', secret).expect(200);
    expect(mixedWithFormalRefund.body.data.rows).toEqual([expect.objectContaining({
      id: 'SU-EXT', grossQuantity: 5, returnedQuantity: 1, netQuantity: 4,
      grossSalesCents: 30_000, confirmedRefundCents: 2_000, netSalesCents: 28_000
    })]);

    const currentDynamic = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-02&dateTo=2026-08-02&groupBy=goods')
      .set('X-API-Key', secret).expect(200);
    expect(currentDynamic.body.data).toMatchObject({
      metricBasis: 'current_dynamic_sales',
      basisReason: expect.stringContaining('当前有效'),
      dataQuality: { amountMissingRows: 0, amountConflictRows: 0, unattributedSalesAmountCents: 0 },
      rows: [{
        id: 'SU-EXT', code: 'SKU-EXT', name: '接口货品',
        grossQuantity: 3, netQuantity: 3,
        grossSalesCents: 18000, netSalesCents: 18000,
        salesAmountStatus: 'configured', salesAmountMessage: null
      }]
    });
    const dynamicByPlatform = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-02&dateTo=2026-08-02&groupBy=platform')
      .set('X-API-Key', secret).expect(200);
    expect(dynamicByPlatform.body.data.rows).toEqual([
      expect.objectContaining({ id: '天猫', name: '天猫', netQuantity: 3, netSalesCents: 18000 })
    ]);

    await db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES ('OUT-EXT-PAGE-2', 'OBI-EXT', 'WH-EXT', 'SHOP-EXT', 'SU-NO-VALUE', '外部接口店', 'SKU-NO-VALUE', 1,
       '2026-08-02', 'SECRET-ORDER-PAGE-2', 'secret-order-page-2', 'SECRET-EXPRESS-PAGE-2', 'active', ?)`).run(JSON.stringify({
        sourceAmountCents: 500,
        sourceAmountField: '销售金额',
        amountGranularity: 'line'
      }));
    const firstPage = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-02&dateTo=2026-08-02&groupBy=goods&page=1&pageSize=1')
      .set('X-API-Key', secret).expect(200);
    expect(firstPage.body.data.pagination).toEqual({
      total: 2, page: 1, pageSize: 1, totalPages: 2, returned: 1, hasMore: true, nextPage: 2
    });
    const secondPage = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-02&dateTo=2026-08-02&groupBy=goods&page=2&pageSize=1')
      .set('X-API-Key', secret).expect(200);
    expect(secondPage.body.data.pagination).toEqual({
      total: 2, page: 2, pageSize: 1, totalPages: 2, returned: 1, hasMore: false, nextPage: null
    });
    await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-02&dateTo=2026-08-02&page=invalid')
      .set('X-API-Key', secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('MCP_ARGUMENTS_INVALID'));
    await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-02&dateTo=2026-08-02&pageSize=101')
      .set('X-API-Key', secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('MCP_ARGUMENTS_INVALID'));
    await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-02&dateTo=2026-08-02&sortBy=unknown')
      .set('X-API-Key', secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('MCP_ARGUMENTS_INVALID'));

    await db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES ('OUT-EXT-NO-AMOUNT', 'OBI-EXT', 'WH-EXT', 'SHOP-EXT', 'SU-EXT', '外部接口店', 'SKU-EXT', 1,
       '2026-08-03', 'SECRET-ORDER-3', 'secret-order-3', 'SECRET-EXPRESS-3', 'active', '{}')`).run();
    const missingDynamicAmount = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-03&dateTo=2026-08-03&groupBy=goods')
      .set('X-API-Key', secret).expect(200);
    expect(missingDynamicAmount.body.data).toMatchObject({
      metricBasis: 'current_dynamic_sales',
      dataQuality: { amountMissingRows: 1, amountConflictRows: 0 },
      rows: [{
        id: 'SU-EXT', netQuantity: 1, netSalesCents: null,
        salesAmountStatus: 'not_configured', salesAmountMessage: '没有配置'
      }]
    });
    const missingMetrics = await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-03&granularity=day')
      .set('X-API-Key', secret)
      .expect(200);
    expect(missingMetrics.body.data.coverage).toMatchObject({
      amountCompleteness: 'partial',
      aggregation: {
        coverageStatusEffect: 'does_not_change_aggregation',
        salesAmount: {
          input: 'resolved_active_imported_amount_contributions',
          coverageStatusEffect: 'none',
          unresolvedSourceRowCounts: { missingAmount: 1, identityConflict: 0 }
        }
      }
    });
    expect(missingMetrics.body.data.summary).toMatchObject({
      salesAmountCents: 42_500,
      amountMissingRows: 1,
      amountConflictRows: 0
    });
    expect(missingMetrics.body.data.trend).toEqual([
      expect.objectContaining({ periodStart: '2026-08-01', salesAmountCents: 24_000 }),
      expect.objectContaining({ periodStart: '2026-08-02', salesAmountCents: 18_500 }),
      expect.objectContaining({ periodStart: '2026-08-03', salesAmountCents: 0 })
    ]);
    expect(JSON.stringify({ inventory: inventory.body, goodsSales: byGoods.body })).not.toContain('SECRET-ORDER');

    const capabilities = await mcpRead(app, '/api/external/v1/capabilities').set('X-API-Key', secret).expect(200);
    expect(capabilities.body.data).toMatchObject({
      contractVersion: EXTERNAL_API_CONTRACT_VERSION,
      tools: expect.arrayContaining([
        expect.objectContaining({
          name: 'cogentia_get_sales_metrics',
          coverageContract: {
            statusMeasures: 'full_month_coverage_evidence',
            observedOnlyMeans: 'source_rows_observed_without_full_month_coverage_evidence',
            observedOnlyDoesNotProve: [
              'observed_rows_excluded_from_aggregation',
              'source_rows_missing',
              'actual_amount_is_higher',
              'actual_amount_is_lower',
              'supplemental_import_required'
            ],
            aggregationRule: 'coverage_status_does_not_change_aggregation',
            unresolvedAmountRule: 'sales_amount_uses_resolved_contributions_and_reports_unresolved_rows'
          }
        }),
        expect.objectContaining({ name: 'cogentia_get_inventory', requiredScope: 'inventory.read' }),
        expect.objectContaining({
          name: 'cogentia_get_goods_sales',
          requiredScope: 'goods.sales.read',
          groupBy: expect.objectContaining({
            default: 'goods',
            values: ['goods', 'platform', 'shop', 'shopType', 'warehouse']
          }),
          filters: {
            goodsId: expect.objectContaining({
              lookupTool: 'cogentia_list_goods',
              missingScopeAction: expect.stringContaining('补授 goods.read'),
              appliedBeforeGrouping: true,
              combinableWith: ['groupBy']
            })
          },
          examples: expect.arrayContaining([
            expect.objectContaining({
              question: '某个货品在各平台的销售',
              query: expect.objectContaining({ goodsId: 'SU-EXAMPLE', groupBy: 'platform' })
            })
          ]),
          dataSelection: expect.stringContaining('订单与货品权威身份')
        })
      ]),
      answerRules: expect.arrayContaining([
        expect.stringContaining('不要搜索飞书文档'),
        expect.stringContaining('所有启用仓库'),
        expect.stringContaining('observed_only'),
        expect.stringContaining('不得据此断言'),
        expect.stringContaining('已观察行未纳入汇总'),
        expect.stringContaining('金额一定更高或更低'),
        expect.stringContaining('pagination.hasMore'),
        expect.stringContaining('连续且不重叠'),
        expect.stringContaining('不得按公司整体渠道结构'),
        expect.stringContaining('补授 goods.read')
      ])
    });

    await db.database.prepare('UPDATE integration_api_keys SET scopes_json = ? WHERE id = ?')
      .run(JSON.stringify(['sales.metrics.read']), created.body.data.id);
    await mcpRead(app, '/api/external/v1/inventory').set('X-API-Key', secret).expect(403)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_SCOPE_FORBIDDEN'));
  });

  it('fails closed for mixed amount granularity, missing package identity, and outbound reconciliation', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app).post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '金额冲突防护', expiresInDays: 30, purpose: 'external_api' })
      .expect(201);
    const secret = created.body.data.secret as string;

    await db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES ('OUT-EXT-MIXED', 'OBI-EXT', 'WH-EXT', 'SHOP-EXT', 'SU-EXT', '外部接口店', 'SKU-EXT', 1,
        '2026-08-02', 'SECRET-ORDER-2', 'secret-order-2', 'SECRET-EXPRESS-2', 'active',
        '{"sourceAmountCents":18000,"sourceAmountField":"包裹金额","amountGranularity":"package"}'),
       ('OUT-EXT-NO-IDENTITY', 'OBI-EXT', 'WH-EXT', NULL, 'SU-EXT', '未关联店铺', 'SKU-EXT', 1,
        '2026-08-03', NULL, NULL, NULL, 'active',
        '{"sourceAmountCents":500,"sourceAmountField":"销售金额","amountGranularity":"line"}')`).run();

    const mixed = await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-02&dateTo=2026-08-03&groupBy=goods')
      .set('X-API-Key', secret).expect(200);
    expect(mixed.body.data.dataQuality).toMatchObject({ amountMissingRows: 0, amountConflictRows: 3 });
    expect(mixed.body.data.rows).toEqual([expect.objectContaining({ id: 'SU-EXT', netSalesCents: null })]);

    const mixedMetrics = await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-03&granularity=day')
      .set('X-API-Key', secret)
      .expect(200);
    expect(mixedMetrics.body.data.summary).toMatchObject({
      salesAmountCents: 12_000,
      amountMissingRows: 0,
      amountConflictRows: 3
    });
    expect(mixedMetrics.body.data.coverage.aggregation.salesAmount).toEqual({
      input: 'resolved_active_imported_amount_contributions',
      coverageStatusEffect: 'none',
      unresolvedSourceRowCounts: { missingAmount: 0, identityConflict: 3 }
    });
    expect(mixedMetrics.body.data.trend).toEqual([
      expect.objectContaining({ periodStart: '2026-08-01', salesAmountCents: 12_000 }),
      expect.objectContaining({ periodStart: '2026-08-02', salesAmountCents: 0 }),
      expect.objectContaining({ periodStart: '2026-08-03', salesAmountCents: 0 })
    ]);

    await db.database.prepare("UPDATE warehouse_outbound_import_batches SET status = 'reconciling' WHERE id = 'OBI-EXT'").run();
    await mcpRead(app, '/api/external/v1/goods-sales?dateFrom=2026-08-01&dateTo=2026-08-31')
      .set('X-API-Key', secret).expect(409)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_SALES_RECONCILIATION_PENDING'));
    await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('X-API-Key', secret).expect(409)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_SALES_RECONCILIATION_PENDING'));
  });

  it('supports modular data scopes and applies administrator scope changes immediately', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const catalog = await request(app)
      .get('/api/integration/api-key-scopes')
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect(catalog.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'users.read', label: '用户列表', grantable: true }),
      expect.objectContaining({ id: 'costs.read', label: '成本版本', sensitive: true, grantable: true })
    ]));

    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({
        name: '模块化数据读取',
        expiresInDays: 30,
        purpose: 'external_api',
        scopes: ['users.read', 'products.read', 'costs.read', 'goods.read']
      })
      .expect(201);
    const secret = created.body.data.secret as string;

    const users = await mcpRead(app, '/api/external/v1/users').set('X-API-Key', secret).expect(200);
    expect(users.body.data.rows[0]).toEqual(expect.objectContaining({ id: expect.any(String), name: expect.any(String), role: expect.any(Object), status: expect.any(String) }));
    expect(JSON.stringify(users.body)).not.toMatch(/loginAccount|email|permissions|passwordHash|tokenVersion/);
    const usersPage = await mcpRead(app, '/api/external/v1/users?page=1&pageSize=1')
      .set('X-API-Key', secret)
      .set('X-Cogentia-Contract-Version', EXTERNAL_API_CONTRACT_VERSION)
      .expect(200);
    expect(usersPage.headers['cache-control']).toBe('no-store');
    expect(usersPage.body.data.pagination).toMatchObject({ page: 1, pageSize: 1, returned: 1, hasMore: true, nextPage: 2 });
    expect(usersPage.body.meta).toMatchObject({
      apiContract: { version: EXTERNAL_API_CONTRACT_VERSION, discoveryPath: '/api/external/v1/mcp', discoveryTool: 'cogentia_get_capabilities' },
      dataRevision: expect.stringMatching(/^v1\.[A-Za-z0-9_-]{32,64}$/),
      generatedAt: expect.any(String)
    });
    const firstRevision = usersPage.body.meta.dataRevision as string;
    await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-REVISION-CHANGE', '版本变化仓', 'active', '{}')").run();
    await mcpRead(app, `/api/external/v1/users?page=2&pageSize=1&dataRevision=${encodeURIComponent(firstRevision)}`)
      .set('X-API-Key', secret)
      .set('X-Cogentia-Contract-Version', EXTERNAL_API_CONTRACT_VERSION)
      .expect(409)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_DATA_REVISION_CHANGED'));
    const products = await mcpRead(app, '/api/external/v1/products').set('X-API-Key', secret).expect(200);
    expect(products.body.data.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'P-EXT', code: 'P-EXT', name: '接口产品' })
    ]));
    const costs = await mcpRead(app, '/api/external/v1/costs').set('X-API-Key', secret).expect(200);
    expect(costs.body.data.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ product: { id: 'P-EXT', code: 'P-EXT', name: '接口产品' } })
    ]));
    const goods = await mcpRead(app, '/api/external/v1/goods').set('X-API-Key', secret).expect(200);
    expect(goods.body.data.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'SU-EXT', code: 'SKU-EXT', name: '接口货品' })
    ]));
    await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('X-API-Key', secret).expect(403);

    const updated = await request(app)
      .patch(`/api/integration/api-keys/${created.body.data.id}/scopes`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ scopes: ['products.read'] })
      .expect(200);
    expect(updated.body.data.scopes).toEqual(['products.read']);
    await mcpRead(app, '/api/external/v1/users').set('X-API-Key', secret).expect(403);
    await mcpRead(app, '/api/external/v1/products').set('X-API-Key', secret).expect(200);
    const capabilities = await mcpRead(app, '/api/external/v1/capabilities').set('X-API-Key', secret).expect(200);
    expect(capabilities.body.data.tools).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'cogentia_list_products', requiredScope: 'products.read' })
    ]));

    expect(capabilities.body.data.tools.some((tool: { name: string }) => tool.name === 'cogentia_list_users')).toBe(false);

    await request(app).post(`/api/integration/api-keys/${created.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${admin}`).expect(200);
    await request(app).patch(`/api/integration/api-keys/${created.body.data.id}/scopes`)
      .set('Authorization', `Bearer ${admin}`).send({ scopes: ['users.read'] }).expect(409)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_INACTIVE'));
    await request(app).delete(`/api/integration/api-keys/${created.body.data.id}`)
      .set('Authorization', `Bearer ${admin}`).expect(200);
    await request(app).patch(`/api/integration/api-keys/${created.body.data.id}/scopes`)
      .set('Authorization', `Bearer ${admin}`).send({ scopes: ['users.read'] }).expect(404)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_NOT_FOUND'));
  });

  it('prevents an API manager from granting data modules outside their own field permissions', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const bootstrapAdmin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app).post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${bootstrapAdmin}`)
      .send({ name: '受限授权测试', expiresInDays: 30, purpose: 'external_api', scopes: ['sales.metrics.read'] })
      .expect(201);

    const permissions = ['api.view', 'api.manage', 'api.salesAmount.field.view', 'api.inventoryValue.field.view'];
    await db.database.prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json)
      VALUES ('scope_limited_manager', '受限接口管理员', 'scope_limited_manager', ?, ?::jsonb)`)
      .run(JSON.stringify(permissions), JSON.stringify({ permissions, visiblePages: ['integration.external-api'], status: '启用' }));
    await db.database.prepare("UPDATE users SET role_id = 'scope_limited_manager', data_json = data_json || ?::jsonb WHERE id = 'U-ADMIN-01'")
      .run(JSON.stringify({ roleId: 'scope_limited_manager' }));
    const limitedManager = await login(app, 'junyu', 'Admin123321');

    await request(app).patch(`/api/integration/api-keys/${created.body.data.id}/scopes`)
      .set('Authorization', `Bearer ${limitedManager}`)
      .send({ scopes: ['sales.metrics.read', 'users.read'] })
      .expect(403)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_SCOPE_GRANT_FORBIDDEN'));
    await request(app).post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${limitedManager}`)
      .send({ name: '越权成本密钥', expiresInDays: 30, purpose: 'external_api', scopes: ['costs.read'] })
      .expect(403)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_SCOPE_GRANT_FORBIDDEN'));
  });

  it('uses purpose-specific default expiry and enforces three active keys per user under concurrent creation', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');

    const attempts = await Promise.all(Array.from({ length: 4 }, (_, index) => request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({
        name: `并发凭证 ${index + 1}`,
        purpose: index % 2 === 0 ? 'external_api' : 'internal_ai',
        createdByUserId: 'U-FORGED',
        createdByName: '伪造调用方'
      })));

    const successful = attempts.filter((response) => response.status === 201);
    expect(successful).toHaveLength(3);
    expect(successful.every((response) => response.body.data.createdByUserId === 'U-ADMIN-01')).toBe(true);
    expect(successful.every((response) => response.body.data.createdByName === '王钧宇')).toBe(true);
    expect(new Set(successful.map((response) => response.body.data.purpose))).toEqual(new Set(['external_api', 'internal_ai']));
    const rejected = attempts.find((response) => response.status === 409);
    expect(rejected?.body.error).toMatchObject({
      code: 'API_KEY_USER_LIMIT_REACHED',
      message: '每个用户最多同时保留 3 个有效 API 密钥；请先撤销现有密钥或等待到期。'
    });

    const created = successful[0];
    expect(created).toBeDefined();
    // Concurrent requests can acquire the per-user lock in any order.
    for (const response of successful) {
      const expectedDays = response.body.data.purpose === 'internal_ai' ? 90 : 365;
      const lifetimeDays = (new Date(response.body.data.expiresAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000);
      expect(lifetimeDays).toBeGreaterThan(expectedDays - 0.1);
      expect(lifetimeDays).toBeLessThanOrEqual(expectedDays);
    }

    await request(app)
      .post(`/api/integration/api-keys/${created!.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    const replacement = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '撤销后补位凭证', expiresInDays: 365, purpose: 'internal_ai' })
      .expect(201);

    const expiring = successful.find((response) => response.body.data.id !== created!.body.data.id);
    expect(expiring).toBeDefined();
    await db.database.prepare("UPDATE integration_api_keys SET expires_at = '2020-01-01T00:00:00Z' WHERE id = ?")
      .run(expiring!.body.data.id);
    await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '到期后补位凭证', expiresInDays: 365, purpose: replacement.body.data.purpose === 'internal_ai' ? 'external_api' : 'internal_ai' })
      .expect(201);
  });

  it('enforces management permission, validates ranges, and rejects revoked or expired keys', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const supervisor = await login(app, 'liangpan', 'Demo123!');
    await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${supervisor}`)
      .send({ name: '不允许创建', expiresInDays: 30 })
      .expect(403);

    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '可撤销密钥', expiresInDays: 7 })
      .expect(201);
    const secret = created.body.data.secret as string;
    await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2025-01-01&dateTo=2026-08-01&granularity=day')
      .set('Authorization', `Bearer ${secret}`)
      .expect(422)
      .expect((response) => expect(response.body.error.code).toBe('MCP_ARGUMENTS_INVALID'));

    await request(app)
      .post(`/api/integration/api-keys/${created.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('Authorization', `Bearer ${secret}`)
      .expect(401);

    const expiring = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '已过期密钥', expiresInDays: 7 })
      .expect(201);
    await db.database.prepare("UPDATE integration_api_keys SET expires_at = '2020-01-01T00:00:00Z' WHERE id = ?").run(expiring.body.data.id);
    await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('Authorization', `Bearer ${expiring.body.data.secret}`)
      .expect(401);
  });

  it('requires revocation before deleting an active key and keeps its access history', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '待删除密钥', expiresInDays: 30, purpose: 'external_api' })
      .expect(201);

    await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);
    await request(app)
      .delete(`/api/integration/api-keys/${created.body.data.id}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(409)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_MUST_BE_REVOKED'));

    await request(app)
      .post(`/api/integration/api-keys/${created.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    await request(app)
      .delete(`/api/integration/api-keys/${created.body.data.id}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200)
      .expect((response) => expect(response.body.data).toEqual({ id: created.body.data.id }));
    await request(app)
      .post(`/api/integration/api-keys/${created.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(404)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_NOT_FOUND'));

    const listed = await request(app)
      .get('/api/integration/api-keys?purpose=external_api')
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect(listed.body.data).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: created.body.data.id })
    ]));
    const removed = await db.database.prepare('SELECT status, removed_at, removed_by_user_id FROM integration_api_keys WHERE id = ?')
      .get(created.body.data.id) as { status: string; removed_at: string | null; removed_by_user_id: string | null };
    expect(removed).toMatchObject({ status: 'revoked', removed_by_user_id: 'U-ADMIN-01' });
    expect(removed.removed_at).toBeTruthy();

    const logs = await request(app)
      .get('/api/integration/api-access-logs?purpose=external_api')
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect(logs.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ apiKeyId: created.body.data.id, keyName: '待删除密钥' })
    ]));
  });

  it('keeps the built-in system administrator operational before an existing role receives the new manage permission', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const row = await db.database.prepare("SELECT permissions_json, data_json FROM roles WHERE id = 'system_admin'").get() as { permissions_json: string; data_json: string };
    const permissions = (JSON.parse(row.permissions_json) as string[]).filter((permission) => permission !== 'api.manage');
    const roleData = JSON.parse(row.data_json) as Record<string, unknown>;
    await db.database.prepare("UPDATE roles SET permissions_json = ?, data_json = ?::jsonb WHERE id = 'system_admin'")
      .run(JSON.stringify(permissions), JSON.stringify({ ...roleData, permissions, visiblePages: ['integration.external-api'] }));

    const admin = await login(app, 'junyu', 'Admin123321');
    await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '不可越权的内部凭证', expiresInDays: 30, purpose: 'internal_ai' })
      .expect(403);
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '旧环境管理员凭证', expiresInDays: 30, purpose: 'external_api' })
      .expect(201);
    expect(created.body.data).toMatchObject({ purpose: 'external_api', status: 'active' });
  });

  it('enforces purpose boundaries before listing, creating, revoking, or limiting access logs', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const bootstrapAdmin = await login(app, 'junyu', 'Admin123321');
    const preExistingExternal = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${bootstrapAdmin}`)
      .send({ name: '既有外部凭证', expiresInDays: 30, purpose: 'external_api' })
      .expect(201);
    const preExistingInternal = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${bootstrapAdmin}`)
      .send({ name: '既有内部凭证', expiresInDays: 30, purpose: 'internal_ai' })
      .expect(201);
    const removedInternal = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${bootstrapAdmin}`)
      .send({ name: '已删除内部凭证', expiresInDays: 30, purpose: 'internal_ai' })
      .expect(201);
    await request(app)
      .post(`/api/integration/api-keys/${removedInternal.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${bootstrapAdmin}`)
      .expect(200);
    await request(app)
      .delete(`/api/integration/api-keys/${removedInternal.body.data.id}`)
      .set('Authorization', `Bearer ${bootstrapAdmin}`)
      .expect(200);
    const metricsPath = '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month';
    await mcpRead(app, metricsPath).set('X-API-Key', preExistingExternal.body.data.secret).expect(200);
    await mcpRead(app, metricsPath).set('X-API-Key', preExistingInternal.body.data.secret).expect(200);

    const permissions = ['api.view', 'api.manage', 'api.salesAmount.field.view', 'api.inventoryValue.field.view'];
    await db.database.prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json)
      VALUES ('external_api_manager', '对外接口管理员', 'external_api_manager', ?, ?::jsonb)`)
      .run(JSON.stringify(permissions), JSON.stringify({ permissions, visiblePages: ['integration.external-api'], status: '启用' }));
    await db.database.prepare("UPDATE users SET role_id = 'external_api_manager', data_json = data_json || ?::jsonb WHERE id = 'U-ADMIN-01'")
      .run(JSON.stringify({ roleId: 'external_api_manager' }));
    const operator = await login(app, 'junyu', 'Admin123321');

    await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${operator}`)
      .send({ name: '不允许的内部凭证', expiresInDays: 30, purpose: 'internal_ai' })
      .expect(403);
    const external = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${operator}`)
      .send({ name: '允许的外部凭证', expiresInDays: 30, purpose: 'external_api' });
    expect(external.status, JSON.stringify(external.body)).toBe(201);
    expect(external.body.data.purpose).toBe('external_api');
    await request(app)
      .get('/api/integration/api-keys?purpose=internal_ai')
      .set('Authorization', `Bearer ${operator}`)
      .expect(403);
    await request(app)
      .post(`/api/integration/api-keys/${preExistingInternal.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${operator}`)
      .expect(403);
    await request(app)
      .delete(`/api/integration/api-keys/${preExistingInternal.body.data.id}`)
      .set('Authorization', `Bearer ${operator}`)
      .expect(403);
    await request(app)
      .post(`/api/integration/api-keys/${removedInternal.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${operator}`)
      .expect(404);
    const listed = await request(app)
      .get('/api/integration/api-keys')
      .set('Authorization', `Bearer ${operator}`)
      .expect(200);
    expect(listed.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ purpose: 'external_api' })]));
    expect(listed.body.data.every((apiKey: { purpose: string }) => apiKey.purpose === 'external_api')).toBe(true);
    const logs = await request(app)
      .get('/api/integration/api-access-logs?purpose=external_api&limit=1')
      .set('Authorization', `Bearer ${operator}`)
      .expect(200);
    expect(logs.body.data).toEqual([
      expect.objectContaining({ apiKeyId: preExistingExternal.body.data.id })
    ]);
  });

  it('shares source and API key rate limits through PostgreSQL and returns Retry-After', async () => {
    const app = await setup();
    const db = app.locals.stagingDatabase as StagingDatabase;
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '限流密钥', expiresInDays: 7 })
      .expect(201);

    for (let count = 0; count < 120; count += 1) {
      const result = await consumeIntegrationApiRateLimit(db, {
        identity: created.body.data.id,
        bucketKind: 'api_key',
        limit: 120
      });
      expect(result.allowed).toBe(true);
    }
    await mcpRead(app, '/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('X-API-Key', created.body.data.secret)
      .expect('Retry-After', '60')
      .expect(429)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_API_RATE_LIMITED'));

    for (let count = 0; count < 180; count += 1) {
      const result = await consumeIntegrationApiRateLimit(db, { identity: 'untrusted-source-ip', bucketKind: 'source', limit: 180 });
      expect(result.allowed).toBe(true);
    }
    const blockedSource = await consumeIntegrationApiRateLimit(db, { identity: 'untrusted-source-ip', bucketKind: 'source', limit: 180 });
    expect(blockedSource).toMatchObject({ allowed: false, requestCount: 181, retryAfterSeconds: 60 });

    const sourceBuckets = new Set(Array.from({ length: 70_000 }, (_, index) => integrationApiRateLimitIdentityHash({
      identity: `untrusted-source-${index}`,
      bucketKind: 'source'
    })));
    expect(sourceBuckets.size).toBeLessThanOrEqual(65_536);
    expect(Array.from(sourceBuckets).every((bucket) => /^source:[a-f0-9]{4}$/.test(bucket))).toBe(true);
    expect(integrationApiRateLimitIdentityHash({ identity: created.body.data.id, bucketKind: 'api_key' })).toMatch(/^[a-f0-9]{64}$/);
  });
});
