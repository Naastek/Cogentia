#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runNxTask } from './nx-task.mjs';
import { taskDefinitions } from './verification-tasks.mjs';

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const groups = ['verification', 'frontend', 'backend'];
const phases = ['all', 'install', 'checks'];

// CI groups are execution partitions, not reusable verification or release proof.
// Commands and task membership always come from the canonical registry.
export function ciTaskPlan(root, group) {
  if (!groups.includes(group)) throw new Error('CI group must be verification, frontend or backend.');
  const definitions = taskDefinitions(root);
  const plan = {
    installs: definitions.filter(task => task.kind === 'install' && (group === 'verification' || task.project === group)),
    checks: definitions.filter(task => task.kind !== 'install' && task.project === group)
  };
  validateCiDependencies(plan, definitions);
  return plan;
}

export function validateCiDependencies({ installs, checks }, definitions) {
  const registered = new Map(definitions.map(task => [task.id, task]));
  const installIds = new Set(installs.map(task => task.id));
  const checkIds = new Set(checks.map(task => task.id));
  for (const task of checks) for (const id of task.dependsOn) {
    const dependency = registered.get(id);
    if (!dependency) throw new Error(`CI task ${task.id} has unknown dependency ${id}.`);
    if (dependency.kind === 'install') {
      if (!installIds.has(id)) throw new Error(`CI task ${task.id} requires install ${id} outside its group plan.`);
    } else if (dependency.project !== task.project || !checkIds.has(id)) {
      throw new Error(`CI task ${task.id} has cross-group dependency ${id}; CI groups must be dependency-closed.`);
    }
  }
}

export async function runCiGroup({ root = workspaceRoot, group, phase = 'all', env = process.env, runTask = runNxTask } = {}) {
  if (!phases.includes(phase)) throw new Error('CI phase must be all, install or checks.');
  root = realpathSync(root);
  const { installs, checks } = ciTaskPlan(root, group);
  const directory = join(root, 'output', 'verification', `ci-${group}`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (phase === 'checks') {
    let prepared;
    try { prepared = JSON.parse(readFileSync(join(directory, 'summary-install.json'), 'utf8')); } catch { /* reject below */ }
    // This is only the previous step's status in the same CI job, never release
    // proof. Do not continue after a missing, failed or incomplete install phase.
    if (prepared?.group !== group || prepared.phase !== 'install' || prepared.status !== 'passed'
      || !Array.isArray(prepared.tasks) || prepared.tasks.length !== installs.length
      || !installs.every(task => prepared.tasks.some(entry => entry.name === task.id && entry.status === 'passed'))) {
      throw new Error('CI checks require the completed successful install phase for this group.');
    }
  } else if (phase === 'install') {
    // Invalidate a previous passed step before any asynchronous install work.
    // An interrupted retry must leave running/failed state, never stale success.
    writeFileSync(join(directory, 'summary-install.json'), `${JSON.stringify({ group, phase, status: 'running', tasks: [] })}\n`, { mode: 0o600 });
  }
  const taskEnv = { ...env, COGENTIA_NX_RUN_DIRECTORY: directory };
  // A caller cannot turn this partition into a release qualification publisher.
  for (const key of Object.keys(taskEnv)) {
    if (/^COGENTIA_(?:TASK_CACHE_|VERIFICATION_TASK_)/.test(key)) delete taskEnv[key];
  }
  const entries = [];
  const failed = new Set();
  const skipped = new Set();
  let cancelled = false;
  const onCancel = () => { cancelled = true; };
  process.once('SIGINT', onCancel);
  process.once('SIGTERM', onCancel);
  async function execute(task) {
    if (cancelled) return skip(task);
    console.log(`[ci:start] ${task.id}`);
    try {
      const result = await runTask({ root, id: task.id, env: taskEnv });
      entries.push({ name: task.id, status: 'passed', durationMs: result.durationMs });
      console.log(`[ci:passed] ${task.id}`);
    } catch {
      failed.add(task.id);
      entries.push({ name: task.id, status: 'failed' });
      console.error(`[ci:failed] ${task.id}; see its task log.`);
    }
  }
  function skip(task) {
    skipped.add(task.id);
    entries.push({ name: task.id, status: 'skipped' });
    console.log(`[ci:skipped] ${task.id}`);
  }
  try {
    if (phase !== 'checks') for (const task of installs) await execute(task);
    if (phase !== 'install') {
      const pending = new Map(checks.map(task => [task.id, task]));
      // Every script regression needs all three installed trees. An install
      // failure must not let a partially installed environment appear valid.
      if (failed.size || cancelled) {
        for (const task of pending.values()) skip(task);
        pending.clear();
      }
      while (pending.size) {
        const ready = [...pending.values()].filter(task => task.dependsOn.every(id => !pending.has(id)))
          .sort((a, b) => Number(b.kind === 'audit') - Number(a.kind === 'audit'));
        if (!ready.length) throw new Error('CI group contains a dependency cycle.');
        const task = ready[0];
        pending.delete(task.id);
        if (task.dependsOn.some(id => failed.has(id) || skipped.has(id))) skip(task);
        else await execute(task);
      }
    }
    const summary = { group, phase, status: failed.size || skipped.size || cancelled ? 'failed' : 'passed', tasks: entries };
    writeFileSync(join(directory, `summary-${phase}.json`), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
    console.log(`[ci:${summary.status}] ${group} (${phase}): ${entries.filter(entry => entry.status === 'passed').length} passed, ${failed.size} failed, ${skipped.size} skipped.`);
    return summary;
  } finally {
    process.removeListener('SIGINT', onCancel);
    process.removeListener('SIGTERM', onCancel);
  }
}

async function main() {
  const [group, flag, phase] = process.argv.slice(2);
  if ((flag && flag !== '--phase') || (flag && !phase) || process.argv.length > 5) {
    throw new Error('Usage: node scripts/verification-ci.mjs <verification|frontend|backend> [--phase all|install|checks]');
  }
  const summary = await runCiGroup({ group, phase: phase ?? 'all' });
  if (summary.status !== 'passed') process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
