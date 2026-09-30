import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { formatMicros, formatMonthSettlementCopy, parseAmountToMicros, parseSalesMonthlyStatsWorkbook } from '../src/workflows/salesMonthlyStats.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

type TestApp = Awaited<ReturnType<typeof createApp>>;
const apps: TestApp[] = [];

it('prints platform costs and subsidies with explicit directions in the settlement', () => {
  const copy = formatMonthSettlementCopy('2026-09', [{ salespersonName: '本地验收·平台费用', grossAmount: '10000', commissionAmount: '9300', fees: [
    { label: '抖音投流费', amount: '800', direction: 'subtract' },
    { label: '拼多多投流费', amount: '200', direction: 'subtract' },
    { label: '平台补贴', amount: '300', direction: 'add' }
  ] }]);
  expect(copy).toContain('减：抖音投流费800');
  expect(copy).toContain('减：拼多多投流费200');
  expect(copy).toContain('加：平台补贴300');
  expect(copy).toContain('总共计算提成部分9,300');
});

it('rounds settlement display to cents without reducing source precision', () => {
  const copy = formatMonthSettlementCopy('2026-09', [{ salespersonName: '本地验收·金额显示', grossAmount: '90071992547409.925', commissionAmount: '-0.005', fees: [
    { label: '投流费', amount: '1.005', direction: 'subtract' }
  ] }]);
  expect(copy).toContain('总销售额90071992547409.93');
  expect(copy).toContain('减：投流费1.01');
  expect(copy).toContain('总共计算提成部分-0.01');
});

it('explains a displayed rounding difference while preserving the original commission base', () => {
  const copy = formatMonthSettlementCopy('2026-09', [{ salespersonName: '本地验收·尾差', grossAmount: '100.006', commissionAmount: '100.002', fees: [
    { label: '投流费', amount: '0.004', direction: 'subtract' }
  ] }]);
  expect(copy).toContain('总销售额100.01');
  expect(copy).toContain('总共计算提成部分100.00');
  expect(copy).toContain('提成底数按原始金额计算');
});

it('restores paginated pending monthly imports without uploading again or losing the saved workbook', async () => {
  const app = await appForTest();
  const admin = await token(app, 'junyu', 'Admin123321');
  const previews = [];
  for (const sourceFilename of ['本地验收-待确认-A.xlsx', '本地验收-待确认-B.xlsx']) {
    const response = await request(app)
      .post(`/api/sales-monthly-stats/previews?settlementMonth=2026-09&salespersonUserId=U-ECM-01&sourceFilename=${encodeURIComponent(sourceFilename)}`)
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(salesWorkbook([{ name: '待确认示例', amount: '99.5', quantity: '3' }]))
      .expect(201);
    previews.push(response.body.data);
  }
  const firstPage = await request(app).get('/api/sales-monthly-stats/previews?settlementMonth=2026-09&page=1&pageSize=1').set('Authorization', `Bearer ${admin}`).expect(200);
  expect(firstPage.body.data).toHaveLength(1);
  expect(firstPage.body.meta).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2, hasMore: true, nextPage: 2 });
  expect(firstPage.body.data[0]).toMatchObject({ id: previews[1].id, sourceFilename: '本地验收-待确认-B.xlsx' });
  expect(firstPage.body.data[0]).not.toHaveProperty('raw_file');
  expect(firstPage.body.data[0]).not.toHaveProperty('sheets');
  const secondPage = await request(app).get('/api/sales-monthly-stats/previews?settlementMonth=2026-09&page=2&pageSize=1').set('Authorization', `Bearer ${admin}`).expect(200);
  expect(secondPage.body.data.map((row: { id: string }) => row.id)).toEqual([previews[0].id]);
  expect(secondPage.body.meta).toMatchObject({ hasMore: false, nextPage: null });
  const restored = await request(app).get(`/api/sales-monthly-stats/previews/${previews[1].id}`).set('Authorization', `Bearer ${admin}`).expect(200);
  expect(restored.body.data).toEqual(previews[1]);
  expect(restored.body.data).not.toHaveProperty('raw_file');
  const beforeConfirm = await request(app).get('/api/sales-monthly-stats?settlementMonth=2026-09').set('Authorization', `Bearer ${admin}`).expect(200);
  expect(beforeConfirm.body.data.people).toEqual([]);
  await request(app).post(`/api/sales-monthly-stats/previews/${restored.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);
  const pending = await request(app).get('/api/sales-monthly-stats/previews?settlementMonth=2026-09').set('Authorization', `Bearer ${admin}`).expect(200);
  expect(pending.body.data).toEqual([]);
  await request(app).get(`/api/sales-monthly-stats/previews/${previews[0].id}`).set('Authorization', `Bearer ${admin}`).expect(409);
  await request(app).get(`/api/sales-monthly-stats/previews/${previews[1].id}`).set('Authorization', `Bearer ${admin}`).expect(409);
  await request(app).get('/api/sales-monthly-stats/previews/does-not-exist').set('Authorization', `Bearer ${admin}`).expect(404);
});

it('keeps pending monthly preview recovery behind manage permission and validates its scope', async () => {
  const app = await appForTest();
  const admin = await token(app, 'junyu', 'Admin123321');
  await insertLimitedUser(app.locals.stagingDatabase, 'monthly-preview-reader', ['salesMonthlyStats.view'], 'monthly-preview-reader', 'PreviewReadOnly123!');
  const reader = await token(app, 'monthly-preview-reader', 'PreviewReadOnly123!');
  for (const path of ['/api/sales-monthly-stats/previews?settlementMonth=2026-09', '/api/sales-monthly-stats/previews/any-preview']) {
    await request(app).get(path).expect(401);
    await request(app).get(path).set('Authorization', `Bearer ${reader}`).expect(403);
  }
  for (const query of ['settlementMonth=2026-13', 'settlementMonth=2026-09&page=0', 'settlementMonth=2026-09&pageSize=1000']) {
    await request(app).get(`/api/sales-monthly-stats/previews?${query}`).set('Authorization', `Bearer ${admin}`).expect(400);
  }
});

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.locals.stagingDatabase?.close()));
});

function escapeXml(value: unknown) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function columnName(index: number) {
  let value = index + 1;
  let result = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function salesWorkbook(sheets: Array<{ name: string; amount: string; quantity?: string }>, options: { columnCount?: number } = {}) {
  const columnCount = options.columnCount ?? 10;
  const files: Record<string, Uint8Array> = {};
  const overrides: string[] = [];
  const workbookSheets: string[] = [];
  const rels: string[] = [];
  sheets.forEach((sheet, index) => {
    const sheetId = index + 1;
    const part = `worksheets/sheet${sheetId}.xml`;
    workbookSheets.push(`<sheet name="${escapeXml(sheet.name)}" sheetId="${sheetId}" r:id="rId${sheetId}"/>`);
    rels.push(`<Relationship Id="rId${sheetId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${part}"/>`);
    overrides.push(`<Override PartName="/xl/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    const headerCells = Array.from({ length: columnCount }, (_, column) => {
      const label = column === 9 ? '金额' : `列${columnName(column)}`;
      return `<c r="${columnName(column)}1" t="inlineStr"><is><t>${label}</t></is></c>`;
    }).join('');
    // 真实导出模板在金额列（J）之后仍带有仓库/快递/收款状态等尾列；
    // 用明细行把这些尾列也填满，复现宽表场景。
    const detailCells = Array.from({ length: columnCount }, (_, column) => (
      `<c r="${columnName(column)}2" t="inlineStr"><is><t>明细${columnName(column)}</t></is></c>`
    )).join('');
    const quantityCell = sheet.quantity !== undefined ? `<c r="H3"><v>${sheet.quantity}</v></c>` : '';
    files[`xl/${part}`] = strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${headerCells}</row><row r="2">${detailCells}</row><row r="3">${quantityCell}<c r="J3"><v>${sheet.amount}</v></c></row></sheetData></worksheet>`);
  });
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides.join('')}</Types>`);
  files['_rels/.rels'] = strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${workbookSheets.join('')}</sheets></workbook>`);
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
  return Buffer.from(zipSync(files));
}

const junquanSheets = [
  { name: '鹰嘴豆奶', amount: '106709.4063' },
  { name: '黑米奶', amount: '58305.8078' },
  { name: '五黑红枣', amount: '36160.12' },
  { name: '鹰嘴豆奶试喝', amount: '12253.812' },
  { name: '黑米奶试喝', amount: '12610.269' },
  { name: '五黑红枣试喝', amount: '7513.369' },
  { name: '山药米饮', amount: '60402.04' },
  { name: '山药米饮试喝装', amount: '9335.46' },
  { name: '鹰嘴豆粉', amount: '1250.62' },
  { name: '花生酱', amount: '315.74' }
];

async function appForTest() {
  const app = await createApp({ databaseUrl: await testDatabaseUrl(join(tmpdir(), `cogentia-sms-${randomUUID()}.sqlite`)) });
  await seedDefaultTestUsers(app.locals.stagingDatabase);
  apps.push(app);
  return app;
}

async function token(app: TestApp, loginAccount: string, password: string) {
  return (await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200)).body.data.token as string;
}

async function insertLimitedUser(database: StagingDatabase, roleId: string, permissions: string[], loginAccount: string, password: string) {
  const passwordHash = hashPassword(password);
  await database.database.prepare('INSERT INTO roles(id,label,name,permissions_json,data_json) VALUES(?,?,?,?,?)')
    .run(roleId, roleId, roleId, JSON.stringify(permissions), JSON.stringify({ status: '启用' }));
  await database.database.prepare('INSERT INTO users(id,email,name,role_id,password_hash,status,data_json) VALUES(?,?,?,?,?,?,?)')
    .run(loginAccount, `${loginAccount}@example.com`, loginAccount, roleId, passwordHash, '启用', JSON.stringify({
      loginAccount,
      tokenVersion: 0,
      passwordResetRequired: false,
      status: '启用'
    }));
}

describe('销售月度统计中心', () => {
  it('parses each sheet J-column last numeric total and formats settlement copy', () => {
    const parsed = parseSalesMonthlyStatsWorkbook(salesWorkbook(junquanSheets), '7月君权销量.xlsx');
    expect(parsed.grossAmount).toBe('304856.6441');
    expect(parsed.sheets).toHaveLength(10);
    expect(parsed.sheets[0]).toEqual({ sheetName: '鹰嘴豆奶', lastRowNo: 3, quantity: '0', amount: '106709.4063' });
    expect(formatMicros(parseAmountToMicros('107990.2')!, true)).toBe('107,990.2');
    expect(formatMonthSettlementCopy('2026-07', [
      {
        salespersonName: '陈君权',
        grossAmount: '304856.6441',
        commissionAmount: '196866.4441',
        fees: [{ label: '投流费用扣除 pdd 补贴', amount: '107990.2', direction: 'subtract' }]
      },
      { salespersonName: '陈秉宏', grossAmount: '112462.704', commissionAmount: '112462.704', fees: [] }
    ])).toBe([
      '26年7月销售提成',
      '',
      '「陈君权」',
      '总销售额304856.64',
      '减：投流费用扣除 pdd 补贴107,990.20',
      '总共计算提成部分196,866.44',
      '',
      '「陈秉宏」',
      '总销售额112462.70'
    ].join('\n'));
  });

  it('parses sheets from real-world export templates that extend past column J with warehouse/express/payment-status columns (regression)', () => {
    // 真实附件（如 7 月君权销量.xlsx）每个 Sheet 都有 26 列（到 Z 列），
    // 之前写死的 16 列上限会让每个 Sheet 都在解析阶段抛错、被判定为"无法读取"，
    // 最终整份附件报 SALES_MONTHLY_STATS_NO_SHEETS。
    const parsed = parseSalesMonthlyStatsWorkbook(salesWorkbook(junquanSheets, { columnCount: 26 }), '7月君权销量.xlsx');
    expect(parsed.skippedSheets).toEqual([]);
    expect(parsed.sheets).toHaveLength(10);
    expect(parsed.grossAmount).toBe('304856.6441');
  });

  it('still guards against pathologically wide worksheets', () => {
    expect(() => parseSalesMonthlyStatsWorkbook(salesWorkbook([{ name: '销量', amount: '1' }], { columnCount: 200 }), 'too-wide.xlsx'))
      .toThrow('附件里没有可用的工作表金额合计');
  });

  it('previews, confirms, keeps fees on re-import, and rejects locked months and missing permissions', async () => {
    const app = await appForTest();
    const database = app.locals.stagingDatabase as StagingDatabase;
    const admin = await token(app, 'junyu', 'Admin123321');
    await insertLimitedUser(database, 'sms-none', ['dashboard.view'], 'sms-none', 'SmsNone123!');
    await insertLimitedUser(database, 'sms-viewer', ['salesMonthlyStats.view'], 'sms-viewer', 'SmsView123!');
    const noneToken = await token(app, 'sms-none', 'SmsNone123!');
    const viewerToken = await token(app, 'sms-viewer', 'SmsView123!');

    await request(app).get('/api/sales-monthly-stats?settlementMonth=2026-07').set('Authorization', `Bearer ${noneToken}`).expect(403);
    await request(app).get('/api/sales-monthly-stats/salespeople').set('Authorization', `Bearer ${viewerToken}`).expect(403);

    const empty = await request(app).get('/api/sales-monthly-stats?settlementMonth=2026-07').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(empty.body.data.summary).toEqual({ personCount: 0, totalQuantity: '0', grossAmount: '0', feeNetAmount: '0', commissionAmount: '0' });
    expect(empty.body.data.settlementCopy).toBe('26年7月销售提成');

    const preview = await request(app)
      .post('/api/sales-monthly-stats/previews?settlementMonth=2026-07&salespersonUserId=U-ECM-01&sourceFilename=7%E6%9C%88%E5%90%9B%E6%9D%83%E9%94%80%E9%87%8F.xlsx')
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(salesWorkbook(junquanSheets))
      .expect(201);
    expect(preview.body.data.grossAmount).toBe('304856.6441');
    expect(preview.body.data.sheets).toHaveLength(10);

    const confirmed = await request(app)
      .post(`/api/sales-monthly-stats/previews/${preview.body.data.id}/confirm`)
      .set('Authorization', `Bearer ${admin}`)
      .send({})
      .expect(200);
    expect(confirmed.body.data.people).toHaveLength(1);
    const personId = confirmed.body.data.people[0].id as string;
    expect(confirmed.body.data.people[0].grossAmount).toBe('304856.6441');

    const withFee = await request(app)
      .put(`/api/sales-monthly-stats/people/${personId}/fees`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ fees: [{ label: '投流费用扣除 pdd 补贴', amount: '107990.2', direction: 'subtract' }] })
      .expect(200);
    expect(withFee.body.data.people[0].commissionAmount).toBe('196866.4441');
    expect(withFee.body.data.settlementCopy).toContain('总共计算提成部分196,866.44');

    const binghong = await request(app)
      .post('/api/sales-monthly-stats/previews?settlementMonth=2026-07&salespersonUserId=U-SALES-01&sourceFilename=binghong.xlsx')
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/octet-stream')
      .send(salesWorkbook([{ name: '销量', amount: '112462.704' }]))
      .expect(201);
    await request(app).post(`/api/sales-monthly-stats/previews/${binghong.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);

    const reimport = await request(app)
      .post('/api/sales-monthly-stats/previews?settlementMonth=2026-07&salespersonUserId=U-ECM-01&sourceFilename=7%E6%9C%88%E5%90%9B%E6%9D%83%E9%94%80%E9%87%8F-v2.xlsx')
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/octet-stream')
      .send(salesWorkbook(junquanSheets))
      .expect(201);
    expect(reimport.body.data.existingPerson.id).toBe(personId);
    const afterReimport = await request(app)
      .post(`/api/sales-monthly-stats/previews/${reimport.body.data.id}/confirm`)
      .set('Authorization', `Bearer ${admin}`)
      .send({})
      .expect(200);
    const junquan = afterReimport.body.data.people.find((person: { salespersonName: string }) => person.salespersonName === '陈君权');
    expect(junquan.fees).toEqual([expect.objectContaining({ label: '投流费用扣除 pdd 补贴', amount: '107990.2', direction: 'subtract' })]);
    expect(junquan.commissionAmount).toBe('196866.4441');

    await request(app)
      .put(`/api/sales-monthly-stats/people/${personId}/fees`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ fees: [] })
      .expect(403);

    await database.database.prepare(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
      VALUES ('MC-SMS-2026-07', '2026-07', 1, '已锁账', '{}', '{}')`).run();
    const lockedPreview = await request(app)
      .post('/api/sales-monthly-stats/previews?settlementMonth=2026-07&salespersonUserId=U-MKT-01&sourceFilename=locked.xlsx')
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/octet-stream')
      .send(salesWorkbook([{ name: '销量', amount: '4537.17' }]))
      .expect(409);
    expect(lockedPreview.body.error.code).toBe('SETTLEMENT_MONTH_LOCKED');
    await request(app)
      .put(`/api/sales-monthly-stats/people/${personId}/fees`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ fees: [] })
      .expect(409);
    await request(app)
      .delete(`/api/sales-monthly-stats/people/${personId}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(409);
  });

  it('previews workbooks even when the browser sends zip or legacy excel content types', async () => {
    const app = await appForTest();
    const admin = await token(app, 'junyu', 'Admin123321');
    const zipPreview = await request(app)
      .post('/api/sales-monthly-stats/previews?settlementMonth=2026-08&salespersonUserId=U-ECM-01&sourceFilename=zip.xlsx')
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/zip')
      .send(salesWorkbook([{ name: '销量', amount: '12.5' }]))
      .expect(201);
    expect(zipPreview.body.data.grossAmount).toBe('12.5');
    const excelPreview = await request(app)
      .post('/api/sales-monthly-stats/previews?settlementMonth=2026-08&salespersonUserId=U-SALES-01&sourceFilename=excel.xlsx')
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/vnd.ms-excel')
      .send(salesWorkbook([{ name: '销量', amount: '8.25' }]))
      .expect(201);
    expect(excelPreview.body.data.sheets[0]).toEqual({ sheetName: '销量', lastRowNo: 3, quantity: '0', amount: '8.25' });
  });

  it('parses column H quantity and computes total quantity', () => {
    const parsed = parseSalesMonthlyStatsWorkbook(salesWorkbook([
      { name: '鹰嘴豆奶', quantity: '2248', amount: '106709.4063' },
      { name: '黑米奶', quantity: '1090', amount: '58305.8078' }
    ]), 'test-quantities.xlsx');
    expect(parsed.sheets[0].quantity).toBe('2248');
    expect(parsed.sheets[1].quantity).toBe('1090');
    expect(parsed.totalQuantity).toBe('3338');
    expect(parsed.grossAmount).toBe('165015.2141');
  });

  it('supports deleting sales monthly stats person record with audit log and month lock guard', async () => {
    const app = await appForTest();
    const database = app.locals.stagingDatabase as StagingDatabase;
    const admin = await token(app, 'junyu', 'Admin123321');
    await insertLimitedUser(database, 'sms-viewer', ['salesMonthlyStats.view'], 'sms-viewer', 'SmsView123!');
    const viewerToken = await token(app, 'sms-viewer', 'SmsView123!');

    const preview = await request(app)
      .post('/api/sales-monthly-stats/previews?settlementMonth=2026-08&salespersonUserId=U-ECM-01&sourceFilename=august.xlsx')
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/octet-stream')
      .send(salesWorkbook([{ name: '测试品', quantity: '50', amount: '1200' }]))
      .expect(201);
    const confirmed = await request(app)
      .post(`/api/sales-monthly-stats/previews/${preview.body.data.id}/confirm`)
      .set('Authorization', `Bearer ${admin}`)
      .send({})
      .expect(200);
    expect(confirmed.body.data.people).toHaveLength(1);
    const personId = confirmed.body.data.people[0].id as string;
    expect(confirmed.body.data.people[0].totalQuantity).toBe('50');

    // Viewer cannot delete
    await request(app)
      .delete(`/api/sales-monthly-stats/people/${personId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(403);

    // Admin can delete in open month
    const afterDelete = await request(app)
      .delete(`/api/sales-monthly-stats/people/${personId}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect(afterDelete.body.data.people).toHaveLength(0);
    expect(afterDelete.body.data.summary.personCount).toBe(0);
    expect(afterDelete.body.data.summary.totalQuantity).toBe('0');

    // Deleting again returns 404
    await request(app)
      .delete(`/api/sales-monthly-stats/people/${personId}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(404);
  });

  it('saves and retrieves fee attachments correctly', async () => {
    const app = await appForTest();
    const admin = await token(app, 'junyu', 'Admin123321');

    const preview = await request(app)
      .post('/api/sales-monthly-stats/previews?settlementMonth=2026-09&salespersonUserId=U-ECM-01&sourceFilename=september.xlsx')
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/octet-stream')
      .send(salesWorkbook([{ name: '测试品', quantity: '100', amount: '5000' }]))
      .expect(201);
    const confirmed = await request(app)
      .post(`/api/sales-monthly-stats/previews/${preview.body.data.id}/confirm`)
      .set('Authorization', `Bearer ${admin}`)
      .send({})
      .expect(200);
    const personId = confirmed.body.data.people[0].id as string;

    // Save fees with attachments
    const feeSave = await request(app)
      .put(`/api/sales-monthly-stats/people/${personId}/fees`)
      .set('Authorization', `Bearer ${admin}`)
      .send({
        fees: [
          {
            label: '投流扣费凭证',
            amount: '500',
            direction: 'subtract',
            note: '抖音投流',
            attachments: [
              { id: 'att-1', name: '凭证截图.png', url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' }
            ]
          }
        ]
      })
      .expect(200);

    const savedPerson = feeSave.body.data.people.find((p: { id: string }) => p.id === personId);
    expect(savedPerson.fees).toHaveLength(1);
    expect(savedPerson.fees[0].attachments).toHaveLength(1);
    expect(savedPerson.fees[0].attachments[0].name).toBe('凭证截图.png');
    expect(savedPerson.fees[0].attachments[0].url).toContain('data:image/png');

    // Retrieve via GET overview
    const getRes = await request(app)
      .get('/api/sales-monthly-stats?settlementMonth=2026-09')
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    const retrievedPerson = getRes.body.data.people.find((p: { id: string }) => p.id === personId);
    expect(retrievedPerson.fees[0].attachments).toHaveLength(1);
    expect(retrievedPerson.fees[0].attachments[0].name).toBe('凭证截图.png');
  });

  it('saves and downloads source raw workbook file with hasRawFile indicator and fallback error', async () => {
    const app = await appForTest();
    const database = app.locals.stagingDatabase as StagingDatabase;
    const admin = await token(app, 'junyu', 'Admin123321');
    const workbookContent = salesWorkbook([{ name: '原始Sheet', quantity: '50', amount: '2500' }]);

    const preview = await request(app)
      .post('/api/sales-monthly-stats/previews?settlementMonth=2026-10&salespersonUserId=U-SALES-01&sourceFilename=origin-sales.xlsx')
      .set('Authorization', `Bearer ${admin}`)
      .set('Content-Type', 'application/octet-stream')
      .send(workbookContent)
      .expect(201);

    const confirmed = await request(app)
      .post(`/api/sales-monthly-stats/previews/${preview.body.data.id}/confirm`)
      .set('Authorization', `Bearer ${admin}`)
      .send({})
      .expect(200);

    const person = confirmed.body.data.people[0];
    expect(person.hasRawFile).toBe(true);

    const downloadRes = await request(app)
      .get(`/api/sales-monthly-stats/people/${person.id}/source-file`)
      .set('Authorization', `Bearer ${admin}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(downloadRes.headers['content-type']).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(downloadRes.headers['content-disposition']).toContain('origin-sales.xlsx');
    expect(Buffer.isBuffer(downloadRes.body)).toBe(true);
    expect(downloadRes.body.length).toBeGreaterThan(0);

    // Test a person without raw_file returns 404
    await database.query(
      `INSERT INTO sales_monthly_stat_people (id, settlement_month, salesperson_user_id, salesperson_name, source_filename, gross_amount, fee_net_amount, commission_amount, raw_file)
       VALUES ('SMSPN-NO-FILE', '2026-10', 'U-MKT-01', '无文件人员', 'old.xlsx', 100, 0, 100, NULL)`
    );

    const noFileRes = await request(app)
      .get('/api/sales-monthly-stats/people/SMSPN-NO-FILE/source-file')
      .set('Authorization', `Bearer ${admin}`)
      .expect(404);

    expect(noFileRes.body.error.code).toBe('SOURCE_FILE_NOT_RETAINED');
  });
});
