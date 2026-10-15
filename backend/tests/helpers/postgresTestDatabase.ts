import { createHash, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll } from 'vitest';
import { measureTestPhase } from './testTiming.js';

const databases = new Map<string, Promise<string>>();
const testDatabaseNamePattern = /^test_[a-f0-9]{24}$/;
let cleanupInFlight: Promise<void> | undefined;

async function cleanRegisteredDatabases() {
  const adminUrl = process.env.TEST_POSTGRES_ADMIN_URL;
  if (!adminUrl || databases.size === 0) return;

  const pending = [...databases.entries()];
  await Promise.allSettled(pending.map(([, creation]) => creation));
  const client = new Client({ connectionString: adminUrl });
  try {
    await client.connect();
    for (const [databaseName] of pending) {
      if (!testDatabaseNamePattern.test(databaseName)) {
        throw new Error(`Refusing to clean an unexpected test database name: ${databaseName}`);
      }
      await measureTestPhase('database.cleanup.terminate', () => client.query(
        'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
        [databaseName]
      ));
      await measureTestPhase('database.cleanup.drop', () => client.query(`DROP DATABASE IF EXISTS "${databaseName}"`));
      // Failed/unattempted databases remain registered for the suite fallback.
      databases.delete(databaseName);
    }
  } finally {
    await client.end();
  }
}

/** Call after closing per-test application pools; shared suite fixtures use the fallback. */
export function cleanupTestDatabases() {
  cleanupInFlight ??= measureTestPhase('database.cleanup', cleanRegisteredDatabases)
    .finally(() => { cleanupInFlight = undefined; });
  return cleanupInFlight;
}

afterAll(cleanupTestDatabases);

export function testDatabaseUrl(logicalName: string = randomUUID()) {
  const adminUrl = process.env.TEST_POSTGRES_ADMIN_URL;
  if (!adminUrl) throw new Error('TEST_POSTGRES_ADMIN_URL is not set; Vitest globalSetup did not run.');
  const databaseName = `test_${createHash('sha256').update(logicalName).digest('hex').slice(0, 24)}`;
  const existing = databases.get(databaseName);
  if (existing) return existing;
  const creation = measureTestPhase('database.create', async () => {
    const client = new Client({ connectionString: adminUrl });
    await client.connect();
    try {
      await client.query(`CREATE DATABASE "${databaseName}"`);
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== '42P04') throw error;
    } finally {
      await client.end();
    }
    const url = new URL(adminUrl);
    url.pathname = `/${databaseName}`;
    return url.toString();
  });
  databases.set(databaseName, creation);
  return creation;
}
