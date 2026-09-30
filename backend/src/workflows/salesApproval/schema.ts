export const salesApprovalSchemaSql = [
  `CREATE TABLE IF NOT EXISTS sales_approval_settings (id TEXT PRIMARY KEY, enabled BOOLEAN NOT NULL DEFAULT false, approval_code TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS sales_approval_bindings (user_id TEXT PRIMARY KEY REFERENCES users(id), app_id TEXT NOT NULL, feishu_user_id TEXT NOT NULL, feishu_name TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, UNIQUE(app_id,feishu_user_id))`,
  `CREATE TABLE IF NOT EXISTS sales_approval_drafts (
    id UUID PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), salesperson_user_id TEXT NOT NULL REFERENCES users(id), source_month TEXT NOT NULL, data_json JSONB NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'DRAFT', preview_json JSONB, instance_code TEXT, submission_app_id TEXT, submission_approval_code TEXT, submission_user_id TEXT,
    last_message TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sales_approval_drafts_owner ON sales_approval_drafts(owner_id,created_at DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_approval_instance ON sales_approval_drafts(submission_app_id,instance_code) WHERE instance_code IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS sales_approval_files (
    id UUID PRIMARY KEY, draft_id UUID NOT NULL REFERENCES sales_approval_drafts(id), filename TEXT NOT NULL, mime TEXT NOT NULL, kind TEXT NOT NULL,
    content BYTEA NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`
];
