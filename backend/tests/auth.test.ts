import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from './helpers/request.js';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { signAuthToken } from '../src/auth/token.js';
import { loadConfig } from '../src/config.js';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPostgresRepositories } from '../src/db/repositories/postgresRepositories.js';
import { seedStagingDatabase } from '../src/db/seed.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('staging auth and RBAC', async () => {
    const sharedDir = mkdtempSync(join(tmpdir(), 'rbos-auth-'));
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(sharedDir, 'staging.sqlite')) });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    type TestApp = Awaited<ReturnType<typeof createApp>>;
    afterAll(async () => {
        await app.locals.stagingDatabase?.close();
        rmSync(sharedDir, { recursive: true, force: true });
    });
    async function freshApp(prefix = 'rbos-auth-case-') {
        const dir = mkdtempSync(join(tmpdir(), prefix));
        const testApp = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')) });
        await seedDefaultTestUsers(testApp.locals.stagingDatabase);
        return {
            app: testApp,
            cleanup: async () => {
                await testApp.locals.stagingDatabase?.close();
                rmSync(dir, { recursive: true, force: true });
            }
        };
    }
    async function loginWith(testApp: TestApp, loginAccount = 'junyu', password = 'Admin123321') {
        const response = await request(testApp).post('/api/auth/login').send({ loginAccount, password }).expect(200);
        return response.body.data as {
            token: string;
            user: {
                id: string;
                loginAccount: string;
                roleId: string;
                roleLabel: string;
                permissions: string[];
                passwordResetRequired?: boolean;
            };
        };
    }
    async function login(loginAccount = 'junyu', password = 'Admin123321') {
        return await loginWith(app, loginAccount, password);
    }
    async function activateSeedUser(testApp: TestApp, loginAccount: string, nextPassword: string) {
        const session = await loginWith(testApp, loginAccount, 'Demo123!');
        await request(testApp)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${session.token}`)
            .send({ currentPassword: 'Demo123!', newPassword: nextPassword })
            .expect(200);
        return await loginWith(testApp, loginAccount, nextPassword);
    }
    async function createDelegatedManager(testApp: TestApp) {
        const admin = await loginWith(testApp, 'junyu', 'Admin123321');
        const role = await request(testApp)
            .post('/api/roles')
            .set('Authorization', `Bearer ${admin.token}`)
            .send({
            id: 'delegated_manager',
            role: '受限管理员',
            code: 'DM',
            permissions: ['dashboard.view', 'system.view', 'user.manage', 'role.manage'],
            status: '启用'
        })
            .expect(201);
        const user = await request(testApp)
            .post('/api/users')
            .set('Authorization', `Bearer ${admin.token}`)
            .send({
            id: 'U-DM-01',
            name: '受限管理员',
            loginAccount: 'delegated-manager',
            initialPassword: 'DelegatedInitial123!',
            roleId: role.body.data.id,
            status: '启用'
        })
            .expect(201);
        const initial = await loginWith(testApp, 'delegated-manager', 'DelegatedInitial123!');
        await request(testApp)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial.token}`)
            .send({ currentPassword: 'DelegatedInitial123!', newPassword: 'DelegatedSettled123!' })
            .expect(200);
        return {
            admin,
            roleId: role.body.data.id as string,
            userId: user.body.data.id as string,
            manager: await loginWith(testApp, 'delegated-manager', 'DelegatedSettled123!')
        };
    }
    async function tokenVersionFor(testApp: TestApp, userId: string) {
        const row = await testApp.locals.stagingDatabase.database.prepare('SELECT data_json FROM users WHERE id = ?').get(userId) as {
            data_json: string;
        };
        return (JSON.parse(row.data_json) as {
            tokenVersion: number;
        }).tokenVersion;
    }
    it('logs in an explicit test user and resolves the current user from a signed token', async () => {
        const session = await login();
        expect(session.token).toMatch(/\./);
        expect(session.user.loginAccount).toBe('junyu');
        expect(session.user.roleLabel).toBe('系统管理员');
        expect(session.user).not.toHaveProperty('passwordHash');
        const current = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${session.token}`).expect(200);
        expect(current.body.data.loginAccount).toBe('junyu');
        expect(current.body.data.permissions).toContain('system.view');
    });
    it('rejects invalid credentials without logging password material', async () => {
        const response = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'wrong-password' }).expect(401);
        expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
        expect(JSON.stringify(response.body)).not.toContain('wrong-password');
    });
    it('does not create a default login account for a new database', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-auth-empty-'));
        const emptyApp = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')) });
        try {
            const response = await request(emptyApp).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(401);
            expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
        }
        finally {
            await emptyApp.locals.stagingDatabase?.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });
    it('requires auth and enforces role permissions on protected APIs', async () => {
        await request(app).get('/api/profit-dashboard/summary').expect(401);
        const assistant = await login('wangjiaojiao', 'Demo123!');
        await request(app).get('/api/profit-dashboard/summary').set('Authorization', `Bearer ${assistant.token}`).expect(403);
        const finance = await activateSeedUser(app, 'tina', 'FinanceNew123!');
        await request(app).get('/api/profit-dashboard/summary').set('Authorization', `Bearer ${finance.token}`).expect(200);
    });
    it('guides initial-password users to change their password after first login', async () => {
        const assistant = await login('wangjiaojiao', 'Demo123!');
        expect(assistant.user.passwordResetRequired).toBe(true);
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${assistant.token}`)
            .send({ currentPassword: 'Demo123!', newPassword: 'AssistantNew123!' })
            .expect(200);
        const updated = await login('wangjiaojiao', 'AssistantNew123!');
        expect(updated.user.passwordResetRequired).toBe(false);
    });
    it('blocks initial-password users from protected business APIs until they change password', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const session = await loginWith(caseApp, 'caiyan', 'Demo123!');
            expect(session.user.passwordResetRequired).toBe(true);
            const blocked = await request(caseApp).get('/api/products').set('Authorization', `Bearer ${session.token}`).expect(403);
            expect(blocked.body.error.code).toBe('PASSWORD_RESET_REQUIRED');
            await request(caseApp)
                .post('/api/auth/password')
                .set('Authorization', `Bearer ${session.token}`)
                .send({ currentPassword: 'Demo123!', newPassword: 'ProductNew123!' })
                .expect(200);
            const updated = await loginWith(caseApp, 'caiyan', 'ProductNew123!');
            expect(updated.user.passwordResetRequired).toBe(false);
            await request(caseApp).get('/api/products').set('Authorization', `Bearer ${updated.token}`).expect(200);
        }
        finally {
            await cleanup();
        }
    });
    it('invalidates existing tokens after password change', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const session = await loginWith(caseApp, 'caiyan', 'Demo123!');
            const changed = await request(caseApp)
                .post('/api/auth/password')
                .set('Authorization', `Bearer ${session.token}`)
                .send({ currentPassword: 'Demo123!', newPassword: 'ProductNew456!' })
                .expect(200);
            expect(changed.body.data.user).toEqual(expect.objectContaining({ id: 'U-PM-01', passwordResetRequired: false }));
            expect(changed.body.data.token).toEqual(expect.any(String));
            const oldToken = await request(caseApp).get('/api/auth/me').set('Authorization', `Bearer ${session.token}`).expect(401);
            expect(oldToken.body.error.code).toBe('UNAUTHENTICATED');
            await request(caseApp).get('/api/auth/me').set('Authorization', `Bearer ${changed.body.data.token}`).expect(200);
        }
        finally {
            await cleanup();
        }
    });
    it('treats admin password resets as temporary initial passwords and rejects direct password writes', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const directPassword = await request(caseApp)
                .patch('/api/users/U-PM-01')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ password: 'AdminSetPermanent123!' })
                .expect(400);
            expect(directPassword.body.error.code).toBe('PASSWORD_UPDATE_NOT_ALLOWED');
            const bypassReset = await request(caseApp)
                .patch('/api/users/U-PM-01')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ passwordResetRequired: false })
                .expect(400);
            expect(bypassReset.body.error.code).toBe('PASSWORD_UPDATE_NOT_ALLOWED');
            const createWithPassword = await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'U-QA-99', name: '测试用户', loginAccount: 'qa-user', roleId: 'sales_assistant', password: 'AdminSetPermanent123!' })
                .expect(400);
            expect(createWithPassword.body.error.code).toBe('PASSWORD_UPDATE_NOT_ALLOWED');
            const initialPassword = 'InitialTemp123!';
            const resetResponse = await request(caseApp)
                .patch('/api/users/U-PM-01')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ initialPassword })
                .expect(200);
            expect(resetResponse.body.data).toEqual(expect.objectContaining({ passwordSet: true, passwordResetRequired: true }));
            expect(JSON.stringify(resetResponse.body)).not.toContain(initialPassword);
            await request(caseApp).post('/api/auth/login').send({ loginAccount: 'caiyan', password: 'Demo123!' }).expect(401);
            const temporarySession = await loginWith(caseApp, 'caiyan', initialPassword);
            expect(temporarySession.user.passwordResetRequired).toBe(true);
            await request(caseApp)
                .post('/api/auth/password')
                .set('Authorization', `Bearer ${temporarySession.token}`)
                .send({ currentPassword: initialPassword, newPassword: 'PersonalPassword123!' })
                .expect(200);
            await request(caseApp).post('/api/auth/login').send({ loginAccount: 'caiyan', password: initialPassword }).expect(401);
            const permanentSession = await loginWith(caseApp, 'caiyan', 'PersonalPassword123!');
            expect(permanentSession.user.passwordResetRequired).toBe(false);
        }
        finally {
            await cleanup();
        }
    });
    it('rate limits repeated failed login attempts for the same account', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            for (let index = 0; index < 5; index += 1) {
                await request(caseApp).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'wrong-password' }).expect(401);
            }
            const response = await request(caseApp).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'wrong-password' }).expect(429);
            expect(response.body.error.code).toBe('LOGIN_RATE_LIMITED');
            expect(JSON.stringify(response.body)).not.toContain('wrong-password');
        }
        finally {
            await cleanup();
        }
    });
    it('reserves at most five concurrent password-verification slots per account', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-auth-concurrent-rate-limit-'));
        const database = openStagingDatabase(await testDatabaseUrl(join(dir, 'staging.sqlite')));
        try {
            await runMigrations(database);
            await seedStagingDatabase(database);
            await seedDefaultTestUsers(database);
            const repositories = createPostgresRepositories(database);
            const originalLookup = repositories.users.getUserByLoginAccount.bind(repositories.users);
            let lookupCount = 0;
            repositories.users.getUserByLoginAccount = async (loginAccount) => {
                lookupCount += 1;
                await new Promise((resolve) => setTimeout(resolve, 25));
                return originalLookup(loginAccount);
            };
            const caseApp = await createApp({ database, repositories });
            const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => request(caseApp)
                .post('/api/auth/login')
                .set('X-Forwarded-For', `198.51.100.${index + 1}`)
                .send({ loginAccount: 'junyu', password: 'wrong-password' })));
            expect(lookupCount).toBe(5);
            expect(responses.filter((response) => response.status === 401)).toHaveLength(5);
            expect(responses.filter((response) => response.status === 429)).toHaveLength(15);
            expect(responses.every((response) => ['INVALID_CREDENTIALS', 'LOGIN_RATE_LIMITED'].includes(response.body.error.code))).toBe(true);
        }
        finally {
            await database.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });
    it('limits rotating accounts from the same source without trusting forwarded IPs', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            expect(caseApp.get('trust proxy')).toBe(false);
            for (let index = 0; index < 50; index++) {
                await request(caseApp).post('/api/auth/login')
                    .set('X-Forwarded-For', `198.51.100.${index + 1}`)
                    .send({ loginAccount: `unknown-account-${index}`, password: 'wrong-password' }).expect(401);
            }
            const limited = await request(caseApp).post('/api/auth/login')
                .set('X-Forwarded-For', '203.0.113.1')
                .send({ loginAccount: 'another-account', password: 'wrong-password' }).expect(429);
            expect(limited.body.error.code).toBe('LOGIN_RATE_LIMITED');
        } finally {
            await cleanup();
        }
    });
    it('supports stateless logout acknowledgement', async () => {
        const session = await login();
        const renewed = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${session.token}`).expect(200);
        const renewedToken = renewed.headers['x-renewed-auth-token'];
        expect(renewedToken).toBeTruthy();
        const response = await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${session.token}`).expect(200);
        expect(response.body.data.message).toBe('已退出登录，前端已清除本地登录凭证。');
        await request(app).get('/api/auth/me').set('Authorization', `Bearer ${session.token}`).expect(401);
        await request(app).get('/api/auth/me').set('Authorization', `Bearer ${renewedToken}`).expect(401);
    });
    it('rejects exit-switch for a normal non-switched session without issuing a new token', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const session = await loginWith(caseApp, 'junyu', 'Admin123321');
            const response = await request(caseApp).post('/api/auth/exit-switch').set('Authorization', `Bearer ${session.token}`).send({}).expect(400);
            expect(response.body.error.code).toBe('NOT_IN_SWITCH');
            expect(response.body).not.toHaveProperty('data');
            expect(JSON.stringify(response.body)).not.toContain(session.token);
        }
        finally {
            await cleanup();
        }
    });
    it('lets user managers enter one settled-account simulation and requires exit before another switch', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            await activateSeedUser(caseApp, 'caiyan', 'ProductSettled123!');
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const switched = await request(caseApp)
                .post('/api/auth/switch-user')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ userId: 'U-PM-01' })
                .expect(200);
            expect(switched.body.data.token).toMatch(/\./);
            expect(switched.body.data.user).toEqual(expect.objectContaining({ id: 'U-PM-01', loginAccount: 'caiyan', canSwitchAccount: false }));
            expect(JSON.stringify(switched.body)).not.toContain('ProductSettled123!');
            const current = await request(caseApp).get('/api/auth/me').set('Authorization', `Bearer ${switched.body.data.token}`).expect(200);
            expect(current.body.data).toEqual(expect.objectContaining({ id: 'U-PM-01', loginAccount: 'caiyan', canSwitchAccount: false }));
            const blockedNestedSwitch = await request(caseApp)
                .post('/api/auth/switch-user')
                .set('Authorization', `Bearer ${switched.body.data.token}`)
                .send({ userId: 'U-ADMIN-01' })
                .expect(409);
            expect(blockedNestedSwitch.body.error.code).toBe('IMPERSONATION_EXIT_REQUIRED');
        }
        finally {
            await cleanup();
        }
    });
    it('treats switched-account sessions as read-only simulations and restores actor writes after exit', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            await activateSeedUser(caseApp, 'caiyan', 'ProductSettledForAudit123!');
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const switched = await request(caseApp)
                .post('/api/auth/switch-user')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ userId: 'U-PM-01' })
                .expect(200);
            const switchedToken = switched.body.data.token as string;
            expect(switched.body.data.user.impersonation).toEqual(expect.objectContaining({ active: true, readOnly: true, actorId: 'U-ADMIN-01', actorName: '王钧宇' }));
            const currentSimulation = await request(caseApp).get('/api/auth/me').set('Authorization', `Bearer ${switchedToken}`).expect(200);
            expect(currentSimulation.body.data.impersonation).toEqual(expect.objectContaining({ active: true, readOnly: true }));
            const blockedWrite = await request(caseApp)
                .post('/api/products')
                .set('Authorization', `Bearer ${switchedToken}`)
                .send({
                productCode: 'SWITCH-READONLY-001',
                productName: '切换账号只读产品',
                brandName: '切换账号只读品牌',
                category: '切换账号只读品类',
                specification: '标准规格',
                status: '启用'
            })
                .expect(403);
            expect(blockedWrite.body.error.code).toBe('IMPERSONATION_READ_ONLY');
            const legacySwitchedToken = signAuthToken({
                sub: 'U-PM-01',
                roleId: 'product_manager',
                tokenVersion: await tokenVersionFor(caseApp, 'U-PM-01'),
                actorSub: 'U-ADMIN-01',
                actorRoleId: 'system_admin',
                actorTokenVersion: await tokenVersionFor(caseApp, 'U-ADMIN-01')
            }, loadConfig().authSecret, 60 * 60);
            const legacyCurrent = await request(caseApp).get('/api/auth/me').set('Authorization', `Bearer ${legacySwitchedToken}`).expect(200);
            expect(legacyCurrent.body.data.impersonation).toEqual(expect.objectContaining({ active: true, readOnly: true }));
            const blockedLegacyWrite = await request(caseApp)
                .post('/api/products')
                .set('Authorization', `Bearer ${legacySwitchedToken}`)
                .send({
                productCode: 'SWITCH-LEGACY-READONLY-001',
                productName: '旧切换令牌只读产品',
                brandName: '旧切换令牌只读品牌',
                category: '旧切换令牌只读品类',
                specification: '标准规格',
                status: '启用'
            })
                .expect(403);
            expect(blockedLegacyWrite.body.error.code).toBe('IMPERSONATION_READ_ONLY');
            await request(caseApp).get('/api/products').set('Authorization', `Bearer ${switchedToken}`).expect(200);
            await request(caseApp).post('/api/auth/logout').set('Authorization', `Bearer ${switchedToken}`).send({}).expect(200);
            const switchedAgain = await request(caseApp)
                .post('/api/auth/switch-user')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ userId: 'U-PM-01' })
                .expect(200);
            const restored = await request(caseApp)
                .post('/api/auth/exit-switch')
                .set('Authorization', `Bearer ${switchedAgain.body.data.token}`)
                .send({})
                .expect(200);
            expect(restored.body.data.user).toEqual(expect.objectContaining({ id: 'U-ADMIN-01', loginAccount: 'junyu' }));
            expect(restored.body.data.user).not.toHaveProperty('impersonation');
            await request(caseApp)
                .post('/api/products')
                .set('Authorization', `Bearer ${restored.body.data.token}`)
                .send({
                productCode: 'SWITCH-RESTORED-001',
                productName: '退出模拟后可写产品',
                brandName: '退出模拟品牌',
                category: '退出模拟品类',
                specification: '标准规格',
                status: '启用'
            })
                .expect(201);
        }
        finally {
            await cleanup();
        }
    });
    it('applies the target role product-center boundary during switched-account simulation', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            await activateSeedUser(caseApp, 'liuxiaoyang', 'SupplySettledForSimulation123!');
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const product = await request(caseApp)
                .post('/api/products')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({
                productCode: 'SIM-REDACT-001',
                productName: '模拟观察脱敏产品',
                brandName: '模拟观察品牌',
                category: '模拟观察品类',
                specification: '标准规格',
                status: '启用'
            })
                .expect(201);
            await request(caseApp)
                .post(`/api/products/${product.body.data.productId}/cost-versions`)
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ effectiveFrom: '2026-07-03', estimatedBomCost: 12.5, changeReason: '模拟观察脱敏成本' })
                .expect(201);
            const switched = await request(caseApp)
                .post('/api/auth/switch-user')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ userId: 'U-SCM-01' })
                .expect(200);
            const detail = await request(caseApp)
                .get(`/api/products/${product.body.data.productId}`)
                .set('Authorization', `Bearer ${switched.body.data.token}`)
                .expect(200);
            expect(detail.body.data.costVersions[0].snapshot).toMatchObject({ estimatedBomCost: 12.5 });
            expect(detail.body.data.priceVersions).toEqual([]);
        }
        finally {
            await cleanup();
        }
    });
    it('rejects account switching without manager authority or to an initial-password user', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const assistant = await activateSeedUser(caseApp, 'wangjiaojiao', 'AssistantSettled123!');
            const blockedByPermission = await request(caseApp)
                .post('/api/auth/switch-user')
                .set('Authorization', `Bearer ${assistant.token}`)
                .send({ userId: 'U-ADMIN-01' })
                .expect(403);
            expect(blockedByPermission.body.error.code).toBe('FORBIDDEN');
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const blockedInitialPassword = await request(caseApp)
                .post('/api/auth/switch-user')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ userId: 'U-ECM-01' })
                .expect(409);
            expect(blockedInitialPassword.body.error.code).toBe('TARGET_PASSWORD_RESET_REQUIRED');
        }
        finally {
            await cleanup();
        }
    });
    it('prevents delegated role managers from granting permissions they do not own', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const { manager } = await createDelegatedManager(caseApp);
            const response = await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${manager.token}`)
                .send({ role: '越权产品角色', code: 'ESC', permissions: ['dashboard.view', 'product.view'], status: '启用' })
                .expect(403);
            expect(response.body.error.code).toBe('ROLE_PERMISSION_ESCALATION');
        }
        finally {
            await cleanup();
        }
    });
    it('rejects role id mutation before it can distort delegated authorization ceilings', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const { admin, manager } = await createDelegatedManager(caseApp);
            await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'identity_target', role: '身份校验角色', code: 'IDT', permissions: ['dashboard.view'], status: '启用' })
                .expect(201);
            const before = await caseApp.locals.stagingDatabase.database
                .prepare('SELECT id, data_json FROM roles WHERE id = ?')
                .get('identity_target');
            const response = await request(caseApp)
                .patch('/api/roles/identity_target')
                .set('Authorization', `Bearer ${manager.token}`)
                .send({ id: 'system_admin', role: '身份校验角色', permissions: ['dashboard.view'], status: '启用' })
                .expect(400);
            expect(response.body.error.code).toBe('ROLE_ID_IMMUTABLE');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT id, data_json FROM roles WHERE id = ?').get('identity_target')).toEqual(before);
            expect(JSON.parse((before as {
                data_json: string;
            }).data_json).id).toBe('identity_target');
        }
        finally {
            await cleanup();
        }
    });
    it('authorizes role resource paths by exact id when another role label collides with that id', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const { manager } = await createDelegatedManager(caseApp);
            await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${manager.token}`)
                .send({ id: 'alias_collision', role: 'system_admin', code: 'ALIAS', permissions: ['dashboard.view'], status: '启用' })
                .expect(201);
            const before = await caseApp.locals.stagingDatabase.database
                .prepare('SELECT id, data_json FROM roles WHERE id = ?')
                .get('system_admin');
            const response = await request(caseApp)
                .patch('/api/roles/system_admin')
                .set('Authorization', `Bearer ${manager.token}`)
                .send({ id: 'system_admin', status: '停用' })
                .expect(403);
            expect(response.body.error.code).toBe('SYSTEM_ROLE_IMMUTABLE');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT id, data_json FROM roles WHERE id = ?').get('system_admin')).toEqual(before);
            const deleteResponse = await request(caseApp)
                .delete('/api/roles/system_admin')
                .set('Authorization', `Bearer ${manager.token}`)
                .expect(403);
            expect(deleteResponse.body.error.code).toBe('SYSTEM_ROLE_IMMUTABLE');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT id, data_json FROM roles WHERE id = ?').get('system_admin')).toEqual(before);
        }
        finally {
            await cleanup();
        }
    });
    it('prefers an explicit roleId over a conflicting role display value when assigning users', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'alias_collision_user', role: 'system_admin', code: 'ALIASU', permissions: ['dashboard.view'], status: '启用' })
                .expect(201);
            const response = await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({
                id: 'U-ROLE-ID-PRECEDENCE',
                loginAccount: 'role-id-precedence',
                name: '角色 ID 优先用户',
                role: 'system_admin',
                roleId: 'alias_collision_user',
                status: '启用'
            })
                .expect(201);
            expect(response.body.data.roleId).toBe('alias_collision_user');
            expect(response.body.data.role).toBe('system_admin');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT role_id FROM users WHERE id = ?').get('U-ROLE-ID-PRECEDENCE')).toEqual({ role_id: 'alias_collision_user' });
            const updated = await request(caseApp)
                .patch('/api/users/U-PM-01')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ role: 'system_admin', roleId: 'alias_collision_user' })
                .expect(200);
            expect(updated.body.data.roleId).toBe('alias_collision_user');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT role_id FROM users WHERE id = ?').get('U-PM-01')).toEqual({
                role_id: 'alias_collision_user'
            });
        }
        finally {
            await cleanup();
        }
    });
    it('uses page-restricted effective permissions for delegated authorization ceilings', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({
                id: 'visible_limited_manager',
                role: '页面受限角色管理员',
                code: 'VLRM',
                permissions: ['dashboard.view', 'system.view', 'role.manage', 'product.view'],
                visiblePages: ['system.system-roles'],
                status: '启用'
            })
                .expect(201);
            await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({
                id: 'U-VLRM-01',
                name: '页面受限角色管理员',
                loginAccount: 'visible-limited-manager',
                initialPassword: 'VisibleLimitedInitial123!',
                roleId: 'visible_limited_manager',
                status: '启用'
            })
                .expect(201);
            const initial = await loginWith(caseApp, 'visible-limited-manager', 'VisibleLimitedInitial123!');
            await request(caseApp)
                .post('/api/auth/password')
                .set('Authorization', `Bearer ${initial.token}`)
                .send({ currentPassword: 'VisibleLimitedInitial123!', newPassword: 'VisibleLimitedSettled123!' })
                .expect(200);
            const manager = await loginWith(caseApp, 'visible-limited-manager', 'VisibleLimitedSettled123!');
            expect(manager.user.permissions).not.toContain('product.view');
            const response = await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${manager.token}`)
                .send({ role: '越权产品查看角色', code: 'VLRMT', permissions: ['product.view'], status: '启用' })
                .expect(403);
            expect(response.body.error.code).toBe('ROLE_PERMISSION_ESCALATION');
        }
        finally {
            await cleanup();
        }
    });
    it('fails closed when a persisted legacy role is missing a required permission dependency', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const role = await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({
                id: 'legacy_invalid_commission',
                role: '遗留无效提成角色',
                code: 'LIC',
                permissions: ['performance.view', 'commission.preview'],
                status: '启用'
            })
                .expect(201);
            await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({
                id: 'U-LIC-01',
                name: '遗留无效提成角色',
                loginAccount: 'legacy-invalid-commission',
                initialPassword: 'LegacyInvalidInitial123!',
                roleId: role.body.data.id,
                status: '启用'
            })
                .expect(201);
            const initial = await loginWith(caseApp, 'legacy-invalid-commission', 'LegacyInvalidInitial123!');
            await request(caseApp)
                .post('/api/auth/password')
                .set('Authorization', `Bearer ${initial.token}`)
                .send({ currentPassword: 'LegacyInvalidInitial123!', newPassword: 'LegacyInvalidSettled123!' })
                .expect(200);
            const roleData = { ...role.body.data, permissions: ['commission.preview'] };
            await caseApp.locals.stagingDatabase.database
                .prepare('UPDATE roles SET permissions_json = ?, data_json = ? WHERE id = ?')
                .run(JSON.stringify(roleData.permissions), JSON.stringify(roleData), role.body.data.id);
            const session = await loginWith(caseApp, 'legacy-invalid-commission', 'LegacyInvalidSettled123!');
            expect(session.user.permissions).not.toContain('commission.preview');
            await request(caseApp)
                .post('/api/commission/preview')
                .set('Authorization', `Bearer ${session.token}`)
                .send({ planName: '不应执行', baseAmount: 1000, tiers: [{ threshold: 0, rate: 0.05 }] })
                .expect(403);
        }
        finally {
            await cleanup();
        }
    });
    it('prevents every operator from editing their own role permissions', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const { roleId, manager } = await createDelegatedManager(caseApp);
            const delegatedResponse = await request(caseApp)
                .patch(`/api/roles/${roleId}`)
                .set('Authorization', `Bearer ${manager.token}`)
                .send({ permissions: ['dashboard.view', 'system.view', 'user.manage', 'role.manage', 'product.view'] })
                .expect(403);
            expect(delegatedResponse.body.error.code).toBe('SELF_ROLE_PERMISSION_UPDATE_FORBIDDEN');
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const adminResponse = await request(caseApp)
                .patch('/api/roles/system_admin')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ permissions: admin.user.permissions })
                .expect(403);
            expect(adminResponse.body.error.code).toBe('SELF_ROLE_PERMISSION_UPDATE_FORBIDDEN');
        }
        finally {
            await cleanup();
        }
    });
    it('keeps the built-in system_admin role immutable even to a delegated role with the same permission set', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const peerRole = await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({
                id: 'peer_root_admin',
                role: '同级根管理员',
                code: 'PRA',
                permissions: admin.user.permissions,
                status: '启用'
            })
                .expect(201);
            await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({
                id: 'U-PRA-01',
                name: '同级根管理员',
                loginAccount: 'peer-root-admin',
                initialPassword: 'PeerRootInitial123!',
                roleId: peerRole.body.data.id,
                status: '启用'
            })
                .expect(201);
            const initial = await loginWith(caseApp, 'peer-root-admin', 'PeerRootInitial123!');
            await request(caseApp)
                .post('/api/auth/password')
                .set('Authorization', `Bearer ${initial.token}`)
                .send({ currentPassword: 'PeerRootInitial123!', newPassword: 'PeerRootSettled123!' })
                .expect(200);
            const peer = await loginWith(caseApp, 'peer-root-admin', 'PeerRootSettled123!');
            const updated = await request(caseApp)
                .patch('/api/roles/system_admin')
                .set('Authorization', `Bearer ${peer.token}`)
                .send({ label: '系统根管理员' })
                .expect(403);
            expect(updated.body.error.code).toBe('SYSTEM_ROLE_IMMUTABLE');
        }
        finally {
            await cleanup();
        }
    });
    it('prevents an operator from disabling their own role', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const response = await request(caseApp)
                .patch('/api/roles/system_admin')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ status: '停用' })
                .expect(403);
            expect(response.body.error.code).toBe('SELF_ROLE_STATUS_UPDATE_FORBIDDEN');
            expect((await request(caseApp).get('/api/auth/me').set('Authorization', `Bearer ${admin.token}`).expect(200)).body.data.roleStatus).toBe('启用');
        }
        finally {
            await cleanup();
        }
    });
    it('prevents an operator from changing their own role page visibility', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const response = await request(caseApp)
                .patch('/api/roles/system_admin')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ visiblePages: ['system.system-roles'] })
                .expect(403);
            expect(response.body.error.code).toBe('SELF_ROLE_VISIBILITY_UPDATE_FORBIDDEN');
        }
        finally {
            await cleanup();
        }
    });
    it('prevents delegated user managers from assigning system_admin', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const { userId, manager } = await createDelegatedManager(caseApp);
            const response = await request(caseApp)
                .patch(`/api/users/${userId}`)
                .set('Authorization', `Bearer ${manager.token}`)
                .send({ roleId: 'system_admin' })
                .expect(403);
            expect(response.body.error.code).toBe('USER_ROLE_ASSIGNMENT_FORBIDDEN');
        }
        finally {
            await cleanup();
        }
    });
    it('prevents delegated user managers from switching to a more privileged account', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const { manager } = await createDelegatedManager(caseApp);
            const response = await request(caseApp)
                .post('/api/auth/switch-user')
                .set('Authorization', `Bearer ${manager.token}`)
                .send({ userId: 'U-ADMIN-01' })
                .expect(403);
            expect(response.body.error.code).toBe('SWITCH_TARGET_PERMISSION_ESCALATION');
        }
        finally {
            await cleanup();
        }
    });
    it('requires an explicit valid role when creating a user', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const response = await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'U-NO-ROLE', name: '未选角色', loginAccount: 'missing-role', initialPassword: 'MissingRole123!' })
                .expect(400);
            expect(response.body.error.code).toBe('USER_ROLE_REQUIRED');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT id FROM users WHERE id = ?').get('U-NO-ROLE')).toBeUndefined();
        }
        finally {
            await cleanup();
        }
    });
    it('invalidates login and existing sessions as soon as the assigned role is disabled', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const productManager = await activateSeedUser(caseApp, 'caiyan', 'ProductRoleDisabled123!');
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const disabledRole = await request(caseApp)
                .patch('/api/roles/product_manager')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ status: '停用' })
                .expect(200);
            expect(disabledRole.body.data.status).toBe('停用');
            const relogin = await request(caseApp).post('/api/auth/login').send({ loginAccount: 'caiyan', password: 'ProductRoleDisabled123!' });
            const existingSession = await request(caseApp).get('/api/auth/me').set('Authorization', `Bearer ${productManager.token}`);
            expect(relogin.status).toBe(401);
            expect(relogin.body.error.code).toBe('INVALID_CREDENTIALS');
            expect(existingSession.status).toBe(401);
            expect(existingSession.body.error.code).toBe('UNAUTHENTICATED');
        }
        finally {
            await cleanup();
        }
    });
    it('rejects login and existing sessions as soon as the user is disabled', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const productManager = await activateSeedUser(caseApp, 'caiyan', 'ProductUserDisabled123!');
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            await request(caseApp)
                .patch(`/api/users/${productManager.user.id}`)
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ status: '停用' })
                .expect(200);
            const relogin = await request(caseApp).post('/api/auth/login').send({ loginAccount: 'caiyan', password: 'ProductUserDisabled123!' });
            const existingSession = await request(caseApp).get('/api/auth/me').set('Authorization', `Bearer ${productManager.token}`);
            expect(relogin.status).toBe(401);
            expect(relogin.body.error.code).toBe('INVALID_CREDENTIALS');
            expect(existingSession.status).toBe(401);
            expect(existingSession.body.error.code).toBe('UNAUTHENTICATED');
        }
        finally {
            await cleanup();
        }
    });
    it('fails closed for malformed password hashes and unsupported scrypt costs', () => {
        expect(verifyPassword('Secret123!', hashPassword('Secret123!'))).toBe(true);
        const malformedHashes = [
            'scrypt$not-a-number$salt$key',
            'scrypt$Infinity$salt$key',
            'scrypt$8192$salt$key',
            'scrypt$2097152$salt$key',
            'scrypt$16384$salt',
            'argon2$16384$salt$key'
        ];
        for (const passwordHash of malformedHashes) {
            expect(() => verifyPassword('Secret123!', passwordHash)).not.toThrow();
            expect(verifyPassword('Secret123!', passwordHash)).toBe(false);
        }
    });
    it('rejects deleting a role while any users are still assigned to it', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const blocked = await request(caseApp).delete('/api/roles/finance').set('Authorization', `Bearer ${admin.token}`).expect(409);
            expect(blocked.body.error.code).toBe('ROLE_HAS_ASSIGNED_USERS');
            await request(caseApp)
                .patch('/api/users/U-FIN-01')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ status: '停用' })
                .expect(200);
            const stillBlocked = await request(caseApp).delete('/api/roles/finance').set('Authorization', `Bearer ${admin.token}`).expect(409);
            expect(stillBlocked.body.error.code).toBe('ROLE_HAS_ASSIGNED_USERS');
            const users = await request(caseApp).get('/api/users').set('Authorization', `Bearer ${admin.token}`).expect(200);
            const financeUser = users.body.data.find((user: {
                id: string;
            }) => user.id === 'U-FIN-01') as {
                roleId: string;
            } | undefined;
            expect(financeUser?.roleId).toBe('finance');
        }
        finally {
            await cleanup();
        }
    });
    it('rejects invalid user role assignments without changing stored users', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const createResponse = await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'U-BAD-ROLE', loginAccount: 'bad-role', name: '错误角色', role: '财务', roleId: 'missing_role' })
                .expect(400);
            expect(createResponse.body.error.code).toBe('INVALID_USER_ROLE');
            const missing = await caseApp.locals.stagingDatabase.database.prepare('SELECT id FROM users WHERE id = ?').get('U-BAD-ROLE');
            expect(missing).toBeUndefined();
            for (const [index, invalidRoleId] of ['', '   ', null].entries()) {
                const response = await request(caseApp)
                    .post('/api/users')
                    .set('Authorization', `Bearer ${admin.token}`)
                    .send({ id: `U-BLANK-ROLE-${index}`, loginAccount: `blank-role-${index}`, name: '空角色 ID', role: '财务', roleId: invalidRoleId })
                    .expect(400);
                expect(response.body.error.code).toBe('INVALID_USER_ROLE');
                expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT id FROM users WHERE id = ?').get(`U-BLANK-ROLE-${index}`)).toBeUndefined();
            }
            const before = await caseApp.locals.stagingDatabase.database.prepare('SELECT role_id, data_json FROM users WHERE id = ?').get('U-PM-01') as {
                role_id: string;
                data_json: string;
            };
            const updateResponse = await request(caseApp)
                .patch('/api/users/U-PM-01')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ role: '财务', roleId: 'missing_role' })
                .expect(400);
            expect(updateResponse.body.error.code).toBe('INVALID_USER_ROLE');
            for (const invalidRoleId of ['', '   ', null]) {
                const response = await request(caseApp)
                    .patch('/api/users/U-PM-01')
                    .set('Authorization', `Bearer ${admin.token}`)
                    .send({ role: '财务', roleId: invalidRoleId })
                    .expect(400);
                expect(response.body.error.code).toBe('INVALID_USER_ROLE');
            }
            const after = await caseApp.locals.stagingDatabase.database.prepare('SELECT role_id, data_json FROM users WHERE id = ?').get('U-PM-01');
            expect(after).toEqual(before);
        }
        finally {
            await cleanup();
        }
    });
    it('rejects assigning a disabled role on both user creation and update', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'disabled_assignment', role: '停用分配测试', code: 'DAT', permissions: ['dashboard.view'], status: '停用' })
                .expect(201);
            const createResponse = await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'U-DISABLED-ROLE', loginAccount: 'disabled-role', name: '停用角色用户', roleId: 'disabled_assignment' })
                .expect(409);
            expect(createResponse.body.error.code).toBe('TARGET_ROLE_DISABLED');
            const updateResponse = await request(caseApp)
                .patch('/api/users/U-PM-01')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ roleId: 'disabled_assignment' })
                .expect(409);
            expect(updateResponse.body.error.code).toBe('TARGET_ROLE_DISABLED');
        }
        finally {
            await cleanup();
        }
    });
    it('updates user status without reassigning a role that has since been disabled', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'later_disabled_role', role: '后续停用角色', code: 'LDR', permissions: ['dashboard.view'], status: '启用' })
                .expect(201);
            await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'U-LATER-DISABLED', loginAccount: 'later-disabled', name: '后续停用用户', roleId: 'later_disabled_role', status: '启用' })
                .expect(201);
            await request(caseApp)
                .patch('/api/roles/later_disabled_role')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ status: '停用' })
                .expect(200);
            const response = await request(caseApp)
                .patch('/api/users/U-LATER-DISABLED')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ status: '停用' })
                .expect(200);
            expect(response.body.data).toEqual(expect.objectContaining({ id: 'U-LATER-DISABLED', roleId: 'later_disabled_role', status: '停用' }));
        }
        finally {
            await cleanup();
        }
    });
    it('rejects arbitrary role status values on both creation and update', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const invalidCreate = await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'invalid_status_role', role: '非法状态角色', code: 'ISR', permissions: ['dashboard.view'], status: 'archived' })
                .expect(400);
            expect(invalidCreate.body.error.code).toBe('INVALID_ROLE_STATUS');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT id FROM roles WHERE id = ?').get('invalid_status_role')).toBeUndefined();
            await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'role_status_target', role: '状态校验目标角色', code: 'RST', permissions: ['dashboard.view'], status: '启用' })
                .expect(201);
            const before = await caseApp.locals.stagingDatabase.database
                .prepare('SELECT data_json FROM roles WHERE id = ?')
                .get('role_status_target');
            const invalidUpdate = await request(caseApp)
                .patch('/api/roles/role_status_target')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ status: '已归档' })
                .expect(400);
            expect(invalidUpdate.body.error.code).toBe('INVALID_ROLE_STATUS');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT data_json FROM roles WHERE id = ?').get('role_status_target')).toEqual(before);
        }
        finally {
            await cleanup();
        }
    });
    it('rejects arbitrary user status values on both creation and update', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const invalidCreate = await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'U-INVALID-STATUS', loginAccount: 'invalid-status', name: '非法状态用户', roleId: 'sales_assistant', status: 'archived' })
                .expect(400);
            expect(invalidCreate.body.error.code).toBe('INVALID_USER_STATUS');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT id FROM users WHERE id = ?').get('U-INVALID-STATUS')).toBeUndefined();
            const before = await caseApp.locals.stagingDatabase.database
                .prepare('SELECT status, data_json FROM users WHERE id = ?')
                .get('U-PM-01');
            const invalidUpdate = await request(caseApp)
                .patch('/api/users/U-PM-01')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ status: '已归档' })
                .expect(400);
            expect(invalidUpdate.body.error.code).toBe('INVALID_USER_STATUS');
            expect(await caseApp.locals.stagingDatabase.database.prepare('SELECT status, data_json FROM users WHERE id = ?').get('U-PM-01')).toEqual(before);
        }
        finally {
            await cleanup();
        }
    });
    it('returns stable conflicts for duplicate login accounts and role ids', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const duplicateCreate = await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'U-DUP-LOGIN', loginAccount: 'junyu', name: '重复账号', roleId: 'sales_assistant' })
                .expect(409);
            expect(duplicateCreate.body.error.code).toBe('DUPLICATE_LOGIN_ACCOUNT');
            const duplicateUpdate = await request(caseApp)
                .patch('/api/users/U-PM-01')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ loginAccount: 'junyu' })
                .expect(409);
            expect(duplicateUpdate.body.error.code).toBe('DUPLICATE_LOGIN_ACCOUNT');
            const duplicateRole = await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'finance', label: '重复财务', code: 'FIN2', permissions: ['dashboard.view'] })
                .expect(409);
            expect(duplicateRole.body.error.code).toBe('DUPLICATE_ROLE_ID');
        }
        finally {
            await cleanup();
        }
    });
    it('serializes concurrent case-insensitive login creation and returns a business conflict', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const responses = await Promise.all([
                request(caseApp)
                    .post('/api/users')
                    .set('Authorization', `Bearer ${admin.token}`)
                    .send({ loginAccount: 'Concurrent.Login', name: '并发账号一', roleId: 'sales_assistant' }),
                request(caseApp)
                    .post('/api/users')
                    .set('Authorization', `Bearer ${admin.token}`)
                    .send({ loginAccount: 'concurrent.login', name: '并发账号二', roleId: 'sales_assistant' })
            ]);
            expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
            expect(responses.find((response) => response.status === 409)?.body.error.code).toBe('DUPLICATE_LOGIN_ACCOUNT');
            const rows = await caseApp.locals.stagingDatabase.database
                .prepare("SELECT id FROM users WHERE lower(email) = lower(?)")
                .all('concurrent.login');
            expect(rows).toHaveLength(1);
        }
        finally {
            await cleanup();
        }
    });
    it('rolls back user and role admin writes when audit logging fails', async () => {
        const { app: caseApp, cleanup } = await freshApp();
        try {
            const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
            const db = caseApp.locals.stagingDatabase.database;
            const failAuditFor = async (action: string) => {
                await db.exec('DROP TRIGGER IF EXISTS fail_admin_audit ON audit_logs');
                await db.exec(`
          CREATE OR REPLACE FUNCTION fail_admin_audit_fn() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NEW.action = '${action}' THEN
              RAISE EXCEPTION 'forced admin audit failure';
            END IF;
            RETURN NEW;
          END;
          $$;
          CREATE TRIGGER fail_admin_audit BEFORE INSERT ON audit_logs
          FOR EACH ROW EXECUTE FUNCTION fail_admin_audit_fn();
        `);
            };
            const clearAuditFailure = () => db.exec('DROP TRIGGER IF EXISTS fail_admin_audit ON audit_logs');
            await failAuditFor('创建用户');
            await request(caseApp)
                .post('/api/users')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'U-AUDIT-FAIL-CREATE', loginAccount: 'audit-fail-create', name: '审计失败创建', roleId: 'sales_assistant' })
                .expect(500);
            expect(await db.prepare('SELECT id FROM users WHERE id = ?').get('U-AUDIT-FAIL-CREATE')).toBeUndefined();
            await failAuditFor('编辑用户');
            const beforeUser = await db.prepare('SELECT name, data_json FROM users WHERE id = ?').get('U-PM-01');
            await request(caseApp).patch('/api/users/U-PM-01').set('Authorization', `Bearer ${admin.token}`).send({ name: '审计失败编辑' }).expect(500);
            expect(await db.prepare('SELECT name, data_json FROM users WHERE id = ?').get('U-PM-01')).toEqual(beforeUser);
            await failAuditFor('删除用户');
            await request(caseApp).delete('/api/users/U-SA-01').set('Authorization', `Bearer ${admin.token}`).expect(500);
            expect(await db.prepare('SELECT id FROM users WHERE id = ?').get('U-SA-01')).toEqual({ id: 'U-SA-01' });
            await failAuditFor('创建角色');
            await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'audit_fail_role_create', label: '审计失败角色创建', code: 'AFRC', permissions: ['dashboard.view'] })
                .expect(500);
            expect(await db.prepare('SELECT id FROM roles WHERE id = ?').get('audit_fail_role_create')).toBeUndefined();
            await clearAuditFailure();
            await request(caseApp)
                .post('/api/roles')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ id: 'audit_fail_role_edit', label: '审计失败角色编辑', code: 'AFRE', permissions: ['dashboard.view'] })
                .expect(201);
            await failAuditFor('编辑角色');
            const beforeRole = await db.prepare('SELECT label, permissions_json, data_json FROM roles WHERE id = ?').get('audit_fail_role_edit');
            await request(caseApp)
                .patch('/api/roles/audit_fail_role_edit')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({ label: '审计失败角色已编辑', permissions: ['dashboard.view', 'product.view'] })
                .expect(500);
            expect(await db.prepare('SELECT label, permissions_json, data_json FROM roles WHERE id = ?').get('audit_fail_role_edit')).toEqual(beforeRole);
            await failAuditFor('删除角色');
            await request(caseApp).delete('/api/roles/audit_fail_role_edit').set('Authorization', `Bearer ${admin.token}`).expect(500);
            expect(await db.prepare('SELECT id FROM roles WHERE id = ?').get('audit_fail_role_edit')).toEqual({ id: 'audit_fail_role_edit' });
        }
        finally {
            await cleanup();
        }
    });
});
