import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface StagingDatabase {
  path: string;
  database: DatabaseSync;
  close: () => void;
}

function isTestRuntime() {
  return process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
}

function assertSafeTestDatabasePath(dbPath: string) {
  if (!isTestRuntime() || dbPath === ':memory:') {
    return;
  }

  const resolvedDbPath = resolve(dbPath);
  const resolvedTmpDir = resolve(tmpdir());
  const relativeToTmp = relative(resolvedTmpDir, resolvedDbPath);
  const insideTmpDir = relativeToTmp !== '' && !relativeToTmp.startsWith('..') && !isAbsolute(relativeToTmp);

  if (!insideTmpDir) {
    throw new Error(`Refusing to open non-temporary SQLite database during tests: ${resolvedDbPath}`);
  }
}

export function openStagingDatabase(dbPath: string): StagingDatabase {
  assertSafeTestDatabasePath(dbPath);

  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const database = new DatabaseSync(dbPath);
  database.exec('PRAGMA foreign_keys = ON;');
  database.exec('PRAGMA busy_timeout = 5000;');
  if (dbPath !== ':memory:') {
    database.exec('PRAGMA journal_mode = WAL;');
  }

  return {
    path: dbPath,
    database,
    close: () => database.close()
  };
}
