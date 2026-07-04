import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('staging auth and RBAC', () => {
  const app = createApp({ dbPath: join(mkdtempSync(join(tmpdir(), 'rbos-auth-')), 'staging.sqlite') });
  seedDefaultTestUsers(app.locals.stagingDatabase);
  type TestApp = ReturnType<typeof createApp>;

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

  it('attributes writes through a switched account to the real actor', async () => {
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

      const product = await request(caseApp)
        .post('/api/products')
        .set('Authorization', `Bearer ${switchedToken}`)
        .send({
          productCode: 'SWITCH-AUDIT-001',
          productName: '切换账号审计产品',
          brandName: '切换账号审计品牌',
          category: '切换账号审计品类',
          productCodeSegment: '切换账号审计片段',
          specification: '标准规格',
          status: '启用'
        })
        .expect(201);
      const productId = product.body.data.productId as string;

      const costVersion = await request(caseApp)
        .post(`/api/products/${productId}/cost-versions`)
        .set('Authorization', `Bearer ${switchedToken}`)
        .send({ effectiveFrom: '2026-07-03', estimatedBomCost: 12.5, changeReason: '切换账号审计成本' })
        .expect(201);
      expect(costVersion.body.data.createdBy).toBe('王钧宇（代 蔡燕）');

      const auditLogs = await request(caseApp).get('/api/audit-logs').set('Authorization', `Bearer ${admin.token}`).expect(200);
      const costAudit = auditLogs.body.data.find((row: { action: string; target: string }) => row.action === '新增成本版本' && row.target === `产品 ${productId}`);
      expect(costAudit).toEqual(expect.objectContaining({ operator: '王钧宇（代 蔡燕）' }));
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
});
