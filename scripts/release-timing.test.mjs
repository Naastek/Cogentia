import assert from 'node:assert/strict';
import test from 'node:test';
import { createReleaseTimer } from './release-timing.mjs';

test('release timing preserves synchronous results/errors and reports only fixed metadata', () => {
  const records = [];
  let elapsed = 0;
  let wall = 1000;
  const timer = createReleaseTimer({ report: record => records.push(record), wall: () => wall, monotonic: () => elapsed });
  const result = { token: 'synthetic-result-secret' };
  assert.equal(timer.sync('build', () => { elapsed = 7; wall = 900; return result; }), result);
  const failure = new Error('synthetic-error-secret');
  assert.throws(() => timer.sync('backup-verify', () => { elapsed += 3; throw failure; }), error => error === failure);
  assert.deepEqual(records, [
    { phase: 'build', startedAt: 1000, status: 'passed', finishedAt: 900, durationMs: 7 },
    { phase: 'backup-verify', startedAt: 900, status: 'failed', finishedAt: 900, durationMs: 3 }
  ]);
  assert.doesNotMatch(JSON.stringify(records), /secret|token|Error/);
  assert.throws(() => timer.start('AUTH_SECRET=synthetic-argument'), /^Error: Unknown release timing phase\.$/);
  assert.equal(records.length, 2);
});

test('report failure and duplicate completion cannot replace the original result or error', () => {
  const timer = createReleaseTimer({ report: () => { throw new Error('diagnostic sink unavailable'); } });
  assert.equal(timer.sync('build', () => 42), 42);
  const original = new Error('operation failed');
  assert.throws(() => timer.sync('backup-verify', () => { throw original; }), error => error === original);
  const finish = timer.start('deploy-preflight');
  finish(); finish('failed');
  assert.equal(timer.entries.at(-1).status, 'passed');
});

test('async timing waits for completion and propagates rejection unchanged', async () => {
  const records = [];
  const timer = createReleaseTimer({ report: record => records.push(record) });
  let complete;
  const pending = timer.async('public-health', () => new Promise(resolve => { complete = resolve; }));
  assert.equal(records.length, 0);
  complete('ready');
  assert.equal(await pending, 'ready');
  const original = new Error('synthetic-url-secret');
  await assert.rejects(timer.async('protected-api', async () => { throw original; }), error => error === original);
  assert.deepEqual(records.map(record => record.status), ['passed', 'failed']);
  assert.doesNotMatch(JSON.stringify(records), /synthetic-url-secret/);
});
