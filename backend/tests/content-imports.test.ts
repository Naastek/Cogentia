import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { inspectOutboundWorkbookBuffer, OUTBOUND_WORKBOOK_UPLOAD_LIMITS } from '../src/workflows/outboundXlsx.js';
import { contentAnalysisDimensionKeyForHeader, contentAnalysisMetricCatalog, contentAnalysisMetricKeyForHeader, contentAnalysisReportProfiles } from '../src/workflows/contentAnalysis.js';
import { contentImportHeaderContracts, type ContentImportReportType } from './fixtures/contentImportHeaderContracts.js';
import request from './helpers/request.js';
import { mcpRead } from './helpers/mcpRead.js';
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
/** Converts legacy compact test rows into a complete verified source layout. */
function reportRows(reportType: ContentImportReportType, compactRows: unknown[][]) {
  const headers = contentImportHeaderContracts[reportType];
  const compactHeaders = compactRows[0]!.map(String);
  return [[...headers], ...compactRows.slice(1).map((row) => headers.map((header) => {
    const index = compactHeaders.indexOf(header);
    return index >= 0 ? row[index] ?? null : defaultContractCell(header);
  }))];
}
function reportXlsx(reportType: ContentImportReportType, compactRows: unknown[][]) { return xlsx(reportRows(reportType, compactRows)); }
function xlsxWithSheetData(sheetData: string) {
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="原档" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetData}</sheetData></worksheet>`)
  }));
}
function namespacePrefixedXlsx(rows: unknown[][]) {
  const data = rows.map((row, rowIndex) => `<x:row r="${rowIndex + 1}">${row.map((cell, cellIndex) => `<x:c r="${columnName(cellIndex)}${rowIndex + 1}" t="str"><x:v>${escapeXml(cell)}</x:v></x:c>`).join('')}</x:row>`).join('');
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheets><x:sheet name="全域商品日报" sheetId="1" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></x:sheets></x:workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${data}</x:sheetData></x:worksheet>`)
  }));
}

describe('内容手工 XLSX 原始仓导入 API', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];
  afterEach(async () => { for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
  async function appForTest() {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-content-import-')); dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'content-import.sqlite')) });
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    const database = app.locals.stagingDatabase as StagingDatabase;
    const passwordHash = hashPassword('ContentReader123!');
    await database.database.prepare('INSERT INTO roles(id,label,name,permissions_json,data_json) VALUES(?,?,?,?,?)').run('content-import-reader', '内容导入只读', '内容导入只读', JSON.stringify(['content.view']), '{}');
    await database.database.prepare('INSERT INTO users(id,email,name,role_id,password_hash,status,data_json) VALUES(?,?,?,?,?,?,?)').run('content-import-reader', 'content-import-reader@example.com', '内容导入只读', 'content-import-reader', passwordHash, '启用', JSON.stringify({ loginAccount: 'content-import-reader', tokenVersion: 0 }));
    apps.push(app); return app;
  }
  async function token(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, password: string) { return (await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200)).body.data.token as string; }

  it('maps every audited numeric header from the supported reports to one stable metric key', () => {
    const cases: Array<[string, string]> = [
      ['播放量', 'playCount'], ['点赞数', 'likeCount'], ['评论数', 'commentCount'], ['收藏数', 'favoriteCount'], ['转发数', 'shareCount'],
      ['商品曝光次数', 'productImpressions'], ['商品点击', 'productClickCount'], ['完播率', 'completionRate'], ['5s完播率', 'fiveSecondCompletionRate'], ['3秒播放率', 'threeSecondRetentionRate'],
      ['封面点击率', 'coverClickRate'], ['2秒跳出率', 'twoSecondBounceRate'], ['主页访问量', 'profileVisitCount'], ['粉丝增量', 'followerGrowth'],
      ['整体消耗(元)', 'adSpendCents'], ['用户支付金额(元)', 'userPaymentCents'], ['引流直播用户支付金额(元)', 'liveStreamPaymentCents'], ['看后搜用户支付金额(元)', 'watchSearchPaymentCents'], ['引流店铺页用户支付金额(元)', 'shopPagePaymentCents'], ['引流其他用户支付金额(元)', 'otherTrafficPaymentCents'],
      ['商品曝光点击率（次数）', 'productImpressionClickRate'], ['商品曝光成交率（次数）', 'productImpressionTransactionRate'], ['商品点击成交率（次数）', 'productClickTransactionRate'], ['商品千次曝光用户支付金额(元)', 'productThousandImpressionsUserPaymentCents'],
      ['净成交订单数', 'netTransactionOrdersCount'], ['用户实际支付净成交金额', 'actualUserPaymentNetTransactionCents'], ['1小时内退款率', 'oneHourRefundRate'], ['净成交金额结算率', 'netTransactionSettlementRate'],
      ['综合营销ROI', 'comprehensiveMarketingRoi'], ['综合订单成本', 'comprehensiveOrderCostCents'], ['预估达人佣金', 'estimatedCreatorCommissionCents'], ['商品千次曝光成交', 'productThousandImpressionsTransactionCents'], ['引流直播间', 'liveStreamRoomLeadCount'], ['引流直播成交订单数', 'liveStreamOrderCount']
      , ['1小时内退款订单数', 'oneHourRefundOrderCount'], ['整体展示次数', 'overallImpressions'], ['整体点击次数', 'overallClickCount'], ['整体点击率', 'overallClickRate'], ['整体转化率', 'overallConversionRate'], ['整体成交订单数', 'overallTransactionOrderCount'], ['整体成交订单成本', 'overallTransactionOrderCostCents'], ['用户实际支付金额', 'actualUserPaymentCents'], ['电商平台补贴金额', 'ecommerceSubsidyCents'], ['整体支付ROI', 'overallPaymentRoi'], ['净成交ROI', 'netTransactionRoi'], ['净成交订单成本', 'netTransactionOrderCostCents'], ['整体千次展现费用', 'overallThousandImpressionCostCents'], ['整体点击单价', 'overallClickUnitCostCents'], ['智能优惠券金额', 'smartCouponCents'], ['引流直播间用户支付金额(元)', 'liveStreamRoomPaymentCents']
    ];
    for (const [header, expected] of cases) expect(contentAnalysisMetricKeyForHeader(header)).toBe(expected);
    expect(contentAnalysisMetricCatalog.filter((metric) => metric.aliases.includes('整体支付ROI')).map((metric) => metric.key)).toEqual(['overallPaymentRoi']);
  });

  it('publishes only metric and dimension keys evidenced by each of the eleven verified header contracts', () => {
    const unique = (values: Array<string | null>) => Array.from(new Set(values.filter((value): value is string => Boolean(value))));
    for (const [reportType, headers] of Object.entries(contentImportHeaderContracts) as Array<[ContentImportReportType, readonly string[]]>) {
      const profile = contentAnalysisReportProfiles.find((candidate) => candidate.reportType === reportType);
      expect(profile, reportType).toBeDefined();
      expect(profile!.sourceHeaders).toEqual(headers);
      const expectedMetricKeys = unique(headers.map(contentAnalysisMetricKeyForHeader));
      const expectedDimensionKeys = ['entity', ...unique(headers.map(contentAnalysisDimensionKeyForHeader))];
      expect(profile!.metricKeys, `${reportType} metric catalog`).toEqual(expectedMetricKeys);
      expect(profile!.dimensionKeys, `${reportType} dimension catalog`).toEqual(expectedDimensionKeys);
      // Every source column is deliberately classified as a real metric or
      // dimension; no report-specific catalog entry is inferred from a family
      // superset or a filename.
      expect(headers.every((header) => contentAnalysisMetricKeyForHeader(header) || contentAnalysisDimensionKeyForHeader(header))).toBe(true);
      for (const metricKey of profile!.metricKeys) expect(headers.some((header) => contentAnalysisMetricKeyForHeader(header) === metricKey), `${reportType}:${metricKey}`).toBe(true);
      for (const dimensionKey of profile!.dimensionKeys.filter((key) => key !== 'entity')) expect(headers.some((header) => contentAnalysisDimensionKeyForHeader(header) === dimensionKey), `${reportType}:${dimensionKey}`).toBe(true);
      expect(profile!.entityHeaders.every((header) => headers.includes(header)), `${reportType} entity headers`).toBe(true);
    }
  });

  it('recognizes all eleven complete normalized header contracts without filename hints', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    // contentImportHeaderContracts intentionally has headers only; reportXlsx
    // adds a synthetic row so the API can create a checked batch.
    for (const reportType of Object.keys(contentImportHeaderContracts) as ContentImportReportType[]) {
      const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent(`opaque-${reportType.length}.xlsx`)}`)
        .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
        .send(reportXlsx(reportType, [
          [...contentImportHeaderContracts[reportType]],
          contentImportHeaderContracts[reportType].map(defaultContractCell)
        ])).expect(201);
      expect(checked.body.data).toMatchObject({ reportType, validation: { recognition: 'header', headerContract: { match: 'full_header_fingerprint', fingerprint: expect.any(String) } } });
    }
  });

  it('fails closed for partial or reordered headers even when a filename or reportType claims a known format', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const partial = xlsx([['日期', '商品ID', '整体消耗'], ['2026-08-31', 'product-1', '10']]);
    await request(app).post('/api/content/imports/check-file?sourceFilename=%E5%85%A8%E5%9F%9F%E6%8E%A8%E5%B9%BF%E5%95%86%E5%93%81.xlsx')
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(partial).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_REPORT_UNSUPPORTED'));
    await request(app).post('/api/content/imports/check-file?sourceFilename=opaque.xlsx&reportType=full_domain_ad_product_daily')
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(partial).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_REPORT_TYPE_INCOMPATIBLE'));
    const reordered = [...contentImportHeaderContracts.full_domain_ad_product_daily];
    [reordered[0], reordered[1]] = [reordered[1]!, reordered[0]!];
    await request(app).post('/api/content/imports/check-file?sourceFilename=opaque.xlsx')
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(xlsx([reordered, reordered.map(defaultContractCell)])).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_REPORT_UNSUPPORTED'));
  });

  it('accepts namespace-prefixed SpreadsheetML produced by conforming workbook generators', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const upload = namespacePrefixedXlsx(reportRows('full_domain_ad_product_daily', [['日期', '商品ID', '整体展示次数'], ['2026-08-31', 'prefixed-product', '120']]));
    expect(inspectOutboundWorkbookBuffer(upload, '全域商品-命名空间.xlsx', OUTBOUND_WORKBOOK_UPLOAD_LIMITS).sheets[0]).toMatchObject({ name: '全域商品日报' });
    await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域商品-命名空间.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(201)
      .expect(({ body }) => expect(body.data).toMatchObject({ reportType: 'full_domain_ad_product_daily', acceptedRows: 1 }));
  });

  it('keeps checked rows outside confirmed coverage, requires a period, and never lists raw JSON', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const upload = reportXlsx('self_commerce_video_period', [['视频ID', '商品曝光次数', '视频观看次数'], ['video-1', '12', '90']]);
    await request(app).get('/api/content/imports/summary').set('Authorization', `Bearer ${admin}`).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ coverageStart: null, confirmedBatches: 0, confirmedRows: 0 }));
    const checked = await request(app).post('/api/content/imports/check-file?sourceFilename=%E8%87%AA%E8%90%A5%E8%A7%86%E9%A2%91.xlsx').set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(201);
    expect(checked.body.data).toMatchObject({ reportType: 'self_commerce_video_period', status: 'checked', storageStage: 'raw_checked', acceptedRows: 1, recordsRead: 1, canConfirm: true, requiresPeriodConfirmation: true });
    const batchId = checked.body.data.id;
    await request(app).post(`/api/content/imports/${batchId}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(422).expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_PERIOD_REQUIRED'));
    await request(app).get('/api/content/imports/summary').set('Authorization', `Bearer ${admin}`).expect(200).expect(({ body }) => expect(body.data.confirmedBatches).toBe(0));
    await request(app).post(`/api/content/imports/${batchId}/confirm`).set('Authorization', `Bearer ${admin}`).send({ periodStart: '2026-08-01', periodEnd: '2026-08-31' }).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ status: 'confirmed', storageStage: 'raw_confirmed', periodEnd: '2026-08-31' }));
    const projected = await (app.locals.stagingDatabase as StagingDatabase).query<{ count: string; metrics_json: Record<string, unknown> }>("SELECT COUNT(*)::text AS count, metrics_json FROM content_analysis_facts WHERE batch_id=$1 AND is_current=true GROUP BY metrics_json", [batchId]);
    expect(Number(projected.rows[0]?.count ?? 0)).toBe(1);
    expect(JSON.parse(String(projected.rows[0]?.metrics_json))).toMatchObject({ productImpressions: { value: 12 }, playCount: { value: 90 } });
    const summary = await request(app).get('/api/content/imports/summary').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(summary.body.data).toMatchObject({ coverageStart: '2026-08-01', coverageEnd: '2026-08-31', lastDataDate: '2026-08-31', nextSuggestedDate: '2026-09-01', confirmedBatches: 1, confirmedRows: 1 });
    expect(summary.body.data.breakdown).toEqual([expect.objectContaining({
      originPlatform: '抖音电商罗盘', reportType: 'self_commerce_video_period', reportLevel: '自营视频', confirmedBatches: 1, confirmedRows: 1,
      lastDataDate: '2026-08-31', nextSuggestedDate: '2026-09-01', lastConfirmedAt: expect.any(String)
    })]);
    const history = await request(app).get('/api/content/imports?limit=1').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(history.body.data.rows).toHaveLength(1); expect(JSON.stringify(history.body)).not.toContain('video-1');
    const duplicate = await request(app).post('/api/content/imports/check-file?sourceFilename=%E8%87%AA%E8%90%A5%E8%A7%86%E9%A2%91.xlsx').set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(201);
    expect(duplicate.body.data.id).toBe(batchId);
    await request(app).post(`/api/content/imports/${batchId}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ confirmedAt: expect.any(String), projectedFacts: 1 }));
    const afterRetry = await (app.locals.stagingDatabase as StagingDatabase).query<{ count: string }>('SELECT COUNT(*)::text AS count FROM content_analysis_facts WHERE batch_id=$1', [batchId]);
    expect(afterRetry.rows[0]?.count).toBe('1');
  });

  it('excludes 日期=全部 from facts and blocks read-only users from importing', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321'); const reader = await token(app, 'content-import-reader', 'ContentReader123!');
    const upload = reportXlsx('full_domain_ad_product_daily', [['日期', '商品ID', '整体消耗'], ['全部', 'all', '99'], ['2026-08-30', 'p1', '0'], ['2026-08-31', 'p1', '10']]);
    await request(app).post('/api/content/imports/check-file?sourceFilename=%E5%85%A8%E5%9F%9F%E5%95%86%E5%93%81.xlsx').set('Authorization', `Bearer ${reader}`).set('Content-Type', 'application/octet-stream').send(upload).expect(403);
    const checked = await request(app).post('/api/content/imports/check-file?sourceFilename=%E5%85%A8%E5%9F%9F%E5%95%86%E5%93%81.xlsx').set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(201);
    expect(checked.body.data).toMatchObject({ acceptedRows: 2, rejectedRows: 1, detectedPeriodStart: '2026-08-30', detectedPeriodEnd: '2026-08-31' });
    await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({ periodStart: '2026-01-01', periodEnd: '2026-12-31' }).expect(422).expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_PERIOD_NOT_ALLOWED'));
    await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);
    const dailyFacts = await request(app).get('/api/content/analysis/facts?reportType=full_domain_ad_product_daily').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(dailyFacts.body.data.rows[0]).toMatchObject({ date: '2026-08-31', period: { start: '2026-08-31', end: '2026-08-31' } });
    expect(dailyFacts.body.data.rows.map((row: { metrics: { adSpendCents: number | null } }) => row.metrics.adSpendCents)).toEqual([1000, 0]);
    const dailySummary = await request(app).get('/api/content/analysis/summary?reportType=full_domain_ad_product_daily&metricKey=adSpendCents&groupBy=date').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(dailySummary.body.data).toMatchObject({ totals: { value: 1000, entityCount: 1 }, series: [{ key: '2026-08-30', value: 0 }, { key: '2026-08-31', value: 1000 }] });
    await request(app).get('/api/content/imports/summary').set('Authorization', `Bearer ${admin}`).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ coverageStart: '2026-08-30', coverageEnd: '2026-08-31', confirmedRows: 2 }));
  });

  it('supersedes the current fact for a corrected later import rather than double-counting it', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const first = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域商品-初版.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(reportXlsx('full_domain_ad_product_daily', [['日期', '商品ID', '整体消耗'], ['2026-08-31', 'p-corrected', '10']])).expect(201);
    await request(app).post(`/api/content/imports/${first.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);
    const corrected = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域商品-修正版.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(reportXlsx('full_domain_ad_product_daily', [['日期', '商品ID', '整体消耗'], ['2026-08-31', 'p-corrected', '20']])).expect(201);
    await request(app).post(`/api/content/imports/${corrected.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);
    const current = await request(app).get('/api/content/analysis/facts?reportType=full_domain_ad_product_daily&entity=p-corrected').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(current.body.data.total).toBe(1);
    expect(current.body.data.rows[0]?.metrics.adSpendCents).toBe(2000);
    const database = app.locals.stagingDatabase as StagingDatabase;
    await expect(database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM content_analysis_facts WHERE is_current=false AND batch_id=$1', [first.body.data.id])).resolves.toMatchObject({ rows: [{ count: '1' }] });
  });

  it('uses plan and account IDs ahead of left-most names for correction keys', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const checkAndConfirm = async (reportType: ContentImportReportType, filename: string, rows: unknown[][]) => {
      const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent(filename)}`)
        .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(reportXlsx(reportType, rows)).expect(201);
      await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);
    };
    // These headers deliberately put the human-readable name before the ID,
    // matching the supplied plan/account exports.
    await checkAndConfirm('full_domain_ad_plan_daily', '全域推广数据_6～8月计划数据明细.xlsx', [
      ['计划名称', '计划ID', '日期', '整体消耗'],
      ['同名计划', 'PLAN-ONE', '2026-08-01', '1'],
      ['同名计划', 'PLAN-TWO', '2026-08-01', '2']
    ]);
    await checkAndConfirm('full_domain_ad_plan_daily', '全域推广数据_6～8月计划数据明细-更正.xlsx', [
      ['计划名称', '计划ID', '日期', '整体消耗'],
      ['计划更名后', 'PLAN-ONE', '2026-08-01', '3']
    ]);
    await checkAndConfirm('chengfeng_account_daily', '乘风推广-8月抖音号数据明细.xlsx', [
      ['抖音号名称', '抖音号ID', '日期', '消耗'],
      ['同名账号', 'ACCOUNT-ONE', '2026-08-01', '1'],
      ['同名账号', 'ACCOUNT-TWO', '2026-08-01', '2']
    ]);
    await checkAndConfirm('chengfeng_account_daily', '乘风推广-8月抖音号数据明细-更正.xlsx', [
      ['抖音号名称', '抖音号ID', '日期', '消耗'],
      ['账号更名后', 'ACCOUNT-ONE', '2026-08-01', '3']
    ]);
    const database = app.locals.stagingDatabase as StagingDatabase;
    const current = await database.query<{ report_type: string; entity_key: string; entity_name: string; count: string }>(`
      SELECT report_type,entity_key,MAX(entity_name) AS entity_name,COUNT(*)::text AS count
      FROM content_analysis_facts WHERE is_current=true
      GROUP BY report_type,entity_key ORDER BY report_type,entity_key`);
    expect(current.rows).toEqual(expect.arrayContaining([
      { report_type: 'full_domain_ad_plan_daily', entity_key: 'planid=PLAN-ONE', entity_name: '计划更名后', count: '1' },
      { report_type: 'full_domain_ad_plan_daily', entity_key: 'planid=PLAN-TWO', entity_name: '同名计划', count: '1' },
      { report_type: 'chengfeng_account_daily', entity_key: 'accountid=ACCOUNT-ONE', entity_name: '账号更名后', count: '1' },
      { report_type: 'chengfeng_account_daily', entity_key: 'accountid=ACCOUNT-TWO', entity_name: '同名账号', count: '1' }
    ]));
    const historical = await database.query<{ report_type: string; entity_key: string; count: string }>(`
      SELECT report_type,entity_key,COUNT(*)::text AS count FROM content_analysis_facts
      WHERE is_current=false GROUP BY report_type,entity_key ORDER BY report_type,entity_key`);
    expect(historical.rows).toEqual(expect.arrayContaining([
      { report_type: 'full_domain_ad_plan_daily', entity_key: 'planid=PLAN-ONE', count: '1' },
      { report_type: 'chengfeng_account_daily', entity_key: 'accountid=ACCOUNT-ONE', count: '1' }
    ]));
  });

  it('marks later duplicate logical facts rejected before confirmation', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const upload = reportXlsx('full_domain_ad_product_daily', [['日期', '商品ID', '整体消耗'], ['2026-08-31', 'p-duplicate', '10'], ['2026-08-31', 'p-duplicate', '12']]);
    const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域商品-逻辑重复.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(201);
    expect(checked.body.data).toMatchObject({ acceptedRows: 1, rejectedRows: 1 });
    await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({ rejectedRowsAction: 'import_accepted_rows' }).expect(200);
    const database = app.locals.stagingDatabase as StagingDatabase;
    const factCount = await database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM content_analysis_facts WHERE batch_id=$1', [checked.body.data.id]);
    const batch = await database.query<{ status: string; projected_facts: number }>('SELECT status, projected_facts FROM content_import_batches WHERE id=$1', [checked.body.data.id]);
    expect(factCount.rows[0]?.count).toBe('1');
    expect(batch.rows[0]).toMatchObject({ status: 'confirmed', projected_facts: 1 });
  });

  it('returns safe per-reason rejection summaries without exposing source cell values', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const upload = reportXlsx('full_domain_ad_product_daily', [
      ['日期', '商品ID', '商品名称', '整体消耗'],
      ['2026-08-31', 'product-valid', '商品有效', '10'],
      ['2026-08-31', '', '', '10'],
      ['not-a-date', 'product-invalid-date', '日期异常商品', '10'],
      ['2026-08-31', 'product-invalid-metric', '指标异常商品', 'not-a-number'],
      ['2026-08-31', 'product-valid', '商品有效', '12']
    ]);
    const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('拒绝行摘要.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(201);
    expect(checked.body.data).toMatchObject({
      acceptedRows: 1,
      rejectedRows: 4,
      validation: { rejectedRows: { invalidOrIncompleteRows: 4, issues: [
        { code: 'CONTENT_ANALYSIS_LOGICAL_FACT_DUPLICATE', count: 1, sampleRowNumbers: [6] },
        { code: 'CONTENT_ANALYSIS_METRIC_VALUE_INVALID', count: 1, sampleRowNumbers: [5] },
        { code: 'ENTITY_REQUIRED', count: 1, sampleRowNumbers: [3] },
        { code: 'OBSERVATION_DATE_INVALID', count: 1, sampleRowNumbers: [4] }
      ] } }
    });
    const responseText = JSON.stringify(checked.body.data.validation.rejectedRows.issues);
    expect(responseText).not.toContain('product-valid');
    expect(responseText).not.toContain('not-a-number');
  });

  it('recognizes natural works from 作品名称 and a timestamped 发布时间 without a 作品ID', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const upload = reportXlsx('natural_works', [['作品名称', '发布时间', '播放量'], ['无 ID 的自然作品', '2026-08-31 12:30:00', '100']]);
    const checked = await request(app).post('/api/content/imports/check-file?sourceFilename=%E8%87%AA%E7%84%B6%E4%BD%9C%E5%93%81.xlsx').set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(201);
    expect(checked.body.data).toMatchObject({ reportType: 'natural_works', detectedDateStart: '2026-08-31', detectedDateEnd: '2026-08-31', requiresPeriodConfirmation: false });
  });

  it('keeps self-operated and creator video snapshots as separate raw report types', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const selfUpload = reportXlsx('self_commerce_video_period', [['视频ID', '商品曝光次数', '视频观看次数'], ['same-video-1', '12', '90']]);
    const creatorUpload = reportXlsx('creator_commerce_video_period', [['视频ID', '商品曝光次数', '视频观看次数'], ['same-video-1', '12', '90']]);
    const selfBatch = await request(app).post('/api/content/imports/check-file?sourceFilename=8%E6%9C%88%E8%87%AA%E8%90%A5%E7%9F%AD%E8%A7%86%E9%A2%91%E8%AF%A6%E6%83%85%E6%95%B0%E6%8D%AE.xlsx').set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(selfUpload).expect(201);
    const creatorBatch = await request(app).post('/api/content/imports/check-file?sourceFilename=8%E6%9C%88%E8%BE%BE%E4%BA%BA%E7%9F%AD%E8%A7%86%E9%A2%91%E8%AF%A6%E6%83%85%E6%95%B0%E6%8D%AE.xlsx').set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(creatorUpload).expect(201);
    expect(selfBatch.body.data).toMatchObject({ reportType: 'self_commerce_video_period', reportLevel: '自营视频' });
    expect(creatorBatch.body.data).toMatchObject({ reportType: 'creator_commerce_video_period', reportLevel: '达人视频' });
    expect(creatorBatch.body.data.id).not.toBe(selfBatch.body.data.id);
    expect(creatorBatch.body.data.contentFingerprint).not.toBe(selfBatch.body.data.contentFingerprint);
    const selfReplay = await request(app).post('/api/content/imports/check-file?sourceFilename=%E5%A4%8D%E5%88%B6%E4%BB%B6-%E8%87%AA%E8%90%A5%E7%9F%AD%E8%A7%86%E9%A2%91.xlsx').set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(selfUpload).expect(201);
    expect(selfReplay.body.data.id).toBe(selfBatch.body.data.id);
  });

  it('requires the report entity for accepted facts under a complete verified header contract', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const upload = reportXlsx('full_domain_ad_product_daily', [['日期', '商品ID', '商品名称', '整体消耗'], ['2026-08-31', 'p-1', '', '10'], ['2026-08-31', '', '', '20']]);
    const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域商品-实体校验.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(201);
    expect(checked.body.data).toMatchObject({ reportType: 'full_domain_ad_product_daily', recordsAccepted: 1, recordsRejected: 1 });
    const raw = await (app.locals.stagingDatabase as StagingDatabase).query<{ raw_json: string }>('SELECT raw_json FROM content_import_rows WHERE batch_id=$1 AND row_no=2', [checked.body.data.id]);
    const cells = JSON.parse(raw.rows[0]!.raw_json).cells;
    expect(cells).toEqual(expect.arrayContaining([
      { columnIndex: 0, header: '商品ID', value: 'p-1' },
      { columnIndex: 2, header: '日期', value: '2026-08-31' }
    ]));
    const rejected = await (app.locals.stagingDatabase as StagingDatabase).query<{ rejection_code: string }>('SELECT rejection_code FROM content_import_rows WHERE batch_id=$1 AND row_no=3', [checked.body.data.id]);
    expect(rejected.rows[0]?.rejection_code).toBe('ENTITY_REQUIRED');
  });

  it('persists failed inspected files without affecting confirmed coverage', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const unsupported = xlsx([['陌生列一', '陌生列二', '陌生列三'], ['a', 'b', 'c']]);
    await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('未知报表.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(unsupported).expect(422).expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_REPORT_UNSUPPORTED'));
    const failed = await (app.locals.stagingDatabase as StagingDatabase).query<{ status: string; failure_code: string }>("SELECT status, failure_code FROM content_import_batches WHERE source_filename='未知报表.xlsx'");
    expect(failed.rows).toEqual([{ status: 'failed', failure_code: 'CONTENT_IMPORT_REPORT_UNSUPPORTED' }]);
    await request(app).get('/api/content/imports/summary').set('Authorization', `Bearer ${admin}`).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ confirmedBatches: 0, coverageStart: null }));
    const replay = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('未知报表.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(unsupported).expect(201);
    expect(replay.body.data).toMatchObject({ status: 'failed', failureCode: 'CONTENT_IMPORT_REPORT_UNSUPPORTED', canConfirm: false });
    const zeroAccepted = reportXlsx('full_domain_ad_product_daily', [['日期', '商品ID', '商品名称', '整体消耗'], ['2026-08-31', '', '', '10']]);
    await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域商品-空实体.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(zeroAccepted).expect(422).expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_NO_ACCEPTED_ROWS'));
    const failedRaw = await (app.locals.stagingDatabase as StagingDatabase).query<{ rows: string; rejection_code: string }>(`SELECT COUNT(r.id)::text AS rows, MAX(r.rejection_code) AS rejection_code
      FROM content_import_batches b JOIN content_import_rows r ON r.batch_id=b.id WHERE b.source_filename='全域商品-空实体.xlsx'`);
    expect(failedRaw.rows[0]).toEqual({ rows: '1', rejection_code: 'ENTITY_REQUIRED' });
    const malformed = Buffer.from('this is not an xlsx');
    await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('损坏.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(malformed).expect(422).expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_XLSX_INVALID'));
    const malformedBatch = await (app.locals.stagingDatabase as StagingDatabase).query<{ status: string; checked_by: string; failure_code: string }>("SELECT status, checked_by, failure_code FROM content_import_batches WHERE source_filename='损坏.xlsx'");
    expect(malformedBatch.rows[0]).toMatchObject({ status: 'failed', checked_by: expect.any(String), failure_code: 'CONTENT_IMPORT_XLSX_INVALID' });
  });

  it('records a request-scoped failed batch when the raw XLSX body exceeds the transport limit', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const tooLarge = Buffer.alloc(20 * 1024 * 1024 + 1, 1);
    const response = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('超限.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(tooLarge).expect(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    const failed = await (app.locals.stagingDatabase as StagingDatabase).query<{ failure_code: string; checked_by: string; failure_request_id: string }>("SELECT failure_code, checked_by, failure_request_id FROM content_import_batches WHERE source_filename='超限.xlsx'");
    expect(failed.rows[0]).toMatchObject({ failure_code: 'CONTENT_IMPORT_UPLOAD_TOO_LARGE', checked_by: expect.any(String), failure_request_id: response.body.error.requestId });
  });

  it('rejects a sparse far-right XFD cell before allocating its 16,384-column row', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const upload = xlsxWithSheetData('<row r="1"><c r="A1" t="inlineStr"><is><t>日期</t></is></c><c r="B1" t="inlineStr"><is><t>商品ID</t></is></c><c r="C1" t="inlineStr"><is><t>整体消耗</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>2026-08-31</t></is></c><c r="B2" t="inlineStr"><is><t>p-1</t></is></c><c r="C2" t="inlineStr"><is><t>10</t></is></c><c r="XFD2" t="inlineStr"><is><t>远端列</t></is></c></row>');
    expect(() => inspectOutboundWorkbookBuffer(upload, '全域商品-远端列.xlsx', {
      ...OUTBOUND_WORKBOOK_UPLOAD_LIMITS,
      maxColumns: 256
    })).toThrow('XLSX 列数超过 256 列上限');
    await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域商品-远端列.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(422).expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_XLSX_INVALID'));
    const failed = await (app.locals.stagingDatabase as StagingDatabase).query<{ failure_code: string }>("SELECT failure_code FROM content_import_batches WHERE source_filename='全域商品-远端列.xlsx'");
    expect(failed.rows[0]?.failure_code).toBe('CONTENT_IMPORT_XLSX_INVALID');
  });

  it('persists more than one raw-row insert chunk without losing accepted facts', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const rows: unknown[][] = [['日期', '商品ID', '整体消耗']];
    for (let index = 0; index < 501; index += 1) rows.push(['2026-08-31', `p-${index}`, String(index)]);
    const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域商品-501行.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(reportXlsx('full_domain_ad_product_daily', rows)).expect(201);
    expect(checked.body.data).toMatchObject({ recordsRead: 501, recordsAccepted: 501, recordsRejected: 0 });
    const stored = await (app.locals.stagingDatabase as StagingDatabase).query<{ rows: string }>('SELECT COUNT(*)::text AS rows FROM content_import_rows WHERE batch_id=$1', [checked.body.data.id]);
    expect(stored.rows[0]?.rows).toBe('501');
  });

  it('exposes projected facts through the internal analysis contract, masks sensitive fields, and never averages a period percentage', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321'); const reader = await token(app, 'content-import-reader', 'ContentReader123!');
    const upload = reportXlsx('self_commerce_video_period', [['视频ID', '商品曝光次数', '完播率', '投放消耗(元)'], ['video-1', '12', '56.7%', '12.34']]);
    const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('自营视频-分析.xlsx')}`).set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(upload).expect(201);
    await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({ periodStart: '2026-08-01', periodEnd: '2026-08-31' }).expect(200);
    const facts = await request(app).get('/api/content/analysis/facts?reportType=self_commerce_video_period').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(facts.body.data).toMatchObject({ canViewSensitiveMetrics: true });
    expect(facts.body.data.rows[0]).toMatchObject({ grain: 'period_snapshot', date: null, period: { start: '2026-08-01', end: '2026-08-31' }, metrics: { productImpressions: 12, adSpendCents: 1234 } });
    expect(facts.body.data.rows[0].metrics.completionRate).toBeCloseTo(0.567, 10);
    expect(JSON.stringify(facts.body)).not.toContain('raw_json');
    const maskedFacts = await request(app).get('/api/content/analysis/facts?reportType=self_commerce_video_period').set('Authorization', `Bearer ${reader}`).expect(200);
    expect(maskedFacts.body.data.canViewSensitiveMetrics).toBe(false);
    expect(maskedFacts.body.data.rows[0]).toMatchObject({ metrics: { productImpressions: 12, adSpendCents: null } });
    await request(app).get('/api/content/analysis/facts?reportType=self_commerce_video_period&dateFrom=2026-02-31').set('Authorization', `Bearer ${admin}`).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('CONTENT_ANALYSIS_DATE_INVALID'));
    const overlappingPeriod = await request(app).get('/api/content/analysis/facts?reportType=self_commerce_video_period&dateFrom=2026-08-15&dateTo=2026-09-01').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(overlappingPeriod.body.data.rows).toHaveLength(1);
    const catalog = await request(app).get('/api/content/analysis/catalog').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(catalog.body.data.reportTypes.find((item: { reportType: string }) => item.reportType === 'self_commerce_video_period')).toMatchObject({ originPlatform: '抖音电商罗盘', dimensions: expect.arrayContaining([expect.objectContaining({ key: 'productId', label: '货品编号' })]), metrics: expect.arrayContaining([expect.objectContaining({ key: 'completionRate', unit: 'percent' })]) });
    const natural = catalog.body.data.reportTypes.find((item: { reportType: string }) => item.reportType === 'natural_works');
    expect(natural.metrics).not.toEqual(expect.arrayContaining([expect.objectContaining({ key: 'adSpendCents' })]));
    const material = catalog.body.data.reportTypes.find((item: { reportType: string }) => item.reportType === 'full_domain_ad_material_daily');
    expect(material.metrics).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'overallImpressions' }), expect.objectContaining({ key: 'overallPaymentRoi' }), expect.objectContaining({ key: 'comprehensiveCostCents' })]));
    expect(material.metrics).not.toEqual(expect.arrayContaining([expect.objectContaining({ key: 'roi' }), expect.objectContaining({ key: 'oneHourRefundOrderCount' })]));
    const selfVideo = catalog.body.data.reportTypes.find((item: { reportType: string }) => item.reportType === 'self_commerce_video_period');
    expect(selfVideo).toMatchObject({ factCount: 1, latestConfirmedAt: expect.any(String) });
    expect(catalog.body.data.reportTypes[0]).toMatchObject({ reportType: 'self_commerce_video_period', factCount: 1 });
    expect(selfVideo.metrics).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'adSpendCents' }), expect.objectContaining({ key: 'liveStreamRoomPaymentCents' }), expect.objectContaining({ key: 'productImpressionTransactionRate' })]));
    const completion = await request(app).get('/api/content/analysis/summary?reportType=self_commerce_video_period&metricKey=completionRate&groupBy=entity').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(completion.body.data).toMatchObject({ totals: { value: null, entityCount: 1 } });
    expect(completion.body.data.selection).toMatchObject({ groupBy: 'entity', mappingVersion: expect.any(String) });
    expect(completion.body.data.series[0].value).toBeCloseTo(0.567, 10);
    expect(completion.body.data.warnings.join(' ')).toContain('不可相加');
    await request(app).get('/api/content/analysis/summary?reportType=self_commerce_video_period&metricKey=completionRate&unknownSelector=nope').set('Authorization', `Bearer ${admin}`).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('CONTENT_ANALYSIS_QUERY_UNKNOWN'));
    await request(app).get('/api/content/analysis/summary?reportType=self_commerce_video_period&metricKey=completionRate&metricKey=playCount').set('Authorization', `Bearer ${admin}`).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('CONTENT_ANALYSIS_QUERY_INVALID'));
  });

  it('marks invalid canonical metric values rejected during check without accepting a null projection', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const rejectDuringCheck = async (reportType: ContentImportReportType, filename: string, header: string, value: string) => {
      const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent(filename)}`)
        .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
        .send(reportXlsx(reportType, [[reportType === 'natural_works' ? '作品名称' : '视频ID', header], ['valid-metric', '1'], ['invalid-metric', value]])).expect(201);
      expect(checked.body.data).toMatchObject({ acceptedRows: 1, rejectedRows: 1 });
      const rawRejected = await (app.locals.stagingDatabase as StagingDatabase).query<{ rejection_code: string }>(
        'SELECT rejection_code FROM content_import_rows WHERE batch_id=$1 AND row_status=\'rejected\'', [checked.body.data.id]);
      expect(rawRejected.rows).toEqual([{ rejection_code: 'CONTENT_ANALYSIS_METRIC_VALUE_INVALID' }]);
      expect(checked.body.data.warnings.join(' ')).toContain('指标值或重复事实');
      await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
        .send({ periodStart: '2026-08-01', periodEnd: '2026-08-31' }).expect(422)
        .expect(({ body }) => expect(body.error.code).toBe('CONTENT_IMPORT_REJECTED_ROWS_ACTION_REQUIRED'));
      await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
        .send(reportType === 'natural_works' ? { rejectedRowsAction: 'import_accepted_rows' } : { periodStart: '2026-08-01', periodEnd: '2026-08-31', rejectedRowsAction: 'import_accepted_rows' }).expect(200);
      const database = app.locals.stagingDatabase as StagingDatabase;
      const [batch, facts] = await Promise.all([
        database.query<{ status: string }>('SELECT status FROM content_import_batches WHERE id=$1', [checked.body.data.id]),
        database.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM content_analysis_facts WHERE batch_id=$1', [checked.body.data.id])
      ]);
      expect(batch.rows[0]?.status).toBe('confirmed');
      expect(facts.rows[0]?.count).toBe('1');
    };
    await rejectDuringCheck('self_commerce_video_period', '自营视频-负数播放量.xlsx', '视频观看次数', '-1');
    await rejectDuringCheck('self_commerce_video_period', '自营视频-小数播放量.xlsx', '视频观看次数', '1.5');
    await rejectDuringCheck('self_commerce_video_period', '自营视频-负数消耗.xlsx', '投放消耗(元)', '-0.01');
    await rejectDuringCheck('self_commerce_video_period', '自营视频-超范围完播率.xlsx', '完播率', '101%');
    await rejectDuringCheck('self_commerce_video_period', '自营视频-非数值播放量.xlsx', '视频观看次数', 'not-a-number');
    await rejectDuringCheck('natural_works', '自然作品-负播放时长.xlsx', '平均播放时长', '-0.1');
    await rejectDuringCheck('self_commerce_video_period', '自营视频-超大播放量.xlsx', '视频观看次数', '9007199254740992');
    await rejectDuringCheck('self_commerce_video_period', '自营视频-超大消耗.xlsx', '投放消耗(元)', '90071992547410');
  });

  it('treats audited missing-value placeholders as unknown metrics rather than zero or a confirmation error', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('自营视频-指标缺失占位符.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
      .send(reportXlsx('self_commerce_video_period', [['视频ID', '商品曝光次数', '投放消耗(元)', '完播率'], ['placeholder-metric', '1', '-', '--']])).expect(201);
    await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
      .send({ periodStart: '2026-08-01', periodEnd: '2026-08-31' }).expect(200);
    const facts = await request(app).get('/api/content/analysis/facts?reportType=self_commerce_video_period').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(facts.body.data.rows).toHaveLength(1);
    expect(facts.body.data.rows[0].metrics).toMatchObject({ productImpressions: 1 });
    for (const key of ['adSpendCents', 'completionRate']) {
      expect(facts.body.data.rows[0].metrics).not.toHaveProperty(key);
    }
  });

  it('keeps action percentages above 100 percent while rejecting impossible probability-style rates', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const self = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('自营视频-商品曝光点击率.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
      .send(reportXlsx('self_commerce_video_period', [['视频ID', '商品曝光次数', '商品曝光点击率（次数）'], ['multi-action', '1', '150.00%']])).expect(201);
    await request(app).post(`/api/content/imports/${self.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
      .send({ periodStart: '2026-08-01', periodEnd: '2026-08-31' }).expect(200);
    const fullDomain = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域推广-视频点击率.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
      .send(reportXlsx('full_domain_ad_material_daily', [['素材ID', '素材视频名称', '日期', '整体点击率'], ['material-multi-action', '多次点击素材', '2026-08-01', '200.00%']])).expect(201);
    expect(fullDomain.body.data.reportType).toBe('full_domain_ad_material_daily');
    await request(app).post(`/api/content/imports/${fullDomain.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);
    const selfFacts = await request(app).get('/api/content/analysis/facts?reportType=self_commerce_video_period').set('Authorization', `Bearer ${admin}`).expect(200);
    const materialFacts = await request(app).get('/api/content/analysis/facts?reportType=full_domain_ad_material_daily').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(selfFacts.body.data.rows[0].metrics.productImpressionClickRate).toBeCloseTo(1.5, 10);
    expect(materialFacts.body.data.rows[0].metrics.overallClickRate).toBeCloseTo(2, 10);
  });

  it('pages non-additive observations with a hard response ceiling', async () => {
    const app = await appForTest(); const admin = await token(app, 'junyu', 'Admin123321');
    const rows: unknown[][] = [['视频ID', '商品曝光次数', '完播率']];
    for (let index = 0; index < 101; index += 1) rows.push([`page-${index}`, '1', '50%']);
    const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('自营视频-非可加分页.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(reportXlsx('self_commerce_video_period', rows)).expect(201);
    await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
      .send({ periodStart: '2026-08-01', periodEnd: '2026-08-31' }).expect(200);
    const first = await request(app).get('/api/content/analysis/summary?reportType=self_commerce_video_period&metricKey=completionRate&groupBy=entity&pageSize=100')
      .set('Authorization', `Bearer ${admin}`).expect(200);
    expect(first.body.data.series).toHaveLength(100);
    expect(first.body.data.seriesPagination).toEqual({ page: 1, pageSize: 100, total: 101, totalPages: 2, hasMore: true });
    const second = await request(app).get('/api/content/analysis/summary?reportType=self_commerce_video_period&metricKey=completionRate&groupBy=entity&page=2&pageSize=100')
      .set('Authorization', `Bearer ${admin}`).expect(200);
    expect(second.body.data.series).toHaveLength(1);
    expect(second.body.data.seriesPagination).toEqual({ page: 2, pageSize: 100, total: 101, totalPages: 2, hasMore: false });
  });

  it('builds canonical content entities only from explicit IDs while retaining source-grain facts and unmatched works', async () => {
    const app = await appForTest();
    const admin = await token(app, 'junyu', 'Admin123321');
    const reader = await token(app, 'content-import-reader', 'ContentReader123!');
    const checkAndConfirm = async (reportType: ContentImportReportType, filename: string, rows: unknown[][], period?: { start: string; end: string }) => {
      const checked = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent(filename)}`)
        .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream').send(reportXlsx(reportType, rows)).expect(201);
      await request(app).post(`/api/content/imports/${checked.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
        .send(period ? { periodStart: period.start, periodEnd: period.end } : {}).expect(200);
    };
    await checkAndConfirm('natural_works', '6月作品列表导出.xlsx', [
      ['作品名称', '发布时间', '播放量'],
      ['未映射自然作品', '2026-08-20 10:00:00', '100']
    ]);
    // A work-snapshot correction must use the explicit content ID rather than
    // the title or publication timestamp when superseding its previous fact.
    await checkAndConfirm('self_commerce_video_period', '8月自营短视频详情数据.xlsx', [
      ['视频ID', '视频标题', '商品曝光次数', '整体消耗'],
      ['D-ONE', '同一作品更名后标题', '20', '12.34'],
      ['D-TWO', '同名但不同 ID', '30', '20.00']
    ], { start: '2026-08-01', end: '2026-08-31' });
    await checkAndConfirm('self_commerce_video_period', '8月自营短视频详情数据-更正.xlsx', [
      ['视频ID', '视频标题', '商品曝光次数', '投放消耗(元)', '完播率'],
      ['D-ONE', '自营报表更正后的标题', '25', '56.78', '56.7%']
    ], { start: '2026-08-01', end: '2026-08-31' });
    await checkAndConfirm('creator_commerce_video_period', '8月达人短视频详情数据.xlsx', [
      ['视频ID', '视频标题', '商品曝光次数'],
      ['D-ONE', '达人报表中的另一个标题', '40']
    ], { start: '2026-08-01', end: '2026-08-31' });

    const entities = await request(app).get('/api/content/entities?page=1&pageSize=100').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(entities.body.data).toMatchObject({ total: 2, unmatchedFactCount: 1, pageSize: 100, canViewSensitiveMetrics: true });
    const one = entities.body.data.rows.find((row: { contentId: string }) => row.contentId === 'D-ONE');
    const two = entities.body.data.rows.find((row: { contentId: string }) => row.contentId === 'D-TWO');
    expect(one).toMatchObject({ factCount: 2, sourceSystems: ['douyin_compass'] });
    expect(two).toMatchObject({ factCount: 1 });
    expect(one.displayName).toBe('达人报表中的另一个标题');
    expect(one.fields).toHaveProperty('self_commerce_video_period:adSpendCents');
    expect(one.fields['self_commerce_video_period:adSpendCents'].value).toBe(5678);
    expect(one.fields['self_commerce_video_period:completionRate'].value).toBeCloseTo(0.567, 10);
    const masked = await request(app).get('/api/content/entities?contentId=D-ONE').set('Authorization', `Bearer ${reader}`).expect(200);
    expect(masked.body.data.rows[0].fields['self_commerce_video_period:adSpendCents'].value).toBeNull();
    expect(masked.body.data.rows[0].fields['self_commerce_video_period:productImpressions'].value).toBe(25);
    const linkedFacts = await request(app).get('/api/content/analysis/facts?contentId=D-ONE&pageSize=100').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(linkedFacts.body.data.rows).toHaveLength(2);
    expect(linkedFacts.body.data.rows.every((row: { canonicalContent: { contentId: string }; sourceSystem: string }) => row.canonicalContent.contentId === 'D-ONE' && row.sourceSystem === 'douyin_compass')).toBe(true);
    const noIdFact = (await request(app).get('/api/content/analysis/facts?reportType=natural_works&pageSize=100').set('Authorization', `Bearer ${admin}`).expect(200)).body.data.rows
      .find((row: { entity: { name: string }; canonicalContent: unknown }) => row.entity.name === '未映射自然作品' && row.canonicalContent === null);
    expect(noIdFact?.canonicalContent).toBeNull();

    const key = (await request(app).post('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`)
      .send({ name: 'canonical entity regression', purpose: 'external_api', expiresInDays: 7, scopes: ['content.read'] }).expect(201)).body.data.secret as string;
    const externalEntities = await mcpRead(app, '/api/external/v1/content-entities?contentId=D-ONE&page=1&pageSize=100').set('X-API-Key', key).expect(200);
    expect(externalEntities.body.data).toMatchObject({ unmatchedFactCount: 1, pagination: { total: 1 }, rows: [expect.objectContaining({ contentId: 'D-ONE' })] });
    expect(externalEntities.body.data.rows[0].fields['self_commerce_video_period:adSpendCents'].value).toBeNull();
    const externalFacts = await mcpRead(app, '/api/external/v1/content-facts?contentId=D-ONE&page=1&pageSize=100').set('X-API-Key', key).expect(200);
    expect(externalFacts.body.data.rows).toHaveLength(2);
    await mcpRead(app, '/api/external/v1/content-entities?contentId=D-ONE&contentId=D-TWO').set('X-API-Key', key).expect(422);
    await mcpRead(app, '/api/external/v1/content-facts?contentId=D-ONE&unknownSelector=nope').set('X-API-Key', key).expect(422);
  });

  it('keeps material and plan product labels across daily reimports and refuses overlapping period windows by default', async () => {
    const app = await appForTest();
    const admin = await token(app, 'junyu', 'Admin123321');
    const reader = await token(app, 'content-import-reader', 'ContentReader123!');
    const database = app.locals.stagingDatabase as StagingDatabase;
    await database.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)').run(
      'P-CONTENT-LABEL', 'P-CONTENT-LABEL', '本地验收·内容标注产品', '启用', '{}'
    );

    const firstMaterial = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域素材-6至8月.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
      .send(reportXlsx('full_domain_ad_material_daily', [
        ['素材ID', '素材名称', '日期', '整体消耗'],
        ['MAT-ONE', '本地验收素材', '2026-06-01', '10'],
        ['MAT-ONE', '本地验收素材', '2026-08-01', '20']
      ])).expect(201);
    await request(app).post(`/api/content/imports/${firstMaterial.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);

    const placeholder = await database.query<{ product_id: string | null; object_key: string }>('SELECT object_key, product_id FROM content_object_classifications WHERE object_kind=$1', ['material']);
    expect(placeholder.rows).toEqual([expect.objectContaining({ object_key: 'materialid=MAT-ONE', product_id: null })]);

    const linked = await request(app).patch('/api/content/object-classifications').set('Authorization', `Bearer ${admin}`)
      .send({ objectKind: 'material', objectKey: 'materialid=MAT-ONE', productId: 'P-CONTENT-LABEL' }).expect(200);
    expect(linked.body.data).toMatchObject({ objectKind: 'material', objectKey: 'materialid=MAT-ONE', productId: 'P-CONTENT-LABEL', productName: '本地验收·内容标注产品' });

    await request(app).patch('/api/content/object-classifications').set('Authorization', `Bearer ${reader}`)
      .send({ objectKind: 'material', objectKey: 'materialid=MAT-ONE', productId: 'P-CONTENT-LABEL' }).expect(403);
    await request(app).patch('/api/content/object-classifications').set('Authorization', `Bearer ${admin}`)
      .send({ objectKind: 'material', objectKey: 'materialid=MAT-ONE', productId: 'P-MISSING' }).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('CONTENT_PRODUCT_INVALID'));
    await request(app).patch('/api/content/object-classifications').set('Authorization', `Bearer ${admin}`)
      .send({ objectKind: 'material', objectKey: 'materialid=UNKNOWN', productId: 'P-CONTENT-LABEL' }).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('CONTENT_OBJECT_NOT_FOUND'));

    const secondMaterial = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('全域素材-6至10月.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
      .send(reportXlsx('full_domain_ad_material_daily', [
        ['素材ID', '素材名称', '日期', '整体消耗'],
        ['MAT-ONE', '本地验收素材', '2026-06-01', '30'],
        ['MAT-ONE', '本地验收素材', '2026-10-01', '40']
      ])).expect(201);
    await request(app).post(`/api/content/imports/${secondMaterial.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`).send({}).expect(200);

    const juneFacts = await request(app).get('/api/content/analysis/facts?reportType=full_domain_ad_material_daily&dateFrom=2026-06-01&dateTo=2026-06-01').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(juneFacts.body.data.rows).toHaveLength(1);
    expect(juneFacts.body.data.rows[0]).toMatchObject({
      metrics: { adSpendCents: 3000 },
      classification: { productId: 'P-CONTENT-LABEL', productName: '本地验收·内容标注产品' }
    });
    const maskedFacts = await request(app).get('/api/content/analysis/facts?reportType=full_domain_ad_material_daily&productId=P-CONTENT-LABEL').set('Authorization', `Bearer ${reader}`).expect(200);
    expect(maskedFacts.body.data.rows[0]).toMatchObject({
      metrics: { adSpendCents: null },
      classification: { productId: 'P-CONTENT-LABEL', productName: '本地验收·内容标注产品' }
    });
    const unlinked = await request(app).get('/api/content/analysis/facts?reportType=full_domain_ad_material_daily&productStatus=unlinked').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(unlinked.body.data.rows).toHaveLength(0);
    const linkedOnly = await request(app).get('/api/content/analysis/facts?reportType=full_domain_ad_material_daily&productStatus=linked').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(linkedOnly.body.data.total).toBe(3);

    const firstPeriod = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('自营视频-6至8月.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
      .send(reportXlsx('self_commerce_video_period', [['视频ID', '商品曝光次数'], ['video-overlap', '10']])).expect(201);
    await request(app).post(`/api/content/imports/${firstPeriod.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
      .send({ periodStart: '2026-06-01', periodEnd: '2026-08-31' }).expect(200);

    const overlapping = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('自营视频-6至10月.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
      .send(reportXlsx('self_commerce_video_period', [['视频ID', '商品曝光次数'], ['video-overlap', '99']])).expect(201);
    const overlapDenied = await request(app).post(`/api/content/imports/${overlapping.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
      .send({ periodStart: '2026-06-01', periodEnd: '2026-10-31' }).expect(409);
    expect(overlapDenied.body.error).toMatchObject({ code: 'CONTENT_IMPORT_PERIOD_OVERLAP' });
    expect(overlapDenied.body.error.details.sampleEntityKeys).toContain('contentid=video-overlap');
    const stillChecked = await database.query<{ status: string }>('SELECT status FROM content_import_batches WHERE id=$1', [overlapping.body.data.id]);
    expect(stillChecked.rows[0]?.status).toBe('checked');
    const currentBeforeReplace = await database.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM content_analysis_facts WHERE report_type='self_commerce_video_period' AND entity_key='contentid=video-overlap' AND is_current=true");
    expect(currentBeforeReplace.rows[0]?.count).toBe('1');

    await request(app).post(`/api/content/imports/${overlapping.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
      .send({ periodStart: '2026-06-01', periodEnd: '2026-10-31', replaceOverlappingPeriods: true }).expect(200);
    const currentAfterReplace = await request(app).get('/api/content/analysis/facts?reportType=self_commerce_video_period&entity=video-overlap').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(currentAfterReplace.body.data.rows).toHaveLength(1);
    expect(currentAfterReplace.body.data.rows[0]).toMatchObject({ period: { start: '2026-06-01', end: '2026-10-31' }, classification: null, metrics: { productImpressions: 99 } });

    const laterWindow = await request(app).post(`/api/content/imports/check-file?sourceFilename=${encodeURIComponent('自营视频-11月.xlsx')}`)
      .set('Authorization', `Bearer ${admin}`).set('Content-Type', 'application/octet-stream')
      .send(reportXlsx('self_commerce_video_period', [['视频ID', '商品曝光次数'], ['video-overlap', '5']])).expect(201);
    await request(app).post(`/api/content/imports/${laterWindow.body.data.id}/confirm`).set('Authorization', `Bearer ${admin}`)
      .send({ periodStart: '2026-11-01', periodEnd: '2026-11-30' }).expect(200);
    const bothWindows = await request(app).get('/api/content/analysis/facts?reportType=self_commerce_video_period&entity=video-overlap').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(bothWindows.body.data.rows).toHaveLength(2);

    const changeLogs = await database.query<{ summary_json: string; action: string }>('SELECT action, summary_json FROM content_object_change_logs');
    expect(changeLogs.rows).toEqual([expect.objectContaining({ action: 'content.object-classification.updated' })]);
    expect(changeLogs.rows[0]?.summary_json).not.toMatch(/adSpend|消耗|token/i);
  });
});
