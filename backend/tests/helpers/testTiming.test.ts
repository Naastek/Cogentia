import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  measureTestPhase,
  measureTestPhaseSync,
  testTimingOutputDirectoryEnvironmentVariable
} from './testTiming.js';

const outputDirectories: string[] = [];

function createOutputDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-test-timing-'));
  outputDirectories.push(directory);
  return directory;
}

function records(directory: string) {
  return readdirSync(directory).flatMap(filename => readFileSync(join(directory, filename), 'utf8').trim().split('\n').map(line => JSON.parse(line)));
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of outputDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('test infrastructure timing', () => {
  it('is disabled until an absolute task-owned output directory is explicitly configured', () => {
    const directory = createOutputDirectory();
    measureTestPhaseSync('database.create', () => undefined);
    vi.stubEnv(testTimingOutputDirectoryEnvironmentVariable, 'relative-output');
    measureTestPhaseSync('database.create', () => undefined);
    expect(readdirSync(directory)).toEqual([]);
  });

  it('does not write timing files from production even with an output directory', () => {
    const directory = createOutputDirectory();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv(testTimingOutputDirectoryEnvironmentVariable, directory);
    measureTestPhaseSync('database.migrate', () => undefined);
    expect(readdirSync(directory)).toEqual([]);
  });

  it('records only the phase, duration and status in a private process-isolated file', async () => {
    const directory = createOutputDirectory();
    vi.stubEnv(testTimingOutputDirectoryEnvironmentVariable, directory);
    await measureTestPhase('test-users.prepare', async () => undefined);

    const [record] = records(directory);
    expect(record).toEqual({ phase: 'test-users.prepare', durationMs: expect.any(Number), status: 'success' });
    expect(record.durationMs).toBeGreaterThanOrEqual(0);
    expect(Object.keys(record).sort()).toEqual(['durationMs', 'phase', 'status']);
    expect(readdirSync(directory)[0]).toMatch(/^test-timing-\d+-[a-f0-9-]+\.jsonl$/);
  });

  it('records failed phases without persisting error details', () => {
    const directory = createOutputDirectory();
    vi.stubEnv(testTimingOutputDirectoryEnvironmentVariable, directory);
    expect(() => measureTestPhaseSync('test-container.cleanup', () => {
      throw new Error('postgresql://secret:password@example.test/private');
    })).toThrow('postgresql://secret:password');

    expect(records(directory)).toEqual([
      { phase: 'test-container.cleanup', durationMs: expect.any(Number), status: 'failure' }
    ]);
    expect(readFileSync(join(directory, readdirSync(directory)[0]), 'utf8')).not.toContain('secret');
  });

  it('appends all records to one private file per worker instead of one file per phase', () => {
    const directory = createOutputDirectory();
    vi.stubEnv(testTimingOutputDirectoryEnvironmentVariable, directory);
    for (let index = 0; index < 8; index += 1) measureTestPhaseSync('database.create', () => undefined);
    expect(readdirSync(directory)).toHaveLength(1);
    expect(records(directory)).toHaveLength(8);
    expect(statSync(join(directory, readdirSync(directory)[0])).mode & 0o777).toBe(0o600);
  });
  it('isolates concurrent workers with the same PID and preserves every completed phase', async () => {
    const directory = createOutputDirectory();
    const moduleUrl = new URL('../../src/observability/testTiming.ts', import.meta.url).href;
    const code = `import('tsx/esm/api').then(async ({ tsImport }) => {
      const { measureTestPhaseSync } = await tsImport(${JSON.stringify(moduleUrl)}, ${JSON.stringify(import.meta.url)});
      for (let i = 0; i < 25; i++) measureTestPhaseSync('database.seed', () => {});
    })`;
    await Promise.all(Array.from({ length: 4 }, () => new Promise<void>((resolve, reject) => {
      const worker = new Worker(code, { eval: true, env: { ...process.env, NODE_ENV: 'test', [testTimingOutputDirectoryEnvironmentVariable]: directory } });
      worker.once('error', reject);
      worker.once('exit', code => code === 0 ? resolve() : reject(new Error(`Timing worker exited ${code}`)));
    })));
    expect(readdirSync(directory)).toHaveLength(4);
    expect(records(directory)).toHaveLength(100);
  });

  it('keeps completed and failed phases after an uncaught process failure without an exit flush', async () => {
    const directory = createOutputDirectory();
    const moduleUrl = new URL('../../src/observability/testTiming.ts', import.meta.url).href;
    const code = `import('tsx/esm/api').then(async ({ tsImport }) => {
      const { measureTestPhaseSync } = await tsImport(${JSON.stringify(moduleUrl)}, ${JSON.stringify(import.meta.url)});
      measureTestPhaseSync('database.create', () => {});
      measureTestPhaseSync('database.migrate', () => { throw new Error('synthetic failure'); });
    })`;
    const exit = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, ['--eval', code], { env: { ...process.env, NODE_ENV: 'test', [testTimingOutputDirectoryEnvironmentVariable]: directory }, stdio: 'ignore' });
      child.once('error', reject); child.once('exit', resolve);
    });
    expect(exit).not.toBe(0);
    expect(records(directory).map(record => record.status)).toEqual(['success', 'failure']);
  });

  it('does not change the result when timing output cannot be written', async () => {
    const directory = createOutputDirectory();
    const file = join(directory, 'not-a-directory');
    writeFileSync(file, 'synthetic');
    vi.stubEnv(testTimingOutputDirectoryEnvironmentVariable, file);
    expect(measureTestPhaseSync('database.create', () => 42)).toBe(42);
    await expect(measureTestPhase('database.create', async () => { throw new Error('original'); })).rejects.toThrow('original');
  });

});
