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
  ConfirmDialog,
  DataTable,
  DatePicker,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  Input,
  LoadingState,
  MoneyText,
  NoPermissionState,
  PageHeader,
  SegmentedControl,
  Select,
  Tabs,
  StatusBadge,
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
  listOutboundDashboardLines,
  listOutboundDashboardProduct,
  listOutboundDashboardShopSku,
  listOutboundDashboardSku,
  listOutboundDashboardWarehouse,
  resolveOutboundDuplicateIssue,
  type OutboundDashboardFilterOptions,
  type OutboundDashboardFilters,
  type OutboundDashboardGranularity,
  type OutboundDashboardLine,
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
import { RegionAnalysisPanel } from './RegionAnalysisPanel';
import './OutboundPages.css';

export type OutboundDashboardKind = 'shop-sku' | 'sku' | 'product';
type WorkspaceView = 'overview' | 'regions' | 'details' | 'dimensions' | 'corrections';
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
  dimensionAmounts: SalesDataWorkspaceAmounts | null;
};

type RankingRow = { id: string; name: string; quantity: number; amountCents: number };
type TrendRow = { id: string; periodLabel: string; periodStart: string; quantity: number; amountCents: number };
type EnrichedDashboardRow = DashboardRow & { id: string; salesAmount?: number };
type AmountIssuePeer = NonNullable<OutboundDashboardLine['amountIssuePeers']>[number] & Record<string, unknown>;
type DuplicateResolutionDraft = { decision: 'merge' | 'independent'; canonicalLineId: string };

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
  amounts: null,
  dimensionAmounts: null
};

const workspaceTabs = [
  { key: 'overview', label: '概览' },
  { key: 'regions', label: '地域分析' },
  { key: 'details', label: '逐行明细' },
  { key: 'dimensions', label: '维度统计' },
  { key: 'corrections', label: '待校正' }
];

const dimensionOptions = [
  { value: 'sku', label: '货品' },
  { value: 'product', label: '产品中心产品' },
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
  return value === 'overview' || value === 'regions' || value === 'details' || value === 'dimensions' || value === 'corrections';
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

function initialTrendGranularity(): Exclude<OutboundDashboardGranularity, 'total'> {
  const value = new URLSearchParams(window.location.search).get('trendGranularity');
  return isOverviewGranularity(value) ? value : 'day';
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

function shopDisplayName(shop: unknown, platform: unknown) {
  const name = textValue(shop);
  const platformName = textValue(platform, '');
  return platformName ? `${name} · ${platformName}` : name;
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
      { key: 'productCode', title: '产品编码', width: 168, render: (row) => textValue((row as OutboundProductRow).productCode) },
      { key: 'productName', title: '产品中心产品', render: (row) => textValue((row as OutboundProductRow).productName) },
      { key: 'quantity', title: '产品销量', type: 'quantity', sortable: true, width: 128 },
      ...(canViewAmounts ? [
        { key: 'salesAmount', title: '关联销售额', type: 'money' as const, sortable: true, width: 148 }
      ] : [])
    ];
  }
  if (kind === 'shop-sku') {
    return [
      ...periodColumn,
      { key: 'shop', title: '店铺 · 平台', render: (row) => shopDisplayName((row as OutboundShopSkuRow).shop, (row as OutboundShopSkuRow).platform), sortable: true },
      { key: 'salesUnitCode', title: '货品编号', width: 160, render: (row) => textValue((row as OutboundShopSkuRow).salesUnitCode), sortable: true },
      { key: 'salesUnitName', title: '货品名称', render: (row) => textValue((row as OutboundShopSkuRow).salesUnitName) },
      { key: 'quantity', title: '销量', type: 'quantity', sortable: true, width: 112 },
      ...(canViewAmounts ? [
        { key: 'salesAmount', title: '销售金额', type: 'money' as const, sortable: true, width: 148 }
      ] : [])
    ];
  }
  return [
    ...periodColumn,
    { key: 'salesUnitCode', title: '货品编号', width: 168, render: (row) => textValue((row as OutboundSkuRow).salesUnitCode), sortable: true },
    { key: 'salesUnitName', title: '货品名称', render: (row) => textValue((row as OutboundSkuRow).salesUnitName) },
    { key: 'quantity', title: '销量', type: 'quantity', sortable: true, width: 112 },
    ...(canViewAmounts ? [
      { key: 'salesAmount', title: '销售金额', type: 'money' as const, sortable: true, width: 148 }
    ] : [])
  ];
}

function amountStatusLabel(status?: OutboundDashboardLine['amountStatus']) {
  if (status === 'included') return '已计入';
  if (status === 'package_shared') return '包裹计入一次';
  if (status === 'conflict') return '待处理冲突';
  if (status === 'merged') return '已合并，不计入';
  return '缺少金额';
}

function amountStatusSemantic(status?: OutboundDashboardLine['amountStatus']) {
  if (status === 'included' || status === 'package_shared') return 'active';
  if (status === 'conflict') return 'warning';
  if (status === 'merged') return 'archived';
  return 'pending';
}

function columnsForOutboundLines(canViewAmounts: boolean): Array<Column<OutboundDashboardLine>> {
  return [
    { key: 'outboundDate', title: '出库日期', type: 'date', width: 124, frozen: 'left', sortable: true },
    { key: 'shopName', title: '店铺 · 平台', minWidth: 180, render: (row) => shopDisplayName(row.shopName, row.shopPlatform), sortable: true },
    { key: 'warehouseName', title: '仓库', minWidth: 150, sortable: true },
    { key: 'orderNo', title: '订单号', minWidth: 180, render: (row) => textValue(row.orderNo, '未填写') },
    { key: 'attributedUserName', title: '销售归属', minWidth: 140, render: (row) => textValue(row.attributedUserName, '未分配'), sortable: true },
    { key: 'expressNo', title: '快递单号', minWidth: 180, render: (row) => textValue(row.expressNo, '未填写') },
    { key: 'salesUnitCode', title: '货品编号', minWidth: 150, render: (row) => textValue(row.salesUnitCode, row.sourceSkuCode) },
    { key: 'salesUnitName', title: '货品名称', minWidth: 180, render: (row) => textValue(row.salesUnitName, row.sourceProductName) },
    { key: 'quantity', title: '数量', type: 'quantity', width: 96, sortable: true },
    ...(canViewAmounts ? [
      { key: 'amountStatus', title: '金额状态', width: 132, frozen: 'right' as const, render: (row: OutboundDashboardLine) => <StatusBadge label={amountStatusLabel(row.amountStatus)} size="sm" status={amountStatusSemantic(row.amountStatus)} /> },
      { key: 'amountCents', title: '导入金额', type: 'money' as const, width: 136, sensitive: true, render: (row: OutboundDashboardLine) => row.amountCents === undefined ? '—' : <MoneyText value={row.amountCents / 100} /> }
    ] : []),
    { key: 'sourceFilename', title: '来源文件', minWidth: 220, render: (row) => textValue(row.sourceFilename) }
  ];
}

const amountIssuePeerColumns: Array<Column<AmountIssuePeer>> = [
  { key: 'outboundDate', title: '出库日期', type: 'date', width: 120 },
  { key: 'orderNo', title: '订单号', minWidth: 168 },
  { key: 'expressNo', title: '快递单号', minWidth: 168 },
  { key: 'salesUnitCode', title: '货品编号', minWidth: 140 },
  { key: 'quantity', title: '数量', type: 'quantity', width: 88 },
  { key: 'amountCents', title: '导入金额', width: 132, render: (row) => row.amountCents === undefined ? '—' : <MoneyText value={row.amountCents / 100} /> },
  { key: 'amountStatus', title: '系统处理', width: 132, render: (row) => <StatusBadge label={amountStatusLabel(row.amountStatus)} size="sm" status={amountStatusSemantic(row.amountStatus)} /> }
];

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
  const defaultRange = currentMonthRange();
  const canClear = Boolean(
    filters.warehouseId || filters.shopId || filters.salesUnitId ||
    filters.granularity !== 'month' || filters.dateFrom !== defaultRange.from || filters.dateTo !== defaultRange.to
  );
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
      <Select ariaLabel="店铺" onValueChange={(value) => onChange('shopId', value)} options={options.shops.map((item) => ({ label: shopDisplayName(item.name, item.platform), value: item.id }))} placeholder="全部店铺" value={filters.shopId ?? ''} />
      <Select ariaLabel="货品" onValueChange={(value) => onChange('salesUnitId', value)} options={options.salesUnits.map((item) => ({ label: item.name, value: item.id }))} placeholder="全部货品" value={filters.salesUnitId ?? ''} />
      {canClear ? <Button onClick={onClear} variant="ghost">清空筛选</Button> : null}
    </section>
  );
}

function SummaryBand({ summary, amounts, canViewAmounts }: { summary: OutboundDashboardSummary; amounts: SalesDataWorkspaceAmounts | null; canViewAmounts: boolean }) {
  const items = [
    { label: '货品数', value: formatQuantity(summary.goodsCount) },
    { label: '店铺数', value: formatQuantity(summary.shopsCount) },
    { label: '仓库数', value: formatQuantity(summary.warehousesCount) },
    { label: '最近导入', value: formatDateTime(summary.latestConfirmedAt) }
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
        <small>{canViewAmounts && amounts ? '当前筛选范围内最新导入的有效金额' : '当前账号仅可查看出库数量'}</small>
      </div>
      {items.map((item) => <div className="sales-volume__summary-item" key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}
    </section>
  );
}

function SalesTrend({ data, granularity, metric, canViewAmounts, onGranularity, onMetric }: { data: TrendRow[]; granularity: string; metric: TrendMetric; canViewAmounts: boolean; onGranularity: (value: string) => void; onMetric: (value: string) => void }) {
  return (
    <section className="sales-volume__panel sales-volume__trend-panel">
      <div className="sales-volume__panel-header">
        <div><h2>销售趋势</h2><p>销量按出库日期统计；金额采用当前有效的最新导入数据。</p></div>
        <div className="sales-volume__panel-actions">
          {canViewAmounts ? <SegmentedControl ariaLabel="趋势指标" onValueChange={onMetric} options={trendMetricOptions} value={metric} /> : null}
          <SegmentedControl ariaLabel="趋势统计粒度" onValueChange={onGranularity} options={granularityOptions} value={granularity} />
        </div>
      </div>
      <div className="sales-volume__chart" data-amount-series={metric === 'amount' ? 'bar' : metric === 'all' ? 'line' : 'hidden'} data-bar-labels="visible" role="img" aria-label="所选范围的销量与销售金额趋势图">
        <ResponsiveContainer height="100%" width="100%">
          <ComposedChart accessibilityLayer data={data} margin={{ bottom: 4, left: 8, right: 18, top: 28 }}>
            <CartesianGrid stroke="var(--color-border-subtle)" vertical={false} />
            <XAxis axisLine={false} dataKey="periodLabel" fontSize={12} tickLine={false} />
            <YAxis axisLine={false} fontSize={12} tickFormatter={(value) => Number(value).toLocaleString('zh-CN')} tickLine={false} width={54} yAxisId="quantity" />
            {canViewAmounts ? <YAxis axisLine={false} fontSize={12} orientation="right" tickFormatter={(value) => `¥${Math.round(Number(value) / 100).toLocaleString('zh-CN')}`} tickLine={false} width={72} yAxisId="amount" /> : null}
            <Tooltip formatter={(value, name) => name === '销售金额' ? [formatCurrency(Number(value)), name] : [`${Number(value).toLocaleString('zh-CN')} 件`, name]} labelFormatter={(value) => `统计周期：${String(value)}`} />
            {metric !== 'amount' ? (
              <Bar dataKey="quantity" fill="var(--color-brand-primary)" maxBarSize={28} name="销量" radius={[4, 4, 0, 0]} yAxisId="quantity">
                <LabelList dataKey="quantity" formatter={(value: unknown) => Number(value).toLocaleString('zh-CN')} position="top" />
              </Bar>
            ) : null}
            {canViewAmounts && metric === 'amount' ? (
              <Bar dataKey="amountCents" fill="var(--color-status-success)" maxBarSize={28} name="销售金额" radius={[4, 4, 0, 0]} yAxisId="amount">
                <LabelList dataKey="amountCents" formatter={(value: unknown) => formatCurrency(Number(value))} position="top" />
              </Bar>
            ) : null}
            {canViewAmounts && metric === 'all' ? <Line activeDot={{ r: 5 }} dataKey="amountCents" dot={{ r: 3 }} name="销售金额" stroke="var(--color-status-success)" strokeWidth={2.5} type="monotone" yAxisId="amount" /> : null}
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
      <div className="sales-volume__ranking-chart" data-bar-labels="visible" role="img" aria-label={`${rankingOptions.find((item) => item.value === kind)?.label ?? ''}${metric === 'amount' ? '销售金额' : '销量'}贡献排行`}>
        <ResponsiveContainer height="100%" width="100%">
          <BarChart accessibilityLayer data={data} layout="vertical" margin={{ bottom: 4, left: 0, right: metric === 'amount' ? 104 : 72, top: 4 }}>
            <XAxis hide type="number" />
            <YAxis axisLine={false} dataKey="name" fontSize={12} tickLine={false} type="category" width={kind === 'shop' ? 168 : 112} />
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
  const canCorrectGoods = hasAnyPermission(['outbound.import', 'salesData.import', 'salesUnit.edit']);
  const initialParams = new URLSearchParams(window.location.search);
  const [view, setView] = useState<WorkspaceView>(() => initialView());
  const [dimension, setDimension] = useState<OutboundDashboardKind>(() => initialKind());
  const [ranking, setRanking] = useState<RankingKind>(() => initialRanking());
  const [rankingMetric, setRankingMetric] = useState<RankingMetric>('quantity');
  const [trendMetric, setTrendMetric] = useState<TrendMetric>('all');
  const [trendGranularity, setTrendGranularity] = useState<Exclude<OutboundDashboardGranularity, 'total'>>(() => initialTrendGranularity());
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
  const [lineIssueFilter, setLineIssueFilter] = useState<'' | 'any' | 'missing' | 'conflict'>(() => {
    const value = initialParams.get('amountIssue');
    return value === 'any' || value === 'missing' || value === 'conflict' ? value : '';
  });
  const [linePage, setLinePage] = useState(1);
  const [lineSearchDraft, setLineSearchDraft] = useState('');
  const [lineSearch, setLineSearch] = useState('');
  const [lineResource, setLineResource] = useState<{ loading: boolean; error: string | null; rows: OutboundDashboardLine[]; total: number; pageSize: number }>({ loading: false, error: null, rows: [], total: 0, pageSize: 50 });
  const [selectedLine, setSelectedLine] = useState<OutboundDashboardLine | null>(null);
  const [duplicateDrafts, setDuplicateDrafts] = useState<Record<string, DuplicateResolutionDraft>>({});
  const [batchResolutionConfirmOpen, setBatchResolutionConfirmOpen] = useState(false);
  const [resolutionPending, setResolutionPending] = useState(false);
  const [resolutionError, setResolutionError] = useState<string | null>(null);
  const refreshOperation = useRef<ReturnType<typeof beginAppOperation> | null>(null);

  function syncQuery(next: { view?: WorkspaceView; dimension?: OutboundDashboardKind; ranking?: RankingKind; trendGranularity?: Exclude<OutboundDashboardGranularity, 'total'>; filters?: OutboundDashboardFilters; amountIssue?: '' | 'any' | 'missing' | 'conflict' }) {
    const url = new URL(window.location.href);
    const nextView = next.view ?? view;
    const nextDimension = next.dimension ?? dimension;
    const nextRanking = next.ranking ?? ranking;
    const nextTrendGranularity = next.trendGranularity ?? trendGranularity;
    const nextFilters = next.filters ?? filters;
    url.searchParams.set('view', nextView);
    url.searchParams.set('dimension', nextDimension);
    url.searchParams.set('ranking', nextRanking);
    url.searchParams.set('trendGranularity', nextTrendGranularity);
    for (const key of ['dateFrom', 'dateTo', 'warehouseId', 'shopId', 'salesUnitId', 'granularity'] as const) {
      const value = nextFilters[key];
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    url.searchParams.delete('tab');
    const amountIssue = next.amountIssue ?? lineIssueFilter;
    if (nextView === 'details' && amountIssue) url.searchParams.set('amountIssue', amountIssue);
    else url.searchParams.delete('amountIssue');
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
    const trendFilters = { ...filters, granularity: trendGranularity };
    const trendAmountsRequest = canViewAmounts ? getSalesDataWorkspaceAmounts(trendFilters) : Promise.resolve(null);
    const dimensionAmountsRequest = canViewAmounts
      ? (trendGranularity === filters.granularity ? trendAmountsRequest : getSalesDataWorkspaceAmounts(filters))
      : Promise.resolve(null);
    setResource((current) => ({ ...current, loading: true, error: null }));
    Promise.all([
      getOutboundDashboardSummary(filters),
      listOutboundDashboardSku(trendFilters),
      listOutboundDashboardSku(totalFilters),
      listOutboundDashboardShopSku(totalFilters),
      listOutboundDashboardWarehouse(totalFilters),
      endpointForKind(dimension, filters),
      trendAmountsRequest,
      dimensionAmountsRequest
    ]).then(([summary, trend, sku, shop, warehouse, detail, amountResponse, dimensionAmountResponse]) => {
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
        amounts: amountResponse?.data ?? null,
        dimensionAmounts: dimensionAmountResponse?.data ?? null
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
  }, [canView, canViewAmounts, dimension, filters, reloadToken, statePage, trendGranularity]);

  useEffect(() => {
    if (!canView || statePage || view !== 'details') return undefined;
    let active = true;
    setLineResource((current) => ({ ...current, loading: true, error: null }));
    listOutboundDashboardLines({ ...filters, page: linePage, pageSize: 50, ...(lineIssueFilter ? { amountIssue: lineIssueFilter, allIssues: true } : {}), ...(lineSearch ? { search: lineSearch } : {}) })
      .then((response) => {
        if (!active) return;
        setLineResource({
          loading: false,
          error: null,
          rows: response.data,
          total: response.meta?.total ?? response.data.length,
          pageSize: response.meta?.pageSize ?? 50
        });
        if (lineIssueFilter) {
          setDuplicateDrafts((current) => {
            const next: Record<string, DuplicateResolutionDraft> = {};
            for (const row of response.data) {
              if (row.amountIssueType !== 'duplicate_identity' || !row.amountIssueId) continue;
              next[row.amountIssueId] = current[row.amountIssueId] ?? {
                decision: 'independent',
                canonicalLineId: row.amountIssuePeers?.[0]?.id ?? row.id
              };
            }
            return next;
          });
        }
      })
      .catch((error) => {
        if (!active) return;
        setLineResource((current) => ({ ...current, loading: false, error: '逐行明细加载失败，请稍后重试。' }));
        notifyApiError(error, '逐行明细加载失败，请稍后重试。', { dedupeKey: 'sales-volume-lines' });
      });
    return () => { active = false; };
  }, [canView, filters, lineIssueFilter, linePage, lineSearch, reloadToken, statePage, view]);

  function changeView(next: string) {
    if (!isWorkspaceView(next) || next === view) return;
    if (next === 'details') {
      setLineIssueFilter('');
      setLinePage(1);
    }
    setView(next);
    syncQuery({ view: next, amountIssue: next === 'details' ? '' : lineIssueFilter });
  }

  function showAmountIssues() {
    setLineIssueFilter('any');
    setLinePage(1);
    setSelectedLine(null);
    setView('details');
    syncQuery({ view: 'details', amountIssue: 'any' });
  }

  function clearAmountIssueFilter() {
    setLineIssueFilter('');
    setLinePage(1);
    setSelectedLine(null);
    syncQuery({ view: 'details', amountIssue: '' });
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

  function changeTrendGranularity(next: string) {
    if (!isOverviewGranularity(next) || next === trendGranularity) return;
    setTrendGranularity(next);
    syncQuery({ trendGranularity: next });
  }

  function replaceFilters(next: OutboundDashboardFilters) {
    filtersRef.current = next;
    setFilters(next);
    setLinePage(1);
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

  function selectDetailLine(row: OutboundDashboardLine) {
    setSelectedLine(row);
    setResolutionError(null);
  }

  function updateDuplicateDraft(issueId: string, patch: Partial<DuplicateResolutionDraft>) {
    setDuplicateDrafts((current) => ({
      ...current,
      [issueId]: { ...current[issueId]!, ...patch }
    }));
  }

  async function confirmDuplicateResolutions() {
    const pendingRows = Array.from(new Map(lineResource.rows
      .filter((row) => row.amountIssueType === 'duplicate_identity' && row.amountIssueId)
      .map((row) => [row.amountIssueId!, row])).values());
    if (pendingRows.length === 0) return;
    setResolutionPending(true);
    setResolutionError(null);
    setBatchResolutionConfirmOpen(false);
    const failures: unknown[] = [];
    for (const row of pendingRows) {
      const issueId = row.amountIssueId!;
      const draft = duplicateDrafts[issueId] ?? {
        decision: 'independent' as const,
        canonicalLineId: row.amountIssuePeers?.[0]?.id ?? row.id
      };
      try {
        await resolveOutboundDuplicateIssue(issueId, {
          decision: draft.decision,
          ...(draft.decision === 'merge' ? { canonicalLineId: draft.canonicalLineId } : {})
        });
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      setResolutionError(`${failures.length} 组保存失败；已成功的组会从清单移除，请核对剩余项目后重试。`);
      notifyApiError(failures[0], '部分疑似重复记录处理失败。', { dedupeKey: 'outbound-duplicate-resolution' });
    }
    setResolutionPending(false);
    setLinePage(1);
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
        periodLabel: periodLabel(row, trendGranularity),
        quantity: (current?.quantity ?? 0) + numberValue(row.quantity),
        amountCents: current?.amountCents ?? 0
      });
    }
    for (const row of resource.amounts?.trend ?? []) {
      const periodStart = row.periodStart ?? 'total';
      const current = grouped.get(periodStart) ?? { id: periodStart, periodStart, periodLabel: periodLabel(row, trendGranularity), quantity: 0, amountCents: 0 };
      grouped.set(periodStart, { ...current, amountCents: numberValue(row.salesAmountCents) });
    }
    return Array.from(grouped.values()).sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  }, [resource.amounts?.trend, resource.trendRows, trendGranularity]);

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
        grouped.set(id, { id, name: shopDisplayName(row.shop, row.platform), quantity: (current?.quantity ?? 0) + numberValue(row.quantity), amountCents: amountById.get(id) ?? 0 });
      }
      return Array.from(grouped.values()).sort((a, b) => rankingMetric === 'amount' ? b.amountCents - a.amountCents : b.quantity - a.quantity).slice(0, 8);
    }
    return resource.skuRows
      .map((row) => ({ id: row.salesUnitId ?? row.salesUnitCode, name: textValue(row.salesUnitName, row.salesUnitCode), quantity: numberValue(row.quantity), amountCents: amountById.get(row.salesUnitId ?? '') ?? 0 }))
      .sort((a, b) => rankingMetric === 'amount' ? b.amountCents - a.amountCents : b.quantity - a.quantity)
      .slice(0, 8);
  }, [ranking, rankingMetric, resource.amounts?.dimensions, resource.shopRows, resource.skuRows, resource.warehouseRows]);

  const detailRows = useMemo<EnrichedDashboardRow[]>(() => {
    const amountRows = dimension === 'shop-sku'
      ? resource.dimensionAmounts?.dimensions.shopSalesUnits
      : dimension === 'sku'
        ? resource.dimensionAmounts?.dimensions.salesUnits
        : dimension === 'product'
          ? resource.dimensionAmounts?.dimensions.products
          : [];
    return resource.detailRows.map((row, index) => {
      const salesUnitId = 'salesUnitId' in row ? row.salesUnitId : null;
      const productId = 'productId' in row ? row.productId : null;
      const periodStart = row.periodStart ?? 'total';
      const amountId = dimension === 'shop-sku' && 'shopId' in row
        ? `${row.shopId ?? ''}\u001e${salesUnitId ?? ''}`
        : dimension === 'product' ? productId : salesUnitId;
      const matches = amountRows?.filter((item) => item.id === amountId && (item.periodStart ?? 'total') === periodStart) ?? [];
      const salesAmountCents = matches.reduce((sum, item) => sum + item.salesAmountCents, 0);
      return {
        ...row,
        id: rowId(row, index),
        ...(canViewAmounts ? {
          salesAmount: salesAmountCents / 100
        } : {})
      };
    });
  }, [canViewAmounts, dimension, resource.detailRows, resource.dimensionAmounts?.dimensions]);
  const previewRows = detailRows.slice(0, 5);
  const granularity = filters.granularity ?? 'week';
  const duplicateIssueRows = lineIssueFilter
    ? Array.from(new Map(lineResource.rows
      .filter((row) => row.amountIssueType === 'duplicate_identity' && row.amountIssueId && (row.amountIssuePeers?.length ?? 0) > 1)
      .map((row) => [row.amountIssueId!, row])).values())
    : [];
  const otherIssueRows = duplicateIssueRows.length > 0
    ? lineResource.rows.filter((row) => row.amountIssueType !== 'duplicate_identity')
    : lineResource.rows;
  const duplicateRecordCount = duplicateIssueRows.reduce((total, row) => total + (row.amountIssuePeers?.length ?? 0), 0);
  const issueBatchTruncated = Boolean(lineIssueFilter && lineResource.total > lineResource.rows.length);

  if (!canView) return <DashboardShell><NoPermissionState description="当前角色不能查看销售数据" requiredPermission="outbound.view" /></DashboardShell>;
  if (statePage) return statePage;
  if (!resource.loaded && resource.loading) return <DashboardShell><div className="outbound-page"><PageHeader description="统一查看出库销量与最新导入的销售金额。" title={route?.title ?? '销售数据'} /><LoadingState label="正在加载销售数据" description="正在汇总销量、金额与明细。" skeleton={{ rows: 8, variant: 'table' }} /></div></DashboardShell>;
  if (resource.error && resource.summary.totalQuantity === 0) return <DashboardShell><ErrorState description={resource.error} errorCode="SALES_VOLUME_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} /></DashboardShell>;

  return (
    <DashboardShell>
      <div className="outbound-page sales-volume">
        <PageHeader
          description="统一查看出库销量与最新导入的销售金额。"
          primaryAction={{ key: 'import', label: '导入出库数据', icon: <FileUp aria-hidden size={16} />, disabled: !canImport, disabledReason: !canImport ? writePermissionDisabledReason : undefined, onClick: openImport }}
          secondaryActions={[
            { key: 'mappings', label: '货品匹配', icon: <Eye aria-hidden size={16} />, onClick: () => navigateOutboundPage('/sales/volume/mappings') },
            { key: 'refresh', label: '刷新', icon: <RefreshCw aria-hidden size={16} />, onClick: refreshDashboard }
          ]}
          title={route?.title ?? '销售数据'}
        />
        <Tabs active={view} items={canCorrectGoods ? workspaceTabs : workspaceTabs.filter((item) => item.key !== 'corrections')} onChange={changeView} />
        {view === 'corrections' ? (
          canCorrectGoods ? <GoodsCorrectionWorkspace onCompleted={refreshDashboard} /> : <NoPermissionState description="当前角色不能处理待校正货品" requiredPermission="salesUnit.edit" />
        ) : (
          <>
            {optionsError ? <FeedbackNotice tone="warning" title="部分筛选暂不可用">{optionsError}</FeedbackNotice> : null}
            {optionsLoading ? <LoadingState label="正在加载筛选条件" /> : <FilterPanel filters={filters} onChange={updateFilter} onClear={clearFilters} onGranularityChange={changeGranularity} onRangeChange={updateDateRange} options={options} />}
            <SummaryBand amounts={resource.amounts} canViewAmounts={canViewAmounts} summary={resource.summary} />
            {canViewAmounts && resource.amounts && (resource.amounts.summary.amountMissingRows > 0 || resource.amounts.summary.amountIdentityConflict > 0) ? (
              <FeedbackNotice action={{ label: '查看并处理', onClick: showAmountIssues }} tone="warning" title="部分金额未计入">
                {resource.amounts.summary.amountMissingRows > 0 ? `${resource.amounts.summary.amountMissingRows} 条缺少有效金额。` : ''}
                {resource.amounts.summary.amountIdentityConflict > 0 ? `${resource.amounts.summary.amountIdentityConflict} 条记录需要确认金额归属或是否重复。` : ''}
                {' '}出库数量均已保留。
              </FeedbackNotice>
            ) : null}
            {resource.error ? <FeedbackNotice tone="warning" title="刷新未完成">{resource.error} 当前仍保留上一次成功结果。</FeedbackNotice> : null}
            {view === 'regions' ? <RegionAnalysisPanel canViewAmounts={canViewAmounts} filters={filters} reloadToken={reloadToken} /> : view === 'overview' ? (
              <>
                {resource.summary.totalQuantity === 0 ? <EmptyState description="当前筛选范围内没有仓库出库记录。" title="暂无销售数据" /> : (
                  <div className="sales-volume__analysis-grid">
                    <SalesTrend canViewAmounts={canViewAmounts} data={trendData} granularity={trendGranularity} metric={trendMetric} onGranularity={changeTrendGranularity} onMetric={changeTrendMetric} />
                    <ContributionRanking canViewAmounts={canViewAmounts} data={rankingData} kind={ranking} metric={rankingMetric} onKind={changeRanking} onMetric={changeRankingMetric} />
                  </div>
                )}
                <section className="sales-volume__panel sales-volume__detail-preview">
                  <div className="sales-volume__panel-header">
                    <div className="sales-volume__dimension-heading"><h2>维度统计预览</h2><span>维度</span><SegmentedControl ariaLabel="统计维度" onValueChange={changeDimension} options={dimensionOptions} value={dimension} /></div>
                    <div className="sales-volume__panel-actions"><Button onClick={() => changeView('dimensions')} variant="ghost">查看全部统计</Button><Button onClick={() => changeView('details')} variant="ghost">查看逐行明细</Button></div>
                  </div>
                  {dimension === 'product' && canViewAmounts ? <FeedbackNotice tone="info" title="产品视角口径">产品销量按货品组成数量展开；关联销售额表示该产品参与的货品所带动的最新有效金额，多产品货品会关联到多行，产品行金额不可再次相加。</FeedbackNotice> : null}
                  {previewRows.length === 0 ? <EmptyState description="当前维度暂无记录。" title="暂无明细" /> : <DataTable columns={columnsForKind(dimension, granularity, canViewAmounts)} density="compact" preferenceKey={`sales-volume.preview.${dimension}.${granularity}`} rowKey="id" rows={previewRows} />}
                </section>
              </>
            ) : view === 'dimensions' ? (
              <section className="sales-volume__panel sales-volume__details">
                <div className="sales-volume__panel-header">
                  <div><h2>维度统计</h2><p>{dimension === 'product' ? '产品销量按货品中心的当前组成数量展开，并关联产品参与货品所带动的销售额。' : '用于按周期、店铺和货品分析汇总，不代表原始逐行记录。'}</p></div>
                  <SegmentedControl ariaLabel="统计维度" onValueChange={changeDimension} options={dimensionOptions} value={dimension} />
                </div>
                {resource.loading && resource.loaded ? <LoadingState label="正在更新销售明细" /> : null}
                {dimension === 'product' && canViewAmounts ? <FeedbackNotice tone="info" title="产品视角口径">关联销售额只包含能够明确归属到单一货品的最新有效金额；多产品货品会关联到多个产品，因此产品行金额不可再次相加。</FeedbackNotice> : null}
                <DataTable columns={columnsForKind(dimension, granularity, canViewAmounts)} density="compact" emptyState={{ title: '暂无维度统计', description: '请调整日期、仓库、店铺或货品筛选。' }} loading={resource.loading} preferenceKey={`sales-volume.dimensions.${dimension}.${granularity}`} quickSearch rowKey="id" rows={detailRows} toolbar={{ densityToggle: true }} />
              </section>
            ) : (
              <section className="sales-volume__panel sales-volume__details">
                <div className="sales-volume__panel-header">
                  <div><h2>逐行明细</h2><p>保留服务器中的每一条已确认出库记录；同一订单拆到多个仓库或多个快递单号时会分别显示，不会因订单号相同而合并。</p></div>
                  {lineIssueFilter ? <Button onClick={clearAmountIssueFilter} variant="ghost">查看全部记录</Button> : null}
                </div>
                {lineIssueFilter ? <FeedbackNotice tone="info" title="同订单号、同快递单号仍是多条独立原始数据">每组会一次性展示全部 2 条或多条记录。系统默认按独立数据处理：每条数量分别保留，按行导入的金额也逐条计入；只有确认属于重复导入时，才改为合并。</FeedbackNotice> : null}
                {issueBatchTruncated ? <FeedbackNotice tone="info" title="待处理记录已分页加载">每页最多展示 100 条待处理记录；可使用页底分页查看后续记录，保存处理结果后会回到第一页。</FeedbackNotice> : null}
                {duplicateIssueRows.length > 0 ? (
                  <div className="sales-volume__duplicate-workspace">
                    <div className="sales-volume__duplicate-taskbar">
                      <div><strong>{duplicateIssueRows.length} 组待确认</strong><span>共 {duplicateRecordCount} 条原始记录，所有组已在本页完整展示并默认选择“全部作为独立数据”。</span></div>
                      <Button disabled={!canImport} disabledReason={!canImport ? writePermissionDisabledReason : undefined} loading={resolutionPending} onClick={() => setBatchResolutionConfirmOpen(true)} variant="primary">保存全部处理结果</Button>
                    </div>
                    {!canImport ? <FeedbackNotice tone="info" title="当前角色只能查看">需要出库导入或销售数据导入权限，才能保存这些处理结果。</FeedbackNotice> : null}
                    {resolutionError ? <FeedbackNotice tone="error" title="部分结果未保存">{resolutionError}</FeedbackNotice> : null}
                    <div className="sales-volume__duplicate-list">
                      {duplicateIssueRows.map((row, groupIndex) => {
                        const issueId = row.amountIssueId!;
                        const peers = row.amountIssuePeers ?? [];
                        const draft = duplicateDrafts[issueId] ?? { decision: 'independent' as const, canonicalLineId: peers[0]?.id ?? row.id };
                        return (
                          <section className="sales-volume__duplicate-group" key={issueId}>
                            <div className="sales-volume__duplicate-group-header">
                              <div><span>第 {groupIndex + 1} 组 · {peers.length} 条独立原始记录</span><h3>{textValue(row.orderNo, '未填写订单号')} · {textValue(row.expressNo, '未填写快递单号')}</h3><p>订单号和快递单号相同不代表记录重复。本组 {peers.length} 条数据会整体按所选方式处理。</p></div>
                              <SegmentedControl
                                ariaLabel={`第 ${groupIndex + 1} 组处理方式`}
                                disabled={!canImport || resolutionPending}
                                onValueChange={(value) => updateDuplicateDraft(issueId, { decision: value as DuplicateResolutionDraft['decision'] })}
                                options={[{ value: 'independent', label: `全部作为 ${peers.length} 条独立数据` }, { value: 'merge', label: '确认重复并合并' }]}
                                value={draft.decision}
                              />
                            </div>
                            <DataTable columns={amountIssuePeerColumns} density="compact" preferenceKey="sales-volume.amount-issue-peers" rowKey="id" rows={peers as AmountIssuePeer[]} />
                            {draft.decision === 'merge' ? (
                              <label className="sales-volume__duplicate-canonical"><span>合并后保留哪一条参与统计</span><Select ariaLabel={`第 ${groupIndex + 1} 组合并时保留的记录`} disabled={!canImport || resolutionPending} onValueChange={(canonicalLineId) => updateDuplicateDraft(issueId, { canonicalLineId })} options={peers.map((peer, index) => ({ label: `记录 ${index + 1} · ${peer.sourceFilename} · 数量 ${formatQuantity(peer.quantity)}`, value: peer.id }))} value={draft.canonicalLineId} /></label>
                            ) : <FeedbackNotice tone="success" title={`将保留全部 ${peers.length} 条独立数据`}>每一条原始记录都会保留并分别参与数量统计；按行导入的金额也会逐条计入。</FeedbackNotice>}
                          </section>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                {otherIssueRows.length > 0 || duplicateIssueRows.length === 0 ? (
                  <DataTable
                    columns={columnsForOutboundLines(canViewAmounts)}
                    density="compact"
                    emptyState={{ title: lineIssueFilter ? '没有待处理金额记录' : '暂无逐行明细', description: lineIssueFilter ? '当前筛选范围内没有缺失金额或金额身份冲突。' : '请调整日期、仓库、店铺或货品筛选。' }}
                    error={lineResource.error ? { message: lineResource.error } : null}
                    loading={lineResource.loading}
                    onRowClick={selectDetailLine}
                    pagination={{ page: linePage, pageSize: lineResource.pageSize, total: lineResource.total, mode: 'paged' }}
                    preferenceKey="sales-volume.lines"
                    rowActivationDescription={(row) => `查看订单 ${row.orderNo || '未填写'} 的逐行明细`}
                    rowActivationHasPopup="dialog"
                    rowKey="id"
                    rows={otherIssueRows}
                    toolbar={{ densityToggle: true, columnToggle: true, accessory: <form className="sales-volume__line-search" onSubmit={(event) => { event.preventDefault(); setLinePage(1); setLineSearch(lineSearchDraft.trim()); }}><Input aria-label="搜索逐行明细" onChange={(event) => setLineSearchDraft(event.target.value)} placeholder="搜索订单号、快递单号或货品" value={lineSearchDraft} /><Button type="submit" variant="ghost">搜索</Button>{lineSearch ? <Button onClick={() => { setLineSearch(''); setLineSearchDraft(''); setLinePage(1); }} type="button" variant="ghost">清除</Button> : null}</form> }}
                  />
                ) : null}
                {lineResource.total > lineResource.pageSize ? <nav aria-label="逐行明细分页" className="sales-volume__pagination"><Button disabled={linePage <= 1} onClick={() => setLinePage((page) => Math.max(1, page - 1))} variant="ghost">上一页</Button><span>第 {linePage} / {Math.ceil(lineResource.total / lineResource.pageSize)} 页</span><Button disabled={linePage * lineResource.pageSize >= lineResource.total} onClick={() => setLinePage((page) => page + 1)} variant="ghost">下一页</Button></nav> : null}
              </section>
            )}
          </>
        )}
        <DetailDrawer
          footerActions={selectedLine ? [
            { key: 'close', label: selectedLine.amountStatus === 'conflict' || selectedLine.amountStatus === 'missing' ? '暂不处理' : '关闭', onClick: () => setSelectedLine(null), variant: 'ghost' },
            ...(selectedLine.amountStatus === 'conflict' || selectedLine.amountStatus === 'missing' ? [{ key: 'reimport', label: '重新导入修正文件', onClick: () => { setSelectedLine(null); openImport(); } }] : [])
          ] : []}
          onClose={() => setSelectedLine(null)}
          open={Boolean(selectedLine)}
          subtitle={selectedLine ? `${selectedLine.outboundDate} · ${selectedLine.sourceFilename}` : undefined}
          title="出库记录详情"
          width="xl"
        >
          {selectedLine ? (
            <div className="sales-volume__line-detail">
              {(selectedLine.amountStatus === 'conflict' || selectedLine.amountStatus === 'missing') ? (
                <FeedbackNotice tone="warning" title={selectedLine.amountStatus === 'conflict' ? '这条金额需要处理' : '这条记录缺少金额'}>
                  {selectedLine.amountIssueMessage ?? '该行金额暂未计入。'} 在你确认前，系统不会删除或合并任何出库记录。
                </FeedbackNotice>
              ) : <FeedbackNotice tone="success" title="金额处理正常">{selectedLine.amountStatus === 'package_shared' ? '该金额按包裹只计入一次，包裹内各行数量分别保留。' : '该行金额和数量均已计入。'}</FeedbackNotice>}
              <dl className="sales-volume__line-fields">
                <div><dt>订单号</dt><dd>{textValue(selectedLine.orderNo, '未填写')}</dd></div>
                <div><dt>销售归属</dt><dd>{selectedLine.attributedUserName ? `${selectedLine.attributedUserName}${selectedLine.attributedUserRole ? ` · ${selectedLine.attributedUserRole}` : ''}` : '未分配'}</dd></div>
                <div><dt>快递单号</dt><dd>{textValue(selectedLine.expressNo, '未填写')}</dd></div>
                <div><dt>店铺 · 平台</dt><dd>{shopDisplayName(selectedLine.shopName, selectedLine.shopPlatform)}</dd></div>
                <div><dt>仓库</dt><dd>{selectedLine.warehouseName}</dd></div>
                <div><dt>货品编号</dt><dd>{textValue(selectedLine.salesUnitCode, selectedLine.sourceSkuCode)}</dd></div>
                <div><dt>货品名称</dt><dd>{textValue(selectedLine.salesUnitName, selectedLine.sourceProductName)}</dd></div>
                <div><dt>数量</dt><dd>{formatQuantity(selectedLine.quantity)}</dd></div>
                {canViewAmounts ? <div><dt>导入金额</dt><dd>{selectedLine.amountCents === undefined ? '未提供' : formatCurrency(selectedLine.amountCents)}</dd></div> : null}
                <div><dt>导入记录编号</dt><dd>{selectedLine.batchId}</dd></div>
                <div><dt>来源文件</dt><dd>{selectedLine.sourceFilename}</dd></div>
              </dl>
              {selectedLine.amountIssuePeers && selectedLine.amountIssuePeers.length > 1 ? (
                <section className="sales-volume__issue-comparison">
                  <div><h3>疑似重复对照</h3><p>先核对不同字段，再决定合并还是作为独立发货单位处理。</p></div>
                  {(() => {
                    const peers = selectedLine.amountIssuePeers ?? [];
                    const fields = [
                      ['出库日期', 'outboundDate'], ['付款日期', 'paidDate'], ['仓库', 'warehouseName'], ['店铺', 'shopName'],
                      ['订单号', 'orderNo'], ['快递单号', 'expressNo'], ['货品编号', 'salesUnitCode'], ['来源货品编号', 'sourceSkuCode'],
                      ['货品名称', 'salesUnitName'], ['来源货品名称', 'sourceProductName'], ['数量', 'quantity'], ['导入金额', 'amountCents'],
                      ['来源文件', 'sourceFilename'], ['导入记录编号', 'batchId']
                    ] as const;
                    const differences = fields.filter(([, key]) => new Set(peers.map((peer) => String(peer[key] ?? ''))).size > 1);
                    return differences.length > 0 ? (
                      <div className="sales-volume__difference-list" aria-label="两行数据的不同">
                        <h4>不同字段</h4>
                        {differences.map(([label, key]) => (
                          <div className="sales-volume__difference-row" key={key}>
                            <strong>{label}</strong>
                            {peers.map((peer, index) => <span key={peer.id}>记录 {index + 1}：{key === 'amountCents' && typeof peer[key] === 'number' ? formatCurrency(peer[key] as number) : textValue(peer[key])}</span>)}
                          </div>
                        ))}
                      </div>
                    ) : <FeedbackNotice tone="info" title="关键字段完全一致">没有发现字段差异；它仍可能是重复导入，也可能是同一快递中的两个独立发货单位，请按实际业务选择。</FeedbackNotice>;
                  })()}
                  <DataTable columns={amountIssuePeerColumns} density="compact" preferenceKey="sales-volume.amount-issue-peers" rowKey="id" rows={selectedLine.amountIssuePeers as AmountIssuePeer[]} />
                  {selectedLine.amountIssueType === 'duplicate_identity' && canImport ? (
                    <FeedbackNotice action={{ label: '进入同页批量处理', onClick: () => { setSelectedLine(null); showAmountIssues(); } }} tone="info" title={`${selectedLine.amountIssuePeers.length} 条记录应整组处理`}>系统会在待处理清单中一次性展示所有组，并默认将本组全部记录作为独立数据。</FeedbackNotice>
                  ) : selectedLine.amountIssueResolution ? (
                    <FeedbackNotice tone="success" title="这组记录已处理">{selectedLine.amountIssueResolution === 'independent' ? `已确认为独立数据，组内全部 ${selectedLine.amountIssuePeers.length} 条记录均参与统计。` : '已按所选记录合并，其他原始行只作为证据保留。'}</FeedbackNotice>
                  ) : null}
                </section>
              ) : null}
              {(selectedLine.amountStatus === 'conflict' || selectedLine.amountStatus === 'missing') ? (
                <FeedbackNotice tone="info" title="怎么处理">
                  {selectedLine.amountIssueType === 'duplicate_identity'
                    ? '请在上方核对差异，然后选择“作为独立数据”或“合并，仅保留所选记录”。暂不处理也不会丢失原始行。'
                    : '请补全或修正订单号、快递单号、货品编号或金额口径后重新导入。系统不会提供“直接忽略并隐藏”操作，以免掩盖未计入金额。'}
                </FeedbackNotice>
              ) : null}
            </div>
          ) : null}
        </DetailDrawer>
        <ConfirmDialog
          confirmText="确认并保存全部"
          description={`将一次保存本页完整展示的 ${duplicateIssueRows.length} 组、共 ${duplicateRecordCount} 条原始记录的处理方式。选择独立数据的组会保留组内全部记录；选择合并的组只让所选记录参与统计。`}
          loading={resolutionPending}
          onCancel={() => setBatchResolutionConfirmOpen(false)}
          onConfirm={() => void confirmDuplicateResolutions()}
          open={batchResolutionConfirmOpen}
          title="保存全部处理结果？"
        />
        <DetailDrawer onClose={closeImport} open={importOpen} subtitle="确认成功后会自动刷新导入日期范围。" title="导入出库数据" width="xl">
          <OutboundImportWorkspace embedded key={`${importBatchId || 'new'}-${importSession}`} onConfirmed={handleImportConfirmed} restoreBatchId={importBatchId} />
        </DetailDrawer>
      </div>
    </DashboardShell>
  );
}
