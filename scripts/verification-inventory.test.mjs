import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readTestPhases, testInventory } from './verification-inventory.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-inventory-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, file(path, content = '') {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  } };
}

test('inventory includes source tests, maintenance tests and unknown test names exactly once', t => {
  const f = fixture(t);
  for (const file of ['backend/tests/new-area.spec.ts', 'backend/src/db/repository.test.ts',
    'backend/scripts/maintenance.test.mjs', 'frontend/src/component.test.tsx',
    'frontend/e2e/login.pw.ts', 'scripts/check.test.mjs', 'backend/dist/generated.test.js',
    'frontend/node_modules/vendor/vendor.test.ts']) f.file(file);
  assert.deepEqual(testInventory(f.root).counts, { frontend: 1, backend: 3, scripts: 1, browser: 1 });
  rmSync(join(f.root, 'backend/tests/new-area.spec.ts'));
  assert.equal(testInventory(f.root).counts.backend, 2);
});

test('source symlinks cannot silently hide external tests', t => {
  const f = fixture(t);
  f.file('frontend/src/value.test.ts');
  symlinkSync(join(f.root, 'frontend/src/value.test.ts'), join(f.root, 'frontend/src/alias.test.ts'));
  assert.throws(() => testInventory(f.root), /regular source/);
});

test('phase aggregation excludes arbitrary diagnostics and business values', t => {
  const f = fixture(t);
  f.file('phases/worker.jsonl', JSON.stringify({ phase: 'create-database', durationMs: 4,
    status: 'passed', password: 'synthetic', databaseUrl: 'redacted-input' }) + '\n');
  assert.deepEqual(readTestPhases(join(f.root, 'phases')), [{ phase: 'create-database', durationMs: 4, status: 'passed' }]);
});

test('incomplete optional timing records cannot fail the verification or teardown', t => {
  const f = fixture(t);
  f.file('phases/partial.jsonl', '{"phase":');
  f.file('phases/bad.jsonl', JSON.stringify({ phase: 'password=secret', durationMs: 4, status: 'success' }));
  assert.deepEqual(readTestPhases(join(f.root, 'phases')), []);
});

test('phase aggregation reads legacy and worker streams, preserving records before a truncated tail', t => {
  const f = fixture(t);
  f.file('phases/legacy.jsonl', '{"phase":"database.create","durationMs":1,"status":"success"}\n');
  f.file('phases/worker.jsonl', '{"phase":"database.seed","durationMs":2,"status":"success"}\n{"phase":"database.migrate","durationMs":3,"status":"failure"}\n{"phase":');
  assert.deepEqual(readTestPhases(join(f.root, 'phases')), [
    { phase: 'database.create', durationMs: 1, status: 'success' },
    { phase: 'database.seed', durationMs: 2, status: 'success' },
    { phase: 'database.migrate', durationMs: 3, status: 'failure' }
  ]);
});

test('timing summary distinguishes overlapping work, cache history, failure and orchestration', async () => {
  const { summarizeStageTimings } = await import('./verification-inventory.mjs');
  const result = summarizeStageTimings([
    { name: 'frontend-test', startedAt: 0, finishedAt: 100, durationMs: 100, status: 'passed' },
    { name: 'backend-test', startedAt: 50, finishedAt: 150, durationMs: 100, status: 'failed' },
    { name: 'cached-test', durationMs: 0, actualDurationMs: 800, reused: true, status: 'passed' },
    { name: 'nx-execution', startedAt: 0, finishedAt: 150, durationMs: 150, status: 'failed' },
    { name: 'frontend-build', startedAt: 150, finishedAt: 170, durationMs: 20, status: 'passed' }
  ]);
  assert.deepEqual(result.groups.test, { executed: 2, failed: 1, reused: 1, workMs: 200, activeWindowMs: 150, reusedHistoricalMs: 800 });
  assert.equal(result.groups.build.workMs, 20);
  assert.equal(Object.hasOwn(result.groups, 'contracts'), false);
});
