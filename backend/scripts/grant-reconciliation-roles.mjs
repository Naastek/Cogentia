#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const { Client } = pg;
const apply = isApplyRequested();
const databaseUrl = process.env.DATABASE_URL;
const discreteDatabaseConfig = {
  host: process.env.PGHOST,
  port: process.env.PGPORT ? Number(process.env.PGPORT) : 5432,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE
};
if (!databaseUrl && (!discreteDatabaseConfig.host || !discreteDatabaseConfig.user || !discreteDatabaseConfig.password || !discreteDatabaseConfig.database)) {
  console.error('Set DATABASE_URL or the exact PGHOST, PGUSER, PGPASSWORD, and PGDATABASE target to update.');
  process.exit(2);
}
if (!databaseUrl && (!Number.isInteger(discreteDatabaseConfig.port) || discreteDatabaseConfig.port < 1 || discreteDatabaseConfig.port > 65535)) {
  console.error('PGPORT must be a valid PostgreSQL port.');
  process.exit(2);
}

await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_RECONCILIATION_ROLE_UPDATE' });

const fullReconciliationPermissions = ['reconciliation.view', 'reconciliation.source.field.view', 'reconciliation.amount.field.view', 'reconciliation.edit', 'reconciliation.settings.manage', 'reconciliation.export'];
const changes = new Map([
  ['sales_assistant', { add: fullReconciliationPermissions, remove: [], pages: ['sales.sales-reconciliation'] }],
  ['system_admin', { add: fullReconciliationPermissions, remove: [], pages: ['sales.sales-reconciliation'] }]
]);

function parseObject(value, label) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} is invalid.`);
  return parsed;
}

function parsePermissions(value, label) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) throw new Error(`${label} is invalid.`);
  return parsed;
}

const client = new Client(databaseUrl ? { connectionString: databaseUrl } : discreteDatabaseConfig);
await client.connect();
try {
  await client.query('BEGIN');
  if (apply) {
    for (const permission of fullReconciliationPermissions) {
      await client.query('INSERT INTO permissions (id, description) VALUES ($1, NULL) ON CONFLICT (id) DO NOTHING', [permission]);
    }
  }
  const existingRoles = (await client.query('SELECT id, permissions_json, data_json FROM roles ORDER BY id')).rows;
  for (const role of existingRoles) {
    if (changes.has(role.id)) continue;
    const permissions = parsePermissions(role.permissions_json, `${role.id}.permissions_json`);
    const data = parseObject(role.data_json, `${role.id}.data_json`);
    if (Array.isArray(data.visiblePages) && !data.visiblePages.includes('sales.sales-reconciliation')) continue;
    if (!['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view'].some((permission) => permissions.includes(permission))) continue;
    const add = ['reconciliation.view'];
    // The old page was already allowed above; sales.view had no permission dependencies
    // and mapped to this page, so this exactly preserves its previous source-data grant.
    if (permissions.includes('sales.view')) add.push('reconciliation.source.field.view');
    if (permissions.includes('quote.view') && permissions.includes('quote.field.view')
        && (!Array.isArray(data.visiblePages) || data.visiblePages.includes('sales.sales-quotes'))) {
      add.push('reconciliation.amount.field.view');
    }
    if (['outbound.import', 'salesData.import', 'inventory.manage'].some((permission) => permissions.includes(permission))) {
      add.push('reconciliation.edit', 'reconciliation.settings.manage');
    }
    if (permissions.includes('export.excel')) add.push('reconciliation.export');
    changes.set(role.id, { add, remove: [], pages: [] });
  }
  let updated = 0;
  for (const [roleId, change] of changes) {
    const row = (await client.query('SELECT label, permissions_json, data_json FROM roles WHERE id = $1 FOR UPDATE', [roleId])).rows[0];
    if (!row) throw new Error(`Target role not found: ${roleId}`);
    const before = parsePermissions(row.permissions_json, `${roleId}.permissions_json`);
    const next = new Set(before);
    change.remove.forEach((permission) => next.delete(permission));
    change.add.forEach((permission) => next.add(permission));
    const after = [...next].sort();
    const data = parseObject(row.data_json, `${roleId}.data_json`);
    const beforePages = Array.isArray(data.visiblePages) ? data.visiblePages.filter((page) => typeof page === 'string') : null;
    const afterPages = beforePages ? [...new Set([...beforePages, ...change.pages])].sort() : null;
    if (JSON.stringify([...before].sort()) === JSON.stringify(after) && JSON.stringify(beforePages) === JSON.stringify(afterPages)) {
      console.log(`${roleId}: already current`);
      continue;
    }
    if (apply) {
      await client.query('UPDATE roles SET permissions_json = $1, data_json = $2::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $3',
        [JSON.stringify(after), JSON.stringify({ ...data, permissions: after, ...(afterPages ? { visiblePages: afterPages } : {}) }), roleId]);
      await client.query(`INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
        VALUES ($1, CURRENT_TIMESTAMP, 'system-maintenance', '应用月度出库对账权限', $2, $3::jsonb, NULL)`,
        [`AUDIT-${randomUUID()}`, row.label, JSON.stringify({ roleId, beforePermissions: before, afterPermissions: after, beforeVisiblePages: beforePages, afterVisiblePages: afterPages })]);
    }
    console.log(`${roleId}: ${apply ? 'updated' : 'would update'}`);
    updated += 1;
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);
  console.log(`target roles before: ${changes.size}`);
  console.log(`target roles requiring update after: ${apply ? 0 : updated}`);
  console.log(updated === 0 ? 'all target roles already current' : `${apply ? 'updated target roles' : 'target roles requiring update'}: ${updated}`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
