import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setRuntimePermissions } from '../../lib/permission';
import type { RouteDefinition } from '../../app/routes';
import { PlatformConnectorsPage } from './PlatformConnectorsPage';

const route: RouteDefinition = {
  id: 'integration-connectors',
  path: '/integration/connectors',
  title: '平台连接中心',
  centerId: 'integration',
  pageId: 'integration-connectors',
  type: 'settings',
  permission: 'integration.view',
  releaseStatus: 'released'
};

const platforms = [
  {
    code: 'taobao',
    label: '淘宝',
    connectionCount: 1,
    shopCount: 2,
    status: 'active',
    health: 'healthy',
    lastSuccessfulSyncAt: '2026-07-25T08:45:12.000Z',
    capabilities: { orders: 'supported', products: 'supported', sku: 'supported', refunds: 'supported', customerService: 'conditional' },
    customerServiceNote: '千牛客服需要单独申请权限。'
  },
  {
    code: 'weixin_shop',
    label: '微信视频号',
    connectionCount: 0,
    shopCount: 0,
    status: 'unconfigured',
    health: 'not_started',
    lastSuccessfulSyncAt: null,
    capabilities: { orders: 'supported', products: 'supported', sku: 'supported', refunds: 'supported', customerService: 'webhook_only' },
    customerServiceNote: '切换后从回调开始采集。'
  }
];

function jsonResponse(data: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify({ data, meta: { total: Array.isArray(data) ? data.length : undefined } }), {
    status,
    headers: { 'Content-Type': 'application/json' }
  }));
}

describe('PlatformConnectorsPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setRuntimePermissions(['integration.view', 'integration.manage', 'integration.credentials.manage']);
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/integration/platforms')) return jsonResponse(platforms);
      if (url.includes('/authorization') && !url.endsWith('/authorization/steps')) {
        return jsonResponse({
          connector: { id: 'CONN-1', platform: 'taobao', displayName: '阿里官方应用', authMode: 'official_oauth', status: 'draft' },
          platform: { code: 'taobao', label: '淘宝', portalName: '淘宝开放平台' },
          credentialFields: [
            { key: 'appKey', label: 'App Key', secret: false, placeholder: '请输入 App Key' },
            { key: 'appSecret', label: 'App Secret', secret: true, placeholder: '请输入 App Secret' }
          ],
          permissionGroups: [
            { key: 'trade', label: '订单与交易', requirement: 'required', note: '用于订单和日变化同步。' }
          ],
          credential: { configured: false, maskedValue: null, updatedAt: null },
          steps: [
            { key: 'application_created', label: '创建平台应用', description: '在平台后台创建应用。', status: 'pending', completionMode: 'manual' },
            { key: 'credentials_saved', label: '保存应用凭证', description: '填写应用标识和密钥。', status: 'pending', completionMode: 'system' },
            { key: 'permissions_requested', label: '申请数据权限', description: '申请订单、商品和退款权限。', status: 'pending', completionMode: 'manual' },
            { key: 'callback_configured', label: '配置回调', description: '待平台适配器和回调地址开放后由系统验证，当前不可人工完成。', status: 'pending', completionMode: 'adapter' },
            { key: 'shop_authorized', label: '授权店铺', description: '适配器上线后发起店铺授权。', status: 'pending', completionMode: 'adapter' }
          ]
        });
      }
      if (url.endsWith('/credentials') && init?.method === 'POST') {
        return jsonResponse({ configured: true, maskedValue: '••••••••', updatedAt: '2026-07-25T10:00:00.000Z', keyVersion: 'v1' });
      }
      if (url.endsWith('/authorization/steps') && init?.method === 'POST') {
        return jsonResponse({ steps: [{ key: 'application_created', status: 'completed', completionMode: 'manual' }] });
      }
      if (url.endsWith('/integration/connectors') && init?.method === 'POST') {
        return jsonResponse({ id: 'CONN-2', platform: 'weixin_shop', displayName: '微信官方应用', authMode: 'self_developed', status: 'draft' }, 201);
      }
      if (url.endsWith('/integration/connectors')) {
        return jsonResponse([{ id: 'CONN-1', platform: 'taobao', displayName: '阿里官方应用', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:00:00.000Z', updatedAt: '2026-07-25T08:00:00.000Z' }]);
      }
      return jsonResponse({}, 404);
    });
  });

  it('shows platform health and opens a connection draft flow for managers', async () => {
    render(<PlatformConnectorsPage integrationWrites route={route} />);

    expect(await screen.findByText('淘宝')).toBeInTheDocument();
    expect(screen.getByText('微信视频号')).toBeInTheDocument();
    expect(screen.getByText('仅回调')).toBeInTheDocument();
    expect(screen.getByText('千牛客服需要单独申请权限。')).toBeInTheDocument();
    const setup = screen.getByRole('region', { name: '平台接入步骤' });
    expect(within(setup).getAllByRole('listitem')).toHaveLength(5);
    expect(within(setup).getByText('申请数据权限')).toBeInTheDocument();
    expect(within(setup).getByText('配置平台回调')).toBeInTheDocument();
    expect(within(setup).getByText(/当前不可人工完成/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '连接新平台' }));
    expect(screen.getByRole('dialog', { name: '新建平台连接' })).toBeInTheDocument();
    expect(screen.getByLabelText('连接名称')).toBeInTheDocument();
  });

  it('keeps write actions visible but explains why they are unavailable to integration viewers', async () => {
    setRuntimePermissions(['integration.view']);
    render(<PlatformConnectorsPage integrationWrites route={route} />);

    await screen.findByText('淘宝');
    expect(screen.getByRole('button', { name: '连接新平台' })).toBeDisabled();
    expect(screen.getByText(/当前账号只有查看权限/)).toBeInTheDocument();
    const taobaoRow = screen.getByText('淘宝').closest('tr');
    fireEvent.click(within(taobaoRow!).getByRole('button', { name: '查看' }));
    expect(screen.getByRole('button', { name: '查看授权步骤' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '凭证设置' })).toBeDisabled();
  });

  it('creates a draft without sending secret fields', async () => {
    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(screen.getByRole('button', { name: '连接新平台' }));

    fireEvent.click(screen.getByRole('combobox', { name: '平台' }));
    fireEvent.click(screen.getByRole('option', { name: '微信视频号' }));
    fireEvent.change(screen.getByLabelText('连接名称'), { target: { value: '微信官方应用' } });
    fireEvent.click(screen.getByRole('combobox', { name: '接入方式' }));
    fireEvent.click(screen.getByRole('option', { name: '商家自研应用' }));
    fireEvent.click(screen.getByRole('button', { name: '保存连接草稿' }));

    await waitFor(() => {
      const postCall = vi.mocked(globalThis.fetch).mock.calls.find(([, init]) => init?.method === 'POST');
      expect(postCall).toBeDefined();
      const body = JSON.parse(String(postCall?.[1]?.body)) as Record<string, unknown>;
      expect(body).toEqual({
        platform: 'weixin_shop',
        displayName: '微信官方应用',
        authMode: 'self_developed'
      });
    });
  });

  it('guides administrators through manual authorization and submits secrets only to the credential endpoint', async () => {
    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    const taobaoRow = screen.getByText('淘宝').closest('tr');
    expect(taobaoRow).not.toBeNull();
    fireEvent.click(within(taobaoRow!).getByRole('button', { name: '查看' }));
    fireEvent.click(screen.getByRole('button', { name: '授权步骤' }));

    const authorizationDialog = await screen.findByRole('dialog', { name: '淘宝授权步骤' });
    expect(within(authorizationDialog).getByText('创建平台应用')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '配置应用凭证' }));
    expect(screen.getByRole('dialog', { name: '淘宝凭证设置' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('App Key'), { target: { value: 'taobao-app-key' } });
    fireEvent.change(screen.getByLabelText('App Secret'), { target: { value: 'taobao-secret-value' } });
    fireEvent.click(screen.getByRole('button', { name: '安全保存凭证' }));

    await waitFor(() => {
      const credentialCall = vi.mocked(globalThis.fetch).mock.calls.find(([input, init]) =>
        String(input).endsWith('/credentials') && init?.method === 'POST'
      );
      expect(credentialCall).toBeDefined();
      expect(JSON.parse(String(credentialCall?.[1]?.body))).toEqual({
        fields: { appKey: 'taobao-app-key', appSecret: 'taobao-secret-value' }
      });
    });
    expect(screen.queryByDisplayValue('taobao-secret-value')).not.toBeInTheDocument();
  });

  it('does not render credential fields for connection managers without the sensitive permission', async () => {
    setRuntimePermissions(['integration.view', 'integration.manage']);
    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    const taobaoRow = screen.getByText('淘宝').closest('tr');
    expect(taobaoRow).not.toBeNull();
    fireEvent.click(within(taobaoRow!).getByRole('button', { name: '查看' }));
    fireEvent.click(screen.getByRole('button', { name: '授权步骤' }));

    expect(await screen.findByText('需要“平台凭证管理”权限才能填写或替换密钥。')).toBeInTheDocument();
    expect(screen.queryByLabelText('App Secret')).not.toBeInTheDocument();
  });

  it('clears the previous authorization before a different connector fails to load', async () => {
    vi.mocked(globalThis.fetch).mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/integration/platforms')) return jsonResponse(platforms);
      if (url.endsWith('/integration/connectors')) {
        return jsonResponse([
          { id: 'CONN-A', platform: 'taobao', displayName: '连接 A', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:00:00.000Z', updatedAt: '2026-07-25T08:00:00.000Z' },
          { id: 'CONN-B', platform: 'taobao', displayName: '连接 B', authMode: 'official_oauth', status: 'draft', health: 'not_started', shopCount: 0, authorizedAt: null, lastSuccessfulSyncAt: null, createdAt: '2026-07-25T08:01:00.000Z', updatedAt: '2026-07-25T08:01:00.000Z' }
        ]);
      }
      if (url.includes('/CONN-A/authorization')) {
        return jsonResponse({
          connector: { id: 'CONN-A', platform: 'taobao', displayName: '连接 A', authMode: 'official_oauth', status: 'draft' },
          platform: { code: 'taobao', label: '淘宝', portalName: '淘宝开放平台' },
          credentialFields: [{ key: 'appSecret', label: 'App Secret', secret: true, placeholder: '请输入 App Secret' }],
          permissionGroups: [],
          credential: { configured: false, maskedValue: null, updatedAt: null },
          steps: []
        });
      }
      if (url.includes('/CONN-B/authorization')) {
        return Promise.resolve(new Response(JSON.stringify({
          error: { code: 'LOAD_FAILED', message: '连接 B 授权加载失败' }
        }), { status: 500, headers: { 'Content-Type': 'application/json' } }));
      }
      return jsonResponse({}, 404);
    });

    render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看' }));
    fireEvent.click(within(screen.getByText('连接 A').closest('.platform-connectors__connector-row')!).getByRole('button', { name: '凭证设置' }));
    expect(await screen.findByLabelText('App Secret')).toBeInTheDocument();
    const authorizationDialog = screen.getByRole('dialog', { name: '淘宝凭证设置' });
    fireEvent.click(within(authorizationDialog).getAllByRole('button', { name: '关闭' }).at(-1)!);

    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看' }));
    fireEvent.click(within(screen.getByText('连接 B').closest('.platform-connectors__connector-row')!).getByRole('button', { name: '凭证设置' }));
    expect(await screen.findByText('连接 B 授权加载失败')).toBeInTheDocument();
    expect(screen.queryByLabelText('App Secret')).not.toBeInTheDocument();
    expect(screen.queryByText('连接 A')).not.toBeInTheDocument();
  });

  it('offers a standalone credential settings entry and explains disabled environment writes', async () => {
    const { rerender } = render(<PlatformConnectorsPage integrationWrites route={route} />);
    await screen.findByText('淘宝');
    fireEvent.click(within(screen.getByText('淘宝').closest('tr')!).getByRole('button', { name: '查看' }));
    fireEvent.click(screen.getByRole('button', { name: '凭证设置' }));

    expect(await screen.findByRole('dialog', { name: '淘宝凭证设置' })).toBeInTheDocument();
    expect(screen.getByText('尚未配置；保存后可随时重新填写并替换。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '返回授权步骤' })).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole('dialog', { name: '淘宝凭证设置' })).getAllByRole('button', { name: '关闭' }).at(-1)!);
    rerender(<PlatformConnectorsPage integrationWrites={false} route={route} />);

    expect(screen.getByRole('button', { name: '连接新平台' })).toBeDisabled();
    expect(screen.getByText(/当前环境尚未开放平台连接写入/)).toBeInTheDocument();
  });
});
