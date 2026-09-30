import type { MoneyTextProps } from './types';

/** Format decimal API amounts without passing their cents through floating point. */
export function formatMoneyAmount(value: number | string, {
  currency = 'CNY', precision = 2, maximumFractionDigits
}: Pick<MoneyTextProps, 'currency' | 'precision' | 'maximumFractionDigits'> = {}) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? new Intl.NumberFormat('zh-CN', {
      style: 'currency', currency,
      minimumFractionDigits: maximumFractionDigits === undefined ? precision : 0,
      maximumFractionDigits: maximumFractionDigits ?? precision
    }).format(value) : '—';
  }
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim().replace(/,/g, ''));
  if (!match) return '—';
  const digits = maximumFractionDigits ?? precision;
  const fraction = match[3] ?? '';
  const sourceScale = 10n ** BigInt(fraction.length);
  const targetScale = 10n ** BigInt(digits);
  const source = BigInt(`${match[2]}${fraction}`);
  const rounded = (source * targetScale * 2n + sourceScale) / (sourceScale * 2n);
  const whole = new Intl.NumberFormat('zh-CN').format(rounded / targetScale);
  const decimal = (rounded % targetScale).toString().padStart(digits, '0');
  const tail = maximumFractionDigits === undefined ? decimal : decimal.replace(/0+$/, '');
  return `${match[1] === '-' ? '-' : ''}${(currency === 'USD' ? '$' : '¥')}${whole}${digits > 0 && tail ? `.${tail}` : ''}`;
}
