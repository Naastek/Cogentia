import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
function jsonRecord(value: unknown) {
    return (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>;
}
async function monthCloseSnapshot(db: StagingDatabase) {
    const row = await db.database.prepare("SELECT data_json FROM month_close_snapshots WHERE id = 'MC-SNAPSHOT-L'").get() as { data_json: unknown };
    return jsonRecord(row.data_json);
}
describe('locked-month sales refund adjustments', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    afterEach(async () => {
        await Promise.all(apps.splice(0).map(async (app) => app.locals.stagingDatabase?.close()));
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true });
    });
    async function setup() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-refund-adjustment-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled: true });
        apps.push(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        await seedDefaultTestUsers(db);
        await db.database.prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
      VALUES ('SHOP-L', '线上', '天猫', '锁账测试店', '启用', '{}')`).run();
        await db.database.prepare(`INSERT INTO staged_sales_orders
      (id, platform, shop_id, order_no, normalized_order_no, version_no, status, data_json, created_at, updated_at)
      VALUES ('ORDER-L', '天猫', 'SHOP-L', 'LOCKED-ORDER', 'locked-order', 1, 'posted', ?, '2026-06-10', '2026-06-10')`)
            .run(JSON.stringify({ id: 'ORDER-L', platform: '天猫', shopId: 'SHOP-L', orderNo: 'LOCKED-ORDER', status: 'posted', settlementMonth: '2026-06' }));
        await db.database.prepare(`INSERT INTO posted_sales_lines
      (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json)
      VALUES ('LINE-L', 'ORDER-L', 'SU-L', '2026-06', 1, 'active', ?)`)
            .run(JSON.stringify({ id: 'LINE-L', stagedOrderId: 'ORDER-L', salesUnitId: 'SU-L', sourceSkuCode: 'SKU-L', quantity: 2, sourceAmountCents: 10000, settlementMonth: '2026-06', status: 'active' }));
        const snapshot = JSON.stringify({ settlementMonth: '2026-06', grossSalesCents: 10000, marker: 'immutable' });
        await db.database.prepare(`INSERT INTO month_close_snapshots
      (id, settlement_month, locked, snapshot_type, data_json, created_at)
      VALUES ('MC-SNAPSHOT-L', '2026-06', 1, 'month_close', ?, '2026-07-01')`).run(snapshot);
        return { app, db, snapshot };
    }
    async function login(app: Awaited<ReturnType<typeof createApp>>, account: string, password: string) {
        const response = await request(app).post('/api/auth/login').send({ loginAccount: account, password }).expect(200);
        return response.body.data.token as string;
    }
    async function activate(app: Awaited<ReturnType<typeof createApp>>, account: string, nextPassword: string) {
        const initial = await login(app, account, 'Demo123!');
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initial}`)
            .send({ currentPassword: 'Demo123!', newPassword: nextPassword }).expect(200);
        return await login(app, account, nextPassword);
    }
    async function createPendingRefund(app: Awaited<ReturnType<typeof createApp>>, token: string) {
        const created = await request(app).post('/api/sales-refund-records').set('Authorization', `Bearer ${token}`).send({
            postedOrderId: 'ORDER-L', refundType: 'return_refund', handler: '销售助理', notes: '锁账月售后',
            lines: [{ postedSalesLineId: 'LINE-L', refundAmountCents: 3000, returnQuantity: 1 }]
        }).expect(200);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/submit`)
            .set('Authorization', `Bearer ${token}`).send({}).expect(200);
        return created.body.data.id as string;
    }
    async function grantAssistantApproval(db: StagingDatabase) {
        const row = await db.database.prepare("SELECT permissions_json, data_json FROM roles WHERE id = 'sales_assistant'").get() as {
            permissions_json: string;
            data_json: string;
        };
        const permissions = Array.from(new Set([...(JSON.parse(row.permissions_json) as string[]), 'salesRefund.approve']));
        const role = jsonRecord(row.data_json);
        role.permissions = permissions;
        await db.database.prepare("UPDATE roles SET permissions_json = ?, data_json = ? WHERE id = 'sales_assistant'")
            .run(JSON.stringify(permissions), JSON.stringify(role));
    }
    async function seedLegacyAdjustment(db: StagingDatabase, refundId: string) {
        const id = `SRA-HISTORY-${refundId}`;
        const adjustment = { id, refundRecordId: refundId, settlementMonth: '2026-06', status: 'pending_adjustment',
            totalRefundAmountCents: 3000, totalReturnQuantity: 1,
            effects: [{ postedSalesLineId: 'LINE-L', salesUnitId: 'SU-L', settlementMonth: '2026-06', refundAmountCents: 3000, returnQuantity: 1 }],
            requestedAt: '2026-07-01', requestedBy: '历史操作员', requestedById: 'U-SA-01' };
        await db.query(`INSERT INTO sales_refund_adjustments (id,refund_record_id,settlement_month,status,data_json)
            VALUES ($1,$2,'2026-06','pending_adjustment',$3)`, [id, refundId, JSON.stringify(adjustment)]);
        return id;
    }
    it('confirms refunds in historical locked months without creating adjustments or changing snapshots', async () => {
        const { app, db, snapshot } = await setup();
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        const confirmed = await request(app).post(`/api/sales-refund-records/${refundId}/confirm`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        expect(confirmed.body.data).toMatchObject({ id: refundId, status: 'confirmed', effectSettlementMonths: ['2026-06'] });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_refund_adjustments').get()).toEqual({ count: 0 });
        const summary = await request(app).get('/api/sales-dashboard-v2/summary').set('Authorization', `Bearer ${assistant}`).expect(200);
        expect(summary.body.data).toMatchObject({ grossSalesCents: 10000, confirmedRefundCents: 3000, returnedQuantity: 1, netSalesCents: 7000, netQuantity: 1 });
        expect(await monthCloseSnapshot(db)).toEqual(jsonRecord(snapshot));
    });
    it('preserves historical adjustment reads, masking and approval authorization', async () => {
        const { app, db, snapshot } = await setup();
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        const id = await seedLegacyAdjustment(db, refundId);
        const detail = await request(app).get('/api/refund-workbench/orders/ORDER-L').set('Authorization', `Bearer ${assistant}`).expect(200);
        expect(detail.body.data.refundRecords[0].adjustments[0]).toMatchObject({ id, totalRefundAmountCents: 3000, totalReturnQuantity: 1 });
        await request(app).post(`/api/sales-refund-adjustments/${id}/approve`).set('Authorization', `Bearer ${assistant}`).send({confirm:true,reason:'无审批权限'}).expect(403);
        await db.database.prepare("UPDATE roles SET permissions_json = ?, data_json = ? WHERE id = 'supervisor'")
            .run(JSON.stringify(['salesData.view']), JSON.stringify({ id: 'supervisor', label: '主管', permissions: ['salesData.view'] }));
        const reader = await activate(app, 'liangpan', 'Supervisor123!');
        const masked = await request(app).get('/api/refund-workbench/orders/ORDER-L').set('Authorization', `Bearer ${reader}`).expect(200);
        expect(masked.body.data.refundRecords[0].adjustments[0]).toMatchObject({ totalReturnQuantity: 1, amountMasked: true });
        expect(JSON.stringify(masked.body.data.refundRecords[0].adjustments[0])).not.toContain('refundAmountCents');
        expect(await monthCloseSnapshot(db)).toEqual(jsonRecord(snapshot));
    });
    it('reverses a refund directly and idempotently while retaining historical snapshots', async () => {
        const { app, db, snapshot } = await setup();
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        for (let i=0;i<2;i++) {
            const reversed = await request(app).post(`/api/sales-refund-records/${refundId}/reverse`).set('Authorization', `Bearer ${assistant}`).send({confirm:true,reason:'更正错误登记'}).expect(200);
            expect(reversed.body.data.status).toBe('reversed');
        }
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_refund_adjustments').get()).toEqual({ count: 0 });
        const summary = await request(app).get('/api/sales-dashboard-v2/summary').set('Authorization', `Bearer ${assistant}`).expect(200);
        expect(summary.body.data).toMatchObject({confirmedRefundCents:0,returnedQuantity:0,netSalesCents:10000,netQuantity:2});
        expect(await monthCloseSnapshot(db)).toEqual(jsonRecord(snapshot));
    });
    it('corrects a refund directly and creates exactly one linked draft in a historical month', async () => {
        const { app, db, snapshot } = await setup();
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        const body={confirm:true,reason:'金额登记错误',correction:{postedOrderId:'ORDER-L',refundType:'refund_only',handler:'销售助理',notes:'更正',lines:[{postedSalesLineId:'LINE-L',refundAmountCents:2000,returnQuantity:0}]}};
        const corrected=await request(app).post(`/api/sales-refund-records/${refundId}/correct`).set('Authorization', `Bearer ${assistant}`).send(body).expect(200);
        expect(corrected.body.data).toMatchObject({original:{id:refundId,status:'reversed'},correction:{status:'draft'}});
        const replay=await request(app).post(`/api/sales-refund-records/${refundId}/correct`).set('Authorization', `Bearer ${assistant}`).send(body).expect(200);
        expect(replay.body.data.correction.id).toBe(corrected.body.data.correction.id);
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_records WHERE data_json ->> 'correctedFromRefundRecordId' = ?").get(refundId)).toEqual({count:1});
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_refund_adjustments').get()).toEqual({count:0});
        expect(await monthCloseSnapshot(db)).toEqual(jsonRecord(snapshot));
    });
    it('appends inverse versions for already approved legacy adjustments without creating new approvals', async () => {
        const { app, db }=await setup();
        await grantAssistantApproval(db);
        const assistant=await activate(app,'wangjiaojiao','Assistant123!');
        const refundId=await createPendingRefund(app,assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization',`Bearer ${assistant}`).send({confirm:true}).expect(200);
        const id=await seedLegacyAdjustment(db,refundId);
        await request(app).post(`/api/sales-refund-adjustments/${id}/approve`).set('Authorization',`Bearer ${assistant}`).send({confirm:true,reason:'历史调整核对'}).expect(200);
        await request(app).post(`/api/sales-refund-records/${refundId}/reverse`).set('Authorization',`Bearer ${assistant}`).send({confirm:true,reason:'冲销历史调整'}).expect(200);
        const versions=await db.database.prepare('SELECT version_no,data_json FROM sales_adjustment_versions WHERE adjustment_id=? ORDER BY version_no').all<{version_no:number;data_json:unknown}>(id);
        expect(versions.map(row=>row.version_no)).toEqual([1,2]);
        expect(jsonRecord(versions[1]!.data_json)).toMatchObject({kind:'refund_reversal',totalRefundAmountCents:-3000,totalReturnQuantity:-1});
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_refund_adjustments').get()).toEqual({count:1});
    });
    it('lets the same sales-assistant approve once, rejects arbitrary effects, and appends a successor version', async () => {
        const { app, db, snapshot } = await setup();
        await grantAssistantApproval(db);
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        await seedLegacyAdjustment(db, refundId);
        const adjustment = await db.database.prepare('SELECT id FROM sales_refund_adjustments WHERE refund_record_id = ?').get(refundId) as {
            id: string;
        };
        const pendingSummary = await request(app).get('/api/sales-dashboard-v2/summary').set('Authorization', `Bearer ${assistant}`).expect(200);
        expect(pendingSummary.body.data).toMatchObject({ grossSalesCents: 10000, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 10000, netQuantity: 2 });
        const injected = await request(app).post(`/api/sales-refund-adjustments/${adjustment.id}/approve`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '资料核对完成', refundAmountCents: 1, settlementMonth: '2099-12' }).expect(422);
        expect(injected.body.error.code).toBe('SALES_REFUND_ADJUSTMENT_PAYLOAD_INVALID');
        const approved = await request(app).post(`/api/sales-refund-adjustments/${adjustment.id}/approve`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '资料核对完成' }).expect(200);
        expect(approved.body.data).toMatchObject({ id: adjustment.id, status: 'approved', settlementMonth: '2026-06', versionNo: 1, approvedBy: '王娇娇' });
        const replay = await request(app).post(`/api/sales-refund-adjustments/${adjustment.id}/approve`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '资料核对完成' }).expect(200);
        expect(replay.body.data.versionNo).toBe(1);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_adjustment_versions WHERE adjustment_id = ?').get(adjustment.id)).toEqual({ count: 1 });
        expect(await monthCloseSnapshot(db)).toEqual(jsonRecord(snapshot));
        expect(JSON.stringify(await db.database.prepare('SELECT data_json FROM audit_logs ORDER BY created_at').all())).not.toContain('3000');
    });
});
