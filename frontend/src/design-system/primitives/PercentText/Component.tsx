import type { PercentTextProps } from './types';

function resolveDirection(value: number, direction?: PercentTextProps['direction']) {
  if (direction) {
    return direction;
  }
  if (value > 0) {
    return 'up';
  }
  if (value < 0) {
    return 'down';
  }
  return 'flat';
}

export function PercentText({ value, precision = 1, kind = 'ratio', direction, sensitive = false }: PercentTextProps) {
  if (sensitive) {
    return <span className="ds-value ds-value--muted">••••</span>;
  }

  if (value === null || value === undefined || Number.isNaN(value)) {
    return <span className="ds-value ds-value--empty">—</span>;
  }

  if (kind === 'trend') {
    const resolved = resolveDirection(value, direction);
    const arrow = resolved === 'up' ? '↑' : resolved === 'down' ? '↓' : '→';
    const className = `ds-value ds-value--trend-${resolved}`;
    return <span className={className}>{`${arrow}${Math.abs(value).toFixed(precision)}%`}</span>;
  }

  return <span className="ds-value ds-value--trend-flat">{`${value.toFixed(precision)}%`}</span>;
}
