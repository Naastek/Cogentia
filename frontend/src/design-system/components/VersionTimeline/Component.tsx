import { DateText, StatusBadge } from '../../primitives';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { LoadingState } from '../LoadingState';
import { NoPermissionState } from '../NoPermissionState';
import type { VersionNode, VersionTimelineProps } from './types';

function orderVersions(versions: VersionNode[], currentId: string) {
  return [...versions].sort((a, b) => {
    if (a.id === currentId) {
      return -1;
    }
    if (b.id === currentId) {
      return 1;
    }
    return b.effectiveFrom.localeCompare(a.effectiveFrom);
  });
}

export function VersionTimeline({ versions, currentId, loading, error, noPermission, comparable, onSelect, onCompare }: VersionTimelineProps) {
  if (loading) {
    return <LoadingState label="正在加载版本时间线" skeleton={{ rows: 4, variant: 'detail' }} />;
  }
  if (error) {
    return <ErrorState description={error.message} />;
  }
  if (noPermission) {
    return <NoPermissionState />;
  }
  if (versions.length === 0) {
    return <EmptyState title="暂无版本" />;
  }

  const ordered = orderVersions(versions, currentId);
  return (
    <div className="ds-timeline">
      {ordered.map((version, index) => (
        <section className={`ds-timeline__node${version.id === currentId ? ' ds-timeline__node--current' : ''}`} key={version.id}>
          <div className="ds-field">
            <button className="ds-button ds-button--ghost" onClick={() => onSelect?.(version)} type="button">
              <strong>{version.versionNo}</strong>
            </button>
            <StatusBadge status={version.status} size="sm" />
          </div>
          <DateText range={[version.effectiveFrom, version.effectiveTo]} />
          {version.changeReason ? <div>{version.changeReason}</div> : null}
          <div className="ds-value ds-value--muted">
            {version.createdBy ?? '未记录'} {version.createdAt ? <DateText value={version.createdAt} format="datetime" /> : null}
          </div>
          {comparable && index > 0 ? (
            <button className="ds-button" onClick={() => onCompare?.(ordered[index - 1], version)} type="button">
              对比上一版
            </button>
          ) : null}
        </section>
      ))}
    </div>
  );
}
