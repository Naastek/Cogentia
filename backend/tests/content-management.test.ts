import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('内容管理 API', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true });
  });

  async function appForTest(integrationWritesEnabled = true) {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-content-management-'));
    dirs.push(dir);
    const app = await createApp({
      databaseUrl: await testDatabaseUrl(join(dir, 'content.sqlite')),
      integrationWritesEnabled,
      integrationCredentialsKey: Buffer.alloc(32, 31)
    });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    await seedContent(app.locals.stagingDatabase);
    apps.push(app);
    return app;
  }

  async function token(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, password: string) {
    return (await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200)).body.data.token as string;
  }

  async function seedContent(database: StagingDatabase) {
    const run = (sql: string, ...values: unknown[]) => database.database.prepare(sql).run(...values);
    await run("INSERT INTO products(product_id,product_code,product_name,status,data_json) VALUES(?,?,?,?,?),(?,?,?,?,?)", 'P-CONTENT-A', 'CONTENT-A', '内容产品 A', '启用', '{}', 'P-CONTENT-B', 'CONTENT-B', '内容产品 B', '启用', '{}');
    await run("INSERT INTO content_accounts(id,platform,account_name,status,data_json) VALUES(?,?,?,?,?),(?,?,?,?,?)", 'CA-1', 'douyin', '馥植官方号', 'active', '{}', 'CA-2', 'douyin', '馥植测评号', 'active', '{}');
    await run("INSERT INTO content_creators(id,creator_name,creator_type,status,data_json) VALUES(?,?,?,?,?)", 'CC-1', '小满达人', 'selected_alliance', 'active', '{}');
    await run("INSERT INTO content_account_groups(id,name,status,data_json) VALUES(?,?,?,?)", 'CG-1', '核心账号组', 'active', '{}');
    await run("INSERT INTO content_account_group_members(group_id,account_id) VALUES(?,?)", 'CG-1', 'CA-1');
    await run("INSERT INTO content_promotion_scenes(id,name,status) VALUES(?,?,?),(?,?,?)", 'CS-1', '新品冷启动', 'active', 'CS-2', '直播切片', 'active');
    await run("INSERT INTO content_labels(id,name,color,status) VALUES(?,?,?,?),(?,?,?,?)", 'CL-1', '爆款候选', '#f97316', 'active', 'CL-2', '达人分销', '#7c3aed', 'active');
    await run("INSERT INTO content_videos(id,title,account_id,creator_id,ownership_type,product_id,promotion_status,review_status,owner_name,published_at,source_primary,status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?),(?,?,?,?,?,?,?,?,?,?,?,?,?)", 'CV-1', '芝士脆片开箱', 'CA-1', 'CC-1', 'selected_alliance', 'P-CONTENT-A', 'promoted', 'approved', '内容负责人', '2026-08-20T10:00:00Z', 'manual', 'active', '{}', 'CV-2', '官方新品展示', 'CA-2', null, 'self_operated', 'P-CONTENT-B', 'organic', 'approved', '内容负责人', '2026-08-21T10:00:00Z', 'manual', 'active', '{}');
    await run("INSERT INTO content_video_promotion_scenes(video_id,scene_id) VALUES(?,?),(?,?)", 'CV-1', 'CS-1', 'CV-1', 'CS-2');
    await run("INSERT INTO content_video_labels(video_id,label_id) VALUES(?,?),(?,?)", 'CV-1', 'CL-1', 'CV-1', 'CL-2');
    await run("INSERT INTO content_video_external_identities(id,video_id,source_key,external_video_id,verified_at) VALUES(?,?,?,?,?),(?,?,?,?,?)", 'CI-1', 'CV-1', 'manual', 'douyin-video-1', '2026-08-20T12:00:00Z', 'CI-2', 'CV-2', 'douyin_open', 'douyin-video-2', null);
    await run("INSERT INTO content_metric_daily(id,video_id,metric_date,source_key,play_count,like_count,comment_count,share_count,ad_spend_cents,attributed_payment_cents,orders_count,source_fresh_at,coverage_status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?),(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", 'CM-1', 'CV-1', '2026-08-20', 'manual', 1200, 90, 10, 8, 10000, 24000, 4, '2026-08-20T12:00:00Z', 'complete', '{}', 'CM-2', 'CV-2', '2026-08-21', 'manual', 800, 40, 2, 3, 0, 0, 0, '2026-08-21T12:00:00Z', 'complete', '{}');
    const noMetricsHash = hashPassword('NoMetrics123!');
    await run("INSERT INTO roles(id,label,name,permissions_json,data_json) VALUES(?,?,?,?,?)", 'content_read_no_metric', '内容只读脱敏', '内容只读脱敏', JSON.stringify(['content.view']), JSON.stringify({ id: 'content_read_no_metric', permissions: ['content.view'] }));
    await run("INSERT INTO users(id,email,name,role_id,password_hash,status,data_json) VALUES(?,?,?,?,?,?,?)", 'U-CONTENT-NO-METRICS', 'content-read@example.com', '内容只读脱敏', 'content_read_no_metric', noMetricsHash, '启用', JSON.stringify({ id: 'U-CONTENT-NO-METRICS', loginAccount: 'content-read', tokenVersion: 0, passwordResetRequired: false, status: '启用' }));
  }

  it('uses migrated tables, masks sensitive metrics by permission, and keeps zero-spend ROI null', async () => {
    const app = await appForTest();
    await request(app).get('/api/content/dashboard').expect(401);
    const admin = await token(app, 'junyu', 'Admin123321');
    const noMetrics = await token(app, 'content-read', 'NoMetrics123!');
    const forbidden = await token(app, 'caiyan', 'Demo123!');

    await request(app).get('/api/content/dashboard').set('Authorization', `Bearer ${forbidden}`).expect(403);
    const dashboard = await request(app).get('/api/content/dashboard').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(dashboard.body.data.summary).toMatchObject({ videos: 2, playCount: 2000, adSpendCents: 10000, attributedPaymentCents: 24000, paymentRoi: 2.4 });
    expect(dashboard.body.data.trend.map((point: { date: string }) => point.date)).toEqual(['2026-08-20', '2026-08-21']);
    const options = await request(app).get('/api/content/filter-options').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(options.body.data.sourceKinds).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'manual' }), expect.objectContaining({ id: 'douyin_open' })]));
    expect(options.body.data.owners).toEqual([expect.objectContaining({ id: '内容负责人' })]);
    const ownerGroup = await request(app).get('/api/content/groups?groupBy=owner&ownerName=%E5%86%85%E5%AE%B9%E8%B4%9F%E8%B4%A3%E4%BA%BA&dateTo=2026-08-20').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(ownerGroup.body.data.rows).toEqual([expect.objectContaining({ key: '内容负责人', value: '内容负责人', videos: 1, playCount: 1200, likeCount: 90, commentCount: 10, shareCount: 8 })]);
    const visible = await request(app).get('/api/content/videos').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(visible.body.meta.fieldAccess).toEqual({ contentMetrics: true });
    expect(visible.body.data.find((row: { id: string }) => row.id === 'CV-1')).toMatchObject({ identityStatus: 'confirmed', sourceKinds: ['manual'] });
    expect(visible.body.data.find((row: { id: string }) => row.id === 'CV-1').promotionScenes.map((scene: { id: string }) => scene.id).sort()).toEqual(['CS-1', 'CS-2']);
    expect(visible.body.data.find((row: { id: string }) => row.id === 'CV-1').labels.map((label: { id: string }) => label.id).sort()).toEqual(['CL-1', 'CL-2']);
    expect(visible.body.data.find((row: { id: string }) => row.id === 'CV-2')).toMatchObject({ adSpendCents: 0, paymentRoi: null });
    const sortedFirstPage = await request(app).get('/api/content/videos?sortBy=views&sortDirection=asc&page=1&pageSize=1').set('Authorization', `Bearer ${admin}`).expect(200);
    const sortedSecondPage = await request(app).get('/api/content/videos?sortBy=views&sortDirection=asc&page=2&pageSize=1').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(sortedFirstPage.body.data.map((row: { id: string }) => row.id)).toEqual(['CV-2']);
    expect(sortedSecondPage.body.data.map((row: { id: string }) => row.id)).toEqual(['CV-1']);
    const confirmedOnly = await request(app).get('/api/content/videos?identityStatus=confirmed').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(confirmedOnly.body.data.map((row: { id: string }) => row.id)).toEqual(['CV-1']);
    const externalSourceOnly = await request(app).get('/api/content/videos?source=douyin_open').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(externalSourceOnly.body.data.map((row: { id: string }) => row.id)).toEqual(['CV-2']);
    expect(externalSourceOnly.body.data[0].sourceKinds).toEqual(['douyin_open', 'manual']);
    const searchedById = await request(app).get('/api/content/videos?search=CV-1').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(searchedById.body.data.map((row: { id: string }) => row.id)).toEqual(['CV-1']);
    const searchedByProduct = await request(app).get('/api/content/videos?search=%E5%86%85%E5%AE%B9%E4%BA%A7%E5%93%81%20B').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(searchedByProduct.body.data.map((row: { id: string }) => row.id)).toEqual(['CV-2']);
    const publishedOnDay = await request(app).get('/api/content/videos?dateFrom=2026-08-20&dateTo=2026-08-20').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(publishedOnDay.body.data.map((row: { id: string }) => row.id)).toEqual(['CV-1']);
    const masked = await request(app).get('/api/content/videos').set('Authorization', `Bearer ${noMetrics}`).expect(200);
    expect(masked.body.meta.fieldAccess).toEqual({ contentMetrics: false });
    expect(masked.body.data[0]).toMatchObject({ adSpendCents: null, attributedPaymentCents: null, paymentRoi: null });
    expect(masked.body.data.permissions).toEqual(undefined);
    await request(app).get('/api/content/sync-runs').set('Authorization', `Bearer ${noMetrics}`).expect(200);
    await request(app).get('/api/content/sync-runs').set('Authorization', `Bearer ${forbidden}`).expect(403);
  });

  it('replaces the one product and multi-select fields atomically, and makes overlap explicit', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    await request(app).patch('/api/content/videos/CV-1').set('Authorization', `Bearer ${admin}`).send({ productId: 'P-CONTENT-B', sceneIds: ['CS-2'], labelIds: ['CL-2'], reviewStatus: 'reviewed' }).expect(200);
    const detail = await request(app).get('/api/content/videos/CV-1').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(detail.body.data.video).toMatchObject({ productId: 'P-CONTENT-B', reviewStatus: 'reviewed' });
    expect(detail.body.data.scenes.map((scene: { id: string }) => scene.id)).toEqual(['CS-2']);
    expect(detail.body.data.labels.map((label: { id: string }) => label.id)).toEqual(['CL-2']);
    await request(app).patch('/api/content/videos/CV-1').set('Authorization', `Bearer ${admin}`).send({ productId: 'P-CONTENT-A', sceneIds: ['missing-scene'] }).expect(422);
    const unchanged = await request(app).get('/api/content/videos/CV-1').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(unchanged.body.data.video.productId).toBe('P-CONTENT-B');
    expect(unchanged.body.data.scenes.map((scene: { id: string }) => scene.id)).toEqual(['CS-2']);
    await request(app).patch('/api/content/videos/CV-1').set('Authorization', `Bearer ${admin}`).send({ reviewStatus: 'invented-status' }).expect(422);
    const statusUnchanged = await request(app).get('/api/content/videos/CV-1').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(statusUnchanged.body.data.video.reviewStatus).toBe('reviewed');
    const changeLog = await app.locals.stagingDatabase!.database.prepare("SELECT summary_json AS summary FROM content_change_logs WHERE video_id=? AND action='content.video.updated' ORDER BY created_at DESC LIMIT 1").get('CV-1') as { summary: string | Record<string, unknown> };
    const changeSummary = typeof changeLog.summary === 'string' ? JSON.parse(changeLog.summary) as Record<string, unknown> : changeLog.summary;
    expect(changeSummary).toMatchObject({ before: { productId: 'P-CONTENT-A', reviewStatus: 'approved' }, after: { productId: 'P-CONTENT-B', reviewStatus: 'reviewed' } });
    const labels = await request(app).get('/api/content/groups?groupBy=label').set('Authorization', `Bearer ${admin}`).expect(200);
    const scenes = await request(app).get('/api/content/groups?groupBy=promotionScene').set('Authorization', `Bearer ${admin}`).expect(200);
    const sourceGroups = await request(app).get('/api/content/groups?groupBy=source').set('Authorization', `Bearer ${admin}`).expect(200);
    const identityGroups = await request(app).get('/api/content/groups?groupBy=identityStatus').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(labels.body.data.warning).toContain('不可直接相加');
    expect(scenes.body.data.warning).toContain('不可直接相加');
    expect(sourceGroups.body.data.warning).toContain('不可直接相加');
    expect(sourceGroups.body.data.rows.map((row: { value: string }) => row.value)).toEqual(expect.arrayContaining(['douyin_open', 'manual']));
    expect(identityGroups.body.data.rows.map((row: { value: string }) => row.value).sort()).toEqual(['confirmed', 'pending']);
  });

  it('replaces account group members and never calls unconfigured sources connected', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    await app.locals.stagingDatabase!.database.prepare("INSERT INTO content_sync_runs(id,source_key,status,started_at,coverage_status,data_json) VALUES(?,?,?,?,?,?)").run('CSR-MANUAL', 'manual', 'success', '2026-08-20T12:00:00Z', 'manual_only', '{}');
    await request(app).post('/api/content/account-groups').set('Authorization', `Bearer ${admin}`).send({ name: '不可重复组', accountIds: ['CA-1'] }).expect(200);
    await request(app).patch('/api/content/account-groups/CG-1').set('Authorization', `Bearer ${admin}`).send({ name: '不可重复组' }).expect(409);
    await request(app).patch('/api/content/account-groups/CG-1').set('Authorization', `Bearer ${admin}`).send({ accountIds: [] }).expect(422);
    await request(app).patch('/api/content/account-groups/CG-1').set('Authorization', `Bearer ${admin}`).send({ name: '更新核心组', accountIds: ['CA-2'] }).expect(200);
    await request(app).patch('/api/content/account-groups/CG-1').set('Authorization', `Bearer ${admin}`).send({ accountIds: ['missing-account'] }).expect(422);
    const groups = await request(app).get('/api/content/account-groups').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(groups.body.data.rows.find((row: { id: string }) => row.id === 'CG-1')).toMatchObject({ name: '更新核心组', accountIds: ['CA-2'], accountCount: 1 });
    const accounts = await request(app).get('/api/content/accounts').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(accounts.body.data.rows.find((row: { id: string }) => row.id === 'CA-1').groups).toEqual(['不可重复组']);
    expect(accounts.body.data.rows.find((row: { id: string }) => row.id === 'CA-2').groups).toEqual(['更新核心组']);
    expect(accounts.body.data.creators).toEqual([expect.objectContaining({ id: 'CC-1', creatorName: '小满达人', creatorType: 'selected_alliance', videoCount: 1 })]);
    const sources = await request(app).get('/api/content/sources').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(sources.body.data.filter((source: { key: string }) => source.key !== 'manual').every((source: { status: string; integration: string }) => source.status === 'not_configured' && source.integration === 'unconfigured')).toBe(true);
    expect(sources.body.data.find((source: { key: string }) => source.key === 'manual')).toMatchObject({ status: 'available', integration: 'manual' });
    expect(sources.body.data.find((source: { key: string }) => source.key === 'manual').summary).not.toContain('manual_only');
  });

  it('persists source readiness without granting access, connecting a source, or accepting sensitive fields', async () => {
    const app = await appForTest();
    const admin = await token(app, 'junyu', 'Admin123321');
    const contentReader = await token(app, 'content-read', 'NoMetrics123!');
    const setupProgress = {
      developerIdentityVerified: true,
      applicationCreated: true,
      callbackConfigured: false,
      permissionsRequested: false
    };

    await request(app)
      .post('/api/content/sources/douyin_open/readiness')
      .set('Authorization', `Bearer ${contentReader}`)
      .send({ setupProgress })
      .expect(403);
    await request(app)
      .post('/api/content/sources/not-a-source/readiness')
      .set('Authorization', `Bearer ${admin}`)
      .send({ setupProgress })
      .expect(404);
    await request(app)
      .post('/api/content/sources/douyin_open/readiness')
      .set('Authorization', `Bearer ${admin}`)
      .send({ selectedScopes: ['ad_spend'], checklist: {} })
      .expect(422);
    await request(app)
      .post('/api/content/sources/douyin_open/readiness')
      .set('Authorization', `Bearer ${admin}`)
      .send({ setupProgress: { ...setupProgress, applicationCreated: 'yes' } })
      .expect(422);
    await request(app)
      .post('/api/content/sources/douyin_open/readiness')
      .set('Authorization', `Bearer ${admin}`)
      .send({ setupProgress, padding: 'x'.repeat(5 * 1024) })
      .expect(422);
    await request(app)
      .post('/api/content/sources/douyin_open/readiness')
      .set('Authorization', `Bearer ${admin}`)
      .send({ setupProgress, accessToken: 'secret-must-not-be-accepted' })
      .expect(422);
    await request(app)
      .post('/api/content/sources/douyin_open/readiness')
      .set('Authorization', `Bearer ${admin}`)
      .send({ setupProgress: { ...setupProgress, callbackConfigured: true } })
      .expect(422);
    await request(app)
      .post('/api/content/sources/oceanengine/readiness')
      .set('Authorization', `Bearer ${admin}`)
      .send({ setupProgress: { ...setupProgress, developerIdentityVerified: true } })
      .expect(422);

    await app.locals.stagingDatabase!.database.prepare(`INSERT INTO content_source_readiness(source_key, selected_scopes_json, checklist_json)
      VALUES(?,?,?)`).run('douyin_open', JSON.stringify(['legacy_scope']), JSON.stringify({ accountQualified: true }));

    const saved = await request(app)
      .post('/api/content/sources/douyin_open/readiness')
      .set('Authorization', `Bearer ${admin}`)
      .send({ setupProgress })
      .expect(200);
    expect(saved.body.data).toMatchObject({
      sourceKey: 'douyin_open',
      readiness: { setupProgress, updatedAt: expect.any(String) }
    });

    const sources = await request(app).get('/api/content/sources').set('Authorization', `Bearer ${admin}`).expect(200);
    const douyin = sources.body.data.find((source: { key: string }) => source.key === 'douyin_open');
    expect(douyin).toMatchObject({
      status: 'not_configured',
      integration: 'unconfigured',
      configuration: {
        mode: 'standalone',
        groupKey: 'douyin_content_application',
        setupOwnerKey: 'douyin_open',
        badgeLabel: '单独配置',
        officialReference: { verifiedAt: '2026-08-31' }
      },
      dataCoverage: { mode: 'all_supported', scopes: [
        { id: 'account_profile', label: '账号基础', description: expect.any(String) },
        { id: 'video_performance', label: '视频表现', description: expect.any(String) },
        { id: 'engagement_metrics', label: '互动数据', description: expect.any(String) },
        { id: 'follower_metrics', label: '粉丝数据', description: expect.any(String) }
      ] },
      readiness: { setupProgress, updatedAt: expect.any(String) },
      setupGuide: { status: 'verified', verifiedAt: '2026-08-30', portal: { url: 'https://developer.open-douyin.com/' } }
    });
    expect(douyin.setupGuide.steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'callback', location: '应用 → 设置 → 开发配置 → 授权回调地址', blocker: '系统尚未提供有效回调地址，当前不能继续。', completionMode: 'adapter' }),
      expect.objectContaining({ key: 'permissions', location: '应用 → 能力管理', description: '申请账号资料、视频列表、视频表现、互动和粉丝等全部当前可申请的只读内容数据权限；最终以平台审批结果为准。' })
    ]));
    const visibleGuideText = [
      douyin.setupGuide.summary,
      douyin.setupGuide.portal.label,
      douyin.setupGuide.securityNotice,
      ...douyin.setupGuide.steps.flatMap((step: { title: string; location: string; description: string; validation: string; actionLabel: string | null; blocker: string | null; requiredInputs: Array<{ label: string; description: string }> }) => [
        step.title, step.location, step.description, step.validation, step.actionLabel ?? '', step.blocker ?? '', ...step.requiredInputs.flatMap((input) => [input.label, input.description])
      ])
    ].join(' ');
    expect(visibleGuideText).not.toMatch(/Adapter|适配器|端点|user_info|video\.list|video\.data|fans\.data|access token|refresh token/i);
    expect(visibleGuideText).toContain('Client Key（应用标识）');
    expect(douyin.setupGuide.securityNotice).toContain('密钥、令牌、授权码或账号密码');
    expect(douyin).not.toHaveProperty('availableScopes');
    const oceanengine = sources.body.data.find((source: { key: string }) => source.key === 'oceanengine');
    const douyinShop = sources.body.data.find((source: { key: string }) => source.key === 'douyin_shop');
    const selectedAlliance = sources.body.data.find((source: { key: string }) => source.key === 'selected_alliance');
    const miniProgram = sources.body.data.find((source: { key: string }) => source.key === 'douyin_miniprogram');
    const manual = sources.body.data.find((source: { key: string }) => source.key === 'manual');
    expect(oceanengine.readiness).toEqual({
      setupProgress: { developerIdentityVerified: false, applicationCreated: false, callbackConfigured: false, permissionsRequested: false },
      updatedAt: null
    });
    expect(oceanengine).toMatchObject({ configuration: { mode: 'standalone', groupKey: 'oceanengine_application', includedCapabilities: [] } });
    expect(oceanengine.setupGuide).toMatchObject({ status: 'unavailable', steps: [expect.objectContaining({ blocker: expect.any(String), completionMode: 'adapter' })] });
    expect(douyinShop).toMatchObject({ configuration: { mode: 'standalone', groupKey: 'douyin_shop_application', includedCapabilities: expect.arrayContaining(['精选联盟达人分销与结算（需额外权限与授权）']) } });
    expect(selectedAlliance).toMatchObject({ configuration: {
      mode: 'included',
      groupKey: 'douyin_shop_application',
      setupOwnerKey: 'douyin_shop',
      badgeLabel: '复用抖店应用',
      sharedSetup: expect.arrayContaining(['抖店开放平台应用']),
      additionalSetup: expect.arrayContaining(['申请对应精选联盟 API 权限包'])
    } });
    expect(miniProgram).toMatchObject({ configuration: { mode: 'standalone', groupKey: 'douyin_miniprogram_application', badgeLabel: '小程序单独配置' } });
    expect(manual).toMatchObject({ configuration: { mode: 'manual', setupOwnerKey: null, badgeLabel: '无需平台配置', officialReference: null } });
    expect(JSON.stringify(saved.body.data)).not.toMatch(/secret-must-not-be-accepted|access_token/i);
    expect(JSON.stringify(sources.body.data)).not.toContain('secret-must-not-be-accepted');
    const legacy = await app.locals.stagingDatabase!.database.prepare(`SELECT selected_scopes_json AS "selectedScopes", checklist_json AS checklist, setup_progress_json AS "setupProgress"
      FROM content_source_readiness WHERE source_key=?`).get('douyin_open') as { selectedScopes: string; checklist: string; setupProgress: string };
    expect(JSON.parse(legacy.selectedScopes)).toEqual(['legacy_scope']);
    expect(JSON.parse(legacy.checklist)).toEqual({ accountQualified: true });
    expect(JSON.parse(legacy.setupProgress)).toEqual(setupProgress);
    const audit = await app.locals.stagingDatabase!.database.prepare(`SELECT data_json AS data FROM audit_logs
      WHERE action=? ORDER BY created_at DESC LIMIT 1`).get('content.source-readiness.updated') as { data: string };
    const auditData = JSON.parse(audit.data) as Record<string, unknown>;
    expect(auditData).toMatchObject({ coverageMode: 'all_supported', completedSetupStepCount: 2, completedSetupStepKeys: ['developerIdentityVerified', 'applicationCreated'] });
    expect(JSON.stringify(auditData)).not.toMatch(/setupProgress|callbackConfigured|permissionsRequested|secret|token/i);
  });

  it('stores application material encrypted without presenting an external source as connected', async () => {
    const app = await appForTest();
    const admin = await token(app, 'junyu', 'Admin123321');
    const contentReader = await token(app, 'content-read', 'NoMetrics123!');
    await app.locals.stagingDatabase!.database.prepare(
      "UPDATE users SET data_json = jsonb_set(data_json, '{passwordResetRequired}', 'false'::jsonb) WHERE id = ?"
    ).run('U-ECM-01');
    const ecommerceManager = await token(app, 'chenjunquan', 'Demo123!');
    const firstSecret = 'douyin-content-secret-never-return';
    const application = {
      displayName: '抖音内容数据应用',
      fields: { clientKey: 'douyin-content-client-key', clientSecret: firstSecret }
    };

    const initialSources = await request(app).get('/api/content/sources').set('Authorization', `Bearer ${admin}`).expect(200);
    const initialDouyin = initialSources.body.data.find((source: { key: string }) => source.key === 'douyin_open');
    const initialOceanengine = initialSources.body.data.find((source: { key: string }) => source.key === 'oceanengine');
    const initialShop = initialSources.body.data.find((source: { key: string }) => source.key === 'douyin_shop');
    const initialAlliance = initialSources.body.data.find((source: { key: string }) => source.key === 'selected_alliance');
    const initialMiniProgram = initialSources.body.data.find((source: { key: string }) => source.key === 'douyin_miniprogram');
    const initialManual = initialSources.body.data.find((source: { key: string }) => source.key === 'manual');
    expect(initialDouyin.applicationSetup).toMatchObject({
      configurable: true,
      ownerSourceKey: 'douyin_open',
      applicationLabel: '抖音开放平台内容应用',
      credentialFields: [
        { key: 'clientKey', label: 'Client Key', secret: false },
        { key: 'clientSecret', label: 'Client Secret', secret: true }
      ],
      saved: null,
      authorizationAvailable: false
    });
    expect(initialOceanengine.applicationSetup.credentialFields).toEqual([
      { key: 'appId', label: 'APP ID', secret: false },
      { key: 'appSecret', label: 'Secret', secret: true }
    ]);
    expect(initialShop.applicationSetup.credentialFields).toEqual([
      { key: 'appKey', label: 'App Key', secret: false },
      { key: 'appSecret', label: 'App Secret', secret: true }
    ]);
    expect(initialAlliance.applicationSetup).toMatchObject({
      configurable: false,
      ownerSourceKey: 'douyin_shop',
      applicationLabel: '抖店开放平台应用',
      credentialFields: [
        { key: 'appKey', label: 'App Key', secret: false },
        { key: 'appSecret', label: 'App Secret', secret: true }
      ],
      saved: null,
      authorizationAvailable: false
    });
    expect(initialMiniProgram.applicationSetup.credentialFields).toEqual([
      { key: 'appId', label: 'AppID', secret: false },
      { key: 'appSecret', label: 'AppSecret', secret: true }
    ]);
    expect(initialManual.applicationSetup).toMatchObject({ configurable: false, ownerSourceKey: null, credentialFields: [], saved: null, authorizationAvailable: false });

    await request(app)
      .post('/api/content/sources/douyin_open/application')
      .set('Authorization', `Bearer ${ecommerceManager}`)
      .send(application)
      .expect(403);

    const saved = await request(app)
      .post('/api/content/sources/douyin_open/application')
      .set('Authorization', `Bearer ${admin}`)
      .send(application)
      .expect(200);
    expect(saved.body.data).toMatchObject({
      sourceKey: 'douyin_open',
      saved: {
        displayName: '抖音内容数据应用',
        publicIdentifier: 'douyin-content-client-key',
        credentialConfigured: true,
        updatedAt: expect.any(String)
      },
      authorizationAvailable: false
    });
    expect(JSON.stringify(saved.body)).not.toContain(firstSecret);
    expect(JSON.stringify(saved.body)).not.toContain('clientSecret');

    const sourceAfterSave = (await request(app).get('/api/content/sources').set('Authorization', `Bearer ${admin}`).expect(200)).body.data
      .find((source: { key: string }) => source.key === 'douyin_open');
    expect(sourceAfterSave).toMatchObject({
      status: 'not_configured',
      integration: 'unconfigured',
      applicationSetup: {
        saved: {
          displayName: '抖音内容数据应用',
          publicIdentifier: 'douyin-content-client-key',
          credentialConfigured: true
        },
        authorizationAvailable: false
      }
    });
    const readerSource = (await request(app).get('/api/content/sources').set('Authorization', `Bearer ${contentReader}`).expect(200)).body.data
      .find((source: { key: string }) => source.key === 'douyin_open');
    expect(readerSource.applicationSetup).toMatchObject({ credentialConfigured: true, saved: null });
    expect(JSON.stringify(readerSource.applicationSetup)).not.toContain('douyin-content-client-key');
    expect(JSON.stringify(readerSource.applicationSetup)).not.toContain('抖音内容数据应用');
    const stored = await app.locals.stagingDatabase!.database.prepare(
      "SELECT encrypted_payload AS payload FROM content_source_application_credentials WHERE source_key = ? AND status = 'active'"
    ).get('douyin_open') as { payload: string };
    expect(stored.payload).not.toContain(firstSecret);
    expect(stored.payload).not.toContain('douyin-content-client-key');
    const audit = await app.locals.stagingDatabase!.database.prepare(
      "SELECT data_json AS data FROM audit_logs WHERE action = ? ORDER BY at DESC LIMIT 1"
    ).get('content.source-application.saved') as { data: string };
    expect(audit.data).not.toContain(firstSecret);
    expect(audit.data).not.toContain('douyin-content-client-key');

    await request(app)
      .post('/api/content/sources/not-a-source/application')
      .set('Authorization', `Bearer ${admin}`)
      .send(application)
      .expect(404);
    await request(app)
      .post('/api/content/sources/selected_alliance/application')
      .set('Authorization', `Bearer ${admin}`)
      .send(application)
      .expect(409);
    await request(app)
      .post('/api/content/sources/manual/application')
      .set('Authorization', `Bearer ${admin}`)
      .send(application)
      .expect(409);
    const rejected = await request(app)
      .post('/api/content/sources/douyin_open/application')
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...application, accessToken: 'must-not-be-stored' })
      .expect(422);
    expect(JSON.stringify(rejected.body)).not.toContain('must-not-be-stored');

    await request(app)
      .post('/api/content/sources/douyin_open/application')
      .set('Authorization', `Bearer ${admin}`)
      .send({ displayName: '抖音内容数据应用（更新）', fields: { clientKey: 'douyin-content-client-key-v2', clientSecret: 'replacement-secret-never-return' } })
      .expect(200);
    const credentialStatuses = await app.locals.stagingDatabase!.database.prepare(
      "SELECT status, COUNT(*)::integer AS count FROM content_source_application_credentials WHERE source_key = ? GROUP BY status ORDER BY status"
    ).all('douyin_open') as Array<{ status: string; count: number }>;
    expect(credentialStatuses).toEqual([{ status: 'active', count: 1 }, { status: 'superseded', count: 1 }]);
  });

  it('rolls back application credentials when audit logging fails and serializes concurrent replacements', async () => {
    const app = await appForTest();
    const admin = await token(app, 'junyu', 'Admin123321');
    const database = app.locals.stagingDatabase as StagingDatabase;
    await database.query(`CREATE OR REPLACE FUNCTION reject_content_application_audit() RETURNS trigger AS $$
      BEGIN
        IF NEW.action = 'content.source-application.saved' THEN
          RAISE EXCEPTION 'forced content application audit failure';
        END IF;
        RETURN NEW;
      END;
    $$ LANGUAGE plpgsql`);
    await database.query(`CREATE TRIGGER reject_content_application_audit_trigger
      BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_content_application_audit()`);

    await request(app)
      .post('/api/content/sources/douyin_open/application')
      .set('Authorization', `Bearer ${admin}`)
      .send({ displayName: '应回滚的应用', fields: { clientKey: 'rollback-client-key', clientSecret: 'rollback-client-secret' } })
      .expect(500);
    expect((await database.query<{ count: number }>(
      "SELECT COUNT(*)::integer AS count FROM content_source_applications WHERE source_key = 'douyin_open'"
    )).rows[0]?.count).toBe(0);
    expect((await database.query<{ count: number }>(
      "SELECT COUNT(*)::integer AS count FROM content_source_application_credentials WHERE source_key = 'douyin_open'"
    )).rows[0]?.count).toBe(0);

    await database.query('DROP TRIGGER reject_content_application_audit_trigger ON audit_logs');
    await database.query('DROP FUNCTION reject_content_application_audit()');
    await Promise.all([
      request(app).post('/api/content/sources/douyin_open/application').set('Authorization', `Bearer ${admin}`)
        .send({ displayName: '并发应用甲', fields: { clientKey: 'concurrent-client-key-a', clientSecret: 'concurrent-client-secret-a' } }).expect(200),
      request(app).post('/api/content/sources/douyin_open/application').set('Authorization', `Bearer ${admin}`)
        .send({ displayName: '并发应用乙', fields: { clientKey: 'concurrent-client-key-b', clientSecret: 'concurrent-client-secret-b' } }).expect(200)
    ]);
    const statuses = (await database.query<{ status: string; count: number }>(`SELECT status, COUNT(*)::integer AS count
      FROM content_source_application_credentials WHERE source_key = 'douyin_open' GROUP BY status ORDER BY status`)).rows;
    expect(statuses).toEqual([{ status: 'active', count: 1 }, { status: 'superseded', count: 1 }]);
  });

  it('keeps content application writes unavailable when integration writes are disabled', async () => {
    const app = await appForTest(false);
    const admin = await token(app, 'junyu', 'Admin123321');
    await request(app)
      .post('/api/content/sources/douyin_open/application')
      .set('Authorization', `Bearer ${admin}`)
      .send({ displayName: '不应写入的应用', fields: { clientKey: 'client-key', clientSecret: 'client-secret' } })
      .expect(404);
  });

  it('uses one effective source per metric field and does not double-count same-day source rows', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321'); const database = app.locals.stagingDatabase!;
    const run = (sql: string, ...values: unknown[]) => database.database.prepare(sql).run(...values);
    await run("INSERT INTO content_metric_daily(id,video_id,metric_date,source_key,play_count,like_count,comment_count,share_count,ad_spend_cents,attributed_payment_cents,orders_count,coverage_status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?),(?,?,?,?,?,?,?,?,?,?,?,?,?),(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      'CM-3', 'CV-1', '2026-08-20', 'selected_alliance', 2000, null, 20, null, null, null, null, 'complete', '{}',
      'CM-4', 'CV-1', '2026-08-20', 'oceanengine', 9000, null, null, null, 0, null, null, 'complete', '{}',
      'CM-5', 'CV-1', '2026-08-20', 'douyin_shop', null, null, null, null, null, 30000, 5, 'complete', '{}');
    const list = await request(app).get('/api/content/videos?search=CV-1').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(list.body.data[0]).toMatchObject({ playCount: 2000, likeCount: 90, commentCount: 20, shareCount: 8, adSpendCents: 0, attributedPaymentCents: 30000, ordersCount: 5, paymentRoi: null });
    const dashboard = await request(app).get('/api/content/dashboard?dateFrom=2026-08-20&dateTo=2026-08-20').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(dashboard.body.data.summary).toMatchObject({ videos: 1, playCount: 2000, adSpendCents: 0, attributedPaymentCents: 30000, paymentRoi: null });
    expect(dashboard.body.data.trend).toEqual([expect.objectContaining({ date: '2026-08-20', playCount: 2000, adSpendCents: 0, attributedPaymentCents: 30000 })]);
    const groups = await request(app).get('/api/content/groups?groupBy=account&dateFrom=2026-08-20&dateTo=2026-08-20').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(groups.body.data.rows).toEqual([expect.objectContaining({ videos: 1, playCount: 2000, likeCount: 90, commentCount: 20, shareCount: 8, adSpendCents: 0, attributedPaymentCents: 30000, paymentRoi: null })]);
  });

  it('keeps unavailable natural and financial fields null while preserving a real zero', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321'); const database = app.locals.stagingDatabase!;
    const run = (sql: string, ...values: unknown[]) => database.database.prepare(sql).run(...values);
    await run("INSERT INTO content_videos(id,title,account_id,ownership_type,promotion_status,review_status,published_at,source_primary,status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?),(?,?,?,?,?,?,?,?,?,?)",
      'CV-MISSING', '缺失投流与支付', 'CA-1', 'self_operated', 'organic', 'pending', '2026-08-23T10:00:00Z', 'manual', 'active', '{}',
      'CV-PARTIAL', '只有投流消耗', 'CA-2', 'self_operated', 'promoting', 'pending', '2026-08-24T10:00:00Z', 'manual', 'active', '{}');
    await run("INSERT INTO content_videos(id,title,account_id,ownership_type,promotion_status,review_status,published_at,source_primary,status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?)",
      'CV-ZERO-PLAY', '真实零播放', 'CA-1', 'self_operated', 'organic', 'pending', '2026-08-25T10:00:00Z', 'manual', 'active', '{}');
    await run("INSERT INTO content_metric_daily(id,video_id,metric_date,source_key,play_count,like_count,comment_count,share_count,ad_spend_cents,attributed_payment_cents,orders_count,coverage_status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?),(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      'CM-MISSING', 'CV-MISSING', '2026-08-23', 'manual', 300, null, 1, 2, null, null, null, 'partial', '{}',
      'CM-PARTIAL', 'CV-PARTIAL', '2026-08-24', 'manual', 400, 20, 3, 4, 1000, null, null, 'partial', '{}');
    await run("INSERT INTO content_metric_daily(id,video_id,metric_date,source_key,play_count,like_count,comment_count,share_count,ad_spend_cents,attributed_payment_cents,orders_count,coverage_status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?),(?,?,?,?,?,?,?,?,?,?,?,?,?)",
      'CM-PARTIAL-PLAY-MISSING', 'CV-PARTIAL', '2026-08-25', 'manual', null, 2, 1, 1, 0, null, null, 'partial', '{}',
      'CM-ZERO-PLAY', 'CV-ZERO-PLAY', '2026-08-25', 'manual', 0, 0, 0, 0, 0, 0, 0, 'complete', '{}');

    const list = await request(app).get('/api/content/videos?search=CV-MISSING,CV-PARTIAL').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(list.body.data.find((row: { id: string }) => row.id === 'CV-MISSING')).toMatchObject({ playCount: 300, likeCount: null, commentCount: 1, shareCount: 2, adSpendCents: null, attributedPaymentCents: null, ordersCount: null, paymentRoi: null });
    expect(list.body.data.find((row: { id: string }) => row.id === 'CV-PARTIAL')).toMatchObject({ playCount: null, adSpendCents: 1000, attributedPaymentCents: null, ordersCount: null, paymentRoi: null });

    const missingDashboard = await request(app).get('/api/content/dashboard?search=CV-MISSING').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(missingDashboard.body.data.summary).toMatchObject({ playCount: 300, likeCount: null, commentCount: 1, shareCount: 2, adSpendCents: null, attributedPaymentCents: null, ordersCount: null, paymentRoi: null });
    expect(missingDashboard.body.data.trend).toEqual([expect.objectContaining({ adSpendCents: null, attributedPaymentCents: null })]);
    const missingGroups = await request(app).get('/api/content/groups?groupBy=account&search=CV-MISSING').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(missingGroups.body.data.rows).toEqual([expect.objectContaining({ playCount: 300, likeCount: null, commentCount: 1, shareCount: 2, adSpendCents: null, attributedPaymentCents: null, paymentRoi: null })]);

    const partialDashboard = await request(app).get('/api/content/dashboard?search=CV-PARTIAL').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(partialDashboard.body.data.summary).toMatchObject({ playCount: null, adSpendCents: 1000, attributedPaymentCents: null, ordersCount: null, paymentRoi: null });
    expect(partialDashboard.body.data.trend).toEqual([expect.objectContaining({ date: '2026-08-24', playCount: 400, adSpendCents: 1000, attributedPaymentCents: null }), expect.objectContaining({ date: '2026-08-25', playCount: null, adSpendCents: 0, attributedPaymentCents: null })]);

    const ranked = await request(app).get('/api/content/dashboard?search=CV-PARTIAL,CV-ZERO-PLAY').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(ranked.body.data.rankings.map((row: { id: string }) => row.id)).toEqual(['CV-ZERO-PLAY', 'CV-PARTIAL']);
    const sorted = await request(app).get('/api/content/videos?search=CV-PARTIAL,CV-ZERO-PLAY&sortBy=views&sortDirection=desc').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(sorted.body.data.map((row: { id: string }) => row.id)).toEqual(['CV-ZERO-PLAY', 'CV-PARTIAL']);

    const zeroSpend = await request(app).get('/api/content/videos?search=CV-2').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(zeroSpend.body.data[0]).toMatchObject({ adSpendCents: 0, attributedPaymentCents: 0, ordersCount: 0, paymentRoi: null });
  });

  it('requires every external identity to be confirmed and never leaks sync messages', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321'); const database = app.locals.stagingDatabase!;
    await database.database.prepare("INSERT INTO content_video_external_identities(id,video_id,source_key,external_video_id,verification_status,verification_method,verified_by) VALUES(?,?,?,?,?,?,?)").run('CI-3', 'CV-1', 'douyin_open', 'douyin-video-1-copy', 'pending', 'manual_review', null);
    await database.database.prepare("INSERT INTO content_sync_runs(id,source_key,status,started_at,coverage_status,message,data_json) VALUES(?,?,?,?,?,?,?)").run('CSR-1', 'douyin_open', 'failed', '2026-08-20T12:00:00Z', 'partial', 'access_token=secret-should-never-leak', '{}');
    const detail = await request(app).get('/api/content/videos/CV-1').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(detail.body.data.video.identityStatus).toBe('pending');
    expect(detail.body.data.identities).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'douyin_open', status: 'pending', verificationMethod: 'manual_review', verifiedBy: null })]));
    const sources = await request(app).get('/api/content/sources').set('Authorization', `Bearer ${admin}`).expect(200);
    const runs = await request(app).get('/api/content/sync-runs').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(JSON.stringify(sources.body.data)).not.toContain('secret-should-never-leak');
    expect(JSON.stringify(runs.body.data)).not.toContain('secret-should-never-leak');
    expect(runs.body.data.rows[0]).toMatchObject({ sourceKey: 'douyin_open', summary: expect.stringContaining('同步未完成') });
    expect(runs.body.data.rows[0].message).toBeUndefined();
  });

  it('groups same-name entities by stable id and returns saved-view config immediately', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321'); const noMetrics = await token(app, 'content-read', 'NoMetrics123!'); const database = app.locals.stagingDatabase!;
    await database.database.prepare("INSERT INTO content_accounts(id,platform,account_name,status,data_json) VALUES(?,?,?,?,?)").run('CA-3', 'douyin', '馥植官方号', 'active', '{}');
    await database.database.prepare("INSERT INTO content_videos(id,title,account_id,ownership_type,promotion_status,review_status,published_at,source_primary,status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?)").run('CV-3', '同名账号视频', 'CA-3', 'self_operated', 'organic', 'pending', '2026-08-22T10:00:00Z', 'manual', 'active', '{}');
    const accountGroups = await request(app).get('/api/content/groups?groupBy=account').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(accountGroups.body.data.rows.filter((row: { value: string }) => row.value === '馥植官方号').map((row: { key: string }) => row.key).sort()).toEqual(['CA-1', 'CA-3']);
    const config = { filters: { productIds: ['P-CONTENT-A'] }, groupBy: 'product' };
    const created = await request(app).post('/api/content/saved-views').set('Authorization', `Bearer ${admin}`).send({ name: '产品视图', viewKind: 'videos', config }).expect(200);
    expect(created.body.data).toMatchObject({ name: '产品视图', viewKind: 'videos', config, isShared: false });
    await request(app).post('/api/content/saved-views').set('Authorization', `Bearer ${admin}`).send({ name: '越权共享', viewKind: 'videos', config, isShared: true }).expect(422);
    await request(app).post('/api/content/saved-views').set('Authorization', `Bearer ${admin}`).send({ name: '超大配置', viewKind: 'videos', config: { value: 'x'.repeat(17 * 1024) } }).expect(422);
    const ownViews = await request(app).get('/api/content/saved-views').set('Authorization', `Bearer ${admin}`).expect(200);
    const otherViews = await request(app).get('/api/content/saved-views').set('Authorization', `Bearer ${noMetrics}`).expect(200);
    expect(ownViews.body.data.rows).toEqual([expect.objectContaining({ name: '产品视图', isShared: false })]);
    expect(otherViews.body.data.rows).toEqual([]);
  });
});
