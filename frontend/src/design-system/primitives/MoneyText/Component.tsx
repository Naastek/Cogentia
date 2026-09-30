import type { MoneyTextProps } from './types';
import { formatMoneyAmount } from './format';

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

  if (value === null || value === undefined || !Number.isFinite(typeof value === 'string' ? Number(value.replace(/,/g, '')) : value)) {
    return <span className="ds-value ds-value--empty">—</span>;
  }

  const numericValue = typeof value === 'string' ? Number(value.replace(/,/g, '')) : value;
  const abbreviated = abbreviate ? abbreviateValue(numericValue) : null;
  const exact = formatMoneyAmount(value, { currency, precision, maximumFractionDigits });
  if (exact === '—') return <span className="ds-value ds-value--empty">—</span>;
  const formatted = abbreviated
    ? `${numericValue < 0 ? '-' : ''}${currencySymbol(currency)}${abbreviated.replace('-', '')}`
    : exact;

  const tone = colored && numericValue > 0 ? ' ds-value--positive' : numericValue < 0 ? ' ds-value--negative' : '';
  return <span className={`ds-value${tone}`}>{signed && numericValue > 0 ? '+' : ''}{formatted}</span>;
}
