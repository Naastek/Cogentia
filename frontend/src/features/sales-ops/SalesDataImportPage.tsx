import { useEffect, useState } from 'react';
import { FileSpreadsheet, PackageCheck } from 'lucide-react';
import { AppShell, DataTable, ErrorState, KpiCard, LoadingSkeleton, PageHeader, StatusBadge } from '@ds';
import type { Column } from '@ds/components';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import {
  checkPlatformOrderWorkbook,
  confirmPlatformOrderWorkbook,
  getSalesDataReadiness,
  listSalesDataTasks,
  type PlatformOrderImportResult,
  type SalesDataReadiness,
  type SalesDataTaskHistoryItem
} from '../../api/services/salesData';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { WarehouseSalesRulePanel } from './WarehouseSalesRulePanel';
import './SalesDataImportPage.css';

const emptyReadiness: SalesDataReadiness = {
  platformOrders: 0,
  stagedOrders: 0,
  postedOrders: 0,
  blockingExceptions: 0
};

function navigateTo(href: string) {
  window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
}

function taskStatusLabel(status: string) {
  if (status === 'confirmed') return '已确认';
  if (status === 'checked') return '待确认';
  if (status === 'previewed') return '待确认';
  if (status === 'voided') return '已作废';
  return status;
}

const taskHistoryColumns: Array<Column<SalesDataTaskHistoryItem>> = [
  { key: 'taskLabel', title: '任务类型', width: 120 },
  { key: 'sourceFilename', title: '源文件' },
  { key: 'settlementMonth', title: '数据月份', width: 120, render: (row) => row.settlementMonth ?? '未设置' },
  {
    key: 'source',
    title: '来源',
    width: 200,
    render: (row) => row.taskType === 'platform_order' ? `${row.platform ?? '未知平台'} · ${row.shopName || row.shopId || '未知店铺'}` : row.warehouseName ?? '未知仓库'
  },
  { key: 'rowCount', title: '有效行', width: 100 },
  {
    key: 'status',
    title: '状态',
    width: 110,
    render: (row) => <StatusBadge label={taskStatusLabel(row.status)} size="sm" status={row.status === 'confirmed' ? 'success' : row.status === 'voided' ? 'locked' : 'pending'} />
  },
  {
    key: 'actions',
    title: '操作',
    width: 100,
    render: (row) => row.taskType === 'warehouse_outbound' ? (
      <button className="ds-button" onClick={() => navigateTo(`/sales/data-import/outbound?batchId=${encodeURIComponent(row.batchId)}`)} type="button">
        查看
      </button>
    ) : '—'
  }
];

export function SalesDataImportPage({ route, futureWriteApis = false }: { route?: RouteDefinition; futureWriteApis?: boolean }) {
  const canImport = usePermission('salesData.import');
  const [readiness, setReadiness] = useState<SalesDataReadiness>(emptyReadiness);
  const [tasks, setTasks] = useState<SalesDataTaskHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [platformTaskStarted, setPlatformTaskStarted] = useState(false);
  const [platform, setPlatform] = useState('');
  const [shopId, setShopId] = useState('');
  const [settlementMonth, setSettlementMonth] = useState('');
  const [amountField, setAmountField] = useState('');
  const [platformFile, setPlatformFile] = useState<File | null>(null);
  const [platformCheck, setPlatformCheck] = useState<PlatformOrderImportResult | null>(null);
  const [platformCheckDirty, setPlatformCheckDirty] = useState(false);
  const [platformBusy, setPlatformBusy] = useState(false);
  const [platformMessage, setPlatformMessage] = useState<string | null>(null);
  const [platformError, setPlatformError] = useState<string | null>(null);

  function invalidatePlatformCheck() {
    if (platformCheck) setPlatformCheckDirty(true);
    setPlatformMessage(null);
  }

  async function checkPlatformFile() {
    if (!platformFile) return;
    setPlatformBusy(true);
    setPlatformError(null);
    setPlatformMessage(null);
    try {
      const response = await checkPlatformOrderWorkbook({ platform, shopId, settlementMonth, amountField }, platformFile);
      setPlatformCheck(response.data);
      setPlatformCheckDirty(false);
    } catch (checkError) {
      setPlatformCheck(null);
      setPlatformCheckDirty(false);
      setPlatformError(checkError instanceof Error ? checkError.message : '平台订单文件检查失败。');
    } finally {
      setPlatformBusy(false);
    }
  }

  async function confirmPlatformFile() {
    if (!platformCheck || platformCheckDirty || !platformCheck.canConfirm) return;
    setPlatformBusy(true);
    setPlatformError(null);
    try {
      await confirmPlatformOrderWorkbook(platformCheck.batchId);
      setPlatformCheck((current) => current ? { ...current, status: 'confirmed' } : current);
      setPlatformMessage('平台订单批次已确认');
    } catch (confirmError) {
      setPlatformCheckDirty(true);
      setPlatformError(confirmError instanceof Error ? confirmError.message : '平台订单批次确认失败。');
    } finally {
      setPlatformBusy(false);
    }
  }

  async function returnToTaskHistory() {
    try {
      const response = await listSalesDataTasks();
      setTasks(response.data);
    } catch {
      // Keep the last successfully loaded history if refresh is temporarily unavailable.
    } finally {
      setPlatformTaskStarted(false);
    }
  }

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);
    void Promise.all([getSalesDataReadiness(), listSalesDataTasks()])
      .then(([readinessResponse, tasksResponse]) => {
        if (mounted) {
          setReadiness(readinessResponse.data);
          setTasks(tasksResponse.data);
        }
      })
      .catch((loadError) => {
        if (mounted) {
          setError(loadError instanceof Error ? loadError.message : '销售数据准备状态加载失败，请稍后重试。');
        }
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <AppShell
      activeCenter={route?.centerId ?? 'sales'}
      activePage={route?.pageId ?? 'sales-data-import'}
      navModel={appNavCenters}
      permissions={getRuntimePermissions()}
    >
      <div className="sales-data-import-page">
        <PageHeader
          description="统一承接平台订单和仓库出库数据，查看检查、待入账、已入账和阻断异常状态。"
          meta={<StatusBadge label="销售数据任务" size="sm" status="active" />}
          title={route?.title ?? '销售数据导入中心'}
        />

        {loading ? (
          <LoadingSkeleton rows={4} variant="kpi" />
        ) : error ? (
          <ErrorState description={error} errorCode="SALES_DATA_READINESS_LOAD_FAILED" title="准备状态加载失败" />
        ) : (
          <section aria-label="销售数据准备状态" className="sales-data-import-page__kpis">
            <KpiCard format="quantity" title="平台订单" value={readiness.platformOrders} />
            <KpiCard format="quantity" title="待入账订单" value={readiness.stagedOrders} />
            <KpiCard format="quantity" title="已入账订单" value={readiness.postedOrders} />
            <KpiCard
              format="quantity"
              status={readiness.blockingExceptions > 0 ? 'warning' : 'normal'}
              title="阻断异常"
              value={readiness.blockingExceptions}
            />
          </section>
        )}

        <section aria-label="导入任务入口" className="sales-data-import-page__flows">
          <article className="sales-data-import-page__flow-card">
            <div className="sales-data-import-page__flow-icon" aria-hidden>
              <FileSpreadsheet size={22} />
            </div>
            <div className="sales-data-import-page__flow-copy">
              <h2>平台订单</h2>
              <p>导入平台订单源文件，建立自营订单的权威金额与持续对账基准。</p>
            </div>
            {canImport ? (
              <button className="ds-button ds-button--primary" onClick={() => setPlatformTaskStarted(true)} type="button">
                开始平台订单导入
              </button>
            ) : null}
          </article>

          <article className="sales-data-import-page__flow-card">
            <div className="sales-data-import-page__flow-icon" aria-hidden>
              <PackageCheck size={22} />
            </div>
            <div className="sales-data-import-page__flow-copy">
              <h2>仓库出库</h2>
              <p>复用仓库出库检查、冲突处理与确认流程，形成销售事实来源。</p>
            </div>
            {canImport ? (
              <button className="ds-button ds-button--primary" onClick={() => navigateTo('/sales/data-import/outbound')} type="button">
                开始仓库出库导入
              </button>
            ) : null}
          </article>
        </section>

        <section className="sales-data-import-page__history">
          <div className="sales-data-import-page__section-header">
            <div>
              <h2>任务历史</h2>
              <p>查看已检查、待确认、已入账和阻断异常的销售数据任务。</p>
            </div>
          </div>
          {platformTaskStarted ? (
            <div className="sales-data-import-page__platform-flow">
              <div className="sales-data-import-page__section-header">
                <div>
                  <h2>平台订单导入</h2>
                  <p>先固定平台、店铺、月份和金额字段，再由服务器检查文件；任何范围或文件变化都必须重新检查。</p>
                </div>
                <button className="ds-button" onClick={() => void returnToTaskHistory()} type="button">返回任务历史</button>
              </div>
              <div className="sales-data-import-page__platform-fields">
                <label>平台<input aria-label="平台" className="ds-input" disabled={platformBusy} onChange={(event) => { invalidatePlatformCheck(); setPlatform(event.target.value); }} value={platform} /></label>
                <label>店铺 ID<input aria-label="店铺 ID" className="ds-input" disabled={platformBusy} onChange={(event) => { invalidatePlatformCheck(); setShopId(event.target.value); }} value={shopId} /></label>
                <label>数据月份<input aria-label="数据月份" className="ds-input" disabled={platformBusy} onChange={(event) => { invalidatePlatformCheck(); setSettlementMonth(event.target.value); }} placeholder="YYYY-MM" value={settlementMonth} /></label>
                <label>订单金额字段<input aria-label="订单金额字段" className="ds-input" disabled={platformBusy} onChange={(event) => { invalidatePlatformCheck(); setAmountField(event.target.value); }} placeholder="例如：买家实付" value={amountField} /></label>
                <label className="sales-data-import-page__file-field">平台订单文件<input accept=".xlsx" aria-label="平台订单文件" disabled={platformBusy} onChange={(event) => { invalidatePlatformCheck(); setPlatformFile(event.target.files?.[0] ?? null); }} type="file" /></label>
              </div>
              {!futureWriteApis ? <p className="sales-data-import-page__notice">平台订单写入功能尚未开放。</p> : null}
              {platformCheckDirty ? <p className="sales-data-import-page__notice">范围或文件已变化，请重新检查文件。</p> : null}
              {platformError ? <p className="sales-data-import-page__error" role="alert">{platformError}</p> : null}
              {platformMessage ? <p className="sales-data-import-page__success" role="status">{platformMessage}</p> : null}
              <div className="sales-data-import-page__platform-actions">
                <button
                  className="ds-button"
                  disabled={!futureWriteApis || platformBusy || !platform || !shopId || !settlementMonth || !amountField || !platformFile}
                  onClick={() => void checkPlatformFile()}
                  type="button"
                >检查文件</button>
                <button
                  className="ds-button ds-button--primary"
                  disabled={!futureWriteApis || platformBusy || !platformCheck?.canConfirm || platformCheckDirty || platformCheck.status === 'confirmed'}
                  onClick={() => void confirmPlatformFile()}
                  type="button"
                >确认导入</button>
              </div>
              {platformCheck ? (
                <div className="sales-data-import-page__platform-result">
                  <div className="sales-data-import-page__change-summary" aria-label="变更摘要">
                    <StatusBadge label={`新增 ${platformCheck.summary.additions}`} size="sm" status="active" />
                    <StatusBadge label={`无变化 ${platformCheck.summary.unchanged}`} size="sm" status="pending" />
                    <StatusBadge label={`来源变化 ${platformCheck.summary.sourceChanges}`} size="sm" status={platformCheck.summary.sourceChanges > 0 ? 'locked' : 'pending'} />
                    <StatusBadge label={`错误 ${platformCheck.summary.errors}`} size="sm" status={platformCheck.summary.errors > 0 ? 'locked' : 'success'} />
                  </div>
                  <div className="sales-data-import-page__preview-table-wrap">
                    <table className="sales-data-import-page__preview-table">
                      <thead><tr><th>平台订单号</th><th>付款日期</th><th>金额（分）</th><th>变化</th></tr></thead>
                      <tbody>{platformCheck.rows.map((row) => (
                        <tr key={`${row.rowNo}-${row.orderNo}`}><td>{row.orderNo}</td><td>{row.paidDate}</td><td>{row.amountCents}</td><td>{row.changeType === 'source_change' ? '来源变化待处理' : row.changeType === 'addition' ? '新增' : '无变化'}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                  {platformCheck.issues.map((issue) => <p className="sales-data-import-page__error" key={`${issue.rowNo}-${issue.code}`}>第 {issue.rowNo} 行 · {issue.orderNo || '缺少订单号'}：{issue.message}</p>)}
                </div>
              ) : null}
            </div>
          ) : (
            <DataTable
              columns={taskHistoryColumns}
              density="compact"
              emptyState={{ title: '暂无任务历史', description: '当前还没有可展示的销售数据任务。' }}
              rowKey="batchId"
              rows={tasks}
            />
          )}
        </section>

        <WarehouseSalesRulePanel futureWriteApis={futureWriteApis} />
      </div>
    </AppShell>
  );
}
