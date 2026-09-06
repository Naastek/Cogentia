import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('sales operations release permission matrix', () => {
    type TestApp = Awaited<ReturnType<typeof createApp>>;
    const cleanups: Array<() => Promise<void>> = [];
    afterEach(async () => {
        for (const cleanup of cleanups.splice(0))
            await cleanup();
    });
    async function setup(futureWriteApisEnabled = true) {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sales-release-permissions-'));
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'uat.sqlite')), futureWriteApisEnabled });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        cleanups.push(async () => {
            await app.locals.stagingDatabase.close();
            rmSync(dir, { recursive: true, force: true });
        });
        return app;
    }
    async function tokenFor(app: TestApp, loginAccount: string, password: string, nextPassword?: string) {
        const initial = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
        if (!nextPassword)
            return initial.body.data.token as string;
        await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initial.body.data.token as string}`)
            .send({ currentPassword: password, newPassword: nextPassword }).expect(200);
        const active = await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200);
        return active.body.data.token as string;
    }
    async function provisionViewer(app: TestApp, admin: string, visiblePages?: string[]) {
        const roles = (await request(app).get('/api/roles').set('Authorization', `Bearer ${admin}`).expect(200)).body.data as Array<{
            id: string;
            permissions: string[];
        }>;
        const role = roles.find((candidate) => candidate.id === 'sales');
        if (!role)
            throw new Error('sales role missing');
        await request(app).patch('/api/roles/sales').set('Authorization', `Bearer ${admin}`).send({
            permissions: Array.from(new Set([...role.permissions, 'salesData.view'])),
            ...(visiblePages ? { visiblePages } : {})
        }).expect(200);
        return await tokenFor(app, 'chenbinghong', 'Demo123!', 'SalesViewer123!');
    }
    it('provisions read access only through audited role-management actions', async () => {
        const app = await setup();
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const roles = (await request(app).get('/api/roles').set('Authorization', `Bearer ${admin}`).expect(200)).body.data as Array<Record<string, unknown>>;
        const targets = roles.filter((role) => role.id !== 'system_admin');
        for (const role of targets) {
            const permissions = Array.from(new Set([...(role.permissions as string[]), 'salesData.view']));
            await request(app).patch(`/api/roles/${String(role.id)}`).set('Authorization', `Bearer ${admin}`)
                .send({ permissions }).expect(200);
        }
        const stored = await app.locals.stagingDatabase.database
            .prepare("SELECT action, data_json FROM audit_logs WHERE action = '编辑角色'").all() as Array<{
            action: string;
            data_json: string;
        }>;
        expect(stored).toHaveLength(targets.length);
        expect(stored.every((row) => JSON.parse(row.data_json).after.permissions.includes('salesData.view'))).toBe(true);
        for (const role of targets) {
            const assigned = JSON.parse((await app.locals.stagingDatabase.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get(role.id) as {
                permissions_json: string;
            }).permissions_json) as string[];
            if (role.id === 'sales_assistant') {
                expect(assigned).toEqual(expect.arrayContaining(['salesData.import', 'salesRefund.manage', 'salesException.manage']));
                expect(assigned).not.toEqual(expect.arrayContaining(['dealerPrice.manage', 'salesRefund.approve', 'monthClose.lock']));
            }
            else if (role.id === 'finance') {
                expect(assigned).toEqual(expect.arrayContaining(['salesRefund.manage', 'salesRefund.approve', 'monthClose.lock']));
                expect(assigned).not.toEqual(expect.arrayContaining(['salesData.import', 'dealerPrice.manage']));
            }
            else {
                expect(assigned).not.toEqual(expect.arrayContaining(['salesData.import', 'dealerPrice.manage', 'salesRefund.manage', 'salesRefund.approve', 'monthClose.lock']));
            }
        }
    });
    it('lets viewer, sales assistant, and system admin read every sales-operations API after explicit provisioning', async () => {
        const app = await setup();
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const viewer = await provisionViewer(app, admin);
        const assistant = await tokenFor(app, 'wangjiaojiao', 'Demo123!', 'SalesRead123!');
        for (const token of [viewer, assistant, admin]) {
            await request(app).get('/api/sales-data/readiness').set('Authorization', `Bearer ${token}`).expect(200);
            await request(app).get('/api/sales-exceptions').set('Authorization', `Bearer ${token}`).expect(200);
            await request(app).get('/api/refund-workbench/orders').set('Authorization', `Bearer ${token}`).expect(200);
        }
    });
    it('routes each representative sales write to its default operating role', async () => {
        const app = await setup();
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const viewer = await provisionViewer(app, admin);
        const assistant = await tokenFor(app, 'wangjiaojiao', 'Demo123!', 'SalesRelease123!');
        const ecommerceManager = await tokenFor(app, 'chenjunquan', 'Demo123!', 'EcommerceRelease123!');
        const finance = await tokenFor(app, 'tina', 'Demo123!', 'FinanceRelease123!');
        const inventoryManager = await tokenFor(app, 'liuxiaoyang', 'Demo123!', 'InventoryRelease123!');
        const principals = {
            viewer,
            assistant,
            ecommerceManager,
            finance,
            inventoryManager,
            systemAdmin: admin
        };
        const cases = [
            {
                name: '店铺结算',
                invoke: (token: string) => request(app).patch('/api/platform-shops/SHOP-NOT-FOUND/settlement-type')
                    .set('Authorization', `Bearer ${token}`).send({ shopType: 'dealer' }),
                businessCode: 'NOT_FOUND',
                allowed: ['ecommerceManager', 'systemAdmin']
            },
            {
                name: '平台订单导入确认',
                invoke: (token: string) => request(app).post('/api/platform-order-import/BATCH-NOT-FOUND/confirm')
                    .set('Authorization', `Bearer ${token}`).send({}),
                businessCode: 'PLATFORM_ORDER_BATCH_NOT_FOUND',
                allowed: ['assistant', 'systemAdmin']
            },
            {
                name: '经销商价格维护',
                invoke: (token: string) => request(app).post('/api/platform-shops/SHOP-NOT-FOUND/dealer-prices')
                    .set('Authorization', `Bearer ${token}`).send({ salesUnitId: 'SU-NOT-FOUND', priceCents: 1200, effectiveFrom: '2026-07-01', reason: '去敏 UAT' }),
                businessCode: 'DEALER_PRICE_SHOP_NOT_FOUND',
                allowed: ['systemAdmin']
            },
            {
                name: '退款创建',
                invoke: (token: string) => request(app).post('/api/sales-refund-records').set('Authorization', `Bearer ${token}`).send({
                    postedOrderId: 'ORDER-NOT-FOUND', refundType: 'refund_only', handler: '去敏 UAT', notes: '权限边界',
                    lines: [{ postedSalesLineId: 'LINE-NOT-FOUND', refundAmountCents: 100, returnQuantity: 0 }]
                }),
                businessCode: 'SALES_REFUND_ORDER_NOT_FOUND',
                allowed: ['assistant', 'finance', 'systemAdmin']
            },
            {
                name: '退款提交',
                invoke: (token: string) => request(app).post('/api/sales-refund-records/REFUND-NOT-FOUND/submit')
                    .set('Authorization', `Bearer ${token}`).send({}),
                businessCode: 'SALES_REFUND_RECORD_NOT_FOUND',
                allowed: ['assistant', 'finance', 'systemAdmin']
            },
            {
                name: '退款确认',
                invoke: (token: string) => request(app).post('/api/sales-refund-records/REFUND-NOT-FOUND/confirm')
                    .set('Authorization', `Bearer ${token}`).send({ confirm: true }),
                businessCode: 'SALES_REFUND_RECORD_NOT_FOUND',
                allowed: ['assistant', 'finance', 'systemAdmin']
            },
            {
                name: '历史调整审批',
                invoke: (token: string) => request(app).post('/api/sales-refund-adjustments/ADJUSTMENT-NOT-FOUND/approve')
                    .set('Authorization', `Bearer ${token}`).send({ confirm: true, reason: '去敏 UAT 审批' }),
                businessCode: 'SALES_REFUND_ADJUSTMENT_NOT_FOUND',
                allowed: ['finance', 'systemAdmin']
            }
        ];
        for (const testCase of cases) {
            for (const [principal, token] of Object.entries(principals)) {
                const response = await testCase.invoke(token);
                if (testCase.allowed.includes(principal)) {
                    expect(response.status, `${testCase.name}: ${principal} should reach business validation`).toBe(404);
                    expect(response.body.error.code, testCase.name).toBe(testCase.businessCode);
                }
                else {
                    expect(response.status, `${testCase.name}: ${principal} should stop at RBAC`).toBe(403);
                    expect(response.body.error.code).toBe('FORBIDDEN');
                }
            }
        }
    });
    it('keeps otherwise-authorized writes behind the future capability', async () => {
        const gated = await setup(false);
        const gatedAssistant = await tokenFor(gated, 'wangjiaojiao', 'Demo123!', 'SalesReleaseGate123!');
        const blocked = await request(gated).post('/api/sales-refund-records/REFUND-NOT-FOUND/submit')
            .set('Authorization', `Bearer ${gatedAssistant}`).send({}).expect(404);
        expect(blocked.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
    });
    it('lets page visibility revoke reads without granting missing permissions', async () => {
        const app = await setup();
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const salesRole = (await request(app).get('/api/roles').set('Authorization', `Bearer ${admin}`).expect(200)).body.data
            .find((role: {
            id: string;
        }) => role.id === 'sales') as {
            permissions: string[];
        };
        await request(app).patch('/api/roles/sales').set('Authorization', `Bearer ${admin}`).send({
            permissions: [...salesRole.permissions, 'salesData.view'],
            visiblePages: []
        }).expect(200);
        const viewer = await tokenFor(app, 'chenbinghong', 'Demo123!', 'SalesViewer123!');
        await request(app).get('/api/sales-data/readiness').set('Authorization', `Bearer ${viewer}`).expect(403);
        const roleRow = await app.locals.stagingDatabase.database.prepare("SELECT permissions_json FROM roles WHERE id = 'sales'").get() as {
            permissions_json: string;
        };
        expect(JSON.parse(roleRow.permissions_json)).not.toContain('salesData.import');
    });
    it('discovers sales permissions without requiring them to be assigned to a role', async () => {
        const app = await setup();
        await app.locals.stagingDatabase.database.prepare("UPDATE roles SET permissions_json = '[]', data_json = jsonb_set(data_json, '{permissions}', '[]'::jsonb) WHERE id = 'sales_assistant'").run();
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const permissions = (await request(app).get('/api/permissions').set('Authorization', `Bearer ${admin}`).expect(200)).body.data as Array<{
            id: string;
        }>;
        expect(permissions.map((permission) => permission.id)).toEqual(expect.arrayContaining([
            'salesData.view', 'salesData.import', 'dealerPrice.manage', 'salesRefund.manage', 'salesRefund.approve', 'salesException.manage'
        ]));
        const assistant = await tokenFor(app, 'wangjiaojiao', 'Demo123!', 'NoAssignedSalesPermission123!');
        await request(app).get('/api/sales-data/readiness').set('Authorization', `Bearer ${assistant}`).expect(403);
        await request(app).post('/api/sales-refund-records/REFUND-NOT-FOUND/submit')
            .set('Authorization', `Bearer ${assistant}`).send({}).expect(403);
    });
});
