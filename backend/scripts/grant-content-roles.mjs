#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const { Client } = pg;
const apply = isApplyRequested();
const readPermissions = ['content.view', 'content.metrics.field.view'];
const managePermissions = [...readPermissions, 'content.manage', 'content.sync.manage'];
const contentPages = [
  'content.content-overview',
  'content.content-groups',
  'content.content-products',
  'content.content-videos',
  'content.content-roi',
  'content.content-accounts',
  'content.content-imports'
];
const permissionGrants = new Map([
  ['ecommerce_manager', managePermissions],
  ['marketing_manager', managePermissions],
  ['supervisor', readPermissions],
  ['system_admin', managePermissions]
]);
const targetRoleIds = Array.from(permissionGrants.keys()).sort();
const databaseUrl = process.env.DATABASE_URL;
const discreteKeys = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
const missingDiscreteKeys = discreteKeys.filter((key) => !process.env[key]);

if (!databaseUrl && missingDiscreteKeys.length > 0) {
  console.error(`Set DATABASE_URL or complete PostgreSQL connection variables; missing: ${missingDiscreteKeys.join(', ')}.`);
  process.exit(2);
}

await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_CONTENT_PERMISSION_GRANT' });

function jsonValue(value, label, array) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || (array ? !Array.isArray(parsed) : Array.isArray(parsed))) {
    throw new Error(`${label} has an invalid JSON shape.`);
  }
  if (array && parsed.some((item) => typeof item !== 'string')) throw new Error(`${label} must contain only strings.`);
  return parsed;
}

async function snapshotOtherRoles(client) {
  const rows = (await client.query(
    'SELECT id, permissions_json, data_json FROM roles WHERE id <> ALL($1::text[]) ORDER BY id',
    [targetRoleIds]
  )).rows;
  return JSON.stringify(rows);
}

const client = new Client(databaseUrl
  ? { connectionString: databaseUrl }
  : {
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT),
      user: process.env.PGUSER,
      password: process.env.PGPASSWORD,
      database: process.env.PGDATABASE
    });

await client.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT id FROM roles WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', [targetRoleIds]);
  const beforeOtherRoles = await snapshotOtherRoles(client);
  if (apply) {
    for (const permission of managePermissions) {
      await client.query('INSERT INTO permissions (id, description) VALUES ($1, NULL) ON CONFLICT (id) DO NOTHING', [permission]);
    }
  }
  let updateCount = 0;
  for (const roleId of targetRoleIds) {
    const row = (await client.query('SELECT id, label, permissions_json, data_json FROM roles WHERE id = $1', [roleId])).rows[0];
    if (!row) throw new Error(`Target role not found: ${roleId}`);
    const before = jsonValue(row.permissions_json, `${roleId}.permissions_json`, true);
    const scopedPermissions = permissionGrants.get(roleId);
    const addedPermissions = scopedPermissions.filter((permission) => !before.includes(permission));
    const after = Array.from(new Set([...before, ...scopedPermissions])).sort();
    const roleData = jsonValue(row.data_json, `${roleId}.data_json`, false);
    const beforePages = Array.isArray(roleData.visiblePages) ? roleData.visiblePages.filter((page) => typeof page === 'string') : null;
    const afterPages = beforePages ? Array.from(new Set([...beforePages, ...contentPages])).sort() : null;
    const changed = JSON.stringify([...before].sort()) !== JSON.stringify(after)
      || JSON.stringify(beforePages) !== JSON.stringify(afterPages)
      || JSON.stringify(roleData.permissions) !== JSON.stringify(after);
    console.log(`${roleId}: ${changed ? (apply ? 'updated' : 'would update') : 'already granted'}`);
    if (!changed) continue;
    if (apply) {
      await client.query(
        'UPDATE roles SET permissions_json = $1, data_json = $2::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $3',
        [JSON.stringify(after), JSON.stringify({ ...roleData, permissions: after, ...(afterPages ? { visiblePages: afterPages } : {}) }), roleId]
      );
      await client.query(
        `INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
         VALUES ($1, CURRENT_TIMESTAMP, $2, $3, $4, $5::jsonb, NULL)`,
        [
          `AUDIT-${randomUUID()}`,
          'system-maintenance',
          '授予内容管理预览权限',
          row.label,
          JSON.stringify({ roleId, addedPermissions, beforeVisiblePages: beforePages, afterVisiblePages: afterPages })
        ]
      );
    }
    updateCount += 1;
  }
  if (await snapshotOtherRoles(client) !== beforeOtherRoles) throw new Error('Non-target roles changed; rolling back.');
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);
  console.log(`target roles before: ${targetRoleIds.length}`);
  console.log(`target roles requiring update after: ${apply ? 0 : updateCount}`);
  console.log('other roles unchanged: ok');
  console.log(updateCount === 0 ? 'already granted; no updates needed' : `${apply ? 'updated target roles' : 'target roles requiring update'}: ${updateCount}`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
