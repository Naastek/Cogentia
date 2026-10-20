import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { reconcileSalesOrder, type SalesOrderKey } from '../src/workflows/salesData/reconciliation.js';
import { reaggregateShopMappingCorrection } from '../src/workflows/salesData/shopMappingCorrection.js';
import { correctWarehouseShopHistory } from '../src/workflows/warehouseShopCorrection.js';
import { normalizeLookupValue } from '../src/workflows/warehouseShopResolution.js';
import { createRefundDraft } from '../src/workflows/salesData/refunds.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const oldKey: SalesOrderKey = { platform: '抖音', shopId: 'SHOP-CORRECT-OLD', orderNo: 'ORDER-SHOP-CORRECT' };
const newKey: SalesOrderKey = { ...oldKey, shopId: 'SHOP-CORRECT-NEW' };

describe('shop mapping correction sales reconciliation', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
  });

  async function setup() {
    const app = await createApp({ databaseUrl: await testDatabaseUrl(randomUUID()), futureWriteApisEnabled: true });
    apps.push(app);
    const db = app.locals.stagingDatabase as StagingDatabase;
    await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-CORRECT', '纠正测试仓', '启用', '{}')").run();
    for (const [id, name] of [['SHOP-CORRECT-OLD', '旧店铺'], ['SHOP-CORRECT-NEW', '新店铺']]) {
      await db.database.prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
        VALUES (?, '抖音', '抖音', ?, '启用', ?)`).run(id, name, JSON.stringify({ id, platform: '抖音', shop: name, shopType: 'self_operated' }));
    }
    await db.database.prepare("INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES ('P-CORRECT', 'P-CORRECT', '测试货品', '启用', '{}')").run();
    await db.database.prepare("INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES ('SU-CORRECT', 'P-CORRECT', 'SU-CORRECT', '启用', '{}')").run();
    await db.database.prepare(`INSERT INTO warehouse_outbound_import_batches
      (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
      VALUES ('OBI-CORRECT', 'WH-CORRECT', 'test.xlsx', 'runjia_chuzhou', 'confirmed', 1, '{}', '{}')`).run();
    await db.database.prepare(`INSERT INTO warehouse_outbound_lines
      (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, quantity,
       outbound_date, order_no, normalized_order_no, express_no, status, data_json)
      VALUES ('OBL-CORRECT', 'OBI-CORRECT', 'WH-CORRECT', 'SHOP-CORRECT-OLD', 'SU-CORRECT', '旧店铺',
       'SU-CORRECT', 1, '2026-06-11', 'ORDER-SHOP-CORRECT', 'order-shop-correct', 'EXP-CORRECT', 'active', ?)`).run(
      JSON.stringify({ sourceAmountCents: 1000, sourceAmountField: '货品成交总价', amountGranularity: 'line' })
    );
    await db.database.prepare(`INSERT INTO platform_orders
      (id, platform, shop_id, order_no, normalized_order_no, source_version, status, data_json)
      VALUES ('PO-CORRECT', '抖音', 'SHOP-CORRECT-OLD', 'ORDER-SHOP-CORRECT', 'order-shop-correct', 1, 'active', ?)`).run(
      JSON.stringify({ id: 'PO-CORRECT', platform: '抖音', shopId: 'SHOP-CORRECT-OLD', orderNo: oldKey.orderNo,
        paidDate: '2026-06-10', settlementMonth: '2026-06', amountCents: 1000, sourceVersion: 1, status: 'active' })
    );
    expect((await reconcileSalesOrder(db, oldKey, { name: '测试操作员' })).status).toBe('posted');
    await db.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
      VALUES ('MC-CORRECT', '2026-06', 1, '已锁账', '{}', '{}')`).run();
    return db;
  }

  async function correct(db: StagingDatabase) {
    return db.transaction(async () => {
      const transaction = await db.query<{ id: string }>('SELECT txid_current()::text AS id');
      const correctionId = `WSC-${randomUUID()}`;
      const ledger = { transactionId: transaction.rows[0]!.id, orders: [oldKey, newKey],
        lines: [{ id: 'OBL-CORRECT', oldShopId: oldKey.shopId, newShopId: newKey.shopId }] };
      await db.database.prepare(`INSERT INTO warehouse_shop_corrections
        (id, warehouse_id, operator, data_json) VALUES (?, 'WH-CORRECT', '测试操作员', ?)`).run(correctionId, JSON.stringify(ledger));
      await db.database.prepare("UPDATE warehouse_outbound_lines SET shop_id = 'SHOP-CORRECT-NEW' WHERE id = 'OBL-CORRECT'").run();
      return reaggregateShopMappingCorrection(db, correctionId, [oldKey, newKey], '测试操作员');
    });
  }

  it('recalculates both identities in the locked month without changing platform source facts', async () => {
    const db = await setup();
    const results = await correct(db);
    expect(results.map((result) => [result.shopId, result.status])).toEqual([
      ['SHOP-CORRECT-NEW', 'waiting_platform'], ['SHOP-CORRECT-OLD', 'waiting_outbound']
    ].sort((left, right) => String(left[0]).localeCompare(String(right[0]))));
    const oldPosting = await db.database.prepare(`SELECT posted.status FROM posted_sales_lines posted
      JOIN staged_sales_orders staged ON staged.id = posted.staged_order_id
      WHERE staged.shop_id = 'SHOP-CORRECT-OLD' ORDER BY posted.created_at LIMIT 1`).get() as { status: string };
    expect(oldPosting.status).toBe('superseded');
    expect(await db.database.prepare("SELECT shop_id, status FROM platform_orders WHERE id = 'PO-CORRECT'").get())
      .toEqual({ shop_id: 'SHOP-CORRECT-OLD', status: 'active' });
  });

  it('keeps historical month-close records immutable during an audited shop correction', async () => {
    const db = await setup();
    await db.database.prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
      VALUES ('SNAP-CORRECT', '2026-06', 1, 'month_close', '{"id":"SNAP-CORRECT","locked":true}')`).run();
    const beforeBatch = await db.database.prepare("SELECT data_json, locked, status FROM month_close_batches WHERE id = 'MC-CORRECT'").get();
    const beforeSnapshot = await db.database.prepare("SELECT data_json, locked FROM month_close_snapshots WHERE id = 'SNAP-CORRECT'").get();
    await db.transaction(async () => {
      await correctWarehouseShopHistory(db, 'WH-CORRECT', [{
        normalizedSourceShopValue: normalizeLookupValue('旧店铺'), shopId: 'SHOP-CORRECT-NEW'
      }], '测试操作员');
    });
    // The correction ledger keeps the original evidence, but the historical
    // month-close batch/snapshot rows themselves must remain byte-for-byte intact.
    expect(await db.database.prepare("SELECT data_json, locked, status FROM month_close_batches WHERE id = 'MC-CORRECT'").get())
      .toEqual(beforeBatch);
    expect(await db.database.prepare("SELECT data_json, locked FROM month_close_snapshots WHERE id = 'SNAP-CORRECT'").get())
      .toEqual(beforeSnapshot);
    const ledger = await db.database.prepare('SELECT data_json FROM warehouse_shop_corrections').all() as Array<{ data_json: string }>;
    expect(ledger.length).toBeGreaterThan(0);
    expect(ledger[0]!.data_json).toContain('MC-CORRECT');
  });

  it('rolls back the outbound correction when a posted order has a refund reference', async () => {
    const db = await setup();
    const posting = await db.database.prepare(`SELECT staged.id FROM staged_sales_orders staged
      JOIN posted_sales_lines posted ON posted.staged_order_id = staged.id AND posted.status = 'active'
      WHERE staged.shop_id = 'SHOP-CORRECT-OLD' LIMIT 1`).get() as { id: string };
    await db.database.prepare(`INSERT INTO sales_refund_records (id, posted_order_id, status, data_json)
      VALUES ('SRR-CORRECT', ?, 'draft', '{}')`).run(posting.id);
    await expect(correct(db)).rejects.toMatchObject({ code: 'SHOP_MAPPING_CORRECTION_REFUND_CONFLICT', statusCode: 409 });
    expect(await db.database.prepare("SELECT shop_id FROM warehouse_outbound_lines WHERE id = 'OBL-CORRECT'").get())
      .toEqual({ shop_id: 'SHOP-CORRECT-OLD' });
    expect(await db.database.prepare('SELECT COUNT(*) AS count FROM warehouse_shop_corrections').get()).toEqual({ count: 0 });
  });

  it('rejects a partial order list before changing a locked posting', async () => {
    const db = await setup();
    await expect(db.transaction(async () => {
      const transaction = await db.query<{ id: string }>('SELECT txid_current()::text AS id');
      const ledger = { transactionId: transaction.rows[0]!.id, orders: [oldKey, newKey],
        lines: [{ id: 'OBL-CORRECT', oldShopId: oldKey.shopId, newShopId: newKey.shopId }] };
      await db.database.prepare(`INSERT INTO warehouse_shop_corrections
        (id, warehouse_id, operator, data_json) VALUES ('WSC-PARTIAL', 'WH-CORRECT', '测试操作员', ?)`).run(JSON.stringify(ledger));
      await db.database.prepare("UPDATE warehouse_outbound_lines SET shop_id = 'SHOP-CORRECT-NEW' WHERE id = 'OBL-CORRECT'").run();
      await reaggregateShopMappingCorrection(db, 'WSC-PARTIAL', [newKey], '测试操作员');
    })).rejects.toMatchObject({ code: 'SHOP_MAPPING_CORRECTION_LEDGER_INVALID', statusCode: 409 });
    expect(await db.database.prepare("SELECT shop_id FROM warehouse_outbound_lines WHERE id = 'OBL-CORRECT'").get())
      .toEqual({ shop_id: 'SHOP-CORRECT-OLD' });
  });

  it('rolls back when a previously posted shop has since changed settlement type', async () => {
    const db = await setup();
    await db.database.prepare(`UPDATE platform_shops SET data_json = data_json || '{"shopType":"dealer"}'::jsonb
      WHERE id = 'SHOP-CORRECT-OLD'`).run();
    await expect(correct(db)).rejects.toMatchObject({ code: 'SHOP_MAPPING_CORRECTION_SHOP_TYPE_CHANGED', statusCode: 409 });
    expect(await db.database.prepare("SELECT shop_id FROM warehouse_outbound_lines WHERE id = 'OBL-CORRECT'").get())
      .toEqual({ shop_id: 'SHOP-CORRECT-OLD' });
    expect(await db.database.prepare("SELECT COUNT(*) AS count FROM posted_sales_lines WHERE status = 'active'").get())
      .toEqual({ count: 1 });
  });

  it('waits for the sales-order lock and rejects a refund draft after its posted line is superseded', async () => {
    const db = await setup();
    const posted = await db.database.prepare(`SELECT posted.id AS line_id, staged.id AS order_id
      FROM posted_sales_lines posted JOIN staged_sales_orders staged ON staged.id = posted.staged_order_id
      WHERE posted.status = 'active' AND staged.shop_id = 'SHOP-CORRECT-OLD' LIMIT 1`)
      .get() as { line_id: string; order_id: string };
    let release!: () => void;
    let acquired!: () => void;
    const releaseGate = new Promise<void>((resolve) => { release = resolve; });
    const acquiredGate = new Promise<void>((resolve) => { acquired = resolve; });
    const holder = db.transaction(async () => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `sales-reconciliation:${oldKey.platform}:${oldKey.shopId}:${oldKey.orderNo.toLocaleLowerCase()}`
      ]);
      acquired();
      await releaseGate;
      await db.database.prepare(`UPDATE posted_sales_lines SET status = 'superseded',
        data_json = data_json || '{"status":"superseded"}'::jsonb WHERE id = ?`).run(posted.line_id);
    });
    await acquiredGate;
    const pending = createRefundDraft(db, {
      postedOrderId: posted.order_id, refundType: 'refund_only', handler: '测试操作员', notes: '并发验证',
      lines: [{ postedSalesLineId: posted.line_id, refundAmountCents: 100, returnQuantity: 0 }]
    }, { name: '测试操作员' }).then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }));
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const row = await db.query<{ waiting: boolean }>(`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock' AND wait_event = 'advisory'
        ) AS waiting`);
        if (row.rows[0]?.waiting) { blocked = true; break; }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(blocked).toBe(true);
    } finally {
      release();
      await holder;
    }
    const result = await pending;
    expect(result.error).toMatchObject({ code: 'SALES_REFUND_ORDER_NOT_POSTED', statusCode: 409 });
    expect(await db.database.prepare('SELECT COUNT(*) AS count FROM sales_refund_records').get()).toEqual({ count: 0 });
  });
});
