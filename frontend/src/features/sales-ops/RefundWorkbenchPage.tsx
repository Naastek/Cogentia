import { useEffect, useMemo, useState } from 'react';
import { AppShell, Button, Checkbox, ConfirmDialog, DataTable, DatePicker, DetailDrawer, ErrorState, FeedbackNotice, FormField, Input, LoadingState, MoneyText, PageHeader, PromptDialog, Select, StatusBadge, Textarea } from '@ds';
import type { Column } from '@ds';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import {
  createSalesRefundDraft,
  approveSalesRefundAdjustment,
  confirmSalesRefundRecord,
  correctSalesRefundRecord,
  getSalesDashboardV2FilterOptions,
  getRefundWorkbenchOrder,
  listRefundWorkbenchOrders,
  reverseSalesRefundRecord,
  submitSalesRefundDraft,
  updateSalesRefundDraft,
  type RefundWorkbenchFilters,
  type RefundWorkbenchLine,
  type RefundWorkbenchOrder,
  type RefundWorkbenchOrderDetail,
  type NetSalesFilterOptions,
  type SalesRefundRecord,
  type SalesRefundType,
  type SaveSalesRefundDraftInput
} from '../../api/services/salesData';
import { getRuntimePermissions, usePermission } from '../../lib/permission';
import './RefundWorkbenchPage.css';

const statusLabels = {
  none: '未退款',
  draft: '草稿',
  pending: '待核实',
  confirmed: '已确认',
  reversed: '已冲销'
} as const;

function money(cents?: number) {
  return typeof cents === 'number' ? <MoneyText value={cents / 100} /> : '金额已隐藏';
}

function decimalToCents(value: string) {
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(value.trim());
  if (!match) throw new Error('退款金额最多保留两位小数。');
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
}

function statusTone(status: RefundWorkbenchOrder['refundStatus']) {
  if (status === 'pending') return 'warning';
  if (status === 'confirmed') return 'active';
  if (status === 'draft') return 'pending';
  return 'disabled';
}

type LineDraft = { refundAmount: string; returnQuantity: string };
type RefundTableRow = RefundWorkbenchOrder & { actions: string };
type ReasonPrompt =
  | { kind: 'correction'; recordId: string; input: SaveSalesRefundDraftInput; reason: string }
  | { kind: 'approve-adjustment'; adjustmentId: string; reason: string }
  | { kind: 'reverse'; recordId: string; reason: string };
const emptyFilterOptions: NetSalesFilterOptions = { platforms: [], shops: [], salesUnits: [], combinations: [], warehouses: [] };

export function RefundWorkbenchPage({ route, futureWriteApis = false }: { route?: RouteDefinition; futureWriteApis?: boolean }) {
  const canManage = usePermission('salesRefund.manage');
  const canApprove = usePermission('salesRefund.approve');
  const [rows, setRows] = useState<RefundWorkbenchOrder[]>([]);
  const [meta, setMeta] = useState({ total: 0, page: 1, pageSize: 20 });
  const [filters, setFilters] = useState<RefundWorkbenchFilters>({ page: 1, pageSize: 20 });
  const [draftFilters, setDraftFilters] = useState<RefundWorkbenchFilters>({});
  const [loading, setLoading] = useState(true);
  const [filterOptions, setFilterOptions] = useState<NetSalesFilterOptions>(emptyFilterOptions);
  const [filterOptionsLoading, setFilterOptionsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<RefundWorkbenchOrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedLineIds, setSelectedLineIds] = useState<Set<string>>(new Set());
  const [lineDrafts, setLineDrafts] = useState<Record<string, LineDraft>>({});
  const [refundType, setRefundType] = useState<SalesRefundType>('refund_only');
  const [handler, setHandler] = useState('');
  const [notes, setNotes] = useState('');
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [correctingRecordId, setCorrectingRecordId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<SalesRefundRecord | null>(null);
  const [reasonPrompt, setReasonPrompt] = useState<ReasonPrompt | null>(null);

  async function load(nextFilters: RefundWorkbenchFilters = filters) {
    setLoading(true);
    setError(null);
    try {
      const response = await listRefundWorkbenchOrders(nextFilters);
      setRows(response.data);
      setMeta({ total: response.meta?.total ?? response.data.length, page: response.meta?.page ?? 1, pageSize: response.meta?.pageSize ?? 20 });
    } catch (failure) {
      setError(getApiErrorMessage(failure, '退款订单加载失败，请稍后重试。'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(filters);
    // Filters are replaced atomically by search and pagination actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  useEffect(() => {
    let active = true;
    getSalesDashboardV2FilterOptions()
      .then((response) => { if (active) setFilterOptions({ ...emptyFilterOptions, ...response.data }); })
      .catch(() => { if (active) setFilterOptions(emptyFilterOptions); })
      .finally(() => { if (active) setFilterOptionsLoading(false); });
    return () => { active = false; };
  }, []);

  function resetDraft() {
    setSelectedLineIds(new Set());
    setLineDrafts({});
    setRefundType('refund_only');
    setHandler('');
    setNotes('');
    setEditingDraftId(null);
    setSavedDraftId(null);
    setCorrectingRecordId(null);
  }

  async function refreshDetail(orderId: string) {
    const response = await getRefundWorkbenchOrder(orderId);
    setDetail(response.data);
    return response.data;
  }

  async function openDetail(row: RefundWorkbenchOrder) {
    resetDraft();
    setDetail({ ...row, lines: [], refundRecords: [] });
    setDetailLoading(true);
    setError(null);
    try {
      await refreshDetail(row.id);
    } catch (failure) {
      setError(getApiErrorMessage(failure, '订单退款详情加载失败，请稍后重试。'));
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }

  function toggleLine(lineId: string) {
    setSelectedLineIds((current) => {
      const next = new Set(current);
      if (next.has(lineId)) next.delete(lineId);
      else next.add(lineId);
      return next;
    });
  }

  function selectWholeOrder() {
    if (!detail) return;
    setSelectedLineIds(new Set(detail.lines.map((line) => line.id)));
  }

  function setLineField(lineId: string, field: keyof LineDraft, value: string) {
    setLineDrafts((current) => ({
      ...current,
      [lineId]: { ...(current[lineId] ?? { refundAmount: '', returnQuantity: '' }), [field]: value }
    }));
  }

  function draftInput(): SaveSalesRefundDraftInput {
    if (!detail || selectedLineIds.size === 0) throw new Error('请至少选择一条货品明细。');
    if (!handler.trim()) throw new Error('请填写经办人。');
    const lines = detail.lines.filter((line) => selectedLineIds.has(line.id)).map((line) => ({
      postedSalesLineId: line.id,
      refundAmountCents: decimalToCents(lineDrafts[line.id]?.refundAmount ?? ''),
      returnQuantity: Number(lineDrafts[line.id]?.returnQuantity || 0)
    }));
    if (lines.some((line) => !Number.isFinite(line.returnQuantity) || line.returnQuantity < 0)) throw new Error('退货数量必须是非负数。');
    return { postedOrderId: detail.id, refundType, handler: handler.trim(), notes: notes.trim(), lines };
  }

  async function persistDraft(input: SaveSalesRefundDraftInput, correctionReason?: string) {
    if (!detail) return false;
    const operation = beginAppOperation(correctionReason ? '正在保存退款更正草稿…' : '正在保存退款草稿…', { dedupeKey: 'sales-refund-save' });
    setSaving(true);
    try {
      const response = correctingRecordId
        ? await correctSalesRefundRecord(correctingRecordId, correctionReason!, input)
        : editingDraftId ? await updateSalesRefundDraft(editingDraftId, input) : await createSalesRefundDraft(input);
      const saved = ('correction' in response.data ? response.data.correction : response.data) as SalesRefundRecord | null;
      setSavedDraftId(saved?.id ?? null);
      setEditingDraftId(saved?.id ?? null);
      setCorrectingRecordId(null);
      const successMessage = 'correction' in response.data
        ? saved ? '原退款已追加冲销，更正草稿已创建。' : '锁账月份更正已提交审批；审批后才会冲销原退款并创建更正草稿。'
        : '退款草稿已保存。';
      operation.update({ message: successMessage, tone: 'success' });
      await refreshDetail(detail.id);
      await load(filters);
      return true;
    } catch (failure) {
      operation.dismiss();
      notifyApiError(failure, '退款草稿保存失败。', { dedupeKey: 'sales-refund-save' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  function saveDraft() {
    try {
      const input = draftInput();
      if (correctingRecordId) {
        setReasonPrompt({ kind: 'correction', input, reason: '', recordId: correctingRecordId });
        return;
      }
      void persistDraft(input);
    } catch (failure) {
      notifyApiError(failure, '退款草稿校验失败。', { dedupeKey: 'sales-refund-validation' });
    }
  }

  async function submitDraft() {
    const id = savedDraftId ?? editingDraftId;
    if (!detail || !id) return;
    const operation = beginAppOperation('正在提交退款记录…', { dedupeKey: 'sales-refund-submit' });
    setSaving(true);
    try {
      await submitSalesRefundDraft(id);
      operation.update({ message: '退款记录已提交待核实。', tone: 'success' });
      setSavedDraftId(null);
      setEditingDraftId(null);
      await refreshDetail(detail.id);
      await load(filters);
    } catch (failure) {
      operation.dismiss();
      notifyApiError(failure, '退款记录提交失败。', { dedupeKey: 'sales-refund-submit' });
    } finally {
      setSaving(false);
    }
  }

  async function confirmPendingRefund() {
    if (!detail || !confirmTarget) return;
    const operation = beginAppOperation('正在确认退款…', { dedupeKey: 'sales-refund-confirm' });
    setSaving(true);
    try {
      await confirmSalesRefundRecord(confirmTarget.id);
      setConfirmTarget(null);
      operation.update({ message: '退款已确认并计入原销售月份。', tone: 'success' });
      await refreshDetail(detail.id);
      await load(filters);
    } catch (failure) {
      operation.dismiss();
      notifyApiError(failure, '退款确认失败。', { dedupeKey: 'sales-refund-confirm' });
    } finally {
      setSaving(false);
    }
  }

  async function approveAdjustment(adjustmentId: string, reason: string) {
    if (!detail) return false;
    const operation = beginAppOperation('正在审批历史月份退款调整…', { dedupeKey: `sales-refund-approve-${adjustmentId}` });
    setSaving(true);
    try {
      await approveSalesRefundAdjustment(adjustmentId, reason);
      operation.update({ message: '历史月份退款调整已审批，后续版本已追加。', tone: 'success' });
      await refreshDetail(detail.id);
      return true;
    } catch (failure) {
      operation.dismiss();
      notifyApiError(failure, '历史月份退款调整审批失败，请重试。', { dedupeKey: `sales-refund-approve-${adjustmentId}` });
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function reverseRefund(recordId: string, reason: string) {
    if (!detail) return false;
    const operation = beginAppOperation('正在冲销退款…', { dedupeKey: `sales-refund-reverse-${recordId}` });
    setSaving(true);
    try {
      await reverseSalesRefundRecord(recordId, reason);
      operation.update({ message: '退款已冲销，并保留原记录及追加式逆向版本。', tone: 'success' });
      await refreshDetail(detail.id);
      await load(filters);
      return true;
    } catch (failure) {
      operation.dismiss();
      notifyApiError(failure, '退款冲销失败。', { dedupeKey: `sales-refund-reverse-${recordId}` });
      return false;
    } finally {
      setSaving(false);
    }
  }

  function editDraft(record: SalesRefundRecord) {
    setEditingDraftId(record.id);
    setSavedDraftId(record.id);
    setRefundType(record.refundType);
    setHandler(record.handler);
    setNotes(record.notes);
    setSelectedLineIds(new Set(record.lines.map((line) => line.postedSalesLineId)));
    setLineDrafts(Object.fromEntries(record.lines.map((line) => [line.postedSalesLineId, {
      refundAmount: typeof line.refundAmountCents === 'number' ? (line.refundAmountCents / 100).toFixed(2) : '',
      returnQuantity: String(line.returnQuantity)
    }])));
  }

  function startCorrection(record: SalesRefundRecord) {
    editDraft(record);
    setEditingDraftId(null);
    setSavedDraftId(null);
    setCorrectingRecordId(record.id);
  }

  function confirmReasonPrompt(reason: string) {
    if (!reasonPrompt || saving) return;
    const prompt = reasonPrompt;
    if (prompt.kind === 'correction') {
      void persistDraft(prompt.input, reason).then((completed) => completed && setReasonPrompt(null));
      return;
    }
    if (prompt.kind === 'approve-adjustment') {
      void approveAdjustment(prompt.adjustmentId, reason).then((completed) => completed && setReasonPrompt(null));
      return;
    }
    void reverseRefund(prompt.recordId, reason).then((completed) => completed && setReasonPrompt(null));
  }

  const pageRows = useMemo<RefundTableRow[]>(() => rows.map((row) => ({ ...row, actions: '' })), [rows]);
  const orderColumns: Array<Column<RefundTableRow>> = [
    { key: 'orderNo', title: '平台订单号', minWidth: 150, render: (row) => <strong>{row.orderNo}</strong> },
    { key: 'platform', title: '平台 / 店铺', minWidth: 160, render: (row) => <span>{row.platform}<small>{row.shopName || row.shopId}</small></span> },
    { key: 'orderDate', title: '订单日期', width: 120, render: (row) => row.orderDate || '—' },
    { key: 'settlementMonth', title: '结算月份', width: 110 },
    { key: 'skuCodes', title: '货品编号', minWidth: 160, render: (row) => row.skuCodes.join('、') },
    { key: 'expressNos', title: '快递单', minWidth: 140, render: (row) => row.expressNos.join('、') || '—' },
    { key: 'originalAmountCents', title: '原销售额', width: 116, align: 'right', render: (row) => money(row.originalAmountCents) },
    { key: 'refundStatus', title: '退款进度', width: 110, render: (row) => <StatusBadge label={statusLabels[row.refundStatus]} size="sm" status={statusTone(row.refundStatus)} /> },
    { key: 'actions', reorderable: false, title: '操作', width: 120, render: (row) => <Button aria-label={`处理 ${row.orderNo}`} onClick={() => void openDetail(row)} variant="secondary">查看 / 处理</Button> }
  ];

  return (
    <AppShell activeCenter={route?.centerId ?? 'sales'} activePage={route?.pageId ?? 'sales-refunds'} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <div className="refund-workbench-page">
        <PageHeader title={route?.title ?? '退款处理'} description="搜索已正式入账订单，按具体销售明细保存退款草稿并提交待核实；退款不会自动修改库存。" meta={<StatusBadge label="已入账订单" size="sm" status="active" />} />

        <section aria-label="退款订单筛选" className="refund-workbench-page__filters">
          <FormField className="refund-workbench-page__filter-field" label="搜索"><Input aria-label="订单或货品搜索" onChange={(event) => setDraftFilters((current) => ({ ...current, keyword: event.target.value }))} placeholder="订单号、快递单、店铺或货品编号" value={draftFilters.keyword ?? ''} /></FormField>
          <FormField label="平台"><Select ariaLabel="退款平台筛选" loading={filterOptionsLoading} value={draftFilters.platform ?? ''} onValueChange={(value) => setDraftFilters((current) => ({ ...current, platform: value, shopId: '' }))} options={filterOptions.platforms} placeholder="全部平台" /></FormField>
          <FormField label="店铺"><Select ariaLabel="退款店铺筛选" loading={filterOptionsLoading} value={draftFilters.shopId ?? ''} onValueChange={(value) => setDraftFilters((current) => ({ ...current, shopId: value }))} options={draftFilters.platform ? filterOptions.shops.filter((option) => option.platform === draftFilters.platform) : filterOptions.shops} placeholder="全部店铺" /></FormField>
          <FormField label="月份"><DatePicker ariaLabel="退款月份筛选" mode="month" value={draftFilters.month ?? ''} onValueChange={(value) => setDraftFilters((current) => ({ ...current, month: value }))} /></FormField>
          <FormField label="进度"><Select ariaLabel="退款进度筛选" value={draftFilters.refundStatus ?? ''} onValueChange={(value) => setDraftFilters((current) => ({ ...current, refundStatus: value as RefundWorkbenchFilters['refundStatus'] }))} options={[{ label: '全部', value: '' }, { label: '未退款', value: 'none' }, { label: '草稿', value: 'draft' }, { label: '待核实', value: 'pending' }, { label: '已确认', value: 'confirmed' }, { label: '已冲销', value: 'reversed' }]} /></FormField>
          <Button onClick={() => setFilters({ ...draftFilters, page: 1, pageSize: meta.pageSize })} variant="primary">查询订单</Button>
        </section>

        {error ? <ErrorState description={error} onRetry={() => void load(filters)} title="退款工作台暂时不可用" /> : null}
        {loading ? <LoadingState label="正在加载退款订单" skeleton={{ rows: 8, variant: 'table' }} /> : <DataTable columns={orderColumns} density="compact" emptyState={{ title: '当前筛选范围内没有已入账订单。', description: '调整筛选条件，或先在销售数据导入中心入账订单后再处理退款。' }} manualFiltering="all" preferenceKey="sales-ops.refund-workbench.orders" rowKey="id" rows={pageRows} />}
        {meta.total > meta.pageSize ? <nav aria-label="退款订单分页" className="refund-workbench-page__pagination" data-floating-action-avoidance><Button disabled={meta.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: Math.max(1, meta.page - 1) }))} variant="secondary">上一页</Button><span>第 {meta.page} 页</span><Button disabled={meta.page * meta.pageSize >= meta.total} onClick={() => setFilters((current) => ({ ...current, page: meta.page + 1 }))} variant="secondary">下一页</Button></nav> : null}

        <DetailDrawer
          layout="workspace"
          open={Boolean(detail)}
          loading={detailLoading}
          title="订单退款详情"
          subtitle={detail ? `${detail.platform} · ${detail.orderNo}` : undefined}
          width="xl"
          onClose={() => { setDetail(null); resetDraft(); }}
          footerActions={detail && canManage && futureWriteApis ? [
            { key: 'save', label: correctingRecordId ? '保存更正草稿' : editingDraftId ? '更新草稿' : '保存草稿', loading: saving, loadingLabel: '正在保存', onClick: saveDraft, disabled: saving, variant: 'secondary' },
            ...((savedDraftId ?? editingDraftId) ? [{ key: 'submit', label: '提交待核实', loading: saving, loadingLabel: '正在提交', onClick: () => void submitDraft(), disabled: saving, variant: 'primary' as const }] : [])
          ] : []}
        >
          {detail ? <div className="refund-workbench-page__drawer">
            <section className="refund-workbench-page__order-summary" aria-label="订单可退款摘要"><div><span>原销售额</span><strong>{money(detail.originalAmountCents)}</strong></div><div><span>已确认退款</span><strong>{money(detail.confirmedRefundAmountCents)}</strong></div><div><span>剩余可退</span><strong>{money(detail.remainingRefundAmountCents)}</strong></div></section>
            {typeof detail.remainingRefundAmountCents === 'number' ? <p className="refund-workbench-page__remaining">剩余可退 {money(detail.remainingRefundAmountCents)}</p> : null}
            {canManage && futureWriteApis ? <section className="refund-workbench-page__editor" aria-label="退款草稿编辑">
              <div className="refund-workbench-page__editor-heading"><h3>选择退款明细</h3><Button onClick={selectWholeOrder} variant="secondary">选择整单</Button></div>
              <div className="refund-workbench-page__lines">{detail.lines.map((line: RefundWorkbenchLine) => {
                const checked = selectedLineIds.has(line.id);
                return <article className={checked ? 'refund-workbench-page__line is-selected' : 'refund-workbench-page__line'} key={line.id}>
                  <div className="refund-workbench-page__line-select"><Checkbox aria-label={`选择 ${line.skuCode}`} checked={checked} onChange={() => toggleLine(line.id)} /><strong>{line.skuCode}</strong><span>原数量 {line.quantity} · 剩余可退 {line.remainingReturnQuantity}</span></div>
                  <div className="refund-workbench-page__line-amounts">
                    <span>原销售 {money(line.originalAmountCents)}</span>
                    <span>已确认 {money(line.confirmedRefundAmountCents)}</span>
                    <span>剩余可退 {money(line.remainingRefundAmountCents)}</span>
                  </div>
                  {checked ? <div className="refund-workbench-page__line-fields"><FormField className="refund-workbench-page__form-field" label="实际退款金额"><Input aria-label={`${line.skuCode} 实际退款金额`} inputMode="decimal" onChange={(event) => setLineField(line.id, 'refundAmount', event.target.value)} value={lineDrafts[line.id]?.refundAmount ?? ''} /></FormField><FormField className="refund-workbench-page__form-field" label="退货数量"><Input aria-label={`${line.skuCode} 退货数量`} inputMode="decimal" onChange={(event) => setLineField(line.id, 'returnQuantity', event.target.value)} value={lineDrafts[line.id]?.returnQuantity ?? ''} /></FormField></div> : null}
                </article>;
              })}</div>
              <div className="refund-workbench-page__form"><FormField className="refund-workbench-page__form-field" label="退款类型"><Select ariaLabel="退款类型" onValueChange={(value) => setRefundType(value as SalesRefundType)} options={[{ label: '仅退款', value: 'refund_only' }, { label: '退货退款', value: 'return_refund' }]} value={refundType} /></FormField><FormField className="refund-workbench-page__form-field" label="经办人"><Input aria-label="经办人" onChange={(event) => setHandler(event.target.value)} value={handler} /></FormField><FormField className="refund-workbench-page__form-field refund-workbench-page__notes" label="退款备注"><Textarea aria-label="退款备注" onChange={(event) => setNotes(event.target.value)} value={notes} /></FormField></div>
            </section> : <p className="refund-workbench-page__read-only">当前账号仅可查看退款记录。</p>}
            {canManage && !futureWriteApis ? <p className="refund-workbench-page__read-only">退款写入能力尚未开放，当前仅可查看。</p> : null}
            {correctingRecordId ? <FeedbackNotice title="正在更正已确认退款" tone="warning">修改退款明细后保存，并填写更正原因。系统会保留原退款及关联版本。</FeedbackNotice> : null}
            <section aria-label="退款记录" className="refund-workbench-page__history"><h3>退款记录</h3>{detail.refundRecords.length === 0 ? <p>暂无退款记录。</p> : detail.refundRecords.map((record) => <article key={record.id}><div><StatusBadge label={statusLabels[record.status]} size="sm" status={statusTone(record.status)} /><strong>{record.refundType === 'refund_only' ? '仅退款' : '退货退款'}</strong><span>{money(record.totalRefundAmountCents)}</span></div><p>{record.handler} · {record.notes || '无备注'}</p><p>登记：{record.createdBy} · {record.createdAt}{record.confirmedAt ? `；确认：${record.confirmedBy ?? '—'} · ${record.confirmedAt}` : ''}{record.reversedAt ? `；冲销：${record.reversedBy ?? '—'} · ${record.reversedAt}` : ''}</p>{record.adjustments?.map((adjustment) => <div key={adjustment.id} className="refund-workbench-page__remaining"><strong>{adjustment.settlementMonth} 历史月份调整</strong> · {adjustment.status === 'approved' ? `已审批，后续版本 ${adjustment.versionNo ?? '—'}` : '待审批'} · {money(adjustment.totalRefundAmountCents)} · 退货 {adjustment.totalReturnQuantity ?? 0}<br />{adjustment.effects.map((effect) => <span key={`${effect.postedSalesLineId}-${effect.settlementMonth}`}>{effect.salesUnitId}：{money(effect.refundAmountCents)} / 退货 {effect.returnQuantity}<br /></span>)}登记：{adjustment.requestedBy} · {adjustment.requestedAt}{adjustment.approvedAt ? `；审批：${adjustment.approvedBy ?? '—'} · ${adjustment.approvedAt}` : ''}{adjustment.status === 'pending_adjustment' && canApprove && futureWriteApis ? <Button disabled={saving} onClick={() => setReasonPrompt({ kind: 'approve-adjustment', adjustmentId: adjustment.id, reason: '' })} variant="primary">审批历史调整</Button> : null}</div>)}<div className="refund-workbench-page__history-actions">{record.status === 'draft' && canManage && futureWriteApis ? <Button onClick={() => editDraft(record)} variant="secondary">编辑草稿</Button> : null}{record.status === 'pending' && canManage && futureWriteApis ? <Button onClick={() => setConfirmTarget(record)} variant="primary">确认退款</Button> : null}{record.status === 'confirmed' && canManage && futureWriteApis ? <><Button disabled={saving || record.adjustments?.some((adjustment) => adjustment.status !== 'approved')} onClick={() => setReasonPrompt({ kind: 'reverse', recordId: record.id, reason: '' })} variant="secondary">冲销退款</Button><Button disabled={saving || record.adjustments?.some((adjustment) => adjustment.status !== 'approved')} onClick={() => startCorrection(record)} variant="secondary">更正退款</Button></> : null}</div></article>)}</section>
          </div> : null}
        </DetailDrawer>
        <ConfirmDialog
          open={Boolean(confirmTarget)}
          title="确认退款"
          description={confirmTarget ? `本次确认退款 ${money(confirmTarget.totalRefundAmountCents)}。确认后将按原销售月份计入净销售数据，且不能直接编辑或删除。` : undefined}
          confirmText="确认退款"
          loading={saving}
          cancelDisabled={saving}
          onCancel={() => setConfirmTarget(null)}
          onConfirm={() => void confirmPendingRefund()}
        />
        <PromptDialog
          cancelDisabled={saving}
          confirmText={reasonPrompt?.kind === 'reverse' ? '确认冲销' : reasonPrompt?.kind === 'approve-adjustment' ? '确认审批' : '保存更正草稿'}
          description={reasonPrompt?.kind === 'correction' ? '更正会保留原退款及关联版本，请说明更正原因。' : reasonPrompt?.kind === 'approve-adjustment' ? '审批后会为锁账月份追加后续版本，请说明审批依据。' : '冲销会保留原记录并追加逆向版本，请说明冲销原因。'}
          label={reasonPrompt?.kind === 'approve-adjustment' ? '审批原因' : reasonPrompt?.kind === 'reverse' ? '冲销原因' : '更正原因'}
          loading={saving}
          onCancel={() => !saving && setReasonPrompt(null)}
          onConfirm={confirmReasonPrompt}
          onValueChange={(reason) => setReasonPrompt((current) => current ? { ...current, reason } : current)}
          open={Boolean(reasonPrompt)}
          required
          risk={reasonPrompt?.kind === 'reverse' ? 'danger' : 'normal'}
          title={reasonPrompt?.kind === 'reverse' ? '冲销退款' : reasonPrompt?.kind === 'approve-adjustment' ? '审批历史月份调整' : '填写退款更正原因'}
          value={reasonPrompt?.reason ?? ''}
        />
      </div>
    </AppShell>
  );
}
