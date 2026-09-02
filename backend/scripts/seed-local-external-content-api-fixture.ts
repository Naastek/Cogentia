import { pathToFileURL } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { loadConfig } from '../src/config.js';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { contentAnalysisReportProfiles } from '../src/workflows/contentAnalysis.js';
import { checkContentImportFile, confirmContentImport } from '../src/workflows/contentImports.js';

const prefix = '本地验收·外部内容 API·';
const actor = `${prefix}fixture`;

export function assertLocalExternalContentApiFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_EXTERNAL_CONTENT_API_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_EXTERNAL_CONTENT_API_FIXTURE=YES for the explicit local-only acceptance fixture.');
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
    throw new Error('Refusing to run. PGDATABASE must be a Cogentia-owned local database such as cogentia-local or cogentia_external_content_local.');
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

function defaultContractCell(header: string) {
  if (header === '日期' || header.includes('创建时间')) return '2026-08-31';
  if (header.includes('发布时间')) return '2026-08-31 08:00:00';
  if (header.includes('率')) return '10%';
  if (header.includes('ROI')) return '1.5';
  if (header.includes('ID')) return `${prefix}${header}`;
  if (/(次数|数|量|金额|消耗|成本|费用|佣金|时长|展示|点击|订单|千次)/u.test(header)) return '1';
  if (header.includes('链接')) return 'https://local.invalid/external-content-api-fixture';
  return `${prefix}${header}`;
}

function reportWorkbook(reportType: string, values: Readonly<Record<string, string>>) {
  const profile = contentAnalysisReportProfiles.find((candidate) => candidate.reportType === reportType);
  if (!profile) throw new Error(`Fixture reportType is not supported: ${reportType}`);
  const row = profile.sourceHeaders.map((header) => values[header] ?? defaultContractCell(header));
  return xlsx([[...profile.sourceHeaders], row]);
}

async function seedFixture() {
  assertLocalExternalContentApiFixtureTarget();
  const config = loadConfig();
  const database = openStagingDatabase(config.databaseUrl);
  try {
    await runMigrations(database);
    const natural = await checkContentImportFile(database, reportWorkbook('natural_works', {
      作品名称: `${prefix}自然作品`,
      发布时间: '2026-08-31 08:00:00',
      播放量: '120',
      完播率: '25%'
    }), `${prefix}自然作品.xlsx`, actor);
    const naturalConfirmed = await confirmContentImport(database, natural.id, {}, actor);

    const selfCommerce = await checkContentImportFile(database, reportWorkbook('self_commerce_video_period', {
      视频标题: `${prefix}自营带货视频`,
      视频ID: 'local-external-content-video-001',
      发布时间: '2026-08-20 09:00:00',
      视频观看次数: '90',
      '用户支付金额(元)': '88.50',
      '投放消耗(元)': '20.00',
      完播率: '35%'
    }), `${prefix}自营带货视频.xlsx`, actor);
    const selfCommerceConfirmed = await confirmContentImport(database, selfCommerce.id, {
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31'
    }, actor);

    console.info(`${prefix}已通过正式导入工作流确认 2 个本地批次：${naturalConfirmed.reportType}=${naturalConfirmed.projectedFacts}，${selfCommerceConfirmed.reportType}=${selfCommerceConfirmed.projectedFacts}。`);
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await seedFixture();
