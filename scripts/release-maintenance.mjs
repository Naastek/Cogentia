#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { readReleaseRecord } from './release-plan.mjs';

const kind = 'postgres-log-maintenance';
const logging = { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } };
const services = ['postgres', 'backend', 'frontend'];
export const bytesHash = value => createHash('sha256').update(value).digest('hex');
function parseJson(value) { try { return JSON.parse(value); } catch { throw new Error('Invalid JSON in maintenance evidence or runtime metadata.'); } }
function demand(condition, message) { if (!condition) throw new Error(message); }
function same(a, b, message) { demand(isDeepStrictEqual(a, b), message); }
function without(object, key) { const result = { ...object }; delete result[key]; return result; }
function networks(container) {
  return Object.entries(container.NetworkSettings.Networks).sort().map(([name, value]) =>
    ({ name, id: value.NetworkID, aliases: [...(value.Aliases ?? [])].sort() }));
}
function identity(container, length = 12) {
  demand(/^[a-f0-9]{64}$/.test(container.Id) && /^sha256:[a-f0-9]{64}$/.test(container.Image), 'Invalid Docker identity.');
  return { id: container.Id.slice(0, length), image: container.Config.Image,
    imageId: container.Image.slice(7), sha: container.Config.Labels?.['com.cogentia.release-sha'] ?? null };
}
function matches(expected, container) {
  demand(/^[a-f0-9]{12,64}$/.test(expected?.id ?? ''), 'Invalid recorded container identity.');
  same(identity(container, expected.id.length), expected, 'Container does not match its recorded identity.');
}

// Only the log-driver options and resulting container identity may change.
// Full private inspect snapshots are retained; no environment values are logged.
export function validateMaintenance(base, original, current, project, environmentHash) {
  demand(base.format === 1 && base.status === 'runtime-verified' && !base.kind &&
    /^[a-f0-9]{40}$/.test(base.targetSha ?? ''), 'Maintenance requires a verified application release baseline.');
  demand(base.environmentHash === environmentHash, 'Deployment environment changed.');
  for (const service of services) {
    const container = current[service];
    demand(container?.State?.Running === true && (service === 'frontend' || container.State.Health?.Status === 'healthy'), `${service} is not healthy/running.`);
    demand(container.Config.Labels?.['com.docker.compose.project'] === project &&
      container.Config.Labels?.['com.docker.compose.service'] === service, 'Compose identity mismatch.');
    if (service !== 'postgres') matches(base.expected?.[service], container);
  }
  matches(base.expected?.postgres, original);
  demand(original.Config.Labels?.['com.docker.compose.project'] === project &&
    original.Config.Labels?.['com.docker.compose.service'] === 'postgres', 'Original evidence has the wrong Compose identity.');
  const postgres = current.postgres;
  demand(original.Id !== postgres.Id, 'PostgreSQL was not recreated.');
  demand(original.Image === postgres.Image && postgres.Config.Image === original.Image, 'PostgreSQL image must remain pinned to the original image ID.');
  same(without(original.Config, 'Image'), without(postgres.Config, 'Image'), 'PostgreSQL configuration or environment changed.');
  same(without(original.HostConfig, 'LogConfig'), without(postgres.HostConfig, 'LogConfig'), 'PostgreSQL host configuration changed.');
  same(postgres.HostConfig.LogConfig, logging, 'Required PostgreSQL log limits are missing.');
  same(original.Mounts, postgres.Mounts, 'PostgreSQL mounts changed.');
  demand(postgres.Mounts.length === 1 && postgres.Mounts[0].Type === 'volume' &&
    postgres.Mounts[0].Name === `${project}_postgres-data` && postgres.Mounts[0].Destination === '/var/lib/postgresql/data', 'Unexpected PostgreSQL data volume.');
  demand(original.Config.Env?.includes('PGDATA=/var/lib/postgresql/data'), 'PGDATA is not the preserved volume.');
  same(networks(original), networks(postgres), 'PostgreSQL network or aliases changed.');
  return { ...base.expected, postgres: identity(postgres, base.expected.postgres.id.length) };
}

function privateBytes(path) {
  const stat = lstatSync(path);
  demand(stat.isFile() && !stat.isSymbolicLink() && (stat.mode & 0o077) === 0 &&
    stat.uid === process.getuid(), 'Evidence must be an owner-only regular file owned by the invoking user.');
  return readFileSync(path);
}
function evidence(directory, reference) {
  demand(typeof reference?.path === 'string' && /^[a-f0-9]{64}$/.test(reference.sha256 ?? ''), 'Invalid maintenance evidence reference.');
  const path = resolve(realpathSync(directory), reference.path);
  demand(path.startsWith(realpathSync(directory) + sep) && realpathSync(path) === path, 'Maintenance evidence escapes the state directory.');
  const bytes = privateBytes(path);
  demand(bytesHash(bytes) === reference.sha256, 'Maintenance evidence hash mismatch.');
  return bytes;
}
export function readDeploymentBaseline(latestPath) {
  const record = parseJson(readFileSync(latestPath, 'utf8'));
  if (!record.kind) {
    demand(record.status !== 'maintenance-verified', 'Maintenance status requires explicit validated evidence.');
    return record;
  }
  demand(record.kind === kind && record.format === 1 && record.status === 'maintenance-verified' &&
    record.reason === 'postgres-log-limit-recreation' && Number.isFinite(Date.parse(record.createdAt)) &&
    /^[a-f0-9]{40}$/.test(record.toolSha ?? ''), 'Invalid maintenance record type or metadata.');
  const directory = dirname(latestPath);
  demand(record.project === basename(directory), 'Maintenance project does not match its state directory.');
  const priorBytes = evidence(directory, record.evidence.priorRelease);
  const base = parseJson(priorBytes);
  // Keep the ordinary application's complete release-record validation.
  readReleaseRecord(resolve(directory, record.evidence.priorRelease.path), record.targetSha);
  const original = parseJson(evidence(directory, record.evidence.originalInspect));
  const current = parseJson(evidence(directory, record.evidence.currentInspect));
  const expected = validateMaintenance(base, original, current, record.project, record.environmentHash);
  same(record.previous, base.expected, 'Maintenance previous identity mismatch.');
  same(record.expected, expected, 'Maintenance expected identity mismatch.');
  same(record.beforeContainerId, original.Id, 'Maintenance original container mismatch.');
  same(record.afterContainerId, current.postgres.Id, 'Maintenance new container mismatch.');
  demand(record.targetSha === base.targetSha, 'Maintenance cannot change the application release SHA.');
  return record;
}

function atomicWrite(path, bytes) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try { writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx' }); renameSync(temp, path); }
  finally { rmSync(temp, { force: true }); }
}
export function withDeploymentLock(project, action) {
  demand(/^[a-z0-9][a-z0-9_-]{0,80}$/.test(project), 'Invalid project identity.');
  const lock = `/tmp/cogentia-release-${project}.lock`;
  mkdirSync(lock, { mode: 0o700 });
  try {
    writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, kind, startedAt: new Date().toISOString() }), { mode: 0o600 });
    return action();
  } finally { rmSync(lock, { recursive: true }); }
}

export function registerMaintenance({ latestPath, originalBytes, originalHash, project, environmentHash, toolSha, capture, recheck = () => {}, apply = false, afterWrite = () => {} }) {
  demand(/^[a-f0-9]{40}$/.test(toolSha ?? '') && basename(dirname(latestPath)) === project, 'Invalid maintenance tool SHA or state directory.');
  return withDeploymentLock(project, () => {
    const previousBytes = privateBytes(latestPath);
    const base = readReleaseRecord(latestPath, parseJson(previousBytes).targetSha);
    demand(!base.kind, 'Maintenance already registered; do not chain or replace maintenance records.');
    demand(bytesHash(originalBytes) === originalHash, 'Original inspection hash mismatch.');
    const original = parseJson(originalBytes);
    const current = capture();
    const expected = validateMaintenance(base, original, current, project, environmentHash);
    const record = { format: 1, kind, status: 'maintenance-verified', reason: 'postgres-log-limit-recreation',
      createdAt: new Date().toISOString(), toolSha, targetSha: base.targetSha, environmentHash, project,
      beforeContainerId: original.Id, afterContainerId: current.postgres.Id, previous: base.expected, expected };
    if (!apply) { recheck(); return { applied: false, beforeContainerId: original.Id, afterContainerId: current.postgres.Id }; }
    const directory = dirname(latestPath);
    const name = `maintenance-${Date.now()}-${randomUUID()}`;
    const retained = join(directory, name); mkdirSync(retained, { mode: 0o700 });
    record.evidence = {};
    for (const [key, filename, bytes] of [['priorRelease', 'latest-before.json', previousBytes],
      ['originalInspect', 'original-private.json', originalBytes], ['currentInspect', 'current-private.json', JSON.stringify(current)]]) {
      writeFileSync(join(retained, filename), bytes, { mode: 0o600, flag: 'wx' });
      record.evidence[key] = { path: `${name}/${filename}`, sha256: bytesHash(bytes) };
    }
    const bytes = Buffer.from(JSON.stringify(record, null, 2) + '\n');
    const recordPath = join(retained, 'maintenance.json');
    writeFileSync(recordPath, bytes, { mode: 0o600, flag: 'wx' });
    const verifyLive = () => {
      recheck();
      same(validateMaintenance(base, original, capture(), project, environmentHash), expected, 'Runtime identity changed during maintenance registration.');
    };
    verifyLive();
    demand(readFileSync(latestPath).equals(previousBytes), 'Release pointer changed concurrently.');
    atomicWrite(latestPath, bytes);
    try {
      afterWrite(); verifyLive();
      demand(readFileSync(latestPath).equals(bytes), 'Release pointer changed after registration.');
      readDeploymentBaseline(latestPath);
    } catch (error) {
      // Never overwrite a concurrent writer. Restoring this pointer does not
      // restore the database/container; it deliberately blocks later releases.
      if (readFileSync(latestPath).equals(bytes)) atomicWrite(latestPath, previousBytes);
      throw error;
    }
    return { applied: true, recordPath, recordSha256: bytesHash(bytes), beforeContainerId: original.Id, afterContainerId: current.postgres.Id };
  });
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
  demand(!result.error && result.status === 0, `${command.split('/').at(-1)} ${args[0] ?? ''} failed.`);
  return result.stdout.trim();
}
function main() {
  const [sha, ...args] = process.argv.slice(2); const options = {}; let apply = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--apply' && !apply) { apply = true; continue; }
    demand(['--env-file', '--original-inspect', '--original-sha256'].includes(args[i]) && args[i + 1] && !options[args[i]], 'Invalid maintenance arguments.');
    const option = args[i]; options[option] = args[i + 1]; i++;
  }
  demand(/^[a-f0-9]{40}$/.test(sha ?? '') && Object.keys(options).length === 3, 'Provide an exact clean tool SHA, --env-file, --original-inspect, --original-sha256; --apply is explicit.');
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  run('bash', [join(root, 'scripts/require-release-sha.sh'), sha]);
  const envFile = realpathSync(options['--env-file']);
  process.env.COGENTIA_DEPLOY_ENV = envFile;
  run('bash', [join(root, 'scripts/require-staging-env.sh')]);
  const compose = args => run(join(root, 'scripts/compose.sh'), ['--env-file', envFile, '-f', join(root, 'docker-compose.staging.yml'), ...args]);
  const configuration = parseJson(compose(['config', '--format', 'json']));
  const project = configuration.name;
  demand(['cogentia-local', 'cogentia-staging'].includes(project), 'Unsupported maintenance project.');
  const environmentHash = bytesHash(readFileSync(envFile));
  const originalBytes = privateBytes(realpathSync(options['--original-inspect']));
  const capture = () => Object.fromEntries(services.map(service => {
    const ids = run('docker', ['ps', '-aq', '--filter', `label=com.docker.compose.project=${project}`, '--filter', `label=com.docker.compose.service=${service}`]).split(/\s+/).filter(Boolean);
    demand(ids.length === 1, `Expected exactly one ${service} container.`);
    const item = parseJson(run('docker', ['inspect', ids[0]]))[0];
    const image = parseJson(run('docker', ['image', 'inspect', item.Image]))[0];
    if (service !== 'postgres') demand(image.Config.Labels?.['org.opencontainers.image.revision'] === item.Config.Labels?.['com.cogentia.release-sha'], 'Application image revision mismatch.');
    return [service, item];
  }));
  const recheck = () => {
    run('bash', [join(root, 'scripts/require-release-sha.sh'), sha]);
    demand(bytesHash(readFileSync(envFile)) === environmentHash, 'Deployment environment changed during registration.');
  };
  const result = registerMaintenance({ latestPath: join(dirname(envFile), '.cogentia-releases', project, 'latest.json'),
    originalBytes, originalHash: options['--original-sha256'], project, environmentHash, toolSha: sha, capture, recheck, apply });
  console.log(JSON.stringify(result));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
