import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionGroup, AppShell, Button, ButtonLink, ConfirmDialog, ContextNote, DetailDrawer, EmptyState, ErrorState, FormField, Icons, LoadingState, PageHeader, Select } from '@ds';
import type { RouteDefinition } from '../../app/routes';
import { appNavCenters } from '../../app/routes';
import { ApiError } from '../../api/client';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';
import {
  archiveAssessmentDocument,
  refreshAssessmentDocument,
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
import { AssessmentArchiveBar } from './AssessmentArchiveBar';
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
  return [row.employeeName, row.department, row.position].filter(Boolean).join('，');
}

function previewTitle(row: AssessmentDocumentDto) {
  return `${row.employeeName}：${row.month} 月度绩效考核表`;
}

function latestDocument(documents: AssessmentDocumentListItem[]) {
  return documents.reduce<AssessmentDocumentListItem | null>((latest, item) => {
    if (!latest || monthValue(item.month) > monthValue(latest.month)) return item;
    return latest;
  }, null);
}

export function AssessmentCenterPage({ route }: { route: RouteDefinition }) {
  const canViewAll = usePermission('assessment.viewAll');
  const canViewDirectReports = usePermission('assessment.viewDirectReports');
  const canViewAllReports = usePermission('assessment.viewAllReports');
  const canSelectEmployee = canViewAll || canViewDirectReports || canViewAllReports;
  const [viewScope, setViewScope] = useState('accessible');
  const canManage = usePermission('assessment.manage');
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
  const [selectedArchiveVersion, setSelectedArchiveVersion] = useState<number | undefined>();
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [bindingsOpen, setBindingsOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [sourceStatus, setSourceStatus] = useState<AssessmentSourceStatusDto | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const listRequest = useRef(0);
  const exportRequest = useRef(0);
  const refreshRequest = useRef(0);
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
    .map((item) => ({ value: item.id, label: monthValue(item.month) })), [employeeDocuments]);
  async function loadDocuments() {
    const request = ++listRequest.current;
    exportRequest.current += 1;
    refreshRequest.current += 1;
    setExporting(false);
    setRefreshing(false);
    setRefreshOpen(false);
    setPreparedExport(null);
    setLoading(true);
    setError(null);
    try {
      const response = await listAssessmentDocuments();
      if (request !== listRequest.current) return;
      const next = response.data;
      const latest = latestDocument(next);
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
    return () => { listRequest.current += 1; exportRequest.current += 1; refreshRequest.current += 1; };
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
    refreshRequest.current += 1;
    setExporting(false);
    setRefreshing(false);
    setRefreshOpen(false);
    setPreparedExport(null);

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
    getAssessmentDocument(selectedId, selectedArchiveVersion)
      .then((response) => { if (!cancelled) setDetail(response.data); })
      .catch((cause) => { if (!cancelled) setDetailError(getApiErrorMessage(cause, '无法读取文档预览，请稍后重试。')); })
      .finally(() => { if (!cancelled) setDetailLoading(false); });
    return () => { cancelled = true; };
  }, [selectedId, selectedArchiveVersion, detailRetry]);

  useEffect(() => () => {
    if (preparedExport) URL.revokeObjectURL(preparedExport.url);
  }, [preparedExport]);

  useEffect(() => {
    if (employeeDocuments.some((item) => item.id === selectedId)) return;
    setSelectedId(latestDocument(employeeDocuments)?.id ?? null);
  }, [employeeDocuments, selectedId]);

  function changeScope(scope: string) {
    const next = latestDocument(documents.filter(item => scope === 'accessible' || (item.scopes ? item.scopes.includes(scope) : scope === 'self' ? item.reportDepth === 0 : scope === 'direct' ? item.reportDepth === 1 : item.reportDepth != null && item.reportDepth > 0)));
    setSelectedArchiveVersion(undefined);
    setViewScope(scope); setSelectedEmployeeId(next?.employeeId ?? ''); setSelectedId(next?.id ?? null);
  }

  function changeEmployee(employeeId: string) {
    const next = latestDocument(documents.filter((item) => item.employeeId === employeeId));
    setSelectedArchiveVersion(undefined);
    setSelectedEmployeeId(employeeId);
    setSelectedId(next?.id ?? null);
  }

  function changeMonth(documentId: string) {
    const next = documents.find((item) => item.id === documentId);
    if (!next) return;
    setSelectedArchiveVersion(undefined);
    setSelectedId(next.id);
    if (canSelectEmployee) setSelectedEmployeeId(next.employeeId);
  }

  function changeArchiveVersion(value: string) {
    const nextVersion = value === 'current' ? undefined : Number(value);
    if (nextVersion === selectedArchiveVersion) return;
    exportRequest.current += 1;
    setExporting(false);
    setPreparedExport(null);
    setDetailLoading(true);
    setSelectedArchiveVersion(nextVersion);
  }

  async function refreshMonth() {
    if (!detail?.archive?.canRefresh) return;
    const documentId = detail.id;
    const request = ++refreshRequest.current;
    setRefreshing(true);
    const operation = beginAppOperation('正在拉取该月份飞书数据…', { dedupeKey: `assessment-refresh:${documentId}` });
    try {
      const response = await refreshAssessmentDocument(documentId, detail.archive.contentVersion);
      operation.update({ message: '已拉取新内容，原归档版本已保留。员工归档后将生成下一版本。', tone: 'success' });
      if (request !== refreshRequest.current || selectedIdRef.current !== documentId) return;
      setRefreshOpen(false);
      setSelectedArchiveVersion(undefined);
      setDetail(response.data);
      setDocuments(current => current.map(item => item.id === documentId ? response.data : item));
      setPreparedExport(null);
      setDetailRetry(value => value + 1);
    } catch (cause) {
      operation.update({ message: getApiErrorMessage(cause, '未收到拉取结果，正在重新读取该月份。历史归档不会被删除。'), tone: 'error' });
      if (request === refreshRequest.current) {
        setRefreshOpen(false);
        setDetailLoading(true);
        setDetailRetry(value => value + 1);
      }
    } finally {
      if (request === refreshRequest.current) setRefreshing(false);
    }
  }

  async function printDocument() {
    if (!detail || !detail.archive || detailLoading || (detail.selectedArchiveVersion ?? undefined) !== selectedArchiveVersion) return;
    const createArchive = selectedArchiveVersion === undefined && detail.archive.status === 'unarchived';
    if (createArchive ? !detail.archive.canArchive : !detail.canExport) return;
    const documentId = detail.id;
    const request = ++exportRequest.current;
    let printWindow: Window | null = null;
    try { printWindow = window.open('', '_blank'); } catch { /* Browser may block new windows. */ }
    if (printWindow) printWindow.opener = null;
    setExporting(true);
    const operation = beginAppOperation(createArchive ? '正在归档并准备打印…' : '正在准备归档打印…', { dedupeKey: `assessment-print:${documentId}` });
    try {
      const response = createArchive
        ? await archiveAssessmentDocument(documentId, detail.archive.contentVersion)
        : await exportAssessmentDocument(documentId, selectedArchiveVersion ?? detail.archive.version ?? undefined);
      if (request !== exportRequest.current || selectedIdRef.current !== documentId) { printWindow?.close(); return; }
      const url = URL.createObjectURL(new Blob([response.data.html], { type: 'text/html;charset=utf-8' }));
      let opened = false;
      try { if (printWindow && !printWindow.closed) { printWindow.location.replace(`${url}#autoprint`); opened = true; } } catch { printWindow?.close(); }
      setPreparedExport({ url, fileName: response.data.fileName, needsManualOpen: !opened });
      operation.update({ message: `${createArchive ? `已保存归档 V${response.data.version}。` : ''}${opened ? '打印页已打开，可另存为 PDF。' : '请打开打印页，可另存为 PDF。'}`, tone: 'success' });
      if (createArchive) {
        try {
          const latest = await getAssessmentDocument(documentId);
          if (request === exportRequest.current && selectedIdRef.current === documentId) {
            setDetail(latest.data);
            setDocuments(current => current.map(item => item.id === documentId ? latest.data : item));
          }
        } catch {
          if (request === exportRequest.current && selectedIdRef.current === documentId) {
            setDetailError('归档已保存，页面状态读取失败。请重试读取当前归档。');
          }
          operation.update({ message: '归档已保存，打印页已准备。请重试读取页面状态。', tone: 'warning' });
        }
      }
    } catch (cause) {
      printWindow?.close();
      operation.update({ message: getApiErrorMessage(cause, '归档打印失败，请重新读取该月份后重试。'), tone: 'error' });
      if (cause instanceof ApiError && cause.status === 409 && request === exportRequest.current) setDetailRetry(value => value + 1);
    } finally {
      if (request === exportRequest.current) setExporting(false);
    }
  }

  const createArchive = selectedArchiveVersion === undefined && detail?.archive?.status === 'unarchived';
  const loadedSelectionMatches = Boolean(detail && detail.id === selectedId && (detail.selectedArchiveVersion ?? undefined) === selectedArchiveVersion);
  const canPrint = Boolean(loadedSelectionMatches && !detailLoading && !detailError && (createArchive ? detail?.archive?.canArchive : detail?.canExport));
  const showPrint = Boolean(detail && (detail.scopes?.includes('self') || detail.archive?.canArchive || detail.canExport));
  const exportDisabledReason = detail?.readinessMessage && detail.readinessMessage.length <= 100 ? detail.readinessMessage : '考核资料完善后可归档并打印';

  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <div className="assessment-center">
        <PageHeader
          actionMeta={<span className="assessment-center__sync-time">最近同步 {timeLabel(detail?.id === selectedId ? detail.sourceUpdatedAt : null)}</span>}
          primaryAction={canManage ? { key: 'sync', label: '同步飞书', icon: <Icons.RefreshCw size={16} />, onClick: () => void syncFeishu(), loading: syncing, loadingLabel: '同步中', disabled: sourceLoading || sourceStatus?.configured === false || sourceStatus?.enabled === false || sourceStatus?.writesEnabled === false, disabledReason: sourceLoading ? '正在读取飞书来源状态' : sourceStatus?.configured === false ? '请先在飞书集成中完成连接设置' : sourceStatus?.enabled === false ? '请在飞书连接设置中启用同步' : sourceStatus?.writesEnabled === false ? '当前环境未开放同步写入' : undefined } : undefined}
          secondaryActions={[...(canManage ? [{ key: 'sources', label: '来源人员', icon: <Icons.UsersRound size={16} />, onClick: () => setSourcesOpen(true) }, { key: 'bindings', label: '考核员工匹配', icon: <Icons.UsersRound size={16} />, onClick: () => setBindingsOpen(true) }] : [])]}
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
              <FormField layout="stacked" label="考核月份"><Select ariaLabel="选择考核月份" onValueChange={changeMonth} options={monthOptions} value={selectedId ?? ''} /></FormField>
              {detail?.id === selectedId && (detail.archives?.length ?? 0) > 0 ? <FormField layout="stacked" label="归档版本"><Select ariaLabel="选择归档版本" value={selectedArchiveVersion === undefined ? 'current' : String(selectedArchiveVersion)} onValueChange={changeArchiveVersion} options={[{ value: 'current', label: detail.archive?.status === 'archived' ? `当前归档（V${detail.archive.version}）` : '当前内容（未归档）' }, ...(detail.archives ?? []).filter(item => detail.archive?.status !== 'archived' || item.version !== detail.archive.version).map(item => ({ value: String(item.version), label: `V${item.version}（${timeLabel(item.archivedAt)}）` }))]} /></FormField> : null}
            </section>

            {error ? <ErrorState description={error} onRetry={() => void loadDocuments()} title="加载失败，当前显示上次读取的文档" /> : null}
            {scopedDocuments.length === 0 ? <EmptyState title="此范围暂无考核文档" description="请调整查看范围，或联系管理员确认汇报关系和人员绑定。" /> : null}
            <div className="assessment-center__layout">
              <section aria-label="考核文档预览" className="assessment-center__preview">
                  {detailLoading ? <LoadingState label="正在生成文档预览" skeleton={{ rows: 7, variant: 'detail' }} /> : detailError ? <><ErrorState description={detailError} errorCode="ASSESSMENT_DOCUMENT_LOAD_FAILED" onRetry={() => setDetailRetry((value) => value + 1)} title="文档预览加载失败" />{preparedExport?.needsManualOpen ? <ButtonLink href={`${preparedExport.url}#autoprint`} leadingIcon={<Icons.ExternalLink size={16} />} target="_blank">打开打印页</ButtonLink> : null}</> : !detail ? null : (
                    <>
                      <div className="assessment-center__preview-toolbar">
                        <AssessmentArchiveBar detail={detail} />
                        <ActionGroup>
                          <AssessmentReadinessNotice key={`${detail.id}:${selectedArchiveVersion ?? 'current'}:${detail.readinessMessage}`} detail={detail} />
                          {preparedExport?.needsManualOpen ? <ButtonLink href={`${preparedExport.url}#autoprint`} leadingIcon={<Icons.ExternalLink size={16} />} target="_blank">打开打印页</ButtonLink> : null}
                          {detail.archive?.canRefresh && selectedArchiveVersion === undefined ? <Button leadingIcon={<Icons.RefreshCw size={16} />} disabled={exporting || syncing} loading={refreshing} loadingLabel="正在拉取" onClick={() => setRefreshOpen(true)} variant="secondary">拉取该月份飞书数据</Button> : null}
                          {showPrint ? <Button leadingIcon={<Icons.FileDown size={16} />} disabled={!canPrint || refreshing} disabledReason={!canPrint ? exportDisabledReason : undefined} loading={exporting} loadingLabel="正在准备" onClick={() => void printDocument()} variant="primary">{selectedArchiveVersion === undefined ? '归档并打印' : '打印该版本'}</Button> : null}
                        </ActionGroup>
                      </div>
                      {detail.reportDepth === 0 && detail.scopes?.includes('reports') && viewScope !== 'self' ? <ContextNote title="多重访问关系">这份考核文档同时通过本人和下属的人员绑定可见。</ContextNote> : null}
                      {detail.reportDepth != null && detail.reportDepth > 0 ? <ContextNote title={detail.reportDepth === 1 ? '直属下属' : `间接下属（第 ${detail.reportDepth} 级）`}>汇报路径：本人 → {detail.reportPath?.join(' → ')}。按当前关系查看，包含历史月份。</ContextNote> : null}
                      <div className="assessment-center__preview-frame ds-scrollarea">
                        <iframe aria-label={previewTitle(detail)} sandbox="allow-scripts" srcDoc={detail.previewHtml} title={previewTitle(detail)} />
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
      <ConfirmDialog cancelDisabled={refreshing} confirmText="拉取该月份飞书数据" description={`将更新${detail?.employeeName ?? ''} ${detail?.month ?? ''}的当前内容，并标记为未归档。已有归档版本全部保留，员工再次归档后生成下一版本。`} loading={refreshing} onCancel={() => setRefreshOpen(false)} onConfirm={() => void refreshMonth()} open={refreshOpen} title="重新拉取该月份" />
    </AppShell>
  );
}
