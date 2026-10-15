import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { gzipSync, gunzipSync } from 'node:zlib';
import { encodeRows, decodeRows, digest } from './source-codec.mjs';
if (!process.argv.includes('--run-synthetic')) throw new Error('Explicit --run-synthetic required');
const sparse = process.argv.includes('--sparse');
const rows = Array.from({ length: 256 }, (_, i) => ({
  sourceIndex: i + 1, rowNo: 2 + Math.floor(i / 2), quantity: i % 5,
  sourceValues: Object.fromEntries(Array.from({ length: 127 }, (_, col) => col).flatMap(col => sparse && (i + col) % 16 !== 0 ? [] : [[
    `合成原始字段名称_${String(col).padStart(3, '0')}`,
    col % 3 === 0 ? '' : col % 7 === 0 ? null : col % 5 === 0 ? i % 4 : `合成值-${i}-${col}`,
  ]])),
}));
const context = { warehouseId: 'synthetic-warehouse', parserVersion: 'parser-1', schemaVersion: 'schema-1' };
const original = Buffer.from(JSON.stringify(rows));
const legacyGzip = gzipSync(original);
assert.deepEqual(JSON.parse(gunzipSync(legacyGzip)), rows);
const formats = [];
for (const format of [1, 2]) {
  let start = performance.now(); const envelope = encodeRows(rows, context, { format }); const encodeMs = performance.now() - start;
  const encoded = Buffer.from(JSON.stringify(envelope));
  start = performance.now(); const decoded = decodeRows(envelope); const decodeMs = performance.now() - start;
  assert.deepEqual(decoded, rows); assert.equal(digest(decoded), digest(rows));
  const compressed = gzipSync(encoded);
  assert.deepEqual(decodeRows(JSON.parse(gunzipSync(compressed))), rows);
  formats.push({ format, encodedJsonBytes: encoded.length, gzipBytes: compressed.length, encodeMs, decodeMs, restoredRows: decoded.length });
}
console.log(JSON.stringify({ scope: 'synthetic-codec-only-no-postgres', rows: rows.length, columns: 127,
  scenario: sparse ? 'sparse-changing-column-presence' : 'wide-complete-columns',
  averagePresentColumns: rows.reduce((n, row) => n + Object.keys(row.sourceValues).length, 0) / rows.length,
  originalJsonBytes: original.length, legacyGzipBytes: legacyGzip.length, formats,
  limitations: ['Not physical PostgreSQL/TOAST, pg_dump or migration peak measurements',
    'Synthetic distribution, not production size or deduplication-rate estimate',
    'Registry models version/warehouse guards; actual API/RBAC/month-lock flow not integrated'] }, null, 2));
