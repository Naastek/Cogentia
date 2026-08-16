import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { parseOutboundWorkbookBuffer, type WarehouseOutboundImportSettings } from '../src/workflows/outboundXlsx.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'update-runjia-amount-mapping.mjs');

function workbookWithDistinctAmountColumns() {
  const headers = ['订单编号', '出库单编号', '原始子订单号', '店铺', '货品编号', '货品名称', '货品数量', '原始单号', '物流单号', '付款时间', '发货时间', '货品成交总价', '订单支付金额', '收货地区'];
  const values = ['SYSTEM-001', 'CK-001', 'SUB-001', '测试店铺', 'SKU-001', '鹰嘴豆粉', 2, 'ORDER-001', 'EXP-001', '2026-03-29 08:00:00', '2026-03-29 09:00:00', 44, 176, '安徽省 滁州市 琅琊区'];
  const cells = (row: Array<string | number>, rowNo: number) => row.map((value, index) => {
    const column = String.fromCharCode(65 + index);
    return typeof value === 'number'
      ? `<c r="${column}${rowNo}"><v>${value}</v></c>`
      : `<c r="${column}${rowNo}" t="inlineStr"><is><t>${value}</t></is></c>`;
  }).join('');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="原档" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${cells(headers, 1)}</row><row r="2">${cells(values, 2)}</row></sheetData></worksheet>`)
  };
  return Buffer.from(zipSync(files));
}

function settings(salesAmount: string): WarehouseOutboundImportSettings {
  return {
    templateType: 'runjia_chuzhou',
    sheetName: '原档',
    fields: {
      systemOrderNo: '订单编号', sourceDocumentNo: '出库单编号', sourceSubOrderNo: '原始子订单号',
      shopName: '店铺', skuCode: '货品编号', productName: '货品名称', quantity: '货品数量',
      orderNo: '原始单号', expressNo: '物流单号', paidAt: '付款时间', shippedAt: '发货时间',
      salesAmount, shippingAddress: '收货地区', shippingProvince: '', shippingCity: '', shippingDistrict: ''
    }
  };
}

describe('Runjia configured amount mapping', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('uses the saved system-field mapping instead of a parser-fixed amount column', () => {
    const workbook = workbookWithDistinctAmountColumns();
    const paymentSettings = settings('订单支付金额');
    const goodsTotalSettings = settings('货品成交总价');

    const payment = parseOutboundWorkbookBuffer(workbook, '润佳出库.xlsx', {}, paymentSettings, {
      sheetName: '原档', headerRow: 1, fields: paymentSettings.fields
    });
    const goodsTotal = parseOutboundWorkbookBuffer(workbook, '润佳出库.xlsx', {}, goodsTotalSettings, {
      sheetName: '原档', headerRow: 1, fields: goodsTotalSettings.fields
    });

    expect(payment.rows[0]).toMatchObject({ salesAmount: '176', systemOrderNo: 'SYSTEM-001', sourceSubOrderNo: 'SUB-001' });
    expect(goodsTotal.rows[0]).toMatchObject({ salesAmount: '44', systemOrderNo: 'SYSTEM-001', sourceSubOrderNo: 'SUB-001' });
  });

  it('plans the still-active old rule when a newer version for the same date is archived', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-runjia-mapping-'));
    dirs.push(dir);
    const databaseUrl = await testDatabaseUrl(join(dir, 'runjia-mapping.sqlite'));
    const db = openStagingDatabase(databaseUrl);
    await runMigrations(db);
    await db.database.prepare(
      `INSERT INTO warehouses (id, name, status, data_json)
       VALUES ('WH-AH-CZ', '安徽滁州润佳', 'active', '{}')`
    ).run();
    const template = {
      id: 'IT-RUNJIA-V1', templateKey: 'IT-RUNJIA', version: 1, name: '润佳出库', importKind: 'outbound',
      legacyTemplateType: 'runjia_chuzhou', sourceFilename: '润佳.xlsx', sheetName: 'Sheet1', headerRow: 1,
      columns: ['订单编号', '原始单号', '原始子订单号', '货品编号', '订单支付金额'],
      fields: { systemOrderNo: '订单编号', sourceSubOrderNo: '原始子订单号', skuCode: '货品编号', orderNo: '订单编号', salesAmount: '订单支付金额' }
    };
    await db.database.prepare(
      `INSERT INTO import_template_versions
       (id, template_key, version_no, name, import_kind, status, source_filename, sheet_name, header_row, data_json, created_by)
       VALUES ('IT-RUNJIA-V1', 'IT-RUNJIA', 1, '润佳出库', 'outbound', 'active', '润佳.xlsx', 'Sheet1', 1, ?, 'test')`
    ).run(JSON.stringify(template));
    await db.database.prepare(
      `INSERT INTO warehouse_import_template_bindings
       (warehouse_id, import_kind, template_id, binding_version, updated_by)
       VALUES ('WH-AH-CZ', 'outbound', 'IT-RUNJIA-V1', 1, 'test')`
    ).run();
    await db.database.prepare(
      `INSERT INTO warehouse_sales_rules
       (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json)
       VALUES
       ('WSR-ACTIVE-OLD', 'WH-AH-CZ', 'runjia_chuzhou', '货品成交总价', 'package', '2026-01-01', 1, 'active', ?),
       ('WSR-ARCHIVED-NEW', 'WH-AH-CZ', 'runjia_chuzhou', '订单支付金额', 'package', '2026-01-01', 2, 'archived', ?)`
    ).run(
      JSON.stringify({ id: 'WSR-ACTIVE-OLD', amountField: '货品成交总价' }),
      JSON.stringify({ id: 'WSR-ARCHIVED-NEW', amountField: '订单支付金额' })
    );
    await db.close();

    const output = execFileSync(process.execPath, [scriptPath], {
      encoding: 'utf8', env: { ...process.env, DATABASE_URL: databaseUrl }
    });
    expect(output).toContain('WSR-ACTIVE-OLD');
    expect(output).toContain('"previousOrderField": "订单编号"');
    expect(output).toContain('"nextOrderField": "原始单号"');
    expect(output).not.toContain('"status": "already-current"');
  });
});
