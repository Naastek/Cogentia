import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { canonicalPermissions } from '../src/auth/permissionCatalog.js';
import { defaultRoleTemplates } from '../src/auth/defaultRoleTemplates.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import request from './helpers/request.js';

describe('role and user management contract', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let token: string;
  beforeAll(async () => {
    app = await createApp({ databaseUrl: await testDatabaseUrl(`role-permission-management-${randomUUID()}`) });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    const response = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
    token = response.body.data.token;
  });
  afterAll(async () => { await app?.locals.stagingDatabase?.close(); });

  it('exposes the canonical catalogue and job templates only to authorized readers', async () => {
    await request(app).get('/api/role-templates').expect(401);
    const templates = await request(app).get('/api/role-templates').set('Authorization', `Bearer ${token}`).expect(200);
    expect(templates.body.data).toEqual(defaultRoleTemplates);
    const catalogue = await request(app).get('/api/permissions').set('Authorization', `Bearer ${token}`).expect(200);
    expect(catalogue.body.data.map((permission: { id: string }) => permission.id)).toEqual(canonicalPermissions);
  });

  it('rejects malformed or newly invented permissions before creating a role', async () => {
    for (const permissions of [['nonexistent.manage'], [123], 'dashboard.view', null]) {
      await request(app).post('/api/roles').set('Authorization', `Bearer ${token}`)
        .send({ id: `invalid_${randomUUID()}`, label: '无效授权', permissions }).expect(400);
    }
    const catalogue = await request(app).get('/api/permissions').set('Authorization', `Bearer ${token}`).expect(200);
    expect(catalogue.body.data.some((permission: { id: string }) => permission.id === 'nonexistent.manage')).toBe(false);
  });

  it('saves exact grants and page scope together without adding sensitive fields', async () => {
    const created = await request(app).post('/api/roles').set('Authorization', `Bearer ${token}`)
      .send({ id: 'atomic_scope_role', label: '本地权限精确保存', permissions: ['dashboard.view'] }).expect(201);
    const permissions = ['reconciliation.view', 'reconciliation.edit'];
    const visiblePages = ['sales.sales-reconciliation'];
    const updated = await request(app).patch(`/api/roles/${created.body.data.id}`).set('Authorization', `Bearer ${token}`)
      .send({ permissions, visiblePages }).expect(200);
    expect(updated.body.data.permissions).toEqual(permissions);
    expect(updated.body.data.visiblePages).toEqual(visiblePages);
    expect(updated.body.data.permissions).not.toContain('reconciliation.amount.field.view');
    await request(app).patch(`/api/roles/${created.body.data.id}`).set('Authorization', `Bearer ${token}`)
      .send({ permissions: ['reconciliation.edit'] }).expect(400);
    await request(app).patch(`/api/roles/${created.body.data.id}`).set('Authorization', `Bearer ${token}`)
      .send({ permissions: ['future.superuser'] }).expect(400);
    const after = await request(app).get(`/api/roles/${created.body.data.id}/access-profile`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(after.body.data.role.permissions).toEqual(permissions);
    expect(after.body.data.role.visiblePages).toEqual(visiblePages);
    for (const profile of [{ reconciliation: 'administrator' }, { inventedCapability: 'read' }]) {
      await request(app).patch(`/api/roles/${created.body.data.id}/access-profile`).set('Authorization', `Bearer ${token}`)
        .send({ profile }).expect(400);
    }
  });

  it('projects effective permissions in the role list and respects an empty page scope', async () => {
    await request(app).post('/api/roles').set('Authorization', `Bearer ${token}`)
      .send({ id: 'hidden_manager_role', label: '无页面管理员', permissions: ['system.view', 'role.manage', 'user.manage'], visiblePages: [] }).expect(201);
    const response = await request(app).get('/api/roles').set('Authorization', `Bearer ${token}`).expect(200);
    const role = response.body.data.find((entry: { id: string }) => entry.id === 'hidden_manager_role');
    expect(role.permissions).toEqual(['system.view', 'role.manage', 'user.manage']);
    expect(role.effectivePermissions).toEqual([]);
  });

  it('prevents self demotion, self disable, self password reset, and self deletion', async () => {
    for (const input of [{ roleId: 'sales' }, { status: '停用' }, { initialPassword: 'TemporaryRolePassword123!' }]) {
      const response = await request(app).patch('/api/users/U-ADMIN-01').set('Authorization', `Bearer ${token}`).send(input).expect(409);
      expect(response.body.error.code).toBe('SELF_USER_SECURITY_UPDATE_FORBIDDEN');
    }
    await request(app).delete('/api/users/U-ADMIN-01').set('Authorization', `Bearer ${token}`).expect(409);
    await request(app).get('/api/users/me').set('Authorization', `Bearer ${token}`).expect(200);
  });

  it('lets credential managers operate only explicitly granted data scopes', async () => {
    await request(app).post('/api/roles').set('Authorization', `Bearer ${token}`)
      .send({ id: 'non_sensitive_api_manager', label: '基础资料接入管理员', permissions: ['api.view', 'api.manage', 'salesUnit.view'] }).expect(201);
    await request(app).post('/api/users').set('Authorization', `Bearer ${token}`)
      .send({ name: '本地接入管理员', loginAccount: 'non-sensitive-api-manager', roleId: 'non_sensitive_api_manager', initialPassword: 'LocalApiTestPassword123!' }).expect(201);
    const initial = await request(app).post('/api/auth/login').send({ loginAccount: 'non-sensitive-api-manager', password: 'LocalApiTestPassword123!' }).expect(200);
    const session = await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initial.body.data.token}`)
      .send({ currentPassword: 'LocalApiTestPassword123!', newPassword: 'LocalApiPersonalPassword456!' }).expect(200);
    const managerToken = session.body.data.token;
    const scopes = await request(app).get('/api/integration/api-key-scopes').set('Authorization', `Bearer ${managerToken}`).expect(200);
    expect(scopes.body.data.find((scope: { id: string }) => scope.id === 'sales.metrics.read').grantable).toBe(false);
    expect(scopes.body.data.find((scope: { id: string }) => scope.id === 'inventory.read').grantable).toBe(false);
    await request(app).post('/api/integration/api-keys').set('Authorization', `Bearer ${managerToken}`)
      .send({ name: '非敏感资料', expiresInDays: 30, purpose: 'external_api', scopes: ['goods.read'] }).expect(201);
    await request(app).post('/api/integration/api-keys').set('Authorization', `Bearer ${managerToken}`)
      .send({ name: '不应授予金额', expiresInDays: 30, purpose: 'external_api', scopes: ['sales.metrics.read'] }).expect(403);
  });
});
