#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertReleaseState, parseComposeRows, parseContainerState, planRelease, releaseShaPattern, services } from './release-plan.mjs';
import { createReleaseTimer } from './release-timing.mjs';
import { readDeploymentBaseline } from './release-maintenance.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const sha = process.env.COGENTIA_RELEASE_SHA;
const sourceRoot = process.env.COGENTIA_RELEASE_REPOSITORY;
const options = process.argv.slice(2);
let scope = 'auto';
let planOnly = false;
let scopeProvided = false;
let recover = false;
let bootstrap = false;
for (let index = 0; index < options.length; index++) {
  if (options[index] === '--scope' && options[index + 1] && !scopeProvided) {
    scope = options[++index]; scopeProvided = true;
  }
  else if (options[index] === '--bootstrap' && !bootstrap) bootstrap = true;
  else if (options[index] === '--recover' && !recover) recover = true;
  else if (options[index] === '--plan-only' && !planOnly) planOnly = true;
  else throw new Error('Usage: staging-release-up.sh <full-sha> [--scope auto|frontend|backend|all] [--plan-only] [--recover | --bootstrap]');
}

function run(command, args, { cwd = root, env = {}, timeout = 60_000, inherit = false } = {}) {
  const result = spawnSync(command, args, {
    cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout,
    stdio: inherit ? 'inherit' : 'pipe', maxBuffer: 16 * 1024 * 1024
  });
  // Command output can contain resolved configuration or credentials. Keep
  // captured failure diagnostics generic; interactive build output is separate.
  if (result.error || result.status !== 0) throw new Error(`${command.split('/').at(-1)} ${args[0] ?? ''} failed (${result.error?.code ?? result.status}).`);
  return result.stdout?.trim() ?? '';
}

function hashFile(path) { return createHash('sha256').update(readFileSync(path)).digest('hex'); }
function writeRecord(path, record) {
  writeFileSync(`${path}.tmp`, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

let lockDirectory;
let recordPath;
let record;
const timing = createReleaseTimer();
const finishPreflight = timing.start('deploy-preflight');
try {
  if (!releaseShaPattern.test(sha ?? '') || !sourceRoot ||
      readFileSync(join(root, '.cogentia-release-sha'), 'utf8').trim() !== sha || root === resolve(sourceRoot)) {
    throw new Error('Deployment must run from the wrapper-created immutable archive.');
  }
  if (!['auto', 'all', ...services].includes(scope)) throw new Error('Unknown release scope.');
  if (bootstrap && recover) throw new Error('--bootstrap and --recover cannot be combined.');
  if (bootstrap && !['auto', 'all'].includes(scope)) throw new Error('--bootstrap requires a joint release (--scope all).');
  if (recover && !['auto', 'all'].includes(scope)) throw new Error('--recover requires a joint release (--scope all).');
  if (recover || bootstrap) scope = 'all';
  const envFile = realpathSync(process.env.COGENTIA_DEPLOY_ENV);
  const environmentHash = hashFile(envFile);
  run('bash', [join(root, 'scripts/require-staging-env.sh')]);
  const compose = (args, settings = {}) => run(join(root, 'scripts/compose.sh'), ['--env-file', envFile, '-f', join(root, 'docker-compose.staging.yml'), ...args], settings);
  const configuration = JSON.parse(compose(['config', '--format', 'json']));
  if (!/^[a-z0-9][a-z0-9_-]{0,80}$/.test(configuration.name ?? '')) throw new Error('Compose project identity is invalid.');
  const stateDirectory = join(dirname(envFile), '.cogentia-releases', configuration.name);
  const latestPath = join(stateDirectory, 'latest.json');
  let previousRecord;
  // A fixed host-wide namespace serializes the actual Compose project, even
  // when callers choose different env files or checkout directories.
  if (!planOnly) {
    const candidate = `/tmp/cogentia-release-${configuration.name}.lock`;
    try { mkdirSync(candidate, { mode: 0o700 }); }
    catch { throw new Error('Another deployment lock exists. Verify its owner before removing a stale lock.'); }
    lockDirectory = candidate;
    writeRecord(join(candidate, 'owner.json'), { pid: process.pid, sha, envFile, startedAt: new Date().toISOString() });
    mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  }
  if (existsSync(latestPath)) {
    try { previousRecord = readDeploymentBaseline(latestPath); }
    catch { throw new Error('Previous release state is unreadable or invalid; refusing to infer a release scope.'); }
  }
  let dockerCommand;
  const docker = (args) => {
    if (!dockerCommand) {
      if (process.env.COGENTIA_DOCKER) dockerCommand = process.env.COGENTIA_DOCKER.trim().split(/\s+/);
      else if (spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 10_000 }).status === 0) dockerCommand = ['docker'];
      else dockerCommand = ['sudo', '-n', 'docker'];
    }
    return run(dockerCommand[0], [...dockerCommand.slice(1), ...args]);
  };
  const imageIdentity = (image) => {
    const output = docker(['image', 'inspect', '--format', '{{.Id}}|{{index .Config.Labels "org.opencontainers.image.revision"}}', image]);
    const [id, revision] = output.split('|');
    if (!/^sha256:[0-9a-f]{64}$/.test(id ?? '') || revision !== sha) throw new Error('Built image identity or revision is invalid.');
    return id;
  };
  const state = (env = {}, allowUnhealthyApplications = false, allowMissingApplications = false) => {
    const result = parseContainerState(compose(['ps', '--all', '--format', 'json'], { env }), '', { allowUnhealthyApplications, allowMissingApplications });
    for (const service of ['postgres', ...services]) {
      if (result[service].missing) continue;
      const identity = docker(['container', 'inspect', '--format', '{{.Image}}|{{.Config.Image}}', result[service].id]).split('|');
      const [imageId, image] = identity;
      if (identity.length !== 2 || !/^sha256:[0-9a-f]{64}$/.test(imageId)) throw new Error(`Cannot determine ${service} image identity.`);
      result[service].imageId = imageId.replace(/^sha256:/, '');
      if (!image) throw new Error(`Cannot determine ${service} configured image.`);
      result[service].image = image;
      if (!/^[0-9a-f]{64}$/.test(result[service].imageId)) throw new Error(`Cannot determine ${service} image ID.`);
    }
    return result;
  };
  const assertEmptyEnvironment = () => {
    const rows = parseComposeRows(compose(['ps', '--all', '--format', 'json']));
    if (rows.some(row => ['postgres', ...services].includes(row.Service ?? row.service))) throw new Error('--bootstrap requires all three application services to be absent.');
    const volume = configuration.volumes?.['postgres-data']?.name;
    if (volume !== `${configuration.name}_postgres-data`) throw new Error('Bootstrap PostgreSQL volume identity is invalid.');
    if (docker(['volume', 'ls', '--filter', `name=^${volume}$`, '--format', '{{.Name}}'])) throw new Error('--bootstrap refuses an existing PostgreSQL data volume; use the reviewed recovery/provisioning procedure.');
  };
  if (bootstrap) assertEmptyEnvironment();
  const allowMissingApplications = bootstrap || (recover && previousRecord?.bootstrap === true);
  const current = bootstrap
    ? Object.fromEntries(['postgres', ...services].map(service => [service, { missing: true, id: null, image: null, imageId: null, sha: null }]))
    : state({}, recover, allowMissingApplications);
  const changes = {};
  for (const service of services) {
    if (allowMissingApplications && current[service].missing) { changes[service] = []; continue; }
    if (!releaseShaPattern.test(current[service].sha ?? '')) throw new Error(`${service} has no full release SHA.`);
    // Downgrades and divergent histories need a separately reviewed recovery
    // plan; never infer database compatibility from a successful image build.
    run('git', ['merge-base', '--is-ancestor', current[service].sha, sha], { cwd: sourceRoot });
    changes[service] = run('git', ['diff', '--no-renames', '--name-only', '-z', current[service].sha, sha, '--'], { cwd: sourceRoot }).split('\0').filter(Boolean);
  }
  if (previousRecord && !bootstrap) {
    if (previousRecord.format !== 1 || !previousRecord.environmentHash) throw new Error('Previous release record is invalid.');
    const verifiedBaseline = ['runtime-verified', 'maintenance-verified'].includes(previousRecord.status);
    const baseline = verifiedBaseline ? previousRecord.expected : { ...previousRecord.previous, ...(previousRecord.initializedPostgres ? { postgres: previousRecord.initializedPostgres } : {}) };
    for (const service of ['postgres', ...services]) {
      if (allowMissingApplications && service !== 'postgres' && baseline?.[service]?.missing) continue;
      if (!baseline?.[service]?.id || !baseline[service].image || !baseline[service].imageId ||
          (service !== 'postgres' && !releaseShaPattern.test(baseline[service].sha ?? ''))) throw new Error('Previous release baseline is incomplete.');
    }
    if (recover) {
      run('git', ['merge-base', '--is-ancestor', previousRecord.targetSha, sha], { cwd: sourceRoot });
      if (verifiedBaseline) throw new Error('--recover requires an incomplete or failed release record.');
      assertReleaseState({ ...current, postgres: baseline.postgres }, current);
      for (const service of services) {
        if (allowMissingApplications && current[service].missing) continue;
        const unchanged = ['id', 'image', 'imageId', 'sha'].every(field => baseline[service][field] === current[service][field]);
        const built = previousRecord.builtImages?.[service];
        if (!unchanged && (!built || current[service].imageId !== built.replace(/^sha256:/, '') || current[service].sha !== previousRecord.targetSha)) {
          throw new Error(`${service} does not match the failed release baseline or its built image; recovery needs manual investigation.`);
        }
      }
    } else assertReleaseState(baseline, current);
  } else if (recover) throw new Error('--recover requires an existing failed release record.');
  record = {
    ...planRelease({ sha, scope, current, changes, environmentChanged: !previousRecord || previousRecord.environmentHash !== environmentHash, allowMissingApplications }),
    ...((bootstrap || previousRecord?.bootstrap) ? { bootstrap: true } : {}),
    ...(recover ? { recoveryOf: { targetSha: previousRecord.targetSha, startedAt: previousRecord.startedAt }, ...(previousRecord.initializedPostgres ? { initializedPostgres: previousRecord.initializedPostgres } : {}) } : {}),
    ...(previousRecord?.kind === 'postgres-log-maintenance' ? { maintenanceBaselineHash: hashFile(latestPath) } : {}),
    environmentHash, startedAt: new Date().toISOString(), status: 'planned', timings: timing.entries
  };
  finishPreflight();
  process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
  if (!planOnly) {
    const runDirectory = join(stateDirectory, `${Date.now()}-${sha.slice(0, 12)}`);
    mkdirSync(runDirectory, { mode: 0o700 });
    recordPath = join(runDirectory, 'release.json');
    writeRecord(recordPath, record);
    const save = () => { writeRecord(recordPath, record); writeRecord(latestPath, record); };
    const env = {
      COGENTIA_BACKEND_SHA: record.expected.backend.sha,
      COGENTIA_FRONTEND_SHA: record.expected.frontend.sha
    };
    if (record.selected.length) {
      record.status = 'building'; save();
      timing.sync('build', () => compose(['build', ...record.selected], { env, timeout: 30 * 60_000, inherit: true }));
      timing.sync('image-identity', () => {
        const builtConfiguration = JSON.parse(compose(['config', '--format', 'json'], { env }));
        record.builtImages = Object.fromEntries(record.selected.map(service => [service, imageIdentity(builtConfiguration.services[service].image)]));
        for (const service of record.selected) record.expected[service].imageId = record.builtImages[service].replace(/^sha256:/, '');
      });
      // Compose receives immutable image IDs for startup, never mutable tags.
      const pinnedPath = join(runDirectory, 'images.json');
      writeRecord(pinnedPath, { services: Object.fromEntries(record.selected.map(service => [service, { image: record.builtImages[service] }])) });
      save();
      // Recheck the baseline after the slow build, immediately before any backup
      // or service mutation. Environment changes also invalidate the plan.
      timing.sync('pre-backup-check', () => {
        if (bootstrap) assertEmptyEnvironment();
        else assertReleaseState(current, state(env, recover, allowMissingApplications));
        if (hashFile(envFile) !== environmentHash) throw new Error('Deployment environment changed during the build.');
      });
      if (bootstrap) {
        record.status = 'initializing-postgres'; save();
        timing.sync('postgres-initialize', () => compose(['up', '-d', '--no-build', '--no-deps', '--wait', '--wait-timeout', '180', 'postgres'], { env, timeout: 210_000, inherit: true }));
        record.initializedPostgres = state(env, false, true).postgres;
        record.expected.postgres = record.initializedPostgres;
        save();
      }
      if (record.backupRequired) {
        timing.sync('backup-verify', () => {
          const backupDirectory = join(runDirectory, 'backup');
          run('bash', [join(root, 'scripts/backup-postgres.sh')], {
            env: { ...env, BACKUP_DIR: backupDirectory }, timeout: 10 * 60_000, inherit: true
          });
          const files = readdirSync(backupDirectory).filter(file => file.endsWith('.dump'));
          if (files.length !== 1) throw new Error('Expected exactly one verified PostgreSQL backup.');
          const backupPath = join(backupDirectory, files[0]);
          record.backup = { path: backupPath, sha256: hashFile(backupPath) };
        });
      }
      timing.sync('pre-deploy-check', () => {
        const applicationBaseline = bootstrap ? { ...current, postgres: record.initializedPostgres } : current;
        assertReleaseState(applicationBaseline, state(env, recover, allowMissingApplications));
        if (hashFile(envFile) !== environmentHash) throw new Error('Deployment environment changed before service update.');
      });
      record.status = 'deploying'; save();
      for (const service of record.selected) {
        timing.sync(`deploy-${service}`, () => compose(['-f', pinnedPath, 'up', '-d', '--no-build', '--no-deps', '--wait', '--wait-timeout', '180', service], { env, timeout: 210_000, inherit: true }));
      }
    }
    timing.sync('runtime-verify', () => {
      const observed = state(env);
      assertReleaseState(record.expected, observed);
      for (const service of record.selected) {
        const marker = service === 'frontend' ? '/usr/share/nginx/html/.cogentia-release-sha' : '/app/backend/.cogentia-release-sha';
        if (compose(['exec', '-T', service, 'cat', marker], { env }) !== sha) throw new Error(`${service} image revision does not match the target SHA.`);
      }
      record.expected = observed;
    });
    record.status = 'runtime-verified';
    record.completedAt = new Date().toISOString();
    save();
    process.stdout.write(`Release record: ${recordPath}\nRuntime verified. Run release-verify.mjs postflight with --release-record and the public URLs.\n`);
  }
} catch (error) {
  finishPreflight('failed');
  if (record && recordPath) {
    record.status = 'failed';
    record.failure = error.message;
    writeRecord(recordPath, record);
    writeRecord(join(dirname(dirname(recordPath)), 'latest.json'), record);
  }
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
} finally {
  if (lockDirectory) rmSync(lockDirectory, { recursive: true });
}
