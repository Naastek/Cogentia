import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { verifiedMaintenanceBackupEnv } from './helpers/maintenanceBackup.js';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'apply-sales-attribution-roles.mjs');

describe('sales attribution role maintenance', () => {
  it('requires explicit backup confirmation', () => {
    const result = spawnSync(process.execPath, [script, '--apply'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://unused' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_SALES_ATTRIBUTION_ROLE_UPDATE=YES');
  });

  it('updates only the approved permission delta and is idempotent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sales-attribution-roles-'));
    const databaseUrl = await testDatabaseUrl(join(dir, 'db.sqlite'));
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    for (const role of [
      { id: 'sales_assistant', permissions: ['outbound.view'] },
      { id: 'system_admin', permissions: ['system.view'] },
      { id: 'finance', permissions: ['monthClose.view', 'monthClose.lock', 'profit.view'] },
      { id: 'sales', permissions: ['sales.view'] }
    ]) {
      await db.database.prepare('INSERT INTO roles (id, label, name, permissions_json, data_json) VALUES (?, ?, ?, ?, ?)')
        .run(role.id, role.id, role.id, JSON.stringify(role.permissions), JSON.stringify({ id: role.id, permissions: role.permissions, ...(role.id === 'sales_assistant' ? { visiblePages: ['sales.sales-volume'] } : {}) }));
    }
    await db.close();
    const parsedDatabaseUrl = new URL(databaseUrl);
    const discreteEnv = {
      ...process.env,
      DATABASE_URL: '',
      PGHOST: parsedDatabaseUrl.hostname,
      PGPORT: parsedDatabaseUrl.port || '5432',
      PGUSER: decodeURIComponent(parsedDatabaseUrl.username),
      PGPASSWORD: decodeURIComponent(parsedDatabaseUrl.password),
      PGDATABASE: decodeURIComponent(parsedDatabaseUrl.pathname.slice(1)),
      CONFIRM_SALES_ATTRIBUTION_ROLE_UPDATE: 'YES',
      ...verifiedMaintenanceBackupEnv(dir)
    };
    expect(execFileSync(process.execPath, [script], { encoding: 'utf8', env: discreteEnv })).toContain('mode: dry-run');
    expect(execFileSync(process.execPath, [script, '--apply'], { encoding: 'utf8', env: discreteEnv })).toContain('updated target roles: 4');
    const env = { ...process.env, DATABASE_URL: databaseUrl, CONFIRM_SALES_ATTRIBUTION_ROLE_UPDATE: 'YES', VERIFIED_POSTGRES_BACKUP: discreteEnv.VERIFIED_POSTGRES_BACKUP, PG_RESTORE_BIN: discreteEnv.PG_RESTORE_BIN };
    expect(execFileSync(process.execPath, [script, '--apply'], { encoding: 'utf8', env })).toContain('all target roles already current');
    const after = openStagingDatabase(databaseUrl);
    const assistant = await after.database.prepare("SELECT permissions_json FROM roles WHERE id = 'sales_assistant'").get<{ permissions_json: string }>();
    const assistantData = await after.database.prepare("SELECT data_json FROM roles WHERE id = 'sales_assistant'").get<{ data_json: string }>();
    const finance = await after.database.prepare("SELECT permissions_json FROM roles WHERE id = 'finance'").get<{ permissions_json: string }>();
    expect(JSON.parse(assistant!.permissions_json)).toEqual(expect.arrayContaining(['outbound.view', 'sales.attribution.manage', 'monthClose.lock']));
    expect(JSON.parse(assistantData!.data_json).visiblePages).toEqual(expect.arrayContaining(['sales.sales-volume', 'sales.sales-attribution', 'month-close.month-close']));
    expect(JSON.parse(finance!.permissions_json)).toEqual(expect.arrayContaining(['profit.view', 'sales.attribution.view']));
    expect(JSON.parse(finance!.permissions_json)).not.toContain('monthClose.lock');
    expect(await after.database.prepare("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '应用销售归属与月结权限'").get()).toEqual({ count: 4 });
    await after.close();
  });
});
