import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveAuditActionPage } from '../src/auth/pagePermissionMap.js';
import { createApp } from '../src/app.js';
import { archiveDealerPriceVersion, createDealerPriceVersion, listDealerPrices, resolveDealerPrice } from '../src/workflows/salesData/dealerPrices.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('dealer SKU price versions', () => {
    type TestApp = Awaited<ReturnType<typeof createApp>>;
    const apps: TestApp[] = [];
    const dirs: string[] = [];
    afterEach(async () => {
        await Promise.all(apps.splice(0).map(async (app) => app.locals.stagingDatabase?.close()));
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true });
    });
    async function appForTest(futureWriteApisEnabled = true) {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-dealer-prices-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        apps.push(app);
        return app;
    }
    async function seedCatalog(app: TestApp, input: {
        shopId?: string;
        shopType?: string;
        salesUnitId?: string;
        salesUnitStatus?: string;
    } = {}) {
        const shopId = input.shopId ?? 'SHOP-DEALER';
        const salesUnitId = input.salesUnitId ?? 'SU-DEALER-01';
        const productId = `P-${salesUnitId}`;
        const shop = {
            id: shopId,
            shopCode: shopId,
            channel: 'manual',
            category: input.shopType === 'self_operated' ? '自营' : '渠道',
            platform: '经销商渠道',
            shop: `${shopId} 店铺`,
            shopType: input.shopType ?? 'dealer',
            status: '启用'
        };
        const product = { productId, productCode: productId, productName: `${salesUnitId} 产品`, name: `${salesUnitId} 产品`, status: '启用' };
        const salesUnit = { salesUnitId, salesUnitCode: salesUnitId, name: `${salesUnitId} 商品`, status: input.salesUnitStatus ?? '启用' };
        const db = app.locals.stagingDatabase.database;
        await db.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(shopId, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
        await db.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run(productId, productId, product.name, '启用', JSON.stringify(product));
        await db.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run(salesUnitId, productId, salesUnitId, salesUnit.status, JSON.stringify(salesUnit));
        return { shopId, salesUnitId };
    }
    function basePrice(shopId: string, salesUnitId: string, effectiveFrom: string, effectiveTo: string | null, priceCents = 4240) {
        return { shopId, salesUnitId, priceCents, effectiveFrom, effectiveTo, reason: '经销商协议价格' };
    }
    async function tokenFor(app: TestApp, loginAccount: string, password: string, nextPassword?: string) {
        const initial = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
        if (!nextPassword)
            return initial.body.data.token as string;
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial.body.data.token as string}`)
            .send({ currentPassword: password, newPassword: nextPassword })
            .expect(200);
        return (await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200)).body.data.token as string;
    }
    async function setRolePermissions(app: TestApp, roleId: string, permissions: string[]) {
        const row = await app.locals.stagingDatabase.database.prepare('SELECT data_json FROM roles WHERE id = ?').get(roleId) as { data_json: string };
        const role = JSON.parse(row.data_json) as Record<string, unknown>;
        await app.locals.stagingDatabase.database.prepare('UPDATE roles SET permissions_json = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run(JSON.stringify(permissions), JSON.stringify({ ...role, permissions }), roleId);
    }
    async function dealerPriceManagerToken(app: TestApp, nextPassword: string) {
        await setRolePermissions(app, 'sales_assistant', ['salesData.view', 'salesUnit.view', 'dealerPrice.manage']);
        return await tokenFor(app, 'wangjiaojiao', 'Demo123!', nextPassword);
    }
    it('rejects overlapping active ranges and resolves left-closed right-open intervals exactly', async () => {
        const app = await appForTest();
        const { shopId, salesUnitId } = await seedCatalog(app);
        const db = app.locals.stagingDatabase;
        const actor = { id: 'U-SA-01', name: '王娇娇' };
        await createDealerPriceVersion(db, basePrice(shopId, salesUnitId, '2026-06-01', '2026-07-01'), actor);
        await expect(createDealerPriceVersion(db, basePrice(shopId, salesUnitId, '2026-06-15', null), actor)).rejects.toThrow('DEALER_PRICE_RANGE_CONFLICT');
        await createDealerPriceVersion(db, basePrice(shopId, salesUnitId, '2026-07-01', null, 4490), actor);
        expect((await resolveDealerPrice(db, shopId, salesUnitId, '2026-06-30'))?.priceCents).toBe(4240);
        expect((await resolveDealerPrice(db, shopId, salesUnitId, '2026-07-01'))?.priceCents).toBe(4490);
    });
    it('validates dealer shops, active formal sales units, exact positive cents, and valid dates', async () => {
        const app = await appForTest();
        const dealer = await seedCatalog(app);
        const self = await seedCatalog(app, { shopId: 'SHOP-SELF', shopType: 'self_operated', salesUnitId: 'SU-SELF' });
        const paused = await seedCatalog(app, { shopId: 'SHOP-DEALER-PAUSED', salesUnitId: 'SU-PAUSED', salesUnitStatus: '停用' });
        const actor = { id: 'U-SA-01', name: '王娇娇' };
        await expect(createDealerPriceVersion(app.locals.stagingDatabase, basePrice(self.shopId, self.salesUnitId, '2026-06-01', null), actor)).rejects.toThrow('DEALER_PRICE_SHOP_NOT_DEALER');
        await expect(createDealerPriceVersion(app.locals.stagingDatabase, basePrice(paused.shopId, paused.salesUnitId, '2026-06-01', null), actor)).rejects.toThrow('DEALER_PRICE_SALES_UNIT_INACTIVE');
        await expect(createDealerPriceVersion(app.locals.stagingDatabase, basePrice(dealer.shopId, dealer.salesUnitId, '2026-06-01', null, 42.4), actor)).rejects.toThrow('DEALER_PRICE_INVALID_CENTS');
        await expect(createDealerPriceVersion(app.locals.stagingDatabase, basePrice(dealer.shopId, dealer.salesUnitId, '2026-07-01', '2026-07-01'), actor)).rejects.toThrow('DEALER_PRICE_INVALID_RANGE');
    });
    it('archives without deleting history, assigns monotonic versions, and audits both writes', async () => {
        const app = await appForTest();
        const { shopId, salesUnitId } = await seedCatalog(app);
        const actor = { id: 'U-SA-01', name: '王娇娇' };
        const first = await createDealerPriceVersion(app.locals.stagingDatabase, basePrice(shopId, salesUnitId, '2026-06-01', null), actor);
        const archived = await archiveDealerPriceVersion(app.locals.stagingDatabase, first.id, '协议终止', actor);
        const second = await createDealerPriceVersion(app.locals.stagingDatabase, basePrice(shopId, salesUnitId, '2026-07-01', null, 4490), actor);
        expect(archived).toMatchObject({ id: first.id, status: 'archived', priceCents: 4240, archiveReason: '协议终止' });
        expect(second.version).toBe(2);
        expect(await listDealerPrices(app.locals.stagingDatabase, shopId)).toEqual([
            expect.objectContaining({ id: second.id, version: 2, status: 'active' }),
            expect.objectContaining({ id: first.id, version: 1, status: 'archived' })
        ]);
        expect((await app.locals.stagingDatabase.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action IN ('新增经销商价格版本', '归档经销商价格版本')").get() as {
            count: number;
        }).count).toBe(3);
        expect(resolveAuditActionPage('新增经销商价格版本')).toEqual({ pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' });
    });
    it('rolls back the price write when its audit insert fails', async () => {
        const app = await appForTest();
        const { shopId, salesUnitId } = await seedCatalog(app);
        await app.locals.stagingDatabase.database.exec(`
          CREATE FUNCTION fail_dealer_price_audit_fn() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF NEW.action = '新增经销商价格版本' THEN RAISE EXCEPTION 'forced dealer price audit failure'; END IF; RETURN NEW; END; $$;
          CREATE TRIGGER fail_dealer_price_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_dealer_price_audit_fn();
        `);
        await expect(createDealerPriceVersion(app.locals.stagingDatabase, basePrice(shopId, salesUnitId, '2026-06-01', null), { id: 'U-SA-01', name: '王娇娇' })).rejects.toThrow('forced dealer price audit failure');
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM dealer_price_versions').get() as {
            count: number;
        }).count).toBe(0);
    });
    it('lets sales assistant and system admin write, rejects unauthorized roles, masks prices without sensitive access, and honors the future-write gate', async () => {
        const app = await appForTest();
        const { shopId, salesUnitId } = await seedCatalog(app);
        const salesAssistant = await dealerPriceManagerToken(app, 'DealerPrice123!');
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const supplyChain = await tokenFor(app, 'liuxiaoyang', 'Demo123!', 'DealerSupply123!');
        await setRolePermissions(app, 'supervisor', ['salesData.view', 'quote.view', 'quote.field.view']);
        const supervisor = await tokenFor(app, 'liangpan', 'Demo123!', 'DealerSupervisor123!');
        await request(app)
            .post(`/api/platform-shops/${shopId}/dealer-prices`)
            .set('Authorization', `Bearer ${supplyChain}`)
            .send(basePrice(shopId, salesUnitId, '2026-06-01', null))
            .expect(403);
        const created = await request(app)
            .post(`/api/platform-shops/${shopId}/dealer-prices`)
            .set('Authorization', `Bearer ${salesAssistant}`)
            .send({ salesUnitId, priceCents: 4240, effectiveFrom: '2026-06-01', reason: '签约价' })
            .expect(201);
        expect(created.body.data).toMatchObject({ shopId, salesUnitId, priceCents: 4240, version: 1 });
        const eligibleSalesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${salesAssistant}`).expect(200);
        expect(eligibleSalesUnits.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ salesUnitId })]));
        const masked = await request(app).get(`/api/platform-shops/${shopId}/dealer-prices`).set('Authorization', `Bearer ${salesAssistant}`).expect(200);
        expect(masked.body.data[0].priceCents).toBe(4240);
        const sensitiveReader = await request(app).get(`/api/platform-shops/${shopId}/dealer-prices`).set('Authorization', `Bearer ${supervisor}`).expect(200);
        expect(sensitiveReader.body.data[0].priceCents).toBe(4240);
        const salesRoleRow = await app.locals.stagingDatabase.database.prepare('SELECT data_json FROM roles WHERE id = ?').get('sales') as {
            data_json: string;
        };
        const salesRole = (typeof salesRoleRow.data_json === 'string' ? JSON.parse(salesRoleRow.data_json) : salesRoleRow.data_json) as Record<string, unknown>;
        await app.locals.stagingDatabase.database.prepare('UPDATE roles SET permissions_json = ?, data_json = ? WHERE id = ?')
            .run(JSON.stringify(['salesData.view']), JSON.stringify({ ...salesRole, permissions: ['salesData.view'] }), 'sales');
        const readOnly = await tokenFor(app, 'chenbinghong', 'Demo123!', 'DealerReadonly123!');
        const redacted = await request(app).get(`/api/platform-shops/${shopId}/dealer-prices`).set('Authorization', `Bearer ${readOnly}`).expect(200);
        expect(redacted.body.data[0]).toMatchObject({ shopId, salesUnitId, priceCents: null, priceMasked: true });
        await request(app)
            .post(`/api/dealer-prices/${created.body.data.id as string}/archive`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ reason: '管理员归档' })
            .expect(200);
        const gated = await appForTest(false);
        const gatedCatalog = await seedCatalog(gated);
        const gatedAdmin = await tokenFor(gated, 'junyu', 'Admin123321');
        const blocked = await request(gated)
            .post(`/api/platform-shops/${gatedCatalog.shopId}/dealer-prices`)
            .set('Authorization', `Bearer ${gatedAdmin}`)
            .send({ salesUnitId: gatedCatalog.salesUnitId, priceCents: 4240, effectiveFrom: '2026-06-01', reason: '不应写入' })
            .expect(404);
        expect(blocked.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
    });
});
