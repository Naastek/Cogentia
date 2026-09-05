import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { listGoodsCorrectionTasks } from '../src/workflows/masterDataCorrections.js';
import { getWorkbenchTasks, type WorkbenchTaskActor } from '../src/workflows/workbenchTasks.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const goodsEditor: WorkbenchTaskActor = {
  id: 'U-GOODS',
  roleId: 'ecommerce_manager',
  permissions: ['salesUnit.edit'],
  visiblePages: ['goods.sales-units']
};

describe('workbench goods correction count', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('matches the canonical goods correction queue across formal and optional goods', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-workbench-goods-count-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'goods.sqlite')) });
    apps.push(app);
    const database = app.locals.stagingDatabase as StagingDatabase;
    const optional = database.database.prepare('INSERT INTO sales_units_optional(id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)');
    const formal = database.database.prepare('INSERT INTO sales_units(id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)');

    await database.database.prepare("INSERT INTO products(product_id, product_code, product_name, status, data_json) VALUES ('P-GOODS', 'P-GOODS', '货品校正测试产品', 'active', '{}')").run();

    await optional.run('OPT-DEFAULT', '', 'OPT-DEFAULT', 'active', '{}');
    await optional.run('OPT-CONFIRMED', '', 'OPT-CONFIRMED', 'active', JSON.stringify({ codeReviewStatus: 'confirmed' }));
    await optional.run('OPT-ARCHIVED', '', 'OPT-ARCHIVED', 'archived', '{}');
    await formal.run('FORM-PENDING', 'P-GOODS', 'FORM-PENDING', '启用', JSON.stringify({ codeReviewStatus: 'pending' }));
    await formal.run('FORM-DEFAULT', 'P-GOODS', 'FORM-DEFAULT', '启用', '{}');
    await formal.run('FORM-ARCHIVED', 'P-GOODS', 'FORM-ARCHIVED', '已归档', JSON.stringify({ codeReviewStatus: 'pending' }));

    const canonical = await listGoodsCorrectionTasks(database);
    const result = await getWorkbenchTasks(database, goodsEditor);
    const workbenchTask = result.tasks.find((task) => task.kind === 'goods_correction_pending');

    expect(canonical.map((task) => task.goodsId).sort()).toEqual(['FORM-PENDING', 'OPT-DEFAULT']);
    expect(workbenchTask).toMatchObject({ count: canonical.length, status: 'available', unit: 'goods', scope: { dateBasis: 'goods_correction_status' } });
  });
});
