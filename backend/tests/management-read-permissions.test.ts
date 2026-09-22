import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('management permissions can read implied resources', () => {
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
        const dir = mkdtempSync(join(tmpdir(), 'rbos-management-read-'));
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
    async function createSettledUserWithRole(app: TestApp, admin: string, input: {
        role: string;
        code: string;
        loginAccount: string;
        permissions: string[];
        visiblePages: string[];
    }) {
        const initialPassword = `${input.code}Initial123!`;
        const settledPassword = `${input.code}Settled123!`;
        await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            role: input.role,
            code: input.code,
            permissions: input.permissions,
            visiblePages: input.visiblePages,
            status: '启用'
        })
            .expect(201);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: input.role, loginAccount: input.loginAccount, initialPassword, role: input.role, status: '启用' })
            .expect(201);
        const initialToken = await tokenFor(app, input.loginAccount, initialPassword);
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initialToken}`)
            .send({ currentPassword: initialPassword, newPassword: settledPassword })
            .expect(200);
        return await tokenFor(app, input.loginAccount, settledPassword);
    }
    it('allows platformShop.manage scoped to sales shop pages to read platform shop resources', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const shopManager = await createSettledUserWithRole(app, admin, {
            role: '店铺资源读取员',
            code: 'SHOPREAD',
            loginAccount: 'platform-shop-read-manager',
            permissions: ['platformShop.manage'],
            visiblePages: ['sales.sales-shops']
        });
        const noAccess = await createSettledUserWithRole(app, admin, {
            role: '店铺无权读取员',
            code: 'SHOPNOACCESS',
            loginAccount: 'platform-shop-read-blocked',
            permissions: ['dashboard.view'],
            visiblePages: ['sales.sales-shops']
        });
        const systemViewer = await createSettledUserWithRole(app, admin, {
            role: '系统只读非店铺角色',
            code: 'SHOPSYSNO',
            loginAccount: 'system-view-shop-blocked',
            permissions: ['system.view'],
            visiblePages: ['system.users']
        });
        const shops = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${shopManager}`).expect(200);
        expect(Array.isArray(shops.body.data)).toBe(true);
        await request(app).get('/api/platform-shop-aliases').set('Authorization', `Bearer ${shopManager}`).expect(200);
        const mappingWarehouses = await request(app).get('/api/warehouse-shop-mappings/warehouses').set('Authorization', `Bearer ${shopManager}`).expect(200);
        expect(mappingWarehouses.body.data.length).toBeGreaterThan(0);
        for (const warehouse of mappingWarehouses.body.data) {
            expect(Object.keys(warehouse).sort()).toEqual(['id', 'name', 'status']);
            await request(app).get(`/api/inventory/warehouses/${warehouse.id}/shop-field-values`).set('Authorization', `Bearer ${shopManager}`).expect(200);
        }
        await request(app).get('/api/warehouse-shop-mappings/warehouses').expect(401);
        await request(app).get('/api/warehouse-shop-mappings/warehouses').set('Authorization', `Bearer ${noAccess}`).expect(403);
        await request(app).get('/api/inventory/warehouses').set('Authorization', `Bearer ${shopManager}`).expect(403);

        const owners = await request(app).get('/api/platform-shops/owner-options').set('Authorization', `Bearer ${shopManager}`).expect(200);
        expect(owners.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'U-ECM-01', name: '陈君权', role: '电商经理', status: '启用' })]));
        expect(JSON.stringify(owners.body.data)).not.toMatch(/loginAccount|password|permissions/);
        await request(app).get('/api/users').set('Authorization', `Bearer ${shopManager}`).expect(403);
        await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${noAccess}`).expect(403);
        await request(app).get('/api/platform-shop-aliases').set('Authorization', `Bearer ${noAccess}`).expect(403);
        await request(app).get('/api/platform-shops/owner-options').set('Authorization', `Bearer ${noAccess}`).expect(403);
        await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${systemViewer}`).expect(403);
        await request(app).get('/api/platform-shop-aliases').set('Authorization', `Bearer ${systemViewer}`).expect(403);
    });
    it('allows salesData.import scoped to the sales data page to read outbound supporting resources', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const salesDataImporter = await createSettledUserWithRole(app, admin, {
            role: '出库导入映射读取员',
            code: 'OUTMAPREAD',
            loginAccount: 'outbound-mapping-read-manager',
            permissions: ['salesData.view', 'salesData.import'],
            visiblePages: ['sales.sales-data-import']
        });
        const noAccess = await createSettledUserWithRole(app, admin, {
            role: '出库导入映射无权读取员',
            code: 'OUTMAPNOACCESS',
            loginAccount: 'outbound-mapping-read-blocked',
            permissions: ['dashboard.view'],
            visiblePages: ['sales.sales-data-import']
        });
        const drawerReadEndpoints = [
            '/api/sales-units/warehouse-codes',
            '/api/platform-shop-aliases',
            '/api/warehouse-shop-mappings?warehouseId=WH-RUNJIA',
            '/api/platform-shops',
            '/api/inventory/warehouses?includeArchived=true'
        ];
        for (const endpoint of drawerReadEndpoints) {
            await request(app).get(endpoint).set('Authorization', `Bearer ${salesDataImporter}`).expect(200);
            await request(app).get(endpoint).set('Authorization', `Bearer ${noAccess}`).expect(403);
        }
        const warehouses = await request(app).get('/api/inventory/warehouses').set('Authorization', `Bearer ${salesDataImporter}`).expect(200);
        const warehouseId = warehouses.body.data[0]?.id as string;
        expect(warehouseId).toBeTruthy();
        await request(app).get(`/api/inventory/warehouses/${warehouseId}/shop-field-values`).set('Authorization', `Bearer ${salesDataImporter}`).expect(200);
        await request(app).get(`/api/inventory/warehouses/${warehouseId}/shop-field-values`).set('Authorization', `Bearer ${noAccess}`).expect(403);
        await request(app)
            .put(`/api/inventory/warehouses/${warehouseId}/shop-field-mappings`)
            .set('Authorization', `Bearer ${salesDataImporter}`)
            .send({ assignments: [] })
            .expect(403);
        await request(app)
            .post(`/api/inventory/warehouses/${warehouseId}/shop-field-mapping-jobs`)
            .set('Authorization', `Bearer ${salesDataImporter}`)
            .send({ id: 'WSMJ-00000000-0000-4000-8000-000000000000', assignments: [] })
            .expect(403);
        await request(app)
            .get(`/api/inventory/warehouses/${warehouseId}/shop-field-mapping-jobs/WSMJ-00000000-0000-4000-8000-000000000000`)
            .set('Authorization', `Bearer ${salesDataImporter}`)
            .expect(403);
    });
});
