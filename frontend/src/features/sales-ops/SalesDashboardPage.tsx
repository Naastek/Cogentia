import { useEffect, useState } from 'react';
import {
  AppShell,
  DataTable,
  DatePicker,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  MoneyText,
  NoPermissionState,
  PageHeader,
  Select,
  StatusBadge
} from '@ds';
import type { Column, DateRangePrecision, DateRangeValue } from '@ds';
import { usePermission } from '@lib/permission';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { appNavCenters } from '../../app/routes';
import {
  getSalesDashboardV2DataQuality,
  getSalesDashboardV2FilterOptions,
  getSalesDashboardV2Summary,
  listSalesDashboardV2Dimensions,
  listSalesDashboardV2Trend,
  type NetSalesDataQuality,
  type NetSalesDimensionRow,
  type NetSalesSummary,
  type NetSalesTrendRow,
  type NetSalesFilterOptions,
  type SalesDashboardDimension,
  type SalesDashboardSort,
  type SalesDashboardV2Filters
} from '../../api/services/salesData';
import './SalesDashboardPage.css';

type DashboardFilters = Required<Pick<SalesDashboardV2Filters,
  'platform' | 'shopId' | 'shopType' | 'sku' | 'combination' | 'warehouse' | 'dateFrom' | 'dateTo'>>;

type DashboardResource = {
  summary: NetSalesSummary;
  trend: NetSalesTrendRow[];
  dimensions: NetSalesDimensionRow[];
  quality: NetSalesDataQuality;
  total: number;
  loading: boolean;
  loaded: boolean;
  error: string | null;
};

const pageSize = 2;
const emptySummary: NetSalesSummary = {
  lineCount: 0,
  grossSalesCents: 0,
  grossQuantity: 0,
  confirmedRefundCents: 0,
  returnedQuantity: 0,
  netSalesCents: 0,
  netQuantity: 0
};
const emptyQuality: NetSalesDataQuality = {
  missingPriceOrders: 0,
  missingPriceSkus: 0,
  blockingOrders: 0,
  fallbackDateOrders: 0,
  excludedGrossQuantity: 0
};
const emptyFilters: DashboardFilters = {
  platform: '',
  shopId: '',
  shopType: '',
  sku: '',
  combination: '',
  warehouse: '',
  dateFrom: '',
  dateTo: ''
};
const emptyResource: DashboardResource = {
  summary: emptySummary,
  trend: [],
  dimensions: [],
  quality: emptyQuality,
  total: 0,
  loading: true,
  loaded: false,
  error: null
};
const emptyFilterOptions: NetSalesFilterOptions = {
  platforms: [], shops: [], salesUnits: [], combinations: [], warehouses: []
};

function SalesDashboardShell({ children }: { children: React.ReactNode }) {
  return <AppShell activeCenter="sales" activePage="sales-dashboard" navModel={appNavCenters}>{children}</AppShell>;
}

function cents(value: number) {
  return value / 100;
}

function queryState() {
  return new URLSearchParams(window.location.search).get('state');
}

function NetSalesKpis({ summary }: { summary: NetSalesSummary }) {
  return (
    <section aria-label="净销售指标" className="sales-dashboard__kpi-stack">
      <div className="sales-dashboard__kpis sales-dashboard__kpis--primary">
        <KpiCard format="money" title="净销售额" value={cents(summary.netSalesCents)} />
        <KpiCard format="quantity" title="净销量" unit="件" value={summary.netQuantity} />
      </div>
      <div className="sales-dashboard__kpis sales-dashboard__kpis--decomposition">
        <KpiCard format="money" title="原销售额" value={cents(summary.grossSalesCents)} />
        <KpiCard format="quantity" title="原始销量" unit="件" value={summary.grossQuantity} />
        <KpiCard format="money" status={summary.confirmedRefundCents > 0 ? 'warning' : 'normal'} title="退款金额" value={cents(summary.confirmedRefundCents)} />
        <KpiCard format="quantity" status={summary.returnedQuantity > 0 ? 'warning' : 'normal'} title="退货数量" unit="件" value={summary.returnedQuantity} />
      </div>
    </section>
  );
}

function DataQuality({ quality }: { quality: NetSalesDataQuality }) {
  return (
    <section className="sales-dashboard__quality" aria-label="数据完整性">
      <article className="sales-dashboard__quality-card sales-dashboard__quality-card--warning">
        <span>待补价订单</span>
        <strong>{quality.missingPriceOrders} 单 / {quality.missingPriceSkus} 个货品</strong>
      </article>
      <article className="sales-dashboard__quality-card sales-dashboard__quality-card--danger">
        <span>阻断异常订单</span>
        <strong>{quality.blockingOrders} 单</strong>
        <small>未计入正式净销量：{quality.excludedGrossQuantity} 件</small>
      </article>
      <article className="sales-dashboard__quality-card">
        <span>日期兜底订单</span>
        <strong>{quality.fallbackDateOrders} 单</strong>
      </article>
    </section>
  );
}

function Filters({ dateDefaultView, datePrecision, filters, loading, onChange, onDateDefaultView, onDatePrecision, onDateRangeChange, options }: {
  dateDefaultView: 'period' | 'exact';
  datePrecision: DateRangePrecision;
  filters: DashboardFilters;
  loading: boolean;
  onChange: (key: keyof DashboardFilters, value: string) => void;
  onDateDefaultView: (value: 'period' | 'exact') => void;
  onDatePrecision: (value: DateRangePrecision) => void;
  onDateRangeChange: (value: DateRangeValue) => void;
  options: NetSalesFilterOptions;
}) {
  const select = (label: string, key: keyof DashboardFilters, placeholder: string, selectOptions: NetSalesFilterOptions['platforms']) => (
    <label className="sales-dashboard__filter-field">
      <span>{label}</span>
      <Select ariaLabel={label} loading={loading} onValueChange={(value) => onChange(key, value)} options={selectOptions} placeholder={placeholder} value={filters[key]} />
    </label>
  );
  const shops = filters.platform ? options.shops.filter((option) => option.platform === filters.platform) : options.shops;
  return (
    <section aria-label="销售看板筛选" className="sales-dashboard__panel sales-dashboard__filters">
      {select('平台', 'platform', '全部平台', options.platforms)}
      {select('店铺', 'shopId', '全部店铺', shops)}
      <label className="sales-dashboard__filter-field">
        <span>店铺类型</span>
        <Select
          ariaLabel="店铺类型"
          onValueChange={(value) => onChange('shopType', value)}
          options={[{ label: '自营店铺', value: 'self_operated' }, { label: '经销商店铺', value: 'dealer' }]}
          placeholder="全部类型"
          value={filters.shopType}
        />
      </label>
      {select('货品', 'sku', '全部货品', options.salesUnits)}
      {select('组合货品', 'combination', '全部组合货品', options.combinations)}
      {select('仓库', 'warehouse', '全部仓库', options.warehouses)}
      <label className="sales-dashboard__filter-field sales-dashboard__filter-field--date-range">
        <span>统计日期</span>
        <DatePicker
          ariaLabel="统计日期"
          defaultView={dateDefaultView}
          mode="range"
          onExactRangeApply={() => onDateDefaultView('exact')}
          onPrecisionChange={(value) => {
            onDateDefaultView('period');
            onDatePrecision(value);
          }}
          onValueChange={onDateRangeChange}
          precision={datePrecision}
          precisionOptions={['month', 'quarter', 'halfyear', 'year']}
          precisionSelection
          value={{ from: filters.dateFrom, to: filters.dateTo }}
        />
      </label>
    </section>
  );
}

function DimensionControls({
  dimension,
  sortBy,
  sortDirection,
  onDimension,
  onSortBy,
  onSortDirection
}: {
  dimension: SalesDashboardDimension;
  sortBy: SalesDashboardSort;
  sortDirection: 'asc' | 'desc';
  onDimension: (value: SalesDashboardDimension) => void;
  onSortBy: (value: SalesDashboardSort) => void;
  onSortDirection: (value: 'asc' | 'desc') => void;
}) {
  return (
    <div className="sales-dashboard__dimension-controls">
      <Select ariaLabel="分析维度" onValueChange={(value) => onDimension(value as SalesDashboardDimension)} options={[
        { label: '平台', value: 'platform' }, { label: '店铺', value: 'shop' }, { label: '店铺类型', value: 'shopType' },
        { label: '货品', value: 'sku' }, { label: '组合货品', value: 'combination' }, { label: '仓库', value: 'warehouse' }
      ]} value={dimension} />
      <Select ariaLabel="排序指标" onValueChange={(value) => onSortBy(value as SalesDashboardSort)} options={[
        { label: '净销售额', value: 'netSalesCents' }, { label: '净销量', value: 'netQuantity' },
        { label: '原销售额', value: 'grossSalesCents' }, { label: '原始销量', value: 'grossQuantity' }
      ]} value={sortBy} />
      <Select ariaLabel="排序方向" onValueChange={(value) => onSortDirection(value === 'asc' ? 'asc' : 'desc')} options={[
        { label: '降序', value: 'desc' }, { label: '升序', value: 'asc' }
      ]} value={sortDirection} />
    </div>
  );
}

function DimensionTable({ rows, loading }: { rows: NetSalesDimensionRow[]; loading: boolean }) {
  const columns: Column<NetSalesDimensionRow>[] = [
    { key: 'label', title: '维度项', width: 220, render: (row) => <span className="sales-dashboard__dimension-label"><strong>{row.label}</strong>{row.combination ? <StatusBadge label="组合货品" status="active" size="sm" /> : null}</span> },
    { key: 'grossSalesCents', title: '原销售额', width: 124, render: (row) => <MoneyText value={cents(row.grossSalesCents)} /> },
    { key: 'grossQuantity', title: '原始销量', type: 'quantity', width: 104 },
    { key: 'confirmedRefundCents', title: '退款金额', width: 124, render: (row) => <MoneyText value={cents(row.confirmedRefundCents)} /> },
    { key: 'returnedQuantity', title: '退货数量', type: 'quantity', width: 104 },
    { key: 'netSalesCents', title: '净销售额', width: 124, render: (row) => <MoneyText value={cents(row.netSalesCents)} /> },
    { key: 'netQuantity', title: '净销量', type: 'quantity', width: 96 },
    {
      key: 'unitPriceCents', title: '组合销售价格', width: 140,
      render: (row) => row.unitPriceMasked
        ? <span className="sales-dashboard__masked-price">价格权限受限</span>
        : row.unitPriceCents === null || row.unitPriceCents === undefined
          ? <span className="ds-value ds-value--empty">—</span>
          : <MoneyText value={cents(row.unitPriceCents)} />
    }
  ];
  return <DataTable columns={columns} density="compact" emptyState={{ title: '暂无维度数据', description: '调整筛选条件后再试。' }} loading={loading} preferenceKey="sales-dashboard.v2.dimensions" rowKey="key" rows={rows} />;
}

function TrendTable({ rows }: { rows: NetSalesTrendRow[] }) {
  const columns: Column<NetSalesTrendRow>[] = [
    { key: 'period', title: '日期', type: 'date', width: 120 },
    { key: 'grossSalesCents', title: '原销售额', width: 124, render: (row) => <MoneyText value={cents(row.grossSalesCents)} /> },
    { key: 'confirmedRefundCents', title: '退款金额', width: 124, render: (row) => <MoneyText value={cents(row.confirmedRefundCents)} /> },
    { key: 'netSalesCents', title: '净销售额', width: 124, render: (row) => <MoneyText value={cents(row.netSalesCents)} /> },
    { key: 'grossQuantity', title: '原始销量', type: 'quantity', width: 104 },
    { key: 'returnedQuantity', title: '退货数量', type: 'quantity', width: 104 },
    { key: 'netQuantity', title: '净销量', type: 'quantity', width: 96 }
  ];
  return <DataTable columns={columns} density="compact" emptyState={{ title: '暂无趋势数据' }} preferenceKey="sales-dashboard.v2.trend" rowKey="period" rows={rows} />;
}

export function SalesDashboardPage() {
  const canView = usePermission('sales.view');
  const previewState = queryState();
  const [filters, setFilters] = useState<DashboardFilters>(emptyFilters);
  const [dimension, setDimension] = useState<SalesDashboardDimension>('platform');
  const [sortBy, setSortBy] = useState<SalesDashboardSort>('netSalesCents');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [resource, setResource] = useState<DashboardResource>(emptyResource);
  const [filterOptions, setFilterOptions] = useState<NetSalesFilterOptions>(emptyFilterOptions);
  const [filterOptionsLoading, setFilterOptionsLoading] = useState(true);
  const [datePrecision, setDatePrecision] = useState<DateRangePrecision>('month');
  const [dateDefaultView, setDateDefaultView] = useState<'period' | 'exact'>('period');

  useEffect(() => {
    if (!canView || previewState) return undefined;
    let active = true;
    setFilterOptionsLoading(true);
    getSalesDashboardV2FilterOptions()
      .then((response) => { if (active) setFilterOptions({ ...emptyFilterOptions, ...response.data }); })
      .catch(() => { if (active) setFilterOptions(emptyFilterOptions); })
      .finally(() => { if (active) setFilterOptionsLoading(false); });
    return () => { active = false; };
  }, [canView, previewState, reloadToken]);

  useEffect(() => {
    if (!canView || previewState) return undefined;
    let active = true;
    setResource((current) => ({ ...current, loading: true, error: null }));
    Promise.all([
      getSalesDashboardV2Summary(filters),
      listSalesDashboardV2Trend(filters),
      listSalesDashboardV2Dimensions({ ...filters, dimension, sortBy, sortDirection, page, pageSize }),
      getSalesDashboardV2DataQuality(filters)
    ]).then(([summary, trend, dimensions, quality]) => {
      if (!active) return;
      setResource({
        summary: summary.data,
        trend: trend.data,
        dimensions: dimensions.data,
        quality: quality.data,
        total: dimensions.meta?.total ?? dimensions.data.length,
        loading: false,
        loaded: true,
        error: null
      });
    }).catch((error: unknown) => {
      if (!active) return;
      setResource({ ...emptyResource, loading: false, loaded: true, error: getApiErrorMessage(error, '销售看板加载失败，请稍后重试。') });
    });
    return () => { active = false; };
  }, [canView, dimension, filters, page, previewState, reloadToken, sortBy, sortDirection]);

  if (!canView) return <SalesDashboardShell><NoPermissionState description="当前角色不能进入销售看板" requiredPermission="sales.view" /></SalesDashboardShell>;
  if (previewState === 'loading') return <SalesDashboardShell><LoadingState label="正在加载销售看板" skeleton={{ rows: 8, variant: 'table' }} /></SalesDashboardShell>;
  if (previewState === 'error') return <SalesDashboardShell><ErrorState description="销售看板数据加载失败" errorCode="SALES_DASHBOARD_V2_PREVIEW" onRetry={() => undefined} /></SalesDashboardShell>;
  if (previewState === 'empty') return <SalesDashboardShell><EmptyState description="当前筛选下没有正式销售数据。" title="暂无销售看板数据" /></SalesDashboardShell>;

  function updateFilter(key: keyof DashboardFilters, value: string) {
    setPage(1);
    setFilters((current) => ({ ...current, [key]: value, ...(key === 'platform' ? { shopId: '' } : {}) }));
  }

  function updateDateRange(value: DateRangeValue) {
    setPage(1);
    setFilters((current) => ({ ...current, dateFrom: value.from, dateTo: value.to }));
  }

  const totalPages = Math.max(1, Math.ceil(resource.total / pageSize));
  return (
    <SalesDashboardShell>
      <div className="sales-dashboard">
        <PageHeader
          description="仅统计活动入账版本与已确认退款；阻断异常不会混入正式净销售指标。"
          secondaryActions={[{ key: 'refresh', label: '刷新数据', onClick: () => setReloadToken((value) => value + 1) }]}
          title="销售看板"
        />
        <Filters
          dateDefaultView={dateDefaultView}
          datePrecision={datePrecision}
          filters={filters}
          loading={filterOptionsLoading}
          onChange={updateFilter}
          onDateDefaultView={setDateDefaultView}
          onDatePrecision={setDatePrecision}
          onDateRangeChange={updateDateRange}
          options={filterOptions}
        />
        {!resource.loaded && resource.loading ? <LoadingState label="正在加载销售看板数据" skeleton={{ rows: 4, variant: 'kpi' }} /> : null}
        {resource.error ? <ErrorState description={resource.error} errorCode="SALES_DASHBOARD_V2_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} /> : null}
        {resource.loaded && !resource.error ? (
          <>
            <NetSalesKpis summary={resource.summary} />
            <DataQuality quality={resource.quality} />
            <section className="sales-dashboard__panel">
              <div className="sales-dashboard__section-header">
                <div><h2>经营维度</h2><p>按所选条件展示经营结果；组合货品保留自身销售价格。</p></div>
                <DimensionControls
                  dimension={dimension}
                  onDimension={(value) => { setPage(1); setDimension(value); }}
                  onSortBy={(value) => { setPage(1); setSortBy(value); }}
                  onSortDirection={(value) => { setPage(1); setSortDirection(value); }}
                  sortBy={sortBy}
                  sortDirection={sortDirection}
                />
              </div>
              <DimensionTable loading={resource.loading} rows={resource.dimensions} />
              <div aria-label="销售维度分页" className="sales-dashboard__pager">
                <span>第 {page} / {totalPages} 页 · 共 {resource.total} 项</span>
                <button className="ds-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} type="button">上一页</button>
                <button className="ds-button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)} type="button">下一页</button>
              </div>
            </section>
            <section className="sales-dashboard__panel">
              <div className="sales-dashboard__section-header"><div><h2>净销售趋势</h2><p>按业务日期展示原始、退款/退货与净值分解。</p></div></div>
              <TrendTable rows={resource.trend} />
            </section>
          </>
        ) : null}
      </div>
    </SalesDashboardShell>
  );
}
