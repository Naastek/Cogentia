import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

describe('SQLite to PostgreSQL cutover', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function waitForChildOutput(child: ChildProcessWithoutNullStreams, expected: string) {
    return new Promise<void>((resolvePromise, rejectPromise) => {
      let output = '';
      const onData = (chunk: Buffer | string) => {
        output += chunk.toString();
        if (output.includes(expected)) {
          cleanup();
          resolvePromise();
        }
      };
      const onExit = (code: number | null) => {
        cleanup();
        rejectPromise(new Error(`SQLite WAL fixture exited before ${expected}; code=${code}; output=${output}`));
      };
      const cleanup = () => {
        child.stdout.off('data', onData);
        child.off('exit', onExit);
      };
      child.stdout.on('data', onData);
      child.on('exit', onExit);
    });
  }

  function discretePostgresEnv(databaseUrl: string) {
    const parsed = new URL(databaseUrl);
    return {
      PGHOST: parsed.hostname,
      PGPORT: parsed.port,
      PGUSER: decodeURIComponent(parsed.username),
      PGPASSWORD: decodeURIComponent(parsed.password),
      PGDATABASE: decodeURIComponent(parsed.pathname.slice(1))
    };
  }

  it('requires an explicit confirm source and discrete target parameters, and rejects unknown arguments', () => {
    const script = resolve(__dirname, '../../scripts/migrate-sqlite-to-postgres.mjs');
    const missingSource = spawnSync(process.execPath, [script, '--confirm'], {
      cwd: resolve(__dirname, '../..'),
      env: { ...process.env, DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused', NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
      encoding: 'utf8'
    });
    expect(missingSource.status).toBe(2);
    expect(missingSource.stderr).toContain('--confirm requires an explicit --source');
    const unknownFlag = spawnSync(process.execPath, [script, '--dry-run', '--soruce', 'wrong.sqlite'], {
      cwd: resolve(__dirname, '../..'),
      env: { ...process.env, NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
      encoding: 'utf8'
    });
    expect(unknownFlag.status).toBe(2);
    expect(unknownFlag.stderr).toContain('Unknown argument: --soruce');
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-cutover-config-'));
    dirs.push(dir);
    const sourcePath = join(dir, 'unused.sqlite');
    writeFileSync(sourcePath, 'unused');
    const urlOnly = spawnSync(process.execPath, [script, '--source', sourcePath, '--confirm'], {
      cwd: resolve(__dirname, '../..'),
      env: {
        ...process.env,
        DATABASE_URL: 'postgresql://wrong:wrong@127.0.0.1:1/wrong',
        PGHOST: '',
        PGPORT: '',
        PGUSER: '',
        PGPASSWORD: '',
        PGDATABASE: '',
        NODE_OPTIONS: '--disable-warning=ExperimentalWarning'
      },
      encoding: 'utf8'
    });
    expect(urlOnly.status).toBe(2);
    expect(urlOnly.stderr).toContain('DATABASE_URL is intentionally not used');
  });

  it('imports duplicate legacy product codes and degrades only that scope to a warning plus non-unique index', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-cutover-duplicate-'));
    dirs.push(dir);
    const sourcePath = join(dir, 'duplicate-products.sqlite');
    const fixtureSql = `
      CREATE TABLE products (
        product_id TEXT PRIMARY KEY,
        product_code TEXT NOT NULL,
        product_name TEXT NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      INSERT INTO products VALUES
        ('P-DUP-A', 'DUP-CUTOVER-001', '重复迁移产品 A', '启用', '{"productId":"P-DUP-A","productCode":"DUP-CUTOVER-001"}'),
        ('P-DUP-B', 'DUP-CUTOVER-001', '重复迁移产品 B', '启用', '{"productId":"P-DUP-B","productCode":"DUP-CUTOVER-001"}');
    `;
    const createFixture = spawnSync(process.execPath, ['--input-type=module', '--eval', `
      import { DatabaseSync } from ${JSON.stringify(`node:${'sqlite'}`)};
      const source = new DatabaseSync(${JSON.stringify(sourcePath)});
      source.exec(${JSON.stringify(fixtureSql)});
      source.close();
    `], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '--disable-warning=ExperimentalWarning' } });
    expect(createFixture.status, createFixture.stderr).toBe(0);

    const databaseUrl = await testDatabaseUrl(`cutover-duplicate-${dir}`);
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);

    const migration = spawnSync(process.execPath, [resolve(__dirname, '../../scripts/migrate-sqlite-to-postgres.mjs'), '--source', sourcePath, '--confirm'], {
      cwd: resolve(__dirname, '../..'),
      env: { ...process.env, ...discretePostgresEnv(databaseUrl), NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
      encoding: 'utf8',
      input: ''
    });
    expect(migration.status, migration.stderr).toBe(0);
    expect(migration.stdout).toContain('Migration committed: 2 rows.');
    expect(migration.stderr).toContain('检测到重复 product_code');
    expect(migration.stderr).not.toContain('unsafe bare numeric literal');
    const indexes = await db.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'products'");
    expect(indexes.rows.map((row) => row.indexname)).toContain('idx_products_product_code');
    expect(indexes.rows.map((row) => row.indexname)).not.toContain('idx_products_product_code_unique');
    expect(Number((await db.query<{ count: string }>('SELECT COUNT(*)::bigint AS count FROM products')).rows[0].count)).toBe(2);
    await db.close();
  });

  it('preserves unsafe bare integer literals as raw JSON text and reports their precision risk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-cutover-json-number-'));
    dirs.push(dir);
    const sourcePath = join(dir, 'unsafe-json-number.sqlite');
    const unsafeLiteral = '123456789012345678';
    const fixtureSql = `
      CREATE TABLE products (
        product_id TEXT PRIMARY KEY,
        product_code TEXT NOT NULL,
        product_name TEXT NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      INSERT INTO products VALUES
        ('P-UNSAFE-JSON', 'UNSAFE-JSON-001', '超长数字迁移产品', '启用',
         '{"productId":"P-UNSAFE-JSON","externalOrderNo":${unsafeLiteral},"quotedExternalOrderNo":"${unsafeLiteral}","safeInteger":9007199254740991}');
    `;
    const createFixture = spawnSync(process.execPath, ['--input-type=module', '--eval', `
      import { DatabaseSync } from ${JSON.stringify(`node:${'sqlite'}`)};
      const source = new DatabaseSync(${JSON.stringify(sourcePath)});
      source.exec(${JSON.stringify(fixtureSql)});
      source.close();
    `], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '--disable-warning=ExperimentalWarning' } });
    expect(createFixture.status, createFixture.stderr).toBe(0);

    const databaseUrl = await testDatabaseUrl(`cutover-json-number-${dir}`);
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    const migration = spawnSync(process.execPath, [resolve(__dirname, '../../scripts/migrate-sqlite-to-postgres.mjs'), '--source', sourcePath, '--confirm'], {
      cwd: resolve(__dirname, '../..'),
      env: { ...process.env, ...discretePostgresEnv(databaseUrl), NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
      encoding: 'utf8'
    });
    expect(migration.status, migration.stderr).toBe(0);
    expect(migration.stderr).toContain('detected 1 unsafe bare numeric literal(s)');
    expect(migration.stderr).toContain('across 1 source data_json row(s) (products: 1)');
    const stored = (await db.query<{ data_json_text: string }>('SELECT data_json::text AS data_json_text FROM products WHERE product_id = $1', ['P-UNSAFE-JSON'])).rows[0].data_json_text;
    expect(stored.match(/"externalOrderNo":\s*(\d+)/)?.[1]).toBe(unsafeLiteral);
    expect(stored).toContain(`"quotedExternalOrderNo": "${unsafeLiteral}"`);
    expect(stored).not.toContain('123456789012345680');
    await db.close();
  });

  it('refuses a non-checkpointed WAL, then imports its recent row after WAL truncation', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-cutover-wal-'));
    dirs.push(dir);
    const sourcePath = join(dir, 'pending-wal.sqlite');
    const writer = spawn(process.execPath, ['--input-type=module', '--eval', `
      import { DatabaseSync } from ${JSON.stringify(`node:${'sqlite'}`)};
      const source = new DatabaseSync(${JSON.stringify(sourcePath)});
      source.exec(${JSON.stringify(`
        PRAGMA journal_mode = WAL;
        PRAGMA wal_autocheckpoint = 0;
        CREATE TABLE products (
          product_id TEXT PRIMARY KEY,
          product_code TEXT NOT NULL,
          product_name TEXT NOT NULL,
          status TEXT NOT NULL,
          data_json TEXT NOT NULL
        );
        PRAGMA wal_checkpoint(TRUNCATE);
        INSERT INTO products VALUES
          ('P-WAL-RECENT', 'WAL-RECENT-001', '未 checkpoint 的最新产品', '启用', '{"productId":"P-WAL-RECENT","productCode":"WAL-RECENT-001"}');
      `)});
      console.log('WAL_READY');
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (command) => {
        if (command.includes('CHECKPOINT')) {
          source.exec('PRAGMA wal_checkpoint(TRUNCATE)');
          source.close();
          console.log('CHECKPOINTED');
          process.exit(0);
        }
      });
    `], {
      env: { ...process.env, NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    try {
      await waitForChildOutput(writer, 'WAL_READY');
      expect(statSync(`${sourcePath}-wal`).size).toBeGreaterThan(0);

      const refused = spawnSync(process.execPath, [resolve(__dirname, '../../scripts/migrate-sqlite-to-postgres.mjs'), '--source', sourcePath, '--dry-run'], {
        cwd: resolve(__dirname, '../..'),
        env: { ...process.env, NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
        encoding: 'utf8'
      });
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain('WAL is non-empty');
      expect(refused.stderr).toContain('silently lose recent rows or tables');
      expect(refused.stderr).toContain('wal_checkpoint(TRUNCATE)');

      const checkpointed = waitForChildOutput(writer, 'CHECKPOINTED');
      writer.stdin.write('CHECKPOINT\n');
      await checkpointed;
      expect(!existsSync(`${sourcePath}-wal`) || statSync(`${sourcePath}-wal`).size === 0).toBe(true);

      const databaseUrl = await testDatabaseUrl(`cutover-wal-${dir}`);
      const db = openStagingDatabase(databaseUrl);
      try {
        await runMigrations(db);
        const migration = spawnSync(process.execPath, [resolve(__dirname, '../../scripts/migrate-sqlite-to-postgres.mjs'), '--source', sourcePath, '--confirm'], {
          cwd: resolve(__dirname, '../..'),
          env: { ...process.env, ...discretePostgresEnv(databaseUrl), NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
          encoding: 'utf8'
        });
        expect(migration.status, migration.stderr).toBe(0);
        expect(migration.stdout).toContain('Migration committed: 1 rows.');
        expect((await db.query<{ product_id: string }>('SELECT product_id FROM products')).rows).toEqual([{ product_id: 'P-WAL-RECENT' }]);
      }
      finally {
        await db.close();
      }
    }
    finally {
      if (writer.exitCode === null) writer.kill('SIGTERM');
    }
  });
});
