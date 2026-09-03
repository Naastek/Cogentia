import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default function setup() {
  const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
  const containerName = `cogentia-vitest-postgres-${suffix}`;
  const password = `vitest-${suffix}`;
  const dataDir = mkdtempSync(join(tmpdir(), 'cogentia-vitest-pg-'));
  execFileSync('docker', [
    'run', '-d', '--name', containerName,
    '--shm-size', '256m',
    '-e', `POSTGRES_PASSWORD=${password}`,
    '-e', 'POSTGRES_USER=postgres',
    '-e', 'POSTGRES_DB=postgres',
    '-p', '127.0.0.1::5432',
    '-v', `${dataDir}:/var/lib/postgresql/data`,
    'postgres:17-alpine'
  ], { stdio: 'ignore' });

  const removeHarness = () => {
    execFileSync('docker', ['rm', '-f', '-v', containerName], { stdio: 'ignore' });
    rmSync(dataDir, { recursive: true, force: true });
  };

  try {
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        execFileSync('docker', ['exec', containerName, 'pg_isready', '-U', 'postgres', '-d', 'postgres'], { stdio: 'ignore' });
        ready = true;
        break;
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      }
    }
    if (!ready) throw new Error('Vitest PostgreSQL container did not become ready.');
    const portOutput = execFileSync('docker', ['port', containerName, '5432/tcp'], { encoding: 'utf8' }).trim();
    const port = portOutput.split(':').at(-1);
    if (!port) throw new Error(`Could not resolve PostgreSQL port from: ${portOutput}`);
    process.env.TEST_POSTGRES_ADMIN_URL = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
    process.env.DATABASE_URL = process.env.TEST_POSTGRES_ADMIN_URL;
    process.env.NODE_ENV = 'test';
  } catch (error) {
    removeHarness();
    throw error;
  }

  return removeHarness;
}
