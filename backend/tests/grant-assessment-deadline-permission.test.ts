import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedStagingDatabase } from '../src/db/seed.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { verifiedMaintenanceBackupEnv } from './helpers/maintenanceBackup.js';

const script = new URL('../scripts/grant-assessment-deadline-permission.mjs', import.meta.url).pathname;
describe('targeted assessment deadline permission grant', () => {
  it('requires explicit confirmation before connecting for writes', () => {
    const result = spawnSync(process.execPath, [script, '--apply'], { encoding: 'utf8', env: { ...process.env, CONFIRM_ASSESSMENT_DEADLINE_PERMISSION_GRANT: '' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_ASSESSMENT_DEADLINE_PERMISSION_GRANT=YES');
  });
  it.each([
    { name: 'explicit assessment page', pageData: { visiblePages: ['system.users', 'assessment.documents'] } },
    { name: 'legacy omitted page scope', pageData: {} },
    { name: 'unrestricted null page scope', pageData: { visiblePages: null } }
  ])('preserves the exact reviewed role with $name', async ({ pageData }) => {
    const dir = mkdtempSync(join(tmpdir(), 'hr-role-test-'));
    const databaseUrl = await testDatabaseUrl(dir);
    const db = openStagingDatabase(databaseUrl);
    try {
      await runMigrations(db);
      await seedStagingDatabase(db);
      const oldPermissions = ['system.view', 'assessment.view', 'assessment.viewAll', 'assessment.export'];
      const legacy = { id: 'human_resources', label: '人事', permissions: oldPermissions, ...pageData, status: '启用', note: 'preserve' };
      await db.query('UPDATE roles SET permissions_json=$1, data_json=$2::jsonb WHERE id=$3', [JSON.stringify(oldPermissions), JSON.stringify(legacy), legacy.id]);
      const read = async () => (await db.query('SELECT permissions_json, data_json FROM roles WHERE id=$1', [legacy.id])).rows[0];
      const before = await read();
      await seedStagingDatabase(db);
      expect(await read()).toEqual(before);
      const otherRoles = async () => (await db.query("SELECT * FROM roles WHERE id <> 'human_resources' ORDER BY id")).rows;
      const others = await otherRoles();
      const env = { ...process.env, DATABASE_URL: databaseUrl, HR_ASSESSMENT_ROLE_ID: legacy.id, CONFIRM_ASSESSMENT_DEADLINE_PERMISSION_GRANT: 'YES', ...verifiedMaintenanceBackupEnv(dir) };
      expect(execFileSync(process.execPath, [script], { env, encoding: 'utf8' })).toContain('"mode":"dry-run"');
      expect(await read()).toEqual(before);
      execFileSync(process.execPath, [script, '--apply'], { env });
      const after = await read();
      const data = typeof after.data_json === 'string' ? JSON.parse(after.data_json) : after.data_json;
      expect(JSON.parse(after.permissions_json)).toEqual([...oldPermissions, 'assessment.confirmation.manage']);
      expect(data).toEqual({ ...legacy, permissions: [...oldPermissions, 'assessment.confirmation.manage'] });
      expect(await otherRoles()).toEqual(others);
      expect(execFileSync(process.execPath, [script, '--apply'], { env, encoding: 'utf8' })).toContain('"changed":false');
      expect((await db.query("SELECT COUNT(*)::int AS n FROM audit_logs WHERE action='授予考核确认截止管理权限'")).rows[0].n).toBe(1);
      expect(spawnSync(process.execPath, [script, '--apply'], { env: { ...env, HR_ASSESSMENT_ROLE_ID: 'system_admin' } }).status).not.toBe(0);
      for (const visiblePages of [[], ['system.users'], 'invalid']) {
        const blocked = { ...legacy, visiblePages };
        await db.query('UPDATE roles SET permissions_json=$1,data_json=$2::jsonb WHERE id=$3', [JSON.stringify(oldPermissions), JSON.stringify(blocked), legacy.id]);
        const deniedBefore = await read();
        const result = spawnSync(process.execPath, [script, '--apply'], { env, encoding: 'utf8' });
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('page access');
        expect(await read()).toEqual(deniedBefore);
      }
    } finally {
      await db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
