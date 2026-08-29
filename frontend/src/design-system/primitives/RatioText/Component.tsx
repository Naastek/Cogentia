import type { RatioTextProps } from './types';

export function RatioText({ value, precision = 2, sensitive = false }: RatioTextProps) {
  if (sensitive) return <span className="ds-value ds-value--muted">••••</span>;
  if (value === null || value === undefined || Number.isNaN(value)) return <span className="ds-value ds-value--empty">—</span>;
  return <span className="ds-value">{`${value.toFixed(precision)}×`}</span>;
}
