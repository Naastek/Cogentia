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

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'grant-content-roles.mjs');
const wrapperPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'grant-content-roles.sh');

function roleRow(id: string, permissions: string[], visiblePages?: string[]) {
  return {
    id,
    permissionsJson: JSON.stringify(permissions),
    dataJson: JSON.stringify({ id, label: id, code: id.toUpperCase(), name: id, permissions, ...(visiblePages ? { visiblePages } : {}) })
  };
}

describe('grant content roles maintenance script', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('requires explicit post-backup confirmation and is executable', () => {
    expect(() => accessSync(scriptPath, constants.X_OK)).not.toThrow();
    expect(() => accessSync(wrapperPath, constants.X_OK)).not.toThrow();
    const result = spawnSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://unused' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_CONTENT_PERMISSION_GRANT=YES');
  });

  it('resolves the deploy env and executes inside the backend container', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-content-grant-wrapper-'));
    dirs.push(dir);
    const envPath = join(dir, 'deploy.env');
    const capturePath = join(dir, 'compose-args.txt');
    const dockerPath = join(dir, 'fake-docker');
    writeFileSync(envPath, 'COGENTIA_DEPLOYMENT_ID=cogentia\nCOMPOSE_PROJECT_NAME=cogentia-local\n', 'utf8');
    writeFileSync(dockerPath, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${capturePath}"\n`, 'utf8');
    chmodSync(dockerPath, 0o755);

    execFileSync('bash', [wrapperPath], {
      env: { ...process.env, COGENTIA_DEPLOY_ENV: envPath, COGENTIA_DOCKER: dockerPath }
    });
    const args = readFileSync(capturePath, 'utf8');
    expect(args).toContain('compose\n--project-name\ncogentia-local\n--env-file\n');
    expect(args).toContain('exec\n-T\nbackend\nnpm\nrun\nmaintenance:grant-content-roles');
    expect(args).not.toContain('CONFIRM_CONTENT_PERMISSION_GRANT');
  });

  it('idempotently grants only the scoped permissions and preserves other roles', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-grant-content-'));
    dirs.push(dir);
    const databaseUrl = await testDatabaseUrl(join(dir, 'content-permissions.sqlite'));
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    const insert = db.database.prepare('INSERT INTO roles (id, label, name, permissions_json, data_json) VALUES (?, ?, ?, ?, ?)');
    for (const row of [
      roleRow('ecommerce_manager', ['dashboard.view'], ['sales.sales-volume']),
      roleRow('marketing_manager', ['dashboard.view']),
      roleRow('supervisor', ['dashboard.view']),
      roleRow('system_admin', ['system.view', 'role.manage']),
      roleRow('finance', ['dashboard.view', 'profit.view'])
    ]) await insert.run(row.id, row.id, row.id, row.permissionsJson, row.dataJson);
    const beforeFinance = await db.database.prepare("SELECT permissions_json, data_json FROM roles WHERE id='finance'").get();
    await db.close();

    const env = { ...process.env, DATABASE_URL: databaseUrl, CONFIRM_CONTENT_PERMISSION_GRANT: 'YES', ...verifiedMaintenanceBackupEnv(dir) };
    expect(execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', env })).toContain('mode: dry-run');
    expect(execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env })).toContain('updated target roles: 4');

    const after = openStagingDatabase(databaseUrl);
    const readRole = await after.database.prepare("SELECT permissions_json FROM roles WHERE id='supervisor'").get<{ permissions_json: string }>();
    const manageRole = await after.database.prepare("SELECT permissions_json, data_json FROM roles WHERE id='ecommerce_manager'").get<{ permissions_json: string; data_json: string }>();
    expect(JSON.parse(readRole!.permissions_json)).toEqual(expect.arrayContaining(['content.view', 'content.metrics.field.view']));
    expect(JSON.parse(readRole!.permissions_json)).not.toContain('content.manage');
    expect(JSON.parse(manageRole!.permissions_json)).toEqual(expect.arrayContaining(['content.view', 'content.metrics.field.view', 'content.manage', 'content.sync.manage']));
    expect(JSON.parse(manageRole!.data_json).visiblePages).toEqual(expect.arrayContaining(['sales.sales-volume', 'content.content-overview', 'content.content-products', 'content.content-videos', 'content.content-imports']));
    expect(await after.database.prepare("SELECT permissions_json, data_json FROM roles WHERE id='finance'").get()).toEqual(beforeFinance);
    expect(await after.database.prepare("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action='授予内容管理预览权限'").get()).toEqual({ count: 4 });
    await after.close();

    expect(execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env })).toContain('already granted; no updates needed');
    const idempotent = openStagingDatabase(databaseUrl);
    expect(await idempotent.database.prepare("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action='授予内容管理预览权限'").get()).toEqual({ count: 4 });
    await idempotent.close();
  });
});
