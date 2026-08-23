import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'grant-salesunit-ops-roles.mjs');

describe('maintenance apply backup gate', () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  });

  it('rejects a non-custom archive and a failing pg_restore list before connecting', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cogentia-maintenance-backup-gate-'));
    directories.push(directory);
    const archive = join(directory, 'reviewed.dump');
    const pgRestore = join(directory, 'pg_restore');
    const baseEnv = {
      ...process.env,
      DATABASE_URL: 'postgresql://unused',
      CONFIRM_SALESUNIT_OPS_ROLE_GRANT: 'YES',
      VERIFIED_POSTGRES_BACKUP: archive,
      PG_RESTORE_BIN: pgRestore
    };

    writeFileSync(archive, 'not-a-custom-archive');
    writeFileSync(pgRestore, '#!/usr/bin/env bash\nexit 0\n');
    chmodSync(pgRestore, 0o755);
    const wrongFormat = spawnSync(process.execPath, [script, '--apply'], { encoding: 'utf8', env: baseEnv });
    expect(wrongFormat.status).toBe(2);
    expect(wrongFormat.stderr).toContain('not a PostgreSQL custom-format');

    writeFileSync(archive, 'PGDMPbroken-toc');
    writeFileSync(pgRestore, '#!/usr/bin/env bash\nexit 9\n');
    const invalidToc = spawnSync(process.execPath, [script, '--apply'], { encoding: 'utf8', env: baseEnv });
    expect(invalidToc.status).toBe(2);
    expect(invalidToc.stderr).toContain('pg_restore --list failed');
  });

  it('routes legacy repair through the resolved Compose target with its stronger confirmation', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const wrapper = readFileSync(join(root, 'scripts', 'repair-legacy-data.sh'), 'utf8');
    expect(wrapper).toContain('prepare_maintenance_execution CONFIRM_LEGACY_DATA_REPAIR YES_REPAIR_LEGACY_DATA');
    expect(wrapper).toContain('COGENTIA_DEPLOYMENT_ID=$deployment_id');
    expect(wrapper).toContain('COMPOSE_PROJECT_NAME=$project_name');
    expect(wrapper).toContain('LEGACY_DATA_REPAIR_TARGET=$project_name');
    expect(wrapper).toContain('backend npm run maintenance:repair-legacy-data');
    const syntax = spawnSync('bash', ['-n', join(root, 'scripts', 'repair-legacy-data.sh')], { encoding: 'utf8' });
    expect(syntax.status, syntax.stderr).toBe(0);
  });
});
