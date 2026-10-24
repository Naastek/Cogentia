import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { nxProjects, nxTasks } from './nx-projects.mjs';
import { taskInventory } from './verification-inventory.mjs';

const scriptsRoot = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const plugin = require('./nx-plugin.cjs');
const contractTests = [
  'verify-architecture', 'verify-ui-contract', 'require-release-sha', 'npm-audit',
  'verification-inventory', 'verification-cache', 'check-all', 'release-plan',
  'release-deploy', 'release-verify'
];

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cogentia-nx-projects-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts', 'frontend/src', 'backend/src', 'fake-bin', 'output/verification/run']) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', private: true }));
  writeFileSync(join(root, 'nx-projects.json'), readFileSync(join(scriptsRoot, '..', 'nx-projects.json')));
  for (const side of ['frontend', 'backend']) {
    writeFileSync(join(root, side, 'package.json'), JSON.stringify({ name: side, private: true }));
    writeFileSync(join(root, side, 'package-lock.json'), '{}');
  }
  for (const name of [...contractTests, 'nx-projects']) {
    writeFileSync(join(root, 'scripts', `${name}.test.mjs`), '// inventory fixture\n');
  }
  for (const name of ['verify-architecture', 'verify-ui-contract']) {
    writeFileSync(join(root, 'scripts', `${name}.mjs`), '// contract fixture\n');
  }
  for (const name of ['verification-inventory.mjs', 'verification-files.mjs', 'verification-tasks.mjs', 'verification-inputs.mjs', 'verification-plan.mjs', 'verification-task-cache.mjs', 'verification-cache.mjs', 'nx-projects.mjs', 'nx-task.mjs']) {
    copyFileSync(join(scriptsRoot, name), join(root, 'scripts', name));
  }
  writeFileSync(join(root, 'fake-bin/npm'), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
fs.appendFileSync(path.join(process.cwd(), '..', 'output', 'calls'), process.argv.slice(2).join(' ') + '\\n');
if (process.env.COGENTIA_FIXTURE_FORCE_FAIL === '1') process.exit(23);
if (['build', 'bundle'].includes(process.argv[3])) {
  fs.mkdirSync('dist', { recursive: true });
  fs.writeFileSync('dist/index.js', 'fixture build');
  if (path.basename(process.cwd()) === 'frontend') {
    fs.mkdirSync('public/geo', { recursive: true });
    fs.writeFileSync('public/geo/data.json', '{}');
  }
}
if (process.env.COGENTIA_TEST_TIMINGS_DIRECTORY) {
  fs.mkdirSync(process.env.COGENTIA_TEST_TIMINGS_DIRECTORY, { recursive: true });
  fs.writeFileSync(path.join(process.env.COGENTIA_TEST_TIMINGS_DIRECTORY, 'fake.jsonl'), '{"phase":"fixture","durationMs":1,"status":"passed"}\\n');
}
`);
  chmodSync(join(root, 'fake-bin/npm'), 0o755);
  return root;
}

function normalizedInventory(root) {
  return taskInventory(root)
    .filter(task => !task.id.endsWith('-install'))
    .map(task => ({ id: task.id.endsWith('.test') ? `${task.id.slice(0, -'.test'.length)}-tests` : task.id, command: task.command, cwd: task.cwd }));
}

function run(root, id, extra = {}) {
  return spawnSync(process.execPath, [join(root, 'scripts/nx-task.mjs'), id], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      ...extra,
      PATH: `${join(root, 'fake-bin')}:${process.env.PATH}`,
      COGENTIA_NX_RUN_DIRECTORY: join(root, 'output/verification/run'),
      // A fixture owns its timing files even when invoked inside a real Nx run.
      COGENTIA_TEST_TIMINGS_DIRECTORY: join(root, 'output/verification/run/test-phases'),
      COGENTIA_NX_RUN_STARTED_AT: '1000'
    }
  });
}

test('three-project graph has canonical commands, cache only nonlive targets and the required DAG', async t => {
  const root = fixture(t);
  const tasks = nxTasks(root);
  const byId = new Map(tasks.map(task => [task.id, task]));
  assert.equal(tasks.some(task => task.id.endsWith('-install')), false);
  for (const task of normalizedInventory(root)) {
    assert.deepEqual(byId.get(task.id)?.command, task.command, `command parity for ${task.id}`);
    assert.equal(byId.get(task.id)?.cwd, task.cwd, `cwd parity for ${task.id}`);
  }
  assert.ok(byId.has('root-audit'), 'the root audit is included only when root/package.json exists');
  assert.deepEqual(byId.get('verify-architecture').dependsOn, ['verification:verify-architecture-tests']);
  assert.deepEqual(byId.get('verify-ui-contract').dependsOn, ['verification:verify-ui-contract-tests']);
  assert.deepEqual(byId.get('nx-projects-tests').dependsOn, []);
  assert.deepEqual(byId.get('frontend-typecheck').dependsOn, []);
  assert.deepEqual(byId.get('frontend-audit').dependsOn, []);
  assert.deepEqual(byId.get('frontend-e2e').dependsOn, ['frontend:build']);
  assert.deepEqual(byId.get('backend-typecheck').dependsOn, []);
  assert.deepEqual(byId.get('backend-test').dependsOn, []);
  assert.deepEqual(byId.get('backend-build').dependsOn, ['backend:typecheck']);
  assert.deepEqual(byId.get('backend-lint').dependsOn, []);
  assert.deepEqual(byId.get('backend-audit').dependsOn, []);
  const projects = nxProjects(root);
  assert.deepEqual(Object.keys(projects).sort(), ['backend', 'frontend', 'verification']);
  for (const project of Object.values(projects)) {
    for (const [name, target] of Object.entries(project.targets)) assert.equal(target.cache, name !== 'check' && name !== 'e2e' && !name.endsWith('audit'));
  }
  assert.match(projects.frontend.targets.typecheck.options.command, /scripts\/nx-task\.mjs frontend-typecheck$/);
  assert.ok(projects.frontend.targets.typecheck.options.command.startsWith(`'${process.execPath}' `));
  assert.equal(projects.frontend.targets.typecheck.options.cwd, root);
  assert.equal(projects.frontend.targets.typecheck.options.usePty, false);
  const dependedOn = new Set(tasks.flatMap(task => task.dependsOn));
  assert.deepEqual(projects.verification.targets.check.dependsOn.sort(), tasks
    .filter(task => !dependedOn.has(`${task.project}:${task.target}`))
    .map(task => `${task.project}:${task.target}`).sort());
  const nodes = await plugin.createNodesV2[1](['nx-projects.json'], undefined, { workspaceRoot: root });
  assert.deepEqual(Object.keys(nodes[0][1].projects).sort(), ['backend', 'frontend', 'scripts']);
});

test('runner records completion, propagates failure, and supplies backend timing output', t => {
  const root = fixture(t);
  const first = run(root, 'frontend-typecheck');
  assert.equal(first.status, 0, first.stderr);
  const entryPath = join(root, 'output/verification/run/frontend-typecheck.json');
  const entry = JSON.parse(readFileSync(entryPath, 'utf8'));
  assert.equal(entry.name, 'frontend-typecheck');
  assert.equal(entry.status, 'passed');
  for (const key of ['startedAt', 'finishedAt', 'durationMs', 'readyAt', 'queueMs', 'startOffsetMs']) assert.equal(Number.isFinite(entry[key]), true, key);
  assert.match(readFileSync(join(root, 'output/verification/run/frontend-typecheck.log'), 'utf8'), /(?:^|\n)/);

  const backend = run(root, 'backend-test');
  assert.equal(backend.status, 0, backend.stderr);
  assert.equal(existsSync(join(root, 'output/verification/run/test-phases/fake.jsonl')), true);

  const built = run(root, 'frontend-build');
  assert.equal(built.status, 0, built.stderr);
  assert.match(JSON.parse(readFileSync(join(root, 'output/verification/run/frontend-build.json'), 'utf8')).artifacts, /^[a-f0-9]{64}$/);

  const failed = run(root, 'frontend-typecheck', { COGENTIA_FIXTURE_FORCE_FAIL: '1' });
  assert.equal(failed.status, 1);
  assert.equal(JSON.parse(readFileSync(entryPath, 'utf8')).status, 'failed');
});

test('runner rejects unregistered ids and output paths outside the outer verification directory', t => {
  const root = fixture(t);
  const unknown = run(root, '../backend-test');
  assert.equal(unknown.status, 1);
  const outside = spawnSync(process.execPath, [join(root, 'scripts/nx-task.mjs'), 'frontend-typecheck'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(root, 'fake-bin')}:${process.env.PATH}`, COGENTIA_NX_RUN_DIRECTORY: join(tmpdir(), 'not-owned') }
  });
  assert.equal(outside.status, 1);
});


test('a cancellation request prevents a queued command from starting', t => {
  const root = fixture(t);
  writeFileSync(join(root, 'output/verification/run/cancel.request'), '{}');
  const result = run(root, 'frontend-test');
  assert.equal(result.status, 1);
  assert.equal(existsSync(join(root, 'output/calls')), false);
  assert.equal(JSON.parse(readFileSync(join(root, 'output/verification/run/frontend-test.json'))).status, 'failed');
});

for (const cancellation of ['SIGINT', 'SIGTERM', 'request']) {
  test(`runner waits for detached descendants after ${cancellation}`, { timeout: 10_000 }, async t => {
    const root = fixture(t);
    const childFile = join(root, 'output/child.mjs');
    writeFileSync(childFile, `
      import {writeFileSync} from 'node:fs';
      process.on('SIGTERM', () => setTimeout(() => {
        writeFileSync(${JSON.stringify(join(root, 'output/cleaned'))}, 'cleaned'); process.exit(0);
      }, 250));
      // Publishing readiness must mean cancellation cleanup is already installed.
      writeFileSync(${JSON.stringify(join(root, 'output/child.pid'))}, String(process.pid));
      setInterval(() => {}, 1000);
    `);
    writeFileSync(join(root, 'fake-bin/npm'), `#!/usr/bin/env node
      const fs=require('node:fs');
      process.on('SIGTERM', () => setTimeout(() => process.exit(0), 10));
      fs.writeFileSync(${JSON.stringify(join(root, 'output/command.pid'))}, String(process.pid));
      require('node:child_process').spawn(process.execPath, [${JSON.stringify(childFile)}], {stdio:'ignore'});
      setInterval(() => {}, 1000);
    `);
    const proc = spawn(process.execPath, [join(root, 'scripts/nx-task.mjs'), 'frontend-test'], {
      cwd: root, stdio: 'ignore', env: { ...process.env, PATH: `${join(root, 'fake-bin')}:${process.env.PATH}`,
        COGENTIA_NX_RUN_DIRECTORY: join(root, 'output/verification/run') }
    });
    const closed = new Promise(resolve => proc.once('close', resolve));
    let commandPid;
    try {
      for (let attempt = 0; attempt < 100 && !existsSync(join(root, 'output/child.pid')); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.ok(existsSync(join(root, 'output/child.pid')), 'descendant must be running before cancellation');
      commandPid = Number(readFileSync(join(root, 'output/command.pid'), 'utf8'));
      if (cancellation === 'request') writeFileSync(join(root, 'output/verification/run/cancel.request'), '{}');
      else proc.kill(cancellation);
      const code = await closed;
      assert.notEqual(code, 0);
      assert.ok(existsSync(join(root, 'output/cleaned')), 'descendant cleanup completed before runner exit');
      assert.throws(() => process.kill(-commandPid, 0), { code: 'ESRCH' });
      assert.equal(JSON.parse(readFileSync(join(root, 'output/verification/run/frontend-test.json'))).status, 'failed');
    } finally {
      if (proc.exitCode === null) proc.kill('SIGKILL');
      if (commandPid) {
        try { process.kill(-commandPid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      }
      await closed;
    }
  });
}
