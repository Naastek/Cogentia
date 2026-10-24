import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { ciTaskPlan, runCiGroup, validateCiDependencies } from './verification-ci.mjs';
import { runNxTask } from './nx-task.mjs';
import { taskDefinitions } from './verification-tasks.mjs';

const repository = dirname(dirname(fileURLToPath(import.meta.url)));

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cogentia-ci-partition-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const directory of ['scripts', 'frontend', 'backend']) mkdirSync(join(root, directory));
  for (const side of ['', 'frontend', 'backend']) writeFileSync(join(root, side, 'package.json'), '{}');
  for (const name of ['verify-architecture', 'verify-ui-contract', 'example', 'new-regression']) {
    writeFileSync(join(root, 'scripts', `${name}.test.mjs`), '// synthetic registry member\n');
  }
  return root;
}

function recorder({ fail = [], calls = [] } = {}) {
  return async ({ id, env }) => {
    calls.push({ id, env });
    if (fail.includes(id)) throw new Error('Synthetic failure.');
    return { name: id, status: 'passed', durationMs: 1 };
  };
}

test('CI partitions cover every canonical non-install task exactly once, including newly added regressions and root audit', () => {
  const definitions = taskDefinitions(repository);
  const plans = ['verification', 'frontend', 'backend'].map(group => ciTaskPlan(repository, group));
  const ids = plans.flatMap(plan => plan.checks.map(task => task.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids.sort(), definitions.filter(task => task.kind !== 'install').map(task => task.id).sort());
  assert.ok(ids.includes('verification-ci-tests'));
  assert.ok(ids.includes('root-audit'));
  assert.ok(ids.includes('dependency-security-regressions-tests'));
  assert.ok(ids.includes('nx-cache.integration-tests'));
  assert.deepEqual(plans[0].installs.map(task => task.id).sort(), ['backend-install', 'frontend-install', 'root-install']);
  assert.deepEqual(plans[1].installs.map(task => task.id), ['frontend-install']);
  assert.deepEqual(plans[2].installs.map(task => task.id), ['backend-install']);
  assert.deepEqual(plans[1].checks.find(task => task.id === 'frontend-build').command, ['npm', 'run', 'bundle']);
});

test('a failed early audit does not prevent independent contracts or newly registered script regressions', async t => {
  const root = fixture(t);
  const calls = [];
  const result = await runCiGroup({ root, group: 'verification', runTask: recorder({ fail: ['root-audit'], calls }) });
  assert.equal(result.status, 'failed');
  const ids = calls.map(call => call.id);
  assert.ok(ids.indexOf('root-audit') < ids.indexOf('verify-architecture-tests'));
  assert.ok(ids.includes('example-tests'));
  assert.ok(ids.includes('new-regression-tests'));
  assert.equal(result.tasks.filter(task => task.status === 'failed').length, 1);
  assert.equal(result.tasks.some(task => task.status === 'skipped'), false);
});

test('unknown, cross-group and unplanned install dependencies are rejected instead of assumed complete', t => {
  const root = fixture(t);
  for (const [dependency, message] of [['not-registered', /unknown dependency/], ['backend-test', /cross-group dependency/],
    ['backend-install', /install .* outside its group plan/]]) {
    const definitions = structuredClone(taskDefinitions(root));
    definitions.find(task => task.id === 'frontend-test').dependsOn.push(dependency);
    const plan = {
      installs: definitions.filter(task => task.id === 'frontend-install'),
      checks: definitions.filter(task => task.project === 'frontend' && task.kind !== 'install')
    };
    assert.throws(() => validateCiDependencies(plan, definitions), message);
  }
});

test('installation failures block checks instead of validating a partially installed tree', async t => {
  const root = fixture(t);
  const calls = [];
  const result = await runCiGroup({ root, group: 'verification', runTask: recorder({ fail: ['frontend-install'], calls }) });
  assert.equal(result.status, 'failed');
  assert.deepEqual(calls.map(call => call.id).sort(), ['backend-install', 'frontend-install', 'root-install']);
  assert.ok(result.tasks.some(task => task.status === 'skipped'));
});

test('a failed dependency is skipped while all independent checks still run', async t => {
  const root = fixture(t);
  const calls = [];
  const plan = ciTaskPlan(root, 'verification');
  const failedTask = plan.checks.find(task => task.id === 'verify-architecture-tests');
  const result = await runCiGroup({ root, group: 'verification', runTask: recorder({ fail: [failedTask.id], calls }) });
  assert.equal(result.status, 'failed');
  assert.ok(calls.some(call => call.id === 'root-audit'));
  for (const task of plan.checks.filter(task => task.dependsOn.includes(failedTask.id))) {
    assert.ok(result.tasks.some(entry => entry.name === task.id && entry.status === 'skipped'));
  }
});

test('split frontend preparation executes its install once and its canonical checks once', async t => {
  const root = fixture(t);
  const calls = [];
  const runTask = recorder({ calls });
  assert.equal((await runCiGroup({ root, group: 'frontend', phase: 'install', runTask })).status, 'passed');
  assert.equal((await runCiGroup({ root, group: 'frontend', phase: 'checks', runTask })).status, 'passed');
  assert.equal(calls.filter(call => call.id === 'frontend-install').length, 1);
  const checks = calls.filter(call => call.id !== 'frontend-install').map(call => call.id);
  assert.equal(checks[0], 'frontend-audit');
  assert.deepEqual(checks.sort(), ciTaskPlan(root, 'frontend').checks.map(task => task.id).sort());
});

test('checks phase refuses missing, failed or incomplete installation status', async t => {
  const root = fixture(t);
  const calls = [];
  const runTask = recorder({ calls });
  await assert.rejects(runCiGroup({ root, group: 'frontend', phase: 'checks', runTask }), /successful install phase/);
  await runCiGroup({ root, group: 'frontend', phase: 'install', runTask: recorder({ fail: ['frontend-install'] }) });
  await assert.rejects(runCiGroup({ root, group: 'frontend', phase: 'checks', runTask }), /successful install phase/);
  writeFileSync(join(root, 'output/verification/ci-frontend/summary-install.json'), JSON.stringify({
    group: 'frontend', phase: 'install', status: 'passed', tasks: []
  }));
  await assert.rejects(runCiGroup({ root, group: 'frontend', phase: 'checks', runTask }), /successful install phase/);
  assert.deepEqual(calls, []);
});

test('an install retry invalidates earlier success before starting any asynchronous task', async t => {
  const root = fixture(t);
  await runCiGroup({ root, group: 'frontend', phase: 'install', runTask: recorder() });
  const path = join(root, 'output/verification/ci-frontend/summary-install.json');
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).status, 'passed');
  const result = await runCiGroup({ root, group: 'frontend', phase: 'install', runTask: async () => {
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).status, 'running');
    throw new Error('Synthetic interrupted install.');
  } });
  assert.equal(result.status, 'failed');
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).status, 'failed');
  await assert.rejects(runCiGroup({ root, group: 'frontend', phase: 'checks', runTask: recorder() }), /successful install phase/);
});

test('CI execution cannot inherit a release qualification cache plan and summaries contain no environment values', async t => {
  const root = fixture(t);
  const calls = [];
  const env = { COGENTIA_TASK_CACHE_PLAN: '/untrusted/plan.json', COGENTIA_TASK_CACHE_RUN_ID: 'foreign-run',
    COGENTIA_VERIFICATION_TASK_EXAMPLE: 'foreign-token', PRIVATE_FIXTURE_VALUE: 'do-not-serialize' };
  const result = await runCiGroup({ root, group: 'backend', env, runTask: recorder({ calls }) });
  assert.equal(result.status, 'passed');
  for (const call of calls) {
    assert.equal(call.env.COGENTIA_TASK_CACHE_PLAN, undefined);
    assert.equal(call.env.COGENTIA_TASK_CACHE_RUN_ID, undefined);
    assert.equal(call.env.COGENTIA_VERIFICATION_TASK_EXAMPLE, undefined);
    assert.equal(call.env.COGENTIA_NX_RUN_DIRECTORY, join(root, 'output/verification/ci-backend'));
  }
  const summary = readFileSync(join(root, 'output/verification/ci-backend/summary-all.json'), 'utf8');
  assert.equal(summary.includes('do-not-serialize'), false);
  for (const file of ['receipt.json', 'task-proofs', 'task-state']) assert.equal(existsSync(join(root, 'output/verification', file)), false);
});

test('the shared real process runner retains task logs and failure results without publishing release proof', async t => {
  const root = fixture(t);
  // Only bounded synthetic Node commands run here: no npm, Docker, API or database.
  for (const name of ['verify-architecture', 'verify-ui-contract']) {
    writeFileSync(join(root, 'scripts', `${name}.mjs`), `console.log('synthetic ${name} passed');\n`);
  }
  writeFileSync(join(root, 'scripts/npm-audit.mjs'), "console.error('synthetic audit rejection'); process.exitCode = 1;\n");
  const marker = join(root, 'synthetic-regression-ran');
  writeFileSync(join(root, 'scripts/new-regression.test.mjs'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'executed');\n`);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // This fixture starts a separate real Node test runner.
  const installs = new Set(ciTaskPlan(root, 'verification').installs.map(task => task.id));
  const result = await runCiGroup({ root, group: 'verification', env,
    runTask: options => installs.has(options.id) ? recorder()(options) : runNxTask(options) });
  assert.equal(result.status, 'failed');
  assert.ok(result.tasks.some(task => task.name === 'new-regression-tests' && task.status === 'passed'));
  assert.equal(readFileSync(marker, 'utf8'), 'executed');
  const directory = join(root, 'output/verification/ci-verification');
  assert.match(readFileSync(join(directory, 'root-audit.log'), 'utf8'), /synthetic audit rejection/);
  assert.equal(JSON.parse(readFileSync(join(directory, 'root-audit.json'), 'utf8')).status, 'failed');
  assert.equal(JSON.parse(readFileSync(join(directory, 'new-regression-tests.json'), 'utf8')).status, 'passed');
  for (const file of ['receipt.json', 'task-proofs', 'task-state']) assert.equal(existsSync(join(root, 'output/verification', file)), false);
});

test('unknown groups or phases fail closed before a task is invoked', async t => {
  const root = fixture(t);
  const calls = [];
  await assert.rejects(runCiGroup({ root, group: 'unknown', runTask: recorder({ calls }) }), /CI group/);
  await assert.rejects(runCiGroup({ root, group: 'backend', phase: 'unknown', runTask: recorder({ calls }) }), /CI phase/);
  assert.deepEqual(calls, []);
});

test('workflow delegates checks to canonical groups and uploads only deliberate diagnostics', () => {
  const workflow = readFileSync(join(repository, '.github/workflows/ci.yml'), 'utf8');
  assert.match(workflow, /node scripts\/verification-ci\.mjs verification/);
  assert.match(workflow, /node \.\.\/scripts\/verification-ci\.mjs frontend --phase install/);
  assert.match(workflow, /node \.\.\/scripts\/verification-ci\.mjs frontend --phase checks/);
  assert.match(workflow, /node \.\.\/scripts\/verification-ci\.mjs backend/);
  assert.doesNotMatch(workflow, /run: (?:npm run (?:typecheck|build|test|lint)|node --test)/);
  assert.match(workflow, /output\/verification\/\*\/timings\.json/);
  assert.doesNotMatch(workflow, /path:\s*output\/verification\s*(?:\n|$)/);
  assert.doesNotMatch(workflow, /output\/verification\/\*\*|output\/verification\/\*\/\*\.json/);
});
