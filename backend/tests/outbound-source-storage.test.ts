import { describe, expect, it } from 'vitest';
import type { StagingDatabase } from '../src/db/connection.js';
import {
    createOutboundSourceReadCache, hydrateOutboundLineSources, outboundSourceHash,
    readOutboundSourceRows, referenceOutboundLineData, saveOutboundSourceRows, validateSourceRowReference, type SourceReference
} from '../src/workflows/outboundSourceStorage.js';
import {
    canonicalSource, decodeSourceRow, encodeSourceRow, parseSourceReference, sourceDigest, validateDictionary,
    type SourceData, type SourceDictionary
} from '../src/workflows/outboundSourceStorageCodec.js';

const context = { parserVersion: 'parser-1', schemaVersion: 'schema-1' };
const sample = [
    { sourceIndex: 1, rowNo: 7, quantity: 1, sourceValues: { '原订单': '0007', '数量': 1, '空': '', 'null': null, '零': 0, '布尔': false } },
    { sourceIndex: 3, rowNo: 7, quantity: 2, sourceValues: { '原订单': '0008', '数量': 2 } },
    { sourceIndex: 4, rowNo: 8, quantity: 3 },
    { sourceIndex: 5, rowNo: 8, quantity: 3, sourceValues: {} }
];
// A strict in-memory query adapter exercises the storage boundary without PG/globalSetup.
function fixture() {
    const artifacts = new Map<string, SourceData>();
    const rows = new Map<string, SourceData>();
    const calls: string[] = [];
    const database = { isTransaction: true };
    const query = async (sql: string, values: unknown[] = []) => {
        calls.push(sql);
        if (sql.startsWith('INSERT INTO warehouse_outbound_source_artifacts')) {
            const [id, warehouse, rawContext, dictionary, dictionaryHash, count, manifestHash] = values;
            const existed = artifacts.has(String(id));
            if (!artifacts.has(String(id))) artifacts.set(String(id), {
                id, warehouse_id: warehouse, version: 1, context_json: rawContext,
                dictionary_json: dictionary, dictionary_hash: dictionaryHash, manifest_hash: manifestHash, row_count: count
            });
            return { rows: existed ? [] : [{ id }] };
        }
        if (sql.startsWith('INSERT INTO warehouse_outbound_source_rows')) {
            for (const row of JSON.parse(String(values[1]))) {
                const key = `${values[0]}:${row.sourceIndex}`;
                if (!rows.has(key)) rows.set(key, { artifact_id: values[0], source_index: row.sourceIndex,
                    row_hash: row.rowHash, source_hash: row.sourceHash, encoded_json: row.encoded,
                    semantic_comparison_hash: canonicalSource(row.semantic) });
            }
            return { rows: [] };
        }
        if (sql.includes('FROM warehouse_outbound_source_artifacts WHERE')) {
            const ids = Array.isArray(values[0]) ? values[0] : [values[0]];
            return { rows: ids.flatMap(id => artifacts.has(String(id)) ? [structuredClone(artifacts.get(String(id)))] : []) };
        }
        if (sql.startsWith('SELECT COUNT(*)::integer AS invalid_count')) {
            const expected = JSON.parse(String(values[1]));
            return { rows: [{ invalid_count: expected.filter((row: SourceData) => rows.get(`${values[0]}:${row.sourceIndex}`)?.semantic_comparison_hash !== canonicalSource(row.semantic)).length }] };
        }
        if (sql.includes('SELECT artifact.warehouse_id')) {
            return { rows: JSON.parse(String(values[0])).flatMap((ref: SourceReference & { warehouseId: string }) => {
                const artifact = artifacts.get(ref.artifactId), row = rows.get(`${ref.artifactId}:${ref.sourceIndex}`);
                return artifact?.warehouse_id === ref.warehouseId && row ? [{ ...structuredClone(row), warehouse_id: ref.warehouseId }] : [];
            }) };
        }
        throw new Error(`Unexpected query: ${sql}`);
    };
    return { db: { query, database } as unknown as StagingDatabase, artifacts, rows, calls, database };
}
const descriptor = (ref: SourceReference) => ({ sourceStorage: ref });
const line = (ref: SourceReference, sourceValues: unknown, warehouse = 'warehouse-a') => ({ warehouse_id: warehouse,
    data_json: referenceOutboundLineData({ other: 'preserved', ...(sourceValues === undefined ? {} : { sourceValues }) }, ref) });

describe('outbound source version storage', () => {
    it('preserves existing JSONB business column order instead of dictionary order for export', async () => {
        const { db } = fixture();
        const cells = Object.fromEntries(['bbb', '😀', 'é', '中', 'aa', 'z', '10', '2'].map(key => [key, `value-${key}`]));
        const [ref] = await saveOutboundSourceRows(db, 'warehouse-a', [{ sourceIndex: 1, sourceValues: cells }], context);
        const row = line(ref, cells);
        await hydrateOutboundLineSources(db, [row]);
        expect(Object.keys(row.data_json.sourceValues as SourceData)).toEqual(['2', '10', 'z', 'aa', 'é', 'bbb', '中', '😀']);
        expect(row.data_json.sourceValues).toEqual(cells);
    });
    it('retains all format-0 raw columns even when its dictionary is empty', async () => {
        const { db, artifacts, rows } = fixture();
        const source = { sourceIndex: 1, sourceValues: { longer: 'unchanged', z: false, 中: null } };
        const [ref] = await saveOutboundSourceRows(db, 'warehouse-a', [source], context);
        const dictionary = { encodingVersion: 0, columns: [] };
        Object.assign(artifacts.get(ref.artifactId)!, {
            dictionary_json: JSON.stringify(dictionary), dictionary_hash: sourceDigest('source-dictionary', dictionary)
        });
        rows.get(`${ref.artifactId}:1`)!.encoded_json = { payload: source };
        const row = line(ref, source.sourceValues);
        await hydrateOutboundLineSources(db, [row]);
        expect(Object.keys(row.data_json.sourceValues as SourceData)).toEqual(['z', '中', 'longer']);
        expect(row.data_json.sourceValues).toEqual(source.sourceValues);
    });
    it('saves typed sparse/dense rows and restores mixed legacy/new representations without inventing cells', async () => {
        const { db, artifacts, rows } = fixture();
        const refs = await saveOutboundSourceRows(db, 'warehouse-a', sample, context);
        expect(refs).toHaveLength(4);
        expect(artifacts.size).toBe(1);
        expect(rows.size).toBe(4);
        expect(await readOutboundSourceRows(db, 'warehouse-a', refs.map(descriptor))).toEqual(sample);
        const legacy = { sourceIndex: 6, quantity: 9 };
        expect(await readOutboundSourceRows(db, 'warehouse-a', [legacy, JSON.stringify(descriptor(refs[1]))])).toEqual([legacy, sample[1]]);
        expect(refs[2].sourceHash).not.toEqual(refs[3].sourceHash);
    });
    it('is idempotent; changed raw content, parser, schema, warehouse or metadata creates distinct immutable identities', async () => {
        const { db, artifacts } = fixture();
        const refs = await saveOutboundSourceRows(db, 'warehouse-a', sample, context);
        expect(await saveOutboundSourceRows(db, 'warehouse-a', sample, context)).toEqual(refs);
        expect(artifacts.size).toBe(1);
        for (const [warehouse, data, config] of [
            ['warehouse-b', sample, context], ['warehouse-a', sample, { ...context, parserVersion: '2' }],
            ['warehouse-a', sample, { ...context, schemaVersion: '2' }],
            ['warehouse-a', [{ ...sample[0], quantity: 3 }], context],
            ['warehouse-a', [{ ...sample[0], sourceValues: { different: 0 } }], context]
        ] as const) {
            expect((await saveOutboundSourceRows(db, warehouse, [...data], config))[0].artifactId).not.toBe(refs[0].artifactId);
        }
    });
    it('retains an existing reference with writer disabled only for exactly matching decoded semantics', async () => {
        const { db } = fixture(), [ref] = await saveOutboundSourceRows(db, 'warehouse-a', sample, context);
        expect(validateSourceRowReference(sample[0], ref)).toEqual(ref);
        for (const change of [{ sourceIndex: 2 }, { quantity: 9 }, { sourceValues: { changed: true } }]) {
            expect(() => validateSourceRowReference({ ...sample[0], ...change }, ref)).toThrow();
        }
        expect(() => validateSourceRowReference(sample[0], { ...ref, version: 2 })).toThrow();
    });
    it('requires a transaction and strict context/source identities before any write', async () => {
        const f = fixture();
        f.database.isTransaction = false;
        await expect(saveOutboundSourceRows(f.db, 'warehouse-a', sample, context)).rejects.toThrow();
        expect(f.calls).toHaveLength(0);
        f.database.isTransaction = true;
        for (const rows of [[sample[0], sample[0]], [{ sourceIndex: 0 }], [{ sourceIndex: 2147483648 }], [{ sourceIndex: 1, value: NaN }], [{ sourceIndex: 1, value: undefined }]]) {
            await expect(saveOutboundSourceRows(f.db, 'warehouse-a', rows, context)).rejects.toThrow();
        }
        await expect(saveOutboundSourceRows(f.db, 'warehouse-a', sample, {})).rejects.toThrow();
        await expect(saveOutboundSourceRows(f.db, 'warehouse-a', sample, { ...context, warehouseId: 'warehouse-b' })).rejects.toThrow();
        expect(f.calls).toHaveLength(0);
    });
    it('validates every reference even when one request mixes correct and wrong warehouses and inline cells', async () => {
        const { db } = fixture();
        const refs = await saveOutboundSourceRows(db, 'warehouse-a', sample, context);
        for (const order of [false, true]) {
            const good = line(refs[0], sample[0].sourceValues), wrong = line(refs[0], sample[0].sourceValues, 'warehouse-b');
            const input = order ? [wrong, good] : [good, wrong];
            const before = structuredClone(input);
            await expect(hydrateOutboundLineSources(db, input)).rejects.toThrow();
            expect(input).toEqual(before);
        }
        const withCells = line(refs[0], sample[0].sourceValues, 'warehouse-b');
        withCells.data_json.sourceValues = sample[0].sourceValues;
        await expect(hydrateOutboundLineSources(db, [withCells])).rejects.toThrow();
    });
    it('rejects differing expected hashes for the same source key even within one deduplicated chunk', async () => {
        const { db } = fixture(), [ref] = await saveOutboundSourceRows(db, 'warehouse-a', sample, context);
        const bad = { ...ref, sourceHash: '0'.repeat(64) };
        for (const refs of [[bad, ref], [ref, bad]]) {
            await expect(readOutboundSourceRows(db, 'warehouse-a', refs.map(descriptor))).rejects.toThrow();
        }
    });
    it('batches unique sources, shares only immutable request data, and returns objects with metadata', async () => {
        const { db, calls } = fixture();
        const refs = await saveOutboundSourceRows(db, 'warehouse-a', sample, context);
        calls.length = 0;
        const cache = createOutboundSourceReadCache();
        const lines = Array.from({ length: 501 }, () => line(refs[0], sample[0].sourceValues));
        await hydrateOutboundLineSources(db, lines, cache);
        expect(calls).toHaveLength(2);
        expect(lines[0].data_json).toMatchObject({ other: 'preserved', sourceValues: sample[0].sourceValues });
        lines[0].data_json.sourceValues = { altered: true };
        const next = line(refs[0], sample[0].sourceValues);
        await hydrateOutboundLineSources(db, [next], cache);
        expect(next.data_json.sourceValues).toEqual(sample[0].sourceValues);
        expect(calls).toHaveLength(2);
        await expect(hydrateOutboundLineSources(db, [line(refs[0], sample[0].sourceValues, 'warehouse-b')], cache)).rejects.toThrow();
        await expect(hydrateOutboundLineSources(fixture().db, [], cache)).rejects.toThrow();
    });
    it('fails closed for missing rows, corrupt manifests/dictionaries/payloads and modified references', async () => {
        for (const corrupt of [
            (f: ReturnType<typeof fixture>, r: SourceReference) => f.rows.delete(`${r.artifactId}:${r.sourceIndex}`),
            (f: ReturnType<typeof fixture>, r: SourceReference) => { f.artifacts.get(r.artifactId)!.dictionary_hash = '0'.repeat(64); },
            (f: ReturnType<typeof fixture>, r: SourceReference) => { f.artifacts.get(r.artifactId)!.manifest_hash = '0'.repeat(64); },
            (f: ReturnType<typeof fixture>, r: SourceReference) => { f.rows.get(`${r.artifactId}:${r.sourceIndex}`)!.encoded_json = { metadata: {}, hasSourceValues: true, cells: [] }; }
        ]) {
            const f = fixture(), refs = await saveOutboundSourceRows(f.db, 'warehouse-a', sample, context);
            corrupt(f, refs[0]);
            await expect(readOutboundSourceRows(f.db, 'warehouse-a', refs.map(descriptor))).rejects.toThrow();
            await expect(saveOutboundSourceRows(f.db, 'warehouse-a', sample, context)).rejects.toThrow();
        }
        const f = fixture(), [ref] = await saveOutboundSourceRows(f.db, 'warehouse-a', sample, context);
        for (const wrong of [{ ...ref, version: 2 }, { ...ref, sourceHash: '0'.repeat(64) }, { ...ref, sourceIndex: 0 }, { ...ref, extra: 1 }]) {
            await expect(readOutboundSourceRows(f.db, 'warehouse-a', [descriptor(wrong as SourceReference)])).rejects.toThrow();
        }
        await expect(readOutboundSourceRows(f.db, 'warehouse-a', [{ ...descriptor(ref), quantity: 999 }])).rejects.toThrow();
        const wrongHash = line(ref, sample[0].sourceValues);
        wrongHash.data_json.sourceHash = '0'.repeat(64);
        await expect(hydrateOutboundLineSources(f.db, [wrongHash])).rejects.toThrow();
        expect(() => referenceOutboundLineData({ sourceValues: { changed: 1 } }, ref)).toThrow();
    });
});

describe('versioned deterministic source codec', () => {
    it.each([0, 1, 2] as const)('round trips format %i with typed scalar/missing values and complete semantic hashes', format => {
        const rows = [...sample, { sourceIndex: 9, sourceValues: Object.fromEntries([['__proto__', false], ['constructor', 0], ['', null]]) }];
        const dictionary: SourceDictionary = { encodingVersion: format, columns: [...new Set(rows.flatMap(row => Object.keys(row.sourceValues ?? {})))].sort() };
        expect(validateDictionary(dictionary, sourceDigest('source-dictionary', dictionary))).toEqual(dictionary);
        for (const row of rows) {
            const ref: SourceReference = { version: 1, artifactId: 'a'.repeat(64), sourceIndex: row.sourceIndex,
                sourceHash: outboundSourceHash(row.sourceValues), rowHash: sourceDigest('source-row', row) };
            expect(decodeSourceRow(encodeSourceRow(row, dictionary), dictionary, ref)).toEqual(row);
        }
        expect({}.constructor).toBe(Object);
    });
    it('uses fixed UTF16 order and rejects non JSON/scalar cells without collapsing null/missing/false/zero', () => {
        expect(canonicalSource({ 'ä': 2, z: 1, a: 3 })).toBe('{"a":3,"z":1,"ä":2}');
        expect(outboundSourceHash({ b: 1, a: 'x' })).toBe(outboundSourceHash({ a: 'x', b: 1 }));
        expect(new Set([undefined, {}, { value: null }, { value: 0 }, { value: false }, { value: '' }].map(outboundSourceHash)).size).toBe(6);
        for (const bad of [{ value: [] }, { value: {} }, { value: NaN }, { value: undefined }, null]) expect(() => outboundSourceHash(bad)).toThrow();
        expect(() => canonicalSource(new Date())).toThrow();
        expect(() => canonicalSource(Array(1))).toThrow();
        expect(() => parseSourceReference({ version: 1 })).toThrow();
    });
    it('rejects duplicate/missing dictionary cells, unknown encodings and invalid flags', () => {
        const row = sample[0], dictionary: SourceDictionary = { encodingVersion: 2, columns: Object.keys(row.sourceValues ?? {}).sort() };
        const ref: SourceReference = { version: 1, artifactId: 'a'.repeat(64), sourceIndex: row.sourceIndex,
            sourceHash: outboundSourceHash(row.sourceValues), rowHash: sourceDigest('source-row', row) };
        const encoded = encodeSourceRow(row, dictionary);
        for (const change of [{ present: [0] }, { present: [0, 0, 0, 0, 0, 0] }, { hasSourceValues: 'true' }, { metadata: { sourceValues: {} } }]) {
            expect(() => decodeSourceRow({ ...encoded, ...change }, dictionary, ref)).toThrow();
        }
        expect(() => validateDictionary({ ...dictionary, encodingVersion: 3 }, '0'.repeat(64))).toThrow();
    });
});
