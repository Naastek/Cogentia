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
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cogentia-check-all-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts', 'fake-bin', 'frontend/src', 'backend/src', 'output']) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'output/\nnode_modules/\ndist/\nfrontend/public/geo/\n.env*\n');
  for (const side of ['frontend', 'backend']) {
    writeFileSync(join(root, side, 'package.json'), JSON.stringify({ name: side, version: '1.0.0' }));
    writeFileSync(join(root, side, 'package-lock.json'), '{}');
    writeFileSync(join(root, side, 'src/app.js'), 'original');
  }
  for (const name of ['check-all.mjs', 'verification-cache.mjs']) copyFileSync(join(scriptsRoot, name), join(root, 'scripts', name));
  for (const script of ['verify-architecture', 'verify-ui-contract', 'require-release-sha', 'npm-audit', 'verification-cache', 'check-all', 'release-plan', 'release-deploy', 'release-verify']) {
    writeFileSync(join(root, 'scripts', `${script}.test.mjs`), '// fixture gate\n');
    if (!['verification-cache', 'check-all', 'npm-audit'].includes(script)) writeFileSync(join(root, 'scripts', `${script}.mjs`), '// fixture contract\n');
  }
  writeFileSync(join(root, 'scripts/npm-audit.mjs'), `
    import {appendFileSync,existsSync} from 'node:fs';
    import {basename,join} from 'node:path';
    const side=basename(process.cwd());
    appendFileSync(join(process.cwd(),'../output/events'),side+'-audit\\n');
    process.exit(existsSync(join(process.cwd(),'../output/fail-audit')) ? 1 : 0);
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
    const name=side+'-'+(args[0]==='ci'?'install':args[1]);
    fs.appendFileSync(path.join(root,'output/events'),name+'-start\\n');
    if(fs.existsSync(path.join(root,'output/fail-'+name))) process.exit(1);
    if(args[0]==='ci') {
      fs.mkdirSync('node_modules',{recursive:true});
      fs.writeFileSync('node_modules/library.js','clean');
    }
    if(args[1]==='build') {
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
        cwd: root, env: { ...process.env, PATH: `${join(root, 'fake-bin')}:${process.env.PATH}` }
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
  assert.ok(initialReceipt.liveCheckedAt < initialReceipt.checkedAt);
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
  assert.match(result.output, /Build outputs changed during cached verification/);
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
  assert.match(result.output, /Build outputs changed after the build stage/);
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
