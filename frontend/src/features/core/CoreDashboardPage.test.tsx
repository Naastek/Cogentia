import { render, screen, within } from '@testing-library/react';
import { configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimeUser } from '../../lib/permission';
import { DashboardPage } from './CorePages';

const originalFetch = globalThis.fetch;
const dashboardRoute = routeDefinitions.find((route) => route.id === 'workbench');

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

describe('CoreDashboardPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimeUser({
      id: 'U-PM-01',
      roleId: 'product_manager',
      name: '蔡燕',
      label: '产品经理',
      permissions: ['dashboard.view', 'product.view', 'salesUnit.view'],
      source: 'real'
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimeUser(undefined);
  });

  it('loads only compact sales aggregates, reuses regional sales data, and reserves inventory', async () => {
    if (!dashboardRoute) {
      throw new Error('workbench route is missing');
    }

    setRuntimeUser({
      id: 'U-SA-01', roleId: 'sales_assistant', name: '销售助理', label: '销售助理',
      permissions: ['dashboard.view', 'sales.view', 'outbound.view', 'inventory.view'], source: 'real'
    });
    const requests: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input), 'http://127.0.0.1:8787');
      if (url.pathname.startsWith('/api/')) requests.push(url.toString());
      if (url.pathname.endsWith('/sales-dashboard-v2/summary')) {
        return jsonResponse({ data: { lineCount: 4, grossSalesCents: 128000, grossQuantity: 12, confirmedRefundCents: 8000, returnedQuantity: 1, netSalesCents: 120000, netQuantity: 11 } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/summary')) {
        return jsonResponse({ data: { totalQuantity: 12, goodsCount: 3, shopsCount: 2, warehousesCount: 1, latestOutboundDate: '2026-08-10', latestConfirmedAt: '2026-08-10T08:00:00.000Z' } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/regions')) {
        return jsonResponse({ data: { datasetVersion: 'test', level: 'province', groups: [{ code: '44', name: '广东省', quantity: 12, recordCount: 4, orderCount: 4, rowCount: 4, matchRate: 1 }], summary: { quantity: 12, recordCount: 4, orderCount: 4, recognizedRows: 4, unknownRows: 0 } } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByRole('heading', { name: '销售概况' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '销售地域' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '库存概况' })).toBeInTheDocument();
    expect(screen.getByText('库存模块尚未开发')).toBeInTheDocument();
    expect(screen.queryByText('资料待办')).not.toBeInTheDocument();
    expect(screen.queryByText('平台销售额排行')).not.toBeInTheDocument();
    expect(requests).toHaveLength(3);
    expect(requests.some((url) => url.includes('/outbound-dashboard/regions') && url.includes('includeAmounts=false'))).toBe(true);
  });

  it('does not call product-domain APIs when a dashboard-only user lacks their permissions', async () => {
    if (!dashboardRoute) {
      throw new Error('workbench route is missing');
    }
    setRuntimeUser({
      id: 'U-SALES-01',
      roleId: 'sales',
      name: '销售同事',
      label: '销售',
      permissions: ['dashboard.view'],
      source: 'real'
    });
    const fetchStub = vi.fn<typeof fetch>(async () => jsonResponse({ error: { code: 'FORBIDDEN' } }, 403));
    globalThis.fetch = fetchStub as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByRole('heading', { name: '销售概况' })).toBeInTheDocument();
    expect(screen.queryByText('产品总数')).not.toBeInTheDocument();
    expect(screen.queryByText('资料待办')).not.toBeInTheDocument();
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('does not present an empty formal-sales period as real zero sales', async () => {
    if (!dashboardRoute) {
      throw new Error('workbench route is missing');
    }
    setRuntimeUser({
      id: 'U-SA-01',
      roleId: 'sales_assistant',
      name: '销售助理',
      label: '销售助理',
      permissions: ['dashboard.view', 'sales.view', 'outbound.view'],
      source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/sales-dashboard-v2/summary')) {
        return jsonResponse({
          data: {
            lineCount: 0,
            grossSalesCents: 0,
            grossQuantity: 0,
            confirmedRefundCents: 0,
            returnedQuantity: 0,
            netSalesCents: 0,
            netQuantity: 0
          }
        });
      }
      if (url.pathname.endsWith('/sales-dashboard-v2/dimensions')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/product')) {
        return jsonResponse({ data: [{ productId: 'P-001', productCode: 'P-001', productName: '组合装展开产品', quantity: 5 }] });
      }
      if (url.pathname.endsWith('/outbound-dashboard/summary')) {
        return jsonResponse({
          data: { totalQuantity: 2, goodsCount: 0, shopsCount: 1, warehousesCount: 1, latestOutboundDate: '2026-08-09', latestConfirmedAt: '2026-08-09T10:00:00.000Z' }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByText('本周期尚无正式销售数据')).toBeInTheDocument();
    expect(screen.queryByText('净销量')).not.toBeInTheDocument();
    const netSalesCard = screen.getByText('净销售额').closest('.ds-kpi-card');
    const refundCard = screen.getByText('退款金额').closest('.ds-kpi-card');
    const outboundCard = screen.getByText('出库量').closest('.ds-kpi-card');
    expect(within(netSalesCard as HTMLElement).getByText('—')).toBeInTheDocument();
    expect(within(refundCard as HTMLElement).getByText('—')).toBeInTheDocument();
    expect(within(outboundCard as HTMLElement).getByText('2 件')).toBeInTheDocument();
    expect(screen.queryByText('¥0.00')).not.toBeInTheDocument();
    expect(screen.queryByText('0 件')).not.toBeInTheDocument();
  });

  it('keeps sales KPIs available when the regional aggregate fails', async () => {
    if (!dashboardRoute) {
      throw new Error('workbench route is missing');
    }
    setRuntimeUser({
      id: 'U-SA-01', roleId: 'sales_assistant', name: '销售助理', label: '销售助理',
      permissions: ['dashboard.view', 'sales.view', 'outbound.view'], source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/sales-dashboard-v2/summary')) {
        return jsonResponse({ data: { lineCount: 1, grossSalesCents: 20000, grossQuantity: 2, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 20000, netQuantity: 2 } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/summary')) {
        return jsonResponse({ data: { totalQuantity: 2, goodsCount: 1, shopsCount: 1, warehousesCount: 1, latestOutboundDate: '2026-08-10', latestConfirmedAt: '2026-08-10T08:00:00.000Z' } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/regions')) {
        return jsonResponse({ error: { code: 'REGIONS_DOWN', message: 'regions down' } }, 500);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByText('销售地域暂不可用')).toBeInTheDocument();
    const netSalesCard = screen.getByText('净销售额').closest('.ds-kpi-card');
    const outboundCard = screen.getByText('出库量').closest('.ds-kpi-card');
    expect(within(netSalesCard as HTMLElement).getByText('¥200.00')).toBeInTheDocument();
    expect(within(outboundCard as HTMLElement).getByText('2 件')).toBeInTheDocument();
  });
});
