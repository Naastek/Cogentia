import { pathToFileURL } from 'node:url';
import { loadConfig } from '../config.js';
import { openStagingDatabase, type StagingDatabase } from './connection.js';

const migrations = [
  `CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    name TEXT NOT NULL,
    permissions_json TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS permissions (
    id TEXT PRIMARY KEY,
    description TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    name TEXT NOT NULL,
    role_id TEXT NOT NULL,
    password_hash TEXT,
    status TEXT NOT NULL DEFAULT '启用',
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (role_id) REFERENCES roles(id)
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    product_id TEXT PRIMARY KEY,
    product_code TEXT NOT NULL,
    product_name TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS product_catalog_options (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS product_cost_versions (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    version_no TEXT NOT NULL,
    status TEXT NOT NULL,
    effective_from TEXT NOT NULL,
    effective_to TEXT,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS product_price_versions (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    version_no TEXT NOT NULL,
    status TEXT NOT NULL,
    effective_from TEXT NOT NULL,
    effective_to TEXT,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS sales_units (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    sales_unit_code TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS sales_units_optional (
    id TEXT PRIMARY KEY,
    product_id TEXT,
    sales_unit_code TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_unit_components (
    id TEXT PRIMARY KEY,
    sales_unit_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 1,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (sales_unit_id) REFERENCES sales_units(id),
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS product_relations (
    id TEXT PRIMARY KEY,
    relation_key TEXT NOT NULL UNIQUE,
    product_id TEXT NOT NULL,
    related_product_id TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (product_id) REFERENCES products(product_id),
    FOREIGN KEY (related_product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS warehouses (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_unit_warehouse_codes (
    id TEXT PRIMARY KEY,
    shipping_code TEXT NOT NULL,
    product_name TEXT NOT NULL,
    warehouse_id TEXT NOT NULL,
    sales_unit_id TEXT,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS inventory_snapshots (
    id TEXT PRIMARY KEY,
    cutoff_date TEXT NOT NULL,
    warehouse_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    product_code TEXT NOT NULL,
    product_name TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS channel_quotes (
    id TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    channel_label TEXT NOT NULL,
    sales_unit_code TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS platform_shops (
    id TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    platform TEXT NOT NULL,
    shop TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS quote_history (
    id TEXT PRIMARY KEY,
    quote_id TEXT NOT NULL,
    quote_version TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS influencer_commissions (
    id TEXT PRIMARY KEY,
    commission_mode TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS profit_expense_ledger (
    id TEXT PRIMARY KEY,
    expense_date TEXT,
    category TEXT NOT NULL,
    amount REAL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS month_close_snapshots (
    id TEXT PRIMARY KEY,
    settlement_month TEXT NOT NULL,
    locked INTEGER NOT NULL DEFAULT 0,
    snapshot_type TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS performance_attributions (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    attribution_ratio REAL,
    attribution_amount REAL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_import_batches (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    rows_json TEXT NOT NULL,
    mapping_json TEXT NOT NULL,
    validation_json TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    posted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_outbound_import_batches (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT NOT NULL,
    source_filename TEXT NOT NULL,
    template_type TEXT NOT NULL,
    source_type TEXT,
    source_label TEXT,
    settlement_month TEXT,
    status TEXT NOT NULL,
    period_start TEXT,
    period_end TEXT,
    row_count INTEGER NOT NULL DEFAULT 0,
    validation_json TEXT NOT NULL,
    operator TEXT,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    posted_at TEXT,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
  )`,
  // Outbound import writes fail closed before confirmation: shop_id is resolved only
  // from non-archived platform_shops and sales_unit_id only from formal sales_units.
  // These new finance-stage tables intentionally do not add DB-level foreign keys
  // to formal product/shop master data, so existing master-data edits/deletes keep
  // their application-layer integrity behavior.
  `CREATE TABLE IF NOT EXISTS warehouse_outbound_lines (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    warehouse_id TEXT NOT NULL,
    shop_id TEXT,
    sales_unit_id TEXT,
    raw_shop_name TEXT,
    source_sku_code TEXT,
    source_product_name TEXT,
    quantity REAL NOT NULL,
    outbound_date TEXT NOT NULL,
    paid_date TEXT,
    order_no TEXT,
    normalized_order_no TEXT,
    express_no TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    superseded_by_batch_id TEXT,
    superseded_at TEXT,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS platform_shop_aliases (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    raw_shop_name TEXT NOT NULL,
    normalized_raw_shop_name TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_orders (
    id TEXT PRIMARY KEY,
    order_no TEXT NOT NULL,
    platform TEXT NOT NULL,
    channel TEXT NOT NULL,
    shop TEXT NOT NULL,
    sales_unit_code TEXT NOT NULL,
    owner_user TEXT,
    settlement_month TEXT NOT NULL,
    order_date TEXT,
    status TEXT NOT NULL,
    source TEXT NOT NULL,
    import_batch_id TEXT,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS owner_assignment_rules (
    id TEXT PRIMARY KEY,
    platform TEXT,
    shop TEXT,
    sales_unit_code TEXT,
    keyword TEXT,
    priority INTEGER NOT NULL DEFAULT 0,
    owner_user TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS correction_rows (
    id TEXT PRIMARY KEY,
    order_no TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    partial_refund_amount REAL NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS month_close_batches (
    id TEXT PRIMARY KEY,
    settlement_month TEXT NOT NULL UNIQUE,
    locked INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    diff_json TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    locked_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS commission_plan_versions (
    id TEXT PRIMARY KEY,
    plan_name TEXT NOT NULL,
    status TEXT NOT NULL,
    tiers_json TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS commission_settlement_snapshots (
    id TEXT PRIMARY KEY,
    settlement_month TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS platform_order_import_batches (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    settlement_month TEXT,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS platform_orders (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    order_no TEXT NOT NULL,
    normalized_order_no TEXT,
    source_version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS staged_sales_orders (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    order_no TEXT NOT NULL,
    normalized_order_no TEXT,
    source_fingerprint TEXT,
    version_no INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS posted_sales_lines (
    id TEXT PRIMARY KEY,
    staged_order_id TEXT NOT NULL,
    sales_unit_id TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    version_no INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_data_exceptions (
    id TEXT PRIMARY KEY,
    exception_type TEXT NOT NULL,
    order_key TEXT NOT NULL,
    severity TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS dealer_price_versions (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    sales_unit_id TEXT NOT NULL,
    effective_from TEXT NOT NULL,
    effective_to TEXT,
    version_no INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS dealer_price_import_batches (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_sales_rules (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT NOT NULL,
    template_type TEXT NOT NULL,
    amount_field TEXT NOT NULL,
    amount_granularity TEXT NOT NULL,
    effective_from TEXT NOT NULL,
    version_no INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS sales_refund_records (
    id TEXT PRIMARY KEY,
    posted_order_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_refund_lines (
    id TEXT PRIMARY KEY,
    refund_record_id TEXT NOT NULL,
    posted_sales_line_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_refund_events (
    id TEXT PRIMARY KEY,
    refund_record_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_refund_adjustments (
    id TEXT PRIMARY KEY,
    refund_record_id TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_adjustment_versions (
    id TEXT PRIMARY KEY,
    adjustment_id TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    version_no INTEGER NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_historical_source_adjustments (
    id TEXT PRIMARY KEY,
    order_key TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    source_fingerprint TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    key_name TEXT NOT NULL,
    key_preview TEXT NOT NULL,
    owner TEXT NOT NULL,
    scopes_json TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    operator TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS app_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS table_preferences (
    scope TEXT NOT NULL CHECK (scope IN ('personal', 'system')),
    user_id TEXT NOT NULL,
    table_key TEXT NOT NULL,
    value_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (scope, user_id, table_key),
    CHECK ((scope = 'personal' AND user_id <> '') OR (scope = 'system' AND user_id = ''))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_product_cost_versions_product ON product_cost_versions(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_product_catalog_options_kind ON product_catalog_options(kind)',
  'CREATE INDEX IF NOT EXISTS idx_product_price_versions_product ON product_price_versions(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_units_product ON sales_units(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_units_optional_product ON sales_units_optional(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_units_optional_code ON sales_units_optional(sales_unit_code)',
  'CREATE INDEX IF NOT EXISTS idx_product_relations_product ON product_relations(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_product_relations_related_product ON product_relations(related_product_id)',
  'CREATE INDEX IF NOT EXISTS idx_warehouses_status ON warehouses(status)',
  'CREATE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_warehouse ON sales_unit_warehouse_codes(warehouse_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_sales_unit ON sales_unit_warehouse_codes(sales_unit_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_product_name ON sales_unit_warehouse_codes(product_name)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_snapshots_day_warehouse_product ON inventory_snapshots(cutoff_date, warehouse_id, product_id)',
  'CREATE INDEX IF NOT EXISTS idx_inventory_snapshots_cutoff ON inventory_snapshots(cutoff_date)',
  'CREATE INDEX IF NOT EXISTS idx_inventory_snapshots_warehouse ON inventory_snapshots(warehouse_id)',
  'CREATE INDEX IF NOT EXISTS idx_inventory_snapshots_product ON inventory_snapshots(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_quote_history_quote ON quote_history(quote_id)',
  'CREATE INDEX IF NOT EXISTS idx_month_close_snapshots_month ON month_close_snapshots(settlement_month)',
  'CREATE INDEX IF NOT EXISTS idx_sales_import_batches_status ON sales_import_batches(status)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_batches_warehouse ON warehouse_outbound_import_batches(warehouse_id)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_batches_status ON warehouse_outbound_import_batches(status)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_warehouse_date ON warehouse_outbound_lines(warehouse_id, outbound_date)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_warehouse_date_status ON warehouse_outbound_lines(warehouse_id, outbound_date, status)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_warehouse_order_express_status ON warehouse_outbound_lines(warehouse_id, order_no, express_no, status)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_shop ON warehouse_outbound_lines(shop_id)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_sales_unit ON warehouse_outbound_lines(sales_unit_id)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_batch ON warehouse_outbound_lines(batch_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_shop_aliases_normalized ON platform_shop_aliases(normalized_raw_shop_name)',
  'CREATE INDEX IF NOT EXISTS idx_platform_shop_aliases_shop ON platform_shop_aliases(shop_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_orders_order_no ON sales_orders(order_no)',
  'CREATE INDEX IF NOT EXISTS idx_sales_orders_platform_channel ON sales_orders(platform, channel)',
  'CREATE INDEX IF NOT EXISTS idx_sales_orders_shop ON sales_orders(shop)',
  'CREATE INDEX IF NOT EXISTS idx_sales_orders_sales_unit ON sales_orders(sales_unit_code)',
  'CREATE INDEX IF NOT EXISTS idx_sales_orders_owner_user ON sales_orders(owner_user)',
  'CREATE INDEX IF NOT EXISTS idx_sales_orders_settlement_month ON sales_orders(settlement_month)',
  'CREATE INDEX IF NOT EXISTS idx_sales_orders_order_date ON sales_orders(order_date)',
  'CREATE INDEX IF NOT EXISTS idx_sales_orders_status ON sales_orders(status)',
  'CREATE INDEX IF NOT EXISTS idx_owner_assignment_rules_match ON owner_assignment_rules(enabled, platform, shop, sales_unit_code, priority)',
  'CREATE INDEX IF NOT EXISTS idx_correction_rows_month ON correction_rows(settlement_month)',
  'CREATE INDEX IF NOT EXISTS idx_commission_snapshots_month ON commission_settlement_snapshots(settlement_month)',
  'CREATE INDEX IF NOT EXISTS idx_platform_order_batches_identity_status ON platform_order_import_batches(platform, shop_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_platform_orders_identity_status ON platform_orders(platform, shop_id, order_no, status)',
  'CREATE INDEX IF NOT EXISTS idx_staged_sales_orders_identity_status ON staged_sales_orders(platform, shop_id, order_no, status)',
  'CREATE INDEX IF NOT EXISTS idx_posted_sales_lines_order_status ON posted_sales_lines(staged_order_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_posted_sales_lines_month_status ON posted_sales_lines(settlement_month, status)',
  'CREATE INDEX IF NOT EXISTS idx_sales_data_exceptions_order_status ON sales_data_exceptions(order_key, severity, status)',
  'CREATE INDEX IF NOT EXISTS idx_dealer_price_versions_identity_status ON dealer_price_versions(shop_id, sales_unit_id, effective_from, status)',
  'CREATE INDEX IF NOT EXISTS idx_dealer_price_import_batches_shop_status ON dealer_price_import_batches(shop_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_sales_rules_identity_version ON warehouse_sales_rules(warehouse_id, template_type, version_no)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_sales_rules_status_effective ON warehouse_sales_rules(status, effective_from)',
  'CREATE INDEX IF NOT EXISTS idx_sales_refund_records_order_status ON sales_refund_records(posted_order_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_sales_refund_lines_record_status ON sales_refund_lines(refund_record_id, posted_sales_line_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_sales_refund_events_record_status ON sales_refund_events(refund_record_id, event_type, status)',
  'CREATE INDEX IF NOT EXISTS idx_sales_refund_adjustments_month_status ON sales_refund_adjustments(settlement_month, refund_record_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_sales_adjustment_versions_identity_status ON sales_adjustment_versions(adjustment_id, settlement_month, version_no, status)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_historical_source_adjustments_fingerprint ON sales_historical_source_adjustments(order_key, source_fingerprint)',
  'CREATE INDEX IF NOT EXISTS idx_sales_historical_source_adjustments_month_status ON sales_historical_source_adjustments(settlement_month, status)',
  'CREATE INDEX IF NOT EXISTS idx_table_preferences_resolution ON table_preferences(table_key, scope, user_id)',
  'CREATE INDEX IF NOT EXISTS idx_table_preferences_user ON table_preferences(user_id, table_key)'
];

const seedAccountLogins = [
  { id: 'U-ADMIN-01', legacyEmail: 'admin@example.com', loginAccount: 'junyu', passwordResetRequired: 0 },
  { id: 'U-PM-01', legacyEmail: 'product@example.com', loginAccount: 'caiyan', passwordResetRequired: 1 },
  { id: 'U-ECM-01', legacyEmail: 'ecommerce@example.com', loginAccount: 'chenjunquan', passwordResetRequired: 1 },
  { id: 'U-SALES-01', legacyEmail: 'sales@example.com', loginAccount: 'chenbinghong', passwordResetRequired: 1 },
  { id: 'U-SA-01', legacyEmail: 'assistant@example.com', loginAccount: 'wangjiaojiao', passwordResetRequired: 1 },
  { id: 'U-MKT-01', legacyEmail: 'marketing@example.com', loginAccount: 'huangshimin', passwordResetRequired: 1 },
  { id: 'U-SCM-01', legacyEmail: 'supply@example.com', loginAccount: 'liuxiaoyang', passwordResetRequired: 1 },
  { id: 'U-SCM-02', legacyEmail: 'lizizhao@example.com', loginAccount: 'lizizhao', passwordResetRequired: 1 },
  { id: 'U-SUP-01', legacyEmail: 'supervisor@example.com', loginAccount: 'liangpan', passwordResetRequired: 1 },
  { id: 'U-FIN-01', legacyEmail: 'finance@example.com', loginAccount: 'tina', passwordResetRequired: 1 }
];

const canonicalUserIdReplacements = [
  ['U-PRODUCT-', 'U-PM-'],
  ['U-ECOMMERCE-', 'U-ECM-'],
  ['U-ECOM-', 'U-ECM-'],
  ['U-ASSISTANT-', 'U-SA-'],
  ['U-MARKETING-', 'U-MKT-'],
  ['U-SUPPLY-', 'U-SCM-'],
  ['U-SUPERVISOR-', 'U-SUP-'],
  ['U-FINANCE-', 'U-FIN-']
] as const;

const jsonDataTables = [
  'users',
  'products',
  'product_catalog_options',
  'product_cost_versions',
  'product_price_versions',
  'sales_units',
  'sales_units_optional',
  'sales_unit_components',
  'product_relations',
  'warehouses',
  'sales_unit_warehouse_codes',
  'inventory_snapshots',
  'channel_quotes',
  'platform_shops',
  'quote_history',
  'influencer_commissions',
  'profit_expense_ledger',
  'month_close_snapshots',
  'performance_attributions',
  'sales_import_batches',
  'warehouse_outbound_import_batches',
  'warehouse_outbound_lines',
  'platform_shop_aliases',
  'sales_orders',
  'owner_assignment_rules',
  'correction_rows',
  'month_close_batches',
  'commission_plan_versions',
  'commission_settlement_snapshots',
  'platform_order_import_batches',
  'platform_orders',
  'staged_sales_orders',
  'posted_sales_lines',
  'sales_data_exceptions',
  'dealer_price_versions',
  'dealer_price_import_batches',
  'warehouse_sales_rules',
  'sales_refund_records',
  'sales_refund_lines',
  'sales_refund_events',
  'sales_refund_adjustments',
  'sales_adjustment_versions',
  'sales_historical_source_adjustments',
  'api_keys',
  'audit_logs'
] as const;

function canonicalizeUserIds(db: StagingDatabase) {
  for (const [fromPrefix, toPrefix] of canonicalUserIdReplacements) {
    const rows = db.database.prepare('SELECT id FROM users WHERE id LIKE ?').all(`${fromPrefix}%`) as Array<{ id: string }>;
    for (const row of rows) {
      const nextId = row.id.replace(fromPrefix, toPrefix);
      db.database
        .prepare(
          `UPDATE users
           SET id = ?,
               data_json = json_set(replace(data_json, ?, ?), '$.id', ?),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?
             AND NOT EXISTS (SELECT 1 FROM users WHERE id = ?)`
        )
        .run(nextId, row.id, nextId, nextId, row.id, nextId);
      db.database.prepare('DELETE FROM users WHERE id = ? AND EXISTS (SELECT 1 FROM users WHERE id = ?)').run(row.id, nextId);
    }

    for (const tableName of jsonDataTables) {
      db.database
        .prepare(`UPDATE ${tableName} SET data_json = replace(data_json, ?, ?) WHERE data_json LIKE ?`)
        .run(fromPrefix, toPrefix, `%${fromPrefix}%`);
    }
  }
}

function runLegacyDataRepair(db: StagingDatabase) {
  canonicalizeUserIds(db);
  for (const account of seedAccountLogins) {
    db.database
      .prepare(
        `UPDATE users
         SET email = ?,
             data_json = json_set(data_json, '$.loginAccount', ?, '$.email', ?, '$.legacyEmail', ?, '$.passwordResetRequired', ?),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND email = ?`
      )
      .run(account.loginAccount, account.loginAccount, account.loginAccount, account.legacyEmail, account.passwordResetRequired, account.id, account.legacyEmail);
  }
  db.database.exec(
    `UPDATE users
     SET role_id = 'system_admin',
         data_json = json_set(data_json, '$.roleId', 'system_admin', '$.role', '系统管理员', '$.roleLabel', '系统管理员'),
         updated_at = CURRENT_TIMESTAMP
     WHERE role_id = 'retail_director'
       AND EXISTS (SELECT 1 FROM roles WHERE id = 'system_admin')`
  );
  db.database.exec("DELETE FROM users WHERE id IN ('U-DIRECTOR-01', 'U-VIEWER-01', 'U-NEW-11')");
  db.database.exec("DELETE FROM roles WHERE id IN ('retail_director', 'executive_viewer')");
}

/**
 * Formalise data-integrity invariants that the application layer already
 * maintains, but only when the existing data permits it. Creating a UNIQUE
 * index over data that happens to contain duplicates would throw and abort the
 * whole migration (and therefore startup) — unacceptable for a system holding
 * real product data. So we check for duplicates first: when clean we add the
 * unique index; when dirty we fall back to a non-unique index and warn, never
 * blocking startup. Product codes and per-kind catalog codes are generated by
 * the repositories and are unique in practice; this is the DB-level safety net.
 */
function applyIntegrityConstraints(db: StagingDatabase) {
  const warn = (message: string) => {
    if (process.env.NODE_ENV !== 'test') {
      console.warn(message);
    }
  };

  const duplicateProductCode = db.database
    .prepare('SELECT product_code FROM products GROUP BY product_code HAVING COUNT(*) > 1 LIMIT 1')
    .get() as { product_code: string } | undefined;
  if (duplicateProductCode) {
    warn(`[migrate] 检测到重复 product_code（如 ${duplicateProductCode.product_code}），暂不建立唯一索引；请先去重。`);
    db.database.exec('CREATE INDEX IF NOT EXISTS idx_products_product_code ON products(product_code)');
  } else {
    db.database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_products_product_code_unique ON products(product_code)');
  }

  const duplicateCatalogCode = db.database
    .prepare('SELECT kind, upper(code) AS code FROM product_catalog_options GROUP BY kind, upper(code) HAVING COUNT(*) > 1 LIMIT 1')
    .get() as { kind: string; code: string } | undefined;
  if (duplicateCatalogCode) {
    warn(`[migrate] 检测到重复产品目录编码（${duplicateCatalogCode.kind}/${duplicateCatalogCode.code}），暂不建立唯一索引；请先去重。`);
    db.database.exec('CREATE INDEX IF NOT EXISTS idx_product_catalog_options_code ON product_catalog_options(kind, upper(code))');
  } else {
    db.database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_product_catalog_options_code_unique ON product_catalog_options(kind, upper(code))');
  }
  const duplicateCatalogName = db.database
    .prepare('SELECT kind, name FROM product_catalog_options GROUP BY kind, name HAVING COUNT(*) > 1 LIMIT 1')
    .get() as { kind: string; name: string } | undefined;
  if (duplicateCatalogName) {
    warn(
      `[migrate] 检测到重复产品目录名称（${duplicateCatalogName.kind}/${duplicateCatalogName.name}），稳定 optionId 回填将跳过歧义项；请在产品中心手工确认。`
    );
  }
  db.database.exec('CREATE INDEX IF NOT EXISTS idx_product_catalog_options_name ON product_catalog_options(kind, name)');

  const duplicateWarehouseName = db.database
    .prepare('SELECT name FROM warehouses GROUP BY name HAVING COUNT(*) > 1 LIMIT 1')
    .get() as { name: string } | undefined;
  if (duplicateWarehouseName) {
    warn(`[migrate] 检测到重复仓库名称（如 ${duplicateWarehouseName.name}），暂不建立唯一索引；请先去重。`);
    db.database.exec('CREATE INDEX IF NOT EXISTS idx_warehouses_name ON warehouses(name)');
  } else {
    db.database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouses_name_unique ON warehouses(name)');
  }

  const duplicateSalesOrder = db.database
    .prepare(
      `SELECT order_no, platform, shop
       FROM sales_orders
       GROUP BY order_no, platform, shop
       HAVING COUNT(*) > 1
       LIMIT 1`
    )
    .get() as { order_no: string; platform: string; shop: string } | undefined;
  if (duplicateSalesOrder) {
    warn(
      `[migrate] 检测到重复销售订单（${duplicateSalesOrder.order_no}/${duplicateSalesOrder.platform}/${duplicateSalesOrder.shop}），暂不建立唯一索引；请先去重。`
    );
    db.database.exec('CREATE INDEX IF NOT EXISTS idx_sales_orders_order_scope ON sales_orders(order_no, platform, shop)');
  } else {
    db.database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_orders_order_scope_unique ON sales_orders(order_no, platform, shop)');
  }

  const duplicateWarehouseShippingCodes = db.database
    .prepare(
      `SELECT id, shipping_code, ROW_NUMBER() OVER (PARTITION BY shipping_code ORDER BY id) AS duplicate_rank
       FROM sales_unit_warehouse_codes
       WHERE shipping_code IN (
         SELECT shipping_code
         FROM sales_unit_warehouse_codes
         GROUP BY shipping_code
         HAVING COUNT(*) > 1
       )
       ORDER BY shipping_code, id`
    )
    .all() as Array<{ id: string; shipping_code: string; duplicate_rank: number }>;
  if (duplicateWarehouseShippingCodes.length > 0) {
    const duplicateWarehouseShippingCode = duplicateWarehouseShippingCodes[0];
    warn(
      `[migrate] 检测到重复仓库编码（如 ${duplicateWarehouseShippingCode.shipping_code}），暂不建立唯一索引；请先去重。`
    );
    db.database.exec('CREATE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_shipping_code ON sales_unit_warehouse_codes(shipping_code)');
    db.database.exec(`CREATE TRIGGER IF NOT EXISTS trg_sales_unit_warehouse_codes_shipping_code_insert_guard
      BEFORE INSERT ON sales_unit_warehouse_codes
      WHEN EXISTS (
        SELECT 1
        FROM sales_unit_warehouse_codes existing
        WHERE existing.shipping_code = NEW.shipping_code
          AND existing.id != NEW.id
      )
      BEGIN
        SELECT RAISE(ABORT, 'SALES_UNIT_WAREHOUSE_CODE_DUPLICATE');
      END`);
    db.database.exec(`CREATE TRIGGER IF NOT EXISTS trg_sales_unit_warehouse_codes_shipping_code_update_guard
      BEFORE UPDATE OF shipping_code ON sales_unit_warehouse_codes
      WHEN EXISTS (
        SELECT 1
        FROM sales_unit_warehouse_codes existing
        WHERE existing.shipping_code = NEW.shipping_code
          AND existing.id != NEW.id
      )
      BEGIN
        SELECT RAISE(ABORT, 'SALES_UNIT_WAREHOUSE_CODE_DUPLICATE');
      END`);
  } else {
    db.database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_shipping_code_unique ON sales_unit_warehouse_codes(shipping_code)');
  }
}

function ensureAuditLogColumns(db: StagingDatabase) {
  const columns = db.database.prepare('PRAGMA table_info(audit_logs)').all() as Array<{ name: string }>;
  const columnNames = new Set(columns.map((column) => column.name));
  if (!columnNames.has('session_jti')) {
    db.database.exec('ALTER TABLE audit_logs ADD COLUMN session_jti TEXT');
  }
  db.database.exec('CREATE INDEX IF NOT EXISTS idx_audit_logs_session_jti ON audit_logs(session_jti)');
  db.database.exec('CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action)');
}

function ensureWarehouseOutboundImportSummaryColumns(db: StagingDatabase) {
  const columns = db.database.prepare('PRAGMA table_info(warehouse_outbound_import_batches)').all() as Array<{ name: string }>;
  const columnNames = new Set(columns.map((column) => column.name));
  const summaryColumns = [
    ['source_type', 'TEXT'],
    ['source_label', 'TEXT'],
    ['settlement_month', 'TEXT']
  ] as const;
  for (const [column, type] of summaryColumns) {
    if (!columnNames.has(column)) {
      db.database.exec(`ALTER TABLE warehouse_outbound_import_batches ADD COLUMN ${column} ${type}`);
    }
  }
}

function ensureSalesReconciliationIdentityColumns(db: StagingDatabase) {
  const requiredColumns = [
    ['warehouse_outbound_lines', 'normalized_order_no', 'TEXT'],
    ['platform_orders', 'normalized_order_no', 'TEXT'],
    ['staged_sales_orders', 'normalized_order_no', 'TEXT'],
    ['staged_sales_orders', 'source_fingerprint', 'TEXT']
  ] as const;
  for (const [table, column, type] of requiredColumns) {
    const columns = db.database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((existing) => existing.name === column)) {
      db.database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }
  db.database.exec(
    'CREATE INDEX IF NOT EXISTS idx_platform_orders_normalized_identity ON platform_orders(platform, shop_id, normalized_order_no, status)'
  );
  db.database.exec(
    'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_normalized_identity ON warehouse_outbound_lines(shop_id, normalized_order_no, status)'
  );
  db.database.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_staged_sales_orders_normalized_version_unique
     ON staged_sales_orders(platform, shop_id, normalized_order_no, version_no)
     WHERE normalized_order_no IS NOT NULL`
  );
  db.database.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_staged_sales_orders_fingerprint_status_unique
     ON staged_sales_orders(platform, shop_id, normalized_order_no, source_fingerprint, status)
     WHERE normalized_order_no IS NOT NULL AND source_fingerprint IS NOT NULL`
  );
}

export function runMigrations(db: StagingDatabase) {
  if (process.env.ENABLE_LEGACY_DATA_REPAIR === 'true' && process.env.NODE_ENV === 'production') {
    const message = 'ENABLE_LEGACY_DATA_REPAIR cannot run in production.';
    console.warn(`[migrate] ${message}`);
    throw new Error(message);
  }
  db.database.exec('BEGIN');
  try {
    for (const migration of migrations) {
      db.database.exec(migration);
    }
    if (process.env.ENABLE_LEGACY_DATA_REPAIR === 'true') {
      runLegacyDataRepair(db);
    }
    ensureAuditLogColumns(db);
    ensureWarehouseOutboundImportSummaryColumns(db);
    ensureSalesReconciliationIdentityColumns(db);
    applyIntegrityConstraints(db);
    db.database.exec('COMMIT');
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = openStagingDatabase(loadConfig().dbPath);
  runMigrations(database);
  database.close();
  console.info(`SQLite migrations completed at ${database.path}`);
}
