import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const sqliteWarningFlag = '--disable-warning=ExperimentalWarning';

describe('runtime warning policy', () => {
  it('runs SQLite-backed scripts without Node experimental warning noise', () => {
    const packageJson = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> };

    for (const scriptName of ['dev', 'db:migrate', 'db:seed', 'test']) {
      expect(packageJson.scripts[scriptName]).toContain(sqliteWarningFlag);
    }
  });

  it('uses the active Node LTS runtime in backend Docker builds', () => {
    const dockerfile = readFileSync(join(projectRoot, 'Dockerfile'), 'utf8');

    expect(dockerfile).toContain('FROM node:24-slim AS build');
    expect(dockerfile).toContain('FROM node:24-slim AS runtime');
    expect(dockerfile).not.toContain('node:25');
  });
});
