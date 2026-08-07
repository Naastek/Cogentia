import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Eye, FileUp, RefreshCw } from 'lucide-react';
import {
  Bar,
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
  InfoTooltip,
  LoadingState,
  MoneyText,
  MultiSelect,
  NoPermissionState,
  PageHeader,
  Popover,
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
  listOutboundDashboardShopProduct,
  listOutboundDashboardShopSku,
  listOutboundDashboardSku,
  resolveOutboundDuplicateIssue,
  type OutboundDashboardFilterOptions,
  type OutboundDashboardFilters,
  type OutboundDashboardGranularity,
  type OutboundDashboardLine,
  type OutboundDashboardSummary,
  type OutboundImportPreview,
  type OutboundProductRow,
  type OutboundShopProductRow,
  type OutboundShopSkuRow,
  type OutboundSkuRow,
  type SalesDataWorkspaceAmounts
} from '../../api/services/outbound';
import { OutboundImportWorkspace } from './OutboundImportPage';
import { GoodsCorrectionWorkspace } from './GoodsCorrectionWorkspace';
import { RegionAnalysisPanel } from './RegionAnalysisPanel';
import { COLOR_VISION_ACCESSIBLE_SHOP_SERIES_COLORS, trendTooltipItemSortKey } from './salesTrendPresentation';
import './OutboundPages.css';

type WorkspaceView = 'overview' | 'regions' | 'details' | 'dimensions' | 'corrections';
type AnalysisDimension = 'sku' | 'product';
type AnalysisKind = AnalysisDimension | 'shop-sku' | 'shop-product';
type TrendMetric = 'quantity' | 'amount';
type DashboardRow = OutboundShopSkuRow | OutboundSkuRow | OutboundProductRow | OutboundShopProductRow;

type WorkspaceResource = {
  loading: boolean;
  loaded: boolean;
  error: string | null;
  summary: OutboundDashboardSummary;
  trendRows: DashboardRow[];
  rankingRows: DashboardRow[];
  shopTrendRows: DashboardRow[];
  shopRankingRows: DashboardRow[];
  detailRows: DashboardRow[];
  amounts: SalesDataWorkspaceAmounts | null;
  trendAmounts: SalesDataWorkspaceAmounts | null;
  dimensionAmounts: SalesDataWorkspaceAmounts | null;
};

type RankingRow = { id: string; entityId: string; shopId?: string; code: string; name: string; shopName?: string; quantity: number; amountCents?: number };
type AnalysisSelection = Pick<RankingRow, 'id' | 'entityId' | 'shopId' | 'code' | 'name' | 'shopName'>;
type TrendRow = { id: string; periodLabel: string; periodStart: string; quantity: number; amountCents: number; shopQuantities: Record<string, number> };
type ShopSeries = { id: string; name: string; color: string; quantity: number };
type EnrichedDashboardRow = DashboardRow & { id: string; salesAmount?: number };
type AmountIssuePeer = NonNullable<OutboundDashboardLine['amountIssuePeers']>[number] & Record<string, unknown>;
type DuplicateResolutionDraft = { decision: 'merge' | 'independent'; canonicalLineId: string };

const UNLINKED_SHOP_FILTER = '__unlinked__';
const MAX_COMPARISON_SHOPS = 6;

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
  rankingRows: [],
  shopTrendRows: [],
  shopRankingRows: [],
  detailRows: [],
  amounts: null,
  trendAmounts: null,
  dimensionAmounts: null
};

const workspaceTabs = [
  { key: 'overview', label: '概览' },
  { key: 'regions', label: '地域分析' },
  { key: 'details', label: '逐行明细' },
  { key: 'dimensions', label: '维度统计' },
  { key: 'corrections', label: '待校正' }
];

const analysisDimensionOptions = [
  { value: 'sku', label: '货品' },
  { value: 'product', label: '产品' }
];

const trendMetricOptions = [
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

function isWorkspaceView(value: string | null): value is WorkspaceView {
  return value === 'overview' || value === 'regions' || value === 'details' || value === 'dimensions' || value === 'corrections';
}

function isAnalysisDimension(value: string | null): value is AnalysisDimension {
  return value === 'sku' || value === 'product';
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

function initialTrendMetric(): TrendMetric {
  return new URLSearchParams(window.location.search).get('trendMetric') === 'amount' ? 'amount' : 'quantity';
}

function initialView(): WorkspaceView {
  const view = new URLSearchParams(window.location.search).get('view');
  return isWorkspaceView(view) ? view : 'overview';
}

function initialAnalysisDimension(): AnalysisDimension {
  const params = new URLSearchParams(window.location.search);
  const value = params.get('analysisDimension') ?? params.get('dimension') ?? params.get('tab');
  if (value === 'product' || value === 'shop-product') return 'product';
  return 'sku';
}

function initialAnalysisShopIds() {
  const params = new URLSearchParams(window.location.search);
  return Array.from(new Set(params.getAll('analysisShopId').map((value) => value.trim()).filter(Boolean))).slice(0, MAX_COMPARISON_SHOPS);
}

function initialLegacyAnalysisShopsRequested() {
  const params = new URLSearchParams(window.location.search);
  if (params.has('analysisShopId')) return false;
  const legacyDimension = params.get('dimension') ?? params.get('tab');
  return params.get('analysisShop') === '1' || legacyDimension === 'shop-sku' || legacyDimension === 'shop-product';
}

function migrateLegacyAnalysisShopQuery(shopIds: string[]) {
  const url = new URL(window.location.href);
  url.searchParams.delete('analysisShop');
  url.searchParams.delete('analysisShopId');
  for (const shopId of shopIds) url.searchParams.append('analysisShopId', shopId);
  url.searchParams.delete('dimension');
  url.searchParams.delete('tab');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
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
  if ('productId' in row) return `${period}-${'shopId' in row ? `${row.shopId ?? 'shop'}-` : ''}${row.productId}-${index}`;
  if ('shopId' in row) return `${period}-${row.shopId ?? 'shop'}-${row.salesUnitId ?? 'sku'}-${index}`;
  return `${period}-${row.salesUnitId ?? 'sku'}-${index}`;
}

function analysisKind(dimension: AnalysisDimension, includesShop: boolean): AnalysisKind {
  if (includesShop) return dimension === 'product' ? 'shop-product' : 'shop-sku';
  return dimension;
}

function endpointForKind(kind: AnalysisKind, filters: OutboundDashboardFilters) {
  if (kind === 'shop-product') return listOutboundDashboardShopProduct(filters);
  if (kind === 'product') return listOutboundDashboardProduct(filters);
  if (kind === 'shop-sku') return listOutboundDashboardShopSku(filters);
  return listOutboundDashboardSku(filters);
}

function columnsForKind(kind: AnalysisKind, granularity: OutboundDashboardGranularity, canViewAmounts: boolean): Array<Column<EnrichedDashboardRow>> {
  const periodColumn: Array<Column<EnrichedDashboardRow>> = [
    { key: 'periodStart', title: granularity === 'day' ? '日期' : '统计周期', width: granularity === 'day' || granularity === 'month' ? 132 : 188, render: (row) => periodLabel(row, granularity) }
  ];
  if (kind === 'product' || kind === 'shop-product') {
    return [
      ...periodColumn,
      ...(kind === 'shop-product' ? [{ key: 'shop', title: '店铺 · 平台', render: (row: EnrichedDashboardRow) => shopDisplayName((row as OutboundShopProductRow).shop, (row as OutboundShopProductRow).platform), sortable: true }] : []),
      { key: 'productCode', title: '产品编码', width: 168, render: (row) => textValue((row as OutboundProductRow).productCode) },
      { key: 'productName', title: '产品中心产品', render: (row) => textValue((row as OutboundProductRow).productName) },
      { key: 'quantity', title: '产品出库量', type: 'quantity', sortable: true, width: 128 }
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

function AnalysisCombinationControl({ dimension, onDimension, onShops, selectedShopIds, shops }: { dimension: AnalysisDimension; onDimension: (value: string) => void; onShops: (value: string[]) => void; selectedShopIds: string[]; shops: OutboundDashboardFilterOptions['shops'] }) {
  const limitReached = selectedShopIds.length >= MAX_COMPARISON_SHOPS;
  return (
    <div className="sales-volume__combination-control">
      <div className="sales-volume__filter-heading"><strong>分析范围</strong><InfoTooltip content="选择货品或产品口径；可选 1–6 个店铺进行重点对比。不选店铺时按全部店铺逐店展示。" label="分析范围说明" /></div>
      <div className="sales-volume__combination-actions">
        <SegmentedControl ariaLabel="销售趋势主体口径" onValueChange={onDimension} options={analysisDimensionOptions} value={dimension} />
        <MultiSelect
          ariaLabel="趋势对比店铺"
          onValueChange={(value) => onShops(value.slice(0, MAX_COMPARISON_SHOPS))}
          options={shops.map((shop) => ({
            disabled: limitReached && !selectedShopIds.includes(shop.id),
            label: shopDisplayName(shop.name, shop.platform),
            value: shop.id
          }))}
          placeholder="全部店铺"
          value={selectedShopIds}
        />
      </div>
    </div>
  );
}

function TrendFilterPanel({ canViewAmounts, dimension, granularity, metric, onDimension, onGranularity, onMetric, onShops, selectedShopIds, shops }: { canViewAmounts: boolean; dimension: AnalysisDimension; granularity: string; metric: TrendMetric; onDimension: (value: string) => void; onGranularity: (value: string) => void; onMetric: (value: string) => void; onShops: (value: string[]) => void; selectedShopIds: string[]; shops: OutboundDashboardFilterOptions['shops'] }) {
  const limitReached = selectedShopIds.length >= MAX_COMPARISON_SHOPS;
  const amountAvailable = canViewAmounts && dimension === 'sku';
  return (
    <section className="sales-volume__trend-filters" aria-label="销售趋势筛选">
      <div className="sales-volume__filter-heading">
        <strong>筛选条件</strong>
        <InfoTooltip content="选择货品或产品口径；可选 1–6 个店铺进行重点对比。不选店铺时按全部店铺逐店展示。销售金额仅支持货品口径。" label="销售趋势筛选说明" />
      </div>
      <div className="sales-volume__trend-filter-grid">
        <div className="sales-volume__trend-filter-field">
          <span>指标</span>
          <SegmentedControl ariaLabel="趋势指标" onValueChange={onMetric} options={amountAvailable ? trendMetricOptions : trendMetricOptions.slice(0, 1)} value={amountAvailable ? metric : 'quantity'} />
        </div>
        <div className="sales-volume__trend-filter-field sales-volume__trend-filter-field--granularity">
          <span>统计粒度</span>
          <SegmentedControl ariaLabel="趋势统计粒度" className="sales-volume__granularity-control" onValueChange={onGranularity} options={granularityOptions} value={granularity} />
        </div>
        <div className="sales-volume__trend-filter-field">
          <span>分析对象</span>
          <SegmentedControl ariaLabel="销售趋势主体口径" onValueChange={onDimension} options={analysisDimensionOptions} value={dimension} />
        </div>
        <div className="sales-volume__trend-filter-field">
          <span>对比店铺</span>
          <MultiSelect
            ariaLabel="趋势对比店铺"
            onValueChange={(value) => onShops(value.slice(0, MAX_COMPARISON_SHOPS))}
            options={shops.map((shop) => ({
              disabled: limitReached && !selectedShopIds.includes(shop.id),
              label: shopDisplayName(shop.name, shop.platform),
              value: shop.id
            }))}
            placeholder="全部店铺"
            value={selectedShopIds}
          />
        </div>
      </div>
    </section>
  );
}

function ShopLegendPopover({ activeShopIds, onShopSelect, shopSeries }: { activeShopIds: string[]; onShopSelect: (id: string) => void; shopSeries: ShopSeries[] }) {
  const [open, setOpen] = useState(false);
  const visibleShopQuantity = shopSeries.reduce((sum, shop) => sum + shop.quantity, 0);
  return (
    <div className="sales-volume__shop-legend-control">
      <Popover
        ariaLabel="店铺销量图例"
        contentClassName="sales-volume__shop-legend-popover ds-scrollarea"
        onOpenChange={setOpen}
        open={open}
        placement="bottom-end"
        trigger={<Button trailingIcon={<ChevronDown size={16} />} variant="secondary">店铺图例（{shopSeries.length}）</Button>}
      >
        <div className="sales-volume__shop-legend" aria-label="店铺销量占比图例">{shopSeries.map((shop) => {
          const share = visibleShopQuantity > 0 ? shop.quantity / visibleShopQuantity * 100 : 0;
          return <button aria-label={`${shop.name}，销量 ${formatQuantity(shop.quantity)} 件，占比 ${share.toFixed(1)}%，点击${activeShopIds.length === 1 && activeShopIds[0] === shop.id ? '恢复全部店铺' : '只看该店铺'}`} aria-pressed={activeShopIds.includes(shop.id)} key={shop.id} onClick={() => onShopSelect(shop.id)} type="button"><span><i aria-hidden style={{ background: shop.color }} /><strong>{shop.name}</strong><em>{formatQuantity(shop.quantity)} 件 · {share.toFixed(1)}%</em></span><b aria-hidden style={{ background: shop.color, width: `${Math.max(2, share)}%` }} /></button>;
        })}</div>
      </Popover>
    </div>
  );
}

function SalesTrend({ activeShopIds, canViewAmounts, data, dimension, granularity, loading, metric, onDimension, onGranularity, onMetric, onShops, onShopSelect, selection, shopSeries, shops }: { activeShopIds: string[]; canViewAmounts: boolean; data: TrendRow[]; dimension: AnalysisDimension; granularity: string; loading: boolean; metric: TrendMetric; onDimension: (value: string) => void; onGranularity: (value: string) => void; onMetric: (value: string) => void; onShops: (value: string[]) => void; onShopSelect: (id: string) => void; selection: AnalysisSelection | null; shopSeries: ShopSeries[]; shops: OutboundDashboardFilterOptions['shops'] }) {
  const dimensionLabel = dimension === 'product' ? '产品' : '货品';
  const amountAvailable = canViewAmounts && dimension === 'sku';
  const effectiveMetric: TrendMetric = amountAvailable ? metric : 'quantity';
  const metricLabel = effectiveMetric === 'amount' ? '销售金额' : '销量';
  const shopScope = activeShopIds.length > 0 ? `${shopSeries.map((shop) => shop.name).join('、')}内的` : '';
  const selectionLabel = selection ? [selection.code, selection.name].filter(Boolean).join(' · ') : '';
  const scopeLabel = selection ? `${shopScope}${selectionLabel}` : `${shopScope}全部${dimensionLabel}`;
  const shopComparisonVisible = shopSeries.length > 0 && effectiveMetric !== 'amount';
  const shopLegendVisible = shopSeries.length > 0 && effectiveMetric === 'quantity';
  return (
    <section className="sales-volume__panel sales-volume__trend-panel">
      <div className="sales-volume__panel-header">
        <div><h2>销售趋势</h2></div>
      </div>
      <TrendFilterPanel canViewAmounts={canViewAmounts} dimension={dimension} granularity={granularity} metric={metric} onDimension={onDimension} onGranularity={onGranularity} onMetric={onMetric} onShops={onShops} selectedShopIds={activeShopIds} shops={shops} />
      {loading ? <LoadingState label="正在更新销售趋势" /> : <>
        {shopLegendVisible ? <ShopLegendPopover activeShopIds={activeShopIds} onShopSelect={onShopSelect} shopSeries={shopSeries} /> : null}
        <div className="sales-volume__chart" data-amount-series={effectiveMetric === 'amount' ? 'bar' : 'hidden'} data-bar-labels="visible" data-dimension={analysisKind(dimension, activeShopIds.length > 0)} role="img" aria-label={`${scopeLabel}的${metricLabel}时间趋势图${activeShopIds.length > 0 && shopComparisonVisible ? `，店铺分色为${shopSeries.map((shop) => shop.name).join('、')}` : ''}`}>
        <ResponsiveContainer height="100%" width="100%">
          <ComposedChart accessibilityLayer data={data} margin={{ bottom: 4, left: 8, right: 18, top: 28 }}>
            <CartesianGrid stroke="var(--color-border-subtle)" vertical={false} />
            <XAxis axisLine={false} dataKey="periodLabel" fontSize={12} tickLine={false} />
            {effectiveMetric === 'quantity' ? <YAxis axisLine={false} fontSize={12} tickFormatter={(value) => Number(value).toLocaleString('zh-CN')} tickLine={false} width={54} yAxisId="quantity" /> : null}
            {effectiveMetric === 'amount' ? <YAxis axisLine={false} fontSize={12} tickFormatter={(value) => `¥${Math.round(Number(value) / 100).toLocaleString('zh-CN')}`} tickLine={false} width={72} yAxisId="amount" /> : null}
            <Tooltip formatter={(value, name) => name === '销售金额' ? [formatCurrency(Number(value)), name] : [`${Number(value).toLocaleString('zh-CN')} 件`, name]} itemSorter={trendTooltipItemSortKey} labelFormatter={(value) => `统计周期：${String(value)}`} />
            {effectiveMetric !== 'amount' && !shopComparisonVisible ? (
              <Bar dataKey="quantity" fill="var(--color-brand-primary)" maxBarSize={28} name="销量" radius={[4, 4, 0, 0]} yAxisId="quantity">
                <LabelList dataKey="quantity" formatter={(value: unknown) => Number(value).toLocaleString('zh-CN')} position="top" />
              </Bar>
            ) : null}
            {shopComparisonVisible ? shopSeries.map((shop, index) => (
              <Bar
                dataKey={(row: TrendRow) => row.shopQuantities[shop.id] ?? 0}
                fill={shop.color}
                key={shop.id}
                maxBarSize={32}
                name={shop.name}
                radius={index === shopSeries.length - 1 ? [4, 4, 0, 0] : undefined}
                stackId="shops"
                yAxisId="quantity"
              />
            )) : null}
            {shopComparisonVisible ? <Line activeDot={false} dataKey="quantity" dot={false} isAnimationActive={false} name="总销量" stroke="transparent" tooltipType="none" yAxisId="quantity"><LabelList dataKey="quantity" formatter={(value: unknown) => Number(value).toLocaleString('zh-CN')} position="top" /></Line> : null}
            {effectiveMetric === 'amount' ? (
              <Bar dataKey="amountCents" fill="var(--color-status-success)" maxBarSize={28} name="销售金额" radius={[4, 4, 0, 0]} yAxisId="amount">
                <LabelList dataKey="amountCents" formatter={(value: unknown) => formatCurrency(Number(value))} position="top" />
              </Bar>
            ) : null}
          </ComposedChart>
        </ResponsiveContainer>
        </div>
      </>}
    </section>
  );
}

function ContributionRanking({ data, dimension, loading, selectedId, selectedShopCount, canViewAmounts, onSelect, onClear }: { data: RankingRow[]; dimension: AnalysisDimension; loading: boolean; selectedId?: string; selectedShopCount: number; canViewAmounts: boolean; onSelect: (row: RankingRow) => void; onClear: () => void }) {
  const dimensionLabel = dimension === 'product' ? '产品' : '货品';
  const maxQuantity = Math.max(...data.map((row) => row.quantity), 1);
  return (
    <section className="sales-volume__panel sales-volume__ranking-panel">
      <div className="sales-volume__panel-header sales-volume__panel-header--ranking">
        <div><h2>{dimensionLabel}销量排行</h2><p>{selectedShopCount > 0 ? `已汇总所选 ${selectedShopCount} 个店铺。` : '当前为全部店铺汇总。'}点击条目查看对应时间趋势；再次点击或点击列表空白处恢复全部。</p></div>
        {selectedId ? <Button onClick={onClear} variant="ghost">查看全部</Button> : null}
      </div>
      {loading ? <LoadingState label="正在更新销量排行" /> : <div className="sales-volume__ranking-list" onClick={(event) => { if (event.currentTarget === event.target) onClear(); }} role="group" aria-label={`${dimensionLabel}销量排行，可选择查看趋势`}>
        {data.map((row, index) => {
          const primaryIdentity = dimension === 'product' ? row.name : row.code;
          const secondaryIdentity = dimension === 'product' ? (row.code || '产品中心未维护') : row.name;
          const accessibleIdentity = (dimension === 'product' ? [row.name, row.code] : [row.code, row.name]).filter(Boolean).join(' ');
          return (
          <button aria-label={`${row.shopName ? `${row.shopName}，` : ''}${accessibleIdentity}，销量 ${formatQuantity(row.quantity)}${dimension === 'sku' && canViewAmounts ? `，销售金额 ${formatCurrency(row.amountCents ?? 0)}` : ''}`} aria-pressed={selectedId === row.id} data-selected={selectedId === row.id ? 'true' : 'false'} key={`${row.id}-${index}`} onClick={() => onSelect(row)} type="button">
            <span className="sales-volume__ranking-index">{index + 1}</span>
            <span className="sales-volume__ranking-identity"><strong>{primaryIdentity}</strong><small>{row.shopName ? `${row.shopName} · ${secondaryIdentity}` : secondaryIdentity}</small><i aria-hidden style={{ width: `${Math.max(5, row.quantity / maxQuantity * 100)}%` }} /></span>
            <span className="sales-volume__ranking-values"><strong>{formatQuantity(row.quantity)} 件</strong>{dimension === 'sku' && canViewAmounts ? <small>{formatCurrency(row.amountCents ?? 0)}</small> : null}</span>
          </button>
        );})}
      </div>}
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
  const [analysisDimension, setAnalysisDimension] = useState<AnalysisDimension>(() => initialAnalysisDimension());
  const [analysisShopIds, setAnalysisShopIds] = useState<string[]>(() => initialAnalysisShopIds());
  const legacyAnalysisShopsRequested = useRef(initialLegacyAnalysisShopsRequested());
  const [analysisSelection, setAnalysisSelection] = useState<AnalysisSelection | null>(null);
  const [trendMetric, setTrendMetric] = useState<TrendMetric>(() => canViewAmounts ? initialTrendMetric() : 'quantity');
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

  function syncQuery(next: { view?: WorkspaceView; analysisDimension?: AnalysisDimension; analysisShopIds?: string[]; trendGranularity?: Exclude<OutboundDashboardGranularity, 'total'>; trendMetric?: TrendMetric; filters?: OutboundDashboardFilters; amountIssue?: '' | 'any' | 'missing' | 'conflict' }) {
    const url = new URL(window.location.href);
    const nextView = next.view ?? view;
    const nextAnalysisDimension = next.analysisDimension ?? analysisDimension;
    const nextAnalysisShopIds = next.analysisShopIds ?? analysisShopIds;
    const nextTrendGranularity = next.trendGranularity ?? trendGranularity;
    const nextTrendMetric = next.trendMetric ?? trendMetric;
    const nextFilters = next.filters ?? filters;
    url.searchParams.set('view', nextView);
    url.searchParams.set('analysisDimension', nextAnalysisDimension);
    url.searchParams.delete('analysisShop');
    url.searchParams.delete('analysisShopId');
    for (const shopId of nextAnalysisShopIds) url.searchParams.append('analysisShopId', shopId);
    url.searchParams.delete('dimension');
    url.searchParams.delete('ranking');
    url.searchParams.set('trendGranularity', nextTrendGranularity);
    url.searchParams.set('trendMetric', nextTrendMetric);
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
    if (!legacyAnalysisShopsRequested.current || analysisShopIds.length > 0 || options.shops.length === 0) return;
    legacyAnalysisShopsRequested.current = false;
    const nextShopIds = options.shops.slice(0, MAX_COMPARISON_SHOPS).map((shop) => shop.id);
    setAnalysisShopIds(nextShopIds);
    setAnalysisSelection(null);
    migrateLegacyAnalysisShopQuery(nextShopIds);
  }, [analysisShopIds.length, options.shops]);

  useEffect(() => {
    if (!canView || statePage) return undefined;
    let active = true;
    const totalFilters = { ...filters, granularity: 'total' as const };
    const currentAnalysisKind = analysisKind(analysisDimension, analysisShopIds.length > 0);
    const shopAnalysisKind = analysisKind(analysisDimension, true);
    const selectedFilters = analysisSelection
      ? {
          ...filters,
          ...(analysisDimension === 'product' ? { productId: analysisSelection.entityId } : { salesUnitId: analysisSelection.entityId })
        }
      : filters;
    const selectedTotalFilters = { ...selectedFilters, granularity: 'total' as const };
    const trendFilters = { ...selectedFilters, granularity: trendGranularity };
    const amountsRequest = canViewAmounts ? getSalesDataWorkspaceAmounts(totalFilters) : Promise.resolve(null);
    const trendAmountsRequest = canViewAmounts && analysisDimension === 'sku'
      ? getSalesDataWorkspaceAmounts(trendFilters)
      : Promise.resolve(null);
    const dimensionAmountsRequest = canViewAmounts
      ? getSalesDataWorkspaceAmounts(filters)
      : Promise.resolve(null);
    const trendRequest = endpointForKind(currentAnalysisKind, trendFilters);
    const rankingRequest = endpointForKind(currentAnalysisKind, totalFilters);
    const detailRequest = endpointForKind(currentAnalysisKind, filters);
    const shopTrendRequest = currentAnalysisKind === shopAnalysisKind ? trendRequest : endpointForKind(shopAnalysisKind, trendFilters);
    const shopRankingRequest = endpointForKind(shopAnalysisKind, selectedTotalFilters);
    setResource((current) => ({ ...current, loading: true, error: null }));
    Promise.all([
      getOutboundDashboardSummary(filters),
      trendRequest,
      rankingRequest,
      detailRequest,
      shopTrendRequest,
      shopRankingRequest,
      amountsRequest,
      trendAmountsRequest,
      dimensionAmountsRequest
    ]).then(([summary, trend, ranking, detail, shopTrend, shopRanking, amountResponse, trendAmountResponse, dimensionAmountResponse]) => {
      if (!active) return;
      setResource({
        loading: false,
        loaded: true,
        error: null,
        summary: summary.data,
        trendRows: trend.data,
        rankingRows: ranking.data,
        shopTrendRows: shopTrend.data,
        shopRankingRows: shopRanking.data,
        detailRows: detail.data,
        amounts: amountResponse?.data ?? null,
        trendAmounts: trendAmountResponse?.data ?? null,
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
  }, [analysisDimension, analysisSelection, analysisShopIds, canView, canViewAmounts, filters, reloadToken, statePage, trendGranularity]);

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

  function changeAnalysisDimension(next: string) {
    if (!isAnalysisDimension(next) || next === analysisDimension) return;
    setAnalysisDimension(next);
    setAnalysisSelection(null);
    if (next === 'product') setTrendMetric('quantity');
    syncQuery({ analysisDimension: next, trendMetric: next === 'product' ? 'quantity' : trendMetric });
  }

  function changeAnalysisShops(next: string[]) {
    const normalized = Array.from(new Set(next)).slice(0, MAX_COMPARISON_SHOPS);
    const nextFilters = normalized.length > 0 && filtersRef.current.shopId
      ? { ...filtersRef.current, shopId: '' }
      : filtersRef.current;
    if (nextFilters !== filtersRef.current) {
      filtersRef.current = nextFilters;
      setFilters(nextFilters);
      setLinePage(1);
    }
    setAnalysisShopIds(normalized);
    setAnalysisSelection(null);
    syncQuery({ analysisShopIds: normalized, filters: nextFilters });
  }

  function selectAnalysisShopFromLegend(shopId: string) {
    changeAnalysisShops(analysisShopIds.length === 1 && analysisShopIds[0] === shopId ? [] : [shopId]);
  }

  function selectAnalysisRow(row: RankingRow) {
    setAnalysisSelection((current) => current?.id === row.id ? null : {
      id: row.id,
      entityId: row.entityId,
      shopId: row.shopId,
      code: row.code,
      name: row.name,
      shopName: row.shopName
    });
  }

  function changeTrendMetric(next: string) {
    if (next !== 'quantity' && (next !== 'amount' || !canViewAmounts || analysisDimension !== 'sku')) return;
    setTrendMetric(next);
    syncQuery({ trendMetric: next });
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
    if (key === 'shopId' && value && analysisShopIds.length > 0) {
      const nextFilters = { ...filtersRef.current, shopId: value };
      filtersRef.current = nextFilters;
      setFilters(nextFilters);
      setLinePage(1);
      setAnalysisShopIds([]);
      setAnalysisSelection(null);
      syncQuery({ analysisShopIds: [], filters: nextFilters });
      return;
    }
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

  const selectedShopSet = useMemo(() => new Set(analysisShopIds), [analysisShopIds]);
  const shopSeries = useMemo<ShopSeries[]>(() => {
    const totals = new Map<string, { name: string; quantity: number }>();
    for (const row of resource.shopRankingRows) {
      if (!('shopId' in row)) continue;
      const id = textValue(row.shopId, UNLINKED_SHOP_FILTER);
      const current = totals.get(id);
      totals.set(id, {
        name: current?.name ?? shopDisplayName(row.shop, row.platform),
        quantity: (current?.quantity ?? 0) + numberValue(row.quantity)
      });
    }
    const ids = analysisShopIds.length > 0
      ? analysisShopIds
      : Array.from(totals.entries()).sort((a, b) => b[1].quantity - a[1].quantity).map(([id]) => id);
    return ids.map((id, index) => {
      const shop = options.shops.find((item) => item.id === id);
      const total = totals.get(id);
      return {
        id,
        name: total?.name ?? (shop ? shopDisplayName(shop.name, shop.platform) : id === UNLINKED_SHOP_FILTER ? '未关联店铺' : id),
        color: COLOR_VISION_ACCESSIBLE_SHOP_SERIES_COLORS[index % COLOR_VISION_ACCESSIBLE_SHOP_SERIES_COLORS.length]!,
        quantity: total?.quantity ?? 0
      };
    });
  }, [analysisShopIds, options.shops, resource.shopRankingRows]);

  const trendData = useMemo<TrendRow[]>(() => {
    const grouped = new Map<string, TrendRow>();
    const trendRows = analysisShopIds.length > 0 ? resource.trendRows : resource.shopTrendRows;
    for (const row of trendRows) {
      const shopId = 'shopId' in row ? textValue(row.shopId, UNLINKED_SHOP_FILTER) : undefined;
      if (analysisShopIds.length > 0 && (!shopId || !selectedShopSet.has(shopId))) continue;
      const periodStart = row.periodStart ?? 'total';
      const current = grouped.get(periodStart);
      const shopQuantities = { ...(current?.shopQuantities ?? {}) };
      if (shopId) shopQuantities[shopId] = (shopQuantities[shopId] ?? 0) + numberValue(row.quantity);
      grouped.set(periodStart, {
        id: periodStart,
        periodStart,
        periodLabel: periodLabel(row, trendGranularity),
        quantity: (current?.quantity ?? 0) + numberValue(row.quantity),
        amountCents: current?.amountCents ?? 0,
        shopQuantities
      });
    }
    const amountRows = analysisShopIds.length > 0 ? resource.trendAmounts?.dimensions.shopSalesUnits : resource.trendAmounts?.trend;
    for (const row of amountRows ?? []) {
      if (analysisShopIds.length > 0) {
        const shopId = row.id?.split('\u001e')[0] ?? '';
        if (!selectedShopSet.has(shopId)) continue;
      }
      const periodStart = row.periodStart ?? 'total';
      const current = grouped.get(periodStart) ?? { id: periodStart, periodStart, periodLabel: periodLabel(row, trendGranularity), quantity: 0, amountCents: 0, shopQuantities: {} };
      grouped.set(periodStart, { ...current, amountCents: current.amountCents + numberValue(row.salesAmountCents) });
    }
    return Array.from(grouped.values()).sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  }, [analysisShopIds.length, resource.shopTrendRows, resource.trendAmounts?.dimensions.shopSalesUnits, resource.trendAmounts?.trend, resource.trendRows, selectedShopSet, trendGranularity]);

  const rankingData = useMemo<RankingRow[]>(() => {
    const amountById = new Map<string, number>();
    const amountRows = analysisShopIds.length > 0 ? resource.amounts?.dimensions.shopSalesUnits : resource.amounts?.dimensions.salesUnits;
    for (const row of amountRows ?? []) {
      if (!row.id) continue;
      const [shopId, entityId] = analysisShopIds.length > 0 ? row.id.split('\u001e') : ['', row.id];
      if (analysisShopIds.length > 0 && !selectedShopSet.has(shopId ?? '')) continue;
      if (entityId) amountById.set(entityId, (amountById.get(entityId) ?? 0) + numberValue(row.salesAmountCents));
    }
    const grouped = new Map<string, RankingRow>();
    if (analysisDimension === 'product') {
      for (const row of resource.rankingRows as Array<OutboundProductRow | OutboundShopProductRow>) {
        const shopId = 'shopId' in row ? textValue(row.shopId, UNLINKED_SHOP_FILTER) : undefined;
        if (analysisShopIds.length > 0 && (!shopId || !selectedShopSet.has(shopId))) continue;
        const current = grouped.get(row.productId);
        grouped.set(row.productId, { id: row.productId, entityId: row.productId, code: textValue(row.productCode, ''), name: textValue(row.productName), quantity: (current?.quantity ?? 0) + numberValue(row.quantity) });
      }
      return Array.from(grouped.values()).sort((a, b) => b.quantity - a.quantity).slice(0, 8);
    }
    for (const row of resource.rankingRows as Array<OutboundSkuRow | OutboundShopSkuRow>) {
      const shopId = 'shopId' in row ? textValue(row.shopId, UNLINKED_SHOP_FILTER) : undefined;
      if (analysisShopIds.length > 0 && (!shopId || !selectedShopSet.has(shopId))) continue;
      const entityId = row.salesUnitId ?? row.salesUnitCode;
      const current = grouped.get(entityId);
      grouped.set(entityId, { id: entityId, entityId, code: textValue(row.salesUnitCode), name: textValue(row.salesUnitName, row.salesUnitCode), quantity: (current?.quantity ?? 0) + numberValue(row.quantity), amountCents: amountById.get(entityId) ?? 0 });
    }
    return Array.from(grouped.values()).sort((a, b) => b.quantity - a.quantity).slice(0, 8);
  }, [analysisDimension, analysisShopIds.length, resource.amounts?.dimensions.salesUnits, resource.amounts?.dimensions.shopSalesUnits, resource.rankingRows, selectedShopSet]);

  const detailRows = useMemo<EnrichedDashboardRow[]>(() => {
    const currentAnalysisKind = analysisKind(analysisDimension, analysisShopIds.length > 0);
    const amountRows = currentAnalysisKind === 'shop-sku'
      ? resource.dimensionAmounts?.dimensions.shopSalesUnits
      : currentAnalysisKind === 'sku'
        ? resource.dimensionAmounts?.dimensions.salesUnits
        : [];
    return resource.detailRows.filter((row) => {
      if (analysisShopIds.length === 0) return true;
      const shopId = 'shopId' in row ? textValue(row.shopId, UNLINKED_SHOP_FILTER) : undefined;
      return Boolean(shopId && selectedShopSet.has(shopId));
    }).map((row, index) => {
      const salesUnitId = 'salesUnitId' in row ? row.salesUnitId : null;
      const periodStart = row.periodStart ?? 'total';
      const amountId = currentAnalysisKind === 'shop-sku' && 'shopId' in row
        ? `${row.shopId ?? ''}\u001e${salesUnitId ?? ''}`
        : salesUnitId;
      const matches = amountRows?.filter((item) => item.id === amountId && (item.periodStart ?? 'total') === periodStart) ?? [];
      const salesAmountCents = matches.reduce((sum, item) => sum + item.salesAmountCents, 0);
      return {
        ...row,
        id: rowId(row, index),
        ...(canViewAmounts && analysisDimension === 'sku' ? {
          salesAmount: salesAmountCents / 100
        } : {})
      };
    });
  }, [analysisDimension, analysisShopIds.length, canViewAmounts, resource.detailRows, resource.dimensionAmounts?.dimensions, selectedShopSet]);
  const granularity = filters.granularity ?? 'week';
  const currentAnalysisKind = analysisKind(analysisDimension, analysisShopIds.length > 0);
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
                  <section className="sales-volume__analysis" aria-label="销售趋势分析">
                    <div className="sales-volume__analysis-grid">
                      <SalesTrend
                        activeShopIds={analysisShopIds}
                        canViewAmounts={canViewAmounts}
                        data={trendData}
                        dimension={analysisDimension}
                        granularity={trendGranularity}
                        loading={resource.loading}
                        metric={trendMetric}
                        onDimension={changeAnalysisDimension}
                        onGranularity={changeTrendGranularity}
                        onMetric={changeTrendMetric}
                        onShops={changeAnalysisShops}
                        onShopSelect={selectAnalysisShopFromLegend}
                        selection={analysisSelection}
                        shopSeries={shopSeries}
                        shops={options.shops}
                      />
                      <ContributionRanking canViewAmounts={canViewAmounts} data={rankingData} dimension={analysisDimension} loading={resource.loading} selectedId={analysisSelection?.id} selectedShopCount={analysisShopIds.length} onClear={() => setAnalysisSelection(null)} onSelect={selectAnalysisRow} />
                    </div>
                  </section>
                )}
              </>
            ) : view === 'dimensions' ? (
              <section className="sales-volume__panel sales-volume__details">
                <div className="sales-volume__panel-header">
                  <div><h2>组合明细</h2><p>沿用销售趋势的自由组合，按当前时间粒度展开，不代表原始逐行记录。</p></div>
                </div>
                <AnalysisCombinationControl dimension={analysisDimension} onDimension={changeAnalysisDimension} onShops={changeAnalysisShops} selectedShopIds={analysisShopIds} shops={options.shops} />
                {resource.loading && resource.loaded ? <LoadingState label="正在更新销售明细" /> : null}
                {analysisDimension === 'product' ? <FeedbackNotice tone="info" title="产品出库量口径">产品数量按货品组成拆解为实际出库量；产品与销售金额无法一一可靠归属，因此不展示产品金额。</FeedbackNotice> : null}
                <DataTable columns={columnsForKind(currentAnalysisKind, granularity, canViewAmounts)} density="compact" emptyState={{ title: '暂无组合明细', description: '请调整日期、仓库、店铺、货品或分析组合。' }} loading={resource.loading} preferenceKey={`sales-volume.dimensions.${currentAnalysisKind}.${granularity}`} quickSearch rowKey="id" rows={detailRows} toolbar={{ densityToggle: true }} />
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
