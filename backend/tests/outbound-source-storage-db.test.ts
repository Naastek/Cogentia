import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import {
    createOutboundSourceReadCache, hydrateOutboundLineSources, readOutboundSourceRows,
    referenceOutboundLineData, saveOutboundSourceRows
} from '../src/workflows/outboundSourceStorage.js';
import type { SourceData, SourceReference } from '../src/workflows/outboundSourceStorageCodec.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const warehouseId = 'WH-SOURCE-STORAGE';
const otherWarehouseId = 'WH-SOURCE-OTHER';
const context = { parserVersion: 'outbound-source-v1', schemaVersion: 'outbound-source-v1', templateType: 'synthetic' };
const sources: SourceData[] = [
    { sourceIndex: 1, rowNo: 17, quantity: 2, sourceValues: { 备注: 'source-one', 空白: '', 零: 0, 布尔: false, 空值: null } },
    { sourceIndex: 2, rowNo: 17, quantity: 3, sourceValues: { 备注: 'source-two', 稀疏列: 'only-second' } }
];
const invalidReference = { code: 'OUTBOUND_SOURCE_REFERENCE_INVALID' };

describe('outbound source storage on migrated PostgreSQL', () => {
    const databases: StagingDatabase[] = [];
    afterEach(async () => {
        await Promise.all(databases.splice(0).map(db => db.close()));
    });
    async function databaseForTest() {
        const app = await createApp({ databaseUrl: await testDatabaseUrl(`outbound-source-storage-${randomUUID()}`) });
        const db = app.locals.stagingDatabase as StagingDatabase;
        databases.push(db);
        for (const id of [warehouseId, otherWarehouseId]) {
            await db.query('INSERT INTO warehouses (id, name, status, data_json) VALUES ($1, $1, $2, $3)', [id, '启用', '{}']);
        }
        return db;
    }
    async function save(db: StagingDatabase, rows: SourceData[] = sources, metadata: SourceData = context) {
        return db.transaction(() => saveOutboundSourceRows(db, warehouseId, rows, metadata));
    }
    async function insertBatch(db: StagingDatabase, id: string, warehouse = warehouseId) {
        await db.query(`INSERT INTO warehouse_outbound_import_batches
          (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
          VALUES ($1, $2, 'synthetic-source.xlsx', 'runjia_chuzhou', 'previewed', 2, '{}', '{}')`, [id, warehouse]);
    }
    async function insertLine(db: StagingDatabase, id: string, ref: SourceReference, warehouse = warehouseId) {
        const data = { sourceReference: ref, sourceHash: ref.sourceHash };
        await db.query(`INSERT INTO warehouse_outbound_lines
          (id, batch_id, warehouse_id, quantity, outbound_date, status, data_json)
          VALUES ($1, 'SOURCE-BATCH', $2, 2, '2026-06-02', 'active', $3)`, [id, warehouse, JSON.stringify(data)]);
    }
    async function counts(db: StagingDatabase) {
        return (await db.query(`SELECT
          (SELECT COUNT(*)::integer FROM warehouse_outbound_source_artifacts) AS artifacts,
          (SELECT COUNT(*)::integer FROM warehouse_outbound_source_rows) AS rows`)).rows[0];
    }

    it('repeats additive migrations without rewriting inline history or immutable versions', async () => {
        const db = await databaseForTest();
        await insertBatch(db, 'LEGACY-BATCH');
        const legacyText = JSON.stringify({ ...sources[0], legacyMarker: 'preserve-this-representation' });
        await db.query('INSERT INTO warehouse_outbound_import_rows (batch_id, row_no, source_json) VALUES ($1, 1, $2)', ['LEGACY-BATCH', legacyText]);
        const indexedSources = [...sources, { sourceIndex: 10, rowNo: 17, sourceValues: { 备注: 'index-ten' } }];
        const refs = await save(db, indexedSources);
        expect(await readOutboundSourceRows(db, warehouseId, refs.map(sourceStorage => ({ sourceStorage })))).toEqual(indexedSources);
        const beforeArtifacts = (await db.query('SELECT * FROM warehouse_outbound_source_artifacts ORDER BY id')).rows;
        const beforeRows = (await db.query('SELECT * FROM warehouse_outbound_source_rows ORDER BY artifact_id, source_index')).rows;
        await runMigrations(db);
        await runMigrations(db);
        expect((await db.query('SELECT * FROM warehouse_outbound_source_artifacts ORDER BY id')).rows).toEqual(beforeArtifacts);
        expect((await db.query('SELECT * FROM warehouse_outbound_source_rows ORDER BY artifact_id, source_index')).rows).toEqual(beforeRows);
        const legacy = (await db.query('SELECT source_json, source_artifact_id, source_artifact_index FROM warehouse_outbound_import_rows WHERE batch_id = $1', ['LEGACY-BATCH'])).rows[0];
        expect(legacy).toEqual({ source_json: legacyText, source_artifact_id: null, source_artifact_index: null });
        expect(await readOutboundSourceRows(db, warehouseId, [legacy.source_json, { sourceStorage: refs[1] }]))
            .toEqual([JSON.parse(legacyText), sources[1]]);
    });

    it('preserves JSONB semantic equality for scaled numeric values without collapsing strings, absence or array order', async () => {
        const db = await databaseForTest();
        const compare = async (left: string, right: string) => (await db.query<{ same: boolean }>(`SELECT
          cogentia_source_semantic_json($1::jsonb) = cogentia_source_semantic_json($2::jsonb) AS same`, [left, right])).rows[0]!.same;
        expect(await compare('{"one":1.00,"nested":{"values":[1.0,2.00,-0.0],"zero":-0}}',
            '{"nested":{"zero":0,"values":[1,2,0]},"one":1}')).toBe(true);
        // Compare the actual serialized hash input too: JSONB equality alone would hide the old scale bug.
        const normalized = await db.query<{ same_hash_input: boolean }>(`SELECT
          cogentia_source_semantic_json($1::jsonb)::text = cogentia_source_semantic_json($2::jsonb)::text AS same_hash_input`,
        ['{"array":[1.0,{"value":1.00},-0.0],"empty":[]}', '{"empty":[],"array":[1,{"value":1},0]}']);
        expect(normalized.rows[0]!.same_hash_input).toBe(true);
        for (const [left, right] of [['{"v":"1"}', '{"v":1}'], ['{"v":null}', '{}'], ['[1,2]', '[2,1]'], ['{"v":1.01}', '{"v":1}']]) {
            expect(await compare(left!, right!)).toBe(false);
        }
    });

    it('hydrates dense and sparse business source columns in the actual PostgreSQL JSONB key order', async () => {
        const db = await databaseForTest();
        const columns = ['很长的中文字段', '😀', 'é', '汉', 'abc', 'a', '10', '2', '01', '𝄞', 'e\u0301', '🙂🙂', '0'];
        const input = [columns, columns.filter((_, index) => index % 2 === 0).reverse(), ['汉', 'é', '2', '😀', 'a']]
            .map((keys, index) => ({ sourceIndex: index + 1, rowNo: 17,
                sourceValues: Object.fromEntries(keys.map((key, position) => [key, position === 0 ? null : `${index}-${key}`])) }));
        const refs = await save(db, input);
        const expected: SourceData[] = [];
        for (const source of input) {
            // This is the old business data_json read boundary, not a locally reimplemented comparator.
            const result = await db.query<{ data_json: string }>('SELECT $1::jsonb AS data_json', [JSON.stringify(source)]);
            expected.push(JSON.parse(result.rows[0]!.data_json) as SourceData);
        }
        const lines: Array<{ warehouse_id: string; data_json: unknown }> = input.map((source, index) => ({
            warehouse_id: warehouseId, data_json: JSON.stringify(referenceOutboundLineData(source, refs[index]!))
        }));
        await hydrateOutboundLineSources(db, lines);
        for (const [index, line] of lines.entries()) {
            const hydrated = (line.data_json as SourceData).sourceValues as SourceData;
            const inline = expected[index]!.sourceValues as SourceData;
            expect(Object.keys(hydrated)).toEqual(Object.keys(inline));
            expect(Object.entries(hydrated)).toEqual(Object.entries(inline));
            expect(Object.keys(hydrated)).toHaveLength(Object.keys(input[index]!.sourceValues).length);
        }
        // Ensure the fixture distinguishes PostgreSQL ordering from the previous dictionary-key ordering.
        const oldDictionaryOrder = Object.fromEntries(Object.keys(input[0]!.sourceValues).sort().map(key => [key, null]));
        expect(Object.keys((expected[0]!.sourceValues as SourceData))).not.toEqual(Object.keys(oldDictionaryOrder));
        const hydratedColumnUnion = [...new Set(lines.flatMap(line => Object.keys((line.data_json as SourceData).sourceValues as SourceData)))];
        const inlineColumnUnion = [...new Set(expected.flatMap(row => Object.keys(row.sourceValues as SourceData)))];
        expect(hydratedColumnUnion).toEqual(inlineColumnUnion);
    });

    it('saves immutable versions idempotently and retains prior rows when mapping or raw cells change', async () => {
        const db = await databaseForTest();
        await expect(saveOutboundSourceRows(db, warehouseId, sources, context)).rejects.toMatchObject(invalidReference);
        expect(await counts(db)).toEqual({ artifacts: 0, rows: 0 });
        const [refs, concurrent] = await Promise.all([save(db), save(db)]);
        expect(concurrent).toEqual(refs);
        expect(await save(db)).toEqual(refs);
        expect(await counts(db)).toEqual({ artifacts: 1, rows: 2 });
        expect(JSON.parse(String((await db.query('SELECT dictionary_json FROM warehouse_outbound_source_artifacts WHERE id = $1', [refs[0]!.artifactId])).rows[0].dictionary_json)))
            .toMatchObject({ encodingVersion: 2 });
        const remapped = await save(db, sources, { ...context, mappingSnapshot: { version: 2, quantity: '数量' } });
        expect(remapped[0]!.artifactId).not.toBe(refs[0]!.artifactId);
        expect(remapped[0]!.sourceHash).toBe(refs[0]!.sourceHash);
        const changedSources = [{ ...sources[0], sourceValues: { 备注: 'changed-only-raw' } }, sources[1]!];
        const changed = await save(db, changedSources);
        expect(changed[0]!.artifactId).not.toBe(refs[0]!.artifactId);
        expect(changed[0]!.sourceHash).not.toBe(refs[0]!.sourceHash);
        expect(await readOutboundSourceRows(db, warehouseId, refs.map(sourceStorage => ({ sourceStorage })))).toEqual(sources);
        expect(await readOutboundSourceRows(db, warehouseId, changed.map(sourceStorage => JSON.stringify({ sourceStorage })))).toEqual(changedSources);
        for (const table of ['warehouse_outbound_source_artifacts', 'warehouse_outbound_source_rows']) {
            const column = table.endsWith('artifacts') ? 'context_json' : 'encoded_json';
            await expect(db.query(`UPDATE ${table} SET ${column} = '{}'::jsonb`)).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('OUTBOUND_SOURCE_IMMUTABLE') });
            await expect(db.query(`DELETE FROM ${table}`)).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('OUTBOUND_SOURCE_IMMUTABLE') });
        }
        await expect(db.query(`INSERT INTO warehouse_outbound_source_rows
          (artifact_id, source_index, row_hash, source_hash, encoded_json, semantic_comparison_hash)
          SELECT artifact_id, 99, row_hash, source_hash, encoded_json, semantic_comparison_hash
          FROM warehouse_outbound_source_rows WHERE artifact_id = $1 AND source_index = 1`, [refs[0]!.artifactId]))
            .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('OUTBOUND_SOURCE_IMMUTABLE') });
        expect(await counts(db)).toEqual({ artifacts: 3, rows: 6 });
        expect(await readOutboundSourceRows(db, warehouseId, refs.map(sourceStorage => ({ sourceStorage })))).toEqual(sources);
    });

    it('rejects missing, unsupported, hash-mismatched and mixed-warehouse references without partial hydration', async () => {
        const db = await databaseForTest();
        const refs = await save(db), ref = refs[0]!;
        for (const broken of [
            { ...ref, artifactId: '0'.repeat(64) }, { ...ref, sourceIndex: 3 },
            { ...ref, sourceHash: '0'.repeat(64) }, { ...ref, rowHash: '0'.repeat(64) },
            { ...ref, version: 2 }, { ...ref, sourceIndex: 0 }, { ...ref, extra: true }
        ]) {
            await expect(readOutboundSourceRows(db, warehouseId, [{ sourceStorage: broken }])).rejects.toMatchObject(invalidReference);
        }
        await expect(readOutboundSourceRows(db, otherWarehouseId, [{ sourceStorage: ref }])).rejects.toMatchObject(invalidReference);
        await expect(readOutboundSourceRows(db, warehouseId, [{ sourceStorage: ref, sourceValues: sources[0]!.sourceValues }])).rejects.toMatchObject(invalidReference);
        const good = { warehouse_id: warehouseId, data_json: JSON.stringify(referenceOutboundLineData(sources[0]!, ref)) };
        const wrong = { ...good, warehouse_id: otherWarehouseId };
        for (const input of [[good, wrong], [wrong, good], [good, good, wrong]]) {
            const rows = structuredClone(input), before = structuredClone(rows);
            await expect(hydrateOutboundLineSources(db, rows)).rejects.toMatchObject(invalidReference);
            expect(rows).toEqual(before);
        }
        const duplicate = [{ ...good }, { ...good }];
        const cache = createOutboundSourceReadCache();
        await hydrateOutboundLineSources(db, duplicate, cache);
        expect(duplicate.map(row => (row.data_json as unknown as SourceData).sourceValues)).toEqual([sources[0]!.sourceValues, sources[0]!.sourceValues]);
        const cachedCrossWarehouse = [wrong];
        await expect(hydrateOutboundLineSources(db, cachedCrossWarehouse, cache)).rejects.toMatchObject(invalidReference);
        expect(cachedCrossWarehouse).toEqual([wrong]);
        const manySources = Array.from({ length: 501 }, (_, index) => ({ sourceIndex: index + 1, rowNo: 17, sourceValues: { 备注: `chunk-${index}` } }));
        const manyRefs = await save(db, manySources);
        const chunked = manySources.map((source, index) => ({ warehouse_id: warehouseId, data_json: referenceOutboundLineData(source, manyRefs[index]!) }));
        chunked[500]!.data_json.sourceReference = { ...manyRefs[500]!, rowHash: '0'.repeat(64) };
        const beforeChunks = structuredClone(chunked);
        await expect(hydrateOutboundLineSources(db, chunked)).rejects.toMatchObject(invalidReference);
        expect(chunked).toEqual(beforeChunks);
        const staleInline = [{ warehouse_id: warehouseId, data_json: { sourceReference: ref, sourceHash: ref.sourceHash, sourceValues: { 备注: 'stale' } } }];
        await expect(hydrateOutboundLineSources(db, staleInline)).rejects.toMatchObject(invalidReference);
    });

    it('binds import and business references to real source rows and rejects warehouse, index and hash substitutions', async () => {
        const db = await databaseForTest();
        const [ref] = await save(db);
        await insertBatch(db, 'SOURCE-BATCH');
        await db.query('INSERT INTO warehouse_outbound_import_rows (batch_id, row_no, source_json) VALUES ($1, 1, $2)', ['SOURCE-BATCH', JSON.stringify({ sourceStorage: ref })]);
        await insertLine(db, 'SOURCE-LINE', ref!);
        for (const table of ['warehouse_outbound_import_rows', 'warehouse_outbound_lines']) {
            expect((await db.query(`SELECT source_artifact_id, source_artifact_index FROM ${table}`)).rows)
                .toEqual([{ source_artifact_id: ref!.artifactId, source_artifact_index: ref!.sourceIndex }]);
        }
        expect((await db.query(`SELECT conname, confmatchtype, confdeltype FROM pg_constraint
          WHERE conname IN ('outbound_import_source_fk', 'outbound_line_source_fk') ORDER BY conname`)).rows)
            .toEqual([
                { conname: 'outbound_import_source_fk', confmatchtype: 'f', confdeltype: 'r' },
                { conname: 'outbound_line_source_fk', confmatchtype: 'f', confdeltype: 'r' }
            ]);
        await expect(insertLine(db, 'CROSS-WAREHOUSE', ref!, otherWarehouseId)).rejects.toMatchObject({ code: '23514' });
        await expect(insertLine(db, 'MISSING-SOURCE', { ...ref!, artifactId: '0'.repeat(64) })).rejects.toMatchObject({ code: '23514' });
        await expect(insertLine(db, 'WRONG-HASH', { ...ref!, sourceHash: '0'.repeat(64) })).rejects.toMatchObject({ code: '23514' });
        await expect(db.query('UPDATE warehouse_outbound_import_rows SET row_no = 2 WHERE batch_id = $1', ['SOURCE-BATCH'])).rejects.toMatchObject({ code: '23514' });
        await expect(db.query('UPDATE warehouse_outbound_import_batches SET warehouse_id = $1 WHERE id = $2', [otherWarehouseId, 'SOURCE-BATCH']))
            .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('OUTBOUND_SOURCE_WAREHOUSE_IMMUTABLE') });
        await expect(db.query(`UPDATE warehouse_outbound_lines SET data_json = data_json || '{"sourceValues":{"备注":"duplicate"}}'::jsonb WHERE id = 'SOURCE-LINE'`))
            .rejects.toMatchObject({ code: '23514' });
        expect((await db.query('SELECT id FROM warehouse_outbound_lines')).rows).toEqual([{ id: 'SOURCE-LINE' }]);
    });

    it.each(['reference first', 'warehouse first'] as const)('serializes source references with batch warehouse reassignment (%s)', async order => {
        const db = await databaseForTest();
        const [ref] = await save(db);
        await insertBatch(db, 'SOURCE-BATCH');
        const writeReference = () => db.query('INSERT INTO warehouse_outbound_import_rows (batch_id, row_no, source_json) VALUES ($1, 1, $2)',
            ['SOURCE-BATCH', JSON.stringify({ sourceStorage: ref })]);
        const changeWarehouse = () => db.query('UPDATE warehouse_outbound_import_batches SET warehouse_id = $1 WHERE id = $2', [otherWarehouseId, 'SOURCE-BATCH']);
        let releaseFirst!: () => void;
        const firstRelease = new Promise<void>(resolve => { releaseFirst = resolve; });
        let signalFirst!: () => void;
        const firstReady = new Promise<void>(resolve => { signalFirst = resolve; });
        let firstFailure: unknown;
        const first = db.transaction(async () => {
            await (order === 'reference first' ? writeReference() : changeWarehouse());
            signalFirst();
            await firstRelease;
        }).catch((error: unknown) => { firstFailure = error; signalFirst(); });
        await firstReady;
        if (firstFailure) {
            releaseFirst();
            await first;
            throw firstFailure;
        }
        let signalSecond!: (pid: number) => void;
        const secondReady = new Promise<number>(resolve => { signalSecond = resolve; });
        const second = db.transaction(async () => {
            await db.query("SET LOCAL lock_timeout = '5s'");
            const pid = (await db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
            signalSecond(pid);
            await (order === 'reference first' ? changeWarehouse() : writeReference());
        }).then(() => undefined, (error: unknown) => { signalSecond(0); return error; });
        let secondFailure: unknown;
        try {
            const pid = await secondReady;
            expect(pid).toBeGreaterThan(0);
            let blocked = false;
            // Synchronize on the real PostgreSQL wait graph, not an assumed scheduling delay.
            for (let attempt = 0; attempt < 100; attempt++) {
                blocked = (await db.query<{ blocked: boolean }>('SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked', [pid])).rows[0]!.blocked;
                if (blocked) break;
                await new Promise(resolve => setTimeout(resolve, 20));
            }
            expect(blocked).toBe(true);
        } finally {
            releaseFirst();
            await first;
            secondFailure = await second;
        }
        expect(firstFailure).toBeUndefined();
        expect(secondFailure).toMatchObject({ code: '23514', message: expect.stringContaining(
            order === 'reference first' ? 'OUTBOUND_SOURCE_WAREHOUSE_IMMUTABLE' : 'OUTBOUND_SOURCE_REFERENCE_INVALID') });
        expect((await db.query('SELECT warehouse_id FROM warehouse_outbound_import_batches WHERE id = $1', ['SOURCE-BATCH'])).rows[0]!.warehouse_id)
            .toBe(order === 'reference first' ? warehouseId : otherWarehouseId);
        expect((await db.query('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_import_rows WHERE batch_id = $1', ['SOURCE-BATCH'])).rows[0]!.count)
            .toBe(order === 'reference first' ? 1 : 0);
    });
    it('rolls back saved sources and references together and refuses publication of incomplete artifacts', async () => {
        const db = await databaseForTest();
        await expect(db.transaction(async () => {
            const [ref] = await saveOutboundSourceRows(db, warehouseId, sources, context);
            await insertBatch(db, 'SOURCE-BATCH');
            await insertLine(db, 'ROLLED-BACK-LINE', ref!);
            throw new Error('synthetic confirmation failure');
        })).rejects.toThrow('synthetic confirmation failure');
        expect(await counts(db)).toEqual({ artifacts: 0, rows: 0 });
        expect((await db.query('SELECT id FROM warehouse_outbound_lines')).rows).toEqual([]);
        expect((await db.query('SELECT id FROM warehouse_outbound_import_batches')).rows).toEqual([]);
        const [ref] = await save(db);
        // A malformed isolated fixture tests the deferred publish guard; no existing payload is altered.
        await expect(db.transaction(async () => {
            await db.query(`INSERT INTO warehouse_outbound_source_artifacts
              (id, warehouse_id, version, context_json, dictionary_json, dictionary_hash, manifest_hash, row_count)
              SELECT $1, warehouse_id, version, context_json, dictionary_json, dictionary_hash, manifest_hash, row_count
              FROM warehouse_outbound_source_artifacts WHERE id = $2`, ['f'.repeat(64), ref!.artifactId]);
        })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('OUTBOUND_SOURCE_INCOMPLETE') });
        expect(await counts(db)).toEqual({ artifacts: 1, rows: 2 });
        // The row count is complete here; only the manifest differs, so count-only guards are insufficient.
        await expect(db.transaction(async () => {
            const badArtifact = 'e'.repeat(64);
            await db.query(`INSERT INTO warehouse_outbound_source_artifacts
              (id, warehouse_id, version, context_json, dictionary_json, dictionary_hash, manifest_hash, row_count)
              SELECT $1, warehouse_id, version, context_json, dictionary_json, dictionary_hash, manifest_hash, row_count
              FROM warehouse_outbound_source_artifacts WHERE id = $2`, [badArtifact, ref!.artifactId]);
            await db.query(`INSERT INTO warehouse_outbound_source_rows
              (artifact_id, source_index, row_hash, source_hash, encoded_json, semantic_comparison_hash)
              SELECT $1, source_index, CASE WHEN source_index = 1 THEN $3 ELSE row_hash END,
                source_hash, encoded_json, semantic_comparison_hash
              FROM warehouse_outbound_source_rows WHERE artifact_id = $2`, [badArtifact, ref!.artifactId, '0'.repeat(64)]);
        })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('OUTBOUND_SOURCE_MANIFEST_INVALID') });
        expect(await counts(db)).toEqual({ artifacts: 1, rows: 2 });
        expect(await readOutboundSourceRows(db, warehouseId, [{ sourceStorage: ref }])).toEqual([sources[0]]);
    });
});
