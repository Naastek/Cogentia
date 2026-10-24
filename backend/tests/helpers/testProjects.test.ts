import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../../vitest.config.js';
import { backendUnitTests } from './testProjects.js';

describe('backend test project boundaries', () => {
  it('keeps the reviewed unit list unique and points to existing tests', () => {
    expect(new Set(backendUnitTests).size).toBe(backendUnitTests.length);
    for (const file of backendUnitTests) {
      expect(file.endsWith('.test.ts')).toBe(true);
      expect(existsSync(resolve(import.meta.dirname, '../..', file))).toBe(true);
    }
  });

  it('keeps new tests in the database fallback and PostgreSQL out of the unit project', () => {
    const projects = config.test!.projects!;
    const unit = projects[0] as { extends: true; test: { name: string; include: string[]; globalSetup?: string[] } };
    const database = projects[1] as { extends: true; test: { name: string; include?: string[]; exclude: string[]; globalSetup: string[] } };
    expect(projects).toHaveLength(2);
    expect(unit.extends).toBe(true);
    expect(database.extends).toBe(true);
    expect(unit.test.name).toBe('unit');
    expect(database.test.name).toBe('database');
    expect(unit.test.include).toEqual(backendUnitTests);
    expect(database.test.exclude.filter(file => backendUnitTests.includes(file))).toEqual(backendUnitTests);
    // No include allowlist on the fallback: new tests cannot silently disappear.
    expect(database.test.include).toBeUndefined();
    expect(config.test!.globalSetup).toBeUndefined();
    expect(unit.test.globalSetup).toBeUndefined();
    expect(database.test.globalSetup).toEqual(['./tests/globalSetup.ts']);
  });

  it('shares timeouts and keeps file concurrency an explicit experiment', () => {
    expect(config.test!.fileParallelism).toBe(false);
    expect(config.test!.hookTimeout).toBe(30_000);
    expect(config.test!.testTimeout).toBe(30_000);
  });
});
