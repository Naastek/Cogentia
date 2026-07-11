import { useEffect, useState } from 'react';
import { FileSpreadsheet, PackageCheck } from 'lucide-react';
import { AppShell, DataTable, EmptyState, ErrorState, KpiCard, LoadingSkeleton, PageHeader, StatusBadge } from '@ds';
import type { Column } from '@ds/components';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import {
  getSalesDataReadiness,
  listSalesDataTasks,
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
  if (status === 'previewed') return '待确认';
  if (status === 'voided') return '已作废';
  return status;
}

const taskHistoryColumns: Array<Column<SalesDataTaskHistoryItem>> = [
  { key: 'taskLabel', title: '任务类型', width: 120 },
  { key: 'sourceFilename', title: '源文件' },
  { key: 'settlementMonth', title: '数据月份', width: 120, render: (row) => row.settlementMonth ?? '未设置' },
  { key: 'warehouseName', title: '仓库', width: 180 },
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
    render: (row) => (
      <button className="ds-button" onClick={() => navigateTo(`/sales/data-import/outbound?batchId=${encodeURIComponent(row.batchId)}`)} type="button">
        查看
      </button>
    )
  }
];

export function SalesDataImportPage({ route, futureWriteApis = false }: { route?: RouteDefinition; futureWriteApis?: boolean }) {
  const canImport = usePermission('salesData.import');
  const [readiness, setReadiness] = useState<SalesDataReadiness>(emptyReadiness);
  const [tasks, setTasks] = useState<SalesDataTaskHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [platformTaskStarted, setPlatformTaskStarted] = useState(false);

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
            <EmptyState description="平台订单文件检查与确认流程将在后续任务接入；当前不会写入业务数据。" title="平台订单导入尚未接入" />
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
