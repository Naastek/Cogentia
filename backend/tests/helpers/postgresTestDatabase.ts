import { createHash, randomUUID } from 'node:crypto';
import { Client } from 'pg';

const databases = new Map<string, Promise<string>>();

export function testDatabaseUrl(logicalName: string = randomUUID()) {
  const adminUrl = process.env.TEST_POSTGRES_ADMIN_URL;
  if (!adminUrl) throw new Error('TEST_POSTGRES_ADMIN_URL is not set; Vitest globalSetup did not run.');
  const databaseName = `test_${createHash('sha256').update(logicalName).digest('hex').slice(0, 24)}`;
  const existing = databases.get(databaseName);
  if (existing) return existing;
  const creation = (async () => {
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
  })();
  databases.set(databaseName, creation);
  return creation;
}
