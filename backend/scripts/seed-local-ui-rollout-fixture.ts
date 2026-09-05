import { chmod, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const fixturePrefix = '本地验收·UI改造·';
const settlementMonth = '2026-09';
const cutoffDate = '2026-09-05';
const credentialsPath = '/tmp/cogentia-reconciliation-fixture.json';
const resultPath = '/tmp/cogentia-ui-rollout-fixture-result.json';
const frontendBaseUrl = 'http://127.0.0.1:15173';

type JsonRecord = Record<string, unknown>;

type Credentials = {
  loginAccount: string;
  password: string;
};

type FixtureResult = {
  version: 1;
  generatedAt: string;
  fixturePrefix: string;
  settlementMonth: string;
  cutoffDate: string;
  apiBaseUrl: string;
  frontendBaseUrl: string;
  identifiers: Record<string, unknown>;
  inspectionUrls: Record<string, string>;
  verification: Record<string, unknown>;
};

export function assertLocalUiRolloutFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_UI_ROLLOUT_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_UI_ROLLOUT_FIXTURE=YES for this explicit local-only acceptance fixture.');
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
    throw new Error('Refusing to run. DATABASE_URL is not accepted; this fixture only uses the local HTTP API.');
  }
  if (environment.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error('Refusing to run. NODE_ENV=production is never a valid fixture target.');
  }
  apiBaseUrl(environment);
}

function apiBaseUrl(environment: NodeJS.ProcessEnv) {
  const raw = environment.API_BASE_URL?.trim();
  if (!raw) throw new Error('Refusing to run. API_BASE_URL must explicitly name the local API origin.');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Refusing to run. API_BASE_URL must be a valid URL.');
  }
  if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error('Refusing to run. API_BASE_URL must be a loopback HTTP origin without credentials, path, query, or fragment.');
  }
  return parsed.origin;
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}

function unwrap(value: unknown): JsonRecord {
  const payload = record(value);
  return record(payload.data);
}

function rows(value: unknown): JsonRecord[] {
  const data = record(value).data;
  const values: unknown[] = Array.isArray(data) ? data : Array.isArray(record(data).rows) ? record(data).rows as unknown[] : [];
  return values.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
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
    const error = record(record(payload).error);
    throw new Error(`API ${options.method ?? 'GET'} ${path} failed (${response.status}): ${String(error.code ?? error.message ?? 'unknown error')}`);
  }
  return payload;
}

export function assertLocalUiRolloutHealth(status: number, payload: unknown) {
  const health = unwrap(payload);
  if (status !== 200 || health.status !== 'ready' || health.environment !== 'development') {
    throw new Error('Refusing to run. API must report a ready development environment before fixture writes.');
  }
}

async function loadAdminCredentials(): Promise<Credentials> {
  const stored = JSON.parse(await readFile(credentialsPath, 'utf8')) as JsonRecord;
  const admin = record(record(stored.accounts).admin);
  const loginAccount = typeof admin.loginAccount === 'string' ? admin.loginAccount : '';
  const password = typeof admin.password === 'string' ? admin.password : '';
  if (!loginAccount || !password) throw new Error('Refusing to run. The local reconciliation fixture credential file does not contain an administrator account.');
  return { loginAccount, password };
}

async function login(baseUrl: string, credentials: Credentials) {
  const data = unwrap(await request(baseUrl, '/api/auth/login', {
    method: 'POST', body: credentials
  }));
  if (typeof data.token !== 'string' || !data.token) throw new Error('Local fixture login did not return a token.');
  return data.token;
}

async function ensureShop(baseUrl: string, token: string, suffix: '报价店铺 A' | '报价店铺 B') {
  const shop = `${fixturePrefix}${suffix}`;
  const shopCode = suffix === '报价店铺 A' ? 'LOCAL-UI-ROLLOUT-A' : 'LOCAL-UI-ROLLOUT-B';
  const existing = rows(await request(baseUrl, '/api/platform-shops', { token }))
    .find((item) => item.shop === shop || item.shopCode === shopCode);
  if (existing?.id) return existing;
  const created = unwrap(await request(baseUrl, '/api/platform-shops', {
    method: 'POST', token,
    body: {
      shopCode,
      platform: '本地验收平台',
      channel: 'manual',
      shop,
      shopType: 'self_operated',
      category: '自营',
      status: '启用',
      skuMappings: 0
    }
  }));
  const result = record(created);
  if (typeof result.id !== 'string') throw new Error(`Creating fixture shop ${suffix} did not return an id.`);
  return result;
}

async function ensureQuote(baseUrl: string, token: string, input: { shop: JsonRecord; code: string; name: string }) {
  const quotes = rows(await request(baseUrl, '/api/channel-quotes', { token }));
  const existing = quotes.find((quote) => quote.salesUnitCode === input.code && quote.shop === input.shop.shop && quote.quoteStatus === 'active');
  if (existing?.id) return existing;
  const created = unwrap(await request(baseUrl, '/api/channel-quotes', {
    method: 'POST', token,
    body: {
      shopCode: input.shop.shopCode,
      shop: input.shop.shop,
      channel: 'manual',
      channelLabel: '本地验收平台',
      salesUnitCode: input.code,
      salesUnitName: input.name,
      productRef: input.code,
      quotePrice: 99.9,
      floorPrice: 88.8,
      commissionMode: 'none',
      commissionModeLabel: '无佣金',
      commissionRate: 0,
      fixedFee: 0,
      commissionEstimate: 0,
      effectiveFrom: `${settlementMonth}-01`,
      settlementMonth,
      ownerUser: `${fixturePrefix}验收管理员`
    }
  }));
  if (typeof created.id !== 'string') throw new Error(`Creating fixture quote ${input.code} did not return an id.`);
  return created;
}

async function ensureFactory(baseUrl: string, token: string, suffix: '零库存工厂仓' | '无快照工厂仓') {
  const name = `${fixturePrefix}${suffix}`;
  const code = suffix === '零库存工厂仓' ? 'LOCAL-UI-ZERO' : 'LOCAL-UI-MISSING';
  const factories = rows(await request(baseUrl, '/api/inventory/factories?includeArchived=true', { token }));
  const existing = factories.find((factory) => factory.name === name || factory.code === code);
  if (existing?.id) {
    if (existing.status === 'archived') throw new Error(`Fixture factory ${name} is archived; refusing to repurpose archived business data.`);
    return existing;
  }
  const created = unwrap(await request(baseUrl, '/api/inventory/factories', {
    method: 'POST', token,
    body: { name, code, status: '启用', region: '本地验收', materialScope: '成品' }
  }));
  if (typeof created.id !== 'string') throw new Error(`Creating fixture factory ${name} did not return an id.`);
  return created;
}

async function firstActiveProduct(baseUrl: string, token: string) {
  const product = rows(await request(baseUrl, '/api/products', { token }))
    .find((item) => typeof item.productId === 'string' && typeof item.productCode === 'string' && typeof item.productName === 'string' && item.status !== '归档');
  if (!product) throw new Error('Refusing to create a factory snapshot: no active Product Center product exists in the local fixture.');
  return product;
}

async function ensureKnownZeroSnapshot(baseUrl: string, token: string, factory: JsonRecord, product: JsonRecord) {
  const snapshotPath = `/api/inventory/factory-snapshots?cutoffDate=${cutoffDate}&factoryId=${encodeURIComponent(String(factory.id))}`;
  const current = rows(await request(baseUrl, snapshotPath, { token }));
  const existing = current.find((row) => row.batchNo === 'LOCAL-UI-ZERO-BATCH' && Number(row.quantity ?? row.pieceQuantity) === 0);
  if (existing) return existing;
  const payload = {
    cutoffDate,
    rows: [{
      factoryId: factory.id,
      productId: product.productId,
      productCode: product.productCode,
      productName: product.productName,
      materialType: '成品',
      quantity: 0,
      unit: '件',
      batchNo: 'LOCAL-UI-ZERO-BATCH',
      remark: `${fixturePrefix}数量为零，用于区分已知零库存与无快照。`,
      status: '启用'
    }]
  };
  await request(baseUrl, '/api/inventory/factory-snapshots/preview', { method: 'POST', token, body: payload });
  await request(baseUrl, '/api/inventory/factory-snapshots/confirm', { method: 'POST', token, body: payload });
  const result = rows(await request(baseUrl, snapshotPath, { token }));
  const zero = result.find((row) => row.batchNo === 'LOCAL-UI-ZERO-BATCH' && Number(row.quantity ?? row.pieceQuantity) === 0);
  if (!zero) throw new Error('Confirmed zero inventory snapshot was not returned by the official read API.');
  return zero;
}

async function verifyMissingSnapshot(baseUrl: string, token: string, factory: JsonRecord) {
  const result = rows(await request(baseUrl, `/api/inventory/factory-snapshots?cutoffDate=${cutoffDate}&factoryId=${encodeURIComponent(String(factory.id))}`, { token }));
  if (result.length !== 0) throw new Error('The fixture warehouse intended to have no snapshot already has records for the acceptance cutoff date.');
  return result;
}

async function writeResult(value: FixtureResult) {
  await writeFile(resultPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(resultPath, 0o600);
}

async function seedFixture() {
  assertLocalUiRolloutFixtureTarget();
  const baseUrl = apiBaseUrl(process.env);
  const healthResponse = await fetch(`${baseUrl}/health`);
  const healthPayload = await healthResponse.json().catch(() => ({}));
  assertLocalUiRolloutHealth(healthResponse.status, healthPayload);
  const token = await login(baseUrl, await loadAdminCredentials());

  const [shopA, shopB] = await Promise.all([
    ensureShop(baseUrl, token, '报价店铺 A'),
    ensureShop(baseUrl, token, '报价店铺 B')
  ]);
  const quoteA = await ensureQuote(baseUrl, token, { shop: shopA, code: 'LOCAL-UI-MISSING-COST-A', name: `${fixturePrefix}缺成本报价 A` });
  const quoteB = await ensureQuote(baseUrl, token, { shop: shopB, code: 'LOCAL-UI-MISSING-COST-B', name: `${fixturePrefix}缺成本报价 B` });
  const [zeroFactory, missingFactory, product] = await Promise.all([
    ensureFactory(baseUrl, token, '零库存工厂仓'),
    ensureFactory(baseUrl, token, '无快照工厂仓'),
    firstActiveProduct(baseUrl, token)
  ]);
  const zeroSnapshot = await ensureKnownZeroSnapshot(baseUrl, token, zeroFactory, product);
  const missingSnapshots = await verifyMissingSnapshot(baseUrl, token, missingFactory);
  const profit = unwrap(await request(baseUrl, `/api/profit-dashboard/resource?month=${settlementMonth}`, { token }));
  const context = record(profit.context);
  const coverage = record(profit.coverage);
  const missingInputs = Array.isArray(context.missingInputs) ? context.missingInputs : [];
  if (context.source !== 'active_quotes_and_recorded_expenses' || context.calculation !== 'trial' || !missingInputs.includes('product_cost') || Number(coverage.missingCostQuotes) < 2 || profit.summary === undefined || record(profit.summary).productGrossProfit !== null) {
    throw new Error('Profit resource did not report the required active-quote trial and unknown-cost semantics.');
  }

  const result: FixtureResult = {
    version: 1,
    generatedAt: new Date().toISOString(),
    fixturePrefix,
    settlementMonth,
    cutoffDate,
    apiBaseUrl: baseUrl,
    frontendBaseUrl,
    identifiers: {
      shops: [shopA, shopB].map((shop) => ({ id: shop.id, shopCode: shop.shopCode, shop: shop.shop, platform: shop.platform })),
      quotes: [quoteA, quoteB].map((quote) => ({ id: quote.id, shop: quote.shop, salesUnitCode: quote.salesUnitCode, salesUnitName: quote.salesUnitName, quoteStatus: quote.quoteStatus })),
      zeroInventory: { factoryId: zeroFactory.id, factoryName: zeroFactory.name, productId: product.productId, productCode: product.productCode, batchNo: zeroSnapshot.batchNo, quantity: zeroSnapshot.quantity ?? zeroSnapshot.pieceQuantity },
      missingSnapshotFactory: { factoryId: missingFactory.id, factoryName: missingFactory.name, snapshotRows: missingSnapshots.length }
    },
    inspectionUrls: {
      profit: `${frontendBaseUrl}/profit?month=${settlementMonth}`,
      factoryInventory: `${frontendBaseUrl}/products`,
      profitApi: `${baseUrl}/api/profit-dashboard/resource?month=${settlementMonth}`,
      zeroInventoryApi: `${baseUrl}/api/inventory/factory-snapshots?cutoffDate=${cutoffDate}&factoryId=${encodeURIComponent(String(zeroFactory.id))}`,
      missingInventoryApi: `${baseUrl}/api/inventory/factory-snapshots?cutoffDate=${cutoffDate}&factoryId=${encodeURIComponent(String(missingFactory.id))}`
    },
    verification: {
      profit: { source: context.source, calculation: context.calculation, completeness: context.completeness, missingInputs, missingCostQuotes: coverage.missingCostQuotes, productGrossProfit: record(profit.summary).productGrossProfit },
      inventory: { zeroQuantity: zeroSnapshot.quantity ?? zeroSnapshot.pieceQuantity, missingSnapshotRows: missingSnapshots.length }
    }
  };
  await writeResult(result);
  console.info('Local UI rollout fixture ready. Result identifiers and inspection URLs were written to /tmp/cogentia-ui-rollout-fixture-result.json.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seedFixture();
}
