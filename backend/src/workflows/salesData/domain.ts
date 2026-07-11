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
