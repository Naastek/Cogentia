/** Additive, independent storage for the Feishu supply-chain source. */
export const supplyChainSchemaSql = [
  `CREATE TABLE IF NOT EXISTS supply_chain_integrations (
    id TEXT PRIMARY KEY,
    config_json JSONB NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    last_status TEXT NOT NULL DEFAULT 'idle',
    last_message TEXT,
    last_issues_json JSONB,
    last_attempt_at TEXT,
    last_synced_at TEXT,
    lease_until TEXT,
    sync_token TEXT,
    current_version_id TEXT,
    source_identity TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `ALTER TABLE supply_chain_integrations ADD COLUMN IF NOT EXISTS last_issues_json JSONB`,
  `CREATE TABLE IF NOT EXISTS supply_chain_versions (
    id TEXT PRIMARY KEY,
    source_identity TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    config_revision INTEGER NOT NULL,
    source_json JSONB NOT NULL,
    result_json JSONB NOT NULL,
    source_record_ids JSONB NOT NULL,
    synced_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (source_identity, content_hash)
  )`,
  `CREATE TABLE IF NOT EXISTS supply_chain_events (
    id TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    version_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_supply_chain_versions_synced_at ON supply_chain_versions(synced_at DESC)`
] as const;
