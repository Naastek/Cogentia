import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AnalyticsPagePattern,
  AppShell,
  ButtonLink,
  ContextNote,
  DataTable,
  DateText,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  Icons,
  KpiCard,
  LoadingState,
  MoneyText,
  PercentText,
  QuantityText,
  SectionHeader,
  StatusBadge,
  Tabs,
  type Column,
  type FilterBarProps
} from '@ds';
import type { RouteDefinition } from '../../app/routes';
import { appNavCenters } from '../../app/routes';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  getSupplyChainDashboard,
  syncSupplyChainIntegration,
  type SupplyChainDashboard
} from '../../api/services/supplyChain';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import { withAppBasePath } from '../../app/basePath';
import './SupplyChainPage.css';

type SupplyChainTab = 'overview' | 'movements' | 'expiry' | 'production' | 'rules';
type DetailRow = Record<string, unknown> & { id: string; productName?: string | null; warehouseName?: string | null; sourceUrl?: string | null; sourceRecordUrl?: string | null; recordUrl?: string | null; evidence?: Array<{ label: string; value: string | number | null }> };

function statusTone(status?: unknown) {
  const value = typeof status === 'string' ? status : '';
  if (/失败|阻断|缺|差异|危险|过期|failed|blocked|danger/i.test(value)) return 'danger';
  if (/待|预警|部分|warning|pending/i.test(value)) return 'pending';
  if (/已确认|完成|正常|success|ready/i.test(value)) return 'success';
  return 'disabled';
}

function statusLabel(status?: unknown) {
  const labels: Record<string, string> = { ready: '可执行', insufficient: '样本不足', blocked: '已阻断', emergency_stockout: '已断货，需应急处置' };
  return typeof status === 'string' && status ? labels[status] ?? status : '未记录';
}

function valueText(value: unknown, fallback = '未填写') {
  return typeof value === 'string' && value ? value : fallback;
}

function rowSource(row: DetailRow) {
  return row.sourceRecordUrl ?? row.recordUrl ?? row.sourceUrl ?? null;
}

function sourceLink(row: DetailRow) {
  const href = rowSource(row);
  return href ? <ButtonLink href={href} target="_blank" variant="ghost">飞书来源</ButtonLink> : '—';
}

function factDate(value: string | null | undefined) {
  return value ? <DateText value={value} /> : '未记录';
}

function quantityCell(value: unknown) {
  return typeof value === 'number' ? <QuantityText value={value} /> : '未填写';
}

function percentCell(value: unknown) {
  return typeof value === 'number' ? <PercentText value={value} /> : '未填写';
}

function dateCell(value: unknown) {
  return typeof value === 'string' && value ? <DateText value={value} /> : '未填写';
}

export function SupplyChainPage({ route }: { route: RouteDefinition }) {
  const canConfigure = usePermission('integration.manage');
  const canSync = usePermission('inventory.manage');
  const canViewProductValue = usePermission('product.field.view');
  const canViewCost = usePermission('cost.field.view');
  const canViewValue = canViewProductValue || canViewCost;
  const [dashboard, setDashboard] = useState<SupplyChainDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<SupplyChainTab>('overview');
  const [filters, setFilters] = useState<Record<string, unknown>>({ warehouse: '', period: { from: null, to: null } });
  const [selected, setSelected] = useState<DetailRow | null>(null);

  const periodFilter = filters.period as { from?: string | null; to?: string | null } | undefined;
  const asOfDate = periodFilter?.to ?? periodFilter?.from ?? undefined;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const dashboardResponse = await getSupplyChainDashboard({ asOfDate });
      setDashboard(dashboardResponse.data);
    } catch (cause) {
      setError(getApiErrorMessage(cause, '无法读取供应链库存，请稍后重试。'));
    } finally {
      setLoading(false);
    }
  }, [asOfDate]);

  useEffect(() => { void load(); }, [load]);

  async function sync() {
    setSyncing(true);
    const operation = beginAppOperation('正在同步供应链填报…', { dedupeKey: 'supply-chain-sync' });
    try {
      const result = await syncSupplyChainIntegration();
      operation.update({ message: result.data.unchanged ? '飞书数据没有变化。' : `同步完成；发现 ${result.data.issueCount} 项待处理事项。`, tone: result.data.issueCount > 0 ? 'warning' : 'success' });
      await load();
    } catch (cause) {
      operation.update({ message: getApiErrorMessage(cause, '供应链同步失败，请检查飞书连接设置。'), tone: 'error' });
      await load();
    } finally {
      setSyncing(false);
    }
  }

  const warehouse = typeof filters.warehouse === 'string' ? filters.warehouse : '';
  const warehouseOptions = useMemo(() => dashboard?.warehouses?.map((item) => ({ value: item.id, label: item.name })) ?? [], [dashboard]);
  const filterBar = useMemo<FilterBarProps>(() => ({
    filters: [
      { key: 'warehouse', label: '仓库', type: 'select', options: warehouseOptions, placeholder: '全部仓库', width: 'hug' },
      { key: 'period', label: '日期', type: 'dateRange', width: 'hug' }
    ],
    value: filters,
    onChange: setFilters,
    onReset: () => setFilters({ warehouse: '', period: { from: null, to: null } })
  }), [filters, warehouseOptions]);

  const warehouseNameById = useMemo(() => new Map((dashboard?.warehouses ?? []).map((item) => [item.id, item.name])), [dashboard]);
  const productUnitById = useMemo(() => new Map((dashboard?.products ?? []).map((item) => [item.id, item.unit])), [dashboard]);
  const batchById = useMemo(() => new Map((dashboard?.batches ?? []).map((item) => [item.id, item])), [dashboard]);
  const hasStaleInventory = (dashboard?.batches ?? []).some((item) => item.latestClosingStatus === 'stale' || item.latestClosingStatus === 'unavailable');
  const inventoryRows = useMemo<DetailRow[]>(() => (dashboard?.batches ?? []).map((row) => ({
    ...row,
    warehouseName: row.warehouseId ? warehouseNameById.get(row.warehouseId) : null,
    productName: row.goodsName,
    quantity: row.latestClosing,
    expiryStage: row.expired ? '已过期' : row.shelfLifeProgress === null || row.shelfLifeProgress === undefined ? '待补齐保质期' : row.latestClosingStatus === 'current' ? '当前确认' : '待确认'
  })).filter((row) => !warehouse || row.warehouseId === warehouse), [dashboard, warehouse, warehouseNameById]);
  const movementRows = useMemo<DetailRow[]>(() => (dashboard?.periods ?? []).map((row) => {
    const batch = batchById.get(row.batchId);
    return { ...row, warehouseId: batch?.warehouseId, warehouseName: batch?.warehouseId ? warehouseNameById.get(batch.warehouseId) : null, productName: batch?.goodsName, batchNo: batch?.batchNo, unit: batch?.unit, period: row.startDate && row.endDate ? `${row.startDate} 至 ${row.endDate}` : null, openingQuantity: row.opening, inboundQuantity: row.inbound, salesOutboundQuantity: row.salesOutbound, otherOutboundQuantity: row.otherOutbound, adjustmentQuantity: row.adjustment, closingQuantity: row.closing, status: row.confirmed ? row.validForForecast ? '已确认' : '差异待查' : '待确认', sourceUrl: dashboard?.sourceUrl };
  }).filter((row) => !warehouse || row.warehouseId === warehouse), [dashboard, warehouse, batchById, warehouseNameById]);
  const expiryRows = useMemo<DetailRow[]>(() => (dashboard?.alerts ?? []).map((row) => {
    const batch = batchById.get(row.batchId);
    const label = row.level === 'one_third' ? '已消耗 1/3' : row.level === 'one_half' ? '已消耗 1/2' : row.level === 'two_thirds' ? '已消耗 2/3' : '已过期';
    return { ...row, id: `alert-${row.batchId}-${row.level}`, warehouseName: batch?.warehouseId ? warehouseNameById.get(batch.warehouseId) : null, productName: batch?.goodsName ?? row.goodsCode, batchNo: batch?.batchNo, consumedRatio: row.shelfLifeProgress === null ? null : row.shelfLifeProgress * 100, stage: label, sourceRecordUrl: batch?.sourceRecordUrl, sourceUrl: dashboard?.sourceUrl };
  }).filter((row) => !warehouse || row.warehouseId === warehouse), [dashboard, warehouse, batchById, warehouseNameById]);
  const productionRows = useMemo<DetailRow[]>(() => (dashboard?.forecasts ?? []).map((row) => ({
    ...row,
    id: `${row.productId}-${row.warehouseId}`,
    warehouseName: warehouseNameById.get(row.warehouseId),
    unit: productUnitById.get(row.productId) ?? null,
    suggestedQuantity: row.status === 'ready' ? row.suggestedProduction : null,
    reason: row.status === 'emergency_stockout' ? ['已断货，需应急处置', ...row.reasons].join('；') : row.reasons.length ? row.reasons.join('；') : row.status === 'ready' ? '依据已满足' : '缺少生产建议所需参数',
    evidence: [
      { label: '日均需求', value: row.averageDailyDemand ?? null },
      { label: '可用库存', value: row.availableQuantity ?? null },
      { label: '补货前到货', value: row.arrivalsBeforeReplenishment ?? null },
      { label: '补货点', value: row.reorderPoint ?? null },
      { label: '需求周期数', value: row.demandPeriodCount ?? null },
      { label: '需求天数', value: row.demandDays ?? null },
      { label: '预计覆盖天数', value: row.expectedCoverageDays ?? null },
      { label: '预计缺货日', value: row.projectedStockoutStatus === 'not_in_horizon' ? '预测期内无缺货' : row.projectedStockoutStatus === 'unavailable' ? '未能预测' : row.projectedStockoutDate ?? null },
      { label: '补货到达日', value: row.replenishmentDate ?? null },
      { label: '补货到达时预计结存', value: row.projectedQuantityAtReplenishment ?? null },
      { label: '建议开产日', value: row.suggestedStartDate ?? null },
      { label: '计算依据', value: row.calculationBasis === 'confirmed_sales_outbound_daily_average' ? '已确认销售出库日均' : '暂无可用依据' }
    ]
  })).filter((row) => !warehouse || row.warehouseId === warehouse), [dashboard, warehouse, warehouseNameById, productUnitById]);
  const rulesRows = useMemo<DetailRow[]>(() => [
    ...(dashboard?.warehouses ?? []).map((item) => ({ id: `warehouse-${item.id}`, name: item.name, description: item.frequency === 'week' ? '周度填报仓库' : '日度填报仓库', status: item.status || '未填写', sourceUrl: dashboard?.versionSourceUrl ?? (dashboard?.sourceChanged ? null : dashboard?.sourceUrl) })),
    ...(dashboard?.policies ?? []).map((item) => ({ id: `policy-${item.productId}`, name: item.productId, description: item.targetDays === null || item.targetDays === undefined ? '缺少生产策略参数' : `目标覆盖 ${item.targetDays} 天`, status: item.targetDays === null || item.targetDays === undefined ? '待补齐' : '已配置', sourceUrl: dashboard?.versionSourceUrl ?? (dashboard?.sourceChanged ? null : dashboard?.sourceUrl) })),
    ...(dashboard?.arrivals ?? []).map((item) => ({ id: `arrival-${item.id}`, name: item.productId, description: item.arrivalDate ? `到货日 ${item.arrivalDate}` : '到货日未填写', status: item.status || '未填写', sourceUrl: dashboard?.versionSourceUrl ?? (dashboard?.sourceChanged ? null : dashboard?.sourceUrl) }))
  ], [dashboard]);

  const inventoryColumns: Column<DetailRow>[] = [
    { key: 'warehouseName', title: '仓库', frozen: 'left', render: (row) => valueText(row.warehouseName, '未关联') },
    { key: 'productName', title: '货品', frozen: 'left', render: (row) => valueText(row.productName, '未关联') },
    { key: 'batchNo', title: '批次', render: (row) => valueText(row.batchNo) },
    { key: 'quantity', title: '结存', type: 'quantity', render: (row) => quantityCell(row.quantity) },
    { key: 'unit', title: '单位', render: (row) => valueText(row.unit) },
    { key: 'currency', title: '币种', render: (row) => valueText(row.currency, '未提供') },
    { key: 'unitValue', title: '单位货值', type: 'money', render: (row) => typeof row.unitValue === 'number' ? <MoneyText currency={row.currency === 'USD' ? 'USD' : 'CNY'} sensitive={!canViewValue} value={row.unitValue} /> : '未提供' },
    { key: 'inventoryValue', title: '货值', type: 'money', render: (row) => typeof row.inventoryValue === 'number' ? <MoneyText currency={row.currency === 'USD' ? 'USD' : 'CNY'} sensitive={!canViewValue} value={row.inventoryValue} /> : '未提供' },
    { key: 'expiryDate', title: '到期日', type: 'date', render: (row) => dateCell(row.expiryDate) },
    { key: 'expiryStage', title: '效期状态', type: 'status', render: (row) => <StatusBadge label={statusLabel(row.expiryStage)} status={statusTone(row.expiryStage)} /> },
    { key: 'sourceUrl', title: '来源', render: (row) => sourceLink(row) }
  ];

  function genericColumns(kind: 'movement' | 'expiry' | 'production' | 'rules'): Column<DetailRow>[] {
    if (kind === 'movement') return [
      { key: 'warehouseName', title: '仓库', frozen: 'left', render: (row) => valueText(row.warehouseName, '未关联') },
      { key: 'productName', title: '货品', frozen: 'left', render: (row) => valueText(row.productName, '未关联') },
      { key: 'batchNo', title: '批次', render: (row) => valueText(row.batchNo) },
      { key: 'period', title: '期间', render: (row) => valueText(row.period) },
      { key: 'openingQuantity', title: '期初', type: 'quantity', render: (row) => quantityCell(row.openingQuantity) },
      { key: 'inboundQuantity', title: '入库', type: 'quantity', render: (row) => quantityCell(row.inboundQuantity) },
      { key: 'salesOutboundQuantity', title: '销售出库', type: 'quantity', render: (row) => quantityCell(row.salesOutboundQuantity) },
      { key: 'otherOutboundQuantity', title: '其他出库', type: 'quantity', render: (row) => quantityCell(row.otherOutboundQuantity) },
      { key: 'adjustmentQuantity', title: '调整', type: 'quantity', render: (row) => quantityCell(row.adjustmentQuantity) },
      { key: 'closingQuantity', title: '盘点结存', type: 'quantity', render: (row) => quantityCell(row.closingQuantity) },
      { key: 'status', title: '状态', type: 'status', render: (row) => <StatusBadge label={statusLabel(row.status)} status={statusTone(row.status)} /> },
      { key: 'sourceUrl', title: '来源', render: sourceLink }
    ];
    if (kind === 'expiry') return [
      { key: 'warehouseName', title: '仓库', frozen: 'left', render: (row) => valueText(row.warehouseName, '未关联') },
      { key: 'productName', title: '货品', frozen: 'left', render: (row) => valueText(row.productName, '未关联') },
      { key: 'batchNo', title: '批次', render: (row) => valueText(row.batchNo) },
      { key: 'expiryDate', title: '到期日', type: 'date', render: (row) => dateCell(row.expiryDate) },
      { key: 'consumedRatio', title: '已消耗保质期', type: 'percent', render: (row) => percentCell(row.consumedRatio) },
      { key: 'stage', title: '预警级别', type: 'status', render: (row) => <StatusBadge label={statusLabel(row.stage)} status={statusTone(row.stage)} /> },
      { key: 'sourceUrl', title: '来源', render: sourceLink }
    ];
    if (kind === 'production') return [
      { key: 'productName', title: '产品', frozen: 'left', render: (row) => valueText(row.productName, '未关联') },
      { key: 'warehouseName', title: '仓库', render: (row) => valueText(row.warehouseName, '全部仓库') },
      { key: 'suggestedQuantity', title: '建议生产量', type: 'quantity', render: (row) => typeof row.suggestedQuantity === 'number' ? <QuantityText value={row.suggestedQuantity} /> : '缺少参数' },
      { key: 'unit', title: '单位', render: (row) => valueText(row.unit) },
      { key: 'status', title: '状态', type: 'status', render: (row) => <StatusBadge label={statusLabel(row.status)} status={statusTone(row.status)} /> },
      { key: 'reason', title: '结论', render: (row) => valueText(row.reason, '缺少计算依据') },
      { key: 'sourceUrl', title: '来源', render: sourceLink }
    ];
    return [
      { key: 'name', title: '规则', frozen: 'left', render: (row) => valueText(row.name, '未命名规则') },
      { key: 'description', title: '说明', render: (row) => valueText(row.description) },
      { key: 'status', title: '状态', type: 'status', render: (row) => <StatusBadge label={statusLabel(row.status)} status={statusTone(row.status)} /> },
      { key: 'sourceUrl', title: '来源', render: sourceLink }
    ];
  }

  const table = (rows: DetailRow[], columns: Column<DetailRow>[], preferenceKey: string, emptyTitle: string, emptyDescription: string) => <DataTable
    columns={columns}
    emptyState={{ title: emptyTitle, description: emptyDescription }}
    onRowClick={(row) => setSelected(row)}
    preferenceKey={preferenceKey}
    rowKey="id"
    rows={rows}
    toolbar={{ densityToggle: true, columnToggle: true }}
  />;

  const content = () => {
    if (!dashboard?.configured) return <EmptyState title="先连接飞书填报" description="供应链库存以仓库 × 货品 × 批次的期初、入库、出库和盘点结存为准。完成独立 Wiki 连接后即可读取。" action={canConfigure ? { label: '打开连接设置', onClick: () => { window.location.assign(withAppBasePath('/integration/feishu') ?? '/integration/feishu'); } } : undefined} />;
    if (tab === 'overview') return table(inventoryRows, inventoryColumns, 'supply-chain.inventory', '暂无库存批次', '同步后将显示已确认的批次结存；缺失填报会保留为未填写。');
    if (tab === 'movements') return table(movementRows, genericColumns('movement'), 'supply-chain.movements', '暂无出入库记录', '请在飞书按仓库、货品和批次填写本期变动。');
    if (tab === 'expiry') return table(expiryRows, genericColumns('expiry'), 'supply-chain.expiry', '暂无效期预警', '已消耗保质期达到 1/3、1/2、2/3 时会在这里分级提示。');
    if (tab === 'production') return table(productionRows, genericColumns('production'), 'supply-chain.production', '暂无生产建议', '补齐到货、需求或安全库存等参数后，系统才会给出可核对的建议。');
    return table(rulesRows, genericColumns('rules'), 'supply-chain.rules', '暂无仓库与规则', '连接飞书后可查看仓库、效期和补货规则。');
  };

  const header = {
    title: route.title,
    description: '以飞书按仓库 × 货品 × 批次填报为来源；缺失值保持未填写，不按零库存处理。',
    secondaryActions: canSync ? [{ key: 'sync', label: '同步', icon: <Icons.RefreshCw size={16} />, onClick: () => void sync(), loading: syncing, loadingLabel: '同步中', disabled: !dashboard?.configured, disabledReason: !dashboard?.configured ? '请先在飞书集成中完成供应链连接' : undefined }] : undefined,
    primaryAction: dashboard?.sourceUrl ? { key: 'open-feishu', label: '打开飞书填报', icon: <Icons.ExternalLink size={16} />, onClick: () => { window.open(dashboard.sourceUrl ?? undefined, '_blank', 'noopener,noreferrer'); } } : undefined
  };

  return <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters} permissions={getRuntimePermissions()}>
    <div className="supply-chain">
      {loading ? <LoadingState label="正在读取供应链库存" skeleton={{ rows: 8, variant: 'table' }} /> : error || !dashboard ? <ErrorState description={error ?? '供应链库存不可用。'} errorCode="SUPPLY_CHAIN_LOAD_FAILED" onRetry={() => void load()} title="供应链库存加载失败" /> : !dashboard.configured ? <AnalyticsPagePattern header={header} insights={content()} /> : <AnalyticsPagePattern
        header={header}
        filters={filterBar}
        kpis={<>
          <KpiCard format="quantity" title="仓库" unit="个" value={dashboard.summary?.warehouseCount ?? null} />
          <KpiCard format="quantity" title="货品" unit="项" value={dashboard.summary?.goodCount ?? null} />
          <KpiCard format="quantity" title="库存批次" unit="批" value={dashboard.summary?.batchCount ?? null} />
          <KpiCard format="quantity" status={(dashboard.summary?.alertCount ?? 0) > 0 ? 'warning' : 'normal'} title="效期预警" unit="项" value={dashboard.summary?.alertCount ?? null} />
        </>}
        insights={<div className="supply-chain__content">
          <Tabs active={tab} items={[{ key: 'overview', label: '库存总览' }, { key: 'movements', label: '出入库记录' }, { key: 'expiry', label: '效期预警' }, { key: 'production', label: '生产建议' }, { key: 'rules', label: '仓库与规则' }]} onChange={(key) => setTab(key as SupplyChainTab)} />
          <dl className="supply-chain__facts" aria-label="数据状态">
            <div className="supply-chain__fact"><dt>查询日期</dt><dd>{factDate(dashboard.asOfDate)}</dd></div>
            <div className="supply-chain__fact"><dt>最近同步</dt><dd>{factDate(dashboard.lastSyncedAt)}</dd></div>
            <div className="supply-chain__fact"><dt>数据版本</dt><dd>{dashboard.versionId ?? '未生成'}</dd></div>
            <div className="supply-chain__fact"><dt>数据质量</dt><dd><StatusBadge label={dashboard.reliable ? '已核对' : '需补齐'} status={dashboard.reliable ? 'success' : 'pending'} /></dd></div>
          </dl>
          {dashboard.lastSyncStatus === 'failed' || dashboard.sourceChanged ? <FeedbackNotice title={dashboard.sourceChanged ? '飞书来源已变化' : '最近一次同步失败'} tone="error" action={canSync ? { label: '重新同步', onClick: () => void sync() } : dashboard.sourceUrl ? { label: '打开飞书填报', onClick: () => { window.open(dashboard.sourceUrl!, '_blank', 'noopener,noreferrer'); } } : undefined}>{dashboard.lastSyncMessage ?? (dashboard.sourceChanged ? '请核对飞书表结构和填报后重新同步。' : '请检查飞书连接、来源表和同步权限。')}</FeedbackNotice> : null}
          {!dashboard.sourceChanged && dashboard.lastSyncStatus !== 'failed' && dashboard.dataStatus === 'stale' ? <FeedbackNotice title="同步已过期" tone="warning" action={canSync ? { label: '重新同步', onClick: () => void sync() } : dashboard.sourceUrl ? { label: '打开飞书填报', onClick: () => { window.open(dashboard.sourceUrl!, '_blank', 'noopener,noreferrer'); } } : undefined}>{dashboard.lastSyncMessage ?? '库存数据已超过同步间隔，请重新同步。'}</FeedbackNotice> : null}
          {!dashboard.sourceChanged && dashboard.lastSyncStatus !== 'failed' && hasStaleInventory ? <FeedbackNotice title="存在过期确认结存" tone="warning" action={canSync ? { label: '重新同步', onClick: () => void sync() } : dashboard.sourceUrl ? { label: '打开飞书填报', onClick: () => { window.open(dashboard.sourceUrl!, '_blank', 'noopener,noreferrer'); } } : undefined}>部分批次没有当前有效的已确认结存；这些记录不会作为正式可用库存。</FeedbackNotice> : null}
          {dashboard.issues?.length ? <ContextNote title="数据质量">{[...dashboard.issues.slice(0, 3).map((item) => item.message), dashboard.issues.length > 3 ? `另有 ${dashboard.issues.length - 3} 项待处理` : null].filter(Boolean).join('；')}</ContextNote> : null}
          {content()}
        </div>}
      />}
    </div>
    <DetailDrawer onClose={() => setSelected(null)} open={Boolean(selected)} subtitle={selected?.warehouseName ?? undefined} title={selected?.productName ?? '供应链明细'} width="md">
      {selected ? <div className="supply-chain__drawer-content">
        <SectionHeader title="可核对依据" description="生产建议只展示服务端返回的计算依据；缺失参数会明确显示。" />
        {selected.evidence?.length ? <dl className="supply-chain__evidence">{selected.evidence.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value ?? '未填写'}</dd></div>)}</dl> : <ContextNote title="暂无展开依据">该条记录没有返回可展开的计算依据。</ContextNote>}
        {rowSource(selected) ? <ButtonLink href={rowSource(selected)!} leadingIcon={<Icons.ExternalLink size={16} />} target="_blank">打开飞书来源</ButtonLink> : null}
      </div> : null}
    </DetailDrawer>
  </AppShell>;
}
