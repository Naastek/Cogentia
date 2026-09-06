import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { resolveAuditActionPage } from '../src/auth/pagePermissionMap.js';
import { checkPlatformOrderImport, confirmPlatformOrderImport, getPlatformOrder, listPlatformOrderBatches, type PlatformOrderImportRow } from '../src/workflows/salesData/platformOrders.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
type TestApp = Awaited<ReturnType<typeof createApp>>;
function xmlEscape(value: unknown) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function columnName(index: number) {
    let value = index + 1;
    let name = '';
    while (value > 0) {
        const modulo = (value - 1) % 26;
        name = String.fromCharCode(65 + modulo) + name;
        value = Math.floor((value - modulo) / 26);
    }
    return name;
}
function workbookBuffer(rows: unknown[][]) {
    const sheetRows = rows.map((row, rowIndex) => {
        const rowNo = rowIndex + 1;
        const cells = row.map((cell, cellIndex) => {
            const ref = `${columnName(cellIndex)}${rowNo}`;
            if (cell && typeof cell === 'object' && 'numeric' in cell) {
                return `<c r="${ref}"><v>${xmlEscape((cell as {
                    numeric: unknown;
                }).numeric)}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(cell)}</t></is></c>`;
        }).join('');
        return `<row r="${rowNo}">${cells}</row>`;
    }).join('');
    return Buffer.from(zipSync({
        '[Content_Types].xml': strToU8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
        '_rels/.rels': strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
        'xl/workbook.xml': strToU8(`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="平台订单" sheetId="1" r:id="rId1"/></sheets></workbook>`),
        'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
        'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`)
    }));
}
describe('platform order import', () => {
    const apps: TestApp[] = [];
    const dirs: string[] = [];
    afterEach(async () => {
        for (const app of apps.splice(0))
            await app.locals.stagingDatabase?.close();
        for (const dir of dirs.splice(0))
            rmSync(dir, { recursive: true, force: true });
    });
    async function appForTest(futureWriteApisEnabled = true) {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-platform-order-import-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        apps.push(app);
        const shop = { id: 'SHOP-SELF', channel: '抖音', platform: '抖音', shop: '自营旗舰店', shopType: 'self_operated', status: '启用' };
        await app.locals.stagingDatabase.database.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
        return app;
    }
    async function adminToken(app: TestApp) {
        return (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
    }
    async function resetToken(app: TestApp, loginAccount: string, nextPassword: string) {
        const initial = await request(app).post('/api/auth/login').send({ loginAccount, password: 'Demo123!' }).expect(200);
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initial.body.data.token as string}`)
            .send({ currentPassword: 'Demo123!', newPassword: nextPassword }).expect(200);
        return (await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200)).body.data.token as string;
    }
    const actor = { id: 'U-SA-01', name: '王娇娇' };
    const input = { platform: '抖音', shopId: 'SHOP-SELF', settlementMonth: '2026-06', amountField: '买家实付' };
    it('requires explicit amount field and preserves long ids, exact cents, payment dates, and refund references', async () => {
        const app = await appForTest();
        await expect(checkPlatformOrderImport(app.locals.stagingDatabase, [{ 平台订单号: '1', 付款时间: '2026-06-01', 买家实付: '1.00' }], { ...input, amountField: '' }, actor))
            .rejects.toThrow('PLATFORM_ORDER_AMOUNT_FIELD_REQUIRED');
        const checked = await checkPlatformOrderImport(app.locals.stagingDatabase, [
            { 平台订单号: '123456789012345678901234567890', 付款时间: '2026-06-18 12:30:00', 买家实付: '19.99', 订单应付金额: '88.88', 退款状态: '部分退款', 退款金额: '2.50' },
            { 平台订单号: '98765432109876543210', 付款时间: 46192, 买家实付: '0.01', 退款状态: '', 退款金额: '' }
        ] as PlatformOrderImportRow[], input, actor);
        expect(checked.canConfirm).toBe(true);
        expect(checked.amountField).toBe('买家实付');
        expect(checked.rows).toEqual(expect.arrayContaining([
            expect.objectContaining({ orderNo: '123456789012345678901234567890', paidDate: '2026-06-18', amountCents: 1999, refundReference: { status: '部分退款', amountText: '2.50' } }),
            expect.objectContaining({ orderNo: '98765432109876543210', paidDate: '2026-06-19', amountCents: 1 })
        ]));
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_refund_records').get() as {
            count: number;
        }).count).toBe(0);
    });
    it('blocks duplicate business keys and confirms a clean batch atomically and idempotently', async () => {
        const app = await appForTest();
        const duplicate = await checkPlatformOrderImport(app.locals.stagingDatabase, [
            { 平台订单号: 'ORDER-1', 付款时间: '2026-06-01', 买家实付: '10.00' },
            { 平台订单号: 'ORDER-1', 付款时间: '2026-06-01', 买家实付: '10.00' }
        ], input, actor);
        expect(duplicate.canConfirm).toBe(false);
        expect(duplicate.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'PLATFORM_ORDER_DUPLICATE_ROW' })]));
        await expect(confirmPlatformOrderImport(app.locals.stagingDatabase, duplicate.batchId, actor)).rejects.toThrow('PLATFORM_ORDER_IMPORT_NOT_CLEAN');
        const clean = await checkPlatformOrderImport(app.locals.stagingDatabase, [
            { 平台订单号: 'ORDER-2', 付款时间: '2026-06-01', 买家实付: '10.01' },
            { 平台订单号: 'ORDER-3', 付款时间: '2026-06-02', 买家实付: '20.02' }
        ], input, actor);
        const confirmed = await confirmPlatformOrderImport(app.locals.stagingDatabase, clean.batchId, actor);
        expect(confirmed.status).toBe('confirmed');
        expect(await confirmPlatformOrderImport(app.locals.stagingDatabase, clean.batchId, actor)).toEqual(confirmed);
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM platform_orders').get() as {
            count: number;
        }).count).toBe(2);
        expect(resolveAuditActionPage('确认平台订单导入').pageKey).toBe('sales.sales-data-import');
    });
    it('appends source versions for changes and leaves posted snapshots untouched', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase;
        const first = await checkPlatformOrderImport(db, [{ 平台订单号: 'ORDER-CHANGE', 付款时间: '2026-06-03', 买家实付: '30.00' }], input, actor);
        await confirmPlatformOrderImport(db, first.batchId, actor);
        const order = await getPlatformOrder(db, { platform: '抖音', shopId: 'SHOP-SELF', orderNo: 'ORDER-CHANGE' }, true);
        await db.database.prepare(`INSERT INTO staged_sales_orders (id, platform, shop_id, order_no, version_no, status, data_json) VALUES ('STAGED-1', '抖音', 'SHOP-SELF', 'ORDER-CHANGE', 1, 'posted', '{}')`).run();
        await db.database.prepare(`INSERT INTO posted_sales_lines (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json) VALUES ('POSTED-1', 'STAGED-1', 'SU-1', '2026-06', 1, 'active', ?)`).run(JSON.stringify({ platformAmountCents: 3000, platformOrderSourceId: order?.id }));
        const changed = await checkPlatformOrderImport(db, [{ 平台订单号: 'ORDER-CHANGE', 付款时间: '2026-06-04', 买家实付: '31.00' }], input, actor);
        expect(changed.summary).toMatchObject({ sourceChanges: 1 });
        await confirmPlatformOrderImport(db, changed.batchId, actor);
        expect(await db.database.prepare('SELECT source_version, status FROM platform_orders WHERE order_no = ? ORDER BY source_version').all('ORDER-CHANGE')).toEqual([
            { source_version: 1, status: 'active' },
            { source_version: 2, status: 'source_change_pending' }
        ]);
        const postedData = (await db.database.prepare('SELECT data_json FROM posted_sales_lines WHERE id = ?').get('POSTED-1') as {
            data_json: unknown;
        }).data_json;
        expect(typeof postedData === 'string' ? JSON.parse(postedData) : postedData).toMatchObject({ platformAmountCents: 3000 });
    });
    it('uses one source-version identity for NFKC-equivalent platform order numbers in either arrival direction', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase;
        const first = await checkPlatformOrderImport(db, [{ 平台订单号: 'ＯＲＤＥＲ－ＮＦＫＣ', 付款时间: '2026-06-03', 买家实付: '30.00' }], input, actor);
        await confirmPlatformOrderImport(db, first.batchId, actor);
        const equivalent = await checkPlatformOrderImport(db, [{ 平台订单号: 'ORDER-NFKC', 付款时间: '2026-06-03', 买家实付: '30.00' }], input, actor);
        expect(equivalent.summary).toMatchObject({ unchanged: 1, additions: 0, sourceChanges: 0 });
        await confirmPlatformOrderImport(db, equivalent.batchId, actor);
        expect(await db.database.prepare('SELECT order_no, normalized_order_no, source_version FROM platform_orders').all()).toEqual([
            { order_no: 'ＯＲＤＥＲ－ＮＦＫＣ', normalized_order_no: 'order-nfkc', source_version: 1 }
        ]);
    });
    it('lists batches and masks amount and source details without sensitive field access', async () => {
        const app = await appForTest();
        const checked = await checkPlatformOrderImport(app.locals.stagingDatabase, [{ 平台订单号: 'ORDER-MASK', 付款时间: '2026-06-01', 买家实付: '99.00' }], input, actor, 'secret/orders.xlsx');
        await confirmPlatformOrderImport(app.locals.stagingDatabase, checked.batchId, actor);
        expect(await listPlatformOrderBatches(app.locals.stagingDatabase)).toEqual([expect.objectContaining({ amountField: '买家实付', sourceFilename: 'orders.xlsx', rowCount: 1 })]);
        expect(await getPlatformOrder(app.locals.stagingDatabase, { platform: '抖音', shopId: 'SHOP-SELF', orderNo: 'ORDER-MASK' }, false)).toMatchObject({ amountCents: null, amountMasked: true, source: undefined });
    });
    it('supports XLSX check, list and confirm APIs with permissions and the future gate', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const file = workbookBuffer([
            ['平台订单号', '付款时间', '买家实付', '退款状态'],
            [{ numeric: '1234567890123456789012345' }, { numeric: 46192 }, '42.40', '无退款']
        ]);
        const checked = await request(app).post('/api/platform-order-import/check-file?platform=%E6%8A%96%E9%9F%B3&shopId=SHOP-SELF&settlementMonth=2026-06&amountField=%E4%B9%B0%E5%AE%B6%E5%AE%9E%E4%BB%98&sourceFilename=orders.xlsx')
            .set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(file).expect(201);
        expect(checked.body.data.rows[0]).toMatchObject({ orderNo: '1234567890123456789012345', amountCents: 4240 });
        await request(app).post(`/api/platform-order-import/${checked.body.data.batchId as string}/confirm`).set('Authorization', `Bearer ${token}`).send({}).expect(200);
        expect(await app.locals.stagingDatabase.database.prepare('SELECT normalized_order_no FROM platform_orders WHERE order_no = ?').get('1234567890123456789012345')).toEqual({ normalized_order_no: '1234567890123456789012345' });
        expect(await app.locals.stagingDatabase.database.prepare('SELECT status FROM staged_sales_orders WHERE order_no = ?').get('1234567890123456789012345')).toEqual({ status: 'waiting_outbound' });
        await request(app).get('/api/platform-order-import/batches').set('Authorization', `Bearer ${token}`).expect(200);
        const disabled = await appForTest(false);
        const disabledToken = await adminToken(disabled);
        await request(disabled).post('/api/platform-order-import/check-file?platform=x&shopId=SHOP-SELF&settlementMonth=2026-06&amountField=x')
            .set('Authorization', `Bearer ${disabledToken}`).set('Content-Type', 'application/octet-stream').send(file).expect(404);
        await request(app).post('/api/platform-order-import/check-file?platform=x&shopId=SHOP-SELF&settlementMonth=2026-06&amountField=x')
            .set('Content-Type', 'application/octet-stream').send(file).expect(401);
    });
    it('allows the sales assistant to import while supply-chain users can only be denied', async () => {
        const app = await appForTest();
        const salesAssistant = await resetToken(app, 'wangjiaojiao', 'Assistant456!');
        const supplyChain = await resetToken(app, 'liuxiaoyang', 'Supply456!');
        const file = workbookBuffer([
            ['平台订单号', '付款时间', '买家实付'],
            ['ROLE-ORDER-1', '2026-06-20', '12.34']
        ]);
        const path = '/api/platform-order-import/check-file?platform=%E6%8A%96%E9%9F%B3&shopId=SHOP-SELF&settlementMonth=2026-06&amountField=%E4%B9%B0%E5%AE%B6%E5%AE%9E%E4%BB%98';
        const checked = await request(app).post(path).set('Authorization', `Bearer ${salesAssistant}`)
            .set('Content-Type', 'application/octet-stream').send(file).expect(201);
        await request(app).post(`/api/platform-order-import/${checked.body.data.batchId as string}/confirm`)
            .set('Authorization', `Bearer ${salesAssistant}`).send({}).expect(200);
        await request(app).post(path).set('Authorization', `Bearer ${supplyChain}`)
            .set('Content-Type', 'application/octet-stream').send(file).expect(403);
        await request(app).get('/api/platform-order-import/batches').set('Authorization', `Bearer ${supplyChain}`).expect(403);
    });
    it('includes redacted platform batches in the shared sales-data task history', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const checked = await checkPlatformOrderImport(app.locals.stagingDatabase, [
            { 平台订单号: 'HISTORY-ORDER', 付款时间: '2026-06-20', 买家实付: '12.34' }
        ], input, actor, 'private/platform-orders.xlsx');
        await confirmPlatformOrderImport(app.locals.stagingDatabase, checked.batchId, actor);
        const adminHistory = await request(app).get('/api/sales-data/tasks').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(adminHistory.body.data).toEqual(expect.arrayContaining([expect.objectContaining({
                batchId: checked.batchId,
                taskType: 'platform_order',
                taskLabel: '平台订单',
                platform: '抖音',
                shopId: 'SHOP-SELF',
                shopName: '自营旗舰店',
                sourceFilename: 'platform-orders.xlsx',
                settlementMonth: '2026-06',
                status: 'confirmed',
                rowCount: 1,
                issueCount: 0
            })]));
        // Task-history reader fixture keeps sensitive import fields ungranted.
        await app.locals.stagingDatabase.database.prepare("UPDATE roles SET permissions_json = (permissions_json::jsonb || '[\"salesData.view\"]'::jsonb)::text WHERE id = 'supervisor'").run();
        const viewer = await resetToken(app, 'liangpan', 'Supervisor456!');
        const viewerHistory = await request(app).get('/api/sales-data/tasks').set('Authorization', `Bearer ${viewer}`).expect(200);
        const platformTask = viewerHistory.body.data.find((task: {
            batchId: string;
        }) => task.batchId === checked.batchId);
        expect(platformTask).toMatchObject({ sourceFilename: '源文件已隐藏', sourceMasked: true, rowCount: 1 });
        expect(JSON.stringify(platformTask)).not.toMatch(/private|platform-orders\.xlsx|HISTORY-ORDER|1234|amountCents|rows/);
    });
});
