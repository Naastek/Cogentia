import type { ProgressProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

function clamp(value: number, max: number) {
  return Math.min(Math.max(value, 0), max);
}

export function Progress({ ariaLabel, className, label, max = 100, value }: ProgressProps) {
  const normalizedMax = max > 0 ? max : 100;
  const determinate = typeof value === 'number' && Number.isFinite(value);
  const normalizedValue = determinate ? clamp(value, normalizedMax) : undefined;
  const percentage = normalizedValue === undefined ? undefined : (normalizedValue / normalizedMax) * 100;
  const accessibleLabel = ariaLabel ?? (typeof label === 'string' ? label : '加载进度');

  return (
    <div className={classNames('ds-progress-group', className)}>
      {label ? <div className="ds-progress__label">{label}</div> : null}
      <div
        aria-label={accessibleLabel}
        aria-valuemax={normalizedMax}
        aria-valuemin={0}
        aria-valuenow={normalizedValue}
        aria-valuetext={determinate ? `${Math.round(percentage ?? 0)}%` : '加载中'}
        className={classNames('ds-progress', !determinate && 'ds-progress--indeterminate')}
        role="progressbar"
      >
        {determinate ? <div className="ds-progress__bar ds-progress__bar--determinate" style={{ width: `${percentage}%` }} /> : null}
      </div>
    </div>
  );
}
