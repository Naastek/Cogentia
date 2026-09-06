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

  async function saveSetupDraft(
    app: Awaited<ReturnType<typeof createApp>>,
    token: string,
    connectorId: string,
    checkedItemIds: string[],
    currentStep?: string
  ) {
    const authorization = await request(app)
      .get(`/api/integration/connectors/${connectorId}/authorization`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const draft = authorization.body.data.setupDraft as {
      currentStep: string;
      stepStatuses: Record<string, string>;
      revision: number;
    };
    return request(app)
      .post(`/api/integration/connectors/${connectorId}/setup-draft`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        currentStep: currentStep ?? draft.currentStep,
        checkedItemIds,
        stepStatuses: Object.fromEntries(Object.keys(draft.stepStatuses).map((step) => [step, step === (currentStep ?? draft.currentStep) ? 'in_progress' : draft.stepStatuses[step]])),
        revision: draft.revision
      });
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
        customerService: 'unverified'
      },
      setupProfile: {
        recommendedAuthMode: 'self_developed',
        applicationPath: { title: '商家自研（仅本企业小店）' },
        authorization: { perShop: false }
      }
    });
    expect(response.body.data.find((platform: { code: string }) => platform.code === 'pinduoduo')).toMatchObject({
      capabilities: {
        orders: 'conditional',
        products: 'conditional',
        sku: 'conditional',
        refunds: 'conditional',
        customerService: 'unverified'
      }
    });
    expect(response.body.data.find((platform: { code: string }) => platform.code === 'taobao')).toMatchObject({
      setupProfile: {
        recommendedAuthMode: 'official_oauth',
        authorization: {
          warning: expect.stringContaining('不足以拉取淘宝全部数据')
        }
      }
    });
    const jd = response.body.data.find((platform: { code: string }) => platform.code === 'jd');
    expect(jd).toMatchObject({
      capabilities: {
        orders: 'conditional',
        products: 'conditional',
        sku: 'conditional',
        refunds: 'conditional',
        customerService: 'unverified'
      },
      setupProfile: {
        recommendedAuthMode: 'official_oauth',
        applicationPath: { title: '京东 JOS 应用 + 店铺授权' }
      }
    });
    expect(jd.setupProfile.credentialFields).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'appKey', secret: false, required: true }),
      expect.objectContaining({ key: 'appSecret', secret: true, required: true })
    ]));
    expect(jd.setupProfile.credentialFields).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'merchantKey' }),
      expect.objectContaining({ key: 'venderId' })
    ]));
    expect(response.body.data.find((platform: { code: string }) => platform.code === 'xiaohongshu')).toMatchObject({
      setupProfile: {
        applicationPath: { title: 'ARK 沙箱联调 → 生产申请' },
        authorization: { model: expect.stringContaining('服务端签名') }
      }
    });
    const xhsApplicationStep = response.body.data
      .find((platform: { code: string }) => platform.code === 'xiaohongshu')
      .setupProfile.steps.find((step: { key: string }) => step.key === 'application_created');
    expect(xhsApplicationStep).toMatchObject({
      actionUrl: 'https://school.xiaohongshu.com/en/open/contact.html',
      loginRequired: false
    });
    const douyinSteps = response.body.data
      .find((platform: { code: string }) => platform.code === 'douyin')
      .setupProfile.steps;
    expect(douyinSteps.find((step: { key: string }) => step.key === 'eligibility_confirmed').loginRequired).toBe(false);
    expect(douyinSteps.find((step: { key: string }) => step.key === 'application_created').loginRequired).toBe(true);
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
    expect(created.body.data.setupProgress).toMatchObject({
      currentStep: 'eligibility_confirmed',
      checkedItemCount: 0,
      lastSavedAt: null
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

  it('creates a draft with the recommended auth mode for every supported platform', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const recommendedModes = {
      taobao: 'official_oauth',
      tmall: 'self_developed',
      jd: 'official_oauth',
      douyin: 'self_developed',
      weixin_shop: 'self_developed',
      pinduoduo: 'official_oauth',
      xiaohongshu: 'self_developed'
    } as const;

    for (const [platform, authMode] of Object.entries(recommendedModes)) {
      const created = await request(app)
        .post('/api/integration/connectors')
        .set('Authorization', `Bearer ${token}`)
        .send({ platform, displayName: `${platform} 推荐接入`, authMode })
        .expect(201);
      expect(created.body.data).toMatchObject({ platform, authMode });

      const legacyAuthMode = authMode === 'official_oauth' ? 'self_developed' : 'official_oauth';
      await app.locals.stagingDatabase.database
        .prepare('UPDATE integration_connectors SET auth_mode = ? WHERE id = ?')
        .run(legacyAuthMode, created.body.data.id);
      const resumedLegacyDraft = await request(app)
        .get(`/api/integration/connectors/${created.body.data.id}/authorization`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(resumedLegacyDraft.body.data).toMatchObject({
        connector: { authMode: legacyAuthMode },
        setupProfile: { recommendedAuthMode: authMode }
      });
    }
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

    const platformMismatch = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'douyin', displayName: '旧版 OAuth 连接', authMode: 'official_oauth' })
      .expect(400);
    expect(platformMismatch.body.error.code).toBe('INTEGRATION_AUTH_MODE_PLATFORM_MISMATCH');
  });

  it('uses the current JD JOS app credential schema and rejects legacy POP fields', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'jd', displayName: '京东格式校验', authMode: 'official_oauth' })
      .expect(201);

    const rejectedLegacyFields = await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/credentials`)
      .set('Authorization', `Bearer ${token}`)
      .send({ fields: { merchantKey: '12345678901234567890123456789012', venderId: 'jd-vender-1' } })
      .expect(400);
    expect(rejectedLegacyFields.body.error.code).toBe('INTEGRATION_CREDENTIAL_FIELDS_INVALID');

    const authorizationBeforeSave = await request(app)
      .get(`/api/integration/connectors/${created.body.data.id}/authorization`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(authorizationBeforeSave.body.data.credential.configured).toBe(false);

    await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/credentials`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        fields: {
          appKey: 'jd-app-key',
          appSecret: 'jd-app-secret'
        }
      })
      .expect(200);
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

  it('initializes, persists, and reloads a non-secret resumable setup draft', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'taobao', displayName: '可恢复淘宝接入', authMode: 'official_oauth' })
      .expect(201);

    const initial = await request(app)
      .get(`/api/integration/connectors/${created.body.data.id}/authorization`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(initial.body.data.setupDraft).toMatchObject({
      version: 1,
      currentStep: 'eligibility_confirmed',
      checkedItemIds: [],
      revision: 0,
      lastSavedAt: null
    });

    const saved = await saveSetupDraft(
      app,
      token,
      created.body.data.id,
      ['eligibility.confirm-identity', 'eligibility.confirm-mode'],
      'application_created'
    );
    expect(saved.status).toBe(200);
    expect(saved.body.data.setupDraft).toMatchObject({
      currentStep: 'application_created',
      checkedItemIds: ['eligibility.confirm-identity', 'eligibility.confirm-mode'],
      revision: 1,
      lastSavedAt: expect.any(String)
    });
    expect(saved.body.data.connector.setupProgress).toMatchObject({
      currentStep: 'application_created',
      checkedItemCount: 2,
      lastSavedAt: expect.any(String)
    });

    const reloaded = await request(app)
      .get(`/api/integration/connectors/${created.body.data.id}/authorization`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(reloaded.body.data.setupDraft).toMatchObject({
      currentStep: 'application_created',
      checkedItemIds: ['eligibility.confirm-identity', 'eligibility.confirm-mode'],
      revision: 1
    });
  });

  it('strictly rejects sensitive, stale, and unknown setup-draft data', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'douyin', displayName: '抖音草稿校验', authMode: 'self_developed' })
      .expect(201);
    const connectorId = created.body.data.id as string;
    const authorization = await request(app)
      .get(`/api/integration/connectors/${connectorId}/authorization`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const draft = authorization.body.data.setupDraft as { stepStatuses: Record<string, string>; revision: number };
    const base = {
      currentStep: 'eligibility_confirmed',
      checkedItemIds: [],
      stepStatuses: draft.stepStatuses,
      revision: draft.revision
    };

    const secret = 'do-not-store-this-secret';
    const sensitive = await request(app)
      .post(`/api/integration/connectors/${connectorId}/setup-draft`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...base, appSecret: secret })
      .expect(400);
    expect(sensitive.body.error.code).toBe('INTEGRATION_SECRET_ENDPOINT_REQUIRED');
    expect(JSON.stringify(sensitive.body)).not.toContain(secret);

    const unknownCheck = await request(app)
      .post(`/api/integration/connectors/${connectorId}/setup-draft`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...base, checkedItemIds: ['not-a-platform-checklist-item'] })
      .expect(400);
    expect(unknownCheck.body.error.code).toBe('INTEGRATION_SETUP_DRAFT_INVALID');

    await request(app)
      .post(`/api/integration/connectors/${connectorId}/setup-draft`)
      .set('Authorization', `Bearer ${token}`)
      .send(base)
      .expect(200);
    const stale = await request(app)
      .post(`/api/integration/connectors/${connectorId}/setup-draft`)
      .set('Authorization', `Bearer ${token}`)
      .send(base)
      .expect(409);
    expect(stale.body.error.code).toBe('INTEGRATION_SETUP_DRAFT_STALE');
  });

  it('requires the current step checklist before a manager can mark it complete', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'weixin_shop', displayName: '小店步骤校验', authMode: 'self_developed' })
      .expect(201);
    const connectorId = created.body.data.id as string;

    const premature = await request(app)
      .post(`/api/integration/connectors/${connectorId}/authorization/steps`)
      .set('Authorization', `Bearer ${token}`)
      .send({ step: 'eligibility_confirmed', completed: true })
      .expect(400);
    expect(premature.body.error.code).toBe('INTEGRATION_AUTHORIZATION_STEP_CHECKLIST_INCOMPLETE');

    const saved = await saveSetupDraft(
      app,
      token,
      connectorId,
      ['eligibility.confirm-identity', 'eligibility.confirm-mode'],
      'eligibility_confirmed'
    );
    expect(saved.status).toBe(200);
    await request(app)
      .post(`/api/integration/connectors/${connectorId}/authorization/steps`)
      .set('Authorization', `Bearer ${token}`)
      .send({ step: 'eligibility_confirmed', completed: true })
      .expect(200);

    const inconsistentDraft = await saveSetupDraft(
      app,
      token,
      connectorId,
      ['eligibility.confirm-identity'],
      'eligibility_confirmed'
    );
    expect(inconsistentDraft.status).toBe(400);
    expect(inconsistentDraft.body.error.code).toBe('INTEGRATION_SETUP_DRAFT_COMPLETED_STEP_INCONSISTENT');
  });

  it('publishes the manual authorization checklist without exposing credential values', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'douyin', displayName: '抖音官方应用', authMode: 'self_developed' })
      .expect(201);
    await app.locals.stagingDatabase.database.prepare(
      `UPDATE integration_connectors
       SET data_json = jsonb_set(data_json, '{completedAuthorizationSteps}', '["callback_configured","eligibility_confirmed"]'::jsonb)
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
        { key: 'eligibility_confirmed', status: 'pending', completionMode: 'manual' },
        { key: 'application_created', status: 'pending', completionMode: 'manual' },
        { key: 'credentials_saved', status: 'pending', completionMode: 'system' },
        { key: 'permissions_requested', status: 'pending', completionMode: 'manual' },
        { key: 'callback_configured', status: 'pending', completionMode: 'adapter' },
        { key: 'shop_authorized', status: 'pending', completionMode: 'adapter' },
        { key: 'data_validated', status: 'pending', completionMode: 'adapter' },
        { key: 'sync_enabled', status: 'pending', completionMode: 'adapter' }
      ]
    });
    expect(response.body.data.credentialFields).toEqual([
      expect.objectContaining({ key: 'appKey', secret: false, required: true }),
      expect.objectContaining({ key: 'appSecret', secret: true })
    ]);
    expect(response.body.data.setupProfile.officialDocuments).toEqual(
      expect.arrayContaining([expect.objectContaining({ url: expect.stringContaining('op.jinritemai.com') })])
    );
    expect(response.body.data.steps.find((step: { key: string }) => step.key === 'credentials_saved').checklist).toEqual([]);
    expect(JSON.stringify(response.body)).not.toContain('encryptedPayload');

    const partiallyRepaired = await saveSetupDraft(
      app,
      token,
      created.body.data.id,
      ['eligibility.confirm-identity'],
      'eligibility_confirmed'
    );
    expect(partiallyRepaired.status).toBe(200);
    expect(partiallyRepaired.body.data.steps.find((step: { key: string }) => step.key === 'eligibility_confirmed'))
      .toMatchObject({ status: 'pending' });

    const repaired = await saveSetupDraft(
      app,
      token,
      created.body.data.id,
      ['eligibility.confirm-identity', 'eligibility.confirm-mode'],
      'eligibility_confirmed'
    );
    expect(repaired.status).toBe(200);
    expect(repaired.body.data.steps.find((step: { key: string }) => step.key === 'eligibility_confirmed'))
      .toMatchObject({ status: 'completed' });
  });

  it('encrypts platform credentials through a dedicated permission boundary and never echoes them', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const created = await request(app)
      .post('/api/integration/connectors')
      .set('Authorization', `Bearer ${token}`)
      .send({ platform: 'douyin', displayName: '抖音官方应用', authMode: 'self_developed' })
      .expect(201);
    const secret = 'douyin-secret-must-never-echo';

    const saved = await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/credentials`)
      .set('Authorization', `Bearer ${token}`)
      .send({ fields: { appKey: 'douyin-app-1001', appSecret: secret } })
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
    expect(authorization.body.data.steps.find((step: { key: string }) => step.key === 'credentials_saved'))
      .toMatchObject({ key: 'credentials_saved', status: 'completed' });

    await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/credentials`)
      .set('Authorization', `Bearer ${token}`)
      .send({ fields: { appKey: 'douyin-app-1002', appSecret: 'replacement-secret' } })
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
    // Integration setup manager fixture excludes integration.credentials.manage.
    await app.locals.stagingDatabase.database.prepare(
      "UPDATE roles SET permissions_json = (permissions_json::jsonb || '[\"integration.view\",\"integration.manage\"]'::jsonb)::text WHERE id = 'ecommerce_manager'"
    ).run();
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
      .send({ fields: { appKey: 'jd-app-key', appSecret: 'jd-app-secret' } })
      .expect(403);

    const managerDraft = await saveSetupDraft(
      app,
      manager,
      created.body.data.id,
      ['application.prepare-materials', 'application.submit-or-create'],
      'application_created'
    );
    expect(managerDraft.status).toBe(200);
    const step = await request(app)
      .post(`/api/integration/connectors/${created.body.data.id}/authorization/steps`)
      .set('Authorization', `Bearer ${manager}`)
      .send({ step: 'application_created', completed: true })
      .expect(200);
    expect(step.body.data.steps.find((item: { key: string }) => item.key === 'application_created'))
      .toMatchObject({ key: 'application_created', status: 'completed' });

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

    const concurrencyDraft = await saveSetupDraft(
      app,
      token,
      created.body.data.id,
      [
        'application.prepare-materials',
        'application.submit-or-create',
        'permissions.read-only',
        'permissions.record-status'
      ],
      'permissions_requested'
    );
    expect(concurrencyDraft.status).toBe(200);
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
