import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from './helpers/request.js';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('sales import, month close, and commission trial workflows', () => {
  function appForTest(
    options: {
      futureWriteApisEnabled?: boolean;
      commissionPreviewTtlMs?: number;
      commissionPreviewCacheMaxEntries?: number;
      commissionPreviewCacheMaxEntriesPerSession?: number;
    } = {}
  ) {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-trial-')), 'staging.sqlite');
    const app = createApp({
      dbPath,
      futureWriteApisEnabled: options.futureWriteApisEnabled ?? true,
      commissionPreviewTtlMs: options.commissionPreviewTtlMs,
      commissionPreviewCacheMaxEntries: options.commissionPreviewCacheMaxEntries,
      commissionPreviewCacheMaxEntriesPerSession: options.commissionPreviewCacheMaxEntriesPerSession
    });
    seedDefaultTestUsers(app.locals.stagingDatabase);
    return app;
  }

  async function adminToken(app: ReturnType<typeof createApp>) {
    return (
      await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)
    ).body.data.token as string;
  }

  async function createCommissionUser(app: ReturnType<typeof createApp>, admin: string, suffix: string) {
    const roleId = `commission_${suffix}`;
    const loginAccount = `commission-${suffix}`;
    const initialPassword = `Commission${suffix}Initial123!`;
    const settledPassword = `Commission${suffix}Settled123!`;
    await request(app)
      .post('/api/roles')
      .set('Authorization', `Bearer ${admin}`)
      .send({ id: roleId, role: `提成试算员 ${suffix}`, code: `C${suffix.toUpperCase()}`, permissions: ['performance.view', 'commission.preview'], status: '启用' })
      .expect(201);
    await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${admin}`)
      .send({ id: `U-COMMISSION-${suffix.toUpperCase()}`, name: `提成试算员 ${suffix}`, loginAccount, initialPassword, roleId, status: '启用' })
      .expect(201);
    const initial = await request(app).post('/api/auth/login').send({ loginAccount, password: initialPassword }).expect(200);
    await request(app)
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${initial.body.data.token}`)
      .send({ currentPassword: initialPassword, newPassword: settledPassword })
      .expect(200);
    return {
      loginAccount,
      settledPassword,
      token: (await request(app).post('/api/auth/login').send({ loginAccount, password: settledPassword }).expect(200)).body.data.token as string
    };
  }

  it('previews and posts sales import, locks month, and snapshots commission trial', async () => {
    const app = appForTest({ futureWriteApisEnabled: true });
    const token = (
      await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)
    ).body.data.token as string;

    const csv = 'order_no,amount,owner,refund_amount\nSO-001,1000,王娇娇,0\nSO-002,880,黄诗敏,120';
    const preview = await request(app).post('/api/sales-import/preview').set('Authorization', `Bearer ${token}`).send({ csv }).expect(201);

    expect(preview.body.data.rows).toHaveLength(2);
    expect(preview.body.data.validationErrors).toEqual([]);

    await request(app).post('/api/sales-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId }).expect(200);

    const correction = await request(app)
      .post('/api/corrections')
      .set('Authorization', `Bearer ${token}`)
      .send({ orderNo: 'SO-002', partialRefundAmount: 120, reason: '客户部分退款', settlementMonth: '2026-06' })
      .expect(201);
    expect(correction.body.data.reason).toBe('客户部分退款');

    await request(app).post('/api/month-close').set('Authorization', `Bearer ${token}`).send({ settlementMonth: '2026-06' }).expect(201);
    const locked = await request(app).post('/api/month-close/2026-06/lock').set('Authorization', `Bearer ${token}`).send({}).expect(200);
    expect(locked.body.data.locked).toBe(true);

    const previewCommission = await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ planName: '预发阶梯提成', baseAmount: 120000, tiers: [{ threshold: 0, rate: 0.03 }, { threshold: 100000, rate: 0.05 }] })
      .expect(200);
    expect(previewCommission.body.data.commissionAmount).toBe(6000);

    await request(app)
      .post('/api/performance-attributions')
      .set('Authorization', `Bearer ${token}`)
      .send({ owner: '王娇娇', role: '销售', salesAmount: 1000, ratio: 60, settlementMonth: '2026-06' })
      .expect(409);

    await request(app)
      .post('/api/commission/snapshot')
      .set('Authorization', `Bearer ${token}`)
      .send({ settlementMonth: '2026-06', previewId: previewCommission.body.data.previewId })
      .expect(409);

    const auditLogs = await request(app).get('/api/audit-logs').set('Authorization', `Bearer ${token}`).expect(200);
    expect(auditLogs.body.data.some((row: { action: string }) => row.action === '锁定月结')).toBe(true);

    app.locals.stagingDatabase.close();
  });

  it('rejects invalid sales import confirmation before posting rows', async () => {
    const app = appForTest();
    const token = await adminToken(app);
    const csv = 'order_no,amount,owner,refund_amount\nSO-001,1000,王娇娇,0\nSO-002,,黄诗敏,120';
    const preview = await request(app).post('/api/sales-import/preview').set('Authorization', `Bearer ${token}`).send({ csv }).expect(201);

    expect(preview.body.data.validationErrors[0].message).toBe('销售金额不能为空');

    const response = await request(app).post('/api/sales-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId }).expect(409);

    expect(response.body.error.code).toBe('IMPORT_BATCH_NOT_CONFIRMABLE');
    app.locals.stagingDatabase.close();
  });

  it('rejects sales import preview before persistence when any parsed settlement month is locked', async () => {
    const app = appForTest();
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;
    database
      .prepare(
        `INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
         VALUES ('MC-PREVIEW-LOCKED', '2026-06', 1, '已锁账', '{}', '{}')`
      )
      .run();

    await request(app)
      .post('/api/sales-import/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        csv: 'order_no,amount,settlement_month\nSO-PREVIEW-OPEN,100,2026-05\nSO-PREVIEW-LOCKED,200,2026-06'
      })
      .expect(409)
      .expect((response) => {
        expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
      });

    const batchCount = database.prepare('SELECT COUNT(*) AS count FROM sales_import_batches').get() as { count: number };
    const auditCount = database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '检查销售导入文件'").get() as { count: number };
    expect(batchCount.count).toBe(0);
    expect(auditCount.count).toBe(0);

    app.locals.stagingDatabase.close();
  });

  it('rejects zero-row sales import previews without creating a batch or audit log', async () => {
    const app = appForTest();
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;
    const emptyInputs: Array<Record<string, unknown> | undefined> = [undefined, { csv: '' }, { csv: 'order_no,amount,settlement_month' }];

    for (const input of emptyInputs) {
      const pending = request(app)
        .post('/api/sales-import/preview')
        .set('Authorization', `Bearer ${token}`);
      if (input !== undefined) {
        pending.send(input);
      }
      await pending
        .expect(400)
        .expect((response) => {
          expect(response.body.error.code).toBe('EMPTY_SALES_IMPORT');
          expect(response.body.error.message).toBe('销售导入文件没有可导入的数据行。');
        });
    }

    const batchCount = database.prepare('SELECT COUNT(*) AS count FROM sales_import_batches').get() as { count: number };
    const auditCount = database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '检查销售导入文件'").get() as { count: number };
    expect(batchCount.count).toBe(0);
    expect(auditCount.count).toBe(0);

    app.locals.stagingDatabase.close();
  });

  it('strictly validates an explicitly supplied fallback settlement month before persistence', async () => {
    const app = appForTest();
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;

    for (const settlementMonth of ['2026-13', '', 202606]) {
      await request(app)
        .post('/api/sales-import/preview')
        .set('Authorization', `Bearer ${token}`)
        .send({
          settlementMonth,
          csv: 'order_no,amount,settlement_month\nSO-EXPLICIT-FALLBACK,100,2026-05'
        })
        .expect(400)
        .expect((response) => {
          expect(response.body.error.code).toBe('INVALID_SETTLEMENT_MONTH');
        });
    }

    const batchCount = database.prepare('SELECT COUNT(*) AS count FROM sales_import_batches').get() as { count: number };
    const auditCount = database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '检查销售导入文件'").get() as { count: number };
    expect(batchCount.count).toBe(0);
    expect(auditCount.count).toBe(0);

    app.locals.stagingDatabase.close();
  });

  it('rejects a locked explicit fallback settlement month before persistence even when rows declare an open month', async () => {
    const app = appForTest();
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;
    database
      .prepare(
        `INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
         VALUES ('MC-FALLBACK-LOCKED', '2026-06', 1, '已锁账', '{}', '{}')`
      )
      .run();

    await request(app)
      .post('/api/sales-import/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        settlementMonth: '2026-06',
        csv: 'order_no,amount,settlement_month\nSO-OPEN-ROW,100,2026-05'
      })
      .expect(409)
      .expect((response) => {
        expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
      });

    const batchCount = database.prepare('SELECT COUNT(*) AS count FROM sales_import_batches').get() as { count: number };
    const auditCount = database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '检查销售导入文件'").get() as { count: number };
    expect(batchCount.count).toBe(0);
    expect(auditCount.count).toBe(0);

    app.locals.stagingDatabase.close();
  });

  it('rejects invalid numeric values in trial workflow writes', async () => {
    const app = appForTest({ futureWriteApisEnabled: true });
    const token = await adminToken(app);

    await request(app)
      .post('/api/corrections')
      .set('Authorization', `Bearer ${token}`)
      .send({ orderNo: 'SO-NEG', partialRefundAmount: -1, reason: '非法金额', settlementMonth: '2026-06' })
      .expect(400);
    await request(app)
      .post('/api/performance-attributions')
      .set('Authorization', `Bearer ${token}`)
      .send({ owner: '王娇娇', role: '销售', salesAmount: 1000, ratio: 160, settlementMonth: '2026-06' })
      .expect(400);
    await request(app)
      .post('/api/performance-attributions')
      .set('Authorization', `Bearer ${token}`)
      .send({ owner: '王娇娇', role: '销售', salesAmount: '', ratio: 60, settlementMonth: '2026-06' })
      .expect(400)
      .expect((response) => {
        expect(response.body.error.code).toBe('INVALID_NUMERIC_VALUE');
      });
    await request(app)
      .post('/api/performance-attributions')
      .set('Authorization', `Bearer ${token}`)
      .send({ owner: '王娇娇', role: '销售', salesAmount: 1000, ratio: '', settlementMonth: '2026-06' })
      .expect(400)
      .expect((response) => {
        expect(response.body.error.code).toBe('INVALID_NUMERIC_VALUE');
      });
    await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ planName: '非法阶梯', baseAmount: -120000, tiers: [{ threshold: 0, rate: 1.2 }] })
      .expect(400);
    await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ planName: '布尔提成基数', baseAmount: true, tiers: [{ threshold: 0, rate: 0.05 }] })
      .expect(400)
      .expect((response) => {
        expect(response.body.error.code).toBe('INVALID_NUMERIC_VALUE');
      });
    await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ planName: '布尔提成比例', baseAmount: 1000, tiers: [{ threshold: 0, rate: true }] })
      .expect(400)
      .expect((response) => {
        expect(response.body.error.code).toBe('INVALID_NUMERIC_VALUE');
      });
    await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ planName: '空阶梯对象', baseAmount: 1000, tiers: [null] })
      .expect(400)
      .expect((response) => {
        expect(response.body.error.code).toBe('INVALID_COMMISSION_PLAN');
      });

    const invalidNumericBodies = [
      { planName: '空提成基数', baseAmount: null, tiers: [{ threshold: 0, rate: 0.05 }] },
      { planName: '数组提成基数', baseAmount: [], tiers: [{ threshold: 0, rate: 0.05 }] },
      { planName: '空阶梯门槛', baseAmount: 1000, tiers: [{ threshold: null, rate: 0.05 }] },
      { planName: '数组阶梯门槛', baseAmount: 1000, tiers: [{ threshold: [], rate: 0.05 }] },
      { planName: '空提成比例', baseAmount: 1000, tiers: [{ threshold: 0, rate: null }] },
      { planName: '数组提成比例', baseAmount: 1000, tiers: [{ threshold: 0, rate: [] }] }
    ];
    for (const body of invalidNumericBodies) {
      await request(app)
        .post('/api/commission/preview')
        .set('Authorization', `Bearer ${token}`)
        .send(body)
        .expect(400)
        .expect((response) => {
          expect(response.body.error.code).toBe('INVALID_NUMERIC_VALUE');
        });
    }
    await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${token}`)
      .expect(400)
      .expect((response) => {
        expect(response.body.error.code).toBe('INVALID_COMMISSION_PLAN');
      });
    await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ planName: '超长阶梯', baseAmount: 1000, tiers: Array.from({ length: 51 }, (_, threshold) => ({ threshold, rate: 0.05 })) })
      .expect(400)
      .expect((response) => {
        expect(response.body.error.code).toBe('INVALID_COMMISSION_PLAN');
      });
    await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ planName: '方'.repeat(121), baseAmount: 1000, tiers: [{ threshold: 0, rate: 0.05 }] })
      .expect(400)
      .expect((response) => {
        expect(response.body.error.code).toBe('INVALID_COMMISSION_PLAN');
      });

    app.locals.stagingDatabase.close();
  });

  it('binds commission previews to one user session and redacts snapshot responses without profit field access', async () => {
    const app = appForTest();
    const admin = await adminToken(app);
    const userA = await createCommissionUser(app, admin, 'a');
    const userB = await createCommissionUser(app, admin, 'b');
    const secondSessionA = (
      await request(app).post('/api/auth/login').send({ loginAccount: userA.loginAccount, password: userA.settledPassword }).expect(200)
    ).body.data.token as string;

    const preview = await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ planName: '会话隔离方案', baseAmount: 1000, tiers: [{ threshold: 0, rate: 0.05 }] })
      .expect(200);
    expect(preview.body.data).toMatchObject({ baseAmount: null, appliedRate: null, commissionAmount: null });

    for (const foreignToken of [userB.token, secondSessionA]) {
      await request(app)
        .post('/api/commission/snapshot')
        .set('Authorization', `Bearer ${foreignToken}`)
        .send({ settlementMonth: '2026-08', previewId: preview.body.data.previewId })
        .expect(400)
        .expect((response) => {
          expect(response.body.error.code).toBe('INVALID_COMMISSION_PREVIEW');
        });
    }
    expect((app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM commission_settlement_snapshots').get() as { count: number }).count).toBe(0);

    const snapshot = await request(app)
      .post('/api/commission/snapshot')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ settlementMonth: '2026-08', previewId: preview.body.data.previewId })
      .expect(201);
    expect(snapshot.body.data).toMatchObject({ baseAmount: null, appliedRate: null, commissionAmount: null });
    expect(snapshot.body.data.tiers).toEqual([{ threshold: null, rate: null }]);

    app.locals.stagingDatabase.close();
  });

  it('expires and bounds the in-memory commission preview cache', async () => {
    const expiryApp = appForTest({ commissionPreviewTtlMs: 1 });
    const expiryToken = await adminToken(expiryApp);
    const expiring = await request(expiryApp)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${expiryToken}`)
      .send({ planName: '短期方案', baseAmount: 1000, tiers: [{ threshold: 0, rate: 0.05 }] })
      .expect(200);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await request(expiryApp)
      .post('/api/commission/snapshot')
      .set('Authorization', `Bearer ${expiryToken}`)
      .send({ settlementMonth: '2026-08', previewId: expiring.body.data.previewId })
      .expect(400);
    expiryApp.locals.stagingDatabase.close();

    const boundedApp = appForTest({ commissionPreviewCacheMaxEntries: 1 });
    const boundedToken = await adminToken(boundedApp);
    const first = await request(boundedApp)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${boundedToken}`)
      .send({ planName: '被淘汰方案', baseAmount: 1000, tiers: [{ threshold: 0, rate: 0.05 }] })
      .expect(200);
    const second = await request(boundedApp)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${boundedToken}`)
      .send({ planName: '保留方案', baseAmount: 2000, tiers: [{ threshold: 0, rate: 0.06 }] })
      .expect(200);
    await request(boundedApp)
      .post('/api/commission/snapshot')
      .set('Authorization', `Bearer ${boundedToken}`)
      .send({ settlementMonth: '2026-08', previewId: first.body.data.previewId })
      .expect(400);
    await request(boundedApp)
      .post('/api/commission/snapshot')
      .set('Authorization', `Bearer ${boundedToken}`)
      .send({ settlementMonth: '2026-08', previewId: second.body.data.previewId })
      .expect(201);
    boundedApp.locals.stagingDatabase.close();

    const sessionBoundedApp = appForTest({ commissionPreviewCacheMaxEntries: 10, commissionPreviewCacheMaxEntriesPerSession: 1 });
    const sessionBoundedToken = await adminToken(sessionBoundedApp);
    const sessionFirst = await request(sessionBoundedApp)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${sessionBoundedToken}`)
      .send({ planName: '会话内被淘汰方案', baseAmount: 1000, tiers: [{ threshold: 0, rate: 0.05 }] })
      .expect(200);
    const sessionSecond = await request(sessionBoundedApp)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${sessionBoundedToken}`)
      .send({ planName: '会话内保留方案', baseAmount: 2000, tiers: [{ threshold: 0, rate: 0.06 }] })
      .expect(200);
    await request(sessionBoundedApp)
      .post('/api/commission/snapshot')
      .set('Authorization', `Bearer ${sessionBoundedToken}`)
      .send({ settlementMonth: '2026-08', previewId: sessionFirst.body.data.previewId })
      .expect(400);
    await request(sessionBoundedApp)
      .post('/api/commission/snapshot')
      .set('Authorization', `Bearer ${sessionBoundedToken}`)
      .send({ settlementMonth: '2026-08', previewId: sessionSecond.body.data.previewId })
      .expect(201);
    sessionBoundedApp.locals.stagingDatabase.close();
  });

  it('rejects correction writes when a locked month-close snapshot is hidden behind an unlocked batch', async () => {
    const app = appForTest();
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;
    database
      .prepare(
        `INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
         VALUES ('MC-2026-06', '2026-06', 0, '待锁账', '{}', '{}')`
      )
      .run();
    database
      .prepare(
        `INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
         VALUES ('SNAP-2026-06', '2026-06', 1, 'month_close', '{}')`
      )
      .run();

    await request(app)
      .post('/api/corrections')
      .set('Authorization', `Bearer ${token}`)
      .send({ orderNo: 'SO-SNAPSHOT-LOCKED', partialRefundAmount: 12, reason: '快照锁账', settlementMonth: '2026-06' })
      .expect(409)
      .expect((response) => {
        expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
      });

    app.locals.stagingDatabase.close();
  });

  it('rolls back month-close lock state when lock audit logging fails', async () => {
    const app = appForTest({ futureWriteApisEnabled: true });
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;
    await request(app).post('/api/month-close').set('Authorization', `Bearer ${token}`).send({ settlementMonth: '2026-06' }).expect(201);
    database.exec(`
      CREATE TRIGGER fail_month_close_lock_audit
      BEFORE INSERT ON audit_logs
      WHEN NEW.action = '锁定月结'
      BEGIN
        SELECT RAISE(FAIL, 'forced lock audit failure');
      END;
    `);

    await request(app).post('/api/month-close/2026-06/lock').set('Authorization', `Bearer ${token}`).send({}).expect(500);

    const batch = database.prepare('SELECT locked, status FROM month_close_batches WHERE settlement_month = ?').get('2026-06') as {
      locked: number;
      status: string;
    };
    const snapshotCount = database
      .prepare("SELECT COUNT(*) AS count FROM month_close_snapshots WHERE settlement_month = ? AND snapshot_type = 'month_close'")
      .get('2026-06') as { count: number };
    const lockAuditCount = database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '锁定月结'").get() as { count: number };
    expect(batch).toMatchObject({ locked: 0, status: '待锁账' });
    expect(snapshotCount.count).toBe(0);
    expect(lockAuditCount.count).toBe(0);

    app.locals.stagingDatabase.close();
  });

  it('rolls back performance attribution when audit logging fails', async () => {
    const app = appForTest({ futureWriteApisEnabled: true });
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;
    database.exec(`
      CREATE TRIGGER fail_performance_attribution_audit
      BEFORE INSERT ON audit_logs
      WHEN NEW.action = '新增业绩归因'
      BEGIN
        SELECT RAISE(FAIL, 'forced audit failure');
      END;
    `);

    await request(app)
      .post('/api/performance-attributions')
      .set('Authorization', `Bearer ${token}`)
      .send({ owner: '王娇娇', role: '销售', salesAmount: 1000, ratio: 60, settlementMonth: '2026-06' })
      .expect(500);

    const count = database.prepare('SELECT COUNT(*) AS count FROM performance_attributions').get() as { count: number };
    expect(count.count).toBe(0);

    app.locals.stagingDatabase.close();
  });

  it('rolls back correction rows when correction audit logging fails', async () => {
    const app = appForTest();
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;
    database.exec(`
      CREATE TRIGGER fail_correction_audit
      BEFORE INSERT ON audit_logs
      WHEN NEW.action = '新增退款校正'
      BEGIN
        SELECT RAISE(FAIL, 'forced correction audit failure');
      END;
    `);

    await request(app)
      .post('/api/corrections')
      .set('Authorization', `Bearer ${token}`)
      .send({ orderNo: 'SO-CORRECTION-ROLLBACK', partialRefundAmount: 20, reason: '审计失败回滚', settlementMonth: '2026-06' })
      .expect(500);

    const count = database.prepare('SELECT COUNT(*) AS count FROM correction_rows WHERE order_no = ?').get('SO-CORRECTION-ROLLBACK') as {
      count: number;
    };
    expect(count.count).toBe(0);

    app.locals.stagingDatabase.close();
  });

  it('rolls back commission snapshots when snapshot audit logging fails', async () => {
    const app = appForTest({ futureWriteApisEnabled: true });
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;
    database.exec(`
      CREATE TRIGGER fail_commission_snapshot_audit
      BEFORE INSERT ON audit_logs
      WHEN NEW.action = '生成提成快照'
      BEGIN
        SELECT RAISE(FAIL, 'forced commission snapshot audit failure');
      END;
    `);

    const preview = await request(app)
      .post('/api/commission/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ planName: '回滚测试方案', baseAmount: 1000, tiers: [{ threshold: 0, rate: 0.05 }] })
      .expect(200);

    await request(app)
      .post('/api/commission/snapshot')
      .set('Authorization', `Bearer ${token}`)
      .send({ settlementMonth: '2026-06', previewId: preview.body.data.previewId })
      .expect(500);

    const count = database
      .prepare('SELECT COUNT(*) AS count FROM commission_settlement_snapshots WHERE settlement_month = ?')
      .get('2026-06') as { count: number };
    expect(count.count).toBe(0);

    app.locals.stagingDatabase.close();
  });

  it('rolls back sales import preview batches when preview audit logging fails', async () => {
    const app = appForTest();
    const token = await adminToken(app);
    const database = app.locals.stagingDatabase.database;
    database.exec(`
      CREATE TRIGGER fail_sales_import_preview_audit
      BEFORE INSERT ON audit_logs
      WHEN NEW.action = '检查销售导入文件'
      BEGIN
        SELECT RAISE(FAIL, 'forced preview audit failure');
      END;
    `);

    await request(app)
      .post('/api/sales-import/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ csv: 'order_no,amount\nSO-PREVIEW-ROLLBACK,100' })
      .expect(500);

    const count = database.prepare('SELECT COUNT(*) AS count FROM sales_import_batches').get() as { count: number };
    expect(count.count).toBe(0);

    app.locals.stagingDatabase.close();
  });
});
