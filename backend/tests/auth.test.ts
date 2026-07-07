import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from './helpers/request.js';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { signAuthToken } from '../src/auth/token.js';
import { loadConfig } from '../src/config.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('staging auth and RBAC', () => {
  const sharedDir = mkdtempSync(join(tmpdir(), 'rbos-auth-'));
  const app = createApp({ dbPath: join(sharedDir, 'staging.sqlite') });
  seedDefaultTestUsers(app.locals.stagingDatabase);
  type TestApp = ReturnType<typeof createApp>;

  afterAll(() => {
    app.locals.stagingDatabase?.close();
    rmSync(sharedDir, { recursive: true, force: true });
  });

  function freshApp(prefix = 'rbos-auth-case-') {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    const testApp = createApp({ dbPath: join(dir, 'staging.sqlite') });
    seedDefaultTestUsers(testApp.locals.stagingDatabase);
    return {
      app: testApp,
      cleanup: () => {
        testApp.locals.stagingDatabase?.close();
        rmSync(dir, { recursive: true, force: true });
      }
    };
  }

  async function loginWith(testApp: TestApp, loginAccount = 'junyu', password = 'Admin123321') {
    const response = await request(testApp).post('/api/auth/login').send({ loginAccount, password }).expect(200);
    return response.body.data as {
      token: string;
      user: { id: string; loginAccount: string; roleId: string; roleLabel: string; permissions: string[]; passwordResetRequired?: boolean };
    };
  }

  async function login(loginAccount = 'junyu', password = 'Admin123321') {
    return loginWith(app, loginAccount, password);
  }

  async function activateSeedUser(testApp: TestApp, loginAccount: string, nextPassword: string) {
    const session = await loginWith(testApp, loginAccount, 'Demo123!');
    await request(testApp)
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${session.token}`)
      .send({ currentPassword: 'Demo123!', newPassword: nextPassword })
      .expect(200);
    return loginWith(testApp, loginAccount, nextPassword);
  }

  function tokenVersionFor(testApp: TestApp, userId: string) {
    const row = testApp.locals.stagingDatabase.database.prepare('SELECT data_json FROM users WHERE id = ?').get(userId) as { data_json: string };
    return (JSON.parse(row.data_json) as { tokenVersion: number }).tokenVersion;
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
    const emptyApp = createApp({ dbPath: join(dir, 'staging.sqlite') });
    try {
      const response = await request(emptyApp).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(401);
      expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    } finally {
      emptyApp.locals.stagingDatabase?.close();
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
    const { app: caseApp, cleanup } = freshApp();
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
    } finally {
      cleanup();
    }
  });

  it('invalidates existing tokens after password change', async () => {
    const { app: caseApp, cleanup } = freshApp();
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
    } finally {
      cleanup();
    }
  });

  it('treats admin password resets as temporary initial passwords and rejects direct password writes', async () => {
    const { app: caseApp, cleanup } = freshApp();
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
    } finally {
      cleanup();
    }
  });

  it('rate limits repeated failed login attempts for the same account', async () => {
    const { app: caseApp, cleanup } = freshApp();
    try {
      for (let index = 0; index < 5; index += 1) {
        await request(caseApp).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'wrong-password' }).expect(401);
      }

      const response = await request(caseApp).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'wrong-password' }).expect(429);
      expect(response.body.error.code).toBe('LOGIN_RATE_LIMITED');
      expect(JSON.stringify(response.body)).not.toContain('wrong-password');
    } finally {
      cleanup();
    }
  });

  it('supports stateless logout acknowledgement', async () => {
    const session = await login();
    const response = await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${session.token}`).expect(200);

    expect(response.body.data.message).toBe('已退出登录，前端已清除本地登录凭证。');
  });

  it('rejects exit-switch for a normal non-switched session without issuing a new token', async () => {
    const { app: caseApp, cleanup } = freshApp();
    try {
      const session = await loginWith(caseApp, 'junyu', 'Admin123321');

      const response = await request(caseApp).post('/api/auth/exit-switch').set('Authorization', `Bearer ${session.token}`).send({}).expect(400);

      expect(response.body.error.code).toBe('NOT_IN_SWITCH');
      expect(response.body).not.toHaveProperty('data');
      expect(JSON.stringify(response.body)).not.toContain(session.token);
    } finally {
      cleanup();
    }
  });

  it('lets user managers switch to an enabled settled account without knowing that password', async () => {
    const { app: caseApp, cleanup } = freshApp();
    try {
      await activateSeedUser(caseApp, 'caiyan', 'ProductSettled123!');
      const admin = await loginWith(caseApp, 'junyu', 'Admin123321');

      const switched = await request(caseApp)
        .post('/api/auth/switch-user')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ userId: 'U-PM-01' })
        .expect(200);

      expect(switched.body.data.token).toMatch(/\./);
      expect(switched.body.data.user).toEqual(expect.objectContaining({ id: 'U-PM-01', loginAccount: 'caiyan', canSwitchAccount: true }));
      expect(JSON.stringify(switched.body)).not.toContain('ProductSettled123!');

      const current = await request(caseApp).get('/api/auth/me').set('Authorization', `Bearer ${switched.body.data.token}`).expect(200);
      expect(current.body.data).toEqual(expect.objectContaining({ id: 'U-PM-01', loginAccount: 'caiyan', canSwitchAccount: true }));
    } finally {
      cleanup();
    }
  });

  it('treats switched-account sessions as read-only simulations and restores actor writes after exit', async () => {
    const { app: caseApp, cleanup } = freshApp();
    try {
      await activateSeedUser(caseApp, 'caiyan', 'ProductSettledForAudit123!');
      const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
      const switched = await request(caseApp)
        .post('/api/auth/switch-user')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ userId: 'U-PM-01' })
        .expect(200);
      const switchedToken = switched.body.data.token as string;

      expect(switched.body.data.user.impersonation).toEqual(
        expect.objectContaining({ active: true, readOnly: true, actorId: 'U-ADMIN-01', actorName: '王钧宇' })
      );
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
          productCodeSegment: '切换账号只读片段',
          specification: '标准规格',
          status: '启用'
        })
        .expect(403);
      expect(blockedWrite.body.error.code).toBe('IMPERSONATION_READ_ONLY');

      const legacySwitchedToken = signAuthToken(
        {
          sub: 'U-PM-01',
          roleId: 'product_manager',
          tokenVersion: tokenVersionFor(caseApp, 'U-PM-01'),
          actorSub: 'U-ADMIN-01',
          actorRoleId: 'system_admin',
          actorTokenVersion: tokenVersionFor(caseApp, 'U-ADMIN-01')
        },
        loadConfig().authSecret,
        60 * 60
      );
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
          productCodeSegment: '旧切换令牌只读片段',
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
          productCodeSegment: '退出模拟片段',
          specification: '标准规格',
          status: '启用'
        })
        .expect(201);
    } finally {
      cleanup();
    }
  });

  it('applies target-user read permissions and field redaction during switched-account simulation', async () => {
    const { app: caseApp, cleanup } = freshApp();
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
          productCodeSegment: '模拟观察片段',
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

      expect(detail.body.data.product.productName).toBe('模拟观察脱敏产品');
      expect(detail.body.data.costVersions[0].snapshot).toEqual({});
    } finally {
      cleanup();
    }
  });

  it('rejects account switching without manager authority or to an initial-password user', async () => {
    const { app: caseApp, cleanup } = freshApp();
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
    } finally {
      cleanup();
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

  it('rejects deleting a role while enabled users are still assigned to it', async () => {
    const { app: caseApp, cleanup } = freshApp();
    try {
      const admin = await loginWith(caseApp, 'junyu', 'Admin123321');

      const blocked = await request(caseApp).delete('/api/roles/finance').set('Authorization', `Bearer ${admin.token}`).expect(409);
      expect(blocked.body.error.code).toBe('ROLE_HAS_ASSIGNED_USERS');

      const users = await request(caseApp).get('/api/users').set('Authorization', `Bearer ${admin.token}`).expect(200);
      const financeUser = users.body.data.find((user: { id: string }) => user.id === 'U-FIN-01') as { roleId: string } | undefined;
      expect(financeUser?.roleId).toBe('finance');
    } finally {
      cleanup();
    }
  });

  it('rejects invalid user role assignments without changing stored users', async () => {
    const { app: caseApp, cleanup } = freshApp();
    try {
      const admin = await loginWith(caseApp, 'junyu', 'Admin123321');

      const createResponse = await request(caseApp)
        .post('/api/users')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ id: 'U-BAD-ROLE', loginAccount: 'bad-role', name: '错误角色', roleId: 'missing_role' })
        .expect(400);
      expect(createResponse.body.error.code).toBe('INVALID_USER_ROLE');
      const missing = caseApp.locals.stagingDatabase.database.prepare('SELECT id FROM users WHERE id = ?').get('U-BAD-ROLE');
      expect(missing).toBeUndefined();

      const before = caseApp.locals.stagingDatabase.database.prepare('SELECT role_id, data_json FROM users WHERE id = ?').get('U-PM-01') as {
        role_id: string;
        data_json: string;
      };
      const updateResponse = await request(caseApp)
        .patch('/api/users/U-PM-01')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ roleId: 'missing_role' })
        .expect(400);
      expect(updateResponse.body.error.code).toBe('INVALID_USER_ROLE');
      const after = caseApp.locals.stagingDatabase.database.prepare('SELECT role_id, data_json FROM users WHERE id = ?').get('U-PM-01');
      expect(after).toEqual(before);
    } finally {
      cleanup();
    }
  });

  it('returns stable conflicts for duplicate login accounts and role ids', async () => {
    const { app: caseApp, cleanup } = freshApp();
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
    } finally {
      cleanup();
    }
  });

  it('rolls back user and role admin writes when audit logging fails', async () => {
    const { app: caseApp, cleanup } = freshApp();
    try {
      const admin = await loginWith(caseApp, 'junyu', 'Admin123321');
      const db = caseApp.locals.stagingDatabase.database;
      const failAuditFor = (action: string) => {
        db.exec('DROP TRIGGER IF EXISTS fail_admin_audit');
        db.exec(`
          CREATE TRIGGER fail_admin_audit
          BEFORE INSERT ON audit_logs
          WHEN NEW.action = '${action}'
          BEGIN
            SELECT RAISE(FAIL, 'forced admin audit failure');
          END;
        `);
      };
      const clearAuditFailure = () => db.exec('DROP TRIGGER IF EXISTS fail_admin_audit');

      failAuditFor('创建用户');
      await request(caseApp)
        .post('/api/users')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ id: 'U-AUDIT-FAIL-CREATE', loginAccount: 'audit-fail-create', name: '审计失败创建', roleId: 'sales_assistant' })
        .expect(500);
      expect(db.prepare('SELECT id FROM users WHERE id = ?').get('U-AUDIT-FAIL-CREATE')).toBeUndefined();

      failAuditFor('编辑用户');
      const beforeUser = db.prepare('SELECT name, data_json FROM users WHERE id = ?').get('U-PM-01');
      await request(caseApp).patch('/api/users/U-PM-01').set('Authorization', `Bearer ${admin.token}`).send({ name: '审计失败编辑' }).expect(500);
      expect(db.prepare('SELECT name, data_json FROM users WHERE id = ?').get('U-PM-01')).toEqual(beforeUser);

      failAuditFor('删除用户');
      await request(caseApp).delete('/api/users/U-SA-01').set('Authorization', `Bearer ${admin.token}`).expect(500);
      expect(db.prepare('SELECT id FROM users WHERE id = ?').get('U-SA-01')).toEqual({ id: 'U-SA-01' });

      failAuditFor('创建角色');
      await request(caseApp)
        .post('/api/roles')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ id: 'audit_fail_role_create', label: '审计失败角色创建', code: 'AFRC', permissions: ['dashboard.view'] })
        .expect(500);
      expect(db.prepare('SELECT id FROM roles WHERE id = ?').get('audit_fail_role_create')).toBeUndefined();

      clearAuditFailure();
      await request(caseApp)
        .post('/api/roles')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ id: 'audit_fail_role_edit', label: '审计失败角色编辑', code: 'AFRE', permissions: ['dashboard.view'] })
        .expect(201);

      failAuditFor('编辑角色');
      const beforeRole = db.prepare('SELECT label, permissions_json, data_json FROM roles WHERE id = ?').get('audit_fail_role_edit');
      await request(caseApp)
        .patch('/api/roles/audit_fail_role_edit')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ label: '审计失败角色已编辑', permissions: ['dashboard.view', 'product.view'] })
        .expect(500);
      expect(db.prepare('SELECT label, permissions_json, data_json FROM roles WHERE id = ?').get('audit_fail_role_edit')).toEqual(beforeRole);

      failAuditFor('删除角色');
      await request(caseApp).delete('/api/roles/audit_fail_role_edit').set('Authorization', `Bearer ${admin.token}`).expect(500);
      expect(db.prepare('SELECT id FROM roles WHERE id = ?').get('audit_fail_role_edit')).toEqual({ id: 'audit_fail_role_edit' });
    } finally {
      cleanup();
    }
  });
});
