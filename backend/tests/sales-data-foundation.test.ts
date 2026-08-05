import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { moneyCents, moneyFromDecimal, nonNegativeMoneyFromDecimal, decimalFromMoney, assertNonNegativeQuantity } from '../src/workflows/salesData/domain.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('sales data foundation', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    afterEach(async () => {
        for (const app of apps.splice(0)) {
            await app.locals.stagingDatabase?.close();
        }
        for (const dir of dirs.splice(0)) {
            rmSync(dir, { force: true, recursive: true });
        }
    });
    async function appForTest() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sales-data-foundation-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')) });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        apps.push(app);
        return app;
    }
    async function requestAsSalesAssistant(app: Awaited<ReturnType<typeof createApp>>) {
        const initial = await request(app)
            .post('/api/auth/login')
            .send({ loginAccount: 'wangjiaojiao', password: 'Demo123!' })
            .expect(200);
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial.body.data.token as string}`)
            .send({ currentPassword: 'Demo123!', newPassword: 'SalesDataFoundation123!' })
            .expect(200);
        const active = await request(app)
            .post('/api/auth/login')
            .send({ loginAccount: 'wangjiaojiao', password: 'SalesDataFoundation123!' })
            .expect(200);
        return request(app).get('/api/sales-data/readiness').set('Authorization', `Bearer ${active.body.data.token as string}`);
    }
    it('stores exact money as integer cents', () => {
        expect(moneyFromDecimal('59.40', '订单金额')).toBe(5940);
        expect(moneyFromDecimal(59.4, '订单金额')).toBe(5940);
        expect(moneyCents(5940, '订单金额')).toBe(5940);
        expect(decimalFromMoney(5940)).toBe(59.4);
        expect(() => moneyFromDecimal('59.405', '订单金额')).toThrow('订单金额最多保留两位小数');
        expect(() => moneyCents(59.4, '订单金额')).toThrow('订单金额必须是整数分');
    });
    it('rounds high-precision non-negative source amounts to cents while retaining the source decimal', () => {
        expect(nonNegativeMoneyFromDecimal('12.345678', '仓库销售金额')).toEqual({ cents: 1235, sourceDecimal: '12.345678' });
        expect(nonNegativeMoneyFromDecimal('12.344999', '仓库销售金额')).toEqual({ cents: 1234, sourceDecimal: '12.344999' });
        expect(() => nonNegativeMoneyFromDecimal('-0.000001', '仓库销售金额')).toThrow('仓库销售金额不能为负数');
    });
    it('validates non-negative quantities', () => {
        expect(assertNonNegativeQuantity('2.5', '销售数量')).toBe(2.5);
        expect(() => assertNonNegativeQuantity(-0.01, '销售数量')).toThrow('销售数量不能为负数');
        expect(() => assertNonNegativeQuantity('not-a-number', '销售数量')).toThrow('销售数量必须是有效数字');
    });
    it('creates append-only sales data foundation tables with explicit identities and statuses', async () => {
        const app = await appForTest();
        const database = app.locals.stagingDatabase.database;
        const expectedColumns: Record<string, string[]> = {
            platform_order_import_batches: ['id', 'platform', 'shop_id', 'status'],
            platform_orders: ['id', 'platform', 'shop_id', 'order_no', 'status'],
            staged_sales_orders: ['id', 'platform', 'shop_id', 'order_no', 'status'],
            posted_sales_lines: ['id', 'staged_order_id', 'sales_unit_id', 'settlement_month', 'status'],
            sales_data_exceptions: ['id', 'exception_type', 'order_key', 'severity', 'status'],
            dealer_price_versions: ['id', 'shop_id', 'sales_unit_id', 'effective_from', 'status'],
            dealer_price_import_batches: ['id', 'shop_id', 'status'],
            sales_refund_records: ['id', 'posted_order_id', 'status'],
            sales_refund_lines: ['id', 'refund_record_id', 'posted_sales_line_id', 'status'],
            sales_refund_events: ['id', 'refund_record_id', 'event_type', 'status'],
            sales_refund_adjustments: ['id', 'refund_record_id', 'settlement_month', 'status'],
            sales_adjustment_versions: ['id', 'adjustment_id', 'settlement_month', 'version_no', 'status']
        };
        for (const [table, identityColumns] of Object.entries(expectedColumns)) {
            const columns = await database.prepare('SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?').all(table) as Array<{
                name: string;
            }>;
            const columnNames = columns.map((column) => column.name);
            expect(columnNames, `Missing table or columns for ${table}`).toEqual(expect.arrayContaining([...identityColumns, 'data_json', 'created_at', 'updated_at']));
            const indexes = await database.prepare('SELECT indexname AS name FROM pg_indexes WHERE schemaname = current_schema() AND tablename = ?').all(table) as Array<{
                name: string;
            }>;
            expect(indexes.length, `Missing explicit index for ${table}`).toBeGreaterThan(0);
        }
    });
    it('returns an empty sales-data readiness summary', async () => {
        const response = await requestAsSalesAssistant(await appForTest());
        expect(response.status).toBe(200);
        expect(response.body.data).toEqual({
            platformOrders: 0,
            stagedOrders: 0,
            postedOrders: 0,
            blockingExceptions: 0
        });
    });
    it('counts latest business identities instead of append-only source and posting versions', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase.database;
        const insertPlatform = db.prepare('INSERT INTO platform_orders (id, platform, shop_id, order_no, source_version, status, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)');
        await insertPlatform.run('PO-V1', '抖音', 'SHOP-1', 'ORDER-1', 1, 'active', '{}');
        await insertPlatform.run('PO-V2', '抖音', 'SHOP-1', 'ORDER-1', 2, 'source_change_pending', '{}');
        await insertPlatform.run('PO-2', '抖音', 'SHOP-1', 'ORDER-2', 1, 'active', '{}');
        const insertStaged = db.prepare('INSERT INTO staged_sales_orders (id, platform, shop_id, order_no, version_no, status, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)');
        await insertStaged.run('STAGED-V1', '抖音', 'SHOP-1', 'ORDER-1', 1, 'posted', '{}');
        await insertStaged.run('STAGED-V2', '抖音', 'SHOP-1', 'ORDER-1', 2, 'posted', '{}');
        await db.prepare('INSERT INTO posted_sales_lines (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run('POSTED-V1', 'STAGED-V1', 'SU-1', '2026-06', 1, 'active', '{}');
        await db.prepare('INSERT INTO posted_sales_lines (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run('POSTED-V2', 'STAGED-V2', 'SU-1', '2026-06', 2, 'active', '{}');
        const insertException = db.prepare('INSERT INTO sales_data_exceptions (id, exception_type, order_key, severity, status, data_json) VALUES (?, ?, ?, ?, ?, ?)');
        await insertException.run('EX-V1', 'amount_short', '抖音\u001fSHOP-1\u001fORDER-1', 'blocking', 'open', '{}');
        await insertException.run('EX-V2', 'amount_short', '抖音\u001fSHOP-1\u001fORDER-1', 'blocking', 'open', '{}');
        const response = await requestAsSalesAssistant(app);
        expect(response.status).toBe(200);
        expect(response.body.data).toEqual({ platformOrders: 2, stagedOrders: 1, postedOrders: 1, blockingExceptions: 1 });
    });
});
