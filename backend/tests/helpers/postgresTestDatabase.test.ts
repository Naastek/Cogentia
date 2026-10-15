import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTestDatabases, testDatabaseUrl } from './postgresTestDatabase.js';

const postgres = vi.hoisted(() => ({
  databases: new Set<string>(),
  queries: [] as string[],
  clients: new Set<object>(),
  failDrop: false,
  failDropNumber: 0,
  failConnect: false,
  failCreate: false,
  waitForCreate: undefined as Promise<void> | undefined
}));

vi.mock('pg', () => ({
  Client: class {
    async connect() {
      postgres.clients.add(this);
      if (postgres.failConnect) {
        postgres.failConnect = false;
        throw new Error('connect failed');
      }
    }
    async query(sql: string, values?: string[]) {
      postgres.queries.push(sql);
      if (sql.startsWith('CREATE DATABASE')) {
        await postgres.waitForCreate;
        const name = /"([^"]+)"/.exec(sql)![1];
        postgres.databases.add(name);
        if (postgres.failCreate) {
          postgres.failCreate = false;
          throw new Error('creation response lost');
        }
      } else if (sql.startsWith('DROP DATABASE')) {
        if (postgres.failDrop || postgres.queries.filter(query => query.startsWith('DROP DATABASE')).length === postgres.failDropNumber) {
          postgres.failDrop = false;
          throw new Error('drop failed');
        }
        postgres.databases.delete(/"([^"]+)"/.exec(sql)![1]);
      } else {
        expect(values).toEqual([expect.stringMatching(/^test_[a-f0-9]{24}$/)]);
      }
      return { rows: [] };
    }
    async end() { postgres.clients.delete(this); }
  }
}));

describe('registered test database cleanup', () => {
  beforeEach(() => {
    vi.stubEnv('TEST_POSTGRES_ADMIN_URL', 'postgresql://test-only@127.0.0.1:54321/postgres');
    vi.stubEnv('COGENTIA_TEST_TIMINGS_DIRECTORY', undefined);
    postgres.databases.clear();
    postgres.databases.add('unrelated-database');
    postgres.queries.length = 0;
    postgres.clients.clear();
    postgres.failDrop = false;
    postgres.failDropNumber = 0;
    postgres.failConnect = false;
    postgres.failCreate = false;
    postgres.waitForCreate = undefined;
  });
  afterEach(async () => {
    await cleanupTestDatabases();
    expect(postgres.clients.size).toBe(0);
    vi.unstubAllEnvs();
  });

  it('releases each completed test database instead of accumulating a large suite backlog', async () => {
    for (let index = 0; index < 131; index += 1) {
      await testDatabaseUrl(`outbound-case-${index}`);
      expect(postgres.databases.size).toBe(2);
      await cleanupTestDatabases();
      expect([...postgres.databases]).toEqual(['unrelated-database']);
      expect(postgres.clients.size).toBe(0);
    }
    const queryCount = postgres.queries.length;
    await cleanupTestDatabases();
    expect(postgres.queries).toHaveLength(queryCount);
    expect(postgres.queries.filter(sql => sql.startsWith('DROP DATABASE'))).toHaveLength(131);
  });

  it('deduplicates within one test but creates a fresh database after cleanup', async () => {
    const first = await testDatabaseUrl('same-logical-test');
    expect(await testDatabaseUrl('same-logical-test')).toBe(first);
    expect(postgres.queries.filter(sql => sql.startsWith('CREATE DATABASE'))).toHaveLength(1);
    await cleanupTestDatabases();
    expect(await testDatabaseUrl('same-logical-test')).toBe(first);
    expect(postgres.queries.filter(sql => sql.startsWith('CREATE DATABASE'))).toHaveLength(2);
  });

  it('retains failed and unattempted databases for a later cleanup attempt', async () => {
    await testDatabaseUrl('failed-drop');
    await testDatabaseUrl('not-yet-dropped');
    postgres.failDrop = true;
    await expect(cleanupTestDatabases()).rejects.toThrow('drop failed');
    expect(postgres.databases.size).toBe(3);
    expect(postgres.clients.size).toBe(0);
    await cleanupTestDatabases();
    expect([...postgres.databases]).toEqual(['unrelated-database']);
    expect(postgres.queries.filter(sql => sql.startsWith('DROP DATABASE'))).toHaveLength(3);
  });

  it('closes a failed cleanup connection and preserves its registered database', async () => {
    await testDatabaseUrl('cleanup-connect-failure');
    postgres.failConnect = true;
    await expect(cleanupTestDatabases()).rejects.toThrow('connect failed');
    expect(postgres.clients.size).toBe(0);
    expect(postgres.databases.size).toBe(2);
    await cleanupTestDatabases();
    expect([...postgres.databases]).toEqual(['unrelated-database']);
  });

  it('does not retry already removed databases after a partially successful cleanup', async () => {
    await testDatabaseUrl('removed-before-failure');
    await testDatabaseUrl('failed-in-middle');
    await testDatabaseUrl('remaining-after-failure');
    postgres.failDropNumber = 2;
    await expect(cleanupTestDatabases()).rejects.toThrow('drop failed');
    const firstDrop = postgres.queries.find(sql => sql.startsWith('DROP DATABASE'))!;
    expect(postgres.databases.size).toBe(3);
    expect(postgres.clients.size).toBe(0);
    await cleanupTestDatabases();
    expect([...postgres.databases]).toEqual(['unrelated-database']);
    expect(postgres.queries.filter(sql => sql === firstDrop)).toHaveLength(1);
    expect(postgres.queries.filter(sql => sql.startsWith('DROP DATABASE'))).toHaveLength(4);
  });

  it('cleans a partially created database even when creation rejected', async () => {
    postgres.failCreate = true;
    await expect(testDatabaseUrl('partial-creation')).rejects.toThrow('creation response lost');
    await cleanupTestDatabases();
    expect([...postgres.databases]).toEqual(['unrelated-database']);
  });

  it('waits for creation and shares an overlapping cleanup without racing duplicate drops', async () => {
    let finishCreation!: () => void;
    postgres.waitForCreate = new Promise<void>(resolve => { finishCreation = resolve; });
    const creation = testDatabaseUrl('pending-creation');
    const cleanup = cleanupTestDatabases();
    expect(cleanupTestDatabases()).toBe(cleanup);
    expect(postgres.queries.some(sql => sql.startsWith('DROP DATABASE'))).toBe(false);
    finishCreation();
    await creation;
    await cleanup;
    expect(postgres.queries.filter(sql => sql.startsWith('DROP DATABASE'))).toHaveLength(1);
    expect([...postgres.databases]).toEqual(['unrelated-database']);
  });
});
