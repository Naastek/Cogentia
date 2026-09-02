import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { contentImportHeaderContracts, type ContentImportReportType } from './fixtures/contentImportHeaderContracts.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

function escapeXml(value: unknown) { return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function columnName(index: number) {
  let value = index + 1; let result = '';
  while (value > 0) { const remainder = (value - 1) % 26; result = String.fromCharCode(65 + remainder) + result; value = Math.floor((value - 1) / 26); }
  return result;
}
function xlsx(rows: unknown[][]) {
  const data = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((cell, cellIndex) => `<c r="${columnName(cellIndex)}${rowIndex + 1}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`).join('')}</row>`).join('');
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="原档" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${data}</sheetData></worksheet>`)
  }));
}
function defaultContractCell(header: string) {
  if (header === '日期' || header.includes('创建时间')) return '2026-08-31';
  if (header.includes('发布时间')) return '2026-08-31 08:00:00';
  if (header.includes('率')) return '1%';
  if (header.includes('ROI')) return '1';
  if (header.includes('ID')) return `synthetic-${header}`;
  if (/(次数|数|量|金额|消耗|成本|费用|佣金|时长|展示|点击|订单|千次)/u.test(header)) return '1';
  if (header.includes('链接')) return 'https://example.invalid/video';
  return `synthetic-${header}`;
}
function reportXlsx(reportType: ContentImportReportType, compactRows: unknown[][]) {
  const headers = contentImportHeaderContracts[reportType];
  const compactHeaders = compactRows[0]!.map(String);
  return xlsx([[...headers], ...compactRows.slice(1).map((row) => headers.map((header) => {
    const index = compactHeaders.indexOf(header);
    return index >= 0 ? row[index] ?? null : defaultContractCell(header);
  }))]);
}

describe('内容产品工作台 API', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];
  afterEach(async () => { for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  async function appForTest() {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-content-workbench-')); dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'content-workbench.sqlite')) });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    const database = app.locals.stagingDatabase as StagingDatabase;
    const passwordHash = hashPassword('ContentReader123!');
    await database.database.prepare('INSERT INTO roles(id,label,name,permissions_json,data_json) VALUES(?,?,?,?,?)').run('content-workbench-reader', '内容工作台只读', '内容工作台只读', JSON.stringify(['content.view']), '{}');
    await database.database.prepare('INSERT INTO users(id,email,name,role_id,password_hash,status,data_json) VALUES(?,?,?,?,?,?,?)').run('content-workbench-reader', 'content-workbench-reader@example.com', '内容工作台只读', 'content-workbench-reader', passwordHash, '启用', JSON.stringify({ loginAccount: 'content-workbench-reader', tokenVersion: 0 }));
    apps.push(app); return app;
  }
  async function token(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, password: string) {
    return (await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200)).body.data.token as string;
  }
  async function checkAndConfirm(app: Awaited<ReturnType<typeof createApp>>, admin: string, reportType: ContentImportReportType, filename: string, compactRows: unknown[][], period?: { start: string; end: string }) {
    const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent(filename)}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
      .send(reportXlsx(reportType, compactRows)).expect(201);
    await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`)
      .set('Authorization', `Bearer ${admin}`)
      .send(period ? { periodStart: period.start, periodEnd: period.end } : {}).expect(200);
  }

  it('shows separate video/material/plan panes, keeps shop-product names as suggestions only, and applies maps only after human confirm', async () => {
    const app = await appForTest();
    const admin = await token(app, 'junyu', 'Admin123321');
    const reader = await token(app, 'content-workbench-reader', 'ContentReader123!');
    const database = app.locals.stagingDatabase as StagingDatabase;
    await database.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)').run(
      'P-WORKBENCH', 'P-WORKBENCH', '山药米饮店品', '启用', '{}'
    );
    await database.database.prepare('INSERT INTO content_accounts(id,platform,account_name,status,data_json) VALUES(?,?,?,?,?)').run(
      'CA-WORKBENCH', 'douyin', '产品工作台账号', 'active', '{}'
    );
    await database.database.prepare('INSERT INTO content_videos(id,title,account_id,ownership_type,product_id,promotion_status,review_status,published_at,source_primary,status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
      'CV-LINKED', '已绑定产品视频', 'CA-WORKBENCH', 'self_operated', 'P-WORKBENCH', 'organic', 'pending', '2026-08-20T10:00:00Z', 'manual', 'active', '{}'
    );
    await database.database.prepare('INSERT INTO content_videos(id,title,account_id,ownership_type,product_id,promotion_status,review_status,published_at,source_primary,status,data_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
      'CV-UNLINKED', '待关联店品视频', 'CA-WORKBENCH', 'self_operated', null, 'organic', 'pending', '2026-08-21T10:00:00Z', 'manual', 'active', '{}'
    );

    await checkAndConfirm(app, admin, 'full_domain_ad_material_daily', '全域素材-工作台.xlsx', [
      ['素材ID', '素材视频名称', '日期', '整体消耗'],
      ['WB-MAT', '工作台素材', '2026-08-01', '10']
    ]);
    await checkAndConfirm(app, admin, 'full_domain_ad_plan_daily', '全域计划-工作台.xlsx', [
      ['计划ID', '计划名称', '日期', '整体消耗'],
      ['WB-PLAN', '工作台计划', '2026-08-01', '15']
    ]);
    await checkAndConfirm(app, admin, 'full_domain_ad_product_daily', '全域商品-工作台.xlsx', [
      ['商品ID', '商品名称', '日期', '整体消耗'],
      ['SHOP-SAME-NAME', '山药米饮店品', '2026-08-01', '88']
    ]);
    await checkAndConfirm(app, admin, 'self_commerce_video_period', '自营视频-工作台.xlsx', [
      ['视频ID', '视频标题', '带货商品ID', '商品曝光次数'],
      ['CV-UNLINKED', '待关联店品视频', 'SHOP-SAME-NAME', '12']
    ], { start: '2026-06-01', end: '2026-08-31' });

    await request(app).patch('/api/content/object-classifications').set('Authorization', `Bearer ${admin}`)
      .send({ objectKind: 'material', objectKey: 'materialid=WB-MAT', productId: 'P-WORKBENCH' }).expect(200);

    const workbench = await request(app).get('/api/content/product-workbench?productId=P-WORKBENCH').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(workbench.body.data.product).toMatchObject({ productId: 'P-WORKBENCH', productName: '山药米饮店品' });
    expect(workbench.body.data.panes.videos).toMatchObject({ total: 1, rows: [expect.objectContaining({ id: 'CV-LINKED', title: '已绑定产品视频' })] });
    expect(workbench.body.data.panes.materials).toMatchObject({ total: 1, rows: [expect.objectContaining({ objectKey: 'materialid=WB-MAT', entityName: '工作台素材' })] });
    expect(workbench.body.data.panes.plans).toMatchObject({ total: 0, rows: [] });
    expect(workbench.body.data.queue.videos.rows).toEqual([expect.objectContaining({
      id: 'CV-UNLINKED', shopProductId: 'SHOP-SAME-NAME', suggestedProductId: null, suggestedProductName: null
    })]);
    expect(workbench.body.data.queue.plans.rows).toEqual([expect.objectContaining({ objectKey: 'planid=WB-PLAN' })]);
    expect(workbench.body.data.shopProducts.rows).toEqual([expect.objectContaining({
      shopProductId: 'SHOP-SAME-NAME', shopProductName: '山药米饮店品', status: 'unmapped', productId: null, unlinkedVideoCount: 1
    })]);
    expect(JSON.stringify(workbench.body.data)).not.toMatch(/adSpend|paymentCents|spendCents/i);
    expect(workbench.body.data.panes.videos.total + workbench.body.data.panes.materials.total + workbench.body.data.panes.plans.total).toBe(2);
    expect(workbench.body.data).not.toHaveProperty('total');

    await request(app).get('/api/content/product-workbench?productId=P-WORKBENCH').set('Authorization', `Bearer ${reader}`).expect(200);
    await request(app).patch('/api/content/shop-product-maps').set('Authorization', `Bearer ${reader}`)
      .send({ shopProductId: 'SHOP-SAME-NAME', productId: 'P-WORKBENCH' }).expect(403);

    const confirmed = await request(app).patch('/api/content/shop-product-maps').set('Authorization', `Bearer ${admin}`)
      .send({ shopProductId: 'SHOP-SAME-NAME', productId: 'P-WORKBENCH' }).expect(200);
    expect(confirmed.body.data).toMatchObject({ shopProductId: 'SHOP-SAME-NAME', productId: 'P-WORKBENCH', productName: '山药米饮店品', status: 'confirmed' });

    const afterMap = await request(app).get('/api/content/product-workbench?productId=P-WORKBENCH').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(afterMap.body.data.shopProducts.rows[0]).toMatchObject({ shopProductId: 'SHOP-SAME-NAME', status: 'confirmed', productId: 'P-WORKBENCH' });
    expect(afterMap.body.data.queue.videos.rows[0]).toMatchObject({
      id: 'CV-UNLINKED', suggestedProductId: 'P-WORKBENCH', suggestedProductName: '山药米饮店品'
    });
    expect(afterMap.body.data.panes.videos.rows.map((row: { id: string }) => row.id)).toEqual(['CV-LINKED']);
    const stillUnlinked = await database.database.prepare('SELECT product_id FROM content_videos WHERE id=?').get<{ product_id: string | null }>('CV-UNLINKED');
    expect(stillUnlinked?.product_id).toBeNull();

    await request(app).patch('/api/content/shop-product-maps').set('Authorization', `Bearer ${admin}`)
      .send({ shopProductId: 'UNKNOWN-SHOP', productId: 'P-WORKBENCH' }).expect(422);
    await request(app).get('/api/content/product-workbench?productId=MISSING').set('Authorization', `Bearer ${admin}`).expect(422);
  });
});
