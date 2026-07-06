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

    fireEvent.click(screen.getByRole('menuitem', { name: '查看店铺' }));
    expect(screen.getByRole('dialog', { name: '店铺详情' })).toBeInTheDocument();
  });
});
