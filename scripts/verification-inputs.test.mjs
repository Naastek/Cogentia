import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { dependencyKey, dockerIdentity, toolchain, treeDigest } from './verification-cache.mjs';
import { changedInputFiles, createInputSnapshot } from './verification-inputs.mjs';
import { planVerification } from './verification-plan.mjs';
import { beginTaskExecution, collectTaskProof, finishTaskExecution, prepareTaskCache, publishTaskProof } from './verification-task-cache.mjs';
import { taskDefinitions } from './verification-tasks.mjs';

const frontendNodeModules = new URL('../frontend/node_modules/', import.meta.url);

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function fixture(t, { source = 'export const value = 1;\n', config = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-verification-inputs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '--quiet');
  git(root, 'config', 'user.email', 'verification@example.invalid');
  git(root, 'config', 'user.name', 'Verification Test');
  const file = (name, content = '') => {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), content);
  };
  file('.gitignore', 'node_modules\n*.ignored.json\noutput/\n');
  file('package.json', '{"private":true}');
  file('frontend/package.json', '{"private":true,"type":"module"}');
  file('backend/package.json', '{"private":true,"type":"module"}');
  file('frontend/tsconfig.app.json', JSON.stringify({
    extends: './tsconfig.ignored.json',
    compilerOptions: { module: 'NodeNext', moduleResolution: 'NodeNext', noEmit: true },
    include: ['src']
  }));
  file('frontend/tsconfig.ignored.json', JSON.stringify(config));
  file('frontend/src/main.ts', source);
  file('backend/src/server.ts', 'export const backend = true;\n');
  symlinkSync(frontendNodeModules.pathname, join(root, 'node_modules'));
  git(root, 'add', '.');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  return { root, file };
}

function snapshot(root) {
  // The fixture intentionally links to this checkout's installed TypeScript.
  // Supply a fixed receipt so input planning does not digest that external tree.
  return createInputSnapshot(root, {
    runtime: 'node-test-runtime',
    dependencies: { root: 'root-dependencies', frontend: 'frontend-dependencies', backend: 'backend-dependencies' }
  });
}

test('ordinary frontend pages do not invalidate backend tests, while unknown files invalidate every task', t => {
  const f = fixture(t);
  f.file('frontend/src/features/orders/OrdersPage.tsx', 'export const OrdersPage = () => null;\n');
  f.file('unregistered.input', 'must be conservative\n');
  const result = snapshot(f.root);

  assert.equal(result.tasks['backend-test'].files.includes('frontend/src/features/orders/OrdersPage.tsx'), false);
  for (const task of Object.values(result.tasks)) assert.ok(task.files.includes('unregistered.input'), task.id);
});

test('same-side test sources stay out of production builds unless production imports them', t => {
  const isolated = fixture(t);
  isolated.file('frontend/src/support.test.ts', 'export const testSupport = true;\n');
  assert.equal(snapshot(isolated.root).tasks['frontend-build'].files.includes('frontend/src/support.test.ts'), false);

  const imported = fixture(t, { source: "import { testSupport } from './support.test.js';\nexport { testSupport };\n" });
  imported.file('frontend/src/support.test.ts', 'export const testSupport = true;\n');
  assert.ok(snapshot(imported.root).tasks['frontend-build'].files.includes('frontend/src/support.test.ts'));
});

test('dynamic module loading and import globs widen the frontend production closure', t => {
  const f = fixture(t, { source: "const key = 'lazy';\nvoid import(`./${key}.js`);\nimport.meta.glob('./views/*.ts');\n" });
  f.file('frontend/src/views/lazy.ts', 'export const lazy = true;\n');
  f.file('frontend/src/unrelated.ts', 'export const unrelated = true;\n');
  const build = snapshot(f.root).tasks['frontend-build'];

  assert.ok(build.conservativeReasons.includes('dynamic-module-loading: frontend/src/main.ts'));
  assert.ok(build.conservativeReasons.includes('module-glob: frontend/src/main.ts'));
  assert.ok(build.files.includes('frontend/src/unrelated.ts'));
});

test('ignored tsconfig extends remain inputs and deletions are reported as changed inputs', t => {
  const f = fixture(t);
  const before = snapshot(f.root);
  assert.ok(before.files['frontend/tsconfig.ignored.json']);
  assert.ok(before.tasks['frontend-build'].files.includes('frontend/tsconfig.ignored.json'));

  rmSync(join(f.root, 'frontend/tsconfig.ignored.json'));
  f.file('unregistered.input', 'added after baseline\n');
  const after = snapshot(f.root);
  assert.deepEqual(changedInputFiles(before.files, after.files), ['frontend/tsconfig.ignored.json', 'unregistered.input']);
  assert.ok(after.tasks['frontend-build'].files.includes('unregistered.input'));
});

test('the sole Nx planner reports task-cache reuse read-only and rejects retired engines', t => {
  const f = fixture(t);
  rmSync(join(f.root, 'node_modules'), { recursive: true, force: true });
  for (const directory of ['node_modules', 'frontend/node_modules', 'backend/node_modules']) {
    mkdirSync(join(f.root, directory), { recursive: true });
    writeFileSync(join(f.root, directory, 'fixture.js'), 'module.exports = true;\n');
  }
  writeFileSync(join(f.root, '.gitignore'), 'node_modules\n*.ignored.json\noutput/\n');
  mkdirSync(join(f.root, 'output/verification'), { recursive: true });

  const runtime = toolchain(f.root);
  const docker = dockerIdentity(f.root);
  const dependencies = {};
  for (const domain of ['root', 'frontend', 'backend']) {
    const side = domain === 'root' ? '' : domain;
    dependencies[domain] = treeDigest(join(f.root, side, 'node_modules'), { dependencies: true });
    writeFileSync(join(f.root, 'output/verification', `${domain}-dependencies.json`), JSON.stringify({
      installed: dependencies[domain], key: dependencyKey(f.root, side, runtime)
    }));
  }

  const definitions = taskDefinitions(f.root);
  const task = definitions.find(item => item.id === 'frontend-build');
  mkdirSync(join(f.root, 'frontend/dist'), { recursive: true });
  mkdirSync(join(f.root, 'frontend/public/geo'), { recursive: true });
  writeFileSync(join(f.root, 'frontend/dist/app.js'), 'built\n');
  writeFileSync(join(f.root, 'frontend/public/geo/data.json'), '{}\n');
  const input = createInputSnapshot(f.root, { runtime, dependencies, docker });


  const runId = 'planner-cache-proof';
  const execution = prepareTaskCache(f.root, definitions, input, { runId });
  const entry = execution.tasks[task.id];
  const startedAt = Date.now() - 30;
  const runEntry = { name: task.id, status: 'passed', startedAt, finishedAt: startedAt + 17, durationMs: 17 };
  beginTaskExecution(f.root, task, input.tasks[task.id], entry, { runId });
  const written = finishTaskExecution(f.root, task, input.tasks[task.id], entry, runEntry, { runId });
  const evidence = collectTaskProof(f.root, task, input.tasks[task.id], entry, { ...runEntry, proofDigest: written.proofDigest }, { runId });
  publishTaskProof(f.root, task, input.tasks[task.id], entry, evidence);

  const statePath = join(f.root, 'output/verification/task-state/frontend-build.json');
  const proofPath = join(f.root, 'output/verification/task-proofs/frontend-build.json');
  const before = [readFileSync(statePath, 'utf8'), readFileSync(proofPath, 'utf8')];
  const nx = planVerification(f.root, { engine: 'nx' });
  const frontendBuild = nx.tasks.find(item => item.id === 'frontend-build');
  assert.equal(nx.readOnly, true);
  assert.equal(nx.taskCacheEnabled, true);
  assert.equal(frontendBuild.decision, 'reuse');
  assert.equal(frontendBuild.reason, 'valid-task-proof');
  assert.equal(frontendBuild.historicalDurationMs, 17);
  assert.equal(nx.tasks.find(item => item.id === 'frontend-audit').decision, 'execute');
  assert.equal(nx.tasks.find(item => item.id === 'frontend-audit').reason, 'always-live');
  assert.deepEqual([readFileSync(statePath, 'utf8'), readFileSync(proofPath, 'utf8')], before);

  const defaultPlan = planVerification(f.root);
  assert.equal(defaultPlan.engine, 'nx');
  assert.equal(defaultPlan.taskCacheEnabled, true);
  assert.equal(defaultPlan.tasks.find(item => item.id === 'frontend-build').decision, 'reuse');
  assert.throws(() => planVerification(f.root, { engine: 'legacy' }), /Only the nx scheduler/);
});
