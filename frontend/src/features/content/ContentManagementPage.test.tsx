import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimePermissions } from '../../lib/permission';
import { ContentManagementPage, defaultContentFactReportType } from './ContentManagementPage';

const originalFetch = globalThis.fetch;
function jsonResponse(data: unknown, meta?: Record<string, unknown>) { return new Response(JSON.stringify({ data, ...(meta ? { meta } : {}) }), { status: 200, headers: { 'content-type': 'application/json' } }); }
function errorResponse(message: string) { return new Response(JSON.stringify({ error: { message } }), { status: 500, headers: { 'content-type': 'application/json' } }); }

const applicationSetup = (label: string, publicKey: string, publicLabel: string, secretKey: string, secretLabel: string) => ({
  configurable: true, ownerSourceKey: null, applicationLabel: label,
  credentialFields: [
    { key: publicKey, label: publicLabel, required: true, placeholder: `填写${publicLabel}` },
    { key: secretKey, label: secretLabel, secret: true, required: true, placeholder: `填写${secretLabel}` }
  ],
  credentialConfigured: false, saved: null, authorizationAvailable: false
});

const sourceRows = [
  { key: 'douyin_open', label: '抖音开放平台', status: 'unconfigured', capability: '账号、视频与互动数据', dataCoverage: { mode: 'all_supported', scopes: [{ id: 'account_profile', label: '账号基础' }, { id: 'video_performance', label: '视频表现' }] }, configuration: { mode: 'standalone', includedCapabilities: ['互动数据', '粉丝数据'], summary: '用于连接抖音账号。', officialReference: { label: '抖音开放平台', url: 'https://open.douyin.com/' } }, applicationSetup: applicationSetup('抖音开放平台应用', 'clientKey', 'Client Key', 'clientSecret', 'Client Secret'), setupGuide: {} },
  { key: 'oceanengine', label: '巨量引擎／千川', status: 'unconfigured', capability: '投流消耗与归因', dataCoverage: { mode: 'all_supported', scopes: [{ id: 'ad_spend', label: '投流消耗' }] }, configuration: { mode: 'standalone', includedCapabilities: ['平台支付归因'], summary: '用于连接投放账户。', officialReference: { label: '巨量商业开放平台', url: 'https://open.oceanengine.com/' } }, applicationSetup: applicationSetup('巨量商业开放平台应用', 'appId', 'APP ID', 'appSecret', 'Secret'), setupGuide: {} },
  { key: 'douyin_shop', label: '抖店', status: 'unconfigured', capability: '商品与订单归因', dataCoverage: { mode: 'all_supported', scopes: [{ id: 'order_attribution', label: '商品与支付订单归因' }] }, configuration: { mode: 'standalone', includedCapabilities: ['精选联盟达人分销与结算（需额外权限与授权）'], summary: '用于连接抖店店铺。', officialReference: { label: '抖店开放平台', url: 'https://op.jinritemai.com/' } }, applicationSetup: applicationSetup('抖店开放平台应用', 'appKey', 'App Key', 'appSecret', 'App Secret'), setupGuide: {} },
  { key: 'douyin_miniprogram', label: '抖音小程序推广', status: 'unconfigured', capability: '小程序任务与转化', dataCoverage: { mode: 'all_supported', scopes: [{ id: 'task_content', label: '任务内容' }] }, configuration: { mode: 'standalone', includedCapabilities: ['小程序推广转化'], summary: '用于连接抖音小程序。', officialReference: { label: '抖音小程序', url: 'https://developer.open-douyin.com/' } }, applicationSetup: applicationSetup('抖音小程序应用', 'appId', 'AppID', 'appSecret', 'AppSecret'), setupGuide: {} },
  { key: 'selected_alliance', label: '精选联盟', status: 'unconfigured', capability: '达人分销', dataCoverage: { mode: 'all_supported', scopes: [{ id: 'settlement_attribution', label: '结算归因' }] }, configuration: { mode: 'included', includedCapabilities: [], summary: '复用抖店应用。', officialReference: null }, applicationSetup: { configurable: false, ownerSourceKey: 'douyin_shop', applicationLabel: '抖店开放平台应用', credentialFields: [], credentialConfigured: false, saved: null, authorizationAvailable: false }, setupGuide: {} },
  { key: 'manual', label: '手工录入／导入', status: 'available', capability: '本地补录', dataCoverage: { mode: 'all_supported', scopes: [{ id: 'local_import', label: '本地导入' }] }, configuration: { mode: 'manual', includedCapabilities: [], summary: '本地补录。', officialReference: null }, applicationSetup: { configurable: false, ownerSourceKey: null, applicationLabel: '', credentialFields: [], credentialConfigured: false, saved: null, authorizationAvailable: false }, setupGuide: {} }
];

function renderSources() { const route = routeDefinitions.find((item) => item.id === 'content-sources'); if (!route) throw new Error('content-sources route is missing'); return render(<ContentManagementPage route={route} />); }
function installFetch(getSources: () => unknown[]) {
  globalThis.fetch = vi.fn(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/content/sources')) return jsonResponse(getSources());
    if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] });
    if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], freshness: {}, coverage: {} });
    if (path.endsWith('/content/videos')) return jsonResponse([]);
    if (path.endsWith('/content/filter-options')) return jsonResponse({});
    if (path.includes('/application') && init?.method === 'POST') return jsonResponse({ saved: true });
    return jsonResponse([]);
  }) as typeof fetch;
}

describe('ContentManagementPage data sources', () => {
  beforeEach(() => { clearApiGetCache(); configureApiClient({ baseUrl: 'http://content.test/api' }); installFetch(() => sourceRows); });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimePermissions([]); clearApiGetCache(); });

  it('keeps only four standalone platforms in the directory and removes internal guide copy', async () => {
    setRuntimePermissions(['content.view', 'content.sync.manage', 'integration.credentials.manage']); renderSources();
    expect(await screen.findByRole('heading', { name: '抖音开放平台' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '手工样表导入' })).toBeInTheDocument();
    for (const name of ['抖音开放平台', '巨量引擎／千川', '抖店', '抖音小程序推广']) expect(screen.getByRole('button', { name: new RegExp(name) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /精选联盟/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /手工录入/ })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Client Key' })).toBeInTheDocument();
    expect(screen.getByLabelText('Client Secret')).toHaveAttribute('type', 'password');
    for (const copy of ['实际配置关系', '平台路径', '如何确认', '真实验读', '查看说明']) expect(screen.queryByText(copy, { exact: false })).not.toBeInTheDocument();
  });

  it('shows the official application credential fields for each standalone platform', async () => {
    setRuntimePermissions(['content.view', 'content.sync.manage', 'integration.credentials.manage']); renderSources(); await screen.findByRole('textbox', { name: 'Client Key' });
    fireEvent.click(screen.getByRole('button', { name: /巨量引擎／千川/ })); expect(await screen.findByRole('textbox', { name: 'APP ID' })).toBeInTheDocument(); expect(screen.getByLabelText('Secret')).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: /^抖店/ })); expect(await screen.findByRole('textbox', { name: 'App Key' })).toBeInTheDocument(); expect(screen.getByLabelText('App Secret')).toHaveAttribute('type', 'password'); expect(screen.getByText(/精选联盟达人分销与结算/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /抖音小程序推广/ })); expect(await screen.findByRole('textbox', { name: 'AppID' })).toBeInTheDocument(); expect(screen.getByLabelText('AppSecret')).toHaveAttribute('type', 'password');
  });

  it('posts application details, then shows a sanitized saved summary without echoing the secret', async () => {
    let saved = false;
    installFetch(() => sourceRows.map((source) => source.key !== 'douyin_open' || !saved ? source : { ...source, applicationSetup: { ...source.applicationSetup, credentialConfigured: true, saved: { displayName: '内容正式应用', publicIdentifier: 'client-key-local', credentialConfigured: true, updatedAt: '2026-08-31T10:00:00.000Z' } } }));
    const secret = 'synthetic-client-secret-only'; setRuntimePermissions(['content.view', 'content.sync.manage', 'integration.credentials.manage']); renderSources(); await screen.findByRole('textbox', { name: 'Client Key' });
    fireEvent.change(screen.getByRole('textbox', { name: '应用名称' }), { target: { value: '内容正式应用' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Client Key' }), { target: { value: 'client-key-local' } });
    fireEvent.change(screen.getByLabelText('Client Secret'), { target: { value: secret } }); saved = true;
    fireEvent.click(screen.getByRole('button', { name: '保存应用资料' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/sources/douyin_open/application', expect.objectContaining({ method: 'POST' })));
    const request = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.find(([input]) => String(input).endsWith('/content/sources/douyin_open/application'))?.[1] as RequestInit;
    expect(JSON.parse(String(request.body))).toEqual({ displayName: '内容正式应用', fields: { clientKey: 'client-key-local', clientSecret: secret } });
    expect(await screen.findByText('内容正式应用')).toBeInTheDocument(); expect(screen.getByText('client-key-local')).toBeInTheDocument(); expect(screen.getByText('已安全保存')).toBeInTheDocument();
    expect(screen.queryByDisplayValue(secret)).not.toBeInTheDocument(); expect(screen.queryByText(secret)).not.toBeInTheDocument(); expect(screen.getAllByText('未配置').length).toBeGreaterThan(0); expect(screen.getByText('授权功能暂不可用')).toBeInTheDocument();
  });

  it('disables credential entry without integration credential permission and explains the required role', async () => {
    installFetch(() => sourceRows.map((source) => source.key === 'douyin_open' ? { ...source, applicationSetup: { ...source.applicationSetup, credentialConfigured: true, saved: null } } : source));
    setRuntimePermissions(['content.view', 'content.sync.manage']); renderSources();
    expect(await screen.findByText('需要管理员权限')).toBeInTheDocument(); expect(screen.getByText('应用资料已由管理员保存。')).toBeInTheDocument(); expect(screen.queryByRole('textbox', { name: 'Client Key' })).not.toBeInTheDocument(); expect(screen.queryByText('client-key-private')).not.toBeInTheDocument();
  });

  it('keeps an in-flight application save scoped to its source after switching platforms', async () => {
    let resolveSave: (response: Response) => void = () => undefined;
    const pendingSave = new Promise<Response>((resolve) => { resolveSave = resolve; });
    setRuntimePermissions(['content.view', 'content.sync.manage', 'integration.credentials.manage']);
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/sources/douyin_open/application') && init?.method === 'POST') return pendingSave;
      if (path.endsWith('/content/sources')) return jsonResponse(sourceRows);
      if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] });
      return jsonResponse([]);
    }) as typeof fetch;
    renderSources();
    await screen.findByRole('textbox', { name: 'Client Key' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Client Key' }), { target: { value: 'client-key-local' } });
    fireEvent.change(screen.getByLabelText('Client Secret'), { target: { value: 'synthetic-secret' } });
    fireEvent.click(screen.getByRole('button', { name: '保存应用资料' }));
    fireEvent.click(screen.getByRole('button', { name: /^抖店/ }));
    expect(await screen.findByRole('textbox', { name: 'App Key' })).toBeInTheDocument();

    resolveSave(jsonResponse({ sourceKey: 'douyin_open', saved: { displayName: '抖音开放平台应用', publicIdentifier: 'client-key-local', credentialConfigured: true } }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'App Key' })).toBeInTheDocument());
    expect(screen.queryByRole('textbox', { name: 'Client Key' })).not.toBeInTheDocument();
  });

  it('keeps a failed application save error on its original platform after switching', async () => {
    let resolveSave: (response: Response) => void = () => undefined;
    const pendingSave = new Promise<Response>((resolve) => { resolveSave = resolve; });
    setRuntimePermissions(['content.view', 'content.sync.manage', 'integration.credentials.manage']);
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/sources/douyin_open/application') && init?.method === 'POST') return pendingSave;
      if (path.endsWith('/content/sources')) return jsonResponse(sourceRows);
      if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] });
      return jsonResponse([]);
    }) as typeof fetch;
    renderSources();
    await screen.findByRole('textbox', { name: 'Client Key' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Client Key' }), { target: { value: 'client-key-local' } });
    fireEvent.change(screen.getByLabelText('Client Secret'), { target: { value: 'synthetic-secret' } });
    fireEvent.click(screen.getByRole('button', { name: '保存应用资料' }));
    fireEvent.click(screen.getByRole('button', { name: /^抖店/ }));
    await screen.findByRole('textbox', { name: 'App Key' });

    resolveSave(errorResponse('抖音应用资料保存失败'));
    await waitFor(() => expect(document.querySelector('.content-sources__form-error')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /抖音开放平台/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('抖音应用资料保存失败');
    expect(screen.getByRole('textbox', { name: 'Client Key' })).toHaveValue('client-key-local');
    expect(screen.getByLabelText('Client Secret')).toHaveValue('synthetic-secret');
  });

  it('clears a failed source load when retrying succeeds', async () => {
    let attempts = 0; setRuntimePermissions(['content.view', 'content.sync.manage', 'integration.credentials.manage']);
    globalThis.fetch = vi.fn(async (input) => { const path = new URL(String(input)).pathname; if (path.endsWith('/content/sources')) { attempts += 1; return attempts === 1 ? errorResponse('数据源服务暂不可用') : jsonResponse(sourceRows); } if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] }); return jsonResponse([]); }) as typeof fetch;
    renderSources(); expect(await screen.findByText('平台连接无法加载')).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: '重试' })); expect(await screen.findByRole('textbox', { name: 'Client Key' })).toBeInTheDocument(); expect(screen.queryByText('平台连接无法加载')).not.toBeInTheDocument();
  });
});

describe('导入事实默认报表选择', () => {
  it('优先选择已有确认事实的报表，否则回退到目录首项', () => {
    const reports = [
      { reportType: 'empty', factCount: 0 },
      { reportType: 'confirmed', factCount: 4 },
      { reportType: 'later', factCount: 1 }
    ] as never[];
    expect(defaultContentFactReportType(reports)?.reportType).toBe('confirmed');
    expect(defaultContentFactReportType([{ reportType: 'empty', factCount: 0 }] as never[])?.reportType).toBe('empty');
  });
});

function installImportedFactTableFetch(canViewSensitiveMetrics: boolean) {
  globalThis.fetch = vi.fn(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/content/analysis/catalog')) return jsonResponse({ mappingVersion: 'map-v1', reportTypes: [{ reportType: 'ad_material_daily', label: '素材日报', originPlatform: '巨量引擎／千川', grain: 'daily', entityKind: 'material', dimensions: [{ key: 'publish_time', label: '发布时间' }, { key: 'material_created_at', label: '素材创建时间' }], metrics: [{ key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }, { key: 'spend', label: '保密消耗', unit: 'cents', aggregation: 'sum', sensitive: true }], factCount: 1, latestConfirmedAt: '2026-09-01T09:00:00.000Z' }] });
    if (path.endsWith('/content/analysis/facts')) return jsonResponse({ rows: [{ id: 'CF-1', source: 'manual', reportType: 'ad_material_daily', grain: 'daily', date: '2026-08-31', period: { start: null, end: null }, entity: { materialName: '本地验收素材' }, dimensions: { publish_time: '2026-08-30 12:00:00', material_created_at: '2026-08-29 09:00:00' }, metrics: { views: 123, spend: 12345 }, attributes: { 素材名称: '本地验收素材' }, mappingVersion: 'map-v1' }], total: 1, canViewSensitiveMetrics });
    if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], freshness: {}, coverage: {} });
    if (path.endsWith('/content/videos')) return jsonResponse([]);
    if (path.endsWith('/content/filter-options')) return jsonResponse({});
    if (path.endsWith('/content/sources')) return jsonResponse(sourceRows);
    return jsonResponse({ rows: [] });
  }) as typeof fetch;
}

describe('导入事实多维表格', () => {
  beforeEach(() => { clearApiGetCache(); configureApiClient({ baseUrl: 'http://content.test/api' }); setRuntimePermissions(['content.view']); });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimePermissions([]); clearApiGetCache(); });

  it('uses catalog dimension keys against fact dimensions while retaining the supplied labels', async () => {
    installImportedFactTableFetch(false);
    const route = routeDefinitions.find((item) => item.id === 'content-videos');
    if (!route) throw new Error('content-videos route is missing');
    render(<ContentManagementPage route={route} />);

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/catalog'), expect.anything()));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/facts?'), expect.anything()));
    expect(await screen.findByRole('columnheader', { name: /发布时间/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /素材创建时间/ })).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('2026-08-30 12:00:00')).toBeInTheDocument();
    expect(within(table).getByText('2026-08-29 09:00:00')).toBeInTheDocument();
  });

  it('masks sensitive fact values unless the facts response grants access', async () => {
    installImportedFactTableFetch(false);
    const route = routeDefinitions.find((item) => item.id === 'content-videos');
    if (!route) throw new Error('content-videos route is missing');
    const first = render(<ContentManagementPage route={route} />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/catalog'), expect.anything()));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/facts?'), expect.anything()));
    expect(await screen.findByRole('columnheader', { name: /保密消耗/ })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).queryByText('¥123')).not.toBeInTheDocument();
    first.unmount();

    clearApiGetCache();
    installImportedFactTableFetch(true);
    render(<ContentManagementPage route={route} />);
    expect(await screen.findByRole('columnheader', { name: /保密消耗/ })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('¥123')).toBeInTheDocument();
  });
});

const importBatch = (overrides: Record<string, unknown> = {}) => ({
  id: 'IMPORT-1', sourceFilename: '内容日报.xlsx', status: 'checked', originPlatform: 'oceanengine', originPlatformLabel: '巨量引擎／千川', reportType: 'ad_daily', reportTypeLabel: '投放日数据', reportLevel: 'material', reportLevelLabel: '素材', sheetName: '日报', headerRow: 1,
  detectedDateStart: '2026-08-31', detectedDateEnd: '2026-08-31', periodStart: null, periodEnd: null, recordsRead: 12, recordsAccepted: 10, recordsRejected: 2, projectedFacts: 10, ignoredSummaryRows: 1, canConfirm: true, requiresPeriodConfirmation: false, warnings: [], createdAt: '2026-09-01T02:00:00.000Z', confirmedAt: null,
  ...overrides
});

function installImportFetch({ summary = {}, checked = importBatch(), afterConfirmSummary }: { summary?: Record<string, unknown>; checked?: Record<string, unknown>; afterConfirmSummary?: Record<string, unknown> } = {}) {
  let confirmed = false;
  globalThis.fetch = vi.fn(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/content/imports/summary')) return jsonResponse(confirmed && afterConfirmSummary ? afterConfirmSummary : summary);
    if (path.endsWith('/content/imports/check-file') && init?.method === 'POST') return jsonResponse(checked);
    if (/\/content\/imports\/[^/]+\/confirm$/.test(path) && init?.method === 'POST') { confirmed = true; return jsonResponse({ ...checked, status: 'confirmed', storageStage: 'raw_confirmed', confirmedAt: '2026-09-01T03:00:00.000Z' }); }
    if (path.endsWith('/content/imports')) return jsonResponse({ rows: confirmed ? [{ ...checked, status: 'confirmed', storageStage: 'raw_confirmed' }] : [] });
    if (path.endsWith('/content/sources')) return jsonResponse(sourceRows);
    if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] });
    return jsonResponse([]);
  }) as typeof fetch;
}

describe('ContentManagementPage manual imports', () => {
  beforeEach(() => { clearApiGetCache(); configureApiClient({ baseUrl: 'http://content.test/api' }); });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimePermissions([]); clearApiGetCache(); });

  it('shows an empty confirmed coverage state without inventing an imported date', async () => {
    installImportFetch(); setRuntimePermissions(['content.view', 'content.sync.manage']); renderSources();
    expect(await screen.findByRole('heading', { name: '手工样表导入' })).toBeInTheDocument();
    expect(screen.getByText('暂无已确认数据；校验暂存不会改变覆盖范围。')).toBeInTheDocument();
    expect(screen.getByText('校验记录会保留')).toBeInTheDocument();
    expect(screen.getByText('校验即在受控原始层暂存原始行；待确认和失败记录均作为审计底稿保留，页面不会删除它们。')).toBeInTheDocument();
    expect(screen.getByText('最晚已入库数据日期')).toBeInTheDocument();
    expect(screen.getAllByText('暂无').length).toBeGreaterThan(0);
  });

  it('shows confirmed coverage at source, report type, and report level without treating the global range as complete', async () => {
    installImportFetch({ summary: {
      coverageStart: '2026-08-01', coverageEnd: '2026-08-31', lastDataDate: '2026-08-31', nextSuggestedDate: '2026-09-01', confirmedBatches: 2, confirmedRows: 20,
      breakdown: [{ originPlatform: 'oceanengine', originPlatformLabel: '巨量引擎／千川', reportType: 'ad_daily', reportTypeLabel: '投放日数据', reportLevel: 'material', reportLevelLabel: '素材', coverageStart: '2026-08-10', coverageEnd: '2026-08-31', lastDataDate: '2026-08-31', nextSuggestedDate: '2026-09-01', confirmedBatches: 2, confirmedRows: 20, lastConfirmedAt: '2026-09-01T03:00:00.000Z' }]
    } }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderSources();
    expect(await screen.findByText('整体已确认范围（仅作参考）')).toBeInTheDocument();
    expect(screen.getByText('整体范围不代表每类报表完整')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '已确认覆盖明细' })).toBeInTheDocument();
    expect(screen.getByText('投放日数据 · 素材')).toBeInTheDocument();
    expect(screen.getByText('2026-08-10 至 2026-08-31')).toBeInTheDocument();
    expect(screen.getAllByText('2026-09-01（仅供参考）').length).toBeGreaterThan(0);
  });

  it('prompts for a period only when the checked file requires confirmation', async () => {
    installImportFetch({ checked: importBatch({ requiresPeriodConfirmation: true, detectedDateStart: null, detectedDateEnd: null }) }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderSources();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change(screen.getByLabelText('选择导入文件'), { target: { files: [new File(['x'], '内容日报.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    expect(await screen.findByText(/确认统计日期范围/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认此批次' })).toBeDisabled();
  });

  it('uses a detected daily range without displaying a manual date picker', async () => {
    installImportFetch({ checked: importBatch() }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderSources();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change(screen.getByLabelText('选择导入文件'), { target: { files: [new File(['x'], '内容日报.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    expect(await screen.findByText('2026-08-31')).toBeInTheDocument();
    expect(screen.queryByLabelText('确认统计日期范围')).not.toBeInTheDocument();
  });

  it('refreshes the coverage and history only after a successful confirmation', async () => {
    installImportFetch({ summary: {}, afterConfirmSummary: { coverageStart: '2026-08-31', coverageEnd: '2026-08-31', lastDataDate: '2026-08-31', confirmedBatches: 1, confirmedRows: 10, lastConfirmedAt: '2026-09-01T03:00:00.000Z' } }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderSources();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change(screen.getByLabelText('选择导入文件'), { target: { files: [new File(['x'], '内容日报.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认此批次' }));
    await waitFor(() => expect(screen.getAllByText('2026-08-31').length).toBeGreaterThan(0));
    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/imports/IMPORT-1/confirm', expect.objectContaining({ method: 'POST' }));
    expect(screen.getByText('该批已生成 10 条分析事实，并自动进入图表和多维表格。')).toBeInTheDocument();
  });

  it('keeps the import workflow read-only without content.sync.manage', async () => {
    installImportFetch(); setRuntimePermissions(['content.view']); renderSources();
    await screen.findByRole('heading', { name: '手工样表导入' });
    expect(screen.getByText('当前为只读权限')).toBeInTheDocument();
    expect(screen.getByText(/内容同步管理权限/)).toBeInTheDocument();
    expect(screen.getByLabelText('选择导入文件')).toBeDisabled();
  });

  it('explains an already confirmed duplicate without offering another confirmation', async () => {
    installImportFetch({ checked: importBatch({ status: 'confirmed', storageStage: 'raw_confirmed', canConfirm: false, confirmedAt: '2026-09-01T03:00:00.000Z' }) });
    setRuntimePermissions(['content.view', 'content.sync.manage']); renderSources();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change(screen.getByLabelText('选择导入文件'), { target: { files: [new File(['x'], '内容日报.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    expect(await screen.findByText('该文件已确认')).toBeInTheDocument();
    expect(screen.getByText('系统返回已确认批次，已生成 10 条分析事实；分析事实与原始暂存均保持可追溯。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认此批次' })).toBeDisabled();
  });

  it('keeps a failed check out of coverage and disables confirmation', async () => {
    installImportFetch({ checked: importBatch({ status: 'failed', canConfirm: false, warnings: ['缺少必填列'] }) }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderSources();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change(screen.getByLabelText('选择导入文件'), { target: { files: [new File(['x'], '失败样表.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    expect(await screen.findByText('当前批次不能确认')).toBeInTheDocument();
    expect(screen.getByText('失败或已拒绝的批次不会影响已确认覆盖；原始审计记录会保留，请根据提示修正文件。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认此批次' })).toBeDisabled();
  });
});

const workspaceVideos = [
  { id: 'VIDEO-1', title: '新品成分讲解', accountId: 'ACCOUNT-1', accountName: '品牌官方号', creatorName: '', ownershipType: 'self_operated', productId: 'PRODUCT-1', productName: '产品甲', promotionScenes: ['新品冷启动'], labels: ['知识科普'], reviewStatus: 'reviewed', promotionStatus: 'organic', sourceKinds: ['manual'], identityStatus: 'confirmed', publishedAt: '2026-08-28T08:00:00.000Z', freshnessAt: '2026-08-30T08:00:00.000Z', coverage: 'partial', playCount: 1200, likeCount: 40, commentCount: 8, shareCount: 3, adSpendCents: 0, attributedPaymentCents: 0, paymentRoi: null },
  { id: 'VIDEO-2', title: '达人体验记录', accountId: 'ACCOUNT-2', accountName: '达人账号', creatorName: '达人甲', ownershipType: 'selected_alliance', productId: 'PRODUCT-1', productName: '产品甲', promotionScenes: ['达人种草', '新品冷启动'], labels: ['真实体验', '知识科普'], reviewStatus: 'pending', promotionStatus: 'pending_mapping', sourceKinds: ['manual', 'douyin_open'], identityStatus: 'pending', publishedAt: '2026-08-29T08:00:00.000Z', freshnessAt: '2026-08-30T08:00:00.000Z', coverage: 'partial', playCount: 800, likeCount: 20, commentCount: 5, shareCount: 2, adSpendCents: 10000, attributedPaymentCents: 24000, paymentRoi: 2.4 }
];

const workspaceDashboard = {
  summary: { videos: 2, accounts: 2, playCount: 2000, likeCount: 60, commentCount: 13, shareCount: 5, adSpendCents: 10000, attributedPaymentCents: 24000, paymentRoi: 2.4 },
  trend: [],
  groupRows: [{ key: 'PRODUCT-1', value: '产品甲', videos: 2, playCount: 2000, likeCount: 60, commentCount: 13, shareCount: 5, adSpendCents: 10000, attributedPaymentCents: 24000, paymentRoi: 2.4 }],
  rankings: workspaceVideos,
  freshness: { latestAt: '2026-08-30T08:00:00.000Z' },
  coverage: { status: 'partial', note: '手工样例仅覆盖部分指标' }
};

function installWorkspaceFetch() {
  globalThis.fetch = vi.fn(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/content/dashboard')) return jsonResponse(workspaceDashboard);
    if (path.endsWith('/content/videos')) return jsonResponse(workspaceVideos, { total: workspaceVideos.length, fieldAccess: { contentMetrics: true } });
    if (path.endsWith('/content/filter-options')) return jsonResponse({ accounts: [{ id: 'ACCOUNT-1', name: '品牌官方号' }], products: [{ id: 'PRODUCT-1', name: '产品甲' }], scenes: [{ id: 'SCENE-1', name: '新品冷启动' }], labels: [{ id: 'LABEL-1', name: '知识科普' }], sourceKinds: [{ id: 'manual', name: 'manual' }] });
    if (path.endsWith('/content/sources')) return jsonResponse(sourceRows);
    if (path.endsWith('/content/entities')) return jsonResponse({ rows: [{ id: 'CE-1', platform: '抖音', contentId: 'VIDEO-001', title: '新品成分讲解', publishedAt: '2026-08-20T08:00:00.000Z', latestObservedAt: '2026-08-31T10:00:00.000Z', sourceOrigins: ['抖音罗盘', '全域推广'], sourceReportTypes: ['自然作品', '全域视频日报'], ingestionMethod: 'Excel 导入', observationCount: 3, fields: { playCount: { key: 'playCount', label: '播放量', value: 1234, kind: 'metric', unit: 'count', sensitive: false, reportType: 'natural_works', sourceHeader: '播放量', observedAt: '2026-08-31T10:00:00.000Z', originPlatform: '抖音罗盘', sourceSystem: '罗盘' }, spend: { key: 'spend', label: '投放消耗', value: 34567, kind: 'metric', unit: 'cents', sensitive: true, reportType: 'full_domain_ad_video_daily', sourceHeader: '消耗', observedAt: '2026-08-31T10:00:00.000Z', originPlatform: '全域推广', sourceSystem: '巨量引擎' } } }], total: 1, page: 1, pageSize: 50, fieldDefinitions: [{ key: 'playCount', label: '播放量', kind: 'metric', unit: 'count', sensitive: false }, { key: 'spend', label: '投放消耗', kind: 'metric', unit: 'cents', sensitive: true }], unmatchedFactCount: 2, canViewSensitiveMetrics: true });
    if (path.endsWith('/content/saved-views') && init?.method === 'POST') return jsonResponse({ id: 'VIEW-1', name: '复盘视图' });
    if (path.endsWith('/content/saved-views')) return jsonResponse({ rows: [] });
    return jsonResponse([]);
  }) as typeof fetch;
}

function renderContentRoute(routeId: string) {
  const route = routeDefinitions.find((item) => item.id === routeId);
  if (!route) throw new Error(`${routeId} route is missing`);
  return render(<ContentManagementPage route={route} />);
}

describe('ContentManagementPage data workspace', () => {
  beforeEach(() => { clearApiGetCache(); configureApiClient({ baseUrl: 'http://content.test/api' }); installWorkspaceFetch(); setRuntimePermissions(['content.view', 'content.manage', 'content.metrics.field.view']); });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimePermissions([]); clearApiGetCache(); });

  it('uses one shared analytics workspace with truthful empty trend and source coverage', async () => {
    renderContentRoute('content-overview');

    expect(await screen.findByRole('heading', { name: '内容数据工作台' })).toBeInTheDocument();
    for (const tab of ['数据分析', '多维表格', '账号与达人', '数据源与导入']) expect(screen.getByRole('tab', { name: tab })).toBeInTheDocument();
    expect(screen.getByText('日期范围当前按内容发布时间筛选；样表接入后将另设指标观察日期。')).toBeInTheDocument();
    expect(screen.getByText('当前日期筛选只选择发布时间范围内的内容；曲线展示这些内容已导入的全生命周期观察趋势。')).toBeInTheDocument();
    expect(screen.getByText('导入包含观察日期的样表后，这里会生成真实趋势。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '数据覆盖与口径' })).toBeInTheDocument();
    expect(screen.getByText('手工样例仅覆盖部分指标')).toBeInTheDocument();
  });

  it('paginates non-additive observation series through the server and resets the initial request to page one', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input)); const path = url.pathname;
      if (path.endsWith('/content/analysis/catalog')) return jsonResponse({ mappingVersion: 'map-v1', reportTypes: [{ reportType: 'self_commerce_video_period', label: '自营视频周期', originPlatform: '抖音罗盘', grain: 'work_snapshot', entityKind: 'work', dimensions: [], metrics: [{ key: 'completionRate', label: '完播率', unit: 'percent', aggregation: 'not_additive', sensitive: false }], factCount: 101, latestConfirmedAt: '2026-09-01T09:00:00.000Z' }] });
      if (path.endsWith('/content/analysis/facts')) return jsonResponse({ rows: [], total: 101, canViewSensitiveMetrics: true });
      if (path.endsWith('/content/analysis/summary')) { const page = Number(url.searchParams.get('page') ?? '1'); return jsonResponse({ selection: {}, metric: { key: 'completionRate', label: '完播率', unit: 'percent', aggregation: 'not_additive', sensitive: false }, coverage: {}, totals: { value: null, entityCount: 101 }, series: [{ key: `CF-${page}`, label: `第 ${page} 页观测`, value: 0.58 }], seriesPagination: { page, pageSize: 100, total: 101, totalPages: 2, hasMore: page < 2 }, warnings: [], canViewSensitiveMetrics: true }); }
      if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], rankings: [], freshness: {}, coverage: {} });
      if (path.endsWith('/content/videos')) return jsonResponse([], { total: 0 });
      if (path.endsWith('/content/filter-options')) return jsonResponse({});
      if (path.endsWith('/content/sources')) return jsonResponse(sourceRows);
      return jsonResponse([]);
    }) as typeof fetch;
    renderContentRoute('content-overview');

    await waitFor(() => expect(document.querySelector('.content-import-facts > .content-pagination')).toHaveTextContent('逐事实观测：当前第 1 / 2 页，共 101 条；每页最多 100 条'));
    expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/summary?reportType=self_commerce_video_period&metricKey=completionRate&groupBy=date&page=1&pageSize=100'), expect.anything());
    fireEvent.click(screen.getByRole('button', { name: '下一页观测' }));
    await waitFor(() => expect(document.querySelector('.content-import-facts > .content-pagination')).toHaveTextContent('逐事实观测：当前第 2 / 2 页，共 101 条；每页最多 100 条'));
    expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('groupBy=date&page=2&pageSize=100'), expect.anything());
  });

  it('renders a content database keyed by fixed content ID and keeps raw facts as an audit section', async () => {
    const { container } = renderContentRoute('content-videos');

    expect(await screen.findByRole('heading', { name: '内容数据库' })).toBeInTheDocument();
    expect(screen.getByText('新品成分讲解')).toBeInTheDocument();
    expect(screen.getByText('VIDEO-001')).toBeInTheDocument();
    expect(screen.getByText('抖音罗盘、全域推广')).toBeInTheDocument();
    expect(screen.getByText('Excel 导入')).toBeInTheDocument();
    expect(screen.getByText(/2 条来源事实尚未关联内容 ID/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '来源事实明细' })).toBeInTheDocument();
    expect(container.querySelectorAll('table')).toHaveLength(1);
    expect(screen.queryByText('已完成身份关联的视频主表')).not.toBeInTheDocument();
  });
});
