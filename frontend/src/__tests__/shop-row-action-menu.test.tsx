import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { configureApiClient } from '../api/client';
import { routeDefinitions } from '../app/routes';
import { ToastProvider } from '../design-system';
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
    expect(screen.queryByRole('columnheader', { name: '操作' })).not.toBeInTheDocument();
    expect(within(shopRow).queryByRole('button', { name: /操作选单/ })).not.toBeInTheDocument();
    expect(within(shopRow).queryByLabelText('查看店铺')).not.toBeInTheDocument();
    expect(within(shopRow).queryByLabelText('编辑店铺')).not.toBeInTheDocument();
    expect(within(shopRow).queryByLabelText('删除店铺')).not.toBeInTheDocument();

    fireEvent.click(shopRow);
    const actionMenu = screen.getByRole('menu', { name: '馥植 Fiteaze 操作选单' });
    await waitFor(() => expect(screen.getByRole('menuitem', { name: '查看店铺' })).toHaveFocus());
    fireEvent.keyDown(actionMenu, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: '编辑店铺' })).toHaveFocus();
    const disabledStatusItem = screen.getByRole('menuitem', { name: '停用店铺（暂未开放）' });
    expect(disabledStatusItem).toBeDisabled();
    const deleteItem = screen.getByRole('menuitem', { name: '删除店铺' });
    expect(deleteItem).toBeInTheDocument();
    fireEvent.keyDown(actionMenu, { key: 'ArrowDown' });
    expect(deleteItem).toHaveFocus();
    expect(disabledStatusItem).not.toHaveFocus();
    fireEvent.keyDown(actionMenu, { key: 'ArrowUp' });
    expect(screen.getByRole('menuitem', { name: '编辑店铺' })).toHaveFocus();
    fireEvent.keyDown(actionMenu, { key: 'Home' });
    expect(screen.getByRole('menuitem', { name: '查看店铺' })).toHaveFocus();
    fireEvent.keyDown(actionMenu, { key: 'End' });
    expect(deleteItem).toHaveFocus();
    expect(screen.getByRole('button', { name: '新增店铺' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('menuitem', { name: '查看店铺' }));
    expect(screen.getByRole('dialog', { name: '店铺详情' })).toBeInTheDocument();
  });

  it('keeps warehouse source-shop mapping controls out of shop management for inventory managers', async () => {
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
    const aliases = [{ id: 'ALIAS-001', shopId: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店', rawShopName: '旧原始店', normalizedRawShopName: '旧原始店', status: '启用' }];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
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
      if (url.endsWith('/users')) {
        return jsonResponse({ error: { code: 'FORBIDDEN' } }, 403);
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    const shopRow = await screen.findByRole('row', { name: /馥植广荟官方旗舰店.*抖音店铺.*SHOP-DY-FZGH/ });
    expect(screen.getByRole('button', { name: '新增店铺' })).toBeDisabled();
    fireEvent.click(shopRow);
    const actionMenu = screen.getByRole('menu', { name: '馥植广荟官方旗舰店 操作选单' });
    expect(within(actionMenu).getByRole('menuitem', { name: '查看店铺' })).toBeInTheDocument();
    expect(within(actionMenu).queryByRole('menuitem', { name: '编辑店铺' })).not.toBeInTheDocument();
    expect(within(actionMenu).queryByRole('menuitem', { name: /停用店铺/ })).not.toBeInTheDocument();
    expect(within(actionMenu).queryByRole('menuitem', { name: '删除店铺' })).not.toBeInTheDocument();

    expect(await screen.findAllByText('旧原始店')).not.toHaveLength(0);
    expect(screen.queryByText('库存来源店铺匹配')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '选择来源仓库' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '选择系统店铺' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('来源店铺字段值')).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '操作' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/warehouse-shop-mappings'))).toBe(false);
    expect(calls.some((call) => call.url.includes('/inventory/warehouses'))).toBe(false);
    expect(calls.some((call) => call.url.endsWith('/users'))).toBe(false);
    expect(calls.some((call) => call.method === 'PATCH' && call.url.includes('/platform-shops/'))).toBe(false);
  });

  it('shows legacy aliases as reference data without warehouse mapping controls on the shop page', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const aliases = [{ id: 'ALIAS-001', shopId: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店', rawShopName: '旧原始店', normalizedRawShopName: '旧原始店', status: '启用' }];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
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
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    expect(await screen.findAllByText('旧原始店')).not.toHaveLength(0);
    expect(screen.queryByText('库存来源店铺匹配')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^其他匹配编码/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '建立匹配' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/warehouse-shop-mappings'))).toBe(false);
  });

  it('archives active platform shops through the backend and shows toast feedback', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    const calls: Array<{ method: string; url: string }> = [];
    let shops: Array<Record<string, unknown>> = [
      {
        id: 'SHOP-DELETE-OK',
        shopCode: 'SHOP-DELETE-OK',
        channel: 'manual',
        platform: '手工渠道',
        shop: '可删除店铺',
        owner: 'U-ECM-01 / 陈君权',
        skuMappings: 0,
        frontStoreUrl: '',
        importTemplate: '手工渠道订单模板',
        salesReportScope: '手工渠道销售报表',
        settlementEntity: '手工渠道',
        status: '启用'
      }
    ];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
      if (url.endsWith('/platform-shops') && method === 'GET') {
        return jsonResponse({ data: shops });
      }
      if (url.endsWith('/platform-shops/SHOP-DELETE-OK') && method === 'DELETE') {
        const [archived] = shops;
        shops = [{ ...archived, status: '已归档', deleteMode: 'archived', canHardDelete: true }];
        return jsonResponse({ data: shops[0], meta: { deletedAliases: 0, deleteMode: 'archived', canHardDelete: true, hasReferences: false } });
      }
      if (url.endsWith('/platform-shop-aliases')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(
      <ToastProvider>
        <PlatformBrandPage route={route} />
      </ToastProvider>
    );

    const shopRow = await screen.findByRole('row', { name: /可删除店铺.*手工渠道.*SHOP-DELETE-OK/ });
    fireEvent.click(shopRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '删除店铺' }));
    const dialog = screen.getByRole('dialog', { name: '归档店铺' });
    expect(within(dialog).getByText(/会保留历史资料和业务引用，不会物理删除/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '归档店铺' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'DELETE',
        url: 'http://127.0.0.1:8787/api/platform-shops/SHOP-DELETE-OK'
      })
    );
    expect(await screen.findAllByText('已归档店铺 可删除店铺，不会被物理删除。')).not.toHaveLength(0);
    expect(await screen.findByText('已归档')).toBeInTheDocument();
  });

  it('permanently deletes archived platform shops only after archived confirmation', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    const calls: Array<{ method: string; url: string }> = [];
    let shops: Array<Record<string, unknown>> = [
      {
        id: 'SHOP-DELETE-ARCHIVED',
        shopCode: 'SHOP-DELETE-ARCHIVED',
        channel: 'manual',
        platform: '手工渠道',
        shop: '已归档可删店铺',
        owner: 'U-ECM-01 / 陈君权',
        skuMappings: 0,
        frontStoreUrl: '',
        importTemplate: '手工渠道订单模板',
        salesReportScope: '手工渠道销售报表',
        settlementEntity: '手工渠道',
        status: '已归档'
      }
    ];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
      if (url.endsWith('/platform-shops') && method === 'GET') {
        return jsonResponse({ data: shops });
      }
      if (url.endsWith('/platform-shops/SHOP-DELETE-ARCHIVED/deletion-check')) {
        return jsonResponse({ data: { ...shops[0], canHardDelete: true, hasReferences: false } });
      }
      if (url.endsWith('/platform-shops/SHOP-DELETE-ARCHIVED?hard=true') && method === 'DELETE') {
        const [deleted] = shops;
        shops = [];
        return jsonResponse({ data: { ...deleted, deleteMode: 'hard_deleted', canHardDelete: true }, meta: { deletedAliases: 1, deleteMode: 'hard_deleted', canHardDelete: true, hasReferences: false } });
      }
      if (url.endsWith('/platform-shop-aliases')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(
      <ToastProvider>
        <PlatformBrandPage route={route} />
      </ToastProvider>
    );

    const shopRow = await screen.findByRole('row', { name: /已归档可删店铺.*手工渠道.*SHOP-DELETE-ARCHIVED/ });
    fireEvent.click(shopRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '删除店铺' }));
    const dialog = screen.getByRole('dialog', { name: '永久删除店铺' });
    expect(within(dialog).getByText(/将永久删除/)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '永久删除店铺' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: '永久删除店铺' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'DELETE',
        url: 'http://127.0.0.1:8787/api/platform-shops/SHOP-DELETE-ARCHIVED?hard=true'
      })
    );
    expect(await screen.findAllByText('已永久删除店铺 已归档可删店铺')).not.toHaveLength(0);
    await waitFor(() => expect(screen.queryByText('SHOP-DELETE-ARCHIVED')).not.toBeInTheDocument());
  });

  it('checks references only when requesting deletion and blocks referenced archived shops', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    const calls: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
      if (url.endsWith('/platform-shops/SHOP-DELETE-ARCHIVED-BLOCKED/deletion-check')) {
        return jsonResponse({ data: { id: 'SHOP-DELETE-ARCHIVED-BLOCKED', status: '已归档', canHardDelete: false, hasReferences: true } });
      }
      if (url.endsWith('/platform-shops') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'SHOP-DELETE-ARCHIVED-BLOCKED',
              shopCode: 'SHOP-DELETE-ARCHIVED-BLOCKED',
              channel: 'manual',
              platform: '手工渠道',
              shop: '已归档有关联店铺',
              owner: 'U-ECM-01 / 陈君权',
              skuMappings: 0,
              frontStoreUrl: '',
              importTemplate: '手工渠道订单模板',
              salesReportScope: '手工渠道销售报表',
              settlementEntity: '手工渠道',
              status: '已归档'
            }
          ]
        });
      }
      if (url.endsWith('/platform-shop-aliases')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(
      <ToastProvider>
        <PlatformBrandPage route={route} />
      </ToastProvider>
    );

    const shopRow = await screen.findByRole('row', { name: /已归档有关联店铺.*手工渠道.*SHOP-DELETE-ARCHIVED-BLOCKED/ });
    fireEvent.click(shopRow);
    expect(calls.some((call) => call.url.endsWith('/deletion-check'))).toBe(false);
    fireEvent.click(screen.getByRole('menuitem', { name: '删除店铺' }));
    const dialog = screen.getByRole('dialog', { name: '永久删除店铺' });
    expect(await within(dialog).findByText(/该店铺仍有业务引用/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '永久删除店铺' })).toBeDisabled();
    expect(calls.filter((call) => call.url.endsWith('/deletion-check'))).toHaveLength(1);
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
  });

  it('surfaces backend 409 messages when platform shop deletion is blocked', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/platform-shops') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'SHOP-DELETE-BLOCKED',
              shopCode: 'SHOP-DELETE-BLOCKED',
              channel: 'manual',
              platform: '手工渠道',
              shop: '有关联店铺',
              owner: 'U-ECM-01 / 陈君权',
              skuMappings: 0,
              frontStoreUrl: '',
              importTemplate: '手工渠道订单模板',
              salesReportScope: '手工渠道销售报表',
              settlementEntity: '手工渠道',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/platform-shops/SHOP-DELETE-BLOCKED') && method === 'DELETE') {
        return jsonResponse(
          {
            error: {
              code: 'PLATFORM_SHOP_HAS_REFERENCES',
              message: '店铺 有关联店铺 已被业务数据引用 1 条：出库明细 1 条（active 1 条）。建议改为停用状态，而不是删除。'
            }
          },
          409
        );
      }
      if (url.endsWith('/platform-shop-aliases')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(
      <ToastProvider>
        <PlatformBrandPage route={route} />
      </ToastProvider>
    );

    const shopRow = await screen.findByRole('row', { name: /有关联店铺.*手工渠道.*SHOP-DELETE-BLOCKED/ });
    fireEvent.click(shopRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '删除店铺' }));
    const dialog = screen.getByRole('dialog', { name: '归档店铺' });
    fireEvent.click(within(dialog).getByRole('button', { name: '归档店铺' }));

    expect(await within(dialog).findByText(/该店铺仍有业务引用/)).toBeInTheDocument();
  });
});
