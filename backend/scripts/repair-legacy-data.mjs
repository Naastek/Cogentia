#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const { Client } = pg;
const APPLY_CONFIRMATION = 'YES_REPAIR_LEGACY_DATA';
const allowedTargets = new Set(['cogentia-local', 'cogentia-staging']);

const accountLogins = [
  { id: 'U-ADMIN-01', legacyEmail: 'admin@example.com', loginAccount: 'junyu', passwordResetRequired: false },
  { id: 'U-PM-01', legacyEmail: 'product@example.com', loginAccount: 'caiyan', passwordResetRequired: true },
  { id: 'U-ECM-01', legacyEmail: 'ecommerce@example.com', loginAccount: 'chenjunquan', passwordResetRequired: true },
  { id: 'U-SALES-01', legacyEmail: 'sales@example.com', loginAccount: 'chenbinghong', passwordResetRequired: true },
  { id: 'U-SA-01', legacyEmail: 'assistant@example.com', loginAccount: 'wangjiaojiao', passwordResetRequired: true },
  { id: 'U-MKT-01', legacyEmail: 'marketing@example.com', loginAccount: 'huangshimin', passwordResetRequired: true },
  { id: 'U-SCM-01', legacyEmail: 'supply@example.com', loginAccount: 'liuxiaoyang', passwordResetRequired: true },
  { id: 'U-SCM-02', legacyEmail: 'lizizhao@example.com', loginAccount: 'lizizhao', passwordResetRequired: true },
  { id: 'U-SUP-01', legacyEmail: 'supervisor@example.com', loginAccount: 'liangpan', passwordResetRequired: true },
  { id: 'U-FIN-01', legacyEmail: 'finance@example.com', loginAccount: 'tina', passwordResetRequired: true }
];

const shopHistoryCandidatesSql = `
  SELECT DISTINCT ON (id)
    id, warehouse_id, batch_id, source_shop_value, occurrence_count, first_seen_at, last_seen_at
  FROM (
    SELECT 'WH-SHOP-HIST-' || md5(batch.warehouse_id || chr(31) || batch.id || chr(31) || source.value) AS id,
      batch.warehouse_id, batch.id AS batch_id, source.value AS source_shop_value,
      source.occurrence_count, batch.created_at AS first_seen_at, batch.created_at AS last_seen_at,
      0 AS source_priority
    FROM warehouse_outbound_import_batches batch
    CROSS JOIN LATERAL (
      SELECT source_row.value ->> 'shopName' AS value, COUNT(*)::INTEGER AS occurrence_count
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(batch.data_json -> 'sourceRows') = 'array'
          THEN batch.data_json -> 'sourceRows' ELSE '[]'::jsonb END
      ) AS source_row(value)
      WHERE TRIM(COALESCE(source_row.value ->> 'shopName', '')) <> ''
        AND NOT (
          lower(TRIM(source_row.value ->> 'shopName')) = 'na'
          AND lower(TRIM(COALESCE(source_row.value ->> 'skuCode', ''))) IN ('', 'na')
          AND lower(TRIM(COALESCE(source_row.value ->> 'orderNo', ''))) IN ('', 'na')
        )
      GROUP BY source_row.value ->> 'shopName'
    ) source
    UNION ALL
    SELECT 'WH-SHOP-HIST-' || md5(warehouse_id || chr(31) || batch_id || chr(31) || raw_shop_name) AS id,
      warehouse_id, batch_id, raw_shop_name AS source_shop_value, COUNT(*)::INTEGER AS occurrence_count,
      MIN(created_at) AS first_seen_at, MAX(created_at) AS last_seen_at, 1 AS source_priority
    FROM warehouse_outbound_lines
    WHERE raw_shop_name IS NOT NULL AND TRIM(raw_shop_name) <> ''
    GROUP BY warehouse_id, batch_id, raw_shop_name
  ) candidates
  ORDER BY id, source_priority`;

const countAliases = {
  legacyLoginEmails: 'legacy_login_emails',
  retailDirectorUsers: 'retail_director_users',
  missingShopHistory: 'missing_shop_history'
};

function numberValue(value) {
  const parsed = Number(value ?? 0);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Legacy repair count is not a safe non-negative integer.');
  return parsed;
}

function normalizeCounts(row = {}) {
  return Object.fromEntries(Object.entries(countAliases).map(([key, alias]) => [key, numberValue(row[alias] ?? row[key])]))
}

function totalCounts(counts) {
  return Object.values(counts).reduce((total, count) => total + count, 0);
}

async function readCounts(client) {
  const accountPairsSql = accountLogins.map(({ id, legacyEmail }) => `('${id}', '${legacyEmail}')`).join(', ');
  const result = await client.query(
    `WITH shop_history_candidates AS (${shopHistoryCandidatesSql})
     SELECT
       (SELECT COUNT(*) FROM users WHERE (id, email) IN (${accountPairsSql}))::integer AS legacy_login_emails,
       (SELECT COUNT(*) FROM users WHERE role_id = 'retail_director')::integer AS retail_director_users,
       (SELECT COUNT(*) FROM shop_history_candidates candidate
         WHERE NOT EXISTS (SELECT 1 FROM warehouse_shop_field_history history WHERE history.id = candidate.id))::integer AS missing_shop_history`
  );
  return normalizeCounts(result.rows[0]);
}

async function applyRepair(client) {
  const changed = {
    loginRows: 0,
    roleAssignmentRows: 0,
    insertedShopHistory: 0
  };
  for (const account of accountLogins) {
    const updated = await client.query(
      `UPDATE users
       SET email = $1,
           data_json = data_json || jsonb_build_object(
             'loginAccount', $2::text, 'email', $3::text, 'legacyEmail', $4::text, 'passwordResetRequired', $5::boolean
           ),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $6 AND email = $7`,
      [account.loginAccount, account.loginAccount, account.loginAccount, account.legacyEmail, account.passwordResetRequired, account.id, account.legacyEmail]
    );
    changed.loginRows += updated.rowCount ?? 0;
  }
  const roleAssignments = await client.query(
    `UPDATE users
     SET role_id = 'system_admin',
         data_json = data_json || '{"roleId":"system_admin","role":"系统管理员","roleLabel":"系统管理员"}'::jsonb,
         updated_at = CURRENT_TIMESTAMP
     WHERE role_id = 'retail_director'
       AND EXISTS (SELECT 1 FROM roles WHERE id = 'system_admin')`
  );
  changed.roleAssignmentRows = roleAssignments.rowCount ?? 0;
  changed.insertedShopHistory = (await client.query(
    `WITH shop_history_candidates AS (${shopHistoryCandidatesSql})
     INSERT INTO warehouse_shop_field_history
       (id, warehouse_id, batch_id, source_shop_value, occurrence_count, first_seen_at, last_seen_at)
     SELECT id, warehouse_id, batch_id, source_shop_value, occurrence_count, first_seen_at, last_seen_at
     FROM shop_history_candidates
     ON CONFLICT (id) DO NOTHING`
  )).rowCount ?? 0;
  return changed;
}

export async function runLegacyDataRepair(client, { apply = false } = {}) {
  await client.query('BEGIN');
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('cogentia:repair-legacy-data', 0))");
    const before = await readCounts(client);
    if (!apply) {
      await client.query('ROLLBACK');
      return { mode: 'dry-run', status: totalCounts(before) === 0 ? 'already-current' : 'pending', before, after: before };
    }
    if (totalCounts(before) === 0) {
      await client.query('ROLLBACK');
      return { mode: 'apply', status: 'already-current', before, after: before };
    }
    const changed = await applyRepair(client);
    const after = await readCounts(client);
    if (totalCounts(after) !== 0) {
      throw new Error(`Legacy data repair left unresolved records: ${JSON.stringify(after)}`);
    }
    await client.query(
      `INSERT INTO audit_logs (id, at, operator, action, target, data_json)
       VALUES ($1, CURRENT_TIMESTAMP, 'system-maintenance', 'maintenance.legacy-data-repair',
         'legacy login fields, role assignments, and warehouse shop history', $2::jsonb)`,
      [`AUDIT-LEGACY-REPAIR-${randomUUID()}`, JSON.stringify({ before, after, changed })]
    );
    await client.query('COMMIT');
    return { mode: 'apply', status: 'applied', before, after };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export function validateApplyTarget() {
  const target = process.env.LEGACY_DATA_REPAIR_TARGET;
  if (!target || !allowedTargets.has(target)) {
    throw new Error('Set LEGACY_DATA_REPAIR_TARGET to exactly cogentia-local or cogentia-staging.');
  }
  if (process.env.COGENTIA_DEPLOYMENT_ID !== 'cogentia' || process.env.COMPOSE_PROJECT_NAME !== target) {
    throw new Error('Legacy repair target must match the resolved Cogentia Compose deployment identity.');
  }
  if (process.env.DATABASE_URL) {
    throw new Error('Legacy repair apply refuses DATABASE_URL; run the deployment wrapper inside the target backend container.');
  }
  if (process.env.PGHOST !== 'postgres' || !process.env.PGUSER || !process.env.PGDATABASE) {
    throw new Error('Legacy repair apply must use the target Compose postgres service and complete discrete PG identity.');
  }
}

async function main() {
  const apply = isApplyRequested();
  const databaseUrl = process.env.DATABASE_URL;
  const hasDiscreteConnection = Boolean(process.env.PGHOST && process.env.PGUSER && process.env.PGDATABASE);
  await requireApplySafety({
    apply,
    confirmationVariable: 'CONFIRM_LEGACY_DATA_REPAIR',
    confirmationValue: APPLY_CONFIRMATION
  });
  if (apply) validateApplyTarget();
  if (!databaseUrl && !hasDiscreteConnection) {
    throw new Error('Set DATABASE_URL or the discrete PGHOST, PGUSER, PGPASSWORD and PGDATABASE variables.');
  }
  const client = new Client(databaseUrl ? { connectionString: databaseUrl } : undefined);
  await client.connect();
  try {
    const result = await runLegacyDataRepair(client, { apply });
    console.info(JSON.stringify(result, null, 2));
    if (!apply && result.status === 'pending') {
      console.info(`Dry run only. Verify a fresh pg_dump -Fc archive, then use --apply with CONFIRM_LEGACY_DATA_REPAIR=${APPLY_CONFIRMATION}.`);
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Legacy data repair failed.');
    process.exitCode = 2;
  });
}
