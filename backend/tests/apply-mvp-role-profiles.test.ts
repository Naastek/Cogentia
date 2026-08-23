import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { verifiedMaintenanceBackupEnv } from './helpers/maintenanceBackup.js';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'apply-mvp-role-profiles.mjs');
const wrapperPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'apply-mvp-role-profiles.sh');
const targetRoleIds = ['product_manager', 'ecommerce_manager', 'sales_assistant', 'supply_chain', 'supervisor', 'system_admin'];

function roleRow(id: string, permissions: string[]) {
  return {
    id,
    label: id,
    name: id,
    permissionsJson: JSON.stringify(permissions),
    dataJson: JSON.stringify({ id, label: id, code: id.toUpperCase(), name: id, permissions, visiblePages: ['workbench.workbench'] })
  };
}

describe('MVP role profile maintenance script', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('requires explicit post-backup confirmation and is executable', () => {
    expect(() => accessSync(scriptPath, constants.X_OK)).not.toThrow();
    expect(() => accessSync(wrapperPath, constants.X_OK)).not.toThrow();
    const result = spawnSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://unused' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_MVP_ROLE_PROFILE_UPDATE=YES');
  });

  it('applies approved profiles idempotently, audits targets, and preserves non-target roles', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-mvp-role-profiles-'));
    dirs.push(dir);
    const databaseUrl = await testDatabaseUrl(join(dir, 'role-profiles.sqlite'));
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    const insert = db.database.prepare(
      'INSERT INTO roles (id, label, name, permissions_json, data_json) VALUES (?, ?, ?, ?, ?)'
    );
    for (const row of [
      roleRow('product_manager', ['dashboard.view', 'product.view', 'product.field.view', 'salesUnit.edit', 'quote.view']),
      roleRow('ecommerce_manager', ['dashboard.view', 'salesUnit.view', 'salesUnit.edit']),
      roleRow('sales_assistant', ['dashboard.view', 'sales.view']),
      roleRow('supply_chain', ['dashboard.view', 'product.view', 'inventory.view', 'inventory.manage', 'salesUnit.view', 'salesUnit.edit']),
      roleRow('supervisor', ['dashboard.view', 'system.view', 'role.manage', 'user.manage']),
      roleRow('system_admin', ['dashboard.view', 'system.view', 'role.manage', 'user.manage', 'integration.credentials.manage']),
      roleRow('finance', ['dashboard.view', 'profit.field.view'])
    ]) {
      await insert.run(row.id, row.label, row.name, row.permissionsJson, row.dataJson);
    }
    const beforeFinance = await db.database.prepare(
      "SELECT permissions_json, data_json FROM roles WHERE id = 'finance'"
    ).get();
    await db.close();

    const env = { ...process.env, DATABASE_URL: databaseUrl, CONFIRM_MVP_ROLE_PROFILE_UPDATE: 'YES', ...verifiedMaintenanceBackupEnv(dir) };
    const dryRunOutput = execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', env });
    expect(dryRunOutput).toContain('mode: dry-run');
    expect(dryRunOutput).toContain('target roles requiring update: 6');
    const afterDryRun = openStagingDatabase(databaseUrl);
    expect(await afterDryRun.database.prepare("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '应用首期业务权限矩阵'").get()).toEqual({ count: 0 });
    await afterDryRun.close();
    const firstOutput = execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env });
    expect(firstOutput).toContain('updated target roles: 6');

    const afterFirst = openStagingDatabase(databaseUrl);
    const supply = await afterFirst.database.prepare(
      "SELECT permissions_json, data_json FROM roles WHERE id = 'supply_chain'"
    ).get() as { permissions_json: string; data_json: string };
    expect(JSON.parse(supply.permissions_json)).toEqual(expect.arrayContaining([
      'product.view',
      'cost.field.view',
      'inventory.view',
      'inventory.manage',
      'salesUnit.view',
      'outbound.view'
    ]));
    expect(JSON.parse(supply.permissions_json)).not.toEqual(expect.arrayContaining([
      'salesUnit.edit',
      'cost.edit',
      'price.field.view'
    ]));
    expect(JSON.parse(supply.data_json)).toMatchObject({
      permissions: JSON.parse(supply.permissions_json),
      visiblePages: null,
      accessProfile: { productBase: 'read', productCost: 'read', goods: 'read', inventory: 'manage' }
    });

    const productManager = await afterFirst.database.prepare(
      "SELECT permissions_json FROM roles WHERE id = 'product_manager'"
    ).get() as { permissions_json: string };
    expect(JSON.parse(productManager.permissions_json)).toEqual(expect.arrayContaining([
      'product.create',
      'product.edit',
      'cost.field.view',
      'cost.edit',
      'price.field.view',
      'price.edit',
      'salesUnit.view',
      'sales.view',
      'outbound.view',
      'quote.view'
    ]));
    expect(JSON.parse(productManager.permissions_json)).not.toContain('salesUnit.edit');

    const assistant = await afterFirst.database.prepare(
      "SELECT permissions_json FROM roles WHERE id = 'sales_assistant'"
    ).get() as { permissions_json: string };
    expect(JSON.parse(assistant.permissions_json)).toEqual(expect.arrayContaining([
      'sales.view',
      'salesUnit.view',
      'outbound.view',
      'outbound.import'
    ]));
    expect(await afterFirst.database.prepare(
      "SELECT permissions_json, data_json FROM roles WHERE id = 'finance'"
    ).get()).toEqual(beforeFinance);
    expect(await afterFirst.database.prepare(
      "SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '应用首期业务权限矩阵'"
    ).get()).toEqual({ count: targetRoleIds.length });
    await afterFirst.close();

    const secondOutput = execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env });
    expect(secondOutput).toContain('all target roles already current');
    const afterSecond = openStagingDatabase(databaseUrl);
    expect(await afterSecond.database.prepare(
      "SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '应用首期业务权限矩阵'"
    ).get()).toEqual({ count: targetRoleIds.length });
    await afterSecond.close();
  });
});
