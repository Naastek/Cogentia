#!/usr/bin/env node
import { validateAttestationKey, writeReleaseAttestation, MAX_AGE_MS } from './release-attestation.mjs';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { captureEnvironmentDiagnostic, describeEnvironmentChanges } from './verification-diagnostics.mjs';
import { taskDefinitions } from './verification-tasks.mjs';
import { changedInputFiles, createInputSnapshot } from './verification-inputs.mjs';
import { formatPlan, planVerification, shadowTaskPlan } from './verification-plan.mjs';
import { beginTaskExecution, collectTaskProof, finishTaskExecution, prepareTaskCache, publishTaskProof, taskCacheToken, taskEnvName, verifyTaskQualification } from './verification-task-cache.mjs';
import { nxTasks } from './nx-projects.mjs';
import { dockerProfile, machineProfile, readTestPhases, summarizeStageTimings, taskInventory, testInventory } from './verification-inventory.mjs';
import {
  CACHE_VERSION, LIVE_TTL_MS, artifactFingerprint, cacheMatches, cleanCommit,
  cleanTaskBuildOutputs, command, dependencyContentsForReuse, dependencyKey, digest, dockerIdentity, fresh, repositoryRoot, sourceManifest, toolchain, treeDigest
} from './verification-cache.mjs';

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}
function writeJson(path, value) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}

export async function verify({ root, force = false, freshInstall = false, verifySha, engine, emitAttestation } = {}) {
  root = repositoryRoot(root ?? dirname(dirname(fileURLToPath(import.meta.url))));
  if (emitAttestation) {
    if (verifySha) throw new Error('--emit-attestation requires current live checks; cannot combine with --verify-sha.');
    validateAttestationKey(process.env.RELEASE_ATTESTATION_KEY);
    if (!cleanCommit(root)) throw new Error('--emit-attestation requires a clean committed checkout.');
  }
  const directory = join(root, 'output/verification');
  const receiptPath = join(directory, 'receipt.json');
  const sides = ['frontend', 'backend'].filter(side => existsSync(join(root, side, 'package.json')));
  const domains = [...(existsSync(join(root, 'package.json')) ? ['root'] : []), ...sides];
  const domainDirectory = domain => domain === 'root' ? root : join(root, domain);
  if (engine !== undefined && !['legacy', 'nx'].includes(engine)) throw new Error('--engine must be legacy or nx.');
  if (!sides.length) throw new Error('No frontend/backend package found.');
  if (verifySha && (!/^[a-f0-9]{40}$/.test(verifySha) || cleanCommit(root) !== verifySha)) {
    throw new Error('--verify-sha requires the full SHA of a clean current checkout.');
  }
  if (!verifySha) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = join(directory, 'running.lock');
  if (verifySha) {
    if (existsSync(lock)) throw new Error('Verification is running; wait for its final result.');
  } else {
    try { mkdirSync(lock); } catch { throw new Error(`Verification lock exists: ${lock}. Inspect owner.json and its process before reclaiming an interrupted run.`); }
    writeJson(join(lock, 'owner.json'), { pid: process.pid, root, startedAt: new Date().toISOString() });
  }
  const started = Date.now();
  const stages = [];
  const measurements = [];
  let profile;
  let baseline;
  let environmentDiagnostic;
  let environmentChanges;
  function measure(name, action) {
    const at = performance.now();
    try { return action(); }
    finally { measurements.push({ name, durationMs: performance.now() - at }); }
  }
  const children = new Set();
  let interrupted = false;
  function signalGroup(child, signal) {
    try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  function requestCancellation(child) {
    if (child.cancelDirectory) {
      // Nx kills descendants leaf-first. Let each task stop its own process
      // group and complete database teardown before Nx itself is terminated.
      writeJson(join(child.cancelDirectory, 'cancel.request'), { requestedAt: Date.now() });
    } else signalGroup(child, 'SIGTERM');
  }
  function interrupt() {
    interrupted = true;
    for (const child of children) {
      requestCancellation(child);
      child.interruptTimer = setTimeout(() => signalGroup(child, 'SIGKILL'), 30_000);
    }
  }
  async function waitForGroup(child) {
    const deadline = Date.now() + 30_000;
    while (child.pid) {
      try { process.kill(-child.pid, 0); }
      catch (error) { if (error.code === 'ESRCH') return; throw error; }
      if (Date.now() >= deadline) {
        signalGroup(child, 'SIGKILL');
        throw new Error(`Task process group ${child.pid} did not finish cleanup; inspect its test resources before retrying.`);
      }
      await new Promise(resolvePromise => setTimeout(resolvePromise, 100));
    }
  }
  if (!verifySha) {
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
  }
  const runId = `${new Date().toISOString().replaceAll(':', '-')}-${process.pid}`;
  const runDirectory = join(directory, runId);
  if (!verifySha) mkdirSync(runDirectory, { mode: 0o700 });
  const old = readJson(receiptPath);
  engine ??= verifySha ? (old?.input?.engine ?? 'legacy') : 'legacy';
  // A failed forced run must never leave an older green release receipt behind.
  if (!verifySha) rmSync(receiptPath, { force: true });
  async function stage(name, cmd, args, cwd = root, extraEnvironment = {}) {
    if (interrupted) throw new Error('Verification interrupted.');
    const entry = { name, readyAt: Date.now(), status: 'running' };
    stages.push(entry);
    console.log(`[start] ${name}`);
    const logPath = join(runDirectory, `${name}.log`);
    const fd = openSync(logPath, 'w', 0o600);
    entry.startedAt = Date.now();
    entry.queueMs = entry.startedAt - entry.readyAt;
    entry.startOffsetMs = entry.startedAt - started;
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', fd, fd], detached: true,
      env: { ...process.env, ...extraEnvironment, ...(name === 'backend-test'
        ? { COGENTIA_TEST_TIMINGS_DIRECTORY: join(runDirectory, 'test-phases') } : {}) } });
    if (name === 'nx-execution') child.cancelDirectory = extraEnvironment.COGENTIA_NX_RUN_DIRECTORY;
    children.add(child);
    let timedOut = false;
    let killTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      try { requestCancellation(child); } catch { /* already exited */ }
      killTimer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ } }, 30_000);
    }, 30 * 60_000);
    try {
      await new Promise((resolvePromise, reject) => {
        child.once('error', () => reject(new Error(`${name} could not start; see ${logPath}`)));
        child.once('close', (code, signal) => code === 0 && !timedOut && !interrupted ? resolvePromise()
          : reject(new Error(`${name} failed (${timedOut ? 'timeout' : signal ?? code}); see ${logPath}`)));
      });
      entry.status = 'passed';
    } catch (error) {
      entry.status = 'failed';
      console.error(readFileSync(logPath, 'utf8').slice(-6000));
      throw error;
    } finally {
      clearTimeout(timer);
      clearTimeout(killTimer);
      clearTimeout(child.interruptTimer);
      try { await waitForGroup(child); }
      catch (error) { entry.status = 'failed'; throw error; }
      finally {
        children.delete(child);
        closeSync(fd);
        entry.finishedAt = Date.now();
        entry.durationMs = entry.finishedAt - entry.startedAt;
        console.log(`[${entry.status}] ${name} ${(entry.durationMs / 1000).toFixed(1)}s`);
      }
    }
    return entry;
  }
  async function settle(tasks) {
    const results = await Promise.allSettled(tasks);
    const failures = results.filter(result => result.status === 'rejected');
    if (failures.length) throw new AggregateError(failures.map(result => result.reason), failures.map(result => result.reason.message).join('\n'));
  }
  let status = 'failed';
  try {
    const manifest = measure('source-scan', () => sourceManifest(root));
    const source = digest(JSON.stringify(manifest));
    const runtime = measure('toolchain', () => toolchain(root));
    if (!verifySha) {
      environmentDiagnostic = measure('environment-diagnostic', () => captureEnvironmentDiagnostic(directory));
      environmentChanges = describeEnvironmentChanges(old?.environmentDiagnostic, environmentDiagnostic);
      writeJson(join(runDirectory, 'environment-changes.json'), environmentChanges);
    }
    profile = { ...machineProfile(runtime), docker: verifySha ? undefined : dockerProfile() };
    baseline = { source, engine, commit: command('git', ['rev-parse', 'HEAD'], root), dirty: cleanCommit(root) === null, mode: freshInstall ? 'fresh' : force ? 'force' : old ? 'changed-or-expired' : 'first-run' };
    if (!verifySha) writeJson(join(runDirectory, 'inventory.json'), { ...testInventory(root), tasks: taskInventory(root) });
    const dependencies = {};
    await settle(domains.map(async side => {
      const path = join(directory, `${side}-dependencies.json`);
      const key = dependencyKey(root, side === 'root' ? '' : side, runtime);
      const previous = readJson(path);
      const installed = measure(`${side}-dependency-scan`, () => dependencyContentsForReuse(join(domainDirectory(side), 'node_modules'), { key, previous, freshInstall }));
      if (freshInstall || installed === null || previous?.key !== key || previous?.installed !== installed) {
        if (verifySha) throw new Error(`${side} dependency receipt is missing or stale; run check-all.sh.`);
        rmSync(path, { force: true });
        // A missing lockfile is a verification failure, never a reason to mutate it.
        await stage(`${side}-install`, 'npm', ['ci', '--no-audit'], domainDirectory(side), { NX_DAEMON: 'false', NX_NO_CLOUD: 'true' });
        dependencies[side] = treeDigest(join(domainDirectory(side), 'node_modules'), { dependencies: true });
        writeJson(path, { key, installed: dependencies[side] });
      } else {
        dependencies[side] = installed;
        console.log(`[reuse] ${side} dependencies (verified file contents)`);
      }
    }));
    const input = { source, runtime, dependencies, docker: dockerIdentity(root), engine };
    const inputSnapshot = measure('task-input-scan', () => createInputSnapshot(root, { manifest, ...input }));
    if (!verifySha) writeJson(join(runDirectory, 'input-snapshot.json'), inputSnapshot);
    const artifacts = artifactFingerprint(root, sides);
    const definitions = taskDefinitions(root);
    const cacheable = definitions.filter(task => task.kind !== 'install' && !task.live);
    function qualifications(snapshot) {
      return Object.fromEntries(cacheable.map(task => {
        const value = verifyTaskQualification(root, task, snapshot.tasks[task.id]);
        if (!value) throw new Error(`Task ${task.id} has missing, changed or expired proof; run check-all.sh.`);
        return [task.id, value];
      }));
    }
    const qualified = cacheable.every(task => {
      const current = verifyTaskQualification(root, task, inputSnapshot.tasks[task.id]);
      return current !== null && isDeepStrictEqual(current, old?.taskQualifications?.[task.id]);
    });
    const reuse = !force && !freshInstall && qualified && cacheMatches(old, input, artifacts)
      && isDeepStrictEqual(old?.inputSnapshot, inputSnapshot);
    if (verifySha) {
      if (!reuse || !fresh(old?.liveCheckedAt, LIVE_TTL_MS)) throw new Error('Verification receipt is missing, changed or expired; run check-all.sh.');
      const initialQualifications = qualifications(inputSnapshot);
      if (!isDeepStrictEqual(initialQualifications, old.taskQualifications)) throw new Error('Task qualifications differ from aggregate receipt.');
      const finalManifest = sourceManifest(root);
      const finalInput = {
        source: digest(JSON.stringify(finalManifest)), runtime: toolchain(root),
        dependencies: Object.fromEntries(domains.map(side => [side, treeDigest(join(domainDirectory(side), 'node_modules'), { dependencies: true })])),
        docker: dockerIdentity(root), engine
      };
      const finalArtifacts = artifactFingerprint(root, sides);
      if (!isDeepStrictEqual(finalInput, input) || finalArtifacts !== artifacts
        || !isDeepStrictEqual(createInputSnapshot(root, { manifest: finalManifest, ...finalInput }), inputSnapshot)
        || !cacheMatches(old, finalInput, finalArtifacts) || !fresh(old?.liveCheckedAt, LIVE_TTL_MS)
        || cleanCommit(root) !== verifySha || existsSync(lock)
        || !isDeepStrictEqual(qualifications(inputSnapshot), initialQualifications)
        || !isDeepStrictEqual(readJson(receiptPath), old)) throw new Error('Checkout or receipt changed during receipt verification.');
      console.log(`Verified local checks for commit ${verifySha}; receipt: ${receiptPath}`);
      status = 'passed';
      return;
    }
    // Invalidate the aggregate receipt BEFORE any check, so a failed fresh run
    // cannot leave an older green result available for a later release.
    rmSync(receiptPath, { force: true });
    if (reuse) baseline.mode = 'reuse';
    if (reuse) console.log('[reuse] contracts + typecheck/test/build/lint (source, environment, dependencies and artifacts match)');
    // Shadow observations cannot authorize a skip or modify task qualifications.
    try { writeJson(join(runDirectory, 'shadow-plan.json'), shadowTaskPlan(root, definitions, inputSnapshot, { force, freshInstall })); }
    catch { writeJson(join(runDirectory, 'shadow-plan.json'), { mode: 'shadow', authoritative: false, status: 'unavailable' }); }
    const taskPlan = prepareTaskCache(root, definitions, inputSnapshot, {
      force: force || (engine === 'legacy' && !reuse), freshInstall, runId
    });
    let executionError;
    if (engine === 'nx') {
      const nxDirectory = join(runDirectory, 'nx-tasks');
      mkdirSync(nxDirectory, { mode: 0o700 });
      const expected = nxTasks(root).map(task => task.id).sort();
      const planPath = join(runDirectory, 'task-cache-plan.json');
      writeJson(planPath, { ...taskPlan, snapshot: inputSnapshot });
      const tokens = Object.fromEntries(cacheable.map(task => [taskEnvName(task.id), taskCacheToken(taskPlan.tasks[task.id].key, taskPlan.tasks[task.id].generation)]));
      try {
        await stage('nx-execution', process.execPath, [join(root, 'node_modules/.bin/nx'),
          'run', 'verification:check', ...(force || freshInstall ? ['--skip-nx-cache'] : []), '--parallel=2', '--outputStyle=stream'], root, {
          NX_DAEMON: 'false', NX_NO_CLOUD: 'true', NX_SKIP_REMOTE_CACHE: 'true', NX_LOAD_DOT_ENV_FILES: 'false', NX_CACHE_FAILURES: 'false',
          NX_INTERACTIVE: 'false', NX_CACHE_PROJECT_GRAPH: 'false', NX_NATIVE_COMMAND_RUNNER: 'false', NX_ISOLATE_PLUGINS: 'false',
          COGENTIA_NX_RUN_DIRECTORY: nxDirectory, COGENTIA_NX_RUN_STARTED_AT: String(started),
          COGENTIA_TASK_CACHE_PLAN: planPath, COGENTIA_TASK_CACHE_RUN_ID: runId, ...tokens,
          COGENTIA_TEST_TIMINGS_DIRECTORY: join(runDirectory, 'test-phases')
        });
      } catch (error) { executionError = error; }
      for (const file of readdirSync(nxDirectory).filter(file => file.endsWith('.json')).sort()) {
        const entry = readJson(join(nxDirectory, file));
        if (!entry || !expected.includes(entry.name) || file !== `${entry.name}.json`
          || !['passed', 'failed'].includes(entry.status)
          || !Number.isFinite(entry.startedAt) || !Number.isFinite(entry.finishedAt)
          || entry.startedAt < started || entry.finishedAt < entry.startedAt || entry.finishedAt > Date.now()) {
          throw new Error('Nx task returned invalid execution evidence.');
        }
        stages.push(entry);
      }
    } else {
      const completed = new Set(definitions.filter(task => task.kind === 'install' || (reuse && !task.live)).map(task => task.id));
      const pending = new Map(definitions.filter(task => !completed.has(task.id)).map(task => [task.id, task]));
      const active = new Map();
      const failures = [];
      const failed = new Set();
      async function execute(task) {
        const input = inputSnapshot.tasks[task.id];
        beginTaskExecution(root, task, input, taskPlan.tasks[task.id], { runId });
        cleanTaskBuildOutputs(root, task);
        const [cmd, ...args] = task.command;
        try { await stage(task.id, cmd === 'node' ? process.execPath : cmd, args, join(root, task.cwd)); }
        finally {
          const entry = stages.find(entry => entry.name === task.id);
          if (entry) {
            const evidence = finishTaskExecution(root, task, input, taskPlan.tasks[task.id], entry, { runId });
            if (evidence) entry.proofDigest = evidence.proofDigest;
          }
        }
      }
      while (pending.size || active.size) {
        for (const [id, task] of pending) {
          if (task.dependsOn.some(dependency => failed.has(dependency))) {
            pending.delete(id); failed.add(id); continue;
          }
          if (active.size >= 2 || !task.dependsOn.every(dependency => completed.has(dependency))) continue;
          pending.delete(id);
          const promise = execute(task).then(() => completed.add(id), error => {
            failed.add(id); failures.push(error);
          }).finally(() => active.delete(id));
          active.set(id, promise);
        }
        if (active.size) await Promise.race(active.values());
        else if (pending.size) {
          if ([...pending.values()].some(task => task.dependsOn.some(id => failed.has(id)))) continue;
          throw new Error('Canonical verification DAG has unresolved dependencies or a cycle.');
        }
      }
      if (failures.length) executionError = new AggregateError(failures, failures.map(error => error.message).join('\n'));
    }
    // An audit failure can retain independently completed nonlive work only
    // after the same end-of-run stability checks as a successful aggregate.
    const taskEvidence = Object.fromEntries(cacheable.map(task => [task.id,
      collectTaskProof(root, task, inputSnapshot.tasks[task.id], taskPlan.tasks[task.id],
        stages.find(entry => entry.name === task.id), { runId })]));
    const liveTasks = definitions.filter(task => task.live);
    const liveEntries = liveTasks.map(task => stages.find(entry => entry.name === task.id));
    const failedStages = stages.filter(entry => entry.status !== 'passed' && entry.name !== 'nx-execution');
    if (executionError && (!failedStages.length || failedStages.some(entry => !entry.name.endsWith('-audit')))) throw executionError;
    if (!executionError && liveEntries.some(entry => !entry || entry.status !== 'passed')) throw new Error('Missing current live task evidence.');
    const finalManifest = sourceManifest(root);
    if (interrupted || digest(JSON.stringify(finalManifest)) !== source || JSON.stringify(toolchain(root)) !== JSON.stringify(runtime)) {
      throw new Error(`Source or environment changed during verification; no passing receipt was saved. Changed files: ${changedInputFiles(manifest, finalManifest).join(', ') || '(execution environment)'}`);
    }
    for (const side of domains) {
      if (treeDigest(join(domainDirectory(side), 'node_modules'), { dependencies: true }) !== dependencies[side]) {
        throw new Error('Installed dependency contents changed during verification; no passing receipt was saved.');
      }
    }
    const finishedInput = { ...input, docker: dockerIdentity(root) };
    const finishedSnapshot = measure('final-task-input-scan', () => createInputSnapshot(root, { manifest: finalManifest, ...finishedInput }));
    if (!isDeepStrictEqual(inputSnapshot, finishedSnapshot)) throw new Error('Task inputs changed during verification; no passing receipt was saved.');
    const finishedArtifacts = artifactFingerprint(root, sides);
    if (finishedArtifacts === null || finishedInput.docker === null) throw new Error('Build outputs or PostgreSQL runtime identity are unavailable; no passing receipt was saved.');

    if (input.docker !== null && input.docker !== finishedInput.docker) throw new Error('Docker identity changed during verification; rerun against the stable environment.');
    // Parallel sides can finish far apart. Preserve the oldest actual live
    // completion, so a long backend run cannot renew earlier browser evidence.
    const taskQualifications = Object.fromEntries(cacheable.map(task => [task.id,
      publishTaskProof(root, task, inputSnapshot.tasks[task.id], taskPlan.tasks[task.id], taskEvidence[task.id])]));
    if (executionError) throw executionError;
    const liveCheckedAt = Math.min(...liveEntries.map(entry => entry.finishedAt));
    for (const task of cacheable) {
      const evidence = taskEvidence[task.id];
      if (evidence.reused) stages.push({ name: task.id, status: 'passed', reused: true, durationMs: 0,
        actualDurationMs: evidence.proof.actualDurationMs, actualFinishedAt: evidence.proof.actualFinishedAt });
    }
    const commitSha = cleanCommit(root);
    // State publication performs filesystem writes. Close that window with a
    // fresh independent snapshot before the final aggregate is renamed in place.
    const publicationManifest = sourceManifest(root);
    const publicationInput = {
      source: digest(JSON.stringify(publicationManifest)), runtime: toolchain(root),
      dependencies: Object.fromEntries(domains.map(side => [side, treeDigest(join(domainDirectory(side), 'node_modules'), { dependencies: true })])),
      docker: dockerIdentity(root), engine
    };
    if (interrupted || !isDeepStrictEqual(publicationInput, finishedInput)
      || !isDeepStrictEqual(createInputSnapshot(root, { manifest: publicationManifest, ...publicationInput }), finishedSnapshot)
      || artifactFingerprint(root, sides) !== finishedArtifacts
      || !isDeepStrictEqual(qualifications(finishedSnapshot), taskQualifications)) {
      throw new Error('Inputs, artifacts or task evidence changed during publication; no passing receipt was saved.');
    }
    const receipt = {
      version: CACHE_VERSION, status: 'passed', input: finishedInput, inputSnapshot: finishedSnapshot, artifacts: finishedArtifacts,
      checkedAt: Math.min(...Object.values(taskQualifications).map(value => value.actualFinishedAt)), liveCheckedAt, taskQualifications,
      commitSha, stages, environmentDiagnostic, reusedChecks: cacheable.every(task => taskEvidence[task.id].reused)
    };
    writeJson(receiptPath, receipt);
    if (emitAttestation) {
      if (!commitSha || cleanCommit(root) !== commitSha || !fresh(liveCheckedAt, LIVE_TTL_MS)) throw new Error('Cannot attest changed checkout or expired live evidence.');
      writeReleaseAttestation(emitAttestation, { format: 1, sha: commitSha, input: { source: finishedInput.source, dependencies: finishedInput.dependencies }, live: { canary: 'passed', audit: 'passed' }, issuedAt: new Date(liveCheckedAt).toISOString(), expiresAt: new Date(liveCheckedAt + MAX_AGE_MS).toISOString() }, process.env.RELEASE_ATTESTATION_KEY);
    }
    status = 'passed';
    console.log(`All checks completed. ${reuse ? 'Reused verified checks; live checks passed.' : 'Full checks passed.'}`);
    console.log(`Receipt: ${receiptPath}`);
    if (!fresh(liveCheckedAt, LIVE_TTL_MS)) console.log('Live checks expired during this run; run check-all.sh again to refresh them before --verify-sha. Verified full checks remain reusable.');
  } finally {
    if (!verifySha) {
      writeJson(join(runDirectory, 'timings.json'), { status, startedAt: started, durationMs: Date.now() - started,
        profile, baseline, environmentChanges, measurements, stages, stageSummary: summarizeStageTimings(stages), testPhases: readTestPhases(join(runDirectory, 'test-phases')) });
      console.log(`Total: ${((Date.now() - started) / 1000).toFixed(1)}s; timings: ${join(runDirectory, 'timings.json')}`);
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', interrupt);
      rmSync(lock, { recursive: true, force: true });
    }
  }
}

function options(args) {
  const result = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--force') result.force = true;
    else if (arg === '--fresh') result.freshInstall = true;
    else if (arg === '--plan') result.plan = true;
    else if (arg === '--json') result.json = true;
    else if (arg === '--engine') {
      result.engine = args[++index];
      if (!['legacy', 'nx'].includes(result.engine)) throw new Error('--engine must be legacy or nx.');
    }
    else if (arg === '--emit-attestation') {
      result.emitAttestation = args[++index];
      if (!result.emitAttestation || result.emitAttestation.startsWith('--')) throw new Error('--emit-attestation requires a path.');
    }
    else if (arg === '--verify-sha') result.verifySha = args[++index] ?? '';
    else if (arg === '--help') return null;
    else if (!arg.startsWith('-') && !result.root) result.root = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if ('verifySha' in result && (!result.verifySha || result.force || result.freshInstall)) throw new Error('--verify-sha requires a SHA and cannot be combined with --force/--fresh.');
  if (result.emitAttestation && (result.plan || result.verifySha)) throw new Error('--emit-attestation cannot combine with --plan/--verify-sha.');
  if (result.json && !result.plan) throw new Error('--json requires --plan.');
  if (result.plan && result.verifySha) throw new Error('--plan cannot be combined with --verify-sha.');
  return result;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = options(process.argv.slice(2));
    if (!args) console.log('Usage: bash scripts/check-all.sh [repository-root] [--force | --fresh | --verify-sha <full-sha>] [--engine legacy|nx] [--emit-attestation <path>] [--plan [--json]]');
    else if (args.plan) {
      const plan = planVerification(args.root ?? dirname(dirname(fileURLToPath(import.meta.url))), args);
      console.log(args.json ? JSON.stringify(plan, null, 2) : formatPlan(plan));
    } else await verify(args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
