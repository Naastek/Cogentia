import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { bootstrapInitialAdmin } from '../src/db/bootstrapAdmin.js';
import { loadConfig } from '../src/config.js';
import { openStagingDatabase, queryOne, type StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedStagingDatabase } from '../src/db/seed.js';

/**
 * Explicit, local-only MCP acceptance fixture. Foundation data and a first
 * administrator are the only database writes; business data and API keys use
 * the authorized HTTP APIs that an operator uses.
 */
const fixturePrefix = '本地验收 MCP';
const outputEnvironmentKey = 'LOCAL_MCP_FIXTURE_OUTPUT';
const mainKeyName = `${fixturePrefix} 主读取密钥`;
const restrictedKeyName = `${fixturePrefix} 内容受限密钥`;
const productSpecs = [
  { productCode: 'LOCAL-MCP-PRODUCT-001', productName: `${fixturePrefix} 产品一` },
  { productCode: 'LOCAL-MCP-PRODUCT-002', productName: `${fixturePrefix} 产品二` }
] as const;
const salesMonth = '2026-09';

type JsonRecord = Record<string, unknown>;
type Credentials = { loginAccount: string; password: string; name: string; roleId: string };
type StoredKey = { id: string; secret: string; scopes: string[] };
type StoredFixture = {
  version: 1;
  generatedAt: string;
  apiBaseUrl: string;
  accounts: { admin?: Credentials };
  keys: { main?: StoredKey; restricted?: StoredKey };
  ids: Record<string, string>;
};

export function assertLocalMcpFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_MCP_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_MCP_FIXTURE=YES for this explicit local-only acceptance fixture.');
  }
  if (environment.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error('Refusing to run. NODE_ENV=production is never a valid local acceptance-fixture target.');
  }
  if (environment.COMPOSE_PROJECT_NAME !== 'cogentia-local') {
    throw new Error('Refusing to run. COMPOSE_PROJECT_NAME must be exactly cogentia-local.');
  }
  if (!/^cogentia(?:[-_][a-z0-9]+)*[-_]local$/i.test(environment.PGDATABASE?.trim() ?? '') || /(staging|prod)/i.test(environment.PGDATABASE ?? '')) {
    throw new Error('Refusing to run. PGDATABASE must be a Cogentia-owned non-staging local database such as cogentia-local.');
  }
  if (!['127.0.0.1', 'localhost', '::1'].includes(environment.PGHOST?.trim() ?? '')) {
    throw new Error('Refusing to run. PGHOST must be exactly 127.0.0.1, localhost, or ::1.');
  }
  if (environment.DATABASE_URL) throw new Error('Refusing to run. DATABASE_URL is not accepted; provide explicit local PG variables.');
  apiBaseUrl(environment);
}

function apiBaseUrl(environment: NodeJS.ProcessEnv) {
  const raw = environment.API_BASE_URL?.trim();
  if (!raw) throw new Error('Refusing to run. API_BASE_URL must be an explicit local HTTP origin.');
  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new Error('Refusing to run. API_BASE_URL must be a valid URL.'); }
  if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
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
    if (value?.version === 1 && value.accounts && value.keys && value.ids) return value;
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

function randomPassword() { return `local-mcp-${randomBytes(24).toString('base64url')}`; }
function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}
function unwrap(value: unknown): JsonRecord { return record(record(value).data) || record(value); }
export function assertLocalMcpHealth(status: number, payload: unknown) {
  if (status !== 200 || unwrap(payload).environment !== 'development') {
    throw new Error('Refusing to run. API must report a healthy development environment before fixture writes.');
  }
}
function rows(value: unknown): JsonRecord[] {
  const data = record(value).data;
  const result: unknown[] = Array.isArray(data) ? data : Array.isArray(record(data).rows) ? record(data).rows as unknown[] : [];
  return result.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
}

async function request(baseUrl: string, path: string, options: { method?: string; token?: string; apiKey?: string; contractVersion?: string; body?: unknown; allowError?: boolean } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.apiKey ? { 'x-api-key': options.apiKey } : {}),
      ...(options.contractVersion ? { 'x-cogentia-contract-version': options.contractVersion } : {}),
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' })
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok && !options.allowError) throw new Error(`API ${options.method ?? 'GET'} ${path} failed (${response.status}): ${String(record(record(payload).error).code ?? 'unknown error')}`);
  return { status: response.status, payload };
}

async function ensureAdmin(database: StagingDatabase, stored: StoredFixture) {
  const existing = await queryOne<{ count: string }>(database, 'SELECT COUNT(*)::text AS count FROM users');
  if (Number(existing?.count ?? 0) > 0) {
    if (!stored.accounts.admin) throw new Error('Local database already has users; use the original LOCAL_MCP_FIXTURE_OUTPUT credential file.');
    return stored.accounts.admin;
  }
  const admin: Credentials = { loginAccount: 'local-mcp-admin', password: randomPassword(), name: `${fixturePrefix} 管理员`, roleId: 'system_admin' };
  await bootstrapInitialAdmin(database, { id: 'U-LOCAL-MCP-ADMIN', ...admin, initialPassword: admin.password });
  stored.accounts.admin = admin;
  return admin;
}

async function loginReady(baseUrl: string, credentials: Credentials) {
  let token = String(unwrap((await request(baseUrl, '/api/auth/login', { method: 'POST', body: { loginAccount: credentials.loginAccount, password: credentials.password } })).payload).token ?? '');
  if (!token) throw new Error('Local admin login did not return a token.');
  const me = unwrap((await request(baseUrl, '/api/auth/me', { token })).payload);
  if (me.passwordResetRequired === true) {
    token = String(unwrap((await request(baseUrl, '/api/auth/password', { method: 'POST', token, body: { currentPassword: credentials.password, newPassword: credentials.password } })).payload).token ?? '');
  }
  if (!token) throw new Error('Local admin password initialization did not return a token.');
  return token;
}

async function ensureProducts(baseUrl: string, token: string, stored: StoredFixture) {
  const existing = rows((await request(baseUrl, '/api/products', { token })).payload);
  for (const product of productSpecs) {
    const found = existing.find((item) => item.productCode === product.productCode);
    const created = found ?? unwrap((await request(baseUrl, '/api/products', { method: 'POST', token, body: {
      ...product, brandName: fixturePrefix, category: '本地验收', specification: '标准规格', status: '启用'
    } })).payload);
    const id = String(created.productId ?? '');
    if (!id) throw new Error(`Product ${product.productCode} did not return productId.`);
    stored.ids[product.productCode] = id;
  }
}

async function ensureOutboundWarehouse(baseUrl: string, token: string, stored: StoredFixture) {
  const warehouses = rows((await request(baseUrl, '/api/inventory/warehouses', { token })).payload);
  const usable = warehouses.find((item) => {
    const name = String(item.name ?? '');
    const status = String(item.status ?? '');
    return ['启用', 'active'].includes(status) && (name.includes('润佳') || name.includes('滁州'));
  });
  const warehouse = usable ?? unwrap((await request(baseUrl, '/api/inventory/warehouses', { method: 'POST', token, body: {
    code: 'LOCAL-MCP-RUNJIA', name: '安徽滁州润佳仓', status: '启用', region: '安徽滁州', type: '履约仓库'
  } })).payload);
  const id = String(warehouse.id ?? warehouse.warehouseId ?? '');
  if (!id) throw new Error('Local MCP warehouse did not return an id.');
  stored.ids.warehouseId = id;
  return id;
}

async function ensureSalesRows(baseUrl: string, token: string, warehouseId: string) {
  const shopName = `${fixturePrefix} 店铺`;
  const shops = rows((await request(baseUrl, '/api/platform-shops', { token })).payload);
  if (!shops.some((shop) => shop.shop === shopName)) {
    const users = rows((await request(baseUrl, '/api/users', { token })).payload);
    if (!users.some((user) => user.loginAccount === 'local-mcp-owner')) {
      await request(baseUrl, '/api/users', { method: 'POST', token, body: {
        loginAccount: 'local-mcp-owner', name: `${fixturePrefix} 店铺负责人`,
        roleId: 'ecommerce_manager', initialPassword: randomPassword(), status: '启用'
      } });
    }
    await request(baseUrl, '/api/platform-shops', { method: 'POST', token, body: {
      shopCode: 'SHOP-LOCAL-MCP', platform: '本地验收平台', channel: 'manual', shop: shopName,
      shopType: 'self_operated', category: '自营', owner: 'local-mcp-owner', status: '启用', skuMappings: 0
    } });
  }
  const rowsToImport = productSpecs.map((product, index) => ({
    rowNo: index + 2, systemOrderNo: `LOCAL-MCP-ORDER-${index + 1}`, sourceDocumentNo: `LOCAL-MCP-DOC-${index + 1}`,
    sourceSubOrderNo: `LOCAL-MCP-SUB-${index + 1}`, shopName, skuCode: `LOCAL-MCP-SKU-${index + 1}`,
    productName: product.productName, quantity: index + 1, orderNo: `LOCAL-MCP-ORDER-${index + 1}`, expressNo: `LOCAL-MCP-EXP-${index + 1}`,
    paidAt: `${salesMonth}-0${index + 1} 09:00:00`, shippedAt: `${salesMonth}-0${index + 1} 10:00:00`, salesAmount: `${(128 + index * 50).toFixed(2)}`,
    shippingAddress: '北京市朝阳区本地验收虚构地址', sourceValues: { fixture: fixturePrefix }
  }));
  const preview = unwrap((await request(baseUrl, '/api/outbound-import/preview', { method: 'POST', token, body: {
    sourceFilename: '润佳-local-mcp-acceptance.json', sourceType: 'manual_order', warehouseId, settlementMonth: salesMonth, writeMode: 'incremental', rows: rowsToImport,
    mappingSnapshot: { sheetName: fixturePrefix, headerRow: 1, amountGranularity: 'package', fields: {
      systemOrderNo: '系统单号', sourceDocumentNo: '出库单编号', sourceSubOrderNo: '子单号', shopName: '店铺', skuCode: '货品编号', productName: '货品名称', quantity: '数量', orderNo: '订单号', expressNo: '包裹号', paidAt: '付款时间', shippedAt: '发货时间', salesAmount: '订单支付金额', shippingAddress: '收货地区'
    } }
  } })).payload);
  const batchId = String(preview.batchId ?? '');
  if (!batchId) throw new Error('Outbound fixture preview did not return batchId.');
  await request(baseUrl, '/api/outbound-import/confirm', { method: 'POST', token, body: { batchId, confirmedPendingGoodsCodes: Array.isArray(preview.autoCreatableSkuCodes) ? preview.autoCreatableSkuCodes : [] } });
}

async function ensureKey(baseUrl: string, token: string, stored: StoredFixture, kind: 'main' | 'restricted', name: string, scopes: string[]) {
  const existing = rows((await request(baseUrl, '/api/integration/api-keys', { token })).payload).find((item) => item.name === name);
  if (existing) {
    const prior = stored.keys[kind];
    if (!prior || prior.id !== existing.id) throw new Error(`API key ${name} already exists, but its secret is absent from the selected output file.`);
    return prior;
  }
  const created = unwrap((await request(baseUrl, '/api/integration/api-keys', { method: 'POST', token, body: { name, purpose: 'external_api', expiresInDays: 30, scopes } })).payload);
  const secret = String(created.secret ?? '');
  const id = String(created.id ?? '');
  if (!secret || !id) throw new Error(`API key ${name} did not return its one-time secret.`);
  const key = { id, secret, scopes };
  stored.keys[kind] = key;
  return key;
}

function structured(result: Record<string, unknown>) {
  const direct = record(result.structuredContent);
  if (Object.keys(direct).length) return direct;
  const first = Array.isArray(result.content) ? result.content[0] : undefined;
  if (record(first).type === 'text') return JSON.parse(String(record(first).text)) as JsonRecord;
  throw new Error('MCP tool result did not include structured content.');
}

async function connectMcp(baseUrl: string, secret: string, contractVersion?: string) {
  const transport = new StreamableHTTPClientTransport(new URL('/api/external/v1/mcp', baseUrl), {
    requestInit: { headers: { 'X-API-Key': secret, ...(contractVersion ? { 'X-Cogentia-Contract-Version': contractVersion } : {}) } }
  });
  const client = new Client({ name: 'cogentia-local-mcp-fixture', version: '1.0.0' });
  await client.connect(transport);
  return { client, transport };
}

async function verifyMcp(baseUrl: string, main: StoredKey, restricted: StoredKey, expectedProductId: string) {
  const first = await connectMcp(baseUrl, main.secret);
  let contractVersion: string;
  try {
    const capability = structured(await first.client.callTool({ name: 'cogentia_get_capabilities', arguments: {} }));
    contractVersion = String(record(record(capability.meta).apiContract).version ?? '');
    if (!contractVersion) throw new Error('MCP capability result omitted the contract version.');
  } finally {
    await first.client.close();
    await first.transport.close();
  }

  const mainClient = await connectMcp(baseUrl, main.secret, contractVersion);
  try {
    const toolNames = (await mainClient.client.listTools()).tools.map((tool) => tool.name);
    for (const required of ['cogentia_get_capabilities', 'cogentia_list_products', 'cogentia_get_sales_metrics']) {
      if (!toolNames.includes(required)) throw new Error(`MCP tools/list omitted ${required}.`);
    }
    const repeat = structured(await mainClient.client.callTool({ name: 'cogentia_get_capabilities', arguments: {} }));
    if (String(record(record(repeat.meta).apiContract).version ?? '') !== contractVersion) throw new Error('MCP contract version changed during acceptance.');
    const mcpProducts = structured(await mainClient.client.callTool({ name: 'cogentia_list_products', arguments: { q: fixturePrefix, page: 1, pageSize: 100 } }));
    const mcpRows = rows({ data: record(mcpProducts.data).rows });
    if (!mcpRows.some((item) => String(item.id ?? item.productId) === expectedProductId)) throw new Error('MCP products result omitted the fixture product.');
    const restProducts = await request(baseUrl, `/api/external/v1/products?q=${encodeURIComponent(fixturePrefix)}&page=1&pageSize=100`, { apiKey: main.secret, contractVersion });
    const restRows = rows(restProducts.payload);
    if (!restRows.some((item) => String(item.id ?? item.productId) === expectedProductId)) throw new Error('REST products result omitted the fixture product.');
    if (JSON.stringify(mcpProducts.data) !== JSON.stringify(record(restProducts.payload).data)) throw new Error('MCP and REST products payloads differ.');
    const argumentsForMetrics = { dateFrom: `${salesMonth}-01`, dateTo: `${salesMonth}-30`, granularity: 'month' };
    const mcpMetrics = structured(await mainClient.client.callTool({ name: 'cogentia_get_sales_metrics', arguments: argumentsForMetrics }));
    const restMetrics = await request(baseUrl, `/api/external/v1/sales-metrics?dateFrom=${salesMonth}-01&dateTo=${salesMonth}-30&granularity=month`, { apiKey: main.secret, contractVersion });
    if (JSON.stringify(mcpMetrics.data) !== JSON.stringify(record(restMetrics.payload).data)) throw new Error('MCP and REST sales metrics payloads differ.');
    const salesSummary = record(record(restMetrics.payload).data).summary;
    if (Number(record(salesSummary).outboundQuantity) <= 0 || Number(record(salesSummary).salesAmountCents) <= 0) {
      throw new Error('Synthetic sales fixture did not produce positive quantity and amount metrics.');
    }
    const invalid = await mainClient.client.callTool({ name: 'cogentia_get_sales_metrics', arguments: { dateFrom: 'not-a-date' } });
    if (invalid.isError !== true) throw new Error('MCP invalid argument did not return isError.');
    const forbidden = await mainClient.client.callTool({ name: 'cogentia_get_content_sources', arguments: {} });
    if (forbidden.isError !== true) throw new Error('MCP missing-scope call did not return isError.');
  } finally {
    await mainClient.client.close();
    await mainClient.transport.close();
  }

  const restrictedClient = await connectMcp(baseUrl, restricted.secret, contractVersion);
  try {
    const tools = (await restrictedClient.client.listTools()).tools.map((tool) => tool.name);
    if (!tools.includes('cogentia_get_content_sources') || tools.includes('cogentia_list_products') || tools.includes('cogentia_get_sales_metrics')) {
      throw new Error('Restricted content API key exposed an unexpected MCP tool set.');
    }
  } finally {
    await restrictedClient.client.close();
    await restrictedClient.transport.close();
  }
  return contractVersion;
}

async function main() {
  assertLocalMcpFixtureTarget();
  const path = outputPath(process.env);
  const baseUrl = apiBaseUrl(process.env);
  const initialHealth = await request(baseUrl, '/health', { allowError: true });
  assertLocalMcpHealth(initialHealth.status, initialHealth.payload);
  const stored = (await readStored(path)) ?? { version: 1 as const, generatedAt: new Date().toISOString(), apiBaseUrl: baseUrl, accounts: {}, keys: {}, ids: {} };
  if (stored.apiBaseUrl !== baseUrl) throw new Error('Credential output belongs to a different API_BASE_URL; use a separate output file.');
  const database = openStagingDatabase(loadConfig().databaseUrl);
  try {
    await runMigrations(database);
    await seedStagingDatabase(database);
    const admin = await ensureAdmin(database, stored);
    await writeStored(path, stored); // persist an initial secret before network work
    const token = await loginReady(baseUrl, admin);
    await ensureProducts(baseUrl, token, stored);
    const warehouseId = await ensureOutboundWarehouse(baseUrl, token, stored);
    await ensureSalesRows(baseUrl, token, warehouseId);
    const mainKey = await ensureKey(baseUrl, token, stored, 'main', mainKeyName, ['products.read', 'sales.metrics.read']);
    await writeStored(path, stored); // API secrets are intentionally handed off only in mode 0600
    const restrictedKey = await ensureKey(baseUrl, token, stored, 'restricted', restrictedKeyName, ['content.read']);
    await writeStored(path, stored); // persist this one-time secret before any later verification
    stored.generatedAt = new Date().toISOString();
    await writeStored(path, stored);
    const health = await request(baseUrl, '/health');
    if (health.status !== 200) throw new Error('API health check did not return 200.');
    const contractVersion = await verifyMcp(baseUrl, mainKey, restrictedKey, stored.ids['LOCAL-MCP-PRODUCT-001']);
    console.info(`${fixturePrefix} 验收完成：health=200，MCP/REST products 与 sales-metrics 一致，contract=${contractVersion}。`);
    console.info(`示例产品：${productSpecs.map((product) => `${product.productCode}=${stored.ids[product.productCode]}`).join('；')}。密钥 ID：${mainKey.id}、${restrictedKey.id}。凭据文件已写入 0600 路径。`);
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
