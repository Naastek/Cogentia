import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase, type StagingDatabase } from '../connection.js';
import { runMigrations } from '../migrate.js';
import { seedStagingDatabase } from '../seed.js';
import { createSqliteRepositories } from './sqliteRepositories.js';

const openDatabases: StagingDatabase[] = [];

function openSeededRepositories() {
  const database = openStagingDatabase(':memory:');
  openDatabases.push(database);
  runMigrations(database);
  seedStagingDatabase(database);
  return { database, repositories: createSqliteRepositories(database) };
}

afterEach(() => {
  while (openDatabases.length > 0) {
    openDatabases.pop()?.close();
  }
});

describe('sqlite inventory repositories', () => {
  it('updates editable warehouse profile fields without changing the warehouse code', () => {
    const { repositories } = openSeededRepositories();

    const updated = repositories.inventory.updateWarehouse(
      'WH-AH-CZ',
      { name: '安徽滁州润佳', status: '停用', region: '安徽滁州', type: '三方履约仓' },
      'tester'
    );

    expect(updated).toMatchObject({
      id: 'WH-AH-CZ',
      code: 'WH-AH-CZ',
      name: '安徽滁州润佳',
      status: '停用',
      region: '安徽滁州',
      type: '三方履约仓'
    });

    const cleared = repositories.inventory.updateWarehouse('WH-AH-CZ', { name: '安徽滁州润佳', status: '启用', region: '', type: '' }, 'tester');
    expect(cleared).toMatchObject({
      id: 'WH-AH-CZ',
      region: '',
      type: ''
    });

    const renamed = repositories.inventory.updateWarehouse('WH-AH-CZ', { name: '安徽滁州润佳二号' }, 'tester');
    expect(renamed).toMatchObject({
      id: 'WH-AH-CZ',
      name: '安徽滁州润佳二号',
      region: '',
      type: ''
    });
  });

  it('matches a warehouse-code import to one clear existing warehouse name variant', () => {
    const { repositories } = openSeededRepositories();
    repositories.inventory.updateWarehouse('WH-HN-CZ', { name: '湖南郴州', status: '启用' }, 'tester');

    const preview = repositories.salesUnitWarehouseCodes.previewImport({
      rows: [{ rowNo: 2, productName: '鹰嘴豆奶*1箱', shippingCode: 'FZ-YZDN-1BOX', warehouseName: '湖南郴州景发' }]
    });

    expect(preview.counts).toMatchObject({ total: 1, create: 1, error: 0 });
    expect(preview.rows[0]).toMatchObject({
      action: 'create',
      warehouseId: 'WH-HN-CZ',
      warehouseName: '湖南郴州',
      errors: []
    });
    expect(preview.rows[0].warnings).toContain('仓库名称已按系统仓库“湖南郴州”匹配');
  });
});
