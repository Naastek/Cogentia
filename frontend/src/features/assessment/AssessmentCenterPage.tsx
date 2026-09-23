import { useEffect, useMemo, useState } from 'react';
import { AppShell, Button, ContextNote, DatePicker, EmptyState, ErrorState, FormField, Icons, LoadingState, PageHeader, Select, StatusBadge } from '@ds';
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
  return status === 'ready' ? '可归档' : '目标与评分预览';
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

export function AssessmentCenterPage({ route }: { route: RouteDefinition }) {
  const canViewAll = usePermission('assessment.viewAll');
  const canManage = usePermission('assessment.manage');
  const canExport = usePermission('assessment.export');
  const [documents, setDocuments] = useState<AssessmentDocumentListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [detail, setDetail] = useState<AssessmentDocumentDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [preparedExport, setPreparedExport] = useState<{ url: string; fileName: string } | null>(null);
  const [bindingsOpen, setBindingsOpen] = useState(false);

  const employeeOptions = useMemo(() => Array.from(new Map(documents.map((item) => [item.employeeId, item])).values())
    .map((item) => ({ value: item.employeeId, label: employeeLabel(item) })), [documents]);
  const visibleDocuments = useMemo(() => documents.filter((item) => {
    const matchesEmployee = !selectedEmployeeId || item.employeeId === selectedEmployeeId;
    const matchesMonth = !selectedMonth || monthValue(item.month) === selectedMonth;
    return matchesEmployee && matchesMonth;
  }), [documents, selectedEmployeeId, selectedMonth]);

  async function loadDocuments() {
    setLoading(true);
    setError(null);
    try {
      const response = await listAssessmentDocuments();
      const next = response.data;
      setDocuments(next);
      setSelectedId((current) => current && next.some((item) => item.id === current) ? current : next[0]?.id ?? null);
      setSelectedEmployeeId((current) => current && next.some((item) => item.employeeId === current) ? current : next[0]?.employeeId ?? '');
      setSelectedMonth((current) => current && next.some((item) => monthValue(item.month) === current) ? current : monthValue(next[0]?.month ?? ''));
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
    if (visibleDocuments.some((item) => item.id === selectedId)) return;
    setSelectedId(visibleDocuments[0]?.id ?? null);
  }, [selectedId, visibleDocuments]);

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
          description="从飞书来源整理每位员工每月的目标、评分与归档表。员工只能查看自己的考核文档。"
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
              {canViewAll ? <FormField label="员工"><Select ariaLabel="选择员工" onValueChange={setSelectedEmployeeId} options={employeeOptions} value={selectedEmployeeId} /></FormField> : (
                <div className="assessment-center__employee-readonly"><span>员工</span><strong>{employeeOptions[0]?.label ?? '—'}</strong></div>
              )}
              <FormField label="考核月份"><DatePicker ariaLabel="考核月份" mode="month" onValueChange={setSelectedMonth} value={selectedMonth} /></FormField>
              <div className="assessment-center__filter-actions"><Button onClick={() => void loadDocuments()} variant="secondary"><Icons.RefreshCw aria-hidden size={16} />刷新</Button></div>
            </section>

            {visibleDocuments.length === 0 ? (
              <EmptyState description="该员工在所选月份没有考核文档。可切换月份或在飞书集成完成同步。" title="未找到考核文档" />
            ) : (
              <div className="assessment-center__layout">
                <section aria-label="考核文档预览" className="assessment-center__preview">
                  {detailLoading ? <LoadingState label="正在生成文档预览" skeleton={{ rows: 7, variant: 'detail' }} /> : detailError ? <ErrorState description={detailError} errorCode="ASSESSMENT_DOCUMENT_LOAD_FAILED" onRetry={() => setDetailRetry((value) => value + 1)} title="文档预览加载失败" /> : !detail ? null : (
                    <>
                      <div className="assessment-center__preview-header">
                        <div className="assessment-center__preview-copy"><span className="assessment-center__preview-eyebrow">月度文档预览</span><h2>{previewTitle(detail)}</h2><p className="assessment-center__preview-description">文档按业务考核、能力与态度、考核结果分节；内容较多时自动续页。</p></div>
                        <div className="assessment-center__preview-actions">
                          <StatusBadge label={documentStatusLabel(detail.status)} status={documentStatusTone(detail.status)} />
                          <Button disabled={!canExport || !detail.canExport || detail.status !== 'ready'} loading={exporting} loadingLabel="正在准备" onClick={() => void exportDocument()} variant="primary"><Icons.FileDown aria-hidden size={16} />{preparedExport ? '重新准备打印文档' : '打印归档 / 另存 PDF'}</Button>
                          {preparedExport ? <a className="ds-button ds-button--secondary assessment-center__print-link" href={preparedExport.url} rel="noopener noreferrer" target="_blank"><Icons.ExternalLink aria-hidden size={16} /><span>打开打印页</span></a> : null}
                        </div>
                      </div>
                      {!canExport || !detail.canExport || detail.status !== 'ready' ? <ContextNote title="归档条件">{detail.readinessMessage || '完成评分且通过后台归档校验后，才可生成纸质打印文档。'}</ContextNote> : null}
                      <div className="assessment-center__preview-frame ds-scrollarea">
                        <iframe aria-label={previewTitle(detail)} sandbox="allow-scripts" srcDoc={detail.previewHtml} title={previewTitle(detail)} />
                      </div>
                      <dl className="assessment-center__document-facts">
                        <div><dt className="assessment-center__fact-label">员工编号</dt><dd>{detail.employeeNo || '—'}</dd></div>
                        <div><dt className="assessment-center__fact-label">来源更新时间</dt><dd>{timeLabel(detail.sourceUpdatedAt)}</dd></div>
                        <div><dt className="assessment-center__fact-label">归档版本</dt><dd>{detail.archiveVersion ? `V${detail.archiveVersion}` : '未生成'}</dd></div>
                      </dl>
                    </>
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </div>

      <AssessmentAccessDrawer open={bindingsOpen} onClose={() => setBindingsOpen(false)} />
    </AppShell>
  );
}
