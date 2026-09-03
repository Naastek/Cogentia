import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { hashPassword } from '../src/auth/password.js';
import { loadConfig } from '../src/config.js';
import { openStagingDatabase, queryOne, queryRows, type PostgresExecutor } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  confirmSalesMonthlyStatsPreview,
  previewSalesMonthlyStatsImport,
  replaceSalesMonthlyStatsFees
} from '../src/workflows/salesMonthlyStats.js';

const prefix = '本地验收·销售月度统计·';
const settlementMonth = '2026-07';

export function assertLocalFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_SALES_MONTHLY_STATS_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_SALES_MONTHLY_STATS_FIXTURE=YES for the explicit local-only acceptance fixture.');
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
    throw new Error('Refusing to run. PGDATABASE must be a Cogentia-owned local database such as cogentia-local.');
  }
  if (environment.DATABASE_URL) {
    throw new Error('Refusing to run. Use explicit local PGHOST/PGDATABASE variables; DATABASE_URL is not accepted by this fixture.');
  }
}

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

function salesWorkbook(sheets: Array<{ name: string; amount: string }>) {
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
    const headerCells = Array.from({ length: 10 }, (_, column) => {
      const label = column === 9 ? '金额' : `列${columnName(column)}`;
      return `<c r="${columnName(column)}1" t="inlineStr"><is><t>${label}</t></is></c>`;
    }).join('');
    files[`xl/${part}`] = strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${headerCells}</row><row r="3"><c r="J3"><v>${sheet.amount}</v></c></row></sheetData></worksheet>`);
  });
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides.join('')}</Types>`);
  files['_rels/.rels'] = strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${workbookSheets.join('')}</sheets></workbook>`);
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
  return Buffer.from(zipSync(files));
}

const samples = [
  {
    names: ['陈君权', `${prefix}陈君权`],
    loginAccounts: ['chenjunquan', 'local-sms-chenjunquan'],
    fixtureUser: {
      id: `${prefix}user-chenjunquan`,
      name: `${prefix}陈君权`,
      loginAccount: 'local-sms-chenjunquan',
      roleId: 'ecommerce_manager'
    },
    filename: `${prefix}7月君权销量.xlsx`,
    sheets: [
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
    ],
    fees: [{ label: '投流费用扣除 pdd 补贴', amount: '107990.2', direction: 'subtract' as const }]
  },
  {
    names: ['陈秉宏', `${prefix}陈秉宏`],
    loginAccounts: ['chenbinghong', 'local-sms-chenbinghong'],
    fixtureUser: {
      id: `${prefix}user-chenbinghong`,
      name: `${prefix}陈秉宏`,
      loginAccount: 'local-sms-chenbinghong',
      roleId: 'sales'
    },
    filename: `${prefix}7月秉宏销量.xlsx`,
    sheets: [{ name: '销量', amount: '112462.704' }],
    fees: []
  },
  {
    names: ['黄诗敏', `${prefix}黄诗敏`],
    loginAccounts: ['huangshimin', 'local-sms-huangshimin'],
    fixtureUser: {
      id: `${prefix}user-huangshimin`,
      name: `${prefix}黄诗敏`,
      loginAccount: 'local-sms-huangshimin',
      roleId: 'marketing_manager'
    },
    filename: `${prefix}诗敏7月销量.xlsx`,
    sheets: [
      { name: '鹰嘴豆奶', amount: '948.9956' },
      { name: '黑米奶', amount: '1094.39' },
      { name: '五黑红枣', amount: '1645.4244' },
      { name: '山药米饮', amount: '398.3' },
      { name: '黑米奶试喝袋装', amount: '450.06' }
    ],
    fees: []
  }
];

async function grantLocalPermissions(executor: PostgresExecutor) {
  const manage = ['salesMonthlyStats.view', 'salesMonthlyStats.manage'];
  const viewOnly = ['salesMonthlyStats.view'];
  const grants = new Map([
    ['ecommerce_manager', manage],
    ['sales_assistant', manage],
    ['finance', manage],
    ['system_admin', manage],
    ['supervisor', viewOnly],
    ['sales', viewOnly],
    ['marketing_manager', viewOnly]
  ]);
  for (const permission of manage) {
    await executor.query('INSERT INTO permissions (id, description) VALUES ($1, NULL) ON CONFLICT (id) DO NOTHING', [permission]);
  }
  for (const [roleId, extra] of grants) {
    const row = await queryOne<{ permissions_json: unknown; data_json: unknown }>(executor, 'SELECT permissions_json, data_json FROM roles WHERE id = $1', [roleId]);
    if (!row) continue;
    const current = (typeof row.permissions_json === 'string' ? JSON.parse(row.permissions_json) : row.permissions_json) as string[];
    const after = Array.from(new Set([...current, ...extra])).sort();
    const data = (typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json) as Record<string, unknown>;
    const beforePages = Array.isArray(data.visiblePages)
      ? data.visiblePages.filter((page): page is string => typeof page === 'string')
      : null;
    const afterPages = beforePages ? Array.from(new Set([...beforePages, 'sales.sales-monthly-stats'])).sort() : null;
    await executor.query(
      'UPDATE roles SET permissions_json = $1, data_json = $2::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $3',
      [JSON.stringify(after), JSON.stringify({
        ...data,
        permissions: after,
        ...(afterPages ? { visiblePages: afterPages } : {})
      }), roleId]
    );
  }
}

async function findUser(executor: PostgresExecutor, names: string[], loginAccounts: string[]) {
  const byName = await queryOne<{ id: string; name: string }>(
    executor,
    `SELECT id, name FROM users WHERE status = '启用' AND name = ANY($1::text[]) ORDER BY id LIMIT 1`,
    [names]
  );
  if (byName) return byName;
  return queryOne<{ id: string; name: string }>(
    executor,
    `SELECT id, name FROM users WHERE status = '启用' AND COALESCE(data_json->>'loginAccount', email) = ANY($1::text[]) ORDER BY id LIMIT 1`,
    [loginAccounts]
  );
}

async function ensureLocalUser(
  executor: PostgresExecutor,
  input: { id: string; name: string; loginAccount: string; roleId: string }
) {
  const existing = await findUser(executor, [input.name], [input.loginAccount]);
  if (existing) return { ...existing, created: false as const };
  const role = await queryOne<{ id: string; label: string; data_json: unknown }>(
    executor,
    'SELECT id, label, data_json FROM roles WHERE id = $1',
    [input.roleId]
  );
  if (!role) {
    throw new Error(`Refusing to create fixture user ${input.loginAccount}: missing role ${input.roleId}.`);
  }
  const roleData = (typeof role.data_json === 'string' ? JSON.parse(role.data_json) : role.data_json) as Record<string, unknown>;
  const password = `local-sms-${randomBytes(18).toString('base64url')}`;
  const userData = {
    id: input.id,
    loginAccount: input.loginAccount,
    email: input.loginAccount,
    name: input.name,
    roleId: role.id,
    role: role.label,
    roleLabel: role.label,
    roleCode: typeof roleData.code === 'string' ? roleData.code : role.id,
    tokenVersion: 0,
    passwordResetRequired: false,
    status: '启用',
    fixture: true
  };
  await executor.query(
    `INSERT INTO users (id, email, name, role_id, password_hash, status, data_json, updated_at)
     VALUES ($1, $2, $3, $4, $5, '启用', $6::jsonb, CURRENT_TIMESTAMP)
     ON CONFLICT (id) DO NOTHING`,
    [input.id, input.loginAccount, input.name, role.id, hashPassword(password), JSON.stringify(userData)]
  );
  const created = await findUser(executor, [input.name], [input.loginAccount]);
  if (!created) {
    throw new Error(`Refusing to continue: fixture user ${input.loginAccount} was not persisted.`);
  }
  return { ...created, created: true as const, password };
}

async function seedFixture() {
  const config = loadConfig();
  const database = openStagingDatabase(config.databaseUrl);
  try {
    await runMigrations(database);
    await grantLocalPermissions(database);
    const reviewOperator = await ensureLocalUser(database, {
      id: `${prefix}operator`,
      name: `${prefix}操作员`,
      loginAccount: 'local-sms-operator',
      roleId: 'system_admin'
    });
    if (reviewOperator.created && reviewOperator.password) {
      console.info(`${prefix}浏览器验收账号：local-sms-operator（仅本机，口令已写入本次标准输出，请勿用于其他环境）。`);
      console.info(`${prefix}浏览器验收口令：${reviewOperator.password}`);
    } else {
      console.info(`${prefix}浏览器验收账号 local-sms-operator 已存在，沿用其已有口令。`);
    }
    const operator = await queryOne<{ id: string; name: string }>(database, `SELECT id, name FROM users WHERE status = '启用' ORDER BY CASE WHEN data_json->>'loginAccount' IN ('junyu', 'local-sms-operator') THEN 0 ELSE 1 END, id LIMIT 1`);
    if (!operator) {
      throw new Error('Refusing to create fixture: no enabled user exists to attribute local confirmation.');
    }
    const created: string[] = [];
    for (const sample of samples) {
      const user = await findUser(database, sample.names, sample.loginAccounts)
        ?? (await ensureLocalUser(database, sample.fixtureUser));
      const preview = await previewSalesMonthlyStatsImport(
        database,
        salesWorkbook(sample.sheets),
        { settlementMonth, salespersonUserId: user.id, sourceFilename: sample.filename },
        operator
      );
      const overview = await confirmSalesMonthlyStatsPreview(database, preview.id, operator);
      const person = overview.people.find((item) => item.salespersonUserId === user.id);
      if (person && sample.fees.length > 0) {
        await replaceSalesMonthlyStatsFees(database, person.id, sample.fees, operator);
      }
      created.push(`${user.name}（${user.id}）`);
    }
    const people = await queryRows<{ salesperson_name: string; gross_amount: string }>(
      database,
      `SELECT salesperson_name, gross_amount::text AS gross_amount FROM sales_monthly_stat_people WHERE settlement_month = $1 ORDER BY created_at`,
      [settlementMonth]
    );
    console.info(`${prefix}本机验收数据已就绪：${settlementMonth} ${created.join('、')}。`);
    console.info(`${prefix}检查路径：/sales/monthly-stats?month=${settlementMonth}`);
    console.info(`${prefix}人员：${people.map((row) => `${row.salesperson_name}=${row.gross_amount}`).join('；')}`);
  } finally {
    await database.close();
  }
}

async function main() {
  assertLocalFixtureTarget();
  await seedFixture();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
