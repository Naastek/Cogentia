import { seedHistoricalMonthClose } from './helpers/historicalMonthClose.js';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from './helpers/request.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('sales attribution and month close', () => {
  type TestApp = Awaited<ReturnType<typeof createApp>>;
  const apps: TestApp[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.locals.stagingDatabase.close()));
  });

  async function appForTest() {
    const directory = mkdtempSync(join(tmpdir(), 'rbos-sales-attribution-'));
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(directory, 'db.sqlite')), futureWriteApisEnabled: true });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    apps.push(app);
    return app;
  }

  async function token(app: TestApp, loginAccount: string, password: string) {
    return (await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200)).body.data.token as string;
  }

  async function activatedToken(app: TestApp, loginAccount: string, password: string) {
    const initial = await token(app, loginAccount, 'Demo123!');
    await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initial}`).send({ currentPassword: 'Demo123!', newPassword: password }).expect(200);
    return token(app, loginAccount, password);
  }

  async function seedMonthlyOrder(app: TestApp, orderNo: string) {
    const db = app.locals.stagingDatabase.database;
    const shop = { id: 'SHOP-ATTR', channel: 'direct', platform: '直营', shop: '归属测试店铺', status: '启用' };
    await db.prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
    await db.prepare(`INSERT INTO warehouse_outbound_import_batches
      (id, warehouse_id, source_filename, template_type, settlement_month, status, period_start, period_end, row_count, validation_json, data_json, posted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
      .run('BATCH-ATTR', 'WH-AH-CZ', 'sales.xlsx', 'standard', '2026-06', 'confirmed', '2026-06-01', '2026-06-30', 1, '{}', '{}');
    await db.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, raw_shop_name, quantity, outbound_date, order_no, normalized_order_no, status, data_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`)
      .run('LINE-ATTR', 'BATCH-ATTR', 'WH-AH-CZ', shop.id, shop.shop, 2, '2026-06-18', orderNo, orderNo.toLocaleLowerCase(), '{}');
  }

  it('assigns any active user, requires complete attribution, and lets finance close the month', async () => {
    const app = await appForTest();
    await seedMonthlyOrder(app, 'ORDER-1001');
    const assistant = await activatedToken(app, 'wangjiaojiao', 'Assistant123!');

    const users = await request(app).get('/api/sales-attributions/user-options').set('Authorization', `Bearer ${assistant}`).expect(200);
    expect(users.body.data.some((user: { roleId: string }) => user.roleId === 'product_manager')).toBe(true);

    const blocked = await request(app).get('/api/month-close/2026-06/preflight').set('Authorization', `Bearer ${assistant}`).expect(200);
    expect(blocked.body.data).toMatchObject({ canClose: false, unassignedOrders: 1 });

    const preview = await request(app).post('/api/sales-attributions/preview').set('Authorization', `Bearer ${assistant}`)
      .send({ settlementMonth: '2026-06', userId: 'U-PM-01', orderNumbers: 'ORDER-1001' }).expect(200);
    expect(preview.body.data.rows[0]).toMatchObject({ status: 'ready', shopName: '归属测试店铺' });

    await request(app).post('/api/sales-attributions/assign').set('Authorization', `Bearer ${assistant}`)
      .send({ settlementMonth: '2026-06', userId: 'U-PM-01', orderNumbers: 'ORDER-1001' }).expect(200);
    const attributionList = await request(app).get('/api/sales-attributions?month=2026-06').set('Authorization', `Bearer ${assistant}`).expect(200);
    expect(attributionList.body.data.rows[0]).toMatchObject({ orderNo: 'ORDER-1001', attributedUserName: '蔡燕' });
    expect(attributionList.body.data.userSummary[0]).toMatchObject({ userName: '蔡燕', orderCount: 1, quantity: 2 });
    const revisions = await app.locals.stagingDatabase.database.prepare(`SELECT version, from_user_id, to_user_id, changed_by
      FROM sales_order_attribution_revisions WHERE settlement_month = ? AND normalized_order_no = ?`).all('2026-06', 'order-1001');
    expect(revisions).toEqual([expect.objectContaining({ version: 1, from_user_id: null, to_user_id: 'U-PM-01', changed_by: '王娇娇' })]);
    const ready = await request(app).get('/api/month-close/2026-06/preflight').set('Authorization', `Bearer ${assistant}`).expect(200);
    expect(ready.body.data).toMatchObject({ canClose: true, assignedOrders: 1, unassignedOrders: 0 });

    await request(app).post('/api/month-close/2026-06/lock').set('Authorization', `Bearer ${assistant}`).send({}).expect(404);
    const historical = await seedHistoricalMonthClose(app.locals.stagingDatabase, '2026-06');
    const read = await request(app).get('/api/month-close/2026-06').set('Authorization', `Bearer ${assistant}`).expect(200);
    expect(read.body.data).toEqual(historical);
    await request(app).post('/api/sales-attributions/assign').set('Authorization', `Bearer ${assistant}`)
      .send({ settlementMonth: '2026-06', userId: 'U-SA-01', orderNumbers: 'ORDER-1001', changeReason: '月结后改派' })
      .expect(200);
  });

  it('returns 404 for the retired month lock route', async () => {
    const app = await appForTest();
    const assistant = await activatedToken(app, 'wangjiaojiao', 'Assistant123!');
    await request(app).post('/api/month-close/2026-06/lock').set('Authorization', `Bearer ${assistant}`).send({}).expect(404);
  });
});
