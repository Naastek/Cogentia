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

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'backfill-outbound-line-regions.mjs');
const wrapperPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'backfill-outbound-line-regions.sh');

describe('outbound line region projection backfill', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('requires explicit post-backup confirmation and an exact reviewed count', () => {
    expect(() => accessSync(scriptPath, constants.X_OK)).not.toThrow();
    expect(() => accessSync(wrapperPath, constants.X_OK)).not.toThrow();
    const result = spawnSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://unused', EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT: '0' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_OUTBOUND_REGION_PROJECTION_BACKFILL=YES');
  });

  it('backfills only missing derived projections, audits once, and is idempotent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-outbound-regions-'));
    dirs.push(dir);
    const databaseUrl = await testDatabaseUrl(join(dir, 'outbound-regions.sqlite'));
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    await db.database.prepare(`INSERT INTO warehouses (id, name, status, data_json)
      VALUES ('WH-REGION', '地域投影测试仓', 'active', '{}')`).run();
    await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
      (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
      VALUES ('OBI-REGION', 'WH-REGION', 'region.xlsx', 'runjia_chuzhou', 'confirmed', 2, '{}', '{}')`).run();
    await db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, quantity, outbound_date, status, data_json)
      VALUES
      ('OBL-REGION-1', 'OBI-REGION', 'WH-REGION', 2, '2026-06-01', 'active', ?),
      ('OBL-REGION-2', 'OBI-REGION', 'WH-REGION', 1, '2026-06-02', 'active', ?)`)
      .run(
        JSON.stringify({ region: { provinceCode: '44', provinceName: '广东省', cityCode: '4403', cityName: '深圳市', districtCode: '440305', districtName: '南山区' } }),
        JSON.stringify({ region: { status: 'missing' } })
      );
    await db.close();

    const env = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      CONFIRM_OUTBOUND_REGION_PROJECTION_BACKFILL: 'YES',
      EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT: '2',
      ...verifiedMaintenanceBackupEnv(dir)
    };
    const staleExpectation = spawnSync(process.execPath, [scriptPath, '--apply'], {
      encoding: 'utf8',
      env: { ...env, EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT: '1' }
    });
    expect(staleExpectation.status).not.toBe(0);
    expect(staleExpectation.stderr).toContain('Expected 1 missing outbound region projections, found 2');
    const afterRejectedExpectation = openStagingDatabase(databaseUrl);
    expect(await afterRejectedExpectation.database.prepare('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_line_regions').get()).toEqual({ count: 0 });
    await afterRejectedExpectation.close();

    const dryRun = execFileSync(process.execPath, [scriptPath], {
      encoding: 'utf8',
      env: { ...env, EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT: undefined }
    });
    expect(dryRun).toContain('would backfill outbound line region projections: 2');
    const afterDryRun = openStagingDatabase(databaseUrl);
    expect(await afterDryRun.database.prepare('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_line_regions').get()).toEqual({ count: 0 });
    await afterDryRun.close();
    const output = execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env });
    expect(output).toContain('backfilled outbound line region projections: 2');

    const verified = openStagingDatabase(databaseUrl);
    expect(await verified.database.prepare(`SELECT line_id, province_code, province_name, city_code, district_code
      FROM warehouse_outbound_line_regions ORDER BY line_id`).all()).toEqual([
        { line_id: 'OBL-REGION-1', province_code: '44', province_name: '广东省', city_code: '4403', district_code: '440305' },
        { line_id: 'OBL-REGION-2', province_code: null, province_name: null, city_code: null, district_code: null }
      ]);
    expect(await verified.database.prepare("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '回填出库地域查询投影'").get()).toEqual({ count: 1 });
    await verified.close();

    const secondOutput = execFileSync(process.execPath, [scriptPath, '--apply'], {
      encoding: 'utf8',
      env: { ...env, EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT: '0' }
    });
    expect(secondOutput).toContain('all outbound line region projections already current');
    const afterSecond = openStagingDatabase(databaseUrl);
    expect(await afterSecond.database.prepare("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '回填出库地域查询投影'").get()).toEqual({ count: 1 });
    await afterSecond.close();
  });
});
