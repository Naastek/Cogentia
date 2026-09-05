import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../client';
import { checkContentImportFile, confirmContentImport, createContentSavedView, getContentAccounts, getContentDashboard, getContentEntities, getContentFactCatalog, getContentFacts, getContentFactSummary, getContentImportBatches, getContentImportSummary, getContentProductWorkbench, getContentSavedViews, getContentVideo, getContentVideos, patchContentObjectClassification, patchContentShopProductMap } from './contentManagement';

const originalFetch = globalThis.fetch;

function jsonResponse(data: unknown, meta?: Record<string, unknown>) {
  return new Response(JSON.stringify({ data, ...(meta ? { meta } : {}) }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

describe('content management API adapter', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://content.test/api' });
    clearApiGetCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    clearApiGetCache();
  });

  it('computes daily platform-payment ROI and interaction totals without averaging row ROI', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({
      summary: { videos: 2, playCount: 3000, likeCount: 12, commentCount: 3, shareCount: 2, adSpendCents: 10000, attributedPaymentCents: 25000, paymentRoi: 2.5 },
      trend: [
        { date: '2026-08-27', playCount: 1200, adSpendCents: 0, attributedPaymentCents: 8000 },
        { date: '2026-08-28', playCount: 1800, adSpendCents: 10000, attributedPaymentCents: 17000 },
        { date: '2026-08-29', playCount: 900, adSpendCents: 5000, attributedPaymentCents: null }
      ],
      groupRows: [{ key: 'product:P-1', value: '产品 A', videos: 2, playCount: 3000, likeCount: 12, commentCount: 3, shareCount: 2, adSpendCents: 10000, attributedPaymentCents: 25000, paymentRoi: 2.5 }],
      freshness: { latestAt: new Date().toISOString() },
      coverage: { status: 'partial', note: '手动数据覆盖' },
      metricContext: {
        sourceKind: 'content_metric_daily', sourceKeys: ['manual'], reportTypes: [], reportTypeStatus: 'not_recorded', grains: ['daily'],
        businessDateStart: '2026-08-27', businessDateEnd: '2026-08-29', latestObservationAt: '2026-08-29', latestSnapshotAt: '2026-08-29T12:00:00.000Z',
        latestImportConfirmedAt: null, importConfirmationStatus: 'not_recorded', availabilityStatus: 'partial', continuityStatus: 'unknown',
        missingReasons: { reportTypes: '日指标快照未记录报表类型。', continuity: '日期连续性未知。' }
      }
    })) as typeof fetch;

    const result = await getContentDashboard();

    expect(result.data.summary).toMatchObject({ videoCount: 2, views: 3000, interactions: 17, paymentRoi: 2.5 });
    expect(result.data.trend.map((point) => point.paymentRoi)).toEqual([null, 1.7, null]);
    expect(result.data.groupRows[0]).toMatchObject({ key: 'product:P-1', label: '产品 A', interactions: 17, paymentRoi: 2.5 });
    expect(result.data.freshness?.status).toBe('fresh');
    expect(result.data.coverage?.[0]?.value).toBe('手动数据覆盖');
    expect(result.data.coverage?.[0]?.status).toBe('部分覆盖');
    expect(result.data.metricContext).toEqual(expect.objectContaining({ sourceKeys: ['manual'], reportTypes: [], businessDateStart: '2026-08-27', latestImportConfirmedAt: null, continuityStatus: 'unknown', missingReasons: { reportTypes: '日指标快照未记录报表类型。', continuity: '日期连续性未知。' } }));
  });

  it('normalizes the mapped import-fact catalog, rows and summary without converting missing values to zero', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/analysis/catalog')) return jsonResponse({ mappingVersion: 'map-v1', reportTypes: [{ reportType: 'natural_works', label: '自然作品', originPlatform: '抖音电商罗盘', grain: 'work_snapshot', entityKind: 'work', dimensions: [{ key: 'publish_time', label: '发布时间' }, { key: 'material_created_at', label: '素材创建时间' }], metrics: [{ key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }], currentFactCount: 3, latestConfirmedAt: '2026-09-01T09:00:00.000Z' }] });
      if (path.endsWith('/content/analysis/facts')) return jsonResponse({ rows: [{ id: 'CF-1', source: 'manual', reportType: 'natural_works', grain: 'work_snapshot', date: '2026-08-01', period: { start: null, end: null }, entity: { workId: 'work-1' }, dimensions: { 账号: '官方号' }, metrics: { views: 0, commission: null }, attributes: { 原始链接: 'https://example.test/work-1' }, mappingVersion: 'map-v1' }], page: 1, pageSize: 50, total: 1, canViewSensitiveMetrics: false });
      return jsonResponse({ selection: { mappingVersion: 'map-v1' }, metric: { key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }, coverage: { status: 'complete' }, totals: { value: 0, entityCount: 1 }, series: [{ key: '2026-08-01', label: '2026-08-01', value: 0 }], warnings: [], canViewSensitiveMetrics: false });
    }) as typeof fetch;

    const [catalog, facts, summary] = await Promise.all([getContentFactCatalog(), getContentFacts({ reportType: 'natural_works', entity: 'work-1' }), getContentFactSummary({ reportType: 'natural_works', metricKey: 'views', groupBy: 'date', entity: 'work-1' })]);

    expect(catalog.data).toMatchObject({ mappingVersion: 'map-v1', reportTypes: [expect.objectContaining({ grain: 'work_snapshot', factCount: 3, latestConfirmedAt: '2026-09-01T09:00:00.000Z', dimensions: [{ key: 'publish_time', label: '发布时间' }, { key: 'material_created_at', label: '素材创建时间' }], metrics: [expect.objectContaining({ key: 'views' })] })] });
    expect(facts.data.rows[0]).toMatchObject({ metrics: { views: 0, commission: null }, mappingVersion: 'map-v1' });
    expect(facts.data.canViewSensitiveMetrics).toBe(false);
    expect(facts.data).toMatchObject({ page: 1, pageSize: 50, total: 1 });
    expect(summary.data).toMatchObject({ totals: { value: 0, entityCount: 1 }, series: [{ value: 0 }] });
    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/analysis/facts?reportType=natural_works&page=1&pageSize=50&entity=work-1', expect.anything());
    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/analysis/summary?reportType=natural_works&metricKey=views&groupBy=date&entity=work-1', expect.anything());
  });

  it('keeps source-fact pagination from the server when requesting a later page', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ rows: [], page: 2, pageSize: 100, total: 101, canViewSensitiveMetrics: true })) as typeof fetch;

    const result = await getContentFacts({ reportType: 'natural_works', page: 2, pageSize: 100 });

    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/analysis/facts?reportType=natural_works&page=2&pageSize=100', expect.anything());
    expect(result.data).toMatchObject({ page: 2, pageSize: 100, total: 101 });
  });

  it('normalizes content entities without treating manual upload as a business platform', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ rows: [{ id: 'CE-1', platform: 'manual', contentId: '7340001', title: '作品 A', sourceReportTypes: [{ reportType: 'natural_works', label: '自然作品' }], originPlatforms: ['抖音罗盘'], ingestionMethod: 'Excel 导入', observationCount: 2, fields: { views: { value: 0, label: '播放量', kind: 'metric', unit: 'count', sourceSystem: '罗盘', originPlatform: '抖音罗盘' } } }], total: 1, page: 1, pageSize: 50, fieldDefinitions: [{ key: 'views', label: '播放量' }], unmatchedFactCount: 3, canViewSensitiveMetrics: false })) as typeof fetch;

    const result = await getContentEntities({ q: '734' });

    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/entities?page=1&pageSize=50&q=734', expect.anything());
    expect(result.data.rows[0]).toMatchObject({ contentId: '7340001', platform: 'manual', sourceReportTypes: ['自然作品'], sourceOrigins: ['抖音罗盘'], ingestionMethod: 'Excel 导入', fields: { views: { value: 0, sourceSystem: '罗盘', originPlatform: '抖音罗盘' } } });
    expect(result.data.unmatchedFactCount).toBe(3);
  });

  it('keeps server pagination for non-additive observation series instead of assuming a complete series', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ selection: {}, metric: { key: 'completionRate', label: '完播率', unit: 'percent', aggregation: 'not_additive', sensitive: false }, coverage: {}, totals: { value: null }, series: [{ key: 'CF-101', label: '作品 A · 2026-08-31', value: 0.58 }], seriesPagination: { page: 2, pageSize: 100, total: 101, totalPages: 2, hasMore: false }, warnings: [], canViewSensitiveMetrics: true })) as typeof fetch;

    const result = await getContentFactSummary({ reportType: 'self_commerce_video_period', metricKey: 'completionRate', groupBy: 'entity', page: 2, pageSize: 100 });

    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/analysis/summary?reportType=self_commerce_video_period&metricKey=completionRate&groupBy=entity&page=2&pageSize=100', expect.anything());
    expect(result.data.seriesPagination).toEqual({ page: 2, pageSize: 100, total: 101, totalPages: 2, hasMore: false });
    expect(result.data.series).toHaveLength(1);
  });

  it('preserves stable field IDs and external source identity for drawer edits and detail drill-down', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({
      video: {
        id: 'CV-1', title: '本地验收视频', accountId: 'CA-1', accountName: '官方账号', creatorId: 'CR-1', creatorName: '达人甲', ownershipType: 'douyin_miniprogram', productId: 'P-1', productName: '产品 A', reviewStatus: 'reviewed', promotionStatus: 'promoting', ownerName: '内容负责人', note: '下周复盘', sourceKinds: ['manual', 'douyin_open'], identityStatus: 'confirmed', freshnessAt: new Date().toISOString(), playCount: 1200, adSpendCents: 10000, attributedPaymentCents: 25000, paymentRoi: 2.5
      },
      scenes: [{ id: 'SCENE-1', name: '新品冷启动' }],
      labels: [{ id: 'LABEL-1', name: '爆款候选' }],
      identities: [{ source: 'douyin_open', externalVideoId: '735000000001' }],
      trend: [
        { date: '2026-08-28', playCount: 1200, adSpendCents: 10000, attributedPaymentCents: 25000 },
        { date: '2026-08-29', playCount: 900, adSpendCents: 5000, attributedPaymentCents: null }
      ]
    })) as typeof fetch;

    const result = await getContentVideo('CV-1');

    expect(result.data).toMatchObject({ creatorId: 'CR-1', ownership: 'douyin_miniprogram', promotionSceneIds: ['SCENE-1'], labelIds: ['LABEL-1'], ownerName: '内容负责人', reviewStatus: 'reviewed', promotionStatus: 'promoting', note: '下周复盘' });
    expect(result.data.identities).toEqual([{ source: 'douyin_open', externalId: '735000000001', status: '' }]);
    expect(result.data.trend?.map((point) => point.paymentRoi)).toEqual([2.5, null]);
  });

  it('maps complete dashboard coverage to a truthful business status', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({
      summary: {},
      trend: [],
      groupRows: [],
      freshness: {},
      coverage: { status: 'complete' }
    })) as typeof fetch;

    const result = await getContentDashboard('?coverage-case=complete');

    expect(result.data.coverage?.[0]).toMatchObject({ value: '数据覆盖完整', status: '完整覆盖' });
    expect(result.data.coverageCode).toBe('complete');
  });

  it('keeps unavailable dashboard counts distinct from a real zero', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({
      summary: { videos: 0, playCount: null },
      trend: [],
      groupRows: [{ key: 'unknown', value: '待确认来源' }],
      freshness: {},
      coverage: { status: 'not_available' }
    })) as typeof fetch;

    const result = await getContentDashboard();

    expect(result.data.summary).toMatchObject({ videoCount: 0, accountCount: null, views: null });
    expect(result.data.groupRows[0]).toMatchObject({ videoCount: null, views: null });
  });

  it('uses server-declared field access and keeps unavailable metrics distinct from a real zero', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([
      { id: 'CV-NO-METRICS', title: '等待指标的视频', coverage: 'not_available', playCount: null, likeCount: null, commentCount: null, shareCount: null },
      { id: 'CV-ZERO', title: '真实零播放视频', coverage: 'complete', playCount: 0, likeCount: 0, commentCount: 0, shareCount: 0 },
      { id: 'CV-PARTIAL', title: '部分指标视频', coverage: 'partial', playCount: 120, likeCount: null, commentCount: 3, shareCount: 1 }
    ], { total: 3, fieldAccess: { contentMetrics: true } })) as typeof fetch;

    const result = await getContentVideos();

    expect(result.data.canViewMetrics).toBe(true);
    expect(result.data.rows.map((row) => row.metrics.available)).toEqual([false, true, true]);
    expect(result.data.rows.map((row) => row.metrics.views)).toEqual([null, 0, 120]);
    expect(result.data.rows[2]?.metrics).toMatchObject({ views: 120, likes: null, comments: 3, shares: 1 });
  });

  it('normalizes operational accounts and both influencer types into one directory', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({
      rows: [{ id: 'CA-1', platform: 'douyin', accountName: '馥植官方号', accountHandle: 'fuzhi', status: 'active', groups: ['自营矩阵'], videoCount: 3, freshnessAt: '2026-08-28T10:00:00Z' }],
      creators: [
        { id: 'CR-1', creatorName: '联盟达人', creatorHandle: 'creator-a', creatorType: 'selected_alliance', status: 'active', videoCount: 2 },
        { id: 'CR-2', creatorName: '小程序达人', creatorType: 'douyin_miniprogram', status: 'active', videoCount: 1 }
      ]
    })) as typeof fetch;

    const result = await getContentAccounts();

    expect(result.data.accounts[0]).toMatchObject({ sourceId: 'CA-1', entityKind: 'account', name: '馥植官方号', groups: ['自营矩阵'], videoCount: 3 });
    expect(result.data.creators).toEqual([
      expect.objectContaining({ id: 'creator:CR-1', sourceId: 'CR-1', entityKind: 'creator', type: 'selected_alliance', videoCount: 2 }),
      expect.objectContaining({ id: 'creator:CR-2', sourceId: 'CR-2', entityKind: 'creator', type: 'douyin_miniprogram', videoCount: 1 })
    ]);
  });

  it('keeps the submitted saved-view config when the write response omits it', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ id: 'VIEW-1', name: '近 30 天自营内容' })) as typeof fetch;

    const config = { filters: { ownerships: ['self_operated'] }, groupBy: 'product' };
    const result = await createContentSavedView({ name: '近 30 天自营内容', viewKind: 'videos', config });

    expect(result.data).toEqual({ id: 'VIEW-1', name: '近 30 天自营内容', config });
  });

  it('parses PostgreSQL JSON text when loading a saved view', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ rows: [{
      id: 'VIEW-2',
      name: '薯条账号',
      config: JSON.stringify({ filters: { accountIds: ['ACCOUNT-2'] }, groupBy: 'account' })
    }] })) as typeof fetch;

    const result = await getContentSavedViews();

    expect(result.data[0]?.config).toEqual({ filters: { accountIds: ['ACCOUNT-2'] }, groupBy: 'account' });
  });

  it('normalizes import coverage and accepts both wrapped and direct batch lists', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/imports/summary')) return jsonResponse({
        coverageStart: '2026-08-01', coverageEnd: '2026-08-31', lastDataDate: '2026-08-31', nextSuggestedDate: '2026-09-01', confirmedBatches: 2, confirmedRows: 88,
        byOrigin: { oceanengine: { originPlatformLabel: '巨量引擎', coverageStart: '2026-08-01', coverageEnd: '2026-08-31', lastDataDate: '2026-08-31', confirmedBatches: 2, confirmedRows: 88 } },
        breakdown: [{ originPlatform: 'oceanengine', originPlatformLabel: '巨量引擎', reportType: 'ad_daily', reportTypeLabel: '投放日数据', reportLevel: 'material', reportLevelLabel: '素材', coverageStart: '2026-08-01', coverageEnd: '2026-08-31', batches: 2, rows: 88, lastConfirmedAt: '2026-09-01T03:00:00.000Z' }]
      });
      return jsonResponse({ rows: [{ id: 'IMPORT-1', sourceFilename: 'daily.xlsx', status: 'confirmed', storageStage: 'raw_confirmed', recordsAccepted: 88 }] });
    }) as typeof fetch;

    const [summary, batches] = await Promise.all([getContentImportSummary(), getContentImportBatches()]);

    expect(summary.data).toMatchObject({ coverageStart: '2026-08-01', lastDataDate: '2026-08-31', nextSuggestedDate: '2026-09-01', confirmedRows: 88, byOrigin: [expect.objectContaining({ originPlatform: 'oceanengine', originPlatformLabel: '巨量引擎' })], breakdown: [expect.objectContaining({ originPlatform: 'oceanengine', reportTypeLabel: '投放日数据', reportLevelLabel: '素材', lastDataDate: '2026-08-31', nextSuggestedDate: '2026-09-01', confirmedBatches: 2, confirmedRows: 88, lastConfirmedAt: '2026-09-01T03:00:00.000Z' })] });
    expect(batches.data).toEqual([expect.objectContaining({ id: 'IMPORT-1', storageStage: 'raw_confirmed', recordsAccepted: 88 })]);
  });

  it('sends a binary file for checking, preserves safe rejection summaries, and confirms only the selected period fields', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ id: 'IMPORT-2', status: 'checked', sourceFilename: 'monthly.xlsx', canConfirm: true, requiresPeriodConfirmation: true, validation: { rejectedRows: { total: 2, summaryRowsExcluded: 0, invalidOrIncompleteRows: 2, issues: [{ code: 'ENTITY_REQUIRED', count: 2, sampleRowNumbers: [3, 8] }] } } })) as typeof fetch;
    const file = new File(['workbook'], 'monthly.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

    const checked = await checkContentImportFile(file);
    const checkRequest = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as RequestInit;
    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/imports/check-file?sourceFilename=monthly.xlsx', expect.objectContaining({ method: 'POST', body: file }));
    expect(checkRequest.headers).toEqual(expect.objectContaining({ 'Content-Type': file.type }));
    expect(checked.data).toMatchObject({ id: 'IMPORT-2', requiresPeriodConfirmation: true, validation: { rejectedRows: { issues: [{ code: 'ENTITY_REQUIRED', count: 2, sampleRowNumbers: [3, 8] }] } } });

    await confirmContentImport('IMPORT-2', { periodStart: '2026-08-01', periodEnd: '2026-08-31', rejectedRowsAction: 'import_accepted_rows', replaceOverlappingPeriods: true });
    const confirmRequest = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[1]?.[1] as RequestInit;
    expect(globalThis.fetch).toHaveBeenLastCalledWith('http://content.test/api/content/imports/IMPORT-2/confirm', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(String(confirmRequest.body))).toEqual({ periodStart: '2026-08-01', periodEnd: '2026-08-31', rejectedRowsAction: 'import_accepted_rows', replaceOverlappingPeriods: true });
  });

  it('forwards product filters on facts queries and normalizes classification without treating it as a metric', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/content/analysis/facts')) {
        expect(url.searchParams.get('productId')).toBe('P-1');
        expect(url.searchParams.get('productStatus')).toBe('linked');
        return jsonResponse({ rows: [{ id: 'CF-1', reportType: 'full_domain_ad_material_daily', grain: 'daily', date: '2026-08-01', period: { start: null, end: null }, entity: { kind: 'material', key: 'materialid=MAT-1' }, classification: { productId: 'P-1', productName: '本地验收花生酱' }, metrics: { adSpendCents: 100 }, mappingVersion: 'map-v1' }], total: 1, canViewSensitiveMetrics: false });
      }
      return jsonResponse({ objectKind: 'material', objectKey: 'materialid=MAT-1', productId: 'P-1', productName: '本地验收花生酱' });
    }) as typeof fetch;

    const facts = await getContentFacts({ reportType: 'full_domain_ad_material_daily', productId: 'P-1', productStatus: 'linked' });
    expect(facts.data.rows[0]?.classification).toEqual({ productId: 'P-1', productName: '本地验收花生酱' });
    expect(facts.data.rows[0]?.metrics.adSpendCents).toBe(100);

    await patchContentObjectClassification({ objectKind: 'material', objectKey: 'materialid=MAT-1', productId: 'P-1' });
    expect(globalThis.fetch).toHaveBeenLastCalledWith('http://content.test/api/content/object-classifications', expect.objectContaining({ method: 'PATCH' }));
  });

  it('loads the product workbench without summing panes and confirms shop-product maps separately', async () => {
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/content/product-workbench')) {
        expect(url.searchParams.get('productId')).toBe('P-1');
        return jsonResponse({
          product: { productId: 'P-1', productCode: 'P-1', productName: '本地验收花生酱' },
          products: [{ productId: 'P-1', productCode: 'P-1', productName: '本地验收花生酱' }],
          panes: {
            videos: { total: 1, rows: [{ id: 'CV-1', title: '已绑定视频', ownershipType: 'self_operated', publishedAt: '2026-08-01' }] },
            materials: { total: 1, rows: [{ objectKind: 'material', objectKey: 'materialid=MAT-1', entityName: '素材A', lastObservedOn: '2026-08-01', originPlatform: '巨量引擎', factCount: 2 }] },
            plans: { total: 0, rows: [] }
          },
          queue: {
            videos: { total: 1, rows: [{ id: 'CV-2', title: '待关联视频', ownershipType: 'self_operated', shopProductId: 'SHOP-1', suggestedProductId: null }] },
            materials: { total: 0, rows: [] },
            plans: { total: 1, rows: [{ objectKind: 'plan', objectKey: 'planid=PLAN-1', entityName: '计划A' }] }
          },
          shopProducts: { total: 1, rows: [{ shopProductId: 'SHOP-1', shopProductName: '本地验收花生酱', status: 'unmapped', productId: null, unlinkedVideoCount: 1, factCount: 3 }] }
        });
      }
      expect(init?.method).toBe('PATCH');
      return jsonResponse({ shopProductId: 'SHOP-1', productId: 'P-1', productName: '本地验收花生酱', status: 'confirmed' });
    }) as typeof fetch;

    const workbench = await getContentProductWorkbench('P-1');
    expect(workbench.data.panes.videos.total).toBe(1);
    expect(workbench.data.panes.materials.total).toBe(1);
    expect(workbench.data.panes.plans.total).toBe(0);
    expect(workbench.data.shopProducts.rows[0]).toMatchObject({ shopProductId: 'SHOP-1', status: 'unmapped', productId: null });
    expect(JSON.stringify(workbench.data)).not.toMatch(/adSpend/i);

    const mapped = await patchContentShopProductMap({ shopProductId: 'SHOP-1', productId: 'P-1' });
    expect(mapped.data).toMatchObject({ shopProductId: 'SHOP-1', productId: 'P-1', status: 'confirmed' });
    expect(globalThis.fetch).toHaveBeenLastCalledWith('http://content.test/api/content/shop-product-maps', expect.objectContaining({ method: 'PATCH' }));
  });
});
