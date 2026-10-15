// Explicit local benchmark only. The ordinary suite discovers one skipped test.
// Use the dedicated no-globalSetup config documented in the preparation report.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import type { StagingDatabase } from '../src/db/connection.js';
import type { Response } from 'supertest';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

type Data = Record<string, unknown>;
type Mode = 'inline' | 'reference';
type Shape = 'page' | 'search' | 'export' | 'summary';
type TimingMode = 'observed' | 'unobserved';
type TestApp = Awaited<ReturnType<typeof import('../src/app.js').createApp>>;
interface Counters { queryCount: number; decodedQueryBytes: number; decodedSourceRows: number; sourceReadQueries: number }
interface Sample { timingMode: TimingMode; mode: Mode; shape: Shape; elapsedMs: number; counters: Counters | null; responseBytes: number; rssBefore: number; rssAfter: number }
const dates: Record<Mode, string> = { inline: '2026-06-11', reference: '2026-06-12' };
const names = { warehouse: '来源存储合成基准仓', shop: '来源存储合成旗舰店', product: '来源存储合成产品', sku: '来源存储合成货品' };
const warehouseId = 'WH-SOURCE-BENCH';
const filename = 'source-storage-synthetic-benchmark.xlsx';
const needle = 'SOURCE-BENCH-VISIBLE-NEEDLE';
const shapes: Shape[] = ['page', 'search', 'export', 'summary'];
const timingModes: TimingMode[] = ['observed', 'unobserved'];
function record(value: unknown): Data {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('BENCHMARK_UNEXPECTED_RESPONSE_SHAPE');
    return value as Data;
}
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.entries(record(value)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
    return JSON.stringify(value);
}
const digest = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');
function pageEvidence(response: Response) {
    const meta = { ...record(response.body.meta) };
    delete meta.requestId; // Per-request tracing is not business pagination state.
    return { data: response.body.data, meta };
}
function integerOption(name: string, fallback: number, minimum: number, maximum: number) {
    const value = process.env[name] === undefined ? fallback : Number(process.env[name]);
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`Invalid benchmark option: ${name}`);
    return value;
}
function localConfiguration() {
    if (process.env.NODE_ENV !== 'test') throw new Error('Benchmark requires NODE_ENV=test');
    let admin: URL;
    try { admin = new URL(process.env.TEST_POSTGRES_ADMIN_URL ?? ''); }
    catch { throw new Error('Benchmark requires an explicit local PostgreSQL admin connection'); }
    if (!['postgres:', 'postgresql:'].includes(admin.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(admin.hostname)
        || admin.pathname !== '/cogentia-local' || admin.search || admin.hash) {
        throw new Error('Benchmark requires loopback cogentia-local without connection overrides');
    }
    const requested = process.env.COGENTIA_SOURCE_STORAGE_BENCHMARK_OUTPUT;
    if (!requested || !isAbsolute(requested)) throw new Error('Benchmark requires an explicit absolute output directory');
    const outputRoot = realpathSync(resolve(import.meta.dirname, '../../output'));
    const output = resolve(requested), inside = relative(outputRoot, output);
    if (!inside || inside.startsWith(`..${sep}`) || inside === '..' || isAbsolute(inside)) throw new Error('Benchmark output must be below this worktree output directory');
    let ancestor = output;
    while (!existsSync(ancestor)) ancestor = dirname(ancestor);
    const ancestorRelative = relative(outputRoot, realpathSync(ancestor));
    if (ancestorRelative.startsWith(`..${sep}`) || ancestorRelative === '..' || isAbsolute(ancestorRelative)) throw new Error('Benchmark output parent symlink escapes this worktree');
    mkdirSync(output, { recursive: true, mode: 0o700 });
    const actual = realpathSync(output), actualRelative = relative(outputRoot, actual);
    if (!actualRelative || actualRelative.startsWith(`..${sep}`) || actualRelative === '..' || isAbsolute(actualRelative)) throw new Error('Benchmark output symlink escapes this worktree');
    return { output: actual, rows: integerOption('COGENTIA_SOURCE_STORAGE_BENCHMARK_ROWS', 200, 50, 10000),
        repetitions: integerOption('COGENTIA_SOURCE_STORAGE_BENCHMARK_REPETITIONS', 12, 3, 30),
        columns: integerOption('COGENTIA_SOURCE_STORAGE_BENCHMARK_COLUMNS', 64, 4, 128) };
}
function observeDatabase(db: StagingDatabase) {
    let active: Counters | undefined;
    const observe = (sql: string, result: unknown) => {
        if (!active) return;
        active.queryCount++;
        active.decodedQueryBytes += Buffer.byteLength(JSON.stringify(result ?? null));
        if (sql.includes('source.encoded_json')) {
            active.sourceReadQueries++;
            active.decodedSourceRows += Array.isArray(result) ? result.length : 0;
        }
    };
    const originalPrepare = db.database.prepare, originalQuery = db.query;
    db.database.prepare = sql => {
        const statement = originalPrepare(sql);
        return { ...statement,
            get: (async (...values: unknown[]) => { const result = await statement.get(...values); observe(sql, result); return result; }) as typeof statement.get,
            all: (async (...values: unknown[]) => { const result = await statement.all(...values); observe(sql, result); return result; }) as typeof statement.all,
            run: async (...values: unknown[]) => { const result = await statement.run(...values); observe(sql, result); return result; } };
    };
    db.query = (async (...args: Parameters<typeof db.query>) => { const result = await originalQuery(...args); observe(args[0], result.rows); return result; }) as typeof db.query;
    return {
        begin() { active = { queryCount: 0, decodedQueryBytes: 0, decodedSourceRows: 0, sourceReadQueries: 0 }; },
        end() { const counters = active; active = undefined; if (!counters) throw new Error('BENCHMARK_OBSERVER_NOT_ACTIVE'); return counters; },
        restore() { active = undefined; db.query = originalQuery; db.database.prepare = originalPrepare; }
    };
}
function binary(response: Response, callback: (error: Error | null, body: Buffer) => void) {
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.on('error', (error: Error) => callback(error, Buffer.alloc(0)));
    response.on('end', () => callback(null, Buffer.concat(chunks)));
}
function syntheticRows(mode: Mode, count: number, columns: number) {
    return Array.from({ length: count }, (_, index) => {
        const suffix = String(index).padStart(6, '0');
        return { sourceIndex: index + 1, rowNo: 2, systemOrderNo: `BENCH-${mode}-SYSTEM-${suffix}`,
            sourceSubOrderNo: `SUB-${suffix}`, shopName: names.shop, skuCode: 'SKU-SOURCE-BENCH', productName: names.sku,
            quantity: index % 3 + 1, orderNo: `BENCH-${mode}-ORDER-${suffix}`, expressNo: `BENCH-${mode}-EXPRESS-${suffix}`,
            shippedAt: dates[mode], paidAt: dates[mode], salesAmount: '99.00',
            sourceValues: { ...Object.fromEntries(Array.from({ length: columns }, (_, column) => [`合成列${String(column).padStart(3, '0')}`, `合成-${index}-${column}-中文字段内容`])),
                备注: index === 37 ? needle : `普通备注-${index}`, 空值: null, 空白: '', 零: 0, 布尔: false } };
    });
}
function normalizeRows(rows: unknown[], mode: Mode, batchId: string, lineIds: Map<string, string>): Data[] {
    return rows.map(value => {
        const row = record(value), normalized: Data = {};
        for (const [key, item] of Object.entries(row)) {
            if (key === 'sourceValues') { normalized[key] = item; continue; } // Never normalize raw evidence.
            if (key === 'id') { expect(lineIds.has(String(item))).toBe(true); normalized[key] = lineIds.get(String(item)); }
            else if (key === 'batchId') { expect(item).toBe(batchId); normalized[key] = 'BENCH-BATCH'; }
            else if (key === 'amountGroupId') {
                // Validate the actual package identity before normalizing the two synthetic orders.
                const identity = [row.warehouseId, row.shopId, row.orderNo, row.expressNo, String(row.outboundDate).slice(0, 7)]
                    .map(value => String(value).trim().normalize('NFKC').trim().toLocaleLowerCase()).join('\u001f');
                expect(item).toBe(`OAG-${createHash('sha256').update(identity).digest('hex').slice(0, 16).toUpperCase()}`);
                expect(lineIds.has(String(row.id))).toBe(true);
                normalized[key] = `BENCH-GROUP-${lineIds.get(String(row.id))}`;
            }
            else if (['outboundDate', 'paidDate'].includes(key)) { expect(item).toBe(dates[mode]); normalized[key] = 'BENCH-DAY'; }
            else if (['systemOrderNo', 'orderNo', 'expressNo'].includes(key)) {
                const kind = { systemOrderNo: 'SYSTEM', orderNo: 'ORDER', expressNo: 'EXPRESS' }[key];
                const match = new RegExp(`^BENCH-${mode}-${kind}-(\\d{6})$`).exec(String(item));
                expect(match).not.toBeNull(); normalized[key] = `BENCH-${kind}-${match![1]}`;
            } else if (key === 'amountIssuePeers' || key === 'amountGroupPeers') {
                normalized[key] = Array.isArray(item) ? normalizeRows(item, mode, batchId, lineIds) : item;
            } else normalized[key] = item;
        }
        return normalized;
    }).sort((a, b) => String(a.id).localeCompare(String(b.id), 'en'));
}
async function workbookRows(buffer: Buffer, mode: Mode) {
    const [{ unzipSync, strFromU8 }, { XMLParser }] = await Promise.all([import('fflate'), import('fast-xml-parser')]);
    const files = unzipSync(buffer), parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false, parseAttributeValue: false, trimValues: false });
    const array = (value: unknown): unknown[] => value === undefined ? [] : Array.isArray(value) ? value : [value];
    const richText = (value: unknown): string => {
        if (typeof value === 'string' || typeof value === 'number') return String(value);
        if (!value || typeof value !== 'object') return '';
        const object = record(value);
        if ('#text' in object) return String(object['#text']);
        if ('t' in object) return richText(object.t);
        return array(object.r).map(richText).join('');
    };
    const strings = files['xl/sharedStrings.xml'] ? array(parser.parse(strFromU8(files['xl/sharedStrings.xml'])).sst.si).map(richText) : [];
    const sheets = Object.keys(files).filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort();
    expect(sheets).toHaveLength(1);
    const rows = array(parser.parse(strFromU8(files[sheets[0]!]!)).worksheet.sheetData.row).map(raw => {
        const cells = array(record(raw).c).map(cellValue => {
            const cell = record(cellValue), address = String(cell['@_r']).replace(/\d+$/, ''), type = String(cell['@_t'] ?? 'n');
            const value = type === 's' ? strings[Number(cell.v)] : type === 'inlineStr' ? richText(cell.is) : String(cell.v ?? '');
            return { column: address, type: type === 's' || type === 'inlineStr' ? 'text' : type, value };
        });
        return cells;
    });
    const header = rows.shift()!;
    const headers = new Map(header.map(cell => [cell.column, cell.value]));
    for (const row of rows) for (const cell of row) {
        const heading = headers.get(cell.column);
        if (heading === '出库日期') { expect(cell.value).toBe(dates[mode]); cell.value = 'BENCH-DAY'; }
        else if (['系统单号', '订单号', '快递单号'].includes(String(heading))) {
            const kind = { 系统单号: 'SYSTEM', 订单号: 'ORDER', 快递单号: 'EXPRESS' }[String(heading)];
            const match = new RegExp(`^BENCH-${mode}-${kind}-(\\d{6})$`).exec(String(cell.value));
            expect(match).not.toBeNull(); cell.value = `BENCH-${kind}-${match![1]}`;
        }
    }
    const identityColumn = header.find(cell => cell.value === '明细子单号')?.column;
    expect(identityColumn).toBeTruthy();
    rows.sort((a, b) => String(a.find(cell => cell.column === identityColumn)?.value).localeCompare(String(b.find(cell => cell.column === identityColumn)?.value), 'en'));
    return { header, rows };
}
async function relationSizes(db: StagingDatabase) {
    return (await db.query(`SELECT relname, pg_relation_size(oid)::bigint AS heap_bytes,
      pg_indexes_size(oid)::bigint AS index_bytes,
      CASE WHEN reltoastrelid = 0 THEN 0 ELSE pg_total_relation_size(reltoastrelid) END::bigint AS toast_bytes,
      pg_total_relation_size(oid)::bigint AS total_bytes FROM pg_class
      WHERE relnamespace = current_schema()::regnamespace AND relname = ANY($1::text[]) ORDER BY relname`,
    [['warehouse_outbound_lines', 'warehouse_outbound_import_rows', 'warehouse_outbound_source_artifacts', 'warehouse_outbound_source_rows']])).rows;
}

it.skipIf(process.env.COGENTIA_SOURCE_STORAGE_BENCHMARK !== '1')('compares inline and versioned source HTTP/PG behavior on an explicit isolated local benchmark', async () => {
    const config = localConfiguration(); // Before any database helper or application initialization.
    const [{ createApp }, { seedDefaultTestUsers }] = await Promise.all([import('../src/app.js'), import('./helpers/seedTestUsers.js')]);
    const apps: TestApp[] = [], observers: ReturnType<typeof observeDatabase>[] = [], samples: Sample[] = [];
    const report: Data = { version: 2, status: 'started', rowsPerVariant: config.rows, rawColumns: config.columns + 5,
        repetitionsPerTimingMode: config.repetitions, timingModeOrder: timingModes, warmupPairsPerShapeAndTimingMode: 2, samples, definitions: {
            latency: 'Unobserved: HTTP wall time with original DB methods restored, no observer or evidence serialization/hash inside timing. Observed: HTTP wall time including asymmetric DB-result serialization overhead; diagnostic only, not a performance multiplier. Separate warmups and alternating variants per mode; local evidence, not a production SLO.',
            decodedQueryBytes: 'JSON serialized decoded DB get/all/run/query results; excludes SQL text, request parameters and wire framing.',
            decodedSourceRows: 'Rows returned by versioned source encoded_json hydration queries, not all rows touched by PG.',
            importTimings: 'Observed-only preview/confirm acknowledgement and completion milliseconds, including DB-result serialization overhead; completion includes bounded 250ms polling above existing async thresholds. Not an unobserved write-performance comparison.',
            memory: 'Process RSS sampled at request start/end; not peak memory.',
            relations: 'Same-database cumulative relation snapshots; page allocation and shared indexes are not precisely attributable to a variant.',
            equivalence: 'Compare all paginated rows and all XLSX cells; normalize only known synthetic IDs, business dates and identity fields; raw cells unchanged.'
        } };
    const reportPath = join(config.output, `source-storage-benchmark-${randomUUID()}.json`);
    const persist = () => writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    persist();
    try {
        const databaseUrl = await testDatabaseUrl(`source-storage-benchmark-${randomUUID()}`);
        expect(new URL(databaseUrl).pathname).toMatch(/^\/test_[a-f0-9]{24}$/);
        const inline = await createApp({ databaseUrl, futureWriteApisEnabled: true, outboundSourceReferencesEnabled: false }); apps.push(inline);
        const reference = await createApp({ databaseUrl, futureWriteApisEnabled: true, outboundSourceReferencesEnabled: true }); apps.push(reference);
        const appByMode = { inline, reference }, dbByMode = { inline: inline.locals.stagingDatabase as StagingDatabase, reference: reference.locals.stagingDatabase as StagingDatabase };
        await seedDefaultTestUsers(dbByMode.inline); // Existing isolated test-account bootstrap; all business fixture writes below use authorized APIs.
        const tokens = {} as Record<Mode, string>;
        for (const mode of ['inline', 'reference'] as const) tokens[mode] = (await request(appByMode[mode]).post('/api/auth/login')
            .send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token;
        const post = async (path: string, body: Data, status = 201) => request(inline).post(path).set('Authorization', `Bearer ${tokens.inline}`).send(body).expect(status);
        await post('/api/inventory/warehouses', { code: warehouseId, name: names.warehouse, status: '启用' });
        const templateFields = { systemOrderNo: '订单编号', sourceSubOrderNo: '原始子订单号', shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', shippedAt: '发货时间', salesAmount: '货品成交总价' };
        await request(inline).put(`/api/inventory/warehouses/${warehouseId}/import-templates/outbound/current`)
            .set('Authorization', `Bearer ${tokens.inline}`).send({ expectedBindingVersion: 0,
                name: '来源存储基准出库模板', sourceFilename: filename, sheetName: '原档', headerRow: 1,
                columns: Object.values(templateFields), fields: templateFields, amountGranularity: 'package' }).expect(200);
        await post('/api/platform-shops', { shop: names.shop, shopType: 'self_operated', category: '自营', platform: '抖音', channel: 'douyin_shop' });
        for (const [kind, name, code] of [['brands', '基准品牌', 'SB-BRAND'], ['categories', '基准品类', 'SB-CATEGORY'], ['specifications', '基准规格', 'SB-SPEC']]) {
            await post(`/api/product-catalog/${kind}`, { name, code, owner: 'U-PM-01 / 蔡燕', status: '启用' });
        }
        const product = await post('/api/products', { productCode: 'P-SOURCE-BENCH', productName: names.product, brandName: '基准品牌', category: '基准品类', specification: '基准规格', status: '启用' });
        await post('/api/sales-units', { productId: product.body.data.productId, salesUnitCode: 'SU-SOURCE-BENCH', name: names.sku });
        await post('/api/sales-units/warehouse-codes/confirm', { rows: [{ rowNo: 2, productName: names.sku, shippingCode: 'SKU-SOURCE-BENCH', warehouseName: names.warehouse }] }, 200);
        const observed = { inline: observeDatabase(dbByMode.inline), reference: observeDatabase(dbByMode.reference) };
        observers.push(observed.inline, observed.reference);
        const importTimings: Data[] = [];
        report.importTimings = importTimings;
        const waitForBatch = async (mode: Mode, batchId: string, expected: 'previewed' | 'confirmed', initial: Response) => {
            let response = initial;
            const deadline = performance.now() + 180_000;
            while (response.body.data.status !== expected) {
                expect(['processing', 'confirming', 'reconciling']).toContain(response.body.data.status);
                if (performance.now() > deadline) throw new Error('BENCHMARK_ASYNC_IMPORT_TIMEOUT');
                await new Promise(resolveWait => setTimeout(resolveWait, 250));
                response = await request(appByMode[mode]).get(`/api/outbound-import/batches/${batchId}`)
                    .set('Authorization', `Bearer ${tokens[mode]}`).expect(200);
            }
            return response;
        };
        const snapshots: Data = { beforeImports: await relationSizes(dbByMode.inline) }, batchIds = {} as Record<Mode, string>;
        const lineIds = {} as Record<Mode, Map<string, string>>;
        for (const mode of ['inline', 'reference'] as const) {
            const rows = syntheticRows(mode, config.rows, config.columns);
            observed[mode].begin();
            const previewStart = performance.now();
            let preview = await request(appByMode[mode]).post('/api/outbound-import/preview').set('Authorization', `Bearer ${tokens[mode]}`)
                .send({ sourceFilename: filename, warehouseId, templateType: 'runjia_chuzhou', writeMode: 'incremental', rows,
                    mappingSnapshot: { sheetName: '原档', headerRow: 1, workbookFingerprint: 'source-storage-benchmark', amountGranularity: 'package',
                        fields: templateFields } }).expect(config.rows > 2000 ? 202 : 201);
            const previewAcceptedMs = performance.now() - previewStart;
            preview = await waitForBatch(mode, preview.body.data.batchId, 'previewed', preview);
            const previewMs = performance.now() - previewStart, previewCounters = observed[mode].end();
            expect(preview.body.data.confirmable).toBe(true);
            batchIds[mode] = preview.body.data.batchId;
            observed[mode].begin();
            const confirmStart = performance.now();
            let confirmation = await request(appByMode[mode]).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${tokens[mode]}`)
                .send({ batchId: batchIds[mode] }).expect(config.rows > 2000 ? 202 : 200);
            const confirmAcceptedMs = performance.now() - confirmStart;
            confirmation = await waitForBatch(mode, batchIds[mode], 'confirmed', confirmation);
            const confirmMs = performance.now() - confirmStart, confirmCounters = observed[mode].end();
            importTimings.push({ timingMode: 'observed', mode, rows: config.rows, previewMs, confirmMs, previewAcceptedMs, confirmAcceptedMs, previewCounters, confirmCounters });
            expect(confirmation.body.data.status).toBe('confirmed');
            const stored = await dbByMode[mode].query<{ id: string; source_sub_order_no: string; has_reference: boolean; has_inline: boolean }>(
                `SELECT id, source_sub_order_no, data_json ? 'sourceReference' AS has_reference, data_json ? 'sourceValues' AS has_inline
                 FROM warehouse_outbound_lines WHERE batch_id = $1 ORDER BY source_sub_order_no`, [batchIds[mode]]);
            expect(stored.rows).toHaveLength(config.rows);
            expect(stored.rows.every(row => row.has_reference === (mode === 'reference') && row.has_inline === (mode === 'inline'))).toBe(true);
            lineIds[mode] = new Map(stored.rows.map(row => [row.id, row.source_sub_order_no]));
            expect(new Set(lineIds[mode].values()).size).toBe(config.rows);
            snapshots[`after-${mode}`] = await relationSizes(dbByMode[mode]);
        }
        report.storage = { relations: snapshots, lines: (await dbByMode.inline.query(`SELECT batch_id, COUNT(*)::integer AS rows,
          SUM(pg_column_size(data_json))::bigint AS native_payload_bytes, SUM(octet_length(data_json::text))::bigint AS logical_payload_bytes
          FROM warehouse_outbound_lines WHERE batch_id = ANY($1::text[]) GROUP BY batch_id`, [Object.values(batchIds)])).rows,
        imports: (await dbByMode.inline.query(`SELECT batch_id, COUNT(*)::integer AS rows,
          SUM(pg_column_size(source_json))::bigint AS native_payload_bytes, SUM(octet_length(source_json::text))::bigint AS logical_payload_bytes
          FROM warehouse_outbound_import_rows WHERE batch_id = ANY($1::text[]) GROUP BY batch_id`, [Object.values(batchIds)])).rows };
        const fetchCase = async (mode: Mode, shape: Shape, page = 1) => {
            const path = shape === 'export' ? '/api/outbound-dashboard/lines/export' : shape === 'summary' ? '/api/outbound-dashboard/reconciliation-summary' : '/api/reconciliation/lines';
            const call = request(appByMode[mode]).get(path).set('Authorization', `Bearer ${tokens[mode]}`)
                .query({ warehouseId, dateFrom: dates[mode], dateTo: dates[mode], pageSize: 50, page, ...(shape === 'search' ? { search: needle } : {}) });
            return shape === 'export' ? call.buffer(true).parse(binary).expect(200) : call.expect(200);
        };
        const expected = {} as Record<Mode, Record<Shape, string>>, full = {} as Record<Mode, Data[]>;
        for (const mode of ['inline', 'reference'] as const) {
            expected[mode] = {} as Record<Shape, string>;
            const allRows: unknown[] = [];
            for (let page = 1; page <= Math.ceil(config.rows / 50); page++) {
                const response = await fetchCase(mode, 'page', page);
                expect(response.body.meta.total).toBe(config.rows);
                expect(response.body.data.length).toBe(Math.min(50, config.rows - (page - 1) * 50));
                if (page === 1) expected[mode].page = digest(pageEvidence(response));
                allRows.push(...response.body.data);
            }
            expect(new Set(allRows.map(row => record(row).id)).size).toBe(config.rows);
            full[mode] = normalizeRows(allRows, mode, batchIds[mode], lineIds[mode]);
            for (const shape of ['search', 'export', 'summary'] as const) {
                const response = await fetchCase(mode, shape);
                if (shape === 'export') {
                    const workbook = await workbookRows(response.body, mode);
                    expect(workbook.rows).toHaveLength(config.rows);
                    expected[mode][shape] = digest(workbook);
                } else {
                    if (shape === 'search') { expect(response.body.meta.total).toBe(1); expect(response.body.data[0].sourceValues.备注).toBe(needle); }
                    expected[mode][shape] = digest(shape === 'search' ? normalizeRows(response.body.data, mode, batchIds[mode], lineIds[mode]) : response.body.data);
                }
            }
        }
        expect(full.reference).toEqual(full.inline);
        for (const shape of ['search', 'export', 'summary'] as const) expect(expected.reference[shape]).toBe(expected.inline[shape]);
        report.equivalence = { fullRowsDigest: digest(full.inline), comparedRows: config.rows, searchRows: 1, exportRows: config.rows, modes: expected };
        for (const timingMode of timingModes) {
            const observe = timingMode === 'observed';
            // Restore the real methods, rather than merely disabling counters inside wrappers.
            if (!observe) for (const observer of observers) observer.restore();
            for (const shape of shapes) for (let pair = -2; pair < config.repetitions; pair++) {
                const order: Mode[] = pair % 2 === 0 ? ['inline', 'reference'] : ['reference', 'inline'];
                for (const mode of order) {
                    const rssBefore = process.memoryUsage().rss;
                    if (observe) observed[mode].begin();
                    const start = performance.now();
                    const response = await fetchCase(mode, shape);
                    const elapsedMs = performance.now() - start;
                    const counters = observe ? observed[mode].end() : null, rssAfter = process.memoryUsage().rss;
                    // Evidence parsing, normalization, hashing and response byte counts must stay after the timer.
                    const semantic = shape === 'export' ? await workbookRows(response.body, mode) : shape === 'page' ? pageEvidence(response)
                        : shape === 'search' ? normalizeRows(response.body.data, mode, batchIds[mode], lineIds[mode]) : response.body.data;
                    expect(digest(semantic)).toBe(expected[mode][shape]);
                    if (counters && mode === 'reference' && shape === 'page') expect(counters.decodedSourceRows).toBe(50);
                    if (counters && shape === 'summary') expect(counters.decodedSourceRows).toBe(0);
                    if (pair >= 0) samples.push({ timingMode, mode, shape, elapsedMs, counters,
                        responseBytes: shape === 'export' ? response.body.length : Buffer.byteLength(JSON.stringify(response.body)), rssBefore, rssAfter });
                }
            }
        }
        report.aggregates = timingModes.flatMap(timingMode => shapes.flatMap(shape => (['inline', 'reference'] as const).map(mode => {
            const selected = samples.filter(sample => sample.timingMode === timingMode && sample.shape === shape && sample.mode === mode);
            const times = selected.map(sample => sample.elapsedMs).sort((a, b) => a - b);
            return { timingMode, shape, mode, samples: times.length, p50Ms: times[Math.ceil(times.length * 0.5) - 1], p95Ms: times[Math.ceil(times.length * 0.95) - 1],
                meanDecodedQueryBytes: timingMode === 'observed' ? selected.reduce((sum, sample) => sum + sample.counters!.decodedQueryBytes, 0) / selected.length : null,
                meanQueryCount: timingMode === 'observed' ? selected.reduce((sum, sample) => sum + sample.counters!.queryCount, 0) / selected.length : null };
        })));
        report.status = 'passed';
    } catch (error) {
        report.status = 'failed'; // Do not persist exception text: HTTP/driver errors can include credentials or response contents.
        report.completedSamples = samples.length;
        throw error;
    } finally {
        for (const observer of observers) observer.restore();
        const closed = await Promise.allSettled(apps.map(app => (app.locals.stagingDatabase as StagingDatabase).close()));
        report.appPoolsClosed = closed.every(result => result.status === 'fulfilled');
        if (!report.appPoolsClosed) report.status = 'failed';
        report.cleanup = 'Existing request/testDatabase helpers own ephemeral HTTP servers and random test_* database cleanup; no production resources are addressed.';
        persist();
    }
    expect(report.appPoolsClosed).toBe(true);
}, 600_000);
