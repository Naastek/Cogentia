import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { contentAnalysisMetricCatalog, contentAnalysisReportProfiles } from '../src/workflows/contentAnalysis.js';
import { contentMetricsReadDisclosure } from '../src/workflows/integrations/apiKeys.js';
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

  const sensitiveAnalysisMetricKeys = contentAnalysisMetricCatalog
    .filter((metric) => metric.sensitive)
    .map((metric) => metric.key)
    .sort();

  it('exposes an empty but explicit content contract before any confirmed import is available', async () => {
    const { app, admin } = await setup();
    const key = await createKey(app, admin, ['content.read']);

    const catalog = await request(app).get('/api/integration/api-key-scopes')
      .set('Authorization', `Bearer ${admin}`).expect(200);
    expect(catalog.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'content.read', sensitive: false, grantable: true, requiresScopes: [] }),
      expect.objectContaining({ id: 'content.metrics.read', sensitive: true, grantable: true, requiresScopes: ['content.read'] })
    ]));
    const sensitiveScope = catalog.body.data.find((scope: { id: string }) => scope.id === 'content.metrics.read') as { description: string };
    expect(sensitiveScope.description).toContain('全部已确认内容事实中的敏感经营指标');
    expect(sensitiveScope.description).toContain('敏感的来源属性');
    for (const metric of contentAnalysisMetricCatalog.filter((candidate) => candidate.sensitive)) expect(sensitiveScope.description).toContain(metric.label);
    expect(contentMetricsReadDisclosure).toContain('投放/综合成本与消耗');
    expect(contentMetricsReadDisclosure).toContain('成交/支付/退款金额及订单');
    expect(contentMetricsReadDisclosure).toContain('ROI 与转化/结算/成本效率');

    const capabilities = await request(app).get('/api/external/v1/capabilities')
      .set('X-API-Key', key.secret).expect(200);
    expect(capabilities.body.data.contentCatalog).toMatchObject({
      mappingVersion: expect.any(String),
      reportTypes: expect.arrayContaining([
        expect.objectContaining({
          reportType: 'natural_works',
          label: '自然作品数据',
          originPlatform: '抖音电商罗盘',
          sourceSystem: 'douyin_compass',
          reportLevel: '作品',
          grain: 'work_snapshot',
          metricKeys: expect.arrayContaining(['playCount', 'completionRate'])
        })
      ]),
      metrics: expect.arrayContaining([expect.objectContaining({ key: 'adSpendCents', sensitive: true })])
    });
    expect(capabilities.body.data.contentCatalog.reportTypes).toHaveLength(contentAnalysisReportProfiles.length);
    expect(capabilities.body.data.endpoints).toEqual(expect.arrayContaining([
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

    for (const retiredPath of ['/api/external/v1/content-videos', '/api/external/v1/content-metrics']) {
      await request(app).get(retiredPath).set('X-API-Key', key.secret).expect(404);
    }
    const factCapability = capabilities.body.data.endpoints.find((endpoint: { path: string }) => endpoint.path === '/api/external/v1/content-facts');
    expect(JSON.stringify(factCapability)).not.toContain('raw_json');

    const sources = await request(app).get('/api/external/v1/content-sources')
      .set('X-API-Key', key.secret).expect(200);
    expect(sources.body.data).toMatchObject({
      rows: [expect.objectContaining({ status: 'not_available', confirmedBatchCount: 0, currentFactCount: 0 })],
      sourceAvailability: { status: 'not_available', confirmedBatchCount: 0, currentFactCount: 0 }
    });
    expect(sources.body.data.reportTypes).toHaveLength(contentAnalysisReportProfiles.length);
    expect(sources.body.data.reportTypes).toEqual(expect.arrayContaining([
      expect.objectContaining({
        reportType: 'natural_works', status: 'not_available', confirmedBatchCount: 0, currentFactCount: 0, latestConfirmedAt: null,
        metricKeys: expect.arrayContaining(['playCount'])
      })
    ]));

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
      sourceAvailability: { status: 'not_available' }
    });

  });

  it('enforces content scope dependencies, authorization, and bounded query validation', async () => {
    const { app, admin } = await setup();
    await request(app).post('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: '缺少基础内容范围', purpose: 'external_api', expiresInDays: 30, scopes: ['content.metrics.read'] })
      .expect(422)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_SCOPE_DEPENDENCY_MISSING'));

    const salesKey = await createKey(app, admin, ['sales.metrics.read'], '非内容密钥');
    await request(app).get('/api/external/v1/content-facts?reportType=natural_works')
      .set('X-API-Key', salesKey.secret).expect(403)
      .expect((response) => expect(response.body.error.code).toBe('API_KEY_SCOPE_FORBIDDEN'));

    const contentKey = await createKey(app, admin, ['content.read'], '内容查询校验');
    await request(app).get('/api/external/v1/content-facts?reportType=natural_works&pageSize=101')
      .set('X-API-Key', contentKey.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('EXTERNAL_PAGESIZE_TOO_LARGE'));
    await request(app).get('/api/external/v1/content-analytics?reportType=natural_works&metricKey=playCount&dateFrom=2026-08-31&dateTo=2026-08-01')
      .set('X-API-Key', contentKey.secret).expect(422)
      .expect((response) => expect(response.body.error.code).toBe('CONTENT_ANALYSIS_DATE_INVALID'));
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
    await db.database.prepare(`INSERT INTO content_import_batches
      (id,transport,origin_platform,report_type,report_level,source_filename,source_fingerprint,schema_version,status,storage_stage,accepted_rows,checked_at,confirmed_at)
      VALUES ('CIB-EXT-NATURAL','manual_xlsx','抖音电商罗盘','natural_works','作品','natural.xlsx','natural-fingerprint','test','confirmed','raw_confirmed',2,'2026-09-02T00:00:00Z','2026-09-02T00:00:00Z')`).run();
    await db.database.prepare(`INSERT INTO content_import_rows(id,batch_id,row_no,row_status,raw_json)
      VALUES
      ('CIR-EXT-NATURAL-CURRENT','CIB-EXT-NATURAL',1,'accepted','{}'),
      ('CIR-EXT-NATURAL-SUPERSEDED','CIB-EXT-NATURAL',2,'accepted','{}')`).run();
    await db.database.prepare(`INSERT INTO content_analysis_facts
      (id,import_row_id,batch_id,source_key,origin_platform,report_type,report_level,fact_grain,observation_date,entity_kind,entity_key,entity_name,dimensions_json,metrics_json,attributes_json,mapping_version,logical_fact_key,is_current,superseded_at,confirmed_at)
      VALUES
      ('CAF-EXT-NATURAL-CURRENT','CIR-EXT-NATURAL-CURRENT','CIB-EXT-NATURAL','manual','抖音电商罗盘','natural_works','作品','work_snapshot','2026-09-02','video','work=natural','自然作品','{}','{"playCount":{"value":120,"sensitive":false}}','{}','test','external-natural-fact',true,NULL,'2026-09-02T00:00:00Z'),
      ('CAF-EXT-NATURAL-SUPERSEDED','CIR-EXT-NATURAL-SUPERSEDED','CIB-EXT-NATURAL','manual','抖音电商罗盘','natural_works','作品','work_snapshot','2026-09-01','video','work=natural','自然作品旧版','{}','{"playCount":{"value":999,"sensitive":false}}','{}','test','external-natural-fact',false,'2026-09-02T00:00:00Z','2026-09-01T00:00:00Z')`).run();
    const periodFacts = await db.database.prepare(`SELECT entity_key,metrics_json FROM content_analysis_facts
      WHERE report_type='self_commerce_video_period' AND jsonb_exists(metrics_json, 'completionRate') ORDER BY entity_key`).all() as Array<{ entity_key: string; metrics_json: string }>;
    expect(periodFacts.map((row) => ({ entityKey: row.entity_key, metrics: JSON.parse(row.metrics_json) }))).toEqual([
      { entityKey: 'videoid=one', metrics: expect.objectContaining({ completionRate: expect.anything() }) },
      { entityKey: 'videoid=two', metrics: expect.objectContaining({ completionRate: expect.anything() }) }
    ]);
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
    const sources = await request(app).get('/api/external/v1/content-sources')
      .set('X-API-Key', elevated.secret).expect(200);
    expect(sources.body.data.rows).toEqual([expect.objectContaining({
      key: 'manual_xlsx', transport: 'manual_xlsx', status: 'available', confirmedBatchCount: 2, currentFactCount: 3,
      latestConfirmedAt: '2026-09-02T00:00:00Z'
    })]);
    expect(sources.body.data.sourceAvailability).toMatchObject({
      status: 'available', confirmedBatchCount: 2, currentFactCount: 3, latestConfirmedAt: '2026-09-02T00:00:00Z'
    });
    expect(sources.body.data.reportTypes).toEqual(expect.arrayContaining([
      expect.objectContaining({
        reportType: 'self_commerce_video_period', status: 'available', confirmedBatchCount: 1, currentFactCount: 2,
        latestConfirmedAt: '2026-09-01T00:00:00Z'
      }),
      expect.objectContaining({
        reportType: 'natural_works', status: 'available', confirmedBatchCount: 1, currentFactCount: 1,
        latestConfirmedAt: '2026-09-02T00:00:00Z'
      }),
      expect.objectContaining({
        reportType: 'creator_commerce_video_period', status: 'not_available', confirmedBatchCount: 0, currentFactCount: 0,
        latestConfirmedAt: null
      })
    ]));
    expect(JSON.stringify(sources.body.data)).not.toContain('999');
    const analytics = await request(app).get('/api/external/v1/content-analytics?reportType=self_commerce_video_period&metricKey=completionRate&page=2&pageSize=1')
      .set('X-API-Key', elevated.secret).expect(200);
    expect(analytics.body.data).toMatchObject({
      totals: { value: null, entityCount: 2 },
      series: [expect.objectContaining({ value: 0.35 })],
      seriesPagination: { total: 2, page: 2, pageSize: 1, totalPages: 2, returned: 1, hasMore: false, nextPage: null }
    });
  });

  it('fails closed for current facts whose import records are not confirmed', async () => {
    const { app, db, admin } = await setup();
    await db.database.prepare(`INSERT INTO content_import_batches
      (id,transport,origin_platform,report_type,report_level,source_filename,source_fingerprint,schema_version,status,storage_stage,accepted_rows,checked_at,confirmed_at)
      VALUES
      ('CIB-EXT-CONFIRMED','manual_xlsx','抖音电商罗盘','natural_works','自然作品','confirmed.xlsx','confirmed-fingerprint','test','confirmed','raw_confirmed',1,'2026-09-01T00:00:00Z','2026-09-01T00:00:00Z'),
      ('CIB-EXT-FAILED','manual_xlsx','抖音电商罗盘','natural_works','自然作品','failed.xlsx','failed-fingerprint','test','failed','raw_checked',2,'2026-09-02T00:00:00Z',NULL)`).run();
    await db.database.prepare(`INSERT INTO content_import_rows(id,batch_id,row_no,row_status,raw_json)
      VALUES
      ('CIR-EXT-CONFIRMED','CIB-EXT-CONFIRMED',1,'accepted','{}'),
      ('CIR-EXT-FAILED-CANONICAL','CIB-EXT-FAILED',1,'accepted','{}'),
      ('CIR-EXT-FAILED-UNMATCHED','CIB-EXT-FAILED',2,'accepted','{}')`).run();
    await db.database.prepare(`INSERT INTO content_canonical_entities(id,platform,content_id,display_name,fields_json,created_at,updated_at)
      VALUES
      ('CCE-EXT-CONFIRMED','douyin','confirmed-content','已确认内容','{}','2026-09-01T00:00:00Z','2026-09-01T00:00:00Z'),
      ('CCE-EXT-FAILED','douyin','failed-content','失败内容','{}','2026-09-02T00:00:00Z','2026-09-02T00:00:00Z')`).run();
    await db.database.prepare(`INSERT INTO content_analysis_facts
      (id,import_row_id,batch_id,source_key,origin_platform,report_type,report_level,fact_grain,observation_date,entity_kind,entity_key,entity_name,canonical_entity_id,dimensions_json,metrics_json,attributes_json,mapping_version,logical_fact_key,confirmed_at)
      VALUES
      ('CAF-EXT-CONFIRMED','CIR-EXT-CONFIRMED','CIB-EXT-CONFIRMED','manual','抖音电商罗盘','natural_works','自然作品','work_snapshot','2026-09-01','video','contentid=confirmed-content','已确认内容','CCE-EXT-CONFIRMED','{}','{"playCount":{"value":10,"sensitive":false}}','{}','test','external-confirmed-fact','2026-09-01T00:00:00Z'),
      ('CAF-EXT-FAILED-CANONICAL','CIR-EXT-FAILED-CANONICAL','CIB-EXT-FAILED','manual','抖音电商罗盘','natural_works','自然作品','work_snapshot','2026-09-02','video','contentid=failed-content','失败内容','CCE-EXT-FAILED','{}','{"playCount":{"value":999,"sensitive":false}}','{}','test','external-failed-canonical','2026-09-02T00:00:00Z'),
      ('CAF-EXT-FAILED-UNMATCHED','CIR-EXT-FAILED-UNMATCHED','CIB-EXT-FAILED','manual','抖音电商罗盘','natural_works','自然作品','work_snapshot','2026-09-02','video','contentid=failed-unmatched','失败未匹配内容',NULL,'{}','{"playCount":{"value":888,"sensitive":false}}','{}','test','external-failed-unmatched','2026-09-02T00:00:00Z')`).run();

    const key = await createKey(app, admin, ['content.read'], '未确认事实隔离');
    const catalog = await request(app).get('/api/content/analysis/catalog')
      .set('Authorization', `Bearer ${admin}`).expect(200);
    expect(catalog.body.data.reportTypes.find((row: { reportType: string }) => row.reportType === 'natural_works'))
      .toMatchObject({ factCount: 1 });
    const facts = await request(app).get('/api/external/v1/content-facts?reportType=natural_works&pageSize=100')
      .set('X-API-Key', key.secret).expect(200);
    expect(facts.body.data).toMatchObject({
      rows: [expect.objectContaining({ batchId: 'CIB-EXT-CONFIRMED', metrics: { playCount: 10 } })],
      pagination: { total: 1 },
      sourceAvailability: { status: 'available', confirmedBatchCount: 1, currentFactCount: 1 }
    });
    expect(JSON.stringify(facts.body.data)).not.toContain('CIB-EXT-FAILED');
    expect(JSON.stringify(facts.body.data)).not.toContain('999');
    expect(JSON.stringify(facts.body.data)).not.toContain('888');

    const entities = await request(app).get('/api/external/v1/content-entities?pageSize=100')
      .set('X-API-Key', key.secret).expect(200);
    expect(entities.body.data).toMatchObject({
      rows: [expect.objectContaining({ contentId: 'confirmed-content', factCount: 1 })],
      unmatchedFactCount: 0,
      pagination: { total: 1 }
    });
    expect(JSON.stringify(entities.body.data)).not.toContain('failed-content');

    const analytics = await request(app).get('/api/external/v1/content-analytics?reportType=natural_works&metricKey=playCount&pageSize=100')
      .set('X-API-Key', key.secret).expect(200);
    expect(analytics.body.data).toMatchObject({
      coverage: { factRows: 1 },
      totals: { entityCount: 1 },
      series: [expect.objectContaining({ value: 10 })],
      seriesPagination: { total: 1 }
    });
    expect(JSON.stringify(analytics.body.data)).not.toContain('999');
    expect(JSON.stringify(analytics.body.data)).not.toContain('888');

    const sources = await request(app).get('/api/external/v1/content-sources')
      .set('X-API-Key', key.secret).expect(200);
    expect(sources.body.data.rows).toEqual([expect.objectContaining({
      status: 'available', confirmedBatchCount: 1, currentFactCount: 1
    })]);
    expect(sources.body.data.reportTypes).toEqual(expect.arrayContaining([
      expect.objectContaining({ reportType: 'natural_works', status: 'available', confirmedBatchCount: 1, currentFactCount: 1 }),
      expect.objectContaining({ reportType: 'self_commerce_video_period', status: 'not_available', confirmedBatchCount: 0, currentFactCount: 0 })
    ]));
  });
});
