import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BoundedTtlMap, TokenRevocations } from '../src/auth/boundedTtlMap.js';
import { LoginAttemptLimiter } from '../src/auth/loginAttemptLimiter.js';
import { hashPasswordAsync, verifyPassword, verifyPasswordAsync } from '../src/auth/password.js';
import { canViewSensitiveField, classifySensitiveField, normalizeSensitiveFieldKey, publicSensitiveFieldExceptions } from '../src/security/sensitiveFields.js';

// Independent detector: missing production categories must fail the schema contract.
const sensitiveColumnPattern = /cost|price|profit|commission|amount|salary|wage|expense|fee|royalty|secret|token|hash|key|credential|bank|tax/i;
function columnNames(sql: string) {
  const names: string[] = [];
  // Read declarations rather than a SQL type allowlist, so quoted names and future
  // enum/custom types cannot bypass the guard. Ignore commas within type/constraint expressions.
  for (const match of sql.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[\w."]+\s*\(/gi)) {
    let depth = 1;
    let quote = '';
    let start = match.index! + match[0].length;
    for (let index = start; index < sql.length && depth; index++) {
      const char = sql[index];
      if (quote) {
        if (char === quote && sql[index + 1] === quote) index++;
        else if (char === quote) quote = '';
        continue;
      }
      if (char === "'" || char === '"') { quote = char; continue; }
      if (char === '(') depth++;
      if (char === ')') depth--;
      if ((char === ',' && depth === 1) || depth === 0) {
        const declaration = sql.slice(start, index).trim();
        const column = /^(?:"([^"]+)"|([a-z_][a-z0-9_]*))\s+/i.exec(declaration);
        if (column && !/^(?:CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|EXCLUDE)\b/i.test(declaration)) names.push(column[1] ?? column[2]);
        start = index + 1;
      }
    }
  }
  for (const match of sql.matchAll(/\bADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([^"]+)"|([a-z_][a-z0-9_]*))/gi)) names.push(match[1] ?? match[2]);
  return names;
}

function uncoveredColumns(sql: string) {
  return columnNames(sql).filter(key => sensitiveColumnPattern.test(key)
    && !classifySensitiveField(key) && !publicSensitiveFieldExceptions[normalizeSensitiveFieldKey(key)]);
}

describe('sensitive field contract', () => {
  it('classifies migration columns or documents an exact public exemption', () => {
    const migration = readFileSync(new URL('../src/db/migrate.ts', import.meta.url), 'utf8');
    expect(columnNames(migration).length).toBeGreaterThan(100);
    expect(uncoveredColumns(migration)).toEqual([]);
    expect(uncoveredColumns('ALTER TABLE products ADD COLUMN mystery_key_component TEXT')).toEqual(['mystery_key_component']);
    expect(uncoveredColumns('CREATE TABLE sample (id UUID, "mystery_key_component" custom_type, PRIMARY KEY(id))')).toEqual(['mystery_key_component']);
    expect(columnNames('CREATE TABLE sample (id TEXT, new_cost NUMERIC(12,2), new_token TEXT); ALTER TABLE sample ADD COLUMN IF NOT EXISTS tax_id TEXT')).toEqual(['id', 'new_cost', 'new_token', 'tax_id']);
  });
  it('classifies new fields and never exposes credentials even to administrators', () => {
    for (const key of ['futureLandedCost', 'future_price', 'newCommission', 'newAmount', 'baseSalary', 'bankAccount', 'taxId']) {
      expect(classifySensitiveField(key)).toBeDefined();
      expect(canViewSensitiveField(key, () => false)).toBe(false);
      expect(canViewSensitiveField(key, () => true)).toBe(true);
    }
    for (const key of ['password', 'PASSWORD_HASH', 'refreshTokenValue', 'secretEnvelope', 'apiKey', 'credential', 'key_preview']) expect(canViewSensitiveField(key, () => true)).toBe(false);
    for (const key of ['productName', 'id', 'order_key']) expect(canViewSensitiveField(key, () => false)).toBe(true);
    expect(canViewSensitiveField('futureLandedCost', p => p === 'quote.field.view')).toBe(false);
    expect(canViewSensitiveField('futureLandedCost', p => p === 'product.field.view')).toBe(true);
  });
});

describe('asynchronous passwords', () => {
  it('preserves hashes and fails closed for invalid passwords and malformed hashes', async () => {
    const hash = await hashPasswordAsync('Test-only-password!');
    expect(verifyPassword('Test-only-password!', hash)).toBe(true);
    expect(await verifyPasswordAsync('Test-only-password!', hash)).toBe(true);
    expect(await verifyPasswordAsync('wrong', hash)).toBe(false);
    for (const malformed of [undefined, null, '', 'broken', 'scrypt$1$salt$key', 'scrypt$1048577$salt$key', 'scrypt$NaN$salt$key', `scrypt$32769$salt$${'a'.repeat(86)}`, 'scrypt$16384$salt$bad']) await expect(verifyPasswordAsync('password', malformed)).resolves.toBe(false);
  });
  it('yields to the event loop while verifying', async () => {
    const hash = await hashPasswordAsync('Test-only-password!');
    let finished = false;
    const verifying = verifyPasswordAsync('Test-only-password!', hash).then(value => { finished = true; return value; });
    expect(finished).toBe(false);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(finished).toBe(false);
    expect(await verifying).toBe(true);
  });
});

describe('bounded security state', () => {
  it('rejects overflow without evicting live state and prunes TTL entries', () => {
    let now = 0;
    const map = new BoundedTtlMap<string, number>(10, 100, () => now);
    for (let i = 0; i < 100; i++) map.set(String(i), i);
    expect(map.size).toBe(10);
    expect(map.get('0')).toBe(0);
    expect(map.set('new', 1)).toBe(false);
    now = 100;
    map.prune();
    expect(map.size).toBe(0);
    expect(map.set('new', 1)).toBe(true);
  });
  it('preserves account and IP limits and does not expire pending work', () => {
    let now = 0;
    const limiter = new LoginAttemptLimiter(5, 100, 20, () => now, 5);
    const active = Array.from({ length: 5 }, (_, i) => limiter.reserve('same', `ip-${i}`)!);
    expect(active.every(Boolean)).toBe(true);
    now = 1000;
    expect(limiter.reserve('same', 'other')).toBeUndefined();
    active.forEach(item => item.complete(true));
    expect(limiter.reserve('same', 'other')).toBeUndefined();
    now += 101;
    const next = limiter.reserve('same', 'other');
    expect(next).toBeDefined();
    next!.complete(false);
    for (let i = 0; i < 5; i++) limiter.reserve(`account-${i}`, 'shared-ip')!.complete(true);
    expect(limiter.reserve('new-account', 'shared-ip')).toBeUndefined();
    expect(limiter.inFlightLoginAttempts.size).toBe(0);
  });
  it('bounds failure and pending maps during key floods', () => {
    const limiter = new LoginAttemptLimiter(5, 100, 10, () => 0);
    for (let i = 0; i < 100; i++) limiter.reserve(`account-${i}`, `ip-${i}`)?.complete(true);
    expect(limiter.failedLoginAttempts.size).toBeLessThanOrEqual(10);
    expect(limiter.reserve('untracked-account', 'untracked-ip')).toBeUndefined();
    const pending = new LoginAttemptLimiter(5, 100, 10, () => 0);
    for (let i = 0; i < 100; i++) pending.reserve(`account-${i}`, `ip-${i}`);
    expect(pending.inFlightLoginAttempts.size).toBe(10);
    expect(pending.reserve('untracked-account', 'untracked-ip')).toBeUndefined();
  });
  it('retains revocations, fails closed on overflow and prunes expired tokens', () => {
    let now = 0;
    const revoked = new TokenRevocations(2, () => now);
    revoked.revoke('a', 100);
    revoked.revoke('b', 200);
    revoked.revoke('c', 150);
    expect(revoked.size).toBe(2);
    for (const token of ['a', 'b', 'c', 'other']) expect(revoked.has(token)).toBe(true);
    now = 150;
    revoked.prune();
    expect(revoked.has('c')).toBe(false);
    expect(revoked.has('b')).toBe(true);
    expect(revoked.size).toBe(1);
    now = 200;
    revoked.prune();
    expect(revoked.size).toBe(0);
    expect(revoked.has('b')).toBe(false);
  });
});
