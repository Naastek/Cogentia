import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { createDealerPriceVersion } from '../src/workflows/salesData/dealerPrices.js';
import { checkPlatformOrderImport, confirmPlatformOrderImport, getPlatformOrder } from '../src/workflows/salesData/platformOrders.js';
import { listSalesReconciliationHistory, reaggregateAffectedOrders, reconcileOutboundBatch, reconcilePlatformOrderBatch, reconcileSalesOrder, type SalesOrderKey } from '../src/workflows/salesData/reconciliation.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
function jsonRecord(value: unknown) {
    return (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>;
}
const actor = { id: 'U-SA-01', name: '王娇娇' };
describe('dealer sales reconciliation', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    async function activatedToken(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, nextPassword: string) {
        const initial = await request(app).post('/api/auth/login').send({ loginAccount, password: 'Demo123!' }).expect(200);
        await request(app).post('/api/auth/password')
            .set('Authorization', `Bearer ${initial.body.data.token as string}`)
            .send({ currentPassword: 'Demo123!', newPassword: nextPassword }).expect(200);
        const active = await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200);
        return active.body.data.token as string;
    }
    afterEach(async () => {
        for (const app of apps.splice(0))
            await app.locals.stagingDatabase?.close();
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true });
    });
    async function database() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-dealer-sales-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled: true });
        apps.push(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare('INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)')
            .run('WH-A', '安徽滁州润佳仓', '启用', '{}');
        const shop = { id: 'SHOP-DEALER', channel: '经销', platform: '线下经销', shop: '华东经销商', shopType: 'dealer', status: '启用' };
        await db.database.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
        await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('P-1', 'P-1', '经销商品', '启用', '{}');
        for (const salesUnitId of ['SU-1', 'SU-2']) {
            await db.database.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
                .run(salesUnitId, 'P-1', salesUnitId, '启用', JSON.stringify({ id: salesUnitId, name: salesUnitId }));
        }
        return { app, db };
    }
    async function addPrice(db: StagingDatabase, salesUnitId: string, priceCents: number, effectiveFrom = '2026-06-01') {
        const id = `DP-${randomUUID()}`;
        const createdAt = new Date().toISOString();
        const record = {
            id, shopId: 'SHOP-DEALER', salesUnitId, salesUnitCode: salesUnitId, salesUnitName: salesUnitId,
            priceCents, effectiveFrom, effectiveTo: null, status: 'active', version: 1, reason: '测试价格',
            createdAt, createdBy: actor.name
        };
        await db.database.prepare(`INSERT INTO dealer_price_versions
       (id, shop_id, sales_unit_id, effective_from, effective_to, version_no, status, data_json, created_at, updated_at)
       VALUES (?, 'SHOP-DEALER', ?, ?, NULL, 1, 'active', ?, ?, ?)`).run(id, salesUnitId, effectiveFrom, JSON.stringify(record), createdAt, createdAt);
        return id;
    }
    async function addPlatform(db: StagingDatabase, orderNo: string, amountCents: number, paidDate = '2026-06-10') {
        const id = `PO-${randomUUID()}`;
        await db.database.prepare('INSERT INTO platform_orders (id, platform, shop_id, order_no, source_version, status, data_json) VALUES (?, ?, ?, ?, 1, ?, ?)').run(id, '线下经销', 'SHOP-DEALER', orderNo, 'active', JSON.stringify({
            id, platform: '线下经销', shopId: 'SHOP-DEALER', orderNo, paidDate, settlementMonth: paidDate.slice(0, 7),
            amountField: '买家实付', amountCents, sourceVersion: 1, status: 'active'
        }));
    }
    async function addOutbound(db: StagingDatabase, input: {
        batchId: string;
        orderNo: string;
        salesUnitId: string;
        quantity: number;
        outboundDate?: string;
        sourceAmountCents: number;
        expressNo?: string;
    }) {
        const id = `OBL-${randomUUID()}`;
        await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
       (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
       VALUES (?, 'WH-A', 'dealer.xlsx', 'runjia_chuzhou', 'confirmed', 1, '{}', '{}') ON CONFLICT (id) DO NOTHING`).run(input.batchId);
        await db.database.prepare(`INSERT INTO warehouse_outbound_lines
       (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name,
        quantity, outbound_date, paid_date, order_no, express_no, status, data_json)
       VALUES (?, ?, 'WH-A', 'SHOP-DEALER', ?, '华东经销商', ?, '经销商品', ?, ?, NULL, ?, ?, 'active', ?)`).run(id, input.batchId, input.salesUnitId, input.salesUnitId, input.quantity, input.outboundDate ?? '2026-06-12', input.orderNo, input.expressNo ?? `EXP-${input.orderNo}`, JSON.stringify({ sourceAmountCents: input.sourceAmountCents, sourceAmountField: '货品成交总价', amountGranularity: 'line' }));
        return id;
    }
    const key = (orderNo: string): SalesOrderKey => ({ platform: '线下经销', shopId: 'SHOP-DEALER', orderNo });
    it.each([0, 9999])('uses dealer prices as authority when warehouse reference amount is %s', async (warehouseReferenceCents) => {
        const { db } = await database();
        const priceId = await addPrice(db, 'SU-1', 4250);
        await addPlatform(db, 'DEALER-AUTHORITY', 1, '2026-06-10');
        await addOutbound(db, { batchId: 'OBI-AUTHORITY', orderNo: 'DEALER-AUTHORITY', salesUnitId: 'SU-1', quantity: 2, sourceAmountCents: warehouseReferenceCents });
        const result = await reconcileSalesOrder(db, key('DEALER-AUTHORITY'), actor);
        expect(result).toMatchObject({
            status: 'posted', dealerRevenueCents: 8500, platformAmountCents: 1,
            warehouseAmountCents: warehouseReferenceCents, pricingDate: '2026-06-10', pricingDateSource: 'platform_payment_date'
        });
        expect((await listSalesReconciliationHistory(db, true)).filter((row) => row.orderNo === 'DEALER-AUTHORITY').map((row) => row.status))
            .toEqual(['posted', 'ready', 'reference_amount_warning']);
        const posted = await db.database.prepare('SELECT data_json FROM posted_sales_lines').get() as {
            data_json: string;
        };
        expect(jsonRecord(posted.data_json)).toMatchObject({
            shopTypeSnapshot: 'dealer', unitPriceCents: 4250, priceVersionId: priceId,
            pricingDate: '2026-06-10', pricingDateSource: 'platform_payment_date', quantity: 2, revenueCents: 8500
        });
    });
    it('uses one order-level earliest outbound date when the platform payment date is missing', async () => {
        const { db } = await database();
        await addPrice(db, 'SU-1', 1000, '2026-06-01');
        await addPrice(db, 'SU-2', 2500, '2026-06-01');
        await addOutbound(db, { batchId: 'OBI-FALLBACK', orderNo: 'DEALER-FALLBACK', salesUnitId: 'SU-1', quantity: 1, outboundDate: '2026-06-18', sourceAmountCents: 0, expressNo: 'EXP-1' });
        await addOutbound(db, { batchId: 'OBI-FALLBACK', orderNo: 'DEALER-FALLBACK', salesUnitId: 'SU-2', quantity: 2, outboundDate: '2026-06-15', sourceAmountCents: 0, expressNo: 'EXP-2' });
        expect(await reconcileSalesOrder(db, key('DEALER-FALLBACK'), actor)).toMatchObject({
            status: 'posted', pricingDate: '2026-06-15', pricingDateSource: 'earliest_outbound_date', dealerRevenueCents: 6000
        });
        const lines = (await db.database.prepare('SELECT data_json FROM posted_sales_lines ORDER BY sales_unit_id').all()).map((row) => jsonRecord((row as {
            data_json: string;
        }).data_json));
        expect(lines).toHaveLength(2);
        expect(new Set(lines.map((line) => line.pricingDate))).toEqual(new Set(['2026-06-15']));
        expect(new Set(lines.map((line) => line.pricingDateSource))).toEqual(new Set(['earliest_outbound_date']));
    });
    it.each([1.5, Number.MAX_SAFE_INTEGER])('rejects unsafe dealer quantity multiplication atomically for quantity %s', async (quantity) => {
        const { db } = await database();
        await addPrice(db, 'SU-1', 9900);
        await addOutbound(db, { batchId: 'OBI-UNSAFE', orderNo: 'DEALER-UNSAFE', salesUnitId: 'SU-1', quantity, sourceAmountCents: 0 });
        expect(await reconcileSalesOrder(db, key('DEALER-UNSAFE'), actor)).toMatchObject({ status: 'identity_conflict', postedLineCount: 0 });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 0 });
    });
    it('quarantines an entire order for one missing SKU while another order in the batch posts', async () => {
        const { db } = await database();
        await addPrice(db, 'SU-1', 1000);
        await addOutbound(db, { batchId: 'OBI-MIXED', orderNo: 'ORDER-MISSING', salesUnitId: 'SU-1', quantity: 1, sourceAmountCents: 1000, expressNo: 'EXP-M-1' });
        await addOutbound(db, { batchId: 'OBI-MIXED', orderNo: 'ORDER-MISSING', salesUnitId: 'SU-2', quantity: 1, sourceAmountCents: 2000, expressNo: 'EXP-M-2' });
        await addOutbound(db, { batchId: 'OBI-MIXED', orderNo: 'ORDER-CLEAN', salesUnitId: 'SU-1', quantity: 3, sourceAmountCents: 1, expressNo: 'EXP-C' });
        const result = await reconcileOutboundBatch(db, 'OBI-MIXED', actor);
        expect(result.map((row) => ({ orderNo: row.orderNo, status: row.status }))).toEqual([
            { orderNo: 'ORDER-CLEAN', status: 'posted' },
            { orderNo: 'ORDER-MISSING', status: 'price_missing' }
        ]);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 1 });
        const exception = await db.database.prepare("SELECT status, data_json FROM sales_data_exceptions WHERE exception_type = 'dealer_price_missing'").get() as {
            status: string;
            data_json: string;
        };
        expect(exception.status).toBe('open');
        expect(jsonRecord(exception.data_json)).toMatchObject({
            shopId: 'SHOP-DEALER', shopName: '华东经销商', orderNo: 'ORDER-MISSING', pricingDate: '2026-06-12',
            missingPrices: [{ salesUnitId: 'SU-2', salesUnitCode: 'SU-2', pricingDate: '2026-06-12' }]
        });
        expect((await listSalesReconciliationHistory(db, true)).find((row) => row.orderNo === 'ORDER-MISSING')).toMatchObject({
            status: 'price_missing', missingPrices: [{ salesUnitId: 'SU-2', salesUnitCode: 'SU-2', pricingDate: '2026-06-12' }]
        });
    });
    it('automatically re-reconciles price-missing orders after a price is created', async () => {
        const { db } = await database();
        await addOutbound(db, { batchId: 'OBI-RETRY', orderNo: 'ORDER-RETRY', salesUnitId: 'SU-2', quantity: 2, sourceAmountCents: 0 });
        expect((await reconcileSalesOrder(db, key('ORDER-RETRY'), actor)).status).toBe('price_missing');
        const price = await createDealerPriceVersion(db, {
            shopId: 'SHOP-DEALER', salesUnitId: 'SU-2', priceCents: 3300, effectiveFrom: '2026-06-01', reason: '补齐缺失价格'
        }, actor);
        expect(price.priceCents).toBe(3300);
        expect(await reconcileSalesOrder(db, key('ORDER-RETRY'), actor)).toMatchObject({ status: 'posted', dealerRevenueCents: 6600 });
        expect(await db.database.prepare("SELECT status FROM sales_data_exceptions WHERE exception_type = 'dealer_price_missing'").get()).toEqual({ status: 'resolved' });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 1 });
    });
    it('keeps a pending platform source change separate and preserves the original dealer posting idempotently', async () => {
        const { db } = await database();
        const junePrice = await createDealerPriceVersion(db, {
            shopId: 'SHOP-DEALER', salesUnitId: 'SU-1', priceCents: 1000,
            effectiveFrom: '2026-06-01', effectiveTo: '2026-07-01', reason: '六月价格'
        }, actor);
        await createDealerPriceVersion(db, {
            shopId: 'SHOP-DEALER', salesUnitId: 'SU-1', priceCents: 2000,
            effectiveFrom: '2026-07-01', reason: '七月价格'
        }, actor);
        await addPlatform(db, 'ORDER-PENDING-SOURCE', 1000, '2026-06-10');
        await addOutbound(db, { batchId: 'OBI-PENDING-SOURCE', orderNo: 'ORDER-PENDING-SOURCE', salesUnitId: 'SU-1', quantity: 1, sourceAmountCents: 1000 });
        const initial = await reconcileSalesOrder(db, key('ORDER-PENDING-SOURCE'), actor);
        expect(initial).toMatchObject({ status: 'posted', dealerRevenueCents: 1000, pricingDate: '2026-06-10', version: 2 });
        const checked = await checkPlatformOrderImport(db, [{
                rowNo: 2, '平台订单号': 'ORDER-PENDING-SOURCE', '付款时间': '2026-07-10', '买家实付': '20.00'
            }], {
            platform: '线下经销', shopId: 'SHOP-DEALER', settlementMonth: '2026-07', amountField: '买家实付'
        }, actor, '七月变更.xlsx');
        const confirmed = await confirmPlatformOrderImport(db, checked.batchId, actor);
        expect(confirmed.rows[0]?.changeType).toBe('source_change');
        expect(await getPlatformOrder(db, key('ORDER-PENDING-SOURCE'), true)).toMatchObject({
            status: 'source_change_pending', paidDate: '2026-07-10', amountCents: 2000
        });
        const firstRetry = await reconcilePlatformOrderBatch(db, {
            platform: '线下经销', shopId: 'SHOP-DEALER', orderNos: ['ORDER-PENDING-SOURCE']
        }, actor);
        const secondRetry = await reconcilePlatformOrderBatch(db, {
            platform: '线下经销', shopId: 'SHOP-DEALER', orderNos: ['ORDER-PENDING-SOURCE']
        }, actor);
        expect(firstRetry).toEqual([initial]);
        expect(secondRetry).toEqual([initial]);
        expect(await db.database.prepare('SELECT version_no, status FROM staged_sales_orders WHERE order_no = ? ORDER BY version_no').all('ORDER-PENDING-SOURCE')).toEqual([
            { version_no: 1, status: 'ready' }, { version_no: 2, status: 'posted' }
        ]);
        const activeLines = (await db.database.prepare("SELECT data_json FROM posted_sales_lines WHERE status = 'active'").all()).map((row) => jsonRecord((row as {
            data_json: string;
        }).data_json));
        expect(activeLines).toHaveLength(1);
        expect(activeLines[0]).toMatchObject({ unitPriceCents: 1000, priceVersionId: junePrice.id, pricingDate: '2026-06-10', revenueCents: 1000 });
    });
    it('protects an immutable posted dealer snapshot after the mutable shop type changes', async () => {
        const { db } = await database();
        const priceId = await addPrice(db, 'SU-1', 1800);
        await addPlatform(db, 'ORDER-SHOP-TYPE-CHANGED', 1800, '2026-06-10');
        await addOutbound(db, {
            batchId: 'OBI-SHOP-TYPE-CHANGED', orderNo: 'ORDER-SHOP-TYPE-CHANGED', salesUnitId: 'SU-1', quantity: 1,
            sourceAmountCents: 1800, expressNo: 'EXP-ORIGINAL'
        });
        const initial = await reconcileSalesOrder(db, key('ORDER-SHOP-TYPE-CHANGED'), actor);
        expect(initial).toMatchObject({ status: 'posted', version: 2, dealerRevenueCents: 1800, pricingDate: '2026-06-10' });
        const shopRow = await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ?').get('SHOP-DEALER') as {
            data_json: string;
        };
        await db.database.prepare('UPDATE platform_shops SET data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run(JSON.stringify({ ...jsonRecord(shopRow.data_json), shopType: 'self_operated' }), 'SHOP-DEALER');
        await addOutbound(db, {
            batchId: 'OBI-SHOP-TYPE-CHANGED-2', orderNo: 'ORDER-SHOP-TYPE-CHANGED', salesUnitId: 'SU-1', quantity: 1,
            sourceAmountCents: 1, expressNo: 'EXP-LATER'
        });
        expect(await reconcileSalesOrder(db, key('ORDER-SHOP-TYPE-CHANGED'), actor)).toEqual(initial);
        expect(await db.database.prepare('SELECT version_no, status FROM staged_sales_orders WHERE order_no = ? ORDER BY version_no').all('ORDER-SHOP-TYPE-CHANGED')).toEqual([
            { version_no: 1, status: 'ready' }, { version_no: 2, status: 'posted' }
        ]);
        const activeLines = (await db.database.prepare("SELECT data_json FROM posted_sales_lines WHERE status = 'active' AND staged_order_id = ?")
            .all(initial.id)).map((row) => jsonRecord((row as {
            data_json: string;
        }).data_json));
        expect(activeLines).toHaveLength(1);
        expect(activeLines[0]).toMatchObject({
            shopTypeSnapshot: 'dealer', unitPriceCents: 1800, priceVersionId: priceId,
            pricingDate: '2026-06-10', pricingDateSource: 'platform_payment_date', revenueCents: 1800
        });
    });
    it('preserves the original dealer price snapshot when a late outbound line is reaggregated', async () => {
        const { db } = await database();
        const originalPriceId = await addPrice(db, 'SU-1', 1000);
        await addPlatform(db, 'ORDER-DEALER-LATE', 3000, '2026-06-10');
        const originalLineId = await addOutbound(db, {
            batchId: 'OBI-DEALER-INITIAL', orderNo: 'ORDER-DEALER-LATE', salesUnitId: 'SU-1', quantity: 1,
            sourceAmountCents: 1000, expressNo: 'EXP-INITIAL'
        });
        expect(await reconcileSalesOrder(db, key('ORDER-DEALER-LATE'), actor)).toMatchObject({ status: 'posted', dealerRevenueCents: 1000 });
        await db.database.prepare("UPDATE dealer_price_versions SET status = 'archived' WHERE id = ?").run(originalPriceId);
        const laterPriceId = await addPrice(db, 'SU-1', 2000);
        const lateLineId = await addOutbound(db, {
            batchId: 'OBI-DEALER-LATE', orderNo: 'ORDER-DEALER-LATE', salesUnitId: 'SU-1', quantity: 1,
            sourceAmountCents: 2000, expressNo: 'EXP-LATE'
        });
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-DEALER-LATE' }, actor))[0]).toMatchObject({
            status: 'posted', dealerRevenueCents: 3000
        });
        const active = (await db.database.prepare("SELECT data_json FROM posted_sales_lines WHERE status = 'active' ORDER BY id").all()).map((row) => jsonRecord((row as {
            data_json: string;
        }).data_json));
        expect(active).toEqual(expect.arrayContaining([
            expect.objectContaining({ sourceOutboundLineId: originalLineId, unitPriceCents: 1000, priceVersionId: originalPriceId }),
            expect.objectContaining({ sourceOutboundLineId: lateLineId, unitPriceCents: 2000, priceVersionId: laterPriceId })
        ]));
    });
    it('quarantines all active dealer lines when a late SKU has no price and rebuilds after pricing', async () => {
        const { db } = await database();
        await addPrice(db, 'SU-1', 1000);
        await addPlatform(db, 'ORDER-DEALER-LATE-MISSING', 3000, '2026-06-10');
        await addOutbound(db, {
            batchId: 'OBI-DEALER-CLEAN', orderNo: 'ORDER-DEALER-LATE-MISSING', salesUnitId: 'SU-1', quantity: 1,
            sourceAmountCents: 1000, expressNo: 'EXP-CLEAN'
        });
        expect((await reconcileSalesOrder(db, key('ORDER-DEALER-LATE-MISSING'), actor)).status).toBe('posted');
        await addOutbound(db, {
            batchId: 'OBI-DEALER-MISSING', orderNo: 'ORDER-DEALER-LATE-MISSING', salesUnitId: 'SU-2', quantity: 1,
            sourceAmountCents: 2000, expressNo: 'EXP-MISSING'
        });
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-DEALER-MISSING' }, actor))[0]).toMatchObject({
            status: 'price_missing', postedLineCount: 0
        });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM posted_sales_lines WHERE status = 'active'").get()).toEqual({ count: 0 });
        await addPrice(db, 'SU-2', 2000);
        expect((await reaggregateAffectedOrders(db, { type: 'orders', keys: [key('ORDER-DEALER-LATE-MISSING')] }, actor))[0]).toMatchObject({
            status: 'posted', dealerRevenueCents: 3000, postedLineCount: 2
        });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM posted_sales_lines WHERE status = 'active'").get()).toEqual({ count: 2 });
    });
    it('keeps a locked dealer price-missing stage unchanged when the missing price is later added', async () => {
        const { db } = await database();
        await addOutbound(db, {
            batchId: 'OBI-DEALER-LOCKED-MISSING', orderNo: 'ORDER-DEALER-LOCKED-MISSING', salesUnitId: 'SU-2', quantity: 1,
            sourceAmountCents: 2000, expressNo: 'EXP-MISSING'
        });
        const staged = await reconcileSalesOrder(db, key('ORDER-DEALER-LOCKED-MISSING'), actor);
        expect(staged).toMatchObject({ status: 'price_missing', version: 1, settlementMonth: '2026-06' });
        const before = await db.database.prepare('SELECT id, version_no, status, data_json FROM staged_sales_orders WHERE order_no = ?').all('ORDER-DEALER-LOCKED-MISSING');
        await db.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
       VALUES ('MC-DEALER-LOCKED-MISSING', '2026-06', 1, 'locked', '{}', '{}')`).run();
        await addPrice(db, 'SU-2', 2000);
        expect((await reaggregateAffectedOrders(db, { type: 'orders', keys: [key('ORDER-DEALER-LOCKED-MISSING')] }, actor))[0]).toMatchObject({
            id: staged.id, status: 'price_missing', historicalAdjustmentPending: true
        });
        expect(await db.database.prepare('SELECT id, version_no, status, data_json FROM staged_sales_orders WHERE order_no = ?').all('ORDER-DEALER-LOCKED-MISSING')).toEqual(before);
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM posted_sales_lines WHERE status = 'active'").get()).toEqual({ count: 0 });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM sales_historical_source_adjustments WHERE status = 'pending_review'").get()).toEqual({ count: 1 });
    });
    it('requires the server future-write gate and salesData.import for manual recalculation', async () => {
        const { app, db } = await database();
        await seedDefaultTestUsers(db);
        await addOutbound(db, { batchId: 'OBI-API', orderNo: 'ORDER-API', salesUnitId: 'SU-1', quantity: 1, sourceAmountCents: 0 });
        await reconcileSalesOrder(db, key('ORDER-API'), actor);
        const token = await activatedToken(app, 'wangjiaojiao', 'DealerRetry123!');
        const response = await request(app).post('/api/sales-data/reconciliation/recalculate')
            .set('Authorization', `Bearer ${token}`)
            .send(key('ORDER-API')).expect(200);
        expect(response.body.data).toMatchObject({ orderNo: 'ORDER-API', status: 'price_missing' });
        expect(response.body.data).toMatchObject({ platformAmountCents: null, warehouseAmountCents: null, dealerRevenueCents: null, amountMasked: true });
        const audit = await db.database.prepare("SELECT action, data_json FROM audit_logs WHERE action = '重新计算经销商销售订单'").all() as Array<{
            action: string;
            data_json: string;
        }>;
        expect(audit).toHaveLength(1);
        expect(jsonRecord(audit[0]!.data_json)).toMatchObject({ shopId: 'SHOP-DEALER', orderNo: 'ORDER-API', status: 'price_missing' });
        expect(JSON.stringify(audit[0]!.data_json)).not.toMatch(/amount|revenue|unitPrice|cents/i);
        const readOnlyToken = await activatedToken(app, 'liuxiaoyang', 'DealerRetrySupply123!');
        await request(app).post('/api/sales-data/reconciliation/recalculate')
            .set('Authorization', `Bearer ${readOnlyToken}`).send(key('ORDER-API')).expect(403);
        const gatedDir = mkdtempSync(join(tmpdir(), 'rbos-dealer-sales-gate-'));
        dirs.push(gatedDir);
        const gatedApp = await createApp({ databaseUrl: await testDatabaseUrl(join(gatedDir, 'staging.sqlite')), futureWriteApisEnabled: false });
        apps.push(gatedApp);
        const gatedDb = gatedApp.locals.stagingDatabase as StagingDatabase;
        await seedDefaultTestUsers(gatedDb);
        const gatedToken = await activatedToken(gatedApp, 'wangjiaojiao', 'DealerRetryGate123!');
        await request(gatedApp).post('/api/sales-data/reconciliation/recalculate')
            .set('Authorization', `Bearer ${gatedToken}`).send(key('ORDER-API')).expect(404);
    });
    it('rejects manual recalculation outside an existing latest dealer price-missing order without staging or audit pollution', async () => {
        const { app, db } = await database();
        await seedDefaultTestUsers(db);
        const token = await activatedToken(app, 'wangjiaojiao', 'DealerRetryScope123!');
        const initialStageCount = async () => (await db.database.prepare('SELECT COUNT(*) AS count FROM staged_sales_orders').get() as {
            count: number;
        }).count;
        const initialAuditCount = async () => (await db.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '重新计算经销商销售订单'").get() as {
            count: number;
        }).count;
        await request(app).post('/api/sales-data/reconciliation/recalculate')
            .set('Authorization', `Bearer ${token}`).send(key('DOES-NOT-EXIST')).expect(404);
        expect(await initialStageCount()).toBe(0);
        expect(await initialAuditCount()).toBe(0);
        await addPrice(db, 'SU-1', 1000);
        await addOutbound(db, { batchId: 'OBI-POSTED-SCOPE', orderNo: 'ORDER-POSTED-SCOPE', salesUnitId: 'SU-1', quantity: 1, sourceAmountCents: 1000 });
        expect((await reconcileSalesOrder(db, key('ORDER-POSTED-SCOPE'), actor)).status).toBe('posted');
        const postedStageCount = await initialStageCount();
        await request(app).post('/api/sales-data/reconciliation/recalculate')
            .set('Authorization', `Bearer ${token}`).send(key('ORDER-POSTED-SCOPE')).expect(409);
        expect(await initialStageCount()).toBe(postedStageCount);
        expect(await initialAuditCount()).toBe(0);
        await db.database.prepare(`INSERT INTO staged_sales_orders (id, platform, shop_id, order_no, normalized_order_no, source_fingerprint, version_no, status, data_json)
       VALUES ('SSO-WARNING-SCOPE', '线下经销', 'SHOP-DEALER', 'ORDER-WARNING-SCOPE', 'order-warning-scope', 'warning-only', 1, 'reference_amount_warning', ?)`).run(JSON.stringify({
            id: 'SSO-WARNING-SCOPE', platform: '线下经销', shopId: 'SHOP-DEALER', orderNo: 'ORDER-WARNING-SCOPE', version: 1,
            status: 'reference_amount_warning', sourceFingerprint: 'warning-only', shopTypeSnapshot: 'dealer', platformAmountCents: null,
            warehouseAmountCents: 0, differenceCents: null, dealerRevenueCents: 1000, packageCount: 1, warehouseCount: 1,
            packages: ['EXP-WARNING'], warehouses: ['安徽滁州润佳仓'], postedLineCount: 0, settlementMonth: '2026-06',
            updatedAt: new Date().toISOString(), sourceOutboundLineIds: []
        }));
        const warningStageCount = await initialStageCount();
        await request(app).post('/api/sales-data/reconciliation/recalculate')
            .set('Authorization', `Bearer ${token}`).send(key('ORDER-WARNING-SCOPE')).expect(409);
        expect(await initialStageCount()).toBe(warningStageCount);
        expect(await initialAuditCount()).toBe(0);
        const selfShop = { id: 'SHOP-SELF-SCOPE', channel: '抖音', platform: '抖音', shop: '自营店', shopType: 'self_operated', status: '启用' };
        await db.database.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(selfShop.id, selfShop.channel, selfShop.platform, selfShop.shop, selfShop.status, JSON.stringify(selfShop));
        await db.database.prepare(`INSERT INTO staged_sales_orders (id, platform, shop_id, order_no, normalized_order_no, source_fingerprint, version_no, status, data_json)
       VALUES ('SSO-FORGED-SELF', '抖音', 'SHOP-SELF-SCOPE', 'ORDER-SELF-SCOPE', 'order-self-scope', 'forged', 1, 'price_missing', ?)`).run(JSON.stringify({
            id: 'SSO-FORGED-SELF', platform: '抖音', shopId: 'SHOP-SELF-SCOPE', orderNo: 'ORDER-SELF-SCOPE', version: 1,
            status: 'price_missing', sourceFingerprint: 'forged', shopTypeSnapshot: 'self_operated', platformAmountCents: null,
            warehouseAmountCents: null, differenceCents: null, packageCount: 0, warehouseCount: 0, packages: [], warehouses: [],
            postedLineCount: 0, settlementMonth: '2026-06', updatedAt: new Date().toISOString(), sourceOutboundLineIds: []
        }));
        const selfStageCount = await initialStageCount();
        await request(app).post('/api/sales-data/reconciliation/recalculate')
            .set('Authorization', `Bearer ${token}`)
            .send({ platform: '抖音', shopId: 'SHOP-SELF-SCOPE', orderNo: 'ORDER-SELF-SCOPE' }).expect(409);
        expect(await initialStageCount()).toBe(selfStageCount);
        expect(await initialAuditCount()).toBe(0);
    });
});
