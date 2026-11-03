import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import { NX_PATCHES, patchNxMinimatch } from './nx-minimatch-patch.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(join(root, 'package.json'));
const nxRoot = dirname(require.resolve('nx/package.json'));

function generators() {
  const filename = join(nxRoot, 'dist/src/generators/utils/glob.js');
  const localRequire = createRequire(filename);
  const exports = {};
  // Only workspace file enumeration is replaced. The installed Nx algorithm,
  // glob composition and actual minimatch dependency execute unchanged.
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    exports,
    require: id => id === '../../utils/workspace-context'
      ? { globWithWorkspaceContextSync: () => ['src/existing.ts', 'src/deleted.ts'], globWithWorkspaceContext: async () => ['src/existing.ts', 'src/deleted.ts'] }
      : localRequire(id)
  }, { filename });
  return exports;
}

test('Nx project selection preserves positive, negative, directory, tag, dot and invalid patterns', () => {
  const { findMatchingProjects, getMatchingStringsWithCache } = require(join(nxRoot, 'dist/src/utils/find-matching-projects.js'));
  const projects = {
    api: { data: { root: 'apps/api', tags: ['scope:server'] } },
    web: { data: { root: 'apps/web', tags: ['scope:client'] } },
    '.hidden': { data: { root: '.tools/hidden', tags: ['scope:tool'] } }
  };
  assert.deepEqual(findMatchingProjects(['name:*i*'], projects), ['api', '.hidden']);
  assert.deepEqual(findMatchingProjects(['*', '!name:w*'], projects), ['api', '.hidden']);
  assert.deepEqual(findMatchingProjects(['directory:apps/*'], projects), ['api', 'web']);
  assert.deepEqual(findMatchingProjects(['directory:**/hidden'], projects), ['.hidden']);
  assert.deepEqual(findMatchingProjects(['tag:scope:s*'], projects), ['api']);
  for (let n = 0; n < 2; n++) assert.deepEqual(getMatchingStringsWithCache('!*.tmp', ['a.ts', 'a.tmp', '.a.ts']), ['a.ts', '.a.ts']);
  for (const pattern of ['', '#comment']) assert.throws(() => getMatchingStringsWithCache(pattern, ['a']), /Invalid glob pattern/);
  assert.throws(() => getMatchingStringsWithCache('a'.repeat(65537), ['a']), /pattern is too long/);
  assert.deepEqual(getMatchingStringsWithCache('[', ['[', 'a']), ['[']);
});

test('Nx synchronous and asynchronous generator globs merge creates/deletes using official matching', async () => {
  const { glob, globAsync } = generators();
  const tree = { root, listChanges: () => [
    { type: 'CREATE', path: 'src/new.ts' }, { type: 'CREATE', path: 'src/.hidden.ts' },
    { type: 'CREATE', path: 'src/skip.js' }, { type: 'DELETE', path: 'src/deleted.ts' }
  ] };
  for (const call of [glob, globAsync]) {
    assert.deepEqual(Array.from(await call(tree, ['src/*.ts'])), ['src/existing.ts', 'src/new.ts']);
    assert.deepEqual(Array.from(await call(tree, ['src/*.ts', 'src/*.js'])), ['src/existing.ts', 'src/new.ts', 'src/skip.js']);
    assert.ok((await call(tree, ['!src/*.js'])).includes('src/new.ts'));
    await assert.rejects(async () => call(tree, ['#comment']), /Invalid glob pattern/);
    await assert.rejects(async () => call(tree, ['a'.repeat(65537)]), /pattern is too long/);
  }
});

test('Nx release tag strategy reads real local Git branches and tags with matching/negated/invalid patterns', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-nx-tags-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: directory, stdio: 'pipe' });
    git('init', '-b', 'release/main');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'base');
    git('tag', 'v1.0.0');
    git('switch', '-c', 'feature/other');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'other');
    git('tag', 'v2.0.0');
    git('switch', 'release/main');
    const child = spawnSync(process.execPath, ['--max-old-space-size=96', '--input-type=commonjs', '-e', `
      const assert = require('node:assert/strict');
      const {RepoGitTags} = require(${JSON.stringify(join(nxRoot, 'dist/src/command-line/release/utils/repository-git-tags.js'))});
      (async()=>{
        for (const pattern of ['release/*','!feature/*']) assert.deepEqual(await RepoGitTags.create().resolveTags([pattern]),['v2.0.0','v1.0.0']);
        for (const pattern of ['feature/*','#comment','','**/../'.repeat(80)+'a']) assert.deepEqual(await RepoGitTags.create().resolveTags([pattern]),['v1.0.0']);
        await assert.rejects(()=>RepoGitTags.create().resolveTags(['a'.repeat(65537)]),/pattern is too long/);
      })().catch(e=>{console.error(e);process.exitCode=1});
    `], { cwd: directory, encoding: 'utf8', timeout: 15000 });
    assert.equal(child.status, 0, child.stderr || child.error?.message);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('all installed minimatch copies are safe; malicious preprocessing stays bounded', () => {
  for (const domain of ['', 'frontend', 'backend']) {
    const lock = JSON.parse(readFileSync(join(root, domain, 'package-lock.json'), 'utf8'));
    const copies = Object.entries(lock.packages).filter(([path]) => path.endsWith('/minimatch'));
    assert.ok(copies.length > 0);
    for (const [, entry] of copies) assert.equal(entry.version, '11.0.4');
    const localRequire = createRequire(join(root, domain, 'package.json'));
    assert.equal(localRequire('minimatch/package.json').version, '11.0.4');
  }
  const child = spawnSync(process.execPath, ['--max-old-space-size=96', '--input-type=commonjs', '-e', `
    const assert = require('node:assert/strict');
    const {Minimatch} = require(${JSON.stringify(require.resolve('minimatch'))});
    const {getMatchingStringsWithCache} = require(${JSON.stringify(join(nxRoot, 'dist/src/utils/find-matching-projects.js'))});
    const filename = ${JSON.stringify(join(nxRoot, 'dist/src/generators/utils/glob.js'))};
    const localRequire = require('node:module').createRequire(filename);
    const generator = {};
    require('node:vm').runInNewContext(require('node:fs').readFileSync(filename, 'utf8'), {
      exports: generator,
      require: id => id === '../../utils/workspace-context' ? {globWithWorkspaceContextSync:()=>[]} : localRequire(id)
    });
    for(const pattern of ['**/../'.repeat(80)+'a', '*('.repeat(12)+'a'+')'.repeat(12)+'b']) {
      const matcher = new Minimatch(pattern,{optimizationLevel:2});
      assert.equal(typeof matcher.match('a'.repeat(100)), 'boolean');
      assert.ok(Array.isArray(getMatchingStringsWithCache(pattern, ['a'.repeat(100)])));
      assert.ok(Array.isArray(generator.glob({root:process.cwd(),listChanges:()=>[{type:'CREATE',path:'a'.repeat(100)}]},[pattern])));
    }
  `], { cwd: root, encoding: 'utf8', timeout: 5000 });
  assert.equal(child.status, 0, child.stderr || child.error?.message);
});

function patchFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-nx-patch-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const nx = join(directory, 'node_modules/nx');
  mkdirSync(nx, { recursive: true });
  writeFileSync(join(nx, 'package.json'), JSON.stringify({ version: '23.3.0' }));
  mkdirSync(join(directory, 'node_modules/minimatch'), { recursive: true });
  writeFileSync(join(directory, 'node_modules/minimatch/package.json'), JSON.stringify({ version: '11.0.4' }));
  const originals = new Map();
  for (const patch of NX_PATCHES) {
    let content = readFileSync(join(nxRoot, patch.file), 'utf8');
    for (const [before, after] of patch.replacements) content = content.replace(after, before);
    const file = join(nx, patch.file);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    originals.set(file, content);
  }
  return { root: directory, nx, originals };
}

test('Nx patch refuses an ignored postinstall, applies exact known bytes, and is idempotent', t => {
  const fixture = patchFixture(t);
  assert.throws(() => patchNxMinimatch({ root: fixture.root, check: true }), /patch missing/);
  assert.deepEqual(patchNxMinimatch({ root: fixture.root }), { checked: 3, changed: 3 });
  assert.deepEqual(patchNxMinimatch({ root: fixture.root }), { checked: 3, changed: 0 });
  assert.deepEqual(patchNxMinimatch({ root: fixture.root, check: true }), { checked: 3, changed: 0 });
  const first = [...fixture.originals][0];
  writeFileSync(first[0], first[1]);
  assert.deepEqual(patchNxMinimatch({ root: fixture.root }), { checked: 3, changed: 1 });
});

test('Nx patch rejects unknown version or bytes before modifying any target', t => {
  const fixture = patchFixture(t);
  writeFileSync(join(fixture.nx, 'package.json'), JSON.stringify({ version: '23.3.1' }));
  assert.throws(() => patchNxMinimatch({ root: fixture.root }), /requires nx 23.3.0/);
  writeFileSync(join(fixture.nx, 'package.json'), JSON.stringify({ version: '23.3.0' }));
  const minimatchMetadata = join(fixture.root, 'node_modules/minimatch/package.json');
  writeFileSync(minimatchMetadata, JSON.stringify({ version: '10.2.6' }));
  assert.throws(() => patchNxMinimatch({ root: fixture.root }), /requires minimatch 11.0.4/);
  writeFileSync(minimatchMetadata, JSON.stringify({ version: '11.0.4' }));
  const last = [...fixture.originals].at(-1);
  writeFileSync(last[0], last[1] + '// unexpected change\n');
  assert.throws(() => patchNxMinimatch({ root: fixture.root }), /Unknown Nx patch bytes/);
  for (const [file, original] of [...fixture.originals].slice(0, -1)) assert.equal(readFileSync(file, 'utf8'), original);
});
