import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundDashboardPage } from './OutboundDashboardPage';

type FetchCall = {
  method: string;
  url: string;
};

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function installOutboundDashboardFetch() {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url });
    const parsed = new URL(url);

    if (parsed.pathname.endsWith('/outbound-dashboard/filters')) {
      return jsonResponse({
        data: {
          warehouses: [{ id: 'WH-RJ', name: '安徽滁州润佳仓' }],
          shops: [{ id: 'SHOP-DY', name: '馥植抖音店' }],
          products: [{ id: 'P-YM', name: '山药米饮' }]
        }
      });
    }

    if (parsed.pathname.endsWith('/outbound-dashboard/shop-sku')) {
      return jsonResponse({
        data: [
          {
            periodStart: '2026-06-01',
            periodEnd: '2026-06-07',
            shopId: parsed.searchParams.get('shopId') || 'SHOP-DY',
            shop: '馥植抖音店',
            salesUnitId: 'SU-YM',
            salesUnitCode: 'SKU-YM-BOX',
            salesUnitName: '山药米饮箱装',
            quantity: parsed.searchParams.get('warehouseId') === 'WH-RJ' ? 18 : 12
          }
        ],
        meta: { total: 1 }
      });
    }

    if (parsed.pathname.endsWith('/outbound-dashboard/sku')) {
      return jsonResponse({ data: [{ periodStart: '2026-06-01', periodEnd: '2026-06-07', salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 12 }], meta: { total: 1 } });
    }

    if (parsed.pathname.endsWith('/outbound-dashboard/product')) {
      return jsonResponse({ data: [{ periodStart: '2026-06-01', periodEnd: '2026-06-07', productId: 'P-YM', productCode: 'YM-001', productName: '山药米饮', quantity: 12 }], meta: { total: 1 } });
    }

    if (parsed.pathname.endsWith('/inventory/warehouses')) {
      return jsonResponse({ data: [{ id: 'WH-RJ', name: '安徽滁州润佳仓', code: 'WH-RJ', region: '华东', type: '第三方仓', status: '启用' }] });
    }

    throw new Error(`Unexpected outbound dashboard fetch: ${url}`);
  }) as typeof fetch;
  return calls;
}

function chooseSelectOption(label: string, option: string) {
  const trigger = screen.getByRole('combobox', { name: label });
  if (trigger.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(trigger);
  }
  fireEvent.click(screen.getByRole('option', { name: option }));
}

function hasRequest(calls: FetchCall[], path: string, params: Record<string, string>) {
  return calls.some((request) => {
    const url = new URL(request.url);
    return url.pathname.endsWith(path) && Object.entries(params).every(([key, value]) => url.searchParams.get(key) === value);
  });
}

describe('OutboundDashboardPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-07-07T00:00:00Z'));
    window.history.pushState({}, '', '/');
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['inventory.view']);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('gates outbound sales data behind its allowed read permissions without calling APIs', () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions([]);

    render(<OutboundDashboardPage />);

    expect(screen.getByText('当前角色不能查看销量数据')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('renders a labeled shared loading state before dashboard data is available', () => {
    window.history.pushState({}, '', '/sales/volume?state=loading');

    render(<OutboundDashboardPage />);

    expect(screen.getByText('正在加载销量数据').closest('[role="status"]')).toHaveTextContent('正在加载销量数据');
    expect(screen.getByLabelText('正在加载销量数据')).toHaveAttribute('aria-busy', 'true');
  });

  it('defaults to each-product daily sales and reloads when filters or dates change', async () => {
    const calls = installOutboundDashboardFetch();

    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('heading', { name: '销量数据' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '各组成产品销量' })).toBeInTheDocument();
    expect(await screen.findByText('山药米饮')).toBeInTheDocument();
    expect(screen.getByText('YM-001')).toBeInTheDocument();
    expect(screen.getByText('2026-06-01')).toBeInTheDocument();
    expect(screen.getByText('统计周期')).toBeInTheDocument();
    expect(screen.queryByText('店铺数')).not.toBeInTheDocument();
    expect(hasRequest(calls, '/outbound-dashboard/product', { granularity: 'day' })).toBe(true);

    chooseSelectOption('仓库', '安徽滁州润佳仓');
    chooseSelectOption('店铺', '馥植抖音店');
    chooseSelectOption('产品', '山药米饮');
    fireEvent.change(screen.getByLabelText('统计日期'), { target: { value: '2026-06-01 2026-06-30' } });

    await waitFor(() => {
      expect(
        hasRequest(calls, '/outbound-dashboard/product', {
          warehouseId: 'WH-RJ',
          shopId: 'SHOP-DY',
          productId: 'P-YM',
          dateFrom: '2026-06-01',
          dateTo: '2026-06-30',
          granularity: 'day'
        })
      ).toBe(true);
    });

  });

  it('selects an exact week range and keeps aggregation aligned', async () => {
    const calls = installOutboundDashboardFetch();

    render(<OutboundDashboardPage />);

    const rangeTrigger = await screen.findByRole('button', { name: /统计日期/ });
    fireEvent.click(rangeTrigger);
    expect(screen.getByRole('tab', { name: '周期选择' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Week 21，2026-05-18 至 2026-05-24' }));

    await waitFor(() => {
      expect(hasRequest(calls, '/outbound-dashboard/product', {
        dateFrom: '2026-05-18',
        dateTo: '2026-05-24',
        granularity: 'week'
      })).toBe(true);
    });
    expect(screen.getByRole('button', { name: /统计日期，当前 Week 21/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /统计日期，当前 Week 21/ }));
    fireEvent.click(screen.getByRole('tab', { name: '精确范围' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年5月12日' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年5月20日' }));
    fireEvent.click(screen.getByRole('button', { name: '应用' }));

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/product', {
      dateFrom: '2026-05-12',
      dateTo: '2026-05-20',
      granularity: 'day'
    })).toBe(true));
    expect(screen.getByRole('button', { name: /统计日期，当前 2026-05-12 至 2026-05-20/ })).toBeInTheDocument();
  });

  it('keeps cycle selection in the date control without a duplicate page-level granularity control', async () => {
    installOutboundDashboardFetch();

    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('button', { name: /统计日期/ })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '统计周期' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '每周' })).not.toBeInTheDocument();
  });

  it('renders goods and shop-by-goods variants against their own endpoints', async () => {
    const calls = installOutboundDashboardFetch();

    window.history.pushState({}, '', '/sales/volume?tab=sku');

    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('heading', { name: '销量数据' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '各货品销量' })).toBeInTheDocument();
    expect(await screen.findByText('SKU-YM-BOX')).toBeInTheDocument();
    expect(screen.getByText('山药米饮箱装')).toBeInTheDocument();
    expect(hasRequest(calls, '/outbound-dashboard/sku', {})).toBe(true);

    fireEvent.click(screen.getByRole('tab', { name: '店铺 × 货品' }));

    expect(await screen.findByRole('heading', { name: '各店铺 × 货品销量' })).toBeInTheDocument();
    expect(await screen.findByText('馥植抖音店')).toBeInTheDocument();
    expect(screen.getByText('店铺数')).toBeInTheDocument();
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/shop-sku', {})).toBe(true));
    expect(window.location.pathname).toBe('/sales/volume');
  });

  it('does not call sales or product endpoints when loading filter options', async () => {
    const calls = installOutboundDashboardFetch();

    render(<OutboundDashboardPage />);

    expect(await screen.findByText('山药米饮')).toBeInTheDocument();
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/filters', {})).toBe(true));
    expect(calls.some((request) => new URL(request.url).pathname.endsWith('/platform-shops'))).toBe(false);
    expect(calls.some((request) => new URL(request.url).pathname.endsWith('/products'))).toBe(false);
    expect(calls.some((request) => new URL(request.url).pathname.endsWith('/inventory/warehouses'))).toBe(false);
  });

  it('opens outbound import as a modal workspace and keeps read-only viewers on the dashboard', async () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['inventory.manage']);
    const view = render(<OutboundDashboardPage />);

    expect(await screen.findByRole('heading', { name: '销量数据' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '导入出库数据' }));

    expect(await screen.findByRole('dialog', { name: '导入出库数据' })).toBeInTheDocument();
    expect(screen.getByLabelText('出库导入说明')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '仓库出库导入' })).not.toBeInTheDocument();
    expect(calls.some((request) => new URL(request.url).pathname.endsWith('/inventory/warehouses'))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入出库数据' })).not.toBeInTheDocument());

    view.unmount();
    setRuntimePermissions(['salesData.view']);
    render(<OutboundDashboardPage />);
    expect(await screen.findByRole('heading', { name: '销量数据' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导入出库数据' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '导入出库数据' })).toHaveAttribute('title', expect.stringContaining('只有查看权限'));
  });
});
