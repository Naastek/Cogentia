import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CACHE_VERSION, CHECK_TTL_MS, cacheMatches, environmentFingerprint, fresh, sourceFingerprint, treeDigest } from './verification-cache.mjs';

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
