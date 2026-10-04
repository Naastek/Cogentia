import { salesApprovalSchemaSql } from '../workflows/salesApproval/schema.js';
import { outboundPackageIdentitySql } from './outboundPackageSql.js';
import { measureTestPhase } from '../observability/testTiming.js';
import { supplyChainSchemaSql } from '../workflows/supplyChain/schema.js';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../config.js';
import { openStagingDatabase, queryOne, queryRows, type PostgresExecutor, type StagingDatabase } from './connection.js';
import { ensureExternalApiDataRevisionSchema } from './externalApiDataRevision.js';

const productVersionNumericOrderSql = "CASE WHEN version_no ~ '^[Vv][0-9]+$' THEN CAST(SUBSTR(version_no, 2) AS NUMERIC) ELSE -1 END";

const migrations = [
  ...supplyChainSchemaSql,
  `CREATE TABLE IF NOT EXISTS assessment_integrations (
    id TEXT PRIMARY KEY, config_json JSONB NOT NULL, secret TEXT NOT NULL, revision INTEGER NOT NULL,
    last_status TEXT NOT NULL DEFAULT 'idle', last_message TEXT, last_synced_at TEXT,
    last_attempt_at TEXT, lease_until TEXT, sync_token TEXT
  )`,
  `ALTER TABLE assessment_integrations ADD COLUMN IF NOT EXISTS last_success_scope TEXT`,
  `ALTER TABLE assessment_integrations ADD COLUMN IF NOT EXISTS source_report JSONB`,
  `ALTER TABLE assessment_integrations ADD COLUMN IF NOT EXISTS last_source_identity JSONB`,
  `CREATE TABLE IF NOT EXISTS assessment_documents (
    id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, month TEXT NOT NULL,
    data_json JSONB NOT NULL, fingerprint TEXT NOT NULL, config_revision INTEGER NOT NULL,
    synced_at TEXT NOT NULL, is_current BOOLEAN NOT NULL DEFAULT true,
    UNIQUE(employee_id,month)
  )`,
  `ALTER TABLE assessment_documents ADD COLUMN IF NOT EXISTS content_revision BIGINT NOT NULL DEFAULT 1`,
  `ALTER TABLE assessment_documents ADD COLUMN IF NOT EXISTS content_fingerprint TEXT`,
  `ALTER TABLE assessment_documents ADD COLUMN IF NOT EXISTS archive_state TEXT`,
  `CREATE TABLE IF NOT EXISTS assessment_monthly_deadlines (
    month TEXT PRIMARY KEY, deadline DATE NOT NULL, actor_id TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS assessment_employee_confirmations (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES assessment_documents(id),
    employee_id TEXT NOT NULL, content_revision BIGINT NOT NULL, content_fingerprint TEXT NOT NULL,
    version TEXT NOT NULL, data_json JSONB NOT NULL, actor_id TEXT NOT NULL,
    confirmed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(document_id,content_revision), UNIQUE(document_id,version)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_assessment_employee_confirmations_document ON assessment_employee_confirmations(document_id,content_revision DESC)`,
  `CREATE TABLE IF NOT EXISTS assessment_ownership_confirmations (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES assessment_documents(id),
    employee_id TEXT NOT NULL, fingerprint TEXT NOT NULL, config_revision INTEGER NOT NULL,
    actor_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(document_id,fingerprint,config_revision)
  )`,
  `CREATE TABLE IF NOT EXISTS assessment_bindings (
    user_id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT true
  )`,
  `CREATE TABLE IF NOT EXISTS assessment_exports (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES assessment_documents(id),
    fingerprint TEXT NOT NULL, version INTEGER NOT NULL, html TEXT NOT NULL, actor_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(document_id,fingerprint), UNIQUE(document_id,version)
  )`,
  `ALTER TABLE assessment_exports ADD COLUMN IF NOT EXISTS data_json JSONB`,
  `ALTER TABLE assessment_exports ADD COLUMN IF NOT EXISTS content_version TEXT`,
  `CREATE TABLE IF NOT EXISTS assessment_events (
    id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, action TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `ALTER TABLE assessment_events ADD COLUMN IF NOT EXISTS data_json JSONB`,

  `CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    name TEXT NOT NULL,
    permissions_json TEXT NOT NULL,
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (role_id) REFERENCES roles(id)
  )`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS manager_user_id TEXT REFERENCES users(id)`,
  `CREATE INDEX IF NOT EXISTS idx_users_manager_user_id ON users(manager_user_id)`,
  ...salesApprovalSchemaSql,
  `CREATE TABLE IF NOT EXISTS products (
    product_id TEXT PRIMARY KEY,
    product_code TEXT NOT NULL,
    product_name TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS product_catalog_options (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS sales_units (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    sales_unit_code TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS sales_units_optional (
    id TEXT PRIMARY KEY,
    product_id TEXT,
    sales_unit_code TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_unit_components (
    id TEXT PRIMARY KEY,
    sales_unit_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    quantity DOUBLE PRECISION NOT NULL DEFAULT 1,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (sales_unit_id) REFERENCES sales_units(id),
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS product_relations (
    id TEXT PRIMARY KEY,
    relation_key TEXT NOT NULL UNIQUE,
    product_id TEXT NOT NULL,
    related_product_id TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (product_id) REFERENCES products(product_id),
    FOREIGN KEY (related_product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS warehouses (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS factories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_goods_inventory_snapshots (
    id TEXT PRIMARY KEY,
    cutoff_date TEXT NOT NULL,
    warehouse_id TEXT NOT NULL,
    goods_id TEXT NOT NULL,
    goods_code TEXT NOT NULL,
    goods_name TEXT NOT NULL,
    quantity DOUBLE PRECISION NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS factory_inventory_snapshots (
    id TEXT PRIMARY KEY,
    cutoff_date TEXT NOT NULL,
    factory_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    product_code TEXT NOT NULL,
    product_name TEXT NOT NULL,
    material_type TEXT NOT NULL,
    batch_no TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (factory_id) REFERENCES factories(id),
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS channel_quotes (
    id TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    channel_label TEXT NOT NULL,
    sales_unit_code TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS platform_shops (
    id TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    platform TEXT NOT NULL,
    shop TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS integration_connectors (
    id TEXT PRIMARY KEY,
    platform_code TEXT NOT NULL,
    display_name TEXT NOT NULL,
    auth_mode TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS integration_credentials (
    id TEXT PRIMARY KEY,
    connector_id TEXT NOT NULL,
    credential_kind TEXT NOT NULL,
    encrypted_payload TEXT NOT NULL,
    key_version TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (connector_id) REFERENCES integration_connectors(id)
  )`,
  `CREATE TABLE IF NOT EXISTS integration_capability_snapshots (
    id TEXT PRIMARY KEY,
    connector_id TEXT NOT NULL,
    platform_code TEXT NOT NULL,
    capability TEXT NOT NULL,
    state TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (connector_id) REFERENCES integration_connectors(id)
  )`,
  `CREATE TABLE IF NOT EXISTS integration_sync_jobs (
    id TEXT PRIMARY KEY,
    connector_id TEXT NOT NULL,
    job_type TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_at TEXT,
    completed_at TEXT,
    FOREIGN KEY (connector_id) REFERENCES integration_connectors(id)
  )`,
  `CREATE TABLE IF NOT EXISTS integration_sync_cursors (
    id TEXT PRIMARY KEY,
    connector_id TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    cursor_value TEXT,
    data_through_at TEXT,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (connector_id) REFERENCES integration_connectors(id)
  )`,
  `CREATE TABLE IF NOT EXISTS quote_history (
    id TEXT PRIMARY KEY,
    quote_id TEXT NOT NULL,
    quote_version TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS influencer_commissions (
    id TEXT PRIMARY KEY,
    commission_mode TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS profit_expense_ledger (
    id TEXT PRIMARY KEY,
    expense_date TEXT,
    category TEXT NOT NULL,
    amount DOUBLE PRECISION,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS month_close_snapshots (
    id TEXT PRIMARY KEY,
    settlement_month TEXT NOT NULL,
    locked INTEGER NOT NULL DEFAULT 0,
    snapshot_type TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS performance_attributions (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    attribution_ratio DOUBLE PRECISION,
    attribution_amount DOUBLE PRECISION,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_import_batches (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    rows_json TEXT NOT NULL,
    mapping_json TEXT NOT NULL,
    validation_json TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    posted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_outbound_source_files (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT REFERENCES warehouses(id) ON DELETE RESTRICT,
    original_filename TEXT NOT NULL CHECK (char_length(original_filename) BETWEEN 1 AND 512),
    file_content BYTEA NOT NULL,
    sha256 TEXT NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    byte_size BIGINT NOT NULL CHECK (byte_size > 0),
    uploaded_by_user_id TEXT NOT NULL CHECK (char_length(uploaded_by_user_id) BETWEEN 1 AND 200),
    uploaded_by_name TEXT NOT NULL CHECK (char_length(uploaded_by_name) BETWEEN 1 AND 200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE OR REPLACE FUNCTION prevent_warehouse_outbound_source_file_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF octet_length(OLD.file_content) > 0
        AND octet_length(NEW.file_content) = 0
        AND NEW.id IS NOT DISTINCT FROM OLD.id
        AND NEW.warehouse_id IS NOT DISTINCT FROM OLD.warehouse_id
        AND NEW.original_filename IS NOT DISTINCT FROM OLD.original_filename
        AND NEW.sha256 IS NOT DISTINCT FROM OLD.sha256
        AND NEW.byte_size IS NOT DISTINCT FROM OLD.byte_size
        AND NEW.uploaded_by_user_id IS NOT DISTINCT FROM OLD.uploaded_by_user_id
        AND NEW.uploaded_by_name IS NOT DISTINCT FROM OLD.uploaded_by_name
        AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
      THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'warehouse outbound source files are immutable' USING ERRCODE = '55000';
    END;
    $$`,
  `DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = 'warehouse_outbound_source_files_immutable'
          AND tgrelid = 'warehouse_outbound_source_files'::regclass
      ) THEN
        CREATE TRIGGER warehouse_outbound_source_files_immutable
          BEFORE UPDATE ON warehouse_outbound_source_files
          FOR EACH ROW EXECUTE FUNCTION prevent_warehouse_outbound_source_file_mutation();
      END IF;
    END;
    $$`,
  `CREATE TABLE IF NOT EXISTS warehouse_outbound_import_batches (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT NOT NULL,
    source_file_id TEXT REFERENCES warehouse_outbound_source_files(id) ON DELETE RESTRICT,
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
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    posted_at TEXT,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_outbound_source_file_attempts (
    id TEXT PRIMARY KEY,
    source_file_id TEXT NOT NULL REFERENCES warehouse_outbound_source_files(id) ON DELETE RESTRICT,
    batch_id TEXT REFERENCES warehouse_outbound_import_batches(id) ON DELETE RESTRICT,
    stage TEXT NOT NULL CHECK (stage IN ('inspect', 'preview', 'confirm', 'recheck')),
    status TEXT NOT NULL CHECK (status IN ('started', 'succeeded', 'failed')),
    error_code TEXT CHECK (error_code IS NULL OR error_code ~ '^[A-Z][A-Z0-9_]{2,79}$'),
    template_id TEXT,
    template_version INTEGER CHECK (template_version IS NULL OR template_version > 0),
    template_type TEXT,
    scope_mode TEXT CHECK (scope_mode IS NULL OR scope_mode IN ('month_range', 'exact_date')),
    scope_start DATE,
    scope_end DATE,
    operator_id TEXT NOT NULL CHECK (char_length(operator_id) BETWEEN 1 AND 200),
    operator_name TEXT NOT NULL CHECK (char_length(operator_name) BETWEEN 1 AND 200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT warehouse_outbound_source_file_attempts_failure_check CHECK (
      (status = 'failed' AND error_code IS NOT NULL) OR
      (status <> 'failed' AND error_code IS NULL)
    ),
    CONSTRAINT warehouse_outbound_source_file_attempts_scope_check CHECK (
      (scope_mode IS NULL AND scope_start IS NULL AND scope_end IS NULL) OR
      (scope_mode IS NOT NULL AND scope_start IS NOT NULL AND scope_end IS NOT NULL AND scope_start <= scope_end)
    )
  )`,
  `CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_source_files_created
    ON warehouse_outbound_source_files(created_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_source_file_attempts_source
    ON warehouse_outbound_source_file_attempts(source_file_id, created_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_source_file_attempts_batch
    ON warehouse_outbound_source_file_attempts(batch_id)
    WHERE batch_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS warehouse_outbound_import_rows (
    batch_id TEXT NOT NULL,
    row_no INTEGER NOT NULL,
    source_json TEXT NOT NULL,
    matched_json TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (batch_id, row_no),
    FOREIGN KEY (batch_id) REFERENCES warehouse_outbound_import_batches(id)
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_outbound_batch_affected_orders (
    batch_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    normalized_order_no TEXT NOT NULL,
    order_no TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (batch_id, platform, shop_id, normalized_order_no),
    FOREIGN KEY (batch_id) REFERENCES warehouse_outbound_import_batches(id)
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
    system_order_no TEXT,
    normalized_system_order_no TEXT,
    source_sub_order_no TEXT,
    normalized_source_sub_order_no TEXT,
    source_document_no TEXT,
    normalized_source_document_no TEXT,
    source_line_key TEXT,
    quantity DOUBLE PRECISION NOT NULL,
    outbound_date TEXT NOT NULL,
    paid_date TEXT,
    order_no TEXT,
    normalized_order_no TEXT,
    express_no TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    superseded_by_batch_id TEXT,
    superseded_at TEXT,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_outbound_line_regions (
    line_id TEXT PRIMARY KEY,
    province_code TEXT,
    province_name TEXT,
    city_code TEXT,
    city_name TEXT,
    district_code TEXT,
    district_name TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (line_id) REFERENCES warehouse_outbound_lines(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS sales_order_attributions (
    id TEXT PRIMARY KEY,
    settlement_month TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    normalized_order_no TEXT NOT NULL,
    display_order_no TEXT NOT NULL,
    attributed_user_id TEXT NOT NULL,
    attributed_user_name TEXT NOT NULL,
    attributed_user_role TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active',
    change_reason TEXT,
    assigned_by TEXT NOT NULL,
    assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    data_json JSONB NOT NULL,
    FOREIGN KEY (attributed_user_id) REFERENCES users(id),
    UNIQUE (settlement_month, shop_id, normalized_order_no)
  )`,
  `CREATE TABLE IF NOT EXISTS sales_order_attribution_revisions (
    id TEXT PRIMARY KEY,
    attribution_id TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    normalized_order_no TEXT NOT NULL,
    display_order_no TEXT NOT NULL,
    version INTEGER NOT NULL,
    from_user_id TEXT,
    from_user_name TEXT,
    to_user_id TEXT NOT NULL,
    to_user_name TEXT NOT NULL,
    to_user_role TEXT NOT NULL,
    change_reason TEXT,
    changed_by TEXT NOT NULL,
    changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    data_json JSONB NOT NULL,
    FOREIGN KEY (attribution_id) REFERENCES sales_order_attributions(id),
    FOREIGN KEY (to_user_id) REFERENCES users(id),
    UNIQUE (attribution_id, version)
  )`,
  `CREATE TABLE IF NOT EXISTS outbound_line_duplicate_resolutions (
    issue_id TEXT PRIMARY KEY,
    decision TEXT NOT NULL CHECK (decision IN ('merge', 'independent')),
    canonical_line_id TEXT,
    line_ids_json TEXT NOT NULL,
    resolved_by TEXT NOT NULL,
    resolved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((decision = 'merge' AND canonical_line_id IS NOT NULL) OR (decision = 'independent' AND canonical_line_id IS NULL))
  )`,
  `CREATE TABLE IF NOT EXISTS outbound_line_region_corrections (
    line_id TEXT PRIMARY KEY,
    dataset_version TEXT NOT NULL,
    province_code TEXT NOT NULL,
    province_name TEXT NOT NULL,
    city_code TEXT NOT NULL,
    city_name TEXT NOT NULL,
    district_code TEXT,
    district_name TEXT,
    reason TEXT NOT NULL,
    corrected_by TEXT NOT NULL,
    corrected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    data_json JSONB NOT NULL,
    FOREIGN KEY (line_id) REFERENCES warehouse_outbound_lines(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS outbound_line_remark_options (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    normalized_label TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS outbound_line_remarks (
    line_id TEXT PRIMARY KEY,
    option_id TEXT,
    option_label_snapshot TEXT,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    data_json JSONB NOT NULL,
    FOREIGN KEY (line_id) REFERENCES warehouse_outbound_lines(id),
    FOREIGN KEY (option_id) REFERENCES outbound_line_remark_options(id)
  )`,
  `CREATE TABLE IF NOT EXISTS outbound_reconciliation_month_snapshots (
    settlement_month TEXT PRIMARY KEY,
    snapshot_version INTEGER NOT NULL,
    captured_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    data_json JSONB NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS master_data_correction_tasks (
    id TEXT PRIMARY KEY,
    task_type TEXT NOT NULL,
    parent_task_id TEXT,
    source_goods_id TEXT,
    source_batch_id TEXT,
    product_id TEXT,
    status TEXT NOT NULL,
    assignee_role TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT,
    FOREIGN KEY (parent_task_id) REFERENCES master_data_correction_tasks(id),
    FOREIGN KEY (product_id) REFERENCES products(product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS platform_shop_aliases (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    raw_shop_name TEXT NOT NULL,
    normalized_raw_shop_name TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_shop_corrections (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    operator TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_shop_mapping_jobs (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed')),
    request_hash TEXT NOT NULL,
    assignments_json TEXT NOT NULL,
    result_json TEXT NOT NULL DEFAULT '{}',
    error_status INTEGER,
    error_code TEXT,
    operator TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_shop_mappings (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    matching_code TEXT NOT NULL,
    normalized_matching_code TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
    FOREIGN KEY (shop_id) REFERENCES platform_shops(id) ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS warehouse_shop_field_history (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    source_shop_value TEXT NOT NULL,
    occurrence_count INTEGER NOT NULL CHECK (occurrence_count > 0),
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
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
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS correction_rows (
    id TEXT PRIMARY KEY,
    order_no TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    partial_refund_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS month_close_batches (
    id TEXT PRIMARY KEY,
    settlement_month TEXT NOT NULL UNIQUE,
    locked INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    diff_json TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    locked_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS commission_plan_versions (
    id TEXT PRIMARY KEY,
    plan_name TEXT NOT NULL,
    status TEXT NOT NULL,
    tiers_json TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS commission_settlement_snapshots (
    id TEXT PRIMARY KEY,
    settlement_month TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS platform_order_import_batches (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    settlement_month TEXT,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_data_exceptions (
    id TEXT PRIMARY KEY,
    exception_type TEXT NOT NULL,
    order_key TEXT NOT NULL,
    severity TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS dealer_price_import_batches (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
  )`,
  `CREATE TABLE IF NOT EXISTS sales_refund_records (
    id TEXT PRIMARY KEY,
    posted_order_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS content_accounts (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL DEFAULT 'douyin',
    account_name TEXT NOT NULL,
    account_handle TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS content_account_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active',
    data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS content_account_group_members (
    group_id TEXT NOT NULL REFERENCES content_account_groups(id),
    account_id TEXT NOT NULL REFERENCES content_accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (group_id, account_id)
  )`,
  `CREATE TABLE IF NOT EXISTS content_creators (
    id TEXT PRIMARY KEY,
    creator_name TEXT NOT NULL,
    creator_handle TEXT,
    creator_type TEXT NOT NULL CHECK (creator_type IN ('self_operated','selected_alliance','douyin_miniprogram')),
    status TEXT NOT NULL DEFAULT 'active',
    data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS content_videos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES content_accounts(id),
    creator_id TEXT REFERENCES content_creators(id),
    ownership_type TEXT NOT NULL CHECK (ownership_type IN ('self_operated','selected_alliance','douyin_miniprogram')),
    product_id TEXT REFERENCES products(product_id),
    promotion_status TEXT NOT NULL DEFAULT 'pending_mapping',
    review_status TEXT NOT NULL DEFAULT 'pending',
    owner_name TEXT,
    published_at TEXT,
    cover_url TEXT,
    source_primary TEXT NOT NULL DEFAULT 'manual',
    source_fresh_at TEXT,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS content_video_external_identities (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL REFERENCES content_videos(id),
    source_key TEXT NOT NULL,
    external_video_id TEXT NOT NULL,
    external_url TEXT,
    source_fingerprint TEXT,
    verified_at TEXT,
    verification_status TEXT CHECK (verification_status IN ('confirmed', 'pending', 'rejected')),
    verification_method TEXT,
    verified_by TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(source_key, external_video_id)
  )`,
  `CREATE TABLE IF NOT EXISTS content_promotion_scenes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS content_video_promotion_scenes (
    video_id TEXT NOT NULL REFERENCES content_videos(id),
    scene_id TEXT NOT NULL REFERENCES content_promotion_scenes(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (video_id, scene_id)
  )`,
  `CREATE TABLE IF NOT EXISTS content_labels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    color TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS content_video_labels (
    video_id TEXT NOT NULL REFERENCES content_videos(id),
    label_id TEXT NOT NULL REFERENCES content_labels(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (video_id, label_id)
  )`,
  `CREATE TABLE IF NOT EXISTS content_metric_daily (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL REFERENCES content_videos(id),
    metric_date TEXT NOT NULL,
    source_key TEXT NOT NULL,
    play_count BIGINT CHECK (play_count >= 0),
    like_count BIGINT CHECK (like_count >= 0),
    comment_count BIGINT CHECK (comment_count >= 0),
    share_count BIGINT CHECK (share_count >= 0),
    completion_rate DOUBLE PRECISION CHECK (completion_rate IS NULL OR (completion_rate >= 0 AND completion_rate <= 1)),
    ad_spend_cents BIGINT CHECK (ad_spend_cents >= 0),
    attributed_payment_cents BIGINT CHECK (attributed_payment_cents >= 0),
    orders_count BIGINT CHECK (orders_count >= 0),
    source_fresh_at TEXT,
    coverage_status TEXT NOT NULL DEFAULT 'partial',
    data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(video_id, metric_date, source_key)
  )`,
  `CREATE TABLE IF NOT EXISTS content_saved_views (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id),
    name TEXT NOT NULL,
    view_kind TEXT NOT NULL,
    config_json TEXT NOT NULL,
    is_shared BOOLEAN NOT NULL DEFAULT false,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  // Manual content spreadsheets are retained as an auditable raw warehouse. They are
  // deliberately separate from content_metric_daily until each heterogeneous report
  // has an approved, lossless metric mapping and fact grain.
  `CREATE TABLE IF NOT EXISTS content_import_batches (
    id TEXT PRIMARY KEY,
    transport TEXT NOT NULL CHECK (transport IN ('manual_xlsx')),
    origin_platform TEXT NOT NULL,
    report_type TEXT NOT NULL,
    report_level TEXT,
    source_filename TEXT NOT NULL,
    source_fingerprint TEXT NOT NULL,
    content_fingerprint TEXT,
    schema_version TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('checked', 'confirmed', 'failed')),
    storage_stage TEXT NOT NULL CHECK (storage_stage IN ('raw_checked', 'raw_confirmed')),
    source_period_start TEXT,
    source_period_end TEXT,
    detected_period_start TEXT,
    detected_period_end TEXT,
    accepted_rows INTEGER NOT NULL DEFAULT 0 CHECK (accepted_rows >= 0),
    rejected_rows INTEGER NOT NULL DEFAULT 0 CHECK (rejected_rows >= 0),
    ignored_summary_rows INTEGER NOT NULL DEFAULT 0 CHECK (ignored_summary_rows >= 0),
    projected_facts INTEGER NOT NULL DEFAULT 0 CHECK (projected_facts >= 0),
    warning_count INTEGER NOT NULL DEFAULT 0 CHECK (warning_count >= 0),
    failure_code TEXT,
    failure_message TEXT,
    failure_request_id TEXT,
    checked_at TEXT NOT NULL,
    checked_by TEXT,
    confirmed_at TEXT,
    confirmed_by TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(transport, source_fingerprint)
  )`,
  `CREATE TABLE IF NOT EXISTS content_import_rows (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL REFERENCES content_import_batches(id),
    row_no INTEGER NOT NULL CHECK (row_no > 0),
    row_status TEXT NOT NULL CHECK (row_status IN ('accepted', 'rejected')),
    rejection_code TEXT,
    observation_date TEXT,
    raw_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(batch_id, row_no)
  )`,
  // The raw import row remains the immutable audit source.  Confirmed rows are
  // projected into this separately-versioned analysis fact table; heterogeneous
  // product, plan, material, account, traffic and video reports must never be
  // coerced into the canonical-video daily metric table.
  // A canonical content entity is intentionally a small identity master, not a
  // replacement fact table.  It only represents an explicitly supplied
  // platform content/work/video identifier; titles must never create or merge
  // identities because they are mutable and non-unique.
  `CREATE TABLE IF NOT EXISTS content_canonical_entities (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    content_id TEXT NOT NULL,
    display_name TEXT,
    fields_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(platform, content_id)
  )`,
  `CREATE TABLE IF NOT EXISTS content_canonical_identities (
    id TEXT PRIMARY KEY,
    canonical_entity_id TEXT NOT NULL REFERENCES content_canonical_entities(id),
    platform TEXT NOT NULL,
    external_content_id TEXT NOT NULL,
    source_header TEXT NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    UNIQUE(platform, external_content_id)
  )`,
  `CREATE TABLE IF NOT EXISTS content_analysis_facts (
    id TEXT PRIMARY KEY,
    import_row_id TEXT NOT NULL UNIQUE REFERENCES content_import_rows(id),
    batch_id TEXT NOT NULL REFERENCES content_import_batches(id),
    source_key TEXT NOT NULL DEFAULT 'manual',
    origin_platform TEXT NOT NULL,
    report_type TEXT NOT NULL,
    report_level TEXT,
    fact_grain TEXT NOT NULL CHECK (fact_grain IN ('daily', 'period_snapshot', 'work_snapshot')),
    period_start TEXT,
    period_end TEXT,
    observation_date TEXT,
    entity_kind TEXT NOT NULL,
    entity_key TEXT NOT NULL,
    entity_name TEXT,
    canonical_entity_id TEXT REFERENCES content_canonical_entities(id),
    dimensions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    attributes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    mapping_version TEXT NOT NULL,
    logical_fact_key TEXT NOT NULL,
    is_current BOOLEAN NOT NULL DEFAULT true,
    superseded_at TEXT,
    coverage_status TEXT NOT NULL DEFAULT 'observed_only',
    confirmed_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS content_change_logs (
    id TEXT PRIMARY KEY,
    video_id TEXT REFERENCES content_videos(id),
    action TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    summary_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS content_object_classifications (
    id TEXT PRIMARY KEY,
    object_kind TEXT NOT NULL CHECK (object_kind IN ('material', 'plan')),
    object_key TEXT NOT NULL CHECK (char_length(object_key) BETWEEN 1 AND 500),
    product_id TEXT REFERENCES products(product_id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(object_kind, object_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_content_object_classifications_product
    ON content_object_classifications(product_id)
    WHERE product_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS content_object_change_logs (
    id TEXT PRIMARY KEY,
    object_kind TEXT NOT NULL CHECK (object_kind IN ('material', 'plan')),
    object_key TEXT NOT NULL,
    action TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    summary_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_content_object_change_logs_object
    ON content_object_change_logs(object_kind, object_key, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS content_shop_product_maps (
    id TEXT PRIMARY KEY,
    shop_product_id TEXT NOT NULL UNIQUE,
    shop_product_name TEXT,
    product_id TEXT REFERENCES products(product_id),
    confirmed_by TEXT,
    confirmed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_content_shop_product_maps_product
    ON content_shop_product_maps(product_id)
    WHERE product_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS sales_refund_lines (
    id TEXT PRIMARY KEY,
    refund_record_id TEXT NOT NULL,
    posted_sales_line_id TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_refund_events (
    id TEXT PRIMARY KEY,
    refund_record_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_refund_adjustments (
    id TEXT PRIMARY KEY,
    refund_record_id TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_adjustment_versions (
    id TEXT PRIMARY KEY,
    adjustment_id TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    version_no INTEGER NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sales_historical_source_adjustments (
    id TEXT PRIMARY KEY,
    order_key TEXT NOT NULL,
    settlement_month TEXT NOT NULL,
    source_fingerprint TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json JSONB NOT NULL,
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
    data_json JSONB NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    operator TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    data_json JSONB NOT NULL,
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
  `CREATE TABLE IF NOT EXISTS table_views (
    view_id TEXT PRIMARY KEY,
    table_key TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('personal', 'role', 'system')),
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    layout_json JSONB NOT NULL,
    filters_json JSONB NOT NULL,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_by TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((scope IN ('personal', 'role') AND owner_id <> '') OR (scope = 'system' AND owner_id = ''))
  )`,
  `CREATE TABLE IF NOT EXISTS table_view_personal_defaults (
    user_id TEXT NOT NULL,
    table_key TEXT NOT NULL,
    view_id TEXT REFERENCES table_views(view_id) ON DELETE CASCADE,
    code_view_id TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, table_key),
    CHECK ((view_id IS NOT NULL AND code_view_id IS NULL) OR (view_id IS NULL AND code_view_id IS NOT NULL))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_product_cost_versions_product ON product_cost_versions(product_id)',
  `CREATE INDEX IF NOT EXISTS idx_product_cost_versions_latest_numeric ON product_cost_versions(product_id, effective_from DESC, (${productVersionNumericOrderSql}) DESC, version_no DESC)`,
  'CREATE INDEX IF NOT EXISTS idx_product_catalog_options_kind ON product_catalog_options(kind)',
  'CREATE INDEX IF NOT EXISTS idx_product_price_versions_product ON product_price_versions(product_id)',
  `CREATE INDEX IF NOT EXISTS idx_product_price_versions_latest_numeric ON product_price_versions(product_id, effective_from DESC, (${productVersionNumericOrderSql}) DESC, version_no DESC)`,
  'CREATE INDEX IF NOT EXISTS idx_sales_units_product ON sales_units(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_units_optional_product ON sales_units_optional(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_units_optional_code ON sales_units_optional(sales_unit_code)',
  'CREATE INDEX IF NOT EXISTS idx_master_data_correction_tasks_type_status ON master_data_correction_tasks(task_type, status, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_master_data_correction_tasks_parent ON master_data_correction_tasks(parent_task_id)',
  'CREATE INDEX IF NOT EXISTS idx_master_data_correction_tasks_goods ON master_data_correction_tasks(source_goods_id)',
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_master_data_correction_tasks_active_goods_unique
   ON master_data_correction_tasks(source_goods_id)
   WHERE task_type = 'goods_correction' AND status IN ('pending', 'blocked', 'ready')`,
  'CREATE INDEX IF NOT EXISTS idx_product_relations_product ON product_relations(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_product_relations_related_product ON product_relations(related_product_id)',
  'CREATE INDEX IF NOT EXISTS idx_warehouses_status ON warehouses(status)',
  'CREATE INDEX IF NOT EXISTS idx_factories_status ON factories(status)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_factories_name_unique ON factories(name)',
  'CREATE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_warehouse ON sales_unit_warehouse_codes(warehouse_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_sales_unit ON sales_unit_warehouse_codes(sales_unit_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_product_name ON sales_unit_warehouse_codes(product_name)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_snapshots_day_warehouse_product ON inventory_snapshots(cutoff_date, warehouse_id, product_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_goods_inventory_day_warehouse_goods ON warehouse_goods_inventory_snapshots(cutoff_date, warehouse_id, goods_id)',
  'CREATE INDEX IF NOT EXISTS idx_inventory_snapshots_cutoff ON inventory_snapshots(cutoff_date)',
  'CREATE INDEX IF NOT EXISTS idx_inventory_snapshots_warehouse ON inventory_snapshots(warehouse_id)',
  'CREATE INDEX IF NOT EXISTS idx_inventory_snapshots_product ON inventory_snapshots(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_factory_inventory_cutoff ON factory_inventory_snapshots(cutoff_date)',
  'CREATE INDEX IF NOT EXISTS idx_factory_inventory_factory ON factory_inventory_snapshots(factory_id)',
  'CREATE INDEX IF NOT EXISTS idx_factory_inventory_product ON factory_inventory_snapshots(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_quote_history_quote ON quote_history(quote_id)',
  'CREATE INDEX IF NOT EXISTS idx_month_close_snapshots_month ON month_close_snapshots(settlement_month)',
  'CREATE INDEX IF NOT EXISTS idx_sales_import_batches_status ON sales_import_batches(status)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_batches_warehouse ON warehouse_outbound_import_batches(warehouse_id)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_batches_status ON warehouse_outbound_import_batches(status)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_import_rows_batch ON warehouse_outbound_import_rows(batch_id, row_no)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_warehouse_date ON warehouse_outbound_lines(warehouse_id, outbound_date)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_warehouse_date_status ON warehouse_outbound_lines(warehouse_id, outbound_date, status)',
  "CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_active_date ON warehouse_outbound_lines(outbound_date, id) WHERE status = 'active'",
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_warehouse_order_express_status ON warehouse_outbound_lines(warehouse_id, order_no, express_no, status)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_shop ON warehouse_outbound_lines(shop_id)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_sales_unit ON warehouse_outbound_lines(sales_unit_id)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_batch ON warehouse_outbound_lines(batch_id)',
  `CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_package_order ON warehouse_outbound_lines USING hash ((${outboundPackageIdentitySql('warehouse_outbound_lines')[2]})) WHERE status = 'active'`,
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_line_regions_province ON warehouse_outbound_line_regions(province_code)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_line_regions_city ON warehouse_outbound_line_regions(city_code)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_line_regions_district ON warehouse_outbound_line_regions(district_code)',
  'CREATE INDEX IF NOT EXISTS idx_outbound_line_region_corrections_province ON outbound_line_region_corrections(province_code)',
  'CREATE INDEX IF NOT EXISTS idx_outbound_line_region_corrections_city ON outbound_line_region_corrections(city_code)',
  'CREATE INDEX IF NOT EXISTS idx_outbound_line_region_corrections_district ON outbound_line_region_corrections(district_code)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_outbound_line_remark_options_normalized_active ON outbound_line_remark_options(normalized_label) WHERE status = \'active\'',
  'CREATE INDEX IF NOT EXISTS idx_outbound_line_remarks_option ON outbound_line_remarks(option_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_order_attributions_month_user ON sales_order_attributions(settlement_month, attributed_user_id)',
  'CREATE INDEX IF NOT EXISTS idx_sales_order_attribution_revisions_identity ON sales_order_attribution_revisions(settlement_month, shop_id, normalized_order_no, version)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_warehouse_source_sku_upper ON warehouse_outbound_lines(warehouse_id, upper(source_sku_code))',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_shop_aliases_normalized ON platform_shop_aliases(normalized_raw_shop_name)',
  'CREATE INDEX IF NOT EXISTS idx_platform_shop_aliases_shop ON platform_shop_aliases(shop_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_shop_mappings_identity ON warehouse_shop_mappings(warehouse_id, normalized_matching_code)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_shop_mappings_shop ON warehouse_shop_mappings(shop_id)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_shop_mapping_jobs_status_created ON warehouse_shop_mapping_jobs(status, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_warehouse_shop_field_history_warehouse_seen ON warehouse_shop_field_history(warehouse_id, last_seen_at)',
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
  'CREATE INDEX IF NOT EXISTS idx_table_preferences_user ON table_preferences(user_id, table_key)',
  'CREATE INDEX IF NOT EXISTS idx_table_views_resolution ON table_views(table_key, scope, owner_id, is_default)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_table_views_owner_name_unique ON table_views(table_key, scope, owner_id, lower(name))',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_table_views_scope_default_unique ON table_views(table_key, scope, owner_id) WHERE is_default',
  'CREATE INDEX IF NOT EXISTS idx_table_view_personal_defaults_view ON table_view_personal_defaults(view_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_content_account_groups_name_unique ON content_account_groups(name)',
  'CREATE INDEX IF NOT EXISTS idx_content_videos_account_published ON content_videos(account_id, published_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_content_videos_product ON content_videos(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_content_videos_creator ON content_videos(creator_id)',
  'CREATE INDEX IF NOT EXISTS idx_content_metric_daily_video_date ON content_metric_daily(video_id, metric_date DESC)',
  'CREATE INDEX IF NOT EXISTS idx_content_import_batches_status_checked ON content_import_batches(status, checked_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_content_import_rows_batch_status_date ON content_import_rows(batch_id, row_status, observation_date)',
  'CREATE INDEX IF NOT EXISTS idx_content_analysis_facts_batch ON content_analysis_facts(batch_id)',
  'CREATE INDEX IF NOT EXISTS idx_content_analysis_facts_current_report_date ON content_analysis_facts(report_type, observation_date) WHERE is_current',
  'CREATE INDEX IF NOT EXISTS idx_content_canonical_entities_platform_content ON content_canonical_entities(platform, content_id)',
  'CREATE INDEX IF NOT EXISTS idx_content_canonical_identities_entity ON content_canonical_identities(canonical_entity_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_content_analysis_facts_current_logical_unique ON content_analysis_facts(logical_fact_key) WHERE is_current',
  'CREATE INDEX IF NOT EXISTS idx_content_saved_views_user_kind ON content_saved_views(user_id, view_kind)'
];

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
export async function applyIntegrityConstraints(db: PostgresExecutor) {
  const warn = (message: string) => {
    if (process.env.NODE_ENV !== 'test') {
      console.warn(message);
    }
  };

  const duplicateProductCode = await queryOne<{ product_code: string }>(db, 'SELECT product_code FROM products GROUP BY product_code HAVING COUNT(*) > 1 LIMIT 1');
  if (duplicateProductCode) {
    warn(`[migrate] 检测到重复 product_code（如 ${duplicateProductCode.product_code}），暂不建立唯一索引；请先去重。`);
    await db.query('CREATE INDEX IF NOT EXISTS idx_products_product_code ON products(product_code)');
  } else {
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_products_product_code_unique ON products(product_code)');
  }

  const normalizedLoginExpression = "lower(COALESCE(NULLIF(data_json ->> 'loginAccount', ''), email))";
  const duplicateNormalizedLogin = await queryOne<{ login: string }>(
    db,
    `SELECT ${normalizedLoginExpression} AS login FROM users WHERE ${normalizedLoginExpression} <> '' GROUP BY ${normalizedLoginExpression} HAVING COUNT(*) > 1 LIMIT 1`
  );
  if (duplicateNormalizedLogin) {
    warn(`[migrate] 检测到重复登录账号（如 ${duplicateNormalizedLogin.login}），暂不建立唯一索引；请先清理登录歧义。`);
    await db.query(`CREATE INDEX IF NOT EXISTS idx_users_normalized_login ON users((${normalizedLoginExpression})) WHERE ${normalizedLoginExpression} <> ''`);
  } else {
    await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_normalized_login_unique ON users((${normalizedLoginExpression})) WHERE ${normalizedLoginExpression} <> ''`);
  }
  const duplicateUserEmail = await queryOne<{ email: string }>(db, "SELECT lower(email) AS email FROM users WHERE email <> '' GROUP BY lower(email) HAVING COUNT(*) > 1 LIMIT 1");
  if (duplicateUserEmail) {
    warn(`[migrate] 检测到重复用户 email（如 ${duplicateUserEmail.email}），暂不建立唯一索引；请先清理登录歧义。`);
    await db.query("CREATE INDEX IF NOT EXISTS idx_users_email ON users(lower(email)) WHERE email <> ''");
  } else {
    await db.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(lower(email)) WHERE email <> ''");
  }

  const duplicateCatalogCode = await queryOne<{ kind: string; code: string }>(
    db,
    'SELECT kind, upper(code) AS code FROM product_catalog_options GROUP BY kind, upper(code) HAVING COUNT(*) > 1 LIMIT 1'
  );
  if (duplicateCatalogCode) {
    warn(`[migrate] 检测到重复产品目录编码（${duplicateCatalogCode.kind}/${duplicateCatalogCode.code}），暂不建立唯一索引；请先去重。`);
    await db.query('CREATE INDEX IF NOT EXISTS idx_product_catalog_options_code ON product_catalog_options(kind, upper(code))');
  } else {
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_product_catalog_options_code_unique ON product_catalog_options(kind, upper(code))');
  }
  const duplicateCatalogName = await queryOne<{ kind: string; name: string }>(
    db,
    'SELECT kind, name FROM product_catalog_options GROUP BY kind, name HAVING COUNT(*) > 1 LIMIT 1'
  );
  if (duplicateCatalogName) {
    warn(
      `[migrate] 检测到重复产品目录名称（${duplicateCatalogName.kind}/${duplicateCatalogName.name}），稳定 optionId 回填将跳过歧义项；请在产品中心手工确认。`
    );
  }
  await db.query('CREATE INDEX IF NOT EXISTS idx_product_catalog_options_name ON product_catalog_options(kind, name)');

  const duplicateCostVersion = await queryOne<{ product_id: string; version_no: string }>(
    db,
    'SELECT product_id, version_no FROM product_cost_versions GROUP BY product_id, version_no HAVING COUNT(*) > 1 LIMIT 1'
  );
  if (duplicateCostVersion) {
    warn(`[migrate] 检测到重复成本版本（${duplicateCostVersion.product_id}/${duplicateCostVersion.version_no}），暂不建立唯一索引；请先去重。`);
    await db.query('CREATE INDEX IF NOT EXISTS idx_product_cost_versions_product_version ON product_cost_versions(product_id, version_no)');
  } else {
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_product_cost_versions_product_version_unique ON product_cost_versions(product_id, version_no)');
  }

  const duplicatePriceVersion = await queryOne<{ product_id: string; version_no: string }>(
    db,
    'SELECT product_id, version_no FROM product_price_versions GROUP BY product_id, version_no HAVING COUNT(*) > 1 LIMIT 1'
  );
  if (duplicatePriceVersion) {
    warn(`[migrate] 检测到重复价格版本（${duplicatePriceVersion.product_id}/${duplicatePriceVersion.version_no}），暂不建立唯一索引；请先去重。`);
    await db.query('CREATE INDEX IF NOT EXISTS idx_product_price_versions_product_version ON product_price_versions(product_id, version_no)');
  } else {
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_product_price_versions_product_version_unique ON product_price_versions(product_id, version_no)');
  }

  const duplicateSalesUnitCode = await queryOne<{ sales_unit_code: string }>(
    db,
    `SELECT normalized.sales_unit_code
     FROM (
       SELECT upper(sales_unit_code) AS sales_unit_code FROM sales_units
       UNION ALL
       SELECT upper(sales_unit_code) AS sales_unit_code FROM sales_units_optional
     ) normalized
     GROUP BY normalized.sales_unit_code
     HAVING COUNT(*) > 1
     LIMIT 1`
  );
  if (duplicateSalesUnitCode) {
    warn(`[migrate] 检测到重复货品编号（如 ${duplicateSalesUnitCode.sales_unit_code}），暂不建立唯一索引；请先去重。`);
    await db.query('CREATE INDEX IF NOT EXISTS idx_sales_units_sales_unit_code ON sales_units(upper(sales_unit_code))');
    await db.query('CREATE INDEX IF NOT EXISTS idx_sales_units_optional_sales_unit_code ON sales_units_optional(upper(sales_unit_code))');
  } else {
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_units_sales_unit_code_unique ON sales_units(upper(sales_unit_code))');
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_units_optional_sales_unit_code_unique ON sales_units_optional(upper(sales_unit_code))');
  }

  const duplicateActiveShopName = await queryOne<{ shop: string }>(
    db,
    "SELECT shop FROM platform_shops WHERE status NOT IN ('archived', '已归档') GROUP BY shop HAVING COUNT(*) > 1 LIMIT 1"
  );
  if (duplicateActiveShopName) {
    warn(`[migrate] 检测到重复启用店铺名称（如 ${duplicateActiveShopName.shop}），暂不建立唯一索引；请先整理店铺档案。`);
    await db.query("CREATE INDEX IF NOT EXISTS idx_platform_shops_active_name ON platform_shops(shop) WHERE status NOT IN ('archived', '已归档')");
  } else {
    await db.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_shops_active_name_unique ON platform_shops(shop) WHERE status NOT IN ('archived', '已归档')");
  }

  const duplicateWarehouseName = await queryOne<{ name: string }>(db, 'SELECT name FROM warehouses GROUP BY name HAVING COUNT(*) > 1 LIMIT 1');
  if (duplicateWarehouseName) {
    warn(`[migrate] 检测到重复仓库名称（如 ${duplicateWarehouseName.name}），暂不建立唯一索引；请先去重。`);
    await db.query('CREATE INDEX IF NOT EXISTS idx_warehouses_name ON warehouses(name)');
  } else {
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouses_name_unique ON warehouses(name)');
  }

  const duplicateSalesOrder = await queryOne<{ order_no: string; platform: string; shop: string }>(
    db,
      `SELECT order_no, platform, shop
       FROM sales_orders
       GROUP BY order_no, platform, shop
       HAVING COUNT(*) > 1
       LIMIT 1`
  );
  if (duplicateSalesOrder) {
    warn(
      `[migrate] 检测到重复销售订单（${duplicateSalesOrder.order_no}/${duplicateSalesOrder.platform}/${duplicateSalesOrder.shop}），暂不建立唯一索引；请先去重。`
    );
    await db.query('CREATE INDEX IF NOT EXISTS idx_sales_orders_order_scope ON sales_orders(order_no, platform, shop)');
  } else {
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_orders_order_scope_unique ON sales_orders(order_no, platform, shop)');
  }

  const duplicateWarehouseShippingCodes = await queryRows<{ id: string; shipping_code: string; duplicate_rank: number }>(
    db,
      `SELECT id, shipping_code, ROW_NUMBER() OVER (PARTITION BY shipping_code ORDER BY id) AS duplicate_rank
       FROM sales_unit_warehouse_codes
       WHERE shipping_code IN (
         SELECT shipping_code
         FROM sales_unit_warehouse_codes
         GROUP BY shipping_code
         HAVING COUNT(*) > 1
       )
       ORDER BY shipping_code, id`
  );
  if (duplicateWarehouseShippingCodes.length > 0) {
    const duplicateWarehouseShippingCode = duplicateWarehouseShippingCodes[0];
    warn(
      `[migrate] 检测到重复货品编号（如 ${duplicateWarehouseShippingCode.shipping_code}），暂不建立唯一索引；请先去重。`
    );
    await db.query('CREATE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_shipping_code ON sales_unit_warehouse_codes(shipping_code)');
  } else {
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_unit_warehouse_codes_shipping_code_unique ON sales_unit_warehouse_codes(shipping_code)');
  }
}

async function ensureAdditiveSchema(db: PostgresExecutor) {
  await db.query('ALTER TABLE table_view_personal_defaults ADD COLUMN IF NOT EXISTS code_view_id TEXT');
  await db.query('ALTER TABLE warehouse_outbound_import_batches ADD COLUMN IF NOT EXISTS source_file_id TEXT REFERENCES warehouse_outbound_source_files(id) ON DELETE RESTRICT');
  await db.query(`CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_import_batches_source_file
    ON warehouse_outbound_import_batches(source_file_id, created_at DESC, id DESC)
    WHERE source_file_id IS NOT NULL`);
  await db.query('ALTER TABLE content_import_batches ADD COLUMN IF NOT EXISTS ignored_summary_rows INTEGER NOT NULL DEFAULT 0 CHECK (ignored_summary_rows >= 0)');
  await db.query('ALTER TABLE content_import_batches ADD COLUMN IF NOT EXISTS projected_facts INTEGER NOT NULL DEFAULT 0 CHECK (projected_facts >= 0)');
  await db.query('ALTER TABLE content_import_batches ADD COLUMN IF NOT EXISTS failure_code TEXT');
  await db.query('ALTER TABLE content_import_batches ADD COLUMN IF NOT EXISTS failure_message TEXT');
  await db.query('ALTER TABLE content_import_batches ADD COLUMN IF NOT EXISTS content_fingerprint TEXT');
  await db.query('ALTER TABLE content_import_batches ADD COLUMN IF NOT EXISTS failure_request_id TEXT');
  await db.query("ALTER TABLE content_video_external_identities ADD COLUMN IF NOT EXISTS verification_status TEXT");
  await db.query("ALTER TABLE content_video_external_identities ADD COLUMN IF NOT EXISTS verification_method TEXT");
  await db.query("ALTER TABLE content_video_external_identities ADD COLUMN IF NOT EXISTS verified_by TEXT");
  // These tables and the nullable fact link are additive.  Existing imported
  // facts deliberately remain unlinked until a future explicit-ID projection;
  // title matching would create irreversible false joins.
  await db.query(`CREATE TABLE IF NOT EXISTS content_canonical_entities (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    content_id TEXT NOT NULL,
    display_name TEXT,
    fields_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(platform, content_id)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS content_canonical_identities (
    id TEXT PRIMARY KEY,
    canonical_entity_id TEXT NOT NULL REFERENCES content_canonical_entities(id),
    platform TEXT NOT NULL,
    external_content_id TEXT NOT NULL,
    source_header TEXT NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    UNIQUE(platform, external_content_id)
  )`);
  await db.query('ALTER TABLE content_analysis_facts ADD COLUMN IF NOT EXISTS canonical_entity_id TEXT REFERENCES content_canonical_entities(id)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_content_analysis_facts_canonical_entity ON content_analysis_facts(canonical_entity_id) WHERE canonical_entity_id IS NOT NULL');
  await db.query('CREATE INDEX IF NOT EXISTS idx_content_canonical_entities_platform_content ON content_canonical_entities(platform, content_id)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_content_canonical_identities_entity ON content_canonical_identities(canonical_entity_id)');
  await db.query(`CREATE TABLE IF NOT EXISTS content_object_classifications (
    id TEXT PRIMARY KEY,
    object_kind TEXT NOT NULL CHECK (object_kind IN ('material', 'plan')),
    object_key TEXT NOT NULL CHECK (char_length(object_key) BETWEEN 1 AND 500),
    product_id TEXT REFERENCES products(product_id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(object_kind, object_key)
  )`);
  await db.query(`CREATE INDEX IF NOT EXISTS idx_content_object_classifications_product
    ON content_object_classifications(product_id)
    WHERE product_id IS NOT NULL`);
  await db.query(`CREATE TABLE IF NOT EXISTS content_object_change_logs (
    id TEXT PRIMARY KEY,
    object_kind TEXT NOT NULL CHECK (object_kind IN ('material', 'plan')),
    object_key TEXT NOT NULL,
    action TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    summary_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.query(`CREATE INDEX IF NOT EXISTS idx_content_object_change_logs_object
    ON content_object_change_logs(object_kind, object_key, created_at DESC)`);
  await db.query(`CREATE TABLE IF NOT EXISTS content_shop_product_maps (
    id TEXT PRIMARY KEY,
    shop_product_id TEXT NOT NULL UNIQUE,
    shop_product_name TEXT,
    product_id TEXT REFERENCES products(product_id),
    confirmed_by TEXT,
    confirmed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.query(`CREATE INDEX IF NOT EXISTS idx_content_shop_product_maps_product
    ON content_shop_product_maps(product_id)
    WHERE product_id IS NOT NULL`);
  await db.query(`CREATE TABLE IF NOT EXISTS warehouse_outbound_batch_affected_orders (
    batch_id TEXT NOT NULL REFERENCES warehouse_outbound_import_batches(id),
    platform TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    normalized_order_no TEXT NOT NULL,
    order_no TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (batch_id, platform, shop_id, normalized_order_no)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS warehouse_outbound_line_regions (
    line_id TEXT PRIMARY KEY REFERENCES warehouse_outbound_lines(id) ON DELETE CASCADE,
    province_code TEXT,
    province_name TEXT,
    city_code TEXT,
    city_name TEXT,
    district_code TEXT,
    district_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.query('CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_line_regions_province ON warehouse_outbound_line_regions(province_code)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_line_regions_city ON warehouse_outbound_line_regions(city_code)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_line_regions_district ON warehouse_outbound_line_regions(district_code)');
  await db.query(`CREATE TABLE IF NOT EXISTS import_template_versions (
    id TEXT PRIMARY KEY,
    template_key TEXT NOT NULL,
    version_no INTEGER NOT NULL,
    name TEXT NOT NULL,
    import_kind TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    source_filename TEXT NOT NULL,
    sheet_name TEXT NOT NULL,
    header_row INTEGER NOT NULL,
    data_json JSONB NOT NULL,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT import_template_versions_kind_check CHECK (import_kind IN ('inventory', 'outbound')),
    CONSTRAINT import_template_versions_status_check CHECK (status IN ('active', 'archived')),
    CONSTRAINT import_template_versions_version_check CHECK (version_no > 0),
    CONSTRAINT import_template_versions_header_row_check CHECK (header_row > 0),
    UNIQUE (template_key, version_no)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS warehouse_import_template_bindings (
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    import_kind TEXT NOT NULL,
    template_id TEXT NOT NULL REFERENCES import_template_versions(id),
    binding_version INTEGER NOT NULL DEFAULT 1,
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT warehouse_import_template_bindings_kind_check CHECK (import_kind IN ('inventory', 'outbound')),
    CONSTRAINT warehouse_import_template_bindings_version_check CHECK (binding_version > 0),
    PRIMARY KEY (warehouse_id, import_kind)
  )`);
  await db.query('CREATE INDEX IF NOT EXISTS idx_import_template_versions_kind_status ON import_template_versions(import_kind, status, created_at DESC)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_warehouse_import_template_bindings_template ON warehouse_import_template_bindings(template_id)');
  await db.query(`CREATE TABLE IF NOT EXISTS integration_api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'external_api',
    key_prefix TEXT NOT NULL UNIQUE,
    key_hash TEXT NOT NULL UNIQUE,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    created_by_user_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL,
    last_used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    revoked_by_user_id TEXT,
    revoked_by_name TEXT,
    removed_at TIMESTAMPTZ,
    removed_by_user_id TEXT,
    removed_by_name TEXT,
    CONSTRAINT integration_api_keys_status_check CHECK (status IN ('active', 'revoked'))
  )`);
  await db.query("ALTER TABLE integration_api_keys ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'external_api'");
  await db.query('ALTER TABLE integration_api_keys ADD COLUMN IF NOT EXISTS encrypted_secret TEXT');
  await db.query('ALTER TABLE integration_api_keys ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ');
  await db.query('ALTER TABLE integration_api_keys ADD COLUMN IF NOT EXISTS removed_by_user_id TEXT');
  await db.query('ALTER TABLE integration_api_keys ADD COLUMN IF NOT EXISTS removed_by_name TEXT');
  await db.query(`CREATE TABLE IF NOT EXISTS integration_api_access_logs (
    id TEXT PRIMARY KEY,
    sequence_no BIGINT GENERATED BY DEFAULT AS IDENTITY,
    api_key_id TEXT NOT NULL REFERENCES integration_api_keys(id),
    key_name TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status_code INTEGER NOT NULL,
    ip TEXT,
    user_agent TEXT,
    request_id TEXT,
    request_query_json TEXT NOT NULL DEFAULT '{}',
    client_contract_version TEXT,
    at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.query('ALTER TABLE integration_api_access_logs ADD COLUMN IF NOT EXISTS sequence_no BIGINT GENERATED BY DEFAULT AS IDENTITY');
  await db.query("ALTER TABLE integration_api_access_logs ADD COLUMN IF NOT EXISTS request_query_json TEXT NOT NULL DEFAULT '{}'");
  await db.query('ALTER TABLE integration_api_access_logs ADD COLUMN IF NOT EXISTS client_contract_version TEXT');
  await db.query(`CREATE TABLE IF NOT EXISTS integration_api_rate_limits (
    identity_hash TEXT NOT NULL,
    bucket_kind TEXT NOT NULL,
    window_started_at TIMESTAMPTZ NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (identity_hash, bucket_kind)
  )`);
  await db.query('CREATE INDEX IF NOT EXISTS idx_integration_api_keys_status_expiry ON integration_api_keys(status, expires_at)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_integration_api_access_logs_key_at ON integration_api_access_logs(api_key_id, at DESC)');
  await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_integration_api_access_logs_sequence_no_unique ON integration_api_access_logs(sequence_no)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_integration_api_access_logs_key_sequence ON integration_api_access_logs(api_key_id, sequence_no DESC)');
  await db.query("ALTER TABLE factory_inventory_snapshots ADD COLUMN IF NOT EXISTS batch_no TEXT NOT NULL DEFAULT ''");
  await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_factory_inventory_day_factory_product_batch ON factory_inventory_snapshots(cutoff_date, factory_id, product_id, batch_no)');
  await db.query('ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS session_jti TEXT');
  await db.query('CREATE INDEX IF NOT EXISTS idx_audit_logs_session_jti ON audit_logs(session_jti)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action)');
  await db.query('ALTER TABLE warehouse_outbound_import_batches ADD COLUMN IF NOT EXISTS source_type TEXT');
  await db.query('ALTER TABLE warehouse_outbound_import_batches ADD COLUMN IF NOT EXISTS source_label TEXT');
  await db.query('ALTER TABLE warehouse_outbound_import_batches ADD COLUMN IF NOT EXISTS settlement_month TEXT');
  await db.query('ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS normalized_order_no TEXT');
  await db.query('ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS source_document_no TEXT');
  await db.query('ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS normalized_source_document_no TEXT');
  await db.query('ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS source_line_key TEXT');
  await db.query('ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS system_order_no TEXT');
  await db.query('ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS normalized_system_order_no TEXT');
  await db.query('ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS source_sub_order_no TEXT');
  await db.query('ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS normalized_source_sub_order_no TEXT');
  await db.query('ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS normalized_source_sku_code TEXT');
  await db.query("ALTER TABLE outbound_line_remark_options ADD COLUMN IF NOT EXISTS amount_rule TEXT NOT NULL DEFAULT 'keep_source'");
  await db.query('ALTER TABLE outbound_line_remark_options ADD COLUMN IF NOT EXISTS allow_amount_override BOOLEAN NOT NULL DEFAULT FALSE');
  await db.query("ALTER TABLE outbound_line_remarks ADD COLUMN IF NOT EXISTS amount_rule_snapshot TEXT NOT NULL DEFAULT 'keep_source'");
  await db.query('ALTER TABLE outbound_line_remarks ADD COLUMN IF NOT EXISTS imported_allocation_cents INTEGER');
  await db.query('ALTER TABLE outbound_line_remarks ADD COLUMN IF NOT EXISTS allocation_is_explicit BOOLEAN NOT NULL DEFAULT FALSE');
  await db.query('ALTER TABLE outbound_line_remarks ADD COLUMN IF NOT EXISTS reconciled_amount_cents INTEGER');
  await db.query('ALTER TABLE outbound_line_remarks ADD COLUMN IF NOT EXISTS amount_is_manual BOOLEAN NOT NULL DEFAULT FALSE');
  await db.query('ALTER TABLE platform_orders ADD COLUMN IF NOT EXISTS normalized_order_no TEXT');
  await db.query('ALTER TABLE staged_sales_orders ADD COLUMN IF NOT EXISTS normalized_order_no TEXT');
  await db.query('ALTER TABLE staged_sales_orders ADD COLUMN IF NOT EXISTS source_fingerprint TEXT');
  await db.query('CREATE INDEX IF NOT EXISTS idx_platform_orders_normalized_identity ON platform_orders(platform, shop_id, normalized_order_no, status)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_normalized_identity ON warehouse_outbound_lines(shop_id, normalized_order_no, status)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_source_document ON warehouse_outbound_lines(warehouse_id, normalized_source_document_no, status)');
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_active_source_line_unique
    ON warehouse_outbound_lines(warehouse_id, normalized_source_document_no, source_line_key)
    WHERE status = 'active' AND normalized_source_document_no IS NOT NULL AND source_line_key IS NOT NULL`);
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_active_business_identity_unique
    ON warehouse_outbound_lines(warehouse_id, normalized_system_order_no, normalized_source_sub_order_no, normalized_source_sku_code)
    WHERE status = 'active'
      AND normalized_system_order_no IS NOT NULL
      AND normalized_source_sub_order_no IS NOT NULL
      AND normalized_source_sku_code IS NOT NULL`);
  await db.query("CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_region_province ON warehouse_outbound_lines ((data_json #>> '{region,provinceCode}'))");
  await db.query("CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_region_city ON warehouse_outbound_lines ((data_json #>> '{region,cityCode}'))");
  await db.query("CREATE INDEX IF NOT EXISTS idx_warehouse_outbound_lines_region_district ON warehouse_outbound_lines ((data_json #>> '{region,districtCode}'))");
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_staged_sales_orders_normalized_version_unique
    ON staged_sales_orders(platform, shop_id, normalized_order_no, version_no) WHERE normalized_order_no IS NOT NULL`);
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_staged_sales_orders_fingerprint_status_unique
    ON staged_sales_orders(platform, shop_id, normalized_order_no, source_fingerprint, status)
    WHERE normalized_order_no IS NOT NULL AND source_fingerprint IS NOT NULL`);
  await db.query('CREATE INDEX IF NOT EXISTS idx_integration_connectors_platform_status ON integration_connectors(platform_code, status)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_integration_capability_connector ON integration_capability_snapshots(connector_id, capability, created_at)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_integration_sync_jobs_connector ON integration_sync_jobs(connector_id, created_at)');
  await db.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_integration_sync_cursors_resource_unique ON integration_sync_cursors(connector_id, resource_type)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_integration_credentials_connector_status ON integration_credentials(connector_id, status, created_at)');
  await db.query(`CREATE TABLE IF NOT EXISTS sales_monthly_stat_people (
    id TEXT PRIMARY KEY,
    settlement_month TEXT NOT NULL,
    salesperson_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    salesperson_name TEXT NOT NULL,
    source_filename TEXT NOT NULL,
    gross_amount NUMERIC(20, 6) NOT NULL,
    fee_net_amount NUMERIC(20, 6) NOT NULL DEFAULT 0,
    commission_amount NUMERIC(20, 6) NOT NULL,
    preview_id TEXT,
    data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by TEXT,
    updated_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT sales_monthly_stat_people_month_check CHECK (settlement_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS sales_monthly_stat_sheets (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES sales_monthly_stat_people(id) ON DELETE CASCADE,
    sheet_name TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    last_row_no INTEGER NOT NULL,
    quantity NUMERIC(20, 6) NOT NULL DEFAULT 0,
    amount NUMERIC(20, 6) NOT NULL,
    CONSTRAINT sales_monthly_stat_sheets_sort_check CHECK (sort_order >= 0),
    CONSTRAINT sales_monthly_stat_sheets_row_check CHECK (last_row_no > 0)
  )`);
  await db.query('ALTER TABLE sales_monthly_stat_sheets ADD COLUMN IF NOT EXISTS quantity NUMERIC(20, 6) NOT NULL DEFAULT 0');
  await db.query(`CREATE TABLE IF NOT EXISTS sales_monthly_stat_fees (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES sales_monthly_stat_people(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    amount NUMERIC(20, 6) NOT NULL,
    direction TEXT NOT NULL,
    note TEXT,
    sort_order INTEGER NOT NULL,
    CONSTRAINT sales_monthly_stat_fees_direction_check CHECK (direction IN ('add', 'subtract')),
    CONSTRAINT sales_monthly_stat_fees_amount_check CHECK (amount >= 0),
    CONSTRAINT sales_monthly_stat_fees_sort_check CHECK (sort_order >= 0)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS sales_monthly_stat_previews (
    id TEXT PRIMARY KEY,
    settlement_month TEXT NOT NULL,
    salesperson_user_id TEXT NOT NULL REFERENCES users(id),
    salesperson_name TEXT NOT NULL,
    source_filename TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    sheets_json TEXT NOT NULL,
    skipped_sheets_json TEXT NOT NULL DEFAULT '[]',
    gross_amount NUMERIC(20, 6) NOT NULL,
    status TEXT NOT NULL DEFAULT 'previewed',
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    confirmed_at TIMESTAMPTZ,
    confirmed_by TEXT,
    CONSTRAINT sales_monthly_stat_previews_month_check CHECK (settlement_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT sales_monthly_stat_previews_status_check CHECK (status IN ('previewed', 'confirmed', 'replaced'))
  )`);
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_monthly_stat_people_month_user
    ON sales_monthly_stat_people (settlement_month, salesperson_user_id)
    WHERE salesperson_user_id IS NOT NULL`);
  await db.query('CREATE INDEX IF NOT EXISTS idx_sales_monthly_stat_people_month ON sales_monthly_stat_people (settlement_month, created_at)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_sales_monthly_stat_sheets_person ON sales_monthly_stat_sheets (person_id, sort_order)');
  await db.query('CREATE INDEX IF NOT EXISTS idx_sales_monthly_stat_fees_person ON sales_monthly_stat_fees (person_id, sort_order)');
  await db.query("ALTER TABLE sales_monthly_stat_fees ADD COLUMN IF NOT EXISTS attachments_json TEXT DEFAULT '[]'");
  await db.query('ALTER TABLE sales_monthly_stat_previews ADD COLUMN IF NOT EXISTS raw_file BYTEA');
  await db.query('ALTER TABLE sales_monthly_stat_people ADD COLUMN IF NOT EXISTS raw_file BYTEA');
  await db.query('CREATE INDEX IF NOT EXISTS idx_sales_monthly_stat_previews_month_user ON sales_monthly_stat_previews (settlement_month, salesperson_user_id, created_at DESC)');
  await ensureExternalApiDataRevisionSchema(db);
}

export async function runMigrations(db: StagingDatabase) {
  return measureTestPhase('database.migrate', () => runMigrationsInternal(db));
}

async function runMigrationsInternal(db: StagingDatabase) {
  const client = await db.pool.connect();
  let locked = false;
  try {
    // A session-level database lock serializes schema bootstrap across concurrently starting backend instances.
    await client.query("SELECT pg_advisory_lock(hashtextextended('cogentia:migrations', 0))");
    locked = true;
    await client.query('BEGIN');
    try {
    for (const migration of migrations) {
      await client.query(migration);
    }
      await ensureAdditiveSchema(client);
      await applyIntegrityConstraints(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  } finally {
    if (locked) {
      await client.query("SELECT pg_advisory_unlock(hashtextextended('cogentia:migrations', 0))").catch(() => undefined);
    }
    client.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = openStagingDatabase(loadConfig().databaseUrl);
  try {
    await runMigrations(database);
    console.info('PostgreSQL migrations completed.');
  } finally {
    await database.close();
  }
}
