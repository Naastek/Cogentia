#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const { Client } = pg;
const apply = isApplyRequested();
const databaseUrl = process.env.DATABASE_URL;
const discreteKeys = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
const missingDiscreteKeys = discreteKeys.filter((key) => !process.env[key]);
const expectedCountRaw = process.env.EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT;
const expectedCount = Number(expectedCountRaw);

if (!databaseUrl && missingDiscreteKeys.length > 0) {
  console.error(`Set DATABASE_URL or complete PostgreSQL connection variables; missing: ${missingDiscreteKeys.join(', ')}.`);
  process.exit(2);
}

await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_OUTBOUND_REGION_PROJECTION_BACKFILL' });
if (apply && (!expectedCountRaw || !Number.isInteger(expectedCount) || expectedCount < 0)) {
  console.error('EXPECTED_OUTBOUND_REGION_PROJECTION_COUNT must be the exact non-negative missing-row count reviewed before execution.');
  process.exit(2);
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
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('backfill-outbound-line-regions', 0))");
  await client.query('LOCK TABLE warehouse_outbound_lines IN SHARE MODE');
  const before = await client.query(`SELECT COUNT(*)::integer AS count
    FROM warehouse_outbound_lines line
    WHERE NOT EXISTS (
      SELECT 1 FROM warehouse_outbound_line_regions projected WHERE projected.line_id = line.id
    )`);
  const missingCount = Number(before.rows[0]?.count ?? 0);
  if (apply && missingCount !== expectedCount) {
    throw new Error(`Expected ${expectedCount} missing outbound region projections, found ${missingCount}; no rows were changed.`);
  }

  if (missingCount === 0) {
    await client.query(apply ? 'COMMIT' : 'ROLLBACK');
    console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);
    console.log('missing projections before: 0');
    console.log('all outbound line region projections already current');
  } else if (!apply) {
    await client.query('ROLLBACK');
    console.log('mode: dry-run');
    console.log(`missing projections before: ${missingCount}`);
    console.log(`would backfill outbound line region projections: ${missingCount}`);
  } else {
    const inserted = await client.query(`WITH source AS MATERIALIZED (
      SELECT line.id AS line_id, line.data_json -> 'region' AS region_json
      FROM warehouse_outbound_lines line
      WHERE NOT EXISTS (
        SELECT 1 FROM warehouse_outbound_line_regions projected WHERE projected.line_id = line.id
      )
    )
    INSERT INTO warehouse_outbound_line_regions
      (line_id, province_code, province_name, city_code, city_name, district_code, district_name)
    SELECT line_id,
      NULLIF(region_json ->> 'provinceCode', ''),
      NULLIF(region_json ->> 'provinceName', ''),
      NULLIF(region_json ->> 'cityCode', ''),
      NULLIF(region_json ->> 'cityName', ''),
      NULLIF(region_json ->> 'districtCode', ''),
      NULLIF(region_json ->> 'districtName', '')
    FROM source
    ON CONFLICT (line_id) DO NOTHING`);
    if (inserted.rowCount !== missingCount) {
      throw new Error(`Projection insert count changed during execution: expected ${missingCount}, inserted ${inserted.rowCount}.`);
    }
    const remaining = Number((await client.query(`SELECT COUNT(*)::integer AS count
      FROM warehouse_outbound_lines line
      WHERE NOT EXISTS (
        SELECT 1 FROM warehouse_outbound_line_regions projected WHERE projected.line_id = line.id
      )`)).rows[0]?.count ?? 0);
    if (remaining !== 0) throw new Error(`Outbound region projection backfill left ${remaining} rows missing.`);

    await client.query(`INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
      VALUES ($1, CURRENT_TIMESTAMP, 'system-maintenance', '回填出库地域查询投影', '全部历史出库明细', $2::jsonb, NULL)`, [
      `AUDIT-${randomUUID()}`,
      JSON.stringify({ insertedRows: inserted.rowCount, expectedRows: expectedCount })
    ]);
    await client.query('COMMIT');
    console.log('mode: apply');
    console.log(`missing projections before: ${missingCount}`);
    console.log('missing projections after: 0');
    console.log(`backfilled outbound line region projections: ${inserted.rowCount}`);
  }
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
