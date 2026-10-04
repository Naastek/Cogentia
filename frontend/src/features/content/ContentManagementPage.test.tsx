import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationProvider, TablePreferenceProvider, type TablePreferenceAdapter, resetAcknowledgementsForTests, resetNotificationsForTests } from '@ds';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import type { ChartTheme, EChartProps } from '../../design-system/components/EChart/types';
import { setRuntimePermissions, setRuntimeUser } from '../../lib/permission';
import { ContentManagementPage, defaultContentFactReportType } from './ContentManagementPage';

const originalFetch = globalThis.fetch;
const chartCapture = vi.hoisted(() => ({ options: new Map<string, EChartProps['option']>() }));

vi.mock('@ds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../design-system')>();
  return {
    ...actual,
    EChart: (props: EChartProps) => {
      chartCapture.options.set(props.ariaLabel, props.option);
      const OriginalEChart = actual.EChart;
      return <OriginalEChart {...props} />;
    }
  };
});

const chartTheme: ChartTheme = {
  accent: '#0891b2', axis: '#c8d8e5', background: '#fff', border: '#ddd', brand: '#173b63', categorical: ['#0072B2', '#D55E00'],
  fontFamily: 'sans-serif', gridline: '#e8f0f6', numericFontFamily: 'monospace', palette: ['#1', '#2', '#3', '#4', '#5', '#6'],
  surface: '#fff', text: '#1c232b', textMuted: '#5c626a', textSubtle: '#7a8188', tooltipBorder: '#b8d2e3', tooltipShadow: 'rgba(23, 109, 148, 0.16)', tooltipText: '#111'
};
function jsonResponse(data: unknown, meta?: Record<string, unknown>) { return new Response(JSON.stringify({ data, ...(meta ? { meta } : {}) }), { status: 200, headers: { 'content-type': 'application/json' } }); }

function renderImports() { const route = routeDefinitions.find((item) => item.id === 'content-imports'); if (!route) throw new Error('content-imports route is missing'); return render(<ContentManagementPage route={route} />); }

describe('导入事实默认报表选择', () => {
  it('优先选择已有确认事实的报表，否则回退到目录首项', () => {
    const reports = [
      { reportType: 'empty', factCount: 0 },
      { reportType: 'confirmed', factCount: 4 },
      { reportType: 'later', factCount: 1 }
    ] as never[];
    expect(defaultContentFactReportType(reports)?.reportType).toBe('confirmed');
    expect(defaultContentFactReportType([{ reportType: 'empty', factCount: 0 }] as never[])?.reportType).toBe('empty');
  });
});

function installImportedFactTableFetch(canViewSensitiveMetrics: boolean) {
  globalThis.fetch = vi.fn(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/content/analysis/catalog')) return jsonResponse({ mappingVersion: 'map-v1', reportTypes: [{ reportType: 'ad_material_daily', label: '素材日报', originPlatform: '巨量引擎／千川', grain: 'daily', entityKind: 'material', dimensions: [{ key: 'publish_time', label: '发布时间' }, { key: 'material_created_at', label: '素材创建时间' }], metrics: [{ key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }, { key: 'spend', label: '保密消耗', unit: 'cents', aggregation: 'sum', sensitive: true }], factCount: 1, latestConfirmedAt: '2026-09-01T09:00:00.000Z' }] });
    if (path.endsWith('/content/analysis/facts')) return jsonResponse({ rows: [{ id: 'CF-1', source: 'manual', reportType: 'ad_material_daily', grain: 'daily', date: '2026-08-31', period: { start: null, end: null }, entity: { kind: 'material', key: 'materialid=MAT-1', name: '本地验收素材' }, classification: { productId: null, productName: null }, dimensions: { publish_time: '2026-08-30 12:00:00', material_created_at: '2026-08-29 09:00:00' }, metrics: { views: 123, spend: 12345 }, attributes: { 素材名称: '本地验收素材' }, mappingVersion: 'map-v1' }], total: 1, canViewSensitiveMetrics });
    if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], freshness: {}, coverage: {} });
    if (path.endsWith('/content/videos')) return jsonResponse([]);
    if (path.endsWith('/content/filter-options')) return jsonResponse({ products: [{ id: 'P-1', name: '本地验收花生酱' }] });
    if (path.endsWith('/content/object-classifications') && init?.method === 'PATCH') {
      return jsonResponse({ objectKind: 'material', objectKey: 'materialid=MAT-1', productId: 'P-1', productName: '本地验收花生酱' });
    }
    return jsonResponse({ rows: [] });
  }) as typeof fetch;
}

describe('导入事实内容明细', () => {
  beforeEach(() => { clearApiGetCache(); configureApiClient({ baseUrl: 'http://content.test/api' }); setRuntimePermissions(['content.view']); });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimePermissions([]); setRuntimeUser(undefined); clearApiGetCache(); window.history.replaceState({}, '', '/'); });

  it('uses catalog dimension keys against fact dimensions while retaining the supplied labels', async () => {
    installImportedFactTableFetch(false);
    const route = routeDefinitions.find((item) => item.id === 'content-videos');
    if (!route) throw new Error('content-videos route is missing');
    render(<ContentManagementPage route={route} />);

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/catalog'), expect.anything()));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/facts?'), expect.anything()));
    expect(await screen.findByRole('columnheader', { name: /发布时间/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^素材 / })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /素材创建时间/ })).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('2026-08-30 12:00:00')).toBeInTheDocument();
    expect(within(table).getByText('2026-08-29 09:00:00')).toBeInTheDocument();
  });

  it('shows a read-only product column and requests unlinked facts when that filter is selected', async () => {
    installImportedFactTableFetch(false);
    const route = routeDefinitions.find((item) => item.id === 'content-videos');
    if (!route) throw new Error('content-videos route is missing');
    render(<ContentManagementPage route={route} />);
    expect(await screen.findByRole('columnheader', { name: /产品中心产品/ })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('待关联')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: '关联状态筛选' }));
    fireEvent.click(await screen.findByRole('option', { name: '仅待关联' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('productStatus=unlinked'), expect.anything()));
  });

  it('lets content.manage save a product-center label from the source-fact table', async () => {
    installImportedFactTableFetch(false);
    setRuntimePermissions(['content.view', 'content.manage']);
    const route = routeDefinitions.find((item) => item.id === 'content-videos');
    if (!route) throw new Error('content-videos route is missing');
    render(<ContentManagementPage route={route} />);
    const productSelect = await screen.findByRole('combobox', { name: '关联产品' });
    fireEvent.click(productSelect);
    fireEvent.click(await screen.findByRole('option', { name: '本地验收花生酱' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/object-classifications', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ objectKind: 'material', objectKey: 'materialid=MAT-1', productId: 'P-1' })
    })));
  });

  it('masks sensitive fact values unless the facts response grants access', async () => {
    installImportedFactTableFetch(false);
    const route = routeDefinitions.find((item) => item.id === 'content-videos');
    if (!route) throw new Error('content-videos route is missing');
    const first = render(<ContentManagementPage route={route} />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/catalog'), expect.anything()));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/facts?'), expect.anything()));
    expect(await screen.findByRole('columnheader', { name: /保密消耗/ })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).queryByText('¥123')).not.toBeInTheDocument();
    first.unmount();

    clearApiGetCache();
    installImportedFactTableFetch(true);
    render(<ContentManagementPage route={route} />);
    expect(await screen.findByRole('columnheader', { name: /保密消耗/ })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('¥123')).toBeInTheDocument();
  });

  it('loads the next source-fact page from the server and resets to page one when the report changes', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/content/analysis/catalog')) return jsonResponse({ mappingVersion: 'map-v1', reportTypes: [
        { reportType: 'ad_material_daily', label: '素材日报', originPlatform: '巨量引擎／千川', grain: 'daily', entityKind: 'material', dimensions: [], metrics: [{ key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }], factCount: 101, latestConfirmedAt: null },
        { reportType: 'natural_works', label: '作品明细', originPlatform: '抖音电商罗盘', grain: 'work_snapshot', entityKind: 'work', dimensions: [], metrics: [{ key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }], factCount: 1, latestConfirmedAt: null }
      ] });
      if (url.pathname.endsWith('/content/analysis/facts')) {
        const page = Number(url.searchParams.get('page') ?? '1');
        const reportType = url.searchParams.get('reportType');
        return jsonResponse({ rows: [], page, pageSize: 100, total: reportType === 'ad_material_daily' ? 101 : 1, canViewSensitiveMetrics: true });
      }
      if (url.pathname.endsWith('/content/entities')) return jsonResponse({ rows: [], total: 0, page: 1, pageSize: 50, fieldDefinitions: [], unmatchedFactCount: 0, canViewSensitiveMetrics: true });
      if (url.pathname.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], freshness: {}, coverage: {} });
      if (url.pathname.endsWith('/content/videos')) return jsonResponse({ rows: [], total: 0 });
      if (url.pathname.endsWith('/content/filter-options')) return jsonResponse({});
      return jsonResponse({ rows: [] });
    }) as typeof fetch;
    const route = routeDefinitions.find((item) => item.id === 'content-videos');
    if (!route) throw new Error('content-videos route is missing');
    const { container } = render(<ContentManagementPage route={route} />);

    await waitFor(() => expect(container.querySelector('.content-import-facts')).toHaveTextContent('来源数据：当前第 1 / 2 页，共 101 条；每页最多 100 条'));
    const factsSection = container.querySelector('.content-import-facts');
    if (!factsSection) throw new Error('source facts table is missing');
    fireEvent.click(within(factsSection as HTMLElement).getByRole('button', { name: '下一页' }));
    await waitFor(() => expect(container.querySelector('.content-import-facts')).toHaveTextContent('来源数据：当前第 2 / 2 页，共 101 条；每页最多 100 条'));
    expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/facts?reportType=ad_material_daily&page=2&pageSize=100'), expect.anything());

    fireEvent.change(screen.getByRole('combobox', { name: '来源数据报表' }), { target: { value: 'natural_works' } });
    await waitFor(() => expect(container.querySelector('.content-import-facts')).toHaveTextContent('来源数据：当前第 1 / 1 页，共 1 条；每页最多 100 条'));
    expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/facts?reportType=natural_works&page=1&pageSize=100'), expect.anything());
  });
});

const importBatch = (overrides: Record<string, unknown> = {}) => ({
  id: 'IMPORT-1', sourceFilename: '内容日报.xlsx', status: 'checked', originPlatform: 'oceanengine', originPlatformLabel: '巨量引擎／千川', reportType: 'ad_daily', reportTypeLabel: '投放日数据', reportLevel: 'material', reportLevelLabel: '素材', sheetName: '日报', headerRow: 1,
  detectedDateStart: '2026-08-31', detectedDateEnd: '2026-08-31', periodStart: null, periodEnd: null, recordsRead: 10, recordsAccepted: 10, recordsRejected: 0, projectedFacts: 10, ignoredSummaryRows: 0, canConfirm: true, requiresPeriodConfirmation: false, warnings: [], createdAt: '2026-09-01T02:00:00.000Z', confirmedAt: null,
  ...overrides
});

function installImportFetch({ summary = {}, checked = importBatch(), afterConfirmSummary }: { summary?: Record<string, unknown>; checked?: Record<string, unknown>; afterConfirmSummary?: Record<string, unknown> } = {}) {
  let confirmed = false;
  globalThis.fetch = vi.fn(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/content/imports/summary')) return jsonResponse(confirmed && afterConfirmSummary ? afterConfirmSummary : summary);
    if (path.endsWith('/content/imports/check-file') && init?.method === 'POST') return jsonResponse(checked);
    if (/\/content\/imports\/[^/]+\/confirm$/.test(path) && init?.method === 'POST') { confirmed = true; return jsonResponse({ ...checked, status: 'confirmed', storageStage: 'raw_confirmed', confirmedAt: '2026-09-01T03:00:00.000Z' }); }
    if (path.endsWith('/content/imports')) return jsonResponse({ rows: confirmed ? [{ ...checked, status: 'confirmed', storageStage: 'raw_confirmed' }] : [] });
    return jsonResponse([]);
  }) as typeof fetch;
}

describe('ContentManagementPage manual imports', () => {
  beforeEach(() => { clearApiGetCache(); configureApiClient({ baseUrl: 'http://content.test/api' }); });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    clearApiGetCache();
    act(() => {
      resetNotificationsForTests();
      resetAcknowledgementsForTests();
    });
  });

  it('shows an empty confirmed coverage state without inventing an imported date', async () => {
    installImportFetch(); setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    expect(await screen.findByRole('heading', { name: '手工样表导入' })).toBeInTheDocument();
    expect(screen.getByText('暂无已确认数据；校验暂存不会改变覆盖范围。')).toBeInTheDocument();
    expect(screen.queryByText('导入记录会保留')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '导入记录' })).toBeInTheDocument();
    expect(screen.getByText('最晚观察日')).toBeInTheDocument();
    expect(screen.getAllByText('暂无').length).toBeGreaterThan(0);
  });

  it('shows confirmed coverage at source, report type, and report level without treating the global range as complete', async () => {
    installImportFetch({ summary: {
      coverageStart: '2026-08-01', coverageEnd: '2026-08-31', lastDataDate: '2026-08-31', nextSuggestedDate: '2026-09-01', confirmedBatches: 2, confirmedRows: 20,
      breakdown: [{ originPlatform: 'oceanengine', originPlatformLabel: '巨量引擎／千川', reportType: 'ad_daily', reportTypeLabel: '投放日数据', reportLevel: 'material', reportLevelLabel: '素材', coverageStart: '2026-08-10', coverageEnd: '2026-08-31', lastDataDate: '2026-08-31', nextSuggestedDate: '2026-09-01', confirmedBatches: 2, confirmedRows: 20, lastConfirmedAt: '2026-09-01T03:00:00.000Z' }]
    } }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    expect(await screen.findByText('已确认导入摘要')).toBeInTheDocument();
    expect(screen.getByText('最早和最晚日期边界，不代表连续覆盖。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '按来源与报表查看' })).toBeInTheDocument();
    expect(screen.getByText('投放日数据')).toBeInTheDocument();
    expect(screen.getByText('素材')).toBeInTheDocument();
    expect(screen.getByText('2026-08-10 至 2026-08-31')).toBeInTheDocument();
    expect(screen.getAllByText('2026-09-01').length).toBeGreaterThan(0);
  });

  it('prompts for a period only when the checked file requires confirmation', async () => {
    installImportFetch({ checked: importBatch({ requiresPeriodConfirmation: true, detectedDateStart: null, detectedDateEnd: null }) }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '内容日报.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    expect(await screen.findByText(/确认统计日期范围/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认此文件' })).toBeDisabled();
  });

  it('uses a detected daily range without displaying a manual date picker', async () => {
    installImportFetch({ checked: importBatch() }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '内容日报.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    expect((await screen.findAllByText('2026-08-31')).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('确认统计日期范围')).not.toBeInTheDocument();
  });

  it('refreshes the coverage and history only after a successful confirmation', async () => {
    installImportFetch({ summary: {}, afterConfirmSummary: { coverageStart: '2026-08-31', coverageEnd: '2026-08-31', lastDataDate: '2026-08-31', confirmedBatches: 1, confirmedRows: 10, lastConfirmedAt: '2026-09-01T03:00:00.000Z' } }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '内容日报.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认此文件' }));
    await waitFor(() => expect(screen.getAllByText('2026-08-31').length).toBeGreaterThan(0));
    expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/imports/IMPORT-1/confirm', expect.objectContaining({ method: 'POST' }));
    expect(screen.getByText(/可识别视频标识的记录已进入内容明细/)).toBeInTheDocument();
  });

  it('keeps the import workflow read-only without content.sync.manage', async () => {
    installImportFetch(); setRuntimePermissions(['content.view']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    expect(screen.getByText('当前为只读权限')).toBeInTheDocument();
    expect(screen.getByText(/需导入管理权限方可校验或确认/)).toBeInTheDocument();
    expect((await screen.findByLabelText('选择导入文件'))).toBeDisabled();
  });

  it('explains an already confirmed duplicate without offering another confirmation', async () => {
    installImportFetch({ checked: importBatch({ status: 'confirmed', storageStage: 'raw_confirmed', canConfirm: false, confirmedAt: '2026-09-01T03:00:00.000Z' }) });
    setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '内容日报.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    expect(await screen.findByText(/该文件已确认并生成/)).toBeInTheDocument();
    expect(screen.getByText(/可识别视频标识的记录已进入内容明细/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认此文件' })).toBeDisabled();
  });

  it('keeps a failed check out of coverage and disables confirmation', async () => {
    installImportFetch({ checked: importBatch({ status: 'failed', canConfirm: false, warnings: ['缺少必填列'] }) }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '失败样表.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: '校验文件' }));
    expect(await screen.findByText('当前文件暂不能确认')).toBeInTheDocument();
    expect(screen.getByText('未通过校验的记录不会影响已确认的数据，请根据提示修改文件后重新上传。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认此文件' })).toBeDisabled();
  });

  it('checks every dropped xlsx independently and keeps the queue visible', async () => {
    installImportFetch(); setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['a'], '日报 A.xlsx'), new File(['b'], '日报 B.xlsx')] } });
    expect(await screen.findByText('日报 A.xlsx')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('日报 B.xlsx')).toBeInTheDocument());
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/imports/check-file?sourceFilename='), expect.objectContaining({ method: 'POST' })));
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) => String(url).includes('/content/imports/check-file?sourceFilename=')).length).toBe(2);
  });

  it('asks the operator how to handle rejected rows instead of auto-confirming', async () => {
    installImportFetch({ checked: importBatch({ recordsRead: 10, recordsAccepted: 9, recordsRejected: 1, warnings: ['1 行缺少日期'] }) }); setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '部分失败.xlsx')] } });
    const dialog = await screen.findByRole('dialog', { name: '处理未接受的行' });
    expect(within(dialog).getByLabelText('拒绝行处理策略')).toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalledWith(expect.stringContaining('/confirm'), expect.anything());
    fireEvent.click(within(dialog).getByRole('button', { name: '确认并导入' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/imports/IMPORT-1/confirm', expect.objectContaining({ method: 'POST', body: JSON.stringify({ rejectedRowsAction: 'import_accepted_rows' }) })));
  });

  it('shows the period picker and safe per-reason row guidance together when both decisions are required', async () => {
    installImportFetch({ checked: importBatch({
      requiresPeriodConfirmation: true,
      detectedDateStart: null,
      detectedDateEnd: null,
      recordsRead: 5,
      recordsAccepted: 3,
      recordsRejected: 2,
      validation: { status: 'needs_decision', rejectedRows: {
        total: 2,
        summaryRowsExcluded: 0,
        invalidOrIncompleteRows: 2,
        issues: [
          { code: 'OBSERVATION_DATE_INVALID', count: 1, sampleRowNumbers: [4] },
          { code: 'CONTENT_ANALYSIS_LOGICAL_FACT_DUPLICATE', count: 1, sampleRowNumbers: [6] }
        ]
      } }
    }) });
    setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '周期与拒绝行.xlsx')] } });
    const dialog = await screen.findByRole('dialog', { name: '完善导入信息' });
    expect(within(dialog).getByRole('button', { name: /确认统计日期范围/ })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('拒绝行处理策略')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('拒绝行原因和修复建议')).toHaveTextContent('观察日期无效');
    expect(within(dialog).getByLabelText('拒绝行原因和修复建议')).toHaveTextContent('样例第 4 行');
    expect(within(dialog).getByLabelText('拒绝行原因和修复建议')).toHaveTextContent('重复事实');
    expect(within(dialog).getByLabelText('拒绝行原因和修复建议')).toHaveTextContent('样例第 6 行');
    expect(globalThis.fetch).not.toHaveBeenCalledWith(expect.stringContaining('/confirm'), expect.anything());
  });

  it('automatically imports accepted daily rows when the only rejected rows are source summary rows', async () => {
    installImportFetch({ checked: importBatch({
      recordsRead: 10,
      recordsAccepted: 9,
      recordsRejected: 1,
      ignoredSummaryRows: 1,
      warnings: ['已忽略 1 行“日期=全部”汇总行。'],
      validation: { status: 'ready', rejectedRows: { total: 1, summaryRowsExcluded: 1, invalidOrIncompleteRows: 0 } }
    }) });
    setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '含全部汇总行.xlsx')] } });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/imports/IMPORT-1/confirm', expect.objectContaining({ method: 'POST' })));
    expect(screen.queryByRole('dialog', { name: '处理未接受的行' })).not.toBeInTheDocument();
  });

  it('asks before replacing overlapping period windows instead of silently double-counting', async () => {
    let confirmCalls = 0;
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/imports/summary')) return jsonResponse({});
      if (path.endsWith('/content/imports')) return jsonResponse({ rows: [] });
      if (path.endsWith('/content/imports/check-file') && init?.method === 'POST') {
        return jsonResponse(importBatch({ id: 'IMPORT-PERIOD', requiresPeriodConfirmation: false, reportType: 'self_commerce_video_period', reportTypeLabel: '自营带货视频' }));
      }
      if (/\/content\/imports\/[^/]+\/confirm$/.test(path) && init?.method === 'POST') {
        confirmCalls += 1;
        const body = JSON.parse(String(init.body ?? '{}')) as { replaceOverlappingPeriods?: boolean };
        if (confirmCalls === 1) {
          expect(body.replaceOverlappingPeriods).toBeUndefined();
          return new Response(JSON.stringify({ error: { code: 'CONTENT_IMPORT_PERIOD_OVERLAP', message: '该统计周期与已确认的当前事实重叠。同时保留两份窗口会把同一实体重复计算；请改为不重叠的区间，或确认替换重叠窗口。' } }), { status: 409, headers: { 'content-type': 'application/json' } });
        }
        expect(body.replaceOverlappingPeriods).toBe(true);
        return jsonResponse({ ...importBatch({ id: 'IMPORT-PERIOD' }), status: 'confirmed', storageStage: 'raw_confirmed', confirmedAt: '2026-09-01T03:00:00.000Z' });
      }
      return jsonResponse([]);
    }) as typeof fetch;
    setRuntimePermissions(['content.view', 'content.sync.manage']);
    render(<NotificationProvider><ContentManagementPage route={routeDefinitions.find((item) => item.id === 'content-imports')!} /></NotificationProvider>);
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '自营视频-6至10月.xlsx')] } });
    expect(await screen.findByRole('alertdialog', { name: '周期窗口会重复计算' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '替换重叠窗口并导入' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/imports/IMPORT-PERIOD/confirm', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ replaceOverlappingPeriods: true })
    })));
  });

  it('fails closed for an unknown workbook without asking the operator to guess a template', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/content/imports/summary')) return jsonResponse({});
      if (url.pathname.endsWith('/content/imports')) return jsonResponse({ rows: [] });
      if (url.pathname.endsWith('/content/imports/check-file')) {
        return new Response(JSON.stringify({ error: { code: 'CONTENT_IMPORT_REPORT_UNRECOGNIZED', message: '文件表头不属于已验证的 11 种报表模板。' } }), { status: 422, headers: { 'content-type': 'application/json' } });
      }
      return jsonResponse([]);
    }) as typeof fetch;
    setRuntimePermissions(['content.view', 'content.sync.manage']); renderImports();
    await screen.findByRole('heading', { name: '手工样表导入' });
    fireEvent.change((await screen.findByLabelText('选择导入文件')), { target: { files: [new File(['x'], '待识别.xlsx')] } });
    expect(await screen.findByText('该文件未完成')).toBeInTheDocument();
    expect(screen.getByText('文件格式不在当前支持的内容报表范围内，请上传受支持平台导出的原始报表；请勿通过手动指定类型跳过格式核对。')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalledWith(expect.stringContaining('reportType='), expect.anything());
  });
});

const workspaceVideos = [
  { id: 'VIDEO-1', title: '新品成分讲解', accountId: 'ACCOUNT-1', accountName: '品牌官方号', creatorName: '', ownershipType: 'self_operated', productId: 'PRODUCT-1', productName: '产品甲', promotionScenes: ['新品冷启动'], labels: ['知识科普'], reviewStatus: 'reviewed', promotionStatus: 'organic', sourceKinds: ['manual'], identityStatus: 'confirmed', publishedAt: '2026-08-28T08:00:00.000Z', freshnessAt: '2026-08-30T08:00:00.000Z', coverage: 'partial', playCount: 1200, likeCount: 40, commentCount: 8, shareCount: 3, adSpendCents: 0, attributedPaymentCents: 0, paymentRoi: null },
  { id: 'VIDEO-2', title: '达人体验记录', accountId: 'ACCOUNT-2', accountName: '达人账号', creatorName: '达人甲', ownershipType: 'selected_alliance', productId: 'PRODUCT-1', productName: '产品甲', promotionScenes: ['达人种草', '新品冷启动'], labels: ['真实体验', '知识科普'], reviewStatus: 'pending', promotionStatus: 'pending_mapping', sourceKinds: ['manual', 'douyin_open'], identityStatus: 'pending', publishedAt: '2026-08-29T08:00:00.000Z', freshnessAt: '2026-08-30T08:00:00.000Z', coverage: 'partial', playCount: 800, likeCount: 20, commentCount: 5, shareCount: 2, adSpendCents: 10000, attributedPaymentCents: 24000, paymentRoi: 2.4 }
];

const workspaceDashboard = {
  summary: { videos: 2, accounts: 2, playCount: 2000, likeCount: 60, commentCount: 13, shareCount: 5, adSpendCents: 10000, attributedPaymentCents: 24000, paymentRoi: 2.4 },
  trend: [],
  groupRows: [{ key: 'PRODUCT-1', value: '产品甲', videos: 2, playCount: 2000, likeCount: 60, commentCount: 13, shareCount: 5, adSpendCents: 10000, attributedPaymentCents: 24000, paymentRoi: 2.4 }],
  rankings: workspaceVideos,
  freshness: { latestAt: new Date().toISOString() },
  coverage: { status: 'partial', note: '手工样例仅覆盖部分指标' },
  metricContext: {
    sourceKind: 'content_metric_daily', sourceKeys: ['manual'], reportTypes: [], reportTypeStatus: 'not_recorded', grains: ['daily'],
    businessDateStart: '2026-08-28', businessDateEnd: '2026-08-29', latestObservationAt: '2026-08-29', latestSnapshotAt: '2026-08-30T08:00:00.000Z',
    latestImportConfirmedAt: null, importConfirmationStatus: 'not_recorded', availabilityStatus: 'partial', continuityStatus: 'unknown',
    missingReasons: { reportTypes: '规范视频每日指标快照未持久化报表类型。', latestImportConfirmedAt: '规范视频每日指标快照未关联导入记录。', continuity: '当前字段覆盖状态不能证明业务日期之间每天都有数据。' }
  }
};

function installWorkspaceFetch() {
  globalThis.fetch = vi.fn(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/content/dashboard')) return jsonResponse(workspaceDashboard);
    if (path.endsWith('/content/videos')) return jsonResponse(workspaceVideos, { total: workspaceVideos.length, fieldAccess: { contentMetrics: true } });
    if (path.endsWith('/content/filter-options')) return jsonResponse({ accounts: [{ id: 'ACCOUNT-1', name: '品牌官方号' }], products: [{ id: 'PRODUCT-1', name: '产品甲' }], scenes: [{ id: 'SCENE-1', name: '新品冷启动' }], labels: [{ id: 'LABEL-1', name: '知识科普' }], sourceKinds: [{ id: 'manual', name: 'manual' }] });
    if (path.endsWith('/content/entities')) return jsonResponse({ rows: [{ id: 'CE-1', platform: '抖音', contentId: 'VIDEO-001', title: '新品成分讲解', publishedAt: '2026-08-20T08:00:00.000Z', latestObservedAt: '2026-08-31T10:00:00.000Z', sourceOrigins: ['抖音罗盘', '全域推广'], sourceReportTypes: ['自然作品', '全域视频日报'], ingestionMethod: 'Excel 导入', observationCount: 3, fields: { playCount: { key: 'playCount', label: '播放量', value: 1234, kind: 'metric', unit: 'count', sensitive: false, reportType: 'natural_works', sourceHeader: '播放量', observedAt: '2026-08-31T10:00:00.000Z', originPlatform: '抖音罗盘', sourceSystem: '罗盘' }, spend: { key: 'spend', label: '投放消耗', value: 34567, kind: 'metric', unit: 'cents', sensitive: true, reportType: 'full_domain_ad_video_daily', sourceHeader: '消耗', observedAt: '2026-08-31T10:00:00.000Z', originPlatform: '全域推广', sourceSystem: '巨量引擎' } } }], total: 1, page: 1, pageSize: 50, fieldDefinitions: [{ key: 'playCount', label: '播放量', kind: 'metric', unit: 'count', sensitive: false }, { key: 'spend', label: '投放消耗', kind: 'metric', unit: 'cents', sensitive: true }], unmatchedFactCount: 2, canViewSensitiveMetrics: true });
    if (path.endsWith('/content/saved-views') && init?.method === 'POST') return jsonResponse({ id: 'VIEW-1', name: '复盘视图' });
    if (path.endsWith('/content/saved-views')) return jsonResponse({ rows: [] });
    return jsonResponse([]);
  }) as typeof fetch;
}

function renderContentRoute(routeId: string) {
  const route = routeDefinitions.find((item) => item.id === routeId);
  if (!route) throw new Error(`${routeId} route is missing`);
  return render(<ContentManagementPage route={route} />);
}

describe('ContentManagementPage data workspace', () => {
  beforeEach(() => { clearApiGetCache(); configureApiClient({ baseUrl: 'http://content.test/api' }); installWorkspaceFetch(); setRuntimePermissions(['content.view', 'content.manage', 'content.metrics.field.view']); });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimePermissions([]); clearApiGetCache(); window.history.replaceState({}, '', '/'); });

  it('uses one shared analytics workspace with truthful empty trend and no platform connector surface', async () => {
    renderContentRoute('content-overview');

    expect(await screen.findByRole('heading', { name: '内容分析' })).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('搜索标题、视频标识或达人')).toBeInTheDocument();
    expect(screen.getByText('视频日指标快照截至')).toBeInTheDocument();
    expect(screen.getByText('指标数据口径').closest('[role="note"]')).toHaveTextContent('业务日期边界');
    expect(screen.getByText('指标数据口径').closest('[role="note"]')).toHaveTextContent('未证明连续');
    expect(screen.getByRole('button', { name: '查看已确认导入与来源明细' })).toBeInTheDocument();
    expect(screen.queryByText('已更新')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新数据' })).not.toHaveClass('ds-button--primary');
    expect(screen.getByText('导入包含日期的内容数据后，将在此展示变化趋势。')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '数据源状态' })).not.toBeInTheDocument();
    expect(screen.queryByText('平台授权')).not.toBeInTheDocument();
  });

  it('hydrates an identity-mapping task link into the canonical video list without a default date window', async () => {
    const previousUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', '/content/videos?identityStatus=unmatched');
    const view = renderContentRoute('content-videos');
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/videos?groupBy=product&identityStatus=unmatched&page=1&pageSize=50&sortBy=publishedAt&sortDirection=desc', expect.anything()));
    expect(screen.getByText('内容映射任务范围').closest('[role="note"]')).toHaveTextContent('视频条数与映射状态按同一口径计数；当前任务不限定发布时间。');
    expect(screen.getByText('新品成分讲解')).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get('identityStatus')).toBe('unmatched');
    fireEvent.click(screen.getByRole('button', { name: /更多筛选/ }));
    fireEvent.click(screen.getByRole('combobox', { name: '映射状态筛选' }));
    fireEvent.click(await screen.findByRole('option', { name: '待确认' }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('identityStatus')).toBe('pending'));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/videos?groupBy=product&identityStatus=pending&page=1&pageSize=50&sortBy=publishedAt&sortDirection=desc', expect.anything()));
    view.unmount();
    window.history.replaceState({}, '', previousUrl);
  });

  it('registers source-trace as a full server-filtered video-table view without removing legacy content views', async () => {
    const adapter: TablePreferenceAdapter = {
      load: async () => ({ columnOrder: [], sorts: [] }),
      reset: async () => null,
      save: async (_tableKey, value) => value,
      listViews: async () => ({ views: [], preferredViewId: null, preferredSource: 'legacy' })
    };
    setRuntimeUser({ id: 'CONTENT-1', name: '内容运营', label: '内容运营', roleId: 'content', source: 'real', permissions: ['content.view'] });
    window.history.replaceState({}, '', '/content/videos?identityStatus=unmatched');
    const view = render(<TablePreferenceProvider adapter={adapter}><ContentManagementPage route={routeDefinitions.find((item) => item.id === 'content-videos')!} /></TablePreferenceProvider>);

    expect(await screen.findByRole('combobox', { name: '选择表格视图' })).toBeInTheDocument();
    expect(screen.getByText('原内容视图')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: '选择表格视图' }), { target: { value: 'task.source-trace' } });

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/videos?groupBy=source&page=1&pageSize=50&sortBy=publishedAt&sortDirection=desc', expect.anything()));
    expect(screen.getByText('新品成分讲解')).toBeInTheDocument();
    view.unmount();
  });

  it('keeps work snapshots as paginated observations even when their metric is marked as a sum', async () => {
    const unknownWarnings = ['来源字段尚待确认。', '指定报表类型的数据尚未校验，请重新导入。', '周期或作品快照校验失败，请检查文件。', '部分记录不可相加，请核对来源字段。'];
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input)); const path = url.pathname;
      if (path.endsWith('/content/analysis/catalog')) return jsonResponse({ mappingVersion: 'map-v1', reportTypes: [{ reportType: 'self_commerce_video_period', label: '自营视频周期', originPlatform: '抖音罗盘', grain: 'work_snapshot', entityKind: 'work', dimensions: [], metrics: [{ key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }], factCount: 101, latestConfirmedAt: '2026-09-01T09:00:00.000Z' }] });
      if (path.endsWith('/content/analysis/facts')) return jsonResponse({ rows: [], total: 101, canViewSensitiveMetrics: true });
      if (path.endsWith('/content/analysis/summary')) { const page = Number(url.searchParams.get('page') ?? '1'); return jsonResponse({ selection: {}, metric: { key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }, coverage: { status: 'observed_only' }, totals: { value: null, entityCount: 101 }, series: [{ key: `CF-${page}`, label: `第 ${page} 页观测`, value: 58 }], seriesPagination: { page, pageSize: 100, total: 101, totalPages: 2, hasMore: page < 2 }, warnings: ['该报表是周期或作品快照，周期可能重叠；仅返回逐事实观测，未伪装为日趋势或跨周期求和。', '跨 reportType 默认不汇总；本结果仅包含指定报表类型。', ...unknownWarnings], canViewSensitiveMetrics: true }); }
      if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], rankings: [], freshness: {}, coverage: {} });
      if (path.endsWith('/content/videos')) return jsonResponse([], { total: 0 });
      if (path.endsWith('/content/filter-options')) return jsonResponse({});
      return jsonResponse([]);
    }) as typeof fetch;
    renderContentRoute('content-overview');

    await waitFor(() => expect(document.querySelector('.content-import-facts > .content-pagination')).toHaveTextContent('逐条观测：当前第 1 / 2 页，共 101 条；每页最多 100 条'));
    expect(screen.getByText('快照不可跨周期汇总')).toBeInTheDocument();
    const scopeNote = screen.getByText('仅含已导入数据，不代表平台全量；不同报表不合并。').closest('[role="note"]');
    expect(scopeNote?.querySelector('svg')).toBeNull();
    expect(screen.queryByRole('button', { name: '查看统计口径' })).not.toBeInTheDocument();
    for (const warning of unknownWarnings) expect(screen.getByText(warning).closest('[role="status"]')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '导入分组' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: '导入分组' })).toHaveTextContent('按对象');
    expect(screen.getByRole('heading', { name: '播放量逐条观测' })).toBeInTheDocument();
    expect(screen.queryByLabelText('导入数据播放量趋势图')).not.toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/content/analysis/summary?reportType=self_commerce_video_period&metricKey=views&groupBy=entity&page=1&pageSize=100'), expect.anything());
    fireEvent.click(screen.getByRole('button', { name: '下一页观测' }));
    await waitFor(() => expect(document.querySelector('.content-import-facts > .content-pagination')).toHaveTextContent('逐条观测：当前第 2 / 2 页，共 101 条；每页最多 100 条'));
    expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('groupBy=entity&page=2&pageSize=100'), expect.anything());
  });

  it('keeps same-day non-additive values as discrete observations instead of a time trend', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/analysis/catalog')) return jsonResponse({ mappingVersion: 'map-v1', reportTypes: [{ reportType: 'video_daily', label: '视频日报', originPlatform: '抖音罗盘', grain: 'daily', entityKind: 'work', dimensions: [], metrics: [{ key: 'completionRate', label: '完播率', unit: 'percent', aggregation: 'not_additive', sensitive: false }], factCount: 2, latestConfirmedAt: '2026-09-05T09:00:00.000Z' }] });
      if (path.endsWith('/content/analysis/facts')) return jsonResponse({ rows: [], total: 2, canViewSensitiveMetrics: true });
      if (path.endsWith('/content/analysis/summary')) return jsonResponse({ selection: {}, metric: { key: 'completionRate', label: '完播率', unit: 'percent', aggregation: 'not_additive', sensitive: false }, coverage: {}, totals: { value: null, entityCount: 2 }, series: [{ key: 'WORK-A', label: '2026-09-05 · 作品 A', value: 0.25 }, { key: 'WORK-B', label: '2026-09-05 · 作品 B', value: 0.5 }], warnings: ['指标“完播率”的聚合方式为 not_additive，多行结果不可相加。'], canViewSensitiveMetrics: true });
      if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], rankings: [], freshness: {}, coverage: {} });
      if (path.endsWith('/content/videos')) return jsonResponse([], { total: 0 });
      if (path.endsWith('/content/filter-options')) return jsonResponse({});
      return jsonResponse([]);
    }) as typeof fetch;
    renderContentRoute('content-overview');

    expect(await screen.findByRole('heading', { name: '完播率逐条观测' })).toBeInTheDocument();
    await waitFor(() => expect(chartCapture.options.get('导入数据完播率逐条观测图')).toBeDefined());
    expect(screen.queryByRole('heading', { name: '完播率趋势' })).not.toBeInTheDocument();
    const option = chartCapture.options.get('导入数据完播率逐条观测图');
    const resolved = typeof option === 'function' ? option(chartTheme) : option;
    const chart = resolved as { series: Array<{ data: Array<number | null>; smooth?: boolean; type: string }>; xAxis: { data: string[] } };
    expect(chart.series).toEqual([expect.objectContaining({ data: [0.25, 0.5], type: 'bar' })]);
    expect(chart.series[0].smooth).toBe(false);
    expect(chart.xAxis.data).toEqual(['2026-09-05 · 作品 A', '2026-09-05 · 作品 B']);
  });

  it('names an additive entity grouping as an object comparison and keeps its bars discrete', async () => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = new URL(String(input)); const path = url.pathname;
      if (path.endsWith('/content/analysis/catalog')) return jsonResponse({ mappingVersion: 'map-v1', reportTypes: [{ reportType: 'material_daily', label: '素材日报', originPlatform: '巨量引擎', grain: 'daily', entityKind: 'material', dimensions: [], metrics: [{ key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }], factCount: 2, latestConfirmedAt: '2026-09-05T09:00:00.000Z' }] });
      if (path.endsWith('/content/analysis/facts')) return jsonResponse({ rows: [], total: 2, canViewSensitiveMetrics: true });
      if (path.endsWith('/content/analysis/summary')) return jsonResponse({ selection: {}, metric: { key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false }, coverage: {}, totals: { value: 300, entityCount: 2 }, series: url.searchParams.get('groupBy') === 'entity' ? [{ key: 'MATERIAL-A', label: '素材 A', value: 100 }, { key: 'MATERIAL-B', label: '素材 B', value: 200 }] : [{ key: '2026-09-05', label: '2026-09-05', value: 300 }], warnings: [], canViewSensitiveMetrics: true });
      if (path.endsWith('/content/dashboard')) return jsonResponse({ summary: {}, trend: [], groupRows: [], rankings: [], freshness: {}, coverage: {} });
      if (path.endsWith('/content/videos')) return jsonResponse([], { total: 0 });
      if (path.endsWith('/content/filter-options')) return jsonResponse({});
      return jsonResponse([]);
    }) as typeof fetch;
    renderContentRoute('content-overview');
    await screen.findByRole('heading', { name: '播放量趋势' });
    fireEvent.click(screen.getByRole('combobox', { name: '导入分组' }));
    fireEvent.click(await screen.findByRole('option', { name: '按对象' }));

    expect(await screen.findByRole('heading', { name: '播放量对象对比' })).toBeInTheDocument();
    await waitFor(() => expect(chartCapture.options.get('导入数据播放量对象对比图')).toBeDefined());
    const option = chartCapture.options.get('导入数据播放量对象对比图');
    const resolved = typeof option === 'function' ? option(chartTheme) : option;
    const chart = resolved as { series: Array<{ data: Array<number | null>; smooth?: boolean; type: string }> };
    expect(chart.series).toEqual([expect.objectContaining({ data: [100, 200], type: 'bar' })]);
    expect(chart.series[0].smooth).toBe(false);
  });

  it('renders a content database keyed by fixed content ID and keeps raw facts as an audit section', async () => {
    const { container } = renderContentRoute('content-videos');

    expect(await screen.findByRole('heading', { name: '内容数据库' })).toBeInTheDocument();
    expect(screen.getByText('新品成分讲解')).toBeInTheDocument();
    expect(screen.queryByText('VIDEO-001')).not.toBeInTheDocument();
    expect(screen.getByText('抖音罗盘、全域推广')).toBeInTheDocument();
    expect(screen.getByText('Excel 导入')).toBeInTheDocument();
    expect(screen.getByText(/2 条记录缺少内容标识/)).toBeInTheDocument();
    expect(container.querySelectorAll('table')).toHaveLength(1);
    expect(screen.queryByText('已完成身份关联的视频主表')).not.toBeInTheDocument();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise; });
  return { promise, resolve, reject };
}

function dashboardResponse(title: string) {
  return jsonResponse({ summary: { videos: 1, accounts: 1, playCount: 100, likeCount: 10, commentCount: 2, shareCount: 1 }, trend: [], groupRows: [], rankings: [{ id: title, title, ownership: 'self_operated' }], freshness: {}, coverage: {} });
}

describe('内容请求竞态', () => {
  beforeEach(() => { clearApiGetCache(); configureApiClient({ baseUrl: 'http://content.test/api' }); setRuntimePermissions(['content.view', 'content.manage', 'content.metrics.field.view']); });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimePermissions([]); clearApiGetCache(); window.history.replaceState({}, '', '/'); });

  it.each(['success', 'failure'])('hides prior metric values, chart and pagination while the next metric is pending (%s)', async (outcome) => {
    const pending = deferred<Response>();
    const metrics = [
      { key: 'views', label: '播放量', unit: 'count', aggregation: 'sum', sensitive: false },
      { key: 'interactions', label: '互动量', unit: 'count', aggregation: 'sum', sensitive: false }
    ];
    const summary = (index: number, value: number) => jsonResponse({
      selection: {}, metric: metrics[index], coverage: {}, totals: { value, entityCount: 101 },
      series: [{ key: '2026-09-05', label: '2026-09-05', value }],
      seriesPagination: { page: 1, pageSize: 100, total: 101, totalPages: 2, hasMore: true },
      warnings: [], canViewSensitiveMetrics: true
    });
    globalThis.fetch = vi.fn((input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/content/analysis/catalog')) return Promise.resolve(jsonResponse({ mappingVersion: 'map-v1', reportTypes: [{ reportType: 'ad_material_daily', label: '素材日报', grain: 'daily', entityKind: 'material', dimensions: [], metrics, factCount: 101 }] }));
      if (url.pathname.endsWith('/content/analysis/summary')) return url.searchParams.get('metricKey') === 'interactions' ? pending.promise : Promise.resolve(summary(0, 314));
      if (url.pathname.endsWith('/content/analysis/facts')) return Promise.resolve(jsonResponse({ rows: [], total: 101, page: 1, pageSize: 100, canViewSensitiveMetrics: true }));
      if (url.pathname.endsWith('/content/dashboard')) return Promise.resolve(dashboardResponse('内容排名'));
      if (url.pathname.endsWith('/content/videos')) return Promise.resolve(jsonResponse([], { total: 0 }));
      return Promise.resolve(jsonResponse({}));
    }) as typeof fetch;
    renderContentRoute('content-overview');
    await screen.findByRole('heading', { name: '播放量趋势' });
    const section = screen.getByRole('heading', { name: '报表数据分析' }).closest('section')!;
    expect(within(section).getByText('314')).toBeInTheDocument();
    expect(within(section).getByText(/逐条观测：当前第/)).toBeInTheDocument();

    fireEvent.click(within(section).getByRole('combobox', { name: '导入指标' }));
    fireEvent.click(await screen.findByRole('option', { name: '互动量' }));
    expect(await within(section).findByText('正在加载导入事实分析')).toBeInTheDocument();
    expect(within(section).queryByText('314')).not.toBeInTheDocument();
    expect(within(section).queryByLabelText('导入数据播放量趋势图')).not.toBeInTheDocument();
    expect(within(section).queryByLabelText('导入数据互动量趋势图')).not.toBeInTheDocument();
    expect(within(section).queryByText(/逐条观测：当前第/)).not.toBeInTheDocument();

    await act(async () => { if (outcome === 'success') pending.resolve(summary(1, 926)); else pending.reject(new Error('当前指标失败')); });
    if (outcome === 'success') {
      expect(await within(section).findByText('926')).toBeInTheDocument();
      expect(within(section).getByRole('heading', { name: '互动量趋势' })).toBeInTheDocument();
    } else {
      expect(await screen.findByText('导入事实分析不可用')).toBeInTheDocument();
      expect(screen.queryByText('314')).not.toBeInTheDocument();
    }
  });

  it('hides the prior fact page and pagination while a different product filter loads', async () => {
    installImportedFactTableFetch(false);
    const previousFetch = globalThis.fetch;
    const pending = deferred<Response>();
    globalThis.fetch = vi.fn((input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/content/analysis/facts') && url.searchParams.get('productStatus') === 'unlinked') return pending.promise;
      return previousFetch(input, init);
    }) as typeof fetch;
    renderContentRoute('content-videos');
    await screen.findByRole('columnheader', { name: /产品中心产品/ });
    const section = screen.getByRole('heading', { name: '来源数据明细' }).closest('section')!;
    expect(within(section).getByText(/来源数据：当前第/)).toBeInTheDocument();
    fireEvent.click(within(section).getByRole('combobox', { name: '关联状态筛选' }));
    fireEvent.click(await screen.findByRole('option', { name: '仅待关联' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('productStatus=unlinked'), expect.anything()));
    expect(within(section).queryByText(/来源数据：当前第/)).not.toBeInTheDocument();
    expect(within(section).queryByText('本地验收素材')).not.toBeInTheDocument();
    await act(async () => { pending.resolve(jsonResponse({ rows: [], total: 0, page: 1, pageSize: 100, canViewSensitiveMetrics: false })); });
    expect(await within(section).findByText('当前筛选范围暂无来源数据')).toBeInTheDocument();
  });

  it('keeps the latest resource request and clears prior data when the current request fails', async () => {
    const staleDashboard = deferred<Response>();
    const currentDashboard = deferred<Response>();
    let dashboardRequestCount = 0;
    globalThis.fetch = vi.fn((input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/content/dashboard')) {
        dashboardRequestCount += 1;
        if (dashboardRequestCount === 2) return staleDashboard.promise;
        if (dashboardRequestCount === 3) return currentDashboard.promise;
        if (dashboardRequestCount === 4) return Promise.reject(new Error('当前请求失败'));
        return Promise.resolve(dashboardResponse('基线排名'));
      }
      if (url.pathname.endsWith('/content/videos')) return Promise.resolve(jsonResponse([], { total: 0 }));
      if (url.pathname.endsWith('/content/filter-options')) return Promise.resolve(jsonResponse({}));
      return Promise.resolve(jsonResponse({ rows: [] }));
    }) as typeof fetch;

    renderContentRoute('content-overview');
    expect(await screen.findByText('基线排名')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '刷新数据' }));
    await waitFor(() => expect(dashboardRequestCount).toBe(2));
    fireEvent.click(screen.getByRole('button', { name: '刷新数据' }));
    expect(await screen.findByText('正在汇总内容数据')).toBeInTheDocument();

    await act(async () => { staleDashboard.reject(new Error('旧请求失败')); await Promise.resolve(); });
    expect(screen.getByText('正在汇总内容数据')).toBeInTheDocument();
    expect(screen.queryByText('旧请求失败')).not.toBeInTheDocument();
    await act(async () => { currentDashboard.resolve(dashboardResponse('最新请求排名')); await Promise.resolve(); });
    expect(await screen.findByText('最新请求排名')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '刷新数据' }));
    expect(await screen.findByText('内容数据暂时无法加载。')).toBeInTheDocument();
    expect(screen.queryByText('最新请求排名')).not.toBeInTheDocument();
  });

  it('does not let an earlier drawer request replace the newly selected video', async () => {
    const oldVideo = deferred<Response>();
    const newVideo = deferred<Response>();
    globalThis.fetch = vi.fn((input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/content/dashboard')) return Promise.resolve(dashboardResponse('任务概览'));
      if (url.pathname.endsWith('/content/videos')) return Promise.resolve(jsonResponse([{ id: 'OLD', title: '旧视频', ownership: 'self_operated' }, { id: 'NEW', title: '新视频', ownership: 'self_operated' }], { total: 2 }));
      if (url.pathname.endsWith('/content/videos/OLD')) return oldVideo.promise;
      if (url.pathname.endsWith('/content/videos/NEW')) return newVideo.promise;
      if (url.pathname.endsWith('/content/filter-options')) return Promise.resolve(jsonResponse({}));
      if (url.pathname.endsWith('/content/saved-views')) return Promise.resolve(jsonResponse({ rows: [] }));
      return Promise.resolve(jsonResponse({ rows: [] }));
    }) as typeof fetch;
    window.history.replaceState({}, '', '/content/videos?identityStatus=unmatched');

    renderContentRoute('content-videos');
    fireEvent.click(await screen.findByText('旧视频'));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/videos/OLD', expect.anything()));
    fireEvent.click(screen.getByText('新视频'));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/videos/NEW', expect.anything()));
    await act(async () => { newVideo.resolve(jsonResponse({ id: 'NEW', title: '新视频', ownership: 'self_operated', note: '新运营备注' })); await Promise.resolve(); });
    expect(await screen.findByDisplayValue('新运营备注')).toBeInTheDocument();

    await act(async () => { oldVideo.reject(new Error('旧详情失败')); await Promise.resolve(); });
    expect(screen.getByDisplayValue('新运营备注')).toBeInTheDocument();
    expect(screen.queryByText('旧详情失败')).not.toBeInTheDocument();
  });

  it('ignores a replaced full-detail request after the current detail succeeds', async () => {
    const oldVideo = deferred<Response>();
    const newVideo = deferred<Response>();
    globalThis.fetch = vi.fn((input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/content/videos/OLD')) return oldVideo.promise;
      if (path.endsWith('/content/videos/NEW')) return newVideo.promise;
      return Promise.resolve(jsonResponse({}));
    }) as typeof fetch;
    const baseRoute = routeDefinitions.find((item) => item.id === 'content-videos');
    if (!baseRoute) throw new Error('content-videos route is missing');
    const view = render(<ContentManagementPage route={{ ...baseRoute, id: 'content-video-detail', path: '/content/videos/OLD' }} />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/videos/OLD', expect.anything()));
    view.rerender(<ContentManagementPage route={{ ...baseRoute, id: 'content-video-detail', path: '/content/videos/NEW' }} />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/videos/NEW', expect.anything()));
    await act(async () => { newVideo.resolve(jsonResponse({ id: 'NEW', title: '新详情视频', ownership: 'self_operated', productName: '新详情产品' })); await Promise.resolve(); });
    expect(await screen.findByText('新详情产品')).toBeInTheDocument();

    await act(async () => { oldVideo.reject(new Error('旧完整详情失败')); await Promise.resolve(); });
    expect(screen.getByText('新详情产品')).toBeInTheDocument();
    expect(screen.queryByText('旧完整详情失败')).not.toBeInTheDocument();
  });

  it('does not update a full-detail view after it unmounts', async () => {
    const pendingVideo = deferred<Response>();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    globalThis.fetch = vi.fn(() => pendingVideo.promise) as typeof fetch;
    const baseRoute = routeDefinitions.find((item) => item.id === 'content-videos');
    if (!baseRoute) throw new Error('content-videos route is missing');
    const view = render(<ContentManagementPage route={{ ...baseRoute, id: 'content-video-detail', path: '/content/videos/OLD' }} />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    view.unmount();
    await act(async () => { pendingVideo.reject(new Error('卸载后的详情失败')); await Promise.resolve(); });
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

function installProductWorkbenchFetch() {
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    if (path.endsWith('/content/product-workbench')) {
      const selected = url.searchParams.get('productId') === 'P-1';
      return jsonResponse({
        product: selected ? { productId: 'P-1', productCode: 'P-1', productName: '山药米饮店品' } : null,
        products: [{ productId: 'P-1', productCode: 'P-1', productName: '山药米饮店品' }],
        panes: {
          videos: { total: selected ? 1 : 0, rows: selected ? [{ id: 'CV-LINKED', title: '已绑定产品视频', ownershipType: 'self_operated' }] : [] },
          materials: { total: selected ? 1 : 0, rows: selected ? [{ objectKind: 'material', objectKey: 'materialid=WB-MAT', entityName: '工作台素材', lastObservedOn: '2026-08-01', originPlatform: '巨量引擎', factCount: 1 }] : [] },
          plans: { total: 0, rows: [] }
        },
        queue: {
          videos: { total: 1, rows: [{ id: 'CV-UNLINKED', title: '待关联店品视频', ownershipType: 'self_operated', shopProductId: 'SHOP-SAME-NAME', shopProductName: '山药米饮店品', suggestedProductId: 'P-1', suggestedProductName: '山药米饮店品' }] },
          materials: { total: 0, rows: [] },
          plans: { total: 1, rows: [{ objectKind: 'plan', objectKey: 'planid=WB-PLAN', entityName: '工作台计划', lastObservedOn: '2026-08-01', factCount: 1 }] }
        },
        shopProducts: { total: 1, rows: [{ shopProductId: 'SHOP-SAME-NAME', shopProductName: '山药米饮店品', status: 'unmapped', productId: null, unlinkedVideoCount: 1, factCount: 1 }] }
      });
    }
    if (path.endsWith('/content/shop-product-maps') && init?.method === 'PATCH') {
      return jsonResponse({ shopProductId: 'SHOP-SAME-NAME', productId: 'P-1', productName: '山药米饮店品', status: 'confirmed' });
    }
    if (path.includes('/content/videos/') && init?.method === 'PATCH') {
      return jsonResponse({ id: 'CV-UNLINKED', title: '待关联店品视频', productId: 'P-1' });
    }
    if (path.includes('/content/videos/')) return jsonResponse({ id: 'CV-UNLINKED', title: '待关联店品视频', productId: 'P-1', metrics: {} });
    if (path.endsWith('/content/object-classifications') && init?.method === 'PATCH') {
      return jsonResponse({ objectKind: 'plan', objectKey: 'planid=WB-PLAN', productId: 'P-1', productName: '山药米饮店品' });
    }
    return jsonResponse([]);
  }) as typeof fetch;
}

describe('ContentManagementPage product workbench', () => {
  beforeEach(() => { clearApiGetCache(); configureApiClient({ baseUrl: 'http://content.test/api' }); installProductWorkbenchFetch(); setRuntimePermissions(['content.view', 'content.manage']); });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimePermissions([]); clearApiGetCache(); });

  it('shows three separate panes after a product is selected and does not invent a combined total', async () => {
    renderContentRoute('content-products');
    expect(await screen.findByRole('heading', { name: '产品工作台' })).toBeInTheDocument();
    expect(screen.getByText('视频、素材和投放计划不跨表汇总；店品映射需人工确认。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: '产品中心产品' }));
    fireEvent.click(await screen.findByRole('option', { name: '山药米饮店品 · P-1' }));
    expect(await screen.findByRole('heading', { name: '视频（1）' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '素材（1）' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '计划（0）' })).toBeInTheDocument();
    expect(screen.getByText('已绑定产品视频')).toBeInTheDocument();
    expect(screen.getByText('工作台素材')).toBeInTheDocument();
    expect(screen.queryByText('合计 2')).not.toBeInTheDocument();
    expect(screen.getByText('待关联队列')).toBeInTheDocument();
    expect(screen.getByText('工作台计划')).toBeInTheDocument();
    expect(screen.queryByText('SHOP-SAME-NAME')).not.toBeInTheDocument();
  });

  it('confirms a same-name shop product only after an explicit map save, then applies the video suggestion separately', async () => {
    renderContentRoute('content-products');
    expect(await screen.findByRole('combobox', { name: '店品 山药米饮店品 映射产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: '店品 山药米饮店品 映射产品' }));
    fireEvent.click(await screen.findByRole('option', { name: '山药米饮店品 · P-1' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/shop-product-maps', expect.objectContaining({ method: 'PATCH' })));
    fireEvent.click(await screen.findByRole('button', { name: '应用建议 · 山药米饮店品' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://content.test/api/content/videos/CV-UNLINKED', expect.objectContaining({ method: 'PATCH' })));
  });

  it('keeps shop-product mapping read-only without content.manage', async () => {
    setRuntimePermissions(['content.view']);
    renderContentRoute('content-products');
    expect(await screen.findByRole('heading', { name: '店品建议映射' })).toBeInTheDocument();
    expect(screen.queryByText('SHOP-SAME-NAME')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '店品 山药米饮店品 映射产品' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /应用建议/ })).not.toBeInTheDocument();
  });
});
