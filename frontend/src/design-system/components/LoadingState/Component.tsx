import { LoadingSkeleton } from '../LoadingSkeleton';
import { Progress } from '../Progress';
import type { LoadingStateProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function LoadingState({
  className,
  description,
  label = '正在加载',
  progress,
  progressLabel,
  progressMax,
  skeleton = false
}: LoadingStateProps) {
  const hasProgress = progress !== undefined || progressLabel !== undefined;
  const statusLabel = typeof label === 'string' ? label : '正在加载';

  return (
    <section aria-busy="true" aria-label={statusLabel} className={classNames('ds-loading-state', className)}>
      <div aria-live="polite" className="ds-loading-state__status" role="status">
        <div className="ds-loading-state__label">{label}</div>
        {description ? <div className="ds-loading-state__description">{description}</div> : null}
      </div>
      {hasProgress ? <Progress ariaLabel={statusLabel} label={progressLabel} max={progressMax} value={progress} /> : null}
      {skeleton ? <LoadingSkeleton {...skeleton} announce={false} /> : null}
    </section>
  );
}
