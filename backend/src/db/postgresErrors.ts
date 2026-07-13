interface PostgresErrorLike {
  code?: unknown;
  constraint?: unknown;
}

export function isUniqueViolation(error: unknown, constraints: readonly string[] = []) {
  if (!error || typeof error !== 'object') return false;
  const postgresError = error as PostgresErrorLike;
  if (postgresError.code !== '23505') return false;
  if (constraints.length === 0) return true;
  return typeof postgresError.constraint === 'string' && constraints.includes(postgresError.constraint);
}

export class SettlementMonthLockedError extends Error {
  readonly settlementMonth: string;

  constructor(settlementMonth: string) {
    super('SETTLEMENT_MONTH_LOCKED');
    this.name = 'SettlementMonthLockedError';
    this.settlementMonth = settlementMonth;
  }
}
