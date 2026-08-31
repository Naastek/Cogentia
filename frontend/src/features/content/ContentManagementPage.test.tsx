import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimePermissions } from '../../lib/permission';
import { ContentManagementPage } from './ContentManagementPage';

const originalFetch = globalThis.fetch;

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
}

function errorResponse(message: string) {
  return new Response(JSON.stringify({ error: { message } }), { status: 500, headers: { 'content-type': 'application/json' } });
}

const sourceRows = [
  {
    key: 'douyin_open', label: '抖音开放平台', status: 'pending_verification', capability: '账号与自营视频指标',
    readiness: {
      setupProgress: { developerIdentityVerified: true, applicationCreated: false, callbackConfigured: false, permissionsRequested: false },
      updatedAt: '2026-08-30T10:00:00.000Z'
    },
    dataCoverage: { mode: 'all_supported', scopes: [{ id: 'account_profile', label: '账号基础', description: '账号信息。' }, { id: 'video_performance', label: '视频表现', description: '视频指标。' }, { id: 'engagement_metrics', label: '互动数据', description: '互动指标。' }, { id: 'follower_metrics', label: '粉丝数据', description: '粉丝指标。' }] },
    configuration: {
      mode: 'standalone', groupKey: 'douyin_content_application', groupLabel: '抖音内容移动／网站应用', setupOwnerKey: 'douyin_open', setupOwnerLabel: '抖音开放平台', badgeLabel: '单独配置', summary: '需要单独准备抖音内容移动／网站应用。',
      includedCapabilities: ['自营账号资料', '自营视频与互动数据'], sharedSetup: [], additionalSetup: ['创建移动／网站应用', '逐个内容账号授权并完成真实验读'], officialReference: { label: '抖音开放平台视频数据能力', url: 'https://developer.open-douyin.com/', verifiedAt: '2026-08-31' }
    },
    setupGuide: {
      status: 'verified', verifiedAt: null, summary: '按抖音开放平台的官方路径准备应用与权限。', portal: { label: '抖音开放平台', url: 'https://open.douyin.com/', loginRequired: true }, securityNotice: '不要在此页面填写密钥、令牌、授权码或账号密码。',
      steps: [
        { key: 'identity', progressKey: 'developerIdentityVerified', title: '完成开发者身份核验', location: '抖音开放平台 > 开发者中心 > 账号认证', description: '使用与运营主体一致的开发者账号完成认证。', validation: '后台显示认证通过。', actionUrl: 'https://open.douyin.com/', actionLabel: '打开抖音开放平台', blocker: null, completionMode: 'manual', requiredInputs: [{ label: '主体名称', kind: 'platform_input', description: '与认证主体保持一致。' }] },
        { key: 'application', progressKey: 'applicationCreated', title: '创建应用并填写回调', location: '抖音开放平台 > 应用管理 > 创建应用', description: '创建自研应用并按平台要求填写基础资料。', validation: '应用后台生成 Client Key。', actionUrl: 'https://open.douyin.com/', actionLabel: '前往应用管理', blocker: null, completionMode: 'manual', requiredInputs: [{ label: 'Client Key', kind: 'copy_to_cogentia', description: '仅记录到受控凭证库。' }] },
        { key: 'callback', progressKey: 'callbackConfigured', title: '配置回调地址', location: '抖音开放平台 > 应用管理 > 授权配置', description: '等待系统提供有效的授权回调地址。', validation: '平台保存回调配置。', actionUrl: null, actionLabel: null, blocker: '系统尚未提供有效回调地址，暂时不要填写占位地址。', completionMode: 'adapter', requiredInputs: [{ label: '授权回调地址', kind: 'platform_input', description: '未来由系统生成并确认后提供。' }] },
        { key: 'authorization', progressKey: 'permissionsRequested', title: '申请只读权限', location: '抖音开放平台 > 应用管理 > 权限申请', description: '按照业务所需申请官方支持的只读权限。', validation: '平台审核结果可见。', actionUrl: null, actionLabel: null, blocker: null, completionMode: 'manual', requiredInputs: [] }
      ]
    }
  },
  {
    key: 'douyin_shop', label: '抖店', status: 'unconfigured', capability: '商品与订单归因',
    readiness: { setupProgress: { developerIdentityVerified: false, applicationCreated: false, callbackConfigured: false, permissionsRequested: false } },
    dataCoverage: { mode: 'all_supported', scopes: [{ id: 'order_attribution', label: '商品与支付订单归因', description: '订单关联。' }] },
    configuration: {
      mode: 'standalone', groupKey: 'douyin_shop_application', groupLabel: '抖店开放平台应用', setupOwnerKey: 'douyin_shop', setupOwnerLabel: '抖店', badgeLabel: '单独配置', summary: '抖店应用承载订单和获批的精选联盟能力。',
      includedCapabilities: ['商品与支付订单归因', '精选联盟 API 能力（需额外权限与授权）'], sharedSetup: [], additionalSetup: ['创建抖店开放平台应用', '逐店授权并完成真实验读'], officialReference: { label: '抖店开放平台应用接入', url: 'https://op.jinritemai.com/docs/api/140', verifiedAt: '2026-08-31' }
    },
    setupGuide: { status: 'unavailable', verifiedAt: null, summary: '等待官方接入说明确认。', portal: { label: '', url: null, loginRequired: false }, securityNotice: '', steps: [] }
  },
  {
    key: 'oceanengine', label: '巨量引擎／千川', status: 'unconfigured', capability: '投流消耗与平台支付归因',
    readiness: { setupProgress: { developerIdentityVerified: false, applicationCreated: false, callbackConfigured: false, permissionsRequested: false } },
    dataCoverage: { mode: 'all_supported', scopes: [{ id: 'ad_spend', label: '投流消耗', description: '投流数据。' }] },
    configuration: {
      mode: 'standalone', groupKey: 'oceanengine_application', groupLabel: '巨量商业开放平台', setupOwnerKey: 'oceanengine', setupOwnerLabel: '巨量商业开放平台', badgeLabel: '单独配置', summary: '一个商业开放平台连接覆盖巨量与千川业务线。',
      includedCapabilities: ['巨量营销投放数据', '千川投放与归因数据'], sharedSetup: [], additionalSetup: ['创建商业开放平台应用', '逐个投放账户授权'], officialReference: { label: '巨量商业开放平台', url: 'https://open.oceanengine.com/', verifiedAt: '2026-08-31' }
    },
    setupGuide: { status: 'unavailable', verifiedAt: null, summary: '', portal: { label: '', url: null, loginRequired: false }, securityNotice: '', steps: [] }
  },
  {
    key: 'selected_alliance', label: '精选联盟', status: 'unconfigured', capability: '达人分销视频与结算关联',
    readiness: { setupProgress: { developerIdentityVerified: false, applicationCreated: false, callbackConfigured: false, permissionsRequested: false } },
    dataCoverage: { mode: 'all_supported', scopes: [{ id: 'settlement_attribution', label: '结算归因', description: '联盟结算。' }] },
    configuration: {
      mode: 'included', groupKey: 'douyin_shop_application', groupLabel: '抖店开放平台内的精选联盟能力', setupOwnerKey: 'douyin_shop', setupOwnerLabel: '抖店', badgeLabel: '复用抖店应用', summary: '复用抖店开放平台应用，但仍需精选联盟权限和对应授权。',
      includedCapabilities: [], sharedSetup: ['抖店开放平台应用', '应用 App Key 与服务端签名配置'], additionalSetup: ['申请对应精选联盟 API 权限包', '完成达人／抖客等授权'], officialReference: { label: '抖店开放平台精选联盟 API', url: 'https://op.jinritemai.com/docs/api-docs/61', verifiedAt: '2026-08-31' }
    },
    setupGuide: { status: 'unavailable', verifiedAt: null, summary: '', portal: { label: '', url: null, loginRequired: false }, securityNotice: '', steps: [] }
  },
  {
    key: 'douyin_miniprogram', label: '抖音小程序推广', status: 'unconfigured', capability: '小程序任务内容与转化关联',
    readiness: { setupProgress: { developerIdentityVerified: false, applicationCreated: false, callbackConfigured: false, permissionsRequested: false } },
    dataCoverage: { mode: 'all_supported', scopes: [{ id: 'task_content', label: '任务内容', description: '任务与投稿视频。' }] },
    configuration: {
      mode: 'standalone', groupKey: 'douyin_miniprogram_application', groupLabel: '抖音小程序应用', setupOwnerKey: 'douyin_miniprogram', setupOwnerLabel: '抖音小程序推广', badgeLabel: '小程序单独配置', summary: '依赖目标小程序应用，不能继承内容移动／网站应用。',
      includedCapabilities: ['小程序推广任务与投稿视频'], sharedSetup: [], additionalSetup: ['准备目标抖音小程序', '入驻小程序推广计划'], officialReference: { label: '抖音小程序推广计划', url: 'https://developer.open-douyin.com/', verifiedAt: '2026-08-31' }
    },
    setupGuide: { status: 'unavailable', verifiedAt: null, summary: '', portal: { label: '', url: null, loginRequired: false }, securityNotice: '', steps: [] }
  },
  {
    key: 'manual', label: '手工录入／导入', status: 'available', capability: '本地补录',
    readiness: { setupProgress: { developerIdentityVerified: false, applicationCreated: false, callbackConfigured: false, permissionsRequested: false } },
    dataCoverage: { mode: 'all_supported', scopes: [{ id: 'local_import', label: '本地导入', description: '本地数据。' }] },
    configuration: {
      mode: 'manual', groupKey: 'manual_import', groupLabel: '手工录入／导入', setupOwnerKey: null, setupOwnerLabel: null, badgeLabel: '无需平台配置', summary: '不需要平台应用或账号授权。',
      includedCapabilities: [], sharedSetup: [], additionalSetup: ['使用正式导入模板', '核对导入结果'], officialReference: null
    },
    setupGuide: { status: 'manual', verifiedAt: null, summary: '', portal: { label: '', url: null, loginRequired: false }, securityNotice: '', steps: [] }
  }
];

function renderSources() {
  const route = routeDefinitions.find((item) => item.id === 'content-sources');
  if (!route) throw new Error('content-sources route is missing');
  return render(<ContentManagementPage route={route} />);
}

describe('ContentManagementPage data sources', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://content.test/api' });
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/sources/douyin_open/readiness')) {
        return jsonResponse({ sourceKey: 'douyin_open', readiness: { ...JSON.parse(String(init?.body)), updatedAt: '2026-08-30T11:00:00.000Z' } });
      }
      if (path.endsWith('/content/sources')) return jsonResponse(sourceRows);
      if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] });
      if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], freshness: {}, coverage: {} });
      if (path.endsWith('/content/videos')) return jsonResponse([]);
      if (path.endsWith('/content/filter-options')) return jsonResponse({});
      return jsonResponse([]);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    clearApiGetCache();
  });

  it('shows a single-task guide, saves a completed task immediately, and keeps empty sync records collapsed', async () => {
    setRuntimePermissions(['content.view', 'content.sync.manage']);
    renderSources();

    expect(await screen.findByRole('heading', { name: '连接抖音开放平台' })).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    const syncRecords = screen.getByText('同步记录').closest('details');
    expect(syncRecords).not.toHaveAttribute('open');
    expect(screen.queryByText('列设置')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '需要单独配置' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '复用已有应用配置' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '无需平台配置' })).toBeInTheDocument();
    expect(screen.getByText('抖音内容移动／网站应用')).toBeInTheDocument();
    expect(screen.getByText(/账号基础、视频表现、互动数据、粉丝数据会按本连接的实际获批权限一并申请，无需逐项选择/)).toBeInTheDocument();
    expect(screen.queryByText('视频表现')).not.toBeInTheDocument();
    expect(screen.getByText('抖音开放平台 > 应用管理 > 创建应用')).toBeInTheDocument();
    expect(screen.getByText('Client Key')).toBeInTheDocument();
    expect(screen.getByText(/不要在此页面填写密钥、令牌、授权码或账号密码/).closest('details')).not.toHaveAttribute('open');
    expect(screen.getByRole('link', { name: /前往应用管理/ })).toHaveClass('ds-button--primary');
    expect(screen.queryByRole('checkbox', { name: /视频表现|账号基础|互动数据|粉丝数据/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '开始授权' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '保存人工完成进度' })).not.toBeInTheDocument();
    expect(screen.queryByText('已连接')).not.toBeInTheDocument();
    expect(document.querySelectorAll('.content-sources__guide-step[open]')).toHaveLength(1);
    fireEvent.click(screen.getByText('申请只读权限'));
    expect(screen.getByText('申请只读权限').closest('summary')).toHaveTextContent('未开始');
    fireEvent.click(screen.getByText('创建应用并填写回调'));

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索数据源' }), { target: { value: '抖店' } });
    fireEvent.click(screen.getByRole('button', { name: /抖店/ }));
    expect(await screen.findByRole('heading', { name: '连接抖店' })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索数据源' }), { target: { value: '开放' } });
    fireEvent.click(screen.getByRole('button', { name: /抖音开放平台/ }));
    const applicationProgress = document.getElementById('source-douyin_open-progress-applicationCreated') as HTMLInputElement;
    expect(applicationProgress).toBeInTheDocument();
    fireEvent.click(applicationProgress);

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://content.test/api/content/sources/douyin_open/readiness',
      expect.objectContaining({ method: 'POST', body: expect.stringContaining('"setupProgress"') })
    ));
    const readinessRequest = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.find(([input]) => String(input).endsWith('/content/sources/douyin_open/readiness'))?.[1] as RequestInit;
    expect(JSON.parse(String(readinessRequest.body))).toEqual({ setupProgress: expect.objectContaining({ applicationCreated: true }) });
    expect(String(readinessRequest.body)).not.toContain('selectedScopes');
    fireEvent.click(screen.getByText('配置回调地址'));
    expect(await screen.findByText('系统尚未提供有效回调地址，暂时不要填写占位地址。')).toBeInTheDocument();
    expect(screen.queryByText('下一步暂未开放')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('查看说明'));
    expect(screen.getByText(/不要在此页面填写密钥、令牌、授权码或账号密码/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('同步记录'));
    expect(syncRecords).toHaveAttribute('open');
    expect(screen.getByText('暂无同步记录')).toBeInTheDocument();
  });

  it('shows which capability is included and routes to the configuration owner without inheriting connection state', async () => {
    setRuntimePermissions(['content.view', 'content.sync.manage']);
    renderSources();

    await screen.findByRole('heading', { name: '连接抖音开放平台' });
    fireEvent.click(screen.getByRole('button', { name: /精选联盟/ }));

    expect(await screen.findByRole('heading', { name: '精选联盟能力' })).toBeInTheDocument();
    expect(screen.getByText('抖店开放平台内的精选联盟能力')).toBeInTheDocument();
    expect(screen.getByText('复用已有应用配置', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText('应用 App Key 与服务端签名配置')).toBeInTheDocument();
    expect(screen.getByText('申请对应精选联盟 API 权限包')).toBeInTheDocument();
    expect(screen.getByText(/完成抖店配置，也不会自动把本能力标记为已接入/)).toBeInTheDocument();
    expect(screen.queryByText('已连接')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看抖店配置' }));
    expect(await screen.findByRole('heading', { name: '连接抖店' })).toBeInTheDocument();
    expect(screen.getByText('精选联盟 API 能力（需额外权限与授权）')).toBeInTheDocument();
  });

  it('keeps the mini-program application separate and manual import outside platform setup', async () => {
    setRuntimePermissions(['content.view', 'content.sync.manage']);
    renderSources();

    await screen.findByRole('heading', { name: '连接抖音开放平台' });
    fireEvent.click(screen.getByRole('button', { name: /抖音小程序推广/ }));
    expect(await screen.findByText('抖音小程序应用')).toBeInTheDocument();
    expect(screen.getByText(/不能继承内容移动／网站应用/)).toBeInTheDocument();
    expect(screen.getAllByText('小程序单独配置').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /手工录入／导入/ }));
    expect(
      await screen.findByRole('heading', { name: '手工录入／导入', level: 2 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/不需要平台应用或账号授权/)).toBeInTheDocument();
    expect(screen.getAllByText('无需平台配置').length).toBeGreaterThan(0);
  });

  it('shows a clear read-only reason and does not permit saving without content.sync.manage', async () => {
    setRuntimePermissions(['content.view']);
    renderSources();

    expect(await screen.findByText('当前为只读权限')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '保存人工完成进度' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('checkbox', { name: /我已完成这一步/ }).every((control) => (control as HTMLInputElement).disabled)).toBe(true);
  });

  it('clears a failed load error when retrying sources succeeds', async () => {
    let sourceAttempts = 0;
    setRuntimePermissions(['content.view', 'content.sync.manage']);
    globalThis.fetch = vi.fn(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/sources')) {
        sourceAttempts += 1;
        return sourceAttempts === 1 ? errorResponse('数据源服务暂不可用') : jsonResponse(sourceRows);
      }
      if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] });
      if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], freshness: {}, coverage: {} });
      if (path.endsWith('/content/videos')) return jsonResponse([]);
      if (path.endsWith('/content/filter-options')) return jsonResponse({});
      return jsonResponse([]);
    }) as typeof fetch;

    renderSources();
    expect(await screen.findByText('数据源状态无法加载')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByRole('heading', { name: '连接抖音开放平台' })).toBeInTheDocument();
    expect(screen.queryByText('数据源状态无法加载')).not.toBeInTheDocument();
  });

  it('keeps an in-flight save scoped to its source when the user switches sources', async () => {
    let resolveSave: (response: Response) => void = () => undefined;
    const pendingSave = new Promise<Response>((resolve) => { resolveSave = resolve; });
    const alternateSources = sourceRows.map((source) => source.key !== 'douyin_shop' ? source : {
      ...source,
      setupGuide: {
        ...source.setupGuide,
        steps: [{ key: 'shop-application', progressKey: 'applicationCreated', title: '准备抖店应用', location: '抖店后台 > 应用', description: '准备应用资料。', validation: '应用已创建。', actionUrl: null, actionLabel: null, blocker: null, completionMode: 'manual', requiredInputs: [] }]
      }
    });
    setRuntimePermissions(['content.view', 'content.sync.manage']);
    globalThis.fetch = vi.fn((input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/sources/douyin_open/readiness')) return pendingSave;
      if (path.endsWith('/content/sources')) return Promise.resolve(jsonResponse(alternateSources));
      if (path.endsWith('/content/sync-runs')) return Promise.resolve(jsonResponse({ rows: [] }));
      return Promise.resolve(jsonResponse([]));
    }) as typeof fetch;

    renderSources();
    expect(await screen.findByRole('heading', { name: '连接抖音开放平台' })).toBeInTheDocument();
    fireEvent.click(document.getElementById('source-douyin_open-progress-applicationCreated') as HTMLInputElement);
    fireEvent.click(screen.getByRole('button', { name: /抖店/ }));
    expect(await screen.findByRole('heading', { name: '连接抖店' })).toBeInTheDocument();

    resolveSave(jsonResponse({ sourceKey: 'douyin_open', readiness: { setupProgress: { developerIdentityVerified: true, applicationCreated: true, callbackConfigured: false, permissionsRequested: false } } }));
    const shopProgress = document.getElementById('source-douyin_shop-progress-applicationCreated') as HTMLInputElement;
    await waitFor(() => expect(shopProgress).not.toBeDisabled());
    expect(shopProgress).not.toBeChecked();
  });

  it('keeps a step closed across later renders after the user collapses it', async () => {
    setRuntimePermissions(['content.view', 'content.sync.manage']);
    renderSources();

    const currentStep = (await screen.findByText('创建应用并填写回调')).closest('details');
    expect(currentStep).toHaveAttribute('open');
    fireEvent.click(screen.getByText('创建应用并填写回调'));
    expect(currentStep).not.toHaveAttribute('open');
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索数据源' }), { target: { value: '开放' } });
    expect(currentStep).not.toHaveAttribute('open');
  });
});
