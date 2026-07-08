import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { configureApiClient } from '../api/client';
import { routeDefinitions } from '../app/routes';
import { PlatformBrandPage } from '../features/core/CorePages';
import { setRuntimeUser } from '../lib/permission';

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

describe('platform shop row action menu', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimeUser({
      id: 'U-ADMIN-01',
      label: '系统管理员',
      name: '王钧宇',
      permissions: ['system.view', 'sales.view', 'platformShop.manage'],
      roleId: 'system_admin',
      source: 'real'
    });
  });

  afterEach(() => {
    setRuntimeUser(undefined);
    globalThis.fetch = originalFetch;
  });

  it('opens shop actions from a compact per-row menu instead of inline row buttons', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({
          data: [
            {
              id: 'SHOP-WEIXIN-VIDEO',
              shopCode: 'SHOP-WEIXIN-VIDEO',
              channel: 'weixin_video',
              platform: '微信视频号',
              shop: '馥植 Fiteaze',
              owner: 'U-ECM-01 / 陈君权',
              skuMappings: 0,
              frontStoreUrl: 'https://store.example.test/weixin',
              importTemplate: '微信视频号订单模板',
              salesReportScope: '视频号小店销售报表',
              settlementEntity: '微信视频号',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    const shopRow = await screen.findByRole('row', { name: /馥植 Fiteaze.*微信视频号.*SHOP-WEIXIN-VIDEO/ });
    expect(within(shopRow).getByRole('button', { name: '打开 馥植 Fiteaze 操作选单' })).toBeInTheDocument();
    expect(within(shopRow).queryByLabelText('查看店铺')).not.toBeInTheDocument();
    expect(within(shopRow).queryByLabelText('编辑店铺')).not.toBeInTheDocument();
    expect(within(shopRow).queryByLabelText('删除店铺')).not.toBeInTheDocument();

    fireEvent.click(shopRow);
    const actionMenu = screen.getByRole('menu', { name: '馥植 Fiteaze 操作选单' });
    await waitFor(() => expect(screen.getByRole('menuitem', { name: '查看店铺' })).toHaveFocus());
    fireEvent.keyDown(actionMenu, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: '编辑店铺' })).toHaveFocus();
    expect(screen.getByRole('menuitem', { name: '停用店铺' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '删除店铺' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增店铺' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('menuitem', { name: '查看店铺' }));
    expect(screen.getByRole('dialog', { name: '店铺详情' })).toBeInTheDocument();
  });

  it('lets inventory managers maintain aliases without exposing platform shop profile actions', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    setRuntimeUser({
      id: 'U-INVENTORY-01',
      label: '出库操作员',
      name: '刘晓阳',
      permissions: ['inventory.view', 'inventory.manage'],
      roleId: 'inventory_operator',
      source: 'real'
    });
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    let aliases = [{ id: 'ALIAS-001', shopId: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店', rawShopName: '旧原始店', normalizedRawShopName: '旧原始店', status: '启用' }];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = (init?.body ? JSON.parse(String(init.body)) : undefined) as Record<string, unknown> | undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({
          data: [
            {
              id: 'SHOP-DY-FZGH',
              shopCode: 'SHOP-DY-FZGH',
              channel: 'douyin_shop',
              platform: '抖音店铺',
              shop: '馥植广荟官方旗舰店',
              owner: 'U-ECM-01 / 陈君权',
              skuMappings: 0,
              frontStoreUrl: '',
              importTemplate: '抖音店铺订单模板',
              salesReportScope: '抖音店铺销售报表',
              settlementEntity: '抖音',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/platform-shop-aliases') && method === 'GET') {
        return jsonResponse({ data: aliases });
      }
      if (url.endsWith('/platform-shop-aliases') && method === 'POST') {
        const created = { id: 'ALIAS-002', shopId: String(body?.shopId ?? ''), shop: '馥植广荟官方旗舰店', rawShopName: String(body?.rawShopName ?? ''), normalizedRawShopName: '新原始店', status: '启用' };
        aliases = [created, ...aliases];
        return jsonResponse({ data: created }, 201);
      }
      if (url.endsWith('/platform-shop-aliases/ALIAS-001') && method === 'DELETE') {
        aliases = aliases.filter((alias) => alias.id !== 'ALIAS-001');
        return jsonResponse({ data: { id: 'ALIAS-001', shopId: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店', rawShopName: '旧原始店', normalizedRawShopName: '旧原始店', status: '已归档' } });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ error: { code: 'FORBIDDEN' } }, 403);
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    const shopRow = await screen.findByRole('row', { name: /馥植广荟官方旗舰店.*抖音店铺.*SHOP-DY-FZGH/ });
    expect(screen.queryByRole('button', { name: '新增店铺' })).not.toBeInTheDocument();
    fireEvent.click(shopRow);
    const actionMenu = screen.getByRole('menu', { name: '馥植广荟官方旗舰店 操作选单' });
    expect(within(actionMenu).getByRole('menuitem', { name: '查看店铺' })).toBeInTheDocument();
    expect(within(actionMenu).queryByRole('menuitem', { name: '编辑店铺' })).not.toBeInTheDocument();
    expect(within(actionMenu).queryByRole('menuitem', { name: '停用店铺' })).not.toBeInTheDocument();
    expect(within(actionMenu).queryByRole('menuitem', { name: '删除店铺' })).not.toBeInTheDocument();

    expect(await screen.findAllByText('旧原始店')).not.toHaveLength(0);
    expect(screen.getByRole('combobox', { name: '选择规范店铺' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除别名 旧原始店' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('原始店铺名'), { target: { value: '新原始店' } });
    fireEvent.click(screen.getByRole('button', { name: '新增别名' }));
    expect(await screen.findAllByText('新原始店')).not.toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '删除别名 旧原始店' }));
    await waitFor(() => expect(screen.queryByText('旧原始店')).not.toBeInTheDocument());
    expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/platform-shop-aliases',
      body: { shopId: 'SHOP-DY-FZGH', rawShopName: '新原始店' }
    });
    expect(calls).toContainEqual({
      method: 'DELETE',
      url: 'http://127.0.0.1:8787/api/platform-shop-aliases/ALIAS-001',
      body: undefined
    });
    expect(calls.some((call) => call.url.endsWith('/users'))).toBe(false);
    expect(calls.some((call) => call.method === 'PATCH' && call.url.includes('/platform-shops/'))).toBe(false);
  });

  it('creates and deletes platform shop aliases from the shop management page', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    let aliases = [{ id: 'ALIAS-001', shopId: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店', rawShopName: '旧原始店', normalizedRawShopName: '旧原始店', status: '启用' }];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = (init?.body ? JSON.parse(String(init.body)) : undefined) as Record<string, unknown> | undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({
          data: [
            {
              id: 'SHOP-DY-FZGH',
              shopCode: 'SHOP-DY-FZGH',
              channel: 'douyin_shop',
              platform: '抖音店铺',
              shop: '馥植广荟官方旗舰店',
              owner: 'U-ECM-01 / 陈君权',
              skuMappings: 0,
              frontStoreUrl: '',
              importTemplate: '抖音店铺订单模板',
              salesReportScope: '抖音店铺销售报表',
              settlementEntity: '抖音',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/platform-shop-aliases') && method === 'GET') {
        return jsonResponse({ data: aliases });
      }
      if (url.endsWith('/platform-shop-aliases') && method === 'POST') {
        const created = { id: 'ALIAS-002', shopId: String(body?.shopId ?? ''), shop: '馥植广荟官方旗舰店', rawShopName: String(body?.rawShopName ?? ''), normalizedRawShopName: '新原始店', status: '启用' };
        aliases = [created, ...aliases];
        return jsonResponse({ data: created }, 201);
      }
      if (url.endsWith('/platform-shop-aliases/ALIAS-001') && method === 'DELETE') {
        aliases = aliases.filter((alias) => alias.id !== 'ALIAS-001');
        return jsonResponse({ data: { id: 'ALIAS-001', shopId: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店', rawShopName: '旧原始店', normalizedRawShopName: '旧原始店', status: '已归档' } });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    expect(await screen.findAllByText('旧原始店')).not.toHaveLength(0);
    fireEvent.click(screen.getByRole('combobox', { name: '选择规范店铺' }));
    fireEvent.click(await screen.findByRole('option', { name: /馥植广荟官方旗舰店/ }));
    fireEvent.change(screen.getByLabelText('原始店铺名'), { target: { value: '新原始店' } });
    fireEvent.click(screen.getByRole('button', { name: '新增别名' }));

    expect(await screen.findAllByText('新原始店')).not.toHaveLength(0);
    expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/platform-shop-aliases',
      body: { shopId: 'SHOP-DY-FZGH', rawShopName: '新原始店' }
    });

    fireEvent.click(screen.getByRole('button', { name: '删除别名 旧原始店' }));
    await waitFor(() => expect(screen.queryByText('旧原始店')).not.toBeInTheDocument());
    expect(calls).toContainEqual({
      method: 'DELETE',
      url: 'http://127.0.0.1:8787/api/platform-shop-aliases/ALIAS-001',
      body: undefined
    });
  });
});
