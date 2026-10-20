import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const scriptsRoot = dirname(fileURLToPath(import.meta.url));
const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}
function fixture(t, { env = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-check-all-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts', 'fake-bin', 'frontend/src', 'backend/src', 'output']) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'output/\nnode_modules/\ndist/\nfrontend/public/geo/\n.env*\n');
  for (const side of ['frontend', 'backend']) {
    writeFileSync(join(root, side, 'package.json'), JSON.stringify({ name: side, version: '1.0.0' }));
    writeFileSync(join(root, side, 'package-lock.json'), '{}');
    writeFileSync(join(root, side, 'src/app.js'), 'original');
  }
  for (const name of ['release-attestation.mjs', 'check-all.mjs', 'verification-cache.mjs', 'verification-diagnostics.mjs', 'verification-inventory.mjs', 'verification-files.mjs', 'verification-tasks.mjs', 'verification-inputs.mjs', 'verification-plan.mjs', 'verification-task-cache.mjs', 'nx-projects.mjs', 'nx-task.mjs']) copyFileSync(join(scriptsRoot, name), join(root, 'scripts', name));
  for (const script of ['verify-architecture', 'verify-ui-contract', 'require-release-sha', 'npm-audit', 'verification-inventory', 'verification-cache', 'check-all', 'nx-projects', 'release-plan', 'release-deploy', 'release-verify']) {
    writeFileSync(join(root, 'scripts', `${script}.test.mjs`), '// fixture gate\n');
    if (!['verification-inventory', 'verification-cache', 'check-all', 'npm-audit', 'nx-projects'].includes(script)) writeFileSync(join(root, 'scripts', `${script}.mjs`), '// fixture contract\n');
  }
  writeFileSync(join(root, 'scripts/npm-audit.mjs'), `
    import {appendFileSync,existsSync} from 'node:fs';
    import {basename,join} from 'node:path';
    const directory=basename(process.cwd());
    const side=['frontend','backend'].includes(directory) ? directory : 'root';
    const root=side==='root' ? process.cwd() : join(process.cwd(),'..');
    appendFileSync(join(root,'output/events'),side+'-audit\\n');
    process.exit(existsSync(join(root,'output/fail-audit')) ? 1 : 0);
  `);
  writeFileSync(join(root, 'fake-bin/npm'), `#!/usr/bin/env node
    const fs = require('node:fs');
    const path = require('node:path');
    const side = path.basename(process.cwd());
    const root = ['frontend','backend'].includes(side) ? path.dirname(process.cwd()) : process.cwd();
    const args = process.argv.slice(2);
    if(args[0]==='--version') { console.log(fs.existsSync(path.join(root,'output/changed-runtime')) ? 'changed-npm' : 'test-npm'); process.exit(); }
    if(args[0]==='config') {
      if(fs.existsSync(path.join(root,'output/delete-receipt-on-toolchain'))) fs.rmSync(path.join(root,'output/verification/receipt.json'),{force:true});
      console.log(path.join(root,'absent-npm-config')); process.exit();
    }
    const name=(['frontend','backend'].includes(side)?side:'root')+'-'+(args[0]==='ci'?'install':args[1]==='bundle'?'build':args[1]);
    fs.appendFileSync(path.join(root,'output/events'),name+'-start\\n');
    if(fs.existsSync(path.join(root,'output/fail-'+name))) process.exit(1);
    if(args[0]==='ci') {
      fs.mkdirSync('node_modules',{recursive:true});
      fs.writeFileSync('node_modules/library.js','clean');
      if(side!=='frontend' && side!=='backend' && fs.existsSync('scripts/nx-fixture.cjs')) {
        fs.mkdirSync('node_modules/.bin',{recursive:true});
        fs.copyFileSync('scripts/nx-fixture.cjs','node_modules/.bin/nx');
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
  writeFileSync(join(root, 'fake-bin/docker'), '#!/usr/bin/env node\nconsole.log(require("node:fs").existsSync("output/changed-docker") ? "changed-docker" : "fixture-docker-identity");\n');
  writeFileSync(join(root, 'fake-bin/git'), `#!/usr/bin/env node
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
  for (const name of ['npm', 'docker', 'git']) chmodSync(join(root, 'fake-bin', name), 0o755);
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
      const child = spawn(process.execPath, [join(root, 'scripts/check-all.mjs'), ...args], {
        cwd: root, env: { ...process.env, ...env, PATH: `${join(root, 'fake-bin')}:${process.env.PATH}` }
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
  assert.equal(f.receipt().stages.every(stage => Number.isFinite(stage.durationMs) && stage.status === 'passed'), true);
  const initialReceipt = f.receipt();
  const liveStages = initialReceipt.stages.filter(stage => stage.name.endsWith('-audit') || stage.name === 'frontend-e2e');
  assert.equal(liveStages.length, 3);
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
  const result = await f.run();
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
    const f = fixture(t);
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
  const first = await f.run('--engine', 'legacy');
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
  for (const args of [['--engine'], ['--engine', 'turbo']]) {
    const result = await f.run(...args);
    assert.notEqual(result.code, 0);
    assert.match(result.output, /engine must be legacy or nx/);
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
  assert.equal(plan.taskCacheEnabled, false);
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
  writeFileSync(join(f.root, 'package.json'), '{}');
  writeFileSync(join(f.root, 'package-lock.json'), '{}');
  writeFileSync(join(f.root, 'scripts/nx-fixture.cjs'), `
    const {spawnSync}=require('node:child_process');
    const {existsSync}=require('node:fs');
    const {join}=require('node:path');
    (async()=>{
      const {nxTasks}=await import(join(process.cwd(),'scripts/nx-projects.mjs'));
      for(const task of nxTasks(process.cwd())) {
        if(existsSync('output/omit-nx-evidence') && task.id==='backend-audit') continue;
        const result=spawnSync(process.execPath,['scripts/nx-task.mjs',task.id],{stdio:'inherit',env:process.env});
        if(result.status!==0) process.exit(result.status??1);
      }
    })().catch(error=>{console.error(error);process.exitCode=1});
  `);
  const first = await f.run('--engine', 'nx');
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
function cachingNxFixture(t) {
  const f = fixture(t);
  writeFileSync(join(f.root, 'package.json'), '{}');
  writeFileSync(join(f.root, 'package-lock.json'), '{}');
  writeFileSync(join(f.root, 'scripts/nx-fixture.cjs'), `
    const {spawnSync}=require('node:child_process');
    const {existsSync,mkdirSync,cpSync,rmSync}=require('node:fs');
    const {join,dirname}=require('node:path');
    (async()=>{
      const {nxTasks}=await import(join(process.cwd(),'scripts/nx-projects.mjs'));
      const {taskEnvName}=await import(join(process.cwd(),'scripts/verification-task-cache.mjs'));
      let failed=false;
      for(const task of nxTasks(process.cwd())) {
        const cache=join('output/fake-nx-cache',process.env[taskEnvName(task.id)] || task.id);
        const outputs=[...task.outputs,'output/verification/task-proofs/'+task.id+'.json'];
        if(!task.live && !process.argv.includes('--skip-nx-cache') && existsSync(cache)) {
          for(const path of outputs) { mkdirSync(dirname(path),{recursive:true}); rmSync(path,{recursive:true,force:true}); cpSync(join(cache,path),path,{recursive:true}); }
          continue;
        }
        const result=spawnSync(process.execPath,['scripts/nx-task.mjs',task.id],{stdio:'inherit',env:process.env});
        if(result.status!==0) {failed=true;continue;}
        if(!task.live) for(const path of outputs) {mkdirSync(dirname(join(cache,path)),{recursive:true});cpSync(path,join(cache,path),{recursive:true});}
      }
      process.exitCode=failed?1:0;
    })().catch(error=>{console.error(error);process.exitCode=1});
  `);
  return f;
}

test('Nx cache reuse preserves completion time; expired, corrupt and future proofs require actual work', async t => {
  const f = cachingNxFixture(t);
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
  const f = cachingNxFixture(t);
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
  writeFileSync(join(f.root, 'output/fail-audit'), 'fail');
  const audit = await f.run('--engine', 'nx', '--force');
  assert.notEqual(audit.code, 0);
  assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
  assert.equal(JSON.parse(readFileSync(join(f.root, 'output/verification/task-state/backend-test.json'), 'utf8')).status, 'passed');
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

for (const kind of ['source', 'dependency', 'artifact']) {
  test(`aggregate publication rejects ${kind} drift after task state publication`, async t => {
    const f = fixture(t);
    writeFileSync(join(f.root, 'output/change-during-publication'), kind);
    const result = await f.run();
    assert.notEqual(result.code, 0);
    assert.match(result.output, /changed during publication/);
    assert.equal(existsSync(join(f.root, 'output/verification/receipt.json')), false);
  });
}

test('safe environment diagnostics explain reruns while shadow planning never weakens the full gate', async t => {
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
  const { readdirSync } = await import('node:fs');
  const runs = readdirSync(directory).filter(name => existsSync(join(directory, name, 'timings.json'))).sort();
  const latest = join(directory, runs.at(-1));
  const changes = JSON.parse(readFileSync(join(latest, 'environment-changes.json'), 'utf8'));
  assert.deepEqual(changes, { status: 'compared', added: [], removed: [], changed: [name] });
  const shadow = JSON.parse(readFileSync(join(latest, 'shadow-plan.json'), 'utf8'));
  assert.equal(shadow.authoritative, false);
  assert.ok(shadow.tasks.some(task => task.id === 'backend-test'));
  const timings = JSON.parse(readFileSync(join(latest, 'timings.json'), 'utf8'));
  assert.ok(timings.stageSummary.groups.test.executed >= 2);
  const published = JSON.stringify([f.receipt(), changes, timings, shadow, second.output]);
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
