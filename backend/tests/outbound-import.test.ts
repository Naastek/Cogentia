import { cleanupTestDatabases, testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { zipSync, strToU8, unzipSync, strFromU8 } from 'fflate';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { captureOutboundReconciliationSnapshot, getOutboundReconciliationSummary, confirmOutboundImport, getOutboundDashboardSummary, identifyWarehouseFromFilename, listOutboundDashboardProduct, listOutboundDashboardShopProduct, listOutboundDashboardShopSku, listOutboundDashboardSku, normalizeLookupValue, queueOutboundImportConfirmation, resumeOutboundImportConfirmations, scheduleOutboundImportConfirmation } from '../src/workflows/outboundImport.js';
import { hydrateOutboundLineSources, readOutboundSourceRows } from '../src/workflows/outboundSourceStorage.js';
import { appendOutboundSourceFileAttempt, archiveOutboundSourceFile } from '../src/workflows/outboundSourceFiles.js';
import { saveOutboundAmountAllocations } from '../src/workflows/outboundReconciliation.js';
import { reaggregateAffectedOrders } from '../src/workflows/salesData/reconciliation.js';
import { SALES_REGION_DATASET_VERSION } from '../src/workflows/salesRegions.js';
import { inspectOutboundWorkbookBuffer, OUTBOUND_WORKBOOK_UPLOAD_LIMITS, parseOutboundWorkbookBuffer, parseOutboundWorkbookFile, type StandardOutboundImportRow, type WarehouseOutboundImportSettings } from '../src/workflows/outboundXlsx.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
type TestApp = Awaited<ReturnType<typeof createApp>>;
let fixtureDir = '';
let runjiaFixture = '';
let jingfaFixture = '';
type WorksheetFixtureCell = string | number | null | undefined | {
    numericText: string;
};
function numericTextCell(value: string) {
    return { numericText: value };
}
function isNumericTextCell(value: unknown): value is {
    numericText: string;
} {
    return Boolean(value && typeof value === 'object' && 'numericText' in value);
}
function xmlEscape(value: unknown) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}
function columnName(index: number) {
    let value = index + 1;
    let name = '';
    while (value > 0) {
        const modulo = (value - 1) % 26;
        name = String.fromCharCode(65 + modulo) + name;
        value = Math.floor((value - modulo) / 26);
    }
    return name;
}
function worksheetXml(rows: WorksheetFixtureCell[][]) {
    const rowXml = rows
        .map((row, rowIndex) => {
        const rowNumber = rowIndex + 1;
        const cells = row
            .map((cell, cellIndex) => {
            const ref = `${columnName(cellIndex)}${rowNumber}`;
            if (isNumericTextCell(cell)) {
                return `<c r="${ref}"><v>${xmlEscape(cell.numericText)}</v></c>`;
            }
            if (typeof cell === 'number') {
                return `<c r="${ref}"><v>${cell}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(cell)}</t></is></c>`;
        })
            .join('');
        return `<row r="${rowNumber}">${cells}</row>`;
    })
        .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXml}</sheetData>
</worksheet>`;
}
function writeWorkbook(path: string, rows: WorksheetFixtureCell[][], options: {
    date1904?: boolean;
    singleQuotedWorksheet?: boolean;
    worksheetBeforeSheetData?: string;
    worksheetPaddingBytes?: number;
} = {}) {
    mkdirSync(dirname(path), { recursive: true });
    const workbookProperties = options.date1904 ? '<workbookPr date1904="1"/>' : '';
    const files: Record<string, Uint8Array> = {
        '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`),
        '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
        'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  ${workbookProperties}
  <sheets><sheet name="原档" sheetId="1" r:id="rId1"/></sheets>
</workbook>`),
        'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`),
        'xl/worksheets/sheet1.xml': strToU8(`${(options.singleQuotedWorksheet ? worksheetXml(rows).replace(/="([^"]*)"/g, "='$1'") : worksheetXml(rows)).replace('<sheetData>', `${options.worksheetBeforeSheetData ?? ''}<sheetData>`)}${' '.repeat(options.worksheetPaddingBytes ?? 0)}`)
    };
    writeFileSync(path, zipSync(files));
}
function writeWorkbookSheets(path: string, sheets: Array<{ name: string; rows: WorksheetFixtureCell[][] }>) {
    mkdirSync(dirname(path), { recursive: true });
    const files: Record<string, Uint8Array> = {
        '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
</Types>`),
        '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
        'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheets.map((sheet, index) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>
</workbook>`),
        'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}
</Relationships>`)
    };
    for (const [index, sheet] of sheets.entries()) {
        files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(worksheetXml(sheet.rows));
    }
    writeFileSync(path, zipSync(files));
}
function zipWithDeclaredInflatedSize(uncompressedSize: number) {
    const filename = Buffer.from('xl/worksheets/sheet1.xml');
    const localHeader = Buffer.alloc(30 + filename.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(0, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(filename.length, 26);
    localHeader.writeUInt16LE(0, 28);
    filename.copy(localHeader, 30);
    const centralDirectory = Buffer.alloc(46 + filename.length);
    centralDirectory.writeUInt32LE(0x02014b50, 0);
    centralDirectory.writeUInt16LE(20, 4);
    centralDirectory.writeUInt16LE(20, 6);
    centralDirectory.writeUInt16LE(0, 8);
    centralDirectory.writeUInt16LE(0, 10);
    centralDirectory.writeUInt32LE(0, 16);
    centralDirectory.writeUInt32LE(0, 20);
    centralDirectory.writeUInt32LE(uncompressedSize, 24);
    centralDirectory.writeUInt16LE(filename.length, 28);
    centralDirectory.writeUInt16LE(0, 30);
    centralDirectory.writeUInt16LE(0, 32);
    centralDirectory.writeUInt32LE(0, 42);
    filename.copy(centralDirectory, 46);
    const endOfCentralDirectory = Buffer.alloc(22);
    endOfCentralDirectory.writeUInt32LE(0x06054b50, 0);
    endOfCentralDirectory.writeUInt16LE(1, 8);
    endOfCentralDirectory.writeUInt16LE(1, 10);
    endOfCentralDirectory.writeUInt32LE(centralDirectory.length, 12);
    endOfCentralDirectory.writeUInt32LE(localHeader.length, 16);
    return Buffer.concat([localHeader, centralDirectory, endOfCentralDirectory]);
}
function understateCentralDirectoryInflatedSize(bytes: Uint8Array, declaredSize: number) {
    const tampered = Buffer.from(bytes);
    const endOfCentralDirectory = tampered.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const centralDirectoryOffset = tampered.readUInt32LE(endOfCentralDirectory + 16);
    const entryCount = tampered.readUInt16LE(endOfCentralDirectory + 10);
    let offset = centralDirectoryOffset;
    for (let index = 0; index < entryCount; index += 1) {
        if (tampered.readUInt32LE(offset) !== 0x02014b50) throw new Error('invalid test zip');
        tampered.writeUInt32LE(declaredSize, offset + 24);
        offset += 46 + tampered.readUInt16LE(offset + 28) + tampered.readUInt16LE(offset + 30) + tampered.readUInt16LE(offset + 32);
    }
    return tampered;
}
function zipWithMismatchedEntryCounts() {
    const filename = Buffer.from('xl/workbook.xml');
    const localHeader = Buffer.alloc(30 + filename.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(0, 18);
    localHeader.writeUInt32LE(0, 22);
    localHeader.writeUInt16LE(filename.length, 26);
    localHeader.writeUInt16LE(0, 28);
    filename.copy(localHeader, 30);
    const centralDirectory = Buffer.alloc(46 + filename.length);
    centralDirectory.writeUInt32LE(0x02014b50, 0);
    centralDirectory.writeUInt16LE(20, 4);
    centralDirectory.writeUInt16LE(20, 6);
    centralDirectory.writeUInt16LE(0, 8);
    centralDirectory.writeUInt16LE(0, 10);
    centralDirectory.writeUInt32LE(0, 16);
    centralDirectory.writeUInt32LE(0, 20);
    centralDirectory.writeUInt32LE(0, 24);
    centralDirectory.writeUInt16LE(filename.length, 28);
    centralDirectory.writeUInt16LE(0, 30);
    centralDirectory.writeUInt16LE(0, 32);
    centralDirectory.writeUInt32LE(0, 42);
    filename.copy(centralDirectory, 46);
    const endOfCentralDirectory = Buffer.alloc(22);
    endOfCentralDirectory.writeUInt32LE(0x06054b50, 0);
    endOfCentralDirectory.writeUInt16LE(2, 8);
    endOfCentralDirectory.writeUInt16LE(1, 10);
    endOfCentralDirectory.writeUInt32LE(centralDirectory.length, 12);
    endOfCentralDirectory.writeUInt32LE(localHeader.length, 16);
    return Buffer.concat([localHeader, centralDirectory, endOfCentralDirectory]);
}
function ensureFixtures() {
    writeWorkbook(runjiaFixture, [
        ['订单编号', '出库单编号', '原始子订单号', '原始单号', '仓库', '店铺', '商家编码', '货品编号', '货品名称', '规格名称', '货品数量', '货品成交总价', '订单支付金额', '收件人', '收货地区', '收货地址', '物流单号', '付款时间', '发货时间'],
        ['A-SYSTEM-1', 'CK-A-1', 'A-SUB-1', 'A-ORDER-1', '安徽滁州润佳仓', '测试旗舰店', 'MERCHANT-1', 'SKU-COMBO', '组合装测试品', '组合规格', 3, 99, 99, '合成收件人', '合成地区', '合成地址', 'EXP-A-1', '2026-06-01 10:00:00', '2026-06-02 09:00:00'],
        ['A-SYSTEM-2', 'CK-A-2', 'A-SUB-2', 'A-ORDER-2', '安徽滁州润佳仓', '测试旗舰店', 'MERCHANT-2', 'SKU-MISSING', '未匹配编码测试品', '单品规格', 1, 10, 10, '合成收件人', '合成地区', '合成地址', 'EXP-A-2', '2026-06-01 11:00:00', '2026-06-02 10:00:00'],
        ['A-SYSTEM-3', 'CK-A-3', 'A-SUB-3', 'A-ORDER-3', '安徽滁州润佳仓', '未建档店铺', 'MERCHANT-3', 'SKU-COMBO', '组合装测试品', '组合规格', 1, 10, 10, '合成收件人', '合成地区', '合成地址', 'EXP-A-3', '2026-06-01 12:00:00', '2026-06-02 11:00:00']
    ]);
    writeWorkbook(jingfaFixture, [
        ['序号', '系统单号', '推单单号', '平台子单号', '店铺', '平台订单号', '客服备注', '付款时间', '发货时间', '买家实付', '快递单号', '收件人姓名', '收件人电话', '收件人省份', '收件人城市', '收件人区县', '收件人详细地址', '货品编号', '规格名称', '货品数量'],
        [1, 'B-SYSTEM-1', 'CK-B-1', 'B-SUB-1', '测试旗舰店', 'B-ORDER-1', '合成备注', '2026-06-03 10:00:00', '2026-06-04 09:00:00', 199, 'EXP-B-1', '合成姓名', '00000000000', '合成省', '合成市', '合成区', '合成地址', 'SKU-COMBO', '组合装测试规格', 2],
        [2, 'B-SYSTEM-2', 'CK-B-2', 'B-SUB-2', '测试旗舰店', 'B-ORDER-2', '合成备注', '2026-06-03 11:00:00', '2026-06-04 10:00:00', 19, 'EXP-B-2', '合成姓名', '00000000000', '合成省', '合成市', '合成区', '合成地址', 'SKU-MISSING', '未匹配规格', 1],
        [3, 'B-SYSTEM-3', 'CK-B-3', 'B-SUB-3', '未建档店铺', 'B-ORDER-3', '合成备注', '2026-06-03 12:00:00', '2026-06-04 11:00:00', 19, 'EXP-B-3', '合成姓名', '00000000000', '合成省', '合成市', '合成区', '合成地址', 'SKU-COMBO', '组合装测试规格', 1]
    ]);
}
function json(value: unknown) {
    return JSON.stringify(value);
}
function jsonRecord<T = Record<string, unknown>>(value: unknown) {
    return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}
function expectNoSensitiveOutboundData(value: unknown, options: { allowAmountFieldNames?: boolean } = {}) {
    const serialized = JSON.stringify(value);
    for (const needle of [
        ...(options.allowAmountFieldNames ? [] : ['货品成交总价', '买家实付']),
        '收件人',
        '收货地址',
        '收件人姓名',
        '收件人电话',
        '收件人详细地址',
        '合成收件人',
        '合成姓名',
        '00000000000',
        '合成地址',
        'SENSITIVE_PRICE_SHOULD_NOT_LEAK',
        'SENSITIVE_NAME_SHOULD_NOT_LEAK',
        'SENSITIVE_PHONE_SHOULD_NOT_LEAK',
        'SENSITIVE_ADDRESS_SHOULD_NOT_LEAK'
    ]) {
        expect(serialized).not.toContain(needle);
    }
}
function expectNoSensitiveOutboundPreviewPayload(value: unknown, amountValues: string[]) {
    const serialized = JSON.stringify(value);
    expectNoSensitiveOutboundData(value, { allowAmountFieldNames: true });
    expect(serialized).not.toContain('"sourceRows"');
    const scalarValues: unknown[] = [];
    const visit = (candidate: unknown) => {
        if (Array.isArray(candidate)) {
            candidate.forEach(visit);
            return;
        }
        if (candidate && typeof candidate === 'object') {
            Object.values(candidate).forEach(visit);
            return;
        }
        scalarValues.push(candidate);
    };
    visit(value);
    for (const amount of amountValues) {
        expect(scalarValues.some((candidate) => String(candidate) === amount)).toBe(false);
    }
}
async function insertProduct(db: StagingDatabase, id: string, code: string, name: string) {
    await db.database
        .prepare(`INSERT INTO products (product_id, product_code, product_name, status, data_json)
       VALUES (?, ?, ?, ?, ?)`)
        .run(id, code, name, '启用', json({ productId: id, productCode: code, productName: name, status: '启用' }));
}
async function seedOutboundMasterData(app: TestApp) {
    const db = app.locals.stagingDatabase as StagingDatabase;
    const insertWarehouse = db.database.prepare(`INSERT INTO warehouses (id, name, status, data_json)
     VALUES (?, ?, ?, ?)`);
    await insertWarehouse.run('WH-RUNJIA', '安徽滁州润佳仓', '启用', json({ id: 'WH-RUNJIA', name: '安徽滁州润佳仓', status: '启用' }));
    await insertWarehouse.run('WH-JINGFA', '湖南郴州景发仓', '启用', json({ id: 'WH-JINGFA', name: '湖南郴州景发仓', status: '启用' }));
    await db.database.prepare(`INSERT INTO warehouse_import_template_bindings
      (warehouse_id, import_kind, template_id, binding_version, updated_by, updated_at)
      VALUES (?, 'outbound', ?, 1, '测试初始化', CURRENT_TIMESTAMP)`)
        .run('WH-RUNJIA', 'IT-OUTBOUND-RUNJIA-V1');
    await db.database.prepare(`INSERT INTO warehouse_import_template_bindings
      (warehouse_id, import_kind, template_id, binding_version, updated_by, updated_at)
      VALUES (?, 'outbound', ?, 1, '测试初始化', CURRENT_TIMESTAMP)`)
        .run('WH-JINGFA', 'IT-OUTBOUND-JINGFA-V1');
    await db.database
        .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`)
        .run('SHOP-TEST', 'douyin_shop', '抖音', '测试旗舰店', '启用', json({ id: 'SHOP-TEST', shopCode: 'SHOP-TEST', channel: 'douyin_shop', platform: '抖音', shop: '测试旗舰店', status: '启用' }));
    await db.database
        .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`)
        .run('SHOP-OTHER', 'douyin_shop', '抖音', '测试备用店', '启用', json({ id: 'SHOP-OTHER', shopCode: 'SHOP-OTHER', channel: 'douyin_shop', platform: '抖音', shop: '测试备用店', status: '启用' }));
    await db.database
        .prepare(`INSERT INTO platform_shop_aliases (id, shop_id, raw_shop_name, normalized_raw_shop_name, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`)
        .run('ALIAS-TEST', 'SHOP-TEST', '测试旗舰店 ', normalizeLookupValue('测试旗舰店 '), '启用', json({ id: 'ALIAS-TEST' }));
    await insertProduct(db, 'PROD-A', 'PROD-A', '组合成分A');
    await insertProduct(db, 'PROD-B', 'PROD-B', '组合成分B');
    await db.database
        .prepare(`INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json)
       VALUES (?, ?, ?, ?, ?)`)
        .run('SU-COMBO', 'PROD-A', 'SU-COMBO', '启用', json({ id: 'SU-COMBO', salesUnitId: 'SU-COMBO', salesUnitCode: 'SU-COMBO', name: '组合装测试品', productId: 'PROD-A', status: '启用' }));
    await db.database
        .prepare(`INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json)
       VALUES (?, ?, ?, ?, ?)`)
        .run('COMP-A', 'SU-COMBO', 'PROD-A', 2, json({ productId: 'PROD-A', quantity: 2 }));
    await db.database
        .prepare(`INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json)
       VALUES (?, ?, ?, ?, ?)`)
        .run('COMP-B', 'SU-COMBO', 'PROD-B', 1, json({ productId: 'PROD-B', quantity: 1 }));
    const insertCode = db.database.prepare(`INSERT INTO sales_unit_warehouse_codes (id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`);
    await insertCode.run('CODE-A-COMBO', 'SKU-COMBO', '组合装测试品', 'WH-RUNJIA', 'SU-COMBO', '启用', json({ shippingCode: 'SKU-COMBO' }));
    await insertCode.run('CODE-B-COMBO', 'SKU-COMBO-B', '组合装测试品', 'WH-JINGFA', 'SU-COMBO', '启用', json({ shippingCode: 'SKU-COMBO-B' }));
}
describe('warehouse outbound import stage 1 backend', () => {
    const apps: TestApp[] = [];
    const dirs: string[] = [];
    beforeAll(() => {
        fixtureDir = mkdtempSync(join(tmpdir(), 'rbos-outbound-fixtures-'));
        runjiaFixture = join(fixtureDir, '6.01-30润佳山药米饮.synthetic.xlsx');
        jingfaFixture = join(fixtureDir, '6.01-6.30郴州豆奶.synthetic.xlsx');
        ensureFixtures();
    });
    afterAll(() => {
        if (fixtureDir) {
            rmSync(fixtureDir, { recursive: true, force: true });
        }
    });
    afterEach(async () => {
        await Promise.all(apps.splice(0).map(async (app) => app.locals.stagingDatabase?.close()));
        await cleanupTestDatabases();
        for (const dir of dirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });
    async function appForTest(prefix = 'rbos-outbound-', futureWriteApisEnabled?: boolean, outboundSourceReferencesEnabled?: boolean) {
        const dir = join(tmpdir(), `${prefix}${randomUUID()}`);
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), ...(futureWriteApisEnabled === undefined ? {} : { futureWriteApisEnabled }),
            ...(outboundSourceReferencesEnabled === undefined ? {} : { outboundSourceReferencesEnabled }) });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        await seedOutboundMasterData(app);
        apps.push(app);
        return app;
    }
    // Fixture only: emulate a database written before versioned source storage.
    // Immutable artifacts remain untouched; production never performs this rewrite.
    async function legacyInlineBatchFixture(app: TestApp, batchId: string) {
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.transaction(async () => {
            const stored = await db.query<{ row_no: number; source_json: unknown }>(
                'SELECT row_no, source_json FROM warehouse_outbound_import_rows WHERE batch_id = $1 ORDER BY row_no', [batchId]);
            const decoded = await readOutboundSourceRows(db, 'WH-RUNJIA', stored.rows.map(row => row.source_json));
            for (const [index, row] of stored.rows.entries()) {
                await db.query('UPDATE warehouse_outbound_import_rows SET source_json = $1 WHERE batch_id = $2 AND row_no = $3',
                    [json(decoded[index]), batchId, row.row_no]);
            }
            const lines = await db.query<{ id: string; warehouse_id: string; data_json: unknown }>(
                'SELECT id, warehouse_id, data_json FROM warehouse_outbound_lines WHERE batch_id = $1', [batchId]);
            await hydrateOutboundLineSources(db, lines.rows);
            for (const row of lines.rows) {
                const data = jsonRecord(row.data_json);
                delete data.sourceReference;
                delete data.sourceHash;
                await db.query('UPDATE warehouse_outbound_lines SET data_json = $1 WHERE id = $2', [json(data), row.id]);
            }
        });
    }
    async function adminToken(app: TestApp) {
        const response = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
        return response.body.data.token as string;
    }
    async function activatedTokenFor(app: TestApp, loginAccount: string, nextPassword: string) {
        const initial = await request(app).post('/api/auth/login').send({ loginAccount, password: 'Demo123!' }).expect(200);
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial.body.data.token}`)
            .send({ currentPassword: 'Demo123!', newPassword: nextPassword })
            .expect(200);
        const response = await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200);
        return response.body.data.token as string;
    }
    function quantityOnlyRows(rows: StandardOutboundImportRow[]) {
        return rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'salesAmount')) as StandardOutboundImportRow);
    }
    function matchedRowsWithAmount(rows: StandardOutboundImportRow[]) {
        return rows.filter((row) => row.skuCode === 'SKU-COMBO' && row.shopName === '测试旗舰店');
    }
    function matchedRows(rows: StandardOutboundImportRow[]) {
        return quantityOnlyRows(matchedRowsWithAmount(rows));
    }
    function amountMappingSnapshot(amountField = '货品成交总价', amountGranularity: 'line' | 'package' = 'line') {
        return {
            sheetName: '原档',
            headerRow: 1,
            fields: { systemOrderNo: '订单编号', sourceSubOrderNo: '原始子订单号', shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', orderNo: '原始单号', shippedAt: '发货时间', salesAmount: amountField },
            workbookFingerprint: 'test-workbook-fingerprint',
            amountGranularity
        };
    }
    async function confirmMatchedOutbound(app: TestApp, token: string) {
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) })
            .expect(201);
        const confirmed = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        return { preview, confirmed };
    }
    async function inspectOriginalWorkbook(app: TestApp, token: string, sourceFilename: string, warehouseId: string, workbook: Buffer) {
        const inspection = await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({ sourceFilename, warehouseId })}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(workbook)
            .expect(200);
        const sheet = inspection.body.data.sheets.find((candidate: { name: string }) => candidate.name === '原档');
        const header = sheet.headerCandidates.find((candidate: { columns: string[] }) => candidate.columns.includes('原始单号'));
        return { fingerprint: inspection.body.data.fingerprint as string, sheetName: sheet.name as string, headerRow: header.rowNo as number };
    }
    it('parses both outbound templates from 原档 into standard rows', () => {
        const runjia = parseOutboundWorkbookFile(runjiaFixture, '6.01-30润佳山药米饮.xlsx');
        const jingfa = parseOutboundWorkbookFile(jingfaFixture, '6.01-6.30郴州豆奶.xlsx');
        expect(runjia.templateType).toBe('runjia_chuzhou');
        expect(runjia.rows).toHaveLength(3);
        expect(runjia.rows[0]).toMatchObject({ shopName: '测试旗舰店', skuCode: 'SKU-COMBO', productName: '组合装测试品', quantity: 3, orderNo: 'A-ORDER-1', shippingAddress: '合成地区' });
        expect('raw' in runjia.rows[0]).toBe(false);
        expect(runjia.rows[0]?.sourceValues).toMatchObject({ 货品成交总价: '99', 订单支付金额: '99', 收货地区: '合成地区' });
        expect(jingfa.templateType).toBe('jingfa_chenzhou');
        expect(jingfa.rows[0]).toMatchObject({ shopName: '测试旗舰店', skuCode: 'SKU-COMBO', productName: '组合装测试规格', quantity: 2, orderNo: 'B-ORDER-1' });
        expect('raw' in jingfa.rows[0]).toBe(false);
        expect(jingfa.rows[0]?.sourceValues).toMatchObject({ 买家实付: '199' });
    });
    it('extracts the configured three-field business identity for both warehouse templates', () => {
        const runjiaIdentityFixture = join(fixtureDir, 'runjia-identity.xlsx');
        const chenzhouIdentityFixture = join(fixtureDir, 'chenzhou-identity.xlsx');
        writeWorkbook(runjiaIdentityFixture, [
            ['订单编号', '出库单编号', '原始子订单号', '仓库', '店铺', '货品编号', '货品名称', '货品数量', '原始单号', '物流单号', '付款时间', '发货时间'],
            ['SYSTEM-RUNJIA-001', 'CK-RUNJIA-001', 'SUB-RUNJIA-001', '安徽滁州润佳仓', '测试旗舰店', 'SKU-COMBO', '组合装测试品', 2, 'ORDER-RUNJIA', 'EXP-RUNJIA', '2026-08-12 08:00:00', '2026-08-12 09:00:00']
        ]);
        writeWorkbook(chenzhouIdentityFixture, [
            ['序号', '系统单号', '推单单号', '平台子单号', '店铺', '货品编号', '规格名称', '货品数量', '平台订单号', '快递单号', '付款时间', '发货时间'],
            [1, 'SYSTEM-CHENZHOU-001', 'CK-CHENZHOU-001', 'SUB-CHENZHOU-001', '测试旗舰店', 'SKU-COMBO-B', '组合装测试规格', 3, 'ORDER-CHENZHOU', 'EXP-CHENZHOU', '2026-08-12 09:00:00', '2026-08-12 10:00:00']
        ]);

        expect(parseOutboundWorkbookFile(runjiaIdentityFixture, '润佳完整出库.xlsx').rows[0]).toMatchObject({
            systemOrderNo: 'SYSTEM-RUNJIA-001', sourceDocumentNo: 'CK-RUNJIA-001', sourceSubOrderNo: 'SUB-RUNJIA-001'
        });
        expect(parseOutboundWorkbookFile(chenzhouIdentityFixture, '郴州完整出库.xlsx').rows[0]).toMatchObject({
            systemOrderNo: 'SYSTEM-CHENZHOU-001', sourceDocumentNo: 'CK-CHENZHOU-001', sourceSubOrderNo: 'SUB-CHENZHOU-001'
        });
        expect(parseOutboundWorkbookBuffer(readFileSync(runjiaIdentityFixture), '润佳完整出库.xlsx', {}, undefined, {
            sheetName: '原档',
            headerRow: 1,
            fields: {
                shopName: '店铺', skuCode: '货品编号', productName: '货品名称', quantity: '货品数量',
                orderNo: '原始单号', expressNo: '物流单号', paidAt: '付款时间', shippedAt: '发货时间'
            }
        }).rows[0]).toMatchObject({
            systemOrderNo: 'SYSTEM-RUNJIA-001', sourceSubOrderNo: 'SUB-RUNJIA-001'
        });
    });
    it('reconciles a legacy Runjia mapping when the workbook contains the official identity columns', () => {
        const workbook = join(fixtureDir, `runjia-legacy-official-identity-${randomUUID()}.xlsx`);
        writeWorkbook(workbook, [
            ['订单编号', '原始单号', '子单原始单号', '原始子订单号', '出库单编号', '店铺', '商品编码', '货品名称', '数量', '物流单号', '付款时间', '发货时间', '货品成交总价', '收货地区'],
            ['SYSTEM-RUNJIA-001', 'ORDER-RUNJIA-001', 'LEGACY-SUB-001', 'SUB-RUNJIA-001', 'CK-RUNJIA-001', '测试旗舰店', 'SKU-COMBO', '组合装测试品', 2, 'EXP-RUNJIA-001', '2026-08-12 08:00:00', '2026-08-12 09:00:00', 99, '广东省 深圳市 南山区']
        ]);
        const legacySettings: WarehouseOutboundImportSettings = {
            templateType: 'runjia_chuzhou',
            sheetName: '原档',
            fields: {
                systemOrderNo: '原始单号',
                sourceDocumentNo: '出库单编号',
                sourceSubOrderNo: '子单原始单号',
                shopName: '店铺',
                skuCode: '商品编码',
                productName: '货品名称',
                quantity: '数量',
                orderNo: '订单编号',
                expressNo: '物流单号',
                paidAt: '付款时间',
                shippedAt: '发货时间',
                salesAmount: '货品成交总价',
                shippingAddress: '收货地区',
                shippingProvince: '',
                shippingCity: '',
                shippingDistrict: ''
            }
        };
        const inspection = inspectOutboundWorkbookBuffer(readFileSync(workbook), '润佳新版出库.xlsx', {}, legacySettings);
        expect(inspection.sheets[0]?.headerCandidates[0]?.recommendedFields).toMatchObject({
            systemOrderNo: '订单编号',
            sourceDocumentNo: '出库单编号',
            sourceSubOrderNo: '原始子订单号',
            orderNo: '原始单号'
        });

        expect(parseOutboundWorkbookBuffer(readFileSync(workbook), '润佳新版出库.xlsx', {}, legacySettings, {
            sheetName: '原档',
            headerRow: 1,
            fields: legacySettings.fields
        }).rows[0]).toMatchObject({
            systemOrderNo: 'SYSTEM-RUNJIA-001',
            sourceDocumentNo: 'CK-RUNJIA-001',
            sourceSubOrderNo: 'SUB-RUNJIA-001',
            orderNo: 'ORDER-RUNJIA-001'
        });
    });
    it('persists the reconciled Runjia mapping snapshot when previewing through a legacy current template', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const authorization = { Authorization: `Bearer ${token}` };
        const initial = await request(app)
            .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/outbound')
            .set(authorization)
            .expect(200);
        const columns = ['订单编号', '原始单号', '子单原始单号', '原始子订单号', '出库单编号', '仓库', '店铺', '货品编号', '货品名称', '货品数量', '物流单号', '付款时间', '发货时间', '货品成交总价', '收货地区'];
        const legacyFields = {
            systemOrderNo: '原始单号',
            sourceDocumentNo: '出库单编号',
            sourceSubOrderNo: '子单原始单号',
            shopName: '店铺',
            skuCode: '货品编号',
            productName: '货品名称',
            quantity: '货品数量',
            orderNo: '订单编号',
            expressNo: '物流单号',
            paidAt: '付款时间',
            shippedAt: '发货时间',
            salesAmount: '货品成交总价',
            shippingAddress: '收货地区',
            shippingProvince: '',
            shippingCity: '',
            shippingDistrict: ''
        };
        const updated = await request(app)
            .put('/api/inventory/warehouses/WH-AH-CZ/import-templates/outbound/current')
            .set(authorization)
            .send({
                expectedBindingVersion: initial.body.data.bindingVersion,
                name: '润佳旧身份模板',
                sourceFilename: '润佳旧身份空模板.xlsx',
                sheetName: 'Sheet1',
                headerRow: 1,
                columns,
                fields: legacyFields,
                amountGranularity: 'package'
            })
            .expect(200);
        const workbook = join(fixtureDir, `runjia-legacy-current-template-${randomUUID()}.xlsx`);
        writeWorkbookSheets(workbook, [{
            name: 'Sheet1',
            rows: [
                columns,
                ['SYSTEM-RUNJIA-001', 'ORDER-RUNJIA-001', 'LEGACY-SUB-001', 'SUB-RUNJIA-001', 'CK-RUNJIA-001', '安徽滁州润佳仓', '测试旗舰店', 'SKU-COMBO', '组合装测试品', 2, 'EXP-RUNJIA-001', '2026-08-12 08:00:00', '2026-08-12 09:00:00', 99, '广东省 深圳市 南山区']
            ]
        }]);
        const inspection = await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({
                sourceFilename: '润佳新版出库.xlsx',
                warehouseId: 'WH-AH-CZ',
                templateId: updated.body.data.templateId
            })}`)
            .set(authorization)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(workbook))
            .expect(200);
        const preview = await request(app)
            .post(`/api/outbound-import/preview-file?${new URLSearchParams({
                sourceFilename: '润佳新版出库.xlsx',
                warehouseId: 'WH-AH-CZ',
                dateFrom: '2026-08-12',
                dateTo: '2026-08-12',
                scopeMode: 'exact_range',
                templateId: updated.body.data.templateId,
                templateBindingVersion: String(updated.body.data.bindingVersion),
                workbookFingerprint: inspection.body.data.fingerprint
            })}`)
            .set(authorization)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(workbook))
            .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(201));

        expect(preview.body.data.mapping.fields).toMatchObject({
            systemOrderNo: '订单编号',
            sourceDocumentNo: '出库单编号',
            sourceSubOrderNo: '原始子订单号',
            orderNo: '原始单号'
        });
    });
    it('applies the warehouse template to inspection and names every missing critical column', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const binding = await request(app)
            .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/outbound')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        const expectedSheetName = binding.body.data.template.sheetName as string;
        const completeWorkbook = join(fixtureDir, `template-complete-${randomUUID()}.xlsx`);
        writeWorkbookSheets(completeWorkbook, [{ name: expectedSheetName, rows: [
            ['订单编号', '出库单编号', '原始子订单号', '店铺', '货品编号', '货品名称', '货品数量', '原始单号', '物流单号', '付款时间', '发货时间', '货品成交总价', '订单支付金额', '收货地区', '仓库备注'],
            ['SYSTEM-1', 'CK-1', 'SUB-1', '测试旗舰店', 'SKU-COMBO', '组合装测试品', 1, 'ORDER-1', 'EXP-1', '2026-08-12', '2026-08-13', 99, 99, '广东省 深圳市 南山区', '额外列允许']
        ] }]);
        await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({ sourceFilename: '完整.xlsx', warehouseId: 'WH-AH-CZ', templateId: binding.body.data.templateId })}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(completeWorkbook))
            .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(200));

        const wrongSheetWorkbook = join(fixtureDir, `template-wrong-sheet-${randomUUID()}.xlsx`);
        writeWorkbookSheets(wrongSheetWorkbook, [{
            name: '其他工作表',
            rows: [
                ['订单编号', '出库单编号', '原始子订单号', '店铺', '货品编号', '货品名称', '货品数量', '原始单号', '物流单号', '付款时间', '发货时间', '货品成交总价', '订单支付金额', '收货地区'],
                ['SYSTEM-1', 'CK-1', 'SUB-1', '测试旗舰店', 'SKU-COMBO', '组合装测试品', 1, 'ORDER-1', 'EXP-1', '2026-08-12', '2026-08-13', 99, 99, '广东省 深圳市 南山区']
            ]
        }]);
        const mismatchedInspection = await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({ sourceFilename: '工作表不一致.xlsx', warehouseId: 'WH-AH-CZ', templateId: binding.body.data.templateId })}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(wrongSheetWorkbook))
            .expect(200);
        expect(mismatchedInspection.body.data.sheets[0]).toMatchObject({ name: '其他工作表' });
        await request(app)
            .post(`/api/outbound-import/preview-file?${new URLSearchParams({
                sourceFilename: '工作表不一致.xlsx',
                warehouseId: 'WH-AH-CZ',
                settlementMonth: '2026-08',
                templateId: binding.body.data.templateId,
                templateBindingVersion: String(binding.body.data.bindingVersion),
                workbookFingerprint: mismatchedInspection.body.data.fingerprint
            })}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(wrongSheetWorkbook))
            .expect(422)
            .expect((response) => {
                expect(response.body.error.code).toBe('IMPORT_TEMPLATE_STRUCTURE_MISMATCH');
                expect(response.body.error.message).toMatch(/当前模板.*工作表/);
            });

        const lockedPreviewParams = new URLSearchParams({
            sourceFilename: '完整.xlsx',
            warehouseId: 'WH-AH-CZ',
            settlementMonth: '2026-08',
            templateId: binding.body.data.templateId,
            templateBindingVersion: String(binding.body.data.bindingVersion),
            sheetName: '恶意工作表',
            headerRow: '99',
            fields: JSON.stringify({ shopName: '恶意列' })
        });
        const lockedPreview = await request(app)
            .post(`/api/outbound-import/preview-file?${lockedPreviewParams}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(completeWorkbook))
            .expect((response) => expect(response.status, JSON.stringify(response.body)).toBe(201));
        expect(lockedPreview.body.data.mapping).toMatchObject({
                sheetName: expectedSheetName,
                headerRow: 1
        });
        const storedLockedPreview = await app.locals.stagingDatabase.database
            .prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?')
            .get(lockedPreview.body.data.batchId) as { data_json: string };
        expect(jsonRecord(storedLockedPreview.data_json).mappingSnapshot).toMatchObject({
            templateId: binding.body.data.templateId,
            templateBindingVersion: binding.body.data.bindingVersion,
            templateOverride: false,
            sheetName: expectedSheetName,
            headerRow: 1
        });

        await request(app)
            .post(`/api/outbound-import/preview-file?${new URLSearchParams({ sourceFilename: '完整.xlsx', warehouseId: 'WH-AH-CZ', settlementMonth: '2026-08', templateId: binding.body.data.templateId })}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(completeWorkbook))
            .expect(422)
            .expect((response) => expect(response.body.error.code).toBe('IMPORT_TEMPLATE_BINDING_REQUIRED'));

        await request(app)
            .post(`/api/outbound-import/preview-file?${new URLSearchParams({ sourceFilename: '完整.xlsx', warehouseId: 'WH-AH-CZ', settlementMonth: '2026-08', templateId: binding.body.data.templateId, templateOverride: 'true' })}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(completeWorkbook))
            .expect(422)
            .expect((response) => expect(response.body.error.code).toBe('IMPORT_TEMPLATE_OVERRIDE_DISABLED'));

        const missingWorkbook = join(fixtureDir, `template-missing-${randomUUID()}.xlsx`);
        writeWorkbookSheets(missingWorkbook, [{ name: expectedSheetName, rows: [
            ['订单编号', '出库单编号', '店铺', '货品编号', '货品名称', '货品数量', '原始单号', '付款时间', '发货时间', '货品成交总价', '收货地区'],
            ['SYSTEM-2', 'CK-2', '测试旗舰店', 'SKU-COMBO', '组合装测试品', 1, 'ORDER-2', '2026-08-12', '2026-08-13', 99, '广东省 深圳市 南山区']
        ] }]);
        await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({ sourceFilename: '缺列.xlsx', warehouseId: 'WH-AH-CZ', templateId: binding.body.data.templateId })}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(missingWorkbook))
            .expect(422)
            .expect((response) => {
                expect(response.body.error.code).toBe('IMPORT_TEMPLATE_COLUMNS_MISSING');
                expect(response.body.error.message).toMatch(/明细子单号.*原始子订单号/);
                expect(response.body.error.message).not.toMatch(/销售金额|订单支付金额/);
            });
    });
    it('prefers the regional hierarchy column over a protected address column', () => {
        const inspection = inspectOutboundWorkbookBuffer(readFileSync(runjiaFixture), '7.01-31润佳山药米饮-豆粉.xlsx');
        const header = inspection.sheets[0]?.headerCandidates.find((candidate) => candidate.columns.includes('收货地区'));
        expect(header?.recommendedFields.shippingAddress).toBe('收货地区');
        expect(header?.sampleRows[0]).toMatchObject({ 收货地区: '合成地区', 收货地址: '合成地址' });
    });
    it('replaces a persisted protected-address recommendation when a regional hierarchy column is present', () => {
        const inspection = inspectOutboundWorkbookBuffer(
            readFileSync(runjiaFixture),
            '7.01-31润佳山药米饮-豆粉.xlsx',
            {},
            { fields: { shippingAddress: '收货地址' } } as WarehouseOutboundImportSettings
        );
        const header = inspection.sheets[0]?.headerCandidates.find((candidate) => candidate.columns.includes('收货地区'));
        expect(header?.recommendedFields.shippingAddress).toBe('收货地区');
    });
    it('recommends separate province, city, and district fields for structured warehouse exports', () => {
        const workbook = join(fixtureDir, `split-regions-${randomUUID()}.xlsx`);
        writeWorkbook(workbook, [
            ['店铺', '货品编号', '货品数量', '原始单号', '发货时间', '收件人省份', '收件人城市', '收件人区县', '收件人详细地址'],
            ['测试旗舰店', 'SKU-COMBO', 1, 'ORDER-1', '2026-06-01', '广东省', '深圳市', '南山区']
        ]);
        const inspection = inspectOutboundWorkbookBuffer(readFileSync(workbook), 'split-regions.xlsx');
        const header = inspection.sheets[0]?.headerCandidates[0];
        expect(header?.recommendedFields).toMatchObject({
            shippingProvince: '收件人省份',
            shippingCity: '收件人城市',
            shippingDistrict: '收件人区县'
        });
        expect(header?.recommendedFields.shippingAddress).toBeUndefined();
    });
    it('preloads outbound row lookups with constant queries and preserves validation output', async () => {
        const app = await appForTest('rbos-outbound-batch-lookups-', true);
        const db = app.locals.stagingDatabase as StagingDatabase;
        const token = await adminToken(app);
        await db.database.prepare(`INSERT INTO warehouse_sales_rules
       (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json)
       VALUES ('WSR-BATCH-LOOKUPS', 'WH-RUNJIA', 'runjia_chuzhou', '货品成交总价', 'line', '2026-01-01', 1, 'active', ?)`).run(json({
            id: 'WSR-BATCH-LOOKUPS',
            warehouseId: 'WH-RUNJIA',
            templateType: 'runjia_chuzhou',
            amountField: '货品成交总价',
            amountGranularity: 'package',
            effectiveFrom: '2026-01-01',
            version: 1,
            status: 'active'
        }));
        const baseRow = matchedRowsWithAmount(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const rows = Array.from({ length: 20 }, (_, index) => ({
            ...baseRow,
            rowNo: index + 1,
            systemOrderNo: `BULK-SYSTEM-${index + 1}`,
            sourceSubOrderNo: `BULK-SUB-${index + 1}`,
            shopName: index % 2 === 0 ? '测试旗舰店' : '未建档批量店铺',
            orderNo: `BULK-ORDER-${index + 1}`,
            expressNo: `BULK-EXPRESS-${index + 1}`,
            salesAmount: index === 0 ? '非法金额' : '99'
        }));
        const originalPrepare = db.database.prepare;
        let lookupQueries = 0;
        db.database.prepare = ((sql: string) => {
            if (sql.includes('FROM sales_unit_warehouse_codes codes') ||
                sql.includes('FROM platform_shop_aliases alias') ||
                sql.includes('SELECT id FROM platform_shops WHERE shop =') ||
                sql.includes('FROM warehouse_sales_rules')) {
                lookupQueries += 1;
            }
            return originalPrepare.call(db.database, sql);
        }) as typeof db.database.prepare;
        let preview;
        try {
            preview = await request(app)
                .post('/api/outbound-import/preview')
                .set('Authorization', `Bearer ${token}`)
                .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows, mappingSnapshot: amountMappingSnapshot() })
                .expect(201);
        }
        finally {
            db.database.prepare = originalPrepare;
        }
        expect(lookupQueries).toBe(3);
        expect(preview.body.data.unmatchedSkuCodes).toEqual([]);
        expect(preview.body.data.unmatchedShops).toEqual(['未建档批量店铺']);
        expect(preview.body.data.matched).toEqual({ rows: 20, skuCodes: 20, shops: 10 });
        expect(preview.body.data.validationErrors).toEqual([
            expect.objectContaining({
                rowNo: 1,
                field: 'salesAmount',
                code: 'WAREHOUSE_SALES_AMOUNT_INVALID',
                message: '已选择的销售金额列「货品成交总价」必须是非负有效数字。',
                value: '非法金额'
            })
        ]);
    });
    it('snapshots the effective allowlisted warehouse amount rule as exact cents on confirmed lines', async () => {
        const app = await appForTest('rbos-outbound-sales-snapshot-', true);
        const db = app.locals.stagingDatabase as StagingDatabase;
        const token = await adminToken(app);
        await db.database.prepare("UPDATE platform_shops SET data_json = jsonb_set(data_json, '{shopType}', to_jsonb('self_operated'::text)) WHERE id = 'SHOP-TEST'").run();
        await db.database.prepare(`INSERT INTO warehouse_sales_rules
       (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json)
       VALUES ('WSR-SNAPSHOT', 'WH-RUNJIA', 'runjia_chuzhou', '货品成交总价', 'line', '2026-01-01', 1, 'active', ?)`).run(json({ id: 'WSR-SNAPSHOT', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', amountField: '货品成交总价', amountGranularity: 'line', effectiveFrom: '2026-01-01', version: 1, status: 'active' }));
        const parsed = matchedRowsWithAmount(parseOutboundWorkbookFile(runjiaFixture).rows);
        expect(parsed[0]).toMatchObject({ salesAmount: '99' });
        parsed[0]!.shippingAddress = '广东省深圳市南山区科技园科苑路 15 号 6 楼';
        const preview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: parsed, mappingSnapshot: amountMappingSnapshot() }).expect(201);
        expect(preview.body.data.region).toMatchObject({ exact: 1, missing: 0, unmatched: 0 });
        const storedPreview = await db.database.prepare(`SELECT batch.data_json, import_row.source_json
          FROM warehouse_outbound_import_batches batch
          JOIN warehouse_outbound_import_rows import_row ON import_row.batch_id = batch.id
          WHERE batch.id = ?`).get(preview.body.data.batchId) as { data_json: string; source_json: string };
        expect(storedPreview.data_json).not.toContain('科苑路');
        expect((await readOutboundSourceRows(db, 'WH-RUNJIA', [storedPreview.source_json]))[0]).toMatchObject({ regionMatch: { status: 'exact', provinceCode: '44', cityCode: '4403', districtCode: '440305' } });
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId }).expect(200);
        const stored = await db.database.prepare('SELECT id, normalized_order_no, data_json FROM warehouse_outbound_lines WHERE batch_id = ?').get(preview.body.data.batchId) as {
            id: string;
            normalized_order_no: string;
            data_json: string;
        };
        expect(stored.normalized_order_no).toBe('a-order-1');
        expect(jsonRecord(stored.data_json)).toMatchObject({
            sourceAmountCents: 9900,
            sourceAmountField: '货品成交总价',
            amountGranularity: 'package',
            warehouseSalesRuleId: 'WSR-SNAPSHOT',
            region: { status: 'exact', provinceCode: '44', cityCode: '4403', districtCode: '440305' }
        });
        expect(await db.database.prepare(`SELECT province_code, province_name, city_code, city_name, district_code, district_name
          FROM warehouse_outbound_line_regions WHERE line_id = ?`).get(stored.id)).toEqual({
            province_code: '44', province_name: '广东省',
            city_code: '4403', city_name: '深圳市',
            district_code: '440305', district_name: '南山区'
        });
        const regions = await request(app).get('/api/outbound-dashboard/regions?level=province').set('Authorization', `Bearer ${token}`).expect(200);
        expect(regions.body.data.groups).toEqual(expect.arrayContaining([expect.objectContaining({ code: '44', name: '广东省', quantity: 3, recordCount: 1, orderCount: 1 })]));
        const quantityOnlyRegions = await request(app).get('/api/outbound-dashboard/regions?level=province&includeAmounts=false').set('Authorization', `Bearer ${token}`).expect(200);
        expect(quantityOnlyRegions.body.data.groups).toEqual(expect.arrayContaining([expect.not.objectContaining({ salesAmountCents: expect.any(Number) })]));
        expect(quantityOnlyRegions.body.data.summary).not.toHaveProperty('salesAmountCents');
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyChain123!');
        for (const query of ['', '&includeAmounts=true']) {
            const maskedRegions = await request(app).get(`/api/outbound-dashboard/regions?level=province${query}`).set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
            expect(maskedRegions.body.data.groups.every((group: Record<string, unknown>) => !('salesAmountCents' in group))).toBe(true);
            expect(maskedRegions.body.data.summary).not.toHaveProperty('salesAmountCents');
        }
        await request(app).patch(`/api/outbound-dashboard/region-corrections/${stored.id}`).set('Authorization', `Bearer ${token}`)
            .send({ provinceCode: '71', cityCode: '710009', reason: '按原始出库记录确认到数据源最末层级' }).expect(200);
        const terminalCityRegions = await request(app).get('/api/outbound-dashboard/regions?level=district&parentCode=710009')
            .set('Authorization', `Bearer ${token}`).expect(200);
        expect(terminalCityRegions.body.data.groups).toEqual([
            expect.objectContaining({ code: '710009', name: '台北市', salesAmountCents: 9900 })
        ]);
        expect(await db.database.prepare('SELECT status FROM staged_sales_orders WHERE order_no = ?').get('A-ORDER-1')).toEqual({ status: 'waiting_platform' });
    });
    it('treats every outbound line as an independent regional fact even when order numbers repeat', async () => {
        const app = await appForTest('rbos-outbound-line-regions-', true);
        const token = await adminToken(app);
        const base = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const rows = [
            { ...base, rowNo: 1, systemOrderNo: 'SYSTEM-SPLIT-1', sourceSubOrderNo: 'SUB-SPLIT-1', orderNo: 'SPLIT-ORDER-1', expressNo: 'EXPRESS-A', quantity: 1, shippingAddress: '广东省深圳市南山区' },
            { ...base, rowNo: 2, systemOrderNo: 'SYSTEM-SPLIT-1', sourceSubOrderNo: 'SUB-SPLIT-2', orderNo: 'SPLIT-ORDER-1', expressNo: 'EXPRESS-A', quantity: 2, shippingAddress: '四川省成都市武侯区' }
        ];
        const preview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows }).expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId }).expect(200);

        const regions = await request(app).get('/api/outbound-dashboard/regions?level=province').set('Authorization', `Bearer ${token}`).expect(200);
        expect(regions.body.data.summary).toMatchObject({ recognizedRows: 2, unknownRows: 0, recordCount: 2, orderCount: 2, quantity: 3 });
        expect(regions.body.data.groups).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: '44', name: '广东省', rowCount: 1, recordCount: 1, orderCount: 1, quantity: 1 }),
            expect.objectContaining({ code: '51', name: '四川省', rowCount: 1, recordCount: 1, orderCount: 1, quantity: 2 })
        ]));
        const db = app.locals.stagingDatabase as StagingDatabase;
        const lineIds = await db.database.prepare('SELECT id FROM warehouse_outbound_lines WHERE batch_id = ? ORDER BY id').all(preview.body.data.batchId) as Array<{ id: string }>;
        await db.database.prepare('DELETE FROM warehouse_outbound_line_regions WHERE line_id = ?').run(lineIds[0]!.id);
        const withLegacyFallback = await request(app).get('/api/outbound-dashboard/regions?level=province').set('Authorization', `Bearer ${token}`).expect(200);
        expect(withLegacyFallback.body.data.groups).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: '44', rowCount: 1, quantity: 1 }),
            expect.objectContaining({ code: '51', rowCount: 1, quantity: 2 })
        ]));
        await db.database.prepare(`INSERT INTO outbound_line_duplicate_resolutions
          (issue_id, decision, canonical_line_id, line_ids_json, resolved_by)
          VALUES ('LEGACY-REGION-MERGE', 'merge', ?, ?, 'legacy-user')`)
            .run(lineIds[0]!.id, json(lineIds.map((row) => row.id)));
        const afterLegacyMerge = await request(app).get('/api/outbound-dashboard/regions?level=province').set('Authorization', `Bearer ${token}`).expect(200);
        expect(afterLegacyMerge.body.data.summary).toMatchObject({ recordCount: 2, quantity: 3 });
        expect(afterLegacyMerge.body.data.groups).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: '44', recordCount: 1, quantity: 1 }),
            expect.objectContaining({ code: '51', recordCount: 1, quantity: 2 })
        ]));
    });
    it('lists and corrects a single unresolved regional line without rewriting its import snapshot', async () => {
        const app = await appForTest('rbos-outbound-region-correction-', true);
        const db = app.locals.stagingDatabase as StagingDatabase;
        const token = await adminToken(app);
        const base = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const preview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '6.01-30润佳山药米饮.xlsx',
                settlementMonth: '2026-06',
                rows: [{ ...base, rowNo: 1, orderNo: 'REGION-FIX-1', expressNo: 'REGION-EXPRESS-1', shippingAddress: '朝阳区' }]
            }).expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId, confirmMonthlyOverwrite: true }).expect(200);
        const stored = await db.database.prepare('SELECT id, outbound_date, data_json FROM warehouse_outbound_lines WHERE batch_id = ?').get(preview.body.data.batchId) as { id: string; outbound_date: string; data_json: string };
        await db.database.prepare(`UPDATE warehouse_outbound_lines
          SET data_json = jsonb_set(data_json, '{region}', ?::jsonb)
          WHERE id = ?`).run(json({ datasetVersion: SALES_REGION_DATASET_VERSION, status: 'ambiguous', reason: '省级名称存在多个候选' }), stored.id);
        const originalSnapshot = (await db.database.prepare('SELECT data_json FROM warehouse_outbound_lines WHERE id = ?').get(stored.id) as { data_json: string }).data_json;

        const pending = await request(app)
            .get('/api/outbound-dashboard/region-corrections?level=province')
            .set('Authorization', `Bearer ${token}`).expect(200);
        expect(pending.body.data).toEqual([expect.objectContaining({ lineId: stored.id, status: 'ambiguous', reason: '省级名称存在多个候选' })]);
        const viewerToken = await activatedTokenFor(app, 'liangpan', 'RegionViewer123!');
        await request(app).get('/api/outbound-dashboard/region-corrections?level=province')
            .set('Authorization', `Bearer ${viewerToken}`).expect(403);
        await request(app).patch(`/api/outbound-dashboard/region-corrections/${stored.id}`).set('Authorization', `Bearer ${viewerToken}`)
            .send({ provinceCode: '11', cityCode: '1101', districtCode: '110105', reason: '只读用户尝试修正' }).expect(403);

        const provinces = await request(app).get('/api/sales-regions/options?level=province').set('Authorization', `Bearer ${token}`).expect(200);
        expect(provinces.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ code: '11', name: '北京市' })]));
        await request(app).patch(`/api/outbound-dashboard/region-corrections/${stored.id}`)
            .send({ provinceCode: '11', cityCode: '1101', districtCode: '110105', reason: '未授权尝试' }).expect(401);
        await request(app).patch(`/api/outbound-dashboard/region-corrections/${stored.id}`).set('Authorization', `Bearer ${token}`)
            .send({ provinceCode: '11', cityCode: '1101', districtCode: '110105', reason: '过长'.repeat(251) }).expect(422);
        await request(app).patch(`/api/outbound-dashboard/region-corrections/${stored.id}`).set('Authorization', `Bearer ${token}`)
            .send({ provinceCode: '11', cityCode: '1101', districtCode: '110105', reason: '按原始出库记录确认' }).expect(200);

        const regions = await request(app).get('/api/outbound-dashboard/regions?level=district&parentCode=1101')
            .set('Authorization', `Bearer ${token}`).expect(200);
        expect(regions.body.data.summary).toMatchObject({ recognizedRows: 1, unknownRows: 0, recordCount: 1, orderCount: 1 });
        expect(regions.body.data.groups).toEqual([expect.objectContaining({ code: '110105', name: '朝阳区' })]);
        expect((await db.database.prepare('SELECT data_json FROM warehouse_outbound_lines WHERE id = ?').get(stored.id) as { data_json: string }).data_json).toBe(originalSnapshot);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM outbound_line_region_corrections WHERE line_id = ?').get(stored.id)).toEqual({ count: 1 });
        const settlementMonth = stored.outbound_date.slice(0, 7);
        await db.database.prepare(`INSERT INTO month_close_batches
          (id, settlement_month, locked, status, diff_json, data_json)
          VALUES (?, ?, ?, ?, ?, ?)`).run(`MC-REGION-${settlementMonth}`, settlementMonth, 1, '已锁定', json({}), json({ settlementMonth, locked: true }));
        await request(app).patch(`/api/outbound-dashboard/region-corrections/${stored.id}`).set('Authorization', `Bearer ${token}`)
            .send({ provinceCode: '11', cityCode: '1101', districtCode: '110106', reason: '锁定后不允许修改' }).expect(409);
        await db.database.prepare('DELETE FROM month_close_batches WHERE id = ?').run(`MC-REGION-${settlementMonth}`);
        const replacementPreview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '6.01-30润佳山药米饮.xlsx',
                settlementMonth: '2026-06',
                writeMode: 'replace_month',
                rows: [{ ...base, rowNo: 1, orderNo: 'REGION-FIX-2', expressNo: 'REGION-EXPRESS-2', shippingAddress: '北京市朝阳区' }]
            }).expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: replacementPreview.body.data.batchId, confirmMonthlyOverwrite: true }).expect(200);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM outbound_line_region_corrections WHERE line_id = ?').get(stored.id)).toEqual({ count: 0 });
    });
    it('accepts high-precision warehouse sales amounts and rounds them to cents without losing the source decimal', async () => {
        const app = await appForTest('rbos-outbound-high-precision-amount-', true);
        const db = app.locals.stagingDatabase as StagingDatabase;
        const token = await adminToken(app);
        await db.database.prepare(`INSERT INTO warehouse_sales_rules
       (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json)
       VALUES ('WSR-HIGH-PRECISION', 'WH-RUNJIA', 'runjia_chuzhou', '货品成交总价', 'line', '2026-01-01', 1, 'active', ?)`).run(json({
            id: 'WSR-HIGH-PRECISION',
            warehouseId: 'WH-RUNJIA',
            templateType: 'runjia_chuzhou',
            amountField: '货品成交总价',
            amountGranularity: 'line',
            effectiveFrom: '2026-01-01',
            version: 1,
            status: 'active'
        }));
        const rows = matchedRowsWithAmount(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({
            ...row,
            salesAmount: '12.345678'
        }));
        const preview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows, mappingSnapshot: amountMappingSnapshot() }).expect(201);
        expect(preview.body.data.validationErrors).toEqual([]);
        expect(preview.body.data.confirmable).toBe(true);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId }).expect(200);
        const stored = await db.database.prepare('SELECT data_json FROM warehouse_outbound_lines WHERE batch_id = ?').get(preview.body.data.batchId) as { data_json: string };
        expect(jsonRecord(stored.data_json)).toMatchObject({
            sourceAmountCents: 1235,
            sourceAmountDecimal: '12.345678',
            sourceAmountField: '货品成交总价',
            amountGranularity: 'package'
        });
    });
    it('refreshes outbound reconciliation even when unrelated future write APIs are disabled', async () => {
        const app = await appForTest('rbos-outbound-future-off-', false);
        const token = await adminToken(app);
        const preview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) }).expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId }).expect(200);
        expect(await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM staged_sales_orders').get()).toEqual({ count: 1 });
    });
    it('preserves historical package allocations while retiring manual allocation HTTP writes', async () => {
        const app = await appForTest();
        // This regression exercises an operations-only assistant, independent from the new full default role.
        await app.locals.stagingDatabase.database.prepare("UPDATE roles SET permissions_json = ((permissions_json::jsonb - 'reconciliation.amount.field.view') || '[\"reconciliation.settings.manage\"]'::jsonb)::text WHERE id = 'sales_assistant'").run();
        const admin = await adminToken(app);
        const salesAssistant = await activatedTokenFor(app, 'wangjiaojiao', 'Reconciliation123!');
        const db = app.locals.stagingDatabase.database;
        const packageData = json({ sourceAmountCents: 3000, sourceAmountField: '订单支付金额', amountGranularity: 'package',
            sourceValues: { 客服备注: '锁账搜索词' } });
        for (const [index, lineId] of ['WOL-PACKAGE-A', 'WOL-PACKAGE-B'].entries()) {
            await db.prepare(`INSERT INTO warehouse_outbound_lines
              (id, batch_id, warehouse_id, shop_id, sales_unit_id, source_sku_code, source_product_name,
               system_order_no, normalized_system_order_no, source_sub_order_no, normalized_source_sub_order_no,
               normalized_source_sku_code, quantity, outbound_date, order_no, normalized_order_no, express_no, status, data_json)
              VALUES (?, 'OBI-PACKAGE-RECONCILIATION', 'WH-RUNJIA', 'SHOP-TEST', 'SU-COMBO', 'SKU-COMBO', '组合装测试品',
                ?, ?, ?, ?, 'sku-combo', ?, '2026-06-18', 'ORDER-PACKAGE-30', 'order-package-30', 'EXP-PACKAGE-30', 'active', ?)`)
                .run(lineId, `SYSTEM-PACKAGE-${index + 1}`, `system-package-${index + 1}`, `SUB-PACKAGE-${index + 1}`, `sub-package-${index + 1}`, index + 1, packageData);
        }

        const initial = await request(app).get('/api/outbound-dashboard/lines')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(200);
        expect(initial.body.data).toHaveLength(2);
        expect(initial.body.data.map((row: { importedAllocationCents: number }) => row.importedAllocationCents).sort((left: number, right: number) => right - left)).toEqual([3000, 0]);
        expect(new Set(initial.body.data.map((row: { amountGroupId: string }) => row.amountGroupId)).size).toBe(1);
        const groupId = initial.body.data[0].amountGroupId as string;
        const carrier = initial.body.data.find((row: { importedAllocationCents: number }) => row.importedAllocationCents === 3000) as { id: string };
        const peer = initial.body.data.find((row: { id: string }) => row.id !== carrier.id) as { id: string };

        await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${admin}`).send({ label: '无效规则', amountRule: 'mystery' }).expect(422)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_REMARK_OPTION_AMOUNT_RULE_INVALID'));
        await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${admin}`).send({ label: '旧负数规则', amountRule: 'negate_source' }).expect(422)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_REMARK_OPTION_AMOUNT_RULE_INVALID'));
        const actualReceipt = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${admin}`).send({ label: '实际收款', amountRule: 'manual_actual' }).expect(200);
        await request(app).patch(`/api/outbound-dashboard/lines/${carrier.id}/remark`)
            .set('Authorization', `Bearer ${admin}`).send({ optionId: actualReceipt.body.data.id, amountInputCents: 2000 }).expect(200)
            .expect((response) => expect(response.body.data).toMatchObject({ amountInputCents: 2000,
                reconciledAmountCents: 2000, amountRule: 'manual_actual', amountIsManual: true }));
        const returned = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${admin}`)
            .send({ label: '部分退款', amountRule: 'manual_refund' }).expect(200);
        const optionId = returned.body.data.id as string;
        await request(app).patch(`/api/outbound-dashboard/lines/${carrier.id}/remark`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ optionId, amountInputCents: 3500 }).expect(422)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_RECONCILIATION_REFUND_AMOUNT_INVALID'));
        const reconciled = await request(app).patch(`/api/outbound-dashboard/lines/${carrier.id}/remark`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ optionId, amountInputCents: 500 });
        expect(reconciled.status, JSON.stringify(reconciled.body)).toBe(200);
        expect(reconciled.body.data).toMatchObject({ importedAllocationCents: 3000, amountInputCents: 500,
            reconciledAmountCents: 2500, amountRule: 'manual_refund', amountIsManual: true });
        await request(app).patch(`/api/outbound-dashboard/remark-options/${optionId}`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ label: '部分退款（新规则）', amountRule: 'zero' }).expect(409)
            .expect((response) => {
                expect(response.body.error.code).toBe('OUTBOUND_RECONCILIATION_PROJECT_CHANGE_CONFIRMATION_REQUIRED');
                expect(response.body.error.details).toMatchObject({ automatic_line_count: 0, manual_line_count: 1 });
            });
        const confirmedProjectUpdate = await request(app).patch(`/api/outbound-dashboard/remark-options/${optionId}`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ label: '部分退款（新规则）', amountRule: 'zero', confirmActiveDraftRecalculation: true });
        expect(confirmedProjectUpdate.status, JSON.stringify(confirmedProjectUpdate.body)).toBe(200);
        const afterOptionChange = await request(app).get('/api/outbound-dashboard/lines')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(200);
        expect(afterOptionChange.body.data.find((row: { id: string }) => row.id === carrier.id)).toMatchObject({
            remarkLabel: '部分退款（新规则）', amountRule: 'manual_refund', amountInputCents: 500, reconciledAmountCents: 2500
        });

        await request(app).put(`/api/outbound-dashboard/amount-groups/${groupId}/allocations`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ allocations: [{ lineId: carrier.id, amountCents: 2000 }, { lineId: peer.id, amountCents: 1000 }] }).expect(410)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_ALLOCATION_RETIRED'));
        // Seed a legacy allocation through the retained workflow to verify historical compatibility.
        await saveOutboundAmountAllocations(app.locals.stagingDatabase, groupId,
            { allocations: [{ lineId: carrier.id, amountCents: 2000 }, { lineId: peer.id, amountCents: 1000 }] }, 'legacy-fixture');

        const finalLines = await request(app).get('/api/outbound-dashboard/lines')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(200);
        expect(finalLines.body.data.find((row: { id: string }) => row.id === carrier.id)).toMatchObject({
            importedAllocationCents: 2000, amountInputCents: 500, reconciledAmountCents: 1500, amountIsManual: true, amountRule: 'manual_refund'
        });
        expect(finalLines.body.data.find((row: { id: string }) => row.id === peer.id)).toMatchObject({ importedAllocationCents: 1000, reconciledAmountCents: 1000 });
        const summary = await request(app).get('/api/outbound-dashboard/reconciliation-summary')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(200);
        expect(summary.body.data).toMatchObject({ totalRows: 2, importedAmountCents: 3000, reconciledAmountCents: 2500, differenceCents: -500,
            unresolvedAmountRows: 0, involvedOrderCount: 1, reconciledOrderCount: 1, pendingOrderCount: 0, statisticsSource: 'draft' });
        const sourceSearchSummary = await request(app).get('/api/outbound-dashboard/reconciliation-summary')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: '锁账搜索词' }).expect(200);
        expect(sourceSearchSummary.body.data).toMatchObject({ totalRows: 2, involvedOrderCount: 1 });

        const operationsOnly = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${salesAssistant}`).send({ label: '运营复核' }).expect(200);
        await request(app).patch(`/api/outbound-dashboard/lines/${carrier.id}/remark`)
            .set('Authorization', `Bearer ${salesAssistant}`).send({ optionId: operationsOnly.body.data.id }).expect(200);
        expect(await db.prepare(`SELECT option_id, amount_rule_snapshot, imported_allocation_cents,
            allocation_is_explicit, reconciled_amount_cents, amount_is_manual
          FROM outbound_line_remarks WHERE line_id = ?`).get(carrier.id)).toEqual({
            option_id: operationsOnly.body.data.id,
            amount_rule_snapshot: 'manual_refund',
            imported_allocation_cents: 2000,
            allocation_is_explicit: true,
            reconciled_amount_cents: 1500,
            amount_is_manual: true
        });

        await db.prepare(`UPDATE warehouse_outbound_lines
          SET data_json = jsonb_set(data_json, '{sourceAmountCents}', '4000'::jsonb)
          WHERE id IN (?, ?)`).run(carrier.id, peer.id);
        const stale = await request(app).get('/api/outbound-dashboard/lines')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(200);
        expect(stale.body.data).toHaveLength(2);
        expect(stale.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ amountStatus: 'conflict', amountIssueType: 'stale_allocation', amountCents: 4000 })
        ]));
        expect(stale.body.data.every((row: { importedAllocationCents?: number; reconciledAmountCents?: number }) =>
            row.importedAllocationCents === undefined && row.reconciledAmountCents === undefined)).toBe(true);
        const staleSummary = await request(app).get('/api/outbound-dashboard/reconciliation-summary')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(200);
        expect(staleSummary.body.data).toMatchObject({ totalRows: 2, importedAmountCents: 0, reconciledAmountCents: 0, unresolvedAmountRows: 2 });
        await saveOutboundAmountAllocations(app.locals.stagingDatabase, groupId,
            { allocations: [{ lineId: carrier.id, amountCents: 2500 }, { lineId: peer.id, amountCents: 1500 }] }, 'legacy-fixture');

        const repaired = await request(app).get('/api/outbound-dashboard/lines')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(200);
        expect(repaired.body.data.find((row: { id: string }) => row.id === carrier.id)).toMatchObject({
            amountStatus: 'package_shared', importedAllocationCents: 2500, amountInputCents: 500, reconciledAmountCents: 2000
        });

        await db.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
          VALUES (?, ?, ?, ?, ?, ?)`).run('MC-PACKAGE-RECONCILIATION', '2026-06', 1, '已锁定', json({}), json({ settlementMonth: '2026-06', locked: true }));
        await db.prepare(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
          VALUES (?, ?, 1, 'month_close', ?)`).run('month-close-package-reconciliation', '2026-06', json({
            settlementMonth: '2026-06', locked: true,
            outboundReconciliation: { version: 1, factCount: 2 }
        }));
        await db.prepare(`INSERT INTO outbound_reconciliation_month_snapshots
          (settlement_month, snapshot_version, data_json) VALUES (?, 1, ?)`).run('2026-06', json({ version: 1, facts: [
                { lineId: carrier.id, warehouseId: 'WH-RUNJIA', shopId: 'SHOP-TEST', outboundDate: '2026-06-18',
                    orderNo: 'ORDER-PACKAGE-30', amountStatus: 'package_shared', operationalSearchText: 'order-package-30',
                    sourceSearchText: '锁账搜索词', importedAllocationCents: 2500, reconciledAmountCents: 777 },
                { lineId: peer.id, warehouseId: 'WH-RUNJIA', shopId: 'SHOP-TEST', outboundDate: '2026-06-18',
                    orderNo: 'ORDER-PACKAGE-30', amountStatus: 'package_shared', operationalSearchText: 'order-package-30',
                    sourceSearchText: '锁账搜索词', importedAllocationCents: 1500, reconciledAmountCents: 333 }
            ] }));
        await request(app).patch(`/api/outbound-dashboard/lines/${peer.id}/remark`)
            .set('Authorization', `Bearer ${admin}`).send({ optionId: null, reconciledAmountCents: 1000 }).expect(409)
            .expect((response) => expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED'));
        await request(app).put(`/api/outbound-dashboard/amount-groups/${groupId}/allocations`)
            .set('Authorization', `Bearer ${admin}`).send({ allocations: [] }).expect(410)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_ALLOCATION_RETIRED'));

        const lockedSummary = await request(app).get('/api/outbound-dashboard/reconciliation-summary')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(200);
        expect(lockedSummary.body.data).toMatchObject({ statisticsSource: 'locked', importedAmountCents: 4000,
            reconciledAmountCents: 1110, differenceCents: -2890 });
        const lockedMultiTerm = await request(app).get('/api/outbound-dashboard/reconciliation-summary')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: '锁账 搜索词' }).expect(200);
        expect(lockedMultiTerm.body.data).toMatchObject({ totalRows: 2, reconciledAmountCents: 1110 });
        await db.prepare(`UPDATE roles SET permissions_json = ? WHERE id = 'supply_chain'`)
            .run(json(['dashboard.view', 'inventory.view', 'outbound.view', 'quote.view', 'quote.field.view']));
        const quoteOnly = await activatedTokenFor(app, 'liuxiaoyang', 'LockedSummaryPrivacy123!');
        const protectedSourceSearch = await request(app).get('/api/outbound-dashboard/reconciliation-summary')
            .set('Authorization', `Bearer ${quoteOnly}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: '锁账搜索词' }).expect(403);
        expect(protectedSourceSearch.body.error.code).toBe('FORBIDDEN');
        const permittedOperationalSearch = await request(app).get('/api/outbound-dashboard/reconciliation-summary')
            .set('Authorization', `Bearer ${quoteOnly}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(403);
        expect(permittedOperationalSearch.body.error.code).toBe('FORBIDDEN');
        await request(app).patch(`/api/outbound-dashboard/remark-options/${operationsOnly.body.data.id}`)
            .set('Authorization', `Bearer ${admin}`)
            .send({ label: '锁账后新名称', amountRule: 'zero' }).expect(200);
        const frozen = await request(app).get('/api/outbound-dashboard/lines')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'ORDER-PACKAGE-30' }).expect(200);
        expect(frozen.body.data.find((row: { id: string }) => row.id === carrier.id)).toMatchObject({
            remarkLabel: '运营复核', amountRule: 'manual_refund', reconciledAmountCents: 2000
        });
    });
    it('uses one NFKC-normalized package group per settlement month', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const packageData = json({ sourceAmountCents: 3000, sourceAmountField: '订单支付金额', amountGranularity: 'package' });
        const rows = [
            { id: 'WOL-NFKC-A', month: '2026-06', order: 'ORDER-NFKC-30', normalizedOrder: 'order-nfkc-30', express: 'EXP-NFKC-30' },
            { id: 'WOL-NFKC-B', month: '2026-06', order: 'ＯＲＤＥＲ－ＮＦＫＣ－３０', normalizedOrder: 'order-nfkc-30', express: 'ＥＸＰ－ＮＦＫＣ－３０' },
            { id: 'WOL-NFKC-JULY', month: '2026-07', order: 'ORDER-NFKC-30', normalizedOrder: 'order-nfkc-30', express: 'EXP-NFKC-30' }
        ];
        for (const [index, row] of rows.entries()) {
            await db.prepare(`INSERT INTO warehouse_outbound_lines
              (id, batch_id, warehouse_id, shop_id, sales_unit_id, source_sku_code, source_product_name,
               system_order_no, normalized_system_order_no, source_sub_order_no, normalized_source_sub_order_no,
               normalized_source_sku_code, quantity, outbound_date, order_no, normalized_order_no, express_no, status, data_json)
              VALUES (?, 'OBI-NFKC-RECONCILIATION', 'WH-RUNJIA', 'SHOP-TEST', 'SU-COMBO', 'SKU-COMBO', '组合装测试品',
                ?, ?, ?, ?, 'sku-combo', 1, ?, ?, ?, ?, 'active', ?)`)
                .run(row.id, `SYSTEM-NFKC-${index}`, `system-nfkc-${index}`, `SUB-NFKC-${index}`, `sub-nfkc-${index}`,
                    `${row.month}-18`, row.order, row.normalizedOrder, row.express, packageData);
        }
        const june = await request(app).get('/api/outbound-dashboard/lines')
            .set('Authorization', `Bearer ${admin}`).query({ dateFrom: '2026-06-01', dateTo: '2026-06-30', search: 'NFKC' }).expect(200);
        expect(june.body.data).toHaveLength(2);
        expect(new Set(june.body.data.map((row: { amountGroupId: string }) => row.amountGroupId)).size).toBe(1);
        expect(june.body.data.map((row: { importedAllocationCents: number }) => row.importedAllocationCents)
            .sort((left: number, right: number) => right - left)).toEqual([3000, 0]);
        const juneGroupId = june.body.data[0].amountGroupId as string;
        await db.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
          VALUES (?, ?, ?, ?, ?, ?)`).run('MC-NFKC-JULY', '2026-07', 1, '已锁定', json({}), json({ settlementMonth: '2026-07', locked: true }));
        await saveOutboundAmountAllocations(app.locals.stagingDatabase, juneGroupId,
            { allocations: june.body.data.map((row: { id: string }, index: number) => ({ lineId: row.id, amountCents: index === 0 ? 1800 : 1200 })) }, 'legacy-fixture');
        expect(await db.prepare('SELECT COUNT(*) AS count FROM outbound_line_remarks WHERE line_id = ?').get('WOL-NFKC-JULY')).toEqual({ count: 0 });
    });
    it('requires explicit confirmation before replacing one warehouse month without comparing CK identities', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await db.prepare("UPDATE platform_shops SET data_json = jsonb_set(data_json, '{shopType}', to_jsonb('self_operated'::text)) WHERE id = 'SHOP-TEST'").run();
        await db.prepare(`INSERT INTO platform_orders
          (id, platform, shop_id, order_no, normalized_order_no, source_version, status, data_json)
          VALUES ('PO-ORDER-A', '抖音', 'SHOP-TEST', 'ORDER-A', 'order-a', 1, 'active', ?)`)
            .run(json({
                id: 'PO-ORDER-A',
                platform: '抖音',
                shopId: 'SHOP-TEST',
                orderNo: 'ORDER-A',
                paidDate: '2026-06-03',
                settlementMonth: '2026-06',
                amountField: '买家实付',
                amountCents: 1000,
                sourceVersion: 1,
                status: 'active'
            }));
        const base = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const originalRows = [
            { ...base, rowNo: 1, sourceDocumentNo: 'CK-OLD-A', sourceSubOrderNo: 'SUB-A', orderNo: 'ORDER-A', expressNo: 'EXP-A', shippedAt: '2026-06-03', quantity: 2 },
            { ...base, rowNo: 2, sourceDocumentNo: 'CK-OLD-B', sourceSubOrderNo: 'SUB-B', orderNo: 'ORDER-B', expressNo: 'EXP-B', shippedAt: '2026-06-04', quantity: 3 }
        ];
        const first = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳-original.xlsx', settlementMonth: '2026-06', writeMode: 'incremental', rows: originalRows });
        expect(first.status, JSON.stringify(first.body)).toBe(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: first.body.data.batchId }).expect(200);
        expect(jsonRecord((await db.prepare(`SELECT data_json FROM staged_sales_orders
          WHERE order_no = 'ORDER-A' ORDER BY version_no DESC LIMIT 1`).get() as { data_json: string }).data_json).status).not.toBe('waiting_outbound');

        const replacementRows = [
            { ...base, rowNo: 1, systemOrderNo: 'SYSTEM-REPLACE', sourceDocumentNo: 'CK-NEW', sourceSubOrderNo: 'SUB-NEW', orderNo: 'ORDER-NEW', expressNo: 'EXP-NEW', shippedAt: '2026-06-08', quantity: 9 }
        ];
        const replacement = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳-replacement.xlsx', settlementMonth: '2026-06', writeMode: 'replace_month', rows: replacementRows }).expect(201);
        expect(replacement.body.data).toMatchObject({ writeMode: 'replace_month', confirmable: true, overwriteImpact: { totalRows: 2, totalQuantity: 5 } });
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: replacement.body.data.batchId }).expect(422)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_REPLACE_CONFIRMATION_REQUIRED'));
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: replacement.body.data.batchId, confirmMonthlyOverwrite: true }).expect(200);
        expect(await db.prepare(`SELECT order_no FROM warehouse_outbound_batch_affected_orders
          WHERE batch_id = ? ORDER BY order_no`).all(replacement.body.data.batchId)).toEqual([
            { order_no: 'ORDER-A' },
            { order_no: 'ORDER-B' },
            { order_no: 'ORDER-NEW' }
        ]);
        expect(jsonRecord((await db.prepare(`SELECT data_json FROM staged_sales_orders
          WHERE order_no = 'ORDER-A' ORDER BY version_no DESC LIMIT 1`).get() as { data_json: string }).data_json)).toMatchObject({
            orderNo: 'ORDER-A',
            status: 'waiting_outbound'
        });
        expect(await db.prepare(`SELECT order_no, quantity, system_order_no, normalized_system_order_no,
            source_sub_order_no, normalized_source_sub_order_no, normalized_source_sku_code
          FROM warehouse_outbound_lines WHERE status = 'active' ORDER BY order_no`).all()).toEqual([
            {
                order_no: 'ORDER-NEW', quantity: 9,
                system_order_no: 'SYSTEM-REPLACE', normalized_system_order_no: 'system-replace',
                source_sub_order_no: 'SUB-NEW', normalized_source_sub_order_no: 'sub-new',
                normalized_source_sku_code: base.skuCode.toLocaleLowerCase()
            }
        ]);

        const incremental = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳-incremental-after-replacement.xlsx',
                settlementMonth: '2026-06',
                writeMode: 'incremental',
                rows: [{ ...replacementRows[0], sourceDocumentNo: 'CK-LATER', quantity: 11 }]
            }).expect(201);
        const incrementalConfirmed = await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: incremental.body.data.batchId }).expect(200);
        expect(incrementalConfirmed.body.data).toMatchObject({ insertedRows: 0, updatedRows: 1 });
        expect(await db.prepare("SELECT source_document_no, quantity, status FROM warehouse_outbound_lines WHERE system_order_no = 'SYSTEM-REPLACE'").all()).toEqual([
            { source_document_no: 'CK-LATER', quantity: 11, status: 'active' }
        ]);
    });
    it.each(['replace_month', 'replace_scope'] as const)('protects manually maintained records against %s even with legacy deletion consent', async (writeMode) => {
        const app = await appForTest();
        // This regression exercises an operations-only assistant, independent from the new full default role.
        await app.locals.stagingDatabase.database.prepare("UPDATE roles SET permissions_json = ((permissions_json::jsonb - 'reconciliation.amount.field.view') || '[\"reconciliation.settings.manage\"]'::jsonb)::text WHERE id = 'sales_assistant'").run();
        const token = await adminToken(app);
        const salesAssistantToken = await activatedTokenFor(app, 'wangjiaojiao', 'ReplaceRemark123!');
        const db = app.locals.stagingDatabase.database;
        const base = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const original = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳-original-with-remark.xlsx',
                settlementMonth: '2026-06',
                writeMode: 'incremental',
                rows: [{ ...base, rowNo: 1, sourceDocumentNo: 'CK-REMARK-OLD', sourceSubOrderNo: 'SUB-OLD', orderNo: 'ORDER-REMARK-OLD', expressNo: 'EXP-REMARK-OLD', shippedAt: '2026-06-03', quantity: 2 }]
            }).expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: original.body.data.batchId }).expect(200);
        const originalLine = await db.prepare("SELECT id FROM warehouse_outbound_lines WHERE order_no = 'ORDER-REMARK-OLD'").get() as { id: string };
        const remark = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${salesAssistantToken}`).send({ label: '人工复核' }).expect(200);
        await request(app).patch(`/api/outbound-dashboard/lines/${originalLine.id}/remark`)
            .set('Authorization', `Bearer ${salesAssistantToken}`).send({ optionId: remark.body.data.id }).expect(200);

        const replacement = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳-replacement-after-remark.xlsx',
                settlementMonth: '2026-06',
                writeMode, scopeMode: writeMode === 'replace_scope' ? 'exact_date' : 'month_range', dateFrom: '2026-06-01', dateTo: '2026-06-30',
                rows: [{ ...base, rowNo: 1, sourceDocumentNo: 'CK-REMARK-NEW', sourceSubOrderNo: 'SUB-NEW', orderNo: 'ORDER-REMARK-NEW', expressNo: 'EXP-REMARK-NEW', shippedAt: '2026-06-08', quantity: 9 }]
            }).expect(201);

        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: replacement.body.data.batchId, confirmMonthlyOverwrite: true }).expect(409)
            .expect((response) => expect(response.body.error).toMatchObject({
                code: 'OUTBOUND_IMPORT_RECONCILIATION_PROTECTED',
                details: { remarkCount: 1 }
            }));
        expect(await db.prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?').get(replacement.body.data.batchId)).toEqual({ status: 'previewed' });
        expect(await db.prepare('SELECT order_no FROM warehouse_outbound_lines WHERE status = ?').all('active')).toEqual([
            { order_no: 'ORDER-REMARK-OLD' }
        ]);
        expect(await db.prepare('SELECT option_label_snapshot FROM outbound_line_remarks WHERE line_id = ?').get(originalLine.id)).toEqual({ option_label_snapshot: '人工复核' });

        const before = await db.prepare('SELECT * FROM outbound_line_remarks WHERE line_id = ?').get(originalLine.id);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: replacement.body.data.batchId, confirmMonthlyOverwrite: true, confirmRemarkDeletionCount: 1 }).expect(409)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_RECONCILIATION_PROTECTED'));
        expect(await db.prepare('SELECT order_no FROM warehouse_outbound_lines WHERE status = ?').all('active')).toEqual([
            { order_no: 'ORDER-REMARK-OLD' }
        ]);
        expect(await db.prepare('SELECT * FROM outbound_line_remarks WHERE line_id = ?').get(originalLine.id)).toEqual(before);
    });
    it.each(['quantity', 'amount', 'date', 'order', 'express', 'peer', 'peerAmount', 'peerScope', 'rawIdentity'] as const)(
        'rolls back incremental changes to reviewed financial basis: %s', async (change) => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const base = matchedRowsWithAmount(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const source = { ...base, rowNo: 1, systemOrderNo: 'SYS-REVIEWED', sourceSubOrderNo: 'SUB-REVIEWED',
            sourceDocumentNo: 'CK-REVIEWED', orderNo: 'ORDER-REVIEWED', expressNo: 'EXP-REVIEWED',
            shippedAt: '2026-06-03', quantity: 2, salesAmount: '30.00' };
        const peer = { ...source, rowNo: 2, systemOrderNo: 'SYS-Z-PEER', sourceSubOrderNo: 'SUB-PEER', shippedAt: '2026-06-10' };
        const upload = async (rows: typeof source[], scope = false) => request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`).send({ source_filename: '润佳-protected-financial-basis.xlsx',
                warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', writeMode: scope ? 'replace_scope' : 'incremental',
                ...(scope ? { scopeMode: 'exact_date', dateFrom: '2026-06-10', dateTo: '2026-06-10' } : {}),
                mappingSnapshot: amountMappingSnapshot('货品成交总价', 'package'), rows }).expect(201);
        const original = await upload(['peerAmount', 'peerScope'].includes(change) ? [source, peer] : [source]);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: original.body.data.batchId }).expect(200);
        const line = await db.prepare('SELECT id FROM warehouse_outbound_lines WHERE system_order_no = ?').get(source.systemOrderNo) as { id: string };
        const option = await request(app).post('/api/outbound-dashboard/remark-options').set('Authorization', `Bearer ${token}`)
            .send({ label: '人工金额保护', amountRule: change === 'amount' ? 'manual_refund' : 'manual_actual' }).expect(200);
        await request(app).patch(`/api/outbound-dashboard/lines/${line.id}/remark`).set('Authorization', `Bearer ${token}`)
            .send({ optionId: option.body.data.id, amountInputCents: 1234 }).expect(200);
        const beforeLines = await db.prepare('SELECT * FROM warehouse_outbound_lines ORDER BY id').all();
        const beforeRemark = await db.prepare('SELECT * FROM outbound_line_remarks WHERE line_id = ?').get(line.id);
        const altered = { ...source, ...(change === 'quantity' ? { quantity: 3 } : {}),
            ...(change === 'amount' ? { salesAmount: '35.00' } : {}),
            ...(change === 'date' ? { shippedAt: '2026-07-03' } : {}),
            ...(change === 'order' ? { orderNo: 'ORDER-CHANGED' } : {}),
            ...(change === 'express' ? { expressNo: 'EXP-CHANGED' } : {}),
            ...(change === 'rawIdentity' ? { systemOrderNo: 'sys-reviewed' } : {}) };
        const unrelated = { ...source, rowNo: 3, systemOrderNo: 'SYS-UNRELATED', sourceSubOrderNo: 'SUB-UNRELATED',
            orderNo: 'ORDER-UNRELATED', expressNo: 'EXP-UNRELATED' };
        const incoming = change === 'peer' ? [peer, unrelated]
            : change === 'peerAmount' ? [{ ...peer, salesAmount: '35.00' }, unrelated] : [altered, unrelated];
        const next = await upload(change === 'peerScope' ? [{ ...peer, quantity: 5 }] : incoming, change === 'peerScope');
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: next.body.data.batchId, confirmScopeOverwrite: true }).expect(409)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_RECONCILIATION_BASIS_CHANGED'));
        expect(await db.prepare('SELECT * FROM warehouse_outbound_lines ORDER BY id').all()).toEqual(beforeLines);
        expect(await db.prepare('SELECT * FROM outbound_line_remarks WHERE line_id = ?').get(line.id)).toEqual(beforeRemark);
        expect(await db.prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?').get(next.body.data.batchId))
            .toEqual({ status: 'previewed' });

        // Re-uploading the same financial facts, changing CK and ordinary source notes,
        // and adding an unrelated package must remain possible after reconciliation.
        const harmless = await upload([{ ...source, sourceDocumentNo: 'CK-REFRESHED' }, unrelated]);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: harmless.body.data.batchId }).expect(200);
        expect(await db.prepare('SELECT * FROM outbound_line_remarks WHERE line_id = ?').get(line.id)).toEqual(beforeRemark);
    });
    it('infers incremental mode from the three-field identity when an old preview summary lacks write mode', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const preview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳-legacy-preview.xlsx',
                settlementMonth: '2026-06',
                rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)
            }).expect(201);
        expect(preview.body.data).toMatchObject({ writeMode: 'incremental' });
        expect(preview.body.data.overwriteConfirmationRequired).toBeUndefined();
        const stored = await db.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(preview.body.data.batchId) as { data_json: unknown };
        const legacyData = jsonRecord(stored.data_json);
        const legacySummary = legacyData.summary as Record<string, unknown>;
        delete legacySummary.writeMode;
        delete legacySummary.overwriteConfirmationRequired;
        await db.prepare('UPDATE warehouse_outbound_import_batches SET data_json = ? WHERE id = ?').run(json(legacyData), preview.body.data.batchId);

        const restored = await request(app).get(`/api/outbound-import/batches/${preview.body.data.batchId}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(restored.body.data).toMatchObject({ writeMode: 'incremental' });
        expect(restored.body.data.overwriteConfirmationRequired).toBeUndefined();
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId }).expect(200);
    });
    it('preserves identifier cells as exact strings when xlsx stores them as numeric values', () => {
        const dir = join(tmpdir(), `rbos-outbound-identifiers-${randomUUID()}`);
        const file = join(dir, 'identifiers.xlsx');
        dirs.push(dir);
        writeWorkbook(file, [
            ['订单编号', '原始子订单号', '原始单号', '仓库', '店铺', '商家编码', '货品编号', '货品名称', '规格名称', '货品数量', '货品成交总价', '收件人', '收货地区', '收货地址', '物流单号', '付款时间', '发货时间'],
            [
                numericTextCell('900000000000000001'),
                numericTextCell('900000000000000002'),
                numericTextCell('5122052498405001014'),
                '安徽滁州润佳仓',
                '测试旗舰店',
                'MERCHANT-1',
                numericTextCell('00123'),
                '长数字标识测试品',
                '组合规格',
                numericTextCell('7'),
                99,
                '合成收件人',
                '合成地区',
                '合成地址',
                numericTextCell('0001234567890123456'),
                '2026-06-30 17:16:35',
                numericTextCell('46203')
            ]
        ]);
        const parsed = parseOutboundWorkbookFile(file, '6.01-30润佳山药米饮.xlsx');
        expect(parsed.rows[0]).toMatchObject({
            skuCode: '00123',
            orderNo: '5122052498405001014',
            expressNo: '0001234567890123456',
            quantity: 7,
            paidAt: '2026-06-30 17:16:35',
            shippedAt: '2026-06-30'
        });
    });
    it('converts outbound xlsx numeric dates using the workbook date system', () => {
        const dir = join(tmpdir(), `rbos-outbound-date-system-${randomUUID()}`);
        const file = join(dir, 'date-system.xlsx');
        dirs.push(dir);
        writeWorkbook(file, [
            ['订单编号', '原始子订单号', '原始单号', '仓库', '店铺', '商家编码', '货品编号', '货品名称', '规格名称', '货品数量', '货品成交总价', '收件人', '收货地区', '收货地址', '物流单号', '付款时间', '发货时间'],
            [
                'SYSTEM-1904',
                'SUB-1904',
                'ORDER-1904',
                '安徽滁州润佳仓',
                '测试旗舰店',
                'MERCHANT-1',
                'SKU-COMBO',
                '日期系统测试品',
                '组合规格',
                1,
                99,
                '合成收件人',
                '合成地区',
                '合成地址',
                'EXP-1904',
                44714,
                44714
            ]
        ], { date1904: true });
        const parsed = parseOutboundWorkbookFile(file, '6.01-30润佳山药米饮.xlsx');
        expect(parsed.rows[0]).toMatchObject({
            paidAt: '2026-06-03',
            shippedAt: '2026-06-03'
        });
    });
    it('identifies warehouses from filenames and fails closed when unknown', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase as StagingDatabase;
        expect((await identifyWarehouseFromFilename(db, '6.01-30润佳山药米饮.xlsx')).warehouseId).toBe('WH-RUNJIA');
        expect((await identifyWarehouseFromFilename(db, '6.01-6.30郴州豆奶.xlsx')).warehouseId).toBe('WH-JINGFA');
        const token = await adminToken(app);
        await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: 'unknown.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) })
            .expect(422)
            .expect((response) => {
            expect(response.body.error.code).toBe('OUTBOUND_IMPORT_WAREHOUSE_UNRECOGNIZED');
        });
    });
    it('uses explicit import context for source type, month, and warehouse selection', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
            source_filename: 'manual-upload.xlsx',
            warehouseId: 'WH-RUNJIA',
            templateType: 'runjia_chuzhou',
            settlementMonth: '2026-06',
            sourceType: 'offline_shop',
            rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)
        })
            .expect(201);
        expect(preview.body.data).toMatchObject({
            sourceFilename: 'manual-upload.xlsx',
            sourceType: 'offline_shop',
            sourceLabel: '线下店铺',
            settlementMonth: '2026-06',
            templateType: 'runjia_chuzhou',
            warehouse: { id: 'WH-RUNJIA', name: '安徽滁州润佳仓', matchedBy: '页面选择' }
        });
        const auditRow = await app.locals.stagingDatabase.database
            .prepare('SELECT action FROM audit_logs WHERE target = ?')
            .get(`出库导入 ${preview.body.data.batchId}`) as {
            action: string;
        };
        expect(auditRow.action).toBe('检查仓库出库文件');
    });
    it('keeps a selected month mismatch in preview instead of confirming the batch', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shippedAt: '2026-07-01' }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
            source_filename: 'manual-upload.xlsx',
            warehouseId: 'WH-RUNJIA',
            templateType: 'runjia_chuzhou',
            settlementMonth: '2026-06',
            sourceType: 'manual_order',
            rows
        })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(false);
        expect(preview.body.data.validationErrors).toEqual(expect.arrayContaining([
            expect.objectContaining({
                code: 'OUTBOUND_MONTH_MISMATCH',
                field: 'settlementMonth',
                message: '发货日期不属于所选数据月份 2026-06。'
            })
        ]));
    });
    it('previews uploaded xlsx workbooks without requiring frontend sheet parsing', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const preview = await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=6.01-6.30%E9%83%B4%E5%B7%9E%E8%B1%86%E5%A5%B6.xlsx&settlementMonth=2026-06')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(jingfaFixture))
            .expect(201);
        expect(preview.body.data).toMatchObject({
            sourceFilename: '6.01-6.30郴州豆奶.xlsx',
            settlementMonth: '2026-06',
            writeMode: 'incremental',
            templateType: 'jingfa_chenzhou',
            warehouse: { id: 'WH-JINGFA', name: '湖南郴州景发仓' },
            rowCount: 3
        });
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId }).expect(422);
        expect(preview.body.data.rows).toBeUndefined();
        expect(preview.body.data.sourceType).toBeUndefined();
        expect(preview.body.data.sourceLabel).toBeUndefined();
        const storedSource = await app.locals.stagingDatabase.database
            .prepare('SELECT source_type, source_label FROM warehouse_outbound_import_batches WHERE id = ?')
            .get(preview.body.data.batchId) as { source_type: string | null; source_label: string | null };
        expect(storedSource).toEqual({ source_type: null, source_label: null });
        expectNoSensitiveOutboundPreviewPayload(preview.body.data, ['199']);
    });
    it('allows sales-data importers and inventory managers to run the dedicated outbound import workflow', async () => {
        const app = await appForTest();
        const salesAssistant = await activatedTokenFor(app, 'wangjiaojiao', 'SalesOutbound123!');
        const supplyChain = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyOutbound123!');
        const systemAdmin = await adminToken(app);
        for (const token of [salesAssistant, supplyChain, systemAdmin]) {
            await request(app).get('/api/inventory/warehouses').set('Authorization', `Bearer ${token}`).expect(200);
            await request(app).get('/api/sales-units/warehouse-codes').set('Authorization', `Bearer ${token}`).expect(200);
            await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
            await request(app).get('/api/platform-shop-aliases').set('Authorization', `Bearer ${token}`).expect(200);
            await request(app).get('/api/warehouse-shop-mappings?warehouseId=WH-RUNJIA').set('Authorization', `Bearer ${token}`).expect(200);
        }
        await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=6.01-6.30%E9%83%B4%E5%B7%9E%E8%B1%86%E5%A5%B6.xlsx')
            .set('Authorization', `Bearer ${salesAssistant}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(jingfaFixture))
            .expect(201);
        const assistantPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${salesAssistant}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) })
            .expect(201);
        await request(app)
            .get(`/api/outbound-import/batches/${assistantPreview.body.data.batchId as string}`)
            .set('Authorization', `Bearer ${salesAssistant}`)
            .expect(200);
        await request(app)
            .post(`/api/outbound-import/batches/${assistantPreview.body.data.batchId as string}/recheck`)
            .set('Authorization', `Bearer ${salesAssistant}`)
            .expect(200);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${salesAssistant}`)
            .send({ batchId: assistantPreview.body.data.batchId })
            .expect(200);
        const adminPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${systemAdmin}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) })
            .expect(201);
        await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=6.01-6.30%E9%83%B4%E5%B7%9E%E8%B1%86%E5%A5%B6.xlsx')
            .set('Authorization', `Bearer ${supplyChain}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(jingfaFixture))
            .expect(201);
        const supplyPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${supplyChain}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) })
            .expect(201);
        await request(app)
            .get(`/api/outbound-import/batches/${supplyPreview.body.data.batchId as string}`)
            .set('Authorization', `Bearer ${supplyChain}`)
            .expect(200);
        await request(app)
            .post(`/api/outbound-import/batches/${supplyPreview.body.data.batchId as string}/recheck`)
            .set('Authorization', `Bearer ${supplyChain}`)
            .expect(200);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${supplyChain}`)
            .send({ batchId: supplyPreview.body.data.batchId })
            .expect(200);
        expect(adminPreview.body.data.batchId).not.toBe(supplyPreview.body.data.batchId);
    });
    it('redacts invalid sales amounts from outbound batch responses without sensitive amount permission', async () => {
        const app = await appForTest();
        const supplyChain = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyAmountRedaction123!');
        const db = app.locals.stagingDatabase.database;
        await db.prepare(`INSERT INTO warehouse_sales_rules
       (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json)
       VALUES ('WSR-AMOUNT-REDACTION', 'WH-RUNJIA', 'runjia_chuzhou', '货品成交总价', 'line', '2026-01-01', 1, 'active', ?)`).run(json({
            id: 'WSR-AMOUNT-REDACTION',
            warehouseId: 'WH-RUNJIA',
            templateType: 'runjia_chuzhou',
            amountField: '货品成交总价',
            amountGranularity: 'line',
            effectiveFrom: '2026-01-01',
            version: 1,
            status: 'active'
        }));
        const sensitiveAmount = 'SENSITIVE-OUTBOUND-AMOUNT';
        const rows = matchedRowsWithAmount(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({
            ...row,
            salesAmount: sensitiveAmount
        }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${supplyChain}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows, mappingSnapshot: amountMappingSnapshot() })
            .expect(201);
        const batchId = preview.body.data.batchId as string;
        const batch = await request(app)
            .get(`/api/outbound-import/batches/${batchId}`)
            .set('Authorization', `Bearer ${supplyChain}`)
            .expect(200);
        const rechecked = await request(app)
            .post(`/api/outbound-import/batches/${batchId}/recheck`)
            .set('Authorization', `Bearer ${supplyChain}`)
            .expect(200);
        for (const response of [preview, batch, rechecked]) {
            expect(response.body.data.validationErrors).toEqual(expect.arrayContaining([
                expect.objectContaining({
                    field: 'salesAmount',
                    code: 'WAREHOUSE_SALES_AMOUNT_INVALID'
                })
            ]));
            expect(response.body.data.validationErrors[0]).not.toHaveProperty('value');
            expect(JSON.stringify(response.body.data)).not.toContain(sensitiveAmount);
            expect(JSON.stringify(response.body.data)).not.toContain('货品成交总价');
        }
    });
    it('archives original uploads before parsing, rotates same-name originals and protects raw downloads', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase as StagingDatabase;
        const admin = await adminToken(app);
        const bytes = Buffer.from('SENSITIVE_PRICE_SHOULD_NOT_LEAK: invalid workbook');
        const path = `/api/outbound-import/source-files?${new URLSearchParams({ sourceFilename: '原始出库.xlsx' })}`;
        await request(app).post(path).set('Content-Type', 'application/octet-stream').send(bytes).expect(401);
        const first = await request(app).post(path).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(bytes).expect(201);
        const fileId = first.body.data.sourceFileId as string;
        expect(first.body.data).toMatchObject({ sourceFilename: '原始出库.xlsx', byteSize: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
        await request(app).post(`/api/outbound-import/inspect-file?sourceFileId=${fileId}`).set('Authorization', `Bearer ${admin}`).send({}).expect(422);
        const listed = await request(app).get('/api/outbound-import/source-files').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(listed.body.data.total).toBe(1);
        expect(listed.body.data.files.find((file: { sourceFileId: string }) => file.sourceFileId === fileId)).toMatchObject({ canDownload: true, latestAttempt: { stage: 'inspect', status: 'failed', errorCode: 'OUTBOUND_IMPORT_XLSX_INVALID' } });
        expectNoSensitiveOutboundData(listed.body.data);
        expect(JSON.stringify(listed.body.data)).not.toMatch(/file_content|sourceRows|content.*Buffer/);
        const downloaded = await request(app).get(`/api/outbound-import/source-files/${fileId}/download`).set('Authorization', `Bearer ${admin}`).buffer(true).parse((response, callback) => { const chunks: Buffer[] = []; response.on('data', (chunk: Buffer) => chunks.push(chunk)); response.on('end', () => callback(null, Buffer.concat(chunks))); }).expect(200);
        expect(downloaded.body).toEqual(bytes);
        expect(downloaded.headers['content-disposition']).toContain('attachment;');
        expect(downloaded.headers['cache-control']).toBe('no-store');
        await request(app).post(`/api/outbound-import/inspect-file?sourceFileId=${fileId}&sourceFilename=other.xlsx`).set('Authorization', `Bearer ${admin}`).send({}).expect(409);
        await request(app).post(`/api/outbound-import/inspect-file?sourceFileId=${fileId}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(Buffer.from('different')).expect(409);
        const second = await request(app).post(path).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(bytes).expect(201);
        expect(second.body.data.sourceFileId).not.toBe(fileId);
        await request(app).get(`/api/outbound-import/source-files/${fileId}/download`).set('Authorization', `Bearer ${admin}`).expect(410);
        await request(app).post(`/api/outbound-import/inspect-file?sourceFileId=${fileId}`).set('Authorization', `Bearer ${admin}`).send({}).expect(410);
        const latest = await request(app).get('/api/outbound-import/source-files').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(latest.body.data.files).toEqual([expect.objectContaining({ sourceFileId: second.body.data.sourceFileId, contentAvailable: true })]);
        await request(app).get('/api/outbound-import/source-files?page=0').set('Authorization', `Bearer ${admin}`).expect(400);
        await request(app).get('/api/outbound-import/source-files?page=2').set('Authorization', `Bearer ${admin}`).expect(200).expect((response) => expect(response.body.data).toEqual({ files: [], total: 1 }));
        await db.database.prepare("UPDATE roles SET permissions_json = '[\"salesData.view\",\"salesData.import\"]' WHERE id = 'supervisor'").run();
        const importer = await activatedTokenFor(app, 'liangpan', 'ArchiveImporter123!');
        const restricted = await request(app).get('/api/outbound-import/source-files').set('Authorization', `Bearer ${importer}`).expect(200);
        expect(restricted.body.data.files.every((file: { canDownload: boolean }) => file.canDownload === false)).toBe(true);
        await request(app).get(`/api/outbound-import/source-files/${fileId}/download`).set('Authorization', `Bearer ${importer}`).expect(403);
        await db.database.prepare("UPDATE roles SET permissions_json = '[\"salesData.view\"]' WHERE id = 'supervisor'").run();
        await request(app).get('/api/outbound-import/source-files').set('Authorization', `Bearer ${importer}`).expect(403);
        await request(app).post(`/api/outbound-import/inspect-file?sourceFileId=${fileId}`).set('Authorization', `Bearer ${importer}`).send({}).expect(403);
    });
    it('rearchives an unassigned original on first warehouse selection and rejects assigned warehouse mismatches', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase as StagingDatabase;
        const admin = await adminToken(app);
        const workbook = readFileSync(runjiaFixture);
        const saved = await request(app)
            .post(`/api/outbound-import/source-files?${new URLSearchParams({ sourceFilename: '待选仓出库.xlsx' })}`)
            .set('Authorization', `Bearer ${admin}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(workbook)
            .expect(201);
        const unassignedId = saved.body.data.sourceFileId as string;
        expect(saved.body.data).not.toHaveProperty('warehouseId');

        const inspected = await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({ sourceFileId: unassignedId, warehouseId: 'WH-RUNJIA' })}`)
            .set('Authorization', `Bearer ${admin}`)
            .send({})
            .expect(200);
        const assignedId = inspected.body.data.sourceFileId as string;
        expect(assignedId).not.toBe(unassignedId);
        expect((await db.query('SELECT warehouse_id FROM warehouse_outbound_source_files WHERE id = $1', [assignedId])).rows[0])
            .toEqual({ warehouse_id: 'WH-RUNJIA' });
        await request(app).get(`/api/outbound-import/source-files/${unassignedId}/download`).set('Authorization', `Bearer ${admin}`).expect(410);
        await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({ sourceFileId: assignedId, warehouseId: 'WH-JINGFA' })}`)
            .set('Authorization', `Bearer ${admin}`)
            .send({})
            .expect(409)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_SOURCE_FILE_WAREHOUSE_MISMATCH'));
        expect((await db.query<{ count: number }>('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_source_files')).rows[0]?.count).toBe(2);
    });
    it('returns the replacement source id when first-warehouse inspection fails after rearchiving', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        const saved = await request(app)
            .post(`/api/outbound-import/source-files?${new URLSearchParams({ sourceFilename: '待选仓损坏文件.xlsx' })}`)
            .set('Authorization', `Bearer ${admin}`)
            .set('Content-Type', 'application/octet-stream')
            .send(Buffer.from('invalid workbook'))
            .expect(201);
        const unassignedId = saved.body.data.sourceFileId as string;
        const failed = await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({ sourceFileId: unassignedId, warehouseId: 'WH-RUNJIA' })}`)
            .set('Authorization', `Bearer ${admin}`)
            .send({})
            .expect(422);
        const replacementId = failed.body.error.details.sourceFileId as string;
        expect(replacementId).toMatch(/^OSF-/);
        expect(replacementId).not.toBe(unassignedId);
        await request(app).get(`/api/outbound-import/source-files/${unassignedId}/download`).set('Authorization', `Bearer ${admin}`).expect(410);
        await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({ sourceFileId: replacementId, warehouseId: 'WH-RUNJIA' })}`)
            .set('Authorization', `Bearer ${admin}`)
            .send({})
            .expect(422)
            .expect((response) => expect(response.body.error.details.sourceFileId).toBe(replacementId));
    });
    it.each(['evidence', 'legacy rows', 'mixed legacy/reference rows'])('rechecks archived original bytes into new linked previews without replaying confirmation or bypassing month locks (%s)', async (evidenceMode) => {
        const app = await appForTest('rbos-outbound-evidence-', undefined, evidenceMode === 'mixed legacy/reference rows');
        const db = app.locals.stagingDatabase as StagingDatabase;
        const admin = await adminToken(app);
        const workbook = join(fixtureDir, `archive-original-${randomUUID()}.xlsx`);
        writeWorkbook(workbook, [
            ['订单编号', '出库单编号', '原始子订单号', '原始单号', '仓库', '店铺', '商家编码', '货品编号', '货品名称', '规格名称', '货品数量', '货品成交总价', '订单支付金额', '收件人', '收货地区', '收货地址', '物流单号', '付款时间', '发货时间'],
            ['ARCHIVE-SYS-1', 'ARCHIVE-CK-1', 'ARCHIVE-SUB-1', 'ARCHIVE-ORDER-1', '安徽滁州润佳仓', '测试旗舰店', 'ARCHIVE-MERCHANT-1', 'SKU-COMBO', '组合装测试品', '组合规格', 3, 99, 99, '合成收件人', '合成地区', '合成地址', 'ARCHIVE-EXP-1', '2026-06-01 10:00:00', '2026-06-02 09:00:00']
        ]);
        const bytes = readFileSync(workbook);
        const saved = await request(app).post(`/api/outbound-import/source-files?${new URLSearchParams({ sourceFilename: '润佳-历史原件.xlsx', warehouseId: 'WH-RUNJIA' })}`)
            .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(bytes).expect(201);
        const sourceFileId = saved.body.data.sourceFileId as string;
        const query = new URLSearchParams({ sourceFileId, warehouseId: 'WH-RUNJIA', settlementMonth: '2026-06', writeMode: 'incremental' });
        await db.database.prepare("UPDATE roles SET permissions_json = '[\"salesData.view\",\"salesData.import\"]' WHERE id = 'supervisor'").run();
        const importer = await activatedTokenFor(app, 'liangpan', 'ArchiveRestore123!');
        const inspection = await request(app).post(`/api/outbound-import/inspect-file?${query}`).set('Authorization', `Bearer ${importer}`).send({}).expect(200);
        expect(inspection.body.data.sourceFileId).toBe(sourceFileId);
        const first = await request(app).post(`/api/outbound-import/preview-file?${query}`).set('Authorization', `Bearer ${importer}`).send({}).expect(201);
        expect(first.body.data).toMatchObject({ sourceFileId, sourceFilename: '润佳-历史原件.xlsx', status: 'previewed', confirmable: true, rowCount: 1 });
        expectNoSensitiveOutboundPreviewPayload(first.body.data, ['99']);
        expect((await db.query('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_lines')).rows[0].count).toBe(0);
        const second = await request(app).post(`/api/outbound-import/preview-file?${query}`).set('Authorization', `Bearer ${admin}`).send({}).expect(201);
        expect(second.body.data.batchId).not.toBe(first.body.data.batchId);
        expect((await db.query('SELECT source_file_id FROM warehouse_outbound_import_batches WHERE id = $1', [second.body.data.batchId])).rows[0].source_file_id).toBe(sourceFileId);
        await request(app).post(`/api/outbound-import/batches/${second.body.data.batchId}/recheck`).set('Authorization', `Bearer ${admin}`).expect(200);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${admin}`).send({ batchId: second.body.data.batchId }).expect(200);
        expect((await db.query(`SELECT stage, status, COUNT(*)::integer AS count
          FROM warehouse_outbound_source_file_attempts WHERE batch_id = $1 AND stage IN ('recheck', 'confirm')
          GROUP BY stage, status ORDER BY stage`, [second.body.data.batchId])).rows).toEqual([
            { stage: 'confirm', status: 'succeeded', count: 1 },
            { stage: 'recheck', status: 'succeeded', count: 1 }
        ]);
        const listed = await request(app).get('/api/outbound-import/source-files').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(listed.body.data.files[0]).toMatchObject({ sourceFileId, batchId: second.body.data.batchId, batchStatus: 'confirmed' });
        const repeated = await request(app).post(`/api/outbound-import/preview-file?${query}`).set('Authorization', `Bearer ${admin}`).send({}).expect(201);
        if (evidenceMode !== 'evidence') {
            const legacyBatchIds = evidenceMode === 'legacy rows'
                ? [first.body.data.batchId, second.body.data.batchId, repeated.body.data.batchId]
                : [first.body.data.batchId];
            for (const batchId of legacyBatchIds) await legacyInlineBatchFixture(app, batchId as string);
            if (evidenceMode === 'mixed legacy/reference rows') {
                // JSONB numeric equality ignores scale. Old wire text must retain that equivalence.
                await db.query(`UPDATE warehouse_outbound_import_rows SET source_json = jsonb_set(
                  jsonb_set(source_json::jsonb, '{sourceIndex}', ((source_json::jsonb ->> 'sourceIndex') || '.0')::jsonb),
                  '{rowNo}', ((source_json::jsonb ->> 'rowNo') || '.00')::jsonb)::text WHERE batch_id = $1`, [first.body.data.batchId]);
                const scaled = (await db.query('SELECT source_json FROM warehouse_outbound_import_rows WHERE batch_id = $1', [first.body.data.batchId])).rows[0];
                expect(scaled.source_json).toContain('"sourceIndex": 1.0');
            }
            await db.query(`UPDATE warehouse_outbound_import_batches
              SET data_json = data_json - 'taskEvidence'
              WHERE id = ANY($1::text[])`, [[first.body.data.batchId, second.body.data.batchId, repeated.body.data.batchId]]);
        }
        const actionable = await request(app).get('/api/outbound-import/pending').set('Authorization', `Bearer ${importer}`).expect(200);
        expect(actionable.body.data).toMatchObject({
            batches: [],
            total: 0,
            counts: { actionable: 0, history: 2, completedElsewhere: 2, historicalReview: 0 }
        });
        const history = await request(app).get('/api/outbound-import/pending?view=history').set('Authorization', `Bearer ${importer}`).expect(200);
        expect(history.body.data).toMatchObject({
            total: 2
        });
        expect(history.body.data.batches).toEqual(expect.arrayContaining([expect.objectContaining({
                batchId: first.body.data.batchId,
                status: 'previewed',
                taskState: 'completed_elsewhere',
                relatedBatchId: second.body.data.batchId
            }), expect.objectContaining({
                batchId: repeated.body.data.batchId,
                status: 'previewed',
                taskState: 'completed_elsewhere',
                relatedBatchId: second.body.data.batchId
            })]));
        expect(JSON.stringify(history.body.data)).not.toMatch(/sourceRows|mappingSnapshot|validationErrors|salesAmount|sourceAmount|orderNo|expressNo/);
        const recovered = await request(app).get(`/api/outbound-import/batches/${first.body.data.batchId as string}`).set('Authorization', `Bearer ${importer}`).expect(200);
        expect(recovered.body.data).toMatchObject({
            batchId: first.body.data.batchId,
            status: 'previewed',
            confirmable: false,
            recheckable: false,
            recoveryTask: {
                taskState: 'completed_elsewhere',
                relatedBatchId: second.body.data.batchId
            }
        });
        await db.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
            VALUES ('MC-ARCHIVE-LOCK', '2026-06', 1, '已锁定', '{}', '{}')`).run();
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${admin}`).send({ batchId: first.body.data.batchId }).expect(409)
            .expect((response) => expect(response.body.error).toMatchObject({
                code: 'OUTBOUND_IMPORT_COMPLETED_ELSEWHERE',
                details: { relatedBatchId: second.body.data.batchId }
            }));
        await request(app).post(`/api/outbound-import/batches/${first.body.data.batchId as string}/recheck`).set('Authorization', `Bearer ${admin}`).expect(409)
            .expect((response) => expect(response.body.error).toMatchObject({
                code: 'OUTBOUND_IMPORT_COMPLETED_ELSEWHERE',
                details: { relatedBatchId: second.body.data.batchId }
            }));
        expect((await db.query(`SELECT COUNT(*)::integer AS count FROM warehouse_outbound_source_file_attempts
          WHERE batch_id = $1 AND stage = 'confirm'`, [first.body.data.batchId])).rows[0].count).toBe(0);
        const after = await request(app).get(`/api/outbound-import/source-files/${sourceFileId}/download`).set('Authorization', `Bearer ${admin}`).buffer(true).parse((response, callback) => { const chunks: Buffer[] = []; response.on('data', (chunk: Buffer) => chunks.push(chunk)); response.on('end', () => callback(null, Buffer.concat(chunks))); }).expect(200);
        expect(after.body).toEqual(bytes);
        if (evidenceMode !== 'evidence') {
            // Explicit JSON null is not missing evidence and must not enable the
            // legacy fallback that the previous assertions exercised.
            await db.query(`UPDATE warehouse_outbound_import_batches
              SET data_json = jsonb_set(data_json, '{taskEvidence}', 'null'::jsonb)
              WHERE id = ANY($1::text[])`, [[first.body.data.batchId, second.body.data.batchId]]);
            const explicitNull = await request(app).get('/api/outbound-import/pending?view=history')
                .set('Authorization', `Bearer ${importer}`).expect(200);
            expect(explicitNull.body.data.batches).toEqual(expect.arrayContaining([
                expect.objectContaining({ batchId: first.body.data.batchId, taskState: 'historical_review' })
            ]));
            await db.query(`UPDATE warehouse_outbound_import_batches
              SET data_json = data_json - 'taskEvidence'
              WHERE id = ANY($1::text[])`, [[first.body.data.batchId, second.body.data.batchId]]);
            const beforeMismatch = await db.query<{ row_no: number; source_json: string }>(
                'SELECT row_no, source_json FROM warehouse_outbound_import_rows WHERE batch_id = $1 ORDER BY row_no', [first.body.data.batchId]);
            await db.query(`UPDATE warehouse_outbound_import_rows
              SET source_json = jsonb_set(source_json::jsonb, '{quantity}', '999'::jsonb)::text
              WHERE batch_id = $1`, [first.body.data.batchId]);
            const differentRows = await request(app).get('/api/outbound-import/pending?view=history')
                .set('Authorization', `Bearer ${importer}`).expect(200);
            expect(differentRows.body.data.batches).toEqual(expect.arrayContaining([
                expect.objectContaining({ batchId: first.body.data.batchId, taskState: 'historical_review' }),
                expect.objectContaining({ batchId: repeated.body.data.batchId, taskState: 'completed_elsewhere' })
            ]));
            // Raw-only changes are also semantic differences, even if the business projection is identical.
            for (const row of beforeMismatch.rows) {
                const original = jsonRecord(row.source_json);
                await db.query('UPDATE warehouse_outbound_import_rows SET source_json = $1 WHERE batch_id = $2 AND row_no = $3',
                    [json({ ...original, sourceValues: { ...jsonRecord(original.sourceValues), 备注: 'different-legacy-raw-only' } }), first.body.data.batchId, row.row_no]);
            }
            const differentRaw = await request(app).get('/api/outbound-import/pending?view=history')
                .set('Authorization', `Bearer ${importer}`).expect(200);
            expect(differentRaw.body.data.batches).toEqual(expect.arrayContaining([
                expect.objectContaining({ batchId: first.body.data.batchId, taskState: 'historical_review' }),
                expect.objectContaining({ batchId: repeated.body.data.batchId, taskState: 'completed_elsewhere' })
            ]));
        }
        expect((await db.query('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_source_files')).rows[0].count).toBe(1);
    });
    it('serializes equivalent confirmations and rejects the second writer after the warehouse lock', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase as StagingDatabase;
        const admin = await adminToken(app);
        const workbook = join(fixtureDir, `concurrent-equivalent-${randomUUID()}.xlsx`);
        writeWorkbook(workbook, [
            ['订单编号', '出库单编号', '原始子订单号', '原始单号', '仓库', '店铺', '商家编码', '货品编号', '货品名称', '规格名称', '货品数量', '货品成交总价', '订单支付金额', '收件人', '收货地区', '收货地址', '物流单号', '付款时间', '发货时间'],
            ['CONCURRENT-SYS-1', 'CONCURRENT-CK-1', 'CONCURRENT-SUB-1', 'CONCURRENT-ORDER-1', '安徽滁州润佳仓', '测试旗舰店', 'CONCURRENT-MERCHANT-1', 'SKU-COMBO', '组合装测试品', '组合规格', 3, 99, 99, '合成收件人', '合成地区', '合成地址', 'CONCURRENT-EXP-1', '2026-06-01 10:00:00', '2026-06-02 09:00:00']
        ]);
        const saved = await request(app).post(`/api/outbound-import/source-files?${new URLSearchParams({ sourceFilename: '润佳-并发原件.xlsx', warehouseId: 'WH-RUNJIA' })}`)
            .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(readFileSync(workbook)).expect(201);
        const query = new URLSearchParams({
            sourceFileId: saved.body.data.sourceFileId,
            warehouseId: 'WH-RUNJIA',
            settlementMonth: '2026-06',
            writeMode: 'incremental'
        });
        const first = await request(app).post(`/api/outbound-import/preview-file?${query}`).set('Authorization', `Bearer ${admin}`).send({}).expect(201);
        const second = await request(app).post(`/api/outbound-import/preview-file?${query}`).set('Authorization', `Bearer ${admin}`).send({}).expect(201);
        const warehouseLock = await db.pool.connect();
        await warehouseLock.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', ['warehouse-outbound:WH-RUNJIA']);
        const firstConfirmation = request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${admin}`)
            .send({ batchId: first.body.data.batchId }).then((response) => response);
        const secondConfirmation = request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${admin}`)
            .send({ batchId: second.body.data.batchId }).then((response) => response);
        let bothWaiting = false;
        try {
            for (let attempt = 0; attempt < 100; attempt += 1) {
                const waiting = await db.query<{ count: number }>(`SELECT COUNT(*)::integer AS count
                  FROM pg_stat_activity
                  WHERE datname = current_database() AND wait_event = 'advisory'
                    AND query LIKE 'SELECT pg_advisory_xact_lock%'`);
                if (Number(waiting.rows[0]?.count ?? 0) >= 2) {
                    bothWaiting = true;
                    break;
                }
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
        }
        finally {
            await warehouseLock.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', ['warehouse-outbound:WH-RUNJIA']);
            warehouseLock.release();
        }
        const confirmations = await Promise.all([firstConfirmation, secondConfirmation]);
        expect(bothWaiting, 'both confirmations must reach the serialized warehouse write boundary').toBe(true);
        expect(confirmations.map((response) => response.status).sort()).toEqual([200, 409]);
        const rejected = confirmations.find((response) => response.status === 409)!;
        const completed = confirmations.find((response) => response.status === 200)!;
        expect(rejected.body.error).toMatchObject({
            code: 'OUTBOUND_IMPORT_COMPLETED_ELSEWHERE',
            details: { relatedBatchId: completed.body.data.batchId }
        });
        expect((await db.query('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_lines')).rows[0].count).toBe(1);
        const attempts = await db.query<{ batch_id: string; status: string; error_code: string | null }>(`SELECT batch_id, status, error_code
          FROM warehouse_outbound_source_file_attempts WHERE stage = 'confirm' ORDER BY batch_id`);
        expect(attempts.rows).toEqual(expect.arrayContaining([
            { batch_id: completed.body.data.batchId, status: 'succeeded', error_code: null },
            { batch_id: rejected.body.error.details.relatedBatchId === first.body.data.batchId ? second.body.data.batchId : first.body.data.batchId,
                status: 'failed', error_code: 'OUTBOUND_IMPORT_COMPLETED_ELSEWHERE' }
        ]));
    });
    it('preserves original bytes for legacy direct file requests even when parsing fails', async () => {
        const app = await appForTest();
        const admin = await adminToken(app);
        await request(app).post(`/api/outbound-import/preview-file?${new URLSearchParams({ sourceFilename: '润佳-解析失败.xlsx' })}`)
            .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(Buffer.from('invalid')).expect(422);
        const files = await request(app).get('/api/outbound-import/source-files').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(files.body.data.total).toBe(1);
        expect(files.body.data.files[0]).toMatchObject({ sourceFilename: '润佳-解析失败.xlsx', latestAttempt: { stage: 'preview', status: 'failed' } });
        expect(files.body.data.files[0].batchId).toBeUndefined();
    });
    it('merges monthly confirmed identities without duplicating uploads or admitting pending rows and exports only permitted fields', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase as StagingDatabase;
        const admin = await adminToken(app);
        const base = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const post = async (rows: StandardOutboundImportRow[], confirm = true) => {
            const preview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${admin}`)
                .send({ sourceFilename: '润佳-合并测试.xlsx', warehouseId: 'WH-RUNJIA', settlementMonth: '2026-06', writeMode: 'incremental', rows }).expect(201);
            if (confirm) await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${admin}`).send({ batchId: preview.body.data.batchId }).expect(200);
            return preview.body.data.batchId as string;
        };
        await post([{ ...base, quantity: 3 }]);
        const newer = { ...base, systemOrderNo: 'MONTH-MERGE-NEW', sourceSubOrderNo: 'MONTH-MERGE-SUB', orderNo: 'MONTH-MERGE-ORDER', expressNo: 'MONTH-MERGE-EXP', quantity: 4 };
        await post([newer]);
        await post([newer]);
        await post([{ ...newer, systemOrderNo: 'PENDING-NOT-MERGED', quantity: 100 }], false);
        const summary = await request(app).get('/api/outbound-import/monthly-data').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(summary.body.data).toMatchObject({ total: 1, months: [{ warehouseId: 'WH-RUNJIA', month: '2026-06', rowCount: 2, totalQuantity: 7, canExport: true }] });
        const file = await request(app).get('/api/outbound-import/monthly-data/export?warehouseId=WH-RUNJIA&month=2026-06').set('Authorization', `Bearer ${admin}`).buffer(true).parse((response, callback) => { const chunks: Buffer[] = []; response.on('data', (chunk: Buffer) => chunks.push(chunk)); response.on('end', () => callback(null, Buffer.concat(chunks))); }).expect(200);
        const xml = Object.values(unzipSync(file.body as Buffer)).map((value) => strFromU8(value)).join('\n');
        expect(xml).toContain('MONTH-MERGE-NEW');
        expect(xml).not.toContain('PENDING-NOT-MERGED');
        expect(xml).toContain('导入分配金额');
        expect(xml).not.toMatch(/对账金额|合成收件人|合成地址/);
        await db.database.prepare("UPDATE roles SET permissions_json = '[\"salesData.view\",\"salesData.import\"]' WHERE id = 'supervisor'").run();
        const viewer = await activatedTokenFor(app, 'liangpan', 'MonthlyMerge123!');
        await request(app).get('/api/outbound-import/monthly-data').set('Authorization', `Bearer ${viewer}`).expect(200)
            .expect((response) => expect(response.body.data.months[0].canExport).toBe(false));
        await request(app).get('/api/outbound-import/monthly-data/export?warehouseId=WH-RUNJIA&month=2026-06').set('Authorization', `Bearer ${viewer}`).expect(403);
        await db.database.prepare("UPDATE roles SET permissions_json = '[\"salesData.view\",\"salesData.import\",\"reconciliation.view\",\"reconciliation.export\"]' WHERE id = 'supervisor'").run();
        const redacted = await request(app).get('/api/outbound-import/monthly-data/export?warehouseId=WH-RUNJIA&month=2026-06').set('Authorization', `Bearer ${viewer}`).buffer(true).parse((response, callback) => { const chunks: Buffer[] = []; response.on('data', (chunk: Buffer) => chunks.push(chunk)); response.on('end', () => callback(null, Buffer.concat(chunks))); }).expect(200);
        const redactedXml = Object.values(unzipSync(redacted.body as Buffer)).map((value) => strFromU8(value)).join('\n');
        expect(redactedXml).toContain('MONTH-MERGE-NEW');
        expect(redactedXml).not.toMatch(/金额|合成收件人|合成地址/);
        await request(app).get('/api/outbound-import/monthly-data/export?warehouseId=WH-RUNJIA&month=2026-13').set('Authorization', `Bearer ${admin}`).expect(422);
        await request(app).get('/api/outbound-import/monthly-data/export?warehouseId=WH-RUNJIA&month=2026-07').set('Authorization', `Bearer ${admin}`).expect(404);
        await request(app).get('/api/outbound-import/monthly-data?page=2').set('Authorization', `Bearer ${admin}`).expect(200)
            .expect((response) => expect(response.body.data).toEqual({ months: [], total: 1 }));
    });
    it('discovers old pending imports before pagination, preserves read permissions and exposes only recovery metadata', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase as StagingDatabase;
        const admin = await adminToken(app);
        await db.database.prepare("UPDATE roles SET permissions_json = '[\"salesData.view\"]' WHERE id = 'supervisor'").run();
        const viewer = await activatedTokenFor(app, 'liangpan', 'PendingHistory123!');
        const preview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) })
            .expect(201);
        const batchId = preview.body.data.batchId as string;
        await db.query("UPDATE warehouse_outbound_import_batches SET created_at = '2020-01-01T00:00:00Z' WHERE id = $1", [batchId]);
        // Fixture-only completed uploads prove the pending query filters before LIMIT.
        await db.query(`INSERT INTO warehouse_outbound_import_batches
            (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json, created_at)
            SELECT 'PENDING-HISTORY-' || n, warehouse_id, source_filename, template_type,
                CASE WHEN n <= 120 THEN 'confirmed' WHEN n <= 127 THEN 'previewed'
                    WHEN n <= 132 THEN 'processing' WHEN n <= 137 THEN 'confirming' ELSE 'reconciling' END,
                row_count, validation_json, data_json, '2026-09-06T00:00:00Z'
            FROM warehouse_outbound_import_batches CROSS JOIN generate_series(1, 142) AS n WHERE id = $1`, [batchId]);
        await request(app).get('/api/outbound-import/pending').expect(401);
        const first = await request(app).get('/api/outbound-import/pending').set('Authorization', `Bearer ${viewer}`).expect(200);
        expect(first.body.data.total).toBe(23);
        expect(first.body.data.batches).toHaveLength(20);
        expect(first.body.data.batches.every((batch: { status: string }) => ['previewed', 'processing', 'confirming', 'reconciling'].includes(batch.status))).toBe(true);
        expect(JSON.stringify(first.body.data)).not.toMatch(/sourceRows|mappingSnapshot|validationErrors|salesAmount|sourceAmount|orderNo|expressNo/);
        const second = await request(app).get('/api/outbound-import/pending?page=2').set('Authorization', `Bearer ${viewer}`).expect(200);
        expect(second.body.data.batches).toHaveLength(3);
        expect(second.body.data.batches.at(-1)).toMatchObject({ batchId, status: 'previewed', warehouseId: 'WH-RUNJIA' });
        const beyond = await request(app).get('/api/outbound-import/pending?page=3').set('Authorization', `Bearer ${viewer}`).expect(200);
        expect(beyond.body.data).toEqual({
            batches: [],
            total: 23,
            counts: {
                actionable: 23,
                history: 0,
                running: 15,
                ready: 8,
                needsAttention: 0,
                completedElsewhere: 0,
                historicalReview: 0
            }
        });
        await request(app).get('/api/outbound-import/pending?page=-1').set('Authorization', `Bearer ${viewer}`).expect(400);
        await request(app).get('/api/outbound-import/pending?view=unknown').set('Authorization', `Bearer ${viewer}`).expect(400)
            .expect((response) => expect(response.body.error.code).toBe('INVALID_OUTBOUND_IMPORT_TASK_VIEW'));
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${viewer}`).send({ batchId }).expect(403);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${admin}`).send({ batchId }).expect(200);
        const after = await request(app).get('/api/outbound-import/pending?page=2').set('Authorization', `Bearer ${viewer}`).expect(200);
        expect(after.body.data.total).toBe(22);
        expect(after.body.data.batches.some((batch: { batchId: string }) => batch.batchId === batchId)).toBe(false);
        await db.database.prepare("UPDATE roles SET permissions_json = '[]' WHERE id = 'supervisor'").run();
        await request(app).get('/api/outbound-import/pending').set('Authorization', `Bearer ${viewer}`).expect(403);
    });
    it('separates actionable imports from non-equivalent historical overlaps without trusting filenames or partial metadata', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase as StagingDatabase;
        const admin = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const createPreview = async (sourceFilename: string, rows: StandardOutboundImportRow[], extra: Record<string, unknown> = {}) => {
            const response = await request(app).post('/api/outbound-import/preview')
                .set('Authorization', `Bearer ${admin}`)
                .send({ source_filename: sourceFilename, warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows, ...extra });
            expect(response.status, JSON.stringify(response.body)).toBe(201);
            await db.query("UPDATE warehouse_outbound_import_batches SET created_at = '2026-01-01T00:00:00Z' WHERE id = $1", [response.body.data.batchId]);
            return response.body.data.batchId as string;
        };
        const insertSource = async (id: string, content: Buffer) => {
            await db.query(`INSERT INTO warehouse_outbound_source_files
              (id, warehouse_id, original_filename, file_content, sha256, byte_size, uploaded_by_user_id, uploaded_by_name, created_at)
              VALUES ($1, 'WH-RUNJIA', '同名出库.xlsx', $2, $3, $4, 'fixture-user', '测试用户', '2026-01-01T00:00:00Z')`,
            [id, content, createHash('sha256').update(content).digest('hex'), content.length]);
        };
        const cloneCompleted = async (previewId: string, completedId: string, sourceFileId: string) => {
            // Fixture-only completed rows isolate task classification. They never create
            // outbound business lines or bypass the production confirmation workflow.
            await db.query(`INSERT INTO warehouse_outbound_import_batches
              (id, warehouse_id, source_file_id, source_filename, template_type, source_type, source_label,
               settlement_month, status, period_start, period_end, row_count, validation_json, operator,
               data_json, created_at, posted_at)
              SELECT $2, warehouse_id, $3, source_filename, template_type, source_type, source_label,
               settlement_month, 'confirmed', period_start, period_end, row_count, validation_json, operator,
               data_json, '2026-01-02T00:00:00Z', '2026-01-02T00:01:00Z'
              FROM warehouse_outbound_import_batches WHERE id = $1`, [previewId, completedId, sourceFileId]);
        };

        const differentFilePreview = await createPreview('同名出库.xlsx', [baseRow]);
        await insertSource('SOURCE-DIFFERENT-A', Buffer.from('first workbook'));
        await insertSource('SOURCE-DIFFERENT-B', Buffer.from('different workbook'));
        await db.query('UPDATE warehouse_outbound_import_batches SET source_file_id = $2 WHERE id = $1', [differentFilePreview, 'SOURCE-DIFFERENT-A']);
        await cloneCompleted(differentFilePreview, 'COMPLETED-DIFFERENT-FILE', 'SOURCE-DIFFERENT-B');

        const mappingPreview = await createPreview('映射不同.xlsx', [baseRow], {
            dateFrom: '2026-06-01', dateTo: '2026-06-30', scopeMode: 'exact_date', writeMode: 'incremental'
        });
        const scopePreview = await createPreview('范围不同.xlsx', [baseRow], {
            dateFrom: '2026-06-01', dateTo: '2026-06-30', scopeMode: 'exact_date', writeMode: 'incremental'
        });
        await insertSource('SOURCE-SAME-CONTENT', Buffer.from('shared workbook'));
        await db.query('UPDATE warehouse_outbound_import_batches SET source_file_id = $2 WHERE id IN ($1, $3)', [mappingPreview, 'SOURCE-SAME-CONTENT', scopePreview]);
        await cloneCompleted(mappingPreview, 'COMPLETED-DIFFERENT-MAPPING', 'SOURCE-SAME-CONTENT');
        await db.query(`UPDATE warehouse_outbound_import_batches
          SET data_json = jsonb_set(data_json, '{mappingSnapshot,fields}', '{"skuCode":"另一货品列"}'::jsonb, true)
          WHERE id = 'COMPLETED-DIFFERENT-MAPPING'`);
        await cloneCompleted(scopePreview, 'COMPLETED-DIFFERENT-SCOPE', 'SOURCE-SAME-CONTENT');
        await db.query(`UPDATE warehouse_outbound_import_batches
          SET data_json = jsonb_set(data_json, '{summary,importScope}',
            '{"mode":"exact_date","start":"2026-06-02","end":"2026-06-30"}'::jsonb, true)
          WHERE id = 'COMPLETED-DIFFERENT-SCOPE'`);

        const ready = await createPreview('无关联待确认.xlsx', [{ ...baseRow, shippedAt: '2024-01-15' }]);
        const needsAttention = await createPreview('存在阻断问题.xlsx', [{ ...baseRow, shippedAt: '不是日期' }]);
        const unknownState = await createPreview('旧状态待核实.xlsx', [{ ...baseRow, shippedAt: '2023-01-15' }]);
        await db.query(`UPDATE warehouse_outbound_import_batches
          SET data_json = data_json #- '{summary,confirmable}' WHERE id = $1`, [unknownState]);

        const actionable = await request(app).get('/api/outbound-import/pending').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(actionable.body.data).toMatchObject({
            total: 3,
            counts: {
                actionable: 3,
                history: 3,
                ready: 1,
                needsAttention: 2,
                completedElsewhere: 0,
                historicalReview: 3
            }
        });
        expect(actionable.body.data.batches).toEqual(expect.arrayContaining([
            expect.objectContaining({ batchId: ready, taskState: 'ready', relatedBatchId: null }),
            expect.objectContaining({ batchId: needsAttention, taskState: 'needs_attention', reason: expect.stringContaining('明细校验问题'), relatedBatchId: null }),
            expect.objectContaining({ batchId: unknownState, taskState: 'needs_attention', reason: expect.stringContaining('检查状态待核实'), relatedBatchId: null })
        ]));
        const history = await request(app).get('/api/outbound-import/pending?view=history').set('Authorization', `Bearer ${admin}`).expect(200);
        expect(history.body.data.total).toBe(3);
        expect(history.body.data.batches).toEqual(expect.arrayContaining([
            expect.objectContaining({ batchId: differentFilePreview, sourceFilename: '同名出库.xlsx', taskState: 'historical_review' }),
            expect.objectContaining({ batchId: mappingPreview, taskState: 'historical_review' }),
            expect.objectContaining({ batchId: scopePreview, taskState: 'historical_review' })
        ]));
        expect(history.body.data.batches.every((batch: { taskState: string }) => batch.taskState !== 'completed_elsewhere')).toBe(true);
        expect(JSON.stringify(history.body.data)).not.toMatch(/sourceRows|mappingSnapshot|validationErrors|salesAmount|sourceAmount|orderNo|expressNo|shared workbook/);
    });
    it('returns authoritative read-only task history without source rows, signatures, or sensitive row fields', async () => {
        const app = await appForTest();
        await app.locals.stagingDatabase.database.prepare("UPDATE roles SET permissions_json = (permissions_json::jsonb || '[\"salesData.view\"]'::jsonb)::text WHERE id = 'supervisor'").run();
        const admin = await adminToken(app);
        const viewer = await activatedTokenFor(app, 'liangpan', 'SalesHistory123!');
        const supplyChain = await activatedTokenFor(app, 'liuxiaoyang', 'SupplyHistory123!');
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            source_filename: 'history-safe.xlsx',
            warehouseId: 'WH-RUNJIA',
            templateType: 'runjia_chuzhou',
            settlementMonth: '2026-06',
            sourceType: 'manual_order',
            rows: [{ ...baseRow, previewSignature: 'SECRET-SIGNATURE', privateWorkbookColumn: 'SECRET-SOURCE-CELL' }]
        })
            .expect(201);
        await app.locals.stagingDatabase.database
            .prepare(`UPDATE warehouse_outbound_import_batches
         SET data_json = jsonb_set(data_json, '{sourceRows,0,scalabilityMarker}', to_jsonb('TASK-HISTORY-FULL-PAYLOAD'::text)),
             source_type = NULL,
             source_label = NULL,
             settlement_month = NULL
         WHERE id = ?`)
            .run(preview.body.data.batchId);
        const jsonParse = vi.spyOn(JSON, 'parse');
        const history = await request(app).get('/api/sales-data/tasks').set('Authorization', `Bearer ${viewer}`).expect(200);
        const parsedFullPayload = jsonParse.mock.calls.some(([value]) => typeof value === 'string' && value.includes('TASK-HISTORY-FULL-PAYLOAD'));
        jsonParse.mockRestore();
        expect(parsedFullPayload, 'task history must not load and parse the complete batch data_json payload').toBe(false);
        expect(history.body.data).toEqual([
            expect.objectContaining({
                batchId: preview.body.data.batchId,
                taskType: 'warehouse_outbound',
                status: 'previewed',
                sourceFilename: 'history-safe.xlsx',
                settlementMonth: '2026-06',
                rowCount: 1
            })
        ]);
        expect(JSON.stringify(history.body.data)).not.toMatch(/sourceRows|previewSignature|SECRET-SIGNATURE|SECRET-SOURCE-CELL|orderNo|expressNo/);
        const batch = await request(app)
            .get(`/api/outbound-import/batches/${preview.body.data.batchId as string}`)
            .set('Authorization', `Bearer ${viewer}`)
            .expect(200);
        expect(batch.body.data).toMatchObject({ batchId: preview.body.data.batchId, status: 'previewed', rowCount: 1 });
        expect(batch.body.data.confirmable).toBe(false);
        expect(batch.body.data.recheckable).toBe(false);
        expect(JSON.stringify(batch.body.data)).not.toMatch(/sourceRows|previewSignature|SECRET-SIGNATURE|SECRET-SOURCE-CELL|orderNo|expressNo/);
        await request(app).get('/api/sales-data/tasks').set('Authorization', `Bearer ${supplyChain}`).expect(403);
        await request(app)
            .get(`/api/outbound-import/batches/${preview.body.data.batchId as string}`)
            .set('Authorization', `Bearer ${supplyChain}`)
            .expect(200);
    });
    it('exposes only shop conflicts to mapping managers without granting import writes', async () => {
        const app = await appForTest();
        await app.locals.stagingDatabase.database.prepare("UPDATE roles SET permissions_json = '[\"salesData.view\",\"platformShop.manage\"]' WHERE id = 'supervisor'").run();
        const admin = await adminToken(app);
        const manager = await activatedTokenFor(app, 'liangpan', 'MappingOnly123!');
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const preview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${admin}`)
            .send({ source_filename: 'mapping-only.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', settlementMonth: '2026-06', sourceType: 'manual_order', rows: [{ ...baseRow, shopName: 'NEW-MAPPING-ONLY-SHOP', skuCode: 'NEW-PRIVATE-SKU' }] })
            .expect(201);
        const batchId = preview.body.data.batchId as string;
        const batch = await request(app).get(`/api/outbound-import/batches/${batchId}`)
            .set('Authorization', `Bearer ${manager}`).expect(200);
        expect(batch.body.data).toMatchObject({ unmatchedShops: ['NEW-MAPPING-ONLY-SHOP'], recheckable: true, confirmable: false, unmatchedSkuCodes: [], validationErrors: [] });
        expect(JSON.stringify(batch.body.data)).not.toMatch(/sourceRows|NEW-PRIVATE-SKU/);
        await request(app).post(`/api/outbound-import/batches/${batchId}/recheck`).set('Authorization', `Bearer ${manager}`).send({}).expect(403);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${manager}`).send({ batchId }).expect(403);
    });
    it('previews uploaded xlsx workbooks with explicit page-selected import context', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const preview = await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=manual-upload.xlsx&warehouseId=WH-JINGFA&settlementMonth=2026-06&sourceType=offline_shop')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(jingfaFixture))
            .expect(201);
        expect(preview.body.data).toMatchObject({
            sourceFilename: 'manual-upload.xlsx',
            sourceType: 'offline_shop',
            sourceLabel: '线下店铺',
            settlementMonth: '2026-06',
            templateType: 'jingfa_chenzhou',
            warehouse: { id: 'WH-JINGFA', name: '湖南郴州景发仓', matchedBy: '页面选择' }
        });
        expectNoSensitiveOutboundPreviewPayload(preview.body.data, ['199']);
    });
    it('inspects multiple worksheets, supports a non-first header row, and uses an explicit mapping without changing warehouse defaults', async () => {
        const app = await appForTest('rbos-outbound-workbook-selection-', true);
        const token = await adminToken(app);
        const salesAssistant = await activatedTokenFor(app, 'wangjiaojiao', 'WorkbookSalesAssistant123!');
        const supplyChain = await activatedTokenFor(app, 'liuxiaoyang', 'WorkbookAmountRedaction123!');
        const db = app.locals.stagingDatabase.database;
        const workbook = join(fixtureDir, `multiple-sheets-${randomUUID()}.xlsx`);
        writeWorkbookSheets(workbook, [
            { name: '说明', rows: [['本工作表不用于导入']] },
            { name: '导入数据', rows: [
                ['景发仓出库数据'],
                ['请勿修改表头'],
                ['系统编号', '明细编号', '门店', '仓库编码', '数量', '订单', '出库日期', '金额', '运单', '地域'],
                ['SELECTED-SYSTEM-1', 'SELECTED-DETAIL-1', '测试旗舰店', 'SKU-COMBO', 2, 'SELECTED-ORDER-1', '2026-06-04', 199, 'SELECTED-EXP-1', '广东省深圳市南山区']
            ] }
        ]);
        await db.prepare(`INSERT INTO warehouse_sales_rules
       (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json)
       VALUES ('WSR-SELECTED-MAPPING', 'WH-RUNJIA', 'runjia_chuzhou', '金额', 'line', '2026-01-01', 1, 'active', ?)`).run(json({
            id: 'WSR-SELECTED-MAPPING', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', amountField: '金额', amountGranularity: 'line', effectiveFrom: '2026-01-01', version: 1, status: 'active'
        }));
        const inspection = await request(app)
            .post('/api/outbound-import/inspect-file?sourceFilename=multiple-sheets.xlsx&warehouseId=WH-RUNJIA')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(workbook))
            .expect(200);
        const selectedSheet = inspection.body.data.sheets.find((sheet: { name: string }) => sheet.name === '导入数据');
        expect(inspection.body.data.sheets.map((sheet: { name: string }) => sheet.name)).toEqual(['说明', '导入数据']);
        expect(selectedSheet.headerCandidates).toEqual(expect.arrayContaining([expect.objectContaining({
            rowNo: 3,
            columns: expect.arrayContaining(['门店', '仓库编码', '金额']),
            detectedAmountColumns: ['金额']
        })]));
        const redactedInspection = await request(app)
            .post('/api/outbound-import/inspect-file?sourceFilename=multiple-sheets.xlsx&warehouseId=WH-RUNJIA')
            .set('Authorization', `Bearer ${supplyChain}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(workbook))
            .expect(200);
        const redactedSheet = redactedInspection.body.data.sheets.find((sheet: { name: string }) => sheet.name === '导入数据');
        const redactedCandidate = redactedSheet.headerCandidates.find((candidate: { rowNo: number }) => candidate.rowNo === 3);
        expect(redactedCandidate.sampleRows[0].金额).toBeNull();
        expect(JSON.stringify(redactedCandidate.sampleRows)).not.toContain('199');
        const redactedTemplateInspection = await request(app)
            .post('/api/outbound-import/inspect-file?sourceFilename=runjia-template.xlsx&warehouseId=WH-RUNJIA')
            .set('Authorization', `Bearer ${salesAssistant}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(runjiaFixture))
            .expect(200);
        const redactedTemplateHeader = redactedTemplateInspection.body.data.sheets
            .find((sheet: { name: string }) => sheet.name === '原档')
            .headerCandidates.find((candidate: { columns: string[] }) => candidate.columns.includes('原始单号'));
        expect(redactedTemplateHeader.recommendedFields.salesAmount).toBe('货品成交总价');
        expect(redactedTemplateHeader.sampleRows[0].货品成交总价).toBeNull();
        const fields = { systemOrderNo: '系统编号', sourceSubOrderNo: '明细编号', shopName: '门店', skuCode: '仓库编码', quantity: '数量', orderNo: '订单', shippedAt: '出库日期', salesAmount: '金额', expressNo: '运单', shippingAddress: '地域' };
        const query = new URLSearchParams({
            sourceFilename: 'multiple-sheets.xlsx', warehouseId: 'WH-RUNJIA', settlementMonth: '2026-06', sheetName: '导入数据', headerRow: '3',
            fields: JSON.stringify(fields), workbookFingerprint: inspection.body.data.fingerprint, detectedAmountColumns: JSON.stringify(['金额'])
        });
        const preview = await request(app)
            .post(`/api/outbound-import/preview-file?${query}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(workbook))
            .expect(201);
        expect(preview.body.data).toMatchObject({ confirmable: true, rowCount: 1, matched: { skuCodes: 1, shops: 1 } });
        const storedPreview = await db.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(preview.body.data.batchId) as { data_json: string };
        expect(jsonRecord(storedPreview.data_json).mappingSnapshot).toMatchObject({ sheetName: '导入数据', headerRow: 3, fields, workbookFingerprint: inspection.body.data.fingerprint, detectedAmountColumns: ['金额'] });
        expect(JSON.stringify((await db.prepare("SELECT data_json FROM warehouses WHERE id = 'WH-RUNJIA'").get() as { data_json: string }).data_json)).not.toContain('仓库编码');
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId, confirmMonthlyOverwrite: true }).expect(200);
        const line = await db.prepare('SELECT data_json FROM warehouse_outbound_lines WHERE batch_id = ?').get(preview.body.data.batchId) as { data_json: string };
        expect(jsonRecord(line.data_json)).toMatchObject({ sourceAmountCents: 19900, sourceAmountField: '金额', amountGranularity: 'package' });
    });
    it('rejects invalid explicit field mappings before previewing the workbook', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const selection = await inspectOriginalWorkbook(app, token, 'invalid-mapping.xlsx', 'WH-RUNJIA', readFileSync(runjiaFixture));
        const identityFields = { systemOrderNo: '订单编号', sourceSubOrderNo: '原始子订单号' };
        const cases: Array<[unknown, string]> = [
            [{ ...identityFields, shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', orderNo: '原始单号' }, '必填字段尚未映射'],
            [{ ...identityFields, shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', orderNo: '原始单号', shippedAt: '发货时间', shippingAddress: '收货地区', shippingProvince: '仓库', shippingCity: '收货地址', shippingDistrict: '收件人' }, '只能选择一种'],
            [{ ...identityFields, shopName: '店铺', skuCode: '货品编号', quantity: '店铺', orderNo: '原始单号', shippedAt: '发货时间' }, '不能重复映射'],
            [{ ...identityFields, shopName: '不存在的店铺列', skuCode: '货品编号', quantity: '货品数量', orderNo: '原始单号', shippedAt: '发货时间' }, '字段映射不存在于表头'],
            [{ ...identityFields, shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', orderNo: '原始单号', shippedAt: '发货时间', unknownSystemField: '货品名称' }, '字段映射格式无效'],
            ['not-an-object', '字段映射格式无效']
        ];
        for (const [fields, message] of cases) {
            const query = new URLSearchParams({ sourceFilename: 'invalid-mapping.xlsx', warehouseId: 'WH-RUNJIA', sheetName: selection.sheetName, headerRow: String(selection.headerRow), workbookFingerprint: selection.fingerprint, fields: JSON.stringify(fields) });
            await request(app)
                .post(`/api/outbound-import/preview-file?${query}`)
                .set('Authorization', `Bearer ${token}`)
                .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
                .send(readFileSync(runjiaFixture))
                .expect(422)
                .expect((response) => expect(response.body.error.message).toContain(message));
        }
        const noRegionFields = { ...identityFields, shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', orderNo: '原始单号', shippedAt: '发货时间' };
        const noRegionQuery = new URLSearchParams({ sourceFilename: 'region-optional.xlsx', warehouseId: 'WH-RUNJIA', settlementMonth: '2026-06', sheetName: selection.sheetName, headerRow: String(selection.headerRow), workbookFingerprint: selection.fingerprint, fields: JSON.stringify(noRegionFields) });
        await request(app)
            .post(`/api/outbound-import/preview-file?${noRegionQuery}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(runjiaFixture))
            .expect(201)
            .expect((response) => expect(response.body.data.confirmable).toBe(true));
        const validFields = { ...identityFields, shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', orderNo: '原始单号', shippedAt: '发货时间', shippingAddress: '收货地区' };
        const changedQuery = new URLSearchParams({ sourceFilename: 'invalid-mapping.xlsx', warehouseId: 'WH-RUNJIA', sheetName: selection.sheetName, headerRow: String(selection.headerRow), fields: JSON.stringify(validFields), workbookFingerprint: 'not-the-real-fingerprint' });
        await request(app)
            .post(`/api/outbound-import/preview-file?${changedQuery}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(runjiaFixture))
            .expect(409)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_WORKBOOK_CHANGED'));
    });
    it('defaults the only amount policy, rejects the removed alternative, and persists package policy through recheck and confirm', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const fields = { systemOrderNo: '订单编号', sourceSubOrderNo: '原始子订单号', shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', orderNo: '原始单号', expressNo: '物流单号', shippedAt: '发货时间', salesAmount: '货品成交总价', shippingAddress: '收货地区' };
        const selection = await inspectOriginalWorkbook(app, token, 'rule-required.xlsx', 'WH-RUNJIA', readFileSync(runjiaFixture));
        const query = new URLSearchParams({ sourceFilename: 'rule-required.xlsx', warehouseId: 'WH-RUNJIA', settlementMonth: '2026-06', sheetName: selection.sheetName, headerRow: String(selection.headerRow), fields: JSON.stringify(fields), workbookFingerprint: selection.fingerprint });
        const removedAlternative = new URLSearchParams(query);
        removedAlternative.set('amountGranularity', 'line');
        await request(app)
            .post(`/api/outbound-import/preview-file?${removedAlternative}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(runjiaFixture))
            .expect(422)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_AMOUNT_GRANULARITY_FIXED'));
        const preview = await request(app)
            .post(`/api/outbound-import/preview-file?${query}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(runjiaFixture))
            .expect(201);
        expect(preview.body.data).toMatchObject({ mapping: { amount: { granularity: 'package' } } });
        expect(preview.body.data.validationErrors).not.toEqual(expect.arrayContaining([expect.objectContaining({ code: 'SALES_AMOUNT_GRANULARITY_REQUIRED' })]));
        const rechecked = await request(app).post(`/api/outbound-import/batches/${preview.body.data.batchId}/recheck`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(rechecked.body.data).toMatchObject({ mapping: { amount: { granularity: 'package' } } });
        expect(rechecked.body.data.validationErrors).not.toEqual(expect.arrayContaining([expect.objectContaining({ code: 'SALES_AMOUNT_GRANULARITY_REQUIRED' })]));
        const db = app.locals.stagingDatabase.database;
        const confirmable = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: 'fixed-policy.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: matchedRowsWithAmount(parseOutboundWorkbookFile(runjiaFixture).rows), mappingSnapshot: amountMappingSnapshot() }).expect(201);
        expect(confirmable.body.data).toMatchObject({ confirmable: true, mapping: { amount: { granularity: 'package' } } });
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: confirmable.body.data.batchId }).expect(200);
        const confirmedLine = await db.prepare('SELECT data_json FROM warehouse_outbound_lines WHERE batch_id = ?').get(confirmable.body.data.batchId) as { data_json: string };
        expect(jsonRecord(confirmedLine.data_json).amountGranularity).toBe('package');
        await db.prepare(`INSERT INTO warehouse_sales_rules
       (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json)
       VALUES ('WSR-LEGACY-SNAPSHOT', 'WH-RUNJIA', 'runjia_chuzhou', '货品成交总价', 'line', '2026-01-01', 1, 'active', ?)`).run(json({
            id: 'WSR-LEGACY-SNAPSHOT', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', amountField: '货品成交总价', amountGranularity: 'line', effectiveFrom: '2026-01-01', version: 1, status: 'active'
        }));
        const legacyWithAmount = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: 'legacy-no-snapshot.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: matchedRowsWithAmount(parseOutboundWorkbookFile(runjiaFixture).rows), mappingSnapshot: amountMappingSnapshot() }).expect(201);
        expect(legacyWithAmount.body.data.confirmable).toBe(true);
        const stored = await db.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(legacyWithAmount.body.data.batchId) as { data_json: string };
        const legacyData = jsonRecord(stored.data_json) as Record<string, unknown>;
        delete legacyData.mappingSnapshot;
        await db.prepare('UPDATE warehouse_outbound_import_batches SET data_json = ? WHERE id = ?').run(json(legacyData), legacyWithAmount.body.data.batchId);
        await request(app).post(`/api/outbound-import/batches/${legacyWithAmount.body.data.batchId}/recheck`).set('Authorization', `Bearer ${token}`)
            .expect(409).expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_MAPPING_SNAPSHOT_REQUIRED'));
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: legacyWithAmount.body.data.batchId })
            .expect(409).expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_MAPPING_SNAPSHOT_REQUIRED'));
        const explicitQuantityOnly = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: 'explicit-quantity-only.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou',
                rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows),
                mappingSnapshot: { sheetName: '原档', headerRow: 1, fields: { systemOrderNo: '订单编号', sourceSubOrderNo: '原始子订单号', shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', orderNo: '原始单号', shippedAt: '发货时间' }, quantityOnly: true }
            }).expect(201);
        expect(explicitQuantityOnly.body.data).toMatchObject({ confirmable: true, mapping: { quantityOnly: true, amount: { mapped: false, snapshotRows: 0, missingRows: 0 } } });
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: explicitQuantityOnly.body.data.batchId }).expect(200);
        await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: 'quantity-only-no-snapshot.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows), mappingSnapshot: { quantityOnly: true } })
            .expect(422).expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_MAPPING_SNAPSHOT_REQUIRED'));
        await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: 'quantity-only-conflict.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows), mappingSnapshot: { sheetName: '原档', headerRow: 1, fields, quantityOnly: true } })
            .expect(422).expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_QUANTITY_ONLY_CONFLICT'));
        const legacyQuantityOnlyRows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows);
        const legacyQuantityOnly = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: 'legacy-quantity-only.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: legacyQuantityOnlyRows }).expect(201);
        const quantityOnlyStored = await db.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(legacyQuantityOnly.body.data.batchId) as { data_json: string };
        const quantityOnlyData = jsonRecord(quantityOnlyStored.data_json) as Record<string, unknown>;
        delete quantityOnlyData.mappingSnapshot;
        await db.prepare('UPDATE warehouse_outbound_import_batches SET data_json = ? WHERE id = ?').run(json(quantityOnlyData), legacyQuantityOnly.body.data.batchId);
        await request(app).post(`/api/outbound-import/batches/${legacyQuantityOnly.body.data.batchId}/recheck`).set('Authorization', `Bearer ${token}`).expect(200);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: legacyQuantityOnly.body.data.batchId }).expect(200);
    });
    it('uses the selected warehouse field mapping when parsing its outbound workbook', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const customWorkbook = join(fixtureDir, `custom-warehouse-${randomUUID()}.xlsx`);
        writeWorkbook(customWorkbook, [
            ['仓库系统单号', '明细行号', '门店名称', '仓库商品编码', '商品说明', '本次发货数', '业务单据号', '运单编号', '支付日期', '实际出库日', '订单实收', '收件人省份', '收件人城市', '收件人区县'],
            ['CUSTOM-SYSTEM-1', 'CUSTOM-SUB-1', '测试旗舰店', 'SKU-COMBO-B', '组合装测试品', 2, 'CUSTOM-ORDER-1', 'CUSTOM-EXP-1', '2026-06-03', '2026-06-04', 199, '广东省', '深圳市', '南山区']
        ]);
        const outboundImportSettings = {
            templateType: 'jingfa_chenzhou',
            sheetName: '原档',
            fields: {
                systemOrderNo: '仓库系统单号',
                sourceSubOrderNo: '明细行号',
                shopName: '门店名称',
                skuCode: '仓库商品编码',
                productName: '商品说明',
                quantity: '本次发货数',
                orderNo: '业务单据号',
                expressNo: '运单编号',
                paidAt: '支付日期',
                shippedAt: '实际出库日',
                salesAmount: '订单实收',
                shippingProvince: '收件人省份',
                shippingCity: '收件人城市',
                shippingDistrict: '收件人区县'
            }
        };
        const updated = await request(app)
            .patch('/api/inventory/warehouses/WH-JINGFA')
            .set('Authorization', `Bearer ${token}`)
            .send({ outboundImportSettings })
            .expect(200);
        expect(updated.body.data.outboundImportSettings).toEqual(outboundImportSettings);
        const preview = await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=custom.xlsx&warehouseId=WH-JINGFA&settlementMonth=2026-06')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(customWorkbook))
            .expect(201);
        expect(preview.body.data).toMatchObject({
            templateType: 'jingfa_chenzhou',
            warehouse: { id: 'WH-JINGFA', matchedBy: '页面选择' },
            rowCount: 1,
            matched: { skuCodes: 1, shops: 1 },
            region: { exact: 1, partial: 0, missing: 0 }
        });
        const missingHeaderWorkbook = join(fixtureDir, `custom-warehouse-missing-${randomUUID()}.xlsx`);
        writeWorkbook(missingHeaderWorkbook, [
            ['门店名称', '商品说明', '本次发货数', '业务单据号', '实际出库日'],
            ['测试旗舰店', '组合装测试品', 2, 'CUSTOM-ORDER-2', '2026-06-04']
        ]);
        await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=custom-missing.xlsx&warehouseId=WH-JINGFA&settlementMonth=2026-06')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(missingHeaderWorkbook))
            .expect(422)
            .expect((response) => {
                expect(response.body.error.code).toBe('OUTBOUND_IMPORT_XLSX_INVALID');
                expect(response.body.error.message).toMatch(/(?:缺少已配置字段|字段映射不存在于表头).*仓库商品编码/);
            });
        const missingRegionWorkbook = join(fixtureDir, `custom-warehouse-region-missing-${randomUUID()}.xlsx`);
        writeWorkbook(missingRegionWorkbook, [
            ['仓库系统单号', '明细行号', '门店名称', '仓库商品编码', '商品说明', '本次发货数', '业务单据号', '运单编号', '支付日期', '实际出库日', '订单实收'],
            ['CUSTOM-SYSTEM-3', 'CUSTOM-SUB-3', '测试旗舰店', 'SKU-COMBO-B', '组合装测试品', 2, 'CUSTOM-ORDER-3', 'CUSTOM-EXP-3', '2026-06-03', '2026-06-04', 199]
        ]);
        await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=custom-region-missing.xlsx&warehouseId=WH-JINGFA&settlementMonth=2026-06')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(readFileSync(missingRegionWorkbook))
            .expect(201)
            .expect((response) => {
                expect(response.body.data.region).toMatchObject({ missing: 1 });
            });
    });
    it('rejects incomplete, duplicate, and unknown warehouse import mappings', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const fields = {
            systemOrderNo: '系统单号',
            sourceSubOrderNo: '明细子单号',
            shopName: '店铺',
            skuCode: '货品编号',
            productName: '货品名称',
            quantity: '货品数量',
            orderNo: '订单号',
            expressNo: '快递单号',
            paidAt: '付款时间',
            shippedAt: '发货时间',
            salesAmount: '销售金额',
            shippingAddress: '收货地区'
        };
        for (const [settings, code] of [
            [{ templateType: 'unknown', sheetName: '原档', fields }, 'WAREHOUSE_IMPORT_TEMPLATE_INVALID'],
            [{ templateType: 'runjia_chuzhou', sheetName: '原档', fields: { ...fields, skuCode: '' } }, 'WAREHOUSE_IMPORT_REQUIRED_FIELD_MISSING'],
            [{ templateType: 'runjia_chuzhou', sheetName: '原档', fields: { ...fields, skuCode: '店铺' } }, 'WAREHOUSE_IMPORT_FIELD_DUPLICATE']
        ] as const) {
            await request(app)
                .patch('/api/inventory/warehouses/WH-RUNJIA')
                .set('Authorization', `Bearer ${token}`)
                .send({ outboundImportSettings: settings })
                .expect(400)
                .expect((response) => {
                    expect(response.body.error.code).toBe(code);
                });
        }
        await request(app)
            .patch('/api/inventory/warehouses/WH-RUNJIA')
            .set('Authorization', `Bearer ${token}`)
            .send({ outboundImportSettings: { templateType: 'runjia_chuzhou', sheetName: '原档', fields: { ...fields, shippingAddress: '' } } })
            .expect(200);
    });
    it('persists and validates warehouse inventory import mappings independently from outbound settings', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const inventoryImportSettings = { fields: { goodsCode: '库存编码', goodsName: '库存名称', quantity: '正品库存' } };
        const updated = await request(app)
            .patch('/api/inventory/warehouses/WH-JINGFA')
            .set('Authorization', `Bearer ${token}`)
            .send({ inventoryImportSettings })
            .expect(200);
        expect(updated.body.data.inventoryImportSettings).toEqual(inventoryImportSettings);

        await request(app)
            .patch('/api/inventory/warehouses/WH-JINGFA')
            .set('Authorization', `Bearer ${token}`)
            .send({ inventoryImportSettings: { fields: { goodsCode: '库存编码', goodsName: '库存编码', quantity: '正品库存' } } })
            .expect(400)
            .expect((response) => expect(response.body.error.code).toBe('WAREHOUSE_INVENTORY_IMPORT_FIELD_DUPLICATE'));
    });
    it('returns a client error for corrupt uploaded xlsx workbooks', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=6.01-6.30%E9%83%B4%E5%B7%9E%E8%B1%86%E5%A5%B6.xlsx')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(Buffer.from('not a workbook'))
            .expect(422)
            .expect((response) => {
            expect(response.body.error).toMatchObject({
                code: 'OUTBOUND_IMPORT_XLSX_INVALID',
                message: 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。'
            });
        });
    });
    it('rejects uploaded xlsx archives before unzip when inflated size is too large', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=6.01-6.30%E9%83%B4%E5%B7%9E%E8%B1%86%E5%A5%B6.xlsx')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(zipWithDeclaredInflatedSize(OUTBOUND_WORKBOOK_UPLOAD_LIMITS.maxInflatedBytes + 1))
            .expect(422)
            .expect((response) => {
            expect(response.body.error).toMatchObject({
                code: 'OUTBOUND_IMPORT_XLSX_INVALID',
                message: 'XLSX 解压后体积超过 192 MB，请拆分或精简后再上传。'
            });
        });
    });
    it('queues large workbook previews and persists source rows outside the batch JSON', async () => {
        const app = await appForTest();
        const db = app.locals.stagingDatabase as StagingDatabase;
        await db.database.prepare(`INSERT INTO sales_unit_warehouse_codes
          (id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json)
          VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
            'CODE-LARGE-ASYNC', 'SKU-LARGE-ASYNC', '组合装测试品', 'WH-AH-CZ', 'SU-COMBO', '启用', json({ shippingCode: 'SKU-LARGE-ASYNC' })
        );
        const token = await adminToken(app);
        const binding = await request(app)
            .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/outbound')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        const file = join(fixtureDir, `large-async-${randomUUID()}.xlsx`);
        const columns = ['订单编号', '出库单编号', '原始子订单号', '店铺', '货品编号', '货品名称', '货品数量', '原始单号', '物流单号', '付款时间', '发货时间', '货品成交总价', '订单支付金额', '收货地区'];
        writeWorkbookSheets(file, [{
            name: binding.body.data.template.sheetName,
            rows: [
                columns,
                ...Array.from({ length: 2_001 }, (_, index) => [
                    `SYSTEM-LARGE-${index + 1}`,
                    `CK-LARGE-${index + 1}`,
                    `SUB-LARGE-${index + 1}`,
                    '测试旗舰店',
                    'SKU-LARGE-ASYNC',
                    '组合装测试品',
                    1,
                    'ORDER-LARGE',
                    `EXP-LARGE-${index + 1}`,
                    '2026-08-12 08:00:00',
                    '2026-08-12 09:00:00',
                    99,
                    99,
                    '广东省 深圳市 南山区'
                ])
            ]
        }]);
        const workbook = readFileSync(file);
        const inspection = await request(app)
            .post(`/api/outbound-import/inspect-file?${new URLSearchParams({
                sourceFilename: 'large-async.xlsx',
                warehouseId: 'WH-AH-CZ',
                templateId: binding.body.data.templateId
            })}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(workbook)
            .expect(200);
        const queued = await request(app)
            .post(`/api/outbound-import/preview-file?${new URLSearchParams({
                sourceFilename: 'large-async.xlsx',
                warehouseId: 'WH-AH-CZ',
                dateFrom: '2026-08-12',
                dateTo: '2026-08-12',
                scopeMode: 'exact_date',
                writeMode: 'incremental',
                templateId: binding.body.data.templateId,
                templateBindingVersion: String(binding.body.data.bindingVersion),
                workbookFingerprint: inspection.body.data.fingerprint
            })}`)
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(workbook)
            .expect(202);

        expect(queued.body.data).toMatchObject({ status: 'processing', rowCount: 2_001, confirmable: false });
        const batchId = queued.body.data.batchId as string;
        let preview = queued;
        for (let attempt = 0; attempt < 100 && preview.body.data.status === 'processing'; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 25));
            preview = await request(app)
                .get(`/api/outbound-import/batches/${batchId}`)
                .set('Authorization', `Bearer ${token}`)
                .expect(200);
        }
        expect(preview.body.data).toMatchObject({ status: 'previewed', rowCount: 2_001 });
        expect(preview.body.data.confirmable, JSON.stringify({ errors: preview.body.data.validationErrors, blocked: preview.body.data.blockedSkuCodes, unmatched: preview.body.data.unmatchedSkuCodes })).toBe(true);

        const storage = await db.database.prepare(`SELECT pg_column_size(data_json) AS batch_bytes,
          (SELECT COUNT(*) FROM warehouse_outbound_import_rows WHERE batch_id = ?) AS source_rows
          FROM warehouse_outbound_import_batches WHERE id = ?`).get(batchId, batchId) as { batch_bytes: number; source_rows: number };
        expect(storage.source_rows).toBe(2_001);
        expect(storage.batch_bytes).toBeLessThan(256 * 1024);
        const stored = await db.database.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(batchId) as { data_json: unknown };
        const storedData = jsonRecord(stored.data_json);
        expect(storedData).not.toHaveProperty('rows');
        expect(storedData).not.toHaveProperty('sourceRows');

        const confirmation = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId, confirmedPendingGoodsCodes: preview.body.data.autoCreatableSkuCodes });
        expect(confirmation.status, JSON.stringify(confirmation.body)).toBe(202);
        expect(confirmation.body.data).toMatchObject({ status: 'confirming', confirmable: false });
        let confirmed = confirmation;
        // Background PostgreSQL work can outlive a fixed request count under parallel test load.
        // Keep the existing test timeout and all persistence assertions; stop early on job failure.
        const confirmationDeadline = Date.now() + 20_000;
        while (['confirming', 'reconciling'].includes(confirmed.body.data.status)
            && confirmed.body.data.processing?.stage !== 'failed'
            && Date.now() < confirmationDeadline) {
            await new Promise((resolve) => setTimeout(resolve, 25));
            confirmed = await request(app)
                .get(`/api/outbound-import/batches/${batchId}`)
                .set('Authorization', `Bearer ${token}`)
                .expect(200);
        }
        expect(confirmed.body.data).toMatchObject({ status: 'confirmed', insertedRows: 2_001 });
        const lineCount = await db.database.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE batch_id = ?').get(batchId) as { count: number };
        expect(lineCount.count).toBe(2_001);
        expect(await db.database.prepare(`SELECT COUNT(*) AS count
          FROM warehouse_outbound_batch_affected_orders WHERE batch_id = ?`).get(batchId)).toEqual({ count: 1 });
        const confirmedStorage = await db.database.prepare(`SELECT pg_column_size(data_json) AS batch_bytes, data_json
          FROM warehouse_outbound_import_batches WHERE id = ?`).get(batchId) as { batch_bytes: number; data_json: unknown };
        const confirmedData = jsonRecord(confirmedStorage.data_json);
        expect(jsonRecord(confirmedData.summary)).not.toHaveProperty('affectedOrders');
        expect(confirmedStorage.batch_bytes).toBeLessThan(256 * 1024);
        expect((await db.query(`SELECT stage, status, COUNT(*)::integer AS count
          FROM warehouse_outbound_source_file_attempts WHERE batch_id = $1 AND stage IN ('preview', 'confirm')
          GROUP BY stage, status ORDER BY stage`, [batchId])).rows).toEqual([
            { stage: 'confirm', status: 'succeeded', count: 1 },
            { stage: 'preview', status: 'succeeded', count: 1 }
        ]);
    });
    it('resumes reconciliation after a background confirmation callback fails', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const preview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳后台确认恢复.xlsx',
                warehouseId: 'WH-RUNJIA',
                rows: [{ ...baseRow, systemOrderNo: 'SYSTEM-RECOVER', sourceSubOrderNo: 'SUB-RECOVER', sourceDocumentNo: 'CK-RECOVER' }]
            });
        expect(preview.status, JSON.stringify(preview.body)).toBe(201);
        const batchId = preview.body.data.batchId as string;
        const source = await archiveOutboundSourceFile(db, {
            content: Buffer.from('background recovery source'),
            sourceFilename: '后台确认恢复原件.xlsx',
            warehouseId: 'WH-RUNJIA',
            operator: { id: 'U-RECOVERY', name: '后台恢复测试' }
        });
        await db.query('UPDATE warehouse_outbound_import_batches SET source_file_id = $1 WHERE id = $2', [source.sourceFileId, batchId]);
        const [queued] = await Promise.all([
            queueOutboundImportConfirmation(db, { batchId }, '后台恢复测试', { id: 'U-RECOVERY', name: '后台恢复测试' }),
            queueOutboundImportConfirmation(db, { batchId }, '并发恢复测试', { id: 'U-RECOVERY-2', name: '并发恢复测试' })
        ]);
        expect(queued).toMatchObject({ status: 'confirming', processing: { stage: 'confirming' } });
        const queuedRow = await db.database.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(batchId) as { data_json: unknown };
        const activeAttemptId = String(jsonRecord(jsonRecord(queuedRow.data_json).queuedConfirmation).sourceAttemptId);
        expect((await db.query(`SELECT status, COUNT(*)::integer AS count FROM warehouse_outbound_source_file_attempts
          WHERE source_file_id = $1 AND stage = 'confirm' GROUP BY status`, [source.sourceFileId])).rows)
            .toEqual([{ status: 'started', count: 1 }]);
        const callbackStatuses: string[] = [];
        scheduleOutboundImportConfirmation(db, batchId, async () => {
            const duringCallback = await db.database.prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?').get(batchId) as { status: string };
            callbackStatuses.push(duringCallback.status);
            throw new Error('simulated reconciliation failure');
        });
        let failed: { status: string; data_json: unknown } | undefined;
        for (let attempt = 0; attempt < 100; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            failed = await db.database.prepare('SELECT status, data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(batchId) as typeof failed;
            if (failed?.status === 'reconciling'
                && jsonRecord(jsonRecord(jsonRecord(failed.data_json).summary).processing).stage === 'failed') break;
        }
        expect(failed?.status).toBe('reconciling');
        expect(callbackStatuses).toEqual(['reconciling']);
        expect(jsonRecord(jsonRecord(failed!.data_json).summary).processing).toMatchObject({ stage: 'failed' });
        expect((await db.query('SELECT status, error_code FROM warehouse_outbound_source_file_attempts WHERE id = $1', [activeAttemptId])).rows[0])
            .toEqual({ status: 'failed', error_code: 'OUTBOUND_IMPORT_PROCESSING_FAILED' });
        await new Promise((resolve) => setTimeout(resolve, 25));
        let callbacks = 0;
        await resumeOutboundImportConfirmations(db, async (resumedBatchId, operator) => {
            callbacks += 1;
            const duringCallback = await db.database.prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?').get(resumedBatchId) as { status: string };
            callbackStatuses.push(duringCallback.status);
            await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: resumedBatchId }, { name: operator });
        });
        let recovered: { status: string } | undefined;
        for (let attempt = 0; attempt < 100; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            recovered = await db.database.prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?').get(batchId) as typeof recovered;
            if (recovered?.status === 'confirmed') break;
        }
        expect(recovered?.status).toBe('confirmed');
        expect(callbacks).toBe(1);
        expect(callbackStatuses).toEqual(['reconciling', 'reconciling']);
        expect(await db.database.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE batch_id = ?').get(batchId)).toEqual({ count: 1 });
        expect((await db.query(`SELECT status, COUNT(*)::integer AS count FROM warehouse_outbound_source_file_attempts
          WHERE source_file_id = $1 AND stage = 'confirm' GROUP BY status ORDER BY status`, [source.sourceFileId])).rows).toEqual([
            { status: 'failed', count: 1 },
            { status: 'succeeded', count: 1 }
        ]);
    });
    it('persists a direct background confirmation source attempt for reconciliation recovery', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const preview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳同步确认恢复.xlsx',
                warehouseId: 'WH-RUNJIA',
                rows: [{ ...baseRow, systemOrderNo: 'SYSTEM-DIRECT-RECOVER', sourceSubOrderNo: 'SUB-DIRECT-RECOVER', sourceDocumentNo: 'CK-DIRECT-RECOVER' }]
            })
            .expect(201);
        const batchId = preview.body.data.batchId as string;
        const source = await archiveOutboundSourceFile(db, {
            content: Buffer.from('direct recovery source'), sourceFilename: '同步确认恢复原件.xlsx', warehouseId: 'WH-RUNJIA',
            operator: { id: 'U-DIRECT-RECOVERY', name: '同步恢复测试' }
        });
        await db.query('UPDATE warehouse_outbound_import_batches SET source_file_id = $1 WHERE id = $2', [source.sourceFileId, batchId]);
        const sourceAttempt = await appendOutboundSourceFileAttempt(db, source.sourceFileId, {
            stage: 'confirm', status: 'started', batchId, operator: { id: 'U-DIRECT-RECOVERY', name: '同步恢复测试' }
        });

        const reconciling = await confirmOutboundImport(db, {
            batchId, backgroundConfirmation: true, sourceAttemptId: sourceAttempt.attemptId
        }, '同步恢复测试');
        expect(reconciling?.status).toBe('reconciling');
        const stored = await db.database.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(batchId) as { data_json: unknown };
        expect(jsonRecord(jsonRecord(stored.data_json).queuedConfirmation)).toMatchObject({
            operator: '同步恢复测试', sourceAttemptId: sourceAttempt.attemptId
        });
        scheduleOutboundImportConfirmation(db, batchId, async (resumedBatchId, operator) => {
            await reaggregateAffectedOrders(db, { type: 'outbound_batch', batchId: resumedBatchId }, { name: operator });
        });
        let batchStatus = '';
        for (let attempt = 0; attempt < 100; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            batchStatus = String((await db.database.prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?').get(batchId) as { status: string }).status);
            if (batchStatus === 'confirmed') break;
        }
        expect(batchStatus).toBe('confirmed');
        expect((await db.query('SELECT status, batch_id FROM warehouse_outbound_source_file_attempts WHERE id = $1', [sourceAttempt.attemptId])).rows[0])
            .toEqual({ status: 'succeeded', batch_id: batchId });
    });
    it('keeps matched rows aligned when a skipped row repeats the displayed row number', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const preview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳重复显示行号.xlsx',
                warehouseId: 'WH-RUNJIA',
                rows: [
                    { rowNo: 1261 },
                    { ...baseRow, rowNo: 1261, systemOrderNo: 'SYSTEM-ROW-ALIGN', sourceSubOrderNo: 'SUB-ROW-ALIGN' }
                ]
            });
        expect(preview.status, JSON.stringify(preview.body)).toBe(201);
        const storedRows = await db.prepare(`SELECT row_no, source_json, matched_json
          FROM warehouse_outbound_import_rows WHERE batch_id = ? ORDER BY row_no`).all(preview.body.data.batchId) as Array<{ row_no: number; source_json: string; matched_json: string | null }>;
        expect(storedRows).toHaveLength(2);
        expect(storedRows[0]).toMatchObject({ row_no: 1, matched_json: null });
        expect(await readOutboundSourceRows(app.locals.stagingDatabase, 'WH-RUNJIA', storedRows.map(row => row.source_json)))
            .toEqual([expect.objectContaining({ sourceIndex: 1, rowNo: 1261 }),
                expect.objectContaining({ sourceIndex: 2, rowNo: 1261, systemOrderNo: 'SYSTEM-ROW-ALIGN' })]);
        expect(jsonRecord(storedRows[1]!.matched_json)).toMatchObject({ sourceIndex: 2, rowNo: 1261, systemOrderNo: 'SYSTEM-ROW-ALIGN' });
    });
    it('keeps a pre-release JSONB row store compatible without a startup data rewrite', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await db.prepare('ALTER TABLE warehouse_outbound_import_rows ALTER COLUMN source_json TYPE JSONB USING source_json::jsonb').run();
        await db.prepare('ALTER TABLE warehouse_outbound_import_rows ALTER COLUMN matched_json TYPE JSONB USING matched_json::jsonb').run();
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const preview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳旧版分块存储.xlsx',
                warehouseId: 'WH-RUNJIA',
                rows: [{ ...baseRow, systemOrderNo: 'SYSTEM-JSONB-COMPAT', sourceSubOrderNo: 'SUB-JSONB-COMPAT' }]
            });
        expect(preview.status, JSON.stringify(preview.body)).toBe(201);
        const stored = await db.prepare(`SELECT source_json, matched_json
          FROM warehouse_outbound_import_rows WHERE batch_id = ?`).get(preview.body.data.batchId) as { source_json: unknown; matched_json: unknown };
        expect((await readOutboundSourceRows(app.locals.stagingDatabase, 'WH-RUNJIA', [stored.source_json]))[0])
            .toMatchObject({ systemOrderNo: 'SYSTEM-JSONB-COMPAT' });
        expect(jsonRecord(stored.matched_json)).toMatchObject({ systemOrderNo: 'SYSTEM-JSONB-COMPAT' });
    });
    it('streams a valid outbound workbook whose inflated worksheet exceeds the legacy 64 MB limit', () => {
        const file = join(fixtureDir, `large-valid-${randomUUID()}.xlsx`);
        writeWorkbook(file, [
            ['系统单号', '平台子单号', '店铺', '货品编号', '货品数量', '平台订单号', '发货时间', '买家实付', '收件人省份', '收件人城市', '收件人区县'],
            ['SYS-1', 'SUB-1', '测试店铺', 'SKU-1', 1, 'ORDER-1', '2026-08-01', 99, '广东省', '深圳市', '南山区']
        ], { worksheetPaddingBytes: 64 * 1024 * 1024 });

        const inspection = inspectOutboundWorkbookBuffer(readFileSync(file), 'large-valid.xlsx', OUTBOUND_WORKBOOK_UPLOAD_LIMITS);

        expect(inspection.sheets[0]).toMatchObject({
            name: '原档',
            headerCandidates: [expect.objectContaining({
                rowNo: 1,
                recommendedFields: expect.objectContaining({ systemOrderNo: '系统单号', sourceSubOrderNo: '平台子单号' })
            })]
        });
        expect(parseOutboundWorkbookBuffer(readFileSync(file), 'large-valid.xlsx', OUTBOUND_WORKBOOK_UPLOAD_LIMITS, undefined, {
            sheetName: '原档',
            headerRow: 1,
            fields: {
                shopName: '店铺', skuCode: '货品编号', quantity: '货品数量', orderNo: '平台订单号',
                shippedAt: '发货时间', systemOrderNo: '系统单号', sourceSubOrderNo: '平台子单号'
            }
        }).rows[0]).toMatchObject({
            systemOrderNo: 'SYS-1', sourceSubOrderNo: 'SUB-1', shopName: '测试店铺', skuCode: 'SKU-1', quantity: 1
        });
    });
    it('reads valid worksheet XML that uses single-quoted attributes', () => {
        const file = join(fixtureDir, `single-quoted-${randomUUID()}.xlsx`);
        writeWorkbook(file, [
            ['系统单号', '平台子单号', '店铺', '货品编号', '货品数量', '平台订单号', '发货时间'],
            ['SYS-1', 'SUB-1', '测试店铺', 'SKU-1', 1, 'ORDER-1', '2026-08-01']
        ], { singleQuotedWorksheet: true });

        expect(inspectOutboundWorkbookBuffer(readFileSync(file), 'single-quoted.xlsx', OUTBOUND_WORKBOOK_UPLOAD_LIMITS).sheets[0])
            .toMatchObject({ headerCandidates: [expect.objectContaining({ rowNo: 1 })] });
    });
    it('ignores row-shaped text inside valid worksheet comments and CDATA', () => {
        const file = join(fixtureDir, `non-structural-row-${randomUUID()}.xlsx`);
        const fakeRow = '<row r="99"><c r="A99" t="inlineStr"><is><t>伪造表头</t></is></c></row>';
        writeWorkbook(file, [
            ['系统单号', '平台子单号', '店铺', '货品编号', '货品数量', '平台订单号', '发货时间'],
            ['SYS-1', 'SUB-1', '测试店铺', 'SKU-1', 1, 'ORDER-1', '2026-08-01']
        ], { worksheetBeforeSheetData: `<!-- ${fakeRow} --><![CDATA[${fakeRow}]]>` });

        const inspection = inspectOutboundWorkbookBuffer(readFileSync(file), 'non-structural-row.xlsx', OUTBOUND_WORKBOOK_UPLOAD_LIMITS);

        expect(inspection.sheets[0]?.headerCandidates[0]).toMatchObject({ rowNo: 1 });
        expect(inspection.sheets[0]?.headerCandidates).not.toEqual(expect.arrayContaining([expect.objectContaining({ rowNo: 99 })]));
    });
    it('rejects a workbook when actual inflated bytes exceed the limit despite understated central directory sizes', () => {
        const file = join(fixtureDir, `understated-large-${randomUUID()}.xlsx`);
        writeWorkbook(file, [
            ['系统单号', '平台子单号', '店铺', '货品编号', '货品数量', '平台订单号', '发货时间'],
            ['SYS-1', 'SUB-1', '测试店铺', 'SKU-1', 1, 'ORDER-1', '2026-08-01']
        ], { worksheetPaddingBytes: 2 * 1024 * 1024 });
        const tampered = understateCentralDirectoryInflatedSize(readFileSync(file), 1);

        expect(() => inspectOutboundWorkbookBuffer(tampered, 'understated-large.xlsx', {
            maxInflatedBytes: 1024 * 1024,
            maxEntries: OUTBOUND_WORKBOOK_UPLOAD_LIMITS.maxEntries
        })).toThrow('XLSX 解压后体积超过 1 MB，请拆分或精简后再上传。');
    });
    it('rejects uploaded xlsx archives before unzip when central directory counts disagree', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=6.01-6.30%E9%83%B4%E5%B7%9E%E8%B1%86%E5%A5%B6.xlsx')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(zipWithMismatchedEntryCounts())
            .expect(422)
            .expect((response) => {
            expect(response.body.error).toMatchObject({
                code: 'OUTBOUND_IMPORT_XLSX_INVALID',
                message: 'XLSX ZIP 条目计数异常，请重新导出后上传。'
            });
        });
    });
    it('returns a client error when uploaded xlsx body exceeds the request limit', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/outbound-import/preview-file?sourceFilename=6.01-6.30%E9%83%B4%E5%B7%9E%E8%B1%86%E5%A5%B6.xlsx')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(Buffer.alloc(20 * 1024 * 1024 + 1))
            .expect(413)
            .expect((response) => {
            expect(response.body.error).toMatchObject({
                code: 'PAYLOAD_TOO_LARGE',
                message: '上传内容超过 20 MB，请拆分或精简后再上传。'
            });
            expect(response.body.error.requestId).toMatch(/^req-[0-9a-f-]{36}$/i);
        });
    });
    it('confirms fully matched rows and writes outbound lines with confirmed batch status', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(true);
        expect(preview.body.data.rows).toBeUndefined();
        const confirmed = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(confirmed.body.data).toMatchObject({
            status: 'confirmed',
            confirmable: false,
            recheckable: false,
            sourceFileRequired: false
        });
        expect(confirmed.body.data.rows).toBeUndefined();
        expect(confirmed.body.data.insertedRows).toBe(1);
        expect(confirmed.body.data.supersededRows).toBe(0);
        const replayed = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(replayed.body.data).toMatchObject({
            status: 'confirmed',
            confirmable: false,
            recheckable: false,
            sourceFileRequired: false
        });
        const restored = await request(app)
            .get(`/api/outbound-import/batches/${preview.body.data.batchId}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(restored.body.data).toMatchObject({
            status: 'confirmed',
            confirmable: false,
            recheckable: false,
            sourceFileRequired: false
        });
        const db = app.locals.stagingDatabase.database;
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(1);
        expect((await db.prepare('SELECT status FROM warehouse_outbound_lines').get() as {
            status: string;
        }).status).toBe('active');
        expect((await db.prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?').get(preview.body.data.batchId) as {
            status: string;
        }).status).toBe('confirmed');
        const stored = await db.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(preview.body.data.batchId) as {
            data_json: string;
        };
        const legacyConfirmedData = jsonRecord(stored.data_json) as {
            summary: Record<string, unknown>;
        };
        legacyConfirmedData.summary.recheckable = true;
        delete legacyConfirmedData.summary.sourceFileRequired;
        await db.prepare('UPDATE warehouse_outbound_import_batches SET data_json = ? WHERE id = ?').run(JSON.stringify(legacyConfirmedData), preview.body.data.batchId);
        const legacyReplay = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(legacyReplay.body.data).toMatchObject({
            status: 'confirmed',
            confirmable: false,
            recheckable: false,
            sourceFileRequired: false
        });
    });
    it('uses aliases created through CRUD to resolve previously unmatched outbound shop names', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shopName: '  测试 旗舰店Ａ  ' }));
        const beforeAlias = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(beforeAlias.body.data.confirmable).toBe(true);
        expect(beforeAlias.body.data.unmatchedShops).toEqual(['测试 旗舰店Ａ']);
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-TEST', rawShopName: '测试旗舰店A' })
            .expect(201);
        const afterAlias = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(afterAlias.body.data.confirmable).toBe(true);
        expect(afterAlias.body.data.unmatchedShops).toEqual([]);
        expect(afterAlias.body.data.matched.shops).toBe(1);
    });
    it('scopes warehouse shop mappings to the selected warehouse and uses them before global matching', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const matchingCode = 'SHARED-WAREHOUSE-SHOP-01';
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shopName: matchingCode }));
        const createdForOtherWarehouse = await request(app)
            .post('/api/warehouse-shop-mappings')
            .set('Authorization', `Bearer ${token}`)
            .send({ warehouseId: 'WH-JINGFA', shopId: 'SHOP-OTHER', matchingCode })
            .expect(201);
        expect(createdForOtherWarehouse.body.data).toMatchObject({ warehouseId: 'WH-JINGFA', shopId: 'SHOP-OTHER', matchingCode });

        const beforeCurrentWarehouseMapping = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(beforeCurrentWarehouseMapping.body.data.unmatchedShops).toEqual([matchingCode]);

        const created = await request(app)
            .post('/api/warehouse-shop-mappings')
            .set('Authorization', `Bearer ${token}`)
            .send({ warehouseId: 'WH-RUNJIA', shopId: 'SHOP-TEST', matchingCode })
            .expect(201);
        expect(created.body.data).toMatchObject({ warehouseId: 'WH-RUNJIA', shopId: 'SHOP-TEST', matchingCode, status: '启用' });
        await request(app)
            .post('/api/warehouse-shop-mappings')
            .set('Authorization', `Bearer ${token}`)
            .send({ warehouseId: 'WH-RUNJIA', shopId: 'SHOP-OTHER', matchingCode: ` ${matchingCode.toLocaleLowerCase()} ` })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('WAREHOUSE_SHOP_MAPPING_DUPLICATE');
            expect(response.body.error.details).toEqual(expect.objectContaining({ warehouseId: 'WH-RUNJIA', shopId: 'SHOP-TEST' }));
        });
        const listed = await request(app)
            .get('/api/warehouse-shop-mappings?warehouseId=WH-RUNJIA')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(listed.body.data).toEqual([expect.objectContaining({ id: created.body.data.id, warehouseId: 'WH-RUNJIA', shopId: 'SHOP-TEST' })]);

        const afterCurrentWarehouseMapping = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(afterCurrentWarehouseMapping.body.data.unmatchedShops).toEqual([]);
        expect(afterCurrentWarehouseMapping.body.data.matched.shops).toBe(1);

        await request(app)
            .delete(`/api/warehouse-shop-mappings/${created.body.data.id as string}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        const afterDelete = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(afterDelete.body.data.unmatchedShops).toEqual([matchingCode]);
    });
    for (const method of ['PUT', 'POST'] as const) {
    it(`shows effective matching and corrects locked history with preserved snapshot versions via ${method}`, async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await confirmMatchedOutbound(app, token);
        const db = app.locals.stagingDatabase as StagingDatabase;
        const before = await db.query<{ id: string; quantity: number; outbound_date: string; data_json: Record<string, unknown> }>(
            "SELECT id, quantity, outbound_date, data_json FROM warehouse_outbound_lines WHERE warehouse_id = 'WH-RUNJIA' AND status = 'active'");
        const month = before.rows[0]!.outbound_date.slice(0, 7);
        await captureOutboundReconciliationSnapshot(db, month);
        await db.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
            VALUES (?, ?, 1, '已锁账', '{}', ?)`)
            .run(`MC-${month}`, month, JSON.stringify({ settlementMonth: month, locked: true }));
        const original = await db.database.prepare('SELECT data_json FROM outbound_reconciliation_month_snapshots WHERE settlement_month = ?').get(month);
        const values = await request(app).get('/api/inventory/warehouses/WH-RUNJIA/shop-field-values')
            .set('Authorization', `Bearer ${token}`).expect(200);
        expect(values.body.data).toContainEqual(expect.objectContaining({ sourceShopValue: '测试旗舰店', shopId: 'SHOP-TEST', mappingId: null }));
        if (method === 'PUT') {
            await request(app).put('/api/inventory/warehouses/WH-RUNJIA/shop-field-mappings')
                .set('Authorization', `Bearer ${token}`)
                .send({ assignments: [{ sourceShopValue: '测试旗舰店', shopId: 'SHOP-OTHER', expectedShopId: 'SHOP-TEST' }] }).expect(200);
        } else {
            await request(app).post('/api/warehouse-shop-mappings')
                .set('Authorization', `Bearer ${token}`)
                .send({ warehouseId: 'WH-RUNJIA', matchingCode: '测试旗舰店', shopId: 'SHOP-OTHER' }).expect(201);
        }
        const after = await db.query<{ id: string; quantity: number; shop_id: string }>(
            "SELECT id, quantity, shop_id FROM warehouse_outbound_lines WHERE warehouse_id = 'WH-RUNJIA' AND status = 'active'");
        expect(after.rows).toEqual(before.rows.map((row) => ({ id: row.id, quantity: row.quantity, shop_id: 'SHOP-OTHER' })));
        const snapshot = await db.database.prepare('SELECT snapshot_version, data_json FROM outbound_reconciliation_month_snapshots WHERE settlement_month = ?')
            .get<{ snapshot_version: number; data_json: { facts: Array<{shopId: string}> } }>(month);
        expect(snapshot?.snapshot_version).toBe(2);
        expect((JSON.parse(snapshot!.data_json as unknown as string) as {facts: Array<{shopId: string}>}).facts.every((fact) => fact.shopId === 'SHOP-OTHER')).toBe(true);
        const ledger = await db.database.prepare('SELECT data_json FROM warehouse_shop_corrections').get<{data_json: {originalSnapshots: Array<{data_json: unknown}>}}>();
        expect((JSON.parse(ledger!.data_json as unknown as string) as {originalSnapshots: Array<{data_json: unknown}>}).originalSnapshots[0]?.data_json).toEqual((original as {data_json: string}).data_json);
        const oldSummary = await getOutboundReconciliationSummary(db, { dateFrom: `${month}-01`, dateTo: `${month}-31`, shopId: 'SHOP-TEST' }, {canViewQuoteAmounts: true, canViewSourceValues: true, canViewCost: false, canViewPrice: false, canViewProfit: false});
        expect(oldSummary.totalRows).toBe(0);
        expect(await db.database.prepare('SELECT locked FROM month_close_batches WHERE settlement_month = ?').get(month)).toEqual({locked: 1});
        await request(app).put('/api/inventory/warehouses/WH-RUNJIA/shop-field-mappings')
            .set('Authorization', `Bearer ${token}`)
            .send({ assignments: [{ sourceShopValue: '测试旗舰店', shopId: 'SHOP-TEST', expectedShopId: 'SHOP-TEST' }] }).expect(409);
        expect((await db.query('SELECT id FROM warehouse_shop_corrections')).rows).toHaveLength(1);
    });
    }
    it('lists every historical warehouse shop field value and saves changed assignments atomically', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const historicalValue = '润佳历史店铺字段';
        const historicalVariant = '润佳 历史店铺字段';
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).flatMap((row) => [
            { ...row, shopName: historicalValue },
            { ...row, rowNo: row.rowNo + 100, orderNo: `${row.orderNo}-历史`, expressNo: `${row.expressNo}-历史`, shopName: historicalVariant }
        ]);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);

        const beforeSave = await request(app)
            .get('/api/inventory/warehouses/WH-RUNJIA/shop-field-values')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(beforeSave.body.data).toContainEqual(expect.objectContaining({
            normalizedSourceShopValue: normalizeLookupValue(historicalValue),
            sourceVariants: expect.arrayContaining([historicalValue, historicalVariant]),
            occurrenceCount: rows.length,
            shopId: null,
            mappingId: null
        }));
        await app.locals.stagingDatabase.database
            .prepare("UPDATE warehouse_outbound_import_batches SET data_json = jsonb_build_object('summary', data_json -> 'summary') WHERE id = ?")
            .run(preview.body.data.batchId);
        const afterSourceCompaction = await request(app)
            .get('/api/inventory/warehouses/WH-RUNJIA/shop-field-values')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(afterSourceCompaction.body.data).toContainEqual(expect.objectContaining({
            sourceVariants: expect.arrayContaining([historicalValue, historicalVariant]),
            occurrenceCount: rows.length
        }));

        const operationId = `WSMJ-${randomUUID()}`;
        await request(app)
            .post('/api/inventory/warehouses/WH-RUNJIA/shop-field-mapping-jobs')
            .set('Authorization', `Bearer ${token}`)
            .send({ id: operationId, assignments: [{ sourceShopValue: historicalValue, shopId: 'SHOP-TEST', expectedShopId: null }] })
            .expect(202);
        let savedJob;
        for (let attempt = 0; attempt < 100; attempt += 1) {
            savedJob = await request(app)
                .get(`/api/inventory/warehouses/WH-RUNJIA/shop-field-mapping-jobs/${operationId}`)
                .set('Authorization', `Bearer ${token}`)
                .expect(200);
            if (['succeeded', 'failed'].includes(savedJob.body.data.status)) break;
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(savedJob?.body.data.status).toBe('succeeded');
        expect(savedJob?.body.data.rows).toContainEqual(expect.objectContaining({
            normalizedSourceShopValue: normalizeLookupValue(historicalValue),
            sourceVariants: expect.arrayContaining([historicalValue, historicalVariant]),
            occurrenceCount: rows.length,
            shopId: 'SHOP-TEST',
            shop: '测试旗舰店'
        }));
        const duplicate = await request(app)
            .post('/api/inventory/warehouses/WH-RUNJIA/shop-field-mapping-jobs')
            .set('Authorization', `Bearer ${token}`)
            .send({ id: operationId, assignments: [{ sourceShopValue: historicalValue, shopId: 'SHOP-TEST', expectedShopId: null }] })
            .expect(200);
        expect(duplicate.body.data.status).toBe('succeeded');

        const changed = await request(app)
            .put('/api/inventory/warehouses/WH-RUNJIA/shop-field-mappings')
            .set('Authorization', `Bearer ${token}`)
            .send({ assignments: [{ sourceShopValue: historicalValue, shopId: 'SHOP-OTHER' }] })
            .expect(200);
        expect(changed.body.data).toContainEqual(expect.objectContaining({
            normalizedSourceShopValue: normalizeLookupValue(historicalValue),
            sourceVariants: expect.arrayContaining([historicalValue, historicalVariant]),
            shopId: 'SHOP-OTHER'
        }));
        expect(await app.locals.stagingDatabase.database
            .prepare('SELECT COUNT(*) AS count FROM warehouse_shop_mappings WHERE warehouse_id = ? AND normalized_matching_code = ?')
            .get('WH-RUNJIA', normalizeLookupValue(historicalValue))).toEqual({ count: 1 });

        await request(app)
            .put('/api/inventory/warehouses/WH-RUNJIA/shop-field-mappings')
            .set('Authorization', `Bearer ${token}`)
            .send({ assignments: [{ sourceShopValue: '不存在的历史值', shopId: 'SHOP-TEST' }] })
            .expect(409)
            .expect((response) => expect(response.body.error.code).toBe('WAREHOUSE_SHOP_FIELD_VALUE_STALE'));
    });
    it('resolves a shop main code and multiple warehouse matching codes to the same shop', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-TEST', rawShopName: 'WH-RUNJIA-SHOP-01' })
            .expect(201);
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-TEST', rawShopName: 'WH-JINGFA-SHOP-09' })
            .expect(201);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const rows = ['  shop-test  ', 'WH-RUNJIA-SHOP-01', 'WH-JINGFA-SHOP-09'].map((shopName, index) => ({
            ...baseRow,
            systemOrderNo: `${baseRow.systemOrderNo}-${index + 1}`,
            sourceSubOrderNo: `${baseRow.sourceSubOrderNo}-${index + 1}`,
            shopName,
            orderNo: `${baseRow.orderNo}-${index + 1}`,
            expressNo: `${baseRow.expressNo}-${index + 1}`
        }));

        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows });

        expect(preview.status, JSON.stringify(preview.body)).toBe(201);
        expect(preview.body.data.unmatchedShops).toEqual([]);
        expect(preview.body.data.matched.shops).toBe(3);
        expect(preview.body.data.confirmable).toBe(true);
    });
    it('fails closed when a shop matching code conflicts with another active shop main code', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`)
            .run('SHOP-SECOND', 'jd', '京东店铺', '第二测试店铺', '启用', json({
                id: 'SHOP-SECOND', shopCode: 'SHOP-SECOND', channel: 'jd', platform: '京东店铺', shop: '第二测试店铺', status: '启用'
            }));
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-SECOND', rawShopName: 'SHOP-TEST' })
            .expect(201);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shopName: 'SHOP-TEST' }));

        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);

        expect(preview.body.data.confirmable).toBe(true);
        expect(preview.body.data.unmatchedShops).toEqual(['SHOP-TEST']);
        expect(preview.body.data.matched.shops).toBe(0);
    });
    it('creates a platform shop from an unmatched outbound shop name and matches it on re-preview', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shopName: '馥植官方旗舰店（京东）' }));
        const beforeCreate = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(beforeCreate.body.data.confirmable).toBe(true);
        expect(beforeCreate.body.data.unmatchedShops).toEqual(['馥植官方旗舰店（京东）']);
        const created = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shop: '馥植官方旗舰店（京东）', category: '渠道', shopType: 'dealer', platform: '京东店铺', channel: 'jd' })
            .expect(201);
        expect(created.body.data).toMatchObject({
            shop: '馥植官方旗舰店（京东）',
            category: '渠道',
            platform: '京东店铺',
            channel: 'jd',
            status: '启用'
        });
        expect(created.body.data.shopCode).toMatch(/^SHOP-[0-9A-F]{8}$/);
        const reused = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shop: '馥植官方旗舰店（京东）', shopType: 'dealer', platform: '京东店铺', channel: 'jd' })
            .expect(200);
        expect(reused.body.data.id).toBe(created.body.data.id);
        expect((await app.locals.stagingDatabase.database.prepare("SELECT COUNT(*) AS count FROM platform_shops WHERE shop = '馥植官方旗舰店（京东）'").get() as {
            count: number;
        }).count).toBe(1);
        const secondCreated = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shop: '馥植旗舰店（天猫）', shopType: 'dealer', platform: '天猫店铺', channel: 'tmall' })
            .expect(201);
        expect(secondCreated.body.data.shopCode).toMatch(/^SHOP-[0-9A-F]{8}$/);
        expect(secondCreated.body.data.shopCode).not.toBe(created.body.data.shopCode);
        const afterCreate = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(afterCreate.body.data.confirmable).toBe(true);
        expect(afterCreate.body.data.unmatchedShops).toEqual([]);
        expect(afterCreate.body.data.matched.shops).toBe(1);
    });
    it('revives archived shop aliases and lets outbound preview match them again', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rawShopName = '错别字店铺A';
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shopName: rawShopName }));
        const created = await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-TEST', rawShopName })
            .expect(201);
        const aliasId = created.body.data.id as string;
        await request(app).delete(`/api/platform-shop-aliases/${aliasId}`).set('Authorization', `Bearer ${token}`).expect(200);
        const recreatedSameShop = await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-TEST', rawShopName })
            .expect(201);
        expect(recreatedSameShop.body.data).toMatchObject({ id: aliasId, shopId: 'SHOP-TEST', rawShopName, status: '启用' });
        await request(app).delete(`/api/platform-shop-aliases/${aliasId}`).set('Authorization', `Bearer ${token}`).expect(200);
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-OTHER', rawShopName })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SHOP_ALIAS_ARCHIVED_CONFLICT');
            expect(response.body.error.details).toEqual(expect.objectContaining({ id: aliasId, shopId: 'SHOP-TEST', rawShopName, status: '已归档' }));
        });
        const db = app.locals.stagingDatabase.database;
        expect(await db.prepare('SELECT id, shop_id, status FROM platform_shop_aliases WHERE normalized_raw_shop_name = ?').get(normalizeLookupValue(rawShopName))).toEqual({ id: aliasId, shop_id: 'SHOP-TEST', status: '已归档' });
        const afterRevive = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(afterRevive.body.data.confirmable).toBe(true);
        expect(afterRevive.body.data.unmatchedShops).toEqual([rawShopName]);
    });
    it('keeps multiple different aliases for the same shop without rewriting existing aliases', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const first = await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-TEST', rawShopName: '同店铺别名一' })
            .expect(201);
        const second = await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: 'SHOP-TEST', rawShopName: '同店铺别名二' })
            .expect(201);
        expect(first.body.data).toMatchObject({ shopId: 'SHOP-TEST', rawShopName: '同店铺别名一', status: '启用' });
        expect(second.body.data).toMatchObject({ shopId: 'SHOP-TEST', rawShopName: '同店铺别名二', status: '启用' });
        const aliases = await app.locals.stagingDatabase.database
            .prepare('SELECT raw_shop_name, shop_id, status FROM platform_shop_aliases WHERE shop_id = ? AND raw_shop_name LIKE ? ORDER BY raw_shop_name')
            .all('SHOP-TEST', '同店铺别名%');
        expect(aliases).toEqual([
            { raw_shop_name: '同店铺别名一', shop_id: 'SHOP-TEST', status: '启用' },
            { raw_shop_name: '同店铺别名二', shop_id: 'SHOP-TEST', status: '启用' }
        ]);
    });
    it('does not block existing platform shop code updates when outbound lines and aliases reference the shop', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await confirmMatchedOutbound(app, token);
        const db = app.locals.stagingDatabase.database;
        expect((await db.prepare('SELECT COUNT(*) AS count FROM platform_shop_aliases WHERE shop_id = ?').get('SHOP-TEST') as {
            count: number;
        }).count).toBe(1);
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE shop_id = ?').get('SHOP-TEST') as {
            count: number;
        }).count).toBe(1);
        const updated = await request(app)
            .patch('/api/platform-shops/SHOP-TEST')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-RENAMED' })
            .expect(200);
        expect(updated.body.data).toMatchObject({ id: 'SHOP-RENAMED', shopCode: 'SHOP-RENAMED' });
        expect(await db.prepare('SELECT id FROM platform_shops WHERE id = ?').get('SHOP-RENAMED')).toEqual({ id: 'SHOP-RENAMED' });
        expect(await db.prepare('SELECT shop_id FROM platform_shop_aliases WHERE id = ?').get('ALIAS-TEST')).toEqual({ shop_id: 'SHOP-RENAMED' });
        expect(await db.prepare('SELECT DISTINCT shop_id FROM warehouse_outbound_lines').all()).toEqual([{ shop_id: 'SHOP-RENAMED' }]);
        const aliasPreviewRows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shopName: '测试旗舰店 ' }));
        const aliasPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮-renamed.xlsx', rows: aliasPreviewRows })
            .expect(201);
        expect(aliasPreview.body.data.confirmable).toBe(true);
        expect(aliasPreview.body.data.unmatchedShops).toEqual([]);
    });
    it('keeps the source row importable when a shop association becomes stale before confirmation', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(true);
        const db = app.locals.stagingDatabase.database;
        await db.prepare("UPDATE platform_shops SET status = '已归档' WHERE id = ?").run('SHOP-TEST');
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(1);
        expect(await db.prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?').get(preview.body.data.batchId)).toEqual({ status: 'confirmed' });
    });
    it('revalidates current warehouse SKU mappings on confirm and rejects stale deleted mappings without writing lines', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(true);
        const db = app.locals.stagingDatabase.database;
        await db.prepare('DELETE FROM sales_unit_warehouse_codes WHERE id = ?').run('CODE-A-COMBO');
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(422)
            .expect((response) => {
            expect(response.body.error.code).toBe('OUTBOUND_IMPORT_STALE');
            expect(response.body.error.message).toContain('SKU-COMBO');
        });
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(0);
        expect(await db.prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?').get(preview.body.data.batchId)).toEqual({ status: 'previewed' });
    });
    it('matches an active good directly by its shared warehouse and platform code without a mapping row', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await db.prepare('DELETE FROM sales_unit_warehouse_codes WHERE id = ?').run('CODE-A-COMBO');
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({
            ...row,
            skuCode: 'SU-COMBO'
        }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data).toMatchObject({
            confirmable: true,
            unmatchedSkuCodes: []
        });
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(await db.prepare('SELECT DISTINCT sales_unit_id FROM warehouse_outbound_lines').all()).toEqual([{ sales_unit_id: 'SU-COMBO' }]);
    });
    it('fails closed when legacy storage contains more than one active good with the same code', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await db.prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
           VALUES (?, ?, ?, ?, ?)`).run(
            'SU-DUPLICATE-CODE',
            null,
            'SU-COMBO',
            '启用',
            json({
                id: 'SU-DUPLICATE-CODE',
                salesUnitId: 'SU-DUPLICATE-CODE',
                salesUnitCode: 'SU-COMBO',
                name: '历史重复编码货品',
                status: '启用'
            })
        );
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({
            ...row,
            skuCode: 'SU-COMBO'
        }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data).toMatchObject({
            confirmable: false,
            unmatchedSkuCodes: ['SU-COMBO']
        });
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(422);
        expect(await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get()).toEqual({ count: 0 });
    });
    it('prefers the formal good whose code matches a legacy mapping over an auto-created placeholder', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await db.prepare(`UPDATE sales_units
           SET sales_unit_code = ?,
               data_json = jsonb_set(data_json::jsonb, '{salesUnitCode}', to_jsonb(?::text))
           WHERE id = ?`).run('SKU-COMBO', 'SKU-COMBO', 'SU-COMBO');
        await db.prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
           VALUES (?, ?, ?, ?, ?)`).run(
            'SU-LEGACY-PLACEHOLDER',
            null,
            'SU-LEGACY-PLACEHOLDER',
            '启用',
            json({
                id: 'SU-LEGACY-PLACEHOLDER',
                salesUnitId: 'SU-LEGACY-PLACEHOLDER',
                salesUnitCode: 'SU-LEGACY-PLACEHOLDER',
                name: '历史自动创建占位货品',
                status: '启用'
            })
        );
        await db.prepare('UPDATE sales_unit_warehouse_codes SET sales_unit_id = ? WHERE id = ?').run('SU-LEGACY-PLACEHOLDER', 'CODE-A-COMBO');
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(true);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(await db.prepare('SELECT DISTINCT sales_unit_id FROM warehouse_outbound_lines').all()).toEqual([{ sales_unit_id: 'SU-COMBO' }]);
    });
    it('blocks platform shop hard deletion while confirmable previewed outbound import batches still reference it', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data).toMatchObject({ status: 'previewed', confirmable: true });
        await request(app)
            .delete('/api/platform-shops/SHOP-TEST')
            .set('Authorization', `Bearer ${token}`)
            .expect(200)
            .expect((response) => {
            expect(response.body.data).toMatchObject({ id: 'SHOP-TEST', status: '已归档', deleteMode: 'archived', canHardDelete: false, hasReferences: true });
            expect(response.body.meta.referenceCounts).toMatchObject({
                warehouseOutboundLines: 0,
                activeWarehouseOutboundLines: 0,
                previewedWarehouseOutboundImportBatches: 1
            });
        });
        const listed = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        const listedShop = listed.body.data.find((row: { id: string }) => row.id === 'SHOP-TEST');
        expect(listedShop).toMatchObject({ status: '已归档' });
        expect(listedShop).not.toHaveProperty('canHardDelete');
        const deletionCheck = await request(app).get('/api/platform-shops/SHOP-TEST/deletion-check').set('Authorization', `Bearer ${token}`).expect(200);
        expect(deletionCheck.body.data).toMatchObject({
            status: '已归档',
            canHardDelete: false,
            hasReferences: true
        });
        await request(app)
            .delete('/api/platform-shops/SHOP-TEST?hard=true')
            .set('Authorization', `Bearer ${token}`)
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('PLATFORM_SHOP_HAS_REFERENCES');
            expect(response.body.error.message).toContain('未确认的出库导入 1 个');
            expect(response.body.error.details).toMatchObject({
                warehouseOutboundLines: 0,
                activeWarehouseOutboundLines: 0,
                previewedWarehouseOutboundImportBatches: 1
            });
        });
        const db = app.locals.stagingDatabase.database;
        await db.prepare("UPDATE warehouse_outbound_import_batches SET status = 'voided' WHERE id = ?").run(preview.body.data.batchId);
        const hardDeleted = await request(app).delete('/api/platform-shops/SHOP-TEST?hard=true').set('Authorization', `Bearer ${token}`).expect(200);
        expect(hardDeleted.body.data).toMatchObject({ id: 'SHOP-TEST', deleteMode: 'hard_deleted', canHardDelete: true, hasReferences: false });
        expect(hardDeleted.body.meta.referenceCounts).toMatchObject({ previewedWarehouseOutboundImportBatches: 0 });
        expect(await db.prepare('SELECT id FROM platform_shops WHERE id = ?').get('SHOP-TEST')).toBeUndefined();
    });
    it('keeps a good archived instead of hard deleting it while outbound history still references it', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await confirmMatchedOutbound(app, token);
        const db = app.locals.stagingDatabase.database;
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE sales_unit_id = ?').get('SU-COMBO') as {
            count: number;
        }).count).toBe(1);
        await db.prepare('DELETE FROM sales_unit_warehouse_codes WHERE sales_unit_id = ?').run('SU-COMBO');
        expect((await db.prepare('SELECT COUNT(*) AS count FROM sales_unit_warehouse_codes WHERE sales_unit_id = ?').get('SU-COMBO') as {
            count: number;
        }).count).toBe(0);
        const archived = await request(app).delete('/api/sales-units/SU-COMBO').set('Authorization', `Bearer ${token}`).expect(200);
        expect(archived.body.data).toMatchObject({
            salesUnitId: 'SU-COMBO',
            deleteMode: 'archived',
            canHardDelete: false,
            hasReferences: true
        });
        const stillArchived = await request(app).delete('/api/sales-units/SU-COMBO').set('Authorization', `Bearer ${token}`).expect(200);
        expect(stillArchived.body.data).toMatchObject({
            salesUnitId: 'SU-COMBO',
            deleteMode: 'archived',
            canHardDelete: false,
            hasReferences: true
        });
        expect((await db.prepare('SELECT COUNT(*) AS count FROM sales_units WHERE id = ?').get('SU-COMBO') as {
            count: number;
        }).count).toBe(1);
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE sales_unit_id = ?').get('SU-COMBO') as {
            count: number;
        }).count).toBe(1);
    });
    it('persists lossless standardized source rows while GET returns only the public batch allowlist', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
            source_filename: '6.01-30润佳山药米饮.xlsx',
            rows: [{ ...baseRow, quantity: 'not-a-number', shippedAt: 'not-a-date', privateWorkbookColumn: 'PRIVATE-WORKBOOK-VALUE' }]
        })
            .expect(201);
        const db = app.locals.stagingDatabase.database;
        const stored = await db
            .prepare('SELECT source_json FROM warehouse_outbound_import_rows WHERE batch_id = ? ORDER BY row_no LIMIT 1')
            .get(preview.body.data.batchId) as {
            source_json: string;
        };
        expect((await readOutboundSourceRows(app.locals.stagingDatabase, 'WH-RUNJIA', [stored.source_json]))[0]).toMatchObject({
            quantity: 'not-a-number',
            shippedAt: 'not-a-date'
        });
        const batch = await request(app)
            .get(`/api/outbound-import/batches/${preview.body.data.batchId}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(batch.body.data).toMatchObject({
            batchId: preview.body.data.batchId,
            status: 'previewed',
            sourceFilename: '6.01-30润佳山药米饮.xlsx',
            templateType: 'runjia_chuzhou',
            rowCount: 1,
            confirmable: false
        });
        expect(batch.body.data).not.toHaveProperty('sourceRows');
        expect(batch.body.data).not.toHaveProperty('rows');
        expect(JSON.stringify(batch.body.data)).not.toContain('privateWorkbookColumn');
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(0);
    });
    it('rechecks persisted source rows without creating formal outbound lines', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
            source_filename: '6.01-30润佳山药米饮.xlsx',
            rows: [{ ...baseRow, quantity: 'not-a-number', shippedAt: 'not-a-date' }]
        })
            .expect(201);
        const db = app.locals.stagingDatabase.database;
        const outboundLineCountBeforeRecheck = (await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count;
        const rechecked = await request(app)
            .post(`/api/outbound-import/batches/${preview.body.data.batchId}/recheck`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(rechecked.body.data.validationErrors).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'QUANTITY_INVALID', value: 'not-a-number' })]));
        expect(rechecked.body.data).not.toHaveProperty('sourceRows');
        expect(rechecked.body.data).not.toHaveProperty('rows');
        const outboundLineCountAfterRecheck = (await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count;
        expect(outboundLineCountAfterRecheck).toBe(outboundLineCountBeforeRecheck);
        const auditRow = await db
            .prepare("SELECT data_json FROM audit_logs WHERE action = '重新检查仓库出库文件' AND target = ?")
            .get(`出库导入 ${preview.body.data.batchId}`) as {
            data_json: string;
        };
        expect(auditRow).toBeDefined();
        expect(JSON.stringify(auditRow.data_json)).not.toContain('sourceRows');
        expect(JSON.stringify(auditRow.data_json)).not.toContain('not-a-number');
    });
    it('rejects recheck after confirmation without mutating the batch or outbound lines', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) })
            .expect(201);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        const db = app.locals.stagingDatabase.database;
        const selectBatch = await db.prepare('SELECT status, validation_json, data_json FROM warehouse_outbound_import_batches WHERE id = ?');
        const before = await selectBatch.get(preview.body.data.batchId);
        const outboundLineCountBeforeRecheck = (await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count;
        const confirmedRecheck = await request(app)
            .post(`/api/outbound-import/batches/${preview.body.data.batchId}/recheck`)
            .set('Authorization', `Bearer ${token}`)
            .expect(409);
        expect(confirmedRecheck.body.error.code).toBe('OUTBOUND_IMPORT_ALREADY_CONFIRMED');
        expect(await selectBatch.get(preview.body.data.batchId)).toEqual(before);
        const outboundLineCountAfterRecheck = (await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count;
        expect(outboundLineCountAfterRecheck).toBe(outboundLineCountBeforeRecheck);
    });
    it('fails closed when a legacy preview batch has no persisted source rows', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) })
            .expect(201);
        const db = app.locals.stagingDatabase.database;
        const stored = await db.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(preview.body.data.batchId) as {
            data_json: string;
        };
        const legacyData = jsonRecord(stored.data_json) as Record<string, unknown>;
        delete legacyData.sourceRows;
        delete legacyData.rowStorage;
        await db.prepare('DELETE FROM warehouse_outbound_import_rows WHERE batch_id = ?').run(preview.body.data.batchId);
        await db.prepare('UPDATE warehouse_outbound_import_batches SET data_json = ? WHERE id = ?').run(JSON.stringify(legacyData), preview.body.data.batchId);
        const selectBatch = await db.prepare('SELECT status, validation_json, data_json FROM warehouse_outbound_import_batches WHERE id = ?');
        const before = await selectBatch.get(preview.body.data.batchId);
        const legacyBatch = await request(app)
            .get(`/api/outbound-import/batches/${preview.body.data.batchId}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(legacyBatch.body.data).toMatchObject({
            status: 'previewed',
            confirmable: false,
            recheckable: false,
            sourceFileRequired: true,
            recoveryTask: {
                taskState: 'needs_attention',
                reason: expect.stringContaining('缺少可恢复的解析行'),
                relatedBatchId: null
            }
        });
        const pending = await request(app).get('/api/outbound-import/pending').set('Authorization', `Bearer ${token}`).expect(200);
        expect(pending.body.data.batches).toEqual([
            expect.objectContaining({
                batchId: preview.body.data.batchId,
                taskState: 'needs_attention',
                reason: expect.stringContaining('缺少可恢复的解析行')
            })
        ]);
        const legacyRecheck = await request(app)
            .post(`/api/outbound-import/batches/${preview.body.data.batchId}/recheck`)
            .set('Authorization', `Bearer ${token}`)
            .expect(409);
        expect(legacyRecheck.body.error.code).toBe('OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED');
        const legacyConfirm = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(409);
        expect(legacyConfirm.body.error.code).toBe('OUTBOUND_IMPORT_SOURCE_FILE_REQUIRED');
        expect(await selectBatch.get(preview.body.data.batchId)).toEqual(before);
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(0);
    });
    it('allows outbound import operators to read the quantity-only backing dashboard', async () => {
        const app = await appForTest();
        const supplyChainToken = await activatedTokenFor(app, 'liuxiaoyang', 'OutboundSupplyChain123!');
        const salesAssistantToken = await activatedTokenFor(app, 'wangjiaojiao', 'OutboundSalesAssistant123!');
        const financeToken = await activatedTokenFor(app, 'tina', 'OutboundFinance123!');
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'OutboundSales123!');
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows);
        await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${financeToken}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(403);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${salesAssistantToken}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${supplyChainToken}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${financeToken}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(403);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${salesAssistantToken}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        for (const path of ['/api/outbound-dashboard/product', '/api/outbound-dashboard/sku', '/api/outbound-dashboard/shop-sku', '/api/outbound-dashboard/summary', '/api/outbound-dashboard/warehouse', '/api/outbound-dashboard/filters', '/api/outbound-dashboard/lines']) {
            await request(app).get(path).set('Authorization', `Bearer ${salesToken}`).expect(200);
            await request(app).get(path).set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
            await request(app).get(path).set('Authorization', `Bearer ${salesAssistantToken}`).expect(200);
        }
        const filters = await request(app).get('/api/outbound-dashboard/filters').set('Authorization', `Bearer ${supplyChainToken}`).expect(200);
        expect(filters.body.data).toEqual({
            warehouses: [{ id: 'WH-RUNJIA', name: '安徽滁州润佳仓' }],
            shops: [{ id: 'SHOP-TEST', name: '测试旗舰店', platform: '抖音' }],
            products: [
                { id: 'PROD-A', name: '组合成分A' },
                { id: 'PROD-B', name: '组合成分B' }
            ],
            salesUnits: [{ id: 'SU-COMBO', name: '组合装测试品' }]
        });
    });
    it('preserves complete source columns on the unique line without exposing them in import summaries', async () => {
        const app = await appForTest('rbos-outbound-source-references-', undefined, true);
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({
            ...row,
            sourceValues: {
                货品成交总价: 'SENSITIVE_PRICE_SHOULD_NOT_LEAK',
                产品成本: 'SENSITIVE_COST_SHOULD_NOT_LEAK',
                采购价: 'SENSITIVE_PURCHASE_PRICE_SHOULD_NOT_LEAK',
                供货价: 'SENSITIVE_SUPPLY_PRICE_SHOULD_NOT_LEAK',
                供应商报价: 'SENSITIVE_VENDOR_QUOTE_SHOULD_NOT_LEAK',
                结算价: 'SENSITIVE_SETTLEMENT_PRICE_SHOULD_NOT_LEAK',
                平台扣点: 'SENSITIVE_PLATFORM_FEE_SHOULD_NOT_LEAK',
                零售价: 'SENSITIVE_RETAIL_PRICE_SHOULD_NOT_LEAK',
                利润: 'SENSITIVE_PROFIT_SHOULD_NOT_LEAK',
                达人佣金: 'SENSITIVE_COMMISSION_SHOULD_NOT_LEAK',
                内部口径X: 'SENSITIVE_UNCLASSIFIED_FINANCIAL_SHOULD_NOT_LEAK',
                收件人: 'SENSITIVE_NAME_SHOULD_NOT_LEAK',
                收件人电话: 'SENSITIVE_PHONE_SHOULD_NOT_LEAK',
                收货地址: 'SENSITIVE_ADDRESS_SHOULD_NOT_LEAK'
            }
        }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.rows).toBeUndefined();
        expectNoSensitiveOutboundData(preview.body);
        const confirmed = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(confirmed.body.data.rows).toBeUndefined();
        expectNoSensitiveOutboundData(confirmed.body);
        const database = app.locals.stagingDatabase as StagingDatabase;
        const db = database.database;
        const storedSource = await db
            .prepare('SELECT source_json FROM warehouse_outbound_import_rows WHERE batch_id = ? ORDER BY row_no LIMIT 1')
            .get(preview.body.data.batchId) as {
            source_json: string;
        };
        const lineRows = await db.prepare('SELECT warehouse_id, raw_shop_name, source_sku_code, source_product_name, data_json FROM warehouse_outbound_lines').all<{ warehouse_id: string; data_json: unknown }>();
        expect((await readOutboundSourceRows(app.locals.stagingDatabase, 'WH-RUNJIA', [storedSource.source_json]))[0]).toMatchObject({
            sourceValues: expect.objectContaining({ 收件人: 'SENSITIVE_NAME_SHOULD_NOT_LEAK' })
        });
        expect(lineRows.every(row => !Object.hasOwn(jsonRecord(row.data_json), 'sourceValues'))).toBe(true);
        await hydrateOutboundLineSources(app.locals.stagingDatabase, lineRows);
        expect(lineRows.map((row: Record<string, unknown>) => ({ ...row, data_json: jsonRecord(row.data_json as string) }))).toEqual([expect.objectContaining({
            data_json: expect.objectContaining({ sourceValues: expect.objectContaining({ 收货地址: 'SENSITIVE_ADDRESS_SHOULD_NOT_LEAK' }) })
        })]);
        const reconciliation = await request(app)
            .get('/api/outbound-dashboard/lines?dateFrom=2026-06-01&dateTo=2026-06-30')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(reconciliation.body.data[0]).toMatchObject({
            systemOrderNo: expect.any(String),
            sourceSubOrderNo: expect.any(String),
            sourceValues: expect.objectContaining({ 收件人电话: 'SENSITIVE_PHONE_SHOULD_NOT_LEAK' })
        });
        expect(reconciliation.body.data[0].sourceValues).toMatchObject({
            供应商报价: 'SENSITIVE_VENDOR_QUOTE_SHOULD_NOT_LEAK',
            内部口径X: 'SENSITIVE_UNCLASSIFIED_FINANCIAL_SHOULD_NOT_LEAK'
        });
        const salesToken = await activatedTokenFor(app, 'chenbinghong', 'SourceColumnsSalesViewer123!');
        const fieldRestrictedView = await request(app)
            .get('/api/outbound-dashboard/lines?dateFrom=2026-06-01&dateTo=2026-06-30')
            .set('Authorization', `Bearer ${salesToken}`)
            .expect(200);
        expect(fieldRestrictedView.body.data[0].sourceValues).toMatchObject({
            收件人: 'SENSITIVE_NAME_SHOULD_NOT_LEAK',
            收件人电话: 'SENSITIVE_PHONE_SHOULD_NOT_LEAK'
        });
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('货品成交总价');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('产品成本');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('采购价');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('供货价');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('供应商报价');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('结算价');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('平台扣点');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('零售价');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('利润');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('达人佣金');
        expect(fieldRestrictedView.body.data[0].sourceValues).not.toHaveProperty('内部口径X');
        const restrictedSearch = await request(app)
            .get('/api/outbound-dashboard/lines?dateFrom=2026-06-01&dateTo=2026-06-30&search=SENSITIVE_PROFIT_SHOULD_NOT_LEAK')
            .set('Authorization', `Bearer ${salesToken}`)
            .expect(200);
        expect(restrictedSearch.body.meta.total).toBe(0);
        const quantityViewerToken = await activatedTokenFor(app, 'liuxiaoyang', 'SourceColumnsViewer123!');
        // Observe real SQL without replacing the database or its results.
        const sourceQuery = vi.spyOn(database, 'query');
        const sourcePrepare = vi.spyOn(db, 'prepare');
        try {
            const quantityOnlyView = await request(app)
                .get('/api/outbound-dashboard/lines?dateFrom=2026-06-01&dateTo=2026-06-30')
                .set('Authorization', `Bearer ${quantityViewerToken}`)
                .expect(200);
            expect(quantityOnlyView.body.data[0]).not.toHaveProperty('sourceValues');
            const hiddenSearch = await request(app).get('/api/outbound-dashboard/lines')
                .query({ search: 'SENSITIVE_NAME_SHOULD_NOT_LEAK', pageSize: 1 })
                .set('Authorization', `Bearer ${quantityViewerToken}`).expect(200);
            expect(hiddenSearch.body).toMatchObject({ data: [], meta: { total: 0 } });
            const sql = [...sourceQuery.mock.calls, ...sourcePrepare.mock.calls].map(call => call[0]);
            expect(sql.some(statement => /warehouse_outbound_source_(artifacts|rows)\b/.test(statement))).toBe(false);
        } finally {
            sourceQuery.mockRestore();
            sourcePrepare.mockRestore();
        }
    });
    it('keeps versioned sources, legacy inline history, search pagination and complete exports equivalent', async () => {
        const app = await appForTest('rbos-outbound-source-references-', undefined, true);
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase as StagingDatabase;
        const base = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const rowsFor = (prefix: string) => Array.from({ length: 7 }, (_, index) => ({
            ...base, rowNo: 42, systemOrderNo: `${prefix}-SYSTEM-${index}`,
            sourceSubOrderNo: `${prefix}-SUB-${index}`, sourceDocumentNo: `${prefix}-DOCUMENT-${index}`,
            orderNo: `${prefix}-ORDER-${index}`, expressNo: `${prefix}-EXPRESS-${index}`,
            sourceValues: {
                收件人: `${prefix}-recipient-${index}`,
                备注: index > 0 ? 'RAW-MIXED-SEARCH-NEEDLE' : `${prefix}-note-${index}`,
                产品成本: 'HIDDEN-SOURCE-COST', 利润: 'HIDDEN-SOURCE-PROFIT',
                空值: null, 空白: '', 零: 0, 布尔: false,
                ...(index === 6 ? { 稀疏原列: `${prefix}-sparse-value` } : {})
            }
        }));
        const importRows = async (rows: StandardOutboundImportRow[], filename: string) => {
            const preview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
                .send({ sourceFilename: filename, warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', writeMode: 'incremental', rows }).expect(201);
            const confirmed = await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
                .send({ batchId: preview.body.data.batchId }).expect(200);
            return { batchId: preview.body.data.batchId as string, result: confirmed.body.data };
        };
        const legacyRows = rowsFor('LEGACY'), referenceRows = rowsFor('VERSIONED');
        const legacy = await importRows(legacyRows, '润佳历史来源.xlsx');
        await legacyInlineBatchFixture(app, legacy.batchId);
        const legacyBefore = await db.query('SELECT id, batch_id, data_json, source_artifact_id, source_artifact_index FROM warehouse_outbound_lines WHERE batch_id = $1 ORDER BY id', [legacy.batchId]);
        expect(legacyBefore.rows.every(row => row.source_artifact_id === null && row.source_artifact_index === null)).toBe(true);
        const reference = await importRows(referenceRows, '润佳版本化来源.xlsx');
        expect(reference.result).toMatchObject({ insertedRows: 7, updatedRows: 0 });
        const sourceRows = await db.query<{ row_no: number; source_json: unknown; source_artifact_id: string; source_artifact_index: number }>(
            'SELECT row_no, source_json, source_artifact_id, source_artifact_index FROM warehouse_outbound_import_rows WHERE batch_id = $1 ORDER BY row_no', [reference.batchId]);
        expect(sourceRows.rows).toHaveLength(7);
        expect(sourceRows.rows.map(row => row.source_artifact_index)).toEqual([1, 2, 3, 4, 5, 6, 7]);
        expect(sourceRows.rows.every(row => Object.keys(jsonRecord(row.source_json)).join(',') === 'sourceStorage')).toBe(true);
        const decoded = await readOutboundSourceRows(db, 'WH-RUNJIA', sourceRows.rows.map(row => row.source_json));
        expect(decoded.map(row => ({ rowNo: row.rowNo, sourceIndex: row.sourceIndex, sourceValues: row.sourceValues })))
            .toEqual(referenceRows.map((row, index) => ({ rowNo: 42, sourceIndex: index + 1, sourceValues: row.sourceValues })));
        const lineBefore = await db.query('SELECT id, batch_id, data_json FROM warehouse_outbound_lines WHERE batch_id = $1 ORDER BY id', [reference.batchId]);
        expect(lineBefore.rows.every(row => Object.hasOwn(jsonRecord(row.data_json), 'sourceReference') && !Object.hasOwn(jsonRecord(row.data_json), 'sourceValues'))).toBe(true);
        expect((await importRows(referenceRows, '润佳版本化来源重复.xlsx')).result)
            .toMatchObject({ insertedRows: 0, updatedRows: 0, unchangedRows: 7 });
        expect((await db.query('SELECT id, batch_id, data_json FROM warehouse_outbound_lines WHERE batch_id = $1 ORDER BY id', [reference.batchId])).rows).toEqual(lineBefore.rows);
        expect((await importRows(legacyRows, '润佳历史来源重复.xlsx')).result)
            .toMatchObject({ insertedRows: 0, updatedRows: 0, unchangedRows: 7 });
        expect((await db.query('SELECT id, batch_id, data_json, source_artifact_id, source_artifact_index FROM warehouse_outbound_lines WHERE batch_id = $1 ORDER BY id', [legacy.batchId])).rows).toEqual(legacyBefore.rows);

        const query = { warehouseId: 'WH-RUNJIA', dateFrom: '2026-06-01', dateTo: '2026-06-30' };
        const mixed = await request(app).get('/api/reconciliation/lines').query(query).set('Authorization', `Bearer ${token}`).expect(200);
        expect(mixed.body.meta.total).toBe(14);
        for (const row of [...legacyRows, ...referenceRows]) {
            expect(mixed.body.data.find((line: { systemOrderNo: string }) => line.systemOrderNo === row.systemOrderNo)?.sourceValues).toEqual(row.sourceValues);
        }
        const pages = [];
        for (const page of [1, 2, 3]) {
            const response = await request(app).get('/api/reconciliation/lines')
                .query({ ...query, search: 'RAW-MIXED-SEARCH-NEEDLE', pageSize: 10, page })
                .set('Authorization', `Bearer ${token}`).expect(200);
            expect(response.body.meta.total).toBe(12);
            expect(response.body.data).toHaveLength(page === 1 ? 10 : page === 2 ? 2 : 0);
            pages.push(...response.body.data);
        }
        expect(new Set(pages.map(row => row.id)).size).toBe(12);
        expect(pages.map(row => row.systemOrderNo).sort()).toEqual([...legacyRows.slice(1), ...referenceRows.slice(1)].map(row => row.systemOrderNo).sort());
        const sourceQuery = vi.spyOn(db, 'query');
        const sourcePrepare = vi.spyOn(db.database, 'prepare');
        try {
            const summary = await request(app).get('/api/outbound-dashboard/reconciliation-summary').query(query)
                .set('Authorization', `Bearer ${token}`).expect(200);
            expect(summary.body.data.totalRows).toBe(14);
            const sql = [...sourceQuery.mock.calls, ...sourcePrepare.mock.calls].map(call => call[0]);
            expect(sql.some(statement => /warehouse_outbound_source_(artifacts|rows)\b/.test(statement))).toBe(false);
        } finally {
            sourceQuery.mockRestore();
            sourcePrepare.mockRestore();
        }
        const searchedSummary = await request(app).get('/api/outbound-dashboard/reconciliation-summary')
            .query({ ...query, search: 'RAW-MIXED-SEARCH-NEEDLE' }).set('Authorization', `Bearer ${token}`).expect(200);
        expect(searchedSummary.body.data.totalRows).toBe(12);
        const exported = await request(app).get('/api/outbound-dashboard/lines/export').query(query)
            .set('Authorization', `Bearer ${token}`).buffer(true).parse((response, callback) => {
                const chunks: Buffer[] = [];
                response.on('data', (chunk: Buffer) => chunks.push(chunk));
                response.on('end', () => callback(null, Buffer.concat(chunks)));
            }).expect(200);
        const xml = Object.entries(unzipSync(exported.body as Buffer))
            .filter(([name]) => /worksheets\/sheet.*xml$|sharedStrings.xml$/.test(name)).map(([, bytes]) => strFromU8(bytes)).join('\n');
        for (const column of ['收件人', '备注', '产品成本', '利润', '空值', '空白', '零', '布尔', '稀疏原列']) expect(xml).toContain(`原表 · ${column}`);
        for (const row of [...legacyRows, ...referenceRows]) expect(xml).toContain(row.sourceValues.收件人);
        expect(xml).toContain('LEGACY-sparse-value');
        expect(xml).toContain('VERSIONED-sparse-value');
        expect(xml).toContain('false');

        const changed = [{ ...referenceRows[0]!, sourceValues: { ...referenceRows[0]!.sourceValues, 备注: 'RAW-ONLY-REVISION' } }];
        expect((await importRows(changed, '润佳仅原字段更正.xlsx')).result).toMatchObject({ insertedRows: 0, updatedRows: 1, unchangedRows: 0 });
        const changedRead = await request(app).get('/api/reconciliation/lines').query({ ...query, search: 'RAW-ONLY-REVISION' })
            .set('Authorization', `Bearer ${token}`).expect(200);
        expect(changedRead.body.meta.total).toBe(1);
        expect(changedRead.body.data[0].sourceValues).toEqual(changed[0]!.sourceValues);
        expect(changedRead.body.data[0].id).toBe(lineBefore.rows.find(row => jsonRecord(row.data_json).systemOrderNo === 'VERSIONED-SYSTEM-0')?.id);
        expect(await readOutboundSourceRows(db, 'WH-RUNJIA', sourceRows.rows.map(row => row.source_json))).toEqual(decoded);
    });
    it('defaults to inline writes and can disable new references while retaining reads of existing versions', async () => {
        const initial = await appForTest();
        const db = initial.locals.stagingDatabase as StagingDatabase;
        const base = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const importRow = async (app: TestApp, tag: string, note = `gate-source-${tag}`) => {
            const token = await adminToken(app);
            const row = { ...base, systemOrderNo: `GATE-SYSTEM-${tag}`, sourceSubOrderNo: `GATE-SUB-${tag}`,
                sourceDocumentNo: `GATE-DOCUMENT-${tag}`, orderNo: `GATE-ORDER-${tag}`, expressNo: `GATE-EXPRESS-${tag}`,
                sourceValues: { 备注: note } };
            const preview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
                .send({ sourceFilename: `润佳开关-${tag}.xlsx`, warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', writeMode: 'incremental', rows: [row] }).expect(201);
            const confirmed = await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
                .send({ batchId: preview.body.data.batchId }).expect(200);
            const source = (await db.query('SELECT source_json, source_artifact_id FROM warehouse_outbound_import_rows WHERE batch_id = $1', [preview.body.data.batchId])).rows[0]!;
            const line = (await db.query("SELECT data_json, source_artifact_id FROM warehouse_outbound_lines WHERE system_order_no = $1 AND status = 'active'", [row.systemOrderNo])).rows[0]!;
            return { source, line, result: confirmed.body.data };
        };
        const first = await importRow(initial, 'default');
        expect(jsonRecord(first.source.source_json)).toMatchObject({ sourceValues: { 备注: 'gate-source-default' } });
        expect(jsonRecord(first.line.data_json)).toMatchObject({ sourceValues: { 备注: 'gate-source-default' } });
        expect(first.source.source_artifact_id).toBeNull();
        expect(first.line.source_artifact_id).toBeNull();
        expect((await db.query('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_source_artifacts')).rows[0]!.count).toBe(0);

        const enabled = await createApp({ databaseUrl: db.databaseUrl, outboundSourceReferencesEnabled: true });
        apps.push(enabled);
        const versioned = await importRow(enabled, 'enabled');
        expect(jsonRecord(versioned.source.source_json)).toHaveProperty('sourceStorage');
        expect(jsonRecord(versioned.line.data_json)).toHaveProperty('sourceReference');
        expect(jsonRecord(versioned.line.data_json)).not.toHaveProperty('sourceValues');
        // Preview under the enabled writer, then finish that same attempt after disabling it.
        const enabledToken = await adminToken(enabled);
        const pendingRow = { ...base, systemOrderNo: 'GATE-SYSTEM-PENDING', sourceSubOrderNo: 'GATE-SUB-PENDING',
            sourceDocumentNo: 'GATE-DOCUMENT-PENDING', orderNo: 'GATE-ORDER-PENDING', expressNo: 'GATE-EXPRESS-PENDING',
            sourceValues: { 备注: 'gate-source-pending' } };
        const pending = await request(enabled).post('/api/outbound-import/preview').set('Authorization', `Bearer ${enabledToken}`)
            .send({ sourceFilename: '润佳关闭前预览.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', writeMode: 'incremental', rows: [pendingRow] }).expect(201);
        const pendingBatchId = pending.body.data.batchId as string;
        expect(pending.body.data).toMatchObject({ status: 'previewed', confirmable: true });
        const storedPending = async () => (await db.query('SELECT source_json, source_artifact_id, source_artifact_index FROM warehouse_outbound_import_rows WHERE batch_id = $1', [pendingBatchId])).rows;
        const pendingBefore = await storedPending();
        expect(pendingBefore).toHaveLength(1);
        expect(jsonRecord(pendingBefore[0]!.source_json)).toHaveProperty('sourceStorage');
        expect((await db.query('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_lines WHERE batch_id = $1', [pendingBatchId])).rows[0]!.count).toBe(0);
        const artifactCount = (await db.query('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_source_artifacts')).rows[0]!.count;
        expect(artifactCount).toBeGreaterThan(0);

        const disabled = await createApp({ databaseUrl: db.databaseUrl, outboundSourceReferencesEnabled: false });
        apps.push(disabled);
        const disabledToken = await adminToken(disabled);
        const rechecked = await request(disabled).post(`/api/outbound-import/batches/${pendingBatchId}/recheck`)
            .set('Authorization', `Bearer ${disabledToken}`).expect(200);
        expect(rechecked.body.data).toMatchObject({ batchId: pendingBatchId, status: 'previewed', confirmable: true });
        expect(await storedPending()).toEqual(pendingBefore);
        const completed = await request(disabled).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${disabledToken}`).send({ batchId: pendingBatchId }).expect(200);
        expect(completed.body.data).toMatchObject({ batchId: pendingBatchId, status: 'confirmed', insertedRows: 1, updatedRows: 0 });
        expect(await storedPending()).toEqual(pendingBefore);
        const pendingLines = (await db.query('SELECT system_order_no, quantity, status, data_json, source_artifact_id, source_artifact_index FROM warehouse_outbound_lines WHERE batch_id = $1', [pendingBatchId])).rows;
        expect(pendingLines).toHaveLength(1);
        expect(pendingLines[0]).toMatchObject({ system_order_no: pendingRow.systemOrderNo, quantity: Number(pendingRow.quantity), status: 'active',
            source_artifact_id: pendingBefore[0]!.source_artifact_id, source_artifact_index: pendingBefore[0]!.source_artifact_index });
        expect(jsonRecord(pendingLines[0]!.data_json).sourceReference).toEqual(jsonRecord(pendingBefore[0]!.source_json).sourceStorage);
        expect(jsonRecord(pendingLines[0]!.data_json)).not.toHaveProperty('sourceValues');
        const pendingRead = await request(disabled).get('/api/reconciliation/lines').query({ search: 'gate-source-pending' })
            .set('Authorization', `Bearer ${disabledToken}`).expect(200);
        expect(pendingRead.body).toMatchObject({ data: [expect.objectContaining({ systemOrderNo: pendingRow.systemOrderNo, sourceValues: pendingRow.sourceValues })], meta: { total: 1 } });
        const readable = await request(disabled).get('/api/reconciliation/lines').query({ search: 'gate-source-enabled' })
            .set('Authorization', `Bearer ${disabledToken}`).expect(200);
        expect(readable.body).toMatchObject({ data: [expect.objectContaining({ sourceValues: { 备注: 'gate-source-enabled' } })], meta: { total: 1 } });
        const repeated = await importRow(disabled, 'enabled');
        expect(repeated.result).toMatchObject({ insertedRows: 0, updatedRows: 0, unchangedRows: 1 });
        expect(repeated.line).toEqual(versioned.line);
        expect(jsonRecord(repeated.source.source_json)).toMatchObject({ sourceValues: { 备注: 'gate-source-enabled' } });
        const changed = await importRow(disabled, 'enabled', 'gate-raw-only-changed');
        expect(changed.result).toMatchObject({ insertedRows: 0, updatedRows: 1, unchangedRows: 0 });
        expect(jsonRecord(changed.line.data_json)).toMatchObject({ sourceValues: { 备注: 'gate-raw-only-changed' } });
        expect(jsonRecord(changed.line.data_json)).not.toHaveProperty('sourceReference');
        expect((await readOutboundSourceRows(db, 'WH-RUNJIA', [versioned.source.source_json]))[0])
            .toMatchObject({ sourceValues: { 备注: 'gate-source-enabled' } });
        const third = await importRow(disabled, 'disabled');
        expect(jsonRecord(third.source.source_json)).toMatchObject({ sourceValues: { 备注: 'gate-source-disabled' } });
        expect(jsonRecord(third.line.data_json)).toMatchObject({ sourceValues: { 备注: 'gate-source-disabled' } });
        expect(third.source.source_artifact_id).toBeNull();
        expect(third.line.source_artifact_id).toBeNull();
        expect((await db.query('SELECT COUNT(*)::integer AS count FROM warehouse_outbound_source_artifacts')).rows[0]!.count).toBe(artifactCount);
    });
    it('replaces every active row in the selected warehouse month, including rows omitted from the new file', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await db.prepare("UPDATE platform_shops SET data_json = jsonb_set(data_json, '{shopType}', to_jsonb('self_operated'::text)) WHERE id = 'SHOP-TEST'").run();
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const firstRows = [
            { ...baseRow, rowNo: 1, systemOrderNo: 'SYSTEM-MONTH-KEEP', sourceSubOrderNo: 'SUB-MONTH-KEEP', orderNo: 'ORDER-KEEP', expressNo: 'EXP-KEEP', quantity: 2, shippedAt: '2026-06-03' },
            { ...baseRow, rowNo: 2, systemOrderNo: 'SYSTEM-MONTH-UPDATE', sourceSubOrderNo: 'SUB-MONTH-UPDATE', orderNo: 'ORDER-UPDATE', expressNo: 'EXP-UPDATE', quantity: 3, shippedAt: '2026-06-03' }
        ];
        await db.prepare(`INSERT INTO platform_orders
          (id, platform, shop_id, order_no, normalized_order_no, source_version, status, data_json)
          VALUES ('PO-ORDER-KEEP', '抖音', 'SHOP-TEST', 'ORDER-KEEP', 'order-keep', 1, 'active', ?)`)
            .run(json({
                id: 'PO-ORDER-KEEP',
                platform: '抖音',
                shopId: 'SHOP-TEST',
                orderNo: 'ORDER-KEEP',
                paidDate: '2026-06-03',
                settlementMonth: '2026-06',
                amountField: '买家实付',
                amountCents: 1000,
                sourceVersion: 1,
                status: 'active'
            }));
        const firstPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', settlementMonth: '2026-06', rows: firstRows })
            .expect(201);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: firstPreview.body.data.batchId, confirmMonthlyOverwrite: true })
            .expect(200);
        expect(jsonRecord((await db.prepare(`SELECT data_json FROM staged_sales_orders
          WHERE order_no = 'ORDER-KEEP' ORDER BY version_no DESC LIMIT 1`).get() as { data_json: string }).data_json).status).not.toBe('waiting_outbound');
        const firstLine = await db
            .prepare("SELECT id FROM warehouse_outbound_lines WHERE order_no = 'ORDER-KEEP'")
            .get() as { id: string };
        await db.prepare(`INSERT INTO outbound_line_duplicate_resolutions
          (issue_id, decision, canonical_line_id, line_ids_json, resolved_by)
          VALUES (?, 'independent', NULL, ?, 'junyu')`).run('OLD-MONTH-RESOLUTION', JSON.stringify([firstLine.id]));
        const refreshRows = [{ ...baseRow, rowNo: 1, orderNo: 'ORDER-UPDATE', expressNo: 'EXP-UPDATE', quantity: 8, shippedAt: '2026-06-03' }];
        const refreshPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', settlementMonth: '2026-06', writeMode: 'replace_month', rows: refreshRows })
            .expect(201);
        expect(refreshPreview.body.data.overwriteImpact).toMatchObject({ totalRows: 2, totalQuantity: 5 });
        const refreshed = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: refreshPreview.body.data.batchId, confirmMonthlyOverwrite: true })
            .expect(200);
        expect(refreshed.body.data.supersededRows).toBe(2);
        expect(refreshed.body.data.removedRows).toBe(2);
        expect(refreshed.body.data.replacedBatchCount).toBe(1);
        expect(refreshed.body.data.insertedRows).toBe(1);
        const retainedRows = await db
            .prepare(`SELECT order_no, express_no, quantity, status
         FROM warehouse_outbound_lines
         ORDER BY order_no`)
            .all();
        expect(retainedRows).toEqual([
            { order_no: 'ORDER-UPDATE', express_no: 'EXP-UPDATE', quantity: 8, status: 'active' }
        ]);
        expect(await db.prepare('SELECT COUNT(*) AS count FROM outbound_line_duplicate_resolutions').get()).toEqual({ count: 0 });
        expect(jsonRecord((await db.prepare(`SELECT data_json FROM staged_sales_orders
          WHERE order_no = 'ORDER-KEEP' ORDER BY version_no DESC LIMIT 1`).get() as { data_json: string }).data_json)).toMatchObject({
            orderNo: 'ORDER-KEEP',
            status: 'waiting_outbound'
        });
        const replacedBatch = await db
            .prepare('SELECT status, data_json FROM warehouse_outbound_import_batches WHERE id = ?')
            .get(firstPreview.body.data.batchId) as { status: string; data_json: string };
        expect(replacedBatch.status).toBe('replaced');
        expect(jsonRecord(replacedBatch.data_json)).toEqual({
            summary: expect.objectContaining({
                batchId: firstPreview.body.data.batchId,
                status: 'replaced',
                rowCount: 2,
                replacedByBatchId: refreshPreview.body.data.batchId
            })
        });
        expect(replacedBatch.data_json).not.toContain('ORDER-KEEP');
        expect(replacedBatch.data_json).not.toContain('mappingSnapshot');
        const restoredReplaced = await request(app)
            .get(`/api/outbound-import/batches/${firstPreview.body.data.batchId}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        expect(restoredReplaced.body.data).toMatchObject({ status: 'replaced', confirmable: false, recheckable: false, sourceFileRequired: false });
    });
    it('removes stored row details from a legacy cross-month batch while retaining its other-month facts', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const legacyRows = [
            { ...baseRow, rowNo: 1, systemOrderNo: 'SYSTEM-JUNE', sourceSubOrderNo: 'SUB-JUNE', orderNo: 'LEGACY-JUNE', expressNo: 'EXP-JUNE', shippedAt: '2026-06-03' },
            { ...baseRow, rowNo: 2, systemOrderNo: 'SYSTEM-JULY', sourceSubOrderNo: 'SUB-JULY', orderNo: 'LEGACY-JULY', expressNo: 'EXP-JULY', shippedAt: '2026-07-03' }
        ];
        const legacyPreview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({ source_filename: 'legacy-cross-month.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: legacyRows }).expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: legacyPreview.body.data.batchId }).expect(200);
        const replacementPreview = await request(app).post('/api/outbound-import/preview').set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '2026-06-full.xlsx',
                warehouseId: 'WH-RUNJIA',
                templateType: 'runjia_chuzhou',
                settlementMonth: '2026-06',
                writeMode: 'replace_month',
                rows: [{ ...baseRow, rowNo: 1, orderNo: 'CURRENT-JUNE', expressNo: 'EXP-CURRENT-JUNE', shippedAt: '2026-06-04' }]
            }).expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: replacementPreview.body.data.batchId, confirmMonthlyOverwrite: true }).expect(200);
        expect(await db.prepare('SELECT order_no, outbound_date FROM warehouse_outbound_lines ORDER BY outbound_date').all()).toEqual([
            { order_no: 'CURRENT-JUNE', outbound_date: '2026-06-04' },
            { order_no: 'LEGACY-JULY', outbound_date: '2026-07-03' }
        ]);
        const compacted = await db.prepare('SELECT status, data_json FROM warehouse_outbound_import_batches WHERE id = ?')
            .get(legacyPreview.body.data.batchId) as { status: string; data_json: string };
        expect(compacted.status).toBe('confirmed');
        expect(jsonRecord(compacted.data_json)).toEqual({
            summary: expect.objectContaining({
                batchId: legacyPreview.body.data.batchId,
                status: 'confirmed',
                monthlyDetailsRemoved: expect.objectContaining({
                    settlementMonth: '2026-06',
                    replacementBatchId: replacementPreview.body.data.batchId
                })
            })
        });
        expect(compacted.data_json).not.toContain('LEGACY-JUNE');
        expect(compacted.data_json).not.toContain('LEGACY-JULY');
        expect(compacted.data_json).not.toContain('mappingSnapshot');
    });
    it('does not supersede legacy rows by date when their order or express keys are missing', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const db = app.locals.stagingDatabase.database;
        await db.prepare(`INSERT INTO warehouse_outbound_lines
         (id, batch_id, warehouse_id, shop_id, sales_unit_id, raw_shop_name, source_sku_code, source_product_name,
          quantity, outbound_date, paid_date, order_no, express_no, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('OBL-LEGACY-MISSING-KEY', 'OBI-LEGACY', 'WH-RUNJIA', 'SHOP-TEST', 'SU-COMBO', '测试旗舰店', 'SKU-COMBO', '组合装测试品', 4, '2026-06-03', null, '', null, 'active', json({}));
        const refreshRows = [{ ...baseRow, rowNo: 1, orderNo: 'ORDER-NEW-KEY', expressNo: 'EXP-NEW-KEY', quantity: 7, shippedAt: '2026-06-03' }];
        const refreshPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: refreshRows })
            .expect(201);
        expect(refreshPreview.body.data.overwriteImpact).toMatchObject({
            totalRows: 0,
            totalQuantity: 0,
            scopes: []
        });
        const refreshed = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: refreshPreview.body.data.batchId })
            .expect(200);
        expect(refreshed.body.data.supersededRows).toBe(0);
        expect(refreshed.body.data.insertedRows).toBe(1);
        expect(await db.prepare('SELECT status, COUNT(*) AS count, SUM(quantity) AS quantity FROM warehouse_outbound_lines GROUP BY status ORDER BY status').all()).toEqual([
            { status: 'active', count: 2, quantity: 11 }
        ]);
    });
    it('keeps missing order and express numbers as non-blocking problem rows', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const rows = [
            { ...baseRow, rowNo: 1, orderNo: '', expressNo: 'EXP-HAS-VALUE' },
            { ...baseRow, rowNo: 2, systemOrderNo: 'SYSTEM-MISSING-EXPRESS-2', sourceSubOrderNo: 'SUB-MISSING-EXPRESS-2', orderNo: 'ORDER-HAS-VALUE', expressNo: '' }
        ];
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(true);
        expect(preview.body.data.validationErrors).toEqual(expect.arrayContaining([
            expect.objectContaining({ rowNo: 1, field: 'orderNo', code: 'ORDER_NO_REQUIRED' }),
            expect.objectContaining({ rowNo: 2, field: 'expressNo', code: 'EXPRESS_NO_REQUIRED' })
        ]));
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(0);
    });
    it('keeps a safely identifiable row with no express number as a non-blocking problem row and imports the blank value', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const row = {
            ...baseRow,
            rowNo: 1261,
            systemOrderNo: 'SYSTEM-MISSING-EXPRESS-1261',
            sourceSubOrderNo: 'SUB-MISSING-EXPRESS-1261',
            expressNo: ''
        };
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳缺快递单号.xlsx', rows: [row] })
            .expect(201);

        expect(preview.body.data).toMatchObject({
            confirmable: true,
            validationErrors: [expect.objectContaining({
                rowNo: 1261,
                field: 'expressNo',
                code: 'EXPRESS_NO_REQUIRED',
                nonBlocking: true
            })]
        });
        const confirmed = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(confirmed.body.data).toMatchObject({
            status: 'confirmed',
            insertedRows: 1
        });
        expect(await app.locals.stagingDatabase.database.prepare('SELECT express_no AS "expressNo" FROM warehouse_outbound_lines WHERE batch_id = ?').get(preview.body.data.batchId)).toEqual({ expressNo: '' });
    });
    it('rejects replacing existing outbound rows from a locked month even when the incoming row date is open', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const firstRows = [{ ...baseRow, rowNo: 1, orderNo: 'ORDER-LOCKED-OLD', expressNo: 'EXP-LOCKED-OLD', quantity: 2, shippedAt: '2026-06-03' }];
        const firstPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: firstRows })
            .expect(201);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: firstPreview.body.data.batchId })
            .expect(200);
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run('MC-LOCK-REPLACE-2026-06', '2026-06', 1, '已锁定', json({}), json({ settlementMonth: '2026-06', locked: true }));
        const refreshRows = [{ ...baseRow, rowNo: 1, orderNo: 'ORDER-LOCKED-OLD', expressNo: 'EXP-LOCKED-OLD', quantity: 9, shippedAt: '2026-07-03' }];
        const refreshPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '7.01-31润佳山药米饮.xlsx', rows: refreshRows })
            .expect(201);
        expect(refreshPreview.body.data.overwriteImpact).toMatchObject({
            totalRows: 1,
            totalQuantity: 2,
            scopes: [expect.objectContaining({ outboundDate: '2026-06-03', rowCount: 1, quantity: 2 })]
        });
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: refreshPreview.body.data.batchId })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        });
        expect(await app.locals.stagingDatabase.database
            .prepare("SELECT quantity, status FROM warehouse_outbound_lines WHERE order_no = 'ORDER-LOCKED-OLD' AND express_no = 'EXP-LOCKED-OLD'")
            .all()).toEqual([{ quantity: 2, status: 'active' }]);
    });
    it('requires pending-goods confirmation but does not block solely on an unmatched shop', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const parsed = parseOutboundWorkbookFile(runjiaFixture);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: quantityOnlyRows(parsed.rows) })
            .expect(201);
        expect(preview.body.data.unmatchedSkuCodes).toEqual(['SKU-MISSING']);
        expect(preview.body.data.autoCreatableSkuCodes).toEqual(['SKU-MISSING']);
        expect(preview.body.data.blockedSkuCodes).toEqual([]);
        expect(preview.body.data.unmatchedShops).toEqual(['未建档店铺']);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(422)
            .expect((response) => {
                expect(response.body.error.code).toBe('OUTBOUND_IMPORT_PENDING_GOODS_CONFIRMATION_REQUIRED');
            });
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(0);
    });
    it('requires an explicit per-code confirmation before creating a pending good for an unknown outbound SKU', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const rows = [{ ...baseRow, skuCode: 'SKU-NEW-INLINE', productName: '新增货品编号测试品' }];
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(true);
        expect(preview.body.data.unmatchedSkuCodes).toEqual(['SKU-NEW-INLINE']);
        expect(preview.body.data.autoCreatableSkuCodes).toEqual(['SKU-NEW-INLINE']);
        expect(preview.body.data.blockedSkuCodes).toEqual([]);
        expect(preview.body.data.unmatchedSkuMappings).toEqual([{ skuCode: 'SKU-NEW-INLINE', productName: '新增货品编号测试品' }]);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(422)
            .expect((response) => {
                expect(response.body.error.code).toBe('OUTBOUND_IMPORT_PENDING_GOODS_CONFIRMATION_REQUIRED');
            });
        expect((await app.locals.stagingDatabase.database
            .prepare('SELECT COUNT(*) AS count FROM sales_units_optional WHERE sales_unit_code = ?')
            .get('SKU-NEW-INLINE') as { count: number }).count).toBe(0);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId, confirmedPendingGoodsCodes: ['SKU-NEW-INLINE'] })
            .expect(200);
        const pendingGood = await app.locals.stagingDatabase.database
            .prepare(`SELECT id, sales_unit_code, status, data_json
         FROM sales_units_optional
         WHERE sales_unit_code = ?`)
            .get('SKU-NEW-INLINE') as { id: string; sales_unit_code: string; status: string; data_json: Record<string, unknown> } | undefined;
        expect(pendingGood).toMatchObject({ sales_unit_code: 'SKU-NEW-INLINE', status: '停用' });
        expect(jsonRecord(pendingGood?.data_json ?? '')).toMatchObject({
            name: '新增货品编号测试品',
            components: [],
            owner: 'U-ECM-01 / 陈君权',
            codeReviewStatus: 'pending',
            codeReviewLabel: '待校正货品编号与组成产品',
            createdFrom: 'outbound_import'
        });
        expect(await app.locals.stagingDatabase.database
            .prepare('SELECT shipping_code, warehouse_id, sales_unit_id FROM sales_unit_warehouse_codes WHERE sales_unit_id = ?')
            .get(pendingGood?.id)).toEqual({
            shipping_code: 'SKU-NEW-INLINE',
            warehouse_id: 'WH-RUNJIA',
            sales_unit_id: pendingGood?.id
        });
        expect((await app.locals.stagingDatabase.database
            .prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE sales_unit_id = ?')
            .get(pendingGood?.id) as { count: number }).count).toBe(1);
        expect(await app.locals.stagingDatabase.database
            .prepare(`SELECT task_type, source_goods_id, source_batch_id, status, assignee_role
                FROM master_data_correction_tasks
                WHERE source_goods_id = ?`)
            .get(pendingGood?.id)).toEqual({
            task_type: 'goods_correction',
            source_goods_id: pendingGood?.id,
            source_batch_id: preview.body.data.batchId,
            status: 'pending',
            assignee_role: 'ecommerce_manager'
        });
        const auditRow = await app.locals.stagingDatabase.database
            .prepare("SELECT data_json FROM audit_logs WHERE action = '确认创建待校正货品' ORDER BY at DESC LIMIT 1")
            .get() as { data_json: Record<string, unknown> } | undefined;
        expect(jsonRecord(auditRow?.data_json ?? '')).toMatchObject({ goodsCodes: ['SKU-NEW-INLINE'] });
        expect(jsonRecord(auditRow?.data_json ?? '')).not.toHaveProperty('goodsIds');

        const replacementPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '6.01-30润佳山药米饮-replacement.xlsx',
                settlementMonth: '2026-06',
                writeMode: 'replace_month',
                rows: [{ ...baseRow, orderNo: 'ORDER-MONTH-REPLACEMENT', expressNo: 'EXP-MONTH-REPLACEMENT' }]
            })
            .expect(201);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: replacementPreview.body.data.batchId, confirmMonthlyOverwrite: true })
            .expect(200);

        expect(await app.locals.stagingDatabase.database
            .prepare('SELECT sales_unit_code, status FROM sales_units_optional WHERE id = ?')
            .get(pendingGood?.id)).toEqual({ sales_unit_code: 'SKU-NEW-INLINE', status: '停用' });
        expect(await app.locals.stagingDatabase.database
            .prepare('SELECT shipping_code, warehouse_id, sales_unit_id FROM sales_unit_warehouse_codes WHERE sales_unit_id = ?')
            .get(pendingGood?.id)).toEqual({
            shipping_code: 'SKU-NEW-INLINE',
            warehouse_id: 'WH-RUNJIA',
            sales_unit_id: pendingGood?.id
        });
        expect(await app.locals.stagingDatabase.database
            .prepare('SELECT status FROM warehouse_outbound_lines WHERE batch_id = ?')
            .get(preview.body.data.batchId)).toBeUndefined();
        expect(await app.locals.stagingDatabase.database
            .prepare('SELECT status FROM warehouse_outbound_import_batches WHERE id = ?')
            .get(preview.body.data.batchId)).toEqual({ status: 'replaced' });
    });
    it('rejects invalid calendar dates from Chinese and numeric date formats before writing lines', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const rows = [
            { ...baseRow, rowNo: 1, shippedAt: '2026年13月40日' },
            { ...baseRow, rowNo: 2, systemOrderNo: 'SYSTEM-INVALID-DATE-2', sourceSubOrderNo: 'SUB-INVALID-DATE-2', orderNo: 'A-ORDER-INVALID-DATE-2', shippedAt: '2026-02-30' }
        ];
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(false);
        expect(preview.body.data.period).toEqual({ start: null, end: null });
        expect(preview.body.data.validationErrors).toEqual([
            expect.objectContaining({ rowNo: 1, field: 'shippedAt', code: 'SHIPPED_AT_INVALID' }),
            expect.objectContaining({ rowNo: 2, field: 'shippedAt', code: 'SHIPPED_AT_INVALID' })
        ]);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(422);
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(0);
    });
    it('skips outbound total, empty, and all-NA non-data rows without matching or writing them', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const dir = join(tmpdir(), `rbos-outbound-skip-${randomUUID()}`);
        const file = join(dir, 'skipped-rows.xlsx');
        dirs.push(dir);
        writeWorkbook(file, [
            ['订单编号', '原始子订单号', '原始单号', '仓库', '店铺', '商家编码', '货品编号', '货品名称', '规格名称', '货品数量', '货品成交总价', '收件人', '收货地区', '收货地址', '物流单号', '付款时间', '发货时间'],
            ['SYSTEM-SKIP-1', 'SUB-SKIP-1', 'A-ORDER-1', '安徽滁州润佳仓', '测试旗舰店', 'MERCHANT-1', 'SKU-COMBO', '组合装测试品', '组合规格', 3, 99, '合成收件人', '合成地区', '合成地址', 'EXP-A-1', '2026-06-01 10:00:00', '2026-06-02 09:00:00'],
            ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
            ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
            ['NA', 'NA', ' Na ', '', 'NA', '', 'na', '', '', 'NA', '', '', '', '', '', 'NA', 'NA'],
            ['合计:', 'NA', 'NA', 'NA', 'NA', 'NA', 'NA', 'NA', 'NA', 2097, 40091.59, 'NA', 'NA', 'NA', 'NA', 'NA', 'NA']
        ]);
        const rows = quantityOnlyRows(parseOutboundWorkbookFile(file, '6.01-30润佳山药米饮.xlsx').rows);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data).toMatchObject({
            confirmable: true,
            rowCount: 1,
            skippedRows: {
                total: 4,
                byReason: { empty: 2, na: 1, total: 1 }
            },
            unmatchedSkuCodes: [],
            unmatchedShops: [],
            validationErrors: [],
            matched: { rows: 1, skuCodes: 1, shops: 1 },
            period: { start: '2026-06-02', end: '2026-06-02' },
            overwriteImpact: { totalRows: 0, totalQuantity: 0, scopes: [] }
        });
        const confirmed = await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(confirmed.body.data).toMatchObject({
            status: 'confirmed',
            insertedRows: 1,
            skippedRows: {
                total: 4,
                byReason: { empty: 2, na: 1, total: 1 }
            }
        });
        const lineRows = await app.locals.stagingDatabase.database
            .prepare('SELECT order_no, raw_shop_name, source_sku_code, quantity FROM warehouse_outbound_lines ORDER BY order_no')
            .all();
        expect(lineRows).toEqual([{ order_no: 'A-ORDER-1', raw_shop_name: '测试旗舰店', source_sku_code: 'SKU-COMBO', quantity: 3 }]);
    });
    it('keeps a malformed current-identity row visible instead of skipping it through optional legacy fields', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '6.01-30润佳山药米饮.xlsx',
                rows: [{
                    ...baseRow,
                    rowNo: 1261,
                    systemOrderNo: 'SYSTEM-MALFORMED-1261',
                    sourceSubOrderNo: 'SUB-MALFORMED-1261',
                    skuCode: '',
                    shopName: '',
                    orderNo: '',
                    sourceValues: { 订单编号: '', 原始子订单号: '', 货品编号: '' }
                }]
            })
            .expect(201);
        expect(preview.body.data).toMatchObject({
            confirmable: false,
            rowCount: 1,
            skippedRows: { total: 0 },
            validationErrors: expect.arrayContaining([expect.objectContaining({ rowNo: 1261, code: 'SKU_REQUIRED' })])
        });
    });
    it('does not skip real outbound rows with identifiers when their shipped date is invalid', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0];
        const rows = [{ ...baseRow, rowNo: 12, shippedAt: 'not-a-date' }];
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(false);
        expect(preview.body.data.rowCount).toBe(1);
        expect(preview.body.data.skippedRows).toEqual({ total: 0, byReason: { empty: 0, na: 0, total: 0 } });
        expect(preview.body.data.validationErrors).toEqual([
            expect.objectContaining({ rowNo: 12, field: 'shippedAt', code: 'SHIPPED_AT_INVALID' })
        ]);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(422);
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(0);
    });
    it('does not resolve active shop aliases when the target shop is archived', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await db.prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`).run('SHOP-ARCHIVED-ALIAS', 'douyin_shop', '抖音', '归档目标店铺', '已归档', json({ id: 'SHOP-ARCHIVED-ALIAS', channel: 'douyin_shop', platform: '抖音', shop: '归档目标店铺', status: '已归档' }));
        await db.prepare(`INSERT INTO platform_shop_aliases (id, shop_id, raw_shop_name, normalized_raw_shop_name, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`).run('ALIAS-ARCHIVED-TARGET', 'SHOP-ARCHIVED-ALIAS', '归档别名店铺', normalizeLookupValue('归档别名店铺'), '启用', json({ id: 'ALIAS-ARCHIVED-TARGET' }));
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shopName: '归档别名店铺' }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(true);
        expect(preview.body.data.unmatchedShops).toEqual(['归档别名店铺']);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        const createdShop = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopCode: 'SHOP-ARCHIVE-ALIAS-LIFECYCLE', shop: '归档生命周期店铺', category: '渠道', shopType: 'dealer', platform: '抖音', channel: 'douyin_shop', status: '启用' })
            .expect(201);
        await request(app)
            .post('/api/platform-shop-aliases')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopId: createdShop.body.data.id, rawShopName: '归档生命周期原始店铺' })
            .expect(201);
        await request(app).delete(`/api/platform-shops/${createdShop.body.data.id}`).set('Authorization', `Bearer ${token}`).expect(200);
        expect(await db.prepare('SELECT shop_id, status FROM platform_shop_aliases WHERE normalized_raw_shop_name = ?').get(normalizeLookupValue('归档生命周期原始店铺'))).toEqual({
            shop_id: 'SHOP-ARCHIVE-ALIAS-LIFECYCLE',
            status: '已归档'
        });
        const lifecycleRows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shopName: '归档生命周期原始店铺' }));
        const lifecyclePreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: lifecycleRows })
            .expect(201);
        expect(lifecyclePreview.body.data.confirmable).toBe(true);
        expect(lifecyclePreview.body.data.unmatchedShops).toEqual(['归档生命周期原始店铺']);
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(1);
    });
    it('fails closed on duplicate active exact shop names until an alias disambiguates the shop', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const insertShop = await db.prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`);
        // Reproduce a pre-integrity-index legacy database without weakening the runtime constraint.
        await app.locals.stagingDatabase.query('DROP INDEX IF EXISTS idx_platform_shops_active_name_unique');
        await insertShop.run('SHOP-DUP-A', 'douyin_shop', '抖音', '重复店铺', '启用', json({ id: 'SHOP-DUP-A', channel: 'douyin_shop', platform: '抖音', shop: '重复店铺', status: '启用' }));
        await insertShop.run('SHOP-DUP-B', 'kuaishou_shop', '快手', '重复店铺', '启用', json({ id: 'SHOP-DUP-B', channel: 'kuaishou_shop', platform: '快手', shop: '重复店铺', status: '启用' }));
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, shopName: '重复店铺' }));
        const ambiguousPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(ambiguousPreview.body.data.confirmable).toBe(true);
        expect(ambiguousPreview.body.data.unmatchedShops).toEqual(['重复店铺']);
        await db.prepare(`INSERT INTO platform_shop_aliases (id, shop_id, raw_shop_name, normalized_raw_shop_name, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`).run('ALIAS-DUP-A', 'SHOP-DUP-A', '重复店铺', normalizeLookupValue('重复店铺'), '启用', json({ id: 'ALIAS-DUP-A' }));
        const resolvedPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(resolvedPreview.body.data.confirmable).toBe(true);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: resolvedPreview.body.data.batchId })
            .expect(200);
        expect(await db.prepare('SELECT DISTINCT shop_id FROM warehouse_outbound_lines').all()).toEqual([{ shop_id: 'SHOP-DUP-A' }]);
    });
    it('does not match a SKU mapped only to another warehouse', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, skuCode: 'SKU-COMBO-B' }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(false);
        expect(preview.body.data.unmatchedSkuCodes).toEqual(['SKU-COMBO-B']);
        expect(preview.body.data.autoCreatableSkuCodes).toEqual([]);
        expect(preview.body.data.blockedSkuCodes).toEqual(['SKU-COMBO-B']);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(422)
            .expect((response) => {
            expect(response.body.error.code).toBe('OUTBOUND_IMPORT_UNMATCHED');
        });
    });
    it('matches a SKU explicitly bound to an active optional sales unit and groups its product quantity as unmaintained', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await db.prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
       VALUES (?, ?, ?, ?, ?)`).run('SU-OPTIONAL-ONLY', null, 'SU-OPTIONAL-ONLY', '启用', json({ id: 'SU-OPTIONAL-ONLY', salesUnitId: 'SU-OPTIONAL-ONLY', salesUnitCode: 'SU-OPTIONAL-ONLY', name: '待完善出库单元', status: '启用' }));
        await db.prepare(`INSERT INTO sales_unit_warehouse_codes (id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`).run('CODE-OPTIONAL-ONLY', 'SKU-OPTIONAL-ONLY', '待完善销售单元', 'WH-RUNJIA', 'SU-OPTIONAL-ONLY', '启用', json({ shippingCode: 'SKU-OPTIONAL-ONLY' }));
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, skuCode: 'SKU-OPTIONAL-ONLY' }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(true);
        expect(preview.body.data.unmatchedSkuCodes).toEqual([]);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(200);
        expect(await db.prepare('SELECT DISTINCT sales_unit_id FROM warehouse_outbound_lines').all()).toEqual([{ sales_unit_id: 'SU-OPTIONAL-ONLY' }]);
        const skuRows = await request(app).get('/api/outbound-dashboard/sku').set('Authorization', `Bearer ${token}`).expect(200);
        expect(skuRows.body.data).toEqual([
            expect.objectContaining({ salesUnitId: 'SU-OPTIONAL-ONLY', salesUnitCode: 'SU-OPTIONAL-ONLY', salesUnitName: '待完善出库单元', quantity: 3 })
        ]);
        const shopSkuRows = await request(app).get('/api/outbound-dashboard/shop-sku').set('Authorization', `Bearer ${token}`).expect(200);
        expect(shopSkuRows.body.data).toEqual([
            expect.objectContaining({ shopId: 'SHOP-TEST', salesUnitId: 'SU-OPTIONAL-ONLY', salesUnitName: '待完善出库单元', quantity: 3 })
        ]);
        const productRows = await request(app).get('/api/outbound-dashboard/product').set('Authorization', `Bearer ${token}`).expect(200);
        expect(productRows.body.data).toEqual([
            expect.objectContaining({ productId: '__unmaintained__', productCode: '', productName: '未维护', quantity: 3 })
        ]);
        const shopProductRows = await request(app).get('/api/outbound-dashboard/shop-product').set('Authorization', `Bearer ${token}`).expect(200);
        expect(shopProductRows.body.data).toEqual([
            expect.objectContaining({ shopId: 'SHOP-TEST', productId: '__unmaintained__', productCode: '', productName: '未维护', quantity: 3 })
        ]);
    });
    it('matches active optional goods by shared code and fails closed for archived goods or mappings', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        await db.prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
       VALUES (?, ?, ?, ?, ?)`).run('SU-OPTIONAL-FAIL-CLOSED', null, 'SU-OPTIONAL-FAIL-CLOSED', '启用', json({ id: 'SU-OPTIONAL-FAIL-CLOSED', salesUnitId: 'SU-OPTIONAL-FAIL-CLOSED', salesUnitCode: 'SU-OPTIONAL-FAIL-CLOSED', name: '未绑定备选单元', status: '启用' }));
        await db.prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
       VALUES (?, ?, ?, ?, ?)`).run('SU-OPTIONAL-ARCHIVED', null, 'SU-OPTIONAL-ARCHIVED', '已归档', json({ id: 'SU-OPTIONAL-ARCHIVED', salesUnitId: 'SU-OPTIONAL-ARCHIVED', salesUnitCode: 'SU-OPTIONAL-ARCHIVED', name: '归档备选单元', status: '已归档' }));
        const insertCode = await db.prepare(`INSERT INTO sales_unit_warehouse_codes (id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`);
        await insertCode.run('CODE-OPTIONAL-ARCHIVED-UNIT', 'SKU-OPTIONAL-ARCHIVED-UNIT', '归档备选单元', 'WH-RUNJIA', 'SU-OPTIONAL-ARCHIVED', '启用', json({ shippingCode: 'SKU-OPTIONAL-ARCHIVED-UNIT' }));
        await insertCode.run('CODE-OPTIONAL-ARCHIVED-MAPPING', 'SKU-OPTIONAL-ARCHIVED-MAPPING', '未绑定备选单元', 'WH-RUNJIA', 'SU-OPTIONAL-FAIL-CLOSED', '已归档', json({ shippingCode: 'SKU-OPTIONAL-ARCHIVED-MAPPING' }));
        const activeOptionalRows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({
            ...row,
            skuCode: 'SU-OPTIONAL-FAIL-CLOSED'
        }));
        const activeOptionalPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: activeOptionalRows })
            .expect(201);
        expect(activeOptionalPreview.body.data.confirmable).toBe(true);
        expect(activeOptionalPreview.body.data.unmatchedSkuCodes).toEqual([]);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: activeOptionalPreview.body.data.batchId })
            .expect(200);
        for (const skuCode of ['SKU-OPTIONAL-ARCHIVED-UNIT', 'SKU-OPTIONAL-ARCHIVED-MAPPING']) {
            const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({ ...row, skuCode }));
            const preview = await request(app)
                .post('/api/outbound-import/preview')
                .set('Authorization', `Bearer ${token}`)
                .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
                .expect(201);
            expect(preview.body.data.confirmable).toBe(false);
            expect(preview.body.data.unmatchedSkuCodes).toEqual([skuCode]);
            await request(app)
                .post('/api/outbound-import/confirm')
                .set('Authorization', `Bearer ${token}`)
                .send({ batchId: preview.body.data.batchId })
                .expect(422)
                .expect((response) => {
                expect(response.body.error.code).toBe('OUTBOUND_IMPORT_UNMATCHED');
            });
        }
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(1);
    });
    it('matches outbound preview after warehouse-code confirm creates an optional sales unit', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({
            ...row,
            skuCode: 'SKU-NEW-OPTIONAL',
            productName: '出库新建备选商品'
        }));
        const beforeCreate = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(beforeCreate.body.data.confirmable).toBe(true);
        expect(beforeCreate.body.data.unmatchedSkuCodes).toEqual(['SKU-NEW-OPTIONAL']);
        await request(app)
            .post('/api/sales-units/warehouse-codes/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({
            rows: [
                {
                    rowNo: 1,
                    action: 'create',
                    productName: '出库新建备选商品',
                    shippingCode: 'SKU-NEW-OPTIONAL',
                    warehouseName: '安徽滁州润佳仓'
                }
            ]
        })
            .expect(200)
            .expect((response) => {
            expect(response.body.data).toEqual({ created: 1, updated: 0, skipped: 0 });
        });
        const createdUnit = await db
            .prepare("SELECT id, product_id, sales_unit_code, data_json FROM sales_units_optional WHERE data_json ->> 'name' = ?")
            .get('出库新建备选商品') as {
            id: string;
            product_id: string | null;
            sales_unit_code: string;
            data_json: string;
        } | undefined;
        expect(createdUnit).toBeDefined();
        expect(createdUnit).toMatchObject({ product_id: '', sales_unit_code: 'SKU-NEW-OPTIONAL' });
        expect((await db.prepare('SELECT COUNT(*) AS count FROM sales_unit_components WHERE sales_unit_id = ?').get(createdUnit?.id) as {
            count: number;
        }).count).toBe(0);
        expect((await db.prepare("SELECT COUNT(*) AS count FROM sales_units WHERE data_json ->> 'name' = ?").get('出库新建备选商品') as {
            count: number;
        }).count).toBe(0);
        expect((await db.prepare("SELECT conname FROM pg_constraint WHERE contype = 'f' AND convalidated = false").all() as unknown[]).length).toBe(0);
        const afterCreate = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        expect(afterCreate.body.data.confirmable).toBe(true);
        expect(afterCreate.body.data.unmatchedSkuCodes).toEqual([]);
        expect(afterCreate.body.data.matched.skuCodes).toBe(1);
    });
    it('serializes outbound pending-goods creation with case-variant warehouse-code imports for the same code', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows).map((row) => ({
            ...row,
            skuCode: 'SKU-CONCURRENT-CODE',
            productName: '并发仓编货品'
        }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        const [outboundConfirm, warehouseCodeConfirm] = await Promise.all([
            request(app)
                .post('/api/outbound-import/confirm')
                .set('Authorization', `Bearer ${token}`)
                .send({ batchId: preview.body.data.batchId, confirmedPendingGoodsCodes: ['SKU-CONCURRENT-CODE'] }),
            request(app)
                .post('/api/sales-units/warehouse-codes/confirm')
                .set('Authorization', `Bearer ${token}`)
                .send({
                rows: [{
                    rowNo: 1,
                    action: 'create',
                    productName: '并发仓编货品',
                    shippingCode: 'sku-concurrent-code',
                    warehouseName: '安徽滁州润佳仓'
                }]
            })
        ]);
        expect(outboundConfirm.status).toBe(200);
        expect([200, 400]).toContain(warehouseCodeConfirm.status);
        if (warehouseCodeConfirm.status === 400) {
            expect(warehouseCodeConfirm.body.error.code).toBe('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
        }
        expect((await db.prepare(
            "SELECT COUNT(*) AS count FROM sales_unit_warehouse_codes WHERE upper(shipping_code) = 'SKU-CONCURRENT-CODE'"
        ).get() as { count: number }).count).toBe(1);
        expect((await db.prepare(
            "SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE source_sku_code = 'SKU-CONCURRENT-CODE' AND status = 'active'"
        ).get() as { count: number }).count).toBe(1);
    });
    it('rolls up combo sales units into product quantities', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows);
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows })
            .expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId }).expect(200);
        const database = app.locals.stagingDatabase as StagingDatabase;
        const originalPrepare = database.database.prepare;
        let fallbackQueries = 0;
        database.database.prepare = ((sql: string) => {
            if (sql.includes('SELECT data_json FROM platform_shops WHERE id = ?') ||
                sql.includes('SELECT data_json FROM products WHERE product_id = ?') ||
                (sql.includes('SELECT data_json') && sql.includes('FROM sales_units_optional'))) {
                fallbackQueries += 1;
            }
            return originalPrepare.call(database.database, sql);
        }) as typeof database.database.prepare;
        try {
            await listOutboundDashboardProduct(database, {});
            await listOutboundDashboardShopProduct(database, {});
            await listOutboundDashboardSku(database, {});
            await listOutboundDashboardShopSku(database, {});
        }
        finally {
            database.database.prepare = originalPrepare;
        }
        expect(fallbackQueries).toBe(0);
        const productRows = await request(app).get('/api/outbound-dashboard/product').set('Authorization', `Bearer ${token}`).expect(200);
        expect(productRows.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ productId: 'PROD-A', productName: '组合成分A', quantity: 6, warehouses: [{ id: 'WH-RUNJIA', name: '安徽滁州润佳仓' }] }),
            expect.objectContaining({ productId: 'PROD-B', productName: '组合成分B', quantity: 3, warehouses: [{ id: 'WH-RUNJIA', name: '安徽滁州润佳仓' }] })
        ]));
        const skuRows = await request(app).get('/api/outbound-dashboard/sku').set('Authorization', `Bearer ${token}`).expect(200);
        expect(skuRows.body.data).toEqual([
            expect.objectContaining({ salesUnitId: 'SU-COMBO', salesUnitCode: 'SU-COMBO', salesUnitName: '组合装测试品', quantity: 3, warehouses: [{ id: 'WH-RUNJIA', name: '安徽滁州润佳仓' }] })
        ]);
        const shopSkuRows = await request(app).get('/api/outbound-dashboard/shop-sku').set('Authorization', `Bearer ${token}`).expect(200);
        expect(shopSkuRows.body.data).toEqual([
            expect.objectContaining({
                shopId: 'SHOP-TEST',
                shop: '测试旗舰店',
                salesUnitId: 'SU-COMBO',
                salesUnitName: '组合装测试品',
                quantity: 3,
                warehouses: [{ id: 'WH-RUNJIA', name: '安徽滁州润佳仓' }]
            })
        ]);
        const shopProductRows = await request(app).get('/api/outbound-dashboard/shop-product').set('Authorization', `Bearer ${token}`).expect(200);
        expect(shopProductRows.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ shopId: 'SHOP-TEST', shop: '测试旗舰店', productId: 'PROD-A', productName: '组合成分A', quantity: 6 }),
            expect.objectContaining({ shopId: 'SHOP-TEST', shop: '测试旗舰店', productId: 'PROD-B', productName: '组合成分B', quantity: 3 })
        ]));
        const summary = await request(app).get('/api/outbound-dashboard/summary').set('Authorization', `Bearer ${token}`).expect(200);
        expect(summary.body.data).toEqual(expect.objectContaining({
            totalQuantity: 3,
            goodsCount: 1,
            shopsCount: 1,
            warehousesCount: 1,
            latestOutboundDate: '2026-06-02'
        }));
        expect(summary.body.data.latestConfirmedAt).toEqual(expect.any(String));
        expect(summary.body.data.latestConfirmedBy).toBe('王钧宇');
        const warehouses = await request(app).get('/api/outbound-dashboard/warehouse').set('Authorization', `Bearer ${token}`).expect(200);
        expect(warehouses.body.data).toEqual([
            expect.objectContaining({ warehouseId: 'WH-RUNJIA', warehouseName: '安徽滁州润佳仓', quantity: 3 })
        ]);
        const filteredSkuRows = await request(app).get('/api/outbound-dashboard/sku?salesUnitId=SU-COMBO').set('Authorization', `Bearer ${token}`).expect(200);
        expect(filteredSkuRows.body.data).toEqual([
            expect.objectContaining({ salesUnitId: 'SU-COMBO', quantity: 3 })
        ]);
        const filteredProductRows = await request(app).get('/api/outbound-dashboard/product?productId=PROD-A').set('Authorization', `Bearer ${token}`).expect(200);
        expect(filteredProductRows.body.data).toEqual([expect.objectContaining({ productId: 'PROD-A', quantity: 6 })]);
        expect(filteredProductRows.body.data).not.toEqual(expect.arrayContaining([expect.objectContaining({ productId: 'PROD-B' })]));
        const filteredShopProductRows = await request(app).get('/api/outbound-dashboard/shop-product?productId=PROD-A&shopId=SHOP-TEST').set('Authorization', `Bearer ${token}`).expect(200);
        expect(filteredShopProductRows.body.data).toEqual([
            expect.objectContaining({ shopId: 'SHOP-TEST', productId: 'PROD-A', quantity: 6 })
        ]);
        await app.locals.stagingDatabase.database.prepare("UPDATE warehouse_outbound_lines SET shop_id = NULL WHERE status = 'active'").run();
        const unlinkedShopProducts = await request(app).get('/api/outbound-dashboard/shop-product?productId=PROD-A&shopId=__unlinked__').set('Authorization', `Bearer ${token}`).expect(200);
        expect(unlinkedShopProducts.body.data).toEqual([
            expect.objectContaining({ shopId: null, productId: 'PROD-A', quantity: 6 })
        ]);
        const formerShopProducts = await request(app).get('/api/outbound-dashboard/shop-product?productId=PROD-A&shopId=SHOP-TEST').set('Authorization', `Bearer ${token}`).expect(200);
        expect(formerShopProducts.body.data).toEqual([]);
        await database.database.prepare("DELETE FROM sales_unit_components WHERE sales_unit_id = 'SU-COMBO'").run();
        await database.database.prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json)
          SELECT id, NULL, sales_unit_code, status, data_json FROM sales_units WHERE id = 'SU-COMBO'`).run();
        await database.database.prepare("DELETE FROM sales_units WHERE id = 'SU-COMBO'").run();
        const unmaintainedProducts = await request(app).get('/api/outbound-dashboard/product').set('Authorization', `Bearer ${token}`).expect(200);
        expect(unmaintainedProducts.body.data).toEqual([
            expect.objectContaining({ productId: '__unmaintained__', productCode: '', productName: '未维护', quantity: 3 })
        ]);
        const unmaintainedProductTrend = await request(app).get('/api/outbound-dashboard/product?granularity=day').set('Authorization', `Bearer ${token}`).expect(200);
        expect(unmaintainedProductTrend.body.data).toEqual([
            expect.objectContaining({ productId: '__unmaintained__', productCode: '', productName: '未维护', quantity: 3 })
        ]);
        const unmaintainedShopProducts = await request(app).get('/api/outbound-dashboard/shop-product?productId=__unmaintained__&shopId=__unlinked__').set('Authorization', `Bearer ${token}`).expect(200);
        expect(unmaintainedShopProducts.body.data).toEqual([
            expect.objectContaining({ shopId: null, productId: '__unmaintained__', productCode: '', productName: '未维护', quantity: 3 })
        ]);
    });
    it('reads the latest confirming actor once per matching batch instead of once per outbound line', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const database = app.locals.stagingDatabase as StagingDatabase;
        const older = await confirmMatchedOutbound(app, token);
        const newerPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '6.01-6.30郴州豆奶.xlsx',
                rows: quantityOnlyRows(parseOutboundWorkbookFile(jingfaFixture).rows)
                    .filter((row) => row.skuCode === 'SKU-COMBO' && row.shopName === '测试旗舰店')
                    .map((row) => ({ ...row, skuCode: 'SKU-COMBO-B' }))
            })
            .expect(201);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: newerPreview.body.data.batchId })
            .expect(200);
        const setConfirmation = async (batchId: string, postedAt: string, postedBy: string) => {
            const row = await database.database.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(batchId) as { data_json: unknown };
            const data = jsonRecord(row.data_json);
            data.summary = { ...jsonRecord<Record<string, unknown>>(data.summary), postedBy };
            await database.database.prepare('UPDATE warehouse_outbound_import_batches SET posted_at = ?, data_json = ? WHERE id = ?').run(postedAt, json(data), batchId);
        };
        await setConfirmation(older.preview.body.data.batchId, '2026-06-02T10:00:00.000Z', '较早确认人');
        await setConfirmation(newerPreview.body.data.batchId, '2026-06-04T10:00:00.000Z', '较晚确认人');

        await expect(getOutboundDashboardSummary(database, {})).resolves.toEqual(expect.objectContaining({ latestConfirmedBy: '较晚确认人' }));
        await expect(getOutboundDashboardSummary(database, { warehouseId: 'WH-RUNJIA' })).resolves.toEqual(expect.objectContaining({ latestConfirmedBy: '较早确认人' }));

        const originalPrepare = database.database.prepare;
        let summarySql = '';
        database.database.prepare = ((sql: string) => {
            if (sql.includes('AS latest_confirmed_by')) summarySql = sql;
            return originalPrepare.call(database.database, sql);
        }) as typeof database.database.prepare;
        try {
            await getOutboundDashboardSummary(database, {});
        }
        finally {
            database.database.prepare = originalPrepare;
        }
        expect(summarySql).toContain('WITH filtered_lines AS MATERIALIZED');
        expect(summarySql).toContain('SELECT DISTINCT batch_id FROM filtered_lines');
        expect(summarySql).not.toContain('array_agg');
    });
    it('groups outbound quantities by server-owned day, Monday week, ISO week-pair biweek, and product periods without changing total results', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows: StandardOutboundImportRow[] = [
            { rowNo: 1, systemOrderNo: 'SYSTEM-PERIOD-1', sourceSubOrderNo: 'SUB-PERIOD-1', shopName: '测试旗舰店', skuCode: 'SKU-COMBO', productName: '组合装测试品', quantity: 2, orderNo: 'PERIOD-1', expressNo: 'PERIOD-EXP-1', shippedAt: '2025-12-29' },
            { rowNo: 2, systemOrderNo: 'SYSTEM-PERIOD-2', sourceSubOrderNo: 'SUB-PERIOD-2', shopName: '测试旗舰店', skuCode: 'SKU-COMBO', productName: '组合装测试品', quantity: 3, orderNo: 'PERIOD-2', expressNo: 'PERIOD-EXP-2', shippedAt: '2026-01-04' },
            { rowNo: 3, systemOrderNo: 'SYSTEM-PERIOD-3', sourceSubOrderNo: 'SUB-PERIOD-3', shopName: '测试旗舰店', skuCode: 'SKU-COMBO', productName: '组合装测试品', quantity: 4, orderNo: 'PERIOD-3', expressNo: 'PERIOD-EXP-3', shippedAt: '2026-01-05' }
        ];
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ sourceFilename: '12.29-1.05润佳出库.xlsx', rows })
            .expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId }).expect(200);

        const total = await request(app).get('/api/outbound-dashboard/sku').set('Authorization', `Bearer ${token}`).expect(200);
        expect(total.body.data).toEqual([expect.objectContaining({ salesUnitCode: 'SU-COMBO', quantity: 9 })]);
        expect(total.body.data[0]).not.toHaveProperty('periodStart');

        const day = await request(app).get('/api/outbound-dashboard/sku?granularity=day').set('Authorization', `Bearer ${token}`).expect(200);
        expect(day.body.data).toEqual([
            expect.objectContaining({ periodStart: '2025-12-29', periodEnd: '2025-12-29', quantity: 2 }),
            expect.objectContaining({ periodStart: '2026-01-04', periodEnd: '2026-01-04', quantity: 3 }),
            expect.objectContaining({ periodStart: '2026-01-05', periodEnd: '2026-01-05', quantity: 4 })
        ]);

        const week = await request(app).get('/api/outbound-dashboard/shop-sku?granularity=week').set('Authorization', `Bearer ${token}`).expect(200);
        expect(week.body.data).toEqual([
            expect.objectContaining({ periodStart: '2025-12-29', periodEnd: '2026-01-04', quantity: 5 }),
            expect.objectContaining({ periodStart: '2026-01-05', periodEnd: '2026-01-11', quantity: 4 })
        ]);
        const clippedWeek = await request(app)
            .get('/api/outbound-dashboard/shop-sku?granularity=week&dateFrom=2025-12-30&dateTo=2026-01-04')
            .set('Authorization', `Bearer ${token}`).expect(200);
        expect(clippedWeek.body.data).toEqual([
            expect.objectContaining({ periodStart: '2025-12-30', periodEnd: '2026-01-04', quantity: 3 })
        ]);

        const biweek = await request(app).get('/api/outbound-dashboard/product?granularity=biweek').set('Authorization', `Bearer ${token}`).expect(200);
        expect(biweek.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ productId: 'PROD-A', periodStart: '2025-12-29', periodEnd: '2026-01-11', quantity: 18 }),
            expect.objectContaining({ productId: 'PROD-B', periodStart: '2025-12-29', periodEnd: '2026-01-11', quantity: 9 })
        ]));
        const shopProductWeek = await request(app).get('/api/outbound-dashboard/shop-product?granularity=week').set('Authorization', `Bearer ${token}`).expect(200);
        expect(shopProductWeek.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ shopId: 'SHOP-TEST', productId: 'PROD-A', periodStart: '2025-12-29', periodEnd: '2026-01-04', quantity: 10 }),
            expect.objectContaining({ shopId: 'SHOP-TEST', productId: 'PROD-A', periodStart: '2026-01-05', periodEnd: '2026-01-11', quantity: 8 })
        ]));

        const month = await request(app).get('/api/outbound-dashboard/product?granularity=month').set('Authorization', `Bearer ${token}`).expect(200);
        expect(month.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ productId: 'PROD-A', periodStart: '2025-12-01', periodEnd: '2025-12-31', quantity: 4 }),
            expect.objectContaining({ productId: 'PROD-A', periodStart: '2026-01-01', periodEnd: '2026-01-31', quantity: 14 })
        ]));
        const quarter = await request(app).get('/api/outbound-dashboard/product?granularity=quarter').set('Authorization', `Bearer ${token}`).expect(200);
        expect(quarter.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ productId: 'PROD-A', periodStart: '2025-10-01', periodEnd: '2025-12-31', quantity: 4 }),
            expect.objectContaining({ productId: 'PROD-A', periodStart: '2026-01-01', periodEnd: '2026-03-31', quantity: 14 })
        ]));
        const year = await request(app).get('/api/outbound-dashboard/product?granularity=year').set('Authorization', `Bearer ${token}`).expect(200);
        expect(year.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ productId: 'PROD-A', periodStart: '2025-01-01', periodEnd: '2025-12-31', quantity: 4 }),
            expect.objectContaining({ productId: 'PROD-A', periodStart: '2026-01-01', periodEnd: '2026-12-31', quantity: 14 })
        ]));
        const clippedBiweek = await request(app)
            .get('/api/outbound-dashboard/product?granularity=biweek&dateFrom=2025-12-30&dateTo=2026-01-05')
            .set('Authorization', `Bearer ${token}`).expect(200);
        expect(clippedBiweek.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ productId: 'PROD-A', periodStart: '2025-12-30', periodEnd: '2026-01-05', quantity: 14 })
        ]));
    });
    it('is idempotent for repeated same-warehouse same-day confirmations and audits overwritten lines', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const rows = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows);
        const previews: Array<Record<string, unknown>> = [];
        const confirmations: Array<Record<string, unknown>> = [];
        for (const suffix of ['first', 'second']) {
            const preview = await request(app)
                .post('/api/outbound-import/preview')
                .set('Authorization', `Bearer ${token}`)
                .send({ source_filename: `6.01-30润佳山药米饮-${suffix}.xlsx`, rows })
                .expect(201);
            previews.push(preview.body.data);
            const confirmed = await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId }).expect(200);
            confirmations.push(confirmed.body.data);
        }
        const db = app.locals.stagingDatabase.database;
        expect((await db.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(1);
        expect(await db.prepare('SELECT status, COUNT(*) AS count, SUM(quantity) AS quantity FROM warehouse_outbound_lines GROUP BY status ORDER BY status').all()).toEqual([
            { status: 'active', count: 1, quantity: 3 }
        ]);
        expect((await db.prepare("SELECT SUM(quantity) AS quantity FROM warehouse_outbound_lines WHERE status = 'active'").get() as {
            quantity: number;
        }).quantity).toBe(3);
        expect(confirmations[0]).toMatchObject({ insertedRows: 1, supersededRows: 0 });
        expect(confirmations[1]).toMatchObject({ insertedRows: 0, updatedRows: 0, unchangedRows: 1, supersededRows: 0 });
        expect(previews[0].overwriteImpact).toMatchObject({ totalRows: 0, totalQuantity: 0, scopes: [] });
        expect(previews[1].overwriteImpact).toMatchObject({
            totalRows: 1,
            totalQuantity: 3,
            scopes: [expect.objectContaining({ warehouseId: 'WH-RUNJIA', outboundDate: '2026-06-02', rowCount: 1, quantity: 3 })]
        });
        const firstBatchId = previews[0].batchId;
        const secondBatchId = previews[1].batchId;
        const secondStored = await db.prepare('SELECT data_json FROM warehouse_outbound_import_batches WHERE id = ?').get(secondBatchId) as { data_json: unknown };
        const secondSummary = jsonRecord(jsonRecord(secondStored.data_json).summary);
        expect(secondSummary).not.toHaveProperty('affectedOrders');
        expect(jsonRecord(secondSummary.overwriteImpact).scopes).toEqual([]);
        expect(await db.prepare(`SELECT COUNT(*) AS count
          FROM warehouse_outbound_batch_affected_orders WHERE batch_id = ?`).get(secondBatchId)).toEqual({ count: 1 });
        expect(await db.prepare('SELECT status, batch_id FROM warehouse_outbound_lines').get()).toMatchObject({ status: 'active', batch_id: firstBatchId });
        const skuRows = await request(app).get('/api/outbound-dashboard/sku').set('Authorization', `Bearer ${token}`).expect(200);
        expect(skuRows.body.data).toEqual([expect.objectContaining({ salesUnitId: 'SU-COMBO', quantity: 3 })]);
        const thirdPreview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮-third.xlsx', rows })
            .expect(201);
        expect(thirdPreview.body.data.overwriteImpact).toMatchObject({
            totalRows: 1,
            totalQuantity: 3,
            scopes: [expect.objectContaining({ warehouseId: 'WH-RUNJIA', outboundDate: '2026-06-02', rowCount: 1, quantity: 3 })]
        });
        const auditRow = await db
            .prepare("SELECT operator, data_json FROM audit_logs WHERE action = '确认仓库出库导入' AND target = ?")
            .get(`出库导入 ${secondBatchId}`) as {
            operator: string;
            data_json: string;
        };
        expect(auditRow.operator).toBeTruthy();
        expect(jsonRecord(auditRow.data_json)).toMatchObject({
            batchId: secondBatchId,
            warehouseId: 'WH-RUNJIA',
            overwrittenRows: 0,
            supersededRows: 0,
            overwrittenQuantity: 3,
            insertedRows: 0,
            dateRange: { start: '2026-06-02', end: '2026-06-02' },
            operator: auditRow.operator,
            overwriteScopes: [expect.objectContaining({ warehouseId: 'WH-RUNJIA', outboundDate: '2026-06-02', rowCount: 1, quantity: 3 })]
        });
    });
    it('treats system order, detail suborder, and goods code as the identity even when CK differs', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const sharedIdentity = {
            ...baseRow,
            rowNo: 1,
            systemOrderNo: 'SYSTEM-IDENTITY-1',
            sourceSubOrderNo: 'DETAIL-IDENTITY-1',
            skuCode: 'SKU-COMBO',
            shippedAt: '2026-06-03'
        };
        const preview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '三字段身份重复.xlsx',
                warehouseId: 'WH-RUNJIA',
                templateType: 'runjia_chuzhou',
                rows: [
                    { ...sharedIdentity, sourceDocumentNo: 'CK-ONE' },
                    { ...sharedIdentity, rowNo: 2, sourceDocumentNo: 'CK-TWO' }
                ]
            })
            .expect(201);
        expect(preview.body.data.confirmable).toBe(false);
        expect(preview.body.data.validationErrors).toContainEqual(expect.objectContaining({
            rowNo: 2,
            code: 'SOURCE_LINE_IDENTITY_DUPLICATE'
        }));

        const mixed = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '混合身份.xlsx',
                warehouseId: 'WH-RUNJIA',
                templateType: 'runjia_chuzhou',
                rows: [
                    { ...sharedIdentity, sourceDocumentNo: '' },
                    { ...sharedIdentity, rowNo: 2, systemOrderNo: '', sourceDocumentNo: 'CK-LEGACY', sourceSubOrderNo: 'SUB-LEGACY' }
                ]
            })
            .expect(201);
        expect(mixed.body.data).toMatchObject({
            confirmable: false,
            validationErrors: expect.arrayContaining([expect.objectContaining({ code: 'SYSTEM_ORDER_NO_REQUIRED' })])
        });
    });
    it('updates the same stored line when a later import changes only the CK number', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const identity = { ...baseRow, systemOrderNo: 'SYSTEM-CK-CHANGE', sourceSubOrderNo: 'DETAIL-CK-CHANGE', skuCode: 'SKU-COMBO', shippedAt: '2026-06-03' };
        const firstPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '首次CK.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: [{ ...identity, sourceDocumentNo: 'CK-FIRST', quantity: 2 }] })
            .expect(201);
        await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: firstPreview.body.data.batchId }).expect(200);
        const firstLine = await db.prepare("SELECT id FROM warehouse_outbound_lines WHERE system_order_no = 'SYSTEM-CK-CHANGE'").get() as { id: string };

        const secondPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '后续CK.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: [{ ...identity, sourceDocumentNo: 'CK-LATER', quantity: 5 }] })
            .expect(201);
        const confirmed = await request(app).post('/api/outbound-import/confirm').set('Authorization', `Bearer ${token}`)
            .send({ batchId: secondPreview.body.data.batchId }).expect(200);

        expect(confirmed.body.data).toMatchObject({ insertedRows: 0, updatedRows: 1 });
        expect(await db.prepare("SELECT id, source_document_no, quantity, status FROM warehouse_outbound_lines WHERE system_order_no = 'SYSTEM-CK-CHANGE'").all()).toEqual([
            { id: firstLine.id, source_document_no: 'CK-LATER', quantity: 5, status: 'active' }
        ]);
    });
    it('accepts a multi-month scope and rejects rows outside an exact date scope', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const multiMonth = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '多月范围.xlsx',
                warehouseId: 'WH-RUNJIA',
                templateType: 'runjia_chuzhou',
                dateFrom: '2026-06-01',
                dateTo: '2026-07-31',
                scopeMode: 'month_range',
                writeMode: 'incremental',
                rows: [{ ...baseRow, systemOrderNo: 'SYSTEM-RANGE-1', sourceDocumentNo: '', sourceSubOrderNo: 'DETAIL-RANGE-1', shippedAt: '2026-06-03' }]
            })
            .expect(201);
        expect(multiMonth.body.data).toMatchObject({
            importScope: { mode: 'month_range', start: '2026-06-01', end: '2026-07-31' },
            writeMode: 'incremental',
            confirmable: true
        });
        const confirmed = await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: multiMonth.body.data.batchId })
            .expect(200);
        expect(confirmed.body.data).toMatchObject({ insertedRows: 1 });

        const exact = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '精确日期范围.xlsx',
                warehouseId: 'WH-RUNJIA',
                templateType: 'runjia_chuzhou',
                dateFrom: '2026-06-10',
                dateTo: '2026-06-20',
                scopeMode: 'exact_date',
                writeMode: 'incremental',
                rows: [{ ...baseRow, systemOrderNo: 'SYSTEM-RANGE-2', sourceSubOrderNo: 'DETAIL-RANGE-2', shippedAt: '2026-06-03' }]
            })
            .expect(201);
        expect(exact.body.data.confirmable).toBe(false);
        expect(exact.body.data.validationErrors).toContainEqual(expect.objectContaining({ code: 'OUTBOUND_DATE_OUT_OF_RANGE' }));
    });
    it('fully replaces only the selected exact date range after explicit confirmation', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const originalRows = [
            { ...baseRow, rowNo: 1, systemOrderNo: 'SYSTEM-EXACT-BEFORE', sourceSubOrderNo: 'DETAIL-EXACT-BEFORE', orderNo: 'ORDER-EXACT-BEFORE', shippedAt: '2026-06-09', quantity: 1 },
            { ...baseRow, rowNo: 2, systemOrderNo: 'SYSTEM-EXACT-START', sourceSubOrderNo: 'DETAIL-EXACT-START', orderNo: 'ORDER-EXACT-START', shippedAt: '2026-06-10', quantity: 2 },
            { ...baseRow, rowNo: 3, systemOrderNo: 'SYSTEM-EXACT-MIDDLE', sourceSubOrderNo: 'DETAIL-EXACT-MIDDLE', orderNo: 'ORDER-EXACT-MIDDLE', shippedAt: '2026-06-15', quantity: 3 },
            { ...baseRow, rowNo: 4, systemOrderNo: 'SYSTEM-EXACT-AFTER', sourceSubOrderNo: 'DETAIL-EXACT-AFTER', orderNo: 'ORDER-EXACT-AFTER', shippedAt: '2026-06-21', quantity: 4 }
        ];
        const original = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '精确日期覆盖前.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', writeMode: 'incremental', rows: originalRows });
        expect(original.status, JSON.stringify(original.body)).toBe(201);
        await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: original.body.data.batchId }).expect(200);

        const replacement = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '精确日期全量覆盖.xlsx',
                warehouseId: 'WH-RUNJIA',
                templateType: 'runjia_chuzhou',
                dateFrom: '2026-06-10',
                dateTo: '2026-06-20',
                scopeMode: 'exact_date',
                writeMode: 'replace_scope',
                rows: [{ ...baseRow, rowNo: 1, systemOrderNo: 'SYSTEM-EXACT-NEW', sourceSubOrderNo: 'DETAIL-EXACT-NEW', orderNo: 'ORDER-EXACT-NEW', shippedAt: '2026-06-12', quantity: 9 }]
            })
            .expect(201);
        expect(replacement.body.data).toMatchObject({
            importScope: { mode: 'exact_date', start: '2026-06-10', end: '2026-06-20' },
            writeMode: 'replace_scope',
            overwriteConfirmationRequired: true,
            overwriteImpact: { totalRows: 2, totalQuantity: 5 }
        });
        await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: replacement.body.data.batchId }).expect(422)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_REPLACE_CONFIRMATION_REQUIRED'));
        await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: replacement.body.data.batchId, confirmScopeOverwrite: true }).expect(200);

        expect(await db.prepare(`SELECT outbound_date, order_no, quantity
          FROM warehouse_outbound_lines WHERE status = 'active' ORDER BY outbound_date`).all()).toEqual([
            { outbound_date: '2026-06-09', order_no: 'ORDER-EXACT-BEFORE', quantity: 1 },
            { outbound_date: '2026-06-12', order_no: 'ORDER-EXACT-NEW', quantity: 9 },
            { outbound_date: '2026-06-21', order_no: 'ORDER-EXACT-AFTER', quantity: 4 }
        ]);
    });
    it('protects a reviewed legacy package instead of adopting its line or inserting a new peer', async () => {
        const app = await appForTest();
        // This regression exercises an operations-only assistant, independent from the new full default role.
        await app.locals.stagingDatabase.database.prepare("UPDATE roles SET permissions_json = ((permissions_json::jsonb - 'reconciliation.amount.field.view') || '[\"reconciliation.settings.manage\"]'::jsonb)::text WHERE id = 'sales_assistant'").run();
        const token = await adminToken(app);
        const salesAssistantToken = await activatedTokenFor(app, 'wangjiaojiao', 'LegacyAdoption123!');
        const db = app.locals.stagingDatabase.database;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const legacyRow = { ...baseRow, rowNo: 1, orderNo: 'ORDER-LEGACY-ADOPT', expressNo: 'EXP-LEGACY-ADOPT', shippedAt: '2026-06-03', quantity: 2 };
        const legacyPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳历史出库.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: [legacyRow] })
            .expect(201);
        await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: legacyPreview.body.data.batchId }).expect(200);
        const legacyLine = await db.prepare("SELECT id FROM warehouse_outbound_lines WHERE order_no = 'ORDER-LEGACY-ADOPT'").get() as { id: string };
        await db.prepare(`UPDATE warehouse_outbound_lines
          SET system_order_no = NULL, normalized_system_order_no = NULL, source_sub_order_no = NULL,
              normalized_source_sub_order_no = NULL, source_line_key = NULL
          WHERE id = ?`).run(legacyLine.id);
        const remark = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${salesAssistantToken}`).send({ label: '拦截' }).expect(200);
        await request(app).patch(`/api/outbound-dashboard/lines/${legacyLine.id}/remark`)
            .set('Authorization', `Bearer ${salesAssistantToken}`).send({ optionId: remark.body.data.id }).expect(200);

        const incrementalRow = {
            ...legacyRow,
            sourceDocumentNo: 'CK-LEGACY-ADOPT',
            sourceSubOrderNo: 'SUB-LEGACY-ADOPT',
            shippedAt: '2026-06-04',
            quantity: 5
        };
        const incrementalPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳完整出库.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: [incrementalRow] })
            .expect(201);
        await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: incrementalPreview.body.data.batchId }).expect(409)
            .expect((response) => expect(response.body.error.code).toBe('OUTBOUND_IMPORT_RECONCILIATION_BASIS_CHANGED'));
        expect(await db.prepare("SELECT id, source_document_no, quantity, outbound_date, status FROM warehouse_outbound_lines WHERE order_no = 'ORDER-LEGACY-ADOPT' ORDER BY outbound_date").all()).toEqual([
            { id: legacyLine.id, source_document_no: baseRow.sourceDocumentNo, quantity: 2, outbound_date: '2026-06-03', status: 'active' }
        ]);
        expect(await db.prepare('SELECT option_label_snapshot FROM outbound_line_remarks WHERE line_id = ?').get(legacyLine.id)).toEqual({ option_label_snapshot: '拦截' });
    });
    it('never uses a shared order and express fallback to merge distinct three-field identities', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const db = app.locals.stagingDatabase.database;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const legacyRows = [1, 2].map((rowNo) => ({
            ...baseRow, rowNo, systemOrderNo: `SYSTEM-LEGACY-${rowNo}`, sourceSubOrderNo: `SUB-LEGACY-${rowNo}`, orderNo: 'ORDER-LEGACY-AMBIGUOUS', expressNo: 'EXP-LEGACY-AMBIGUOUS', shippedAt: '2026-06-03'
        }));
        const legacyPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳历史重复出库.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: legacyRows })
            .expect(201);
        await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: legacyPreview.body.data.batchId }).expect(200);
        const incrementalPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳完整出库.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou',
                rows: [{ ...legacyRows[0], systemOrderNo: 'SYSTEM-CURRENT', sourceDocumentNo: 'CK-LEGACY-AMBIGUOUS', sourceSubOrderNo: 'SUB-CURRENT' }]
            }).expect(201);
        const confirmed = await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: incrementalPreview.body.data.batchId }).expect(200);
        expect(confirmed.body.data).toMatchObject({ insertedRows: 1, updatedRows: 0 });
        expect(await db.prepare("SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE order_no = 'ORDER-LEGACY-AMBIGUOUS' AND status = 'active'").get()).toEqual({ count: 3 });
    });
    it('does not adopt a legacy line from another shop with otherwise identical fallback fields', async () => {
        const app = await appForTest();
        // This regression exercises an operations-only assistant, independent from the new full default role.
        await app.locals.stagingDatabase.database.prepare("UPDATE roles SET permissions_json = ((permissions_json::jsonb - 'reconciliation.amount.field.view') || '[\"reconciliation.settings.manage\"]'::jsonb)::text WHERE id = 'sales_assistant'").run();
        const token = await adminToken(app);
        const salesAssistantToken = await activatedTokenFor(app, 'wangjiaojiao', 'CrossShopAdoption123!');
        const db = app.locals.stagingDatabase.database;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const sharedFields = { rowNo: 1, orderNo: 'ORDER-CROSS-SHOP', expressNo: 'EXP-CROSS-SHOP', shippedAt: '2026-06-03', quantity: 2 };
        const legacyPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳其他店铺历史出库.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou',
                rows: [{ ...baseRow, ...sharedFields, shopName: '测试备用店' }]
            }).expect(201);
        await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: legacyPreview.body.data.batchId }).expect(200);
        const legacyLine = await db.prepare("SELECT id FROM warehouse_outbound_lines WHERE order_no = 'ORDER-CROSS-SHOP'").get() as { id: string };
        const remark = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${salesAssistantToken}`).send({ label: '退款' }).expect(200);
        await request(app).patch(`/api/outbound-dashboard/lines/${legacyLine.id}/remark`)
            .set('Authorization', `Bearer ${salesAssistantToken}`).send({ optionId: remark.body.data.id }).expect(200);

        const incrementalPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({
                source_filename: '润佳当前店铺完整出库.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou',
                rows: [{ ...baseRow, ...sharedFields, sourceDocumentNo: 'CK-CROSS-SHOP', sourceSubOrderNo: 'SUB-CROSS-SHOP' }]
            }).expect(201);
        const confirmed = await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: incrementalPreview.body.data.batchId }).expect(200);
        expect(confirmed.body.data).toMatchObject({ insertedRows: 1, updatedRows: 0 });
        expect(await db.prepare("SELECT id, shop_id, source_document_no FROM warehouse_outbound_lines WHERE order_no = 'ORDER-CROSS-SHOP' ORDER BY shop_id").all()).toEqual([
            { id: legacyLine.id, shop_id: 'SHOP-OTHER', source_document_no: baseRow.sourceDocumentNo },
            { id: expect.not.stringMatching(legacyLine.id), shop_id: 'SHOP-TEST', source_document_no: 'CK-CROSS-SHOP' }
        ]);
        expect(await db.prepare('SELECT option_label_snapshot FROM outbound_line_remarks WHERE line_id = ?').get(legacyLine.id)).toEqual({ option_label_snapshot: '退款' });
    });
    it('incrementally updates present three-field identities while preserving absent lines and their remarks', async () => {
        const app = await appForTest();
        // This regression exercises an operations-only assistant, independent from the new full default role.
        await app.locals.stagingDatabase.database.prepare("UPDATE roles SET permissions_json = ((permissions_json::jsonb - 'reconciliation.amount.field.view') || '[\"reconciliation.settings.manage\"]'::jsonb)::text WHERE id = 'sales_assistant'").run();
        const token = await adminToken(app);
        const salesAssistantToken = await activatedTokenFor(app, 'wangjiaojiao', 'IncrementalRemark123!');
        const db = app.locals.stagingDatabase.database;
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const identityRow = (overrides: Partial<StandardOutboundImportRow>) => ({
            ...baseRow,
            shippedAt: '2026-06-03',
            ...overrides
        });
        const firstRows = [
            identityRow({ rowNo: 1, sourceDocumentNo: 'CK-KEEP-LINES', sourceSubOrderNo: 'SUB-UPDATE', orderNo: 'ORDER-UPDATE', expressNo: 'EXP-UPDATE', quantity: 2 }),
            identityRow({ rowNo: 2, sourceDocumentNo: 'CK-KEEP-LINES', sourceSubOrderNo: 'SUB-REMOVE', orderNo: 'ORDER-REMOVE', expressNo: 'EXP-REMOVE', quantity: 3 }),
            identityRow({ rowNo: 3, sourceDocumentNo: 'CK-UNTOUCHED', sourceSubOrderNo: 'SUB-UNTOUCHED', orderNo: 'ORDER-UNTOUCHED', expressNo: 'EXP-UNTOUCHED', quantity: 4 })
        ];
        const firstPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳完整出库.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: firstRows })
            .expect(201);
        const firstConfirmed = await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: firstPreview.body.data.batchId }).expect(200);
        expect(firstConfirmed.body.data).toMatchObject({ insertedRows: 3, updatedRows: 0, unchangedRows: 0, supersededRows: 0, removedRows: 0 });

        const updateLine = await db.prepare("SELECT id FROM warehouse_outbound_lines WHERE source_document_no = 'CK-KEEP-LINES' AND data_json->>'sourceSubOrderNo' = 'SUB-UPDATE'").get() as { id: string };
        const removedLine = await db.prepare("SELECT id FROM warehouse_outbound_lines WHERE source_document_no = 'CK-KEEP-LINES' AND data_json->>'sourceSubOrderNo' = 'SUB-REMOVE'").get() as { id: string };
        await db.prepare('UPDATE warehouse_outbound_lines SET source_line_key = ? WHERE id = ?')
            .run(`sub-update\u001f${baseRow.skuCode.toLocaleLowerCase()}`, updateLine.id);
        const remark = await request(app).post('/api/outbound-dashboard/remark-options')
            .set('Authorization', `Bearer ${salesAssistantToken}`).send({ label: '部分退款' }).expect(200);
        await request(app).patch(`/api/outbound-dashboard/lines/${updateLine.id}/remark`)
            .set('Authorization', `Bearer ${salesAssistantToken}`).send({ optionId: remark.body.data.id }).expect(200);
        await request(app).patch(`/api/outbound-dashboard/lines/${removedLine.id}/remark`)
            .set('Authorization', `Bearer ${salesAssistantToken}`).send({ optionId: remark.body.data.id }).expect(200);

        const refreshRows = [
            identityRow({ rowNo: 1, sourceDocumentNo: 'CK-KEEP-LINES', sourceSubOrderNo: 'SUB-UPDATE', orderNo: 'ORDER-UPDATE', expressNo: 'EXP-UPDATE', quantity: 2, productName: 'Updated source description' }),
            identityRow({ rowNo: 2, sourceDocumentNo: 'CK-NEW', sourceSubOrderNo: 'SUB-NEW', orderNo: 'ORDER-NEW', expressNo: 'EXP-NEW', quantity: 5 })
        ];
        const refreshPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳增量出库.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: refreshRows })
            .expect(201);
        expect(refreshPreview.body.data.overwriteImpact).toMatchObject({
            totalRows: 3,
            totalQuantity: 9,
            scopes: expect.arrayContaining([expect.objectContaining({ sourceDocumentNo: 'CK-KEEP-LINES', rowCount: 1 })])
        });
        const refreshed = await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: refreshPreview.body.data.batchId }).expect(200);
        expect(refreshed.body.data).toMatchObject({ insertedRows: 1, updatedRows: 1, unchangedRows: 0, supersededRows: 0, removedRows: 0 });

        expect(await db.prepare('SELECT id, quantity, status FROM warehouse_outbound_lines WHERE id = ?').get(updateLine.id)).toEqual({
            id: updateLine.id, quantity: 2, status: 'active'
        });
        expect(await db.prepare('SELECT option_label_snapshot FROM outbound_line_remarks WHERE line_id = ?').get(updateLine.id)).toEqual({ option_label_snapshot: '部分退款' });
        expect(await db.prepare('SELECT status FROM warehouse_outbound_lines WHERE id = ?').get(removedLine.id)).toEqual({ status: 'active' });
        expect(await db.prepare('SELECT option_label_snapshot FROM outbound_line_remarks WHERE line_id = ?').get(removedLine.id)).toEqual({ option_label_snapshot: '部分退款' });
        expect(await db.prepare("SELECT quantity, status FROM warehouse_outbound_lines WHERE source_document_no = 'CK-UNTOUCHED'").get()).toEqual({ quantity: 4, status: 'active' });

        const bySubOrder = await request(app).get('/api/outbound-dashboard/lines')
            .set('Authorization', `Bearer ${token}`).query({ search: 'SUB-UPDATE' }).expect(200);
        expect(bySubOrder.body).toMatchObject({ data: [expect.objectContaining({ id: updateLine.id, sourceSubOrderNo: 'SUB-UPDATE' })], meta: { total: 1 } });
        const byCombinedIdentity = await request(app).get('/api/outbound-dashboard/lines')
            .set('Authorization', `Bearer ${token}`).query({ search: `CK-KEEP-LINES ORDER-UPDATE SUB-UPDATE EXP-UPDATE ${baseRow.skuCode}` }).expect(200);
        expect(byCombinedIdentity.body).toMatchObject({ data: [expect.objectContaining({ id: updateLine.id })], meta: { total: 1 } });

        const replayPreview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳增量出库-重复.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows: refreshRows })
            .expect(201);
        const replayed = await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: replayPreview.body.data.batchId }).expect(200);
        expect(replayed.body.data).toMatchObject({ insertedRows: 0, updatedRows: 0, unchangedRows: 2, supersededRows: 0, removedRows: 0 });
        expect(await db.prepare("SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE status = 'active'").get()).toEqual({ count: 4 });
    });
    it('rejects duplicate current three-field outbound identities in one increment', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const rows = [1, 2].map((rowNo) => ({
            ...baseRow, rowNo, sourceDocumentNo: 'CK-DUPLICATE', sourceSubOrderNo: 'SUB-DUPLICATE'
        }));
        const preview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳重复明细.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows })
            .expect(201);
        expect(preview.body.data).toMatchObject({
            confirmable: false,
            validationErrors: expect.arrayContaining([expect.objectContaining({ code: 'SOURCE_LINE_IDENTITY_DUPLICATE' })])
        });
        await request(app).post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`).send({ batchId: preview.body.data.batchId }).expect(422);
    });
    it('rejects rows with the same three-field identity even when order or express facts differ', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        const baseRow = matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows)[0]!;
        const rows = [
            { ...baseRow, rowNo: 1, sourceDocumentNo: 'CK-MULTI-IDENTITY', sourceSubOrderNo: 'SUB-SHARED', orderNo: 'ORDER-A', expressNo: 'EXPRESS-A' },
            { ...baseRow, rowNo: 2, sourceDocumentNo: 'CK-MULTI-IDENTITY', sourceSubOrderNo: 'SUB-SHARED', orderNo: 'ORDER-A', expressNo: 'EXPRESS-B' },
            { ...baseRow, rowNo: 3, sourceDocumentNo: 'CK-MULTI-IDENTITY', sourceSubOrderNo: 'SUB-SHARED', orderNo: 'ORDER-B', expressNo: 'EXPRESS-C' }
        ];
        const preview = await request(app).post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '润佳三字段定位.xlsx', warehouseId: 'WH-RUNJIA', templateType: 'runjia_chuzhou', rows })
            .expect(201);
        expect(preview.body.data).toMatchObject({
            confirmable: false,
            validationErrors: expect.arrayContaining([expect.objectContaining({ code: 'SOURCE_LINE_IDENTITY_DUPLICATE' })])
        });
    });
    it('rejects locked outbound months and leaves zero outbound lines', async () => {
        const app = await appForTest();
        const token = await adminToken(app);
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run('MC-LOCK-2026-06', '2026-06', 1, '已锁定', json({}), json({ settlementMonth: '2026-06', locked: true }));
        const preview = await request(app)
            .post('/api/outbound-import/preview')
            .set('Authorization', `Bearer ${token}`)
            .send({ source_filename: '6.01-30润佳山药米饮.xlsx', rows: matchedRows(parseOutboundWorkbookFile(runjiaFixture).rows) })
            .expect(201);
        await request(app)
            .post('/api/outbound-import/confirm')
            .set('Authorization', `Bearer ${token}`)
            .send({ batchId: preview.body.data.batchId })
            .expect(409)
            .expect((response) => {
            expect(response.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
        });
        expect((await app.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM warehouse_outbound_lines').get() as {
            count: number;
        }).count).toBe(0);
    });
});
