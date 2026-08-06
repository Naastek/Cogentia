import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundDashboardPage } from './OutboundDashboardPage';

type FetchCall = { body?: string; method: string; url: string };
const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status });
}

function installOutboundDashboardFetch(
  amountSummary: { salesAmountCents: number; amountMissingRows: number; amountIdentityConflict: number } = { salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 0 },
  remainingConflictAfterResolution = false
) {
  const calls: FetchCall[] = [];
  let duplicateResolved = false;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const parsed = new URL(url);
    calls.push({ body: typeof init?.body === 'string' ? init.body : undefined, method: init?.method ?? 'GET', url });

    if (parsed.pathname.includes('/outbound-dashboard/duplicate-issues/') && parsed.pathname.endsWith('/resolve')) {
      duplicateResolved = true;
      return jsonResponse({ data: { issueId: 'AMT-1', decision: 'independent', canonicalLineId: null, lineIds: ['OBL-0', 'OBL-1'] } });
    }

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
        summary: amountSummary,
        trend: [{ periodStart: '2026-07-01', periodEnd: '2026-07-31', salesAmountCents: 36852000 }],
        dimensions: {
          warehouses: [{ id: 'WH-RJ', name: '安徽滁州润佳仓', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          shops: [{ id: 'SHOP-DY', name: '馥植抖音店', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          salesUnits: [{ id: 'SU-YM', name: '山药米饮箱装', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          shopSalesUnits: [{ id: 'SHOP-DY\u001eSU-YM', name: '山药米饮箱装', periodStart: '2026-07-01', salesAmountCents: 36852000 }]
        }
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/lines')) {
      const conflict = amountSummary.amountIdentityConflict > 0 && !duplicateResolved;
      const baseRow = {
        id: 'OBL-1', batchId: 'OBI-1', sourceFilename: '6月润佳出库.xlsx', warehouseId: 'WH-RJ', warehouseName: '安徽滁州润佳仓',
        shopId: 'SHOP-DY', shopName: '馥植抖音店', salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装',
        sourceSkuCode: 'SKU-YM-BOX', sourceProductName: '山药米饮箱装', quantity: 1, outboundDate: '2026-07-02', paidDate: '2026-07-01',
        orderNo: 'ORDER-1001', expressNo: 'EXP-1001', amountCents: 19900,
        amountStatus: conflict ? 'conflict' : 'included',
        ...(conflict ? {
          amountIssueId: 'AMT-1', amountIssueType: 'duplicate_identity',
          amountIssueMessage: '多行记录具有相同的仓库、店铺、订单号、快递单号和货品编号。系统只保留第一行金额，其余行金额暂不计入；所有出库数量均保留。',
          amountIssuePeers: [
            { id: 'OBL-0', batchId: 'OBI-1', sourceFilename: '6月润佳出库.xlsx', outboundDate: '2026-07-02', warehouseName: '安徽滁州润佳仓', shopName: '馥植抖音店', orderNo: 'ORDER-1001', expressNo: 'EXP-1001', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 1, amountCents: 19900, amountStatus: 'included' },
            { id: 'OBL-1', batchId: 'OBI-1', sourceFilename: '6月润佳出库.xlsx', outboundDate: '2026-07-02', warehouseName: '安徽滁州润佳仓', shopName: '馥植抖音店', orderNo: 'ORDER-1001', expressNo: 'EXP-1001', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 1, amountCents: 19900, amountStatus: 'conflict' }
          ]
        } : {})
      };
      const remainingRow = {
        ...baseRow,
        id: 'OBL-2',
        orderNo: 'ORDER-2002',
        expressNo: 'EXP-2002',
        amountStatus: 'conflict',
        amountIssueId: 'AMT-2',
        amountIssueType: 'duplicate_identity',
        amountIssueMessage: '另一组记录仍需处理。',
        amountIssuePeers: [
          { ...baseRow, id: 'OBL-2-A', orderNo: 'ORDER-2002', expressNo: 'EXP-2002', amountStatus: 'included' },
          { ...baseRow, id: 'OBL-2', orderNo: 'ORDER-2002', expressNo: 'EXP-2002', amountStatus: 'conflict' }
        ]
      };
      const candidateRows = duplicateResolved && remainingConflictAfterResolution ? [remainingRow] : [baseRow];
      const search = parsed.searchParams.get('search')?.toLocaleLowerCase();
      const searchedRows = search ? candidateRows.filter((row) => row.orderNo.toLocaleLowerCase().includes(search)) : candidateRows;
      const rows = parsed.searchParams.get('amountIssue') && !conflict && !remainingConflictAfterResolution ? [] : searchedRows;
      return jsonResponse({ data: rows, meta: { total: rows.length, page: 1, pageSize: 50 } });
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
    expect(screen.getByRole('heading', { name: '维度统计预览' })).toBeInTheDocument();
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

  it('separates row-level details from aggregate dimension statistics without a second dashboard route', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByText('SKU-YM-BOX');

    fireEvent.click(screen.getByRole('tab', { name: '维度统计' }));
    expect(await screen.findByRole('heading', { name: '维度统计' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '组成产品' }));
    expect(await screen.findByText('YM-001')).toBeInTheDocument();
    expect(hasRequest(calls, '/outbound-dashboard/product', { granularity: 'month' })).toBe(true);
    expect(window.location.pathname).toBe('/sales/volume');
    expect(new URLSearchParams(window.location.search).get('view')).toBe('dimensions');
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

  it('opens an actionable duplicate comparison and lets an operator confirm both rows as independent', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view', 'outbound.import']);
    const calls = installOutboundDashboardFetch({ salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 1 });
    render(<OutboundDashboardPage />);

    expect(await screen.findByText('部分金额未计入')).toBeInTheDocument();
    expect(screen.getByText(/1 条记录需要确认金额归属或是否重复/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看并处理' }));
    expect(await screen.findByRole('heading', { name: '逐行明细' })).toBeInTheDocument();
    expect(await screen.findByRole('dialog', { name: '出库记录详情' })).toBeInTheDocument();
    expect(screen.getByText('疑似重复对照')).toBeInTheDocument();
    expect(screen.getByText('关键字段完全一致')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '合并时保留的记录' })).toBeInTheDocument();
    expect(screen.getByText(/确认前，系统不会删除或合并任何出库记录/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '作为独立数据' }));
    const confirm = screen.getByRole('dialog', { name: '确认两条都是独立数据？' });
    fireEvent.click(within(confirm).getByRole('button', { name: '确认作为独立数据' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST'
      && call.url.includes('/outbound-dashboard/duplicate-issues/AMT-1/resolve')
      && call.body === JSON.stringify({ decision: 'independent' }))).toBe(true));
    await waitFor(() => expect(new URLSearchParams(window.location.search).has('amountIssue')).toBe(false));
    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
  });

  it('shows the original server rows with order, express, warehouse, source file, and amount status', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view']);
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '销售数据' });
    fireEvent.click(screen.getByRole('tab', { name: '逐行明细' }));
    expect(await screen.findByRole('heading', { name: '逐行明细' })).toBeInTheDocument();
    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    expect(screen.getByText('EXP-1001')).toBeInTheDocument();
    expect(screen.getByText('6月润佳出库.xlsx')).toBeInTheDocument();
    expect(screen.getByText('已计入')).toBeInTheDocument();
    expect(hasRequest(calls, '/outbound-dashboard/lines', { page: '1', pageSize: '50' })).toBe(true);
  });

  it('resets a narrowed issue view and continues with the next pending group after resolution', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view', 'outbound.import']);
    const calls = installOutboundDashboardFetch({ salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 2 }, true);
    render(<OutboundDashboardPage />);

    fireEvent.click(await screen.findByRole('button', { name: '查看并处理' }));
    expect(await screen.findByRole('dialog', { name: '出库记录详情' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '暂不处理' }));
    fireEvent.change(screen.getByRole('textbox', { name: '搜索逐行明细' }), { target: { value: 'ORDER-1001' } });
    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    expect(await screen.findByRole('dialog', { name: '出库记录详情' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '作为独立数据' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '确认两条都是独立数据？' })).getByRole('button', { name: '确认作为独立数据' }));

    expect((await screen.findAllByText('ORDER-2002')).length).toBeGreaterThan(0);
    expect(new URLSearchParams(window.location.search).get('amountIssue')).toBe('any');
    expect(calls.some((call) => {
      const url = new URL(call.url);
      return url.pathname.endsWith('/outbound-dashboard/lines')
        && url.searchParams.get('amountIssue') === 'any'
        && !url.searchParams.has('search')
        && url.searchParams.get('page') === '1';
    })).toBe(true);
  });

});
