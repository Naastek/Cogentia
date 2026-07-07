import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join, basename } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

function isEnabled(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').toLowerCase());
}

function fingerprint(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
}

function shouldRedactField(fieldName) {
  const normalized = fieldName.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  const segments = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  const sensitiveSegments = new Set([
    'account',
    'address',
    'client',
    'code',
    'contact',
    'credential',
    'customer',
    'email',
    'hash',
    'id',
    'mobile',
    'name',
    'order',
    'password',
    'phone',
    'product',
    'role',
    'sales',
    'secret',
    'shipping',
    'sku',
    'supplier',
    'token',
    'user',
    'warehouse'
  ]);
  return segments.some((segment) => sensitiveSegments.has(segment));
}

function sanitizeRow(row) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => {
      if (!shouldRedactField(key) || value === null || value === undefined || value === '') {
        return [key, value];
      }
      return [key, `[redacted:${fingerprint(value)}]`];
    })
  );
}

function sanitizeFindings(findings, includeRawCandidates) {
  return findings.map((finding) => ({
    ...finding,
    rows: includeRawCandidates ? finding.rows : finding.rows.map(sanitizeRow)
  }));
}

function latestBackupPath() {
  const backupDir = resolve('backend/backups');
  if (!existsSync(backupDir)) {
    return undefined;
  }
  const candidates = readdirSync(backupDir)
    .filter((file) => /^staging-\d{8}-\d{6}\.sqlite$/.test(file))
    .sort();
  const latest = candidates.at(-1);
  return latest ? join(backupDir, latest) : undefined;
}

function openReadOnlyDatabase(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec('PRAGMA query_only = ON;');
  return db;
}

function all(db, sql, params = []) {
  return db.prepare(sql).all(...params).map((row) => ({ ...row }));
}

function get(db, sql, params = []) {
  const row = db.prepare(sql).get(...params);
  return row ? { ...row } : undefined;
}

function tableExists(db, tableName) {
  return Boolean(get(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [tableName]));
}

function tableHasColumn(db, tableName, columnName) {
  return all(db, `PRAGMA table_info(${tableName})`).some((column) => column.name === columnName);
}

function dataJsonTables(db) {
  return all(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .filter((row) => all(db, `PRAGMA table_info(${row.name})`).some((column) => column.name === 'data_json'))
    .map((row) => row.name);
}

function limitedRows(db, sql, params = []) {
  return all(db, `${sql} LIMIT 25`, params);
}

function buildFindings(db) {
  const findings = [];
  const push = (finding) => findings.push({ severity: 'Low', requiresConfirmation: true, ...finding });

  push({
    id: 'duplicate-product-code',
    title: 'Duplicate product_code values',
    impact: 'Product lookup, imports, and compatibility matching can become ambiguous.',
    dryRunSql: "SELECT upper(product_code) AS product_code_key, COUNT(*) AS row_count FROM products GROUP BY upper(product_code) HAVING COUNT(*) > 1;",
    rows: all(db, "SELECT upper(product_code) AS product_code_key, COUNT(*) AS row_count FROM products GROUP BY upper(product_code) HAVING COUNT(*) > 1")
  });

  push({
    id: 'duplicate-catalog-kind-code',
    title: 'Duplicate catalog option kind/code values',
    impact: 'Product catalog stable ID backfill and imports can skip ambiguous values.',
    dryRunSql: "SELECT kind, upper(code) AS code_key, COUNT(*) AS row_count FROM product_catalog_options GROUP BY kind, upper(code) HAVING COUNT(*) > 1;",
    rows: all(db, "SELECT kind, upper(code) AS code_key, COUNT(*) AS row_count FROM product_catalog_options GROUP BY kind, upper(code) HAVING COUNT(*) > 1")
  });

  push({
    id: 'duplicate-catalog-kind-name',
    title: 'Duplicate catalog option kind/name values',
    impact: 'Legacy name-based product catalog matching can become ambiguous.',
    dryRunSql: "SELECT kind, name, COUNT(*) AS row_count FROM product_catalog_options GROUP BY kind, name HAVING COUNT(*) > 1;",
    rows: all(db, "SELECT kind, name, COUNT(*) AS row_count FROM product_catalog_options GROUP BY kind, name HAVING COUNT(*) > 1")
  });

  push({
    id: 'duplicate-sales-unit-code',
    title: 'Duplicate sales unit codes across current and optional tables',
    impact: 'Quotes, sales orders, exports, and warehouse-code imports can map to the wrong sales unit.',
    dryRunSql:
      "WITH units AS (SELECT id, sales_unit_code, 'sales_units' AS source_table FROM sales_units UNION ALL SELECT id, sales_unit_code, 'sales_units_optional' AS source_table FROM sales_units_optional) SELECT upper(sales_unit_code) AS sales_unit_code_key, COUNT(*) AS row_count FROM units GROUP BY upper(sales_unit_code) HAVING COUNT(*) > 1;",
    rows: all(
      db,
      "WITH units AS (SELECT id, sales_unit_code, 'sales_units' AS source_table FROM sales_units UNION ALL SELECT id, sales_unit_code, 'sales_units_optional' AS source_table FROM sales_units_optional) SELECT upper(sales_unit_code) AS sales_unit_code_key, COUNT(*) AS row_count FROM units GROUP BY upper(sales_unit_code) HAVING COUNT(*) > 1"
    )
  });

  push({
    id: 'duplicate-warehouse-shipping-code',
    title: 'Duplicate warehouse shipping codes',
    impact: 'Warehouse code import refuses duplicate existing mappings and cannot update safely.',
    dryRunSql: "SELECT shipping_code, COUNT(*) AS row_count FROM sales_unit_warehouse_codes GROUP BY shipping_code HAVING COUNT(*) > 1;",
    rows: all(db, "SELECT shipping_code, COUNT(*) AS row_count FROM sales_unit_warehouse_codes GROUP BY shipping_code HAVING COUNT(*) > 1")
  });

  push({
    id: 'orphan-product-cost-versions',
    title: 'Cost versions without an existing product',
    impact: 'Cost history rows cannot be reached from product detail and should not be physically deleted without confirmation.',
    dryRunSql:
      "SELECT id, product_id, status FROM product_cost_versions WHERE product_id NOT IN (SELECT product_id FROM products) ORDER BY id;",
    rows: limitedRows(db, "SELECT id, product_id, status FROM product_cost_versions WHERE product_id NOT IN (SELECT product_id FROM products) ORDER BY id")
  });

  push({
    id: 'orphan-product-price-versions',
    title: 'Price versions without an existing product',
    impact: 'Price history rows cannot be reached from product detail and should not be physically deleted without confirmation.',
    dryRunSql:
      "SELECT id, product_id, status FROM product_price_versions WHERE product_id NOT IN (SELECT product_id FROM products) ORDER BY id;",
    rows: limitedRows(db, "SELECT id, product_id, status FROM product_price_versions WHERE product_id NOT IN (SELECT product_id FROM products) ORDER BY id")
  });

  push({
    id: 'overlapping-active-cost-versions',
    severity: 'High',
    title: 'Multiple active cost versions for the same product/date',
    impact: 'Current-cost selection can become ambiguous and pick the wrong active row.',
    dryRunSql:
      "SELECT product_id, effective_from, COALESCE(effective_to, '') AS effective_to, status, COUNT(*) AS row_count FROM product_cost_versions WHERE status = '已生效' GROUP BY product_id, effective_from, COALESCE(effective_to, ''), status HAVING COUNT(*) > 1 ORDER BY row_count DESC, product_id;",
    rows: all(
      db,
      "SELECT product_id, effective_from, COALESCE(effective_to, '') AS effective_to, status, COUNT(*) AS row_count FROM product_cost_versions WHERE status = '已生效' GROUP BY product_id, effective_from, COALESCE(effective_to, ''), status HAVING COUNT(*) > 1 ORDER BY row_count DESC, product_id"
    )
  });

  push({
    id: 'overlapping-active-price-versions',
    severity: 'High',
    title: 'Multiple active price versions for the same product/date',
    impact: 'Reference price and quote calculations can become ambiguous.',
    dryRunSql:
      "SELECT product_id, effective_from, COALESCE(effective_to, '') AS effective_to, status, COUNT(*) AS row_count FROM product_price_versions WHERE status = '已生效' GROUP BY product_id, effective_from, COALESCE(effective_to, ''), status HAVING COUNT(*) > 1 ORDER BY row_count DESC, product_id;",
    rows: all(
      db,
      "SELECT product_id, effective_from, COALESCE(effective_to, '') AS effective_to, status, COUNT(*) AS row_count FROM product_price_versions WHERE status = '已生效' GROUP BY product_id, effective_from, COALESCE(effective_to, ''), status HAVING COUNT(*) > 1 ORDER BY row_count DESC, product_id"
    )
  });

  push({
    id: 'products-with-cost-no-price',
    severity: 'Medium',
    title: 'Products with cost coverage but no price coverage',
    impact: 'May be intentional during rollout, but product detail and quote readiness can be incomplete.',
    dryRunSql:
      "SELECT p.product_id FROM products p WHERE EXISTS (SELECT 1 FROM product_cost_versions c WHERE c.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM product_price_versions v WHERE v.product_id = p.product_id) ORDER BY p.product_id;",
    rows: limitedRows(
      db,
      "SELECT p.product_id FROM products p WHERE EXISTS (SELECT 1 FROM product_cost_versions c WHERE c.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM product_price_versions v WHERE v.product_id = p.product_id) ORDER BY p.product_id"
    )
  });

  push({
    id: 'enabled-unreferenced-catalog-options',
    title: 'Enabled catalog options not referenced by current products',
    impact: 'Can create UI noise or false choices; may also be intentional seed/master data.',
    dryRunSql:
      "WITH referenced AS (SELECT DISTINCT o.id FROM product_catalog_options o JOIN products p ON ((o.kind = 'brands' AND o.name = json_extract(p.data_json, '$.brandName')) OR (o.kind = 'categories' AND o.name = json_extract(p.data_json, '$.category')) OR (o.kind = 'lifecycleStages' AND o.name = json_extract(p.data_json, '$.lifecycleStage')) OR (o.kind = 'specifications' AND o.name = json_extract(p.data_json, '$.specification')) OR (o.kind = 'productCodeSegments' AND o.name = json_extract(p.data_json, '$.productCodeSegment')))) SELECT o.kind, o.id, o.status FROM product_catalog_options o LEFT JOIN referenced r ON r.id = o.id WHERE r.id IS NULL AND o.status = '启用' ORDER BY o.kind, o.id;",
    rows: limitedRows(
      db,
      "WITH referenced AS (SELECT DISTINCT o.id FROM product_catalog_options o JOIN products p ON ((o.kind = 'brands' AND o.name = json_extract(p.data_json, '$.brandName')) OR (o.kind = 'categories' AND o.name = json_extract(p.data_json, '$.category')) OR (o.kind = 'lifecycleStages' AND o.name = json_extract(p.data_json, '$.lifecycleStage')) OR (o.kind = 'specifications' AND o.name = json_extract(p.data_json, '$.specification')) OR (o.kind = 'productCodeSegments' AND o.name = json_extract(p.data_json, '$.productCodeSegment')))) SELECT o.kind, o.id, o.status FROM product_catalog_options o LEFT JOIN referenced r ON r.id = o.id WHERE r.id IS NULL AND o.status = '启用' ORDER BY o.kind, o.id"
    )
  });

  push({
    id: 'orphan-sales-unit-components',
    title: 'Sales unit components with missing sales unit or product',
    impact: 'Sales-unit composition summaries can silently drop components.',
    dryRunSql:
      "SELECT component.id, component.sales_unit_id, component.product_id FROM sales_unit_components component LEFT JOIN sales_units unit ON unit.id = component.sales_unit_id LEFT JOIN products product ON product.product_id = component.product_id WHERE unit.id IS NULL OR product.product_id IS NULL ORDER BY component.id;",
    rows: limitedRows(
      db,
      "SELECT component.id, component.sales_unit_id, component.product_id FROM sales_unit_components component LEFT JOIN sales_units unit ON unit.id = component.sales_unit_id LEFT JOIN products product ON product.product_id = component.product_id WHERE unit.id IS NULL OR product.product_id IS NULL ORDER BY component.id"
    )
  });

  push({
    id: 'orphan-product-relations',
    title: 'Product relations with missing endpoint products',
    impact: 'Product detail related-products panels can show incomplete relation state.',
    dryRunSql:
      "SELECT relation.id, relation.product_id, relation.related_product_id FROM product_relations relation LEFT JOIN products left_product ON left_product.product_id = relation.product_id LEFT JOIN products right_product ON right_product.product_id = relation.related_product_id WHERE left_product.product_id IS NULL OR right_product.product_id IS NULL ORDER BY relation.id;",
    rows: limitedRows(
      db,
      "SELECT relation.id, relation.product_id, relation.related_product_id FROM product_relations relation LEFT JOIN products left_product ON left_product.product_id = relation.product_id LEFT JOIN products right_product ON right_product.product_id = relation.related_product_id WHERE left_product.product_id IS NULL OR right_product.product_id IS NULL ORDER BY relation.id"
    )
  });

  push({
    id: 'orphan-inventory-snapshots',
    title: 'Inventory snapshots with missing product or warehouse',
    impact: 'Inventory screens can display stock detached from active master data.',
    dryRunSql:
      "SELECT snapshot.id, snapshot.product_id, snapshot.warehouse_id, snapshot.status FROM inventory_snapshots snapshot LEFT JOIN products product ON product.product_id = snapshot.product_id LEFT JOIN warehouses warehouse ON warehouse.id = snapshot.warehouse_id WHERE product.product_id IS NULL OR warehouse.id IS NULL ORDER BY snapshot.id;",
    rows: limitedRows(
      db,
      "SELECT snapshot.id, snapshot.product_id, snapshot.warehouse_id, snapshot.status FROM inventory_snapshots snapshot LEFT JOIN products product ON product.product_id = snapshot.product_id LEFT JOIN warehouses warehouse ON warehouse.id = snapshot.warehouse_id WHERE product.product_id IS NULL OR warehouse.id IS NULL ORDER BY snapshot.id"
    )
  });

  push({
    id: 'warehouse-code-missing-targets',
    title: 'Warehouse-code mappings with missing warehouse or sales unit',
    impact: 'Warehouse-code import/export can misrepresent whether a code is matched.',
    dryRunSql:
      "SELECT mapping.id, mapping.shipping_code, mapping.warehouse_id, mapping.sales_unit_id, mapping.status FROM sales_unit_warehouse_codes mapping LEFT JOIN warehouses warehouse ON warehouse.id = mapping.warehouse_id LEFT JOIN sales_units unit ON unit.id = mapping.sales_unit_id LEFT JOIN sales_units_optional optional_unit ON optional_unit.id = mapping.sales_unit_id WHERE warehouse.id IS NULL OR (mapping.sales_unit_id IS NOT NULL AND unit.id IS NULL AND optional_unit.id IS NULL) ORDER BY mapping.id;",
    rows: limitedRows(
      db,
      "SELECT mapping.id, mapping.shipping_code, mapping.warehouse_id, mapping.sales_unit_id, mapping.status FROM sales_unit_warehouse_codes mapping LEFT JOIN warehouses warehouse ON warehouse.id = mapping.warehouse_id LEFT JOIN sales_units unit ON unit.id = mapping.sales_unit_id LEFT JOIN sales_units_optional optional_unit ON optional_unit.id = mapping.sales_unit_id WHERE warehouse.id IS NULL OR (mapping.sales_unit_id IS NOT NULL AND unit.id IS NULL AND optional_unit.id IS NULL) ORDER BY mapping.id"
    )
  });

  push({
    id: 'unmatched-sales-order-sales-unit-code',
    title: 'Sales orders whose sales_unit_code has no matching sales unit',
    impact: 'Sales dashboards and attribution screens can show orders that cannot drill into goods details.',
    dryRunSql:
      "SELECT order_no, sales_unit_code, settlement_month, status FROM sales_orders WHERE sales_unit_code <> '' AND upper(sales_unit_code) NOT IN (SELECT upper(sales_unit_code) FROM sales_units UNION SELECT upper(sales_unit_code) FROM sales_units_optional) ORDER BY settlement_month DESC, order_no;",
    rows: limitedRows(
      db,
      "SELECT order_no, sales_unit_code, settlement_month, status FROM sales_orders WHERE sales_unit_code <> '' AND upper(sales_unit_code) NOT IN (SELECT upper(sales_unit_code) FROM sales_units UNION SELECT upper(sales_unit_code) FROM sales_units_optional) ORDER BY settlement_month DESC, order_no"
    )
  });

  push({
    id: 'users-with-missing-role',
    severity: 'Medium',
    title: 'Users assigned to missing roles',
    impact: 'Affected users cannot resolve permissions correctly.',
    dryRunSql:
      "SELECT users.id, users.role_id, users.status FROM users LEFT JOIN roles ON roles.id = users.role_id WHERE roles.id IS NULL ORDER BY users.id;",
    rows: all(db, "SELECT users.id, users.role_id, users.status FROM users LEFT JOIN roles ON roles.id = users.role_id WHERE roles.id IS NULL ORDER BY users.id")
  });

  for (const tableName of dataJsonTables(db)) {
    push({
      id: `invalid-json-${tableName}`,
      severity: 'Medium',
      title: `Invalid data_json rows in ${tableName}`,
      impact: 'Repository JSON parsing can throw and break API responses.',
      dryRunSql: `SELECT COUNT(*) AS row_count FROM ${tableName} WHERE json_valid(data_json) = 0;`,
      rows: all(db, `SELECT COUNT(*) AS row_count FROM ${tableName} WHERE json_valid(data_json) = 0`).filter((row) => row.row_count > 0)
    });
  }

  push({
    id: 'archived-product-hard-delete-candidates',
    title: 'Archived products with no direct references',
    impact: 'Possible low-risk cleanup candidate, but product data is real business data and requires user confirmation.',
    dryRunSql:
      "SELECT product_id, status FROM products p WHERE status = '已归档' AND NOT EXISTS (SELECT 1 FROM product_cost_versions c WHERE c.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM product_price_versions v WHERE v.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM sales_units s WHERE s.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM sales_units_optional o WHERE o.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM sales_unit_components sc WHERE sc.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM inventory_snapshots i WHERE i.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM product_relations r WHERE r.product_id = p.product_id OR r.related_product_id = p.product_id) ORDER BY product_id;",
    rows: limitedRows(
      db,
      "SELECT product_id, status FROM products p WHERE status = '已归档' AND NOT EXISTS (SELECT 1 FROM product_cost_versions c WHERE c.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM product_price_versions v WHERE v.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM sales_units s WHERE s.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM sales_units_optional o WHERE o.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM sales_unit_components sc WHERE sc.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM inventory_snapshots i WHERE i.product_id = p.product_id) AND NOT EXISTS (SELECT 1 FROM product_relations r WHERE r.product_id = p.product_id OR r.related_product_id = p.product_id) ORDER BY product_id"
    )
  });

  return findings.map((finding) => ({
    ...finding,
    rowCount: finding.rows.length,
    cleanupPolicy: finding.rows.length > 0 ? 'candidate-only; no cleanup executed' : 'no candidate rows',
    backupRequiredBeforeExecution: true,
    rollbackPlan: 'Restore the verified SQLite backup with scripts/restore-sqlite.sh after stopping the service, or reverse only the confirmed archived-row cleanup transaction.'
  }));
}

function statusCounts(db) {
  return ['products', 'sales_units', 'sales_units_optional', 'warehouses', 'sales_unit_warehouse_codes', 'channel_quotes', 'sales_orders', 'users', 'roles']
    .filter((tableName) => tableExists(db, tableName))
    .filter((tableName) => tableHasColumn(db, tableName, 'status'))
    .map((tableName) => ({
      tableName,
      rows: all(db, `SELECT status, COUNT(*) AS row_count FROM ${tableName} GROUP BY status ORDER BY status`)
    }));
}

function markdownReport(report) {
  const lines = [
    '# Cogentia SQLite Dry-Run Audit',
    '',
    `Generated at: ${report.generatedAt}`,
    `Database file: ${report.databasePath}`,
    `Mode: ${report.mode}`,
    `Raw candidate rows included: ${report.rawRowsIncluded ? 'yes; explicit opt-in was used' : 'no; identifiers are redacted by default'}`,
    '',
    'No cleanup was executed. All candidates require confirmation before any write.',
    '',
    '## Table Counts',
    '',
    '| Table | Rows |',
    '|---|---:|',
    ...report.tableCounts.map((row) => `| ${row.name} | ${row.row_count} |`),
    '',
    '## Findings',
    ''
  ];

  for (const finding of report.findings) {
    lines.push(`### ${finding.severity}: ${finding.title}`);
    lines.push('');
    lines.push(`- ID: ${finding.id}`);
    lines.push(`- Candidate rows: ${finding.rowCount}`);
    lines.push(`- Impact: ${finding.impact}`);
    lines.push(`- Cleanup policy: ${finding.cleanupPolicy}`);
    lines.push(`- Requires confirmation: ${finding.requiresConfirmation ? 'yes' : 'no'}`);
    lines.push('');
    lines.push('Dry-run SQL:');
    lines.push('');
    lines.push('```sql');
    lines.push(finding.dryRunSql);
    lines.push('```');
    if (finding.rows.length > 0) {
      lines.push('');
      lines.push('Sanitized sample rows:');
      lines.push('');
      lines.push('```json');
      lines.push(JSON.stringify(finding.rows, null, 2));
      lines.push('```');
    }
    lines.push('');
  }

  lines.push('## Status Counts');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(report.statusCounts, null, 2));
  lines.push('```');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

const dbPath = resolve(argValue('--db') ?? process.env.DB_AUDIT_PATH ?? latestBackupPath() ?? '');
if (!dbPath || !existsSync(dbPath)) {
  console.error('Usage: node scripts/audit-db-dry-run.mjs --db backend/backups/staging-YYYYMMDD-HHMMSS.sqlite [--include-raw-candidates]');
  process.exit(1);
}

const outDir = resolve(argValue('--out') ?? process.env.AUDIT_OUTPUT_DIR ?? join('output/audit', `db-${timestamp()}`));
mkdirSync(outDir, { recursive: true });
const includeRawCandidates = hasFlag('--include-raw-candidates') || isEnabled(process.env.DB_AUDIT_INCLUDE_RAW);

const db = openReadOnlyDatabase(dbPath);
try {
  const report = {
    generatedAt: new Date().toISOString(),
    databasePath: dbPath,
    databaseFile: basename(dbPath),
    mode: 'read-only dry-run; PRAGMA query_only=ON',
    rawRowsIncluded: includeRawCandidates,
    rowRedaction: includeRawCandidates ? 'raw candidate rows included by explicit opt-in' : 'identifier-like candidate fields redacted with stable hashes',
    tableCounts: all(db, "SELECT name, (SELECT COUNT(*) FROM sqlite_schema WHERE 0) AS row_count FROM sqlite_master WHERE 0"),
    findings: [],
    statusCounts: []
  };
  report.tableCounts = all(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((row) => ({
    name: row.name,
    row_count: get(db, `SELECT COUNT(*) AS row_count FROM ${row.name}`).row_count
  }));
  report.findings = sanitizeFindings(buildFindings(db), includeRawCandidates);
  report.statusCounts = statusCounts(db);

  const jsonPath = join(outDir, 'db-dry-run-report.json');
  const mdPath = join(outDir, 'db-dry-run-report.md');
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(mdPath, markdownReport(report));
  console.log(`DB dry-run audit written: ${mdPath}`);
} finally {
  db.close();
}
