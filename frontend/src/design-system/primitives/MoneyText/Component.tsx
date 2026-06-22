import type { MoneyTextProps } from './types';

function currencySymbol(currency: 'CNY' | 'USD') {
  return currency === 'USD' ? '$' : '¥';
}

function abbreviateValue(value: number) {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 10_000) {
    return `${(value / 10_000).toFixed(1)}万`;
  }
  return null;
}

export function MoneyText({
  value,
  currency = 'CNY',
  precision = 2,
  colored = false,
  sensitive = false,
  abbreviate = false
}: MoneyTextProps) {
  if (sensitive) {
    return <span className="ds-value ds-value--muted">{currencySymbol(currency)}••••</span>;
  }

  if (value === null || value === undefined || Number.isNaN(value)) {
    return <span className="ds-value ds-value--empty">—</span>;
  }

  const abbreviated = abbreviate ? abbreviateValue(value) : null;
  const formatted = abbreviated
    ? `${value < 0 ? '-' : ''}${currencySymbol(currency)}${abbreviated.replace('-', '')}`
    : new Intl.NumberFormat('zh-CN', {
        style: 'currency',
        currency,
        minimumFractionDigits: precision,
        maximumFractionDigits: precision
      }).format(value);

  const tone = colored && value > 0 ? ' ds-value--positive' : value < 0 ? ' ds-value--negative' : '';
  return <span className={`ds-value${tone}`}>{formatted}</span>;
}
