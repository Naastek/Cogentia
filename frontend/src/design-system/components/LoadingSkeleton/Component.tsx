import type { LoadingSkeletonProps } from './types';

export function LoadingSkeleton({ variant, rows = 6 }: LoadingSkeletonProps) {
  const height = variant === 'kpi' ? '86px' : variant === 'chart' ? '240px' : variant === 'detail' ? '56px' : '32px';
  return (
    <div className="ds-skeleton-list" data-variant={variant}>
      {Array.from({ length: rows }, (_, index) => (
        <div aria-hidden className="ds-skeleton" key={index} style={{ height }} />
      ))}
    </div>
  );
}
