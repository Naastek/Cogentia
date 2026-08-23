#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const { Client } = pg;
const apply = isApplyRequested();

const capabilities = {
  dashboard: { read: ['dashboard.view'], manage: [] },
  productBase: { read: ['product.view'], manage: ['product.create', 'product.edit'] },
  productCost: { read: ['product.view', 'cost.field.view'], manage: ['cost.edit'] },
  productPrice: { read: ['product.view', 'price.field.view'], manage: ['price.edit'] },
  goods: { read: ['salesUnit.view'], manage: ['salesUnit.edit'] },
  salesAnalytics: { read: ['sales.view'], manage: [] },
  outbound: { read: ['outbound.view'], manage: ['outbound.import'] },
  inventory: { read: ['inventory.view'], manage: ['inventory.manage'] },
  shops: { read: ['sales.view'], manage: ['platformShop.manage'] },
  systemUsers: { read: ['system.view'], manage: ['user.manage'] },
  systemRoles: { read: ['system.view'], manage: ['role.manage'] },
  audit: { read: ['audit.view'], manage: [] }
};

const profiles = new Map([
  ['product_manager', {
    dashboard: 'read',
    productBase: 'manage',
    productCost: 'manage',
    productPrice: 'manage',
    goods: 'read',
    salesAnalytics: 'read',
    outbound: 'read'
  }],
  ['ecommerce_manager', {
    dashboard: 'read',
    goods: 'manage',
    salesAnalytics: 'read',
    outbound: 'read',
    shops: 'manage'
  }],
  ['sales_assistant', {
    dashboard: 'read',
    goods: 'read',
    salesAnalytics: 'read',
    outbound: 'manage'
  }],
  ['supply_chain', {
    dashboard: 'read',
    productBase: 'read',
    productCost: 'read',
    goods: 'read',
    outbound: 'read',
    inventory: 'manage'
  }],
  ['supervisor', {
    dashboard: 'read',
    productBase: 'manage',
    productCost: 'manage',
    productPrice: 'manage',
    goods: 'manage',
    salesAnalytics: 'read',
    outbound: 'manage',
    inventory: 'manage',
    shops: 'manage',
    systemUsers: 'manage',
    systemRoles: 'manage',
    audit: 'read'
  }]
]);

const databaseUrl = process.env.DATABASE_URL;
const discreteKeys = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
const missingDiscreteKeys = discreteKeys.filter((key) => !process.env[key]);
const targetRoleIds = [...profiles.keys(), 'system_admin'].sort();
const managedPermissions = new Set([
  ...Object.values(capabilities).flatMap(({ read, manage }) => [...read, ...manage]),
  'product.field.view'
]);

if (!databaseUrl && missingDiscreteKeys.length > 0) {
  console.error(`Set DATABASE_URL or complete PostgreSQL connection variables; missing: ${missingDiscreteKeys.join(', ')}.`);
  process.exit(2);
}

await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_MVP_ROLE_PROFILE_UPDATE' });

function jsonValue(value, label, array) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || (array ? !Array.isArray(parsed) : Array.isArray(parsed))) {
    throw new Error(`${label} has an invalid JSON shape.`);
  }
  if (array && parsed.some((item) => typeof item !== 'string')) {
    throw new Error(`${label} must contain only strings.`);
  }
  return parsed;
}

function normalizedProfile(profile) {
  return Object.fromEntries(Object.keys(capabilities).map((id) => [id, profile[id] ?? 'none']));
}

function permissionsForProfile(existingPermissions, profile) {
  const next = new Set(existingPermissions.filter((permission) => !managedPermissions.has(permission)));
  for (const [id, level] of Object.entries(profile)) {
    const capability = capabilities[id];
    if (!capability || level === 'none') continue;
    capability.read.forEach((permission) => next.add(permission));
    if (level === 'manage') capability.manage.forEach((permission) => next.add(permission));
  }
  return [...next].sort();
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
  const allPermissions = [...new Set(Object.values(capabilities).flatMap(({ read, manage }) => [...read, ...manage]))].sort();
  if (apply) {
    for (const permission of allPermissions) {
      await client.query(
        'INSERT INTO permissions (id, description) VALUES ($1, NULL) ON CONFLICT (id) DO NOTHING',
        [permission]
      );
    }
  }

  let updateCount = 0;
  for (const roleId of targetRoleIds) {
    const row = (await client.query(
      'SELECT id, label, permissions_json, data_json FROM roles WHERE id = $1',
      [roleId]
    )).rows[0];
    if (!row) throw new Error(`Target role not found: ${roleId}`);
    const before = jsonValue(row.permissions_json, `${roleId}.permissions_json`, true);
    const roleData = jsonValue(row.data_json, `${roleId}.data_json`, false);
    const profile = roleId === 'system_admin'
      ? normalizedProfile({
          dashboard: 'read',
          productBase: 'manage',
          productCost: 'manage',
          productPrice: 'manage',
          goods: 'manage',
          salesAnalytics: 'read',
          outbound: 'manage',
          inventory: 'manage',
          shops: 'manage',
          systemUsers: 'manage',
          systemRoles: 'manage',
          audit: 'read'
        })
      : normalizedProfile(profiles.get(roleId));
    const after = roleId === 'system_admin'
      ? [...new Set([...before, ...permissionsForProfile([], profile)])].sort()
      : permissionsForProfile(before, profile);
    const nextRoleData = {
      ...roleData,
      permissions: after,
      visiblePages: null,
      accessProfile: profile,
      sensitiveProfit: after.includes('profit.field.view')
    };
    const changed = JSON.stringify([...before].sort()) !== JSON.stringify(after)
      || JSON.stringify(roleData.visiblePages ?? null) !== JSON.stringify(null)
      || JSON.stringify(normalizedProfile(roleData.accessProfile ?? {})) !== JSON.stringify(profile);
    console.log(`${roleId}: ${changed ? (apply ? 'updated' : 'would update') : 'already current'}`);
    if (!changed) continue;
    if (apply) {
      await client.query(
        'UPDATE roles SET permissions_json = $1, data_json = $2::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $3',
        [JSON.stringify(after), JSON.stringify(nextRoleData), roleId]
      );
      await client.query(
        `INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
         VALUES ($1, CURRENT_TIMESTAMP, $2, $3, $4, $5::jsonb, NULL)`,
        [
          `AUDIT-${randomUUID()}`,
          'system-maintenance',
          '应用首期业务权限矩阵',
          row.label,
          JSON.stringify({ roleId, beforePermissions: before, afterPermissions: after, accessProfile: profile })
        ]
      );
    }
    updateCount += 1;
  }

  if (await snapshotOtherRoles(client) !== beforeOtherRoles) {
    throw new Error('Non-target roles changed; rolling back.');
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);
  console.log(`target roles before: ${targetRoleIds.length}`);
  console.log(`target roles requiring update after: ${apply ? 0 : updateCount}`);
  console.log('other roles unchanged: ok');
  console.log(updateCount === 0
    ? 'all target roles already current'
    : `${apply ? 'updated target roles' : 'target roles requiring update'}: ${updateCount}`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
