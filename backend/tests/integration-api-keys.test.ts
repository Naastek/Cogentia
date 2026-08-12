import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { consumeIntegrationApiRateLimit, integrationApiRateLimitIdentityHash } from '../src/workflows/integrations/apiKeys.js';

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
    await db.database.prepare("INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES ('SU-EXT', 'P-EXT', 'SKU-EXT', '启用', '{\"name\":\"接口货品\"}')").run();
    await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
      (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
      VALUES ('OBI-EXT', 'WH-EXT', 'external.xlsx', 'test', 'confirmed', 2, '{}', '{}')`).run();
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
    return app;
  }

  it('creates a one-time secret and exposes only aggregated read-only metrics', async () => {
    const app = await setup();
    const admin = await login(app, 'junyu', 'Admin123321');
    const created = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '龙虾销售读取', expiresInDays: 30 })
      .expect(201);

    expect(created.body.data).toMatchObject({
      name: '龙虾销售读取',
      scopes: ['sales.metrics.read'],
      status: 'active'
    });
    expect(created.body.data.secret).toMatch(/^cog_sk_[A-Za-z0-9_-]{10}_[A-Za-z0-9_-]{32,}$/);

    const listed = await request(app).get('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(listed.body.data).toHaveLength(1);
    expect(listed.body.data[0]).not.toHaveProperty('secret');
    expect(listed.body.data[0]).not.toHaveProperty('keyHash');

    await request(app)
      .get('/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=day')
      .expect(401);
    const metrics = await request(app)
      .get('/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=day')
      .set('X-API-Key', created.body.data.secret)
      .expect(200);
    expect(metrics.body.data).toEqual({
      metricBasis: {
        outboundQuantity: 'confirmed_warehouse_outbound',
        salesAmount: 'active_imported_amount_snapshots'
      },
      period: { dateFrom: '2026-08-01', dateTo: '2026-08-31' },
      granularity: 'day',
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
        keyName: '龙虾销售读取',
        method: 'GET',
        path: '/api/external/v1/sales-metrics',
        statusCode: 200
      })
    ]);
    expect(JSON.stringify(logs.body)).not.toContain(created.body.data.secret);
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
    await request(app)
      .get('/api/external/v1/sales-metrics?dateFrom=2025-01-01&dateTo=2026-08-01&granularity=day')
      .set('Authorization', `Bearer ${secret}`)
      .expect(422)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_SALES_DATE_RANGE_TOO_LARGE'));

    await request(app)
      .post(`/api/integration/api-keys/${created.body.data.id}/revoke`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    await request(app)
      .get('/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('Authorization', `Bearer ${secret}`)
      .expect(401);

    const expiring = await request(app)
      .post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '已过期密钥', expiresInDays: 7 })
      .expect(201);
    await db.database.prepare("UPDATE integration_api_keys SET expires_at = '2020-01-01T00:00:00Z' WHERE id = ?").run(expiring.body.data.id);
    await request(app)
      .get('/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
      .set('Authorization', `Bearer ${expiring.body.data.secret}`)
      .expect(401);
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
    await request(app)
      .get('/api/external/v1/sales-metrics?dateFrom=2026-08-01&dateTo=2026-08-31&granularity=month')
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
