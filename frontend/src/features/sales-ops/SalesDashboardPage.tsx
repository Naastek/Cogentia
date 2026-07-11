import { useEffect, useMemo, useState } from 'react';
import {
  AppShell,
  DataTable,
  DatePicker,
  EmptyState,
  ErrorState,
  InfoTooltip,
  KpiCard,
  LoadingSkeleton,
  MoneyText,
  NoPermissionState,
  PageHeader,
  Select,
  StatusBadge,
  Tabs
} from '@ds';
import type { Column } from '@ds/components';
import { usePermission } from '@lib/permission';
import { apiGet } from '../../api/client';
import { appNavCenters } from '../../app/routes';
import './SalesDashboardPage.css';

type PeriodGranularity = 'month' | 'week';
type OrdersTab = 'details' | 'orders';

interface SalesDashboardFilters {
  owner: string;
  platform: string;
  period: PeriodGranularity;
  periodKey: string;
  keyword: string;
}

interface SalesSummaryRow extends Record<string, unknown> {
  id?: string;
  periodKey: string;
  ownerUser: string;
  platform: string;
  channel?: string;
  shop?: string;
  salesUnitCode: string;
  productId?: string;
  salesAmount: number;
  orderCount: number;
  refundAmount: number;
  returnQuantity?: number;
}

interface SalesOrderRow extends Record<string, unknown> {
  id: string;
  orderNo: string;
  platform: string;
  channel: string;
  shop: string;
  salesUnitCode: string;
  ownerUser: string;
  settlementMonth: string;
  orderDate: string;
  status: string;
  source: string;
  amount: number;
  quantity: number;
  refundAmount: number;
  returnQuantity: number;
  returned?: boolean;
}

interface SalesRefundSummary {
  refundAmount: number;
  returnQuantity: number;
  orderRefundAmount: number;
  correctionRefundAmount: number;
}

interface SalesRefundRow extends Record<string, unknown> {
  id: string;
  source: string;
  orderNo: string;
  ownerUser: string;
  platform: string;
  shop: string;
  settlementMonth: string;
  refundAmount: number;
  returnQuantity: number;
  reason: string;
  status?: string;
}

interface PagedSalesOrders {
  rows: SalesOrderRow[];
  total: number;
  page: number;
  pageSize: number;
}

interface SalesRefundResponse {
  summary: SalesRefundSummary;
  rows: SalesRefundRow[];
}

interface SalesDashboardResource {
  summaryRows: SalesSummaryRow[];
  orders: PagedSalesOrders;
  refunds: SalesRefundResponse;
  summaryLoading: boolean;
  ordersLoading: boolean;
  refundsLoading: boolean;
  summaryLoadedOnce: boolean;
  ordersLoadedOnce: boolean;
  refundsLoadedOnce: boolean;
  error: string | null;
}

const defaultPageSize = 10;
const businessTimeZone = 'Asia/Shanghai';
const platformOptions = ['抖音', '天猫', '淘宝', '拼多多', '京东', '小红书', '微信视频号', '手工渠道'];

const emptyRefundSummary: SalesRefundSummary = {
  refundAmount: 0,
  returnQuantity: 0,
  orderRefundAmount: 0,
  correctionRefundAmount: 0
};

function emptyOrders(page = 1): PagedSalesOrders {
  return {
    rows: [],
    total: 0,
    page,
    pageSize: defaultPageSize
  };
}

function emptyRefunds(): SalesRefundResponse {
  return {
    summary: emptyRefundSummary,
    rows: []
  };
}

const emptyResource: SalesDashboardResource = {
  summaryRows: [],
  orders: emptyOrders(),
  refunds: emptyRefunds(),
  summaryLoading: true,
  ordersLoading: true,
  refundsLoading: true,
  summaryLoadedOnce: false,
  ordersLoadedOnce: false,
  refundsLoadedOnce: false,
  error: null
};

function noop() {
  return undefined;
}

function businessDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone: businessTimeZone,
    year: 'numeric'
  }).formatToParts(date);
  const valueFor = (type: 'year' | 'month' | 'day') => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    day: valueFor('day'),
    month: valueFor('month'),
    year: valueFor('year')
  };
}

function currentPeriodKey(period: PeriodGranularity) {
  const parts = businessDateParts(new Date());
  if (period === 'week') {
    const weekDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
    const day = weekDate.getUTCDay() || 7;
    weekDate.setUTCDate(weekDate.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(weekDate.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((weekDate.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
    return `${weekDate.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
  }
  return `${parts.year}-${String(parts.month).padStart(2, '0')}`;
}

function initialFilters(): SalesDashboardFilters {
  const params = new URLSearchParams(window.location.search);
  const period = params.get('period') === 'week' ? 'week' : 'month';
  return {
    owner: params.get('owner') ?? '',
    platform: params.get('platform') ?? '',
    period,
    periodKey: params.get('periodKey') ?? params.get('month') ?? currentPeriodKey(period),
    keyword: params.get('keyword') ?? ''
  };
}

function queryState() {
  return new URLSearchParams(window.location.search).get('state');
}

function numberValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function textValue(value: unknown, fallback = '未填写') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function rowId(row: SalesSummaryRow, index: number) {
  if (row.id) {
    return row.id;
  }
  return [row.periodKey, row.ownerUser, row.platform, row.salesUnitCode, row.productId, row.shop, row.channel, index]
    .map((value) => encodeURIComponent(String(value ?? '')))
    .join('|');
}

function buildQuery(filters: SalesDashboardFilters, extra: Record<string, string | number | undefined> = {}) {
  const params = new URLSearchParams();
  params.set('period', filters.period);
  if (filters.periodKey.trim()) {
    params.set('periodKey', filters.periodKey.trim());
    if (filters.period === 'month') {
      params.set('month', filters.periodKey.trim());
    }
  }
  if (filters.owner.trim()) {
    params.set('owner', filters.owner.trim());
  }
  if (filters.platform.trim()) {
    params.set('platform', filters.platform.trim());
  }
  if (filters.keyword.trim()) {
    params.set('keyword', filters.keyword.trim());
  }
  Object.entries(extra).forEach(([key, value]) => {
    if (value !== undefined && value !== '') {
      params.set(key, String(value));
    }
  });
  const query = params.toString();
  return query ? `?${query}` : '';
}

async function listSalesDashboardSummary(filters: SalesDashboardFilters) {
  const response = await apiGet<SalesSummaryRow[]>(`/sales-dashboard/summary${buildQuery(filters)}`);
  return response.data;
}

async function listSalesOrders(filters: SalesDashboardFilters, page: number, pageSize: number): Promise<PagedSalesOrders> {
  const response = await apiGet<SalesOrderRow[]>(`/sales-orders${buildQuery(filters, { page, pageSize })}`);
  return {
    rows: response.data,
    total: response.meta?.total ?? response.data.length,
    page: response.meta?.page ?? page,
    pageSize: response.meta?.pageSize ?? pageSize
  };
}

async function listSalesRefunds(filters: SalesDashboardFilters): Promise<SalesRefundResponse> {
  const response = await apiGet<SalesRefundResponse>(`/sales-refunds${buildQuery(filters)}`);
  return {
    summary: {
      ...emptyRefundSummary,
      ...(response.data.summary ?? {})
    },
    rows: response.data.rows ?? []
  };
}

function SalesDashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AppShell
      activeCenter="sales"
      activePage="sales-dashboard"
      navModel={appNavCenters}
    >
      {children}
    </AppShell>
  );
}

function SectionHeader({
  title,
  description,
  action
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="sales-dashboard__section-header">
      <div className="sales-dashboard__section-title">
        <div className="ds-heading-with-help">
          <h2>{title}</h2>
          {description ? <InfoTooltip content={description} label={`${title}说明`} /> : null}
        </div>
        {description ? <p>{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

function SummaryKpis({ summaryRows, refundSummary }: { summaryRows: SalesSummaryRow[]; refundSummary: SalesRefundSummary }) {
  const salesAmount = summaryRows.reduce((sum, row) => sum + numberValue(row.salesAmount), 0);
  const orderCount = summaryRows.reduce((sum, row) => sum + numberValue(row.orderCount), 0);
  const refundAmount = refundSummary.refundAmount;
  const returnQuantity = refundSummary.returnQuantity;

  return (
    <div className="sales-dashboard__kpis">
      <KpiCard format="money" title="销售额" value={salesAmount} />
      <KpiCard format="quantity" title="订单数" unit="单" value={orderCount} />
      <KpiCard format="money" status={refundAmount > 0 ? 'warning' : 'normal'} title="退款金额" value={refundAmount} />
      <KpiCard format="quantity" status={returnQuantity > 0 ? 'warning' : 'normal'} title="退货件数" unit="件" value={returnQuantity} />
    </div>
  );
}

function SalesSummaryTable({ rows, loading }: { rows: SalesSummaryRow[]; loading: boolean }) {
  const columns: Column<SalesSummaryRow>[] = [
    {
      key: 'salesUnitCode',
      title: '产品 / 销售单元',
      width: 220,
      render: (row) => (
        <span className="sales-dashboard__unit-cell">
          <strong>{textValue(row.salesUnitCode, '未关联销售单元')}</strong>
          <span>{textValue(row.productId ?? row.shop ?? row.channel, '未关联产品')}</span>
        </span>
      )
    },
    { key: 'periodKey', title: '周期', width: 112 },
    { key: 'platform', title: '平台', width: 112 },
    { key: 'ownerUser', title: '负责人', width: 168 },
    { key: 'salesAmount', title: '销售额', type: 'money', width: 132 },
    { key: 'orderCount', title: '订单数', type: 'quantity', width: 104 },
    { key: 'refundAmount', title: '退款金额', type: 'money', width: 132 }
  ];

  return (
    <DataTable
      columns={columns}
      density="compact"
      emptyState={{ title: '暂无销售汇总', description: '调整负责人、平台或周期后可查看其他销售单元。' }}
      loading={loading}
      preferenceKey="sales-dashboard.summary"
      rowKey="id"
      rowStatus={(row) => (numberValue(row.refundAmount) > 0 ? 'warning' : 'active')}
      rows={rows.map((row, index) => ({ ...row, id: rowId(row, index) }))}
    />
  );
}

function SummarySide({ rows }: { rows: SalesSummaryRow[] }) {
  const topRow = [...rows].sort((left, right) => numberValue(right.salesAmount) - numberValue(left.salesAmount))[0];
  const platformCount = new Set(rows.map((row) => row.platform).filter(Boolean)).size;
  const unitCount = new Set(rows.map((row) => row.salesUnitCode).filter(Boolean)).size;

  return (
    <aside className="sales-dashboard__summary-side" aria-label="销售汇总概览">
      <div className="sales-dashboard__metric">
        <span className="sales-dashboard__metric-label">覆盖平台</span>
        <strong>{platformCount}</strong>
      </div>
      <div className="sales-dashboard__metric">
        <span className="sales-dashboard__metric-label">销售单元</span>
        <strong>{unitCount}</strong>
      </div>
      <div className="sales-dashboard__metric">
        <span className="sales-dashboard__metric-label">最高销售单元</span>
        <strong>{textValue(topRow?.salesUnitCode, '暂无')}</strong>
        {topRow ? <MoneyText abbreviate value={topRow.salesAmount} /> : <span className="ds-value ds-value--empty">—</span>}
      </div>
    </aside>
  );
}

function SourceBadge({ source }: { source: string }) {
  const label = source === 'manual' ? '手工录入' : source === 'import' ? '导入入账' : source === 'correction' ? '校正记录' : '订单记录';
  const status = source === 'correction' ? 'warning' : source === 'import' ? 'success' : 'active';
  return <StatusBadge label={label} status={status} size="sm" />;
}

function SalesStatusBadge({ status }: { status: string }) {
  const semantic = status === '已取消' ? 'danger' : status === '已退款' || status === '已退货' ? 'warning' : 'active';
  return <StatusBadge label={textValue(status, '未知状态')} status={semantic} size="sm" />;
}

function SalesOrderTable({ rows, loading, tab }: { rows: SalesOrderRow[]; loading: boolean; tab: OrdersTab }) {
  const detailColumns: Column<SalesOrderRow>[] = [
    { key: 'orderNo', title: '订单号', width: 148 },
    { key: 'salesUnitCode', title: '销售单元', width: 148 },
    { key: 'platform', title: '平台', width: 96 },
    { key: 'shop', title: '店铺 / 客户', width: 172 },
    { key: 'ownerUser', title: '负责人', width: 168 },
    { key: 'amount', title: '销售额', type: 'money', width: 124 },
    { key: 'quantity', title: '数量', type: 'quantity', width: 96 },
    { key: 'refundAmount', title: '退款', type: 'money', width: 112 },
    { key: 'returnQuantity', title: '退货数', type: 'quantity', width: 96 },
    { key: 'status', title: '状态', width: 112, render: (row) => <SalesStatusBadge status={row.status} /> }
  ];
  const orderColumns: Column<SalesOrderRow>[] = [
    { key: 'orderDate', title: '订单日期', type: 'date', width: 116 },
    { key: 'orderNo', title: '订单号', width: 148 },
    { key: 'source', title: '来源', width: 116, render: (row) => <SourceBadge source={row.source} /> },
    { key: 'platform', title: '平台', width: 96 },
    { key: 'shop', title: '店铺 / 客户', width: 172 },
    { key: 'settlementMonth', title: '结算月份', width: 112 },
    { key: 'amount', title: '订单金额', type: 'money', width: 124 },
    { key: 'refundAmount', title: '退款金额', type: 'money', width: 124 },
    { key: 'status', title: '状态', width: 112, render: (row) => <SalesStatusBadge status={row.status} /> }
  ];

  return (
    <DataTable
      columns={tab === 'details' ? detailColumns : orderColumns}
      density="compact"
      emptyState={{ title: tab === 'details' ? '暂无销售明细' : '暂无销售订单', description: '当前筛选条件下没有订单流水。' }}
      key={tab}
      loading={loading}
      preferenceKey={`sales-dashboard.orders.${tab}`}
      quickSearch
      rowKey="id"
      rowStatus={(row) => (row.status === '已退款' || row.status === '已退货' ? 'warning' : row.status === '已取消' ? 'danger' : 'active')}
      rows={rows}
    />
  );
}

function RefundModule({ refunds, loading }: { refunds: SalesRefundResponse; loading: boolean }) {
  const columns: Column<SalesRefundRow>[] = [
    { key: 'source', title: '来源', width: 116, render: (row) => <SourceBadge source={row.source} /> },
    { key: 'orderNo', title: '订单号', width: 148 },
    { key: 'platform', title: '平台', width: 96 },
    { key: 'shop', title: '店铺 / 客户', width: 172 },
    { key: 'reason', title: '原因', width: 180 },
    { key: 'refundAmount', title: '退款金额', type: 'money', width: 124 },
    { key: 'returnQuantity', title: '退货数', type: 'quantity', width: 96 },
    {
      key: 'status',
      title: '状态',
      width: 112,
      render: (row) => (row.status ? <StatusBadge label={row.status} status={row.status} size="sm" /> : <span className="ds-value ds-value--empty">—</span>)
    }
  ];

  return (
    <section className="sales-dashboard__panel">
      <SectionHeader description="退款与退货模块合并订单退款和校正退款，便于销售口径快速核对。" title="退款 / 退货" />
      <div className="sales-dashboard__refund-kpis">
        <KpiCard format="money" status={refunds.summary.refundAmount > 0 ? 'warning' : 'normal'} title="退款总额" value={refunds.summary.refundAmount} />
        <KpiCard format="quantity" status={refunds.summary.returnQuantity > 0 ? 'warning' : 'normal'} title="退货件数" unit="件" value={refunds.summary.returnQuantity} />
        <KpiCard format="money" title="订单退款" value={refunds.summary.orderRefundAmount} />
        <KpiCard format="money" title="校正退款" value={refunds.summary.correctionRefundAmount} />
      </div>
      <DataTable
        columns={columns}
        density="compact"
        emptyState={{ title: '暂无退款退货', description: '当前筛选条件下没有退款、退货或校正记录。' }}
        loading={loading}
        preferenceKey="sales-dashboard.refunds"
        quickSearch
        rowKey="id"
        rowStatus={(row) => (row.source === 'correction' ? 'warning' : 'active')}
        rows={refunds.rows}
      />
    </section>
  );
}

function OrdersPager({
  meta,
  onPageChange
}: {
  meta: Pick<PagedSalesOrders, 'page' | 'pageSize' | 'total'>;
  onPageChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(meta.total / meta.pageSize));
  const page = Math.min(Math.max(1, meta.page), totalPages);
  return (
    <div className="sales-dashboard__pager" aria-label="销售订单分页">
      <span className="ds-value ds-value--muted">
        第 {page} / {totalPages} 页
      </span>
      <span className="ds-value ds-value--muted">共 {meta.total} 条</span>
      <button className="ds-button" disabled={page <= 1} onClick={() => onPageChange(page - 1)} type="button">
        上一页
      </button>
      <button className="ds-button" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} type="button">
        下一页
      </button>
    </div>
  );
}

function FilterPanel({
  filters,
  platforms,
  onChange,
  onRefresh
}: {
  filters: SalesDashboardFilters;
  platforms: string[];
  onChange: (key: keyof SalesDashboardFilters, value: string) => void;
  onRefresh: () => void;
}) {
  return (
    <section className="sales-dashboard__panel sales-dashboard__filters" aria-label="销售看板筛选">
      <label className="sales-dashboard__filter-field">
        <span>负责人</span>
        <input
          aria-label="负责人"
          className="ds-input"
          onChange={(event) => onChange('owner', event.target.value)}
          placeholder="全部负责人"
          value={filters.owner}
        />
      </label>
      <label className="sales-dashboard__filter-field">
        <span>平台</span>
        <Select
          ariaLabel="平台"
          onValueChange={(nextValue) => onChange('platform', nextValue)}
          options={platforms.map((platform) => ({ label: platform, value: platform }))}
          placeholder="全部平台"
          value={filters.platform}
        />
      </label>
      <label className="sales-dashboard__filter-field">
        <span>统计粒度</span>
        <Select
          ariaLabel="统计粒度"
          onValueChange={(nextValue) => onChange('period', nextValue)}
          options={[
            { label: '按月', value: 'month' },
            { label: '按周', value: 'week' }
          ]}
          value={filters.period}
        />
      </label>
      <label className="sales-dashboard__filter-field">
        <span>周期</span>
        {filters.period === 'month' ? (
          <DatePicker ariaLabel="周期" mode="month" onValueChange={(value) => onChange('periodKey', value)} placeholder="2026-06" value={filters.periodKey} />
        ) : (
          <input
            aria-label="周期"
            className="ds-input"
            onChange={(event) => onChange('periodKey', event.target.value)}
            placeholder="2026-W23"
            value={filters.periodKey}
          />
        )}
      </label>
      <label className="sales-dashboard__filter-field">
        <span>关键字</span>
        <input
          aria-label="关键字"
          className="ds-input"
          onChange={(event) => onChange('keyword', event.target.value)}
          placeholder="订单号 / 店铺 / SKU"
          value={filters.keyword}
        />
      </label>
      <button className="ds-button" onClick={onRefresh} type="button">
        刷新
      </button>
    </section>
  );
}

function SalesDashboardStatePage({ state }: { state: string | null }) {
  if (state === 'loading') {
    return (
      <SalesDashboardShell>
        <div className="sales-dashboard">
          <span className="ds-chip">销售看板加载中</span>
          <LoadingSkeleton rows={2} variant="detail" />
          <div className="sales-dashboard__kpis">
            <LoadingSkeleton rows={4} variant="kpi" />
          </div>
          <LoadingSkeleton rows={8} variant="table" />
        </div>
      </SalesDashboardShell>
    );
  }

  if (state === 'error') {
    return (
      <SalesDashboardShell>
        <ErrorState description="销售看板数据加载失败" errorCode="SALES_DASHBOARD_500" onRetry={noop} />
      </SalesDashboardShell>
    );
  }

  if (state === 'empty') {
    return (
      <SalesDashboardShell>
        <EmptyState description="当前筛选下没有销售汇总、订单或退款记录。" title="暂无销售看板数据" />
      </SalesDashboardShell>
    );
  }

  if (state === 'no-permission') {
    return (
      <SalesDashboardShell>
        <NoPermissionState description="当前角色不能进入销售看板" requiredPermission="sales.view" />
      </SalesDashboardShell>
    );
  }

  return null;
}

export function SalesDashboardPage() {
  const previewState = queryState();
  const statePage = SalesDashboardStatePage({ state: previewState });
  const isPreviewState = statePage !== null;
  const canViewPage = usePermission('sales.view');
  const [filters, setFilters] = useState<SalesDashboardFilters>(() => initialFilters());
  const [activeTab, setActiveTab] = useState<OrdersTab>('details');
  const [ordersPage, setOrdersPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [resource, setResource] = useState<SalesDashboardResource>(emptyResource);

  useEffect(() => {
    if (!canViewPage || isPreviewState) {
      return undefined;
    }

    let active = true;
    setResource((current) => ({
      ...current,
      summaryLoading: true,
      refundsLoading: true,
      error: null
    }));
    Promise.all([listSalesDashboardSummary(filters), listSalesRefunds(filters)])
      .then(([summaryRows, refunds]) => {
        if (!active) {
          return;
        }
        setResource((current) => ({
          ...current,
          summaryRows,
          refunds,
          summaryLoading: false,
          refundsLoading: false,
          summaryLoadedOnce: true,
          refundsLoadedOnce: true
        }));
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setResource((current) => ({
          ...current,
          summaryRows: [],
          refunds: emptyRefunds(),
          summaryLoading: false,
          refundsLoading: false,
          summaryLoadedOnce: true,
          refundsLoadedOnce: true,
          error: error instanceof Error ? error.message : '销售看板接口请求失败'
        }));
      });

    return () => {
      active = false;
    };
  }, [canViewPage, filters, isPreviewState, reloadToken]);

  useEffect(() => {
    if (!canViewPage || isPreviewState) {
      return undefined;
    }

    let active = true;
    setResource((current) => ({
      ...current,
      ordersLoading: true,
      error: null
    }));
    listSalesOrders(filters, ordersPage, defaultPageSize)
      .then((orders) => {
        if (!active) {
          return;
        }
        setResource((current) => ({
          ...current,
          orders,
          ordersLoading: false,
          ordersLoadedOnce: true
        }));
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setResource((current) => ({
          ...current,
          orders: emptyOrders(ordersPage),
          ordersLoading: false,
          ordersLoadedOnce: true,
          error: error instanceof Error ? error.message : '销售订单接口请求失败'
        }));
      });

    return () => {
      active = false;
    };
  }, [canViewPage, filters, isPreviewState, ordersPage, reloadToken]);

  const platforms = useMemo(() => {
    const seen = new Set<string>();
    [...platformOptions, ...resource.summaryRows.map((row) => row.platform), ...resource.orders.rows.map((row) => row.platform), ...resource.refunds.rows.map((row) => row.platform)].forEach((platform) => {
      const value = textValue(platform, '');
      if (value) {
        seen.add(value);
      }
    });
    return Array.from(seen);
  }, [resource.orders.rows, resource.refunds.rows, resource.summaryRows]);

  function updateFilter(key: keyof SalesDashboardFilters, value: string) {
    setOrdersPage(1);
    setFilters((current) => {
      if (key === 'period') {
        const period = value === 'week' ? 'week' : 'month';
        return {
          ...current,
          period,
          periodKey: current.period === period ? current.periodKey : currentPeriodKey(period)
        };
      }
      return { ...current, [key]: value };
    });
  }

  if (!canViewPage) {
    return (
      <SalesDashboardShell>
        <NoPermissionState description="当前角色不能进入销售看板" requiredPermission="sales.view" />
      </SalesDashboardShell>
    );
  }

  if (statePage) {
    return statePage;
  }

  const loadingAnyResource = resource.summaryLoading || resource.ordersLoading || resource.refundsLoading;
  const hasLoadedOnce = resource.summaryLoadedOnce && resource.ordersLoadedOnce && resource.refundsLoadedOnce;

  if (!hasLoadedOnce && loadingAnyResource) {
    return (
      <SalesDashboardShell>
        <div className="sales-dashboard">
          <PageHeader description="按负责人、平台、周期查看销售汇总、订单流水与退款退货。" title="销售看板" />
          <LoadingSkeleton rows={2} variant="detail" />
          <div className="sales-dashboard__kpis">
            <LoadingSkeleton rows={4} variant="kpi" />
          </div>
          <LoadingSkeleton rows={8} variant="table" />
        </div>
      </SalesDashboardShell>
    );
  }

  if (!hasLoadedOnce && resource.error && resource.summaryRows.length === 0 && resource.orders.rows.length === 0 && resource.refunds.rows.length === 0) {
    return (
      <SalesDashboardShell>
        <ErrorState description={resource.error} errorCode="SALES_DASHBOARD_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} />
      </SalesDashboardShell>
    );
  }

  return (
    <SalesDashboardShell>
      <div className="sales-dashboard">
        <PageHeader
          description="销售运营口径来自后端第一阶段接口；筛选变更会同步刷新汇总、订单和退款退货。"
          secondaryActions={[{ key: 'refresh', label: '刷新数据', onClick: () => setReloadToken((value) => value + 1) }]}
          title="销售看板"
        />

        <FilterPanel filters={filters} platforms={platforms} onChange={updateFilter} onRefresh={() => setReloadToken((value) => value + 1)} />

        {resource.error ? (
          <ErrorState description={resource.error} errorCode="SALES_DASHBOARD_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} />
        ) : null}

        <SummaryKpis refundSummary={resource.refunds.summary} summaryRows={resource.summaryRows} />

        <section className="sales-dashboard__panel">
          <SectionHeader description="按周期、负责人、平台和销售单元聚合，展示销售额、订单数与退款金额。" title="销售单元汇总" />
          <div className="sales-dashboard__summary-grid">
          <SalesSummaryTable loading={resource.summaryLoading} rows={resource.summaryRows} />
            <SummarySide rows={resource.summaryRows} />
          </div>
        </section>

        <section className="sales-dashboard__panel">
          <SectionHeader
            action={
              <Tabs
                active={activeTab}
                items={[
                  { key: 'details', label: '销售明细', count: resource.orders.total },
                  { key: 'orders', label: '销售订单', count: resource.orders.total }
                ]}
                onChange={(key) => setActiveTab(key === 'orders' ? 'orders' : 'details')}
              />
            }
            description="两个视图复用销售订单接口，但分别突出销售明细口径与订单流水口径。"
            title={activeTab === 'details' ? '销售明细分录' : '销售订单流水'}
          />
          <SalesOrderTable loading={resource.ordersLoading} rows={resource.orders.rows} tab={activeTab} />
          <OrdersPager meta={resource.orders} onPageChange={setOrdersPage} />
        </section>

        <RefundModule loading={resource.refundsLoading} refunds={resource.refunds} />
      </div>
    </SalesDashboardShell>
  );
}
