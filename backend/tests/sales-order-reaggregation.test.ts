import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { persistOutboundBatchAffectedOrders } from '../src/workflows/outboundBatchAffectedOrders.js';
import { listSalesReconciliationOrders, reaggregateAffectedOrders, reconcileSalesOrder, type SalesOrderKey } from '../src/workflows/salesData/reconciliation.js';
import { listSalesExceptions, resolveHistoricalSourceAdjustment } from '../src/workflows/salesData/exceptions.js';
function jsonRecord(value: unknown) {
    return (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>;
}
const actor = { id: 'U-SA-01', name: '王娇娇' };
describe('sales order reaggregation', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    afterEach(async () => {
        for (const app of apps.splice(0))
            await app.locals.stagingDatabase?.close();
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true });
    });
    async function database() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sales-reaggregation-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled: true });
        apps.push(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        for (const [id, name] of [['WH-A', '安徽滁州润佳仓'], ['WH-B', '湖南郴州景发仓']]) {
            await db.database.prepare('INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)')
                .run(id, name, '启用', JSON.stringify({ id, name }));
        }
        const shop = { id: 'SHOP-SELF', channel: '抖音', platform: '抖音', shop: '自营旗舰店', shopType: 'self_operated', status: '启用' };
        await db.database.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
        for (const [id, code] of [['P-A', 'SKU-A'], ['P-B', 'SKU-B'], ['P-COMBO', 'SKU-COMBO']]) {
            await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
                .run(id, code, code, '启用', JSON.stringify({ productId: id, productCode: code }));
        }
        for (const [id, productId] of [['SU-A', 'P-A'], ['SU-B', 'P-B'], ['SU-COMBO', 'P-COMBO']]) {
            await db.database.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
                .run(id, productId, id, '启用', JSON.stringify({ salesUnitId: id, productId, name: id }));
        }
        return db;
    }
    async function addCombination(db: StagingDatabase, salesUnitId = 'SU-COMBO') {
        for (const [productId, quantity] of [['P-A', 2], ['P-B', 1]] as const) {
            await db.database.prepare(`INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json)
         VALUES (?, ?, ?, ?, ?)`).run(`COMP-${salesUnitId}-${productId}`, salesUnitId, productId, quantity, JSON.stringify({ productId, quantity }));
        }
    }
    async function addPlatform(db: StagingDatabase, orderNo: string, amountCents: number) {
        const id = `PO-${randomUUID()}`;
        await db.database.prepare(`INSERT INTO platform_orders
       (id, platform, shop_id, order_no, normalized_order_no, source_version, status, data_json)
       VALUES (?, '抖音', 'SHOP-SELF', ?, ?, 1, 'active', ?)`).run(id, orderNo, orderNo.toLocaleLowerCase(), JSON.stringify({
            id, platform: '抖音', shopId: 'SHOP-SELF', orderNo, paidDate: '2026-06-10', settlementMonth: '2026-06',
            amountField: '买家实付', amountCents, sourceVersion: 1, status: 'active'
        }));
        return id;
    }
    async function addOutbound(db: StagingDatabase, input: {
        batchId: string;
        warehouseId?: 'WH-A' | 'WH-B';
        orderNo: string;
        expressNo: string;
        salesUnitId?: 'SU-A' | 'SU-B';
        quantity?: number;
        amountCents: number;
        granularity?: 'line' | 'package';
        id?: string;
    }) {
        const id = input.id ?? `OBL-${randomUUID()}`;
        const warehouseId = input.warehouseId ?? 'WH-A';
        const salesUnitId = input.salesUnitId ?? 'SU-A';
        await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
       (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
       VALUES (?, ?, 'test.xlsx', ?, 'confirmed', 1, '{}', '{}') ON CONFLICT (id) DO NOTHING`).run(input.batchId, warehouseId, warehouseId === 'WH-A' ? 'runjia_chuzhou' : 'jingfa_chenzhou');
        await db.database.prepare(`INSERT INTO warehouse_outbound_lines
       (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name,
        quantity, outbound_date, paid_date, order_no, normalized_order_no, express_no, status, data_json)
       VALUES (?, ?, ?, 'SHOP-SELF', ?, '自营旗舰店', ?, '测试商品', ?, '2026-06-11', '2026-06-10', ?, ?, ?, 'active', ?)`).run(id, input.batchId, warehouseId, salesUnitId, salesUnitId === 'SU-A' ? 'SKU-A' : 'SKU-B', input.quantity ?? 1, input.orderNo, input.orderNo.toLocaleLowerCase(), input.expressNo, JSON.stringify({
            sourceAmountCents: input.amountCents,
            sourceAmountField: warehouseId === 'WH-A' ? '货品成交总价' : '买家实付',
            amountGranularity: input.granularity ?? 'line', warehouseSalesRuleId: `WSR-${warehouseId}`
        }));
        return id;
    }
    const key = (orderNo: string): SalesOrderKey => ({ platform: '抖音', shopId: 'SHOP-SELF', orderNo });
    const activePosted = async (db: StagingDatabase, orderNo: string) => (await db.database.prepare(`SELECT posted.data_json FROM posted_sales_lines AS posted
     JOIN staged_sales_orders AS staged ON staged.id = posted.staged_order_id
     WHERE staged.order_no = ? AND posted.status = 'active' ORDER BY posted.id`).all(orderNo)).map((row) => jsonRecord((row as {
        data_json: string;
    }).data_json));
    async function historicalAdjustment(db: StagingDatabase, orderNo: string) {
        const data = { ...key(orderNo), projection: { platformAmountCents: 1000, evidence: 'original' }, platformAmountCents: 1000 };
        await db.database.prepare(`INSERT INTO sales_historical_source_adjustments
            (id, order_key, settlement_month, source_fingerprint, status, data_json)
            VALUES (?, ?, '2026-06', ?, 'pending_review', ?)`)
            .run(orderNo, orderNo, orderNo, JSON.stringify(data));
        return data;
    }
    it('applies a pending historical adjustment using current sources and preserves evidence', async () => {
        const db = await database();
        const orderNo = 'HIST-APPLY';
        await addPlatform(db, orderNo, 1000);
        await addOutbound(db, { batchId: 'HIST-A', orderNo, expressNo: 'HIST-A', amountCents: 600 });
        expect(await reconcileSalesOrder(db, key(orderNo), actor)).toMatchObject({ status: 'amount_short' });
        const evidence = await historicalAdjustment(db, orderNo);
        for (const visible of [true, false]) {
            const item = (await listSalesExceptions(db, {}, visible)).rows.find(row => row.id === `adjustment:${orderNo}`);
            expect(item).toMatchObject({ resolvable: true, resolutionActions: ['apply', 'dismiss'], recalculable: false });
            if (!visible) {
                expect(item).toMatchObject({ amountMasked: true });
                expect(item).not.toHaveProperty('platformAmountCents');
            }
        }
        await addOutbound(db, { batchId: 'HIST-B', orderNo, expressNo: 'HIST-B', amountCents: 400 });
        const result = await resolveHistoricalSourceAdjustment(db, `adjustment:${orderNo}`, 'apply', actor, false);
        expect(result).toMatchObject({ status: 'applied', amountMasked: true, resolution: { action: 'apply', resolvedBy: actor.name, resolvedById: actor.id } });
        expect(result).not.toHaveProperty('projection');
        expect(await activePosted(db, orderNo)).toHaveLength(2);
        const stored = await db.database.prepare('SELECT status, data_json FROM sales_historical_source_adjustments WHERE id = ?')
            .get<{ status: string; data_json: string }>(orderNo);
        expect(stored?.status).toBe('applied');
        expect(jsonRecord(stored?.data_json)).toMatchObject({ ...evidence, resolution: result.resolution });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '应用历史来源调整'").get()).toEqual({ count: 1 });
        expect((await listSalesExceptions(db, {}, true)).rows.some(row => row.id === result.id)).toBe(false);
        await expect(resolveHistoricalSourceAdjustment(db, orderNo, 'apply', actor, true)).rejects.toMatchObject({ statusCode: 409 });
    });
    it('dismisses without changing orders and rejects unknown ids and invalid actions', async () => {
        const db = await database();
        const orderNo = 'HIST-DISMISS';
        await addPlatform(db, orderNo, 1000);
        await addOutbound(db, { batchId: 'HIST-D', orderNo, expressNo: 'HIST-D', amountCents: 1000 });
        await reconcileSalesOrder(db, key(orderNo), actor);
        const before = await activePosted(db, orderNo);
        await historicalAdjustment(db, orderNo);
        await expect(resolveHistoricalSourceAdjustment(db, orderNo, 'invalid', actor, true)).rejects.toMatchObject({ statusCode: 422 });
        await expect(resolveHistoricalSourceAdjustment(db, 'unknown', 'apply', actor, true)).rejects.toMatchObject({ statusCode: 404 });
        expect(await resolveHistoricalSourceAdjustment(db, orderNo, 'dismiss', actor, true)).toMatchObject({ status: 'dismissed' });
        expect(await activePosted(db, orderNo)).toEqual(before);
        expect(await db.database.prepare('SELECT status FROM sales_historical_source_adjustments WHERE id = ?').get(orderNo)).toEqual({ status: 'dismissed' });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '忽略历史来源调整'").get()).toEqual({ count: 1 });
        await expect(resolveHistoricalSourceAdjustment(db, orderNo, 'dismiss', actor, true)).rejects.toMatchObject({ statusCode: 409 });
    });
    it('rolls back the resolution and reaggregation together when its audit fails', async () => {
        const db = await database();
        const orderNo = 'HIST-ROLLBACK';
        await addPlatform(db, orderNo, 1000);
        await addOutbound(db, { batchId: 'HIST-R', orderNo, expressNo: 'HIST-R', amountCents: 1000 });
        const evidence = await historicalAdjustment(db, orderNo);
        await db.database.exec(`CREATE FUNCTION reject_resolution_audit() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN IF NEW.action = '应用历史来源调整' THEN RAISE EXCEPTION 'resolution audit failed'; END IF; RETURN NEW; END; $$;
            CREATE TRIGGER reject_resolution_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_resolution_audit();`);
        await expect(resolveHistoricalSourceAdjustment(db, orderNo, 'apply', actor, true)).rejects.toThrow('resolution audit failed');
        expect(await activePosted(db, orderNo)).toHaveLength(0);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM staged_sales_orders WHERE order_no = ?').get(orderNo)).toEqual({ count: 0 });
        const row = await db.database.prepare('SELECT status, data_json FROM sales_historical_source_adjustments WHERE id = ?')
            .get<{ status: string; data_json: string }>(orderNo);
        expect(row?.status).toBe('pending_review');
        expect(jsonRecord(row?.data_json)).toEqual(evidence);
    });
    it('appends a recalculation version when warehouse B arrives after warehouse A', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-CROSS-WH', 1000);
        await addOutbound(db, { batchId: 'OBI-A', warehouseId: 'WH-A', orderNo: 'ORDER-CROSS-WH', expressNo: 'EXP-A', amountCents: 600 });
        expect(await reconcileSalesOrder(db, key('ORDER-CROSS-WH'), actor)).toMatchObject({ status: 'amount_short', version: 1 });
        await addOutbound(db, { batchId: 'OBI-B', warehouseId: 'WH-B', orderNo: 'ORDER-CROSS-WH', expressNo: 'EXP-B', salesUnitId: 'SU-B', amountCents: 400 });
        expect(await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-B' }, actor)).toEqual([
            expect.objectContaining({ status: 'posted', version: 3, warehouseAmountCents: 1000, warehouseCount: 2, postedLineCount: 2 })
        ]);
        expect(await activePosted(db, 'ORDER-CROSS-WH')).toHaveLength(2);
    });
    it('reaggregates when the platform order arrives after outbound data', async () => {
        const db = await database();
        await addOutbound(db, { batchId: 'OBI-FIRST', orderNo: 'ORDER-PLATFORM-LATE', expressNo: 'EXP-1', amountCents: 1000 });
        expect(await reconcileSalesOrder(db, key('ORDER-PLATFORM-LATE'), actor)).toMatchObject({ status: 'waiting_platform', version: 1 });
        await addPlatform(db, 'ORDER-PLATFORM-LATE', 1000);
        expect(await reaggregateAffectedOrders(db, {
            type: 'platform_orders', platform: '抖音', shopId: 'SHOP-SELF', orderNos: ['ORDER-PLATFORM-LATE']
        }, actor)).toEqual([expect.objectContaining({ status: 'posted', version: 3 })]);
    });
    it('reaggregates removed orders from the normalized batch projection without retaining them in batch JSON', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-NORMALIZED-AFFECTED', 1000);
        await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
          (id, warehouse_id, source_filename, template_type, settlement_month, status, row_count, validation_json, data_json)
          VALUES ('OBI-NORMALIZED-AFFECTED', 'WH-A', 'replacement.xlsx', 'runjia_chuzhou', '2026-06', 'confirmed', 0, '{}', '{"summary":{}}')`).run();
        await persistOutboundBatchAffectedOrders(db, 'OBI-NORMALIZED-AFFECTED', [
            { platform: '抖音', shopId: 'SHOP-SELF', orderNo: 'ORDER-NORMALIZED-AFFECTED' }
        ]);

        expect(await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-NORMALIZED-AFFECTED' }, actor)).toEqual([
            expect.objectContaining({ orderNo: 'ORDER-NORMALIZED-AFFECTED', status: 'waiting_outbound' })
        ]);
        expect(await db.database.prepare(`SELECT COUNT(*) AS count
          FROM warehouse_outbound_batch_affected_orders WHERE batch_id = ?`).get('OBI-NORMALIZED-AFFECTED')).toEqual({ count: 1 });
        expect(jsonRecord((await db.database.prepare(`SELECT data_json FROM warehouse_outbound_import_batches
          WHERE id = ?`).get('OBI-NORMALIZED-AFFECTED') as { data_json: unknown }).data_json)).toEqual({ summary: {} });
    });
    it('reaggregates orders removed by a monthly replacement from the retained batch summary', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-REMOVED-FROM-MONTH', 1000);
        expect(await reconcileSalesOrder(db, key('ORDER-REMOVED-FROM-MONTH'), actor)).toMatchObject({ status: 'waiting_outbound' });
        await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
          (id, warehouse_id, source_filename, template_type, settlement_month, status, row_count, validation_json, data_json)
          VALUES ('OBI-MONTHLY-REPLACEMENT', 'WH-A', 'replacement.xlsx', 'runjia_chuzhou', '2026-06', 'confirmed', 0, '{}', ?)`)
            .run(JSON.stringify({
                summary: {
                    affectedOrders: [{ platform: '抖音', shopId: 'SHOP-SELF', orderNo: 'ORDER-REMOVED-FROM-MONTH' }]
                }
            }));
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE batch_id = 'OBI-MONTHLY-REPLACEMENT'").get()).toEqual({ count: 0 });
        expect(await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-MONTHLY-REPLACEMENT' }, actor)).toEqual([
            expect.objectContaining({ orderNo: 'ORDER-REMOVED-FROM-MONTH', status: 'waiting_outbound' })
        ]);
    });
    it('shares one reaggregation limit across concurrent large imports so they do not exhaust the connection pool', async () => {
        const db = await database();
        for (let batchIndex = 1; batchIndex <= 3; batchIndex += 1) {
            const affectedOrders = Array.from({ length: 4 }, (_, orderIndex) => ({
                platform: '抖音',
                shopId: 'SHOP-SELF',
                orderNo: `ORDER-LARGE-${batchIndex}-${orderIndex + 1}`
            }));
            await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
          (id, warehouse_id, source_filename, template_type, settlement_month, status, row_count, validation_json, data_json)
          VALUES (?, 'WH-A', 'large.xlsx', 'runjia_chuzhou', '2026-06', 'confirmed', 4, '{}', ?)`)
                .run(`OBI-LARGE-MONTH-${batchIndex}`, JSON.stringify({ summary: { affectedOrders } }));
        }
        const transaction = db.transaction.bind(db);
        let activeTransactions = 0;
        let peakTransactions = 0;
        db.transaction = async (work) => {
            activeTransactions += 1;
            peakTransactions = Math.max(peakTransactions, activeTransactions);
            try {
                if (activeTransactions > 4) {
                    throw new Error('timeout exceeded when trying to connect');
                }
                await new Promise((resolve) => setTimeout(resolve, 5));
                return await transaction(work);
            }
            finally {
                activeTransactions -= 1;
            }
        };
        const reconciled = await Promise.all([1, 2, 3].map(async (batchIndex) => await reaggregateAffectedOrders(
            db,
            { type: 'outbound_batch', batchId: `OBI-LARGE-MONTH-${batchIndex}` },
            actor
        )));
        expect(reconciled.map((rows) => rows.length)).toEqual([4, 4, 4]);
        expect(peakTransactions).toBeLessThanOrEqual(4);
    });
    it('supersedes prior active sales lines when a replacement batch changes source identities', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-SUPERSEDE', 1000);
        const oldId = await addOutbound(db, { id: 'OBL-OLD', batchId: 'OBI-OLD', orderNo: 'ORDER-SUPERSEDE', expressNo: 'EXP-1', amountCents: 1000 });
        expect((await reconcileSalesOrder(db, key('ORDER-SUPERSEDE'), actor)).status).toBe('posted');
        await db.database.prepare("UPDATE warehouse_outbound_lines SET status = 'superseded', superseded_by_batch_id = 'OBI-NEW' WHERE id = ?").run(oldId);
        const newId = await addOutbound(db, { id: 'OBL-NEW', batchId: 'OBI-NEW', orderNo: 'ORDER-SUPERSEDE', expressNo: 'EXP-1', amountCents: 1000 });
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-NEW' }, actor))[0]).toMatchObject({ status: 'posted', version: 4 });
        const active = await activePosted(db, 'ORDER-SUPERSEDE');
        expect(active).toHaveLength(1);
        expect(active[0]).toMatchObject({ sourceOutboundLineId: newId, sourceOutboundLineIds: [newId] });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM posted_sales_lines WHERE status = 'superseded'").get()).toEqual({ count: 1 });
    });
    it('quarantines an exact duplicate outbound business identity', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-DUPLICATE', 1000);
        const duplicate = { batchId: 'OBI-DUP', orderNo: 'ORDER-DUPLICATE', expressNo: 'EXP-DUP', amountCents: 500 } as const;
        await addOutbound(db, duplicate);
        await addOutbound(db, duplicate);
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-DUP' }, actor))[0]).toMatchObject({ status: 'identity_conflict', postedLineCount: 0 });
        expect(await db.database.prepare("SELECT exception_type, status FROM sales_data_exceptions WHERE order_key LIKE '%order-duplicate%'").get())
            .toEqual({ exception_type: 'duplicate_sales_fact', status: 'open' });
    });
    it.each([
        ['quantity', { quantity: 2, amountCents: 500 }],
        ['amount', { quantity: 1, amountCents: 600 }]
    ] as const)('uses only canonical business identity when duplicate %s facts differ', async (_difference, changed) => {
        const db = await database();
        await addPlatform(db, `ORDER-DUP-${_difference}`, 500);
        const firstId = await addOutbound(db, {
            batchId: 'OBI-DUP-A', orderNo: `ORDER-DUP-${_difference}`, expressNo: 'EXP-DUP', quantity: 1, amountCents: 500
        });
        const secondId = await addOutbound(db, {
            batchId: 'OBI-DUP-B', orderNo: `ORDER-DUP-${_difference}`, expressNo: 'EXP-DUP', ...changed
        });
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-DUP-B' }, actor))[0]).toMatchObject({
            status: 'identity_conflict', postedLineCount: 0
        });
        const row = await db.database.prepare("SELECT data_json FROM sales_data_exceptions WHERE exception_type = 'duplicate_sales_fact'").get() as {
            data_json: string;
        };
        expect(jsonRecord(row.data_json)).toMatchObject({
            duplicateSourceGroups: [expect.objectContaining({
                    sourceOutboundLineIds: [firstId, secondId].sort(),
                    facts: expect.arrayContaining([
                        expect.objectContaining({ sourceOutboundLineId: firstId, quantity: 1, sourceAmountCents: 500 }),
                        expect.objectContaining({ sourceOutboundLineId: secondId, quantity: changed.quantity, sourceAmountCents: changed.amountCents })
                    ])
                })]
        });
    });
    it('quarantines a posted unlocked order on a late duplicate and rebuilds active lines after resolution', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-POSTED-DUP', 1000);
        const originalId = await addOutbound(db, {
            batchId: 'OBI-DUP-INITIAL', orderNo: 'ORDER-POSTED-DUP', expressNo: 'EXP-DUP', quantity: 1, amountCents: 1000
        });
        expect((await reconcileSalesOrder(db, key('ORDER-POSTED-DUP'), actor)).status).toBe('posted');
        const duplicateId = await addOutbound(db, {
            batchId: 'OBI-DUP-LATE', orderNo: 'ORDER-POSTED-DUP', expressNo: 'EXP-DUP', quantity: 2, amountCents: 1000
        });
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-DUP-LATE' }, actor))[0]).toMatchObject({
            status: 'identity_conflict', postedLineCount: 0
        });
        expect(await activePosted(db, 'ORDER-POSTED-DUP')).toHaveLength(0);
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM posted_sales_lines WHERE status = 'superseded'").get()).toEqual({ count: 1 });
        await db.database.prepare("UPDATE warehouse_outbound_lines SET status = 'superseded' WHERE id = ?").run(duplicateId);
        expect((await reaggregateAffectedOrders(db, { type: 'orders', keys: [key('ORDER-POSTED-DUP')] }, actor))[0]).toMatchObject({
            status: 'posted', postedLineCount: 1
        });
        expect(await activePosted(db, 'ORDER-POSTED-DUP')).toEqual([expect.objectContaining({ sourceOutboundLineId: originalId })]);
    });
    it('counts a repeated package amount once and posts one configured combination line with component trace', async () => {
        const db = await database();
        await addCombination(db);
        await addPlatform(db, 'ORDER-COMBO', 1000);
        const firstId = await addOutbound(db, { batchId: 'OBI-COMBO', orderNo: 'ORDER-COMBO', expressNo: 'EXP-COMBO', salesUnitId: 'SU-A', quantity: 2, amountCents: 1000, granularity: 'package' });
        const secondId = await addOutbound(db, { batchId: 'OBI-COMBO', orderNo: 'ORDER-COMBO', expressNo: 'EXP-COMBO', salesUnitId: 'SU-B', quantity: 1, amountCents: 1000, granularity: 'package' });
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-COMBO' }, actor))[0]).toMatchObject({
            status: 'posted', warehouseAmountCents: 1000, postedLineCount: 1
        });
        expect(await activePosted(db, 'ORDER-COMBO')).toEqual([expect.objectContaining({
                salesUnitId: 'SU-COMBO', quantity: 1, packageAmountCents: 1000,
                sourceOutboundLineIds: [firstId, secondId].sort(),
                componentQuantities: [{ productId: 'P-A', quantity: 2 }, { productId: 'P-B', quantity: 1 }]
            })]);
    });
    it('quarantines a multi-SKU package when no configured combination matches', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-NO-COMBO', 1000);
        await addOutbound(db, { batchId: 'OBI-NO-COMBO', orderNo: 'ORDER-NO-COMBO', expressNo: 'EXP-X', salesUnitId: 'SU-A', quantity: 2, amountCents: 1000, granularity: 'package' });
        await addOutbound(db, { batchId: 'OBI-NO-COMBO', orderNo: 'ORDER-NO-COMBO', expressNo: 'EXP-X', salesUnitId: 'SU-B', amountCents: 1000, granularity: 'package' });
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-NO-COMBO' }, actor))[0]).toMatchObject({
            status: 'amount_attribution_pending', warehouseAmountCents: 1000, postedLineCount: 0
        });
        const exception = await db.database.prepare("SELECT status, data_json FROM sales_data_exceptions WHERE exception_type = 'amount_attribution_pending'").get() as {
            status: string;
            data_json: string;
        };
        expect(exception.status).toBe('open');
        expect(jsonRecord(exception.data_json)).toMatchObject({ orderNo: 'ORDER-NO-COMBO', reason: 'combination_not_matched' });
        await addCombination(db);
        expect((await reaggregateAffectedOrders(db, { type: 'orders', keys: [key('ORDER-NO-COMBO')] }, actor))[0]).toMatchObject({
            status: 'posted', version: 3, postedLineCount: 1
        });
        expect(await db.database.prepare("SELECT status FROM sales_data_exceptions WHERE exception_type = 'amount_attribution_pending'").get())
            .toEqual({ status: 'resolved' });
    });
    it('removes prior active lines while a late multi-SKU package is attribution-blocked and restores after configuration', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-POSTED-COMBO', 1000);
        await addOutbound(db, {
            batchId: 'OBI-COMBO-INITIAL', orderNo: 'ORDER-POSTED-COMBO', expressNo: 'EXP-COMBO',
            salesUnitId: 'SU-A', quantity: 2, amountCents: 1000, granularity: 'package'
        });
        expect((await reconcileSalesOrder(db, key('ORDER-POSTED-COMBO'), actor)).status).toBe('posted');
        await addOutbound(db, {
            batchId: 'OBI-COMBO-LATE', orderNo: 'ORDER-POSTED-COMBO', expressNo: 'EXP-COMBO',
            salesUnitId: 'SU-B', quantity: 1, amountCents: 1000, granularity: 'package'
        });
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-COMBO-LATE' }, actor))[0]).toMatchObject({
            status: 'amount_attribution_pending', postedLineCount: 0
        });
        expect(await activePosted(db, 'ORDER-POSTED-COMBO')).toHaveLength(0);
        await addCombination(db);
        expect((await reaggregateAffectedOrders(db, { type: 'orders', keys: [key('ORDER-POSTED-COMBO')] }, actor))[0]).toMatchObject({
            status: 'posted', postedLineCount: 1
        });
        expect(await activePosted(db, 'ORDER-POSTED-COMBO')).toEqual([expect.objectContaining({ salesUnitId: 'SU-COMBO', quantity: 1 })]);
    });
    it('quarantines an ambiguous combination match deterministically', async () => {
        const db = await database();
        await addCombination(db);
        await db.database.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('SU-COMBO-2', 'P-COMBO', 'SU-COMBO-2', '启用', '{}');
        await addCombination(db, 'SU-COMBO-2');
        await addPlatform(db, 'ORDER-AMBIGUOUS', 1000);
        await addOutbound(db, { batchId: 'OBI-AMB', orderNo: 'ORDER-AMBIGUOUS', expressNo: 'EXP-A', salesUnitId: 'SU-A', quantity: 2, amountCents: 1000, granularity: 'package' });
        await addOutbound(db, { batchId: 'OBI-AMB', orderNo: 'ORDER-AMBIGUOUS', expressNo: 'EXP-A', salesUnitId: 'SU-B', quantity: 1, amountCents: 1000, granularity: 'package' });
        expect((await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-AMB' }, actor))[0]).toMatchObject({ status: 'amount_attribution_pending' });
        const data = await db.database.prepare("SELECT data_json FROM sales_data_exceptions WHERE exception_type = 'amount_attribution_pending'").get() as {
            data_json: string;
        };
        expect(jsonRecord(data.data_json)).toMatchObject({ reason: 'combination_ambiguous', candidateSalesUnitIds: ['SU-COMBO', 'SU-COMBO-2'] });
    });
    it('reaggregates a historical month normally when late sources no longer reconcile', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-LOCKED-LATE', 1500);
        await addOutbound(db, { batchId: 'OBI-LOCKED-INITIAL', orderNo: 'ORDER-LOCKED-LATE', expressNo: 'EXP-1', amountCents: 1500 });
        expect((await reconcileSalesOrder(db, key('ORDER-LOCKED-LATE'), actor)).status).toBe('posted');
        await db.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
            VALUES ('MC-LOCKED-SALES', '2026-06', 1, 'locked', '{}', '{}')`).run();
        await addOutbound(db, { batchId: 'OBI-LOCKED-LATE', warehouseId: 'WH-B', orderNo: 'ORDER-LOCKED-LATE', expressNo: 'EXP-2', salesUnitId: 'SU-B', amountCents: 500 });
        const result=await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-LOCKED-LATE' }, actor);
        expect(result).toEqual([expect.objectContaining({status:'amount_over',postedLineCount:0})]);
        expect(await activePosted(db,'ORDER-LOCKED-LATE')).toHaveLength(0);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_historical_source_adjustments').get()).toEqual({count:0});
        expect((await listSalesReconciliationOrders(db,true)).find(row=>row.orderNo==='ORDER-LOCKED-LATE')).toMatchObject({status:'amount_over'});
    });
    it('rolls back normal reconciliation in a historical month when its audit insert fails', async () => {
        const db = await database();
        await db.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
       VALUES ('MC-AUDIT-FAIL', '2026-06', 1, 'locked', '{}', '{}')`).run();
        await addPlatform(db, 'ORDER-AUDIT-FAIL', 1000);
        await addOutbound(db, { batchId: 'OBI-AUDIT-FAIL', orderNo: 'ORDER-AUDIT-FAIL', expressNo: 'EXP-1', amountCents: 1000 });
        await db.database.exec(`
          CREATE FUNCTION fail_historical_adjustment_audit_fn() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF NEW.action = '确认自营销售入账' THEN RAISE EXCEPTION 'forced historical adjustment audit failure'; END IF; RETURN NEW; END; $$;
          CREATE TRIGGER fail_historical_adjustment_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_historical_adjustment_audit_fn();
        `);
        await expect(reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-AUDIT-FAIL' }, actor))
            .rejects.toThrow('forced historical adjustment audit failure');
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM sales_historical_source_adjustments WHERE order_key LIKE '%ORDER-AUDIT-FAIL%'").get()).toEqual({ count: 0 });
    });
    it('posts a historical amount-short stage when a late warehouse resolves it', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-LOCKED-SHORT', 1000);
        await addOutbound(db, { batchId: 'OBI-LOCKED-SHORT-A', orderNo: 'ORDER-LOCKED-SHORT', expressNo: 'EXP-A', amountCents: 600 });
        const staged = await reconcileSalesOrder(db, key('ORDER-LOCKED-SHORT'), actor);
        expect(staged).toMatchObject({ status: 'amount_short', version: 1 });
        const before = await db.database.prepare('SELECT id, version_no, status, data_json FROM staged_sales_orders WHERE order_no = ?').all('ORDER-LOCKED-SHORT');
        await db.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
       VALUES ('MC-LOCKED-SHORT', '2026-06', 1, 'locked', '{}', '{}')`).run();
        await addOutbound(db, { batchId: 'OBI-LOCKED-SHORT-B', warehouseId: 'WH-B', orderNo: 'ORDER-LOCKED-SHORT', expressNo: 'EXP-B', salesUnitId: 'SU-B', amountCents: 400 });
        const first = await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-LOCKED-SHORT-B' }, actor);
        const second = await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-LOCKED-SHORT-B' }, actor);
        expect(first).toEqual([expect.objectContaining({ status: 'posted', postedLineCount: 2 })]);
        expect(second).toEqual(first);
        expect(await db.database.prepare('SELECT id, version_no, status, data_json FROM staged_sales_orders WHERE order_no = ?').all('ORDER-LOCKED-SHORT')).not.toEqual(before);
        expect(await activePosted(db, 'ORDER-LOCKED-SHORT')).toHaveLength(2);
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM sales_historical_source_adjustments WHERE status = 'pending_review'").get()).toEqual({ count: 0 });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '创建历史销售来源调整请求'").get()).toEqual({ count: 0 });
    });
    it('posts a historical attribution-pending stage when combination configuration resolves it', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-LOCKED-ATTR', 1000);
        await addOutbound(db, { batchId: 'OBI-LOCKED-ATTR', orderNo: 'ORDER-LOCKED-ATTR', expressNo: 'EXP-A', salesUnitId: 'SU-A', quantity: 2, amountCents: 1000, granularity: 'package' });
        await addOutbound(db, { batchId: 'OBI-LOCKED-ATTR', orderNo: 'ORDER-LOCKED-ATTR', expressNo: 'EXP-A', salesUnitId: 'SU-B', quantity: 1, amountCents: 1000, granularity: 'package' });
        const staged = await reconcileSalesOrder(db, key('ORDER-LOCKED-ATTR'), actor);
        expect(staged).toMatchObject({ status: 'amount_attribution_pending', version: 1 });
        await db.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
       VALUES ('MC-LOCKED-ATTR', '2026-06', 1, 'locked', '{}', '{}')`).run();
        await addCombination(db);
        expect((await reaggregateAffectedOrders(db, { type: 'orders', keys: [key('ORDER-LOCKED-ATTR')] }, actor))[0]).toMatchObject({
            status: 'posted', postedLineCount: 1
        });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM staged_sales_orders WHERE order_no = ?').get('ORDER-LOCKED-ATTR')).toEqual({ count: 3 });
        expect(await activePosted(db, 'ORDER-LOCKED-ATTR')).toHaveLength(1);
    });
    it('posts a first-time historical month order idempotently without creating adjustments', async () => {
        const db = await database();
        await db.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
       VALUES ('MC-FIRST-LOCKED', '2026-06', 1, 'locked', '{}', '{}')`).run();
        await addPlatform(db, 'ORDER-FIRST-LOCKED', 1000);
        await addOutbound(db, { batchId: 'OBI-FIRST-LOCKED', orderNo: 'ORDER-FIRST-LOCKED', expressNo: 'EXP-1', amountCents: 1000 });
        const first = await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-FIRST-LOCKED' }, actor);
        const second = await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: 'OBI-FIRST-LOCKED' }, actor);
        expect(first).toEqual([expect.objectContaining({
                orderNo: 'ORDER-FIRST-LOCKED', settlementMonth: '2026-06', status: 'posted'
            })]);
        expect(second).toEqual(first);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM staged_sales_orders WHERE order_no = ?').get('ORDER-FIRST-LOCKED')).toEqual({ count: 2 });
        expect(await activePosted(db, 'ORDER-FIRST-LOCKED')).toHaveLength(1);
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM sales_historical_source_adjustments WHERE status = 'pending_review'").get()).toEqual({ count: 0 });
        expect((await listSalesReconciliationOrders(db, true)).find((row) => row.orderNo === 'ORDER-FIRST-LOCKED')).toMatchObject({
            status: 'posted'
        });
    });
});
