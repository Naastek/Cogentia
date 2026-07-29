import { MoneyText, PercentText, QuantityText } from '../../primitives';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { LoadingState } from '../LoadingState';
import type { ChangeDiffPanelProps } from './types';

function displayValue(value: number | string | null, type: ChangeDiffPanelProps['valueType']) {
  if (type === 'money') {
    return <MoneyText value={typeof value === 'number' ? value : null} colored />;
  }
  if (type === 'percent') {
    return <PercentText value={typeof value === 'number' ? value : null} />;
  }
  if (type === 'quantity') {
    return <QuantityText value={typeof value === 'number' ? value : null} />;
  }
  return value ?? '—';
}

export function ChangeDiffPanel({ rows, valueType = 'text', onlyChanged = false, loading, error }: ChangeDiffPanelProps) {
  if (loading) {
    return <LoadingState label="正在加载变更对比" skeleton={{ rows: 5, variant: 'detail' }} />;
  }
  if (error) {
    return <ErrorState description={error.message} />;
  }
  const filtered = onlyChanged ? rows.filter((row) => row.before !== row.after) : rows;
  if (filtered.length === 0) {
    return <EmptyState title="无变化" />;
  }

  return (
    <div className="ds-diff-grid">
      <div className="ds-diff-row">
        <strong>字段</strong>
        <strong>原始值</strong>
        <strong>新值</strong>
        <strong>差异</strong>
        <strong>原因</strong>
      </div>
      {filtered.map((row) => {
        const changed = row.before !== row.after;
        return (
          <div className={`ds-diff-row${changed ? ' ds-diff-row--changed' : ''}`} key={row.field}>
            <span>{row.field}</span>
            <span>{displayValue(row.before, valueType)}</span>
            <span>{displayValue(row.after, valueType)}</span>
            <span>{changed ? '已变更' : '无变化'}</span>
            <span>{row.reason ?? '—'}</span>
          </div>
        );
      })}
    </div>
  );
}
