#!/usr/bin/env node

import { existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const requireFromBackend = createRequire(new URL('../backend/package.json', import.meta.url));
const { Client } = requireFromBackend('pg');
const EXTERNAL_API_REVISION_TABLE = 'external_api_data_revisions';
const EXTERNAL_API_REVISION_SCOPE = 'business';
const args = process.argv.slice(2);
let dryRun = false;
let confirm = false;
let sourceArgument;

function usage(message) {
  if (message) console.error(message);
  console.error(
    'Usage: node scripts/migrate-sqlite-to-postgres.mjs --source <sqlite-file> (--dry-run | --confirm)\n' +
      'For --confirm, set PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE for the same already migrated, completely empty PostgreSQL database used by Compose.'
  );
  process.exit(2);
}

for (let index = 0; index < args.length; index += 1) {
  const argument = args[index];
  if (argument === '--dry-run') {
    if (dryRun) usage('--dry-run may only be specified once.');
    dryRun = true;
    continue;
  }
  if (argument === '--confirm') {
    if (confirm) usage('--confirm may only be specified once.');
    confirm = true;
    continue;
  }
  if (argument === '--source') {
    if (sourceArgument !== undefined) usage('--source may only be specified once.');
    const value = args[index + 1];
    if (!value || value.startsWith('--')) usage('--source requires a path.');
    sourceArgument = value;
    index += 1;
    continue;
  }
  usage(`Unknown argument: ${argument}`);
}

if (dryRun === confirm) usage('Exactly one of --dry-run or --confirm is required.');
if (confirm && sourceArgument === undefined) usage('--confirm requires an explicit --source <sqlite-file>; refusing to use the default production path.');
const sourcePath = resolve(sourceArgument ?? 'backend/data/staging.sqlite');
if (!existsSync(sourcePath)) usage(`SQLite source does not exist: ${sourcePath}`);
if (confirm && !(process.env.PGHOST && process.env.PGPORT && process.env.PGUSER && process.env.PGPASSWORD && process.env.PGDATABASE)) {
  usage('Complete PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE is required with --confirm; DATABASE_URL is intentionally not used so cutover and Compose cannot target different databases.');
}

function assertNoPendingWal(path) {
  const walPath = `${path}-wal`;
  if (!existsSync(walPath)) return;
  const walSize = statSync(walPath).size;
  if (walSize === 0) return;
  const shmPath = `${path}-shm`;
  const shmNote = existsSync(shmPath) ? ` A companion shared-memory file also exists: ${shmPath}.` : '';
  throw new Error(
    `Refusing to read SQLite source because its WAL is non-empty (${walSize} bytes): ${walPath}.` +
      `${shmNote} immutable=1 would ignore uncheckpointed commits and could silently lose recent rows or tables. ` +
      'Stop all writers and checkpoint the source first (for example PRAGMA wal_checkpoint(TRUNCATE)), or normally close the application and then copy the database again.'
  );
}

function quoteIdentifier(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function openImmutableSource(path) {
  const sourceUrl = pathToFileURL(path);
  sourceUrl.searchParams.set('immutable', '1');
  const database = new DatabaseSync(sourceUrl.href, { readOnly: true });
  database.exec('PRAGMA query_only = ON');
  return database;
}

function sourceTables(database) {
  return database
    .prepare(
      `SELECT name
       FROM sqlite_schema
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
       ORDER BY rowid`
    )
    .all()
    .map((row) => String(row.name));
}

async function assertEmptyOrPristineBootstrapTable(client, table) {
  if (table !== EXTERNAL_API_REVISION_TABLE) {
    const targetCount = Number((await client.query(`SELECT COUNT(*)::bigint AS count FROM ${quoteIdentifier(table)}`)).rows[0].count);
    if (targetCount !== 0) throw new Error(`Target table ${table} is not empty (${targetCount} rows). Refusing to merge or overwrite data.`);
    return;
  }

  const bootstrapRows = (
    await client.query(
      `SELECT scope, revision::text AS revision, last_transaction_id
       FROM ${quoteIdentifier(EXTERNAL_API_REVISION_TABLE)}
       ORDER BY scope`
    )
  ).rows;
  const pristine = bootstrapRows.length === 1
    && bootstrapRows[0].scope === EXTERNAL_API_REVISION_SCOPE
    && bootstrapRows[0].revision === '1'
    && bootstrapRows[0].last_transaction_id === null;
  if (!pristine) {
    throw new Error(
      `Target table ${EXTERNAL_API_REVISION_TABLE} is not in its pristine migrated bootstrap state. ` +
      'Refusing to import into a previously used or modified database.'
    );
  }
}

function sourceColumns(database, table) {
  return database.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all().map((row) => String(row.name));
}

function sourceCount(database, table) {
  return Number(database.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`).get().count);
}

function printComparison(rows, heading) {
  console.log(`\n${heading}`);
  console.table(
    rows.map((row) => ({
      table: row.table,
      sqlite: row.sourceCount,
      postgres: row.targetCount ?? '-',
      status: row.targetCount === undefined ? 'DRY RUN' : row.sourceCount === row.targetCount ? 'OK' : 'MISMATCH'
    }))
  );
}

function rawJsonText(value) {
  return typeof value === 'string' ? value : String(value);
}

function validateJsonText(value) {
  const raw = rawJsonText(value);
  try {
    JSON.parse(raw);
    return raw;
  } catch (error) {
    throw new Error(`Invalid JSON in data_json: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function unsafeBareJsonNumberCount(raw) {
  let count = 0;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < raw.length; index += 1) {
    const character = raw[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character !== '-' && (character < '0' || character > '9')) continue;
    const match = raw.slice(index).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (!match) continue;
    const literal = match[0];
    const numeric = Number(literal);
    if (!Number.isFinite(numeric) || Math.abs(numeric) > Number.MAX_SAFE_INTEGER) count += 1;
    index += literal.length - 1;
  }
  return count;
}

function scanSourceJsonPrecision(database, tables) {
  const byTable = new Map();
  let occurrences = 0;
  let rows = 0;
  for (const table of tables) {
    if (!sourceColumns(database, table).includes('data_json')) continue;
    for (const row of database.prepare(`SELECT data_json FROM ${quoteIdentifier(table)}`).iterate()) {
      if (row.data_json === null) continue;
      const raw = validateJsonText(row.data_json);
      const rowOccurrences = unsafeBareJsonNumberCount(raw);
      if (rowOccurrences === 0) continue;
      occurrences += rowOccurrences;
      rows += 1;
      byTable.set(table, (byTable.get(table) ?? 0) + rowOccurrences);
    }
  }
  return { occurrences, rows, byTable };
}

function warnSourceJsonPrecision(stats) {
  if (stats.occurrences === 0) return;
  const detail = Array.from(stats.byTable.entries()).map(([table, count]) => `${table}: ${count}`).join(', ');
  console.warn(`[migrate] WARNING: detected ${stats.occurrences} unsafe bare numeric literal(s) outside Number.MAX_SAFE_INTEGER across ${stats.rows} source data_json row(s) (${detail}). Raw JSON text will be passed directly to PostgreSQL and preserved. These values remain a precision risk in application JS parsing paths; migration is not blocked.`);
}

function jsonbValue(column, value) {
  if (column !== 'data_json' || value === null) return value;
  // Validate with JS, but preserve and bind the exact SQLite text so PostgreSQL,
  // not JSON.stringify, parses numbers into JSONB without an IEEE-754 round trip.
  return validateJsonText(value);
}

const integrityUniqueIndexes = [
  'idx_users_normalized_login_unique',
  'idx_users_email_unique',
  'idx_products_product_code_unique',
  'idx_product_catalog_options_code_unique',
  'idx_product_cost_versions_product_version_unique',
  'idx_product_price_versions_product_version_unique',
  'idx_sales_units_sales_unit_code_unique',
  'idx_sales_units_optional_sales_unit_code_unique',
  'idx_platform_shops_active_name_unique',
  'idx_warehouses_name_unique',
  'idx_sales_orders_order_scope_unique',
  'idx_sales_unit_warehouse_codes_shipping_code_unique'
];

async function removePreImportIntegrityIndexes(client) {
  // The empty-schema migration creates unique indexes before legacy duplicates are
  // visible. Remove only these additive integrity indexes for the cutover transaction;
  // primary keys and all unrelated constraints remain enforced during import.
  for (const indexName of integrityUniqueIndexes) {
    await client.query(`DROP INDEX IF EXISTS ${quoteIdentifier(indexName)}`);
  }
}

async function firstRow(client, sql) {
  return (await client.query(sql)).rows[0];
}

async function restorePostImportIntegrityIndexes(client, warn = console.warn) {
  const normalizedLoginExpression = "lower(COALESCE(NULLIF(data_json ->> 'loginAccount', ''), email))";
  const duplicateNormalizedLogin = await firstRow(client, `SELECT ${normalizedLoginExpression} AS login FROM users WHERE ${normalizedLoginExpression} <> '' GROUP BY ${normalizedLoginExpression} HAVING COUNT(*) > 1 LIMIT 1`);
  if (duplicateNormalizedLogin) {
    warn(`[migrate] 检测到重复登录账号（如 ${duplicateNormalizedLogin.login}），暂不建立唯一索引；请先清理登录歧义。`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_users_normalized_login ON users((${normalizedLoginExpression})) WHERE ${normalizedLoginExpression} <> ''`);
  } else {
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_normalized_login_unique ON users((${normalizedLoginExpression})) WHERE ${normalizedLoginExpression} <> ''`);
  }
  const duplicateUserEmail = await firstRow(client, "SELECT lower(email) AS email FROM users WHERE email <> '' GROUP BY lower(email) HAVING COUNT(*) > 1 LIMIT 1");
  if (duplicateUserEmail) {
    warn(`[migrate] 检测到重复用户 email（如 ${duplicateUserEmail.email}），暂不建立唯一索引；请先清理登录歧义。`);
    await client.query("CREATE INDEX IF NOT EXISTS idx_users_email ON users(lower(email)) WHERE email <> ''");
  } else {
    await client.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(lower(email)) WHERE email <> ''");
  }

  const duplicateProductCode = await firstRow(client, 'SELECT product_code FROM products GROUP BY product_code HAVING COUNT(*) > 1 LIMIT 1');
  if (duplicateProductCode) {
    warn(`[migrate] 检测到重复 product_code（如 ${duplicateProductCode.product_code}），暂不建立唯一索引；请先去重。`);
    await client.query('CREATE INDEX IF NOT EXISTS idx_products_product_code ON products(product_code)');
  } else {
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_products_product_code_unique ON products(product_code)');
  }

  const duplicateCatalogCode = await firstRow(client, 'SELECT kind, upper(code) AS code FROM product_catalog_options GROUP BY kind, upper(code) HAVING COUNT(*) > 1 LIMIT 1');
  if (duplicateCatalogCode) {
    warn(`[migrate] 检测到重复产品目录编码（${duplicateCatalogCode.kind}/${duplicateCatalogCode.code}），暂不建立唯一索引；请先去重。`);
    await client.query('CREATE INDEX IF NOT EXISTS idx_product_catalog_options_code ON product_catalog_options(kind, upper(code))');
  } else {
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_product_catalog_options_code_unique ON product_catalog_options(kind, upper(code))');
  }

  const duplicateCostVersion = await firstRow(client, 'SELECT product_id, version_no FROM product_cost_versions GROUP BY product_id, version_no HAVING COUNT(*) > 1 LIMIT 1');
  if (duplicateCostVersion) {
    warn(`[migrate] 检测到重复成本版本（${duplicateCostVersion.product_id}/${duplicateCostVersion.version_no}），暂不建立唯一索引；请先去重。`);
    await client.query('CREATE INDEX IF NOT EXISTS idx_product_cost_versions_product_version ON product_cost_versions(product_id, version_no)');
  } else {
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_product_cost_versions_product_version_unique ON product_cost_versions(product_id, version_no)');
  }

  const duplicatePriceVersion = await firstRow(client, 'SELECT product_id, version_no FROM product_price_versions GROUP BY product_id, version_no HAVING COUNT(*) > 1 LIMIT 1');
  if (duplicatePriceVersion) {
    warn(`[migrate] 检测到重复价格版本（${duplicatePriceVersion.product_id}/${duplicatePriceVersion.version_no}），暂不建立唯一索引；请先去重。`);
    await client.query('CREATE INDEX IF NOT EXISTS idx_product_price_versions_product_version ON product_price_versions(product_id, version_no)');
  } else {
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_product_price_versions_product_version_unique ON product_price_versions(product_id, version_no)');
  }

  const duplicateSalesUnitCode = await firstRow(client, `SELECT normalized.sales_unit_code
    FROM (
      SELECT upper(sales_unit_code) AS sales_unit_code FROM sales_units
      UNION ALL
      SELECT upper(sales_unit_code) AS sales_unit_code FROM sales_units_optional
    ) normalized
    GROUP BY normalized.sales_unit_code
    HAVING COUNT(*) > 1
    LIMIT 1`);
  if (duplicateSalesUnitCode) {
    warn(`[migrate] 检测到重复货品编号（如 ${duplicateSalesUnitCode.sales_unit_code}），暂不建立唯一索引；请先去重。`);
    await client.query('CREATE INDEX IF NOT EXISTS idx_sales_units_sales_unit_code ON sales_units(upper(sales_unit_code))');
    await client.query('CREATE INDEX IF NOT EXISTS idx_sales_units_optional_sales_unit_code ON sales_units_optional(upper(sales_unit_code))');
  } else {
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_units_sales_unit_code_unique ON sales_units(upper(sales_unit_code))');
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_units_optional_sales_unit_code_unique ON sales_units_optional(upper(sales_unit_code))');
  }

  const duplicateActiveShopName = await firstRow(client, "SELECT shop FROM platform_shops WHERE status NOT IN ('archived', '已归档') GROUP BY shop HAVING COUNT(*) > 1 LIMIT 1");
  if (duplicateActiveShopName) {
    warn(`[migrate] 检测到重复启用店铺名称（如 ${duplicateActiveShopName.shop}），暂不建立唯一索引；请先整理店铺档案。`);
    await client.query("CREATE INDEX IF NOT EXISTS idx_platform_shops_active_name ON platform_shops(shop) WHERE status NOT IN ('archived', '已归档')");
  } else {
    await client.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_shops_active_name_unique ON platform_shops(shop) WHERE status NOT IN ('archived', '已归档')");
  }

  const duplicateWarehouseName = await firstRow(client, 'SELECT name FROM warehouses GROUP BY name HAVING COUNT(*) > 1 LIMIT 1');
  if (duplicateWarehouseName) {
    warn(`[migrate] 检测到重复仓库名称（如 ${duplicateWarehouseName.name}），暂不建立唯一索引；请先去重。`);
    await client.query('CREATE INDEX IF NOT EXISTS idx_warehouses_name ON warehouses(name)');
  } else {
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouses_name_unique ON warehouses(name)');
  }

  const duplicateSalesOrder = await firstRow(client, 'SELECT order_no, platform, shop FROM sales_orders GROUP BY order_no, platform, shop HAVING COUNT(*) > 1 LIMIT 1');
  if (duplicateSalesOrder) {
    warn(`[migrate] 检测到重复销售订单（${duplicateSalesOrder.order_no}/${duplicateSalesOrder.platform}/${duplicateSalesOrder.shop}），暂不建立唯一索引；请先去重。`);
    await client.query('CREATE INDEX IF NOT EXISTS idx_sales_orders_order_scope ON sales_orders(order_no, platform, shop)');
  } else {
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_orders_order_scope_unique ON sales_orders(order_no, platform, shop)');
  }

  const duplicateShippingCode = await firstRow(client, 'SELECT shipping_code FROM sales_unit_warehouse_codes GROUP BY shipping_code HAVING COUNT(*) > 1 LIMIT 1');
  if (duplicateShippingCode) {
    warn(`[migrate] 检测到重复货品编号（如 ${duplicateShippingCode.shipping_code}），暂不建立唯一索引；请先去重。`);
    await client.query('CREATE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_shipping_code ON sales_unit_warehouse_codes(shipping_code)');
  } else {
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_shipping_code_unique ON sales_unit_warehouse_codes(shipping_code)');
  }
}

async function targetColumns(client, table) {
  const result = await client.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = $1
     ORDER BY ordinal_position`,
    [table]
  );
  return result.rows.map((row) => String(row.column_name));
}

async function insertTable(client, source, table, columns) {
  const select = source.prepare(`SELECT ${columns.map(quoteIdentifier).join(', ')} FROM ${quoteIdentifier(table)}`);
  const maxRowsPerBatch = Math.max(1, Math.floor(60_000 / columns.length));
  let batch = [];

  const flush = async () => {
    if (batch.length === 0) return;
    const values = [];
    const tuples = batch.map((row, rowIndex) => {
      const placeholders = columns.map((column, columnIndex) => {
        values.push(jsonbValue(column, row[column]));
        return `$${rowIndex * columns.length + columnIndex + 1}${column === 'data_json' ? '::jsonb' : ''}`;
      });
      return `(${placeholders.join(', ')})`;
    });
    await client.query(
      `INSERT INTO ${quoteIdentifier(table)} (${columns.map(quoteIdentifier).join(', ')}) VALUES ${tuples.join(', ')}`,
      values
    );
    batch = [];
  };

  for (const row of select.iterate()) {
    batch.push(row);
    if (batch.length >= maxRowsPerBatch) await flush();
  }
  await flush();
}

assertNoPendingWal(sourcePath);
const source = openImmutableSource(sourcePath);
try {
  const tables = sourceTables(source);
  if (tables.includes(EXTERNAL_API_REVISION_TABLE)) {
    throw new Error(
      `SQLite source unexpectedly contains reserved PostgreSQL metadata table ${EXTERNAL_API_REVISION_TABLE}. ` +
      'Refusing to discard or overwrite revision metadata.'
    );
  }
  const counts = tables.map((table) => ({ table, sourceCount: sourceCount(source, table) }));
  warnSourceJsonPrecision(scanSourceJsonPrecision(source, tables));

  if (dryRun) {
    printComparison(counts, `SQLite immutable read-only dry run: ${sourcePath}`);
    console.log(`\n${tables.length} tables, ${counts.reduce((sum, row) => sum + row.sourceCount, 0)} total rows. No writes performed.`);
    process.exitCode = 0;
  } else {
    const client = new Client();
    await client.connect();
    try {
      await client.query('BEGIN');
      // A single cutover process owns the empty-target check and all inserts.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('cogentia-sqlite-cutover'))");

      const targetTables = (
        await client.query(
          `SELECT table_name
           FROM information_schema.tables
           WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
           ORDER BY table_name`
        )
      ).rows.map((row) => String(row.table_name));
      if (targetTables.length === 0) throw new Error('Target schema has no tables. Run PostgreSQL migrations first.');
      for (const table of targetTables) {
        await assertEmptyOrPristineBootstrapTable(client, table);
      }

      await removePreImportIntegrityIndexes(client);

      for (const table of tables) {
        const target = await targetColumns(client, table);
        if (target.length === 0) throw new Error(`Target table is missing: ${table}. Run PostgreSQL migrations first.`);
        const sourceColumnList = sourceColumns(source, table);
        const missing = sourceColumnList.filter((column) => !target.includes(column));
        if (missing.length > 0) throw new Error(`Target table ${table} is missing source columns: ${missing.join(', ')}`);
      }

      for (const table of tables) {
        await insertTable(client, source, table, sourceColumns(source, table));
      }

      // Re-evaluate additive uniqueness only after legacy rows are visible. Clean
      // scopes regain unique indexes; duplicate scopes retain data and get a
      // non-unique lookup index plus an explicit operator warning.
      await restorePostImportIntegrityIndexes(client);

      const comparisons = [];
      for (const row of counts) {
        const targetCount = Number((await client.query(`SELECT COUNT(*)::bigint AS count FROM ${quoteIdentifier(row.table)}`)).rows[0].count);
        comparisons.push({ ...row, targetCount });
      }
      const mismatch = comparisons.find((row) => row.sourceCount !== row.targetCount);
      if (mismatch) throw new Error(`Row-count mismatch for ${mismatch.table}: SQLite=${mismatch.sourceCount}, PostgreSQL=${mismatch.targetCount}`);

      await client.query('COMMIT');
      printComparison(comparisons, 'Committed SQLite → PostgreSQL row-count verification');
      console.log(`\nMigration committed: ${comparisons.reduce((sum, row) => sum + row.targetCount, 0)} rows.`);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      await client.end();
    }
  }
} finally {
  source.close();
}
