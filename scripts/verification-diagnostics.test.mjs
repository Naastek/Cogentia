import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { captureEnvironmentDiagnostic, describeEnvironmentChanges } from './verification-diagnostics.mjs';
import { environmentFingerprint } from './verification-cache.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-env-diagnostics-'));
  const directory = join(root, 'verification');
  mkdirSync(directory, { mode: 0o700 });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, directory, key: join(directory, 'environment-diagnostic.key') };
}

test('explains environment changes without exposing values or key material; eligibility is unchanged', t => {
  const f = fixture(t);
  const env = { AUTH_SECRET: 'synthetic-secret-before', PATH: '/synthetic/first', REMOVE_ME: 'private-old', PWD: '/one' };
  const next = { AUTH_SECRET: 'synthetic-secret-after', PATH: env.PATH, NEW_FLAG: 'private-new', PWD: '/two' };
  const before = captureEnvironmentDiagnostic(f.directory, env);
  const after = captureEnvironmentDiagnostic(f.directory, next);
  assert.deepEqual(describeEnvironmentChanges(before, after), {
    status: 'compared', added: ['NEW_FLAG'], removed: ['REMOVE_ME'], changed: ['AUTH_SECRET']
  });
  const serialized = JSON.stringify([before, after, describeEnvironmentChanges(before, after)]);
  for (const value of [...Object.values(env), ...Object.values(next), readFileSync(f.key).toString('hex')]) {
    assert.equal(serialized.includes(value), false);
  }
  assert.equal(statSync(f.key).mode & 0o777, 0o600);
  assert.notEqual(environmentFingerprint(env), environmentFingerprint(next));
  assert.deepEqual(describeEnvironmentChanges(before, captureEnvironmentDiagnostic(f.directory, { ...env, PWD: '/other' })), {
    status: 'compared', added: [], removed: [], changed: []
  });
});

test('same keys and values in another checkout have different private digests; missing baseline is explicit', t => {
  const a = fixture(t); const b = fixture(t);
  const env = { AUTH_SECRET: 'low-entropy-synthetic-value' };
  const first = captureEnvironmentDiagnostic(a.directory, env);
  const second = captureEnvironmentDiagnostic(b.directory, env);
  assert.notEqual(first.entries.AUTH_SECRET, second.entries.AUTH_SECRET);
  assert.equal(describeEnvironmentChanges(first, second).status, 'key-changed');
  assert.equal(describeEnvironmentChanges(null, first).status, 'baseline-missing');
  assert.equal(describeEnvironmentChanges({ entries: {} }, first).status, 'baseline-invalid');
});

test('symlink, shared or malformed key files disable diagnostics without reading or modifying the target', t => {
  for (const kind of ['symlink', 'permissions', 'malformed']) {
    const f = fixture(t);
    const outside = join(f.root, 'outside');
    writeFileSync(outside, 'do-not-change');
    if (kind === 'symlink') symlinkSync(outside, f.key);
    else {
      writeFileSync(f.key, kind === 'malformed' ? 'short' : Buffer.alloc(32), { mode: 0o600 });
      if (kind === 'permissions') chmodSync(f.key, 0o644);
    }
    assert.equal(captureEnvironmentDiagnostic(f.directory, { AUTH_SECRET: 'synthetic' }), null);
    assert.equal(readFileSync(outside, 'utf8'), 'do-not-change');
  }
  assert.equal(describeEnvironmentChanges(null, null).status, 'unavailable');
});

test('uses exactly the existing volatile-control exclusions and rejects unsafe diagnostic names', t => {
  const f = fixture(t);
  const before = captureEnvironmentDiagnostic(f.directory, { PGDATABASE: 'local', COGENTIA_NX_RUN_DIRECTORY: '/a' });
  const after = captureEnvironmentDiagnostic(f.directory, { PGDATABASE: 'changed', COGENTIA_NX_RUN_DIRECTORY: '/b' });
  assert.deepEqual(describeEnvironmentChanges(before, after).changed, ['PGDATABASE']);
  const other = fixture(t);
  assert.equal(captureEnvironmentDiagnostic(other.directory, { 'unsafe\nkey': 'value' }), null);
  assert.equal(existsSync(other.key), false);
});
