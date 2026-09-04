import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bootstrapInitialAdmin } from '../src/db/bootstrapAdmin.js';
import { loadConfig } from '../src/config.js';
import { openStagingDatabase, queryOne, type StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedStagingDatabase } from '../src/db/seed.js';

/**
 * Explicit local-only acceptance data for 月度出库对账.
 *
 * Foundation data and the first administrator are the only direct database calls.
 * All fixture business records are then created through the authenticated HTTP API,
 * so permissions, validation, transactions, import handling, and month locks are
 * part of the acceptance path.
 */
const fixturePrefix = '本地验收·月度出库对账·';
const settlementMonth = '2026-09';
const warehouseId = 'WH-AH-CZ';
const outputEnvironmentKey = 'LOCAL_RECONCILIATION_FIXTURE_OUTPUT';

type Credentials = {
  loginAccount: string;
  password: string;
  name: string;
  roleId: string;
};

type StoredFixture = {
  version: 1;
  generatedAt: string;
  apiBaseUrl: string;
  settlementMonth: string;
  accounts: Record<string, Credentials>;
  ids?: Record<string, string>;
};

type JsonRecord = Record<string, unknown>;

export function assertLocalReconciliationFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_RECONCILIATION_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_RECONCILIATION_FIXTURE=YES for this explicit local-only acceptance fixture.');
  }
  if (environment.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error('Refusing to run. NODE_ENV=production is never a valid fixture target.');
  }
  if (environment.COMPOSE_PROJECT_NAME !== 'cogentia-local') {
    throw new Error('Refusing to run. COMPOSE_PROJECT_NAME must be exactly cogentia-local.');
  }
  if (environment.PGDATABASE !== 'cogentia-reconciliation-local') {
    throw new Error('Refusing to run. PGDATABASE must be exactly cogentia-reconciliation-local.');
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
}

function requiredOutputPath(environment: NodeJS.ProcessEnv) {
  const value = environment[outputEnvironmentKey]?.trim();
  if (!value) throw new Error(`Refusing to run. ${outputEnvironmentKey} must name a user-selected credential output file.`);
  return resolve(value);
}

function apiBaseUrl(environment: NodeJS.ProcessEnv) {
  const raw = environment.API_BASE_URL?.trim() || 'http://127.0.0.1:3001';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Refusing to run. API_BASE_URL must be a valid local HTTP URL.');
  }
  if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) {
    throw new Error('Refusing to run. API_BASE_URL must use HTTP on 127.0.0.1, localhost, or ::1.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error('Refusing to run. API_BASE_URL must be an origin only, without credentials, path, query, or fragment.');
  }
  return parsed.origin;
}

function randomPassword() {
  return `local-reconciliation-${randomBytes(24).toString('base64url')}`;
}

async function loadStoredFixture(path: string): Promise<StoredFixture | undefined> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as StoredFixture;
    return value?.version === 1 && value.accounts && typeof value.accounts === 'object' ? value : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`Refusing to overwrite an unreadable fixture credential file: ${path}`);
  }
}

async function writeStoredFixture(path: string, value: StoredFixture) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
  const mode = (await stat(path)).mode & 0o777;
  if (mode !== 0o600) throw new Error(`Credential file ${path} must have mode 0600.`);
}

function unwrap(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('API returned an invalid JSON object.');
  const record = value as JsonRecord;
  const data = record.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? data as JsonRecord : record;
}

function unwrapRows(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('API returned an invalid JSON payload.');
  const record = value as JsonRecord;
  const data = record.data;
  if (!Array.isArray(data)) throw new Error('API response did not include an array data payload.');
  return data.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
}

async function request(baseUrl: string, path: string, options: { method?: string; token?: string; body?: unknown } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' })
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const record = payload && typeof payload === 'object' ? payload as JsonRecord : {};
    const error = record.error && typeof record.error === 'object' && !Array.isArray(record.error)
      ? record.error as JsonRecord
      : record;
    throw new Error(`API ${options.method ?? 'GET'} ${path} failed (${response.status}): ${String(error.message ?? error.code ?? record.message ?? 'unknown error')}`);
  }
  return payload;
}

async function login(baseUrl: string, credentials: Credentials) {
  const data = unwrap(await request(baseUrl, '/api/auth/login', {
    method: 'POST', body: { loginAccount: credentials.loginAccount, password: credentials.password }
  }));
  if (typeof data.token !== 'string' || !data.token) throw new Error(`Login did not return a token for ${credentials.loginAccount}.`);
  return data.token;
}

async function ensurePasswordReady(baseUrl: string, credentials: Credentials) {
  let token = await login(baseUrl, credentials);
  const me = unwrap(await request(baseUrl, '/api/auth/me', { token }));
  if (me.passwordResetRequired === true) {
    const nextPassword = credentials.password;
    const changed = unwrap(await request(baseUrl, '/api/auth/password', {
      method: 'POST', token, body: { currentPassword: credentials.password, newPassword: nextPassword }
    }));
    if (typeof changed.token !== 'string' || !changed.token) throw new Error(`Password initialization failed for ${credentials.loginAccount}.`);
    token = changed.token;
  }
  return token;
}

async function countUsers(database: StagingDatabase) {
  return Number((await queryOne<{ count: string }>(database, 'SELECT COUNT(*)::text AS count FROM users'))?.count ?? 0);
}

async function ensureAdmin(database: StagingDatabase, stored: StoredFixture | undefined): Promise<Credentials> {
  const previous = stored?.accounts.admin;
  if (previous) return previous;
  if (await countUsers(database) > 0) {
    throw new Error(`The local database already has users. Reuse its prior ${outputEnvironmentKey} file so this fixture never assumes credentials for an existing account.`);
  }
  const credentials: Credentials = {
    loginAccount: 'local-reconciliation-admin', password: randomPassword(), name: `${fixturePrefix}管理员`, roleId: 'system_admin'
  };
  await bootstrapInitialAdmin(database, {
    id: 'U-LOCAL-RECONCILIATION-ADMIN', loginAccount: credentials.loginAccount, name: credentials.name,
    initialPassword: credentials.password, roleId: credentials.roleId
  });
  return credentials;
}

async function usersByLogin(baseUrl: string, token: string) {
  const rows = unwrapRows(await request(baseUrl, '/api/users', { token }));
  return new Map(rows.map((row) => [String(row.loginAccount ?? ''), row]));
}

async function ensureUser(baseUrl: string, adminToken: string, stored: StoredFixture, outputPath: string, key: string, input: Omit<Credentials, 'password'>): Promise<Credentials> {
  const users = await usersByLogin(baseUrl, adminToken);
  const existing = users.get(input.loginAccount);
  const prior = stored.accounts[key];
  if (existing) {
    if (!prior) throw new Error(`Fixture account ${input.loginAccount} already exists, but its credential is absent from the selected output file.`);
    return prior;
  }
  const credentials: Credentials = { ...input, password: randomPassword() };
  // Save before creating the account: a network or later acceptance failure must
  // leave the generated initial credential available for an idempotent retry.
  stored.accounts[key] = credentials;
  await writeStoredFixture(outputPath, stored);
  await request(baseUrl, '/api/users', { method: 'POST', token: adminToken, body: {
    loginAccount: credentials.loginAccount, name: credentials.name, roleId: credentials.roleId, initialPassword: credentials.password, status: '启用'
  } });
  await ensurePasswordReady(baseUrl, credentials);
  return credentials;
}

async function ensureReadOnlyRole(baseUrl: string, token: string) {
  const roleId = 'local_reconciliation_read_only';
  const roles = unwrapRows(await request(baseUrl, '/api/roles', { token }));
  if (roles.some((role) => role.id === roleId)) return roleId;
  await request(baseUrl, '/api/roles', { method: 'POST', token, body: {
    id: roleId, label: `${fixturePrefix}仅查看`, code: 'LRO', status: '启用',
    permissions: ['reconciliation.view'], visiblePages: ['sales.sales-reconciliation']
  } });
  return roleId;
}

async function ensureShop(baseUrl: string, token: string) {
  const shopName = `${fixturePrefix}合成店铺`;
  const shops = unwrapRows(await request(baseUrl, '/api/platform-shops', { token }));
  const existing = shops.find((shop) => shop.shop === shopName);
  if (existing?.id) return String(existing.id);
  const created = unwrap(await request(baseUrl, '/api/platform-shops', { method: 'POST', token, body: {
    shopCode: 'SHOP-LOCAL-RECONCILIATION', platform: '本地验收平台', channel: 'manual', shop: shopName,
    shopType: 'self_operated', category: '自营', owner: 'local-reconciliation-owner', status: '启用', skuMappings: 0
  } }));
  const shop = created.shop && typeof created.shop === 'object' && !Array.isArray(created.shop)
    ? created.shop as JsonRecord
    : created;
  if (!shop || typeof shop !== 'object' || !('id' in shop)) throw new Error('Creating local fixture shop did not return an id.');
  return String((shop as JsonRecord).id);
}

function reconciliationRows(shopName: string) {
  const rows: JsonRecord[] = [];
  for (let index = 1; index <= 35; index += 1) {
    const samePackage = index === 1 || index === 2;
    const packageNo = samePackage ? 'PKG-SHARED-001' : `PKG-${String(index).padStart(3, '0')}`;
    const orderNo = samePackage ? 'ORDER-SHARED-001' : `ORDER-${String(index).padStart(3, '0')}`;
    const amount = samePackage ? '188.00' : (80 + index).toFixed(2);
    rows.push({
      rowNo: index + 1,
      systemOrderNo: samePackage ? 'SYSTEM-SHARED-001' : `SYSTEM-${String(index).padStart(3, '0')}`,
      sourceDocumentNo: `CK-LOCAL-${String(index).padStart(3, '0')}`,
      sourceSubOrderNo: `SUB-${String(index).padStart(3, '0')}`,
      shopName,
      skuCode: `LOCAL-REC-SKU-${String((index % 5) + 1).padStart(2, '0')}`,
      productName: `${fixturePrefix}合成货品 ${(index % 5) + 1}`,
      quantity: (index % 3) + 1,
      orderNo, expressNo: packageNo,
      paidAt: `${settlementMonth}-${String((index % 20) + 1).padStart(2, '0')} 09:00:00`,
      shippedAt: `${settlementMonth}-${String((index % 20) + 1).padStart(2, '0')} 10:00:00`,
      salesAmount: amount,
      shippingAddress: '北京市朝阳区本地验收虚构地址',
      sourceValues: { 原始备注: '仅本地验收合成数据', 原始序号: index }
    });
  }
  return rows;
}

async function ensureOutboundData(baseUrl: string, token: string, shopName: string) {
  const preview = unwrap(await request(baseUrl, '/api/outbound-import/preview', { method: 'POST', token, body: {
    sourceFilename: '润佳-local-reconciliation-acceptance.json', sourceType: 'manual_order', warehouseId, settlementMonth,
    writeMode: 'incremental', rows: reconciliationRows(shopName),
    mappingSnapshot: {
      sheetName: '本地验收', headerRow: 1,
      fields: { systemOrderNo: '系统单号', sourceDocumentNo: '出库单编号', sourceSubOrderNo: '子单号', shopName: '店铺', skuCode: '货品编号', productName: '货品名称', quantity: '数量', orderNo: '订单号', expressNo: '包裹号', paidAt: '付款时间', shippedAt: '发货时间', salesAmount: '订单支付金额', shippingAddress: '收货地区' },
      amountGranularity: 'package'
    }
  } }));
  const batchId = String(preview.batchId ?? '');
  if (!batchId) throw new Error('Outbound import preview did not return batchId.');
  await request(baseUrl, '/api/outbound-import/confirm', { method: 'POST', token, body: {
    batchId, confirmedPendingGoodsCodes: Array.isArray(preview.autoCreatableSkuCodes) ? preview.autoCreatableSkuCodes : []
  } });
}

async function ensureRemarkOptions(baseUrl: string, token: string) {
  const desired = [
    { key: 'keep', label: `${fixturePrefix}按导入金额`, amountRule: 'keep_source' },
    { key: 'refund', label: `${fixturePrefix}填写退款金额`, amountRule: 'manual_refund' },
    { key: 'zero', label: `${fixturePrefix}金额归零`, amountRule: 'zero' },
    { key: 'manual', label: `${fixturePrefix}填写实际收款`, amountRule: 'manual_actual' }
  ];
  const existing = unwrapRows(await request(baseUrl, '/api/outbound-dashboard/remark-options', { token }));
  const result = new Map<string, string>();
  for (const item of desired) {
    const found = existing.find((option) => option.label === item.label);
    const option = found ?? unwrap(await request(baseUrl, '/api/outbound-dashboard/remark-options', { method: 'POST', token, body: { label: item.label, amountRule: item.amountRule } }));
    if (typeof option.id !== 'string') throw new Error(`Reconciliation option ${item.key} did not return an id.`);
    result.set(item.key, option.id);
  }
  return result;
}

async function applyRuleExamples(baseUrl: string, token: string, optionIds: Map<string, string>) {
  const query = new URLSearchParams({ dateFrom: `${settlementMonth}-01`, dateTo: `${settlementMonth}-30`, pageSize: '100' });
  const lines = unwrapRows(await request(baseUrl, `/api/reconciliation/lines?${query}`, { token }));
  const bySystemOrder = new Map(lines.map((line) => [String(line.systemOrderNo ?? ''), line]));
  const targets = [
    ['keep', 'SYSTEM-003'], ['refund', 'SYSTEM-004'], ['zero', 'SYSTEM-005'], ['manual', 'SYSTEM-006']
  ] as const;
  for (const [rule, systemOrderNo] of targets) {
    const line = bySystemOrder.get(systemOrderNo);
    if (!line || typeof line.id !== 'string') throw new Error(`Expected fixture reconciliation line ${systemOrderNo} was not found.`);
    await request(baseUrl, `/api/outbound-dashboard/lines/${encodeURIComponent(line.id)}/remark`, {
      method: 'PATCH', token,
      body: { optionId: optionIds.get(rule), ...(rule === 'manual' || rule === 'refund' ? { amountInputCents: 4200 } : {}) }
    });
  }
}

async function seedFixture() {
  assertLocalReconciliationFixtureTarget();
  const outputPath = requiredOutputPath(process.env);
  const baseUrl = apiBaseUrl(process.env);
  const stored = (await loadStoredFixture(outputPath)) ?? {
    version: 1 as const, generatedAt: new Date().toISOString(), apiBaseUrl: baseUrl, settlementMonth, accounts: {}
  };
  const database = openStagingDatabase(loadConfig().databaseUrl);
  try {
    await runMigrations(database);
    await seedStagingDatabase(database);
    const admin = await ensureAdmin(database, stored);
    stored.accounts.admin = admin;
    // Persist the only bootstrap credential before any network/API work. If a later
    // acceptance step fails, the isolated database remains resumable without ever
    // resetting, guessing, or directly rewriting an existing user's password.
    await writeStoredFixture(outputPath, stored);
    const adminToken = await ensurePasswordReady(baseUrl, admin);
    const owner = await ensureUser(baseUrl, adminToken, stored, outputPath, 'owner', {
      loginAccount: 'local-reconciliation-owner', name: `${fixturePrefix}店铺负责人`, roleId: 'ecommerce_manager'
    });
    const assistant = await ensureUser(baseUrl, adminToken, stored, outputPath, 'salesAssistant', {
      loginAccount: 'local-reconciliation-sales-assistant', name: `${fixturePrefix}销售助理`, roleId: 'sales_assistant'
    });
    const readOnlyRoleId = await ensureReadOnlyRole(baseUrl, adminToken);
    const readOnly = await ensureUser(baseUrl, adminToken, stored, outputPath, 'readOnly', {
      loginAccount: 'local-reconciliation-read-only', name: `${fixturePrefix}仅查看无金额`, roleId: readOnlyRoleId
    });
    stored.accounts.owner = owner;
    stored.accounts.salesAssistant = assistant;
    stored.accounts.readOnly = readOnly;
    const shopId = await ensureShop(baseUrl, adminToken);
    await ensureOutboundData(baseUrl, adminToken, `${fixturePrefix}合成店铺`);
    const optionIds = await ensureRemarkOptions(baseUrl, adminToken);
    await applyRuleExamples(baseUrl, adminToken, optionIds);
    stored.generatedAt = new Date().toISOString();
    stored.apiBaseUrl = baseUrl;
    stored.ids = { warehouseId, shopId, ...Object.fromEntries(optionIds) };
    await writeStoredFixture(outputPath, stored);
    // Deliberately do not print account names or credentials. The user-selected 0600 output file is the only credential handoff.
    console.info(`Local reconciliation fixture ready: ${settlementMonth}, 35 outbound rows, four amount rules. Credential file written with mode 0600.`);
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seedFixture();
}
