import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { writeReleaseAttestation } from './release-attestation.mjs';
const attestationKey = 'b704d19aaf620b8c3f1e792d4a5c680f69a1be203d4f5678a9b0cd1234ef5678';
import { bytesHash, registerMaintenance } from './release-maintenance.mjs';

const sourceRoot = process.cwd();
function git(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim(); }
function write(root, name, contents) { mkdirSync(join(root, name, '..'), { recursive: true }); writeFileSync(join(root, name), contents); }
function fixture(t, changed = ['frontend/src/fixture.ts'], { empty = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-selective-release-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const projectName = 'fixture-' + createHash('sha256').update(directory).digest('hex').slice(0, 12);
  const lockDirectory = '/tmp/cogentia-release-' + projectName + '.lock';
  t.after(() => { if (existsSync(lockDirectory)) rmSync(lockDirectory, { recursive: true }); });
  const root = join(directory, 'checkout');
  mkdirSync(join(root, 'scripts'), { recursive: true });
  for (const name of ['release-attestation.mjs', 'staging-release-up.sh', 'require-release-sha.sh', 'release-deploy.mjs', 'release-timing.mjs', 'release-plan.mjs', 'release-maintenance.mjs']) {
    copyFileSync(join(sourceRoot, 'scripts', name), join(root, 'scripts', name));
    chmodSync(join(root, 'scripts', name), 0o755);
  }
  write(root, 'scripts/require-staging-env.sh', '#!/bin/sh\nexit 0\n');
  write(root, 'scripts/backup-postgres.sh', `#!/bin/sh
set -eu
printf '%s\\n' backup >> "$FIXTURE_LOG"
[ "\${FAIL_BACKUP:-}" != 1 ]
mkdir -p "$BACKUP_DIR"
printf 'verified backup fixture' > "$BACKUP_DIR/test.dump"
`);
  write(root, 'scripts/fake-compose.mjs', `#!${process.execPath}
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
let args = process.argv.slice(2).slice(4);
let pinned;
if (args[0] === '-f') { pinned = JSON.parse(readFileSync(args[1], 'utf8')); args = args.slice(2); }
appendFileSync(process.env.FIXTURE_LOG, JSON.stringify(args) + '\\n');
const path = process.env.FIXTURE_STATE;
const state = JSON.parse(readFileSync(path, 'utf8'));
if (args[0] === 'config') { console.log(JSON.stringify({ name: '${projectName}', services: { backend: { image: 'backend:' + process.env.COGENTIA_BACKEND_SHA }, frontend: { image: 'frontend:' + process.env.COGENTIA_FRONTEND_SHA } }, volumes: { 'postgres-data': { name: '${projectName}_postgres-data' } } })); process.exit(0); }
if (args[0] === 'ps') {
 console.log(JSON.stringify(Object.entries(state).map(([service, data]) => ({
  Service: service, ID: data.id, Image: process.env.FAKE_COMPOSE_PS_DIGEST === '1' ? 'sha256:' + 'f'.repeat(64) : data.image, State: 'running', Health: 'healthy', Labels: data.sha ? 'com.cogentia.release-sha=' + data.sha : ''
 }))));
} else if (args[0] === 'images') { if (process.env.FAKE_COMPOSE_IMAGES_MISSING === '1') process.exit(13); console.log(state[args[2]]?.imageId ?? ''); }
else if (args[0] === 'build') {
 if (process.env.FAIL_BUILD) process.exit(5);
 if (process.env.DRIFT_DURING_BUILD) { state.backend.id = 'other-task-container'; writeFileSync(path, JSON.stringify(state)); }
 if (process.env.ENV_DRIFT_DURING_BUILD) appendFileSync(process.env.COGENTIA_DEPLOY_ENV, '# changed\\n');
} else if (args[0] === 'up') {
 if (args.at(-1) === 'postgres') {
  if (!args.includes('--no-deps') || !args.includes('--no-build') || args.includes('-f')) process.exit(12);
  state.postgres = { id: 'postgres-initialized', image: 'postgres:17-alpine', imageId: 'e'.repeat(64), sha: null };
  writeFileSync(path, JSON.stringify(state));
  process.exit(0);
 }
 if (!args.includes('--no-deps') || !args.includes('--no-build') || args.includes('postgres')) process.exit(9);
 const service = args.at(-1);
 if (!pinned || pinned.services[service].image !== 'sha256:' + 'd'.repeat(64)) process.exit(10);
 if (service === 'frontend' && process.env.FAIL_FRONTEND_UP) process.exit(11);
 const sha = process.env['COGENTIA_' + service.toUpperCase() + '_SHA'];
 state[service] = { id: service + '-' + sha, image: pinned.services[service].image, imageId: 'd'.repeat(64), sha };
 writeFileSync(path, JSON.stringify(state));
} else if (args[0] === 'exec') console.log(process.env.BAD_MARKER ? 'local' : state[args[2]].sha);
else process.exit(8);
`);
  write(root, 'scripts/compose.sh', '#!/bin/sh\nexec node -- "$(dirname "$0")/fake-compose.mjs" "$@"\n');
  chmodSync(join(root, 'scripts/compose.sh'), 0o755);
  write(root, 'frontend/src/fixture.ts', 'export const fixture = 1;\n');
  write(root, 'backend/src/fixture.ts', 'export const fixture = 1;\n');
  write(root, 'docker-compose.staging.yml', 'services: {}\n');
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'user.name', 'Release fixture');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'baseline');
  const oldSha = git(root, 'rev-parse', 'HEAD');
  for (const path of changed) write(root, path, 'export const fixture = 2;\n');
  if (changed.length) { git(root, 'add', '.'); git(root, 'commit', '-qm', 'target'); }
  const sha = git(root, 'rev-parse', 'HEAD');
  const envFile = join(directory, 'deploy.env');
  writeFileSync(envFile, 'COGENTIA_DEPLOYMENT_ID=cogentia\nCOMPOSE_PROJECT_NAME=cogentia-local\nRELEASE_ATTESTATION_KEY=' + attestationKey + '\n');
  const attestation = join(directory, 'attestation.json');
  writeReleaseAttestation(attestation, { format: 1, sha, input: { source: 'a'.repeat(64), dependencies: { root: 'b'.repeat(64) } }, live: { canary: 'passed', audit: 'passed' }, issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600000).toISOString() }, attestationKey);
  const current = Object.fromEntries(['postgres', 'backend', 'frontend'].map(service => [service, {
    id: service + '-old', image: service + ':old', imageId: 'c'.repeat(64), sha: service === 'postgres' ? null : oldSha
  }]));
  const stateFile = join(directory, 'state.json');
  writeFileSync(stateFile, JSON.stringify(empty ? {} : current));
  const releaseDir = join(directory, '.cogentia-releases', projectName);
  mkdirSync(releaseDir, { recursive: true });
  const latestPath = join(releaseDir, 'latest.json');
  if (!empty) writeFileSync(latestPath, JSON.stringify({ format: 1, status: 'runtime-verified', expected: current, environmentHash: createHash('sha256').update(readFileSync(envFile)).digest('hex') }));
  const fakeDocker = join(directory, 'fake-docker.mjs');
  const volumeName = projectName + '_postgres-data';
  writeFileSync(fakeDocker, `
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'volume' && args[1] === 'ls') {
  const filter = args[args.indexOf('--filter') + 1] ?? '';
  if (filter !== 'name=^' + process.env.FAKE_POSTGRES_VOLUME_NAME + '$') process.exit(7);
  if (process.env.FAKE_POSTGRES_VOLUME_EXISTS === '1') console.log(process.env.FAKE_POSTGRES_VOLUME_NAME);
  process.exit(0);
}
if (args[0] === 'container' && args[1] === 'inspect') {
  const containerId = args.at(-1);
  const state = JSON.parse(readFileSync(process.env.FIXTURE_STATE, 'utf8'));
  const container = Object.values(state).find(value => value.id === containerId);
  if (!container) process.exit(8);
  console.log('sha256:' + container.imageId + '|' + container.image);
  process.exit(0);
}
console.log('sha256:' + 'd'.repeat(64) + '|' + process.env.COGENTIA_RELEASE_SHA);
`);
  const log = join(directory, 'calls.log');
  return { attestation, root, directory, sha, oldSha, current, stateFile, releaseDir, latestPath, envFile, log, projectName, lockDirectory, fakeDocker, volumeName };
}
function deploy(f, args = [], env = {}) {
  return spawnSync('bash', [join(f.root, 'scripts/staging-release-up.sh'), f.sha, ...args], {
    cwd: f.directory, encoding: 'utf8', env: { ...process.env, RELEASE_ATTESTATION_FILE: f.attestation, COGENTIA_DEPLOY_ENV: f.envFile, FIXTURE_STATE: f.stateFile, FIXTURE_LOG: f.log, COGENTIA_DOCKER: `${process.execPath} ${f.fakeDocker}`, FAKE_POSTGRES_VOLUME_NAME: f.volumeName, ...env }
  });
}
function calls(f) { return existsSync(f.log) ? readFileSync(f.log, 'utf8') : ''; }
function latest(f) { return JSON.parse(readFileSync(f.latestPath, 'utf8')); }

test('frontend release preserves backend/postgres, skips backup, records separate versions', t => {
  const f = fixture(t);
  const result = deploy(f);
  assert.equal(result.status, 0, result.stderr);
  const record = latest(f);
  assert.deepEqual(record.selected, ['frontend'], result.stdout + result.stderr);
  assert.equal(record.status, 'runtime-verified');
  assert.equal(record.expected.backend.sha, f.oldSha);
  assert.equal(record.expected.frontend.sha, f.sha);
  assert.deepEqual(record.expected.backend, f.current.backend);
  assert.deepEqual(record.expected.postgres, f.current.postgres);
  assert.doesNotMatch(calls(f), /backup|"build","backend"/);
  assert.equal(existsSync(f.lockDirectory), false);
});

test('backend release verifies backup before replacing only backend', t => {
  const f = fixture(t, ['backend/src/fixture.ts']);
  const result = deploy(f, ['--scope', 'backend'], { AUTH_SECRET: 'synthetic-timing-env-secret' });
  assert.equal(result.status, 0, result.stderr);
  const record = latest(f);
  assert.equal(record.backup.sha256.length, 64);
  assert.equal(existsSync(record.backup.path), true);
  assert.deepEqual(record.expected.frontend, f.current.frontend);
  assert(calls(f).indexOf('backup') < calls(f).indexOf('["up"'));
  assert.deepEqual(record.timings.map(entry => entry.phase), [
    'deploy-preflight', 'build', 'image-identity', 'pre-backup-check', 'backup-verify',
    'pre-deploy-check', 'deploy-backend', 'runtime-verify'
  ]);
  for (const entry of record.timings) {
    assert.deepEqual(Object.keys(entry).sort(), ['durationMs', 'finishedAt', 'phase', 'startedAt', 'status']);
    assert.equal(entry.status, 'passed');
    assert.ok(Number.isFinite(entry.durationMs) && entry.durationMs >= 0);
  }
  const logged = result.stderr.split('\n').filter(line => line.startsWith('[release-timing] ')).map(line => JSON.parse(line.slice('[release-timing] '.length)));
  assert.deepEqual(logged, record.timings);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-timing-env-secret/);
});

test('incomplete explicit scope, unknown scope and downgrade fail without mutation', t => {
  const f = fixture(t, ['frontend/src/fixture.ts', 'backend/src/fixture.ts']);
  const omitted = deploy(f, ['--scope', 'frontend']);
  assert.notEqual(omitted.status, 0);
  assert.match(omitted.stderr, /omits required backend/);
  assert.doesNotMatch(calls(f), /\"build\"|\"up\"|backup/);
  assert.notEqual(deploy(f, ['--scope', 'invalid']).status, 0);
  assert.notEqual(deploy(f, ['--scope', 'auto', '--scope', 'all']).status, 0);
  const state = JSON.parse(readFileSync(f.stateFile));
  state.backend.sha = 'f'.repeat(40);
  writeFileSync(f.stateFile, JSON.stringify(state));
  assert.notEqual(deploy(f).status, 0);
});

test('plan-only is read-only, including release records and deployment lock', t => {
  const f = fixture(t);
  const before = readFileSync(f.latestPath, 'utf8');
  const entries = readdirSync(f.releaseDir);
  const result = deploy(f, ['--plan-only']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(f.latestPath, 'utf8'), before);
  assert.deepEqual(readdirSync(f.releaseDir), entries);
  assert.doesNotMatch(calls(f), /\"build\"|\"up\"|backup/);
});

test('first adoption creates a complete baseline; environment changes cannot be frontend-only', t => {
  const f = fixture(t);
  rmSync(f.latestPath);
  assert.notEqual(deploy(f, ['--scope', 'frontend']).status, 0);
  const result = deploy(f);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(latest(f).selected, ['backend', 'frontend']);
  writeFileSync(f.envFile, readFileSync(f.envFile, 'utf8') + '# environment changed\n');
  assert.notEqual(deploy(f, ['--scope', 'frontend']).status, 0);
});

test('no-op auto does not rebuild or restart any service', t => {
  const f = fixture(t, []);
  const result = deploy(f);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(latest(f).selected, []);
  assert.doesNotMatch(calls(f), /"build"|"up"|backup/);
});

for (const failure of ['FAIL_BUILD', 'FAIL_BACKUP', 'DRIFT_DURING_BUILD', 'ENV_DRIFT_DURING_BUILD']) {
  test(`${failure} blocks service replacement and retains a failed record`, t => {
    const f = fixture(t, ['backend/src/fixture.ts']);
    const result = deploy(f, [], { [failure]: '1' });
    assert.notEqual(result.status, 0);
    assert.equal(latest(f).status, 'failed');
    const failed = latest(f).timings.filter(entry => entry.status === 'failed');
    assert.deepEqual(failed.map(entry => entry.phase), [failure === 'FAIL_BUILD' ? 'build' : failure === 'FAIL_BACKUP' ? 'backup-verify' : 'pre-backup-check']);
    assert.equal(result.status, 1, 'timing must preserve the deployment failure exit code');
    assert.doesNotMatch(calls(f), /"up"/);
    assert.equal(existsSync(f.lockDirectory), false);
    if (failure === 'FAIL_BUILD' || failure === 'FAIL_BACKUP') assert.equal(deploy(f).status, 0, 'unchanged baseline can be retried');
  });
}

test('unexpected image marker fails verification and refuses to hide a partial release on retry', t => {
  const f = fixture(t);
  const result = deploy(f, [], { BAD_MARKER: '1' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /image revision/);
  assert.equal(latest(f).status, 'failed');
  assert.notEqual(deploy(f).status, 0);
});

test('an existing deployment lock is never removed or bypassed', t => {
  const f = fixture(t);
  mkdirSync(f.lockDirectory);
  writeFileSync(join(f.lockDirectory, 'owner.json'), '{"pid":123}');
  assert.notEqual(deploy(f).status, 0);
  assert.equal(readFileSync(join(f.lockDirectory, 'owner.json'), 'utf8'), '{"pid":123}');
  assert.doesNotMatch(calls(f), /"build"|"up"|backup/);
});

test('cross-side rename includes both the removed backend source and added frontend source', t => {
  const f = fixture(t, []);
  git(f.root, 'mv', 'backend/src/fixture.ts', 'frontend/src/moved.ts');
  git(f.root, 'commit', '-qm', 'move across deployment units');
  f.sha = git(f.root, 'rev-parse', 'HEAD');
  const renewed = JSON.parse(readFileSync(f.attestation));
  writeReleaseAttestation(f.attestation, { ...renewed, sha: f.sha }, attestationKey);
  const result = deploy(f);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(latest(f).selected, ['backend', 'frontend']);
  assert(latest(f).reasons.backend.changedPaths.includes('backend/src/fixture.ts'));
});

test('different environment file directories for the same Compose project cannot bypass its lock', t => {
  const f = fixture(t);
  mkdirSync(f.lockDirectory);
  writeFileSync(join(f.lockDirectory, 'owner.json'), '{"pid":123}');
  const alternate = join(f.directory, 'alternate');
  mkdirSync(alternate);
  const envFile = join(alternate, 'deploy.env');
  copyFileSync(f.envFile, envFile);
  const result = deploy({ ...f, envFile });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /deployment lock exists/);
  assert.equal(readFileSync(join(f.lockDirectory, 'owner.json'), 'utf8'), '{"pid":123}');
  assert.doesNotMatch(calls(f), /"build"|"up"|backup/);
});

test('explicit forward recovery can finish a partial release while preserving PostgreSQL', t => {
  const f = fixture(t, ['backend/src/fixture.ts', 'frontend/src/fixture.ts']);
  assert.notEqual(deploy(f, [], { FAIL_FRONTEND_UP: '1' }).status, 0);
  assert.equal(latest(f).status, 'failed');
  assert.notEqual(deploy(f).status, 0, 'normal release cannot conceal partial state');
  const result = deploy(f, ['--recover']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(latest(f).status, 'runtime-verified');
  assert.deepEqual(latest(f).selected, ['backend', 'frontend']);
  assert.equal(latest(f).recoveryOf.targetSha, f.sha);
  assert.deepEqual(latest(f).expected.postgres, f.current.postgres);
  assert.notEqual(deploy(f, ['--recover']).status, 0, 'recovery cannot bypass a successful baseline');
});

function composeCalls(f) {
  if (!existsSync(f.log)) return [];
  return readFileSync(f.log, 'utf8').trim().split('\n').filter(line => line.startsWith('[')).map(line => JSON.parse(line));
}

function postgresStarts(f) {
  return composeCalls(f).filter(args => args[0] === 'up' && args.at(-1) === 'postgres');
}

test('bootstrap initializes the only allowed empty environment and establishes a complete full-SHA baseline', t => {
  const f = fixture(t, ['backend/src/fixture.ts', 'frontend/src/fixture.ts'], { empty: true });
  const result = deploy(f, ['--bootstrap']);
  assert.equal(result.status, 0, result.stderr);
  const record = latest(f);
  assert.equal(record.status, 'runtime-verified');
  assert.equal(record.bootstrap, true);
  assert.deepEqual(record.selected, ['backend', 'frontend']);
  assert.deepEqual(record.initializedPostgres, { id: 'postgres-initialized', image: 'postgres:17-alpine', imageId: 'e'.repeat(64), sha: null });
  assert.deepEqual(record.expected.postgres, record.initializedPostgres);
  assert.equal(postgresStarts(f).length, 1);
  assert.equal(JSON.parse(readFileSync(f.stateFile, 'utf8')).frontend.sha, f.sha);
  assert.equal(existsSync(join(f.directory, '.cogentia-releases', f.projectName, 'latest.json')), true);
});

test('bootstrap refuses any existing application container or exact PostgreSQL volume before mutation', t => {
  const existingService = fixture(t);
  const serviceResult = deploy(existingService, ['--bootstrap']);
  assert.notEqual(serviceResult.status, 0);
  assert.match(serviceResult.stderr, /all three application services to be absent/);
  assert.doesNotMatch(calls(existingService), /"build"|"up"|backup/);

  const existingVolume = fixture(t, ['backend/src/fixture.ts', 'frontend/src/fixture.ts'], { empty: true });
  const volumeResult = deploy(existingVolume, ['--bootstrap'], { FAKE_POSTGRES_VOLUME_EXISTS: '1' });
  assert.notEqual(volumeResult.status, 0);
  assert.match(volumeResult.stderr, /existing PostgreSQL data volume/);
  assert.doesNotMatch(calls(existingVolume), /"build"|"up"|backup/);
  assert.equal(existsSync(existingVolume.latestPath), false);
});

test('bootstrap allows only a joint scope and cannot be combined with recovery', t => {
  const f = fixture(t, ['backend/src/fixture.ts', 'frontend/src/fixture.ts'], { empty: true });
  const singleSide = deploy(f, ['--bootstrap', '--scope', 'frontend']);
  assert.notEqual(singleSide.status, 0);
  assert.match(singleSide.stderr, /requires a joint release/);
  const combined = deploy(f, ['--bootstrap', '--recover']);
  assert.notEqual(combined.status, 0);
  assert.match(combined.stderr, /cannot be combined/);
  assert.doesNotMatch(calls(f), /"build"|"up"|backup/);
});

test('recovery completes a failed bootstrap without recreating its verified PostgreSQL container', t => {
  const f = fixture(t, ['backend/src/fixture.ts', 'frontend/src/fixture.ts'], { empty: true });
  const first = deploy(f, ['--bootstrap'], { FAIL_FRONTEND_UP: '1' });
  assert.notEqual(first.status, 0);
  const failed = latest(f);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.bootstrap, true);
  assert.deepEqual(failed.initializedPostgres, { id: 'postgres-initialized', image: 'postgres:17-alpine', imageId: 'e'.repeat(64), sha: null });
  assert.equal(postgresStarts(f).length, 1);
  assert.notEqual(deploy(f).status, 0, 'normal release cannot accept an incomplete bootstrap');

  const recovered = deploy(f, ['--recover']);
  assert.equal(recovered.status, 0, recovered.stderr);
  const record = latest(f);
  assert.equal(record.status, 'runtime-verified');
  assert.equal(record.bootstrap, true);
  assert.equal(record.recoveryOf.targetSha, f.sha);
  assert.deepEqual(record.expected.postgres, failed.initializedPostgres);
  assert.equal(postgresStarts(f).length, 1, 'recovery must never create or rebuild PostgreSQL');
});

test('container image inspection preserves a deploy when Compose no longer resolves the retagged image', t => {
  const f = fixture(t);
  const result = deploy(f, [], { FAKE_COMPOSE_IMAGES_MISSING: '1', FAKE_COMPOSE_PS_DIGEST: '1' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(latest(f).status, 'runtime-verified');
  assert.doesNotMatch(calls(f), /"images"/);
});


test('formal deployment accepts verified maintenance evidence, preserves PostgreSQL and retains provenance', t => {
  const f = fixture(t);
  const current = Object.fromEntries(['postgres', 'backend', 'frontend'].map((service, i) => [service, {
    Id: String(i + 1).repeat(64), Image: 'sha256:' + 'c'.repeat(64), State: { Running: true, Health: { Status: 'healthy' } },
    Config: { Image: `${service}:old`, Env: ['PGDATA=/var/lib/postgresql/data'],
      Labels: { 'com.docker.compose.project': f.projectName, 'com.docker.compose.service': service,
        ...(service === 'postgres' ? {} : { 'com.cogentia.release-sha': f.oldSha }) } },
    HostConfig: { LogConfig: { Type: 'json-file', Config: {} } },
    Mounts: [{ Type: 'volume', Name: f.volumeName, Destination: '/var/lib/postgresql/data' }],
    NetworkSettings: { Networks: { network: { NetworkID: 'network-id', Aliases: ['postgres'] } } }
  }]));
  const expected = Object.fromEntries(Object.entries(current).map(([service, c]) => [service,
    { id: c.Id.slice(0, 12), image: c.Config.Image, imageId: c.Image.slice(7), sha: service === 'postgres' ? null : f.oldSha }]));
  const environmentHash = bytesHash(readFileSync(f.envFile));
  writeFileSync(f.latestPath, JSON.stringify({ format: 1, status: 'runtime-verified', targetSha: f.oldSha, selected: [], environmentHash, expected }));
  chmodSync(f.latestPath, 0o600);
  const originalBytes = Buffer.from(JSON.stringify(current.postgres));
  current.postgres.Id = '4'.repeat(64); current.postgres.Config.Image = current.postgres.Image;
  current.postgres.HostConfig.LogConfig = { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } };
  registerMaintenance({ latestPath: f.latestPath, originalBytes, originalHash: bytesHash(originalBytes),
    project: f.projectName, environmentHash, toolSha: f.sha, capture: () => structuredClone(current), apply: true });
  const maintenanceBytes = readFileSync(f.latestPath);
  const maintained = latest(f);
  writeFileSync(f.stateFile, JSON.stringify(maintained.expected));
  const result = deploy(f);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(latest(f).maintenanceBaselineHash, bytesHash(maintenanceBytes));
  assert.deepEqual(latest(f).expected.postgres, maintained.expected.postgres);
  assert.deepEqual(latest(f).selected, ['frontend']);
  assert.doesNotMatch(calls(f), /backup|"up"[^\n]*"postgres"/);
});

test('wrapper refuses missing or tampered attestation before any compose action', t => {
  const f = fixture(t);
  rmSync(f.attestation);
  const missing = deploy(f);
  assert.notEqual(missing.status, 0); assert.match(missing.stderr, /Missing release attestation/); assert.equal(calls(f), '');
  writeFileSync(f.attestation, '{}');
  const tampered = deploy(f);
  assert.notEqual(tampered.status, 0); assert.equal(calls(f), '');
});

test('bootstrap without proof requires explicit confirmation; invalid provided proof cannot bypass', t => {
  const f = fixture(t, ['frontend/src/fixture.ts'], { empty: true });
  rmSync(f.attestation);
  const denied = deploy(f, ['--bootstrap', '--scope', 'all'], { CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION: '' });
  assert.notEqual(denied.status, 0); assert.equal(calls(f), '');
  writeFileSync(f.attestation, '{}');
  const invalid = deploy(f, ['--bootstrap', '--scope', 'all'], { CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION: 'YES' });
  assert.notEqual(invalid.status, 0); assert.equal(calls(f), '');
  rmSync(f.attestation);
  const allowed = deploy(f, ['--bootstrap', '--scope', 'all', '--plan-only'], { CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION: 'YES' });
  assert.equal(allowed.status, 0, allowed.stderr); assert.match(allowed.stderr, /bootstrap without attestation/);
  assert.doesNotMatch(calls(f), /"build"|"up"|backup/);
});
