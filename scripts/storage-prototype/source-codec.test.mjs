import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeRows, decodeRows, legacyEnvelope, digest, SourceRegistry } from './source-codec.mjs';
const context = { warehouseId: 'synthetic-warehouse', parserVersion: 'parser-1', schemaVersion: 'schema-1' };
const rows = [
  { sourceIndex: 1, rowNo: 7, quantity: 1, sourceValues: { '原订单': '0007', '数量': '1', '空': '', 'null': null, '零': 0, '布尔': false } },
  { sourceIndex: 2, rowNo: 7, quantity: 2, sourceValues: { '原订单': '0008', '数量': 2 } },
  { sourceIndex: 3, rowNo: 8, quantity: 3 },
];
test('typed cells, missing keys, missing sourceValues and repeated displayed rowNo round trip', () => {
  assert.deepEqual(decodeRows(encodeRows(rows, context)), rows);
  assert.equal(digest(decodeRows(encodeRows(rows, context))), digest(rows));
});
test('invalid source identities/non JSON data are rejected', () => {
  assert.throws(() => encodeRows([rows[0], rows[0]], context), /SOURCE_INDEX/);
  assert.throws(() => encodeRows([{ ...rows[0], quantity: NaN }], context), /NON_JSON/);
  assert.throws(() => encodeRows(rows, {}), /CONTEXT/);
});
test('dictionary corruption, unknown versions, altered values and duplicate cells fail closed', () => {
  const a = encodeRows(rows, context); a.dictionary.columns.reverse(); assert.throws(() => decodeRows(a), /DICTIONARY/);
  const b = encodeRows(rows, context); b.format = 3; assert.throws(() => decodeRows(b), /UNSUPPORTED/);
  const c = encodeRows(rows, context); c.rows[0].cells[0][1] = 'changed'; assert.throws(() => decodeRows(c), /SOURCE_INTEGRITY/);
  const d = encodeRows(rows, context); d.rows[0].cells.push(d.rows[0].cells[0]); assert.throws(() => decodeRows(d), /CELL_INDEX/);
});
test('five legacy rows-only batches remain intact without synthesizing raw fields', () => {
  for (let i = 0; i < 5; i++) {
    const historical = { batchId: `old-${i}`, rows: [{ result: 'historical', quantity: i }], summary: { status: 'confirmed' } };
    const encoded = legacyEnvelope(historical);
    assert.deepEqual(decodeRows(encoded), historical);
    assert.equal(Object.hasOwn(decodeRows(encoded), 'sourceRows'), false);
    assert.equal(Object.hasOwn(decodeRows(encoded).rows[0], 'sourceValues'), false);
  }
});
test('same parsed content deduplicates only within warehouse/schema/parser context', () => {
  const registry = new SourceRegistry(); const a = registry.add(rows, context);
  assert.deepEqual(registry.add(rows, context), a);
  for (const change of [{ warehouseId: 'other' }, { parserVersion: 'parser-2' }, { schemaVersion: 'schema-2' }]) {
    assert.notEqual(registry.add(rows, { ...context, ...change }).artifactId, a.artifactId);
  }
  assert.throws(() => registry.read({ ...a, sourceIndex: 1 }, 'other'), /WAREHOUSE_ACCESS/);
  assert.throws(() => registry.read({ ...a, sourceIndex: 99 }, context.warehouseId), /ROW_MISSING/);
  assert.throws(() => registry.read({ ...a, sourceIndex: 1, sourceSha: 'wrong' }, context.warehouseId), /REFERENCE_INTEGRITY/);
});
test('recalculation adds a version and audit without changing old source/result', () => {
  const registry = new SourceRegistry(); const ref = { ...registry.add(rows, context), sourceIndex: 1 };
  const project = (row, mapping) => ({ quantity: row.quantity, classification: mapping.classification });
  const old = registry.attempt('attempt-1', ref, context.warehouseId, { version: 1, classification: 'old' }, project);
  registry.attempt('attempt-2', ref, context.warehouseId, { version: 2, classification: 'new' }, project);
  assert.throws(() => registry.attempt('attempt-1', ref, context.warehouseId, { version: 2 }, project), /ATTEMPT_IMMUTABLE/);
  const restored = SourceRegistry.restore(registry.snapshot());
  assert.deepEqual(restored.read(ref, context.warehouseId), rows[0]);
  assert.deepEqual(restored.attempt('attempt-1', ref, context.warehouseId, { version: 1, classification: 'old' }, () => { throw new Error('must not rerun'); }), old);
  const snapshot = JSON.parse(registry.snapshot()); snapshot.audit = [];
  assert.throws(() => SourceRegistry.restore(JSON.stringify(snapshot)), /AUDIT_INTEGRITY/);
});
test('dense format retains missing/empty/typed cells with the same old canonical hash', () => {
  const full = [...rows, { sourceIndex: 4, rowNo: 8, sourceValues: {} }];
  const old = encodeRows(full, context);
  const dense = encodeRows(full, context, { format: 2 });
  assert.deepEqual(decodeRows(dense), full);
  assert.equal(old.sourceSha, dense.sourceSha);
  assert.notEqual(old.dictionarySha, dense.dictionarySha);
  assert.deepEqual(decodeRows(old), full); // New decoder must still accept previous format.
  const changed = structuredClone(dense); changed.rows[1].present.push(0);
  assert.throws(() => decodeRows(changed), /CELL_PRESENCE/);
  const duplicate = structuredClone(dense);
  duplicate.rows[1].present[1] = duplicate.rows[1].present[0];
  assert.throws(() => decodeRows(duplicate), /CELL_INDEX/);
});
test('deterministic mixed-schema cases round trip in both encodings', () => {
  const values = [null, '', 0, false, true, '0003', '汉字', 1.25];
  const keys = ['__proto__', 'constructor', '', '原列名', ...Array.from({ length: 12 }, (_, i) => `column-${i}`)];
  for (let sample = 0; sample < 80; sample++) {
    const source = Array.from({ length: 4 }, (_, row) => ({ sourceIndex: row + 1, rowNo: 5,
      sourceValues: Object.fromEntries(keys.flatMap((key, column) => (sample + row + column) % 3 === 0
        ? [] : [[key, values[(sample + row * 3 + column) % values.length]]])) }));
    for (const format of [1, 2]) assert.deepEqual(decodeRows(encodeRows(source, context, { format })), source);
  }
  assert.equal({}.polluted, undefined);
});
