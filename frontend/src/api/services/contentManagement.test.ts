import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../client';
import { createContentSavedView, getContentAccounts, getContentDashboard, getContentSavedViews, getContentSources, getContentVideo, saveContentSourceApplication, saveContentSourceReadiness } from './contentManagement';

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
      coverage: { status: 'partial', note: '手动数据覆盖' }
    })) as typeof fetch;

    const result = await getContentDashboard();

    expect(result.data.summary).toMatchObject({ videoCount: 2, views: 3000, interactions: 17, paymentRoi: 2.5 });
    expect(result.data.trend.map((point) => point.paymentRoi)).toEqual([null, 1.7, null]);
    expect(result.data.groupRows[0]).toMatchObject({ key: 'product:P-1', label: '产品 A', interactions: 17, paymentRoi: 2.5 });
    expect(result.data.freshness?.status).toBe('fresh');
    expect(result.data.coverage?.[0]?.value).toBe('手动数据覆盖');
    expect(result.data.coverage?.[0]?.status).toBe('部分覆盖');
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

  it('renders every known source coverage code as business-facing Chinese and preserves stale freshness', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-28T12:00:00Z'));
    globalThis.fetch = vi.fn(async () => jsonResponse([
      { key: 'manual', label: '手工录入／导入', status: 'available', capability: '本地补录', coverage: 'manual_only', freshnessAt: '2026-08-25T08:00:00Z' },
      { key: 'douyin_open', label: '抖音开放平台', status: 'not_configured', capability: '自营视频', coverage: 'not_configured' }
    ])) as typeof fetch;

    const result = await getContentSources();

    expect(result.data.map((source) => source.coverage)).toEqual(['仅手工录入数据', '尚未配置数据源']);
    expect(result.data.map((source) => source.freshness.status)).toEqual(['stale', 'unavailable']);
    expect(result.data[0]?.configuration).toMatchObject({ mode: 'standalone', badgeLabel: '单独配置' });
    expect(result.data[1]?.configuration).toMatchObject({ mode: 'standalone', setupOwnerKey: 'douyin_open' });
  });

  it('uses the backend-provided guide and all-supported coverage contract without deriving a connected state', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([{
      key: 'douyin_open', label: '抖音开放平台', status: 'pending_verification', capability: '账号与自营视频指标',
      readiness: {
        setupProgress: { developerIdentityVerified: true, applicationCreated: false, callbackConfigured: false, permissionsRequested: false },
        updatedAt: '2026-08-30T10:00:00.000Z'
      },
      dataCoverage: { mode: 'all_supported', scopes: [{ id: 'account_profile', label: '账号基础', description: '账号基本信息。' }, { id: 'video_performance', label: '视频表现', description: '视频指标。' }] },
      configuration: {
        mode: 'standalone', groupKey: 'douyin_content_application', groupLabel: '抖音内容移动／网站应用', setupOwnerKey: 'douyin_open', setupOwnerLabel: '抖音开放平台', badgeLabel: '单独配置', summary: '需要单独准备内容移动／网站应用。',
        includedCapabilities: ['账号与视频数据'], sharedSetup: [], additionalSetup: ['逐个内容账号授权'], officialReference: { label: '视频数据能力', url: 'https://developer.open-douyin.com/', verifiedAt: '2026-08-31' }
      },
      setupGuide: { status: 'verified', verifiedAt: null, summary: '按官方路径准备。', portal: { label: '抖音开放平台', url: 'https://open.douyin.com/', loginRequired: true }, securityNotice: '仅申请必要的只读权限。', steps: [{ key: 'identity', progressKey: 'developerIdentityVerified', title: '核验开发者身份', location: '抖音开放平台 > 开发者中心', description: '提交主体资料。', validation: '审核通过截图。', actionUrl: null, actionLabel: null, blocker: null, completionMode: 'manual', requiredInputs: [{ label: 'Client Key', kind: 'copy_to_cogentia', description: '保存至受控位置。' }] }] }
    }])) as typeof fetch;

    const result = await getContentSources();

    expect(result.data[0]).toMatchObject({
      status: 'pending_verification',
      dataCoverage: { mode: 'all_supported', scopes: [{ id: 'account_profile', label: '账号基础', description: '账号基本信息。' }, { id: 'video_performance', label: '视频表现', description: '视频指标。' }] },
      readiness: { setupProgress: { developerIdentityVerified: true, applicationCreated: false } },
      configuration: { mode: 'standalone', setupOwnerKey: 'douyin_open', includedCapabilities: ['账号与视频数据'], additionalSetup: ['逐个内容账号授权'], officialReference: { verifiedAt: '2026-08-31' } },
      setupGuide: { portal: { label: '抖音开放平台', url: 'https://open.douyin.com/', loginRequired: true }, steps: [expect.objectContaining({ progressKey: 'developerIdentityVerified', completionMode: 'manual', requiredInputs: [{ label: 'Client Key', kind: 'copy_to_cogentia', description: '保存至受控位置。' }] })] }
    });
  });

  it('preserves a backend-declared included capability without inheriting a connected state', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([{
      key: 'selected_alliance', label: '精选联盟', status: 'not_configured', capability: '达人分销视频与结算关联',
      configuration: {
        mode: 'included', groupKey: 'douyin_shop_application', groupLabel: '抖店开放平台内的精选联盟能力', setupOwnerKey: 'douyin_shop', setupOwnerLabel: '抖店', badgeLabel: '复用抖店应用', summary: '复用抖店应用，但仍需权限和授权。',
        includedCapabilities: [], sharedSetup: ['抖店开放平台应用'], additionalSetup: ['申请精选联盟权限包'], officialReference: { label: '精选联盟 API', url: 'https://op.jinritemai.com/docs/api-docs/61', verifiedAt: '2026-08-31' }
      }
    }])) as typeof fetch;

    const result = await getContentSources();

    expect(result.data[0]).toMatchObject({
      status: 'unconfigured',
      configuration: { mode: 'included', setupOwnerKey: 'douyin_shop', sharedSetup: ['抖店开放平台应用'], additionalSetup: ['申请精选联盟权限包'] }
    });
  });

  it('fails closed when application setup is absent or incomplete, and recognizes a sanitized saved application without an id', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([
      { key: 'douyin_open', label: '抖音开放平台', status: 'not_configured', capability: '账号数据' },
      {
        key: 'douyin_shop', label: '抖店', status: 'not_configured', capability: '订单数据',
        applicationSetup: {
          configurable: true,
          applicationLabel: '抖店开放平台应用',
          credentialConfigured: true,
          credentialFields: [
            { key: 'appKey', label: 'App Key', required: true },
            { key: 'appSecret', label: 'App Secret', secret: true, required: true }
          ],
          saved: { displayName: '生产抖店应用', publicIdentifier: 'app-key-public', credentialConfigured: true, updatedAt: '2026-08-31T10:00:00.000Z' }
        }
      }
    ])) as typeof fetch;

    const result = await getContentSources();

    expect(result.data[0]?.applicationSetup).toMatchObject({ configurable: false, ownerSourceKey: null, credentialConfigured: false, saved: null, authorizationAvailable: false });
    expect(result.data[1]?.applicationSetup).toMatchObject({
      configurable: true,
      ownerSourceKey: 'douyin_shop',
      credentialConfigured: true,
      credentialFields: [expect.objectContaining({ key: 'appKey', secret: false }), expect.objectContaining({ key: 'appSecret', secret: true })],
      saved: { displayName: '生产抖店应用', publicIdentifier: 'app-key-public', credentialConfigured: true, updatedAt: '2026-08-31T10:00:00.000Z' },
      authorizationAvailable: false
    });
    expect(JSON.stringify(result.data[1]?.applicationSetup.saved)).not.toContain('appSecret');
  });

  it('posts application credentials only to the source-scoped application endpoint', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ sourceKey: 'douyin_open', saved: { displayName: '内容应用', publicIdentifier: 'client-key', credentialConfigured: true } })) as typeof fetch;

    await saveContentSourceApplication('douyin_open', { displayName: '内容应用', fields: { clientKey: 'client-key', clientSecret: 'synthetic-secret' } });

    const request = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as RequestInit;
    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/sources/douyin_open/application', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(String(request.body))).toEqual({ displayName: '内容应用', fields: { clientKey: 'client-key', clientSecret: 'synthetic-secret' } });
  });

  it('saves source readiness through the scoped POST endpoint', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ sourceKey: 'douyin_open', readiness: {
      setupProgress: { developerIdentityVerified: true, applicationCreated: true, callbackConfigured: false, permissionsRequested: false },
      updatedAt: '2026-08-30T11:00:00.000Z'
    } })) as typeof fetch;
    const readiness = {
      setupProgress: { developerIdentityVerified: true, applicationCreated: true, callbackConfigured: false, permissionsRequested: false },
      updatedAt: null
    };

    const result = await saveContentSourceReadiness('douyin_open', readiness);

    const request = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as RequestInit;
    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/sources/douyin_open/readiness', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(String(request.body))).toEqual({ setupProgress: readiness.setupProgress });
    expect(String(request.body)).not.toContain('selectedScopes');
    expect(String(request.body)).not.toContain('updatedAt');
    expect(result.data).toMatchObject({ setupProgress: { applicationCreated: true }, updatedAt: '2026-08-30T11:00:00.000Z' });
  });
});
