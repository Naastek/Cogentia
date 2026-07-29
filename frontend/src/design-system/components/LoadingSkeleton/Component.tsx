import type { LoadingSkeletonProps } from './types';

export function LoadingSkeleton({ variant, rows = 6, label = '正在加载内容', announce = true }: LoadingSkeletonProps) {
  const height = variant === 'kpi' ? '86px' : variant === 'chart' ? '240px' : variant === 'detail' ? '56px' : '32px';
  return (
    <div
      aria-busy={announce ? 'true' : undefined}
      aria-label={announce ? label : undefined}
      className="ds-skeleton-list"
      data-variant={variant}
      role={announce ? 'status' : undefined}
    >
      {Array.from({ length: rows }, (_, index) => (
        <div aria-hidden className="ds-skeleton" key={index} style={{ height }} />
      ))}
    </div>
  );
}
