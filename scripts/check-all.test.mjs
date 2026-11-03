import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { NX_PATCHES } from './nx-minimatch-patch.mjs';

const scriptsRoot = dirname(fileURLToPath(import.meta.url));
const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const fixtureScriptTests = ['verify-architecture', 'verify-ui-contract', 'fixture-regression'];
function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}
function fixture(t, { env = {}, gitHooks = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-check-all-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts', 'fake-bin', 'frontend/src', 'backend/src', 'output']) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'output/\nnode_modules/\ndist/\nfrontend/public/geo/\n.env*\n');
  for (const side of ['frontend', 'backend']) {
    writeFileSync(join(root, side, 'package.json'), JSON.stringify({ name: side, version: '1.0.0' }));
    writeFileSync(join(root, side, 'package-lock.json'), '{}');
    writeFileSync(join(root, side, 'src/app.js'), 'original');
  }
  for (const name of ['nx-minimatch-patch.mjs', 'release-attestation.mjs', 'check-all.mjs', 'verification-cache.mjs', 'verification-diagnostics.mjs', 'verification-inventory.mjs', 'verification-files.mjs', 'verification-tasks.mjs', 'verification-inputs.mjs', 'verification-plan.mjs', 'verification-task-cache.mjs', 'nx-projects.mjs', 'nx-task.mjs']) copyFileSync(join(scriptsRoot, name), join(root, 'scripts', name));
  // Registry coverage belongs to verification-tasks.test.mjs. These CLI tests
  // need each task kind and both contract regression stages, rather than a
  // second inventory of unrelated, empty release and verification test files.
  for (const script of fixtureScriptTests) {
    writeFileSync(join(root, 'scripts', `${script}.test.mjs`), `
      import assert from 'node:assert/strict';
      import { appendFileSync, existsSync } from 'node:fs';
      appendFileSync('output/events', 'fixture-script-${script}\\n');
      assert.equal(existsSync('output/fail-script-test'), false);
    `);
  }
  for (const script of ['verify-architecture', 'verify-ui-contract']) writeFileSync(join(root, 'scripts', `${script}.mjs`), '// fixture contract\n');
  writeFileSync(join(root, 'scripts/npm-audit.mjs'), `
    import {appendFileSync,existsSync} from 'node:fs';
    import {basename,join} from 'node:path';
    const directory=basename(process.cwd());
    const side=['frontend','backend'].includes(directory) ? directory : 'root';
    const root=side==='root' ? process.cwd() : join(process.cwd(),'..');
    appendFileSync(join(root,'output/events'),side+'-audit\\n');
    process.exit(existsSync(join(root,'output/fail-audit')) ? 1 : 0);
  `);
  // Tool probes still run through the real verifier. Their fixed synthetic
  // answers do not need a fresh JavaScript runtime for every fingerprint scan.
  writeFileSync(join(root, 'fake-bin/npm'), `#!/bin/sh
    case "\${PWD##*/}" in frontend|backend) fixture_root="\${PWD%/*}" ;; *) fixture_root="$PWD" ;; esac
    if [ "$1" = --version ]; then
      if [ -e "$fixture_root/output/changed-runtime" ]; then echo changed-npm; else echo test-npm; fi
      exit 0
    fi
    if [ "$1" = config ]; then
      if [ -e "$fixture_root/output/delete-receipt-on-toolchain" ]; then rm -f "$fixture_root/output/verification/receipt.json"; fi
      echo "$fixture_root/absent-npm-config"
      exit 0
    fi
    exec ${"'" + process.execPath.replaceAll("'", "'\"'\"'") + "'"} "$fixture_root/fake-bin/npm-command.cjs" "$@"
  `);
  writeFileSync(join(root, 'fake-bin/npm-command.cjs'), `
    const fs = require('node:fs');
    const path = require('node:path');
    const side = path.basename(process.cwd());
    const root = ['frontend','backend'].includes(side) ? path.dirname(process.cwd()) : process.cwd();
    const args = process.argv.slice(2);
    const name=(['frontend','backend'].includes(side)?side:'root')+'-'+(args[0]==='ci'?'install':args[1]==='bundle'?'build':args[1]);
    fs.appendFileSync(path.join(root,'output/events'),name+'-start\\n');
    if(fs.existsSync(path.join(root,'output/fail-'+name))) process.exit(1);
    if(args[0]==='ci') {
      fs.mkdirSync('node_modules',{recursive:true});
      fs.writeFileSync('node_modules/library.js','clean');
      if(side!=='frontend' && side!=='backend' && fs.existsSync('scripts/nx-fixture.cjs')) {
        fs.mkdirSync('node_modules/.bin',{recursive:true});
        fs.copyFileSync('scripts/nx-fixture.cjs','node_modules/.bin/nx');
        // The fake npm owns installation only; production patch validation still
        // reads authentic pinned bytes, never a fake successful check function.
        const payload=JSON.parse(fs.readFileSync('fake-bin/nx-patch-fixture.json','utf8'));
        for (const [name, content] of Object.entries(payload)) {
          fs.mkdirSync(path.dirname(name),{recursive:true});
          fs.writeFileSync(name,content);
        }
        if(fs.existsSync('output/ignore-nx-postinstall')) {
          const patch=JSON.parse(fs.readFileSync('fake-bin/nx-original-fixture.json','utf8'));
          for(const [name, content] of Object.entries(patch)) fs.writeFileSync(name,content);
        }
      }
    }
    if(['build','bundle'].includes(args[1])) {
      fs.mkdirSync('dist',{recursive:true}); fs.writeFileSync('dist/index.js','built');
      if(side==='frontend') {fs.mkdirSync('public/geo',{recursive:true});fs.writeFileSync('public/geo/data.json','{}');}
    }
    if(args[1]==='test' && side==='frontend' && fs.existsSync(path.join(root,'output/change-during-test'))) fs.writeFileSync('src/app.js','changed during test');
    if(args[1]==='e2e' && fs.existsSync(path.join(root,'output/change-artifacts-during-e2e'))) fs.writeFileSync('dist/index.js','unverified replacement');
    setTimeout(()=>fs.appendFileSync(path.join(root,'output/events'),name+'-end\\n'),60);
  `);
  writeFileSync(join(root, 'fake-bin/docker'), `#!/bin/sh
    if [ "$1" = image ] && [ -e output/cold-postgres-image ] && [ ! -e output/postgres-image-ready ]; then exit 1; fi
    if [ "$1" = pull ]; then
      echo postgres-image-pull >> output/events
      : > output/postgres-image-ready
    fi
    if [ -e output/changed-docker ]; then echo changed-docker; else echo fixture-docker-identity; fi
  `);
  // Only publication-race cases need to interpose git. Ordinary cases use the
  // actual executable directly, including its checkout/dirty-state checks.
  if (gitHooks) writeFileSync(join(root, 'fake-bin/git'), `#!/usr/bin/env node
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    if(args[0]==='ls-files' && fs.existsSync('output/change-during-publication')) {
      const counter='output/publication-read-count';
      const count=fs.existsSync(counter) ? Number(fs.readFileSync(counter,'utf8'))+1 : 1;
      fs.writeFileSync(counter,String(count));
      if(count===3) {
        const kind=fs.readFileSync('output/change-during-publication','utf8');
        const file={source:'backend/src/app.js',dependency:'backend/node_modules/library.js',artifact:'frontend/dist/index.js'}[kind];
        fs.writeFileSync(file,'changed during publication');
      }
    }
    if(args[0]==='ls-files' && fs.existsSync('output/change-during-sha')) {
      const counter='output/sha-read-count';
      const count=fs.existsSync(counter) ? Number(fs.readFileSync(counter,'utf8'))+1 : 1;
      fs.writeFileSync(counter,String(count));
      if(count===2) {
        const kind=fs.readFileSync('output/change-during-sha','utf8');
        const file={dependency:'backend/node_modules/library.js',artifact:'frontend/dist/index.js',docker:'output/changed-docker',runtime:'output/changed-runtime'}[kind];
        fs.writeFileSync(file,'changed during SHA verification');
      }
    }
    const result=require('node:child_process').spawnSync(${JSON.stringify(realGit)},args,{stdio:'inherit'});
    process.exit(result.status ?? 1);
  `);
  for (const name of ['npm', 'docker', ...(gitHooks ? ['git'] : [])]) chmodSync(join(root, 'fake-bin', name), 0o755);
  addNxFixture(root);
  git(root, 'init', '--quiet');
  git(root, 'config', 'user.email', 'verification@example.invalid');
  git(root, 'config', 'user.name', 'Verification Test');
  git(root, 'add', '.');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  return {
    root,
    receipt: () => JSON.parse(readFileSync(join(root, 'output/verification/receipt.json'), 'utf8')),
    events: () => readFileSync(join(root, 'output/events'), 'utf8').trim().split('\n'),
    clear: () => writeFileSync(join(root, 'output/events'), ''),
    run: (...args) => new Promise((resolvePromise, reject) => {
      const commandEnv = { ...process.env, ...env, PATH: `${join(root, 'fake-bin')}:${process.env.PATH}` };
      // The CLI owns its nested node --test processes. Do not inherit the
      // parent test runner's private transport context into those processes.
      delete commandEnv.NODE_TEST_CONTEXT;
      const child = spawn(process.execPath, [join(root, 'scripts/check-all.mjs'), ...args], {
        cwd: root, env: commandEnv
      });
      let output = '';
      child.stdout.on('data', data => output += data);
      child.stderr.on('data', data => output += data);
      child.once('error', reject);
      child.once('close', code => resolvePromise({ code, output }));
    })
  };
}

test('full run runs both sides, caches unchanged work, and always reruns browser/security checks', async t => {
  const f = fixture(t);
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  assert.equal(f.receipt().reusedChecks, false);
  const events = f.events();
  assert.ok(events.indexOf('backend-typecheck-start') < events.indexOf('frontend-lint-end'), 'backend must not wait for frontend');
  assert.ok(events.indexOf('frontend-typecheck-start') < events.indexOf('frontend-build-start'), 'the frontend build still waits for its required typecheck');
  assert.ok(events.indexOf('frontend-typecheck-start') < events.indexOf('fixture-script-fixture-regression'), 'frontend feedback does not wait for every script regression');
  assert.equal(f.receipt().stages.every(stage => Number.isFinite(stage.durationMs) && stage.status === 'passed'), true);
  const initialReceipt = f.receipt();
  assert.deepEqual(initialReceipt.stages.filter(stage => stage.name.endsWith('-tests')).map(stage => stage.name).sort(),
    fixtureScriptTests.map(name => `${name}-tests`).sort(), 'the compact fixture still executes every registered script regression');
  for (const name of fixtureScriptTests) assert.ok(initialReceipt.taskQualifications[`${name}-tests`], 'each script result must qualify for the aggregate receipt');
  const liveStages = initialReceipt.stages.filter(stage => stage.name.endsWith('-audit') || stage.name === 'frontend-e2e');
  assert.equal(liveStages.length, 4);
  assert.equal(initialReceipt.liveCheckedAt, Math.min(...liveStages.map(stage => stage.startedAt + stage.durationMs)), 'later work must not renew earlier live checks');
  assert.equal(initialReceipt.checkedAt, Math.min(...Object.values(initialReceipt.taskQualifications).map(value => value.actualFinishedAt)));
  f.clear();
  const second = await f.run();
  assert.equal(second.code, 0, second.output);
  assert.deepEqual(f.receipt().input, initialReceipt.input);
  assert.equal(f.receipt().artifacts, initialReceipt.artifacts);
  assert.equal(f.receipt().reusedChecks, true, second.output);
  assert.deepEqual(f.events().filter(event => event.endsWith('-start')).sort(), ['frontend-e2e-start']);
  assert.ok(f.events().includes('frontend-audit'));
  assert.ok(f.events().includes('backend-audit'));
  const bound = await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'));
  assert.equal(bound.code, 0, bound.output);
});

test('a cold PostgreSQL image is prepared before snapshotting and SHA verification never pulls it', async t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'output/cold-postgres-image'), 'image initially absent');
  const checked = await f.run('--fresh');
  assert.equal(checked.code, 0, checked.output);
  assert.equal(f.events().filter(event => event === 'postgres-image-pull').length, 1);
  assert.equal(f.receipt().stages.find(stage => stage.name === 'postgres-image')?.status, 'passed');
  assert.match(f.receipt().input.docker, /^[a-f0-9]{64}$/);
  assert.ok(f.events().indexOf('postgres-image-pull') < f.events().indexOf('backend-test-start'));

  rmSync(join(f.root, 'output/postgres-image-ready'));
  f.clear();
  const readOnly = await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'));
  assert.notEqual(readOnly.code, 0, readOnly.output);
  assert.equal(existsSync(join(f.root, 'output/postgres-image-ready')), false);
  assert.deepEqual(f.events(), [''], 'SHA verification cannot pull an image or execute task commands');
});

test('different tool-call IDs preserve SHA verification while real environment and dependency changes reject reuse', async t => {
  const env = { CODEX_TOOL_CALL_ID: 'synthetic-call-a', AUTH_SECRET: 'synthetic-secret' };
  const f = fixture(t, { env });
  writeFileSync(join(f.root, 'package.json'), JSON.stringify({ name: 'engineering', private: true }));
  writeFileSync(join(f.root, 'package-lock.json'), '{}');
  git(f.root, 'add', '.');
  git(f.root, 'commit', '--quiet', '-m', 'root dependency fixture');
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  const sha = git(f.root, 'rev-parse', 'HEAD');
  const receiptPath = join(f.root, 'output/verification/receipt.json');
  const receiptBytes = readFileSync(receiptPath, 'utf8');
  env.CODEX_TOOL_CALL_ID = 'synthetic-call-b';
  f.clear();
  const bound = await f.run('--verify-sha', sha);
  assert.equal(bound.code, 0, bound.output);
  assert.equal(readFileSync(receiptPath, 'utf8'), receiptBytes, 'SHA verification cannot rewrite evidence');
  assert.deepEqual(f.events(), [''], 'SHA verification must not install or execute checks');

  env.AUTH_SECRET = 'different-synthetic-secret';
  const changedEnvironment = await f.run('--verify-sha', sha);
  assert.notEqual(changedEnvironment.code, 0);
  assert.match(changedEnvironment.output, /dependency receipt is missing or stale/);
  env.AUTH_SECRET = 'synthetic-secret';
  for (const side of ['', 'frontend', 'backend']) {
    const file = join(f.root, side, 'node_modules/library.js');
    const original = readFileSync(file);
    writeFileSync(file, 'dirty');
    const changedDependency = await f.run('--verify-sha', sha);
    assert.notEqual(changedDependency.code, 0, `${side || 'root'} changed dependency accepted`);
    assert.match(changedDependency.output, /dependency receipt is missing or stale/);
    writeFileSync(file, original);
  }
  assert.equal(readFileSync(receiptPath, 'utf8'), receiptBytes, 'rejected reuse must preserve the original evidence');
  const restored = await f.run('--verify-sha', sha);
  assert.equal(restored.code, 0, restored.output);
});

test('committing already checked bytes reuses checks; a changed source reruns them', async t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'frontend/src/app.js'), 'next');
  assert.equal((await f.run()).code, 0);
  assert.equal(f.receipt().commitSha, null);
  git(f.root, 'add', '.');
  git(f.root, 'commit', '--quiet', '-m', 'next');
  assert.equal((await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'))).code, 0);
  f.clear();
  assert.equal((await f.run()).code, 0);
  assert.equal(f.receipt().reusedChecks, true);
  writeFileSync(join(f.root, 'backend/src/app.js'), 'changed');
  assert.equal((await f.run()).code, 0);
  assert.equal(f.receipt().reusedChecks, false);
  assert.ok(!f.events().some(event => event.endsWith('-install-start')), 'ordinary source edits must rerun checks without reinstalling unchanged dependencies');
});

test('missing build artifacts invalidate results; dependency corruption triggers clean installation', async t => {
  const f = fixture(t);
  assert.equal((await f.run()).code, 0);
  rmSync(join(f.root, 'frontend/dist'), { recursive: true });
  assert.equal((await f.run()).code, 0);
  assert.equal(f.receipt().reusedChecks, false);
  f.clear();
  writeFileSync(join(f.root, 'backend/node_modules/library.js'), 'corrupted');
  assert.equal((await f.run()).code, 0);
  assert.ok(f.events().includes('backend-install-start'));
  assert.equal(readFileSync(join(f.root, 'backend/node_modules/library.js'), 'utf8'), 'clean');
});

test('failed fresh checks invalidate old green evidence and still settle the other side', async t => {
  const f = fixture(t);
  assert.equal((await f.run()).code, 0);
  f.clear();
  writeFileSync(join(f.root, 'output/fail-backend-test'), 'fail');
  const result = await f.run('--force');
  assert.notEqual(result.code, 0);
  assert.ok(f.events().includes('frontend-audit'), 'other side must settle before lock release');
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
  assert.equal(existsSync(join(f.root, 'output/verification/running.lock')), false);
});

test('a failed script regression revokes its proof and the aggregate without leaving a running lock', async t => {
  const f = fixture(t);
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  f.clear();
  writeFileSync(join(f.root, 'output/fail-script-test'), 'synthetic script failure');
  const result = await f.run('--force');
  assert.notEqual(result.code, 0, result.output);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
  const state = JSON.parse(readFileSync(join(f.root, 'output/verification/task-state/verify-architecture-tests.json'), 'utf8'));
  assert.equal(state.status, 'failed');
  assert.equal(existsSync(join(f.root, 'output/verification/task-proofs/verify-architecture-tests.json')), false);
  assert.equal(existsSync(join(f.root, 'output/verification/running.lock')), false);
  assert.ok(f.events().includes('frontend-build-end'), 'a script failure must not block independent frontend work');
});

test('shrinkwrap changes reject SHA reuse and reinstall only the affected dependency domain', async t => {
  const f = fixture(t);
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  f.clear();
  writeFileSync(join(f.root, 'backend/npm-shrinkwrap.json'), '{"lockfileVersion":3}');
  git(f.root, 'add', 'backend/npm-shrinkwrap.json');
  git(f.root, 'commit', '--quiet', '-m', 'change dependency resolution');
  const readOnly = await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'));
  assert.notEqual(readOnly.code, 0);
  assert.match(readOnly.output, /backend dependency receipt is missing or stale/);
  assert.ok(!f.events().some(event => event.endsWith('-start')), 'SHA verification must not execute checks or install');
  const checked = await f.run();
  assert.equal(checked.code, 0, checked.output);
  assert.ok(f.events().includes('backend-install-start'));
  assert.ok(!f.events().includes('frontend-install-start'));
  assert.ok(f.events().includes('backend-test-start'));
  assert.ok(f.events().includes('frontend-e2e-start'));
  assert.equal(f.receipt().reusedChecks, false);
});

test('corrupt dependency receipts fail closed when reinstall is unavailable', async t => {
  const f = fixture(t);
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  const receiptPath = join(f.root, 'output/verification/receipt.json');
  const dependencyPath = join(f.root, 'output/verification/backend-dependencies.json');
  const passedReceipt = readFileSync(receiptPath, 'utf8');
  const dependencyReceipt = JSON.parse(readFileSync(dependencyPath, 'utf8'));
  writeFileSync(join(f.root, 'output/fail-backend-install'), 'simulate unavailable install');
  for (const corrupt of ['{invalid-json', JSON.stringify({ ...dependencyReceipt, installed: 'not-a-digest' })]) {
    writeFileSync(receiptPath, passedReceipt);
    writeFileSync(dependencyPath, corrupt);
    f.clear();
    const readOnly = await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'));
    assert.notEqual(readOnly.code, 0, readOnly.output);
    assert.match(readOnly.output, /backend dependency receipt is missing or stale/);
    assert.equal(readFileSync(dependencyPath, 'utf8'), corrupt, 'readonly verification must not repair receipts');
    assert.ok(!f.events().some(event => event.endsWith('-start')));
    const failed = await f.run();
    assert.notEqual(failed.code, 0, failed.output);
    assert.ok(f.events().includes('backend-install-start'));
    assert.ok(!f.events().includes('backend-test-start'));
    assert.equal(existsSync(receiptPath), false, 'unavailable install must not fall back to old green checks');
    assert.equal(existsSync(dependencyPath), false, 'failed install cannot publish dependency evidence');
    assert.equal(existsSync(join(f.root, 'output/verification/running.lock')), false);
  }
});

test('audit failures on cache hits and concurrent source edits cannot produce green receipts', async t => {
  const f = fixture(t);
  assert.equal((await f.run()).code, 0);
  writeFileSync(join(f.root, 'output/fail-audit'), 'fail');
  assert.notEqual((await f.run()).code, 0);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
  rmSync(join(f.root, 'output/fail-audit'));
  writeFileSync(join(f.root, 'output/change-during-test'), 'change');
  // Same-input task reuse would correctly skip the synthetic test writer.
  // Force actual execution to exercise input drift during a running check.
  const result = await f.run('--force');
  assert.notEqual(result.code, 0);
  assert.match(result.output, /changed during verification/);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
});

test('wrong SHA and concurrent gate invocation fail before executing checks', async t => {
  const f = fixture(t);
  const result = await f.run('--verify-sha', 'HEAD');
  assert.notEqual(result.code, 0);
  assert.equal(existsSync(join(f.root, 'output/events')), false);
  mkdirSync(join(f.root, 'output/verification/running.lock'), { recursive: true });
  const blocked = await f.run();
  assert.notEqual(blocked.code, 0);
  assert.match(blocked.output, /lock exists/);
});

test('an artifact replaced during cached live checks cannot acquire a passing receipt', async t => {
  const f = fixture(t);
  assert.equal((await f.run()).code, 0);
  writeFileSync(join(f.root, 'output/change-artifacts-during-e2e'), 'change');
  const result = await f.run();
  assert.notEqual(result.code, 0);
  assert.match(result.output, /cached task proof is unavailable or changed/);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
});

test('SHA verification rejects a receipt invalidated while it was being read', async t => {
  const f = fixture(t);
  assert.equal((await f.run()).code, 0);
  writeFileSync(join(f.root, 'output/delete-receipt-on-toolchain'), 'invalidate');
  const result = await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'));
  assert.notEqual(result.code, 0);
  assert.match(result.output, /receipt changed during receipt verification/);
});

test('an artifact replaced after a full build cannot acquire a passing receipt', async t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'output/change-artifacts-during-e2e'), 'change');
  const result = await f.run();
  assert.notEqual(result.code, 0);
  assert.match(result.output, /current-run proof is invalid|cached task proof is unavailable or changed/);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
});

for (const kind of ['dependency', 'artifact', 'docker', 'runtime']) {
  test(`SHA verification rejects ${kind} changes after its initial fingerprint`, async t => {
    const f = fixture(t, { gitHooks: true });
    assert.equal((await f.run()).code, 0);
    writeFileSync(join(f.root, 'output/change-during-sha'), kind);
    const result = await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'));
    assert.notEqual(result.code, 0, result.output);
    assert.match(result.output, /changed during receipt verification/);
  });
}


test('root engineering dependencies are verified, reinstalled on corruption, and audited live', async t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'package.json'), JSON.stringify({ name: 'engineering', private: true }));
  writeFileSync(join(f.root, 'package-lock.json'), '{}');
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  assert.ok(f.events().includes('root-install-start'));
  assert.ok(f.events().includes('root-audit'));
  assert.equal(typeof f.receipt().input.dependencies.root, 'string');
  f.clear();
  const reused = await f.run();
  assert.equal(reused.code, 0, reused.output);
  assert.ok(f.events().includes('root-audit'));
  assert.ok(!f.events().includes('root-install-start'));
  writeFileSync(join(f.root, 'node_modules/library.js'), 'corruption');
  f.clear();
  const repaired = await f.run();
  assert.equal(repaired.code, 0, repaired.output);
  assert.ok(f.events().includes('root-install-start'));
});

test('unsupported engines fail before installing dependencies', async t => {
  const f = fixture(t);
  for (const args of [['--engine'], ['--engine', 'turbo'], ['--engine', 'legacy']]) {
    const result = await f.run(...args);
    assert.notEqual(result.code, 0);
    assert.match(result.output, /engine.*nx/);
    assert.equal(existsSync(join(f.root, 'output/events')), false);
  }
});


test('plan JSON is read-only with absent dependencies and explains unknown inputs', async t => {
  const f = fixture(t);
  const before = git(f.root, 'status', '--porcelain=v1', '--untracked-files=all');
  const result = await f.run('--plan', '--json');
  assert.equal(result.code, 0, result.output);
  const plan = JSON.parse(result.output);
  assert.equal(plan.readOnly, true);
  assert.equal(plan.taskCacheEnabled, true);
  assert.ok(plan.missing.includes('prior-input-manifest'));
  assert.ok(plan.tasks.some(task => task.id === 'frontend-build' && task.inputChanged === null));
  assert.ok(plan.tasks.find(task => task.id === 'frontend-build').unknownFiles.includes('fake-bin/npm'));
  assert.equal(existsSync(join(f.root, 'output/events')), false);
  assert.equal(existsSync(join(f.root, 'output/verification')), false);
  assert.equal(existsSync(join(f.root, 'frontend/node_modules')), false);
  assert.equal(git(f.root, 'status', '--porcelain=v1', '--untracked-files=all'), before);
  assert.notEqual((await f.run('--json')).code, 0);
  assert.notEqual((await f.run('--plan', '--verify-sha', 'a'.repeat(40))).code, 0);
});


test('Nx outer gate requires complete execution evidence before writing an engine-bound receipt', async t => {
  const f = fixture(t);
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  assert.equal(f.receipt().input.engine, 'nx');
  assert.ok(f.receipt().stages.some(stage => stage.name === 'nx-execution'));
  assert.ok(f.receipt().stages.some(stage => stage.name === 'frontend-build' && stage.artifacts));
  assert.ok(f.receipt().inputSnapshot.tasks['backend-test']);
  writeFileSync(join(f.root, 'output/omit-nx-evidence'), 'omit');
  const failed = await f.run('--engine', 'nx', '--force');
  assert.notEqual(failed.code, 0);
  assert.match(failed.output, /Missing current live task evidence/);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
});


// Real Nx hash/restore behavior is exercised separately by nx-cache.integration.
// This deterministic driver isolates the gate's generation and proof decisions.
function addNxFixture(root) {
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'package-lock.json'), '{}');
  const installedNx = join(scriptsRoot, '../node_modules/nx');
  const payload = {
    'node_modules/nx/package.json': JSON.stringify({ version: '23.3.0' }),
    'node_modules/minimatch/package.json': JSON.stringify({ version: '11.0.4' })
  };
  const original = {};
  for (const patch of NX_PATCHES) {
    const filename = `node_modules/nx/${patch.file}`;
    payload[filename] = readFileSync(join(installedNx, patch.file), 'utf8');
    original[filename] = patch.replacements.reduce((content, [before, after]) => content.replace(after, before), payload[filename]);
  }
  writeFileSync(join(root, 'fake-bin/nx-patch-fixture.json'), JSON.stringify(payload));
  writeFileSync(join(root, 'fake-bin/nx-original-fixture.json'), JSON.stringify(original));
  writeFileSync(join(root, 'scripts/nx-fixture.cjs'), `
    const {spawn}=require('node:child_process');
    const {existsSync,mkdirSync,cpSync,rmSync}=require('node:fs');
    const {join,dirname}=require('node:path');
    (async()=>{
      const {nxTasks}=await import(join(process.cwd(),'scripts/nx-projects.mjs'));
      const {taskEnvName}=await import(join(process.cwd(),'scripts/verification-task-cache.mjs'));
      const failedTasks=new Set();
      const completed=new Set();
      const pending=nxTasks(process.cwd());
      const active=new Set();
      async function execute(task) {
        if(existsSync('output/omit-nx-evidence') && task.id==='backend-audit') return;
        const cache=join('output/fake-nx-cache',process.env[taskEnvName(task.id)] || task.id);
        const outputs=[...task.outputs,'output/verification/task-proofs/'+task.id+'.json'];
        if(!task.live && !process.argv.includes('--skip-nx-cache') && existsSync(cache)) {
          for(const path of outputs) { mkdirSync(dirname(path),{recursive:true}); rmSync(path,{recursive:true,force:true}); cpSync(join(cache,path),path,{recursive:true}); }
          return;
        }
        await new Promise((resolve,reject)=>{
          const child=spawn(process.execPath,['scripts/nx-task.mjs',task.id],{stdio:'inherit',env:process.env});
          child.once('error',reject);
          child.once('close',code=>code===0?resolve():reject(new Error(task.id+' failed')));
        });
        if(!task.live) for(const path of outputs) {mkdirSync(dirname(join(cache,path)),{recursive:true});cpSync(path,join(cache,path),{recursive:true});}
      }
      while(pending.length || active.size) {
        for(let index=0;index<pending.length;) {
          const task=pending[index],target=task.project+':'+task.target;
          if(task.dependsOn.some(id=>failedTasks.has(id))) {pending.splice(index,1);failedTasks.add(target);continue;}
          if(active.size>=2 || !task.dependsOn.every(id=>completed.has(id))) {index++;continue;}
          pending.splice(index,1);
          const job=execute(task).then(()=>completed.add(target),()=>failedTasks.add(target)).finally(()=>active.delete(job));
          active.add(job);
        }
        if(active.size) await Promise.race(active);
        else if(pending.length) throw new Error('Blocked fixture task graph');
      }
      process.exitCode=failedTasks.size?1:0;
    })().catch(error=>{console.error(error);process.exitCode=1});
  `);
}

test('Nx cache reuse preserves completion time; expired, corrupt and future proofs require actual work', async t => {
  const f = fixture(t);
  const run = () => f.run('--engine', 'nx');
  const first = await run();
  assert.equal(first.code, 0, first.output);
  const prior = f.receipt();
  f.clear();
  const repeated = await run();
  assert.equal(repeated.code, 0, repeated.output);
  assert.deepEqual(f.receipt().taskQualifications, prior.taskQualifications);
  assert.deepEqual(f.events().filter(event => event.endsWith('-start')), ['frontend-e2e-start']);
  assert.equal(f.receipt().checkedAt, prior.checkedAt);
  for (const mode of ['expired', 'future', 'corrupt']) {
    const statePath = join(f.root, 'output/verification/task-state/backend-test.json');
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    if (mode === 'corrupt') writeFileSync(join(f.root, 'output/verification/task-proofs/backend-test.json'), '{}');
    else { state.actualFinishedAt = Date.now() + (mode === 'expired' ? -5 * 3600_000 : 3600_000); writeFileSync(statePath, JSON.stringify(state)); }
    f.clear();
    const result = await run();
    assert.equal(result.code, 0, result.output);
    assert.deepEqual(f.events().filter(event => event.endsWith('-start')).sort(), ['backend-test-start', 'frontend-e2e-start']);
    assert.notEqual(f.receipt().taskQualifications['backend-test'].generation, state.generation);
  }
  writeFileSync(join(f.root, 'backend/dist/rogue.js'), 'corruption');
  f.clear();
  const repaired = await run();
  assert.equal(repaired.code, 0, repaired.output);
  assert.deepEqual(f.events().filter(event => event.endsWith('-start')).sort(), ['backend-build-start', 'frontend-e2e-start']);
  assert.equal(existsSync(join(f.root, 'backend/dist/rogue.js')), false);
});

test('failed actual Nx execution cannot revive prior cache; live audit failure can retain stable tasks', async t => {
  const f = fixture(t);
  assert.equal((await f.run('--engine', 'nx')).code, 0);
  writeFileSync(join(f.root, 'output/fail-backend-test'), 'fail');
  const failed = await f.run('--engine', 'nx', '--force');
  assert.notEqual(failed.code, 0);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
  const state = JSON.parse(readFileSync(join(f.root, 'output/verification/task-state/backend-test.json'), 'utf8'));
  assert.equal(state.status, 'failed');
  rmSync(join(f.root, 'output/fail-backend-test'));
  f.clear();
  const recovered = await f.run('--engine', 'nx');
  assert.equal(recovered.code, 0, recovered.output);
  assert.ok(f.events().includes('backend-test-start'));
  f.clear();
  writeFileSync(join(f.root, 'output/fail-audit'), 'fail');
  const audit = await f.run('--engine', 'nx', '--force');
  assert.notEqual(audit.code, 0);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
  assert.equal(JSON.parse(readFileSync(join(f.root, 'output/verification/task-state/backend-test.json'), 'utf8')).status, 'passed');
  for (const side of ['frontend', 'backend']) assert.ok(f.events().includes(`${side}-build-end`), 'audit failure cannot skip independent builds');
  rmSync(join(f.root, 'output/fail-audit'));
  f.clear();
  const refreshed = await f.run('--engine', 'nx');
  assert.equal(refreshed.code, 0, refreshed.output);
  assert.deepEqual(f.events().filter(event => event.endsWith('-start')), ['frontend-e2e-start']);
});

test('readonly SHA verification rejects task state replacement despite an unchanged aggregate', async t => {
  const f = fixture(t);
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  const path = join(f.root, 'output/verification/task-state/backend-test.json');
  writeFileSync(path, readFileSync(path, 'utf8') + ' ');
  const before = readFileSync(join(f.root, 'output/verification/receipt.json'), 'utf8');
  const verified = await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'));
  assert.notEqual(verified.code, 0);
  assert.match(verified.output, /qualifications differ|receipt is missing, changed or expired/);
  assert.equal(readFileSync(join(f.root, 'output/verification/receipt.json'), 'utf8'), before);
});

test('readonly SHA verification rejects a retired engine receipt without changing any evidence bytes', async t => {
  const f = fixture(t);
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  const directory = join(f.root, 'output/verification');
  const receiptPath = join(directory, 'receipt.json');
  const receipt = f.receipt();
  receipt.input.engine = 'legacy';
  writeFileSync(receiptPath, JSON.stringify(receipt));
  function evidence(folder = directory, prefix = '') {
    return Object.fromEntries(readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
      const name = `${prefix}${entry.name}`, path = join(folder, entry.name);
      return entry.isDirectory() ? Object.entries(evidence(path, `${name}/`)) : [[name, readFileSync(path)]];
    }));
  }
  const before = evidence();
  f.clear();
  const verified = await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'));
  assert.notEqual(verified.code, 0, verified.output);
  assert.match(verified.output, /receipt is missing, changed or expired/);
  const after = evidence();
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const name of Object.keys(before)) assert.equal(after[name].equals(before[name]), true, `${name} must remain byte-identical`);
  assert.deepEqual(f.events(), [''], 'receipt rejection cannot execute task commands');
});

for (const kind of ['source', 'dependency', 'artifact']) {
  test(`aggregate publication rejects ${kind} drift after task state publication`, async t => {
    const f = fixture(t, { gitHooks: true });
    writeFileSync(join(f.root, 'output/change-during-publication'), kind);
    const result = await f.run();
    assert.notEqual(result.code, 0);
    assert.match(result.output, /changed during publication/);
    assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
  });
}

test('safe environment diagnostics explain the actual execution plan without publishing values', async t => {
  const name = 'COGENTIA_DIAGNOSTIC_SYNTHETIC';
  const previous = process.env[name];
  t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  const f = fixture(t);
  process.env[name] = 'synthetic-private-before';
  const first = await f.run();
  assert.equal(first.code, 0, first.output);
  const baseline = f.receipt();
  assert.ok(baseline.environmentDiagnostic);
  f.clear();
  process.env[name] = 'synthetic-private-after';
  const second = await f.run();
  assert.equal(second.code, 0, second.output);
  assert.equal(f.receipt().reusedChecks, false);
  for (const side of ['frontend', 'backend']) assert.ok(f.events().includes(`${side}-test-start`));
  const directory = join(f.root, 'output/verification');
  const runs = readdirSync(directory).filter(name => existsSync(join(directory, name, 'timings.json'))).sort();
  const latest = join(directory, runs.at(-1));
  const changes = JSON.parse(readFileSync(join(latest, 'environment-changes.json'), 'utf8'));
  assert.deepEqual(changes, { status: 'compared', added: [], removed: [], changed: [name] });
  const plan = JSON.parse(readFileSync(join(latest, 'task-cache-plan.json'), 'utf8'));
  assert.equal(plan.runId, runs.at(-1));
  assert.equal(plan.tasks['backend-test'].requiresExecution, true);
  assert.equal(plan.tasks['backend-test'].key, f.receipt().taskQualifications['backend-test'].inputKey);
  assert.equal(existsSync(join(latest, 'shadow-plan.json')), false);
  const timings = JSON.parse(readFileSync(join(latest, 'timings.json'), 'utf8'));
  assert.equal(timings.baseline.engine, 'nx');
  assert.ok(timings.stageSummary.groups.test.executed >= 2);
  const published = JSON.stringify([f.receipt(), changes, timings, plan, second.output]);
  assert.equal(published.includes('synthetic-private-before'), false);
  assert.equal(published.includes('synthetic-private-after'), false);
});

 test('emit attestation requires key and a fresh successful live run', async t => {
  const key = '6f913d2ab8c704e59376adf120cb845eaf134ac78905c2dbea609734f18e2dc5';
  const f = fixture(t, { env: { RELEASE_ATTESTATION_KEY: key } });
  const path = join(f.root, 'output/proof.json');
  const result = await f.run('--emit-attestation', path);
  assert.equal(result.code, 0, result.output);
  const { verifyReleaseAttestation } = await import('./release-attestation.mjs');
  assert.equal(verifyReleaseAttestation(path, key, { sha: git(f.root, 'rev-parse', 'HEAD') }).live.audit, 'passed');
  const combined = await f.run('--verify-sha', git(f.root, 'rev-parse', 'HEAD'), '--emit-attestation', path);
  assert.notEqual(combined.code, 0);
  writeFileSync(join(f.root, 'output/fail-audit'), 'fail');
  const failed = await f.run('--emit-attestation', join(f.root, 'output/failed-proof.json'));
  assert.notEqual(failed.code, 0);
  assert.equal(existsSync(join(f.root, 'output/failed-proof.json')), false);
  const weak = fixture(t, { env: { RELEASE_ATTESTATION_KEY: '' } });
  assert.notEqual((await weak.run('--emit-attestation', join(weak.root, 'output/proof.json'))).code, 0);
});

test('Nx minimatch check rejects ignored postinstall before running tasks or issuing proof', async t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'output/ignore-nx-postinstall'), 'simulate npm ci --ignore-scripts');
  const result = await f.run();
  assert.notEqual(result.code, 0);
  assert.match(result.output, /Nx minimatch patch missing/);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
  assert.ok(!f.events().includes('backend-test-start'));
});
