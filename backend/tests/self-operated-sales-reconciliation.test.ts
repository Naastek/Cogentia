import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { listSalesReconciliationHistory, listSalesReconciliationOrders, reconcileOutboundBatch, reconcileSalesOrder, type SalesReconciliationOrder, type SalesOrderKey } from '../src/workflows/salesData/reconciliation.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
const actor = { id: 'U-SA-01', name: '王娇娇' };
describe('self-operated exact sales reconciliation', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    afterEach(async () => {
        for (const app of apps.splice(0))
            await app.locals.stagingDatabase?.close();
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true });
    });
    async function database() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-self-sales-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled: true });
        apps.push(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare('INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)')
            .run('WH-A', '安徽滁州润佳仓', '启用', JSON.stringify({ id: 'WH-A', name: '安徽滁州润佳仓' }));
        await db.database.prepare('INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)')
            .run('WH-B', '湖南郴州景发仓', '启用', JSON.stringify({ id: 'WH-B', name: '湖南郴州景发仓' }));
        const shop = { id: 'SHOP-SELF', channel: '抖音', platform: '抖音', shop: '自营旗舰店', shopType: 'self_operated', status: '启用' };
        await db.database.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
        const other = { ...shop, id: 'SHOP-OTHER', shop: '自营备用店' };
        await db.database.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(other.id, other.channel, other.platform, other.shop, other.status, JSON.stringify(other));
        await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('P-1', 'P-1', '商品一', '启用', '{}');
        for (const salesUnitId of ['SU-1', 'SU-2']) {
            await db.database.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
                .run(salesUnitId, 'P-1', salesUnitId, '启用', JSON.stringify({ id: salesUnitId, name: salesUnitId }));
        }
        return db;
    }
    async function addPlatform(db: StagingDatabase, orderNo: string, amountCents: number, shopId = 'SHOP-SELF', status = 'active') {
        const id = `PO-${randomUUID()}`;
        await db.database.prepare('INSERT INTO platform_orders (id, platform, shop_id, order_no, source_version, status, data_json) VALUES (?, ?, ?, ?, 1, ?, ?)').run(id, '抖音', shopId, orderNo, status, JSON.stringify({
            id,
            platform: '抖音',
            shopId,
            orderNo,
            paidDate: '2026-06-10',
            settlementMonth: '2026-06',
            amountField: '买家实付',
            amountCents,
            sourceVersion: 1,
            status
        }));
    }
    async function addOutbound(db: StagingDatabase, input: {
        batchId?: string;
        warehouseId: 'WH-A' | 'WH-B';
        shopId?: string | null;
        orderNo: string;
        expressNo: string;
        salesUnitId?: string | null;
        quantity?: number;
        sourceAmountCents: number;
        sourceAmountField?: string;
        amountGranularity: 'line' | 'package';
    }) {
        const id = `OBL-${randomUUID()}`;
        const batchId = input.batchId ?? 'OBI-TEST';
        await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
       (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
       VALUES (?, ?, 'test.xlsx', ?, 'confirmed', 1, '{}', '{}') ON CONFLICT (id) DO NOTHING`).run(batchId, input.warehouseId, input.warehouseId === 'WH-A' ? 'runjia_chuzhou' : 'jingfa_chenzhou');
        await db.database.prepare(`INSERT INTO warehouse_outbound_lines
       (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name,
        quantity, outbound_date, paid_date, order_no, express_no, status, data_json)
       VALUES (?, ?, ?, ?, ?, '自营旗舰店', ?, '测试商品', ?, '2026-06-11', '2026-06-10', ?, ?, 'active', ?)`).run(id, batchId, input.warehouseId, input.shopId === undefined ? 'SHOP-SELF' : input.shopId, input.salesUnitId === undefined ? 'SU-1' : input.salesUnitId, input.salesUnitId === 'SU-2' ? 'SKU-2' : 'SKU-1', input.quantity ?? 1, input.orderNo, input.expressNo, JSON.stringify({
            sourceAmountCents: input.sourceAmountCents,
            sourceAmountField: input.sourceAmountField ?? (input.warehouseId === 'WH-A' ? '货品成交总价' : '买家实付'),
            amountGranularity: input.amountGranularity
        }));
        return id;
    }
    const key = (orderNo: string): SalesOrderKey => ({ platform: '抖音', shopId: 'SHOP-SELF', orderNo });
    it('stages waiting states when only one authoritative source exists', async () => {
        const db = await database();
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'WAIT-PLATFORM', expressNo: 'EXP-1', sourceAmountCents: 1000, amountGranularity: 'line' });
        expect(await reconcileSalesOrder(db, key('WAIT-PLATFORM'), actor)).toMatchObject({ status: 'waiting_platform', platformAmountCents: null, warehouseAmountCents: 1000 });
        await addPlatform(db, 'WAIT-OUTBOUND', 2000);
        expect(await reconcileSalesOrder(db, key('WAIT-OUTBOUND'), actor)).toMatchObject({ status: 'waiting_outbound', platformAmountCents: 2000, warehouseAmountCents: null });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 0 });
    });
    it('posts all lines atomically only when split warehouses close to the exact cent', async () => {
        const db = await database();
        await addPlatform(db, 'SPLIT-EXACT', 1000);
        await addOutbound(db, { batchId: 'OBI-SPLIT', warehouseId: 'WH-A', orderNo: 'SPLIT-EXACT', expressNo: 'EXP-A', sourceAmountCents: 600, amountGranularity: 'line' });
        await addOutbound(db, { batchId: 'OBI-SPLIT', warehouseId: 'WH-B', orderNo: 'SPLIT-EXACT', expressNo: 'EXP-B', salesUnitId: 'SU-2', sourceAmountCents: 400, amountGranularity: 'package' });
        const result = await reconcileOutboundBatch(db, 'OBI-SPLIT', actor);
        expect(result).toEqual([expect.objectContaining({
                status: 'posted', platformAmountCents: 1000, warehouseAmountCents: 1000, differenceCents: 0,
                packageCount: 2, warehouseCount: 2, packages: ['包裹 · ***XP-A', '包裹 · ***XP-B'],
                warehouses: ['安徽滁州润佳仓', '湖南郴州景发仓'], postedLineCount: 2
            })]);
        expect(await db.database.prepare('SELECT version_no, status FROM staged_sales_orders WHERE order_no = ? ORDER BY version_no').all('SPLIT-EXACT')).toEqual([
            { version_no: 1, status: 'ready' },
            { version_no: 2, status: 'posted' }
        ]);
        expect((await listSalesReconciliationHistory(db, true)).filter((row) => row.orderNo === 'SPLIT-EXACT').map((row) => row.status)).toEqual(['posted', 'ready']);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 2 });
    });
    it.each([
        ['amount_short', 999, -1],
        ['amount_over', 1001, 1]
    ] as const)('keeps %s blocked for an exact one-cent difference and writes no partial lines', async (expectedStatus, warehouseAmountCents, differenceCents) => {
        const db = await database();
        await addPlatform(db, expectedStatus, 1000);
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: expectedStatus, expressNo: 'EXP-1', sourceAmountCents: warehouseAmountCents, amountGranularity: 'line' });
        expect(await reconcileSalesOrder(db, key(expectedStatus), actor)).toMatchObject({ status: expectedStatus, differenceCents });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 0 });
    });
    it('quarantines identity conflicts and incomplete outbound identities without partial posting', async () => {
        const db = await database();
        await addPlatform(db, 'IDENTITY-CONFLICT', 1000);
        await addPlatform(db, 'ＩＤＥＮＴＩＴＹ－ＣＯＮＦＬＩＣＴ', 1000);
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'IDENTITY-CONFLICT', expressNo: 'EXP-1', sourceAmountCents: 500, amountGranularity: 'line' });
        await addOutbound(db, { warehouseId: 'WH-B', orderNo: 'IDENTITY-CONFLICT', expressNo: 'EXP-2', sourceAmountCents: 500, amountGranularity: 'line' });
        expect(await reconcileSalesOrder(db, key('IDENTITY-CONFLICT'), actor)).toMatchObject({ status: 'identity_conflict' });
        await addPlatform(db, 'INCOMPLETE-LINE', 1000);
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'INCOMPLETE-LINE', expressNo: 'EXP-3', salesUnitId: null, sourceAmountCents: 1000, amountGranularity: 'line' });
        expect(await reconcileSalesOrder(db, key('INCOMPLETE-LINE'), actor)).toMatchObject({ status: 'identity_conflict' });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 0 });
    });
    it('is idempotent and projects masked or unmasked reconciliation rows', async () => {
        const db = await database();
        await addPlatform(db, 'IDEMPOTENT', 1000);
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'IDEMPOTENT', expressNo: 'EXP-1', sourceAmountCents: 1000, amountGranularity: 'line' });
        const first = await reconcileSalesOrder(db, key('IDEMPOTENT'), actor);
        const second = await reconcileSalesOrder(db, key('IDEMPOTENT'), actor);
        expect(second).toEqual(first);
        expect(first).toMatchObject({ status: 'posted', version: 2 });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM staged_sales_orders').get()).toEqual({ count: 2 });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 1 });
        expect((await listSalesReconciliationOrders(db, false))[0]).toMatchObject({ status: 'posted', platformAmountCents: null, warehouseAmountCents: null, differenceCents: null, amountMasked: true });
        expect((await listSalesReconciliationOrders(db, true))[0]).toMatchObject({ status: 'posted', platformAmountCents: 1000, warehouseAmountCents: 1000, differenceCents: 0 });
    });
    it('keeps one append-only version sequence for NFKC-equivalent order identities', async () => {
        const db = await database();
        await addPlatform(db, 'ORDER-NFKC', 1000);
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'ORDER-NFKC', expressNo: 'EXP-1', sourceAmountCents: 1000, amountGranularity: 'line' });
        expect(await reconcileSalesOrder(db, key('ORDER-NFKC'), actor)).toMatchObject({ status: 'posted', version: 2 });
        await addOutbound(db, { warehouseId: 'WH-B', orderNo: 'ORDER-NFKC', expressNo: 'EXP-2', sourceAmountCents: 1, amountGranularity: 'line' });
        expect(await reconcileSalesOrder(db, key('ＯＲＤＥＲ－ＮＦＫＣ'), actor)).toMatchObject({ status: 'amount_over', version: 3 });
        expect(await listSalesReconciliationOrders(db, true)).toHaveLength(1);
    });
    it('matches NFKC order identity symmetrically when full-width sources arrive before an ASCII reconciliation key', async () => {
        const db = await database();
        await addPlatform(db, 'ＯＲＤＥＲ－ＲＥＶＥＲＳＥ', 1000);
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'ＯＲＤＥＲ－ＲＥＶＥＲＳＥ', expressNo: 'EXP-1', sourceAmountCents: 1000, amountGranularity: 'line' });
        expect(await reconcileSalesOrder(db, key('ORDER-REVERSE'), actor)).toMatchObject({ status: 'posted', version: 2 });
    });
    it('allows the same platform order number in another canonical shop without creating an identity conflict', async () => {
        const db = await database();
        await addPlatform(db, 'CROSS-SHOP', 1000);
        await addPlatform(db, 'CROSS-SHOP', 500, 'SHOP-OTHER');
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'CROSS-SHOP', expressNo: 'EXP-SELF', sourceAmountCents: 1000, amountGranularity: 'line' });
        await addOutbound(db, { warehouseId: 'WH-B', shopId: 'SHOP-OTHER', orderNo: 'CROSS-SHOP', expressNo: 'EXP-OTHER', sourceAmountCents: 500, amountGranularity: 'line' });
        expect(await reconcileSalesOrder(db, key('CROSS-SHOP'), actor)).toMatchObject({ status: 'posted', warehouseAmountCents: 1000 });
    });
    it('fails closed on safe-integer overflow instead of rounding or posting', async () => {
        const db = await database();
        await addPlatform(db, 'OVERFLOW', 1000);
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'OVERFLOW', expressNo: 'EXP-1', sourceAmountCents: Number.MAX_SAFE_INTEGER, amountGranularity: 'line' });
        await addOutbound(db, { warehouseId: 'WH-B', orderNo: 'OVERFLOW', expressNo: 'EXP-2', sourceAmountCents: 1, amountGranularity: 'line' });
        expect(await reconcileSalesOrder(db, key('OVERFLOW'), actor)).toMatchObject({ status: 'identity_conflict', warehouseAmountCents: null, differenceCents: null });
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 0 });
    });
    function runReconciliationWorker(dbPath: string) {
        return new Promise<SalesReconciliationOrder>((resolve, reject) => {
            const command = join(process.cwd(), 'node_modules', '.bin', 'tsx');
            const child = spawn(command, ['tests/helpers/reconcileSalesOrderWorker.ts', dbPath, '抖音', 'SHOP-SELF', 'CONCURRENT'], {
                cwd: process.cwd(),
                env: { ...process.env, NODE_ENV: 'test', VITEST: 'true' },
                stdio: ['ignore', 'pipe', 'pipe']
            });
            let stdout = '';
            let stderr = '';
            child.stdout.setEncoding('utf8');
            child.stderr.setEncoding('utf8');
            child.stdout.on('data', (chunk: string) => { stdout += chunk; });
            child.stderr.on('data', (chunk: string) => { stderr += chunk; });
            child.once('error', reject);
            child.once('close', (code) => {
                if (code !== 0) {
                    reject(new Error(`reconciliation worker exited ${code}: ${stderr}`));
                    return;
                }
                resolve(JSON.parse(stdout) as SalesReconciliationOrder);
            });
        });
    }
    it('serializes concurrent two-connection reconciliation and enforces unique logical ready and posted results', async () => {
        const db = await database();
        await addPlatform(db, 'CONCURRENT', 1000);
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'CONCURRENT', expressNo: 'EXP-1', sourceAmountCents: 1000, amountGranularity: 'line' });
        const [firstResult, secondResult] = await Promise.all([
            runReconciliationWorker(db.databaseUrl),
            runReconciliationWorker(db.databaseUrl)
        ]);
        expect(secondResult).toEqual(firstResult);
        expect(firstResult).toMatchObject({ status: 'posted', version: 2 });
        expect(await db.database.prepare('SELECT version_no, status FROM staged_sales_orders WHERE order_no = ? ORDER BY version_no').all('CONCURRENT')).toEqual([
            { version_no: 1, status: 'ready' },
            { version_no: 2, status: 'posted' }
        ]);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM posted_sales_lines').get()).toEqual({ count: 1 });
        const indexes = await db.database.prepare("SELECT indexname AS name, indexdef LIKE 'CREATE UNIQUE INDEX%' AS unique FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'staged_sales_orders'").all() as Array<{
            name: string;
            unique: boolean;
        }>;
        expect(indexes).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'idx_staged_sales_orders_normalized_version_unique', unique: true }),
            expect.objectContaining({ name: 'idx_staged_sales_orders_fingerprint_status_unique', unique: true })
        ]));
    });
    it('exposes reconciliation rows through a read-only sales-owned API with sensitive amount masking', async () => {
        const db = await database();
        const app = apps.at(-1)!;
        await seedDefaultTestUsers(db);
        await addPlatform(db, 'API-ORDER', 1000);
        await addOutbound(db, { warehouseId: 'WH-A', orderNo: 'API-ORDER', expressNo: 'EXP-API', sourceAmountCents: 1000, amountGranularity: 'line' });
        await reconcileSalesOrder(db, key('API-ORDER'), actor);
        const login = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
        const response = await request(app).get('/api/sales-data/reconciliation')
            .set('Authorization', `Bearer ${login.body.data.token as string}`).expect(200);
        expect(response.body.data).toEqual([expect.objectContaining({ orderNo: 'API-ORDER', status: 'posted', platformAmountCents: 1000, warehouseAmountCents: 1000, differenceCents: 0 })]);
        const history = await request(app).get('/api/sales-data/reconciliation/history')
            .set('Authorization', `Bearer ${login.body.data.token as string}`).expect(200);
        expect(history.body.data.map((row: {
            status: string;
        }) => row.status)).toEqual(['posted', 'ready']);
        await request(app).get('/api/sales-data/reconciliation').expect(401);
    });
});
