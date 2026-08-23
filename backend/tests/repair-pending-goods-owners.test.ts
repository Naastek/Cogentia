import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { verifiedMaintenanceBackupEnv } from './helpers/maintenanceBackup.js';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'repair-pending-goods-owners.mjs');
const wrapperPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'repair-pending-goods-owners.sh');

function pendingGoodsData(id: string, code: string, owner = '待电商负责人校正') {
  return JSON.stringify({
    salesUnitId: id,
    salesUnitCode: code,
    name: code,
    owner,
    status: '停用',
    listingStatus: '停用',
    components: [],
    componentsSummary: '',
    codeReviewStatus: 'pending',
    codeReviewLabel: '待校正货品编号与组成产品'
  });
}

describe('pending goods owner repair script', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('requires explicit post-backup confirmation and is executable', () => {
    expect(() => accessSync(scriptPath, constants.X_OK)).not.toThrow();
    expect(() => accessSync(wrapperPath, constants.X_OK)).not.toThrow();
    const result = spawnSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: 'postgresql://unused', PENDING_GOODS_OWNER_REPAIR_CODES: 'X', EXPECTED_PENDING_GOODS_OWNER_REPAIR_COUNT: '1', PENDING_GOODS_OWNER_ID: 'U' } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('CONFIRM_PENDING_GOODS_OWNER_REPAIR=YES');
  });

  it('repairs only the explicit pending set and is idempotent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-repair-pending-goods-owners-'));
    dirs.push(dir);
    const databaseUrl = await testDatabaseUrl(join(dir, 'repair-pending-goods-owners.sqlite'));
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    await seedDefaultTestUsers(db);
    await db.database.prepare(
      `INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
       VALUES
       ('SU-PENDING-1', '', 'PENDING-1', '停用', ?),
       ('SU-PENDING-2', '', 'PENDING-2', '停用', ?),
       ('SU-UNRELATED', '', 'UNRELATED', '停用', ?)`
    ).run(
      pendingGoodsData('SU-PENDING-1', 'PENDING-1'),
      pendingGoodsData('SU-PENDING-2', 'PENDING-2'),
      pendingGoodsData('SU-UNRELATED', 'UNRELATED')
    );
    await db.close();

    const env = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      CONFIRM_PENDING_GOODS_OWNER_REPAIR: 'YES',
      PENDING_GOODS_OWNER_REPAIR_CODES: 'PENDING-1,PENDING-2',
      EXPECTED_PENDING_GOODS_OWNER_REPAIR_COUNT: '2',
      PENDING_GOODS_OWNER_ID: 'U-ECM-01',
      ...verifiedMaintenanceBackupEnv(dir)
    };
    const dryRunOutput = execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', env });
    expect(dryRunOutput).toContain('mode: dry-run');
    expect(dryRunOutput).toContain('pending-goods owners requiring update: 2');
    const afterDryRun = openStagingDatabase(databaseUrl);
    expect(await afterDryRun.database.prepare("SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '修正待校正货品维护负责人'").get()).toEqual({ count: 0 });
    await afterDryRun.close();
    const firstOutput = execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env });
    expect(firstOutput).toContain('validated pending goods: 2');
    expect(firstOutput).toContain('updated pending-goods owners: 2');
    expect(firstOutput).toContain('assigned owner: U-ECM-01 / 陈君权');

    const repaired = openStagingDatabase(databaseUrl);
    const repairedRows = await repaired.database.prepare(
      "SELECT sales_unit_code, data_json ->> 'owner' AS owner FROM sales_units_optional ORDER BY sales_unit_code"
    ).all();
    expect(repairedRows).toEqual([
      { sales_unit_code: 'PENDING-1', owner: 'U-ECM-01 / 陈君权' },
      { sales_unit_code: 'PENDING-2', owner: 'U-ECM-01 / 陈君权' },
      { sales_unit_code: 'UNRELATED', owner: '待电商负责人校正' }
    ]);
    expect(await repaired.database.prepare(
      "SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '修正待校正货品维护负责人'"
    ).get()).toEqual({ count: 2 });
    await repaired.close();

    const secondOutput = execFileSync(process.execPath, [scriptPath, '--apply'], { encoding: 'utf8', env });
    expect(secondOutput).toContain('validated pending goods: 2');
    expect(secondOutput).toContain('updated pending-goods owners: 0');
    const afterSecond = openStagingDatabase(databaseUrl);
    expect(await afterSecond.database.prepare(
      "SELECT COUNT(*)::integer AS count FROM audit_logs WHERE action = '修正待校正货品维护负责人'"
    ).get()).toEqual({ count: 2 });
    await afterSecond.close();
  });
});
