import { pathToFileURL } from 'node:url';
import { roles, type RoleRecord } from '../data/seed.js';
import { hashPassword } from '../auth/password.js';
import { loadConfig } from '../config.js';
import { openStagingDatabase, type StagingDatabase } from './connection.js';
import { runMigrations } from './migrate.js';

function json(value: unknown) {
  return JSON.stringify(value);
}

function countRows(db: StagingDatabase, tableName: string) {
  return (db.database.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get() as { count: number }).count;
}

function metadataValue(db: StagingDatabase, key: string) {
  return (db.database.prepare('SELECT value FROM app_metadata WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}

function setMetadataValue(db: StagingDatabase, key: string, value: string) {
  db.database
    .prepare(
      `INSERT INTO app_metadata (key, value, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
    )
    .run(key, value);
}

const defaultPlatformShops = [
  {
    id: 'SHOP-WEIXIN-VIDEO',
    shopCode: 'SHOP-WEIXIN-VIDEO',
    channel: 'weixin_video',
    platform: '微信视频号',
    shop: '馥植 Fiteaze',
    owner: 'U-ECM-01 / 陈君权',
    skuMappings: 0,
    frontStoreUrl: 'https://channels.example.test/weixin-video/fiteaze',
    importTemplate: '微信视频号订单模板',
    salesReportScope: '视频号小店销售报表',
    settlementEntity: '微信视频号',
    status: '启用'
  },
  {
    id: 'SHOP-PDD',
    shopCode: 'SHOP-PDD',
    channel: 'pdd',
    platform: '拼多多',
    shop: '馥植旗舰店',
    owner: 'U-ECM-01 / 陈君权',
    skuMappings: 0,
    frontStoreUrl: 'https://channels.example.test/pdd/fiteaze',
    importTemplate: '拼多多订单模板',
    salesReportScope: '拼多多店铺销售报表',
    settlementEntity: '拼多多',
    status: '启用'
  },
  {
    id: 'SHOP-TMALL',
    shopCode: 'SHOP-TMALL',
    channel: 'tmall',
    platform: '天猫',
    shop: '馥植旗舰店',
    owner: 'U-ECM-01 / 陈君权',
    skuMappings: 0,
    frontStoreUrl: 'https://channels.example.test/tmall/fiteaze',
    importTemplate: '天猫订单模板',
    salesReportScope: '天猫店铺销售报表',
    settlementEntity: '天猫',
    status: '启用'
  },
  {
    id: 'SHOP-TAOBAO',
    shopCode: 'SHOP-TAOBAO',
    channel: 'taobao',
    platform: '淘宝',
    shop: '馥植Fiteaze官方店',
    owner: 'U-ECM-01 / 陈君权',
    skuMappings: 0,
    frontStoreUrl: 'https://channels.example.test/taobao/fiteaze',
    importTemplate: '淘宝订单模板',
    salesReportScope: '淘宝店铺销售报表',
    settlementEntity: '淘宝',
    status: '启用'
  },
  {
    id: 'SHOP-DOUYIN',
    shopCode: 'SHOP-DOUYIN',
    channel: 'douyin_shop',
    platform: '抖音店铺',
    shop: '馥植广荟食品专卖店',
    owner: 'U-ECM-01 / 陈君权',
    skuMappings: 0,
    frontStoreUrl: 'https://channels.example.test/douyin/fzgh',
    importTemplate: '抖音店铺订单模板',
    salesReportScope: '抖音店铺销售报表',
    settlementEntity: '抖音',
    status: '启用'
  },
  {
    id: 'SHOP-JD',
    shopCode: 'SHOP-JD',
    channel: 'jd',
    platform: '京东店铺',
    shop: '馥植官方旗舰店',
    owner: 'U-ECM-01 / 陈君权',
    skuMappings: 0,
    frontStoreUrl: 'https://channels.example.test/jd/fiteaze',
    importTemplate: '京东订单模板',
    salesReportScope: '京东店铺销售报表',
    settlementEntity: '京东',
    status: '启用'
  },
  {
    id: 'SHOP-XIAOHONGSHU',
    shopCode: 'SHOP-XIAOHONGSHU',
    channel: 'xiaohongshu',
    platform: '小红书',
    shop: '馥植旗舰店',
    owner: 'U-ECM-01 / 陈君权',
    skuMappings: 0,
    frontStoreUrl: 'https://channels.example.test/xiaohongshu/fiteaze',
    importTemplate: '小红书订单模板',
    salesReportScope: '小红书店铺销售报表',
    settlementEntity: '小红书',
    status: '启用'
  }
];

const lifecycleCatalogInitializedKey = 'product_lifecycle_catalog_initialized';
const defaultLifecycleCatalogOptions = [
  { id: 'LIFE-READY', kind: 'lifecycleStages', name: '准备上市', code: 'READY', owner: 'U-PM-01 / 蔡燕', status: '启用' },
  { id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', owner: 'U-PM-01 / 蔡燕', status: '启用' },
  { id: 'LIFE-CLEARANCE', kind: 'lifecycleStages', name: '清货', code: 'CLEARANCE', owner: 'U-PM-01 / 蔡燕', status: '启用' }
] as const;

function seedPlatformShops(db: StagingDatabase) {
  const insertShop = db.database.prepare(
    `INSERT OR IGNORE INTO platform_shops (id, channel, platform, shop, status, data_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
  );
  for (const shop of defaultPlatformShops) {
    insertShop.run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, json(shop));
  }
}

function existingProductLifecycleStages(db: StagingDatabase) {
  const rows = db.database.prepare('SELECT data_json FROM products').all() as Array<{ data_json: string }>;
  return rows
    .map((row) => {
      try {
        const payload = JSON.parse(row.data_json) as { lifecycleStage?: unknown };
        return typeof payload.lifecycleStage === 'string' ? payload.lifecycleStage.trim() : '';
      } catch {
        return '';
      }
    })
    .filter(Boolean);
}

function uniqueLifecycleCode(baseCode: string, usedCodes: Set<string>, sequence: number) {
  const normalized = baseCode.trim().toUpperCase().replace(/\s+/g, '') || `LIFE${String(sequence).padStart(3, '0')}`;
  if (!usedCodes.has(normalized)) {
    return normalized;
  }
  for (let index = sequence; index < sequence + 1000; index += 1) {
    const candidate = `LIFE${String(index).padStart(3, '0')}`;
    if (!usedCodes.has(candidate)) {
      return candidate;
    }
  }
  return `LIFE${Date.now()}`;
}

function seedProductLifecycleCatalog(db: StagingDatabase) {
  if (metadataValue(db, lifecycleCatalogInitializedKey) === 'true') {
    return;
  }

  const existingRows = (db.database.prepare("SELECT data_json FROM product_catalog_options WHERE kind = 'lifecycleStages'").all() as Array<{ data_json: string }>).map(
    (row) => JSON.parse(row.data_json) as { id: string; name: string; code: string }
  );
  const existingNames = new Set(existingRows.map((row) => row.name));
  const existingIds = new Set(existingRows.map((row) => row.id));
  const usedCodes = new Set(existingRows.map((row) => row.code.toUpperCase()));
  const candidateNames = new Set<string>(defaultLifecycleCatalogOptions.map((option) => option.name));
  const productStages = existingProductLifecycleStages(db).filter((stage) => !candidateNames.has(stage));
  const insertOption = db.database.prepare(
    `INSERT INTO product_catalog_options (id, kind, name, code, status, data_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
  );
  let sequence = 1;

  for (const option of [
    ...defaultLifecycleCatalogOptions,
    ...Array.from(new Set(productStages)).map((name, index) => ({
      id: `LIFE-DERIVED-${index + 1}`,
      kind: 'lifecycleStages',
      name,
      code: `LIFE${String(index + 1).padStart(3, '0')}`,
      owner: 'U-PM-01 / 蔡燕',
      status: '启用'
    }))
  ]) {
    if (existingNames.has(option.name)) {
      continue;
    }
    const code = uniqueLifecycleCode(option.code, usedCodes, sequence);
    const id = existingIds.has(option.id) ? `${option.id}-${sequence}` : option.id;
    const payload = { ...option, id, code };
    insertOption.run(payload.id, payload.kind, payload.name, payload.code, payload.status, json(payload));
    existingNames.add(payload.name);
    existingIds.add(payload.id);
    usedCodes.add(payload.code.toUpperCase());
    sequence += 1;
  }

  setMetadataValue(db, lifecycleCatalogInitializedKey, 'true');
}

function hasExistingData(db: StagingDatabase) {
  return [
    'roles',
    'users',
    'products',
    'product_catalog_options',
    'product_cost_versions',
    'product_price_versions',
    'sales_units',
    'channel_quotes',
    'quote_history',
    'influencer_commissions',
    'profit_expense_ledger',
    'month_close_snapshots',
    'performance_attributions',
    'api_keys',
    'audit_logs'
  ].some((tableName) => countRows(db, tableName) > 0);
}

function seedRoles(db: StagingDatabase, seedRoles: RoleRecord[]) {
  const insertRole = db.database.prepare(
    `INSERT OR IGNORE INTO roles (id, label, name, permissions_json, data_json, updated_at)
     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
  );
  const insertPermission = db.database.prepare('INSERT OR IGNORE INTO permissions (id, description) VALUES (?, ?)');
  const insertUser = db.database.prepare(
    `INSERT OR IGNORE INTO users (id, email, name, role_id, password_hash, status, data_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
  );

  const seedUsers = [
    { id: 'U-ADMIN-01', loginAccount: 'junyu', legacyEmail: 'admin@example.com', name: '王钧宇', password: 'Admin123321', roleId: 'system_admin', passwordResetRequired: false },
    { id: 'U-PM-01', loginAccount: 'caiyan', legacyEmail: 'product@example.com', name: '蔡燕', password: 'Demo123!', roleId: 'product_manager', passwordResetRequired: true },
    { id: 'U-ECM-01', loginAccount: 'chenjunquan', legacyEmail: 'ecommerce@example.com', name: '陈君权', password: 'Demo123!', roleId: 'ecommerce_manager', passwordResetRequired: true },
    { id: 'U-SALES-01', loginAccount: 'chenbinghong', legacyEmail: 'sales@example.com', name: '陈秉宏', password: 'Demo123!', roleId: 'sales', passwordResetRequired: true },
    { id: 'U-SA-01', loginAccount: 'wangjiaojiao', legacyEmail: 'assistant@example.com', name: '王娇娇', password: 'Demo123!', roleId: 'sales_assistant', passwordResetRequired: true },
    { id: 'U-MKT-01', loginAccount: 'huangshimin', legacyEmail: 'marketing@example.com', name: '黄诗敏', password: 'Demo123!', roleId: 'marketing_manager', passwordResetRequired: true },
    { id: 'U-SCM-01', loginAccount: 'liuxiaoyang', legacyEmail: 'supply@example.com', name: '刘晓阳', password: 'Demo123!', roleId: 'supply_chain', passwordResetRequired: true },
    { id: 'U-SCM-02', loginAccount: 'lizizhao', legacyEmail: 'lizizhao@example.com', name: '李子钊', password: 'Demo123!', roleId: 'supply_chain', passwordResetRequired: true },
    { id: 'U-SUP-01', loginAccount: 'liangpan', legacyEmail: 'supervisor@example.com', name: '梁潘', password: 'Demo123!', roleId: 'supervisor', passwordResetRequired: true },
    { id: 'U-FIN-01', loginAccount: 'tina', legacyEmail: 'finance@example.com', name: 'Tina', password: 'Demo123!', roleId: 'finance', passwordResetRequired: true }
  ];
  const rolesById = new Map(seedRoles.map((role) => [role.id, role]));

  for (const role of seedRoles) {
    insertRole.run(role.id, role.label, role.name, json(role.permissions), json(role));
    for (const permission of role.permissions) {
      insertPermission.run(permission, null);
    }
  }

  for (const seedUser of seedUsers) {
    const role = rolesById.get(seedUser.roleId);
    if (!role) {
      continue;
    }
    insertUser.run(
      seedUser.id,
      seedUser.loginAccount,
      seedUser.name,
      role.id,
      hashPassword(seedUser.password),
      '启用',
      json({
        id: seedUser.id,
        loginAccount: seedUser.loginAccount,
        email: seedUser.loginAccount,
        legacyEmail: seedUser.legacyEmail,
        name: seedUser.name,
        roleId: role.id,
        role: role.label,
        roleLabel: role.label,
        roleCode: role.code,
        tokenVersion: 0,
        passwordResetRequired: seedUser.passwordResetRequired,
        status: '启用'
      })
    );
  }
}

function syncSystemAdminPermissions(db: StagingDatabase) {
  const adminRole = roles.find((role) => role.id === 'system_admin');
  if (!adminRole) {
    return;
  }
  const row = db.database.prepare('SELECT permissions_json, data_json FROM roles WHERE id = ?').get(adminRole.id) as
    | { permissions_json: string; data_json: string }
    | undefined;
  if (!row) {
    return;
  }

  const currentPermissions = JSON.parse(row.permissions_json) as string[];
  const mergedPermissions = Array.from(new Set([...currentPermissions, ...adminRole.permissions])).sort();
  const data = JSON.parse(row.data_json) as Record<string, unknown>;
  db.database
    .prepare(
      `UPDATE roles
       SET permissions_json = ?, data_json = json_set(data_json, '$.permissions', json(?)), updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
    .run(json(mergedPermissions), json(mergedPermissions), adminRole.id);

  const insertPermission = db.database.prepare('INSERT OR IGNORE INTO permissions (id, description) VALUES (?, ?)');
  for (const permission of mergedPermissions) {
    insertPermission.run(permission, null);
  }

  if (!Array.isArray(data.permissions) || data.permissions.length !== mergedPermissions.length) {
    db.database
      .prepare('UPDATE roles SET data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(json({ ...data, permissions: mergedPermissions }), adminRole.id);
  }
}

export function seedStagingDatabase(db: StagingDatabase) {
  db.database.exec('BEGIN');
  try {
    const seedInitialized = metadataValue(db, 'staging_seed_initialized') === 'true';
    if (countRows(db, 'platform_shops') === 0) {
      seedPlatformShops(db);
    }
    if (process.env.ENABLE_SEED_PERMISSION_SYNC === 'true') {
      syncSystemAdminPermissions(db);
    }
    if (seedInitialized) {
      seedProductLifecycleCatalog(db);
      db.database.exec('COMMIT');
      return;
    }

    const freshDatabase = !hasExistingData(db);
    if (freshDatabase) {
      seedRoles(db, roles);
    } else {
      if (countRows(db, 'roles') === 0 && countRows(db, 'users') === 0) {
        seedRoles(db, roles);
      }
    }
    seedProductLifecycleCatalog(db);
    setMetadataValue(db, 'staging_seed_initialized', 'true');
    db.database.exec('COMMIT');
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = openStagingDatabase(loadConfig().dbPath);
  runMigrations(database);
  seedStagingDatabase(database);
  database.close();
  console.info(`SQLite seed completed at ${database.path}`);
}
