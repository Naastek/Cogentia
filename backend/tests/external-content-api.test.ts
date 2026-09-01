import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { contentAnalysisMetricCatalog } from '../src/workflows/contentAnalysis.js';
import { queryForAvailableContentSources } from '../src/workflows/integrations/externalContent.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

describe('external content API', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-external-content-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'external-content.sqlite')) });
    apps.push(app);
    const db = app.locals.stagingDatabase as StagingDatabase;
    await seedDefaultTestUsers(db);
    const admin = (await request(app).post('/api/auth/login')
      .send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
    return { app, db, admin };
  }

  async function createKey(
    app: Awaited<ReturnType<typeof createApp>>,
    admin: string,
    scopes: string[],
    name = '内容数据读取'
  ) {
    return (await request(app).post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name, purpose: 'external_api', expiresInDays: 30, scopes })
      .expect(201)).body.data as { id: string; secret: string; scopes: string[] };
  }

  async function seedContent(db: StagingDatabase) {
    await db.database.prepare(`INSERT INTO content_accounts
      (id, platform, account_name, account_handle, status, data_json)
      VALUES ('CA-EXT', 'douyin', '接口内容账号', 'content-api', 'active', '{}')`).run();
    await db.database.prepare(`INSERT INTO content_videos
      (id, title, account_id, ownership_type, promotion_status, review_status, owner_name, published_at, source_primary, status, data_json)
      VALUES
        ('CV-EXT-1', '内容接口视频一', 'CA-EXT', 'self_operated', 'promoting', 'reviewed', '内容负责人', '2026-08-20T10:00:00Z', 'manual', 'active', '{}'),
        ('CV-EXT-2', '内容接口视频二', 'CA-EXT', 'self_operated', 'organic', 'pending', '内容负责人', '2026-08-21T10:00:00Z', 'manual', 'active', '{}')`).run();
    await db.database.prepare(`INSERT INTO content_metric_daily
      (id, video_id, metric_date, source_key, play_count, like_count, comment_count, share_count,
       ad_spend_cents, attributed_payment_cents, orders_count, source_fresh_at, coverage_status, data_json)
      VALUES
        ('CM-EXT-1', 'CV-EXT-1', '2026-08-20', 'manual', 1200, 90, 10, 8, 10000, 24000, 4, '2026-08-20T12:00:00Z', 'complete', '{}'),
        ('CM-EXT-2', 'CV-EXT-2', '2026-08-21', 'manual', 800, 40, 2, 3, 0, 0, 0, '2026-08-21T12:00:00Z', 'complete', '{}')`).run();
    await db.database.prepare(`INSERT INTO content_sync_runs
      (id, source_key, status, started_at, finished_at, freshness_at, coverage_status, records_read, records_written, message, data_json)
      VALUES
        ('CSR-EXT-MANUAL', 'manual', 'success', '2026-08-20T12:00:00Z', '2026-08-20T12:01:00Z', '2026-08-20T12:01:00Z', 'manual_only', 2, 2, NULL, '{}'),
        ('CSR-EXT-DY', 'douyin_open', 'failed', '2026-08-20T12:00:00Z', '2026-08-20T12:01:00Z', NULL, 'partial', 0, 0, 'access_token=must-never-leak', '{}')`).run();
  }

  const sensitiveAnalysisMetricKeys = contentAnalysisMetricCatalog
    .filter((metric) => metric.sensitive)
    .map((metric) => metric.key)
    .sort();

  it('keeps an allowed requested source narrow while an omitted source covers all available sources', () => {
    const connectedWithManual = {
      status: 'connected' as const,
      externalSourcesConfigured: true,
      connectedExternalSourceKeys: ['douyin_open'] as Array<'douyin_open'>,
      manualStatus: 'available',
      note: 'test'
    };
    expect(queryForAvailableContentSources({ source: 'douyin_open' }, connectedWithManual))
      .toEqual({ source: 'douyin_open' });
    expect(queryForAvailableContentSources({}, connectedWithManual))
      .toEqual({ source: 'douyin_open,manual' });
    expect(queryForAvailableContentSources({ source: 'oceanengine' }, connectedWithManual)).toBeNull();
  });

  it('exposes an empty but explicit content contract before any source is connected', async () => {
    const { app, db, admin } = await setup();
    const key = await createKey(app, admin, ['content.read']);

    const catalog = await request(app).get('/api/integration/api-key-scopes')
      .set('Authorization', `Bearer ${admin}`).expect(200);
    expect(catalog.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'content.read', sensitive: false, grantable: true, requiresScopes: [] }),
      expect.objectContaining({ id: 'content.metrics.read', sensitive: true, grantable: true, requiresScopes: ['content.read'] })
    ]));

    const capabilities = await request(app).get('/api/external/v1/capabilities')
      .set('X-API-Key', key.secret).expect(200);
    expect(capabilities.body.data.endpoints).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: '/api/external/v1/content-videos', requiredScope: 'content.read', supplementaryScope: 'content.metrics.read' }),
      expect.objectContaining({ path: '/api/external/v1/content-metrics', requiredScope: 'content.read' }),
      expect.objectContaining({
        path: '/api/external/v1/content-facts', requiredScope: 'content.read', supplementaryScope: 'content.metrics.read', optionalQuery: expect.arrayContaining(['reportType', 'contentId']),
        pagination: expect.objectContaining({ defaultPageSize: 100, maximumPageSize: 100, maximumPage: 10_000 }),
        analysisCatalog: expect.objectContaining({
          reportTypes: expect.arrayContaining([expect.objectContaining({ reportType: 'self_commerce_video_period', metricKeys: expect.arrayContaining(['completionRate']) })]),
          metrics: expect.arrayContaining([expect.objectContaining({ key: 'adSpendCents', sensitive: true })])
        })
      }),
      expect.objectContaining({
        path: '/api/external/v1/content-entities', requiredScope: 'content.read', supplementaryScope: 'content.metrics.read', optionalQuery: expect.arrayContaining(['contentId', 'page', 'pageSize']),
        pagination: expect.objectContaining({ defaultPageSize: 100, maximumPageSize: 100, maximumPage: 10_000 })
      }),
      expect.objectContaining({
        path: '/api/external/v1/content-analytics', requiredScope: 'content.read', supplementaryScope: 'content.metrics.read', requiredQuery: ['reportType', 'metricKey'],
        optionalQuery: expect.arrayContaining(['page', 'pageSize']),
        pagination: expect.objectContaining({ defaultPageSize: 100, maximumPageSize: 100, maximumPage: 10_000 }),
        analysisCatalog: expect.objectContaining({ reportTypes: expect.any(Array), metrics: expect.any(Array) })
      }),
      expect.objectContaining({ path: '/api/external/v1/content-sources', requiredScope: 'content.read' })
    ]));

    const videos = await request(app).get('/api/external/v1/content-videos?page=1&pageSize=10')
      .set('X-API-Key', key.secret).expect(200);
    expect(videos.body.data).toMatchObject({
      rows: [],
      pagination: { total: 0, page: 1, pageSize: 10, totalPages: 0, returned: 0, hasMore: false, nextPage: null },
      sourceAvailability: { status: 'not_configured', externalSourcesConfigured: false, manualStatus: 'not_configured' },
      metricAccess: { sensitiveMetrics: 'masked', requiredScope: 'content.metrics.read' }
    });
    const factCapability = capabilities.body.data.endpoints.find((endpoint: { path: string }) => endpoint.path === '/api/external/v1/content-facts');
    expect(JSON.stringify(factCapability)).not.toContain('raw_json');

    await request(app).get('/api/external/v1/content-facts?reportType=unknown_report')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('CONTENT_ANALYSIS_REPORT_TYPE_INVALID'));
    await request(app).get('/api/external/v1/content-facts?reportType=natural_works&dateFrom=2026-02-31')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('CONTENT_ANALYSIS_DATE_INVALID'));
    await request(app).get('/api/external/v1/content-facts?reportType=natural_works&dateFrom=2026-08-01&dateFrom=2026-08-02')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('CONTENT_ANALYSIS_QUERY_INVALID'));
    await request(app).get('/api/external/v1/content-analytics?reportType=natural_works&metricKey=playCount&metricKey=likeCount')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('CONTENT_ANALYSIS_QUERY_INVALID'));
    await request(app).get('/api/external/v1/content-facts?reportType=natural_works&unknownSelector=1')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('CONTENT_ANALYSIS_QUERY_UNKNOWN'));
    await request(app).get('/api/external/v1/content-analytics?reportType=natural_works&metricKey=playCount&unknownSelector=1')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('CONTENT_ANALYSIS_QUERY_UNKNOWN'));
    await request(app).get('/api/external/v1/content-analytics?reportType=natural_works&metricKey=playCount&page=10001')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_PAGE_TOO_LARGE'));
    await request(app).get('/api/external/v1/content-entities?contentId=one&contentId=two')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('CONTENT_ANALYSIS_QUERY_INVALID'));
    await request(app).get('/api/external/v1/content-entities?page=10001')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_PAGE_TOO_LARGE'));
    await request(app).get('/api/external/v1/content-entities?pageSize=101')
      .set('X-API-Key', key.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_PAGESIZE_TOO_LARGE'));
    const entities = await request(app).get('/api/external/v1/content-entities?page=1&pageSize=10')
      .set('X-API-Key', key.secret).expect(200);
    expect(entities.body.data).toMatchObject({
      rows: [],
      pagination: { total: 0, page: 1, pageSize: 10, totalPages: 0, returned: 0, hasMore: false, nextPage: null },
      sourceAvailability: { status: 'not_configured' }
    });

    const metrics = await request(app).get('/api/external/v1/content-metrics')
      .set('X-API-Key', key.secret).expect(200);
    expect(metrics.body.data).toMatchObject({
      summary: { videos: 0, accounts: 0, playCount: 0, adSpendCents: null, attributedPaymentCents: null, paymentRoi: null },
      coverage: { status: 'not_available' },
      sourceAvailability: { status: 'not_configured' },
      metricAccess: { sensitiveMetrics: 'masked' }
    });

    await seedContent(db);
    await db.database.prepare('DELETE FROM content_sync_runs').run();
    const unconfirmedVideos = await request(app).get('/api/external/v1/content-videos?page=1&pageSize=10')
      .set('X-API-Key', key.secret).expect(200);
    expect(unconfirmedVideos.body.data).toMatchObject({
      rows: [],
      pagination: { total: 0, returned: 0 },
      sourceAvailability: { status: 'not_configured' }
    });
    const unconfirmedMetrics = await request(app).get('/api/external/v1/content-metrics')
      .set('X-API-Key', key.secret).expect(200);
    expect(unconfirmedMetrics.body.data).toMatchObject({
      summary: { videos: 0, playCount: 0, adSpendCents: null, attributedPaymentCents: null, ordersCount: null },
      trend: [],
      groupRows: [],
      rankings: [],
      freshness: { latestAt: null, status: 'not_available' },
      coverage: { status: 'not_available' },
      sourceAvailability: { status: 'not_configured' }
    });
  });

  it('keeps sensitive content metrics masked until the supplementary scope is granted', async () => {
    const { app, db, admin } = await setup();
    await seedContent(db);
    const key = await createKey(app, admin, ['content.read']);

    const masked = await request(app).get('/api/external/v1/content-videos?q=视频一')
      .set('X-API-Key', key.secret).expect(200);
    expect(masked.body.data.rows).toHaveLength(1);
    expect(masked.body.data.rows[0]).toMatchObject({
      id: 'CV-EXT-1', playCount: 1200, likeCount: 90,
      adSpendCents: null, attributedPaymentCents: null, ordersCount: null, paymentRoi: null
    });
    expect(masked.body.data.sourceAvailability).toMatchObject({ status: 'manual_only', externalSourcesConfigured: false });

    await request(app).patch(`/api/integration/api-keys/${key.id}/scopes`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ scopes: ['content.read', 'content.metrics.read'] }).expect(200);

    const visible = await request(app).get('/api/external/v1/content-metrics?groupBy=source')
      .set('X-API-Key', key.secret).expect(200);
    expect(visible.body.data).toMatchObject({
      summary: { videos: 2, playCount: 2000, adSpendCents: 10000, attributedPaymentCents: 24000, ordersCount: 4, paymentRoi: 2.4 },
      metricAccess: { sensitiveMetrics: 'available', maskedFields: [] },
      grouping: { field: 'source', overlapping: true }
    });

    const sources = await request(app).get('/api/external/v1/content-sources')
      .set('X-API-Key', key.secret).expect(200);
    expect(sources.body.data.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'douyin_open', status: 'not_configured', lastRunStatus: 'failed' }),
      expect.objectContaining({ key: 'manual', status: 'available', coverage: 'manual_only' })
    ]));
    expect(JSON.stringify(sources.body)).not.toContain('access_token');
    expect(JSON.stringify(sources.body)).not.toContain('must-never-leak');
  });

  it('fails closed for an unconfigured external source even when manual content has a platform identity', async () => {
    const { app, db, admin } = await setup();
    await seedContent(db);
    await db.database.prepare(`INSERT INTO content_video_external_identities
      (id, video_id, source_key, external_video_id, verification_status)
      VALUES ('CVE-EXT-DY-PENDING', 'CV-EXT-1', 'douyin_open', 'external-video-1', 'pending')`).run();
    const key = await createKey(app, admin, ['content.read', 'content.metrics.read']);

    const platformVideos = await request(app).get('/api/external/v1/content-videos?source=douyin_open&page=1&pageSize=10')
      .set('X-API-Key', key.secret).expect(200);
    expect(platformVideos.body.data).toMatchObject({
      rows: [],
      pagination: { total: 0, returned: 0 },
      sourceAvailability: { status: 'manual_only', externalSourcesConfigured: false }
    });

    const platformMetrics = await request(app).get('/api/external/v1/content-metrics?source=douyin_open')
      .set('X-API-Key', key.secret).expect(200);
    expect(platformMetrics.body.data).toMatchObject({
      summary: { videos: 0, playCount: 0, adSpendCents: null, attributedPaymentCents: null, ordersCount: null },
      trend: [],
      groupRows: [],
      rankings: [],
      coverage: { status: 'not_available' },
      sourceAvailability: { status: 'manual_only', externalSourcesConfigured: false }
    });

    const mixedEvidenceVideos = await request(app).get('/api/external/v1/content-videos?page=1&pageSize=10')
      .set('X-API-Key', key.secret).expect(200);
    expect(mixedEvidenceVideos.body.data).toMatchObject({
      rows: [],
      pagination: { total: 0, returned: 0 },
      sourceAvailability: { status: 'manual_only' }
    });

    const mixedEvidenceMetrics = await request(app).get('/api/external/v1/content-metrics')
      .set('X-API-Key', key.secret).expect(200);
    expect(mixedEvidenceMetrics.body.data).toMatchObject({
      summary: { videos: 0, playCount: 0 },
      trend: [],
      groupRows: [],
      rankings: []
    });

    const anotherUnconfiguredSource = await request(app).get('/api/external/v1/content-videos?source=oceanengine&page=1&pageSize=10')
      .set('X-API-Key', key.secret).expect(200);
    expect(anotherUnconfiguredSource.body.data).toMatchObject({ rows: [], pagination: { total: 0, returned: 0 } });
  });

  it('keeps internal source readiness out of the external source contract', async () => {
    const { app, admin } = await setup();
    await request(app).post('/api/content/sources/douyin_open/readiness')
      .set('Authorization', `Bearer ${admin}`)
      .send({
        setupProgress: {
          developerIdentityVerified: true,
          applicationCreated: true,
          callbackConfigured: false,
          permissionsRequested: false
        }
      }).expect(200);
    const key = await createKey(app, admin, ['content.read']);

    const sources = await request(app).get('/api/external/v1/content-sources')
      .set('X-API-Key', key.secret).expect(200);
    const douyin = sources.body.data.rows.find((row: { key: string }) => row.key === 'douyin_open');
    expect(douyin).toMatchObject({ key: 'douyin_open', status: 'not_configured', integration: 'unconfigured' });
    expect(douyin).not.toHaveProperty('readiness');
    expect(douyin).not.toHaveProperty('availableScopes');
    expect(douyin).not.toHaveProperty('dataCoverage');
    expect(douyin).not.toHaveProperty('setupGuide');
    expect(JSON.stringify(sources.body)).not.toContain('developerIdentityVerified');
    expect(JSON.stringify(sources.body)).not.toContain('video_performance');
  });

  it('enforces content scope dependencies, authorization, and bounded query validation', async () => {
    const { app, admin } = await setup();
    await request(app).post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '缺少基础内容范围', purpose: 'external_api', expiresInDays: 30, scopes: ['content.metrics.read'] })
      .expect(422)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_SCOPE_DEPENDENCY_MISSING'));

    const salesKey = await createKey(app, admin, ['sales.metrics.read'], '非内容密钥');
    await request(app).get('/api/external/v1/content-videos')
      .set('X-API-Key', salesKey.secret).expect(403)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_SCOPE_FORBIDDEN'));

    const contentKey = await createKey(app, admin, ['content.read'], '内容查询校验');
    await request(app).get('/api/external/v1/content-videos?pageSize=101')
      .set('X-API-Key', contentKey.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_PAGESIZE_TOO_LARGE'));
    await request(app).get('/api/external/v1/content-metrics?publishedFrom=2026-08-31&publishedTo=2026-08-01')
      .set('X-API-Key', contentKey.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_CONTENT_DATE_RANGE_INVALID'));
  });

  it('invalidates content pagination when any exposed content fact changes', async () => {
    const { app, db, admin } = await setup();
    await seedContent(db);
    const key = await createKey(app, admin, ['content.read']);
    const first = await request(app).get('/api/external/v1/content-videos?page=1&pageSize=1')
      .set('X-API-Key', key.secret).expect(200);
    expect(first.body.data.pagination).toMatchObject({ total: 2, hasMore: true, nextPage: 2 });
    const revision = first.body.meta.dataRevision as string;

    await db.database.prepare("UPDATE content_videos SET title = '分页期间变更' WHERE id = 'CV-EXT-2'").run();
    await request(app).get(`/api/external/v1/content-videos?page=2&pageSize=1&dataRevision=${encodeURIComponent(revision)}`)
      .set('X-API-Key', key.secret).expect(409)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_DATA_REVISION_CHANGED'));
  });

  it('exports current analysis facts without raw JSON, masks sensitive values, and keeps a period rate as an observation', async () => {
    const { app, db, admin } = await setup();
    await db.database.prepare(`INSERT INTO content_import_batches
      (id,transport,origin_platform,report_type,report_level,source_filename,source_fingerprint,schema_version,status,storage_stage,accepted_rows,checked_at,confirmed_at)
      VALUES ('CIB-EXT-FACT','manual_xlsx','抖音电商罗盘','self_commerce_video_period','自营视频','fact.xlsx','fact-fingerprint','test','confirmed','raw_confirmed',1,'2026-09-01T00:00:00Z','2026-09-01T00:00:00Z')`).run();
    await db.database.prepare(`INSERT INTO content_import_rows(id,batch_id,row_no,row_status,raw_json)
      VALUES ('CIR-EXT-FACT','CIB-EXT-FACT',1,'accepted','{}')`).run();
    await db.database.prepare(`INSERT INTO content_analysis_facts
      (id,import_row_id,batch_id,source_key,origin_platform,report_type,report_level,fact_grain,period_start,period_end,entity_kind,entity_key,entity_name,dimensions_json,metrics_json,attributes_json,mapping_version,logical_fact_key,confirmed_at)
      VALUES ('CAF-EXT-FACT','CIR-EXT-FACT','CIB-EXT-FACT','manual','抖音电商罗盘','self_commerce_video_period','自营视频','period_snapshot','2026-08-01','2026-08-31','video','videoid=one','视频一','{}',$1::jsonb,$2::jsonb,'test','external-fact-key','2026-09-01T00:00:00Z')`)
      .run(JSON.stringify({ completionRate: { value: 0.25, sensitive: false }, adSpendCents: { value: 1000, sensitive: true } }), JSON.stringify({ '整体消耗#3': { header: '整体消耗', columnIndex: 3, value: 10, sensitive: true } }));
    await db.database.prepare(`INSERT INTO content_import_rows(id,batch_id,row_no,row_status,raw_json)
      VALUES ('CIR-EXT-FACT-2','CIB-EXT-FACT',2,'accepted','{}')`).run();
    await db.database.prepare(`INSERT INTO content_analysis_facts
      (id,import_row_id,batch_id,source_key,origin_platform,report_type,report_level,fact_grain,period_start,period_end,entity_kind,entity_key,entity_name,dimensions_json,metrics_json,attributes_json,mapping_version,logical_fact_key,confirmed_at)
      VALUES ('CAF-EXT-FACT-2','CIR-EXT-FACT-2','CIB-EXT-FACT','manual','抖音电商罗盘','self_commerce_video_period','自营视频','period_snapshot','2026-08-01','2026-08-31','video','videoid=two','视频二','{}',$1::jsonb,'{}','test','external-fact-key-2','2026-09-01T00:00:00Z')`)
      .run(JSON.stringify({ completionRate: { value: 0.35, sensitive: false } }));
    const periodFacts = await db.database.prepare(`SELECT entity_key,metrics_json FROM content_analysis_facts
      WHERE report_type='self_commerce_video_period' AND jsonb_exists(metrics_json, 'completionRate') ORDER BY entity_key`).all() as Array<{ entity_key: string; metrics_json: string }>;
    expect(periodFacts.map((row) => ({ entityKey: row.entity_key, metrics: JSON.parse(row.metrics_json) }))).toEqual([
      { entityKey: 'videoid=one', metrics: expect.objectContaining({ completionRate: expect.anything() }) },
      { entityKey: 'videoid=two', metrics: expect.objectContaining({ completionRate: expect.anything() }) }
    ]);
    await db.database.prepare(`INSERT INTO content_sync_runs(id,source_key,status,started_at,coverage_status,records_read,records_written,data_json)
      VALUES ('CSR-EXT-FACT','manual','success','2026-09-01T00:00:00Z','observed_only',1,1,'{}')`).run();
    const basic = await createKey(app, admin, ['content.read']);
    await request(app).get('/api/external/v1/content-facts')
      .set('X-API-Key', basic.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_CONTENT_FACTS_SELECTOR_REQUIRED'));
    await request(app).get('/api/external/v1/content-facts?reportType=self_commerce_video_period&pageSize=101')
      .set('X-API-Key', basic.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_PAGESIZE_TOO_LARGE'));
    const masked = await request(app).get('/api/external/v1/content-facts?reportType=self_commerce_video_period')
      .set('X-API-Key', basic.secret).expect(200);
    expect(masked.body.data.rows[0]).toMatchObject({ metrics: { completionRate: 0.25, adSpendCents: null }, attributes: { '整体消耗': null } });
    expect(masked.body.data.metricAccess).toMatchObject({
      sensitiveMetrics: 'masked',
      requiredScope: 'content.metrics.read',
      maskedFields: expect.arrayContaining(sensitiveAnalysisMetricKeys)
    });
    expect(JSON.stringify(masked.body)).not.toContain('raw_json');
    const factRevision = masked.body.meta.dataRevision as string;
    await db.database.prepare("UPDATE content_analysis_facts SET entity_name='视频一（更正）' WHERE id='CAF-EXT-FACT'").run();
    await request(app).get(`/api/external/v1/content-facts?reportType=self_commerce_video_period&dataRevision=${encodeURIComponent(factRevision)}`)
      .set('X-API-Key', basic.secret).expect(409)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_DATA_REVISION_CHANGED'));
    const elevated = await createKey(app, admin, ['content.read', 'content.metrics.read'], '事实指标读取');
    const analytics = await request(app).get('/api/external/v1/content-analytics?reportType=self_commerce_video_period&metricKey=completionRate&page=2&pageSize=1')
      .set('X-API-Key', elevated.secret).expect(200);
    expect(analytics.body.data).toMatchObject({
      totals: { value: null, entityCount: 2 },
      series: [expect.objectContaining({ value: 0.35 })],
      seriesPagination: { total: 2, page: 2, pageSize: 1, totalPages: 2, returned: 1, hasMore: false, nextPage: null }
    });
  });
});
