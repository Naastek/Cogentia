import type { StagingDatabase } from '../db/connection.js';
import {
    canonicalSource, decodeSourceRow, encodeSourceRow, invalidSource, outboundSourceHash,
    parseSourceReference, sourceDigest, sourceJson, sourceObject, validSourceHash, validSourceIndex,
    validateDictionary, type SourceData, type SourceDictionary, type SourceReference
} from './outboundSourceStorageCodec.js';
export { outboundSourceHash, parseSourceReference, type SourceReference } from './outboundSourceStorageCodec.js';

type Manifest = Record<string, [string, string]>;
interface Artifact { warehouseId: string; dictionary: SourceDictionary; manifestHash: string; businessColumns: string[] }
interface SourceReadCache {
    database?: StagingDatabase;
    artifacts: Map<string, Artifact>;
    rows: Map<string, SourceData>;
    hashes: Map<string, [string, string]>;
}
// Callers own the cache for one request. It never tracks a mutable "latest" source.
export function createOutboundSourceReadCache(): SourceReadCache {
    return { artifacts: new Map(), rows: new Map(), hashes: new Map() };
}
const artifactProjection = 'SELECT id, warehouse_id, version, context_json, dictionary_json, dictionary_hash, manifest_hash, row_count FROM warehouse_outbound_source_artifacts';
const keyFor = (warehouse: string, artifact: string, index: number) => JSON.stringify([warehouse, artifact, index]);
function bindCache(db: StagingDatabase, cache: SourceReadCache) {
    if (cache.database && cache.database !== db) return invalidSource();
    cache.database = db;
}
function checkContext(context: SourceData, warehouseId: string) {
    if (!warehouseId || (Object.hasOwn(context, 'warehouseId') && context.warehouseId !== warehouseId)
        || typeof context.parserVersion !== 'string' || !context.parserVersion
        || typeof context.schemaVersion !== 'string' || !context.schemaVersion) return invalidSource();
    canonicalSource(context);
}
function artifactIdentity(warehouseId: string, context: SourceData, manifestHash: string) {
    return sourceDigest('source-artifact', { version: 1, warehouseId, context, manifestHash });
}
function businessColumnOrder(columns: string[]): string[] {
    // Existing business data_json is PostgreSQL JSONB: object keys use byte
    // length, then byte comparison (PG17 jsonb_util.c lengthCompareJsonbString).
    // Match that read boundary so dictionary order cannot reorder XLSX columns.
    // This does not change the portable UTF-16 ordering used by persisted hashes.
    return columns.map(key => ({ key, bytes: Buffer.from(key, 'utf8') }))
        .sort((left, right) => left.bytes.length - right.bytes.length || Buffer.compare(left.bytes, right.bytes))
        .map(entry => entry.key);
}
function validateArtifact(row: SourceData): Artifact {
    const context = sourceJson(row.context_json);
    if (typeof row.warehouse_id !== 'string' || row.version !== 1) return invalidSource();
    checkContext(context, row.warehouse_id);
    if (!validSourceHash(row.manifest_hash) || !validSourceIndex(row.row_count)
        || artifactIdentity(row.warehouse_id, context, row.manifest_hash) !== row.id) return invalidSource();
    const dictionary = validateDictionary(row.dictionary_json, String(row.dictionary_hash));
    return { warehouseId: row.warehouse_id, dictionary,
        manifestHash: row.manifest_hash, businessColumns: businessColumnOrder(dictionary.columns) };
}

export async function saveOutboundSourceRows(
    db: StagingDatabase, warehouseId: string, rows: SourceData[], context: SourceData
): Promise<SourceReference[]> {
    if (!db.database.isTransaction) return invalidSource();
    checkContext(context, warehouseId);
    if (!rows.length) return [];
    const indices = new Set<number>();
    const manifest: Manifest = Object.fromEntries(rows.map(row => {
        if (!validSourceIndex(row.sourceIndex) || indices.has(row.sourceIndex)) return invalidSource();
        indices.add(row.sourceIndex);
        return [String(row.sourceIndex), [sourceDigest('source-row', row), outboundSourceHash(row.sourceValues)]];
    }));
    const manifestHash = sourceDigest('source-manifest', manifest);
    const artifactId = artifactIdentity(warehouseId, context, manifestHash);
    const dictionary: SourceDictionary = { encodingVersion: 2,
        columns: [...new Set(rows.flatMap(row => Object.keys(row.sourceValues === undefined ? {} : sourceObject(row.sourceValues))))].sort() };
    const dictionaryHash = sourceDigest('source-dictionary', dictionary);
    const inserted = await db.query(`INSERT INTO warehouse_outbound_source_artifacts
      (id, warehouse_id, version, context_json, dictionary_json, dictionary_hash, row_count, manifest_hash)
      VALUES ($1, $2, 1, $3::jsonb, $4::jsonb, $5, $6, $7)
      ON CONFLICT (id) DO NOTHING RETURNING id`, [artifactId, warehouseId, JSON.stringify(context), JSON.stringify(dictionary), dictionaryHash, rows.length, manifestHash]);
    // A concurrent identical save can win. Its immutable dictionary remains authoritative.
    const stored = await db.query<SourceData>(`${artifactProjection} WHERE id = $1`, [artifactId]);
    if (stored.rows.length !== 1) return invalidSource();
    const artifact = validateArtifact(stored.rows[0]);
    if (artifact.warehouseId !== warehouseId) return invalidSource();
    const refs = rows.map(row => {
        const hashes = manifest[String(row.sourceIndex)];
        if (!hashes) return invalidSource();
        return { version: 1 as const, artifactId, sourceIndex: Number(row.sourceIndex), rowHash: hashes[0], sourceHash: hashes[1] };
    });
    for (let offset = 0; inserted.rows.length > 0 && offset < rows.length; offset += 500) {
        const payload = rows.slice(offset, offset + 500).map((row, index) => ({
            sourceIndex: row.sourceIndex, rowHash: refs[offset + index].rowHash,
            sourceHash: refs[offset + index].sourceHash, encoded: encodeSourceRow(row, artifact.dictionary), semantic: row
        }));
        await db.query(`INSERT INTO warehouse_outbound_source_rows (artifact_id, source_index, row_hash, source_hash, encoded_json, semantic_comparison_hash)
          SELECT $1, entry."sourceIndex", entry."rowHash", entry."sourceHash", entry.encoded,
            encode(sha256(convert_to(cogentia_source_semantic_json(entry.semantic)::text, 'UTF8')), 'hex')
          FROM jsonb_to_recordset($2::jsonb) AS entry("sourceIndex" integer, "rowHash" text, "sourceHash" text, encoded jsonb, semantic jsonb)
          ON CONFLICT (artifact_id, source_index) DO NOTHING`, [artifactId, JSON.stringify(payload)]);
    }
    // The task fallback compares historical JSONB semantics, separately from the portable
    // runtime digest. The original semantic row travels only as a parameter, never a duplicate column.
    for (let offset = 0; offset < rows.length; offset += 500) {
        const expected = rows.slice(offset, offset + 500).map(row => ({ sourceIndex: row.sourceIndex, semantic: row }));
        const result = await db.query<{ invalid_count: number }>(`SELECT COUNT(*)::integer AS invalid_count
          FROM jsonb_to_recordset($2::jsonb) AS expected("sourceIndex" integer, semantic jsonb)
          LEFT JOIN warehouse_outbound_source_rows stored ON stored.artifact_id = $1 AND stored.source_index = expected."sourceIndex"
          WHERE stored.semantic_comparison_hash IS DISTINCT FROM encode(sha256(convert_to(cogentia_source_semantic_json(expected.semantic)::text, 'UTF8')), 'hex')`,
        [artifactId, JSON.stringify(expected)]);
        if (result.rows.length !== 1 || result.rows[0].invalid_count !== 0) return invalidSource();
    }
    // Verify reused payloads too; a damaged existing artifact must not be republished.
    await readOutboundSourceRows(db, warehouseId, refs.map(sourceStorage => ({ sourceStorage })));
    return refs;
}

async function loadReferences(
    db: StagingDatabase, requests: Array<{ warehouseId: string; ref: SourceReference }>, cache: SourceReadCache
) {
    bindCache(db, cache);
    const artifactIds = [...new Set(requests.map(({ ref }) => ref.artifactId))].filter(id => !cache.artifacts.has(id));
    for (let offset = 0; offset < artifactIds.length; offset += 500) {
        const result = await db.query<SourceData>(`${artifactProjection} WHERE id = ANY($1::text[])`, [artifactIds.slice(offset, offset + 500)]);
        for (const row of result.rows) {
            if (typeof row.id !== 'string' || cache.artifacts.has(row.id)) return invalidSource();
            cache.artifacts.set(row.id, validateArtifact(row));
        }
    }
    const missing = new Map<string, { warehouseId: string; ref: SourceReference }>();
    for (const request of requests) {
        const { warehouseId, ref } = request, artifact = cache.artifacts.get(ref.artifactId);
        if (!artifact || artifact.warehouseId !== warehouseId) return invalidSource();
        const hashes = cache.hashes.get(keyFor(warehouseId, ref.artifactId, ref.sourceIndex));
        if (hashes && (hashes[0] !== ref.rowHash || hashes[1] !== ref.sourceHash)) return invalidSource();
        const key = keyFor(warehouseId, ref.artifactId, ref.sourceIndex);
        if (!cache.rows.has(key)) missing.set(key, request);
    }
    const pending = [...missing.values()];
    for (let offset = 0; offset < pending.length; offset += 500) {
        const chunk = pending.slice(offset, offset + 500);
        const payload = chunk.map(({ warehouseId, ref }) => ({ warehouseId, ...ref }));
        const result = await db.query<SourceData>(`SELECT artifact.warehouse_id, source.artifact_id, source.source_index,
            source.row_hash, source.source_hash, source.encoded_json
          FROM jsonb_to_recordset($1::jsonb) AS ref("warehouseId" text, "artifactId" text, "sourceIndex" integer)
          JOIN warehouse_outbound_source_artifacts artifact ON artifact.id = ref."artifactId" AND artifact.warehouse_id = ref."warehouseId"
          JOIN warehouse_outbound_source_rows source ON source.artifact_id = artifact.id AND source.source_index = ref."sourceIndex"`, [JSON.stringify(payload)]);
        const loaded = new Map<string, SourceData>();
        for (const row of result.rows) {
            const key = keyFor(String(row.warehouse_id), String(row.artifact_id), Number(row.source_index));
            if (loaded.has(key)) return invalidSource();
            loaded.set(key, row);
        }
        for (const { warehouseId, ref } of chunk) {
            const key = keyFor(warehouseId, ref.artifactId, ref.sourceIndex), stored = loaded.get(key);
            const artifact = cache.artifacts.get(ref.artifactId);
            if (!stored || !artifact || stored.row_hash !== ref.rowHash || stored.source_hash !== ref.sourceHash) return invalidSource();
            cache.rows.set(key, decodeSourceRow(stored.encoded_json, artifact.dictionary, ref));
            cache.hashes.set(key, [ref.rowHash, ref.sourceHash]);
        }
    }
    // Different references can share a key in one chunk. Validate every caller's
    // expected digest after deduplication, not only the last request for that key.
    for (const { warehouseId, ref } of requests) {
        const hashes = cache.hashes.get(keyFor(warehouseId, ref.artifactId, ref.sourceIndex));
        if (!hashes || hashes[0] !== ref.rowHash || hashes[1] !== ref.sourceHash) return invalidSource();
    }
}
export async function readOutboundSourceRows(
    db: StagingDatabase, warehouseId: string, storedRows: unknown[], cache = createOutboundSourceReadCache()
): Promise<SourceData[]> {
    if (!warehouseId) return invalidSource();
    const rows = storedRows.map(sourceJson);
    const refs = rows.filter(row => Object.hasOwn(row, 'sourceStorage')).map(row => {
        if (Object.keys(row).length !== 1) return invalidSource();
        return parseSourceReference(row.sourceStorage);
    });
    await loadReferences(db, refs.map(ref => ({ warehouseId, ref })), cache);
    return rows.map(row => {
        if (!Object.hasOwn(row, 'sourceStorage')) return row; // Existing inline representation is never rewritten.
        const ref = parseSourceReference(row.sourceStorage);
        const loaded = cache.rows.get(keyFor(warehouseId, ref.artifactId, ref.sourceIndex));
        if (!loaded) return invalidSource();
        return structuredClone(loaded);
    });
}
export function validateSourceRowReference(row: SourceData, reference: unknown): SourceReference {
    const ref = parseSourceReference(reference);
    if (row.sourceIndex !== ref.sourceIndex || outboundSourceHash(row.sourceValues) !== ref.sourceHash
        || sourceDigest('source-row', row) !== ref.rowHash) return invalidSource();
    return ref;
}
export function referenceOutboundLineData(data: SourceData, reference: SourceReference): SourceData {
    const ref = parseSourceReference(reference);
    if (Object.hasOwn(data, 'sourceIndex') && data.sourceIndex !== ref.sourceIndex) return invalidSource();
    if (Object.hasOwn(data, 'sourceReference')) {
        if (canonicalSource(parseSourceReference(data.sourceReference)) !== canonicalSource(ref)) return invalidSource();
    }
    if (Object.hasOwn(data, 'sourceHash') && data.sourceHash !== ref.sourceHash) return invalidSource();
    if (outboundSourceHash(data.sourceValues) !== ref.sourceHash) return invalidSource();
    const hot: SourceData = { ...data, sourceReference: ref, sourceHash: ref.sourceHash };
    delete hot.sourceValues;
    return hot;
}
export async function hydrateOutboundLineSources(
    db: StagingDatabase, rows: Array<{ warehouse_id: string; data_json: unknown }>, cache = createOutboundSourceReadCache()
): Promise<void> {
    const parsed = rows.map(row => ({ row, data: sourceJson(row.data_json) }));
    const pending = parsed.filter(({ data }) => Object.hasOwn(data, 'sourceReference')).map(item => {
        const ref = parseSourceReference(item.data.sourceReference);
        if (!item.row.warehouse_id || item.data.sourceHash !== ref.sourceHash) return invalidSource();
        return { ...item, ref };
    });
    await loadReferences(db, pending.map(({ row, ref }) => ({ warehouseId: row.warehouse_id, ref })), cache);
    // Validate the entire request before changing caller-visible rows.
    const updates = pending.map(({ row, data, ref }) => {
        const source = cache.rows.get(keyFor(row.warehouse_id, ref.artifactId, ref.sourceIndex));
        if (!source || (Object.hasOwn(data, 'sourceValues') && outboundSourceHash(data.sourceValues) !== ref.sourceHash)) return invalidSource();
        const hot = { ...data };
        if (Object.hasOwn(source, 'sourceValues')) {
            const cells = sourceObject(source.sourceValues);
            const artifact = cache.artifacts.get(ref.artifactId)!;
            const columns = artifact.businessColumns.filter(column => Object.hasOwn(cells, column));
            // Format 0 keeps a self-contained payload and need not list its keys
            // in the dictionary. Never drop those columns or invent missing cells.
            const ordered = columns.length === Object.keys(cells).length ? columns : businessColumnOrder(Object.keys(cells));
            hot.sourceValues = Object.fromEntries(ordered.map(column => [column, cells[column]]));
        }
        else delete hot.sourceValues;
        return { row, data: hot };
    });
    for (const { row, data } of parsed) row.data_json = data;
    for (const { row, data } of updates) row.data_json = data;
}
