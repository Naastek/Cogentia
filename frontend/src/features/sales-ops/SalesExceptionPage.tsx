import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, Button, ConfirmDialog, ContextNote, notification, DataTable, DatePicker, DetailDrawer, ErrorState, FeedbackNotice, FormField, Input, KpiCard, LoadingState, PageHeader, Select, StatusBadge } from '@ds';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import type { Column } from '@ds';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { getRuntimePermissions, usePermission } from '../../lib/permission';
import {
  getSalesException,
  getSalesExceptionFilterOptions,
  listSalesExceptions,
  recalculateSalesException,
  resolveSalesExceptionHistory,
  type SalesExceptionFilters,
  type SalesExceptionFilterOptions,
  type SalesExceptionItem
} from '../../api/services/salesData';
import { ApiError } from '../../api/client';
import './SalesExceptionPage.css';

const emptySummary = { total: 0, blocking: 0, warning: 0 };
const emptyFilterOptions: SalesExceptionFilterOptions = { states: [], platforms: [], shops: [], salesUnits: [], warehouses: [] };
const workspaceStates = new Set(['waiting_platform', 'waiting_outbound', 'amount_attribution_pending', 'price_missing', 'identity_conflict', 'amount_short', 'amount_over', 'reference_amount_warning', 'historical_adjustment_pending', 'duplicate_sales_fact', 'dealer_price_missing']);

const filterKeys = ['severity', 'state', 'platform', 'shopId', 'orderNo', 'sku', 'warehouse', 'month'] as const;

function workspaceFiltersFromUrl(): SalesExceptionFilters {
  const params = new URLSearchParams(window.location.search);
  const state = params.get('state') ?? '';
  const month = params.get('month') ?? '';
  const page = Number(params.get('page'));
  return {
    ...Object.fromEntries(filterKeys.filter((key) => key !== 'state' && key !== 'month').flatMap((key) => {
      const value = params.get(key)?.trim();
      return value ? [[key, value]] : [];
    })),
    ...(Number.isSafeInteger(page) && page > 1 ? { page } : {}),
    ...(workspaceStates.has(state) ? { state } : {}),
    ...(/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? { month } : {})
  };
}

function navigateTo(href: string) {
  window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href, preserveReturnContext: true } }));
}

function sourceLabel(item: SalesExceptionItem) {
  const details = item.sourceDetails;
  if (!details) return '暂无来源记录';
  return details.sourceIdsMasked
    ? `源记录 ${details.sourceCount} 条（标识已隐藏）`
    : `源记录 ${details.sourceCount} 条${details.sourceIds?.length ? `：${details.sourceIds.join('、')}` : ''}`;
}

export function SalesExceptionPage({ route, futureWriteApis = false }: { route?: RouteDefinition; futureWriteApis?: boolean }) {
  const initialWorkspaceFilters = useMemo(() => workspaceFiltersFromUrl(), []);
  const canResolve = usePermission('salesException.manage');
  const canRecalculate = usePermission('salesData.import');
  const [rows, setRows] = useState<SalesExceptionItem[]>([]);
  const [summary, setSummary] = useState(emptySummary);
  const [meta, setMeta] = useState({ total: 0, page: 1, pageSize: 20 });
  const [filters, setFilters] = useState<SalesExceptionFilters>({ page: 1, pageSize: 20, ...initialWorkspaceFilters });
  const [draft, setDraft] = useState<SalesExceptionFilters>(initialWorkspaceFilters);
  const [loading, setLoading] = useState(true);
  const [filterOptions, setFilterOptions] = useState<SalesExceptionFilterOptions>(emptyFilterOptions);
  const [filterOptionsLoading, setFilterOptionsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<SalesExceptionItem | null>(null);
  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(window.location.search).get('exceptionId') ?? '');
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailUnavailable, setDetailUnavailable] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [resolutionAction, setResolutionAction] = useState<'apply' | 'dismiss' | null>(null);
  const [resolving, setResolving] = useState(false);
  const resolutionPending = useRef(false);
  const mounted = useRef(true);
  const listRequest = useRef(0);
  const detailRequest = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; listRequest.current += 1; detailRequest.current += 1; };
  }, []);

  async function load(nextFilters: SalesExceptionFilters = filters) {
    const requestId = ++listRequest.current;
    setLoading(true);
    setError(null);
    try {
      const response = await listSalesExceptions(nextFilters);
      if (!mounted.current || requestId !== listRequest.current) return;
      setRows(response.data);
      setSummary(response.summary ?? emptySummary);
      setMeta({ total: response.meta?.total ?? response.data.length, page: response.meta?.page ?? 1, pageSize: response.meta?.pageSize ?? 20 });
    } catch {
      if (!mounted.current || requestId !== listRequest.current) return;
      setRows([]);
      setSummary(emptySummary);
      setError('销售异常暂时无法加载，请稍后重试。');
    } finally {
      if (mounted.current && requestId === listRequest.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load(filters);
    // The server query is replaced atomically through applyFilters/page actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  useEffect(() => {
    const url = new URL(window.location.href);
    for (const key of filterKeys) {
      url.searchParams.delete(key);
      if (filters[key]) url.searchParams.set(key, String(filters[key]));
    }
    url.searchParams.delete('page');
    if (Number(filters.page) > 1) url.searchParams.set('page', String(filters.page));
    url.searchParams.delete('exceptionId');
    if (selectedId) url.searchParams.set('exceptionId', selectedId);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [filters, selectedId]);

  useEffect(() => {
    let active = true;
    getSalesExceptionFilterOptions()
      .then((response) => { if (active) setFilterOptions({ ...emptyFilterOptions, ...response.data }); })
      .catch(() => { if (active) setFilterOptions(emptyFilterOptions); })
      .finally(() => { if (active) setFilterOptionsLoading(false); });
    return () => { active = false; };
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const requestId = ++detailRequest.current;
    setDetailLoading(true);
    setDetailError(null);
    setDetailUnavailable(false);
    try {
      const response = await getSalesException(id);
      if (!mounted.current || requestId !== detailRequest.current) return;
      setSelected(response.data);
    } catch (failure) {
      if (!mounted.current || requestId !== detailRequest.current) return;
      if (failure instanceof ApiError && failure.code === 'SALES_EXCEPTION_NOT_FOUND') setDetailUnavailable(true);
      else setDetailError('无法确认异常的最新状态，请刷新重试。');
      setSelected(null);
    } finally {
      if (mounted.current && requestId === detailRequest.current) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
    return () => { detailRequest.current += 1; };
  }, [loadDetail, selectedId]);

  function openDetail(row: SalesExceptionItem) {
    setSelected(null);
    setDetailLoading(true);
    setSelectedId(row.id);
  }

  function closeDetail() {
    if (resolutionPending.current) return;
    setResolutionAction(null);
    detailRequest.current += 1;
    setSelectedId('');
    setSelected(null);
    setDetailError(null);
  }

  async function recalculate() {
    if (!selected) return;
    const operation = beginAppOperation('正在重新计算销售异常…', { dedupeKey: `sales-exception-recalculate-${selected.id}` });
    setRecalculating(true);
    try {
      const response = await recalculateSalesException(selected.id);
      if (!mounted.current) return;
      setSelected(response.data.exception);
      if (!response.data.exception) closeDetail();
      await load(filters);
      operation.update({ message: '销售异常已重新计算。', tone: 'success' });
    } catch (failure) {
      operation.dismiss();
      notifyApiError(failure, '重新计算失败，请稍后重试。', { dedupeKey: `sales-exception-recalculate-${selected.id}` });
    } finally {
      if (mounted.current) setRecalculating(false);
    }
  }

  async function resolveHistory() {
    if (!selected || !resolutionAction || !canResolve || !futureWriteApis || !selected.resolvable || resolutionPending.current || recalculating) return;
    if (selected.resolutionActions && !selected.resolutionActions.includes(resolutionAction)) return;
    const id = selected.id;
    const action = resolutionAction;
    resolutionPending.current = true;
    setResolving(true);
    try {
      await resolveSalesExceptionHistory(id, action);
      if (!mounted.current) return;
      setResolutionAction(null);
      notification.success(action === 'apply' ? '历史调整已应用，历史订单已按当前来源重新聚合。' : '已忽略历史调整，记录保留且未重新计算。');
      await Promise.all([load(filters), loadDetail(id)]);
    } catch (failure) {
      if (mounted.current) notifyApiError(failure, '历史调整处理失败，请稍后重试。');
    } finally {
      resolutionPending.current = false;
      if (mounted.current) setResolving(false);
    }
  }

  const columns = useMemo<Array<Column<SalesExceptionItem>>>(() => [
    { key: 'severity', title: '级别', width: 90, render: (row) => <StatusBadge label={row.severity === 'blocking' ? '阻断' : '提示'} size="sm" status={row.severity === 'blocking' ? 'danger' : 'warning'} /> },
    { key: 'title', title: '异常类型', width: 190 },
    { key: 'orderNo', title: '平台订单号', minWidth: 180 },
    { key: 'platform', title: '平台', width: 100 },
    { key: 'shopName', title: '店铺', width: 150, render: (row) => row.shopName || row.shopId || '—' },
    { key: 'skuCodes', title: '货品编号', width: 160, render: (row) => row.skuCodes.join('、') || '—' },
    { key: 'warehouses', title: '仓库', width: 160, render: (row) => row.warehouses.join('、') || '—' },
    { key: 'settlementMonth', title: '月份', width: 100 }
  ], []);

  function setDraftField(key: keyof SalesExceptionFilters, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function applyFilters() {
    setFilters({ ...draft, page: 1, pageSize: meta.pageSize });
  }

  function clearFilters() {
    setDraft({});
    setFilters({ page: 1, pageSize: meta.pageSize });
  }

  const hasActiveFilters = Object.entries(filters).some(([key, value]) => (
    key !== 'page' && key !== 'pageSize' && String(value ?? '').trim().length > 0
  ));

  return (
    <AppShell activeCenter={route?.centerId ?? 'sales'} activePage={route?.pageId ?? 'sales-exceptions'} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <div className="sales-exception-page">
        <PageHeader title={route?.title ?? '销售异常中心'} description="修正来源数据后，状态会自动更新。" />

        <section aria-label="异常摘要" className="sales-exception-page__summary">
          <KpiCard format="quantity" loading={loading} error={error ? { message: '暂不可用' } : null} title="全部异常" value={summary.total} />
          <KpiCard format="quantity" loading={loading} error={error ? { message: '暂不可用' } : null} status={!loading && !error && summary.blocking ? 'warning' : 'normal'} title="阻断异常" value={summary.blocking} />
          <KpiCard format="quantity" loading={loading} error={error ? { message: '暂不可用' } : null} title="提示异常" value={summary.warning} />
        </section>

        <section aria-label="异常筛选" className="sales-exception-page__filters">
          <FormField label="级别"><Select ariaLabel="级别筛选" value={draft.severity ?? ''} onValueChange={(value) => setDraftField('severity', value)} options={[{ label: '全部', value: '' }, { label: '阻断', value: 'blocking' }, { label: '提示', value: 'warning' }]} /></FormField>
          <FormField label="状态"><Select ariaLabel="状态筛选" loading={filterOptionsLoading} value={draft.state ?? ''} onValueChange={(value) => setDraftField('state', value)} options={filterOptions.states} placeholder="全部状态" /></FormField>
          <FormField label="平台"><Select ariaLabel="平台条件" loading={filterOptionsLoading} value={draft.platform ?? ''} onValueChange={(value) => setDraft((current) => ({ ...current, platform: value, shopId: '' }))} options={filterOptions.platforms} placeholder="全部平台" /></FormField>
          <FormField label="店铺"><Select ariaLabel="店铺筛选" loading={filterOptionsLoading} value={draft.shopId ?? ''} onValueChange={(value) => setDraftField('shopId', value)} options={draft.platform ? filterOptions.shops.filter((option) => option.platform === draft.platform) : filterOptions.shops} placeholder="全部店铺" /></FormField>
          <FormField label="订单"><Input aria-label="订单筛选" value={draft.orderNo ?? ''} onChange={(event) => setDraftField('orderNo', event.target.value)} /></FormField>
          <FormField label="货品编号"><Select ariaLabel="货品编号筛选" loading={filterOptionsLoading} value={draft.sku ?? ''} onValueChange={(value) => setDraftField('sku', value)} options={filterOptions.salesUnits} placeholder="全部货品" /></FormField>
          <FormField label="仓库"><Select ariaLabel="仓库筛选" loading={filterOptionsLoading} value={draft.warehouse ?? ''} onValueChange={(value) => setDraftField('warehouse', value)} options={filterOptions.warehouses} placeholder="全部仓库" /></FormField>
          <FormField label="月份"><DatePicker ariaLabel="月份筛选" mode="month" value={draft.month ?? ''} onValueChange={(value) => setDraftField('month', value)} /></FormField>
          <div className="sales-exception-page__filters-actions">
            <Button onClick={applyFilters} variant="primary">查询</Button>
            {hasActiveFilters ? <Button onClick={clearFilters} variant="ghost">清空筛选</Button> : null}
          </div>
        </section>

        {error ? <ErrorState description={error} onRetry={() => void load(filters)} title="销售异常暂时不可用" /> : null}
        {loading ? <LoadingState label="正在加载销售异常" skeleton={{ rows: 6, variant: 'table' }} /> : !error ? (
          <>
            <DataTable columns={columns} density="compact" emptyState={{ title: hasActiveFilters ? '当前筛选没有异常' : '暂无销售异常', description: hasActiveFilters ? '可以清空筛选查看全部记录。' : undefined }} manualFiltering="all" preferenceKey="sales-ops.sales-exceptions" rowKey="id" rows={rows} onRowClick={openDetail} />
            {meta.total > meta.pageSize ? <nav aria-label="异常列表分页" className="sales-exception-page__pagination" data-floating-action-avoidance>
              <Button disabled={meta.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: Math.max(1, meta.page - 1) }))} variant="secondary">上一页</Button>
              <span>第 {meta.page} 页</span>
              <Button disabled={meta.page * meta.pageSize >= meta.total} onClick={() => setFilters((current) => ({ ...current, page: meta.page + 1 }))} variant="secondary">下一页</Button>
            </nav> : null}
          </>
        ) : null}

        <DetailDrawer
          open={Boolean(selectedId)}
          loading={detailLoading}
          title="异常详情"
          subtitle={selected ? `${selected.platform} · ${selected.orderNo}` : undefined}
          status={selected?.severity === 'blocking' ? 'danger' : 'warning'}
          onClose={closeDetail}
          footerActions={selected && !detailLoading && !detailError ? [
            ...(selected.resolutionTarget ? [{ key: 'target', label: `前往${selected.resolutionTarget.label}`, disabled: resolving, onClick: () => navigateTo(selected.resolutionTarget.href), variant: 'secondary' as const }] : []),
            ...(canRecalculate && futureWriteApis && selected.recalculable ? [{ key: 'recalculate', label: '重新计算', disabled: resolving, loading: recalculating, loadingLabel: '正在重新计算', onClick: () => void recalculate(), variant: 'primary' as const }] : []),
            ...(selected.resolvable && futureWriteApis ? (selected.resolutionActions ?? ['apply', 'dismiss'] as const).map((action) => ({ key: action, label: action === 'apply' ? '应用历史调整' : '忽略', disabled: !canResolve || resolving || recalculating, loading: resolving && resolutionAction === action, onClick: () => setResolutionAction(action), variant: action === 'apply' ? 'primary' as const : 'secondary' as const })) : [])
          ] : []}
        >
          {detailUnavailable ? <FeedbackNotice tone="info" title="该异常已不在当前异常列表中">服务器未找到该异常，可能已解决；请核对最新列表及来源记录。</FeedbackNotice> : null}
          {detailError ? <ErrorState title="异常详情暂时不可用" description={detailError} onRetry={() => void loadDetail(selectedId)} /> : null}
          {selected ? <div className="sales-exception-page__detail">
            <StatusBadge label={selected.severity === 'blocking' ? '阻断异常' : '提示异常'} status={selected.severity === 'blocking' ? 'danger' : 'warning'} />
            <h3>{selected.title}</h3>
            {selected.resolvable && futureWriteApis && !canResolve ? <ContextNote>缺少销售异常管理权限（salesException.manage），无法处理历史调整。</ContextNote> : null}
            <dl><dt>店铺</dt><dd>{selected.shopName || selected.shopId || '—'}</dd><dt>平台订单号</dt><dd>{selected.orderNo}</dd><dt>货品编号</dt><dd>{selected.skuCodes.join('、') || '—'}</dd><dt>仓库</dt><dd>{selected.warehouses.join('、') || '—'}</dd><dt>结算月份</dt><dd>{selected.settlementMonth || '—'}</dd><dt>来源</dt><dd>{sourceLabel(selected)}</dd></dl>
            <FeedbackNotice tone="warning">{canRecalculate && futureWriteApis && selected.recalculable
              ? '维护来源数据后，可在此重新计算并检查异常状态。'
              : '维护来源数据后，返回此页检查最新状态；若仍阻断，请联系销售数据负责人核对。'}</FeedbackNotice>
          </div> : null}
        </DetailDrawer>
        <ConfirmDialog
          open={resolutionAction !== null}
          title={resolutionAction === 'apply' ? '应用历史调整' : '忽略历史调整'}
          description={resolutionAction === 'apply' ? '将按当前来源重新聚合该历史订单，更新相关销售结果。确认应用历史调整？' : '将忽略该调整记录，保留记录但不重算历史订单。确认忽略？'}
          confirmText={resolutionAction === 'apply' ? '确认应用' : '确认忽略'}
          loading={resolving}
          onConfirm={() => void resolveHistory()}
          onCancel={() => setResolutionAction(null)}
        />
      </div>
    </AppShell>
  );
}
