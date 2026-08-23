import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, chmodSync, constants, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { verifiedMaintenanceBackupEnv } from './helpers/maintenanceBackup.js';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'grant-integration-roles.mjs');
const wrapperPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'grant-integration-roles.sh');

function roleRow(id: string, permissions: string[]) {
  return {
    id,
    label: id,
    name: id,
    permissionsJson: JSON.stringify(permissions),
    dataJson: JSON.stringify({ id, label: id, code: id.toUpperCase(), name: id, permissions })
  };
}

describe('grant integration roles maintenance script', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('requires explicit post-backup confirmation and is executable', () => {
    expect(() => accessSync(scriptPath, constants.X_OK)).not.toThrow();
    expect(() => accessSync(wrapperPath, constants.X_OK)).not.toThrow();
    const result = spawnSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://unused' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_INTEGRATION_PERMISSION_GRANT=YES');
  });

  it('resolves the deploy env and executes the grant inside the backend container', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-grant-wrapper-'));
    dirs.push(dir);
    const envPath = join(dir, 'deploy.env');
    const capturePath = join(dir, 'compose-args.txt');
    const dockerPath = join(dir, 'fake-docker');
    writeFileSync(envPath, 'COGENTIA_DEPLOYMENT_ID=cogentia\nCOMPOSE_PROJECT_NAME=cogentia-local\n', 'utf8');
    writeFileSync(dockerPath, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${capturePath}"\n`, 'utf8');
    chmodSync(dockerPath, 0o755);

    execFileSync('bash', [wrapperPath], {
      env: {
        ...process.env,
        COGENTIA_DEPLOY_ENV: envPath,
        COGENTIA_DOCKER: dockerPath,
        CONFIRM_INTEGRATION_PERMISSION_GRANT: 'YES'
      }
    });
    const args = readFileSync(capturePath, 'utf8');
    expect(args).toContain('compose\n--project-name\ncogentia-local\n--env-file\n');
    expect(args).toContain(`${envPath}\n`);
    expect(args).toContain('exec\n-T\nbackend\nnpm\nrun\nmaintenance:grant-integration-roles');
    expect(args).not.toContain('CONFIRM_INTEGRATION_PERMISSION_GRANT');
  });

  it('idempotently grants only the scoped integration permissions and audits changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-grant-integration-'));
    dirs.push(dir);
    const databaseUrl = await testDatabaseUrl(join(dir, 'integration-permissions.sqlite'));
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    const insert = db.database.prepare(
      'INSERT INTO roles (id, label, name, permissions_json, data_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const row of [
      roleRow('ecommerce_manager', ['dashboard.view']),
      roleRow('system_admin', ['system.view', 'role.manage', 'integration.view']),
      roleRow('finance', ['dashboard.view', 'profit.view'])
    ]) {
      await insert.run(row.id, row.label, row.name, row.permissionsJson, row.dataJson);
    }
    const beforeFinance = await db.database.prepare(
      "SELECT permissions_json, data_json FROM roles WHERE id = 'finance'"
    ).get();
    await db.close();

    const env = { ...process.env, DATABASE_URL: databaseUrl, CONFIRM_INTEGRATION_PERMISSION_GRANT: 'YES', ...verifiedMaintenanceBackupEnv(dir) };
    const dryRunOutput = execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', env });
    expect(dryRunOutput).toContain('mode: dry-run');
    const firstOutput = execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env });
    expect(firstOutput).toContain('updated target roles: 2');

    const afterFirst = openStagingDatabase(databaseUrl);
    const ecommerce = await afterFirst.database.prepare(
      "SELECT permissions_json FROM roles WHERE id = 'ecommerce_manager'"
    ).get() as { permissions_json: string };
    const admin = await afterFirst.database.prepare(
      "SELECT permissions_json FROM roles WHERE id = 'system_admin'"
    ).get() as { permissions_json: string };
    expect(JSON.parse(ecommerce.permissions_json)).toEqual(
      expect.arrayContaining(['integration.view', 'integration.manage'])
    );
    expect(JSON.parse(admin.permissions_json)).toEqual(
      expect.arrayContaining(['integration.view', 'integration.manage', 'integration.credentials.manage', 'api.view', 'api.manage', 'api.salesAmount.field.view', 'api.inventoryValue.field.view'])
    );
    expect(await afterFirst.database.prepare(
      "SELECT permissions_json, data_json FROM roles WHERE id = 'finance'"
    ).get()).toEqual(beforeFinance);
    expect(await afterFirst.database.prepare(
      "SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '授予平台连接权限'"
    ).get()).toEqual({ count: 2 });
    const auditRows = await afterFirst.database.prepare(
      "SELECT target, data_json FROM audit_logs WHERE action = '授予平台连接权限' ORDER BY target"
    ).all() as Array<{ target: string; data_json: string }>;
    expect(JSON.parse(auditRows.find((row) => row.target === 'system_admin')!.data_json).addedPermissions).toEqual([
      'integration.manage',
      'integration.credentials.manage',
      'api.view',
      'api.manage',
      'api.salesAmount.field.view',
      'api.inventoryValue.field.view'
    ]);
    await afterFirst.close();

    const secondOutput = execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env });
    expect(secondOutput).toContain('already granted; no updates needed');
    const afterSecond = openStagingDatabase(databaseUrl);
    expect(await afterSecond.database.prepare(
      "SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '授予平台连接权限'"
    ).get()).toEqual({ count: 2 });
    await afterSecond.close();
  });
});
