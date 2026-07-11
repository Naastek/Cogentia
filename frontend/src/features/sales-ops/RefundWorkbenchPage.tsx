import { useEffect, useMemo, useState } from 'react';
import { AppShell, ConfirmDialog, DetailDrawer, ErrorState, LoadingSkeleton, PageHeader, Select, StatusBadge } from '@ds';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import {
  createSalesRefundDraft,
  approveSalesRefundAdjustment,
  confirmSalesRefundRecord,
  correctSalesRefundRecord,
  getRefundWorkbenchOrder,
  listRefundWorkbenchOrders,
  reverseSalesRefundRecord,
  submitSalesRefundDraft,
  updateSalesRefundDraft,
  type RefundWorkbenchFilters,
  type RefundWorkbenchLine,
  type RefundWorkbenchOrder,
  type RefundWorkbenchOrderDetail,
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
  return typeof cents === 'number' ? `¥${(cents / 100).toFixed(2)}` : '金额已隐藏';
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

export function RefundWorkbenchPage({ route, futureWriteApis = false }: { route?: RouteDefinition; futureWriteApis?: boolean }) {
  const canManage = usePermission('salesRefund.manage');
  const canApprove = usePermission('salesRefund.approve');
  const [rows, setRows] = useState<RefundWorkbenchOrder[]>([]);
  const [meta, setMeta] = useState({ total: 0, page: 1, pageSize: 20 });
  const [filters, setFilters] = useState<RefundWorkbenchFilters>({ page: 1, pageSize: 20 });
  const [draftFilters, setDraftFilters] = useState<RefundWorkbenchFilters>({});
  const [loading, setLoading] = useState(true);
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
  const [message, setMessage] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<SalesRefundRecord | null>(null);

  async function load(nextFilters: RefundWorkbenchFilters = filters) {
    setLoading(true);
    setError(null);
    try {
      const response = await listRefundWorkbenchOrders(nextFilters);
      setRows(response.data);
      setMeta({ total: response.meta?.total ?? response.data.length, page: response.meta?.page ?? 1, pageSize: response.meta?.pageSize ?? 20 });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '退款订单加载失败。');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(filters);
    // Filters are replaced atomically by search and pagination actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  function resetDraft() {
    setSelectedLineIds(new Set());
    setLineDrafts({});
    setRefundType('refund_only');
    setHandler('');
    setNotes('');
    setEditingDraftId(null);
    setSavedDraftId(null);
    setCorrectingRecordId(null);
    setMessage(null);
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
      setError(failure instanceof Error ? failure.message : '订单退款详情加载失败。');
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
    if (!detail || selectedLineIds.size === 0) throw new Error('请至少选择一条 SKU 明细。');
    if (!handler.trim()) throw new Error('请填写经办人。');
    const lines = detail.lines.filter((line) => selectedLineIds.has(line.id)).map((line) => ({
      postedSalesLineId: line.id,
      refundAmountCents: decimalToCents(lineDrafts[line.id]?.refundAmount ?? ''),
      returnQuantity: Number(lineDrafts[line.id]?.returnQuantity || 0)
    }));
    if (lines.some((line) => !Number.isFinite(line.returnQuantity) || line.returnQuantity < 0)) throw new Error('退货数量必须是非负数。');
    return { postedOrderId: detail.id, refundType, handler: handler.trim(), notes: notes.trim(), lines };
  }

  async function saveDraft() {
    if (!detail) return;
    setSaving(true);
    setMessage(null);
    try {
      const input = draftInput();
      const correctionReason = correctingRecordId ? window.prompt('请输入更正原因：')?.trim() : undefined;
      if (correctingRecordId && !correctionReason) return;
      const response = correctingRecordId
        ? await correctSalesRefundRecord(correctingRecordId, correctionReason!, input)
        : editingDraftId ? await updateSalesRefundDraft(editingDraftId, input) : await createSalesRefundDraft(input);
      const saved = ('correction' in response.data ? response.data.correction : response.data) as SalesRefundRecord | null;
      setSavedDraftId(saved?.id ?? null);
      setEditingDraftId(saved?.id ?? null);
      setCorrectingRecordId(null);
      setMessage('correction' in response.data ? saved ? '原退款已追加冲销，更正草稿已创建。' : '锁账月份更正已提交审批；审批后才会冲销原退款并创建更正草稿。' : '退款草稿已保存。');
      await refreshDetail(detail.id);
      await load(filters);
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : '退款草稿保存失败。');
    } finally {
      setSaving(false);
    }
  }

  async function submitDraft() {
    const id = savedDraftId ?? editingDraftId;
    if (!detail || !id) return;
    setSaving(true);
    setMessage(null);
    try {
      await submitSalesRefundDraft(id);
      setMessage('退款记录已提交待核实。');
      setSavedDraftId(null);
      setEditingDraftId(null);
      await refreshDetail(detail.id);
      await load(filters);
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : '退款记录提交失败。');
    } finally {
      setSaving(false);
    }
  }

  async function confirmPendingRefund() {
    if (!detail || !confirmTarget) return;
    setSaving(true);
    setMessage(null);
    try {
      await confirmSalesRefundRecord(confirmTarget.id);
      setConfirmTarget(null);
      setMessage('退款已确认并计入原销售月份。');
      await refreshDetail(detail.id);
      await load(filters);
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : '退款确认失败。');
    } finally {
      setSaving(false);
    }
  }

  async function approveAdjustment(adjustmentId: string) {
    if (!detail) return;
    const reason = window.prompt('请输入历史月份退款调整审批原因：')?.trim();
    if (!reason) return;
    setSaving(true);
    try {
      await approveSalesRefundAdjustment(adjustmentId, reason);
      setMessage('历史月份退款调整已审批，后续版本已追加。');
      await refreshDetail(detail.id);
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : '历史月份退款调整审批失败。');
    } finally {
      setSaving(false);
    }
  }

  async function reverseRefund(recordId: string) {
    if (!detail) return;
    const reason = window.prompt('请输入退款冲销原因：')?.trim();
    if (!reason) return;
    setSaving(true);
    try {
      await reverseSalesRefundRecord(recordId, reason);
      setMessage('退款已冲销，并保留原记录及追加式逆向版本。');
      await refreshDetail(detail.id);
      await load(filters);
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : '退款冲销失败。');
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
    setMessage('正在编辑已保存草稿。');
  }

  function startCorrection(record: SalesRefundRecord) {
    editDraft(record);
    setEditingDraftId(null);
    setSavedDraftId(null);
    setCorrectingRecordId(record.id);
    setMessage('请修改退款明细后保存；保存时会冲销原退款并创建关联更正草稿。');
  }

  const pageRows = useMemo(() => rows, [rows]);

  return (
    <AppShell activeCenter={route?.centerId ?? 'sales'} activePage={route?.pageId ?? 'sales-refunds'} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <div className="refund-workbench-page">
        <PageHeader title={route?.title ?? '退款处理'} description="搜索已正式入账订单，按具体销售明细保存退款草稿并提交待核实；退款不会自动修改库存。" meta={<StatusBadge label="已入账订单" size="sm" status="active" />} />

        <section aria-label="退款订单筛选" className="refund-workbench-page__filters">
          <label>搜索<input aria-label="订单或 SKU 搜索" value={draftFilters.keyword ?? ''} onChange={(event) => setDraftFilters((current) => ({ ...current, keyword: event.target.value }))} placeholder="订单号、快递单、店铺或 SKU" /></label>
          <label>平台<input aria-label="退款平台筛选" value={draftFilters.platform ?? ''} onChange={(event) => setDraftFilters((current) => ({ ...current, platform: event.target.value }))} /></label>
          <label>店铺<input aria-label="退款店铺筛选" value={draftFilters.shopId ?? ''} onChange={(event) => setDraftFilters((current) => ({ ...current, shopId: event.target.value }))} /></label>
          <label>月份<input aria-label="退款月份筛选" type="month" value={draftFilters.month ?? ''} onChange={(event) => setDraftFilters((current) => ({ ...current, month: event.target.value }))} /></label>
          <label>进度<Select ariaLabel="退款进度筛选" value={draftFilters.refundStatus ?? ''} onValueChange={(value) => setDraftFilters((current) => ({ ...current, refundStatus: value as RefundWorkbenchFilters['refundStatus'] }))} options={[{ label: '全部', value: '' }, { label: '未退款', value: 'none' }, { label: '草稿', value: 'draft' }, { label: '待核实', value: 'pending' }, { label: '已确认', value: 'confirmed' }, { label: '已冲销', value: 'reversed' }]} /></label>
          <button className="ds-button ds-button--primary" onClick={() => setFilters({ ...draftFilters, page: 1, pageSize: meta.pageSize })} type="button">查询订单</button>
        </section>

        {error ? <ErrorState description={error} onRetry={() => void load(filters)} title="退款工作台暂时不可用" /> : null}
        {loading ? <LoadingSkeleton rows={8} variant="table" /> : (
          <div className="refund-workbench-page__table-wrap">
            <table className="refund-workbench-page__table">
              <thead><tr><th>平台订单号</th><th>平台 / 店铺</th><th>订单日期</th><th>结算月份</th><th>SKU</th><th>快递单</th><th>原销售额</th><th>退款进度</th><th>操作</th></tr></thead>
              <tbody>{pageRows.map((row) => <tr key={row.id}><td><strong>{row.orderNo}</strong></td><td>{row.platform}<small>{row.shopName || row.shopId}</small></td><td>{row.orderDate || '—'}</td><td>{row.settlementMonth}</td><td>{row.skuCodes.join('、')}</td><td>{row.expressNos.join('、') || '—'}</td><td>{money(row.originalAmountCents)}</td><td><StatusBadge label={statusLabels[row.refundStatus]} size="sm" status={statusTone(row.refundStatus)} /></td><td><button aria-label={`处理 ${row.orderNo}`} className="ds-button" onClick={() => void openDetail(row)} type="button">查看 / 处理</button></td></tr>)}</tbody>
            </table>
            {pageRows.length === 0 ? <p className="refund-workbench-page__empty">当前筛选范围内没有已入账订单。</p> : null}
          </div>
        )}
        {meta.total > meta.pageSize ? <nav aria-label="退款订单分页" className="refund-workbench-page__pagination"><button className="ds-button" disabled={meta.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: Math.max(1, meta.page - 1) }))} type="button">上一页</button><span>第 {meta.page} 页</span><button className="ds-button" disabled={meta.page * meta.pageSize >= meta.total} onClick={() => setFilters((current) => ({ ...current, page: meta.page + 1 }))} type="button">下一页</button></nav> : null}

        <DetailDrawer
          layout="workspace"
          open={Boolean(detail)}
          loading={detailLoading}
          title="订单退款详情"
          subtitle={detail ? `${detail.platform} · ${detail.orderNo}` : undefined}
          width="xl"
          onClose={() => { setDetail(null); resetDraft(); }}
          footerActions={detail && canManage && futureWriteApis ? [
            { key: 'save', label: saving ? '保存中…' : correctingRecordId ? '保存更正草稿' : editingDraftId ? '更新草稿' : '保存草稿', onClick: () => void saveDraft(), disabled: saving, variant: 'secondary' },
            ...((savedDraftId ?? editingDraftId) ? [{ key: 'submit', label: '提交待核实', onClick: () => void submitDraft(), disabled: saving, variant: 'primary' as const }] : [])
          ] : []}
        >
          {detail ? <div className="refund-workbench-page__drawer">
            <section className="refund-workbench-page__order-summary" aria-label="订单可退款摘要"><div><span>原销售额</span><strong>{money(detail.originalAmountCents)}</strong></div><div><span>已确认退款</span><strong>{money(detail.confirmedRefundAmountCents)}</strong></div><div><span>剩余可退</span><strong>{money(detail.remainingRefundAmountCents)}</strong></div></section>
            {typeof detail.remainingRefundAmountCents === 'number' ? <p className="refund-workbench-page__remaining">剩余可退 {money(detail.remainingRefundAmountCents)}</p> : null}
            {canManage && futureWriteApis ? <section className="refund-workbench-page__editor" aria-label="退款草稿编辑">
              <div className="refund-workbench-page__editor-heading"><h3>选择退款明细</h3><button className="ds-button" onClick={selectWholeOrder} type="button">选择整单</button></div>
              <div className="refund-workbench-page__lines">{detail.lines.map((line: RefundWorkbenchLine) => {
                const checked = selectedLineIds.has(line.id);
                return <article className={checked ? 'refund-workbench-page__line is-selected' : 'refund-workbench-page__line'} key={line.id}>
                  <label className="refund-workbench-page__line-select"><input aria-label={`选择 ${line.skuCode}`} checked={checked} onChange={() => toggleLine(line.id)} type="checkbox" /><strong>{line.skuCode}</strong><span>原数量 {line.quantity} · 剩余可退 {line.remainingReturnQuantity}</span></label>
                  <div className="refund-workbench-page__line-amounts">
                    <span>原销售 {money(line.originalAmountCents)}</span>
                    <span>已确认 {money(line.confirmedRefundAmountCents)}</span>
                    <span>剩余可退 {money(line.remainingRefundAmountCents)}</span>
                  </div>
                  {checked ? <div className="refund-workbench-page__line-fields"><label>实际退款金额<input aria-label={`${line.skuCode} 实际退款金额`} inputMode="decimal" value={lineDrafts[line.id]?.refundAmount ?? ''} onChange={(event) => setLineField(line.id, 'refundAmount', event.target.value)} /></label><label>退货数量<input aria-label={`${line.skuCode} 退货数量`} inputMode="decimal" value={lineDrafts[line.id]?.returnQuantity ?? ''} onChange={(event) => setLineField(line.id, 'returnQuantity', event.target.value)} /></label></div> : null}
                </article>;
              })}</div>
              <div className="refund-workbench-page__form"><label>退款类型<Select ariaLabel="退款类型" value={refundType} onValueChange={(value) => setRefundType(value as SalesRefundType)} options={[{ label: '仅退款', value: 'refund_only' }, { label: '退货退款', value: 'return_refund' }]} /></label><label>经办人<input aria-label="经办人" value={handler} onChange={(event) => setHandler(event.target.value)} /></label><label className="refund-workbench-page__notes">退款备注<textarea aria-label="退款备注" value={notes} onChange={(event) => setNotes(event.target.value)} /></label></div>
            </section> : <p className="refund-workbench-page__read-only">当前账号仅可查看退款记录。</p>}
            {canManage && !futureWriteApis ? <p className="refund-workbench-page__read-only">退款写入能力尚未开放，当前仅可查看。</p> : null}
            {message ? <p className="refund-workbench-page__message" role="status">{message}</p> : null}
            <section aria-label="退款记录" className="refund-workbench-page__history"><h3>退款记录</h3>{detail.refundRecords.length === 0 ? <p>暂无退款记录。</p> : detail.refundRecords.map((record) => <article key={record.id}><div><StatusBadge label={statusLabels[record.status]} size="sm" status={statusTone(record.status)} /><strong>{record.refundType === 'refund_only' ? '仅退款' : '退货退款'}</strong><span>{money(record.totalRefundAmountCents)}</span></div><p>{record.handler} · {record.notes || '无备注'}</p><p>登记：{record.createdBy} · {record.createdAt}{record.confirmedAt ? `；确认：${record.confirmedBy ?? '—'} · ${record.confirmedAt}` : ''}{record.reversedAt ? `；冲销：${record.reversedBy ?? '—'} · ${record.reversedAt}` : ''}</p>{record.adjustments?.map((adjustment) => <div key={adjustment.id} className="refund-workbench-page__remaining"><strong>{adjustment.settlementMonth} 历史月份调整</strong> · {adjustment.status === 'approved' ? `已审批，后续版本 ${adjustment.versionNo ?? '—'}` : '待审批'} · {money(adjustment.totalRefundAmountCents)} · 退货 {adjustment.totalReturnQuantity ?? 0}<br />{adjustment.effects.map((effect) => <span key={`${effect.postedSalesLineId}-${effect.settlementMonth}`}>{effect.salesUnitId}：{money(effect.refundAmountCents)} / 退货 {effect.returnQuantity}<br /></span>)}登记：{adjustment.requestedBy} · {adjustment.requestedAt}{adjustment.approvedAt ? `；审批：${adjustment.approvedBy ?? '—'} · ${adjustment.approvedAt}` : ''}{adjustment.status === 'pending_adjustment' && canApprove && futureWriteApis ? <button className="ds-button ds-button--primary" disabled={saving} onClick={() => void approveAdjustment(adjustment.id)} type="button">审批历史调整</button> : null}</div>)}<div className="refund-workbench-page__history-actions">{record.status === 'draft' && canManage && futureWriteApis ? <button className="ds-button" onClick={() => editDraft(record)} type="button">编辑草稿</button> : null}{record.status === 'pending' && canManage && futureWriteApis ? <button className="ds-button ds-button--primary" onClick={() => setConfirmTarget(record)} type="button">确认退款</button> : null}{record.status === 'confirmed' && canManage && futureWriteApis ? <><button className="ds-button" disabled={saving || record.adjustments?.some((adjustment) => adjustment.status !== 'approved')} onClick={() => void reverseRefund(record.id)} type="button">冲销退款</button><button className="ds-button" disabled={saving || record.adjustments?.some((adjustment) => adjustment.status !== 'approved')} onClick={() => startCorrection(record)} type="button">更正退款</button></> : null}</div></article>)}</section>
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
      </div>
    </AppShell>
  );
}
