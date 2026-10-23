import { vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

function getKpiCard(title: string) {
  const titleElement = screen.getAllByText(title).find((element) => element.classList.contains('ds-kpi-card__title'));
  return titleElement?.closest('.ds-kpi-card') as HTMLElement;
}

describe('CoreDashboardPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-09-06T12:00:00+08:00'));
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
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    setRuntimeUser(undefined);
  });

  it('loads compact sales aggregates, shows the sales trend, and reuses regional sales data', async () => {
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
      if (url.pathname.endsWith('/sales-dashboard-v2/trend')) {
        return jsonResponse({ data: [
          { period: '2026-08-09', lineCount: 2, grossSalesCents: 56000, grossQuantity: 5, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 56000, netQuantity: 5 },
          { period: '2026-08-10', lineCount: 2, grossSalesCents: 72000, grossQuantity: 7, confirmedRefundCents: 8000, returnedQuantity: 1, netSalesCents: 64000, netQuantity: 6 }
        ] });
      }
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku')) {
        return jsonResponse({ data: [
          { periodStart: '2026-08-09', shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音', salesUnitId: 'SU-01', salesUnitCode: 'SU-01', quantity: 5 },
          { periodStart: '2026-08-10', shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音', salesUnitId: 'SU-01', salesUnitCode: 'SU-01', quantity: 7 }
        ] });
      }
      if (url.pathname.endsWith('/sales-dashboard-v2/filter-options')) {
        return jsonResponse({ data: {
          platforms: [{ value: 'douyin', label: '抖音' }],
          shops: [{ value: 'SHOP-DY', label: '馥植抖音店', platform: 'douyin' }],
          salesUnits: [{ value: 'SU-01', label: '燕麦饮' }],
          combinations: [],
          warehouses: [{ value: 'WH-AH-CZ', label: '安徽滁州润佳' }]
        } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/summary')) {
        return jsonResponse({ data: { totalQuantity: 12, goodsCount: 3, shopsCount: 2, warehousesCount: 1, latestOutboundDate: '2026-08-10', latestConfirmedAt: '2026-08-10T08:00:00.000Z' } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/regions')) {
        return jsonResponse({ data: { datasetVersion: 'test', level: 'province', groups: [{ code: '44', name: '广东省', quantity: 12, recordCount: 4, orderCount: 4, rowCount: 4, matchRate: 1 }], summary: { quantity: 12, recordCount: 4, orderCount: 4, recognizedRows: 4, unknownRows: 0 } } });
      }
      if (url.pathname.endsWith('/inventory/snapshots')) {
        return jsonResponse({ data: [
          { cutoffDate: '2026-08-10', warehouseId: 'WH-AH-CZ', productId: 'P-01', pieceQuantity: 36, boxQuantity: 3 },
          { cutoffDate: '2026-08-09', warehouseId: 'WH-AH-CZ', productId: 'P-01', pieceQuantity: 30, boxQuantity: 2 },
          { cutoffDate: '2026-08-09', warehouseId: 'WH-JS-NJ', productId: 'P-02', pieceQuantity: 4, boxQuantity: 1 }
        ] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByRole('heading', { name: '销售概况' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '销售趋势' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '销售趋势图例' })).toHaveTextContent('全部业务 · 出库销量');
    expect(screen.getByRole('group', { name: '销售趋势折线图，共 2 个日期点、1 条可见折线' })).toHaveAttribute('data-periods', '2026-08-09|2026-08-10');
    const trendDetails = screen.getByRole('list', { name: '销售趋势明细' });
    expect(trendDetails).toHaveClass('core-page__dashboard-trend-details');
    expect(trendDetails).toHaveTextContent('2026-08-09：全部业务 · 出库销量 5 件');
    expect(screen.getByRole('heading', { name: '销售地域' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '库存概况' })).toBeInTheDocument();
    expect(screen.getByText('库存散件').closest('.ds-kpi-card')).toHaveTextContent('40 件');
    expect(screen.getByText('覆盖仓库').closest('.ds-kpi-card')).toHaveTextContent('2 个');
    expect(screen.getByText('各仓库最近快照：2026-08-09 至 2026-08-10')).toBeInTheDocument();
    expect(screen.queryByText('资料待办')).not.toBeInTheDocument();
    expect(screen.queryByText('平台销售额排行')).not.toBeInTheDocument();
    expect(requests.some((url) => url.includes('/outbound-dashboard/shop-sku') && url.includes('granularity=day'))).toBe(true);
    expect(requests.some((url) => url.includes('/outbound-dashboard/regions') && url.includes('includeAmounts=false'))).toBe(true);
  });

  it('adds an independently filtered trend line and toggles it from the legend', async () => {
    if (!dashboardRoute) throw new Error('workbench route is missing');
    setRuntimeUser({ id: 'U-SA-01', roleId: 'sales_assistant', name: '销售助理', label: '销售助理', permissions: ['dashboard.view', 'sales.view', 'outbound.view'], source: 'real' });
    const trendRequests: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/sales-dashboard-v2/summary')) return jsonResponse({ data: { lineCount: 2, grossSalesCents: 12000, grossQuantity: 3, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 12000, netQuantity: 3 } });
      if (url.pathname.endsWith('/sales-dashboard-v2/filter-options')) return jsonResponse({ data: { platforms: [{ value: 'douyin', label: '抖音' }], shops: [], salesUnits: [], combinations: [], warehouses: [{ value: 'WH-AH-CZ', label: '安徽滁州润佳' }] } });
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku')) return jsonResponse({ data: [
        { periodStart: '2026-08-09', shopId: 'SHOP-DY', shop: '馥植抖音店', platform: 'douyin', salesUnitId: 'SU-01', salesUnitCode: 'SU-01', quantity: 2 },
        { periodStart: '2026-08-10', shopId: 'SHOP-DY', shop: '馥植抖音店', platform: 'douyin', salesUnitId: 'SU-01', salesUnitCode: 'SU-01', quantity: 3 }
      ] });
      if (url.pathname.endsWith('/sales-dashboard-v2/trend')) {
        trendRequests.push(url.toString());
        const latestPoint = { period: '2026-08-10', lineCount: 2, grossSalesCents: 12000, grossQuantity: 3, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 12000, netQuantity: 3 };
        return jsonResponse({ data: url.searchParams.has('platform') ? [latestPoint] : [
          { ...latestPoint, period: '2026-08-09', grossSalesCents: 8000, netSalesCents: 8000 },
          latestPoint
        ] });
      }
      if (url.pathname.endsWith('/outbound-dashboard/summary')) return jsonResponse({ data: { totalQuantity: 3 } });
      if (url.pathname.endsWith('/outbound-dashboard/regions')) return jsonResponse({ data: { groups: [], summary: {} } });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);
    await screen.findByRole('group', { name: '销售趋势折线图，共 2 个日期点、1 条可见折线' });
    expect(screen.queryByRole('button', { name: '添加折线' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '调整指标与对比' }));
    fireEvent.click(screen.getByRole('button', { name: '添加折线' }));
    const secondSeries = screen.getByRole('group', { name: '折线 2 配置' });
    const filterActions = within(secondSeries).getByLabelText('折线 2 筛选操作');
    expect(within(filterActions).getByText('汇总全部业务')).toBeInTheDocument();
    expect(within(filterActions).getByRole('button', { name: '添加筛选条件' })).toBeInTheDocument();
    const styles = readFileSync(`${process.cwd()}/src/features/core/CorePages.css`, 'utf8');
    const filterActionsRule = styles.match(/\.core-page__dashboard-trend-filter-actions\s*\{[^}]+\}/)?.[0] ?? '';
    expect(filterActionsRule).toContain('justify-self: start;');
    fireEvent.click(within(secondSeries).getByRole('button', { name: '添加筛选条件' }));
    fireEvent.click(screen.getByLabelText('折线 2 筛选 1 维度'));
    fireEvent.click(screen.getByRole('option', { name: '平台' }));
    fireEvent.click(screen.getByLabelText('折线 2 筛选 1 对象'));
    fireEvent.click(screen.getByRole('option', { name: '抖音' }));
    fireEvent.click(within(secondSeries).getByRole('button', { name: '添加筛选条件' }));
    fireEvent.click(screen.getByLabelText('折线 2 筛选 2 维度'));
    fireEvent.click(screen.getByRole('option', { name: '仓库' }));
    fireEvent.click(screen.getByLabelText('折线 2 筛选 2 对象'));
    fireEvent.click(screen.getByRole('option', { name: '安徽滁州润佳' }));

    await waitFor(() => expect(trendRequests.some((url) => url.includes('platform=douyin') && url.includes('warehouse=WH-AH-CZ'))).toBe(true));
    const chart = await screen.findByRole('group', { name: '销售趋势折线图，共 2 个日期点、2 条可见折线' });
    expect(chart).toHaveAttribute('data-series-count', '2');
    expect(screen.getByRole('list', { name: '销售趋势明细' })).toHaveTextContent('抖音 + 安徽滁州润佳 · 净销售额 无数据');
    const filteredLegend = screen.getByRole('button', { name: '抖音 + 安徽滁州润佳 · 净销售额' });
    expect(filteredLegend).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(filteredLegend);
    expect(filteredLegend).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('group', { name: '销售趋势折线图，共 2 个日期点、1 条可见折线' })).toBeInTheDocument();
  });

  it('keeps overview and trend periods independent and hides configuration until requested', async () => {
    // These calendar interactions must not depend on the machine's current month.
    vi.setSystemTime(new Date('2026-09-15T04:00:00Z'));
    if (!dashboardRoute) throw new Error('workbench route is missing');
    setRuntimeUser({ id: 'U-SA-01', roleId: 'sales_assistant', name: '销售助理', label: '销售助理', permissions: ['dashboard.view', 'sales.view', 'outbound.view'], source: 'real' });
    const summaryRequests: string[] = [];
    const trendRequests: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/sales-dashboard-v2/summary')) {
        summaryRequests.push(url.toString());
        return jsonResponse({ data: { lineCount: 1, grossSalesCents: 10000, grossQuantity: 1, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 10000, netQuantity: 1 } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku')) {
        trendRequests.push(url.toString());
        return jsonResponse({ data: [{ periodStart: '2026-08-10', shopId: 'SHOP-DY', shop: '馥植抖音店', platform: 'douyin', salesUnitId: 'SU-01', salesUnitCode: 'SU-01', quantity: 1 }] });
      }
      if (url.pathname.endsWith('/sales-dashboard-v2/filter-options')) return jsonResponse({ data: { platforms: [], shops: [], salesUnits: [], combinations: [], warehouses: [] } });
      if (url.pathname.endsWith('/outbound-dashboard/summary')) return jsonResponse({ data: { totalQuantity: 1 } });
      if (url.pathname.endsWith('/outbound-dashboard/regions')) return jsonResponse({ data: { groups: [], summary: {} } });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);
    await screen.findByRole('group', { name: '销售趋势折线图，共 1 个日期点、1 条可见折线' });

    const trendHeading = screen.getByRole('heading', { name: '销售趋势' });
    expect(within(trendHeading.closest('.ds-section-header') as HTMLElement).queryByRole('button', { name: '添加折线' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '调整指标与对比' }));
    expect(screen.getByRole('button', { name: '添加折线' })).toBeInTheDocument();

    const initialTrendRequestCount = trendRequests.length;
    fireEvent.click(screen.getByLabelText('销售概况时间周期'));
    fireEvent.click(screen.getByRole('option', { name: '本季度' }));
    await waitFor(() => expect(summaryRequests.length).toBeGreaterThan(1));
    expect(trendRequests).toHaveLength(initialTrendRequestCount);

    const summaryRequestCountAfterOverviewChange = summaryRequests.length;
    fireEvent.click(screen.getByLabelText('销售趋势时间周期'));
    fireEvent.click(screen.getByRole('option', { name: '本年' }));
    await waitFor(() => expect(trendRequests.length).toBeGreaterThan(initialTrendRequestCount));
    expect(summaryRequests).toHaveLength(summaryRequestCountAfterOverviewChange);
  });

  it('renders sales KPIs without waiting for slow secondary dashboard requests', async () => {
    if (!dashboardRoute) throw new Error('workbench route is missing');
    setRuntimeUser({ id: 'U-SA-01', roleId: 'sales_assistant', name: '销售助理', label: '销售助理', permissions: ['dashboard.view', 'sales.view', 'outbound.view', 'inventory.view'], source: 'real' });
    const never = new Promise<Response>(() => undefined);
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/sales-dashboard-v2/summary')) return jsonResponse({ data: { lineCount: 1, grossSalesCents: 10000, grossQuantity: 1, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 10000, netQuantity: 1 } });
      if (url.pathname.endsWith('/outbound-dashboard/summary')) return jsonResponse({ data: { totalQuantity: 1 } });
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku')) return jsonResponse({ data: [] });
      if (url.pathname.endsWith('/sales-dashboard-v2/filter-options')) return jsonResponse({ data: { platforms: [], shops: [], salesUnits: [], combinations: [], warehouses: [] } });
      if (url.pathname.endsWith('/outbound-dashboard/regions') || url.pathname.endsWith('/inventory/snapshots')) return never;
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByText('¥100.00')).toBeInTheDocument();
    expect(getKpiCard('出库量')).toHaveTextContent('1 件');
    expect(screen.queryByText('正在汇总经营数据')).not.toBeInTheDocument();
  });

  it('renders sales amount KPIs while the outbound summary is still loading', async () => {
    if (!dashboardRoute) throw new Error('workbench route is missing');
    setRuntimeUser({ id: 'U-SA-01', roleId: 'sales_assistant', name: '销售助理', label: '销售助理', permissions: ['dashboard.view', 'sales.view', 'outbound.view'], source: 'real' });
    const never = new Promise<Response>(() => undefined);
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/sales-dashboard-v2/summary')) return jsonResponse({ data: { lineCount: 1, grossSalesCents: 10000, grossQuantity: 1, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 10000, netQuantity: 1 } });
      if (url.pathname.endsWith('/outbound-dashboard/summary')) return never;
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku')) return jsonResponse({ data: [] });
      if (url.pathname.endsWith('/sales-dashboard-v2/filter-options')) return jsonResponse({ data: { platforms: [], shops: [], salesUnits: [], combinations: [], warehouses: [] } });
      if (url.pathname.endsWith('/outbound-dashboard/regions')) return jsonResponse({ data: { groups: [], summary: {} } });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByText('¥100.00')).toBeInTheDocument();
    expect(screen.getByLabelText('正在加载出库量')).toBeInTheDocument();
    expect(screen.queryByLabelText('正在加载净销售额')).not.toBeInTheDocument();
  });

  it('does not initialize the trend chart when the selected period has no data', async () => {
    if (!dashboardRoute) throw new Error('workbench route is missing');
    setRuntimeUser({
      id: 'U-SA-01', roleId: 'sales_assistant', name: '销售助理', label: '销售助理',
      permissions: ['dashboard.view', 'sales.view', 'outbound.view'], source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/sales-dashboard-v2/summary')) {
        return jsonResponse({ data: { lineCount: 0, grossSalesCents: 0, grossQuantity: 0, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 0, netQuantity: 0 } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/summary')) return jsonResponse({ data: { totalQuantity: 0 } });
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku')) return jsonResponse({ data: [] });
      if (url.pathname.endsWith('/sales-dashboard-v2/filter-options')) return jsonResponse({ data: { platforms: [], shops: [], salesUnits: [], combinations: [], warehouses: [] } });
      if (url.pathname.endsWith('/outbound-dashboard/regions')) return jsonResponse({ data: { groups: [], summary: {} } });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByText('当前周期暂无趋势数据')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: '销售趋势折线图，共 0 个日期点、0 条可见折线' })).not.toBeInTheDocument();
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
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(String(fetchStub.mock.calls[0]?.[0])).toContain('/workbench/tasks');
  });

  it('keeps sales overview values visible before formal sales data exists', async () => {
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
      if (url.pathname.endsWith('/sales-dashboard-v2/trend')) {
        return jsonResponse({ data: [] });
      }
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku')) {
        return jsonResponse({ data: [
          { periodStart: '2026-08-08', periodEnd: '2026-08-08', shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音', salesUnitId: 'SU-01', salesUnitCode: 'SU-01', salesUnitName: '燕麦饮', quantity: 1 },
          { periodStart: '2026-08-09', periodEnd: '2026-08-09', shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音', salesUnitId: 'SU-01', salesUnitCode: 'SU-01', salesUnitName: '燕麦饮', quantity: 1 }
        ] });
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

    expect(await screen.findByRole('heading', { name: '销售概况' })).toBeInTheDocument();
    await waitFor(() => {
      const netSalesCard = getKpiCard('净销售额');
      const refundCard = getKpiCard('退款金额');
      const outboundCard = getKpiCard('出库量');
      expect(within(netSalesCard as HTMLElement).getByText('¥0.00')).toBeInTheDocument();
      expect(within(refundCard as HTMLElement).getByText('¥0.00')).toBeInTheDocument();
      expect(within(outboundCard as HTMLElement).getByText('2 件')).toBeInTheDocument();
      expect(screen.getByRole('group', { name: '销售趋势折线图，共 2 个日期点、1 条可见折线' })).toHaveAttribute('data-periods', '2026-08-08|2026-08-09');
      expect(screen.getByRole('list', { name: '销售趋势明细' })).toHaveTextContent('2026-08-09：全部业务 · 出库销量 1 件');
      expect(screen.queryByText('本周期尚无正式销售数据')).not.toBeInTheDocument();
      expect(screen.queryByText('净销量')).not.toBeInTheDocument();
      expect(screen.queryByText('0 件')).not.toBeInTheDocument();
    });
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
      if (url.pathname.endsWith('/sales-dashboard-v2/trend')) {
        return jsonResponse({ data: [] });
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
    const netSalesCard = getKpiCard('净销售额');
    const outboundCard = getKpiCard('出库量');
    expect(within(netSalesCard as HTMLElement).getByText('¥200.00')).toBeInTheDocument();
    expect(within(outboundCard as HTMLElement).getByText('2 件')).toBeInTheDocument();
  });
});
