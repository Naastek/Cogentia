import { cleanupTestDatabases, testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from './helpers/request.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPostgresRepositories } from '../src/db/repositories/postgresRepositories.js';
import { seedStagingDatabase } from '../src/db/seed.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('backend API foundation', () => {
    type TestApp = Awaited<ReturnType<typeof createApp>>;
    const apps: TestApp[] = [];
    const dirs: string[] = [];
    const envRestores: Array<() => void> = [];
    afterEach(async () => {
        for (const restore of envRestores.splice(0)) {
            restore();
        }
        for (const app of apps.splice(0)) {
            await app.locals.stagingDatabase?.close();
        }
        await cleanupTestDatabases();
        for (const dir of dirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });
    async function appForTest(prefix = 'rbos-api-', options: {
        futureWriteApisEnabled?: boolean;
    } = {}) {
        const dir = mkdtempSync(join(tmpdir(), prefix));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled: options.futureWriteApisEnabled });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        apps.push(app);
        return app;
    }
    async function appForTestWithLegacyDuplicateProductCodes() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-api-legacy-dup-code-'));
        dirs.push(dir);
        const dbPath = join(dir, 'staging.sqlite');
        const databaseUrl = await testDatabaseUrl(dbPath);
        const db = openStagingDatabase(databaseUrl);
        await db.database.exec(`CREATE TABLE products (
        product_id TEXT PRIMARY KEY,
        product_code TEXT NOT NULL,
        product_name TEXT NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
        const insert = db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)');
        await insert.run('P-IMPORT-DUP-A', 'IMPORT-DUP-CODE-001', '重复编码产品 A', '启用', JSON.stringify({ productId: 'P-IMPORT-DUP-A', productCode: 'IMPORT-DUP-CODE-001', productName: '重复编码产品 A', status: '启用' }));
        await insert.run('P-IMPORT-DUP-B', 'IMPORT-DUP-CODE-001', '重复编码产品 B', '启用', JSON.stringify({ productId: 'P-IMPORT-DUP-B', productCode: 'IMPORT-DUP-CODE-001', productName: '重复编码产品 B', status: '启用' }));
        await db.close();
        const app = await createApp({ databaseUrl });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        apps.push(app);
        return app;
    }
    function enableFutureWritesForTest() {
        const previous = process.env.ENABLE_FUTURE_WRITE_APIS;
        process.env.ENABLE_FUTURE_WRITE_APIS = 'true';
        envRestores.push(() => {
            if (previous === undefined) {
                delete process.env.ENABLE_FUTURE_WRITE_APIS;
            }
            else {
                process.env.ENABLE_FUTURE_WRITE_APIS = previous;
            }
        });
    }
    async function adminToken(app: TestApp) {
        const response = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
        return response.body.data.token as string;
    }
    async function seedConfirmedMonth(app: TestApp, settlementMonth: string) {
        await app.locals.stagingDatabase.database.prepare(`INSERT INTO warehouse_outbound_import_batches
          (id, warehouse_id, source_filename, template_type, settlement_month, status, period_start, period_end, row_count, validation_json, data_json, posted_at)
          VALUES (?, 'WH-AH-CZ', 'month-close-test.xlsx', 'standard', ?, 'confirmed', ?, ?, 0, '{}', '{}', CURRENT_TIMESTAMP)`)
          .run(`BATCH-CLOSE-${settlementMonth}`, settlementMonth, `${settlementMonth}-01`, `${settlementMonth}-28`);
    }
    async function tokenFor(app: TestApp, loginAccount: string, password = 'Demo123!') {
        const response = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
        return response.body.data.token as string;
    }
    async function activatedTokenFor(app: TestApp, loginAccount: string, nextPassword: string) {
        const initialToken = await tokenFor(app, loginAccount);
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initialToken}`)
            .send({ currentPassword: 'Demo123!', newPassword: nextPassword })
            .expect(200);
        return await tokenFor(app, loginAccount, nextPassword);
    }
    it('keeps liveness independent while health reports PostgreSQL readiness', async () => {
        const app = await appForTest('rbos-api-health-');
        const incomingRequestId = '550e8400-e29b-41d4-a716-446655440000';

        const ready = await request(app)
            .get('/health')
            .set('x-request-id', incomingRequestId)
            .expect(200);
        expect(ready.body.data).toMatchObject({ status: 'ready' });
        expect(ready.body.meta.requestId).toBe(incomingRequestId);
        await request(app).get('/live').expect(200).expect((response) => {
            expect(response.body.data).toMatchObject({ status: 'ok' });
        });

        const database = app.locals.stagingDatabase!;
        const unavailable = vi.spyOn(database, 'query').mockRejectedValue(new Error('simulated PostgreSQL outage'));

        await request(app).get('/health').expect(503).expect((response) => {
            expect(response.body.error.code).toBe('DATABASE_UNAVAILABLE');
        });
        await request(app).get('/live').expect(200).expect((response) => {
            expect(response.body.data).toMatchObject({ status: 'ok' });
        });
        unavailable.mockRestore();
    });
    it('preserves safe inbound request IDs and replaces invalid IDs with unique generated IDs', async () => {
        const app = await appForTest('rbos-api-request-id-');
        const safeRequestId = 'req-550e8400-e29b-41d4-a716-446655440000';
        const safe = await request(app).get('/live').set('x-request-id', safeRequestId).expect(200);
        expect(safe.body.meta.requestId).toBe(safeRequestId);

        const invalid = 'not a safe request id';
        const first = await request(app).get('/live').set('x-request-id', invalid).expect(200);
        const second = await request(app).get('/live').set('x-request-id', invalid).expect(200);
        expect(first.body.meta.requestId).toMatch(/^req-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        expect(second.body.meta.requestId).toMatch(/^req-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        expect(first.body.meta.requestId).not.toBe(invalid);
        expect(second.body.meta.requestId).not.toBe(first.body.meta.requestId);

        const tokenShaped = await request(app).get('/live').set('x-request-id', 'eyJhbGciOiJIUzI1Ni.token.signature').expect(200);
        expect(tokenShaped.body.meta.requestId).toMatch(/^req-[0-9a-f-]{36}$/i);
        expect(tokenShaped.body.meta.requestId).not.toContain('eyJhbGci');

        const numericIdentityShaped = await request(app).get('/live').set('x-request-id', 'req-13800138000').expect(200);
        expect(numericIdentityShaped.body.meta.requestId).toMatch(/^req-[0-9a-f-]{36}$/i);
        expect(numericIdentityShaped.body.meta.requestId).not.toBe('req-13800138000');
    });
    it('assigns a request ID before parsing JSON and rejects malformed payloads cleanly', async () => {
        const app = await appForTest('rbos-api-invalid-json-');
        const response = await request(app)
            .post('/api/auth/login')
            .set('content-type', 'application/json')
            .send('{"loginAccount":')
            .expect(400);
        expect(response.body.error.code).toBe('INVALID_JSON_PAYLOAD');
        expect(response.body.error.requestId).toMatch(/^req-[0-9a-f-]{36}$/i);
    });
    it('keeps a request ID when authenticated-user lookup fails before route dispatch', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-api-auth-context-failure-'));
        dirs.push(dir);
        const database = openStagingDatabase(await testDatabaseUrl(join(dir, 'staging.sqlite')));
        await runMigrations(database);
        await seedStagingDatabase(database);
        await seedDefaultTestUsers(database);
        const repositories = createPostgresRepositories(database);
        const app = await createApp({ database, repositories });
        apps.push(app);
        const token = await adminToken(app);
        vi.spyOn(repositories.users, 'getUserById').mockRejectedValue(new Error('simulated auth repository outage'));

        const response = await request(app)
            .get('/api/auth/me')
            .set('authorization', `Bearer ${token}`)
            .expect(500);
        expect(response.body.error.code).toBe('INTERNAL_ERROR');
        expect(response.body.error.requestId).toMatch(/^req-[0-9a-f-]{36}$/i);
    });
    async function createSettledUserWithRole(app: TestApp, admin: string, input: {
        role: string;
        code: string;
        loginAccount: string;
        permissions: string[];
        visiblePages?: string[] | null;
        initialPassword?: string;
        password?: string;
    }) {
        const rolePayload = {
            role: input.role,
            code: input.code,
            permissions: input.permissions,
            status: '启用',
            ...(Object.prototype.hasOwnProperty.call(input, 'visiblePages') ? { visiblePages: input.visiblePages } : {})
        };
        const role = await request(app).post('/api/roles').set('Authorization', `Bearer ${admin}`).send(rolePayload).expect(201);
        const initialPassword = input.initialPassword ?? `${input.code}Initial123!`;
        const password = input.password ?? `${input.code}Settled123!`;
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: input.role, loginAccount: input.loginAccount, initialPassword, role: input.role, status: '启用' })
            .expect(201);
        const initial = await tokenFor(app, input.loginAccount, initialPassword);
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial}`)
            .send({ currentPassword: initialPassword, newPassword: password })
            .expect(200);
        return {
            roleId: role.body.data.id as string,
            token: await tokenFor(app, input.loginAccount, password)
        };
    }
    it('snapshots the future write API gate when the app starts', async () => {
        enableFutureWritesForTest();
        const app = await appForTest('rbos-api-future-gate-snapshot-');
        const token = await adminToken(app);
        delete process.env.ENABLE_FUTURE_WRITE_APIS;
        const response = await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({
            channel: 'direct',
            channelLabel: '直营',
            shop: '测试客户',
            salesUnitCode: 'SU-FUTURE-GATE',
            quotePrice: -10,
            floorPrice: 99,
            effectiveFrom: '2026-06-02',
            ownerUser: '系统管理员'
        })
            .expect(400);
        expect(response.body.error.code).toBe('INVALID_QUOTE_PAYLOAD');
    });
    async function createCatalogFragments(app: TestApp, token: string) {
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
    async function createProductFixture(app: TestApp, token: string) {
        await createCatalogFragments(app, token);
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'API-PRODUCT-001',
            productName: '接口测试产品',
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
            .send({ effectiveFrom: '2026-06-01', estimatedBomCost: 42.5, changeReason: '接口测试成本版本' })
            .expect(201);
        await request(app)
            .post(`/api/products/${productId}/price-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', standardPrice: 159, floorPrice: 99, changeReason: '接口测试价格版本' })
            .expect(201);
        const salesUnit = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId, salesUnitCode: 'SU-API-001', name: '接口测试销售单元' })
            .expect(201);
        return { product, productId, salesUnitCode: salesUnit.body.data.salesUnitCode as string };
    }
    async function createSimpleProduct(app: TestApp, token: string, suffix: string, productName = `组合测试产品 ${suffix}`) {
        const response = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: `COMBO-PRODUCT-${suffix}`,
            productName,
            brandName: '组合测试品牌',
            category: '组合测试品类',
            specification: '标准规格',
            status: '启用'
        })
            .expect(201);
        return response.body.data as {
            productId: string;
            productCode: string;
            productName: string;
        };
    }
    it('serves health status', async () => {
        const app = await appForTest();
        const response = await request(app).get('/health').expect(200);
        expect(response.body.data.status).toBe('ready');
    });
    it('persists isolated table preferences with personal-over-system precedence and restore-by-delete', async () => {
        const app = await appForTest('rbos-api-table-preferences-');
        const admin = await adminToken(app);
        const productManager = await activatedTokenFor(app, 'caiyan', 'ProductPreference123!');
        const supplyChain = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyPreference123!');
        const tableKey = '/products:productId:productCode,productName,createdAt,action';
        const tablePath = `/api/table-preferences/${encodeURIComponent(tableKey)}`;
        const systemValue = {
            columnOrder: ['productCode', 'productName', 'createdAt', 'action'],
            columnWidths: { productCode: 168, productName: 280 },
            hiddenColumnKeys: ['createdAt'],
            pinnedColumns: ['productCode'],
            sorts: [{ field: 'createdAt', direction: 'asc' }]
        };
        const personalValue = {
            columnOrder: ['productName', 'productCode', 'createdAt', 'action'],
            columnWidths: { productName: 320 },
            hiddenColumnKeys: ['productCode'],
            pinnedColumns: [],
            sorts: [
                { field: 'productName', direction: 'asc' },
                { field: 'createdAt', direction: 'desc' }
            ]
        };
        await request(app).get(tablePath).expect(401);
        const savedSystem = await request(app)
            .put(`${tablePath}/system`)
            .set('Authorization', `Bearer ${admin}`)
            .send(systemValue)
            .expect(200);
        expect(savedSystem.body.data).toEqual({ tableKey, source: 'system', value: systemValue });
        const savedPersonal = await request(app)
            .put(tablePath)
            .set('Authorization', `Bearer ${productManager}`)
            .send(personalValue)
            .expect(200);
        expect(savedPersonal.body.data).toEqual({ tableKey, source: 'personal', value: personalValue });
        const isolated = await request(app).get(tablePath).set('Authorization', `Bearer ${supplyChain}`).expect(200);
        expect(isolated.body.data).toEqual({ tableKey, source: 'system', value: systemValue });
        const nextSystemValue = { ...systemValue, sorts: [{ field: 'createdAt', direction: 'desc' }] };
        await request(app).put(tablePath).set('Authorization', `Bearer ${admin}`).send(personalValue).expect(200);
        const updatedSystem = await request(app).put(`${tablePath}/system`).set('Authorization', `Bearer ${admin}`).send(nextSystemValue).expect(200);
        expect(updatedSystem.body.data).toEqual({ tableKey, source: 'system', value: nextSystemValue });
        const refreshedAdmin = await request(app).get(tablePath).set('Authorization', `Bearer ${admin}`).expect(200);
        expect(refreshedAdmin.body.data).toEqual({ tableKey, source: 'system', value: nextSystemValue });
        const stillPersonal = await request(app).get(tablePath).set('Authorization', `Bearer ${productManager}`).expect(200);
        expect(stillPersonal.body.data.value).toEqual(personalValue);
        const restored = await request(app).delete(tablePath).set('Authorization', `Bearer ${productManager}`).expect(200);
        expect(restored.body.data).toEqual({ tableKey, source: 'system', value: nextSystemValue });
    });
    it('rejects unauthorized, simulated, and invalid table preference writes', async () => {
        const app = await appForTest('rbos-api-table-preference-guards-');
        const admin = await adminToken(app);
        const productManager = await activatedTokenFor(app, 'caiyan', 'PreferenceGuard123!');
        const value = { columnOrder: ['productName', 'action'], sorts: [{ field: 'productName', direction: 'asc' }] };
        const forbidden = await request(app)
            .put('/api/table-preferences/products.main/system')
            .set('Authorization', `Bearer ${productManager}`)
            .send(value)
            .expect(403);
        expect(forbidden.body.error.code).toBe('FORBIDDEN');
        const invalidKey = await request(app)
            .put('/api/table-preferences/bad%20key')
            .set('Authorization', `Bearer ${productManager}`)
            .send(value)
            .expect(400);
        expect(invalidKey.body.error.code).toBe('INVALID_TABLE_KEY');
        const invalidSort = await request(app)
            .put('/api/table-preferences/products.main')
            .set('Authorization', `Bearer ${productManager}`)
            .send({ ...value, sorts: [{ field: 'productName', direction: 'sideways' }] })
            .expect(400);
        expect(invalidSort.body.error.code).toBe('INVALID_TABLE_PREFERENCE');
        const invalidWidth = await request(app)
            .put('/api/table-preferences/products.main')
            .set('Authorization', `Bearer ${productManager}`)
            .send({ ...value, columnWidths: { productName: 5000 } })
            .expect(400);
        expect(invalidWidth.body.error.code).toBe('INVALID_TABLE_PREFERENCE');
        expect(invalidWidth.body.error.message).toContain('列宽');
        const invalidHiddenColumn = await request(app)
            .put('/api/table-preferences/products.main')
            .set('Authorization', `Bearer ${productManager}`)
            .send({ ...value, hiddenColumnKeys: ['action'] })
            .expect(400);
        expect(invalidHiddenColumn.body.error.code).toBe('INVALID_TABLE_PREFERENCE');
        const invalidPinnedColumn = await request(app)
            .put('/api/table-preferences/products.main')
            .set('Authorization', `Bearer ${productManager}`)
            .send({ ...value, pinnedColumns: ['not-in-layout'] })
            .expect(400);
        expect(invalidPinnedColumn.body.error.code).toBe('INVALID_TABLE_PREFERENCE');
        const contradictoryPinnedColumn = await request(app)
            .put('/api/table-preferences/products.main')
            .set('Authorization', `Bearer ${productManager}`)
            .send({ ...value, pinnedColumns: ['productName'], frozenColumns: [{ key: 'productName', side: 'left' }] })
            .expect(400);
        expect(contradictoryPinnedColumn.body.error.code).toBe('INVALID_TABLE_PREFERENCE');
        const switched = await request(app)
            .post('/api/auth/switch-user')
            .set('Authorization', `Bearer ${admin}`)
            .send({ userId: 'U-PM-01' })
            .expect(200);
        const readOnly = await request(app)
            .put('/api/table-preferences/products.main')
            .set('Authorization', `Bearer ${switched.body.data.token}`)
            .send(value)
            .expect(403);
        expect(readOnly.body.error.code).toBe('IMPERSONATION_READ_ONLY');
    });
    it('allows configured local frontend origins for browser API requests', async () => {
        const previousCorsOrigin = process.env.CORS_ORIGIN;
        process.env.CORS_ORIGIN = 'http://127.0.0.1:5173,http://127.0.0.1:5180';
        const app = await appForTest('rbos-cors-');
        if (previousCorsOrigin === undefined) {
            delete process.env.CORS_ORIGIN;
        }
        else {
            process.env.CORS_ORIGIN = previousCorsOrigin;
        }
        await request(app)
            .options('/api/auth/login')
            .set('Origin', 'http://127.0.0.1:5173')
            .set('Access-Control-Request-Method', 'POST')
            .expect(204)
            .expect('Access-Control-Allow-Origin', 'http://127.0.0.1:5173');
        await request(app)
            .options('/api/auth/login')
            .set('Origin', 'http://127.0.0.1:5180')
            .set('Access-Control-Request-Method', 'POST')
            .expect(204)
            .expect('Access-Control-Allow-Origin', 'http://127.0.0.1:5180');
    });
    it('serves product and sales unit endpoints with API envelopes', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const emptyProducts = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        expect(emptyProducts.body.meta.total).toBe(0);
        expect(emptyProducts.body.data).toEqual([]);
        const fixture = await createProductFixture(app, token);
        const products = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        const productListProjection = await request(app).get('/api/products/list-projection').set('Authorization', `Bearer ${token}`).expect(200);
        const product = await request(app).get(`/api/products/${fixture.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        const costVersions = await request(app).get(`/api/products/${fixture.productId}/cost-versions`).set('Authorization', `Bearer ${token}`).expect(200);
        const salesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        const goods = await request(app).get('/api/goods').set('Authorization', `Bearer ${token}`).expect(200);
        const goodsProductOptions = await request(app).get('/api/goods/product-options').set('Authorization', `Bearer ${token}`).expect(200);
        const good = await request(app).get('/api/goods/SU-API-001').set('Authorization', `Bearer ${token}`).expect(200);
        const readiness = await request(app).get('/api/products-readiness').set('Authorization', `Bearer ${token}`).expect(200);
        expect(products.body.meta.total).toBe(1);
        const productListRow = products.body.data.find((row: {
            productId: string;
        }) => row.productId === fixture.productId);
        expect(productListRow).toBeTruthy();
        expect(productListRow.status).toBe('启用');
        expect(productListRow.hasReferences).toBe(true);
        expect(productListRow.canHardDelete).toBe(false);
        expect(productListRow.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2} /);
        expect(productListRow).not.toHaveProperty('isCostRequired');
        expect(productListRow).not.toHaveProperty('maintenanceStatus');
        expect(productListProjection.body.meta.total).toBe(1);
        expect(productListProjection.body.data[0]).toMatchObject({
            product: { productId: fixture.productId, productName: '接口测试产品' },
            latestCostVersion: { snapshot: expect.objectContaining({ estimatedBomCost: 42.5 }) },
            latestPriceVersion: { snapshot: expect.objectContaining({ standardPrice: 159 }) }
        });
        expect(product.body.data.product.productName).toBe('接口测试产品');
        expect(goodsProductOptions.body.data).toEqual([
            {
                productId: fixture.productId,
                productCode: 'API-PRODUCT-001',
                productName: '接口测试产品',
                status: '启用'
            }
        ]);
        expect(product.body.data.product.status).toBe('启用');
        expect(costVersions.body.data[0].versionNo).toBe('v1');
        expect(salesUnits.body.data.some((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-API-001')).toBe(true);
        expect(salesUnits.body.data.find((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-API-001')?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2} /);
        expect(goods.body.meta.total).toBe(salesUnits.body.meta.total);
        expect(goods.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({
                goodsCode: 'SU-API-001',
                goodsName: '接口测试销售单元',
                legacySalesUnitCode: 'SU-API-001'
            })
        ]));
        expect(good.body.data).toMatchObject({
            goodsCode: 'SU-API-001',
            goodsName: '接口测试销售单元',
            legacySalesUnitCode: 'SU-API-001'
        });
        expect(readiness.body.data).toEqual([
            expect.objectContaining({ productId: fixture.productId, costVersionCount: 1, priceVersionCount: 1, updatedAt: expect.any(String) })
        ]);
        const salesAssistant = await activatedTokenFor(app, 'wangjiaojiao', 'SalesAssistantReadiness123!');
        const salesAssistantOptions = await request(app)
            .get('/api/goods/product-options')
            .set('Authorization', `Bearer ${salesAssistant}`)
            .expect(200);
        expect(Object.keys(salesAssistantOptions.body.data[0]).sort()).toEqual(['productCode', 'productId', 'productName', 'status']);
        await request(app).get('/api/products-readiness').set('Authorization', `Bearer ${salesAssistant}`).expect(403);
    });
    it('creates and maintains goods through the canonical goods API while preserving legacy aliases', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const fixture = await createProductFixture(app, token);
        await request(app)
            .post('/api/goods')
            .set('Authorization', `Bearer ${token}`)
            .send({ goodsName: '缺少编码的货品' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error).toMatchObject({
                code: 'GOODS_CODE_REQUIRED',
                message: '货品编号为必填项。'
            });
        });
        const created = await request(app)
            .post('/api/goods')
            .set('Authorization', `Bearer ${token}`)
            .send({
            goodsCode: 'GOOD-API-001',
            goodsName: '统一货品接口测试',
            goodsStatus: '停用',
            goodsComponents: [{ legacyProductId: fixture.productId, quantity: 2 }]
        })
            .expect(201);
        expect(created.body.data).toMatchObject({
            goodsCode: 'GOOD-API-001',
            goodsName: '统一货品接口测试',
            goodsStatus: '停用',
            goodsComponents: [
                {
                    legacyProductId: fixture.productId,
                    quantity: 2
                }
            ],
            legacySalesUnitCode: 'GOOD-API-001'
        });
        const goodsId = created.body.data.goodsId as string;
        const updated = await request(app)
            .patch(`/api/goods/${goodsId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            goodsName: '统一货品接口测试（已更新）',
            goodsStatus: '启用',
            goodsComponents: [{ legacyProductId: fixture.productId, quantity: 3 }]
        })
            .expect(200);
        expect(updated.body.data).toMatchObject({
            goodsId,
            goodsCode: 'GOOD-API-001',
            goodsName: '统一货品接口测试（已更新）',
            goodsStatus: '启用',
            goodsComponents: [
                {
                    legacyProductId: fixture.productId,
                    quantity: 3
                }
            ],
            legacySalesUnitId: goodsId
        });
        const pending = await request(app)
            .post('/api/goods')
            .set('Authorization', `Bearer ${token}`)
            .send({
            goodsCode: 'GOOD-PENDING-001',
            goodsName: '待校正货品',
            codeReviewStatus: 'pending'
        })
            .expect(201);
        await request(app)
            .patch(`/api/goods/${pending.body.data.goodsId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ codeReviewStatus: 'confirmed' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error).toMatchObject({
                code: 'GOODS_COMPONENTS_REQUIRED',
                message: '人工校正货品时，必须至少选择一个组成产品。'
            });
        });
        const corrected = await request(app)
            .patch(`/api/goods/${pending.body.data.goodsId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            goodsCode: 'WAREHOUSE-GOOD-001',
            goodsComponents: [{ legacyProductId: fixture.productId, quantity: 1 }],
            codeReviewStatus: 'confirmed'
        })
            .expect(200);
        expect(corrected.body.data).toMatchObject({
            goodsCode: 'WAREHOUSE-GOOD-001',
            codeReviewStatus: 'confirmed',
            codeReviewLabel: '已人工校正',
            codeReviewedAt: expect.any(String),
            codeReviewedBy: expect.any(String),
            goodsComponents: [{ legacyProductId: fixture.productId, quantity: 1 }]
        });
        const foundByCode = await request(app)
            .get('/api/goods/good-api-001')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(foundByCode.body.data).toMatchObject({
            goodsId,
            goodsCode: 'GOOD-API-001',
            goodsName: '统一货品接口测试（已更新）'
        });
        const archived = await request(app)
            .delete(`/api/goods/${goodsId}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(archived.body.data).toMatchObject({
            goodsId,
            goodsStatus: '已归档',
            deleteMode: 'archived',
            canHardDelete: true
        });
        const hardDeleted = await request(app)
            .delete(`/api/goods/${goodsId}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(hardDeleted.body.data).toMatchObject({
            goodsId,
            goodsCode: 'GOOD-API-001',
            deleteMode: 'hard_deleted',
            canHardDelete: true
        });
        await request(app)
            .get(`/api/goods/${goodsId}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(404);
    });
    it('fails closed for ambiguous goods reads and uses only internal goods IDs for canonical writes', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const first = await request(app)
            .post('/api/goods')
            .set('Authorization', `Bearer ${token}`)
            .send({ goodsCode: 'GOODS-IDENTITY-COLLISION', goodsName: '编码匹配货品' })
            .expect(201);
        await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitId: 'GOODS-IDENTITY-COLLISION',
            salesUnitCode: 'GOODS-OTHER-CODE',
            name: 'ID 匹配货品'
        })
            .expect(201);
        await request(app)
            .get('/api/goods/GOODS-IDENTITY-COLLISION')
            .set('Authorization', `Bearer ${token}`)
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('AMBIGUOUS_GOODS_IDENTITY');
        });
        const updated = await request(app)
            .patch('/api/goods/GOODS-IDENTITY-COLLISION')
            .set('Authorization', `Bearer ${token}`)
            .send({ goodsName: '仅更新 ID 匹配货品' })
            .expect(200);
        expect(updated.body.data).toMatchObject({
            goodsId: 'GOODS-IDENTITY-COLLISION',
            goodsCode: 'GOODS-OTHER-CODE',
            goodsName: '仅更新 ID 匹配货品'
        });
        const rows = await request(app)
            .get('/api/goods')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(rows.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({
                goodsId: first.body.data.goodsId,
                goodsCode: 'GOODS-IDENTITY-COLLISION',
                goodsName: '编码匹配货品'
            }),
            expect.objectContaining({
                goodsId: 'GOODS-IDENTITY-COLLISION',
                goodsCode: 'GOODS-OTHER-CODE',
                goodsName: '仅更新 ID 匹配货品'
            })
        ]));
    });
    it('imports product workbooks as one transaction and returns precise row locations for failures', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const failed = await request(app)
            .post('/api/products/import-workbook')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productPlan: {
                catalogOptionsToCreate: [
                    {
                        kind: 'brands',
                        input: { name: '导入失败品牌', code: 'IMPBAD', owner: 'U-PM-01 / 蔡燕', status: '启用' },
                        source: { sheet: '产品资料', row: 2, field: '品牌' }
                    }
                ],
                catalogOptionsToUpdate: [],
                productsToCreate: [
                    {
                        input: {
                            productCode: 'IMPORT-ROLLBACK-001',
                            productName: '应回滚导入产品',
                            brandName: '导入失败品牌',
                            category: '导入失败品类',
                            specification: '标准规格',
                            productOwner: 'U-PM-01 / 蔡燕',
                            lifecycleStage: '准备上市',
                            productNote: ''
                        },
                        source: { sheet: '产品资料', row: 2, field: '产品编码' }
                    }
                ],
                productsToUpdate: [],
                skippedRows: 0
            },
            financialPlan: {
                costVersionsToCreate: [
                    {
                        productCode: 'IMPORT-ROLLBACK-001',
                        input: { effectiveFrom: '2026-07-01', estimatedBomCost: 'not-a-number', changeReason: '导入失败成本' },
                        source: { sheet: '成本体系', row: 2, field: 'estimatedBomCost' }
                    }
                ],
                priceVersionsToCreate: [],
                skippedRows: 0
            }
        })
            .expect(400);
        expect(failed.body.error.code).toBe('PRODUCT_IMPORT_VALIDATION_FAILED');
        expect(failed.body.error.details).toEqual([
            expect.objectContaining({ sheet: '成本体系', row: 2, field: 'estimatedBomCost', reason: expect.stringContaining('有效数字') })
        ]);
        const products = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        const catalog = await request(app).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        expect(products.body.data.some((row: {
            productCode: string;
        }) => row.productCode === 'IMPORT-ROLLBACK-001')).toBe(false);
        expect(catalog.body.data.brands.some((row: {
            code: string;
        }) => row.code === 'IMPBAD')).toBe(false);
    });
    it('rejects product workbook imports when any required sheet permission is missing', async () => {
        const app = await appForTest();
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainImport403!');
        const response = await request(app)
            .post('/api/products/import-workbook')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            productPlan: {
                catalogOptionsToCreate: [],
                catalogOptionsToUpdate: [],
                productsToCreate: [
                    {
                        input: {
                            productCode: 'IMPORT-FORBIDDEN-001',
                            productName: '无权限导入产品',
                            brandName: '无权限品牌',
                            category: '无权限品类',
                            specification: '标准规格',
                            productOwner: 'U-PM-01 / 蔡燕',
                            lifecycleStage: '准备上市',
                            productNote: ''
                        },
                        source: { sheet: '产品资料', row: 2, field: '产品编码' }
                    }
                ],
                productsToUpdate: [],
                skippedRows: 0
            },
            financialPlan: { costVersionsToCreate: [], priceVersionsToCreate: [], skippedRows: 0 }
        })
            .expect(403);
        expect(response.body.error.code).toBe('PRODUCT_IMPORT_PERMISSION_DENIED');
    });
    it('imports product workbook catalog, product, cost, and price rows with old completion counts', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const imported = await request(app)
            .post('/api/products/import-workbook')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productPlan: {
                catalogOptionsToCreate: [
                    { kind: 'brands', input: { name: '导入品牌', code: 'IMPBR', owner: 'U-PM-01 / 蔡燕', status: '启用' }, source: { sheet: '产品资料', row: 2, field: '品牌' } },
                    { kind: 'categories', input: { name: '导入品类', code: 'IMPCAT', owner: 'U-PM-01 / 蔡燕', status: '启用' }, source: { sheet: '产品资料', row: 2, field: '品类' } },
                    { kind: 'specifications', input: { name: '导入规格', code: 'IMPSPEC', owner: 'U-PM-01 / 蔡燕', status: '启用' }, source: { sheet: '产品资料', row: 2, field: '规格' } }
                ],
                catalogOptionsToUpdate: [],
                productsToCreate: [
                    {
                        input: {
                            productCode: 'IMPORT-SUCCESS-001',
                            productName: '成功导入产品',
                            brandName: '导入品牌',
                            category: '导入品类',
                            specification: '导入规格',
                            productOwner: 'U-PM-01 / 蔡燕',
                            lifecycleStage: '准备上市',
                            productNote: ''
                        },
                        source: { sheet: '产品资料', row: 2, field: '产品编码' }
                    }
                ],
                productsToUpdate: [],
                skippedRows: 0
            },
            financialPlan: {
                costVersionsToCreate: [
                    {
                        productCode: 'IMPORT-SUCCESS-001',
                        input: { effectiveFrom: '2026-07-01', estimatedBomCost: 35.3, factoryCost: 35.3, onlineCost: 42.3, changeReason: '批量导入成本' },
                        source: { sheet: '成本体系', row: 2, field: '出厂成本' }
                    }
                ],
                priceVersionsToCreate: [
                    {
                        productCode: 'IMPORT-SUCCESS-001',
                        input: { effectiveFrom: '2026-07-01', msrp: 200, expectedDealRate: 0.88, expectedDealPrice: 176, standardPrice: 176, supplyPrice: 150, changeReason: '批量导入价格' },
                        source: { sheet: '价格体系', row: 2, field: '线上建议零售价' }
                    }
                ],
                skippedRows: 0
            }
        })
            .expect(201);
        expect(imported.body.data.counts).toMatchObject({
            catalogOptionsCreated: 3,
            catalogOptionsUpdated: 0,
            productsCreated: 1,
            productsUpdated: 0,
            costVersionsCreated: 1,
            priceVersionsCreated: 1,
            skippedProductRows: 0,
            skippedFinancialRows: 0
        });
        const products = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        const product = products.body.data.find((row: {
            productCode: string;
        }) => row.productCode === 'IMPORT-SUCCESS-001');
        expect(product).toMatchObject({ productName: '成功导入产品' });
        const detail = await request(app).get(`/api/products/${product.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(detail.body.data.costVersions).toHaveLength(1);
        expect(detail.body.data.priceVersions).toHaveLength(1);
    });
    it('updates workbook catalog options before creating options that reuse freed codes', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const originalCategory = await request(app)
            .post('/api/product-catalog/categories')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '旧目录项 A', code: 'REUSEA', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        const imported = await request(app)
            .post('/api/products/import-workbook')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productPlan: {
                catalogOptionsToCreate: [
                    {
                        kind: 'categories',
                        input: { name: '新目录项 B', code: 'REUSEA', owner: 'U-PM-01 / 蔡燕', status: '启用' },
                        source: { sheet: '产品资料', row: 2, field: '品类' }
                    }
                ],
                catalogOptionsToUpdate: [
                    {
                        kind: 'categories',
                        optionId: originalCategory.body.data.id,
                        input: { name: '旧目录项 A 改码', code: 'REUSEA2', owner: 'U-PM-01 / 蔡燕', status: '启用' },
                        source: { sheet: '产品资料', row: 2, field: '品类' }
                    }
                ],
                productsToCreate: [
                    {
                        input: {
                            productCode: 'IMPORT-REUSE-CODE-001',
                            productName: '复用目录编码导入产品',
                            brandName: '复用测试品牌',
                            category: '新目录项 B',
                            specification: '标准规格',
                            productOwner: 'U-PM-01 / 蔡燕',
                            lifecycleStage: '准备上市',
                            productNote: ''
                        },
                        source: { sheet: '产品资料', row: 2, field: '产品编码' }
                    }
                ],
                productsToUpdate: [],
                skippedRows: 0
            },
            financialPlan: { costVersionsToCreate: [], priceVersionsToCreate: [], skippedRows: 0 }
        })
            .expect(201);
        expect(imported.body.data.counts).toMatchObject({ catalogOptionsCreated: 1, catalogOptionsUpdated: 1, productsCreated: 1 });
        const catalog = await request(app).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        const categories = catalog.body.data.categories as Array<{
            id: string;
            name: string;
            code: string;
        }>;
        const updatedA = categories.find((row) => row.name === '旧目录项 A 改码');
        const createdB = categories.find((row) => row.name === '新目录项 B');
        expect(updatedA).toMatchObject({ id: originalCategory.body.data.id, code: 'REUSEA2' });
        expect(createdB).toMatchObject({ code: 'REUSEA' });
        const products = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        const product = products.body.data.find((row: {
            productCode: string;
        }) => row.productCode === 'IMPORT-REUSE-CODE-001');
        const detail = await request(app).get(`/api/products/${product.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(detail.body.data.product).toMatchObject({
            category: '新目录项 B',
            catalogOptionIds: expect.objectContaining({ categories: createdB?.id })
        });
    });
    it('rejects workbook financial rows whose product code matches duplicate legacy products and rolls back', async () => {
        const app = await appForTestWithLegacyDuplicateProductCodes();
        const token = await adminToken(app);
        const response = await request(app)
            .post('/api/products/import-workbook')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productPlan: { catalogOptionsToCreate: [], catalogOptionsToUpdate: [], productsToCreate: [], productsToUpdate: [], skippedRows: 0 },
            financialPlan: {
                costVersionsToCreate: [
                    {
                        productCode: 'IMPORT-DUP-CODE-001',
                        input: { effectiveFrom: '2026-07-01', estimatedBomCost: 12.3, changeReason: '重复编码导入成本' },
                        source: { sheet: '成本体系', row: 3, field: '出厂成本' }
                    }
                ],
                priceVersionsToCreate: [],
                skippedRows: 0
            }
        })
            .expect(400);
        expect(response.body.error.code).toBe('PRODUCT_IMPORT_VALIDATION_FAILED');
        expect(response.body.error.details).toEqual([
            expect.objectContaining({ sheet: '成本体系', row: 3, field: '产品编码', reason: '产品编码存在重复，无法唯一定位。' })
        ]);
        const costCount = await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM product_cost_versions').get() as {
            count: number;
        };
        expect(costCount.count).toBe(0);
    });
    it('requires product and sales unit names instead of silently filling defaults', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const product = await createSimpleProduct(app, token, 'NAME-001');
        await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'MISSING-NAME-001',
            productName: '   ',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('PRODUCT_NAME_REQUIRED');
        });
        await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId: product.productId, salesUnitCode: 'SU-MISSING-NAME', name: '  ' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('SALES_UNIT_NAME_REQUIRED');
        });
    });
    it('returns the authoritative relational sales-unit creation time from create and update writes', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const product = await createSimpleProduct(app, token, 'CREATED-AT');
        const created = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({ productId: product.productId, salesUnitCode: 'SU-WRITE-CREATED-AT', name: '创建时间商品' })
            .expect(201);
        const relational = await app.locals.stagingDatabase.database
            .prepare("SELECT to_char(created_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS \"createdAt\" FROM sales_units WHERE id = ?")
            .get(created.body.data.salesUnitId) as {
            createdAt: string;
        };
        expect(created.body.data.createdAt).toBe(relational.createdAt);
        const updated = await request(app)
            .patch(`/api/sales-units/${created.body.data.salesUnitId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '更新后的创建时间商品' })
            .expect(200);
        expect(updated.body.data.createdAt).toBe(relational.createdAt);
    });
    it('preserves an explicitly blank product owner instead of assigning a default owner', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const created = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'BLANK-OWNER-001',
            productName: '空负责人产品',
            productOwner: '',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        expect(created.body.data.productOwner).toBe('');
        const products = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        expect(products.body.data.find((row: {
            productCode: string;
        }) => row.productCode === 'BLANK-OWNER-001')?.productOwner).toBe('');
    });
    it('persists sales units as validated product compositions and keeps legacy product filtering compatible', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const first = await createSimpleProduct(app, token, 'A', '组合产品 A');
        const second = await createSimpleProduct(app, token, 'B', '组合产品 B');
        const created = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-COMBO-001',
            name: '双产品组合商品',
            owner: 'U-ECM-01 / 陈君权',
            components: [
                { productId: first.productId, quantity: 2 },
                { productId: second.productId, quantity: 3 }
            ],
            listingStatus: '暂停销售',
            status: '待维护'
        })
            .expect(201);
        expect(created.body.data.productId).toBe(first.productId);
        expect(created.body.data.components).toEqual([
            expect.objectContaining({ productId: first.productId, productCode: first.productCode, productName: first.productName, quantity: 2 }),
            expect.objectContaining({ productId: second.productId, productCode: second.productCode, productName: second.productName, quantity: 3 })
        ]);
        expect(created.body.data.componentsSummary).toBe('组合产品 A × 2 + 组合产品 B × 3');
        expect(created.body.data.owner).toBe('U-ECM-01 / 陈君权');
        expect(created.body.data.listingStatus).toBe('停用');
        expect(created.body.data.status).toBe('停用');
        const secondProductSalesUnits = await request(app).get(`/api/sales-units?productId=${second.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(secondProductSalesUnits.body.data.map((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode)).toContain('SU-COMBO-001');
        await request(app)
            .patch('/api/sales-units/SU-COMBO-001')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '无关联组合商品', components: [], listingStatus: '已上架' })
            .expect(200)
            .expect((response) => {
            expect(response.body.data.productId).toBe('');
            expect(response.body.data.components).toEqual([]);
            expect(response.body.data.listingStatus).toBe('启用');
            expect(response.body.data.status).toBe('启用');
        });
        const firstProductSalesUnits = await request(app).get(`/api/sales-units?productId=${first.productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(firstProductSalesUnits.body.data.map((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode)).not.toContain('SU-COMBO-001');
    });
    it('normalizes legacy sales unit statuses on API reads', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = [
            {
                salesUnitId: 'SU-LEGACY-READ-PENDING',
                salesUnitCode: 'SU-LEGACY-READ-PENDING',
                name: '存量待发布商品',
                productId: '',
                productCode: '',
                productName: '',
                components: [],
                componentsSummary: '',
                owner: 'U-ECM-01 / 陈君权',
                listingStatus: '待发布',
                status: '启用'
            },
            {
                salesUnitId: 'SU-LEGACY-READ-DISABLED',
                salesUnitCode: 'SU-LEGACY-READ-DISABLED',
                name: '存量停用商品',
                productId: '',
                productCode: '',
                productName: '',
                components: [],
                componentsSummary: '',
                owner: 'U-ECM-01 / 陈君权',
                listingStatus: '已上架',
                status: '停用'
            }
        ];
        const insert = app.locals.stagingDatabase.database.prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
       VALUES (?, ?, ?, ?, ?)`);
        for (const row of rows) {
            await insert.run(row.salesUnitId, '', row.salesUnitCode, row.status, JSON.stringify(row));
        }
        const response = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        const byCode = new Map(response.body.data.map((row: {
            salesUnitCode: string;
            listingStatus: string;
            status: string;
        }) => [row.salesUnitCode, row]));
        expect(byCode.get('SU-LEGACY-READ-PENDING')).toMatchObject({ listingStatus: '启用', status: '启用' });
        expect(byCode.get('SU-LEGACY-READ-DISABLED')).toMatchObject({ listingStatus: '停用', status: '停用' });
    });
    it('uses all sales unit component quantities for quote and profit cost estimates', async () => {
        const app = await appForTest('rbos-api-', { futureWriteApisEnabled: true });
        const token = await adminToken(app);
        await createCatalogFragments(app, token);
        const first = await createSimpleProduct(app, token, 'COST-A', '组合成本产品 A');
        const second = await createSimpleProduct(app, token, 'COST-B', '组合成本产品 B');
        await request(app)
            .post(`/api/products/${first.productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', onlineCost: 10, expressCost: 1, changeReason: '组合成本 A' })
            .expect(201);
        await request(app)
            .post(`/api/products/${second.productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', onlineCost: 5, expressCost: 2, changeReason: '组合成本 B' })
            .expect(201);
        await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-COMBO-COST',
            name: '组合成本商品',
            components: [
                { productId: first.productId, quantity: 2 },
                { productId: second.productId, quantity: 3 }
            ]
        })
            .expect(201);
        const quote = await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({ channel: 'direct', channelLabel: '直营', shop: '测试客户', salesUnitCode: 'SU-COMBO-COST', quotePrice: 100, floorPrice: 80, effectiveFrom: '2026-06-02' })
            .expect(201);
        expect(quote.body.data).toMatchObject({
            estimatedProductCost: 35,
            estimatedFulfillmentCost: 8,
            estimatedProfit: 57,
            estimatedProfitRate: 0.57
        });
        const salesUnits = await request(app).get('/api/profit-dashboard/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        const salesUnitRow = salesUnits.body.data.find((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-COMBO-COST');
        expect(salesUnitRow).toMatchObject({
            netSales: 100,
            contributionProfit: 57
        });
    });
    it('rejects invalid sales unit composition rows atomically', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const first = await createSimpleProduct(app, token, 'INVALID-A');
        await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-COMBO-DUP',
            name: '重复组合商品',
            components: [
                { productId: first.productId, quantity: 1 },
                { productId: first.productId, quantity: 2 }
            ]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('DUPLICATE_SALES_UNIT_COMPONENT');
        });
        await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${token}`)
            .send({
            salesUnitCode: 'SU-COMBO-BAD-QTY',
            name: '数量错误组合商品',
            components: [{ productId: first.productId, quantity: 0 }]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_SALES_UNIT_COMPONENT_QUANTITY');
        });
        const salesUnits = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        expect(salesUnits.body.data.map((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode)).not.toEqual(expect.arrayContaining(['SU-COMBO-DUP', 'SU-COMBO-BAD-QTY']));
    });
    it('returns SKU owner candidates only for ecommerce and supply-chain roles', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const response = await request(app).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        expect(response.body.data.owners[0]).toMatchObject({ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕' });
        expect(response.body.data.owners[0]).not.toHaveProperty('loginAccount');
        expect(response.body.data.owners[0]).not.toHaveProperty('passwordHash');
        expect(response.body.data.owners[0]).not.toHaveProperty('permissions');
        expect(response.body.data.salesUnitOwners.map((owner: {
            role: string;
        }) => owner.role)).toEqual(['电商经理', '供应链经理', '供应链经理']);
        expect(response.body.data.salesUnitOwners.map((owner: {
            label: string;
        }) => owner.label)).toEqual([
            'U-ECM-01 / 陈君权',
            'U-SCM-01 / 刘晓阳',
            'U-SCM-02 / 李子钊'
        ]);
    });
    it('manages daily product inventory snapshots with preview mapping, atomic confirm, correction overwrite, RBAC, and value masking', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChain123!');
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SalesUser123!');
        const first = await createSimpleProduct(app, admin, 'INV-A', '鹰嘴豆粉抹茶味盒装 (25g*15条)');
        const second = await createSimpleProduct(app, admin, 'INV-B', '鹰嘴豆奶箱装 (180g*10袋)');
        await request(app)
            .post(`/api/products/${first.productId}/cost-versions`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ effectiveFrom: '2026-06-01', factoryCost: 12.5, changeReason: '库存货值测试成本' })
            .expect(201);
        await request(app).get('/api/inventory/warehouses').set('Authorization', `Bearer ${salesToken}`).expect(403);
        const warehouses = await request(app).get('/api/inventory/warehouses').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(warehouses.body.data.map((row: {
            name: string;
        }) => row.name)).toEqual(['安徽滁州润佳', '湖南郴州景发']);
        const preview = await request(app)
            .post('/api/inventory/snapshots/preview')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-06-28',
            rows: [
                {
                    warehouseName: '安徽滁州润佳',
                    productName: first.productName,
                    unitsPerBox: 15,
                    pieceQuantity: 155,
                    boxQuantity: 10,
                    expiryDate: '20271128',
                    remark: '155瓶无标签'
                },
                {
                    warehouseName: '安徽滁州润佳',
                    productName: '不存在库存报表品名',
                    unitsPerBox: 10,
                    pieceQuantity: 20,
                    boxQuantity: 2
                }
            ]
        })
            .expect(200);
        expect(preview.body.data.rows[0]).toMatchObject({ productId: first.productId, productCode: first.productCode, matchStatus: 'matched' });
        expect(preview.body.data.rows[1]).toMatchObject({ productId: '', matchStatus: 'unmatched' });
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ cutoffDate: '2026-06-28', rows: preview.body.data.rows })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVENTORY_UNMATCHED_PRODUCT');
        });
        const emptySnapshots = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-06-28').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(emptySnapshots.body.data).toEqual([]);
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-06-27',
            rows: [
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: first.productId,
                    productName: first.productName,
                    unitsPerBox: 15,
                    pieceQuantity: 30,
                    boxQuantity: 2
                },
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productName: '明确跳过的报表品名',
                    pieceQuantity: 10,
                    skip: true
                }
            ]
        })
            .expect(201);
        const skippedSnapshots = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-06-27').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(skippedSnapshots.body.data).toHaveLength(1);
        expect(skippedSnapshots.body.data[0]).toMatchObject({ productId: first.productId, pieceQuantity: 30 });
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-06-28',
            rows: [
                { ...preview.body.data.rows[0], productId: first.productId },
                { ...preview.body.data.rows[1], warehouseId: 'WH-HN-CZ', warehouseName: '湖南郴州景发', productId: second.productId, productCode: second.productCode, productName: second.productName }
            ]
        })
            .expect(201);
        const supplyVisible = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-06-28').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(supplyVisible.body.data).toHaveLength(2);
        expect(supplyVisible.body.data[0]).toHaveProperty('remainingValue');
        expect(supplyVisible.body.data[0]).toHaveProperty('currentCost');
        const visible = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-06-28').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(visible.body.data.find((row: {
            productId: string;
        }) => row.productId === first.productId)).toMatchObject({
            pieceQuantity: 155,
            remainingValue: 1937.5,
            currentCost: 12.5
        });
        expect(visible.body.data.find((row: {
            productId: string;
        }) => row.productId === second.productId)).toMatchObject({
            productName: second.productName,
            reportProductName: '不存在库存报表品名',
            pieceQuantity: 20,
            boxQuantity: 2
        });
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-06-28',
            rows: [
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: first.productId,
                    productName: first.productName,
                    unitsPerBox: 15,
                    pieceQuantity: 200,
                    boxQuantity: 13,
                    remark: '校正覆盖'
                }
            ]
        })
            .expect(201);
        const corrected = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-06-28&warehouseId=WH-AH-CZ').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(corrected.body.data).toHaveLength(1);
        expect(corrected.body.data[0]).toMatchObject({ productId: first.productId, pieceQuantity: 200, boxQuantity: 13, remainingValue: 2500 });
    });
    it('imports three-column goods inventory with automatic and explicit dropdown mapping', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainGoodsInventory123!');
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SalesGoodsInventory123!');
        const goodsImportTemplate = {
            importTemplate: {
                templateId: 'IT-INVENTORY-STANDARD-V1',
                templateBindingVersion: 1,
                sourceColumns: ['货品编号', '货品名称', '库存数量'],
                fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '库存数量' },
                override: false
            }
        };
        const product = await createSimpleProduct(app, admin, 'GOODS-INV', '货品库存组成产品');
        const firstGoods = await request(app)
            .post('/api/goods')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            goodsCode: 'GOODS-INV-001',
            goodsName: '自动匹配货品',
            goodsComponents: [{ legacyProductId: product.productId, quantity: 1 }]
        })
            .expect(201);
        const secondGoods = await request(app)
            .post('/api/goods')
            .set('Authorization', `Bearer ${admin}`)
            .send({ goodsCode: 'GOODS-INV-002', goodsName: '人工匹配货品' })
            .expect(201);
        await request(app)
            .post('/api/inventory/goods-snapshots/preview')
            .set('Authorization', `Bearer ${salesToken}`)
            .send({ ...goodsImportTemplate, cutoffDate: '2026-07-08', warehouseId: 'WH-AH-CZ', rows: [] })
            .expect(403);
        await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ ...goodsImportTemplate, cutoffDate: '2026-07-08', warehouseId: 'WH-AH-CZ', rows: [] })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('EMPTY_INVENTORY_GOODS_ROWS');
        });
        const preview = await request(app)
            .post('/api/inventory/goods-snapshots/preview')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-07-08',
            warehouseId: 'WH-AH-CZ',
            rows: [
                { goodsCode: 'goods-inv-001', goodsName: '自动匹配货品', quantity: 12 },
                { goodsCode: 'OLD-SYSTEM-CODE', goodsName: '旧系统货品名称', quantity: 5 }
            ]
        })
            .expect(200);
        expect(preview.body.data.rows[0]).toMatchObject({
            goodsId: firstGoods.body.data.goodsId,
            goodsCode: 'GOODS-INV-001',
            matchStatus: 'matched',
            quantity: 12,
            missingProductData: false
        });
        expect(preview.body.data.rows[1]).toMatchObject({ goodsId: '', matchStatus: 'unmatched', quantity: 5 });
        await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-07-08',
            warehouseId: 'WH-AH-CZ',
            rows: [{ importedGoodsCode: 'GOODS-INV-001', importedGoodsName: '自动匹配货品', quantity: 12 }]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVENTORY_GOODS_ID_REQUIRED');
        });
        await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-07-08',
            warehouseId: 'WH-AH-CZ',
            rows: [{ ...preview.body.data.rows[0], cutoffDate: '2026-07-07' }]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_INVENTORY_DATE');
        });
        await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ ...goodsImportTemplate, cutoffDate: '2026-07-08', warehouseId: 'WH-AH-CZ', rows: preview.body.data.rows })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVENTORY_UNMATCHED_GOODS');
        });
        const zeroSkipped = await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-07-08',
            warehouseId: 'WH-AH-CZ',
            rows: [
                preview.body.data.rows[0],
                { ...preview.body.data.rows[1], quantity: 0, skip: true }
            ]
        })
            .expect(201);
        expect(zeroSkipped.body.data).toHaveLength(1);
        expect(zeroSkipped.body.data[0]).toMatchObject({ goodsId: firstGoods.body.data.goodsId, quantity: 12 });
        await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-07-08',
            warehouseId: 'WH-AH-CZ',
            rows: [{ importedGoodsCode: 'NEVER-MATCHED-ZERO', importedGoodsName: '全部跳过', quantity: 0, skip: true }]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('EMPTY_INVENTORY_GOODS_ROWS');
        });
        const preservedAfterAllSkipped = await request(app)
            .get('/api/inventory/goods-snapshots?cutoffDate=2026-07-08&warehouseId=WH-AH-CZ')
            .set('Authorization', `Bearer ${admin}`)
            .expect(200);
        expect(preservedAfterAllSkipped.body.data).toHaveLength(1);
        expect(preservedAfterAllSkipped.body.data[0]).toMatchObject({ goodsId: firstGoods.body.data.goodsId, quantity: 12 });
        await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-07-08',
            warehouseId: 'WH-AH-CZ',
            rows: [{ ...preview.body.data.rows[1], quantity: 1, skip: true }]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVENTORY_SKIP_REQUIRES_ZERO_QUANTITY');
        });
        const confirmed = await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-07-08',
            warehouseId: 'WH-AH-CZ',
            rows: [
                preview.body.data.rows[0],
                { ...preview.body.data.rows[1], goodsId: secondGoods.body.data.goodsId },
                { goodsId: secondGoods.body.data.goodsId, importedGoodsCode: 'ANOTHER-OLD-CODE', importedGoodsName: '旧系统货品名称', quantity: 7 }
            ]
        })
            .expect(201);
        expect(confirmed.body.data).toHaveLength(2);
        expect(confirmed.body.data.find((row: { goodsId: string }) => row.goodsId === secondGoods.body.data.goodsId)).toMatchObject({
            importedGoodsCode: 'OLD-SYSTEM-CODE',
            importedGoodsName: '旧系统货品名称',
            importedGoodsIdentities: [
                { code: 'OLD-SYSTEM-CODE', name: '旧系统货品名称' },
                { code: 'ANOTHER-OLD-CODE', name: '旧系统货品名称' }
            ],
            importedGoodsCodes: ['OLD-SYSTEM-CODE', 'ANOTHER-OLD-CODE'],
            importedGoodsNames: ['旧系统货品名称', '旧系统货品名称'],
            goodsCode: 'GOODS-INV-002',
            goodsName: '人工匹配货品',
            quantity: 12,
            sourceRowCount: 2,
            missingProductData: true
        });
        const snapshots = await request(app)
            .get('/api/inventory/goods-snapshots?cutoffDate=2026-07-08&warehouseId=WH-AH-CZ')
            .set('Authorization', `Bearer ${admin}`)
            .expect(200);
        expect(snapshots.body.data).toHaveLength(2);
        expect(snapshots.body.data.find((row: { goodsId: string }) => row.goodsId === secondGoods.body.data.goodsId)).toMatchObject({
            importedGoodsName: '旧系统货品名称',
            importedGoodsIdentities: [
                { code: 'OLD-SYSTEM-CODE', name: '旧系统货品名称' },
                { code: 'ANOTHER-OLD-CODE', name: '旧系统货品名称' }
            ],
            importedGoodsCodes: ['OLD-SYSTEM-CODE', 'ANOTHER-OLD-CODE'],
            importedGoodsNames: ['旧系统货品名称', '旧系统货品名称'],
            goodsName: '人工匹配货品'
        });
        const carriedForward = await request(app)
            .get('/api/inventory/goods-snapshots?cutoffDate=2026-07-09&warehouseId=WH-AH-CZ')
            .set('Authorization', `Bearer ${admin}`)
            .expect(200);
        expect(carriedForward.body.data).toHaveLength(2);
        expect(carriedForward.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ goodsId: firstGoods.body.data.goodsId, cutoffDate: '2026-07-08', quantity: 12 }),
            expect.objectContaining({ goodsId: secondGoods.body.data.goodsId, cutoffDate: '2026-07-08', quantity: 12 })
        ]));
        expect(snapshots.body.data.every((row: { updatedAt?: string }) => Boolean(row.updatedAt))).toBe(true);
        await app.locals.stagingDatabase.database.prepare(`INSERT INTO warehouse_goods_inventory_snapshots
          (id, cutoff_date, warehouse_id, goods_id, goods_code, goods_name, quantity, status, data_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(
                'GINV-AS-OF-HN',
                '2026-07-09',
                'WH-HN-CZ',
                firstGoods.body.data.goodsId,
                'GOODS-INV-001',
                '自动匹配货品',
                4,
                '有效',
                JSON.stringify({
                    id: 'GINV-AS-OF-HN', cutoffDate: '2026-07-09', warehouseId: 'WH-HN-CZ', warehouseName: '湖南郴州景发',
                    goodsId: firstGoods.body.data.goodsId, goodsCode: 'GOODS-INV-001', goodsName: '自动匹配货品', quantity: 4, status: '有效'
                })
            );
        const allWarehousesAsOf = await request(app)
            .get('/api/inventory/goods-snapshots?cutoffDate=2026-07-09')
            .set('Authorization', `Bearer ${admin}`)
            .expect(200);
        expect(allWarehousesAsOf.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ warehouseId: 'WH-AH-CZ', cutoffDate: '2026-07-08' }),
            expect.objectContaining({ warehouseId: 'WH-HN-CZ', cutoffDate: '2026-07-09', quantity: 4, updatedAt: expect.any(String) })
        ]));
        await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-07-08',
            warehouseId: 'WH-AH-CZ',
            rows: [{ goodsId: firstGoods.body.data.goodsId, importedGoodsCode: 'GOODS-INV-001', importedGoodsName: '自动匹配货品', quantity: 3 }]
        })
            .expect(201);
        const replaced = await request(app)
            .get('/api/inventory/goods-snapshots?cutoffDate=2026-07-08&warehouseId=WH-AH-CZ')
            .set('Authorization', `Bearer ${admin}`)
            .expect(200);
        expect(replaced.body.data).toHaveLength(1);
        expect(replaced.body.data[0]).toMatchObject({ goodsId: firstGoods.body.data.goodsId, quantity: 3 });
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
              VALUES (?, ?, 1, 'month_close', ?)`)
            .run('MC-GOODS-INVENTORY-2026-07', '2026-07', JSON.stringify({ settlementMonth: '2026-07', locked: true }));
        await request(app)
            .post('/api/inventory/goods-snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-07-08',
            warehouseId: 'WH-AH-CZ',
            rows: [{ goodsId: firstGoods.body.data.goodsId, importedGoodsCode: 'GOODS-INV-001', importedGoodsName: '自动匹配货品', quantity: 99 }]
        })
            .expect(409);
        const unchangedAfterLock = await request(app)
            .get('/api/inventory/goods-snapshots?cutoffDate=2026-07-08&warehouseId=WH-AH-CZ')
            .set('Authorization', `Bearer ${admin}`)
            .expect(200);
        expect(unchangedAfterLock.body.data).toHaveLength(1);
        expect(unchangedAfterLock.body.data[0]).toMatchObject({ goodsId: firstGoods.body.data.goodsId, quantity: 3 });

        const archived = await request(app).delete(`/api/goods/${firstGoods.body.data.goodsId}`).set('Authorization', `Bearer ${admin}`).expect(200);
        expect(archived.body.data).toMatchObject({ goodsId: firstGoods.body.data.goodsId, deleteMode: 'archived', hasReferences: true });
        const archivedZeroPreview = await request(app)
            .post('/api/inventory/goods-snapshots/preview')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            ...goodsImportTemplate,
            cutoffDate: '2026-08-08',
            warehouseId: 'WH-AH-CZ',
            rows: [{ goodsCode: 'GOODS-INV-001', goodsName: '已归档零库存货品', quantity: 0 }]
        })
            .expect(200);
        expect(archivedZeroPreview.body.data.rows[0]).toMatchObject({ goodsId: '', matchStatus: 'unmatched', quantity: 0 });
        const stillArchived = await request(app).delete(`/api/goods/${firstGoods.body.data.goodsId}`).set('Authorization', `Bearer ${admin}`).expect(200);
        expect(stillArchived.body.data).toMatchObject({ goodsId: firstGoods.body.data.goodsId, deleteMode: 'archived', hasReferences: true });
        const goodsAfterDeleteAttempts = await request(app).get('/api/goods').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(goodsAfterDeleteAttempts.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ goodsId: firstGoods.body.data.goodsId, status: '已归档' })
        ]));
    });
    it('shows measured product cost and inventory value to supply-chain users', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainPreviewMask123!');
        const product = await createSimpleProduct(app, admin, 'INV-PREVIEW-MASK', '预览货值脱敏产品');
        await request(app)
            .post(`/api/products/${product.productId}/cost-versions`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ effectiveFrom: '2026-07-01', factoryCost: 12.5, changeReason: '预览货值测试成本' })
            .expect(201);
        const previewPayload = {
            cutoffDate: '2026-07-03',
            rows: [{ warehouseName: '安徽滁州润佳', productName: product.productName, pieceQuantity: 8, boxQuantity: 1 }]
        };
        const visible = await request(app)
            .post('/api/inventory/snapshots/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send(previewPayload)
            .expect(200);
        expect(visible.body.data.rows[0]).toMatchObject({ currentCost: 12.5, remainingValue: 100 });
        const supplyVisible = await request(app)
            .post('/api/inventory/snapshots/preview')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send(previewPayload)
            .expect(200);
        expect(supplyVisible.body.data.rows[0]).toMatchObject({ currentCost: 12.5, remainingValue: 100 });
    });
    it('keeps duplicate product-name inventory rows unmatched until explicitly mapped', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainDuplicateName123!');
        await createSimpleProduct(app, admin, 'DUP-NAME-A', '重复库存品名');
        await createSimpleProduct(app, admin, 'DUP-NAME-B', '重复库存品名');
        const preview = await request(app)
            .post('/api/inventory/snapshots/preview')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-03',
            rows: [{ warehouseName: '安徽滁州润佳', productName: '重复库存品名', unitsPerBox: 12, pieceQuantity: 12, boxQuantity: 1 }]
        })
            .expect(200);
        expect(preview.body.data.rows[0]).toMatchObject({ productId: '', productCode: '', productName: '重复库存品名', matchStatus: 'unmatched' });
    });
    it('filters inventory snapshots by warehouse even when no cutoff date is supplied', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainWarehouseOnly123!');
        const product = await createSimpleProduct(app, admin, 'INV-WH-FILTER', '仓库筛选产品');
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-03',
            rows: [{ warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳', productId: product.productId, productName: product.productName, pieceQuantity: 7 }]
        })
            .expect(201);
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-04',
            rows: [{ warehouseId: 'WH-HN-CZ', warehouseName: '湖南郴州景发', productId: product.productId, productName: product.productName, pieceQuantity: 11 }]
        })
            .expect(201);
        const filtered = await request(app).get('/api/inventory/snapshots?warehouseId=WH-AH-CZ').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(filtered.body.data).toHaveLength(1);
        expect(filtered.body.data[0]).toMatchObject({ warehouseId: 'WH-AH-CZ', cutoffDate: '2026-07-03', pieceQuantity: 7 });
        expect(filtered.body.data[0].updatedAt).toBeTruthy();
        const carriedForward = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-07-04').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(carriedForward.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ warehouseId: 'WH-AH-CZ', cutoffDate: '2026-07-03', pieceQuantity: 7 }),
            expect.objectContaining({ warehouseId: 'WH-HN-CZ', cutoffDate: '2026-07-04', pieceQuantity: 11, updatedAt: expect.any(String) })
        ]));
    });
    it('rejects non-numeric inventory quantities at preview time', async () => {
        const app = await appForTest();
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainInvalidQuantity123!');
        await request(app)
            .post('/api/inventory/snapshots/preview')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-03',
            rows: [{ warehouseName: '安徽滁州润佳', productName: '异常数量产品', unitsPerBox: 12, pieceQuantity: 'oops', boxQuantity: 'bad' }]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_INVENTORY_QUANTITY');
        });
    });
    it('requires explicit product mapping before confirming previously unmatched inventory rows', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainForUnmatched123!');
        const product = await createSimpleProduct(app, admin, 'INV-EXPLICIT', '后来新增的报表品名');
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-06-30',
            rows: [
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: '',
                    productName: product.productName,
                    reportProductName: product.productName,
                    pieceQuantity: 18,
                    boxQuantity: 1,
                    matchStatus: 'unmatched'
                }
            ]
        })
            .expect(400).expect((response) => {
            expect(response.body.error.code).toBe('INVENTORY_UNMATCHED_PRODUCT');
        });
        const snapshots = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-06-30').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(snapshots.body.data).toEqual([]);
    });
    it('rejects inventory confirm rows whose cutoff date differs from the request scope', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainForDateScope123!');
        const product = await createSimpleProduct(app, admin, 'INV-DATE-SCOPE', '日期范围测试产品');
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-01',
            rows: [
                {
                    cutoffDate: '2026-06-30',
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: product.productId,
                    productName: product.productName,
                    pieceQuantity: 18,
                    boxQuantity: 1
                }
            ]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_INVENTORY_DATE');
        });
        const oldDate = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-06-30').set('Authorization', `Bearer ${admin}`).expect(200);
        const newDate = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-07-01').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(oldDate.body.data).toEqual([]);
        expect(newDate.body.data).toEqual([]);
    });
    it('uses skipped inventory rows as an overwrite scope without persisting them', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainForSkip123!');
        const product = await createSimpleProduct(app, admin, 'INV-SKIP-SCOPE', '跳过覆盖测试产品');
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-06-29',
            rows: [
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: product.productId,
                    productName: product.productName,
                    pieceQuantity: 99,
                    boxQuantity: 9
                }
            ]
        })
            .expect(201);
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-06-29',
            rows: [
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productName: '本次明确跳过的报表品名',
                    pieceQuantity: 10,
                    skip: true
                },
                {
                    warehouseId: 'WH-HN-CZ',
                    warehouseName: '湖南郴州景发',
                    productId: product.productId,
                    productName: product.productName,
                    pieceQuantity: 7,
                    boxQuantity: 1
                }
            ]
        })
            .expect(201);
        const clearedWarehouse = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-06-29&warehouseId=WH-AH-CZ').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(clearedWarehouse.body.data).toEqual([]);
        const remainingSnapshots = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-06-29').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(remainingSnapshots.body.data).toHaveLength(1);
        expect(remainingSnapshots.body.data[0]).toMatchObject({ warehouseId: 'WH-HN-CZ', productId: product.productId, pieceQuantity: 7 });
    });
    it('rejects duplicate inventory rows for the same date, warehouse, and product with a dedicated error', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainForDuplicate123!');
        const product = await createSimpleProduct(app, admin, 'INV-DUPLICATE', '重复库存行测试产品');
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-02',
            rows: [
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: product.productId,
                    productName: product.productName,
                    pieceQuantity: 18,
                    boxQuantity: 1
                },
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: product.productId,
                    productName: product.productName,
                    pieceQuantity: 20,
                    boxQuantity: 2
                }
            ]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('DUPLICATE_INVENTORY_SNAPSHOT');
        });
        const snapshots = await request(app).get('/api/inventory/snapshots?cutoffDate=2026-07-02').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(snapshots.body.data).toEqual([]);
    });
    it('manages warehouse master data without physical deletes and redacts warehouse inventory values', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainWarehouseMaster123!');
        const financeToken = await activatedTokenFor(app, 'tina', 'FinanceWarehouseView123!');
        const product = await createSimpleProduct(app, admin, 'WH-MASTER', '仓库主数据库存产品');
        await request(app)
            .post(`/api/products/${product.productId}/cost-versions`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ effectiveFrom: '2026-07-01', factoryCost: 8.5, changeReason: '仓库主数据货值测试成本' })
            .expect(201);
        await request(app)
            .post('/api/inventory/warehouses')
            .set('Authorization', `Bearer ${financeToken}`)
            .send({ name: '无权限新仓' })
            .expect(403);
        await request(app)
            .post('/api/inventory/warehouses')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '   ' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('WAREHOUSE_NAME_REQUIRED');
        });
        const created = await request(app)
            .post('/api/inventory/warehouses')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '华东前置仓', code: 'HD-FRONT', status: '启用' })
            .expect(201);
        expect(created.body.data).toMatchObject({ id: 'WH-HD-FRONT', name: '华东前置仓', status: '启用' });
        await request(app)
            .post('/api/inventory/warehouses')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '华东前置仓' })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('WAREHOUSE_NAME_DUPLICATE');
        });
        await request(app)
            .patch('/api/inventory/warehouses/WH-HN-CZ')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '湖南郴州景发' })
            .expect(200)
            .expect((response) => {
            expect(response.body.data).toMatchObject({ id: 'WH-HN-CZ', name: '湖南郴州景发', status: '启用' });
        });
        await request(app)
            .patch('/api/inventory/warehouses/WH-NOT-FOUND')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '不存在仓库' })
            .expect(404)
            .expect((response) => {
            expect(response.body.error.code).toBe('WAREHOUSE_NOT_FOUND');
        });
        await request(app)
            .patch('/api/inventory/warehouses/WH-HD-FRONT')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '湖南郴州景发' })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('WAREHOUSE_NAME_DUPLICATE');
        });
        await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: product.productName, shippingCode: 'FULL-NAME-MATCH', warehouseName: '湖南郴州景发' }] })
            .expect(200)
            .expect((response) => {
            expect(response.body.data.rows[0]).toMatchObject({ rowNo: 2, action: 'create', warehouseId: 'WH-HN-CZ', errors: [] });
        });
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-05',
            rows: [
                {
                    warehouseId: 'WH-HD-FRONT',
                    warehouseName: '华东前置仓',
                    productId: product.productId,
                    productName: product.productName,
                    productCode: product.productCode,
                    pieceQuantity: 20,
                    boxQuantity: 2,
                    expiryDate: '2027-07-05'
                }
            ]
        })
            .expect(201);
        await request(app)
            .patch('/api/inventory/warehouses/WH-HD-FRONT')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '华东前置仓改名' })
            .expect(200);
        const renamedSnapshots = await request(app)
            .get('/api/inventory/snapshots?cutoffDate=2026-07-05&warehouseId=WH-HD-FRONT')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .expect(200);
        expect(renamedSnapshots.body.data[0]).toMatchObject({ warehouseId: 'WH-HD-FRONT', warehouseName: '华东前置仓改名' });
        const visibleProducts = await request(app)
            .get('/api/inventory/warehouses/WH-HD-FRONT/products')
            .set('Authorization', `Bearer ${admin}`)
            .expect(200);
        expect(visibleProducts.body.data).toHaveLength(1);
        expect(visibleProducts.body.data[0]).toMatchObject({
            warehouseId: 'WH-HD-FRONT',
            warehouseName: '华东前置仓改名',
            productId: product.productId,
            productCode: product.productCode,
            productName: product.productName,
            pieceQuantity: 20,
            boxQuantity: 2,
            currentCost: 8.5,
            remainingValue: 170
        });
        const supplyProducts = await request(app)
            .get('/api/inventory/warehouses/WH-HD-FRONT/products')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .expect(200);
        expect(supplyProducts.body.data[0]).toMatchObject({ currentCost: 8.5, remainingValue: 170 });
        const supplyDetail = await request(app).get(`/api/products/${product.productId}`).set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(supplyDetail.body.data.inventoryByWarehouse[0]).toMatchObject({ warehouseId: 'WH-HD-FRONT', currentCost: 8.5, remainingValue: 170 });
        const productManagerToken = await activatedTokenFor(app, 'caiyan', 'ProductInventoryGate123!');
        const productOnlyDetail = await request(app).get(`/api/products/${product.productId}`).set('Authorization', `Bearer ${productManagerToken}`).expect(200);
        expect(productOnlyDetail.body.data.inventoryByWarehouse).toEqual([]);
        const visibleDetail = await request(app).get(`/api/products/${product.productId}`).set('Authorization', `Bearer ${admin}`).expect(200);
        expect(visibleDetail.body.data.inventoryByWarehouse[0]).toMatchObject({ warehouseId: 'WH-HD-FRONT', currentCost: 8.5, remainingValue: 170 });
        await request(app).delete('/api/inventory/warehouses/WH-HD-FRONT').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        await request(app).delete('/api/inventory/warehouses/WH-HD-FRONT').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        await request(app)
            .patch('/api/inventory/warehouses/WH-HD-FRONT')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '归档后重开仓', status: '启用' })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('WAREHOUSE_ARCHIVED');
        });
        const archivedRow = await app.locals.stagingDatabase.database
            .prepare('SELECT id, status FROM warehouses WHERE id = ?')
            .get('WH-HD-FRONT') as {
            id: string;
            status: string;
        } | undefined;
        expect(archivedRow).toEqual({ id: 'WH-HD-FRONT', status: 'archived' });
        const snapshotCount = await app.locals.stagingDatabase.database
            .prepare('SELECT COUNT(*) AS count FROM inventory_snapshots WHERE warehouse_id = ? AND product_id = ?')
            .get('WH-HD-FRONT', product.productId) as {
            count: number;
        };
        expect(snapshotCount.count).toBe(1);
        const activeWarehouses = await request(app).get('/api/inventory/warehouses').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(activeWarehouses.body.data.map((row: {
            id: string;
        }) => row.id)).not.toContain('WH-HD-FRONT');
        const allWarehouses = await request(app).get('/api/inventory/warehouses?includeArchived=true').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(allWarehouses.body.data.find((row: {
            id: string;
        }) => row.id === 'WH-HD-FRONT')).toMatchObject({
            status: 'archived',
            productCount: 1
        });
    });
    it('rejects factory preview rows from a different date without replacing either snapshot scope', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const product = await createSimpleProduct(app, admin, 'FACTORY-SCOPE', '本地验收工厂日期校验');
        await request(app).post('/api/inventory/factories').set('Authorization', `Bearer ${admin}`).send({ name: '本地验收日期工厂', code: 'CZ-01' }).expect(201);
        const preview = await request(app).post('/api/inventory/factory-snapshots/preview').set('Authorization', `Bearer ${admin}`).send({
            cutoffDate: '2026-08-31',
            rows: [{ factoryId: 'FA-CZ-01', productId: product.productId, materialType: '原料', quantity: 50, unit: 'kg', batchNo: 'SCOPE-TEST' }]
        }).expect(200);
        await request(app).post('/api/inventory/factory-snapshots/confirm').set('Authorization', `Bearer ${admin}`).send({
            cutoffDate: '2026-09-01', rows: [{ ...preview.body.data.rows[0], cutoffDate: '2026-09-01', quantity: 99 }]
        }).expect(201);
        await request(app).post('/api/inventory/factory-snapshots/confirm').set('Authorization', `Bearer ${admin}`).send({
            cutoffDate: '2026-09-01', rows: preview.body.data.rows
        }).expect(409).expect((response) => {
            expect(response.body.error.code).toBe('INVENTORY_SNAPSHOT_SCOPE_MISMATCH');
        });
        const current = await request(app).get('/api/inventory/factory-snapshots?cutoffDate=2026-09-01&factoryId=FA-CZ-01').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(current.body.data).toEqual([expect.objectContaining({ quantity: 99, cutoffDate: '2026-09-01' })]);
        const original = await request(app).get('/api/inventory/factory-snapshots?cutoffDate=2026-08-31&factoryId=FA-CZ-01').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(original.body.data).toEqual([]);
    });
    it('manages factory inventory imports and calculates cost and sales-price values independently', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const product = await createSimpleProduct(app, admin, 'FACTORY-STOCK', '工厂燕麦原料');
        await request(app).post(`/api/products/${product.productId}/cost-versions`).set('Authorization', `Bearer ${admin}`).send({ effectiveFrom: '2026-08-01', factoryCost: 8.5, changeReason: '工厂库存成本' }).expect(201);
        await request(app).post(`/api/products/${product.productId}/price-versions`).set('Authorization', `Bearer ${admin}`).send({ effectiveFrom: '2026-08-01', standardPrice: 15, changeReason: '工厂库存售价' }).expect(201);
        await request(app).post('/api/inventory/factories').set('Authorization', `Bearer ${admin}`).send({ name: '状态非法工厂', status: 'archived' }).expect(400).expect((response) => {
            expect(response.body.error.code).toBe('FACTORY_STATUS_INVALID');
        });
        const factory = await request(app).post('/api/inventory/factories').set('Authorization', `Bearer ${admin}`).send({ name: '滁州生产工厂', code: 'CZ-01', region: '安徽', materialScope: '原料、包材' }).expect(201);
        expect(factory.body.data).toMatchObject({ id: 'FA-CZ-01', name: '滁州生产工厂', status: '启用' });
        const preview = await request(app).post('/api/inventory/factory-snapshots/preview').set('Authorization', `Bearer ${admin}`).send({
            cutoffDate: '2026-08-10',
            rows: [
                { factoryId: 'FA-CZ-01', productName: product.productName, materialType: '原料', quantity: 120, unit: 'kg', batchNo: 'RM-2608' },
                { factoryId: 'FA-CZ-01', productName: product.productName, materialType: '原料', quantity: 30, unit: 'kg', batchNo: 'RM-2609' }
            ]
        }).expect(200);
        expect(preview.body.data.rows[0]).toMatchObject({ productId: product.productId, quantity: 120, materialType: '原料', costValue: 1020, salesPriceValue: 1800 });
        await request(app).post('/api/inventory/factory-snapshots/confirm').set('Authorization', `Bearer ${admin}`).send({ cutoffDate: '2026-08-10', rows: preview.body.data.rows }).expect(201);
        const snapshots = await request(app).get('/api/inventory/factory-snapshots?cutoffDate=2026-08-10&factoryId=FA-CZ-01').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(snapshots.body.data).toHaveLength(2);
        expect(snapshots.body.data.find((row: { batchNo: string }) => row.batchNo === 'RM-2608')).toMatchObject({ factoryName: '滁州生产工厂', productId: product.productId, currentCost: 8.5, currentSalesPrice: 15, costValue: 1020, salesPriceValue: 1800 });
        await request(app).post('/api/inventory/factory-snapshots/confirm').set('Authorization', `Bearer ${admin}`).send({
            cutoffDate: '2026-08-10',
            rows: [{ factoryId: 'FA-CZ-01', productName: '本次忽略的未知物料', materialType: '原料', quantity: 1, skip: true }]
        }).expect(201);
        const preservedSnapshots = await request(app).get('/api/inventory/factory-snapshots?cutoffDate=2026-08-10&factoryId=FA-CZ-01').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(preservedSnapshots.body.data).toHaveLength(2);
        const factories = await request(app).get('/api/inventory/factories').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(factories.body.data[0]).toMatchObject({ productCount: 1, latestInventoryDate: '2026-08-10' });
        await request(app).delete('/api/inventory/factories/FA-CZ-01').set('Authorization', `Bearer ${admin}`).expect(200);
        await request(app).post('/api/inventory/factory-snapshots/preview').set('Authorization', `Bearer ${admin}`).send({ cutoffDate: '2026-08-11', rows: [{ factoryId: 'FA-CZ-01', productId: product.productId, materialType: '原料', quantity: 1 }] }).expect(400).expect((response) => {
            expect(response.body.error.code).toBe('INVENTORY_ARCHIVED_FACTORY');
        });
    });
    it('rejects forged warehouse statuses while accepting writable statuses', async () => {
        const app = await appForTest();
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainWarehouseStatus123!');
        await request(app)
            .post('/api/inventory/warehouses')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '伪造状态仓库', code: 'FORGED-STATUS', status: '异常状态' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('WAREHOUSE_STATUS_INVALID');
        });
        await request(app)
            .post('/api/inventory/warehouses')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '伪造归档仓库', code: 'FORGED-ARCHIVED', status: 'archived' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('WAREHOUSE_STATUS_INVALID');
        });
        const created = await request(app)
            .post('/api/inventory/warehouses')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ name: '合法停用仓库', code: 'VALID-DISABLED', status: '停用' })
            .expect(201);
        expect(created.body.data).toMatchObject({ id: 'WH-VALID-DISABLED', status: '停用' });
        await request(app)
            .patch('/api/inventory/warehouses/WH-VALID-DISABLED')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ status: '异常状态' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('WAREHOUSE_STATUS_INVALID');
        });
        await request(app)
            .patch('/api/inventory/warehouses/WH-VALID-DISABLED')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ status: '启用' })
            .expect(200)
            .expect((response) => {
            expect(response.body.data).toMatchObject({ id: 'WH-VALID-DISABLED', status: '启用' });
        });
    });
    it('rejects new imports into archived warehouses while preserving historical inventory reads', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainArchivedWarehouse123!');
        const product = await createSimpleProduct(app, admin, 'ARCHIVED-WH', '归档仓库历史库存产品');
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-04',
            rows: [{ warehouseName: '安徽滁州润佳', productId: product.productId, productName: product.productName, pieceQuantity: 6 }]
        })
            .expect(201);
        await request(app).delete('/api/inventory/warehouses/WH-AH-CZ').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        await request(app)
            .post('/api/inventory/snapshots/preview')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-05',
            rows: [{ warehouseName: '安徽滁州润佳', productName: product.productName, pieceQuantity: 1 }]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVENTORY_ARCHIVED_WAREHOUSE');
            expect(response.body.error.message).toContain('仓库已归档');
        });
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-05',
            rows: [{ warehouseName: '安徽滁州润佳', productId: product.productId, productName: product.productName, pieceQuantity: 1 }]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVENTORY_ARCHIVED_WAREHOUSE');
        });
        const historicalSnapshots = await request(app)
            .get('/api/inventory/snapshots?cutoffDate=2026-07-04&warehouseId=WH-AH-CZ')
            .set('Authorization', `Bearer ${admin}`)
            .expect(200);
        expect(historicalSnapshots.body.data).toHaveLength(1);
        expect(historicalSnapshots.body.data[0]).toMatchObject({ warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳', productId: product.productId, pieceQuantity: 6 });
        const warehouseProducts = await request(app).get('/api/inventory/warehouses/WH-AH-CZ/products').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(warehouseProducts.body.data).toHaveLength(1);
        expect(warehouseProducts.body.data[0]).toMatchObject({ warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳', productId: product.productId });
    });
    it('rejects warehouse-code imports into archived warehouses', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const product = await createSimpleProduct(app, admin, 'ARCHIVED-WH-CODE', '归档仓编测试产品');
        await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${admin}`)
            .send({ productId: product.productId, salesUnitCode: 'SU-ARCHIVED-WH-CODE', name: '归档仓编测试 SKU' })
            .expect(201);
        await request(app).delete('/api/inventory/warehouses/WH-AH-CZ').set('Authorization', `Bearer ${admin}`).expect(200);
        const preview = await request(app)
            .post('/api/sales-units/warehouse-codes/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '归档仓编测试 SKU', shippingCode: 'SHIP-ARCHIVED-WH', warehouseName: '安徽滁州润佳' }] })
            .expect(200);
        expect(preview.body.data.counts).toMatchObject({ total: 1, error: 1 });
        expect(preview.body.data.rows[0]).toMatchObject({
            rowNo: 2,
            action: 'error',
            errors: expect.arrayContaining(['仓库已归档，无法导入。'])
        });
        await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '归档仓编测试 SKU', shippingCode: 'SHIP-ARCHIVED-WH', warehouseName: '安徽滁州润佳' }] })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
        });
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT COUNT(*) AS count FROM sales_unit_warehouse_codes WHERE shipping_code = ?')
            .get('SHIP-ARCHIVED-WH');
        expect(stored).toEqual({ count: 0 });
    });
    it('deduplicates warehouse product counts and rows by linked product identity', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainWarehouseDedup123!');
        const product = await createSimpleProduct(app, admin, 'WH-DEDUP', '仓库去重测试产品');
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({
            cutoffDate: '2026-07-06',
            rows: [{ warehouseName: '安徽滁州润佳', productId: product.productId, productName: product.productName, pieceQuantity: 9 }]
        })
            .expect(201);
        await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${admin}`)
            .send({ productId: product.productId, salesUnitCode: 'SU-WH-DEDUP', name: '仓库去重异名 SKU' })
            .expect(201);
        await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({ rows: [{ rowNo: 2, productName: '仓库去重异名 SKU', shippingCode: 'SHIP-WH-DEDUP', warehouseName: '安徽滁州润佳' }] })
            .expect(200);
        const warehouses = await request(app).get('/api/inventory/warehouses?includeArchived=true').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(warehouses.body.data.find((row: {
            id: string;
        }) => row.id === 'WH-AH-CZ')).toMatchObject({ productCount: 1 });
        const warehouseProducts = await request(app).get('/api/inventory/warehouses/WH-AH-CZ/products').set('Authorization', `Bearer ${admin}`).expect(200);
        const productRows = warehouseProducts.body.data.filter((row: {
            productId: string;
        }) => row.productId === product.productId);
        expect(productRows).toHaveLength(1);
        expect(productRows[0]).toMatchObject({
            productId: product.productId,
            productCode: product.productCode,
            productName: product.productName,
            pieceQuantity: 9,
            shippingCodes: ['SHIP-WH-DEDUP']
        });
    });
    it('persists team cost as a separate cost-version field for SKU and sales handoff', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'TEAM-COST-001',
            productName: '团队成本测试产品',
            brandName: '团队成本品牌',
            category: '团队成本品类',
            specification: '标准规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            effectiveFrom: '2026-06-01',
            estimatedBomCost: 42.5,
            teamCost: 48,
            materialCost: 28.2,
            packagingCost: 7.1,
            changeReason: '团队成本测试'
        })
            .expect(201);
        const detail = await request(app).get(`/api/products/${productId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(detail.body.data.costVersions[0].snapshot).toMatchObject({
            estimatedBomCost: 42.5,
            teamCost: 48
        });
    });
    it('keeps omitted cost and price version fields unset instead of saving them as zero', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const product = await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${token}`)
            .send({
            productCode: 'EMPTY-NUMERIC-001',
            productName: '空值防覆盖测试产品',
            brandName: '空值防覆盖品牌',
            category: '空值防覆盖品类',
            specification: '标准规格',
            status: '启用'
        })
            .expect(201);
        const productId = product.body.data.productId as string;
        await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', changeReason: '空成本不应保存' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_COST_VERSION_PAYLOAD');
        });
        await request(app)
            .post(`/api/products/${productId}/price-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', changeReason: '空价格不应保存' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_PRICE_VERSION_PAYLOAD');
        });
        await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', estimatedBomCost: 'not-a-number', factoryCost: 42.5, changeReason: ' malformed cost ' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_COST_VERSION_PAYLOAD');
        });
        await request(app)
            .post(`/api/products/${productId}/price-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', standardPrice: 159, floorPrice: 'not-a-number', changeReason: ' malformed price ' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_PRICE_VERSION_PAYLOAD');
        });
        await request(app)
            .post(`/api/products/${productId}/price-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            effectiveFrom: '2026-06-01',
            standardPrice: 159,
            floorPrice: 99,
            onlineMsrpProfitRate: 'not-a-number',
            changeReason: 'malformed optional profit rate'
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_PRICE_VERSION_PAYLOAD');
        });
        const priceVersionsAfterMalformedOptional = await request(app)
            .get(`/api/products/${productId}/price-versions`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(priceVersionsAfterMalformedOptional.body.data).toEqual([]);
        const costVersion = await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-01', estimatedBomCost: 42.5, changeReason: '只填总成本' })
            .expect(201);
        expect(costVersion.body.data.snapshot).toMatchObject({ estimatedBomCost: 42.5, factoryCost: 42.5 });
        expect(costVersion.body.data.snapshot).not.toHaveProperty('materialCost');
        expect(costVersion.body.data.snapshot).not.toHaveProperty('minimumUnitCost');
        expect(costVersion.body.data.snapshot).not.toHaveProperty('packagingCost');
        expect(costVersion.body.data.snapshot).not.toHaveProperty('processingCost');
        expect(costVersion.body.data.snapshot).not.toHaveProperty('lossCost');
        expect(costVersion.body.data.snapshot).not.toHaveProperty('quantitySpec');
        const partialCostVersion = await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({ effectiveFrom: '2026-06-02', innerMaterialCost: 0.56, changeReason: '只补内料成本' })
            .expect(201);
        expect(partialCostVersion.body.data.snapshot).toMatchObject({
            estimatedBomCost: 42.5,
            factoryCost: 42.5,
            innerMaterialCost: 0.56,
            materialCost: 0.56,
            minimumUnitCost: 0.56
        });
        expect(partialCostVersion.body.data.snapshot).not.toHaveProperty('packagingCost');
        expect(partialCostVersion.body.data.snapshot).not.toHaveProperty('lossCost');
        const metadataCostVersion = await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            effectiveFrom: '2026-06-03',
            innerMaterialCost: 1.23,
            quantitySpec: 2,
            costInputSources: { innerMaterialCost: 'manual' },
            costCellNotes: { otherCost: '保留其他成分备注' },
            costColumnFormulas: { minimumUnitCost: '=E+F+G+H' },
            costFormulaOverrides: { minimumUnitCost: '=E+F+G+H+1' },
            changeReason: '保存成本来源和备注'
        })
            .expect(201);
        expect(metadataCostVersion.body.data.snapshot.costInputSources).toMatchObject({ innerMaterialCost: 'manual' });
        expect(metadataCostVersion.body.data.snapshot.costInputSources).not.toHaveProperty('minimumUnitCost');
        expect(metadataCostVersion.body.data.snapshot.costCellNotes).toMatchObject({ otherCost: '保留其他成分备注' });
        expect(metadataCostVersion.body.data.snapshot.costColumnFormulas).toMatchObject({ minimumUnitCost: '=E+F+G+H' });
        expect(metadataCostVersion.body.data.snapshot.costFormulaOverrides).toMatchObject({ minimumUnitCost: '=E+F+G+H+1' });
        const clearedMetadataCostVersion = await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            effectiveFrom: '2026-06-03',
            estimatedBomCost: 12,
            costFormulaOverrides: {},
            changeReason: '清空成本公式覆盖'
        })
            .expect(201);
        expect(clearedMetadataCostVersion.body.data.snapshot).not.toHaveProperty('costFormulaOverrides');
        const preciseCostVersion = await request(app)
            .post(`/api/products/${productId}/cost-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            effectiveFrom: '2026-06-04',
            innerMaterialCost: 0.111,
            processingCost: 0.222,
            innerPackagingCost: 0,
            otherCost: 0,
            quantitySpec: 3,
            innerBoxCost: 0,
            shippingBoxCost: 0,
            otherPackagingCost: 0,
            expressCost: 0.005,
            changeReason: '最终成本保留两位'
        })
            .expect(201);
        expect(preciseCostVersion.body.data.snapshot.minimumUnitCost).toBeCloseTo(0.333);
        expect(preciseCostVersion.body.data.snapshot.packagingCost).toBe(0);
        expect(preciseCostVersion.body.data.snapshot.factoryCost).toBe(1);
        expect(preciseCostVersion.body.data.snapshot.offlineCost).toBe(1);
        expect(preciseCostVersion.body.data.snapshot.onlineCost).toBe(1);
        const priceVersion = await request(app)
            .post(`/api/products/${productId}/price-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            effectiveFrom: '2026-06-01',
            standardPrice: 159,
            floorPrice: 99,
            priceColumnFormulas: { expectedDealPrice: '=F*G' },
            priceFormulaOverrides: { expectedDealPrice: '=F*0.8' },
            changeReason: '只填标准售价和底价'
        })
            .expect(201);
        expect(priceVersion.body.data.snapshot).toMatchObject({ expectedDealPrice: 159, standardPrice: 159, floorPrice: 99 });
        expect(priceVersion.body.data.snapshot.priceColumnFormulas).toMatchObject({ expectedDealPrice: '=F*G' });
        expect(priceVersion.body.data.snapshot.priceFormulaOverrides).toMatchObject({ expectedDealPrice: '=F*0.8' });
        const clearedPriceVersion = await request(app)
            .post(`/api/products/${productId}/price-versions`)
            .set('Authorization', `Bearer ${token}`)
            .send({
            effectiveFrom: '2026-06-02',
            standardPrice: 159,
            floorPrice: 99,
            priceFormulaOverrides: {},
            changeReason: '清空价格公式覆盖'
        })
            .expect(201);
        expect(clearedPriceVersion.body.data.snapshot).not.toHaveProperty('priceFormulaOverrides');
        expect(priceVersion.body.data.snapshot).not.toHaveProperty('msrp');
        expect(priceVersion.body.data.snapshot).not.toHaveProperty('channelGuidancePrice');
        expect(priceVersion.body.data.snapshot).not.toHaveProperty('internalReferencePrice');
    });
    it('serves manageable product catalog dictionaries', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const catalog = await request(app).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        const created = await request(app)
            .post('/api/product-catalog/categories')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '测试品类', code: 'TEST', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        const updated = await request(app)
            .patch(`/api/product-catalog/categories/${created.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '测试品类更新', code: 'TST2', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(200);
        await request(app).delete(`/api/product-catalog/categories/${created.body.data.id}`).set('Authorization', `Bearer ${token}`).expect(200);
        const afterDelete = await request(app).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        expect(catalog.body.data.brands).toEqual([]);
        expect(catalog.body.data.categories).toEqual([]);
        expect(catalog.body.data.specifications).toEqual([]);
        expect(catalog.body.data.lifecycleStages).toEqual([]);
        expect(catalog.body.data.owners.map((owner: {
            label: string;
        }) => owner.label)).toEqual(['U-PM-01 / 蔡燕']);
        expect(catalog.body.data.owners.map((owner: {
            role: string;
        }) => owner.role)).toEqual(['产品经理']);
        expect(created.body.data.code).toBe('TEST');
        expect(updated.body.data.name).toBe('测试品类更新');
        expect(updated.body.data.owner).toBe('U-PM-01 / 蔡燕');
        expect(afterDelete.body.data.categories.some((row: {
            id: string;
        }) => row.id === created.body.data.id)).toBe(false);
    });
    it('serves lifecycle stages as manageable product catalog options', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const created = await request(app)
            .post('/api/product-catalog/lifecycleStages')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '试销期', code: 'TRIAL', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        const updated = await request(app)
            .patch(`/api/product-catalog/lifecycleStages/${created.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '小范围试销', code: 'TRIAL', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(200);
        const catalog = await request(app).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        expect(created.body.data.kind).toBe('lifecycleStages');
        expect(updated.body.data.name).toBe('小范围试销');
        expect(catalog.body.data.lifecycleStages).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: created.body.data.id, kind: 'lifecycleStages', name: '小范围试销', code: 'TRIAL' })
        ]));
    });
    it('treats catalog kind and code as the same dictionary identity on create', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/product-catalog/categories')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '旧品类', code: 'CATX', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/product-catalog/categories')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '用户上传新品类', code: 'CATX', owner: 'U-PM-01 / 蔡燕', status: '启用' })
            .expect(201);
        const catalog = await request(app).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        const matchingCategories = catalog.body.data.categories.filter((row: {
            code: string;
        }) => row.code === 'CATX');
        expect(matchingCategories).toHaveLength(1);
        expect(matchingCategories[0].name).toBe('用户上传新品类');
    });
    it('cascades platform shop code edits to channel quote records', async () => {
        const app = await appForTest('rbos-api-', { futureWriteApisEnabled: true });
        const token = await adminToken(app);
        const fixture = await createProductFixture(app, token);
        const shopFixture = {
            id: 'SHOP-DOUYIN',
            shopCode: 'SHOP-DOUYIN',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '馥植广荟食品专卖店',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 0,
            frontStoreUrl: 'https://store.example.test/douyin/fzgh',
            importTemplate: '抖音店铺订单模板',
            salesReportScope: '抖音店铺销售报表',
            settlementEntity: '抖音',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(shopFixture.id, shopFixture.channel, shopFixture.platform, shopFixture.shop, shopFixture.status, JSON.stringify(shopFixture));
        const shops = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        expect(shops.body.data.some((row: {
            shopCode: string;
            shop: string;
        }) => row.shopCode === 'SHOP-DOUYIN' && row.shop === '馥植广荟食品专卖店')).toBe(true);
        const quote = await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({
            channel: 'douyin_shop',
            channelLabel: '抖音店铺',
            shopCode: 'SHOP-DOUYIN',
            shop: '馥植广荟食品专卖店',
            salesUnitCode: fixture.salesUnitCode,
            quotePrice: 128,
            floorPrice: 99,
            effectiveFrom: '2026-06-02',
            ownerUser: '系统管理员'
        })
            .expect(201);
        await request(app)
            .patch('/api/platform-shops/SHOP-DOUYIN')
            .set('Authorization', `Bearer ${token}`)
            .send({ skuMappings: '' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_PLATFORM_SHOP_PAYLOAD');
        });
        const updated = await request(app)
            .patch('/api/platform-shops/SHOP-DOUYIN')
            .set('Authorization', `Bearer ${token}`)
            .send({
            shopCode: 'SHOP-DY-FZGH',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '馥植广荟官方旗舰店',
            owner: 'U-ECM-01 / 陈君权',
            frontStoreUrl: 'https://store.example.test/douyin/fzgh',
            status: '启用'
        })
            .expect(200);
        const shopsAfterUpdate = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        const quotesAfterUpdate = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${token}`).expect(200);
        const cascadedQuote = quotesAfterUpdate.body.data.find((row: {
            id: string;
        }) => row.id === quote.body.data.id);
        expect(updated.body.data.shopCode).toBe('SHOP-DY-FZGH');
        expect(shopsAfterUpdate.body.data.some((row: {
            shopCode: string;
        }) => row.shopCode === 'SHOP-DOUYIN')).toBe(false);
        expect(shopsAfterUpdate.body.data.some((row: {
            shopCode: string;
        }) => row.shopCode === 'SHOP-DY-FZGH')).toBe(true);
        expect(cascadedQuote).toEqual(expect.objectContaining({ shopCode: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店', channel: 'douyin_shop', channelLabel: '抖音店铺' }));
    });
    it('validates platform shop category and defaults legacy rows to self-owned', async () => {
        const app = await appForTest('rbos-api-platform-shop-category-', { futureWriteApisEnabled: true });
        const token = await adminToken(app);
        const legacyFixture = {
            id: 'SHOP-LEGACY-CATEGORY',
            shopCode: 'SHOP-LEGACY-CATEGORY',
            channel: 'legacy',
            platform: '历史平台',
            shop: '历史缺省类别店铺',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 0,
            frontStoreUrl: '',
            importTemplate: '历史平台订单模板',
            salesReportScope: '历史平台销售报表',
            settlementEntity: '历史平台',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(legacyFixture.id, legacyFixture.channel, legacyFixture.platform, legacyFixture.shop, legacyFixture.status, JSON.stringify(legacyFixture));
        const listed = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        expect(listed.body.data.find((row: {
            id: string;
        }) => row.id === 'SHOP-LEGACY-CATEGORY')).toEqual(expect.objectContaining({ category: '自营' }));
        const existing = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shop: legacyFixture.shop, category: '自营', shopType: 'self_operated', platform: legacyFixture.platform, channel: legacyFixture.channel })
            .expect(200);
        expect(existing.body.data).toMatchObject({ id: legacyFixture.id, shop: legacyFixture.shop, category: '自营' });
        const created = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shop: '渠道经销商 A', category: '渠道', shopType: 'dealer', platform: '手工渠道', channel: 'manual' })
            .expect(201);
        expect(created.body.data).toMatchObject({ shop: '渠道经销商 A', category: '渠道', shopType: 'dealer', platform: '手工渠道', channel: 'manual' });
        await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shop: '非法类别店铺', category: '经销商', shopType: 'dealer', platform: '手工渠道', channel: 'manual' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_PLATFORM_SHOP_PAYLOAD');
            expect(response.body.error.message).toBe('店铺类别必须是自营或渠道。');
        });
        const patched = await request(app)
            .patch(`/api/platform-shops/${created.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ category: '自营', shopType: 'self_operated' })
            .expect(200);
        expect(patched.body.data).toMatchObject({ shop: '渠道经销商 A', category: '自营', shopType: 'self_operated' });
        await request(app)
            .patch(`/api/platform-shops/${created.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ category: '直营网点' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_PLATFORM_SHOP_PAYLOAD');
            expect(response.body.error.message).toBe('店铺类别必须是自营或渠道。');
        });
    });
    it('enforces enabled ecommerce-manager owners without rewriting legacy owners on unrelated edits', async () => {
        const app = await appForTest('rbos-api-platform-shop-owner-');
        const token = await adminToken(app);
        await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-SALES-OWNER', shop: '销售负责人店铺', shopType: 'self_operated', owner: 'U-SALES-01', platform: '手工渠道', channel: 'manual' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error).toMatchObject({
                code: 'INVALID_PLATFORM_SHOP_OWNER',
                message: '店铺负责人必须是启用的电商经理。'
            });
        });
        const created = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-ECOMMERCE-OWNER', shop: '电商负责人店铺', shopType: 'self_operated', owner: 'U-ECM-01', platform: '手工渠道', channel: 'manual' })
            .expect(201);
        expect(created.body.data).toMatchObject({ owner: 'U-ECM-01 / 陈君权' });
        const legacyShop = {
            id: 'SHOP-LEGACY-OWNER',
            shopCode: 'SHOP-LEGACY-OWNER',
            channel: 'legacy',
            category: '自营',
            platform: '历史平台',
            shop: '历史负责人店铺',
            owner: 'U-SALES-01 / 陈秉宏',
            skuMappings: 0,
            frontStoreUrl: '',
            importTemplate: '历史模板',
            salesReportScope: '历史报表',
            settlementEntity: '历史主体',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(legacyShop.id, legacyShop.channel, legacyShop.platform, legacyShop.shop, legacyShop.status, JSON.stringify(legacyShop));
        const patched = await request(app)
            .patch(`/api/platform-shops/${legacyShop.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ platform: '历史平台更新' })
            .expect(200);
        expect(patched.body.data).toMatchObject({ platform: '历史平台更新', owner: legacyShop.owner });
        await request(app)
            .patch(`/api/platform-shops/${legacyShop.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ owner: 'U-SALES-01' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_PLATFORM_SHOP_OWNER');
        });
        const listed = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        expect(listed.body.data.find((shop: {
            id: string;
        }) => shop.id === legacyShop.id)).toMatchObject({
            platform: '历史平台更新',
            owner: legacyShop.owner
        });
    });
    it('archives unreferenced active platform shops before hard deleting archived shops', async () => {
        const app = await appForTest('rbos-api-platform-shop-delete-');
        const token = await adminToken(app);
        const created = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-DELETE-OK', shop: '可删除店铺', category: '渠道', shopType: 'dealer', platform: '手工渠道', channel: 'manual', status: '启用' })
            .expect(201);
        const other = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-DELETE-OTHER', shop: '保留店铺', category: '渠道', shopType: 'dealer', platform: '手工渠道', channel: 'manual', status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: created.body.data.id, rawShopName: '可删除原始店铺' })
            .expect(201);
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: created.body.data.id, rawShopName: '可删除备用原始店铺' })
            .expect(201);
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: other.body.data.id, rawShopName: '其他原始店铺' })
            .expect(201);
        const archived = await request(app).delete(`/api/platform-shops/${created.body.data.id}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(archived.body.data).toMatchObject({ id: 'SHOP-DELETE-OK', shop: '可删除店铺', status: '已归档', deleteMode: 'archived' });
        expect(archived.body.meta).toMatchObject({ deletedAliases: 2 });
        expect(await app.locals.stagingDatabase.database.prepare('SELECT id, status FROM platform_shops WHERE id = ?').get('SHOP-DELETE-OK')).toEqual({
            id: 'SHOP-DELETE-OK',
            status: '已归档'
        });
        expect((await app.locals.stagingDatabase.database
            .prepare("SELECT COUNT(*) AS count FROM platform_shop_aliases WHERE shop_id = ? AND status = '已归档'")
            .get('SHOP-DELETE-OK') as {
            count: number;
        }).count).toBe(2);
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM platform_shop_aliases WHERE shop_id = ?').get('SHOP-DELETE-OTHER') as {
            count: number;
        }).count).toBe(1);
        expect(await app.locals.stagingDatabase.database.prepare("SELECT action, target FROM audit_logs WHERE action = '归档店铺档案' AND target = ?").get('可删除店铺')).toEqual({ action: '归档店铺档案', target: '可删除店铺' });
        const listedAfterArchive = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        const listedShop = listedAfterArchive.body.data.find((row: { id: string }) => row.id === 'SHOP-DELETE-OK');
        expect(listedShop).toMatchObject({ status: '已归档' });
        expect(listedShop).not.toHaveProperty('canHardDelete');
        expect(listedShop).not.toHaveProperty('hasReferences');
        const deletionCheck = await request(app).get('/api/platform-shops/SHOP-DELETE-OK/deletion-check').set('Authorization', `Bearer ${token}`).expect(200);
        expect(deletionCheck.body.data).toMatchObject({
            status: '已归档',
            canHardDelete: true,
            hasReferences: false
        });
        const repeatedArchive = await request(app).delete(`/api/platform-shops/${created.body.data.id}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(repeatedArchive.body.data).toMatchObject({ id: 'SHOP-DELETE-OK', shop: '可删除店铺', status: '已归档', deleteMode: 'archived', canHardDelete: true });
        expect(await app.locals.stagingDatabase.database.prepare('SELECT id, status FROM platform_shops WHERE id = ?').get('SHOP-DELETE-OK')).toEqual({
            id: 'SHOP-DELETE-OK',
            status: '已归档'
        });
        await request(app)
            .delete(`/api/platform-shops/${other.body.data.id}?hard=true`)
            .set('Authorization', `Bearer ${token}`)
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('PLATFORM_SHOP_ARCHIVE_REQUIRED');
            expect(response.body.error.message).toContain('请先归档');
        });
        expect(await app.locals.stagingDatabase.database.prepare('SELECT id, status FROM platform_shops WHERE id = ?').get('SHOP-DELETE-OTHER')).toEqual({
            id: 'SHOP-DELETE-OTHER',
            status: '启用'
        });
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: other.body.data.id, rawShopName: '可删除原始店铺' })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SHOP_ALIAS_ARCHIVED_CONFLICT');
            expect(response.body.error.details).toEqual(expect.objectContaining({ shopId: created.body.data.id, rawShopName: '可删除原始店铺', status: '已归档' }));
        });
        expect(await app.locals.stagingDatabase.database.prepare('SELECT shop_id, status FROM platform_shop_aliases WHERE normalized_raw_shop_name = ?').get('可删除原始店铺')).toEqual({ shop_id: 'SHOP-DELETE-OK', status: '已归档' });
        const deleted = await request(app).delete(`/api/platform-shops/${created.body.data.id}?hard=true`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(deleted.body.data).toMatchObject({ id: 'SHOP-DELETE-OK', shop: '可删除店铺', deleteMode: 'hard_deleted' });
        expect(deleted.body.meta).toMatchObject({ deletedAliases: 2 });
        expect(await app.locals.stagingDatabase.database.prepare('SELECT id FROM platform_shops WHERE id = ?').get('SHOP-DELETE-OK')).toBeUndefined();
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM platform_shop_aliases WHERE shop_id = ?').get('SHOP-DELETE-OK') as {
            count: number;
        }).count).toBe(0);
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM platform_shop_aliases WHERE shop_id = ?').get('SHOP-DELETE-OTHER') as {
            count: number;
        }).count).toBe(1);
        expect(await app.locals.stagingDatabase.database.prepare("SELECT action, target FROM audit_logs WHERE action = '删除店铺档案' AND target = ?").get('可删除店铺')).toEqual({ action: '删除店铺档案', target: '可删除店铺' });
        expect(await app.locals.stagingDatabase.database
            .prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '归档店铺档案' AND target = ?")
            .get('可删除店铺')).toEqual({ count: 1 });
        expect(await app.locals.stagingDatabase.database
            .prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '删除店铺档案' AND target = ?")
            .get('可删除店铺')).toEqual({ count: 1 });
    });
    it('blocks platform shop deletion when business references exist', async () => {
        const app = await appForTest('rbos-api-platform-shop-delete-ref-');
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const shop = {
            id: 'SHOP-DELETE-REF',
            shopCode: 'SHOP-DELETE-REF',
            channel: 'manual',
            platform: '手工渠道',
            shop: '有关联店铺',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 0,
            frontStoreUrl: '',
            importTemplate: '手工渠道订单模板',
            salesReportScope: '手工渠道销售报表',
            settlementEntity: '手工渠道',
            status: '启用'
        };
        await db.prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)`).run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
        await db.prepare(`INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)`).run('WH-SHOP-REF', '店铺删除引用仓', '启用', JSON.stringify({ id: 'WH-SHOP-REF', name: '店铺删除引用仓', status: '启用' }));
        await db.prepare(`INSERT INTO warehouse_outbound_lines
       (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name, quantity, outbound_date, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('WOL-SHOP-REF', 'BATCH-SHOP-REF', 'WH-SHOP-REF', shop.id, null, shop.shop, 'SKU-1', '测试商品', 1, '2026-06-01', 'active', JSON.stringify({ shopId: shop.id }));
        await db.prepare(`INSERT INTO sales_orders (id, order_no, platform, channel, shop, sales_unit_code, settlement_month, status, source, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('SO-SHOP-REF', 'SO-SHOP-REF', shop.platform, shop.channel, shop.shop, 'SU-REF', '2026-06', '待结算', 'manual', JSON.stringify({ shop: shop.shop }));
        await db.prepare(`INSERT INTO channel_quotes (id, channel, channel_label, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?, ?)`).run('QUOTE-SHOP-REF', shop.channel, shop.platform, 'SU-REF', '启用', JSON.stringify({ id: 'QUOTE-SHOP-REF', shopCode: shop.shopCode, shop: shop.shop, channel: shop.channel }));
        await db.prepare(`INSERT INTO quote_history (id, quote_id, quote_version, status, data_json) VALUES (?, ?, ?, ?, ?)`).run('QH-SHOP-REF', 'QUOTE-SHOP-REF', '1', '启用', JSON.stringify({ id: 'QH-SHOP-REF', shopCode: shop.shopCode, shop: shop.shop, channel: shop.channel }));
        const archived = await request(app)
            .delete('/api/platform-shops/SHOP-DELETE-REF')
            .set('Authorization', `Bearer ${token}`)
            .expect(200)
            .expect((response) => {
            expect(response.body.data).toMatchObject({ id: 'SHOP-DELETE-REF', status: '已归档', deleteMode: 'archived', canHardDelete: false, hasReferences: true });
            expect(response.body.meta.referenceCounts).toMatchObject({
                warehouseOutboundLines: 1,
                activeWarehouseOutboundLines: 1,
                salesOrders: 1,
                channelQuotes: 1,
                quoteHistory: 1
            });
        });
        expect(archived.body.meta.deletedAliases).toBe(0);
        expect(await db.prepare('SELECT id, status FROM platform_shops WHERE id = ?').get('SHOP-DELETE-REF')).toEqual({ id: 'SHOP-DELETE-REF', status: '已归档' });
        const listedAfterArchive = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        const listedShop = listedAfterArchive.body.data.find((row: { id: string }) => row.id === 'SHOP-DELETE-REF');
        expect(listedShop).toMatchObject({ status: '已归档' });
        expect(listedShop).not.toHaveProperty('canHardDelete');
        expect(listedShop).not.toHaveProperty('hasReferences');
        const deletionCheck = await request(app).get('/api/platform-shops/SHOP-DELETE-REF/deletion-check').set('Authorization', `Bearer ${token}`).expect(200);
        expect(deletionCheck.body.data).toMatchObject({
            status: '已归档',
            canHardDelete: false,
            hasReferences: true
        });
        await request(app)
            .delete('/api/platform-shops/SHOP-DELETE-REF')
            .set('Authorization', `Bearer ${token}`)
            .expect(200)
            .expect((response) => {
            expect(response.body.data).toMatchObject({ id: 'SHOP-DELETE-REF', status: '已归档', deleteMode: 'archived', canHardDelete: false, hasReferences: true });
        });
        await request(app)
            .delete('/api/platform-shops/SHOP-DELETE-REF?hard=true')
            .set('Authorization', `Bearer ${token}`)
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('PLATFORM_SHOP_HAS_REFERENCES');
            expect(response.body.error.message).toContain('建议保持归档状态');
            expect(response.body.error.details).toMatchObject({
                warehouseOutboundLines: 1,
                activeWarehouseOutboundLines: 1,
                salesOrders: 1,
                channelQuotes: 1,
                quoteHistory: 1
            });
        });
        expect(await db.prepare('SELECT id, status FROM platform_shops WHERE id = ?').get('SHOP-DELETE-REF')).toEqual({
            id: 'SHOP-DELETE-REF',
            status: '已归档'
        });
    });
    it('blocks hard deletion when historical platform shop identities are referenced after renames', async () => {
        const app = await appForTest('rbos-api-platform-shop-delete-history-');
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-HISTORY-OLD', shop: '历史旧店铺', category: '渠道', shopType: 'dealer', platform: '抖音店铺', channel: 'douyin_shop', status: '启用' })
            .expect(201);
        await db.prepare(`INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)`).run('WH-SHOP-HISTORY', '历史店铺引用仓', '启用', JSON.stringify({ id: 'WH-SHOP-HISTORY', name: '历史店铺引用仓', status: '启用' }));
        await db.prepare(`INSERT INTO warehouse_outbound_lines
       (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name, quantity, outbound_date, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('WOL-SHOP-HISTORY', 'BATCH-SHOP-HISTORY', 'WH-SHOP-HISTORY', 'SHOP-HISTORY-OLD', null, '历史旧店铺', 'SKU-H', '历史商品', 1, '2026-06-02', 'active', JSON.stringify({ shopId: 'SHOP-HISTORY-OLD' }));
        await db.prepare(`INSERT INTO sales_orders (id, order_no, platform, channel, shop, sales_unit_code, settlement_month, status, source, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('SO-SHOP-HISTORY', 'SO-SHOP-HISTORY', '抖音店铺', 'douyin_shop', '历史旧店铺', 'SU-HISTORY', '2026-06', '已入账', 'manual', JSON.stringify({ shop: '历史旧店铺' }));
        const updated = await request(app)
            .patch('/api/platform-shops/SHOP-HISTORY-OLD')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-HISTORY-NEW', shop: '历史新店铺', shopType: 'dealer', platform: '抖音店铺', channel: 'douyin_shop', status: '启用' })
            .expect(200);
        expect(updated.body.data.previousIdentities).toContainEqual(expect.objectContaining({ id: 'SHOP-HISTORY-OLD', shopCode: 'SHOP-HISTORY-OLD', shop: '历史旧店铺' }));
        expect(await db.prepare('SELECT shop_id FROM warehouse_outbound_lines WHERE id = ?').get('WOL-SHOP-HISTORY')).toEqual({ shop_id: 'SHOP-HISTORY-NEW' });
        await db.prepare(`INSERT INTO channel_quotes (id, channel, channel_label, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?, ?)`).run('QUOTE-SHOP-HISTORY', 'douyin_shop', '抖音店铺', 'SU-HISTORY', '启用', JSON.stringify({ id: 'QUOTE-SHOP-HISTORY', shopCode: 'SHOP-HISTORY-OLD', shop: '历史旧店铺', channel: 'douyin_shop' }));
        await db.prepare(`INSERT INTO quote_history (id, quote_id, quote_version, status, data_json) VALUES (?, ?, ?, ?, ?)`).run('QH-SHOP-HISTORY', 'QUOTE-SHOP-HISTORY', '1', '启用', JSON.stringify({ id: 'QH-SHOP-HISTORY', shopCode: 'SHOP-HISTORY-OLD', shop: '历史旧店铺', channel: 'douyin_shop' }));
        await request(app)
            .delete('/api/platform-shops/SHOP-HISTORY-NEW')
            .set('Authorization', `Bearer ${token}`)
            .expect(200)
            .expect((response) => {
            expect(response.body.data).toMatchObject({ id: 'SHOP-HISTORY-NEW', status: '已归档', canHardDelete: false, hasReferences: true });
            expect(response.body.meta.referenceCounts).toMatchObject({
                warehouseOutboundLines: 1,
                activeWarehouseOutboundLines: 1,
                salesOrders: 1,
                channelQuotes: 1,
                quoteHistory: 1
            });
        });
        await request(app)
            .delete('/api/platform-shops/SHOP-HISTORY-NEW')
            .set('Authorization', `Bearer ${token}`)
            .expect(200)
            .expect((response) => {
            expect(response.body.data).toMatchObject({ id: 'SHOP-HISTORY-NEW', status: '已归档', deleteMode: 'archived', canHardDelete: false, hasReferences: true });
        });
        await request(app)
            .delete('/api/platform-shops/SHOP-HISTORY-NEW?hard=true')
            .set('Authorization', `Bearer ${token}`)
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('PLATFORM_SHOP_HAS_REFERENCES');
            expect(response.body.error.details).toMatchObject({
                warehouseOutboundLines: 1,
                activeWarehouseOutboundLines: 1,
                salesOrders: 1,
                channelQuotes: 1,
                quoteHistory: 1
            });
        });
        expect(await db.prepare('SELECT id, status FROM platform_shops WHERE id = ?').get('SHOP-HISTORY-NEW')).toEqual({ id: 'SHOP-HISTORY-NEW', status: '已归档' });
    });
    it('rechecks references when deletion follows a successful on-demand check', async () => {
        const app = await appForTest('rbos-shop-deletion-check-stale-');
        const token = await adminToken(app);
        const created = await request(app).post('/api/platform-shops').set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-CHECK-STALE', shop: '引用变化验收店铺', category: '渠道', shopType: 'dealer', platform: '手工渠道', channel: 'manual', status: '启用' }).expect(201);
        const path = `/api/platform-shops/${created.body.data.id}`;
        await request(app).delete(path).set('Authorization', `Bearer ${token}`).expect(200);
        const checked = await request(app).get(`${path}/deletion-check`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(checked.body.data).toMatchObject({ canHardDelete: true, hasReferences: false });
        await app.locals.stagingDatabase.database.prepare(`INSERT INTO channel_quotes
            (id, channel, channel_label, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?, ?)`)
            .run('QUOTE-CHECK-STALE', 'manual', '手工渠道', 'SU-CHECK-STALE', '启用', JSON.stringify({ shopCode: created.body.data.shopCode }));
        const refused = await request(app).delete(`${path}?hard=true`).set('Authorization', `Bearer ${token}`).expect(409);
        expect(refused.body.error.code).toBe('PLATFORM_SHOP_HAS_REFERENCES');
        const checkedAgain = await request(app).get(`${path}/deletion-check`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(checkedAgain.body.data).toMatchObject({ status: '已归档', canHardDelete: false, hasReferences: true });
    });
    it('requires platform shop management permission to delete shops', async () => {
        const app = await appForTest('rbos-api-platform-shop-delete-permission-');
        const admin = await adminToken(app);
        const user = await createSettledUserWithRole(app, admin, {
            role: '无店铺删除权限',
            code: 'shopDeleteDenied',
            loginAccount: 'shop-delete-denied',
            permissions: ['sales.view']
        });
        await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${admin}`)
            .send({ shopCode: 'SHOP-DELETE-DENIED', shop: '权限测试店铺', category: '渠道', shopType: 'dealer', platform: '手工渠道', channel: 'manual', status: '启用' })
            .expect(201);
        await request(app).get('/api/platform-shops/SHOP-DELETE-DENIED/deletion-check').expect(401);
        await request(app).get('/api/platform-shops/SHOP-DELETE-DENIED/deletion-check').set('Authorization', `Bearer ${user.token}`).expect(403);
        await request(app).get('/api/platform-shops/missing/deletion-check').set('Authorization', `Bearer ${admin}`).expect(404);
        const activeCheck = await request(app).get('/api/platform-shops/SHOP-DELETE-DENIED/deletion-check').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(activeCheck.body.data).toMatchObject({ status: '启用', canHardDelete: false, hasReferences: false });
        await request(app)
            .delete('/api/platform-shops/SHOP-DELETE-DENIED')
            .set('Authorization', `Bearer ${user.token}`)
            .expect(403)
            .expect((response) => {
            expect(response.body.error.message).toContain('platformShop.manage');
        });
    });
    it('lets sales operations users read store management data without shop edit permission', async () => {
        const app = await appForTest('rbos-api-platform-shop-read-');
        const shopFixture = {
            id: 'SHOP-DY-FZGH',
            shopCode: 'SHOP-DY-FZGH',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '馥植广荟官方旗舰店',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 2,
            frontStoreUrl: 'https://store.example.test/douyin/fzgh',
            importTemplate: '抖音店铺订单模板',
            salesReportScope: '抖音店铺销售报表',
            settlementEntity: '抖音',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(shopFixture.id, shopFixture.channel, shopFixture.platform, shopFixture.shop, shopFixture.status, JSON.stringify(shopFixture));
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SalesRead123!');
        const shops = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${salesToken}`).expect(200);
        expect(shops.body.data.length).toBeGreaterThan(0);
        expect(shops.body.data[0]).toEqual(expect.objectContaining({ shopCode: expect.any(String), shop: expect.any(String) }));
        await request(app)
            .patch(`/api/platform-shops/${shops.body.data[0].id}`)
            .set('Authorization', `Bearer ${salesToken}`)
            .send({ shop: '普通销售不应可编辑的店铺' })
            .expect(403)
            .expect((response) => {
            expect(response.body.error.message).toContain('platformShop.manage');
        });
    });
    it('lets inventory operators read store management data and create shop aliases for outbound imports', async () => {
        const app = await appForTest('rbos-api-platform-shop-inventory-');
        const shopFixture = {
            id: 'SHOP-SCM-ALIAS',
            shopCode: 'SHOP-SCM-ALIAS',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '供应链别名规范店铺',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 2,
            frontStoreUrl: 'https://store.example.test/douyin/scm',
            importTemplate: '抖音店铺订单模板',
            salesReportScope: '抖音店铺销售报表',
            settlementEntity: '抖音',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(shopFixture.id, shopFixture.channel, shopFixture.platform, shopFixture.shop, shopFixture.status, JSON.stringify(shopFixture));
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChainShopAlias123!');
        const shops = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(shops.body.data).toContainEqual(expect.objectContaining({ id: 'SHOP-SCM-ALIAS', shop: '供应链别名规范店铺' }));
        const created = await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ shopId: 'SHOP-SCM-ALIAS', rawShopName: '供应链 原始 店铺' })
            .expect(201);
        expect(created.body.data).toEqual(expect.objectContaining({ shopId: 'SHOP-SCM-ALIAS', rawShopName: '供应链 原始 店铺', status: '启用' }));
        const aliases = await request(app).get('/api/platform-shop-aliases').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(aliases.body.data).toContainEqual(expect.objectContaining({ id: created.body.data.id, shopId: 'SHOP-SCM-ALIAS' }));
    });
    it('creates, lists, and deletes platform shop aliases with write permission', async () => {
        const app = await appForTest('rbos-api-platform-shop-alias-');
        const token = await adminToken(app);
        const shopFixture = {
            id: 'SHOP-ALIAS-A',
            shopCode: 'SHOP-ALIAS-A',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '规范店铺 A',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 0,
            frontStoreUrl: '',
            importTemplate: '抖音订单模板',
            salesReportScope: '抖音销售报表',
            settlementEntity: '抖音',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(shopFixture.id, shopFixture.channel, shopFixture.platform, shopFixture.shop, shopFixture.status, JSON.stringify(shopFixture));
        const created = await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-ALIAS-A', rawShopName: '  原始 店铺Ａ  ' })
            .expect(201);
        expect(created.body.data).toEqual(expect.objectContaining({
            shopId: 'SHOP-ALIAS-A',
            shop: '规范店铺 A',
            rawShopName: '原始 店铺Ａ',
            normalizedRawShopName: '原始店铺a',
            status: '启用'
        }));
        expect(created.body.data.data_json).toBeUndefined();
        const listed = await request(app).get('/api/platform-shop-aliases').set('Authorization', `Bearer ${token}`).expect(200);
        expect(listed.body.data).toContainEqual(expect.objectContaining({ id: created.body.data.id, rawShopName: '原始 店铺Ａ', shopId: 'SHOP-ALIAS-A' }));
        await request(app).delete(`/api/platform-shop-aliases/${created.body.data.id}`).set('Authorization', `Bearer ${token}`).expect(200);
        const afterDelete = await request(app).get('/api/platform-shop-aliases').set('Authorization', `Bearer ${token}`).expect(200);
        expect(afterDelete.body.data).not.toContainEqual(expect.objectContaining({ id: created.body.data.id }));
    });
    it('rejects duplicate aliases, archived target shops, and missing manage permission', async () => {
        const app = await appForTest('rbos-api-platform-shop-alias-guard-');
        const token = await adminToken(app);
        const activeShop = {
            id: 'SHOP-ALIAS-ACTIVE',
            shopCode: 'SHOP-ALIAS-ACTIVE',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '规范店铺 Active',
            status: '启用'
        };
        const archivedShop = {
            id: 'SHOP-ALIAS-ARCHIVED',
            shopCode: 'SHOP-ALIAS-ARCHIVED',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '规范店铺 Archived',
            status: '已归档'
        };
        const insertShop = app.locals.stagingDatabase.database.prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`);
        await insertShop.run(activeShop.id, activeShop.channel, activeShop.platform, activeShop.shop, activeShop.status, JSON.stringify(activeShop));
        await insertShop.run(archivedShop.id, archivedShop.channel, archivedShop.platform, archivedShop.shop, archivedShop.status, JSON.stringify(archivedShop));
        await request(app).post('/api/platform-shop-aliases').set('Authorization', `Bearer ${token}`).send({ shopId: activeShop.id, rawShopName: '重复 店铺' }).expect(201);
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: activeShop.id, rawShopName: '重复店铺' })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SHOP_ALIAS_DUPLICATE');
            expect(response.body.error.details).toEqual(expect.objectContaining({ shopId: activeShop.id, shop: activeShop.shop }));
        });
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: archivedShop.id, rawShopName: '归档店铺原始名' })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SHOP_ALIAS_TARGET_ARCHIVED');
        });
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SalesAlias123!');
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${salesToken}`)
            .send({ shopId: activeShop.id, rawShopName: '普通销售不可写' })
            .expect(403);
    });
    it('blocks platform shop cascades when affected quote settlement months are locked', async () => {
        const app = await appForTest('rbos-api-', { futureWriteApisEnabled: true });
        const token = await adminToken(app);
        const fixture = await createProductFixture(app, token);
        const shopFixture = {
            id: 'SHOP-LOCKED',
            shopCode: 'SHOP-LOCKED',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '锁账前店铺',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 0,
            frontStoreUrl: 'https://store.example.test/douyin/locked',
            importTemplate: '抖音店铺订单模板',
            salesReportScope: '抖音店铺销售报表',
            settlementEntity: '抖音',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(shopFixture.id, shopFixture.channel, shopFixture.platform, shopFixture.shop, shopFixture.status, JSON.stringify(shopFixture));
        const quote = await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({
            channel: 'douyin_shop',
            channelLabel: '抖音店铺',
            shopCode: 'SHOP-LOCKED',
            shop: '锁账前店铺',
            salesUnitCode: fixture.salesUnitCode,
            quotePrice: 128,
            floorPrice: 99,
            effectiveFrom: '2026-06-02',
            ownerUser: '系统管理员'
        })
            .expect(201);
        await seedConfirmedMonth(app, '2026-06');
        await request(app).post('/api/month-close/2026-06/lock').set('Authorization', `Bearer ${token}`).send({}).expect(200);
        await request(app)
            .patch('/api/platform-shops/SHOP-LOCKED')
            .set('Authorization', `Bearer ${token}`)
            .send({
            shopCode: 'SHOP-LOCKED-NEW',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '锁账后店铺',
            owner: 'U-ECM-01 / 陈君权',
            status: '启用'
        })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        });
        const shopsAfterBlockedUpdate = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        const quotesAfterBlockedUpdate = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${token}`).expect(200);
        const unchangedQuote = quotesAfterBlockedUpdate.body.data.find((row: {
            id: string;
        }) => row.id === quote.body.data.id);
        expect(shopsAfterBlockedUpdate.body.data.some((row: {
            shopCode: string;
        }) => row.shopCode === 'SHOP-LOCKED-NEW')).toBe(false);
        expect(shopsAfterBlockedUpdate.body.data.some((row: {
            shopCode: string;
        }) => row.shopCode === 'SHOP-LOCKED')).toBe(true);
        expect(unchangedQuote).toEqual(expect.objectContaining({ shopCode: 'SHOP-LOCKED', shop: '锁账前店铺', settlementMonth: '2026-06' }));
    });
    it('blocks platform shop code cascades when outbound rows belong to a locked month', async () => {
        const app = await appForTest('rbos-api-platform-shop-outbound-lock-');
        const token = await adminToken(app);
        const database = app.locals.stagingDatabase.database;
        const shop = {
            id: 'SHOP-OUTBOUND-LOCKED',
            shopCode: 'SHOP-OUTBOUND-LOCKED',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '锁账出库店铺',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 0,
            frontStoreUrl: '',
            importTemplate: '抖音店铺订单模板',
            salesReportScope: '抖音店铺销售报表',
            settlementEntity: '抖音',
            status: '启用'
        };
        await database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
        await database
            .prepare(`INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)`)
            .run('WH-OUTBOUND-LOCKED', '锁账出库仓', '启用', JSON.stringify({ id: 'WH-OUTBOUND-LOCKED', name: '锁账出库仓', status: '启用' }));
        await database
            .prepare(`INSERT INTO warehouse_outbound_lines
         (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name, quantity, outbound_date, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run('WOL-OUTBOUND-LOCKED', 'BATCH-OUTBOUND-LOCKED', 'WH-OUTBOUND-LOCKED', shop.id, null, shop.shop, 'SKU-LOCKED', '锁账出库商品', 1, '2026-06-18', 'active', JSON.stringify({ shopId: shop.id }));
        await database
            .prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
         VALUES ('SNAP-OUTBOUND-LOCKED', '2026-06', 1, 'month_close', '{}')`)
            .run();
        await request(app)
            .patch('/api/platform-shops/SHOP-OUTBOUND-LOCKED')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-OUTBOUND-LOCKED-NEW', shop: '锁账出库店铺改名' })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        });
        expect(await database.prepare('SELECT shop_id FROM warehouse_outbound_lines WHERE id = ?').get('WOL-OUTBOUND-LOCKED')).toEqual({
            shop_id: 'SHOP-OUTBOUND-LOCKED'
        });
        expect(await database.prepare('SELECT id FROM platform_shops WHERE id = ?').get('SHOP-OUTBOUND-LOCKED')).toEqual({ id: 'SHOP-OUTBOUND-LOCKED' });
        expect(await database.prepare('SELECT id FROM platform_shops WHERE id = ?').get('SHOP-OUTBOUND-LOCKED-NEW')).toBeUndefined();
    });
    it('does not block legacy shop cascades for unrelated locked quotes without shop codes', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const database = app.locals.stagingDatabase.database;
        const legacyShop = {
            id: 'SHOP-LEGACY',
            channel: 'legacy_channel',
            platform: '历史渠道',
            shop: '历史店铺',
            owner: 'U-ECM-01 / 陈君权',
            status: '启用'
        };
        database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(legacyShop.id, legacyShop.channel, legacyShop.platform, legacyShop.shop, legacyShop.status, JSON.stringify(legacyShop));
        database
            .prepare(`INSERT INTO channel_quotes (id, channel, channel_label, sales_unit_code, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run('QUOTE-LEGACY-LOCKED-OTHER', 'other_channel', '其它渠道', 'SU-OTHER', '已生效', JSON.stringify({
            id: 'QUOTE-LEGACY-LOCKED-OTHER',
            channel: 'other_channel',
            channelLabel: '其它渠道',
            shop: '其它店铺',
            salesUnitCode: 'SU-OTHER',
            settlementMonth: '2026-06',
            status: '已生效'
        }));
        database
            .prepare(`INSERT INTO channel_quotes (id, channel, channel_label, sales_unit_code, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run('QUOTE-LEGACY-MATCH', 'legacy_channel', '历史渠道', 'SU-LEGACY', '已生效', JSON.stringify({
            id: 'QUOTE-LEGACY-MATCH',
            channel: 'legacy_channel',
            channelLabel: '历史渠道',
            shop: '历史店铺',
            salesUnitCode: 'SU-LEGACY',
            settlementMonth: '2026-07',
            status: '已生效'
        }));
        database
            .prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
         VALUES ('SNAP-LEGACY-LOCKED', '2026-06', 1, 'month_close', '{}')`)
            .run();
        await request(app)
            .patch('/api/platform-shops/SHOP-LEGACY')
            .set('Authorization', `Bearer ${token}`)
            .send({
            channel: 'legacy_channel',
            platform: '历史渠道',
            shop: '历史店铺新名称',
            owner: 'U-ECM-01 / 陈君权',
            status: '启用'
        })
            .expect(200);
        const quotes = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${token}`).expect(200);
        expect(quotes.body.data.find((row: {
            id: string;
        }) => row.id === 'QUOTE-LEGACY-MATCH')).toEqual(expect.objectContaining({ shop: '历史店铺新名称', shopCode: 'SHOP-LEGACY', settlementMonth: '2026-07' }));
        expect(quotes.body.data.find((row: {
            id: string;
        }) => row.id === 'QUOTE-LEGACY-LOCKED-OTHER')).toEqual(expect.objectContaining({ shop: '其它店铺', settlementMonth: '2026-06' }));
    });
    it('rejects archived platform shops for new quotes while allowing active shops', async () => {
        const app = await appForTest('rbos-api-archived-shop-quote-', { futureWriteApisEnabled: true });
        const token = await adminToken(app);
        const database = app.locals.stagingDatabase.database;
        const archivedShop = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-QUOTE-ARCHIVED', shop: '归档报价店铺', category: '渠道', shopType: 'dealer', platform: '手工渠道', channel: 'manual', status: '启用' })
            .expect(201);
        await request(app).delete(`/api/platform-shops/${archivedShop.body.data.id}`).set('Authorization', `Bearer ${token}`).expect(200);
        await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({
            channel: 'manual',
            channelLabel: '手工渠道',
            shopCode: 'SHOP-QUOTE-ARCHIVED',
            shop: '归档报价店铺',
            salesUnitCode: 'SU-QUOTE-ARCHIVED-SHOP',
            quotePrice: 120,
            floorPrice: 80,
            effectiveFrom: '2026-06-02'
        })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('QUOTE_PLATFORM_SHOP_ARCHIVED');
            expect(response.body.error.message).toBe('店铺已归档，不能创建新报价。');
        });
        expect((await database.prepare('SELECT COUNT(*) AS count FROM channel_quotes').get() as {
            count: number;
        }).count).toBe(0);
        await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-QUOTE-ACTIVE', shop: '正常报价店铺', category: '渠道', shopType: 'dealer', platform: '手工渠道', channel: 'manual', status: '启用' })
            .expect(201);
        const quote = await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({
            channel: 'manual',
            channelLabel: '手工渠道',
            shopCode: 'SHOP-QUOTE-ACTIVE',
            shop: '正常报价店铺',
            salesUnitCode: 'SU-QUOTE-ACTIVE-SHOP',
            quotePrice: 120,
            floorPrice: 80,
            effectiveFrom: '2026-06-02'
        })
            .expect(201);
        expect(quote.body.data).toMatchObject({ shopCode: 'SHOP-QUOTE-ACTIVE', shop: '正常报价店铺', channel: 'manual', channelLabel: '手工渠道' });
    });
    it('expires prior active quotes using the resolved platform shop channel', async () => {
        const app = await appForTest('rbos-api-', { futureWriteApisEnabled: true });
        const token = await adminToken(app);
        const fixture = await createProductFixture(app, token);
        const shopFixture = {
            id: 'SHOP-DOUYIN',
            shopCode: 'SHOP-DOUYIN',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '馥植广荟食品专卖店',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 0,
            frontStoreUrl: 'https://store.example.test/douyin/fzgh',
            importTemplate: '抖音店铺订单模板',
            salesReportScope: '抖音店铺销售报表',
            settlementEntity: '抖音',
            status: '启用'
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(shopFixture.id, shopFixture.channel, shopFixture.platform, shopFixture.shop, shopFixture.status, JSON.stringify(shopFixture));
        const first = await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({
            channel: 'douyin_shop',
            shopCode: 'SHOP-DOUYIN',
            salesUnitCode: fixture.salesUnitCode,
            quotePrice: 128,
            floorPrice: 99,
            effectiveFrom: '2026-06-02',
            ownerUser: '系统管理员'
        })
            .expect(201);
        await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({
            shopCode: 'SHOP-DOUYIN',
            salesUnitCode: fixture.salesUnitCode,
            quotePrice: 138,
            floorPrice: 99,
            effectiveFrom: '2026-06-03',
            ownerUser: '系统管理员'
        })
            .expect(201);
        const quotes = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${token}`).expect(200);
        const quoteRows = quotes.body.data.filter((row: {
            salesUnitCode: string;
            channel: string;
        }) => row.salesUnitCode === fixture.salesUnitCode && row.channel === 'douyin_shop');
        expect(quoteRows.filter((row: {
            quoteStatus: string;
        }) => row.quoteStatus === 'active')).toHaveLength(1);
        expect(quoteRows.find((row: {
            id: string;
        }) => row.id === first.body.data.id)).toMatchObject({ quoteStatus: 'expired', status: '已失效' });
    });
    it('does not return field-level sensitive values to users without field permissions', async () => {
        const app = await appForTest('rbos-api-', { futureWriteApisEnabled: true });
        const admin = await adminToken(app);
        const fixture = await createProductFixture(app, admin);
        await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            channel: 'direct',
            channelLabel: '直营',
            shop: '测试客户',
            salesUnitCode: fixture.salesUnitCode,
            quotePrice: 88,
            floorPrice: 99,
            fixedFee: 12,
            commissionEstimate: 34,
            effectiveFrom: '2026-06-02',
            ownerUser: '系统管理员'
        })
            .expect(201);
        await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${admin}`)
            .send({ expenseDate: '2026-06-03', category: '平台服务费', amount: 1200, settlementMonth: '2026-06', source: '接口测试', owner: '系统管理员' })
            .expect(201);
        await app.locals.stagingDatabase.database
            .prepare('INSERT INTO influencer_commissions (id, commission_mode, status, data_json) VALUES (?, ?, ?, ?)')
            .run('INFLUENCER-SENSITIVE-01', 'rate', '启用', JSON.stringify({ id: 'INFLUENCER-SENSITIVE-01', influencer: '测试达人', platform: '抖音', rate: 0.18, status: '启用' }));
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChain123!');
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SalesUser123!');
        // Field redaction fixture: grant page access explicitly without profit.field.view.
        await app.locals.stagingDatabase.database.prepare(
            "UPDATE roles SET permissions_json = (permissions_json::jsonb || '[\"profit.view\"]'::jsonb)::text WHERE id = 'ecommerce_manager'"
        ).run();
        const ecommerceToken = await activatedTokenFor(app, 'chenjunquan', 'Ecommerce123!');
        const salesAssistantToken = await activatedTokenFor(app, 'wangjiaojiao', 'Assistant123!');
        const supplyProduct = await request(app).get(`/api/products/${fixture.productId}`).set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(Object.keys(supplyProduct.body.data.costVersions[0].snapshot).length).toBeGreaterThan(0);
        expect(supplyProduct.body.data.priceVersions[0].snapshot).toEqual({});
        const supplyProjection = await request(app).get('/api/products/list-projection').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        const supplyProjectedProduct = supplyProjection.body.data.find((row: { product: { productId: string } }) => row.product.productId === fixture.productId);
        expect(Object.keys(supplyProjectedProduct.latestCostVersion.snapshot).length).toBeGreaterThan(0);
        expect(supplyProjectedProduct.latestPriceVersion.snapshot).toEqual({});
        const supplyCosts = await request(app).get(`/api/products/${fixture.productId}/cost-versions`).set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(Object.keys(supplyCosts.body.data[0].snapshot).length).toBeGreaterThan(0);
        const supplyPrices = await request(app).get(`/api/products/${fixture.productId}/price-versions`).set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(supplyPrices.body.data[0].snapshot).toEqual({});
        await request(app)
            .post(`/api/products/${fixture.productId}/cost-versions`)
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ effectiveFrom: '2026-06-04', factoryCost: 1, changeReason: '供应链不可维护测算成本' })
            .expect(403);
        const quotes = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${salesToken}`).expect(200);
        const influencerCommissions = await request(app)
            .get('/api/channel-quotes/influencer-commissions')
            .set('Authorization', `Bearer ${salesToken}`)
            .expect(200);
        const profit = await request(app).get('/api/profit-dashboard/summary').set('Authorization', `Bearer ${ecommerceToken}`).expect(200);
        const ledger = await request(app).get('/api/profit-dashboard/expense-ledger').set('Authorization', `Bearer ${ecommerceToken}`).expect(200);
        const forbiddenProfit = await request(app).get('/api/profit-dashboard/summary').set('Authorization', `Bearer ${salesAssistantToken}`).expect(403);
        expect(quotes.body.data[0]).not.toHaveProperty('quotePrice');
        expect(quotes.body.data[0]).not.toHaveProperty('floorPrice');
        expect(quotes.body.data[0]).not.toHaveProperty('fixedFee');
        expect(quotes.body.data[0]).not.toHaveProperty('commissionEstimate');
        expect(quotes.body.data[0]).not.toHaveProperty('belowFloor');
        expect(quotes.body.data[0]).not.toHaveProperty('status');
        expect(influencerCommissions.body.data[0]).not.toHaveProperty('rate');
        expect(influencerCommissions.body.data[0]).not.toHaveProperty('status');
        // 利润看板现在从真实写入派生，但敏感数值字段对无 profit.field.view 的查看者脱敏。
        expect(Object.keys(profit.body.data).length).toBeGreaterThan(0);
        expect(profit.body.data.settlementMonth).toBe('2026-06');
        expect(profit.body.data.netSales).toBeNull();
        expect(profit.body.data.channelContributionProfit).toBeNull();
        expect(profit.body.data.totalExpense).toBeNull();
        expect(ledger.body.data[0].amount).toBeNull();
        expect(forbiddenProfit.body.error.code).toBe('FORBIDDEN');
    });
    it('recursively redacts profit values through nested arrays while preserving authorized values', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        // Field redaction fixture: grant page access explicitly without profit.field.view.
        await app.locals.stagingDatabase.database.prepare(
            "UPDATE roles SET permissions_json = (permissions_json::jsonb || '[\"profit.view\"]'::jsonb)::text WHERE id = 'ecommerce_manager'"
        ).run();
        const ecommerceToken = await activatedTokenFor(app, 'chenjunquan', 'EcommerceStringRedaction123!');
        const expense = {
            id: 'EXP-STRING-REDACTION',
            expenseDate: '2026-07-10',
            category: '平台服务费',
            amount: '1200.50',
            status: '待复核',
            nested: { commissionAmount: '88.00' },
            breakdown: [{ contributionProfit: '42.00' }],
            groups: [
                [
                    {
                        label: '嵌套组',
                        amount: '1200.00',
                        children: [[{ grossProfit: '360.00' }]]
                    }
                ]
            ]
        };
        await app.locals.stagingDatabase.database
            .prepare('INSERT INTO profit_expense_ledger (id, expense_date, category, amount, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(expense.id, expense.expenseDate, expense.category, 1200.5, expense.status, JSON.stringify(expense));
        const restrictedResponse = await request(app).get('/api/profit-dashboard/expense-ledger').set('Authorization', `Bearer ${ecommerceToken}`).expect(200);
        const authorizedResponse = await request(app).get('/api/profit-dashboard/expense-ledger').set('Authorization', `Bearer ${admin}`).expect(200);
        const row = restrictedResponse.body.data.find((item: {
            id: string;
        }) => item.id === expense.id);
        const authorizedRow = authorizedResponse.body.data.find((item: {
            id: string;
        }) => item.id === expense.id);
        expect(row.amount).toBeNull();
        expect(row.nested.commissionAmount).toBeNull();
        expect(row.breakdown[0].contributionProfit).toBeNull();
        expect(row.groups[0][0]).toMatchObject({ label: '嵌套组', amount: null });
        expect(row.groups[0][0].children[0][0].grossProfit).toBeNull();
        expect(authorizedRow.groups[0][0]).toMatchObject({ label: '嵌套组', amount: '1200.00' });
        expect(authorizedRow.groups[0][0].children[0][0].grossProfit).toBe('360.00');
    });
    it('rejects roles with incomplete write-permission dependencies and lists the missing views', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const response = await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${token}`)
            .send({ role: '缺失产品查看角色', code: 'NODEP', permissions: ['product.edit'], status: '启用' })
            .expect(400);
        expect(response.body.error.code).toBe('PERMISSION_DEPENDENCY_MISSING');
        expect(response.body.error.details).toEqual([
            { permission: 'product.edit', requires: ['product.view'], missing: ['product.view'] }
        ]);
    });
    it('derives sensitiveProfit only from profit.field.view', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const withoutPermission = await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${token}`)
            .send({ role: '敏感开关不生效', code: 'SPFALSE', permissions: ['dashboard.view'], sensitiveProfit: true, status: '启用' })
            .expect(201);
        const withPermission = await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${token}`)
            .send({ role: '敏感权限唯一真值', code: 'SPTRUE', permissions: ['profit.view', 'profit.field.view'], sensitiveProfit: false, status: '启用' })
            .expect(201);
        expect(withoutPermission.body.data.sensitiveProfit).toBe(false);
        expect(withoutPermission.body.data.permissions).not.toContain('profit.field.view');
        expect(withPermission.body.data.sensitiveProfit).toBe(true);
        expect(withPermission.body.data.permissions).toContain('profit.field.view');
    });
    it('exposes only the snapshotted future-write capability', async () => {
        const disabledApp = await appForTest('rbos-capabilities-disabled-', { futureWriteApisEnabled: false });
        const enabledApp = await appForTest('rbos-capabilities-enabled-', { futureWriteApisEnabled: true });
        const disabled = await request(disabledApp).get('/api/capabilities').expect(200);
        const enabled = await request(enabledApp).get('/api/capabilities').expect(200);
        expect(disabled.body.data).toEqual({ futureWriteApis: false, integrationWrites: false });
        expect(enabled.body.data).toEqual({ futureWriteApis: true, integrationWrites: false });
        expect(JSON.stringify(enabled.body)).not.toMatch(/AUTH_SECRET|ENABLE_FUTURE_WRITE_APIS|process\.env/);
    });
    it('fails closed for every capability-controlled write when future writes are disabled', async () => {
        const app = await appForTest('rbos-future-writes-disabled-', { futureWriteApisEnabled: false });
        const token = await adminToken(app);
        const requests = [
            request(app).post('/api/sales-import/preview').set('Authorization', `Bearer ${token}`).send({ csv: 'order_no,amount\nSO-1,100' }),
            request(app).post('/api/sales-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: 'B-MISSING' }),
            request(app).post('/api/sales-orders').set('Authorization', `Bearer ${token}`).send({ orderNo: 'SO-MANUAL-1', amount: 100 }),
            request(app).post('/api/corrections').set('Authorization', `Bearer ${token}`).send({ orderNo: 'SO-1', reason: '测试' })
        ];
        for (const pending of requests) {
            const response = await pending.expect(404);
            expect(response.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
        }
    });
    it('redacts sales-unit financial rollups in the API without product field permission', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const fixture = await createProductFixture(app, admin);
        const ecommerce = await activatedTokenFor(app, 'chenjunquan', 'EcommerceSalesUnit123!');
        const visible = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${admin}`).expect(200);
        const redacted = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${ecommerce}`).expect(200);
        expect(visible.body.data.length).toBeGreaterThan(0);
        expect(redacted.body.data.length).toBe(visible.body.data.length);
        expect(redacted.body.data[0]).toEqual(expect.objectContaining({ netSales30d: null, grossProfit30d: null }));
        const productManager = await createSettledUserWithRole(app, admin, {
            role: '仅产品查看',
            code: 'POR',
            loginAccount: 'product-only-reader',
            permissions: ['product.view']
        });
        const visibleDetail = await request(app).get(`/api/products/${fixture.productId}`).set('Authorization', `Bearer ${admin}`).expect(200);
        const restrictedDetail = await request(app).get(`/api/products/${fixture.productId}`).set('Authorization', `Bearer ${productManager.token}`).expect(403);
        expect(visibleDetail.body.data.relatedSalesUnits).toHaveLength(1);
        expect(restrictedDetail.body.error.code).toBe('PRODUCT_CENTER_ROLE_REQUIRED');
    });
    it('recursively redacts legacy sales-unit cost, price, inventory value, and profit fields regardless of value type', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const fixture = await createProductFixture(app, admin);
        const ecommerce = await activatedTokenFor(app, 'chenjunquan', 'EcommerceLegacySalesUnit123!');
        const productReader = await createSettledUserWithRole(app, admin, {
            role: '销售单元关联只读',
            code: 'SURL',
            loginAccount: 'sales-unit-related-reader',
            permissions: ['product.view', 'salesUnit.view']
        });
        const database = app.locals.stagingDatabase.database;
        const stored = await database
            .prepare("SELECT id, data_json FROM sales_units WHERE sales_unit_code = 'SU-API-001'")
            .get() as {
            id: string;
            data_json: string;
        };
        const legacyRow = {
            ...(JSON.parse(stored.data_json) as Record<string, unknown>),
            estimatedBomCost: '42.50',
            offlineCost: '39.50',
            standardPrice: '159.00',
            currentCost: '12.50',
            remainingValue: '1250.00',
            legacyFinancials: {
                factoryCost: '40.00',
                versions: [
                    {
                        offlineCost: '38.00',
                        floorPrice: '99.00',
                        inventory: [{ remainingValue: '500.00', netSales30d: '88.00' }]
                    }
                ]
            }
        };
        await database.prepare('UPDATE sales_units SET data_json = ? WHERE id = ?').run(JSON.stringify(legacyRow), stored.id);
        const visible = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${admin}`).expect(200);
        const redacted = await request(app).get('/api/sales-units').set('Authorization', `Bearer ${ecommerce}`).expect(200);
        const visibleRow = visible.body.data.find((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-API-001');
        const redactedRow = redacted.body.data.find((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-API-001');
        expect(visibleRow).toMatchObject({
            estimatedBomCost: '42.50',
            offlineCost: '39.50',
            standardPrice: '159.00',
            currentCost: '12.50',
            remainingValue: '1250.00',
            legacyFinancials: { versions: [{ offlineCost: '38.00' }] }
        });
        expect(redactedRow).toMatchObject({
            estimatedBomCost: null,
            offlineCost: null,
            standardPrice: null,
            currentCost: null,
            remainingValue: null,
            legacyFinancials: {
                factoryCost: null,
                versions: [
                    {
                        offlineCost: null,
                        floorPrice: null,
                        inventory: [{ remainingValue: null, netSales30d: null }]
                    }
                ]
            }
        });
        const detail = await request(app).get(`/api/products/${fixture.productId}`).set('Authorization', `Bearer ${productReader.token}`).expect(403);
        expect(detail.body.error.code).toBe('PRODUCT_CENTER_ROLE_REQUIRED');
    });
    it('redacts sales-unit financial rollups from every write response without product field permission', async () => {
        const app = await appForTest();
        const ecommerce = await activatedTokenFor(app, 'chenjunquan', 'EcommerceSalesUnitWrites123!');
        const created = await request(app)
            .post('/api/sales-units')
            .set('Authorization', `Bearer ${ecommerce}`)
            .send({ salesUnitCode: 'SU-REDACTED-WRITES', name: '写响应脱敏商品' })
            .expect(201);
        expect(created.body.data).toEqual(expect.objectContaining({ netSales30d: null, grossProfit30d: null }));
        const database = app.locals.stagingDatabase.database;
        const stored = await database
            .prepare('SELECT data_json FROM sales_units_optional WHERE id = ?')
            .get(created.body.data.salesUnitId) as {
            data_json: string;
        };
        const legacyRow = {
            ...(JSON.parse(stored.data_json) as Record<string, unknown>),
            estimatedBomCost: '31.50',
            offlineCost: '29.50',
            standardPrice: '89.00',
            currentCost: '15.75',
            remainingValue: '315.00',
            nestedFinancials: [{ factoryCost: '30.00', offlineCost: '28.00', floorPrice: '70.00', inventory: { remainingValue: '157.50' } }]
        };
        await database
            .prepare('UPDATE sales_units_optional SET data_json = ? WHERE id = ?')
            .run(JSON.stringify(legacyRow), created.body.data.salesUnitId);
        const expectFullyRedacted = (row: Record<string, unknown>) => {
            expect(row).toMatchObject({
                netSales30d: null,
                grossProfit30d: null,
                estimatedBomCost: null,
                offlineCost: null,
                standardPrice: null,
                currentCost: null,
                remainingValue: null,
                nestedFinancials: [{ factoryCost: null, offlineCost: null, floorPrice: null, inventory: { remainingValue: null } }]
            });
        };
        const updated = await request(app)
            .patch(`/api/sales-units/${created.body.data.salesUnitId}`)
            .set('Authorization', `Bearer ${ecommerce}`)
            .send({ name: '写响应脱敏商品已更新' })
            .expect(200);
        expectFullyRedacted(updated.body.data);
        const archived = await request(app)
            .delete(`/api/sales-units/${created.body.data.salesUnitId}`)
            .set('Authorization', `Bearer ${ecommerce}`)
            .expect(200);
        expectFullyRedacted(archived.body.data);
        const hardDeleted = await request(app)
            .delete(`/api/sales-units/${created.body.data.salesUnitId}`)
            .set('Authorization', `Bearer ${ecommerce}`)
            .expect(200);
        expectFullyRedacted(hardDeleted.body.data);
    });
    it('masks sensitive financial write responses without field permissions', async () => {
        const app = await appForTest('rbos-api-', { futureWriteApisEnabled: true });
        const admin = await adminToken(app);
        await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '费用录入员', code: 'EXPONLY', permissions: ['profit.view', 'profit.expense.edit'], status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: '费用录入员', loginAccount: 'expenseonly', initialPassword: 'Expense123!', role: '费用录入员', status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '绩效录入员', code: 'PERFONLY', permissions: ['performance.view', 'performance.edit', 'commission.preview'], status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: '绩效录入员', loginAccount: 'perfonly', initialPassword: 'Perf12345!', role: '绩效录入员', status: '启用' })
            .expect(201);
        const expenseInitialToken = await tokenFor(app, 'expenseonly', 'Expense123!');
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${expenseInitialToken}`)
            .send({ currentPassword: 'Expense123!', newPassword: 'Expense456!' })
            .expect(200);
        const expenseToken = await tokenFor(app, 'expenseonly', 'Expense456!');
        const performanceInitialToken = await tokenFor(app, 'perfonly', 'Perf12345!');
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${performanceInitialToken}`)
            .send({ currentPassword: 'Perf12345!', newPassword: 'Perf67890!' })
            .expect(200);
        const performanceToken = await tokenFor(app, 'perfonly', 'Perf67890!');
        const expense = await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${expenseToken}`)
            .send({ expenseDate: '2026-06-03', category: '平台服务费', amount: 1200, settlementMonth: '2026-06', source: '接口测试', owner: '费用录入员' })
            .expect(201);
        const attribution = await request(app)
            .post('/api/performance-attributions')
            .set('Authorization', `Bearer ${performanceToken}`)
            .send({ owner: '销售A', salesAmount: 1000, ratio: 50, settlementMonth: '2026-06' })
            .expect(201);
        const commission = await request(app)
            .post('/api/commission/preview')
            .set('Authorization', `Bearer ${performanceToken}`)
            .send({ planName: '接口显式方案', baseAmount: 1000, tiers: [{ threshold: 0, rate: 0.05 }] })
            .expect(200);
        expect(expense.body.data.amount).toBeNull();
        expect(attribution.body.data.salesAmount).toBeNull();
        expect(attribution.body.data.ratio).toBeNull();
        expect(attribution.body.data.attributionAmount).toBeNull();
        expect(commission.body.data.baseAmount).toBeNull();
        expect(commission.body.data.commissionAmount).toBeNull();
    });
    it('blocks product financial writes from non-product-manager roles even when permissions were assigned', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const fixture = await createProductFixture(app, admin);
        await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '测试维护员', code: 'MAINT', permissions: ['dashboard.view', 'product.view', 'cost.edit', 'price.edit'], status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: '维护员', loginAccount: 'maintainer', initialPassword: 'Maintainer123!', role: '测试维护员', status: '启用' })
            .expect(201);
        const initial = await tokenFor(app, 'maintainer', 'Maintainer123!');
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial}`)
            .send({ currentPassword: 'Maintainer123!', newPassword: 'Maintainer456!' })
            .expect(200);
        const maintainer = await tokenFor(app, 'maintainer', 'Maintainer456!');
        const costVersion = await request(app)
            .post(`/api/products/${fixture.productId}/cost-versions`)
            .set('Authorization', `Bearer ${maintainer}`)
            .send({ effectiveFrom: '2026-06-05', teamCost: 51, changeReason: '低权限维护成本' })
            .expect(403);
        const priceVersion = await request(app)
            .post(`/api/products/${fixture.productId}/price-versions`)
            .set('Authorization', `Bearer ${maintainer}`)
            .send({ effectiveFrom: '2026-06-06', standardPrice: 168, changeReason: '低权限维护价格' })
            .expect(403);
        expect(costVersion.body.error.code).toBe('PRODUCT_CENTER_ROLE_REQUIRED');
        expect(priceVersion.body.error.code).toBe('PRODUCT_CENTER_ROLE_REQUIRED');
    });
    it('does not allow system.view-only roles to mutate users or roles', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const role = await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '系统只读员', code: 'SYSRO', permissions: ['system.view'], status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: '系统只读员', loginAccount: 'sysreadonly', initialPassword: 'Readonly123!', role: '系统只读员', status: '启用' })
            .expect(201);
        const initial = await tokenFor(app, 'sysreadonly', 'Readonly123!');
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial}`)
            .send({ currentPassword: 'Readonly123!', newPassword: 'Readonly456!' })
            .expect(200);
        const readonly = await tokenFor(app, 'sysreadonly', 'Readonly456!');
        await request(app).get('/api/users').set('Authorization', `Bearer ${readonly}`).expect(200);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${readonly}`)
            .send({ name: '不应创建', loginAccount: 'should-not-create', initialPassword: 'Blocked123!', role: '系统只读员', status: '启用' })
            .expect(403);
        await request(app)
            .patch(`/api/roles/${role.body.data.id}`)
            .set('Authorization', `Bearer ${readonly}`)
            .send({ role: '不应更新', code: 'SYSRO', permissions: ['system.view'], status: '启用' })
            .expect(403);
    });
    it('restricts audit logs to system administrators even when audit.view is assigned', async () => {
        const app = await appForTest('rbos-api-');
        const admin = await adminToken(app);
        await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '审计只读员', code: 'AUDIT', permissions: ['system.view', 'audit.view'], status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin}`)
            .send({ name: '审计只读员', loginAccount: 'auditviewer', initialPassword: 'Audit123!', role: '审计只读员', status: '启用' })
            .expect(201);
        const initial = await tokenFor(app, 'auditviewer', 'Audit123!');
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial}`)
            .send({ currentPassword: 'Audit123!', newPassword: 'Audit456!' })
            .expect(200);
        const auditViewer = await tokenFor(app, 'auditviewer', 'Audit456!');
        const blocked = await request(app).get('/api/audit-logs').set('Authorization', `Bearer ${auditViewer}`).expect(403);
        expect(blocked.body.error).toEqual(expect.objectContaining({
            code: 'ROLE_REQUIRED',
            message: '只有系统管理员可以查看操作日志。'
        }));
    });
    it('rejects locked-month writes and invalid numeric values on financial APIs', async () => {
        const app = await appForTest('rbos-api-', { futureWriteApisEnabled: true });
        const admin = await adminToken(app);
        const fixture = await createProductFixture(app, admin);
        await request(app)
            .post(`/api/products/${fixture.productId}/cost-versions`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ effectiveFrom: '2026-06-02', teamCost: -1, changeReason: '非法负数成本' })
            .expect(400);
        // Profit-rate fields are part of the price-version payload and should be
        // rejected by the route-level validator before repository writes.
        const negativeRate = await request(app)
            .post(`/api/products/${fixture.productId}/price-versions`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ effectiveFrom: '2026-06-02', floorPrice: 99, ownProfitRate: -5, changeReason: '非法负数利润率' })
            .expect(400);
        expect(negativeRate.body.error.code).toBe('INVALID_PRICE_VERSION_PAYLOAD');
        expect(negativeRate.body.error.message).not.toContain('INVALID_NUMERIC_VALUE');
        await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            channel: 'direct',
            channelLabel: '直营',
            shop: '测试客户',
            salesUnitCode: fixture.salesUnitCode,
            quotePrice: -10,
            floorPrice: 99,
            effectiveFrom: '2026-06-02',
            ownerUser: '系统管理员'
        })
            .expect(400);
        await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${admin}`)
            .send({ expenseDate: '2026-06-03', category: '平台服务费', amount: -1200, settlementMonth: '2026-06', source: '接口测试', owner: '系统管理员' })
            .expect(400);
        await seedConfirmedMonth(app, '2026-06');
        await request(app).post('/api/month-close/2026-06/lock').set('Authorization', `Bearer ${admin}`).send({}).expect(200);
        await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            channel: 'direct',
            channelLabel: '直营',
            shop: '测试客户',
            salesUnitCode: fixture.salesUnitCode,
            quotePrice: 120,
            floorPrice: 99,
            effectiveFrom: '2026-06-04',
            settlementMonth: '2026-06',
            ownerUser: '系统管理员'
        })
            .expect(409);
        await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${admin}`)
            .send({ expenseDate: '2026-06-04', category: '平台服务费', amount: 1200, settlementMonth: '2026-06', source: '接口测试', owner: '系统管理员' })
            .expect(409);
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            cutoffDate: '2026-06-04',
            rows: [
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: fixture.productId,
                    productName: '接口测试产品',
                    pieceQuantity: 10,
                    boxQuantity: 1
                }
            ]
        })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        });
    });
    it('derives lock months from date-scoped write fields and rejects mismatched explicit settlement months', async () => {
        const app = await appForTest('rbos-api-', { futureWriteApisEnabled: true });
        const admin = await adminToken(app);
        const fixture = await createProductFixture(app, admin);
        await seedConfirmedMonth(app, '2026-07');
        await request(app).post('/api/month-close/2026-07/lock').set('Authorization', `Bearer ${admin}`).send({}).expect(200);
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            cutoffDate: '2026-07-16',
            rows: [
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: fixture.productId,
                    productName: '接口测试产品',
                    pieceQuantity: 10,
                    boxQuantity: 1
                }
            ]
        })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        });
        await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            channel: 'direct',
            channelLabel: '直营',
            shop: '测试客户',
            salesUnitCode: fixture.salesUnitCode,
            quotePrice: 120,
            floorPrice: 99,
            effectiveFrom: '2026-07-15',
            settlementMonth: '2026-06',
            ownerUser: '系统管理员'
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_MISMATCH');
        });
        await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${admin}`)
            .send({ expenseDate: '2026-07-15', category: '平台服务费', amount: 1200, settlementMonth: '2026-06', source: '接口测试', owner: '系统管理员' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_MISMATCH');
        });
        await request(app)
            .post('/api/inventory/snapshots/confirm')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            cutoffDate: '2026-07-15',
            settlementMonth: '2026-06',
            rows: [
                {
                    warehouseId: 'WH-AH-CZ',
                    warehouseName: '安徽滁州润佳',
                    productId: fixture.productId,
                    productName: '接口测试产品',
                    pieceQuantity: 10,
                    boxQuantity: 1
                }
            ]
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_MISMATCH');
        });
        await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${admin}`)
            .send({ expenseDate: '2026-08-03', category: '平台服务费', amount: 1200, source: '接口测试', owner: '系统管理员' })
            .expect(201)
            .expect((response) => {
            expect(response.body.data.settlementMonth).toBe('2026-08');
        });
    });
    it('preserves existing product data during startup while bootstrapping auth data', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-existing-data-'));
        dirs.push(dir);
        const dbPath = join(dir, 'staging.sqlite');
        const database = openStagingDatabase(await testDatabaseUrl(dbPath));
        await runMigrations(database);
        await database.database
            .prepare(`INSERT INTO products (product_id, product_code, product_name, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('P-10293', 'WCG-PRO-01', '无线充电器 Pro', '启用', JSON.stringify({
            productId: 'P-10293',
            productCode: 'WCG-PRO-01',
            productName: '无线充电器 Pro',
            productOwner: 'U-PM-02 / 林岚',
            status: '启用'
        }));
        await database.database
            .prepare(`INSERT INTO products (product_id, product_code, product_name, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('P-OLD-PROD', 'FZ-RTD-PROD-001', '鹰嘴豆奶', '启用', JSON.stringify({
            productId: 'P-OLD-PROD',
            productCode: 'FZ-RTD-PROD-001',
            productName: '鹰嘴豆奶',
            productOwner: 'U-PRODUCT-01 / 蔡燕',
            status: '启用'
        }));
        await database.database
            .prepare(`INSERT INTO product_catalog_options (id, kind, name, code, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run('BR-FZ', 'brands', '馥植 Fiteaze', 'FZ', '启用', JSON.stringify({ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-02 / 林岚', status: '启用' }));
        await database.database
            .prepare(`INSERT INTO product_cost_versions (id, product_id, version_no, status, effective_from, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run('COST-WCG-OLD', 'P-10293', 'v1', '已失效', '2026-01-01', JSON.stringify({ id: 'COST-WCG-OLD', productId: 'P-10293' }));
        await database.database
            .prepare(`INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('SU-WCG-OLD', 'P-10293', 'WCG-PRO-01-SU', '启用', JSON.stringify({ salesUnitId: 'SU-WCG-OLD', productId: 'P-10293', owner: 'U-PM-02 / 林岚', status: '启用' }));
        await database.database
            .prepare(`INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('SUC-WCG-OLD', 'SU-WCG-OLD', 'P-10293', 1, JSON.stringify({ productId: 'P-10293', quantity: 1 }));
        await database.close();
        const repairedApp = await createApp({ databaseUrl: database.databaseUrl });
        await seedDefaultTestUsers(repairedApp.locals.stagingDatabase);
        apps.push(repairedApp);
        const token = (await request(repairedApp).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
        const products = await request(repairedApp).get('/api/products').set('Authorization', `Bearer ${token}`).expect(200);
        const catalog = await request(repairedApp).get('/api/product-catalog/options').set('Authorization', `Bearer ${token}`).expect(200);
        const payload = JSON.stringify({ products: products.body.data, catalog: catalog.body.data });
        expect(payload).toContain('U-PRODUCT-01 / 蔡燕');
        expect(products.body.data.some((row: {
            productId: string;
        }) => row.productId === 'P-10293')).toBe(true);
        expect(products.body.data.some((row: {
            productId: string;
        }) => row.productId === 'P-OLD-PROD')).toBe(true);
        expect(products.body.data.some((row: {
            productId: string;
        }) => row.productId === 'P-LEGACY-RETIRED')).toBe(false);
        expect(products.body.data.find((row: {
            productId: string;
        }) => row.productId === 'P-10293')?.productOwner).toBe('U-PM-02 / 林岚');
        expect(catalog.body.data.owners.map((owner: {
            label: string;
        }) => owner.label)).toEqual(['U-PM-01 / 蔡燕']);
    });
    it('persists manageable users and roles', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const roles = await request(app).get('/api/roles').set('Authorization', `Bearer ${token}`).expect(200);
        const roleCodes = Object.fromEntries(roles.body.data.map((role: {
            id: string;
            code?: string;
        }) => [role.id, role.code]));
        const createdRole = await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${token}`)
            .send({ role: '测试角色', code: 'QA', sensitiveProfit: false, status: '启用' })
            .expect(201);
        const updatedRole = await request(app)
            .patch(`/api/roles/${createdRole.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ role: '测试角色更新', code: 'OPS', sensitiveProfit: true, status: '启用' })
            .expect(200);
        const createdUser = await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '周舟', loginAccount: 'zhouzhou', initialPassword: 'Demo123!', role: '测试角色更新', status: '启用' })
            .expect(201);
        const updatedUser = await request(app)
            .patch(`/api/users/${createdUser.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '周舟A', loginAccount: 'zhouzhou', initialPassword: 'NewDemo123!', role: '测试角色更新', status: '启用' })
            .expect(200);
        const createdUserLogin = await request(app).post('/api/auth/login').send({ loginAccount: 'zhouzhou', password: 'NewDemo123!' }).expect(200);
        const users = await request(app).get('/api/users').set('Authorization', `Bearer ${token}`).expect(200);
        await request(app).delete(`/api/users/${createdUser.body.data.id}`).set('Authorization', `Bearer ${token}`).expect(200);
        await request(app).delete(`/api/roles/${createdRole.body.data.id}`).set('Authorization', `Bearer ${token}`).expect(200);
        const rolesAfterDelete = await request(app).get('/api/roles').set('Authorization', `Bearer ${token}`).expect(200);
        expect(roleCodes).toMatchObject({
            product_manager: 'PM',
            ecommerce_manager: 'ECM',
            sales: 'SALES',
            sales_assistant: 'SA',
            marketing_manager: 'MKT',
            supply_chain: 'SCM',
            system_admin: 'ADMIN',
            supervisor: 'SUP',
            finance: 'FIN'
        });
        expect(roles.body.data.some((role: {
            id: string;
        }) => role.id === 'finance')).toBe(true);
        expect(roles.body.data.some((role: {
            id: string;
            role: string;
        }) => role.id === 'retail_director' || role.role === '零售总监')).toBe(false);
        expect(roles.body.data.some((role: {
            id: string;
            role: string;
        }) => role.id === 'supervisor' && role.role === '主管')).toBe(true);
        expect(users.body.data.map((user: {
            id: string;
        }) => user.id).sort()).toEqual([
            'U-ADMIN-01',
            'U-ECM-01',
            'U-FIN-01',
            'U-MKT-01',
            'U-PM-01',
            'U-SA-01',
            'U-SALES-01',
            'U-SCM-01',
            'U-SCM-02',
            'U-SUP-01',
            createdUser.body.data.id
        ].sort());
        expect(JSON.stringify(users.body.data)).not.toMatch(/U-(ECOMMERCE|ASSISTANT|MARKETING|SUPPLY|SUPERVISOR|FINANCE|PRODUCT)-/);
        expect(updatedRole.body.data.role).toBe('测试角色更新');
        expect(updatedRole.body.data.code).toBe('OPS');
        expect(createdUser.body.data.id).toBe('U-OPS-01');
        expect(createdUser.body.data.loginAccount).toBe('zhouzhou');
        expect(createdUser.body.data.passwordSet).toBe(true);
        expect(createdUser.body.data.passwordResetRequired).toBe(true);
        expect(updatedUser.body.data.name).toBe('周舟A');
        expect(updatedUser.body.data.passwordSet).toBe(true);
        expect(createdUserLogin.body.data.user.name).toBe('周舟A');
        expect(users.body.data.some((user: {
            name: string;
        }) => user.name === '周舟A')).toBe(true);
        expect(users.body.data.some((user: {
            id: string;
            name: string;
        }) => user.id === 'U-PM-01' && user.name === '蔡燕')).toBe(true);
        expect(rolesAfterDelete.body.data.some((role: {
            id: string;
        }) => role.id === createdRole.body.data.id)).toBe(false);
    });
    it('persists role visible pages and exposes them on roles and auth user payloads', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const createdRole = await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${token}`)
            .send({ role: '页面受限角色', code: 'VIS', permissions: ['dashboard.view', 'system.view'], status: '启用' })
            .expect(201);
        expect(createdRole.body.data.visiblePages).toBeNull();
        await request(app)
            .patch(`/api/roles/${createdRole.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ visiblePages: ['workbench.workbench', 'system.system-roles', 'workbench.workbench'] })
            .expect(200);
        await request(app)
            .post('/api/users')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: '页面受限用户', loginAccount: 'visiblepages', initialPassword: 'Visible123!', role: '页面受限角色', status: '启用' })
            .expect(201);
        const roles = await request(app).get('/api/roles').set('Authorization', `Bearer ${token}`).expect(200);
        const role = roles.body.data.find((row: {
            id: string;
        }) => row.id === createdRole.body.data.id);
        const userToken = await tokenFor(app, 'visiblepages', 'Visible123!');
        const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${userToken}`).expect(200);
        expect(role.visiblePages).toEqual(['workbench.workbench', 'system.system-roles']);
        expect(me.body.data.visiblePages).toEqual(['workbench.workbench', 'system.system-roles']);
    });
    it('suppresses page-mapped product permissions and keeps shared permissions when any mapped page is visible', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const user = await createSettledUserWithRole(app, admin, {
            role: '产品页面抑制员',
            code: 'VPPROD',
            loginAccount: 'visible-product-denied',
            permissions: ['product.view', 'product.field.view', 'salesUnit.view'],
            visiblePages: ['workbench.workbench']
        });
        const denied = await request(app).get('/api/products').set('Authorization', `Bearer ${user.token}`).expect(403);
        expect(denied.body.error.code).toBe('PRODUCT_CENTER_ROLE_REQUIRED');
        const suppressedMe = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${user.token}`).expect(200);
        expect(suppressedMe.body.data.permissions).not.toContain('product.view');
        expect(suppressedMe.body.data.permissions).not.toContain('product.field.view');
        expect(suppressedMe.body.data.permissions.every((permission: string) => ['product.view', 'product.field.view', 'salesUnit.view'].includes(permission))).toBe(true);
        await request(app)
            .patch(`/api/roles/${user.roleId}`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ visiblePages: ['goods.sales-units'] })
            .expect(200);
        const allowed = await request(app).get('/api/products').set('Authorization', `Bearer ${user.token}`).expect(403);
        expect(allowed.body.error.code).toBe('PRODUCT_CENTER_ROLE_REQUIRED');
        const sharedMe = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${user.token}`).expect(200);
        expect(sharedMe.body.data.permissions).toContain('product.view');
        expect(sharedMe.body.data.permissions).toContain('salesUnit.view');
        expect(sharedMe.body.data.permissions).not.toContain('product.field.view');
    });
    it('does not suppress assigned permissions when visiblePages is null', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const user = await createSettledUserWithRole(app, admin, {
            role: '页面兼容产品员',
            code: 'VPNUL',
            loginAccount: 'visible-null-product',
            permissions: ['product.view', 'product.field.view'],
            visiblePages: null
        });
        await request(app).get('/api/products').set('Authorization', `Bearer ${user.token}`).expect(403);
        const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${user.token}`).expect(200);
        expect(me.body.data.permissions).toEqual(['product.view', 'product.field.view']);
    });
    it('suppresses role.manage when its page scope is empty', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const targetRole = await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '被编辑角色', code: 'VPTGT', permissions: ['dashboard.view'], status: '启用' })
            .expect(201);
        const manager = await createSettledUserWithRole(app, admin, {
            role: '页面清空角色管理员',
            code: 'VPRM',
            loginAccount: 'visible-role-manager',
            permissions: ['dashboard.view', 'system.view', 'role.manage'],
            visiblePages: []
        });
        const blocked = await request(app)
            .patch(`/api/roles/${targetRole.body.data.id}`)
            .set('Authorization', `Bearer ${manager.token}`)
            .send({ role: '被编辑角色已更新', code: 'VPTGT', permissions: ['dashboard.view'], status: '启用' })
            .expect(403);
        expect(blocked.body.error.code).toBe('FORBIDDEN');
        const emptyTarget = await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin}`)
            .send({ role: '无页面权限角色', code: 'EMPTY', permissions: [], status: '启用' })
            .expect(201);
        const updated = await request(app)
            .patch(`/api/roles/${emptyTarget.body.data.id}`)
            .set('Authorization', `Bearer ${manager.token}`)
            .send({ role: '无页面权限角色已更新', code: 'EMPTY', permissions: [], status: '启用' })
            .expect(403);
        expect(updated.body.error.code).toBe('FORBIDDEN');
    });
    it('does not let a visible audit page assignment bypass the system administrator role gate', async () => {
        const app = await appForTest('rbos-api-');
        const admin = await adminToken(app);
        const auditViewer = await createSettledUserWithRole(app, admin, {
            role: '页面抑制审计员',
            code: 'VPAUD',
            loginAccount: 'visible-audit-viewer',
            permissions: ['audit.view', 'quote.view', 'quote.field.view'],
            visiblePages: ['system.system-audit-logs']
        });
        const blocked = await request(app).get('/api/audit-logs').set('Authorization', `Bearer ${auditViewer.token}`).expect(403);
        expect(blocked.body.error.code).toBe('ROLE_REQUIRED');
    });
    it('does not retain system.view through the outbound import page', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const user = await createSettledUserWithRole(app, admin, {
            role: '出库导入系统查看员',
            code: 'VPOISYS',
            loginAccount: 'visible-outbound-system',
            permissions: ['system.view'],
            visiblePages: ['sales.sales-data-import']
        });
        const blocked = await request(app).get('/api/users').set('Authorization', `Bearer ${user.token}`).expect(403);
        expect(blocked.body.error.code).toBe('FORBIDDEN');
    });
    it('does not retain sales.view through the outbound import page', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const user = await createSettledUserWithRole(app, admin, {
            role: '出库导入销售查看员',
            code: 'VPOISA',
            loginAccount: 'visible-outbound-sales',
            permissions: ['sales.view'],
            visiblePages: ['sales.sales-data-import']
        });
        const blocked = await request(app).get('/api/sales-orders').set('Authorization', `Bearer ${user.token}`).expect(403);
        expect(blocked.body.error.code).toBe('FORBIDDEN');
    });
    it('keeps salesData.view supporting reads for the dedicated outbound import page', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const user = await createSettledUserWithRole(app, admin, {
            role: '出库导入销售数据查看员',
            code: 'VPOISDATA',
            loginAccount: 'visible-outbound-sales-data',
            permissions: ['salesData.view'],
            visiblePages: ['sales.sales-data-import']
        });
        const shops = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${user.token}`).expect(200);
        expect(Array.isArray(shops.body.data)).toBe(true);
    });
    it('allows salesData.view batch reads but requires salesData.import for rechecks', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const viewer = await createSettledUserWithRole(app, admin, {
            role: '出库导入查看员',
            code: 'VPOIVIEW',
            loginAccount: 'visible-outbound-viewer',
            permissions: ['salesData.view'],
            visiblePages: ['sales.sales-data-import']
        });
        await request(app).get('/api/outbound-import/batches/MISSING-BATCH').set('Authorization', `Bearer ${viewer.token}`).expect(404);
        await request(app).post('/api/outbound-import/batches/MISSING-BATCH/recheck').set('Authorization', `Bearer ${viewer.token}`).expect(403);
        await request(app).get('/api/outbound-import/batches/MISSING-BATCH').set('Authorization', `Bearer ${admin}`).expect(404);
        await request(app).post('/api/outbound-import/batches/MISSING-BATCH/recheck').set('Authorization', `Bearer ${admin}`).expect(404);
    });
    it('rejects switch-user when user.manage is hidden by page visibility', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const operator = await createSettledUserWithRole(app, admin, {
            role: '页面抑制用户管理员',
            code: 'VPUSER',
            loginAccount: 'visible-user-manager',
            permissions: ['system.view', 'user.manage'],
            visiblePages: []
        });
        const blocked = await request(app)
            .post('/api/auth/switch-user')
            .set('Authorization', `Bearer ${operator.token}`)
            .send({ userId: 'U-ADMIN-01' })
            .expect(403);
        expect(blocked.body.error.code).toBe('FORBIDDEN');
    });
    it('uses the target role visiblePages when returning a switched-user session', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await createSettledUserWithRole(app, admin, {
            role: '页面抑制模拟目标',
            code: 'VPSIM',
            loginAccount: 'visible-switch-target',
            permissions: ['product.view'],
            visiblePages: []
        });
        const users = await request(app).get('/api/users').set('Authorization', `Bearer ${admin}`).expect(200);
        const target = users.body.data.find((user: {
            loginAccount?: string;
        }) => user.loginAccount === 'visible-switch-target');
        expect(target).toBeTruthy();
        const switched = await request(app)
            .post('/api/auth/switch-user')
            .set('Authorization', `Bearer ${admin}`)
            .send({ userId: target.id })
            .expect(200);
        expect(switched.body.data.user.permissions).not.toContain('product.view');
        await request(app).get('/api/products').set('Authorization', `Bearer ${switched.body.data.token}`).expect(403);
    });
    it('rejects invalid role visible page payloads', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const createdRole = await request(app)
            .post('/api/roles')
            .set('Authorization', `Bearer ${token}`)
            .send({ role: '页面校验角色', code: 'VPV', permissions: ['dashboard.view'], status: '启用' })
            .expect(201);
        await request(app)
            .patch(`/api/roles/${createdRole.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ visiblePages: ['workbench.workbench', 123] })
            .expect(400);
        await request(app)
            .patch(`/api/roles/${createdRole.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ visiblePages: ['bad-key'] })
            .expect(400);
        await request(app)
            .patch(`/api/roles/${createdRole.body.data.id}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ visiblePages: Array.from({ length: 201 }, (_, index) => `workbench.page-${index}`) })
            .expect(400);
    });
    it('serves channel quote and profit dashboard endpoints from real writes', async () => {
        const app = await appForTest('rbos-api-', { futureWriteApisEnabled: true });
        const token = await adminToken(app);
        const quotes = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${token}`).expect(200);
        const summary = await request(app).get('/api/profit-dashboard/summary').set('Authorization', `Bearer ${token}`).expect(200);
        const contribution = await request(app).get('/api/profit-dashboard/channel-contribution').set('Authorization', `Bearer ${token}`).expect(200);
        const influencers = await request(app).get('/api/profit-dashboard/influencers').set('Authorization', `Bearer ${token}`).expect(200);
        const ledger = await request(app).get('/api/profit-dashboard/expense-ledger').set('Authorization', `Bearer ${token}`).expect(200);
        expect(quotes.body.data).toEqual([]);
        expect(summary.body.data).toEqual({});
        expect(contribution.body.data).toEqual([]);
        expect(influencers.body.data).toEqual([]);
        expect(ledger.body.data).toEqual([]);
        await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({ channel: 'direct', channelLabel: '直营', shop: '测试客户', salesUnitCode: 'SU-BLANK-001', quotePrice: '', floorPrice: '' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_QUOTE_PAYLOAD');
        });
        await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({
            channel: 'direct',
            channelLabel: '直营',
            shop: '测试客户',
            salesUnitCode: 'SU-BLANK-001',
            quotePrice: 120,
            floorPrice: 99,
            commissionRate: 'not-a-number',
            fixedFee: 'not-a-number',
            commissionEstimate: 'not-a-number',
            effectiveFrom: '2026-06-02'
        })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_QUOTE_PAYLOAD');
        });
        const quotesAfterMalformedCommission = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${token}`).expect(200);
        expect(quotesAfterMalformedCommission.body.data).toEqual([]);
        const quote = await request(app)
            .post('/api/channel-quotes')
            .set('Authorization', `Bearer ${token}`)
            .send({
            channel: 'direct',
            channelLabel: '直营',
            shop: '测试客户',
            salesUnitCode: 'SU-MANUAL-001',
            quotePrice: 120,
            floorPrice: 99,
            effectiveFrom: '2026-06-02'
        })
            .expect(201);
        await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${token}`)
            .send({ expenseDate: '2026-06-03', category: '平台服务费', amount: '', settlementMonth: '2026-06', source: '接口测试', owner: '系统管理员' })
            .expect(400)
            .expect((response) => {
            expect(response.body.error.code).toBe('INVALID_EXPENSE_PAYLOAD');
        });
        const expense = await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${token}`)
            .send({ expenseDate: '2026-06-03', category: '平台服务费', amount: 1200, settlementMonth: '2026-06', source: '接口测试', owner: '系统管理员' })
            .expect(201);
        await request(app)
            .post('/api/profit-dashboard/expense-ledger')
            .set('Authorization', `Bearer ${token}`)
            .send({ expenseDate: '2026-06-04', category: '达人合作费用', channel: 'direct', amount: 300, settlementMonth: '2026-06', source: '达人A', owner: '系统管理员' })
            .expect(201);
        const attribution = await request(app)
            .post('/api/performance-attributions')
            .set('Authorization', `Bearer ${token}`)
            .send({ owner: '销售A', role: '销售', salesAmount: 1000, ratio: 50, settlementMonth: '2026-06' })
            .expect(201);
        const quotesAfterWrite = await request(app).get('/api/channel-quotes').set('Authorization', `Bearer ${token}`).expect(200);
        const ledgerAfterWrite = await request(app).get('/api/profit-dashboard/expense-ledger').set('Authorization', `Bearer ${token}`).expect(200);
        const summaryAfterWrite = await request(app).get('/api/profit-dashboard/summary').set('Authorization', `Bearer ${token}`).expect(200);
        const contributionAfterWrite = await request(app).get('/api/profit-dashboard/channel-contribution').set('Authorization', `Bearer ${token}`).expect(200);
        const influencersAfterWrite = await request(app).get('/api/profit-dashboard/influencers').set('Authorization', `Bearer ${token}`).expect(200);
        const salesUnitsAfterWrite = await request(app).get('/api/profit-dashboard/sales-units').set('Authorization', `Bearer ${token}`).expect(200);
        expect(quotesAfterWrite.body.data.some((row: {
            id: string;
        }) => row.id === quote.body.data.id)).toBe(true);
        expect(ledgerAfterWrite.body.data.some((row: {
            id: string;
            amount: number;
        }) => row.id === expense.body.data.id && row.amount === 1200)).toBe(true);
        expect(attribution.body.data.attributionAmount).toBe(500);
        // 看板聚合来自真实写入：净销售来自报价，费用来自费用台账。
        expect(summaryAfterWrite.body.data.netSales).toBe(120);
        expect(summaryAfterWrite.body.data.salesAmount).toBe(120);
        expect(summaryAfterWrite.body.data.totalExpense).toBe(1500);
        expect(summaryAfterWrite.body.data.channelContributionProfit).toBe(-1380);
        expect(summaryAfterWrite.body.data.settlementMonth).toBe('2026-06');
        const directRow = contributionAfterWrite.body.data.find((row: {
            channel: string;
        }) => row.channel === 'direct');
        const unattributedRow = contributionAfterWrite.body.data.find((row: {
            channel: string;
        }) => row.channel === '未归属');
        expect(directRow).toBeTruthy();
        expect(directRow.netSales).toBe(120);
        expect(directRow.influencerCommission).toBe(300);
        expect(directRow.channelContributionProfit).toBe(-180);
        expect(unattributedRow.platformCommission).toBe(1200);
        const expenseInfluencerRow = influencersAfterWrite.body.data.find((row: {
            influencer: string;
        }) => row.influencer === '达人A');
        const attributionInfluencerRow = influencersAfterWrite.body.data.find((row: {
            id: string;
        }) => row.id === attribution.body.data.id);
        expect(influencersAfterWrite.body.data).toHaveLength(2);
        expect(expenseInfluencerRow).toMatchObject({
            influencer: '达人A',
            channel: 'direct',
            influencerCommission: 300,
            netSales: 120,
            contributionProfit: -180
        });
        expect(attributionInfluencerRow).toMatchObject({
            id: attribution.body.data.id,
            influencer: '销售A',
            channel: '业绩归因',
            campaign: '销售',
            salesAmount: 1000,
            attributionAmount: 500,
            contributionProfit: 500
        });
        const salesUnitRow = salesUnitsAfterWrite.body.data.find((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-MANUAL-001');
        expect(salesUnitRow).toBeTruthy();
        expect(salesUnitRow.netSales).toBe(120);
        expect(salesUnitRow.quantity).toBe(1);
        // Field redaction fixture: grant page access explicitly without profit.field.view.
        await app.locals.stagingDatabase.database.prepare(
            "UPDATE roles SET permissions_json = (permissions_json::jsonb || '[\"profit.view\"]'::jsonb)::text WHERE id = 'ecommerce_manager'"
        ).run();
        const ecommerceToken = await activatedTokenFor(app, 'chenjunquan', 'EcommerceProfit123!');
        const financeToken = await activatedTokenFor(app, 'tina', 'FinanceProfit123!');
        const redactedSummary = await request(app).get('/api/profit-dashboard/summary').set('Authorization', `Bearer ${ecommerceToken}`).expect(200);
        const redactedContribution = await request(app).get('/api/profit-dashboard/channel-contribution').set('Authorization', `Bearer ${ecommerceToken}`).expect(200);
        const redactedInfluencers = await request(app).get('/api/profit-dashboard/influencers').set('Authorization', `Bearer ${ecommerceToken}`).expect(200);
        const redactedSalesUnits = await request(app).get('/api/profit-dashboard/sales-units').set('Authorization', `Bearer ${ecommerceToken}`).expect(200);
        const visibleSummary = await request(app).get('/api/profit-dashboard/summary').set('Authorization', `Bearer ${financeToken}`).expect(200);
        const visibleContribution = await request(app).get('/api/profit-dashboard/channel-contribution').set('Authorization', `Bearer ${financeToken}`).expect(200);
        const visibleInfluencers = await request(app).get('/api/profit-dashboard/influencers').set('Authorization', `Bearer ${financeToken}`).expect(200);
        const visibleSalesUnits = await request(app).get('/api/profit-dashboard/sales-units').set('Authorization', `Bearer ${financeToken}`).expect(200);
        expect(Object.keys(redactedSummary.body.data)).toEqual(expect.arrayContaining(['settlementMonth', 'netSales', 'totalExpense']));
        expect(redactedSummary.body.data.settlementMonth).toBe('2026-06');
        expect(redactedSummary.body.data.netSales).toBeNull();
        expect(redactedSummary.body.data.totalExpense).toBeNull();
        expect(redactedSummary.body.data.channelContributionProfit).toBeNull();
        expect(visibleSummary.body.data.netSales).toBe(120);
        expect(visibleSummary.body.data.totalExpense).toBe(1500);
        expect(visibleSummary.body.data.channelContributionProfit).toBe(-1380);
        const redactedDirectRow = redactedContribution.body.data.find((row: {
            channel: string;
        }) => row.channel === 'direct');
        const visibleDirectRow = visibleContribution.body.data.find((row: {
            channel: string;
        }) => row.channel === 'direct');
        expect(redactedContribution.body.data.length).toBeGreaterThan(0);
        expect(redactedDirectRow).toMatchObject({
            channel: 'direct',
            netSales: null,
            influencerCommission: null,
            channelContributionProfit: null
        });
        expect(visibleDirectRow).toMatchObject({
            channel: 'direct',
            netSales: 120,
            influencerCommission: 300,
            channelContributionProfit: -180
        });
        const redactedExpenseInfluencerRow = redactedInfluencers.body.data.find((row: {
            influencer: string;
        }) => row.influencer === '达人A');
        const redactedAttributionInfluencerRow = redactedInfluencers.body.data.find((row: {
            id: string;
        }) => row.id === attribution.body.data.id);
        const visibleExpenseInfluencerRow = visibleInfluencers.body.data.find((row: {
            influencer: string;
        }) => row.influencer === '达人A');
        const visibleAttributionInfluencerRow = visibleInfluencers.body.data.find((row: {
            id: string;
        }) => row.id === attribution.body.data.id);
        expect(redactedInfluencers.body.data).toHaveLength(2);
        expect(redactedExpenseInfluencerRow).toMatchObject({
            influencer: '达人A',
            channel: 'direct',
            netSales: null,
            influencerCommission: null,
            contributionProfit: null
        });
        expect(redactedAttributionInfluencerRow).toMatchObject({
            id: attribution.body.data.id,
            influencer: '销售A',
            channel: '业绩归因',
            salesAmount: null,
            attributionAmount: null,
            contributionProfit: null
        });
        expect(visibleExpenseInfluencerRow).toMatchObject({
            influencer: '达人A',
            channel: 'direct',
            netSales: 120,
            influencerCommission: 300,
            contributionProfit: -180
        });
        expect(visibleAttributionInfluencerRow).toMatchObject({
            id: attribution.body.data.id,
            influencer: '销售A',
            channel: '业绩归因',
            salesAmount: 1000,
            attributionAmount: 500,
            contributionProfit: 500
        });
        const redactedSalesUnitRow = redactedSalesUnits.body.data.find((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-MANUAL-001');
        const visibleSalesUnitRow = visibleSalesUnits.body.data.find((row: {
            salesUnitCode: string;
        }) => row.salesUnitCode === 'SU-MANUAL-001');
        expect(redactedSalesUnits.body.data.length).toBeGreaterThan(0);
        expect(redactedSalesUnitRow).toMatchObject({ salesUnitCode: 'SU-MANUAL-001', quantity: 1, netSales: null, contributionProfit: null });
        expect(visibleSalesUnitRow).toMatchObject({ salesUnitCode: 'SU-MANUAL-001', quantity: 1, netSales: 120, contributionProfit: 120 });
    });
    it('serves current user, roles, and permissions for an authenticated admin', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const user = await request(app).get('/api/users/me').set('Authorization', `Bearer ${token}`).expect(200);
        const roles = await request(app).get('/api/roles').set('Authorization', `Bearer ${token}`).expect(200);
        const permissions = await request(app).get('/api/permissions').set('Authorization', `Bearer ${token}`).expect(200);
        expect(user.body.data.roleId).toBe('system_admin');
        expect(roles.body.data.some((role: {
            id: string;
        }) => role.id === 'finance')).toBe(true);
        expect(permissions.body.data).toContainEqual(expect.objectContaining({
            id: 'profit.field.view',
            label: '利润敏感字段查看',
            description: expect.stringContaining('缺少时相应字段显示为脱敏'),
            pages: ['workbench.profit-dashboard', 'workbench.performance']
        }));
        expect(permissions.body.meta.permissionPageMap['profit.field.view']).toEqual(['workbench.profit-dashboard', 'workbench.performance']);
        expect(permissions.body.meta.permissionPageMap['sales.import']).toEqual([]);
        expect(permissions.body.data.find((permission: {
            id: string;
        }) => permission.id === 'sales.import')).toEqual(expect.objectContaining({
            label: '销售导入入账(页面未开放)',
            description: expect.any(String),
            pages: [],
            dependencies: ['sales.view']
        }));
        expect(permissions.body.data.find((permission: {
            id: string;
        }) => permission.id === 'product.edit')).toEqual(expect.objectContaining({ dependencies: ['product.view'] }));
        expect(permissions.body.data.find((permission: {
            id: string;
        }) => permission.id === 'platformShop.manage')).toEqual(expect.objectContaining({ dependencies: [] }));
    });
    it('maps PostgreSQL unique violations for shop and warehouse codes to 409 responses', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'PG-DUP-SHOP', shop: 'PG 重复编码店铺 A', shopType: 'self_operated', category: '自营', platform: '手工渠道', channel: 'manual' })
            .expect(201);
        const duplicateShop = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'PG-DUP-SHOP', shop: 'PG 重复编码店铺 B', shopType: 'self_operated', category: '自营', platform: '手工渠道', channel: 'manual' })
            .expect(409);
        expect(duplicateShop.body.error.code).toBe('PLATFORM_SHOP_DUPLICATE');

        const duplicateWarehouse = await request(app)
            .post('/api/inventory/warehouses')
            .set('Authorization', `Bearer ${token}`)
            .send({ code: 'AH-CZ', name: '不同名称但重复编码仓库', status: '启用' })
            .expect(409);
        expect(duplicateWarehouse.body.error.code).toBe('WAREHOUSE_CODE_DUPLICATE');
    });
    it('returns an error envelope for missing resources', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const response = await request(app).get('/api/products/NOPE').set('Authorization', `Bearer ${token}`).expect(404);
        expect(response.body.error.code).toBe('NOT_FOUND');
    });
});
