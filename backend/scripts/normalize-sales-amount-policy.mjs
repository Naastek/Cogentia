#!/usr/bin/env node
import { access, open } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const { Client } = pg;
const apply = process.argv.includes('--apply');
const databaseUrl = process.env.DATABASE_URL;
const verifiedBackup = process.env.VERIFIED_POSTGRES_BACKUP;
const hasDiscreteConnection = Boolean(process.env.PGHOST && process.env.PGUSER && process.env.PGDATABASE);

if (!databaseUrl && !hasDiscreteConnection) {
  console.error('Set DATABASE_URL or the discrete PGHOST, PGUSER, PGPASSWORD and PGDATABASE variables.');
  process.exit(2);
}

async function requireVerifiedBackup() {
  if (!apply) return;
  if (process.env.CONFIRM_SALES_AMOUNT_POLICY_REPAIR !== 'YES') {
    console.error('Set CONFIRM_SALES_AMOUNT_POLICY_REPAIR=YES to apply the repair.');
    process.exit(2);
  }
  if (!verifiedBackup) {
    console.error('Set VERIFIED_POSTGRES_BACKUP to the pg_dump -Fc file already checked with pg_restore --list.');
    process.exit(2);
  }
  await access(verifiedBackup).catch(() => {
    console.error(`Verified backup does not exist: ${verifiedBackup}`);
    process.exit(2);
  });
  const handle = await open(verifiedBackup, 'r');
  try {
    const header = Buffer.alloc(5);
    await handle.read(header, 0, header.length, 0);
    if (header.toString('ascii') !== 'PGDMP') {
      console.error('VERIFIED_POSTGRES_BACKUP is not a PostgreSQL custom-format pg_dump archive.');
      process.exit(2);
    }
  } finally {
    await handle.close();
  }
  const pgRestore = spawnSync(process.env.PG_RESTORE_BIN || 'pg_restore', ['--list', verifiedBackup], {
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe']
  });
  if (pgRestore.error || pgRestore.status !== 0) {
    console.error(`pg_restore --list failed for VERIFIED_POSTGRES_BACKUP: ${pgRestore.stderr || pgRestore.error?.message || 'unknown error'}`);
    process.exit(2);
  }
}

await requireVerifiedBackup();

const client = new Client(databaseUrl ? { connectionString: databaseUrl } : undefined);
await client.connect();

const amountBearing = `(data_json ? 'sourceAmountCents' OR data_json ? 'sourceAmountField')`;
const legacyLine = `data_json ->> 'amountGranularity' = 'line' AND ${amountBearing}`;
const identityReady = `warehouse_id IS NOT NULL AND TRIM(warehouse_id) <> ''
  AND shop_id IS NOT NULL AND TRIM(shop_id) <> ''
  AND order_no IS NOT NULL AND TRIM(order_no) <> ''
  AND express_no IS NOT NULL AND TRIM(express_no) <> ''`;
const amountReady = `COALESCE(data_json ->> 'sourceAmountField', '') <> ''
  AND COALESCE(data_json ->> 'sourceAmountCents', '') ~ '^[0-9]+$'
  AND (data_json ->> 'sourceAmountCents')::numeric <= 9007199254740991`;
const groupColumns = `warehouse_id, shop_id, LOWER(TRIM(order_no)), LOWER(TRIM(express_no))`;
const groupJoin = `candidate.warehouse_id = grouped.warehouse_id
  AND candidate.shop_id = grouped.shop_id
  AND LOWER(TRIM(candidate.order_no)) = grouped.order_key
  AND LOWER(TRIM(candidate.express_no)) = grouped.express_key`;

async function scalar(sql) {
  return Number((await client.query(sql)).rows[0]?.count ?? 0);
}

try {
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('normalize-sales-amount-policy', 0))");
  await client.query(`LOCK TABLE warehouse_outbound_lines, warehouse_sales_rules,
    import_template_versions, warehouse_outbound_import_batches IN SHARE ROW EXCLUSIVE MODE`);

  const unresolved = {
    invalidLegacyRows: await scalar(`SELECT COUNT(*)::integer AS count FROM warehouse_outbound_lines
      WHERE ${legacyLine} AND NOT (${identityReady} AND ${amountReady})`),
    invalidPackageRows: await scalar(`SELECT COUNT(*)::integer AS count FROM warehouse_outbound_lines
      WHERE data_json ->> 'amountGranularity' = 'package'
        AND NOT (${identityReady} AND ${amountReady})`),
    unknownGranularityRows: await scalar(`SELECT COUNT(*)::integer AS count FROM warehouse_outbound_lines
      WHERE ${amountBearing} AND COALESCE(data_json ->> 'amountGranularity', '') NOT IN ('line', 'package')`),
    mixedGranularityGroups: await scalar(`SELECT COUNT(*)::integer AS count FROM (
      SELECT ${groupColumns}
      FROM warehouse_outbound_lines
      WHERE ${amountBearing} AND ${identityReady} AND ${amountReady}
      GROUP BY ${groupColumns}
      HAVING BOOL_OR(data_json ->> 'amountGranularity' = 'line')
         AND BOOL_OR(data_json ->> 'amountGranularity' = 'package')
    ) groups`),
    overflowLegacyGroups: await scalar(`SELECT COUNT(*)::integer AS count FROM (
      SELECT ${groupColumns}
      FROM warehouse_outbound_lines
      WHERE ${legacyLine} AND ${identityReady} AND ${amountReady}
      GROUP BY ${groupColumns}
      HAVING SUM((data_json ->> 'sourceAmountCents')::numeric) > 9007199254740991
    ) groups`),
    conflictingPackageGroups: await scalar(`SELECT COUNT(*)::integer AS count FROM (
      SELECT ${groupColumns}
      FROM warehouse_outbound_lines
      WHERE data_json ->> 'amountGranularity' = 'package' AND ${amountBearing} AND ${identityReady} AND ${amountReady}
      GROUP BY ${groupColumns}
      HAVING COUNT(DISTINCT data_json ->> 'sourceAmountCents') > 1
    ) groups`)
  };

  const counts = {
    legacyLineRows: await scalar(`SELECT COUNT(*)::integer AS count FROM warehouse_outbound_lines WHERE ${legacyLine}`),
    warehouseSalesRules: await scalar(`SELECT COUNT(*)::integer AS count FROM warehouse_sales_rules
      WHERE amount_granularity <> 'package' OR COALESCE(data_json ->> 'amountGranularity', '') <> 'package'`),
    importTemplateVersions: await scalar(`SELECT COUNT(*)::integer AS count FROM import_template_versions
      WHERE import_kind = 'outbound' AND COALESCE(data_json ->> 'amountGranularity', '') <> 'package'`),
    outboundImportBatches: await scalar(`SELECT COUNT(*)::integer AS count FROM warehouse_outbound_import_batches
      WHERE jsonb_typeof(data_json -> 'mappingSnapshot') = 'object'
        AND COALESCE(data_json #>> '{mappingSnapshot,amountGranularity}', '') <> 'package'`)
  };

  console.info(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', counts, unresolved }, null, 2));
  const unresolvedTotal = Object.values(unresolved).reduce((total, count) => total + count, 0);
  if (!apply) {
    await client.query('ROLLBACK');
    console.info(unresolvedTotal === 0
      ? 'Dry run only. Re-run with --apply after a verified backup.'
      : 'Dry run found records that cannot be normalized safely. Resolve them before --apply.');
    process.exitCode = unresolvedTotal === 0 ? 0 : 3;
  } else {
    if (unresolvedTotal > 0) {
      throw new Error('Refusing sales amount normalization because unresolved or conflicting historical records exist.');
    }

    const normalizedLines = await client.query(`WITH grouped AS (
      SELECT warehouse_id, shop_id,
        LOWER(TRIM(order_no)) AS order_key,
        LOWER(TRIM(express_no)) AS express_key,
        SUM((data_json ->> 'sourceAmountCents')::bigint) AS package_amount_cents
      FROM warehouse_outbound_lines
      WHERE ${legacyLine} AND ${identityReady} AND ${amountReady}
      GROUP BY ${groupColumns}
    )
    UPDATE warehouse_outbound_lines candidate
    SET data_json = jsonb_set(
      jsonb_set(
        jsonb_set(
          jsonb_set(candidate.data_json, '{legacyAmountGranularity}', '"line"'::jsonb, true),
          '{legacySourceAmountCents}', to_jsonb((candidate.data_json ->> 'sourceAmountCents')::bigint), true),
        '{sourceAmountCents}', to_jsonb(grouped.package_amount_cents), true),
      '{amountGranularity}', '"package"'::jsonb, true)
    FROM grouped
    WHERE ${groupJoin}
      AND candidate.data_json ->> 'amountGranularity' = 'line'
      AND (candidate.data_json ? 'sourceAmountCents' OR candidate.data_json ? 'sourceAmountField')
      AND candidate.warehouse_id IS NOT NULL AND TRIM(candidate.warehouse_id) <> ''
      AND candidate.shop_id IS NOT NULL AND TRIM(candidate.shop_id) <> ''
      AND candidate.order_no IS NOT NULL AND TRIM(candidate.order_no) <> ''
      AND candidate.express_no IS NOT NULL AND TRIM(candidate.express_no) <> ''
      AND COALESCE(candidate.data_json ->> 'sourceAmountField', '') <> ''
      AND COALESCE(candidate.data_json ->> 'sourceAmountCents', '') ~ '^[0-9]+$'
      AND (candidate.data_json ->> 'sourceAmountCents')::numeric <= 9007199254740991`);

    const rules = await client.query(`UPDATE warehouse_sales_rules
      SET amount_granularity = 'package',
          data_json = jsonb_set(
            CASE WHEN COALESCE(data_json ->> 'amountGranularity', '') NOT IN ('', 'package')
              THEN jsonb_set(data_json, '{legacyAmountGranularity}', to_jsonb(data_json ->> 'amountGranularity'), true)
              ELSE data_json END,
            '{amountGranularity}', '"package"'::jsonb, true),
          updated_at = CURRENT_TIMESTAMP
      WHERE amount_granularity <> 'package' OR COALESCE(data_json ->> 'amountGranularity', '') <> 'package'`);
    const templates = await client.query(`UPDATE import_template_versions
      SET data_json = jsonb_set(
        CASE WHEN COALESCE(data_json ->> 'amountGranularity', '') NOT IN ('', 'package')
          THEN jsonb_set(data_json, '{legacyAmountGranularity}', to_jsonb(data_json ->> 'amountGranularity'), true)
          ELSE data_json END,
        '{amountGranularity}', '"package"'::jsonb, true)
      WHERE import_kind = 'outbound' AND COALESCE(data_json ->> 'amountGranularity', '') <> 'package'`);
    const batches = await client.query(`UPDATE warehouse_outbound_import_batches
      SET data_json = jsonb_set(
        CASE WHEN COALESCE(data_json #>> '{mappingSnapshot,amountGranularity}', '') NOT IN ('', 'package')
          THEN jsonb_set(data_json, '{mappingSnapshot,legacyAmountGranularity}', to_jsonb(data_json #>> '{mappingSnapshot,amountGranularity}'), true)
          ELSE data_json END,
        '{mappingSnapshot,amountGranularity}', '"package"'::jsonb, true)
      WHERE jsonb_typeof(data_json -> 'mappingSnapshot') = 'object'
        AND COALESCE(data_json #>> '{mappingSnapshot,amountGranularity}', '') <> 'package'`);

    const changed = {
      warehouseOutboundLines: normalizedLines.rowCount ?? 0,
      warehouseSalesRules: rules.rowCount ?? 0,
      importTemplateVersions: templates.rowCount ?? 0,
      outboundImportBatches: batches.rowCount ?? 0
    };
    await client.query(
      `INSERT INTO audit_logs (id, at, operator, action, target, data_json)
       VALUES ('AUDIT-SALES-AMOUNT-' || md5(clock_timestamp()::text || random()::text), CURRENT_TIMESTAMP,
         'system-maintenance', '统一销售金额计算口径', '出库金额快照与配置', $1::jsonb)`,
      [JSON.stringify({ policy: 'package', verifiedBackup, changed })]
    );
    await client.query('COMMIT');
    console.info(JSON.stringify({ status: 'applied', changed }, null, 2));
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
