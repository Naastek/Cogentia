#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const apply = isApplyRequested();
await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_HR_ASSESSMENT_ROLE_UPDATE' });
// Require an exact, reviewed identity; never select roles by their display name.
const roleId = process.env.HR_ASSESSMENT_ROLE_ID?.trim();
if (!roleId || roleId === 'system_admin') throw new Error('Set HR_ASSESSMENT_ROLE_ID to the exact non-administrator role ID reviewed for this update.');
if (!process.env.DATABASE_URL && ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'].some(key => !process.env[key])) {
  throw new Error('Set DATABASE_URL or complete PostgreSQL connection variables.');
}
const client = new pg.Client(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : undefined);
const permissions = ['assessment.view', 'assessment.viewAll', 'assessment.export', 'assessment.confirmation.manage'];
const visiblePages = ['assessment.documents'];
await client.connect();
try {
  await client.query('BEGIN');
  const row = (await client.query('SELECT id, label, permissions_json, data_json FROM roles WHERE id = $1 FOR UPDATE', [roleId])).rows[0];
  if (!row) throw new Error('The reviewed role does not exist; no changes made.');
  const data = typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json;
  const before = typeof row.permissions_json === 'string' ? JSON.parse(row.permissions_json) : row.permissions_json;
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(before) || before.some(p => typeof p !== 'string')) throw new Error('Invalid stored role; refusing to update.');
  const changed = JSON.stringify(before) !== JSON.stringify(permissions)
    || JSON.stringify(data.permissions) !== JSON.stringify(permissions)
    || JSON.stringify(data.visiblePages) !== JSON.stringify(visiblePages);
  const summary = { roleId, label: row.label, beforePermissions: before, afterPermissions: permissions, beforeVisiblePages: data.visiblePages ?? null, afterVisiblePages: visiblePages };
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', changed, ...summary }));
  if (apply && changed) {
    await client.query('UPDATE roles SET permissions_json = $1, data_json = $2::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $3', [JSON.stringify(permissions), JSON.stringify({ ...data, permissions, visiblePages }), roleId]);
    await client.query(`INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
      VALUES ($1, CURRENT_TIMESTAMP, 'system-maintenance', '限定人事考核权限', $2, $3::jsonb, NULL)`, [`AUDIT-${randomUUID()}`, row.label, JSON.stringify(summary)]);
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
