import { type KeyboardEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icons } from '@ds';
import {
  AppShell,
  Button,
  ConfirmDialog,
  DataTable,
  DatePicker,
  DateText,
  DetailDrawer,
  EmptyState,
  EChart,
  ErrorState,
  FeedbackNotice,
  Input,
  InfoTooltip,
  LoadingState,
  MoneyText,
  MultiSelect,
  NoPermissionState,
  OperationNotification,
  PageHeader,
  Popover,
  SectionHeader,
  SegmentedControl,
  Select,
  Tabs,
  StatusBadge,
  SummaryPanel,
  SummaryMetric,
  SummaryRow,
  SummaryFact,
  standardDataTableTaskViewIds,
  notification,
  writePermissionDisabledReason
} from '@ds';
import type { ChartTheme, Column, DateRangePrecision, DateRangeValue } from '@ds';
import { GoodsCorrectionWorkspace, useProvideAiInsightsContext } from '@bc';
import { getRuntimePermissions, hasAnyPermission } from '@lib/permission';
import { useNavigationGuard, type PendingNavigation } from '@lib/navigation/useNavigationGuard';
import { useUnsavedChangesWarning } from '@lib/navigation/useUnsavedChangesWarning';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { ApiError, clearApiGetCache } from '../../api/client';
import {
  getOutboundDashboardSummary,
  getSalesDataWorkspaceAmounts,
  listOutboundDashboardFilters,
  listOutboundDashboardLines,
  listOutboundDashboardProduct,
  listOutboundDashboardShopProduct,
  listOutboundDashboardShopSku,
  listOutboundDashboardSku,
  type OutboundDashboardFilterOptions,
  type OutboundDashboardFilters,
  type OutboundDashboardGranularity,
  type OutboundDashboardLine,
  type OutboundDashboardSummary,
  type OutboundImportPreview,
  type OutboundImportMonthlyData,
  type OutboundImportSourceFileHistoryItem,
  type PendingOutboundImportBatch,
  type OutboundProductRow,
  type OutboundShopProductRow,
  type OutboundShopSkuRow,
  type OutboundSkuRow,
  type SalesDataWorkspaceAmounts,
  downloadOutboundImportSourceFile,
  downloadOutboundImportMonthlyData,
  listOutboundImportMonthlyData,
  listOutboundImportSourceFiles,
  listPendingOutboundImportBatches
} from '../../api/services/outbound';
import { OutboundImportWorkspace, type OutboundImportState } from './OutboundImportPage';
import { RegionAnalysisPanel } from './RegionAnalysisPanel';
import { SHOP_SERIES_COLOR_COUNT, assignShopSeriesColorIndices, initialMonthZoomStart, shouldShowShopPointLabels, trendValueLabelLayout } from './salesTrendPresentation';
import './OutboundPages.css';

type WorkspaceView = 'overview' | 'regions' | 'details' | 'dimensions' | 'corrections';
type AnalysisDimension = 'sku' | 'product';
type AnalysisKind = AnalysisDimension | 'shop-sku' | 'shop-product';
type TrendMetric = 'quantity' | 'amount';
type TrendChartType = 'bar' | 'line';
type TrendAnalysisView = 'sku-quantity' | 'sku-amount' | 'product-quantity';
type KeyboardTrendCursor = { dateIndex: number; shopIndex: number };
type DashboardRow = OutboundShopSkuRow | OutboundSkuRow | OutboundProductRow | OutboundShopProductRow;

type WorkspaceResource = {
  loading: boolean;
  loaded: boolean;
  requestKey: string;
  dataRequestKey: string;
  dataShape: string;
  summaryLoading: boolean;
  summaryLoaded: boolean;
  summaryError: string | null;
  amountsLoading: boolean;
  amountsError: string | null;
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
type TrendRow = { id: string; periodLabel: string; periodStart: string; quantity: number; amountCents: number; shopQuantities: Record<string, number>; shopAmounts: Record<string, number> };
type ShopSeries = { id: string; name: string; color: string; colorIndex: number; quantity: number; amountCents: number };
type EnrichedDashboardRow = DashboardRow & { id: string; salesAmount?: number };
type AmountIssuePeer = NonNullable<OutboundDashboardLine['amountIssuePeers']>[number] & Record<string, unknown>;
type PendingImportResource = {
  loading: boolean;
  error: string | null;
  batches: PendingOutboundImportBatch[] | null;
  total: number | null;
  page: number | null;
};
type LocalPendingImport = Pick<PendingOutboundImportBatch, 'batchId' | 'sourceFilename'>;
type SourceFileResource = {
  loading: boolean;
  error: string | null;
  files: OutboundImportSourceFileHistoryItem[] | null;
  total: number | null;
  page: number | null;
};
type MonthlyDataResource = {
  loading: boolean;
  error: string | null;
  months: OutboundImportMonthlyData[] | null;
  total: number | null;
  page: number | null;
};

const UNLINKED_SHOP_FILTER = '__unlinked__';
const MAX_COMPARISON_SHOPS = 6;

const emptySummary: OutboundDashboardSummary = {
  totalQuantity: 0,
  goodsCount: 0,
  shopsCount: 0,
  warehousesCount: 0,
  latestOutboundDate: '',
  latestConfirmedAt: '',
  latestConfirmedBy: ''
};

const emptyResource: WorkspaceResource = {
  loading: true,
  loaded: false,
  requestKey: '',
  dataRequestKey: '',
  dataShape: '',
  summaryLoading: true,
  summaryLoaded: false,
  summaryError: null,
  amountsLoading: false,
  amountsError: null,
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

const emptyPendingImportResource: PendingImportResource = {
  loading: false,
  error: null,
  batches: null,
  total: null,
  page: null
};

const emptySourceFileResource: SourceFileResource = {
  loading: false,
  error: null,
  files: null,
  total: null,
  page: null
};

const emptyMonthlyDataResource: MonthlyDataResource = {
  loading: false,
  error: null,
  months: null,
  total: null,
  page: null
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

const trendAnalysisViewOptions = [
  { value: 'sku-quantity', label: '货品销量' },
  { value: 'sku-amount', label: '货品销售金额' },
  { value: 'product-quantity', label: '产品销量' }
];

const granularityOptions = [
  { value: 'day', label: '按日' },
  { value: 'week', label: '按周' },
  { value: 'biweek', label: '按双周' },
  { value: 'month', label: '按月' },
  { value: 'quarter', label: '按季度' },
  { value: 'year', label: '按年' }
];

const trendChartTypeOptions = [
  { value: 'bar', label: '柱状图' },
  { value: 'line', label: '折线图' }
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
  const granularity = params.get('granularity') ?? params.get('trendGranularity');
  const monthRange = currentMonthRange();
  return {
    dateFrom: params.get('dateFrom') ?? monthRange.from,
    dateTo: params.get('dateTo') ?? monthRange.to,
    warehouseId: params.get('warehouseId') ?? '',
    shopId: params.get('shopId') ?? '',
    salesUnitId: '',
    granularity: isOverviewGranularity(granularity) ? granularity : 'day'
  };
}

function migrateLegacyGranularityQuery(granularity: Exclude<OutboundDashboardGranularity, 'total'>) {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('trendGranularity')) return;
  url.searchParams.set('granularity', granularity);
  url.searchParams.delete('trendGranularity');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

function initialTrendMetric(fallback: TrendMetric = 'quantity'): TrendMetric {
  const value = new URLSearchParams(window.location.search).get('trendMetric');
  return value === 'amount' || value === 'quantity' ? value : fallback;
}

function initialTrendChartType(): TrendChartType {
  return new URLSearchParams(window.location.search).get('chartType') === 'line' ? 'line' : 'bar';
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
  url.searchParams.delete('analysisEntityId');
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

function formatRoundedCurrency(valueCents: number) {
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(valueCents / 100);
}

function escapeChartTooltipHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

function formatTrendTooltip(params: unknown, formatValue: (value: number) => string, owner: string, activeSeries: string | null) {
  const entries = (Array.isArray(params) ? params : [params]).flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const item = entry as { axisValueLabel?: unknown; marker?: unknown; seriesName?: unknown; value?: unknown };
    const value = typeof item.value === 'number' ? item.value : Number(item.value);
    if (!Number.isFinite(value)) return [];
    return [{
      date: typeof item.axisValueLabel === 'string' ? item.axisValueLabel : '',
      marker: typeof item.marker === 'string' ? item.marker : '',
      seriesName: typeof item.seriesName === 'string' ? item.seriesName : '数据',
      value
    }];
  });
  if (!entries.length) return '';
  const date = escapeChartTooltipHtml(entries[0].date);
  const rows = entries.map((entry) => `<div class="sales-volume__chart-tooltip-row" data-series-name="${escapeChartTooltipHtml(entry.seriesName)}" data-active="${entry.seriesName === activeSeries}" data-muted="${activeSeries !== null && entry.seriesName !== activeSeries}">${entry.marker}<span>${escapeChartTooltipHtml(entry.seriesName)}</span><strong>${escapeChartTooltipHtml(formatValue(entry.value))}</strong></div>`).join('');
  return `<div class="sales-volume__chart-tooltip-content" data-tooltip-owner="${escapeChartTooltipHtml(owner)}"><strong>${date}</strong>${rows}</div>`;
}

function DetailedCurrencyValue({ valueCents }: { valueCents: number }) {
  const precise = formatCurrency(valueCents);
  return (
    <strong aria-label={precise} title={precise}>
      <MoneyText maximumFractionDigits={0} value={valueCents / 100} />
    </strong>
  );
}

function SummaryCurrencyValue({ canViewAmounts, valueCents }: { canViewAmounts: boolean; valueCents: number | null }) {
  if (!canViewAmounts) return <strong>权限受限</strong>;
  if (valueCents === null) return <strong aria-label="金额加载中">—</strong>;
  return <DetailedCurrencyValue valueCents={valueCents} />;
}

function shopDisplayName(shop: unknown, platform: unknown) {
  const name = textValue(shop);
  const platformName = textValue(platform, '');
  return platformName ? `${name} · ${platformName}` : name;
}

function formatUpdateDate(value: string) {
  if (!value) return '尚无更新';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const parts = new Intl.DateTimeFormat('zh-CN', {
    year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Shanghai'
  }).formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}/${part('month')}/${part('day')} ${part('hour')}:${part('minute')}`;
}

function formatPendingImportPeriod(periodStart: string | null, periodEnd: string | null) {
  if (periodStart && periodEnd) return periodStart === periodEnd ? periodStart : `${periodStart} 至 ${periodEnd}`;
  if (periodStart) return `${periodStart} 起`;
  if (periodEnd) return `截至 ${periodEnd}`;
  return '日期待确认';
}

function pendingImportStatusLabel(status: PendingOutboundImportBatch['status']) {
  switch (status) {
    case 'processing': return '检查中';
    case 'confirming': return '确认中';
    case 'reconciling': return '对账中';
    default: return '待确认';
  }
}

function PendingImportBatchRow({ batch, onResume }: { batch: PendingOutboundImportBatch; onResume: (batch: PendingOutboundImportBatch) => void }) {
  return <li>
    <strong>{batch.warehouseName || '仓库待确认'}</strong>
    <span>{batch.sourceFilename || '来源文件待确认'}</span>
    <span>日期：{formatPendingImportPeriod(batch.periodStart, batch.periodEnd)}</span>
    <span>状态：{pendingImportStatusLabel(batch.status)} · {formatQuantity(batch.rowCount)} 行</span>
    <span>创建：<DateText format="datetime" value={batch.createdAt} /></span>
    <span>批次：{batch.batchId}</span>
    <Button onClick={() => onResume(batch)} variant="ghost">继续导入</Button>
  </li>;
}

function LocalPendingImportRow({ batch, onResume }: { batch: LocalPendingImport; onResume: (batch: LocalPendingImport) => void }) {
  return <li>
    <strong>当前保留</strong>
    <span>{batch.sourceFilename || '来源文件待确认'}</span>
    <span>批次：{batch.batchId}</span>
    <span>状态、行数和创建时间将在恢复批次后显示。</span>
    <Button onClick={() => onResume(batch)} variant="ghost">继续导入</Button>
  </li>;
}

function sourceFileStatus(file: OutboundImportSourceFileHistoryItem) {
  const mainStatus = (() => {
    switch (file.batchStatus) {
    case 'processing': return '检查中';
    case 'failed': return '处理失败';
    case 'confirming': return '确认中';
    case 'reconciling': return '对账中';
    case 'confirmed': return '已导入';
    case 'previewed': return '待确认';
    case 'replaced': return '已被后续数据替换';
    case 'voided': return '已作废';
    default: return '已保存';
    }
  })();
  const runningBatch = file.batchStatus === 'processing' || file.batchStatus === 'confirming' || file.batchStatus === 'reconciling';
  const recentAttempt = file.latestAttempt;
  const recentStatus = recentAttempt?.status === 'failed'
    ? recentAttempt.stage === 'inspect'
      ? '最近读取失败'
      : recentAttempt.stage === 'preview' || recentAttempt.stage === 'recheck'
        ? '最近检查失败'
        : recentAttempt.stage === 'confirm'
          ? '最近确认尝试未完成'
          : '最近操作失败'
    : recentAttempt?.status === 'started' && !runningBatch
      ? recentAttempt.stage === 'inspect'
        ? '最近读取中'
        : recentAttempt.stage === 'preview' || recentAttempt.stage === 'recheck'
          ? '最近检查中'
          : recentAttempt.stage === 'confirm'
            ? '最近确认中'
            : '最近操作处理中'
      : '';
  const details = [recentStatus, !file.contentAvailable ? '原件已被新上传替换' : ''].filter(Boolean);
  return details.length > 0 ? `${mainStatus} · ${details.join(' · ')}` : mainStatus;
}

function formatSourceFileSize(byteSize: number) {
  if (byteSize < 1024) return `${byteSize} B`;
  if (byteSize < 1024 * 1024) return `${(byteSize / 1024).toFixed(1)} KB`;
  return `${(byteSize / (1024 * 1024)).toFixed(1)} MB`;
}

function inclusiveDayCount(dateFrom?: string, dateTo?: string) {
  const from = dateFrom?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const to = dateTo?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!from || !to) return 1;
  const fromTime = Date.UTC(Number(from[1]), Number(from[2]) - 1, Number(from[3]));
  const toTime = Date.UTC(Number(to[1]), Number(to[2]) - 1, Number(to[3]));
  return Math.max(1, Math.floor((toTime - fromTime) / 86_400_000) + 1);
}

function averagePeriodEnd(dateFrom?: string, dateTo?: string, latestOutboundDate?: string) {
  if (!latestOutboundDate || (dateFrom && latestOutboundDate < dateFrom)) return dateTo;
  if (!dateTo || latestOutboundDate < dateTo) return latestOutboundDate;
  return dateTo;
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
  return '缺少金额';
}

function amountStatusSemantic(status?: OutboundDashboardLine['amountStatus']) {
  if (status === 'included' || status === 'package_shared') return 'active';
  if (status === 'conflict') return 'warning';
  return 'pending';
}

function columnsForOutboundLines(canViewAmounts: boolean): Array<Column<OutboundDashboardLine>> {
  return [
    { key: 'outboundDate', title: '出库日期', type: 'date', width: 124, frozen: 'left', sortable: true },
    { key: 'shopName', title: '店铺 · 平台', minWidth: 180, render: (row) => shopDisplayName(row.shopName, row.shopPlatform), sortable: true },
    { key: 'warehouseName', title: '仓库', minWidth: 150, sortable: true },
    { key: 'sourceDocumentNo', title: 'CK 单号', minWidth: 180, render: (row) => textValue(row.sourceDocumentNo, '未填写') },
    { key: 'orderNo', title: '订单号', minWidth: 180, render: (row) => textValue(row.orderNo, '未填写') },
    { key: 'sourceSubOrderNo', title: '子单号', minWidth: 180, render: (row) => textValue(row.sourceSubOrderNo, '未填写') },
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
    return <DashboardShell><div className="outbound-page"><LoadingState label="正在加载销售数据" skeleton={{ rows: 8, variant: 'table' }} /></div></DashboardShell>;
  }
  if (state === 'error') return <DashboardShell><ErrorState description="销售数据加载失败" errorCode="OUTBOUND_DASHBOARD_ERROR" /></DashboardShell>;
  if (state === 'empty') return <DashboardShell><EmptyState title="暂无销售数据" /></DashboardShell>;
  return null;
}

function FilterPanel({
  canViewAmounts,
  dimension,
  filters,
  metric,
  onAnalysisView,
  onChange,
  onClear,
  onGranularityChange,
  onRangeChange,
  options,
  showAnalysisControls
}: {
  canViewAmounts: boolean;
  dimension: AnalysisDimension;
  filters: OutboundDashboardFilters;
  metric: TrendMetric;
  onAnalysisView: (value: string) => void;
  onChange: (key: keyof OutboundDashboardFilters, value: string) => void;
  onClear: () => void;
  onGranularityChange: (value: string) => void;
  onRangeChange: (value: DateRangeValue) => void;
  options: OutboundDashboardFilterOptions;
  showAnalysisControls: boolean;
}) {
  const [rangePrecision, setRangePrecision] = useState<DateRangePrecision>('month');
  const defaultRange = currentMonthRange();
  const canClear = Boolean(
    filters.warehouseId || filters.shopId || filters.salesUnitId ||
    filters.dateFrom !== defaultRange.from || filters.dateTo !== defaultRange.to
  );
  const analysisView: TrendAnalysisView = dimension === 'product' ? 'product-quantity' : metric === 'amount' ? 'sku-amount' : 'sku-quantity';
  const analysisOptions = canViewAmounts ? trendAnalysisViewOptions : trendAnalysisViewOptions.filter((option) => option.value !== 'sku-amount');
  return (
    <section className="sales-volume__filter-bar" aria-label="销售数据筛选">
      <div className="sales-volume__scope-section">
        <div className="sales-volume__section-heading"><strong>统计范围</strong></div>
        <div className="sales-volume__scope-controls">
          <label className="outbound-page__field outbound-page__field--date-range">
            <span className="ds-visually-hidden">统计日期</span>
            <DatePicker
              ariaLabel="统计日期"
              defaultView="exact"
              mode="range"
              onPrecisionChange={setRangePrecision}
              onValueChange={onRangeChange}
              precision={rangePrecision}
              precisionOptions={['week', 'biweek', 'month', 'quarter', 'year']}
              precisionSelection
              value={{ from: filters.dateFrom ?? '', to: filters.dateTo ?? '' }}
            />
          </label>
          <Select ariaLabel="仓库" onValueChange={(value) => onChange('warehouseId', value)} options={options.warehouses.map((item) => ({ label: item.name, value: item.id }))} placeholder="全部仓库" value={filters.warehouseId ?? ''} />
          <Select ariaLabel="店铺" onValueChange={(value) => onChange('shopId', value)} options={options.shops.map((item) => ({ label: shopDisplayName(item.name, item.platform), value: item.id }))} placeholder="全部店铺" value={filters.shopId ?? ''} />
          {canClear ? <Button onClick={onClear} variant="ghost">恢复本月默认</Button> : null}
        </div>
      </div>
      {showAnalysisControls ? (
        <div className="sales-volume__analysis-controls" aria-label="图表显示设置" role="group">
          <div className="sales-volume__trend-filter-field sales-volume__trend-filter-field--analysis">
            <SegmentedControl ariaLabel="趋势内容" onValueChange={onAnalysisView} options={analysisOptions} value={analysisView} />
          </div>
          <div className="sales-volume__trend-filter-field sales-volume__trend-filter-field--granularity">
            <SegmentedControl ariaLabel="时间单位" className="sales-volume__granularity-control" onValueChange={onGranularityChange} options={granularityOptions} value={filters.granularity ?? 'day'} />
          </div>
        </div>
      ) : null}
    </section>
  );
}

function SummaryBand({ summary, amounts, canViewAmounts, filters, metric, ranking, shops, unattributedRankingCount, showContributions }: {
  summary: OutboundDashboardSummary;
  amounts: SalesDataWorkspaceAmounts | null;
  canViewAmounts: boolean;
  filters: OutboundDashboardFilters;
  metric: TrendMetric;
  ranking: RankingRow[];
  shops: ShopSeries[];
  unattributedRankingCount: number;
  showContributions: boolean;
}) {
  const salesAmountCents = amounts?.summary.salesAmountCents ?? 0;
  const averageTo = averagePeriodEnd(filters.dateFrom, filters.dateTo, summary.latestOutboundDate);
  const days = inclusiveDayCount(filters.dateFrom, averageTo);
  const updateMeta = [formatUpdateDate(summary.latestConfirmedAt), summary.latestConfirmedBy].filter((value) => value && value !== '尚无更新');
  const effectiveMetric: TrendMetric = canViewAmounts && metric === 'amount' ? 'amount' : 'quantity';
  const shopTotal = shops.reduce((sum, shop) => sum + (effectiveMetric === 'amount' ? shop.amountCents : shop.quantity), 0);
  const leadingShop = [...shops].sort((left, right) => (
    effectiveMetric === 'amount' ? right.amountCents - left.amountCents : right.quantity - left.quantity
  ))[0];
  const rankingTotal = ranking.reduce((sum, row) => sum + (effectiveMetric === 'amount' ? row.amountCents ?? 0 : row.quantity), 0);
  const leadingItem = ranking[0];
  const share = (value: number, total: number) => total > 0 ? `${(value / total * 100).toFixed(1)}%` : '—';
  const missingRows = amounts?.summary.amountMissingRows ?? 0;
  const conflicts = amounts?.summary.amountIdentityConflict ?? 0;
  const amountIssues = missingRows + conflicts;
  const amountState = !canViewAmounts ? '金额权限受限' : !amounts ? '金额暂不可用' : amountIssues > 0 ? `${formatQuantity(amountIssues)} 条未计入` : unattributedRankingCount > 0 ? '已入库金额已计入，货品待拆分' : '已入库金额已计入';
  const amountNote = !canViewAmounts ? '当前角色仅查看销量' : !amounts ? '等待已入库金额数据返回后显示状态' : amountIssues > 0 ? `当前筛选范围的已入库数据中，${missingRows} 条缺少金额，${conflicts} 条身份冲突` : unattributedRankingCount > 0 ? `当前筛选范围的已入库金额已计入总额；${unattributedRankingCount} 个货品的金额记录在包裹上，暂无法按货品拆分` : '当前筛选范围的已入库数据没有未计入金额或金额身份冲突';
  return <section aria-label="销售数据汇总" className="sales-volume__summary">
    <SummaryPanel
      title="本期经营摘要"
      primaryLabel={canViewAmounts ? '本期出库金额' : '本期销量（出库量）'}
      primaryValue={canViewAmounts ? <SummaryCurrencyValue canViewAmounts valueCents={amounts ? salesAmountCents : null} /> : <strong>{formatQuantity(summary.totalQuantity)}<span className="sales-volume__summary-unit">件</span></strong>}
      metrics={canViewAmounts ? <>
        <SummaryMetric label="本期销量（出库量）"><strong>{formatQuantity(summary.totalQuantity)}<span className="sales-volume__summary-unit">件</span></strong></SummaryMetric>
        <SummaryMetric label="日均出库金额"><SummaryCurrencyValue canViewAmounts valueCents={amounts ? salesAmountCents / days : null} /></SummaryMetric>
      </> : undefined}
      context={<><div>{filters.dateFrom || '不限起始日'} 至 {filters.dateTo || '当前'}</div><div className="sales-volume__data-through">{summary.latestOutboundDate ? <>最近已入库出库日 {summary.latestOutboundDate}{filters.dateFrom && averageTo && summary.latestOutboundDate >= filters.dateFrom ? <span className="sales-volume__day-count">{days} 个自然日</span> : null}</> : '暂无数据'}</div></>}
      metadata={<>
        <SummaryFact label="已入库金额状态" tooltip={amountNote}><span className={canViewAmounts && amountIssues > 0 ? 'ds-value ds-value--warning' : undefined}>{amountState}</span></SummaryFact>
        {updateMeta.length > 0 ? <SummaryFact label="更新">{updateMeta.join(' · ')}</SummaryFact> : null}
      </>}
    >
      {showContributions ? <>
        <h3>经营贡献</h3>
        <SummaryRow label="领先店铺" icon={<Icons.Store size={19} />} trailing={leadingShop ? <span><span className="sales-volume__share-label">贡献 </span>{share(effectiveMetric === 'amount' ? leadingShop.amountCents : leadingShop.quantity, shopTotal)}</span> : undefined} description={leadingShop ? undefined : '当前范围没有可比较店铺'}>{leadingShop?.name ?? '暂无数据'}</SummaryRow>
        <SummaryRow label="主力货品" icon={<Icons.Box size={19} />} trailing={leadingItem ? <span><span className="sales-volume__share-label">贡献 </span>{share(effectiveMetric === 'amount' ? leadingItem.amountCents ?? 0 : leadingItem.quantity, rankingTotal)}</span> : undefined} tooltip={effectiveMetric === 'amount' && unattributedRankingCount > 0 ? '包裹金额计入总额和店铺趋势，无法按货品拆分。' : undefined}>{leadingItem ? [leadingItem.code, leadingItem.name].filter(Boolean).join(' · ') : effectiveMetric === 'amount' && unattributedRankingCount > 0 ? '金额不可按货品拆分' : '暂无数据'}</SummaryRow>
      </> : <SummaryRow label="统计口径" tooltip="筛选条件决定统计范围，数据截止时间反映已确认出库记录。">出库汇总</SummaryRow>}
    </SummaryPanel>
  </section>;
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

function ShopLegendPopover({ activeSeriesName, activeShopIds, allShopSeries, metric, onOpenChange, onShopSelect, open, visibleShopCount }: { activeSeriesName: string | null; activeShopIds: string[]; allShopSeries: ShopSeries[]; metric: TrendMetric; onOpenChange: (open: boolean) => void; onShopSelect: (id: string) => void; open: boolean; visibleShopCount: number }) {
  const visibleTotal = allShopSeries.reduce((sum, shop) => sum + (metric === 'amount' ? shop.amountCents : shop.quantity), 0);
  const metricLabel = metric === 'amount' ? '销售金额' : '销量';
  const selectionLabel = activeShopIds.length > 0 ? `${visibleShopCount}/${allShopSeries.length}` : `${allShopSeries.length}`;
  return (
    <div className="sales-volume__shop-legend-control">
      <Popover
        ariaLabel={`店铺${metricLabel}对比`}
        contentClassName="sales-volume__shop-legend-popover ds-scrollarea"
        onOpenChange={onOpenChange}
        open={open}
        placement="bottom-end"
        trigger={<Button trailingIcon={<Icons.ChevronDown size={16} />} variant="secondary">店铺对比（{selectionLabel}）</Button>}
      >
        <div className="sales-volume__shop-legend-intro">选择重点店铺进行图表对比；未选择时展示全部店铺。</div>
        <div className="sales-volume__shop-legend" aria-label={`店铺${metricLabel}对比列表`}>{allShopSeries.map((shop) => {
          const value = metric === 'amount' ? shop.amountCents : shop.quantity;
          const formattedValue = metric === 'amount' ? formatCurrency(value) : `${formatQuantity(value)} 件`;
          const share = visibleTotal > 0 ? value / visibleTotal * 100 : 0;
          const noData = value <= 0;
          const selected = activeShopIds.length === 0 || activeShopIds.includes(shop.id);
          return <button aria-label={`${shop.name}，${noData ? '当前范围无数据，' : ''}${metricLabel} ${formattedValue}，占比 ${share.toFixed(1)}%，${selected ? '已显示' : '已隐藏'}`} aria-pressed={selected} data-active={activeSeriesName === shop.name || undefined} key={shop.id} onClick={() => onShopSelect(shop.id)} type="button"><span><i aria-hidden style={{ background: shop.color }} /><strong>{shop.name}</strong><em>{noData ? '当前范围无数据' : `${formattedValue} · ${share.toFixed(1)}%`}</em></span><b aria-hidden style={{ background: shop.color, width: `${Math.max(2, share)}%` }} /></button>;
        })}</div>
      </Popover>
    </div>
  );
}

function SalesTrend({ activeShopIds, allShopSeries, canViewAmounts, chartType, data, dimension, filterKey, granularity, loading, metric, notice, onChartTypeChange, onShopLegendOpenChange, onShopSelect, selections, shopLegendOpen, shopSeries }: { activeShopIds: string[]; allShopSeries: ShopSeries[]; canViewAmounts: boolean; chartType: TrendChartType; data: TrendRow[]; dimension: AnalysisDimension; filterKey: string; granularity: OutboundDashboardGranularity; loading: boolean; metric: TrendMetric; notice: string; onChartTypeChange: (value: string) => void; onShopLegendOpenChange: (open: boolean) => void; onShopSelect: (id: string) => void; selections: AnalysisSelection[]; shopLegendOpen: boolean; shopSeries: ShopSeries[] }) {
  const tooltipOwner = useId();
  const activeSeriesRef = useRef<string | null>(null);
  const keyboardActiveSeriesRef = useRef<string | null>(null);
  const keyboardCursorRef = useRef<KeyboardTrendCursor | null>(null);
  const [activeSeriesName, setActiveSeriesName] = useState<string | null>(null);
  const [chartWidth, setChartWidth] = useState(0);
  const [keyboardCursor, setKeyboardCursor] = useState<KeyboardTrendCursor | null>(null);
  const chartViewportRef = useRef<HTMLDivElement>(null);
  const dimensionLabel = dimension === 'product' ? '产品' : '货品';
  const amountAvailable = canViewAmounts && dimension === 'sku';
  const effectiveMetric: TrendMetric = amountAvailable ? metric : 'quantity';
  const metricLabel = effectiveMetric === 'amount' ? '销售金额' : '销量';
  const shopScope = activeShopIds.length > 0 ? `${shopSeries.map((shop) => shop.name).join('、')}内的` : '';
  const selectionLabel = selections.length === 1 ? [selections[0].code, selections[0].name].filter(Boolean).join(' · ') : `已选 ${selections.length} 个${dimensionLabel}`;
  const scopeLabel = selections.length > 0 ? `${shopScope}${selectionLabel}` : `${shopScope}全部${dimensionLabel}`;
  const shopComparisonVisible = allShopSeries.length > 0 || activeShopIds.length > 0;
  const keyboardShopSeries = useMemo(() => shopComparisonVisible ? shopSeries : [], [shopComparisonVisible, shopSeries]);
  const showShopPointLabels = shouldShowShopPointLabels(shopSeries.length, data.length);
  const formatValue = useCallback((value: number) => effectiveMetric === 'amount' ? formatRoundedCurrency(value) : `${formatQuantity(value)} 件`, [effectiveMetric]);
  const trendDataKey = data.map((row) => `${row.id}:${row.periodLabel}`).join('|');
  const trendSeriesKey = shopSeries.map((shop) => shop.id).join('|');
  const activeSeriesScopeKey = JSON.stringify([filterKey, dimension, granularity, effectiveMetric, selections.map((selection) => selection.id), activeShopIds, trendDataKey, trendSeriesKey]);
  const previousActiveSeriesScopeKey = useRef(activeSeriesScopeKey);
  const updateActiveSeries = useCallback((name: string | null) => {
    activeSeriesRef.current = name;
    setActiveSeriesName(name);
    // ECharts may reuse axis tooltip HTML while the pointer moves between stacked segments.
    for (const content of document.querySelectorAll<HTMLElement>('.sales-volume__chart-tooltip-content')) {
      if (content.dataset.tooltipOwner !== tooltipOwner) continue;
      for (const row of content.querySelectorAll<HTMLElement>('[data-series-name]')) {
        row.dataset.active = String(row.dataset.seriesName === name);
        row.dataset.muted = String(name !== null && row.dataset.seriesName !== name);
      }
    }
  }, [tooltipOwner]);
  const clearKeyboardInspection = useCallback(() => {
    const keyboardCursor = keyboardCursorRef.current;
    const keyboardSeriesName = keyboardActiveSeriesRef.current;
    if (!keyboardCursor) return;
    keyboardCursorRef.current = null;
    keyboardActiveSeriesRef.current = null;
    setKeyboardCursor(null);
    if (activeSeriesRef.current === keyboardSeriesName) updateActiveSeries(null);
  }, [updateActiveSeries]);
  useEffect(() => {
    if (previousActiveSeriesScopeKey.current === activeSeriesScopeKey) return;
    previousActiveSeriesScopeKey.current = activeSeriesScopeKey;
    updateActiveSeries(null);
    clearKeyboardInspection();
  }, [activeSeriesScopeKey, clearKeyboardInspection, updateActiveSeries]);
  useEffect(() => {
    const node = chartViewportRef.current;
    if (!node) return;
    const updateWidth = () => setChartWidth(Math.round(node.getBoundingClientRect().width));
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(node);
    return () => observer.disconnect();
  }, [loading, data.length]);
  const onChartMouseOver = useCallback((event: { componentType?: string; seriesName?: string }) => {
    clearKeyboardInspection();
    if (event.componentType === 'series' && event.seriesName) updateActiveSeries(event.seriesName);
  }, [clearKeyboardInspection, updateActiveSeries]);
  const clearActiveSeries = useCallback(() => {
    clearKeyboardInspection();
    updateActiveSeries(null);
  }, [clearKeyboardInspection, updateActiveSeries]);
  const keyboardDetail = useMemo(() => {
    if (!keyboardCursor || data.length === 0) return null;
    const row = data[keyboardCursor.dateIndex];
    if (!row) return null;
    const shop = keyboardShopSeries[keyboardCursor.shopIndex];
    const value = shop ? effectiveMetric === 'amount' ? row.shopAmounts[shop.id] ?? 0 : row.shopQuantities[shop.id] ?? 0 : effectiveMetric === 'amount' ? row.amountCents : row.quantity;
    return { periodLabel: row.periodLabel, seriesLabel: shop?.name ?? `${metricLabel}合计`, value: formatValue(value) };
  }, [data, effectiveMetric, formatValue, keyboardCursor, keyboardShopSeries, metricLabel]);
  const handleChartKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Escape') {
      if (keyboardCursorRef.current) {
        event.preventDefault();
        clearKeyboardInspection();
      }
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || data.length === 0) return;
    event.preventDefault();
    const current = keyboardCursorRef.current ?? { dateIndex: 0, shopIndex: 0 };
    const next = event.key === 'ArrowLeft' ? { ...current, dateIndex: Math.max(0, current.dateIndex - 1) }
      : event.key === 'ArrowRight' ? { ...current, dateIndex: Math.min(data.length - 1, current.dateIndex + 1) }
        : event.key === 'Home' ? { ...current, dateIndex: 0 }
          : event.key === 'End' ? { ...current, dateIndex: data.length - 1 }
            : keyboardShopSeries.length === 0 ? current
              : { ...current, shopIndex: event.key === 'ArrowUp' ? Math.max(0, current.shopIndex - 1) : Math.min(keyboardShopSeries.length - 1, current.shopIndex + 1) };
    keyboardCursorRef.current = next;
    keyboardActiveSeriesRef.current = keyboardShopSeries[next.shopIndex]?.name ?? null;
    setKeyboardCursor(next);
    updateActiveSeries(keyboardActiveSeriesRef.current);
  }, [clearKeyboardInspection, data.length, keyboardShopSeries, updateActiveSeries]);
  const option = useMemo(() => (theme: ChartTheme) => {
    const category = data.map((row) => row.periodLabel);
    const totalValues = data.map((row) => effectiveMetric === 'amount' ? row.amountCents : row.quantity);
    const shopValues = (shop: ShopSeries) => data.map((row) => effectiveMetric === 'amount' ? row.shopAmounts[shop.id] ?? 0 : row.shopQuantities[shop.id] ?? 0);
    const zoomStart = initialMonthZoomStart(granularity, data.length);
    const maxBarValueLabelLength = Math.max(0, ...totalValues.map((value) => formatValue(value).length));
    const labelLayout = trendValueLabelLayout(chartWidth, data.length, zoomStart, maxBarValueLabelLength);
    const lineSeries = shopComparisonVisible ? [
      ...shopSeries.map((shop) => {
        const seriesColor = theme.categorical[shop.colorIndex % theme.categorical.length];
        return {
          blur: { itemStyle: { opacity: 0.3 } },
          data: shopValues(shop),
          emphasis: { focus: 'series', itemStyle: { borderWidth: 0, color: seriesColor } },
          itemStyle: { color: seriesColor },
          label: { backgroundColor: theme.surface, borderColor: seriesColor, borderRadius: 3, borderWidth: 0.5, color: theme.text, formatter: ({ value }: { value: number }) => formatValue(value), fontFamily: theme.numericFontFamily, fontSize: 10, padding: [1, 3], position: 'top', show: showShopPointLabels },
          labelLayout: { hideOverlap: false, moveOverlap: 'shiftY' },
          lineStyle: { color: seriesColor, opacity: 0.92, width: 2.5, type: (['solid', 'dashed', 'dotted'] as const)[Math.floor(shop.colorIndex / 4) % 3] },
          name: shop.name,
          showSymbol: true,
          symbol: ['circle', 'rect', 'triangle', 'diamond'][shop.colorIndex % 4],
          symbolSize: 7,
          type: 'line',
          z: 3
        };
      }),
      {
        data: totalValues,
        emphasis: { focus: 'series' },
        itemStyle: { borderColor: theme.surface, borderWidth: 2, color: theme.text },
        label: { backgroundColor: theme.surface, borderRadius: 3, color: theme.text, formatter: ({ value }: { value: number }) => formatValue(value), fontFamily: theme.numericFontFamily, fontWeight: 700, padding: [1, 3], position: 'top', show: true },
        labelLayout: { hideOverlap: false, moveOverlap: 'shiftY' },
        lineStyle: { color: theme.text, shadowBlur: 3, shadowColor: theme.gridline, width: 4 },
        name: `${metricLabel}合计`,
        showSymbol: true,
        symbolSize: 9,
        type: 'line',
        z: 10
      }
    ] : [{
      data: totalValues,
      itemStyle: { borderColor: theme.surface, borderWidth: 2, color: theme.brand },
      label: { backgroundColor: theme.surface, borderRadius: 3, color: theme.text, formatter: ({ value }: { value: number }) => formatValue(value), fontFamily: theme.numericFontFamily, fontWeight: 700, padding: [1, 3], position: 'top', show: true },
      labelLayout: { hideOverlap: false, moveOverlap: 'shiftY' },
      lineStyle: { color: theme.brand, width: 4 },
      name: metricLabel,
      showSymbol: true,
      symbolSize: 9,
      type: 'line',
      z: 10
    }];
    const barSeries = shopComparisonVisible ? [
      ...shopSeries.map((shop) => {
      const seriesColor = theme.categorical[shop.colorIndex % theme.categorical.length];
      return {
        barMaxWidth: 34,
        blur: { itemStyle: { opacity: 0.3 } },
        data: shopValues(shop),
        emphasis: { focus: 'series', itemStyle: { borderWidth: 0, color: seriesColor } },
        itemStyle: { borderRadius: 0, borderWidth: 0, color: seriesColor },
        name: shop.name,
        stack: 'shops',
        type: 'bar'
      };
      }),
      {
        barGap: '-100%',
        barMaxWidth: 34,
        data: totalValues,
        itemStyle: { color: 'transparent' },
        label: { backgroundColor: theme.surface, borderRadius: 3, color: theme.text, formatter: ({ value }: { value: number }) => formatValue(value), fontFamily: theme.numericFontFamily, fontWeight: 700, padding: [1, 3], position: 'top', rotate: labelLayout.valueLabelRotation, show: labelLayout.showValueLabels },
        labelLayout: { hideOverlap: false },
        name: `${metricLabel}合计`,
        silent: true,
        tooltip: { show: false },
        type: 'bar',
        z: 5
      }
    ] : [{
      barMaxWidth: 30,
      data: totalValues,
      emphasis: { focus: 'series', itemStyle: { borderWidth: 0, color: theme.brand } },
      itemStyle: { borderRadius: [2, 2, 0, 0], borderWidth: 0, color: theme.brand },
      label: { backgroundColor: theme.surface, borderRadius: 3, color: theme.textMuted, formatter: ({ value }: { value: number }) => formatValue(value), fontFamily: theme.numericFontFamily, padding: [1, 3], position: 'top', rotate: labelLayout.valueLabelRotation, show: labelLayout.showValueLabels },
      labelLayout: { hideOverlap: false },
      name: metricLabel,
      type: 'bar'
    }];
    return {
      aria: { description: `${scopeLabel}的${metricLabel}时间趋势${chartType === 'bar' ? '柱状图' : '折线图'}。`, enabled: true },
      color: theme.categorical,
      dataZoom: [{ end: 100, filterMode: 'filter', start: zoomStart, type: 'inside', zoomOnMouseWheel: false }, { bottom: 8, end: 100, filterMode: 'filter', height: 20, show: true, start: zoomStart, type: 'slider' }],
      grid: { bottom: labelLayout.gridBottom, left: 12, outerBoundsContain: 'axisLabel', outerBoundsMode: 'same', right: 24, top: chartType === 'bar' ? labelLayout.gridTop : 30 },
      series: chartType === 'bar' ? barSeries : lineSeries,
      tooltip: {
        alwaysShowContent: false,
        appendTo: 'body',
        axisPointer: { type: chartType === 'bar' ? 'shadow' : 'line' },
        backgroundColor: theme.surface,
        borderColor: theme.tooltipBorder,
        className: 'sales-volume__chart-tooltip ds-scrollarea',
        confine: true,
        enterable: false,
        hideDelay: 0,
        order: 'valueDesc',
        renderMode: 'html',
        textStyle: { color: theme.tooltipText, fontFamily: theme.fontFamily },
        trigger: 'axis',
        triggerOn: 'mousemove|click',
        formatter: (params: unknown) => formatTrendTooltip(params, formatValue, tooltipOwner, activeSeriesRef.current)
      },
      xAxis: { axisLabel: { color: theme.textMuted, hideOverlap: true, rotate: labelLayout.categoryLabelRotation }, axisLine: { lineStyle: { color: theme.axis } }, axisTick: { show: false }, data: category, type: 'category' },
      yAxis: { axisLabel: { color: theme.textMuted, formatter: (value: number) => effectiveMetric === 'amount' ? `¥${Math.round(value / 100).toLocaleString('zh-CN')}` : value.toLocaleString('zh-CN') }, axisLine: { show: false }, splitLine: { lineStyle: { color: theme.gridline } }, type: 'value' }
    };
  }, [chartType, chartWidth, data, effectiveMetric, formatValue, granularity, metricLabel, scopeLabel, shopComparisonVisible, shopSeries, showShopPointLabels, tooltipOwner]);
  return (
    <div aria-busy={loading} className="sales-volume__trend-panel">
      <SectionHeader
        action={<div className="sales-volume__chart-actions"><SegmentedControl ariaLabel="图表类型" onValueChange={onChartTypeChange} options={trendChartTypeOptions} value={chartType} />{shopComparisonVisible ? <ShopLegendPopover activeSeriesName={activeSeriesName} activeShopIds={activeShopIds} allShopSeries={allShopSeries} metric={effectiveMetric} onOpenChange={onShopLegendOpenChange} onShopSelect={onShopSelect} open={shopLegendOpen} visibleShopCount={shopSeries.length} /> : null}</div>}
        description="趋势内容和时间单位只改变图表呈现；需要重点比较店铺时，在右侧店铺对比中选择。"
        title="销售趋势"
      />
      {notice ? <p className="sales-volume__trend-notice" role="status">{notice}</p> : null}
      {loading && data.length === 0 ? <LoadingState label="正在加载销售趋势" /> : <>
        {loading ? <div className="sales-volume__inline-loading" role="status">正在更新图表…</div> : null}
        <div aria-describedby={`${tooltipOwner}-keyboard-instructions`} aria-label={`${scopeLabel}的${metricLabel}趋势键盘查看`} className="sales-volume__chart" data-amount-series={effectiveMetric === 'amount' ? (shopComparisonVisible && chartType === 'bar' ? 'stacked-shops' : chartType) : 'hidden'} data-chart-engine="echarts" data-chart-form={chartType} data-dimension={analysisKind(dimension, activeShopIds.length > 0)} data-granularity={granularity} data-periods={data.map((row) => row.periodLabel).join('|')} data-point-labels={chartType === 'line' && showShopPointLabels ? 'visible' : 'totals'} data-shop-series-count={shopComparisonVisible ? shopSeries.length : 0} data-total-series={chartType === 'line' ? 'visible' : 'labels'} onBlur={(event) => { const nextFocused = event.relatedTarget as Node | null; if (!nextFocused || !event.currentTarget.contains(nextFocused)) clearActiveSeries(); }} onKeyDown={handleChartKeyDown} onMouseMove={clearKeyboardInspection} ref={chartViewportRef} role="group" tabIndex={0}>
          <span className="ds-visually-hidden" id={`${tooltipOwner}-keyboard-instructions`}>按左右方向键切换日期，上下方向键切换店铺，Home 和 End 跳到首末日期，Escape 关闭读数。</span>
          {keyboardDetail ? <div aria-label="键盘查看详情" aria-live="polite" className="sales-volume__chart-keyboard-detail" role="status"><span>{keyboardDetail.periodLabel}</span><span>{keyboardDetail.seriesLabel}</span><strong>{keyboardDetail.value}</strong></div> : null}
          <EChart ariaLabel={`${scopeLabel}的${metricLabel}时间趋势图，当前为${chartType === 'bar' ? '柱状图' : '折线图'}${shopComparisonVisible ? `，店铺分色为${shopSeries.map((shop) => shop.name).join('、')}` : ''}`} attributes={{ 'data-amount-series': effectiveMetric === 'amount' ? (shopComparisonVisible && chartType === 'bar' ? 'stacked-shops' : chartType) : 'hidden', 'data-chart-engine': 'echarts', 'data-chart-form': chartType, 'data-dimension': analysisKind(dimension, activeShopIds.length > 0), 'data-granularity': granularity, 'data-periods': data.map((row) => row.periodLabel).join('|'), 'data-point-labels': chartType === 'line' && showShopPointLabels ? 'visible' : 'totals', 'data-shop-series-count': shopComparisonVisible ? shopSeries.length : 0, 'data-total-series': chartType === 'line' ? 'visible' : 'labels' }} height={540} highlightedSeriesName={activeSeriesName} onGlobalOut={clearActiveSeries} onMouseOut={clearActiveSeries} onMouseOver={onChartMouseOver} option={option} zoomControls />
        </div>
      </>}
    </div>
  );
}

function ContributionRanking({ data, dimension, loading, metric, selectedIds, canViewAmounts, unattributedCount, onSelect, onClear }: { data: RankingRow[]; dimension: AnalysisDimension; loading: boolean; metric: TrendMetric; selectedIds: string[]; canViewAmounts: boolean; unattributedCount: number; onSelect: (row: RankingRow) => void; onClear: () => void }) {
  const dimensionLabel = dimension === 'product' ? '产品' : '货品';
  const effectiveMetric: TrendMetric = canViewAmounts && dimension === 'sku' && metric === 'amount' ? 'amount' : 'quantity';
  const metricLabel = effectiveMetric === 'amount' ? '销售金额' : '销量';
  const metricValue = (row: RankingRow) => effectiveMetric === 'amount' ? row.amountCents ?? 0 : row.quantity;
  const maxValue = Math.max(...data.map(metricValue), 1);
  const [expanded, setExpanded] = useState(false);
  const rankingListId = useId();
  const visibleData = expanded ? data : data.slice(0, 10);
  const hiddenSelectedCount = expanded ? 0 : data.slice(10).filter((row) => selectedIds.includes(row.id)).length;
  return (
    <section aria-busy={loading} className="sales-volume__ranking-panel">
      <SectionHeader action={selectedIds.length > 0 ? <Button onClick={onClear} variant="ghost">清除已选（{selectedIds.length}）</Button> : null} description={`点击${dimensionLabel}可多选；销售趋势只显示已选${dimensionLabel}，未选择时显示全部。${effectiveMetric === 'amount' && unattributedCount > 0 ? `另有 ${unattributedCount} 个货品的金额按包裹记录，可筛选销量，但不参与金额名次。` : ''}`} title={`${dimensionLabel}${metricLabel}排行`} />
      {loading && data.length === 0 ? <LoadingState label={`正在加载${metricLabel}排行`} /> : <>{loading ? <div className="sales-volume__inline-loading" role="status">正在更新排行…</div> : null}<div className="sales-volume__ranking-list" id={rankingListId} role="group" aria-label={`${dimensionLabel}${metricLabel}排行，同时作为销售趋势多选筛选器`}>
        {visibleData.map((row, index) => {
          const primaryIdentity = dimension === 'product' ? row.name : row.code;
          const secondaryIdentity = dimension === 'product' ? (row.code || '产品中心未维护') : row.name;
          const accessibleIdentity = (dimension === 'product' ? [row.name, row.code] : [row.code, row.name]).filter(Boolean).join(' ');
          const value = metricValue(row);
          const selected = selectedIds.includes(row.id);
          const amountAttributed = row.amountCents !== undefined;
          const rankLabel = effectiveMetric === 'amount' && !amountAttributed ? '—' : index + 1;
          return (
            <button aria-label={`${row.shopName ? `${row.shopName}，` : ''}${accessibleIdentity}，销量 ${formatQuantity(row.quantity)}${dimension === 'sku' && canViewAmounts ? amountAttributed ? `，销售金额 ${formatCurrency(row.amountCents ?? 0)}` : '，金额按包裹记录' : ''}，${selected ? '已选择' : '未选择'}`} aria-pressed={selected} data-selected={selected ? 'true' : 'false'} key={row.id} onClick={() => onSelect(row)} type="button">
            <span className="sales-volume__ranking-check" aria-hidden>{selected ? '✓' : ''}</span>
            <span className="sales-volume__ranking-index">{rankLabel}</span>
            <span className="sales-volume__ranking-identity"><strong>{primaryIdentity}</strong><small>{row.shopName ? `${row.shopName} · ${secondaryIdentity}` : secondaryIdentity}</small><i aria-hidden style={{ width: `${Math.max(5, value / maxValue * 100)}%` }} /></span>
            <span className="sales-volume__ranking-values"><strong>{effectiveMetric === 'amount' ? amountAttributed ? formatRoundedCurrency(value) : '—' : `${formatQuantity(value)} 件`}</strong>{dimension === 'sku' && canViewAmounts ? <small>{effectiveMetric === 'amount' ? amountAttributed ? `${formatQuantity(row.quantity)} 件` : '金额按包裹记录' : row.amountCents !== undefined ? formatCurrency(row.amountCents) : '金额按包裹记录'}</small> : null}</span>
            </button>
        );})}
      </div>{data.length > 10 ? <Button aria-controls={rankingListId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)} variant="ghost">{expanded ? '收起至前 10 项' : `展开其余 ${data.length - 10} 项${hiddenSelectedCount > 0 ? `（含 ${hiddenSelectedCount} 项已选）` : ''}`}</Button> : null}</>}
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
  const initialLegacySalesUnitId = useRef(initialParams.get('salesUnitId')?.trim() ?? '');
  const initialAnalysisEntityIds = useRef(initialParams.getAll('analysisEntityId').map((value) => value.trim()).filter(Boolean));
  const [view, setView] = useState<WorkspaceView>(() => initialView());
  const [analysisDimension, setAnalysisDimension] = useState<AnalysisDimension>(() => initialAnalysisDimension());
  const [analysisShopIds, setAnalysisShopIds] = useState<string[]>(() => initialAnalysisShopIds());
  const legacyAnalysisShopsRequested = useRef(initialLegacyAnalysisShopsRequested());
  const [analysisSelections, setAnalysisSelections] = useState<AnalysisSelection[]>(() => {
    const entityIds = initialAnalysisEntityIds.current;
    const ids = entityIds.length > 0 ? entityIds : initialLegacySalesUnitId.current ? [initialLegacySalesUnitId.current] : [];
    return Array.from(new Set(ids)).map((entityId) => ({ id: entityId, entityId, code: '', name: entityId }));
  });
  const [analysisNotice, setAnalysisNotice] = useState('');
  const [trendMetric, setTrendMetric] = useState<TrendMetric>(() => canViewAmounts ? initialTrendMetric('amount') : 'quantity');
  const [trendChartType, setTrendChartType] = useState<TrendChartType>(() => initialTrendChartType());
  const [shopLegendOpen, setShopLegendOpen] = useState(false);
  const [filters, setFilters] = useState<OutboundDashboardFilters>(() => initialFilters());
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  useProvideAiInsightsContext({
    surface: 'sales',
    filters: {
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      warehouseId: filters.warehouseId,
      shopId: filters.shopId,
      productId: filters.productId,
      salesUnitId: filters.salesUnitId
    },
    pageTitle: route?.title ?? '销售数据',
    pagePath: route?.path ?? '/sales/volume',
    contextLabel: '已采用销售趋势页当前筛选条件'
  });
  const [options, setOptions] = useState<OutboundDashboardFilterOptions>({ warehouses: [], shops: [], products: [], salesUnits: [] });
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [resource, setResource] = useState<WorkspaceResource>(emptyResource);
  const [reloadToken, setReloadToken] = useState(0);
  const [importBatchId, setImportBatchId] = useState(() => initialParams.get('batchId')?.trim() ?? '');
  const [importSourceFileId, setImportSourceFileId] = useState(() => initialParams.get('pendingImportSourceFileId')?.trim() ?? '');
  const [importSourceFilename, setImportSourceFilename] = useState(() => initialParams.get('pendingImportSourceFilename')?.trim() ?? '');
  const [importSourceWarehouseId, setImportSourceWarehouseId] = useState(() => initialParams.get('pendingImportSourceWarehouseId')?.trim() ?? '');
  const [importOpen, setImportOpen] = useState(() => initialParams.get('import') === '1' || Boolean(initialParams.get('batchId')));
  const [importSession, setImportSession] = useState(0);
  const [importState, setImportState] = useState<OutboundImportState>(() => ({
    batchId: initialParams.get('pendingImportBatchId') || initialParams.get('batchId') || null,
    sourceFilename: initialParams.get('pendingImportSourceFilename') ?? '',
    sourceFileId: initialParams.get('pendingImportSourceFileId') || null,
    warehouseId: initialParams.get('pendingImportSourceWarehouseId') || null,
    pending: Boolean(initialParams.get('pendingImportBatchId') || initialParams.get('batchId') || initialParams.get('pendingImportSourceFileId')),
    busy: false
  }));
  const [pendingImportResource, setPendingImportResource] = useState<PendingImportResource>(emptyPendingImportResource);
  const [pendingImportPage, setPendingImportPage] = useState(1);
  const [pendingImportReloadToken, setPendingImportReloadToken] = useState(0);
  const [pendingImportPopoverOpen, setPendingImportPopoverOpen] = useState(false);
  const [sourceFileResource, setSourceFileResource] = useState<SourceFileResource>(emptySourceFileResource);
  const [sourceFilePage, setSourceFilePage] = useState(1);
  const [sourceFileReloadToken, setSourceFileReloadToken] = useState(0);
  const [sourceFilePopoverOpen, setSourceFilePopoverOpen] = useState(false);
  const [importFileHistoryTab, setImportFileHistoryTab] = useState<'sources' | 'months'>('sources');
  const [monthlyDataResource, setMonthlyDataResource] = useState<MonthlyDataResource>(emptyMonthlyDataResource);
  const [monthlyDataPage, setMonthlyDataPage] = useState(1);
  const [monthlyDataReloadToken, setMonthlyDataReloadToken] = useState(0);
  const [importCloseConfirmation, setImportCloseConfirmation] = useState(false);
  const [importNavigation, setImportNavigation] = useState<PendingNavigation | null>(null);
  useUnsavedChangesWarning(importOpen && importState.pending, '本次出库导入尚未完成，请确认结果后再离开。');
  useNavigationGuard(importOpen && importState.pending, (navigation) => setImportNavigation(navigation));
  const handleImportStateChange = useCallback((state: OutboundImportState) => {
    setImportState(state);
    setImportSourceFileId(state.sourceFileId ?? '');
    setImportSourceFilename(state.sourceFilename ?? '');
    setImportSourceWarehouseId(state.warehouseId ?? '');
    const url = new URL(window.location.href);
    if (state.pending && state.batchId) {
      url.searchParams.set('pendingImportBatchId', state.batchId);
      if (url.searchParams.get('import') === '1') url.searchParams.set('batchId', state.batchId);
    } else {
      url.searchParams.delete('pendingImportBatchId');
      url.searchParams.delete('batchId');
    }
    if (state.pending && state.sourceFileId) {
      url.searchParams.set('pendingImportSourceFileId', state.sourceFileId);
      if (state.sourceFilename) url.searchParams.set('pendingImportSourceFilename', state.sourceFilename);
      else url.searchParams.delete('pendingImportSourceFilename');
      if (state.warehouseId) url.searchParams.set('pendingImportSourceWarehouseId', state.warehouseId);
      else url.searchParams.delete('pendingImportSourceWarehouseId');
    } else {
      url.searchParams.delete('pendingImportSourceFileId');
      url.searchParams.delete('pendingImportSourceFilename');
      url.searchParams.delete('pendingImportSourceWarehouseId');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  useEffect(() => {
    if (!canImport || !canView) {
      setPendingImportResource(emptyPendingImportResource);
      setPendingImportPage(1);
      setPendingImportPopoverOpen(false);
      return undefined;
    }
    let active = true;
    setPendingImportResource((current) => ({ ...current, loading: true, error: null }));
    listPendingOutboundImportBatches(pendingImportPage)
      .then((response) => {
        if (!active) return;
        const lastPage = Math.max(1, Math.ceil(response.data.total / 20));
        if (pendingImportPage > lastPage) {
          setPendingImportResource({ loading: true, error: null, batches: null, total: response.data.total, page: null });
          setPendingImportPage(lastPage);
          return;
        }
        setPendingImportResource({
          loading: false,
          error: null,
          batches: response.data.batches,
          total: response.data.total,
          page: pendingImportPage
        });
      })
      .catch(() => {
        if (!active) return;
        setPendingImportResource((current) => ({
          ...current,
          loading: false,
          error: '待处理导入清单加载失败，请重试。'
        }));
      });
    return () => { active = false; };
  }, [canImport, canView, pendingImportPage, pendingImportReloadToken, reloadToken]);
  useEffect(() => {
    if (!canImport || !canView) {
      setSourceFileResource(emptySourceFileResource);
      setSourceFilePage(1);
      setSourceFilePopoverOpen(false);
      return undefined;
    }
    if (!sourceFilePopoverOpen) return undefined;
    let active = true;
    setSourceFileResource((current) => ({ ...current, loading: true, error: null }));
    listOutboundImportSourceFiles(sourceFilePage)
      .then((response) => {
        if (!active) return;
        const lastPage = Math.max(1, Math.ceil(response.data.total / 20));
        if (sourceFilePage > lastPage) {
          setSourceFileResource({ loading: true, error: null, files: null, total: response.data.total, page: null });
          setSourceFilePage(lastPage);
          return;
        }
        setSourceFileResource({ loading: false, error: null, files: response.data.files, total: response.data.total, page: sourceFilePage });
      })
      .catch(() => {
        if (!active) return;
        setSourceFileResource((current) => ({ ...current, loading: false, error: '导入文件历史加载失败，请重试。' }));
      });
    return () => { active = false; };
  }, [canImport, canView, reloadToken, sourceFilePage, sourceFilePopoverOpen, sourceFileReloadToken]);
  useEffect(() => {
    if (!canImport || !canView) {
      setMonthlyDataResource(emptyMonthlyDataResource);
      setMonthlyDataPage(1);
      return undefined;
    }
    if (!sourceFilePopoverOpen) return undefined;
    let active = true;
    setMonthlyDataResource((current) => ({ ...current, loading: true, error: null }));
    listOutboundImportMonthlyData(monthlyDataPage)
      .then((response) => {
        if (!active) return;
        const lastPage = Math.max(1, Math.ceil(response.data.total / 20));
        if (monthlyDataPage > lastPage) {
          setMonthlyDataResource({ loading: true, error: null, months: null, total: response.data.total, page: null });
          setMonthlyDataPage(lastPage);
          return;
        }
        setMonthlyDataResource({ loading: false, error: null, months: response.data.months, total: response.data.total, page: monthlyDataPage });
      })
      .catch(() => {
        if (!active) return;
        setMonthlyDataResource((current) => ({ ...current, loading: false, error: '已确认月度数据加载失败，请重试。' }));
      });
    return () => { active = false; };
  }, [canImport, canView, monthlyDataPage, monthlyDataReloadToken, reloadToken, sourceFilePopoverOpen]);
  const [lineIssueFilter, setLineIssueFilter] = useState<'' | 'any' | 'missing' | 'conflict'>(() => {
    const value = initialParams.get('amountIssue');
    return value === 'any' || value === 'missing' || value === 'conflict' ? value : '';
  });
  const [linePage, setLinePage] = useState(1);
  const [lineSearchDraft, setLineSearchDraft] = useState('');
  const [lineSearch, setLineSearch] = useState('');
  const [lineResource, setLineResource] = useState<{ loading: boolean; error: string | null; rows: OutboundDashboardLine[]; total: number; pageSize: number }>({ loading: false, error: null, rows: [], total: 0, pageSize: 50 });
  const [selectedLine, setSelectedLine] = useState<OutboundDashboardLine | null>(null);
  const refreshOperation = useRef<ReturnType<typeof beginAppOperation> | null>(null);
  const resourceShape = useRef('');

  useEffect(() => {
    const granularity = filters.granularity;
    if (granularity && granularity !== 'total') migrateLegacyGranularityQuery(granularity);
  }, [filters.granularity]);

  useEffect(() => {
    if (!initialLegacySalesUnitId.current || initialAnalysisEntityIds.current.length > 0) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('salesUnitId');
    url.searchParams.append('analysisEntityId', initialLegacySalesUnitId.current);
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (analysisDimension !== 'product' || params.get('trendMetric') !== 'amount') return;
    const url = new URL(window.location.href);
    url.searchParams.set('trendMetric', 'quantity');
    window.history.replaceState({}, '', url);
  }, [analysisDimension]);

  function syncQuery(next: { view?: WorkspaceView; analysisDimension?: AnalysisDimension; analysisSelections?: AnalysisSelection[]; analysisShopIds?: string[]; trendMetric?: TrendMetric; trendChartType?: TrendChartType; filters?: OutboundDashboardFilters; amountIssue?: '' | 'any' | 'missing' | 'conflict' }) {
    const url = new URL(window.location.href);
    const nextView = next.view ?? view;
    const nextAnalysisDimension = next.analysisDimension ?? analysisDimension;
    const nextAnalysisShopIds = next.analysisShopIds ?? analysisShopIds;
    const nextAnalysisSelections = next.analysisSelections ?? analysisSelections;
    const nextTrendMetric = next.trendMetric ?? trendMetric;
    const nextTrendChartType = next.trendChartType ?? trendChartType;
    const nextFilters = next.filters ?? filters;
    url.searchParams.set('view', nextView);
    url.searchParams.set('analysisDimension', nextAnalysisDimension);
    url.searchParams.delete('analysisShop');
    url.searchParams.delete('analysisShopId');
    for (const shopId of nextAnalysisShopIds) url.searchParams.append('analysisShopId', shopId);
    url.searchParams.delete('analysisEntityId');
    for (const selection of nextAnalysisSelections) url.searchParams.append('analysisEntityId', selection.entityId);
    url.searchParams.delete('dimension');
    url.searchParams.delete('ranking');
    url.searchParams.delete('trendGranularity');
    url.searchParams.set('trendMetric', nextTrendMetric);
    url.searchParams.set('chartType', nextTrendChartType);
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
    if (!canView || statePage || view === 'corrections') return undefined;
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
  }, [canView, statePage, view]);

  useEffect(() => {
    if (!legacyAnalysisShopsRequested.current || analysisShopIds.length > 0 || options.shops.length === 0) return;
    legacyAnalysisShopsRequested.current = false;
    const nextShopIds = options.shops.slice(0, MAX_COMPARISON_SHOPS).map((shop) => shop.id);
    setAnalysisShopIds(nextShopIds);
    setAnalysisSelections([]);
    setAnalysisNotice('');
    migrateLegacyAnalysisShopQuery(nextShopIds);
  }, [analysisShopIds.length, options.shops]);

  useEffect(() => {
    if (!canView || statePage || view === 'corrections') return undefined;
    let active = true;
    const totalFilters = { ...filters, granularity: 'total' as const };
    const currentAnalysisKind = analysisKind(analysisDimension, analysisShopIds.length > 0);
    const shopAnalysisKind = analysisKind(analysisDimension, true);
    const amountFilters = view === 'overview' || view === 'dimensions' ? filters : totalFilters;
    const nextResourceShape = `${view}:${currentAnalysisKind}`;
    const nextRequestKey = JSON.stringify({
      analysisShopIds,
      filters,
      reloadToken,
      view
    });
    const shapeChanged = resourceShape.current !== nextResourceShape;
    resourceShape.current = nextResourceShape;
    setResource((current) => ({
      ...(current.loaded ? current : emptyResource),
      ...(shapeChanged ? { dataShape: '', trendRows: [], rankingRows: [], shopTrendRows: [], shopRankingRows: [], detailRows: [] } : {}),
      loading: true,
      requestKey: nextRequestKey,
      summaryLoading: true,
      amountsLoading: canViewAmounts,
      amountsError: null,
      loaded: current.loaded,
      error: null,
      amounts: null,
      trendAmounts: null,
      dimensionAmounts: null
    }));
    const summaryRequest = getOutboundDashboardSummary(filters);
    const summarySucceeded = summaryRequest
      .then((summary) => {
        if (!active) return false;
        setResource((current) => ({
          ...current,
          summary: summary.data,
          summaryLoading: false,
          summaryLoaded: true,
          summaryError: null,
          loaded: true
        }));
        return true;
      })
      .catch((error) => {
        if (!active) return false;
        setResource((current) => ({
          ...current,
          loaded: true,
          summaryLoading: false,
          summaryError: '销售汇总加载失败，请稍后重试。'
        }));
        notifyApiError(error, '销售汇总加载失败，请稍后重试。', { dedupeKey: 'sales-volume-summary' });
        return false;
      });
    const resourceRequest = view === 'overview'
      ? (() => {
          const trendRequest = endpointForKind(currentAnalysisKind, filters);
          const rankingRequest = endpointForKind(currentAnalysisKind, totalFilters);
          const shopTrendRequest = currentAnalysisKind === shopAnalysisKind
            ? trendRequest
            : endpointForKind(shopAnalysisKind, filters);
          const shopRankingRequest = endpointForKind(shopAnalysisKind, totalFilters);
          return Promise.all([trendRequest, rankingRequest, shopTrendRequest, shopRankingRequest])
            .then(([trend, ranking, shopTrend, shopRanking]) => ({
              trendRows: trend.data,
              rankingRows: ranking.data,
              shopTrendRows: shopTrend.data,
              shopRankingRows: shopRanking.data,
              detailRows: []
            }));
        })()
      : view === 'dimensions'
        ? endpointForKind(currentAnalysisKind, filters)
            .then((detail) => ({
              trendRows: [], rankingRows: [], shopTrendRows: [], shopRankingRows: [],
              detailRows: detail.data
            }))
        : Promise.resolve({ trendRows: [], rankingRows: [], shopTrendRows: [], shopRankingRows: [], detailRows: [] });
    const mainAmountsRequest = canViewAmounts ? getSalesDataWorkspaceAmounts(amountFilters) : null;
    const amountSucceeded = mainAmountsRequest
      ? Promise.all([
          mainAmountsRequest,
          mainAmountsRequest
        ]).then(async ([amountResponse, trendAmountResponse]) => {
          try {
            await resourceRequest;
          } catch {
            return false;
          }
          if (!active) return false;
          setResource((current) => current.requestKey === nextRequestKey && current.dataRequestKey === nextRequestKey
            ? {
                ...current,
                amountsLoading: false,
                amountsError: null,
                amounts: amountResponse.data,
                trendAmounts: view === 'overview' ? trendAmountResponse.data : null,
                dimensionAmounts: view === 'dimensions' ? amountResponse.data : null
              }
            : current);
          return true;
        }).catch((error) => {
          if (!active) return false;
          setResource((current) => ({
            ...current,
            amountsLoading: false,
            amountsError: '销售金额计算暂不可用，数量数据仍可继续查看。'
          }));
          notifyApiError(error, '销售金额计算暂不可用，数量数据仍可继续查看。', { dedupeKey: 'sales-volume-amounts' });
          return false;
        })
      : Promise.resolve(true);
    resourceRequest.then((next) => {
      if (!active) return;
      setResource((current) => ({
        ...current,
        loading: false,
        loaded: true,
        error: null,
        dataRequestKey: nextRequestKey,
        dataShape: nextResourceShape,
        ...next
      }));
      void Promise.all([summarySucceeded, amountSucceeded]).then(([summaryOk, amountOk]) => {
        if (!active) return;
        if (summaryOk && amountOk) refreshOperation.current?.update({ message: '销售数据已刷新。', tone: 'success' });
        else refreshOperation.current?.dismiss();
        refreshOperation.current = null;
      });
    }).catch((error) => {
      if (!active) return;
      setResource((current) => ({
        ...current,
        loading: false,
        loaded: true,
        amountsLoading: false,
        dataRequestKey: nextRequestKey,
        dataShape: nextResourceShape,
        error: '销售数据加载失败，请稍后重试。',
        trendRows: [],
        rankingRows: [],
        shopTrendRows: [],
        shopRankingRows: [],
        detailRows: []
      }));
      refreshOperation.current?.dismiss();
      refreshOperation.current = null;
      notifyApiError(error, '销售数据加载失败，请稍后重试。', { dedupeKey: 'sales-volume-load' });
    });
    return () => { active = false; };
  }, [analysisDimension, analysisShopIds, canView, canViewAmounts, filters, reloadToken, statePage, view]);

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

  function applyLineViewFilters(next: Record<string, unknown>) {
    const value = (key: 'dateFrom' | 'dateTo' | 'warehouseId' | 'shopId' | 'salesUnitId' | 'q') => typeof next[key] === 'string' ? next[key].trim() : '';
    const nextFilters = {
      ...filtersRef.current,
      dateFrom: value('dateFrom') || filtersRef.current.dateFrom,
      dateTo: value('dateTo') || filtersRef.current.dateTo,
      warehouseId: value('warehouseId'),
      shopId: value('shopId'),
      salesUnitId: value('salesUnitId')
    };
    const amountIssue = Object.prototype.hasOwnProperty.call(next, 'amountIssue')
      ? next.amountIssue === 'missing' || next.amountIssue === 'conflict' ? next.amountIssue : ''
      : lineIssueFilter;
    const search = value('q');
    filtersRef.current = nextFilters;
    setFilters(nextFilters);
    setLineIssueFilter(amountIssue);
    setLineSearch(search);
    setLineSearchDraft(search);
    setLinePage(1);
    setSelectedLine(null);
    syncQuery({ view: 'details', filters: nextFilters, amountIssue });
  }

  function applyDimensionViewFilters(next: Record<string, unknown>) {
    const value = (key: 'dateFrom' | 'dateTo' | 'warehouseId' | 'shopId' | 'salesUnitId') => typeof next[key] === 'string' ? next[key].trim() : '';
    replaceFilters({
      ...filtersRef.current,
      dateFrom: value('dateFrom') || filtersRef.current.dateFrom,
      dateTo: value('dateTo') || filtersRef.current.dateTo,
      warehouseId: value('warehouseId'),
      shopId: value('shopId'),
      salesUnitId: value('salesUnitId')
    });
  }

  function changeAnalysisDimension(next: string) {
    if (!isAnalysisDimension(next) || next === analysisDimension) return;
    setAnalysisDimension(next);
    setAnalysisSelections([]);
    setAnalysisNotice('');
    if (next === 'product') setTrendMetric('quantity');
    syncQuery({ analysisDimension: next, analysisSelections: [], trendMetric: next === 'product' ? 'quantity' : trendMetric });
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
    setAnalysisSelections([]);
    setAnalysisNotice('');
    syncQuery({ analysisSelections: [], analysisShopIds: normalized, filters: nextFilters });
  }

  function selectAnalysisShopFromLegend(shopId: string) {
    if (analysisShopIds.length === 0) {
      changeAnalysisShops([shopId]);
      return;
    }
    const next = analysisShopIds.includes(shopId)
      ? analysisShopIds.filter((id) => id !== shopId)
      : [...analysisShopIds, shopId];
    changeAnalysisShops(next.length === 0 ? [] : next.slice(0, MAX_COMPARISON_SHOPS));
  }

  function selectAnalysisRow(row: RankingRow) {
    const nextSelections = analysisSelections.some((item) => item.id === row.id)
      ? analysisSelections.filter((item) => item.id !== row.id)
      : [...analysisSelections, {
          id: row.id,
          entityId: row.entityId,
          shopId: row.shopId,
          code: row.code,
          name: row.name,
          shopName: row.shopName
        }];
    let nextMetric = trendMetric;
    if (analysisDimension === 'sku' && trendMetric === 'amount' && row.amountCents === undefined) {
      nextMetric = 'quantity';
      setTrendMetric('quantity');
      setAnalysisNotice('该货品的金额按包裹记录，无法可靠拆分；已切换到销量趋势。');
    } else {
      setAnalysisNotice('');
    }
    setAnalysisSelections(nextSelections);
    syncQuery({ analysisSelections: nextSelections, trendMetric: nextMetric });
  }

  function clearAnalysisSelections() {
    setAnalysisSelections([]);
    setAnalysisNotice('');
    syncQuery({ analysisSelections: [] });
  }

  function changeTrendAnalysisView(next: string) {
    if (next !== 'sku-quantity' && next !== 'sku-amount' && next !== 'product-quantity') return;
    if (next === 'sku-amount' && !canViewAmounts) return;
    const nextDimension: AnalysisDimension = next === 'product-quantity' ? 'product' : 'sku';
    const nextMetric: TrendMetric = next === 'sku-amount' ? 'amount' : 'quantity';
    setAnalysisDimension(nextDimension);
    setTrendMetric(nextMetric);
    setAnalysisSelections([]);
    setAnalysisNotice('');
    syncQuery({ analysisDimension: nextDimension, analysisSelections: [], trendMetric: nextMetric });
  }

  function changeTrendChartType(next: string) {
    if (next !== 'bar' && next !== 'line') return;
    setTrendChartType(next);
    syncQuery({ trendChartType: next });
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
      setAnalysisSelections([]);
      setAnalysisNotice('');
      syncQuery({ analysisSelections: [], analysisShopIds: [], filters: nextFilters });
      return;
    }
    patchFilters({ [key]: value });
  }

  function updateDateRange(value: DateRangeValue) {
    patchFilters({ dateFrom: value.from, dateTo: value.to });
  }

  function clearFilters() {
    const monthRange = currentMonthRange();
    replaceFilters({ ...filtersRef.current, dateFrom: monthRange.from, dateTo: monthRange.to, warehouseId: '', shopId: '', salesUnitId: '' });
  }

  function changeGranularity(next: string) {
    if (!isOverviewGranularity(next) || next === filtersRef.current.granularity) return;
    patchFilters({ granularity: next });
  }

  function refreshDashboard() {
    refreshOperation.current?.dismiss();
    refreshOperation.current = beginAppOperation('正在刷新销售数据', { dedupeKey: 'sales-volume-refresh' });
    clearApiGetCache();
    setReloadToken((value) => value + 1);
  }

  function selectDetailLine(row: OutboundDashboardLine) {
    setSelectedLine(row);
  }


  function setImportQuery(open: boolean, batchId = '', sourceFile?: { id: string; filename: string; warehouseId?: string | null }) {
    const url = new URL(window.location.href);
    if (open) {
      url.searchParams.set('import', '1');
      if (batchId) url.searchParams.set('batchId', batchId);
      else url.searchParams.delete('batchId');
    } else {
      url.searchParams.delete('import');
      url.searchParams.delete('batchId');
    }
    if (batchId) url.searchParams.set('pendingImportBatchId', batchId);
    else url.searchParams.delete('pendingImportBatchId');
    if (sourceFile?.id) {
      url.searchParams.set('pendingImportSourceFileId', sourceFile.id);
      url.searchParams.set('pendingImportSourceFilename', sourceFile.filename);
      if (sourceFile.warehouseId) url.searchParams.set('pendingImportSourceWarehouseId', sourceFile.warehouseId);
      else url.searchParams.delete('pendingImportSourceWarehouseId');
    } else {
      url.searchParams.delete('pendingImportSourceFileId');
      url.searchParams.delete('pendingImportSourceFilename');
      url.searchParams.delete('pendingImportSourceWarehouseId');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }

  function openImport(batchId?: string, sourceFilename?: string) {
    const pendingBatchId = batchId ?? (importState.pending ? importState.batchId ?? '' : '');
    if (batchId) {
      setImportState({ batchId, sourceFilename: sourceFilename ?? '', sourceFileId: null, warehouseId: null, pending: true, busy: false });
      setImportSourceFileId('');
      setImportSourceFilename(sourceFilename ?? '');
      setImportSourceWarehouseId('');
    }
    setImportBatchId(pendingBatchId);
    setImportSession((value) => value + 1);
    setImportOpen(true);
    setPendingImportPopoverOpen(false);
    setImportQuery(true, pendingBatchId);
  }

  function openSourceFileImport(file: OutboundImportSourceFileHistoryItem) {
    setImportBatchId('');
    setImportSourceFileId(file.sourceFileId);
    setImportSourceFilename(file.sourceFilename);
    setImportSourceWarehouseId(file.warehouseId ?? '');
    setImportState({ batchId: null, sourceFilename: file.sourceFilename, sourceFileId: file.sourceFileId, warehouseId: file.warehouseId, pending: true, busy: false });
    setImportSession((value) => value + 1);
    setImportOpen(true);
    setSourceFilePopoverOpen(false);
    setImportQuery(true, '', { id: file.sourceFileId, filename: file.sourceFilename, warehouseId: file.warehouseId });
  }

  function finishClosingImport(batchId = importState.pending ? importState.batchId ?? '' : '') {
    setImportOpen(false);
    setImportCloseConfirmation(false);
    setImportQuery(false, batchId);
  }

  function closeImport() {
    if (importState.busy) {
      notification.info('本次导入正在处理，请等待结果后再关闭。', { dedupeKey: 'outbound-import-busy' });
      return;
    }
    if (importState.pending) {
      setImportCloseConfirmation(true);
      return;
    }
    finishClosingImport();
  }

  function handleImportConfirmed(preview: OutboundImportPreview) {
    const current = filtersRef.current;
    const next = { ...current, dateFrom: preview.period.start ?? current.dateFrom, dateTo: preview.period.end ?? current.dateTo };
    replaceFilters(next);
    setReloadToken((value) => value + 1);
    setImportState({ batchId: null, sourceFilename: '', sourceFileId: null, warehouseId: null, pending: false, busy: false });
    setImportSourceFileId('');
    setImportSourceFilename('');
    setImportSourceWarehouseId('');
    setPendingImportPage(1);
    setPendingImportReloadToken((value) => value + 1);
    setSourceFilePage(1);
    setSourceFileReloadToken((value) => value + 1);
    setMonthlyDataPage(1);
    setMonthlyDataReloadToken((value) => value + 1);
    finishClosingImport('');
  }

  const selectedShopSet = useMemo(() => new Set(analysisShopIds), [analysisShopIds]);
  const selectedEntitySet = useMemo(() => new Set(analysisSelections.map((item) => item.entityId)), [analysisSelections]);
  const renderedResourceShape = `${view}:${analysisKind(analysisDimension, analysisShopIds.length > 0)}`;
  const allShopSeries = useMemo<ShopSeries[]>(() => {
    if (resource.dataShape !== renderedResourceShape) return [];
    const totals = new Map<string, { name: string; quantity: number; amountCents: number }>();
    for (const row of resource.shopRankingRows) {
      if (!('shopId' in row)) continue;
      const entityId = textValue('productId' in row ? row.productId : row.salesUnitId ?? row.salesUnitCode, '');
      if (selectedEntitySet.size > 0 && (!entityId || !selectedEntitySet.has(entityId))) continue;
      const id = textValue(row.shopId, UNLINKED_SHOP_FILTER);
      const current = totals.get(id);
      totals.set(id, {
        name: current?.name ?? shopDisplayName(row.shop, row.platform),
        quantity: (current?.quantity ?? 0) + numberValue(row.quantity),
        amountCents: current?.amountCents ?? 0
      });
    }
    for (const row of resource.trendAmounts?.dimensions.shopSalesUnits ?? []) {
      const [shopId, entityId] = row.id?.split('\u001e') ?? [];
      if (!shopId) continue;
      if (selectedEntitySet.size > 0 && (!entityId || !selectedEntitySet.has(entityId))) continue;
      const current = totals.get(shopId);
      const shop = options.shops.find((item) => item.id === shopId);
      totals.set(shopId, {
        name: current?.name ?? (shop ? shopDisplayName(shop.name, shop.platform) : shopId),
        quantity: current?.quantity ?? 0,
        amountCents: (current?.amountCents ?? 0) + numberValue(row.salesAmountCents)
      });
    }
    const ids = Array.from(new Set([
      ...Array.from(totals.entries()).sort((a, b) => b[1].quantity - a[1].quantity).map(([id]) => id),
      ...analysisShopIds
    ]));
    const stableShopIds = [
      ...options.shops.map((shop) => shop.id),
      UNLINKED_SHOP_FILTER
    ];
    const stableShopIdSet = new Set(stableShopIds);
    const colorIndices = assignShopSeriesColorIndices(stableShopIds, ids.filter((id) => !stableShopIdSet.has(id)));
    return ids.map((id) => {
      const shop = options.shops.find((item) => item.id === id);
      const total = totals.get(id);
      const colorIndex = colorIndices.get(id) ?? 0;
      return {
        id,
        name: total?.name ?? (shop ? shopDisplayName(shop.name, shop.platform) : id === UNLINKED_SHOP_FILTER ? '未关联店铺' : id),
        color: `var(--chart-categorical-${colorIndex % SHOP_SERIES_COLOR_COUNT + 1})`,
        colorIndex,
        quantity: total?.quantity ?? 0,
        amountCents: total?.amountCents ?? 0
      };
    });
  }, [analysisShopIds, options.shops, renderedResourceShape, resource.dataShape, resource.shopRankingRows, resource.trendAmounts?.dimensions.shopSalesUnits, selectedEntitySet]);
  const shopSeries = useMemo(
    () => analysisShopIds.length > 0 ? allShopSeries.filter((shop) => analysisShopIds.includes(shop.id)) : allShopSeries,
    [allShopSeries, analysisShopIds]
  );

  const trendData = useMemo<TrendRow[]>(() => {
    if (resource.dataShape !== renderedResourceShape) return [];
    const grouped = new Map<string, TrendRow>();
    const trendRows = analysisShopIds.length > 0 ? resource.trendRows : resource.shopTrendRows;
    for (const row of trendRows) {
      const shopId = 'shopId' in row ? textValue(row.shopId, UNLINKED_SHOP_FILTER) : undefined;
      if (analysisShopIds.length > 0 && (!shopId || !selectedShopSet.has(shopId))) continue;
      const entityId = textValue('productId' in row ? row.productId : row.salesUnitId ?? row.salesUnitCode, '');
      if (selectedEntitySet.size > 0 && (!entityId || !selectedEntitySet.has(entityId))) continue;
      const periodStart = row.periodStart ?? 'total';
      const current = grouped.get(periodStart);
      const shopQuantities = { ...(current?.shopQuantities ?? {}) };
      if (shopId) shopQuantities[shopId] = (shopQuantities[shopId] ?? 0) + numberValue(row.quantity);
      grouped.set(periodStart, {
        id: periodStart,
        periodStart,
        periodLabel: periodLabel(row, filters.granularity ?? 'day'),
        quantity: (current?.quantity ?? 0) + numberValue(row.quantity),
        amountCents: current?.amountCents ?? 0,
        shopQuantities,
        shopAmounts: current?.shopAmounts ?? {}
      });
    }
    const amountRows = resource.trendAmounts?.dimensions.shopSalesUnits;
    for (const row of amountRows ?? []) {
      const [shopId = '', entityId = ''] = row.id?.split('\u001e') ?? [];
      if (analysisShopIds.length > 0 && !selectedShopSet.has(shopId)) continue;
      if (selectedEntitySet.size > 0 && !selectedEntitySet.has(entityId)) continue;
      const periodStart = row.periodStart ?? 'total';
      const current = grouped.get(periodStart) ?? { id: periodStart, periodStart, periodLabel: periodLabel(row, filters.granularity ?? 'day'), quantity: 0, amountCents: 0, shopQuantities: {}, shopAmounts: {} };
      grouped.set(periodStart, {
        ...current,
        amountCents: current.amountCents + numberValue(row.salesAmountCents),
        shopAmounts: shopId ? { ...current.shopAmounts, [shopId]: (current.shopAmounts[shopId] ?? 0) + numberValue(row.salesAmountCents) } : current.shopAmounts
      });
    }
    return Array.from(grouped.values()).sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  }, [analysisShopIds.length, filters.granularity, renderedResourceShape, resource.dataShape, resource.shopTrendRows, resource.trendAmounts?.dimensions.shopSalesUnits, resource.trendRows, selectedEntitySet, selectedShopSet]);

  const displayedTrendMetric = resource.amountsLoading && trendMetric === 'amount' ? 'quantity' : trendMetric;
  const rankingResult = useMemo<{ rows: RankingRow[]; unattributedCount: number }>(() => {
    if (resource.dataShape !== renderedResourceShape) return { rows: [], unattributedCount: 0 };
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
        if (!row.productId) continue;
        const shopId = 'shopId' in row ? textValue(row.shopId, UNLINKED_SHOP_FILTER) : undefined;
        if (analysisShopIds.length > 0 && (!shopId || !selectedShopSet.has(shopId))) continue;
        const current = grouped.get(row.productId);
        grouped.set(row.productId, { id: row.productId, entityId: row.productId, code: textValue(row.productCode, ''), name: textValue(row.productName), quantity: (current?.quantity ?? 0) + numberValue(row.quantity) });
      }
      return { rows: Array.from(grouped.values()).sort((a, b) => b.quantity - a.quantity), unattributedCount: 0 };
    }
    for (const row of resource.rankingRows as Array<OutboundSkuRow | OutboundShopSkuRow>) {
      const shopId = 'shopId' in row ? textValue(row.shopId, UNLINKED_SHOP_FILTER) : undefined;
      if (analysisShopIds.length > 0 && (!shopId || !selectedShopSet.has(shopId))) continue;
      const entityId = row.salesUnitId ?? row.salesUnitCode;
      if (!entityId) continue;
      const current = grouped.get(entityId);
      const amountCents = amountById.get(entityId);
      grouped.set(entityId, {
        id: entityId,
        entityId,
        code: textValue(row.salesUnitCode),
        name: textValue(row.salesUnitName, row.salesUnitCode),
        quantity: (current?.quantity ?? 0) + numberValue(row.quantity),
        ...(amountCents !== undefined ? { amountCents } : {})
      });
    }
    const rows = Array.from(grouped.values());
    const unattributedCount = rows.filter((row) => row.amountCents === undefined).length;
    return {
      rows: rows.sort((a, b) => analysisDimension === 'sku' && canViewAmounts && displayedTrendMetric === 'amount'
        ? a.amountCents === undefined && b.amountCents === undefined
          ? b.quantity - a.quantity
          : a.amountCents === undefined
            ? 1
            : b.amountCents === undefined
              ? -1
              : b.amountCents - a.amountCents
        : b.quantity - a.quantity),
      unattributedCount
    };
  }, [analysisDimension, analysisShopIds.length, canViewAmounts, displayedTrendMetric, renderedResourceShape, resource.amounts?.dimensions.salesUnits, resource.amounts?.dimensions.shopSalesUnits, resource.dataShape, resource.rankingRows, selectedShopSet]);
  const rankingData = rankingResult.rows;
  const unattributedRankingCount = rankingResult.unattributedCount;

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
  const lineColumns = useMemo(() => columnsForOutboundLines(canViewAmounts), [canViewAmounts]);
  const lineViewFilters = useMemo(() => ({
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    warehouseId: filters.warehouseId,
    shopId: filters.shopId,
    salesUnitId: filters.salesUnitId,
    ...(lineIssueFilter === 'missing' || lineIssueFilter === 'conflict' ? { amountIssue: lineIssueFilter } : {}),
    ...(lineSearch ? { q: lineSearch } : {})
  }), [filters.dateFrom, filters.dateTo, filters.salesUnitId, filters.shopId, filters.warehouseId, lineIssueFilter, lineSearch]);
  const lineBuiltInViews = useMemo(() => {
    const available = new Set(lineColumns.map((column) => column.key));
    const view = (viewId: string, name: string, requestedColumns: string[], nextFilters: Record<string, unknown>) => {
      const columnOrder = requestedColumns.filter((key) => available.has(key));
      const visible = new Set(columnOrder);
      return {
        viewId,
        name,
        filters: nextFilters,
        layout: {
          columnOrder,
          hiddenColumnKeys: lineColumns.map((column) => column.key).filter((key) => !visible.has(key)),
          frozenColumns: columnOrder.filter((key) => key === 'outboundDate' || key === 'orderNo' || key === 'sourceDocumentNo').slice(0, 2).map((key) => ({ key, side: 'left' as const })),
          sorts: []
        }
      };
    };
    return [
      view(standardDataTableTaskViewIds.daily, '日常逐行处理', ['outboundDate', 'orderNo', 'shopName', 'warehouseName', 'salesUnitCode', 'quantity', 'amountStatus'], lineViewFilters),
      ...(canViewAmounts ? [view(standardDataTableTaskViewIds.amountReview, '金额待核对', ['outboundDate', 'orderNo', 'sourceDocumentNo', 'expressNo', 'salesUnitCode', 'quantity', 'amountStatus', 'amountCents'], { ...lineViewFilters, amountIssue: 'missing' })] : []),
      view(standardDataTableTaskViewIds.sourceTrace, '来源追溯', ['outboundDate', 'sourceDocumentNo', 'sourceSubOrderNo', 'orderNo', 'expressNo', 'salesUnitCode', 'sourceFilename'], lineViewFilters)
    ];
  }, [canViewAmounts, lineColumns, lineViewFilters]);
  const dimensionColumns = useMemo(() => columnsForKind(currentAnalysisKind, granularity, canViewAmounts), [canViewAmounts, currentAnalysisKind, granularity]);
  const dimensionViewFilters = useMemo(() => ({ dateFrom: filters.dateFrom, dateTo: filters.dateTo, warehouseId: filters.warehouseId, shopId: filters.shopId, salesUnitId: filters.salesUnitId }), [filters.dateFrom, filters.dateTo, filters.salesUnitId, filters.shopId, filters.warehouseId]);
  const dimensionBuiltInViews = useMemo(() => {
    const available = new Set(dimensionColumns.map((column) => column.key));
    const view = (viewId: string, name: string, requestedColumns: string[]) => {
      const columnOrder = requestedColumns.filter((key) => available.has(key));
      const visible = new Set(columnOrder);
      return { viewId, name, filters: dimensionViewFilters, layout: { columnOrder, hiddenColumnKeys: dimensionColumns.map((column) => column.key).filter((key) => !visible.has(key)), frozenColumns: columnOrder.slice(0, 1).map((key) => ({ key, side: 'left' as const })), sorts: [] } };
    };
    return [
      view(standardDataTableTaskViewIds.daily, '日常汇总', ['periodStart', 'shop', 'salesUnitCode', 'productCode', 'productName', 'quantity']),
      ...(canViewAmounts && available.has('salesAmount') ? [view(standardDataTableTaskViewIds.amountReview, '金额汇总', ['periodStart', 'shop', 'salesUnitCode', 'salesUnitName', 'quantity', 'salesAmount'])] : [])
    ];
  }, [canViewAmounts, dimensionColumns, dimensionViewFilters]);
  const issueBatchTruncated = Boolean(lineIssueFilter && lineResource.total > lineResource.rows.length);
  const dashboardUpdating = resource.loaded && (resource.loading || resource.summaryLoading);
  const serverPendingImportBatches = pendingImportResource.page === pendingImportPage ? pendingImportResource.batches ?? [] : [];
  const localPendingImport = useMemo<LocalPendingImport | null>(() => {
    if (!importState.pending || !importState.batchId) return null;
    return {
      batchId: importState.batchId,
      sourceFilename: importState.sourceFilename
    };
  }, [importState.batchId, importState.pending, importState.sourceFilename]);
  const localPendingImportVisible = Boolean(localPendingImport && (pendingImportResource.batches === null || !serverPendingImportBatches.some((batch) => batch.batchId === localPendingImport.batchId)));
  const pendingImportTotal = pendingImportResource.total ?? serverPendingImportBatches.length;
  const pendingImportPageCount = Math.max(1, Math.ceil(pendingImportTotal / 20));
  const hasPendingImportReminder = pendingImportTotal > 0 || localPendingImportVisible;
  const sourceFiles = sourceFileResource.page === sourceFilePage ? sourceFileResource.files ?? [] : [];
  const sourceFileTotal = sourceFileResource.total ?? sourceFiles.length;
  const sourceFilePageCount = Math.max(1, Math.ceil(sourceFileTotal / 20));
  const monthlyData = monthlyDataResource.page === monthlyDataPage ? monthlyDataResource.months ?? [] : [];
  const monthlyDataTotal = monthlyDataResource.total ?? monthlyData.length;
  const monthlyDataPageCount = Math.max(1, Math.ceil(monthlyDataTotal / 20));

  if (!canView) return <DashboardShell><NoPermissionState description="当前角色不能查看销售数据" requiredPermission="outbound.view" /></DashboardShell>;
  if (statePage) return statePage;
  if (resource.error && resource.summary.totalQuantity === 0) return <DashboardShell><ErrorState description={resource.error} errorCode="SALES_VOLUME_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} /></DashboardShell>;

  return (
    <DashboardShell>
      <div
        aria-busy={dashboardUpdating}
        aria-label="销售数据工作区"
        className="outbound-page sales-volume"
        data-updating={dashboardUpdating ? 'true' : 'false'}
        role="region"
      >
        <PageHeader
          primaryAction={{ key: 'import', label: '导入出库数据', icon: <Icons.FileUp aria-hidden size={16} />, disabled: !canImport, disabledReason: !canImport ? writePermissionDisabledReason : undefined, onClick: openImport }}
          secondaryActions={[
            { key: 'mappings', label: '货品匹配', icon: <Icons.Eye aria-hidden size={16} />, onClick: () => navigateOutboundPage('/sales/volume/mappings') },
            ...(view === 'corrections' ? [] : [{ key: 'refresh', label: '刷新', icon: <Icons.RefreshCw aria-hidden size={16} />, onClick: refreshDashboard }])
          ]}
          title={route?.title ?? '销售数据'}
        />
        <Tabs active={view} items={canCorrectGoods ? workspaceTabs : workspaceTabs.filter((item) => item.key !== 'corrections')} onChange={changeView} />
        {!importOpen && canImport ? <div className="outbound-page__upload-row" aria-label="导入文件历史入口">
          <Popover
            ariaLabel="导入文件"
            contentClassName="sales-volume__shop-legend-popover ds-scrollarea"
            onOpenChange={setSourceFilePopoverOpen}
            open={sourceFilePopoverOpen}
            placement="bottom-start"
            trigger={<Button leadingIcon={<Icons.Archive aria-hidden size={16} />} variant="secondary">导入文件</Button>}
          >
            <div aria-label="导入文件历史">
              <Tabs active={importFileHistoryTab} items={[{ key: 'sources', label: '最新原件' }, { key: 'months', label: '已确认月度数据' }]} onChange={(value) => setImportFileHistoryTab(value as 'sources' | 'months')} />
              {importFileHistoryTab === 'sources' ? <section aria-label="最新原件">
                <p>只保留当前可用的最新原件。重新检查会生成新的待确认批次，不会自动导入。</p>
                {sourceFileResource.error ? <FeedbackNotice action={{ label: '重试', onClick: () => setSourceFileReloadToken((value) => value + 1) }} tone="warning" title="最新原件暂不可用">{sourceFileResource.error}</FeedbackNotice> : null}
                {sourceFiles.length > 0 ? <ul>{sourceFiles.map((file) => <li key={file.sourceFileId}>
                  <strong>{file.sourceFilename}</strong>
                  <span>仓库：{file.warehouseId ? (options.warehouses.find((warehouse) => warehouse.id === file.warehouseId)?.name ?? file.warehouseId) : '待确认'}</span>
                  <span>状态：{sourceFileStatus(file)}{file.batchId ? ` · 批次 ${file.batchId}` : ''}</span>
                  <span>保存：<DateText format="datetime" value={file.createdAt} /> · {formatSourceFileSize(file.byteSize)}</span>
                  <span>上传人：{file.uploadedBy}</span>
                  {file.contentAvailable ? <Button onClick={() => openSourceFileImport(file)} variant="ghost">重新检查</Button> : null}
                  {file.contentAvailable && file.canDownload ? <Button onClick={() => void downloadOutboundImportSourceFile(file.sourceFileId, file.sourceFilename).catch((error) => notifyApiError(error, error instanceof ApiError && error.status === 410 && error.code === 'OUTBOUND_SOURCE_FILE_CONTENT_RETIRED' ? '该原始文件已被新上传替换，请查看已确认月度数据。' : '原始文件下载失败，请稍后重试。', { dedupeKey: `outbound-source-file-download:${file.sourceFileId}` }))} variant="ghost">下载原件</Button> : null}
                </li>)}</ul> : <p>{sourceFileResource.loading ? '正在加载最新原件。' : sourceFileResource.error ? '无法确认是否存在可用原件。' : '暂无可用的最新原件。'}</p>}
                {sourceFilePageCount > 1 ? <div aria-label="最新原件分页">
                  <Button disabled={sourceFilePage <= 1} onClick={() => setSourceFilePage((page) => Math.max(1, page - 1))} variant="ghost">上一页</Button>
                  <span>第 {sourceFilePage} / {sourceFilePageCount} 页</span>
                  <Button disabled={sourceFilePage >= sourceFilePageCount} onClick={() => setSourceFilePage((page) => Math.min(sourceFilePageCount, page + 1))} variant="ghost">下一页</Button>
                </div> : null}
              </section> : <section aria-label="已确认月度数据">
                <p>仅包含已确认入库的合并数据；导出不等同于原始 Excel，也不代表完整月份。</p>
                {monthlyDataResource.error ? <FeedbackNotice action={{ label: '重试', onClick: () => setMonthlyDataReloadToken((value) => value + 1) }} tone="warning" title="已确认月度数据暂不可用">{monthlyDataResource.error}</FeedbackNotice> : null}
                {monthlyData.length > 0 ? <ul>{monthlyData.map((item) => <li key={`${item.warehouseId}:${item.month}`}>
                  <strong>{item.warehouseName} · {item.month}</strong>
                  <span>{formatQuantity(item.rowCount)} 行 · {formatQuantity(item.totalQuantity)} 件</span>
                  <span>最近确认：{item.lastConfirmedAt ? <DateText format="datetime" value={item.lastConfirmedAt} /> : '—'}</span>
                  {item.canExport ? <Button onClick={() => void downloadOutboundImportMonthlyData(item.warehouseId, item.month).catch((error) => notifyApiError(error, '已确认月度数据导出失败，请稍后重试。', { dedupeKey: `outbound-monthly-data-export:${item.warehouseId}:${item.month}` }))} variant="ghost">导出合并数据</Button> : null}
                </li>)}</ul> : <p>{monthlyDataResource.loading ? '正在加载已确认月度数据。' : monthlyDataResource.error ? '无法确认是否存在已确认月度数据。' : '暂无已确认入库的月度数据。'}</p>}
                {monthlyDataPageCount > 1 ? <div aria-label="已确认月度数据分页">
                  <Button disabled={monthlyDataPage <= 1} onClick={() => setMonthlyDataPage((page) => Math.max(1, page - 1))} variant="ghost">上一页</Button>
                  <span>第 {monthlyDataPage} / {monthlyDataPageCount} 页</span>
                  <Button disabled={monthlyDataPage >= monthlyDataPageCount} onClick={() => setMonthlyDataPage((page) => Math.min(monthlyDataPageCount, page + 1))} variant="ghost">下一页</Button>
                </div> : null}
              </section>}
            </div>
          </Popover>
        </div> : null}
        {!importOpen && canImport && hasPendingImportReminder ? (
          <FeedbackNotice tone="warning" title={pendingImportTotal > 0 ? `有 ${formatQuantity(pendingImportTotal)} 条待处理出库导入` : '本次出库导入尚未确认'}>
            这些出库导入尚未完成，请查看状态并处理。{' '}
            <Popover
              ariaLabel="待处理出库导入"
              contentClassName="sales-volume__shop-legend-popover ds-scrollarea"
              onOpenChange={setPendingImportPopoverOpen}
              open={pendingImportPopoverOpen}
              placement="bottom-start"
              trigger={<Button trailingIcon={<Icons.ChevronDown size={16} />} variant="secondary">查看并继续</Button>}
            >
              <div aria-label="待处理出库导入列表">
                <p>请按各批次当前状态继续处理，系统不会自动替你确认或完成处理。</p>
                {localPendingImportVisible && localPendingImport ? <section aria-label="当前保留批次">
                  <h3>当前保留</h3>
                  <ul><LocalPendingImportRow batch={localPendingImport} onResume={(batch) => openImport(batch.batchId, batch.sourceFilename)} /></ul>
                </section> : null}
                {pendingImportTotal > 0 ? <section aria-label="服务器待处理批次">
                  <h3>服务器待处理批次</h3>
                  {serverPendingImportBatches.length > 0 ? <ul>{serverPendingImportBatches.map((batch) => <PendingImportBatchRow batch={batch} key={batch.batchId} onResume={(current) => openImport(current.batchId, current.sourceFilename)} />)}</ul> : <p>{pendingImportResource.loading ? '正在加载这一页待处理批次。' : pendingImportResource.error ? '本页待处理批次加载失败，请重试。' : '这一页没有待处理批次。'}</p>}
                </section> : null}
                {pendingImportPageCount > 1 ? <div aria-label="待处理导入分页">
                  <Button disabled={pendingImportPage <= 1} onClick={() => setPendingImportPage((page) => Math.max(1, page - 1))} variant="ghost">上一页</Button>
                  <span>第 {pendingImportPage} / {pendingImportPageCount} 页</span>
                  <Button disabled={pendingImportPage >= pendingImportPageCount} onClick={() => setPendingImportPage((page) => Math.min(pendingImportPageCount, page + 1))} variant="ghost">下一页</Button>
                </div> : null}
              </div>
            </Popover>
          </FeedbackNotice>
        ) : null}
        {!importOpen && canImport && pendingImportResource.error ? <FeedbackNotice action={{ label: '重试', onClick: () => setPendingImportReloadToken((value) => value + 1) }} tone="warning" title="待处理导入清单暂不可用">{pendingImportResource.error} 当前无法确认服务器是否仍有其他待处理批次。</FeedbackNotice> : null}
        {dashboardUpdating ? <div className="sales-volume__refresh-status" role="status">正在更新数据…</div> : null}
        {view === 'corrections' ? (
          canCorrectGoods ? <GoodsCorrectionWorkspace onOpenGoodsCenter={() => navigateOutboundPage('/goods')} surface="sales" /> : <NoPermissionState description="当前角色不能查看待校正货品" requiredPermission="salesUnit.view" />
        ) : (
          <>
            <OperationNotification message={optionsError} title="部分筛选暂不可用" tone="warning" />
            {!resource.loaded && resource.loading ? <LoadingState label="正在加载销售数据" skeleton={{ rows: 8, variant: 'table' }} /> : <>
            {resource.summaryLoaded ? <SummaryBand amounts={resource.amounts} canViewAmounts={canViewAmounts} filters={filters} summary={resource.summary} metric={displayedTrendMetric} ranking={rankingData} shops={allShopSeries} unattributedRankingCount={unattributedRankingCount} showContributions={view === 'overview'} /> : resource.summaryError ? null : <LoadingState label="正在更新销售汇总" skeleton={{ rows: 2, variant: 'kpi' }} />}
            {optionsLoading ? <LoadingState label="正在加载筛选条件" /> : (
              <FilterPanel
                canViewAmounts={canViewAmounts}
                dimension={analysisDimension}
                filters={filters}
                metric={trendMetric}
                onAnalysisView={changeTrendAnalysisView}
                onChange={updateFilter}
                onClear={clearFilters}
                onGranularityChange={changeGranularity}
                onRangeChange={updateDateRange}
                options={options}
                showAnalysisControls={view === 'overview'}
              />
            )}
            {resource.summaryError ? <FeedbackNotice tone="warning" title="销售汇总暂不可用">{resource.summaryError} 其他已返回的数据仍可继续查看。</FeedbackNotice> : null}
            {canViewAmounts && resource.amounts && (resource.amounts.summary.amountMissingRows > 0 || resource.amounts.summary.amountIdentityConflict > 0) ? (
              <FeedbackNotice action={{ label: '处理金额问题', onClick: showAmountIssues }} tone="warning" title="部分金额未计入">
                {resource.amounts.summary.amountMissingRows > 0 ? `${resource.amounts.summary.amountMissingRows} 条缺少有效金额。` : ''}
                {resource.amounts.summary.amountIdentityConflict > 0 ? `${resource.amounts.summary.amountIdentityConflict} 条记录需要核对销售金额或按包裹金额核对。` : ''}
                {' '}出库数量均已保留。
              </FeedbackNotice>
            ) : null}
            {resource.error ? <FeedbackNotice tone="warning" title="刷新未完成">{resource.error} 当前只展示本次已成功返回的数据。</FeedbackNotice> : null}
            {resource.amountsLoading ? <div className="sales-volume__amount-status" role="status">销售金额计算中…</div> : null}
            {resource.amountsError ? <FeedbackNotice tone="warning" title="销售金额暂不可用">{resource.amountsError}</FeedbackNotice> : null}
            {view === 'regions' ? <RegionAnalysisPanel canCorrect={canImport} canViewAmounts={canViewAmounts} filters={filters} reloadToken={reloadToken} /> : view === 'overview' ? (
              <>
                {resource.summaryLoaded && resource.summary.totalQuantity === 0 ? <EmptyState title="暂无销售数据" /> : (
                    <section className="sales-volume__panel sales-volume__analysis" aria-label="销售趋势分析">
                      <div className="sales-volume__analysis-grid">
                      <SalesTrend
                        activeShopIds={analysisShopIds}
                        allShopSeries={allShopSeries}
                        canViewAmounts={canViewAmounts}
                        chartType={trendChartType}
                        data={trendData}
                        dimension={analysisDimension}
                        filterKey={JSON.stringify(filters)}
                        granularity={filters.granularity ?? 'day'}
                        loading={resource.loading}
                        metric={displayedTrendMetric}
                        notice={analysisNotice}
                        onChartTypeChange={changeTrendChartType}
                        onShopLegendOpenChange={setShopLegendOpen}
                        onShopSelect={selectAnalysisShopFromLegend}
                        selections={analysisSelections.map((selection) => rankingData.find((row) => row.id === selection.id) ?? selection)}
                        shopLegendOpen={shopLegendOpen}
                        shopSeries={shopSeries}
                      />
                        <ContributionRanking canViewAmounts={canViewAmounts} data={rankingData} dimension={analysisDimension} loading={resource.loading} metric={displayedTrendMetric} selectedIds={analysisSelections.map((item) => item.id)} unattributedCount={unattributedRankingCount} onClear={clearAnalysisSelections} onSelect={selectAnalysisRow} />
                      </div>
                    </section>
                )}
              </>
            ) : view === 'dimensions' ? (
              <section className="sales-volume__panel sales-volume__details">
                <SectionHeader description="沿用销售趋势的筛选条件，按当前时间粒度汇总。" title="组合明细" />
                <AnalysisCombinationControl dimension={analysisDimension} onDimension={changeAnalysisDimension} onShops={changeAnalysisShops} selectedShopIds={analysisShopIds} shops={options.shops} />
                {resource.loading && resource.loaded ? <LoadingState label="正在更新销售明细" /> : null}
                {analysisDimension === 'product' ? <FeedbackNotice tone="info" title="产品出库量口径">出库量按货品组成拆解；因金额无法可靠归属至产品，此处不展示产品金额。</FeedbackNotice> : null}
                <DataTable columns={dimensionColumns} density="compact" emptyState={{ title: '暂无组合明细', description: '请调整日期、仓库、店铺、货品或分析组合。' }} filterValue={dimensionViewFilters} loading={resource.loading} manualFiltering="all" onFilterChange={applyDimensionViewFilters} preferenceKey={`sales-volume.dimensions.${currentAnalysisKind}.${granularity}`} rowKey="id" rows={detailRows} savedViews={{ builtInViews: dimensionBuiltInViews }} toolbar={{ densityToggle: true }} />
              </section>
            ) : (
              <section className="sales-volume__panel sales-volume__details">
                <SectionHeader
                  action={lineIssueFilter ? <Button onClick={clearAmountIssueFilter} variant="ghost">查看全部记录</Button> : null}
                  description="查看出库行来源数据与金额状态；月度核对请前往“月度出库对账”。"
                  title="逐行明细"
                />
                {lineIssueFilter ? <FeedbackNotice tone="info" title="金额异常清单">当前清单显示缺失金额，或同一订单与快递单下来源金额不一致的记录。</FeedbackNotice> : null}
                {issueBatchTruncated ? <FeedbackNotice tone="info" title="待处理记录已分页加载">每页最多展示 100 条待处理记录；保存处理结果后将自动返回第一页。</FeedbackNotice> : null}
                <DataTable
                  columns={lineColumns}
                  density="compact"
                  emptyState={{ title: lineIssueFilter ? '没有待处理金额记录' : '暂无逐行明细', description: lineIssueFilter ? '当前筛选范围内没有缺失金额或按包裹口径产生的金额不一致。' : '请调整日期、仓库、店铺或货品筛选。' }}
                  error={lineResource.error ? { message: lineResource.error } : null}
                  filterValue={lineViewFilters}
                  loading={lineResource.loading}
                  manualFiltering="all"
                  onFilterChange={applyLineViewFilters}
                  onRowClick={selectDetailLine}
                  pagination={{ page: linePage, pageSize: lineResource.pageSize, total: lineResource.total, mode: 'paged' }}
                  preferenceKey="sales-volume.lines"
                  rowActivationDescription={(row) => `查看订单 ${row.orderNo || '未填写'} 的逐行明细`}
                  rowActivationHasPopup="dialog"
                  rowKey="id"
                  rows={lineResource.rows}
                  savedViews={{ builtInViews: lineBuiltInViews }}
                  toolbar={{ densityToggle: true, columnToggle: true, accessory: <form className="sales-volume__line-search" onSubmit={(event) => { event.preventDefault(); setLinePage(1); setLineSearch(lineSearchDraft.trim()); }}><label htmlFor="sales-volume-line-search">CK / 订单 / 子单 / 快递 / 货品编号</label><Input aria-label="搜索逐行明细" id="sales-volume-line-search" onChange={(event) => setLineSearchDraft(event.target.value)} placeholder="可输入一个或多个编号，空格分隔" value={lineSearchDraft} /><Button type="submit" variant="ghost">搜索</Button>{lineSearch ? <Button onClick={() => { setLineSearch(''); setLineSearchDraft(''); setLinePage(1); }} type="button" variant="ghost">清除</Button> : null}</form> }}
                />
                {lineResource.total > lineResource.pageSize ? <nav aria-label="逐行明细分页" className="sales-volume__pagination" data-floating-action-avoidance><Button disabled={linePage <= 1} onClick={() => setLinePage((page) => Math.max(1, page - 1))} variant="ghost">上一页</Button><span>第 {linePage} / {Math.ceil(lineResource.total / lineResource.pageSize)} 页</span><Button disabled={linePage * lineResource.pageSize >= lineResource.total} onClick={() => setLinePage((page) => page + 1)} variant="ghost">下一页</Button></nav> : null}
              </section>
            )}
            </>}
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
                  {selectedLine.amountIssueMessage ?? '该行金额暂未计入。'} 每一条出库记录都会继续保留并参与数量统计。
                </FeedbackNotice>
              ) : (
                <div className="sales-volume__line-status">
                  <StatusBadge status="success" />
                  <span>{selectedLine.amountStatus === 'package_shared' ? '该金额按包裹只计入一次，包裹内各行数量分别保留。' : '该行金额和数量均已计入。'}</span>
                </div>
              )}
              <dl className="sales-volume__line-fields">
                <div><dt>CK 单号</dt><dd>{textValue(selectedLine.sourceDocumentNo, '未填写')}</dd></div>
                <div><dt>订单号</dt><dd>{textValue(selectedLine.orderNo, '未填写')}</dd></div>
                <div><dt>子单号</dt><dd>{textValue(selectedLine.sourceSubOrderNo, '未填写')}</dd></div>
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
                  <div><h3>包裹金额对照</h3><p>这些行仍分别统计；请核对同一包裹为什么出现不同金额，并通过修正来源文件重新导入。</p></div>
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
                    ) : <FeedbackNotice tone="info" title="关键字段完全一致">请修正同一订单与快递单下不一致的来源金额后重新导入。</FeedbackNotice>;
                  })()}
                  <DataTable columns={amountIssuePeerColumns} density="compact" preferenceKey="sales-volume.amount-issue-peers" rowKey="id" rows={selectedLine.amountIssuePeers as AmountIssuePeer[]} />
                </section>
              ) : null}
              {(selectedLine.amountStatus === 'conflict' || selectedLine.amountStatus === 'missing') ? (
                <FeedbackNotice tone="info" title="怎么处理">
                  请补全或修正订单号、快递单号、货品编号或来源金额后重新导入。系统不会提供“直接忽略并隐藏”操作，以免掩盖未计入金额。
                </FeedbackNotice>
              ) : null}
            </div>
          ) : null}
        </DetailDrawer>
        <DetailDrawer onClose={closeImport} open={importOpen} title="导入出库数据" width="xl">
          <OutboundImportWorkspace
            embedded
            key={`${importBatchId || importSourceFileId || 'new'}-${importSession}`}
            onConfirmed={handleImportConfirmed}
            onStateChange={handleImportStateChange}
            restoreBatchId={importBatchId}
            restoreSourceFileId={importSourceFileId}
            restoreSourceFilename={importSourceFilename}
            restoreWarehouseId={importSourceWarehouseId}
          />
        </DetailDrawer>
        <ConfirmDialog
          cancelDisabled={importNavigation?.canCancel === false}
          cancelText="继续确认"
          confirmText={importNavigation ? (importState.batchId ? '保留并离开' : '离开') : (importState.batchId ? '保留并关闭' : '关闭')}
          description={importState.batchId ? '检查结果已保留，导入尚未完成；后续可从“继续导入”或导入记录恢复。' : '当前文件尚未导入，关闭或离开后需要重新选择文件。'}
          loading={importState.busy}
          onCancel={() => { importNavigation?.cancel(); setImportNavigation(null); setImportCloseConfirmation(false); }}
          onConfirm={() => {
            const navigation = importNavigation;
            setImportNavigation(null);
            finishClosingImport();
            navigation?.proceed();
          }}
          open={importCloseConfirmation || Boolean(importNavigation)}
          title="出库数据尚未导入"
        />
      </div>
    </DashboardShell>
  );
}
