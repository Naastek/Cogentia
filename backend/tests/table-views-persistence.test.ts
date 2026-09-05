import { describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { createTableViewService } from '../src/workflows/tableViews.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const layout = { columnOrder: ['productName', 'productCode'], sorts: [{ field: 'productName', direction: 'asc' as const }] };
const productActor = { userId: 'U-PERSIST', name: '持久化测试用户', roleId: 'product_manager', permissions: ['product.view'] };

describe('named table view persistence', () => {
  it('adds built-in defaults support to the initial personal-default table without rewriting existing rows', async () => {
    const databaseUrl = await testDatabaseUrl('named-table-view-defaults-upgrade');
    const database = openStagingDatabase(databaseUrl);
    try {
      await database.query(`CREATE TABLE table_view_personal_defaults (
        user_id TEXT NOT NULL,
        table_key TEXT NOT NULL,
        view_id TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, table_key)
      )`);
      await database.query(
        `INSERT INTO table_view_personal_defaults(user_id, table_key, view_id)
         VALUES($1, 'products.main', 'legacy-personal-view')`,
        [productActor.userId]
      );

      await runMigrations(database);

      const upgraded = await database.query<{ view_id: string | null; code_view_id: string | null }>(
        `SELECT view_id, code_view_id
         FROM table_view_personal_defaults
         WHERE user_id=$1 AND table_key='products.main'`,
        [productActor.userId]
      );
      expect(upgraded.rows[0]).toEqual({ view_id: 'legacy-personal-view', code_view_id: null });

      const service = createTableViewService(database);
      await service.setPreferred('products.main', 'task.daily', productActor);
      const available = await service.available('products.main', productActor);
      expect(available.preferredViewId).toBe('task.daily');
      expect(
        (await database.query<{ view_id: string | null; code_view_id: string | null }>(
          `SELECT view_id, code_view_id
           FROM table_view_personal_defaults
           WHERE user_id=$1 AND table_key='products.main'`,
          [productActor.userId]
        )).rows[0]
      ).toEqual({ view_id: null, code_view_id: 'task.daily' });
    } finally {
      await database.close();
    }
  });

  it('migrates additively, survives a reconnect, and cascades only its preference pointer on delete', async () => {
    const databaseUrl = await testDatabaseUrl('named-table-view-persistence');
    const first = openStagingDatabase(databaseUrl);
    await runMigrations(first);
    await first.query(`INSERT INTO table_preferences(scope,user_id,table_key,value_json) VALUES('personal',$1,'products.main',$2)`, [productActor.userId, JSON.stringify(layout)]);
    const service = createTableViewService(first);
    const created = await service.create('products.main', { name: '日常处理', scope: 'personal', layout, filters: { lifecycleStage: 'active' }, isDefault: true }, productActor);
    await first.close();

    const reopened = openStagingDatabase(databaseUrl);
    const reopenedService = createTableViewService(reopened);
    const listed = await reopenedService.available('products.main', productActor);
    expect(listed.views).toHaveLength(1);
    expect(listed.views[0]).toMatchObject({ viewId: created.viewId, name: '日常处理', version: 1, filters: { lifecycleStage: 'active' } });
    expect(listed.preferredViewId).toBe(created.viewId);
    await reopenedService.remove('products.main', created.viewId, 1, productActor);
    expect((await reopened.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM table_view_personal_defaults WHERE view_id=$1', [created.viewId])).rows[0]?.count).toBe('0');
    expect((await reopened.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM table_preferences WHERE user_id=$1 AND table_key=$2', [productActor.userId, 'products.main'])).rows[0]?.count).toBe('1');
    await reopened.close();
  });
});
