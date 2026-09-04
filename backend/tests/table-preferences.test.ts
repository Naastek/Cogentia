import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase, type StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPostgresRepositories } from '../src/db/repositories/postgresRepositories.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

describe('table layout persistence', () => {
  const databases: StagingDatabase[] = [];
  afterEach(async () => {
    await Promise.all(databases.splice(0).map((database) => database.close()));
  });

  async function preferences() {
    const database = openStagingDatabase(await testDatabaseUrl());
    databases.push(database);
    await runMigrations(database);
    return createPostgresRepositories(database).tablePreferences;
  }

  const layout = {
    columnOrder: ['orderNo', 'remarkLabel', 'reconciledAmountCents'],
    columnWidths: { orderNo: 180 },
    hiddenColumnKeys: [],
    frozenColumns: [
      { key: 'remarkLabel', side: 'right' },
      { key: 'reconciledAmountCents', side: 'right' }
    ],
    pinnedColumns: ['orderNo'],
    sorts: []
  };

  it('round-trips independent pinned and frozen positions while preserving personal overrides of the shared default', async () => {
    const repository = await preferences();
    const key = 'sales-ops.monthly-outbound-reconciliation';
    await repository.savePersonal('local-assistant', key, { ...layout, frozenColumns: [], pinnedColumns: [] });
    await repository.savePersonal('local-admin', key, { ...layout, frozenColumns: [], pinnedColumns: [] });
    await repository.saveSystem(key, layout, 'local-admin');
    expect(await repository.resolve('local-admin', key)).toEqual({ tableKey: key, source: 'system', value: layout });
    expect((await repository.resolve('local-assistant', key)).value?.frozenColumns).toEqual([]);
    expect((await repository.resolve('local-assistant', key)).value?.pinnedColumns).toEqual([]);
    await repository.deletePersonal('local-assistant', key);
    expect((await repository.resolve('local-assistant', key)).value).toEqual(layout);
    const legacy = { columnOrder: ['orderNo'], sorts: [] };
    await repository.saveSystem('legacy-table', legacy);
    expect((await repository.resolve('local-admin', 'legacy-table')).value).toEqual(legacy);
  });

  it('rejects invalid or contradictory frozen and pinned positions without replacing the existing layout', async () => {
    const repository = await preferences();
    await repository.saveSystem('guarded-table', layout);
    for (const frozenColumns of [
      [{ key: 'orderNo', side: 'top' }],
      [{ key: 'orderNo', side: 'left' }, { key: 'orderNo', side: 'right' }],
      [{ key: '../invalid', side: 'left' }],
      [{ key: 'not-in-layout', side: 'left' }],
      'left', null
    ]) {
      await expect(repository.saveSystem('guarded-table', { ...layout, frozenColumns })).rejects.toThrow('INVALID_TABLE_PREFERENCE');
    }
    for (const pinnedColumns of [
      ['action'],
      ['orderNo', 'orderNo'],
      ['../invalid'],
      ['not-in-layout'],
      [null],
      'orderNo',
      Array.from({ length: 1025 }, (_, index) => `column-${index}`)
    ]) {
      await expect(repository.saveSystem('guarded-table', { ...layout, pinnedColumns })).rejects.toThrow('INVALID_TABLE_PREFERENCE');
    }
    await expect(repository.saveSystem('guarded-table', {
      ...layout,
      frozenColumns: [{ key: 'orderNo', side: 'left' }]
    })).rejects.toThrow('INVALID_TABLE_PREFERENCE');
    expect((await repository.resolve('local-admin', 'guarded-table')).value).toEqual(layout);
  });

  it('saves wide imported-source layouts beyond 200 columns while keeping a bounded payload', async () => {
    const repository = await preferences();
    const columnOrder = Array.from({ length: 240 }, (_, index) => `sourceValue-${index}`);
    const wideLayout = { columnOrder, columnWidths: Object.fromEntries(columnOrder.map((key) => [key, 160])),
      hiddenColumnKeys: columnOrder.slice(20), frozenColumns: [{ key: columnOrder[0], side: 'left' }], sorts: [] };
    await repository.saveSystem('wide-import-table', wideLayout);
    expect((await repository.resolve('local-admin', 'wide-import-table')).value).toEqual(wideLayout);
    await expect(repository.saveSystem('wide-import-table', {
      ...wideLayout, columnOrder: Array.from({ length: 1025 }, (_, index) => `sourceValue-${index}`)
    })).rejects.toThrow('INVALID_TABLE_PREFERENCE');
    expect((await repository.resolve('local-admin', 'wide-import-table')).value).toEqual(wideLayout);
  });
});
