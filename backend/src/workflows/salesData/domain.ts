export type MoneyCents = number;

function invalidNumber(label: string): never {
  throw new Error(`${label}必须是有效数字`);
}

export function moneyCents(value: unknown, label: string): MoneyCents {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed)) {
    if (Number.isFinite(parsed)) {
      throw new Error(`${label}必须是整数分`);
    }
    invalidNumber(label);
  }
  return parsed;
}

export function moneyFromDecimal(value: unknown, label: string): MoneyCents {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) {
    invalidNumber(label);
  }
  const decimals = match[3] ?? '';
  if (decimals.length > 2) {
    throw new Error(`${label}最多保留两位小数`);
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const cents = sign * (BigInt(match[2]) * 100n + BigInt(decimals.padEnd(2, '0') || '0'));
  const result = Number(cents);
  if (!Number.isSafeInteger(result)) {
    throw new Error(`${label}超出安全金额范围`);
  }
  return result;
}

export function nonNegativeMoneyFromDecimal(value: unknown, label: string): { cents: MoneyCents; sourceDecimal: string } {
  const sourceDecimal = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(sourceDecimal);
  if (!match) {
    invalidNumber(label);
  }
  const whole = match[2];
  const decimals = match[3] ?? '';
  if (match[1] === '-' && /[1-9]/.test(`${whole}${decimals}`)) {
    throw new Error(`${label}不能为负数`);
  }
  const fractionalCents = BigInt(decimals.slice(0, 2).padEnd(2, '0') || '0');
  const cents = BigInt(whole) * 100n + fractionalCents + (decimals[2] !== undefined && decimals[2] >= '5' ? 1n : 0n);
  const result = Number(cents);
  if (!Number.isSafeInteger(result)) {
    throw new Error(`${label}超出安全金额范围`);
  }
  return { cents: result, sourceDecimal };
}

export function decimalFromMoney(cents: MoneyCents): number {
  return moneyCents(cents, '金额') / 100;
}

export function assertNonNegativeQuantity(value: unknown, label: string): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) {
    invalidNumber(label);
  }
  if (parsed < 0) {
    throw new Error(`${label}不能为负数`);
  }
  return parsed;
}
