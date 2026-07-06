import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesDashboardPage } from './SalesDashboardPage';

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

type SalesDashboardTestFetchState = {
  requests: Array<{ method: string; url: string }>;
};

type SummaryFixture = Record<string, unknown>;
type DeferredSignal = {
  promise: Promise<void>;
  resolve: () => void;
};

function installSalesDashboardFetch(
  options: {
    deferRefunds?: DeferredSignal;
    deferRefundsForPlatform?: { platform: string; signal: DeferredSignal };
    deferSummary?: DeferredSignal;
    deferSummaryForPlatform?: { platform: string; signal: DeferredSignal };
    failForPlatform?: string;
    refundSummary?: Record<string, number>;
    summaryRows?: SummaryFixture[];
  } = {}
): SalesDashboardTestFetchState {
  const state: SalesDashboardTestFetchState = { requests: [] };
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    state.requests.push({ method, url });

    const parsed = new URL(url);
    if (options.failForPlatform && parsed.searchParams.get('platform') === options.failForPlatform) {
      return jsonResponse({ error: { code: 'SALES_DASHBOARD_TEST_FAILURE', message: '筛选后的销售看板加载失败' } }, 500);
    }

    if (parsed.pathname.endsWith('/sales-dashboard/summary')) {
      const defaultSummaryRow = {
        id: 'SALES-2026-06-WJJ-DY-SU-001',
        period: parsed.searchParams.get('period') ?? 'month',
        periodKey: parsed.searchParams.get('periodKey') ?? '2026-06',
        ownerUser: parsed.searchParams.get('owner') || 'U-SA-01 / 王娇娇',
        platform: parsed.searchParams.get('platform') || '抖音',
        channel: '直播电商',
        shop: '馥植广荟官方旗舰店',
        salesUnitCode: 'SU-SALES-OPS-001',
        salesAmount: 1200,
        orderCount: 6,
        refundAmount: 80
      };
      const response = jsonResponse({
        data: options.summaryRows ?? [defaultSummaryRow],
        meta: { total: options.summaryRows?.length ?? 1 }
      });
      if (options.deferSummaryForPlatform && parsed.searchParams.get('platform') === options.deferSummaryForPlatform.platform) {
        return options.deferSummaryForPlatform.signal.promise.then(() => response);
      }
      return options.deferSummary ? options.deferSummary.promise.then(() => response) : response;
    }

    if (parsed.pathname.endsWith('/sales-orders')) {
      const page = Number(parsed.searchParams.get('page') ?? '1');
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? '10');
      return jsonResponse({
        data: [
          {
            id: `ORDER-${page}`,
            orderNo: page === 1 ? 'SO-DY-001' : 'SO-DY-002',
            platform: parsed.searchParams.get('platform') || '抖音',
            channel: '直播电商',
            shop: '馥植广荟官方旗舰店',
            salesUnitCode: 'SU-SALES-OPS-001',
            ownerUser: parsed.searchParams.get('owner') || 'U-SA-01 / 王娇娇',
            settlementMonth: '2026-06',
            orderDate: page === 1 ? '2026-06-03' : '2026-06-04',
            status: page === 1 ? '已入账' : '已退款',
            source: page === 1 ? 'import' : 'manual',
            amount: page === 1 ? 1200 : 300,
            quantity: page === 1 ? 6 : 2,
            refundAmount: page === 1 ? 80 : 20,
            returnQuantity: page === 1 ? 1 : 0,
            returned: page === 1
          }
        ],
        meta: { total: 11, page, pageSize }
      });
    }

    if (parsed.pathname.endsWith('/sales-refunds')) {
      const response = jsonResponse({
        data: {
          summary: options.refundSummary ?? {
            refundAmount: 95,
            returnQuantity: 1,
            orderRefundAmount: 80,
            correctionRefundAmount: 15
          },
          rows: [
            {
              id: 'SOR-1',
              source: 'sales_order',
              orderNo: 'SO-DY-001',
              ownerUser: parsed.searchParams.get('owner') || 'U-SA-01 / 王娇娇',
              platform: parsed.searchParams.get('platform') || '抖音',
              shop: '馥植广荟官方旗舰店',
              settlementMonth: '2026-06',
              refundAmount: 80,
              returnQuantity: 1,
              reason: '订单退货/退款'
            },
            {
              id: 'COR-1',
              source: 'correction',
              orderNo: 'SO-DY-001',
              ownerUser: parsed.searchParams.get('owner') || 'U-SA-01 / 王娇娇',
              platform: parsed.searchParams.get('platform') || '抖音',
              shop: '馥植广荟官方旗舰店',
              settlementMonth: '2026-06',
              refundAmount: 15,
              returnQuantity: 0,
              reason: '售后补退',
              status: '待复核'
            }
          ]
        }
      });
      if (options.deferRefundsForPlatform && parsed.searchParams.get('platform') === options.deferRefundsForPlatform.platform) {
        return options.deferRefundsForPlatform.signal.promise.then(() => response);
      }
      return options.deferRefunds ? options.deferRefunds.promise.then(() => response) : response;
    }

    throw new Error(`Unexpected sales dashboard test fetch: ${url}`);
  }) as typeof fetch;
  return state;
}

function createDeferredSignal(): DeferredSignal {
  let resolve!: () => void;
  const promise = new Promise<void>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function hasRequest(state: SalesDashboardTestFetchState, path: string, params: Record<string, string>) {
  return state.requests.some((request) => {
    const url = new URL(request.url);
    return (
      url.pathname.endsWith(path) &&
      Object.entries(params).every(([key, value]) => url.searchParams.get(key) === value)
    );
  });
}

function mockBrowserLocalDateParts(parts: { year: number; monthIndex: number; day: number }) {
  vi.spyOn(Date.prototype, 'getFullYear').mockReturnValue(parts.year);
  vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(parts.monthIndex);
  vi.spyOn(Date.prototype, 'getDate').mockReturnValue(parts.day);
}

function chooseSelectOption(label: string, option: string) {
  const trigger = screen.getByRole('combobox', { name: label });
  if (trigger.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(trigger);
  }
  fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('SalesDashboardPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-06-15T00:00:00Z'));
    window.history.pushState({}, '', '/');
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['sales.view']);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('gates the page behind sales.view without calling sales APIs', () => {
    const state = installSalesDashboardFetch();
    setRuntimePermissions([]);

    render(<SalesDashboardPage />);

    expect(screen.getByText('当前角色不能进入销售看板')).toBeInTheDocument();
    expect(state.requests).toHaveLength(0);
  });

  it('keeps the sales.view gate ahead of URL preview states', () => {
    const state = installSalesDashboardFetch();
    setRuntimePermissions([]);
    window.history.pushState({}, '', '/sales-dashboard?state=loading');

    render(<SalesDashboardPage />);

    expect(screen.getByText('当前角色不能进入销售看板')).toBeInTheDocument();
    expect(screen.queryByText('销售看板加载中')).not.toBeInTheDocument();
    expect(state.requests).toHaveLength(0);
  });

  it('does not call sales APIs while rendering URL preview states', () => {
    const state = installSalesDashboardFetch();
    window.history.pushState({}, '', '/sales-dashboard?state=empty');

    render(<SalesDashboardPage />);

    expect(screen.getByText('暂无销售看板数据')).toBeInTheDocument();
    expect(state.requests).toHaveLength(0);
  });

  it('loads summary, order, and refund data, then reloads them when filters change', async () => {
    const state = installSalesDashboardFetch();

    render(<SalesDashboardPage />);

    expect(await screen.findByRole('heading', { name: '销售看板' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('SU-SALES-OPS-001').length).toBeGreaterThanOrEqual(1));
    expect(screen.getAllByText('SO-DY-001').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('订单退款')).toBeInTheDocument();
    expect(screen.getByText('校正退款')).toBeInTheDocument();
    expect(screen.getByText('售后补退')).toBeInTheDocument();

    chooseSelectOption('平台', '天猫');
    chooseSelectOption('统计粒度', '按周');
    fireEvent.change(screen.getByLabelText('周期'), { target: { value: '2026-W23' } });

    await waitFor(() => {
      expect(hasRequest(state, '/sales-dashboard/summary', { platform: '天猫', period: 'week', periodKey: '2026-W23' })).toBe(true);
      expect(hasRequest(state, '/sales-orders', { platform: '天猫', period: 'week', periodKey: '2026-W23' })).toBe(true);
      expect(hasRequest(state, '/sales-refunds', { platform: '天猫', period: 'week', periodKey: '2026-W23' })).toBe(true);
    });
  });

  it('keeps the first load skeleton until summary, order, and refund slices settle', async () => {
    const deferSummary = createDeferredSignal();
    const deferRefunds = createDeferredSignal();
    installSalesDashboardFetch({ deferSummary, deferRefunds });

    render(<SalesDashboardPage />);

    await waitFor(() => expect(screen.queryByText('SO-DY-001')).not.toBeInTheDocument());
    expect(screen.queryByLabelText('销售看板筛选')).not.toBeInTheDocument();

    deferSummary.resolve();
    deferRefunds.resolve();

    expect(await screen.findByLabelText('销售看板筛选')).toBeInTheDocument();
    expect(screen.getAllByText('SO-DY-001').length).toBeGreaterThanOrEqual(1);
  });

  it('does not flash zeroed KPI values while a filtered reload is pending', async () => {
    const deferSummary = createDeferredSignal();
    const deferRefunds = createDeferredSignal();
    const state = installSalesDashboardFetch({
      deferSummaryForPlatform: { platform: '天猫', signal: deferSummary },
      deferRefundsForPlatform: { platform: '天猫', signal: deferRefunds }
    });

    render(<SalesDashboardPage />);

    await waitFor(() => expect(screen.getAllByText('SU-SALES-OPS-001').length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByText('¥0.00')).not.toBeInTheDocument();

    chooseSelectOption('平台', '天猫');

    await waitFor(() => expect(hasRequest(state, '/sales-dashboard/summary', { platform: '天猫' })).toBe(true));
    expect(screen.getByLabelText('销售看板筛选')).toBeInTheDocument();
    expect(screen.queryByText('¥0.00')).not.toBeInTheDocument();

    deferSummary.resolve();
    deferRefunds.resolve();
    await waitFor(() => expect(screen.getAllByText('SU-SALES-OPS-001').length).toBeGreaterThanOrEqual(1));
  });

  it('keeps sales detail and sales order labels distinct while paging order rows', async () => {
    const state = installSalesDashboardFetch();

    render(<SalesDashboardPage />);

    expect(await screen.findByRole('tab', { name: /销售明细/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: /销售订单/ }));

    expect(screen.getByRole('tab', { name: /销售订单/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('销售订单流水')).toBeInTheDocument();
    expect(screen.getByText('第 1 / 2 页')).toBeInTheDocument();

    const requestsBeforePaging = state.requests.length;
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));

    expect(await screen.findByText('SO-DY-002')).toBeInTheDocument();
    expect(hasRequest(state, '/sales-orders', { page: '2', pageSize: '10' })).toBe(true);
    const pagingRequests = state.requests.slice(requestsBeforePaging);
    expect(pagingRequests.filter((request) => new URL(request.url).pathname.endsWith('/sales-orders'))).toHaveLength(1);
    expect(pagingRequests.some((request) => new URL(request.url).pathname.endsWith('/sales-dashboard/summary'))).toBe(false);
    expect(pagingRequests.some((request) => new URL(request.url).pathname.endsWith('/sales-refunds'))).toBe(false);
  });

  it('clears stale dashboard rows when a filtered reload fails', async () => {
    installSalesDashboardFetch({ failForPlatform: '天猫' });

    render(<SalesDashboardPage />);

    await waitFor(() => expect(screen.getAllByText('SU-SALES-OPS-001').length).toBeGreaterThanOrEqual(1));

    chooseSelectOption('平台', '天猫');

    expect(await screen.findByText('筛选后的销售看板加载失败')).toBeInTheDocument();
    expect(screen.queryAllByText('SO-DY-001')).toHaveLength(0);
    expect(screen.queryAllByText('SU-SALES-OPS-001')).toHaveLength(0);
  });

  it('does not show a synthetic status for refund rows without backend status', async () => {
    installSalesDashboardFetch();

    render(<SalesDashboardPage />);

    const refundHeading = await screen.findByRole('heading', { name: '退款 / 退货' });
    const refundSection = refundHeading.closest('section') as HTMLElement;
    expect(within(refundSection).getByText('订单退货/退款')).toBeInTheDocument();
    expect(within(refundSection).queryByText('归档')).not.toBeInTheDocument();
  });

  it('keeps table-local search state separate between sales detail and sales order tabs', async () => {
    installSalesDashboardFetch();

    render(<SalesDashboardPage />);

    const detailsHeading = await screen.findByRole('heading', { name: '销售明细分录' });
    const detailsSection = detailsHeading.closest('section') as HTMLElement;

    fireEvent.click(within(detailsSection).getByRole('button', { name: '打开表格搜索' }));
    fireEvent.change(within(detailsSection).getByLabelText('表格关键词搜索'), { target: { value: 'NO-MATCH' } });
    expect(within(detailsSection).getByText('无匹配数据')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /销售订单/ }));

    const ordersHeading = screen.getByRole('heading', { name: '销售订单流水' });
    const ordersSection = ordersHeading.closest('section') as HTMLElement;
    expect(within(ordersSection).getByText('SO-DY-001')).toBeInTheDocument();
    expect(within(ordersSection).queryByText('NO-MATCH')).not.toBeInTheDocument();
  });

  it('keeps embedded details, orders, and refund tables filterable without refetching', async () => {
    const state = installSalesDashboardFetch();

    render(<SalesDashboardPage />);

    const detailsHeading = await screen.findByRole('heading', { name: '销售明细分录' });
    const detailsSection = detailsHeading.closest('section') as HTMLElement;
    const loadedRequestCount = state.requests.length;

    fireEvent.click(within(detailsSection).getByRole('button', { name: '打开表格搜索' }));
    fireEvent.change(within(detailsSection).getByLabelText('表格关键词搜索'), { target: { value: 'NO-MATCH' } });

    expect(within(detailsSection).getByText('无匹配数据')).toBeInTheDocument();
    expect(state.requests).toHaveLength(loadedRequestCount);
    fireEvent.click(within(detailsSection).getByRole('button', { name: '移除筛选 关键词: NO-MATCH' }));

    fireEvent.click(screen.getByRole('tab', { name: /销售订单/ }));

    const ordersHeading = screen.getByRole('heading', { name: '销售订单流水' });
    const ordersSection = ordersHeading.closest('section') as HTMLElement;
    expect(within(ordersSection).getByRole('button', { name: /表格搜索/ })).toBeInTheDocument();
    expect(within(ordersSection).getByRole('button', { name: '来源筛选' })).toBeInTheDocument();

    const refundHeading = screen.getByRole('heading', { name: '退款 / 退货' });
    const refundSection = refundHeading.closest('section') as HTMLElement;
    fireEvent.click(within(refundSection).getByRole('button', { name: '打开表格搜索' }));
    fireEvent.change(within(refundSection).getByLabelText('表格关键词搜索'), { target: { value: '售后补退' } });

    expect(within(refundSection).getByText('售后补退')).toBeInTheDocument();
    expect(within(refundSection).queryByText('订单退货/退款')).not.toBeInTheDocument();
    expect(state.requests).toHaveLength(loadedRequestCount);
  });

  it('uses the Asia/Shanghai business date for default month and week filters', async () => {
    vi.setSystemTime(new Date('2026-07-05T16:30:00Z'));
    mockBrowserLocalDateParts({ year: 2026, monthIndex: 6, day: 5 });
    const state = installSalesDashboardFetch();

    render(<SalesDashboardPage />);

    await waitFor(() => expect(hasRequest(state, '/sales-dashboard/summary', { period: 'month', periodKey: '2026-07' })).toBe(true));

    chooseSelectOption('统计粒度', '按周');

    await waitFor(() => expect(hasRequest(state, '/sales-dashboard/summary', { period: 'week', periodKey: '2026-W28' })).toBe(true));
  });

  it('uses the Asia/Shanghai business month at UTC month boundaries', async () => {
    vi.setSystemTime(new Date('2026-06-30T16:30:00Z'));
    mockBrowserLocalDateParts({ year: 2026, monthIndex: 5, day: 30 });
    const state = installSalesDashboardFetch();

    render(<SalesDashboardPage />);

    await waitFor(() => expect(hasRequest(state, '/sales-dashboard/summary', { period: 'month', periodKey: '2026-07' })).toBe(true));
  });

  it('keeps summary row keys stable when product groups share the same sales unit code', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    installSalesDashboardFetch({
      summaryRows: [
        {
          periodKey: '2026-06',
          ownerUser: 'U-SA-01 / 王娇娇',
          platform: '抖音',
          shop: '馥植广荟官方旗舰店',
          salesUnitCode: 'SU-DUP-001',
          productId: 'SKU-DUP-001',
          salesAmount: 1200,
          orderCount: 6,
          refundAmount: 80
        },
        {
          periodKey: '2026-06',
          ownerUser: 'U-SA-01 / 王娇娇',
          platform: '抖音',
          shop: '馥植广荟官方旗舰店',
          salesUnitCode: 'SU-DUP-001',
          productId: 'SKU-DUP-002',
          salesAmount: 900,
          orderCount: 3,
          refundAmount: 0
        }
      ]
    });

    render(<SalesDashboardPage />);

    await waitFor(() => expect(screen.getAllByText('SU-DUP-001').length).toBeGreaterThanOrEqual(2));
    expect(consoleError.mock.calls.some((call) => String(call[0]).includes('Encountered two children with the same key'))).toBe(false);
  });

  it('keeps authoritative zero refund totals instead of falling back to summary rows', async () => {
    installSalesDashboardFetch({
      refundSummary: {
        refundAmount: 0,
        returnQuantity: 0,
        orderRefundAmount: 0,
        correctionRefundAmount: 0
      }
    });

    render(<SalesDashboardPage />);

    await waitFor(() => expect(screen.getAllByText('退款金额').some((element) => element.classList.contains('ds-kpi-card__title'))).toBe(true));
    const refundTitle = screen.getAllByText('退款金额').find((element) => element.classList.contains('ds-kpi-card__title'));
    const refundKpi = refundTitle?.closest('.ds-kpi-card');
    expect(refundKpi).not.toBeNull();
    expect(within(refundKpi as HTMLElement).getByText('¥0.00')).toBeInTheDocument();
  });
});
