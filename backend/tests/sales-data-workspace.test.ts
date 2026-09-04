import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { clearSalesDataWorkspaceAmountCache, getSalesDataWorkspaceAmounts, listOutboundDashboardLines } from '../src/workflows/outboundImport.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('sales data workspace amounts', () => {
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    const dirs: string[] = [];
    afterEach(async () => {
        clearSalesDataWorkspaceAmountCache();
        for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
        for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });

    it('reuses one amount read model across granularities and concurrent requests', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        clearSalesDataWorkspaceAmountCache();
        const originalPrepare = db.database.prepare.bind(db.database);
        let amountSourceReads = 0;
        db.database.prepare = (sql) => {
            if (sql.includes("COALESCE(batch.source_filename, '') AS source_filename")) amountSourceReads += 1;
            return originalPrepare(sql);
        };

        const base = { dateFrom: '2026-07-01', dateTo: '2026-07-31' };
        const [day, week] = await Promise.all([
            getSalesDataWorkspaceAmounts(db, { ...base, granularity: 'day' }),
            getSalesDataWorkspaceAmounts(db, { ...base, granularity: 'week' })
        ]);
        const month = await getSalesDataWorkspaceAmounts(db, { ...base, granularity: 'month' });

        expect(day.summary.salesAmountCents).toBe(22000);
        expect(week.summary.salesAmountCents).toBe(22000);
        expect(month.summary.salesAmountCents).toBe(22000);
        expect(amountSourceReads).toBe(1);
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

    it('isolates reconciliation grants, masks amounts, checks writes, and retires allocation writes', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        // Use an activated account with a purpose-built role whose only page is reconciliation.
        await db.database.prepare("UPDATE users SET data_json = data_json || '{\"passwordResetRequired\":false}'::jsonb WHERE id = 'U-SA-01'").run();
        const setPermissions = async (permissions: string[], visiblePages = ['sales.sales-reconciliation']) => {
            await db.database.prepare("UPDATE roles SET permissions_json = ?, data_json = data_json || ?::jsonb WHERE id = 'sales_assistant'")
                .run(JSON.stringify(permissions), JSON.stringify({ visiblePages }));
        };
        await db.database.prepare("UPDATE warehouse_outbound_lines SET data_json = data_json || ?::jsonb WHERE id = 'OUT-LINE'")
            .run(JSON.stringify({ sourceValues: { 客服备注: '原表专属暗号', 支付金额: '87654321' } }));
        await setPermissions(['reconciliation.view']);
        const token = await login(app, 'wangjiaojiao', 'Demo123!');
        const get = (path: string) => request(app).get(path).set('Authorization', `Bearer ${token}`);
        const lines = await get('/api/reconciliation/lines').expect(200);
        expect(lines.body.data).toHaveLength(3);
        expect(lines.body.data.every((row: Record<string, unknown>) => row.amountCents === undefined && row.reconciledAmountCents === undefined)).toBe(true);
        expect(lines.body.data.every((row: Record<string, unknown>) => row.sourceValues === undefined)).toBe(true);
        const hiddenSourceSearch = await get('/api/reconciliation/lines?search=原表专属暗号').expect(200);
        expect(hiddenSourceSearch.body.data).toEqual([]);
        await get('/api/reconciliation/filters').expect(200);
        await get('/api/outbound-dashboard/lines').expect(403);
        await get('/api/outbound-dashboard/reconciliation-summary').expect(403);
        await get('/api/outbound-dashboard/lines/export?dateFrom=2026-07-01&dateTo=2026-07-31').expect(403);
        await request(app).patch('/api/outbound-dashboard/lines/OUT-LINE/remark').set('Authorization', `Bearer ${token}`).send({ optionId: null }).expect(403);
        await setPermissions(['reconciliation.view', 'reconciliation.amount.field.view', 'reconciliation.edit', 'reconciliation.settings.manage', 'reconciliation.export']);
        const amountLines = await get('/api/reconciliation/lines').expect(200);
        expect(amountLines.body.data.find((row: { id: string }) => row.id === 'OUT-LINE').amountCents).toBe(10000);
        await get('/api/outbound-dashboard/lines').expect(403);
        await get('/api/channel-quotes').expect(403);
        await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`).send({}).expect(403);
        const project = await request(app).post('/api/outbound-dashboard/remark-options').set('Authorization', `Bearer ${token}`)
            .send({ label: '独立权限核验', amountRule: 'manual_actual' }).expect(200);
        await request(app).patch('/api/outbound-dashboard/lines/OUT-LINE/remark').set('Authorization', `Bearer ${token}`)
            .send({ optionId: project.body.data.id, amountInputCents: 9000 }).expect(200);
        await get('/api/outbound-dashboard/reconciliation-summary?dateFrom=2026-07-01&dateTo=2026-07-31').expect(200);
        const hiddenSummary = await get('/api/outbound-dashboard/reconciliation-summary?dateFrom=2026-07-01&dateTo=2026-07-31&search=原表专属暗号').expect(200);
        expect(hiddenSummary.body.data.totalRows).toBe(0);
        const exportXml = async () => {
            const exported = await get('/api/outbound-dashboard/lines/export?dateFrom=2026-07-01&dateTo=2026-07-31').buffer(true)
                .parse((response, callback) => { const chunks: Buffer[] = []; response.on('data', (chunk: Buffer) => chunks.push(chunk)); response.on('end', () => callback(null, Buffer.concat(chunks))); }).expect(200);
            return Object.entries(unzipSync(exported.body as Uint8Array)).filter(([path]) => path.endsWith('.xml'))
                .map(([, bytes]) => strFromU8(bytes)).join('\n');
        };
        const maskedExport = await exportXml();
        expect(maskedExport).not.toContain('客服备注');
        expect(maskedExport).not.toContain('原表专属暗号');
        await setPermissions(['reconciliation.view', 'reconciliation.source.field.view', 'reconciliation.export']);
        const sourceOnly = await get('/api/reconciliation/lines?search=原表专属暗号').expect(200);
        expect(sourceOnly.body.data).toHaveLength(1);
        expect(sourceOnly.body.data[0].sourceValues).toEqual({ 客服备注: '原表专属暗号' });
        expect((await get('/api/reconciliation/lines?search=87654321').expect(200)).body.data).toEqual([]);
        const sourceExport = await exportXml();
        expect(sourceExport).toContain('客服备注');
        expect(sourceExport).toContain('原表专属暗号');
        expect(sourceExport).not.toContain('87654321');
        await setPermissions(['reconciliation.view', 'reconciliation.source.field.view', 'reconciliation.amount.field.view', 'reconciliation.edit']);
        const visibleSummary = await get('/api/outbound-dashboard/reconciliation-summary?dateFrom=2026-07-01&dateTo=2026-07-31&search=原表专属暗号').expect(200);
        expect(visibleSummary.body.data.totalRows).toBe(1);
        await request(app).put('/api/outbound-dashboard/amount-groups/unused/allocations').set('Authorization', `Bearer ${token}`).send({ allocations: [] }).expect(410);
        await setPermissions(['reconciliation.view', 'reconciliation.amount.field.view'], ['sales.sales-volume']);
        await get('/api/reconciliation/lines').expect(403);
    });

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
        const exportedLines = await request(app).get('/api/outbound-dashboard/lines/export?dateFrom=2026-07-01&dateTo=2026-07-31&page=2&pageSize=1')
            .set('Authorization', `Bearer ${admin}`)
            .buffer(true)
            .parse((response, callback) => {
                const chunks: Buffer[] = [];
                response.on('data', (chunk: Buffer) => chunks.push(chunk));
                response.on('end', () => callback(null, Buffer.concat(chunks)));
            })
            .expect(200);
        expect(exportedLines.headers['content-type']).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        expect(exportedLines.headers['content-disposition']).toContain("filename*=UTF-8''");
        expect(Buffer.isBuffer(exportedLines.body)).toBe(true);
        const workbook = unzipSync(exportedLines.body as Uint8Array);
        const workbookXml = Object.entries(workbook)
            .filter(([path]) => path.endsWith('.xml'))
            .map(([, bytes]) => strFromU8(bytes))
            .join('\n');
        expect(workbookXml).toContain('月度出库对账');
        expect(workbookXml).toContain('ORDER-1');
        expect(workbookXml).toContain('ORDER-2');
        const missingExportRange = await request(app).get('/api/outbound-dashboard/lines/export')
            .set('Authorization', `Bearer ${admin}`).expect(422);
        expect(missingExportRange.body.error.code).toBe('OUTBOUND_EXPORT_DATE_RANGE_INVALID');
        const crossMonthExportRange = await request(app).get('/api/outbound-dashboard/lines/export?dateFrom=2026-07-31&dateTo=2026-08-01')
            .set('Authorization', `Bearer ${admin}`).expect(422);
        expect(crossMonthExportRange.body.error.code).toBe('OUTBOUND_EXPORT_DATE_RANGE_INVALID');
        await expect(listOutboundDashboardLines(
            app.locals.stagingDatabase as StagingDatabase,
            { dateFrom: '2026-07-01', dateTo: '2026-07-31' },
            true,
            { allRows: true, maxRows: 2 }
        )).rejects.toMatchObject({ code: 'OUTBOUND_EXPORT_ROW_LIMIT_EXCEEDED', statusCode: 422 });
        const goodsFiltered = await request(app).get('/api/sales-data-workspace/amounts?salesUnitId=SU-A')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(goodsFiltered.body.data.summary.salesAmountCents).toBe(10000);

        const initialSupplyToken = await login(app, 'liuxiaoyang', 'Demo123!');
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initialSupplyToken}`)
            .send({ currentPassword: 'Demo123!', newPassword: 'SalesDetailSupply123!' }).expect(200);
        const supplyToken = await login(app, 'liuxiaoyang', 'SalesDetailSupply123!');
        await request(app).get('/api/sales-data-workspace/amounts')
            .set('Authorization', `Bearer ${supplyToken}`).expect(403);
        await request(app).get('/api/outbound-dashboard/lines/export?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${supplyToken}`).expect(403);
    });

    it('counts one amount per repeated order and package while preserving every quantity row', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare("UPDATE warehouse_outbound_lines SET data_json = ? WHERE id = 'OUT-LINE'")
            .run(JSON.stringify({ sourceAmountCents: 10000, sourceAmountField: '销售金额', amountGranularity: 'package', warehouseSalesRuleId: 'RULE-A' }));
        await db.database.prepare(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
           outbound_date, order_no, normalized_order_no, express_no, status, data_json)
          VALUES ('OUT-LINE-DUP', 'OBI-A', 'WH-A', 'SHOP-A', 'SU-A', '品牌旗舰店', 'SKU-A', 1,
           '2026-07-02', 'ORDER-1', 'order-1', 'EXP-1', 'active', ?)`)
            .run(JSON.stringify({ sourceAmountCents: 10000, sourceAmountField: '销售金额', amountGranularity: 'package', warehouseSalesRuleId: 'RULE-A' }));
        const admin = await login(app, 'junyu', 'Admin123321');
        const amountResponse = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(amountResponse.body.data.summary).toEqual(expect.objectContaining({
            salesAmountCents: 22000,
            amountIdentityConflict: 0
        }));

        const summaryResponse = await request(app).get('/api/outbound-dashboard/summary?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(summaryResponse.body.data.totalQuantity).toBe(4);

        const detailResponse = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&amountIssue=conflict&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(detailResponse.body.meta).toEqual(expect.objectContaining({ total: 0, page: 1, pageSize: 50 }));
        const initialDetails = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        const repeatedRows = initialDetails.body.data.filter((row: { orderNo: string }) => row.orderNo === 'ORDER-1');
        expect(repeatedRows).toEqual([
            expect.objectContaining({ amountStatus: 'package_shared', orderNo: 'ORDER-1' }),
            expect.objectContaining({ amountStatus: 'package_shared', orderNo: 'ORDER-1' })
        ]);
        expect(repeatedRows.every((row: Record<string, unknown>) => !row.amountIssueType && !row.amountIssueResolution)).toBe(true);

        await db.database.prepare(`INSERT INTO outbound_line_duplicate_resolutions
          (issue_id, decision, canonical_line_id, line_ids_json, resolved_by)
          VALUES ('LEGACY-MERGE', 'merge', 'OUT-LINE', ?, 'legacy-user')`)
            .run(JSON.stringify(['OUT-LINE', 'OUT-LINE-DUP']));
        const afterLegacyMerge = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(afterLegacyMerge.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 22000, amountIdentityConflict: 0 }));
        const afterLegacyMergeSummary = await request(app).get('/api/outbound-dashboard/summary?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(afterLegacyMergeSummary.body.data.totalQuantity).toBe(4);
        await request(app).post('/api/outbound-dashboard/duplicate-issues/LEGACY-MERGE/resolve')
            .set('Authorization', `Bearer ${admin}`).send({ decision: 'merge', canonicalLineId: 'OUT-LINE' }).expect(409)
            .expect((response) => expect(response.body.error.code).toBe('DUPLICATE_RESOLUTION_DISABLED'));

        const initialSupplyToken = await login(app, 'liuxiaoyang', 'Demo123!');
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initialSupplyToken}`)
            .send({ currentPassword: 'Demo123!', newPassword: 'SalesDetailSupply123!' }).expect(200);
        const supplyToken = await login(app, 'liuxiaoyang', 'SalesDetailSupply123!');
        await request(app).post('/api/outbound-dashboard/duplicate-issues/LEGACY-MERGE/resolve')
            .set('Authorization', `Bearer ${supplyToken}`).send({ decision: 'independent' }).expect(403);
        const supplyResponse = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${supplyToken}`).expect(200);
        expect(supplyResponse.body.data).toHaveLength(4);
        expect(supplyResponse.body.data[0]).not.toHaveProperty('amountCents');
        expect(supplyResponse.body.data[0]).not.toHaveProperty('amountStatus');
    });

    it('preserves three quantity rows while counting their shared package amount once', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare("UPDATE warehouse_outbound_lines SET data_json = ? WHERE id = 'OUT-LINE'")
            .run(JSON.stringify({ sourceAmountCents: 10000, sourceAmountField: '销售金额', amountGranularity: 'package', warehouseSalesRuleId: 'RULE-A' }));
        for (const id of ['OUT-LINE-DUP-A', 'OUT-LINE-DUP-B']) {
            await db.database.prepare(`INSERT INTO warehouse_outbound_lines
              (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
               outbound_date, order_no, normalized_order_no, express_no, status, data_json)
              VALUES (?, 'OBI-A', 'WH-A', 'SHOP-A', 'SU-A', '品牌旗舰店', 'SKU-A', 1,
               '2026-07-02', 'ORDER-1', 'order-1', 'EXP-1', 'active', ?)`).run(id, JSON.stringify({
                sourceAmountCents: 10000, sourceAmountField: '销售金额', amountGranularity: 'package', warehouseSalesRuleId: 'RULE-A'
            }));
        }
        const admin = await login(app, 'junyu', 'Admin123321');
        const conflicts = await request(app).get('/api/outbound-dashboard/lines?amountIssue=conflict&page=1&pageSize=10&allIssues=true')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(conflicts.body.meta).toEqual(expect.objectContaining({ total: 0, page: 1, pageSize: 1 }));
        expect(conflicts.body.data).toEqual([]);
        const unsupportedAllIssues = await request(app).get('/api/outbound-dashboard/lines?amountIssue=unknown&page=2&pageSize=10&allIssues=true')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(unsupportedAllIssues.body.meta).toEqual(expect.objectContaining({ total: 5, page: 2, pageSize: 10 }));
        expect(unsupportedAllIssues.body.data).toHaveLength(0);

        const defaultDetails = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&page=1&pageSize=100')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        const repeatedRows = defaultDetails.body.data.filter((row: { orderNo: string }) => row.orderNo === 'ORDER-1');
        expect(repeatedRows).toHaveLength(3);
        expect(repeatedRows.every((row: Record<string, unknown>) => row.amountStatus === 'package_shared' && !row.amountIssueId && !row.amountIssueType)).toBe(true);

        const amounts = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(amounts.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 22000, amountIdentityConflict: 0 }));
    });

    it('counts a package amount from the four-part amount identity even when SKU attribution is missing', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
           outbound_date, order_no, normalized_order_no, express_no, status, data_json)
          VALUES ('OUT-AMOUNT-NO-SKU', 'OBI-A', 'WH-A', 'SHOP-A', NULL, '品牌旗舰店', NULL, 1,
           '2026-07-04', 'ORDER-NO-SKU', 'order-no-sku', 'EXP-NO-SKU', 'active', ?)`)
            .run(JSON.stringify({ sourceAmountCents: 500, sourceAmountField: '销售金额', amountGranularity: 'package', warehouseSalesRuleId: 'RULE-A' }));
        const admin = await login(app, 'junyu', 'Admin123321');
        const amounts = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(amounts.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 22500, amountIdentityConflict: 0 }));
        const details = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(details.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ orderNo: 'ORDER-NO-SKU', amountStatus: 'package_shared', amountCents: 500 })
        ]));
    });

    it('preserves different historical per-line amounts within one package until explicit normalization', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
           outbound_date, order_no, normalized_order_no, express_no, status, data_json)
          VALUES ('OUT-LEGACY-LINE-B', 'OBI-A', 'WH-A', 'SHOP-A', 'SU-B', '品牌旗舰店', 'SKU-B', 1,
           '2026-07-02', 'ORDER-1', 'order-1', 'EXP-1', 'active', ?)`)
            .run(JSON.stringify({ sourceAmountCents: 2500, sourceAmountField: '销售金额', amountGranularity: 'line', warehouseSalesRuleId: 'RULE-A' }));
        const admin = await login(app, 'junyu', 'Admin123321');
        const amounts = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(amounts.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 24500, amountIdentityConflict: 0 }));
        const details = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        const legacyRows = details.body.data.filter((row: { orderNo: string }) => row.orderNo === 'ORDER-1');
        expect(legacyRows).toEqual(expect.arrayContaining([
            expect.objectContaining({ amountStatus: 'included', amountCents: 10000 }),
            expect.objectContaining({ amountStatus: 'included', amountCents: 2500 })
        ]));
    });

    it('fails closed when one package mixes historical line and current package snapshots', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
           outbound_date, order_no, normalized_order_no, express_no, status, data_json)
          VALUES ('OUT-MIXED-PACKAGE', 'OBI-A', 'WH-A', 'SHOP-A', 'SU-B', '品牌旗舰店', 'SKU-B', 1,
           '2026-07-02', 'ORDER-1', 'order-1', 'EXP-1', 'active', ?)`)
            .run(JSON.stringify({ sourceAmountCents: 10000, sourceAmountField: '销售金额', amountGranularity: 'package', warehouseSalesRuleId: 'RULE-A' }));
        const admin = await login(app, 'junyu', 'Admin123321');
        const amounts = await request(app).get('/api/sales-data-workspace/amounts?dateFrom=2026-07-01&dateTo=2026-07-31')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(amounts.body.data.summary).toEqual(expect.objectContaining({ salesAmountCents: 12000, amountIdentityConflict: 2 }));
        const conflicts = await request(app).get('/api/outbound-dashboard/lines?dateFrom=2026-07-01&dateTo=2026-07-31&amountIssue=conflict&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(conflicts.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ orderNo: 'ORDER-1', amountIssueType: 'mixed_granularity' }),
            expect.objectContaining({ orderNo: 'ORDER-1', amountIssueType: 'mixed_granularity' })
        ]));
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

    it('creates reusable reconciliation remarks, exposes them on searched lines, audits changes, and respects month close', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        const admin = await login(app, 'junyu', 'Admin123321');

        const created = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${admin}`).send({ label: '破损' }).expect(200);
        expect(created.body.data).toMatchObject({ label: '破损', createdBy: '王钧宇' });
        const duplicate = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${admin}`).send({ label: ' 破损 ' }).expect(200);
        expect(duplicate.body.data.id).toBe(created.body.data.id);

        await request(app).patch('/api/outbound-dashboard/lines/OUT-LINE/remark')
            .set('Authorization', `Bearer ${admin}`).send({ optionId: created.body.data.id }).expect(200)
            .expect((response) => expect(response.body.data).toMatchObject({ lineId: 'OUT-LINE', remarkLabel: '破损' }));

        const searched = await request(app).get('/api/outbound-dashboard/lines?search=破损&page=1&pageSize=50')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(searched.body.meta.total).toBe(1);
        expect(searched.body.data[0]).toMatchObject({ id: 'OUT-LINE', remarkOptionId: created.body.data.id, remarkLabel: '破损' });
        const selectedRemark = await request(app).get(`/api/outbound-dashboard/lines?remarkOptionId=${created.body.data.id}`)
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(selectedRemark.body.meta.total).toBe(1);
        expect(selectedRemark.body.data[0]).toMatchObject({ id: 'OUT-LINE', remarkLabel: '破损' });
        const withRemark = await request(app).get('/api/outbound-dashboard/lines?remarkOptionId=__set__')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(withRemark.body.meta.total).toBe(1);
        const withoutRemark = await request(app).get('/api/outbound-dashboard/lines?remarkOptionId=__none__')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(withoutRemark.body.meta.total).toBe(2);
        expect(withoutRemark.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: 'OUT-PACKAGE-A', remarkOptionId: '' }),
            expect.objectContaining({ id: 'OUT-PACKAGE-B', remarkOptionId: '' })
        ]));
        const options = await request(app).get('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${admin}`).expect(200);
        expect(options.body.data).toEqual([expect.objectContaining({ id: created.body.data.id, label: '破损' })]);
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action IN ('创建出库备注选项', '更新出库行备注')").get()).toEqual({ count: 2 });

        await db.database.prepare(`INSERT INTO month_close_batches
          (id, settlement_month, locked, status, diff_json, data_json)
          VALUES ('MC-LOCKED-2026-07', '2026-07', 1, 'locked', '{}', '{}')`).run();
        await request(app).patch('/api/outbound-dashboard/lines/OUT-LINE/remark')
            .set('Authorization', `Bearer ${admin}`).send({ optionId: '' }).expect(409)
            .expect((response) => expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED'));
        expect(await db.database.prepare('SELECT option_label_snapshot FROM outbound_line_remarks WHERE line_id = ?').get('OUT-LINE')).toEqual({ option_label_snapshot: '破损' });
    });

    it('takes the settlement-month lock before the outbound row when saving a remark', async () => {
        const app = await setup();
        const db = app.locals.stagingDatabase as StagingDatabase;
        const admin = await login(app, 'junyu', 'Admin123321');
        const created = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${admin}`).send({ label: '并发验收备注' }).expect(200);
        const blocker = await db.pool.connect();
        const originalQuery = db.query;
        let reachedMonthLock!: () => void;
        const monthLockReached = new Promise<void>((resolve) => { reachedMonthLock = resolve; });
        db.query = (sql, values) => {
            if (sql.includes('pg_advisory_xact_lock') && values?.[0] === 'settlement-month:2026-07') reachedMonthLock();
            return originalQuery(sql, values);
        };
        try {
            await blocker.query('BEGIN');
            await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['settlement-month:2026-07']);
            const saveRemark = request(app).patch('/api/outbound-dashboard/lines/OUT-LINE/remark')
                .set('Authorization', `Bearer ${admin}`).send({ optionId: created.body.data.id })
                .then((response) => response);
            await monthLockReached;
            // This is the replacement lock order. It must not wait on a row already held by the remark writer.
            await blocker.query("SELECT id FROM warehouse_outbound_lines WHERE id = 'OUT-LINE' FOR UPDATE");
            await blocker.query('COMMIT');
            expect((await saveRemark).status).toBe(200);
            expect(await db.database.prepare('SELECT option_label_snapshot FROM outbound_line_remarks WHERE line_id = ?').get('OUT-LINE'))
                .toEqual({ option_label_snapshot: '并发验收备注' });
        } finally {
            db.query = originalQuery;
            await blocker.query('ROLLBACK').catch(() => undefined);
            blocker.release();
        }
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
