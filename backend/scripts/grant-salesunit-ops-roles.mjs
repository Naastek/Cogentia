#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const targetRoleIds = ['ecommerce_manager', 'supply_chain'];
const requiredPermissions = ['salesUnit.view', 'salesUnit.edit'];

function usage() {
  console.error('Usage: node scripts/grant-salesunit-ops-roles.mjs [sqlite-db-path]');
  console.error('Or set DB_PATH when running inside the backend container.');
}

function parseJsonArray(value, label) {
  const parsed = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error(`${label} must be a JSON string array.`);
  }
  return parsed;
}

function parseJsonObject(value, label) {
  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return parsed;
}

function unionPermissions(current) {
  return Array.from(new Set([...current, ...requiredPermissions]));
}

function permissionsChanged(before, after) {
  return JSON.stringify(before) !== JSON.stringify(after);
}

function dataPermissionsChanged(roleData, afterPermissions) {
  return JSON.stringify(roleData.permissions) !== JSON.stringify(afterPermissions);
}

function snapshotOtherRoles(db) {
  const rows = db
    .prepare(
      `SELECT id, permissions_json, data_json
       FROM roles
       WHERE id NOT IN (${targetRoleIds.map(() => '?').join(', ')})
       ORDER BY id`
    )
    .all(...targetRoleIds);
  return JSON.stringify(rows);
}

function printRoleChange(roleId, before, after, updated) {
  console.log(`${roleId}: ${updated ? 'updated' : 'already granted'}`);
  console.log(`  before: ${JSON.stringify(before)}`);
  console.log(`  after:  ${JSON.stringify(after)}`);
}

const dbPath = process.argv[2] || process.env.DB_PATH;
if (!dbPath) {
  usage();
  process.exit(2);
}
if (!existsSync(dbPath)) {
  console.error(`SQLite DB not found: ${dbPath}`);
  process.exit(1);
}

const db = new DatabaseSync(dbPath);

try {
  const beforeOtherRoles = snapshotOtherRoles(db);
  db.exec('BEGIN');
  try {
    for (const permission of requiredPermissions) {
      db.prepare('INSERT OR IGNORE INTO permissions (id, description) VALUES (?, ?)').run(permission, null);
    }

    const selectRole = db.prepare('SELECT id, permissions_json, data_json FROM roles WHERE id = ?');
    const updateRole = db.prepare(
      `UPDATE roles
       SET permissions_json = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    );

    let updateCount = 0;
    for (const roleId of targetRoleIds) {
      const row = selectRole.get(roleId);
      if (!row) {
        throw new Error(`Target role not found: ${roleId}`);
      }

      const beforePermissions = parseJsonArray(row.permissions_json, `${roleId}.permissions_json`);
      const afterPermissions = unionPermissions(beforePermissions);
      const roleData = parseJsonObject(row.data_json, `${roleId}.data_json`);
      const updated = permissionsChanged(beforePermissions, afterPermissions) || dataPermissionsChanged(roleData, afterPermissions);

      printRoleChange(roleId, beforePermissions, afterPermissions, updated);

      if (updated) {
        updateRole.run(JSON.stringify(afterPermissions), JSON.stringify({ ...roleData, permissions: afterPermissions }), roleId);
        updateCount += 1;
      }
    }

    const duringOtherRoles = snapshotOtherRoles(db);
    if (duringOtherRoles !== beforeOtherRoles) {
      throw new Error('Non-target role permissions changed; rolling back.');
    }

    db.exec('COMMIT');
    const afterOtherRoles = snapshotOtherRoles(db);
    if (afterOtherRoles !== beforeOtherRoles) {
      throw new Error('Non-target role permissions changed after commit.');
    }
    console.log('other roles unchanged: ok');
    if (updateCount === 0) {
      console.log('already granted; no updates needed');
    } else {
      console.log(`updated target roles: ${updateCount}`);
    }
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
} finally {
  db.close();
}
