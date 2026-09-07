import { createHash, randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import type { PostgresExecutor, StagingDatabase } from '../db/connection.js';

export const OUTBOUND_SOURCE_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const OUTBOUND_SOURCE_FILE_MAX_PAGE_SIZE = 100;

export type OutboundSourceFileOperator = {
  id: string;
  name: string;
};

export type OutboundSourceFileMetadata = {
  sourceFileId: string;
  sourceFilename: string;
  warehouseId?: string;
  byteSize: number;
  sha256: string;
  uploadedBy: string;
  createdAt: string;
  contentAvailable: boolean;
  batchId?: string;
  batchStatus?: string;
  latestAttempt?: {
    stage: OutboundSourceFileAttemptStage;
    status: OutboundSourceFileAttemptStatus;
    errorCode?: string;
  };
};

export type OutboundSourceFileAttemptStage = 'inspect' | 'preview' | 'confirm' | 'recheck';
export type OutboundSourceFileAttemptStatus = 'started' | 'succeeded' | 'failed';

export type OutboundSourceFileAttempt = {
  attemptId: string;
  sourceFileId: string;
  stage: OutboundSourceFileAttemptStage;
  status: OutboundSourceFileAttemptStatus;
  operator: OutboundSourceFileOperator;
  batchId?: string;
  errorCode?: string;
  template?: {
    id?: string;
    version?: number;
    type?: string;
  };
  scope?: {
    mode: 'month_range' | 'exact_date';
    start: string;
    end: string;
  };
  createdAt: string;
};

export class OutboundSourceFileError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'OutboundSourceFileError';
  }
}

type SourceFileRow = {
  id: string;
  original_filename: string;
  warehouse_id: string | null;
  byte_size: number | string;
  sha256: string;
  uploaded_by_name: string;
  created_at: Date | string;
  batch_id: string | null;
  batch_status: string | null;
  attempt_stage: OutboundSourceFileAttemptStage | null;
  attempt_status: OutboundSourceFileAttemptStatus | null;
  attempt_error_code: string | null;
  content_available: boolean;
};

type SourceFileContentRow = SourceFileRow & {
  file_content: Buffer;
};

function timestamp(value: Date | string) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function metadataFromRow(row: SourceFileRow): OutboundSourceFileMetadata {
  return {
    sourceFileId: row.id,
    sourceFilename: row.original_filename,
    ...(row.warehouse_id ? { warehouseId: row.warehouse_id } : {}),
    byteSize: Number(row.byte_size),
    sha256: row.sha256,
    uploadedBy: row.uploaded_by_name,
    createdAt: timestamp(row.created_at),
    contentAvailable: row.content_available,
    ...(row.batch_id ? { batchId: row.batch_id } : {}),
    ...(row.batch_status ? { batchStatus: row.batch_status } : {}),
    ...(row.attempt_stage && row.attempt_status ? {
      latestAttempt: {
        stage: row.attempt_stage,
        status: row.attempt_status,
        ...(row.attempt_error_code ? { errorCode: row.attempt_error_code } : {})
      }
    } : {})
  };
}

function requiredText(value: unknown, field: string, maxLength = 200) {
  if (typeof value !== 'string') {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_METADATA_INVALID', `${field} 不能为空。`);
  }
  const normalized = value.trim();
  const containsControlCharacter = Array.from(normalized).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 31 || codePoint === 127;
  });
  if (!normalized || normalized.length > maxLength || containsControlCharacter) {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_METADATA_INVALID', `${field} 无效。`);
  }
  return normalized;
}

function optionalText(value: unknown, field: string, maxLength = 200) {
  if (value === undefined || value === null || value === '') return undefined;
  return requiredText(value, field, maxLength);
}

function operatorFromInput(operator: OutboundSourceFileOperator) {
  return {
    id: requiredText(operator?.id, '操作人标识'),
    name: requiredText(operator?.name, '操作人姓名')
  };
}

function isoDate(value: unknown, field: string) {
  const candidate = optionalText(value, field, 10);
  if (!candidate) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(candidate);
  if (!match) throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', `${field} 必须是 YYYY-MM-DD 日期。`);
  const parsed = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (parsed.toISOString().slice(0, 10) !== candidate) {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', `${field} 不是有效日期。`);
  }
  return candidate;
}

const latestBatchJoin = `
  LEFT JOIN LATERAL (
    SELECT linked_batch.id AS batch_id, linked_batch.status AS batch_status
    FROM warehouse_outbound_import_batches linked_batch
    WHERE linked_batch.source_file_id = source.id
    ORDER BY linked_batch.created_at DESC, linked_batch.id DESC
    LIMIT 1
  ) direct_batch ON TRUE
  LEFT JOIN LATERAL (
    SELECT attempt.batch_id, linked_batch.status AS batch_status
    FROM warehouse_outbound_source_file_attempts attempt
    INNER JOIN warehouse_outbound_import_batches linked_batch ON linked_batch.id = attempt.batch_id
    WHERE attempt.source_file_id = source.id AND attempt.batch_id IS NOT NULL
    ORDER BY attempt.created_at DESC, attempt.id DESC
    LIMIT 1
  ) attempted_batch ON direct_batch.batch_id IS NULL
  LEFT JOIN LATERAL (
    SELECT attempt.stage, attempt.status, attempt.error_code
    FROM warehouse_outbound_source_file_attempts attempt
    WHERE attempt.source_file_id = source.id
    ORDER BY attempt.created_at DESC, attempt.id DESC
    LIMIT 1
  ) latest_source_attempt ON TRUE`;

async function sourceFileMetadata(executor: PostgresExecutor, sourceFileId: string) {
  const row = (await executor.query<SourceFileRow>(`SELECT source.id, source.original_filename, source.warehouse_id,
      source.byte_size, source.sha256, source.uploaded_by_name, source.created_at,
      octet_length(source.file_content) > 0 AS content_available,
      COALESCE(direct_batch.batch_id, attempted_batch.batch_id) AS batch_id,
      COALESCE(direct_batch.batch_status, attempted_batch.batch_status) AS batch_status,
      latest_source_attempt.stage AS attempt_stage, latest_source_attempt.status AS attempt_status,
      latest_source_attempt.error_code AS attempt_error_code
    FROM warehouse_outbound_source_files source
    ${latestBatchJoin}
    WHERE source.id = $1`, [sourceFileId])).rows[0];
  return row ? metadataFromRow(row) : undefined;
}

function verifiedContent(row: { file_content: Buffer; byte_size: number | string; sha256: string }) {
  const content = Buffer.from(row.file_content);
  const actualSha256 = createHash('sha256').update(content).digest('hex');
  if (content.length !== Number(row.byte_size) || actualSha256 !== row.sha256) {
    throw new OutboundSourceFileError(409, 'OUTBOUND_SOURCE_FILE_INTEGRITY_FAILED', '出库源文件完整性校验失败，无法继续处理。');
  }
  return content;
}

export async function archiveOutboundSourceFile(db: StagingDatabase, input: {
  content: Buffer;
  sourceFilename: string;
  warehouseId?: string;
  operator: OutboundSourceFileOperator;
}): Promise<OutboundSourceFileMetadata> {
  if (!Buffer.isBuffer(input.content) || input.content.length === 0) {
    throw new OutboundSourceFileError(400, 'OUTBOUND_SOURCE_FILE_REQUIRED', '请上传出库源文件。');
  }
  if (input.content.length > OUTBOUND_SOURCE_FILE_MAX_BYTES) {
    throw new OutboundSourceFileError(413, 'OUTBOUND_SOURCE_FILE_TOO_LARGE', '出库源文件不能超过 20 MiB。');
  }
  const sourceFilename = requiredText(input.sourceFilename, '源文件名', 512);
  const warehouseId = optionalText(input.warehouseId, '仓库标识');
  const operator = operatorFromInput(input.operator);
  const content = Buffer.from(input.content);
  const sha256 = createHash('sha256').update(content).digest('hex');
  const sourceFileId = `OSF-${randomUUID()}`;

  return db.transaction(async (transaction) => {
    const retentionKey = warehouseId ? `warehouse:${warehouseId}` : `unassigned-operator:${operator.id}`;
    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`outbound-source-file:${retentionKey}`]);
    if (warehouseId) {
      const warehouse = (await transaction.query<{ id: string }>(
        "SELECT id FROM warehouses WHERE id = $1 AND status NOT IN ('archived', '已归档')",
        [warehouseId]
      )).rows[0];
      if (!warehouse) {
        throw new OutboundSourceFileError(404, 'OUTBOUND_SOURCE_FILE_WAREHOUSE_NOT_FOUND', '仓库不存在或已经归档。');
      }
    }
    await transaction.query(`INSERT INTO warehouse_outbound_source_files
      (id, warehouse_id, original_filename, file_content, sha256, byte_size, uploaded_by_user_id, uploaded_by_name)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
      sourceFileId,
      warehouseId ?? null,
      sourceFilename,
      content,
      sha256,
      content.length,
      operator.id,
      operator.name
    ]);
    const inserted = (await transaction.query<{ file_content: Buffer; byte_size: number | string; sha256: string }>(
      'SELECT file_content, byte_size, sha256 FROM warehouse_outbound_source_files WHERE id = $1',
      [sourceFileId]
    )).rows[0];
    if (!inserted) throw new OutboundSourceFileError(500, 'OUTBOUND_SOURCE_FILE_STORAGE_FAILED', '出库源文件保存失败。');
    verifiedContent(inserted);
    await insertAuditLog(db, operator.name, '归档出库源文件', `出库源文件 ${sourceFileId}`, {
      sourceFileId,
      warehouseId: warehouseId ?? null,
      byteSize: content.length,
      sha256
    });
    const retired = warehouseId
      ? (await transaction.query<{ id: string }>(`UPDATE warehouse_outbound_source_files
          SET file_content = $1
          WHERE id <> $2 AND warehouse_id = $3 AND octet_length(file_content) > 0
          RETURNING id`, [Buffer.alloc(0), sourceFileId, warehouseId])).rows
      : (await transaction.query<{ id: string }>(`UPDATE warehouse_outbound_source_files
          SET file_content = $1
          WHERE id <> $2 AND warehouse_id IS NULL AND uploaded_by_user_id = $3 AND octet_length(file_content) > 0
          RETURNING id`, [Buffer.alloc(0), sourceFileId, operator.id])).rows;
    for (const previous of retired) {
      await insertAuditLog(db, operator.name, '轮换出库源文件原件', `出库源文件 ${previous.id}`, {
        sourceFileId: previous.id,
        replacedBySourceFileId: sourceFileId
      });
    }
    return (await sourceFileMetadata(transaction, sourceFileId))!;
  });
}

export async function listOutboundSourceFiles(db: StagingDatabase, input: {
  page?: number;
  pageSize?: number;
  includeRetired?: boolean;
} = {}): Promise<{
  files: OutboundSourceFileMetadata[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}> {
  const requestedPage = Number(input.page);
  const requestedPageSize = Number(input.pageSize);
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const pageSize = Number.isInteger(requestedPageSize) && requestedPageSize > 0
    ? Math.min(requestedPageSize, OUTBOUND_SOURCE_FILE_MAX_PAGE_SIZE)
    : 20;
  const availabilityFilter = input.includeRetired ? '' : 'WHERE octet_length(file_content) > 0';
  const total = Number((await db.query<{ count: number | string }>(
    `SELECT COUNT(*) AS count FROM warehouse_outbound_source_files ${availabilityFilter}`
  )).rows[0]?.count ?? 0);
  const rows = (await db.query<SourceFileRow>(`SELECT source.id, source.original_filename, source.warehouse_id,
      source.byte_size, source.sha256, source.uploaded_by_name, source.created_at,
      octet_length(source.file_content) > 0 AS content_available,
      COALESCE(direct_batch.batch_id, attempted_batch.batch_id) AS batch_id,
      COALESCE(direct_batch.batch_status, attempted_batch.batch_status) AS batch_status,
      latest_source_attempt.stage AS attempt_stage, latest_source_attempt.status AS attempt_status,
      latest_source_attempt.error_code AS attempt_error_code
    FROM warehouse_outbound_source_files source
    ${latestBatchJoin}
    ${input.includeRetired ? '' : 'WHERE octet_length(source.file_content) > 0'}
    ORDER BY source.created_at DESC, source.id DESC
    LIMIT $1 OFFSET $2`, [pageSize, (page - 1) * pageSize])).rows;
  return {
    files: rows.map(metadataFromRow),
    page,
    pageSize,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / pageSize)
  };
}

export async function getOutboundSourceFileContent(db: StagingDatabase, sourceFileId: string): Promise<{
  metadata: OutboundSourceFileMetadata;
  content: Buffer;
} | undefined> {
  const id = requiredText(sourceFileId, '源文件标识');
  const row = (await db.query<SourceFileContentRow>(`SELECT source.id, source.original_filename, source.warehouse_id,
      source.byte_size, source.sha256, source.uploaded_by_name, source.created_at, source.file_content,
      octet_length(source.file_content) > 0 AS content_available,
      COALESCE(direct_batch.batch_id, attempted_batch.batch_id) AS batch_id,
      COALESCE(direct_batch.batch_status, attempted_batch.batch_status) AS batch_status,
      latest_source_attempt.stage AS attempt_stage, latest_source_attempt.status AS attempt_status,
      latest_source_attempt.error_code AS attempt_error_code
    FROM warehouse_outbound_source_files source
    ${latestBatchJoin}
    WHERE source.id = $1`, [id])).rows[0];
  if (!row) return undefined;
  if (!row.content_available) {
    throw new OutboundSourceFileError(410, 'OUTBOUND_SOURCE_FILE_CONTENT_RETIRED', '该原始文件已按保留规则轮换，上传记录和已导入数据仍然保留。');
  }
  const content = verifiedContent(row);
  return { metadata: metadataFromRow(row), content };
}

export async function rearchiveOutboundSourceFileForWarehouse(
  db: StagingDatabase,
  sourceFileId: string,
  warehouseId: string,
  operatorInput: OutboundSourceFileOperator
) {
  const id = requiredText(sourceFileId, '源文件标识');
  const targetWarehouseId = requiredText(warehouseId, '仓库标识');
  const operator = operatorFromInput(operatorInput);
  return db.transaction(async (transaction) => {
    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`outbound-source-file:unassigned-operator:${operator.id}`]);
    const stored = (await transaction.query<{
      warehouse_id: string | null;
      uploaded_by_user_id: string;
      original_filename: string;
    }>(`SELECT warehouse_id, uploaded_by_user_id, original_filename
      FROM warehouse_outbound_source_files WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!stored) throw new OutboundSourceFileError(404, 'OUTBOUND_SOURCE_FILE_NOT_FOUND', '找不到出库源文件。');
    if (stored.warehouse_id && stored.warehouse_id !== targetWarehouseId) {
      throw new OutboundSourceFileError(409, 'OUTBOUND_SOURCE_FILE_WAREHOUSE_MISMATCH', '保存的原件属于另一仓库，请按当前仓库重新上传。');
    }
    if (stored.uploaded_by_user_id !== operator.id) {
      throw new OutboundSourceFileError(403, 'OUTBOUND_SOURCE_FILE_ASSIGNMENT_FORBIDDEN', '只能为自己尚未分配仓库的原件选择仓库。');
    }
    const source = await getOutboundSourceFileContent(db, id);
    if (!source) throw new OutboundSourceFileError(404, 'OUTBOUND_SOURCE_FILE_NOT_FOUND', '找不到出库源文件。');
    if (stored.warehouse_id === targetWarehouseId) return source;
    const metadata = await archiveOutboundSourceFile(db, {
      content: source.content,
      sourceFilename: stored.original_filename,
      warehouseId: targetWarehouseId,
      operator
    });
    const retired = await transaction.query(`UPDATE warehouse_outbound_source_files
      SET file_content = $1
      WHERE id = $2 AND warehouse_id IS NULL AND uploaded_by_user_id = $3 AND octet_length(file_content) > 0`, [
      Buffer.alloc(0),
      id,
      operator.id
    ]);
    if (retired.rowCount !== 1) {
      throw new OutboundSourceFileError(409, 'OUTBOUND_SOURCE_FILE_STATE_CHANGED', '原件状态已经变化，请刷新后重试。');
    }
    await insertAuditLog(db, operator.name, '轮换出库源文件原件', `出库源文件 ${id}`, {
      sourceFileId: id,
      replacedBySourceFileId: metadata.sourceFileId
    });
    return { metadata, content: source.content };
  });
}

export async function assertOutboundSourceFileWarehouse(db: StagingDatabase, sourceFileId: string, warehouseId: string) {
  const row = (await db.query<{ warehouse_id: string | null }>(
    'SELECT warehouse_id FROM warehouse_outbound_source_files WHERE id = $1',
    [requiredText(sourceFileId, '源文件标识')]
  )).rows[0];
  if (!row) throw new OutboundSourceFileError(404, 'OUTBOUND_SOURCE_FILE_NOT_FOUND', '找不到出库源文件。');
  if (row.warehouse_id && row.warehouse_id !== warehouseId) {
    throw new OutboundSourceFileError(409, 'OUTBOUND_SOURCE_FILE_WAREHOUSE_MISMATCH', '保存的原件与目标仓库不一致，请按当前仓库重新上传。');
  }
}

export async function getOutboundSourceFileIdForBatch(db: StagingDatabase, batchId: string) {
  const row = (await db.query<{ source_file_id: string | null }>(
    'SELECT source_file_id FROM warehouse_outbound_import_batches WHERE id = $1',
    [requiredText(batchId, '出库导入标识')]
  )).rows[0];
  return row?.source_file_id ?? undefined;
}

function terminalAttemptErrorCode(status: 'succeeded' | 'failed', errorCode: unknown) {
  const normalized = optionalText(errorCode, '失败代码', 80);
  if (status === 'failed' && (!normalized || !/^[A-Z][A-Z0-9_]{2,79}$/.test(normalized))) {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', '失败记录必须使用安全错误代码。');
  }
  if (status === 'succeeded' && normalized) {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', '成功记录不能包含失败代码。');
  }
  return normalized;
}

export async function completeOutboundSourceFileAttempt(db: StagingDatabase, attemptId: string, input: {
  status: 'succeeded' | 'failed';
  batchId?: string;
  errorCode?: string;
}) {
  const id = requiredText(attemptId, '处理记录标识');
  const batchId = optionalText(input.batchId, '出库导入标识');
  const errorCode = terminalAttemptErrorCode(input.status, input.errorCode);
  return db.transaction(async (transaction) => {
    const attempt = (await transaction.query<{
      source_file_id: string;
      status: OutboundSourceFileAttemptStatus;
      batch_id: string | null;
      error_code: string | null;
    }>(`SELECT source_file_id, status, batch_id, error_code
      FROM warehouse_outbound_source_file_attempts WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!attempt) throw new OutboundSourceFileError(404, 'OUTBOUND_SOURCE_FILE_ATTEMPT_NOT_FOUND', '找不到源文件处理记录。');
    const effectiveBatchId = batchId ?? attempt.batch_id ?? undefined;
    if (attempt.status !== 'started') {
      if (attempt.status === input.status
        && (attempt.batch_id ?? undefined) === effectiveBatchId
        && (attempt.error_code ?? undefined) === errorCode) return;
      throw new OutboundSourceFileError(409, 'OUTBOUND_SOURCE_FILE_ATTEMPT_ALREADY_COMPLETED', '源文件处理记录已经结束。');
    }
    if (effectiveBatchId) {
      const batch = (await transaction.query<{ source_file_id: string | null }>(
        'SELECT source_file_id FROM warehouse_outbound_import_batches WHERE id = $1',
        [effectiveBatchId]
      )).rows[0];
      if (!batch) throw new OutboundSourceFileError(404, 'OUTBOUND_SOURCE_FILE_BATCH_NOT_FOUND', '找不到关联的出库导入记录。');
      if (batch.source_file_id && batch.source_file_id !== attempt.source_file_id) {
        throw new OutboundSourceFileError(409, 'OUTBOUND_SOURCE_FILE_BATCH_MISMATCH', '出库导入记录已经关联另一份源文件。');
      }
    }
    await transaction.query(`UPDATE warehouse_outbound_source_file_attempts
      SET status = $1, batch_id = $2, error_code = $3
      WHERE id = $4 AND status = 'started'`, [input.status, effectiveBatchId ?? null, errorCode ?? null, id]);
  });
}

export async function restartOutboundSourceFileAttempt(db: StagingDatabase, attemptId: string) {
  const id = requiredText(attemptId, '处理记录标识');
  return db.transaction(async (transaction) => {
    const attempt = (await transaction.query<{ status: OutboundSourceFileAttemptStatus }>(
      'SELECT status FROM warehouse_outbound_source_file_attempts WHERE id = $1 FOR UPDATE',
      [id]
    )).rows[0];
    if (!attempt) return undefined;
    if (attempt.status === 'started') return id;
    if (attempt.status === 'succeeded') return undefined;
    const nextId = `OSA-${randomUUID()}`;
    const inserted = await transaction.query<{ id: string }>(`INSERT INTO warehouse_outbound_source_file_attempts
      (id, source_file_id, batch_id, stage, status, error_code, template_id, template_version, template_type,
       scope_mode, scope_start, scope_end, operator_id, operator_name)
      SELECT $1, source_file_id, batch_id, stage, 'started', NULL, template_id, template_version, template_type,
       scope_mode, scope_start, scope_end, operator_id, operator_name
      FROM warehouse_outbound_source_file_attempts WHERE id = $2
      RETURNING id`, [nextId, id]);
    return inserted.rows[0]?.id;
  });
}

export async function appendOutboundSourceFileAttempt(db: StagingDatabase, sourceFileId: string, input: {
  stage: OutboundSourceFileAttemptStage;
  status: OutboundSourceFileAttemptStatus;
  operator: OutboundSourceFileOperator;
  batchId?: string;
  errorCode?: string;
  template?: {
    id?: string;
    version?: number;
    type?: string;
  };
  scope?: {
    mode?: string;
    start?: string;
    end?: string;
  };
}): Promise<OutboundSourceFileAttempt> {
  const id = requiredText(sourceFileId, '源文件标识');
  if (!(['inspect', 'preview', 'confirm', 'recheck'] as const).includes(input.stage)) {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', '源文件处理阶段无效。');
  }
  if (!(['started', 'succeeded', 'failed'] as const).includes(input.status)) {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', '源文件处理状态无效。');
  }
  const operator = operatorFromInput(input.operator);
  const batchId = optionalText(input.batchId, '出库导入标识');
  const errorCode = optionalText(input.errorCode, '失败代码', 80);
  if (input.status === 'failed') {
    if (!errorCode || !/^[A-Z][A-Z0-9_]{2,79}$/.test(errorCode)) {
      throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', '失败记录必须使用安全错误代码。');
    }
  } else if (errorCode) {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', '成功或进行中的记录不能包含失败代码。');
  }
  const templateId = optionalText(input.template?.id, '模板标识');
  const templateType = optionalText(input.template?.type, '模板类型');
  const templateVersion = input.template?.version;
  if (templateVersion !== undefined && (!Number.isInteger(templateVersion) || templateVersion < 1)) {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', '模板版本必须是正整数。');
  }
  const scopeMode = optionalText(input.scope?.mode, '导入范围模式');
  const scopeStart = isoDate(input.scope?.start, '范围开始日期');
  const scopeEnd = isoDate(input.scope?.end, '范围结束日期');
  const hasScope = Boolean(scopeMode || scopeStart || scopeEnd);
  if (scopeMode && scopeMode !== 'month_range' && scopeMode !== 'exact_date') {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', '导入范围模式无效。');
  }
  const normalizedScopeMode: 'month_range' | 'exact_date' | undefined = scopeMode === 'month_range' || scopeMode === 'exact_date'
    ? scopeMode
    : undefined;
  if (hasScope && (!normalizedScopeMode || !scopeStart || !scopeEnd || scopeStart > scopeEnd)) {
    throw new OutboundSourceFileError(422, 'OUTBOUND_SOURCE_FILE_ATTEMPT_INVALID', '导入范围日期无效。');
  }
  const attemptId = `OSA-${randomUUID()}`;

  return db.transaction(async (transaction) => {
    const source = (await transaction.query<{ id: string }>(
      'SELECT id FROM warehouse_outbound_source_files WHERE id = $1',
      [id]
    )).rows[0];
    if (!source) throw new OutboundSourceFileError(404, 'OUTBOUND_SOURCE_FILE_NOT_FOUND', '找不到出库源文件。');
    if (batchId) {
      const batch = (await transaction.query<{ source_file_id: string | null }>(
        'SELECT source_file_id FROM warehouse_outbound_import_batches WHERE id = $1',
        [batchId]
      )).rows[0];
      if (!batch) throw new OutboundSourceFileError(404, 'OUTBOUND_SOURCE_FILE_BATCH_NOT_FOUND', '找不到关联的出库导入记录。');
      if (batch.source_file_id && batch.source_file_id !== id) {
        throw new OutboundSourceFileError(409, 'OUTBOUND_SOURCE_FILE_BATCH_MISMATCH', '出库导入记录已经关联另一份源文件。');
      }
    }
    const createdAt = (await transaction.query<{ created_at: Date | string }>(`INSERT INTO warehouse_outbound_source_file_attempts
      (id, source_file_id, batch_id, stage, status, error_code, template_id, template_version, template_type,
       scope_mode, scope_start, scope_end, operator_id, operator_name)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      RETURNING created_at`, [
      attemptId,
      id,
      batchId ?? null,
      input.stage,
      input.status,
      errorCode ?? null,
      templateId ?? null,
      templateVersion ?? null,
      templateType ?? null,
      normalizedScopeMode ?? null,
      scopeStart ?? null,
      scopeEnd ?? null,
      operator.id,
      operator.name
    ])).rows[0]!.created_at;
    return {
      attemptId,
      sourceFileId: id,
      stage: input.stage,
      status: input.status,
      operator,
      ...(batchId ? { batchId } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(templateId || templateVersion !== undefined || templateType ? {
        template: {
          ...(templateId ? { id: templateId } : {}),
          ...(templateVersion !== undefined ? { version: templateVersion } : {}),
          ...(templateType ? { type: templateType } : {})
        }
      } : {}),
      ...(normalizedScopeMode && scopeStart && scopeEnd ? { scope: { mode: normalizedScopeMode, start: scopeStart, end: scopeEnd } } : {}),
      createdAt: timestamp(createdAt)
    };
  });
}
