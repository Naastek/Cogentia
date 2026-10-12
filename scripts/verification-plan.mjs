import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { artifactFingerprint, cacheMatches, dependencyKey, digest, dockerIdentity, repositoryRoot, sourceManifest, toolchain, treeDigest } from './verification-cache.mjs';
import { changedInputFiles, createInputSnapshot } from './verification-inputs.mjs';
import { planTaskCache, readTaskCandidate } from './verification-task-cache.mjs';
import { taskDefinitions } from './verification-tasks.mjs';

function readJson(path) { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } }

function prerequisiteDecision(task, state, dependencies, dependencyDecisions, runtime, docker) {
  const domains = state.dependencyDomains ?? [];
  const missingDependencies = domains.filter(domain => dependencies[domain] === null);
  if (missingDependencies.length) return { decision: 'unknown', reason: `dependency-identity-unknown: ${missingDependencies.join(',')}` };
  if (!runtime) return { decision: 'unknown', reason: 'toolchain-unknown' };
  if (task.environment.includes('postgres') && !docker) return { decision: 'unknown', reason: 'docker-identity-unknown' };
  const pendingDependencies = domains.filter(domain => dependencyDecisions[domain] !== 'reuse');
  if (pendingDependencies.length) return { decision: 'execute', reason: `dependency-install-required: ${pendingDependencies.join(',')}` };
  return null;
}

/** Read-only: no directory creation, installation, artifact restoration or service startup. */
export function planVerification(root, { engine = 'legacy', force = false, freshInstall = false } = {}) {
  root = repositoryRoot(root);
  const directory = join(root, 'output/verification');
  const previous = readJson(join(directory, 'receipt.json'));
  const definitions = taskDefinitions(root);
  const sides = ['frontend', 'backend'].filter(side => existsSync(join(root, side, 'package.json')));
  const domains = [...(existsSync(join(root, 'package.json')) ? ['root'] : []), ...sides];
  const manifest = sourceManifest(root);
  let runtime = null;
  try { runtime = toolchain(root); } catch { /* Missing tools stay unknown. */ }
  const dependencies = {};
  const dependencyDecisions = {};
  for (const domain of domains) {
    const side = domain === 'root' ? '' : domain;
    const receipt = readJson(join(directory, `${domain}-dependencies.json`));
    try {
      const installed = treeDigest(join(root, side, 'node_modules'), { dependencies: true });
      dependencies[domain] = installed;
      dependencyDecisions[domain] = freshInstall ? 'execute' : !runtime ? 'unknown'
        : installed !== null && receipt?.installed === installed && receipt?.key === dependencyKey(root, side, runtime) ? 'reuse' : 'execute';
    } catch { dependencies[domain] = null; dependencyDecisions[domain] = 'unknown'; }
  }
  const docker = dockerIdentity(root);
  const input = { source: digest(JSON.stringify(manifest)), runtime, dependencies, docker, engine };
  let artifacts = null;
  try { artifacts = artifactFingerprint(root, sides); } catch { /* Cannot claim a reusable artifact. */ }
  const snapshot = createInputSnapshot(root, { manifest, runtime, dependencies, docker });
  const changedFiles = changedInputFiles(previous?.inputSnapshot?.files, snapshot.files);
  const aggregateReusable = !force && !freshInstall && runtime !== null
    && Object.values(dependencyDecisions).every(value => value === 'reuse')
    && definitions.filter(task => !task.live && task.kind !== 'install').every(task => readTaskCandidate(root, task, snapshot.tasks[task.id]).eligible)
    && cacheMatches(previous, input, artifacts)
    && JSON.stringify(previous?.inputSnapshot) === JSON.stringify(snapshot);
  const taskCache = engine === 'nx' ? planTaskCache(root, definitions, snapshot, { force, freshInstall }) : null;
  const tasks = definitions.map(task => {
    const state = snapshot.tasks[task.id];
    const before = previous?.inputSnapshot?.tasks?.[task.id];
    const matchedFiles = changedFiles.filter(name => state.files.includes(name) || before?.files.includes(name));
    let decision = task.live ? 'execute' : aggregateReusable ? 'reuse' : 'execute';
    let reason = task.live ? 'always-live' : aggregateReusable ? 'valid-aggregate-receipt' : force || freshInstall ? 'forced-full-execution' : 'aggregate-invalid; task-cache-disabled';
    let historicalDurationMs = previous?.stages?.find(stage => stage.name === task.id)?.durationMs ?? null;
    if (task.kind === 'install') {
      const domain = task.cwd === '.' ? 'root' : task.cwd;
      decision = dependencyDecisions[domain] ?? 'unknown';
      reason = decision === 'reuse' ? 'installed-contents-match' : decision === 'unknown' ? 'dependency-identity-unknown' : 'missing-or-changed-dependency-receipt';
    } else if (engine === 'nx') {
      const cacheEntry = taskCache[task.id];
      decision = cacheEntry.decision;
      reason = cacheEntry.reason;
      const candidate = task.live ? null : readTaskCandidate(root, task, state);
      historicalDurationMs = candidate?.eligible ? candidate.proof.actualDurationMs : null;
      const prerequisite = prerequisiteDecision(task, state, dependencies, dependencyDecisions, runtime, docker);
      if (prerequisite) ({ decision, reason } = prerequisite);
    } else if ((!runtime || (task.environment.includes('postgres') && !docker)) && task.kind !== 'install') {
      decision = 'unknown';
      reason += !runtime ? '; toolchain-unknown' : '; docker-identity-unknown';
    }
    return { id: task.id, command: task.command, cwd: task.cwd, dependsOn: task.dependsOn,
      decision, reason, inputChanged: before ? state.key !== before.key : null,
      matchedFiles, unknownFiles: state.unknownFiles, conservativeReasons: state.conservativeReasons,
      historicalDurationMs };
  });
  const missingDependencyIdentities = engine === 'nx'
    ? domains.filter(domain => dependencies[domain] === null).map(domain => `${domain}-dependencies`)
    : [];
  return { version: 1, engine, readOnly: true, taskCacheEnabled: engine === 'nx', running: existsSync(join(directory, 'running.lock')),
    aggregateReusable, missing: [...(!runtime ? ['toolchain'] : []), ...(!docker ? ['docker-identity'] : []),
      ...missingDependencyIdentities, ...(!previous?.inputSnapshot ? ['prior-input-manifest'] : [])], changedFiles, tasks };
}

export function formatPlan(plan) {
  return [`Verification plan (${plan.engine}; read-only; task cache ${plan.taskCacheEnabled ? 'enabled' : 'disabled'})`,
    ...plan.tasks.map(task => `${task.decision.padEnd(7)} ${task.id}: ${task.reason}; changed=${task.matchedFiles.length}; prior=${task.historicalDurationMs === null ? 'unknown' : `${(task.historicalDurationMs / 1000).toFixed(1)}s`}`),
    ...(plan.missing.length ? [`Unknown: ${plan.missing.join(', ')}`] : [])].join('\n');
}

/** Observation only: never prepares/publishes proof or chooses what the actual gate executes. */
export function shadowTaskPlan(root, definitions, snapshot, options = {}) {
  const cache = planTaskCache(root, definitions, snapshot, options);
  const uncertain = definitions.some(task => {
    const input = snapshot.tasks[task.id];
    return !input || input.unknownFiles?.length > 0 || input.conservativeReasons?.length > 0;
  });
  return {
    version: 1, mode: 'shadow', authoritative: false, requiresFullExecution: uncertain,
    tasks: definitions.map(task => {
      if (task.kind === 'install') return { id: task.id, decision: 'observe', reason: 'existing-install-policy' };
      const entry = cache[task.id];
      return { id: task.id,
        decision: uncertain ? 'execute' : entry.decision,
        reason: uncertain ? 'unknown-dependency-full-execution' : entry.reason };
    })
  };
}
