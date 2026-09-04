import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { verifiedMaintenanceBackupEnv } from './helpers/maintenanceBackup.js';

const script = resolve('scripts/grant-reconciliation-roles.mjs');
describe('guarded reconciliation role compatibility', () => {
  it('requires explicit confirmation before connecting in apply mode', () => {
    const result = spawnSync(process.execPath, [script, '--apply'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://unused' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_RECONCILIATION_ROLE_UPDATE=YES');
  });
  it('is dry-run by default, grants the assistant fully, and preserves unrelated or hidden roles', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-reconciliation-roles-'));
    const databaseUrl = await testDatabaseUrl(dir);
    const db = openStagingDatabase(databaseUrl);
    try {
      await runMigrations(db);
      for (const [id, permissions, visiblePages] of [
        ['system_admin', ['system.view'], null],
        ['sales_assistant', ['outbound.view'], ['sales.sales-volume']],
        ['legacy_reader', ['outbound.view', 'quote.view', 'quote.field.view'], null],
        ['legacy_outbound_only', ['outbound.view'], null],
        ['legacy_source_reader', ['sales.view'], ['sales.sales-reconciliation']],
        ['hidden_reader', ['outbound.view'], ['sales.sales-volume']],
        ['restricted_amount_reader', ['outbound.view', 'quote.view', 'quote.field.view'], ['sales.sales-reconciliation']],
        ['unrelated', ['product.view'], null]
      ] as const) {
        await db.database.prepare('INSERT INTO roles (id, label, name, permissions_json, data_json) VALUES (?, ?, ?, ?, ?)')
          .run(id, id, id, JSON.stringify(permissions), JSON.stringify({ permissions, visiblePages }));
      }
      const env = { ...process.env, DATABASE_URL: databaseUrl, CONFIRM_RECONCILIATION_ROLE_UPDATE: 'YES', ...verifiedMaintenanceBackupEnv(dir) };
      expect(execFileSync(process.execPath, [script], { encoding: 'utf8', env })).toContain('mode: dry-run');
      expect(await db.database.prepare('SELECT count(*) AS count FROM audit_logs').get()).toEqual({ count: 0 });
      execFileSync(process.execPath, [script, '--apply'], { encoding: 'utf8', env });
      const rolePermissions = async (id: string) => JSON.parse((await db.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get<{ permissions_json: string }>(id))!.permissions_json);
      expect(await rolePermissions('sales_assistant')).toEqual(expect.arrayContaining(['outbound.view', 'reconciliation.view', 'reconciliation.amount.field.view', 'reconciliation.edit', 'reconciliation.settings.manage', 'reconciliation.export']));
      expect(await rolePermissions('legacy_reader')).toContain('reconciliation.amount.field.view');
      expect(await rolePermissions('legacy_reader')).not.toContain('reconciliation.edit');
      expect(await rolePermissions('legacy_reader')).not.toContain('reconciliation.source.field.view');
      // Before migration, outbound.view with unrestricted pages already admitted the old reconciliation route.
      expect(await rolePermissions('legacy_outbound_only')).toEqual(['outbound.view', 'reconciliation.view']);
      expect(await rolePermissions('legacy_source_reader')).toEqual(['reconciliation.source.field.view', 'reconciliation.view', 'sales.view']);
      expect(await rolePermissions('sales_assistant')).toContain('reconciliation.source.field.view');
      expect(await rolePermissions('hidden_reader')).toEqual(['outbound.view']);
      expect(await rolePermissions('restricted_amount_reader')).toContain('reconciliation.view');
      expect(await rolePermissions('restricted_amount_reader')).not.toContain('reconciliation.amount.field.view');
      expect(await rolePermissions('unrelated')).toEqual(['product.view']);
      expect(execFileSync(process.execPath, [script, '--apply'], { encoding: 'utf8', env })).toContain('all target roles already current');
      expect(await db.database.prepare('SELECT count(*) AS count FROM audit_logs').get()).toEqual({ count: 6 });
    } finally { await db.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});
