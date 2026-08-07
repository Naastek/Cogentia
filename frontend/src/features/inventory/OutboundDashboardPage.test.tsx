import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundDashboardPage } from './OutboundDashboardPage';
import { COLOR_VISION_ACCESSIBLE_SHOP_SERIES_COLORS, trendTooltipItemSortKey } from './salesTrendPresentation';

type FetchCall = { body?: string; method: string; url: string };
const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status });
}

function installOutboundDashboardFetch(
  amountSummary: { salesAmountCents: number; amountMissingRows: number; amountIdentityConflict: number } = { salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 0 },
  remainingConflictAfterResolution = false,
  duplicatePeerCount = 2,
  rejectIssueOnce = '',
  issueTotal = 0,
  includeUnlinkedShop = false
) {
  const calls: FetchCall[] = [];
  const resolvedIssues = new Set<string>();
  let rejectedIssue = false;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const parsed = new URL(url, window.location.origin);
    calls.push({ body: typeof init?.body === 'string' ? init.body : undefined, method: init?.method ?? 'GET', url });

    if (parsed.pathname.includes('/geo/chn-level-')) {
      return jsonResponse({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { gb: '156440000', full_name: '广东省' }, geometry: { type: 'Polygon', coordinates: [[[110, 20], [116, 20], [116, 25], [110, 25], [110, 20]]] } }] });
    }

    if (parsed.pathname.includes('/outbound-dashboard/duplicate-issues/') && parsed.pathname.endsWith('/resolve')) {
      const issueId = parsed.pathname.split('/duplicate-issues/')[1]!.split('/')[0]!;
      if (issueId === rejectIssueOnce && !rejectedIssue) {
        rejectedIssue = true;
        return jsonResponse({ error: { code: 'TEST_RESOLUTION_FAILED', message: '测试保存失败' } }, 409);
      }
      resolvedIssues.add(issueId);
      return jsonResponse({ data: { issueId, decision: 'independent', canonicalLineId: null, lineIds: issueId === 'AMT-2' ? ['OBL-2-A', 'OBL-2'] : ['OBL-0', 'OBL-1'] } });
    }

    if (parsed.pathname.endsWith('/outbound-dashboard/filters')) {
      return jsonResponse({ data: {
        warehouses: [{ id: 'WH-RJ', name: '安徽滁州润佳仓' }],
        shops: [
          { id: 'SHOP-DY', name: '馥植抖音店', platform: '抖音' },
          { id: 'SHOP-JD', name: '馥植京东店', platform: '京东' }
        ],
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
    if (parsed.pathname.endsWith('/outbound-dashboard/regions')) {
      return jsonResponse({ data: {
        datasetVersion: 'cn-division-2026.0.0+hmt-2024', level: parsed.searchParams.get('level') ?? 'province',
        groups: [
          { code: '44', name: '广东省', quantity: 886, orderCount: 80, rowCount: 90, matchRate: 1, salesAmountCents: 26852000 },
          { code: '__unknown__', name: '待识别省份', quantity: 400, orderCount: 20, rowCount: 10, matchRate: 0, salesAmountCents: 10000000 }
        ],
        summary: { quantity: 1286, orderCount: 100, recognizedRows: 90, unknownRows: 10, salesAmountCents: 36852000 }
      } });
    }
    if (parsed.pathname.endsWith('/sales-data-workspace/amounts')) {
      return jsonResponse({ data: {
        summary: amountSummary,
        trend: [{ periodStart: '2026-07-01', periodEnd: '2026-07-31', salesAmountCents: 36852000 }],
        dimensions: {
          warehouses: [{ id: 'WH-RJ', name: '安徽滁州润佳仓', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          shops: [
            { id: 'SHOP-DY', name: '馥植抖音店', periodStart: '2026-07-01', salesAmountCents: 26852000 },
            { id: 'SHOP-JD', name: '馥植京东店', periodStart: '2026-07-01', salesAmountCents: 10000000 }
          ],
          salesUnits: [{ id: 'SU-YM', name: '山药米饮箱装', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          products: [{ id: 'P-YM', code: 'YM-001', name: '山药米饮', periodStart: '2026-07-01', salesAmountCents: 36852000, salesAmountMode: 'associated' }],
          shopSalesUnits: [
            { id: 'SHOP-DY\u001eSU-YM', name: '山药米饮箱装', periodStart: '2026-07-01', salesAmountCents: 26852000 },
            { id: 'SHOP-JD\u001eSU-YM', name: '山药米饮箱装', periodStart: '2026-07-01', salesAmountCents: 10000000 },
            ...(includeUnlinkedShop ? [{ id: '\u001eSU-YM', name: '山药米饮箱装', periodStart: '2026-07-01', salesAmountCents: 12345 }] : [])
          ]
        }
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/lines')) {
      const conflict = amountSummary.amountIdentityConflict > 0;
      const baseRow = {
        id: 'OBL-1', batchId: 'OBI-1', sourceFilename: '6月润佳出库.xlsx', warehouseId: 'WH-RJ', warehouseName: '安徽滁州润佳仓',
        shopId: 'SHOP-DY', shopName: '馥植抖音店', shopPlatform: '抖音', salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装',
        sourceSkuCode: 'SKU-YM-BOX', sourceProductName: '山药米饮箱装', quantity: 1, outboundDate: '2026-07-02', paidDate: '2026-07-01',
        orderNo: 'ORDER-1001', expressNo: 'EXP-1001', amountCents: 19900,
        amountStatus: conflict ? 'conflict' : 'included',
        ...(conflict ? {
          amountIssueId: 'AMT-1', amountIssueType: 'duplicate_identity',
          amountIssueMessage: '多行记录具有相同的仓库、店铺、订单号、快递单号和货品编号。系统只保留第一行金额，其余行金额暂不计入；所有出库数量均保留。',
          amountIssuePeers: Array.from({ length: duplicatePeerCount }, (_, index) => ({
            id: `OBL-${index}`, batchId: 'OBI-1', sourceFilename: '6月润佳出库.xlsx', outboundDate: '2026-07-02', warehouseName: '安徽滁州润佳仓', shopName: '馥植抖音店', shopPlatform: '抖音', orderNo: 'ORDER-1001', expressNo: 'EXP-1001', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 1, amountCents: 19900, amountStatus: index === 0 ? 'included' : 'conflict'
          }))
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
      const candidateRows = conflict
        ? [baseRow, ...(duplicatePeerCount > 2 ? [{ ...baseRow, id: 'OBL-2' }] : []), ...(remainingConflictAfterResolution ? [remainingRow] : [])]
        : [baseRow];
      const search = parsed.searchParams.get('search')?.toLocaleLowerCase();
      const searchedRows = search ? candidateRows.filter((row) => row.orderNo.toLocaleLowerCase().includes(search)) : candidateRows;
      const rows = parsed.searchParams.get('amountIssue')
        ? searchedRows.filter((row) => row.amountIssueId && !resolvedIssues.has(row.amountIssueId))
        : searchedRows;
      return jsonResponse({ data: rows, meta: { total: issueTotal || rows.length, page: Number(parsed.searchParams.get('page') ?? 1), pageSize: issueTotal ? 100 : 50 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/warehouse')) {
      return jsonResponse({ data: [{ warehouseId: 'WH-RJ', warehouseName: '安徽滁州润佳仓', quantity: 1286 }], meta: { total: 1 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/shop-sku')) {
      return jsonResponse({ data: [{
        periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-06-30', periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-06', shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 486
      }, {
        periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-06-30', periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-06', shopId: 'SHOP-JD', shop: '馥植京东店', platform: '京东',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 300
      }, ...(includeUnlinkedShop ? [{
        periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-06-30', periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-06', shopId: null, shop: '', platform: '',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 86
      }] : [])], meta: { total: includeUnlinkedShop ? 3 : 2 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/shop-product')) {
      return jsonResponse({ data: [{
        periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-01', periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-31',
        shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音', productId: 'P-YM', productCode: 'YM-001', productName: '山药米饮', quantity: 986
      }, {
        periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-01', periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-31',
        shopId: 'SHOP-JD', shop: '馥植京东店', platform: '京东', productId: 'P-YM', productCode: 'YM-001', productName: '山药米饮', quantity: 300
      }, {
        periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-01', periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-31',
        shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音', productId: '__unmaintained__', productCode: '', productName: '未维护', quantity: 214
      }], meta: { total: 2 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/sku')) {
      return jsonResponse({ data: [{
        periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-06-30',
        periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-06',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 1286
      }], meta: { total: 1 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/product')) {
      return jsonResponse({ data: [
        { periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-01', periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-31', productId: 'P-YM', productCode: 'YM-001', productName: '山药米饮', quantity: 1286 },
        { periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-01', periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-31', productId: '__unmaintained__', productCode: '', productName: '未维护', quantity: 214 }
      ], meta: { total: 2 } });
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
    const url = new URL(request.url, window.location.origin);
    return url.pathname.endsWith(path) && Object.entries(params).every(([key, value]) => url.searchParams.get(key) === value);
  });
}

describe('OutboundDashboardPage', () => {
  it('uses a color-vision-accessible shop palette and sorts tooltip quantities descending', () => {
    expect(COLOR_VISION_ACCESSIBLE_SHOP_SERIES_COLORS).toHaveLength(12);
    expect(new Set(COLOR_VISION_ACCESSIBLE_SHOP_SERIES_COLORS).size).toBe(12);

    const tooltipItems = [
      { name: '店铺 A', value: 66 },
      { name: '店铺 B', value: 114 },
      { name: '销售金额', value: 1_710_125 },
      { name: '店铺 C', value: 4 },
      { name: '店铺 D', value: 85 }
    ];

    expect([...tooltipItems].sort((left, right) => trendTooltipItemSortKey(left) - trendTooltipItemSortKey(right)).map((item) => item.name)).toEqual([
      '店铺 B',
      '店铺 D',
      '店铺 A',
      '店铺 C',
      '销售金额'
    ]);
  });

  it('keeps trend granularity readable across panel widths without native scrolling', () => {
    const css = readFileSync('src/features/inventory/OutboundPages.css', 'utf8');

    expect(css).toContain('grid-template-columns: repeat(6, minmax(max-content, 1fr));');
    expect(css).toContain('@container (max-width: 620px)');
    expect(css).toContain('grid-template-columns: repeat(3, minmax(max-content, 1fr));');
    expect(css).toContain('@container (max-width: 360px)');
    expect(css).toContain('grid-template-columns: repeat(2, minmax(max-content, 1fr));');
    expect(css).not.toMatch(/\.sales-volume__granularity-control\s*\{[^}]*overflow-x\s*:/);
  });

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
    expect((await screen.findAllByText('¥368,520.00')).length).toBeGreaterThan(0);
  });

  it('renders one overview with a shared goods/product analysis dimension', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('heading', { name: '销售数据' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '概览' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByText('1,286').length).toBeGreaterThan(0);
    expect(screen.getByText('货品数')).toBeInTheDocument();
    expect(screen.queryByText('已对账金额')).not.toBeInTheDocument();
    expect(screen.queryByText('待确认金额')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '销售趋势' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '货品销量排行' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '维度统计预览' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '货品' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('时间轴固定为横轴，按需组合业务口径。')).not.toBeInTheDocument();
    expect(screen.queryByText(/当前查看：/)).not.toBeInTheDocument();
    const trendFilters = screen.getByRole('region', { name: '销售趋势筛选' });
    expect(within(trendFilters).getByRole('group', { name: '趋势指标' })).toHaveTextContent('销量');
    expect(within(trendFilters).queryByRole('button', { name: '全部' })).not.toBeInTheDocument();
    expect(within(trendFilters).getByRole('button', { name: '销量' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(trendFilters).getByRole('group', { name: '趋势统计粒度' })).toHaveClass('sales-volume__granularity-control');
    expect(within(trendFilters).getByRole('group', { name: '销售趋势主体口径' })).toBeInTheDocument();
    expect(within(trendFilters).getByRole('combobox', { name: '趋势对比店铺' })).toBeInTheDocument();
    const filterGuidance = screen.getByText('选择货品或产品口径；可选 1–6 个店铺进行重点对比。不选店铺时按全部店铺逐店展示。销售金额仅支持货品口径。');
    expect(filterGuidance).not.toHaveClass('ds-info-tooltip__content--visible');
    fireEvent.mouseEnter(within(trendFilters).getByRole('button', { name: '销售趋势筛选说明' }));
    expect(filterGuidance).toHaveClass('ds-info-tooltip__content--visible');
    const legendTrigger = screen.getByRole('button', { name: '店铺图例（2）' });
    expect(legendTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('店铺销量占比图例')).not.toBeInTheDocument();
    fireEvent.click(legendTrigger);
    expect(await screen.findByRole('dialog', { name: '店铺销量图例' })).toBeInTheDocument();
    expect(screen.getByLabelText('店铺销量占比图例')).toHaveTextContent('馥植抖音店 · 抖音');
    expect(screen.getByRole('button', { name: /馥植抖音店 · 抖音，销量 486 件，占比 61\.8%/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 1,286/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '按日' })).toHaveAttribute('aria-pressed', 'true');
    expect(hasRequest(calls, '/outbound-dashboard/sku', { granularity: 'day' })).toBe(true);
    expect(await screen.findByRole('img', { name: '全部货品的销量时间趋势图' })).toBeInTheDocument();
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

  it('switches both trend and ranking to decomposed product quantities without product amount', async () => {
    const calls = installOutboundDashboardFetch();
    const installedFetch = globalThis.fetch;
    let resolveProductTrend!: (response: Response) => void;
    const productTrend = new Promise<Response>((resolve) => { resolveProductTrend = resolve; });
    globalThis.fetch = (async (input, init) => {
      const parsed = new URL(String(input), window.location.origin);
      if (parsed.pathname.endsWith('/outbound-dashboard/product') && parsed.searchParams.get('granularity') === 'day') {
        calls.push({ body: typeof init?.body === 'string' ? init.body : undefined, method: init?.method ?? 'GET', url: String(input) });
        return productTrend;
      }
      return installedFetch(input, init);
    }) as typeof fetch;
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    const trendPanel = (await screen.findByRole('heading', { name: '销售趋势' })).closest('section')!;
    fireEvent.click(screen.getByRole('button', { name: '产品' }));

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/product', { granularity: 'day' })).toBe(true));
    expect(within(trendPanel).queryByText(/数量按货品组成拆解为实际产品出库量，不展示产品金额/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '产品销量排行' })).toBeInTheDocument();
    expect(screen.getByText('正在更新销量排行')).toBeInTheDocument();
    expect(within(trendPanel).queryByRole('button', { name: '销售金额' })).not.toBeInTheDocument();
    expect(within(trendPanel).getByText('正在更新销售趋势')).toBeInTheDocument();
    expect(within(trendPanel).queryByRole('img')).not.toBeInTheDocument();
    resolveProductTrend(jsonResponse({ data: [{ periodStart: '2026-07-01', periodEnd: '2026-07-31', productId: 'P-YM', productCode: 'YM-001', productName: '山药米饮', quantity: 1286 }] }));
    expect(await within(trendPanel).findByRole('img', { name: '全部产品的销量时间趋势图' })).toHaveAttribute('data-dimension', 'product');
    expect(screen.getByRole('button', { name: '山药米饮 YM-001，销量 1,286' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '未维护，销量 214' })).toHaveTextContent('产品中心未维护');
    fireEvent.click(screen.getByRole('button', { name: '山药米饮 YM-001，销量 1,286' }));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/product', { granularity: 'day', productId: 'P-YM' })).toBe(true));
    expect(await within(trendPanel).findByRole('img', { name: 'YM-001 · 山药米饮的销量时间趋势图' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '维度统计预览' })).not.toBeInTheDocument();
  });

  it('opens the accessible region workspace with a map, ranking, table, and unmatched disclosure', async () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);
    fireEvent.click(await screen.findByRole('tab', { name: '地域分析' }));
    expect(await screen.findByRole('heading', { name: '全国地域分布' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '地域 Top 10' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '地域明细' })).toBeInTheDocument();
    expect(screen.getByText('10 行暂未识别到当前层级')).toBeInTheDocument();
    expect(screen.getAllByText('广东省').length).toBeGreaterThan(0);
    expect(hasRequest(calls, '/outbound-dashboard/regions', { level: 'province' })).toBe(true);
  });

  it('applies shared filters to every read model and persists them in the URL', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findAllByText('1,286');

    chooseSelectOption('仓库', '安徽滁州润佳仓');
    chooseSelectOption('店铺', '馥植抖音店 · 抖音');
    chooseSelectOption('货品', '山药米饮箱装');

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/summary', {
      warehouseId: 'WH-RJ', shopId: 'SHOP-DY', salesUnitId: 'SU-YM'
    })).toBe(true));
    expect(new URLSearchParams(window.location.search).get('salesUnitId')).toBe('SU-YM');
  });

  it('selects a reporting cycle without overriding the daily trend default', async () => {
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
    expect(screen.getByRole('button', { name: '按日' })).toHaveAttribute('aria-pressed', 'true');
    expect(hasRequest(calls, '/outbound-dashboard/sku', { granularity: 'day' })).toBe(true);
  });

  it('selects a goods ranking row to filter the trend and clears it from the row or blank area', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);

    await screen.findByRole('heading', { name: '货品销量排行' });
    const rankingButton = screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 1,286/ });
    fireEvent.click(rankingButton);

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/sku', { granularity: 'day', salesUnitId: 'SU-YM' })).toBe(true));
    expect(rankingButton).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByRole('img', { name: 'SKU-YM-BOX · 山药米饮箱装的销量时间趋势图' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看全部' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 1,286/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 1,286/ })).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.queryByRole('button', { name: '查看全部' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 1,286/ }));
    const rankingGroup = await screen.findByRole('group', { name: '货品销量排行，可选择查看趋势' });
    fireEvent.click(rankingGroup);
    await waitFor(() => expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 1,286/ })).toHaveAttribute('aria-pressed', 'false'));
  });

  it('filters by one or more shops and stacks their quantities on the same time bar', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '货品销量排行' });

    const shopPicker = screen.getByRole('combobox', { name: '趋势对比店铺' });
    fireEvent.click(shopPicker);
    fireEvent.click(screen.getByRole('option', { name: '馥植抖音店 · 抖音' }));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/shop-sku', { granularity: 'day' })).toBe(true));
    expect(shopPicker).toHaveValue('SHOP-DY');
    expect(screen.queryByText('正在查看所选店铺')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 486/ })).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual(['SHOP-DY']);

    fireEvent.click(screen.getByRole('option', { name: '馥植京东店 · 京东' }));
    await waitFor(() => expect(shopPicker).toHaveValue('SHOP-DY,SHOP-JD'));
    expect(screen.queryByText('同一时间柱按店铺分色')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '店铺图例（2）' }));
    expect(screen.getByLabelText('店铺销量占比图例')).toHaveTextContent('馥植抖音店 · 抖音');
    expect(screen.getByLabelText('店铺销量占比图例')).toHaveTextContent('馥植京东店 · 京东');
    expect(screen.getByRole('img', { name: /店铺分色为馥植抖音店 · 抖音、馥植京东店 · 京东/ })).toHaveAttribute('data-dimension', 'shop-sku');
    expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 786/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 786/ }));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/shop-sku', { granularity: 'day', salesUnitId: 'SU-YM' })).toBe(true));
    expect(hasRequest(calls, '/outbound-dashboard/shop-sku', { granularity: 'total', salesUnitId: 'SU-YM' })).toBe(true);
    expect(screen.getByRole('img', { name: /内的SKU-YM-BOX · 山药米饮箱装的销量/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '产品' }));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/shop-product', { granularity: 'day' })).toBe(true));
    expect(screen.getByRole('heading', { name: '产品销量排行' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /山药米饮 YM-001，销量 1,286/ })).toBeInTheDocument();
  });

  it('uses the shop share legend as a direct filter and restores all shops on a second click', async () => {
    installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);

    fireEvent.click(await screen.findByRole('button', { name: '店铺图例（2）' }));
    const allShopsEntry = await screen.findByRole('button', { name: /馥植抖音店 · 抖音，销量 486 件，占比 61\.8%，点击只看该店铺/ });
    fireEvent.click(allShopsEntry);
    const shopPicker = screen.getByRole('combobox', { name: '趋势对比店铺' });
    await waitFor(() => expect(shopPicker).toHaveValue('SHOP-DY'));
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual(['SHOP-DY']);

    fireEvent.click(await screen.findByRole('button', { name: '店铺图例（1）' }));
    fireEvent.click(await screen.findByRole('button', { name: /馥植抖音店 · 抖音，销量 486 件，占比 100\.0%，点击恢复全部店铺/ }));
    await waitFor(() => expect(shopPicker).toHaveValue(''));
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual([]);
  });

  it('restores explicit shop selections from the URL', async () => {
    window.history.pushState({}, '', '/sales/volume?analysisShopId=SHOP-DY&analysisShopId=SHOP-JD');
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    const shopPicker = await screen.findByRole('combobox', { name: '趋势对比店铺' });
    await waitFor(() => expect(shopPicker).toHaveValue('SHOP-DY,SHOP-JD'));
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual(['SHOP-DY', 'SHOP-JD']);
    expect(hasRequest(calls, '/outbound-dashboard/shop-sku', { granularity: 'day' })).toBe(true);
    expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 786/ })).toHaveAccessibleName(/销售金额 ¥368,520\.00/);
  });

  it('migrates the legacy shop trend URL to the available shop comparison selection', async () => {
    window.history.pushState({}, '', '/sales/volume?tab=shop-sku');
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    const shopPicker = await screen.findByRole('combobox', { name: '趋势对比店铺' });
    await waitFor(() => expect(shopPicker).toHaveValue('SHOP-DY,SHOP-JD'));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/shop-sku', { granularity: 'day' })).toBe(true));
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual(['SHOP-DY', 'SHOP-JD']);
    expect(new URLSearchParams(window.location.search).has('tab')).toBe(false);
  });

  it('makes the chart shop picker override the page-level single-shop filter', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '货品销量排行' });

    chooseSelectOption('店铺', '馥植抖音店 · 抖音');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('shopId')).toBe('SHOP-DY'));

    const shopPicker = screen.getByRole('combobox', { name: '趋势对比店铺' });
    fireEvent.click(shopPicker);
    fireEvent.click(screen.getByRole('option', { name: '馥植京东店 · 京东' }));

    await waitFor(() => expect(new URLSearchParams(window.location.search).get('shopId')).toBeNull());
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual(['SHOP-JD']);
    expect(screen.getByRole('combobox', { name: '店铺' })).toHaveValue('');
    expect(calls.some((request) => {
      const url = new URL(request.url, window.location.origin);
      return url.pathname.endsWith('/outbound-dashboard/shop-sku')
        && url.searchParams.get('granularity') === 'day'
        && !url.searchParams.has('shopId');
    })).toBe(true);
    expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 300/ })).toBeInTheDocument();
  });

  it('renders sales amount as bars when the amount trend metric is selected', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    await screen.findAllByText('¥368,520.00');
    const trendPanel = screen.getByRole('heading', { name: '销售趋势' }).closest('section')!;
    const amountMetric = within(trendPanel).getByRole('button', { name: '销售金额' });
    expect(within(trendPanel).queryByRole('button', { name: '全部' })).not.toBeInTheDocument();
    fireEvent.click(amountMetric);
    expect(amountMetric).toHaveAttribute('aria-pressed', 'true');

    const trendChart = screen.getByRole('img', { name: '全部货品的销售金额时间趋势图' });
    expect(trendChart).toHaveAttribute('data-amount-series', 'bar');
  });

  it('reuses the free combination in aggregate details without showing product amount', async () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['inventory.view', 'sales.view']);
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '销售趋势' });

    fireEvent.click(screen.getByRole('tab', { name: '维度统计' }));
    expect(await screen.findByRole('heading', { name: '组合明细' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '产品' }));
    expect(await screen.findByText('YM-001')).toBeInTheDocument();
    expect(screen.queryByText('关联销售额')).not.toBeInTheDocument();
    expect(screen.getByText('产品出库量口径')).toBeInTheDocument();
    expect(screen.getByText(/不展示产品金额/)).toBeInTheDocument();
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

  it('shows every row in a duplicate group inline and saves the group as independent without opening a drawer', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view', 'outbound.import']);
    const calls = installOutboundDashboardFetch({ salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 1 }, false, 3);
    render(<OutboundDashboardPage />);

    expect(await screen.findByText('部分金额未计入')).toBeInTheDocument();
    expect(screen.getByText(/1 条记录需要确认金额归属或是否重复/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看并处理' }));
    expect(await screen.findByRole('heading', { name: '逐行明细' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '出库记录详情' })).not.toBeInTheDocument();
    expect(screen.getByText('1 组待确认')).toBeInTheDocument();
    expect(screen.getByText(/共 3 条原始记录/)).toBeInTheDocument();
    expect(screen.getByText(/订单号和快递单号相同不代表记录重复/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部作为 3 条独立数据' })).toHaveAttribute('aria-pressed', 'true');
    expect(calls.some((call) => {
      const url = new URL(call.url);
      return url.pathname.endsWith('/outbound-dashboard/lines') && url.searchParams.get('allIssues') === 'true';
    })).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '保存全部处理结果' }));
    const confirm = screen.getByRole('dialog', { name: '保存全部处理结果？' });
    fireEvent.click(within(confirm).getByRole('button', { name: '确认并保存全部' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST'
      && call.url.includes('/outbound-dashboard/duplicate-issues/AMT-1/resolve')
      && call.body === JSON.stringify({ decision: 'independent' }))).toBe(true));
    expect(calls.filter((call) => call.method === 'POST' && call.url.includes('/duplicate-issues/AMT-1/resolve'))).toHaveLength(1);
    expect(new URLSearchParams(window.location.search).get('amountIssue')).toBe('any');
    expect(await screen.findByText('没有待处理金额记录')).toBeInTheDocument();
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

  it('shows multiple groups together and saves mixed inline decisions in one action', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view', 'outbound.import']);
    const calls = installOutboundDashboardFetch({ salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 2 }, true);
    render(<OutboundDashboardPage />);

    fireEvent.click(await screen.findByRole('button', { name: '查看并处理' }));
    expect(await screen.findByText('2 组待确认')).toBeInTheDocument();
    expect(screen.getByText(/共 4 条原始记录/)).toBeInTheDocument();
    expect(screen.getByText(/ORDER-1001 · EXP-1001/)).toBeInTheDocument();
    expect(screen.getByText(/ORDER-2002 · EXP-2002/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '全部作为 2 条独立数据' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: '确认重复并合并' })[0]!);
    chooseSelectOption('第 1 组合并时保留的记录', '记录 1 · 6月润佳出库.xlsx · 数量 1');
    fireEvent.click(screen.getByRole('button', { name: '保存全部处理结果' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '保存全部处理结果？' })).getByRole('button', { name: '确认并保存全部' }));

    await waitFor(() => expect(calls.filter((call) => call.method === 'POST' && call.url.includes('/outbound-dashboard/duplicate-issues/')).length).toBe(2));
    expect(await screen.findByText('没有待处理金额记录')).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get('amountIssue')).toBe('any');
    expect(calls.some((call) => call.body === JSON.stringify({ decision: 'merge', canonicalLineId: 'OBL-0' }))).toBe(true);
    expect(calls.filter((call) => call.body === JSON.stringify({ decision: 'independent' }))).toHaveLength(1);
  });

  it('keeps later bounded issue batches reachable through pagination', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view', 'outbound.import']);
    const calls = installOutboundDashboardFetch({ salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 1 }, false, 2, '', 105);
    render(<OutboundDashboardPage />);

    fireEvent.click(await screen.findByRole('button', { name: '查看并处理' }));
    expect(await screen.findByText('待处理记录已分页加载')).toBeInTheDocument();
    expect(screen.getByText('第 1 / 2 页')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));

    await waitFor(() => expect(calls.some((call) => {
      const url = new URL(call.url);
      return url.pathname.endsWith('/outbound-dashboard/lines') && url.searchParams.get('page') === '2' && url.searchParams.get('allIssues') === 'true';
    })).toBe(true));
  });

  it('keeps duplicate decisions read-only when the user lacks an import permission', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view']);
    const calls = installOutboundDashboardFetch({ salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 1 });
    render(<OutboundDashboardPage />);

    fireEvent.click(await screen.findByRole('button', { name: '查看并处理' }));
    expect(await screen.findByText('当前角色只能查看')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存全部处理结果' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '全部作为 2 条独立数据' })).toBeDisabled();
    expect(calls.some((call) => call.method === 'POST' && call.url.includes('/duplicate-issues/'))).toBe(false);
  });

  it('removes successful groups, preserves a failed draft, and retries it on the same page', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view', 'outbound.import']);
    const calls = installOutboundDashboardFetch({ salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 2 }, true, 2, 'AMT-2');
    render(<OutboundDashboardPage />);

    fireEvent.click(await screen.findByRole('button', { name: '查看并处理' }));
    expect(await screen.findByText('2 组待确认')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '确认重复并合并' })[1]!);
    chooseSelectOption('第 2 组合并时保留的记录', '记录 1 · 6月润佳出库.xlsx · 数量 1');
    fireEvent.click(screen.getByRole('button', { name: '保存全部处理结果' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '保存全部处理结果？' })).getByRole('button', { name: '确认并保存全部' }));

    expect(await screen.findByText('1 组保存失败；已成功的组会从清单移除，请核对剩余项目后重试。')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/ORDER-1001 · EXP-1001/)).not.toBeInTheDocument());
    expect(screen.getByText(/ORDER-2002 · EXP-2002/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认重复并合并' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: '第 1 组合并时保留的记录' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '保存全部处理结果' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '保存全部处理结果？' })).getByRole('button', { name: '确认并保存全部' }));
    expect(await screen.findByText('没有待处理金额记录')).toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'POST' && call.url.includes('/duplicate-issues/AMT-2/resolve'))).toHaveLength(2);
  });

});
