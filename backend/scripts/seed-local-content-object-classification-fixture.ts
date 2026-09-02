import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { loadConfig } from '../src/config.js';
import { openStagingDatabase, queryOne } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPostgresRepositories } from '../src/db/repositories/postgresRepositories.js';
import { contentAnalysisReportProfiles } from '../src/workflows/contentAnalysis.js';
import { checkContentImportFile, confirmContentImport } from '../src/workflows/contentImports.js';
import { updateContentObjectClassification } from '../src/workflows/contentObjectClassification.js';

const prefix = '本地验收·内容标注·';
const actor = `${prefix}fixture`;
const materialId = 'LOCAL-MAT-001';
const planId = 'LOCAL-PLAN-001';
const periodVideoId = 'LOCAL-PERIOD-001';
const linkedVideoId = 'LOCAL-VIDEO-LINKED';
const shopProductId = 'LOCAL-SHOP-001';
const localAccountId = 'CA-LOCAL-CONTENT-LABEL';

export function assertLocalContentObjectClassificationFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_CONTENT_OBJECT_CLASSIFICATION_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_CONTENT_OBJECT_CLASSIFICATION_FIXTURE=YES for the explicit local-only acceptance fixture.');
  }
  if (environment.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error('Refusing to run. NODE_ENV=production is never a valid local acceptance-fixture target.');
  }
  const host = environment.PGHOST?.trim();
  const database = environment.PGDATABASE?.trim();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error('Refusing to run. PGHOST must be exactly 127.0.0.1, localhost, or ::1.');
  }
  const isCogentiaLocalDatabase = database != null
    && /^cogentia(?:[-_][a-z0-9]+)*[-_]local$/i.test(database)
    && !/(staging|prod|production)/i.test(database);
  if (!isCogentiaLocalDatabase) {
    throw new Error('Refusing to run. PGDATABASE must be a Cogentia-owned local database such as cogentia-local or cogentia_content_local.');
  }
  if (environment.DATABASE_URL) {
    throw new Error('Refusing to run. Use explicit local PGHOST/PGDATABASE variables; DATABASE_URL is not accepted by this fixture.');
  }
}

function escapeXml(value: unknown) {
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
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function xlsx(rows: unknown[][]) {
  const sheetData = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((cell, cellIndex) => `<c r="${columnName(cellIndex)}${rowIndex + 1}" t="str"><v>${escapeXml(cell)}</v></c>`).join('')}</row>`).join('');
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="本地验收" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetData}</sheetData></worksheet>`)
  }));
}

function defaultContractCell(header: string, observationDate: string) {
  if (header === '日期' || header.includes('创建时间')) return observationDate;
  if (header.includes('发布时间')) return `${observationDate} 08:00:00`;
  if (header.includes('率')) return '10%';
  if (header.includes('ROI')) return '1.5';
  if (header.includes('ID')) return `${prefix}${header}`;
  if (/(次数|数|量|金额|消耗|成本|费用|佣金|时长|展示|点击|订单|千次)/u.test(header)) return '1';
  if (header.includes('链接')) return 'https://local.invalid/content-object-classification-fixture';
  return `${prefix}${header}`;
}

function reportWorkbook(reportType: string, rows: ReadonlyArray<Readonly<Record<string, string>>>) {
  const profile = contentAnalysisReportProfiles.find((candidate) => candidate.reportType === reportType);
  if (!profile) throw new Error(`Fixture reportType is not supported: ${reportType}`);
  return xlsx([
    [...profile.sourceHeaders],
    ...rows.map((values) => {
      const observationDate = values['日期'] ?? '2026-08-01';
      return profile.sourceHeaders.map((header) => values[header] ?? defaultContractCell(header, observationDate));
    })
  ]);
}

async function seedFixture() {
  assertLocalContentObjectClassificationFixtureTarget();
  const config = loadConfig();
  const database = openStagingDatabase(config.databaseUrl);
  try {
    await runMigrations(database);
    let product = await queryOne<{ product_id: string; product_name: string }>(database, `SELECT product_id, product_name FROM products WHERE status NOT IN ('archived', '已归档') ORDER BY updated_at DESC, product_id LIMIT 1`);
    if (!product) {
      const created = await createPostgresRepositories(database).products.createProduct({
        productCode: 'LOCAL-CONTENT-LABEL-01',
        productName: `${prefix}产品`,
        brandName: `${prefix}品牌`,
        category: `${prefix}品类`,
        specification: `${prefix}规格`,
        status: '启用'
      }, actor);
      product = { product_id: created.productId, product_name: created.productName };
    }

    const materialJuneAugust = await checkContentImportFile(database, reportWorkbook('full_domain_ad_material_daily', [
      { 素材ID: materialId, 素材视频名称: `${prefix}素材A`, 日期: '2026-06-01', 整体消耗: '10' },
      { 素材ID: materialId, 素材视频名称: `${prefix}素材A`, 日期: '2026-08-01', 整体消耗: '20' }
    ]), `${prefix}全域素材-6至8月.xlsx`, actor);
    await confirmContentImport(database, materialJuneAugust.id, {}, actor);

    const plan = await checkContentImportFile(database, reportWorkbook('full_domain_ad_plan_daily', [
      { 计划ID: planId, 计划名称: `${prefix}计划A`, 日期: '2026-08-01', 整体消耗: '15' }
    ]), `${prefix}全域计划-8月.xlsx`, actor);
    await confirmContentImport(database, plan.id, {}, actor);

    await updateContentObjectClassification(database, {
      objectKind: 'material',
      objectKey: `materialid=${materialId}`,
      productId: product.product_id
    }, actor);

    await database.query(
      `INSERT INTO content_accounts(id, platform, account_name, status, data_json)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [localAccountId, 'douyin', `${prefix}账号`, 'active', '{}']
    );
    await database.query(
      `INSERT INTO content_videos(id, title, account_id, ownership_type, product_id, promotion_status, review_status, published_at, source_primary, status, data_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
       ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, product_id=EXCLUDED.product_id, updated_at=CURRENT_TIMESTAMP`,
      [linkedVideoId, `${prefix}已绑定视频`, localAccountId, 'self_operated', product.product_id, 'organic', 'pending', '2026-08-20T08:00:00Z', 'manual', 'active', '{}']
    );
    await database.query(
      `INSERT INTO content_videos(id, title, account_id, ownership_type, product_id, promotion_status, review_status, published_at, source_primary, status, data_json)
       VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8, $9, $10::jsonb)
       ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, product_id=NULL, updated_at=CURRENT_TIMESTAMP`,
      [periodVideoId, `${prefix}待关联周期视频`, localAccountId, 'self_operated', 'organic', 'pending', '2026-08-21T08:00:00Z', 'manual', 'active', '{}']
    );

    const materialJuneOctober = await checkContentImportFile(database, reportWorkbook('full_domain_ad_material_daily', [
      { 素材ID: materialId, 素材视频名称: `${prefix}素材A`, 日期: '2026-06-01', 整体消耗: '30' },
      { 素材ID: materialId, 素材视频名称: `${prefix}素材A`, 日期: '2026-10-01', 整体消耗: '40' }
    ]), `${prefix}全域素材-6至10月.xlsx`, actor);
    await confirmContentImport(database, materialJuneOctober.id, {}, actor);

    const shopProduct = await checkContentImportFile(database, reportWorkbook('full_domain_ad_product_daily', [
      { 商品ID: shopProductId, 商品名称: product.product_name, 日期: '2026-08-01', 整体消耗: '18' }
    ]), `${prefix}全域商品-8月.xlsx`, actor);
    await confirmContentImport(database, shopProduct.id, {}, actor);

    const period = await checkContentImportFile(database, reportWorkbook('self_commerce_video_period', [
      { 视频ID: periodVideoId, 视频标题: `${prefix}待关联周期视频`, 带货商品ID: shopProductId, 商品曝光次数: '10' }
    ]), `${prefix}自营视频-6至8月.xlsx`, actor);
    await confirmContentImport(database, period.id, { periodStart: '2026-06-01', periodEnd: '2026-08-31' }, actor);

    const overlappingPeriodWorkbook = reportWorkbook('self_commerce_video_period', [
      { 视频ID: periodVideoId, 视频标题: `${prefix}待关联周期视频`, 带货商品ID: shopProductId, 商品曝光次数: '25' }
    ]);
    await checkContentImportFile(database, overlappingPeriodWorkbook, `${prefix}自营视频-6至10月.xlsx`, actor);
    const overlappingPeriodPath = join(tmpdir(), 'cogentia-local-content-period-overlap.xlsx');
    writeFileSync(overlappingPeriodPath, overlappingPeriodWorkbook);

    console.info(`${prefix}本机验收数据已就绪。打开 /content/products：素材 ${materialId} 与视频 ${linkedVideoId} 属于产品 ${product.product_id}（${product.product_name}）；计划 ${planId} 与视频 ${periodVideoId} 在待关联队列；店品 ${shopProductId} 与产品同名但仍待确认映射，确认后 ${periodVideoId} 才出现应用建议。周期视频已确认 2026-06-01 至 2026-08-31。导入 ${overlappingPeriodPath} 并确认 2026-06-01 至 2026-10-31 应提示周期窗口会重复计算。`);
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await seedFixture();
