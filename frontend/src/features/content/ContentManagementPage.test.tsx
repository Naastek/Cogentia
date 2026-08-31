import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimePermissions } from '../../lib/permission';
import { ContentManagementPage } from './ContentManagementPage';

const originalFetch = globalThis.fetch;
function jsonResponse(data: unknown) { return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } }); }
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
  });

  it('clears a failed source load when retrying succeeds', async () => {
    let attempts = 0; setRuntimePermissions(['content.view', 'content.sync.manage', 'integration.credentials.manage']);
    globalThis.fetch = vi.fn(async (input) => { const path = new URL(String(input)).pathname; if (path.endsWith('/content/sources')) { attempts += 1; return attempts === 1 ? errorResponse('数据源服务暂不可用') : jsonResponse(sourceRows); } if (path.endsWith('/content/sync-runs')) return jsonResponse({ rows: [] }); return jsonResponse([]); }) as typeof fetch;
    renderSources(); expect(await screen.findByText('平台连接无法加载')).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: '重试' })); expect(await screen.findByRole('textbox', { name: 'Client Key' })).toBeInTheDocument(); expect(screen.queryByText('平台连接无法加载')).not.toBeInTheDocument();
  });
});
