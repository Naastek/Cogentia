import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from './helpers/request.js';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('core write workflows', () => {
    const futureWriteEnvKey = 'ENABLE_FUTURE_WRITE_APIS';
    async function withFutureWritesEnabled<T>(fn: () => Promise<T>) {
        const previous = process.env[futureWriteEnvKey];
        process.env[futureWriteEnvKey] = 'true';
        try {
            return await fn();
        }
        finally {
            if (previous === undefined) {
                delete process.env[futureWriteEnvKey];
            }
            else {
                process.env[futureWriteEnvKey] = previous;
            }
        }
    }
    async function createTestApp(dbPath: string, options: {
        futureWriteApisEnabled?: boolean;
    } = {}) {
        const app = await createApp({ databaseUrl: await testDatabaseUrl(dbPath), futureWriteApisEnabled: options.futureWriteApisEnabled });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        return app;
    }
    async function createCatalogFragments(app: Awaited<ReturnType<typeof createApp>>, token: string) {
        await request(app)
            .post('/api/product-catalog/brands')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '测试品牌', code: 'TB', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/product-catalog/categories')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '测试品类', code: 'TC', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/product-catalog/specifications')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '测试规格', code: 'SPEC', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
    }
    it('archives referenced products and only permanently deletes archived products with no references', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-delete-product-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'DELETE-PRODUCT-01',
            productName: '待删除产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', estimatedBomCost: 42.5, changeReason: '删除前成本版本' })
            .expect(201);
        await request(app)
            .post(`/api/products/${productId}/price-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', standardPrice: 159, floorPrice: 99, changeReason: '删除前价格版本' })
            .expect(201);
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId, salesUnitCode: 'SU-DELETE-PRODUCT', name: '待删除产品 SKU' })
            .expect(201);
        const archived = await request(app).delete(`/api/products/${productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(archived.body.data).toMatchObject({ productId, status: '已归档', deleteMode: 'archived', canHardDelete: false });
        const products = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        const salesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        const detail = await request(app).get(`/api/products/${productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(products.body.data.find((row: {
            productId: string;
        }) => row.productId === productId)?.status).toBe('已归档');
        expect(salesUnits.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnit.body.data.salesUnitId)).toMatchObject({ status: '已归档', listingStatus: '停用' });
        expect(detail.body.data.product.status).toBe('已归档');
        expect(detail.body.data.costVersions).toHaveLength(1);
        expect(detail.body.data.priceVersions).toHaveLength(1);
        const draft = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'DELETE-DRAFT-01',
            productName: '无引用草稿产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '草稿'
        })
            .expect(201);
        const draftId = draft.body.data.productId as string;
        const archivedDraft = await request(app).delete(`/api/products/${draftId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(archivedDraft.body.data).toMatchObject({ productId: draftId, status: '已归档', deleteMode: 'archived', canHardDelete: true });
        const permanentlyDeleted = await request(app).delete(`/api/products/${draftId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(permanentlyDeleted.body.data).toMatchObject({ productId: draftId, deleteMode: 'hard_deleted' });
        await request(app).get(`/api/products/${draftId}`).set('Authorization', `Bearer ${token}`).expect(404);
        await app.locals.stagingDatabase.close();
    });
    it('does not permanently delete archived products while inventory snapshots remain', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-delete-product-inventory-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'DELETE-INVENTORY-01',
            productName: '有库存快照产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        const snapshot = {
            id: `INV-DELETE-${productId}`,
            cutoffDate: '2026-06-28',
            warehouseId: 'WH-AH-CZ',
            warehouseName: '安徽滁州润佳',
            productId,
            productCode: 'DELETE-INVENTORY-01',
            productName: '有库存快照产品',
            pieceQuantity: 12,
            boxQuantity: 1,
            unitsPerBox: 12,
            status: '已确认'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO inventory_snapshots (id, cutoff_date, warehouse_id, product_id, product_code, product_name, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(snapshot.id, snapshot.cutoffDate, snapshot.warehouseId, productId, snapshot.productCode, snapshot.productName, snapshot.status, JSON.stringify(snapshot));
        const archived = await request(app).delete(`/api/products/${productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(archived.body.data).toMatchObject({ productId, status: '已归档', deleteMode: 'archived', canHardDelete: false, hasReferences: true });
        const protectedDelete = await request(app).delete(`/api/products/${productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(protectedDelete.body.data).toMatchObject({ productId, status: '已归档', deleteMode: 'archived', canHardDelete: false, hasReferences: true });
        await request(app).get(`/api/products/${productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        await app.locals.stagingDatabase.close();
    });
    it('does not reseed, repair, or overwrite user-maintained product data across restart', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-no-reseed-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const deletedCandidate = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'NO-RESEED-DELETE-01',
            productName: '用户删除后不应恢复的产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格'
        })
            .expect(201);
        await request(app).delete(`/api/products/${deletedCandidate.body.data.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        await request(app).delete(`/api/products/${deletedCandidate.body.data.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        const created = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'NO-RESEED-KEEP-01',
            productName: '无线充电器 Pro',
            brandName: '真实品牌',
            category: '真实品类',
            specification: '标准款'
        })
            .expect(201);
        const category = await request(app)
            .post('/api/product-catalog/categories')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '用户维护品类初始', code: 'USERCAT', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        await request(app)
            .patch(`/api/product-catalog/categories/${category.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '用户维护品类', code: 'USERCAT', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(200);
        await app.locals.stagingDatabase.close();
        const restarted = await createTestApp(dbPath);
        const restartedToken = (await request(restarted).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const products = await request(restarted).get('/api/products').set('Authorization', `Bearer ${restartedToken}`).expect(200);
        const restartedCatalog = await request(restarted).get('/api/product-catalog/options').set('Authorization', `Bearer ${restartedToken}`).expect(200);
        expect(products.body.data.some((row: {
            productId: string;
        }) => row.productId === deletedCandidate.body.data.productId)).toBe(false);
        expect(products.body.data.some((row: {
            productId: string;
        }) => row.productId === created.body.data.productId)).toBe(true);
        expect(products.body.data.some((row: {
            productName: string;
        }) => row.productName === '无线充电器 Pro')).toBe(true);
        expect(restartedCatalog.body.data.categories.find((row: {
            id: string;
        }) => row.id === category.body.data.id)?.name).toBe('用户维护品类');
        await restarted.locals.stagingDatabase.close();
    });
    it('updates, archives, and then permanently deletes sales units instead of physically deleting on first action', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-write-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SKU-WRITE-01',
            productName: 'SKU 写入测试产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId, salesUnitCode: 'SU-EDIT-DELETE', name: '待编辑 SKU' })
            .expect(201);
        const salesUnitId = salesUnit.body.data.salesUnitId as string;
        const updated = await request(app)
            .patch(`/api/sales-units/${salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            name: '已编辑 SKU',
            componentsSummary: 'SKU 写入测试产品 × 2',
            externalCodes: 'XHS-EDITED',
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '启用',
            status: '启用'
        })
            .expect(200);
        expect(updated.body.data).toMatchObject({
            salesUnitId,
            name: '已编辑 SKU',
            componentsSummary: 'SKU 写入测试产品 × 2',
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '启用',
            status: '启用'
        });
        expect(updated.body.data).not.toHaveProperty('externalCodes');
        const archived = await request(app).delete(`/api/sales-units/${salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(archived.body.data).toMatchObject({ salesUnitId, status: '已归档', deleteMode: 'archived', canHardDelete: true });
        const salesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        expect(salesUnits.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnitId)?.status).toBe('已归档');
        const permanentlyDeleted = await request(app).delete(`/api/sales-units/${salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(permanentlyDeleted.body.data).toMatchObject({ salesUnitId, deleteMode: 'hard_deleted' });
        const afterDelete = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        expect(afterDelete.body.data.some((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnitId)).toBe(false);
        await app.locals.stagingDatabase.close();
    });
    it('archives and permanently deletes sales units when addressed by code', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-delete-code-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SKU-DELETE-CODE-01',
            productName: '按编码删除测试产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId, salesUnitCode: 'SU-DELETE-BY-CODE', name: '按编码删除 SKU' })
            .expect(201);
        const salesUnitId = salesUnit.body.data.salesUnitId as string;
        const archived = await request(app).delete('/api/sales-units/SU-DELETE-BY-CODE').set('Authorization', `Bearer ${token}`).expect(200);
        expect(archived.body.data).toMatchObject({ salesUnitId, salesUnitCode: 'SU-DELETE-BY-CODE', status: '已归档', deleteMode: 'archived' });
        const afterArchive = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        expect(afterArchive.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnitId)?.status).toBe('已归档');
        const permanentlyDeleted = await request(app).delete('/api/sales-units/SU-DELETE-BY-CODE').set('Authorization', `Bearer ${token}`).expect(200);
        expect(permanentlyDeleted.body.data).toMatchObject({ salesUnitId, salesUnitCode: 'SU-DELETE-BY-CODE', deleteMode: 'hard_deleted' });
        const afterDelete = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        expect(afterDelete.body.data.some((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnitId)).toBe(false);
        await app.locals.stagingDatabase.close();
    });
    it('preserves existing sales unit components on non-association updates', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-components-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const firstProduct = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SKU-COMP-A',
            productName: '组件产品 A',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const secondProduct = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SKU-COMP-B',
            productName: '组件产品 B',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const firstProductId = firstProduct.body.data.productId as string;
        const secondProductId = secondProduct.body.data.productId as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId: firstProductId, salesUnitCode: 'SU-COMP-PRESERVE', name: '组合商品' })
            .expect(201);
        const salesUnitId = salesUnit.body.data.salesUnitId as string;
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET sales_unit_id = EXCLUDED.sales_unit_id, product_id = EXCLUDED.product_id, quantity = EXCLUDED.quantity, data_json = EXCLUDED.data_json`)
            .run(`${salesUnitId}-${firstProductId}`, salesUnitId, firstProductId, 2, JSON.stringify({ productId: firstProductId, quantity: 2 }));
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET sales_unit_id = EXCLUDED.sales_unit_id, product_id = EXCLUDED.product_id, quantity = EXCLUDED.quantity, data_json = EXCLUDED.data_json`)
            .run(`${salesUnitId}-${secondProductId}`, salesUnitId, secondProductId, 3, JSON.stringify({ productId: secondProductId, quantity: 3 }));
        await request(app)
            .patch(`/api/sales-units/${salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ salesUnitCode: 'SU-COMP-PRESERVE', name: '组合商品已编辑', listingStatus: '启用' })
            .expect(200);
        const components = await app.locals.stagingDatabase.database
            .prepare('SELECT product_id, quantity FROM sales_unit_components WHERE sales_unit_id = ? ORDER BY product_id')
            .all(salesUnitId) as Array<{
            product_id: string;
            quantity: number;
        }>;
        expect(components).toEqual([
            { product_id: firstProductId, quantity: 2 },
            { product_id: secondProductId, quantity: 3 }
        ].sort((left, right) => left.product_id.localeCompare(right.product_id)));
        await app.locals.stagingDatabase.close();
    });
    it('creates and maintains sales units without requiring a product association first', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-productless-sales-unit-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-PARAM-ONLY',
            name: '供应链参数商品',
            componentsSummary: '供应链先维护包装与平台编码',
            externalCodes: 'DY-PARAM-ONLY',
            owner: 'U-SCM-01 / 刘晓阳',
            listingStatus: '停用',
            status: '启用'
        })
            .expect(201);
        expect(salesUnit.body.data).toMatchObject({
            salesUnitCode: 'SU-PARAM-ONLY',
            name: '供应链参数商品',
            productId: '',
            componentsSummary: '供应链先维护包装与平台编码',
            owner: 'U-SCM-01 / 刘晓阳',
            listingStatus: '停用',
            status: '停用'
        });
        expect(salesUnit.body.data).not.toHaveProperty('externalCodes');
        const listed = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        expect(listed.body.data.some((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-PARAM-ONLY')).toBe(true);
        const filtered = await request(app).get('/api/sales-units?productId=P-MISSING').set('Authorization', `Bearer ${token}`).expect(200);
        expect(filtered.body.data.some((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-PARAM-ONLY')).toBe(false);
        const archived = await request(app).delete(`/api/sales-units/${salesUnit.body.data.salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(archived.body.data).toMatchObject({ salesUnitCode: 'SU-PARAM-ONLY', status: '已归档', deleteMode: 'archived', canHardDelete: true });
        await app.locals.stagingDatabase.close();
    });
    it('keeps explicit disabled sales unit status ahead of a conflicting listed payload', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-disabled-priority-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-DISABLED-PRIORITY',
            name: '显式停用商品',
            listingStatus: '已上架',
            status: '停用'
        })
            .expect(201);
        expect(salesUnit.body.data).toMatchObject({
            salesUnitCode: 'SU-DISABLED-PRIORITY',
            listingStatus: '停用',
            status: '停用'
        });
        const updated = await request(app)
            .patch(`/api/sales-units/${salesUnit.body.data.salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '显式停用商品已编辑', listingStatus: '启用', status: '停用' })
            .expect(200);
        expect(updated.body.data).toMatchObject({
            salesUnitCode: 'SU-DISABLED-PRIORITY',
            name: '显式停用商品已编辑',
            listingStatus: '停用',
            status: '停用'
        });
        await app.locals.stagingDatabase.close();
    });
    it('restores a paused sales unit from a status-only enabled payload', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-status-only-restore-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-STATUS-ONLY-RESTORE',
            name: '状态恢复商品',
            listingStatus: '暂停销售',
            status: '启用'
        })
            .expect(201);
        expect(salesUnit.body.data).toMatchObject({
            salesUnitCode: 'SU-STATUS-ONLY-RESTORE',
            listingStatus: '停用',
            status: '停用'
        });
        const restored = await request(app)
            .patch(`/api/sales-units/${salesUnit.body.data.salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ status: '启用' })
            .expect(200);
        expect(restored.body.data).toMatchObject({
            salesUnitCode: 'SU-STATUS-ONLY-RESTORE',
            listingStatus: '启用',
            status: '启用'
        });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT status, data_json FROM sales_units_optional WHERE id = ?')
            .get(salesUnit.body.data.salesUnitId) as {
            status: string;
            data_json: string;
        };
        expect(stored.status).toBe('启用');
        expect(JSON.parse(stored.data_json)).toMatchObject({ listingStatus: '启用', status: '启用' });
        await app.locals.stagingDatabase.close();
    });
    it('normalizes legacy pending listing status to enabled when enabled status is submitted', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-explicit-pending-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-EXPLICIT-PENDING',
            name: '显式待发布商品',
            listingStatus: '待发布',
            status: '启用'
        })
            .expect(201);
        expect(salesUnit.body.data).toMatchObject({
            salesUnitCode: 'SU-EXPLICIT-PENDING',
            listingStatus: '启用',
            status: '启用'
        });
        const updated = await request(app)
            .patch(`/api/sales-units/${salesUnit.body.data.salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '显式待发布商品已编辑', listingStatus: '待发布', status: '启用' })
            .expect(200);
        expect(updated.body.data).toMatchObject({
            salesUnitCode: 'SU-EXPLICIT-PENDING',
            name: '显式待发布商品已编辑',
            listingStatus: '启用',
            status: '启用'
        });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT status, data_json FROM sales_units_optional WHERE id = ?')
            .get(salesUnit.body.data.salesUnitId) as {
            status: string;
            data_json: string;
        };
        expect(stored.status).toBe('启用');
        expect(JSON.parse(stored.data_json)).toMatchObject({ listingStatus: '启用', status: '启用' });
        await app.locals.stagingDatabase.close();
    });
    it('maps a legacy pending listing-status-only update to enabled sales unit status', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-pending-listing-only-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-PENDING-LISTING-ONLY',
            name: '待发布单字段商品',
            listingStatus: '停用'
        })
            .expect(201);
        expect(salesUnit.body.data).toMatchObject({
            salesUnitCode: 'SU-PENDING-LISTING-ONLY',
            listingStatus: '停用',
            status: '停用'
        });
        const updated = await request(app)
            .patch(`/api/sales-units/${salesUnit.body.data.salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ listingStatus: '待发布' })
            .expect(200);
        expect(updated.body.data).toMatchObject({
            salesUnitCode: 'SU-PENDING-LISTING-ONLY',
            listingStatus: '启用',
            status: '启用'
        });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT status, data_json FROM sales_units_optional WHERE id = ?')
            .get(salesUnit.body.data.salesUnitId) as {
            status: string;
            data_json: string;
        };
        expect(stored.status).toBe('启用');
        expect(JSON.parse(stored.data_json)).toMatchObject({ listingStatus: '启用', status: '启用' });
        await app.locals.stagingDatabase.close();
    });
    it('keeps archived sales units archived when later edits include sales status fields', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-archived-status-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-ARCHIVED-STATUS',
            name: '待归档商品',
            listingStatus: '启用',
            status: '启用'
        })
            .expect(201);
        await request(app).delete(`/api/sales-units/${salesUnit.body.data.salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
        const updated = await request(app)
            .patch(`/api/sales-units/${salesUnit.body.data.salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '归档商品已编辑', listingStatus: '暂停销售', status: '停用' })
            .expect(200);
        expect(updated.body.data).toMatchObject({
            salesUnitCode: 'SU-ARCHIVED-STATUS',
            name: '归档商品已编辑',
            listingStatus: '停用',
            status: '已归档'
        });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT status, data_json FROM sales_units_optional WHERE id = ?')
            .get(salesUnit.body.data.salesUnitId) as {
            status: string;
            data_json: string;
        };
        expect(stored.status).toBe('已归档');
        expect(JSON.parse(stored.data_json)).toMatchObject({ listingStatus: '停用', status: '已归档' });
        await app.locals.stagingDatabase.close();
    });
    it('preserves legacy disabled sales units on unrelated edits without normalizing them to enabled', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-legacy-disabled-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const legacyRow = {
            salesUnitId: 'SU-LEGACY-DISABLED',
            salesUnitCode: 'SU-LEGACY-DISABLED',
            name: '存量停用商品',
            productId: '',
            productCode: '',
            productName: '',
            components: [],
            componentsSummary: '',
            externalCodes: '',
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '已上架',
            status: '停用',
            qty30d: 0,
            netSales30d: 0,
            grossProfit30d: 0
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run(legacyRow.salesUnitId, '', legacyRow.salesUnitCode, legacyRow.status, JSON.stringify(legacyRow));
        const updated = await request(app)
            .patch(`/api/sales-units/${legacyRow.salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '存量停用商品已改名' })
            .expect(200);
        expect(updated.body.data).toMatchObject({
            salesUnitId: legacyRow.salesUnitId,
            name: '存量停用商品已改名',
            listingStatus: '停用',
            status: '停用'
        });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT status, data_json FROM sales_units_optional WHERE id = ?')
            .get(legacyRow.salesUnitId) as {
            status: string;
            data_json: string;
        };
        expect(stored.status).toBe('停用');
        expect(JSON.parse(stored.data_json)).toMatchObject({ listingStatus: '停用', status: '停用' });
        await app.locals.stagingDatabase.close();
    });
    it('does not re-enable legacy paused sales units on unrelated edits', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-legacy-paused-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const legacyRow = {
            salesUnitId: 'SU-LEGACY-PAUSED',
            salesUnitCode: 'SU-LEGACY-PAUSED',
            name: '存量暂停商品',
            productId: '',
            productCode: '',
            productName: '',
            components: [],
            componentsSummary: '',
            externalCodes: '',
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '暂停销售',
            status: '启用',
            qty30d: 0,
            netSales30d: 0,
            grossProfit30d: 0
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run(legacyRow.salesUnitId, '', legacyRow.salesUnitCode, legacyRow.status, JSON.stringify(legacyRow));
        const updated = await request(app)
            .patch(`/api/sales-units/${legacyRow.salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '存量暂停商品已改名' })
            .expect(200);
        expect(updated.body.data).toMatchObject({
            salesUnitId: legacyRow.salesUnitId,
            name: '存量暂停商品已改名',
            listingStatus: '停用',
            status: '停用'
        });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT status, data_json FROM sales_units_optional WHERE id = ?')
            .get(legacyRow.salesUnitId) as {
            status: string;
            data_json: string;
        };
        expect(stored.status).toBe('停用');
        expect(JSON.parse(stored.data_json)).toMatchObject({ listingStatus: '停用', status: '停用' });
        await app.locals.stagingDatabase.close();
    });
    it('keeps product-scoped sales-unit reads consistent for legacy optional rows with productId only in data_json', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-legacy-json-product-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SKU-LEGACY-JSON-PRODUCT',
            productName: 'SKU 旧字段产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        const otherProduct = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SKU-LEGACY-JSON-OTHER',
            productName: 'SKU 旧字段另一产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const otherProductId = otherProduct.body.data.productId as string;
        const legacyRow = {
            salesUnitId: 'SU-LEGACY-JSON-PRODUCT',
            salesUnitCode: 'SU-LEGACY-JSON-PRODUCT',
            name: '旧字段商品',
            productId,
            productCode: '',
            productName: '',
            components: [],
            componentsSummary: '',
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '启用',
            status: '启用'
        };
        const driftedRow = {
            salesUnitId: 'SU-LEGACY-JSON-DRIFTED',
            salesUnitCode: 'SU-LEGACY-JSON-DRIFTED',
            name: '旧字段冲突商品',
            productId,
            productCode: '',
            productName: '',
            components: [],
            componentsSummary: '',
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '启用',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
         VALUES (?, '', ?, ?, ?)`)
            .run(legacyRow.salesUnitId, legacyRow.salesUnitCode, legacyRow.status, JSON.stringify(legacyRow));
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run(driftedRow.salesUnitId, otherProductId, driftedRow.salesUnitCode, driftedRow.status, JSON.stringify(driftedRow));
        const unfiltered = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        const scoped = await request(app).get(`/api/sales-units?productId=${encodeURIComponent(productId)}`).set('Authorization', `Bearer ${token}`).expect(200);
        const otherScoped = await request(app)
            .get(`/api/sales-units?productId=${encodeURIComponent(otherProductId)}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(unfiltered.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === legacyRow.salesUnitId)).toMatchObject({
            salesUnitId: legacyRow.salesUnitId,
            productId
        });
        expect(unfiltered.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === driftedRow.salesUnitId)).toMatchObject({
            salesUnitId: driftedRow.salesUnitId,
            productId: otherProductId
        });
        expect(scoped.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === legacyRow.salesUnitId)).toMatchObject({
            salesUnitId: legacyRow.salesUnitId,
            productId
        });
        expect(scoped.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === driftedRow.salesUnitId)).toBeUndefined();
        expect(otherScoped.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === driftedRow.salesUnitId)).toMatchObject({
            salesUnitId: driftedRow.salesUnitId,
            productId: otherProductId
        });
        await app.locals.stagingDatabase.close();
    });
    it('moves sales units between optional and product-linked storage when product association changes', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-association-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SKU-ASSOC-01',
            productName: 'SKU 关联测试产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ salesUnitCode: 'SU-ASSOC-MOVE', name: '先维护参数商品', productCode: 'NOT-A-REAL-PRODUCT' })
            .expect(201);
        const salesUnitId = salesUnit.body.data.salesUnitId as string;
        expect(salesUnit.body.data).toMatchObject({ productId: '', productCode: '', productName: '' });
        const attached = await request(app)
            .patch(`/api/sales-units/${salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ productId, salesUnitCode: 'SU-ASSOC-MOVE', name: '已关联产品商品', productCode: 'SHOULD-BE-IGNORED' })
            .expect(200);
        expect(attached.body.data).toMatchObject({
            productId,
            productCode: 'SKU-ASSOC-01',
            productName: 'SKU 关联测试产品'
        });
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_unit_components WHERE sales_unit_id = ?').get(salesUnitId) as {
            count: number;
        }).count).toBe(1);
        const linkedList = await request(app).get(`/api/sales-units?productId=${productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(linkedList.body.data.some((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnitId)).toBe(true);
        const detached = await request(app)
            .patch(`/api/sales-units/${salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ productId: '', salesUnitCode: 'SU-ASSOC-MOVE', name: '清空关联商品', productCode: 'NOT-A-REAL-PRODUCT' })
            .expect(200);
        expect(detached.body.data).toMatchObject({ productId: '', productCode: '', productName: '' });
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM sales_unit_components WHERE sales_unit_id = ?').get(salesUnitId) as {
            count: number;
        }).count).toBe(0);
        const detachedList = await request(app).get(`/api/sales-units?productId=${productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(detachedList.body.data.some((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnitId)).toBe(false);
        await app.locals.stagingDatabase.close();
    });
    it('returns current product names for linked sales units after product rename', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-product-rename-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SKU-RENAME-01',
            productName: 'SKU 关联改名前产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId, salesUnitCode: 'SU-RENAME-LINKED', name: '关联改名商品' })
            .expect(201);
        const salesUnitId = salesUnit.body.data.salesUnitId as string;
        await request(app)
            .patch(`/api/products/${productId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ productName: 'SKU 关联改名后产品' })
            .expect(200);
        const salesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        expect(salesUnits.body.data.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnitId)).toMatchObject({
            productId,
            productCode: 'SKU-RENAME-01',
            productName: 'SKU 关联改名后产品'
        });
        const detail = await request(app).get(`/api/products/${productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(detail.body.data.relatedSalesUnits.find((row: {
            salesUnitId: string;
        }) => row.salesUnitId === salesUnitId)).toMatchObject({
            productId,
            productCode: 'SKU-RENAME-01',
            productName: 'SKU 关联改名后产品'
        });
        await app.locals.stagingDatabase.close();
    });
    it('does not permanently delete archived sales units while quote references remain', async () => {
        await withFutureWritesEnabled(async () => {
            const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-reference-delete-')), 'staging.sqlite');
            const app = await createTestApp(dbPath);
            const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
            const product = await request(app)
                .post('/api/products')
                .set('Authorization', `Bearer ${token}`)
                .send({
                productCode: 'SKU-REF-01',
                productName: 'SKU 引用保护产品',
                brandName: '测试品牌',
                category: '测试品类',
                specification: '测试规格',
                status: '启用'
            })
                .expect(201);
            const productId = product.body.data.productId as string;
            const salesUnit = await request(app)
                .post('/api/sales-units')
                .set('Authorization', `Bearer ${token}`)
                .send({ productId, salesUnitCode: 'SU-REF-PROTECTED', name: '引用保护 SKU' })
                .expect(201);
            const salesUnitId = salesUnit.body.data.salesUnitId as string;
            await request(app)
                .post('/api/channel-quotes')
                .set('Authorization', `Bearer ${token}`)
                .send({ channel: 'direct', salesUnitCode: 'SU-REF-PROTECTED', quotePrice: 120, floorPrice: 99, effectiveFrom: '2026-06-02' })
                .expect(201);
            await request(app).delete(`/api/sales-units/${salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
            const protectedDelete = await request(app).delete(`/api/sales-units/${salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
            const salesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
            expect(protectedDelete.body.data).toMatchObject({
                salesUnitId,
                status: '已归档',
                deleteMode: 'archived',
                canHardDelete: false,
                hasReferences: true
            });
            expect(salesUnits.body.data.find((row: {
                salesUnitId: string;
            }) => row.salesUnitId === salesUnitId)?.status).toBe('已归档');
            await app.locals.stagingDatabase.close();
        });
    });
    it('does not permanently delete archived sales units while sales order references remain', async () => {
        await withFutureWritesEnabled(async () => {
            const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-order-reference-delete-')), 'staging.sqlite');
            const app = await createTestApp(dbPath);
            const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
            const product = await request(app)
                .post('/api/products')
                .set('Authorization', `Bearer ${token}`)
                .send({
                productCode: 'SKU-ORDER-REF-01',
                productName: 'SKU 订单引用产品',
                brandName: '测试品牌',
                category: '测试品类',
                specification: '测试规格',
                status: '启用'
            })
                .expect(201);
            const productId = product.body.data.productId as string;
            const salesUnit = await request(app)
                .post('/api/sales-units')
                .set('Authorization', `Bearer ${token}`)
                .send({ productId, salesUnitCode: 'SU-ORDER-REF', name: '订单引用 SKU' })
                .expect(201);
            const salesUnitId = salesUnit.body.data.salesUnitId as string;
            await request(app)
                .post('/api/sales-orders')
                .set('Authorization', `Bearer ${token}`)
                .send({ orderNo: 'SO-ORDER-REF-01', salesUnitCode: 'SU-ORDER-REF', amount: 120, quantity: 1, settlementMonth: '2026-06', orderDate: '2026-06-08' })
                .expect(201);
            await request(app).delete(`/api/sales-units/${salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
            const protectedDelete = await request(app).delete(`/api/sales-units/${salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
            expect(protectedDelete.body.data).toMatchObject({
                salesUnitId,
                status: '已归档',
                deleteMode: 'archived',
                canHardDelete: false,
                hasReferences: true
            });
            const salesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
            expect(salesUnits.body.data.find((row: {
                salesUnitId: string;
            }) => row.salesUnitId === salesUnitId)?.status).toBe('已归档');
            await app.locals.stagingDatabase.close();
        });
    });
    it('does not permanently delete archived sales units with outbound, posted-sales, dealer-price, or owner-rule references', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-unit-history-reference-delete-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const database = app.locals.stagingDatabase.database;
        await database
            .prepare(`INSERT INTO warehouses (id, name, status, data_json)
             VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
            .run('WH-SALES-UNIT-HISTORY-REF', '销售单元历史引用仓', '启用', JSON.stringify({ id: 'WH-SALES-UNIT-HISTORY-REF', name: '销售单元历史引用仓', status: '启用' }));
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({ productCode: 'SKU-HISTORY-REF-01', productName: '销售单元历史引用产品', status: '启用' })
            .expect(201);
        const productId = product.body.data.productId as string;
        const createSalesUnit = async (suffix: string) => {
            const salesUnit = await request(app)
                .post('/api/sales-units')
                .set('Authorization', `Bearer ${token}`)
                .send({ productId, salesUnitCode: `SU-HISTORY-REF-${suffix}`, name: `销售单元历史引用 ${suffix}` })
                .expect(201);
            return {
                salesUnitId: salesUnit.body.data.salesUnitId as string,
                salesUnitCode: salesUnit.body.data.salesUnitCode as string
            };
        };
        const outbound = await createSalesUnit('OUTBOUND');
        const posted = await createSalesUnit('POSTED');
        const dealerPrice = await createSalesUnit('DEALER');
        const ownerRule = await createSalesUnit('OWNER');
        await database.prepare(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name, quantity, outbound_date, status, data_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run('WOL-SALES-UNIT-HISTORY-REF', 'OBI-SALES-UNIT-HISTORY-REF', 'WH-SALES-UNIT-HISTORY-REF', outbound.salesUnitId, '历史店铺', outbound.salesUnitCode, '销售单元历史引用 OUTBOUND', 1, '2026-06-01', 'active', JSON.stringify({ salesUnitId: outbound.salesUnitId }));
        await database.prepare(`INSERT INTO posted_sales_lines
          (id, staged_order_id, sales_unit_id, settlement_month, version_no, status, data_json)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run('PSL-SALES-UNIT-HISTORY-REF', 'SSO-SALES-UNIT-HISTORY-REF', posted.salesUnitId, '2026-06', 1, 'active', JSON.stringify({ salesUnitId: posted.salesUnitId }));
        await database.prepare(`INSERT INTO dealer_price_versions
          (id, shop_id, sales_unit_id, effective_from, version_no, status, data_json)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run('DPV-SALES-UNIT-HISTORY-REF', 'SHOP-SALES-UNIT-HISTORY-REF', dealerPrice.salesUnitId, '2026-06-01', 1, 'active', JSON.stringify({ salesUnitId: dealerPrice.salesUnitId }));
        await database.prepare(`INSERT INTO owner_assignment_rules
          (id, sales_unit_code, owner_user, data_json)
          VALUES (?, ?, ?, ?)`)
            .run('OAR-SALES-UNIT-HISTORY-REF', ownerRule.salesUnitCode, 'U-SA-01 / 王娇娇', JSON.stringify({ salesUnitCode: ownerRule.salesUnitCode }));
        for (const salesUnit of [outbound, posted, dealerPrice, ownerRule]) {
            await request(app).delete(`/api/sales-units/${salesUnit.salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
            const protectedDelete = await request(app).delete(`/api/sales-units/${salesUnit.salesUnitId}`).set('Authorization', `Bearer ${token}`).expect(200);
            expect(protectedDelete.body.data).toMatchObject({
                salesUnitId: salesUnit.salesUnitId,
                status: '已归档',
                deleteMode: 'archived',
                canHardDelete: false,
                hasReferences: true
            });
        }
        await app.locals.stagingDatabase.close();
    });
    it('requires, preserves, and uniquely validates user-supplied product codes', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-code-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        await createCatalogFragments(app, token);
        await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productName: '缺少编码产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('PRODUCT_CODE_REQUIRED');
        });
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'manual-keep-01',
            productName: '测试产品编码',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        expect(product.body.data.productCode).toBe('MANUAL-KEEP-01');
        await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'MANUAL-KEEP-01',
            productName: '重复编码产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('DUPLICATE_PRODUCT_CODE');
        });
        const updated = await request(app)
            .patch(`/api/products/${product.body.data.productId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SHOULD-NOT-CHANGE-01',
            productName: '测试产品编码已改名',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(200);
        expect(updated.body.data.productCode).toBe('MANUAL-KEEP-01');
        await app.locals.stagingDatabase.close();
    });
    it('keeps manually entered product codes when catalog-only fields change', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-initial-code-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        await request(app)
            .post('/api/product-catalog/brands')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '测试品牌', code: 'TB', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/product-catalog/categories')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '测试品类', code: 'TC', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/product-catalog/specifications')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '标准规格', code: 'STD', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SAMPLE-DRINK-01',
            productName: 'Sample Drink',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '标准规格'
        })
            .expect(201);
        expect(product.body.data.productCode).toBe('SAMPLE-DRINK-01');
        await app.locals.stagingDatabase.close();
    });
    it('keeps products aligned when a catalog category is renamed by code', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-catalog-rename-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        await createCatalogFragments(app, token);
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'CATALOG-RENAME-01',
            productName: '目录同步测试产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格'
        })
            .expect(201);
        const catalog = await request(app).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        const category = catalog.body.data.categories.find((row: {
            code: string;
        }) => row.code === 'TC') as {
            id: string;
        };
        await request(app)
            .patch(`/api/product-catalog/categories/${category.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '用户上传新品类', code: 'TC', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(200);
        const products = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        const updatedProduct = await request(app).get(`/api/products/${product.body.data.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(products.body.data.find((row: {
            productId: string;
        }) => row.productId === product.body.data.productId)?.category).toBe('用户上传新品类');
        expect(updatedProduct.body.data.product.category).toBe('用户上传新品类');
        await app.locals.stagingDatabase.close();
    });
    it('keeps product codes stable when a product specification code changes', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-spec-code-sync-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        await createCatalogFragments(app, token);
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'SPEC-SYNC-01',
            productName: '规格同步测试产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格'
        })
            .expect(201);
        expect(product.body.data.productCode).toBe('SPEC-SYNC-01');
        const catalog = await request(app).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        const specification = catalog.body.data.specifications.find((row: {
            code: string;
        }) => row.code === 'SPEC') as {
            id: string;
        };
        await request(app)
            .patch(`/api/product-catalog/specifications/${specification.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '测试规格', code: 'TRY', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(200);
        const updatedProduct = await request(app).get(`/api/products/${product.body.data.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(updatedProduct.body.data.product.productCode).toBe('SPEC-SYNC-01');
        await app.locals.stagingDatabase.close();
    });
    it('persists product notes and exposes simple bidirectional product relations', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-product-relations-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        await createCatalogFragments(app, token);
        const standard = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'REL-STANDARD-01',
            productName: '关联标准装',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            productNote: '标准售卖规格'
        })
            .expect(201);
        const trial = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'REL-TRIAL-01',
            productName: '关联试喝装',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            productNote: '售卖型试喝装'
        })
            .expect(201);
        await request(app)
            .put(`/api/products/${standard.body.data.productId}/relations`)
            .set('Authorization', `Bearer ${token}`)
            .send({ relatedProductIds: [trial.body.data.productId, trial.body.data.productId] })
            .expect(200);
        await request(app)
            .put(`/api/products/${standard.body.data.productId}/relations`)
            .set('Authorization', `Bearer ${token}`)
            .send({ relatedProductIds: [standard.body.data.productId] })
            .expect(400);
        const standardDetail = await request(app).get(`/api/products/${standard.body.data.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        const trialDetail = await request(app).get(`/api/products/${trial.body.data.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(standardDetail.body.data.product.productNote).toBe('标准售卖规格');
        expect(trialDetail.body.data.product.productNote).toBe('售卖型试喝装');
        expect(standardDetail.body.data.productRelations).toHaveLength(1);
        expect(standardDetail.body.data.productRelations[0].relatedProductId).toBe(trial.body.data.productId);
        expect(trialDetail.body.data.productRelations).toHaveLength(1);
        expect(trialDetail.body.data.productRelations[0].relatedProductId).toBe(standard.body.data.productId);
        await app.locals.stagingDatabase.close();
    });
    it('preserves user-supplied owners instead of replacing unknown owners with the first default user', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-owner-preserve-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'OWNER-PRESERVE-01',
            productName: '负责人保留测试',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '标准规格',
            productOwner: '外部负责人'
        })
            .expect(201);
        const listed = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        expect(product.body.data.productOwner).toBe('外部负责人');
        expect(listed.body.data.find((row: {
            productId: string;
        }) => row.productId === product.body.data.productId)?.productOwner).toBe('外部负责人');
        await app.locals.stagingDatabase.close();
    });
    it('persists core writes across restart and records audit logs', async () => {
        await withFutureWritesEnabled(async () => {
            const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-write-')), 'staging.sqlite');
            const app = await createTestApp(dbPath);
            const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
            const product = await request(app)
                .post('/api/products')
                .set('Authorization', `Bearer ${token}`)
                .send({ productCode: 'TEST-P-01', productName: '测试产品', specification: '标准款', category: '测试分类', status: '启用' })
                .expect(201);
            const productId = product.body.data.productId as string;
            expect(product.body.data.productOwner).toBe('U-PM-01 / 蔡燕');
            expect(product.body.data.brandName).toBe('未填写品牌');
            expect(product.body.data.lifecycleStage).toBe('准备上市');
            await request(app)
                .patch(`/api/products/${productId}`)
                .set('Authorization', `Bearer ${token}`)
                .send({ productName: '测试产品改名', specification: '升级款', category: '测试分类', status: '启用' })
                .expect(200);
            await request(app)
                .post(`/api/products/${productId}/cost-versions`)
                .set('Authorization', `Bearer ${token}`)
                .send({ effectiveFrom: '2026-06-01', estimatedBomCost: 42.5, materialCost: 28.2, packagingCost: 7.1, changeReason: '预发测试新增成本版本' })
                .expect(201);
            await request(app)
                .post(`/api/products/${productId}/price-versions`)
                .set('Authorization', `Bearer ${token}`)
                .send({ effectiveFrom: '2026-06-01', msrp: 199, standardPrice: 159, channelGuidancePrice: 149, floorPrice: 99, changeReason: '预发测试新增价格版本' })
                .expect(201);
            const salesUnit = await request(app)
                .post('/api/sales-units')
                .set('Authorization', `Bearer ${token}`)
                .send({ productId, salesUnitCode: 'SU-TEST-01', name: '测试销售单元', components: [{ productId, quantity: 1 }] })
                .expect(201);
            expect(salesUnit.body.data.owner).toBe('U-ECM-01 / 陈君权');
            await request(app)
                .patch(`/api/sales-units/${salesUnit.body.data.salesUnitId}`)
                .set('Authorization', `Bearer ${token}`)
                .send({ status: '停用' })
                .expect(200);
            const quote = await request(app)
                .post('/api/channel-quotes')
                .set('Authorization', `Bearer ${token}`)
                .send({
                channel: 'douyin',
                channelLabel: '抖音',
                shop: '测试直播间',
                salesUnitCode: 'SU-TEST-01',
                salesUnitName: '测试销售单元',
                quotePrice: 88,
                floorPrice: 99,
                effectiveFrom: '2026-06-02',
                ownerUser: '系统管理员'
            })
                .expect(201);
            expect(quote.body.data.belowFloor).toBe(true);
            expect(quote.body.data.status).toBe('低于底价');
            await request(app)
                .post('/api/profit-dashboard/expense-ledger')
                .set('Authorization', `Bearer ${token}`)
                .send({ expenseDate: '2026-06-03', category: '平台服务费', amount: 1200, settlementMonth: '2026-06', source: '预发测试', owner: '系统管理员' })
                .expect(201)
                .expect((response) => {
                expect(response.body.data.category).toBe('平台服务费');
            });
            await app.locals.stagingDatabase.close();
            const restarted = await createTestApp(dbPath);
            const restartedToken = (await request(restarted).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
            const persistedProduct = await request(restarted).get(`/api/products/${productId}`).set('Authorization', `Bearer ${restartedToken}`).expect(200);
            const persistedQuotes = await request(restarted).get('/api/channel-quotes').set('Authorization', `Bearer ${restartedToken}`).expect(200);
            const persistedLedger = await request(restarted).get('/api/profit-dashboard/expense-ledger').set('Authorization', `Bearer ${restartedToken}`).expect(200);
            const auditLogs = await request(restarted).get('/api/audit-logs').set('Authorization', `Bearer ${restartedToken}`).expect(200);
            expect(persistedProduct.body.data.product.productName).toBe('测试产品改名');
            expect(persistedProduct.body.data.costVersions[0].changeReason).toBe('预发测试新增成本版本');
            expect(persistedProduct.body.data.priceVersions[0].snapshot.floorPrice).toBe(99);
            expect(persistedQuotes.body.data.some((row: {
                id: string;
            }) => row.id === quote.body.data.id)).toBe(true);
            expect(persistedLedger.body.data.some((row: {
                category: string;
                amount: number;
            }) => row.category === '平台服务费' && row.amount === 1200)).toBe(true);
            expect(auditLogs.body.data.filter((row: {
                target: string;
            }) => row.target.includes(productId)).length).toBeGreaterThanOrEqual(3);
            await restarted.locals.stagingDatabase.close();
        });
    });
    it('keeps unopened future write APIs closed by default', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-future-gate-')), 'staging.sqlite');
        const app = await createTestApp(dbPath);
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({ channel: 'douyin', channelLabel: '抖音', salesUnitCode: 'SU-FUTURE', quotePrice: 88, floorPrice: 99, effectiveFrom: '2026-06-02' })
            .expect(404)
            .expect((response) => {
            expect(response.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
        });
        await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${token}`)
            .send({ expenseDate: '2026-06-03', category: '平台服务费', amount: 1200, settlementMonth: '2026-06' })
            .expect(404);
        await request(app).post('/api/month-close/2026-06/lock').set('Authorization', `Bearer ${token}`).expect(404);
        await request(app).post('/api/performance-attributions').set('Authorization', `Bearer ${token}`).send({ owner: '销售', salesAmount: 100, ratio: 50, settlementMonth: '2026-06' }).expect(404);
        await request(app).post('/api/commission/snapshot').set('Authorization', `Bearer ${token}`).send({ settlementMonth: '2026-06', previewId: 'CPV-1' }).expect(404);
        await app.locals.stagingDatabase.close();
    });
    it('validates sales import amounts and rejects confirmation after month close', async () => {
        const dbPath = join(mkdtempSync(join(tmpdir(), 'rbos-sales-import-guard-')), 'staging.sqlite');
        const app = await createTestApp(dbPath, { futureWriteApisEnabled: true });
        const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const invalidPreview = await request(app)
            .post('/api/sales-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ csv: 'order_no,amount,settlement_month\nSO-1,-1,2026-05\nSO-2,not-a-number,2026-05' })
            .expect(201);
        expect(invalidPreview.body.data.status).toBe('待修正');
        expect(invalidPreview.body.data.validationErrors.map((error: {
            field: string;
        }) => error.field)).toEqual(['amount', 'amount']);
        const validPreview = await request(app)
            .post('/api/sales-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ csv: 'order_no,amount,settlement_month\nSO-3,100,2026-05' })
            .expect(201);
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
         VALUES ('MC-2026-05', '2026-05', 1, '已锁账', '{}', '{}')`)
            .run();
        await request(app)
            .post('/api/sales-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: validPreview.body.data.batchId })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        });
        await app.locals.stagingDatabase.close();
    });
});
