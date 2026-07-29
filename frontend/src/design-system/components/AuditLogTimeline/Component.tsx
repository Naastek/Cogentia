import { DateText } from '../../primitives';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { LoadingState } from '../LoadingState';
import type { AuditLogTimelineProps } from './types';

const auditSourceLabels: Record<NonNullable<AuditLogTimelineProps['entries'][number]['source']>, string> = {
  page: '页面',
  api: '接口',
  import: '导入'
};

export function AuditLogTimeline({ entries, loading, error, hasMore = false, onLoadMore }: AuditLogTimelineProps) {
  if (loading) {
    return <LoadingState label="正在加载审计记录" skeleton={{ rows: 5, variant: 'detail' }} />;
  }
  if (error) {
    return <ErrorState description={error.message} />;
  }
  if (entries.length === 0) {
    return <EmptyState title="暂无操作日志" />;
  }

  return (
    <div className="ds-audit-timeline">
      {entries.map((entry) => (
        <section className="ds-audit-timeline__entry" key={entry.id}>
          <div className="ds-field">
            <strong>{entry.action}</strong>
            <DateText value={entry.at} format="relative" />
          </div>
          <div>
            {entry.operator}
            {entry.role ? ` · ${entry.role}` : ''} {entry.target ? `· ${entry.target}` : ''}
          </div>
          {entry.source ? <span className="ds-chip">{auditSourceLabels[entry.source]}</span> : null}
        </section>
      ))}
      {hasMore && onLoadMore ? (
        <button className="ds-button" onClick={onLoadMore} type="button">
          加载更多
        </button>
      ) : null}
    </div>
  );
}
