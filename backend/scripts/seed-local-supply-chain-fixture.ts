import { randomBytes } from 'node:crypto';
import { chmod, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { bootstrapInitialAdmin } from '../src/db/bootstrapAdmin.js';
import { getSupplyChainConfig, saveSupplyChainConfig, syncSupplyChain, type SupplyChainSourceLoader } from '../src/workflows/supplyChain/service.js';
import type { FeishuRecord } from '../src/workflows/assessment/feishuClient.js';

const databaseName = 'cogentia-supply-chain-acceptance-local';
const outputPath = '/private/tmp/cogentia-supply-chain-0928/accounts.json';
const reportPath = '/private/tmp/cogentia-supply-chain-0928/report.json';
const fixturePrefix = '本地验收·供应链·';
const adminLoginAccount = 'local-supply-chain-admin';
const readOnlyLoginAccount = 'local-supply-chain-readonly';
const readOnlyRoleId = 'local_supply_chain_read_only';
const readOnlyPermissions = ['dashboard.view', 'inventory.view', 'salesUnit.view'];

type JsonRecord = Record<string, unknown>;
type Account = { id: 'admin' | 'read-only'; label: string; loginAccount: string; password: string };
type FixtureManifest = { backendUrl: string; databaseName: string; accounts: Account[] };
type FixtureReport = { databaseName: string; warehouseCount: number; goods: string[]; note: string };

function localApiOrigin() {
  const raw = process.env.API_BASE_URL?.trim() ?? '';
  let origin: URL;
  try { origin = new URL(raw); } catch { throw new Error('Refusing to run: API_BASE_URL must be a loopback HTTP origin.'); }
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('Refusing to run: API_BASE_URL must be an HTTP 127.0.0.1 origin with an explicit port.');
  }
  return origin.origin;
}

function assertFixtureTarget() {
  if (process.env.CONFIRM_LOCAL_SUPPLY_CHAIN_FIXTURE !== 'YES') throw new Error('Refusing to run: set CONFIRM_LOCAL_SUPPLY_CHAIN_FIXTURE=YES.');
  if (process.env.NODE_ENV !== 'development') throw new Error('Refusing to run: NODE_ENV must be development.');
  if (process.env.COMPOSE_PROJECT_NAME !== 'cogentia-local') throw new Error('Refusing to run: COMPOSE_PROJECT_NAME must be cogentia-local.');
  if (process.env.PGDATABASE !== databaseName) throw new Error(`Refusing to run: PGDATABASE must be ${databaseName}.`);
  if (process.env.PGHOST !== '127.0.0.1' || process.env.PGPORT !== '15583') throw new Error('Refusing to run: PostgreSQL must be 127.0.0.1:15583.');
  if (process.env.DATABASE_URL) throw new Error('Refusing to run: DATABASE_URL is not accepted for this local fixture.');
  localApiOrigin();
}

function object(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('API returned an invalid JSON object.');
  return value as JsonRecord;
}

function dataObject(value: unknown) {
  const envelope = object(value);
  return object(envelope.data ?? envelope);
}

function dataRows(value: unknown) {
  const envelope = object(value);
  if (!Array.isArray(envelope.data)) throw new Error('API returned an invalid JSON list.');
  return envelope.data.map(object);
}

async function request(baseUrl: string, path: string, options: { method?: string; token?: string; body?: unknown } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: { ...(options.token ? { authorization: `Bearer ${options.token}` } : {}), ...(options.body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    redirect: 'error', signal: AbortSignal.timeout(15_000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = object(payload);
    const detail = error.error && typeof error.error === 'object' ? object(error.error) : error;
    throw new Error(`API ${options.method ?? 'GET'} ${path} failed (${response.status}): ${String(detail.code ?? detail.message ?? 'unknown error')}`);
  }
  return payload;
}

function password() { return `local-supply-chain-${randomBytes(24).toString('base64url')}`; }

async function readManifest(): Promise<FixtureManifest | undefined> {
  try {
    const parsed = JSON.parse(await readFile(outputPath, 'utf8')) as FixtureManifest;
    if (parsed.databaseName !== databaseName || !Array.isArray(parsed.accounts) || parsed.accounts.length < 1 || parsed.accounts.length > 2) throw new Error('incompatible manifest');
    // v1 used an uppercase account id that the Vite preview manifest rejects.
    // Preserve its stored credential through this local-only compatibility read.
    return { ...parsed, accounts: parsed.accounts.map(item => (item as { id: string }).id === 'readOnly' ? { ...item, id: 'read-only' } : item) as Account[] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`Refusing to overwrite the fixture credential file: ${(error as Error).message}`);
  }
}

async function writeManifest(value: FixtureManifest) {
  const temporaryPath = `${outputPath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(temporaryPath, 0o600);
  await rename(temporaryPath, outputPath);
  if (((await stat(outputPath)).mode & 0o777) !== 0o600) throw new Error('Fixture credential file must have mode 0600.');
}

async function writeReport(value: FixtureReport) {
  await writeFile(reportPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o644 });
}

async function login(baseUrl: string, credentials: Pick<Account, 'loginAccount' | 'password'>) {
  const session = dataObject(await request(baseUrl, '/api/auth/login', { method: 'POST', body: credentials }));
  if (typeof session.token !== 'string' || !session.token) throw new Error(`Login did not return a token for ${credentials.loginAccount}.`);
  return { token: session.token, user: object(session.user) };
}

async function ensurePasswordReady(baseUrl: string, credentials: Pick<Account, 'loginAccount' | 'password'>) {
  const session = await login(baseUrl, credentials);
  if (session.user.passwordResetRequired !== true) return session;
  const changed = dataObject(await request(baseUrl, '/api/auth/password', {
    method: 'POST', token: session.token, body: { currentPassword: credentials.password, newPassword: credentials.password }
  }));
  if (typeof changed.token !== 'string' || !changed.token) throw new Error(`Password initialization failed for ${credentials.loginAccount}.`);
  return { token: changed.token, user: object(changed.user) };
}

function samePermissions(actual: unknown, expected: string[]) {
  return Array.isArray(actual) && actual.length === expected.length && actual.every(item => typeof item === 'string' && expected.includes(item)) && expected.every(item => actual.includes(item));
}

async function ensureReadOnlyRole(baseUrl: string, token: string) {
  const roles = dataRows(await request(baseUrl, '/api/roles', { token }));
  const existing = roles.find(role => role.id === readOnlyRoleId);
  if (existing) {
    if (existing.label !== `${fixturePrefix}库存只读` || existing.status !== '启用' || !samePermissions(existing.permissions, readOnlyPermissions)) {
      throw new Error(`Fixture role ${readOnlyRoleId} already exists with a different definition.`);
    }
    return;
  }
  const created = dataObject(await request(baseUrl, '/api/roles', {
    method: 'POST', token, body: { id: readOnlyRoleId, label: `${fixturePrefix}库存只读`, code: 'SCLRO', permissions: readOnlyPermissions, status: '启用' }
  }));
  if (created.id !== readOnlyRoleId) throw new Error('Creating the supply-chain read-only role returned an unexpected id.');
}

async function ensureUser(baseUrl: string, token: string, existingAccount: Account | undefined, input: Omit<Account, 'password'>, persist: (account: Account) => Promise<void>) {
  const users = dataRows(await request(baseUrl, '/api/users', { token }));
  const existing = users.find(user => user.loginAccount === input.loginAccount);
  if (existing) {
    if (!existingAccount || existing.name !== input.label || existing.roleId !== (input.id === 'admin' ? 'system_admin' : readOnlyRoleId)) {
      throw new Error(`Fixture account ${input.loginAccount} exists with a different identity or without its saved credentials.`);
    }
    await ensurePasswordReady(baseUrl, existingAccount);
    return existingAccount;
  }
  const account = { ...input, password: password() };
  await persist(account);
  const created = dataObject(await request(baseUrl, '/api/users', {
    method: 'POST', token, body: {
      loginAccount: account.loginAccount, name: account.label, roleId: account.id === 'admin' ? 'system_admin' : readOnlyRoleId,
      initialPassword: account.password, status: '启用'
    }
  }));
  if (typeof created.id !== 'string' || !created.id) throw new Error(`Creating fixture account ${account.loginAccount} returned no id.`);
  await ensurePasswordReady(baseUrl, account);
  return account;
}

async function ensureProduct(baseUrl: string, token: string, input: { productId: string; productCode: string; productName: string }) {
  const products = dataRows(await request(baseUrl, '/api/products', { token }));
  const existing = products.find(product => product.productCode === input.productCode);
  if (existing) {
    if (existing.productId !== input.productId || existing.productName !== input.productName || existing.status !== '启用') throw new Error(`Fixture product ${input.productCode} already exists with a different definition.`);
    return input.productId;
  }
  const created = dataObject(await request(baseUrl, '/api/products', { method: 'POST', token, body: { ...input, unit: '件', status: '启用' } }));
  if (created.productId !== input.productId) throw new Error(`Creating product ${input.productCode} returned an unexpected id.`);
  return input.productId;
}

async function ensureGood(baseUrl: string, token: string, input: { goodsCode: string; goodsName: string; components: Array<{ productId: string; quantity: number }> }) {
  const goods = dataRows(await request(baseUrl, '/api/goods', { token }));
  const existing = goods.find(item => item.goodsCode === input.goodsCode);
  if (existing) {
    if (existing.goodsName !== input.goodsName || existing.goodsStatus !== '启用') throw new Error(`Fixture good ${input.goodsCode} already exists with a different definition.`);
    return;
  }
  const created = dataObject(await request(baseUrl, '/api/goods', {
    method: 'POST', token, body: { goodsCode: input.goodsCode, goodsName: input.goodsName, goodsStatus: '启用', goodsComponents: input.components }
  }));
  if (created.goodsCode !== input.goodsCode) throw new Error(`Creating good ${input.goodsCode} returned an unexpected code.`);
}

function todayShanghai() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function addDays(date: string, amount: number) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + amount * 86_400_000).toISOString().slice(0, 10);
}

function record(record_id: string, fields: Record<string, unknown>): FeishuRecord { return { record_id, fields }; }

export function createSyntheticSupplyChainLoader(asOf = todayShanghai()): SupplyChainSourceLoader {
  const warehouseRecords = [
    record('recScWarehouseEast', { 仓库编号: 'SCLOCAL-EAST', 仓库名称: `${fixturePrefix}东仓`, 填报频率: '每日', 状态: '启用' }),
    record('recScWarehouseWest', { 仓库编号: 'SCLOCAL-WEST', 仓库名称: `${fixturePrefix}西仓`, 填报频率: '每日', 状态: '启用' })
  ];
  const batchRecords = [
    record('recScBatchOneThird', { 批次编号: 'SC-ONE-THIRD', 仓库: [{ record_id: 'recScWarehouseEast' }], 货品编号: 'SCLOCAL-SINGLE', 生产日期: addDays(asOf, -40), 到期日期: addDays(asOf, 60), 单位货值: 18.5, 币种: 'CNY', 状态: '可用' }),
    record('recScBatchOneHalf', { 批次编号: 'SC-ONE-HALF', 仓库: [{ record_id: 'recScWarehouseEast' }], 货品编号: 'SCLOCAL-SINGLE', 生产日期: addDays(asOf, -55), 到期日期: addDays(asOf, 45), 单位货值: 18.5, 币种: 'CNY', 状态: '可用' }),
    record('recScBatchTwoThirds', { 批次编号: 'SC-TWO-THIRDS', 仓库: [{ record_id: 'recScWarehouseEast' }], 货品编号: 'SCLOCAL-SINGLE', 生产日期: addDays(asOf, -75), 到期日期: addDays(asOf, 25), 单位货值: 18.5, 币种: 'CNY', 状态: '可用' }),
    record('recScBatchCombo', { 批次编号: 'SC-COMBO', 仓库: [{ record_id: 'recScWarehouseWest' }], 货品编号: 'SCLOCAL-COMBO', 生产日期: addDays(asOf, -20), 到期日期: addDays(asOf, 100), 单位货值: 46, 币种: 'CNY', 状态: '可用' })
  ];
  const periodRecords: FeishuRecord[] = [];
  for (const batch of batchRecords) {
    for (let offset = 13; offset >= 0; offset -= 1) {
      const salesOutbound = batch.record_id === 'recScBatchCombo' ? 2 : 4;
      const opening = 160 - (13 - offset) * salesOutbound;
      periodRecords.push(record(`recScPeriod${batch.record_id.slice('recScBatch'.length)}${offset}`, {
        所属批次: [{ record_id: batch.record_id }], 开始日期: addDays(asOf, -offset), 结束日期: addDays(asOf, -offset),
        期初: opening, 入库: 0, 销售出库: salesOutbound, 其他出库: 0, 调整: 0, 盘点结存: opening - salesOutbound, 已确认: true
      }));
    }
  }
  // A later unconfirmed day deliberately leaves quantities blank. It should be
  // visible as a source follow-up without entering confirmed-demand forecasting.
  periodRecords.push(record('recScPeriodComboUnconfirmedMissing', {
    所属批次: [{ record_id: 'recScBatchCombo' }], 开始日期: addDays(asOf, 1), 结束日期: addDays(asOf, 1),
    期初: null, 入库: null, 销售出库: null, 其他出库: null, 调整: null, 盘点结存: null, 已确认: false
  }));
  const policyRecords = [
    record('recScPolicyBase', { 产品编码: 'SCLOCAL-BASE', 生产提前天数: 3, 运输提前天数: 2, 安全天数: 4, 目标覆盖天数: 21, 最小生产量: 40, 生产倍数: 10, 预警阈值: '0.333333,0.5,0.666667' }),
    record('recScPolicyBonus', { 产品编码: 'SCLOCAL-BONUS', 生产提前天数: 4, 运输提前天数: 3, 安全天数: 5, 目标覆盖天数: 28, 最小生产量: 20, 生产倍数: 5, 预警阈值: '0.333333,0.5,0.666667' })
  ];
  const arrivalRecords = [
    record('recScArrivalBase', { 产品编码: 'SCLOCAL-BASE', 仓库: [{ record_id: 'recScWarehouseEast' }], 数量: 24, 到货日期: addDays(asOf, 3), 状态: '已确认' }),
    record('recScArrivalBonus', { 产品编码: 'SCLOCAL-BONUS', 仓库: [{ record_id: 'recScWarehouseWest' }], 数量: 12, 到货日期: addDays(asOf, 4), 状态: '已确认' })
  ];
  return async () => ({
    baseToken: 'LocalSupplyChainFixtureBase',
    records: { warehouseRecords, batchRecords, periodRecords, policyRecords, arrivalRecords },
    tableRevisions: { tblScWarehouses: 1, tblScBatches: 1, tblScPeriods: 1, tblScPolicies: 1, tblScArrivals: 1 },
    fields: {}
  });
}

async function seedFixture() {
  assertFixtureTarget();
  const baseUrl = localApiOrigin();
  const previous = await readManifest();
  const app = await createApp();
  const db = app.locals.stagingDatabase;
  if (!db) throw new Error('Local database is unavailable.');
  const supplyChainConfig = {
    sourceUrl: 'https://example.feishu.cn/wiki/LocalSupplyChainFixture',
    tableIds: { warehouses: 'tblScWarehouses', batches: 'tblScBatches', periods: 'tblScPeriods', policies: 'tblScPolicies', arrivals: 'tblScArrivals' },
    syncIntervalMinutes: 10080
  };
  let syntheticSyncEnabled = false;
  try {
    const userCountResult = await db.query('SELECT COUNT(*)::text AS count FROM users') as { rows: Array<{ count: string }> };
    const userCount = Number(userCountResult.rows[0]?.count ?? 0);
    let admin = previous?.accounts.find(item => item.id === 'admin');
    if (userCount === 0) {
      admin = { id: 'admin', label: `${fixturePrefix}管理员`, loginAccount: adminLoginAccount, password: password() };
      await writeManifest({ backendUrl: baseUrl, databaseName, accounts: [admin] });
      await bootstrapInitialAdmin(db, { id: 'U-LOCAL-SUPPLY-CHAIN-ADMIN', loginAccount: adminLoginAccount, name: `${fixturePrefix}管理员`, initialPassword: admin.password, roleId: 'system_admin' });
    } else if (!admin) {
      throw new Error(`The local database already has users. Reuse its original ${outputPath} file.`);
    }
    const adminSession = await ensurePasswordReady(baseUrl, admin);
    await ensureReadOnlyRole(baseUrl, adminSession.token);
    const readOnly = await ensureUser(baseUrl, adminSession.token, previous?.accounts.find(item => item.id === 'read-only'), {
      id: 'read-only', label: `${fixturePrefix}库存只读`, loginAccount: readOnlyLoginAccount
    }, async account => writeManifest({ backendUrl: baseUrl, databaseName, accounts: [admin!, account] }));
    await writeManifest({ backendUrl: baseUrl, databaseName, accounts: [admin, readOnly] });

    const baseProductId = await ensureProduct(baseUrl, adminSession.token, { productId: 'P-LOCAL-SC-BASE', productCode: 'SCLOCAL-BASE', productName: `${fixturePrefix}基础产品` });
    const bonusProductId = await ensureProduct(baseUrl, adminSession.token, { productId: 'P-LOCAL-SC-BONUS', productCode: 'SCLOCAL-BONUS', productName: `${fixturePrefix}组合配件` });
    await ensureGood(baseUrl, adminSession.token, { goodsCode: 'SCLOCAL-SINGLE', goodsName: `${fixturePrefix}单品`, components: [{ productId: baseProductId, quantity: 1 }] });
    await ensureGood(baseUrl, adminSession.token, { goodsCode: 'SCLOCAL-COMBO', goodsName: `${fixturePrefix}组合装`, components: [{ productId: baseProductId, quantity: 1 }, { productId: bonusProductId, quantity: 1 }] });

    const integration = dataObject(await request(baseUrl, '/api/integration/feishu', { token: adminSession.token }));
    await request(baseUrl, '/api/integration/feishu', {
      method: 'PUT', token: adminSession.token, body: {
        expectedRevision: Number(integration.revision ?? 0), enabled: false, appId: 'cli_supplychainfixture', appSecret: 'SYNTHETIC_LOCAL_FIXTURE_ONLY',
        sourceUrl: 'https://example.feishu.cn/wiki/LocalSupplyChainFixture', peopleTableId: 'tblPeople', periodTableId: 'tblPeriod', summaryTableId: 'tblSummary', bindings: []
      }
    });

    const current = await getSupplyChainConfig(db);
    await saveSupplyChainConfig(db, { ...supplyChainConfig, enabled: true, expectedRevision: current.revision }, String(adminSession.user.id ?? 'local-supply-chain-fixture'));
    syntheticSyncEnabled = true;
    await syncSupplyChain(db, loadConfig().integrationCredentialsKey, String(adminSession.user.id ?? 'local-supply-chain-fixture'), createSyntheticSupplyChainLoader());
    const afterSync = await getSupplyChainConfig(db);
    await saveSupplyChainConfig(db, { ...supplyChainConfig, enabled: false, expectedRevision: afterSync.revision }, String(adminSession.user.id ?? 'local-supply-chain-fixture'));
    syntheticSyncEnabled = false;

    const manifest: FixtureManifest = {
      backendUrl: baseUrl, databaseName, accounts: [admin, readOnly]
    };
    await writeManifest(manifest);
    await writeReport({ databaseName, warehouseCount: 2, goods: ['SCLOCAL-SINGLE', 'SCLOCAL-COMBO'], note: '合成 Feishu loader 已同步；供应链配置已关闭，不会请求真实飞书。' });
    console.log(`Local supply-chain fixture ready at ${baseUrl}: 2 warehouses, single and bundle goods, 14 confirmed daily records per batch, shelf-life alerts, an unconfirmed missing-data record, values, production policies, and expected arrivals. Credentials were written only to ${outputPath}.`);
  } finally {
    if (syntheticSyncEnabled) {
      try {
        const current = await getSupplyChainConfig(db);
        if (current.enabled && current.sourceUrl === supplyChainConfig.sourceUrl) {
          await saveSupplyChainConfig(db, { ...supplyChainConfig, enabled: false, expectedRevision: current.revision }, 'local-supply-chain-fixture-cleanup');
        }
      } catch (error) {
        console.error(`Local supply-chain fixture could not disable its synthetic sync configuration: ${(error as Error).message}`);
      }
    }
    await db.close();
  }
}

if (process.argv[1]?.endsWith('seed-local-supply-chain-fixture.ts') || process.argv[1]?.endsWith('seed-local-supply-chain-fixture.js')) {
  await seedFixture();
}
