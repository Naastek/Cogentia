import { SalesApprovalDrawer } from '../../business-components/sales-approval/SalesApprovalDrawer';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionGroup, AppShell, Button, ButtonLink, ConfirmDialog, ContextNote, DetailDrawer, EmptyState, ErrorState, FormField, Icons, LoadingState, PageHeader, Select } from '@ds';
import type { RouteDefinition } from '../../app/routes';
import { appNavCenters } from '../../app/routes';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';
import {
  confirmAssessmentDocument,
  exportAssessmentDocument,
  getAssessmentSourceStatus,
  getAssessmentDocument,
  listAssessmentDocuments,
  syncAssessmentSources,
  type AssessmentDocumentDto,
  type AssessmentDocumentListItem,
  type AssessmentSourceStatusDto
} from '../../api/services/assessment';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import './AssessmentCenterPage.css';

import { AssessmentAccessDrawer } from './AssessmentAccessDrawer';
import { AssessmentReadinessNotice } from './AssessmentReadinessNotice';
import { AssessmentConfirmationBar } from './AssessmentConfirmationBar';
import { canPrepareAssessmentExport, type AssessmentPreviewMode } from './confirmationPresentation';
import { SourcePeopleTable } from '../../business-components/assessment/SourcePeopleTable';

function monthValue(value: string) {
  const match = value.match(/^\d{4}-\d{2}/);
  return match?.[0] ?? value;
}

function timeLabel(value: string | null) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
}

function employeeLabel(row: Pick<AssessmentDocumentListItem, 'employeeName' | 'department' | 'position'>) {
  return [row.employeeName, row.department, row.position].filter(Boolean).join(' · ');
}

function previewTitle(row: AssessmentDocumentDto) {
  return `${row.employeeName} · ${row.month} 月度绩效考核表`;
}

function latestDocument(documents: AssessmentDocumentListItem[]) {
  return documents.reduce<AssessmentDocumentListItem | null>((latest, item) => {
    if (!latest || monthValue(item.month) > monthValue(latest.month)) return item;
    return latest;
  }, null);
}

function needsEmployeeConfirmation(document: AssessmentDocumentListItem) {
  return document.confirmation?.canConfirm === true && (document.confirmation.status === 'pending' || document.confirmation.status === 'changed');
}

function preferredDocument(documents: AssessmentDocumentListItem[]) {
  return documents.filter(needsEmployeeConfirmation).sort((left, right) => monthValue(right.month).localeCompare(monthValue(left.month)))[0] ?? latestDocument(documents);
}

function monthOptionLabel(document: AssessmentDocumentListItem) {
  if (document.confirmation?.status === 'pending' && document.confirmation.canConfirm) return `${monthValue(document.month)} · 待确认`;
  if (document.confirmation?.status === 'changed' && document.confirmation.canConfirm) return `${monthValue(document.month)} · 有变更`;
  return monthValue(document.month);
}

export function AssessmentCenterPage({ route }: { route: RouteDefinition }) {
  const canViewAll = usePermission('assessment.viewAll');
  const canViewDirectReports = usePermission('assessment.viewDirectReports');
  const canViewAllReports = usePermission('assessment.viewAllReports');
  const canSelectEmployee = canViewAll || canViewDirectReports || canViewAllReports;
  const [viewScope, setViewScope] = useState('accessible');
  const canManage = usePermission('assessment.manage');
  const canViewSalesApproval = usePermission('salesApproval.view');
  const [salesApprovalOpen,setSalesApprovalOpen] = useState(false);
  const [documents, setDocuments] = useState<AssessmentDocumentListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [detail, setDetail] = useState<AssessmentDocumentDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [preparedExport, setPreparedExport] = useState<{ url: string; fileName: string; needsManualOpen: boolean } | null>(null);
  const [previewMode, setPreviewMode] = useState<AssessmentPreviewMode>('current');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [bindingsOpen, setBindingsOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [sourceStatus, setSourceStatus] = useState<AssessmentSourceStatusDto | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const listRequest = useRef(0);
  const exportRequest = useRef(0);
  const confirmationRequest = useRef(0);
  const selectedIdRef = useRef<string | null>(null);

  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);

  const scopedDocuments = useMemo(() => documents.filter(item => viewScope === 'accessible' || (item.scopes ? item.scopes.includes(viewScope) : viewScope === 'self' ? item.reportDepth === 0 : viewScope === 'direct' ? item.reportDepth === 1 : item.reportDepth != null && item.reportDepth > 0)), [documents, viewScope]);
  const employeeOptions = useMemo(() => Array.from(new Map(scopedDocuments.map((item) => [item.employeeId, item])).values())
    .map((item) => ({ value: item.employeeId, label: employeeLabel(item) })), [scopedDocuments]);
  const employeeDocuments = useMemo(() => scopedDocuments
    .filter((item) => !selectedEmployeeId || item.employeeId === selectedEmployeeId), [scopedDocuments, selectedEmployeeId]);
  useEffect(() => {
    if (loading || scopedDocuments.some(item => item.employeeId === selectedEmployeeId)) return;
    setSelectedEmployeeId(latestDocument(scopedDocuments)?.employeeId ?? '');
  }, [scopedDocuments, selectedEmployeeId, loading]);
  const monthOptions = useMemo(() => employeeDocuments
    .map((item) => ({ value: item.id, label: monthOptionLabel(item) })), [employeeDocuments]);
  const pendingConfirmationDocuments = useMemo(() => documents.filter(needsEmployeeConfirmation)
    .sort((left, right) => monthValue(right.month).localeCompare(monthValue(left.month))), [documents]);
  const otherPendingConfirmationDocuments = pendingConfirmationDocuments.filter((item) => item.id !== selectedId);

  async function loadDocuments() {
    const request = ++listRequest.current;
    exportRequest.current += 1;
    confirmationRequest.current += 1;
    setExporting(false);
    setConfirming(false);
    setConfirmOpen(false);
    setPreparedExport(null);
    setLoading(true);
    setError(null);
    try {
      const response = await listAssessmentDocuments();
      if (request !== listRequest.current) return;
      const next = response.data;
      const latest = preferredDocument(next);
      setDocuments(next);
      setDetailRetry((value) => value + 1);
      setSelectedId((current) => current && next.some((item) => item.id === current) ? current : latest?.id ?? null);
      setSelectedEmployeeId((current) => current && next.some((item) => item.employeeId === current) ? current : latest?.employeeId ?? '');
    } catch (cause) {
      if (request === listRequest.current) setError(getApiErrorMessage(cause, '无法读取考核文档，请稍后重试。'));
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }

  useEffect(() => {
    void loadDocuments();
    return () => { listRequest.current += 1; exportRequest.current += 1; confirmationRequest.current += 1; };
  }, []);

  const loadSourceStatus = useCallback(async () => {
    if (!canManage) return;
    setSourceLoading(true); setSourceError(null);
    try {
      const response = await getAssessmentSourceStatus();
      setSourceStatus(response.data && typeof response.data === 'object' && Array.isArray(response.data.sources) ? response.data : null);
    } catch (cause) { setSourceError(getApiErrorMessage(cause, '无法读取飞书来源人员，请稍后重试。')); }
    finally { setSourceLoading(false); }
  }, [canManage]);

  useEffect(() => { if (canManage) void loadSourceStatus(); }, [canManage, loadSourceStatus]);

  async function syncFeishu() {
    setSyncing(true);
    const operation = beginAppOperation('正在从飞书拉取考核数据…', { dedupeKey: 'assessment-center-sync' });
    try {
      const response = await syncAssessmentSources();
      const warnings = response.data.warnings.length ? `；${response.data.warnings.join('；')}` : '';
      operation.update({ message: `已同步 ${response.data.employeeCount} 位人员、${response.data.documentCount} 份文档${warnings}`, tone: response.data.warnings.length ? 'warning' : 'success' });
      await Promise.all([loadDocuments(), loadSourceStatus()]);
    } catch (cause) { operation.update({ message: getApiErrorMessage(cause, '飞书同步失败，请检查连接设置和来源人员。'), tone: 'error' }); }
    finally { setSyncing(false); }
  }

  useEffect(() => {
    exportRequest.current += 1;
    confirmationRequest.current += 1;
    setExporting(false);
    setConfirming(false);
    setConfirmOpen(false);
    setPreparedExport(null);
    setPreviewMode('current');
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetail(null);
    setDetailError(null);
    setPreparedExport(null);
    setDetailLoading(true);
    getAssessmentDocument(selectedId)
      .then((response) => { if (!cancelled) setDetail(response.data); })
      .catch((cause) => { if (!cancelled) setDetailError(getApiErrorMessage(cause, '无法读取文档预览，请稍后重试。')); })
      .finally(() => { if (!cancelled) setDetailLoading(false); });
    return () => { cancelled = true; };
  }, [selectedId, detailRetry]);

  useEffect(() => {
    if (!detail || detail.id !== selectedId) return;
    if (detail.confirmation?.status === 'expired' && detail.confirmedPreviewHtml && detail.confirmation.confirmedVersion) {
      setPreviewMode('confirmed');
    }
  }, [detail, selectedId]);

  useEffect(() => () => {
    if (preparedExport) URL.revokeObjectURL(preparedExport.url);
  }, [preparedExport]);

  useEffect(() => {
    if (employeeDocuments.some((item) => item.id === selectedId)) return;
    setSelectedId(latestDocument(employeeDocuments)?.id ?? null);
  }, [employeeDocuments, selectedId]);

  function changeScope(scope: string) {
    const next = latestDocument(documents.filter(item => scope === 'accessible' || (item.scopes ? item.scopes.includes(scope) : scope === 'self' ? item.reportDepth === 0 : scope === 'direct' ? item.reportDepth === 1 : item.reportDepth != null && item.reportDepth > 0)));
    setViewScope(scope); setSelectedEmployeeId(next?.employeeId ?? ''); setSelectedId(next?.id ?? null);
  }

  function changeEmployee(employeeId: string) {
    const next = latestDocument(documents.filter((item) => item.employeeId === employeeId));
    setSelectedEmployeeId(employeeId);
    setSelectedId(next?.id ?? null);
  }

  function changeMonth(documentId: string) {
    const next = documents.find((item) => item.id === documentId);
    if (!next) return;
    setSelectedId(next.id);
    if (canSelectEmployee) setSelectedEmployeeId(next.employeeId);
  }

  function focusPendingConfirmation() {
    const next = otherPendingConfirmationDocuments[0];
    if (!next) return;
    setSelectedEmployeeId(next.employeeId);
    setSelectedId(next.id);
  }

  function changePreviewMode(nextMode: AssessmentPreviewMode) {
    exportRequest.current += 1;
    setExporting(false);
    setPreparedExport(null);
    setPreviewMode(nextMode);
  }

  async function confirmDocument() {
    const confirmation = detail?.confirmation;
    if (!detail || !confirmation?.canConfirm) return;
    const request = ++confirmationRequest.current;
    const documentId = detail.id;
    let printWindow: Window | null = null;
    try { printWindow = window.open('', '_blank'); } catch { /* The browser can block new windows. */ }
    if (printWindow) printWindow.opener = null;
    setConfirming(true);
    const operation = beginAppOperation('正在确认并准备打印归档…', { dedupeKey: `assessment-confirm:${documentId}` });
    try {
      const response = await confirmAssessmentDocument(documentId, confirmation.version);
      if (request !== confirmationRequest.current || selectedIdRef.current !== documentId) { printWindow?.close(); return; }
      exportRequest.current += 1;
      setPreparedExport(null);
      setDetail(response.data);
      setConfirmOpen(false);
      setDocuments((current) => current.map((item) => item.id === documentId ? { ...item, confirmation: response.data.confirmation, canExport: response.data.canExport } : item));
      try {
        const archived = await exportAssessmentDocument(documentId, response.data.confirmation?.confirmedVersion ?? confirmation.version);
        if (request !== confirmationRequest.current || selectedIdRef.current !== documentId) { printWindow?.close(); return; }
        const url = URL.createObjectURL(new Blob([archived.data.html], { type: 'text/html;charset=utf-8' }));
        setDetail((current) => current?.id === documentId ? { ...current, archiveVersion: archived.data.version } : current);
        setDocuments((current) => current.map((item) => item.id === documentId ? { ...item, archiveVersion: archived.data.version } : item));
        let opened = false;
        try { if (printWindow && !printWindow.closed) { printWindow.location.replace(`${url}#autoprint`); opened = true; } } catch { printWindow?.close(); }
        setPreparedExport({ url, fileName: archived.data.fileName, needsManualOpen: !opened });
        operation.update({ message: opened ? '已确认并归档，打印页已打开。可在打印对话框另存为 PDF。' : '已确认并归档，请打开打印页并另存为 PDF。', tone: 'success' });
      } catch (cause) {
        printWindow?.close();
        operation.update({ message: `已确认考核，但打印归档失败：${getApiErrorMessage(cause, '请重试打印归档。')}`, tone: 'error' });
      }
    } catch (cause) {
      printWindow?.close();
      if (request === confirmationRequest.current) operation.update({ message: getApiErrorMessage(cause, '确认失败，请刷新后重试。'), tone: 'error' });
    } finally {
      if (request === confirmationRequest.current) setConfirming(false);
    }
  }

  async function exportDocument() {
    if (!detail) return;
    const confirmedVersion = previewMode === 'confirmed' ? detail.confirmation?.confirmedVersion : null;
    if (!canPrepareAssessmentExport(detail, previewMode)) return;
    const request = ++exportRequest.current;
    let printWindow: Window | null = null;
    try { printWindow = window.open('', '_blank'); } catch { /* The browser can block new windows. */ }
    if (printWindow) printWindow.opener = null;
    setExporting(true);
    const operation = beginAppOperation('正在准备打印归档文档…', { dedupeKey: `assessment-export:${detail.id}` });
    try {
      const response = await exportAssessmentDocument(detail.id, confirmedVersion);
      if (request !== exportRequest.current || selectedIdRef.current !== detail.id) { printWindow?.close(); return; }
      const blob = new Blob([response.data.html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      let opened = false;
      try { if (printWindow && !printWindow.closed) { printWindow.location.replace(`${url}#autoprint`); opened = true; } } catch { printWindow?.close(); }
      setPreparedExport({ url, fileName: response.data.fileName, needsManualOpen: !opened });
      setDetail((current) => current?.id === detail.id ? { ...current, archiveVersion: response.data.version } : current);
      operation.update({ message: opened ? '打印页已打开。可在打印对话框另存为 PDF。' : '请打开打印页并另存为 PDF。', tone: 'success' });
    } catch (cause) {
      printWindow?.close();
      operation.update({ message: getApiErrorMessage(cause, '打印归档文档生成失败。'), tone: 'error' });
    } finally {
      if (request === exportRequest.current) setExporting(false);
    }
  }

  const previewHtml = detail && previewMode === 'confirmed' && detail.confirmedPreviewHtml ? detail.confirmedPreviewHtml : detail?.previewHtml ?? '';
  const canPrepareExport = detail ? canPrepareAssessmentExport(detail, previewMode) : false;
  const exportDisabledReason = !detail?.confirmation ? '确认状态暂不可用，不能准备正式打印。'
      : detail.readinessMessage && detail.readinessMessage.length <= 100 ? detail.readinessMessage
        : previewMode === 'confirmed' && !detail.confirmation.canExportConfirmed ? '当前没有可打印的已确认版本'
          : detail.confirmation.status === 'pending' || detail.confirmation.status === 'unconfigured' ? '请员工先确认当前考核内容'
              : detail.confirmation.status === 'changed' ? '当前内容与上次已确认版本不同，请重新确认后再打印新版'
                : !canPrepareExport || detail.status !== 'ready' ? '考核资料完善后可打印归档' : undefined;

  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <div className="assessment-center">
        {canViewSalesApproval ? <SalesApprovalDrawer open={salesApprovalOpen} onClose={()=>setSalesApprovalOpen(false)} month={detail?.month}/> : null}
        <PageHeader
          actionMeta={<span className="assessment-center__sync-time">最近同步 {timeLabel(detail?.id === selectedId ? detail.sourceUpdatedAt : null)}</span>}
          primaryAction={canManage ? { key: 'sync', label: '同步飞书', icon: <Icons.RefreshCw size={16} />, onClick: () => void syncFeishu(), loading: syncing, loadingLabel: '同步中', disabled: sourceLoading || sourceStatus?.configured === false || sourceStatus?.enabled === false || sourceStatus?.writesEnabled === false, disabledReason: sourceLoading ? '正在读取飞书来源状态' : sourceStatus?.configured === false ? '请先在飞书集成中完成连接设置' : sourceStatus?.enabled === false ? '请在飞书连接设置中启用同步' : sourceStatus?.writesEnabled === false ? '当前环境未开放同步写入' : undefined } : undefined}
          secondaryActions={[...(canViewSalesApproval ? [{key:'sales-approval',label:'商务销售审批',onClick:()=>setSalesApprovalOpen(true)}] : []), ...(canManage ? [{ key: 'sources', label: '来源人员', icon: <Icons.UsersRound size={16} />, onClick: () => setSourcesOpen(true) }, { key: 'bindings', label: '考核员工匹配', icon: <Icons.UsersRound size={16} />, onClick: () => setBindingsOpen(true) }] : [])]}
          title={route.title}
        />

        {loading ? <LoadingState label="正在读取考核文档" skeleton={{ rows: 5, variant: 'detail' }} /> : error && documents.length === 0 ? (
          <ErrorState description={error} errorCode="ASSESSMENT_DOCUMENTS_LOAD_FAILED" onRetry={() => void loadDocuments()} title="考核文档加载失败" />
        ) : documents.length === 0 ? (
          <EmptyState description={canManage ? "请先在飞书集成中保存来源并完成同步，再为员工分配考核表。" : "请联系管理员或 HR 确认考核表已同步，并已为你的 Cogentia 用户分配访问权限。"} icon={<Icons.FileCheck2 aria-hidden />} title="尚无可查看的考核文档" />
        ) : (
          <>
            <section aria-label="选择考核文档" className="assessment-center__filters">
              {canSelectEmployee ? <FormField layout="stacked" label="查看范围"><Select ariaLabel="查看范围" value={viewScope} onValueChange={changeScope} options={[{ value: 'accessible', label: canViewAll ? '全员' : '全部可查看' }, { value: 'self', label: '本人' }, { value: 'direct', label: '直属下属' }, ...(canViewAll || canViewAllReports ? [{ value: 'reports', label: '全部下属（含间接下属）' }] : [])]} /></FormField> : null}
              {canSelectEmployee ? <FormField layout="stacked" label="员工"><Select ariaLabel="选择员工" onValueChange={changeEmployee} options={employeeOptions} value={selectedEmployeeId} /></FormField> : null}
              <div className="assessment-center__month"><FormField layout="stacked" label="考核月份"><Select ariaLabel="选择考核月份" onValueChange={changeMonth} options={monthOptions} value={selectedId ?? ''} /></FormField>{detail?.id === selectedId && detail.confirmation?.deadline ? <span>确认截止：{detail.confirmation.deadline}</span> : null}</div>
            </section>

            {otherPendingConfirmationDocuments.length ? <ContextNote title={`另有 ${otherPendingConfirmationDocuments.length} 个月份待确认`}><Button onClick={focusPendingConfirmation} variant="secondary">查看待处理月份</Button></ContextNote> : null}

            {error ? <ErrorState description={error} onRetry={() => void loadDocuments()} title="加载失败，当前显示上次读取的文档" /> : null}
            {scopedDocuments.length === 0 ? <EmptyState title="此范围暂无考核文档" description="请调整查看范围，或联系管理员确认汇报关系和人员绑定。" /> : null}
            <div className="assessment-center__layout">
              <section aria-label="考核文档预览" className="assessment-center__preview">
                  {detailLoading ? <LoadingState label="正在生成文档预览" skeleton={{ rows: 7, variant: 'detail' }} /> : detailError ? <ErrorState description={detailError} errorCode="ASSESSMENT_DOCUMENT_LOAD_FAILED" onRetry={() => setDetailRetry((value) => value + 1)} title="文档预览加载失败" /> : !detail ? null : (
                    <>
                      <div className="assessment-center__preview-toolbar">
                        <AssessmentConfirmationBar detail={detail} onPreviewModeChange={changePreviewMode} previewMode={previewMode} />
                        <ActionGroup>
                          {preparedExport?.needsManualOpen ? <ButtonLink href={`${preparedExport.url}#autoprint`} leadingIcon={<Icons.ExternalLink size={16} />} target="_blank">打开打印页</ButtonLink> : null}
                          {detail.confirmation?.canConfirm && previewMode === 'current' ? <Button leadingIcon={<Icons.FileDown size={16} />} loading={confirming} loadingLabel="正在归档" onClick={() => setConfirmOpen(true)} variant="primary">归档并打印</Button> : detail.confirmation?.canExportConfirmed ? <Button leadingIcon={<Icons.FileDown size={16} />} disabled={!canPrepareExport} disabledReason={exportDisabledReason} loading={exporting} loadingLabel="正在准备" onClick={() => void exportDocument()} variant="primary">归档并打印</Button> : null}
                        </ActionGroup>
                      </div>
                      {detail.reportDepth === 0 && detail.scopes?.includes('reports') && viewScope !== 'self' ? <ContextNote title="多重访问关系">这份考核文档同时通过本人和下属的人员绑定可见。</ContextNote> : null}
                      {detail.reportDepth != null && detail.reportDepth > 0 ? <ContextNote title={detail.reportDepth === 1 ? '直属下属' : `间接下属 · 第 ${detail.reportDepth} 级`}>汇报路径：本人 → {detail.reportPath?.join(' → ')}。按当前关系查看，包含历史月份。</ContextNote> : null}
                      <AssessmentReadinessNotice detail={detail} />
                      <div className="assessment-center__preview-frame ds-scrollarea">
                        <iframe aria-label={previewTitle(detail)} sandbox="allow-scripts" srcDoc={previewHtml} title={previewTitle(detail)} />
                      </div>

                    </>
                  )}
              </section>
            </div>
          </>
        )}
      </div>

      <AssessmentAccessDrawer open={bindingsOpen} onClose={() => { setBindingsOpen(false); void loadDocuments(); }} />
      <DetailDrawer open={sourcesOpen} onClose={() => setSourcesOpen(false)} title="飞书来源人员" subtitle="人员配置中的绩效明细表链接决定数据来源。" width="xl" footerActions={[{ key: 'close', label: '关闭', onClick: () => setSourcesOpen(false) }]}>
        {sourceLoading ? <LoadingState label="正在读取来源人员" skeleton={{ rows: 5, variant: 'detail' }} /> : sourceError ? <ErrorState description={sourceError} onRetry={() => void loadSourceStatus()} title="来源人员加载失败" /> : <SourcePeopleTable preferenceKey="assessment-center.source-people" rows={sourceStatus?.sources ?? []} />}
      </DetailDrawer>
      <ConfirmDialog cancelDisabled={confirming} confirmText="归档并打印" description={`请确认已查看${detail?.employeeName ?? '本人'}的考核内容。确认后将归档当前版本并打开打印页，可另存为 PDF。内容变更后需重新确认。`} loading={confirming} onCancel={() => setConfirmOpen(false)} onConfirm={() => void confirmDocument()} open={confirmOpen} title={`确认 ${detail?.month ?? ''} 考核内容`} />
    </AppShell>
  );
}
