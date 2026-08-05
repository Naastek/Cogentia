import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundDashboardPage } from './OutboundDashboardPage';

type FetchCall = { method: string; url: string };
const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status });
}

function installOutboundDashboardFetch() {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const parsed = new URL(url);
    calls.push({ method: init?.method ?? 'GET', url });

    if (parsed.pathname.endsWith('/outbound-dashboard/filters')) {
      return jsonResponse({ data: {
        warehouses: [{ id: 'WH-RJ', name: '安徽滁州润佳仓' }],
        shops: [{ id: 'SHOP-DY', name: '馥植抖音店' }],
        products: [{ id: 'P-YM', name: '山药米饮' }],
        salesUnits: [{ id: 'SU-YM', name: '山药米饮箱装' }]
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/summary')) {
      return jsonResponse({ data: {
        totalQuantity: 1286, goodsCount: 8, shopsCount: 3, warehousesCount: 2,
        latestOutboundDate: '2026-07-06', latestConfirmedAt: '2026-07-07T08:30:00.000Z'
      } });
    }
    if (parsed.pathname.endsWith('/sales-data-workspace/amounts')) {
      return jsonResponse({ data: {
        summary: { salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 0 },
        trend: [{ periodStart: '2026-07-01', periodEnd: '2026-07-31', salesAmountCents: 36852000 }],
        dimensions: {
          warehouses: [{ id: 'WH-RJ', name: '安徽滁州润佳仓', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          shops: [{ id: 'SHOP-DY', name: '馥植抖音店', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          salesUnits: [{ id: 'SU-YM', name: '山药米饮箱装', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          shopSalesUnits: [{ id: 'SHOP-DY\u001eSU-YM', name: '山药米饮箱装', periodStart: '2026-07-01', salesAmountCents: 36852000 }]
        }
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/warehouse')) {
      return jsonResponse({ data: [{ warehouseId: 'WH-RJ', warehouseName: '安徽滁州润佳仓', quantity: 1286 }], meta: { total: 1 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/shop-sku')) {
      return jsonResponse({ data: [{
        periodStart: '2026-06-30', periodEnd: '2026-07-06', shopId: 'SHOP-DY', shop: '馥植抖音店',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 486
      }], meta: { total: 1 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/sku')) {
      return jsonResponse({ data: [{
        periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-06-30',
        periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-06',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 1286
      }], meta: { total: 1 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/product')) {
      return jsonResponse({ data: [{ periodStart: '2026-06-30', periodEnd: '2026-07-06', productId: 'P-YM', productCode: 'YM-001', productName: '山药米饮', quantity: 1286 }], meta: { total: 1 } });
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
  fireEvent.click(trigger);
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
    window.history.pushState({}, '', '/sales/volume');
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['inventory.view']);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('gates the workspace without calling APIs', () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions([]);
    render(<OutboundDashboardPage />);
    expect(screen.getByText('当前角色不能查看销售数据')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('keeps legacy sales viewers authorized for the unified workspace', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);
    expect(await screen.findByRole('heading', { name: '销售数据' })).toBeInTheDocument();
    expect((await screen.findAllByText('1,286')).length).toBeGreaterThan(0);
    expect(await screen.findByText('¥368,520.00')).toBeInTheDocument();
  });

  it('renders one overview with summaries, trend, ranking, and detail preview', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('heading', { name: '销售数据' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '概览' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByText('1,286').length).toBeGreaterThan(0);
    expect(screen.getByText('货品数')).toBeInTheDocument();
    expect(screen.queryByText('已对账金额')).not.toBeInTheDocument();
    expect(screen.queryByText('待确认金额')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '销售趋势' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '贡献排行' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '明细预览' })).toBeInTheDocument();
    expect(await screen.findByText('SKU-YM-BOX')).toBeInTheDocument();
    const reportingDate = screen.getByRole('button', { name: '统计日期，当前 2026年7月' });
    expect(reportingDate).toHaveAttribute('value', '2026-07-01 2026-07-31');
    fireEvent.click(reportingDate);
    expect(screen.getByRole('tab', { name: '月度' })).toHaveAttribute('aria-selected', 'true');
    expect(hasRequest(calls, '/outbound-dashboard/summary', {
      dateFrom: '2026-07-01', dateTo: '2026-07-31', granularity: 'month'
    })).toBe(true);
    expect(hasRequest(calls, '/outbound-dashboard/sku', { granularity: 'total' })).toBe(true);
    expect(calls.some((call) => call.url.includes('/sales-data-workspace/amounts'))).toBe(false);
  });

  it('applies shared filters to every read model and persists them in the URL', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findAllByText('1,286');

    chooseSelectOption('仓库', '安徽滁州润佳仓');
    chooseSelectOption('店铺', '馥植抖音店');
    chooseSelectOption('货品', '山药米饮箱装');

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/summary', {
      warehouseId: 'WH-RJ', shopId: 'SHOP-DY', salesUnitId: 'SU-YM'
    })).toBe(true));
    expect(new URLSearchParams(window.location.search).get('salesUnitId')).toBe('SU-YM');
  });

  it('selects a reporting cycle and keeps the matching trend granularity', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findAllByText('1,286');

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    expect(screen.getByRole('tab', { name: '周期选择' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: '月度' }));
    fireEvent.click(screen.getByRole('button', { name: '2026年7月，2026-07-01 至 2026-07-31' }));

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/summary', {
      dateFrom: '2026-07-01', dateTo: '2026-07-31', granularity: 'month'
    })).toBe(true));
    const params = new URLSearchParams(window.location.search);
    expect(params.get('dateFrom')).toBe('2026-07-01');
    expect(params.get('dateTo')).toBe('2026-07-31');
    expect(params.get('granularity')).toBe('month');
  });

  it('switches between analysis and full editable dimensions without a second dashboard route', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByText('SKU-YM-BOX');

    fireEvent.click(screen.getByRole('tab', { name: '明细' }));
    expect(await screen.findByRole('heading', { name: '完整明细' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '组成产品' }));
    expect(await screen.findByText('YM-001')).toBeInTheDocument();
    expect(hasRequest(calls, '/outbound-dashboard/product', { granularity: 'month' })).toBe(true);
    expect(window.location.pathname).toBe('/sales/volume');
    expect(new URLSearchParams(window.location.search).get('view')).toBe('details');
  });

  it('opens the existing import workflow as a drawer and disables it for read-only users', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['inventory.manage']);
    const view = render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '销售数据' });
    fireEvent.click(screen.getByRole('button', { name: '导入出库数据' }));
    expect(await screen.findByRole('dialog', { name: '导入出库数据' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    view.unmount();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);
    expect(await screen.findByRole('button', { name: '导入出库数据' })).toBeDisabled();
  });

  it('lets ecommerce managers open pending-goods correction without outbound import permission', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view', 'salesUnit.edit']);
    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('tab', { name: '待校正' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导入出库数据' })).toBeDisabled();
  });

  it('keeps pending-goods correction available to outbound import operators', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view', 'outbound.import']);
    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('tab', { name: '待校正' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导入出库数据' })).toBeEnabled();
  });

  it('does not expose pending-goods correction to inventory managers without a correction API permission', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view', 'inventory.manage']);
    render(<OutboundDashboardPage />);

    await screen.findByRole('heading', { name: '销售数据' });
    expect(screen.queryByRole('tab', { name: '待校正' })).not.toBeInTheDocument();
  });
});
