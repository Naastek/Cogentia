import { useEffect, useMemo, useState } from 'react';
import { AppShell, Button, ContextNote, Disclosure, EmptyState, ErrorState, FormField, Icons, LoadingState, PageHeader, Select, StatusBadge } from '@ds';
import type { RouteDefinition } from '../../app/routes';
import { appNavCenters } from '../../app/routes';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';
import {
  exportAssessmentDocument,
  getAssessmentDocument,
  listAssessmentDocuments,
  type AssessmentDocumentDto,
  type AssessmentDocumentListItem
} from '../../api/services/assessment';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import './AssessmentCenterPage.css';

import { AssessmentAccessDrawer } from './AssessmentAccessDrawer';

function documentStatusLabel(status: AssessmentDocumentListItem['status']) {
  return status === 'ready' ? '评分完成' : '待完善';
}

function documentStatusTone(status: AssessmentDocumentListItem['status']) {
  return status === 'ready' ? 'success' : 'pending';
}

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

function scoreLabel(score: number | null) {
  return `${score ?? 0} 分`;
}

function documentRecordLabel(document: AssessmentDocumentListItem) {
  return `${monthValue(document.month)} · ${documentStatusLabel(document.status)} · ${scoreLabel(document.score)}`;
}

export function AssessmentCenterPage({ route }: { route: RouteDefinition }) {
  const canViewAll = usePermission('assessment.viewAll');
  const canViewDirectReports = usePermission('assessment.viewDirectReports');
  const canViewAllReports = usePermission('assessment.viewAllReports');
  const canSelectEmployee = canViewAll || canViewDirectReports || canViewAllReports;
  const [viewScope, setViewScope] = useState('accessible');
  const canManage = usePermission('assessment.manage');
  const canExport = usePermission('assessment.export');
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
  const [preparedExport, setPreparedExport] = useState<{ url: string; fileName: string } | null>(null);
  const [bindingsOpen, setBindingsOpen] = useState(false);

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
    .map((item) => ({ value: item.id, label: documentRecordLabel(item) })), [employeeDocuments]);

  async function loadDocuments() {
    setLoading(true);
    setError(null);
    try {
      const response = await listAssessmentDocuments();
      const next = response.data;
      const latest = latestDocument(next);
      setDocuments(next);
      setSelectedId((current) => current && next.some((item) => item.id === current) ? current : latest?.id ?? null);
      setSelectedEmployeeId((current) => current && next.some((item) => item.employeeId === current) ? current : latest?.employeeId ?? '');
    } catch (cause) {
      setError(getApiErrorMessage(cause, '无法读取考核文档，请稍后重试。'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadDocuments(); }, []);

  useEffect(() => {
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

  async function exportDocument() {
    if (!detail) return;
    setExporting(true);
    const operation = beginAppOperation('正在准备打印归档文档…', { dedupeKey: `assessment-export:${detail.id}` });
    try {
      const response = await exportAssessmentDocument(detail.id);
      const blob = new Blob([response.data.html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      setPreparedExport({ url, fileName: response.data.fileName });
      operation.update({ message: '打印文档已准备好，请打开打印页并在浏览器中另存为 PDF。', tone: 'success' });
    } catch (cause) {
      operation.update({ message: cause instanceof Error ? cause.message : '打印归档文档生成失败。', tone: 'error' });
    } finally {
      setExporting(false);
    }
  }

  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <div className="assessment-center">
        <PageHeader
          primaryAction={canManage ? { key: 'bindings', label: '考核表访问分配', icon: <Icons.UsersRound size={16} />, onClick: () => setBindingsOpen(true) } : undefined}
          title={route.title}
        />

        {loading ? <LoadingState label="正在读取考核文档" skeleton={{ rows: 5, variant: 'detail' }} /> : error && documents.length === 0 ? (
          <ErrorState description={error} errorCode="ASSESSMENT_DOCUMENTS_LOAD_FAILED" onRetry={() => void loadDocuments()} title="考核文档加载失败" />
        ) : documents.length === 0 ? (
          <EmptyState description={canManage ? "请先在飞书集成中保存来源并完成同步，再为员工分配考核表。" : "请联系管理员或 HR 确认考核表已同步，并已为你的 Cogentia 用户分配访问权限。"} icon={<Icons.FileCheck2 aria-hidden />} title="尚无可查看的考核文档" />
        ) : (
          <>
            <section aria-label="选择考核文档" className="assessment-center__filters">
              {canSelectEmployee ? <FormField label="查看范围"><Select ariaLabel="查看范围" value={viewScope} onValueChange={changeScope} options={[{ value: 'accessible', label: canViewAll ? '全员' : '全部可查看' }, { value: 'self', label: '本人' }, { value: 'direct', label: '直属下属' }, ...(canViewAll || canViewAllReports ? [{ value: 'reports', label: '全部下属（含间接下属）' }] : [])]} /></FormField> : null}
              {canSelectEmployee ? <FormField label="员工"><Select ariaLabel="选择员工" onValueChange={changeEmployee} options={employeeOptions} value={selectedEmployeeId} /></FormField> : (
                <div className="assessment-center__employee-readonly"><span>员工</span><strong>{employeeOptions[0]?.label ?? '—'}</strong></div>
              )}
              <FormField label="考核月份"><Select ariaLabel="选择考核月份" onValueChange={changeMonth} options={monthOptions} value={selectedId ?? ''} /></FormField>
              <div className="assessment-center__filter-actions"><Button onClick={() => void loadDocuments()} variant="secondary"><Icons.RefreshCw aria-hidden size={16} />刷新</Button></div>
            </section>

            {scopedDocuments.length === 0 ? <EmptyState title="此范围暂无考核文档" description="请调整查看范围，或联系管理员确认汇报关系和人员绑定。" /> : null}
            <div className="assessment-center__layout">
              <section aria-label="考核文档预览" className="assessment-center__preview">
                  {detailLoading ? <LoadingState label="正在生成文档预览" skeleton={{ rows: 7, variant: 'detail' }} /> : detailError ? <ErrorState description={detailError} errorCode="ASSESSMENT_DOCUMENT_LOAD_FAILED" onRetry={() => setDetailRetry((value) => value + 1)} title="文档预览加载失败" /> : !detail ? null : (
                    <>
                      <div className="assessment-center__preview-header">
                        <h2>{detail.employeeName} · {detail.month}</h2>
                        <div className="assessment-center__preview-actions">
                          <StatusBadge label={documentStatusLabel(detail.status)} status={documentStatusTone(detail.status)} />
                          <Button disabled={!canExport || !detail.canExport || detail.status !== 'ready'} disabledReason={!canExport ? '当前账号无打印归档权限' : detail.readinessMessage && detail.readinessMessage.length <= 100 ? detail.readinessMessage : (!detail.canExport || detail.status !== 'ready' ? '考核资料完善后可打印归档' : undefined)} loading={exporting} loadingLabel="正在准备" onClick={() => void exportDocument()} variant="primary"><Icons.FileDown aria-hidden size={16} />{preparedExport ? '重新准备打印文档' : '打印归档 / 另存 PDF'}</Button>
                          {preparedExport ? <a className="ds-button ds-button--secondary assessment-center__print-link" href={preparedExport.url} rel="noopener noreferrer" target="_blank"><Icons.ExternalLink aria-hidden size={16} /><span>打开打印页</span></a> : null}
                        </div>
                      </div>
                      {detail.reportDepth === 0 && detail.scopes?.includes('reports') && viewScope !== 'self' ? <ContextNote title="多重访问关系">这份考核文档同时通过本人和下属的人员绑定可见。</ContextNote> : null}
                      {detail.reportDepth != null && detail.reportDepth > 0 ? <ContextNote title={detail.reportDepth === 1 ? '直属下属' : `间接下属 · 第 ${detail.reportDepth} 级`}>汇报路径：本人 → {detail.reportPath?.join(' → ')}。按当前关系查看，包含历史月份。</ContextNote> : null}
                      {detail.readinessMessage ? detail.readinessMessage.length > 100 ? <Disclosure key={detail.id} title="查看待处理事项">{detail.readinessMessage}</Disclosure> : <ContextNote title="待处理">{detail.readinessMessage}</ContextNote> : null}
                      <div className="assessment-center__preview-frame ds-scrollarea">
                        <iframe aria-label={previewTitle(detail)} sandbox="allow-scripts" srcDoc={detail.previewHtml} title={previewTitle(detail)} />
                      </div>
                      <dl className="assessment-center__document-facts">
                        <div><dt className="assessment-center__fact-label">总分</dt><dd>{scoreLabel(detail.score)}</dd></div>
                        <div><dt className="assessment-center__fact-label">来源更新时间</dt><dd>{timeLabel(detail.sourceUpdatedAt)}</dd></div>
                        <div><dt className="assessment-center__fact-label">归档版本</dt><dd>{detail.archiveVersion ? `V${detail.archiveVersion}` : '未生成'}</dd></div>
                      </dl>
                    </>
                  )}
              </section>
            </div>
          </>
        )}
      </div>

      <AssessmentAccessDrawer open={bindingsOpen} onClose={() => setBindingsOpen(false)} />
    </AppShell>
  );
}
