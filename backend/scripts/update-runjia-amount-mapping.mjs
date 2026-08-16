#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { access, open } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const { Client } = pg;
const apply = process.argv.includes('--apply');
const databaseUrl = process.env.DATABASE_URL;
const verifiedBackup = process.env.VERIFIED_POSTGRES_BACKUP;
const hasDiscreteConnection = Boolean(process.env.PGHOST && process.env.PGUSER && process.env.PGDATABASE);
const warehouseId = 'WH-AH-CZ';
const previousAmountField = '货品成交总价';
const nextAmountField = '订单支付金额';
const previousOrderField = '订单编号';
const nextOrderField = '原始单号';
const currentIdentityFields = {
  systemOrderNo: '订单编号',
  sourceSubOrderNo: '原始子订单号',
  skuCode: '货品编号'
};
const recognizedLegacyIdentityFields = {
  systemOrderNo: '原始单号',
  sourceSubOrderNo: '子单原始单号',
  skuCode: '货品编号'
};

if (!databaseUrl && !hasDiscreteConnection) {
  console.error('Set DATABASE_URL or the discrete PGHOST, PGUSER, PGPASSWORD and PGDATABASE variables.');
  process.exit(2);
}

async function requireVerifiedBackup() {
  if (!apply) return;
  if (process.env.CONFIRM_RUNJIA_AMOUNT_MAPPING_UPDATE !== 'YES') {
    console.error('Set CONFIRM_RUNJIA_AMOUNT_MAPPING_UPDATE=YES to apply the mapping update.');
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
    encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe']
  });
  if (pgRestore.error || pgRestore.status !== 0) {
    console.error(`pg_restore --list failed: ${pgRestore.stderr || pgRestore.error?.message || 'unknown error'}`);
    process.exit(2);
  }
}

function object(value, label) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} has an invalid JSON shape.`);
  }
  return parsed;
}

await requireVerifiedBackup();
const client = new Client(databaseUrl ? { connectionString: databaseUrl } : undefined);
await client.connect();

try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-import-template:${warehouseId}:outbound`]);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-sales-rule:${warehouseId}:runjia_chuzhou`]);
  const current = (await client.query(
    `SELECT binding.template_id, binding.binding_version, template.template_key,
            template.version_no, template.data_json
       FROM warehouse_import_template_bindings binding
       JOIN import_template_versions template ON template.id = binding.template_id
      WHERE binding.warehouse_id = $1 AND binding.import_kind = 'outbound'
      FOR UPDATE OF binding`,
    [warehouseId]
  )).rows[0];
  if (!current) throw new Error(`No current outbound template binding exists for ${warehouseId}.`);

  const template = object(current.data_json, `${current.template_id}.data_json`);
  const fields = object(template.fields, `${current.template_id}.fields`);
  const currentAmountField = String(fields.salesAmount || '').trim();
  if (template.legacyTemplateType !== 'runjia_chuzhou') {
    throw new Error(`Current ${warehouseId} template is not a Runjia outbound template.`);
  }
  if (currentAmountField !== previousAmountField && currentAmountField !== nextAmountField) {
    throw new Error(`Refusing to overwrite customized salesAmount mapping "${currentAmountField || '(blank)'}".`);
  }
  const matchesIdentity = (expected) => Object.entries(expected)
    .every(([key, header]) => String(fields[key] || '').trim() === header);
  const usesCurrentIdentity = matchesIdentity(currentIdentityFields);
  const usesRecognizedLegacyIdentity = matchesIdentity(recognizedLegacyIdentityFields);
  if (!usesCurrentIdentity && !usesRecognizedLegacyIdentity) {
    throw new Error('Refusing to overwrite a customized Runjia identity mapping; update this template explicitly in the UI.');
  }
  const mappingNeedsUpdate = currentAmountField === previousAmountField;
  const sheetNeedsUpdate = String(template.sheetName || '').trim() === '原档';
  const identityNeedsUpdate = usesRecognizedLegacyIdentity;
  const orderFieldNeedsUpdate = String(fields.orderNo || '').trim() === previousOrderField;
  const templateNeedsUpdate = mappingNeedsUpdate || sheetNeedsUpdate || identityNeedsUpdate || orderFieldNeedsUpdate;
  const ruleBreakpoints = (await client.query(
    `SELECT DISTINCT ON (effective_from) id, effective_from, version_no, status, data_json
      FROM warehouse_sales_rules
      WHERE warehouse_id = $1
        AND template_type = 'runjia_chuzhou'
        AND status = 'active'
      ORDER BY effective_from, version_no DESC, created_at DESC, id DESC`,
    [warehouseId]
  )).rows.filter((row) => {
    const rule = object(row.data_json, `${row.id}.data_json`);
    return String(rule.amountField || '').trim() === previousAmountField;
  });
  if (!templateNeedsUpdate && ruleBreakpoints.length === 0) {
    await client.query('ROLLBACK');
    console.info(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', status: 'already-current', warehouseId, templateId: current.template_id, amountField: currentAmountField }, null, 2));
  } else {
    const columns = Array.isArray(template.columns) ? template.columns.map((column) => String(column)) : [];
    const nextColumns = columns.includes(nextAmountField)
      ? columns
      : columns.flatMap((column) => column === previousAmountField ? [column, nextAmountField] : [column]);
    if (!nextColumns.includes(nextAmountField)) nextColumns.push(nextAmountField);
    for (const header of Object.values(currentIdentityFields)) {
      if (!nextColumns.includes(header)) nextColumns.push(header);
    }
    const nextVersion = templateNeedsUpdate ? Number((await client.query(
      'SELECT COALESCE(MAX(version_no), 0) + 1 AS version FROM import_template_versions WHERE template_key = $1',
      [current.template_key]
    )).rows[0]?.version ?? 0) : Number(current.version_no);
    const nextTemplateId = templateNeedsUpdate ? `${current.template_key}-V${nextVersion}` : current.template_id;
    const createdAt = new Date().toISOString();
    const nextFields = {
      ...fields,
      ...currentIdentityFields,
      ...(orderFieldNeedsUpdate ? { orderNo: nextOrderField } : {}),
      salesAmount: nextAmountField
    };
    const mappedHeaders = Object.values(nextFields).map((header) => String(header || '').trim()).filter(Boolean);
    if (new Set(mappedHeaders).size !== mappedHeaders.length) {
      throw new Error('Refusing to write a Runjia template with one XLSX column mapped to multiple system fields.');
    }
    const nextTemplate = {
      ...template,
      id: nextTemplateId,
      version: nextVersion,
      sheetName: sheetNeedsUpdate ? 'Sheet1' : template.sheetName,
      columns: nextColumns,
      fields: nextFields,
      createdAt,
      createdBy: 'system-maintenance'
    };
    const plan = {
      mode: apply ? 'apply' : 'dry-run', warehouseId,
      currentTemplateId: current.template_id, nextTemplateId,
      currentBindingVersion: Number(current.binding_version),
      nextBindingVersion: Number(current.binding_version) + (templateNeedsUpdate ? 1 : 0),
      previousAmountField, nextAmountField,
      previousSheetName: template.sheetName,
      nextSheetName: nextTemplate.sheetName,
      identityFields: currentIdentityFields,
      previousOrderField: fields.orderNo,
      nextOrderField: nextFields.orderNo,
      salesRuleBreakpointsToVersion: ruleBreakpoints.map((rule) => ({ ruleId: rule.id, effectiveFrom: rule.effective_from }))
    };
    if (!apply) {
      await client.query('ROLLBACK');
      console.info(JSON.stringify(plan, null, 2));
      console.info('Dry run only. Re-run with --apply after a verified backup.');
    } else {
      if (templateNeedsUpdate) {
        await client.query(
          `INSERT INTO import_template_versions
           (id, template_key, version_no, name, import_kind, status, source_filename, sheet_name, header_row, data_json, created_by, created_at)
           VALUES ($1, $2, $3, $4, 'outbound', 'active', $5, $6, $7, $8::jsonb, 'system-maintenance', $9)`,
          [nextTemplateId, current.template_key, nextVersion, template.name, template.sourceFilename, nextTemplate.sheetName, template.headerRow, JSON.stringify(nextTemplate), createdAt]
        );
        const updated = await client.query(
          `UPDATE warehouse_import_template_bindings
              SET template_id = $1, binding_version = binding_version + 1,
                  updated_by = 'system-maintenance', updated_at = CURRENT_TIMESTAMP
            WHERE warehouse_id = $2 AND import_kind = 'outbound'
              AND template_id = $3 AND binding_version = $4`,
          [nextTemplateId, warehouseId, current.template_id, current.binding_version]
        );
        if (updated.rowCount !== 1) throw new Error('Current Runjia template binding changed during the update.');
      }
      let ruleVersion = Number((await client.query(
        `SELECT COALESCE(MAX(version_no), 0) AS version
           FROM warehouse_sales_rules
          WHERE warehouse_id = $1 AND template_type = 'runjia_chuzhou'`,
        [warehouseId]
      )).rows[0]?.version ?? 0);
      for (const previous of ruleBreakpoints) {
        ruleVersion += 1;
        const previousRule = object(previous.data_json, `${previous.id}.data_json`);
        const ruleId = `WSR-${randomUUID().slice(0, 12).toUpperCase()}`;
        const rule = {
          ...previousRule,
          id: ruleId,
          amountField: nextAmountField,
          amountGranularity: 'package',
          version: ruleVersion,
          createdAt,
          createdBy: 'system-maintenance',
          previousRuleId: previous.id
        };
        await client.query(
          `INSERT INTO warehouse_sales_rules
           (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json, created_at, updated_at)
           VALUES ($1, $2, 'runjia_chuzhou', $3, 'package', $4, $5, 'active', $6::jsonb, $7, $7)`,
          [ruleId, warehouseId, nextAmountField, previous.effective_from, ruleVersion, JSON.stringify(rule), createdAt]
        );
      }
      await client.query(
        `INSERT INTO audit_logs (id, at, operator, action, target, data_json)
         VALUES ($1, CURRENT_TIMESTAMP, 'system-maintenance', '修正润佳出库金额字段映射', $2, $3::jsonb)`,
        [`AUDIT-${randomUUID()}`, `${warehouseId} / outbound`, JSON.stringify({ ...plan, verifiedBackup })]
      );
      await client.query('COMMIT');
      console.info(JSON.stringify({ ...plan, status: 'applied' }, null, 2));
    }
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
