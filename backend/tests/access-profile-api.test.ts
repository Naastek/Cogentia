import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

describe('business access profile API', () => {
  type TestApp = Awaited<ReturnType<typeof createApp>>;
  const apps: TestApp[] = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function appForTest() {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-access-profile-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')) });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    apps.push(app);
    return app;
  }

  async function adminToken(app: TestApp) {
    const response = await request(app)
      .post('/api/auth/login')
      .send({ loginAccount: 'junyu', password: 'Admin123321' })
      .expect(200);
    return response.body.data.token as string;
  }

  it('edits a role through business levels while keeping system admin immutable', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const authorization = { Authorization: `Bearer ${token}` };

    const catalog = await request(app)
      .get('/api/access-capabilities')
      .set(authorization)
      .expect(200);
    expect(catalog.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'productCost', levels: ['none', 'read', 'manage'] }),
      expect.objectContaining({ id: 'outbound', levels: ['none', 'read', 'manage'] }),
      expect.objectContaining({ id: 'integrations', levels: ['none', 'read', 'manage'] })
    ]));
    expect(catalog.body.data[0]).not.toHaveProperty('readPermissions');
    expect(catalog.body.data[0]).not.toHaveProperty('managePermissions');

    const updated = await request(app)
      .patch('/api/roles/product_manager/access-profile')
      .set(authorization)
      .send({
        profile: {
          dashboard: 'read',
          productBase: 'manage',
          productCost: 'manage',
          productPrice: 'manage',
          goods: 'read',
          salesAnalytics: 'read',
          outbound: 'read'
        }
      })
      .expect(200);

    expect(updated.body.data.profile).toMatchObject({
      productBase: 'manage',
      productCost: 'manage',
      goods: 'read',
      salesAnalytics: 'read',
      outbound: 'read'
    });
    expect(updated.body.data.role.permissions).toEqual(expect.arrayContaining([
      'product.view',
      'cost.field.view',
      'price.field.view',
      'cost.edit',
      'salesUnit.view',
      'sales.view',
      'outbound.view'
    ]));
    expect(updated.body.data.role.permissions).not.toContain('product.field.view');
    expect(updated.body.data.role.permissions).not.toContain('salesUnit.edit');
    expect(updated.body.data.role.visiblePages).toBeNull();

    const integrationManager = await request(app)
      .patch('/api/roles/product_manager/access-profile')
      .set(authorization)
      .send({ profile: { integrations: 'manage' } })
      .expect(200);
    expect(integrationManager.body.data.role.permissions).toEqual(expect.arrayContaining([
      'api.view',
      'api.manage'
    ]));
    expect(integrationManager.body.data.role.permissions).not.toContain('api.salesAmount.field.view');
    expect(integrationManager.body.data.role.permissions).not.toContain('api.inventoryValue.field.view');

    await request(app).patch('/api/roles/product_manager').set(authorization)
      .send({ permissions: ['api.view', 'api.manage', 'api.salesAmount.field.view', 'api.inventoryValue.field.view'] }).expect(200);
    const revokedIntegration = await request(app).patch('/api/roles/product_manager/access-profile').set(authorization)
      .send({ profile: { integrations: 'none' } }).expect(200);
    expect(revokedIntegration.body.data.role.permissions).toEqual([]);

    await request(app)
      .patch('/api/roles/system_admin/access-profile')
      .set(authorization)
      .send({ profile: { dashboard: 'none' } })
      .expect(403);
  });
});
