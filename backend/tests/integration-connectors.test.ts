import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('platform integration connectors', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) {
      await app.locals.stagingDatabase?.close();
    }
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  async function appForTest() {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-integration-connectors-'));
    dirs.push(dir);
    const app = await createApp({
      databaseUrl: await testDatabaseUrl(join(dir, 'integration.sqlite')),
      futureWriteApisEnabled: true,
      integrationWritesEnabled: true,
      integrationCredentialsKey: Buffer.alloc(32, 7)
    });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    apps.push(app);
    return app;
  }

  async function adminToken(app: Awaited<ReturnType<typeof createApp>>) {
    return (await request(app)
      .post('/api/auth/login')
      .send({ loginAccount: 'junyu', password: 'Admin123321' })
      .expect(200)).body.data.token as string;
  }

  it('publishes a truthful seven-platform capability catalog', async () => {
    const app = await appForTest();
    const token = await adminToken(app);

    const response = await request(app)
      .get('/api/integration/platforms')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.data.map((platform: { code: string }) => platform.code)).toEqual([
      'taobao',
      'tmall',
      'jd',
      'douyin',
      'weixin_shop',
      'pinduoduo',
      'xiaohongshu'
    ]);
    expect(response.body.data.find((platform: { code: string }) => platform.code === 'weixin_shop')).toMatchObject({
      connectionCount: 0,
      status: 'unconfigured',
      capabilities: {
        orders: 'supported',
        products: 'supported',
        sku: 'supported',
        refunds: 'supported',
        customerService: 'webhook_only'
      }
    });
    expect(response.body.data.find((platform: { code: string }) => platform.code === 'pinduoduo')).toMatchObject({
      capabilities: { customerService: 'file_fallback' }
    });
  });

  it('creates and lists a non-secret connection draft through public APIs', async () => {
    const app = await appForTest();
    const token = await adminToken(app);

    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({
        platform: 'taobao',
        displayName: '阿里官方应用',
        authMode: 'official_oauth'
      })
      .expect(201);

    expect(created.body.data).toMatchObject({
      platform: 'taobao',
      displayName: '阿里官方应用',
      authMode: 'official_oauth',
      status: 'draft',
      shopCount: 0,
      lastSuccessfulSyncAt: null
    });
    expect(JSON.stringify(created.body)).not.toContain('secret');
    expect(JSON.stringify(created.body)).not.toContain('token');

    const listed = await request(app)
      .get('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listed.body.data).toHaveLength(1);
    expect(listed.body.data[0]).toMatchObject({
      id: created.body.data.id,
      platform: 'taobao',
      status: 'draft'
    });
  });

  it('rejects unsupported platform identities and unauthenticated access', async () => {
    const app = await appForTest();
    const token = await adminToken(app);

    await request(app).get('/api/integration/platforms').expect(401);
    const response = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'unknown', displayName: '未知连接', authMode: 'official_oauth' })
      .expect(400);

    expect(response.body.error.code).toBe('INTEGRATION_PLATFORM_UNSUPPORTED');

    const unsupportedMode = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'taobao', displayName: '文件补充连接', authMode: 'file_fallback' })
      .expect(400);
    expect(unsupportedMode.body.error.code).toBe('INTEGRATION_AUTH_MODE_NOT_IMPLEMENTED');
  });

  it('rejects secret material and unknown fields at the non-secret draft boundary', async () => {
    const app = await appForTest();
    const token = await adminToken(app);

    const secretResponse = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({
        platform: 'taobao',
        displayName: '阿里官方应用',
        authMode: 'official_oauth',
        appSecret: 'must-not-be-accepted'
      })
      .expect(400);

    expect(secretResponse.body.error.code).toBe('INTEGRATION_SECRET_ENDPOINT_REQUIRED');
    expect(JSON.stringify(secretResponse.body)).not.toContain('must-not-be-accepted');

    const unknownResponse = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({
        platform: 'taobao',
        displayName: '阿里官方应用',
        authMode: 'official_oauth',
        metadata: { appSecret: 'nested-secret' }
      })
      .expect(400);

    expect(unknownResponse.body.error.code).toBe('INTEGRATION_CONNECTOR_FIELDS_INVALID');
    expect(JSON.stringify(unknownResponse.body)).not.toContain('nested-secret');
  });

  it('publishes the manual authorization checklist without exposing credential values', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'douyin', displayName: '抖音官方应用', authMode: 'official_oauth' })
      .expect(201);
    await app.locals.stagingDatabase.database.prepare(
      `UPDATE integration_connectors
       SET data_json = jsonb_set(data_json, '{completedAuthorizationSteps}', '["callback_configured"]'::jsonb)
       WHERE id = ?`
    ).run(created.body.data.id);

    const response = await request(app)
      .get(`/api/integration/connectors/${created.body.data.id}/authorization`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.data).toMatchObject({
      platform: { code: 'douyin', label: '抖音店铺', portalName: '抖店开放平台' },
      credential: { configured: false, maskedValue: null },
      steps: [
        { key: 'application_created', status: 'pending', completionMode: 'manual' },
        { key: 'credentials_saved', status: 'pending', completionMode: 'system' },
        { key: 'permissions_requested', status: 'pending', completionMode: 'manual' },
        { key: 'callback_configured', status: 'pending', completionMode: 'adapter' },
        { key: 'shop_authorized', status: 'pending', completionMode: 'adapter' }
      ]
    });
    expect(response.body.data.credentialFields).toEqual([
      expect.objectContaining({ key: 'appId', secret: false }),
      expect.objectContaining({ key: 'appSecret', secret: true })
    ]);
    expect(JSON.stringify(response.body)).not.toContain('encryptedPayload');
  });

  it('encrypts platform credentials through a dedicated permission boundary and never echoes them', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'douyin', displayName: '抖音官方应用', authMode: 'official_oauth' })
      .expect(201);
    const secret = 'douyin-secret-must-never-echo';

    const saved = await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/credentials`)
      .set('Authorization', `Bearer ${token}`)
      .send({ fields: { appId: 'douyin-app-1001', appSecret: secret } })
      .expect(200);

    expect(saved.body.data).toMatchObject({
      configured: true,
      maskedValue: '••••••••',
      keyVersion: 'v1'
    });
    expect(JSON.stringify(saved.body)).not.toContain(secret);
    expect(JSON.stringify(saved.body)).not.toContain('douyin-app-1001');

    const stored = await app.locals.stagingDatabase.database
      .prepare('SELECT encrypted_payload FROM integration_credentials WHERE connector_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(created.body.data.id) as { encrypted_payload: string };
    expect(stored.encrypted_payload).not.toContain(secret);
    expect(stored.encrypted_payload).not.toContain('douyin-app-1001');
    const auditRows = await app.locals.stagingDatabase.database
      .prepare("SELECT data_json FROM audit_logs WHERE action = '保存平台授权凭证' ORDER BY at DESC")
      .all() as Array<{ data_json: string }>;
    expect(JSON.stringify(auditRows)).not.toContain(secret);
    expect(JSON.stringify(auditRows)).not.toContain('douyin-app-1001');

    const authorization = await request(app)
      .get(`/api/integration/connectors/${created.body.data.id}/authorization`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(authorization.body.data.credential).toMatchObject({
      configured: true,
      maskedValue: '••••••••'
    });
    expect(authorization.body.data.steps[1]).toMatchObject({ key: 'credentials_saved', status: 'completed' });

    await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/credentials`)
      .set('Authorization', `Bearer ${token}`)
      .send({ fields: { appId: 'douyin-app-1002', appSecret: 'replacement-secret' } })
      .expect(200);
    const credentialStatuses = await app.locals.stagingDatabase.database
      .prepare('SELECT status, COUNT(*)::integer AS count FROM integration_credentials WHERE connector_id = ? GROUP BY status ORDER BY status')
      .all(created.body.data.id) as Array<{ status: string; count: number }>;
    expect(credentialStatuses).toEqual([
      { status: 'active', count: 1 },
      { status: 'superseded', count: 1 }
    ]);
  });

  it('allows managers to record manual steps but reserves credential writes for credential administrators', async () => {
    const app = await appForTest();
    const admin = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${admin}`)
      .send({ platform: 'jd', displayName: '京东官方应用', authMode: 'official_oauth' })
      .expect(201);

    await app.locals.stagingDatabase.database.prepare(
      "UPDATE users SET data_json = jsonb_set(data_json, '{passwordResetRequired}', 'false'::jsonb) WHERE id = ?"
    ).run('U-ECM-01');
    const manager = (await request(app)
      .post('/api/auth/login')
      .send({ loginAccount: 'chenjunquan', password: 'Demo123!' })
      .expect(200)).body.data.token as string;

    await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/credentials`)
      .set('Authorization', `Bearer ${manager}`)
      .send({ fields: { appKey: 'jd-app', appSecret: 'jd-secret' } })
      .expect(403);

    const step = await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/authorization/steps`)
      .set('Authorization', `Bearer ${manager}`)
      .send({ step: 'application_created', completed: true })
      .expect(200);
    expect(step.body.data.steps[0]).toMatchObject({ key: 'application_created', status: 'completed' });

    await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/authorization/steps`)
      .set('Authorization', `Bearer ${manager}`)
      .send({ step: 'callback_configured', completed: true })
      .expect(400);
  });

  it('serializes concurrent manual-step updates without losing either confirmation', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'taobao', displayName: '并发授权测试', authMode: 'official_oauth' })
      .expect(201);

    const [applicationStep, permissionStep] = await Promise.all([
      request(app)
        .post(`/api/integration/connectors/${created.body.data.id}/authorization/steps`)
        .set('Authorization', `Bearer ${token}`)
        .send({ step: 'application_created', completed: true }),
      request(app)
        .post(`/api/integration/connectors/${created.body.data.id}/authorization/steps`)
        .set('Authorization', `Bearer ${token}`)
        .send({ step: 'permissions_requested', completed: true })
    ]);
    expect(applicationStep.status).toBe(200);
    expect(permissionStep.status).toBe(200);

    const authorization = await request(app)
      .get(`/api/integration/connectors/${created.body.data.id}/authorization`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const completed = authorization.body.data.steps
      .filter((step: { status: string }) => step.status === 'completed')
      .map((step: { key: string }) => step.key);
    expect(completed).toEqual(expect.arrayContaining(['application_created', 'permissions_requested']));
  });
});
