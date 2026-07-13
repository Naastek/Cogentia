import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { QueryResultRow } from 'pg';
import request from './helpers/request.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { openStagingDatabase, type StagingDatabase } from '../src/db/connection.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { createManualSalesOrders } from '../src/workflows/salesOperations.js';
describe('sales operations center backend phase 1', () => {
    type TestApp = Awaited<ReturnType<typeof createApp>>;
    const apps: TestApp[] = [];
    const dirs: string[] = [];
    afterEach(async () => {
        await Promise.all(apps.splice(0).map(async (app) => app.locals.stagingDatabase?.close()));
        for (const dir of dirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });
    async function appForTest(prefix = 'rbos-sales-ops-', options: {
        futureWriteApisEnabled?: boolean;
    } = {}) {
        const dir = mkdtempSync(join(tmpdir(), prefix));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled: options.futureWriteApisEnabled ?? true });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        apps.push(app);
        return app;
    }
    async function adminToken(app: TestApp) {
        const response = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
        return response.body.data.token as string;
    }
    async function activatedTokenFor(app: TestApp, loginAccount: string, nextPassword: string) {
        const initial = await request(app).post('/api/auth/login').send({ loginAccount, password: 'Demo123!' }).expect(200);
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial.body.data.token}`)
            .send({ currentPassword: 'Demo123!', newPassword: nextPassword })
            .expect(200);
        const response = await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200);
        return response.body.data.token as string;
    }
    async function seedPlatformShop(app: TestApp, owner = 'U-ECM-01 / 陈君权') {
        const shop = {
            id: 'SHOP-DY-FZGH',
            shopCode: 'SHOP-DY-FZGH',
            channel: 'douyin_shop',
            platform: '抖音',
            shop: '馥植广荟官方旗舰店',
            owner,
            skuMappings: 0,
            frontStoreUrl: '',
            importTemplate: '抖音订单模板',
            salesReportScope: '抖音销售报表',
            settlementEntity: '抖音',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
    }
    async function createProductFixture(app: TestApp, token: string) {
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SALES-OPS-PRODUCT-001',
            productName: '销售运营测试产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '标准规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-05-01', factoryCost: 30, expressCost: 5, onlineCost: 35, changeReason: '销售运营测试成本' })
            .expect(201);
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId, salesUnitCode: 'SU-SALES-OPS-001', name: '销售运营测试销售单元' })
            .expect(201);
        return { productId, salesUnitCode: salesUnit.body.data.salesUnitCode as string };
    }
    it('previews owner resolution and confirms import rows into idempotent sales orders', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await seedPlatformShop(app);
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO owner_assignment_rules (id, platform, shop, sales_unit_code, keyword, priority, owner_user, enabled, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run('RULE-DY-VIP', '抖音', '', '', 'VIP客户', 20, 'U-SA-01 / 王娇娇', 1, JSON.stringify({
            id: 'RULE-DY-VIP',
            platform: '抖音',
            keyword: 'VIP客户',
            priority: 20,
            ownerUser: 'U-SA-01 / 王娇娇',
            enabled: true
        }));
        const csv = 'order_no,platform,shop,sales_unit_code,amount,quantity,refund_amount,return_quantity,settlement_month,order_date,remark\n' +
            'SO-DY-001,抖音,馥植广荟官方旗舰店,SU-SALES-OPS-001,120,2,10,1,2026-06,2026-06-03,VIP客户复购';
        const preview = await request(app).post('/api/sales-import/preview').set('Authorization', `Bearer ${token}`).send({ csv }).expect(201);
        expect(preview.body.data.rows[0]).toMatchObject({
            order_no: 'SO-DY-001',
            ownerUser: 'U-SA-01 / 王娇娇',
            order_date: '2026-06-03'
        });
        expect(preview.body.data.fieldMapping.map((row: {
            sourceField: string;
        }) => row.sourceField)).toContain('order_date');
        await request(app).post('/api/sales-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId }).expect(200);
        await request(app).post('/api/sales-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId }).expect(200);
        const count = await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_orders WHERE import_batch_id = ?').get(preview.body.data.batchId) as {
            count: number;
        };
        expect(count.count).toBe(1);
        const summary = await request(app)
            .get('/api/sales-dashboard/summary?period=week&owner=U-SA-01%20%2F%20%E7%8E%8B%E5%A8%87%E5%A8%87&platform=%E6%8A%96%E9%9F%B3')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(summary.body.data[0]).toMatchObject({
            periodKey: '2026-W23',
            ownerUser: 'U-SA-01 / 王娇娇',
            platform: '抖音',
            salesUnitCode: 'SU-SALES-OPS-001',
            salesAmount: 120,
            orderCount: 1,
            refundAmount: 10
        });
        const orders = await request(app).get('/api/sales-orders?keyword=SO-DY-001&period=week&periodKey=2026-W23').set('Authorization', `Bearer ${token}`).expect(200);
        expect(orders.body.meta.total).toBe(1);
        expect(orders.body.data[0]).toMatchObject({ orderNo: 'SO-DY-001', source: 'import', ownerUser: 'U-SA-01 / 王娇娇' });
    });
    it('does not expose imported raw columns from sales order reads or audit logs', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await seedPlatformShop(app);
        const csv = 'order_no,platform,shop,sales_unit_code,amount,quantity,refund_amount,return_quantity,settlement_month,order_date,buyer_phone,buyer_address,platform_cost\n' +
            'SO-RAW-001,抖音,馥植广荟官方旗舰店,SU-SALES-OPS-001,120,2,10,1,2026-06,2026-06-03,13900000000,敏感地址,8.5';
        const preview = await request(app).post('/api/sales-import/preview').set('Authorization', `Bearer ${token}`).send({ csv }).expect(201);
        await request(app).post('/api/sales-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId }).expect(200);
        const persisted = await app.locals.stagingDatabase.database.prepare('SELECT data_json FROM sales_orders WHERE order_no = ?').get('SO-RAW-001') as {
            data_json: unknown;
        };
        const persistedJson = typeof persisted.data_json === 'string' ? JSON.parse(persisted.data_json) : persisted.data_json;
        const persistedSerialized = JSON.stringify(persistedJson);
        expect(persistedJson).not.toHaveProperty('raw');
        expect(persistedSerialized).not.toContain('buyer_phone');
        expect(persistedSerialized).not.toContain('buyer_address');
        expect(persistedSerialized).not.toContain('platform_cost');
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO audit_logs (id, at, operator, action, target, data_json)
         VALUES ('AUDIT-SALES-RAW', '2026-06-03T00:00:00.000Z', 'tester', 'sales import fixture', 'sales_orders', ?)`)
            .run(JSON.stringify({ raw: { buyer_phone: '13900000000', buyer_address: '敏感地址', platform_cost: 8.5 } }));
        const orders = await request(app).get('/api/sales-orders?keyword=SO-RAW-001').set('Authorization', `Bearer ${token}`).expect(200);
        const refunds = await request(app).get('/api/sales-refunds?keyword=SO-RAW-001').set('Authorization', `Bearer ${token}`).expect(200);
        const auditLogs = await request(app).get('/api/audit-logs').set('Authorization', `Bearer ${token}`).expect(200);
        for (const payload of [orders.body, refunds.body, auditLogs.body]) {
            const serialized = JSON.stringify(payload);
            expect(serialized).not.toContain('raw');
            expect(serialized).not.toContain('buyer_phone');
            expect(serialized).not.toContain('buyer_address');
            expect(serialized).not.toContain('platform_cost');
            expect(serialized).not.toContain('13900000000');
            expect(serialized).not.toContain('敏感地址');
        }
    });
    it('validates manual sales orders and rejects locked months', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-MANUAL-BAD-MONTH', amount: 100, quantity: 1, settlementMonth: '2026-13', orderDate: '2026-06-04' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_SALES_ORDER_PAYLOAD');
        });
        await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-MANUAL-BAD', amount: -1, quantity: 1, settlementMonth: '2026-06', orderDate: '2026-06-04' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_SALES_ORDER_PAYLOAD');
        });
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
         VALUES ('MC-2026-06', '2026-06', 1, '已锁账', '{}', '{}')`)
            .run();
        await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-MANUAL-LOCKED', amount: 120, quantity: 1, settlementMonth: '2026-06', orderDate: '2026-06-04' })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        });
    });
    it('rejects manual sales orders when a locked month-close snapshot is hidden behind an unlocked batch', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const database = app.locals.stagingDatabase.database;
        await database
            .prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
         VALUES ('MC-2026-07', '2026-07', 0, '待锁账', '{}', '{}')`)
            .run();
        await database
            .prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
         VALUES ('SNAP-2026-07', '2026-07', 1, 'month_close', '{}')`)
            .run();
        await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-SALES-SNAPSHOT-LOCKED', amount: 120, quantity: 1, settlementMonth: '2026-07', orderDate: '2026-07-04' })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        });
    });
    it('rejects duplicate manual sales orders by order number, platform, and shop', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const order = {
            orderNo: 'SO-MANUAL-DUPLICATE',
            platform: '手工渠道',
            shop: '重复客户',
            amount: 120,
            quantity: 1,
            settlementMonth: '2026-06',
            orderDate: '2026-06-04'
        };
        await request(app).post('/api/sales-orders').set('Authorization', `Bearer ${token}`).send(order).expect(201);
        await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({ ...order, amount: 240 })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('DUPLICATE_SALES_ORDER');
        });
        const count = await app.locals.stagingDatabase.database
            .prepare('SELECT COUNT(*) AS count FROM sales_orders WHERE order_no = ? AND platform = ? AND shop = ?')
            .get(order.orderNo, order.platform, order.shop) as {
            count: number;
        };
        expect(count.count).toBe(1);
    });
    it('orders overlapping batch advisory locks deterministically for reverse input order', async () => {
        const app = await appForTest('rbos-sales-ops-lock-order-');
        const firstDatabase = app.locals.stagingDatabase as StagingDatabase;
        const secondDatabase = openStagingDatabase(firstDatabase.databaseUrl);
        let firstLocksAcquired = 0;
        let releaseFirstLocks!: () => void;
        const bothFirstLocks = new Promise<void>((resolve) => {
            releaseFirstLocks = resolve;
        });
        function synchronizedFirstOrderLock(database: StagingDatabase): StagingDatabase {
            let firstOrderLock = true;
            return {
                ...database,
                async query<Row extends QueryResultRow = QueryResultRow>(text: string, values?: readonly unknown[]) {
                    const result = await database.query<Row>(text, values);
                    if (firstOrderLock && text.includes('pg_advisory_xact_lock') && String(values?.[0] ?? '').startsWith('sales-order:')) {
                        firstOrderLock = false;
                        firstLocksAcquired += 1;
                        if (firstLocksAcquired === 2) releaseFirstLocks();
                        await Promise.race([
                            bothFirstLocks,
                            new Promise<void>((resolve) => setTimeout(resolve, 100))
                        ]);
                    }
                    return result;
                }
            };
        }
        const orderA = { orderNo: 'SO-LOCK-A', platform: '并发平台', shop: '并发店铺', amount: 100, quantity: 1 };
        const orderB = { orderNo: 'SO-LOCK-B', platform: '并发平台', shop: '并发店铺', amount: 200, quantity: 1 };
        try {
            const results = await Promise.allSettled([
                createManualSalesOrders(synchronizedFirstOrderLock(firstDatabase), {
                    orders: [
                        { ...orderA, settlementMonth: '2026-08', orderDate: '2026-08-01' },
                        { ...orderB, settlementMonth: '2026-08', orderDate: '2026-08-02' }
                    ]
                }, 'lock-order-a'),
                createManualSalesOrders(synchronizedFirstOrderLock(secondDatabase), {
                    orders: [
                        { ...orderB, settlementMonth: '2026-09', orderDate: '2026-09-02' },
                        { ...orderA, settlementMonth: '2026-09', orderDate: '2026-09-01' }
                    ]
                }, 'lock-order-b')
            ]);
            expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
            const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
            expect(rejected).toBeDefined();
            expect(rejected?.reason).toMatchObject({ code: 'DUPLICATE_SALES_ORDER', statusCode: 409 });
            expect(rejected?.reason).not.toMatchObject({ code: '40P01' });
            expect((await firstDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_orders WHERE order_no IN (?, ?)').get(orderA.orderNo, orderB.orderNo) as { count: number }).count).toBe(2);
        }
        finally {
            await secondDatabase.close();
        }
    });
    it('rejects manual sales orders when refund amount exceeds order amount', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-MANUAL-REFUND-TOO-MUCH', amount: 100, quantity: 1, refundAmount: 101, settlementMonth: '2026-06', orderDate: '2026-06-04' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_SALES_ORDER_PAYLOAD');
        });
        const count = await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_orders WHERE order_no = ?').get('SO-MANUAL-REFUND-TOO-MUCH') as {
            count: number;
        };
        expect(count.count).toBe(0);
    });
    it('rejects manual sales orders when return quantity exceeds order quantity', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-MANUAL-RETURN-TOO-MUCH', amount: 100, quantity: 1, returnQuantity: 2, settlementMonth: '2026-06', orderDate: '2026-06-04' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_SALES_ORDER_PAYLOAD');
        });
        const count = await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_orders WHERE order_no = ?').get('SO-MANUAL-RETURN-TOO-MUCH') as {
            count: number;
        };
        expect(count.count).toBe(0);
    });
    it('rejects imported sales orders when refund amount exceeds order amount', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const csv = 'order_no,platform,shop,amount,quantity,refund_amount,settlement_month,order_date\nSO-IMPORT-REFUND-TOO-MUCH,抖音,导入店铺,100,1,101,2026-06,2026-06-04';
        const preview = await request(app).post('/api/sales-import/preview').set('Authorization', `Bearer ${token}`).send({ csv }).expect(201);
        await request(app)
            .post('/api/sales-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_SALES_ORDER_PAYLOAD');
        });
        const count = await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_orders WHERE order_no = ?').get('SO-IMPORT-REFUND-TOO-MUCH') as {
            count: number;
        };
        expect(count.count).toBe(0);
    });
    it('rejects imported sales orders when return quantity exceeds order quantity', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const csv = 'order_no,platform,shop,amount,quantity,return_quantity,settlement_month,order_date\nSO-IMPORT-RETURN-TOO-MUCH,抖音,导入店铺,100,1,2,2026-06,2026-06-04';
        const preview = await request(app).post('/api/sales-import/preview').set('Authorization', `Bearer ${token}`).send({ csv }).expect(201);
        await request(app)
            .post('/api/sales-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_SALES_ORDER_PAYLOAD');
        });
        const count = await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_orders WHERE order_no = ?').get('SO-IMPORT-RETURN-TOO-MUCH') as {
            count: number;
        };
        expect(count.count).toBe(0);
    });
    it('rejects non-canonical settlement months on monthly write APIs', async () => {
        const app = await appForTest('rbos-sales-ops-', { futureWriteApisEnabled: true });
        const token = await adminToken(app);
        await request(app)
            .post('/api/corrections')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-BAD-MONTH', partialRefundAmount: 10, reason: '月份格式错误', settlementMonth: '2026-6' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_SETTLEMENT_MONTH');
        });
        await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${token}`)
            .send({ expenseDate: '2026-06-03', category: '平台服务费', amount: 100, settlementMonth: '2026-6' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_SETTLEMENT_MONTH');
        });
    });
    it('rejects import preview when an order date derives a locked month', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
         VALUES ('MC-2026-06', '2026-06', 1, '已锁账', '{}', '{}')`)
            .run();
        const csv = 'order_no,platform,shop,amount,order_date\nSO-DATE-LOCK,抖音,日期锁账店铺,100,2026-06-05';
        const preview = await request(app)
            .post('/api/sales-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ csv, settlementMonth: '2026-05' })
            .expect(409);
        expect(preview.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        const batchCount = await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_import_batches').get() as {
            count: number;
        };
        expect(batchCount.count).toBe(0);
    });
    it('persists import rows without row dates to the preview fallback settlement month', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const preview = await request(app)
            .post('/api/sales-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ csv: 'order_no,amount\nSO-FALLBACK-MONTH,100', settlementMonth: '2026-05' })
            .expect(201);
        expect(preview.body.data.settlementMonths).toEqual(['2026-05']);
        await request(app).post('/api/sales-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId }).expect(200);
        const order = await app.locals.stagingDatabase.database
            .prepare('SELECT settlement_month FROM sales_orders WHERE order_no = ?')
            .get('SO-FALLBACK-MONTH') as {
            settlement_month: string;
        };
        expect(order.settlement_month).toBe('2026-05');
    });
    it('marks duplicate imported sales orders as skipped without counting them as saved', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({
            orderNo: 'SO-IMPORT-DUPLICATE',
            platform: '抖音',
            shop: '重复导入店铺',
            amount: 100,
            quantity: 1,
            settlementMonth: '2026-06',
            orderDate: '2026-06-03'
        })
            .expect(201);
        const csv = 'order_no,platform,shop,amount,quantity,settlement_month,order_date\n' +
            'SO-IMPORT-DUPLICATE,抖音,重复导入店铺,150,1,2026-06,2026-06-04\n' +
            'SO-IMPORT-UNIQUE,抖音,重复导入店铺,180,1,2026-06,2026-06-04';
        const preview = await request(app).post('/api/sales-import/preview').set('Authorization', `Bearer ${token}`).send({ csv }).expect(201);
        const confirmed = await request(app)
            .post('/api/sales-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(confirmed.body.data).toMatchObject({
            orderCount: 1,
            savedCount: 1,
            skippedCount: 1
        });
        expect(confirmed.body.data.skippedRows[0]).toMatchObject({ orderNo: 'SO-IMPORT-DUPLICATE', reason: 'DUPLICATE_SALES_ORDER' });
        const duplicateCount = await app.locals.stagingDatabase.database
            .prepare('SELECT COUNT(*) AS count FROM sales_orders WHERE order_no = ? AND platform = ? AND shop = ?')
            .get('SO-IMPORT-DUPLICATE', '抖音', '重复导入店铺') as {
            count: number;
        };
        const uniqueCount = await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_orders WHERE order_no = ?').get('SO-IMPORT-UNIQUE') as {
            count: number;
        };
        expect(duplicateCount.count).toBe(1);
        expect(uniqueCount.count).toBe(1);
    });
    it('creates manual sales order batches and combines refunds with correction rows', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const created = await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({
            orders: [
                {
                    orderNo: 'SO-MANUAL-001',
                    platform: '手工渠道',
                    shop: '线下客户',
                    salesUnitCode: 'SU-MANUAL-001',
                    ownerUser: 'U-SALES-01 / 陈秉宏',
                    amount: 300,
                    quantity: 3,
                    refundAmount: 20,
                    returnQuantity: 1,
                    settlementMonth: '2026-06',
                    orderDate: '2026-06-04'
                }
            ]
        })
            .expect(201);
        expect(created.body.data).toHaveLength(1);
        expect(created.body.data[0]).toMatchObject({ orderNo: 'SO-MANUAL-001', source: 'manual' });
        await request(app)
            .post('/api/corrections')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-MANUAL-001', partialRefundAmount: 15, reason: '售后补退', settlementMonth: '2026-06' })
            .expect(201);
        const refunds = await request(app).get('/api/sales-refunds?month=2026-06&owner=U-SALES-01%20%2F%20%E9%99%88%E7%A7%89%E5%AE%8F').set('Authorization', `Bearer ${token}`).expect(200);
        expect(refunds.body.data.summary).toMatchObject({ refundAmount: 35, returnQuantity: 1, orderRefundAmount: 20, correctionRefundAmount: 15 });
        expect(refunds.body.data.rows.map((row: {
            source: string;
        }) => row.source)).toEqual(expect.arrayContaining(['sales_order', 'correction']));
    });
    it('excludes corrections from other weeks when listing weekly sales refunds', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const ownerUser = 'U-SALES-01 / 陈秉宏';
        await request(app)
            .post('/api/sales-orders')
            .set('Authorization', `Bearer ${token}`)
            .send({
            orders: [
                {
                    orderNo: 'SO-WEEK-REFUND-001',
                    platform: '手工渠道',
                    shop: '线下客户',
                    salesUnitCode: 'SU-WEEK-001',
                    ownerUser,
                    amount: 300,
                    quantity: 3,
                    settlementMonth: '2026-06',
                    orderDate: '2026-06-04'
                },
                {
                    orderNo: 'SO-WEEK-REFUND-002',
                    platform: '手工渠道',
                    shop: '线下客户',
                    salesUnitCode: 'SU-WEEK-002',
                    ownerUser,
                    amount: 400,
                    quantity: 4,
                    settlementMonth: '2026-06',
                    orderDate: '2026-06-15'
                }
            ]
        })
            .expect(201);
        await request(app)
            .post('/api/corrections')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-WEEK-REFUND-001', partialRefundAmount: 15, reason: '同周补退', settlementMonth: '2026-06' })
            .expect(201);
        await request(app)
            .post('/api/corrections')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-WEEK-REFUND-002', partialRefundAmount: 22, reason: '其他周补退', settlementMonth: '2026-06' })
            .expect(201);
        await request(app)
            .post('/api/corrections')
            .set('Authorization', `Bearer ${token}`)
            .send({ orderNo: 'SO-WEEK-REFUND-ORPHAN', partialRefundAmount: 33, reason: '无订单补退', settlementMonth: '2026-06' })
            .expect(201);
        const refunds = await request(app)
            .get('/api/sales-refunds?month=2026-06&period=week&periodKey=2026-W23&owner=U-SALES-01%20%2F%20%E9%99%88%E7%A7%89%E5%AE%8F')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(refunds.body.data.summary).toMatchObject({ refundAmount: 15, correctionRefundAmount: 15 });
        expect(refunds.body.data.rows.map((row: {
            orderNo: string;
        }) => row.orderNo)).toContain('SO-WEEK-REFUND-001');
        expect(refunds.body.data.rows.map((row: {
            orderNo: string;
        }) => row.orderNo)).not.toContain('SO-WEEK-REFUND-002');
        const unscopedRefunds = await request(app).get('/api/sales-refunds?month=2026-06&period=week&periodKey=2026-W23').set('Authorization', `Bearer ${token}`).expect(200);
        const unscopedOrderNos = unscopedRefunds.body.data.rows.map((row: {
            orderNo: string;
        }) => row.orderNo);
        expect(unscopedRefunds.body.data.summary).toMatchObject({ refundAmount: 15, correctionRefundAmount: 15 });
        expect(unscopedOrderNos).toContain('SO-WEEK-REFUND-001');
        expect(unscopedOrderNos).not.toContain('SO-WEEK-REFUND-002');
        expect(unscopedOrderNos).not.toContain('SO-WEEK-REFUND-ORPHAN');
    });
    it('manages owner assignment rules with dedicated permission', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SalesRule123!');
        await request(app).get('/api/sales-owner-rules').set('Authorization', `Bearer ${salesToken}`).expect(403);
        const created = await request(app)
            .post('/api/sales-owner-rules')
            .set('Authorization', `Bearer ${admin}`)
            .send({ platform: '抖音', shop: '旗舰店', keyword: '企业购', priority: 50, ownerUser: 'U-SALES-01 / 陈秉宏' })
            .expect(201);
        expect(created.body.data).toMatchObject({ platform: '抖音', keyword: '企业购', priority: 50, ownerUser: 'U-SALES-01 / 陈秉宏', enabled: true });
        const disabled = await request(app).patch(`/api/sales-owner-rules/${created.body.data.id}`).set('Authorization', `Bearer ${admin}`).send({ enabled: false }).expect(200);
        expect(disabled.body.data.enabled).toBe(false);
        const rules = await request(app).get('/api/sales-owner-rules').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(rules.body.data.some((row: {
            id: string;
            enabled: boolean;
        }) => row.id === created.body.data.id && row.enabled === false)).toBe(true);
    });
    it('returns quote cost and profit fields only to users with quote field permission', async () => {
        const app = await appForTest('rbos-sales-ops-', { futureWriteApisEnabled: true });
        const admin = await adminToken(app);
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SalesQuote123!');
        const fixture = await createProductFixture(app, admin);
        const created = await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            channel: 'direct',
            channelLabel: '直营',
            shop: '测试客户',
            salesUnitCode: fixture.salesUnitCode,
            quotePrice: 120,
            floorPrice: 99,
            effectiveFrom: '2026-06-05',
            ownerUser: 'U-ECM-01 / 陈君权'
        })
            .expect(201);
        expect(created.body.data).toMatchObject({ estimatedProductCost: 35, estimatedFulfillmentCost: 5, estimatedProfit: 80, estimatedProfitRate: 0.6667 });
        const adminRows = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${admin}`).expect(200);
        const visible = adminRows.body.data.find((row: {
            id: string;
        }) => row.id === created.body.data.id);
        expect(visible).toMatchObject({ estimatedProductCost: 35, estimatedFulfillmentCost: 5, estimatedProfit: 80, estimatedProfitRate: 0.6667 });
        const salesRows = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${salesToken}`).expect(200);
        const hidden = salesRows.body.data.find((row: {
            id: string;
        }) => row.id === created.body.data.id);
        expect(hidden).not.toHaveProperty('estimatedProductCost');
        expect(hidden).not.toHaveProperty('estimatedFulfillmentCost');
        expect(hidden).not.toHaveProperty('estimatedProfit');
        expect(hidden).not.toHaveProperty('estimatedProfitRate');
    });
});
