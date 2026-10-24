import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { notification, TablePreferenceProvider, type TablePreferenceAdapter } from '../../design-system';
import type { ChartTheme, EChartProps } from '../../design-system/components/EChart/types';
import { setRuntimePermissions, setRuntimeUser } from '../../lib/permission';
import { OutboundDashboardPage } from './OutboundDashboardPage';
import { SHOP_SERIES_COLOR_COUNT, assignShopSeriesColorIndices, initialMonthZoomStart, shouldShowShopPointLabels, trendValueLabelLayout, weekendDayLabel } from './salesTrendPresentation';

type FetchCall = { body?: string; method: string; url: string };
const originalFetch = globalThis.fetch;
const chartCapture = vi.hoisted(() => ({ axisPointerUpdate: undefined as EChartProps['onAxisPointerUpdate'] | undefined, globalOut: undefined as EChartProps['onGlobalOut'] | undefined, highlightedSeriesName: undefined as EChartProps['highlightedSeriesName'] | undefined, mouseOut: undefined as EChartProps['onMouseOut'] | undefined, mouseOver: undefined as EChartProps['onMouseOver'] | undefined, option: undefined as EChartProps['option'] | undefined }));

vi.mock('@ds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../design-system')>();
  return {
    ...actual,
    EChart: (props: EChartProps) => {
      if (props.ariaLabel.includes('时间趋势图')) {
      chartCapture.axisPointerUpdate = props.onAxisPointerUpdate;
      chartCapture.globalOut = props.onGlobalOut;
      chartCapture.highlightedSeriesName = props.highlightedSeriesName;
      chartCapture.mouseOut = props.onMouseOut;
      chartCapture.mouseOver = props.onMouseOver;
      chartCapture.option = props.option;
      }
      const OriginalEChart = actual.EChart;
      return <OriginalEChart {...props} />;
    }
  };
});

const chartTheme: ChartTheme = {
  accent: '#0891b2', axis: '#c8d8e5', background: '#fff', border: '#ddd', brand: '#173b63', categorical: ['#0072B2', '#D55E00'],
  fontFamily: 'sans-serif', gridline: '#e8f0f6', numericFontFamily: 'monospace', palette: ['#1', '#2', '#3', '#4', '#5', '#6', '#1f6f50'],
  surface: '#fff', text: '#1c232b', textMuted: '#5c626a', textSubtle: '#7a8188', tooltipBorder: '#b8d2e3', tooltipShadow: 'rgba(23, 109, 148, 0.16)', tooltipText: '#111'
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status });
}

function installOutboundDashboardFetch(summaryOverride: Record<string, unknown> = {}, includeSecondTrendPeriod = false, extraGoodsCount = 9) {
  const calls: FetchCall[] = [];
  const amountSummary = { salesAmountCents: 36852000, amountMissingRows: 0, amountIdentityConflict: 0 };
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const parsed = new URL(url, window.location.origin);
    const granularity = parsed.searchParams.get('granularity');
    const period = granularity === 'week'
      ? { start: '2026-06-29', end: '2026-07-05' }
      : granularity === 'month'
        ? { start: '2026-07-01', end: '2026-07-31' }
        : { start: '2026-07-01', end: '2026-07-01' };
    calls.push({ body: typeof init?.body === 'string' ? init.body : undefined, method: init?.method ?? 'GET', url });

    if (parsed.pathname.includes('/geo/chn-level-')) {
      return jsonResponse({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { gb: '156440000', full_name: '广东省' }, geometry: { type: 'Polygon', coordinates: [[[110, 20], [116, 20], [116, 25], [110, 25], [110, 20]]] } }] });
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
    if (parsed.pathname.endsWith('/outbound-import/pending')) {
      return jsonResponse({ data: { batches: [], total: 0 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/summary')) {
      return jsonResponse({ data: {
        totalQuantity: 1286, goodsCount: 8, shopsCount: 3, warehousesCount: 2,
        latestOutboundDate: '2026-07-06', latestConfirmedAt: '2026-07-07T08:30:00.000Z', latestConfirmedBy: '王钧宇',
        ...summaryOverride
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/regions')) {
      return jsonResponse({ data: {
        datasetVersion: 'cn-division-2026.0.0+hmt-2024', level: parsed.searchParams.get('level') ?? 'province',
        groups: [
          { code: '44', name: '广东省', quantity: 886, recordCount: 90, orderCount: 90, rowCount: 90, matchRate: 1, salesAmountCents: 26852000 },
          { code: '__unknown__', name: '待识别省份', quantity: 400, recordCount: 10, orderCount: 10, rowCount: 10, matchRate: 0, salesAmountCents: 10000000 }
        ],
        summary: { quantity: 1286, recordCount: 100, orderCount: 100, recognizedRows: 90, unknownRows: 10, salesAmountCents: 36852000 }
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/region-corrections')) {
      return jsonResponse({ data: [{
        lineId: 'OBL-REGION-1', batchId: 'OBI-REGION-1', sourceFilename: '7月出库.xlsx',
        warehouseId: 'WH-RJ', warehouseName: '安徽滁州润佳仓', shopId: 'SHOP-DY', shopName: '馥植抖音店',
        sourceSkuCode: 'SKU-YM-BOX', sourceProductName: '山药米饮箱装', quantity: 1, outboundDate: '2026-07-02',
        orderNo: 'ORDER-REGION-1', expressNo: 'EXP-REGION-1', status: 'ambiguous', reason: '省级名称存在多个候选', region: null
      }] });
    }
    if (parsed.pathname.endsWith('/sales-regions/options')) {
      const level = parsed.searchParams.get('level');
      return jsonResponse({ data: level === 'province'
        ? [{ code: '44', name: '广东省' }]
        : level === 'city'
          ? [{ code: '4403', name: '深圳市' }]
          : [{ code: '440305', name: '南山区' }] });
    }
    if (parsed.pathname.includes('/outbound-dashboard/region-corrections/') && (init?.method ?? 'GET') === 'PATCH') {
      return jsonResponse({ data: { lineId: 'OBL-REGION-1', reason: '按出库记录确认', region: { provinceCode: '44', provinceName: '广东省', cityCode: '4403', cityName: '深圳市', districtCode: '440305', districtName: '南山区' } } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/remark-options') && (init?.method ?? 'GET') === 'GET') {
      return jsonResponse({ data: [{ id: 'ORO-DAMAGED', label: '破损', createdBy: '管理员', createdAt: '2026-07-01T00:00:00.000Z', updatedAt: '2026-07-01T00:00:00.000Z' }] });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/remark-options') && (init?.method ?? 'GET') === 'POST') {
      const label = JSON.parse(typeof init?.body === 'string' ? init.body : '{}').label;
      return jsonResponse({ data: { id: 'ORO-NEW', label, createdBy: '管理员', createdAt: '2026-07-07T00:00:00.000Z', updatedAt: '2026-07-07T00:00:00.000Z' } });
    }
    if (parsed.pathname.includes('/outbound-dashboard/lines/') && parsed.pathname.endsWith('/remark') && (init?.method ?? 'GET') === 'PATCH') {
      const optionId = JSON.parse(typeof init?.body === 'string' ? init.body : '{}').optionId;
      return jsonResponse({ data: { lineId: 'OBL-1', remarkOptionId: optionId || null, remarkLabel: optionId === 'ORO-DAMAGED' ? '破损' : optionId === 'ORO-NEW' ? '退货' : null, remarkUpdatedBy: '管理员' } });
    }
    if (parsed.pathname.endsWith('/sales-data-workspace/amounts')) {
      return jsonResponse({ data: {
        summary: amountSummary,
        trend: [{ periodStart: period.start, periodEnd: period.end, salesAmountCents: 36852000 }],
        dimensions: {
          warehouses: [{ id: 'WH-RJ', name: '安徽滁州润佳仓', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          shops: [
            { id: 'SHOP-DY', name: '馥植抖音店', periodStart: '2026-07-01', salesAmountCents: 26852000 },
            { id: 'SHOP-JD', name: '馥植京东店', periodStart: '2026-07-01', salesAmountCents: 10000000 }
          ],
          salesUnits: [{ id: 'SU-YM', name: '山药米饮箱装', periodStart: '2026-07-01', salesAmountCents: 36852000 }],
          products: [{ id: 'P-YM', code: 'YM-001', name: '山药米饮', periodStart: '2026-07-01', salesAmountCents: 36852000, salesAmountMode: 'associated' }],
          shopSalesUnits: [
            { id: 'SHOP-DY\u001eSU-YM', name: '山药米饮箱装', periodStart: period.start, periodEnd: period.end, salesAmountCents: 26852000 },
            { id: 'SHOP-JD\u001eSU-YM', name: '山药米饮箱装', periodStart: period.start, periodEnd: period.end, salesAmountCents: 10000000 },
          ]
        }
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/lines')) {
      const baseRow = {
        id: 'OBL-1', batchId: 'OBI-1', sourceFilename: '6月润佳出库.xlsx', warehouseId: 'WH-RJ', warehouseName: '安徽滁州润佳仓',
        shopId: 'SHOP-DY', shopName: '馥植抖音店', shopPlatform: '抖音', salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装',
        sourceSkuCode: 'SKU-YM-BOX', sourceProductName: '山药米饮箱装', quantity: 1, outboundDate: '2026-07-02', paidDate: '2026-07-01',
        sourceDocumentNo: 'CK-1001', orderNo: 'ORDER-1001', sourceSubOrderNo: 'SUB-1001', expressNo: 'EXP-1001', amountCents: 19900,
        amountStatus: 'included'
      };
      const candidateRows = [baseRow];
      const search = parsed.searchParams.get('search')?.toLocaleLowerCase();
      const searchTerms = search?.split(/\s+/).filter(Boolean) ?? [];
      const searchedRows = search ? candidateRows.filter((row) => searchTerms.every((term) => [row.sourceDocumentNo, row.orderNo, row.sourceSubOrderNo, row.expressNo, row.sourceSkuCode].some((value) => value.toLocaleLowerCase().includes(term)))) : candidateRows;
      const rows = parsed.searchParams.get('amountIssue') ? [] : searchedRows;
      return jsonResponse({ data: rows, meta: { total: rows.length, page: Number(parsed.searchParams.get('page') ?? 1), pageSize: 50 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/warehouse')) {
      return jsonResponse({ data: [{ warehouseId: 'WH-RJ', warehouseName: '安徽滁州润佳仓', quantity: 1286 }], meta: { total: 1 } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/shop-sku')) {
      const rows = [{
        periodStart: granularity === 'total' ? undefined : period.start, periodEnd: granularity === 'total' ? undefined : period.end, shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 486
      }, {
        periodStart: granularity === 'total' ? undefined : period.start, periodEnd: granularity === 'total' ? undefined : period.end, shopId: 'SHOP-JD', shop: '馥植京东店', platform: '京东',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 300
      }, ...(granularity === 'total' ? [] : [{
        periodStart: period.start, periodEnd: period.end, shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音',
        salesUnitId: 'SU-EXTRA-1', salesUnitCode: 'SKU-EXTRA-01', salesUnitName: '补充货品 1', quantity: 90
      }, ...(includeSecondTrendPeriod ? [{
        periodStart: '2026-07-02', periodEnd: '2026-07-02', shopId: 'SHOP-DY', shop: '馥植抖音店', platform: '抖音',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 88
      }] : [])])];
      return jsonResponse({ data: rows, meta: { total: rows.length } });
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
      const primary = {
        periodStart: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-06-30',
        periodEnd: parsed.searchParams.get('granularity') === 'total' ? undefined : '2026-07-06',
        salesUnitId: 'SU-YM', salesUnitCode: 'SKU-YM-BOX', salesUnitName: '山药米饮箱装', quantity: 1286
      };
      const extraRankingRows = parsed.searchParams.get('granularity') === 'total' && !parsed.searchParams.has('salesUnitId')
        ? Array.from({ length: extraGoodsCount }, (_, index) => ({ salesUnitId: `SU-EXTRA-${index + 1}`, salesUnitCode: `SKU-EXTRA-${String(index + 1).padStart(2, '0')}`, salesUnitName: `补充货品 ${index + 1}`, quantity: 90 - index }))
        : [];
      return jsonResponse({ data: [primary, ...extraRankingRows], meta: { total: 1 + extraRankingRows.length } });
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
    if (parsed.pathname.endsWith('/master-data-corrections/goods')) {
      return jsonResponse({ data: [] });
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
  it('keeps each shop on a distinct stable theme color when result ordering changes', () => {
    const shopIds = ['SHOP-1', 'SHOP-12', 'SHOP-2', 'SHOP-11', 'SHOP-24'];
    const initial = Object.fromEntries(assignShopSeriesColorIndices(shopIds));
    const reordered = Object.fromEntries(assignShopSeriesColorIndices([...shopIds].reverse()));
    const withHistoricalResult = Object.fromEntries(assignShopSeriesColorIndices(shopIds, ['ARCHIVED-10']));

    expect(reordered).toEqual(initial);
    expect(Object.fromEntries(shopIds.map((id) => [id, withHistoricalResult[id]]))).toEqual(initial);
    expect(new Set(Object.values(initial)).size).toBe(shopIds.length);
    expect(Object.values(initial).every((index) => index >= 0 && index < SHOP_SERIES_COLOR_COUNT)).toBe(true);
  });

  it('classifies weekends by the calendar date without timezone shifts or invalid date normalization', () => {
    expect(weekendDayLabel('2026-07-03')).toBe('');
    expect(weekendDayLabel('2026-07-04')).toBe('周六');
    expect(weekendDayLabel('2026-07-05')).toBe('周日');
    expect(weekendDayLabel('2026-07-06')).toBe('');
    expect(weekendDayLabel('2023-12-31')).toBe('周日');
    expect(weekendDayLabel('2024-01-01')).toBe('');
    expect(weekendDayLabel('2026-02-30')).toBe('');
    expect(weekendDayLabel('total')).toBe('');
  });

  it('keeps dense shop comparisons readable by leaving per-shop values to the complete tooltip', () => {
    expect(shouldShowShopPointLabels(2, 18)).toBe(true);
    expect(shouldShowShopPointLabels(3, 18)).toBe(false);
    expect(shouldShowShopPointLabels(2, 31)).toBe(false);
    expect(shouldShowShopPointLabels(8, 31)).toBe(false);
  });

  it('defaults the timeline viewport to the latest month at every supported aggregation density', () => {
    expect(initialMonthZoomStart('day', 31)).toBe(0);
    expect(initialMonthZoomStart('day', 62)).toBe(50);
    expect(initialMonthZoomStart('week', 10)).toBe(50);
    expect(initialMonthZoomStart('biweek', 6)).toBeCloseTo(66.67, 1);
    expect(initialMonthZoomStart('month', 12)).toBeCloseTo(91.67, 1);
  });

  it('uses measured slots to rotate or consistently defer long trend value labels', () => {
    expect(trendValueLabelLayout(320, 12, 0, 9)).toMatchObject({ categoryLabelRotation: 45, gridBottom: 92, gridTop: 93, showValueLabels: true, valueLabelRotation: -90 });
    expect(trendValueLabelLayout(375, 12, 0, 9)).toMatchObject({ categoryLabelRotation: 45, gridBottom: 92, gridTop: 93, showValueLabels: true, valueLabelRotation: -90 });
    expect(trendValueLabelLayout(320, 31, 0, 9)).toMatchObject({ showValueLabels: false, valueLabelRotation: 0 });
    expect(trendValueLabelLayout(1200, 12, 0, 9)).toMatchObject({ categoryLabelRotation: 0, gridBottom: 68, gridTop: 30, showValueLabels: true, valueLabelRotation: 0 });
  });

  it('keeps the merged analysis controls readable across panel widths without native scrolling', () => {
    const css = readFileSync('src/features/inventory/OutboundPages.css', 'utf8');

    expect(css).toContain('.sales-volume__analysis-controls');
    expect(css).toMatch(/\.sales-volume__analysis-controls\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(css).toMatch(/\.sales-volume__trend-filter-field\s+\.ds-segmented-control__item\s*\{[^}]*white-space:\s*nowrap/);
    expect(css).not.toContain('grid-template-columns: repeat(6, minmax(max-content, 1fr));');
    expect(css).not.toMatch(/\.sales-volume__granularity-control\s*\{[^}]*overflow-x\s*:/);
    expect(css).toMatch(/\.sales-volume__trend-panel\s*\{[^}]*align-content:\s*start/);
    expect(css).toMatch(/\.sales-volume__chart\s*\{[^}]*height:\s*auto/);
  });

  it('uses the shared ECharts renderer instead of legacy chart components', () => {
    const source = readFileSync('src/features/inventory/OutboundDashboardPage.tsx', 'utf8');

    expect(source).toContain("'data-chart-engine': 'echarts'");
    expect(source).not.toContain("from 'recharts'");
  });

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-07-07T00:00:00Z'));
    window.history.pushState({}, '', '/sales/volume');
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['inventory.view']);
    chartCapture.option = undefined;
    chartCapture.axisPointerUpdate = undefined;
    chartCapture.globalOut = undefined;
    chartCapture.highlightedSeriesName = undefined;
    chartCapture.mouseOut = undefined;
    chartCapture.mouseOver = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    setRuntimePermissions([]);
    setRuntimeUser(undefined);
    globalThis.fetch = originalFetch;
  });


  it('limits rankings to ten, preserves hidden selections and expands all remaining goods', async () => {
    installOutboundDashboardFetch({}, false, 12);
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);
    const ranking = await screen.findByRole('group', { name: '货品销售金额排行，同时作为销售趋势多选筛选器' });
    expect(within(ranking).getAllByRole('button')).toHaveLength(10);
    const expand = screen.getByRole('button', { name: '展开其余 3 项' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(expand);
    expect(within(ranking).getAllByRole('button')).toHaveLength(13);
    const last = within(ranking).getByRole('button', { name: /SKU-EXTRA-12/ });
    fireEvent.click(last);
    expect(last).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '收起至前 10 项' }));
    expect(within(ranking).getAllByRole('button')).toHaveLength(10);
    expect(new URLSearchParams(window.location.search).getAll('analysisEntityId')).toContain('SU-EXTRA-12');
    fireEvent.click(screen.getByRole('button', { name: '展开其余 3 项（含 1 项已选）' }));
    expect(within(ranking).getByRole('button', { name: /SKU-EXTRA-12/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '清除已选（1）' }));
    expect(within(ranking).getByRole('button', { name: /SKU-EXTRA-12/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('gates the workspace without calling APIs', () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions([]);
    render(<OutboundDashboardPage />);
    expect(screen.getByText('当前角色不能查看销售数据')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('keeps legacy sales viewers authorized for the unified workspace', async () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);
    expect(await screen.findByRole('heading', { name: '销售数据' })).toBeInTheDocument();
    expect((await screen.findAllByText('1,286')).length).toBeGreaterThan(0);
    expect(await screen.findByLabelText('¥368,520.00')).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: '销售数据汇总' });
    expect(within(summary).getByText('本期出库金额').nextElementSibling).toHaveTextContent('¥368,520');
    expect(within(summary).getByLabelText('¥368,520.00')).toBeInTheDocument();
    expect(within(summary).getByText('日均出库金额').nextElementSibling).toHaveTextContent('¥61,420');
    expect(within(summary).getByLabelText('¥61,420.00')).toBeInTheDocument();
    expect(within(summary).getByText('最近已入库出库日 2026-07-06')).toBeInTheDocument();
    expect(within(summary).getByText('6 个自然日')).toHaveClass('sales-volume__day-count');
    expect(within(summary).queryByText(/统计至/)).not.toBeInTheDocument();
    expect(within(summary).queryByText('日均销量')).not.toBeInTheDocument();
    expect(within(summary).getByText('1,286').closest('strong')).toHaveTextContent('1,286件');
    expect(within(summary).getByText('件')).toHaveClass('sales-volume__summary-unit');
    expect(within(summary).queryByText('仓库数')).not.toBeInTheDocument();
    expect(within(summary).queryByText(/最近确认/)).not.toBeInTheDocument();
    expect(within(summary).queryByText('最近导入')).not.toBeInTheDocument();
    expect(within(summary).queryByText('数据截至')).not.toBeInTheDocument();
    expect(within(summary).getByText('26/07/07 16:30，王钧宇')).toBeInTheDocument();
    expect(within(summary).queryByText(/已更新至|最后更新时间|更新人/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '地域分析' }));
    expect(await screen.findByRole('heading', { name: '全国地域分布' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开地域修正' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/outbound-dashboard/region-corrections'))).toBe(false);
  });

  it('presents an amount-first executive summary for management viewers', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    const summary = await screen.findByRole('region', { name: '销售数据汇总' });
    expect(summary.textContent).toMatch(/本期出库金额.*¥368,520.*本期销量（出库量）.*1,286.*日均出库金额.*¥61,420.*最近已入库出库日 2026-07-06/s);
    expect(within(summary).queryByText('按已确认出库记录统计')).not.toBeInTheDocument();
    expect(within(summary).queryByText('动销货品')).not.toBeInTheDocument();
    expect(within(summary).queryByText('活跃店铺')).not.toBeInTheDocument();
    const executive = screen.getByRole('region', { name: '本期经营摘要' });
    const filters = screen.getByRole('region', { name: '销售数据筛选' });
    expect(summary).toContainElement(executive);
    expect(summary.compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(executive).getAllByText('本期出库金额')).toHaveLength(1);
    expect(within(executive).getByRole('heading', { name: '经营贡献' })).toBeInTheDocument();
    expect(within(executive).queryByText('把当前筛选范围内最值得管理层关注的贡献与风险集中呈现。')).not.toBeInTheDocument();
    expect(within(executive).queryByText('按销售金额判断')).not.toBeInTheDocument();
    expect(executive.textContent).toMatch(/领先店铺.*馥植抖音店.*贡献 72\.9%/s);
    expect(executive.textContent).toMatch(/主力货品.*SKU-YM-BOX.*贡献 100\.0%/s);
    expect(executive.textContent).toMatch(/已入库金额状态.*已入库金额已计入，货品待拆分/s);
    expect(within(executive).queryByText(/9 个货品的金额/)).not.toBeInTheDocument();
    fireEvent.mouseEnter(within(executive).getByRole('button', { name: '已入库金额状态' }));
    expect(screen.getByText('当前筛选范围的已入库金额已计入总额；9 个货品的金额记录在包裹上，暂无法按货品拆分').closest('[role="tooltip"]')).toBeInTheDocument();
    fireEvent.mouseLeave(within(executive).getByRole('button', { name: '已入库金额状态' }));
    expect(screen.getByRole('heading', { name: '货品销售金额排行' })).toBeInTheDocument();
    expect(screen.getByText(/^点击货品可多选；销售趋势只显示已选货品，未选择时显示全部。/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /SKU-EXTRA-01.*金额按包裹记录/ })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '货品销售金额排行，同时作为销售趋势多选筛选器' })).getAllByRole('button')).toHaveLength(10);
    fireEvent.click(screen.getByRole('button', { name: /SKU-EXTRA-01.*金额按包裹记录/ }));
    expect(screen.getByRole('button', { name: '货品销量' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('该货品的金额按包裹记录，无法可靠拆分；已切换到销量趋势。')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /SKU-EXTRA-01（补充货品 1）的销量时间趋势图/ })).toBeInTheDocument();

  });

  it('does not mistake the selected period end for an update date when no outbound data exists', async () => {
    installOutboundDashboardFetch({ totalQuantity: 0, latestOutboundDate: '', latestConfirmedAt: '', latestConfirmedBy: '' });
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    const summary = await screen.findByRole('region', { name: '销售数据汇总' });
    expect(within(summary).getAllByText('暂无数据').length).toBeGreaterThan(0);
    expect(within(summary).queryByText(/数据至|个自然日/)).not.toBeInTheDocument();
    expect(within(summary).queryByText(/尚无更新|更新人/)).not.toBeInTheDocument();
  });

  it('keeps the page structure stable while the first dashboard request is pending', () => {
    globalThis.fetch = (() => new Promise<Response>(() => {})) as typeof fetch;
    render(<OutboundDashboardPage />);

    expect(screen.getByRole('heading', { name: '销售数据' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '概览' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '地域分析' })).toBeInTheDocument();
    expect(screen.getByText('正在加载销售数据')).toBeInTheDocument();
  });

  it('does not show a permission error while an authorized amount request is still pending', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    const fetchDashboard = globalThis.fetch;
    globalThis.fetch = ((input, init) => {
      if (String(input).includes('/sales-data-workspace/amounts')) return new Promise<Response>(() => {});
      return fetchDashboard(input, init);
    }) as typeof fetch;

    render(<OutboundDashboardPage />);

    const summary = await screen.findByRole('region', { name: '销售数据汇总' });
    expect(within(summary).queryAllByText('权限受限')).toHaveLength(0);
    expect(within(summary).getAllByLabelText('金额加载中')).toHaveLength(2);
  });

  it('renders explicitly selected quantity analysis before a slower amount calculation finishes', async () => {
    window.history.replaceState({}, '', '/sales/volume?trendMetric=quantity');
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    const installedFetch = globalThis.fetch;
    globalThis.fetch = ((input, init) => {
      if (String(input).includes('/sales-data-workspace/amounts')) return new Promise<Response>(() => {});
      return installedFetch(input, init);
    }) as typeof fetch;

    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('img', { name: /全部货品的销量时间趋势图/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '货品销量排行' })).toBeInTheDocument();
    expect(screen.getByText('销售金额计算中…')).toBeInTheDocument();
  });

  it('keeps amount analysis selected during initial loading and a reporting range refresh', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    const installedFetch = globalThis.fetch;
    let releaseAmounts!: () => void;
    let amountGate = new Promise<void>((resolve) => { releaseAmounts = resolve; });
    globalThis.fetch = (async (input, init) => {
      if (String(input).includes('/sales-data-workspace/amounts')) await amountGate;
      return installedFetch(input, init);
    }) as typeof fetch;
    render(<OutboundDashboardPage />);

    const expectPendingAmount = () => {
      expect(screen.getByRole('button', { name: '货品销售金额' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('heading', { name: '货品销售金额排行' })).toBeInTheDocument();
      expect(screen.getByText('正在加载销售趋势')).toBeInTheDocument();
      expect(screen.getByText('正在加载销售金额排行')).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: /时间趋势图/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: '货品销量排行' })).not.toBeInTheDocument();
      expect(screen.queryByText(/个货品的金额按包裹记录/)).not.toBeInTheDocument();
    };
    await screen.findByText('销售金额计算中…');
    expectPendingAmount();
    await act(async () => { releaseAmounts(); });
    await screen.findByRole('img', { name: /全部货品的销售金额时间趋势图/ });

    amountGate = new Promise<void>((resolve) => { releaseAmounts = resolve; });
    chooseSelectOption('仓库', '安徽滁州润佳仓');
    await screen.findByText('销售金额计算中…');
    expectPendingAmount();
    await act(async () => { releaseAmounts(); });
    await screen.findByRole('img', { name: /全部货品的销售金额时间趋势图/ });
    expect(screen.getByRole('heading', { name: '货品销售金额排行' })).toBeInTheDocument();
  });

  it('shows unavailable amount analysis after failure and recovers on refresh without displaying zero amounts', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    const installedFetch = globalThis.fetch;
    let failAmounts = true;
    globalThis.fetch = (async (input, init) => {
      if (failAmounts && String(input).includes('/sales-data-workspace/amounts')) return jsonResponse({ message: 'unavailable' }, 503);
      return installedFetch(input, init);
    }) as typeof fetch;
    render(<OutboundDashboardPage />);

    await screen.findByText('金额趋势暂不可用');
    expect(screen.getByText('金额排行暂不可用')).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: '销售数据汇总' });
    expect(within(summary).queryByLabelText('金额加载中')).not.toBeInTheDocument();
    expect(within(summary).getAllByLabelText('金额暂不可用')).toHaveLength(2);
    expect(summary).not.toHaveTextContent('¥0');
    expect(screen.getByRole('button', { name: '货品销售金额' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('img', { name: /时间趋势图/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /排行，同时作为/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '货品销量' }));
    await screen.findByRole('img', { name: /全部货品的销量时间趋势图/ });
    fireEvent.click(screen.getByRole('button', { name: '货品销售金额' }));
    expect(screen.getByText('金额趋势暂不可用')).toBeInTheDocument();

    failAmounts = false;
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    await screen.findByRole('img', { name: /全部货品的销售金额时间趋势图/ });
    expect(screen.queryByText('金额趋势暂不可用')).not.toBeInTheDocument();
  });

  it('highlights only weekend day columns in both chart forms without adding weekend values', async () => {
    installOutboundDashboardFetch();
    const installedFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      const response = await installedFetch(input, init);
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku') && url.searchParams.get('granularity') === 'day') {
        const payload = await response.json();
        return jsonResponse({ ...payload, data: ['2026-07-03', '2026-07-04', '2026-07-05', '2026-07-06'].flatMap((date) => payload.data.map((row: Record<string, unknown>) => ({ ...row, periodStart: date, periodEnd: date }))) });
      }
      return response;
    }) as typeof fetch;
    render(<OutboundDashboardPage />);
    await screen.findByRole('img', { name: /全部货品的销量时间趋势图/ });
    const readOption = () => (chartCapture.option as (theme: ChartTheme) => {
      series: Array<{ data: number[]; id?: string; markArea?: { data: unknown[]; silent: boolean }; tooltip?: { show: boolean } }>;
      xAxis: { axisLabel: { formatter: (value: string) => string }; axisTick: { interval: number } };
    })(chartTheme);
    const bar = readOption();
    const expectedAreas = [
      [{ name: '周六', xAxis: '2026-07-04' }, { xAxis: '2026-07-04' }],
      [{ name: '周日', xAxis: '2026-07-05' }, { xAxis: '2026-07-05' }]
    ];
    expect(bar.series.at(-1)?.markArea).toMatchObject({ data: expectedAreas, silent: true });
    expect(bar.xAxis.axisTick.interval).toBe(0);
    expect(bar.xAxis.axisLabel.formatter('2026-07-03')).toBe('2026-07-03');
    expect(bar.xAxis.axisLabel.formatter('2026-07-04')).toContain('周六');
    expect(bar.xAxis.axisLabel.formatter('2026-07-05')).toContain('周日');
    fireEvent.click(screen.getByRole('button', { name: '折线图' }));
    const line = readOption();
    expect(line.series.find((series) => series.id === 'weekend-background')).toMatchObject({ data: [], markArea: { data: expectedAreas, silent: true }, tooltip: { show: false } });
    expect(line.series.at(-1)?.data).toEqual(bar.series.at(-1)?.data);
    fireEvent.click(screen.getByRole('button', { name: '按月' }));
    await waitFor(() => expect(screen.getByRole('img', { name: /时间趋势图/ })).toHaveAttribute('data-granularity', 'month'));
    expect(readOption().series.every((series) => !series.markArea)).toBe(true);
  });

  it('separates the reporting range from display granularity and avoids a duplicate shop picker', async () => {
    installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '货品销量排行' });

    const workspaceControls = screen.getByRole('region', { name: '销售数据筛选' });
    expect(within(workspaceControls).getByRole('button', { name: /统计日期/ })).toBeInTheDocument();
    expect(within(workspaceControls).getByRole('group', { name: '时间单位' })).toBeInTheDocument();
    expect(within(workspaceControls).queryByRole('group', { name: '统计粒度' })).not.toBeInTheDocument();
    expect(within(workspaceControls).getByRole('combobox', { name: '店铺' })).toBeInTheDocument();
    expect(within(workspaceControls).queryByRole('combobox', { name: '趋势对比店铺' })).not.toBeInTheDocument();

    chooseSelectOption('仓库', '安徽滁州润佳仓');
    expect(screen.getByRole('button', { name: '恢复本月默认' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '清空筛选' })).not.toBeInTheDocument();
  });

  it('does not issue the same day-level amount request twice on initial load', async () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);
    await screen.findByLabelText('¥368,520.00');

    const dayAmountRequests = calls.filter((call) => {
      const url = new URL(call.url, window.location.origin);
      return url.pathname.endsWith('/sales-data-workspace/amounts') && url.searchParams.get('granularity') === 'day';
    });
    expect(dayAmountRequests).toHaveLength(1);
  });

  it('loads the initial overview without duplicate aggregate requests', async () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '货品销售金额排行' });

    const aggregateUrls = calls
      .map((call) => new URL(call.url, window.location.origin))
      .filter((url) => [
        '/outbound-dashboard/summary',
        '/outbound-dashboard/sku',
        '/outbound-dashboard/shop-sku',
        '/sales-data-workspace/amounts'
      ].some((path) => url.pathname.endsWith(path)))
      .map((url) => url.toString());
    expect(new Set(aggregateUrls).size).toBe(aggregateUrls.length);
    expect(aggregateUrls).toHaveLength(6);
  });

  it('reveals the sales summary while a slower chart request is still loading', async () => {
    installOutboundDashboardFetch();
    const installedFetch = globalThis.fetch;
    let releaseShopTrend!: () => void;
    const shopTrendGate = new Promise<void>((resolve) => {
      releaseShopTrend = resolve;
    });
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku') && url.searchParams.get('granularity') === 'day') {
        await shopTrendGate;
      }
      return installedFetch(input, init);
    }) as typeof fetch;

    render(<OutboundDashboardPage />);

    expect((await screen.findAllByText('1,286')).length).toBeGreaterThan(0);
    expect(screen.getByText('正在加载销售趋势')).toBeInTheDocument();

    await act(async () => {
      releaseShopTrend();
    });
    await waitFor(() => expect(screen.queryByText('正在加载销售趋势')).not.toBeInTheDocument());
  });

  it('reveals filters and analysis while the sales summary request is still loading', async () => {
    installOutboundDashboardFetch();
    const installedFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (url.pathname.endsWith('/outbound-dashboard/summary')) return new Promise<Response>(() => {});
      return installedFetch(input, init);
    }) as typeof fetch;

    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('region', { name: '销售数据筛选' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '货品销量排行' })).toBeInTheDocument();
    expect(screen.getByText('正在更新销售汇总')).toBeInTheDocument();
    expect(screen.queryByText('正在加载销售数据')).not.toBeInTheDocument();
  });

  it('does not report a manual refresh as successful when only the sales summary fails', async () => {
    installOutboundDashboardFetch();
    const installedFetch = globalThis.fetch;
    let summaryAttempts = 0;
    let rejectSummary!: () => void;
    const failedSummary = new Promise<Response>((resolve) => {
      rejectSummary = () => resolve(jsonResponse({ message: 'summary unavailable' }, 503));
    });
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (url.pathname.endsWith('/outbound-dashboard/summary')) {
        summaryAttempts += 1;
        if (summaryAttempts > 1) return failedSummary;
      }
      return installedFetch(input, init);
    }) as typeof fetch;
    const update = vi.fn();
    const dismiss = vi.fn();
    vi.spyOn(notification, 'loading').mockReturnValue({ id: 'refresh-operation', update, dismiss });

    render(<OutboundDashboardPage />);
    expect((await screen.findAllByText('1,286')).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(summaryAttempts).toBe(2));
    expect(update).not.toHaveBeenCalled();

    await act(async () => {
      rejectSummary();
    });
    expect(await screen.findByText(/销售汇总加载失败，请稍后重试。.*其他已返回的数据仍可继续查看。/)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it('keeps the previous content visible with an updating transition while filtered data loads', async () => {
    installOutboundDashboardFetch();
    const installedFetch = globalThis.fetch;
    let releaseSummary!: () => void;
    const summaryGate = new Promise<void>((resolve) => {
      releaseSummary = resolve;
    });
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (url.pathname.endsWith('/outbound-dashboard/summary') && url.searchParams.get('warehouseId') === 'WH-RJ') {
        await summaryGate;
        return jsonResponse({ data: {
          totalQuantity: 42,
          goodsCount: 1,
          shopsCount: 1,
          warehousesCount: 1,
          latestOutboundDate: '2026-07-06',
          latestConfirmedAt: '2026-07-07T08:30:00.000Z'
        } });
      }
      return installedFetch(input, init);
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    expect((await screen.findAllByText('1,286')).length).toBeGreaterThan(0);

    chooseSelectOption('仓库', '安徽滁州润佳仓');

    expect(await screen.findByText('正在更新数据…')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '销售数据汇总' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '销售数据汇总' })).toHaveTextContent('1,286');
    expect(screen.getByRole('region', { name: '销售数据工作区' })).toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      releaseSummary();
    });
    expect((await screen.findAllByText('42')).length).toBeGreaterThan(0);
  });

  it('waits for matching quantity rows before merging a faster filtered amount response', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    const installedFetch = globalThis.fetch;
    let releaseFilteredTrend!: () => void;
    const filteredTrendGate = new Promise<void>((resolve) => { releaseFilteredTrend = resolve; });
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (url.pathname.endsWith('/outbound-dashboard/shop-sku')
        && url.searchParams.get('warehouseId') === 'WH-RJ'
        && url.searchParams.get('granularity') === 'day') {
        await filteredTrendGate;
      }
      return installedFetch(input, init);
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    expect(await screen.findByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 1,286/ })).toBeInTheDocument();

    chooseSelectOption('仓库', '安徽滁州润佳仓');

    expect(await screen.findByText('销售金额计算中…')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /时间趋势图/ })).not.toBeInTheDocument();
    expect(screen.getByText('正在加载销售金额排行')).toBeInTheDocument();
    await act(async () => { releaseFilteredTrend(); });
    await waitFor(() => expect(screen.queryByText('销售金额计算中…')).not.toBeInTheDocument());
  });

  it('does not mix a new filtered summary with stale chart rows when chart loading fails', async () => {
    installOutboundDashboardFetch();
    const installedFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (url.searchParams.get('warehouseId') === 'WH-RJ') {
        if (url.pathname.endsWith('/outbound-dashboard/summary')) {
          return jsonResponse({ data: {
            totalQuantity: 42,
            goodsCount: 1,
            shopsCount: 1,
            warehousesCount: 1,
            latestOutboundDate: '2026-07-06',
            latestConfirmedAt: '2026-07-07T08:30:00.000Z'
          } });
        }
        if (!url.pathname.endsWith('/outbound-dashboard/filters')) {
          return jsonResponse({ error: { code: 'FILTERED_CHART_FAILED' } }, 503);
        }
      }
      return installedFetch(input, init);
    }) as typeof fetch;

    render(<OutboundDashboardPage />);
    const ranking = await screen.findByRole('group', { name: /货品销量排行/ });
    expect(within(ranking).getByText('SKU-YM-BOX')).toBeInTheDocument();

    chooseSelectOption('仓库', '安徽滁州润佳仓');

    expect((await screen.findAllByText('42')).length).toBeGreaterThan(0);
    expect(await screen.findByText(/销售数据加载失败，请稍后重试。/)).toBeInTheDocument();
    expect(within(ranking).queryByText('SKU-YM-BOX')).not.toBeInTheDocument();
  });

  it('loads a directly linked correction workspace without dashboard aggregate requests', async () => {
    const calls = installOutboundDashboardFetch();
    window.history.replaceState({}, '', '/sales/volume?view=corrections');
    setRuntimePermissions(['inventory.view', 'salesUnit.edit']);
    render(<OutboundDashboardPage />);

    expect(screen.getByRole('tab', { name: '待校正' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('没有待校正货品')).toBeInTheDocument();
    expect(calls.map((call) => new URL(call.url, window.location.origin).pathname)).toEqual([
      '/api/master-data-corrections/goods'
    ]);
  });

  it('renders one overview with a shared goods/product analysis dimension', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('heading', { name: '销售数据' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '概览' })).toHaveAttribute('aria-selected', 'true');
    expect((await screen.findAllByText('1,286')).length).toBeGreaterThan(0);
    expect(screen.queryByText('动销货品')).not.toBeInTheDocument();
    expect(screen.queryByText('已对账金额')).not.toBeInTheDocument();
    expect(screen.queryByText('待确认金额')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '销售趋势' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '货品销量排行' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '维度统计预览' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '货品销量' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('时间轴固定为横轴，按需组合业务口径。')).not.toBeInTheDocument();
    expect(screen.queryByText(/当前查看：/)).not.toBeInTheDocument();
    const workspaceControls = screen.getByRole('region', { name: '销售数据筛选' });
    expect(within(workspaceControls).queryByText('决定哪些日期和业务数据参与统计')).not.toBeInTheDocument();
    expect(within(workspaceControls).queryByText('图表显示')).not.toBeInTheDocument();
    expect(within(workspaceControls).queryByText('只改变呈现方式，不改变统计日期范围')).not.toBeInTheDocument();
    const trendFilters = within(workspaceControls).getByRole('group', { name: '图表显示设置' });
    expect(within(trendFilters).getByRole('group', { name: '趋势内容' })).toHaveTextContent('货品销量产品销量');
    expect(within(trendFilters).queryByRole('button', { name: '货品销售金额' })).not.toBeInTheDocument();
    expect(within(trendFilters).queryByRole('button', { name: '全部' })).not.toBeInTheDocument();
    expect(within(trendFilters).getByRole('button', { name: '货品销量' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(trendFilters).getByRole('group', { name: '时间单位' })).toHaveClass('sales-volume__granularity-control');
    expect(within(trendFilters).queryByText('趋势内容')).not.toBeInTheDocument();
    expect(within(trendFilters).queryByText('时间单位')).not.toBeInTheDocument();
    expect(within(trendFilters).queryByRole('combobox', { name: '趋势对比店铺' })).not.toBeInTheDocument();
    const filterGuidance = screen.getByText('趋势内容和时间单位只改变图表呈现；需要重点比较店铺时，在右侧店铺对比中选择。浅色竖带标示周六、周日。');
    expect(filterGuidance).not.toHaveClass('ds-info-tooltip__content--visible');
    const trendHeader = screen.getByRole('heading', { name: '销售趋势' }).closest<HTMLElement>('.ds-section-header')!;
    fireEvent.mouseEnter(within(trendHeader).getByRole('button', { name: '销售趋势说明' }));
    expect(filterGuidance).toHaveClass('ds-info-tooltip__content--visible');
    const legendTrigger = screen.getByRole('button', { name: '店铺对比（2）' });
    expect(within(trendHeader).getByRole('button', { name: '店铺对比（2）' })).toBe(legendTrigger);
    expect(legendTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('店铺销量对比列表')).not.toBeInTheDocument();
    fireEvent.click(legendTrigger);
    expect(await screen.findByRole('dialog', { name: '店铺销量对比' })).toBeInTheDocument();
    expect(screen.getByLabelText('店铺销量对比列表')).toHaveTextContent('馥植抖音店（抖音）');
    expect(screen.getByRole('button', { name: /馥植抖音店（抖音），销量 486 件，占比 61\.8%，已显示/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 1,286/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '按日' })).toHaveAttribute('aria-pressed', 'true');
    expect(hasRequest(calls, '/outbound-dashboard/sku', { granularity: 'day' })).toBe(true);
    expect(await screen.findByRole('img', { name: /全部货品的销量时间趋势图/ })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '货品销量排行，同时作为销售趋势多选筛选器' })).getAllByRole('button')).toHaveLength(10);
    expect(screen.queryByText(/当前为全部店铺汇总/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /SKU-EXTRA-09 补充货品 9，销量 82/ })).toBeInTheDocument();
    const reportingDate = screen.getByRole('button', { name: '统计日期，当前 2026年7月' });
    expect(reportingDate).toHaveAttribute('value', '2026-07-01 2026-07-31');
    fireEvent.click(reportingDate);
    expect(screen.getByRole('tab', { name: '周期选择' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: /2026年7月，2026-07-01 至 2026-07-31/ })).toHaveAttribute('aria-current', 'date');
    fireEvent.click(screen.getByRole('tab', { name: '周度' }));
    expect(document.querySelector('.ds-datepicker__precision-option[aria-current="date"]')).toHaveAccessibleName(/2026-07-06 至 2026-07-12/);
    expect(reportingDate).toHaveAttribute('value', '2026-07-01 2026-07-31');
    fireEvent.click(screen.getByRole('tab', { name: '精确范围' }));
    expect(screen.getByRole('tab', { name: '精确范围' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('grid', { name: '2026年7月' })).toBeInTheDocument();
    expect(hasRequest(calls, '/outbound-dashboard/summary', {
      dateFrom: '2026-07-01', dateTo: '2026-07-31', granularity: 'day'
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
        return productTrend.then((response) => response.clone());
      }
      return installedFetch(input, init);
    }) as typeof fetch;
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    const trendPanel = (await screen.findByRole('heading', { name: '销售趋势' })).closest('section')!;
    fireEvent.click(screen.getByRole('button', { name: '产品销量' }));

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/product', { granularity: 'day' })).toBe(true));
    expect(within(trendPanel).queryByText(/数量按货品组成拆解为实际产品出库量，不展示产品金额/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '产品销量排行' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '货品销售金额' })).toBeInTheDocument();
    expect(within(trendPanel).getByText('正在加载销售趋势')).toBeInTheDocument();
    expect(within(trendPanel).queryByRole('img')).not.toBeInTheDocument();
    resolveProductTrend(jsonResponse({ data: [{ periodStart: '2026-07-01', periodEnd: '2026-07-31', productId: 'P-YM', productCode: 'YM-001', productName: '山药米饮', quantity: 1286 }] }));
    expect(await within(trendPanel).findByRole('img', { name: /全部产品的销量时间趋势图/ })).toHaveAttribute('data-dimension', 'product');
    expect(await screen.findByRole('button', { name: /山药米饮 YM-001，销量 1,286/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /未维护，销量 214/ })).toHaveTextContent('产品中心未维护');
    fireEvent.click(screen.getByRole('button', { name: /山药米饮 YM-001，销量 1,286/ }));
    expect(await within(trendPanel).findByRole('img', { name: /YM-001（山药米饮）的销量时间趋势图/ })).toBeInTheDocument();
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
    expect(screen.getByRole('button', { name: '数据来源' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('10 行暂未识别到当前层级')).toBeInTheDocument();
    expect(screen.getAllByText('广东省').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: '记录数' }).find((button) => button.hasAttribute('aria-pressed'))!);
    expect(screen.getByLabelText(/广东省，记录/)).toBeInTheDocument();
    expect(hasRequest(calls, '/outbound-dashboard/regions', { level: 'province' })).toBe(true);
  });

  it('opens a row-level region correction drawer from the unmatched disclosure', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view', 'outbound.import']);
    render(<OutboundDashboardPage />);
    fireEvent.click(await screen.findByRole('tab', { name: '地域分析' }));
    fireEvent.click(await screen.findByRole('button', { name: '打开地域修正' }));
    const dialog = await screen.findByRole('dialog', { name: '地域修正' });
    expect(screen.getByText(/每一行独立统计；订单号、快递号相同不会自动合并/)).toBeInTheDocument();
    const orderCell = await within(dialog).findByText('ORDER-REGION-1');
    fireEvent.click(orderCell.closest('tr')!);
    fireEvent.click(await screen.findByRole('button', { name: '修正' }));
    expect(await screen.findByText('省级名称存在多个候选')).toBeInTheDocument();
    expect(screen.getByLabelText('选择修正省份')).toBeInTheDocument();
    expect(screen.getByLabelText('选择修正城市')).toBeDisabled();
    expect(screen.getByRole('button', { name: '保存地域修正' })).toBeDisabled();
  });

  it('applies shared filters to every read model and persists them in the URL', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findAllByText('1,286');

    chooseSelectOption('仓库', '安徽滁州润佳仓');
    chooseSelectOption('店铺', '馥植抖音店（抖音）');

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/summary', {
      warehouseId: 'WH-RJ', shopId: 'SHOP-DY'
    })).toBe(true));
    expect(new URLSearchParams(window.location.search).get('salesUnitId')).toBeNull();
  });

  it('keeps display granularity unchanged when a monthly reporting range is selected', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findAllByText('1,286');

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    fireEvent.click(screen.getByRole('tab', { name: '周期选择' }));
    fireEvent.click(screen.getByRole('tab', { name: '月度' }));
    fireEvent.click(screen.getByRole('button', { name: '2026年7月，2026-07-01 至 2026-07-31' }));

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/summary', {
      dateFrom: '2026-07-01', dateTo: '2026-07-31', granularity: 'day'
    })).toBe(true));
    const params = new URLSearchParams(window.location.search);
    expect(params.get('dateFrom')).toBe('2026-07-01');
    expect(params.get('dateTo')).toBe('2026-07-31');
    expect(params.get('granularity')).toBe('day');
    expect(params.get('trendGranularity')).toBeNull();
    expect(screen.getByRole('button', { name: '按日' })).toHaveAttribute('aria-pressed', 'true');
    expect(hasRequest(calls, '/outbound-dashboard/sku', { granularity: 'day' })).toBe(true);
  });

  it('reloads the trend with the selected display granularity', async () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);
    await screen.findAllByText('1,286');

    fireEvent.click(screen.getByRole('button', { name: '按周' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '按周' })).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/sku', { granularity: 'week' })).toBe(true));
    expect(hasRequest(calls, '/sales-data-workspace/amounts', { granularity: 'week' })).toBe(true);
    expect(new URLSearchParams(window.location.search).get('granularity')).toBe('week');
    expect(document.querySelector('.sales-volume__chart')).toHaveAttribute('data-granularity', 'week');
    await waitFor(() => expect(document.querySelector('.sales-volume__chart')).toHaveAttribute('data-periods', '06-29 至 07-05'));
  });

  it.each([
    ['/sales/volume?trendGranularity=month', 'month'],
    ['/sales/volume?granularity=day&trendGranularity=month', 'day']
  ])('migrates legacy trend granularity URLs to one canonical parameter', async (url, expectedGranularity) => {
    window.history.pushState({}, '', url);
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);

    await waitFor(() => expect(new URLSearchParams(window.location.search).get('trendGranularity')).toBeNull());
    expect(new URLSearchParams(window.location.search).get('granularity')).toBe(expectedGranularity);
    expect(hasRequest(calls, '/outbound-dashboard/summary', { granularity: expectedGranularity })).toBe(true);
    expect(hasRequest(calls, '/outbound-dashboard/sku', { granularity: expectedGranularity })).toBe(true);
  });

  it('accepts arbitrary exact ranges in either click order and restores daily granularity', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findAllByText('1,286');

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    fireEvent.click(screen.getByRole('tab', { name: '精确范围' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月20日' }));
    expect(screen.getByRole('button', { name: '应用' })).toBeDisabled();
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月10日' }));
    fireEvent.click(screen.getByRole('button', { name: '应用' }));

    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/summary', {
      dateFrom: '2026-07-10', dateTo: '2026-07-20', granularity: 'day'
    })).toBe(true));
    expect(screen.getByRole('button', { name: '按日' })).toHaveAttribute('aria-pressed', 'true');
    const params = new URLSearchParams(window.location.search);
    expect(params.get('dateFrom')).toBe('2026-07-10');
    expect(params.get('dateTo')).toBe('2026-07-20');
  });

  it('uses the complete goods ranking as a multi-select trend filter', async () => {
    installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);

    await screen.findByRole('heading', { name: '货品销量排行' });
    expect(screen.queryByRole('combobox', { name: '货品' })).not.toBeInTheDocument();
    const help = screen.getByRole('button', { name: '货品销量排行说明' });
    const helpCopy = screen.getByText(/^点击货品可多选；销售趋势只显示已选货品，未选择时显示全部。/);
    expect(helpCopy).toHaveAttribute('role', 'tooltip');
    expect(helpCopy).not.toHaveClass('ds-info-tooltip__content--visible');
    fireEvent.mouseEnter(help);
    expect(helpCopy).toHaveClass('ds-info-tooltip__content--visible');
    fireEvent.mouseLeave(help);
    expect(helpCopy).not.toHaveClass('ds-info-tooltip__content--visible');
    fireEvent.focus(help);
    expect(helpCopy).toHaveClass('ds-info-tooltip__content--visible');
    fireEvent.blur(help);
    expect(helpCopy).not.toHaveClass('ds-info-tooltip__content--visible');
    const primary = screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 1,286/ });
    const extra = screen.getByRole('button', { name: /SKU-EXTRA-01 补充货品 1，销量 90/ });
    fireEvent.click(primary);
    let option = (chartCapture.option as (theme: ChartTheme) => { series: Array<{ data: number[] }> })(chartTheme);
    expect(option.series.at(-1)?.data).toEqual([786]);
    fireEvent.click(extra);

    expect(primary).toHaveAttribute('aria-pressed', 'true');
    expect(extra).toHaveAttribute('aria-pressed', 'true');
    expect(new URLSearchParams(window.location.search).getAll('analysisEntityId')).toEqual(['SU-YM', 'SU-EXTRA-1']);
    expect(screen.getByRole('img', { name: /已选 2 个货品的销量时间趋势图/ })).toBeInTheDocument();
    option = (chartCapture.option as (theme: ChartTheme) => { series: Array<{ data: number[] }> })(chartTheme);
    expect(option.series.at(-1)?.data).toEqual([876]);
    expect(screen.getByRole('button', { name: '清除已选（2）' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '清除已选（2）' }));
    expect(primary).toHaveAttribute('aria-pressed', 'false');
    expect(extra).toHaveAttribute('aria-pressed', 'false');
    expect(new URLSearchParams(window.location.search).getAll('analysisEntityId')).toEqual([]);
    expect(screen.getByRole('img', { name: /全部货品的销量时间趋势图/ })).toBeInTheDocument();
  });

  it('filters by one or more shops and compares their quantities as separate lines', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '货品销量排行' });

    fireEvent.click(screen.getByRole('button', { name: '店铺对比（2）' }));
    fireEvent.click(screen.getByRole('button', { name: /馥植抖音店（抖音），销量 486 件.*已显示/ }));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/shop-sku', { granularity: 'day' })).toBe(true));
    expect(screen.getByRole('button', { name: '店铺对比（1/2）' })).toBeInTheDocument();
    expect(screen.queryByText('正在查看所选店铺')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 486/ })).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual(['SHOP-DY']);

    fireEvent.click(screen.getByRole('button', { name: /馥植京东店（京东），销量 300 件.*已隐藏/ }));
    await screen.findByRole('button', { name: '店铺对比（2/2）' });
    expect(screen.queryByText('同一时间柱按店铺分色')).not.toBeInTheDocument();
    expect(screen.getByLabelText('店铺销量对比列表')).toHaveTextContent('馥植抖音店（抖音）');
    expect(screen.getByLabelText('店铺销量对比列表')).toHaveTextContent('馥植京东店（京东）');
    expect(screen.getByRole('img', { name: /店铺分色为馥植抖音店（抖音）、馥植京东店（京东）/ })).toHaveAttribute('data-dimension', 'shop-sku');
    expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 786/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 786/ }));
    expect(screen.getByRole('img', { name: /内的SKU-YM-BOX（山药米饮箱装）的销量/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '产品销量' }));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/shop-product', { granularity: 'day' })).toBe(true));
    expect(screen.getByRole('heading', { name: '产品销量排行' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /山药米饮 YM-001，销量 1,286/ })).toBeInTheDocument();
  });

  it('uses the shop share legend as a direct filter and restores all shops on a second click', async () => {
    installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);

    fireEvent.click(await screen.findByRole('button', { name: '店铺对比（2）' }));
    const allShopsEntry = await screen.findByRole('button', { name: /馥植抖音店（抖音），销量 486 件，占比 61\.8%，已显示/ });
    fireEvent.click(allShopsEntry);
    await screen.findByRole('button', { name: '店铺对比（1/2）' });
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual(['SHOP-DY']);

    fireEvent.click(await screen.findByRole('button', { name: /馥植抖音店（抖音），销量 486 件，占比 61\.8%，已显示/ }));
    await screen.findByRole('button', { name: '店铺对比（2）' });
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual([]);
  });

  it('restores explicit shop selections from the URL', async () => {
    window.history.pushState({}, '', '/sales/volume?analysisShopId=SHOP-DY&analysisShopId=SHOP-JD');
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    await screen.findByRole('button', { name: '店铺对比（2/2）' });
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual(['SHOP-DY', 'SHOP-JD']);
    expect(hasRequest(calls, '/outbound-dashboard/shop-sku', { granularity: 'day' })).toBe(true);
    expect(screen.getByRole('button', { name: /SKU-YM-BOX 山药米饮箱装，销量 786/ })).toHaveAccessibleName(/销售金额 ¥368,520\.00/);
  });

  it('keeps a selected shop removable when it has no data in the current range', async () => {
    window.history.pushState({}, '', '/sales/volume?analysisShopId=SHOP-DY');
    installOutboundDashboardFetch();
    const installedFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      const parsed = new URL(String(input), window.location.origin);
      if (parsed.pathname.endsWith('/outbound-dashboard/shop-sku')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (parsed.pathname.endsWith('/sales-data-workspace/amounts')) {
        return jsonResponse({ data: {
          summary: { salesAmountCents: 0, amountMissingRows: 0, amountIdentityConflict: 0 },
          trend: [],
          dimensions: { warehouses: [], shops: [], salesUnits: [], products: [], shopSalesUnits: [] }
        } });
      }
      return installedFetch(input, init);
    }) as typeof fetch;
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    fireEvent.click(await screen.findByRole('button', { name: '店铺对比（1/1）' }));
    const emptyShop = await screen.findByRole('button', { name: /馥植抖音店（抖音），当前范围无数据.*已显示/ });
    expect(emptyShop).toHaveTextContent('当前范围无数据');
    fireEvent.click(emptyShop);
    await waitFor(() => expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual([]));
  });

  it('normalizes an invalid product amount deep link to the visible product quantity view', async () => {
    window.history.pushState({}, '', '/sales/volume?analysisDimension=product&trendMetric=amount');
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    expect(await screen.findByRole('button', { name: '产品销量' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('trendMetric')).toBe('quantity'));
  });

  it('migrates the legacy shop trend URL to the available shop comparison selection', async () => {
    window.history.pushState({}, '', '/sales/volume?tab=shop-sku');
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    await screen.findByRole('button', { name: '店铺对比（2/2）' });
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/shop-sku', { granularity: 'day' })).toBe(true));
    expect(new URLSearchParams(window.location.search).getAll('analysisShopId')).toEqual(['SHOP-DY', 'SHOP-JD']);
    expect(new URLSearchParams(window.location.search).has('tab')).toBe(false);
  });

  it('makes the chart shop picker override the page-level single-shop filter', async () => {
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '货品销量排行' });

    chooseSelectOption('店铺', '馥植抖音店（抖音）');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('shopId')).toBe('SHOP-DY'));

    fireEvent.click(await screen.findByRole('button', { name: '店铺对比（2）' }));
    fireEvent.click(await screen.findByRole('button', { name: /馥植京东店（京东），销量 300 件.*已显示/ }));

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

  it('uses stacked-bar hover emphasis within the existing tooltip and a labelled total line as an explicit alternative', async () => {
    installOutboundDashboardFetch();
    setRuntimePermissions(['sales.view']);
    render(<OutboundDashboardPage />);

    await screen.findByLabelText('¥368,520.00');
    const amountMetric = screen.getByRole('button', { name: '货品销售金额' });
    expect(screen.queryByRole('button', { name: '全部' })).not.toBeInTheDocument();
    fireEvent.click(amountMetric);
    expect(amountMetric).toHaveAttribute('aria-pressed', 'true');

    let trendChart = screen.getByRole('img', { name: /全部货品的销售金额时间趋势图，当前为柱状图，店铺分色为馥植抖音店（抖音）、馥植京东店（京东）/ });
    expect(trendChart).toHaveAttribute('data-amount-series', 'stacked-shops');
    expect(trendChart).toHaveAttribute('data-chart-engine', 'echarts');
    expect(trendChart).toHaveAttribute('data-chart-form', 'bar');
    expect(trendChart).toHaveAttribute('data-point-labels', 'totals');
    expect(trendChart).toHaveAttribute('data-total-series', 'labels');
    expect(trendChart).toHaveAttribute('data-shop-series-count', '2');
    expect(chartCapture.option).toBeTypeOf('function');
    const barOption = (chartCapture.option as (theme: ChartTheme) => { dataZoom: Array<Record<string, unknown>>; grid: Record<string, unknown>; series: Array<Record<string, unknown>>; tooltip: Record<string, unknown>; xAxis: Record<string, unknown> })(chartTheme);
    expect(barOption.tooltip).toMatchObject({
      alwaysShowContent: false,
      appendTo: 'body',
      confine: true,
      enterable: false,
      hideDelay: 0,
      trigger: 'axis',
      triggerOn: 'mousemove|click'
    });
    expect(barOption.tooltip.axisPointer).toEqual({ type: 'shadow' });
    expect(barOption.xAxis).toMatchObject({ axisLabel: { hideOverlap: true } });
    const tooltip = (barOption.tooltip.formatter as (params: unknown) => string)([
      { axisValueLabel: '2026-07-01', marker: '<i></i>', seriesName: '馥植抖音店（抖音）', value: 26852000 },
      { axisValueLabel: '2026-07-01', marker: '<i></i>', seriesName: '馥植京东店（京东）', value: 10000000 }
    ]);
    expect(tooltip).toContain('2026-07-01');
    expect(tooltip).toContain('馥植抖音店（抖音）');
    expect(tooltip).toContain('¥268,520');
    expect(screen.queryByText('当前数据')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('当前销售趋势数据')).not.toBeInTheDocument();
    expect(trendChart).not.toHaveAttribute('aria-describedby');
    expect(barOption.dataZoom).toEqual([
      expect.objectContaining({ end: 100, start: 0, type: 'inside', zoomOnMouseWheel: false }),
      expect.objectContaining({ end: 100, show: true, start: 0, type: 'slider' })
    ]);
    expect(barOption.grid.right).toBe(24);
    expect(barOption.series.slice(0, 2).map((series) => series.stack)).toEqual(['shops', 'shops']);
    const shopColorIndices = assignShopSeriesColorIndices(['SHOP-DY', 'SHOP-JD', '__unlinked__']);
    const expectedShopColors = ['SHOP-DY', 'SHOP-JD'].map((id) => chartTheme.categorical[(shopColorIndices.get(id) ?? 0) % chartTheme.categorical.length]);
    expect(barOption.series.slice(0, 2).map((series) => series.itemStyle)).toEqual(expectedShopColors.map((color) => expect.objectContaining({ borderWidth: 0, color })));
    expect(barOption.series.slice(0, 2).every((series) => (series.emphasis as { itemStyle: { borderWidth: number } }).itemStyle.borderWidth === 0)).toBe(true);
    expect(barOption.series.at(-1)).toMatchObject({
      itemStyle: { color: 'transparent' },
      label: { backgroundColor: chartTheme.surface, show: true },
      labelLayout: { hideOverlap: false },
      silent: true,
      tooltip: { show: false },
      type: 'bar'
    });
    expect(screen.getByRole('button', { name: '缩小时间范围' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '放大时间范围' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '折线图' }));
    trendChart = screen.getByRole('img', { name: /全部货品的销售金额时间趋势图，当前为折线图，店铺分色为馥植抖音店（抖音）、馥植京东店（京东）/ });
    expect(trendChart).toHaveAttribute('data-chart-form', 'line');
    expect(trendChart).toHaveAttribute('data-point-labels', 'visible');
    expect(trendChart).toHaveAttribute('data-total-series', 'visible');
    expect(new URLSearchParams(window.location.search).get('chartType')).toBe('line');
    const lineOption = (chartCapture.option as (theme: ChartTheme) => { series: Array<Record<string, unknown>> })(chartTheme);
    expect(lineOption.series).toHaveLength(3);
    expect(lineOption.series.slice(0, 2).map((series) => (series.itemStyle as { color: string }).color)).toEqual(expectedShopColors);
    expect(lineOption.series.slice(0, 2).every((series) => (series.label as { fontSize: number }).fontSize >= 12)).toBe(true);
    expect(lineOption.series.slice(0, 2).every((series) => {
      const label = series.label as { show?: boolean } | undefined;
      return series.type === 'line' && series.showSymbol === true && label?.show === true;
    })).toBe(true);
    expect(lineOption.series.at(-1)).toMatchObject({
      label: { fontWeight: 700, show: true },
      lineStyle: { width: 4 },
      name: '销售金额合计',
      showSymbol: true,
      symbolSize: 9,
      type: 'line',
      z: 10
    });

    fireEvent.click(screen.getByRole('button', { name: '店铺对比（2）' }));
    const shopLegend = screen.getByLabelText('店铺销售金额对比列表');
    expect(shopLegend).toHaveTextContent('¥268,520.00');
    expect(shopLegend).toHaveTextContent('¥100,000.00');
    const legendColorVariables = Array.from(shopLegend.querySelectorAll('button i')).map((swatch) => swatch.getAttribute('style'));
    expect(legendColorVariables).toEqual(['SHOP-DY', 'SHOP-JD'].map((id) => `background: var(--chart-categorical-${(shopColorIndices.get(id) ?? 0) + 1});`));
  });

  it('updates cached tooltip rows between stacked segments without rebuilding options or keeping stale emphasis', async () => {
    installOutboundDashboardFetch({}, true);
    setRuntimePermissions(['inventory.view']);
    render(<OutboundDashboardPage />);
    await screen.findByRole('img', { name: /全部货品的销量时间趋势图/ });
    const initialOption = chartCapture.option;
    const option = (initialOption as (theme: ChartTheme) => { tooltip: { formatter: (params: unknown) => string } })(chartTheme);
    const params = [
      { axisValueLabel: '2026-07-01', seriesName: '馥植抖音店（抖音）', value: 100 },
      { axisValueLabel: '2026-07-01', seriesName: '馥植京东店（京东）', value: 0 }
    ];
    const tooltip = document.createElement('div');
    tooltip.innerHTML = option.tooltip.formatter(params);
    document.body.append(tooltip);
    try {
      const rows = tooltip.querySelectorAll<HTMLElement>('[data-series-name]');
      act(() => chartCapture.mouseOver?.({ componentType: 'series', dataIndex: 0, seriesName: '馥植抖音店（抖音）' }));
      expect(rows[0]).toHaveAttribute('data-active', 'true');
      expect(rows[1]).toHaveAttribute('data-muted', 'true');
      expect(chartCapture.option).toBe(initialOption);
      act(() => chartCapture.mouseOver?.({ componentType: 'series', dataIndex: 0, seriesName: '馥植京东店（京东）' }));
      expect(rows[0]).toHaveAttribute('data-muted', 'true');
      expect(rows[1]).toHaveAttribute('data-active', 'true');
      expect(rows[1]).toHaveTextContent('0 件');
      expect(option.tooltip.formatter(params)).toContain('data-active="true"');
      act(() => chartCapture.globalOut?.());
      expect(tooltip.querySelector('[data-active="true"]')).toBeNull();
      expect(tooltip.querySelector('[data-muted="true"]')).toBeNull();
      act(() => chartCapture.mouseOver?.({ componentType: 'series', dataIndex: 0, seriesName: '馥植抖音店（抖音）' }));
      fireEvent.change(screen.getByRole('combobox', { name: '仓库' }), { target: { value: 'WH-AH-CZ' } });
      expect(chartCapture.highlightedSeriesName).toBeNull();
      expect(tooltip.querySelector('[data-active="true"]')).toBeNull();
      expect(screen.queryByText('当前数据')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '上一个周期' })).not.toBeInTheDocument();
    } finally { tooltip.remove(); }
  });

  it('shows an in-plot detail only while keyboard-inspecting dates and shops', async () => {
    installOutboundDashboardFetch({}, true);
    setRuntimePermissions(['inventory.view']);
    render(<OutboundDashboardPage />);

    await screen.findByRole('img', { name: /全部货品的销量时间趋势图/ });
    const initialOption = chartCapture.option;
    const keyboardChart = screen.getByRole('group', { name: '全部货品的销量趋势键盘查看' });
    expect(keyboardChart).toHaveAttribute('tabindex', '0');
    expect(keyboardChart).toHaveAccessibleDescription('按左右方向键切换日期，上下方向键切换店铺，Home 和 End 跳到首末日期，Escape 关闭读数。');
    expect(screen.queryByRole('status', { name: '键盘查看详情' })).not.toBeInTheDocument();

    fireEvent.focus(keyboardChart);
    expect(screen.queryByRole('status', { name: '键盘查看详情' })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('button', { name: '放大时间范围' }), { key: 'ArrowRight' });
    expect(screen.queryByRole('status', { name: '键盘查看详情' })).not.toBeInTheDocument();

    fireEvent.keyDown(keyboardChart, { key: 'ArrowRight' });
    expect(screen.getByRole('status', { name: '键盘查看详情' })).toHaveTextContent('2026-07-02馥植抖音店（抖音）88 件');
    expect(chartCapture.highlightedSeriesName).toBe('馥植抖音店（抖音）');
    expect(chartCapture.option).toBe(initialOption);

    fireEvent.keyDown(keyboardChart, { key: 'ArrowDown' });
    expect(screen.getByRole('status', { name: '键盘查看详情' })).toHaveTextContent('馥植京东店（京东）0 件');
    expect(chartCapture.highlightedSeriesName).toBe('馥植京东店（京东）');
    fireEvent.keyDown(keyboardChart, { key: 'Home' });
    expect(screen.getByRole('status', { name: '键盘查看详情' })).toHaveTextContent('2026-07-01馥植京东店（京东）300 件');

    fireEvent.mouseMove(keyboardChart);
    expect(screen.queryByRole('status', { name: '键盘查看详情' })).not.toBeInTheDocument();
    expect(chartCapture.highlightedSeriesName).toBeNull();
    fireEvent.keyDown(keyboardChart, { key: 'End' });
    expect(screen.getByRole('status', { name: '键盘查看详情' })).toHaveTextContent('2026-07-02馥植抖音店（抖音）88 件');
    fireEvent.change(screen.getByRole('combobox', { name: '仓库' }), { target: { value: 'WH-RJ' } });
    await waitFor(() => expect(screen.queryByRole('status', { name: '键盘查看详情' })).not.toBeInTheDocument());
    expect(chartCapture.highlightedSeriesName).toBeNull();

    fireEvent.keyDown(keyboardChart, { key: 'ArrowRight' });
    expect(screen.getByRole('status', { name: '键盘查看详情' })).toBeInTheDocument();
    fireEvent.keyDown(keyboardChart, { key: 'Escape' });
    expect(screen.queryByRole('status', { name: '键盘查看详情' })).not.toBeInTheDocument();
  });

  it('opens a line-chart deep link directly while keeping amount data permission-gated', async () => {
    window.history.pushState({}, '', '/sales/volume?chartType=line&trendMetric=amount');
    installOutboundDashboardFetch();
    setRuntimePermissions(['inventory.view']);
    render(<OutboundDashboardPage />);

    const trendChart = await screen.findByRole('img', { name: /全部货品的销量时间趋势图，当前为折线图/ });
    expect(screen.getByRole('button', { name: '折线图' })).toHaveAttribute('aria-pressed', 'true');
    expect(trendChart).toHaveAttribute('data-amount-series', 'hidden');
    const lineOption = (chartCapture.option as (theme: ChartTheme) => { series: Array<Record<string, unknown>> })(chartTheme);
    expect(lineOption.series.at(-1)).toMatchObject({ name: '销量合计', type: 'line', z: 10 });
    expect(lineOption.series.some((series) => String(series.name).includes('销售金额'))).toBe(false);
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
    expect(hasRequest(calls, '/outbound-dashboard/product', { granularity: 'day' })).toBe(true);
    expect(window.location.pathname).toBe('/sales/volume');
    expect(new URLSearchParams(window.location.search).get('view')).toBe('dimensions');
  });

  it('opens the existing import workflow as a drawer and disables it for read-only users', async () => {
    const calls = installOutboundDashboardFetch();
    setRuntimePermissions(['inventory.manage']);
    const view = render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '销售数据' });
    fireEvent.click(screen.getByRole('button', { name: '导入出库数据' }));
    const importDrawer = await screen.findByRole('dialog', { name: '导入出库数据' });
    expect(importDrawer).toBeInTheDocument();
    expect(window.location.search).not.toContain('object');
    expect(new URLSearchParams(window.location.search).get('batchId')).toBeNull();
    expect(calls.some((call) => call.url.includes('/outbound-import/batches/'))).toBe(false);
    expect(within(importDrawer).queryByText('确认成功后会自动刷新导入日期范围。')).not.toBeInTheDocument();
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

  it('shows the original server rows with order, express, warehouse, source file, and amount status', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view']);
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '销售数据' });
    fireEvent.click(screen.getByRole('tab', { name: '逐行明细' }));
    expect(await screen.findByRole('heading', { name: '逐行明细' })).toBeInTheDocument();
    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    expect(screen.getByText('CK-1001')).toBeInTheDocument();
    expect(screen.getByText('SUB-1001')).toBeInTheDocument();
    expect(screen.getByText('EXP-1001')).toBeInTheDocument();
    expect(screen.getByText('6月润佳出库.xlsx')).toBeInTheDocument();
    expect(screen.getByText('已计入')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认重复并合并' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.url.includes('/duplicate-issues/'))).toBe(false);
    expect(hasRequest(calls, '/outbound-dashboard/lines', { page: '1', pageSize: '50' })).toBe(true);
  });

  it('applies the registered amount-review line view to the server query without saving over the personal layout', async () => {
    setRuntimePermissions(['inventory.view', 'sales.view']);
    const calls = installOutboundDashboardFetch();
    const save = vi.fn(async (_tableKey: string, value: unknown) => value as never);
    const adapter: TablePreferenceAdapter = {
      load: async () => ({ columnOrder: ['sourceFilename', 'orderNo'], hiddenColumnKeys: [], sorts: [] }),
      reset: async () => null,
      save,
      listViews: async () => ({ views: [], preferredViewId: null, preferredSource: 'legacy' })
    };
    setRuntimeUser({ id: 'sales-volume-operator', name: '销售专员', label: '销售专员', roleId: 'operator', source: 'real', permissions: ['inventory.view', 'sales.view'] });
    render(<TablePreferenceProvider adapter={adapter}><OutboundDashboardPage /></TablePreferenceProvider>);

    await screen.findByRole('heading', { name: '销售数据' });
    fireEvent.click(screen.getByRole('tab', { name: '逐行明细' }));
    fireEvent.click(await screen.findByRole('combobox', { name: '选择表格视图' }));
    fireEvent.click(screen.getByRole('option', { name: /金额待核对（内置）/ }));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/lines', { amountIssue: 'missing' })).toBe(true));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '选择表格视图' })).toHaveValue('task.amount-review'));
    expect(screen.queryByRole('button', { name: '订单号筛选' })).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it('keeps row search in sales details and moves reconciliation controls to the dedicated page', async () => {
    setRuntimePermissions(['inventory.view', 'outbound.import']);
    const calls = installOutboundDashboardFetch();
    render(<OutboundDashboardPage />);
    await screen.findByRole('heading', { name: '销售数据' });
    fireEvent.click(screen.getByRole('tab', { name: '逐行明细' }));
    await screen.findByText('EXP-1001');

    fireEvent.change(screen.getByLabelText('搜索逐行明细'), { target: { value: 'CK-1001 SUB-1001 EXP-1001' } });
    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    await waitFor(() => expect(hasRequest(calls, '/outbound-dashboard/lines', { search: 'CK-1001 SUB-1001 EXP-1001' })).toBe(true));
    expect(screen.getByText(/月度核对请前往“月度出库对账”/)).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '对账项目' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导出对账单' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/outbound-dashboard/remark-options'))).toBe(false);
  });

});
