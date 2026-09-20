import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CACHE_VERSION, CHECK_TTL_MS, cacheMatches, cleanTaskBuildOutputs, environmentFingerprint, executionIdentity, fresh, sourceFingerprint, treeDigest } from './verification-cache.mjs';

function directory(t) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-verification-cache-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

test('source identity survives committing unchanged bytes, including deletions', t => {
  const root = directory(t);
  git(root, 'init', '--quiet');
  git(root, 'config', 'user.email', 'verification@example.invalid');
  git(root, 'config', 'user.name', 'Verification Test');
  writeFileSync(join(root, 'first.txt'), 'first');
  git(root, 'add', '.');
  git(root, 'commit', '--quiet', '-m', 'first');
  rmSync(join(root, 'first.txt'));
  writeFileSync(join(root, 'next.txt'), 'next');
  const before = sourceFingerprint(root);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'next');
  assert.equal(sourceFingerprint(root), before);
  writeFileSync(join(root, 'next.txt'), 'NEXT');
  assert.notEqual(sourceFingerprint(root), before);
});

test('ignored local environment files invalidate source identity without exposing values', t => {
  const root = directory(t);
  git(root, 'init', '--quiet');
  writeFileSync(join(root, '.gitignore'), '.env*\noutput/\n');
  const before = sourceFingerprint(root);
  writeFileSync(join(root, '.env.local'), 'AUTH_SECRET=synthetic-not-a-real-secret');
  const after = sourceFingerprint(root);
  assert.notEqual(after, before);
  assert.match(after, /^[a-f0-9]{64}$/);
  mkdirSync(join(root, 'output'));
  writeFileSync(join(root, 'output/log'), 'noise');
  assert.equal(sourceFingerprint(root), after);
});

test('dependency hashes detect byte corruption and missing files while excluding compiler caches', t => {
  const root = directory(t);
  writeFileSync(join(root, 'library.js'), 'original');
  const before = treeDigest(root, { dependencies: true });
  mkdirSync(join(root, '.tmp'));
  writeFileSync(join(root, '.tmp/build.tsbuildinfo'), 'cache');
  assert.equal(treeDigest(root, { dependencies: true }), before);
  writeFileSync(join(root, 'library.js'), 'modified');
  assert.notEqual(treeDigest(root, { dependencies: true }), before);
  rmSync(join(root, 'library.js'));
  assert.notEqual(treeDigest(root, { dependencies: true }), before);
});

test('ignored source files consumed by compilers still invalidate checks', t => {
  const root = directory(t);
  git(root, 'init', '--quiet');
  mkdirSync(join(root, 'frontend/src'), { recursive: true });
  writeFileSync(join(root, '.gitignore'), '*.generated.ts\n');
  const before = sourceFingerprint(root);
  writeFileSync(join(root, 'frontend/src/types.generated.ts'), 'export type Value = string;');
  assert.notEqual(sourceFingerprint(root), before);
});

test('external dependency links fail closed', t => {
  const root = directory(t);
  const outside = directory(t);
  writeFileSync(join(outside, 'file'), 'outside');
  symlinkSync(join(outside, 'file'), join(root, 'external'));
  assert.throws(() => treeDigest(root), /external/);
});

test('changed, expired, failed and future-dated receipts cannot pass', () => {
  const now = Date.now();
  const input = { source: 'source', docker: 'docker' };
  const receipt = { version: CACHE_VERSION, status: 'passed', input, artifacts: 'artifacts', checkedAt: now };
  assert.equal(cacheMatches(receipt, input, 'artifacts', now), true);
  assert.equal(cacheMatches(receipt, input, null, now), false);
  assert.equal(cacheMatches(receipt, { ...input, docker: null }, 'artifacts', now), false);
  assert.equal(cacheMatches(receipt, { ...input, source: 'changed' }, 'artifacts', now), false);
  assert.equal(cacheMatches({ ...receipt, status: 'failed' }, input, 'artifacts', now), false);
  assert.equal(cacheMatches(receipt, input, 'artifacts', now + CHECK_TTL_MS), false);
  assert.equal(cacheMatches({ ...receipt, checkedAt: now + 1 }, input, 'artifacts', now), false);
  assert.equal(fresh('123', 100, now), false);
});

test('environment identity tracks execution settings without storing plaintext secrets', () => {
  const before = environmentFingerprint({ PATH: '/one', AUTH_SECRET: 'synthetic', PWD: '/a' });
  assert.equal(environmentFingerprint({ PATH: '/one', AUTH_SECRET: 'synthetic', PWD: '/b' }), before);
  assert.notEqual(environmentFingerprint({ PATH: '/two', AUTH_SECRET: 'synthetic' }), before);
  assert.notEqual(environmentFingerprint({ PATH: '/one', AUTH_SECRET: 'changed' }), before);
  assert.match(before, /^[a-f0-9]{64}$/);
});


test('ignored runtime databases and backups do not become source while tool-readable scripts remain inputs', t => {
  const root = directory(t);
  git(root, 'init', '--quiet');
  writeFileSync(join(root, '.gitignore'), 'backend/data/\nbackend/backups/\n');
  for (const folder of ['backend/data/owned-local', 'backend/backups']) mkdirSync(join(root, folder), { recursive: true });
  const before = sourceFingerprint(root);
  writeFileSync(join(root, 'backend/backups/pre-restore.dump'), 'synthetic pg_dump output');
  writeFileSync(join(root, 'backend/data/owned-local/PG_VERSION'), '17');
  assert.equal(sourceFingerprint(root), before);
  writeFileSync(join(root, 'backend/backups/check.mjs'), 'export const checked = true;');
  assert.notEqual(sourceFingerprint(root), before, 'ESLint still sees ignored scripts in runtime directories');
});

test('execution identity binds receipts to this checkout while unchanged commits keep identity', t => {
  const root = directory(t);
  const other = directory(t);
  for (const candidate of [root, other]) {
    git(candidate, 'init', '--quiet');
    git(candidate, 'config', 'user.email', 'verification@example.invalid');
    git(candidate, 'config', 'user.name', 'Verification Test');
    writeFileSync(join(candidate, 'same.txt'), 'same');
    git(candidate, 'add', '.');
    git(candidate, 'commit', '--quiet', '-m', 'initial');
  }
  const before = executionIdentity(root);
  git(root, 'commit', '--allow-empty', '--quiet', '-m', 'unchanged');
  assert.equal(executionIdentity(root), before);
  assert.notEqual(executionIdentity(other), before, 'different checkout inode/path must reject a local receipt');
});

test('environment fingerprint removes only verification control values', () => {
  const base = {
    PATH: '/one', COGENTIA_LOCAL_PREVIEW_CONFIG: '/safe/local-preview.json',
    COGENTIA_NX_RUN_DIRECTORY: '/run/a', COGENTIA_TASK_CACHE_PLAN: '/plan/a',
    COGENTIA_VERIFICATION_TASK_ABC: 'token-a', COGENTIA_TEST_TIMINGS_DIRECTORY: '/timing/a'
  };
  const fingerprint = environmentFingerprint(base);
  assert.equal(environmentFingerprint({
    ...base, COGENTIA_NX_RUN_DIRECTORY: '/run/b', COGENTIA_TASK_CACHE_PLAN: '/plan/b',
    COGENTIA_VERIFICATION_TASK_ABC: 'token-b', COGENTIA_TEST_TIMINGS_DIRECTORY: '/timing/b'
  }), fingerprint);
  assert.notEqual(environmentFingerprint({ ...base, COGENTIA_LOCAL_PREVIEW_CONFIG: '/safe/other.json' }), fingerprint);
});

test('build cleanup removes only canonical compiler outputs and preserves business/runtime data', t => {
  const root = directory(t);
  for (const folder of ['frontend/dist', 'frontend/public/geo', 'backend/dist', 'backend/data/owned', 'backend/backups', 'output/unrelated']) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  writeFileSync(join(root, 'frontend/dist/app.js'), 'build');
  writeFileSync(join(root, 'frontend/public/geo/map.json'), 'geo');
  writeFileSync(join(root, 'backend/dist/server.js'), 'build');
  writeFileSync(join(root, 'backend/data/owned/PG_VERSION'), 'business data');
  writeFileSync(join(root, 'backend/backups/pre-build.dump'), 'backup');
  writeFileSync(join(root, 'output/unrelated/keep.txt'), 'keep');

  cleanTaskBuildOutputs(root, { id: 'frontend-build', kind: 'build', outputs: ['frontend/dist', 'frontend/public/geo'] });
  assert.equal(exists(join(root, 'frontend/dist')), false);
  assert.equal(exists(join(root, 'frontend/public/geo')), false);
  assert.equal(exists(join(root, 'backend/dist')), true);
  cleanTaskBuildOutputs(root, { id: 'backend-build', kind: 'build', outputs: ['backend/dist'] });
  assert.equal(exists(join(root, 'backend/dist')), false);
  assert.equal(readFileSync(join(root, 'backend/data/owned/PG_VERSION'), 'utf8'), 'business data');
  assert.equal(readFileSync(join(root, 'backend/backups/pre-build.dump'), 'utf8'), 'backup');
  assert.equal(readFileSync(join(root, 'output/unrelated/keep.txt'), 'utf8'), 'keep');
});

test('build cleanup rejects parent paths, output contract changes and symbolic links', t => {
  const root = directory(t);
  assert.throws(() => cleanTaskBuildOutputs(root, { id: 'frontend-build', kind: 'build', outputs: ['frontend'] }), /cleanup contract/);

  const outside = directory(t);
  mkdirSync(join(root, 'frontend'), { recursive: true });
  symlinkSync(outside, join(root, 'frontend', 'dist'));
  assert.throws(() => cleanTaskBuildOutputs(root, { id: 'frontend-build', kind: 'build', outputs: ['frontend/dist', 'frontend/public/geo'] }), /unsafe/);

  const linkedRoot = directory(t);
  symlinkSync(outside, join(linkedRoot, 'frontend'));
  assert.throws(() => cleanTaskBuildOutputs(linkedRoot, { id: 'frontend-build', kind: 'build', outputs: ['frontend/dist', 'frontend/public/geo'] }), /unsafe/);
});
function exists(path) {
  try { readFileSync(path); return true; } catch {
    try { return Boolean(lstatSync(path)); } catch { return false; }
  }
}

test('build cleanup also rejects dangling output symlinks before cleanup', t => {
  const root = directory(t);
  const outside = directory(t);
  mkdirSync(join(root, 'frontend'), { recursive: true });
  symlinkSync(join(outside, 'missing-target'), join(root, 'frontend', 'dist'));
  assert.throws(() => cleanTaskBuildOutputs(root, {
    id: 'frontend-build', kind: 'build', outputs: ['frontend/dist', 'frontend/public/geo']
  }), /unsafe/);
});
