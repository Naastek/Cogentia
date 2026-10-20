import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const repositoryRoot = process.cwd();
const gateSource = join(repositoryRoot, 'scripts', 'require-release-sha.sh');
const composeSource = join(repositoryRoot, 'scripts', 'compose.sh');
const stagingUpSource = join(repositoryRoot, 'scripts', 'staging-up.sh');
const stagingReleaseUpSource = join(repositoryRoot, 'scripts', 'staging-release-up.sh');

function run(command, args, cwd) {
  return execFileSync(command, args, { cwd, encoding: 'utf8' }).trim();
}

function createRepository() {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-release-sha-'));
  const scriptsDirectory = join(directory, 'scripts');
  run('mkdir', ['-p', scriptsDirectory], directory);
  copyFileSync(gateSource, join(scriptsDirectory, 'require-release-sha.sh'));
  writeFileSync(join(directory, 'tracked.txt'), 'first\n');
  run('git', ['init', '--quiet'], directory);
  run('git', ['config', 'user.email', 'release-gate@example.invalid'], directory);
  run('git', ['config', 'user.name', 'Release Gate Test'], directory);
  run('git', ['add', '.'], directory);
  run('git', ['commit', '--quiet', '-m', 'first'], directory);
  return directory;
}

function gate(directory, input) {
  return spawnSync('bash', ['scripts/require-release-sha.sh', ...input], {
    cwd: directory,
    encoding: 'utf8'
  });
}

test('accepts only the clean worktree HEAD identified by a full SHA', () => {
  const directory = createRepository();
  const sha = run('git', ['rev-parse', 'HEAD'], directory);
  const result = gate(directory, [sha]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(sha));
});

test('rejects missing, abbreviated, symbolic, and branch release inputs', () => {
  const directory = createRepository();
  const sha = run('git', ['rev-parse', 'HEAD'], directory);
  for (const input of [[], [sha.slice(0, 12)], ['HEAD'], ['main']]) {
    const result = gate(directory, input);
    assert.notEqual(result.status, 0, `${input.join(' ') || '<missing>'} unexpectedly passed`);
    assert.match(result.stderr, /Usage:|Release SHA must be/);
  }
});

test('rejects a dirty worktree before it accepts the requested SHA', () => {
  const directory = createRepository();
  const sha = run('git', ['rev-parse', 'HEAD'], directory);
  writeFileSync(join(directory, 'untracked.txt'), 'not committed\n');
  const result = gate(directory, [sha]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /dirty worktree/);
});

test('rejects a valid historical SHA when it is not the checked-out HEAD', () => {
  const directory = createRepository();
  const firstSha = run('git', ['rev-parse', 'HEAD'], directory);
  writeFileSync(join(directory, 'tracked.txt'), 'second\n');
  run('git', ['add', 'tracked.txt'], directory);
  run('git', ['commit', '--quiet', '-m', 'second'], directory);
  const result = gate(directory, [firstSha]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /does not match requested release SHA/);
});

test('archives the approved checkout when invoked by absolute path from another directory', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-release-wrapper-'));
  const outsideDirectory = mkdtempSync(join(tmpdir(), 'cogentia-release-caller-'));
  const scriptsDirectory = join(directory, 'scripts');
  const deployEnv = join(outsideDirectory, 'deploy.env');
  run('mkdir', ['-p', scriptsDirectory], directory);
  copyFileSync(gateSource, join(scriptsDirectory, 'require-release-sha.sh'));
  copyFileSync(stagingReleaseUpSource, join(scriptsDirectory, 'staging-release-up.sh'));
  writeFileSync(join(scriptsDirectory, 'release-deploy.mjs'), `
    import { readFileSync } from 'node:fs';
    import { dirname, join } from 'node:path';
    import { fileURLToPath } from 'node:url';
    const archiveRoot = dirname(dirname(fileURLToPath(import.meta.url)));
    const marker = readFileSync(join(archiveRoot, '.cogentia-release-sha'), 'utf8').trim();
    if (marker !== process.env.COGENTIA_RELEASE_SHA || !process.env.COGENTIA_RELEASE_REPOSITORY) process.exit(1);
    console.log('archive-ok:' + marker);
  `);
  writeFileSync(join(directory, 'tracked.txt'), 'release wrapper fixture\n');
  writeFileSync(deployEnv, 'fixture=true\n');
  run('chmod', ['+x', join(scriptsDirectory, 'require-release-sha.sh')], directory);
  run('git', ['init', '--quiet'], directory);
  run('git', ['config', 'user.email', 'release-wrapper@example.invalid'], directory);
  run('git', ['config', 'user.name', 'Release Wrapper Test'], directory);
  run('git', ['add', '.'], directory);
  run('git', ['commit', '--quiet', '-m', 'release wrapper fixture'], directory);
  const sha = run('git', ['rev-parse', 'HEAD'], directory);

  const result = spawnSync('bash', [join(scriptsDirectory, 'staging-release-up.sh'), sha, '--bootstrap'], {
    cwd: outsideDirectory,
    encoding: 'utf8',
    env: { ...process.env, COGENTIA_DEPLOY_ENV: deployEnv, CONFIRM_BOOTSTRAP_WITHOUT_ATTESTATION: 'YES' }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`archive-ok:${sha}`));
});

test('refuses a staging Compose start without a wrapper-provided release SHA', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-staging-release-'));
  const scriptsDirectory = join(directory, 'scripts');
  run('mkdir', ['-p', scriptsDirectory], directory);
  copyFileSync(stagingUpSource, join(scriptsDirectory, 'staging-up.sh'));
  writeFileSync(join(scriptsDirectory, 'require-staging-env.sh'), [
    'compose_project_name=cogentia-staging',
    'COGENTIA_RESOLVED_ENV_FILE=/tmp/cogentia-test-env'
  ].join('\n'));
  writeFileSync(join(scriptsDirectory, 'require-release-sha.sh'), '#!/usr/bin/env bash\nexit 0\n');
  writeFileSync(join(scriptsDirectory, 'compose.sh'), '#!/usr/bin/env bash\nexit 99\n');

  const result = spawnSync('bash', ['scripts/staging-up.sh'], { cwd: directory, encoding: 'utf8' });
  assert.equal(result.status, 64);
  assert.match(result.stderr, /COGENTIA_RELEASE_SHA is required/);

  const sha = 'a'.repeat(40);
  writeFileSync(join(directory, '.cogentia-release-sha'), `${sha}\n`);
  writeFileSync(join(scriptsDirectory, 'compose.sh'), '#!/usr/bin/env bash\nexit 0\n');
  run('chmod', ['+x', join(scriptsDirectory, 'compose.sh')], directory);
  const archived = spawnSync('bash', ['scripts/staging-up.sh'], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, COGENTIA_RELEASE_SHA: sha }
  });
  assert.equal(archived.status, 64);
  assert.match(archived.stderr, /Direct staging startup is refused/);
});

test('refuses direct staging startup from a mutable Git worktree', () => {
  const directory = createRepository();
  const scriptsDirectory = join(directory, 'scripts');
  copyFileSync(stagingUpSource, join(scriptsDirectory, 'staging-up.sh'));
  writeFileSync(join(scriptsDirectory, 'require-staging-env.sh'), [
    'compose_project_name=cogentia-staging',
    'COGENTIA_RESOLVED_ENV_FILE=/tmp/cogentia-test-env'
  ].join('\n'));
  writeFileSync(join(scriptsDirectory, 'compose.sh'), '#!/usr/bin/env bash\nexit 99\n');
  const sha = run('git', ['rev-parse', 'HEAD'], directory);

  const result = spawnSync('bash', ['scripts/staging-up.sh'], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, COGENTIA_RELEASE_SHA: sha }
  });
  assert.equal(result.status, 64);
  assert.match(result.stderr, /Direct staging startup is refused/);
});

test('preserves the immutable release SHA when Compose requires sudo', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-compose-release-sha-'));
  const scriptsDirectory = join(directory, 'scripts');
  const fakeBin = join(directory, 'fake-bin');
  const envFile = join(directory, 'deploy.env');
  const releaseLog = join(directory, 'release.log');
  run('mkdir', ['-p', scriptsDirectory, fakeBin], directory);
  copyFileSync(composeSource, join(scriptsDirectory, 'compose.sh'));
  writeFileSync(envFile, 'COGENTIA_DEPLOYMENT_ID=cogentia\nCOMPOSE_PROJECT_NAME=cogentia-staging\n');
  writeFileSync(join(fakeBin, 'sudo'), [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'if [ "${1:-}" = "--preserve-env=COGENTIA_RELEASE_SHA,COGENTIA_BACKEND_SHA,COGENTIA_FRONTEND_SHA" ]; then',
    '  shift',
    'else',
    '  unset COGENTIA_RELEASE_SHA',
    'fi',
    'exec "$@"'
  ].join('\n'));
  writeFileSync(join(fakeBin, 'docker'), [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '[ "${1:-}" = "compose" ]',
    'printf "%s" "${COGENTIA_RELEASE_SHA:-missing}|${COGENTIA_BACKEND_SHA:-missing}|${COGENTIA_FRONTEND_SHA:-missing}" > "$FAKE_DOCKER_RELEASE_LOG"'
  ].join('\n'));
  run('chmod', ['+x', join(scriptsDirectory, 'compose.sh'), join(fakeBin, 'sudo'), join(fakeBin, 'docker')], directory);
  const sha = 'b'.repeat(40);

  const result = spawnSync('bash', ['scripts/compose.sh', '--env-file', envFile, '-f', 'fixture.yml', 'config'], {
    cwd: directory,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
      COGENTIA_DOCKER: 'sudo docker',
      COGENTIA_RELEASE_SHA: sha,
      COGENTIA_BACKEND_SHA: 'c'.repeat(40),
      COGENTIA_FRONTEND_SHA: 'd'.repeat(40),
      FAKE_DOCKER_RELEASE_LOG: releaseLog
    }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(run('cat', [releaseLog], directory), `${sha}|${'c'.repeat(40)}|${'d'.repeat(40)}`);
});


test('isolates all AI settings from the calling shell', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cogentia-compose-ai-env-'));
  const fakeDocker = join(directory, 'docker');
  const envFile = join(directory, 'deploy.env');
  writeFileSync(envFile, 'COGENTIA_DEPLOYMENT_ID=cogentia\nCOMPOSE_PROJECT_NAME=cogentia-local\n');
  writeFileSync(fakeDocker, '#!/usr/bin/env bash\nfor name in AI_API_KEY AI_API_BASE_URL AI_MODEL AI_TIMEOUT_MS; do if printenv "$name" >/dev/null; then exit 91; fi; done\n');
  run('chmod', ['+x', fakeDocker], directory);
  const result = spawnSync('bash', [composeSource, '--env-file', envFile, 'config'], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, COGENTIA_DOCKER: fakeDocker, AI_API_KEY: 'ambient-test-key', AI_API_BASE_URL: 'https://ambient.invalid', AI_MODEL: 'ambient-model', AI_TIMEOUT_MS: '999' }
  });
  assert.equal(result.status, 0, result.stderr);
});
