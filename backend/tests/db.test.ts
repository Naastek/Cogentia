import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { createSqliteRepositories } from '../src/db/repositories/sqliteRepositories.js';
import { seedStagingDatabase } from '../src/db/seed.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

const requiredTables = [
  'users',
  'roles',
  'permissions',
  'products',
  'product_relations',
  'product_cost_versions',
  'product_price_versions',
  'sales_units',
  'sales_units_optional',
  'sales_unit_components',
  'warehouses',
  'inventory_snapshots',
  'channel_quotes',
  'product_catalog_options',
  'quote_history',
  'influencer_commissions',
  'profit_expense_ledger',
  'month_close_snapshots',
  'performance_attributions',
  'api_keys',
  'audit_logs',
  'table_preferences'
];

describe('SQLite staging persistence', () => {
  const dirs: string[] = [];
  const envSnapshot: Record<string, string | undefined> = {};

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
    for (const [key, value] of Object.entries(envSnapshot)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
      delete envSnapshot[key];
    }
  });

  function setEnv(key: string, value: string | undefined) {
    if (!(key in envSnapshot)) {
      envSnapshot[key] = process.env[key];
    }
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  it('migrates required staging tables and only seeds foundational roles and permissions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-'));
    dirs.push(dir);
    const dbPath = join(dir, 'staging.sqlite');

    const first = openStagingDatabase(dbPath);
    runMigrations(first);
    seedStagingDatabase(first);

    const tableRows = first.database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as Array<{ name: string }>;
    expect(tableRows.map((row) => row.name)).toEqual(expect.arrayContaining(requiredTables));

    const firstRepos = createSqliteRepositories(first);
    expect(firstRepos.products.listProducts()).toEqual([]);
    expect(firstRepos.channelQuotes.listQuotes()).toEqual([]);
    expect(firstRepos.productCatalog.listOptions()).toMatchObject({
      brands: [],
      categories: [],
      specifications: [],
      lifecycleStages: []
    });
    expect(firstRepos.profit.getSummary()).toEqual({});
    expect(firstRepos.users.listRoles().some((role) => role.id === 'finance')).toBe(true);
    expect(firstRepos.users.listRoles().some((role) => role.id === 'retail_director' || role.label === '零售总监')).toBe(false);
    expect(firstRepos.users.listRoles().some((role) => role.id === 'executive_viewer' || role.label === '高层查看者')).toBe(false);
    expect(firstRepos.users.listRoles().some((role) => role.id === 'supervisor' && role.label === '主管')).toBe(true);
    expect(firstRepos.users.listUsers()).toEqual([]);
    expect((first.database.prepare('SELECT COUNT(*) AS count FROM platform_shops').get() as { count: number }).count).toBe(0);
    expect((first.database.prepare('SELECT COUNT(*) AS count FROM product_catalog_options').get() as { count: number }).count).toBe(0);
    first.close();

    expect(existsSync(dbPath)).toBe(true);

    const reopened = openStagingDatabase(dbPath);
    const reopenedRepos = createSqliteRepositories(reopened);

    expect(reopenedRepos.products.listProducts()).toEqual([]);
    expect(reopenedRepos.users.listUsers()).toEqual([]);
    expect(reopenedRepos.profit.getSummary()).toEqual({});
    reopened.close();
  });

  it('refuses to open the repository staging database from tests', () => {
    const repositoryStagingPath = resolve(__dirname, '..', 'data', 'staging.sqlite');

    expect(() => openStagingDatabase(repositoryStagingPath)).toThrow(/Refusing to open non-temporary SQLite database during tests/);
  });

  it('resolves isolated table preferences with personal-over-system precedence and restore-by-delete', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-table-preferences-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));
    runMigrations(db);
    const repos = createSqliteRepositories(db);
    const systemValue = {
      columnOrder: ['productCode', 'productName', 'createdAt', 'action'],
      sorts: [{ field: 'createdAt', direction: 'asc' as const }]
    };
    const personalValue = {
      columnOrder: ['productName', 'productCode', 'createdAt', 'action'],
      sorts: [
        { field: 'productName', direction: 'asc' as const },
        { field: 'createdAt', direction: 'desc' as const }
      ]
    };

    expect(repos.tablePreferences.resolve('U-PM-01', 'products.main')).toEqual({
      tableKey: 'products.main',
      source: 'code',
      value: null
    });

    repos.tablePreferences.saveSystem('products.main', systemValue);
    expect(repos.tablePreferences.resolve('U-PM-01', 'products.main')).toEqual({
      tableKey: 'products.main',
      source: 'system',
      value: systemValue
    });

    repos.tablePreferences.savePersonal('U-PM-01', 'products.main', personalValue);
    expect(repos.tablePreferences.resolve('U-PM-01', 'products.main')).toEqual({
      tableKey: 'products.main',
      source: 'personal',
      value: personalValue
    });
    expect(repos.tablePreferences.resolve('U-SCM-01', 'products.main')).toEqual({
      tableKey: 'products.main',
      source: 'system',
      value: systemValue
    });

    const nextSystemValue = { ...systemValue, sorts: [{ field: 'createdAt', direction: 'desc' as const }] };
    repos.tablePreferences.saveSystem('products.main', nextSystemValue);
    expect(repos.tablePreferences.resolve('U-PM-01', 'products.main').value).toEqual(personalValue);
    expect(repos.tablePreferences.deletePersonal('U-PM-01', 'products.main')).toBe(true);
    expect(repos.tablePreferences.resolve('U-PM-01', 'products.main')).toEqual({
      tableKey: 'products.main',
      source: 'system',
      value: nextSystemValue
    });

    db.close();
  });

  it('projects canonical UTC creation times from relational list columns', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-created-at-projection-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));
    runMigrations(db);
    seedDefaultTestUsers(db);
    const staleCreatedAt = '1999-01-01T00:00:00.000Z';
    const relationalCreatedAt = '2026-07-10 17:08:09';
    const expectedCreatedAt = '2026-07-10T17:08:09.000Z';
    const product = {
      productId: 'P-CREATED-AT',
      productCode: 'CREATED-AT-001',
      productName: '添加时间产品',
      brandName: '测试品牌',
      category: '测试品类',
      specification: '标准规格',
      status: '启用',
      createdAt: staleCreatedAt
    };
    const formalUnit = {
      id: 'SU-CREATED-AT',
      salesUnitId: 'SU-CREATED-AT',
      productId: product.productId,
      salesUnitCode: 'SU-CREATED-AT',
      name: '正式销售单元',
      status: '启用',
      createdAt: staleCreatedAt
    };
    const optionalUnit = {
      id: 'SUO-CREATED-AT',
      salesUnitId: 'SUO-CREATED-AT',
      productId: product.productId,
      salesUnitCode: 'SUO-CREATED-AT',
      name: '待完善销售单元',
      status: '启用',
      createdAt: staleCreatedAt
    };
    const shop = {
      id: 'SHOP-CREATED-AT',
      shopCode: 'SHOP-CREATED-AT',
      channel: 'manual',
      category: '自营',
      platform: '手工渠道',
      shop: '添加时间店铺',
      owner: 'U-ECM-01 / 陈君权',
      skuMappings: 0,
      frontStoreUrl: '',
      importTemplate: '',
      salesReportScope: '',
      settlementEntity: '',
      status: '启用',
      createdAt: staleCreatedAt
    };

    db.database
      .prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(product.productId, product.productCode, product.productName, product.status, JSON.stringify(product), relationalCreatedAt);
    db.database
      .prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(formalUnit.id, formalUnit.productId, formalUnit.salesUnitCode, formalUnit.status, JSON.stringify(formalUnit), relationalCreatedAt);
    db.database
      .prepare('INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(optionalUnit.id, optionalUnit.productId, optionalUnit.salesUnitCode, optionalUnit.status, JSON.stringify(optionalUnit), relationalCreatedAt);
    db.database
      .prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop), relationalCreatedAt);

    const repos = createSqliteRepositories(db);
    expect(repos.products.listProducts().find((row) => row.productId === product.productId)?.createdAt).toBe(expectedCreatedAt);
    const salesUnits = repos.products.listSalesUnits();
    expect(salesUnits.find((row) => row.salesUnitCode === formalUnit.salesUnitCode)?.createdAt).toBe(expectedCreatedAt);
    expect(salesUnits.find((row) => row.salesUnitCode === optionalUnit.salesUnitCode)?.createdAt).toBe(expectedCreatedAt);
    expect(repos.platformShops.listShops().find((row) => row.id === shop.id)?.createdAt).toBe(expectedCreatedAt);

    db.close();
  });

  it('preserves relational sales-unit creation time when moving between optional and formal storage', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-sales-unit-created-at-move-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));
    runMigrations(db);
    seedStagingDatabase(db);
    const repos = createSqliteRepositories(db);
    const product = repos.products.createProduct(
      {
        productCode: 'MOVE-CREATED-AT-001',
        productName: '迁移创建时间产品',
        brandName: '测试品牌',
        category: '测试品类',
        specification: '标准规格',
        status: '启用'
      },
      '测试员'
    );
    const optional = repos.products.createSalesUnit({ salesUnitCode: 'SU-MOVE-CREATED-AT', name: '待完善商品' }, '测试员');
    const salesUnitId = String(optional.salesUnitId);
    const relationalCreatedAt = '2026-07-10 17:08:09';
    const expectedCreatedAt = '2026-07-10T17:08:09.000Z';
    db.database.prepare('UPDATE sales_units_optional SET created_at = ? WHERE id = ?').run(relationalCreatedAt, salesUnitId);

    const formal = repos.products.updateSalesUnit(salesUnitId, { productId: product.productId }, '测试员');
    const formalStorage = db.database.prepare('SELECT created_at AS createdAt FROM sales_units WHERE id = ?').get(salesUnitId) as { createdAt: string };
    expect(formalStorage.createdAt).toBe(relationalCreatedAt);
    expect(formal?.createdAt).toBe(expectedCreatedAt);

    const optionalAgain = repos.products.updateSalesUnit(salesUnitId, { components: [] }, '测试员');
    const optionalStorage = db.database.prepare('SELECT created_at AS createdAt FROM sales_units_optional WHERE id = ?').get(salesUnitId) as { createdAt: string };
    expect(optionalStorage.createdAt).toBe(relationalCreatedAt);
    expect(optionalAgain?.createdAt).toBe(expectedCreatedAt);

    db.close();
  });

  it('does not delete legacy auth rows or rewrite product codes during migrations', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-existing-'));
    dirs.push(dir);
    const dbPath = join(dir, 'staging.sqlite');
    const db = openStagingDatabase(dbPath);

    runMigrations(db);
    db.database
      .prepare(
        `INSERT INTO roles (id, label, name, permissions_json, data_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('retail_director', '零售总监', '零售总监', JSON.stringify(['system.view']), JSON.stringify({ id: 'retail_director', label: '零售总监', name: '零售总监', permissions: ['system.view'] }));
    db.database
      .prepare(
        `INSERT INTO users (id, email, name, role_id, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('U-DIRECTOR-01', 'director@example.com', '旧用户', 'retail_director', '启用', JSON.stringify({ id: 'U-DIRECTOR-01', loginAccount: 'director', name: '旧用户', roleId: 'retail_director', status: '启用' }));
    db.database
      .prepare(
        `INSERT INTO products (product_id, product_code, product_name, status, data_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('P-CUSTOM-01', 'CUSTOM-KEEP-99', '自定义编码产品', '启用', JSON.stringify({ productId: 'P-CUSTOM-01', productCode: 'CUSTOM-KEEP-99', productName: '自定义编码产品', category: '自定义', specification: '自定义', status: '启用' }));

    runMigrations(db);

    const role = db.database.prepare('SELECT id FROM roles WHERE id = ?').get('retail_director') as { id: string } | undefined;
    const user = db.database.prepare('SELECT id FROM users WHERE id = ?').get('U-DIRECTOR-01') as { id: string } | undefined;
    const product = db.database.prepare('SELECT product_code FROM products WHERE product_id = ?').get('P-CUSTOM-01') as { product_code: string } | undefined;

    expect(role?.id).toBe('retail_director');
    expect(user?.id).toBe('U-DIRECTOR-01');
    expect(product?.product_code).toBe('CUSTOM-KEEP-99');
    db.close();
  });

  it('does not mutate existing system-admin permissions during normal seed startup', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-admin-perms-'));
    dirs.push(dir);
    const dbPath = join(dir, 'staging.sqlite');
    const db = openStagingDatabase(dbPath);

    runMigrations(db);
    db.database
      .prepare(
        `INSERT INTO roles (id, label, name, permissions_json, data_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('system_admin', '系统管理员', '王钧宇', JSON.stringify(['system.view']), JSON.stringify({ id: 'system_admin', label: '系统管理员', code: 'ADMIN', name: '王钧宇', permissions: ['system.view'] }));
    db.database
      .prepare(
        `INSERT INTO app_metadata (key, value)
         VALUES ('staging_seed_initialized', 'true')`
      )
      .run();

    seedStagingDatabase(db);

    const role = db.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get('system_admin') as { permissions_json: string };
    const permissions = JSON.parse(role.permissions_json) as string[];
    expect(permissions).toEqual(['system.view']);
    db.close();
  });

  it('only syncs seeded role permissions when the explicit seed permission sync switch is enabled', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-admin-perms-opt-in-'));
    dirs.push(dir);
    const dbPath = join(dir, 'staging.sqlite');
    const db = openStagingDatabase(dbPath);

    runMigrations(db);
    db.database
      .prepare(
        `INSERT INTO roles (id, label, name, permissions_json, data_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('system_admin', '系统管理员', '王钧宇', JSON.stringify(['system.view']), JSON.stringify({ id: 'system_admin', label: '系统管理员', code: 'ADMIN', name: '王钧宇', permissions: ['system.view'] }));
    db.database
      .prepare(
        `INSERT INTO roles (id, label, name, permissions_json, data_json)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        'supply_chain',
        '供应链经理',
        '刘晓阳',
        JSON.stringify(['dashboard.view']),
        JSON.stringify({ id: 'supply_chain', label: '供应链经理', code: 'SCM', name: '刘晓阳', permissions: ['dashboard.view'] })
      );
    db.database
      .prepare(
        `INSERT INTO app_metadata (key, value)
         VALUES ('staging_seed_initialized', 'true')`
      )
      .run();

    setEnv('ENABLE_SEED_PERMISSION_SYNC', 'true');
    seedStagingDatabase(db);

    const adminRole = db.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get('system_admin') as { permissions_json: string };
    const adminPermissions = JSON.parse(adminRole.permissions_json) as string[];
    expect(adminPermissions).toEqual(expect.arrayContaining(['user.manage', 'role.manage', 'audit.view', 'platformShop.manage']));
    const supplyChainBeforeScopedSync = db.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get('supply_chain') as { permissions_json: string };
    expect(JSON.parse(supplyChainBeforeScopedSync.permissions_json)).toEqual(['dashboard.view']);

    setEnv('SEED_PERMISSION_SYNC_ROLE_IDS', 'system_admin,supply_chain');
    seedStagingDatabase(db);
    const supplyChainRole = db.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get('supply_chain') as { permissions_json: string };
    const supplyChainPermissions = JSON.parse(supplyChainRole.permissions_json) as string[];
    expect(supplyChainPermissions).toEqual(expect.arrayContaining(['dashboard.view', 'product.view', 'inventory.view', 'inventory.manage', 'monthClose.view']));
    db.close();
  });

  it('blocks legacy data repair in production even when the dangerous switch is set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-prod-repair-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    setEnv('NODE_ENV', 'production');
    setEnv('ENABLE_LEGACY_DATA_REPAIR', 'true');

    try {
      expect(() => runMigrations(db)).toThrow(/ENABLE_LEGACY_DATA_REPAIR cannot run in production/);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('ENABLE_LEGACY_DATA_REPAIR cannot run in production'));
    } finally {
      warnSpy.mockRestore();
      db.close();
    }
  });

  it('formalises product-code and catalog-code uniqueness on clean databases', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-unique-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));

    runMigrations(db);
    seedStagingDatabase(db);

    const index = (name: string) =>
      db.database.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get(name) as { name: string } | undefined;
    expect(index('idx_products_product_code_unique')).toBeTruthy();
    expect(index('idx_product_catalog_options_code_unique')).toBeTruthy();
    expect(index('idx_warehouses_name_unique')).toBeTruthy();
    db.close();
  });

  it('orders product versions numerically when effective dates match', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-version-sort-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));

    runMigrations(db);
    seedStagingDatabase(db);
    const repos = createSqliteRepositories(db);
    const product = repos.products.createProduct(
      {
        productCode: 'VERSION-SORT-001',
        productName: '版本排序测试产品',
        brandName: '版本排序品牌',
        category: '版本排序品类',
        specification: '标准规格',
        status: '启用'
      },
      '测试员'
    );
    const insertVersion = db.database.prepare(
      `INSERT INTO product_cost_versions (id, product_id, version_no, status, effective_from, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (let index = 1; index <= 11; index += 1) {
      insertVersion.run(
        `CV-SORT-${index}`,
        product.productId,
        `v${index}`,
        '已生效',
        '2026-07-01',
        JSON.stringify({
          id: `CV-SORT-${index}`,
          versionNo: `v${index}`,
          status: '已生效',
          effectiveFrom: '2026-07-01',
          effectiveTo: null,
          changeReason: `版本 ${index}`,
          snapshot: { factoryCost: index, onlineCost: index, expressCost: 0 }
        })
      );
    }
    repos.products.createSalesUnit({ productId: product.productId, salesUnitCode: 'SU-VERSION-SORT', name: '版本排序商品' }, '测试员');

    const detail = repos.products.findProduct(product.productId);
    const quote = repos.channelQuotes.createQuote(
      { channel: 'direct', channelLabel: '直营', shop: '测试客户', salesUnitCode: 'SU-VERSION-SORT', quotePrice: 100, floorPrice: 80 },
      '测试员'
    );

    expect(detail?.costVersions[0].versionNo).toBe('v11');
    expect(quote.estimatedProductCost).toBe(11);
    db.close();
  });

  it('rejects malformed quote commission fields before repository persistence', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-quote-commission-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));

    runMigrations(db);
    seedStagingDatabase(db);
    const repos = createSqliteRepositories(db);
    const product = repos.products.createProduct(
      {
        productCode: 'QUOTE-COMMISSION-001',
        productName: '报价佣金校验产品',
        brandName: '报价佣金品牌',
        category: '报价佣金品类',
        specification: '标准规格',
        status: '启用'
      },
      '测试员'
    );
    repos.products.createSalesUnit({ productId: product.productId, salesUnitCode: 'SU-QUOTE-COMMISSION', name: '报价佣金销售单元' }, '测试员');

    expect(() =>
      repos.channelQuotes.createQuote(
        {
          channel: 'direct',
          channelLabel: '直营',
          shop: '测试客户',
          salesUnitCode: 'SU-QUOTE-COMMISSION',
          quotePrice: 100,
          floorPrice: 80,
          commissionRate: 'not-a-number'
        },
        '测试员'
      )
    ).toThrow(/INVALID_NUMERIC_VALUE/);
    const count = db.database.prepare('SELECT COUNT(*) AS count FROM channel_quotes').get() as { count: number };
    expect(count.count).toBe(0);
    db.close();
  });

  it('keeps startup safe and lossless when legacy data already has duplicate product codes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-dup-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));

    // Simulate a database created before the unique index existed: the products
    // table holds duplicate codes and there is no unique index yet.
    db.database.exec(
      `CREATE TABLE products (
        product_id TEXT PRIMARY KEY,
        product_code TEXT NOT NULL,
        product_name TEXT NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    );
    const insert = db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)');
    insert.run('P-DUP-1', 'DUP-001', '甲', '启用', JSON.stringify({ productId: 'P-DUP-1', productCode: 'DUP-001' }));
    insert.run('P-DUP-2', 'DUP-001', '乙', '启用', JSON.stringify({ productId: 'P-DUP-2', productCode: 'DUP-001' }));

    // Must not throw (a thrown UNIQUE would abort the transaction and block startup).
    expect(() => runMigrations(db)).not.toThrow();

    const index = (name: string) =>
      db.database.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get(name) as { name: string } | undefined;
    expect(index('idx_products_product_code_unique')).toBeUndefined();
    expect(index('idx_products_product_code')).toBeTruthy();

    // No duplicate row was destroyed — data integrity preserved for manual cleanup.
    const count = db.database.prepare('SELECT COUNT(*) AS c FROM products').get() as { c: number };
    expect(count.c).toBe(2);
    db.close();
  });

  it('syncs product catalog edits by stable option id instead of same-kind duplicate names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-option-id-sync-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));
    runMigrations(db);
    seedStagingDatabase(db);
    const repos = createSqliteRepositories(db);

    const firstBrand = repos.productCatalog.createOption('brands', { name: '同名品牌', code: 'DUPA', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
    const secondBrand = repos.productCatalog.createOption('brands', { name: '同名品牌', code: 'DUPB', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
    const firstProduct = repos.products.createProduct(
      {
        productCode: 'OPTION-ID-A-001',
        productName: '稳定关联产品 A',
        brandName: '同名品牌',
        category: '稳定品类',
        specification: '标准规格',
        catalogOptionIds: { brands: firstBrand.id }
      },
      '测试员'
    );
    const secondProduct = repos.products.createProduct(
      {
        productCode: 'OPTION-ID-B-001',
        productName: '稳定关联产品 B',
        brandName: '同名品牌',
        category: '稳定品类',
        specification: '标准规格',
        catalogOptionIds: { brands: secondBrand.id }
      },
      '测试员'
    );

    const savedSecondProduct = repos.products.updateProduct(secondProduct.productId, { productName: '稳定关联产品 B 更新', brandName: '同名品牌' }, '测试员');
    expect(savedSecondProduct).toMatchObject({
      brandName: '同名品牌',
      catalogOptionIds: expect.objectContaining({ brands: secondBrand.id })
    });

    repos.productCatalog.updateOption('brands', firstBrand.id, { name: '同名品牌已改名', code: 'DUPA', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');

    expect(repos.products.findProduct(firstProduct.productId)?.product).toMatchObject({
      brandName: '同名品牌已改名',
      catalogOptionIds: expect.objectContaining({ brands: firstBrand.id })
    });
    expect(repos.products.findProduct(secondProduct.productId)?.product).toMatchObject({
      brandName: '同名品牌',
      catalogOptionIds: expect.objectContaining({ brands: secondBrand.id })
    });
    db.close();
  });

  it('syncs legacy products by the catalog option snapshot from before a rename', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-legacy-catalog-sync-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));
    runMigrations(db);
    seedStagingDatabase(db);
    const repos = createSqliteRepositories(db);

    const category = repos.productCatalog.createOption('categories', { name: '旧名称品类', code: 'OLD-CAT', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
    db.database
      .prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
      .run(
        'P-LEGACY-CATEGORY-SYNC',
        'LEGACY-CATEGORY-SYNC-001',
        '旧目录引用产品',
        '启用',
        JSON.stringify({
          productId: 'P-LEGACY-CATEGORY-SYNC',
          productCode: 'LEGACY-CATEGORY-SYNC-001',
          productName: '旧目录引用产品',
          brandName: '旧品牌',
          category: '旧名称品类',
          specification: '标准规格',
          lifecycleStage: '准备上市',
          status: '启用'
        })
      );

    repos.productCatalog.updateOption('categories', category.id, { name: '新名称品类', code: 'NEW-CAT', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');

    expect(repos.products.findProduct('P-LEGACY-CATEGORY-SYNC')?.product).toMatchObject({
      category: '新名称品类',
      catalogOptionIds: expect.objectContaining({ categories: category.id })
    });
    db.close();
  });

  it('enforces platform shop owner candidates while preserving unchanged legacy owners', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-platform-shop-owner-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));
    runMigrations(db);
    seedDefaultTestUsers(db);
    const repos = createSqliteRepositories(db);

    expect(() =>
      repos.platformShops.createShop(
        { shopCode: 'SHOP-INVALID-OWNER', shop: '无效负责人店铺', owner: 'U-SALES-01', platform: '手工渠道', channel: 'manual' },
        '测试员'
      )
    ).toThrow(/INVALID_PLATFORM_SHOP_OWNER/);

    const created = repos.platformShops.createShop(
      { shopCode: 'SHOP-VALID-OWNER', shop: '合法负责人店铺', owner: 'U-ECM-01', platform: '手工渠道', channel: 'manual' },
      '测试员'
    );
    expect(created).toMatchObject({ status: 'created', shop: { owner: 'U-ECM-01 / 陈君权' } });

    const legacyShop = {
      id: 'SHOP-LEGACY-OWNER',
      shopCode: 'SHOP-LEGACY-OWNER',
      channel: 'legacy',
      category: '自营',
      platform: '历史平台',
      shop: '历史负责人店铺',
      owner: 'U-SALES-01 / 陈秉宏',
      skuMappings: 0,
      frontStoreUrl: '',
      importTemplate: '历史模板',
      salesReportScope: '历史报表',
      settlementEntity: '历史主体',
      status: '启用'
    };
    db.database
      .prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(legacyShop.id, legacyShop.channel, legacyShop.platform, legacyShop.shop, legacyShop.status, JSON.stringify(legacyShop));

    const updated = repos.platformShops.updateShop(legacyShop.id, { platform: '历史平台更新' }, '测试员');
    expect(updated).toMatchObject({ platform: '历史平台更新', owner: legacyShop.owner });
    expect(() => repos.platformShops.updateShop(legacyShop.id, { owner: 'U-SALES-01' }, '测试员')).toThrow(/INVALID_PLATFORM_SHOP_OWNER/);
    expect(repos.platformShops.listShops().find((shop) => shop.id === legacyShop.id)).toMatchObject({ owner: legacyShop.owner });

    db.close();
  });

  it('backfills missing product catalog option ids idempotently and skips ambiguous duplicate names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-option-id-backfill-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));
    runMigrations(db);
    seedStagingDatabase(db);
    const repos = createSqliteRepositories(db) as ReturnType<typeof createSqliteRepositories> & {
      productCatalog: ReturnType<typeof createSqliteRepositories>['productCatalog'] & {
        backfillProductCatalogOptionIds: (operator: string) => { updated: number; skipped: number; warnings: string[] };
      };
    };
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      const uniqueBrand = repos.productCatalog.createOption('brands', { name: '唯一旧品牌', code: 'UNIQUELEGACY', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
      repos.productCatalog.createOption('categories', { name: '重名旧品类', code: 'DUPCAT1', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
      repos.productCatalog.createOption('categories', { name: '重名旧品类', code: 'DUPCAT2', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
      db.database
        .prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
        .run(
          'P-LEGACY-OPTION-01',
          'LEGACY-OPTION-001',
          '旧数据产品',
          '启用',
          JSON.stringify({
            productId: 'P-LEGACY-OPTION-01',
            productCode: 'LEGACY-OPTION-001',
            productName: '旧数据产品',
            brandName: '唯一旧品牌',
            category: '重名旧品类',
            specification: '标准规格',
            lifecycleStage: '准备上市',
            status: '启用'
          })
        );

      const first = repos.productCatalog.backfillProductCatalogOptionIds('测试员');
      const second = repos.productCatalog.backfillProductCatalogOptionIds('测试员');
      const product = repos.products.findProduct('P-LEGACY-OPTION-01')?.product as unknown as Record<string, unknown>;

      expect(first).toMatchObject({ updated: 1, skipped: 1 });
      expect(first.warnings[0]).toContain('重名旧品类');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('重名旧品类'));
      expect(second).toMatchObject({ updated: 0, skipped: 1 });
      expect(product.catalogOptionIds).toEqual({ brands: uniqueBrand.id });
      expect(product.category).toBe('重名旧品类');
    } finally {
      warnSpy.mockRestore();
      db.close();
    }
  });
});
