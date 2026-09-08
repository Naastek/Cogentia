#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  CACHE_VERSION, LIVE_TTL_MS, artifactFingerprint, cacheMatches, cleanCommit,
  dependencyKey, dockerIdentity, fresh, repositoryRoot, sourceFingerprint, toolchain, treeDigest
} from './verification-cache.mjs';

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}
function writeJson(path, value) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}

export async function verify({ root, force = false, freshInstall = false, verifySha } = {}) {
  root = repositoryRoot(root ?? dirname(dirname(fileURLToPath(import.meta.url))));
  const directory = join(root, 'output/verification');
  const receiptPath = join(directory, 'receipt.json');
  const sides = ['frontend', 'backend'].filter(side => existsSync(join(root, side, 'package.json')));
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
  const children = new Set();
  let interrupted = false;
  function signalGroup(child, signal) {
    try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  function interrupt() {
    interrupted = true;
    for (const child of children) {
      signalGroup(child, 'SIGTERM');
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
  // A failed forced run must never leave an older green release receipt behind.
  if (!verifySha) rmSync(receiptPath, { force: true });
  async function stage(name, cmd, args, cwd = root) {
    if (interrupted) throw new Error('Verification interrupted.');
    const entry = { name, startedAt: Date.now(), status: 'running' };
    stages.push(entry);
    console.log(`[start] ${name}`);
    const logPath = join(runDirectory, `${name}.log`);
    const fd = openSync(logPath, 'w', 0o600);
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', fd, fd], detached: true });
    children.add(child);
    let timedOut = false;
    let killTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already exited */ }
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
  }
  async function settle(tasks) {
    const results = await Promise.allSettled(tasks);
    const failures = results.filter(result => result.status === 'rejected');
    if (failures.length) throw new AggregateError(failures.map(result => result.reason), failures.map(result => result.reason.message).join('\n'));
  }
  let status = 'failed';
  try {
    const source = sourceFingerprint(root);
    const runtime = toolchain(root);
    const dependencies = {};
    await settle(sides.map(async side => {
      const path = join(directory, `${side}-dependencies.json`);
      const key = dependencyKey(root, side, runtime);
      const installed = treeDigest(join(root, side, 'node_modules'), { dependencies: true });
      const previous = readJson(path);
      if (freshInstall || installed === null || previous?.key !== key || previous?.installed !== installed) {
        if (verifySha) throw new Error(`${side} dependency receipt is missing or stale; run check-all.sh.`);
        rmSync(path, { force: true });
        // A missing lockfile is a verification failure, never a reason to mutate it.
        await stage(`${side}-install`, 'npm', ['ci', '--no-audit'], join(root, side));
        dependencies[side] = treeDigest(join(root, side, 'node_modules'), { dependencies: true });
        writeJson(path, { key, installed: dependencies[side] });
      } else {
        dependencies[side] = installed;
        console.log(`[reuse] ${side} dependencies (verified file contents)`);
      }
    }));
    const input = { source, runtime, dependencies, docker: dockerIdentity(root) };
    const artifacts = artifactFingerprint(root, sides);
    const builtArtifacts = {};
    const reuse = !force && !freshInstall && cacheMatches(old, input, artifacts);
    if (verifySha) {
      if (!reuse || !fresh(old?.liveCheckedAt, LIVE_TTL_MS)) throw new Error('Verification receipt is missing, changed or expired; run check-all.sh.');
      const finalInput = {
        source: sourceFingerprint(root), runtime: toolchain(root),
        dependencies: Object.fromEntries(sides.map(side => [side, treeDigest(join(root, side, 'node_modules'), { dependencies: true })])),
        docker: dockerIdentity(root)
      };
      const finalArtifacts = artifactFingerprint(root, sides);
      if (!isDeepStrictEqual(finalInput, input) || finalArtifacts !== artifacts
        || !cacheMatches(old, finalInput, finalArtifacts) || !fresh(old?.liveCheckedAt, LIVE_TTL_MS)
        || cleanCommit(root) !== verifySha || existsSync(lock)
        || !isDeepStrictEqual(readJson(receiptPath), old)) throw new Error('Checkout or receipt changed during receipt verification.');
      console.log(`Verified local checks for commit ${verifySha}; receipt: ${receiptPath}`);
      status = 'passed';
      return;
    }
    // Invalidate the aggregate receipt BEFORE any check, so a failed fresh run
    // cannot leave an older green result available for a later release.
    rmSync(receiptPath, { force: true });
    if (reuse) console.log('[reuse] contracts + typecheck/test/build/lint (source, environment, dependencies and artifacts match)');
    await settle(sides.map(async side => {
      if (!reuse) {
        if (side === 'frontend') {
          for (const script of ['verify-architecture', 'verify-ui-contract']) {
            await stage(`${script}-tests`, process.execPath, ['--test', `scripts/${script}.test.mjs`]);
            await stage(script, process.execPath, [`scripts/${script}.mjs`]);
          }
          for (const script of ['require-release-sha', 'npm-audit', 'verification-cache', 'check-all', 'release-plan', 'release-deploy', 'release-verify']) {
            await stage(`${script}-tests`, process.execPath, ['--test', `scripts/${script}.test.mjs`]);
          }
        }
        for (const check of ['typecheck', 'test', 'build', 'lint']) {
          await stage(`${side}-${check}`, 'npm', ['run', check], join(root, side));
          if (check === 'build') {
            builtArtifacts[side] = artifactFingerprint(root, [side]);
            if (builtArtifacts[side] === null) throw new Error(`${side} build produced no verifiable artifacts.`);
          }
        }
      }
      // Live probes always run: browser availability and security advisories can
      // change independently of source. A cache hit is not a network-audit pass.
      if (side === 'frontend') await stage('frontend-e2e', 'npm', ['run', 'e2e'], join(root, side));
      await stage(`${side}-audit`, process.execPath, [join(root, 'scripts/npm-audit.mjs')], join(root, side));
    }));
    if (interrupted || sourceFingerprint(root) !== source || JSON.stringify(toolchain(root)) !== JSON.stringify(runtime)) {
      throw new Error('Source or environment changed during verification; no passing receipt was saved.');
    }
    for (const side of sides) {
      if (treeDigest(join(root, side, 'node_modules'), { dependencies: true }) !== dependencies[side]) {
        throw new Error('Installed dependency contents changed during verification; no passing receipt was saved.');
      }
    }
    const finishedInput = { ...input, docker: dockerIdentity(root) };
    const finishedArtifacts = artifactFingerprint(root, sides);
    if (finishedArtifacts === null || finishedInput.docker === null) throw new Error('Build outputs or PostgreSQL runtime identity are unavailable; no passing receipt was saved.');
    if (reuse && finishedArtifacts !== artifacts) throw new Error('Build outputs changed during cached verification; no passing receipt was saved.');
    if (!reuse && sides.some(side => artifactFingerprint(root, [side]) !== builtArtifacts[side])) throw new Error('Build outputs changed after the build stage; no passing receipt was saved.');
    if (input.docker !== null && input.docker !== finishedInput.docker) throw new Error('Docker identity changed during verification; rerun against the stable environment.');
    // Parallel sides can finish far apart. Preserve the oldest actual live
    // completion, so a long backend run cannot renew earlier browser evidence.
    const liveCheckedAt = Math.min(...stages.filter(entry => entry.name.endsWith('-audit') || entry.name === 'frontend-e2e').map(entry => entry.finishedAt));
    const receipt = {
      version: CACHE_VERSION, status: 'passed', input: finishedInput, artifacts: finishedArtifacts,
      checkedAt: reuse ? old.checkedAt : Date.now(), liveCheckedAt,
      commitSha: cleanCommit(root), stages, reusedChecks: reuse
    };
    writeJson(receiptPath, receipt);
    status = 'passed';
    console.log(`All checks completed. ${reuse ? 'Reused verified checks; live checks passed.' : 'Full checks passed.'}`);
    console.log(`Receipt: ${receiptPath}`);
    if (!fresh(liveCheckedAt, LIVE_TTL_MS)) console.log('Live checks expired during this run; run check-all.sh again to refresh them before --verify-sha. Verified full checks remain reusable.');
  } finally {
    if (!verifySha) {
      writeJson(join(runDirectory, 'timings.json'), { status, startedAt: started, durationMs: Date.now() - started, stages });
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
    else if (arg === '--verify-sha') result.verifySha = args[++index] ?? '';
    else if (arg === '--help') return null;
    else if (!arg.startsWith('-') && !result.root) result.root = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if ('verifySha' in result && (!result.verifySha || result.force || result.freshInstall)) throw new Error('--verify-sha requires a SHA and cannot be combined with --force/--fresh.');
  return result;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = options(process.argv.slice(2));
    if (!args) console.log('Usage: bash scripts/check-all.sh [repository-root] [--force | --fresh | --verify-sha <full-sha>]');
    else await verify(args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
