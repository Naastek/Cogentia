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

await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_SALES_ATTRIBUTION_ROLE_UPDATE' });

const changes = new Map([
  ['sales_assistant', { add: ['sales.attribution.view', 'sales.attribution.manage', 'monthClose.view', 'monthClose.lock'], remove: [], pages: ['sales.sales-attribution', 'month-close.month-close'] }],
  ['system_admin', { add: ['sales.attribution.view', 'sales.attribution.manage', 'monthClose.view', 'monthClose.lock'], remove: [], pages: ['sales.sales-attribution', 'month-close.month-close'] }],
  ['finance', { add: ['sales.attribution.view'], remove: ['sales.attribution.manage', 'monthClose.lock'], pages: ['sales.sales-attribution'] }],
  ['sales', { add: ['sales.attribution.view'], remove: ['sales.attribution.manage', 'monthClose.lock'], pages: ['sales.sales-attribution'] }]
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
    for (const permission of ['sales.attribution.view', 'sales.attribution.manage', 'monthClose.view', 'monthClose.lock']) {
      await client.query('INSERT INTO permissions (id, description) VALUES ($1, NULL) ON CONFLICT (id) DO NOTHING', [permission]);
    }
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
        VALUES ($1, CURRENT_TIMESTAMP, 'system-maintenance', '应用销售归属与月结权限', $2, $3::jsonb, NULL)`,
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
