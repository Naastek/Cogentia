import type { MoneyTextProps } from './types';

function currencySymbol(currency: 'CNY' | 'USD') {
  return currency === 'USD' ? '$' : '¥';
}

function abbreviateValue(value: number) {
  const abs = Math.abs(value);
  if (abs >= 100_000_000) {
    return `${(value / 100_000_000).toFixed(2)}亿`;
  }
  if (abs >= 10_000) {
    return `${(value / 10_000).toFixed(2)}万`;
  }
  return null;
}

export function MoneyText({
  value,
  currency = 'CNY',
  precision = 2,
  maximumFractionDigits,
  signed = false,
  colored = false,
  sensitive = false,
  abbreviate = false
}: MoneyTextProps) {
  if (sensitive) {
    return <span className="ds-value ds-value--muted">{currencySymbol(currency)}••••</span>;
  }

  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className="ds-value ds-value--empty">—</span>;
  }

  const abbreviated = abbreviate ? abbreviateValue(value) : null;
  const formatted = abbreviated
    ? `${value < 0 ? '-' : ''}${currencySymbol(currency)}${abbreviated.replace('-', '')}`
    : new Intl.NumberFormat('zh-CN', {
        style: 'currency',
        currency,
        minimumFractionDigits: maximumFractionDigits === undefined ? precision : 0,
        maximumFractionDigits: maximumFractionDigits ?? precision
      }).format(value);

  const tone = colored && value > 0 ? ' ds-value--positive' : value < 0 ? ' ds-value--negative' : '';
  return <span className={`ds-value${tone}`}>{signed && value > 0 ? '+' : ''}{formatted}</span>;
}
