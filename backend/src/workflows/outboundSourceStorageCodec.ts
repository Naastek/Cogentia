import { createHash } from 'node:crypto';
import { WorkflowError } from './trialWorkflows.js';

export type SourceData = Record<string, unknown>;
export interface SourceReference {
    version: 1;
    artifactId: string;
    sourceIndex: number;
    sourceHash: string;
    rowHash: string;
}
export interface SourceDictionary {
    encodingVersion: 0 | 1 | 2;
    columns: string[];
}
export function invalidSource(): never {
    throw new WorkflowError(409, 'OUTBOUND_SOURCE_REFERENCE_INVALID', '来源引用不存在、版本不支持或内容摘要不一致。');
}
export function sourceObject(value: unknown): SourceData {
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return invalidSource();
    return value as SourceData;
}
export function sourceJson(value: unknown): SourceData {
    try { return sourceObject(typeof value === 'string' ? JSON.parse(value) : value); }
    catch { return invalidSource(); }
}
export function canonicalSource(value: unknown): string {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
    if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
    if (Array.isArray(value)) {
        // Array holes are not JSON values; never silently turn them into null.
        if (Object.keys(value).length !== value.length || Object.keys(value).some((key, index) => key !== String(index))) return invalidSource();
        return `[${value.map(canonicalSource).join(',')}]`;
    }
    const object = sourceObject(value);
    if (Object.getOwnPropertySymbols(object).length) return invalidSource();
    return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonicalSource(object[key])}`).join(',')}}`;
}
export function sourceDigest(domain: string, value: unknown): string {
    return createHash('sha256').update(`cogentia-${domain}-v1\n`).update(canonicalSource(value)).digest('hex');
}
export function validSourceIndex(value: unknown): value is number {
    return Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= 2_147_483_647;
}
export function validSourceHash(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
export function outboundSourceHash(value: unknown): string {
    if (value === undefined) return sourceDigest('source-values-missing', null);
    const source = sourceObject(value);
    for (const cell of Object.values(source)) {
        if (cell !== null && typeof cell !== 'string' && typeof cell !== 'boolean'
            && !(typeof cell === 'number' && Number.isFinite(cell))) return invalidSource();
    }
    return sourceDigest('source-values', source);
}
export function parseSourceReference(value: unknown): SourceReference {
    const ref = sourceObject(value);
    if (ref.version !== 1 || !validSourceHash(ref.artifactId) || !validSourceIndex(ref.sourceIndex)
        || !validSourceHash(ref.sourceHash) || !validSourceHash(ref.rowHash)
        || Object.keys(ref).sort().join(',') !== 'artifactId,rowHash,sourceHash,sourceIndex,version') return invalidSource();
    return ref as unknown as SourceReference;
}
export function validateDictionary(value: unknown, expectedHash: string): SourceDictionary {
    const dictionary = sourceJson(value);
    if (![0, 1, 2].includes(Number(dictionary.encodingVersion))
        || typeof dictionary.encodingVersion !== 'number'
        || !Array.isArray(dictionary.columns) || dictionary.columns.some(column => typeof column !== 'string')
        || new Set(dictionary.columns).size !== dictionary.columns.length
        || canonicalSource(dictionary.columns) !== canonicalSource([...dictionary.columns].sort())
        || Object.keys(dictionary).sort().join(',') !== 'columns,encodingVersion'
        || sourceDigest('source-dictionary', dictionary) !== expectedHash) return invalidSource();
    return dictionary as unknown as SourceDictionary;
}
export function encodeSourceRow(row: SourceData, dictionary: SourceDictionary): SourceData {
    if (![0, 1, 2].includes(dictionary.encodingVersion)) return invalidSource();
    if (!validSourceIndex(row.sourceIndex)) return invalidSource();
    canonicalSource(row);
    outboundSourceHash(row.sourceValues);
    if (dictionary.encodingVersion === 0) return { payload: row };
    const { sourceValues, ...metadata } = row;
    const source = sourceValues === undefined ? {} : sourceObject(sourceValues);
    const indices = dictionary.columns.flatMap((column, index) => Object.hasOwn(source, column) ? [index] : []);
    if (indices.length !== Object.keys(source).length) return invalidSource();
    return dictionary.encodingVersion === 1
        ? { metadata, hasSourceValues: Object.hasOwn(row, 'sourceValues'), cells: indices.map(index => [index, source[dictionary.columns[index]]]) }
        : { metadata, hasSourceValues: Object.hasOwn(row, 'sourceValues'), cells: indices.map(index => source[dictionary.columns[index]]),
            ...(indices.length === dictionary.columns.length ? {} : { present: indices }) };
}
export function decodeSourceRow(value: unknown, dictionary: SourceDictionary, ref: SourceReference): SourceData {
    if (![0, 1, 2].includes(dictionary.encodingVersion)) return invalidSource();
    const encoded = sourceJson(value);
    let row: SourceData;
    if (dictionary.encodingVersion === 0) {
        if (Object.keys(encoded).join(',') !== 'payload') return invalidSource();
        row = sourceObject(encoded.payload);
    } else {
        const metadata = sourceObject(encoded.metadata);
        if (Object.hasOwn(metadata, 'sourceValues') || typeof encoded.hasSourceValues !== 'boolean'
            || !Array.isArray(encoded.cells)
            || Object.keys(encoded).some(key => !['metadata', 'hasSourceValues', 'cells', 'present'].includes(key))) return invalidSource();
        if (dictionary.encodingVersion === 1 && Object.hasOwn(encoded, 'present')) return invalidSource();
        const presence = Object.hasOwn(encoded, 'present') ? encoded.present : dictionary.columns.map((_, i) => i);
        if (dictionary.encodingVersion === 2 && (!Array.isArray(presence) || presence.length !== encoded.cells.length)) return invalidSource();
        const pairs: unknown[] = dictionary.encodingVersion === 1 ? encoded.cells
            : encoded.cells.map((cell, index) => [(presence as unknown[])[index], cell]);
        const seen = new Set<number>();
        const entries = pairs.map(pair => {
            if (!Array.isArray(pair) || pair.length !== 2 || !Number.isSafeInteger(pair[0])
                || pair[0] < 0 || pair[0] >= dictionary.columns.length || seen.has(pair[0])) return invalidSource();
            seen.add(pair[0]);
            return [dictionary.columns[pair[0]], pair[1]];
        });
        if (!encoded.hasSourceValues && entries.length) return invalidSource();
        row = { ...metadata, ...(encoded.hasSourceValues ? { sourceValues: Object.fromEntries(entries) } : {}) };
    }
    if (row.sourceIndex !== ref.sourceIndex || outboundSourceHash(row.sourceValues) !== ref.sourceHash
        || sourceDigest('source-row', row) !== ref.rowHash) return invalidSource();
    return row;
}
