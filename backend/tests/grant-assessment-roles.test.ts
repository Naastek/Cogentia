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

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'grant-assessment-roles.mjs');
const wrapperPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'grant-assessment-roles.sh');

function roleRow(id: string, label: string, permissions: string[], visiblePages?: string[]) {
  return {
    id,
    label,
    permissionsJson: JSON.stringify(permissions),
    dataJson: JSON.stringify({ id, label, code: id.toUpperCase(), name: label, permissions, ...(visiblePages ? { visiblePages } : {}) })
  };
}

describe('grant assessment roles maintenance script', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('requires explicit post-backup confirmation and is executable', () => {
    expect(() => accessSync(scriptPath, constants.X_OK)).not.toThrow();
    expect(() => accessSync(wrapperPath, constants.X_OK)).not.toThrow();
    const result = spawnSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://unused' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_ASSESSMENT_PERMISSION_GRANT=YES');
  });

  it('resolves the deploy env and executes inside the backend container', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-assessment-grant-wrapper-'));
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
    expect(args).toContain('exec\n-T\nbackend\nnpm\nrun\nmaintenance:grant-assessment-roles');
    expect(args).not.toContain('CONFIRM_ASSESSMENT_PERMISSION_GRANT');
  });

  it('grants every existing role its own bound history, while HR and administrators receive all-person access', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-grant-assessment-'));
    dirs.push(dir);
    const databaseUrl = await testDatabaseUrl(join(dir, 'assessment-permissions.sqlite'));
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    const insert = db.database.prepare('INSERT INTO roles (id, label, name, permissions_json, data_json) VALUES (?, ?, ?, ?, ?)');
    for (const row of [
      roleRow('sales', '销售', ['sales.view'], ['sales.sales-volume']),
      roleRow('human_resources', '人力资源', ['system.view'], ['system.users']),
      roleRow('custom_hr', 'HR', ['dashboard.view']),
      roleRow('system_admin', '系统管理员', ['system.view', 'role.manage']),
      roleRow('integration_only', '集成只读', ['integration.view'])
    ]) await insert.run(row.id, row.label, row.label, row.permissionsJson, row.dataJson);
    await db.close();

    const env = { ...process.env, DATABASE_URL: databaseUrl, CONFIRM_ASSESSMENT_PERMISSION_GRANT: 'YES', ...verifiedMaintenanceBackupEnv(dir) };
    expect(execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', env })).toContain('target roles requiring update: 5');
    expect(execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env })).toContain('updated target roles: 5');

    const after = openStagingDatabase(databaseUrl);
    const readRole = async (id: string) => after.database.prepare('SELECT permissions_json, data_json FROM roles WHERE id=$1').get<{ permissions_json: string; data_json: string }>(id);
    const sales = await readRole('sales');
    const humanResources = await readRole('human_resources');
    const customHr = await readRole('custom_hr');
    const administrator = await readRole('system_admin');
    const integrationOnly = await readRole('integration_only');
    expect(JSON.parse(sales!.permissions_json)).toEqual(expect.arrayContaining(['assessment.view']));
    expect(JSON.parse(sales!.permissions_json)).not.toContain('assessment.viewAll');
    expect(JSON.parse(sales!.data_json).visiblePages).toEqual(expect.arrayContaining(['sales.sales-volume', 'assessment.documents']));
    for (const row of [humanResources, customHr]) {
      expect(JSON.parse(row!.permissions_json)).toEqual(expect.arrayContaining(['assessment.view', 'assessment.viewAll']));
    }
    expect(JSON.parse(humanResources!.data_json).visiblePages).toContain('assessment.documents');
    expect(JSON.parse(customHr!.data_json).visiblePages).toBeUndefined();
    expect(JSON.parse(administrator!.permissions_json)).toEqual(expect.arrayContaining(['assessment.view', 'assessment.viewAll', 'assessment.manage', 'assessment.export', 'integration.view', 'integration.manage', 'integration.credentials.manage']));
    expect(JSON.parse(administrator!.data_json).visiblePages).toBeUndefined();
    expect(JSON.parse(integrationOnly!.permissions_json)).toEqual(expect.arrayContaining(['integration.view', 'assessment.view']));
    expect(JSON.parse(integrationOnly!.permissions_json)).not.toContain('assessment.viewAll');
    expect(await after.database.prepare("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action='应用考核文档查看权限'").get()).toEqual({ count: 5 });
    await after.close();

    expect(execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env })).toContain('already granted; no updates needed');
  });
});
