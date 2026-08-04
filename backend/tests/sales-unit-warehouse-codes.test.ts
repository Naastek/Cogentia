import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from './helpers/request.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('sales-unit warehouse code import API', () => {
    type TestApp = Awaited<ReturnType<typeof createApp>>;
    const apps: TestApp[] = [];
    const dirs: string[] = [];
    afterEach(async () => {
        for (const app of apps.splice(0)) {
            await app.locals.stagingDatabase?.close();
        }
        for (const dir of dirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });
    async function appForTest() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-warehouse-codes-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')) });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        apps.push(app);
        return app;
    }
    async function tokenFor(app: TestApp, loginAccount: string, password = 'Demo123!') {
        const response = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
        return response.body.data.token as string;
    }
    async function adminToken(app: TestApp) {
        return await tokenFor(app, 'junyu', 'Admin123321');
    }
    async function activatedTokenFor(app: TestApp, loginAccount: string, nextPassword: string) {
        const initialToken = await tokenFor(app, loginAccount);
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initialToken}`).send({ currentPassword: 'Demo123!', newPassword: nextPassword }).expect(200);
        return await tokenFor(app, loginAccount, nextPassword);
    }
    async function createSalesUnit(app: TestApp, token: string, suffix: string, name: string, status = '启用') {
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({ productCode: `WHC-${suffix}`, productName: `仓编基础产品 ${suffix}` })
            .expect(201);
        const productId = product.body.data.productId as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId, salesUnitCode: `SU-WHC-${suffix}`, name, status, components: [{ productId, quantity: 1 }] })
            .expect(201);
        return salesUnit.body.data as {
            salesUnitId: string;
            name: string;
        };
    }
    async function insertWarehouseCode(app: TestApp, input: {
        id: string;
        productName: string;
        shippingCode: string;
        warehouseId: string;
        warehouseName: string;
        salesUnitId?: string | null;
        unmatchedSalesUnit?: boolean;
    }) {
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_unit_warehouse_codes (id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(input.id, input.shippingCode, input.productName, input.warehouseId, input.salesUnitId ?? null, '有效', JSON.stringify({
            id: input.id,
            productName: input.productName,
            shippingCode: input.shippingCode,
            warehouseId: input.warehouseId,
            warehouseName: input.warehouseName,
            salesUnitId: input.salesUnitId ?? null,
            unmatchedSalesUnit: input.unmatchedSalesUnit === true,
            status: '有效'
        }));
    }
    it('previews create/update/unchanged/error rows and validation failures', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const salesUnit = await createSalesUnit(app, admin, 'A', '仓编商品 A');
        await insertWarehouseCode(app, {
            id: 'SUWC-EXISTING-A',
            productName: '仓编商品 A',
            shippingCode: 'SHIP-UNCHANGED',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: salesUnit.salesUnitId
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-EXISTING-B',
            productName: '旧商品名',
            shippingCode: 'SHIP-UPDATE',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            rows: [
                { rowNo: 2, productName: '仓编商品 A', shippingCode: 'SHIP-CREATE', warehouseName: '安徽滁州润佳' },
                { rowNo: 3, productName: '仓编商品 A', shippingCode: 'SHIP-UPDATE', warehouseName: '湖南郴州景发' },
                { rowNo: 4, productName: '仓编商品 A', shippingCode: 'SHIP-UNCHANGED', warehouseName: '安徽滁州润佳' },
                { rowNo: 5, productName: '仓编商品 A', shippingCode: 'SHIP-MISSING-WH', warehouseName: '不存在仓库' },
                { rowNo: 6, productName: '', shippingCode: 'SHIP-EMPTY-NAME', warehouseName: '安徽滁州润佳' },
                { rowNo: 7, productName: '仓编商品 A', shippingCode: '   ', warehouseName: '安徽滁州润佳' },
                { rowNo: 8, productName: '仓编商品 A', shippingCode: 'SHIP-DUP', warehouseName: '安徽滁州润佳' },
                { rowNo: 9, productName: '仓编商品 A', shippingCode: 'SHIP-DUP', warehouseName: '安徽滁州润佳' },
                { rowNo: 10, productName: '仓编商品 A', warehouseName: '安徽滁州润佳' }
            ]
        })
            .expect(200);
        const rows = preview.body.data.rows as Array<{
            rowNo: number;
            action: string;
            errors: string[];
            warehouseId?: string;
            existing?: unknown;
            next?: unknown;
        }>;
        expect(preview.body.data.counts).toEqual({ total: 9, create: 1, update: 1, unchanged: 1, error: 6 });
        expect(rows[0]).toMatchObject({ rowNo: 2, action: 'create', warehouseId: 'WH-AH-CZ' });
        expect(rows[0].next).toMatchObject({ salesUnitId: salesUnit.salesUnitId });
        expect(rows[1]).toMatchObject({ rowNo: 3, action: 'update', warehouseId: 'WH-HN-CZ' });
        expect(rows[1].existing).toMatchObject({ productName: '旧商品名', warehouseId: 'WH-AH-CZ' });
        expect(rows[2]).toMatchObject({ rowNo: 4, action: 'unchanged', warehouseId: 'WH-AH-CZ' });
        expect(rows[3].errors.join('\n')).toContain('仓库不存在');
        expect(rows[4].errors.join('\n')).toContain('货品名称不能为空');
        expect(rows[5].errors.join('\n')).toContain('货品编号不能为空');
        expect(rows[6].errors.join('\n')).toContain('货品编号在导入文件中重复');
        expect(rows[7].errors.join('\n')).toContain('货品编号在导入文件中重复');
        expect(rows[8].errors.join('\n')).toContain('缺列');
    });
    it('uses the selected goods id and reports how confirmed outbound rows relate to the current mapping', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const oldSalesUnit = await createSalesUnit(app, admin, 'SELECTED-OLD', '同名货品');
        const selectedSalesUnit = await createSalesUnit(app, admin, 'SELECTED-NEW', '同名货品');
        await insertWarehouseCode(app, {
            id: 'SUWC-SELECTED-GOODS',
            productName: '同名货品',
            shippingCode: 'SHIP-SELECTED-GOODS',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: oldSalesUnit.salesUnitId
        });
        await app.locals.stagingDatabase.database.prepare(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, sales_unit_id, source_sku_code, quantity, outbound_date, status, data_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`)
            .run('WOL-SELECTED-GOODS', 'OBI-SELECTED-GOODS', 'WH-AH-CZ', oldSalesUnit.salesUnitId, 'SHIP-SELECTED-GOODS', 3, '2026-07-08', '{}');

        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{
                rowNo: 1,
                productName: '同名货品',
                shippingCode: 'SHIP-SELECTED-GOODS',
                warehouseName: '安徽滁州润佳',
                salesUnitId: selectedSalesUnit.salesUnitId
            }] })
            .expect(200);
        expect(preview.body.data.rows[0]).toMatchObject({
            action: 'update',
            salesUnitId: selectedSalesUnit.salesUnitId,
            next: { salesUnitId: selectedSalesUnit.salesUnitId }
        });

        await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: preview.body.data.rows })
            .expect(200);

        const mappings = await request(app)
            .get('/api/sales-units/warehouse-codes')
            .set('Authorization', `Bearer ${admin}`)
            .expect(200);
        expect(mappings.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({
                shippingCode: 'SHIP-SELECTED-GOODS',
                salesUnitId: selectedSalesUnit.salesUnitId,
                goodsCode: 'SU-WHC-SELECTED-NEW',
                activeRecordCount: 1,
                historicalRecordCount: 1,
                historicalDifferentCount: 1,
                latestBatchId: 'OBI-SELECTED-GOODS'
            })
        ]));
        expect(await app.locals.stagingDatabase.database.prepare('SELECT sales_unit_id FROM warehouse_outbound_lines WHERE id = ?').get('WOL-SELECTED-GOODS'))
            .toEqual({ sales_unit_id: oldSalesUnit.salesUnitId });
    });
    it('confirms selected valid rows atomically', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const salesUnit = await createSalesUnit(app, admin, 'B', '仓编商品 B');
        await insertWarehouseCode(app, {
            id: 'SUWC-EXISTING-C',
            productName: '仓编商品 B',
            shippingCode: 'SHIP-SKIP',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: salesUnit.salesUnitId
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-EXISTING-D',
            productName: '待覆盖商品',
            shippingCode: 'SHIP-OVERWRITE',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        const confirm = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            rows: [
                { rowNo: 2, action: 'create', productName: '仓编商品 B', shippingCode: 'SHIP-NEW', warehouseName: '湖南郴州景发' },
                { rowNo: 3, action: 'update', productName: '仓编商品 B', shippingCode: 'SHIP-OVERWRITE', warehouseName: '湖南郴州景发' },
                { rowNo: 4, action: 'unchanged', productName: '仓编商品 B', shippingCode: 'SHIP-SKIP', warehouseName: '安徽滁州润佳' },
                { rowNo: 5, action: 'create', productName: '未选中行', shippingCode: 'SHIP-IGNORED', warehouseName: '安徽滁州润佳', selected: false }
            ]
        })
            .expect(200);
        expect(confirm.body.data).toEqual({ created: 1, updated: 1, skipped: 1 });
        const storedMappings = await app.locals.stagingDatabase.database
            .prepare('SELECT product_name, shipping_code, warehouse_id FROM sales_unit_warehouse_codes ORDER BY shipping_code')
            .all();
        expect(storedMappings).toEqual([
            { product_name: '仓编商品 B', shipping_code: 'SHIP-NEW', warehouse_id: 'WH-HN-CZ' },
            { product_name: '仓编商品 B', shipping_code: 'SHIP-OVERWRITE', warehouse_id: 'WH-HN-CZ' },
            { product_name: '仓编商品 B', shipping_code: 'SHIP-SKIP', warehouse_id: 'WH-AH-CZ' }
        ]);
        const salesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${admin}`).expect(200);
        const listedSalesUnit = salesUnits.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnit.salesUnitId);
        expect(listedSalesUnit).toMatchObject({ salesUnitId: salesUnit.salesUnitId, name: '仓编商品 B' });
        expect(listedSalesUnit).not.toHaveProperty('warehouseCodeCount');
        expect(listedSalesUnit).not.toHaveProperty('warehouseCodeSummary');
        expect(listedSalesUnit).not.toHaveProperty('warehouseCodes');
    });
    it('creates optional sales units for unmatched warehouse-code imports and relinks prior unlisted mappings', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await insertWarehouseCode(app, {
            id: 'SUWC-PRIOR-UNLISTED',
            productName: '仓编商品历史导入',
            shippingCode: 'SHIP-PRIOR-UNLISTED',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            rows: [
                { rowNo: 2, productName: '仓编商品新导入', shippingCode: 'SHIP-AUTO-CREATE', warehouseName: '湖南郴州景发' },
                { rowNo: 3, productName: '仓编商品历史导入', shippingCode: 'SHIP-PRIOR-UNLISTED', warehouseName: '安徽滁州润佳' }
            ]
        })
            .expect(200);
        expect(preview.body.data.counts).toEqual({ total: 2, create: 1, update: 1, unchanged: 0, error: 0 });
        expect(preview.body.data.rows[0]).toMatchObject({
            action: 'create',
            next: { createSalesUnit: true },
            warnings: expect.arrayContaining(['未匹配到现有货品，确认后将创建待校正货品并绑定货品编号'])
        });
        expect(preview.body.data.rows[1]).toMatchObject({
            action: 'update',
            next: { createSalesUnit: true },
            existing: { shippingCode: 'SHIP-PRIOR-UNLISTED' }
        });
        const confirm = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: preview.body.data.rows })
            .expect(200);
        expect(confirm.body.data).toEqual({ created: 1, updated: 1, skipped: 0 });
        const listed = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(listed.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({
                name: '仓编商品新导入',
                salesUnitCode: 'SHIP-AUTO-CREATE',
                productId: '',
                productCode: '',
                status: '停用',
                listingStatus: '停用',
                codeReviewStatus: 'pending',
                codeReviewLabel: '待校正货品编号与组成产品',
                components: []
            }),
            expect.objectContaining({
                name: '仓编商品历史导入',
                salesUnitCode: 'SHIP-PRIOR-UNLISTED',
                productId: '',
                productCode: '',
                status: '停用',
                listingStatus: '停用',
                codeReviewStatus: 'pending',
                codeReviewLabel: '待校正货品编号与组成产品',
                components: []
            })
        ]));
        for (const row of listed.body.data as Array<Record<string, unknown>>) {
            expect(row).not.toHaveProperty('warehouseCodeCount');
            expect(row).not.toHaveProperty('warehouseCodeSummary');
            expect(row).not.toHaveProperty('warehouseCodes');
        }
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT shipping_code, sales_unit_id, data_json FROM sales_unit_warehouse_codes ORDER BY shipping_code')
            .all() as Array<{
            shipping_code: string;
            sales_unit_id: string | null;
            data_json: string;
        }>;
        expect(stored.every((row) => row.sales_unit_id)).toBe(true);
        expect(stored.map((row) => typeof row.data_json === 'string' ? JSON.parse(row.data_json) as {
            unmatchedSalesUnit?: boolean;
        } : row.data_json)).toEqual([
            expect.objectContaining({ unmatchedSalesUnit: false }),
            expect.objectContaining({ unmatchedSalesUnit: false })
        ]);
        const db = app.locals.stagingDatabase.database;
        expect((await db.prepare("SELECT COUNT(*) AS count FROM sales_units_optional WHERE data_json ->> 'name' IN (?, ?)").get('仓编商品新导入', '仓编商品历史导入') as {
            count: number;
        }).count).toBe(2);
        expect((await db.prepare("SELECT COUNT(*) AS count FROM sales_units WHERE data_json ->> 'name' IN (?, ?)").get('仓编商品新导入', '仓编商品历史导入') as {
            count: number;
        }).count).toBe(0);
        expect((await db.prepare('SELECT COUNT(*) AS count FROM sales_unit_components WHERE sales_unit_id IN (?, ?)').get(stored[0].sales_unit_id, stored[1].sales_unit_id) as {
            count: number;
        }).count).toBe(0);
        const creationAudits = await db.prepare(
            "SELECT target, data_json FROM audit_logs WHERE action = '创建待校正货品' ORDER BY target"
        ).all() as Array<{ target: string; data_json: string }>;
        expect(creationAudits.map((row) => ({
            target: row.target,
            data: typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json
        }))).toEqual([
            { target: '货品 SHIP-AUTO-CREATE', data: expect.objectContaining({ goodsCode: 'SHIP-AUTO-CREATE' }) },
            { target: '货品 SHIP-PRIOR-UNLISTED', data: expect.objectContaining({ goodsCode: 'SHIP-PRIOR-UNLISTED' }) }
        ]);
        const brokenForeignKeys = await db.prepare(`SELECT conname
          FROM pg_constraint
          WHERE contype = 'f' AND connamespace = current_schema()::regnamespace AND NOT convalidated`).all();
        expect(brokenForeignKeys).toEqual([]);
    });
    it('marks legacy orphan warehouse-code mappings unmatched when names resolve ambiguously', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSalesUnit(app, admin, 'ORPHAN-DUP-A', '仓编商品同名孤儿');
        await createSalesUnit(app, admin, 'ORPHAN-DUP-B', '仓编商品同名孤儿');
        await createSalesUnit(app, admin, 'ORPHAN-PAUSED', '仓编商品停用孤儿', '停用');
        await insertWarehouseCode(app, {
            id: 'SUWC-ORPHAN-DUP',
            productName: '仓编商品同名孤儿',
            shippingCode: 'SHIP-ORPHAN-DUP',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-ORPHAN-PAUSED',
            productName: '仓编商品停用孤儿',
            shippingCode: 'SHIP-ORPHAN-PAUSED',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            rows: [
                { rowNo: 2, productName: '仓编商品同名孤儿', shippingCode: 'SHIP-ORPHAN-DUP', warehouseName: '安徽滁州润佳' },
                { rowNo: 3, productName: '仓编商品停用孤儿', shippingCode: 'SHIP-ORPHAN-PAUSED', warehouseName: '安徽滁州润佳' }
            ]
        })
            .expect(200);
        expect(preview.body.data.counts).toEqual({ total: 2, create: 0, update: 2, unchanged: 0, error: 0 });
        for (const row of preview.body.data.rows as Array<{
            action: string;
            unmatchedSalesUnit?: boolean;
            next?: {
                unmatchedSalesUnit?: boolean;
            };
        }>) {
            expect(row).toMatchObject({
                action: 'update',
                unmatchedSalesUnit: true,
                next: { unmatchedSalesUnit: true }
            });
        }
        const confirm = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: preview.body.data.rows })
            .expect(200);
        expect(confirm.body.data).toEqual({ created: 0, updated: 2, skipped: 0 });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT shipping_code, sales_unit_id, data_json FROM sales_unit_warehouse_codes ORDER BY shipping_code')
            .all() as Array<{
            shipping_code: string;
            sales_unit_id: string | null;
            data_json: string;
        }>;
        expect(stored.map((row) => ({
            shippingCode: row.shipping_code,
            salesUnitId: row.sales_unit_id,
            unmatchedSalesUnit: (JSON.parse(row.data_json) as {
                unmatchedSalesUnit?: boolean;
            }).unmatchedSalesUnit
        }))).toEqual([
            { shippingCode: 'SHIP-ORPHAN-DUP', salesUnitId: null, unmatchedSalesUnit: true },
            { shippingCode: 'SHIP-ORPHAN-PAUSED', salesUnitId: null, unmatchedSalesUnit: true }
        ]);
        const listed = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${admin}`).expect(200);
        const duplicateNameRows = listed.body.data.filter((row: {
            name: string;
        }) => row.name === '仓编商品同名孤儿') as Array<Record<string, unknown>>;
        expect(duplicateNameRows).toHaveLength(2);
        expect(duplicateNameRows.every((row) => !('warehouseCodeCount' in row) && !('warehouseCodes' in row))).toBe(true);
        expect(listed.body.data.find((row: {
            name: string;
        }) => row.name === '仓编商品停用孤儿')).not.toHaveProperty('warehouseCodes');
    });
    it('marks unmatched, duplicate-name, and inactive sales-unit rows with non-blocking warnings', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSalesUnit(app, admin, 'DUP-A', '仓编商品同名');
        await createSalesUnit(app, admin, 'DUP-B', '仓编商品同名');
        const pausedSalesUnit = await createSalesUnit(app, admin, 'PAUSED', '仓编商品暂停', '停用');
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            rows: [
                { rowNo: 2, productName: '仓编商品不存在', shippingCode: 'SHIP-NO-MATCH', warehouseName: '安徽滁州润佳' },
                { rowNo: 3, productName: '仓编商品同名', shippingCode: 'SHIP-DUP-NAME', warehouseName: '湖南郴州景发' },
                { rowNo: 4, productName: '仓编商品暂停', shippingCode: 'SHIP-PAUSED', warehouseName: '安徽滁州润佳' }
            ]
        })
            .expect(200);
        const rows = preview.body.data.rows as Array<{
            rowNo: number;
            action: string;
            errors: string[];
            unmatchedSalesUnit?: boolean;
            warnings?: string[];
            next?: {
                salesUnitId?: string;
                createSalesUnit?: boolean;
            };
        }>;
        expect(preview.body.data.counts).toEqual({ total: 3, create: 3, update: 0, unchanged: 0, error: 0 });
        expect(rows[0]).toMatchObject({
            action: 'create',
            errors: [],
            warnings: expect.arrayContaining(['未匹配到现有货品，确认后将创建待校正货品并绑定货品编号']),
            next: { createSalesUnit: true }
        });
        expect(rows[0].unmatchedSalesUnit).toBeUndefined();
        for (const row of rows.slice(1)) {
            expect(row).toMatchObject({
                action: 'create',
                errors: [],
                unmatchedSalesUnit: true,
                warnings: expect.arrayContaining(['未匹配到唯一启用货品，将不关联货品编号'])
            });
            expect(row.next?.salesUnitId).toBeUndefined();
            expect(row.next?.createSalesUnit).toBeUndefined();
        }
        const confirm = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows })
            .expect(200);
        expect(confirm.body.data).toEqual({ created: 3, updated: 0, skipped: 0 });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT shipping_code, sales_unit_id, data_json FROM sales_unit_warehouse_codes ORDER BY shipping_code')
            .all() as Array<{
            shipping_code: string;
            sales_unit_id: string | null;
            data_json: string;
        }>;
        expect(stored.map((row) => {
            const data = JSON.parse(row.data_json) as {
                unmatchedSalesUnit?: boolean;
            };
            return {
                shipping_code: row.shipping_code,
                sales_unit_id: row.sales_unit_id,
                unmatchedSalesUnit: data.unmatchedSalesUnit
            };
        })).toEqual([
            { shipping_code: 'SHIP-DUP-NAME', sales_unit_id: null, unmatchedSalesUnit: true },
            { shipping_code: 'SHIP-NO-MATCH', sales_unit_id: expect.any(String), unmatchedSalesUnit: false },
            { shipping_code: 'SHIP-PAUSED', sales_unit_id: null, unmatchedSalesUnit: true }
        ]);
        const listed = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(listed.body.data.find((row: {
            name: string;
        }) => row.name === '仓编商品不存在')).toMatchObject({ name: '仓编商品不存在' });
        const duplicatedNameRows = listed.body.data.filter((row: {
            name: string;
        }) => row.name === '仓编商品同名') as Array<Record<string, unknown>>;
        expect(duplicatedNameRows).toHaveLength(2);
        expect(duplicatedNameRows.every((row) => !('warehouseCodeCount' in row) && !('warehouseCodes' in row))).toBe(true);
        expect(listed.body.data.find((row: {
            name: string;
        }) => row.name === '仓编商品暂停')).not.toHaveProperty('warehouseCodes');
        const archivedPaused = await request(app).delete(`/api/sales-units/${pausedSalesUnit.salesUnitId}`).set('Authorization', `Bearer ${admin}`).expect(200);
        expect(archivedPaused.body.data).toMatchObject({
            salesUnitId: pausedSalesUnit.salesUnitId,
            deleteMode: 'archived',
            hasReferences: false,
            canHardDelete: true
        });
        const hardDeletedPaused = await request(app).delete(`/api/sales-units/${pausedSalesUnit.salesUnitId}`).set('Authorization', `Bearer ${admin}`).expect(200);
        expect(hardDeletedPaused.body.data).toMatchObject({
            salesUnitId: pausedSalesUnit.salesUnitId,
            deleteMode: 'hard_deleted',
            canHardDelete: true
        });
    });
    it('fails closed when an active formal sales unit shares its exact name with optional, disabled, or archived candidates', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSalesUnit(app, admin, 'MIX-OPTIONAL-FORMAL', '仓编混合候选可选');
        await createSalesUnit(app, admin, 'MIX-DISABLED-FORMAL', '仓编混合候选停用');
        await createSalesUnit(app, admin, 'MIX-DISABLED-OTHER', '仓编混合候选停用', '停用');
        await createSalesUnit(app, admin, 'MIX-ARCHIVED-FORMAL', '仓编混合候选归档');
        const archived = await createSalesUnit(app, admin, 'MIX-ARCHIVED-OTHER', '仓编混合候选归档', '停用');
        await app.locals.stagingDatabase.database.prepare("UPDATE sales_units SET status = '已归档' WHERE id = ?").run(archived.salesUnitId);
        const optionalProduct = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${admin}`)
            .send({ productCode: 'WHC-MIX-OPTIONAL', productName: '仓编混合候选基础产品' })
            .expect(201);
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('SUO-WHC-MIX-OPTIONAL', optionalProduct.body.data.productId, 'SUO-WHC-MIX-OPTIONAL', '启用', JSON.stringify({ salesUnitId: 'SUO-WHC-MIX-OPTIONAL', salesUnitCode: 'SUO-WHC-MIX-OPTIONAL', name: '仓编混合候选可选', status: '启用' }));
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            rows: [
                { rowNo: 2, productName: '仓编混合候选可选', shippingCode: 'SHIP-MIX-OPTIONAL', warehouseName: '安徽滁州润佳' },
                { rowNo: 3, productName: '仓编混合候选停用', shippingCode: 'SHIP-MIX-DISABLED', warehouseName: '安徽滁州润佳' },
                { rowNo: 4, productName: '仓编混合候选归档', shippingCode: 'SHIP-MIX-ARCHIVED', warehouseName: '安徽滁州润佳' }
            ]
        })
            .expect(200);
        for (const row of preview.body.data.rows as Array<Record<string, unknown>>) {
            expect(row).toMatchObject({
                action: 'create',
                unmatchedSalesUnit: true,
                warnings: expect.arrayContaining(['未匹配到唯一启用货品，将不关联货品编号']),
                next: { unmatchedSalesUnit: true }
            });
            expect(row.next).not.toHaveProperty('salesUnitId');
            expect(row.next).not.toHaveProperty('formalSalesUnit');
            expect(row.next).not.toHaveProperty('createSalesUnit');
        }
    });
    it('preserves text-like warehouse codes with leading zeroes and 18-digit numbers through preview and confirm', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSalesUnit(app, admin, 'TEXT-CODES', '仓编商品文本编码');
        const rows = [
            { rowNo: 2, productName: '仓编商品文本编码', shippingCode: '001234567890', warehouseName: '安徽滁州润佳' },
            { rowNo: 3, productName: '仓编商品文本编码', shippingCode: '123456789012345678', warehouseName: '湖南郴州景发' }
        ];
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows })
            .expect(200);
        expect(preview.body.data.rows.map((row: {
            shippingCode: string;
        }) => row.shippingCode)).toEqual(['001234567890', '123456789012345678']);
        expect(preview.body.data.rows.map((row: {
            next?: {
                shippingCode: string;
            };
        }) => row.next?.shippingCode)).toEqual(['001234567890', '123456789012345678']);
        await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: preview.body.data.rows })
            .expect(200);
        const storedCodes = await app.locals.stagingDatabase.database
            .prepare('SELECT shipping_code FROM sales_unit_warehouse_codes ORDER BY shipping_code')
            .all();
        expect(storedCodes).toEqual([
            { shipping_code: '001234567890' },
            { shipping_code: '123456789012345678' }
        ]);
    });
    it('rejects stale create previews instead of overwriting a concurrently created mapping', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSalesUnit(app, admin, 'RACE-A', '仓编商品并发 A');
        const concurrentSalesUnit = await createSalesUnit(app, admin, 'RACE-B', '仓编商品并发 B');
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '仓编商品并发 A', shippingCode: 'SHIP-RACE', warehouseName: '安徽滁州润佳' }] })
            .expect(200);
        expect(preview.body.data.rows[0]).toMatchObject({ action: 'create', shippingCode: 'SHIP-RACE' });
        await insertWarehouseCode(app, {
            id: 'SUWC-CONCURRENT-RACE',
            productName: '仓编商品并发 B',
            shippingCode: 'SHIP-RACE',
            warehouseId: 'WH-HN-CZ',
            warehouseName: '湖南郴州景发',
            salesUnitId: concurrentSalesUnit.salesUnitId
        });
        const failed = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: preview.body.data.rows })
            .expect(400);
        expect(failed.body.error.code).toBe('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT id, product_name, warehouse_id, sales_unit_id FROM sales_unit_warehouse_codes WHERE shipping_code = ?')
            .get('SHIP-RACE');
        expect(stored).toEqual({
            id: 'SUWC-CONCURRENT-RACE',
            product_name: '仓编商品并发 B',
            warehouse_id: 'WH-HN-CZ',
            sales_unit_id: concurrentSalesUnit.salesUnitId
        });
    });
    it('rejects stale auto-create previews when a matching sales unit appears before confirm', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '仓编商品并发补建', shippingCode: 'SHIP-STALE-AUTO-CREATE', warehouseName: '安徽滁州润佳' }] })
            .expect(200);
        expect(preview.body.data.rows[0]).toMatchObject({
            action: 'create',
            next: { createSalesUnit: true }
        });
        await createSalesUnit(app, admin, 'STALE-AUTO-CREATE', '仓编商品并发补建');
        const failed = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: preview.body.data.rows })
            .expect(400);
        expect(failed.body.error.code).toBe('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
        const stored = await app.locals.stagingDatabase.database.prepare('SELECT id FROM sales_unit_warehouse_codes WHERE shipping_code = ?').get('SHIP-STALE-AUTO-CREATE');
        expect(stored).toBeUndefined();
    });
    it('rejects stale update previews when the existing mapping changes before confirm', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const firstSalesUnit = await createSalesUnit(app, admin, 'STALE-A', '仓编商品旧映射');
        const secondSalesUnit = await createSalesUnit(app, admin, 'STALE-B', '仓编商品并发改动');
        await insertWarehouseCode(app, {
            id: 'SUWC-STALE-UPDATE',
            productName: '仓编商品旧映射',
            shippingCode: 'SHIP-STALE-UPDATE',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: firstSalesUnit.salesUnitId
        });
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '仓编商品旧映射', shippingCode: 'SHIP-STALE-UPDATE', warehouseName: '湖南郴州景发' }] })
            .expect(200);
        expect(preview.body.data.rows[0]).toMatchObject({
            action: 'update',
            existing: { productName: '仓编商品旧映射', warehouseId: 'WH-AH-CZ', salesUnitId: firstSalesUnit.salesUnitId }
        });
        const concurrentData = {
            id: 'SUWC-STALE-UPDATE',
            productName: '仓编商品并发改动',
            shippingCode: 'SHIP-STALE-UPDATE',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: secondSalesUnit.salesUnitId,
            status: '有效'
        };
        await app.locals.stagingDatabase.database
            .prepare('UPDATE sales_unit_warehouse_codes SET product_name = ?, sales_unit_id = ?, data_json = ? WHERE id = ?')
            .run(concurrentData.productName, concurrentData.salesUnitId, JSON.stringify(concurrentData), concurrentData.id);
        const failed = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: preview.body.data.rows })
            .expect(400);
        expect(failed.body.error.code).toBe('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT id, product_name, warehouse_id, sales_unit_id FROM sales_unit_warehouse_codes WHERE shipping_code = ?')
            .get('SHIP-STALE-UPDATE');
        expect(stored).toEqual({
            id: 'SUWC-STALE-UPDATE',
            product_name: '仓编商品并发改动',
            warehouse_id: 'WH-AH-CZ',
            sales_unit_id: secondSalesUnit.salesUnitId
        });
    });
    it('keeps confirmed unmatched warehouse-code mappings unchanged on re-preview', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSalesUnit(app, admin, 'UNMATCHED-A', '仓编商品歧义');
        await createSalesUnit(app, admin, 'UNMATCHED-B', '仓编商品歧义');
        await insertWarehouseCode(app, {
            id: 'SUWC-UNMATCHED-STABLE',
            productName: '仓编商品歧义',
            shippingCode: 'SHIP-UNMATCHED-STABLE',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null,
            unmatchedSalesUnit: true
        });
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '仓编商品歧义', shippingCode: 'SHIP-UNMATCHED-STABLE', warehouseName: '安徽滁州润佳' }] })
            .expect(200);
        expect(preview.body.data.counts).toEqual({ total: 1, create: 0, update: 0, unchanged: 1, error: 0 });
        expect(preview.body.data.rows[0]).toMatchObject({
            action: 'unchanged',
            existing: { productName: '仓编商品歧义', warehouseId: 'WH-AH-CZ', unmatchedSalesUnit: true },
            next: { productName: '仓编商品歧义', warehouseId: 'WH-AH-CZ', unmatchedSalesUnit: true }
        });
    });
    it('confirms selected warehouse-code previews by stable warehouse id after warehouse rename', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const firstSalesUnit = await createSalesUnit(app, admin, 'WH-RENAME-A', '仓编商品仓库旧名');
        const secondSalesUnit = await createSalesUnit(app, admin, 'WH-RENAME-B', '仓编商品仓库新名');
        await insertWarehouseCode(app, {
            id: 'SUWC-WAREHOUSE-RENAME',
            productName: '仓编商品仓库旧名',
            shippingCode: 'SHIP-WAREHOUSE-RENAME',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: firstSalesUnit.salesUnitId
        });
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '仓编商品仓库新名', shippingCode: 'SHIP-WAREHOUSE-RENAME', warehouseName: '安徽滁州润佳' }] })
            .expect(200);
        expect(preview.body.data.rows[0]).toMatchObject({
            action: 'update',
            existing: { warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳', salesUnitId: firstSalesUnit.salesUnitId },
            next: { warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳', salesUnitId: secondSalesUnit.salesUnitId }
        });
        expect(preview.body.data.rows[0].previewSignature).toEqual(expect.any(String));
        await request(app).patch('/api/inventory/warehouses/WH-AH-CZ').set('Authorization', `Bearer ${admin}`).send({ name: '安徽滁州润佳改名' }).expect(200);
        await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: preview.body.data.rows })
            .expect(200)
            .expect((response) => {
            expect(response.body.data).toMatchObject({ created: 0, updated: 1, skipped: 0 });
        });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT product_name, warehouse_id, sales_unit_id, data_json FROM sales_unit_warehouse_codes WHERE shipping_code = ?')
            .get('SHIP-WAREHOUSE-RENAME') as {
            product_name: string;
            warehouse_id: string;
            sales_unit_id: string;
            data_json: string;
        };
        expect(stored).toMatchObject({
            product_name: '仓编商品仓库新名',
            warehouse_id: 'WH-AH-CZ',
            sales_unit_id: secondSalesUnit.salesUnitId
        });
        expect(JSON.parse(stored.data_json)).toMatchObject({
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳改名'
        });
    });
    it('rejects forged preview-shaped confirm rows without a valid preview signature', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSalesUnit(app, admin, 'FORGED-PREVIEW', '仓编商品伪造预览');
        const failed = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            rows: [
                {
                    rowId: '2',
                    rowNo: 2,
                    action: 'create',
                    productName: '仓编商品伪造预览',
                    shippingCode: 'SHIP-FORGED-PREVIEW',
                    warehouseName: '安徽滁州润佳',
                    warehouseId: 'WH-AH-CZ',
                    next: {
                        productName: '仓编商品伪造预览',
                        shippingCode: 'SHIP-FORGED-PREVIEW',
                        warehouseName: '安徽滁州润佳',
                        warehouseId: 'WH-AH-CZ'
                    },
                    previewSignature: 'forged'
                }
            ]
        })
            .expect(409);
        expect(failed.body.error).toMatchObject({
            code: 'SALES_UNIT_WAREHOUSE_CODE_IMPORT_STALE',
            message: '导入数据已变化，请重新检查。'
        });
        const stored = await app.locals.stagingDatabase.database.prepare('SELECT id FROM sales_unit_warehouse_codes WHERE shipping_code = ?').get('SHIP-FORGED-PREVIEW');
        expect(stored).toBeUndefined();
    });
    it('keeps exact-name and linked warehouse-code mappings stable when a sales unit is renamed', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const salesUnit = await createSalesUnit(app, admin, 'LINK', '仓编商品可见性');
        await insertWarehouseCode(app, {
            id: 'SUWC-NAME-FALLBACK',
            productName: '仓编商品可见性',
            shippingCode: 'SHIP-NAME-FALLBACK',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-LINKED-OLD-NAME',
            productName: '导入时旧名称',
            shippingCode: 'SHIP-LINKED-OLD-NAME',
            warehouseId: 'WH-HN-CZ',
            warehouseName: '湖南郴州景发',
            salesUnitId: salesUnit.salesUnitId
        });
        const listed = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${admin}`).expect(200);
        const listedSalesUnit = listed.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnit.salesUnitId);
        expect(listedSalesUnit).toMatchObject({ salesUnitId: salesUnit.salesUnitId, name: '仓编商品可见性' });
        expect(listedSalesUnit).not.toHaveProperty('warehouseCodeCount');
        expect(listedSalesUnit).not.toHaveProperty('warehouseCodes');
        await request(app)
            .patch(`/api/sales-units/${salesUnit.salesUnitId}`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: '仓编商品可见性-改名' })
            .expect(200);
        const storedMappings = await app.locals.stagingDatabase.database
            .prepare('SELECT product_name, shipping_code, sales_unit_id FROM sales_unit_warehouse_codes ORDER BY shipping_code')
            .all();
        expect(storedMappings).toEqual([
            {
                product_name: '导入时旧名称',
                shipping_code: 'SHIP-LINKED-OLD-NAME',
                sales_unit_id: salesUnit.salesUnitId
            },
            {
                product_name: '仓编商品可见性',
                shipping_code: 'SHIP-NAME-FALLBACK',
                sales_unit_id: null
            }
        ]);
    });
    it('treats warehouse-code mappings as sales-unit references before hard delete', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const salesUnit = await createSalesUnit(app, admin, 'DELETE', '仓编商品删除保护');
        await insertWarehouseCode(app, {
            id: 'SUWC-DELETE-PROTECT',
            productName: '仓编商品删除保护',
            shippingCode: 'SHIP-DELETE-PROTECT',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: salesUnit.salesUnitId
        });
        const archived = await request(app).delete(`/api/sales-units/${salesUnit.salesUnitId}`).set('Authorization', `Bearer ${admin}`).expect(200);
        expect(archived.body.data).toMatchObject({ salesUnitId: salesUnit.salesUnitId, deleteMode: 'archived', canHardDelete: false, hasReferences: true });
        const secondDelete = await request(app).delete(`/api/sales-units/${salesUnit.salesUnitId}`).set('Authorization', `Bearer ${admin}`).expect(200);
        expect(secondDelete.body.data).toMatchObject({ salesUnitId: salesUnit.salesUnitId, deleteMode: 'archived', canHardDelete: false, hasReferences: true });
        const salesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(salesUnits.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnit.salesUnitId)).toMatchObject({
            status: '已归档'
        });
        expect(salesUnits.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnit.salesUnitId)).not.toHaveProperty('warehouseCodeCount');
    });
    it('rejects imports for legacy duplicate shipping codes without rewriting either row', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSalesUnit(app, admin, 'DUPLICATE', '仓编商品重复保护');
        await app.locals.stagingDatabase.database.exec('DROP INDEX IF EXISTS idx_sales_unit_warehouse_codes_shipping_code_unique');
        await insertWarehouseCode(app, {
            id: 'SUWC-LEGACY-DUP-A',
            productName: '历史重复 A',
            shippingCode: 'SHIP-LEGACY-DUP',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-LEGACY-DUP-B',
            productName: '历史重复 B',
            shippingCode: 'SHIP-LEGACY-DUP',
            warehouseId: 'WH-HN-CZ',
            warehouseName: '湖南郴州景发',
            salesUnitId: null
        });
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '仓编商品重复保护', shippingCode: 'SHIP-LEGACY-DUP', warehouseName: '湖南郴州景发' }] })
            .expect(200);
        expect(preview.body.data.counts).toEqual({ total: 1, create: 0, update: 0, unchanged: 0, error: 1 });
        expect(preview.body.data.rows[0]).toMatchObject({ action: 'error' });
        expect(preview.body.data.rows[0].errors.join('\n')).toContain('系统中已存在重复货品编号');
        const failed = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '仓编商品重复保护', shippingCode: 'SHIP-LEGACY-DUP', warehouseName: '湖南郴州景发' }] })
            .expect(400);
        expect(failed.body.error.code).toBe('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT id, product_name, warehouse_id FROM sales_unit_warehouse_codes WHERE shipping_code = ? ORDER BY id')
            .all('SHIP-LEGACY-DUP');
        expect(stored).toEqual([
            { id: 'SUWC-LEGACY-DUP-A', product_name: '历史重复 A', warehouse_id: 'WH-AH-CZ' },
            { id: 'SUWC-LEGACY-DUP-B', product_name: '历史重复 B', warehouse_id: 'WH-HN-CZ' }
        ]);
    });
    it('preserves legacy duplicate shipping codes and restores the uniqueness guard after cleanup', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase.database;
        await db.exec('DROP INDEX IF EXISTS idx_sales_unit_warehouse_codes_shipping_code_unique');
        await insertWarehouseCode(app, {
            id: 'SUWC-LEGACY-GUARD-A',
            productName: '历史重复 A',
            shippingCode: 'SHIP-LEGACY-GUARD',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-LEGACY-GUARD-B',
            productName: '历史重复 B',
            shippingCode: 'SHIP-LEGACY-GUARD',
            warehouseId: 'WH-HN-CZ',
            warehouseName: '湖南郴州景发',
            salesUnitId: null
        });
        await app.locals.stagingDatabase.close();
        apps.splice(apps.indexOf(app), 1);
        const restarted = await createApp({ databaseUrl: app.locals.stagingDatabase.databaseUrl });
        apps.push(restarted);
        await insertWarehouseCode(restarted, {
            id: 'SUWC-LEGACY-GUARD-C',
            productName: '新增重复',
            shippingCode: 'SHIP-LEGACY-GUARD',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        expect(await restarted.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_unit_warehouse_codes WHERE shipping_code = ?').get('SHIP-LEGACY-GUARD')).toEqual({ count: 3 });
        await restarted.locals.stagingDatabase.database.prepare('DELETE FROM sales_unit_warehouse_codes WHERE id IN (?, ?)').run('SUWC-LEGACY-GUARD-A', 'SUWC-LEGACY-GUARD-B');
        await runMigrations(restarted.locals.stagingDatabase);
        await expect(insertWarehouseCode(restarted, {
            id: 'SUWC-LEGACY-GUARD-D',
            productName: '清理历史重复后新增重复',
            shippingCode: 'SHIP-LEGACY-GUARD',
            warehouseId: 'WH-HN-CZ',
            warehouseName: '湖南郴州景发',
            salesUnitId: null
        })).rejects.toThrow();
        await insertWarehouseCode(restarted, {
            id: 'SUWC-LEGACY-GUARD-E',
            productName: '准备更新为重复编码',
            shippingCode: 'SHIP-LEGACY-GUARD-UNIQUE',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        await expect(restarted.locals.stagingDatabase.database
            .prepare('UPDATE sales_unit_warehouse_codes SET shipping_code = ? WHERE id = ?')
            .run('SHIP-LEGACY-GUARD', 'SUWC-LEGACY-GUARD-E')).rejects.toThrow();
    });
    it('rolls back confirm when revalidation finds invalid rows', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSalesUnit(app, admin, 'C', '仓编商品 C');
        const failed = await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            rows: [
                { rowNo: 2, productName: '仓编商品 C', shippingCode: 'SHIP-ROLLBACK', warehouseName: '安徽滁州润佳' },
                { rowNo: 3, productName: '仓编商品 C', shippingCode: 'SHIP-BAD-WH', warehouseName: '客户端伪造仓库', warehouseId: 'WH-AH-CZ' }
            ]
        })
            .expect(400);
        expect(failed.body.error.code).toBe('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT COUNT(*) AS count FROM sales_unit_warehouse_codes WHERE shipping_code = ?')
            .get('SHIP-ROLLBACK');
        expect(stored).toEqual({ count: 0 });
    });
    it('enforces ecommerce goods permissions and the password-reset gate without granting product managers warehouse-code access', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '仓编只读员', code: 'WHVIEW', permissions: ['salesUnit.view'], status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: '仓编只读员', loginAccount: 'warehouseviewonly', initialPassword: 'Demo123!', role: '仓编只读员', status: '启用' })
            .expect(201);
        const viewOnlyToken = await activatedTokenFor(app, 'warehouseviewonly', 'WarehouseViewOnly123!');
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SalesWarehouseCode123!');
        const resetRequiredEcommerceToken = await tokenFor(app, 'chenjunquan');
        await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${salesToken}`)
            .send({ rows: [] })
            .expect(403);
        await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${viewOnlyToken}`)
            .send({ rows: [] })
            .expect(403);
        await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${viewOnlyToken}`)
            .send({ rows: [] })
            .expect(403);
        await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${resetRequiredEcommerceToken}`)
            .send({ rows: [] })
            .expect(403)
            .expect((response) => {
            expect(response.body.error.code).toBe('PASSWORD_RESET_REQUIRED');
        });
        const ecommerceManager = await activatedTokenFor(app, 'chenjunquan', 'EcommerceWarehouseCode123!');
        const productManager = await activatedTokenFor(app, 'caiyan', 'ProductWarehouseCode123!');
        await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${ecommerceManager}`)
            .send({ rows: [] })
            .expect(200);
        await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${productManager}`)
            .send({ rows: [] })
            .expect(403);
        await request(app).get('/api/sales-units/warehouse-codes/export').set('Authorization', `Bearer ${admin}`).expect(404);
    });
    it('lists correctable warehouse-code mappings for outbound or inventory viewers only', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const salesUnit = await createSalesUnit(app, admin, 'MAP', '仓编映射商品');
        const archivedSalesUnit = await createSalesUnit(app, admin, 'MAP-ARCHIVED', '仓编映射归档商品');
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${admin}`)
            .send({ productCode: 'WHC-MAP-OPTIONAL', productName: '仓编备选产品' })
            .expect(201);
        await app.locals.stagingDatabase.database
            .prepare("UPDATE sales_units SET status = '已归档' WHERE id = ?")
            .run(archivedSalesUnit.salesUnitId);
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('SUO-WHC-MAP-OPTIONAL', product.body.data.productId, 'SUO-WHC-MAP-OPTIONAL', '启用', JSON.stringify({
            salesUnitId: 'SUO-WHC-MAP-OPTIONAL',
            productId: product.body.data.productId,
            salesUnitCode: 'SUO-WHC-MAP-OPTIONAL',
            name: '仓编备选单元',
            status: '启用'
        }));
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('SUO-WHC-MAP-PENDING', '', 'SUO-WHC-MAP-PENDING', '停用', JSON.stringify({
            salesUnitId: 'SUO-WHC-MAP-PENDING',
            salesUnitCode: 'SUO-WHC-MAP-PENDING',
            name: '仓编待校正货品',
            status: '停用',
            codeReviewStatus: 'pending',
            codeReviewLabel: '待校正货品编号与组成产品'
        }));
        await insertWarehouseCode(app, {
            id: 'SUWC-MAPPING-01',
            productName: '导入商品名',
            shippingCode: 'SHIP-MAPPING-01',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: salesUnit.salesUnitId
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-MAPPING-ARCHIVED',
            productName: '归档商品名',
            shippingCode: 'SHIP-MAPPING-ARCHIVED',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: archivedSalesUnit.salesUnitId
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-MAPPING-OPTIONAL',
            productName: '备选商品名',
            shippingCode: 'SHIP-MAPPING-OPTIONAL',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: 'SUO-WHC-MAP-OPTIONAL'
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-MAPPING-PENDING',
            productName: '待校正导入商品',
            shippingCode: 'SHIP-MAPPING-PENDING',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: 'SUO-WHC-MAP-PENDING'
        });
        await insertWarehouseCode(app, {
            id: 'SUWC-MAPPING-UNMATCHED',
            productName: '未关联导入商品',
            shippingCode: 'SHIP-MAPPING-UNMATCHED',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: null
        });
        await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '仓编映射只读员', code: 'WHMAPVIEW', permissions: ['salesUnit.view'], status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: '仓编映射只读员', loginAccount: 'warehousemappingview', initialPassword: 'Demo123!', role: '仓编映射只读员', status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '库存映射只读员', code: 'INVMAPVIEW', permissions: ['inventory.view'], status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: '库存映射只读员', loginAccount: 'inventorymappingview', initialPassword: 'Demo123!', role: '库存映射只读员', status: '启用' })
            .expect(201);
        const salesUnitViewer = await activatedTokenFor(app, 'warehousemappingview', 'WarehouseMappingView123!');
        const inventoryViewer = await activatedTokenFor(app, 'inventorymappingview', 'InventoryMappingView123!');
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SalesMappingView123!');
        await request(app).get('/api/sales-units/warehouse-codes').set('Authorization', `Bearer ${salesToken}`).expect(403);
        await request(app).get('/api/sales-units/warehouse-codes').set('Authorization', `Bearer ${salesUnitViewer}`).expect(403);
        const listed = await request(app).get('/api/sales-units/warehouse-codes').set('Authorization', `Bearer ${inventoryViewer}`).expect(200);
        expect(listed.body.meta.total).toBe(5);
        expect(listed.body.data).toEqual([
                {
                    shippingCode: 'SHIP-MAPPING-01',
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    salesUnitId: salesUnit.salesUnitId,
                    goodsCode: 'SU-WHC-MAP',
                    salesUnitName: '仓编映射商品',
                    salesUnitKind: 'formal',
                    codeReviewStatus: 'confirmed',
                    mappingStatus: '已匹配',
                    activeRecordCount: 0,
                    historicalRecordCount: 0,
                    historicalDifferentCount: 0,
                    latestImportedAt: '',
                    latestBatchId: ''
                },
                {
                    shippingCode: 'SHIP-MAPPING-ARCHIVED',
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    salesUnitId: archivedSalesUnit.salesUnitId,
                    goodsCode: 'SU-WHC-MAP-ARCHIVED',
                    salesUnitName: '仓编映射归档商品',
                    salesUnitKind: 'archived',
                    codeReviewStatus: 'confirmed',
                    mappingStatus: '货品已归档',
                    activeRecordCount: 0,
                    historicalRecordCount: 0,
                    historicalDifferentCount: 0,
                    latestImportedAt: '',
                    latestBatchId: ''
                },
                {
                    shippingCode: 'SHIP-MAPPING-OPTIONAL',
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    salesUnitId: 'SUO-WHC-MAP-OPTIONAL',
                    goodsCode: 'SUO-WHC-MAP-OPTIONAL',
                    salesUnitName: '仓编备选单元',
                    salesUnitKind: 'optional',
                    codeReviewStatus: 'confirmed',
                    mappingStatus: '已匹配',
                    activeRecordCount: 0,
                    historicalRecordCount: 0,
                    historicalDifferentCount: 0,
                    latestImportedAt: '',
                    latestBatchId: ''
                },
                {
                    shippingCode: 'SHIP-MAPPING-PENDING',
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    salesUnitId: 'SUO-WHC-MAP-PENDING',
                    goodsCode: 'SUO-WHC-MAP-PENDING',
                    salesUnitName: '仓编待校正货品',
                    salesUnitKind: 'optional',
                    codeReviewStatus: 'pending',
                    mappingStatus: '待校正货品',
                    activeRecordCount: 0,
                    historicalRecordCount: 0,
                    historicalDifferentCount: 0,
                    latestImportedAt: '',
                    latestBatchId: ''
                },
                {
                    shippingCode: 'SHIP-MAPPING-UNMATCHED',
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    salesUnitId: '',
                    goodsCode: '',
                    salesUnitName: '未关联导入商品',
                    salesUnitKind: 'unmatched',
                    codeReviewStatus: '',
                    mappingStatus: '未关联货品',
                    activeRecordCount: 0,
                    historicalRecordCount: 0,
                    historicalDifferentCount: 0,
                    latestImportedAt: '',
                    latestBatchId: ''
                }
            ]);
        const goods = await request(app).get('/api/goods').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(goods.body.data.find((row: { goodsCode: string }) => row.goodsCode === 'SUO-WHC-MAP-OPTIONAL')).toMatchObject({ codeReviewStatus: 'confirmed' });
        expect(goods.body.data.find((row: { goodsCode: string }) => row.goodsCode === 'SUO-WHC-MAP-PENDING')).toMatchObject({ codeReviewStatus: 'pending' });
        expect(Object.keys(listed.body.data[0]).sort()).toEqual([
                'activeRecordCount', 'codeReviewStatus', 'goodsCode', 'historicalDifferentCount', 'historicalRecordCount', 'latestBatchId', 'latestImportedAt',
                'mappingStatus', 'salesUnitId', 'salesUnitKind', 'salesUnitName', 'shippingCode', 'warehouseId', 'warehouseName'
            ].sort());
    });
    it('lets ecommerce managers maintain goods while supply-chain users view goods and measured cost', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${admin}`)
            .send({ productCode: 'WHC-MASK-001', productName: '仓编脱敏产品' })
            .expect(201);
        await request(app)
            .post(`/api/products/${product.body.data.productId}/cost-versions`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ effectiveFrom: '2026-07-05', estimatedBomCost: 18.8, changeReason: '仓编权限脱敏成本' })
            .expect(201);
        await request(app)
            .post(`/api/products/${product.body.data.productId}/price-versions`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ effectiveFrom: '2026-07-05', standardPrice: 39.9, floorPrice: 29.9, changeReason: '仓编权限脱敏价格' })
            .expect(201);
        const ecommerceToken = await activatedTokenFor(app, 'chenjunquan', 'EcommerceWarehouseCode123!');
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyWarehouseCode123!');
        const ecommerceCurrent = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${ecommerceToken}`).expect(200);
        expect(ecommerceCurrent.body.data.permissions).toEqual(expect.arrayContaining(['salesUnit.view', 'salesUnit.edit']));
        expect(ecommerceCurrent.body.data.permissions).not.toEqual(expect.arrayContaining(['product.field.view', 'cost.field.view', 'profit.field.view']));
        await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${ecommerceToken}`)
            .send({ rows: [] })
            .expect(200);
        await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${ecommerceToken}`)
            .send({ rows: [] })
            .expect(200);
        const supplyCurrent = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(supplyCurrent.body.data.permissions).toEqual(expect.arrayContaining(['salesUnit.view', 'product.view', 'cost.field.view']));
        expect(supplyCurrent.body.data.permissions).not.toEqual(expect.arrayContaining(['salesUnit.edit', 'cost.edit', 'price.field.view', 'profit.field.view']));
        await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ rows: [] })
            .expect(403);
        const supplyDetail = await request(app).get(`/api/products/${product.body.data.productId}`).set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(supplyDetail.body.data.costVersions[0].snapshot).toMatchObject({ estimatedBomCost: 18.8 });
        expect(supplyDetail.body.data.priceVersions[0].snapshot).toEqual({});
        const productOptions = await request(app).get('/api/goods/product-options').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(productOptions.body.data).toEqual(expect.arrayContaining([
            {
                productId: product.body.data.productId,
                productCode: 'WHC-MASK-001',
                productName: '仓编脱敏产品',
                status: '启用'
            }
        ]));
        expect(JSON.stringify(productOptions.body.data)).not.toContain('18.8');
        expect(JSON.stringify(productOptions.body.data)).not.toContain('39.9');
    });
});
