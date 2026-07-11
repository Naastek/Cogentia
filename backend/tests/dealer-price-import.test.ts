import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { openStagingDatabase } from '../src/db/connection.js';
import {
  checkDealerPriceImport,
  confirmDealerPriceImport,
  createDealerPriceVersion,
  type DealerPriceImportRow
} from '../src/workflows/salesData/dealerPrices.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

type TestApp = ReturnType<typeof createApp>;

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

function workbookBuffer(rows: unknown[][]) {
  const sheetRows = rows.map((row, rowIndex) => {
    const rowNo = rowIndex + 1;
    const cells = row.map((cell, cellIndex) => {
      const ref = `${columnName(cellIndex)}${rowNo}`;
      if (cell && typeof cell === 'object' && 'numeric' in cell) {
        return `<c r="${ref}"><v>${xmlEscape((cell as { numeric: unknown }).numeric)}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(cell)}</t></is></c>`;
    }).join('');
    return `<row r="${rowNo}">${cells}</row>`;
  }).join('');
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="经销商价格" sheetId="1" r:id="rId1"/></sheets>
</workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`)
  }));
}

describe('dealer price workbook check and confirm', () => {
  const apps: TestApp[] = [];
  const dirs: string[] = [];

  afterEach(() => {
    for (const app of apps.splice(0)) app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function appForTest(futureWriteApisEnabled = true) {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-dealer-price-import-'));
    dirs.push(dir);
    const app = createApp({ dbPath: join(dir, 'staging.sqlite'), futureWriteApisEnabled });
    seedDefaultTestUsers(app.locals.stagingDatabase);
    apps.push(app);
    return app;
  }

  function seedCatalog(app: TestApp, codes: string[]) {
    const db = app.locals.stagingDatabase.database;
    const shop = { id: 'SHOP-DEALER', channel: 'manual', platform: '经销商', shop: '经销商一店', shopType: 'dealer', status: '启用' };
    db.prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop));
    for (const code of codes) {
      const productId = `P-${code}`;
      db.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
        .run(productId, productId, `${code} 产品`, '启用', JSON.stringify({ productId, name: `${code} 产品`, status: '启用' }));
      db.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
        .run(`SU-${code}`, productId, code, '启用', JSON.stringify({ salesUnitId: `SU-${code}`, salesUnitCode: code, name: `${code} 商品`, status: '启用' }));
    }
  }

  async function tokenFor(app: TestApp, loginAccount: string, password: string, nextPassword?: string) {
    const initial = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
    if (!nextPassword) return initial.body.data.token as string;
    await request(app).post('/api/auth/password').set('Authorization', `Bearer ${initial.body.data.token as string}`)
      .send({ currentPassword: password, newPassword: nextPassword }).expect(200);
    return (await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200)).body.data.token as string;
  }

  const actor = { id: 'U-SA-01', name: '王娇娇' };

  it('previews additions, future changes, overlaps, invalid prices, and duplicate SKU dates without writing prices', () => {
    const app = appForTest();
    seedCatalog(app, ['SKU-NEW', 'SKU-CHANGE', 'SKU-OVERLAP', 'SKU-INVALID', 'SKU-DUP']);
    const db = app.locals.stagingDatabase;
    createDealerPriceVersion(db, { shopId: 'SHOP-DEALER', salesUnitId: 'SU-SKU-CHANGE', priceCents: 4000, effectiveFrom: '2026-06-01', reason: '原协议' }, actor);
    createDealerPriceVersion(db, { shopId: 'SHOP-DEALER', salesUnitId: 'SU-SKU-OVERLAP', priceCents: 5000, effectiveFrom: '2026-07-01', effectiveTo: '2026-09-01', reason: '原协议' }, actor);
    const before = (db.database.prepare('SELECT COUNT(*) AS count FROM dealer_price_versions').get() as { count: number }).count;

    const preview = checkDealerPriceImport(db, [
      { 货品编号: 'SKU-NEW', 经销商单价: '42.40', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '新增协议' },
      { 货品编号: 'SKU-CHANGE', 经销商单价: '45.00', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '季度调价' },
      { 货品编号: 'SKU-OVERLAP', 经销商单价: '55.00', 生效日期: '2026-08-01', 失效日期: '2026-10-01', 修改原因: '区间冲突' },
      { 货品编号: 'SKU-INVALID', 经销商单价: '42.405', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '非法价格' },
      { 货品编号: 'SKU-DUP', 经销商单价: '30.00', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '重复一' },
      { 货品编号: 'SKU-DUP', 经销商单价: '31.00', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '重复二' }
    ] satisfies DealerPriceImportRow[], 'SHOP-DEALER', actor);

    expect(preview.summary).toMatchObject({ additions: 1, priceChanges: 1, deactivations: 0, errors: 1 });
    expect(preview.summary.conflicts).toBeGreaterThanOrEqual(2);
    expect(preview.canConfirm).toBe(false);
    expect(preview.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ skuCode: 'SKU-OVERLAP', code: 'DEALER_PRICE_RANGE_CONFLICT' }),
      expect.objectContaining({ skuCode: 'SKU-DUP', code: 'DEALER_PRICE_IMPORT_DUPLICATE_SKU_DATE' })
    ]));
    expect((db.database.prepare('SELECT COUNT(*) AS count FROM dealer_price_versions').get() as { count: number }).count).toBe(before);
    expect((db.database.prepare('SELECT COUNT(*) AS count FROM dealer_price_import_batches').get() as { count: number }).count).toBe(1);
    expect(() => confirmDealerPriceImport(db, preview.batchId, actor)).toThrow('DEALER_PRICE_IMPORT_NOT_CLEAN');
  });

  it('rejects overlapping rows for one SKU inside the workbook while allowing sequential future ranges', () => {
    const dirtyApp = appForTest();
    seedCatalog(dirtyApp, ['SKU-RANGE']);
    const dirty = checkDealerPriceImport(dirtyApp.locals.stagingDatabase, [
      { 货品编号: 'SKU-RANGE', 经销商单价: '20.00', 生效日期: '2026-07-01', 失效日期: '2026-09-01', 修改原因: '夏季价' },
      { 货品编号: 'SKU-RANGE', 经销商单价: '21.00', 生效日期: '2026-08-01', 失效日期: '2026-10-01', 修改原因: '秋季价' }
    ], 'SHOP-DEALER', actor);
    expect(dirty.canConfirm).toBe(false);
    expect(dirty.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ skuCode: 'SKU-RANGE', code: 'DEALER_PRICE_IMPORT_INTRA_WORKBOOK_OVERLAP' })
    ]));
    expect(() => confirmDealerPriceImport(dirtyApp.locals.stagingDatabase, dirty.batchId, actor)).toThrow('DEALER_PRICE_IMPORT_NOT_CLEAN');
    expect((dirtyApp.locals.stagingDatabase.database.prepare('SELECT COUNT(*) AS count FROM dealer_price_versions').get() as { count: number }).count).toBe(0);

    const cleanApp = appForTest();
    seedCatalog(cleanApp, ['SKU-RANGE']);
    createDealerPriceVersion(cleanApp.locals.stagingDatabase, {
      shopId: 'SHOP-DEALER', salesUnitId: 'SU-SKU-RANGE', priceCents: 1900, effectiveFrom: '2026-06-01', reason: '原协议'
    }, actor);
    const clean = checkDealerPriceImport(cleanApp.locals.stagingDatabase, [
      { 货品编号: 'SKU-RANGE', 经销商单价: '20.00', 生效日期: '2026-07-01', 失效日期: '2026-08-01', 修改原因: '夏季价' },
      { 货品编号: 'SKU-RANGE', 经销商单价: '21.00', 生效日期: '2026-08-01', 失效日期: '2026-10-01', 修改原因: '秋季价' }
    ], 'SHOP-DEALER', actor);
    expect(clean.canConfirm).toBe(true);
    expect(clean.summary).toMatchObject({ additions: 0, priceChanges: 2, conflicts: 0 });
    confirmDealerPriceImport(cleanApp.locals.stagingDatabase, clean.batchId, actor);
    expect(cleanApp.locals.stagingDatabase.database.prepare(
      `SELECT effective_from, effective_to FROM dealer_price_versions WHERE sales_unit_id = 'SU-SKU-RANGE' ORDER BY effective_from`
    ).all()).toEqual([
      { effective_from: '2026-06-01', effective_to: '2026-07-01' },
      { effective_from: '2026-07-01', effective_to: '2026-08-01' },
      { effective_from: '2026-08-01', effective_to: '2026-10-01' }
    ]);

    const reversedApp = appForTest();
    seedCatalog(reversedApp, ['SKU-RANGE']);
    createDealerPriceVersion(reversedApp.locals.stagingDatabase, {
      shopId: 'SHOP-DEALER', salesUnitId: 'SU-SKU-RANGE', priceCents: 1900, effectiveFrom: '2026-06-01', reason: '原协议'
    }, actor);
    const reversed = checkDealerPriceImport(reversedApp.locals.stagingDatabase, [
      { '货品编号': 'SKU-RANGE', '经销商单价': '21.00', '生效日期': '2026-08-01', '失效日期': '2026-10-01', '修改原因': '秋季价' },
      { '货品编号': 'SKU-RANGE', '经销商单价': '20.00', '生效日期': '2026-07-01', '失效日期': '2026-08-01', '修改原因': '夏季价' }
    ] as DealerPriceImportRow[], 'SHOP-DEALER', actor);
    expect(reversed.canConfirm).toBe(true);
    expect(reversed.summary).toEqual(clean.summary);
    confirmDealerPriceImport(reversedApp.locals.stagingDatabase, reversed.batchId, actor);
    expect(reversedApp.locals.stagingDatabase.database.prepare(
      `SELECT effective_from, effective_to FROM dealer_price_versions WHERE sales_unit_id = 'SU-SKU-RANGE' ORDER BY effective_from`
    ).all()).toEqual(cleanApp.locals.stagingDatabase.database.prepare(
      `SELECT effective_from, effective_to FROM dealer_price_versions WHERE sales_unit_id = 'SU-SKU-RANGE' ORDER BY effective_from`
    ).all());
  });

  it('confirms one addition, future change, and deactivation atomically and idempotently', () => {
    const app = appForTest();
    seedCatalog(app, ['SKU-NEW', 'SKU-CHANGE', 'SKU-STOP']);
    const db = app.locals.stagingDatabase;
    createDealerPriceVersion(db, { shopId: 'SHOP-DEALER', salesUnitId: 'SU-SKU-CHANGE', priceCents: 4000, effectiveFrom: '2026-06-01', reason: '原协议' }, actor);
    createDealerPriceVersion(db, { shopId: 'SHOP-DEALER', salesUnitId: 'SU-SKU-STOP', priceCents: 3500, effectiveFrom: '2026-06-01', reason: '原协议' }, actor);
    const preview = checkDealerPriceImport(db, [
      { 货品编号: 'SKU-NEW', 经销商单价: '42.40', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '新增协议' },
      { 货品编号: 'SKU-CHANGE', 经销商单价: '45.00', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '季度调价' },
      { 货品编号: 'SKU-STOP', 经销商单价: '', 生效日期: '2026-07-15', 失效日期: '', 修改原因: '停止供货' }
    ], 'SHOP-DEALER', actor);
    expect(preview.summary).toEqual({ additions: 1, priceChanges: 1, deactivations: 1, conflicts: 0, errors: 0 });
    expect(preview.canConfirm).toBe(true);

    const confirmed = confirmDealerPriceImport(db, preview.batchId, actor);
    expect(confirmed.status).toBe('confirmed');
    expect((db.database.prepare('SELECT COUNT(*) AS count FROM dealer_price_versions').get() as { count: number }).count).toBe(4);
    expect(db.database.prepare('SELECT effective_to FROM dealer_price_versions WHERE sales_unit_id = ? AND version_no = 1').get('SU-SKU-CHANGE')).toEqual({ effective_to: '2026-07-01' });
    expect(db.database.prepare('SELECT effective_to FROM dealer_price_versions WHERE sales_unit_id = ? AND version_no = 1').get('SU-SKU-STOP')).toEqual({ effective_to: '2026-07-15' });
    expect((db.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '导入经销商价格'").get() as { count: number }).count).toBe(3);

    const second = confirmDealerPriceImport(db, preview.batchId, actor);
    expect(second).toEqual(confirmed);
    expect((db.database.prepare('SELECT COUNT(*) AS count FROM dealer_price_versions').get() as { count: number }).count).toBe(4);
    expect((db.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = '导入经销商价格'").get() as { count: number }).count).toBe(3);
  });

  it('rechecks current conflicts at confirm time and rolls back every write when an audit fails', () => {
    const staleApp = appForTest();
    seedCatalog(staleApp, ['SKU-NEW']);
    const staleDb = staleApp.locals.stagingDatabase;
    const stale = checkDealerPriceImport(staleDb, [
      { 货品编号: 'SKU-NEW', 经销商单价: '42.40', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '新增协议' }
    ], 'SHOP-DEALER', actor);
    createDealerPriceVersion(staleDb, { shopId: 'SHOP-DEALER', salesUnitId: 'SU-SKU-NEW', priceCents: 4100, effectiveFrom: '2026-07-01', reason: '并发录入' }, actor);
    expect(() => confirmDealerPriceImport(staleDb, stale.batchId, actor)).toThrow('DEALER_PRICE_IMPORT_DIRTY_CONFIRM');
    expect((staleDb.database.prepare('SELECT status FROM dealer_price_import_batches WHERE id = ?').get(stale.batchId) as { status: string }).status).toBe('checked');

    const rollbackApp = appForTest();
    seedCatalog(rollbackApp, ['SKU-A', 'SKU-B']);
    const rollbackDb = rollbackApp.locals.stagingDatabase;
    const clean = checkDealerPriceImport(rollbackDb, [
      { 货品编号: 'SKU-A', 经销商单价: '20.00', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '新增 A' },
      { 货品编号: 'SKU-B', 经销商单价: '30.00', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '新增 B' }
    ], 'SHOP-DEALER', actor);
    rollbackDb.database.exec(`CREATE TRIGGER fail_dealer_import_audit BEFORE INSERT ON audit_logs
      WHEN NEW.action = '导入经销商价格' BEGIN SELECT RAISE(ABORT, 'forced import audit failure'); END;`);
    expect(() => confirmDealerPriceImport(rollbackDb, clean.batchId, actor)).toThrow('forced import audit failure');
    expect((rollbackDb.database.prepare('SELECT COUNT(*) AS count FROM dealer_price_versions').get() as { count: number }).count).toBe(0);
    expect((rollbackDb.database.prepare('SELECT status FROM dealer_price_import_batches WHERE id = ?').get(clean.batchId) as { status: string }).status).toBe('checked');
  });

  it('rejects cross-connection range drift without partial writes', () => {
    const app = appForTest();
    seedCatalog(app, ['SKU-DRIFT']);
    const db = app.locals.stagingDatabase;
    createDealerPriceVersion(db, { shopId: 'SHOP-DEALER', salesUnitId: 'SU-SKU-DRIFT', priceCents: 2000, effectiveFrom: '2026-06-01', reason: '原协议' }, actor);
    const checked = checkDealerPriceImport(db, [
      { 货品编号: 'SKU-DRIFT', 经销商单价: '21.00', 生效日期: '2026-07-01', 失效日期: '', 修改原因: '调价' }
    ], 'SHOP-DEALER', actor);
    const other = openStagingDatabase(db.path);
    other.database.prepare("UPDATE dealer_price_versions SET effective_to = '2026-06-20' WHERE sales_unit_id = 'SU-SKU-DRIFT'").run();
    other.close();

    expect(() => confirmDealerPriceImport(db, checked.batchId, actor)).toThrow('DEALER_PRICE_IMPORT_DIRTY_CONFIRM');
    expect(db.database.prepare("SELECT COUNT(*) AS count FROM dealer_price_versions WHERE sales_unit_id = 'SU-SKU-DRIFT'").get()).toEqual({ count: 1 });
    expect(db.database.prepare('SELECT status FROM dealer_price_import_batches WHERE id = ?').get(checked.batchId)).toEqual({ status: 'checked' });
  });

  it('accepts only the five workbook columns and enforces RBAC, capability, and safe confirmation responses', async () => {
    const app = appForTest();
    seedCatalog(app, ['SKU-NEW']);
    const salesAssistant = await tokenFor(app, 'wangjiaojiao', 'Demo123!', 'DealerImport123!');
    const supplyChain = await tokenFor(app, 'liuxiaoyang', 'Demo123!', 'DealerImportSupply123!');
    const file = workbookBuffer([
      ['货品编号', '经销商单价', '生效日期', '失效日期', '修改原因'],
      ['SKU-NEW', '42.40', '2026-07-01', '', '新增协议']
    ]);

    await request(app).post('/api/dealer-price-import/check-file?shopId=SHOP-DEALER&sourceFilename=dealer-price.xlsx')
      .set('Authorization', `Bearer ${supplyChain}`).set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(file).expect(403);
    const checked = await request(app).post('/api/dealer-price-import/check-file?shopId=SHOP-DEALER&sourceFilename=..%2F..%2Fsecret%2Fdealer-price.xlsx')
      .set('Authorization', `Bearer ${salesAssistant}`).set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(file).expect(201);
    expect(checked.body.data).toMatchObject({ shopId: 'SHOP-DEALER', sourceFilename: 'dealer-price.xlsx', canConfirm: true, summary: { additions: 1, conflicts: 0, errors: 0 } });
    expect(JSON.stringify(checked.body)).not.toContain('priceCents');
    const storedBatch = app.locals.stagingDatabase.database.prepare('SELECT data_json FROM dealer_price_import_batches WHERE id = ?').get(checked.body.data.batchId) as { data_json: string };
    expect(JSON.parse(storedBatch.data_json)).toMatchObject({ sourceFilename: 'dealer-price.xlsx' });
    expect(storedBatch.data_json).not.toContain('../');

    const confirmed = await request(app).post(`/api/dealer-price-import/${checked.body.data.batchId as string}/confirm`)
      .set('Authorization', `Bearer ${salesAssistant}`).send({}).expect(200);
    expect(confirmed.body.data).toMatchObject({ status: 'confirmed' });
    expect(JSON.stringify(confirmed.body)).not.toContain('priceCents');

    const unknownColumn = workbookBuffer([
      ['货品编号', '经销商单价', '生效日期', '失效日期', '修改原因', '内部成本'],
      ['SKU-NEW', '42.40', '2026-07-01', '', '新增协议', '1.00']
    ]);
    const rejected = await request(app).post('/api/dealer-price-import/check-file?shopId=SHOP-DEALER')
      .set('Authorization', `Bearer ${salesAssistant}`).set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(unknownColumn).expect(422);
    expect(rejected.body.error.code).toBe('DEALER_PRICE_IMPORT_XLSX_INVALID');

    const gated = appForTest(false);
    seedCatalog(gated, ['SKU-NEW']);
    const admin = await tokenFor(gated, 'junyu', 'Admin123321');
    const blocked = await request(gated).post('/api/dealer-price-import/check-file?shopId=SHOP-DEALER')
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(file).expect(404);
    expect(blocked.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
  });

  it('normalizes standard numeric Excel date cells, including time fractions, to business dates', async () => {
    const app = appForTest();
    seedCatalog(app, ['SKU-DATE']);
    const token = await tokenFor(app, 'wangjiaojiao', 'Demo123!', 'DealerDate123!');
    const file = workbookBuffer([
      ['货品编号', '经销商单价', '生效日期', '失效日期', '修改原因'],
      ['SKU-DATE', '42.40', { numeric: 46204.75 }, '', '日期格式化']
    ]);
    const checked = await request(app).post('/api/dealer-price-import/check-file?shopId=SHOP-DEALER&sourceFilename=numeric-date.xlsx')
      .set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(file).expect(201);
    expect(checked.body.data).toMatchObject({ canConfirm: true, summary: { errors: 0 } });
    await request(app).post(`/api/dealer-price-import/${checked.body.data.batchId as string}/confirm`)
      .set('Authorization', `Bearer ${token}`).send({}).expect(200);
    expect(app.locals.stagingDatabase.database.prepare("SELECT effective_from FROM dealer_price_versions WHERE sales_unit_id = 'SU-SKU-DATE'").get())
      .toEqual({ effective_from: '2026-07-01' });
  });
});
