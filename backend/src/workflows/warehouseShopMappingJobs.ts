import { createHash } from 'node:crypto';
import type { StagingDatabase } from '../db/connection.js';
import type { PlatformShopRepository, WarehouseShopFieldValueRecord } from '../db/types.js';
import { backendLogger, safeErrorMetadata } from '../observability/logger.js';
import { normalizeLookupValue } from './warehouseShopResolution.js';
import { SalesReconciliationError } from './salesData/reconciliation.js';
import { WorkflowError } from './trialWorkflows.js';

type Assignment = {
  sourceShopValue: string;
  shopId: string;
  expectedShopId?: string | null;
};

type StoredJob = {
  id: string;
  warehouse_id: string;
  status: string;
  request_hash: string;
  assignments_json: unknown;
  result_json: unknown;
  error_status: number | null;
  error_code: string | null;
  operator: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

export type WarehouseShopMappingJob = {
  id: string;
  warehouseId: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed';
  rows?: WarehouseShopFieldValueRecord[];
  error?: { statusCode: number; code: string };
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type WarehouseShopMappingSaver = PlatformShopRepository['saveWarehouseShopFieldMappings'];

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function jsonValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> {
  const parsed = jsonValue(value);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}

function normalizeAssignments(input: unknown): Assignment[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > 500) {
    throw new WorkflowError(400, 'INVALID_WAREHOUSE_SHOP_FIELD_ASSIGNMENTS', '请选择至少一个历史店铺字段值及其对应的系统店铺。');
  }
  const assignments = input.map((raw) => {
    const value = record(raw);
    const sourceShopValue = text(value.sourceShopValue);
    const shopId = text(value.shopId);
    const expected = value.expectedShopId;
    if (!sourceShopValue || !normalizeLookupValue(sourceShopValue) || !shopId || (expected !== undefined && expected !== null && typeof expected !== 'string')) {
      throw new WorkflowError(400, 'INVALID_WAREHOUSE_SHOP_FIELD_ASSIGNMENTS', '请选择至少一个历史店铺字段值及其对应的系统店铺。');
    }
    return {
      sourceShopValue,
      shopId,
      ...(expected === undefined ? {} : { expectedShopId: expected === null ? null : expected.trim() })
    };
  });
  const identities = assignments.map((assignment) => normalizeLookupValue(assignment.sourceShopValue));
  if (new Set(identities).size !== identities.length) {
    throw new WorkflowError(400, 'INVALID_WAREHOUSE_SHOP_FIELD_ASSIGNMENTS', '同一个来源店铺字段值不能重复提交。');
  }
  return assignments;
}

function requestHash(warehouseId: string, assignments: Assignment[]) {
  return createHash('sha256').update(JSON.stringify({ warehouseId, assignments })).digest('hex');
}

function publicJob(row: StoredJob): WarehouseShopMappingJob {
  const result = record(row.result_json);
  const rows = Array.isArray(result.rows) ? result.rows as WarehouseShopFieldValueRecord[] : undefined;
  const status = ['pending', 'running', 'succeeded', 'failed'].includes(row.status)
    ? row.status as WarehouseShopMappingJob['status']
    : 'failed';
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    status,
    ...(status === 'succeeded' && rows ? { rows } : {}),
    ...(status === 'failed' ? { error: { statusCode: row.error_status ?? 500, code: row.error_code ?? 'WAREHOUSE_SHOP_MAPPING_PROCESSING_FAILED' } } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at
  };
}

async function storedJob(db: StagingDatabase, id: string) {
  return db.database.prepare(`SELECT id, warehouse_id, status, request_hash, assignments_json, result_json,
    error_status, error_code, operator, created_at, updated_at, completed_at
    FROM warehouse_shop_mapping_jobs WHERE id = ?`).get<StoredJob>(id);
}

export async function queueWarehouseShopMappingJob(
  db: StagingDatabase,
  input: { id?: unknown; warehouseId?: unknown; assignments?: unknown },
  operator: string
) {
  const id = text(input.id);
  const warehouseId = text(input.warehouseId);
  if (!/^WSMJ-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) || !warehouseId) {
    throw new WorkflowError(400, 'INVALID_WAREHOUSE_SHOP_MAPPING_JOB', '店铺匹配任务标识无效，请重新提交。');
  }
  const assignments = normalizeAssignments(input.assignments);
  const hash = requestHash(warehouseId, assignments);
  return db.transaction(async () => {
    const existing = await storedJob(db, id);
    if (existing) {
      if (existing.warehouse_id !== warehouseId || existing.request_hash !== hash) {
        throw new WorkflowError(409, 'WAREHOUSE_SHOP_MAPPING_JOB_CONFLICT', '本次店铺匹配任务内容已变化，请重新提交。');
      }
      return publicJob(existing);
    }
    const warehouse = await db.database.prepare('SELECT id FROM warehouses WHERE id = ?').get<{ id: string }>(warehouseId);
    if (!warehouse) {
      throw new WorkflowError(404, 'WAREHOUSE_NOT_FOUND', '仓库不存在。');
    }
    await db.database.prepare(`INSERT INTO warehouse_shop_mapping_jobs
      (id, warehouse_id, status, request_hash, assignments_json, result_json, error_status, error_code, operator)
      VALUES (?, ?, 'pending', ?, ?, '{}', NULL, NULL, ?)`).run(
        id, warehouseId, hash, JSON.stringify(assignments), operator
      );
    return publicJob((await storedJob(db, id))!);
  });
}

export async function getWarehouseShopMappingJob(db: StagingDatabase, id: string) {
  const row = await storedJob(db, id);
  return row ? publicJob(row) : undefined;
}

function saveFailure(result: Awaited<ReturnType<WarehouseShopMappingSaver>>): never {
  switch (result.status) {
    case 'invalid_assignments':
      throw new WorkflowError(400, 'INVALID_WAREHOUSE_SHOP_FIELD_ASSIGNMENTS', '请选择至少一个历史店铺字段值及其对应的系统店铺。');
    case 'warehouse_not_found':
      throw new WorkflowError(404, 'WAREHOUSE_NOT_FOUND', '仓库不存在。');
    case 'warehouse_archived':
      throw new WorkflowError(409, 'WAREHOUSE_ARCHIVED', '仓库已归档，不能修改店铺字段匹配。');
    case 'source_value_not_found':
      throw new WorkflowError(409, 'WAREHOUSE_SHOP_FIELD_VALUE_STALE', '来源店铺字段值已不在当前仓库历史记录中，请刷新后重试。');
    case 'shop_not_found':
      throw new WorkflowError(404, 'SHOP_NOT_FOUND', '所选系统店铺不存在。');
    case 'shop_archived':
      throw new WorkflowError(409, 'SHOP_ARCHIVED', '所选系统店铺已归档，请重新选择。');
    default:
      throw new WorkflowError(500, 'WAREHOUSE_SHOP_MAPPING_PROCESSING_FAILED', '店铺匹配后台处理失败，请刷新后重新核对。');
  }
}

const scheduled = new Set<string>();

async function processWarehouseShopMappingJob(db: StagingDatabase, id: string, save: WarehouseShopMappingSaver) {
  const lockClient = await db.pool.connect();
  let locked = false;
  try {
    const lock = await lockClient.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [`warehouse-shop-mapping-job:${id}`]);
    locked = lock.rows[0]?.locked === true;
    if (!locked) return;
    const current = await storedJob(db, id);
    if (!current || ['succeeded', 'failed'].includes(current.status)) return;
    await db.database.prepare(`UPDATE warehouse_shop_mapping_jobs
      SET status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('pending', 'running')`).run(id);
    await db.transaction(async () => {
      const job = await db.database.prepare(`SELECT id, warehouse_id, status, assignments_json, operator
        FROM warehouse_shop_mapping_jobs WHERE id = ? FOR UPDATE`).get<Pick<StoredJob, 'id' | 'warehouse_id' | 'status' | 'assignments_json' | 'operator'>>(id);
      if (!job || job.status !== 'running') return;
      const assignments = normalizeAssignments(jsonValue(job.assignments_json));
      const result = await save(job.warehouse_id, assignments, job.operator);
      if (result.status !== 'saved') saveFailure(result);
      await db.database.prepare(`UPDATE warehouse_shop_mapping_jobs SET status = 'succeeded', result_json = ?,
        error_status = NULL, error_code = NULL, updated_at = CURRENT_TIMESTAMP, completed_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .run(JSON.stringify({ rows: result.rows }), id);
    });
  } catch (error) {
    // A dropped connection can make COMMIT's outcome uncertain. Never overwrite a
    // success that became visible on a fresh connection after such an error.
    const latest = await storedJob(db, id);
    if (latest && ['succeeded', 'failed'].includes(latest.status)) return;
    const failure = error instanceof WorkflowError || error instanceof SalesReconciliationError
      ? { statusCode: error.statusCode, code: error.code }
      : { statusCode: 500, code: 'WAREHOUSE_SHOP_MAPPING_PROCESSING_FAILED' };
    await db.database.prepare(`UPDATE warehouse_shop_mapping_jobs SET status = 'failed', result_json = '{}',
      error_status = ?, error_code = ?, updated_at = CURRENT_TIMESTAMP, completed_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status IN ('pending', 'running')`).run(failure.statusCode, failure.code, id);
  } finally {
    try {
      if (locked) await lockClient.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [`warehouse-shop-mapping-job:${id}`]);
    } finally {
      lockClient.release();
    }
  }
}

export function scheduleWarehouseShopMappingJob(db: StagingDatabase, id: string, save: WarehouseShopMappingSaver) {
  const key = `${db.databaseUrl}\u001f${id}`;
  if (scheduled.has(key)) return;
  scheduled.add(key);
  setImmediate(() => {
    void processWarehouseShopMappingJob(db, id, save)
      .catch((error) => {
        backendLogger.error({ event: 'warehouse_shop_mapping_job_process_failed', jobId: id, error: safeErrorMetadata(error) });
      })
      .finally(() => scheduled.delete(key));
  });
}

export async function resumeWarehouseShopMappingJobs(db: StagingDatabase, save: WarehouseShopMappingSaver) {
  const jobs = await db.database.prepare("SELECT id FROM warehouse_shop_mapping_jobs WHERE status IN ('pending', 'running') ORDER BY created_at, id")
    .all<{ id: string }>();
  for (const job of jobs) scheduleWarehouseShopMappingJob(db, job.id, save);
}
