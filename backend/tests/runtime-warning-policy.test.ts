import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
const projectRoot = join(__dirname, '..');
describe('runtime warning policy', () => {
    it('does not carry legacy SQLite experimental-warning suppression in PostgreSQL runtime scripts', () => {
        const packageJson = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')) as {
            scripts: Record<string, string>;
        };
        for (const scriptName of ['dev', 'db:migrate', 'db:seed', 'db:bootstrap-admin', 'test']) {
            expect(packageJson.scripts[scriptName]).not.toContain('ExperimentalWarning');
        }
    });
  it('uses the active Node LTS runtime in backend Docker builds', () => {
    const dockerfile = readFileSync(join(projectRoot, 'Dockerfile'), 'utf8');
    expect(dockerfile).toContain('FROM node:24-slim AS build');
    expect(dockerfile).toContain('FROM node:24-slim AS runtime');
    expect(dockerfile).not.toContain('node:25');
    expect(dockerfile).toContain('npm ci --no-audit');
    expect(dockerfile).toContain('npm prune --omit=dev --no-audit');
  });
  it('sanitizes startup failures before they reach structured logs', () => {
    const server = readFileSync(join(projectRoot, 'src', 'server.ts'), 'utf8');
    expect(server).toContain("event: 'backend_start_failed'");
    expect(server).toContain('safeErrorMetadata(error)');
    expect(server).not.toContain('console.error');
  });
});
