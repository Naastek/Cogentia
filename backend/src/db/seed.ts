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
    seedRolesAndPermissions(db, roles);
    if (process.env.ENABLE_SEED_PERMISSION_SYNC === 'true') {
      syncSystemAdminPermissions(db);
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
