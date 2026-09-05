import { useEffect, useId, useState } from 'react';
import { Button, ContextNote, ErrorState, LoadingState, StatusBadge } from '@ds';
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

function sourcePeriod(task: WorkbenchTask) {
  if (task.scope.dateBasis === 'settlement_month') return task.scope.period ? `结算月 ${task.scope.period}` : '全部结算月';
  if (task.scope.dateBasis === 'content_identity_status') return '全部未归档内容视频';
  if (task.scope.dateBasis === 'goods_correction_status') return '全部未归档货品 · 当前校正状态';
  return task.scope.period ? `快照截止 ${task.scope.period}` : '尚无可用快照截止日';
}

function taskStatus(task: WorkbenchTask) {
  if (task.status === 'error') return { label: '来源错误', status: 'danger' as const };
  if (task.status === 'unavailable') return { label: '暂不可用', status: 'disabled' as const };
  if (task.status === 'empty') return { label: '当前无待办', status: 'disabled' as const };
  return { label: '待处理', status: 'warning' as const };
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
        <div className="bc-workbench-tasks__heading"><div><h2 id={headingId}>待办</h2><p>当前已检查 {empty.length} 个可访问队列。</p></div></div>
        {unknown.length ? <ContextNote title="部分待办来源不可用" tone="caution">{unknown.map((task) => `${taskGroup(task)}：${task.reason}`).join('；')}</ContextNote> : null}
        <ContextNote>当前授权范围内没有需要处理的记录；{empty.length} 个队列当前无待办。</ContextNote>
      </section>
    );
  }

  return (
    <section aria-labelledby={headingId} className={['bc-workbench-tasks', className].filter(Boolean).join(' ')} data-expanded={expanded || undefined}>
      <div className="bc-workbench-tasks__heading">
        <div>
          <h2 id={headingId}>待办</h2>
          <p>{actionable.length ? `${actionable.length} 个队列需要处理` : '没有可立即处理的队列'}{empty.length ? `；${empty.length} 个队列当前无待办` : ''}。</p>
        </div>
        {canExpandOnMobile ? <Button aria-controls={`${headingId}-list`} aria-expanded={expanded} className={actionable.length > 3 ? undefined : 'bc-workbench-tasks__expand-mobile'} onClick={() => setExpanded((value) => !value)} variant="ghost">{expanded ? '收起待办队列' : `展开全部 ${actionable.length} 个待办队列`}</Button> : null}
      </div>
      {unknown.length ? <ContextNote title="部分待办来源不可用" tone="caution">{unknown.map((task) => `${taskGroup(task)}：${task.reason}`).join('；')}</ContextNote> : null}
      <ul className="bc-workbench-tasks__list" id={`${headingId}-list`}>
        {shown.map((task) => (
          <li className={`bc-workbench-tasks__item bc-workbench-tasks__item--${task.status}`} data-workbench-task-item key={task.kind}>
            <div className="bc-workbench-tasks__item-copy">
              <span className="bc-workbench-tasks__item-group">{taskGroup(task)}</span>
              <div className="bc-workbench-tasks__item-title"><strong>{task.title}</strong><StatusBadge {...taskStatus(task)} size="sm" /></div>
              <p>{task.reason}</p>
              <span>{sourcePeriod(task)}</span>
            </div>
            <div className="bc-workbench-tasks__item-action">
              <strong>{task.count}<small>{unitLabel(task.unit)}</small></strong>
              <a aria-label={`处理 ${task.title}，${task.count} ${unitLabel(task.unit)}`} href={task.deepLink} onClick={(event) => navigate(event, task.deepLink)}>处理</a>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
