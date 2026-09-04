import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, MapPinned } from 'lucide-react';
import { Button, DataTable, Disclosure, EChart, EmptyState, ErrorState, FeedbackNotice, KpiCard, LoadingState, MoneyText, SectionHeader, SegmentedControl } from '@ds';
import type { ChartClickEvent, ChartTheme, Column } from '@ds';
import { RegionMap } from '../../business-components';
import { listOutboundDashboardRegions, type OutboundDashboardFilters, type OutboundRegionDashboard, type OutboundRegionGroup, type OutboundRegionLevel } from '../../api/services/outbound';
import { RegionCorrectionDrawer } from './RegionCorrectionDrawer';

type RegionMetric = 'quantity' | 'records' | 'amount';
type RegionCrumb = { level: OutboundRegionLevel; code?: string; name: string };

const emptyDashboard: OutboundRegionDashboard = {
  datasetVersion: '',
  level: 'province',
  groups: [],
  summary: { quantity: 0, recordCount: 0, orderCount: 0, recognizedRows: 0, unknownRows: 0 }
};

function metricValue(group: OutboundRegionGroup, metric: RegionMetric) {
  return metric === 'records' ? group.recordCount : metric === 'amount' ? (group.salesAmountCents ?? 0) : group.quantity;
}

function metricLabel(metric: RegionMetric) {
  return metric === 'records' ? '记录数' : metric === 'amount' ? '销售金额' : '销量';
}

function canDrill(level: OutboundRegionLevel, code: string) {
  if (level === 'province') return true;
  return level === 'city' && !code.startsWith('71') && !code.startsWith('82');
}

export function RegionAnalysisPanel({ canCorrect, canViewAmounts, filters, reloadToken }: { canCorrect: boolean; canViewAmounts: boolean; filters: OutboundDashboardFilters; reloadToken: number }) {
  const [crumbs, setCrumbs] = useState<RegionCrumb[]>([{ level: 'province', name: '全国' }]);
  const [metric, setMetric] = useState<RegionMetric>('quantity');
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [localReloadToken, setLocalReloadToken] = useState(0);
  const [resource, setResource] = useState({ loading: true, error: '', data: emptyDashboard });
  const current = crumbs[crumbs.length - 1]!;

  useEffect(() => {
    let active = true;
    setResource((value) => ({ ...value, loading: true, error: '' }));
    listOutboundDashboardRegions({ ...filters, granularity: 'total', level: current.level, parentCode: current.code })
      .then((response) => { if (active) setResource({ loading: false, error: '', data: response.data }); })
      .catch(() => { if (active) setResource((value) => ({ ...value, loading: false, error: '地域统计加载失败，请稍后重试。' })); });
    return () => { active = false; };
  }, [current.code, current.level, filters, reloadToken, localReloadToken]);

  useEffect(() => {
    setCrumbs([{ level: 'province', name: '全国' }]);
  }, [filters.dateFrom, filters.dateTo, filters.productId, filters.salesUnitId, filters.shopId, filters.warehouseId]);

  const recognizedGroups = resource.data.groups.filter((group) => group.code !== '__unknown__');
  const ranking = useMemo(() => [...recognizedGroups].sort((a, b) => metricValue(b, metric) - metricValue(a, metric)).slice(0, 10), [recognizedGroups, metric]);
  const rankingOption = useMemo(() => (theme: ChartTheme) => ({
    aria: { description: `地域 Top 10，按${metricLabel(metric)}从高到低排列。`, enabled: true },
    grid: { bottom: 20, left: 12, outerBoundsContain: 'axisLabel', outerBoundsMode: 'same', right: 88, top: 12 },
    tooltip: {
      axisPointer: { type: 'shadow' },
      backgroundColor: theme.surface,
      borderColor: theme.tooltipBorder,
      textStyle: { color: theme.tooltipText, fontFamily: theme.fontFamily },
      valueFormatter: (value: number) => metric === 'amount' ? `¥${(value / 100).toLocaleString('zh-CN')}` : value.toLocaleString('zh-CN'),
      trigger: 'axis'
    },
    xAxis: { axisLabel: { color: theme.textMuted }, axisLine: { lineStyle: { color: theme.axis } }, splitLine: { lineStyle: { color: theme.gridline } }, type: 'value' },
    yAxis: {
      axisLabel: { color: theme.text, fontFamily: theme.fontFamily, width: 96, overflow: 'truncate' },
      axisLine: { show: false },
      axisTick: { show: false },
      data: [...ranking].reverse().map((group) => group.name),
      type: 'category'
    },
    series: [{
      barMaxWidth: 22,
      data: [...ranking].reverse().map((group) => ({ code: group.code, value: metricValue(group, metric) })),
      emphasis: { itemStyle: { color: theme.palette[1] } },
      itemStyle: { borderRadius: [0, 4, 4, 0], color: theme.palette[2] },
      label: {
        color: theme.textMuted,
        formatter: ({ value }: { value: number }) => metric === 'amount' ? `¥${(value / 100).toLocaleString('zh-CN')}` : value.toLocaleString('zh-CN'),
        fontFamily: theme.numericFontFamily,
        position: 'right',
        show: true
      },
      name: metricLabel(metric),
      type: 'bar'
    }]
  }), [metric, ranking]);
  const matchTotal = resource.data.summary.recognizedRows + resource.data.summary.unknownRows;
  const matchRate = matchTotal ? resource.data.summary.recognizedRows / matchTotal : 0;

  function drill(group: OutboundRegionGroup) {
    if (!canDrill(current.level, group.code)) return;
    setCrumbs((value) => [...value, {
      level: current.level === 'province' ? 'city' : 'district',
      code: group.code,
      name: group.name
    }]);
  }

  const columns: Array<Column<OutboundRegionGroup>> = [
    { key: 'name', title: '地域', width: 200, render: (row) => row.code !== '__unknown__' && canDrill(current.level, row.code) ? <Button onClick={() => drill(row)} variant="ghost">{row.name}<ChevronRight aria-hidden size={14} /></Button> : row.name },
    { key: 'quantity', title: '销量', type: 'quantity', sortable: true, width: 140 },
    { key: 'recordCount', title: '记录数', type: 'quantity', sortable: true, width: 140 },
    ...(canViewAmounts ? [{ key: 'salesAmountCents', title: '销售金额', sortable: true, width: 160, render: (row: OutboundRegionGroup) => <MoneyText value={(row.salesAmountCents ?? 0) / 100} /> } as Column<OutboundRegionGroup>] : [])
  ];

  if (resource.error && !resource.data.datasetVersion) return <ErrorState description={resource.error} errorCode="SALES_REGION_API_ERROR" />;
  return (
    <div className="sales-region">
      <nav aria-label="地域层级" className="sales-region__breadcrumbs">
        {crumbs.map((crumb, index) => <span key={`${crumb.level}-${crumb.code ?? 'root'}`}>
          {index > 0 ? <ChevronRight aria-hidden size={14} /> : null}
          <Button disabled={index === crumbs.length - 1} onClick={() => setCrumbs((value) => value.slice(0, index + 1))} variant="ghost">{crumb.name}</Button>
        </span>)}
      </nav>
      <div className="outbound-page__kpis">
        <KpiCard format="quantity" title="地域销量" unit="件" value={resource.data.summary.quantity} />
        <KpiCard format="quantity" title="记录数" unit="行" value={resource.data.summary.recordCount} />
        {canViewAmounts ? <KpiCard format="money" title="销售金额" value={(resource.data.summary.salesAmountCents ?? 0) / 100} /> : null}
        <KpiCard format="percent" status={matchRate < 0.9 ? 'warning' : 'normal'} title="地域识别率" value={matchRate * 100} />
      </div>
      {resource.data.summary.unknownRows > 0 ? <FeedbackNotice action={canCorrect ? { label: '打开地域修正', onClick: () => setCorrectionOpen(true) } : undefined} tone="warning" title={`${resource.data.summary.unknownRows} 行暂未识别到当前层级`}>每一行独立统计；相同订单号、快递号或拆单发货不会自动合并。这些行仍计入总销量和记录数，并集中显示在表格的“待识别地域”。</FeedbackNotice> : null}
      {resource.loading ? <LoadingState label="正在更新地域统计" /> : null}
      {!resource.loading && resource.data.groups.length === 0 ? <EmptyState description="导入含收货地址的订单后，这里会自动生成省市区统计。" icon={<MapPinned aria-hidden size={24} />} title="当前范围没有地域数据" /> : (
        <div className="sales-region__visual-grid">
          <section className="sales-volume__panel">
            <SectionHeader action={<SegmentedControl ariaLabel="地图指标" onValueChange={(value) => setMetric(value as RegionMetric)} options={[{ value: 'quantity', label: '销量' }, { value: 'records', label: '记录数' }, ...(canViewAmounts ? [{ value: 'amount', label: '销售金额' }] : [])]} value={metric} />} meta="颜色越深代表当前指标越高；点击有数据的区域继续下钻。" title={`${current.name}地域分布`} />
            <RegionMap groups={resource.data.groups} level={current.level} metric={metric} onSelect={(group) => {
              const selected = resource.data.groups.find((item) => item.code === group.code);
              if (selected) drill(selected);
            }} parentCode={current.code} />
          </section>
          <section className="sales-volume__panel">
            <SectionHeader meta={`按${metricLabel(metric)}从高到低排列。`} title="地域 Top 10" />
            <EChart ariaLabel={`地域 Top 10，按${metricLabel(metric)}排序`} className="sales-region__ranking-chart" height={360} onClick={(event: ChartClickEvent) => {
              const code = typeof event.data === 'object' && event.data && 'code' in event.data ? String(event.data.code) : '';
              const group = ranking.find((item) => item.code === code);
              if (group && canDrill(current.level, group.code)) drill(group);
            }} option={rankingOption} />
          </section>
        </div>
      )}
      <section className="sales-volume__panel">
        <SectionHeader meta="地图的等价数据表，可排序、搜索并通过地域名称下钻。" title="地域明细" />
        <DataTable columns={columns} density="compact" emptyState={{ title: '暂无地域统计' }} preferenceKey={`sales-region.${current.level}`} quickSearch rowKey="code" rows={resource.data.groups} toolbar={{ densityToggle: true }} />
      </section>
      <Disclosure className="sales-region__source" title="数据来源">
        行政区划匹配：民政部地名服务 2026（cn-division）；地图边界：国家地理信息公共服务平台相关公开数据，经依赖包标准化。地域数据版本：{resource.data.datasetVersion || '加载中'}。
      </Disclosure>
      <RegionCorrectionDrawer filters={filters} level={current.level} onClose={() => setCorrectionOpen(false)} onSaved={() => setLocalReloadToken((value) => value + 1)} open={correctionOpen} parentCode={current.code} />
    </div>
  );
}
