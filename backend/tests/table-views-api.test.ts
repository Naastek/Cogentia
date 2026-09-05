import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('named table view API', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-table-views-api-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'table-views.sqlite')) });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    apps.push(app);
    return app;
  }

  async function token(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, password = 'Demo123!') {
    return (await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200)).body.data.token as string;
  }

  it('enforces authentication, page access, owner isolation, validation, and versions on every route', async () => {
    const app = await setup();
    const first = await token(app, 'liuxiaoyang');
    const second = await token(app, 'lizizhao');
    const noProductPage = await token(app, 'huangshimin');
    const path = '/api/table-views/products.main';
    const authorization = (value: string) => ({ Authorization: `Bearer ${value}` });
    const layout = { columnOrder: ['productName', 'productCode'], sorts: [] };

    await request(app).get(path).expect(401);
    await request(app).get(path).set(authorization(noProductPage)).expect(403);
    await request(app).post(path).set(authorization(first)).send([]).expect(400);
    await request(app).post(path).set(authorization(first)).send({}).expect(400);

    const createdResponse = await request(app).post(path).set(authorization(first)).send({
      name: '供应链日常处理',
      scope: 'personal',
      layout,
      filters: { keyword: '测试产品' },
      isDefault: true
    }).expect(200);
    const created = createdResponse.body.data as { viewId: string; version: number };
    expect(created.viewId).toMatch(/^view_/);
    expect(created.version).toBe(1);
    expect(createdResponse.body.data).not.toHaveProperty('ownerId');
    expect(createdResponse.body.data).not.toHaveProperty('createdBy');
    expect(createdResponse.body.data).not.toHaveProperty('updatedBy');

    const secondList = await request(app).get(path).set(authorization(second)).expect(200);
    expect(secondList.body.data.views).toEqual([]);
    await request(app).patch(`${path}/${created.viewId}`).set(authorization(second)).send({ version: 1, name: '越权修改' }).expect(404);
    await request(app).delete(`${path}/${created.viewId}?version=1`).set(authorization(second)).expect(404);
    await request(app).put(`${path}/preferred`).set(authorization(second)).send({ viewId: created.viewId }).expect(404);

    const preferred = await request(app).get(path).set(authorization(first)).expect(200);
    expect(preferred.body.data).toMatchObject({ preferredViewId: created.viewId, preferredSource: 'personal' });
    const disabled = await request(app).patch(`${path}/${created.viewId}`).set(authorization(first)).send({ version: 1, isDefault: false }).expect(200);
    expect(disabled.body.data.version).toBe(2);
    const afterDisable = await request(app).get(path).set(authorization(first)).expect(200);
    expect(afterDisable.body.data).toMatchObject({ preferredViewId: null, preferredSource: 'code' });

    const updated = await request(app).patch(`${path}/${created.viewId}`).set(authorization(first)).send({ version: 2, name: '已更新视图' }).expect(200);
    expect(updated.body.data.version).toBe(3);
    await request(app).patch(`${path}/${created.viewId}`).set(authorization(first)).send({ version: 2, name: '过期修改' }).expect(409);
    await request(app).put(`${path}/preferred`).set(authorization(first)).send({ viewId: created.viewId }).expect(200);
    await request(app).delete(`${path}/${created.viewId}?version=3`).set(authorization(first)).expect(200);
  });
});
