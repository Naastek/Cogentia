// Synthetic prototype only. No production database connection or migration.
import { createHash } from 'node:crypto';
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}
export const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
function jsonOnly(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) { value.forEach(jsonOnly); return; }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    Object.values(value).forEach(jsonOnly); return;
  }
  throw new Error('NON_JSON_SOURCE');
}
export function encodeRows(rows, context, { format = 1 } = {}) {
  if (![1, 2].includes(format)) throw new Error('UNSUPPORTED_ENCODING');
  jsonOnly(rows); jsonOnly(context);
  if (!Array.isArray(rows) || !rows.length || !context.warehouseId || !context.parserVersion || !context.schemaVersion) throw new Error('SOURCE_CONTEXT_REQUIRED');
  const indices = new Set();
  for (const row of rows) {
    if (!Number.isSafeInteger(row.sourceIndex) || row.sourceIndex < 1 || indices.has(row.sourceIndex)) throw new Error('SOURCE_INDEX');
    indices.add(row.sourceIndex);
    if (Object.hasOwn(row, 'sourceValues') && (!row.sourceValues || Array.isArray(row.sourceValues) || typeof row.sourceValues !== 'object')) throw new Error('SOURCE_VALUES');
  }
  const columns = [...new Set(rows.flatMap(row => Object.keys(row.sourceValues ?? {})))].sort();
  const columnIndex = new Map(columns.map((key, index) => [key, index]));
  const dictionary = { encodingVersion: 1, ...clone(context), columns };
  // The caller cannot override the encoding version via context.
  dictionary.encodingVersion = format;
  const encoded = rows.map(row => {
    const { sourceValues, ...metadata } = row;
    if (format === 2) {
      const present = columns.flatMap((key, index) => Object.hasOwn(sourceValues ?? {}, key) ? [index] : []);
      return { metadata, hasSourceValues: Object.hasOwn(row, 'sourceValues'),
        cells: present.map(index => sourceValues[columns[index]]),
        ...(present.length === columns.length ? {} : { present }) };
    }
    return { metadata, hasSourceValues: Object.hasOwn(row, 'sourceValues'),
      cells: Object.entries(sourceValues ?? {}).map(([key, value]) => [columnIndex.get(key), value]) };
  });
  return { format, dictionary, dictionarySha: digest(dictionary), rows: encoded, sourceSha: digest(rows) };
}
export function decodeRows(envelope) {
  if (envelope.format === 0) {
    if (digest(envelope.payload) !== envelope.sourceSha) throw new Error('LEGACY_INTEGRITY');
    return clone(envelope.payload); // May be rows-only history: never invent missing original cells.
  }
  if (![1, 2].includes(envelope.format) || envelope.dictionary?.encodingVersion !== envelope.format) throw new Error('UNSUPPORTED_ENCODING');
  const { dictionary } = envelope;
  if (digest(dictionary) !== envelope.dictionarySha || new Set(dictionary.columns).size !== dictionary.columns.length) throw new Error('DICTIONARY_INTEGRITY');
  const result = envelope.rows.map(row => {
    const indices = new Set();
    const present = envelope.format === 2 ? row.present ?? dictionary.columns.map((_, index) => index) : null;
    if (present && (!Array.isArray(present) || present.length !== row.cells.length)) throw new Error('CELL_PRESENCE');
    const pairs = envelope.format === 1 ? row.cells : row.cells.map((value, offset) => [present[offset], value]);
    const entries = pairs.map(([index, value]) => {
      if (!Number.isSafeInteger(index) || index < 0 || index >= dictionary.columns.length || indices.has(index)) throw new Error('CELL_INDEX');
      indices.add(index); return [dictionary.columns[index], value];
    });
    if (!row.hasSourceValues && entries.length) throw new Error('CELL_PRESENCE');
    return { ...clone(row.metadata), ...(row.hasSourceValues ? { sourceValues: Object.fromEntries(entries) } : {}) };
  });
  if (digest(result) !== envelope.sourceSha) throw new Error('SOURCE_INTEGRITY');
  return result;
}
export function legacyEnvelope(payload) { return { format: 0, payload: clone(payload), sourceSha: digest(payload) }; }

export class SourceRegistry {
  #artifacts = new Map();
  #attempts = new Map();
  #audit = [];
  add(rows, context) {
    const envelope = encodeRows(rows, context);
    const id = digest({ dictionarySha: envelope.dictionarySha, sourceSha: envelope.sourceSha });
    if (!this.#artifacts.has(id)) this.#artifacts.set(id, JSON.stringify(envelope));
    return { artifactId: id, sourceSha: envelope.sourceSha };
  }
  read(ref, warehouseId) {
    const stored = this.#artifacts.get(ref.artifactId);
    if (!stored) throw new Error('SOURCE_MISSING');
    const envelope = JSON.parse(stored);
    if (envelope.dictionary.warehouseId !== warehouseId) throw new Error('WAREHOUSE_ACCESS');
    if (ref.sourceSha && ref.sourceSha !== envelope.sourceSha) throw new Error('REFERENCE_INTEGRITY');
    const rows = decodeRows(envelope);
    const row = rows.find(value => value.sourceIndex === ref.sourceIndex);
    if (!row) throw new Error('ROW_MISSING');
    return row;
  }
  attempt(id, ref, warehouseId, mappingSnapshot, project) {
    jsonOnly(mappingSnapshot);
    if (!mappingSnapshot.version) throw new Error('MAPPING_VERSION');
    const row = this.read(ref, warehouseId);
    const identity = { ref, warehouseId, mappingSnapshot, sourceSha: digest(row) };
    const existing = this.#attempts.get(id);
    if (existing) {
      if (existing.identitySha !== digest(identity)) throw new Error('ATTEMPT_IMMUTABLE');
      return clone(existing.result);
    }
    const result = project(clone(row), clone(mappingSnapshot)); jsonOnly(result);
    const entry = { id, ...clone(identity), identitySha: digest(identity), result: clone(result), resultSha: digest(result) };
    this.#attempts.set(id, entry); this.#audit.push(entry);
    return clone(result);
  }
  snapshot() { return JSON.stringify({ version: 1, artifacts: [...this.#artifacts], attempts: [...this.#attempts], audit: this.#audit }); }
  static restore(snapshot) {
    const data = JSON.parse(snapshot);
    if (data.version !== 1) throw new Error('SNAPSHOT_VERSION');
    const registry = new SourceRegistry();
    for (const [id, raw] of data.artifacts) {
      if (registry.#artifacts.has(id)) throw new Error('DUPLICATE_ARTIFACT');
      const envelope = JSON.parse(raw); decodeRows(envelope);
      if (digest({ dictionarySha: envelope.dictionarySha, sourceSha: envelope.sourceSha }) !== id) throw new Error('ARTIFACT_ID');
      registry.#artifacts.set(id, raw);
    }
    for (const [id, item] of data.attempts) {
      if (registry.#attempts.has(id) || item.id !== id) throw new Error('ATTEMPT_ID');
      const source = registry.read(item.ref, item.warehouseId);
      const identity = { ref: item.ref, warehouseId: item.warehouseId, mappingSnapshot: item.mappingSnapshot, sourceSha: digest(source) };
      if (digest(identity) !== item.identitySha || digest(source) !== item.sourceSha || digest(item.result) !== item.resultSha) throw new Error('ATTEMPT_INTEGRITY');
      registry.#attempts.set(id, item);
    }
    if (digest([...registry.#attempts.values()]) !== digest(data.audit)) throw new Error('AUDIT_INTEGRITY');
    registry.#audit = data.audit;
    return registry;
  }
}
