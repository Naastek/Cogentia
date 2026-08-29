import { afterEach, describe, expect, it } from 'vitest';
import { runMigrations } from './migrate.js';
import type { StagingDatabase } from './connection.js';

const originalLegacyRepair = process.env.ENABLE_LEGACY_DATA_REPAIR;
const originalNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  if (originalLegacyRepair === undefined) delete process.env.ENABLE_LEGACY_DATA_REPAIR;
  else process.env.ENABLE_LEGACY_DATA_REPAIR = originalLegacyRepair;
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
});

function migrationDatabase() {
  const statements: string[] = [];
  const client = {
    async query(text: string) {
      statements.push(text);
      return { rows: [], rowCount: 0 };
    },
    release() {}
  };
  const database = {
    pool: { connect: async () => client }
  } as unknown as StagingDatabase;
  return { database, statements };
}

describe('runMigrations legacy data safety boundary', () => {
  it('stays additive even when the obsolete legacy repair environment variable is set', async () => {
    process.env.ENABLE_LEGACY_DATA_REPAIR = 'true';
    process.env.NODE_ENV = 'production';
    const { database, statements } = migrationDatabase();

    await expect(runMigrations(database)).resolves.toBeUndefined();

    const executedSql = statements.join('\n');
    expect(executedSql).not.toContain('DELETE FROM users');
    expect(executedSql).not.toContain('DELETE FROM roles');
    expect(executedSql).not.toContain("SET role_id = 'system_admin'");
    expect(executedSql).not.toContain("SET email = $1");
    const dataStatements = statements.filter((statement) => /^(INSERT|UPDATE|DELETE)\b/i.test(statement.trim()));
    expect(dataStatements).toHaveLength(1);
    expect(dataStatements[0].replace(/\s+/g, ' ').trim()).toBe(
      'INSERT INTO external_api_data_revisions (scope, revision) VALUES ($1, 1) ON CONFLICT (scope) DO NOTHING'
    );
  });
});
