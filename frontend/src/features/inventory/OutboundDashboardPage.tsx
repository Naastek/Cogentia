import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AppShell, DataTable, EmptyState, ErrorState, KpiCard, LoadingSkeleton, NoPermissionState, PageHeader, Select, Tabs } from '@ds';
import type { Column } from '@ds/components';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import {
  listOutboundDashboardFilters,
  listOutboundDashboardProduct,
  listOutboundDashboardShopSku,
  listOutboundDashboardSku,
  type OutboundDashboardFilterOption,
  type OutboundDashboardFilters,
  type OutboundProductRow,
  type OutboundShopSkuRow,
  type OutboundSkuRow
} from '../../api/services/outbound';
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
  { key: 'shop-sku', label: '店铺 x SKU' },
  { key: 'sku', label: 'SKU 销量' },
  { key: 'product', label: '产品出库' }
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
  return {
    dateFrom: params.get('dateFrom') ?? currentDateValue(-30),
    dateTo: params.get('dateTo') ?? currentDateValue(0),
    warehouseId: params.get('warehouseId') ?? '',
    shopId: params.get('shopId') ?? '',
    productId: params.get('productId') ?? ''
  };
}

function numberValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function textValue(value: unknown, fallback = '未关联') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function rowId(row: DashboardRow, index: number) {
  if ('shopId' in row) {
    return `${row.shopId ?? 'shop'}-${row.salesUnitId ?? 'sku'}-${index}`;
  }
  if ('productId' in row) {
    return `${row.productId}-${index}`;
  }
  return `${row.salesUnitId ?? 'sku'}-${index}`;
}

function titleForKind(kind: OutboundDashboardKind) {
  if (kind === 'sku') {
    return 'SKU 销量';
  }
  if (kind === 'product') {
    return '产品出库数量';
  }
  return '店铺 x SKU 销量';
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

function columnsForKind(kind: OutboundDashboardKind): Array<Column<DashboardRow & { id: string }>> {
  if (kind === 'product') {
    return [
      { key: 'productCode', title: '产品编码', width: 160, render: (row) => textValue((row as OutboundProductRow).productCode) },
      { key: 'productName', title: '产品', render: (row) => textValue((row as OutboundProductRow).productName) },
      { key: 'quantity', title: '出库数量', type: 'quantity', sortable: true, width: 132 }
    ];
  }
  if (kind === 'sku') {
    return [
      { key: 'salesUnitCode', title: 'SKU', render: (row) => textValue((row as OutboundSkuRow).salesUnitCode), sortable: true },
      { key: 'salesUnitName', title: '销售单元', render: (row) => textValue((row as OutboundSkuRow).salesUnitName) },
      { key: 'quantity', title: '出库数量', type: 'quantity', sortable: true, width: 132 }
    ];
  }
  return [
    { key: 'shop', title: '店铺', render: (row) => textValue((row as OutboundShopSkuRow).shop), sortable: true },
    { key: 'salesUnitCode', title: 'SKU', render: (row) => textValue((row as OutboundShopSkuRow).salesUnitCode), sortable: true },
    { key: 'salesUnitName', title: '销售单元', render: (row) => textValue((row as OutboundShopSkuRow).salesUnitName) },
    { key: 'quantity', title: '出库数量', type: 'quantity', sortable: true, width: 132 }
  ];
}

function pathForKind(kind: OutboundDashboardKind) {
  if (kind === 'sku') {
    return '/inventory/outbound/sku';
  }
  if (kind === 'product') {
    return '/inventory/outbound/product';
  }
  return '/inventory/outbound/shop-sku';
}

function DashboardShell({ activeKind, children }: { activeKind: OutboundDashboardKind; children: React.ReactNode }) {
  return (
    <AppShell activeCenter="inventory" activePage={`outbound-dashboard-${activeKind}`} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      {children}
    </AppShell>
  );
}

function StatePage({ kind, state }: { kind: OutboundDashboardKind; state: string | null }) {
  if (state === 'loading') {
    return (
      <DashboardShell activeKind={kind}>
        <div className="outbound-page">
          <span className="ds-chip">出库看板加载中</span>
          <LoadingSkeleton rows={2} variant="detail" />
          <LoadingSkeleton rows={8} variant="table" />
        </div>
      </DashboardShell>
    );
  }
  if (state === 'error') {
    return (
      <DashboardShell activeKind={kind}>
        <ErrorState description="出库看板数据加载失败" errorCode="OUTBOUND_DASHBOARD_ERROR" />
      </DashboardShell>
    );
  }
  if (state === 'empty') {
    return (
      <DashboardShell activeKind={kind}>
        <EmptyState description="当前筛选条件下没有出库销量记录。" title="暂无出库看板数据" />
      </DashboardShell>
    );
  }
  return null;
}

function FilterPanel({
  filters,
  onChange,
  onRefresh,
  options
}: {
  filters: OutboundDashboardFilters;
  onChange: (key: keyof OutboundDashboardFilters, value: string) => void;
  onRefresh: () => void;
  options: OptionState;
}) {
  return (
    <section className="outbound-page__panel outbound-page__filters" aria-label="出库看板筛选">
      <label className="outbound-page__field">
        <span>发货开始</span>
        <input aria-label="发货开始" className="ds-input" onChange={(event) => onChange('dateFrom', event.target.value)} type="date" value={filters.dateFrom ?? ''} />
      </label>
      <label className="outbound-page__field">
        <span>发货结束</span>
        <input aria-label="发货结束" className="ds-input" onChange={(event) => onChange('dateTo', event.target.value)} type="date" value={filters.dateTo ?? ''} />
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
      <button className="ds-button" onClick={onRefresh} type="button">
        <RefreshCw aria-hidden size={16} />
        刷新
      </button>
    </section>
  );
}

export function OutboundDashboardPage({ kind, route }: { kind: OutboundDashboardKind; route?: RouteDefinition }) {
  const statePage = StatePage({ kind, state: queryState() });
  const canView = usePermission('inventory.view');
  const [filters, setFilters] = useState<OutboundDashboardFilters>(() => initialFilters());
  const [resource, setResource] = useState<ResourceState>(defaultResource);
  const [options, setOptions] = useState<OptionState>({ warehouses: [], shops: [], products: [] });
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!canView || statePage) {
      return undefined;
    }
    let active = true;
    listOutboundDashboardFilters()
      .then((response) => {
        if (active) {
          setOptions(response.data);
        }
      })
      .catch(() => {
        if (active) {
          setOptions({ warehouses: [], shops: [], products: [] });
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
    endpointForKind(kind, filters)
      .then((response) => {
        if (active) {
          setResource({ loading: false, loaded: true, error: null, rows: response.data });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setResource({ loading: false, loaded: true, error: error instanceof Error ? error.message : '出库看板接口请求失败', rows: [] });
        }
      });
    return () => {
      active = false;
    };
  }, [canView, filters, kind, reloadToken, statePage]);

  function updateFilter(key: keyof OutboundDashboardFilters, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function changeKind(nextKind: string) {
    if (nextKind === kind) {
      return;
    }
    window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: pathForKind(nextKind as OutboundDashboardKind) } }));
  }

  const rows = useMemo(() => resource.rows.map((row, index) => ({ ...row, id: rowId(row, index) })), [resource.rows]);
  const totalQuantity = rows.reduce((sum, row) => sum + numberValue(row.quantity), 0);
  const distinctPrimary = new Set(rows.map((row) => ('productId' in row ? row.productId : row.salesUnitId)).filter(Boolean)).size;
  const distinctShops = new Set(rows.map((row) => ('shopId' in row ? row.shopId : '')).filter(Boolean)).size;

  if (!canView) {
    return (
      <DashboardShell activeKind={kind}>
        <NoPermissionState description="当前角色不能进入出库看板" requiredPermission="inventory.view" />
      </DashboardShell>
    );
  }

  if (statePage) {
    return statePage;
  }

  if (!resource.loaded && resource.loading) {
    return (
      <DashboardShell activeKind={kind}>
        <div className="outbound-page">
          <PageHeader description="按发货日期、仓库、店铺和产品查看出库销量。" title={route?.title ?? titleForKind(kind)} />
          <LoadingSkeleton rows={2} variant="detail" />
          <LoadingSkeleton rows={8} variant="table" />
        </div>
      </DashboardShell>
    );
  }

  if (resource.error && rows.length === 0) {
    return (
      <DashboardShell activeKind={kind}>
        <ErrorState description={resource.error} errorCode="OUTBOUND_DASHBOARD_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} />
      </DashboardShell>
    );
  }

  return (
    <DashboardShell activeKind={kind}>
      <div className="outbound-page">
        <PageHeader description="所有数据来自后端出库看板接口，筛选变更会重新请求接口。" title={route?.title ?? titleForKind(kind)} />
        <Tabs active={kind} items={dashboardTabs} onChange={changeKind} />
        <FilterPanel filters={filters} onChange={updateFilter} onRefresh={() => setReloadToken((value) => value + 1)} options={options} />
        <div className="outbound-page__kpis">
          <KpiCard title="出库数量" value={totalQuantity} format="quantity" unit="件" />
          <KpiCard title={kind === 'product' ? '产品数' : 'SKU 数'} value={distinctPrimary} format="quantity" />
          <KpiCard title="店铺数" value={distinctShops} format="quantity" />
          <KpiCard title="记录行" value={rows.length} format="quantity" />
        </div>
        <section className="outbound-page__panel">
          <DataTable
            columns={columnsForKind(kind)}
            density="compact"
            emptyState={{ title: '暂无出库销量', description: '当前筛选条件下后端没有返回记录。' }}
            loading={resource.loading}
            quickSearch
            rowKey="id"
            rows={rows}
            toolbar={{ densityToggle: true }}
          />
        </section>
      </div>
    </DashboardShell>
  );
}
