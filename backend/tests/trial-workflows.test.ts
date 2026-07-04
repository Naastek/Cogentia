import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('sales import, month close, and commission trial workflows', () => {
  const envRestores: Array<() => void> = [];

  afterEach(() => {
    for (const restore of envRestores.splice(0)) {
      restore();
    }
  });

  function enableFutureWritesForTest() {
    const previous = process.env.ENABLE_FUTURE_WRITE_APIS;
    process.env.ENABLE_FUTURE_WRITE_APIS = 'true';
    envRestores.push(() => {
      if (previous === undefined) {
        delete process.env.ENABLE_FUTURE_WRITE_APIS;
      } else {
        process.env.ENABLE_FUTURE_WRITE_APIS = previous;
      }
    });
  }

  function appForTest() {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-trial-')), 'staging.sqlite');
    const app = createApp({ dbPath });
    seedDefaultTestUsers(app.locals.stagingDatabase);
    return app;
  }

  async function adminToken(app: ReturnType<typeof createApp>) {
    return (
      await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)
    ).body.data.token as string;
  }

  it('previews and posts sales import, locks month, and snapshots commission trial', async () => {
    enableFutureWritesForTest();
    const app = appForTest();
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

  it('rejects invalid numeric values in trial workflow writes', async () => {
    enableFutureWritesForTest();
    const app = appForTest();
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

    app.locals.stagingDatabase.close();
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
    enableFutureWritesForTest();
    const app = appForTest();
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
    enableFutureWritesForTest();
    const app = appForTest();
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
    enableFutureWritesForTest();
    const app = appForTest();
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

    await request(app)
      .post('/api/commission/snapshot')
      .set('Authorization', `Bearer ${token}`)
      .send({ settlementMonth: '2026-06', previewId: 'CPV-ROLLBACK' })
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
      WHEN NEW.action = '预览销售导入'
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
