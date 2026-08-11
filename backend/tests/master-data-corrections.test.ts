import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

async function setup() {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'cogentia-master-data-correction-')), 'test.sqlite');
    const app = await createApp({ databaseUrl: await testDatabaseUrl(dbPath) });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    const token = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
    const db = app.locals.stagingDatabase;
    const goods = {
        salesUnitId: 'SU-PENDING-CORRECTION',
        salesUnitCode: 'WAREHOUSE-NEW-001',
        name: '仓库新货品',
        productId: '',
        productCode: '',
        productName: '',
        components: [],
        componentsSummary: '',
        owner: '待电商负责人校正',
        listingStatus: '停用',
        status: '停用',
        codeReviewStatus: 'pending',
        codeReviewLabel: '待校正货品编号与组成产品',
        createdFrom: 'outbound_import'
    };
    await db.database.prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
      VALUES (?, '', ?, '停用', ?)`).run(goods.salesUnitId, goods.salesUnitCode, JSON.stringify(goods));
    return { app, db, token, goods };
}

describe('master-data correction workflow', () => {
    it('keeps sales import roles read-only while ecommerce managers own goods correction writes', async () => {
        const { app, db, goods } = await setup();
        await db.database.prepare(`UPDATE users
          SET data_json = jsonb_set(data_json, '{passwordResetRequired}', 'false'::jsonb)
          WHERE id = 'U-SA-01'`).run();
        const assistantToken = (await request(app)
            .post('/api/auth/login')
            .send({ loginAccount: 'wangjiaojiao', password: 'Demo123!' })
            .expect(200)).body.data.token as string;
        const assistantHeaders = { Authorization: `Bearer ${assistantToken}` };

        await request(app).get('/api/master-data-corrections/goods').set(assistantHeaders).expect(200);
        await request(app)
            .patch(`/api/master-data-corrections/goods/${goods.salesUnitId}`)
            .set(assistantHeaders)
            .send({ goodsName: goods.name, components: [], complete: false })
            .expect(403);
        await request(app)
            .post(`/api/master-data-corrections/goods/${goods.salesUnitId}/product-requests`)
            .set(assistantHeaders)
            .send({ requestedName: '不应由销售创建的产品', quantity: 1 })
            .expect(403);

        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM master_data_correction_tasks').get()).toEqual({ count: 0 });
        await db.close();
    });

    it('keeps temporary request identity outside product master data and completes the linked goods atomically', async () => {
        const { app, db, token, goods } = await setup();
        const headers = { Authorization: `Bearer ${token}` };

        const initial = await request(app).get('/api/master-data-corrections/goods').set(headers).expect(200);
        expect(initial.body.data).toEqual([expect.objectContaining({ goodsId: goods.salesUnitId, goodsCode: goods.salesUnitCode, persisted: false })]);

        const createdRequest = await request(app)
            .post(`/api/master-data-corrections/goods/${goods.salesUnitId}/product-requests`)
            .set(headers)
            .send({ requestedName: '山药米饮单瓶', quantity: 6 })
            .expect(201);
        const requestId = createdRequest.body.data.requestId as string;
        expect(requestId).toMatch(/^PCR-/);

        await request(app)
            .patch(`/api/master-data-corrections/goods/${goods.salesUnitId}`)
            .set(headers)
            .send({ goodsName: '山药米饮六瓶装', components: [{ kind: 'product_request', requestId, quantity: 6 }], complete: true })
            .expect(409);

        const productQueue = await request(app).get('/api/master-data-corrections/product-requests').set(headers).expect(200);
        expect(productQueue.body.data).toEqual([expect.objectContaining({ requestId, goodsCode: goods.salesUnitCode, requestedName: '山药米饮单瓶' })]);

        const completed = await request(app)
            .post(`/api/master-data-corrections/product-requests/${requestId}/complete`)
            .set(headers)
            .send({
                productCode: 'FZ-YMSY-001',
                productName: '山药米饮单瓶',
                brandName: '馥植',
                category: '饮品',
                specification: '单瓶',
                unit: '瓶',
                lifecycleStage: '准备上市',
                status: '启用'
            })
            .expect(200);
        expect(completed.body.data).toMatchObject({ goodsCorrectionCompleted: true, product: { productCode: 'FZ-YMSY-001' } });

        const product = await db.database.prepare('SELECT product_code, data_json FROM products WHERE product_code = ?').get('FZ-YMSY-001') as { product_code: string; data_json: string };
        expect(product.product_code).toBe('FZ-YMSY-001');
        expect(JSON.stringify(product)).not.toContain(requestId);
        expect(await db.database.prepare('SELECT id FROM sales_units_optional WHERE id = ?').get(goods.salesUnitId)).toBeUndefined();
        const formal = await db.database.prepare('SELECT id, product_id, data_json FROM sales_units WHERE id = ?').get(goods.salesUnitId) as { id: string; product_id: string; data_json: string };
        expect(formal.id).toBe(goods.salesUnitId);
        const component = await db.database.prepare('SELECT product_id, quantity FROM sales_unit_components WHERE sales_unit_id = ?').get(goods.salesUnitId) as { product_id: string; quantity: number };
        expect(component).toEqual({ product_id: formal.product_id, quantity: 6 });
        const taskRows = await db.database.prepare('SELECT task_type, status FROM master_data_correction_tasks ORDER BY task_type').all() as Array<{ task_type: string; status: string }>;
        expect(taskRows).toEqual([{ task_type: 'goods_correction', status: 'completed' }, { task_type: 'product_creation', status: 'completed' }]);
        expect((await request(app).get('/api/master-data-corrections/goods').set(headers).expect(200)).body.data).toEqual([]);
        await request(app).delete(`/api/master-data-corrections/product-requests/${requestId}`).set(headers).expect(409);
        await db.close();
    });

    it('lets product editors delete a pending product request and removes its draft goods reference', async () => {
        const { app, db, token, goods } = await setup();
        const headers = { Authorization: `Bearer ${token}` };
        const created = await request(app)
            .post(`/api/master-data-corrections/goods/${goods.salesUnitId}/product-requests`)
            .set(headers)
            .send({ requestedName: '不再需要创建的产品', quantity: 2 })
            .expect(201);
        const requestId = created.body.data.requestId as string;

        await db.database.prepare(`UPDATE users
          SET data_json = jsonb_set(data_json, '{passwordResetRequired}', 'false'::jsonb)
          WHERE id = 'U-ECM-01'`).run();
        const ecommerceRole = await db.database.prepare("SELECT permissions_json FROM roles WHERE id = 'ecommerce_manager'").get() as { permissions_json: string };
        const ecommercePermissions = Array.from(new Set([...(JSON.parse(ecommerceRole.permissions_json) as string[]), 'product.edit']));
        await db.database.prepare("UPDATE roles SET permissions_json = ? WHERE id = 'ecommerce_manager'").run(JSON.stringify(ecommercePermissions));
        const ecommerceToken = (await request(app)
            .post('/api/auth/login')
            .send({ loginAccount: 'chenjunquan', password: 'Demo123!' })
            .expect(200)).body.data.token as string;
        await request(app)
            .delete(`/api/master-data-corrections/product-requests/${requestId}`)
            .set('Authorization', `Bearer ${ecommerceToken}`)
            .expect(403)
            .expect((response) => expect(response.body.error.code).toBe('PRODUCT_CENTER_ROLE_REQUIRED'));

        const deleted = await request(app)
            .delete(`/api/master-data-corrections/product-requests/${requestId}`)
            .set(headers)
            .expect(200);
        expect(deleted.body.data).toEqual({ requestId, deleted: true, goodsCorrectionStatus: 'pending' });
        expect(await db.database.prepare('SELECT id FROM master_data_correction_tasks WHERE id = ?').get(requestId)).toBeUndefined();
        expect((await request(app).get('/api/master-data-corrections/product-requests').set(headers).expect(200)).body.data).toEqual([]);
        expect((await request(app).get('/api/master-data-corrections/goods').set(headers).expect(200)).body.data)
            .toEqual([expect.objectContaining({ goodsId: goods.salesUnitId, status: 'pending', components: [] })]);
        expect(await db.database.prepare("SELECT action, target FROM audit_logs WHERE action = '删除待校正产品申请' AND target = ?").get(`产品申请 ${requestId}`))
            .toEqual({ action: '删除待校正产品申请', target: `产品申请 ${requestId}` });
        await request(app).delete(`/api/master-data-corrections/product-requests/${requestId}`).set(headers).expect(404);
        await db.close();
    });

    it('completes a pending good directly with an existing product without creating a product request', async () => {
        const { app, db, token, goods } = await setup();
        const headers = { Authorization: `Bearer ${token}` };
        const product = await request(app).post('/api/products').set(headers).send({
            productCode: 'EXISTING-001',
            productName: '已有产品',
            brandName: '测试品牌',
            category: '测试分类',
            specification: '标准规格'
        }).expect(201);
        await request(app)
            .patch(`/api/master-data-corrections/goods/${goods.salesUnitId}`)
            .set(headers)
            .send({
                goodsName: '已有产品组合装',
                components: [{ kind: 'product', productId: product.body.data.productId, quantity: 2 }],
                complete: true
            })
            .expect(200);
        const component = await db.database.prepare('SELECT product_id, quantity FROM sales_unit_components WHERE sales_unit_id = ?').get(goods.salesUnitId) as { product_id: string; quantity: number };
        expect(component).toEqual({ product_id: product.body.data.productId, quantity: 2 });
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM master_data_correction_tasks WHERE task_type = 'product_creation'").get()).toEqual({ count: 0 });
        await db.close();
    });

    it('lets goods editors send a temporary product from a formal good to the product center', async () => {
        const { app, db, token, goods } = await setup();
        const headers = { Authorization: `Bearer ${token}` };
        const existingProduct = await request(app).post('/api/products').set(headers).send({
            productCode: 'EXISTING-FORMAL-001',
            productName: '已有正式产品',
            brandName: '测试品牌',
            category: '测试分类',
            specification: '标准规格'
        }).expect(201);
        const existingProductId = existingProduct.body.data.productId as string;
        await request(app)
            .patch(`/api/master-data-corrections/goods/${goods.salesUnitId}`)
            .set(headers)
            .send({
                goodsName: '正式组合货品',
                components: [{ kind: 'product', productId: existingProductId, quantity: 2 }],
                complete: true
            })
            .expect(200);
        await db.database.prepare("UPDATE sales_units SET data_json = jsonb_set(data_json, '{materialCost}', '12345'::jsonb) WHERE id = ?")
            .run(goods.salesUnitId);
        await db.database.prepare(`INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json)
          VALUES ('SU-LEGACY-FORMAL', ?, 'LEGACY-FORMAL-001', '启用', ?)`)
            .run(existingProductId, JSON.stringify({
                salesUnitId: 'SU-LEGACY-FORMAL',
                salesUnitCode: 'LEGACY-FORMAL-001',
                name: '历史正式货品',
                status: '启用'
            }));

        await request(app)
            .post(`/api/master-data-corrections/goods/${goods.salesUnitId}/product-requests`)
            .set(headers)
            .send({
                requestedName: '不应部分保存的临时产品',
                quantity: 1,
                goodsName: '正式组合货品',
                goodsCode: 'LEGACY-FORMAL-001',
                components: [{ kind: 'product', productId: existingProductId, quantity: 2 }]
            })
            .expect(409);
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM master_data_correction_tasks WHERE task_type = 'product_creation'").get())
            .toEqual({ count: 0 });

        await db.database.prepare(`UPDATE users
          SET data_json = jsonb_set(data_json, '{passwordResetRequired}', 'false'::jsonb)
          WHERE id = 'U-ECM-01'`).run();
        const ecommerceRole = await db.database.prepare("SELECT permissions_json FROM roles WHERE id = 'ecommerce_manager'").get() as { permissions_json: string };
        const ecommercePermissions = (JSON.parse(ecommerceRole.permissions_json) as string[]).filter((permission) => !permission.endsWith('.field.view'));
        await db.database.prepare("UPDATE roles SET permissions_json = ? WHERE id = 'ecommerce_manager'").run(JSON.stringify(ecommercePermissions));
        const ecommerceToken = (await request(app)
            .post('/api/auth/login')
            .send({ loginAccount: 'chenjunquan', password: 'Demo123!' })
            .expect(200)).body.data.token as string;
        const createdRequest = await request(app)
            .post(`/api/master-data-corrections/goods/${goods.salesUnitId}/product-requests`)
            .set('Authorization', `Bearer ${ecommerceToken}`)
            .send({
                requestedName: '临时赠品',
                quantity: 1,
                goodsName: '正式组合货品',
                components: [{ kind: 'product', productId: existingProductId, quantity: 2 }]
            })
            .expect(201);
        const requestId = createdRequest.body.data.requestId as string;
        expect(createdRequest.body.data.goods).toMatchObject({ codeReviewStatus: 'pending' });
        expect(createdRequest.body.data.goods.materialCost).toBeNull();

        expect((await request(app).get('/api/master-data-corrections/product-requests').set(headers).expect(200)).body.data)
            .toEqual([expect.objectContaining({ requestId, goodsId: goods.salesUnitId, requestedName: '临时赠品' })]);
        expect((await request(app).get('/api/master-data-corrections/goods').set(headers).expect(200)).body.data)
            .toEqual([expect.objectContaining({
                goodsId: goods.salesUnitId,
                status: 'blocked',
                components: [
                    expect.objectContaining({ kind: 'product', productId: existingProductId, quantity: 2 }),
                    expect.objectContaining({ kind: 'product_request', requestId, requestedName: '临时赠品', quantity: 1 })
                ]
            })]);

        const completedRequest = await request(app)
            .post(`/api/master-data-corrections/product-requests/${requestId}/complete`)
            .set(headers)
            .send({
                productCode: 'TEMP-GIFT-001',
                productName: '正式赠品',
                brandName: '测试品牌',
                category: '赠品',
                specification: '单件'
            })
            .expect(200);
        const createdProductId = completedRequest.body.data.product.productId as string;

        const formalComponents = await db.database.prepare(`SELECT product_id, quantity
          FROM sales_unit_components WHERE sales_unit_id = ? ORDER BY product_id`).all(goods.salesUnitId) as Array<{ product_id: string; quantity: number }>;
        expect(formalComponents).toHaveLength(2);
        expect(formalComponents).toContainEqual({ product_id: existingProductId, quantity: 2 });
        expect(formalComponents).toContainEqual({ product_id: createdProductId, quantity: 1 });
        const completedGoods = await db.database.prepare('SELECT data_json FROM sales_units WHERE id = ?').get(goods.salesUnitId) as { data_json: string };
        expect(JSON.parse(completedGoods.data_json)).toMatchObject({ codeReviewStatus: 'confirmed' });
        expect((await request(app).get('/api/master-data-corrections/goods').set(headers).expect(200)).body.data).toEqual([]);

        await request(app)
            .post(`/api/master-data-corrections/goods/${goods.salesUnitId}/product-requests`)
            .set('Authorization', `Bearer ${ecommerceToken}`)
            .send({ requestedName: '第二个临时产品', quantity: 4 })
            .expect(201);
        const preservedComponents = await db.database.prepare(`SELECT product_id, quantity
          FROM sales_unit_components WHERE sales_unit_id = ? ORDER BY product_id`).all(goods.salesUnitId) as Array<{ product_id: string; quantity: number }>;
        expect(preservedComponents).toEqual(formalComponents);
        expect(await db.database.prepare('SELECT id FROM sales_units_optional WHERE id = ?').get(goods.salesUnitId)).toBeUndefined();
        const pendingFormalGoods = await db.database.prepare('SELECT data_json FROM sales_units WHERE id = ?').get(goods.salesUnitId) as { data_json: string };
        expect(JSON.parse(pendingFormalGoods.data_json)).toMatchObject({ codeReviewStatus: 'pending' });
        await db.close();
    });
});
