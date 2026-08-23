#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const { Client } = pg;
const apply = isApplyRequested();
const databaseUrl = process.env.DATABASE_URL;
const discreteKeys = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
const missingDiscreteKeys = discreteKeys.filter((key) => !process.env[key]);
const targetCodes = Array.from(new Set(
  (process.env.PENDING_GOODS_OWNER_REPAIR_CODES || '')
    .split(',')
    .map((code) => code.trim().toLocaleUpperCase())
    .filter(Boolean)
)).sort();
const expectedCount = Number(process.env.EXPECTED_PENDING_GOODS_OWNER_REPAIR_COUNT || 0);
const assigneeId = String(process.env.PENDING_GOODS_OWNER_ID || '').trim();
const placeholderOwner = '待电商负责人校正';

if (!databaseUrl && missingDiscreteKeys.length > 0) {
  console.error(`Set DATABASE_URL or complete PostgreSQL connection variables; missing: ${missingDiscreteKeys.join(', ')}.`);
  process.exit(2);
}
if (targetCodes.length === 0
  || !Number.isInteger(expectedCount)
  || expectedCount !== targetCodes.length) {
  console.error('EXPECTED_PENDING_GOODS_OWNER_REPAIR_COUNT must equal the non-empty explicit PENDING_GOODS_OWNER_REPAIR_CODES set.');
  process.exit(2);
}
if (!assigneeId) {
  console.error('PENDING_GOODS_OWNER_ID is required.');
  process.exit(2);
}

await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_PENDING_GOODS_OWNER_REPAIR' });

function record(value, label) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} has an invalid JSON shape.`);
  }
  return parsed;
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
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('sales-unit-warehouse-code-import', 0))");

  const targetIds = (await client.query(
    `SELECT id
       FROM sales_units_optional
      WHERE upper(sales_unit_code) = ANY($1::text[])
      ORDER BY id`,
    [targetCodes]
  )).rows.map((row) => row.id);
  for (const id of targetIds) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit:${id}`]);
  }
  for (const code of targetCodes) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit-code:${code}`]);
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit-warehouse-code:${code}`]);
  }

  const ownerRows = (await client.query(
    `SELECT users.id, users.name
       FROM users
       JOIN roles ON roles.id = users.role_id
      WHERE users.id = $1
        AND users.status = '启用'
        AND roles.id = 'ecommerce_manager'
        AND COALESCE(roles.data_json ->> 'status', '启用') = '启用'`,
    [assigneeId]
  )).rows;
  if (ownerRows.length !== 1) {
    throw new Error(`Pending-goods owner must resolve to one enabled ecommerce manager: ${assigneeId}.`);
  }
  const owner = `${ownerRows[0].id} / ${ownerRows[0].name}`;

  const targets = (await client.query(
    `SELECT id, sales_unit_code, status, data_json
       FROM sales_units_optional
      WHERE upper(sales_unit_code) = ANY($1::text[])
      ORDER BY sales_unit_code, id
      FOR UPDATE`,
    [targetCodes]
  )).rows;
  const resolvedCodes = targets.map((row) => row.sales_unit_code.toLocaleUpperCase());
  const uniqueResolvedCodes = new Set(resolvedCodes);
  const invalidTargets = targets.filter((row) => {
    const data = record(row.data_json, `${row.id}.data_json`);
    return ['archived', '已归档'].includes(row.status)
      || data.codeReviewStatus !== 'pending'
      || ![placeholderOwner, owner].includes(String(data.owner || ''));
  });
  if (targets.length !== expectedCount
    || uniqueResolvedCodes.size !== expectedCount
    || targetCodes.some((code) => !uniqueResolvedCodes.has(code))
    || invalidTargets.length > 0) {
    throw new Error(`Explicit pending-goods owner repair set failed validation; expected ${expectedCount}, resolved ${targets.length}, invalid ${invalidTargets.map((row) => row.sales_unit_code).join(', ') || 'none'}.`);
  }

  let updatedCount = 0;
  for (const target of targets) {
    const data = record(target.data_json, `${target.id}.data_json`);
    if (data.owner === owner) continue;
    if (!apply) {
      updatedCount += 1;
      continue;
    }
    const nextData = { ...data, owner };
    await client.query(
      `UPDATE sales_units_optional
          SET data_json = $1::jsonb,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $2`,
      [JSON.stringify(nextData), target.id]
    );
    await client.query(
      `INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
       VALUES ($1, CURRENT_TIMESTAMP, 'system-maintenance', '修正待校正货品维护负责人', $2, $3::jsonb, NULL)`,
      [
        `AUDIT-${randomUUID()}`,
        `货品 ${target.sales_unit_code}`,
        JSON.stringify({ goodsId: target.id, goodsCode: target.sales_unit_code, previousOwner: placeholderOwner, owner })
      ]
    );
    updatedCount += 1;
  }

  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);
  console.log(`validated pending goods: ${targets.length}`);
  console.log(`${apply ? 'updated pending-goods owners' : 'pending-goods owners requiring update'}: ${updatedCount}`);
  console.log(`pending-goods owners requiring update after: ${apply ? 0 : updatedCount}`);
  console.log(`assigned owner: ${owner}`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
