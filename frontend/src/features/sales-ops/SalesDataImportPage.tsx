import { useEffect, useState } from 'react';
import { FileSpreadsheet, PackageCheck } from 'lucide-react';
import { AppShell, Button, DataTable, ErrorState, FeedbackNotice, KpiCard, LoadingState, PageHeader, StatusBadge, writePermissionDisabledReason } from '@ds';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import type { Column } from '@ds';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import {
  checkPlatformOrderWorkbook,
  confirmPlatformOrderWorkbook,
  getSalesDataReadiness,
  listSalesReconciliationOrders,
  listSalesDataTasks,
  recalculateSalesReconciliation,
  type PlatformOrderImportResult,
  type PlatformOrderImportRow,
  type SalesDataReadiness,
  type SalesDataTaskHistoryItem,
  type SalesReconciliationOrder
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
  if (status === 'replaced') return '已被月度新版本替换';
  if (status === 'voided') return '已作废';
  return status;
}

function formatCents(value: number | null) {
  return value === null ? '—' : (value / 100).toFixed(2);
}

function reconciliationStatusLabel(row: SalesReconciliationOrder) {
  if (row.historicalAdjustmentPending && row.status === 'posted') return '已入账 · 历史来源调整待审核';
  if (row.historicalAdjustmentPending || row.status === 'historical_adjustment_pending') return '历史来源调整待审核';
  if (row.status === 'posted') return '已入账';
  if (row.status === 'ready') return '待入账';
  if (row.status === 'waiting_platform') return '等待平台订单';
  if (row.status === 'waiting_outbound') return '等待仓库出库';
  if (row.status === 'amount_short') return `金额少 ${Math.abs(row.differenceCents ?? 0)} 分`;
  if (row.status === 'amount_over') return `金额多 ${Math.abs(row.differenceCents ?? 0)} 分`;
  if (row.status === 'price_missing') return '经销商价格缺失';
  if (row.status === 'amount_attribution_pending') return '组合货品金额归属待处理';
  if (row.status === 'reference_amount_warning') return '参考金额与经销价不同';
  return '订单身份冲突';
}

const reconciliationColumns: Array<Column<SalesReconciliationOrder>> = [
  { key: 'orderNo', title: '平台订单号' },
  { key: 'platform', title: '平台', width: 100 },
  { key: 'settlementMonth', title: '数据月份', width: 110 },
  { key: 'platformAmountCents', title: '平台金额', width: 110, render: (row) => formatCents(row.platformAmountCents) },
  { key: 'warehouseAmountCents', title: '仓库金额', width: 110, render: (row) => formatCents(row.warehouseAmountCents) },
  { key: 'differenceCents', title: '精确差额', width: 100, render: (row) => row.differenceCents === null ? '—' : `${row.differenceCents} 分` },
  { key: 'packageCount', title: '包裹', width: 80 },
  { key: 'packages', title: '包裹标识', width: 220, render: (row) => row.packages.join('、') || '—' },
  { key: 'warehouseCount', title: '仓库', width: 80 },
  { key: 'warehouses', title: '涉及仓库', width: 220, render: (row) => row.warehouses.join('、') || '—' },
  {
    key: 'status',
    title: '状态',
    width: 150,
    render: (row) => <StatusBadge label={reconciliationStatusLabel(row)} size="sm" status={row.historicalAdjustmentPending ? 'warning' : row.status === 'posted' ? 'success' : row.status === 'ready' ? 'active' : row.status.startsWith('waiting_') ? 'pending' : 'locked'} />
  }
];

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
    render: (row) => <StatusBadge label={taskStatusLabel(row.status)} size="sm" status={row.status === 'confirmed' ? 'success' : row.status === 'voided' || row.status === 'replaced' ? 'locked' : 'pending'} />
  },
  {
    key: 'actions',
    title: '操作',
    width: 100,
    render: (row) => row.taskType === 'warehouse_outbound' ? (
      <button className="ds-button" onClick={() => navigateTo(`/sales/volume?import=1&batchId=${encodeURIComponent(row.batchId)}`)} type="button">
        查看
      </button>
    ) : '—'
  }
];

const platformPreviewColumns: Array<Column<PlatformOrderImportRow>> = [
  { key: 'orderNo', title: '平台订单号', minWidth: 220 },
  { key: 'paidDate', title: '付款日期', width: 120 },
  { key: 'amountCents', title: '金额（分）', align: 'right', width: 116 },
  {
    key: 'changeType',
    title: '变化',
    width: 150,
    render: (row) => row.changeType === 'source_change' ? '来源变化待处理' : row.changeType === 'addition' ? '新增' : '无变化'
  }
];

export function SalesDataImportPage({ route, futureWriteApis = false }: { route?: RouteDefinition; futureWriteApis?: boolean }) {
  const canImport = usePermission('salesData.import');
  const [readiness, setReadiness] = useState<SalesDataReadiness>(emptyReadiness);
  const [tasks, setTasks] = useState<SalesDataTaskHistoryItem[]>([]);
  const [reconciliationOrders, setReconciliationOrders] = useState<SalesReconciliationOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [platformTaskStarted, setPlatformTaskStarted] = useState(false);
  const [platform, setPlatform] = useState('');
  const [shopId, setShopId] = useState('');
  const [settlementMonth, setSettlementMonth] = useState('');
  const [amountField, setAmountField] = useState('');
  const [platformFile, setPlatformFile] = useState<File | null>(null);
  const [platformCheck, setPlatformCheck] = useState<PlatformOrderImportResult | null>(null);
  const [platformCheckDirty, setPlatformCheckDirty] = useState(false);
  const [platformOperation, setPlatformOperation] = useState<'check' | 'confirm' | null>(null);
  const [recalculatingOrderNo, setRecalculatingOrderNo] = useState<string | null>(null);

  async function recalculateOrder(order: SalesReconciliationOrder) {
    const operation = beginAppOperation(`正在重新计算 ${order.orderNo}…`, { dedupeKey: `sales-reconciliation-${order.id}` });
    setRecalculatingOrderNo(order.orderNo);
    try {
      const response = await recalculateSalesReconciliation(order);
      setReconciliationOrders((current) => current.map((row) => row.id === order.id || (
        row.platform === order.platform && row.shopId === order.shopId && row.orderNo === order.orderNo
      ) ? response.data : row));
      operation.update({ message: `${order.orderNo} 已重新计算。`, tone: 'success' });
    } catch (recalculationFailure) {
      operation.dismiss();
      notifyApiError(recalculationFailure, '重新计算失败，请稍后重试。', { dedupeKey: `sales-reconciliation-${order.id}` });
    } finally {
      setRecalculatingOrderNo(null);
    }
  }

  function invalidatePlatformCheck() {
    if (platformCheck) setPlatformCheckDirty(true);
  }

  async function checkPlatformFile() {
    if (!platformFile) return;
    const operation = beginAppOperation('正在检查平台订单文件…', { dedupeKey: 'platform-order-check' });
    setPlatformOperation('check');
    try {
      const response = await checkPlatformOrderWorkbook({ platform, shopId, settlementMonth, amountField }, platformFile);
      setPlatformCheck(response.data);
      setPlatformCheckDirty(false);
      operation.update({ message: '平台订单文件检查完成。', tone: 'success' });
    } catch (checkError) {
      setPlatformCheck(null);
      setPlatformCheckDirty(false);
      operation.dismiss();
      notifyApiError(checkError, '平台订单文件检查失败。', { dedupeKey: 'platform-order-check' });
    } finally {
      setPlatformOperation(null);
    }
  }

  async function confirmPlatformFile() {
    if (!platformCheck || platformCheckDirty || !platformCheck.canConfirm) return;
    const operation = beginAppOperation('正在确认导入平台订单文件…', { dedupeKey: `platform-order-confirm-${platformCheck.batchId}` });
    setPlatformOperation('confirm');
    try {
      await confirmPlatformOrderWorkbook(platformCheck.batchId);
      setPlatformCheck((current) => current ? { ...current, status: 'confirmed' } : current);
      operation.update({ message: '平台订单批次已确认。', tone: 'success' });
    } catch (confirmError) {
      setPlatformCheckDirty(true);
      operation.dismiss();
      notifyApiError(confirmError, '平台订单批次确认失败。', { dedupeKey: `platform-order-confirm-${platformCheck.batchId}` });
    } finally {
      setPlatformOperation(null);
    }
  }

  async function returnToTaskHistory() {
    try {
      const [taskResponse, readinessResponse, reconciliationResponse] = await Promise.all([
        listSalesDataTasks(),
        getSalesDataReadiness(),
        listSalesReconciliationOrders()
      ]);
      setTasks(taskResponse.data);
      setReadiness(readinessResponse.data);
      setReconciliationOrders(reconciliationResponse.data);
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
    void Promise.all([getSalesDataReadiness(), listSalesDataTasks(), listSalesReconciliationOrders()])
      .then(([readinessResponse, tasksResponse, reconciliationResponse]) => {
        if (mounted) {
          setReadiness(readinessResponse.data);
          setTasks(tasksResponse.data);
          setReconciliationOrders(reconciliationResponse.data);
        }
      })
      .catch((loadError) => {
        if (mounted) {
          setError(getApiErrorMessage(loadError, '销售数据准备状态加载失败，请稍后重试。'));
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
  }, [reloadToken]);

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
          meta={<StatusBadge label="销售数据导入" size="sm" status="active" />}
          title={route?.title ?? '销售数据导入中心'}
        />

        {loading ? (
          <LoadingState label="正在加载销售数据准备状态" skeleton={{ rows: 4, variant: 'kpi' }} />
        ) : error ? (
          <ErrorState description={error} errorCode="SALES_DATA_READINESS_LOAD_FAILED" onRetry={() => setReloadToken((value) => value + 1)} title="准备状态加载失败" />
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

        <section aria-label="导入入口" className="sales-data-import-page__flows">
          <article className="sales-data-import-page__flow-card">
            <div className="sales-data-import-page__flow-icon" aria-hidden>
              <FileSpreadsheet size={22} />
            </div>
            <div className="sales-data-import-page__flow-copy">
              <h2>平台订单</h2>
              <p>导入平台订单源文件，建立自营订单的权威金额与持续对账基准。</p>
            </div>
            <Button
              disabled={!canImport}
              disabledReason={!canImport ? writePermissionDisabledReason : undefined}
              onClick={() => setPlatformTaskStarted(true)}
              variant="primary"
            >
              开始平台订单导入
            </Button>
          </article>

          <article className="sales-data-import-page__flow-card">
            <div className="sales-data-import-page__flow-icon" aria-hidden>
              <PackageCheck size={22} />
            </div>
            <div className="sales-data-import-page__flow-copy">
              <h2>仓库出库</h2>
              <p>在销售运营中心完成仓库出库导入；确认后的销量和文件金额会进入销售数据与销售对账。</p>
            </div>
            <Button
              disabled={!canImport}
              disabledReason={!canImport ? writePermissionDisabledReason : undefined}
              onClick={() => navigateTo('/sales/volume?import=1')}
            >
              前往独立出库导入
            </Button>
          </article>
        </section>

        <section className="sales-data-import-page__history">
          <div className="sales-data-import-page__section-header">
            <div>
              <h2>历史导入</h2>
              <p>同一仓库与月份只保留最后一次确认上传的完整明细；被替换批次仅保留审计摘要。</p>
            </div>
          </div>
          {platformTaskStarted ? (
            <div className="sales-data-import-page__platform-flow">
              <div className="sales-data-import-page__section-header">
                <div>
                  <h2>平台订单导入</h2>
                  <p>先固定平台、店铺、月份和金额字段，再由服务器检查文件；任何范围或文件变化都必须重新检查。</p>
                </div>
                <button className="ds-button" onClick={() => void returnToTaskHistory()} type="button">返回导入</button>
              </div>
              <div className="sales-data-import-page__platform-fields">
                <label>平台<input aria-label="平台" className="ds-input" disabled={platformOperation !== null} onChange={(event) => { invalidatePlatformCheck(); setPlatform(event.target.value); }} value={platform} /></label>
                <label>店铺 ID<input aria-label="店铺 ID" className="ds-input" disabled={platformOperation !== null} onChange={(event) => { invalidatePlatformCheck(); setShopId(event.target.value); }} value={shopId} /></label>
                <label>数据月份<input aria-label="数据月份" className="ds-input" disabled={platformOperation !== null} onChange={(event) => { invalidatePlatformCheck(); setSettlementMonth(event.target.value); }} placeholder="YYYY-MM" value={settlementMonth} /></label>
                <label>订单金额字段<input aria-label="订单金额字段" className="ds-input" disabled={platformOperation !== null} onChange={(event) => { invalidatePlatformCheck(); setAmountField(event.target.value); }} placeholder="例如：买家实付" value={amountField} /></label>
                <label className="sales-data-import-page__file-field">平台订单文件<input accept=".xlsx" aria-label="平台订单文件" disabled={platformOperation !== null} onChange={(event) => { invalidatePlatformCheck(); setPlatformFile(event.target.files?.[0] ?? null); }} type="file" /></label>
              </div>
              {!futureWriteApis ? <FeedbackNotice tone="info">平台订单写入功能尚未开放。</FeedbackNotice> : null}
              {platformCheckDirty ? <FeedbackNotice tone="warning">范围或文件已变化，请重新检查文件。</FeedbackNotice> : null}
              <div className="sales-data-import-page__platform-actions">
                <Button disabled={!futureWriteApis || platformOperation !== null || !platform || !shopId || !settlementMonth || !amountField || !platformFile} loading={platformOperation === 'check'} loadingLabel="正在检查" onClick={() => void checkPlatformFile()}>检查文件</Button>
                <Button disabled={!futureWriteApis || platformOperation !== null || !platformCheck?.canConfirm || platformCheckDirty || platformCheck.status === 'confirmed'} loading={platformOperation === 'confirm'} loadingLabel="正在确认" onClick={() => void confirmPlatformFile()} variant="primary">确认导入</Button>
              </div>
              {platformCheck ? (
                <div className="sales-data-import-page__platform-result">
                  <div className="sales-data-import-page__change-summary" aria-label="变更摘要">
                    <StatusBadge label={`新增 ${platformCheck.summary.additions}`} size="sm" status="active" />
                    <StatusBadge label={`无变化 ${platformCheck.summary.unchanged}`} size="sm" status="pending" />
                    <StatusBadge label={`来源变化 ${platformCheck.summary.sourceChanges}`} size="sm" status={platformCheck.summary.sourceChanges > 0 ? 'locked' : 'pending'} />
                    <StatusBadge label={`错误 ${platformCheck.summary.errors}`} size="sm" status={platformCheck.summary.errors > 0 ? 'locked' : 'success'} />
                  </div>
                  <DataTable
                    columns={platformPreviewColumns}
                    density="compact"
                    emptyState={{ title: '检查结果中没有可预览的平台订单。' }}
                    preferenceKey="sales-ops.platform-order-import.preview"
                    rowKey="rowNo"
                    rows={platformCheck.rows}
                  />
                  {platformCheck.issues.map((issue) => <FeedbackNotice key={`${issue.rowNo}-${issue.code}`} tone="warning">第 {issue.rowNo} 行 · {issue.orderNo || '缺少订单号'}：{issue.message}</FeedbackNotice>)}
                </div>
              ) : null}
            </div>
          ) : (
            <DataTable
              columns={taskHistoryColumns}
              density="compact"
              emptyState={{ title: '暂无历史导入', description: '当前还没有可展示的销售数据导入。' }}
              preferenceKey="sales-ops.sales-data-import.tasks"
              rowKey="batchId"
              rows={tasks}
            />
          )}
        </section>

        <section className="sales-data-import-page__history" aria-label="自营订单精确对账">
          <div className="sales-data-import-page__section-header">
            <div>
              <h2>自营订单精确对账</h2>
              <p>仅当平台订单金额与仓库规则金额按分完全一致时入账；差异不可忽略。</p>
            </div>
          </div>
          <DataTable
            columns={reconciliationColumns}
            density="compact"
            emptyState={{ title: '暂无对账订单', description: '确认平台订单或仓库出库后，系统会自动进行精确对账。' }}
            preferenceKey="sales-ops.sales-data-import.reconciliation"
            rowKey="id"
            rows={reconciliationOrders}
          />
        </section>

        {reconciliationOrders.some((order) => order.status === 'price_missing') ? (
          <section className="sales-data-import-page__history" aria-label="经销商价格异常">
            <div className="sales-data-import-page__section-header">
              <div>
                <h2>经销商价格异常</h2>
                <p>任一货品缺少订单定价日价格时，整张订单保持隔离；维护价格后由服务器重新计算。</p>
              </div>
            </div>
            <div className="sales-data-import-page__dealer-exceptions">
              {reconciliationOrders.filter((order) => order.status === 'price_missing').map((order) => (
                <article className="sales-data-import-page__dealer-exception" key={order.id}>
                  <div>
                    <StatusBadge label="经销商价格缺失" size="sm" status="locked" />
                    <h3>{order.orderNo}</h3>
                    <p>{order.shopName || order.shopId} · 定价日 {order.pricingDate ?? '待确认'}</p>
                  </div>
                  <div className="sales-data-import-page__dealer-missing-prices">
                    {(order.missingPrices ?? []).map((missing) => (
                      <button
                        aria-label={`维护${order.shopName || order.shopId}的 ${missing.salesUnitCode} 价格`}
                        className="ds-button"
                        key={`${missing.salesUnitId}-${missing.pricingDate}`}
                        onClick={() => navigateTo(`/sales/shops?shopId=${encodeURIComponent(order.shopId)}&panel=dealer-prices`)}
                        type="button"
                      >
                        {missing.salesUnitCode} · {missing.pricingDate} · 去维护价格
                      </button>
                    ))}
                  </div>
                  {canImport ? (
                    <Button aria-label={`重新计算 ${order.orderNo}`} disabled={!futureWriteApis || recalculatingOrderNo !== null} loading={recalculatingOrderNo === order.orderNo} loadingLabel="正在重新计算" onClick={() => void recalculateOrder(order)} variant="primary">重新计算</Button>
                  ) : null}
                </article>
              ))}
            </div>
          </section>
        ) : null}

        <WarehouseSalesRulePanel futureWriteApis={futureWriteApis} />
      </div>
    </AppShell>
  );
}
