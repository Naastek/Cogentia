import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import writeExcelFile from 'write-excel-file/node';
import { bootstrapInitialAdmin } from '../src/db/bootstrapAdmin.js';
import { loadConfig } from '../src/config.js';
import { openStagingDatabase, queryOne, type StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedStagingDatabase } from '../src/db/seed.js';

/**
 * Explicit local-only acceptance data for the outbound import task list.
 *
 * Bootstrap data and the first administrator use the normal start-up APIs.
 * Every warehouse, template, source workbook, preview and confirmation after
 * that goes through authenticated HTTP endpoints. This keeps the fixture on
 * the same permissions, validation, archive and transaction paths as users.
 */
const fixturePrefix = '本地验收·导入任务';
const outputEnvironmentKey = 'LOCAL_OUTBOUND_TASKS_FIXTURE_OUTPUT';
const warehouseCode = 'LOCAL-OUTBOUND-TASKS';
const warehouseName = `${fixturePrefix}仓`;
const shopCode = 'SHOP-LOCAL-OUTBOUND-TASKS';
const shopName = `${fixturePrefix}店铺`;
const productCode = 'LOCAL-OUTBOUND-TASKS-PRODUCT';
const goodsCode = 'LOCAL-OUTBOUND-TASKS-GOODS';
const settlementMonth = '2026-09';

const fields = {
  systemOrderNo: '系统单号', sourceDocumentNo: '出库单编号', sourceSubOrderNo: '明细子单号', shopName: '店铺',
  skuCode: '货品编号', productName: '货品名称', quantity: '数量', orderNo: '订单号', expressNo: '快递单号',
  paidAt: '付款时间', shippedAt: '发货时间', salesAmount: '订单支付金额', shippingAddress: '收货地区'
} as const;
const headers = Object.values(fields);

type Credentials = { loginAccount: string; password: string; name: string; roleId: string };
type JsonRecord = Record<string, unknown>;
type StoredFixture = {
  version: 1;
  generatedAt: string;
  apiBaseUrl: string;
  accounts: { admin?: Credentials; owner?: Credentials };
  ids: Record<string, string>;
};
type WorkbookRow = {
  systemOrderNo: string;
  sourceDocumentNo: string;
  sourceSubOrderNo: string;
  shopName: string;
  skuCode: string;
  productName: string;
  quantity: string | number;
  orderNo: string;
  expressNo: string;
  paidAt: string;
  shippedAt: string;
  salesAmount: string;
  shippingAddress: string;
};

export function assertLocalOutboundTasksFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_OUTBOUND_TASKS_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_OUTBOUND_TASKS_FIXTURE=YES for this explicit local-only acceptance fixture.');
  }
  if (environment.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error('Refusing to run. NODE_ENV=production is never a valid fixture target.');
  }
  if (environment.COMPOSE_PROJECT_NAME !== 'cogentia-local') {
    throw new Error('Refusing to run. COMPOSE_PROJECT_NAME must be exactly cogentia-local.');
  }
  if (environment.PGDATABASE !== 'cogentia-outbound-tasks-local') {
    throw new Error('Refusing to run. PGDATABASE must be exactly cogentia-outbound-tasks-local.');
  }
  if (!['127.0.0.1', 'localhost', '::1'].includes(environment.PGHOST?.trim() ?? '')) {
    throw new Error('Refusing to run. PGHOST must be exactly 127.0.0.1, localhost, or ::1.');
  }
  if (environment.DATABASE_URL) {
    throw new Error('Refusing to run. DATABASE_URL is not accepted; provide explicit local PG variables.');
  }
  const combined = [environment.PGDATABASE, environment.PGHOST, environment.API_BASE_URL, environment.NODE_ENV].join(' ').toLowerCase();
  if (/(^|[^a-z])(prod|production|staging)([^a-z]|$)/.test(combined)) {
    throw new Error('Refusing to run. Production and staging targets are never valid fixture targets.');
  }
  apiBaseUrl(environment);
}

function apiBaseUrl(environment: NodeJS.ProcessEnv) {
  const raw = environment.API_BASE_URL?.trim();
  if (!raw) throw new Error('Refusing to run. API_BASE_URL must be an explicit local HTTP origin.');
  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new Error('Refusing to run. API_BASE_URL must be a valid URL.'); }
  if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
    || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error('Refusing to run. API_BASE_URL must be a loopback HTTP origin without credentials, path, query, or fragment.');
  }
  return parsed.origin;
}

function outputPath(environment: NodeJS.ProcessEnv) {
  const value = environment[outputEnvironmentKey]?.trim();
  if (!value) throw new Error(`Refusing to run. ${outputEnvironmentKey} must name a user-selected credential output file.`);
  return resolve(value);
}

async function readStored(path: string): Promise<StoredFixture | undefined> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as StoredFixture;
    if (value?.version === 1 && value.accounts && value.ids) return value;
    throw new Error('invalid fixture credential schema');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`Refusing to overwrite an unreadable fixture credential file: ${path}`);
  }
}

async function writeStored(path: string, value: StoredFixture) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
  if (((await stat(path)).mode & 0o777) !== 0o600) throw new Error(`Credential file ${path} must have mode 0600.`);
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}
function unwrap(value: unknown): JsonRecord {
  const root = record(value);
  const data = root.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? data as JsonRecord : root;
}
function rows(value: unknown): JsonRecord[] {
  const root = record(value);
  const data = root.data;
  const candidate = Array.isArray(data) ? data : Array.isArray(record(data).rows) ? record(data).rows as unknown[] : [];
  return candidate.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
}
function randomPassword() { return `local-outbound-tasks-${randomBytes(24).toString('base64url')}`; }

async function request(baseUrl: string, path: string, options: { method?: string; token?: string; body?: unknown; binary?: Buffer } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.body === undefined && !options.binary ? {} : { 'content-type': options.binary ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/json' })
    },
    ...(options.body === undefined && !options.binary ? {} : { body: options.binary ?? JSON.stringify(options.body) })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = record(record(payload).error);
    throw new Error(`API ${options.method ?? 'GET'} ${path} failed (${response.status}): ${String(error.code ?? 'UNKNOWN')} ${String(error.message ?? 'unknown error')}`);
  }
  return payload;
}

async function assertLocalHealth(baseUrl: string) {
  const response = await fetch(`${baseUrl}/health`);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || unwrap(payload).environment !== 'development') {
    throw new Error('Refusing to run. API must report a healthy development environment before fixture writes.');
  }
}

async function ensureAdmin(database: StagingDatabase, stored: StoredFixture) {
  const existing = Number((await queryOne<{ count: string }>(database, 'SELECT COUNT(*)::text AS count FROM users'))?.count ?? 0);
  if (existing > 0) {
    if (!stored.accounts.admin) throw new Error(`Local database already has users; use the original ${outputEnvironmentKey} credential file.`);
    return stored.accounts.admin;
  }
  const admin: Credentials = { loginAccount: 'local-outbound-tasks-admin', password: randomPassword(), name: `${fixturePrefix}管理员`, roleId: 'system_admin' };
  await bootstrapInitialAdmin(database, { id: 'U-LOCAL-OUTBOUND-TASKS-ADMIN', ...admin, initialPassword: admin.password });
  stored.accounts.admin = admin;
  return admin;
}

async function loginReady(baseUrl: string, credentials: Credentials) {
  let token = String(unwrap(await request(baseUrl, '/api/auth/login', { method: 'POST', body: { loginAccount: credentials.loginAccount, password: credentials.password } })).token ?? '');
  if (!token) throw new Error('Local admin login did not return a token.');
  const me = unwrap(await request(baseUrl, '/api/auth/me', { token }));
  if (me.passwordResetRequired === true) {
    token = String(unwrap(await request(baseUrl, '/api/auth/password', { method: 'POST', token, body: { currentPassword: credentials.password, newPassword: credentials.password } })).token ?? '');
  }
  if (!token) throw new Error('Local admin password initialization did not return a token.');
  return token;
}

async function ensureOwner(baseUrl: string, adminToken: string, stored: StoredFixture, output: string) {
  const loginAccount = 'local-outbound-tasks-owner';
  const existing = rows(await request(baseUrl, '/api/users', { token: adminToken })).find((item) => item.loginAccount === loginAccount);
  if (existing) {
    if (!stored.accounts.owner) throw new Error(`Fixture owner ${loginAccount} already exists, but its credential is absent from the selected output file.`);
    return stored.accounts.owner;
  }
  const owner: Credentials = { loginAccount, password: randomPassword(), name: `${fixturePrefix}店铺负责人`, roleId: 'ecommerce_manager' };
  // Persist before the write so an interrupted run can resume without resetting
  // an existing password or assuming ownership of a prior local account.
  stored.accounts.owner = owner;
  await writeStored(output, stored);
  await request(baseUrl, '/api/users', { method: 'POST', token: adminToken, body: {
    loginAccount: owner.loginAccount, name: owner.name, roleId: owner.roleId, initialPassword: owner.password, status: '启用'
  } });
  await loginReady(baseUrl, owner);
  return owner;
}

async function ensureProductAndGoods(baseUrl: string, token: string, stored: StoredFixture) {
  const products = rows(await request(baseUrl, '/api/products', { token }));
  const foundProduct = products.find((item) => item.productCode === productCode);
  const product = foundProduct ?? unwrap(await request(baseUrl, '/api/products', { method: 'POST', token, body: {
    productCode, productName: `${fixturePrefix}货品`, brandName: fixturePrefix, category: '本地验收', specification: '标准规格', status: '启用'
  } }));
  const productId = String(product.productId ?? '');
  if (!productId) throw new Error('Fixture product did not return productId.');
  stored.ids.productId = productId;

  const goods = rows(await request(baseUrl, '/api/goods', { token }));
  const foundGoods = goods.find((item) => item.goodsCode === goodsCode);
  const item = foundGoods ?? unwrap(await request(baseUrl, '/api/goods', { method: 'POST', token, body: {
    goodsCode, goodsName: `${fixturePrefix}货品`, goodsComponents: [{ legacyProductId: productId, quantity: 1 }]
  } }));
  const goodsId = String(item.goodsId ?? item.salesUnitId ?? item.id ?? '');
  if (!goodsId) throw new Error('Fixture goods did not return goodsId.');
  stored.ids.goodsId = goodsId;
}

async function ensureWarehouse(baseUrl: string, token: string, stored: StoredFixture) {
  const warehouses = rows(await request(baseUrl, '/api/inventory/warehouses', { token }));
  const found = warehouses.find((item) => item.code === warehouseCode || item.id === `WH-${warehouseCode}`);
  if (found && (found.name !== warehouseName || !['启用', 'active'].includes(String(found.status)))) {
    throw new Error('Refusing to reuse a warehouse with an ambiguous fixture identity.');
  }
  const warehouse = found ?? unwrap(await request(baseUrl, '/api/inventory/warehouses', { method: 'POST', token, body: {
    code: warehouseCode, name: warehouseName, status: '启用', region: '本地验收', type: '履约仓库'
  } }));
  const id = String(warehouse.id ?? warehouse.warehouseId ?? '');
  if (!id) throw new Error('Fixture warehouse did not return an id.');
  stored.ids.warehouseId = id;
  return id;
}

async function ensureTemplate(baseUrl: string, token: string, warehouseId: string, stored: StoredFixture) {
  let binding = unwrap(await request(baseUrl, `/api/inventory/warehouses/${encodeURIComponent(warehouseId)}/import-template-bindings/outbound`, { token }));
  if (!binding.templateId) {
    binding = unwrap(await request(baseUrl, `/api/inventory/warehouses/${encodeURIComponent(warehouseId)}/import-templates/outbound/current`, {
      method: 'PUT', token, body: {
        expectedBindingVersion: 0, name: `${fixturePrefix}出库模板`, sourceFilename: 'local-outbound-tasks-template.xlsx',
        sheetName: '出库明细', headerRow: 1, columns: headers, fields, amountGranularity: 'package'
      }
    }));
  }
  const template = record(binding.template);
  if (!binding.templateId || !template.version || !binding.bindingVersion) throw new Error('Fixture outbound template binding is incomplete.');
  stored.ids.templateId = String(binding.templateId);
  return { templateId: String(binding.templateId), templateVersion: Number(template.version), templateBindingVersion: Number(binding.bindingVersion) };
}

async function ensureShop(baseUrl: string, token: string, stored: StoredFixture, owner: Credentials) {
  const shops = rows(await request(baseUrl, '/api/platform-shops', { token }));
  const found = shops.find((item) => item.shop === shopName);
  const shop = found ?? unwrap(await request(baseUrl, '/api/platform-shops', { method: 'POST', token, body: {
    shopCode, platform: '本地验收平台', channel: 'manual', shop: shopName, shopType: 'self_operated', category: '自营',
    owner: owner.loginAccount, status: '启用', skuMappings: 0
  } }));
  const id = String(shop.id ?? shop.shopId ?? '');
  if (!id) throw new Error('Fixture shop did not return an id.');
  stored.ids.shopId = id;
}

async function workbook(rowsToWrite: WorkbookRow[]) {
  const data = [headers, ...rowsToWrite.map((row) => headers.map((header) => row[Object.keys(fields).find((key) => fields[key as keyof typeof fields] === header) as keyof WorkbookRow]))];
  return Buffer.from(await writeExcelFile(data, { sheet: '出库明细', columns: headers.map(() => ({ width: 24 })) }).toBuffer());
}

function importRow(key: string, overrides: Partial<WorkbookRow> = {}): WorkbookRow {
  return {
    systemOrderNo: `LOCAL-TASKS-SYSTEM-${key}`, sourceDocumentNo: `LOCAL-TASKS-DOC-${key}`, sourceSubOrderNo: `LOCAL-TASKS-SUB-${key}`,
    shopName, skuCode: goodsCode, productName: `${fixturePrefix}货品`, quantity: 2, orderNo: `LOCAL-TASKS-ORDER-${key}`,
    expressNo: `LOCAL-TASKS-EXP-${key}`, paidAt: '2026-09-03 09:00:00', shippedAt: '2026-09-03 10:00:00',
    salesAmount: '128.00', shippingAddress: '北京市朝阳区本地验收虚构地址', ...overrides
  };
}

async function archiveAndPreview(baseUrl: string, token: string, warehouseId: string, template: { templateId: string; templateBindingVersion: number }, filename: string, content: Buffer, scope?: { date: string }) {
  const query = new URLSearchParams({ sourceFilename: filename, warehouseId }).toString();
  const archived = unwrap(await request(baseUrl, `/api/outbound-import/source-files?${query}`, { method: 'POST', token, binary: content }));
  const sourceFileId = String(archived.sourceFileId ?? '');
  if (!sourceFileId) throw new Error(`Archive did not return sourceFileId for ${filename}.`);
  const previewQuery = new URLSearchParams({
    sourceFileId, warehouseId, settlementMonth, writeMode: 'incremental', sourceType: 'manual_order',
    templateId: template.templateId, templateBindingVersion: String(template.templateBindingVersion),
    ...(scope ? { dateFrom: scope.date, dateTo: scope.date, scopeMode: 'exact_date' } : {})
  }).toString();
  const preview = unwrap(await request(baseUrl, `/api/outbound-import/preview-file?${previewQuery}`, { method: 'POST', token, binary: content }));
  const batchId = String(preview.batchId ?? '');
  if (!batchId) throw new Error(`Preview did not return batchId for ${filename}.`);
  return { sourceFileId, batchId, preview };
}

async function confirm(baseUrl: string, token: string, batchId: string, preview: JsonRecord) {
  await request(baseUrl, '/api/outbound-import/confirm', {
    method: 'POST', token, body: {
      batchId,
      confirmedPendingGoodsCodes: Array.isArray(preview.autoCreatableSkuCodes) ? preview.autoCreatableSkuCodes : []
    }
  });
}

async function fixtureTasksExist(baseUrl: string, token: string, stored: StoredFixture) {
  const required = ['readyBatchId', 'duplicateOldPreviewBatchId', 'duplicateConfirmedBatchId', 'historyOldPreviewBatchId', 'historyConfirmedBatchId', 'blockedBatchId'];
  const batchIds = required.map((key) => stored.ids[key]).filter((value): value is string => Boolean(value));
  if (batchIds.length !== required.length) return false;
  const statuses = await Promise.all(batchIds.map(async (batchId) => {
    const response = await fetch(`${baseUrl}/api/outbound-import/batches/${encodeURIComponent(batchId)}`, { headers: { authorization: `Bearer ${token}` } });
    return response.status;
  }));
  return statuses.every((status) => status === 200);
}

async function seedFixture() {
  assertLocalOutboundTasksFixtureTarget();
  const output = outputPath(process.env);
  const baseUrl = apiBaseUrl(process.env);
  await assertLocalHealth(baseUrl);
  const stored = (await readStored(output)) ?? { version: 1 as const, generatedAt: new Date().toISOString(), apiBaseUrl: baseUrl, accounts: {}, ids: {} };
  const database = openStagingDatabase(loadConfig().databaseUrl);
  try {
    await runMigrations(database);
    await seedStagingDatabase(database);
    const admin = await ensureAdmin(database, stored);
    stored.accounts.admin = admin;
    await writeStored(output, stored);
    const token = await loginReady(baseUrl, admin);
    const owner = await ensureOwner(baseUrl, token, stored, output);
    await ensureProductAndGoods(baseUrl, token, stored);
    const warehouseId = await ensureWarehouse(baseUrl, token, stored);
    const template = await ensureTemplate(baseUrl, token, warehouseId, stored);
    await ensureShop(baseUrl, token, stored, owner);

    if (await fixtureTasksExist(baseUrl, token, stored)) {
      console.info('Local outbound-task fixture already exists; retained the original task identifiers and credential file.');
      return;
    }

    const ready = await archiveAndPreview(baseUrl, token, warehouseId, template, '本地验收-待确认.xlsx', await workbook([
      importRow('READY', { paidAt: '2026-09-20 09:00:00', shippedAt: '2026-09-20 10:00:00' })
    ]), { date: '2026-09-20' });
    const duplicateContent = await workbook([importRow('DUPLICATE')]);
    const duplicateOld = await archiveAndPreview(baseUrl, token, warehouseId, template, '本地验收-重复原件.xlsx', duplicateContent);
    const duplicateConfirmed = await archiveAndPreview(baseUrl, token, warehouseId, template, '本地验收-重复原件.xlsx', duplicateContent);
    await confirm(baseUrl, token, duplicateConfirmed.batchId, duplicateConfirmed.preview);

    const reviewOld = await archiveAndPreview(baseUrl, token, warehouseId, template, '本地验收-旧数量.xlsx', await workbook([importRow('HISTORY', { quantity: 2 })]));
    const reviewConfirmed = await archiveAndPreview(baseUrl, token, warehouseId, template, '本地验收-修正数量.xlsx', await workbook([importRow('HISTORY', { quantity: 5 })]));
    await confirm(baseUrl, token, reviewConfirmed.batchId, reviewConfirmed.preview);

    const blocked = await archiveAndPreview(baseUrl, token, warehouseId, template, '本地验收-阻断错误.xlsx', await workbook([importRow('BLOCKED', { shippedAt: 'not-a-date' })]));
    if (blocked.preview.confirmable !== false) throw new Error('Expected the fixture blocked preview to be non-confirmable.');
    stored.generatedAt = new Date().toISOString();
    stored.apiBaseUrl = baseUrl;
    stored.ids = {
      ...stored.ids,
      readyBatchId: ready.batchId, readySourceFileId: ready.sourceFileId,
      duplicateOldPreviewBatchId: duplicateOld.batchId, duplicateConfirmedBatchId: duplicateConfirmed.batchId,
      historyOldPreviewBatchId: reviewOld.batchId, historyConfirmedBatchId: reviewConfirmed.batchId,
      blockedBatchId: blocked.batchId, blockedSourceFileId: blocked.sourceFileId
    };
    await writeStored(output, stored);
    console.info('Local outbound-task fixture ready: one ready preview, one duplicate preview plus confirmed counterpart, one changed-content history review, and one blocking preview. Credential file was written with mode 0600.');
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seedFixture();
}
