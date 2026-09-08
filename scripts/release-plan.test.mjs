import assert from 'node:assert/strict';
import test from 'node:test';
import { affectsService, assertReleaseState, parseContainerState, planRelease } from './release-plan.mjs';

const oldSha = 'a'.repeat(40);
const sha = 'b'.repeat(40);
const current = Object.fromEntries(['postgres', 'backend', 'frontend'].map(service => [service, {
  id: `${service}-container`, image: `${service}:old`, imageId: 'c'.repeat(64), sha: service === 'postgres' ? null : oldSha
}]));
const plan = (changes, options = {}) => planRelease({ sha, current, changes: { backend: [], frontend: [], ...changes }, ...options });

test('auto publishes only a changed frontend and preserves the real backend version and identity', () => {
  const result = plan({ frontend: ['frontend/src/App.tsx'] });
  assert.deepEqual(result.selected, ['frontend']);
  assert.deepEqual(result.expected.backend, current.backend);
  assert.deepEqual(result.expected.postgres, current.postgres);
  assert.deepEqual(result.expected.frontend, { sha });
  assert.equal(result.backupRequired, false);
});

test('auto compares each side to its own live source, including a change accumulated across skipped releases', () => {
  const result = plan({ backend: ['backend/src/app.ts'], frontend: [] });
  assert.deepEqual(result.selected, ['backend']);
  assert.equal(result.backupRequired, true);
  assert.equal(result.expected.frontend.sha, oldSha);
});

test('explicit scope cannot omit required API or other-side changes', () => {
  assert.throws(() => plan({ backend: ['backend/src/app.ts'], frontend: ['frontend/src/api/client.ts'] }, { scope: 'frontend' }), /omits required backend/);
  assert.throws(() => plan({ frontend: ['frontend/src/App.tsx'] }, { scope: 'backend' }), /omits required frontend/);
});

test('shared deployment inputs and unclassified runtime inputs require both sides', () => {
  for (const path of ['docker-compose.staging.yml', 'scripts/compose.sh', 'scripts/release-plan.mjs', 'new-runtime.json']) {
    assert.equal(affectsService(path, 'backend'), true);
    assert.equal(affectsService(path, 'frontend'), true);
    assert.deepEqual(plan({ backend: [path], frontend: [path] }).selected, ['backend', 'frontend']);
  }
  assert.deepEqual(plan({}, { environmentChanged: true }).selected, ['backend', 'frontend']);
  assert.throws(() => plan({}, { environmentChanged: true, scope: 'frontend' }), /omits required backend/);
});

test('documentation/check-only change is a no-op but explicit all can perform a verified redeploy', () => {
  const paths = ['docs/architecture.md', 'README.md', 'scripts/check-all.mjs', 'scripts/release-plan.test.mjs'];
  assert.deepEqual(plan({ backend: paths, frontend: paths }).selected, []);
  assert.deepEqual(plan({}, { scope: 'all' }).selected, ['backend', 'frontend']);
});

test('unknown and abbreviated live identities fail closed', () => {
  for (const value of [null, 'local', 'a'.repeat(12)]) {
    assert.throws(() => plan({}, { current: { ...current, backend: { ...current.backend, sha: value } } }), /no verified full release SHA/);
  }
});

test('actual container and image identity changes are rejected even with the same source label', () => {
  for (const service of ['postgres', 'backend', 'frontend']) {
    for (const field of ['id', 'image', 'imageId']) {
      assert.throws(() => assertReleaseState(current, { ...current, [service]: { ...current[service], [field]: 'replacement' } }), /does not match/);
    }
  }
});

test('container state requires unique healthy services and accepts array or JSON-lines', () => {
  const rows = ['postgres', 'backend', 'frontend'].map(service => ({
    Service: service, ID: service, Image: `${service}:old`, State: 'running', Health: service === 'frontend' ? '' : 'healthy',
    Labels: `com.cogentia.release-sha=${oldSha}`
  }));
  for (const input of [JSON.stringify(rows), rows.map(row => JSON.stringify(row)).join('\n')]) {
    assert.equal(parseContainerState(input).frontend.sha, oldSha);
  }
  assert.throws(() => parseContainerState(JSON.stringify([...rows, rows[1]])), /exactly one backend/);
  assert.throws(() => parseContainerState(JSON.stringify(rows.map(row => row.Service === 'backend' ? { ...row, Health: 'starting' } : row))), /not healthy/);
});
