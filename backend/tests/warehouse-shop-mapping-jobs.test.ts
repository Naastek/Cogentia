import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { WorkflowError } from '../src/workflows/trialWorkflows.js';
import {
  getWarehouseShopMappingJob,
  queueWarehouseShopMappingJob,
  resumeWarehouseShopMappingJobs,
  type WarehouseShopMappingSaver
} from '../src/workflows/warehouseShopMappingJobs.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

describe('warehouse shop mapping jobs', () => {
  const databases: StagingDatabase[] = [];

  afterEach(async () => {
    await Promise.all(databases.splice(0).map((database) => database.close()));
  });

  async function database() {
    const app = await createApp({ databaseUrl: await testDatabaseUrl(`warehouse-shop-mapping-job-${randomUUID()}`) });
    const db = app.locals.stagingDatabase as StagingDatabase;
    databases.push(db);
    await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-JOB', '任务测试仓', '启用', '{}')").run();
    return db;
  }

  async function waitForStatus(db: StagingDatabase, id: string, statuses: string[]) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const job = await getWarehouseShopMappingJob(db, id);
      if (job && statuses.includes(job.status)) return job;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Mapping job ${id} did not reach ${statuses.join(' or ')}`);
  }

  it('resumes a persisted task, exposes running state, and commits result with the mapping transaction', async () => {
    const db = await database();
    const id = `WSMJ-${randomUUID()}`;
    const assignments = [{ sourceShopValue: '本地验收店铺', shopId: 'SHOP-TARGET', expectedShopId: null }];
    await queueWarehouseShopMappingJob(db, { id, warehouseId: 'WH-JOB', assignments }, '测试人员');

    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const save = vi.fn<WarehouseShopMappingSaver>(async () => {
      await gate;
      return { status: 'saved', rows: [{
        sourceShopValue: '本地验收店铺', normalizedSourceShopValue: '本地验收店铺', sourceVariants: ['本地验收店铺'],
        occurrenceCount: 1, firstSeenAt: null, lastSeenAt: null, mappingId: 'MAP-1', shopId: 'SHOP-TARGET',
        shopCode: 'TARGET', platform: '测试平台', shop: '目标店铺'
      }] };
    });

    await resumeWarehouseShopMappingJobs(db, save);
    expect((await waitForStatus(db, id, ['running'])).status).toBe('running');
    const duplicate = await queueWarehouseShopMappingJob(db, { id, warehouseId: 'WH-JOB', assignments }, '测试人员');
    expect(duplicate.status).toBe('running');
    await expect(queueWarehouseShopMappingJob(db, {
      id,
      warehouseId: 'WH-JOB',
      assignments: [{ ...assignments[0], shopId: 'SHOP-OTHER' }]
    }, '测试人员')).rejects.toMatchObject({ statusCode: 409, code: 'WAREHOUSE_SHOP_MAPPING_JOB_CONFLICT' });
    release();

    const completed = await waitForStatus(db, id, ['succeeded', 'failed']);
    expect(completed).toMatchObject({ status: 'succeeded', rows: [expect.objectContaining({ shopId: 'SHOP-TARGET' })] });
    expect(save).toHaveBeenCalledOnce();
    expect((await queueWarehouseShopMappingJob(db, { id, warehouseId: 'WH-JOB', assignments }, '测试人员')).status).toBe('succeeded');
  });

  it('persists a controlled business failure for polling clients', async () => {
    const db = await database();
    const id = `WSMJ-${randomUUID()}`;
    await queueWarehouseShopMappingJob(db, {
      id,
      warehouseId: 'WH-JOB',
      assignments: [{ sourceShopValue: '本地验收店铺', shopId: 'SHOP-TARGET', expectedShopId: null }]
    }, '测试人员');
    const save: WarehouseShopMappingSaver = async () => {
      throw new WorkflowError(409, 'WAREHOUSE_SHOP_MAPPING_STALE', '店铺匹配已被其他操作修改，请刷新后重新核对。');
    };

    await resumeWarehouseShopMappingJobs(db, save);
    const failed = await waitForStatus(db, id, ['failed']);
    expect(failed).toMatchObject({ status: 'failed', error: { statusCode: 409, code: 'WAREHOUSE_SHOP_MAPPING_STALE' } });
  });

  it('rejects a missing warehouse with the established 404 contract before inserting a task', async () => {
    const db = await database();
    const id = `WSMJ-${randomUUID()}`;
    await expect(queueWarehouseShopMappingJob(db, {
      id,
      warehouseId: 'WH-MISSING',
      assignments: [{ sourceShopValue: '本地验收店铺', shopId: 'SHOP-TARGET', expectedShopId: null }]
    }, '测试人员')).rejects.toMatchObject({ statusCode: 404, code: 'WAREHOUSE_NOT_FOUND' });
    await expect(getWarehouseShopMappingJob(db, id)).resolves.toBeUndefined();
  });
});
