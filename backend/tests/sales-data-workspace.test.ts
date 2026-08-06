import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('sales data workspace amounts', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    afterEach(async () => {
        for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
        for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });

    async function login(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, password: string) {
        return (await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200)).body.data.token as string;
    }

    async function setup() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sales-data-workspace-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled: true });
        apps.push(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        await seedDefaultTestUsers(db);
        await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-A', '华东仓', '启用', '{}')").run();
        await db.database.prepare("INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES ('SHOP-A', '线上', '天猫', '品牌旗舰店', '启用', '{}')").run();
        for (const [id, code, name] of [['SU-A', 'SKU-A', '谷物饮'], ['SU-B', 'SKU-B', '早餐组合']]) {
            const productId = `P-${id}`;
            await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
                .run(productId, code, name, '启用', JSON.stringify({ productId, productCode: code, productName: name }));
            await db.database.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
                .run(id, productId, code, '启用', JSON.stringify({ name }));
        }
        await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('P-INGREDIENT', 'INGREDIENT-A', '谷物饮原料', '启用', JSON.stringify({ productId: 'P-INGREDIENT', productCode: 'INGREDIENT-A', productName: '谷物饮原料' }));
        await db.database.prepare('INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('COMP-SU-A-1', 'SU-A', 'P-SU-A', 1, '{}');
        await db.database.prepare('INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('COMP-SU-A-2', 'SU-A', 'P-INGREDIENT', 2, '{}');
        await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
          (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
          VALUES ('OBI-A', 'WH-A', 'amounts.xlsx', 'test', 'confirmed', 3, '{}', '{}')`).run();
        const insertLine = db.database.prepare(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
           outbound_date, order_no, normalized_order_no, express_no, status, data_json)
          VALUES (?, 'OBI-A', 'WH-A', 'SHOP-A', ?, '品牌旗舰店', ?, 1, ?, ?, ?, ?, 'active', ?)`);
        await insertLine.run('OUT-LINE', 'SU-A', 'SKU-A', '2026-07-02', 'ORDER-1', 'order-1', 'EXP-1', JSON.stringify({
            sourceAmountCents: 10000, sourceAmountField: '销售金额', amountGranularity: 'line', warehouseSalesRuleId: 'RULE-A'
        }));
        const packageSnapshot = JSON.stringify({ sourceAmountCents: 12000, sourceAmountField: '包裹金额', amountGranularity: 'package', warehouseSalesRuleId: 'RULE-A' });
        await insertLine.run('OUT-PACKAGE-A', 'SU-A', 'SKU-A', '2026-07-03', 'ORDER-2', 'order-2', 'EXP-2', packageSnapshot);
        await insertLine.run('OUT-PACKAGE-B', 'SU-B', 'SKU-B', '2026-07-03', 'ORDER-2', 'order-2', 'EXP-2', packageSnapshot);
        return app;
    }

    it('uses the latest active imported amount snapshots, deduplicates packages, and enforces sales permission', async () => {
        const app = await setup();
        const admin = await login(app, 'junyu', 'Admin123321');
        const response = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31&granularity=day')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(response.body.data.summary).toEqual({
            salesAmountCents: 22000,
            amountMissingRows: 0,
            amountIdentityConflict: 0
        });
        expect(response.body.data.trend).toEqual([
            expect.objectContaining({ periodStart: '2026-07-02', salesAmountCents: 10000 }),
            expect.objectContaining({ periodStart: '2026-07-03', salesAmountCents: 12000 })
        ]);
        expect(response.body.data.dimensions.salesUnits).toEqual([
            expect.objectContaining({ id: 'SU-A', salesAmountCents: 10000 })
        ]);
        expect(response.body.data.dimensions.products).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: 'P-SU-A', code: 'SKU-A', name: '谷物饮', salesAmountCents: 10000, salesAmountMode: 'associated' }),
            expect.objectContaining({ id: 'P-INGREDIENT', code: 'INGREDIENT-A', name: '谷物饮原料', salesAmountCents: 10000, salesAmountMode: 'associated' })
        ]));
        expect(response.body.data.summary.salesAmountCents).toBe(22000);
        const goodsFiltered = await request(app).get('/api/sales-data-workspace/amounts?salesUnitId=SU-A')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(goodsFiltered.body.data.summary.salesAmountCents).toBe(10000);

        const initialSupplyToken = await login(app, 'liuxiaoyang', 'Demo123!');
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initialSupplyToken}`)
            .send({ currentPassword: 'Demo123!', newPassword: 'SalesDetailSupply123!' }).expect(200);
        const supplyToken = await login(app, 'liuxiaoyang', 'SalesDetailSupply123!');
        await request(app).get('/api/sales-data-workspace/amounts')
            .set('Authorization', `Bearer ${supplyToken}`).expect(403);
    });

    it('lets an operator compare suspected duplicates and choose independent or merged treatment without deleting source rows', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
           outbound_date, order_no, normalized_order_no, express_no, status, data_json)
          VALUES ('OUT-LINE-DUP', 'OBI-A', 'WH-A', 'SHOP-A', 'SU-A', '品牌旗舰店', 'SKU-A', 1,
           '2026-07-02', 'ORDER-1', 'order-1', 'EXP-1', 'active', ?)`)
            .run(JSON.stringify({ sourceAmountCents: 10000, sourceAmountField: '销售金额', amountGranularity: 'line', warehouseSalesRuleId: 'RULE-A' }));
        const admin = await login(app, 'junyu', 'Admin123321');
        const amountResponse = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(amountResponse.body.data.summary).toEqual(expect.objectContaining({
            salesAmountCents: 22000,
            amountIdentityConflict: 1
        }));

        const summaryResponse = await request(app).get('/api/outbound-dashboard/summary?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(summaryResponse.body.data.totalQuantity).toBe(4);

        const detailResponse = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&amountIssue=conflict&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(detailResponse.body.meta).toEqual(expect.objectContaining({ total: 1, page: 1, pageSize: 50 }));
        expect(detailResponse.body.data[0]).toEqual(expect.objectContaining({
            amountStatus: 'conflict', amountIssueType: 'duplicate_identity', orderNo: 'ORDER-1'
        }));
        expect(detailResponse.body.data[0].amountIssuePeers).toHaveLength(2);
        const issueId = detailResponse.body.data[0].amountIssueId as string;

        await request(app).post(`/api/outbound-dashboard/duplicate-issues/${issueId}/resolve`)
            .set('Authorization', `Bearer ${admin}`).send({ decision: 'merge' }).expect(400);
        await db.database.prepare(`INSERT INTO month_close_batches
          (id, settlement_month, locked, status, diff_json, data_json) VALUES ('MC-2026-07', '2026-07', 1, 'locked', '{}', '{}')`).run();
        await request(app).post(`/api/outbound-dashboard/duplicate-issues/${issueId}/resolve`)
            .set('Authorization', `Bearer ${admin}`).send({ decision: 'independent' }).expect(409);
        await db.database.prepare("UPDATE month_close_batches SET locked = 0 WHERE id = 'MC-2026-07'").run();

        await request(app).post(`/api/outbound-dashboard/duplicate-issues/${issueId}/resolve`)
            .set('Authorization', `Bearer ${admin}`).send({ decision: 'independent' }).expect(200);
        const independentAmounts = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(independentAmounts.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 32000, amountIdentityConflict: 0 }));
        const independentDetails = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(independentDetails.body.data.filter((row: { orderNo: string }) => row.orderNo === 'ORDER-1')).toEqual([
            expect.objectContaining({ amountStatus: 'included', amountIssueResolution: 'independent' }),
            expect.objectContaining({ amountStatus: 'included', amountIssueResolution: 'independent' })
        ]);

        await request(app).post(`/api/outbound-dashboard/duplicate-issues/${issueId}/resolve`)
            .set('Authorization', `Bearer ${admin}`).send({ decision: 'merge', canonicalLineId: 'OUT-LINE' }).expect(200);
        const mergedAmounts = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(mergedAmounts.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 22000, amountIdentityConflict: 0 }));
        const mergedSummary = await request(app).get('/api/outbound-dashboard/summary?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(mergedSummary.body.data.totalQuantity).toBe(3);

        const allDetails = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(allDetails.body.meta).toEqual(expect.objectContaining({ total: 4 }));
        expect(allDetails.body.data.filter((row: { orderNo: string }) => row.orderNo === 'ORDER-1')).toEqual(expect.arrayContaining([
            expect.objectContaining({ amountStatus: 'included', expressNo: 'EXP-1', quantity: 1, canonicalLineId: 'OUT-LINE' }),
            expect.objectContaining({ amountStatus: 'merged', expressNo: 'EXP-1', quantity: 1, canonicalLineId: 'OUT-LINE' })
        ]));
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE order_no = 'ORDER-1'").get()).toEqual({ count: 2 });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action IN ('确认独立出库记录', '合并疑似重复出库记录')").get()).toEqual({ count: 2 });

        await db.database.prepare("UPDATE warehouse_outbound_lines SET status = 'superseded' WHERE id IN ('OUT-LINE', 'OUT-LINE-DUP')").run();
        for (const id of ['OUT-LINE-NEW-A', 'OUT-LINE-NEW-B']) {
            await db.database.prepare(`INSERT INTO warehouse_outbound_lines
              (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
               outbound_date, order_no, normalized_order_no, express_no, status, data_json)
              VALUES (?, 'OBI-A', 'WH-A', 'SHOP-A', 'SU-A', '品牌旗舰店', 'SKU-A', 1,
               '2026-07-04', 'ORDER-1', 'order-1', 'EXP-1', 'active', ?)`)
                .run(id, JSON.stringify({ sourceAmountCents: 10000, sourceAmountField: '销售金额', amountGranularity: 'line', warehouseSalesRuleId: 'RULE-A' }));
        }
        const refreshedImportAmounts = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(refreshedImportAmounts.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 22000, amountIdentityConflict: 1 }));
        const refreshedConflict = await request(app).get('/api/outbound-dashboard/lines?amountIssue=conflict&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(refreshedConflict.body.data[0].amountIssuePeers.map((row: { id: string }) => row.id).sort()).toEqual(['OUT-LINE-NEW-A', 'OUT-LINE-NEW-B']);

        const initialSupplyToken = await login(app, 'liuxiaoyang', 'Demo123!');
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initialSupplyToken}`)
            .send({ currentPassword: 'Demo123!', newPassword: 'SalesDetailSupply123!' }).expect(200);
        const supplyToken = await login(app, 'liuxiaoyang', 'SalesDetailSupply123!');
        await request(app).post(`/api/outbound-dashboard/duplicate-issues/${issueId}/resolve`)
            .set('Authorization', `Bearer ${supplyToken}`).send({ decision: 'independent' }).expect(403);
        const supplyResponse = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${supplyToken}`).expect(200);
        expect(supplyResponse.body.data).toHaveLength(4);
        expect(supplyResponse.body.data[0]).not.toHaveProperty('amountCents');
        expect(supplyResponse.body.data[0]).not.toHaveProperty('amountStatus');
    });

    it('treats every row in a group of three as independent when the operator confirms the group', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        for (const id of ['OUT-LINE-DUP-A', 'OUT-LINE-DUP-B']) {
            await db.database.prepare(`INSERT INTO warehouse_outbound_lines
              (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
               outbound_date, order_no, normalized_order_no, express_no, status, data_json)
              VALUES (?, 'OBI-A', 'WH-A', 'SHOP-A', 'SU-A', '品牌旗舰店', 'SKU-A', 1,
               '2026-07-02', 'ORDER-1', 'order-1', 'EXP-1', 'active', ?)`).run(id, JSON.stringify({
                sourceAmountCents: 10000, sourceAmountField: '销售金额', amountGranularity: 'line', warehouseSalesRuleId: 'RULE-A'
            }));
        }
        const admin = await login(app, 'junyu', 'Admin123321');
        const conflicts = await request(app).get('/api/outbound-dashboard/lines?amountIssue=conflict&page=1&pageSize=10&allIssues=true')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(conflicts.body.meta).toEqual(expect.objectContaining({ total: 2, page: 1, pageSize: 2 }));
        expect(conflicts.body.data).toHaveLength(2);
        expect(conflicts.body.data[0].amountIssuePeers).toHaveLength(3);
        expect(conflicts.body.data[0].amountIssueMessage).toContain('这组 3 条记录');
        expect(conflicts.body.data[0].amountIssueMessage).toContain('默认应将全部记录作为独立数据分别计入');
        const unsupportedAllIssues = await request(app).get('/api/outbound-dashboard/lines?amountIssue=unknown&page=2&pageSize=10&allIssues=true')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(unsupportedAllIssues.body.meta).toEqual(expect.objectContaining({ total: 5, page: 2, pageSize: 10 }));
        expect(unsupportedAllIssues.body.data).toHaveLength(0);

        const issueId = conflicts.body.data[0].amountIssueId as string;
        const resolved = await request(app).post(`/api/outbound-dashboard/duplicate-issues/${issueId}/resolve`)
            .set('Authorization', `Bearer ${admin}`).send({ decision: 'independent' }).expect(200);
        expect(resolved.body.data.lineIds).toHaveLength(3);

        const amounts = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(amounts.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 42000, amountIdentityConflict: 0 }));
        const details = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&page=1&pageSize=100')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(details.body.data.filter((row: { orderNo: string }) => row.orderNo === 'ORDER-1')).toHaveLength(3);
        expect(details.body.data.filter((row: { orderNo: string }) => row.orderNo === 'ORDER-1')
            .every((row: { amountIssueResolution?: string }) => row.amountIssueResolution === 'independent')).toBe(true);
    });

    it('keeps different package-level amounts for the same package as an actionable conflict', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare("UPDATE warehouse_outbound_lines SET data_json = ? WHERE id = 'OUT-PACKAGE-B'")
            .run(JSON.stringify({ sourceAmountCents: 13000, sourceAmountField: '包裹金额', amountGranularity: 'package', warehouseSalesRuleId: 'RULE-A' }));
        const admin = await login(app, 'junyu', 'Admin123321');
        const amountResponse = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(amountResponse.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 10000, amountIdentityConflict: 2 }));
        const detailResponse = await request(app).get('/api/outbound-dashboard/lines?amountIssue=conflict&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(detailResponse.body.meta.total).toBe(2);
        expect(detailResponse.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ amountStatus: 'conflict', amountIssueType: 'package_amount_mismatch', orderNo: 'ORDER-2' }),
            expect.objectContaining({ amountStatus: 'conflict', amountIssueType: 'package_amount_mismatch', orderNo: 'ORDER-2' })
        ]));
        await request(app).post(`/api/outbound-dashboard/duplicate-issues/${detailResponse.body.data[0].amountIssueId}/resolve`)
            .set('Authorization', `Bearer ${admin}`).send({ decision: 'independent' }).expect(409);
    });

    it('bounds the all-issues review batch to one hundred rows', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        const insert = db.database.prepare(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
           outbound_date, order_no, normalized_order_no, express_no, status, data_json)
          VALUES (?, 'OBI-A', 'WH-A', 'SHOP-A', 'SU-A', '品牌旗舰店', 'SKU-A', 1,
           '2026-07-03', ?, ?, ?, 'active', '{}')`);
        for (let index = 0; index < 105; index += 1) {
            const orderNo = `MISSING-${String(index).padStart(3, '0')}`;
            await insert.run(`OUT-LINE-MISSING-${index}`, orderNo, orderNo.toLowerCase(), `EXP-MISSING-${index}`);
        }

        const admin = await login(app, 'junyu', 'Admin123321');
        const response = await request(app).get('/api/outbound-dashboard/lines?amountIssue=missing&allIssues=true&page=1&pageSize=500')
            .set('Authorization', `Bearer ${admin}`).expect(200);

        expect(response.body.meta).toEqual(expect.objectContaining({ total: 105, page: 1, pageSize: 100 }));
        expect(response.body.data).toHaveLength(100);
        const secondPage = await request(app).get('/api/outbound-dashboard/lines?amountIssue=missing&allIssues=true&page=2&pageSize=500')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(secondPage.body.meta).toEqual(expect.objectContaining({ total: 105, page: 2, pageSize: 100 }));
        expect(secondPage.body.data).toHaveLength(5);
    });
});
