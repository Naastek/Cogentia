import { createDecipheriv, createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { queryOne, queryRows, type PostgresExecutor, type StagingDatabase } from '../../db/connection.js';
import { createFeishuClient, FeishuClientError, parseFeishuSource, type FeishuClient, type FeishuField, type FeishuRecord } from '../assessment/feishuClient.js';
import type { EncryptedCredentialEnvelope } from '../integrations/credentialVault.js';
import { evaluateSupplyChain } from './engine.js';
import { mapSupplyChainSource, SUPPLY_CHAIN_FIELD_LABELS, type SupplyChainFieldKey } from './sourceMapping.js';
import type { SupplyChainEvaluation, SupplyChainGood, SupplyChainInput, SupplyChainIssue, SupplyChainPeriod, SupplyChainProduct } from './model.js';

const resourceId = z.string().regex(/^[A-Za-z0-9_-]{3,128}$/);
const tableIdsSchema = z.object({
  warehouses: resourceId, batches: resourceId, periods: resourceId,
  policies: resourceId, arrivals: resourceId
}).strict();
const configSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  enabled: z.boolean(),
  sourceUrl: z.string().url().max(500).refine(value => {
    try { parseFeishuSource(value); return true; } catch { return false; }
  }),
  tableIds: tableIdsSchema,
  syncIntervalMinutes: z.number().int().min(15).max(10080)
}).strict();
export type SupplyChainConfig = Omit<z.infer<typeof configSchema>, 'expectedRevision'>;
export class SupplyChainError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly issues: SupplyChainIssue[] = []) { super(message); }
}
type ConfigRow = {
  config_json: string; revision: number; last_status: string; last_message: string | null;
  last_issues_json: string | null;
  last_attempt_at: string | null; last_synced_at: string | null; lease_until: string | null;
  sync_token: string | null; current_version_id: string | null; source_identity: string | null;
};
type CredentialRow = { config_json: string; secret: string; revision: number };
type VersionRow = { id: string; source_identity: string; content_hash: string; source_json: string; result_json: string; source_record_ids: string; synced_at: string };
type SourceRecords = {
  warehouseRecords: FeishuRecord[]; batchRecords: FeishuRecord[]; periodRecords: FeishuRecord[];
  policyRecords: FeishuRecord[]; arrivalRecords: FeishuRecord[];
};
type SourcePayload = { baseToken: string; records: SourceRecords; tableRevisions: Record<string, number | null>; fields: Record<string, unknown> };
export type SupplyChainSourceLoader = (config: SupplyChainConfig, client: FeishuClient) => Promise<SourcePayload>;

function decode<T>(value: unknown): T { return (typeof value === 'string' ? JSON.parse(value) : value) as T; }
function sha(value: string) { return createHash('sha256').update(value).digest('hex'); }
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
function safeDate(value: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
function currentDateShanghai() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function credentialSecret(row: CredentialRow, key: Uint8Array): { appId: string; appSecret: string } {
  try {
    if (key.byteLength !== 32) throw new Error('invalid key');
    const envelope = decode<EncryptedCredentialEnvelope>(row.secret);
    if (envelope.version !== 'v1' || envelope.algorithm !== 'aes-256-gcm') throw new Error('invalid envelope');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
    decipher.setAAD(Buffer.from('cogentia:feishu-assessment:v1'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
    const secret = decode<{ appSecret: string }>(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]).toString());
    const appId = decode<{ appId?: string }>(row.config_json).appId ?? '';
    if (!appId || !secret.appSecret) throw new Error('missing credential');
    return { appId, appSecret: secret.appSecret };
  } catch { throw new SupplyChainError(503, 'CREDENTIAL_UNAVAILABLE', '飞书应用凭据不可用，请检查绩效中心的飞书应用配置。'); }
}
async function configuration(db: PostgresExecutor) {
  return queryOne<ConfigRow>(db, "SELECT * FROM supply_chain_integrations WHERE id='feishu'");
}
export async function getSupplyChainConfig(db: StagingDatabase, writesEnabled = true) {
  const [row, credential] = await Promise.all([
    configuration(db), queryOne<{ id: string }>(db, "SELECT id FROM assessment_integrations WHERE id='feishu'")
  ]);
  const config = row ? decode<SupplyChainConfig>(row.config_json) : null;
  const interrupted = row?.last_status === 'running' && (!row.lease_until || Date.parse(row.lease_until) < Date.now());
  return {
    configured: Boolean(config), enabled: config?.enabled ?? false, sourceUrl: config?.sourceUrl ?? '',
    tableIds: config?.tableIds ?? { warehouses: '', batches: '', periods: '', policies: '', arrivals: '' },
    revision: row?.revision ?? 0, syncIntervalMinutes: config?.syncIntervalMinutes ?? 1440,
    lastSyncedAt: row?.last_synced_at ?? null, lastSyncStatus: interrupted ? 'failed' : row?.last_status ?? 'idle',
    lastSyncMessage: interrupted ? '上次同步中断，可重新同步。' : row?.last_message ?? null,
    lastIssues: row?.last_issues_json ? decode<SupplyChainIssue[]>(row.last_issues_json) : [],
    credentialsConfigured: Boolean(credential), writesEnabled
  };
}
export async function saveSupplyChainConfig(db: StagingDatabase, input: unknown, actorId = 'system') {
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) throw new SupplyChainError(400, 'INVALID_CONFIG', '请填写有效的飞书来源、数据表和同步间隔。');
  const { expectedRevision, ...config } = parsed.data;
  if (new Set(Object.values(config.tableIds)).size !== 5) throw new SupplyChainError(400, 'DUPLICATE_TABLE', '每类供应链数据必须对应不同的数据表。');
  await db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('supply-chain-config',0))");
    const row = await queryOne<ConfigRow>(tx, "SELECT * FROM supply_chain_integrations WHERE id='feishu' FOR UPDATE");
    if ((row?.revision ?? 0) !== expectedRevision) throw new SupplyChainError(409, 'CONFIG_CHANGED', '配置已被修改，请刷新后重试。');
    const previous = row ? decode<SupplyChainConfig>(row.config_json) : null;
    const preserveSyncState = Boolean(previous && row?.last_status !== 'running'
      && previous.sourceUrl === config.sourceUrl && stable(previous.tableIds) === stable(config.tableIds));
    await tx.query(`INSERT INTO supply_chain_integrations (id,config_json,revision,last_status)
      VALUES ('feishu',$1::jsonb,1,'idle') ON CONFLICT (id) DO UPDATE SET
      config_json=$1::jsonb,revision=supply_chain_integrations.revision+1,
      last_status=CASE WHEN $2 THEN supply_chain_integrations.last_status ELSE 'idle' END,
      last_message=CASE WHEN $2 THEN supply_chain_integrations.last_message ELSE NULL END,
      last_issues_json=CASE WHEN $2 THEN supply_chain_integrations.last_issues_json ELSE NULL END,
      last_attempt_at=CASE WHEN $2 THEN supply_chain_integrations.last_attempt_at ELSE NULL END,
      lease_until=NULL,sync_token=NULL,updated_at=CURRENT_TIMESTAMP`, [JSON.stringify(config), preserveSyncState]);
    await tx.query('INSERT INTO supply_chain_events (id,actor_id,action) VALUES ($1,$2,$3)', [randomUUID(), actorId, 'configuration.saved']);
  });
  return getSupplyChainConfig(db);
}

function canonicalRecords(records: FeishuRecord[]) {
  return [...records].sort((a, b) => a.record_id.localeCompare(b.record_id));
}
const requiredFields: Record<keyof SupplyChainConfig['tableIds'], Array<[SupplyChainFieldKey, number]>> = {
  warehouses: [['warehouseCode', 1], ['warehouseName', 1], ['frequency', 3], ['warehouseStatus', 3]],
  batches: [['batchNo', 1], ['batchWarehouse', 21], ['batchGoodsCode', 1], ['productionDate', 5], ['expiryDate', 5], ['unitValue', 2], ['batchStatus', 3]],
  periods: [['periodBatch', 21], ['periodStart', 5], ['periodEnd', 5], ['opening', 2], ['inbound', 2], ['salesOutbound', 2], ['otherOutbound', 2], ['adjustment', 2], ['closing', 2], ['confirmed', 7]],
  policies: [['policyProductCode', 1], ['leadDays', 2], ['transportDays', 2], ['safetyDays', 2], ['targetDays', 2], ['minProduction', 2], ['multiple', 2]],
  arrivals: [['arrivalProductCode', 1], ['arrivalWarehouse', 21], ['arrivalQuantity', 2], ['arrivalDate', 5], ['arrivalStatus', 3]]
};
function validateFields(config: SupplyChainConfig, data: Record<string, { fields: FeishuField[] }>) {
  for (const [table, specs] of Object.entries(requiredFields) as Array<[keyof SupplyChainConfig['tableIds'], Array<[SupplyChainFieldKey, number]>]>) {
    const actual = data[config.tableIds[table]]?.fields ?? [];
    for (const [key, type] of specs) {
      const field = actual.find(item => item.field_name === SUPPLY_CHAIN_FIELD_LABELS[key]);
      if (!field || field.type !== type) throw new SupplyChainError(422, 'SOURCE_SCHEMA_INVALID', `飞书${table}数据表缺少正确的“${SUPPLY_CHAIN_FIELD_LABELS[key]}”字段。`);
      if (type === 21) {
        const property = field.property && typeof field.property === 'object' ? field.property as Record<string, unknown> : {};
        const expected = table === 'periods' ? config.tableIds.batches : config.tableIds.warehouses;
        if (property.table_id !== expected && property.tableId !== expected)
          throw new SupplyChainError(422, 'SOURCE_LINK_INVALID', `飞书“${SUPPLY_CHAIN_FIELD_LABELS[key]}”关联了错误的数据表。`);
      }
    }
  }
}
async function defaultSourceLoader(config: SupplyChainConfig, client: FeishuClient): Promise<SourcePayload> {
  const source = parseFeishuSource(config.sourceUrl);
  const resolved = source.kind === 'wiki' ? await client.resolveWikiToken(source.token) : null;
  if (resolved && !['bitable', 'base'].includes(resolved.objType))
    throw new SupplyChainError(422, 'SOURCE_NOT_BITABLE', '飞书知识库节点必须指向多维表格。');
  const baseToken = resolved?.objToken ?? source.token;
  const ids = Object.values(config.tableIds);
  const before = await client.listTables(baseToken);
  for (const id of ids) if (!before.some(table => table.table_id === id)) throw new SupplyChainError(422, 'TABLE_MISSING', '配置的数据表在飞书来源中不存在。');
  const read = async () => {
    const items = await Promise.all(ids.map(async id => ({ id, fields: await client.listFields(baseToken, id), records: canonicalRecords(await client.listRecords(baseToken, id)) })));
    return Object.fromEntries(items.map(item => [item.id, { fields: item.fields, records: item.records }])) as Record<string, { fields: FeishuField[]; records: FeishuRecord[] }>;
  };
  const first = await read();
  validateFields(config, first);
  const after = await client.listTables(baseToken);
  if (ids.some(id => before.find(table => table.table_id === id)?.revision !== after.find(table => table.table_id === id)?.revision))
    throw new SupplyChainError(409, 'SOURCE_CHANGED', '飞书数据在拉取期间发生变化，请重新同步。');
  // Table revisions are not returned by every tenant; a second complete read also
  // detects mid-pagination edits and deletions when revisions are absent.
  const second = await read();
  if (stable(first) !== stable(second)) throw new SupplyChainError(409, 'SOURCE_CHANGED', '飞书数据在拉取期间发生变化，请重新同步。');
  const get = (key: keyof SupplyChainConfig['tableIds']) => first[config.tableIds[key]]!.records;
  return {
    baseToken,
    records: { warehouseRecords: get('warehouses'), batchRecords: get('batches'), periodRecords: get('periods'), policyRecords: get('policies'), arrivalRecords: get('arrivals') },
    tableRevisions: Object.fromEntries(ids.map(id => [id, before.find(table => table.table_id === id)?.revision ?? null])),
    fields: Object.fromEntries(ids.map(id => [id, first[id]!.fields]))
  };
}

async function masterData(tx: PostgresExecutor) {
  const units = await queryRows<{ id: string; product_id: string; sales_unit_code: string; status: string; data_json: string }>(tx, "SELECT id,product_id,sales_unit_code,status,data_json FROM sales_units WHERE status NOT IN ('archived','已归档') ORDER BY id");
  const components = await queryRows<{ sales_unit_id: string; product_id: string; quantity: number }>(tx, 'SELECT sales_unit_id,product_id,quantity FROM sales_unit_components ORDER BY sales_unit_id,product_id');
  const products = await queryRows<{ product_id: string; product_code: string; product_name: string; status: string; data_json: string }>(tx, "SELECT product_id,product_code,product_name,status,data_json FROM products WHERE status NOT IN ('archived','已归档') ORDER BY product_id");
  const byProduct = new Map(products.map(product => [product.product_id, product]));
  const goods: SupplyChainGood[] = units.map(unit => {
    const data = decode<Record<string, unknown>>(unit.data_json);
    const parts = components.filter(part => part.sales_unit_id === unit.id);
    const effectiveParts = parts.length ? parts : [{ product_id: unit.product_id, quantity: 1, sales_unit_id: unit.id }];
    return {
      id: unit.id, code: unit.sales_unit_code, name: String(data.name ?? data.goodsName ?? unit.sales_unit_code),
      unit: String(data.unit ?? decode<Record<string, unknown>>(byProduct.get(unit.product_id)?.data_json ?? '{}').unit ?? ''),
      components: effectiveParts.map(part => ({ productId: part.product_id, quantity: part.quantity }))
    };
  });
  const productRecords = products.map(product => ({ id: product.product_id, code: product.product_code, name: product.product_name, unit: String(decode<Record<string, unknown>>(product.data_json).unit ?? '') }));
  return { goods, products: productRecords };
}

async function alignWarehouses(tx: PostgresExecutor, input: SupplyChainInput): Promise<SupplyChainInput> {
  const stored = await queryRows<{ id: string; name: string; status: string; data_json: string }>(tx, 'SELECT id,name,status,data_json FROM warehouses FOR UPDATE');
  const byCode = new Map<string, string>();
  for (const row of stored) {
    const data = decode<Record<string, unknown>>(row.data_json);
    const code = String(data.code ?? row.id).trim().toUpperCase();
    if (byCode.has(code) && byCode.get(code) !== row.id) throw new SupplyChainError(409, 'WAREHOUSE_CODE_AMBIGUOUS', '现有仓库编号重复，请先核对仓库主数据。');
    byCode.set(code, row.id);
  }
  const ids = new Map<string, string>();
  const seenCodes = new Set<string>();
  for (const warehouse of input.warehouses) {
    const code = warehouse.id.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(code)) throw new SupplyChainError(422, 'WAREHOUSE_CODE_INVALID', '飞书仓库编号无效，请先核对来源。');
    if (seenCodes.has(code)) throw new SupplyChainError(422, 'WAREHOUSE_CODE_DUPLICATE', '飞书仓库编号重复，请先核对来源。');
    seenCodes.add(code);
    const existing = byCode.get(code);
    const id = existing ?? `SC-FS-${sha(code).slice(0, 16).toUpperCase()}`;
    if (existing && ['archived', '已归档'].includes(stored.find(row => row.id === existing)?.status ?? ''))
      throw new SupplyChainError(409, 'WAREHOUSE_ARCHIVED', '飞书仓库编号对应已归档仓库，请先核对主数据。');
    if (!existing) {
      const collision = stored.find(row => row.id === id);
      if (collision) throw new SupplyChainError(409, 'WAREHOUSE_ID_CONFLICT', '仓库编号与现有主数据冲突，请先核对。');
      await tx.query(`INSERT INTO warehouses (id,name,status,data_json) VALUES ($1,$2,$3,$4::jsonb)`,
        [id, warehouse.name, warehouse.status === '停用' ? '停用' : '启用', JSON.stringify({ id, code, name: warehouse.name, status: warehouse.status, source: 'feishu-supply-chain' })]);
      byCode.set(code, id);
    }
    ids.set(warehouse.id, id);
  }
  const translate = (id: string) => ids.get(id) ?? id;
  return {
    ...input,
    warehouses: input.warehouses.map(warehouse => ({ ...warehouse, id: translate(warehouse.id) })),
    batches: input.batches.map(batch => ({ ...batch, warehouseId: translate(batch.warehouseId) })),
    arrivals: input.arrivals.map(arrival => ({ ...arrival, warehouseId: translate(arrival.warehouseId) }))
  };
}

function sourceIdentity(baseToken: string, config: SupplyChainConfig) {
  return sha(stable({ baseToken, tableIds: config.tableIds }));
}
function periodIdentity(period: SupplyChainPeriod) {
  const value = period as unknown as Record<string, unknown>;
  return String(value.sourceRecordId ?? value.id ?? stable({ warehouseId: value.warehouseId, batchId: value.batchId, periodStart: value.periodStart, periodEnd: value.periodEnd }));
}
function periodMonths(period: SupplyChainPeriod): string[] | null {
  if (!safeDate(period.startDate) || !safeDate(period.endDate) || period.startDate > period.endDate) return null;
  const months: string[] = [];
  let cursor = period.startDate.slice(0, 7);
  const end = period.endDate.slice(0, 7);
  while (cursor <= end && months.length < 120) {
    months.push(cursor);
    const date = new Date(`${cursor}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + 1);
    cursor = date.toISOString().slice(0, 7);
  }
  return cursor > end ? months : null;
}
function isConfirmed(period: SupplyChainPeriod) {
  return period.confirmed;
}
function withSourceIssues(evaluation: SupplyChainEvaluation, sourceIssues: SupplyChainIssue[]): SupplyChainEvaluation {
  if (!sourceIssues.length) return evaluation;
  return {
    ...evaluation, reliable: false, issues: [...sourceIssues, ...evaluation.issues],
    forecasts: evaluation.forecasts.map(forecast => ({ ...forecast, status: 'blocked', reliable: false, suggestedProduction: null, reasons: [...forecast.reasons, '飞书来源存在待核对记录'] }))
  };
}
function withSnapshotAvailability(evaluation: SupplyChainEvaluation, row: ConfigRow, config: SupplyChainConfig, sourceChanged: boolean) {
  const ageMs = row.last_synced_at ? Date.now() - Date.parse(row.last_synced_at) : Number.POSITIVE_INFINITY;
  const stale = !Number.isFinite(ageMs) || ageMs > config.syncIntervalMinutes * 60_000 + 60_000;
  const hasError = evaluation.issues.some(issue => issue.severity === 'error');
  const hasConfirmedPeriod = evaluation.summary.confirmedPeriodCount > 0;
  const current = row.last_status === 'success' && !stale && !sourceChanged && !hasError && hasConfirmedPeriod;
  const reason = sourceChanged ? '当前配置的飞书来源尚未成功同步。'
    : stale ? '库存数据已超过同步间隔，请重新同步。'
    : row.last_status === 'running' ? '飞书数据正在同步，完成后再查看生产建议。'
    : row.last_status !== 'success' ? '最近一次飞书同步未成功，请核对后重试。'
      : !hasConfirmedPeriod ? '台账尚无已确认期间，请先补齐并确认库存记录。'
      : '台账存在待核对数据，暂不能生成生产建议。';
  return {
    ...evaluation, reliable: current, dataStatus: current ? 'current' : sourceChanged ? 'source_changed' : stale ? 'stale' : row.last_status,
    summary: current ? evaluation.summary : { ...evaluation.summary, readyForecastCount: 0 },
    forecasts: current ? evaluation.forecasts.map(forecast => ({
      ...forecast, reliable: forecast.status === 'ready' || forecast.status === 'emergency_stockout'
    })) : evaluation.forecasts.map(forecast => ({
      ...forecast, status: 'blocked' as const, reliable: false, suggestedProduction: null, suggestedStartDate: null,
      reasons: [...forecast.reasons, reason]
    }))
  };
}
function relevantMasterInput(input: SupplyChainInput): SupplyChainInput {
  const codes = new Set(input.batches.map(batch => batch.goodsCode));
  const goods = input.goods.filter(good => codes.has(good.code));
  const productIds = new Set([
    ...goods.flatMap(good => good.components.map(component => component.productId)),
    ...input.policies.map(policy => policy.productId),
    ...input.arrivals.map(arrival => arrival.productId)
  ]);
  return { ...input, goods, products: (input.products ?? []).filter(product => productIds.has(product.id)) };
}
function sourceRecordUrl(sourceUrl: string | undefined, tableId: string, recordId: string) {
  if (!sourceUrl || !recordId) return null;
  try {
    parseFeishuSource(sourceUrl);
    const url = new URL(sourceUrl);
    url.searchParams.set('table', tableId);
    url.searchParams.set('record', recordId);
    return url.toString();
  } catch { return null; }
}
function historicalGoodFact(good: SupplyChainGood | undefined, products: Map<string, SupplyChainProduct>) {
  if (!good) return null;
  return {
    id: good.id,
    code: good.code,
    unit: good.unit,
    components: good.components.map(component => ({
      productId: component.productId,
      quantity: component.quantity,
      unit: products.get(component.productId)?.unit ?? null
    })).sort((left, right) => left.productId.localeCompare(right.productId) || left.quantity - right.quantity)
  };
}
async function validatePeriodHistory(tx: PostgresExecutor, previous: SupplyChainInput | null, next: SupplyChainInput, sameSource: boolean) {
  const oldPeriods = new Map((previous && sameSource ? previous.periods : []).map(period => [periodIdentity(period), period]));
  const newPeriods = new Map(next.periods.map(period => [periodIdentity(period), period]));
  for (const [id, period] of oldPeriods) {
    if (isConfirmed(period) && !newPeriods.has(id)) throw new SupplyChainError(422, 'CONFIRMED_PERIOD_REMOVED', '飞书来源缺少此前已确认的期间记录，已保留上次成功数据。');
  }
  const changedMonths = new Set<string>();
  let unknownMonthChange = false;
  for (const id of new Set([...oldPeriods.keys(), ...newPeriods.keys()])) {
    const old = oldPeriods.get(id); const nextPeriod = newPeriods.get(id);
    if (stable(old) === stable(nextPeriod)) continue;
    const months = [old, nextPeriod].filter((period): period is SupplyChainPeriod => Boolean(period)).map(periodMonths);
    if (months.some(month => !month)) unknownMonthChange = true;
    for (const group of months) for (const month of group ?? []) changedMonths.add(month);
  }
  if (previous && sameSource) {
    const oldGoods = new Map(previous.goods.map(good => [good.code, good]));
    const newGoods = new Map(next.goods.map(good => [good.code, good]));
    const oldProducts = new Map((previous.products ?? []).map(product => [product.id, product]));
    const newProducts = new Map((next.products ?? []).map(product => [product.id, product]));
    for (const batch of previous.batches) {
      if (stable(historicalGoodFact(oldGoods.get(batch.goodsCode), oldProducts)) !== stable(historicalGoodFact(newGoods.get(batch.goodsCode), newProducts)))
        throw new SupplyChainError(409, 'HISTORICAL_GOOD_CHANGED', '已入账货品的组成或单位发生变化，请先核对历史库存口径。');
    }
    const oldBatches = new Map(previous.batches.map(batch => [batch.id, batch]));
    const newBatches = new Map(next.batches.map(batch => [batch.id, batch]));
    for (const id of new Set([...oldBatches.keys(), ...newBatches.keys()])) {
      if (stable(oldBatches.get(id)) === stable(newBatches.get(id))) continue;
      for (const period of [...previous.periods, ...next.periods].filter(item => item.batchId === id)) {
        const months = periodMonths(period);
        if (!months) unknownMonthChange = true;
        for (const month of months ?? []) changedMonths.add(month);
      }
    }
  }
  for (const month of [...changedMonths].sort())
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`settlement-month:${month}`]);
  if (unknownMonthChange) await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('supply-chain-unknown-month',0))");
  const locked = await queryRows<{ settlement_month: string }>(tx, `SELECT settlement_month FROM month_close_batches WHERE locked=1
    UNION SELECT settlement_month FROM month_close_snapshots WHERE snapshot_type='month_close' AND locked=1`);
  if (unknownMonthChange && locked.length || locked.some(row => changedMonths.has(row.settlement_month)))
    throw new SupplyChainError(409, 'LOCKED_MONTH_CHANGED', '飞书来源改动了已锁定月份的记录，已保留上次成功数据。');
}

export async function syncSupplyChain(db: StagingDatabase, key: Uint8Array, actorId: string, loader: SupplyChainSourceLoader = defaultSourceLoader, dueOnly = false) {
  const token = randomUUID();
  const started = await db.transaction(async tx => {
    const row = await queryOne<ConfigRow>(tx, "SELECT * FROM supply_chain_integrations WHERE id='feishu' FOR UPDATE");
    if (!row || !decode<SupplyChainConfig>(row.config_json).enabled) throw new SupplyChainError(409, 'SUPPLY_CHAIN_DISABLED', '请先配置并启用供应链同步。');
    if (row.lease_until && Date.parse(row.lease_until) > Date.now()) throw new SupplyChainError(409, 'SYNC_RUNNING', '正在同步，请稍后查看结果。');
    const config = decode<SupplyChainConfig>(row.config_json);
    if (dueOnly && row.last_status === 'success' && row.last_synced_at && Date.now() - Date.parse(row.last_synced_at) < config.syncIntervalMinutes * 60_000) return null;
    if (dueOnly && row.last_status !== 'success' && row.last_attempt_at && Date.now() - Date.parse(row.last_attempt_at) < 15 * 60_000) return null;
    const credentials = await queryOne<CredentialRow>(tx, "SELECT config_json,secret,revision FROM assessment_integrations WHERE id='feishu'");
    if (!credentials) throw new SupplyChainError(503, 'CREDENTIAL_UNAVAILABLE', '请先配置飞书应用凭据。');
    await tx.query("UPDATE supply_chain_integrations SET last_status='running',last_message=NULL,sync_token=$1,lease_until=$2,last_attempt_at=$3 WHERE id='feishu'", [token, new Date(Date.now() + 15 * 60_000).toISOString(), new Date().toISOString()]);
    return { row, config, credentials };
  });
  if (!started) return null;
  try {
    const credential = credentialSecret(started.credentials, key);
    const client = createFeishuClient(credential);
    const pulled = await loader(started.config, client);
    const identity = sourceIdentity(pulled.baseToken, started.config);
    const result = await db.transaction(async tx => {
      const current = await queryOne<ConfigRow>(tx, "SELECT * FROM supply_chain_integrations WHERE id='feishu' FOR UPDATE");
      if (current?.revision !== started.row.revision || current.sync_token !== token) throw new SupplyChainError(409, 'CONFIG_CHANGED', '配置已变化，请重新同步。');
      const currentCredential = await queryOne<CredentialRow>(tx, "SELECT config_json,secret,revision FROM assessment_integrations WHERE id='feishu'");
      if (currentCredential?.revision !== started.credentials.revision || currentCredential.secret !== started.credentials.secret)
        throw new SupplyChainError(409, 'CREDENTIAL_CHANGED', '飞书应用凭据已变化，请重新同步。');
      const sourceCounts = Object.values(pulled.records).map(records => records.length);
      if (sourceCounts.every(count => count === 0)) {
        if (current.source_identity === identity && current.current_version_id) {
          const priorVersion = await queryOne<VersionRow>(tx, 'SELECT * FROM supply_chain_versions WHERE id=$1', [current.current_version_id]);
          const priorInput = priorVersion ? decode<{ input: SupplyChainInput }>(priorVersion.source_json).input : null;
          if (priorInput?.periods.some(isConfirmed))
            throw new SupplyChainError(422, 'CONFIRMED_PERIOD_REMOVED', '飞书来源缺少此前已确认的期间记录，已保留上次成功数据。');
        }
        await tx.query("UPDATE supply_chain_integrations SET last_status='idle',last_message='飞书台账尚未填写。',lease_until=NULL,sync_token=NULL WHERE id='feishu'");
        return { syncedAt: current.last_synced_at, versionId: current.current_version_id, unchanged: true, issueCount: 0 };
      }
      if (!pulled.records.warehouseRecords.length || !pulled.records.batchRecords.length || !pulled.records.periodRecords.length)
        throw new SupplyChainError(422, 'EMPTY_SOURCE', '飞书供应链台账尚无完整来源记录，已保留上次成功数据。');
      const master = await masterData(tx);
      const mapped = mapSupplyChainSource({ ...pulled.records, goods: master.goods, products: master.products });
      if (mapped.issues.some(issue => issue.severity === 'error'))
        throw new SupplyChainError(422, 'SOURCE_RECORDS_INVALID', '飞书来源存在待核对记录，已保留上次成功数据。', mapped.issues);
      const input = await alignWarehouses(tx, relevantMasterInput(mapped.input));
      const prior = current.current_version_id ? await queryOne<VersionRow>(tx, 'SELECT * FROM supply_chain_versions WHERE id=$1', [current.current_version_id]) : null;
      const previous = prior ? decode<{ input: SupplyChainInput }>(prior.source_json).input : null;
      await validatePeriodHistory(tx, previous, input, current.source_identity === identity);
      const sourceJson = { baseToken: pulled.baseToken, sourceUrl: started.config.sourceUrl, tableIds: started.config.tableIds, tableRevisions: pulled.tableRevisions, fields: pulled.fields, records: pulled.records, input, mappingIssues: mapped.issues, masterSnapshot: { goods: input.goods, products: input.products } };
      const contentHash = sha(stable({ identity, records: pulled.records, input }));
      const unchanged = Boolean(prior && prior.source_identity === identity && prior.content_hash === contentHash);
      const versionId = unchanged ? prior!.id : randomUUID();
      const asOfDate = currentDateShanghai();
      const evaluation = withSourceIssues(evaluateSupplyChain(input, { asOfDate }), mapped.issues);
      if (evaluation.issues.some(issue => issue.severity === 'error'))
        throw new SupplyChainError(422, 'LEDGER_INVALID', '飞书库存记录存在待核对数据，已保留上次成功数据。', evaluation.issues);
      const recordIds = Object.fromEntries(Object.entries(pulled.records).map(([name, records]) => [name, records.map(record => record.record_id).sort()]));
      const syncedAt = new Date().toISOString();
      if (!unchanged) await tx.query(`INSERT INTO supply_chain_versions
        (id,source_identity,content_hash,config_revision,source_json,result_json,source_record_ids,synced_at)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8) ON CONFLICT (source_identity,content_hash) DO NOTHING`,
      [versionId, identity, contentHash, current.revision, JSON.stringify(sourceJson), JSON.stringify(evaluation), JSON.stringify(recordIds), syncedAt]);
      const actual = await queryOne<{ id: string }>(tx, 'SELECT id FROM supply_chain_versions WHERE source_identity=$1 AND content_hash=$2', [identity, contentHash]);
      if (!actual) throw new SupplyChainError(500, 'VERSION_NOT_SAVED', '供应链版本保存失败，请重试。');
      await tx.query(`UPDATE supply_chain_integrations SET last_status='success',last_message=NULL,last_issues_json=NULL,last_synced_at=$1,
        lease_until=NULL,sync_token=NULL,current_version_id=$2,source_identity=$3,updated_at=CURRENT_TIMESTAMP WHERE id='feishu'`, [syncedAt, actual.id, identity]);
      await tx.query('INSERT INTO supply_chain_events (id,actor_id,action,version_id) VALUES ($1,$2,$3,$4)', [randomUUID(), actorId, 'source.synced', actual.id]);
      return { syncedAt, versionId: actual.id, unchanged, issueCount: evaluation.issues.length };
    });
    return result;
  } catch (error) {
    const message = error instanceof SupplyChainError ? error.message : error instanceof FeishuClientError ? error.publicMessage : '飞书同步失败，请检查应用凭据、数据表授权和字段配置。';
    await db.query("UPDATE supply_chain_integrations SET last_status='failed',last_message=$1,last_issues_json=$3::jsonb,lease_until=NULL,sync_token=NULL WHERE id='feishu' AND sync_token=$2", [message, token, JSON.stringify(error instanceof SupplyChainError ? error.issues : [])]);
    if (error instanceof SupplyChainError) throw error;
    throw new SupplyChainError(502, 'SYNC_FAILED', message);
  }
}

export function sanitizeSupplyChainDashboard<T>(data: T, canViewValue: boolean): T {
  if (canViewValue) return data;
  const redact = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(redact);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, field]) => {
      if (key === 'inventoryValueByCurrency' && Array.isArray(field))
        return [key, field.map(item => ({ currency: (item as { currency?: string }).currency ?? '', total: null }))];
      return [key, /value|cost|price|amount|revenue|profit|margin|单价|金额|货值|成本|利润/i.test(key) ? null : redact(field)];
    }));
    return value;
  };
  return redact(data) as T;
}
export async function getSupplyChainDashboard(db: StagingDatabase, asOfDate = currentDateShanghai(), canViewValue = false) {
  if (!safeDate(asOfDate)) throw new SupplyChainError(400, 'INVALID_DATE', '请选择有效的查询日期。');
  const config = await configuration(db);
  const version = config?.current_version_id ? await queryOne<VersionRow>(db, 'SELECT * FROM supply_chain_versions WHERE id=$1', [config.current_version_id]) : null;
  const configValue = config ? decode<SupplyChainConfig>(config.config_json) : null;
  const lastIssues = config?.last_issues_json ? decode<SupplyChainIssue[]>(config.last_issues_json) : [];
  if (!version) return { configured: Boolean(config), sourceUrl: configValue?.sourceUrl ?? '', sourceChanged: false, asOfDate, lastSyncedAt: config?.last_synced_at ?? null, lastSyncStatus: config?.last_status ?? 'idle', lastSyncMessage: config?.last_message ?? null, versionId: null, warehouses: [], goods: [], products: [], policies: [], arrivals: [], periods: [], batches: [], alerts: [], forecasts: [], summary: null, issues: lastIssues, reliable: false };
  const { input, mappingIssues, sourceUrl: versionSourceUrl, tableIds: versionTableIds } = decode<{ input: SupplyChainInput; mappingIssues: unknown[]; sourceUrl?: string; tableIds: SupplyChainConfig['tableIds'] }>(version.source_json);
  const evaluated = withSourceIssues(evaluateSupplyChain(input, { asOfDate }), mappingIssues as SupplyChainIssue[]);
  const sourceChanged = Boolean(configValue && (configValue.sourceUrl !== versionSourceUrl || stable(configValue.tableIds) !== stable(versionTableIds)));
  const availability = withSnapshotAvailability(evaluated, config!, configValue!, sourceChanged);
  return sanitizeSupplyChainDashboard({ configured: true, sourceUrl: configValue?.sourceUrl ?? versionSourceUrl ?? '', versionSourceUrl: versionSourceUrl ?? '', sourceChanged, asOfDate, lastSyncedAt: config!.last_synced_at, lastSyncStatus: config!.last_status, lastSyncMessage: config!.last_message, versionId: version.id, warehouses: input.warehouses, goods: input.goods, products: input.products ?? [], policies: input.policies, arrivals: input.arrivals, ...availability,
    batches: availability.batches.map(batch => ({ ...batch, sourceRecordUrl: sourceRecordUrl(versionSourceUrl, versionTableIds.batches, batch.sourceRecordId ?? batch.id) })),
    periods: availability.periods.map(period => ({ ...period, sourceRecordUrl: sourceRecordUrl(versionSourceUrl, versionTableIds.periods, period.id) })),
    issues: [...lastIssues, ...availability.issues], reliable: availability.reliable && !lastIssues.length }, canViewValue);
}
