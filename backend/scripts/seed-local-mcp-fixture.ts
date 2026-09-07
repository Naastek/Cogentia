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
const goodsSpecs = [
  { goodsCode: 'LOCAL-MCP-GOODS-001', goodsName: `${fixturePrefix} 货品一`, productCode: 'LOCAL-MCP-PRODUCT-001' },
  { goodsCode: 'LOCAL-MCP-GOODS-002', goodsName: `${fixturePrefix} 货品二`, productCode: 'LOCAL-MCP-PRODUCT-002' }
] as const;
const inventoryDates = ['2026-09-01', '2026-09-04'] as const;
const warehouseCode = 'LOCAL-MCP-RUNJIA';
const warehouseName = `${fixturePrefix} 润佳仓`;
const factoryCode = 'LOCAL-MCP-FACTORY';
const factoryName = `${fixturePrefix} 工厂`;
const mainReadScopes = ['products.read', 'sales.metrics.read', 'goods.read', 'inventory.read', 'goods.sales.read', 'users.read', 'costs.read'];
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
function rowList(value: unknown): JsonRecord[] {
  return Array.isArray(value)
    ? value.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    : [];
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

async function ensureGoods(baseUrl: string, token: string, stored: StoredFixture) {
  const existing = rows((await request(baseUrl, '/api/goods', { token })).payload);
  for (const goods of goodsSpecs) {
    const found = existing.find((item) => item.goodsCode === goods.goodsCode);
    const productId = stored.ids[goods.productCode];
    if (!productId) throw new Error(`Product ${goods.productCode} must exist before its local fixture goods.`);
    const created = found ?? unwrap((await request(baseUrl, '/api/goods', { method: 'POST', token, body: {
      goodsCode: goods.goodsCode,
      goodsName: goods.goodsName,
      goodsComponents: [{ legacyProductId: productId, quantity: 1 }]
    } })).payload);
    const id = String(created.goodsId ?? created.salesUnitId ?? created.id ?? '');
    if (!id) throw new Error(`Goods ${goods.goodsCode} did not return goodsId.`);
    stored.ids[goods.goodsCode] = id;
  }
}

export async function ensureOutboundWarehouse(baseUrl: string, token: string, stored: StoredFixture) {
  const warehouses = rows((await request(baseUrl, '/api/inventory/warehouses', { token })).payload);
  // Snapshot confirmation replaces the entire warehouse/date, so never borrow
  // a foundation or operator-created warehouse for acceptance data.
  const usable = warehouses.find((item) => item.code === warehouseCode || item.id === `WH-${warehouseCode}`);
  if (usable && (usable.name !== warehouseName || !['启用', 'active'].includes(String(usable.status)))) {
    throw new Error('Refusing to reuse a warehouse with an ambiguous local MCP fixture identity.');
  }
  const warehouse = usable ?? unwrap((await request(baseUrl, '/api/inventory/warehouses', { method: 'POST', token, body: {
    code: warehouseCode, name: warehouseName, status: '启用', region: '本地验收', type: '履约仓库'
  } })).payload);
  const id = String(warehouse.id ?? warehouse.warehouseId ?? '');
  if (!id) throw new Error('Local MCP warehouse did not return an id.');
  stored.ids.warehouseId = id;
  return id;
}

const inventoryTemplateFields = { goodsCode: '货品编号', goodsName: '货品名称', quantity: '库存数量' };
const outboundTemplateFields = {
  systemOrderNo: '系统单号', sourceDocumentNo: '出库单编号', sourceSubOrderNo: '子单号', shopName: '店铺',
  skuCode: '货品编号', productName: '货品名称', quantity: '数量', orderNo: '订单号', expressNo: '包裹号',
  paidAt: '付款时间', shippedAt: '发货时间', salesAmount: '订单支付金额', shippingAddress: '收货地区'
};

async function ensureWarehouseTemplates(baseUrl: string, token: string, warehouseId: string) {
  const templates: Record<string, JsonRecord> = {};
  for (const kind of ['outbound', 'inventory'] as const) {
    let binding = unwrap((await request(baseUrl, `/api/inventory/warehouses/${encodeURIComponent(warehouseId)}/import-template-bindings/${kind}`, { token })).payload);
    if (!binding.templateId) {
      const fields = kind === 'outbound' ? outboundTemplateFields : inventoryTemplateFields;
      binding = unwrap((await request(baseUrl, `/api/inventory/warehouses/${encodeURIComponent(warehouseId)}/import-templates/${kind}/current`, {
        method: 'PUT', token, body: {
          expectedBindingVersion: 0, name: `${fixturePrefix} ${kind} 模板`,
          sourceFilename: `local-mcp-${kind}-template.xlsx`, sheetName: fixturePrefix, headerRow: 1,
          columns: Object.values(fields), fields, ...(kind === 'outbound' ? { amountGranularity: 'package' } : {})
        }
      })).payload);
    }
    const template = record(binding.template);
    templates[kind] = {
      templateId: binding.templateId, templateVersion: template.version, templateBindingVersion: binding.bindingVersion,
      sourceColumns: template.columns, fields: template.fields, override: false
    };
  }
  return templates;
}

async function ensureSalesRows(baseUrl: string, token: string, warehouseId: string, importTemplate: JsonRecord) {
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
    mappingSnapshot: { ...importTemplate, sheetName: fixturePrefix, headerRow: 1, amountGranularity: 'package' }
  } })).payload);
  const batchId = String(preview.batchId ?? '');
  if (!batchId) throw new Error('Outbound fixture preview did not return batchId.');
  await request(baseUrl, '/api/outbound-import/confirm', { method: 'POST', token, body: { batchId, confirmedPendingGoodsCodes: Array.isArray(preview.autoCreatableSkuCodes) ? preview.autoCreatableSkuCodes : [] } });
}

async function ensureGoodsSnapshots(baseUrl: string, token: string, warehouseId: string, stored: StoredFixture, importTemplate: JsonRecord) {
  const quantities = [[7, 4], [9, 5]] as const;
  for (const [dateIndex, cutoffDate] of inventoryDates.entries()) {
    const preview = unwrap((await request(baseUrl, '/api/inventory/goods-snapshots/preview', { method: 'POST', token, body: {
      cutoffDate,
      warehouseId,
      importTemplate,
      rows: goodsSpecs.map((goods, goodsIndex) => ({
        goodsId: stored.ids[goods.goodsCode], goodsCode: goods.goodsCode, goodsName: goods.goodsName, quantity: quantities[dateIndex][goodsIndex]
      }))
    } })).payload);
    const previewRows = Array.isArray(preview.rows) ? preview.rows : [];
    if (previewRows.length !== goodsSpecs.length) throw new Error(`Goods inventory preview for ${cutoffDate} omitted local fixture goods.`);
    const confirmed = rows((await request(baseUrl, '/api/inventory/goods-snapshots/confirm', { method: 'POST', token, body: {
      cutoffDate, warehouseId, importTemplate, rows: previewRows
    } })).payload);
    for (const goods of goodsSpecs) {
      const row = confirmed.find((item) => item.goodsId === stored.ids[goods.goodsCode]);
      const id = String(row?.id ?? '');
      if (!id) throw new Error(`Goods inventory confirmation for ${cutoffDate} omitted ${goods.goodsCode}.`);
      stored.ids[`goodsSnapshot:${cutoffDate}:${goods.goodsCode}`] = id;
    }
  }
}

async function ensureFactory(baseUrl: string, token: string, stored: StoredFixture) {
  const factories = rows((await request(baseUrl, '/api/inventory/factories', { token })).payload);
  const found = factories.find((item) => item.id === factoryCode || item.code === factoryCode || item.name === factoryName);
  const created = found ?? unwrap((await request(baseUrl, '/api/inventory/factories', { method: 'POST', token, body: {
    code: factoryCode, name: factoryName, status: '启用', region: '本地验收', materialScope: '原料、包材'
  } })).payload);
  const id = String(created.id ?? '');
  if (!id) throw new Error('Local MCP factory did not return an id.');
  stored.ids.factoryId = id;
  return id;
}

async function ensureFactorySnapshots(baseUrl: string, token: string, factoryId: string, stored: StoredFixture) {
  const quantities = [[11, 3], [13, 5]] as const;
  for (const [dateIndex, cutoffDate] of inventoryDates.entries()) {
    const preview = unwrap((await request(baseUrl, '/api/inventory/factory-snapshots/preview', { method: 'POST', token, body: {
      cutoffDate,
      rows: goodsSpecs.map((goods, goodsIndex) => ({
        factoryId,
        productId: stored.ids[goods.productCode],
        productName: productSpecs.find((product) => product.productCode === goods.productCode)?.productName,
        materialType: goodsIndex === 0 ? '原料' : '包材',
        quantity: quantities[dateIndex][goodsIndex],
        unit: goodsIndex === 0 ? 'kg' : '箱',
        batchNo: `LOCAL-MCP-${cutoffDate.replaceAll('-', '')}-${goodsIndex + 1}`
      }))
    } })).payload);
    const previewRows = Array.isArray(preview.rows) ? preview.rows : [];
    if (previewRows.length !== goodsSpecs.length) throw new Error(`Factory inventory preview for ${cutoffDate} omitted local fixture batches.`);
    const confirmed = rows((await request(baseUrl, '/api/inventory/factory-snapshots/confirm', { method: 'POST', token, body: { cutoffDate, rows: previewRows } })).payload);
    for (let goodsIndex = 0; goodsIndex < goodsSpecs.length; goodsIndex += 1) {
      const batchNo = `LOCAL-MCP-${cutoffDate.replaceAll('-', '')}-${goodsIndex + 1}`;
      const row = confirmed.find((item) => item.factoryId === factoryId && item.batchNo === batchNo);
      const id = String(row?.id ?? '');
      if (!id) throw new Error(`Factory inventory confirmation for ${batchNo} omitted its fixture snapshot.`);
      stored.ids[`factorySnapshot:${cutoffDate}:${batchNo}`] = id;
    }
  }
}

async function ensureKey(baseUrl: string, token: string, stored: StoredFixture, kind: 'main' | 'restricted', name: string, scopes: string[]) {
  const existing = rows((await request(baseUrl, '/api/integration/api-keys', { token })).payload).find((item) => item.name === name);
  if (existing) {
    const prior = stored.keys[kind];
    if (!prior || prior.id !== existing.id) throw new Error(`API key ${name} already exists, but its secret is absent from the selected output file.`);
    return { ...prior, scopes: Array.isArray(existing.scopes) ? existing.scopes.map((scope) => String(scope)) : prior.scopes };
  }
  const created = unwrap((await request(baseUrl, '/api/integration/api-keys', { method: 'POST', token, body: { name, purpose: 'external_api', expiresInDays: 30, scopes } })).payload);
  const secret = String(created.secret ?? '');
  const id = String(created.id ?? '');
  if (!secret || !id) throw new Error(`API key ${name} did not return its one-time secret.`);
  const key = { id, secret, scopes };
  stored.keys[kind] = key;
  return key;
}

async function ensureKeyScopes(baseUrl: string, token: string, stored: StoredFixture, key: StoredKey, scopes: readonly string[]) {
  const required = Array.from(new Set([...key.scopes, ...scopes]));
  if (required.every((scope) => key.scopes.includes(scope))) {
    stored.keys.main = key;
    return key;
  }
  const updated = unwrap((await request(baseUrl, `/api/integration/api-keys/${encodeURIComponent(key.id)}/scopes`, {
    method: 'PATCH', token, body: { scopes: required }
  })).payload);
  const nextScopes = Array.isArray(updated.scopes) ? updated.scopes.map((scope) => String(scope)) : [];
  if (!required.every((scope) => nextScopes.includes(scope))) throw new Error('Main API key scope update did not retain all requested read scopes.');
  const next = { ...key, scopes: nextScopes };
  stored.keys.main = next;
  return next;
}

export function structured(result: Record<string, unknown>) {
  if (result.isError === true) throw new Error('MCP tool returned an error during local acceptance.');
  const direct = record(result.structuredContent);
  const first = Array.isArray(result.content) ? result.content[0] : undefined;
  const payload = Object.keys(direct).length ? direct
    : record(first).type === 'text' ? record(JSON.parse(String(record(first).text))) : {};
  if (payload.error || !Object.hasOwn(payload, 'data') || !Object.keys(record(payload.meta)).length) {
    throw new Error('MCP tool result did not include a successful data and metadata envelope.');
  }
  return payload;
}

async function connectMcp(baseUrl: string, secret: string, contractVersion?: string) {
  const transport = new StreamableHTTPClientTransport(new URL('/api/external/v1/mcp', baseUrl), {
    requestInit: { headers: { 'X-API-Key': secret, ...(contractVersion ? { 'X-Cogentia-Contract-Version': contractVersion } : {}) } }
  });
  const client = new Client({ name: 'cogentia-local-mcp-fixture', version: '1.0.0' });
  await client.connect(transport);
  return { client, transport };
}

async function verifyMcp(baseUrl: string, main: StoredKey, restricted: StoredKey, expectedProductId: string, fixtureIds: Record<string, string>) {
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
    for (const required of [
      'cogentia_get_capabilities', 'cogentia_list_products', 'cogentia_get_sales_metrics', 'cogentia_get_inventory',
      'cogentia_get_outbound_filters', 'cogentia_get_outbound_summary', 'cogentia_get_outbound_lines',
      'cogentia_list_inventory_warehouses', 'cogentia_list_inventory_factories',
      'cogentia_get_inventory_snapshot_history', 'cogentia_get_factory_inventory'
    ]) {
      if (!toolNames.includes(required)) throw new Error(`MCP tools/list omitted ${required}.`);
    }
    const repeat = structured(await mainClient.client.callTool({ name: 'cogentia_get_capabilities', arguments: {} }));
    if (String(record(record(repeat.meta).apiContract).version ?? '') !== contractVersion) throw new Error('MCP contract version changed during acceptance.');
    const mcpProducts = structured(await mainClient.client.callTool({ name: 'cogentia_list_products', arguments: { q: fixturePrefix, page: 1, pageSize: 100 } }));
    const mcpRows = rows({ data: record(mcpProducts.data).rows });
    if (!mcpRows.some((item) => String(item.id ?? item.productId) === expectedProductId)) throw new Error('MCP products result omitted the fixture product.');
    for (const operation of ['capabilities', 'users', 'products', 'costs', 'goods', 'sales-metrics',
      'inventory', 'goods-sales', 'content-facts', 'content-entities', 'content-analytics', 'content-sources']) {
      const retired = await request(baseUrl, `/api/external/v1/${operation}`, { apiKey: main.secret, allowError: true });
      if (retired.status !== 410 || record(record(retired.payload).error).code !== 'EXTERNAL_HTTP_API_RETIRED') {
        throw new Error(`Legacy HTTP operation ${operation} was not retired.`);
      }
    }
    for (const name of ['cogentia_list_users', 'cogentia_list_costs', 'cogentia_list_goods']) {
      structured(await mainClient.client.callTool({ name, arguments: {} }));
    }
    const goodsSales = structured(await mainClient.client.callTool({ name: 'cogentia_get_goods_sales', arguments: {
      dateFrom: `${salesMonth}-01`, dateTo: `${salesMonth}-30`, groupBy: 'goods'
    } }));
    if (!rowList(record(goodsSales.data).rows).length) throw new Error('MCP goods sales omitted the fixture goods.');
    const argumentsForMetrics = { dateFrom: `${salesMonth}-01`, dateTo: `${salesMonth}-30`, granularity: 'month' };
    const mcpMetrics = structured(await mainClient.client.callTool({ name: 'cogentia_get_sales_metrics', arguments: argumentsForMetrics }));
    const salesSummary = record(mcpMetrics.data).summary;
    if (Number(record(salesSummary).outboundQuantity) !== 3 || Number(record(salesSummary).salesAmountCents) !== 30_600) {
      throw new Error('Synthetic sales fixture did not produce the expected September quantity=3 and amount=30600 cents.');
    }
    const dailyArguments = { dateFrom: `${salesMonth}-01`, dateTo: `${salesMonth}-30`, granularity: 'day' as const };
    const mcpDailyMetrics = structured(await mainClient.client.callTool({ name: 'cogentia_get_sales_metrics', arguments: dailyArguments }));
    if (Number(record(record(mcpDailyMetrics.data).summary).salesAmountCents) !== 30_600) {
      throw new Error('MCP daily metrics did not retain the exact synthetic amount.');
    }

    const outboundFilters = structured(await mainClient.client.callTool({ name: 'cogentia_get_outbound_filters', arguments: { dimension: 'warehouse' } }));
    const outboundWarehouseRows = rowList(record(outboundFilters.data).rows);
    if (!outboundWarehouseRows.some((row) => row.id === fixtureIds.warehouseId)) throw new Error('Outbound warehouse directory omitted the fixture warehouse.');
    for (const groupBy of ['goods', 'shop', 'platform', 'warehouse'] as const) {
      const outboundSummary = structured(await mainClient.client.callTool({ name: 'cogentia_get_outbound_summary', arguments: {
        dateFrom: `${salesMonth}-01`, dateTo: `${salesMonth}-30`, granularity: 'month', groupBy, page: 1, pageSize: 100
      } }));
      const data = record(outboundSummary.data);
      const summary = record(data.summary);
      if (Number(summary.quantity) !== 3 || Number(summary.importedAmountCents) !== 30_600 || Number(summary.knownAmountCents) !== 30_600) {
        throw new Error(`Outbound ${groupBy} summary did not retain the exact synthetic aggregate.`);
      }
      const groups = rowList(record(data.groups).rows);
      const groupQuantity = groups.reduce((total, group) => total + Number(group.quantity ?? 0), 0);
      const groupAmount = groups.reduce((total, group) => total + Number(group.importedAmountCents ?? 0), 0);
      if (groupQuantity !== 3 || groupAmount !== 30_600) throw new Error(`Outbound ${groupBy} groups did not retain the exact synthetic aggregate.`);
    }
    const outboundLines = structured(await mainClient.client.callTool({ name: 'cogentia_get_outbound_lines', arguments: {
      dateFrom: `${salesMonth}-01`, dateTo: `${salesMonth}-30`, page: 1, pageSize: 100
    } }));
    const lineRows = rowList(record(outboundLines.data).rows);
    if (lineRows.length < 2 || lineRows.filter((row) => String(record(row.warehouse).id) === fixtureIds.warehouseId).reduce((total, row) => total + Number(row.quantity ?? 0), 0) !== 3) {
      throw new Error('Outbound lines did not include the exact synthetic warehouse quantity.');
    }
    if (/shippingAddress|北京市朝阳区本地验收虚构地址|expressNo/i.test(JSON.stringify({ outboundFilters, outboundLines }))) {
      throw new Error('Outbound directory or lines exposed fixture PII fields.');
    }

    const exactInventoryArguments = { cutoffDate: '2026-09-04', warehouseId: fixtureIds.warehouseId, page: 1, pageSize: 100 };
    const mcpInventory = structured(await mainClient.client.callTool({ name: 'cogentia_get_inventory', arguments: exactInventoryArguments }));
    const inventoryRows = rowList(record(mcpInventory.data).rows);
    for (const goods of goodsSpecs) {
      const row = inventoryRows.find((item) => record(item.item).id === fixtureIds[goods.goodsCode]);
      if (!row || record(row.costValue).amountCents !== null || record(row.salesPriceValue).amountCents !== null || record(row.costValue).status !== 'not_configured' || record(row.salesPriceValue).status !== 'not_configured') {
        throw new Error(`Exact warehouse inventory did not retain missing valuations for ${goods.goodsCode}.`);
      }
    }
    const warehouses = structured(await mainClient.client.callTool({ name: 'cogentia_list_inventory_warehouses', arguments: { page: 1, pageSize: 100 } }));
    const warehouseRows = rowList(record(warehouses.data).rows);
    const fixtureWarehouse = warehouseRows.find((row) => record(row.warehouse).id === fixtureIds.warehouseId);
    if (!fixtureWarehouse || String(record(fixtureWarehouse.snapshotCoverage).authoritativeLatestDate ?? '') !== '2026-09-04') throw new Error('Inventory warehouse directory omitted the latest fixture snapshot date.');
    const history = structured(await mainClient.client.callTool({ name: 'cogentia_get_inventory_snapshot_history', arguments: {
      dateFrom: '2026-09-01', dateTo: '2026-09-04', warehouseId: fixtureIds.warehouseId, page: 1, pageSize: 100
    } }));
    const historyRows = rowList(record(history.data).rows);
    for (const [date, quantities] of [['2026-09-01', [7, 4]], ['2026-09-04', [9, 5]] as const] as const) {
      for (const [index, goods] of goodsSpecs.entries()) {
        if (!historyRows.some((row) => row.cutoffDate === date && record(row.item).id === fixtureIds[goods.goodsCode] && Number(row.quantity) === quantities[index] && row.valuationBasis === 'not_evaluated_for_history')) {
          throw new Error(`Inventory history omitted the exact ${date} ${goods.goodsCode} fixture quantity.`);
        }
      }
    }
    const factories = structured(await mainClient.client.callTool({ name: 'cogentia_list_inventory_factories', arguments: { q: fixturePrefix, page: 1, pageSize: 100 } }));
    const factoryRows = rowList(record(factories.data).rows);
    const fixtureFactory = factoryRows.find((row) => record(row.factory).id === fixtureIds.factoryId);
    if (!fixtureFactory || String(record(fixtureFactory.snapshotCoverage).latestDate ?? '') !== '2026-09-04') throw new Error('Inventory factory directory omitted the latest fixture snapshot date.');
    for (const [cutoffDate, quantities] of [['2026-09-01', [11, 3]], ['2026-09-04', [13, 5]] as const] as const) {
      const factoryInventory = structured(await mainClient.client.callTool({ name: 'cogentia_get_factory_inventory', arguments: { cutoffDate, factoryId: fixtureIds.factoryId, page: 1, pageSize: 100 } }));
      const factoryRowsForDate = rowList(record(factoryInventory.data).rows);
      if (factoryRowsForDate.length !== 2 || goodsSpecs.some((goods, index) => !factoryRowsForDate.some((row) =>
        record(row.item).id === fixtureIds[goods.productCode]
          && row.quantity === quantities[index] && row.unit === (index === 0 ? 'kg' : '箱')
      )) || record(record(factoryInventory.data).summary).totalQuantity !== null) {
        throw new Error(`Factory inventory did not retain exact ${cutoffDate} batch quantities.`);
      }
      if (factoryRowsForDate.some((row) => record(row.costValue).amountCents !== null || record(row.salesPriceValue).amountCents !== null || record(row.costValue).status !== 'not_configured' || record(row.salesPriceValue).status !== 'not_configured')) {
        throw new Error(`Factory inventory did not retain missing valuations for ${cutoffDate}.`);
      }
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
    const forbiddenReadTools = [
      'cogentia_list_products', 'cogentia_get_sales_metrics', 'cogentia_get_inventory',
      'cogentia_get_outbound_filters', 'cogentia_get_outbound_summary', 'cogentia_get_outbound_lines',
      'cogentia_list_inventory_warehouses', 'cogentia_list_inventory_factories',
      'cogentia_get_inventory_snapshot_history', 'cogentia_get_factory_inventory'
    ];
    if (!tools.includes('cogentia_get_content_sources') || forbiddenReadTools.some((tool) => tools.includes(tool))) {
      throw new Error('Restricted content API key exposed an unexpected MCP tool set.');
    }
    structured(await restrictedClient.client.callTool({ name: 'cogentia_get_capabilities', arguments: {} }));
    for (const [name, args] of [
      ['cogentia_get_content_sources', {}],
      ['cogentia_get_content_entities', {}],
      ['cogentia_get_content_facts', { reportType: 'natural_works' }],
      ['cogentia_get_content_analytics', { reportType: 'natural_works', metricKey: 'playCount' }]
    ] as const) {
      structured(await restrictedClient.client.callTool({ name, arguments: args }));
    }
  } finally {
    await restrictedClient.client.close();
    await restrictedClient.transport.close();
  }
  return contractVersion;
}

async function verifyBearerArgumentConnection(baseUrl: string, key: StoredKey, token: string) {
  // Model a client that can configure a static Bearer credential, but cannot
  // change HTTP headers after capability discovery. Only tool arguments vary.
  const client = new Client({ name: 'cogentia-local-bearer-compatibility', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/api/external/v1/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${key.secret}` } }
  });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    if (!tools.tools.every((tool) => tool.inputSchema.properties?.contractVersion)) {
      throw new Error('MCP tools did not publish contractVersion arguments.');
    }
    const discovery = structured(await client.callTool({ name: 'cogentia_get_capabilities', arguments: {} }));
    const contractVersion = record(discovery.data).contractVersion;
    if (typeof contractVersion !== 'string' || !contractVersion) throw new Error('MCP discovery omitted the data contract.');
    structured(await client.callTool({ name: 'cogentia_get_capabilities', arguments: { contractVersion } }));
    const products = structured(await client.callTool({ name: 'cogentia_list_products', arguments: { contractVersion, q: fixturePrefix, pageSize: 1 } }));
    if (!rowList(record(products.data).rows).length) throw new Error('Bearer-only MCP query omitted the fixture products.');
    const keys = await request(baseUrl, '/api/integration/api-keys', { token });
    if (rows(keys.payload).find((item) => item.id === key.id)?.connectionStatus !== 'connected') {
      throw new Error('Bearer-only MCP tool argument handshake did not verify the connection.');
    }
  } finally {
    await client.close();
    await transport.close();
  }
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
    await ensureGoods(baseUrl, token, stored);
    const warehouseId = await ensureOutboundWarehouse(baseUrl, token, stored);
    const templates = await ensureWarehouseTemplates(baseUrl, token, warehouseId);
    await ensureSalesRows(baseUrl, token, warehouseId, templates.outbound!);
    await ensureGoodsSnapshots(baseUrl, token, warehouseId, stored, templates.inventory!);
    const factoryId = await ensureFactory(baseUrl, token, stored);
    await ensureFactorySnapshots(baseUrl, token, factoryId, stored);
    const createdMainKey = await ensureKey(baseUrl, token, stored, 'main', mainKeyName, [...mainReadScopes]);
    const mainKey = await ensureKeyScopes(baseUrl, token, stored, createdMainKey, mainReadScopes);
    await writeStored(path, stored); // API secrets are intentionally handed off only in mode 0600
    const restrictedKey = await ensureKey(baseUrl, token, stored, 'restricted', restrictedKeyName, ['content.read']);
    await writeStored(path, stored); // persist this one-time secret before any later verification
    stored.generatedAt = new Date().toISOString();
    await writeStored(path, stored);
    const health = await request(baseUrl, '/health');
    if (health.status !== 200) throw new Error('API health check did not return 200.');
    const contractVersion = await verifyMcp(baseUrl, mainKey, restrictedKey, stored.ids['LOCAL-MCP-PRODUCT-001'], stored.ids);
    await verifyBearerArgumentConnection(baseUrl, mainKey, token);
    console.info('兼容验收通过：标准 MCP SDK 使用固定 Bearer 凭证和 contractVersion 工具参数完成已连接验证。');
    console.info(`${fixturePrefix} 验收完成：health=200，MCP 产品、销售、库存及受限内容调用通过，12 个旧 HTTP 入口均返回 410，contract=${contractVersion}。`);
    console.info(`示例产品：${productSpecs.map((product) => `${product.productCode}=${stored.ids[product.productCode]}`).join('；')}。密钥 ID：${mainKey.id}、${restrictedKey.id}。凭据文件已写入 0600 路径。`);
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
