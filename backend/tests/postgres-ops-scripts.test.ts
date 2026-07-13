import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

describe('PostgreSQL operations scripts', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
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
      'COMPOSE_PROJECT_NAME=env-only-project',
      'PGUSER=compose_service_user',
      'PGDATABASE=compose_service_database',
      'POSTGRES_USER=compose_service_user',
      'POSTGRES_DB=compose_service_database',
      'POSTGRES_PASSWORD=env-only-strong-password',
      'DATABASE_URL=postgresql://env_only_user:env-only-strong-password@postgres:5432/env_only_database',
      'AUTH_SECRET=env-only-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$FAKE_DOCKER_LOG"
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: env-only-project_postgres-data\n'; fi
if [[ "$*" == *"pg_dump"* ]]; then printf 'fake-custom-format-archive'; fi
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
    expect(calls).toContain(`compose --env-file ${envFile} -f docker-compose.staging.yml`);
    expect(calls).toContain('pg_dump --username=compose_service_user --dbname=compose_service_database');
    expect(calls).toContain('pg_restore --username=compose_service_user --dbname=compose_service_database');
    expect(calls).toContain('--exit-on-error --single-transaction');
    expect(calls).toContain('pg_isready --username=compose_service_user --dbname=compose_service_database');
    expect(calls).toContain('ps --status running --services');
    expect(calls).toContain("ps -a --format {{.State}} backend");
    expect(calls).toContain('SELECT pg_terminate_backend(pid)');
    expect(calls).toContain('DROP SCHEMA IF EXISTS public CASCADE');
    expect(calls).toContain('CREATE SCHEMA public AUTHORIZATION CURRENT_USER');
    expect(calls.indexOf('DROP SCHEMA IF EXISTS public CASCADE')).toBeLessThan(calls.lastIndexOf('pg_restore --username=compose_service_user'));
  });

  it('blocks a legacy project SQLite volume until cutover is explicitly confirmed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-sqlite-cutover-guard-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COMPOSE_PROJECT_NAME=cogentia-legacy-upgrade',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=postgresql://cogentia:strong-password@postgres:5432/cogentia',
      'AUTH_SECRET=sqlite-cutover-guard-auth-secret-that-is-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *" config" ]]; then printf 'name: cogentia-legacy-upgrade\nvolumes:\n  postgres-data:\n    name: cogentia-legacy-upgrade_postgres-data\n'; fi
if [[ "$*" == *"volume ls --format"* ]]; then printf 'cogentia-legacy-upgrade_sqlite-data\n'; fi
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined, COGENTIA_SQLITE_CUTOVER_DONE: undefined };
    const blocked = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain('Legacy SQLite data volumes were found');
    expect(blocked.stderr).toContain('cogentia-legacy-upgrade_sqlite-data');
    expect(blocked.stderr).toContain('docs/postgres-cutover.md');
    const allowed = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env: { ...env, COGENTIA_SQLITE_CUTOVER_DONE: 'true' }, encoding: 'utf8' });
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(allowed.stderr).toContain('retained as rollback points');
  });

  it('blocks SQLite volumes from old Compose projects after the project name changes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-cross-project-sqlite-cutover-guard-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COMPOSE_PROJECT_NAME=cogentia-new-project',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=postgresql://cogentia:strong-password@postgres:5432/cogentia',
      'AUTH_SECRET=cross-project-sqlite-guard-secret-that-is-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *" config" ]]; then printf 'name: cogentia-new-project\nvolumes:\n  postgres-data:\n    name: cogentia-new-project_postgres-data\n'; fi
if [[ "$*" == *"volume ls --filter label=com.docker.compose.volume=sqlite-data"* ]]; then printf 'legacy-custom-sqlite-volume\n'; fi
if [[ "$*" == *"volume ls --format"* ]]; then printf 'cogentia-old-project_sqlite-data\n'; fi
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined, COGENTIA_SQLITE_CUTOVER_DONE: undefined };
    const blocked = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain('cogentia-old-project_sqlite-data');
    expect(blocked.stderr).toContain('legacy-custom-sqlite-volume');
    expect(blocked.stderr).toContain('docs/postgres-cutover.md');
    const allowed = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env: { ...env, COGENTIA_SQLITE_CUTOVER_DONE: 'true' }, encoding: 'utf8' });
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(allowed.stderr).toContain('retained as rollback points');
    expect(allowed.stderr).toContain('cogentia-old-project_sqlite-data');
    expect(allowed.stderr).toContain('legacy-custom-sqlite-volume');
  });

  it('rejects every non-stopped backend state and allows an exited backend', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-restore-backend-state-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    const backupFile = join(dir, 'backup.dump');
    writeFileSync(backupFile, 'fake-custom-format-archive');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COMPOSE_PROJECT_NAME=cogentia-backend-state-test',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=postgresql://cogentia:strong-password@postgres:5432/cogentia',
      'AUTH_SECRET=backend-state-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-backend-state-test_postgres-data\n'; fi
if [[ "$*" == *" ps --status running --services"* ]]; then printf 'postgres\n'; fi
if [[ "$*" == *" ps -a --format "* && "$*" == *" backend" ]]; then printf '%s\n' "\${FAKE_BACKEND_STATE:-restarting}"; fi
if [[ "$*" == *" psql "* ]]; then cat >/dev/null; fi
`);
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
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COMPOSE_PROJECT_NAME=cogentia-restore-rollback-test',
      'POSTGRES_USER=restore_user',
      'POSTGRES_DB=restore_database',
      'POSTGRES_PASSWORD=strong-restore-password',
      'DATABASE_URL=postgresql://restore_user:strong-restore-password@postgres:5432/restore_database',
      'AUTH_SECRET=restore-rollback-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$FAKE_DOCKER_LOG"
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-restore-rollback-test_postgres-data\n'; fi
if [[ "$*" == *" ps --status running --services"* ]]; then printf 'postgres\n'; fi
if [[ "$*" == *" psql "* ]]; then cat >> "$FAKE_DOCKER_LOG"; fi
if [[ "$*" == *"pg_restore --username="* ]]; then exit 9; fi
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
    expect(restore.stderr).toContain('transaction was rolled back');
    expect(restore.stderr).toContain('target public schema is empty rather than partially restored');
    expect(restore.stderr).toContain('Keep backend stopped');
    const calls = readFileSync(logFile, 'utf8');
    expect(calls).toContain('DROP SCHEMA IF EXISTS public CASCADE');
    expect(calls).toContain('--exit-on-error --single-transaction');
  });

  it('blocks a COMPOSE_PROJECT_NAME change when another postgres-data volume exists unless explicitly acknowledged', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-volume-drift-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COMPOSE_PROJECT_NAME=cogentia-new-project',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=postgresql://cogentia:strong-password@postgres:5432/cogentia',
      'AUTH_SECRET=volume-drift-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-new-project_postgres-data\n'; fi
if [[ "$*" == *"volume ls --filter label=com.docker.compose.volume=sqlite-data"* ]]; then :
elif [[ "$*" == *"volume ls"* ]]; then printf 'cogentia-old-project_postgres-data\n'; fi
`);
    chmodSync(fakeDocker, 0o755);
    const root = resolve(__dirname, '../..');
    const env = { ...process.env, COGENTIA_DEPLOY_ENV: envFile, COGENTIA_DOCKER: fakeDocker, NODE_ENV: undefined, AUTH_SECRET: undefined, DATABASE_URL: undefined, POSTGRES_PASSWORD: undefined };
    const blocked = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env, encoding: 'utf8' });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain('COMPOSE_PROJECT_NAME drift detected');
    const allowed = spawnSync('bash', ['scripts/require-staging-env.sh'], { cwd: root, env: { ...env, ALLOW_POSTGRES_VOLUME_DRIFT: 'true' }, encoding: 'utf8' });
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(allowed.stderr).toContain('ALLOW_POSTGRES_VOLUME_DRIFT=true');
  });

  it('refuses restore when PostgreSQL is stopped and gives the safe start-only-postgres command', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-restore-stopped-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    const backupFile = join(dir, 'backup.dump');
    writeFileSync(backupFile, 'fake-custom-format-archive');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COMPOSE_PROJECT_NAME=cogentia-restore-test',
      'POSTGRES_USER=cogentia',
      'POSTGRES_DB=cogentia',
      'POSTGRES_PASSWORD=strong-password',
      'DATABASE_URL=postgresql://cogentia:strong-password@postgres:5432/cogentia',
      'AUTH_SECRET=restore-test-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-restore-test_postgres-data\n'; fi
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
      'COMPOSE_PROJECT_NAME=cogentia-placeholder-test',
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
    expect(preflight.stderr).toContain('DATABASE_URL must be a non-placeholder PostgreSQL connection string');
  });

  it('refuses container backup and restore when PG identity differs from the Compose service identity', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-pg-identity-mismatch-'));
    dirs.push(dir);
    const envFile = join(dir, 'deploy.env');
    const fakeDocker = join(dir, 'fake-docker');
    const backupFile = join(dir, 'backup.dump');
    writeFileSync(backupFile, 'fake-custom-format-archive');
    writeFileSync(envFile, [
      'NODE_ENV=production',
      'COMPOSE_PROJECT_NAME=cogentia-identity-test',
      'PGUSER=wrong_runtime_user',
      'PGDATABASE=wrong_runtime_database',
      'POSTGRES_USER=compose_cluster_user',
      'POSTGRES_DB=compose_cluster_database',
      'POSTGRES_PASSWORD=strong-compose-password',
      'DATABASE_URL=postgresql://compose_cluster_user:strong-compose-password@postgres:5432/compose_cluster_database',
      'AUTH_SECRET=identity-mismatch-auth-secret-that-is-definitely-long-enough'
    ].join('\n'));
    writeFileSync(fakeDocker, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$*" == *" config" ]]; then printf 'volumes:\n  postgres-data:\n    name: cogentia-identity-test_postgres-data\n'; fi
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
