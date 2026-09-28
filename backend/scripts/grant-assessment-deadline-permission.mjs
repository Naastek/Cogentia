#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const apply = isApplyRequested();
await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_ASSESSMENT_DEADLINE_PERMISSION_GRANT' });
// Require an exact, reviewed identity; never select roles by their display name.
const roleId = process.env.HR_ASSESSMENT_ROLE_ID?.trim();
if (!roleId || roleId === 'system_admin') throw new Error('Set HR_ASSESSMENT_ROLE_ID to the exact non-administrator role ID reviewed for this update.');
if (!process.env.DATABASE_URL && ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'].some(key => !process.env[key])) {
  throw new Error('Set DATABASE_URL or complete PostgreSQL connection variables.');
}
const client = new pg.Client(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : undefined);
const addedPermission = 'assessment.confirmation.manage';
await client.connect();
try {
  await client.query('BEGIN');
  const row = (await client.query('SELECT id, label, permissions_json, data_json FROM roles WHERE id = $1 FOR UPDATE', [roleId])).rows[0];
  if (!row) throw new Error('The reviewed role does not exist; no changes made.');
  const data = typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json;
  const before = typeof row.permissions_json === 'string' ? JSON.parse(row.permissions_json) : row.permissions_json;
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(before) || before.some(p => typeof p !== 'string')) throw new Error('Invalid stored role; refusing to update.');
  // Match effectivePermissionsForPages: absent/null means unrestricted; an explicit array restricts pages.
  const hasAssessmentPage = data.visiblePages == null || (Array.isArray(data.visiblePages) && data.visiblePages.includes('assessment.documents'));
  if (!['assessment.view', 'assessment.viewAll', 'assessment.export'].every(permission => before.includes(permission)) || !hasAssessmentPage) throw new Error('Reviewed role must already have all-employee assessment viewing, printing and page access.');
  const permissions = [...new Set([...before, addedPermission])];
  const changed = !before.includes(addedPermission);
  const summary = { roleId, label: row.label, addedPermission, beforePermissions: before, afterPermissions: permissions };
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', changed, ...summary }));
  if (apply && changed) {
    await client.query('UPDATE roles SET permissions_json = $1, data_json = $2::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $3', [JSON.stringify(permissions), JSON.stringify({ ...data, permissions }), roleId]);
    await client.query(`INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
      VALUES ($1, CURRENT_TIMESTAMP, 'system-maintenance', '授予考核确认截止管理权限', $2, $3::jsonb, NULL)`, [`AUDIT-${randomUUID()}`, row.label, JSON.stringify(summary)]);
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
