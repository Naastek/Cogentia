import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, CheckCircle2, ChevronRight, Database, ExternalLink, KeyRound, Link2, RefreshCw, ShieldCheck, UploadCloud, Video } from 'lucide-react';
import { Button, DataTable, DatePicker, DateText, DetailDrawer, EChart, EmptyState, ErrorState, FeedbackNotice, FormField, Input, KpiCard, LoadingState, MoneyText, MultiSelect, NoPermissionState, PageHeader, QuantityText, RatioText, SectionHeader, SectionNav, Select, StatusBadge, Tabs } from '@ds';
import type { Column, DateRangeValue, SortState } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { checkContentImportFile, confirmContentImport, createContentAccountGroup, createContentLabel, createContentSavedView, getContentAccountGroups, getContentAccounts, getContentDashboard, getContentEntities, getContentFactCatalog, getContentFacts, getContentFactSummary, getContentFilterOptions, getContentImportBatches, getContentImportSummary, getContentSavedViews, getContentSources, getContentSyncRuns, getContentVideo, getContentVideos, patchContentAccountGroup, patchContentVideo, saveContentSourceApplication, type ContentAccountGroup, type ContentDashboard, type ContentDirectoryRow, type ContentEntityPage, type ContentEntityRow, type ContentFactCatalog, type ContentFactMetricDefinition, type ContentFactPage, type ContentFactReportType, type ContentFactSummary, type ContentFilterOptions, type ContentFreshness, type ContentImportBatch, type ContentImportSummary, type ContentSavedView, type ContentSourceWithReadiness, type ContentSyncRun, type ContentVideoRow } from '../../api/services/contentManagement';
import type { RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { hasPermission } from '../../lib/permission';
import { contentFactMetricPresentation, contentFactUnitText, contentGroupChartAriaLabel, contentRoiChartPresentation, optionalContentMetric, optionalContentMetricSeries } from './chartData';
import { contentFieldGroupLabels, contentFieldSummary, type ContentFieldGroup } from './contentFieldCatalog';
import './ContentManagementPage.css';

type ContentPageMode = 'analytics' | 'table' | 'accounts' | 'sources' | 'detail';
type AnalysisMetric = 'views' | 'roi';
type FilterState = { search: string; accountIds: string[]; accountGroupIds: string[]; creatorIds: string[]; ownerIds: string[]; productIds: string[]; scenes: string[]; labels: string[]; ownerships: string[]; reviewStatuses: string[]; promotionStatuses: string[]; sources: string[]; identityStatus: string; dateRange: DateRangeValue; groupBy: string; };

const today = new Date();
const thirtyDaysAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
const dateString = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
const initialFilters = (): FilterState => ({ search: '', accountIds: [], accountGroupIds: [], creatorIds: [], ownerIds: [], productIds: [], scenes: [], labels: [], ownerships: [], reviewStatuses: [], promotionStatuses: [], sources: [], identityStatus: '', dateRange: { from: dateString(thirtyDaysAgo), to: dateString(today) }, groupBy: 'product' });
const ownershipLabel: Record<string, string> = { self_operated: '自营', selected_alliance: '精选联盟', douyin_miniprogram: '小程序推广' };
const sourceLabel: Record<string, string> = { douyin_open: '抖音开放平台', oceanengine: '巨量千川 / DOU+', douyin_shop: '抖店', selected_alliance: '精选联盟', douyin_miniprogram: '小程序推广', manual: '手动导入' };
const reviewStatusLabel: Record<string, string> = { pending: '待复核', reviewed: '已复核', approved: '已复核' };
const promotionStatusLabel: Record<string, string> = { promoting: '投流中', promoted: '已投流', confirmed: '已确认', paused: '已暂停', organic: '自然流量', none: '未投流', pending_mapping: '待映射' };
const identityStatusLabel: Record<string, string> = { confirmed: '已确认映射', pending: '待确认映射', unmatched: '未匹配' };
const creatorTypeLabel: Record<string, string> = { self_operated: '自营创作者', selected_alliance: '精选联盟达人', douyin_miniprogram: '小程序推广达人' };
const groupOptions = [{ value: 'account', label: '账号' }, { value: 'accountGroup', label: '账号分组（有重叠）' }, { value: 'creator', label: '达人' }, { value: 'owner', label: '负责人' }, { value: 'ownershipType', label: '内容类型' }, { value: 'product', label: '产品' }, { value: 'promotionScene', label: '推广场景（有重叠）' }, { value: 'label', label: '数据标签（有重叠）' }, { value: 'reviewStatus', label: '复核状态' }, { value: 'promotionStatus', label: '推广状态' }, { value: 'source', label: '数据来源（有重叠）' }, { value: 'identityStatus', label: '映射状态' }, { value: 'publishedDay', label: '发布时间（按日）' }, { value: 'publishedMonth', label: '发布时间（按月）' }];
const contentWorkspaceTabs = [
  { key: 'analytics', label: '数据分析', href: '/content' },
  { key: 'table', label: '多维表格', href: '/content/videos' },
  { key: 'accounts', label: '账号与达人', href: '/content/accounts' },
  { key: 'sources', label: '数据源与导入', href: '/content/sources' }
];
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
function freshnessText(freshness?: ContentFreshness) { if (!freshness?.latestAt) return freshness?.missingReason ?? '暂无可用同步记录'; return <><span>更新至 </span><DateText format="datetime" value={freshness.latestAt} /></>; }
function Freshness({ freshness }: { freshness?: ContentFreshness }) { const label = freshnessText(freshness); const status = freshness?.status === 'fresh' ? '已更新' : freshness?.status === 'delayed' ? '延迟' : freshness?.status === 'stale' ? '待更新' : '待验证'; return <span className="content-freshness"><StatusBadge status={status} /> <span>{label}</span></span>; }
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
      <Input aria-label="搜索视频" onChange={(event) => update('search', event.target.value)} placeholder="搜索标题、视频 ID、达人" value={filters.search} />
      <DatePicker ariaLabel="内容发布时间范围" mode="range" onValueChange={(value) => update('dateRange', value)} value={filters.dateRange} />
      <MultiSelect ariaLabel="账号筛选" onValueChange={(value) => update('accountIds', value)} options={(options.accounts ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="全部账号" value={filters.accountIds} />
      <MultiSelect ariaLabel="产品筛选" onValueChange={(value) => update('productIds', value)} options={(options.products ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="全部产品" value={filters.productIds} />
      <MultiSelect ariaLabel="数据标签筛选" onValueChange={(value) => update('labels', value)} options={(options.labels ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="全部标签" value={filters.labels} />
      <MultiSelect ariaLabel="数据来源筛选" onValueChange={(value) => update('sources', value)} options={(options.sourceKinds ?? []).map((item) => ({ value: item.id, label: sourceLabel[item.id] ?? item.label }))} placeholder="全部来源" value={filters.sources} />
      <Button onClick={() => onChange(initialFilters())} variant="ghost">清空筛选</Button>
    </div>
    <details className="content-filterbar__advanced">
      <summary>更多筛选{advancedCount ? `（${advancedCount}）` : ''}</summary>
      <div>
        <MultiSelect ariaLabel="账号分组筛选" onValueChange={(value) => update('accountGroupIds', value)} options={(options.accountGroups ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="账号分组" value={filters.accountGroupIds} />
        <MultiSelect ariaLabel="达人筛选" onValueChange={(value) => update('creatorIds', value)} options={(options.creators ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="达人" value={filters.creatorIds} />
        <MultiSelect ariaLabel="负责人筛选" onValueChange={(value) => update('ownerIds', value)} options={(options.owners ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="负责人" value={filters.ownerIds} />
        <MultiSelect ariaLabel="推广场景筛选" onValueChange={(value) => update('scenes', value)} options={(options.scenes ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="推广场景" value={filters.scenes} />
        <MultiSelect ariaLabel="内容类型筛选" onValueChange={(value) => update('ownerships', value)} options={Object.entries(ownershipLabel).map(([value, label]) => ({ value, label }))} placeholder="内容类型" value={filters.ownerships} />
        <MultiSelect ariaLabel="复核状态筛选" onValueChange={(value) => update('reviewStatuses', value)} options={[{ value: 'pending', label: '待复核' }, { value: 'reviewed', label: '已复核' }, { value: 'approved', label: '已通过' }]} placeholder="复核状态" value={filters.reviewStatuses} />
        <MultiSelect ariaLabel="推广状态筛选" onValueChange={(value) => update('promotionStatuses', value)} options={[{ value: 'pending_mapping', label: '待映射' }, { value: 'none', label: '未投流' }, { value: 'confirmed', label: '已确认' }, { value: 'promoting', label: '投流中' }, { value: 'promoted', label: '已推广' }, { value: 'paused', label: '已暂停' }, { value: 'organic', label: '自然流量' }]} placeholder="推广状态" value={filters.promotionStatuses} />
        <Select ariaLabel="映射状态筛选" onValueChange={(value) => update('identityStatus', value)} options={[{ value: '', label: '全部映射状态' }, { value: 'confirmed', label: '已确认映射' }, { value: 'pending', label: '待确认' }, { value: 'unmatched', label: '未匹配' }]} value={filters.identityStatus} />
      </div>
    </details>
    <p className="content-filterbar__hint">日期范围当前按内容发布时间筛选；样表接入后将另设指标观察日期。</p>
  </section>;
}

function KpiCards({ dashboard, metricAccess }: { dashboard?: ContentDashboard; metricAccess: boolean }) {
  const summary = dashboard?.summary;
  const viewsUnavailable = summary?.views == null;
  const interactionsUnavailable = summary?.interactions == null;
  return <div className="content-kpis">
    <KpiCard title="统一视频" value={summary?.videoCount ?? 0}><small className="content-kpi-note">当前筛选范围内的内容对象</small></KpiCard>
    <KpiCard noData={viewsUnavailable} title="播放量" value={summary?.views ?? null}><small className="content-kpi-note">{viewsUnavailable ? '当前筛选结果缺少完整播放数据' : `${summary?.accountCount ?? 0} 个账号`}</small></KpiCard>
    <KpiCard noData={interactionsUnavailable} title="互动量" value={summary?.interactions ?? null}><small className="content-kpi-note">{interactionsUnavailable ? '点赞、评论或分享存在缺失' : '点赞、评论与分享之和'}</small></KpiCard>
    <KpiCard noData={summary?.paymentRoi == null} noPermission={!metricAccess} sensitive title="平台支付 ROI" value={summary?.paymentRoi == null ? null : `${summary.paymentRoi.toFixed(2)}×`}><small className="content-kpi-note">归因支付金额 ÷ 投流消耗</small></KpiCard>
  </div>;
}

function useContentResource(filters: FilterState, videoPage: number, videoSort: SortState, enabled = true) {
  const [dashboard, setDashboard] = useState<ContentDashboard>(); const [videos, setVideos] = useState<ContentVideoRow[]>([]); const [videoTotal, setVideoTotal] = useState(0); const [options, setOptions] = useState<ContentFilterOptions>({}); const [sources, setSources] = useState<ContentSourceWithReadiness[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null); const [canViewMetrics, setCanViewMetrics] = useState(false);
  const reload = useCallback(async () => { if (!enabled) { setLoading(false); return; } setLoading(true); setError(null); const query = buildQuery(filters); const videoQuery = `${query}${query ? '&' : '?'}page=${videoPage}&pageSize=50&sortBy=${encodeURIComponent(videoSort.field)}&sortDirection=${videoSort.direction}`; try { const [dashboardResult, videoResult, optionResult, sourceResult] = await Promise.all([getContentDashboard(query), getContentVideos(videoQuery), getContentFilterOptions(), getContentSources()]); setDashboard(dashboardResult.data); setVideos(videoResult.data.rows); setVideoTotal(videoResult.data.total); setCanViewMetrics(videoResult.data.canViewMetrics === true); setOptions(optionResult.data); setSources(sourceResult.data); } catch (cause) { setError(getApiErrorMessage(cause, '内容数据暂时无法加载。')); } finally { setLoading(false); } }, [enabled, filters, videoPage, videoSort]);
  useEffect(() => { void reload(); }, [reload]); return { dashboard, videos, videoTotal, options, sources, loading, error, canViewMetrics, reload };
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
  return <div className="content-chart"><SectionHeader title={roi ? '支付 ROI 与投流趋势' : '内容表现趋势'} description={roi ? '当前日期筛选只选择发布时间范围内的内容；曲线展示这些内容已导入的全部观察日期。' : '当前日期筛选只选择发布时间范围内的内容；曲线展示这些内容已导入的全生命周期观察趋势。'} />
    {trend.length === 0 ? <EmptyState title="暂无可绘制的趋势" description="导入包含观察日期的样表后，这里会生成真实趋势。" /> : !roi || roiPresentation.showChart ? <EChart ariaLabel={roi ? roiPresentation.ariaLabel ?? '支付 ROI 与投流趋势' : '播放量趋势'} height={286} option={(theme) => ({ aria: { enabled: true, description: roi ? '所选内容在全部已导入观察日期中的支付 ROI、投流消耗与平台归因支付金额趋势；缺失或零消耗日期不计算 ROI。' : '所选发布时间范围内内容在全部已导入观察日期中的播放量趋势。' }, color: roi ? [theme.brand, theme.palette[3], theme.palette[5]] : [theme.brand], grid: { top: 36, right: 24, bottom: 32, left: 48 }, tooltip: { trigger: 'axis' }, xAxis: { type: 'category', data: trend.map((row) => row.date), axisLabel: { color: theme.textMuted } }, yAxis: roi ? [{ type: 'value', name: 'ROI', axisLabel: { color: theme.textMuted } }, { type: 'value', name: '金额', axisLabel: { color: theme.textMuted, formatter: (value: number) => `¥${value / 100 / 10000}万` } }] : { type: 'value', axisLabel: { color: theme.textMuted, formatter: (value: number) => `${value / 10000}万` } }, series: roi ? roiSeries : [{ name: '播放量', type: 'line', smooth: true, areaStyle: { opacity: .12 }, data: trend.map((row) => optionalContentMetric(row.views)) }] })} /> : null}
    {roi && metricAccess && !hasPaymentRoi ? <FeedbackNotice tone="info" title="当前范围暂无可计算 ROI">投流消耗为 0 时，平台支付 ROI 保持未计算，不会显示为 0。</FeedbackNotice> : null}
    {roi && !metricAccess ? <FeedbackNotice tone="warning" title="投流与支付数据受字段权限保护">当前账号没有查看投流消耗、支付金额与 ROI 的权限。</FeedbackNotice> : null}</div>;
}

type FactAnalysisState = { reportType: string; metricKey: string; groupBy: 'date' | 'entity'; dateRange: DateRangeValue; seriesPage: number; };
const initialFactAnalysis = (): FactAnalysisState => ({ reportType: '', metricKey: '', groupBy: 'date', dateRange: { from: '', to: '' }, seriesPage: 1 });
// eslint-disable-next-line react-refresh/only-export-components -- focused regression verifies the catalog selection rule.
export function defaultContentFactReportType(reports: ContentFactReportType[]) { return reports.find((report) => report.factCount > 0) ?? reports[0] ?? null; }
function factValue(value: unknown) { if (value == null) return '—'; if (typeof value === 'number') return <QuantityText value={value} />; if (Array.isArray(value)) return value.map((item) => typeof item === 'object' ? JSON.stringify(item) : String(item)).join('、') || '—'; if (typeof value === 'object') return Object.entries(value as Record<string, unknown>).map(([key, item]) => `${key}: ${typeof item === 'object' ? JSON.stringify(item) : item ?? '—'}`).join('；') || '—'; return String(value); }
function factMetricValue(value: number | null | undefined, unit: string) {
  if (value == null) return '—';
  if (unit === 'cents') return <MoneyText precision={0} value={value / 100} />;
  if (unit === 'percent') return `${(value * 100).toFixed(2)}%`;
  if (unit === 'ratio') return <RatioText value={value} />;
  return <QuantityText value={value} />;
}
function factMetricText(value: number | null | undefined, unit: string) { return contentFactUnitText(value, unit); }
function factGrainLabel(grain: string) {
  if (grain === 'work_snapshot') return '作品快照（待关联作品）';
  if (/period/i.test(grain)) return '统计周期快照';
  if (/material/i.test(grain)) return '素材';
  return grain;
}
function metricCannotAggregate(metric: ContentFactMetricDefinition | null | undefined) { return ['not_additive', 'average', 'none'].includes(metric?.aggregation ?? ''); }
function useImportedFacts(withSummary: boolean) {
  const [catalog, setCatalog] = useState<ContentFactCatalog | null>(null); const [state, setState] = useState<FactAnalysisState>(initialFactAnalysis); const [facts, setFacts] = useState<ContentFactPage | null>(null); const [summary, setSummary] = useState<ContentFactSummary | null>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null);
  useEffect(() => { let active = true; void getContentFactCatalog().then((result) => { if (!active) return; setCatalog(result.data); const report = defaultContentFactReportType(result.data.reportTypes); if (report) setState((current) => ({ ...current, reportType: current.reportType || report.reportType, metricKey: current.metricKey || report.metrics[0]?.key || '', seriesPage: 1 })); }).catch((cause) => active && setError(getApiErrorMessage(cause, '导入事实目录暂时无法加载。'))).finally(() => active && setLoading(false)); return () => { active = false; }; }, []);
  const report = catalog?.reportTypes.find((item) => item.reportType === state.reportType) ?? null; const selectedReportType = report?.reportType;
  useEffect(() => { if (!selectedReportType || !state.metricKey) return; let active = true; setLoading(true); setError(null); const params = { reportType: selectedReportType, dateFrom: state.dateRange.from, dateTo: state.dateRange.to }; const requests = withSummary ? Promise.all([getContentFacts(params), getContentFactSummary({ ...params, metricKey: state.metricKey, groupBy: state.groupBy, page: state.seriesPage, pageSize: 100 })]) : Promise.all([getContentFacts(params), Promise.resolve(null)]); void requests.then(([factResult, summaryResult]) => { if (!active) return; setFacts(factResult.data); setSummary(summaryResult?.data ?? null); }).catch((cause) => active && setError(getApiErrorMessage(cause, '导入事实暂时无法加载。'))).finally(() => active && setLoading(false)); return () => { active = false; }; }, [selectedReportType, state.metricKey, state.groupBy, state.dateRange.from, state.dateRange.to, state.seriesPage, withSummary]);
  const selectReport = (reportType: string) => { const next = catalog?.reportTypes.find((item) => item.reportType === reportType); setState((current) => ({ ...current, reportType, metricKey: next?.metrics[0]?.key ?? '', seriesPage: 1 })); };
  return { catalog, report, state, setState, selectReport, facts, summary, loading, error };
}
function FactContractNotice({ report, summary, canViewSensitiveMetrics }: { report: ContentFactReportType; summary?: ContentFactSummary | null; canViewSensitiveMetrics: boolean }) {
  const selectedMetric = summary?.metric;
  const coverage = summary?.coverage ?? {};
  return <><section className="content-import-facts__contract"><span>来源：{report.originPlatform}</span><span>粒度：{factGrainLabel(report.grain)}</span><span>实体：{report.grain === 'work_snapshot' ? '待关联作品' : report.entityKind}</span><span>映射版本：{String(summary?.selection.mappingVersion ?? '以事实行返回为准')}</span>{selectedMetric ? <span>单位：{selectedMetric.unit}</span> : null}{Object.keys(coverage).length ? <span>覆盖：{String(coverage.label ?? coverage.status ?? '待验证')}</span> : null}</section>{/period/i.test(report.grain) ? <FeedbackNotice tone="info" title="周期快照不作为日趋势">该报表是统计周期事实，按填写的统计周期展示，不会伪装为逐日趋势。</FeedbackNotice> : null}{metricCannotAggregate(selectedMetric) ? <FeedbackNotice tone="warning" title="该比例或 ROI 不可跨行平均">当前选择的指标不具备可加口径，汇总保持“—”；请查看原始事实行或使用后端明确的比率合计口径。</FeedbackNotice> : null}{summary?.warnings.map((warning) => <FeedbackNotice key={warning} tone="warning" title="统计提示">{warning}</FeedbackNotice>)}{report.metrics.some((metric) => metric.sensitive) && !canViewSensitiveMetrics ? <FeedbackNotice tone="warning" title="敏感指标已遮罩">金额、消耗、订单、ROI 与佣金等敏感指标需要 content.metrics.view 权限；无权限时显示为“—”。</FeedbackNotice> : null}</>;
}
function ImportedFactsAnalysis() {
  const { catalog, report, state, setState, selectReport, facts, summary, loading, error } = useImportedFacts(true);
  const metric = report?.metrics.find((item) => item.key === state.metricKey); const periodSnapshot = Boolean(report && /period/i.test(report.grain)); const chartRows = summary?.series ?? [];
  if (error) return <FeedbackNotice tone="warning" title="导入事实分析不可用">{error}</FeedbackNotice>;
  if (!catalog || !report || !metric) return loading ? <LoadingState label="正在加载导入事实分析" skeleton={{ rows: 3, variant: 'chart' }} /> : <EmptyState title="暂无可分析的已确认导入事实" description="确认并完成统一事实映射后，这里会按单一报表口径展示。" />;
  const groupBy = periodSnapshot ? 'entity' : state.groupBy; const presentation = contentFactMetricPresentation(metric.aggregation, metric.sensitive, summary?.canViewSensitiveMetrics === true); const canAggregate = presentation.aggregatable; const canViewMetric = presentation.showValue;
  const pagination = summary?.seriesPagination;
  return <section className="content-import-facts" aria-labelledby="content-import-facts-title"><SectionHeader title="导入事实分析" description="一次只分析一种已映射报表，避免跨报表、跨粒度混算。" /><div className="content-analysis-controls"><div><strong>统一事实口径</strong><span className="content-analysis-controls__hint">观察日期独立于内容发布时间；缺失为“—”，真实 0 保留。</span></div><Select ariaLabel="导入报表" onValueChange={selectReport} options={catalog.reportTypes.map((item) => ({ value: item.reportType, label: `${item.originPlatform} · ${item.label}` }))} value={state.reportType} /><Select ariaLabel="导入指标" onValueChange={(metricKey) => setState({ ...state, metricKey, seriesPage: 1 })} options={report.metrics.map((item) => ({ value: item.key, label: item.label }))} value={state.metricKey} /><Select ariaLabel="导入分组" disabled={periodSnapshot} onValueChange={(nextGroupBy) => setState({ ...state, groupBy: nextGroupBy as 'date' | 'entity', seriesPage: 1 })} options={[{ value: 'date', label: '按观察日期' }, { value: 'entity', label: '按实体' }]} value={groupBy} /><DatePicker ariaLabel="导入事实观察日期范围" mode="range" onValueChange={(dateRange) => setState({ ...state, dateRange, seriesPage: 1 })} value={state.dateRange} /></div><FactContractNotice canViewSensitiveMetrics={summary?.canViewSensitiveMetrics === true} report={report} summary={summary} />{!canAggregate && chartRows.length ? <FeedbackNotice tone="info" title="逐事实、未平均">总计不适用；下图仅展示服务端返回的当前页真实观测值，不对完播率、留存率或其他比例做跨行平均。</FeedbackNotice> : null}<div className="content-overview-grid"><KpiCard noData={!canAggregate || summary?.totals.value == null} sensitive={metric.sensitive} title={metric.label} value={!canAggregate || !canViewMetric ? '—' : factMetricText(summary?.totals.value, metric.unit)}><small className="content-kpi-note">{metric.aggregation} · {summary?.totals.entityCount ?? facts?.total ?? 0} 个事实实体</small></KpiCard><div className="content-chart"><SectionHeader title={periodSnapshot ? `${metric.label}实体分组` : `${metric.label}趋势／分组`} description={periodSnapshot ? '统计周期快照按实体比较，不绘制虚假的逐日趋势。' : groupBy === 'date' ? '按指标观察日期汇总。' : '按同一报表的业务实体汇总。'} />{chartRows.length && presentation.showSeries ? <EChart ariaLabel={`导入事实${metric.label}${groupBy === 'date' ? '趋势' : '分组'}图`} height={286} option={(theme) => ({ aria: { enabled: true, description: `${pagination ? `当前第 ${pagination.page} 页观测。` : ''}单一报表 ${report.label} 的 ${metric.label} ${groupBy === 'date' ? '观察日期趋势' : '实体分组'}。` }, color: [theme.brand], tooltip: { trigger: 'axis', formatter: (items: Array<{ axisValueLabel?: string; value?: number | null }>) => `${items[0]?.axisValueLabel ?? ''}<br/>${metric.label}：${factMetricText(items[0]?.value ?? null, metric.unit)}` }, grid: { top: 32, right: 24, bottom: 54, left: 56 }, xAxis: { type: 'category', data: chartRows.map((row) => row.label), axisLabel: { color: theme.textMuted, rotate: groupBy === 'entity' ? 24 : 0 } }, yAxis: { type: 'value', axisLabel: { color: theme.textMuted, formatter: (value: number) => factMetricText(value, metric.unit) } }, series: [{ name: metric.label, type: groupBy === 'date' ? 'line' : 'bar', smooth: groupBy === 'date', data: chartRows.map((row) => optionalContentMetric(row.value)) }] })} /> : <EmptyState title={canAggregate ? '当前筛选范围暂无可绘制事实' : '暂无逐事实观测值，不能跨行汇总'} />}</div></div>{pagination ? <div className="content-pagination"><span>逐事实观测：当前第 {pagination.page} / {pagination.totalPages || 1} 页，共 <QuantityText value={pagination.total} /> 条；每页最多 {pagination.pageSize} 条。</span><div><Button disabled={loading || pagination.page <= 1} onClick={() => setState((current) => ({ ...current, seriesPage: Math.max(1, pagination.page - 1) }))} variant="secondary">上一页观测</Button><Button disabled={loading || !pagination.hasMore} onClick={() => setState((current) => ({ ...current, seriesPage: pagination.page + 1 }))} variant="secondary">下一页观测</Button></div></div> : null}</section>;
}
function ImportedFactsTable() {
  const { catalog, report, state, setState, selectReport, facts, loading, error } = useImportedFacts(false);
  const columns = useMemo<Array<Column<Record<string, unknown>>>>(() => {
    if (!report) return [];
    const canViewSensitive = facts?.canViewSensitiveMetrics === true;
    const dimensionKeys = new Set(report.dimensions.map((dimension) => dimension.key));
    const attributeKeys = Array.from(new Set((facts?.rows ?? []).flatMap((row) => Object.keys(row.attributes)))).filter((key) => !dimensionKeys.has(key));
    const metricColumns = report.metrics.map((metric) => ({ key: `metric:${metric.key}`, title: metric.label, minWidth: 132, align: 'right' as const, sensitive: metric.sensitive, render: (row: Record<string, unknown>) => metric.sensitive && !canViewSensitive ? '—' : factMetricValue((row.metrics as Record<string, number | null>)[metric.key], metric.unit) }));
    return [
      { key: 'date', title: /period/i.test(report.grain) ? '统计周期' : '观察日期', minWidth: 156, render: (row) => /period/i.test(report.grain) ? `${String((row.period as { start?: string | null }).start ?? '—')} 至 ${String((row.period as { end?: string | null }).end ?? '—')}` : String(row.date ?? '—') },
      { key: 'source', title: '来源', minWidth: 132, render: (row) => factValue(row.source) },
      { key: 'reportType', title: '报表', minWidth: 168, render: (row) => factValue(row.reportType) },
      { key: 'entity', title: report.grain === 'work_snapshot' ? '待关联作品' : report.entityKind, minWidth: 180, render: (row) => factValue(row.entity) },
      ...report.dimensions.map((dimension) => ({ key: `dimension:${dimension.key}`, title: dimension.label, minWidth: 144, render: (row: Record<string, unknown>) => factValue((row.dimensions as Record<string, unknown>)[dimension.key]) })),
      ...metricColumns,
      ...attributeKeys.map((attribute) => ({ key: `attribute:${attribute}`, title: attribute, minWidth: 144, render: (row: Record<string, unknown>) => factValue((row.attributes as Record<string, unknown>)[attribute]) })),
      { key: 'mappingVersion', title: '映射版本', minWidth: 144, render: (row) => factValue(row.mappingVersion) }
    ];
  }, [facts?.canViewSensitiveMetrics, facts?.rows, report]);
  if (error) return <FeedbackNotice tone="warning" title="导入事实表格不可用">{error}</FeedbackNotice>;
  if (!catalog || !report) return loading ? <LoadingState label="正在加载导入事实表格" skeleton={{ rows: 6, variant: 'table' }} /> : null;
  return <section className="content-table-section content-import-facts" aria-labelledby="content-import-facts-table-title"><SectionHeader title="导入事实" description="与“统一视频”主表独立：按单一报表动态展示所有维度、指标和保留属性字段。" /><div className="content-analysis-controls"><div><strong>单一报表视图</strong><span className="content-analysis-controls__hint">不跨报表合并；按指标观察日期筛选。</span></div><Select ariaLabel="事实表报表" onValueChange={selectReport} options={catalog.reportTypes.map((item) => ({ value: item.reportType, label: `${item.originPlatform} · ${item.label}` }))} value={state.reportType} /><DatePicker ariaLabel="事实表观察日期范围" mode="range" onValueChange={(dateRange) => setState({ ...state, dateRange })} value={state.dateRange} /></div><FactContractNotice canViewSensitiveMetrics={facts?.canViewSensitiveMetrics === true} report={report} /><div className="ds-scrollarea"><DataTable columns={columns} density="compact" emptyState={{ title: '当前筛选范围暂无导入事实' }} loading={loading} preferenceKey="content.imported-facts" rowKey="id" rows={(facts?.rows ?? []) as Array<Record<string, unknown>>} toolbar={{ densityToggle: true, columnToggle: true, export: { scope: '当前页导入事实' } }} /></div></section>;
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
    void getContentEntities({ page, pageSize: 50, q: query }).then((response) => { if (active) setResult(response.data); }).catch((cause) => active && setError(getApiErrorMessage(cause, '内容数据库暂时无法加载。'))).finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [page, query]);
  useEffect(() => reload(), [reload]);
  const fields = useMemo(() => result?.fieldDefinitions ?? [], [result?.fieldDefinitions]);
  const columns = useMemo<Array<Column<ContentEntityRow>>>(() => [
    { key: 'platform', title: '平台', minWidth: 112, frozen: 'left', render: (row) => row.platform && row.platform !== 'manual' ? row.platform : (row.sourceOrigins[0] || '未标注平台') },
    { key: 'contentId', title: '内容 ID', minWidth: 188, frozen: 'left', render: (row) => <strong>{row.contentId || '—'}</strong> },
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
    <SectionHeader title="内容数据库" description="一行代表一个已确认的平台内容／视频 ID。后续导入只为同一内容补充字段与观测，不会合并 Excel 文件；业务来源与上传方式分开保留。" />
    <div className="content-analysis-controls"><div><strong>按固定内容 ID 归并</strong><span className="content-analysis-controls__hint">没有显式内容 ID 的事实不会猜测归并，保留在下方来源事实明细。</span></div><Input aria-label="搜索内容 ID 或标题" onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="搜索内容 ID 或标题" value={query} /><Button onClick={() => reload()} variant="secondary">刷新</Button></div>
    {result?.unmatchedFactCount ? <FeedbackNotice tone="warning" title={`${result.unmatchedFactCount} 条来源事实尚未关联内容 ID`}>这些行没有可靠的内容／视频 ID，系统不会根据标题或相似文本猜测合并；可在来源事实明细中审计。</FeedbackNotice> : null}
    {result && !result.canViewSensitiveMetrics && fields.some((field) => field.sensitive) ? <FeedbackNotice tone="warning" title="敏感字段已遮罩">投放、金额、订单、ROI 等字段需要内容指标查看权限。</FeedbackNotice> : null}
    {error ? <ErrorState description={error} title="内容数据库无法加载" onRetry={() => reload()} /> : <div className="ds-scrollarea"><DataTable columns={columns} density="compact" emptyState={{ title: '暂无已关联内容', description: '导入带有明确内容 ID 的数据后，会在这里按 ID 合并字段。' }} loading={loading} preferenceKey="content.entities.database" rowKey="id" rows={result?.rows ?? []} toolbar={{ densityToggle: true, columnToggle: true, export: { scope: '当前页内容数据库' } }} /></div>}
    <div className="content-pagination"><span>共 <QuantityText value={result?.total ?? 0} /> 条内容；当前第 {result?.page ?? page} / {pageCount} 页</span><div><Button disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)} variant="secondary">上一页</Button><Button disabled={page >= pageCount || loading} onClick={() => setPage((current) => current + 1)} variant="secondary">下一页</Button></div></div>
    <section className="content-unified-video-area"><SectionHeader title="来源事实明细" description="审计原始导入行及报表口径；内容数据库负责 ID 归并，分析图表仍按单一来源报表口径生成。" /><ImportedFactsTable /></section>
  </section>;
}

function GroupTable({ dashboard, metricAccess, groupBy }: { dashboard?: ContentDashboard; metricAccess: boolean; groupBy: string }) {
  const rows = dashboard?.groupRows ?? [];
  const overlapping = ['accountGroup', 'promotionScene', 'label', 'source'].includes(groupBy);
  const columns: Array<Column<(typeof rows)[number]>> = [{ key: 'label', title: '分组', minWidth: 190, render: (row) => row.label }, { key: 'videoCount', title: '视频数', align: 'right', type: 'quantity', render: (row) => <QuantityText value={row.videoCount} /> }, { key: 'views', title: '播放量', align: 'right', type: 'quantity', render: (row) => quantityMetric(row.views) }, { key: 'interactions', title: '互动量', align: 'right', type: 'quantity', render: (row) => quantityMetric(row.interactions) }, { key: 'paymentRoi', title: '支付 ROI', align: 'right', sensitive: true, render: (row) => metricAccess ? <RatioText value={row.paymentRoi} /> : '—' }, { key: 'adSpendCents', title: '投流消耗', align: 'right', sensitive: true, render: (row) => metricAccess ? <MoneyText precision={0} value={row.adSpendCents == null ? null : row.adSpendCents / 100} /> : '—' }];
  return <div className="content-table-section"><SectionHeader title="分组数据" description="改变分组字段后，趋势与明细保持同一筛选口径。" />{overlapping ? <FeedbackNotice tone="warning" title="该分组不可相加">同一视频可拥有多个推广场景或数据标签，分组后的总计会重叠，不应与总览直接相加。</FeedbackNotice> : null}<DataTable columns={columns} density="compact" emptyState={{ title: '暂无可汇总的视频数据' }} preferenceKey="content.groups" rowKey="key" rows={rows} toolbar={{ densityToggle: true, columnToggle: true }} /></div>;
}

function GroupChart({ dashboard, metricAccess }: { dashboard?: ContentDashboard; metricAccess: boolean }) {
  const rows = (dashboard?.groupRows ?? []).slice(0, 12);
  return <div className="content-chart"><SectionHeader title="维度对比" description="对当前完整筛选结果聚合，不以多维表当前页代替全量。" />
    {rows.length ? <EChart ariaLabel={contentGroupChartAriaLabel(metricAccess)} height={260} option={(theme) => ({ aria: { enabled: true, description: metricAccess ? '各分组的播放量与平台支付 ROI 对比；缺失或零消耗分组不计算 ROI。' : '各分组的播放量与视频数对比。' }, color: [theme.brand, theme.palette[4]], grid: { top: 28, right: 52, bottom: 64, left: 48 }, tooltip: { trigger: 'axis' }, xAxis: { type: 'category', data: rows.map((row) => row.label), axisLabel: { color: theme.textMuted, rotate: 32 } }, yAxis: [{ type: 'value', name: '播放量', axisLabel: { color: theme.textMuted } }, { type: 'value', name: metricAccess ? '支付 ROI' : '视频数', axisLabel: { color: theme.textMuted } }], series: [{ name: '播放量', type: 'bar', data: rows.map((row) => optionalContentMetric(row.views)) }, { name: metricAccess ? '支付 ROI' : '视频数', type: 'line', yAxisIndex: 1, data: metricAccess ? rows.map((row) => optionalContentMetric(row.paymentRoi)) : rows.map((row) => row.videoCount), smooth: true }] })} /> : <EmptyState title="暂无可比较的分组" description="导入数据或调整筛选条件后生成维度对比。" />}
  </div>;
}

function VideosTable({ dashboard, rows, total, page, filters, setFilters, metricAccess, onOpen, onPageChange, sort, onSortChange }: { dashboard?: ContentDashboard; rows: ContentVideoRow[]; total: number; page: number; filters: FilterState; setFilters: (value: FilterState) => void; metricAccess: boolean; onOpen: (row: ContentVideoRow) => void; onPageChange: (page: number) => void; sort: SortState; onSortChange: (sort: SortState) => void }) {
  const [savedViews, setSavedViews] = useState<ContentSavedView[]>([]); const [saveName, setSaveName] = useState(''); const [saving, setSaving] = useState(false);
  useEffect(() => { void getContentSavedViews().then((result) => setSavedViews(result.data)).catch(() => undefined); }, []);
  const createView = async () => { if (!saveName.trim()) { notifyApiError(new Error('请输入视图名称。'), '请输入视图名称。', { dedupeKey: 'content-save-view-validation' }); return; } setSaving(true); const operation = beginAppOperation('正在保存视图', { dedupeKey: 'content-save-view' }); try { const result = await createContentSavedView({ name: saveName.trim(), viewKind: 'videos', config: { filters, groupBy: filters.groupBy, sort } }); setSavedViews((current) => [...current, result.data]); setSaveName(''); operation.update({ message: '已保存多维表格视图。', tone: 'success' }); } catch (error) { operation.dismiss(); notifyApiError(error, getApiErrorMessage(error), { dedupeKey: 'content-save-view-failed' }); } finally { setSaving(false); } };
  const metric = (_row: ContentVideoRow, value: number | null | undefined) => quantityMetric(value);
  const columns: Array<Column<ContentVideoRow>> = [
    { key: 'title', title: '视频', minWidth: 270, frozen: 'left', render: (row) => <div className="content-video-title"><span className="content-video-cover">{row.coverUrl ? <img alt="" src={row.coverUrl} /> : <Video size={15} />}</span><div><strong>{row.title}</strong><small>{row.id}</small></div></div> },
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
    { key: 'sourceKinds', title: '数据来源', minWidth: 170, render: (row) => <span className="content-source">{(row.sourceKinds ?? []).map((source) => sourceLabel[source] ?? source).join(' / ') || '待同步'}</span> },
    { key: 'identityStatus', title: '映射', minWidth: 100, render: (row) => <StatusBadge status={row.identityStatus === 'confirmed' ? '已确认' : row.identityStatus === 'pending' ? '待确认' : '未匹配'} /> },
    { key: 'updatedAt', title: '最新更新', minWidth: 156, render: (row) => freshnessText(row.freshness) }
  ];
  const overlapping = ['promotionScene', 'label', 'accountGroup', 'source'].includes(filters.groupBy);
  const applyView = (viewId: string) => { const view = savedViews.find((item) => item.id === viewId); if (!view) return; setFilters({ ...initialFilters(), ...(view.config?.filters as Partial<FilterState>), groupBy: view.config?.groupBy ?? 'product' }); if (view.config.sort) onSortChange(view.config.sort); };
  const pageCount = Math.max(1, Math.ceil(total / 50));
  const fieldGroups = (Object.keys(contentFieldGroupLabels) as ContentFieldGroup[]).map(contentFieldSummary);
  const groupRows = (dashboard?.groupRows ?? []).slice(0, 6);
  return <div className="content-video-table"><div className="content-table-head"><div><SectionHeader title="内容多维表格" description="一行始终代表一条统一视频；列偏好、排序与视图不会改变事实数据。" /><div className="content-view-actions"><Select ariaLabel="已保存视图" onValueChange={applyView} options={[{ value: '', label: '选择已保存视图' }, ...savedViews.map((view) => ({ value: view.id, label: view.name }))]} value="" /><Input aria-label="保存视图名称" onChange={(event) => setSaveName(event.target.value)} placeholder="视图名称" value={saveName} /><Button disabled={saving} leadingIcon={<BookmarkPlus size={15} />} onClick={() => void createView()} variant="secondary">保存视图</Button></div></div><Select ariaLabel="对比维度" onValueChange={(groupBy) => setFilters({ ...filters, groupBy })} options={groupOptions} value={filters.groupBy} /></div>
    <div className="content-column-domains ds-scrollarea" aria-label="表格字段域">{fieldGroups.map((group) => <div key={group.group}><strong>{group.label}</strong><span className="content-column-domain__meta">{group.supported} 个当前字段{group.pending ? `，${group.pending} 个待样表` : ''}</span></div>)}</div>
    {groupRows.length ? <section className="content-dimension-snapshot" aria-label="当前维度概览"><div><strong>当前维度概览</strong><span className="content-dimension-snapshot__hint">基于完整筛选结果，不限于当前页</span></div><div className="ds-scrollarea">{groupRows.map((row) => <article key={row.key}><strong>{row.label}</strong><span className="content-dimension-snapshot__meta">{row.videoCount} 条内容 · {row.views == null ? '播放不可用' : `${row.views.toLocaleString('zh-CN')} 播放`}</span></article>)}</div></section> : null}
    {overlapping ? <FeedbackNotice tone="warning" title="当前对比维度存在重叠">统一视频在表格中仍只出现一行；场景、标签、账号分组和来源的对比小计不可直接相加。</FeedbackNotice> : null}
    <DataTable columns={columns} defaultHiddenColumnKeys={['comments', 'shares', 'promotionStatus', 'updatedAt']} density="compact" emptyState={{ title: '当前筛选条件下没有内容', description: '导入样表或调整筛选条件后，这里会显示真实统一视频。' }} frozenLeft={1} loading={false} manualFiltering onRowClick={(row) => onOpen(row)} onSortChange={onSortChange} preferenceKey="content.videos.multidimensional" quickSearch={false} rowActivationDescription={(row) => `查看视频 ${row.title} 的详情`} rowKey="id" rows={rows} sort={sort} sortMode="single" toolbar={{ densityToggle: true, columnToggle: true, export: { scope: '当前页内容数据' } }} />
    <div className="content-pagination"><span>共 <QuantityText value={total} /> 条统一视频；当前第 {page} / {pageCount} 页</span><div><Button disabled={page <= 1} onClick={() => onPageChange(page - 1)} variant="secondary">上一页</Button><Button disabled={page >= pageCount} onClick={() => onPageChange(page + 1)} variant="secondary">下一页</Button></div></div>
  </div>;
}

function VideoDrawer({ selectedId, onClose, onSaved, metricAccess, options }: { selectedId: string | null; onClose: () => void; onSaved: () => void; metricAccess: boolean; options: ContentFilterOptions }) {
  const canManage = hasPermission('content.manage');
  const [video, setVideo] = useState<ContentVideoRow | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState<string | null>(null); const [productId, setProductId] = useState(''); const [sceneIds, setSceneIds] = useState<string[]>([]); const [labelIds, setLabelIds] = useState<string[]>([]); const [availableLabels, setAvailableLabels] = useState(options.labels ?? []); const [ownerName, setOwnerName] = useState(''); const [reviewStatus, setReviewStatus] = useState('pending'); const [promotionStatus, setPromotionStatus] = useState('none'); const [note, setNote] = useState(''); const [newLabel, setNewLabel] = useState(''); const [saving, setSaving] = useState(false);
  useEffect(() => { setAvailableLabels(options.labels ?? []); }, [options.labels]);
  useEffect(() => { if (!selectedId) { setVideo(null); return; } setLoading(true); setError(null); void getContentVideo(selectedId).then((result) => { setVideo(result.data); setProductId(result.data.productId ?? ''); setSceneIds(result.data.promotionSceneIds ?? []); setLabelIds(result.data.labelIds ?? []); setOwnerName(result.data.ownerName ?? ''); setReviewStatus(result.data.reviewStatus ?? 'pending'); setPromotionStatus(result.data.promotionStatus ?? 'none'); setNote(result.data.note ?? ''); }).catch((cause) => setError(getApiErrorMessage(cause))).finally(() => setLoading(false)); }, [selectedId]);
  const save = async () => { if (!video || !canManage) return; setSaving(true); setError(null); try { const result = await patchContentVideo(video.id, { productId: productId || null, sceneIds, labelIds, ownerName, reviewStatus, promotionStatus, note }); setVideo(result.data); onSaved(); } catch (cause) { setError(getApiErrorMessage(cause)); } finally { setSaving(false); } };
  const addLabel = async () => { if (!newLabel.trim() || !canManage) return; try { const result = await createContentLabel(newLabel.trim()); setAvailableLabels((current) => [...current, result.data]); setLabelIds((current) => [...new Set([...current, result.data.id])]); setNewLabel(''); } catch (cause) { setError(getApiErrorMessage(cause)); } };
  const detailAction = { key: 'detail', label: '打开完整分析', onClick: () => video && navigate(`/content/videos/${encodeURIComponent(video.id)}`), variant: 'secondary' as const };
  const footerActions = canManage ? [detailAction, { key: 'save', label: '保存字段', onClick: () => void save(), variant: 'primary' as const, disabled: !video, loading: saving }] : [detailAction];
  const interactionCount = completeInteractionTotal(video?.metrics);
  return <DetailDrawer error={error ? { message: error } : null} footerActions={footerActions} loading={loading} onClose={onClose} open={Boolean(selectedId)} status={video?.status} subtitle={video?.accountName ?? ''} title={video?.title ?? '视频详情'} width="xl">
    {video ? <div className="content-drawer"><section><h3>统一身份与来源</h3><dl><dt>统一视频 ID</dt><dd>{video.id}</dd><dt>内容类型</dt><dd>{ownershipLabel[video.ownership]}</dd><dt>身份映射</dt><dd><StatusBadge status={identityStatusLabel[video.identityStatus ?? ''] ?? '待确认'} /></dd><dt>来源</dt><dd>{(video.sourceKinds ?? []).map((source) => sourceLabel[source] ?? source).join(' / ') || '暂无来源'}</dd></dl></section><section><h3>业务字段</h3>{!canManage ? <FeedbackNotice tone="info" title="当前为只读权限">需要 content.manage 权限才能修改产品、场景、标签和复盘字段。</FeedbackNotice> : null}<label>关联产品（单一当前分类）<Select ariaLabel="关联产品" disabled={!canManage} onValueChange={setProductId} options={[{ value: '', label: '待关联产品' }, ...(options.products ?? []).map((item) => ({ value: item.id, label: item.label }))]} value={productId} /><small className="content-muted">修改后，该统一视频的历史指标按新产品分类查看；变更前后保留审计记录。</small></label><label>推广场景（可多选）<MultiSelect ariaLabel="推广场景" disabled={!canManage} onValueChange={setSceneIds} options={(options.scenes ?? []).map((item) => ({ value: item.id, label: item.label }))} value={sceneIds} /></label><label>数据标签（可多选）<MultiSelect ariaLabel="数据标签" disabled={!canManage} onValueChange={setLabelIds} options={availableLabels.map((item) => ({ value: item.id, label: item.label }))} value={labelIds} /></label><div className="content-inline-form"><Input aria-label="新建数据标签" disabled={!canManage} onChange={(event) => setNewLabel(event.target.value)} placeholder="新建数据标签" value={newLabel} /><Button disabled={!canManage} onClick={() => void addLabel()} variant="secondary">新建标签</Button></div><label>负责人<Input aria-label="负责人" disabled={!canManage} onChange={(event) => setOwnerName(event.target.value)} value={ownerName} /></label><label>复盘状态<Select ariaLabel="复盘状态" disabled={!canManage} onValueChange={setReviewStatus} options={[{ value: 'pending', label: '待复核' }, { value: 'reviewed', label: '已复核' }, { value: 'approved', label: '已复核（历史值）' }]} value={reviewStatus} /></label><label>推广状态<Select ariaLabel="推广状态" disabled={!canManage} onValueChange={setPromotionStatus} options={[{ value: 'pending_mapping', label: '待映射' }, { value: 'none', label: '未投流' }, { value: 'confirmed', label: '已确认' }, { value: 'promoting', label: '投流中' }, { value: 'promoted', label: '已投流' }, { value: 'paused', label: '已暂停' }, { value: 'organic', label: '自然流量' }]} value={promotionStatus} /></label><label>运营备注<Input aria-label="运营备注" disabled={!canManage} onChange={(event) => setNote(event.target.value)} placeholder="记录复盘结论或后续动作" value={note} /></label></section><section><h3>核心数据</h3><div className="content-detail-metrics"><span><small>播放量</small><strong>{quantityMetric(video.metrics.views)}</strong></span><span><small>互动量</small><strong>{quantityMetric(interactionCount)}</strong></span><span><small>平台支付 ROI</small><strong>{metricAccess ? <RatioText value={video.metrics.paymentRoi} /> : '—'}</strong></span><span><small>投流消耗</small><strong>{metricAccess ? <MoneyText precision={0} value={video.metrics.adSpendCents == null ? null : video.metrics.adSpendCents / 100} /> : '—'}</strong></span></div><Freshness freshness={video.freshness} /></section></div> : null}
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
  return <section className="content-table-section"><div className="content-section-heading"><SectionHeader title="Top 内容" description="按当前筛选范围的播放量排序。" /><Button onClick={onOpenVideos} variant="ghost">打开多维表格 <ChevronRight size={15} /></Button></div><DataTable columns={columns} density="compact" emptyState={{ title: '暂无可排行的内容', description: '导入真实指标后生成排名。' }} preferenceKey="content.analytics.rankings" rowKey="id" rows={rows} toolbar={{ columnToggle: true }} /></section>;
}

function SourceCoveragePanel({ dashboard, sources }: { dashboard?: ContentDashboard; sources: ContentSourceWithReadiness[] }) {
  return <section className="content-coverage"><SectionHeader title="数据覆盖与口径" description="连接状态、覆盖范围和字段可用性分别展示；保存密钥不等于已连接。" />
    <div className="content-source-coverage">{sources.map((source) => <article key={source.kind}><div><strong>{source.name}</strong><StatusBadge size="sm" status={sourceStatusLabel(source.status)} /></div><p>{source.coverage || source.description || '暂无覆盖说明'}</p><small>{source.latestAt ? <>更新至 <DateText format="datetime" value={source.latestAt} /></> : '暂无可验证同步记录'}</small></article>)}{sources.length === 0 ? <EmptyState title="暂无数据源状态" description="样表导入或平台配置后显示真实覆盖。" /> : null}</div>
    {(dashboard?.coverage ?? []).map((item) => <FeedbackNotice key={item.label} tone="info" title={`${item.label}：${item.status ?? '待验证'}`}>{item.value}</FeedbackNotice>)}
    <FeedbackNotice tone="warning" title="重叠维度不可相加">账号分组、推广场景、数据标签和数据来源均可能重复包含同一条统一视频。</FeedbackNotice>
  </section>;
}

function Overview({ dashboard, metricAccess, filters, options, sources, setFilters, onOpenVideos }: { dashboard?: ContentDashboard; metricAccess: boolean; filters: FilterState; options: ContentFilterOptions; sources: ContentSourceWithReadiness[]; setFilters: (next: FilterState) => void; onOpenVideos: () => void }) {
  const [analysisMetric, setAnalysisMetric] = useState<AnalysisMetric>('views');
  const overlapping = ['accountGroup', 'promotionScene', 'label', 'source'].includes(filters.groupBy);
  return <>
    <ImportedFactsAnalysis />
    <section className="content-unified-video-area"><SectionHeader title="已完成身份关联的视频分析" description="此区域只统计已进入统一视频模型的内容；其发布时间筛选不影响上方导入事实的观察日期筛选。" />
    <ContentFilters filters={filters} onChange={setFilters} options={options} />
    <div className="content-analysis-controls"><div><strong>分析口径</strong><span className="content-analysis-controls__hint">图表与分组表共享内容筛选；日期当前按发布时间选择内容</span></div><Select ariaLabel="趋势指标" onValueChange={(value) => setAnalysisMetric(value as AnalysisMetric)} options={[{ value: 'views', label: '播放量趋势' }, { value: 'roi', label: '投流与支付 ROI' }]} value={analysisMetric} /><Select ariaLabel="对比维度" onValueChange={(groupBy) => setFilters({ ...filters, groupBy })} options={groupOptions} value={filters.groupBy} /></div>
    <KpiCards dashboard={dashboard} metricAccess={metricAccess} />
    <div className="content-overview-grid"><TrendChart dashboard={dashboard} metricAccess={metricAccess} roi={analysisMetric === 'roi'} /><GroupChart dashboard={dashboard} metricAccess={metricAccess} /></div>
    {overlapping ? <FeedbackNotice tone="warning" title="当前对比维度不可相加">同一条统一视频可能同时属于多个分组；对比可用，但各分组小计之和不能当作总计。</FeedbackNotice> : null}
    <div className="content-analysis-lower"><GroupTable dashboard={dashboard} groupBy={filters.groupBy} metricAccess={metricAccess} /><RankingTable dashboard={dashboard} metricAccess={metricAccess} onOpenVideos={onOpenVideos} /></div>
    <SourceCoveragePanel dashboard={dashboard} sources={sources} />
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
    { key: 'freshnessAt', title: '最近更新', minWidth: 184, render: (row) => freshnessText({ latestAt: row.freshnessAt }) },
    { key: 'status', title: '状态', minWidth: 92, render: (row) => <StatusBadge status={row.status === 'active' ? '启用' : row.status || '待确认'} /> }
  ];
  if (loading) return <LoadingState label="正在加载账号与达人" skeleton={{ rows: 6, variant: 'table' }} />;
  if (error && rows.length === 0) return <ErrorState description={error} title="账号与达人数据无法加载" onRetry={reload} />;
  return <div className="content-entity-page"><FeedbackNotice tone="info" title="账号分组可并行查看">账号可归入多个业务分组；多分组汇总会标记为不可相加。达人按精选联盟与小程序推广分别标识。</FeedbackNotice>{!canManage ? <FeedbackNotice tone="info" title="当前为只读权限">需要 content.manage 权限才能新建或调整账号分组。</FeedbackNotice> : null}<section className="content-group-manager"><SectionHeader title="账号分组" description="选择一个或多个账号建立业务分组；成员重复出现在不同分组时，汇总不相加。" /><div className="content-inline-form"><Input aria-label="账号分组名称" disabled={!canManage} onChange={(event) => setGroupName(event.target.value)} placeholder="例如：馥植自营矩阵" value={groupName} /><MultiSelect ariaLabel="分组成员" disabled={!canManage} onValueChange={setGroupAccounts} options={accounts.map((row) => ({ value: row.sourceId, label: row.name }))} placeholder="选择账号成员" value={groupAccounts} /><Button disabled={!canManage} onClick={() => void saveGroup()} variant="primary">{editingGroup ? '保存分组' : '新建分组'}</Button>{editingGroup ? <Button onClick={() => { setEditingGroup(null); setGroupName(''); setGroupAccounts([]); }} variant="ghost">取消</Button> : null}</div><div className="content-group-list">{groups.map((group) => <Button disabled={!canManage} key={group.id} onClick={() => { setEditingGroup(group); setGroupName(group.name); setGroupAccounts(group.accountIds); }} trailingIcon={<ChevronRight size={15} />} variant="secondary">{group.name}（{group.accountIds.length} 个账号）</Button>)}{groups.length === 0 ? <span className="content-muted">尚未创建账号分组。</span> : null}</div></section><div className="content-table-section"><SectionHeader title="全部账号与达人" description={`${accounts.length} 个运营账号，${creators.length} 个达人；可在总览与分组分析中继续按对象筛选。`} /><DataTable columns={columns} emptyState={{ title: '暂无账号与达人' }} preferenceKey="content.accounts" quickSearch rowKey="id" rows={rows} toolbar={{ densityToggle: true, columnToggle: true }} /></div></div>;
}

const sourceStatusLabel = (status: ContentSourceWithReadiness['status']) => ({
  available: '手工可用',
  connected: '已连接',
  pending_verification: '待验证',
  error: '异常',
  unconfigured: '未配置'
}[status]);

function OfficialGuideLink({ href, label }: { href: string; label: string }) {
  return <a aria-label={`${label}（新窗口打开）`} className="content-sources__official-link" href={href} rel="noopener noreferrer" target="_blank"><span>{label}</span><ExternalLink aria-hidden size={14} /></a>;
}

const connectionTargetLabel: Record<string, string> = {
  douyin_open: '抖音账号',
  oceanengine: '投放账户',
  douyin_shop: '抖店店铺',
  douyin_miniprogram: '抖音小程序'
};

const isDirectPlatformSource = (source: ContentSourceWithReadiness) =>
  source.configuration.mode === 'standalone'
  && source.applicationSetup.configurable
  && source.applicationSetup.ownerSourceKey === source.kind;

type ContentApplicationDraft = { displayName: string; credentialValues: Record<string, string>; editing: boolean; };
function defaultApplicationDraft(source: ContentSourceWithReadiness): ContentApplicationDraft {
  const saved = source.applicationSetup.saved;
  return {
    displayName: saved?.displayName || `${source.name}应用`,
    credentialValues: Object.fromEntries(source.applicationSetup.credentialFields.map((field) => [field.key, !field.secret && saved?.publicIdentifier ? saved.publicIdentifier : ''])),
    editing: !saved
  };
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

function ImportCoverageBreakdown({ summary }: { summary: ContentImportSummary }) {
  if (summary.breakdown.length === 0) return null;
  return <section className="content-import__breakdown" aria-labelledby="content-import-breakdown-title">
    <SectionHeader title="已确认覆盖明细" description="按来源平台、报表类型和报表粒度查看；每项日期范围独立计算。" />
    <div className="content-import__breakdown-grid ds-scrollarea">{summary.breakdown.map((item) => {
      const nextDate = item.nextSuggestedDate ?? nextImportStart(item.lastDataDate);
      return <article key={`${item.originPlatform}:${item.reportType}:${item.reportLevel ?? ''}`}>
        <header><strong>{item.originPlatformLabel || item.originPlatform || '未标注来源'}</strong><span>{item.reportTypeLabel || item.reportType || '未标注报表'}{item.reportLevelLabel ? ` · ${item.reportLevelLabel}` : ''}</span></header>
        <dl><div><dt>已确认范围</dt><dd>{importDateRange(item.coverageStart, item.coverageEnd)}</dd></div><div><dt>最晚数据日期</dt><dd>{item.lastDataDate ?? '暂无'}</dd></div><div><dt>最近确认</dt><dd>{item.lastConfirmedAt ? <DateText format="datetime" value={item.lastConfirmedAt} /> : '暂无'}</dd></div><div><dt>下次建议导入起点</dt><dd>{nextDate ? `${nextDate}（仅供参考）` : '暂无'}</dd></div></dl>
        <small>{item.confirmedBatches} 个已确认批次 · {item.confirmedRows.toLocaleString('zh-CN')} 行</small>
      </article>;
    })}</div>
  </section>;
}

function ManualImportPanel() {
  const [summary, setSummary] = useState<ContentImportSummary | null>(null);
  const [batches, setBatches] = useState<ContentImportBatch[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [checkedBatch, setCheckedBatch] = useState<ContentImportBatch | null>(null);
  const [period, setPeriod] = useState<DateRangeValue>({ from: '', to: '' });
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canManage = hasPermission('content.sync.manage');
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
  const checkFile = async () => {
    if (!selectedFile || !canManage || checking) return;
    setChecking(true);
    setError(null);
    try {
      const result = await checkContentImportFile(selectedFile);
      setCheckedBatch(result.data);
      setPeriod({ from: '', to: '' });
    } catch (cause) {
      setCheckedBatch(null);
      setError(getApiErrorMessage(cause, '文件校验失败，请确认文件格式后重试。'));
    } finally {
      setChecking(false);
    }
  };
  const confirmBatch = async () => {
    if (!checkedBatch || !canManage || confirming || !checkedBatch.canConfirm) return;
    if (checkedBatch.requiresPeriodConfirmation && (!period.from || !period.to)) {
      setError('请先确认该文件的统计日期范围。');
      return;
    }
    setConfirming(true);
    setError(null);
    const operation = beginAppOperation('正在确认导入', { dedupeKey: `content-import-confirm:${checkedBatch.id}` });
    try {
      const result = await confirmContentImport(checkedBatch.id, checkedBatch.requiresPeriodConfirmation ? { periodStart: period.from, periodEnd: period.to } : {});
      setCheckedBatch(result.data);
      setSelectedFile(null);
      setFileInputKey((current) => current + 1);
      operation.update({ message: `该批已确认并生成 ${result.data.projectedFacts} 条分析事实；可在“数据分析”或“多维表格”查看。`, tone: 'success' });
      await reload();
    } catch (cause) {
      operation.dismiss();
      const message = getApiErrorMessage(cause, '确认导入失败，请重试。');
      setError(message);
      notifyApiError(cause, message, { dedupeKey: `content-import-confirm-error:${checkedBatch.id}` });
    } finally {
      setConfirming(false);
    }
  };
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
  const needsPeriod = checkedBatch?.requiresPeriodConfirmation === true;
  const canConfirm = Boolean(checkedBatch?.canConfirm) && canManage && (!needsPeriod || Boolean(period.from && period.to));
  return <section className="content-import" aria-labelledby="content-import-title">
    <header className="content-import__header"><div><div className="content-import__title"><UploadCloud aria-hidden size={22} /><h2 id="content-import-title">手工样表导入</h2></div><p>校验时即在受控原始层暂存原始行并生成行级结果；确认后由服务端投影为可追溯的导入事实，供分析与多维表格使用。</p></div><Button disabled={loading} leadingIcon={<RefreshCw size={15} />} onClick={() => void reload()} variant="secondary">刷新记录</Button></header>
    {loading ? <LoadingState label="正在加载导入覆盖范围" skeleton={{ rows: 3, variant: 'table' }} /> : error && !summary ? <ErrorState description={error} title="导入记录无法加载" onRetry={() => void reload()} /> : <>
      <section className="content-import__coverage" aria-labelledby="content-import-coverage-title"><div><h3 id="content-import-coverage-title">整体已确认范围（仅作参考）</h3>{hasCoverage ? <p>{importDateRange(summary?.coverageStart ?? null, summary?.coverageEnd ?? null)}</p> : <p>暂无已确认数据；校验暂存不会改变覆盖范围。</p>}</div><div><span>最晚已入库数据日期</span><strong>{summary?.lastDataDate ?? '暂无'}</strong></div><div><span>最近导入完成时间</span><strong>{summary?.lastConfirmedAt ? <DateText format="datetime" value={summary.lastConfirmedAt} /> : '暂无'}</strong></div><div><span>已确认批次／行数</span><strong>{summary ? `${summary.confirmedBatches} / ${summary.confirmedRows.toLocaleString('zh-CN')}` : '—'}</strong></div>{summaryNextDate ? <div><span>下次建议导入起点</span><strong>{summaryNextDate}（仅供参考）</strong></div> : null}</section>
      <FeedbackNotice tone="info" title="整体范围不代表每类报表完整">请以“已确认覆盖明细”中对应的来源、报表类型和粒度为准；不同报表的覆盖范围不可相互替代。</FeedbackNotice>
      <FeedbackNotice tone="info" title="校验记录会保留">校验即在受控原始层暂存原始行；待确认和失败记录均作为审计底稿保留，页面不会删除它们。</FeedbackNotice>
      {summary ? <ImportCoverageBreakdown summary={summary} /> : null}
      {!canManage ? <FeedbackNotice tone="info" title="当前为只读权限">需要内容同步管理权限才能校验或确认导入；已确认范围和历史记录仍可查看。</FeedbackNotice> : null}
      <div className="content-import__file"><FormField label="选择导入文件" hint="支持后端已配置的 Excel 文件格式；系统会根据表头识别来源和报表类型。"><input accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="选择导入文件" className="content-import__file-input" disabled={!canManage || checking} key={fileInputKey} onChange={(event) => { setSelectedFile(event.target.files?.[0] ?? null); setCheckedBatch(null); setError(null); setPeriod({ from: '', to: '' }); }} type="file" /></FormField><div className="content-import__file-actions"><Button disabled={!selectedFile || !canManage || checking} onClick={() => void checkFile()} variant="primary">{checking ? '正在校验' : '校验文件'}</Button>{selectedFile ? <span>{selectedFile.name}</span> : <span>尚未选择文件</span>}</div></div>
      {error ? <FeedbackNotice tone="error" title="导入操作未完成">{error}</FeedbackNotice> : null}
      {checkedBatch ? <section className="content-import__preview" aria-labelledby="content-import-preview-title"><header><div><h3 id="content-import-preview-title">文件识别结果</h3><p>{checkedBatch.sourceFilename || selectedFile?.name || '所选文件'}</p></div><StatusBadge label={importStatusLabel(checkedBatch.status)} status={importStatusBadge(checkedBatch.status)} /></header><dl><div><dt>来源平台</dt><dd>{checkedBatch.originPlatformLabel || checkedBatch.originPlatform || '未识别'}</dd></div><div><dt>报表类型</dt><dd>{checkedBatch.reportTypeLabel || checkedBatch.reportType || '未识别'}</dd></div><div><dt>报表粒度</dt><dd>{checkedBatch.reportLevelLabel || checkedBatch.reportLevel || '未识别'}</dd></div><div><dt>识别日期</dt><dd>{importDateRange(checkedBatch.detectedDateStart, checkedBatch.detectedDateEnd)}</dd></div><div><dt>读取／接受／拒绝</dt><dd>{checkedBatch.recordsRead} / {checkedBatch.recordsAccepted} / {checkedBatch.recordsRejected}</dd></div><div><dt>已生成分析事实</dt><dd>{checkedBatch.status === 'confirmed' ? checkedBatch.projectedFacts : '确认后生成'}</dd></div><div><dt>忽略汇总行</dt><dd>{checkedBatch.ignoredSummaryRows}</dd></div></dl>{needsPeriod ? <FormField label="确认统计日期范围" required hint="该文件未能由表头或数据可靠确定统计范围，请在确认导入前补充。"><DatePicker ariaLabel="确认统计日期范围" disabled={!canManage || confirming} invalid={!period.from || !period.to} mode="range" onValueChange={setPeriod} value={period} /></FormField> : null}{checkedBatch.warnings.length ? <FeedbackNotice tone="warning" title="需要留意">{checkedBatch.warnings.join('；')}</FeedbackNotice> : null}<FeedbackNotice tone={checkedBatch.canConfirm || checkedBatch.status === 'confirmed' ? 'info' : 'warning'} title={checkedBatch.status === 'confirmed' ? '该文件已确认' : checkedBatch.canConfirm ? '等待确认标记' : '当前批次不能确认'}>{checkedBatch.status === 'confirmed' ? `系统返回已确认批次，已生成 ${checkedBatch.projectedFacts} 条分析事实；分析事实与原始暂存均保持可追溯。` : checkedBatch.canConfirm ? '校验已在受控原始层暂存该批原始行；确认后会自动进入分析事实、图表和多维表格，并计入覆盖。' : '失败或已拒绝的批次不会影响已确认覆盖；原始审计记录会保留，请根据提示修正文件。'}</FeedbackNotice><div className="content-import__confirm"><Button disabled={!canConfirm || confirming} onClick={() => void confirmBatch()} variant="primary">{confirming ? '正在确认' : '确认此批次'}</Button>{checkedBatch.storageStage === 'raw_confirmed' || checkedBatch.status === 'confirmed' ? <Button onClick={() => navigate('/content')} variant="secondary">查看数据分析</Button> : null}<span>{checkedBatch.storageStage === 'raw_confirmed' || checkedBatch.status === 'confirmed' ? `该批已生成 ${checkedBatch.projectedFacts} 条分析事实，并自动进入图表和多维表格。` : '确认会保留受控原始暂存，并自动生成可追溯分析事实。'}</span></div></section> : null}
      <section className="content-import__history" aria-labelledby="content-import-history-title"><SectionHeader title="导入记录" description="校验、待确认和失败记录均作为审计底稿保留；仅已确认的记录影响上方覆盖范围，页面不会删除记录。" /><DataTable<ContentImportBatch> columns={previewColumns} emptyState={{ title: '暂无导入记录', description: '选择文件并校验后，受控原始暂存与导入记录会显示在这里。' }} preferenceKey="content.import-history" rowKey="id" rows={batches} toolbar={{ densityToggle: true, columnToggle: true }} /></section>
    </>}
  </section>;
}

function SourcesPage() {
  const [sources, setSources] = useState<ContentSourceWithReadiness[]>([]);
  const [runs, setRuns] = useState<ContentSyncRun[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [applicationDrafts, setApplicationDrafts] = useState<Record<string, ContentApplicationDraft>>({});
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingSourceKeys, setSavingSourceKeys] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const canManageApplication = hasPermission('content.sync.manage') && hasPermission('integration.credentials.manage');
  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sourceResult, runResult] = await Promise.all([getContentSources(), getContentSyncRuns()]);
      const connectableSources = sourceResult.data.filter(isDirectPlatformSource);
      setSources(sourceResult.data);
      setRuns(runResult.data);
      setSelectedKey((current) => connectableSources.some((source) => source.kind === current) ? current : (connectableSources[0]?.kind ?? ''));
    } catch (cause) {
      setError(getApiErrorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const platformSources = sources.filter(isDirectPlatformSource);
  const selectedSource = platformSources.find((source) => source.kind === selectedKey) ?? null;
  const selectedDraft = selectedSource ? applicationDrafts[selectedSource.kind] ?? defaultApplicationDraft(selectedSource) : null;
  const updateApplicationDraft = (source: ContentSourceWithReadiness, update: (current: ContentApplicationDraft) => ContentApplicationDraft) => {
    setApplicationDrafts((current) => ({ ...current, [source.kind]: update(current[source.kind] ?? defaultApplicationDraft(source)) }));
  };
  const clearApplicationDraft = (sourceKey: string) => {
    setApplicationDrafts((current) => {
      if (!(sourceKey in current)) return current;
      const next = { ...current };
      delete next[sourceKey];
      return next;
    });
  };
  const setSourceFormError = (sourceKey: string, message: string | null) => {
    setFormErrors((current) => {
      if (message) return { ...current, [sourceKey]: message };
      if (!(sourceKey in current)) return current;
      const next = { ...current };
      delete next[sourceKey];
      return next;
    });
  };
  const saveApplication = async () => {
    if (!selectedSource || !canManageApplication || savingSourceKeys.has(selectedSource.kind)) return;
    const draft = selectedDraft ?? defaultApplicationDraft(selectedSource);
    const requiredMissing = selectedSource.applicationSetup.credentialFields.find((field) => field.required && !draft.credentialValues[field.key]?.trim());
    if (!draft.displayName.trim()) {
      setSourceFormError(selectedSource.kind, '请输入应用名称。');
      return;
    }
    if (requiredMissing) {
      setSourceFormError(selectedSource.kind, `请输入${requiredMissing.label}。`);
      return;
    }
    const sourceKey = selectedSource.kind;
    setSavingSourceKeys((current) => new Set(current).add(sourceKey));
    setSourceFormError(sourceKey, null);
    const operation = beginAppOperation('正在保存应用资料', { dedupeKey: `content-source-application:${sourceKey}` });
    try {
      await saveContentSourceApplication(sourceKey, { displayName: draft.displayName.trim(), fields: draft.credentialValues });
      operation.update({ message: '应用资料已安全保存。', tone: 'success' });
      clearApplicationDraft(sourceKey);
      await reload();
    } catch (cause) {
      operation.dismiss();
      const message = getApiErrorMessage(cause, '应用资料暂时无法保存，请重试。');
      setSourceFormError(sourceKey, message);
      notifyApiError(cause, message, { dedupeKey: `content-source-application-error:${sourceKey}` });
    } finally {
      setSavingSourceKeys((current) => {
        const next = new Set(current);
        next.delete(sourceKey);
        return next;
      });
    }
  };
  if (loading) return <div className="content-sources"><ManualImportPanel /><LoadingState label="正在加载平台连接" skeleton={{ rows: 4, variant: 'chart' }} /></div>;
  if (error) return <div className="content-sources"><ManualImportPanel /><ErrorState description={error} title="平台连接无法加载" onRetry={() => void reload()} /></div>;
  if (!selectedSource) return <div className="content-sources"><ManualImportPanel /><EmptyState title="暂无平台授权配置" description="这不影响后续通过样表导入内容数据。" /></div>;
  const setup = selectedSource.applicationSetup;
  const savedApplication = setup.saved;
  const draft = selectedDraft ?? defaultApplicationDraft(selectedSource);
  const applicationReady = setup.credentialConfigured;
  const saving = savingSourceKeys.has(selectedSource.kind);
  const formError = formErrors[selectedSource.kind] ?? null;
  const publicField = setup.credentialFields.find((field) => !field.secret);
  const targetLabel = connectionTargetLabel[selectedSource.kind] ?? '平台账号';
  const capabilities = [...new Set([
    ...selectedSource.dataCoverage.scopes.map((scope) => scope.label),
    ...selectedSource.configuration.includedCapabilities
  ])];
  const selectedRuns = runs.filter((run) => run.sourceKind === selectedSource.kind);
  const columns: Array<Column<ContentSyncRun>> = [
    { key: 'status', title: '结果', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'startedAt', title: '开始时间', render: (row) => row.startedAt ? <DateText format="datetime" value={row.startedAt} /> : '—' },
    { key: 'summary', title: '说明', render: (row) => row.summary ?? '—' }
  ];
  return <div className="content-sources">
    <ManualImportPanel />
    <div className="content-sources__workspace">
      <aside className="content-sources__directory" aria-label="平台授权">
        <SectionHeader title="平台授权（可选）" description="平台授权与样表导入是两条独立路径。" />
        <SectionNav active={selectedSource.kind} ariaLabel="平台授权" className="content-sources__source-nav" items={platformSources.map((source) => ({
          key: source.kind,
          label: source.name,
          meta: <StatusBadge size="sm" status={sourceStatusLabel(source.status)} />
        }))} onChange={setSelectedKey} />
      </aside>
      <section className="content-sources__detail" aria-labelledby="selected-source-title">
        <header className="content-sources__detail-header">
          <div className="content-sources__source-title"><Database aria-hidden="true" size={24} /><div><h2 id="selected-source-title">{selectedSource.name}</h2><p>{selectedSource.description}</p></div></div>
          <div className="content-sources__source-status"><StatusBadge status={sourceStatusLabel(selectedSource.status)} /><Button leadingIcon={<RefreshCw size={15} />} onClick={() => void reload()} variant="secondary">刷新</Button></div>
        </header>

        <section className="content-sources__application" aria-labelledby="content-source-application-title">
          <header><div><KeyRound aria-hidden size={20} /><div><h3 id="content-source-application-title">应用资料</h3><p>{setup.applicationLabel}</p></div></div>{applicationReady ? <StatusBadge status="已保存" /> : <StatusBadge label="未填写" status="pending" />}</header>
          {applicationReady && !savedApplication ? <div className="content-sources__application-summary"><p>应用资料已由管理员保存。</p></div> : savedApplication && !draft.editing ? <div className="content-sources__application-summary">
            <dl><div><dt>应用名称</dt><dd>{savedApplication.displayName}</dd></div><div><dt>{publicField?.label || '应用标识'}</dt><dd>{savedApplication.publicIdentifier}</dd></div><div><dt>密钥</dt><dd>已安全保存</dd></div></dl>
            <Button disabled={!canManageApplication} onClick={() => updateApplicationDraft(selectedSource, (current) => ({ ...current, editing: true }))} variant="secondary">更新应用资料</Button>
          </div> : <div className="content-sources__application-form">
            <FormField label="应用名称" required><Input aria-label="应用名称" disabled={!canManageApplication || saving} maxLength={80} onChange={(event) => { updateApplicationDraft(selectedSource, (current) => ({ ...current, displayName: event.target.value })); setSourceFormError(selectedSource.kind, null); }} placeholder={`例如：${selectedSource.name}正式应用`} value={draft.displayName} /></FormField>
            {setup.credentialFields.map((field) => <FormField hint={field.help || undefined} key={field.key} label={field.label} required={field.required}><Input aria-label={field.label} autoComplete={field.secret ? 'new-password' : 'off'} disabled={!canManageApplication || saving} maxLength={512} onChange={(event) => { updateApplicationDraft(selectedSource, (current) => ({ ...current, credentialValues: { ...current.credentialValues, [field.key]: event.target.value } })); setSourceFormError(selectedSource.kind, null); }} placeholder={field.placeholder} type={field.secret ? 'password' : 'text'} value={draft.credentialValues[field.key] ?? ''} /></FormField>)}
            {formError ? <p className="content-sources__form-error" role="alert">{formError}</p> : null}
            <div className="content-sources__application-actions"><Button disabled={!canManageApplication || saving || !setup.configurable} leadingIcon={<ShieldCheck size={16} />} onClick={() => void saveApplication()} variant="primary">{saving ? '正在保存' : savedApplication ? '保存并替换密钥' : '保存应用资料'}</Button>{savedApplication ? <Button disabled={saving} onClick={() => clearApplicationDraft(selectedSource.kind)} variant="ghost">取消</Button> : null}<span>密钥会加密保存，保存后不再显示。</span></div>
          </div>}
          {!canManageApplication ? <FeedbackNotice tone="info" title="需要管理员权限">应用密钥只能由具备凭据管理权限的管理员保存或更换。</FeedbackNotice> : null}
        </section>

        <ol className="content-sources__connection-steps" aria-label="连接步骤">
          <li data-state={applicationReady ? 'complete' : 'current'}><span>{applicationReady ? <CheckCircle2 aria-hidden size={18} /> : '1'}</span><div><strong>填写应用资料</strong><small>{applicationReady ? '已完成' : `填写${setup.credentialFields.map((field) => field.label).join(' 和 ')}`}</small></div></li>
          <li data-state={applicationReady ? 'current' : 'pending'}><span>2</span><div><strong>授权{targetLabel}</strong><small>{applicationReady ? '授权功能暂不可用' : '先保存应用资料'}</small></div><Button disabled leadingIcon={<Link2 size={16} />} variant="secondary">连接{targetLabel}</Button></li>
          <li data-state="pending"><span>3</span><div><strong>验证并同步</strong><small>授权成功并通过数据验证后自动开始</small></div></li>
        </ol>

        <section className="content-sources__data" aria-labelledby="content-source-data-title"><h3 id="content-source-data-title">申请通过后可读取</h3><ul>{capabilities.map((capability) => <li key={capability}>{capability}</li>)}</ul></section>

        <details className="content-sources__notes"><summary><span>帮助</span><ChevronRight aria-hidden size={18} /></summary><p>{selectedSource.configuration.summary}</p>{selectedSource.configuration.officialReference ? <OfficialGuideLink href={selectedSource.configuration.officialReference.url} label="查看官方接入说明" /> : null}</details>
      </section>
    </div>
    {selectedRuns.length ? <details className="content-sources__sync-records"><summary><span><strong>同步记录</strong><small>{selectedRuns.length} 条记录</small></span><ChevronRight aria-hidden="true" size={18} /></summary><DataTable<ContentSyncRun> columns={columns} density="compact" preferenceKey={`content.sync-runs.${selectedSource.kind}`} rowKey="id" rows={selectedRuns} toolbar={{ densityToggle: true }} /></details> : null}
  </div>;
}

function FullDetail({ videoId, metricAccess }: { videoId: string; metricAccess: boolean }) { const [video, setVideo] = useState<ContentVideoRow | null>(null); const [error, setError] = useState<string | null>(null); useEffect(() => { void getContentVideo(videoId).then((result) => setVideo(result.data)).catch((cause) => setError(getApiErrorMessage(cause))); }, [videoId]); if (error) return <ErrorState description={error} title="视频分析无法加载" />; if (!video) return <LoadingState label="正在加载单视频分析" skeleton={{ rows: 5, variant: 'chart' }} />; const dashboard: ContentDashboard = { summary: { videoCount: 1, accountCount: video.accountId ? 1 : 0, views: video.metrics.views, interactions: completeInteractionTotal(video.metrics), paymentRoi: video.metrics.paymentRoi, adSpendCents: video.metrics.adSpendCents, paymentCents: video.metrics.paymentCents }, trend: video.trend ?? [], groupRows: [], rankings: [video], coverageCode: video.metrics.available ? 'partial' : 'not_available' }; return <><div className="content-backlink"><Button onClick={() => navigate('/content/videos')} variant="ghost">返回多维表格</Button></div><KpiCards dashboard={dashboard} metricAccess={metricAccess} /><div className="content-full-detail"><section><SectionHeader title="视频概况" /><dl><dt>标题</dt><dd>{video.title}</dd><dt>账号</dt><dd>{video.accountName ?? '—'}</dd><dt>达人</dt><dd>{video.creatorName ?? '自营内容'}</dd><dt>产品</dt><dd>{video.productName ?? '待关联'}</dd><dt>推广场景</dt><dd>{(video.promotionScenes ?? []).join('、') || '—'}</dd><dt>数据标签</dt><dd>{(video.labels ?? []).join('、') || '—'}</dd><dt>外部身份</dt><dd>{(video.identities ?? []).map((identity) => `${sourceLabel[identity.source] ?? identity.source}：${identity.externalId}（${identityStatusLabel[identity.status ?? ''] ?? '待确认'}）`).join('；') || '待确认映射'}</dd></dl></section><section><TrendChart dashboard={dashboard} metricAccess={metricAccess} /><TrendChart dashboard={dashboard} metricAccess={metricAccess} roi /><Freshness freshness={video.freshness} /></section></div></>; }

export function ContentManagementPage({ route }: { route: RouteDefinition }) {
  const mode: ContentPageMode = route.id === 'content-videos' ? 'table' : route.id === 'content-accounts' ? 'accounts' : route.id === 'content-sources' ? 'sources' : route.id === 'content-video-detail' ? 'detail' : 'analytics';
  const resourceEnabled = mode === 'analytics';
  const [filters, setFilters] = useState(initialFilters); const [videoPage, setVideoPage] = useState(1); const [videoSort] = useState<SortState>({ field: 'publishedAt', direction: 'desc' }); const resource = useContentResource(filters, videoPage, videoSort, resourceEnabled); const metricAccess = resource.canViewMetrics || hasPermission('content.metrics.field.view'); const canView = hasPermission('content.view'); const updateFilters = useCallback((next: FilterState) => { setFilters(next); setVideoPage(1); }, []);
  if (!canView) return <NoPermissionState requiredPermission="content.view" />;
  const title = mode === 'detail' ? '单视频分析' : '内容数据工作台';
  const description = mode === 'analytics' ? '自动从已确认来源事实生成图表；内容主档用于 ID 归并，分析始终保留来源报表口径。' : mode === 'table' ? '按固定平台内容 ID 归并导入字段；同一内容会随后续导入补充字段和观测记录。' : mode === 'accounts' ? '维护账号、达人和可重叠的业务分组。' : mode === 'sources' ? '样表导入优先；平台授权作为可选的后续自动化路径。' : '查看单条统一视频的业务属性、来源和指标趋势。';
  const activeTab = mode === 'detail' ? 'table' : mode;
  return <main className="content-management"><PageHeader description={description} meta={resourceEnabled ? <Freshness freshness={resource.dashboard?.freshness} /> : undefined} primaryAction={resourceEnabled ? { key: 'refresh', label: '刷新数据', icon: <RefreshCw size={16} />, onClick: () => void resource.reload() } : undefined} title={title} />
    {mode !== 'detail' ? <Tabs active={activeTab} items={contentWorkspaceTabs.map(({ key, label }) => ({ key, label }))} onChange={(key) => { const tab = contentWorkspaceTabs.find((item) => item.key === key); if (tab) navigate(tab.href); }} /> : null}
    {resource.loading && resourceEnabled ? <LoadingState label="正在汇总内容数据" skeleton={{ rows: 6, variant: 'chart' }} /> : null}{resource.error && resourceEnabled ? <ErrorState description={resource.error} title="内容数据无法加载" onRetry={() => void resource.reload()} /> : null}
    {!resource.loading && !resource.error && mode === 'analytics' ? <Overview dashboard={resource.dashboard} filters={filters} metricAccess={metricAccess} onOpenVideos={() => navigate('/content/videos')} options={resource.options} setFilters={updateFilters} sources={resource.sources} /> : null}
    {mode === 'table' ? <ContentEntityDatabase /> : null}
    {mode === 'accounts' ? <AccountsPage /> : null}{mode === 'sources' ? <SourcesPage /> : null}{mode === 'detail' ? <FullDetail metricAccess={metricAccess} videoId={decodeURIComponent(route.path.split('/').pop() ?? '')} /> : null}
  </main>;
}
