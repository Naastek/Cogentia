import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
  return readdirSync(directory).map(filename => JSON.parse(readFileSync(join(directory, filename), 'utf8')));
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

  it('uses a distinct output file for each record in the same process', () => {
    const directory = createOutputDirectory();
    vi.stubEnv(testTimingOutputDirectoryEnvironmentVariable, directory);
    for (let index = 0; index < 8; index += 1) measureTestPhaseSync('database.create', () => undefined);
    expect(readdirSync(directory)).toHaveLength(8);
  });
});
