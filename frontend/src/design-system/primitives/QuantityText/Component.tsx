import type { QuantityTextProps } from './types';

export function QuantityText({ value, unit, signed = false, maximumFractionDigits, warn = false, sensitive = false }: QuantityTextProps) {
  if (sensitive) {
    return <span className="ds-value ds-value--muted">••••</span>;
  }

  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className="ds-value ds-value--empty">—</span>;
  }

  const prefix = signed && value > 0 ? '+' : '';
  const text = `${prefix}${new Intl.NumberFormat('zh-CN', { maximumFractionDigits }).format(value)}${unit ? ` ${unit}` : ''}`;
  return <span className={`ds-value${warn ? ' ds-value--warning' : ''}`}>{text}</span>;
}
