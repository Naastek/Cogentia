import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const node = process.execPath;
const nodeCommand = `'${node.replaceAll("'", "'\\''")}'`;
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixturePrefix = 'cogentia-nx-cache-';

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function inside(root, path) {
  const value = relative(root, path);
  return value === '' || (!value.startsWith('..') && !value.includes(`..${process.sep}`));
}

function createFixture(t) {
  const root = mkdtempSync(join(tmpdir(), fixturePrefix));
  const cacheDirectory = join(root, '.nx-cache-owned-by-integration-test');
  const workspaceData = join(cacheDirectory, 'workspace-data');
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // Nx is copied into the fixture so this test never writes cache or daemon
  // state next to Cogentia's installed dependencies.
  cpSync(join(repositoryRoot, 'node_modules'), join(root, 'node_modules'), {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    verbatimSymlinks: true
  });
  writeJson(join(root, 'package.json'), { name: 'nx-cache-integration-fixture', private: true });
  writeJson(join(root, 'nx.json'), {
    $schema: './node_modules/nx/schemas/nx-schema.json',
    neverConnectToCloud: true,
    useDaemonProcess: false,
    cacheDirectory: '.nx-cache-owned-by-integration-test'
  });

  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(join(root, 'scripts', 'producer.mjs'), `
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const target = process.argv[2];
const definitions = {
  test: { project: 'projects/quality', key: 'TEST_KEY' },
  build: { project: 'projects/application', key: 'BUILD_KEY' },
  live: { project: 'projects/audit', key: 'LIVE_KEY' },
  fail: { project: 'projects/quality', key: 'FAIL_KEY' }
};
const definition = definitions[target];
if (!definition) throw new Error('unknown fixture target ' + target);
const root = process.cwd();
const countPath = join(root, '.attempts-not-an-nx-output', target + '.count');
let count = 0;
try { count = Number(readFileSync(countPath, 'utf8')); } catch { /* first attempt */ }
count += 1;
mkdirSync(dirname(countPath), { recursive: true });
writeFileSync(countPath, String(count));
const completedAt = new Date().toISOString();
if (target !== 'fail') {
  const output = join(root, definition.project, 'output');
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, target + '.artifact'), target + ':' + process.env[definition.key] + ':' + count + '\\n');
  writeFileSync(join(output, target + '.proof.json'), JSON.stringify({ target, key: process.env[definition.key], count, completedAt }) + '\\n');
}
if (target === 'fail') {
  process.stderr.write('intentional fixture failure after actual attempt ' + count + '\\n');
  process.exit(23);
}
`);

  const target = (name, key, outputs, extra = {}) => ({
    executor: 'nx:run-commands',
    cache: extra.cache ?? true,
    inputs: [{ env: key }, { externalDependencies: [] }],
    ...(outputs ? { outputs } : {}),
    ...(extra.dependsOn ? { dependsOn: extra.dependsOn } : {}),
    options: { command: `${nodeCommand} scripts/producer.mjs ${name}`, cwd: '.' }
  });
  const outputs = (project, name) => [`{projectRoot}/output/${name}.artifact`, `{projectRoot}/output/${name}.proof.json`];
  writeJson(join(root, 'projects', 'quality', 'project.json'), {
    name: 'quality', root: 'projects/quality', targets: {
      test: target('test', 'TEST_KEY', outputs('quality', 'test')),
      fail: target('fail', 'FAIL_KEY')
    }
  });
  writeJson(join(root, 'projects', 'application', 'project.json'), {
    name: 'application', root: 'projects/application', targets: {
      build: target('build', 'BUILD_KEY', outputs('application', 'build'), { dependsOn: ['quality:test'] })
    }
  });
  writeJson(join(root, 'projects', 'audit', 'project.json'), {
    name: 'audit', root: 'projects/audit', targets: {
      live: target('live', 'LIVE_KEY', outputs('audit', 'live'), { cache: false })
    }
  });
  return { root, cacheDirectory, workspaceData };
}

function nxEnvironment({ cacheDirectory, workspaceData }, values) {
  const env = { ...process.env };
  // A root-gate invocation can export COGENTIA/NX paths. This nested fixture
  // owns every cache and workspace-data path, and must not inherit either.
  for (const key of Object.keys(env)) {
    if (key.startsWith('COGENTIA_') || key.startsWith('NX_')) delete env[key];
  }
  return {
    ...env,
    ...values,
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    NX_DAEMON: 'false',
    NX_CACHE_PROJECT_GRAPH: 'false',
    NX_ISOLATE_PLUGINS: 'false',
    NX_NATIVE_COMMAND_RUNNER: 'false',
    NX_INTERACTIVE: 'false',
    NX_CACHE_FAILURES: 'false',
    NX_NO_CLOUD: 'true',
    NX_CACHE_DIRECTORY: cacheDirectory,
    NX_WORKSPACE_DATA_DIRECTORY: workspaceData
  };
}

function run(fixture, task, values, { skipCache = false, expectSuccess = true } = {}) {
  const args = [join(fixture.root, 'node_modules', '.bin', 'nx'), 'run', task, '--output-style=static'];
  if (skipCache) args.push('--skip-nx-cache');
  const result = spawnSync(node, args, {
    cwd: fixture.root,
    encoding: 'utf8',
    timeout: 60_000,
    env: nxEnvironment(fixture, values)
  });
  const diagnostics = `nx ${args.slice(1).join(' ')}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`;
  if (result.error) throw new Error(`${diagnostics}\nspawn error: ${result.error.message}`);
  if (expectSuccess) assert.equal(result.status, 0, diagnostics);
  else assert.notEqual(result.status, 0, diagnostics);
  return { ...result, diagnostics };
}

function attempts(root, target) {
  const path = join(root, '.attempts-not-an-nx-output', `${target}.count`);
  return existsSync(path) ? Number(readFileSync(path, 'utf8')) : 0;
}

function proof(root, project, target) {
  return JSON.parse(readFileSync(join(root, 'projects', project, 'output', `${target}.proof.json`), 'utf8'));
}

test('Nx 23 local cache restores declared outputs, scopes environment invalidation, and never caches live or failed targets', { timeout: 120_000 }, t => {
  const fixture = createFixture(t);
  const v1 = { TEST_KEY: 'test-v1', BUILD_KEY: 'build-v1', LIVE_KEY: 'live-v1', FAIL_KEY: 'fail-v1' };

  run(fixture, 'application:build', v1);
  assert.deepEqual([attempts(fixture.root, 'test'), attempts(fixture.root, 'build')], [1, 1], 'first run is actual');
  const firstTestProof = proof(fixture.root, 'quality', 'test');
  const firstBuildProof = proof(fixture.root, 'application', 'build');
  assert.ok(Date.parse(firstTestProof.completedAt), 'actual test proof has a completion time');
  assert.ok(Date.parse(firstBuildProof.completedAt), 'actual build proof has a completion time');

  for (const project of ['quality', 'application']) rmSync(join(fixture.root, 'projects', project, 'output'), { recursive: true, force: true });
  run(fixture, 'application:build', v1);
  assert.deepEqual([attempts(fixture.root, 'test'), attempts(fixture.root, 'build')], [1, 1], 'cache restore does not execute producers');
  assert.deepEqual(proof(fixture.root, 'quality', 'test'), firstTestProof, 'test proof restored without a new completion time');
  assert.deepEqual(proof(fixture.root, 'application', 'build'), firstBuildProof, 'build proof restored without a new completion time');

  const v2 = { ...v1, TEST_KEY: 'test-v2' };
  run(fixture, 'application:build', v2);
  assert.deepEqual([attempts(fixture.root, 'test'), attempts(fixture.root, 'build')], [2, 1], 'TEST_KEY invalidates test without invalidating dependent build');

  const v3 = { ...v2, BUILD_KEY: 'build-v2' };
  run(fixture, 'application:build', v3);
  assert.deepEqual([attempts(fixture.root, 'test'), attempts(fixture.root, 'build')], [2, 2], 'each task generation token invalidates only that task');

  run(fixture, 'application:build', v3, { skipCache: true });
  assert.deepEqual([attempts(fixture.root, 'test'), attempts(fixture.root, 'build')], [3, 3], '--skip-nx-cache forces actual dependency and target execution');

  assert.ok(inside(fixture.root, fixture.cacheDirectory), 'only the fixture-owned cache directory may be removed');
  rmSync(fixture.cacheDirectory, { recursive: true, force: true });
  run(fixture, 'application:build', v3);
  assert.deepEqual([attempts(fixture.root, 'test'), attempts(fixture.root, 'build')], [4, 4], 'deleting the owned cache causes actual execution');

  run(fixture, 'audit:live', v3);
  run(fixture, 'audit:live', v3);
  assert.equal(attempts(fixture.root, 'live'), 2, 'cache:false live audit executes every time');

  const firstFailure = run(fixture, 'quality:fail', v3, { expectSuccess: false });
  assert.match(firstFailure.diagnostics, /intentional fixture failure/);
  run(fixture, 'quality:fail', v3, { expectSuccess: false });
  assert.equal(attempts(fixture.root, 'fail'), 2, 'NX_CACHE_FAILURES=false keeps a failed target out of the cache');
  console.log('Nx cache integration: 10 real Nx invocations passed (fixture cleaned after test).');
});
