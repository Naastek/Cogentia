import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, types, type PoolClient, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';

types.setTypeParser(20, (value) => Number(value));
// Keep the repository boundary stable: JSON/JSONB columns are stored and queried natively,
// while row facades expose their lossless wire text for the existing explicit parsers.
types.setTypeParser(114, (value) => value);
types.setTypeParser(3802, (value) => value);

export interface PostgresRunResult {
  changes: number;
}

export interface PostgresStatement {
  get: <Row extends QueryResultRow = QueryResultRow>(...values: unknown[]) => Promise<Row | undefined>;
  all: <Row extends QueryResultRow = QueryResultRow>(...values: unknown[]) => Promise<Row[]>;
  run: (...values: unknown[]) => Promise<PostgresRunResult>;
}

export interface PostgresStatementFacade {
  prepare: (text: string) => PostgresStatement;
  exec: (text: string) => Promise<void>;
  readonly isTransaction: boolean;
}

export interface PostgresExecutor {
  query<Row extends QueryResultRow = QueryResultRow>(text: string, values?: readonly unknown[]): Promise<QueryResult<Row>>;
}

export type PostgresTransaction = PostgresExecutor;

export function stableUniqueLockKeys(keys: readonly string[]) {
  return Array.from(new Set(keys.filter(Boolean))).sort();
}

export async function acquireAdvisoryTransactionLocks(executor: PostgresExecutor, keys: readonly string[]): Promise<void> {
  // Every multi-lock caller uses the same deterministic order so overlapping batches cannot form a wait cycle.
  for (const key of stableUniqueLockKeys(keys)) {
    await executor.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
  }
}

export interface StagingDatabase extends PostgresExecutor {
  databaseUrl: string;
  pool: Pool;
  database: PostgresStatementFacade;
  transaction: <Result>(work: (transaction: PostgresTransaction) => Promise<Result>) => Promise<Result>;
  close: () => Promise<void>;
}

function postgresParameters(text: string) {
  let result = '';
  let parameter = 0;
  let singleQuoted = false;
  let doubleQuoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const next = text[index + 1];
    if (character === "'" && !doubleQuoted) {
      result += character;
      if (singleQuoted && next === "'") {
        result += next;
        index += 1;
      } else {
        singleQuoted = !singleQuoted;
      }
      continue;
    }
    if (character === '"' && !singleQuoted) {
      result += character;
      doubleQuoted = !doubleQuoted;
      continue;
    }
    if (character === '?' && !singleQuoted && !doubleQuoted) {
      parameter += 1;
      result += `$${parameter}`;
      continue;
    }
    result += character;
  }
  return result;
}

function statementFacade(executor: PostgresExecutor, isTransaction: () => boolean): PostgresStatementFacade {
  return {
    get isTransaction() {
      return isTransaction();
    },
    prepare: (text) => {
      const postgresText = postgresParameters(text);
      return {
        get: async <Row extends QueryResultRow>(...values: unknown[]) => (await executor.query<Row>(postgresText, values)).rows[0],
        all: async <Row extends QueryResultRow>(...values: unknown[]) => (await executor.query<Row>(postgresText, values)).rows,
        run: async (...values: unknown[]) => ({ changes: (await executor.query(postgresText, values)).rowCount ?? 0 })
      } as PostgresStatement;
    },
    exec: async (text) => {
      await executor.query(text);
    }
  };
}

function poolConfig(databaseUrl: string): PoolConfig {
  return {
    connectionString: databaseUrl,
    max: Number(process.env.PG_POOL_MAX ?? 10),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS ?? 30_000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS ?? 5_000)
  };
}

async function inTransaction<Result>(
  pool: Pool,
  transactionStorage: AsyncLocalStorage<PoolClient>,
  executor: PostgresExecutor,
  work: (transaction: PostgresTransaction) => Promise<Result>
): Promise<Result> {
  if (transactionStorage.getStore()) {
    return work(executor);
  }
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await transactionStorage.run(client, () => work(executor));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function openStagingDatabase(databaseUrl: string): StagingDatabase {
  const pool = new Pool(poolConfig(databaseUrl));
  pool.on('error', (error) => {
    // pg removes an errored idle client from the pool; consuming this event prevents EventEmitter from terminating the process.
    console.error('[postgres] idle pool client failed and was discarded', {
      name: error.name,
      message: error.message,
      code: 'code' in error ? String(error.code) : undefined
    });
  });
  const transactionStorage = new AsyncLocalStorage<PoolClient>();
  const executor: PostgresExecutor = {
    query: (text, values) => (transactionStorage.getStore() ?? pool).query(text, values as unknown[] | undefined)
  };
  return {
    databaseUrl,
    pool,
    database: statementFacade(executor, () => Boolean(transactionStorage.getStore())),
    query: executor.query,
    transaction: (work) => inTransaction(pool, transactionStorage, executor, work),
    close: () => pool.end()
  };
}

export async function queryRows<Row extends QueryResultRow>(executor: PostgresExecutor, text: string, values: readonly unknown[] = []): Promise<Row[]> {
  return (await executor.query<Row>(text, values)).rows;
}

export async function queryOne<Row extends QueryResultRow>(executor: PostgresExecutor, text: string, values: readonly unknown[] = []): Promise<Row | undefined> {
  return (await executor.query<Row>(text, values)).rows[0];
}

export async function execute(executor: PostgresExecutor, text: string, values: readonly unknown[] = []): Promise<number> {
  return (await executor.query(text, values)).rowCount ?? 0;
}
