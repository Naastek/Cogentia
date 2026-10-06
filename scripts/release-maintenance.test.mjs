import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bytesHash, readDeploymentBaseline, registerMaintenance, withDeploymentLock } from './release-maintenance.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-maintenance-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = `fixture-${root.split('-').at(-1).toLowerCase()}`;
  const directory = join(root, project); mkdirSync(directory);
  const sha = 'a'.repeat(40), image = 'sha256:' + 'b'.repeat(64);
  const current = Object.fromEntries(['postgres', 'backend', 'frontend'].map((service, i) => [service, {
    Id: String(i + 1).repeat(64), Image: image, State: { Running: true, Health: { Status: 'healthy' } },
    Config: { Image: `${service}:original`, Env: ['PGDATA=/var/lib/postgresql/data', 'PASSWORD=private-fixture'],
      Labels: { 'com.docker.compose.project': project, 'com.docker.compose.service': service,
        ...(service === 'postgres' ? {} : { 'com.cogentia.release-sha': sha }) } },
    HostConfig: { LogConfig: { Type: 'json-file', Config: {} }, Privileged: false },
    Mounts: [{ Type: 'volume', Name: `${project}_postgres-data`, Destination: '/var/lib/postgresql/data' }],
    NetworkSettings: { Networks: { network: { NetworkID: 'network-id', Aliases: ['postgres'] } } }
  }]));
  const expected = Object.fromEntries(Object.entries(current).map(([service, c]) => [service,
    { id: c.Id.slice(0, 12), image: c.Config.Image, imageId: c.Image.slice(7), sha: service === 'postgres' ? null : sha }]));
  const environmentHash = bytesHash('private-env');
  const originalBytes = Buffer.from(JSON.stringify(current.postgres));
  current.postgres.Id = '4'.repeat(64); current.postgres.Config.Image = image;
  current.postgres.HostConfig.LogConfig = { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } };
  const previousBytes = Buffer.from(JSON.stringify({ format: 1, status: 'runtime-verified', targetSha: sha, selected: [], environmentHash, expected }));
  const latestPath = join(directory, 'latest.json'); writeFileSync(latestPath, previousBytes, { mode: 0o600 });
  const options = { latestPath, originalBytes, originalHash: bytesHash(originalBytes), project, environmentHash, toolSha: sha,
    capture: () => structuredClone(current), apply: true };
  return { root, directory, current, previousBytes, options };
}

test('maintenance has a distinct type, preserves original bytes, and validates retained proof', t => {
  const f = fixture(t);
  const preview = registerMaintenance({ ...f.options, apply: false });
  assert.equal(preview.applied, false); assert.equal(readdirSync(f.directory).length, 1);
  const result = registerMaintenance(f.options);
  const record = readDeploymentBaseline(f.options.latestPath);
  assert.equal(record.kind, 'postgres-log-maintenance'); assert.equal(record.status, 'maintenance-verified');
  assert.equal(record.beforeContainerId, '1'.repeat(64)); assert.equal(record.afterContainerId, '4'.repeat(64));
  assert.equal(record.expected.backend.id, '2'.repeat(12));
  assert.deepEqual(readFileSync(join(f.directory, record.evidence.priorRelease.path)), f.previousBytes);
  assert.equal(bytesHash(readFileSync(result.recordPath)), result.recordSha256);
  assert.throws(() => registerMaintenance(f.options), /Release record is incomplete/);
});

for (const [name, mutate] of [
  ['image', f => { f.current.postgres.Image = 'sha256:' + 'f'.repeat(64); }],
  ['volume', f => { f.current.postgres.Mounts[0].Name = 'other-data'; }],
  ['environment', f => { f.current.postgres.Config.Env.push('NEW=unsafe'); }],
  ['host configuration', f => { f.current.postgres.HostConfig.Privileged = true; }],
  ['log limits', f => { f.current.postgres.HostConfig.LogConfig.Config['max-file'] = '30'; }],
  ['network', f => { f.current.postgres.NetworkSettings.Networks.network.NetworkID = 'other'; }],
  ['unhealthy database', f => { f.current.postgres.State.Health.Status = 'unhealthy'; }],
  ['application drift', f => { f.current.backend.Id = '5'.repeat(64); }],
  ['application SHA', f => { f.current.frontend.Config.Labels['com.cogentia.release-sha'] = 'f'.repeat(40); }],
  ['original evidence hash', f => { f.options.originalHash = '0'.repeat(64); }],
  ['deployment env hash', f => { f.options.environmentHash = '0'.repeat(64); }]
]) test(`maintenance rejects ${name} mismatch without changing the pointer`, t => {
  const f = fixture(t); mutate(f); assert.throws(() => registerMaintenance(f.options));
  assert.deepEqual(readFileSync(f.options.latestPath), f.previousBytes);
});

test('shared deployment lock prevents concurrent maintenance', t => {
  const f = fixture(t);
  withDeploymentLock(f.options.project, () => assert.throws(() => registerMaintenance(f.options), /EEXIST/));
  assert.deepEqual(readFileSync(f.options.latestPath), f.previousBytes);
});
test('CAS does not overwrite a concurrent pointer change', t => {
  const f = fixture(t); let calls = 0;
  f.options.capture = () => {
    if (++calls === 2) writeFileSync(f.options.latestPath, 'concurrent-update');
    return structuredClone(f.current);
  };
  assert.throws(() => registerMaintenance(f.options), /changed concurrently/);
  assert.equal(readFileSync(f.options.latestPath, 'utf8'), 'concurrent-update');
});
test('runtime drift before publication leaves prior pointer intact', t => {
  const f = fixture(t); let calls = 0;
  f.options.capture = () => { if (++calls === 2) f.current.backend.Id = '5'.repeat(64); return structuredClone(f.current); };
  assert.throws(() => registerMaintenance(f.options), /recorded identity/);
  assert.deepEqual(readFileSync(f.options.latestPath), f.previousBytes);
});
test('post-publication verification failure safely restores only its own pointer', t => {
  const f = fixture(t); f.options.afterWrite = () => { throw new Error('post-write failure'); };
  assert.throws(() => registerMaintenance(f.options), /post-write failure/);
  assert.deepEqual(readFileSync(f.options.latestPath), f.previousBytes);
  assert.equal(readdirSync(f.directory).filter(name => name.startsWith('maintenance-')).length, 1);
});
test('rollback refuses to overwrite a newer writer', t => {
  const f = fixture(t); f.options.afterWrite = () => { writeFileSync(f.options.latestPath, 'newer-pointer'); throw new Error('concurrent writer'); };
  assert.throws(() => registerMaintenance(f.options), /concurrent writer/);
  assert.equal(readFileSync(f.options.latestPath, 'utf8'), 'newer-pointer');
});
test('reader rejects tampered evidence and a status-only fake maintenance record', t => {
  const f = fixture(t); registerMaintenance(f.options);
  const record = JSON.parse(readFileSync(f.options.latestPath));
  writeFileSync(join(f.directory, record.evidence.currentInspect.path), '{}');
  assert.throws(() => readDeploymentBaseline(f.options.latestPath), /hash mismatch/);
  writeFileSync(f.options.latestPath, JSON.stringify({ format: 1, status: 'maintenance-verified' }));
  assert.throws(() => readDeploymentBaseline(f.options.latestPath), /explicit validated evidence/);
});
