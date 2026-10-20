import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const source = join(process.cwd(), 'scripts', 'release-verify.mjs');
const releaseVerifySource = readFileSync(source, 'utf8');
const releasePlanSource = readFileSync(join(process.cwd(), 'scripts', 'release-plan.mjs'), 'utf8');
const sha = 'a'.repeat(40);

function shellScript(path, body) {
  writeFileSync(path, `#!/bin/sh\nset -eu\n${body}\n`);
  chmodSync(path, 0o755);
}

function createFixture({ composePs } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-release-verify-'));
  const scripts = join(directory, 'scripts');
  mkdirSync(scripts);
  writeFileSync(join(scripts, 'release-verify.mjs'), releaseVerifySource);
  writeFileSync(join(scripts, 'release-timing.mjs'), readFileSync(join(process.cwd(), 'scripts/release-timing.mjs')));
  writeFileSync(join(scripts, 'release-plan.mjs'), releasePlanSource);
  const envFile = join(directory, 'deploy.env');
  const composeFile = join(directory, 'docker-compose.staging.yml');
  const callLog = join(directory, 'calls.log');
  writeFileSync(envFile, 'COGENTIA_DEPLOYMENT_ID=cogentia\n');
  writeFileSync(composeFile, 'services: {}\n');
  shellScript(join(scripts, 'require-release-sha.sh'), '[ "$1" = "$EXPECTED_SHA" ]\nprintf "%s\\n" gate >> "$CALL_LOG"');
  shellScript(join(scripts, 'require-staging-env.sh'), '[ "$COGENTIA_DEPLOY_ENV" = "$EXPECTED_ENV_FILE" ]\nprintf "%s\\n" env >> "$CALL_LOG"');
  shellScript(join(scripts, 'compose.sh'), `
printf '%s\\n' "$*" >> "$CALL_LOG"
case " $* " in
  *" config --quiet "*) exit 0 ;;
  *" ps --all --format json "*) printf '%s\\n' "$FAKE_COMPOSE_PS" ;;
  *" images -q "*) [ "\${FAKE_COMPOSE_IMAGES_MISSING:-}" != 1 ] || exit 14 ;;
  *" images -q postgres"*) printf '%s\\n' '1111111111111111111111111111111111111111111111111111111111111111' ;;
  *" images -q backend"*) printf '%s\\n' '2222222222222222222222222222222222222222222222222222222222222222' ;;
  *" images -q frontend"*) printf '%s\\n' '3333333333333333333333333333333333333333333333333333333333333333' ;;
  *"backend cat -- /app/backend/.cogentia-release-sha"*) printf '%s\\n' "$FAKE_BACKEND_MARKER" ;;
  *"frontend cat -- /usr/share/nginx/html/.cogentia-release-sha"*) printf '%s\\n' "$FAKE_FRONTEND_MARKER" ;;
  *" sha256sum -- "*)
    case "$*" in
      *.js*) printf '%s  %s\\n' "$FAKE_JS_HASH" "asset.js" ;;
      *.css*) printf '%s  %s\\n' "$FAKE_CSS_HASH" "asset.css" ;;
      *) exit 2 ;;
    esac
    ;;
  *) exit 2 ;;
esac`);
  const fakeDocker = join(scripts, 'fake-docker.mjs');
  writeFileSync(fakeDocker, `
const args = process.argv.slice(2);
if (args[0] !== 'container' || args[1] !== 'inspect') process.exit(2);
const rows = JSON.parse(process.env.FAKE_COMPOSE_PS);
const row = rows.find(value => value.ID === args.at(-1));
if (!row) process.exit(3);
const service = String(row.Service ?? '').replace(/.*-/, '');
const image = row.ConfigImage ?? row.Image;
const ids = { postgres: '1111111111111111111111111111111111111111111111111111111111111111', backend: '2222222222222222222222222222222222222222222222222222222222222222', frontend: '3333333333333333333333333333333333333333333333333333333333333333' };
if (!ids[service]) process.exit(4);
console.log('sha256:' + ids[service] + '|' + image);
`);
  const defaultPs = [
    { Service: 'postgres', State: 'running', Health: 'healthy', Labels: '' },
    { Service: 'backend', State: 'running', Health: 'healthy', Labels: `com.cogentia.release-sha=${sha}` },
    { Service: 'frontend', State: 'running', Health: '', Labels: { 'com.cogentia.release-sha': sha } }
  ];
  return {
    directory,
    envFile,
    composeFile,
    callLog,
    env: {
      ...process.env,
      EXPECTED_SHA: sha,
      EXPECTED_ENV_FILE: envFile,
      CALL_LOG: callLog,
      FAKE_COMPOSE_PS: JSON.stringify((composePs ?? defaultPs).map((row, index) => ({ ID: row.ID ?? ['postgres-id', 'backend-id', 'frontend-id'][index], Image: row.Image ?? ['postgres:image', 'backend:image', 'frontend:image'][index], ...row }))),
      FAKE_JS_HASH: '0'.repeat(64),
      FAKE_CSS_HASH: '0'.repeat(64),
      FAKE_BACKEND_MARKER: sha,
      FAKE_FRONTEND_MARKER: sha
    }
  };
}

function runFixture(fixture, args, extraEnv = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(fixture.directory, 'scripts', 'release-verify.mjs'), ...args], {
      cwd: fixture.directory,
      env: { ...fixture.env, COGENTIA_DOCKER: process.execPath + ' ' + join(fixture.directory, 'scripts', 'fake-docker.mjs'), ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

function baseArgs(fixture, command) {
  return [command, sha, '--env-file', fixture.envFile, '--compose-file', fixture.composeFile];
}

test('preflight runs the immutable SHA, environment, and read-only Compose gates', async (t) => {
  const fixture = createFixture();
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  const result = await runFixture(fixture, baseArgs(fixture, 'preflight'));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /preflight verification complete/);
  const timings = result.stderr.split('\n').filter(line => line.startsWith('[release-timing] ')).map(line => JSON.parse(line.slice('[release-timing] '.length)));
  assert.deepEqual(timings.map(entry => [entry.phase, entry.status]), [['checkout', 'passed'], ['environment-compose', 'passed']]);
  assert.ok(timings.every(entry => Number.isFinite(entry.durationMs) && entry.durationMs >= 0));
  assert.deepEqual(readFileSync(fixture.callLog, 'utf8').trim().split('\n'), [
    'gate',
    'env',
    `--env-file ${fixture.envFile} -f ${fixture.composeFile} config --quiet`
  ]);
});

test('CLI refuses non-immutable SHA input and missing explicit postflight URLs', async (t) => {
  const fixture = createFixture();
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  const invalidSha = await runFixture(fixture, ['preflight', sha.slice(0, 12), '--env-file', fixture.envFile]);
  assert.equal(invalidSha.status, 64);
  assert.match(invalidSha.stderr, /full-40-character-commit-sha/);

  const localRecord = await runFixture(fixture, ['local', sha, '--release-record', 'record.json']);
  assert.equal(localRecord.status, 1);
  assert.match(localRecord.stderr, /local accepts only/);
  const preflightRecord = await runFixture(fixture, [...baseArgs(fixture, 'preflight'), '--release-record', 'record.json']);
  assert.equal(preflightRecord.status, 1);
  assert.match(preflightRecord.stderr, /valid only for postflight/);
  const missingUrls = await runFixture(fixture, baseArgs(fixture, 'postflight'));
  assert.equal(missingUrls.status, 1);
  assert.match(missingUrls.stderr, /--base-url is required/);
  const missingPrefix = await runFixture(fixture, [
    ...baseArgs(fixture, 'postflight'), '--base-url', 'http://127.0.0.1:9',
    '--health-path', '/health', '--page-path', '/', '--protected-path', '/api/products'
  ]);
  assert.equal(missingPrefix.status, 1);
  assert.match(missingPrefix.stderr, /--public-asset-prefix is required/);
  assert.equal(existsSync(fixture.callLog), false);
});

test('local dispatches the read-only receipt check and propagates stale evidence failure', async t => {
  const fixture = createFixture();
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  writeFileSync(join(fixture.directory, 'scripts/check-all.mjs'), `
    import {writeFileSync} from 'node:fs';
    if(process.argv[2]!=='--verify-sha'||process.argv[3]!==process.env.EXPECTED_SHA) process.exit(2);
    writeFileSync(process.env.CALL_LOG,'local-receipt');
    process.exit(process.env.STALE_RECEIPT ? 1 : 0);
  `);
  const result = await runFixture(fixture, ['local', sha, '--timeout-ms', '120000']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(fixture.callLog, 'utf8'), 'local-receipt');
  const stale = await runFixture(fixture, ['local', sha], { STALE_RECEIPT: 'true' });
  assert.equal(stale.status, 1);
  const invalid = await runFixture(fixture, ['local', sha, '--timeout-ms', '0']);
  assert.equal(invalid.status, 1);
});

test('child diagnostics redact deployment secrets', async (t) => {
  const fixture = createFixture();
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  shellScript(join(fixture.directory, 'scripts', 'require-staging-env.sh'), 'printf "%s\\n" "AUTH_SECRET=do-not-print-this" >&2\nexit 1');
  const result = await runFixture(fixture, baseArgs(fixture, 'preflight'));
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr, /do-not-print-this/);
  assert.match(result.stderr, /AUTH_SECRET=\[REDACTED\]/);
  const timings = result.stderr.split('\n').filter(line => line.startsWith('[release-timing] ')).map(line => JSON.parse(line.slice('[release-timing] '.length)));
  assert.equal(timings.at(-1).phase, 'environment-compose');
  assert.equal(timings.at(-1).status, 'failed');
  assert.doesNotMatch(JSON.stringify(timings), /AUTH_SECRET|REDACTED|env-file|do-not-print/);
});

test('postflight verifies container identity, public endpoints, asset types, and public/container hashes', async (t) => {
  const javascript = Buffer.from('console.log("release");\n');
  const css = Buffer.from('body { color: #123; }\n');
  let healthReady = true;
  let liveOk = true;
  const server = createServer((request, response) => {
    switch (request.url) {
      case '/live':
      case '/cogentia/live':
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { status: liveOk ? 'ok' : 'ready' } }));
        break;
      case '/cogentia/health':
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { status: healthReady ? 'ready' : 'unknown' } }));
        break;
      case '/cogentia/api/products':
        response.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":"UNAUTHENTICATED"}');
        break;
      case '/cogentia/':
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end([
          '<!doctype html><html><head>',
          '<link rel="stylesheet" href="/cogentia/assets/app.css">',
          '<script type="module" src="/cogentia/assets/app.js"></script>',
          '<script src="https://example.invalid/ignored.js"></script>',
          '</head></html>'
        ].join(''));
        break;
      case '/cogentia/assets/app.js':
        response.writeHead(200, { 'Content-Type': 'application/javascript' }).end(javascript);
        break;
      case '/cogentia/assets/app.css':
        response.writeHead(200, { 'Content-Type': 'text/css' }).end(css);
        break;
      default:
        response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const fixture = createFixture();
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  const address = server.address();
  assert(address && typeof address === 'object');
  const args = [
    ...baseArgs(fixture, 'postflight'),
    '--base-url', `http://127.0.0.1:${address.port}`,
    '--health-path', '/cogentia/health',
    '--page-path', '/cogentia/',
    '--protected-path', '/cogentia/api/products',
    '--public-asset-prefix', '/cogentia/'
  ];
  const result = await runFixture(fixture, args, {
    FAKE_JS_HASH: createHash('sha256').update(javascript).digest('hex'),
    FAKE_CSS_HASH: createHash('sha256').update(css).digest('hex')
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /public asset hashes match the frontend container/);
  assert.match(result.stdout, /postflight verification complete/);
  const timings = result.stderr.split('\n').filter(line => line.startsWith('[release-timing] ')).map(line => JSON.parse(line.slice('[release-timing] '.length)));
  assert.deepEqual(timings.map(entry => entry.phase), ['checkout', 'environment-compose', 'container-state', 'public-health', 'public-live', 'protected-api', 'public-page-assets']);
  assert.ok(timings.every(entry => entry.status === 'passed' && entry.durationMs >= 0));
  assert.doesNotMatch(JSON.stringify(timings), /127\.0\.0\.1|cogentia|env-file|api\/products/);
  const stale = await runFixture(fixture, args, {
    FAKE_JS_HASH: '0'.repeat(64),
    FAKE_CSS_HASH: createHash('sha256').update(css).digest('hex')
  });
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /does not match the frontend container SHA-256/);
  const staleTiming = stale.stderr.split('\n').filter(line => line.startsWith('[release-timing] ')).map(line => JSON.parse(line.slice('[release-timing] '.length))).at(-1);
  assert.equal(staleTiming.phase, 'public-page-assets');
  assert.equal(staleTiming.status, 'failed');
  const prefixed = await runFixture(fixture, [...args, '--service-prefix', 'acceptance-'], {
    FAKE_COMPOSE_PS: JSON.stringify([
      { ID: 'postgres-id', Image: 'postgres:image', Service: 'acceptance-postgres', State: 'running', Health: 'healthy' },
      { ID: 'backend-id', Image: 'backend:image', Service: 'acceptance-backend', State: 'running', Health: 'healthy', Labels: `com.cogentia.release-sha=${sha}` },
      { ID: 'frontend-id', Image: 'frontend:image', Service: 'acceptance-frontend', State: 'running', Labels: `com.cogentia.release-sha=${sha}` }
    ]),
    FAKE_JS_HASH: createHash('sha256').update(javascript).digest('hex'),
    FAKE_CSS_HASH: createHash('sha256').update(css).digest('hex')
  });
  assert.equal(prefixed.status, 0, prefixed.stderr);
  assert.match(readFileSync(fixture.callLog, 'utf8'), /exec -T acceptance-frontend sha256sum/);
  const mixedRecord = writeRuntimeVerifiedRecord(fixture, { frontendSha: 'b'.repeat(40) });
  const mixedRelease = await runFixture(fixture, [...args, '--release-record', mixedRecord], {
    FAKE_COMPOSE_PS: JSON.stringify(componentComposeState({ frontendSha: 'b'.repeat(40), frontendDisplayImage: 'sha256:' + 'f'.repeat(64) })),
    FAKE_COMPOSE_IMAGES_MISSING: '1',
    FAKE_JS_HASH: createHash('sha256').update(javascript).digest('hex'),
    FAKE_CSS_HASH: createHash('sha256').update(css).digest('hex')
  });
  assert.equal(mixedRelease.status, 0, mixedRelease.stderr);
  assert.match(mixedRelease.stdout, /runtime-verified release record/);
  liveOk = false;
  const notLive = await runFixture(fixture, [...args, '--live-path', '/cogentia/live']);
  assert.equal(notLive.status, 1);
  assert.match(notLive.stderr, /Public live does not report ok/);
  liveOk = true;
  healthReady = false;
  const notReady = await runFixture(fixture, args);
  assert.equal(notReady.status, 1);
  assert.match(notReady.stderr, /does not report database readiness/);
});

test('postflight fails closed when an actual container label differs from the requested SHA', async (t) => {
  const composePs = [
    { Service: 'postgres', State: 'running', Health: 'healthy' },
    { Service: 'backend', State: 'running', Health: 'healthy', Labels: `com.cogentia.release-sha=${'b'.repeat(40)}` },
    { Service: 'frontend', State: 'running', Labels: `com.cogentia.release-sha=${sha}` }
  ];
  const fixture = createFixture({ composePs });
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  const result = await runFixture(fixture, [
    ...baseArgs(fixture, 'postflight'),
    '--base-url', 'http://127.0.0.1:9',
    '--health-path', '/health',
    '--page-path', '/',
    '--protected-path', '/api/products', '--public-asset-prefix', '/'
  ]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /backend container release label does not match/);
});

function writeRuntimeVerifiedRecord(fixture, { selected = ['backend'], backendSha = sha, frontendSha = sha, expected = {} } = {}) {
  const record = {
    format: 1,
    environmentHash: createHash('sha256').update(readFileSync(fixture.envFile)).digest('hex'),
    status: 'runtime-verified',
    targetSha: sha,
    selected,
    expected: {
      postgres: { id: 'postgres-id', image: 'postgres:image', imageId: '1111111111111111111111111111111111111111111111111111111111111111' },
      backend: { id: 'backend-id', image: 'backend:image', imageId: '2222222222222222222222222222222222222222222222222222222222222222', sha: backendSha },
      frontend: { id: 'frontend-id', image: 'frontend:image', imageId: '3333333333333333333333333333333333333333333333333333333333333333', sha: frontendSha },
      ...expected
    }
  };
  const path = join(fixture.directory, 'release-record.json');
  writeFileSync(path, JSON.stringify(record));
  return path;
}

function componentComposeState({ backendSha = sha, frontendSha = sha, backendId = 'backend-id', backendImage = 'backend:image', frontendId = 'frontend-id', frontendImage = 'frontend:image', frontendDisplayImage = frontendImage } = {}) {
  return [
    { ID: 'postgres-id', Image: 'postgres:image', Service: 'postgres', State: 'running', Health: 'healthy', Labels: '' },
    { ID: backendId, Image: backendImage, Service: 'backend', State: 'running', Health: 'healthy', Labels: 'com.cogentia.release-sha=' + backendSha },
    { ID: frontendId, Image: frontendDisplayImage, ConfigImage: frontendImage, Service: 'frontend', State: 'running', Labels: 'com.cogentia.release-sha=' + frontendSha }
  ];
}

test('postflight release record verifies a mixed release and rejects changed containers, image IDs, incomplete records, and false markers', async (t) => {
  const previousFrontendSha = 'b'.repeat(40);
  const fixture = createFixture();
  t.after(() => rmSync(fixture.directory, { recursive: true, force: true }));
  const record = writeRuntimeVerifiedRecord(fixture, { frontendSha: previousFrontendSha });
  const args = [
    ...baseArgs(fixture, 'postflight'), '--release-record', record,
    '--base-url', 'http://127.0.0.1:9', '--health-path', '/health', '--page-path', '/',
    '--protected-path', '/api/products', '--public-asset-prefix', '/'
  ];
  const mixed = await runFixture(fixture, args, {
    FAKE_COMPOSE_PS: JSON.stringify(componentComposeState({ frontendSha: previousFrontendSha }))
  });
  assert.equal(mixed.status, 1);
  assert.match(mixed.stderr, /HTTP request failed/);
  assert.match(mixed.stdout, /runtime-verified release record/);

  const replaced = await runFixture(fixture, args, {
    FAKE_COMPOSE_PS: JSON.stringify(componentComposeState({ frontendSha: previousFrontendSha, frontendId: 'replacement-id' }))
  });
  assert.equal(replaced.status, 1);
  assert.match(replaced.stderr, /frontend id does not match/);

  const changedImage = await runFixture(fixture, args, {
    FAKE_COMPOSE_PS: JSON.stringify(componentComposeState({ frontendSha: previousFrontendSha, frontendImage: 'replacement:image' }))
  });
  assert.equal(changedImage.status, 1);
  assert.match(changedImage.stderr, /frontend image does not match/);

  const imageChangedRecord = writeRuntimeVerifiedRecord(fixture, {
    frontendSha: previousFrontendSha,
    expected: { frontend: { id: 'frontend-id', image: 'frontend:image', imageId: '4444444444444444444444444444444444444444444444444444444444444444', sha: previousFrontendSha } }
  });
  const imageChanged = await runFixture(fixture, [...baseArgs(fixture, 'postflight'), '--release-record', imageChangedRecord, '--base-url', 'http://127.0.0.1:9', '--health-path', '/health', '--page-path', '/', '--protected-path', '/api/products', '--public-asset-prefix', '/'], {
    FAKE_COMPOSE_PS: JSON.stringify(componentComposeState({ frontendSha: previousFrontendSha }))
  });
  assert.equal(imageChanged.status, 1);
  assert.match(imageChanged.stderr, /frontend imageId does not match/);

  writeRuntimeVerifiedRecord(fixture, { frontendSha: previousFrontendSha });
  const falseMarker = await runFixture(fixture, args, {
    FAKE_COMPOSE_PS: JSON.stringify(componentComposeState({ frontendSha: previousFrontendSha })),
    FAKE_BACKEND_MARKER: previousFrontendSha
  });
  assert.equal(falseMarker.status, 1);
  assert.match(falseMarker.stderr, /backend image release marker does not match/);

  writeFileSync(fixture.envFile, readFileSync(fixture.envFile, 'utf8') + '# environment drift\n');
  const changedEnvironment = await runFixture(fixture, args);
  assert.equal(changedEnvironment.status, 1);
  assert.match(changedEnvironment.stderr, /environment does not match the release record/);

  writeFileSync(record, JSON.stringify({ format: 1, status: 'planned', targetSha: sha, selected: ['backend'], expected: {} }));
  const incomplete = await runFixture(fixture, args);
  assert.equal(incomplete.status, 1);
  assert.match(incomplete.stderr, /Release record is incomplete/);

  writeFileSync(record, JSON.stringify({ format: 1, status: 'runtime-verified', targetSha: previousFrontendSha, selected: ['backend'], expected: {} }));
  const wrongTarget = await runFixture(fixture, args);
  assert.equal(wrongTarget.status, 1);
  assert.match(wrongTarget.stderr, /Release record is incomplete or does not match/);
});
