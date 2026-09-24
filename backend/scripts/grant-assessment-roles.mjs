#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const { Client } = pg;
const apply = isApplyRequested();
const ownAssessmentPermission = 'assessment.view';
const allAssessmentPermission = 'assessment.viewAll';
const administratorPermissions = [ownAssessmentPermission, allAssessmentPermission, 'assessment.manage', 'assessment.export', 'integration.view', 'integration.manage', 'integration.credentials.manage'];
const assessmentPage = 'assessment.documents';
const integrationPage = 'integration.feishu';
const humanResourcesRoleIds = new Set(['hr', 'human_resources', 'human-resource', 'human_resources_manager', 'personnel']);
const humanResourcesLabels = new Set(['hr', 'human resources', '人事', '人力资源', '人力资源部']);
const databaseUrl = process.env.DATABASE_URL;
const discreteKeys = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
const missingDiscreteKeys = discreteKeys.filter((key) => !process.env[key]);

if (!databaseUrl && missingDiscreteKeys.length > 0) {
  console.error(`Set DATABASE_URL or complete PostgreSQL connection variables; missing: ${missingDiscreteKeys.join(', ')}.`);
  process.exit(2);
}

await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_ASSESSMENT_PERMISSION_GRANT' });

function jsonValue(value, label, array) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || (array ? !Array.isArray(parsed) : Array.isArray(parsed))) {
    throw new Error(`${label} has an invalid JSON shape.`);
  }
  if (array && parsed.some((item) => typeof item !== 'string')) throw new Error(`${label} must contain only strings.`);
  return parsed;
}

function isHumanResourcesRole(role) {
  return humanResourcesRoleIds.has(String(role.id).trim().toLowerCase())
    || humanResourcesLabels.has(String(role.label ?? '').trim().toLowerCase());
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
  const roles = (await client.query('SELECT id, label, permissions_json, data_json FROM roles ORDER BY id FOR UPDATE')).rows;
  if (roles.length === 0) throw new Error('No roles found; refusing to infer an authorization migration target.');
  if (apply) {
    for (const permission of administratorPermissions) {
      await client.query('INSERT INTO permissions (id, description) VALUES ($1, NULL) ON CONFLICT (id) DO NOTHING', [permission]);
    }
  }
  let updateCount = 0;
  for (const row of roles) {
    const before = jsonValue(row.permissions_json, `${row.id}.permissions_json`, true);
    const scopedPermissions = row.id === 'system_admin'
      ? administratorPermissions
      : isHumanResourcesRole(row)
        ? [ownAssessmentPermission, allAssessmentPermission]
        : [ownAssessmentPermission];
    const addedPermissions = scopedPermissions.filter((permission) => !before.includes(permission));
    const after = Array.from(new Set([...before, ...scopedPermissions])).sort();
    const roleData = jsonValue(row.data_json, `${row.id}.data_json`, false);
    const beforePages = Array.isArray(roleData.visiblePages) ? roleData.visiblePages.filter((page) => typeof page === 'string') : null;
    const pagesToAdd = row.id === 'system_admin' ? [assessmentPage, integrationPage] : [assessmentPage];
    const afterPages = beforePages ? Array.from(new Set([...beforePages, ...pagesToAdd])).sort() : null;
    const changed = JSON.stringify([...before].sort()) !== JSON.stringify(after)
      || JSON.stringify(beforePages) !== JSON.stringify(afterPages)
      || JSON.stringify(roleData.permissions) !== JSON.stringify(after);
    console.log(JSON.stringify({ roleId: row.id, label: row.label, mode: apply ? 'apply' : 'dry-run', changed, scope: row.id === 'system_admin' ? 'administrator' : isHumanResourcesRole(row) ? 'all-employees' : 'own-bound-employee', addedPermissions, addedPages: beforePages ? pagesToAdd.filter(page => !beforePages.includes(page)) : [] }));
    if (!changed) continue;
    if (apply) {
      await client.query(
        'UPDATE roles SET permissions_json = $1, data_json = $2::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $3',
        [JSON.stringify(after), JSON.stringify({ ...roleData, permissions: after, ...(afterPages ? { visiblePages: afterPages } : {}) }), row.id]
      );
      await client.query(
        `INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
         VALUES ($1, CURRENT_TIMESTAMP, $2, $3, $4, $5::jsonb, NULL)`,
        [
          `AUDIT-${randomUUID()}`,
          'system-maintenance',
          '应用考核文档查看权限',
          row.label,
          JSON.stringify({ roleId: row.id, accessScope: row.id === 'system_admin' ? 'administrator' : isHumanResourcesRole(row) ? 'all-employees' : 'own-bound-employee', addedPermissions, beforeVisiblePages: beforePages, afterVisiblePages: afterPages })
        ]
      );
    }
    updateCount += 1;
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);
  console.log(`target roles before: ${roles.length}`);
  console.log(`target roles requiring update after: ${apply ? 0 : updateCount}`);
  console.log(updateCount === 0 ? 'already granted; no updates needed' : `${apply ? 'updated target roles' : 'target roles requiring update'}: ${updateCount}`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
