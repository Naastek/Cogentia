import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { listContentVideos } from '../src/workflows/contentManagement.js';
import { getWorkbenchTasks, type WorkbenchTaskActor } from '../src/workflows/workbenchTasks.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const contentActor: WorkbenchTaskActor = {
  id: 'U-CONTENT',
  roleId: 'content',
  permissions: ['content.view'],
  visiblePages: ['content.content-videos']
};

describe('content workbench task counts', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const directories: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  });

  async function setup() {
    const directory = mkdtempSync(join(tmpdir(), 'cogentia-workbench-content-'));
    directories.push(directory);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(directory, 'workbench-content.sqlite')) });
    apps.push(app);
    return app.locals.stagingDatabase as StagingDatabase;
  }

  async function seedVideos(database: StagingDatabase) {
    const run = (sql: string, ...values: unknown[]) => database.database.prepare(sql).run(...values);
    await run("INSERT INTO content_accounts(id, platform, account_name, status, data_json) VALUES ('ACCOUNT-1', 'douyin', '内容测试账号', 'active', '{}')");
    await run(`INSERT INTO content_videos(id, title, account_id, ownership_type, promotion_status, review_status, published_at, source_primary, status, data_json)
      VALUES ('VIDEO-UNMATCHED', '未关联视频', 'ACCOUNT-1', 'self_operated', 'organic', 'pending', '2026-09-01T00:00:00Z', 'manual', 'active', '{}'),
        ('VIDEO-PENDING', '待确认视频', 'ACCOUNT-1', 'self_operated', 'organic', 'pending', '2026-09-02T00:00:00Z', 'manual', 'active', '{}'),
        ('VIDEO-CONFIRMED', '已确认视频', 'ACCOUNT-1', 'self_operated', 'organic', 'pending', '2026-09-03T00:00:00Z', 'manual', 'active', '{}'),
        ('VIDEO-ARCHIVED', '归档视频', 'ACCOUNT-1', 'self_operated', 'organic', 'pending', '2026-09-04T00:00:00Z', 'manual', 'archived', '{}')`);
    await run(`INSERT INTO content_video_external_identities(id, video_id, source_key, external_video_id, verified_at)
      VALUES ('IDENTITY-PENDING', 'VIDEO-PENDING', 'manual', 'pending-video', NULL),
        ('IDENTITY-CONFIRMED', 'VIDEO-CONFIRMED', 'manual', 'confirmed-video', '2026-09-03T01:00:00Z')`);
  }

  it('uses the exact content-video identity filter total behind each actionable deep link', async () => {
    const database = await setup();
    await seedVideos(database);

    const result = await getWorkbenchTasks(database, contentActor);
    const unmatchedTarget = await listContentVideos(database, { identityStatus: 'unmatched', page: 1, pageSize: 1 }, { canViewMetrics: false });
    const pendingTarget = await listContentVideos(database, { identityStatus: 'pending', page: 1, pageSize: 1 }, { canViewMetrics: false });
    const unmatched = result.tasks.find((task) => task.kind === 'content_identity_unmatched');
    const pending = result.tasks.find((task) => task.kind === 'content_identity_pending');

    expect(unmatched).toMatchObject({
      count: 1,
      unit: 'videos',
      scope: { filters: { identityStatus: 'unmatched' } },
      deepLink: '/content/videos?identityStatus=unmatched'
    });
    expect(pending).toMatchObject({
      count: 1,
      unit: 'videos',
      scope: { filters: { identityStatus: 'pending' } },
      deepLink: '/content/videos?identityStatus=pending'
    });
    expect(unmatched?.count).toBe(unmatchedTarget.total);
    expect(pending?.count).toBe(pendingTarget.total);
  });
});
