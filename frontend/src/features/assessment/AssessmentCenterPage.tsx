import { useEffect, useMemo, useState } from 'react';
import { AppShell, Button, ContextNote, DatePicker, DetailDrawer, EmptyState, ErrorState, FormField, Icons, LoadingState, PageHeader, SectionHeader, Select, StatusBadge } from '@ds';
import type { RouteDefinition } from '../../app/routes';
import { appNavCenters } from '../../app/routes';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';
import {
  exportAssessmentDocument,
  getAssessmentBindings,
  getAssessmentDocument,
  listAssessmentDocuments,
  saveAssessmentBinding,
  type AssessmentBinding,
  type AssessmentBindingAccount,
  type AssessmentBindingEmployee,
  type AssessmentDocumentDto,
  type AssessmentDocumentListItem
} from '../../api/services/assessment';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import './AssessmentCenterPage.css';

type BindingDraft = { accountUserId: string; employeeId: string; active: boolean };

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
  const [bindings, setBindings] = useState<AssessmentBinding[]>([]);
  const [accounts, setAccounts] = useState<AssessmentBindingAccount[]>([]);
  const [employees, setEmployees] = useState<AssessmentBindingEmployee[]>([]);
  const [bindingDraft, setBindingDraft] = useState<BindingDraft>({ accountUserId: '', employeeId: '', active: true });
  const [bindingLoading, setBindingLoading] = useState(false);
  const [bindingSaving, setBindingSaving] = useState(false);
  const [bindingError, setBindingError] = useState<string | null>(null);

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

  async function openBindings() {
    setBindingsOpen(true);
    setBindingLoading(true);
    setBindingError(null);
    try {
      const response = await getAssessmentBindings();
      setBindings(response.data.bindings);
      setAccounts(response.data.accounts);
      setEmployees(response.data.employees);
      setBindingDraft((current) => ({
        accountUserId: current.accountUserId || response.data.accounts.find((item) => item.active)?.id || '',
        employeeId: current.employeeId || response.data.employees[0]?.id || '',
        active: current.active
      }));
    } catch (cause) {
      setBindingError(getApiErrorMessage(cause, '无法读取账号绑定，请稍后重试。'));
    } finally {
      setBindingLoading(false);
    }
  }

  async function saveBinding() {
    if (!bindingDraft.accountUserId || !bindingDraft.employeeId) {
      setBindingError('请选择 Cogentia 账号与飞书员工。');
      return;
    }
    setBindingSaving(true);
    setBindingError(null);
    const operation = beginAppOperation('正在保存账号绑定…', { dedupeKey: 'assessment-binding-save' });
    try {
      const response = await saveAssessmentBinding(bindingDraft);
      setBindings(response.data.bindings);
      setAccounts(response.data.accounts);
      setEmployees(response.data.employees);
      operation.update({ message: '账号绑定已保存。', tone: 'success' });
    } catch (cause) {
      const message = getApiErrorMessage(cause, '账号绑定保存失败，请检查权限与来源员工。');
      setBindingError(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setBindingSaving(false);
    }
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
          description="从飞书来源整理每位员工每月的目标、评分与归档表。员工只能查看自己的考核文档。"
          primaryAction={canManage ? { key: 'bindings', label: '管理账号绑定', icon: <Icons.UsersRound size={16} />, onClick: () => void openBindings() } : undefined}
          title={route.title}
        />

        {loading ? <LoadingState label="正在读取考核文档" skeleton={{ rows: 5, variant: 'detail' }} /> : error && documents.length === 0 ? (
          <ErrorState description={error} errorCode="ASSESSMENT_DOCUMENTS_LOAD_FAILED" onRetry={() => void loadDocuments()} title="考核文档加载失败" />
        ) : documents.length === 0 ? (
          <EmptyState description="请先在飞书集成中保存来源并完成同步；同步后会按员工和月份生成可查看的文档。" icon={<Icons.FileCheck2 aria-hidden />} title="尚无可查看的考核文档" />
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

      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setBindingsOpen(false) },
          { key: 'save', label: '保存绑定', onClick: () => void saveBinding(), variant: 'primary', disabled: bindingLoading || !bindingDraft.accountUserId || !bindingDraft.employeeId, loading: bindingSaving, loadingLabel: '正在保存' }
        ]}
        onClose={() => setBindingsOpen(false)}
        open={bindingsOpen}
        subtitle="员工仅可查看后端绑定到本账号的考核文档。"
        title="账号与飞书员工绑定"
        width="lg"
      >
        {bindingLoading ? <LoadingState label="正在读取账号与员工" skeleton={{ rows: 4, variant: 'detail' }} /> : bindingError ? <ErrorState description={bindingError} errorCode="ASSESSMENT_BINDINGS_LOAD_FAILED" onRetry={() => void openBindings()} title="账号绑定加载失败" /> : (
          <div className="assessment-center__bindings">
            <ContextNote title="访问范围">绑定是 Cogentia 登录账号和飞书员工记录的对应关系；页面展示范围仍由后端强制限制。</ContextNote>
            <div className="assessment-center__binding-form">
              <FormField label="Cogentia 账号" required><Select ariaLabel="Cogentia 账号" onValueChange={(accountUserId) => setBindingDraft((item) => ({ ...item, accountUserId }))} options={accounts.filter((item) => item.active).map((item) => ({ value: item.id, label: `${item.name} · ${item.loginAccount}` }))} value={bindingDraft.accountUserId} /></FormField>
              <FormField label="飞书员工" required><Select ariaLabel="飞书员工" onValueChange={(employeeId) => setBindingDraft((item) => ({ ...item, employeeId }))} options={employees.map((item) => ({ value: item.id, label: `${item.name}${item.employeeNo ? ` · ${item.employeeNo}` : ''}` }))} value={bindingDraft.employeeId} /></FormField>
              <FormField label="绑定状态"><Select ariaLabel="绑定状态" onValueChange={(value) => setBindingDraft((item) => ({ ...item, active: value === 'active' }))} options={[{ value: 'active', label: '启用' }, { value: 'inactive', label: '停用' }]} value={bindingDraft.active ? 'active' : 'inactive'} /></FormField>
            </div>
            <SectionHeader title="当前绑定" />
            <div className="assessment-center__binding-list ds-scrollarea">
              {bindings.length === 0 ? <EmptyState description="同步飞书员工后，在这里建立员工账号绑定。" title="暂无账号绑定" /> : bindings.map((binding) => (
                <article key={binding.id}><div className="assessment-center__binding-employee"><strong>{binding.employeeName}</strong><span className="assessment-center__binding-employee-no">{binding.employeeNo || '员工编号待同步'}</span></div><span className="assessment-center__binding-account">{accounts.find((item) => item.id === binding.accountUserId)?.name || binding.accountUserId}</span><StatusBadge label={binding.active ? '启用' : '停用'} status={binding.active ? 'success' : 'disabled'} /></article>
              ))}
            </div>
          </div>
        )}
      </DetailDrawer>
    </AppShell>
  );
}
