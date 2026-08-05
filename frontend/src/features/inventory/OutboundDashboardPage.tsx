import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, FileUp, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import {
  AppShell,
  Button,
  DataTable,
  DatePicker,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  LoadingState,
  MoneyText,
  NoPermissionState,
  PageHeader,
  SegmentedControl,
  Select,
  Tabs,
  writePermissionDisabledReason
} from '@ds';
import type { Column, DateRangePrecision, DateRangeValue } from '@ds';
import { getRuntimePermissions, hasAnyPermission } from '@lib/permission';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import {
  getOutboundDashboardSummary,
  getSalesDataWorkspaceAmounts,
  listOutboundDashboardFilters,
  listOutboundDashboardProduct,
  listOutboundDashboardShopSku,
  listOutboundDashboardSku,
  listOutboundDashboardWarehouse,
  type OutboundDashboardFilterOptions,
  type OutboundDashboardFilters,
  type OutboundDashboardGranularity,
  type OutboundDashboardSummary,
  type OutboundImportPreview,
  type OutboundProductRow,
  type OutboundShopSkuRow,
  type OutboundSkuRow,
  type OutboundWarehouseRow,
  type SalesDataWorkspaceAmounts
} from '../../api/services/outbound';
import { OutboundImportWorkspace } from './OutboundImportPage';
import { GoodsCorrectionWorkspace } from './GoodsCorrectionWorkspace';
import './OutboundPages.css';

export type OutboundDashboardKind = 'shop-sku' | 'sku' | 'product';
type WorkspaceView = 'overview' | 'details' | 'corrections';
type RankingKind = 'sku' | 'shop' | 'warehouse';
type RankingMetric = 'quantity' | 'amount';
type TrendMetric = 'all' | 'quantity' | 'amount';
type DashboardRow = OutboundShopSkuRow | OutboundSkuRow | OutboundProductRow;

type WorkspaceResource = {
  loading: boolean;
  loaded: boolean;
  error: string | null;
  summary: OutboundDashboardSummary;
  trendRows: OutboundSkuRow[];
  skuRows: OutboundSkuRow[];
  shopRows: OutboundShopSkuRow[];
  warehouseRows: OutboundWarehouseRow[];
  detailRows: DashboardRow[];
  amounts: SalesDataWorkspaceAmounts | null;
};

type RankingRow = { id: string; name: string; quantity: number; amountCents: number };
type TrendRow = { id: string; periodLabel: string; periodStart: string; quantity: number; amountCents: number };
type EnrichedDashboardRow = DashboardRow & { id: string; salesAmount?: number; reconciliationStatus?: string };

const emptySummary: OutboundDashboardSummary = {
  totalQuantity: 0,
  goodsCount: 0,
  shopsCount: 0,
  warehousesCount: 0,
  latestOutboundDate: '',
  latestConfirmedAt: ''
};

const emptyResource: WorkspaceResource = {
  loading: true,
  loaded: false,
  error: null,
  summary: emptySummary,
  trendRows: [],
  skuRows: [],
  shopRows: [],
  warehouseRows: [],
  detailRows: [],
  amounts: null
};

const workspaceTabs = [
  { key: 'overview', label: '概览' },
  { key: 'details', label: '明细' },
  { key: 'corrections', label: '待校正' }
];

const dimensionOptions = [
  { value: 'sku', label: '货品' },
  { value: 'product', label: '组成产品' },
  { value: 'shop-sku', label: '店铺 × 货品' }
];

const rankingOptions = [
  { value: 'sku', label: '货品' },
  { value: 'shop', label: '店铺' },
  { value: 'warehouse', label: '仓库' }
];

const rankingMetricOptions = [
  { value: 'quantity', label: '销量' },
  { value: 'amount', label: '销售金额' }
];

const trendMetricOptions = [
  { value: 'all', label: '全部' },
  { value: 'quantity', label: '销量' },
  { value: 'amount', label: '销售金额' }
];

const granularityOptions = [
  { value: 'day', label: '按日' },
  { value: 'week', label: '按周' },
  { value: 'biweek', label: '按双周' },
  { value: 'month', label: '按月' },
  { value: 'quarter', label: '按季度' },
  { value: 'year', label: '按年' }
];

function navigateOutboundPage(href: string) {
  window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
}

function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function currentMonthRange(): DateRangeValue {
  const now = new Date();
  return {
    from: formatLocalDate(new Date(now.getFullYear(), now.getMonth(), 1)),
    to: formatLocalDate(new Date(now.getFullYear(), now.getMonth() + 1, 0))
  };
}

function isDashboardKind(value: string | null): value is OutboundDashboardKind {
  return value === 'shop-sku' || value === 'sku' || value === 'product';
}

function isWorkspaceView(value: string | null): value is WorkspaceView {
  return value === 'overview' || value === 'details' || value === 'corrections';
}

function isRankingKind(value: string | null): value is RankingKind {
  return value === 'sku' || value === 'shop' || value === 'warehouse';
}

function isOverviewGranularity(value: string | null): value is Exclude<OutboundDashboardGranularity, 'total'> {
  return value === 'day' || value === 'week' || value === 'biweek' || value === 'month' || value === 'quarter' || value === 'year';
}

function initialFilters(): OutboundDashboardFilters {
  const params = new URLSearchParams(window.location.search);
  const granularity = params.get('granularity');
  const monthRange = currentMonthRange();
  return {
    dateFrom: params.get('dateFrom') ?? monthRange.from,
    dateTo: params.get('dateTo') ?? monthRange.to,
    warehouseId: params.get('warehouseId') ?? '',
    shopId: params.get('shopId') ?? '',
    salesUnitId: params.get('salesUnitId') ?? '',
    granularity: isOverviewGranularity(granularity) ? granularity : 'month'
  };
}

function initialView(): WorkspaceView {
  const view = new URLSearchParams(window.location.search).get('view');
  return isWorkspaceView(view) ? view : 'overview';
}

function initialKind(): OutboundDashboardKind {
  const params = new URLSearchParams(window.location.search);
  const dimension = params.get('dimension') ?? params.get('tab');
  return isDashboardKind(dimension) ? dimension : 'sku';
}

function initialRanking(): RankingKind {
  const value = new URLSearchParams(window.location.search).get('ranking');
  return isRankingKind(value) ? value : 'sku';
}

function queryState() {
  return new URLSearchParams(window.location.search).get('state');
}

function numberValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function textValue(value: unknown, fallback = '未关联') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function formatQuantity(value: number) {
  return value.toLocaleString('zh-CN');
}

function formatCurrency(valueCents: number) {
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', minimumFractionDigits: 2 }).format(valueCents / 100);
}

function formatDateTime(value: string) {
  if (!value) return '尚无确认记录';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).format(parsed);
}

function periodLabel(row: { periodStart?: string; periodEnd?: string }, granularity: OutboundDashboardGranularity) {
  if (!row.periodStart) return '所选区间';
  if (granularity === 'day') return row.periodStart;
  if (granularity === 'month') return row.periodStart.slice(0, 7);
  if (granularity === 'quarter') return `${row.periodStart.slice(0, 4)} 年第 ${Math.floor((Number(row.periodStart.slice(5, 7)) - 1) / 3) + 1} 季度`;
  if (granularity === 'year') return `${row.periodStart.slice(0, 4)} 年`;
  return row.periodEnd && row.periodEnd !== row.periodStart
    ? `${row.periodStart.slice(5)} 至 ${row.periodEnd.slice(5)}`
    : row.periodStart;
}

function rowId(row: DashboardRow, index: number) {
  const period = row.periodStart ?? 'total';
  if ('shopId' in row) return `${period}-${row.shopId ?? 'shop'}-${row.salesUnitId ?? 'sku'}-${index}`;
  if ('productId' in row) return `${period}-${row.productId}-${index}`;
  return `${period}-${row.salesUnitId ?? 'sku'}-${index}`;
}

function endpointForKind(kind: OutboundDashboardKind, filters: OutboundDashboardFilters) {
  if (kind === 'product') return listOutboundDashboardProduct(filters);
  if (kind === 'shop-sku') return listOutboundDashboardShopSku(filters);
  return listOutboundDashboardSku(filters);
}

function columnsForKind(kind: OutboundDashboardKind, granularity: OutboundDashboardGranularity, canViewAmounts: boolean): Array<Column<EnrichedDashboardRow>> {
  const periodColumn: Array<Column<EnrichedDashboardRow>> = [
    { key: 'periodStart', title: granularity === 'day' ? '日期' : '统计周期', width: granularity === 'day' || granularity === 'month' ? 132 : 188, render: (row) => periodLabel(row, granularity) }
  ];
  if (kind === 'product') {
    return [
      ...periodColumn,
      { key: 'productCode', title: '组成产品编码', width: 168, render: (row) => textValue((row as OutboundProductRow).productCode) },
      { key: 'productName', title: '组成产品', render: (row) => textValue((row as OutboundProductRow).productName) },
      { key: 'quantity', title: '组成产品出库量', type: 'quantity', sortable: true, width: 156 }
    ];
  }
  if (kind === 'shop-sku') {
    return [
      ...periodColumn,
      { key: 'shop', title: '店铺', render: (row) => textValue((row as OutboundShopSkuRow).shop), sortable: true },
      { key: 'salesUnitCode', title: '货品编号', width: 160, render: (row) => textValue((row as OutboundShopSkuRow).salesUnitCode), sortable: true },
      { key: 'salesUnitName', title: '货品名称', render: (row) => textValue((row as OutboundShopSkuRow).salesUnitName) },
      { key: 'quantity', title: '销量', type: 'quantity', sortable: true, width: 112 },
      ...(canViewAmounts ? [
        { key: 'salesAmount', title: '销售金额', type: 'money' as const, sortable: true, width: 148 },
        { key: 'reconciliationStatus', title: '金额状态', width: 116, render: (row: EnrichedDashboardRow) => row.reconciliationStatus ?? '—' }
      ] : [])
    ];
  }
  return [
    ...periodColumn,
    { key: 'salesUnitCode', title: '货品编号', width: 168, render: (row) => textValue((row as OutboundSkuRow).salesUnitCode), sortable: true },
    { key: 'salesUnitName', title: '货品名称', render: (row) => textValue((row as OutboundSkuRow).salesUnitName) },
    { key: 'quantity', title: '销量', type: 'quantity', sortable: true, width: 112 },
    ...(canViewAmounts ? [
      { key: 'salesAmount', title: '销售金额', type: 'money' as const, sortable: true, width: 148 },
      { key: 'reconciliationStatus', title: '金额状态', width: 116, render: (row: EnrichedDashboardRow) => row.reconciliationStatus ?? '—' }
    ] : [])
  ];
}

function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AppShell activeCenter="sales" activePage="sales-volume" navModel={appNavCenters} permissions={getRuntimePermissions()}>
      {children}
    </AppShell>
  );
}

function StatePage({ state }: { state: string | null }) {
  if (state === 'loading') {
    return <DashboardShell><div className="outbound-page"><LoadingState label="正在加载销售数据" description="正在读取销量与导入金额。" skeleton={{ rows: 8, variant: 'table' }} /></div></DashboardShell>;
  }
  if (state === 'error') return <DashboardShell><ErrorState description="销售数据加载失败" errorCode="OUTBOUND_DASHBOARD_ERROR" /></DashboardShell>;
  if (state === 'empty') return <DashboardShell><EmptyState description="当前筛选条件下没有仓库出库记录。" title="暂无销售数据" /></DashboardShell>;
  return null;
}

function FilterPanel({
  filters,
  onChange,
  onClear,
  onGranularityChange,
  onRangeChange,
  options
}: {
  filters: OutboundDashboardFilters;
  onChange: (key: keyof OutboundDashboardFilters, value: string) => void;
  onClear: () => void;
  onGranularityChange: (value: string) => void;
  onRangeChange: (value: DateRangeValue) => void;
  options: OutboundDashboardFilterOptions;
}) {
  const precision: DateRangePrecision = filters.granularity === 'biweek'
    || filters.granularity === 'month'
    || filters.granularity === 'quarter'
    || filters.granularity === 'year'
    ? filters.granularity
    : 'week';
  return (
    <section className="sales-volume__filter-bar" aria-label="销售数据筛选">
      <label className="outbound-page__field outbound-page__field--date-range">
        <span className="ds-visually-hidden">统计日期</span>
        <DatePicker
          ariaLabel="统计日期"
          autoCompleteWeek
          mode="range"
          onExactRangeApply={() => onGranularityChange('day')}
          onPrecisionChange={onGranularityChange}
          onValueChange={onRangeChange}
          precision={precision}
          precisionOptions={['week', 'biweek', 'month', 'quarter', 'year']}
          precisionSelection
          value={{ from: filters.dateFrom ?? '', to: filters.dateTo ?? '' }}
        />
      </label>
      <Select ariaLabel="仓库" onValueChange={(value) => onChange('warehouseId', value)} options={options.warehouses.map((item) => ({ label: item.name, value: item.id }))} placeholder="全部仓库" value={filters.warehouseId ?? ''} />
      <Select ariaLabel="店铺" onValueChange={(value) => onChange('shopId', value)} options={options.shops.map((item) => ({ label: item.name, value: item.id }))} placeholder="全部店铺" value={filters.shopId ?? ''} />
      <Select ariaLabel="货品" onValueChange={(value) => onChange('salesUnitId', value)} options={options.salesUnits.map((item) => ({ label: item.name, value: item.id }))} placeholder="全部货品" value={filters.salesUnitId ?? ''} />
      <Button onClick={onClear} variant="ghost">清空筛选</Button>
    </section>
  );
}

function SummaryBand({ summary, amounts, canViewAmounts }: { summary: OutboundDashboardSummary; amounts: SalesDataWorkspaceAmounts | null; canViewAmounts: boolean }) {
  const items = [
    { label: '已对账金额', value: canViewAmounts && amounts ? <MoneyText value={amounts.summary.confirmedAmountCents / 100} /> : '—' },
    { label: '待确认金额', value: canViewAmounts && amounts ? <MoneyText value={amounts.summary.pendingAmountCents / 100} /> : '—' },
    { label: '货品数', value: formatQuantity(summary.goodsCount) },
    { label: '店铺数', value: formatQuantity(summary.shopsCount) }
  ];
  return (
    <section className="sales-volume__summary" aria-label="销售数据汇总">
      <div className="sales-volume__summary-primary">
        <span>销量（出库量）</span>
        <strong>{formatQuantity(summary.totalQuantity)}</strong>
        <small>件 · 最近确认 {formatDateTime(summary.latestConfirmedAt)}</small>
      </div>
      <div className="sales-volume__summary-primary sales-volume__summary-primary--amount">
        <span>销售金额</span>
        <strong>{canViewAmounts && amounts ? <MoneyText value={amounts.summary.salesAmountCents / 100} /> : '权限受限'}</strong>
        <small>{canViewAmounts && amounts ? '来自导入文件中的有效金额快照' : '需要 sales.view 权限'}</small>
      </div>
      {items.map((item) => <div className="sales-volume__summary-item" key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}
    </section>
  );
}

function SalesTrend({ data, granularity, metric, canViewAmounts, onGranularity, onMetric }: { data: TrendRow[]; granularity: string; metric: TrendMetric; canViewAmounts: boolean; onGranularity: (value: string) => void; onMetric: (value: string) => void }) {
  return (
    <section className="sales-volume__panel sales-volume__trend-panel">
      <div className="sales-volume__panel-header">
        <div><h2>销售趋势</h2><p>销量按出库日期统计；金额来自导入文件并区分对账状态。</p></div>
        <div className="sales-volume__panel-actions">
          {canViewAmounts ? <SegmentedControl ariaLabel="趋势指标" onValueChange={onMetric} options={trendMetricOptions} value={metric} /> : null}
          <SegmentedControl ariaLabel="趋势统计粒度" onValueChange={onGranularity} options={granularityOptions} value={granularity} />
        </div>
      </div>
      <div className="sales-volume__chart" role="img" aria-label="所选范围的销量与销售金额趋势图">
        <ResponsiveContainer height="100%" width="100%">
          <ComposedChart accessibilityLayer data={data} margin={{ bottom: 4, left: 8, right: 18, top: 16 }}>
            <CartesianGrid stroke="var(--color-border-subtle)" vertical={false} />
            <XAxis axisLine={false} dataKey="periodLabel" fontSize={12} tickLine={false} />
            <YAxis axisLine={false} fontSize={12} tickFormatter={(value) => Number(value).toLocaleString('zh-CN')} tickLine={false} width={54} yAxisId="quantity" />
            {canViewAmounts ? <YAxis axisLine={false} fontSize={12} orientation="right" tickFormatter={(value) => `¥${Math.round(Number(value) / 100).toLocaleString('zh-CN')}`} tickLine={false} width={72} yAxisId="amount" /> : null}
            <Tooltip formatter={(value, name) => name === '销售金额' ? [formatCurrency(Number(value)), name] : [`${Number(value).toLocaleString('zh-CN')} 件`, name]} labelFormatter={(value) => `统计周期：${String(value)}`} />
            {metric !== 'amount' ? <Bar dataKey="quantity" fill="var(--color-brand-primary)" maxBarSize={28} name="销量" radius={[4, 4, 0, 0]} yAxisId="quantity" /> : null}
            {canViewAmounts && metric !== 'quantity' ? <Line activeDot={{ r: 5 }} dataKey="amountCents" dot={{ r: 3 }} name="销售金额" stroke="var(--color-status-success)" strokeWidth={2.5} type="monotone" yAxisId="amount" /> : null}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

function ContributionRanking({ data, kind, metric, canViewAmounts, onKind, onMetric }: { data: RankingRow[]; kind: RankingKind; metric: RankingMetric; canViewAmounts: boolean; onKind: (value: string) => void; onMetric: (value: string) => void }) {
  const dataKey = metric === 'amount' ? 'amountCents' : 'quantity';
  return (
    <section className="sales-volume__panel sales-volume__ranking-panel">
      <div className="sales-volume__panel-header sales-volume__panel-header--ranking">
        <h2>贡献排行</h2>
        <div className="sales-volume__panel-actions">
          {canViewAmounts ? <SegmentedControl ariaLabel="贡献排行指标" onValueChange={onMetric} options={rankingMetricOptions} value={metric} /> : null}
          <SegmentedControl ariaLabel="贡献排行维度" onValueChange={onKind} options={rankingOptions} value={kind} />
        </div>
      </div>
      <div className="sales-volume__ranking-chart" role="img" aria-label={`${rankingOptions.find((item) => item.value === kind)?.label ?? ''}${metric === 'amount' ? '销售金额' : '销量'}贡献排行`}>
        <ResponsiveContainer height="100%" width="100%">
          <BarChart accessibilityLayer data={data} layout="vertical" margin={{ bottom: 4, left: 0, right: 58, top: 4 }}>
            <XAxis hide type="number" />
            <YAxis axisLine={false} dataKey="name" fontSize={12} tickLine={false} type="category" width={112} />
            <Tooltip formatter={(value) => metric === 'amount' ? [formatCurrency(Number(value)), '销售金额'] : [`${Number(value).toLocaleString('zh-CN')} 件`, '销量']} />
            <Bar dataKey={dataKey} fill="var(--color-brand-primary)" maxBarSize={12} radius={[0, 3, 3, 0]}>
              <LabelList dataKey={dataKey} formatter={(value: unknown) => metric === 'amount' ? formatCurrency(Number(value)) : Number(value).toLocaleString('zh-CN')} position="right" />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

export function OutboundDashboardPage({ route }: { route?: RouteDefinition }) {
  const statePage = StatePage({ state: queryState() });
  const canView = hasAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']);
  const canViewAmounts = hasAnyPermission(['sales.view']);
  const canImport = hasAnyPermission(['outbound.import', 'inventory.manage', 'salesData.import']);
  const initialParams = new URLSearchParams(window.location.search);
  const [view, setView] = useState<WorkspaceView>(() => initialView());
  const [dimension, setDimension] = useState<OutboundDashboardKind>(() => initialKind());
  const [ranking, setRanking] = useState<RankingKind>(() => initialRanking());
  const [rankingMetric, setRankingMetric] = useState<RankingMetric>('quantity');
  const [trendMetric, setTrendMetric] = useState<TrendMetric>('all');
  const [filters, setFilters] = useState<OutboundDashboardFilters>(() => initialFilters());
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const [options, setOptions] = useState<OutboundDashboardFilterOptions>({ warehouses: [], shops: [], products: [], salesUnits: [] });
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [resource, setResource] = useState<WorkspaceResource>(emptyResource);
  const [reloadToken, setReloadToken] = useState(0);
  const [importBatchId, setImportBatchId] = useState(() => initialParams.get('batchId')?.trim() ?? '');
  const [importOpen, setImportOpen] = useState(() => initialParams.get('import') === '1' || Boolean(initialParams.get('batchId')));
  const [importSession, setImportSession] = useState(0);
  const refreshOperation = useRef<ReturnType<typeof beginAppOperation> | null>(null);

  function syncQuery(next: { view?: WorkspaceView; dimension?: OutboundDashboardKind; ranking?: RankingKind; filters?: OutboundDashboardFilters }) {
    const url = new URL(window.location.href);
    const nextView = next.view ?? view;
    const nextDimension = next.dimension ?? dimension;
    const nextRanking = next.ranking ?? ranking;
    const nextFilters = next.filters ?? filters;
    url.searchParams.set('view', nextView);
    url.searchParams.set('dimension', nextDimension);
    url.searchParams.set('ranking', nextRanking);
    for (const key of ['dateFrom', 'dateTo', 'warehouseId', 'shopId', 'salesUnitId', 'granularity'] as const) {
      const value = nextFilters[key];
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    url.searchParams.delete('tab');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }

  useEffect(() => {
    if (!canView || statePage) return undefined;
    let active = true;
    setOptionsLoading(true);
    setOptionsError(null);
    listOutboundDashboardFilters()
      .then((response) => { if (active) setOptions(response.data); })
      .catch((error) => {
        if (!active) return;
        setOptions({ warehouses: [], shops: [], products: [], salesUnits: [] });
        setOptionsError('筛选条件暂不可用，仍可按日期查看全部数据。');
        notifyApiError(error, '筛选条件加载失败。', { dedupeKey: 'sales-volume-filter-options' });
      })
      .finally(() => { if (active) setOptionsLoading(false); });
    return () => { active = false; };
  }, [canView, statePage]);

  useEffect(() => {
    if (!canView || statePage) return undefined;
    let active = true;
    const totalFilters = { ...filters, granularity: 'total' as const };
    setResource((current) => ({ ...current, loading: true, error: null }));
    Promise.all([
      getOutboundDashboardSummary(filters),
      listOutboundDashboardSku(filters),
      listOutboundDashboardSku(totalFilters),
      listOutboundDashboardShopSku(totalFilters),
      listOutboundDashboardWarehouse(totalFilters),
      endpointForKind(dimension, filters),
      canViewAmounts ? getSalesDataWorkspaceAmounts(filters) : Promise.resolve(null)
    ]).then(([summary, trend, sku, shop, warehouse, detail, amountResponse]) => {
      if (!active) return;
      setResource({
        loading: false,
        loaded: true,
        error: null,
        summary: summary.data,
        trendRows: trend.data,
        skuRows: sku.data,
        shopRows: shop.data,
        warehouseRows: warehouse.data,
        detailRows: detail.data,
        amounts: amountResponse?.data ?? null
      });
      refreshOperation.current?.update({ message: '销售数据已刷新。', tone: 'success' });
      refreshOperation.current = null;
    }).catch((error) => {
      if (!active) return;
      setResource((current) => ({ ...current, loading: false, loaded: true, error: '销售数据加载失败，请稍后重试。' }));
      refreshOperation.current?.dismiss();
      refreshOperation.current = null;
      notifyApiError(error, '销售数据加载失败，请稍后重试。', { dedupeKey: 'sales-volume-load' });
    });
    return () => { active = false; };
  }, [canView, canViewAmounts, dimension, filters, reloadToken, statePage]);

  function changeView(next: string) {
    if (!isWorkspaceView(next) || next === view) return;
    setView(next);
    syncQuery({ view: next });
  }

  function changeDimension(next: string) {
    if (!isDashboardKind(next) || next === dimension) return;
    setDimension(next);
    syncQuery({ dimension: next });
  }

  function changeRanking(next: string) {
    if (!isRankingKind(next) || next === ranking) return;
    setRanking(next);
    syncQuery({ ranking: next });
  }

  function changeRankingMetric(next: string) {
    if (next === 'quantity' || (next === 'amount' && canViewAmounts)) setRankingMetric(next);
  }

  function changeTrendMetric(next: string) {
    if (next === 'all' || next === 'quantity' || (next === 'amount' && canViewAmounts)) setTrendMetric(next);
  }

  function replaceFilters(next: OutboundDashboardFilters) {
    filtersRef.current = next;
    setFilters(next);
    syncQuery({ filters: next });
  }

  function patchFilters(patch: Partial<OutboundDashboardFilters>) {
    replaceFilters({ ...filtersRef.current, ...patch });
  }

  function updateFilter(key: keyof OutboundDashboardFilters, value: string) {
    patchFilters({ [key]: value });
  }

  function updateDateRange(value: DateRangeValue) {
    patchFilters({ dateFrom: value.from, dateTo: value.to });
  }

  function clearFilters() {
    const monthRange = currentMonthRange();
    replaceFilters({ dateFrom: monthRange.from, dateTo: monthRange.to, warehouseId: '', shopId: '', salesUnitId: '', granularity: 'month' });
  }

  function changeGranularity(next: string) {
    if (!isOverviewGranularity(next) || next === filtersRef.current.granularity) return;
    patchFilters({ granularity: next });
  }

  function refreshDashboard() {
    refreshOperation.current?.dismiss();
    refreshOperation.current = beginAppOperation('正在刷新销售数据', { dedupeKey: 'sales-volume-refresh' });
    setReloadToken((value) => value + 1);
  }

  function setImportQuery(open: boolean, batchId = '') {
    const url = new URL(window.location.href);
    if (open) {
      url.searchParams.set('import', '1');
      if (batchId) url.searchParams.set('batchId', batchId);
    } else {
      url.searchParams.delete('import');
      url.searchParams.delete('batchId');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }

  function openImport() {
    setImportBatchId('');
    setImportSession((value) => value + 1);
    setImportOpen(true);
    setImportQuery(true);
  }

  function closeImport() {
    setImportOpen(false);
    setImportBatchId('');
    setImportQuery(false);
  }

  function handleImportConfirmed(preview: OutboundImportPreview) {
    const current = filtersRef.current;
    const next = { ...current, dateFrom: preview.period.start ?? current.dateFrom, dateTo: preview.period.end ?? current.dateTo };
    replaceFilters(next);
    setReloadToken((value) => value + 1);
    closeImport();
  }

  const trendData = useMemo<TrendRow[]>(() => {
    const grouped = new Map<string, TrendRow>();
    for (const row of resource.trendRows) {
      const periodStart = row.periodStart ?? 'total';
      const current = grouped.get(periodStart);
      grouped.set(periodStart, {
        id: periodStart,
        periodStart,
        periodLabel: periodLabel(row, filters.granularity ?? 'week'),
        quantity: (current?.quantity ?? 0) + numberValue(row.quantity),
        amountCents: current?.amountCents ?? 0
      });
    }
    for (const row of resource.amounts?.trend ?? []) {
      const periodStart = row.periodStart ?? 'total';
      const current = grouped.get(periodStart) ?? { id: periodStart, periodStart, periodLabel: periodLabel(row, filters.granularity ?? 'week'), quantity: 0, amountCents: 0 };
      grouped.set(periodStart, { ...current, amountCents: numberValue(row.salesAmountCents) });
    }
    return Array.from(grouped.values()).sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  }, [filters.granularity, resource.amounts?.trend, resource.trendRows]);

  const rankingData = useMemo<RankingRow[]>(() => {
    const amountRows = ranking === 'warehouse' ? resource.amounts?.dimensions.warehouses : ranking === 'shop' ? resource.amounts?.dimensions.shops : resource.amounts?.dimensions.salesUnits;
    const amountById = new Map<string, number>();
    for (const row of amountRows ?? []) {
      if (row.id) amountById.set(row.id, (amountById.get(row.id) ?? 0) + numberValue(row.salesAmountCents));
    }
    if (ranking === 'warehouse') {
      return resource.warehouseRows.map((row) => ({ id: row.warehouseId, name: row.warehouseName, quantity: numberValue(row.quantity), amountCents: amountById.get(row.warehouseId) ?? 0 })).sort((a, b) => rankingMetric === 'amount' ? b.amountCents - a.amountCents : b.quantity - a.quantity).slice(0, 8);
    }
    if (ranking === 'shop') {
      const grouped = new Map<string, RankingRow>();
      for (const row of resource.shopRows) {
        const id = row.shopId ?? row.shop;
        const current = grouped.get(id);
        grouped.set(id, { id, name: textValue(row.shop), quantity: (current?.quantity ?? 0) + numberValue(row.quantity), amountCents: amountById.get(id) ?? 0 });
      }
      return Array.from(grouped.values()).sort((a, b) => rankingMetric === 'amount' ? b.amountCents - a.amountCents : b.quantity - a.quantity).slice(0, 8);
    }
    return resource.skuRows
      .map((row) => ({ id: row.salesUnitId ?? row.salesUnitCode, name: textValue(row.salesUnitName, row.salesUnitCode), quantity: numberValue(row.quantity), amountCents: amountById.get(row.salesUnitId ?? '') ?? 0 }))
      .sort((a, b) => rankingMetric === 'amount' ? b.amountCents - a.amountCents : b.quantity - a.quantity)
      .slice(0, 8);
  }, [ranking, rankingMetric, resource.amounts?.dimensions, resource.shopRows, resource.skuRows, resource.warehouseRows]);

  const detailRows = useMemo<EnrichedDashboardRow[]>(() => {
    const amountRows = dimension === 'shop-sku' ? resource.amounts?.dimensions.shopSalesUnits : dimension === 'sku' ? resource.amounts?.dimensions.salesUnits : [];
    return resource.detailRows.map((row, index) => {
      const salesUnitId = 'salesUnitId' in row ? row.salesUnitId : null;
      const periodStart = row.periodStart ?? 'total';
      const amountId = dimension === 'shop-sku' && 'shopId' in row ? `${row.shopId ?? ''}\u001e${salesUnitId ?? ''}` : salesUnitId;
      const matches = amountRows?.filter((item) => item.id === amountId && (item.periodStart ?? 'total') === periodStart) ?? [];
      const salesAmountCents = matches.reduce((sum, item) => sum + item.salesAmountCents, 0);
      const confirmedAmountCents = matches.reduce((sum, item) => sum + item.confirmedAmountCents, 0);
      return {
        ...row,
        id: rowId(row, index),
        ...(canViewAmounts && dimension !== 'product' ? {
          salesAmount: salesAmountCents / 100,
          reconciliationStatus: salesAmountCents === 0 ? '暂无金额' : confirmedAmountCents === salesAmountCents ? '已对账' : confirmedAmountCents === 0 ? '待确认' : '部分对账'
        } : {})
      };
    });
  }, [canViewAmounts, dimension, resource.amounts?.dimensions, resource.detailRows]);
  const previewRows = detailRows.slice(0, 5);
  const granularity = filters.granularity ?? 'week';

  if (!canView) return <DashboardShell><NoPermissionState description="当前角色不能查看销售数据" requiredPermission="outbound.view" /></DashboardShell>;
  if (statePage) return statePage;
  if (!resource.loaded && resource.loading) return <DashboardShell><div className="outbound-page"><PageHeader description="统一查看出库销量、导入销售金额与对账状态。" title={route?.title ?? '销售数据'} /><LoadingState label="正在加载销售数据" description="正在汇总销量、金额与明细。" skeleton={{ rows: 8, variant: 'table' }} /></div></DashboardShell>;
  if (resource.error && resource.summary.totalQuantity === 0) return <DashboardShell><ErrorState description={resource.error} errorCode="SALES_VOLUME_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} /></DashboardShell>;

  return (
    <DashboardShell>
      <div className="outbound-page sales-volume">
        <PageHeader
          description="统一查看出库销量、导入销售金额与对账状态。"
          primaryAction={{ key: 'import', label: '导入出库数据', icon: <FileUp aria-hidden size={16} />, disabled: !canImport, disabledReason: !canImport ? writePermissionDisabledReason : undefined, onClick: openImport }}
          secondaryActions={[
            { key: 'mappings', label: '货品匹配', icon: <Eye aria-hidden size={16} />, onClick: () => navigateOutboundPage('/sales/volume/mappings') },
            { key: 'refresh', label: '刷新', icon: <RefreshCw aria-hidden size={16} />, onClick: refreshDashboard }
          ]}
          title={route?.title ?? '销售数据'}
        />
        <Tabs active={view} items={canImport ? workspaceTabs : workspaceTabs.filter((item) => item.key !== 'corrections')} onChange={changeView} />
        {view === 'corrections' ? (
          canImport ? <GoodsCorrectionWorkspace onCompleted={refreshDashboard} /> : <NoPermissionState description="当前角色不能处理待校正货品" requiredPermission="outbound.import" />
        ) : (
          <>
            {optionsError ? <FeedbackNotice tone="warning" title="部分筛选暂不可用">{optionsError}</FeedbackNotice> : null}
            {optionsLoading ? <LoadingState label="正在加载筛选条件" /> : <FilterPanel filters={filters} onChange={updateFilter} onClear={clearFilters} onGranularityChange={changeGranularity} onRangeChange={updateDateRange} options={options} />}
            <SummaryBand amounts={resource.amounts} canViewAmounts={canViewAmounts} summary={resource.summary} />
            {canViewAmounts && resource.amounts && (resource.amounts.summary.amountMissingRows > 0 || resource.amounts.summary.amountIdentityConflict > 0) ? (
              <FeedbackNotice tone="warning" title="部分金额未计入">{resource.amounts.summary.amountMissingRows} 条记录缺少有效金额，{resource.amounts.summary.amountIdentityConflict} 条记录存在金额身份冲突。请检查仓库销售规则和原始导入文件。</FeedbackNotice>
            ) : null}
            {resource.error ? <FeedbackNotice tone="warning" title="刷新未完成">{resource.error} 当前仍保留上一次成功结果。</FeedbackNotice> : null}
            {view === 'overview' ? (
              <>
                {resource.summary.totalQuantity === 0 ? <EmptyState description="当前筛选范围内没有仓库出库记录。" title="暂无销售数据" /> : (
                  <div className="sales-volume__analysis-grid">
                    <SalesTrend canViewAmounts={canViewAmounts} data={trendData} granularity={granularity} metric={trendMetric} onGranularity={changeGranularity} onMetric={changeTrendMetric} />
                    <ContributionRanking canViewAmounts={canViewAmounts} data={rankingData} kind={ranking} metric={rankingMetric} onKind={changeRanking} onMetric={changeRankingMetric} />
                  </div>
                )}
                <section className="sales-volume__panel sales-volume__detail-preview">
                  <div className="sales-volume__panel-header">
                    <div className="sales-volume__dimension-heading"><h2>明细预览</h2><span>维度</span><SegmentedControl ariaLabel="明细维度" onValueChange={changeDimension} options={dimensionOptions} value={dimension} /></div>
                    <Button onClick={() => changeView('details')} variant="ghost">进入完整明细</Button>
                  </div>
                  {previewRows.length === 0 ? <EmptyState description="当前维度暂无记录。" title="暂无明细" /> : <DataTable columns={columnsForKind(dimension, granularity, canViewAmounts)} density="compact" preferenceKey={`sales-volume.preview.${dimension}.${granularity}`} rowKey="id" rows={previewRows} />}
                </section>
              </>
            ) : (
              <section className="sales-volume__panel sales-volume__details">
                <div className="sales-volume__panel-header">
                  <div><h2>完整明细</h2><p>{dimension === 'product' ? '组成产品出库量按当前已确认组成数量展开，不与货品出库量混为同一总数。' : '按出库日期和当前筛选条件查看已确认记录。'}</p></div>
                  <SegmentedControl ariaLabel="明细维度" onValueChange={changeDimension} options={dimensionOptions} value={dimension} />
                </div>
                {resource.loading && resource.loaded ? <LoadingState label="正在更新销售明细" /> : null}
                <DataTable columns={columnsForKind(dimension, granularity, canViewAmounts)} density="compact" emptyState={{ title: '暂无销售明细', description: '请调整日期、仓库、店铺或货品筛选。' }} loading={resource.loading} preferenceKey={`sales-volume.details.${dimension}.${granularity}`} quickSearch rowKey="id" rows={detailRows} toolbar={{ densityToggle: true }} />
              </section>
            )}
          </>
        )}
        <DetailDrawer onClose={closeImport} open={importOpen} subtitle="确认成功后会自动刷新导入日期范围。" title="导入出库数据" width="xl">
          <OutboundImportWorkspace embedded key={`${importBatchId || 'new'}-${importSession}`} onConfirmed={handleImportConfirmed} restoreBatchId={importBatchId} />
        </DetailDrawer>
      </div>
    </DashboardShell>
  );
}
