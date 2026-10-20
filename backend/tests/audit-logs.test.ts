import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import request from './helpers/request.js';
import { createApp } from '../src/app.js';
import { verifyAuthToken } from '../src/auth/token.js';
import { hashPassword } from '../src/auth/password.js';
import { resolveAuditActionPage } from '../src/auth/pagePermissionMap.js';
import { loadConfig } from '../src/config.js';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
describe('login records and audit logs', () => {
    const dirs: string[] = [];
    const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
    afterEach(async () => {
        for (const app of apps.splice(0)) {
            await app.locals.stagingDatabase?.close();
        }
        for (const dir of dirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });
    async function freshApp(prefix = 'rbos-audit-') {
        const dir = mkdtempSync(join(tmpdir(), prefix));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')) });
        apps.push(app);
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        return app;
    }
    async function login(app: Awaited<ReturnType<typeof createApp>>, loginAccount = 'junyu', password = 'Admin123321') {
        const response = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
        return response.body.data as {
            token: string;
            user: {
                id: string;
                loginAccount: string;
            };
        };
    }
    async function activateSeedUser(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, nextPassword: string) {
        const session = await login(app, loginAccount, 'Demo123!');
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${session.token}`)
            .send({ currentPassword: 'Demo123!', newPassword: nextPassword })
            .expect(200);
        return await login(app, loginAccount, nextPassword);
    }
    it('writes login success, failure, rate-limit, logout, switch and exit-switch events without password material', async () => {
        const app = await freshApp();
        await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'wrong-password' }).expect(401);
        for (let index = 0; index < 5; index += 1) {
            await request(app).post('/api/auth/login').send({ loginAccount: 'locked-account', password: 'wrong-password' }).expect(401);
        }
        await request(app).post('/api/auth/login').send({ loginAccount: 'locked-account', password: 'wrong-password' }).expect(429);
        const admin = await login(app);
        const adminClaims = verifyAuthToken(admin.token, loadConfig().authSecret);
        await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${admin.token}`).send({}).expect(200);
        await activateSeedUser(app, 'caiyan', 'ProductSettled123!');
        const switchAdmin = await login(app);
        const switched = await request(app)
            .post('/api/auth/switch-user')
            .set('Authorization', `Bearer ${switchAdmin.token}`)
            .send({ userId: 'U-PM-01' })
            .expect(200);
        const switchedClaims = verifyAuthToken(switched.body.data.token, loadConfig().authSecret);
        const restored = await request(app).post('/api/auth/exit-switch').set('Authorization', `Bearer ${switched.body.data.token}`).send({}).expect(200);
        const restoredClaims = verifyAuthToken(restored.body.data.token, loadConfig().authSecret);
        const rows = await app.locals.stagingDatabase.database
            .prepare('SELECT operator, action, target, data_json, session_jti FROM audit_logs WHERE action LIKE ? ORDER BY at ASC')
            .all('auth.%') as Array<{
            operator: string;
            action: string;
            target: string;
            data_json: string;
            session_jti: string | null;
        }>;
        const serialized = JSON.stringify(rows);
        expect(rows).toEqual(expect.arrayContaining([
            expect.objectContaining({ action: 'auth.login.failed', target: 'junyu', session_jti: null }),
            expect.objectContaining({ action: 'auth.login', operator: '王钧宇', target: 'junyu', session_jti: adminClaims?.jti }),
            expect.objectContaining({ action: 'auth.logout', target: 'junyu', session_jti: adminClaims?.jti }),
            expect.objectContaining({ action: 'auth.switch-user', operator: '王钧宇', target: 'caiyan', session_jti: switchedClaims?.jti }),
            expect.objectContaining({ action: 'auth.exit-switch', operator: '王钧宇', target: 'caiyan', session_jti: restoredClaims?.jti })
        ]));
        expect(rows.some((row) => row.action === 'auth.login.failed' && JSON.parse(row.data_json).reason === 'LOGIN_RATE_LIMITED')).toBe(true);
        expect(serialized).not.toContain('wrong-password');
    });
    it('tags business audit rows with the request token jti and aggregates login records by page', async () => {
        const app = await freshApp();
        const admin = await login(app);
        const claims = verifyAuthToken(admin.token, loadConfig().authSecret);
        for (const suffix of ['01', '02']) {
            await request(app)
                .post('/api/products')
                .set('Authorization', `Bearer ${admin.token}`)
                .send({
                productCode: `AUDIT-PRODUCT-${suffix}`,
                productName: `审计产品 ${suffix}`,
                brandName: '测试品牌',
                category: '测试品类',
                specification: '测试规格',
                status: '启用'
            })
                .expect(201);
        }
        const productAudits = await app.locals.stagingDatabase.database
            .prepare("SELECT session_jti FROM audit_logs WHERE action = '创建产品'")
            .all() as Array<{
            session_jti: string | null;
        }>;
        expect(productAudits).toHaveLength(2);
        expect(productAudits.every((row) => row.session_jti === claims?.jti)).toBe(true);
        const records = await request(app).get('/api/login-records?limit=1&offset=0').set('Authorization', `Bearer ${admin.token}`).expect(200);
        expect(records.body.meta.total).toBeGreaterThanOrEqual(1);
        expect(records.body.data[0].sessionJti).toBe(claims?.jti);
        expect(records.body.data[0].pageSummaries).toContainEqual({ pageKey: 'product.products', fallbackLabel: '产品中心', count: 2 });
        const actions = await request(app).get(`/api/login-records/${claims?.jti}/actions`).set('Authorization', `Bearer ${admin.token}`).expect(200);
        expect(actions.body.meta.total).toBe(2);
        expect(actions.body.data.every((row: {
            action: string;
        }) => row.action === '创建产品')).toBe(true);
    });
    it('treats exit-switch as a restored session start and aggregates later writes', async () => {
        const app = await freshApp();
        await activateSeedUser(app, 'caiyan', 'ProductSettled123!');
        const admin = await login(app);
        const switched = await request(app)
            .post('/api/auth/switch-user')
            .set('Authorization', `Bearer ${admin.token}`)
            .send({ userId: 'U-PM-01' })
            .expect(200);
        const restored = await request(app)
            .post('/api/auth/exit-switch')
            .set('Authorization', `Bearer ${switched.body.data.token}`)
            .send({})
            .expect(200);
        const restoredClaims = verifyAuthToken(restored.body.data.token, loadConfig().authSecret);
        await request(app)
            .post('/api/products')
            .set('Authorization', `Bearer ${restored.body.data.token}`)
            .send({
            productCode: 'AUDIT-RESTORED-PRODUCT',
            productName: '恢复会话审计产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '测试规格',
            status: '启用'
        })
            .expect(201);
        const records = await request(app).get('/api/login-records?limit=10&offset=0').set('Authorization', `Bearer ${restored.body.data.token}`).expect(200);
        const restoredRecord = records.body.data.find((row: {
            sessionJti: string | null;
        }) => row.sessionJti === restoredClaims?.jti);
        expect(restoredRecord).toEqual(expect.objectContaining({
            action: 'auth.exit-switch',
            sessionType: 'exit-switch',
            sessionTypeLabel: '退出切换(恢复会话)',
            pageSummaries: [{ pageKey: 'product.products', fallbackLabel: '产品中心', count: 1 }]
        }));
        const actions = await request(app).get(`/api/login-records/${restoredClaims?.jti}/actions`).set('Authorization', `Bearer ${restored.body.data.token}`).expect(200);
        expect(actions.body.meta.total).toBe(1);
        expect(actions.body.data[0]).toEqual(expect.objectContaining({
            action: '创建产品',
            page: { pageKey: 'product.products', fallbackLabel: '产品中心' }
        }));
    });
    it('allows only system administrators and sanitizes session action payloads', async () => {
        const app = await freshApp();
        const admin = await login(app);
        const claims = verifyAuthToken(admin.token, loadConfig().authSecret);
        const db = app.locals.stagingDatabase.database;
        await db.prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json)
       VALUES (?, ?, ?, ?, ?)`).run('audit_reader', '审计查看员', '审计查看员', JSON.stringify(['audit.view']), JSON.stringify({ id: 'audit_reader', label: '审计查看员', permissions: ['audit.view'] }));
        await db.prepare(`INSERT INTO users (id, email, name, role_id, status, password_hash, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`).run('U-AUDIT-READER', 'audit-reader', '审计查看员', 'audit_reader', '启用', hashPassword('AuditReader123!'), JSON.stringify({ id: 'U-AUDIT-READER', loginAccount: 'audit-reader', name: '审计查看员', roleId: 'audit_reader', status: '启用', tokenVersion: 0 }));
        await db.prepare(`INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
       VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
            'AUDIT-SENSITIVE',
            new Date().toISOString(),
            '王钧宇',
            '编辑产品',
            '产品 P-SENSITIVE',
            JSON.stringify({
                estimatedBomCost: 88,
                productName: '敏感产品',
                appSecret: 'never-return-app-secret',
                verification_token: 'never-return-verification-token',
                nested: { clientSecret: 'never-return-client-secret' }
            }),
            claims?.jti
        );
        const assistant = await activateSeedUser(app, 'wangjiaojiao', 'AssistantAudit123!');
        await request(app).get('/api/login-records').set('Authorization', `Bearer ${assistant.token}`).expect(403);
        const reader = await login(app, 'audit-reader', 'AuditReader123!');
        await request(app).get('/api/audit-logs').set('Authorization', `Bearer ${reader.token}`).expect(403);
        await request(app).get('/api/login-records').set('Authorization', `Bearer ${reader.token}`).expect(403);
        await request(app).get(`/api/login-records/${claims?.jti}/actions`).set('Authorization', `Bearer ${reader.token}`).expect(403);
        const actions = await request(app).get(`/api/login-records/${claims?.jti}/actions`).set('Authorization', `Bearer ${admin.token}`).expect(200);
        const sensitive = actions.body.data.find((row: {
            id: string;
        }) => row.id === 'AUDIT-SENSITIVE');
        expect(sensitive.payload.estimatedBomCost).toBe(88);
        expect(sensitive.payload.productName).toBe('敏感产品');
        expect(sensitive.payload.appSecret).toBe('[redacted]');
        expect(sensitive.payload.verification_token).toBe('[redacted]');
        expect(sensitive.payload.nested.clientSecret).toBe('[redacted]');
        expect(JSON.stringify(sensitive)).not.toContain('never-return');
    });
    it('filters login records by user name or login account and keeps pagination totals scoped', async () => {
        const app = await freshApp();
        await request(app).post('/api/auth/login').send({ loginAccount: 'caiyan', password: 'wrong-password' }).expect(401);
        const admin = await login(app);
        const byAccount = await request(app)
            .get('/api/login-records')
            .query({ user: 'CAI', limit: 10, offset: 0 })
            .set('Authorization', `Bearer ${admin.token}`)
            .expect(200);
        expect(byAccount.body.meta.total).toBe(1);
        expect(byAccount.body.data).toEqual([expect.objectContaining({ account: 'caiyan', action: 'auth.login.failed' })]);
        const byName = await request(app)
            .get('/api/login-records')
            .query({ user: '王钧宇', limit: 10, offset: 0 })
            .set('Authorization', `Bearer ${admin.token}`)
            .expect(200);
        expect(byName.body.meta.total).toBeGreaterThanOrEqual(1);
        expect(byName.body.data.every((row: { operator: string }) => row.operator === '王钧宇')).toBe(true);
    });
    it('filters and paginates audit logs', async () => {
        const app = await freshApp();
        const admin = await login(app);
        await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${admin.token}`).send({}).expect(200);
        const nextAdmin = await login(app);
        const response = await request(app)
            .get('/api/audit-logs?limit=1&offset=0&operator=王&action=auth.login')
            .set('Authorization', `Bearer ${nextAdmin.token}`)
            .expect(200);
        expect(response.body.data).toHaveLength(1);
        expect(response.body.data[0].action).toBe('auth.login');
        expect(response.body.meta.total).toBeGreaterThanOrEqual(1);
    });
    it('redacts outbound reconciliation amounts from audit-only system administrators', async () => {
        const app = await freshApp();
        const db = app.locals.stagingDatabase.database;
        const permissions = JSON.stringify(['audit.view']);
        await db.prepare(`UPDATE roles SET permissions_json = ?, data_json = jsonb_set(data_json, '{permissions}', ?::jsonb)
          WHERE id = 'system_admin'`).run(permissions, permissions);
        await db.prepare(`INSERT INTO audit_logs (id, at, operator, action, target, data_json)
          VALUES (?, ?, ?, ?, ?, ?)`).run(
            'AUDIT-OUTBOUND-AMOUNTS',
            new Date().toISOString(),
            '王钧宇',
            '分配出库包裹金额',
            '金额组 OAG-SENSITIVE',
            JSON.stringify({
                groupId: 'OAG-SENSITIVE',
                amountCents: 10,
                importedAllocationCents: 20,
                reconciledAmountCents: 30,
                reconciliationDifferenceCents: 40,
                sourceAmountCents: 50,
                allocations: [{ lineId: 'WOL-SENSITIVE', amount: 60 }],
                nested: [{ futureLandedCost: 77, futurePrice: 88, futureProfit: 99, futureAmount: 111, passwordHashV2: 'never-return-hash' }]
            })
        );
        const auditOnlyAdmin = await login(app);
        const response = await request(app)
            .get('/api/audit-logs')
            .query({ action: '分配出库包裹金额' })
            .set('Authorization', `Bearer ${auditOnlyAdmin.token}`)
            .expect(200);
        const row = response.body.data.find((item: { id: string }) => item.id === 'AUDIT-OUTBOUND-AMOUNTS');
        expect(row.payload).toEqual({
            groupId: 'OAG-SENSITIVE',
            amountCents: null,
            importedAllocationCents: null,
            reconciledAmountCents: null,
            reconciliationDifferenceCents: null,
            sourceAmountCents: null,
            allocations: [{ lineId: 'WOL-SENSITIVE', amount: null }],
            nested: [{ futureLandedCost: null, futurePrice: null, futureProfit: null, futureAmount: null, passwordHashV2: '[redacted]' }]
        });
        expect(JSON.stringify(row.payload)).not.toMatch(/\b(10|20|30|40|50|60)\b/);
        const granted = JSON.stringify(['audit.view', 'product.view', 'product.field.view', 'quote.view', 'quote.field.view', 'profit.view', 'profit.field.view']);
        await db.prepare(`UPDATE roles SET permissions_json = ?, data_json = jsonb_set(data_json, '{permissions}', ?::jsonb)
          WHERE id = 'system_admin'`).run(granted, granted);
        const visible = await request(app).get('/api/audit-logs').query({ action: '分配出库包裹金额' })
            .set('Authorization', `Bearer ${auditOnlyAdmin.token}`).expect(200);
        const visibleRow = visible.body.data.find((item: { id: string }) => item.id === 'AUDIT-OUTBOUND-AMOUNTS');
        expect(visibleRow.payload.nested).toEqual([{ futureLandedCost: 77, futurePrice: 88, futureProfit: 99, futureAmount: 111, passwordHashV2: '[redacted]' }]);

    });
    it('presents legacy outbound preview actions in task language without rewriting stored audit history', async () => {
        const app = await freshApp();
        const admin = await login(app);
        const db = app.locals.stagingDatabase.database;
        const insertedAt = '2026-07-10T08:00:00.000Z';
        await db.prepare(`INSERT INTO audit_logs (id, at, operator, action, target, data_json)
       VALUES (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?)`).run('AUDIT-OUTBOUND-LEGACY', insertedAt, '王钧宇', '预览仓库出库导入', '旧出库导入批次', JSON.stringify({ legacy: true }), 'AUDIT-OUTBOUND-CURRENT', insertedAt, '王钧宇', '检查仓库出库文件', '新出库导入批次', JSON.stringify({ legacy: false }));
        const response = await request(app)
            .get('/api/audit-logs')
            .set('Authorization', `Bearer ${admin.token}`)
            .expect(200);
        const apiRows = response.body.data.filter((row: {
            id: string;
        }) => row.id.startsWith('AUDIT-OUTBOUND-')) as Array<{
            action: string;
            page: {
                pageKey?: string;
            };
        }>;
        expect(apiRows.map((row) => row.action)).toEqual(['检查仓库出库文件', '检查仓库出库文件']);
        expect(apiRows.map((row) => row.page.pageKey)).toEqual(['sales.sales-volume', 'sales.sales-volume']);
        const filteredResponse = await request(app)
            .get('/api/audit-logs')
            .query({ action: '检查仓库出库文件' })
            .set('Authorization', `Bearer ${admin.token}`)
            .expect(200);
        const filteredRows = filteredResponse.body.data.filter((row: {
            id: string;
        }) => row.id.startsWith('AUDIT-OUTBOUND-')) as Array<{
            action: string;
        }>;
        expect(filteredRows.map((row) => row.action)).toEqual(['检查仓库出库文件', '检查仓库出库文件']);
        expect(filteredResponse.body.meta.total).toBe(2);
        const legacyFilteredResponse = await request(app)
            .get('/api/audit-logs')
            .query({ action: '预览仓库出库导入' })
            .set('Authorization', `Bearer ${admin.token}`)
            .expect(200);
        const legacyFilteredRows = legacyFilteredResponse.body.data.filter((row: {
            id: string;
        }) => row.id.startsWith('AUDIT-OUTBOUND-')) as Array<{
            action: string;
        }>;
        expect(legacyFilteredRows.map((row) => row.action)).toEqual(['检查仓库出库文件', '检查仓库出库文件']);
        expect(legacyFilteredResponse.body.meta.total).toBe(2);
        expect(resolveAuditActionPage('预览仓库出库导入').pageKey).toBe('sales.sales-volume');
        expect(resolveAuditActionPage('检查仓库出库文件').pageKey).toBe('sales.sales-volume');
        const storedLegacy = await db.prepare('SELECT action FROM audit_logs WHERE id = ?').get('AUDIT-OUTBOUND-LEGACY') as {
            action: string;
        };
        expect(storedLegacy.action).toBe('预览仓库出库导入');
    });
    it('normalizes audit log time filters and treats minute precision to as inclusive', async () => {
        const app = await freshApp();
        const admin = await login(app);
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO audit_logs (id, at, operator, action, target, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run('AUDIT-TIME-FILTER', '2026-07-09T08:00:30.000Z', '王钧宇', '审计时间过滤', '审计时间过滤对象', JSON.stringify({ ok: true }));
        const response = await request(app)
            .get('/api/audit-logs')
            .query({ action: '审计时间过滤', to: '2026-07-09T08:00Z' })
            .set('Authorization', `Bearer ${admin.token}`)
            .expect(200);
        expect(response.body.data.map((row: {
            id: string;
        }) => row.id)).toContain('AUDIT-TIME-FILTER');
        const fromBoundary = await request(app)
            .get('/api/audit-logs')
            .query({ action: '审计时间过滤', from: '2026-07-09T08:00:30.000Z' })
            .set('Authorization', `Bearer ${admin.token}`)
            .expect(200);
        expect(fromBoundary.body.data.map((row: {
            id: string;
        }) => row.id)).toContain('AUDIT-TIME-FILTER');
    });
    it('rejects invalid audit log time filters', async () => {
        const app = await freshApp();
        const admin = await login(app);
        const invalidFrom = await request(app)
            .get('/api/audit-logs')
            .query({ from: 'not-a-date' })
            .set('Authorization', `Bearer ${admin.token}`)
            .expect(400);
        expect(invalidFrom.body.error.code).toBe('INVALID_AUDIT_TIME_FILTER');
        const invalidTo = await request(app)
            .get('/api/audit-logs')
            .query({ to: 'also-not-a-date' })
            .set('Authorization', `Bearer ${admin.token}`)
            .expect(400);
        expect(invalidTo.body.error.code).toBe('INVALID_AUDIT_TIME_FILTER');
    });
    it('keeps audit log migrations idempotent', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-audit-migrate-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await runMigrations(db);
        const columns = await db.database.prepare("SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'audit_logs'").all() as Array<{
            name: string;
        }>;
        const indexes = await db.database.prepare("SELECT indexname AS name FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'audit_logs'").all() as Array<{
            name: string;
        }>;
        expect(columns.map((column) => column.name)).toContain('session_jti');
        expect(indexes.map((index) => index.name)).toEqual(expect.arrayContaining(['idx_audit_logs_session_jti', 'idx_audit_logs_action']));
        await db.close();
    });
});
