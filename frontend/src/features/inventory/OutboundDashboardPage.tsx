import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, RefreshCw } from 'lucide-react';
import {
  AppShell,
  DataTable,
  DatePicker,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  KpiCard,
  LoadingState,
  NoPermissionState,
  PageHeader,
  SegmentedControl,
  Select,
  Tabs,
  writePermissionDisabledReason
} from '@ds';
import type { Column } from '@ds';
import type { DateRangePrecision, DateRangeValue } from '@ds';
import { getRuntimePermissions, hasAnyPermission } from '@lib/permission';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import {
  listOutboundDashboardFilters,
  listOutboundDashboardProduct,
  listOutboundDashboardShopSku,
  listOutboundDashboardSku,
  type OutboundDashboardGranularity,
  type OutboundDashboardFilterOption,
  type OutboundDashboardFilters,
  type OutboundImportPreview,
  type OutboundProductRow,
  type OutboundShopSkuRow,
  type OutboundSkuRow
} from '../../api/services/outbound';
import { OutboundImportWorkspace } from './OutboundImportPage';
import './OutboundPages.css';

export type OutboundDashboardKind = 'shop-sku' | 'sku' | 'product';

type DashboardRow = OutboundShopSkuRow | OutboundSkuRow | OutboundProductRow;

type ResourceState = {
  loading: boolean;
  loaded: boolean;
  error: string | null;
  rows: DashboardRow[];
};

type OptionState = {
  warehouses: OutboundDashboardFilterOption[];
  shops: OutboundDashboardFilterOption[];
  products: OutboundDashboardFilterOption[];
};

const defaultResource: ResourceState = {
  loading: true,
  loaded: false,
  error: null,
  rows: []
};

const dashboardTabs = [
  { key: 'product', label: '组成产品销量' },
  { key: 'sku', label: '货品销量' },
  { key: 'shop-sku', label: '店铺 × 货品' }
];

const granularityOptions = [
  { value: 'day', label: '每天' },
  { value: 'week', label: '每周' },
  { value: 'biweek', label: '每两周' },
  { value: 'month', label: '每月' },
  { value: 'quarter', label: '每季度' },
  { value: 'year', label: '每年' }
];

function queryState() {
  return new URLSearchParams(window.location.search).get('state');
}

function currentDateValue(offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function initialFilters(): OutboundDashboardFilters {
  const params = new URLSearchParams(window.location.search);
  const requestedGranularity = params.get('granularity');
  return {
    dateFrom: params.get('dateFrom') ?? currentDateValue(-30),
    dateTo: params.get('dateTo') ?? currentDateValue(0),
    warehouseId: params.get('warehouseId') ?? '',
    shopId: params.get('shopId') ?? '',
    productId: params.get('productId') ?? '',
    granularity: isGranularity(requestedGranularity) && requestedGranularity !== 'total' ? requestedGranularity : 'day'
  };
}

function numberValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function textValue(value: unknown, fallback = '未关联') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function rowId(row: DashboardRow, index: number) {
  const period = row.periodStart ?? 'total';
  if ('shopId' in row) {
    return `${period}-${row.shopId ?? 'shop'}-${row.salesUnitId ?? 'sku'}-${index}`;
  }
  if ('productId' in row) {
    return `${period}-${row.productId}-${index}`;
  }
  return `${period}-${row.salesUnitId ?? 'sku'}-${index}`;
}

function titleForKind(kind: OutboundDashboardKind) {
  if (kind === 'sku') {
    return '各货品销量';
  }
  if (kind === 'product') {
    return '各组成产品销量';
  }
  return '各店铺 × 货品销量';
}

function endpointForKind(kind: OutboundDashboardKind, filters: OutboundDashboardFilters) {
  if (kind === 'sku') {
    return listOutboundDashboardSku(filters);
  }
  if (kind === 'product') {
    return listOutboundDashboardProduct(filters);
  }
  return listOutboundDashboardShopSku(filters);
}

function granularityLabel(granularity: OutboundDashboardGranularity) {
  if (granularity === 'week') return '每周';
  if (granularity === 'biweek') return '每两周';
  if (granularity === 'month') return '每月';
  if (granularity === 'quarter') return '每季度';
  if (granularity === 'year') return '每年';
  if (granularity === 'total') return '所选区间合计';
  return '每天';
}

function periodLabel(row: DashboardRow, granularity: OutboundDashboardGranularity) {
  if (!row.periodStart) {
    return '所选区间';
  }
  if (granularity === 'day') {
    return row.periodStart;
  }
  if (granularity === 'month') {
    return row.periodStart.slice(0, 7);
  }
  if (granularity === 'quarter') {
    return `${row.periodStart.slice(0, 4)} 年第 ${Math.floor(Number(row.periodStart.slice(5, 7)) / 3) + 1} 季度`;
  }
  if (granularity === 'year') {
    return `${row.periodStart.slice(0, 4)} 年`;
  }
  return row.periodEnd && row.periodEnd !== row.periodStart
    ? `${row.periodStart} 至 ${row.periodEnd}`
    : row.periodStart;
}

function columnsForKind(kind: OutboundDashboardKind, granularity: OutboundDashboardGranularity): Array<Column<DashboardRow & { id: string }>> {
  const periodColumn: Array<Column<DashboardRow & { id: string }>> = granularity === 'total'
    ? []
    : [{ key: 'periodStart', title: granularity === 'day' ? '日期' : '统计周期', width: ['day', 'month', 'quarter', 'year'].includes(granularity) ? 120 : 220, render: (row) => periodLabel(row, granularity) }];
  if (kind === 'product') {
    return [
      ...periodColumn,
      { key: 'productCode', title: '组成产品编码', width: 160, render: (row) => textValue((row as OutboundProductRow).productCode) },
      { key: 'productName', title: '组成产品', render: (row) => textValue((row as OutboundProductRow).productName) },
      { key: 'quantity', title: '销量', type: 'quantity', sortable: true, width: 132 }
    ];
  }
  if (kind === 'sku') {
    return [
      ...periodColumn,
      { key: 'salesUnitCode', title: '货品编号', render: (row) => textValue((row as OutboundSkuRow).salesUnitCode), sortable: true },
      { key: 'salesUnitName', title: '货品名称', render: (row) => textValue((row as OutboundSkuRow).salesUnitName) },
      { key: 'quantity', title: '销量', type: 'quantity', sortable: true, width: 132 }
    ];
  }
  return [
    ...periodColumn,
    { key: 'shop', title: '店铺', render: (row) => textValue((row as OutboundShopSkuRow).shop), sortable: true },
    { key: 'salesUnitCode', title: '货品编号', render: (row) => textValue((row as OutboundShopSkuRow).salesUnitCode), sortable: true },
    { key: 'salesUnitName', title: '货品名称', render: (row) => textValue((row as OutboundShopSkuRow).salesUnitName) },
    { key: 'quantity', title: '销量', type: 'quantity', sortable: true, width: 132 }
  ];
}

function isDashboardKind(value: string | null): value is OutboundDashboardKind {
  return value === 'shop-sku' || value === 'sku' || value === 'product';
}

function isGranularity(value: string | null): value is OutboundDashboardGranularity {
  return value === 'total' || value === 'day' || value === 'week' || value === 'biweek' || value === 'month' || value === 'quarter' || value === 'year';
}

function initialKind(): OutboundDashboardKind {
  const tab = new URLSearchParams(window.location.search).get('tab');
  return isDashboardKind(tab) ? tab : 'product';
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
    return (
      <DashboardShell>
        <div className="outbound-page">
          <LoadingState label="正在加载销量数据" description="正在读取已确认的仓库出库记录。" skeleton={{ rows: 8, variant: 'table' }} />
        </div>
      </DashboardShell>
    );
  }
  if (state === 'error') {
    return (
      <DashboardShell>
        <ErrorState description="销量数据加载失败" errorCode="OUTBOUND_DASHBOARD_ERROR" />
      </DashboardShell>
    );
  }
  if (state === 'empty') {
    return (
      <DashboardShell>
        <EmptyState description="当前筛选条件下没有已确认的仓库出库记录。" title="暂无销量数据" />
      </DashboardShell>
    );
  }
  return null;
}

function FilterPanel({
  filters,
  onChange,
  onGranularityChange,
  onRangeChange,
  options
}: {
  filters: OutboundDashboardFilters;
  onChange: (key: keyof OutboundDashboardFilters, value: string) => void;
  onGranularityChange: (value: string) => void;
  onRangeChange: (value: DateRangeValue) => void;
  options: OptionState;
}) {
  const precision: DateRangePrecision = filters.granularity === 'biweek'
    || filters.granularity === 'month'
    || filters.granularity === 'quarter'
    || filters.granularity === 'year'
    ? filters.granularity
    : 'week';
  return (
    <div className="outbound-page__filters" aria-label="销量数据筛选">
      <label className="outbound-page__field outbound-page__field--date-range">
        <span>统计日期</span>
        <DatePicker
          ariaLabel="统计日期"
          autoCompleteWeek
          mode="range"
          onPrecisionChange={onGranularityChange}
          onValueChange={onRangeChange}
          precision={precision}
          precisionSelection
          value={{ from: filters.dateFrom ?? '', to: filters.dateTo ?? '' }}
        />
      </label>
      <label className="outbound-page__field">
        <span>仓库</span>
        <Select
          ariaLabel="仓库"
          onValueChange={(value) => onChange('warehouseId', value)}
          options={options.warehouses.map((warehouse) => ({ label: warehouse.name, value: warehouse.id }))}
          placeholder="全部仓库"
          value={filters.warehouseId ?? ''}
        />
      </label>
      <label className="outbound-page__field">
        <span>店铺</span>
        <Select
          ariaLabel="店铺"
          onValueChange={(value) => onChange('shopId', value)}
          options={options.shops.map((shop) => ({ label: shop.name, value: shop.id }))}
          placeholder="全部店铺"
          value={filters.shopId ?? ''}
        />
      </label>
      <label className="outbound-page__field">
        <span>产品</span>
        <Select
          ariaLabel="产品"
          onValueChange={(value) => onChange('productId', value)}
          options={options.products.map((product) => ({ label: product.name, value: product.id }))}
          placeholder="全部产品"
          value={filters.productId ?? ''}
        />
      </label>
    </div>
  );
}

export function OutboundDashboardPage({ route }: { route?: RouteDefinition }) {
  const [activeKind, setActiveKind] = useState<OutboundDashboardKind>(() => initialKind());
  const statePage = StatePage({ state: queryState() });
  const canView = hasAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view']);
  const canImport = hasAnyPermission(['outbound.import', 'inventory.manage', 'salesData.import']);
  const initialParams = new URLSearchParams(window.location.search);
  const [importBatchId, setImportBatchId] = useState(() => initialParams.get('batchId')?.trim() ?? '');
  const [importOpen, setImportOpen] = useState(() => initialParams.get('import') === '1' || Boolean(initialParams.get('batchId')));
  const [importSession, setImportSession] = useState(0);
  const [filters, setFilters] = useState<OutboundDashboardFilters>(() => initialFilters());
  const [resource, setResource] = useState<ResourceState>(defaultResource);
  const [options, setOptions] = useState<OptionState>({ warehouses: [], shops: [], products: [] });
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const refreshOperation = useRef<ReturnType<typeof beginAppOperation> | null>(null);

  useEffect(() => {
    if (!canView || statePage) {
      return undefined;
    }
    let active = true;
    setOptionsLoading(true);
    setOptionsError(null);
    listOutboundDashboardFilters()
      .then((response) => {
        if (active) {
          setOptions(response.data);
        }
      })
      .catch((error) => {
        if (active) {
          setOptions({ warehouses: [], shops: [], products: [] });
          const message = '筛选条件加载失败，仍可按日期查看全部数据。';
          setOptionsError(message);
          notifyApiError(error, message, { dedupeKey: 'outbound-dashboard-filter-options' });
        }
      })
      .finally(() => {
        if (active) {
          setOptionsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [canView, statePage]);

  useEffect(() => {
    if (!canView || statePage) {
      return undefined;
    }
    let active = true;
    setResource((current) => ({ ...current, loading: true, error: null }));
    endpointForKind(activeKind, filters)
      .then((response) => {
        if (active) {
          setResource({ loading: false, loaded: true, error: null, rows: response.data });
          if (refreshOperation.current) {
            refreshOperation.current.update({ message: '销量数据已刷新。', tone: 'success' });
            refreshOperation.current = null;
          }
        }
      })
      .catch((error: unknown) => {
        if (active) {
          const message = '销量数据加载失败，请稍后重试。';
          setResource({ loading: false, loaded: true, error: message, rows: [] });
          if (refreshOperation.current) {
            refreshOperation.current.dismiss();
            refreshOperation.current = null;
          }
          notifyApiError(error, message, { dedupeKey: 'outbound-dashboard-load' });
        }
      });
    return () => {
      active = false;
    };
  }, [activeKind, canView, filters, reloadToken, statePage]);

  function updateFilter(key: keyof OutboundDashboardFilters, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function updateDateRange(value: DateRangeValue) {
    setFilters((current) => ({ ...current, dateFrom: value.from, dateTo: value.to }));
  }

  function changeKind(nextKind: string) {
    if (!isDashboardKind(nextKind) || nextKind === activeKind) {
      return;
    }
    setActiveKind(nextKind);
  }

  function changeGranularity(value: string) {
    if (!isGranularity(value) || value === 'total') {
      return;
    }
    setFilters((current) => ({ ...current, granularity: value }));
  }

  function refreshDashboard() {
    refreshOperation.current?.dismiss();
    refreshOperation.current = beginAppOperation('正在刷新销量数据', { dedupeKey: 'outbound-dashboard-refresh' });
    setReloadToken((value) => value + 1);
  }

  function setImportQuery(open: boolean, batchId = '') {
    const url = new URL(window.location.href);
    if (open) {
      url.searchParams.set('import', '1');
      if (batchId) {
        url.searchParams.set('batchId', batchId);
      }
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
    setActiveKind('product');
    setFilters((current) => ({
      ...current,
      dateFrom: preview.period.start ?? current.dateFrom,
      dateTo: preview.period.end ?? current.dateTo
    }));
    setReloadToken((value) => value + 1);
    closeImport();
  }

  const rows = useMemo(() => resource.rows.map((row, index) => ({ ...row, id: rowId(row, index) })), [resource.rows]);
  const totalQuantity = rows.reduce((sum, row) => sum + numberValue(row.quantity), 0);
  const distinctPrimary = new Set(rows.map((row) => ('productId' in row ? row.productId : row.salesUnitId)).filter(Boolean)).size;
  const distinctShops = new Set(rows.map((row) => ('shopId' in row ? row.shopId : '')).filter(Boolean)).size;
  const distinctPeriods = new Set(rows.map((row) => row.periodStart).filter(Boolean)).size;
  const granularity = filters.granularity ?? 'day';

  if (!canView) {
    return (
      <DashboardShell>
        <NoPermissionState description="当前角色不能查看销量数据" requiredPermission="outbound.view" />
      </DashboardShell>
    );
  }

  if (statePage) {
    return statePage;
  }

  if (!resource.loaded && resource.loading) {
    return (
      <DashboardShell>
        <div className="outbound-page">
          <PageHeader description="按发货日期、仓库、店铺和货品查看已确认的出库销量。" title={route?.title ?? '销量数据'} />
          <LoadingState label="正在加载销量数据" description="正在计算当前筛选条件下的出库销量。" skeleton={{ rows: 8, variant: 'table' }} />
        </div>
      </DashboardShell>
    );
  }

  if (resource.error && rows.length === 0) {
    return (
      <DashboardShell>
        <ErrorState description={resource.error} errorCode="OUTBOUND_DASHBOARD_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} />
      </DashboardShell>
    );
  }

  return (
    <DashboardShell>
      <div className="outbound-page">
        <PageHeader
          description="以已确认的仓库出库记录为准；这里展示销量，销售额、退款和正式净销售请到销售看板查看。"
          primaryAction={{
            key: 'import',
            label: '导入出库数据',
            icon: <FileUp aria-hidden size={16} />,
            disabled: !canImport,
            disabledReason: !canImport ? writePermissionDisabledReason : undefined,
            onClick: openImport
          }}
          secondaryActions={[{ key: 'refresh', label: '刷新数据', icon: <RefreshCw aria-hidden size={16} />, onClick: refreshDashboard }]}
          title={route?.title ?? '销量数据'}
        />
        <Tabs active={activeKind} items={dashboardTabs} onChange={changeKind} />
        <section className="outbound-page__panel outbound-page__analysis-controls" aria-label="统计范围">
          <div className="outbound-page__section-header">
            <div>
              <h2>统计范围</h2>
              <p>可直接选择周、双周、月、季度或年度范围，也可切换到日历自定义日期；聚合口径会与精确范围同步。</p>
            </div>
            <SegmentedControl
              ariaLabel="统计周期"
              className="outbound-page__granularity-control"
              onValueChange={changeGranularity}
              options={granularityOptions}
              value={granularity}
            />
          </div>
          {optionsError ? <FeedbackNotice tone="warning" title="筛选条件暂不可用">{optionsError}</FeedbackNotice> : null}
          {optionsLoading ? <LoadingState label="正在加载筛选条件" description="正在读取仓库、店铺和商品选项。" /> : (
            <FilterPanel
              filters={filters}
              onChange={updateFilter}
              onGranularityChange={changeGranularity}
              onRangeChange={updateDateRange}
              options={options}
            />
          )}
        </section>
        <div className="outbound-page__kpis">
          <KpiCard title="出库销量" value={totalQuantity} format="quantity" unit="件" />
          <KpiCard title={activeKind === 'product' ? '组成产品数' : '货品数'} value={distinctPrimary} format="quantity" />
          <KpiCard title={activeKind === 'shop-sku' ? '店铺数' : '统计周期'} value={activeKind === 'shop-sku' ? distinctShops : distinctPeriods} format="quantity" />
          <KpiCard title="周期记录" value={rows.length} format="quantity" />
        </div>
        <section className="outbound-page__panel">
          <div className="outbound-page__section-header">
            <div>
              <h2>{titleForKind(activeKind)}</h2>
              <p>{granularityLabel(granularity)}聚合，按发货日期归入对应周期。</p>
            </div>
          </div>
          {resource.loading && resource.loaded ? <LoadingState label="正在更新销量数据" description="保留当前筛选条件，正在请求最新聚合结果。" /> : null}
          <DataTable
            columns={columnsForKind(activeKind, granularity)}
            density="compact"
            emptyState={{ title: '暂无销售数据', description: '当前筛选范围内没有已确认的仓库出库记录，可先导入数据或调整日期。' }}
            loading={resource.loading}
            preferenceKey={`outbound-dashboard.${activeKind}.${granularity}`}
            quickSearch
            rowKey="id"
            rows={rows}
            toolbar={{ densityToggle: true }}
          />
        </section>
        <DetailDrawer
          onClose={closeImport}
          open={importOpen}
          subtitle="确认成功后会自动回到货品视图，并刷新导入日期范围。"
          title="导入出库数据"
          width="xl"
        >
          <OutboundImportWorkspace
            embedded
            key={`${importBatchId || 'new'}-${importSession}`}
            onConfirmed={handleImportConfirmed}
            restoreBatchId={importBatchId}
          />
        </DetailDrawer>
      </div>
    </DashboardShell>
  );
}
