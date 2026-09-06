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
    it('confirms a locked refund into an immutable derived pending adjustment without changing locked facts', async () => {
        const { app, db, snapshot } = await setup();
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        const lineBefore = await db.database.prepare("SELECT version_no, status, data_json FROM posted_sales_lines WHERE id = 'LINE-L'").get();
        const confirmed = await request(app).post(`/api/sales-refund-records/${refundId}/confirm`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        expect(confirmed.body.data).toMatchObject({ id: refundId, status: 'confirmed', effectSettlementMonths: ['2026-06'] });
        expect(await db.database.prepare("SELECT version_no, status, data_json FROM posted_sales_lines WHERE id = 'LINE-L'").get()).toEqual(lineBefore);
        expect(await monthCloseSnapshot(db)).toEqual(jsonRecord(snapshot));
        const adjustment = await db.database.prepare("SELECT id, settlement_month, status, data_json FROM sales_refund_adjustments WHERE refund_record_id = ?").get(refundId) as Record<string, string>;
        expect(adjustment).toMatchObject({ settlement_month: '2026-06', status: 'pending_adjustment' });
        expect(jsonRecord(adjustment.data_json)).toMatchObject({
            refundRecordId: refundId, settlementMonth: '2026-06', status: 'pending_adjustment', totalRefundAmountCents: 3000,
            totalReturnQuantity: 1, effects: [{ postedSalesLineId: 'LINE-L', refundAmountCents: 3000, returnQuantity: 1 }]
        });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_adjustment_versions').get()).toEqual({ count: 0 });
        const detail = await request(app).get('/api/refund-workbench/orders/ORDER-L').set('Authorization', `Bearer ${assistant}`).expect(200);
        expect(detail.body.data.refundRecords[0].adjustments[0]).toMatchObject({
            id: adjustment.id, totalRefundAmountCents: 3000, totalReturnQuantity: 1,
            effects: [{ postedSalesLineId: 'LINE-L', settlementMonth: '2026-06', refundAmountCents: 3000, returnQuantity: 1 }]
        });
        await db.database.prepare("UPDATE roles SET permissions_json = ?, data_json = ? WHERE id = 'supervisor'")
            .run(JSON.stringify(['salesData.view']), JSON.stringify({ id: 'supervisor', label: '主管', permissions: ['salesData.view'] }));
        const reader = await activate(app, 'liangpan', 'Supervisor123!');
        const masked = await request(app).get('/api/refund-workbench/orders/ORDER-L').set('Authorization', `Bearer ${reader}`).expect(200);
        const maskedAdjustment = masked.body.data.refundRecords[0].adjustments[0];
        expect(maskedAdjustment).toMatchObject({ totalReturnQuantity: 1, amountMasked: true, effects: [{ postedSalesLineId: 'LINE-L', returnQuantity: 1, amountMasked: true }] });
        expect(JSON.stringify(maskedAdjustment)).not.toContain('refundAmountCents');
    });
    it('lets the same sales-assistant approve once, rejects arbitrary effects, and appends a successor version', async () => {
        const { app, db, snapshot } = await setup();
        await grantAssistantApproval(db);
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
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
    it('requires the approval permission and reverses through an append-only inverse version', async () => {
        const { app, db } = await setup();
        await db.database.prepare("UPDATE roles SET permissions_json = ?, data_json = ? WHERE id = 'supervisor'")
            .run(JSON.stringify(['salesData.view', 'salesRefund.manage']), JSON.stringify({ id: 'supervisor', label: '主管', permissions: ['salesData.view', 'salesRefund.manage'] }));
        await grantAssistantApproval(db);
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const supervisor = await activate(app, 'liangpan', 'Supervisor123!');
        const refundId = await createPendingRefund(app, assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        const adjustment = await db.database.prepare('SELECT id FROM sales_refund_adjustments WHERE refund_record_id = ?').get(refundId) as {
            id: string;
        };
        await request(app).post(`/api/sales-refund-adjustments/${adjustment.id}/approve`)
            .set('Authorization', `Bearer ${supervisor}`).send({ confirm: true, reason: '越权' }).expect(403);
        await request(app).post(`/api/sales-refund-adjustments/${adjustment.id}/approve`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '同岗审核' }).expect(200);
        const approvedSummary = await request(app).get('/api/sales-dashboard-v2/summary').set('Authorization', `Bearer ${assistant}`).expect(200);
        expect(approvedSummary.body.data).toMatchObject({ grossSalesCents: 10000, confirmedRefundCents: 3000, returnedQuantity: 1, netSalesCents: 7000, netQuantity: 1 });
        const reversed = await request(app).post(`/api/sales-refund-records/${refundId}/reverse`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '原退款登记错误' }).expect(200);
        expect(reversed.body.data).toMatchObject({ id: refundId, status: 'confirmed' });
        const reversal = await db.database.prepare("SELECT id FROM sales_refund_adjustments WHERE refund_record_id = ? AND data_json ->> 'action' = 'reverse'").get(refundId) as {
            id: string;
        };
        await request(app).post(`/api/sales-refund-adjustments/${reversal.id}/approve`).set('Authorization', `Bearer ${assistant}`)
            .send({ confirm: true, reason: '批准冲销' }).expect(200);
        const versions = await db.database.prepare('SELECT version_no, data_json FROM sales_adjustment_versions WHERE adjustment_id = ? ORDER BY version_no').all(reversal.id) as Array<{
            version_no: number;
            data_json: string;
        }>;
        expect(versions.map((row) => row.version_no)).toEqual([1]);
        expect(jsonRecord(versions[0]!.data_json)).toMatchObject({ kind: 'refund_reversal', totalRefundAmountCents: -3000, totalReturnQuantity: -1 });
        const reversedSummary = await request(app).get('/api/sales-dashboard-v2/summary').set('Authorization', `Bearer ${assistant}`).expect(200);
        expect(reversedSummary.body.data).toMatchObject({ grossSalesCents: 10000, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 10000, netQuantity: 2 });
        await request(app).post(`/api/sales-refund-records/${refundId}/reverse`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '原退款登记错误' }).expect(200);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_adjustment_versions WHERE adjustment_id = ?').get(reversal.id)).toEqual({ count: 1 });
    });
    it('atomically corrects an approved locked refund by reversing it and creating a linked draft exactly once', async () => {
        const { app, db } = await setup();
        await grantAssistantApproval(db);
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        const adjustment = await db.database.prepare('SELECT id FROM sales_refund_adjustments WHERE refund_record_id = ?').get(refundId) as {
            id: string;
        };
        await request(app).post(`/api/sales-refund-adjustments/${adjustment.id}/approve`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '原退款已核对' }).expect(200);
        const body = {
            confirm: true,
            reason: '原退款金额登记错误',
            correction: {
                postedOrderId: 'ORDER-L', refundType: 'refund_only', handler: '销售助理', notes: '更正为仅退款 20 元',
                lines: [{ postedSalesLineId: 'LINE-L', refundAmountCents: 2000, returnQuantity: 0 }]
            }
        };
        const corrected = await request(app).post(`/api/sales-refund-records/${refundId}/correct`)
            .set('Authorization', `Bearer ${assistant}`).send(body).expect(200);
        expect(corrected.body.data).toMatchObject({ original: { id: refundId, status: 'confirmed' }, correction: null, pendingAdjustment: true });
        const replay = await request(app).post(`/api/sales-refund-records/${refundId}/correct`)
            .set('Authorization', `Bearer ${assistant}`).send(body).expect(200);
        expect(replay.body.data).toMatchObject({ correction: null, pendingAdjustment: true });
        const correctionAdjustment = await db.database.prepare("SELECT id FROM sales_refund_adjustments WHERE refund_record_id = ? AND data_json ->> 'action' = 'correct'").get(refundId) as {
            id: string;
        };
        await request(app).post(`/api/sales-refund-adjustments/${correctionAdjustment.id}/approve`).set('Authorization', `Bearer ${assistant}`)
            .send({ confirm: true, reason: '批准更正' }).expect(200);
        const correctedOriginal = await db.database.prepare('SELECT data_json FROM sales_refund_records WHERE id = ?').get(refundId) as {
            data_json: string;
        };
        const correctionId = jsonRecord(correctedOriginal.data_json).correctionRecordId as string;
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_records WHERE data_json ->> 'correctedFromRefundRecordId' = ?").get(refundId)).toEqual({ count: 1 });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_adjustment_versions WHERE adjustment_id = ?').get(correctionAdjustment.id)).toEqual({ count: 1 });
        await request(app).post(`/api/sales-refund-records/${correctionId}/submit`).set('Authorization', `Bearer ${assistant}`).send({}).expect(200);
        await request(app).post(`/api/sales-refund-records/${correctionId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        expect(await db.database.prepare("SELECT status FROM sales_refund_adjustments WHERE refund_record_id = ?").get(correctionId)).toEqual({ status: 'pending_adjustment' });
    });
    it('routes a reversal through pending approval when the month is locked after open-month confirmation', async () => {
        const { app, db, snapshot } = await setup();
        await grantAssistantApproval(db);
        await db.database.prepare("DELETE FROM month_close_snapshots WHERE id = 'MC-SNAPSHOT-L'").run();
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_refund_adjustments WHERE refund_record_id = ?').get(refundId)).toEqual({ count: 0 });
        await db.database.prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json, created_at)
      VALUES ('MC-SNAPSHOT-L', '2026-06', 1, 'month_close', ?, '2026-07-01')`).run(snapshot);
        const requested = await request(app).post(`/api/sales-refund-records/${refundId}/reverse`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '锁账后冲销' }).expect(200);
        expect(requested.body.data).toMatchObject({ id: refundId, status: 'confirmed' });
        const adjustment = await db.database.prepare('SELECT id, status, data_json FROM sales_refund_adjustments WHERE refund_record_id = ?').get(refundId) as {
            id: string;
            status: string;
            data_json: string;
        };
        expect(adjustment.status).toBe('pending_adjustment');
        expect(jsonRecord(adjustment.data_json)).toMatchObject({ action: 'reverse', totalRefundAmountCents: -3000, totalReturnQuantity: -1 });
        expect(await monthCloseSnapshot(db)).toEqual(jsonRecord(snapshot));
        await request(app).post(`/api/sales-refund-adjustments/${adjustment.id}/approve`)
            .set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '批准锁账冲销' }).expect(200);
        expect(await db.database.prepare('SELECT status FROM sales_refund_records WHERE id = ?').get(refundId)).toEqual({ status: 'reversed' });
        expect(await monthCloseSnapshot(db)).toEqual(jsonRecord(snapshot));
    });
    it('routes a correction through approval when the month locks after confirmation', async () => {
        const { app, db, snapshot } = await setup();
        await grantAssistantApproval(db);
        await db.database.prepare("DELETE FROM month_close_snapshots WHERE id = 'MC-SNAPSHOT-L'").run();
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const refundId = await createPendingRefund(app, assistant);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        await db.database.prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json, created_at)
      VALUES ('MC-SNAPSHOT-L', '2026-06', 1, 'month_close', ?, '2026-07-01')`).run(snapshot);
        const requested = await request(app).post(`/api/sales-refund-records/${refundId}/correct`).set('Authorization', `Bearer ${assistant}`).send({
            confirm: true, reason: '锁账后更正', correction: { postedOrderId: 'ORDER-L', refundType: 'refund_only', handler: '销售助理', notes: '更正', lines: [{ postedSalesLineId: 'LINE-L', refundAmountCents: 2000, returnQuantity: 0 }] }
        }).expect(200);
        expect(requested.body.data).toMatchObject({ original: { status: 'confirmed' }, correction: null, pendingAdjustment: true });
        const adjustment = await db.database.prepare('SELECT id, data_json FROM sales_refund_adjustments WHERE refund_record_id = ?').get(refundId) as {
            id: string;
            data_json: string;
        };
        expect(jsonRecord(adjustment.data_json)).toMatchObject({ action: 'correct', totalRefundAmountCents: -3000 });
        await request(app).post(`/api/sales-refund-adjustments/${adjustment.id}/approve`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '批准更正' }).expect(200);
        const original = await db.database.prepare('SELECT status, data_json FROM sales_refund_records WHERE id = ?').get(refundId) as {
            status: string;
            data_json: string;
        };
        expect(original.status).toBe('reversed');
        const correctionId = jsonRecord(original.data_json).correctionRecordId as string;
        expect(await db.database.prepare('SELECT status FROM sales_refund_records WHERE id = ?').get(correctionId)).toEqual({ status: 'draft' });
        expect(await monthCloseSnapshot(db)).toEqual(jsonRecord(snapshot));
    });
    it('waits for complete inverse successor chains across initially and subsequently locked months', async () => {
        const { app, db } = await setup();
        await grantAssistantApproval(db);
        await db.database.prepare(`INSERT INTO posted_sales_lines (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json)
      VALUES ('LINE-M', 'ORDER-L', 'SU-M', '2026-05', 1, 'active', ?)`)
            .run(JSON.stringify({ id: 'LINE-M', stagedOrderId: 'ORDER-L', salesUnitId: 'SU-M', sourceSkuCode: 'SKU-M', quantity: 1, sourceAmountCents: 5000, settlementMonth: '2026-05', status: 'active' }));
        const assistant = await activate(app, 'wangjiaojiao', 'Assistant123!');
        const created = await request(app).post('/api/sales-refund-records').set('Authorization', `Bearer ${assistant}`).send({
            postedOrderId: 'ORDER-L', refundType: 'return_refund', handler: '销售助理', notes: '跨月退款', lines: [
                { postedSalesLineId: 'LINE-L', refundAmountCents: 3000, returnQuantity: 1 },
                { postedSalesLineId: 'LINE-M', refundAmountCents: 2000, returnQuantity: 1 }
            ]
        }).expect(200);
        const refundId = created.body.data.id as string;
        await request(app).post(`/api/sales-refund-records/${refundId}/submit`).set('Authorization', `Bearer ${assistant}`).send({}).expect(200);
        await request(app).post(`/api/sales-refund-records/${refundId}/confirm`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true }).expect(200);
        const initial = await db.database.prepare("SELECT id FROM sales_refund_adjustments WHERE refund_record_id = ? AND settlement_month = '2026-06'").get(refundId) as {
            id: string;
        };
        await request(app).post(`/api/sales-refund-adjustments/${initial.id}/approve`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '批准初始锁月退款' }).expect(200);
        await db.database.prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
      VALUES ('MC-2026-05', '2026-05', 1, 'month_close', '{}')`).run();
        await request(app).post(`/api/sales-refund-records/${refundId}/reverse`).set('Authorization', `Bearer ${assistant}`)
            .send({ confirm: true, reason: '跨月冲销' }).expect(200);
        const reversals = await db.database.prepare("SELECT id, settlement_month FROM sales_refund_adjustments WHERE refund_record_id = ? AND data_json ->> 'action' = 'reverse' ORDER BY settlement_month")
            .all(refundId) as Array<{
            id: string;
            settlement_month: string;
        }>;
        expect(reversals.map((row) => row.settlement_month)).toEqual(['2026-05', '2026-06']);
        await request(app).post(`/api/sales-refund-adjustments/${reversals[0]!.id}/approve`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '批准五月冲销' }).expect(200);
        expect(await db.database.prepare('SELECT status FROM sales_refund_records WHERE id = ?').get(refundId)).toEqual({ status: 'confirmed' });
        await request(app).post(`/api/sales-refund-adjustments/${reversals[1]!.id}/approve`).set('Authorization', `Bearer ${assistant}`).send({ confirm: true, reason: '批准六月冲销' }).expect(200);
        expect(await db.database.prepare('SELECT status FROM sales_refund_records WHERE id = ?').get(refundId)).toEqual({ status: 'reversed' });
        for (const reversal of reversals) {
            expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_adjustment_versions WHERE adjustment_id = ?').get(reversal.id)).toEqual({ count: 1 });
        }
    });
});
