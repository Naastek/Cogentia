import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync
} from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { treeDigest } from './verification-cache.mjs';

export const TASK_CACHE_VERSION = 1;
export const TASK_CACHE_TTL_MS = 4 * 60 * 60 * 1000;

const taskIdPattern = /^[a-z][a-z0-9.-]{0,79}$/;
const stateNames = new Set(['invalid', 'running', 'passed', 'failed']);

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function fail(message) {
  throw new Error(`Verification task cache: ${message}`);
}

function canonicalRoot(root) {
  const value = resolve(root);
  const stat = lstatOrNull(value);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) fail('root must be a real directory.');
  return value;
}

function lstatOrNull(path) {
  try { return lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function assertTask(task) {
  if (!task || typeof task !== 'object' || !taskIdPattern.test(task.id)) fail('task id is invalid.');
  return task;
}

function assertInput(input) {
  if (!input || typeof input !== 'object' || !isHash(input.key) || !isHash(input.definition)) fail('task input is invalid.');
  return input;
}

function isHash(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function within(root, path) {
  const value = relative(root, path);
  return value === '' || (!value.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && value !== '..' && !isAbsolute(value));
}

function taskDirectories(root) {
  return {
    verification: join(root, 'output', 'verification'),
    state: join(root, 'output', 'verification', 'task-state'),
    proofs: join(root, 'output', 'verification', 'task-proofs')
  };
}

function assertExistingDirectory(root, directory) {
  if (!within(root, directory)) fail('cache path is outside the checkout.');
  const stat = lstatOrNull(directory);
  if (!stat) return false;
  if (stat.isSymbolicLink() || !stat.isDirectory()) fail('cache directory is unsafe.');
  return true;
}

function assertCacheParents(root, target, { create = false } = {}) {
  const { verification, state, proofs } = taskDirectories(root);
  const isState = target === state || target.startsWith(`${state}/`);
  const isProof = target === proofs || target.startsWith(`${proofs}/`);
  if (!isState && !isProof) fail('cache target is outside the task cache.');
  for (const directory of [join(root, 'output'), verification, isState ? state : proofs]) {
    if (assertExistingDirectory(root, directory)) continue;
    if (!create) return false;
    mkdirSync(directory, { recursive: false, mode: 0o700 });
    chmodSync(directory, 0o700);
  }
  return true;
}

function cacheFile(root, id, kind) {
  if (!taskIdPattern.test(id)) fail('task id is invalid.');
  const directory = kind === 'state' ? taskDirectories(root).state : taskDirectories(root).proofs;
  const path = join(directory, `${id}.json`);
  if (!within(directory, path)) fail('cache filename is unsafe.');
  return path;
}

export function statePath(root, id) {
  root = canonicalRoot(root);
  return cacheFile(root, id, 'state');
}

export function proofPath(root, id) {
  root = canonicalRoot(root);
  return cacheFile(root, id, 'proof');
}

export function taskEnvName(id) {
  if (!taskIdPattern.test(id)) fail('task id is invalid.');
  return `COGENTIA_VERIFICATION_TASK_${digest(id).toUpperCase()}`;
}

export function taskCacheToken(key, generation) {
  if (!isHash(key) || typeof generation !== 'string' || !generation) fail('cache token input is invalid.');
  return digest(`${key}\0${generation}`);
}

function readRaw(root, path) {
  if (!assertCacheParents(root, path)) return null;
  const stat = lstatOrNull(path);
  if (!stat) return null;
  if (stat.isSymbolicLink() || !stat.isFile() || (stat.mode & 0o077) !== 0) fail('cache file is unsafe.');
  return readFileSync(path);
}

function readJson(root, path) {
  const raw = readRaw(root, path);
  if (!raw) return null;
  try { return { value: JSON.parse(raw.toString('utf8')), raw, digest: digest(raw) }; }
  catch { return null; }
}

function writeJson(root, path, value) {
  assertCacheParents(root, path, { create: true });
  const existing = lstatOrNull(path);
  if (existing?.isSymbolicLink() || (existing && !existing.isFile())) fail('cache file is unsafe.');
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: 'wx' });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
    chmodSync(path, 0o600);
  } finally {
    const temporaryStat = lstatOrNull(temporary);
    if (temporaryStat) rmSync(temporary, { force: true });
  }
}

function removeProof(root, id) {
  const path = cacheFile(root, id, 'proof');
  if (!assertCacheParents(root, path)) return;
  const stat = lstatOrNull(path);
  if (!stat) return;
  if (stat.isSymbolicLink() || !stat.isFile()) fail('cache proof is unsafe.');
  rmSync(path, { force: true });
}

function canonicalOutputs(root, task) {
  if (!Array.isArray(task.outputs)) fail(`task ${task.id} outputs are invalid.`);
  const outputs = [];
  const seen = new Set();
  for (const output of task.outputs) {
    if (typeof output !== 'string' || !output || output.includes('\\') || isAbsolute(output)
      || output === '.' || output.startsWith('./') || output.split('/').some(part => !part || part === '.' || part === '..')) {
      fail(`task ${task.id} has a non-canonical output path.`);
    }
    const path = resolve(root, output);
    if (!within(root, path) || seen.has(output)) fail(`task ${task.id} has an unsafe output path.`);
    seen.add(output);
    outputs.push([output, path]);
  }
  return outputs.sort(([a], [b]) => a.localeCompare(b));
}

function outputDigest(path) {
  function rejectLinks(current) {
    const stat = lstatOrNull(current);
    if (!stat) return false;
    if (stat.isSymbolicLink()) fail("artifact output contains a symbolic link.");
    if (stat.isFile()) return true;
    if (stat.isDirectory()) return readdirSync(current).sort().every(child => rejectLinks(join(current, child)));
    fail("artifact output contains an unsupported filesystem entry.");
  }
  if (!rejectLinks(path)) return null;
  return treeDigest(path);
}

/** Returns per-output content identities. It never writes or follows links. */
export function taskArtifactIdentity(root, task) {
  root = canonicalRoot(root);
  assertTask(task);
  if (task.live) return {};
  const artifacts = {};
  for (const [name, path] of canonicalOutputs(root, task)) {
    const identity = outputDigest(path);
    if (identity === null) return null;
    artifacts[name] = identity;
  }
  return artifacts;
}

function validBase(value, task, input) {
  return value && typeof value === 'object' && value.version === TASK_CACHE_VERSION
    && value.id === task.id && value.key === input.key && value.definition === input.definition
    && typeof value.generation === 'string' && Boolean(value.generation) && stateNames.has(value.status);
}

function finiteAt(value) {
  return Number.isFinite(value) && value >= 0;
}

function validProof(value, task, input, generation, now, artifacts) {
  if (!value || typeof value !== 'object' || value.version !== TASK_CACHE_VERSION || value.id !== task.id
    || value.inputKey !== input.key || value.definition !== input.definition || value.generation !== generation
    || typeof value.runId !== 'string' || !value.runId || value.status !== 'passed'
    || !finiteAt(value.actualStartedAt) || !finiteAt(value.actualFinishedAt)
    || value.actualFinishedAt < value.actualStartedAt || !finiteAt(value.actualDurationMs)
    || value.actualDurationMs !== value.actualFinishedAt - value.actualStartedAt
    || value.actualFinishedAt > now || now - value.actualFinishedAt >= TASK_CACHE_TTL_MS) return false;
  try {
    return isDeepStrictEqual(value.artifacts, artifacts);
  } catch { return false; }
}

function candidate(root, task, input, now) {
  const stateData = readJson(root, cacheFile(root, task.id, 'state'));
  if (!stateData) return { eligible: false, reason: 'state-missing' };
  const state = stateData.value;
  if (!validBase(state, task, input)) return { eligible: false, reason: 'state-invalid' };
  if (state.status !== 'passed') return { eligible: false, reason: `state-${state.status}` };
  if (!isHash(state.proofDigest) || !finiteAt(state.actualFinishedAt) || state.actualFinishedAt > now
    || now - state.actualFinishedAt >= TASK_CACHE_TTL_MS) return { eligible: false, reason: 'state-expired-or-invalid' };
  const proofData = readJson(root, cacheFile(root, task.id, 'proof'));
  if (!proofData) return { eligible: false, reason: 'proof-missing-or-corrupt' };
  if (proofData.digest !== state.proofDigest) return { eligible: false, reason: 'proof-digest-mismatch' };
  let artifacts;
  try { artifacts = taskArtifactIdentity(root, task); }
  catch { return { eligible: false, reason: 'artifacts-invalid' }; }
  if (artifacts === null) return { eligible: false, reason: 'artifacts-missing' };
  const proofValid = validProof(proofData.value, task, input, state.generation, now, artifacts);
  if (!proofValid || !isDeepStrictEqual(proofData.value.artifacts, artifacts)
    || proofData.value.actualFinishedAt !== state.actualFinishedAt) return { eligible: false, reason: 'proof-invalid-or-artifacts-changed' };
  return { eligible: true, reason: 'valid-task-proof', state, proof: proofData.value, proofDigest: proofData.digest, stateDigest: stateData.digest };
}

/** Read-only eligibility check. Missing or malformed cache files are never repaired here. */
export function readTaskCandidate(root, task, input, { now = Date.now() } = {}) {
  root = canonicalRoot(root);
  assertTask(task); assertInput(input);
  if (task.live) return { eligible: false, reason: 'always-live' };
  if (!finiteAt(now)) fail('now is invalid.');
  try { return candidate(root, task, input, now); }
  catch { return { eligible: false, reason: 'cache-unsafe-or-unreadable' }; }
}

function definitionsById(definitions) {
  if (!Array.isArray(definitions)) fail('task definitions are invalid.');
  const values = new Map();
  for (const task of definitions) {
    assertTask(task);
    if (values.has(task.id)) fail('task definitions contain a duplicate id.');
    values.set(task.id, task);
  }
  return values;
}

function inputFor(snapshot, id) {
  const input = snapshot?.tasks?.[id];
  assertInput(input);
  return input;
}

/** Read-only execution decision for cacheable (non-install) tasks. */
export function planTaskCache(root, definitions, snapshot, { force = false, freshInstall = false, now = Date.now() } = {}) {
  root = canonicalRoot(root);
  if (!finiteAt(now)) fail('now is invalid.');
  const plan = {};
  for (const task of definitionsById(definitions).values()) {
    if (task.kind === 'install') continue;
    const input = inputFor(snapshot, task.id);
    if (task.live) { plan[task.id] = { id: task.id, decision: 'execute', reason: 'always-live' }; continue; }
    const found = readTaskCandidate(root, task, input, { now });
    const reusable = !force && !freshInstall && found.eligible;
    plan[task.id] = { id: task.id, decision: reusable ? 'reuse' : 'execute',
      reason: reusable ? 'valid-task-proof' : force ? 'forced' : freshInstall ? 'fresh-install' : found.reason,
      ...(reusable ? { generation: found.state.generation, proofDigest: found.proofDigest, stateDigest: found.stateDigest, actualFinishedAt: found.proof.actualFinishedAt } : {}) };
  }
  return plan;
}

function invalidState(task, input, generation) {
  return { version: TASK_CACHE_VERSION, id: task.id, key: input.key, definition: input.definition, generation, status: 'invalid' };
}

/** Prepares independent state only; it never touches task business outputs. */
export function prepareTaskCache(root, definitions, snapshot, { force = false, freshInstall = false, runId, now = Date.now() } = {}) {
  root = canonicalRoot(root);
  if (typeof runId !== 'string' || !runId || !finiteAt(now)) fail('run preparation is invalid.');
  // Create the shared proof directory before parallel task runners finish.
  // Each child writes its own proof, but a first-writer mkdir race would fail
  // otherwise successful tasks. Keep the same symlink/directory checks.
  assertCacheParents(root, taskDirectories(root).proofs, { create: true });
  const tasks = {};
  for (const task of definitionsById(definitions).values()) {
    if (task.kind === 'install') continue;
    const input = inputFor(snapshot, task.id);
    if (task.live) {
      tasks[task.id] = { id: task.id, key: input.key, definition: input.definition, generation: null, requiresExecution: true, reason: 'always-live' };
      continue;
    }
    const found = readTaskCandidate(root, task, input, { now });
    if (!force && !freshInstall && found.eligible) {
      tasks[task.id] = { id: task.id, key: input.key, definition: input.definition, generation: found.state.generation,
        requiresExecution: false, reason: 'valid-task-proof', expectedProofDigest: found.proofDigest,
        expectedStateDigest: found.stateDigest, expectedFinishedAt: found.proof.actualFinishedAt };
      continue;
    }
    const generation = randomUUID();
    writeJson(root, cacheFile(root, task.id, 'state'), invalidState(task, input, generation));
    tasks[task.id] = { id: task.id, key: input.key, definition: input.definition, generation,
      requiresExecution: true, reason: force ? 'forced' : freshInstall ? 'fresh-install' : found.reason };
  }
  return { version: TASK_CACHE_VERSION, runId, tasks };
}

function stateForExecution(root, task, input, entry, runId) {
  if (!entry || entry.id !== task.id || entry.key !== input.key || entry.definition !== input.definition
    || typeof entry.generation !== 'string' || !entry.generation || typeof runId !== 'string' || !runId) fail('execution entry is invalid.');
  const current = readJson(root, cacheFile(root, task.id, 'state'));
  if (!current?.value || !validBase(current.value, task, input) || current.value.generation !== entry.generation) fail('state changed before execution.');
  return current;
}

/** Starts an execution generation, explicitly revoking any prior stable proof. */
export function beginTaskExecution(root, task, input, entry, { runId } = {}) {
  root = canonicalRoot(root);
  assertTask(task); assertInput(input);
  if (task.live) return null;
  stateForExecution(root, task, input, entry, runId);
  writeJson(root, cacheFile(root, task.id, 'state'), { ...invalidState(task, input, entry.generation), status: 'running', runId });
  removeProof(root, task.id);
  return { generation: entry.generation, runId };
}

function validRunEntry(task, runEntry, now) {
  return runEntry && runEntry.name === task.id && ['passed', 'failed'].includes(runEntry.status)
    && finiteAt(runEntry.startedAt) && finiteAt(runEntry.finishedAt) && runEntry.finishedAt >= runEntry.startedAt
    && runEntry.finishedAt <= now && finiteAt(runEntry.durationMs)
    && runEntry.durationMs === runEntry.finishedAt - runEntry.startedAt;
}

function failedState(task, input, generation, runId, runEntry) {
  return { ...invalidState(task, input, generation), status: 'failed', runId,
    actualStartedAt: runEntry.startedAt, actualFinishedAt: runEntry.finishedAt, actualDurationMs: runEntry.durationMs };
}

/** Writes only execution proof. Publication is intentionally deferred to the outer gate. */
export function finishTaskExecution(root, task, input, planEntry, runEntry, { runId } = {}) {
  root = canonicalRoot(root);
  assertTask(task); assertInput(input);
  if (task.live) return null;
  const current = stateForExecution(root, task, input, planEntry, runId);
  if (current.value.status !== 'running' || current.value.runId !== runId) fail('task is not running for this run.');
  const now = Date.now();
  if (!validRunEntry(task, runEntry, now)) fail('runner evidence is invalid.');
  if (runEntry.status === 'failed') {
    removeProof(root, task.id);
    writeJson(root, cacheFile(root, task.id, 'state'), failedState(task, input, planEntry.generation, runId, runEntry));
    return null;
  }
  let artifacts;
  try { artifacts = taskArtifactIdentity(root, task); }
  catch (error) {
    removeProof(root, task.id);
    writeJson(root, cacheFile(root, task.id, 'state'), failedState(task, input, planEntry.generation, runId, runEntry));
    throw error;
  }
  if (artifacts === null) {
    removeProof(root, task.id);
    writeJson(root, cacheFile(root, task.id, 'state'), failedState(task, input, planEntry.generation, runId, runEntry));
    fail('passed task has missing artifacts.');
  }
  const proof = { version: TASK_CACHE_VERSION, id: task.id, inputKey: input.key, definition: input.definition,
    generation: planEntry.generation, runId, actualStartedAt: runEntry.startedAt,
    actualFinishedAt: runEntry.finishedAt, actualDurationMs: runEntry.durationMs, status: 'passed', artifacts };
  writeJson(root, cacheFile(root, task.id, 'proof'), proof);
  const written = readJson(root, cacheFile(root, task.id, 'proof'));
  if (!written || !isDeepStrictEqual(written.value, proof)) fail('proof could not be written safely.');
  return { proof, proofDigest: written.digest };
}

function evidenceForCurrentRun(root, task, input, planEntry, runEntry, runId, now) {
  if (!runEntry || runEntry.status !== 'passed' || !isHash(runEntry.proofDigest)) return null;
  const stateData = readJson(root, cacheFile(root, task.id, 'state'));
  const proofData = readJson(root, cacheFile(root, task.id, 'proof'));
  if (!stateData || !proofData || proofData.digest !== runEntry.proofDigest
    || !validBase(stateData.value, task, input) || stateData.value.generation !== planEntry.generation
    || stateData.value.status !== 'running' || stateData.value.runId !== runId) return null;
  let artifacts;
  try { artifacts = taskArtifactIdentity(root, task); } catch { return null; }
  if (artifacts === null) return null;
  const valid = validProof(proofData.value, task, input, planEntry.generation, now, artifacts);
  if (!valid || proofData.value.runId !== runId || !isDeepStrictEqual(proofData.value.artifacts, artifacts)) return null;
  return { proof: proofData.value, proofDigest: proofData.digest, stateDigest: stateData.digest, reused: false, artifacts };
}

/** Collects proof after Nx and distinguishes recovered cache from this run's execution. */
export function collectTaskProof(root, task, input, planEntry, runEntry, { runId, now = Date.now() } = {}) {
  root = canonicalRoot(root);
  assertTask(task); assertInput(input);
  if (task.live) return null;
  if (!planEntry || planEntry.id !== task.id || planEntry.key !== input.key || planEntry.definition !== input.definition) fail('plan entry is invalid.');
  if (!finiteAt(now)) fail('now is invalid.');
  const current = evidenceForCurrentRun(root, task, input, planEntry, runEntry, runId, now);
  if (current) return current;
  if (runEntry !== undefined) fail("current-run proof is invalid.");
  if (planEntry.requiresExecution) fail('task requires current-run proof.');
  const cached = readTaskCandidate(root, task, input, { now });
  if (!cached.eligible || cached.proofDigest !== planEntry.expectedProofDigest || cached.stateDigest !== planEntry.expectedStateDigest
    || cached.proof.actualFinishedAt !== planEntry.expectedFinishedAt) fail('cached task proof is unavailable or changed.');
  return { proof: cached.proof, proofDigest: cached.proofDigest, stateDigest: cached.stateDigest, reused: true, artifacts: cached.proof.artifacts };
}

function qualificationSummary(candidate) {
  return { inputKey: candidate.proof.inputKey, definition: candidate.proof.definition, generation: candidate.proof.generation,
    proofDigest: candidate.proofDigest, stateDigest: candidate.stateDigest, actualFinishedAt: candidate.proof.actualFinishedAt };
}

/** Binds a stable proof to passed state only after global verification has succeeded. */
export function publishTaskProof(root, task, input, planEntry, evidence) {
  root = canonicalRoot(root);
  assertTask(task); assertInput(input);
  if (task.live) return null;
  if (!planEntry || !evidence || evidence.proof?.id !== task.id || !isHash(evidence.proofDigest) || !isHash(evidence.stateDigest)) fail('publication evidence is invalid.');
  const stateData = readJson(root, cacheFile(root, task.id, 'state'));
  const proofData = readJson(root, cacheFile(root, task.id, 'proof'));
  if (!stateData || !proofData || stateData.digest !== evidence.stateDigest || proofData.digest !== evidence.proofDigest
    || !isDeepStrictEqual(proofData.value, evidence.proof) || !validBase(stateData.value, task, input)
    || stateData.value.generation !== planEntry.generation) fail('task cache changed before publication.');
  let artifacts;
  try { artifacts = taskArtifactIdentity(root, task); } catch { fail('artifacts changed before publication.'); }
  if (artifacts === null || !isDeepStrictEqual(artifacts, proofData.value.artifacts)) fail('artifacts changed before publication.');
  if (evidence.reused) {
    const found = readTaskCandidate(root, task, input);
    if (!found.eligible || found.proofDigest !== evidence.proofDigest || found.stateDigest !== evidence.stateDigest) fail('cached task is no longer qualified.');
    return qualificationSummary(found);
  }
  if (stateData.value.status !== 'running' || stateData.value.runId !== proofData.value.runId) fail('task is not awaiting publication.');
  writeJson(root, cacheFile(root, task.id, 'state'), { version: TASK_CACHE_VERSION, id: task.id, key: input.key, definition: input.definition,
    generation: planEntry.generation, status: 'passed', runId: proofData.value.runId,
    actualStartedAt: proofData.value.actualStartedAt, actualFinishedAt: proofData.value.actualFinishedAt,
    actualDurationMs: proofData.value.actualDurationMs, proofDigest: evidence.proofDigest });
  const found = readTaskCandidate(root, task, input);
  if (!found.eligible || found.proofDigest !== evidence.proofDigest) fail('published task proof did not qualify.');
  return qualificationSummary(found);
}

/** Read-only qualification used by verify-sha after re-reading every cache file. */
export function verifyTaskQualification(root, task, input, { now = Date.now() } = {}) {
  const found = readTaskCandidate(root, task, input, { now });
  return found.eligible ? qualificationSummary(found) : null;
}
