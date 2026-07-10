import { pathToFileURL } from 'node:url';
import { roles, type RoleRecord } from '../data/seed.js';
import { loadConfig } from '../config.js';
import { openStagingDatabase, type StagingDatabase } from './connection.js';
import { runMigrations } from './migrate.js';

function json(value: unknown) {
  return JSON.stringify(value);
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

function seedRolesAndPermissions(db: StagingDatabase, seedRoles: RoleRecord[]) {
  const insertRole = db.database.prepare(
    `INSERT OR IGNORE INTO roles (id, label, name, permissions_json, data_json, updated_at)
     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
  );
  const insertPermission = db.database.prepare('INSERT OR IGNORE INTO permissions (id, description) VALUES (?, ?)');

  for (const role of seedRoles) {
    insertRole.run(role.id, role.label, role.name, json(role.permissions), json(role));
    for (const permission of role.permissions) {
      insertPermission.run(permission, null);
    }
  }
}

const seedWarehouses = [
  { id: 'WH-AH-CZ', name: '安徽滁州润佳', status: '启用', region: '安徽滁州', type: '履约仓' },
  { id: 'WH-HN-CZ', name: '湖南郴州景发', status: '启用', region: '湖南郴州', type: '履约仓' }
] as const;

function seedWarehouseMasterData(db: StagingDatabase) {
  const insertWarehouse = db.database.prepare(
    `INSERT OR IGNORE INTO warehouses (id, name, status, data_json, updated_at)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`
  );

  for (const warehouse of seedWarehouses) {
    insertWarehouse.run(warehouse.id, warehouse.name, warehouse.status, json(warehouse));
  }
}

function permissionSyncRoleIds() {
  const configured = process.env.SEED_PERMISSION_SYNC_ROLE_IDS?.split(',').map((roleId) => roleId.trim()).filter(Boolean) ?? [];
  return new Set(configured.length > 0 ? configured : ['system_admin']);
}

function syncDefaultRolePermissions(db: StagingDatabase, seedRoles: RoleRecord[]) {
  const insertPermission = db.database.prepare('INSERT OR IGNORE INTO permissions (id, description) VALUES (?, ?)');
  const updateRole = db.database.prepare(
    `UPDATE roles
     SET permissions_json = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  );

  const allowedRoleIds = permissionSyncRoleIds();
  for (const role of seedRoles.filter((candidate) => allowedRoleIds.has(candidate.id))) {
    const row = db.database.prepare('SELECT permissions_json, data_json FROM roles WHERE id = ?').get(role.id) as
      | { permissions_json: string; data_json: string }
      | undefined;
    if (!row) {
      continue;
    }

    const currentPermissions = JSON.parse(row.permissions_json) as string[];
    const mergedPermissions = Array.from(new Set([...currentPermissions, ...role.permissions])).sort();
    for (const permission of mergedPermissions) {
      insertPermission.run(permission, null);
    }

    if (JSON.stringify([...currentPermissions].sort()) === JSON.stringify(mergedPermissions)) {
      continue;
    }
    const data = JSON.parse(row.data_json) as Record<string, unknown>;
    updateRole.run(json(mergedPermissions), json({ ...data, permissions: mergedPermissions }), role.id);
  }
}

export function seedStagingDatabase(db: StagingDatabase) {
  db.database.exec('BEGIN');
  try {
    seedRolesAndPermissions(db, roles);
    seedWarehouseMasterData(db);
    if (process.env.ENABLE_SEED_PERMISSION_SYNC === 'true') {
      syncDefaultRolePermissions(db, roles);
    }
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
