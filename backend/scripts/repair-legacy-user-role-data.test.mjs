import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runLegacyDataRepair, validateApplyTarget } from './repair-legacy-data.mjs';

function legacyCounts(overrides = {}) {
  return {
    legacyLoginEmails: 0,
    retailDirectorUsers: 0,
    missingShopHistory: 0,
    ...overrides
  };
}

function fakeClient(counts) {
  const statements = [];
  let countIndex = 0;
  return {
    statements,
    async query(text, values = []) {
      statements.push({ text, values });
      if (text.includes('AS legacy_login_emails')) {
        return { rows: [counts[countIndex++] ?? counts.at(-1)], rowCount: 1 };
      }
      if (text.startsWith('UPDATE') || text.startsWith('DELETE')) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  };
}

describe('legacy user/role maintenance boundary', () => {
  it('defaults to a rollback-only dry run with before and after counts', async () => {
    const before = legacyCounts({ legacyLoginEmails: 2 });
    const client = fakeClient([before]);

    const result = await runLegacyDataRepair(client, { apply: false });

    expect(result).toEqual({ mode: 'dry-run', status: 'pending', before, after: before });
    const sql = client.statements.map(({ text }) => text.trim());
    expect(sql).toContain('BEGIN');
    expect(sql.at(-1)).toBe('ROLLBACK');
    expect(sql.some((text) => /^(UPDATE|DELETE|INSERT)\b/.test(text))).toBe(false);
  });

  it('applies in one transaction, reports actual before/after counts, and audits without connection or backup details', async () => {
    const before = legacyCounts({
      legacyLoginEmails: 2,
      retailDirectorUsers: 1,
      missingShopHistory: 3
    });
    const after = legacyCounts();
    const client = fakeClient([before, after]);

    const result = await runLegacyDataRepair(client, { apply: true });

    expect(result).toEqual({ mode: 'apply', status: 'applied', before, after });
    const sql = client.statements.map(({ text }) => text.trim());
    expect(sql[0]).toBe('BEGIN');
    expect(sql.at(-1)).toBe('COMMIT');
    expect(sql.some((text) => /^(DELETE|DROP)\b/.test(text))).toBe(false);
    expect(sql.some((text) => text.includes('replace(data_json::text'))).toBe(false);
    expect(sql.some((text) => text.includes('INSERT INTO warehouse_shop_field_history'))).toBe(true);
    expect(sql.some((text) => text.includes('DISTINCT ON (id)') && text.includes('source_priority'))).toBe(true);
    const audit = client.statements.find(({ text }) => text.includes('INSERT INTO audit_logs'));
    expect(audit).toBeDefined();
    expect(JSON.stringify(audit?.values)).not.toMatch(/DATABASE_URL|PGPASSWORD|VERIFIED_POSTGRES_BACKUP|backup/i);
  });

  it('is a no-op on an already repaired database', async () => {
    const current = legacyCounts();
    const client = fakeClient([current]);

    const result = await runLegacyDataRepair(client, { apply: true });

    expect(result).toEqual({ mode: 'apply', status: 'already-current', before: current, after: current });
    const sql = client.statements.map(({ text }) => text.trim());
    expect(sql.at(-1)).toBe('ROLLBACK');
    expect(sql.some((text) => /^(UPDATE|DELETE|INSERT)\b/.test(text))).toBe(false);
  });

  it('requires the exact apply confirmation and a verified backup before opening PostgreSQL', () => {
    const script = fileURLToPath(new URL('./repair-legacy-data.mjs', import.meta.url));
    const baseEnv = { ...process.env, DATABASE_URL: 'postgresql://unused.invalid/cogentia' };
    const missingConfirmation = spawnSync(process.execPath, [script, '--apply'], {
      encoding: 'utf8', env: baseEnv
    });
    expect(missingConfirmation.status).toBe(2);
    expect(missingConfirmation.stderr).toContain('CONFIRM_LEGACY_DATA_REPAIR=YES_REPAIR_LEGACY_DATA');

    const missingBackup = spawnSync(process.execPath, [script, '--apply'], {
      encoding: 'utf8',
      env: {
        ...baseEnv,
        CONFIRM_LEGACY_DATA_REPAIR: 'YES_REPAIR_LEGACY_DATA',
        LEGACY_DATA_REPAIR_TARGET: 'cogentia-local'
      }
    });
    expect(missingBackup.status).toBe(2);
    expect(missingBackup.stderr).toContain('VERIFIED_POSTGRES_BACKUP');
  });

  it('rejects apply through an arbitrary DATABASE_URL even when target labels are forged', () => {
    const keys = ['DATABASE_URL', 'LEGACY_DATA_REPAIR_TARGET', 'COGENTIA_DEPLOYMENT_ID', 'COMPOSE_PROJECT_NAME', 'PGHOST', 'PGUSER', 'PGDATABASE'];
    const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    Object.assign(process.env, {
      DATABASE_URL: 'postgresql://arbitrary.invalid/cogentia',
      LEGACY_DATA_REPAIR_TARGET: 'cogentia-local',
      COGENTIA_DEPLOYMENT_ID: 'cogentia',
      COMPOSE_PROJECT_NAME: 'cogentia-local',
      PGHOST: 'postgres',
      PGUSER: 'cogentia',
      PGDATABASE: 'cogentia'
    });
    try {
      expect(() => validateApplyTarget()).toThrow(/refuses DATABASE_URL/);
    } finally {
      for (const key of keys) {
        if (before[key] === undefined) delete process.env[key];
        else process.env[key] = before[key];
      }
    }
  });
});
