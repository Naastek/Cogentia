import { useEffect, useState } from 'react';
import { Button, DataTable, DateText, DetailDrawer, ErrorState, FeedbackNotice, Icons, LoadingState, QuantityText, StatusBadge, Tabs, type Column } from '@ds';
import { listPendingOutboundImportBatches, type OutboundImportTaskCounts, type OutboundImportTaskView, type PendingOutboundImportBatch } from '../../api/services/outbound';
import './OutboundImportTasks.css';

type LocalBatch = Pick<PendingOutboundImportBatch, 'batchId' | 'sourceFilename'>;
type TaskRow = PendingOutboundImportBatch & Record<string, unknown>;
type Resource = {
  loading: boolean;
  error: boolean;
  rows: TaskRow[];
  total: number;
  counts: OutboundImportTaskCounts | null;
  requestKey: string | null;
};
const initialResource: Resource = { loading: true, error: false, rows: [], total: 0, counts: null, requestKey: null };

const taskPresentation = {
  ready: { label: '待确认', status: 'pending', action: '检查并确认' },
  needs_attention: { label: '需修正', status: 'warning', action: '处理问题' },
  running: { label: '处理中', status: 'active', action: '查看进度' },
  completed_elsewhere: { label: '已有完成记录', status: 'success', action: '查看完成记录' },
  historical_review: { label: '历史待核实', status: 'warning', action: '核对旧预览' }
} as const;

function taskLabel(batch: PendingOutboundImportBatch) {
  if (batch.taskState === 'running') {
    return batch.status === 'processing' ? '检查中' : batch.status === 'confirming' ? '确认中' : '对账中';
  }
  return taskPresentation[batch.taskState]?.label ?? '状态待核实';
}

export function OutboundImportTasks({ localBatch, onResume, reloadToken }: {
  localBatch: LocalBatch | null;
  onResume: (batchId: string, sourceFilename?: string) => void;
  reloadToken: number;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<OutboundImportTaskView>('actionable');
  const [page, setPage] = useState(1);
  const [retryToken, setRetryToken] = useState(0);
  const [resource, setResource] = useState<Resource>(initialResource);
  const requestKey = `${view}:${page}`;

  useEffect(() => {
    let active = true;
    setResource((previous) => ({ ...previous, loading: true, error: false }));
    void listPendingOutboundImportBatches(page, view).then(({ data }) => {
      if (!active) return;
      const lastPage = Math.max(1, Math.ceil((data.total ?? 0) / 20));
      if (page > lastPage) {
        setResource((previous) => ({ ...previous, rows: [], total: data.total, counts: data.counts ?? null, requestKey: null }));
        setPage(lastPage);
        return;
      }
      setResource({ loading: false, error: false, rows: (data.batches ?? []).map((batch) => ({ ...batch })), total: data.total ?? 0, counts: data.counts ?? null, requestKey });
    }).catch(() => {
      if (active) setResource((previous) => ({ ...previous, loading: false, error: true, rows: [], requestKey: null }));
    });
    return () => { active = false; };
  }, [page, view, requestKey, reloadToken, retryToken]);

  const rows = resource.requestKey === requestKey ? resource.rows : [];
  const counts = resource.counts;
  const localVisible = localBatch && !rows.some((batch) => batch.batchId === localBatch.batchId);
  const hasRecords = Boolean(counts && (counts.actionable + counts.history > 0)) || Boolean(localBatch);
  const retry = () => setRetryToken((value) => value + 1);
  const resume = (batch: PendingOutboundImportBatch) => {
    const target = batch.taskState === 'completed_elsewhere' ? batch.relatedBatchId : batch.batchId;
    if (!target) return;
    setOpen(false);
    onResume(target, batch.sourceFilename);
  };
  const columns: Column<TaskRow>[] = [
    { key: 'sourceFilename', title: '仓库与文件', width: 240, minWidth: 190, maxWidth: 280, render: (batch) => <div className="outbound-import-tasks__cell">
      <strong>{batch.warehouseName || '仓库待确认'}</strong>
      <span className="outbound-import-tasks__filename">{batch.sourceFilename || '文件名未记录'}</span>
      <span className="outbound-import-tasks__secondary">创建于 <DateText format="datetime" value={batch.createdAt} /></span>
    </div> },
    { key: 'periodStart', title: '出库范围', width: 172, minWidth: 160, render: (batch) => <div className="outbound-import-tasks__cell">
      {batch.periodStart && batch.periodEnd ? <><DateText value={batch.periodStart} /><span>至 <DateText value={batch.periodEnd} /></span></> : <span>日期待确认</span>}
      <span className="outbound-import-tasks__secondary"><QuantityText value={batch.rowCount} /> 行</span>
    </div> },
    { key: 'taskState', title: '状态', width: 140, minWidth: 130, render: (batch) => <StatusBadge label={taskLabel(batch)} status={taskPresentation[batch.taskState]?.status ?? 'warning'} /> },
    { key: 'reason', title: '说明', width: 270, minWidth: 210, maxWidth: 320, render: (batch) => <div className="outbound-import-tasks__cell">
      <span className="outbound-import-tasks__reason">{batch.reason || '打开批次后查看当前检查结果。'}</span>
      <span className="outbound-import-tasks__secondary">批次 {batch.batchId}</span>
    </div> },
    { key: 'actions', title: '操作', width: 148, minWidth: 136, render: (batch) => <div className="outbound-import-tasks__actions">
      <Button disabled={batch.taskState === 'completed_elsewhere' && !batch.relatedBatchId} onClick={() => resume(batch)} variant="secondary">{taskPresentation[batch.taskState]?.action ?? '查看批次'}</Button>
      {batch.taskState === 'historical_review' && batch.relatedBatchId ? <Button onClick={() => { setOpen(false); onResume(batch.relatedBatchId!, batch.sourceFilename); }} variant="ghost">查看后续导入</Button> : null}
    </div> }
  ];

  if (!hasRecords && !resource.loading && !resource.error) return null;
  const title = counts && counts.actionable > 0
    ? `有 ${counts.actionable} 批导入待处理`
    : counts && counts.history > 0 ? '历史导入记录' : localBatch ? '上次查看的导入已保留' : '出库导入';

  return <>
    {!open && resource.error ? <ErrorState onRetry={retry} title="导入记录暂不可用" description="无法确认当前导入状态，请重试后查看。" /> : null}
    {hasRecords ? <FeedbackNotice
      action={{ label: '查看导入记录', onClick: () => { if (!counts?.actionable && counts?.history) { setView('history'); setPage(1); } setOpen(true); } }}
      title={title}
      tone={counts?.needsAttention ? 'warning' : 'info'}
    >
      <div className="outbound-import-tasks__summary">
        {counts?.ready ? <span>待确认 <QuantityText value={counts.ready} /> 批</span> : null}
        {counts?.needsAttention ? <span>需修正 <QuantityText value={counts.needsAttention} /> 批</span> : null}
        {counts?.running ? <span>处理中 <QuantityText value={counts.running} /> 批</span> : null}
        {counts?.historicalReview ? <span>历史待核实 <QuantityText value={counts.historicalReview} /> 批</span> : null}
        {counts?.completedElsewhere ? <span>已有完成记录 <QuantityText value={counts.completedElsewhere} /> 批</span> : null}
        {!counts || counts.actionable + counts.history === 0 ? <span>打开后查询批次的最新状态。</span> : null}
      </div>
    </FeedbackNotice> : resource.loading ? <LoadingState label="正在查询导入记录" /> : null}
    <DetailDrawer onClose={() => setOpen(false)} open={open} subtitle="选择一条记录查看可用操作。" title="出库导入记录" width="xl">
      <div className="outbound-import-tasks">
        <div className="outbound-import-tasks__toolbar">
          <Tabs active={view} items={[{ key: 'actionable', label: `待处理${counts ? `（${counts.actionable}）` : ''}` }, { key: 'history', label: `历史预览${counts ? `（${counts.history}）` : ''}` }]} onChange={(key) => { setView(key as OutboundImportTaskView); setPage(1); }} />
          <Button leadingIcon={<Icons.RefreshCw aria-hidden size={16} />} loading={resource.loading} loadingLabel="正在刷新导入记录" onClick={retry} variant="ghost">刷新导入记录</Button>
        </div>
        {view === 'history' ? <p className="outbound-import-tasks__help">“已有完成记录”可直接查看结果。“历史待核实”只说明后来有同仓库、日期重叠的导入，仍需核对差异。</p> : <p className="outbound-import-tasks__help">待确认的批次需核对后确认；检查、确认和对账中的批次可查看进度。</p>}
        {localVisible ? <section aria-label="上次查看的批次" className="outbound-import-tasks__local">
          <div className="outbound-import-tasks__cell"><strong>上次查看</strong><span className="outbound-import-tasks__filename">{localBatch.sourceFilename || localBatch.batchId}</span><span className="outbound-import-tasks__secondary">批次 {localBatch.batchId} · 打开后查询最新状态</span></div>
          <Button onClick={() => { setOpen(false); onResume(localBatch.batchId, localBatch.sourceFilename); }} variant="secondary">查看批次</Button>
        </section> : null}
        <section aria-label={view === 'history' ? '历史导入预览' : '当前导入记录'}>
          {resource.error ? <ErrorState onRetry={retry} title="本页导入记录加载失败" description="当前分类和页码的记录未能加载，请重试。" /> : <DataTable
            columns={columns}
            density="compact"
            preferenceKey={`sales-volume.import-records.${view}`}
            emptyState={{ title: view === 'history' ? '暂无历史预览' : '暂无当前导入记录', description: view === 'history' ? '有后续导入关联的旧预览会显示在这里。' : '可切换到历史预览，查看已有关联导入的记录。' }}
            loading={resource.loading || resource.requestKey !== requestKey}
            manualFiltering="all"
            rowActivationDescription={(batch) => `按 Enter 或空格查看操作：${taskPresentation[batch.taskState]?.action ?? '查看批次'}`}
            rowKey="batchId"
            rows={rows}
            toolbar={{ columnToggle: false, densityToggle: false }}
          />}
        </section>
        {resource.total > 20 ? <nav aria-label="导入记录分页" className="outbound-import-tasks__pagination">
          <span>第 {page} / {Math.max(1, Math.ceil(resource.total / 20))} 页</span>
          <Button disabled={resource.loading || page <= 1} onClick={() => setPage((value) => value - 1)} variant="secondary">上一页</Button>
          <Button disabled={resource.loading || page >= Math.ceil(resource.total / 20)} onClick={() => setPage((value) => value + 1)} variant="secondary">下一页</Button>
        </nav> : null}
      </div>
    </DetailDrawer>
  </>;
}
