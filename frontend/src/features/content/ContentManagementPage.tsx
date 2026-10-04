import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '@ds';
import { acknowledgement, Button, ContextNote, DataTable, DatePicker, DateText, DetailDrawer, Disclosure, EChart, EmptyState, ErrorState, FeedbackNotice, FilePicker, FormField, Input, KpiCard, KpiGroup, LoadingState, Modal, MoneyText, MultiSelect, NoPermissionState, PageHeader, Panel, QuantityText, RatioText, SectionHeader, Select, standardDataTableTaskViewIds, StatusBadge } from '@ds';
import type { Column, DataTableBuiltInView, DateRangeValue, SortState } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { ApiError } from '../../api/client';
import { checkContentImportFile, confirmContentImport, createContentAccountGroup, createContentLabel, createContentSavedView, getContentAccountGroups, getContentAccounts, getContentDashboard, getContentEntities, getContentFactCatalog, getContentFacts, getContentFactSummary, getContentFilterOptions, getContentImportBatches, getContentImportSummary, getContentSavedViews, getContentVideo, getContentVideos, patchContentAccountGroup, patchContentObjectClassification, patchContentVideo, type ContentAccountGroup, type ContentDashboard, type ContentDirectoryRow, type ContentEntityPage, type ContentEntityRow, type ContentFactCatalog, type ContentFactMetricDefinition, type ContentFactPage, type ContentFactReportType, type ContentFactSummary, type ContentFilterOptions, type ContentFreshness, type ContentImportBatch, type ContentImportSummary, type ContentMetricContext, type ContentSavedView, type ContentVideoRow } from '../../api/services/contentManagement';
import type { RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { hasPermission } from '../../lib/permission';
import { contentFactMetricPresentation, contentFactUnitText, contentGroupChartAriaLabel, contentRoiChartPresentation, optionalContentMetric, optionalContentMetricSeries } from './chartData';
import { ContentProductWorkbench } from './ContentProductWorkbench';
import './ContentManagementPage.css';

type ContentPageMode = 'analytics' | 'products' | 'table' | 'accounts' | 'imports' | 'detail';
type AnalysisMetric = 'views' | 'roi';
type FilterState = { search: string; accountIds: string[]; accountGroupIds: string[]; creatorIds: string[]; ownerIds: string[]; productIds: string[]; scenes: string[]; labels: string[]; ownerships: string[]; reviewStatuses: string[]; promotionStatuses: string[]; sources: string[]; identityStatus: string; dateRange: DateRangeValue; groupBy: string; };

const today = new Date();
const thirtyDaysAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
const dateString = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
const initialFilters = (): FilterState => ({ search: '', accountIds: [], accountGroupIds: [], creatorIds: [], ownerIds: [], productIds: [], scenes: [], labels: [], ownerships: [], reviewStatuses: [], promotionStatuses: [], sources: [], identityStatus: '', dateRange: { from: dateString(thirtyDaysAgo), to: dateString(today) }, groupBy: 'product' });
const contentIdentityStatuses = new Set(['unmatched', 'pending', 'confirmed']);
function contentIdentityStatusFromLocation() {
  const value = new URLSearchParams(window.location.search).get('identityStatus') ?? '';
  return contentIdentityStatuses.has(value) ? value : '';
}
function initialContentFilters() {
  const identityStatus = contentIdentityStatusFromLocation();
  return identityStatus ? { ...initialFilters(), identityStatus, dateRange: { from: '', to: '' } } : initialFilters();
}
function syncContentIdentityStatus(identityStatus: string) {
  const url = new URL(window.location.href);
  if (contentIdentityStatuses.has(identityStatus)) url.searchParams.set('identityStatus', identityStatus);
  else url.searchParams.delete('identityStatus');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}
const ownershipLabel: Record<string, string> = { self_operated: '自营', selected_alliance: '精选联盟', douyin_miniprogram: '小程序推广' };
const sourceLabel: Record<string, string> = { douyin_open: '抖音开放平台', oceanengine: '巨量千川 / DOU+', douyin_shop: '抖店', selected_alliance: '精选联盟', douyin_miniprogram: '小程序推广', manual: '手动导入' };
const reviewStatusLabel: Record<string, string> = { pending: '待复核', reviewed: '已复核', approved: '已复核' };
const promotionStatusLabel: Record<string, string> = { promoting: '投流中', promoted: '已投流', confirmed: '已确认', paused: '已暂停', organic: '自然流量', none: '未投流', pending_mapping: '待映射' };
const identityStatusLabel: Record<string, string> = { confirmed: '已确认映射', pending: '待确认映射', unmatched: '未匹配' };
const creatorTypeLabel: Record<string, string> = { self_operated: '自营创作者', selected_alliance: '精选联盟达人', douyin_miniprogram: '小程序推广达人' };
const groupOptions = [{ value: 'account', label: '账号' }, { value: 'accountGroup', label: '账号分组（有重叠）' }, { value: 'creator', label: '达人' }, { value: 'owner', label: '负责人' }, { value: 'ownershipType', label: '内容类型' }, { value: 'product', label: '产品' }, { value: 'promotionScene', label: '推广场景（有重叠）' }, { value: 'label', label: '数据标签（有重叠）' }, { value: 'reviewStatus', label: '复核状态' }, { value: 'promotionStatus', label: '推广状态' }, { value: 'source', label: '数据来源（有重叠）' }, { value: 'identityStatus', label: '映射状态' }, { value: 'publishedDay', label: '发布时间（按日）' }, { value: 'publishedMonth', label: '发布时间（按月）' }];
function navigate(href: string) { window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } })); }
function buildQuery(filters: FilterState) {
  const query = new URLSearchParams();
  if (filters.search) query.set('search', filters.search);
  if (filters.dateRange.from) query.set('dateFrom', filters.dateRange.from);
  if (filters.dateRange.to) query.set('dateTo', filters.dateRange.to);
  if (filters.groupBy) query.set('groupBy', filters.groupBy);
  for (const [key, values] of Object.entries({ accountId: filters.accountIds, accountGroupId: filters.accountGroupIds, creatorId: filters.creatorIds, ownerName: filters.ownerIds, productId: filters.productIds, scene: filters.scenes, label: filters.labels, ownershipType: filters.ownerships, reviewStatus: filters.reviewStatuses, promotionStatus: filters.promotionStatuses, source: filters.sources })) for (const value of values) query.append(key, value);
  if (filters.identityStatus) query.set('identityStatus', filters.identityStatus);
  const text = query.toString(); return text ? `?${text}` : '';
}
function freshnessText(freshness?: ContentFreshness, label = '视频日指标快照截至') { if (!freshness?.latestAt) return freshness?.missingReason ?? '暂无可用视频日指标快照'; return <><span>{label} </span><DateText format="datetime" value={freshness.latestAt} /></>; }
function Freshness({ freshness, label }: { freshness?: ContentFreshness; label?: string }) {
  const value = freshnessText(freshness, label);
  if (freshness?.status === 'fresh' && freshness.latestAt) return <span className="content-freshness">{value}</span>;
  const badge = freshness?.status === 'delayed' ? <StatusBadge label="延迟" status="warning" /> : freshness?.status === 'stale' ? <StatusBadge label="待更新" status="warning" /> : freshness?.status === 'unavailable' ? <StatusBadge label="暂无数据" status="disabled" /> : <StatusBadge label="待验证" status="pending" />;
  return <span className="content-freshness">{badge} <span>{value}</span></span>;
}
function completeInteractionTotal(metrics?: ContentVideoRow['metrics']) {
  const values = [metrics?.likes, metrics?.comments, metrics?.shares];
  return values.every((value) => typeof value === 'number')
    ? values.reduce<number>((total, value) => total + (value as number), 0)
    : null;
}
function quantityMetric(value: number | null | undefined) { return value == null ? <span className="content-muted" title="当前来源没有可验证的该项指标">—</span> : <QuantityText value={value} />; }

function ContentFilters({ filters, onChange, options }: { filters: FilterState; onChange: (next: FilterState) => void; options: ContentFilterOptions }) {
  const update = <K extends keyof FilterState>(key: K, value: FilterState[K]) => onChange({ ...filters, [key]: value });
  const advancedCount = filters.accountGroupIds.length + filters.creatorIds.length + filters.ownerIds.length + filters.scenes.length + filters.ownerships.length + filters.reviewStatuses.length + filters.promotionStatuses.length + (filters.identityStatus ? 1 : 0);
  return <section className="content-filterbar" aria-label="内容数据筛选">
    <div className="content-filterbar__primary">
      <Input aria-label="搜索视频" onChange={(event) => update('search', event.target.value)} placeholder="搜索标题、视频标识或达人" value={filters.search} />
      <DatePicker ariaLabel="内容发布时间范围" mode="range" onValueChange={(value) => update('dateRange', value)} value={filters.dateRange} />
      <MultiSelect ariaLabel="账号筛选" onValueChange={(value) => update('accountIds', value)} options={(options.accounts ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="全部账号" value={filters.accountIds} />
      <MultiSelect ariaLabel="产品筛选" onValueChange={(value) => update('productIds', value)} options={(options.products ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="全部产品" value={filters.productIds} />
      <MultiSelect ariaLabel="数据标签筛选" onValueChange={(value) => update('labels', value)} options={(options.labels ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="全部标签" value={filters.labels} />
      <MultiSelect ariaLabel="数据来源筛选" onValueChange={(value) => update('sources', value)} options={(options.sourceKinds ?? []).map((item) => ({ value: item.id, label: sourceLabel[item.id] ?? item.label }))} placeholder="全部来源" value={filters.sources} />
      <Button onClick={() => onChange(initialFilters())} variant="ghost">清空筛选</Button>
    </div>
    <Disclosure className="content-filterbar__advanced" title={`更多筛选${advancedCount ? `（${advancedCount}）` : ''}`}>
      <div className="content-filterbar__advanced-fields">
        <MultiSelect ariaLabel="账号分组筛选" onValueChange={(value) => update('accountGroupIds', value)} options={(options.accountGroups ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="账号分组" value={filters.accountGroupIds} />
        <MultiSelect ariaLabel="达人筛选" onValueChange={(value) => update('creatorIds', value)} options={(options.creators ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="达人" value={filters.creatorIds} />
        <MultiSelect ariaLabel="负责人筛选" onValueChange={(value) => update('ownerIds', value)} options={(options.owners ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="负责人" value={filters.ownerIds} />
        <MultiSelect ariaLabel="推广场景筛选" onValueChange={(value) => update('scenes', value)} options={(options.scenes ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="推广场景" value={filters.scenes} />
        <MultiSelect ariaLabel="内容类型筛选" onValueChange={(value) => update('ownerships', value)} options={Object.entries(ownershipLabel).map(([value, label]) => ({ value, label }))} placeholder="内容类型" value={filters.ownerships} />
        <MultiSelect ariaLabel="复核状态筛选" onValueChange={(value) => update('reviewStatuses', value)} options={[{ value: 'pending', label: '待复核' }, { value: 'reviewed', label: '已复核' }, { value: 'approved', label: '已通过' }]} placeholder="复核状态" value={filters.reviewStatuses} />
        <MultiSelect ariaLabel="推广状态筛选" onValueChange={(value) => update('promotionStatuses', value)} options={[{ value: 'pending_mapping', label: '待映射' }, { value: 'none', label: '未投流' }, { value: 'confirmed', label: '已确认' }, { value: 'promoting', label: '投流中' }, { value: 'promoted', label: '已推广' }, { value: 'paused', label: '已暂停' }, { value: 'organic', label: '自然流量' }]} placeholder="推广状态" value={filters.promotionStatuses} />
        <Select ariaLabel="映射状态筛选" onValueChange={(value) => update('identityStatus', value)} options={[{ value: '', label: '全部映射状态' }, { value: 'confirmed', label: '已确认映射' }, { value: 'pending', label: '待确认' }, { value: 'unmatched', label: '未匹配' }]} value={filters.identityStatus} />
      </div>
    </Disclosure>
  </section>;
}

function KpiCards({ dashboard, metricAccess }: { dashboard?: ContentDashboard; metricAccess: boolean }) {
  const summary = dashboard?.summary;
  const videosUnavailable = summary?.videoCount == null;
  const viewsUnavailable = summary?.views == null;
  const interactionsUnavailable = summary?.interactions == null;
  return <KpiGroup className="content-kpis" secondary={<span>统计仅覆盖当前筛选范围内已确认归属的视频；缺失值显示为“—”，不按零处理。</span>} variant="compact">
    <KpiCard noData={videosUnavailable} title="已关联视频" value={summary?.videoCount ?? null}><small className="content-kpi-note">{videosUnavailable ? '当前筛选范围没有可核验的视频计数' : '当前筛选范围内的内容'}</small></KpiCard>
    <KpiCard noData={viewsUnavailable} title="播放量" value={summary?.views ?? null}><small className="content-kpi-note">{viewsUnavailable ? '当前筛选结果缺少完整播放数据' : summary?.accountCount == null ? '账号计数暂不可用' : `${summary.accountCount} 个账号`}</small></KpiCard>
    <KpiCard noData={interactionsUnavailable} title="互动量" value={summary?.interactions ?? null}><small className="content-kpi-note">{interactionsUnavailable ? '点赞、评论或分享存在缺失' : '点赞、评论与分享之和'}</small></KpiCard>
    <KpiCard noData={summary?.paymentRoi == null} noPermission={!metricAccess} sensitive title="平台支付 ROI" value={summary?.paymentRoi == null ? null : `${summary.paymentRoi.toFixed(2)}×`}><small className="content-kpi-note">归因支付金额 ÷ 投流消耗</small></KpiCard>
  </KpiGroup>;
}

function DashboardMetricContext({ context }: { context?: ContentMetricContext }) {
  if (!context) return null;
  const sourceKeys = context.sourceKeys.map((source) => sourceLabel[source] ?? source).join('、') || '未记录';
  const reports = context.reportTypes.join('、') || '未记录';
  const grains = context.grains.map((grain) => grain === 'daily' ? '日级快照' : grain).join('、') || '未记录';
  const availability = ({ complete: '当前筛选范围内字段齐全', partial: '当前筛选范围内部分字段缺失', not_available: '当前筛选范围暂无可用指标' } as Record<string, string>)[context.availabilityStatus] ?? '字段可用性待核验';
  const continuity = context.continuityStatus === 'continuous' ? '已证明连续' : '未证明连续';
  const latestImport = context.latestImportConfirmedAt ? <DateText format="datetime" value={context.latestImportConfirmedAt} /> : '未记录';
  return <ContextNote className="content-dashboard-metric-context" title="指标数据口径" tone="caution">
    <div className="content-dashboard-metric-context__facts">
      <span><strong>来源</strong>{sourceKeys}</span><span><strong>报表类型</strong>{reports}</span><span><strong>粒度</strong>{grains}</span>
      <span><strong>业务日期边界</strong>{importDateRange(context.businessDateStart, context.businessDateEnd)}</span><span><strong>最近观察日</strong>{context.latestObservationAt ?? '未记录'}</span><span><strong>最近指标快照</strong>{context.latestSnapshotAt ? <DateText format="datetime" value={context.latestSnapshotAt} /> : '未记录'}</span><span><strong>最近导入确认</strong>{latestImport}</span>
    </div>
    <p>字段可用性：{availability}。业务日期连续性：{continuity}。</p>
    {context.missingReasons.reportTypes ? <p>{context.missingReasons.reportTypes}</p> : null}
    {context.missingReasons.latestImportConfirmedAt ? <p>{context.missingReasons.latestImportConfirmedAt}</p> : null}
    {context.missingReasons.continuity ? <p>{context.missingReasons.continuity}</p> : null}
    <Button onClick={() => navigate('/content/imports')} variant="secondary">查看已确认导入与来源明细</Button>
  </ContextNote>;
}

function useContentResource(filters: FilterState, videoPage: number, videoSort: SortState, enabled = true) {
  const [dashboard, setDashboard] = useState<ContentDashboard>(); const [videos, setVideos] = useState<ContentVideoRow[]>([]); const [videoTotal, setVideoTotal] = useState(0); const [options, setOptions] = useState<ContentFilterOptions>({}); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null); const [canViewMetrics, setCanViewMetrics] = useState(false);
  const requestIdRef = useRef(0);
  const reload = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    const isLatest = () => requestId === requestIdRef.current;
    if (!enabled) {
      if (isLatest()) setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const query = buildQuery(filters);
    const videoQuery = `${query}${query ? '&' : '?'}page=${videoPage}&pageSize=50&sortBy=${encodeURIComponent(videoSort.field)}&sortDirection=${videoSort.direction}`;
    try {
      const [dashboardResult, videoResult, optionResult] = await Promise.all([getContentDashboard(query), getContentVideos(videoQuery), getContentFilterOptions()]);
      if (!isLatest()) return;
      setDashboard(dashboardResult.data);
      setVideos(videoResult.data.rows);
      setVideoTotal(videoResult.data.total);
      setCanViewMetrics(videoResult.data.canViewMetrics === true);
      setOptions(optionResult.data);
    } catch (cause) {
      if (!isLatest()) return;
      setDashboard(undefined);
      setVideos([]);
      setVideoTotal(0);
      setCanViewMetrics(false);
      setOptions({});
      setError(getApiErrorMessage(cause, '内容数据暂时无法加载。'));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [enabled, filters, videoPage, videoSort]);
  useEffect(() => {
    void reload();
    return () => { requestIdRef.current += 1; };
  }, [reload]);
  return { dashboard, videos, videoTotal, options, loading, error, canViewMetrics, reload };
}

function TrendChart({ dashboard, metricAccess, roi = false }: { dashboard?: ContentDashboard; metricAccess: boolean; roi?: boolean }) {
  const trend = dashboard?.trend ?? [];
  const roiPresentation = contentRoiChartPresentation(metricAccess);
  const hasPaymentRoi = trend.some((row) => typeof row.paymentRoi === 'number');
  const roiSeries = [
    ...(hasPaymentRoi ? [{ name: '支付 ROI', type: 'line' as const, smooth: true, data: trend.map((row) => optionalContentMetric(row.paymentRoi)), symbol: 'circle' }] : []),
    { name: '投流消耗', type: 'bar' as const, yAxisIndex: 1, data: optionalContentMetricSeries(trend.map((row) => row.adSpendCents)) },
    { name: '支付金额', type: 'bar' as const, yAxisIndex: 1, data: optionalContentMetricSeries(trend.map((row) => row.paymentCents)) },
  ];
  return <div className="content-chart"><SectionHeader title={roi ? '支付 ROI 与投流趋势' : '内容表现趋势'} />
    {trend.length === 0 ? <EmptyState title="暂无趋势数据" description="导入包含日期的内容数据后，将在此展示变化趋势。" /> : !roi || roiPresentation.showChart ? <EChart ariaLabel={roi ? roiPresentation.ariaLabel ?? '支付 ROI 与投流趋势' : '播放量趋势'} height={286} option={(theme) => ({ aria: { enabled: true, description: roi ? '所选内容在全部已导入观察日期中的支付 ROI、投流消耗与平台归因支付金额趋势；缺失或零消耗日期不计算 ROI。' : '所选发布时间范围内内容在全部已导入观察日期中的播放量趋势。' }, color: roi ? [theme.brand, theme.palette[3], theme.palette[5]] : [theme.brand], grid: { top: 36, right: 24, bottom: 32, left: 48 }, tooltip: { trigger: 'axis' }, xAxis: { type: 'category', data: trend.map((row) => row.date), axisLabel: { color: theme.textMuted } }, yAxis: roi ? [{ type: 'value', name: 'ROI', axisLabel: { color: theme.textMuted } }, { type: 'value', name: '金额', axisLabel: { color: theme.textMuted, formatter: (value: number) => `¥${value / 100 / 10000}万` } }] : { type: 'value', axisLabel: { color: theme.textMuted, formatter: (value: number) => `${value / 10000}万` } }, series: roi ? roiSeries : [{ name: '播放量', type: 'line', smooth: true, areaStyle: { opacity: .12 }, data: trend.map((row) => optionalContentMetric(row.views)) }] })} /> : null}
    {roi && metricAccess && !hasPaymentRoi ? <FeedbackNotice tone="info" title="当前范围暂无可计算 ROI">投流消耗为 0 时，平台支付 ROI 保持未计算，不会显示为 0。</FeedbackNotice> : null}
    {roi && !metricAccess ? <FeedbackNotice tone="warning" title="投流与支付数据受字段权限保护">当前账号没有查看投流消耗、支付金额与 ROI 的权限。</FeedbackNotice> : null}</div>;
}

type FactAnalysisState = { reportType: string; metricKey: string; groupBy: 'date' | 'entity'; dateRange: DateRangeValue; seriesPage: number; factsPage: number; productId: string; productStatus: 'all' | 'linked' | 'unlinked' };
const initialFactAnalysis = (): FactAnalysisState => ({ reportType: '', metricKey: '', groupBy: 'date', dateRange: { from: '', to: '' }, seriesPage: 1, factsPage: 1, productId: '', productStatus: 'all' });
function isClassifiableFactReport(report: ContentFactReportType | null | undefined) {
  return report?.entityKind === 'material' || report?.entityKind === 'plan';
}
function factEntityKey(row: Record<string, unknown>) {
  const entity = row.entity;
  if (entity && typeof entity === 'object' && 'key' in entity) return String((entity as { key?: unknown }).key ?? '');
  return '';
}
// eslint-disable-next-line react-refresh/only-export-components -- focused regression verifies the catalog selection rule.
export function defaultContentFactReportType(reports: ContentFactReportType[]) { return reports.find((report) => report.factCount > 0) ?? reports[0] ?? null; }
function factReportOptionLabel(report: ContentFactReportType) {
  const label = report.label.trim();
  const origin = report.originPlatform.trim();
  return label.startsWith(origin) ? label : `${origin} · ${label}`;
}
function factValue(value: unknown) { if (value == null) return '—'; if (typeof value === 'number') return <QuantityText value={value} />; if (Array.isArray(value)) return value.map((item) => typeof item === 'object' ? JSON.stringify(item) : String(item)).join('、') || '—'; if (typeof value === 'object') return Object.entries(value as Record<string, unknown>).map(([key, item]) => `${key}: ${typeof item === 'object' ? JSON.stringify(item) : item ?? '—'}`).join('；') || '—'; return String(value); }
function factMetricValue(value: number | null | undefined, unit: string) {
  if (value == null) return '—';
  if (unit === 'cents') return <MoneyText precision={0} value={value / 100} />;
  if (unit === 'percent') return `${(value * 100).toFixed(2)}%`;
  if (unit === 'ratio') return <RatioText value={value} />;
  return <QuantityText value={value} />;
}
function factMetricText(value: number | null | undefined, unit: string) { return contentFactUnitText(value, unit); }
function factEntityLabel(kind: string) {
  if (kind === 'material') return '素材';
  if (kind === 'plan') return '投放计划';
  if (kind === 'work' || kind === 'video') return '视频作品';
  if (kind === 'product') return '商品';
  if (kind === 'account') return '账号';
  if (kind === 'traffic_source') return '流量来源';
  return '业务对象';
}
function factWarningNotice(warning: string) {
  if (/^指标“[^”]+”的聚合方式为 [a-z_]+，多行结果不可相加。$/.test(warning)) return { key: 'not-additive', title: '不可跨行汇总', description: '该指标仅供逐条比较，不能相加或平均为总计。' };
  if (warning === '该报表是周期或作品快照，周期可能重叠；仅返回逐事实观测，未伪装为日趋势或跨周期求和。') return { key: 'snapshot', title: '快照不可跨周期汇总', description: '周期或作品快照可能重叠，页面仅展示逐条观测，不作为日趋势或跨周期总计。' };
  return null;
}
function isStandaloneFactWarning(warning: string) {
  // Only this exact unconditional scope note is already present in ContextNote.
  return warning !== '跨 reportType 默认不汇总；本结果仅包含指定报表类型。';
}
function metricCannotAggregate(metric: ContentFactMetricDefinition | null | undefined) { return ['not_additive', 'average', 'none'].includes(metric?.aggregation ?? ''); }
function useImportedFacts(withSummary: boolean) {
  const [catalog, setCatalog] = useState<ContentFactCatalog | null>(null); const [state, setState] = useState<FactAnalysisState>(initialFactAnalysis); const [facts, setFacts] = useState<ContentFactPage | null>(null); const [summary, setSummary] = useState<ContentFactSummary | null>(null); const [productOptions, setProductOptions] = useState<ContentFilterOptions['products']>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null);
  const [resolvedQueryKey, setResolvedQueryKey] = useState<string | null>(null);
  useEffect(() => { let active = true; void getContentFactCatalog().then((result) => { if (!active) return; setCatalog(result.data); const report = defaultContentFactReportType(result.data.reportTypes); if (report) setState((current) => ({ ...current, reportType: current.reportType || report.reportType, metricKey: current.metricKey || report.metrics[0]?.key || '', seriesPage: 1 })); }).catch((cause) => active && setError(getApiErrorMessage(cause, '导入数据目录暂时无法加载，请刷新重试。'))).finally(() => active && setLoading(false)); return () => { active = false; }; }, []);
  useEffect(() => { let active = true; void getContentFilterOptions().then((result) => { if (active) setProductOptions(result.data.products ?? []); }).catch(() => undefined); return () => { active = false; }; }, []);
  const report = catalog?.reportTypes.find((item) => item.reportType === state.reportType) ?? null; const selectedReportType = report?.reportType;
  const classifiable = isClassifiableFactReport(report);
  const groupBy = report && report.grain !== 'daily' ? 'entity' : state.groupBy;
  const queryKey = JSON.stringify([selectedReportType, classifiable, state.metricKey, groupBy, state.dateRange.from, state.dateRange.to, state.seriesPage, state.factsPage, state.productId, state.productStatus, withSummary]);
  useEffect(() => {
    if (!selectedReportType || !state.metricKey) return;
    let active = true;
    setLoading(true);
    setError(null);
    setFacts(null);
    setSummary(null);
    const params = {
      reportType: selectedReportType,
      dateFrom: state.dateRange.from,
      dateTo: state.dateRange.to,
      ...(classifiable && state.productId ? { productId: state.productId } : {}),
      ...(classifiable && state.productStatus !== 'all' ? { productStatus: state.productStatus } : {})
    };
    const factsRequest = getContentFacts({ ...params, page: withSummary ? 1 : state.factsPage, pageSize: 100 });
    const requests = withSummary
      ? Promise.all([factsRequest, getContentFactSummary({ ...params, metricKey: state.metricKey, groupBy, page: state.seriesPage, pageSize: 100 })])
      : Promise.all([factsRequest, Promise.resolve(null)]);
    void requests.then(([factResult, summaryResult]) => {
      if (!active) return;
      setFacts(factResult.data);
      setSummary(summaryResult?.data ?? null);
      setResolvedQueryKey(queryKey);
    }).catch((cause) => {
      if (active) setError(getApiErrorMessage(cause, '导入事实暂时无法加载。'));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selectedReportType, classifiable, state.metricKey, groupBy, state.dateRange.from, state.dateRange.to, state.seriesPage, state.factsPage, state.productId, state.productStatus, withSummary, queryKey]);
  const selectReport = (reportType: string) => { const next = catalog?.reportTypes.find((item) => item.reportType === reportType); setState((current) => ({ ...current, reportType, metricKey: next?.metrics[0]?.key ?? '', seriesPage: 1, factsPage: 1, productId: '', productStatus: 'all' })); };
  const currentResult = resolvedQueryKey === queryKey;
  return {
    catalog, report, state, setState, selectReport, setFacts, productOptions, error, classifiable, groupBy,
    facts: currentResult ? facts : null,
    summary: currentResult ? summary : null,
    loading: loading || Boolean(selectedReportType && state.metricKey && !currentResult && !error)
  };
}
function FactContractNotice({ report, summary, canViewSensitiveMetrics }: { report: ContentFactReportType; summary?: ContentFactSummary | null; canViewSensitiveMetrics: boolean }) {
  const selectedMetric = summary?.metric;
  const notices = (summary?.warnings.filter(isStandaloneFactWarning) ?? []).map(factWarningNotice);
  const hasNotAdditiveNotice = notices.some((notice) => notice?.key === 'not-additive');
  return <div className="content-import-facts__context"><ContextNote className="content-import-facts__scope" title="范围">仅含已导入数据，不代表平台全量；不同报表不合并。</ContextNote>{notices.map((notice, index) => notice ? <ContextNote className="content-import-facts__boundary" key={`${notice.key}-${index}`} title={notice.title} tone="caution">{notice.description}</ContextNote> : null)}{(metricCannotAggregate(selectedMetric) && !hasNotAdditiveNotice) ? <ContextNote className="content-import-facts__boundary" title="不可跨行汇总" tone="caution">该指标为非累加指标，请在下方明细表中查看逐行数据。</ContextNote> : null}{report.metrics.some((metric) => metric.sensitive) && !canViewSensitiveMetrics ? <ContextNote className="content-import-facts__boundary" title="敏感指标已遮罩" tone="caution">金额、消耗、订单、ROI 与佣金等敏感指标需要相应查看权限；无权限时显示为“—”。</ContextNote> : null}{(summary?.warnings.filter(isStandaloneFactWarning) ?? []).filter((warning) => !factWarningNotice(warning)).map((warning) => <FeedbackNotice key={warning} tone="warning" title="统计提示">{warning}</FeedbackNotice>)}</div>;
}
function FactProductFilters({ classifiable, productOptions, state, setState }: { classifiable: boolean; productOptions: ContentFilterOptions['products']; state: FactAnalysisState; setState: (next: FactAnalysisState | ((current: FactAnalysisState) => FactAnalysisState)) => void }) {
  if (!classifiable) return null;
  return <>
    <Select ariaLabel="产品筛选" onValueChange={(productId) => setState((current) => ({ ...current, productId, productStatus: productId ? 'all' : current.productStatus, factsPage: 1, seriesPage: 1 }))} options={[{ value: '', label: '全部产品' }, ...(productOptions ?? []).map((item) => ({ value: item.id, label: item.label }))]} value={state.productId} />
    <Select ariaLabel="关联状态筛选" onValueChange={(productStatus) => setState((current) => ({ ...current, productStatus: productStatus as FactAnalysisState['productStatus'], productId: productStatus === 'unlinked' ? '' : current.productId, factsPage: 1, seriesPage: 1 }))} options={[{ value: 'all', label: '全部关联状态' }, { value: 'linked', label: '已关联产品' }, { value: 'unlinked', label: '仅待关联' }]} value={state.productStatus} />
  </>;
}
function ImportedFactsAnalysis() {
  const { catalog, report, state, setState, selectReport, summary, productOptions, loading, error, classifiable, groupBy } = useImportedFacts(true);
  const metric = report?.metrics.find((item) => item.key === state.metricKey); const periodSnapshot = Boolean(report && report.grain !== 'daily'); const chartRows = summary?.series ?? [];
  if (error) return <FeedbackNotice tone="warning" title="导入事实分析不可用">{error}</FeedbackNotice>;
  if (!catalog || !report || !metric) return loading ? <LoadingState label="正在加载导入事实分析" skeleton={{ rows: 3, variant: 'chart' }} /> : <EmptyState title="暂无可分析的已确认导入事实" description="确认并完成统一事实映射后，这里会按单一报表口径展示。" />;
  const presentation = contentFactMetricPresentation(metric.aggregation, metric.sensitive, summary?.canViewSensitiveMetrics === true); const canAggregate = report.grain === 'daily' && presentation.aggregatable; const canViewMetric = presentation.showValue;
  const pagination = summary?.seriesPagination;
  const chartMode = !canAggregate ? 'observation' : groupBy === 'date' ? 'trend' : 'comparison';
  const isTemporalTrend = chartMode === 'trend';
  const chartTitle = chartMode === 'trend' ? `${metric.label}趋势` : chartMode === 'comparison' ? `${metric.label}对象对比` : `${metric.label}逐条观测`;
  const chartAriaLabel = `导入数据${metric.label}${chartMode === 'trend' ? '趋势' : chartMode === 'comparison' ? '对象对比' : '逐条观测'}图`;
  const chartDescription = chartMode === 'trend' ? '观察日期趋势。' : chartMode === 'comparison' ? '对象对比。' : '逐条观测，不连接为时间趋势。';
  return <section className="content-import-facts" aria-labelledby="content-import-facts-title"><SectionHeader title="报表数据分析" /><div className="content-analysis-controls content-analytics-toolbar"><div><strong>报表维度</strong></div><Select ariaLabel="导入报表" onValueChange={selectReport} options={catalog.reportTypes.map((item) => ({ value: item.reportType, label: factReportOptionLabel(item) }))} value={state.reportType} /><Select ariaLabel="导入指标" onValueChange={(metricKey) => setState({ ...state, metricKey, seriesPage: 1 })} options={report.metrics.map((item) => ({ value: item.key, label: item.label }))} value={state.metricKey} /><Select ariaLabel="导入分组" disabled={periodSnapshot} onValueChange={(nextGroupBy) => setState({ ...state, groupBy: nextGroupBy as 'date' | 'entity', seriesPage: 1 })} options={[{ value: 'date', label: '按观察日期' }, { value: 'entity', label: '按对象' }]} value={groupBy} /><DatePicker ariaLabel="导入数据观察日期范围" mode="range" onValueChange={(dateRange) => setState({ ...state, dateRange, seriesPage: 1 })} value={state.dateRange} /><FactProductFilters classifiable={classifiable} productOptions={productOptions} setState={setState} state={state} /></div>{loading ? <LoadingState label="正在加载导入事实分析" skeleton={{ rows: 3, variant: 'chart' }} /> : <><FactContractNotice canViewSensitiveMetrics={summary?.canViewSensitiveMetrics === true} report={report} summary={summary} />{!canAggregate && chartRows.length ? <ContextNote title="逐条展示" tone="caution">总计不适用；下图展示当前页真实观测值，不对完播率、留存率或其他比例做跨行平均。</ContextNote> : null}<Panel className="content-fact-layout"><KpiGroup className="content-fact-layout__kpis"><KpiCard noData={!canAggregate || summary?.totals.value == null} sensitive={metric.sensitive} title={metric.label} value={!canAggregate || !canViewMetric ? '—' : factMetricText(summary?.totals.value, metric.unit)} /></KpiGroup><div className="content-chart"><SectionHeader title={chartTitle} />{chartRows.length && presentation.showSeries ? <EChart ariaLabel={chartAriaLabel} height={286} option={(theme) => ({ aria: { enabled: true, description: `${pagination ? `当前第 ${pagination.page} 页观测。` : ''}所选报表 ${report.label} 的 ${metric.label}${chartDescription}` }, color: [theme.brand], tooltip: { trigger: 'axis', formatter: (items: Array<{ axisValueLabel?: string; value?: number | null }>) => `${items[0]?.axisValueLabel ?? ''}<br/>${metric.label}：${factMetricText(items[0]?.value ?? null, metric.unit)}` }, grid: { top: 32, right: 24, bottom: 54, left: 56 }, xAxis: { type: 'category', data: chartRows.map((row) => row.label), axisLabel: { color: theme.textMuted, rotate: isTemporalTrend ? 0 : 24 } }, yAxis: { type: 'value', axisLabel: { color: theme.textMuted, formatter: (value: number) => factMetricText(value, metric.unit) } }, series: [{ name: metric.label, type: isTemporalTrend ? 'line' : 'bar', smooth: isTemporalTrend, data: chartRows.map((row) => optionalContentMetric(row.value)) }] })} /> : <EmptyState title={canAggregate ? '当前筛选范围暂无图表数据' : '暂无逐条观测值，不能跨行汇总'} />}</div></Panel>{pagination ? <div className="content-pagination"><span>逐条观测：当前第 {pagination.page} / {pagination.totalPages || 1} 页，共 <QuantityText value={pagination.total} /> 条；每页最多 {pagination.pageSize} 条。</span><div><Button disabled={loading || pagination.page <= 1} onClick={() => setState((current) => ({ ...current, seriesPage: Math.max(1, pagination.page - 1) }))} variant="secondary">上一页观测</Button><Button disabled={loading || !pagination.hasMore} onClick={() => setState((current) => ({ ...current, seriesPage: pagination.page + 1 }))} variant="secondary">下一页观测</Button></div></div> : null}</>}</section>;
}
function ImportedFactsTable() {
  const { catalog, report, state, setState, selectReport, facts, setFacts, productOptions, loading, error, classifiable } = useImportedFacts(false);
  const canManage = hasPermission('content.manage');
  const saveClassification = useCallback(async (row: Record<string, unknown>, productId: string) => {
    if (!report || !isClassifiableFactReport(report)) return;
    const objectKey = factEntityKey(row);
    if (!objectKey) return;
    const operation = beginAppOperation('正在保存产品标注', { dedupeKey: `content-object-classification:${report.entityKind}:${objectKey}` });
    try {
      const result = await patchContentObjectClassification({ objectKind: report.entityKind as 'material' | 'plan', objectKey, productId: productId || null });
      setFacts((current) => current ? { ...current, rows: current.rows.map((item) => factEntityKey(item) === objectKey ? { ...item, classification: { productId: result.data.productId, productName: result.data.productName } } : item) } : current);
      operation.update({ message: productId ? `已关联到${result.data.productName ?? '所选产品'}。` : '已设为待关联。', tone: 'success' });
    } catch (cause) {
      operation.dismiss();
      acknowledgement.error(getApiErrorMessage(cause, '产品标注未保存，请重试。'), { title: '产品标注未保存', dedupeKey: `content-object-classification-error:${objectKey}` });
    }
  }, [report, setFacts]);
  const columns = useMemo<Array<Column<Record<string, unknown>>>>(() => {
    if (!report) return [];
    const canViewSensitive = facts?.canViewSensitiveMetrics === true;
    const dimensionKeys = new Set(report.dimensions.map((dimension) => dimension.key));
    const attributeKeys = Array.from(new Set((facts?.rows ?? []).flatMap((row) => Object.keys(row.attributes)))).filter((key) => !dimensionKeys.has(key));
    const metricColumns = report.metrics.map((metric) => ({ key: `metric:${metric.key}`, title: metric.label, minWidth: 132, align: 'right' as const, sensitive: metric.sensitive, render: (row: Record<string, unknown>) => metric.sensitive && !canViewSensitive ? '—' : factMetricValue((row.metrics as Record<string, number | null>)[metric.key], metric.unit) }));
    const productColumn: Column<Record<string, unknown>> | null = isClassifiableFactReport(report) ? {
      key: 'classification',
      title: '产品中心产品',
      minWidth: 200,
      render: (row) => {
        const classification = (row.classification ?? null) as { productId: string | null; productName: string | null } | null;
        if (!canManage) return classification?.productName || <span className="content-muted">待关联</span>;
        return <Select ariaLabel="关联产品" onValueChange={(value) => { void saveClassification(row, value); }} options={[{ value: '', label: '待关联' }, ...(productOptions ?? []).map((item) => ({ value: item.id, label: item.label }))]} value={classification?.productId ?? ''} />;
      }
    } : null;
    return [
      { key: 'date', title: /period/i.test(report.grain) ? '统计周期' : '观察日期', minWidth: 156, render: (row) => /period/i.test(report.grain) ? `${String((row.period as { start?: string | null }).start ?? '—')} 至 ${String((row.period as { end?: string | null }).end ?? '—')}` : String(row.date ?? '—') },
      { key: 'source', title: '来源', minWidth: 132, render: (row) => factValue(row.source) },
      { key: 'reportType', title: '报表', minWidth: 168, render: (row) => factValue(row.reportType) },
      { key: 'entity', title: report.grain === 'work_snapshot' ? '待关联作品' : factEntityLabel(report.entityKind), minWidth: 180, render: (row) => factValue(row.entity) },
      ...(productColumn ? [productColumn] : []),
      ...report.dimensions.map((dimension) => ({ key: `dimension:${dimension.key}`, title: dimension.label, minWidth: 144, render: (row: Record<string, unknown>) => factValue((row.dimensions as Record<string, unknown>)[dimension.key]) })),
      ...metricColumns,
      ...attributeKeys.map((attribute) => ({ key: `attribute:${attribute}`, title: attribute, minWidth: 144, render: (row: Record<string, unknown>) => factValue((row.attributes as Record<string, unknown>)[attribute]) })),
    ];
  }, [canManage, facts?.canViewSensitiveMetrics, facts?.rows, productOptions, report, saveClassification]);
  if (error) return <FeedbackNotice tone="warning" title="导入事实表格不可用">{error}</FeedbackNotice>;
  if (!catalog || !report) return loading ? <LoadingState label="正在加载导入事实表格" skeleton={{ rows: 6, variant: 'table' }} /> : null;
  const totalPages = facts ? Math.max(1, Math.ceil(facts.total / facts.pageSize)) : 1;
  const hasMore = facts ? facts.page * facts.pageSize < facts.total : false;
  return <section className="content-table-section content-import-facts" aria-labelledby="content-import-facts-table-title"><SectionHeader title="来源数据明细" description="按导入报表查看当前页的维度、指标与明细记录。素材和投放计划可标注产品中心产品；重导只更新效果数字。" /><div className="content-analysis-controls"><div><strong>报表筛选</strong></div><Select ariaLabel="来源数据报表" onValueChange={selectReport} options={catalog.reportTypes.map((item) => ({ value: item.reportType, label: factReportOptionLabel(item) }))} value={state.reportType} /><DatePicker ariaLabel="来源数据观察日期范围" mode="range" onValueChange={(dateRange) => setState((current) => ({ ...current, dateRange, factsPage: 1 }))} value={state.dateRange} /><FactProductFilters classifiable={classifiable} productOptions={productOptions} setState={setState} state={state} /></div><FactContractNotice canViewSensitiveMetrics={facts?.canViewSensitiveMetrics === true} report={report} /><div className="ds-scrollarea"><DataTable columns={columns} density="compact" emptyState={{ title: '当前筛选范围暂无来源数据' }} loading={loading} preferenceKey="content.imported-facts" rowKey="id" rows={(facts?.rows ?? []) as Array<Record<string, unknown>>} toolbar={{ densityToggle: true, columnToggle: true, export: { scope: '当前页来源数据' } }} /></div>{facts ? <div className="content-pagination"><span>来源数据：当前第 {facts.page} / {totalPages} 页，共 <QuantityText value={facts.total} /> 条；每页最多 {facts.pageSize} 条。</span><div><Button disabled={loading || facts.page <= 1} onClick={() => setState((current) => ({ ...current, factsPage: Math.max(1, facts.page - 1) }))} variant="secondary">上一页</Button><Button disabled={loading || !hasMore} onClick={() => setState((current) => ({ ...current, factsPage: facts.page + 1 }))} variant="secondary">下一页</Button></div></div> : null}</section>;
}

function entityFieldValue(field: ContentEntityRow['fields'][string], canViewSensitiveMetrics: boolean) {
  if (field.sensitive && !canViewSensitiveMetrics) return '—';
  if (field.value == null) return '—';
  if (typeof field.value === 'number') return factMetricValue(field.value, field.unit ?? 'count');
  if (typeof field.value === 'boolean') return field.value ? '是' : '否';
  if (Array.isArray(field.value)) return field.value.map(String).join('、') || '—';
  return String(field.value);
}

function ContentEntityDatabase() {
  const [query, setQuery] = useState(''); const [page, setPage] = useState(1); const [result, setResult] = useState<ContentEntityPage | null>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    let active = true; setLoading(true); setError(null);
    void getContentEntities({ page, pageSize: 50, q: query }).then((response) => { if (active) setResult(response.data); }).catch((cause) => active && setError(getApiErrorMessage(cause, '内容数据库暂时无法加载，请刷新重试。'))).finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [page, query]);
  useEffect(() => reload(), [reload]);
  const fields = useMemo(() => result?.fieldDefinitions ?? [], [result?.fieldDefinitions]);
  const columns = useMemo<Array<Column<ContentEntityRow>>>(() => [
    { key: 'platform', title: '平台', minWidth: 112, frozen: 'left', render: (row) => row.platform && row.platform !== 'manual' ? row.platform : (row.sourceOrigins[0] || '未标注平台') },
    { key: 'contentId', title: '内容标识', minWidth: 188, frozen: 'left', render: (row) => <strong>{row.contentId || '—'}</strong> },
    { key: 'title', title: '标题', minWidth: 240, render: (row) => row.title || '—' },
    { key: 'publishedAt', title: '发布时间', minWidth: 128, render: (row) => row.publishedAt ? <DateText format="date" value={row.publishedAt} /> : '—' },
    { key: 'sourceReportTypes', title: '业务来源 / 报表', minWidth: 220, render: (row) => <div>{row.sourceOrigins.length ? <strong>{row.sourceOrigins.join('、')}</strong> : null}<small>{row.sourceReportTypes.join('、') || '—'}</small></div> },
    { key: 'ingestionMethod', title: '上传方式', minWidth: 112, render: (row) => row.ingestionMethod || '导入' },
    { key: 'observationCount', title: '观测数', minWidth: 94, align: 'right', render: (row) => <QuantityText value={row.observationCount} /> },
    { key: 'latestObservedAt', title: '最近更新', minWidth: 168, render: (row) => row.latestObservedAt ? <DateText format="datetime" value={row.latestObservedAt} /> : '—' },
    ...fields.map((definition) => ({ key: `field:${definition.key}`, title: definition.label, minWidth: 144, align: 'right' as const, sensitive: definition.sensitive, render: (row: ContentEntityRow) => { const field = row.fields[definition.key]; return field ? <span title={[field.originPlatform, field.sourceSystem, field.sourceHeader, field.reportType].filter(Boolean).join(' · ') || undefined}>{entityFieldValue(field, result?.canViewSensitiveMetrics === true)}</span> : '—'; } }))
  ], [fields, result?.canViewSensitiveMetrics]);
  const pageCount = Math.max(1, Math.ceil((result?.total ?? 0) / (result?.pageSize || 50)));
  return <section className="content-entity-page" aria-labelledby="content-entity-database-title">
    <SectionHeader title="内容数据库" />
    <div className="content-analysis-controls"><div><strong>内容检索</strong></div><Input aria-label="搜索内容标识或标题" onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="搜索内容标识或标题" value={query} /><Button onClick={() => reload()} variant="secondary">刷新</Button></div>
    {result?.unmatchedFactCount ? <FeedbackNotice tone="warning" title={`${result.unmatchedFactCount} 条记录缺少内容标识`}>部分导入记录缺少内容标识，可在下方来源明细中查看。</FeedbackNotice> : null}
    {result && !result.canViewSensitiveMetrics && fields.some((field) => field.sensitive) ? <FeedbackNotice tone="warning" title="敏感字段已遮罩">投放、金额、订单、ROI 等字段需要内容指标查看权限。</FeedbackNotice> : null}
    {error ? <ErrorState description={error} title="内容数据库无法加载" onRetry={() => reload()} /> : <div className="ds-scrollarea"><DataTable columns={columns} defaultHiddenColumnKeys={['contentId']} density="compact" emptyState={{ title: '暂无内容数据', description: '导入包含内容标识的数据后，将在此展示综合明细。' }} loading={loading} preferenceKey="content.entities.database" rowKey="id" rows={result?.rows ?? []} toolbar={{ densityToggle: true, columnToggle: true, export: { scope: '当前页内容数据库' } }} /></div>}
    <div className="content-pagination"><span>共 <QuantityText value={result?.total ?? 0} /> 条内容；当前第 {result?.page ?? page} / {pageCount} 页</span><div><Button disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)} variant="secondary">上一页</Button><Button disabled={page >= pageCount || loading} onClick={() => setPage((current) => current + 1)} variant="secondary">下一页</Button></div></div>
    <section className="content-unified-video-area"><ImportedFactsTable /></section>
  </section>;
}

function GroupTable({ dashboard, metricAccess, groupBy }: { dashboard?: ContentDashboard; metricAccess: boolean; groupBy: string }) {
  const rows = dashboard?.groupRows ?? [];
  const overlapping = ['accountGroup', 'promotionScene', 'label', 'source'].includes(groupBy);
  const columns: Array<Column<(typeof rows)[number]>> = [{ key: 'label', title: '分组', minWidth: 190, render: (row) => row.label }, { key: 'videoCount', title: '视频数', align: 'right', type: 'quantity', render: (row) => <QuantityText value={row.videoCount} /> }, { key: 'views', title: '播放量', align: 'right', type: 'quantity', render: (row) => quantityMetric(row.views) }, { key: 'interactions', title: '互动量', align: 'right', type: 'quantity', render: (row) => quantityMetric(row.interactions) }, { key: 'paymentRoi', title: '支付 ROI', align: 'right', sensitive: true, render: (row) => metricAccess ? <RatioText value={row.paymentRoi} /> : '—' }, { key: 'adSpendCents', title: '投流消耗', align: 'right', sensitive: true, render: (row) => metricAccess ? <MoneyText precision={0} value={row.adSpendCents == null ? null : row.adSpendCents / 100} /> : '—' }];
  return <div className="content-table-section"><SectionHeader title="分组数据" />{overlapping ? <FeedbackNotice tone="warning" title="部分分组存在重叠">同一视频可能归属于多个场景或标签，各分组小计之和不作为去重总计。</FeedbackNotice> : null}<DataTable columns={columns} density="compact" emptyState={{ title: '暂无可汇总的视频数据' }} preferenceKey="content.groups" rowKey="key" rows={rows} toolbar={{ densityToggle: true, columnToggle: true }} /></div>;
}

function GroupChart({ dashboard, metricAccess }: { dashboard?: ContentDashboard; metricAccess: boolean }) {
  const rows = (dashboard?.groupRows ?? []).slice(0, 12);
  return <div className="content-chart"><SectionHeader title="维度对比" />
    {rows.length ? <EChart ariaLabel={contentGroupChartAriaLabel(metricAccess)} height={260} option={(theme) => ({ aria: { enabled: true, description: metricAccess ? '各分组的播放量与平台支付 ROI 对比；缺失或零消耗分组不计算 ROI。' : '各分组的播放量与视频数对比。' }, color: [theme.brand, theme.palette[4]], grid: { top: 28, right: 52, bottom: 64, left: 48 }, tooltip: { trigger: 'axis' }, xAxis: { type: 'category', data: rows.map((row) => row.label), axisLabel: { color: theme.textMuted, rotate: 32 } }, yAxis: [{ type: 'value', name: '播放量', axisLabel: { color: theme.textMuted } }, { type: 'value', name: metricAccess ? '支付 ROI' : '视频数', axisLabel: { color: theme.textMuted } }], series: [{ name: '播放量', type: 'bar', data: rows.map((row) => optionalContentMetric(row.views)) }, { name: metricAccess ? '支付 ROI' : '视频数', type: 'line', yAxisIndex: 1, data: metricAccess ? rows.map((row) => optionalContentMetric(row.paymentRoi)) : rows.map((row) => row.videoCount), smooth: true }] })} /> : <EmptyState title="暂无可比较的分组" description="导入数据或调整筛选条件后生成维度对比。" />}
  </div>;
}

function VideosTable({ dashboard, rows, total, page, filters, setFilters, metricAccess, onOpen, onPageChange, sort, onSortChange }: { dashboard?: ContentDashboard; rows: ContentVideoRow[]; total: number; page: number; filters: FilterState; setFilters: (value: FilterState) => void; metricAccess: boolean; onOpen: (row: ContentVideoRow) => void; onPageChange: (page: number) => void; sort: SortState; onSortChange: (sort: SortState) => void }) {
  const [savedViews, setSavedViews] = useState<ContentSavedView[]>([]); const [saveName, setSaveName] = useState(''); const [saving, setSaving] = useState(false);
  useEffect(() => { void getContentSavedViews().then((result) => setSavedViews(result.data)).catch(() => undefined); }, []);
  const createView = async () => { if (!saveName.trim()) { notifyApiError(new Error('请输入视图名称。'), '请输入视图名称。', { dedupeKey: 'content-save-view-validation' }); return; } setSaving(true); const operation = beginAppOperation('正在保存视图', { dedupeKey: 'content-save-view' }); try { const result = await createContentSavedView({ name: saveName.trim(), viewKind: 'videos', config: { filters, groupBy: filters.groupBy, sort } }); setSavedViews((current) => [...current, result.data]); setSaveName(''); operation.update({ message: '已保存内容明细视图。', tone: 'success' }); } catch (error) { operation.dismiss(); notifyApiError(error, getApiErrorMessage(error), { dedupeKey: 'content-save-view-failed' }); } finally { setSaving(false); } };
  const metric = (_row: ContentVideoRow, value: number | null | undefined) => quantityMetric(value);
  const columns: Array<Column<ContentVideoRow>> = [
    { key: 'title', title: '视频', minWidth: 270, frozen: 'left', render: (row) => <div className="content-video-title"><span className="content-video-cover">{row.coverUrl ? <img alt="" src={row.coverUrl} /> : <Icons.Video size={15} />}</span><strong>{row.title}</strong></div> },
    { key: 'accountName', title: '账号 / 达人', minWidth: 160, render: (row) => <div>{row.accountName ?? '—'}<small>{row.creatorName ?? ownershipLabel[row.ownership]}</small></div> },
    { key: 'productName', title: '产品', minWidth: 140, render: (row) => row.productName ?? <span className="content-muted">待关联</span> },
    { key: 'promotionScenes', title: '推广场景', minWidth: 170, render: (row) => <span className="content-chip-list">{(row.promotionScenes ?? []).length ? row.promotionScenes?.map((scene) => <i key={scene}>{scene}</i>) : '—'}</span> },
    { key: 'labels', title: '数据标签', minWidth: 160, render: (row) => <span className="content-chip-list content-chip-list--slate">{(row.labels ?? []).length ? row.labels?.map((label) => <i key={label}>{label}</i>) : '—'}</span> },
    { key: 'ownerName', title: '负责人', minWidth: 116, render: (row) => row.ownerName || '未分配' },
    { key: 'reviewStatus', title: '复核状态', minWidth: 104, render: (row) => reviewStatusLabel[row.reviewStatus ?? ''] ?? row.reviewStatus ?? '—' },
    { key: 'promotionStatus', title: '推广状态', minWidth: 104, render: (row) => promotionStatusLabel[row.promotionStatus ?? ''] ?? row.promotionStatus ?? '—' },
    { key: 'publishedAt', title: '发布时间', minWidth: 118, sortable: true, render: (row) => row.publishedAt ? <DateText format="date" value={row.publishedAt} /> : '未发布' },
    { key: 'views', title: '播放量', minWidth: 100, align: 'right', sortable: true, render: (row) => metric(row, row.metrics.views) },
    { key: 'likes', title: '点赞量', minWidth: 96, align: 'right', render: (row) => metric(row, row.metrics.likes) },
    { key: 'comments', title: '评论量', minWidth: 96, align: 'right', render: (row) => metric(row, row.metrics.comments) },
    { key: 'shares', title: '分享量', minWidth: 96, align: 'right', render: (row) => metric(row, row.metrics.shares) },
    { key: 'adSpendCents', title: '投流消耗', minWidth: 108, align: 'right', sensitive: true, render: (row) => metricAccess ? <MoneyText precision={0} value={row.metrics.adSpendCents == null ? null : row.metrics.adSpendCents / 100} /> : '—' },
    { key: 'paymentCents', title: '支付金额', minWidth: 108, align: 'right', sensitive: true, render: (row) => metricAccess ? <MoneyText precision={0} value={row.metrics.paymentCents == null ? null : row.metrics.paymentCents / 100} /> : '—' },
    { key: 'paymentRoi', title: '支付 ROI', minWidth: 100, align: 'right', sensitive: true, sortable: true, render: (row) => metricAccess ? <RatioText value={row.metrics.paymentRoi} /> : '—' },
    { key: 'sourceKinds', title: '数据来源', minWidth: 170, render: (row) => <span className="content-source">{(row.sourceKinds ?? []).map((source) => sourceLabel[source] ?? source).join(' / ') || '待导入'}</span> },
    { key: 'identityStatus', title: '映射', minWidth: 100, render: (row) => <StatusBadge status={row.identityStatus === 'confirmed' ? '已确认' : row.identityStatus === 'pending' ? '待确认' : '未匹配'} /> },
    { key: 'updatedAt', title: '最新更新', minWidth: 156, render: (row) => freshnessText(row.freshness) }
  ];
  const overlapping = ['promotionScene', 'label', 'accountGroup', 'source'].includes(filters.groupBy);
  const applyView = (viewId: string) => { const view = savedViews.find((item) => item.id === viewId); if (!view) return; setFilters({ ...initialFilters(), ...(view.config?.filters as Partial<FilterState>), groupBy: view.config?.groupBy ?? 'product' }); if (view.config.sort) onSortChange(view.config.sort); };
  const builtInViews = useMemo<DataTableBuiltInView[]>(() => {
    const dailyFilters = initialFilters();
    const sourceTraceFilters: FilterState = { ...initialFilters(), dateRange: { from: '', to: '' }, groupBy: 'source' };
    const hasFinancialMetrics = metricAccess && rows.some((row) => row.metrics.adSpendCents != null || row.metrics.paymentCents != null || row.metrics.paymentRoi != null);
    const daily: DataTableBuiltInView = {
      viewId: standardDataTableTaskViewIds.daily,
      name: '日常内容运营',
      layout: {
        columnOrder: ['title', 'accountName', 'productName', 'promotionScenes', 'labels', 'reviewStatus', 'publishedAt', 'views', 'likes', 'identityStatus'],
        hiddenColumnKeys: ['comments', 'shares', 'promotionStatus', 'adSpendCents', 'paymentCents', 'paymentRoi', 'sourceKinds', 'updatedAt'],
        sorts: [{ field: 'publishedAt', direction: 'desc' }]
      },
      filters: dailyFilters
    };
    const amountReview: DataTableBuiltInView = {
      viewId: standardDataTableTaskViewIds.amountReview,
      name: '投流与支付核验',
      layout: {
        columnOrder: ['title', 'accountName', 'productName', 'publishedAt', 'views', 'adSpendCents', 'paymentCents', 'paymentRoi', 'sourceKinds', 'identityStatus'],
        hiddenColumnKeys: ['promotionScenes', 'labels', 'ownerName', 'reviewStatus', 'promotionStatus', 'likes', 'comments', 'shares', 'updatedAt'],
        sorts: [{ field: 'publishedAt', direction: 'desc' }]
      },
      filters: dailyFilters
    };
    const sourceTrace: DataTableBuiltInView = {
      viewId: standardDataTableTaskViewIds.sourceTrace,
      name: '来源追溯',
      layout: {
        columnOrder: ['title', 'accountName', 'productName', 'publishedAt', 'sourceKinds', 'identityStatus', 'updatedAt'],
        hiddenColumnKeys: ['promotionScenes', 'labels', 'ownerName', 'reviewStatus', 'promotionStatus', 'views', 'likes', 'comments', 'shares', 'adSpendCents', 'paymentCents', 'paymentRoi'],
        sorts: [{ field: 'publishedAt', direction: 'desc' }]
      },
      filters: sourceTraceFilters
    };
    return hasFinancialMetrics ? [daily, amountReview, sourceTrace] : [daily, sourceTrace];
  }, [metricAccess, rows]);
  const pageCount = Math.max(1, Math.ceil(total / 50));
  const groupRows = (dashboard?.groupRows ?? []).slice(0, 6);
  return <div className="content-video-table"><div className="content-table-head"><div><SectionHeader title="内容明细" description="一行代表一条已关联视频；表格视图保存列、排序与支持的筛选，不会改变事实数据。" /><Disclosure title={`原内容视图${savedViews.length ? `（${savedViews.length}）` : ''}`}><p className="content-muted">原内容视图保留原有业务筛选和对比维度；表格视图用于保存列、排序和支持的筛选。</p><div className="content-view-actions"><Select ariaLabel="选择原内容视图" onValueChange={applyView} options={[{ value: '', label: '选择原内容视图' }, ...savedViews.map((view) => ({ value: view.id, label: view.name }))]} value="" />{hasPermission('content.manage') ? <><Input aria-label="保存原内容视图名称" onChange={(event) => setSaveName(event.target.value)} placeholder="原内容视图名称" value={saveName} /><Button disabled={saving} leadingIcon={<Icons.BookmarkPlus size={15} />} onClick={() => void createView()} variant="secondary">保存原内容视图</Button></> : null}</div></Disclosure></div><Select ariaLabel="对比维度" onValueChange={(groupBy) => setFilters({ ...filters, groupBy })} options={groupOptions} value={filters.groupBy} /></div>
    {groupRows.length ? <section className="content-dimension-snapshot" aria-label="当前维度概览"><div><strong>当前维度概览</strong><span className="content-dimension-snapshot__hint">基于完整筛选结果，不限于当前页</span></div><div className="ds-scrollarea">{groupRows.map((row) => <article key={row.key}><strong>{row.label}</strong><span className="content-dimension-snapshot__meta">{row.videoCount == null ? '视频计数不可用' : `${row.videoCount} 条内容`} · {row.views == null ? '播放不可用' : `${row.views.toLocaleString('zh-CN')} 播放`}</span></article>)}</div></section> : null}
    {overlapping ? <FeedbackNotice tone="warning" title="当前对比维度存在重叠">已关联视频在表格中仍只出现一行；场景、标签、账号分组和来源的对比小计不可直接相加。</FeedbackNotice> : null}
    <DataTable columns={columns} defaultHiddenColumnKeys={['comments', 'shares', 'promotionStatus', 'updatedAt']} density="compact" emptyState={{ title: '当前筛选条件下没有内容', description: '导入样表或调整筛选条件后，这里会显示已关联视频。' }} filterValue={filters} frozenLeft={1} loading={false} manualFiltering="all" onFilterChange={(value) => setFilters(value as FilterState)} onRowClick={(row) => onOpen(row)} onSortChange={onSortChange} preferenceKey="content.videos.multidimensional" quickSearch={false} rowActivationDescription={(row) => `查看视频 ${row.title} 的详情`} rowKey="id" rows={rows} savedViews={{ builtInViews }} sort={sort} sortMode="single" toolbar={{ densityToggle: true, columnToggle: true, export: { scope: '当前页内容数据' } }} />
    <div className="content-pagination"><span>共 <QuantityText value={total} /> 条已关联视频；当前第 {page} / {pageCount} 页</span><div><Button disabled={page <= 1} onClick={() => onPageChange(page - 1)} variant="secondary">上一页</Button><Button disabled={page >= pageCount} onClick={() => onPageChange(page + 1)} variant="secondary">下一页</Button></div></div>
  </div>;
}

function VideoDrawer({ selectedId, onClose, onSaved, metricAccess, options }: { selectedId: string | null; onClose: () => void; onSaved: () => void; metricAccess: boolean; options: ContentFilterOptions }) {
  const canManage = hasPermission('content.manage');
  const [video, setVideo] = useState<ContentVideoRow | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState<string | null>(null); const [productId, setProductId] = useState(''); const [sceneIds, setSceneIds] = useState<string[]>([]); const [labelIds, setLabelIds] = useState<string[]>([]); const [availableLabels, setAvailableLabels] = useState(options.labels ?? []); const [ownerName, setOwnerName] = useState(''); const [reviewStatus, setReviewStatus] = useState('pending'); const [promotionStatus, setPromotionStatus] = useState('none'); const [note, setNote] = useState(''); const [newLabel, setNewLabel] = useState(''); const [saving, setSaving] = useState(false);
  useEffect(() => { setAvailableLabels(options.labels ?? []); }, [options.labels]);
  useEffect(() => {
    let active = true;
    setVideo(null);
    setError(null);
    if (!selectedId) {
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    void getContentVideo(selectedId).then((result) => {
      if (!active) return;
      setVideo(result.data);
      setProductId(result.data.productId ?? '');
      setSceneIds(result.data.promotionSceneIds ?? []);
      setLabelIds(result.data.labelIds ?? []);
      setOwnerName(result.data.ownerName ?? '');
      setReviewStatus(result.data.reviewStatus ?? 'pending');
      setPromotionStatus(result.data.promotionStatus ?? 'none');
      setNote(result.data.note ?? '');
    }).catch((cause) => {
      if (!active) return;
      setVideo(null);
      setError(getApiErrorMessage(cause));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [selectedId]);
  const save = async () => { if (!video || !canManage) return; setSaving(true); setError(null); try { const result = await patchContentVideo(video.id, { productId: productId || null, sceneIds, labelIds, ownerName, reviewStatus, promotionStatus, note }); setVideo(result.data); onSaved(); } catch (cause) { setError(getApiErrorMessage(cause)); } finally { setSaving(false); } };
  const addLabel = async () => { if (!newLabel.trim() || !canManage) return; try { const result = await createContentLabel(newLabel.trim()); setAvailableLabels((current) => [...current, result.data]); setLabelIds((current) => [...new Set([...current, result.data.id])]); setNewLabel(''); } catch (cause) { setError(getApiErrorMessage(cause)); } };
  const detailAction = { key: 'detail', label: '打开完整分析', onClick: () => video && navigate(`/content/videos/${encodeURIComponent(video.id)}`), variant: 'secondary' as const };
  const footerActions = canManage ? [detailAction, { key: 'save', label: '保存字段', onClick: () => void save(), variant: 'primary' as const, disabled: !video, loading: saving }] : [detailAction];
  const interactionCount = completeInteractionTotal(video?.metrics);
  return <DetailDrawer error={error ? { message: error } : null} footerActions={footerActions} loading={loading} onClose={onClose} open={Boolean(selectedId)} status={video?.status} subtitle={video?.accountName ?? ''} title={video?.title ?? '视频详情'} width="xl">
    {video ? <div className="content-drawer">
      <section>
        <h3>内容与来源</h3>
        <dl><dt>内容类型</dt><dd>{ownershipLabel[video.ownership]}</dd><dt>身份映射</dt><dd><StatusBadge status={identityStatusLabel[video.identityStatus ?? ''] ?? '待确认'} /></dd><dt>来源</dt><dd>{(video.sourceKinds ?? []).map((source) => sourceLabel[source] ?? source).join(' / ') || '暂无来源'}</dd></dl>
        <Disclosure title="查看追溯标识"><dl><dt>系统记录</dt><dd>{video.id}</dd><dt>外部标识</dt><dd>{(video.identities ?? []).map((identity) => `${sourceLabel[identity.source] ?? identity.source}：${identity.externalId}（${identityStatusLabel[identity.status ?? ''] ?? '待确认'}）`).join('；') || '待确认映射'}</dd></dl></Disclosure>
      </section>
      <section><h3>业务字段</h3>{!canManage ? <FeedbackNotice tone="info" title="当前为只读权限">当前账号仅可查看内容字段；如需维护，请联系管理员调整角色权限。</FeedbackNotice> : null}<FormField label="关联产品" hint="修改后，历史指标按最新产品分类查看；变更会保留操作记录。"><Select ariaLabel="关联产品" disabled={!canManage} onValueChange={setProductId} options={[{ value: '', label: '待关联产品' }, ...(options.products ?? []).map((item) => ({ value: item.id, label: item.label }))]} value={productId} /></FormField><FormField label="推广场景（可多选）"><MultiSelect ariaLabel="推广场景" disabled={!canManage} onValueChange={setSceneIds} options={(options.scenes ?? []).map((item) => ({ value: item.id, label: item.label }))} value={sceneIds} /></FormField><FormField label="数据标签（可多选）"><MultiSelect ariaLabel="数据标签" disabled={!canManage} onValueChange={setLabelIds} options={availableLabels.map((item) => ({ value: item.id, label: item.label }))} value={labelIds} /></FormField><div className="content-inline-form"><Input aria-label="新建数据标签" disabled={!canManage} onChange={(event) => setNewLabel(event.target.value)} placeholder="新建数据标签" value={newLabel} /><Button disabled={!canManage} onClick={() => void addLabel()} variant="secondary">新建标签</Button></div><FormField label="负责人"><Input aria-label="负责人" disabled={!canManage} onChange={(event) => setOwnerName(event.target.value)} value={ownerName} /></FormField><FormField label="复盘状态"><Select ariaLabel="复盘状态" disabled={!canManage} onValueChange={setReviewStatus} options={[{ value: 'pending', label: '待复核' }, { value: 'reviewed', label: '已复核' }, { value: 'approved', label: '已复核（历史值）' }]} value={reviewStatus} /></FormField><FormField label="推广状态"><Select ariaLabel="推广状态" disabled={!canManage} onValueChange={setPromotionStatus} options={[{ value: 'pending_mapping', label: '待映射' }, { value: 'none', label: '未投流' }, { value: 'confirmed', label: '已确认' }, { value: 'promoting', label: '投流中' }, { value: 'promoted', label: '已投流' }, { value: 'paused', label: '已暂停' }, { value: 'organic', label: '自然流量' }]} value={promotionStatus} /></FormField><FormField label="运营备注"><Input aria-label="运营备注" disabled={!canManage} onChange={(event) => setNote(event.target.value)} placeholder="记录复盘结论或后续动作" value={note} /></FormField></section>
      <section><h3>核心数据</h3><div className="content-detail-metrics"><span><small>播放量</small><strong>{quantityMetric(video.metrics.views)}</strong></span><span><small>互动量</small><strong>{quantityMetric(interactionCount)}</strong></span><span><small>平台支付 ROI</small><strong>{metricAccess ? <RatioText value={video.metrics.paymentRoi} /> : '—'}</strong></span><span><small>投流消耗</small><strong>{metricAccess ? <MoneyText precision={0} value={video.metrics.adSpendCents == null ? null : video.metrics.adSpendCents / 100} /> : '—'}</strong></span></div><Freshness freshness={video.freshness} /></section>
    </div> : null}
  </DetailDrawer>;
}

// Legacy video detail workflow remains available through the dedicated detail route;
// the /content/videos primary view is now ContentEntityDatabase.
void VideosTable;
void VideoDrawer;

function RankingTable({ dashboard, metricAccess, onOpenVideos }: { dashboard?: ContentDashboard; metricAccess: boolean; onOpenVideos: () => void }) {
  const rows = dashboard?.rankings ?? [];
  const columns: Array<Column<ContentVideoRow>> = [
    { key: 'title', title: '内容', minWidth: 220, render: (row) => <div><strong>{row.title}</strong><small>{row.accountName || '未关联账号'}</small></div> },
    { key: 'views', title: '播放量', align: 'right', render: (row) => quantityMetric(row.metrics.views) },
    { key: 'paymentRoi', title: '支付 ROI', align: 'right', sensitive: true, render: (row) => metricAccess ? <RatioText value={row.metrics.paymentRoi} /> : '—' }
  ];
  return <section className="content-table-section"><div className="content-section-heading"><SectionHeader title="Top 内容" description="按当前筛选范围的播放量排序。" /><Button onClick={onOpenVideos} variant="ghost">查看全部内容 <Icons.ChevronRight size={15} /></Button></div><DataTable columns={columns} density="compact" emptyState={{ title: '暂无可排行的内容', description: '导入内容指标数据后生成排行。' }} preferenceKey="content.analytics.rankings" rowKey="id" rows={rows} toolbar={{ columnToggle: true }} /></section>;
}

function Overview({ dashboard, metricAccess, filters, options, setFilters, onOpenVideos }: { dashboard?: ContentDashboard; metricAccess: boolean; filters: FilterState; options: ContentFilterOptions; setFilters: (next: FilterState) => void; onOpenVideos: () => void }) {
  const [analysisMetric, setAnalysisMetric] = useState<AnalysisMetric>('views');
  const overlapping = ['accountGroup', 'promotionScene', 'label', 'source'].includes(filters.groupBy);
  return <>
    <ImportedFactsAnalysis />
    <section className="content-unified-video-area"><SectionHeader title="已关联视频分析" description="仅统计已确认归属的视频。" />
    <ContentFilters filters={filters} onChange={setFilters} options={options} />
    <div className="content-analysis-controls"><div><strong>分析口径</strong><span className="content-analysis-controls__hint">图表与分组表共享内容筛选；日期当前按发布时间选择内容</span></div><Select ariaLabel="趋势指标" onValueChange={(value) => setAnalysisMetric(value as AnalysisMetric)} options={[{ value: 'views', label: '播放量趋势' }, { value: 'roi', label: '投流与支付 ROI' }]} value={analysisMetric} /><Select ariaLabel="对比维度" onValueChange={(groupBy) => setFilters({ ...filters, groupBy })} options={groupOptions} value={filters.groupBy} /></div>
    <KpiCards dashboard={dashboard} metricAccess={metricAccess} />
    <DashboardMetricContext context={dashboard?.metricContext} />
    <div className="content-overview-grid"><TrendChart dashboard={dashboard} metricAccess={metricAccess} roi={analysisMetric === 'roi'} /><GroupChart dashboard={dashboard} metricAccess={metricAccess} /></div>
    {overlapping ? <FeedbackNotice tone="warning" title="当前对比维度不可相加">同一视频可归属多个分组；支持横向对比，但各分组小计不可直接累加。</FeedbackNotice> : null}
    <div className="content-analysis-lower"><GroupTable dashboard={dashboard} groupBy={filters.groupBy} metricAccess={metricAccess} /><RankingTable dashboard={dashboard} metricAccess={metricAccess} onOpenVideos={onOpenVideos} /></div>
    </section>
  </>;
}

function AccountsPage() {
  const canManage = hasPermission('content.manage');
  const [accounts, setAccounts] = useState<ContentDirectoryRow[]>([]); const [creators, setCreators] = useState<ContentDirectoryRow[]>([]); const [groups, setGroups] = useState<ContentAccountGroup[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null); const [groupName, setGroupName] = useState(''); const [groupAccounts, setGroupAccounts] = useState<string[]>([]); const [editingGroup, setEditingGroup] = useState<ContentAccountGroup | null>(null);
  const reload = useCallback(() => { setLoading(true); setError(null); void Promise.all([getContentAccounts(), getContentAccountGroups()]).then(([directory, accountGroups]) => { setAccounts(directory.data.accounts); setCreators(directory.data.creators); setGroups(accountGroups.data); }).catch((cause) => setError(getApiErrorMessage(cause))).finally(() => setLoading(false)); }, []);
  useEffect(() => { reload(); }, [reload]);
  const saveGroup = async () => { if (!canManage) return; if (!groupName.trim()) { setError('请输入账号分组名称。'); return; } try { if (editingGroup) await patchContentAccountGroup(editingGroup.id, { name: groupName.trim(), accountIds: groupAccounts }); else await createContentAccountGroup({ name: groupName.trim(), accountIds: groupAccounts }); setGroupName(''); setGroupAccounts([]); setEditingGroup(null); reload(); } catch (cause) { setError(getApiErrorMessage(cause)); } };
  const rows = [...accounts, ...creators];
  const columns: Array<Column<ContentDirectoryRow>> = [
    { key: 'name', title: '账号 / 达人', minWidth: 220, render: (row) => <div><strong>{row.name}</strong><small>{row.handle || row.sourceId}</small></div> },
    { key: 'entityKind', title: '对象', minWidth: 94, render: (row) => row.entityKind === 'account' ? '运营账号' : '达人' },
    { key: 'type', title: '类型', minWidth: 132, render: (row) => row.entityKind === 'creator' ? creatorTypeLabel[row.type] ?? row.type : row.type === 'douyin' ? '抖音账号' : row.type },
    { key: 'groups', title: '账号分组', minWidth: 180, render: (row) => row.entityKind === 'creator' ? '不适用' : row.groups.join('、') || '未分组' },
    { key: 'videoCount', title: '视频数', align: 'right', type: 'quantity', render: (row) => <QuantityText value={row.videoCount} /> },
    { key: 'freshnessAt', title: '最近可核验更新', minWidth: 184, render: (row) => freshnessText({ latestAt: row.freshnessAt }, '最近可核验更新') },
    { key: 'status', title: '状态', minWidth: 92, render: (row) => <StatusBadge status={row.status === 'active' ? '启用' : row.status || '待确认'} /> }
  ];
  if (loading) return <LoadingState label="正在加载账号与达人" skeleton={{ rows: 6, variant: 'table' }} />;
  if (error && rows.length === 0) return <ErrorState description={error} title="账号与达人数据无法加载" onRetry={reload} />;
  return <div className="content-entity-page">{!canManage ? <FeedbackNotice tone="info" title="当前为只读权限">当前账号无维护权限，不能新建或调整账号分组。</FeedbackNotice> : null}<section className="content-group-manager"><SectionHeader title="账号分组" /><div className="content-inline-form"><Input aria-label="账号分组名称" disabled={!canManage} onChange={(event) => setGroupName(event.target.value)} placeholder="例如：馥植自营矩阵" value={groupName} /><MultiSelect ariaLabel="分组成员" disabled={!canManage} onValueChange={setGroupAccounts} options={accounts.map((row) => ({ value: row.sourceId, label: row.name }))} placeholder="选择账号成员" value={groupAccounts} /><Button disabled={!canManage} onClick={() => void saveGroup()} variant="primary">{editingGroup ? '保存分组' : '新建分组'}</Button>{editingGroup ? <Button onClick={() => { setEditingGroup(null); setGroupName(''); setGroupAccounts([]); }} variant="ghost">取消</Button> : null}</div><div className="content-group-list">{groups.map((group) => <Button disabled={!canManage} key={group.id} onClick={() => { setEditingGroup(group); setGroupName(group.name); setGroupAccounts(group.accountIds); }} trailingIcon={<Icons.ChevronRight size={15} />} variant="secondary">{group.name}（{group.accountIds.length} 个账号）</Button>)}{groups.length === 0 ? <span className="content-muted">尚未创建账号分组。</span> : null}</div></section><div className="content-table-section"><SectionHeader title="全部账号与达人" description={`${accounts.length} 个运营账号，${creators.length} 个达人；可在总览与分组分析中继续按对象筛选。`} /><DataTable columns={columns} emptyState={{ title: '暂无账号与达人' }} preferenceKey="content.accounts" quickSearch rowKey="id" rows={rows} toolbar={{ densityToggle: true, columnToggle: true }} /></div></div>;
}

function importDateRange(start: string | null, end: string | null) {
  if (start && end) return start === end ? start : `${start} 至 ${end}`;
  return start || end || '未识别';
}

function nextImportStart(lastDataDate: string | null | undefined) {
  if (!lastDataDate || !/^\d{4}-\d{2}-\d{2}$/.test(lastDataDate)) return null;
  const date = new Date(`${lastDataDate}T00:00:00`);
  date.setDate(date.getDate() + 1);
  return dateString(date);
}

function importStatusLabel(status: string) {
  return ({ checked: '待确认', confirmed: '已确认', failed: '校验失败', rejected: '已拒绝', processing: '校验中' } as Record<string, string>)[status] ?? (status || '待确认');
}

function importStatusBadge(status: string) {
  return status === 'confirmed' ? '已确认' : status === 'failed' || status === 'rejected' ? '导入失败' : '待确认';
}

type ContentImportCoverageRow = ContentImportSummary['breakdown'][number] & Record<string, unknown> & { coverageKey: string };

function ImportCoverageBreakdown({ summary }: { summary: ContentImportSummary }) {
  if (summary.breakdown.length === 0) return null;
  const rows: ContentImportCoverageRow[] = summary.breakdown.map((item) => ({ ...item, coverageKey: `${item.originPlatform}:${item.reportType}:${item.reportLevel ?? ''}` }));
  const columns: Array<Column<ContentImportCoverageRow>> = [
    { key: 'originPlatformLabel', title: '来源', minWidth: 150, render: (row) => row.originPlatformLabel || row.originPlatform || '未标注来源' },
    { key: 'reportTypeLabel', title: '报表 / 粒度', minWidth: 220, render: (row) => <div><strong>{row.reportTypeLabel || row.reportType || '未标注报表'}</strong><small>{row.reportLevelLabel || row.reportLevel || '未标注粒度'}</small></div> },
    { key: 'coverageKey', title: '已确认日期边界', minWidth: 172, render: (row) => importDateRange(row.coverageStart, row.coverageEnd) },
    { key: 'lastDataDate', title: '最晚观察日', minWidth: 130, render: (row) => row.lastDataDate || '暂无' },
    { key: 'lastConfirmedAt', title: '最近确认', minWidth: 172, render: (row) => row.lastConfirmedAt ? <DateText format="datetime" value={row.lastConfirmedAt} /> : '暂无' },
    { key: 'nextSuggestedDate', title: '下次建议导入', minWidth: 144, render: (row) => row.nextSuggestedDate ?? nextImportStart(row.lastDataDate) ?? '暂无' },
    { key: 'confirmedRows', title: '记录 / 行数', align: 'right', minWidth: 128, render: (row) => `${row.confirmedBatches} / ${row.confirmedRows.toLocaleString('zh-CN')}` }
  ];
  return <section className="content-import__breakdown" aria-labelledby="content-import-breakdown-title">
    <SectionHeader title="按来源与报表查看" description="每行是一个来源、报表和粒度组合。日期只表示已确认数据的最早和最晚边界，不表示之间每天连续覆盖。" />
    <div className="ds-scrollarea"><DataTable<ContentImportCoverageRow> columns={columns} density="compact" emptyState={{ title: '暂无已确认来源报表' }} preferenceKey="content.import-coverage" rowKey="coverageKey" rows={rows} toolbar={{ densityToggle: true, columnToggle: true }} /></div>
  </section>;
}

type ImportQueueStatus = 'queued' | 'checking' | 'needs_attention' | 'ready' | 'importing' | 'imported' | 'failed';
type RejectedRowsAction = 'import_accepted_rows' | 'remove_and_fix';
type QueuedContentImport = { key: string; file: File; status: ImportQueueStatus; batch?: ContentImportBatch; period: DateRangeValue; rejectedRowsAction: RejectedRowsAction; error?: string };
let importQueueSequence = 0;
const importQueueStatusLabel: Record<ImportQueueStatus, string> = { queued: '排队中', checking: '正在识别', needs_attention: '需要处理', ready: '可导入', importing: '正在导入', imported: '已导入', failed: '失败' };
const importQueueStatusTone = (status: ImportQueueStatus) => status === 'imported' ? '已确认' : status === 'failed' ? '导入失败' : '待确认';
const queueNeedsPeriod = (item: QueuedContentImport) => item.batch?.requiresPeriodConfirmation === true;
const queueRejectedRowCount = (item: QueuedContentImport) => item.batch
  ? item.batch.validation?.rejectedRows?.invalidOrIncompleteRows ?? Math.max(0, item.batch.recordsRejected - item.batch.ignoredSummaryRows)
  : 0;
const queueRejectedRowIssues = (item: QueuedContentImport) => item.batch?.validation?.rejectedRows?.issues ?? [];
const rejectedRowIssueGuidance: Record<string, { label: string; suggestion: string }> = {
  ENTITY_REQUIRED: { label: '缺少业务实体', suggestion: '补齐该行的作品、视频、商品、计划、素材或账号标识后重新上传。' },
  OBSERVATION_DATE_INVALID: { label: '观察日期无效', suggestion: '将日期改为有效的 YYYY-MM-DD 日期；“全部”汇总行不需要处理。' },
  CONTENT_ANALYSIS_METRIC_VALUE_INVALID: { label: '指标值无效', suggestion: '检查数值、百分比或金额单元格，删除非数值字符并确认指标口径。' },
  CONTENT_ANALYSIS_LOGICAL_FACT_DUPLICATE: { label: '重复事实', suggestion: '同一实体和统计日期（或周期）只能保留一行；合并或删除重复行后重新上传。' }
};
function rejectedRowIssueText(code: string) {
  return rejectedRowIssueGuidance[code] ?? { label: '数据校验未通过', suggestion: '检查该行必填实体、日期和指标值，修正后重新上传。' };
}
const queueNeedsAttention = (item: QueuedContentImport) => queueNeedsPeriod(item) || queueRejectedRowCount(item) > 0;
function queueAttentionTitle(item: QueuedContentImport) {
  if (queueNeedsPeriod(item) && queueRejectedRowCount(item) > 0) return '完善导入信息';
  if (queueNeedsPeriod(item)) return '确认统计日期范围';
  return '处理未接受的行';
}

function ManualImportPanel() {
  const [summary, setSummary] = useState<ContentImportSummary | null>(null);
  const [batches, setBatches] = useState<ContentImportBatch[]>([]);
  const [queue, setQueue] = useState<QueuedContentImport[]>([]);
  const [attentionKey, setAttentionKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canManage = hasPermission('content.sync.manage');
  const updateQueueItem = useCallback((key: string, patch: Partial<QueuedContentImport>) => setQueue((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item)), []);
  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [summaryResult, batchResult] = await Promise.all([getContentImportSummary(), getContentImportBatches()]);
      setSummary(summaryResult.data);
      setBatches(batchResult.data);
    } catch (cause) {
      setError(getApiErrorMessage(cause, '导入记录暂时无法加载。'));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const confirmQueued = useCallback(async (item: QueuedContentImport, rejectedRowsAction?: 'import_accepted_rows', replaceOverlappingPeriods?: boolean) => {
    const batch = item.batch;
    if (!batch || !canManage || !batch.canConfirm) return;
    if (batch.requiresPeriodConfirmation && (!item.period.from || !item.period.to)) {
      updateQueueItem(item.key, { status: 'needs_attention', error: '请先确认该文件的统计日期范围。' });
      setAttentionKey(item.key);
      return;
    }
    updateQueueItem(item.key, { status: 'importing', error: undefined });
    const operation = beginAppOperation('正在确认导入', { dedupeKey: `content-import-confirm:${batch.id}` });
    try {
      const body = {
        ...(batch.requiresPeriodConfirmation ? { periodStart: item.period.from, periodEnd: item.period.to } : {}),
        ...(rejectedRowsAction ? { rejectedRowsAction } : {}),
        ...(replaceOverlappingPeriods ? { replaceOverlappingPeriods: true } : {})
      };
      const result = await confirmContentImport(batch.id, body);
      updateQueueItem(item.key, { batch: result.data, status: 'imported', error: undefined });
      operation.update({ message: `已确认 ${result.data.projectedFacts} 条数据，并更新来源记录；可识别视频标识的记录会进入内容多维表。`, tone: 'success' });
      window.dispatchEvent(new CustomEvent('content-import-confirmed', { detail: { batchId: result.data.id } }));
      await reload();
    } catch (cause) {
      operation.dismiss();
      const message = getApiErrorMessage(cause, '确认导入失败，请重试。');
      updateQueueItem(item.key, { status: 'failed', error: message });
      if (cause instanceof ApiError && cause.code === 'CONTENT_IMPORT_PERIOD_OVERLAP') {
        acknowledgement.warning(message, {
          title: '周期窗口会重复计算',
          confirmLabel: '替换重叠窗口并导入',
          dedupeKey: `content-import-period-overlap:${batch.id}`,
          onAcknowledge: (reason) => { if (reason === 'confirm') void confirmQueued(item, rejectedRowsAction, true); }
        });
        return;
      }
      notifyApiError(cause, message, { dedupeKey: `content-import-confirm-error:${batch.id}` });
    }
  }, [canManage, reload, updateQueueItem]);
  const checkQueued = useCallback(async (items: QueuedContentImport[]) => {
    if (!canManage) return;
    setError(null);
    await Promise.all(items.map(async (item) => {
      if (!item.file.name.toLocaleLowerCase().endsWith('.xlsx')) {
        updateQueueItem(item.key, { status: 'failed', error: '仅支持 .xlsx 格式的 Excel 文件。' });
        return;
      }
      updateQueueItem(item.key, { status: 'checking', error: undefined });
      try {
        const result = await checkContentImportFile(item.file);
        const batch = result.data;
        const checked: QueuedContentImport = { ...item, batch, period: { from: '', to: '' }, rejectedRowsAction: 'import_accepted_rows', status: 'ready' };
        if (batch.status === 'confirmed') {
          updateQueueItem(item.key, { batch, status: 'imported', error: undefined });
        } else if (!batch.canConfirm) {
          updateQueueItem(item.key, { batch, status: 'failed', error: batch.warnings.join('；') || '当前文件暂不能导入。' });
        } else if (queueNeedsAttention(checked)) {
          updateQueueItem(item.key, { batch, period: checked.period, rejectedRowsAction: checked.rejectedRowsAction, status: 'needs_attention', error: undefined });
          setAttentionKey((current) => current ?? item.key);
        } else {
          updateQueueItem(item.key, { batch, status: 'ready', error: undefined });
          void confirmQueued(checked);
        }
      } catch (cause) {
        const message = getApiErrorMessage(cause, '文件校验失败，请确认文件格式后重试。');
        updateQueueItem(item.key, { status: 'failed', error: message });
      }
    }));
  }, [canManage, confirmQueued, updateQueueItem]);
  const addFiles = useCallback((files: FileList | File[]) => {
    if (!canManage) return;
    const next = Array.from(files).map((file): QueuedContentImport => ({ key: `content-import-${++importQueueSequence}`, file, status: 'queued', period: { from: '', to: '' }, rejectedRowsAction: 'import_accepted_rows' }));
    if (!next.length) return;
    setQueue((current) => [...current, ...next]);
    void checkQueued(next);
  }, [canManage, checkQueued]);
  const retry = useCallback((item: QueuedContentImport) => { void checkQueued([{ ...item, batch: undefined, status: 'queued', error: undefined }]); }, [checkQueued]);
  const attentionItem = queue.find((item) => item.key === attentionKey) ?? null;
  const activeQueue = queue.some((item) => item.status === 'queued' || item.status === 'checking' || item.status === 'importing');
  const importReadyFiles = useCallback(() => { void Promise.all(queue.filter((item) => item.status === 'ready').map((item) => confirmQueued(item))); }, [confirmQueued, queue]);
  const previewColumns: Array<Column<ContentImportBatch>> = [
    { key: 'originPlatformLabel', title: '来源', minWidth: 130, render: (row) => row.originPlatformLabel || row.originPlatform || '—' },
    { key: 'reportTypeLabel', title: '报表', minWidth: 160, render: (row) => row.reportTypeLabel || row.reportType || '—' },
    { key: 'periodEnd', title: '统计范围', minWidth: 156, render: (row) => importDateRange(row.periodStart ?? row.detectedDateStart, row.periodEnd ?? row.detectedDateEnd) },
    { key: 'recordsAccepted', title: '接受行', align: 'right', type: 'quantity', render: (row) => <QuantityText value={row.recordsAccepted} /> },
    { key: 'status', title: '状态', minWidth: 112, render: (row) => <StatusBadge label={importStatusLabel(row.status)} status={importStatusBadge(row.status)} /> },
    { key: 'confirmedAt', title: '确认时间', minWidth: 172, render: (row) => row.confirmedAt ? <DateText format="datetime" value={row.confirmedAt} /> : '—' }
  ];
  const hasCoverage = Boolean(summary?.lastDataDate);
  const summaryNextDate = summary?.nextSuggestedDate ?? nextImportStart(summary?.lastDataDate);
  return <section className="content-import" aria-labelledby="content-import-title">
    <header className="content-import__header"><div><div className="content-import__title"><Icons.UploadCloud aria-hidden size={22} /><h2 id="content-import-title">手工样表导入</h2></div><p>可一次拖放多个 Excel；系统逐文件识别模板和校验数据，明确无歧义的文件会自动继续导入。</p></div><Button disabled={loading} leadingIcon={<Icons.RefreshCw size={15} />} onClick={() => void reload()} variant="secondary">刷新记录</Button></header>
    {loading ? <LoadingState label="正在加载导入覆盖范围" skeleton={{ rows: 3, variant: 'table' }} /> : error && !summary ? <ErrorState description={error} title="导入记录无法加载" onRetry={() => void reload()} /> : <>
      <section className="content-import__coverage" aria-labelledby="content-import-coverage-title"><div><h3 id="content-import-coverage-title">已确认导入摘要</h3>{hasCoverage ? <p>{importDateRange(summary?.coverageStart ?? null, summary?.coverageEnd ?? null)}<small>最早和最晚日期边界，不代表连续覆盖。</small></p> : <p>暂无已确认数据；校验暂存不会改变覆盖范围。</p>}</div><div><span>最晚观察日</span><strong>{summary?.lastDataDate ?? '暂无'}</strong></div><div><span>最近确认时间</span><strong>{summary?.lastConfirmedAt ? <DateText format="datetime" value={summary.lastConfirmedAt} /> : '暂无'}</strong></div><div><span>已确认记录 / 行数</span><strong>{summary ? `${summary.confirmedBatches} / ${summary.confirmedRows.toLocaleString('zh-CN')}` : '—'}</strong></div>{summaryNextDate ? <div><span>下次建议导入日期</span><strong>{summaryNextDate}</strong></div> : null}</section>
      {summary ? <ImportCoverageBreakdown summary={summary} /> : null}
      {!canManage ? <FeedbackNotice tone="info" title="当前为只读权限">需导入管理权限方可校验或确认；当前仅支持查看已确认范围与历史。</FeedbackNotice> : null}
      <div className="content-import__file content-import__dropzone" onDragOver={(event) => { if (canManage) event.preventDefault(); }} onDrop={(event) => { event.preventDefault(); addFiles(event.dataTransfer.files); }}>
        <FilePicker accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" description="支持上传多个 .xlsx 文件；系统将自动识别来源并校验数据。" disabled={!canManage} disabledReason={canManage ? undefined : '需要内容报表导入管理权限'} label="选择导入文件" multiple onFilesChange={addFiles} required resetLabel="继续选择文件" />
        <div className="content-import__file-actions"><Button disabled={!canManage || activeQueue || queue.length === 0} onClick={() => void checkQueued(queue.filter((item) => item.status === 'queued' || item.status === 'failed'))} variant="secondary">校验文件</Button><Button disabled={!canManage || !queue.some((item) => item.status === 'ready')} onClick={importReadyFiles} variant="primary">导入全部可确认文件</Button><span>{activeQueue ? '正在逐文件校验' : queue.length ? `已加入 ${queue.length} 个文件` : '可拖放多个文件'}</span></div>
      </div>
      {error ? <FeedbackNotice tone="error" title="导入操作未完成">{error}</FeedbackNotice> : null}
      {queue.length ? <section className="content-import__queue" aria-labelledby="content-import-queue-title"><SectionHeader title="文件识别结果" description="各文件独立校验与导入，单个文件失败不影响其他文件。" /><div className="content-import__queue-list ds-scrollarea">{queue.map((item) => { const batch = item.batch; const attention = queueNeedsAttention(item); const imported = item.status === 'imported'; return <article className="content-import__preview" key={item.key}><header><div><h3>{item.file.name}</h3><p>{importQueueStatusLabel[item.status]}</p></div><StatusBadge label={importQueueStatusLabel[item.status]} status={importQueueStatusTone(item.status)} /></header>{batch ? <dl><div><dt>来源平台</dt><dd>{batch.originPlatformLabel || batch.originPlatform || '未识别'}</dd></div><div><dt>报表类型</dt><dd>{batch.reportTypeLabel || batch.reportType || '未识别'}</dd></div><div><dt>报表粒度</dt><dd>{batch.reportLevelLabel || batch.reportLevel || '未识别'}</dd></div><div><dt>识别日期</dt><dd>{importDateRange(batch.detectedDateStart, batch.detectedDateEnd)}</dd></div><div><dt>读取／接受／拒绝</dt><dd>{batch.recordsRead} / {batch.recordsAccepted} / {batch.recordsRejected}</dd></div><div><dt>来源记录</dt><dd>{imported ? batch.projectedFacts : '确认后生成'}</dd></div></dl> : null}{batch?.warnings.length ? <FeedbackNotice tone="warning" title="需要留意">{batch.warnings.join('；')}</FeedbackNotice> : null}{item.error ? <FeedbackNotice tone="error" title={batch ? '当前文件暂不能确认' : '该文件未完成'}><span>{item.error}</span>{batch ? <span>未通过校验的记录不会影响已确认的数据，请根据提示修改文件后重新上传。</span> : null}</FeedbackNotice> : null}{imported ? <p className="content-import__success-detail">该文件已确认并生成 {batch?.projectedFacts ?? 0} 条来源记录；可识别视频标识的记录已进入内容明细。</p> : null}<div className="content-import__confirm">{attention && item.status === 'needs_attention' ? <Button onClick={() => setAttentionKey(item.key)} variant="primary">处理</Button> : null}<Button disabled={item.status !== 'ready'} onClick={() => void confirmQueued(item)} variant="primary">{item.status === 'importing' ? '正在确认' : '确认此文件'}</Button>{item.status === 'failed' ? <Button onClick={() => retry(item)} variant="secondary">重试</Button> : null}{imported ? <><Button onClick={() => navigate('/content/videos')} variant="secondary">查看来源明细</Button><Button onClick={() => navigate('/content')} variant="secondary">查看分析</Button></> : null}<Button disabled={item.status === 'checking' || item.status === 'importing'} onClick={() => setQueue((current) => current.filter((candidate) => candidate.key !== item.key))} variant="ghost">移除</Button><span>{imported ? '导入完成，相关记录已更新。' : attention ? '需要先选择处理方案，系统不会自行猜测。' : item.status === 'ready' ? '已通过校验，可导入。' : '等待系统处理。'}</span></div></article>; })}</div></section> : null}
      <section className="content-import__history" aria-labelledby="content-import-history-title"><SectionHeader title="导入记录" /><DataTable<ContentImportBatch> columns={previewColumns} emptyState={{ title: '暂无导入记录', description: '选择文件并完成校验后，记录会显示在这里。' }} preferenceKey="content.import-history" rowKey="id" rows={batches} toolbar={{ densityToggle: true, columnToggle: true }} /></section>
      <Modal description={attentionItem?.error ?? '请确认统计范围或未接受行的处理方式后再继续。'} onOpenChange={(open) => { if (!open) setAttentionKey(null); }} open={Boolean(attentionItem)} title={attentionItem ? queueAttentionTitle(attentionItem) : '处理导入文件'}>
        {attentionItem ? <div className="content-import__decision"><p>{attentionItem.file.name}</p>{queueNeedsPeriod(attentionItem) ? <FormField label="确认统计日期范围" required hint="未能从文件中识别统计日期范围，请手动指定。"><DatePicker ariaLabel="确认统计日期范围" invalid={!attentionItem.period.from || !attentionItem.period.to} mode="range" onValueChange={(period) => updateQueueItem(attentionItem.key, { period })} value={attentionItem.period} /></FormField> : null}{queueRejectedRowCount(attentionItem) > 0 ? <div className="content-import__rejected-rows"><FormField label="未通过校验的行" hint={`${queueRejectedRowCount(attentionItem)} 行不会进入数据库，请选择处理方式。`}><Select ariaLabel="拒绝行处理策略" onValueChange={(rejectedRowsAction) => updateQueueItem(attentionItem.key, { rejectedRowsAction: rejectedRowsAction as RejectedRowsAction })} options={[{ value: 'import_accepted_rows', label: '仅导入已通过校验的行' }, { value: 'remove_and_fix', label: '移除文件并修改后重试' }]} value={attentionItem.rejectedRowsAction} /></FormField>{queueRejectedRowIssues(attentionItem).length ? <ul aria-label="拒绝行原因和修复建议" className="content-import__rejected-issues">{queueRejectedRowIssues(attentionItem).map((issue) => { const guidance = rejectedRowIssueText(issue.code); return <li key={issue.code}><strong>{guidance.label}</strong><span>（{issue.code}）</span><span>共 {issue.count} 行；样例第 {issue.sampleRowNumbers.join('、')} 行。</span><p>{guidance.suggestion}</p></li>; })}</ul> : <p className="content-import__rejected-fallback">未获取到分类错误摘要；请检查并修改文件后重新上传校验。</p>}</div> : null}<footer className="content-import__decision-actions"><Button onClick={() => setAttentionKey(null)} variant="secondary">稍后处理</Button><Button disabled={queueNeedsPeriod(attentionItem) && (!attentionItem.period.from || !attentionItem.period.to)} onClick={() => { if (queueRejectedRowCount(attentionItem) > 0 && attentionItem.rejectedRowsAction === 'remove_and_fix') { setQueue((current) => current.filter((item) => item.key !== attentionItem.key)); setAttentionKey(null); return; } setAttentionKey(null); void confirmQueued(attentionItem, queueRejectedRowCount(attentionItem) > 0 ? 'import_accepted_rows' : undefined); }} variant="primary">确认并导入</Button></footer></div> : null}
      </Modal>
    </>}
  </section>;
}

function ImportsPage() {
  return <div className="content-import-page"><ManualImportPanel /></div>;
}

function FullDetail({ videoId, metricAccess }: { videoId: string; metricAccess: boolean }) {
  const [video, setVideo] = useState<ContentVideoRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setVideo(null);
    setError(null);
    setLoading(true);
    void getContentVideo(videoId).then((result) => {
      if (active) setVideo(result.data);
    }).catch((cause) => {
      if (!active) return;
      setVideo(null);
      setError(getApiErrorMessage(cause));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [videoId]);
  if (error) return <ErrorState description={error} title="视频分析无法加载" />;
  if (loading || !video) return <LoadingState label="正在加载单视频分析" skeleton={{ rows: 5, variant: 'chart' }} />;
  const dashboard: ContentDashboard = { summary: { videoCount: 1, accountCount: video.accountId ? 1 : 0, views: video.metrics.views, interactions: completeInteractionTotal(video.metrics), paymentRoi: video.metrics.paymentRoi, adSpendCents: video.metrics.adSpendCents, paymentCents: video.metrics.paymentCents }, trend: video.trend ?? [], groupRows: [], rankings: [video], coverageCode: video.metrics.available ? 'partial' : 'not_available' };
  const identities = video.identities ?? [];
  return <><div className="content-backlink"><Button onClick={() => navigate('/content/videos')} variant="ghost">返回内容明细</Button></div><KpiCards dashboard={dashboard} metricAccess={metricAccess} /><div className="content-full-detail"><section><SectionHeader title="视频概况" /><dl><dt>标题</dt><dd>{video.title}</dd><dt>账号</dt><dd>{video.accountName ?? '—'}</dd><dt>达人</dt><dd>{video.creatorName ?? '自营内容'}</dd><dt>产品</dt><dd>{video.productName ?? '待关联'}</dd><dt>推广场景</dt><dd>{(video.promotionScenes ?? []).join('、') || '—'}</dd><dt>数据标签</dt><dd>{(video.labels ?? []).join('、') || '—'}</dd></dl><Disclosure title="查看外部平台标识">{identities.length ? identities.map((identity) => <p key={`${identity.source}-${identity.externalId}`}>{sourceLabel[identity.source] ?? identity.source}：{identity.externalId}（{identityStatusLabel[identity.status ?? ''] ?? '待确认'}）</p>) : '待确认映射'}</Disclosure></section><section><TrendChart dashboard={dashboard} metricAccess={metricAccess} /><TrendChart dashboard={dashboard} metricAccess={metricAccess} roi /><Freshness freshness={video.freshness} /></section></div></>;
}

export function ContentManagementPage({ route }: { route: RouteDefinition }) {
  const mode: ContentPageMode = route.id === 'content-products' ? 'products' : route.id === 'content-videos' ? 'table' : route.id === 'content-accounts' ? 'accounts' : route.id === 'content-imports' ? 'imports' : route.id === 'content-video-detail' ? 'detail' : 'analytics';
  const [taskVideoList, setTaskVideoList] = useState(() => Boolean(contentIdentityStatusFromLocation()));
  const resourceEnabled = mode === 'analytics' || (mode === 'table' && taskVideoList);
  const [filters, setFilters] = useState(initialContentFilters); const [videoPage, setVideoPage] = useState(1); const [videoSort, setVideoSort] = useState<SortState>({ field: 'publishedAt', direction: 'desc' }); const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null); const resource = useContentResource(filters, videoPage, videoSort, resourceEnabled); const metricAccess = resource.canViewMetrics || hasPermission('content.metrics.field.view'); const canView = hasPermission('content.view');
  useEffect(() => {
    if (mode !== 'table') { setTaskVideoList(false); return; }
    const identityStatus = contentIdentityStatusFromLocation();
    if (!identityStatus) { setTaskVideoList(false); return; }
    setTaskVideoList(true);
    setFilters({ ...initialFilters(), identityStatus, dateRange: { from: '', to: '' } });
    setVideoPage(1);
  }, [mode, route.path]);
  const updateFilters = useCallback((next: FilterState) => { setFilters(next); setVideoPage(1); if (mode === 'table' && taskVideoList) syncContentIdentityStatus(next.identityStatus); }, [mode, taskVideoList]);
  if (!canView) return <NoPermissionState requiredPermission="content.view" />;
  const title = mode === 'analytics' ? '内容分析' : mode === 'products' ? '内容产品' : mode === 'table' ? '内容明细' : mode === 'accounts' ? '账号与达人' : mode === 'imports' ? '内容导入' : '单视频分析';
  const description = mode === 'analytics' ? '汇总分析各平台内容的播放、互动与投流转化效果。' : mode === 'products' ? '按产品中心产品分表查看视频、素材和计划，并处理待关联与店品映射。' : mode === 'table' ? '查看和检索各平台内容的综合表现与多维明细数据。' : mode === 'accounts' ? '管理运营账号、合作达人及业务分组。' : mode === 'imports' ? '上传、校验并确认平台官方内容报表。' : '查看单条视频的表现趋势与明细数据。';
  return <main className="content-management"><PageHeader description={description} meta={resourceEnabled ? <Freshness freshness={resource.dashboard?.freshness} /> : undefined} secondaryActions={resourceEnabled ? [{ key: 'refresh', label: '刷新数据', icon: <Icons.RefreshCw size={16} />, onClick: () => void resource.reload(), variant: 'secondary' }] : undefined} title={title} />
    {resource.loading && resourceEnabled ? <LoadingState label="正在汇总内容数据" skeleton={{ rows: 6, variant: 'chart' }} /> : null}{resource.error && resourceEnabled ? <ErrorState description={resource.error} title="内容数据无法加载" onRetry={() => void resource.reload()} /> : null}
    {!resource.loading && !resource.error && mode === 'analytics' ? <Overview dashboard={resource.dashboard} filters={filters} metricAccess={metricAccess} onOpenVideos={() => navigate('/content/videos')} options={resource.options} setFilters={updateFilters} /> : null}
    {mode === 'products' ? <ContentProductWorkbench /> : null}
    {mode === 'table' && taskVideoList ? <><ContextNote title="内容映射任务范围" tone="caution">视频条数与映射状态按同一口径计数；当前任务不限定发布时间。</ContextNote><ContentFilters filters={filters} onChange={updateFilters} options={resource.options} /><VideosTable dashboard={resource.dashboard} filters={filters} metricAccess={metricAccess} onOpen={(row) => setSelectedVideoId(row.id)} onPageChange={setVideoPage} page={videoPage} rows={resource.videos} setFilters={updateFilters} sort={videoSort} onSortChange={setVideoSort} total={resource.videoTotal} /><VideoDrawer metricAccess={metricAccess} onClose={() => setSelectedVideoId(null)} onSaved={() => void resource.reload()} options={resource.options} selectedId={selectedVideoId} /></> : null}
    {mode === 'table' && !taskVideoList ? <ContentEntityDatabase /> : null}
    {mode === 'accounts' ? <AccountsPage /> : null}{mode === 'imports' ? <ImportsPage /> : null}{mode === 'detail' ? <FullDetail metricAccess={metricAccess} videoId={decodeURIComponent(route.path.split('/').pop() ?? '')} /> : null}
  </main>;
}
