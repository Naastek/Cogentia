import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  TASK_CACHE_TTL_MS, beginTaskExecution, collectTaskProof, finishTaskExecution,
  planTaskCache, prepareTaskCache, proofPath, publishTaskProof, readTaskCandidate,
  statePath, taskArtifactIdentity, taskCacheToken, taskEnvName, verifyTaskQualification
} from './verification-task-cache.mjs';

const key = 'a'.repeat(64);
const definition = 'b'.repeat(64);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-task-cache-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const task = { id: 'unit.task', kind: 'test', outputs: ['artifacts'], live: false };
  const snapshot = { tasks: { [task.id]: { key, definition } } };
  return { root, task, input: snapshot.tasks[task.id], snapshot };
}
function artifact(root, name = 'result.txt', contents = 'first') {
  mkdirSync(join(root, 'artifacts'), { recursive: true });
  writeFileSync(join(root, 'artifacts', name), contents);
}
function run(root, task, input, entry, { status = 'passed', runId = 'run-one', at = Date.now() } = {}) {
  beginTaskExecution(root, task, input, entry, { runId });
  const result = { name: task.id, status, startedAt: at - 10, finishedAt: at, durationMs: 10 };
  const proof = finishTaskExecution(root, task, input, entry, result, { runId });
  return proof ? { ...result, ...proof } : result;
}
function publish(root, task, input, entry, result, runId = 'run-one', now = Date.now()) {
  const evidence = collectTaskProof(root, task, input, entry, result, { runId, now });
  return { evidence, summary: publishTaskProof(root, task, input, entry, evidence) };
}

test('first execution publishes a reusable proof and stable task control names', t => {
  const { root, task, input, snapshot } = fixture(t);
  const prepared = prepareTaskCache(root, [task], snapshot, { runId: 'one' });
  const entry = prepared.tasks[task.id];
  assert.equal(existsSync(join(root, 'output/verification/task-proofs')), true, 'shared proof directory exists before parallel executions');
  artifact(root);
  const result = run(root, task, input, entry);
  const { evidence, summary } = publish(root, task, input, entry, result);
  assert.equal(evidence.reused, false);
  assert.equal(summary.inputKey, key);
  assert.equal(readTaskCandidate(root, task, input).eligible, true);
  assert.equal(planTaskCache(root, [task], snapshot)[task.id].decision, 'reuse');
  assert.match(taskEnvName(task.id), /^COGENTIA_VERIFICATION_TASK_[A-F0-9]{64}$/);
  assert.match(taskCacheToken(key, entry.generation), /^[a-f0-9]{64}$/);
});

test('force and fresh install revoke a valid generation before execution', t => {
  const { root, task, input, snapshot } = fixture(t);
  const first = prepareTaskCache(root, [task], snapshot, { runId: 'one' });
  artifact(root);
  const result = run(root, task, input, first.tasks[task.id]);
  publish(root, task, input, first.tasks[task.id], result);
  const normal = prepareTaskCache(root, [task], snapshot, { runId: 'two' }).tasks[task.id];
  const forced = prepareTaskCache(root, [task], snapshot, { runId: 'three', force: true }).tasks[task.id];
  const fresh = prepareTaskCache(root, [task], snapshot, { runId: 'four', freshInstall: true }).tasks[task.id];
  assert.equal(normal.requiresExecution, false);
  assert.equal(forced.requiresExecution, true);
  assert.equal(fresh.requiresExecution, true);
  assert.notEqual(forced.generation, normal.generation);
  assert.notEqual(fresh.generation, forced.generation);
  assert.equal(readTaskCandidate(root, task, input).eligible, false);
});

test('expiration, future dates, replacement and corrupt proof bytes cannot qualify', t => {
  const { root, task, input, snapshot } = fixture(t);
  const at = Date.now() - 1_000;
  const prepared = prepareTaskCache(root, [task], snapshot, { runId: 'one', now: at });
  artifact(root);
  const result = run(root, task, input, prepared.tasks[task.id], { at });
  publish(root, task, input, prepared.tasks[task.id], result, 'run-one', at);
  assert.equal(readTaskCandidate(root, task, input, { now: at + TASK_CACHE_TTL_MS }).eligible, false);
  assert.equal(readTaskCandidate(root, task, input, { now: at - 1 }).eligible, false);
  writeFileSync(proofPath(root, task.id), '{"replaced":true}\n', { mode: 0o600 });
  assert.equal(readTaskCandidate(root, task, input).eligible, false);
  writeFileSync(proofPath(root, task.id), '{not json', { mode: 0o600 });
  assert.equal(readTaskCandidate(root, task, input).eligible, false);
});

test('failed runs leave a tombstone and supplied failed execution cannot fall back to cache', t => {
  const { root, task, input, snapshot } = fixture(t);
  const first = prepareTaskCache(root, [task], snapshot, { runId: 'one' }).tasks[task.id];
  artifact(root);
  const passed = run(root, task, input, first);
  publish(root, task, input, first, passed);
  const second = prepareTaskCache(root, [task], snapshot, { runId: 'two', force: true }).tasks[task.id];
  assert.notEqual(second.generation, first.generation);
  const oldProof = readFileSync(proofPath(root, task.id));
  writeFileSync(proofPath(root, task.id), oldProof, { mode: 0o600 });
  assert.equal(readTaskCandidate(root, task, input).eligible, false);
  const failed = run(root, task, input, second, { status: 'failed', runId: 'run-two' });
  assert.equal(readTaskCandidate(root, task, input).reason, 'state-failed');
  assert.throws(() => collectTaskProof(root, task, input, second, failed, { runId: 'run-two' }), /current-run proof/);
});

test('artifact disappearance, byte changes and extra output files invalidate a receipt', t => {
  const { root, task, input, snapshot } = fixture(t);
  const prepared = prepareTaskCache(root, [task], snapshot, { runId: 'one' });
  artifact(root);
  const result = run(root, task, input, prepared.tasks[task.id]);
  publish(root, task, input, prepared.tasks[task.id], result);
  rmSync(join(root, 'artifacts', 'result.txt'));
  assert.equal(readTaskCandidate(root, task, input).eligible, false);
  artifact(root, 'result.txt', 'changed');
  assert.equal(readTaskCandidate(root, task, input).eligible, false);
  writeFileSync(join(root, 'artifacts', 'extra.txt'), 'extra');
  assert.equal(readTaskCandidate(root, task, input).eligible, false);
});

test('evicted Nx output may supply current-run proof, while cached proof does not renew TTL', t => {
  const { root, task, input, snapshot } = fixture(t);
  const at = Date.now() - 1_000;
  const first = prepareTaskCache(root, [task], snapshot, { runId: 'one', now: at });
  artifact(root);
  const passed = run(root, task, input, first.tasks[task.id], { at });
  const publication = publish(root, task, input, first.tasks[task.id], passed, 'run-one', at);
  const originalFinished = publication.summary.actualFinishedAt;
  const reused = prepareTaskCache(root, [task], snapshot, { runId: 'two', now: at + 1 }).tasks[task.id];
  const cached = collectTaskProof(root, task, input, reused, undefined, { runId: 'two', now: at + 1 });
  assert.equal(cached.reused, true);
  assert.equal(publishTaskProof(root, task, input, reused, cached).actualFinishedAt, originalFinished);
  beginTaskExecution(root, task, input, reused, { runId: 'two' });
  artifact(root, 'result.txt', 'rebuilt');
  const result = { name: task.id, status: 'passed', startedAt: at + 10, finishedAt: at + 20, durationMs: 10 };
  const proof = finishTaskExecution(root, task, input, reused, result, { runId: 'two' });
  const evidence = collectTaskProof(root, task, input, reused, { ...result, ...proof }, { runId: 'two', now: at + 21 });
  assert.equal(evidence.reused, false);
  assert.equal(publishTaskProof(root, task, input, reused, evidence).actualFinishedAt, at + 20);
  assert.ok(verifyTaskQualification(root, task, input));
});

test('planning has no side effects and symlinked outputs fail closed', t => {
  const { root, task, input, snapshot } = fixture(t);
  assert.equal(planTaskCache(root, [task], snapshot)[task.id].decision, 'execute');
  assert.equal(readTaskCandidate(root, task, input).eligible, false);
  assert.equal(Boolean(readSafe(statePath(root, task.id))), false);
  const outside = mkdtempSync(join(tmpdir(), 'cogentia-task-cache-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, 'outside.txt'), 'outside');
  symlinkSync(outside, join(root, 'artifacts'));
  assert.throws(() => taskArtifactIdentity(root, task), /symbolic link/);
});
function readSafe(path) {
  try { return readFileSync(path); } catch { return null; }
}

test('shadow rules preserve real proof and require full execution for unknown dependencies', async t => {
  const { shadowTaskPlan } = await import('./verification-plan.mjs');
  const { root, task, input, snapshot } = fixture(t);
  const first = prepareTaskCache(root, [task], snapshot, { runId: 'one' });
  artifact(root);
  const result = run(root, task, input, first.tasks[task.id]);
  publish(root, task, input, first.tasks[task.id], result);
  const before = readFileSync(statePath(root, task.id), 'utf8');
  const proofBefore = readFileSync(proofPath(root, task.id), 'utf8');
  const live = { ...task, id: 'security-live', live: true };
  const definitions = [task, live];
  const inputs = { tasks: { ...snapshot.tasks, [live.id]: { key, definition } } };
  const plan = shadowTaskPlan(root, definitions, inputs);
  assert.equal(plan.authoritative, false);
  assert.deepEqual(plan.tasks.map(item => item.decision), ['reuse', 'execute']);
  assert.equal(shadowTaskPlan(root, definitions, inputs, { force: true }).tasks[0].decision, 'execute');
  for (const uncertainty of [{ unknownFiles: ['unregistered.input'] }, { conservativeReasons: ['dynamic-module-loading: synthetic.ts'] }]) {
    const changed = { tasks: { ...inputs.tasks, [task.id]: { ...input, ...uncertainty } } };
    const conservative = shadowTaskPlan(root, definitions, changed);
    assert.equal(conservative.requiresFullExecution, true);
    assert.ok(conservative.tasks.every(item => item.decision === 'execute'));
  }
  assert.equal(readFileSync(statePath(root, task.id), 'utf8'), before);
  assert.equal(readFileSync(proofPath(root, task.id), 'utf8'), proofBefore);
  writeFileSync(join(root, 'artifacts/result.txt'), 'tampered');
  assert.equal(shadowTaskPlan(root, definitions, inputs).tasks[0].decision, 'execute');
});
