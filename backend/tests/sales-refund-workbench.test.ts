import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resolveAuditActionPage } from '../src/auth/pagePermissionMap.js';
import type { StagingDatabase } from '../src/db/connection.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('sales refund workbench', () => {
  const apps: Array<ReturnType<typeof createApp>> = [];
  const dirs: string[] = [];

  afterEach(() => {
    for (const app of apps.splice(0)) app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function setup(futureWriteApisEnabled = true) {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-refund-workbench-'));
    dirs.push(dir);
    const app = createApp({ dbPath: join(dir, 'staging.sqlite'), futureWriteApisEnabled });
    apps.push(app);
    const db = app.locals.stagingDatabase as StagingDatabase;
    seedDefaultTestUsers(db);
    insertFixtures(db);
    return { app, db };
  }

  function insertFixtures(db: StagingDatabase) {
    db.database.prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
      VALUES ('SHOP-1', '线上', '天猫', '凝识旗舰店', '启用', '{}')`).run();
    const insertOrder = db.database.prepare(`INSERT INTO staged_sales_orders
      (id, platform, shop_id, order_no, normalized_order_no, version_no, status, data_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`);
    insertOrder.run('ORDER-POSTED-1', '天猫', 'SHOP-1', 'TM-202607-001', 'tm-202607-001', 'posted', JSON.stringify({
      id: 'ORDER-POSTED-1', platform: '天猫', shopId: 'SHOP-1', shopName: '凝识旗舰店', orderNo: 'TM-202607-001',
      status: 'posted', settlementMonth: '2026-07', paidDate: '2026-07-02', postedAt: '2026-07-03T08:00:00.000Z'
    }), '2026-07-03T08:00:00.000Z', '2026-07-03T08:00:00.000Z');
    insertOrder.run('ORDER-POSTED-2', '抖音', 'SHOP-1', 'DY-202606-002', 'dy-202606-002', 'posted', JSON.stringify({
      id: 'ORDER-POSTED-2', platform: '抖音', shopId: 'SHOP-1', shopName: '凝识旗舰店', orderNo: 'DY-202606-002',
      status: 'posted', settlementMonth: '2026-06', paidDate: '2026-06-10', postedAt: '2026-06-11T08:00:00.000Z'
    }), '2026-06-11T08:00:00.000Z', '2026-06-11T08:00:00.000Z');
    insertOrder.run('ORDER-BLOCKED', '京东', 'SHOP-1', 'JD-BLOCKED', 'jd-blocked', 'price_missing', JSON.stringify({
      id: 'ORDER-BLOCKED', platform: '京东', shopId: 'SHOP-1', orderNo: 'JD-BLOCKED', status: 'price_missing'
    }), '2026-07-01', '2026-07-01');

    const insertLine = db.database.prepare(`INSERT INTO posted_sales_lines
      (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json)
      VALUES (?, ?, ?, ?, 1, ?, ?)`);
    insertLine.run('LINE-A', 'ORDER-POSTED-1', 'SU-A', '2026-07', 'active', JSON.stringify({
      id: 'LINE-A', stagedOrderId: 'ORDER-POSTED-1', salesUnitId: 'SU-A', sourceSkuCode: 'SKU-A', quantity: 2,
      sourceAmountCents: 11880, expressNo: 'EXP-001', warehouseId: 'WH-1', settlementMonth: '2026-07', status: 'active'
    }));
    insertLine.run('LINE-B', 'ORDER-POSTED-1', 'SU-B', '2026-07', 'active', JSON.stringify({
      id: 'LINE-B', stagedOrderId: 'ORDER-POSTED-1', salesUnitId: 'SU-B', sourceSkuCode: 'SKU-B', quantity: 1,
      revenueCents: 3990, expressNo: 'EXP-001', warehouseId: 'WH-1', settlementMonth: '2026-07', status: 'active'
    }));
    insertLine.run('LINE-C', 'ORDER-POSTED-2', 'SU-C', '2026-06', 'active', JSON.stringify({
      id: 'LINE-C', stagedOrderId: 'ORDER-POSTED-2', salesUnitId: 'SU-C', sourceSkuCode: 'SKU-C', quantity: 3,
      sourceAmountCents: 9000, expressNo: 'EXP-002', warehouseId: 'WH-2', settlementMonth: '2026-06', status: 'active'
    }));
    insertLine.run('LINE-OLD', 'ORDER-POSTED-2', 'SU-OLD', '2026-06', 'superseded', JSON.stringify({
      id: 'LINE-OLD', stagedOrderId: 'ORDER-POSTED-2', salesUnitId: 'SU-OLD', sourceSkuCode: 'SKU-OLD', quantity: 1,
      sourceAmountCents: 5000, settlementMonth: '2026-06', status: 'superseded'
    }));
  }

  async function token(app: ReturnType<typeof createApp>, loginAccount: string, password: string) {
    const response = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
    return response.body.data.token as string;
  }

  async function activatedToken(app: ReturnType<typeof createApp>, loginAccount: string, nextPassword: string) {
    const initial = await token(app, loginAccount, 'Demo123!');
    await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initial}`)
      .send({ currentPassword: 'Demo123!', newPassword: nextPassword }).expect(200);
    return token(app, loginAccount, nextPassword);
  }

  const draft = {
    postedOrderId: 'ORDER-POSTED-1', refundType: 'return_refund', handler: '王娇娇', notes: '平台售后单已核对',
    lines: [
      { postedSalesLineId: 'LINE-A', refundAmountCents: 5940, returnQuantity: 1 },
      { postedSalesLineId: 'LINE-B', refundAmountCents: 3990, returnQuantity: 1 }
    ]
  };

  it('lists only posted orders with server pagination and searchable structured filters', async () => {
    const { app } = setup();
    const admin = await token(app, 'junyu', 'Admin123321');

    const page = await request(app).get('/api/refund-workbench/orders?page=1&pageSize=1')
      .set('Authorization', `Bearer ${admin}`).expect(200);
    expect(page.body.meta).toMatchObject({ total: 2, page: 1, pageSize: 1 });
    expect(page.body.data).toHaveLength(1);

    const filtered = await request(app).get('/api/refund-workbench/orders?keyword=SKU-B&platform=%E5%A4%A9%E7%8C%AB&shopId=SHOP-1&month=2026-07&refundStatus=none')
      .set('Authorization', `Bearer ${admin}`).expect(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.data[0]).toMatchObject({ id: 'ORDER-POSTED-1', orderNo: 'TM-202607-001', refundStatus: 'none', lineCount: 2 });
    expect(JSON.stringify(filtered.body.data)).not.toContain('JD-BLOCKED');
    expect(JSON.stringify(filtered.body.data)).not.toContain('SKU-OLD');
  });

  it('returns line-addressable refund context and masks amounts for read-only users', async () => {
    const { app, db } = setup();
    db.database.prepare("UPDATE roles SET permissions_json = ?, data_json = ? WHERE id = 'supervisor'")
      .run(JSON.stringify(['salesData.view']), JSON.stringify({ id: 'supervisor', label: '主管', code: 'SUP', name: '梁潘', permissions: ['salesData.view'] }));
    const admin = await token(app, 'junyu', 'Admin123321');
    const supervisor = await activatedToken(app, 'liangpan', 'Supervisor123!');

    const detail = await request(app).get('/api/refund-workbench/orders/ORDER-POSTED-1')
      .set('Authorization', `Bearer ${admin}`).expect(200);
    expect(detail.body.data).toMatchObject({ id: 'ORDER-POSTED-1', originalAmountCents: 15870, confirmedRefundAmountCents: 0, remainingRefundAmountCents: 15870 });
    expect(detail.body.data.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'LINE-A', skuCode: 'SKU-A', quantity: 2, originalAmountCents: 11880, remainingReturnQuantity: 2 }),
      expect.objectContaining({ id: 'LINE-B', skuCode: 'SKU-B', quantity: 1, originalAmountCents: 3990 })
    ]));

    const masked = await request(app).get('/api/refund-workbench/orders/ORDER-POSTED-1')
      .set('Authorization', `Bearer ${supervisor}`).expect(200);
    expect(masked.body.data).toMatchObject({ amountMasked: true });
    expect(JSON.stringify(masked.body.data)).not.toContain('15870');
    expect(JSON.stringify(masked.body.data)).not.toContain('11880');
  });

  it('creates multiple drafts by posted line, updates a draft append-only, then submits it pending', async () => {
    const { app, db } = setup();
    const assistant = await activatedToken(app, 'wangjiaojiao', 'Assistant123!');
    const first = await request(app).post('/api/sales-refund-records').set('Authorization', `Bearer ${assistant}`)
      .send(draft).expect(200);
    const second = await request(app).post('/api/sales-refund-records').set('Authorization', `Bearer ${assistant}`)
      .send({ ...draft, notes: '第二笔售后', lines: [{ postedSalesLineId: 'LINE-A', refundAmountCents: 100, returnQuantity: 1 }] }).expect(200);
    expect(first.body.data).toMatchObject({ postedOrderId: 'ORDER-POSTED-1', status: 'draft', refundType: 'return_refund', handler: '王娇娇', totalRefundAmountCents: 9930 });
    expect(second.body.data.id).not.toBe(first.body.data.id);

    const updated = await request(app).patch(`/api/sales-refund-records/${first.body.data.id}`)
      .set('Authorization', `Bearer ${assistant}`).send({ ...draft, refundType: 'refund_only', notes: '改为仅退款', lines: [{ postedSalesLineId: 'LINE-A', refundAmountCents: 5000, returnQuantity: 0 }] }).expect(200);
    expect(updated.body.data).toMatchObject({ status: 'draft', refundType: 'refund_only', notes: '改为仅退款', totalRefundAmountCents: 5000 });

    const submitted = await request(app).post(`/api/sales-refund-records/${first.body.data.id}/submit`)
      .set('Authorization', `Bearer ${assistant}`).send({}).expect(200);
    expect(submitted.body.data.status).toBe('pending');
    expect(db.database.prepare('SELECT event_type FROM sales_refund_events WHERE refund_record_id = ? ORDER BY created_at, id').all(first.body.data.id))
      .toEqual(expect.arrayContaining([{ event_type: 'created' }, { event_type: 'updated' }, { event_type: 'submitted' }]));
    expect(db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_lines WHERE refund_record_id = ? AND status = 'archived'").get(first.body.data.id)).toEqual({ count: 2 });
    expect(JSON.stringify(db.database.prepare("SELECT data_json FROM audit_logs WHERE action LIKE '%退款%' ORDER BY at").all())).not.toContain('5000');
  });

  it('rejects unmatched, non-posted, foreign-line, invalid amount, and post-submit edits', async () => {
    const { app } = setup();
    const assistant = await activatedToken(app, 'wangjiaojiao', 'Assistant123!');
    const headers = { Authorization: `Bearer ${assistant}` };

    await request(app).post('/api/sales-refund-records').set(headers).send({ ...draft, postedOrderId: 'ORDER-BLOCKED' }).expect(409);
    await request(app).post('/api/sales-refund-records').set(headers).send({ ...draft, postedOrderId: 'MISSING' }).expect(404);
    await request(app).post('/api/sales-refund-records').set(headers).send({ ...draft, lines: [{ postedSalesLineId: 'LINE-C', refundAmountCents: 100, returnQuantity: 1 }] }).expect(422);
    await request(app).post('/api/sales-refund-records').set(headers).send({ ...draft, lines: [{ postedSalesLineId: 'LINE-A', refundAmountCents: 1.5, returnQuantity: 1 }] }).expect(422);

    const created = await request(app).post('/api/sales-refund-records').set(headers).send(draft).expect(200);
    await request(app).post(`/api/sales-refund-records/${created.body.data.id}/submit`).set(headers).send({}).expect(200);
    await request(app).patch(`/api/sales-refund-records/${created.body.data.id}`).set(headers).send(draft).expect(409);
  });

  it('allows read access but limits gated writes to refund managers and leaves dashboard rows untouched', async () => {
    const enabled = setup(true);
    const assistant = await activatedToken(enabled.app, 'wangjiaojiao', 'Assistant123!');
    const supervisor = await activatedToken(enabled.app, 'liangpan', 'Supervisor123!');
    const admin = await token(enabled.app, 'junyu', 'Admin123321');
    await request(enabled.app).get('/api/refund-workbench/orders').set('Authorization', `Bearer ${supervisor}`).expect(200);
    await request(enabled.app).post('/api/sales-refund-records').set('Authorization', `Bearer ${supervisor}`).send(draft).expect(403);
    const before = enabled.db.database.prepare('SELECT COUNT(*) AS count FROM sales_orders').get();
    const created = await request(enabled.app).post('/api/sales-refund-records').set('Authorization', `Bearer ${assistant}`).send(draft).expect(200);
    await request(enabled.app).post('/api/sales-refund-records').set('Authorization', `Bearer ${admin}`)
      .send({ ...draft, notes: '系统管理员代办' }).expect(200);
    await request(enabled.app).post(`/api/sales-refund-records/${created.body.data.id}/submit`).set('Authorization', `Bearer ${assistant}`).send({}).expect(200);
    expect(enabled.db.database.prepare('SELECT COUNT(*) AS count FROM sales_orders').get()).toEqual(before);
    expect(enabled.db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_records WHERE status IN ('confirmed', 'reversed')").get()).toEqual({ count: 0 });

    const disabled = setup(false);
    const disabledAdmin = await token(disabled.app, 'junyu', 'Admin123321');
    const gated = await request(disabled.app).post('/api/sales-refund-records').set('Authorization', `Bearer ${disabledAdmin}`).send(draft).expect(404);
    expect(gated.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
  });

  it('owns refund draft audit actions under the refund page', () => {
    for (const action of ['创建销售退款草稿', '更新销售退款草稿', '提交销售退款待核实']) {
      expect(resolveAuditActionPage(action)).toEqual({ pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' });
    }
  });
});
