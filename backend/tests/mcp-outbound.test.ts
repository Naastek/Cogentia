import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import {
  getMcpOutboundFilters,
  getMcpOutboundLines,
  getMcpOutboundSummary,
  isMcpOutboundValidationError
} from '../src/workflows/integrations/mcpOutbound.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { consistentExternalRead } from '../src/workflows/integrations/externalReadContract.js';
import { listOutboundImportTasks } from '../src/workflows/outboundImportTasks.js';

describe('MCP outbound coverage readers', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-mcp-outbound-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'outbound')) });
    apps.push(app);
    const db = app.locals.stagingDatabase as StagingDatabase;
    for (const [id, name] of [['WH-A', '东仓'], ['WH-B', '西仓']]) {
      await db.database.prepare('INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)').run(id, name, '启用', '{}');
    }
    for (const [id, platform, shop] of [['SHOP-A', '抖音', '晨光旗舰店'], ['SHOP-B', '天猫', '晚风旗舰店']]) {
      await db.database.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, platform, platform, shop, '启用', '{}');
    }
    for (const [id, code, name] of [['SU-A', 'SKU-A', '货品甲'], ['SU-B', 'SKU-B', '货品乙']]) {
      await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
        .run(`P-${id}`, code, name, '启用', '{}');
      await db.database.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
        .run(id, `P-${id}`, code, '启用', JSON.stringify({ name }));
    }
    await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
      (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json, posted_at)
      VALUES ('B-A', 'WH-A', 'private-a.xlsx', 'test', 'confirmed', 10, '{}', '{}', '2026-09-05T08:00:00.000Z'),
             ('B-B', 'WH-B', 'private-b.xlsx', 'test', 'confirmed', 2, '{}', '{}', '2026-09-05T09:00:00.000Z'),
             ('B-DRAFT', 'WH-A', 'draft-private.xlsx', 'test', 'previewed', 1, '{}', '{}', NULL)`).run();
    const addLine = db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name,
       quantity, outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const line = async (input: {
      id: string; batchId?: string; warehouseId?: string; shopId?: string; goodsId?: string; quantity?: number; date?: string;
      order?: string; express?: string; status?: string; amount?: Record<string, unknown>;
    }) => addLine.run(
      input.id, input.batchId ?? 'B-A', input.warehouseId ?? 'WH-A', input.shopId ?? 'SHOP-A', input.goodsId ?? 'SU-A',
      input.shopId === 'SHOP-B' ? '晚风旗舰店' : '晨光旗舰店', input.goodsId === 'SU-B' ? 'SKU-B' : 'SKU-A', input.goodsId === 'SU-B' ? '货品乙' : '货品甲',
      input.quantity ?? 1, input.date ?? '2026-09-01', input.order ?? input.id, input.order ?? input.id.toLowerCase(), input.express ?? `EXP-${input.id}`,
      input.status ?? 'active', JSON.stringify(input.amount ?? { sourceAmountCents: 10_000, sourceAmountField: '订单实付', amountGranularity: 'line', rawFilename: 'do-not-leak.xlsx', customerPhone: '13800000000' })
    );
    await line({ id: 'LINE-A', quantity: 2, amount: { sourceAmountCents: 10_000, sourceAmountField: '订单实付', amountGranularity: 'line', sourceValues: { orderNo: 'do-not-leak', phone: '13800000000' } } });
    await line({ id: 'LINE-B', batchId: 'B-B', warehouseId: 'WH-B', shopId: 'SHOP-B', goodsId: 'SU-B', amount: { sourceAmountCents: 5_000, sourceAmountField: '订单实付', amountGranularity: 'line' } });
    const packageAmount = { sourceAmountCents: 12_000, sourceAmountField: '包裹实付', amountGranularity: 'package' };
    await line({ id: 'PACKAGE-A', goodsId: 'SU-A', date: '2026-09-02', order: 'PK-MIXED', express: 'EXP-MIXED', amount: packageAmount });
    await line({ id: 'PACKAGE-B', goodsId: 'SU-B', date: '2026-09-02', order: 'PK-MIXED', express: 'EXP-MIXED', amount: packageAmount });
    const allocatedPackage = { sourceAmountCents: 9_000, sourceAmountField: '包裹实付', amountGranularity: 'package' };
    await line({ id: 'ALLOC-A', goodsId: 'SU-A', date: '2026-09-03', order: 'PK-ALLOC', express: 'EXP-ALLOC', amount: allocatedPackage });
    await line({ id: 'ALLOC-B', goodsId: 'SU-B', date: '2026-09-03', order: 'PK-ALLOC', express: 'EXP-ALLOC', amount: allocatedPackage });
    await db.database.prepare(`INSERT INTO outbound_line_remarks
      (line_id, updated_by, data_json, imported_allocation_cents, allocation_is_explicit)
      VALUES ('ALLOC-A', 'local-test', '{}', 4000, true), ('ALLOC-B', 'local-test', '{}', 5000, true)`).run();
    await line({ id: 'MISSING', date: '2026-09-04', amount: {} });
    await line({ id: 'CONFLICT', date: '2026-09-04', order: '', express: '', amount: { sourceAmountCents: 7_000, sourceAmountField: '包裹实付', amountGranularity: 'package' } });
    await line({ id: 'SUPERSEDED', quantity: 99, status: 'superseded', amount: { sourceAmountCents: 999_999, sourceAmountField: '订单实付', amountGranularity: 'line' } });
    await line({ id: 'DRAFT', batchId: 'B-DRAFT', quantity: 88, amount: { sourceAmountCents: 888_888, sourceAmountField: '订单实付', amountGranularity: 'line' } });
    return db;
  }

  it('keeps active confirmed outbound quantity while safely reporting missing, conflict and cross-goods package amount coverage', async () => {
    const db = await setup();
    const data = await getMcpOutboundSummary(db, {
      dateFrom: '2026-09-01', dateTo: '2026-09-30', granularity: 'day', groupBy: 'goods', sortBy: 'quantity', pageSize: 1
    });
    expect(data.metricBasis).toBe('confirmed_active_warehouse_outbound_imports');
    expect(data.sourceCoverage).toMatchObject({ status: 'observed_active_confirmed_imports', activeLineCount: 8, confirmedBatchCount: 2 });
    expect(data.summary).toEqual({ quantity: 9, importedAmountCents: null, knownAmountCents: 36_000 });
    expect(data.completeness).toMatchObject({ amount: {
      missingLineCount: 1, conflictLineCount: 1, unallocatedGoodsPackages: 1, amountComplete: false
    } });
    expect(data.groups.pagination).toMatchObject({ total: 2, page: 1, pageSize: 1, hasMore: true, nextPage: 2 });
    expect(data.trend.find((row) => row.periodStart === '2026-09-02')).toMatchObject({ quantity: 2, importedAmountCents: 12_000, knownAmountCents: 12_000 });
    const allGroups = await getMcpOutboundSummary(db, {
      dateFrom: '2026-09-01', dateTo: '2026-09-30', groupBy: 'goods', page: 2, pageSize: 100, sortBy: 'quantity'
    });
    expect(allGroups.groups.rows).toHaveLength(0);
  });

  it('loads all package peers before a goods filter and only exposes explicit package allocations to that filtered good', async () => {
    const db = await setup();
    const filtered = await getMcpOutboundSummary(db, {
      dateFrom: '2026-09-01', dateTo: '2026-09-30', goodsId: 'SU-B', groupBy: 'goods', pageSize: 100
    });
    expect(filtered.summary).toEqual({ quantity: 3, importedAmountCents: null, knownAmountCents: 10_000 });
    expect(filtered.completeness).toMatchObject({ amount: { unallocatedLineCount: 1, amountComplete: false } });
    expect(filtered.groups.rows).toEqual([expect.objectContaining({ id: 'SU-B', quantity: 3, importedAmountCents: null, knownAmountCents: 10_000 })]);
    const lines = await getMcpOutboundLines(db, { dateFrom: '2026-09-01', dateTo: '2026-09-30', goodsId: 'SU-B', pageSize: 100 });
    expect(lines.rows.find((row) => row.id === 'ALLOC-B')).toMatchObject({ importedAmountCents: 5000, amountStatus: 'included' });
    expect(lines.rows.find((row) => row.id === 'PACKAGE-B')).toMatchObject({ importedAmountCents: null, amountStatus: 'unallocated' });
  });

  it('keeps a complete multi-goods package in the whole-filter total while reporting its detail rows as unallocated', async () => {
    const db = await setup();
    const summary = await getMcpOutboundSummary(db, {
      dateFrom: '2026-09-02', dateTo: '2026-09-02', groupBy: 'goods', pageSize: 100
    });
    expect(summary.summary).toEqual({ quantity: 2, importedAmountCents: 12_000, knownAmountCents: 12_000 });
    expect(summary.completeness).toMatchObject({ amount: {
      amountComplete: true, includedLineCount: 0, unallocatedLineCount: 2, groupedAmountComplete: false
    } });
    const lines = await getMcpOutboundLines(db, { dateFrom: '2026-09-02', dateTo: '2026-09-02', pageSize: 100 });
    expect(lines.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'PACKAGE-A', importedAmountCents: null, amountStatus: 'package_shared' }),
      expect.objectContaining({ id: 'PACKAGE-B', importedAmountCents: null, amountStatus: 'package_shared' })
    ]));
  });

  it('drills into conflicts and shared packages without exposing source identities or changing report totals', async () => {
    const db=await setup();
    const query={dateFrom:'2026-09-01',dateTo:'2026-09-30',pageSize:1};
    const conflict=await getMcpOutboundLines(db,{...query,amountStatus:'conflict'});
    expect(conflict.pagination.total).toBe(1);
    expect(conflict.rows[0]).toMatchObject({id:'CONFLICT',amountIssueType:'missing_identity',amountStatus:'conflict'});
    expect(conflict.rows[0]!.amountIssueMessage).toContain('缺少订单号、快递单号');
    expect(conflict.rows[0]!.amountIssueMessage).not.toContain('已关联店铺');
    const first=await getMcpOutboundLines(db,{...query,amountStatus:'unallocated'});
    const next=await getMcpOutboundLines(db,{...query,amountStatus:'unallocated',page:2});
    expect(first.pagination).toMatchObject({total:2,hasMore:true});
    expect(first.rows[0]!.packageId).toMatch(/^[a-f0-9]{64}$/);
    expect(next.rows[0]!.packageId).toBe(first.rows[0]!.packageId);
    expect(first.rows[0]!.packagePeers).toHaveLength(2);
    expect(first.rows[0]!.packagePeers.every(peer=>peer.selected)).toBe(true);
    const restricted=await getMcpOutboundLines(db,{...query,goodsId:'SU-B',amountStatus:'unallocated'});
    expect(restricted.rows[0]!.packagePeers.some(peer=>!peer.selected)).toBe(true);
    expect(restricted.rows[0]!.amountIssueMessage).toContain('当前筛选范围之外');
    const pageOnly=await getMcpOutboundLines(db,{dateFrom:'2026-09-02',dateTo:'2026-09-02',pageSize:1});
    expect(pageOnly.rows[0]!.amountIssueMessage).toContain('本页未覆盖');
    expect(pageOnly.rows[0]!.importedAmountCents).toBeNull();
    const productRestricted=await getMcpOutboundLines(db,{...query,productId:'P-SU-B',amountStatus:'unallocated'});
    expect(productRestricted.rows.map(row=>row.id)).toEqual(restricted.rows.map(row=>row.id));
    expect(productRestricted.rows[0]!.packagePeers.some(peer=>!peer.selected)).toBe(true);
    const unknownProduct=await getMcpOutboundLines(db,{...query,productId:'unknown',amountStatus:'any'});
    expect(unknownProduct.pagination.total).toBe(0);
    for(const forbidden of ['orderNo','expressNo','sourceValues','private-a.xlsx','PK-MIXED']) expect(JSON.stringify(first)).not.toContain(forbidden);
    await expect(getMcpOutboundLines(db,{...query,amountStatus:'made-up'})).rejects.toMatchObject({code:'MCP_OUTBOUND_AMOUNT_STATUS_INVALID'});
  });

  it('provides bounded active identity filters and never returns source, order, contact, reconciliation or price fields', async () => {
    const db = await setup();
    await db.database.prepare("INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json) VALUES ('SU-A', NULL, 'DUPLICATE-SKU-A', '启用', '{\"name\":\"重复货品\"}')").run();
    await db.database.prepare("INSERT INTO warehouse_outbound_lines (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity, outbound_date, order_no, express_no, status, data_json) VALUES ('RENAMED-SHOP', 'B-A', 'WH-A', 'SHOP-A', 'SU-A', '旧店铺别名', 'SKU-A', 1, '2026-09-05', 'RENAMED', 'EXP-RENAMED', 'active', '{\"sourceAmountCents\":100,\"sourceAmountField\":\"订单实付\",\"amountGranularity\":\"line\"}')").run();
    const filters = await getMcpOutboundFilters(db, { dimension: 'shop', q: '晨', pageSize: 1 });
    expect(filters.rows).toEqual([{ id: 'SHOP-A', name: '晨光旗舰店', platform: '抖音' }]);
    const goods = await getMcpOutboundFilters(db, { dimension: 'goods', pageSize: 100 });
    expect(goods.rows.filter((row) => row.id === 'SU-A')).toEqual([{ id: 'SU-A', name: '货品甲', code: 'SKU-A' }]);
    const lines = await getMcpOutboundLines(db, { dateFrom: '2026-09-01', dateTo: '2026-09-30', pageSize: 100 });
    const serialized = JSON.stringify(lines);
    for (const forbidden of ['orderNo', 'express', 'sourceValues', 'rawFilename', 'phone', '13800000000', 'reconciled', 'price', 'cost', 'do-not-leak']) {
      expect(serialized.toLocaleLowerCase()).not.toContain(forbidden.toLocaleLowerCase());
    }
    expect(lines.rows.map((row) => row.id)).not.toContain('SUPERSEDED');
    expect(lines.rows.map((row) => row.id)).not.toContain('DRAFT');
  });

  it('rejects invalid required ranges and pagination instead of silently broadening a read', async () => {
    const db = await setup();
    await expect(getMcpOutboundSummary(db, { dateFrom: '2026-09-03', dateTo: '2026-09-01' })).rejects.toSatisfy(isMcpOutboundValidationError);
    await expect(getMcpOutboundLines(db, { dateFrom: '2026-09-01', dateTo: '2026-09-30', pageSize: 101 })).rejects.toSatisfy(isMcpOutboundValidationError);
    await expect(getMcpOutboundFilters(db, { dimension: 'personnel' })).rejects.toSatisfy(isMcpOutboundValidationError);
  });

  it('clips week bounds, keeps no-observed coverage explicit, ranks null amounts last, and exposes a one-line package amount', async () => {
    const db = await setup();
    await db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity, outbound_date, order_no, express_no, status, data_json)
      VALUES ('SINGLE-PACKAGE', 'B-A', 'WH-A', 'SHOP-A', 'SU-A', '晨光旗舰店', 'SKU-A', 1, '2026-09-03', 'PK-SINGLE', 'EXP-SINGLE', 'active', '{"sourceAmountCents":700,"sourceAmountField":"包裹实付","amountGranularity":"package"}')`).run();
    const week = await getMcpOutboundSummary(db, {
      dateFrom: '2026-09-02', dateTo: '2026-09-03', granularity: 'week', groupBy: 'goods', sortBy: 'importedAmountCents', sortDirection: 'asc', pageSize: 100
    });
    expect(week.trend).toEqual([expect.objectContaining({ periodStart: '2026-09-02', periodEnd: '2026-09-03' })]);
    expect(week.groups.sort).toEqual({ by: 'importedAmountCents', direction: 'asc', amountNullPolicy: 'rows_with_null_importedAmountCents_sort_last' });
    expect(week.groups.rows.at(-1)).toMatchObject({ importedAmountCents: null });
    const lines = await getMcpOutboundLines(db, { dateFrom: '2026-09-03', dateTo: '2026-09-03', pageSize: 100 });
    expect(lines.rows.find((row) => row.id === 'SINGLE-PACKAGE')).toMatchObject({ importedAmountCents: 700, amountStatus: 'included' });
    const empty = await getMcpOutboundSummary(db, { dateFrom: '2026-10-01', dateTo: '2026-10-01', pageSize: 100 });
    expect(empty.sourceCoverage).toMatchObject({ status: 'no_observed_rows', activeLineCount: 0, confirmedBatchCount: 0 });
  });

  it('marks an empty filters directory as no observed rows', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-mcp-outbound-empty-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'outbound')) });
    apps.push(app);
    const filters = await getMcpOutboundFilters(app.locals.stagingDatabase as StagingDatabase, { dimension: 'warehouse', pageSize: 100 });
    expect(filters).toMatchObject({ rows: [], sourceCoverage: { status: 'no_observed_rows', activeLineCount: 0, confirmedBatchCount: 0 } });
  });

  it('returns stable unlinked group IDs that can be used as selectors', async () => {
    const db = await setup();
    await db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity, outbound_date, order_no, express_no, status, data_json)
      VALUES ('UNLINKED', 'B-A', 'WH-A', NULL, NULL, '历史原始店铺', '历史原始货品', 3, '2026-09-06', 'UNLINKED', 'EXP-UNLINKED', 'active', '{"sourceAmountCents":300,"sourceAmountField":"订单实付","amountGranularity":"line"}')`).run();
    const platform = await getMcpOutboundSummary(db, { dateFrom: '2026-09-06', dateTo: '2026-09-06', groupBy: 'platform', pageSize: 100 });
    expect(platform.groups.rows).toEqual([expect.objectContaining({ id: '__unlinked__', name: '未分类平台', quantity: 3 })]);
    const filtered = await getMcpOutboundSummary(db, { dateFrom: '2026-09-06', dateTo: '2026-09-06', platform: '__unlinked__', groupBy: 'platform', pageSize: 100 });
    expect(filtered.summary.quantity).toBe(3);
    const goods = await getMcpOutboundSummary(db, { dateFrom: '2026-09-06', dateTo: '2026-09-06', goodsId: '__unlinked__', groupBy: 'goods', pageSize: 100 });
    const shops = await getMcpOutboundSummary(db, { dateFrom: '2026-09-06', dateTo: '2026-09-06', shopId: '__unlinked__', groupBy: 'shop', pageSize: 100 });
    expect(goods.groups.rows).toEqual([expect.objectContaining({ id: '__unlinked__', name: '未关联货品', quantity: 3 })]);
    expect(shops.groups.rows).toEqual([expect.objectContaining({ id: '__unlinked__', name: '未关联店铺', quantity: 3 })]);
  });

  it('reads a day or selected goods from a 100k-row month and pages the month without loading all source rows', async () => {
    const db = await setup();
    await db.query(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      SELECT 'BULK-' || n, 'B-A', 'WH-A', 'SHOP-A', 'SU-A', '验收店', 'SKU-A', 1,
        '2026-09-' || lpad(((n % 28) + 1)::text, 2, '0'), 'ORDER-' || n, 'order-' || n, 'EXP-' || n,
        'active', '{"sourceAmountCents":100,"sourceAmountField":"实付","amountGranularity":"line"}'::jsonb
      FROM generate_series(1, 100000) n`);
    const day = await getMcpOutboundSummary(db, { dateFrom: '2026-09-28', dateTo: '2026-09-28', warehouseId: 'WH-A' });
    expect(day.summary).toEqual({ quantity: 3571, knownAmountCents: 357100, importedAmountCents: 357100 });
    const goods = await getMcpOutboundSummary(db, { dateFrom: '2026-09-01', dateTo: '2026-09-30', goodsId: 'SU-B' });
    expect(goods.summary.quantity).toBe(3);
    const first = await getMcpOutboundLines(db, { dateFrom: '2026-09-01', dateTo: '2026-09-30', pageSize: 10 });
    const second = await getMcpOutboundLines(db, { dateFrom: '2026-09-01', dateTo: '2026-09-30', pageSize: 10, page: 2 });
    expect(first.pagination.total).toBeGreaterThan(100000);
    expect(first.rows).toHaveLength(10);
    expect(second.rows).toHaveLength(10);
    expect(new Set([...first.rows, ...second.rows].map((row) => row.id)).size).toBe(20);
    expect(first.completeness.scope).toBe('returned_page_with_package_context');
    expect(first.sourceCoverage.reportReadiness).toMatchObject({ formalReportEligible: false, expectedWarehouseDates: null, zeroActivityConfirmed: false });
  });

  it('keeps cross-day, cross-goods and normalized package peers when selecting a single day', async () => {
    const db = await setup();
    await db.query(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, express_no, status, data_json)
      VALUES ('CROSS-A', 'B-A', 'WH-A', 'SHOP-A', 'SU-A', '验收店', 'SKU-A', 1, '2026-09-29', ' ＣＲＯＳＳ ', ' ＥＸＰ ', 'active',
        '{"sourceAmountCents":1000,"sourceAmountField":"实付","amountGranularity":"package"}'),
        ('CROSS-B', 'B-A', 'WH-A', 'SHOP-A', 'SU-B', '验收店', 'SKU-B', 1, '2026-09-30', 'cross', 'exp', 'active',
        '{"sourceAmountCents":2000,"sourceAmountField":"实付","amountGranularity":"package"}')`);
    const day = await getMcpOutboundSummary(db, { dateFrom: '2026-09-29', dateTo: '2026-09-29', goodsId: 'SU-A' });
    expect(day.summary).toEqual({ quantity: 1, knownAmountCents: 0, importedAmountCents: null });
    const lines = await getMcpOutboundLines(db, { dateFrom: '2026-09-29', dateTo: '2026-09-30', pageSize: 1 });
    expect(lines.rows).toEqual([expect.objectContaining({ id: 'CROSS-B', importedAmountCents: null, amountStatus: 'conflict' })]);
  });

  it('isolates warehouse reads while blocking affected, unknown and global scopes, and keeps revision protection', async () => {
    const db = await setup();
    await db.query(`INSERT INTO warehouse_outbound_import_batches
      (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
      VALUES ('FAILED-B', 'WH-B', '验收失败.xlsx', 'test', 'reconciling', 1, '{}', '{"summary":{"processing":{"stage":"failed"}}}')`);
    const guard = { requireSettledOutbound: true, allowWarehouseIsolation: true };
    const read = () => getMcpOutboundSummary(db, { dateFrom: '2026-09-01', dateTo: '2026-09-30', warehouseId: 'WH-A' });
    const result = await consistentExternalRead(db, { warehouseId: 'WH-A' }, read, guard);
    expect(result.data.summary.quantity).toBeGreaterThan(0);
    await expect(consistentExternalRead(db, { warehouseId: 'WH-B' }, read, guard)).rejects.toMatchObject({ code: 'EXTERNAL_SALES_RECONCILIATION_PENDING' });
    await expect(consistentExternalRead(db, {}, read, guard)).rejects.toMatchObject({ code: 'EXTERNAL_SALES_RECONCILIATION_PENDING' });
    await expect(consistentExternalRead(db, { warehouseId: 'WH-A' }, read, { requireSettledOutbound: true })).rejects.toMatchObject({ code: 'EXTERNAL_SALES_RECONCILIATION_PENDING' });
    const tasks = await listOutboundImportTasks(db);
    expect(tasks.batches).toContainEqual(expect.objectContaining({ batchId: 'FAILED-B', taskState: 'needs_attention', reason: expect.stringContaining('后台对账失败') }));
    await db.query("UPDATE warehouse_outbound_lines SET quantity = quantity + 1 WHERE id = 'PACKAGE-A'");
    await expect(consistentExternalRead(db, { warehouseId: 'WH-A', dataRevision: result.dataRevision }, read, guard)).rejects.toMatchObject({ code: 'EXTERNAL_DATA_REVISION_CHANGED' });
  });
  it('names only the missing identity fields without returning their source values',async()=>{
    const db=await setup();
    await db.database.prepare("UPDATE warehouse_outbound_lines SET shop_id=NULL,order_no='synthetic-order',express_no='synthetic-express' WHERE id='CONFLICT'").run();
    const result=await getMcpOutboundLines(db,{dateFrom:'2026-09-01',dateTo:'2026-09-30',amountStatus:'conflict'});
    const row=result.rows.find(row=>row.id==='CONFLICT')!;
    expect(row.amountIssueMessage).toContain('缺少已关联店铺');
    expect(row.amountIssueMessage).not.toMatch(/订单号|快递单号|synthetic/);
    expect(row.importedAmountCents).toBeNull();
  });

});
