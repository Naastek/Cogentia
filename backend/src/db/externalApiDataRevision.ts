import { createHash } from 'node:crypto';
import { queryOne, type PostgresExecutor } from './connection.js';

const EXTERNAL_API_REVISION_SCOPE = 'business';

export const externalApiRevisionTables = [
  'users',
  'roles',
  'products',
  'product_cost_versions',
  'product_price_versions',
  'sales_units',
  'sales_units_optional',
  'sales_unit_components',
  'warehouses',
  'warehouse_goods_inventory_snapshots',
  'inventory_snapshots',
  'warehouse_outbound_lines',
  'warehouse_outbound_import_batches',
  'outbound_line_remarks',
  'outbound_line_region_corrections',
  'sales_order_attributions',
  'platform_shops',
  'staged_sales_orders',
  'posted_sales_lines',
  'sales_refund_records',
  'sales_refund_lines',
  'sales_refund_adjustments',
  'content_accounts',
  'content_account_groups',
  'content_account_group_members',
  'content_creators',
  'content_videos',
  'content_video_external_identities',
  'content_promotion_scenes',
  'content_video_promotion_scenes',
  'content_labels',
  'content_video_labels',
  'content_metric_daily',
  'content_sync_runs',
  'content_import_batches',
  'content_analysis_facts',
  'content_canonical_entities',
  'content_canonical_identities'
] as const;

export async function ensureExternalApiDataRevisionSchema(db: PostgresExecutor) {
  await db.query(`CREATE TABLE IF NOT EXISTS external_api_data_revisions (
    scope TEXT PRIMARY KEY,
    revision BIGINT NOT NULL DEFAULT 1,
    last_transaction_id TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.query(`INSERT INTO external_api_data_revisions (scope, revision)
    VALUES ($1, 1)
    ON CONFLICT (scope) DO NOTHING`, [EXTERNAL_API_REVISION_SCOPE]);
  await db.query(`CREATE OR REPLACE FUNCTION bump_external_api_data_revision()
    RETURNS TRIGGER AS $revision$
    DECLARE current_transaction_id TEXT := pg_current_xact_id()::text;
    BEGIN
      UPDATE external_api_data_revisions
      SET revision = revision + 1,
          last_transaction_id = current_transaction_id,
          updated_at = clock_timestamp()
      WHERE scope = '${EXTERNAL_API_REVISION_SCOPE}'
        AND last_transaction_id IS DISTINCT FROM current_transaction_id;
      RETURN NULL;
    END
    $revision$ LANGUAGE plpgsql`);

  for (const table of externalApiRevisionTables) {
    const trigger = `external_api_revision_${table}`;
    const existing = await queryOne<{ present: boolean }>(db, `SELECT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = $1 AND tgrelid = $2::regclass AND NOT tgisinternal
    ) AS present`, [trigger, table]);
    if (existing?.present) continue;
    await db.query(`CREATE TRIGGER ${trigger}
      AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION bump_external_api_data_revision()`);
  }
}

export async function readExternalApiDataRevisionToken(db: PostgresExecutor) {
  const row = await queryOne<{ revision: string }>(db, `SELECT revision::text AS revision
    FROM external_api_data_revisions WHERE scope = $1`, [EXTERNAL_API_REVISION_SCOPE]);
  if (!row) throw new Error('External API data revision schema is not initialized.');
  const digest = createHash('sha256').update(row.revision).digest('base64url');
  return `v1.${digest}`;
}
