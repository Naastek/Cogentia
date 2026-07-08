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
      return jsonResponse({ data: [{ salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 12 }], meta: { total: 1 } });
    }

    if (parsed.pathname.endsWith('/outbound-dashboard/product')) {
      return jsonResponse({ data: [{ productId: 'P-YM', productCode: 'YM-001', productName: '山药米饮', quantity: 12 }], meta: { total: 1 } });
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

  it('gates outbound dashboard behind inventory.view without calling APIs', () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions([]);

    render(<OutboundDashboardPage />);

    expect(screen.getByText('当前角色不能进入出库看板')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('renders shop SKU dashboard from backend data and reloads when filters change', async () => {
    const calls = installOutboundDashboardFetch();

    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('heading', { name: '店铺 x SKU 销量' })).toBeInTheDocument();
    expect(await screen.findByText('馥植抖音店')).toBeInTheDocument();
    expect(screen.getByText('SKU-YM-BOX')).toBeInTheDocument();
    expect(screen.getByText('山药米饮箱装')).toBeInTheDocument();
    expect(screen.getAllByText('出库数量').length).toBeGreaterThanOrEqual(1);

    chooseSelectOption('仓库', '安徽滁州润佳仓');
    chooseSelectOption('店铺', '馥植抖音店');
    chooseSelectOption('产品', '山药米饮');
    fireEvent.change(screen.getByLabelText('发货开始'), { target: { value: '2026-06-01' } });
    fireEvent.change(screen.getByLabelText('发货结束'), { target: { value: '2026-06-30' } });

    await waitFor(() => {
      expect(
        hasRequest(calls, '/outbound-dashboard/shop-sku', {
          warehouseId: 'WH-RJ',
          shopId: 'SHOP-DY',
          productId: 'P-YM',
          dateFrom: '2026-06-01',
          dateTo: '2026-06-30'
        })
      ).toBe(true);
    });
  });

  it('renders SKU and product dashboard variants against their own endpoints', async () => {
    const calls = installOutboundDashboardFetch();

    window.history.pushState({}, '', '/inventory/outbound/dashboard?tab=sku');

    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('heading', { name: 'SKU 销量' })).toBeInTheDocument();
    expect(await screen.findByText('SKU-YM-BOX')).toBeInTheDocument();
    expect(screen.getByText('山药米饮箱装')).toBeInTheDocument();
    expect(hasRequest(calls, '/outbound-dashboard/sku', {})).toBe(true);

    fireEvent.click(screen.getByRole('tab', { name: '产品出库' }));

    expect(await screen.findByRole('heading', { name: '产品出库数量' })).toBeInTheDocument();
    expect(await screen.findByText('山药米饮')).toBeInTheDocument();
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/product', {})).toBe(true));
    expect(window.location.pathname).toBe('/inventory/outbound/dashboard');
  });

  it('does not call sales or product endpoints when loading filter options', async () => {
    const calls = installOutboundDashboardFetch();

    render(<OutboundDashboardPage />);

    expect(await screen.findByText('馥植抖音店')).toBeInTheDocument();
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/filters', {})).toBe(true));
    expect(calls.some((request) => new URL(request.url).pathname.endsWith('/platform-shops'))).toBe(false);
    expect(calls.some((request) => new URL(request.url).pathname.endsWith('/products'))).toBe(false);
    expect(calls.some((request) => new URL(request.url).pathname.endsWith('/inventory/warehouses'))).toBe(false);
  });
});
