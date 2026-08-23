#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { isApplyRequested, requireApplySafety } from './maintenance-safety.mjs';

const { Client } = pg;
const apply = isApplyRequested();
const databaseUrl = process.env.DATABASE_URL;
const discreteKeys = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
const missingDiscreteKeys = discreteKeys.filter((key) => !process.env[key]);
const pendingStatusBackfillCodes = Array.from(new Set(
  (process.env.PENDING_STATUS_BACKFILL_CODES || '')
    .split(',')
    .map((code) => code.trim().toLocaleUpperCase())
    .filter(Boolean)
)).sort();
const expectedPendingStatusBackfillCount = Number(process.env.EXPECTED_PENDING_STATUS_BACKFILL_COUNT || 0);

if (!databaseUrl && missingDiscreteKeys.length > 0) {
  console.error(`Set DATABASE_URL or complete PostgreSQL connection variables; missing: ${missingDiscreteKeys.join(', ')}.`);
  process.exit(2);
}

await requireApplySafety({ apply, confirmationVariable: 'CONFIRM_PENDING_GOODS_REPAIR' });
if (pendingStatusBackfillCodes.length > 0
  && (!Number.isInteger(expectedPendingStatusBackfillCount)
    || expectedPendingStatusBackfillCount !== pendingStatusBackfillCodes.length)) {
  console.error('EXPECTED_PENDING_STATUS_BACKFILL_COUNT must equal the number of explicit PENDING_STATUS_BACKFILL_CODES.');
  process.exit(2);
}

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

async function codeReferenceCount(code) {
  const result = await client.query(
    `SELECT
       (SELECT COUNT(*) FROM channel_quotes WHERE sales_unit_code = $1) +
       (SELECT COUNT(*) FROM sales_orders WHERE sales_unit_code = $1) +
       (SELECT COUNT(*) FROM owner_assignment_rules WHERE sales_unit_code = $1) +
       (SELECT COUNT(*) FROM quote_history WHERE data_json ->> 'salesUnitCode' = $1)
       AS count`,
    [code]
  );
  return Number(result.rows[0]?.count ?? 0);
}

async function targetGoodsForCode(legacyId, goodsCode) {
  return (await client.query(
    `SELECT 'sales_units' AS table_name, id, sales_unit_code
       FROM sales_units
      WHERE upper(sales_unit_code) = upper($1)
        AND status NOT IN ('archived', '已归档')
     UNION ALL
     SELECT 'sales_units_optional' AS table_name, id, sales_unit_code
       FROM sales_units_optional
      WHERE id <> $2
        AND upper(sales_unit_code) = upper($1)
        AND status NOT IN ('archived', '已归档')
     ORDER BY id`,
    [goodsCode, legacyId]
  )).rows;
}

async function audit(candidate, action, details) {
  await client.query(
    `INSERT INTO audit_logs (id, at, operator, action, target, data_json, session_jti)
     VALUES ($1, CURRENT_TIMESTAMP, $2, $3, $4, $5::jsonb, NULL)`,
    [
      `AUDIT-${randomUUID()}`,
      'system-maintenance',
      '修正历史待维护货品',
      `货品 ${candidate.shipping_code}`,
      JSON.stringify({ action, legacySalesUnitId: candidate.id, goodsCode: candidate.shipping_code, ...details })
    ]
  );
}

await client.connect();
try {
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('repair-legacy-pending-goods', 0))");
  const activeEcommerceManagers = (await client.query(
    `SELECT users.id, users.name
       FROM users
       JOIN roles ON roles.id = users.role_id
      WHERE users.status = '启用'
        AND roles.id = 'ecommerce_manager'
        AND COALESCE(roles.data_json ->> 'status', '启用') = '启用'
      ORDER BY users.id`
  )).rows;
  const pendingGoodsOwner = activeEcommerceManagers.length === 1
    ? `${activeEcommerceManagers[0].id} / ${activeEcommerceManagers[0].name}`
    : '';

  const ambiguousMappings = (await client.query(
    `SELECT legacy.id, COUNT(mapping.id)::integer AS mapping_count
       FROM sales_units_optional legacy
       JOIN sales_unit_warehouse_codes mapping ON mapping.sales_unit_id = legacy.id
      WHERE legacy.status NOT IN ('archived', '已归档')
        AND legacy.sales_unit_code = legacy.id
        AND legacy.id ~ '^SU-[A-F0-9]{8}$'
        AND upper(mapping.shipping_code) <> upper(legacy.sales_unit_code)
      GROUP BY legacy.id
     HAVING COUNT(mapping.id) <> 1`
  )).rows;
  if (ambiguousMappings.length > 0) {
    throw new Error(`Legacy pending goods have ambiguous warehouse-code mappings: ${ambiguousMappings.map((row) => row.id).join(', ')}`);
  }

  const candidates = (await client.query(
    `SELECT legacy.id,
            legacy.sales_unit_code,
            legacy.status,
            legacy.data_json,
            mapping.id AS mapping_id,
            mapping.shipping_code,
            mapping.product_name,
            mapping.warehouse_id
       FROM sales_units_optional legacy
       JOIN sales_unit_warehouse_codes mapping ON mapping.sales_unit_id = legacy.id
      WHERE legacy.status NOT IN ('archived', '已归档')
        AND legacy.sales_unit_code = legacy.id
        AND legacy.id ~ '^SU-[A-F0-9]{8}$'
        AND upper(mapping.shipping_code) <> upper(legacy.sales_unit_code)
      ORDER BY legacy.id
      FOR UPDATE OF legacy, mapping`
  )).rows;

  let mergedCount = 0;
  let repairedCount = 0;
  for (const candidate of candidates) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit-code:${candidate.shipping_code.toLocaleUpperCase()}`]);
    const componentCount = Number((await client.query(
      'SELECT COUNT(*) AS count FROM sales_unit_components WHERE sales_unit_id = $1',
      [candidate.id]
    )).rows[0]?.count ?? 0);
    if (componentCount > 0) {
      throw new Error(`Legacy optional goods unexpectedly has components: ${candidate.id}`);
    }
    const businessReferences = await codeReferenceCount(candidate.sales_unit_code);
    if (businessReferences > 0) {
      throw new Error(`Legacy goods has code-based business references and requires manual review: ${candidate.id}`);
    }

    const targets = await targetGoodsForCode(candidate.id, candidate.shipping_code);
    if (targets.length > 1) {
      throw new Error(`Goods code resolves to multiple active goods: ${candidate.shipping_code}`);
    }

    if (targets.length === 1) {
      const target = targets[0];
      if (!apply) {
        mergedCount += 1;
        console.log(`${candidate.id}: would merge into ${candidate.shipping_code}`);
        continue;
      }
      await client.query(`SELECT id FROM ${target.table_name} WHERE id = $1 FOR UPDATE`, [target.id]);
      const mappingResult = await client.query(
        `UPDATE sales_unit_warehouse_codes
            SET sales_unit_id = $1,
                data_json = jsonb_set(COALESCE(data_json, '{}'::jsonb), '{salesUnitId}', to_jsonb($1::text), true),
                updated_at = CURRENT_TIMESTAMP
          WHERE sales_unit_id = $2`,
        [target.id, candidate.id]
      );
      const outboundResult = await client.query(
        'UPDATE warehouse_outbound_lines SET sales_unit_id = $1 WHERE sales_unit_id = $2',
        [target.id, candidate.id]
      );
      const postedResult = await client.query(
        'UPDATE posted_sales_lines SET sales_unit_id = $1, updated_at = CURRENT_TIMESTAMP WHERE sales_unit_id = $2',
        [target.id, candidate.id]
      );
      const dealerPriceResult = await client.query(
        'UPDATE dealer_price_versions SET sales_unit_id = $1, updated_at = CURRENT_TIMESTAMP WHERE sales_unit_id = $2',
        [target.id, candidate.id]
      );
      const legacyData = {
        ...record(candidate.data_json, `${candidate.id}.data_json`),
        status: '已归档',
        mergedIntoSalesUnitId: target.id,
        mergedIntoGoodsCode: candidate.shipping_code,
        mergedAt: new Date().toISOString(),
        archivedBy: 'system-maintenance'
      };
      await client.query(
        `UPDATE sales_units_optional
            SET status = '已归档', data_json = $1::jsonb, updated_at = CURRENT_TIMESTAMP
          WHERE id = $2`,
        [JSON.stringify(legacyData), candidate.id]
      );
      await audit(candidate, 'merged', {
        targetSalesUnitId: target.id,
        relinkedWarehouseCodes: mappingResult.rowCount,
        relinkedOutboundLines: outboundResult.rowCount,
        relinkedPostedLines: postedResult.rowCount,
        relinkedDealerPrices: dealerPriceResult.rowCount
      });
      mergedCount += 1;
      console.log(`${candidate.id}: merged into ${candidate.shipping_code}`);
      continue;
    }

    if (!apply) {
      repairedCount += 1;
      console.log(`${candidate.id}: would repair as ${candidate.shipping_code}`);
      continue;
    }
    const legacyData = {
      ...record(candidate.data_json, `${candidate.id}.data_json`),
      salesUnitId: candidate.id,
      salesUnitCode: candidate.shipping_code,
      name: candidate.product_name,
      productId: '',
      productCode: '',
      productName: '',
      components: [],
      componentsSummary: '',
      owner: pendingGoodsOwner,
      listingStatus: '停用',
      status: '停用',
      codeReviewStatus: 'pending',
      codeReviewLabel: '待校正货品编号与组成产品',
      importedSourceCode: candidate.shipping_code,
      importedWarehouseId: candidate.warehouse_id,
      createdFrom: 'legacy_warehouse_code_repair'
    };
    await client.query(
      `UPDATE sales_units_optional
          SET sales_unit_code = $1,
              status = '停用',
              data_json = $2::jsonb,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $3`,
      [candidate.shipping_code, JSON.stringify(legacyData), candidate.id]
    );
    await client.query(
      `UPDATE sales_unit_warehouse_codes
          SET product_name = $1,
              data_json = jsonb_set(
                jsonb_set(COALESCE(data_json, '{}'::jsonb), '{salesUnitId}', to_jsonb($2::text), true),
                '{reviewStatus}',
                '"pending"'::jsonb,
                true
              ),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $3`,
      [candidate.product_name, candidate.id, candidate.mapping_id]
    );
    await audit(candidate, 'repaired_pending', { salesUnitId: candidate.id });
    repairedCount += 1;
    console.log(`${candidate.id}: repaired as ${candidate.shipping_code}`);
  }

  let missingStatusCandidates = [];
  if (pendingStatusBackfillCodes.length > 0) {
    // Match the application's sales-unit edit lock order before validating the exact,
    // operator-supplied historical set. This branch intentionally cannot discover
    // candidates on its own: an explicit allowlist and expected count are required.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('sales-unit-warehouse-code-import', 0))");
    const targetIds = (await client.query(
      `SELECT id
         FROM sales_units_optional
        WHERE upper(sales_unit_code) = ANY($1::text[])
        ORDER BY id`,
      [pendingStatusBackfillCodes]
    )).rows.map((row) => row.id);
    for (const id of targetIds) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit:${id}`]);
    }
    for (const code of pendingStatusBackfillCodes) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit-code:${code}`]);
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit-warehouse-code:${code}`]);
    }
    const explicitTargets = (await client.query(
      `SELECT legacy.id,
              legacy.sales_unit_code,
              legacy.sales_unit_code AS shipping_code,
              legacy.status,
              legacy.product_id,
              legacy.data_json,
              mapping.id AS mapping_id,
              mapping.shipping_code AS mapping_shipping_code,
              mapping.status AS mapping_status,
              (SELECT COUNT(*)::integer
                 FROM sales_unit_components component
                WHERE component.sales_unit_id = legacy.id) AS component_count
         FROM sales_units_optional legacy
         JOIN sales_unit_warehouse_codes mapping ON mapping.sales_unit_id = legacy.id
        WHERE upper(legacy.sales_unit_code) = ANY($1::text[])
          AND mapping.status NOT IN ('archived', '已归档')
        ORDER BY legacy.sales_unit_code, mapping.id
        FOR UPDATE OF legacy, mapping`,
      [pendingStatusBackfillCodes]
    )).rows;
    const resolvedCodes = explicitTargets.map((row) => row.sales_unit_code.toLocaleUpperCase());
    const uniqueResolvedCodes = new Set(resolvedCodes);
    const invalidTargets = explicitTargets.filter((row) => row.status !== '停用'
      || row.product_id
      || Number(row.component_count) !== 0
      || row.mapping_shipping_code.toLocaleUpperCase() !== row.sales_unit_code.toLocaleUpperCase()
      || !['', 'pending'].includes(String(record(row.data_json, `${row.id}.data_json`).codeReviewStatus || '')));
    if (explicitTargets.length !== expectedPendingStatusBackfillCount
      || uniqueResolvedCodes.size !== expectedPendingStatusBackfillCount
      || pendingStatusBackfillCodes.some((code) => !uniqueResolvedCodes.has(code))
      || invalidTargets.length > 0) {
      throw new Error(`Explicit pending-status backfill set failed validation; expected ${expectedPendingStatusBackfillCount}, resolved ${explicitTargets.length}, invalid ${invalidTargets.map((row) => row.sales_unit_code).join(', ') || 'none'}.`);
    }
    missingStatusCandidates = explicitTargets.filter((row) => !record(row.data_json, `${row.id}.data_json`).codeReviewStatus);
  }

  let statusBackfillCount = 0;
  for (const candidate of missingStatusCandidates) {
    if (!apply) {
      statusBackfillCount += 1;
      console.log(`${candidate.id}: would backfill pending status for ${candidate.sales_unit_code}`);
      continue;
    }
    const currentData = record(candidate.data_json, `${candidate.id}.data_json`);
    const repairedData = {
      ...currentData,
      codeReviewStatus: 'pending',
      codeReviewLabel: '待校正货品编号与组成产品'
    };
    await client.query(
      `UPDATE sales_units_optional
          SET data_json = $1::jsonb,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $2`,
      [JSON.stringify(repairedData), candidate.id]
    );
    const mappingResult = await client.query(
      `UPDATE sales_unit_warehouse_codes
          SET data_json = jsonb_set(
                COALESCE(data_json, '{}'::jsonb),
                '{reviewStatus}',
                '"pending"'::jsonb,
                true
              ),
              updated_at = CURRENT_TIMESTAMP
        WHERE sales_unit_id = $1
          AND status NOT IN ('archived', '已归档')`,
      [candidate.id]
    );
    await audit(candidate, 'backfilled_pending_status', { updatedWarehouseCodeMappings: mappingResult.rowCount });
    statusBackfillCount += 1;
    console.log(`${candidate.id}: backfilled pending status for ${candidate.sales_unit_code}`);
  }

  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);
  console.log(`legacy candidates before: ${candidates.length}`);
  console.log(`pending-status candidates before: ${missingStatusCandidates.length}`);
  console.log(`repair candidates after: ${apply ? 0 : candidates.length + missingStatusCandidates.length}`);
  if (candidates.length === 0 && missingStatusCandidates.length === 0) {
    console.log('all legacy pending goods already current');
  } else {
    const verb = apply ? '' : 'would be ';
    console.log(`${verb}merged into existing goods: ${mergedCount}`);
    console.log(`${verb}repaired as pending goods: ${repairedCount}`);
    console.log(`${verb}backfilled missing pending status: ${statusBackfillCount}`);
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
