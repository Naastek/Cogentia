import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('net sales dashboard v2', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    afterEach(async () => {
        for (const app of apps.splice(0))
            await app.locals.stagingDatabase?.close();
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true });
    });
    async function setup() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sales-dashboard-v2-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled: true });
        apps.push(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        await seedDefaultTestUsers(db);
        await insertFixtures(db);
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
        for (const [id, name] of [['WH-A', '安徽滁州润佳仓'], ['WH-B', '湖南郴州景发仓']]) {
            await db.database.prepare('INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)')
                .run(id, name, '启用', JSON.stringify({ id, name }));
        }
        for (const shop of [
            { id: 'SHOP-SELF', platform: '抖音', shop: '自营旗舰店', shopType: 'self_operated' },
            { id: 'SHOP-DEALER', platform: '天猫', shop: '华东经销商', shopType: 'dealer' }
        ]) {
            await db.database.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
                .run(shop.id, shop.platform, shop.platform, shop.shop, '启用', JSON.stringify({ ...shop, status: '启用' }));
        }
        for (const [productId, code, name] of [
            ['P-A', 'SKU-A', '山药米饮'],
            ['P-B', 'SKU-B', '鹰嘴豆奶'],
            ['P-C', 'SKU-COMBO', '早餐组合']
        ]) {
            await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
                .run(productId, code, name, '启用', JSON.stringify({ productId, productCode: code, productName: name }));
            await db.database.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
                .run(`SU-${code}`, productId, code, '启用', JSON.stringify({ salesUnitId: `SU-${code}`, productId, name }));
        }
        await db.database.prepare('INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('COMP-1', 'SU-SKU-COMBO', 'P-A', 1, '{}');
        const outboundBatch = db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
       (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
       VALUES (?, ?, 'dashboard.xlsx', 'test', 'confirmed', 1, '{}', '{}')`);
        await outboundBatch.run('OBI-A', 'WH-A');
        await outboundBatch.run('OBI-B', 'WH-B');
        const outbound = db.database.prepare(`INSERT INTO warehouse_outbound_lines
       (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name,
        quantity, outbound_date, order_no, normalized_order_no, express_no, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '{}')`);
        await outbound.run('OUT-SELF', 'OBI-A', 'WH-A', 'SHOP-SELF', 'SU-SKU-A', '自营旗舰店', 'SKU-A', '山药米饮', 2, '2026-06-10', 'SELF-1', 'self-1', 'EXP-1');
        await outbound.run('OUT-DEALER', 'OBI-B', 'WH-B', 'SHOP-DEALER', 'SU-SKU-B', '华东经销商', 'SKU-B', '鹰嘴豆奶', 3, '2026-06-11', 'DEALER-1', 'dealer-1', 'EXP-2');
        await outbound.run('OUT-COMBO', 'OBI-A', 'WH-A', 'SHOP-SELF', 'SU-SKU-COMBO', '自营旗舰店', 'SKU-COMBO', '早餐组合', 1, '2026-06-12', 'COMBO-1', 'combo-1', 'EXP-3');
        await outbound.run('OUT-BLOCK', 'OBI-B', 'WH-B', 'SHOP-DEALER', 'SU-SKU-B', '华东经销商', 'SKU-B', '鹰嘴豆奶', 9, '2026-06-13', 'BLOCK-1', 'block-1', 'EXP-4');
        const staged = db.database.prepare(`INSERT INTO staged_sales_orders
       (id, platform, shop_id, order_no, normalized_order_no, version_no, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
        await staged.run('SSO-SELF', '抖音', 'SHOP-SELF', 'SELF-1', 'self-1', 2, 'posted', JSON.stringify({
            id: 'SSO-SELF', platform: '抖音', shopId: 'SHOP-SELF', shopName: '自营旗舰店', orderNo: 'SELF-1',
            shopTypeSnapshot: 'self_operated', settlementMonth: '2026-06', status: 'posted', pricingDateSource: 'platform_payment_date'
        }));
        await staged.run('SSO-DEALER', '天猫', 'SHOP-DEALER', 'DEALER-1', 'dealer-1', 3, 'posted', JSON.stringify({
            id: 'SSO-DEALER', platform: '天猫', shopId: 'SHOP-DEALER', shopName: '华东经销商', orderNo: 'DEALER-1',
            shopTypeSnapshot: 'dealer', settlementMonth: '2026-06', status: 'posted', pricingDateSource: 'earliest_outbound_date'
        }));
        await staged.run('SSO-COMBO', '抖音', 'SHOP-SELF', 'COMBO-1', 'combo-1', 1, 'posted', JSON.stringify({
            id: 'SSO-COMBO', platform: '抖音', shopId: 'SHOP-SELF', shopName: '自营旗舰店', orderNo: 'COMBO-1',
            shopTypeSnapshot: 'self_operated', settlementMonth: '2026-06', status: 'posted', pricingDateSource: 'platform_payment_date'
        }));
        await staged.run('SSO-BLOCK', '天猫', 'SHOP-DEALER', 'BLOCK-1', 'block-1', 1, 'price_missing', JSON.stringify({
            id: 'SSO-BLOCK', platform: '天猫', shopId: 'SHOP-DEALER', shopName: '华东经销商', orderNo: 'BLOCK-1',
            shopTypeSnapshot: 'dealer', settlementMonth: '2026-06', status: 'price_missing', sourceOutboundLineIds: ['OUT-BLOCK']
        }));
        const posted = db.database.prepare(`INSERT INTO posted_sales_lines
       (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json)
       VALUES (?, ?, ?, '2026-06', ?, ?, ?)`);
        await posted.run('PSL-SELF', 'SSO-SELF', 'SU-SKU-A', 1, 'active', JSON.stringify({
            id: 'PSL-SELF', stagedOrderId: 'SSO-SELF', platform: '抖音', shopId: 'SHOP-SELF', shopTypeSnapshot: 'self_operated',
            salesUnitId: 'SU-SKU-A', quantity: 2, sourceAmountCents: 10000, warehouseId: 'WH-A', sourceOutboundLineIds: ['OUT-SELF'], status: 'active'
        }));
        await posted.run('PSL-DEALER', 'SSO-DEALER', 'SU-SKU-B', 1, 'active', JSON.stringify({
            id: 'PSL-DEALER', stagedOrderId: 'SSO-DEALER', platform: '天猫', shopId: 'SHOP-DEALER', shopTypeSnapshot: 'dealer',
            salesUnitId: 'SU-SKU-B', quantity: 3, revenueCents: 4500, unitPriceCents: 1500, warehouseId: 'WH-B', sourceOutboundLineIds: ['OUT-DEALER'], status: 'active'
        }));
        await posted.run('PSL-COMBO', 'SSO-COMBO', 'SU-SKU-COMBO', 1, 'active', JSON.stringify({
            id: 'PSL-COMBO', stagedOrderId: 'SSO-COMBO', platform: '抖音', shopId: 'SHOP-SELF', shopTypeSnapshot: 'self_operated',
            salesUnitId: 'SU-SKU-COMBO', quantity: 1, packageAmountCents: 12000, warehouseId: 'WH-A', sourceOutboundLineIds: ['OUT-COMBO'],
            status: 'active'
        }));
        await posted.run('PSL-OLD', 'SSO-SELF', 'SU-SKU-A', 0, 'superseded', JSON.stringify({
            id: 'PSL-OLD', stagedOrderId: 'SSO-SELF', quantity: 50, sourceAmountCents: 500000, status: 'superseded'
        }));
        await db.database.prepare(`INSERT INTO sales_data_exceptions
      (id, exception_type, order_key, severity, status, data_json)
      VALUES ('SDE-BLOCK', 'dealer_price_missing', '天猫\u001fSHOP-DEALER\u001fblock-1', 'blocking', 'open', ?)`)
            .run(JSON.stringify({ id: 'SDE-BLOCK', orderNo: 'BLOCK-1', missingPrices: [
                { salesUnitId: 'SU-SKU-B', salesUnitCode: 'SKU-B', pricingDate: '2026-06-13' }
            ], sourceOutboundLineIds: ['OUT-BLOCK'], status: 'open' }));
        const refundRecord = db.database.prepare(`INSERT INTO sales_refund_records (id, posted_order_id, status, data_json) VALUES (?, ?, ?, ?)`);
        await refundRecord.run('REF-SELF', 'SSO-SELF', 'confirmed', JSON.stringify({ id: 'REF-SELF', status: 'confirmed' }));
        await refundRecord.run('REF-DEALER', 'SSO-DEALER', 'confirmed', JSON.stringify({ id: 'REF-DEALER', status: 'confirmed' }));
        await refundRecord.run('REF-DRAFT', 'SSO-COMBO', 'draft', JSON.stringify({ id: 'REF-DRAFT', status: 'draft' }));
        const refundLine = db.database.prepare(`INSERT INTO sales_refund_lines (id, refund_record_id, posted_sales_line_id, status, data_json) VALUES (?, ?, ?, 'active', ?)`);
        await refundLine.run('RFL-SELF', 'REF-SELF', 'PSL-SELF', JSON.stringify({ refundAmountCents: 2500, returnedQuantity: 1 }));
        await refundLine.run('RFL-DEALER', 'REF-DEALER', 'PSL-DEALER', JSON.stringify({ refundAmountCents: 1500, returnedQuantity: 0 }));
        await refundLine.run('RFL-DRAFT', 'REF-DRAFT', 'PSL-COMBO', JSON.stringify({ refundAmountCents: 12000, returnedQuantity: 1 }));
    }
    it('calculates gross, confirmed refund, return, and net formulas from active posted versions only', async () => {
        const { app } = await setup();
        const admin = await token(app, 'junyu', 'Admin123321');
        const response = await request(app).get('/api/sales-dashboard-v2/summary')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(response.body.data).toEqual({
            lineCount: 3,
            grossSalesCents: 26500,
            grossQuantity: 6,
            confirmedRefundCents: 4000,
            returnedQuantity: 1,
            netSalesCents: 22500,
            netQuantity: 5
        });
        const self = await request(app).get('/api/sales-dashboard-v2/summary?shopType=self_operated')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(self.body.data).toMatchObject({ grossSalesCents: 22000, grossQuantity: 3, confirmedRefundCents: 2500, netQuantity: 2 });
        const dealer = await request(app).get('/api/sales-dashboard-v2/summary?shopType=dealer')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(dealer.body.data).toMatchObject({ grossSalesCents: 4500, grossQuantity: 3, confirmedRefundCents: 1500, netSalesCents: 3000 });
    });
    it('applies every business filter and returns server-sorted, paged dimensions with masked combination prices', async () => {
        const { app } = await setup();
        const admin = await token(app, 'junyu', 'Admin123321');
        const salesViewer = await activatedToken(app, 'chenbinghong', 'Sales123!');
        const options = await request(app).get('/api/sales-dashboard-v2/filter-options')
            .set('Authorization', `Bearer ${salesViewer}`).expect(200);
        expect(options.body.data).toMatchObject({
            platforms: [{ label: '抖音', value: '抖音' }, { label: '天猫', value: '天猫' }],
            shops: expect.arrayContaining([
                { label: '自营旗舰店', value: 'SHOP-SELF', platform: '抖音' },
                { label: '华东经销商', value: 'SHOP-DEALER', platform: '天猫' }
            ]),
            combinations: [{ label: '早餐组合 · SKU-COMBO', value: 'SKU-COMBO' }]
        });
        expect(options.body.data.salesUnits).toEqual(expect.arrayContaining([
            { label: '山药米饮 · SKU-A', value: 'SKU-A' },
            { label: '鹰嘴豆奶 · SKU-B', value: 'SKU-B' }
        ]));
        expect(options.body.data.warehouses).toEqual(expect.arrayContaining([
            { label: '安徽滁州润佳仓', value: 'WH-A' },
            { label: '湖南郴州景发仓', value: 'WH-B' }
        ]));
        const filterCases = [
            'platform=%E6%8A%96%E9%9F%B3',
            'shopId=SHOP-SELF',
            'shopType=self_operated',
            'sku=SKU-A',
            'combination=SU-SKU-COMBO',
            'warehouse=WH-A',
            'dateFrom=2026-06-12&dateTo=2026-06-12'
        ];
        for (const query of filterCases) {
            const response = await request(app).get(`/api/sales-dashboard-v2/summary?${query}`)
                .set('Authorization', `Bearer ${admin}`).expect(200);
            expect(response.body.data.grossSalesCents).toBeGreaterThan(0);
            expect(response.body.data.grossSalesCents).toBeLessThan(26500);
        }
        const combinationSummary = await request(app)
            .get('/api/sales-dashboard-v2/summary?combination=SU-SKU-COMBO')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(combinationSummary.body.data).toMatchObject({ grossSalesCents: 12000, grossQuantity: 1 });
        const dimensions = await request(app)
            .get('/api/sales-dashboard-v2/dimensions?dimension=sku&sortBy=netSalesCents&sortDirection=desc&page=1&pageSize=2')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(dimensions.body.meta).toMatchObject({ total: 3, page: 1, pageSize: 2 });
        expect(dimensions.body.data.map((row: {
            key: string;
        }) => row.key)).toEqual(['SU-SKU-COMBO', 'SU-SKU-A']);
        const combination = await request(app).get('/api/sales-dashboard-v2/dimensions?dimension=combination')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(combination.body.data).toEqual([
            expect.objectContaining({ key: 'SU-SKU-COMBO', label: '早餐组合', combination: true, unitPriceCents: 12000 })
        ]);
        const masked = await request(app).get('/api/sales-dashboard-v2/dimensions?dimension=combination')
            .set('Authorization', `Bearer ${salesViewer}`).expect(200);
        expect(masked.body.data[0]).toMatchObject({ unitPriceCents: null, unitPriceMasked: true });
    });
    it('returns trend decomposition and visible incomplete-data counts without mixing blocked quantity into totals', async () => {
        const { app, db } = await setup();
        const admin = await token(app, 'junyu', 'Admin123321');
        const trend = await request(app).get('/api/sales-dashboard-v2/trend?granularity=day')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(trend.body.data).toEqual([
            expect.objectContaining({ period: '2026-06-10', grossSalesCents: 10000, confirmedRefundCents: 2500, netSalesCents: 7500, netQuantity: 1 }),
            expect.objectContaining({ period: '2026-06-11', grossSalesCents: 4500, confirmedRefundCents: 1500, netSalesCents: 3000, netQuantity: 3 }),
            expect.objectContaining({ period: '2026-06-12', grossSalesCents: 12000, confirmedRefundCents: 0, netSalesCents: 12000, netQuantity: 1 })
        ]);
        const quality = await request(app).get('/api/sales-dashboard-v2/data-quality')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(quality.body.data).toEqual({
            missingPriceOrders: 1,
            missingPriceSkus: 1,
            blockingOrders: 1,
            fallbackDateOrders: 1,
            excludedGrossQuantity: 9
        });
        await db.database.prepare(`INSERT INTO sales_data_exceptions
      (id, exception_type, order_key, severity, status, data_json)
      VALUES ('SDE-COMBO', 'source_conflict', '抖音\u001fSHOP-SELF\u001fcombo-1', 'blocking', 'open', ?)`)
            .run(JSON.stringify({ id: 'SDE-COMBO', sourceOutboundLineIds: ['OUT-COMBO'], status: 'open' }));
        const combinationQuality = await request(app)
            .get('/api/sales-dashboard-v2/data-quality?combination=SU-SKU-COMBO')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(combinationQuality.body.data).toMatchObject({ blockingOrders: 1, excludedGrossQuantity: 1 });
    });
});
