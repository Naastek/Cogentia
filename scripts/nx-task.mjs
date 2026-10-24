#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { closeSync, existsSync, lstatSync, readFileSync, openSync, realpathSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beginTaskExecution, finishTaskExecution, taskEnvName, taskCacheToken } from './verification-task-cache.mjs';
import { artifactFingerprint, cleanTaskBuildOutputs } from './verification-cache.mjs';
import { taskDefinitions } from './verification-tasks.mjs';

const workspaceRoot = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const taskIdPattern = /^[a-z][a-z0-9.-]{0,79}$/;

function fail(message) {
  throw new Error(`Nx task runner: ${message}`);
}

function within(parent, child) {
  const value = relative(parent, child);
  return value === '' || (!value.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && value !== '..' && !isAbsolute(value));
}

function ownedRunDirectory(root, value = process.env.COGENTIA_NX_RUN_DIRECTORY) {
  if (typeof value !== 'string' || !value || !resolve(value).startsWith('/')) fail('COGENTIA_NX_RUN_DIRECTORY must be an absolute verification output directory.');
  const boundaryPath = join(root, 'output', 'verification');
  if (!existsSync(boundaryPath) || !existsSync(value)) fail('the verification output directory must be created by the outer gate.');
  const boundary = realpathSync(boundaryPath);
  const directory = realpathSync(value);
  if (!within(boundary, directory)) fail('COGENTIA_NX_RUN_DIRECTORY is outside output/verification.');
  return directory;
}

function writeJson(path, value) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}

function parseStartedAt(value) {
  if (typeof value !== 'string' || !value) return undefined;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0) return numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function ownedTimingDirectory(root, runDirectory, value) {
  if (!value) return join(runDirectory, 'test-phases');
  if (typeof value !== 'string' || !resolve(value).startsWith('/')) fail('COGENTIA_TEST_TIMINGS_DIRECTORY must be an absolute verification output directory.');
  const boundary = realpathSync(join(root, 'output', 'verification'));
  const candidate = resolve(value);
  const parent = realpathSync(dirname(candidate));
  if (!within(boundary, parent) || !within(boundary, candidate)) fail('COGENTIA_TEST_TIMINGS_DIRECTORY is outside output/verification.');
  return candidate;
}

function resolveTask(root, id) {
  if (!taskIdPattern.test(id)) fail('task id is invalid.');
  const task = taskDefinitions(root).find(candidate => candidate.id === id);
  if (!task) fail(`task ${id} is not registered.`);
  const cwd = resolve(root, task.cwd);
  if (!within(root, cwd) || !existsSync(cwd)) fail(`task ${id} has an invalid working directory.`);
  if (!Array.isArray(task.command) || task.command.length === 0 || task.command.some(value => typeof value !== 'string' || !value)) fail(`task ${id} has an invalid command.`);
  return { ...task, cwd };
}

function signalGroup(child, signal) {
  if (!child?.pid) return;
  try { process.kill(-child.pid, signal); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
}

function pipe(stream, destination, fd) {
  stream.on('data', chunk => {
    destination.write(chunk);
    try { writeSync(fd, chunk); } catch { /* the process output remains authoritative */ }
  });
}

async function waitForGroup(child) {
  const deadline = Date.now() + 30_000;
  while (child?.pid) {
    try { process.kill(-child.pid, 0); }
    catch (error) {
      if (error.code === 'ESRCH') return;
      throw error;
    }
    if (Date.now() >= deadline) {
      signalGroup(child, 'SIGKILL');
      throw new Error(`task process group ${child.pid} did not finish cleanup within 30 seconds.`);
    }
    await new Promise(resolvePromise => setTimeout(resolvePromise, 100));
  }
}

export async function runNxTask({ root = workspaceRoot, id, env = process.env } = {}) {
  root = realpathSync(resolve(root));
  const task = resolveTask(root, id);
  const runDirectory = ownedRunDirectory(root, env.COGENTIA_NX_RUN_DIRECTORY);
  let cacheContext;
  if (env.COGENTIA_TASK_CACHE_PLAN) {
    const path = resolve(env.COGENTIA_TASK_CACHE_PLAN);
    if (path !== join(dirname(runDirectory), 'task-cache-plan.json') || realpathSync(path) !== path || !lstatSync(path).isFile()) fail('cache plan path is unsafe.');
    cacheContext = JSON.parse(readFileSync(path, 'utf8'));
    if (cacheContext.runId !== env.COGENTIA_TASK_CACHE_RUN_ID || !cacheContext.tasks?.[id] || !cacheContext.snapshot?.tasks?.[id]) fail('cache run identity mismatch.');
    const planned = cacheContext.tasks[id];
    if (!task.live && env[taskEnvName(id)] !== taskCacheToken(planned.key, planned.generation)) fail('cache token mismatch.');
  }
  const readyAt = Date.now();
  const entry = { name: task.id, status: 'failed', readyAt, startedAt: readyAt, queueMs: 0, startOffsetMs: 0 };
  const resultPath = join(runDirectory, `${task.id}.json`);
  const logPath = join(runDirectory, `${task.id}.log`);
  const fd = openSync(logPath, 'w', 0o600);
  const command = task.command[0] === 'node' ? process.execPath : task.command[0];
  const commandEnv = { ...env };
  for (const key of Object.keys(commandEnv)) if (/^COGENTIA_(?:NX_|TASK_CACHE_|VERIFICATION_TASK_)/.test(key)) delete commandEnv[key];
  // Nx injects FORCE_COLOR; preserve an explicit no-color environment without
  // making Node emit a warning in every verification subprocess.
  if ('NO_COLOR' in commandEnv) delete commandEnv.FORCE_COLOR;
  if (task.id === 'backend-test') {
    commandEnv.COGENTIA_TEST_TIMINGS_DIRECTORY = ownedTimingDirectory(root, runDirectory, commandEnv.COGENTIA_TEST_TIMINGS_DIRECTORY);
  }
  let child;
  let interrupted = false;
  let interruptSignal;
  let killTimer;
  let cancelPoll;
  const cancelRequested = () => existsSync(join(runDirectory, 'cancel.request'));
  const interrupt = signal => {
    if (interrupted) return;
    interrupted = true;
    interruptSignal = signal;
    try { signalGroup(child, 'SIGTERM'); } catch { /* cleanup failure is reflected by the task result */ }
    // Database-backed tests own their teardown. Give it a full 30 seconds
    // before escalating a cancellation to SIGKILL.
    killTimer = setTimeout(() => { try { signalGroup(child, 'SIGKILL'); } catch { /* already gone */ } }, 30_000);
  };
  const onSigint = () => interrupt('SIGINT');
  const onSigterm = () => interrupt('SIGTERM');
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);
  try {
    if (cancelRequested()) throw new Error('Cancelled before command start.');
    if (cacheContext) beginTaskExecution(root, task, cacheContext.snapshot.tasks[id], cacheContext.tasks[id], { runId: cacheContext.runId });
    cleanTaskBuildOutputs(root, task);
    entry.startedAt = Date.now();
    entry.queueMs = entry.startedAt - readyAt;
    const overallStartedAt = parseStartedAt(env.COGENTIA_NX_RUN_STARTED_AT);
    entry.startOffsetMs = overallStartedAt === undefined ? 0 : Math.max(0, entry.startedAt - overallStartedAt);
    child = spawn(command, task.command.slice(1), {
      cwd: task.cwd,
      env: commandEnv,
      detached: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    cancelPoll = setInterval(() => { if (cancelRequested()) interrupt('outer cancellation'); }, 100);
    if (cancelRequested()) interrupt('outer cancellation');
    pipe(child.stdout, process.stdout, fd);
    pipe(child.stderr, process.stderr, fd);
    const outcome = await new Promise(resolveOutcome => {
      let startError;
      child.once('error', error => { startError = error; });
      child.once('close', (code, signal) => resolveOutcome({ code, signal, startError }));
    });
    if (outcome.startError) throw outcome.startError;
    if (interrupted || outcome.code !== 0 || outcome.signal) {
      throw new Error(interrupted ? `interrupted by ${interruptSignal}` : `exited with ${outcome.signal ?? outcome.code}`);
    }
    if (task.id === 'frontend-build' || task.id === 'backend-build') {
      const side = task.id.slice(0, -'-build'.length);
      const artifacts = artifactFingerprint(root, [side]);
      if (artifacts === null) fail(`${task.id} did not produce verifiable artifacts.`);
      entry.artifacts = artifacts;
    }
    entry.status = 'passed';
    return entry;
  } catch (error) {
    entry.status = 'failed';
    process.stderr.write(`${error.message}\n`);
    throw error;
  } finally {
    clearInterval(cancelPoll);
    try {
      await waitForGroup(child);
      if (cancelRequested()) throw new Error('Cancelled during command cleanup.');
    } catch (error) {
      entry.status = 'failed';
      throw error;
    } finally {
    clearTimeout(killTimer);
    entry.finishedAt = Date.now();
    entry.durationMs = entry.startedAt ? entry.finishedAt - entry.startedAt : 0;
    try {
      if (cacheContext) {
        const proof = finishTaskExecution(root, task, cacheContext.snapshot.tasks[id], cacheContext.tasks[id], entry, { runId: cacheContext.runId });
        if (proof) entry.proofDigest = proof.proofDigest;
      }
    } catch (error) { entry.status = 'failed'; throw error; }
    finally {
      try { writeJson(resultPath, entry); }
      finally {
        closeSync(fd);
        process.removeListener('SIGINT', onSigint);
        process.removeListener('SIGTERM', onSigterm);
      }
    }
    }
  }
}

async function main() {
  if (process.argv.length !== 3) fail('usage: node scripts/nx-task.mjs <registered-task-id>');
  await runNxTask({ id: process.argv[2] });
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
