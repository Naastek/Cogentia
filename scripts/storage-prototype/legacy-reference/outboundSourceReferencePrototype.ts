// Historical batch/pin experiment; never imported by production workflows.
// This version:1 pointer is not the formal artifact reference protocol.
import { createHash } from 'node:crypto';
import type { StagingDatabase } from '../../../backend/src/db/connection.js';
import { WorkflowError } from '../../../backend/src/workflows/trialWorkflows.js';

type Data = Record<string, unknown>;
const REFERENCE_VERSION = 1;
function invalidReference(): never {
    throw new WorkflowError(409, 'OUTBOUND_SOURCE_REFERENCE_INVALID', '来源引用不存在、版本不支持或内容摘要不一致。');
}
function objectRecord(value: unknown): Data {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalidReference();
    return value as Data;
}
function record(value: unknown): Data {
    let parsed: unknown = value;
    if (typeof value === 'string') {
        try { parsed = JSON.parse(value); } catch { return invalidReference(); }
    }
    return objectRecord(parsed);
}
function validIdentity(batchId: unknown, sourceIndex: unknown): batchId is string {
    return typeof batchId === 'string' && batchId.length > 0
        && Number.isSafeInteger(sourceIndex) && Number(sourceIndex) > 0 && Number(sourceIndex) <= 2_147_483_647;
}
export function sourceReferencePrototypeEnabled(db: StagingDatabase) {
    if (process.env.COGENTIA_SOURCE_REFERENCE_PROTOTYPE !== '1') return false;
    const url = new URL(db.databaseUrl);
    if (process.env.NODE_ENV !== 'test' || !['127.0.0.1', 'localhost'].includes(url.hostname)
        || !/^\/(cogentia-local|test_[a-f0-9]{24})$/.test(url.pathname)) {
        throw new Error('Source reference prototype requires an isolated local test database');
    }
    return true;
}
export function rawSourceHash(value: Data) {
    // v1 uses UTF-16 key ordering and JSON scalar cells, never locale/ICU collation.
    // The domain prefix distinguishes this cell hash from file/dictionary hashes.
    const entries = Object.keys(value).sort().map(key => {
        const cell = value[key];
        if (cell !== null && typeof cell !== 'string' && typeof cell !== 'boolean'
            && !(typeof cell === 'number' && Number.isFinite(cell))) return invalidReference();
        return `${JSON.stringify(key)}:${JSON.stringify(cell)}`;
    });
    return createHash('sha256').update('cogentia-source-values-v1\n')
        .update(`{${entries.join(',')}}`).digest('hex');
}
export function referenceLineData(data: Data, batchId: string, sourceIndex: number) {
    if (!validIdentity(batchId, sourceIndex)) return invalidReference();
    const source = data.sourceValues;
    if (!source || typeof source !== 'object' || Array.isArray(source)) return data;
    const hot = { ...data };
    delete hot.sourceValues;
    return { ...hot, sourceHash: rawSourceHash(source as Data), sourceReference: { version: REFERENCE_VERSION, batchId, sourceIndex } };
}
export async function hydrateSourceReferences(db: StagingDatabase, rows: Array<{ warehouse_id: string; data_json: unknown }>) {
    const pending = rows.filter(row => Object.hasOwn(record(row.data_json), 'sourceReference'));
    for (const row of pending) {
        const data = record(row.data_json), ref = objectRecord(data.sourceReference);
        if (ref.version !== REFERENCE_VERSION || !validIdentity(ref.batchId, ref.sourceIndex)
            || typeof data.sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(data.sourceHash)
            || typeof row.warehouse_id !== 'string' || !row.warehouse_id) return invalidReference();
    }
    // Bounded batches, never one query per row. Read the saved pointer, not the possibly newer business row.
    for (let offset = 0; offset < pending.length; offset += 500) {
        const chunk = pending.slice(offset, offset + 500);
        const keys = chunk.map(row => ({ ...objectRecord(record(row.data_json).sourceReference), warehouseId: row.warehouse_id }));
        const result = await db.query<{ warehouse_id: string; batch_id: string; row_no: number; source_json: unknown }>(`
          SELECT ref."warehouseId" AS warehouse_id, source.batch_id, source.row_no, source.source_json
          FROM jsonb_to_recordset($1::jsonb) AS ref("batchId" text, "sourceIndex" integer, "warehouseId" text)
          JOIN warehouse_outbound_import_batches batch ON batch.id = ref."batchId" AND batch.warehouse_id = ref."warehouseId"
          JOIN warehouse_outbound_import_rows source ON source.batch_id = batch.id AND source.row_no = ref."sourceIndex"
          WHERE source.prototype_reference_pinned = true`, [JSON.stringify(keys)]);
        const sources = new Map(result.rows.map(row => [JSON.stringify([row.warehouse_id, row.batch_id, row.row_no]), record(row.source_json).sourceValues]));
        for (const row of chunk) {
            const data = record(row.data_json), ref = objectRecord(data.sourceReference);
            const source = sources.get(JSON.stringify([row.warehouse_id, ref.batchId, ref.sourceIndex]));
            if (!source || rawSourceHash(objectRecord(source)) !== data.sourceHash) {
                return invalidReference();
            }
            row.data_json = JSON.stringify({ ...data, sourceValues: source });
        }
    }
}
