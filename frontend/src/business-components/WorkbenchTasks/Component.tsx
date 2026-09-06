import { useEffect, useId, useState } from 'react';
import { Button, ContextNote, ErrorState, LoadingState } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { getWorkbenchTasks, type WorkbenchTask, type WorkbenchTasksResult } from '../../api/services/workbenchTasks';
import './styles.css';

export type WorkbenchTasksProps = {
  month?: string;
  enabled?: boolean;
  onNavigate?: (href: string) => void;
  className?: string;
};

const groupOrder = ['sales', 'goods', 'content', 'inventory'] as const;
const groupMetadata = {
  sales: { title: '销售处理', kinds: ['reconciliation_waiting_platform', 'reconciliation_waiting_outbound', 'sales_amount_attribution_pending', 'sales_price_missing', 'sales_identity_conflict'] },
  goods: { title: '货品资料', kinds: ['goods_correction_pending'] },
  content: { title: '内容映射', kinds: ['content_identity_unmatched', 'content_identity_pending'] },
  inventory: { title: '库存快照', kinds: ['warehouse_snapshot_missing'] }
} as const;

function unitLabel(unit: WorkbenchTask['unit']) {
  return ({ orders: '单', goods: '个货品', videos: '条视频', warehouses: '个仓库' } as const)[unit];
}

function isPrimaryTask(task: WorkbenchTask) {
  return task.status === 'available' && typeof task.count === 'number' && task.count > 0;
}

function isUnknownTask(task: WorkbenchTask) {
  return task.status === 'error' || task.status === 'unavailable';
}

function taskGroup(task: WorkbenchTask) {
  const group = groupOrder.find((key) => (groupMetadata[key].kinds as readonly string[]).includes(task.kind));
  return group ? groupMetadata[group].title : '其他待办';
}

export function WorkbenchTasks({ month, enabled = true, onNavigate, className }: WorkbenchTasksProps) {
  const headingId = useId();
  const [result, setResult] = useState<WorkbenchTasksResult | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setResult(null);
      setError(null);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setResult(null);
    void getWorkbenchTasks(month ? { month } : {})
      .then((response) => {
        if (!cancelled) setResult(response.data);
      })
      .catch((loadError) => {
        if (!cancelled) setError(getApiErrorMessage(loadError, '工作台待办暂时无法加载，请稍后重试。'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [enabled, month, reloadVersion]);

  if (!enabled) return null;
  if (loading) return <LoadingState label="正在加载工作台待办" skeleton={{ rows: 1, variant: 'detail' }} />;
  if (error) return <ErrorState description={error} errorCode="WORKBENCH_TASKS_LOAD_FAILED" onRetry={() => setReloadVersion((value) => value + 1)} />;

  const tasks = result?.tasks ?? [];
  if (tasks.length === 0) return <section aria-labelledby={headingId} className={['bc-workbench-tasks', className].filter(Boolean).join(' ')}><div className="bc-workbench-tasks__heading"><div><h2 id={headingId}>待办</h2></div></div><ContextNote title="暂无可查看的待办">当前角色没有可读取的待办队列。</ContextNote></section>;

  const actionable = tasks.filter(isPrimaryTask);
  const unknown = tasks.filter(isUnknownTask);
  const empty = tasks.filter((task) => task.status === 'empty');
  const salesPeriods = [...new Set(actionable.filter((task) => task.scope.dateBasis === 'settlement_month').map((task) => task.scope.period))];
  const otherScopes = actionable.some((task) => task.scope.dateBasis !== 'settlement_month');
  const scopeSummary = salesPeriods.length ? `销售待办：${salesPeriods.some((period) => !period) ? '全部结算月' : salesPeriods.join('、')}${otherScopes ? '；其他待办按当前状态' : ''}。` : '';
  const shown = expanded ? actionable : actionable.slice(0, 3);
  const canExpandOnMobile = actionable.length > 1;

  function navigate(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
    if (!onNavigate || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(href);
  }

  if (shown.length === 0) {
    return (
      <section aria-labelledby={headingId} className={['bc-workbench-tasks', className].filter(Boolean).join(' ')}>
        <div className="bc-workbench-tasks__heading"><div><h2 id={headingId}>待办</h2></div></div>
        {unknown.length ? <ContextNote title="部分待办来源不可用" tone="caution">{unknown.map((task) => `${taskGroup(task)}：${task.reason}`).join('；')}</ContextNote> : null}
        <ContextNote title={unknown.length ? '待办尚未全部确认' : '当前没有待办'}>{empty.length ? `已确认的 ${empty.length} 个队列当前无待办。` : '可访问来源暂未返回可确认结果。'}</ContextNote>
      </section>
    );
  }

  return (
    <section aria-labelledby={headingId} className={['bc-workbench-tasks', className].filter(Boolean).join(' ')} data-expanded={expanded || undefined}>
      <div className="bc-workbench-tasks__heading">
        <div>
          <h2 id={headingId}>待办</h2>
          <p>{actionable.length} 个队列需要处理。{scopeSummary}</p>
        </div>
        {canExpandOnMobile ? <Button aria-controls={`${headingId}-list`} aria-expanded={expanded} className={actionable.length > 3 ? undefined : 'bc-workbench-tasks__expand-mobile'} onClick={() => setExpanded((value) => !value)} variant="ghost">{expanded ? '收起待办队列' : `展开全部 ${actionable.length} 个待办队列`}</Button> : null}
      </div>
      {unknown.length ? <ContextNote title="部分待办来源不可用" tone="caution">{unknown.map((task) => `${taskGroup(task)}：${task.reason}`).join('；')}</ContextNote> : null}
      <ul className="bc-workbench-tasks__list" id={`${headingId}-list`}>
        {shown.map((task) => (
          <li className={`bc-workbench-tasks__item bc-workbench-tasks__item--${task.status}`} data-workbench-task-item key={task.kind}>
            <div className="bc-workbench-tasks__item-copy">
              <strong className="bc-workbench-tasks__item-title">{task.title}</strong>
              <p>{task.reason}</p>
            </div>
            <div className="bc-workbench-tasks__item-actions">
              <strong>{task.count}<small>{unitLabel(task.unit)}</small></strong>
              <a aria-label={`去处理 ${task.title}，${task.count} ${unitLabel(task.unit)}`} className="bc-workbench-tasks__item-action" href={task.deepLink} onClick={(event) => navigate(event, task.deepLink)}>去处理</a>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
