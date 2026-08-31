import { useCallback, useEffect, useRef, useState } from 'react';
import { BookmarkPlus, ChevronRight, Database, ExternalLink, RefreshCw, Search, Video } from 'lucide-react';
import { Button, Checkbox, DataTable, DatePicker, DateText, DetailDrawer, EChart, EmptyState, ErrorState, FeedbackNotice, Input, LoadingState, MoneyText, MultiSelect, NoPermissionState, PageHeader, QuantityText, RatioText, SectionHeader, SectionNav, Select, StatusBadge } from '@ds';
import type { Column, DateRangeValue, SortState } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { createContentAccountGroup, createContentLabel, createContentSavedView, getContentAccountGroups, getContentAccounts, getContentDashboard, getContentFilterOptions, getContentSavedViews, getContentSources, getContentSyncRuns, getContentVideo, getContentVideos, patchContentAccountGroup, patchContentVideo, saveContentSourceReadiness, type ContentAccountGroup, type ContentDashboard, type ContentDirectoryRow, type ContentFilterOptions, type ContentFreshness, type ContentSavedView, type ContentSourceConfigurationMode, type ContentSourceReadiness, type ContentSourceWithReadiness, type ContentSyncRun, type ContentVideoRow } from '../../api/services/contentManagement';
import type { RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { hasPermission } from '../../lib/permission';
import { contentGroupChartAriaLabel, contentRoiChartPresentation, optionalContentMetric } from './chartData';
import './ContentManagementPage.css';

type ContentPageMode = 'overview' | 'groups' | 'videos' | 'roi' | 'accounts' | 'sources' | 'detail';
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

function ContentFilters({ filters, onChange, options }: { filters: FilterState; onChange: (next: FilterState) => void; options: ContentFilterOptions }) {
  const update = <K extends keyof FilterState>(key: K, value: FilterState[K]) => onChange({ ...filters, [key]: value });
  return <div className="content-filterbar">
    <Input aria-label="搜索视频" onChange={(event) => update('search', event.target.value)} placeholder="搜索视频标题、视频 ID、达人" value={filters.search} />
    <DatePicker ariaLabel="发布时间范围" mode="range" onValueChange={(value) => update('dateRange', value)} value={filters.dateRange} />
    <MultiSelect ariaLabel="账号筛选" onValueChange={(value) => update('accountIds', value)} options={(options.accounts ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="全部账号" value={filters.accountIds} />
    <MultiSelect ariaLabel="账号分组筛选" onValueChange={(value) => update('accountGroupIds', value)} options={(options.accountGroups ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="账号分组" value={filters.accountGroupIds} />
    <MultiSelect ariaLabel="达人筛选" onValueChange={(value) => update('creatorIds', value)} options={(options.creators ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="达人" value={filters.creatorIds} />
    <MultiSelect ariaLabel="负责人筛选" onValueChange={(value) => update('ownerIds', value)} options={(options.owners ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="负责人" value={filters.ownerIds} />
    <MultiSelect ariaLabel="产品筛选" onValueChange={(value) => update('productIds', value)} options={(options.products ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="全部产品" value={filters.productIds} />
    <MultiSelect ariaLabel="推广场景筛选" onValueChange={(value) => update('scenes', value)} options={(options.scenes ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="推广场景" value={filters.scenes} />
    <MultiSelect ariaLabel="数据标签筛选" onValueChange={(value) => update('labels', value)} options={(options.labels ?? []).map((item) => ({ value: item.id, label: item.label }))} placeholder="数据标签" value={filters.labels} />
    <MultiSelect ariaLabel="内容类型筛选" onValueChange={(value) => update('ownerships', value)} options={Object.entries(ownershipLabel).map(([value, label]) => ({ value, label }))} placeholder="内容类型" value={filters.ownerships} />
    <MultiSelect ariaLabel="复核状态筛选" onValueChange={(value) => update('reviewStatuses', value)} options={[{ value: 'pending', label: '待复核' }, { value: 'reviewed', label: '已复核' }, { value: 'approved', label: '已通过' }]} placeholder="复核状态" value={filters.reviewStatuses} />
    <MultiSelect ariaLabel="推广状态筛选" onValueChange={(value) => update('promotionStatuses', value)} options={[{ value: 'pending_mapping', label: '待映射' }, { value: 'none', label: '未投流' }, { value: 'confirmed', label: '已确认' }, { value: 'promoting', label: '投流中' }, { value: 'promoted', label: '已推广' }, { value: 'paused', label: '已暂停' }, { value: 'organic', label: '自然流量' }]} placeholder="推广状态" value={filters.promotionStatuses} />
    <MultiSelect ariaLabel="数据来源筛选" onValueChange={(value) => update('sources', value)} options={(options.sourceKinds ?? []).map((item) => ({ value: item.id, label: sourceLabel[item.id] ?? item.label }))} placeholder="数据来源" value={filters.sources} />
    <Select ariaLabel="映射状态筛选" onValueChange={(value) => update('identityStatus', value)} options={[{ value: '', label: '全部映射状态' }, { value: 'confirmed', label: '已确认映射' }, { value: 'pending', label: '待确认' }, { value: 'unmatched', label: '未匹配' }]} value={filters.identityStatus} />
  </div>;
}

function KpiStrip({ dashboard, metricAccess }: { dashboard?: ContentDashboard; metricAccess: boolean }) {
  const summary = dashboard?.summary;
  return <div className="content-kpi-strip">
    <div><span>视频数</span><strong><QuantityText value={summary?.videoCount} /></strong></div><div><span>播放量</span><strong><QuantityText value={summary?.views} /></strong></div><div><span>互动量</span><strong><QuantityText value={summary?.interactions} /></strong></div>
    <div className="content-kpi-sensitive"><span>平台支付 ROI</span><strong>{metricAccess ? <RatioText value={summary?.paymentRoi} /> : '无查看权限'}</strong><small>支付金额 / 投流消耗</small></div>
    <div className="content-kpi-sensitive"><span>投流消耗</span><strong>{metricAccess ? <MoneyText precision={0} value={summary?.adSpendCents == null ? null : summary.adSpendCents / 100} /> : '—'}</strong></div><div className="content-kpi-sensitive"><span>支付金额</span><strong>{metricAccess ? <MoneyText precision={0} value={summary?.paymentCents == null ? null : summary.paymentCents / 100} /> : '—'}</strong></div>
  </div>;
}

function useContentResource(filters: FilterState, videoPage: number, videoSort: SortState) {
  const [dashboard, setDashboard] = useState<ContentDashboard>(); const [videos, setVideos] = useState<ContentVideoRow[]>([]); const [videoTotal, setVideoTotal] = useState(0); const [options, setOptions] = useState<ContentFilterOptions>({}); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null); const [canViewMetrics, setCanViewMetrics] = useState(false);
  const reload = useCallback(async () => { setLoading(true); setError(null); const query = buildQuery(filters); const videoQuery = `${query}${query ? '&' : '?'}page=${videoPage}&pageSize=50&sortBy=${encodeURIComponent(videoSort.field)}&sortDirection=${videoSort.direction}`; try { const [dashboardResult, videoResult, optionResult] = await Promise.all([getContentDashboard(query), getContentVideos(videoQuery), getContentFilterOptions()]); setDashboard(dashboardResult.data); setVideos(videoResult.data.rows); setVideoTotal(videoResult.data.total); setCanViewMetrics(videoResult.data.canViewMetrics === true); setOptions(optionResult.data); } catch (cause) { setError(getApiErrorMessage(cause, '内容数据暂时无法加载。')); } finally { setLoading(false); } }, [filters, videoPage, videoSort]);
  useEffect(() => { void reload(); }, [reload]); return { dashboard, videos, videoTotal, options, loading, error, canViewMetrics, reload };
}

function TrendChart({ dashboard, metricAccess, roi = false }: { dashboard?: ContentDashboard; metricAccess: boolean; roi?: boolean }) {
  const trend = dashboard?.trend ?? [];
  const roiPresentation = contentRoiChartPresentation(metricAccess);
  const hasPaymentRoi = trend.some((row) => typeof row.paymentRoi === 'number');
  const roiSeries = [
    ...(hasPaymentRoi ? [{ name: '支付 ROI', type: 'line' as const, smooth: true, data: trend.map((row) => optionalContentMetric(row.paymentRoi)), symbol: 'circle' }] : []),
    { name: '投流消耗', type: 'bar' as const, yAxisIndex: 1, data: trend.map((row) => row.adSpendCents ?? 0) },
    { name: '支付金额', type: 'bar' as const, yAxisIndex: 1, data: trend.map((row) => row.paymentCents ?? 0) },
  ];
  return <div className="content-chart"><SectionHeader title={roi ? '支付 ROI 与投流趋势' : '内容表现趋势'} description={roi ? 'ROI 为平台支付金额 / 投流消耗；消耗为 0 时不计算。' : '按所选筛选范围聚合。'} />
    {!roi || roiPresentation.showChart ? <EChart ariaLabel={roi ? roiPresentation.ariaLabel ?? '支付 ROI 与投流趋势' : '播放量趋势'} height={286} option={(theme) => ({ aria: { enabled: true, description: roi ? '支付 ROI、投流消耗与平台归因支付金额的时间趋势；缺失或零消耗日期不计算 ROI。' : '所选范围内播放量的时间趋势。' }, color: roi ? [theme.brand, theme.palette[3], theme.palette[5]] : [theme.brand], grid: { top: 36, right: 24, bottom: 32, left: 48 }, tooltip: { trigger: 'axis' }, xAxis: { type: 'category', data: trend.map((row) => row.date), axisLabel: { color: theme.textMuted } }, yAxis: roi ? [{ type: 'value', name: 'ROI', axisLabel: { color: theme.textMuted } }, { type: 'value', name: '金额', axisLabel: { color: theme.textMuted, formatter: (value: number) => `¥${value / 1000}k` } }] : { type: 'value', axisLabel: { color: theme.textMuted, formatter: (value: number) => `${value / 10000}万` } }, series: roi ? roiSeries : [{ name: '播放量', type: 'line', smooth: true, areaStyle: { opacity: .12 }, data: trend.map((row) => row.views) }] })} /> : null}
    {roi && metricAccess && !hasPaymentRoi ? <FeedbackNotice tone="info" title="当前范围暂无可计算 ROI">投流消耗为 0 时，平台支付 ROI 保持未计算，不会显示为 0。</FeedbackNotice> : null}
    {roi && !metricAccess ? <FeedbackNotice tone="warning" title="投流与支付数据受字段权限保护">当前账号没有查看投流消耗、支付金额与 ROI 的权限。</FeedbackNotice> : null}</div>;
}

function GroupTable({ dashboard, metricAccess, groupBy }: { dashboard?: ContentDashboard; metricAccess: boolean; groupBy: string }) {
  const rows = dashboard?.groupRows ?? [];
  const overlapping = ['accountGroup', 'promotionScene', 'label', 'source'].includes(groupBy);
  const columns: Array<Column<(typeof rows)[number]>> = [{ key: 'label', title: '分组', minWidth: 190, render: (row) => row.label }, { key: 'videoCount', title: '视频数', align: 'right', type: 'quantity', render: (row) => <QuantityText value={row.videoCount} /> }, { key: 'views', title: '播放量', align: 'right', type: 'quantity', render: (row) => <QuantityText value={row.views} /> }, { key: 'interactions', title: '互动量', align: 'right', type: 'quantity', render: (row) => <QuantityText value={row.interactions} /> }, { key: 'paymentRoi', title: '支付 ROI', align: 'right', sensitive: true, render: (row) => metricAccess ? <RatioText value={row.paymentRoi} /> : '—' }, { key: 'adSpendCents', title: '投流消耗', align: 'right', sensitive: true, render: (row) => metricAccess ? <MoneyText precision={0} value={row.adSpendCents == null ? null : row.adSpendCents / 100} /> : '—' }];
  return <div className="content-table-section"><SectionHeader title="分组数据" description="改变分组字段后，趋势与明细保持同一筛选口径。" />{overlapping ? <FeedbackNotice tone="warning" title="该分组不可相加">同一视频可拥有多个推广场景或数据标签，分组后的总计会重叠，不应与总览直接相加。</FeedbackNotice> : null}<DataTable columns={columns} density="compact" emptyState={{ title: '暂无可汇总的视频数据' }} preferenceKey="content.groups" rowKey="key" rows={rows} toolbar={{ densityToggle: true, columnToggle: true }} /></div>;
}

function GroupChart({ dashboard, metricAccess }: { dashboard?: ContentDashboard; metricAccess: boolean }) {
  const rows = (dashboard?.groupRows ?? []).slice(0, 12);
  return <div className="content-chart"><SectionHeader title="分组表现对比" description="点击表格分组可按相同口径继续查看视频明细。" />
    <EChart ariaLabel={contentGroupChartAriaLabel(metricAccess)} height={260} option={(theme) => ({ aria: { enabled: true, description: metricAccess ? '各分组的播放量与平台支付 ROI 对比；缺失或零消耗分组不计算 ROI。' : '各分组的播放量与视频数对比。' }, color: [theme.brand, theme.palette[4]], grid: { top: 28, right: 52, bottom: 64, left: 48 }, tooltip: { trigger: 'axis' }, xAxis: { type: 'category', data: rows.map((row) => row.label), axisLabel: { color: theme.textMuted, rotate: 32 } }, yAxis: [{ type: 'value', name: '播放量', axisLabel: { color: theme.textMuted } }, { type: 'value', name: metricAccess ? '支付 ROI' : '视频数', axisLabel: { color: theme.textMuted } }], series: [{ name: '播放量', type: 'bar', data: rows.map((row) => row.views) }, { name: metricAccess ? '支付 ROI' : '视频数', type: 'line', yAxisIndex: 1, data: metricAccess ? rows.map((row) => optionalContentMetric(row.paymentRoi)) : rows.map((row) => row.videoCount), smooth: true }] })} />
  </div>;
}

function VideosTable({ rows, total, page, filters, setFilters, metricAccess, onOpen, onPageChange, sort, onSortChange }: { rows: ContentVideoRow[]; total: number; page: number; filters: FilterState; setFilters: (value: FilterState) => void; metricAccess: boolean; onOpen: (row: ContentVideoRow) => void; onPageChange: (page: number) => void; sort: SortState; onSortChange: (sort: SortState) => void }) {
  const [savedViews, setSavedViews] = useState<ContentSavedView[]>([]); const [saveName, setSaveName] = useState(''); const [saving, setSaving] = useState(false);
  useEffect(() => { void getContentSavedViews().then((result) => setSavedViews(result.data)).catch(() => undefined); }, []);
  const createView = async () => { if (!saveName.trim()) { notifyApiError(new Error('请输入视图名称。'), '请输入视图名称。', { dedupeKey: 'content-save-view-validation' }); return; } setSaving(true); const operation = beginAppOperation('正在保存视图', { dedupeKey: 'content-save-view' }); try { const result = await createContentSavedView({ name: saveName.trim(), viewKind: 'videos', config: { filters, groupBy: filters.groupBy } }); setSavedViews((current) => [...current, result.data]); setSaveName(''); operation.update({ message: '已保存视频视图。', tone: 'success' }); } catch (error) { operation.dismiss(); notifyApiError(error, getApiErrorMessage(error), { dedupeKey: 'content-save-view-failed' }); } finally { setSaving(false); } };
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
    { key: 'views', title: '播放量', minWidth: 100, align: 'right', sortable: true, render: (row) => <QuantityText value={row.metrics.views} /> },
    { key: 'adSpendCents', title: '投流消耗', minWidth: 108, align: 'right', sensitive: true, render: (row) => metricAccess ? <MoneyText precision={0} value={row.metrics.adSpendCents == null ? null : row.metrics.adSpendCents / 100} /> : '—' },
    { key: 'paymentCents', title: '支付金额', minWidth: 108, align: 'right', sensitive: true, render: (row) => metricAccess ? <MoneyText precision={0} value={row.metrics.paymentCents == null ? null : row.metrics.paymentCents / 100} /> : '—' },
    { key: 'paymentRoi', title: '支付 ROI', minWidth: 100, align: 'right', sensitive: true, sortable: true, render: (row) => metricAccess ? <RatioText value={row.metrics.paymentRoi} /> : '—' },
    { key: 'sourceKinds', title: '数据来源', minWidth: 170, render: (row) => <span className="content-source">{(row.sourceKinds ?? []).map((source) => sourceLabel[source] ?? source).join(' / ') || '待同步'}</span> },
    { key: 'identityStatus', title: '映射', minWidth: 100, render: (row) => <StatusBadge status={row.identityStatus === 'confirmed' ? '已确认' : row.identityStatus === 'pending' ? '待确认' : '未匹配'} /> },
    { key: 'updatedAt', title: '最新更新', minWidth: 156, render: (row) => freshnessText(row.freshness) }
  ];
  const groupValues = (row: ContentVideoRow) => {
    if (filters.groupBy === 'promotionScene') return row.promotionScenes?.length ? row.promotionScenes : ['未设置推广场景'];
    if (filters.groupBy === 'label') return row.labels?.length ? row.labels : ['未设置数据标签'];
    if (filters.groupBy === 'accountGroup') return row.accountGroups?.length ? row.accountGroups : ['未分组'];
    if (filters.groupBy === 'source') return row.sourceKinds?.length ? row.sourceKinds : ['待同步'];
    if (filters.groupBy === 'product') return [row.productName ?? '待关联产品'];
    if (filters.groupBy === 'creator') return [row.creatorName ?? '自营内容'];
    if (filters.groupBy === 'owner') return [row.ownerName ?? '未设置负责人'];
    if (filters.groupBy === 'ownershipType') return [ownershipLabel[row.ownership] ?? row.ownership];
    if (filters.groupBy === 'account') return [row.accountName ?? '未设置账号'];
    if (filters.groupBy === 'reviewStatus') return [reviewStatusLabel[row.reviewStatus ?? ''] ?? row.reviewStatus ?? '待复核'];
    if (filters.groupBy === 'promotionStatus') return [promotionStatusLabel[row.promotionStatus ?? ''] ?? row.promotionStatus ?? '未设置'];
    if (filters.groupBy === 'identityStatus') return [identityStatusLabel[row.identityStatus ?? ''] ?? '未匹配'];
    if (filters.groupBy === 'publishedDay') return [row.publishedAt?.slice(0, 10) ?? '未发布'];
    if (filters.groupBy === 'publishedMonth') return [row.publishedAt?.slice(0, 7) ?? '未发布'];
    return ['全部视频'];
  };
  const groupedRows = rows.reduce<Record<string, ContentVideoRow[]>>((groups, row) => { for (const value of groupValues(row)) (groups[value] ??= []).push(row); return groups; }, {});
  const overlapping = ['promotionScene', 'label', 'accountGroup', 'source'].includes(filters.groupBy);
  const applyView = (viewId: string) => { const view = savedViews.find((item) => item.id === viewId); if (!view) return; setFilters({ ...initialFilters(), ...(view.config?.filters as Partial<FilterState>), groupBy: view.config?.groupBy ?? 'product' }); };
  const pageCount = Math.max(1, Math.ceil(total / 50));
  return <div className="content-video-table"><div className="content-table-head"><div><SectionHeader title="视频数据" description="一行代表一条统一视频；跨数据源通过外部身份映射合并。" /><div className="content-view-actions"><Select ariaLabel="已保存视图" onValueChange={applyView} options={[{ value: '', label: '选择已保存视图' }, ...savedViews.map((view) => ({ value: view.id, label: view.name }))]} value="" /><Input aria-label="保存视图名称" onChange={(event) => setSaveName(event.target.value)} placeholder="视图名称" value={saveName} /><Button disabled={saving} leadingIcon={<BookmarkPlus size={15} />} onClick={() => void createView()} variant="secondary">保存视图</Button></div></div><Select ariaLabel="分组字段" onValueChange={(groupBy) => setFilters({ ...filters, groupBy })} options={groupOptions} value={filters.groupBy} /></div>
    {overlapping ? <FeedbackNotice tone="warning" title="当前分组存在重叠">一条统一视频仍只有一行；但它可在多个场景、标签、账号分组或来源段中同时出现，分组小计不可相加。</FeedbackNotice> : null}
    {rows.length === 0 ? <EmptyState title="当前筛选条件下没有视频" description="当前预览版尚未开放正式数据接入；已有受控数据后将在这里显示。" /> : Object.entries(groupedRows).map(([label, groupRows]) => <section className="content-video-group" key={label}><div><strong>{sourceLabel[label] ?? label}</strong><span>{groupRows.length} 条统一视频</span></div><DataTable columns={columns} density="compact" emptyState={{ title: '当前筛选条件下没有视频', description: '调整筛选条件后重试。' }} filters={[]} frozenLeft={1} onRowClick={(row) => onOpen(row)} onSortChange={onSortChange} preferenceKey={`content.videos.multidimensional.${filters.groupBy}.${label}`} quickSearch={false} rowActivationDescription={(row) => `查看视频 ${row.title} 的详情`} rowKey="id" rows={groupRows} sort={sort} sortMode="single" toolbar={{ densityToggle: true, columnToggle: true, export: { scope: '当前视频数据' } }} /></section>)}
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
  const interactionCount = (video?.metrics.likes ?? 0) + (video?.metrics.comments ?? 0) + (video?.metrics.shares ?? 0);
  return <DetailDrawer error={error ? { message: error } : null} footerActions={footerActions} loading={loading} onClose={onClose} open={Boolean(selectedId)} status={video?.status} subtitle={video?.accountName ?? ''} title={video?.title ?? '视频详情'} width="xl">
    {video ? <div className="content-drawer"><section><h3>统一身份与来源</h3><dl><dt>统一视频 ID</dt><dd>{video.id}</dd><dt>内容类型</dt><dd>{ownershipLabel[video.ownership]}</dd><dt>身份映射</dt><dd><StatusBadge status={identityStatusLabel[video.identityStatus ?? ''] ?? '待确认'} /></dd><dt>来源</dt><dd>{(video.sourceKinds ?? []).map((source) => sourceLabel[source] ?? source).join(' / ') || '暂无来源'}</dd></dl></section><section><h3>业务字段</h3>{!canManage ? <FeedbackNotice tone="info" title="当前为只读权限">需要 content.manage 权限才能修改产品、场景、标签和复盘字段。</FeedbackNotice> : null}<label>关联产品（单一当前分类）<Select ariaLabel="关联产品" disabled={!canManage} onValueChange={setProductId} options={[{ value: '', label: '待关联产品' }, ...(options.products ?? []).map((item) => ({ value: item.id, label: item.label }))]} value={productId} /><small className="content-muted">修改后，该统一视频的历史指标按新产品分类查看；变更前后保留审计记录。</small></label><label>推广场景（可多选）<MultiSelect ariaLabel="推广场景" disabled={!canManage} onValueChange={setSceneIds} options={(options.scenes ?? []).map((item) => ({ value: item.id, label: item.label }))} value={sceneIds} /></label><label>数据标签（可多选）<MultiSelect ariaLabel="数据标签" disabled={!canManage} onValueChange={setLabelIds} options={availableLabels.map((item) => ({ value: item.id, label: item.label }))} value={labelIds} /></label><div className="content-inline-form"><Input aria-label="新建数据标签" disabled={!canManage} onChange={(event) => setNewLabel(event.target.value)} placeholder="新建数据标签" value={newLabel} /><Button disabled={!canManage} onClick={() => void addLabel()} variant="secondary">新建标签</Button></div><label>负责人<Input aria-label="负责人" disabled={!canManage} onChange={(event) => setOwnerName(event.target.value)} value={ownerName} /></label><label>复盘状态<Select ariaLabel="复盘状态" disabled={!canManage} onValueChange={setReviewStatus} options={[{ value: 'pending', label: '待复核' }, { value: 'reviewed', label: '已复核' }, { value: 'approved', label: '已复核（历史值）' }]} value={reviewStatus} /></label><label>推广状态<Select ariaLabel="推广状态" disabled={!canManage} onValueChange={setPromotionStatus} options={[{ value: 'pending_mapping', label: '待映射' }, { value: 'none', label: '未投流' }, { value: 'confirmed', label: '已确认' }, { value: 'promoting', label: '投流中' }, { value: 'promoted', label: '已投流' }, { value: 'paused', label: '已暂停' }, { value: 'organic', label: '自然流量' }]} value={promotionStatus} /></label><label>运营备注<Input aria-label="运营备注" disabled={!canManage} onChange={(event) => setNote(event.target.value)} placeholder="记录复盘结论或后续动作" value={note} /></label></section><section><h3>核心数据</h3><div className="content-detail-metrics"><span><small>播放量</small><strong><QuantityText value={video.metrics.views} /></strong></span><span><small>互动量</small><strong><QuantityText value={interactionCount} /></strong></span><span><small>平台支付 ROI</small><strong>{metricAccess ? <RatioText value={video.metrics.paymentRoi} /> : '—'}</strong></span><span><small>投流消耗</small><strong>{metricAccess ? <MoneyText precision={0} value={video.metrics.adSpendCents == null ? null : video.metrics.adSpendCents / 100} /> : '—'}</strong></span></div><Freshness freshness={video.freshness} /></section></div> : null}
  </DetailDrawer>;
}

function Overview({ dashboard, metricAccess, filters, options, setFilters, onOpenVideos }: { dashboard?: ContentDashboard; metricAccess: boolean; filters: FilterState; options: ContentFilterOptions; setFilters: (next: FilterState) => void; onOpenVideos: () => void }) { return <><ContentFilters filters={filters} onChange={setFilters} options={options} /><KpiStrip dashboard={dashboard} metricAccess={metricAccess} /><div className="content-overview-grid"><TrendChart dashboard={dashboard} metricAccess={metricAccess} /><GroupTable dashboard={dashboard} groupBy={filters.groupBy} metricAccess={metricAccess} /></div><div className="content-coverage"><SectionHeader title="数据覆盖与可用性" description="统一工作台聚合多个数据源；覆盖范围由每一次同步结果决定。" /><div className="content-coverage-grid">{(dashboard?.coverage ?? []).map((item) => <div key={item.label}><StatusBadge status={item.status ?? '待验证'} /><strong>{item.label}</strong><span>{item.value}</span></div>)}{!(dashboard?.coverage?.length) ? <EmptyState description="完成数据源授权、手动导入或首次同步后，此处展示真实覆盖范围。" title="暂无覆盖记录" /> : null}</div><Button onClick={onOpenVideos} variant="secondary">查看统一视频数据 <ChevronRight size={15} /></Button></div></> }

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

const sourceConfigurationGroups: Array<{ mode: ContentSourceConfigurationMode; label: string }> = [
  { mode: 'standalone', label: '需要单独配置' },
  { mode: 'included', label: '复用已有应用配置' },
  { mode: 'manual', label: '无需平台配置' }
];

const sourceConfigurationBadgeStatus: Record<ContentSourceConfigurationMode, 'active' | 'pending' | 'disabled'> = {
  standalone: 'pending',
  included: 'pending',
  manual: 'disabled'
};

function OfficialGuideLink({ emphasized = false, href, label }: { emphasized?: boolean; href: string; label: string }) {
  return <a aria-label={`${label}（新窗口打开）`} className={`content-sources__official-link${emphasized ? ' content-sources__official-link--primary ds-button ds-button--primary' : ''}`} href={href} rel="noopener noreferrer" target="_blank"><span>{label}</span><ExternalLink aria-hidden size={14} /></a>;
}

function SourcesPage() {
  const [sources, setSources] = useState<ContentSourceWithReadiness[]>([]);
  const [runs, setRuns] = useState<ContentSyncRun[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const selectedKeyRef = useRef('');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<ContentSourceReadiness | null>(null);
  const [expandedGuideStep, setExpandedGuideStep] = useState<number | 'closed' | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canManageSync = hasPermission('content.sync.manage');
  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    void Promise.all([getContentSources(), getContentSyncRuns()])
      .then(([sourceResult, runResult]) => {
        setSources(sourceResult.data);
        setRuns(runResult.data);
        setSelectedKey((current) => {
          const next = sourceResult.data.some((source) => source.kind === current) ? current : (sourceResult.data[0]?.kind ?? '');
          selectedKeyRef.current = next;
          return next;
        });
      })
      .catch((cause) => setError(getApiErrorMessage(cause)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { selectedKeyRef.current = selectedKey; }, [selectedKey]);
  const selectedSource = sources.find((source) => source.kind === selectedKey) ?? null;
  useEffect(() => { setDraft(selectedSource?.readiness ?? null); }, [selectedSource]);
  useEffect(() => { setExpandedGuideStep(null); }, [selectedSource?.kind]);
  if (loading) return <LoadingState label="正在加载数据源状态" skeleton={{ rows: 5, variant: 'chart' }} />;
  if (error) return <ErrorState description={error} title="数据源状态无法加载" onRetry={reload} />;
  const visibleSources = sources.filter((source) => `${source.name} ${source.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const visibleSourceGroups = sourceConfigurationGroups.map((group) => ({ ...group, sources: visibleSources.filter((source) => source.configuration.mode === group.mode) })).filter((group) => group.sources.length > 0);
  const readiness = draft ?? selectedSource?.readiness;
  const selectSource = (key: string) => { selectedKeyRef.current = key; setSelectedKey(key); };
  const saveManualProgress = async (progressKey: keyof ContentSourceReadiness['setupProgress'], completed: boolean) => {
    if (!selectedSource || !readiness || !canManageSync || saving || selectedSource.kind === 'manual') return;
    const sourceKey = selectedSource.kind;
    const nextReadiness: ContentSourceReadiness = { ...readiness, setupProgress: { ...readiness.setupProgress, [progressKey]: completed } };
    setDraft(nextReadiness);
    setSaving(true);
    const operation = beginAppOperation('正在保存完成进度', { dedupeKey: `content-source-readiness:${selectedSource.kind}` });
    try {
      const result = await saveContentSourceReadiness(sourceKey, nextReadiness);
      setSources((current) => current.map((source) => source.kind === sourceKey ? { ...source, readiness: result.data } : source));
      if (selectedKeyRef.current === sourceKey) setDraft(result.data);
      operation.update({ message: '已记录这一步完成。', tone: 'success' });
    } catch (cause) {
      if (selectedKeyRef.current === sourceKey) setDraft(readiness);
      operation.dismiss();
      notifyApiError(cause, getApiErrorMessage(cause, '完成进度暂时未保存，请重试。'), { dedupeKey: `content-source-readiness-error:${sourceKey}` });
    } finally { setSaving(false); }
  };
  const columns: Array<Column<ContentSyncRun>> = [
    { key: 'sourceKind', title: '数据源', render: (row) => sourceLabel[row.sourceKind] ?? row.sourceKind },
    { key: 'status', title: '结果', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'startedAt', title: '开始时间', render: (row) => row.startedAt ? <DateText format="datetime" value={row.startedAt} /> : '—' },
    { key: 'summary', title: '说明', render: (row) => row.summary ?? '—' }
  ];
  if (!selectedSource || !readiness) return <EmptyState title="暂无可配置的数据源" description="数据源目录加载完成后将在这里显示。" />;
  const configuration = selectedSource.configuration;
  const setupOwner = configuration.setupOwnerKey ? sources.find((source) => source.kind === configuration.setupOwnerKey) ?? null : null;
  const authorizationReason = configuration.mode === 'manual'
    ? '手工导入不会创建外部平台授权或同步记录；请按既定模板补录，并在导入结果中核对。'
    : configuration.mode === 'included'
      ? `当前真实适配器尚未开放；完成${configuration.setupOwnerLabel ?? '上级连接'}配置，也不会自动把本能力标记为已接入。`
      : '自动授权与同步尚未开放；完成平台准备后，请等待系统提供下一步操作。';
  const scopeLabels = selectedSource.dataCoverage.scopes.map((scope) => scope.label).join('、');
  const coverageSummary = configuration.mode === 'manual'
    ? `正式导入会接收${scopeLabels || '全部已支持字段'}，无需选择数据范围。`
    : configuration.mode === 'included'
      ? `${scopeLabels || '全部已支持数据'}属于本能力范围；通过${configuration.setupOwnerLabel ?? '上级连接'}申请对应权限，不重复创建应用。`
      : `${scopeLabels || '全部已支持数据'}会按本连接的实际获批权限一并申请，无需逐项选择。`;
  const firstIncompleteStep = selectedSource.setupGuide.steps.findIndex((step) => !step.progressKey || !readiness.setupProgress[step.progressKey]);
  const currentGuideStep = firstIncompleteStep >= 0 ? firstIncompleteStep : 0;
  const openGuideStep = expandedGuideStep === 'closed' ? -1 : expandedGuideStep ?? currentGuideStep;
  const detailTitle = configuration.mode === 'manual' ? selectedSource.name : configuration.mode === 'included' ? `${selectedSource.name}能力` : `连接${selectedSource.name}`;
  const detailDescription = configuration.mode === 'manual'
    ? selectedSource.description
    : configuration.mode === 'included'
      ? `该能力复用${configuration.setupOwnerLabel ?? '已有'}应用配置，不重复创建开发者应用。`
      : '这是需要单独配置的连接；平台应用、账号授权和真实验读均不能由其他连接代替。';
  return <div className="content-sources">
    <div className="content-sources__workspace">
      <aside className="content-sources__directory" aria-label="数据源目录">
        <SectionHeader title="数据源目录" />
        <Input aria-label="搜索数据源" leadingAdornment={<Search size={16} />} onChange={(event) => setQuery(event.target.value)} placeholder="搜索数据源" type="search" value={query} />
        <div className="content-sources__source-groups ds-scrollarea">
          {visibleSourceGroups.map((group) => <section className="content-sources__source-group" key={group.mode}>
            <h3>{group.label}</h3>
            <SectionNav active={selectedSource.kind} ariaLabel={group.label} className="content-sources__source-nav" items={group.sources.map((source) => ({ key: source.kind, label: source.name, meta: <StatusBadge label={source.configuration.badgeLabel} size="sm" status={sourceConfigurationBadgeStatus[source.configuration.mode]} /> }))} onChange={selectSource} />
          </section>)}
        </div>
        {visibleSources.length === 0 ? <EmptyState title="没有匹配的数据源" description="调整搜索条件后重试。" /> : null}
      </aside>
      <section className="content-sources__detail" aria-labelledby="selected-source-title">
        <header className="content-sources__detail-header">
          <div className="content-sources__source-title"><Database aria-hidden="true" size={24} /><div><h2 id="selected-source-title">{detailTitle}</h2><p>{detailDescription}</p></div></div>
          <div className="content-sources__source-status"><StatusBadge status={sourceStatusLabel(selectedSource.status)} /><Button leadingIcon={<RefreshCw size={15} />} onClick={reload} variant="secondary">刷新状态</Button></div>
        </header>
        <section className="content-sources__configuration" aria-labelledby="selected-source-configuration-title">
          <header>
            <div><span>实际配置关系</span><h3 id="selected-source-configuration-title">{configuration.groupLabel}</h3></div>
            <StatusBadge label={configuration.badgeLabel} status={sourceConfigurationBadgeStatus[configuration.mode]} />
          </header>
          <p>{configuration.summary}</p>
          <div className="content-sources__configuration-grid">
            {configuration.includedCapabilities.length ? <div><strong>该配置包含</strong><ul>{configuration.includedCapabilities.map((item) => <li key={item}>{item}</li>)}</ul></div> : null}
            {configuration.sharedSetup.length ? <div><strong>复用已有应用配置</strong><ul>{configuration.sharedSetup.map((item) => <li key={item}>{item}</li>)}</ul></div> : null}
            <div><strong>{configuration.mode === 'included' ? '仍需单独完成' : '实际需要完成'}</strong><ul>{configuration.additionalSetup.map((item) => <li key={item}>{item}</li>)}</ul></div>
          </div>
          <div className="content-sources__configuration-actions">
            {configuration.mode === 'included' && setupOwner && setupOwner.kind !== selectedSource.kind ? <Button onClick={() => selectSource(setupOwner.kind)} variant="secondary">查看{configuration.setupOwnerLabel}配置</Button> : null}
            {configuration.officialReference ? <OfficialGuideLink href={configuration.officialReference.url} label={`${configuration.officialReference.label}（核验于 ${configuration.officialReference.verifiedAt ?? '待确认'}）`} /> : null}
          </div>
        </section>
        <section className="content-sources__coverage" aria-label="默认数据范围">
          <Database aria-hidden size={18} /><span>{coverageSummary}</span>
        </section>
        <section className="content-sources__guide" aria-label="平台接入指南">
          {selectedSource.setupGuide.steps.length ? <ol className="content-sources__guide-list">{selectedSource.setupGuide.steps.map((step, index) => {
            const isManual = step.completionMode === 'manual' && Boolean(step.progressKey) && !step.blocker;
            const progressKey = step.progressKey;
            const completed = Boolean(progressKey && readiness.setupProgress[progressKey]);
            const stepStatus = completed ? '已完成' : step.blocker ? '暂未开放' : currentGuideStep === index ? '当前步骤' : '未开始';
            return <li key={step.key}><details className="content-sources__guide-step" onToggle={(event) => { if (event.currentTarget.open) setExpandedGuideStep(index); else setExpandedGuideStep((current) => current === index ? 'closed' : current); }} open={openGuideStep === index}>
              <summary><span className="content-sources__step-index">{index + 1}</span><strong>{step.title}</strong><span>{stepStatus}</span><ChevronRight aria-hidden size={18} /></summary>
              <div className="content-sources__guide-step-body"><p>{step.blocker || step.description}</p><dl><dt>平台路径</dt><dd>{step.location || '以平台当前页面为准'}</dd><dt>如何确认</dt><dd>{step.validation || '完成后保留平台页面或审核结果。'}</dd></dl>
                {step.requiredInputs.length ? <div className="content-sources__required-inputs"><strong>要准备的信息</strong><ul>{step.requiredInputs.map((input) => <li key={`${input.kind}-${input.label}`}><strong>{input.label}</strong><small>{input.description}</small></li>)}</ul></div> : null}
                {step.actionUrl ? <OfficialGuideLink emphasized href={step.actionUrl} label={step.actionLabel || '打开平台页面'} /> : null}
                {step.blocker ? null : isManual && progressKey ? <Checkbox checked={readiness.setupProgress[progressKey]} description="勾选后会立即记录，不会开始授权或同步。" disabled={!canManageSync || saving} id={`source-${selectedSource.kind}-progress-${progressKey}`} label="我已完成这一步" onChange={(event) => void saveManualProgress(progressKey, event.target.checked)} /> : <p className="content-sources__noninteractive">此步骤暂不能由你手动完成。</p>}
              </div>
            </details></li>;
          })}</ol> : <EmptyState title="平台尚未提供可执行指南" description="当前仅显示真实的未配置状态，待平台接入要求确认后再继续。" />}
        </section>
        {!canManageSync ? <FeedbackNotice tone="info" title="当前为只读权限">请联系系统管理员开通“内容同步管理”权限后，再记录已完成步骤。</FeedbackNotice> : null}
        <details className="content-sources__notes"><summary><span>查看说明</span><ChevronRight aria-hidden size={18} /></summary><p>{selectedSource.setupGuide.summary || '请以平台页面的最新说明为准。'}</p>{selectedSource.setupGuide.securityNotice ? <FeedbackNotice tone="warning" title="安全提示">{selectedSource.setupGuide.securityNotice}</FeedbackNotice> : null}</details>
        <p className="content-sources__availability">{authorizationReason}</p>
      </section>
    </div>
    <details className="content-sources__sync-records">
      <summary><span><strong>同步记录</strong><small>{runs.length} 条记录</small></span><ChevronRight aria-hidden="true" size={18} /></summary>
      <p>这里会记录手动导入和已完成的自动同步；没有实际结果时不会显示为成功。</p>
      {runs.length ? <DataTable<ContentSyncRun> columns={columns} density="compact" preferenceKey="content.sync-runs" rowKey="id" rows={runs} toolbar={{ densityToggle: true }} /> : <EmptyState title="暂无同步记录" description="授权开通或完成首次导入后，会在这里显示同步结果。" />}
    </details>
  </div>;
}

function FullDetail({ videoId, metricAccess }: { videoId: string; metricAccess: boolean }) { const [video, setVideo] = useState<ContentVideoRow | null>(null); const [error, setError] = useState<string | null>(null); useEffect(() => { void getContentVideo(videoId).then((result) => setVideo(result.data)).catch((cause) => setError(getApiErrorMessage(cause))); }, [videoId]); if (error) return <ErrorState description={error} title="视频分析无法加载" />; if (!video) return <LoadingState label="正在加载单视频分析" skeleton={{ rows: 5, variant: 'chart' }} />; const dashboard: ContentDashboard = { summary: { videoCount: 1, views: video.metrics.views, interactions: (video.metrics.likes ?? 0) + (video.metrics.comments ?? 0) + (video.metrics.shares ?? 0), paymentRoi: video.metrics.paymentRoi, adSpendCents: video.metrics.adSpendCents, paymentCents: video.metrics.paymentCents }, trend: video.trend ?? [], groupRows: [] }; return <><div className="content-backlink"><Button onClick={() => navigate('/content/videos')} variant="ghost">返回视频数据</Button></div><KpiStrip dashboard={dashboard} metricAccess={metricAccess} /><div className="content-full-detail"><section><SectionHeader title="视频概况" /><dl><dt>标题</dt><dd>{video.title}</dd><dt>账号</dt><dd>{video.accountName ?? '—'}</dd><dt>达人</dt><dd>{video.creatorName ?? '自营内容'}</dd><dt>产品</dt><dd>{video.productName ?? '待关联'}</dd><dt>推广场景</dt><dd>{(video.promotionScenes ?? []).join('、') || '—'}</dd><dt>数据标签</dt><dd>{(video.labels ?? []).join('、') || '—'}</dd><dt>外部身份</dt><dd>{(video.identities ?? []).map((identity) => `${sourceLabel[identity.source] ?? identity.source}：${identity.externalId}（${identityStatusLabel[identity.status ?? ''] ?? '待确认'}）`).join('；') || '待确认映射'}</dd></dl></section><section><TrendChart dashboard={dashboard} metricAccess={metricAccess} /><TrendChart dashboard={dashboard} metricAccess={metricAccess} roi /><Freshness freshness={video.freshness} /></section></div></>; }

export function ContentManagementPage({ route }: { route: RouteDefinition }) {
  const mode: ContentPageMode = route.id === 'content-groups' ? 'groups' : route.id === 'content-videos' ? 'videos' : route.id === 'content-roi' ? 'roi' : route.id === 'content-accounts' ? 'accounts' : route.id === 'content-sources' ? 'sources' : route.id === 'content-video-detail' ? 'detail' : 'overview';
  const [filters, setFilters] = useState(initialFilters); const [videoPage, setVideoPage] = useState(1); const [videoSort, setVideoSort] = useState<SortState>({ field: 'publishedAt', direction: 'desc' }); const resource = useContentResource(filters, videoPage, videoSort); const [selectedId, setSelectedId] = useState<string | null>(null); const metricAccess = resource.canViewMetrics || hasPermission('content.metrics.field.view'); const canView = hasPermission('content.view'); const updateFilters = useCallback((next: FilterState) => { setFilters(next); setVideoPage(1); }, []);
  if (!canView) return <NoPermissionState requiredPermission="content.view" />;
  const title = mode === 'groups' ? '内容分组分析' : mode === 'videos' ? '视频数据' : mode === 'roi' ? '投流与 ROI' : mode === 'accounts' ? '账号与达人' : mode === 'sources' ? '数据源与同步' : mode === 'detail' ? '单视频分析' : '内容管理';
  const description = mode === 'sources' ? '按平台指引逐步完成准备；授权和同步仅在实际可用后开放。' : '以一条统一视频为一行，汇总自营、精选联盟与小程序推广内容；展示的覆盖与新鲜度均来自实际数据源。';
  return <main className="content-management"><PageHeader description={description} meta={mode === 'sources' ? undefined : <Freshness freshness={resource.dashboard?.freshness} />} primaryAction={mode === 'sources' ? undefined : { key: 'refresh', label: '刷新数据', icon: <RefreshCw size={16} />, onClick: () => void resource.reload() }} title={title} />
    {resource.loading && mode !== 'accounts' && mode !== 'sources' ? <LoadingState label="正在汇总内容数据" skeleton={{ rows: 6, variant: 'chart' }} /> : null}{resource.error && mode !== 'accounts' && mode !== 'sources' ? <ErrorState description={resource.error} title="内容数据无法加载" onRetry={() => void resource.reload()} /> : null}
    {!resource.loading && !resource.error && mode === 'overview' ? <Overview dashboard={resource.dashboard} filters={filters} metricAccess={metricAccess} onOpenVideos={() => navigate('/content/videos')} options={resource.options} setFilters={updateFilters} /> : null}
    {!resource.loading && !resource.error && mode === 'groups' ? <><ContentFilters filters={filters} onChange={updateFilters} options={resource.options} /><KpiStrip dashboard={resource.dashboard} metricAccess={metricAccess} /><div className="content-overview-grid"><GroupChart dashboard={resource.dashboard} metricAccess={metricAccess} /><GroupTable dashboard={resource.dashboard} groupBy={filters.groupBy} metricAccess={metricAccess} /></div></> : null}
    {!resource.loading && !resource.error && mode === 'videos' ? <><ContentFilters filters={filters} onChange={updateFilters} options={resource.options} /><KpiStrip dashboard={resource.dashboard} metricAccess={metricAccess} /><VideosTable filters={filters} metricAccess={metricAccess} onOpen={(row) => setSelectedId(row.id)} onPageChange={setVideoPage} onSortChange={(sort) => { setVideoSort(sort); setVideoPage(1); }} page={videoPage} rows={resource.videos} setFilters={updateFilters} sort={videoSort} total={resource.videoTotal} /><VideoDrawer metricAccess={metricAccess} onClose={() => setSelectedId(null)} onSaved={() => void resource.reload()} options={resource.options} selectedId={selectedId} /></> : null}
    {!resource.loading && !resource.error && mode === 'roi' ? <><ContentFilters filters={filters} onChange={updateFilters} options={resource.options} /><KpiStrip dashboard={resource.dashboard} metricAccess={metricAccess} /><TrendChart dashboard={resource.dashboard} metricAccess={metricAccess} roi /><GroupTable dashboard={resource.dashboard} groupBy={filters.groupBy} metricAccess={metricAccess} /></> : null}
    {mode === 'accounts' ? <AccountsPage /> : null}{mode === 'sources' ? <SourcesPage /> : null}{mode === 'detail' ? <FullDetail metricAccess={metricAccess} videoId={decodeURIComponent(route.path.split('/').pop() ?? '')} /> : null}
  </main>;
}
