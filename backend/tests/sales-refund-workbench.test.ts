import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openStagingDatabase } from '../src/db/connection.js';
import { resolveAuditActionPage } from '../src/auth/pagePermissionMap.js';
import { updateRefundDraft } from '../src/workflows/salesData/refunds.js';
import { getRefundWorkbenchSummary } from '../src/workflows/salesData/refundSummary.js';
import type { StagingDatabase } from '../src/db/connection.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

function expectSafeDraftAuditMetadata(data: unknown, recordIds: string[]) {
    // Match the complete metadata contract. Do not search serialized IDs for amount digits.
    expect(data).toEqual({
        refundRecordId: expect.any(String), postedOrderId: 'ORDER-POSTED-1',
        status: expect.stringMatching(/^(draft|pending)$/),
        refundType: expect.stringMatching(/^(return_refund|refund_only)$/),
        handler: '王娇娇', lineCount: expect.any(Number), actorId: 'U-SA-01'
    });
    const metadata = data as { refundRecordId: string; lineCount: number };
    expect(recordIds).toContain(metadata.refundRecordId);
    expect([1, 2]).toContain(metadata.lineCount);
}

describe('refund audit metadata assertion', () => {
    const recordId = 'SRR-56d97e66-5000-4249-be3a-ee130dad1da2';
    const safe = { refundRecordId: recordId, postedOrderId: 'ORDER-POSTED-1', status: 'draft',
        refundType: 'return_refund', handler: '王娇娇', lineCount: 1, actorId: 'U-SA-01' };
    it('accepts an issued opaque ID containing the amount digits', () => {
        expect(() => expectSafeDraftAuditMetadata(safe, [recordId])).not.toThrow();
    });
    it.each([
        { refundAmountCents: 5000 },
        { totalRefundAmountCents: '5000' },
        { details: { refundAmountCents: 5000 } },
        { notes: '退款金额 5000' },
        { handler: '退款金额 5000' },
        { lineCount: 5000 },
        { refundRecordId: '5000' }
    ])('rejects leaked amount data or overwritten metadata: %j', leaked => {
        expect(() => expectSafeDraftAuditMetadata({ ...safe, ...leaked }, [recordId])).toThrow();
    });
});

describe('sales refund workbench', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    afterEach(async () => {
        await Promise.all(apps.splice(0).map(async (app) => app.locals.stagingDatabase?.close()));
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true });
    });
    async function setup(futureWriteApisEnabled = true) {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-refund-workbench-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled });
        apps.push(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        await seedDefaultTestUsers(db);
        await insertFixtures(db);
        return { app, db };
    }
    async function insertFixtures(db: StagingDatabase) {
        await db.database.prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
      VALUES ('SHOP-1', '线上', '天猫', '凝识旗舰店', '启用', '{}')`).run();
        const insertOrder = db.database.prepare(`INSERT INTO staged_sales_orders
      (id, platform, shop_id, order_no, normalized_order_no, version_no, status, data_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`);
        await insertOrder.run('ORDER-POSTED-1', '天猫', 'SHOP-1', 'TM-202607-001', 'tm-202607-001', 'posted', JSON.stringify({
            id: 'ORDER-POSTED-1', platform: '天猫', shopId: 'SHOP-1', shopName: '凝识旗舰店', orderNo: 'TM-202607-001',
            status: 'posted', settlementMonth: '2026-07', paidDate: '2026-07-02', postedAt: '2026-07-03T08:00:00.000Z'
        }), '2026-07-03T08:00:00.000Z', '2026-07-03T08:00:00.000Z');
        await insertOrder.run('ORDER-POSTED-2', '抖音', 'SHOP-1', 'DY-202606-002', 'dy-202606-002', 'posted', JSON.stringify({
            id: 'ORDER-POSTED-2', platform: '抖音', shopId: 'SHOP-1', shopName: '凝识旗舰店', orderNo: 'DY-202606-002',
            status: 'posted', settlementMonth: '2026-06', paidDate: '2026-06-10', postedAt: '2026-06-11T08:00:00.000Z'
        }), '2026-06-11T08:00:00.000Z', '2026-06-11T08:00:00.000Z');
        await insertOrder.run('ORDER-BLOCKED', '京东', 'SHOP-1', 'JD-BLOCKED', 'jd-blocked', 'price_missing', JSON.stringify({
            id: 'ORDER-BLOCKED', platform: '京东', shopId: 'SHOP-1', orderNo: 'JD-BLOCKED', status: 'price_missing'
        }), '2026-07-01', '2026-07-01');
        const insertLine = db.database.prepare(`INSERT INTO posted_sales_lines
      (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json)
      VALUES (?, ?, ?, ?, 1, ?, ?)`);
        await insertLine.run('LINE-A', 'ORDER-POSTED-1', 'SU-A', '2026-07', 'active', JSON.stringify({
            id: 'LINE-A', stagedOrderId: 'ORDER-POSTED-1', salesUnitId: 'SU-A', sourceSkuCode: 'SKU-A', quantity: 2,
            sourceAmountCents: 11880, expressNo: 'EXP-001', warehouseId: 'WH-1', settlementMonth: '2026-07', status: 'active'
        }));
        await insertLine.run('LINE-B', 'ORDER-POSTED-1', 'SU-B', '2026-07', 'active', JSON.stringify({
            id: 'LINE-B', stagedOrderId: 'ORDER-POSTED-1', salesUnitId: 'SU-B', sourceSkuCode: 'SKU-B', quantity: 1,
            revenueCents: 3990, expressNo: 'EXP-001', warehouseId: 'WH-1', settlementMonth: '2026-07', status: 'active'
        }));
        await insertLine.run('LINE-C', 'ORDER-POSTED-2', 'SU-C', '2026-06', 'active', JSON.stringify({
            id: 'LINE-C', stagedOrderId: 'ORDER-POSTED-2', salesUnitId: 'SU-C', sourceSkuCode: 'SKU-C', quantity: 3,
            sourceAmountCents: 9000, expressNo: 'EXP-002', warehouseId: 'WH-2', settlementMonth: '2026-06', status: 'active'
        }));
        await insertLine.run('LINE-OLD', 'ORDER-POSTED-2', 'SU-OLD', '2026-06', 'superseded', JSON.stringify({
            id: 'LINE-OLD', stagedOrderId: 'ORDER-POSTED-2', salesUnitId: 'SU-OLD', sourceSkuCode: 'SKU-OLD', quantity: 1,
            sourceAmountCents: 5000, settlementMonth: '2026-06', status: 'superseded'
        }));
    }
    async function token(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, password: string) {
        const response = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
        return response.body.data.token as string;
    }
    async function activatedToken(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, nextPassword: string) {
        const initial = await token(app, loginAccount, 'Demo123!');
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initial}`)
            .send({ currentPassword: 'Demo123!', newPassword: nextPassword }).expect(200);
        return await token(app, loginAccount, nextPassword);
    }
    const draft = {
        postedOrderId: 'ORDER-POSTED-1', refundType: 'return_refund', handler: '王娇娇', notes: '平台售后单已核对',
        lines: [
            { postedSalesLineId: 'LINE-A', refundAmountCents: 5940, returnQuantity: 1 },
            { postedSalesLineId: 'LINE-B', refundAmountCents: 3990, returnQuantity: 1 }
        ]
    };
    it('lists only posted orders with server pagination and searchable structured filters', async () => {
        const { app } = await setup();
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
        const { app, db } = await setup();
        await db.database.prepare("UPDATE roles SET permissions_json = ?, data_json = ? WHERE id = 'supervisor'")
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
    it('summarizes the complete filtered set regardless of table paging and omits amounts without the field permission', async () => {
        const { app, db } = await setup();
        const assistant = await activatedToken(app, 'wangjiaojiao', 'SummaryAssistant123!');
        const headers = { Authorization: `Bearer ${assistant}` };
        const confirmed = await request(app).post('/api/sales-refund-records').set(headers).send(draft).expect(200);
        await request(app).post(`/api/sales-refund-records/${confirmed.body.data.id}/submit`).set(headers).send({}).expect(200);
        await request(app).post(`/api/sales-refund-records/${confirmed.body.data.id}/confirm`).set(headers).send({ confirm: true }).expect(200);
        const pending = await request(app).post('/api/sales-refund-records').set(headers).send({
            postedOrderId: 'ORDER-POSTED-2', refundType: 'refund_only', handler: '王娇娇', notes: '待复核',
            lines: [{ postedSalesLineId: 'LINE-C', refundAmountCents: 1000, returnQuantity: 0 }]
        }).expect(200);
        await request(app).post(`/api/sales-refund-records/${pending.body.data.id}/submit`).set(headers).send({}).expect(200);

        const prepare = vi.spyOn(db.database, 'prepare');
        const summary = await getRefundWorkbenchSummary(db, { page: 1, pageSize: 1 }, true);
        expect(summary).toMatchObject({
            totalOrders: 2, pendingOrders: 1, confirmedOrders: 1, originalAmountCents: 24870,
            confirmedRefundAmountCents: 9930, remainingRefundAmountCents: 14940
        });
        expect(prepare.mock.calls.filter(([sql]) => typeof sql === 'string' && sql.includes('FROM sales_refund_lines AS refund_line'))).toHaveLength(1);
        const masked = await getRefundWorkbenchSummary(db, { page: 1, pageSize: 1 }, false);
        expect(masked).toMatchObject({ totalOrders: 2, pendingOrders: 1, confirmedOrders: 1, amountMasked: true });
        expect(masked).not.toHaveProperty('originalAmountCents');
        expect(masked).not.toHaveProperty('confirmedRefundAmountCents');
        expect(masked).not.toHaveProperty('remainingRefundAmountCents');
    });
    it('caps remaining refund amount per order before aggregating it', async () => {
        const { app, db } = await setup();
        const assistant = await activatedToken(app, 'wangjiaojiao', 'PerOrderCapAssistant123!');
        const headers = { Authorization: `Bearer ${assistant}` };
        const created = await request(app).post('/api/sales-refund-records').set(headers).send(draft).expect(200);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/submit`).set(headers).send({}).expect(200);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/confirm`).set(headers).send({ confirm: true }).expect(200);
        const refundLine = await db.database.prepare("SELECT id, data_json FROM sales_refund_lines WHERE refund_record_id = ? AND posted_sales_line_id = 'LINE-A'")
            .get<{ id: string; data_json: string }>(created.body.data.id);
        const data = JSON.parse(refundLine!.data_json) as Record<string, unknown>;
        data.refundAmountCents = 20_000;
        await db.database.prepare('UPDATE sales_refund_lines SET data_json = ? WHERE id = ?').run(JSON.stringify(data), refundLine!.id);

        expect(await getRefundWorkbenchSummary(db, {}, true)).toMatchObject({
            originalAmountCents: 24870, confirmedRefundAmountCents: 23990, remainingRefundAmountCents: 9000
        });
    });
    it('excludes reversed records from confirmed refund totals', async () => {
        const { app, db } = await setup();
        const assistant = await activatedToken(app, 'wangjiaojiao', 'ReversalAssistant123!');
        const headers = { Authorization: `Bearer ${assistant}` };
        const created = await request(app).post('/api/sales-refund-records').set(headers).send(draft).expect(200);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/submit`).set(headers).send({}).expect(200);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/confirm`).set(headers).send({ confirm: true }).expect(200);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/reverse`).set(headers).send({ confirm: true, reason: '退款撤销' }).expect(200);

        expect(await getRefundWorkbenchSummary(db, { month: '2026-07' }, true)).toMatchObject({
            totalOrders: 1, reversedOrders: 1, confirmedOrders: 0,
            originalAmountCents: 15870, confirmedRefundAmountCents: 0, remainingRefundAmountCents: 15870
        });
    });
    it('creates multiple drafts by posted line, updates a draft append-only, then submits it pending', async () => {
        const { app, db } = await setup();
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
        expect(await db.database.prepare('SELECT event_type FROM sales_refund_events WHERE refund_record_id = ? ORDER BY created_at, id').all(first.body.data.id))
            .toEqual(expect.arrayContaining([{ event_type: 'created' }, { event_type: 'updated' }, { event_type: 'submitted' }]));
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_lines WHERE refund_record_id = ? AND status = 'archived'").get(first.body.data.id)).toEqual({ count: 2 });
        const auditRows = await db.database.prepare("SELECT data_json FROM audit_logs WHERE action LIKE '%退款%' ORDER BY at")
            .all<{ data_json: string }>();
        expect(auditRows).toHaveLength(4);
        for (const row of auditRows) expectSafeDraftAuditMetadata(JSON.parse(row.data_json), [first.body.data.id, second.body.data.id]);
    });
    it('rejects unmatched, non-posted, foreign-line, invalid amount, and post-submit edits', async () => {
        const { app } = await setup();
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
        const enabled = await setup(true);
        // Refund reader fixture: the default supervisor has no sales-data workbench grant.
        await enabled.db.database.prepare(
            "UPDATE roles SET permissions_json = (permissions_json::jsonb || '[\"salesData.view\"]'::jsonb)::text WHERE id = 'supervisor'"
        ).run();
        const assistant = await activatedToken(enabled.app, 'wangjiaojiao', 'Assistant123!');
        const supervisor = await activatedToken(enabled.app, 'liangpan', 'Supervisor123!');
        const admin = await token(enabled.app, 'junyu', 'Admin123321');
        await request(enabled.app).get('/api/refund-workbench/orders').set('Authorization', `Bearer ${supervisor}`).expect(200);
        await request(enabled.app).post('/api/sales-refund-records').set('Authorization', `Bearer ${supervisor}`).send(draft).expect(403);
        const before = await enabled.db.database.prepare('SELECT COUNT(*) AS count FROM sales_orders').get();
        const created = await request(enabled.app).post('/api/sales-refund-records').set('Authorization', `Bearer ${assistant}`).send(draft).expect(200);
        await request(enabled.app).post('/api/sales-refund-records').set('Authorization', `Bearer ${admin}`)
            .send({ ...draft, notes: '系统管理员代办' }).expect(200);
        await request(enabled.app).post(`/api/sales-refund-records/${created.body.data.id}/submit`).set('Authorization', `Bearer ${assistant}`).send({}).expect(200);
        expect(await enabled.db.database.prepare('SELECT COUNT(*) AS count FROM sales_orders').get()).toEqual(before);
        expect(await enabled.db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_records WHERE status IN ('confirmed', 'reversed')").get()).toEqual({ count: 0 });
        const disabled = await setup(false);
        const disabledAdmin = await token(disabled.app, 'junyu', 'Admin123321');
        const gated = await request(disabled.app).post('/api/sales-refund-records').set('Authorization', `Bearer ${disabledAdmin}`).send(draft).expect(404);
        expect(gated.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
    });
    it('confirms manual open-month refund effects atomically against the original sales lines', async () => {
        const { app, db } = await setup();
        const assistant = await activatedToken(app, 'wangjiaojiao', 'Assistant123!');
        const headers = { Authorization: `Bearer ${assistant}` };
        const postedBefore = await db.database.prepare('SELECT id, status, data_json FROM posted_sales_lines ORDER BY id').all();
        const inventoryBefore = await db.database.prepare('SELECT COUNT(*) AS count FROM inventory_snapshots').get();
        const created = await request(app).post('/api/sales-refund-records').set(headers).send(draft).expect(200);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/submit`).set(headers).send({}).expect(200);
        const confirmed = await request(app).post(`/api/sales-refund-records/${created.body.data.id}/confirm`)
            .set(headers).send({ confirm: true }).expect(200);
        expect(confirmed.body.data).toMatchObject({
            id: created.body.data.id,
            status: 'confirmed',
            totalRefundAmountCents: 9930,
            totalReturnQuantity: 2,
            confirmedBy: '王娇娇'
        });
        expect(confirmed.body.data.lines).toEqual(expect.arrayContaining([
            expect.objectContaining({ postedSalesLineId: 'LINE-A', settlementMonth: '2026-07', refundAmountCents: 5940, returnQuantity: 1 }),
            expect.objectContaining({ postedSalesLineId: 'LINE-B', settlementMonth: '2026-07', refundAmountCents: 3990, returnQuantity: 1 })
        ]));
        expect(await db.database.prepare('SELECT event_type, status FROM sales_refund_events WHERE refund_record_id = ? ORDER BY created_at, id').all(created.body.data.id))
            .toEqual(expect.arrayContaining([{ event_type: 'confirmed', status: 'confirmed' }]));
        expect(await db.database.prepare('SELECT id, status, data_json FROM posted_sales_lines ORDER BY id').all()).toEqual(postedBefore);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM inventory_snapshots').get()).toEqual(inventoryBefore);
        const dashboard = await request(app).get('/api/sales-dashboard-v2/summary').set(headers).expect(200);
        expect(dashboard.body.data).toMatchObject({
            grossSalesCents: 20880,
            grossQuantity: 5,
            confirmedRefundCents: 5940,
            returnedQuantity: 1,
            netSalesCents: 14940,
            netQuantity: 4
        });
    });
    it('supports multiple confirmed refunds while rejecting cumulative over-refund and over-return', async () => {
        const { app } = await setup();
        const assistant = await activatedToken(app, 'wangjiaojiao', 'Assistant123!');
        const headers = { Authorization: `Bearer ${assistant}` };
        const createSubmitConfirm = async (body: typeof draft, expectedStatus: number) => {
            const created = await request(app).post('/api/sales-refund-records').set(headers).send(body).expect(200);
            await request(app).post(`/api/sales-refund-records/${created.body.data.id}/submit`).set(headers).send({}).expect(200);
            return request(app).post(`/api/sales-refund-records/${created.body.data.id}/confirm`).set(headers).send({ confirm: true }).expect(expectedStatus);
        };
        await createSubmitConfirm({
            ...draft,
            refundType: 'refund_only',
            lines: [{ postedSalesLineId: 'LINE-A', refundAmountCents: 5000, returnQuantity: 0 }]
        }, 200);
        await createSubmitConfirm({
            ...draft,
            lines: [{ postedSalesLineId: 'LINE-A', refundAmountCents: 6000, returnQuantity: 1 }]
        }, 200);
        const overAmount = await createSubmitConfirm({
            ...draft,
            refundType: 'refund_only',
            lines: [{ postedSalesLineId: 'LINE-A', refundAmountCents: 1000, returnQuantity: 0 }]
        }, 409);
        expect(overAmount.body.error.code).toBe('SALES_REFUND_AMOUNT_EXCEEDED');
        const overReturn = await createSubmitConfirm({
            ...draft,
            lines: [{ postedSalesLineId: 'LINE-A', refundAmountCents: 100, returnQuantity: 2 }]
        }, 409);
        expect(overReturn.body.error.code).toBe('SALES_REFUND_QUANTITY_EXCEEDED');
        const detail = await request(app).get('/api/refund-workbench/orders/ORDER-POSTED-1').set(headers).expect(200);
        expect(detail.body.data.lines).toEqual(expect.arrayContaining([
            expect.objectContaining({
                id: 'LINE-A', originalAmountCents: 11880, confirmedRefundAmountCents: 11000,
                remainingRefundAmountCents: 880, confirmedReturnQuantity: 1, remainingReturnQuantity: 1
            })
        ]));
    });
    it('rolls back failed confirmation, makes replay idempotent, routes locked months to adjustments, and rejects unauthorized actors', async () => {
        const { app, db } = await setup();
        const assistant = await activatedToken(app, 'wangjiaojiao', 'Assistant123!');
        const supervisor = await activatedToken(app, 'liangpan', 'Supervisor123!');
        const headers = { Authorization: `Bearer ${assistant}` };
        const created = await request(app).post('/api/sales-refund-records').set(headers).send(draft).expect(200);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/submit`).set(headers).send({}).expect(200);
        const activeLine = await db.database.prepare("SELECT id, data_json FROM sales_refund_lines WHERE refund_record_id = ? AND posted_sales_line_id = 'LINE-B' AND status = 'active'")
            .get(created.body.data.id) as {
            id: string;
            data_json: unknown;
        };
        const activeLineData = (typeof activeLine.data_json === 'string' ? JSON.parse(activeLine.data_json) : activeLine.data_json) as Record<string, unknown>;
        await db.database.prepare('UPDATE sales_refund_lines SET data_json = ? WHERE id = ?')
            .run(JSON.stringify({ ...activeLineData, refundAmountCents: 50000 }), activeLine.id);
        const failed = await request(app).post(`/api/sales-refund-records/${created.body.data.id}/confirm`).set(headers).send({ confirm: true }).expect(409);
        expect(failed.body.error.code).toBe('SALES_REFUND_AMOUNT_EXCEEDED');
        expect(await db.database.prepare('SELECT status FROM sales_refund_records WHERE id = ?').get(created.body.data.id)).toEqual({ status: 'pending' });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_events WHERE refund_record_id = ? AND event_type = 'confirmed'").get(created.body.data.id)).toEqual({ count: 0 });
        await db.database.prepare('UPDATE sales_refund_lines SET data_json = ? WHERE id = ?').run(activeLine.data_json, activeLine.id);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/confirm`)
            .set('Authorization', `Bearer ${supervisor}`).send({ confirm: true }).expect(403);
        await request(app).post(`/api/sales-refund-records/${created.body.data.id}/confirm`).set(headers).send({ confirm: true }).expect(200);
        const replay = await request(app).post(`/api/sales-refund-records/${created.body.data.id}/confirm`).set(headers).send({ confirm: true }).expect(200);
        expect(replay.body.data).toMatchObject({ id: created.body.data.id, status: 'confirmed' });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM sales_refund_events WHERE refund_record_id = ? AND event_type = 'confirmed'").get(created.body.data.id)).toEqual({ count: 1 });
        await db.database.prepare(`INSERT INTO month_close_batches
      (id, settlement_month, locked, status, diff_json, data_json, created_at, locked_at)
      VALUES ('MC-2026-06', '2026-06', 1, 'locked', '{}', '{}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run();
        const lockedDraft = { ...draft, postedOrderId: 'ORDER-POSTED-2', lines: [{ postedSalesLineId: 'LINE-C', refundAmountCents: 1000, returnQuantity: 1 }] };
        const locked = await request(app).post('/api/sales-refund-records').set(headers).send(lockedDraft).expect(200);
        await request(app).post(`/api/sales-refund-records/${locked.body.data.id}/submit`).set(headers).send({}).expect(200);
        const lockedConfirm = await request(app).post(`/api/sales-refund-records/${locked.body.data.id}/confirm`).set(headers).send({ confirm: true }).expect(200);
        expect(lockedConfirm.body.data).toMatchObject({ status: 'confirmed', effectSettlementMonths: ['2026-06'] });
        expect(await db.database.prepare('SELECT settlement_month, status FROM sales_refund_adjustments WHERE refund_record_id = ?').get(locked.body.data.id))
            .toEqual({ settlement_month: '2026-06', status: 'pending_adjustment' });
    });
    it('owns refund draft audit actions under the refund page', () => {
        for (const action of ['创建销售退款草稿', '更新销售退款草稿', '提交销售退款待核实', '确认销售退款']) {
            expect(resolveAuditActionPage(action)).toEqual({ pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' });
        }
    });
    it('serializes draft updates across two connections and never replaces lines after submission wins', async () => {
        const { app, db } = await setup();
        const assistant = await activatedToken(app, 'wangjiaojiao', 'Assistant123!');
        const headers = { Authorization: `Bearer ${assistant}` };
        const created = await request(app).post('/api/sales-refund-records').set(headers).send(draft).expect(200);
        const competitor = openStagingDatabase(db.databaseUrl);
        try {
            let releaseLock!: () => void;
            let signalLocked!: () => void;
            const locked = new Promise<void>((resolve) => { signalLocked = resolve; });
            const release = new Promise<void>((resolve) => { releaseLock = resolve; });
            const blocker = competitor.transaction(async () => {
                await competitor.database.prepare('SELECT id FROM sales_refund_records WHERE id = ? FOR UPDATE').get(created.body.data.id);
                signalLocked();
                await release;
            });
            await locked;
            let updateSettled = false;
            const competingUpdate = updateRefundDraft(db, created.body.data.id, { ...draft, notes: '等待并发锁后更新' }, { id: 'U-SA-01', name: '王娇娇' })
                .finally(() => { updateSettled = true; });
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(updateSettled).toBe(false);
            releaseLock();
            await Promise.all([blocker, competingUpdate]);
            await request(app).post(`/api/sales-refund-records/${created.body.data.id}/submit`).set(headers).send({}).expect(200);
            const linesBefore = await db.database.prepare("SELECT id, status, data_json FROM sales_refund_lines WHERE refund_record_id = ? ORDER BY id").all(created.body.data.id);
            await request(app).patch(`/api/sales-refund-records/${created.body.data.id}`).set(headers).send({ ...draft, notes: '提交后竞争更新' }).expect(409);
            expect(await db.database.prepare("SELECT id, status, data_json FROM sales_refund_lines WHERE refund_record_id = ? ORDER BY id").all(created.body.data.id)).toEqual(linesBefore);
        }
        finally {
            await competitor.close();
        }
    });
});
