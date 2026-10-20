import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('sales exception center', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    afterEach(async () => {
        for (const app of apps.splice(0))
            await app.locals.stagingDatabase?.close();
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true });
    });
    async function setup(futureWriteApisEnabled = true) {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sales-exceptions-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled });
        apps.push(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        await seedDefaultTestUsers(db);
        return { app, db };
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
    async function insertFixtures(db: StagingDatabase) {
        const blocking = {
            id: 'SDE-BLOCK', exceptionType: 'dealer_price_missing', platform: '抖音', shopId: 'SHOP-D', shopName: '华东经销商',
            orderNo: 'ORDER-BLOCK', settlementMonth: '2026-06', pricingDate: '2026-06-11',
            missingPrices: [{ salesUnitId: 'SU-SECRET', salesUnitCode: 'SKU-SECRET', pricingDate: '2026-06-11', priceCents: 9900 }],
            sourceOutboundLineIds: ['OUT-SECRET'], status: 'open', updatedAt: '2026-07-11T00:00:00.000Z'
        };
        await db.database.prepare(`INSERT INTO sales_data_exceptions
      (id, exception_type, order_key, severity, status, data_json, created_at, updated_at)
      VALUES ('SDE-BLOCK', 'dealer_price_missing', '抖音\u001fSHOP-D\u001forder-block', 'blocking', 'open', ?, '2026-07-11', '2026-07-11')`)
            .run(JSON.stringify(blocking));
        await db.database.prepare(`INSERT INTO staged_sales_orders
      (id, platform, shop_id, order_no, normalized_order_no, version_no, status, data_json)
      VALUES ('SSO-BLOCK', '抖音', 'SHOP-D', 'ORDER-BLOCK', 'order-block', 1, 'price_missing', ?)`)
            .run(JSON.stringify({ ...blocking, id: 'SSO-BLOCK', status: 'price_missing', version: 1, sourceFingerprint: 'OLD', packageCount: 0, warehouseCount: 0, packages: [], warehouses: [], postedLineCount: 0 }));
        const warning = {
            id: 'SSO-WARN', platform: '天猫', shopId: 'SHOP-S', shopName: '自营旗舰店', orderNo: 'ORDER-WARN',
            status: 'reference_amount_warning', settlementMonth: '2026-07', platformAmountCents: 12000,
            warehouseAmountCents: 11900, differenceCents: -100, packageCount: 1, warehouseCount: 1,
            packages: ['EXP-1'], warehouses: ['湖南郴州景发仓'], sourceOutboundLineIds: ['OUT-2'], updatedAt: '2026-07-11T00:00:00.000Z'
        };
        await db.database.prepare(`INSERT INTO staged_sales_orders
      (id, platform, shop_id, order_no, normalized_order_no, version_no, status, data_json)
      VALUES ('SSO-WARN', '天猫', 'SHOP-S', 'ORDER-WARN', 'order-warn', 1, 'reference_amount_warning', ?)`)
            .run(JSON.stringify(warning));
        const adjustment = {
            id: 'HSA-LOCKED', type: 'historical_source_change', platform: '京东', shopId: 'SHOP-L', orderNo: 'ORDER-LOCKED',
            settlementMonth: '2026-05', sourceOutboundLineIds: ['OUT-3'], status: 'pending_review', createdAt: '2026-07-11T00:00:00.000Z'
        };
        await db.database.prepare(`INSERT INTO sales_historical_source_adjustments
      (id, order_key, settlement_month, source_fingerprint, status, data_json)
      VALUES ('HSA-LOCKED', '京东\u001fSHOP-L\u001forder-locked', '2026-05', 'FP-1', 'pending_review', ?)`)
            .run(JSON.stringify(adjustment));
    }
    it('lists server-owned blocking, warning, and locked-adjustment exceptions with filters and pagination', async () => {
        const { app, db } = await setup();
        await insertFixtures(db);
        const admin = await token(app, 'junyu', 'Admin123321');
        const first = await request(app).get('/api/sales-exceptions?page=1&pageSize=2')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(first.body.meta).toMatchObject({ total: 3, page: 1, pageSize: 2 });
        expect(first.body.summary).toEqual({ total: 3, blocking: 1, warning: 2 });
        const options = await request(app).get('/api/sales-exceptions/filter-options')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(options.body.data.platforms).toEqual(expect.arrayContaining([
            { label: '京东', value: '京东' }, { label: '抖音', value: '抖音' }, { label: '天猫', value: '天猫' }
        ]));
        expect(options.body.data.shops).toEqual(expect.arrayContaining([
            { label: '华东经销商', value: 'SHOP-D', platform: '抖音' },
            { label: '自营旗舰店', value: 'SHOP-S', platform: '天猫' }
        ]));
        expect(options.body.data.salesUnits).toContainEqual({ label: 'SKU-SECRET', value: 'SKU-SECRET' });
        expect(options.body.data.warehouses).toContainEqual({ label: '湖南郴州景发仓', value: '湖南郴州景发仓' });
        const filtered = await request(app).get('/api/sales-exceptions?severity=blocking&platform=%E6%8A%96%E9%9F%B3&shopId=SHOP-D&orderNo=BLOCK&sku=SKU-SECRET&month=2026-06')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(filtered.body.data).toHaveLength(1);
        expect(filtered.body.data[0]).toMatchObject({ id: 'exception:SDE-BLOCK', severity: 'blocking', state: 'price_missing', status: 'open' });
        const byWarehouse = await request(app).get('/api/sales-exceptions?warehouse=%E6%B9%96%E5%8D%97&severity=warning')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(byWarehouse.body.data.map((row: {
            id: string;
        }) => row.id)).toEqual(['reconciliation:SSO-WARN:reference_amount_warning']);
    });
    it('redacts source identifiers and all amounts for salesData.view without sensitive price access', async () => {
        const { app, db } = await setup();
        await insertFixtures(db);
        const salesAssistant = await activatedToken(app, 'wangjiaojiao', 'Assistant123!');
        const detail = await request(app).get('/api/sales-exceptions/exception%3ASDE-BLOCK')
            .set('Authorization', `Bearer ${salesAssistant}`).expect(200);
        expect(detail.body.data).toMatchObject({ amountMasked: true, sourceDetails: { sourceCount: 1, sourceIdsMasked: true } });
        expect(JSON.stringify(detail.body.data)).not.toContain('OUT-SECRET');
        expect(JSON.stringify(detail.body.data)).not.toContain('9900');
    });
    it('requires salesData.import and the future gate for server recalculation, and rejects unknown adjustment ids', async () => {
        const enabled = await setup(true);
        await insertFixtures(enabled.db);
        const admin = await token(enabled.app, 'junyu', 'Admin123321');
        const supply = await activatedToken(enabled.app, 'liuxiaoyang', 'Supply123!');
        await request(enabled.app).post('/api/sales-exceptions/exception%3ASDE-BLOCK/recalculate')
            .set('Authorization', `Bearer ${supply}`).send({}).expect(403);
        const recalculated = await request(enabled.app).post('/api/sales-exceptions/exception%3ASDE-BLOCK/recalculate')
            .set('Authorization', `Bearer ${admin}`).send({}).expect(200);
        expect(recalculated.body.data).toMatchObject({ outcome: expect.stringMatching(/resolved|open/), authoritative: true });
        const audit = await enabled.db.database.prepare("SELECT action, data_json FROM audit_logs WHERE action = '重新计算销售异常' ORDER BY at DESC LIMIT 1")
            .get() as {
            action: string;
            data_json: string;
        };
        expect(audit.action).toBe('重新计算销售异常');
        expect(audit.data_json).not.toContain('OUT-SECRET');
        const unknown = await request(enabled.app).post('/api/sales-exceptions/exception%3ASDE-BLOCK/resolve')
            .set('Authorization', `Bearer ${admin}`).send({ action: 'dismiss' }).expect(404);
        expect(unknown.body.error.code).toBe('SALES_HISTORICAL_ADJUSTMENT_NOT_FOUND');
        const disabled = await setup(false);
        await insertFixtures(disabled.db);
        const disabledAdmin = await token(disabled.app, 'junyu', 'Admin123321');
        const gated = await request(disabled.app).post('/api/sales-exceptions/exception%3ASDE-BLOCK/recalculate')
            .set('Authorization', `Bearer ${disabledAdmin}`).send({}).expect(404);
        expect(gated.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
    });
    it('resolves a pending historical source adjustment through the guarded endpoint', async () => {
        const { app, db } = await setup(true);
        await insertFixtures(db);
        const admin = await token(app, 'junyu', 'Admin123321');
        const applied = await request(app).post('/api/sales-exceptions/adjustment%3AHSA-LOCKED/resolve')
            .set('Authorization', `Bearer ${admin}`).send({ action: 'apply' }).expect(200);
        expect(applied.body.data).toMatchObject({ id: 'adjustment:HSA-LOCKED', status: 'applied' });
        const stored = await db.database.prepare("SELECT status FROM sales_historical_source_adjustments WHERE id = 'HSA-LOCKED'")
            .get() as { status: string };
        expect(stored.status).toBe('applied');
        const audit = await db.database.prepare("SELECT action, data_json FROM audit_logs WHERE action = '应用历史来源调整' ORDER BY at DESC LIMIT 1")
            .get() as { action: string; data_json: string };
        expect(audit.action).toBe('应用历史来源调整');
        expect(audit.data_json).toContain('HSA-LOCKED');
        const repeat = await request(app).post('/api/sales-exceptions/adjustment%3AHSA-LOCKED/resolve')
            .set('Authorization', `Bearer ${admin}`).send({ action: 'dismiss' }).expect(409);
        expect(repeat.body.error.code).toBe('SALES_HISTORICAL_ADJUSTMENT_NOT_PENDING');
        const supervisor = await activatedToken(app, 'liangpan', 'Supervisor123!');
        await request(app).post('/api/sales-exceptions/adjustment%3AHSA-LOCKED/resolve')
            .set('Authorization', `Bearer ${supervisor}`).send({ action: 'dismiss' }).expect(403);
        const disabled = await setup(false);
        await insertFixtures(disabled.db);
        const disabledAdmin = await token(disabled.app, 'junyu', 'Admin123321');
        const gated = await request(disabled.app).post('/api/sales-exceptions/adjustment%3AHSA-LOCKED/resolve')
            .set('Authorization', `Bearer ${disabledAdmin}`).send({ action: 'dismiss' }).expect(404);
        expect(gated.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
    });
});
