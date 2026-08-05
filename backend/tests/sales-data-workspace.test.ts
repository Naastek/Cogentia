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

    it('returns server-backed row details and identifies the exact amount-conflict rows without hiding quantity records', async () => {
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

        const detailResponse = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&amountIssue=conflict&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(detailResponse.body.meta).toEqual(expect.objectContaining({ total: 1, page: 1, pageSize: 50 }));
        expect(detailResponse.body.data).toEqual([
            expect.objectContaining({
                amountStatus: 'conflict',
                amountIssueType: 'duplicate_identity',
                orderNo: 'ORDER-1',
                expressNo: 'EXP-1',
                quantity: 1
            })
        ]);
        expect(detailResponse.body.data[0].amountIssuePeers).toHaveLength(2);
        expect(detailResponse.body.data[0].amountIssuePeers.map((row: { amountStatus: string }) => row.amountStatus).sort()).toEqual(['conflict', 'included']);

        const initialSupplyToken = await login(app, 'liuxiaoyang', 'Demo123!');
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initialSupplyToken}`)
            .send({ currentPassword: 'Demo123!', newPassword: 'SalesDetailSupply123!' }).expect(200);
        const supplyToken = await login(app, 'liuxiaoyang', 'SalesDetailSupply123!');
        const supplyResponse = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${supplyToken}`).expect(200);
        expect(supplyResponse.body.data).toHaveLength(4);
        expect(supplyResponse.body.data[0]).not.toHaveProperty('amountCents');
        expect(supplyResponse.body.data[0]).not.toHaveProperty('amountStatus');
    });
});
