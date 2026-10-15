import { createHash } from 'node:crypto';
import type { StagingDatabase } from '../db/connection.js';

export type OutboundImportTaskState =
  | 'ready'
  | 'needs_attention'
  | 'running'
  | 'completed_elsewhere'
  | 'historical_review';

export type OutboundImportTaskView = 'actionable' | 'history';

export type OutboundImportTaskMetadata = {
  batchId: string;
  status: string;
  sourceFilename: string;
  warehouseId: string;
  warehouseName: string;
  periodStart: string | null;
  periodEnd: string | null;
  rowCount: number;
  createdAt: string;
  taskState: OutboundImportTaskState;
  reason: string;
  relatedBatchId: string | null;
};

export type OutboundImportTaskCounts = {
  actionable: number;
  history: number;
  running: number;
  ready: number;
  needsAttention: number;
  completedElsewhere: number;
  historicalReview: number;
};

export type OutboundImportTaskEvidence = {
  version: 1;
  sourceRowsSha256: string;
  matchedRowsSha256: string;
};

function canonicalJson(value: unknown): string {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`;
}

function sha256(value: unknown) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/**
 * A compact snapshot of the exact sanitized source rows and resolved rows saved
 * for a batch. It lets new duplicate previews be classified without loading row
 * payloads on each dashboard request. Legacy batches are compared row-by-row in
 * PostgreSQL only after their source and import metadata form a strict candidate.
 */
export function buildOutboundImportTaskEvidence(sourceRows: unknown[], matchedRows: unknown[]): OutboundImportTaskEvidence {
  return {
    version: 1,
    sourceRowsSha256: sha256(sourceRows),
    matchedRowsSha256: sha256(matchedRows)
  };
}

type TaskQueryRow = Record<string, unknown>;

// Legacy task fallback compares exact JSONB semantics, independent of source
// encoding. New immutable rows store the same PostgreSQL-computed SHA at write
// time; no second dictionary decoder or weaker filename/count match is needed.
function sourceSemanticHashSql(importAlias: string, sourceAlias: string) {
  return `CASE WHEN ${importAlias}.source_json::jsonb ? 'sourceStorage'
    THEN ${sourceAlias}.semantic_comparison_hash
    ELSE encode(sha256(convert_to(cogentia_source_semantic_json(${importAlias}.source_json::jsonb)::text, 'UTF8')), 'hex') END`;
}

// Decode each pending snapshot once without carrying full source rows into the
// materialized tasks. Keep completed candidates inline so history-only matches
// can filter by warehouse/date/SHA before reading large legacy JSON snapshots.
const taskClassificationCtes = `
WITH pending AS MATERIALIZED (
  SELECT batch.id, batch.status, batch.source_filename, batch.warehouse_id,
    warehouse.name AS warehouse_name, batch.template_type, batch.source_type,
    batch.settlement_month, batch.period_start, batch.period_end, batch.row_count,
    batch.validation_json::jsonb AS validation_snapshot,
    batch.created_at, source.sha256 AS source_sha,
    snapshot."mappingSnapshot" AS mapping_snapshot,
    snapshot."taskEvidence" AS task_evidence,
    snapshot.summary -> 'importScope' AS import_scope,
    snapshot.summary ->> 'writeMode' AS write_mode,
    snapshot."identityMode" AS identity_mode,
    snapshot.summary -> 'skippedRows' AS skipped_rows,
    snapshot.summary -> 'region' AS region_snapshot,
    snapshot.summary #>> '{processing,stage}' AS processing_stage,
    CASE snapshot.summary ->> 'confirmable'
      WHEN 'true' THEN true
      WHEN 'false' THEN false
      ELSE NULL
    END AS summary_confirmable,
    COALESCE(
      snapshot."rowStorage" = 'table'
        OR snapshot.source_rows_available,
      false
    ) AS source_rows_available,
    COALESCE(jsonb_array_length(COALESCE(batch.validation_json::jsonb -> 'blockedSkuCodes', '[]'::jsonb)), 0)
      AS blocked_sku_count,
    COALESCE(jsonb_array_length(COALESCE(batch.validation_json::jsonb -> 'unmatchedSkuCodes', '[]'::jsonb)), 0)
      AS unmatched_sku_count,
    (
      SELECT COUNT(*)::integer
      FROM jsonb_array_elements(COALESCE(batch.validation_json::jsonb -> 'validationErrors', '[]'::jsonb)) AS issue
      WHERE issue ->> 'nonBlocking' IS DISTINCT FROM 'true'
    ) AS blocking_validation_count
  FROM warehouse_outbound_import_batches AS batch
  CROSS JOIN LATERAL (
    SELECT
      (jsonb_agg(value) FILTER (WHERE key = 'mappingSnapshot')) -> 0 AS "mappingSnapshot",
      (jsonb_agg(value) FILTER (WHERE key = 'taskEvidence')) -> 0 AS "taskEvidence",
      (jsonb_agg(value) FILTER (WHERE key = 'summary')) -> 0 AS summary,
      (jsonb_agg(value) FILTER (WHERE key = 'identityMode')) ->> 0 AS "identityMode",
      (jsonb_agg(value) FILTER (WHERE key = 'rowStorage')) ->> 0 AS "rowStorage",
      bool_or(key = 'sourceRows' AND jsonb_typeof(value) = 'array') AS source_rows_available
    FROM jsonb_each(
      CASE WHEN jsonb_typeof(batch.data_json) = 'object' THEN batch.data_json ELSE '{}'::jsonb END
    )
    WHERE key IN ('mappingSnapshot', 'taskEvidence', 'summary', 'identityMode', 'rowStorage', 'sourceRows')
  ) AS snapshot
  LEFT JOIN warehouses AS warehouse ON warehouse.id = batch.warehouse_id
  LEFT JOIN warehouse_outbound_source_files AS source ON source.id = batch.source_file_id
  WHERE batch.status IN ('previewed', 'processing', 'confirming', 'reconciling')
    __TARGET_FILTER__
), completed AS NOT MATERIALIZED (
  SELECT batch.id, batch.status, batch.warehouse_id, batch.template_type,
    batch.source_type, batch.settlement_month, batch.period_start, batch.period_end,
    batch.row_count, batch.validation_json::jsonb AS validation_snapshot,
    batch.created_at, batch.posted_at, source.sha256 AS source_sha,
    batch.data_json -> 'mappingSnapshot' AS mapping_snapshot,
    batch.data_json -> 'taskEvidence' AS task_evidence,
    batch.data_json -> 'summary' -> 'importScope' AS import_scope,
    batch.data_json #>> '{summary,writeMode}' AS write_mode,
    batch.data_json ->> 'identityMode' AS identity_mode,
    batch.data_json -> 'summary' -> 'skippedRows' AS skipped_rows,
    batch.data_json -> 'summary' -> 'region' AS region_snapshot
  FROM warehouse_outbound_import_batches AS batch
  LEFT JOIN warehouse_outbound_source_files AS source ON source.id = batch.source_file_id
  WHERE batch.status IN (__COMPLETED_STATUSES__)
), related AS (
  SELECT pending.*,
    strict_match.id AS strict_related_id,
    review_match.id AS review_related_id
  FROM pending
  LEFT JOIN LATERAL (
    SELECT candidate.id
    FROM completed AS candidate
    WHERE __STRICT_STATUS__
      AND candidate.warehouse_id = pending.warehouse_id
      AND pending.source_sha IS NOT NULL
      AND candidate.source_sha = pending.source_sha
      AND candidate.template_type IS NOT DISTINCT FROM pending.template_type
      AND candidate.source_type IS NOT DISTINCT FROM pending.source_type
      AND candidate.settlement_month IS NOT DISTINCT FROM pending.settlement_month
      AND candidate.period_start IS NOT DISTINCT FROM pending.period_start
      AND candidate.period_end IS NOT DISTINCT FROM pending.period_end
      AND candidate.row_count = pending.row_count
      AND candidate.import_scope IS NOT DISTINCT FROM pending.import_scope
      AND candidate.write_mode IS NOT NULL
      AND candidate.write_mode IS NOT DISTINCT FROM pending.write_mode
      AND candidate.identity_mode IS NOT NULL
      AND candidate.identity_mode IS NOT DISTINCT FROM pending.identity_mode
      AND pending.mapping_snapshot IS NOT NULL
      AND candidate.mapping_snapshot IS NOT DISTINCT FROM pending.mapping_snapshot
      AND candidate.validation_snapshot IS NOT DISTINCT FROM pending.validation_snapshot
      AND candidate.skipped_rows IS NOT DISTINCT FROM pending.skipped_rows
      AND candidate.region_snapshot IS NOT DISTINCT FROM pending.region_snapshot
      AND (
        (
          pending.task_evidence ->> 'version' = '1'
          AND candidate.task_evidence IS NOT NULL
          AND candidate.task_evidence IS NOT DISTINCT FROM pending.task_evidence
        )
        OR (
          (pending.task_evidence IS NULL OR candidate.task_evidence IS NULL)
          AND pending.mapping_snapshot ? 'templateId'
          AND pending.mapping_snapshot ? 'templateVersion'
          AND pending.mapping_snapshot ? 'templateBindingVersion'
          AND pending.mapping_snapshot ? 'sheetName'
          AND pending.mapping_snapshot ? 'headerRow'
          AND pending.mapping_snapshot ? 'fields'
          AND EXISTS (
            SELECT 1 FROM warehouse_outbound_import_rows AS pending_row
            WHERE pending_row.batch_id = pending.id
          )
          AND NOT EXISTS (
            SELECT 1
            FROM warehouse_outbound_import_rows AS pending_row
            LEFT JOIN warehouse_outbound_import_rows AS candidate_row
              ON candidate_row.batch_id = candidate.id
             AND candidate_row.row_no = pending_row.row_no
            LEFT JOIN warehouse_outbound_source_artifacts pending_artifact
              ON pending_artifact.id = pending_row.source_artifact_id
             AND pending_artifact.warehouse_id = pending.warehouse_id AND pending_artifact.version = 1
            LEFT JOIN warehouse_outbound_source_rows pending_source
              ON pending_source.artifact_id = pending_artifact.id
             AND pending_source.source_index = pending_row.source_artifact_index
            LEFT JOIN warehouse_outbound_source_artifacts candidate_artifact
              ON candidate_artifact.id = candidate_row.source_artifact_id
             AND candidate_artifact.warehouse_id = candidate.warehouse_id AND candidate_artifact.version = 1
            LEFT JOIN warehouse_outbound_source_rows candidate_source
              ON candidate_source.artifact_id = candidate_artifact.id
             AND candidate_source.source_index = candidate_row.source_artifact_index
            WHERE pending_row.batch_id = pending.id
              AND (
                candidate_row.row_no IS NULL
                OR ${sourceSemanticHashSql('pending_row', 'pending_source')} IS NULL
                OR ${sourceSemanticHashSql('candidate_row', 'candidate_source')} IS NULL
                OR ${sourceSemanticHashSql('candidate_row', 'candidate_source')}
                  IS DISTINCT FROM ${sourceSemanticHashSql('pending_row', 'pending_source')}
                OR candidate_row.matched_json::jsonb IS DISTINCT FROM pending_row.matched_json::jsonb
              )
          )
          AND NOT EXISTS (
            SELECT 1
            FROM warehouse_outbound_import_rows AS candidate_row
            LEFT JOIN warehouse_outbound_import_rows AS pending_row
              ON pending_row.batch_id = pending.id
             AND pending_row.row_no = candidate_row.row_no
            WHERE candidate_row.batch_id = candidate.id
              AND pending_row.row_no IS NULL
          )
        )
      )
    ORDER BY
      CASE candidate.status WHEN 'confirmed' THEN 0 ELSE 1 END,
      CASE WHEN COALESCE(NULLIF(candidate.posted_at, ''), candidate.created_at)::timestamptz
        > pending.created_at::timestamptz THEN 0 ELSE 1 END,
      COALESCE(NULLIF(candidate.posted_at, ''), candidate.created_at)::timestamptz DESC,
      candidate.id
    LIMIT 1
  ) AS strict_match ON true
  LEFT JOIN LATERAL (
    SELECT candidate.id
    FROM completed AS candidate
    WHERE pending.status = 'previewed'
      AND strict_match.id IS NULL
      AND candidate.warehouse_id = pending.warehouse_id
      AND COALESCE(NULLIF(candidate.posted_at, ''), candidate.created_at)::timestamptz
        > pending.created_at::timestamptz
      AND (
        (pending.source_sha IS NOT NULL AND candidate.source_sha = pending.source_sha)
        OR (
          pending.period_start IS NOT NULL AND pending.period_end IS NOT NULL
          AND candidate.period_start IS NOT NULL AND candidate.period_end IS NOT NULL
          AND pending.period_start <= candidate.period_end
          AND candidate.period_start <= pending.period_end
        )
      )
    ORDER BY
      CASE candidate.status WHEN 'confirmed' THEN 0 ELSE 1 END,
      CASE WHEN pending.source_sha IS NOT NULL AND candidate.source_sha = pending.source_sha THEN 0 ELSE 1 END,
      COALESCE(NULLIF(candidate.posted_at, ''), candidate.created_at)::timestamptz DESC,
      candidate.id
    LIMIT 1
  ) AS review_match ON true
), classified AS (
  SELECT related.*,
    CASE
      WHEN processing_stage = 'failed' AND status IN ('processing', 'confirming', 'reconciling') THEN 'needs_attention'
      WHEN status IN ('processing', 'confirming', 'reconciling') THEN 'running'
      WHEN strict_related_id IS NOT NULL THEN 'completed_elsewhere'
      WHEN review_related_id IS NOT NULL THEN 'historical_review'
      WHEN NOT COALESCE(summary_confirmable, false) OR NOT COALESCE(source_rows_available, false) THEN 'needs_attention'
      ELSE 'ready'
    END AS task_state,
    COALESCE(strict_related_id, review_related_id) AS related_batch_id
  FROM related
), described AS (
  SELECT classified.*,
    CASE task_state
      WHEN 'running' THEN CASE status
        WHEN 'processing' THEN '系统正在检查文件，请稍后查看进度。'
        WHEN 'confirming' THEN '系统正在确认导入，请查看处理进度。'
        ELSE '数据已写入，系统正在完成对账处理，请查看进度。'
      END
      WHEN 'completed_elsewhere' THEN '相同原件及导入设置已由批次 ' || related_batch_id || ' 完成，无需重复确认。'
      WHEN 'historical_review' THEN '存在后续已确认的相同原件或重叠范围，但内容或导入设置不完全等价，请核对差异。'
      WHEN 'needs_attention' THEN CASE
        WHEN processing_stage = 'failed' AND status = 'reconciling' THEN '数据已写入，但后台对账失败。请由出库导入负责人核对批次错误，修正原因后重试对账；请勿重复上传。'
        WHEN processing_stage = 'failed' THEN '后台处理失败，请由出库导入负责人打开批次，修正问题后重新检查。'
        WHEN NOT source_rows_available THEN '这次历史检查缺少可恢复的解析行，请重新上传原件。'
        WHEN summary_confirmable IS NULL THEN '检查状态待核实，请打开批次重新检查。'
        WHEN blocking_validation_count > 0 OR blocked_sku_count > 0 THEN concat_ws('、',
          CASE WHEN blocking_validation_count > 0 THEN blocking_validation_count || ' 条明细校验问题' END,
          CASE WHEN blocked_sku_count > 0 THEN blocked_sku_count || ' 个货品编号待匹配' END
        ) || '，请先处理。'
        ELSE '检查状态显示当前不可确认，请打开批次核对问题。'
      END
      ELSE CASE
        WHEN unmatched_sku_count > 0 THEN '检查已完成，' || unmatched_sku_count || ' 个货品编号将在确认时创建为待校正货品，请核对后导入。'
        ELSE '检查已完成，等待确认导入。'
      END
    END AS reason
  FROM classified
)
`;

function classificationSql(targeted: boolean, includeConfirmingStrictMatch = false) {
  return taskClassificationCtes
    .replace('__TARGET_FILTER__', targeted ? 'AND batch.id = $1' : '')
    .replace('__COMPLETED_STATUSES__', includeConfirmingStrictMatch
      ? "'confirmed', 'replaced', 'reconciling'"
      : "'confirmed', 'replaced'")
    .replace('__STRICT_STATUS__', includeConfirmingStrictMatch
      ? "pending.status IN ('previewed', 'confirming')"
      : "pending.status = 'previewed'");
}

function integer(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(Math.trunc(parsed), 0) : 0;
}

function metadataFromRow(row: TaskQueryRow): OutboundImportTaskMetadata {
  return {
    batchId: String(row.id),
    status: String(row.status),
    sourceFilename: String(row.source_filename),
    warehouseId: String(row.warehouse_id),
    warehouseName: row.warehouse_name == null ? '' : String(row.warehouse_name),
    periodStart: row.period_start == null ? null : String(row.period_start),
    periodEnd: row.period_end == null ? null : String(row.period_end),
    rowCount: integer(row.row_count),
    createdAt: String(row.created_at),
    taskState: String(row.task_state) as OutboundImportTaskState,
    reason: String(row.reason),
    relatedBatchId: row.related_batch_id == null ? null : String(row.related_batch_id)
  };
}

function countsFromRow(row: TaskQueryRow | undefined): OutboundImportTaskCounts {
  return {
    actionable: integer(row?.actionable_count),
    history: integer(row?.history_count),
    running: integer(row?.running_count),
    ready: integer(row?.ready_count),
    needsAttention: integer(row?.needs_attention_count),
    completedElsewhere: integer(row?.completed_elsewhere_count),
    historicalReview: integer(row?.historical_review_count)
  };
}

export async function listOutboundImportTasks(
  db: StagingDatabase,
  options: { page?: number; view?: OutboundImportTaskView } = {}
) {
  const pageSize = 20;
  const page = Number.isSafeInteger(options.page) && (options.page ?? 0) > 0
    ? Math.min(options.page!, 100_000)
    : 1;
  const view = options.view ?? 'actionable';
  const sql = `${classificationSql(false)}
  , counts AS (
    SELECT
      COUNT(*) FILTER (WHERE task_state IN ('ready', 'needs_attention', 'running'))::integer AS actionable_count,
      COUNT(*) FILTER (WHERE task_state IN ('completed_elsewhere', 'historical_review'))::integer AS history_count,
      COUNT(*) FILTER (WHERE task_state = 'running')::integer AS running_count,
      COUNT(*) FILTER (WHERE task_state = 'ready')::integer AS ready_count,
      COUNT(*) FILTER (WHERE task_state = 'needs_attention')::integer AS needs_attention_count,
      COUNT(*) FILTER (WHERE task_state = 'completed_elsewhere')::integer AS completed_elsewhere_count,
      COUNT(*) FILTER (WHERE task_state = 'historical_review')::integer AS historical_review_count
    FROM described
  ), selected AS (
    SELECT *
    FROM described
    WHERE ($3 = 'actionable' AND task_state IN ('ready', 'needs_attention', 'running'))
       OR ($3 = 'history' AND task_state IN ('completed_elsewhere', 'historical_review'))
    ORDER BY created_at DESC, id DESC
    LIMIT $1 OFFSET $2
  )
  SELECT counts.*,
    CASE WHEN $3 = 'actionable' THEN counts.actionable_count ELSE counts.history_count END AS selected_total,
    selected.*
  FROM counts
  LEFT JOIN selected ON true
  ORDER BY selected.created_at DESC NULLS LAST, selected.id DESC NULLS LAST`;
  const result = await db.query<TaskQueryRow>(sql, [pageSize, (page - 1) * pageSize, view]);
  return {
    batches: result.rows.filter((row) => row.id != null).map(metadataFromRow),
    total: integer(result.rows[0]?.selected_total),
    counts: countsFromRow(result.rows[0])
  };
}

export async function getOutboundImportTaskMetadata(
  db: StagingDatabase,
  batchId: string
): Promise<OutboundImportTaskMetadata | undefined> {
  const result = await db.query<TaskQueryRow>(`${classificationSql(true)}
    SELECT * FROM described LIMIT 1`, [batchId]);
  return result.rows[0] ? metadataFromRow(result.rows[0]) : undefined;
}

export async function getEquivalentCompletedOutboundImportBatchId(
  db: StagingDatabase,
  batchId: string
): Promise<string | undefined> {
  const result = await db.query<{ strict_related_id: unknown }>(`${classificationSql(true, true)}
    SELECT strict_related_id FROM related LIMIT 1`, [batchId]);
  return result.rows[0]?.strict_related_id == null
    ? undefined
    : String(result.rows[0].strict_related_id);
}
