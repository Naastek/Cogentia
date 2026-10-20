import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

// Backup/restore now refuse archives without a verified checksum unless the
// caller explicitly opts into a legacy archive. Tests that exercise restore
// behavior past that gate must provide the checksum the production script writes.
function writeChecksum(file: string) {
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
  writeFileSync(`${file}.sha256`, `${digest}  ${basename(file)}\n`, { mode: 0o600 });
}

// Stub the read-only database probes introduced by the hardened scripts:
// backup writes the PostgreSQL version into its manifest, and restore budgets
// disk space and writes its rollback archive manifest.
const osProbeStub = `  if [[ "$*" == *"psql "* ]]; then
    if [[ -n "\${FAKE_DOCKER_LOG:-}" ]]; then cat >> "$FAKE_DOCKER_LOG"; fi
    case "$*" in
      *"SHOW server_version"*) printf '17.4\\n' ;;
      *"pg_database_size"*) printf '104857600\\n' ;;
      *) printf 'probe-ok\\n' ;;
    esac
    exit 0
  fi
  if [[ "$*" == *"sh -c"* ]]; then
    printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\nfake 10000000 1000 9999000 1%% /var/lib/postgresql/data\\n'
    exit 0
  fi
`;

describe('PostgreSQL operations scripts', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('does not let another project shell environment redirect Cogentia database operations', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-cross-project-env-'));
    dirs.push(dir);
    const envFile = join(dir, 'cogentia.env');
    const logFile = join(dir, 'docker.log');
    const fakeDocker = join(dir, 'fake-docker');
    const backupDir = join(dir, 'backups');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=cogentia-strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=cogentia-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$FAKE_DOCKER_LOG"
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"sqlite-data" ]]; then printf 'Error response from daemon: no such volume\n' >&2; exit 1; fi
${osProbeStub}if [[ "$*" == *"pg_dump"* ]]; then printf 'fake-custom-format-archive'; fi
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const backup = spawnSync('bash', ['scripts/backup-postgres.sh'], {
      cwd: root,
      env: {
        ...process.env,
        COGENTIA_DEPLOY_ENV: envFile,
        COGENTIA_DOCKER: fakeDocker,
        FAKE_DOCKER_LOG: logFile,
        BACKUP_DIR: backupDir,
        COMPOSE_PROJECT_NAME: 'trada-production',
        POSTGRES_USER: 'trada',
        POSTGRES_DB: 'trada',
        POSTGRES_PASSWORD: 'trada-strong-password',
        PGUSER: 'trada',
        PGDATABASE: 'trada',
        DATABASE_URL: 'postgresql://trada:trada-strong-password@trada-postgres:5432/trada',
        AUTH_SECRET: 'trada-auth-secret-that-is-definitely-long-enough',
        NODE_ENV: 'development'
      },
      encoding: 'utf8'
    });
    expect(backup.status, backup.stderr).toBe(0);
    const calls = readFileSync(logFile, 'utf8');
    expect(calls).toContain('pg_dump --username=cogentia --dbname=cogentia');
    expect(calls).not.toContain('trada');
  });

  it('uses the deployment env file for compose project, database user, database name, backup, and restore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-ops-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const logFile = join(dir, 'docker.log');
    const fakeDocker = join(dir, 'fake-docker');
    const backupDir = join(dir, 'backups');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'PGUSER=compose_service_user',
      'PGDATABASE=compose_service_database',
      'POSTGRES_USER=compose_service_user',
      'POSTGRES_DB=compose_service_database',
      'POSTGRES_PASSWORD=env-only-strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=env-only-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$FAKE_DOCKER_LOG"
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"sqlite-data" ]]; then printf 'Error response from daemon: no such volume\n' >&2; exit 1; fi
${osProbeStub}if [[ "$*" == *"pg_dump"* ]]; then printf 'fake-custom-format-archive'; fi
if [[ "$*" == *" ps --status running --services"* ]]; then printf 'postgres\n'; fi
if [[ "$*" == *" psql "* ]]; then cat >> "$FAKE_DOCKER_LOG"; fi
`);
    chmodSync(fakeDocker, 0o755);
    const commonEnv = {
      ...process.env,
      COGENTIA_DEPLOY_ENV: envFile,
      COGENTIA_DOCKER: fakeDocker,
      FAKE_DOCKER_LOG: logFile,
      BACKUP_DIR: backupDir,
      NODE_ENV: undefined,
      COMPOSE_PROJECT_NAME: undefined,
      POSTGRES_USER: undefined,
      POSTGRES_DB: undefined,
      PGUSER: undefined,
      PGDATABASE: undefined,
      POSTGRES_PASSWORD: undefined,
      DATABASE_URL: undefined,
      AUTH_SECRET: undefined
    };
    const root = resolve(__dirname, '../..');
    const backup = spawnSync('bash', ['scripts/backup-postgres.sh'], { cwd: root, env: commonEnv, encoding: 'utf8' });
    expect(backup.status, backup.stderr).toBe(0);
    const backupPath = backup.stdout.trim().replace(/^.*: /, '');
    const restore = spawnSync('bash', ['scripts/restore-postgres.sh', backupPath], { cwd: root, env: commonEnv, encoding: 'utf8', input: 'RESTORE\n' });
    expect(restore.status, restore.stderr).toBe(0);
    const calls = readFileSync(logFile, 'utf8');
    expect(calls).toContain(`compose --project-name cogentia-staging --env-file ${envFile} -f docker-compose.staging.yml`);
    expect(calls).toContain('pg_dump --username=compose_service_user --dbname=compose_service_database');
    expect(calls).toContain('pg_restore --username=compose_service_user --dbname=compose_service_database');
    expect(calls).toContain('--exit-on-error --single-transaction');
    expect(calls).toContain('pg_isready --username=compose_service_user --dbname=compose_service_database');
    expect(calls).toContain('ps --status running --services');
    expect(calls).toContain("ps -a --format {{.State}} backend");
    expect(calls).toContain('SELECT pg_terminate_backend(pid)');
    expect(calls).toContain('DROP SCHEMA IF EXISTS public CASCADE');
    expect(calls).toContain('CREATE SCHEMA public AUTHORIZATION CURRENT_USER');
    expect(calls.indexOf('pg_dump --username=compose_service_user')).toBeLessThan(calls.indexOf('DROP SCHEMA IF EXISTS public CASCADE'));
    expect(calls.indexOf('DROP SCHEMA IF EXISTS public CASCADE')).toBeLessThan(calls.lastIndexOf('pg_restore --username=compose_service_user'));
    expect(restore.stdout).toContain('Fresh rollback backup written and verified');
    expect(restore.stdout).toContain('Pre-restore rollback backup retained');
  });

  it('blocks a legacy project SQLite volume until cutover is explicitly confirmed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-sqlite-cutover-guard-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=sqlite-cutover-guard-auth-secret-that-is-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == "info" ]]; then exit 0; fi
if [[ "$*" == *" config" ]]; then printf 'name: cogentia-staging\nvolumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"cogentia-staging_postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"cogentia-staging_sqlite-data" ]]; then printf 'cogentia-staging|sqlite-data\n'; exit 0; fi
exit 1
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined, COGENTIA_SQLITE_CUTOVER_DONE: undefined };
    const blocked = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain('Cogentia legacy SQLite volume');
    expect(blocked.stderr).toContain('cogentia-staging_sqlite-data');
    expect(blocked.stderr).toContain('docs/postgres-cutover.md');
    writeFileSync(envFile, `${readFileSync(envFile, 'utf8')}\nCOGENTIA_SQLITE_CUTOVER_DONE=true\n`);
    const allowed = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(allowed.stderr).toContain('retained as a rollback point');
  });

  it('does not enumerate or read SQL volumes owned by other projects', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-cross-project-sqlite-cutover-guard-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const logFile = join(dir, 'docker.log');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=cross-project-sqlite-guard-secret-that-is-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$FAKE_DOCKER_LOG"
if [[ "$*" == "info" ]]; then exit 0; fi
if [[ "$*" == *" config" ]]; then printf 'name: cogentia-staging\nvolumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"cogentia-staging_postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"cogentia-staging_sqlite-data" ]]; then printf 'Error response from daemon: no such volume: cogentia-staging_sqlite-data\n' >&2; exit 1; fi
if [[ "$*" == *"volume ls"* ]]; then printf 'trada_postgres-data\nhwsc_postgres-data\n'; exit 0; fi
exit 1
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, FAKE_DOCKER_LOG: logFile, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined, COGENTIA_SQLITE_CUTOVER_DONE: undefined };
    const preflight = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(preflight.status, preflight.stderr).toBe(0);
    const calls = readFileSync(logFile, 'utf8');
    expect(calls).not.toContain('volume ls');
    expect(calls).not.toContain('trada');
    expect(calls).not.toContain('hwsc');
  });

  it('allows only Docker explicit no-such-volume forms as absent for both Cogentia volumes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-volume-missing-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=volume-missing-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == "info" ]]; then exit 0; fi
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"postgres-data" ]]; then printf '[]\n'; exit 1; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"sqlite-data" ]]; then printf 'Error response from daemon: no such volume: %s\n' "\${@: -1}" >&2; exit 1; fi
exit 1
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined };
    const preflight = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(preflight.status, preflight.stderr).toBe(0);
    expect(preflight.stderr).toContain("postgres-data volume 'cogentia-staging_postgres-data' does not exist yet");
    expect(preflight.stderr).not.toContain('legacy SQLite volume');
  });

  it('fails closed when either Cogentia volume inspect fails for a reason other than no such volume', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-volume-inspect-failure-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=volume-inspect-failure-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == "info" ]]; then exit 0; fi
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"postgres-data" ]]; then printf 'permission denied while contacting Docker daemon\n' >&2; exit 1; fi
exit 1
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined };
    const preflight = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(preflight.status).toBe(1);
    expect(preflight.stderr).toContain("Unable to inspect Cogentia volume 'cogentia-staging_postgres-data'");
    expect(preflight.stderr).toContain('permission denied');

    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == "info" ]]; then exit 0; fi
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"sqlite-data" ]]; then printf 'Docker daemon temporarily unavailable\n' >&2; exit 1; fi
exit 1
`);
    const legacyPreflight = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(legacyPreflight.status).toBe(1);
    expect(legacyPreflight.stderr).toContain("Unable to inspect Cogentia volume 'cogentia-staging_sqlite-data'");
    expect(legacyPreflight.stderr).toContain('temporarily unavailable');
  });

  it('rejects labels that do not prove ownership for either the PostgreSQL or legacy SQLite volume', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-volume-labels-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=volume-labels-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == "info" ]]; then exit 0; fi
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"cogentia-staging_postgres-data" ]]; then printf 'trada-production|postgres-data\n'; exit 0; fi
exit 1
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined };
    const postgresMismatch = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(postgresMismatch.status).toBe(1);
    expect(postgresMismatch.stderr).toContain("Volume 'cogentia-staging_postgres-data' is not owned by Cogentia Compose project");

    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == "info" ]]; then exit 0; fi
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"cogentia-staging_postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"cogentia-staging_sqlite-data" ]]; then printf 'trada-production|sqlite-data\n'; exit 0; fi
exit 1
`);
    const sqliteMismatch = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(sqliteMismatch.status).toBe(1);
    expect(sqliteMismatch.stderr).toContain("Volume 'cogentia-staging_sqlite-data' is not owned by Cogentia Compose project");
  });

  it('rejects every non-stopped backend state and allows an exited backend', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-restore-backend-state-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    const backupFile = join(dir, 'backup.dump');
    writeFileSync(backupFile, 'fake-custom-format-archive');
    writeChecksum(backupFile);
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=backend-state-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"sqlite-data" ]]; then printf 'Error response from daemon: no such volume\n' >&2; exit 1; fi
if [[ "$*" == *" ps --status running --services"* ]]; then printf 'postgres\n'; fi
if [[ "$*" == *" ps -a --format "* && "$*" == *" backend" ]]; then printf '%s\n' "\${FAKE_BACKEND_STATE:-restarting}"; fi
if [[ "$*" == *"pg_dump"* ]]; then printf 'fresh-current-custom-format-archive'; fi
${osProbeStub}`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined };
    const blocked = spawnSync('bash', ['scripts/restore-postgres.sh', backupFile], { cwd: root, env, encoding: 'utf8', input: 'RESTORE\n' });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain('backend is not fully stopped');
    expect(blocked.stderr).toContain('restarting');
    const allowed = spawnSync('bash', ['scripts/restore-postgres.sh', backupFile], { cwd: root, env: { ...env, FAKE_BACKEND_STATE: 'exited' }, encoding: 'utf8', input: 'RESTORE\n' });
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(allowed.stdout).toContain('PostgreSQL restore completed');
  });

  it('reports an empty retryable schema when transactional pg_restore fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-restore-rollback-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const logFile = join(dir, 'docker.log');
    const fakeDocker = join(dir, 'fake-docker');
    const backupFile = join(dir, 'damaged.dump');
    writeFileSync(backupFile, 'archive-with-readable-toc-but-broken-data');
    writeChecksum(backupFile);
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=restore_user',
      'POSTGRES_DB=restore_database',
      'POSTGRES_PASSWORD=strong-restore-password',
      'DATABASE_URL=',
      'AUTH_SECRET=restore-rollback-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$FAKE_DOCKER_LOG"
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"sqlite-data" ]]; then printf 'Error response from daemon: no such volume\n' >&2; exit 1; fi
if [[ "$*" == *" ps --status running --services"* ]]; then printf 'postgres\n'; fi
if [[ "$*" == *"pg_dump"* ]]; then printf 'fresh-current-custom-format-archive'; fi
${osProbeStub}if [[ "$*" == *"pg_restore --username="* ]]; then exit 9; fi
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const restore = spawnSync('bash', ['scripts/restore-postgres.sh', backupFile], {
      cwd: root,
      env: {
        ...process.env,
        COGENTIA_DEPLOY_ENV: envFile,
        COGENTIA_DOCKER: fakeDocker,
        FAKE_DOCKER_LOG: logFile,
        NODE_ENV: undefined,
        AUTH_SECRET: undefined,
        DATABASE_URL: undefined,
        POSTGRES_PASSWORD: undefined
      },
      encoding: 'utf8',
      input: 'RESTORE\n'
    });
    expect(restore.status).toBe(1);
    expect(restore.stderr).toContain('Restore failed; attempting verified rollback exactly once');
    expect(restore.stderr).toContain('CRITICAL: automatic rollback FAILED');
    expect(restore.stderr).toContain('Keep backend stopped');
    const calls = readFileSync(logFile, 'utf8');
    expect(calls).toContain('DROP SCHEMA IF EXISTS public CASCADE');
    expect(calls).toContain('--exit-on-error --single-transaction');
  });

  it('rejects another project env and unrecognized Cogentia project names before invoking Docker', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-volume-drift-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const logFile = join(dir, 'docker.log');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=trada',
      'COMPOSE_PROJECT_NAME=trada-production',
      'POSTGRES_USER=trada',
      'POSTGRES_DB=trada',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=volume-drift-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$FAKE_DOCKER_LOG"
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, FAKE_DOCKER_LOG: logFile, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined };
    const blocked = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain('COGENTIA_DEPLOYMENT_ID=cogentia');
    expect(() => readFileSync(logFile, 'utf8')).toThrow();
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-typo',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=project-name-guard-secret-that-is-definitely-long-enough'
    ].join('\n'));
    const typo = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(typo.status).toBe(1);
    expect(typo.stderr).toContain("'cogentia-local' or 'cogentia-staging'");
    expect(() => readFileSync(logFile, 'utf8')).toThrow();
  });

  it('refuses restore when PostgreSQL is stopped and gives the safe start-only-postgres command', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-restore-stopped-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    const backupFile = join(dir, 'backup.dump');
    writeFileSync(backupFile, 'fake-custom-format-archive');
    writeChecksum(backupFile);
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=',
      'AUTH_SECRET=restore-test-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"sqlite-data" ]]; then printf 'Error response from daemon: no such volume\n' >&2; exit 1; fi
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const restore = spawnSync('bash', ['scripts/restore-postgres.sh', backupFile], {
      cwd: root,
      env: { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined },
      encoding: 'utf8'
    });
    expect(restore.status).toBe(1);
    expect(restore.stderr).toContain('PostgreSQL service is not running');
    expect(restore.stderr).toContain('up -d postgres');
  });

  it('rejects an encoded placeholder password in DATABASE_URL during deployment preflight', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-placeholder-url-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-compose-password',
      'DATABASE_URL=postgresql://cogentia:change%2Dme@postgres:5432/cogentia',
      'AUTH_SECRET=placeholder-url-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, '#!/usr/bin/env bash\nexit 0\n');
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const preflight = spawnSync('bash', ['scripts/require-staging-env.sh'], {
      cwd: root,
      env: { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined },
      encoding: 'utf8'
    });
    expect(preflight.status).toBe(1);
    expect(preflight.stderr).toContain('DATABASE_URL is forbidden in the Compose deployment env');
  });

  it('refuses container backup and restore when PG identity differs from the Compose service identity', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-identity-mismatch-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    const backupFile = join(dir, 'backup.dump');
    writeFileSync(backupFile, 'fake-custom-format-archive');
    writeChecksum(backupFile);
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COGENTIA_DEPLOYMENT_ID=cogentia',
      'COMPOSE_PROJECT_NAME=cogentia-staging',
      'PGUSER=wrong_runtime_user',
      'PGDATABASE=wrong_runtime_database',
      'POSTGRES_USER=compose_cluster_user',
      'POSTGRES_DB=compose_cluster_database',
      'POSTGRES_PASSWORD=strong-compose-password',
      'DATABASE_URL=',
      'AUTH_SECRET=identity-mismatch-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-staging_postgres-data\n'; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"postgres-data" ]]; then printf 'cogentia-staging|postgres-data\n'; exit 0; fi
if [[ "$*" == *"volume inspect --format"* && "$*" == *"sqlite-data" ]]; then printf 'Error response from daemon: no such volume\n' >&2; exit 1; fi
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined, PGUSER: undefined, PGDATABASE: undefined };
    const backup = spawnSync('bash', ['scripts/backup-postgres.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(backup.status).toBe(1);
    expect(backup.stderr).toContain("PGUSER ('wrong_runtime_user') does not match Compose POSTGRES_USER ('compose_cluster_user')");
    const restore = spawnSync('bash', ['scripts/restore-postgres.sh', backupFile], { cwd: root, env, encoding: 'utf8', input: 'RESTORE\n' });
    expect(restore.status).toBe(1);
    expect(restore.stderr).toContain("PGUSER ('wrong_runtime_user') does not match Compose POSTGRES_USER ('compose_cluster_user')");
  });
});
