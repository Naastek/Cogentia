import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { StagingDatabase } from '../../db/connection.js';

export const SALES_METRICS_READ_SCOPE = 'sales.metrics.read';
export const INVENTORY_READ_SCOPE = 'inventory.read';
export const GOODS_SALES_READ_SCOPE = 'goods.sales.read';
export const EXTERNAL_API_CONTRACT_VERSION = '2026-08-13.2';
export const EXTERNAL_API_DISCOVERY_PATH = '/api/external/v1/capabilities';

export function externalApiContractMeta() {
  return { version: EXTERNAL_API_CONTRACT_VERSION, discoveryPath: EXTERNAL_API_DISCOVERY_PATH };
}

export function externalApiCapabilities() {
  return {
    contractVersion: EXTERNAL_API_CONTRACT_VERSION,
    refreshPolicy: '读取本接口后缓存；每次业务响应检查 meta.apiContract.version，版本变化时立即重新读取。',
    authentication: { header: 'X-API-Key', alternative: 'Authorization: Bearer <API_KEY>' },
    endpoints: [
      { path: EXTERNAL_API_DISCOVERY_PATH, purpose: '获取当前 API 使用方法与版本', requiredScope: SALES_METRICS_READ_SCOPE },
      { path: '/api/external/v1/sales-metrics', purpose: '销售汇总与日/月趋势', requiredScope: SALES_METRICS_READ_SCOPE, requiredQuery: ['dateFrom', 'dateTo', 'granularity'] },
      { path: '/api/external/v1/inventory', purpose: '仓库库存数量与成本/销售价货值', requiredScope: INVENTORY_READ_SCOPE, optionalQuery: ['cutoffDate', 'warehouseId', 'goodsId'], missingValue: '没有配置' },
      {
        path: '/api/external/v1/goods-sales',
        purpose: '货品销量、销售金额及分类查看',
        requiredScope: GOODS_SALES_READ_SCOPE,
        requiredQuery: ['dateFrom', 'dateTo'],
        optionalQuery: ['groupBy', 'goodsId', 'page', 'pageSize'],
        dataSelection: '查询范围存在正式过账销售时采用正式过账；否则自动采用当前有效出库数量与最新导入销售金额。'
      }
    ],
    answerRules: [
      '金额字段以分为单位，展示人民币时除以 100。',
      '库存货值 status=not_configured 时回答“没有配置”，不得按 0 处理。',
      '货品销售先读取 metricBasis：formal_posted_sales 表示正式过账，current_dynamic_sales 表示当前动态数据。',
      'goods-sales 返回空不代表货品档案或出库数据未导入；应结合 basisReason、dataQuality 和 sales-metrics 判断。',
      '动态口径的销售金额未配置时为 null，并带 salesAmountStatus=not_configured 和“没有配置”，不得按 0 处理。',
      '正式过账口径默认使用 netQuantity 与 netSalesCents；需要拆分时再展示毛销售与退款。',
      '不得展示或复述 API 密钥。'
    ]
  };
}
const allowedExpiryDays = new Set([7, 30, 90, 365]);
const defaultExpiryDays = 365;
const activeKeyLimitPerUser = 3;
const allowedPurposes = new Set(['internal_ai', 'external_api']);
export type IntegrationApiKeyPurpose = 'internal_ai' | 'external_api';

export function isIntegrationApiKeyPurpose(value: unknown): value is IntegrationApiKeyPurpose {
  return typeof value === 'string' && allowedPurposes.has(value);
}

type ApiKeyRow = {
  id: string;
  name: string;
  purpose: string;
  key_prefix: string;
  key_hash: string;
  scopes_json: string;
  status: string;
  created_by_user_id: string;
  created_by_name: string;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  revoked_by_name: string | null;
};

type ApiAccessLogRow = {
  id: string;
  at: string;
  api_key_id: string;
  key_name: string;
  key_prefix: string;
  method: string;
  path: string;
  status_code: number;
  ip: string | null;
  request_id: string | null;
};

export type IntegrationApiKeyActor = {
  id: string;
  name: string;
};

export type AuthenticatedIntegrationApiKey = {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
};

export class IntegrationApiKeyError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    readonly publicMessage: string
  ) {
    super(code);
  }
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function scopesFromJson(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((scope): scope is string => typeof scope === 'string') : [];
  } catch {
    return [];
  }
}

function publicApiKey(row: ApiKeyRow) {
  return {
    id: row.id,
    name: row.name,
    purpose: allowedPurposes.has(row.purpose) ? row.purpose as IntegrationApiKeyPurpose : 'external_api',
    keyPrefix: row.key_prefix,
    scopes: scopesFromJson(row.scopes_json),
    status: row.status,
    createdByUserId: row.created_by_user_id,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    revokedByName: row.revoked_by_name
  };
}

function keyHash(secret: string) {
  return createHash('sha256').update(secret).digest();
}

function secretMatches(secret: string, expectedHex: string) {
  const actual = keyHash(secret);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function keyPrefixFromSecret(secret: string) {
  const match = /^cog_sk_([A-Za-z0-9_-]{10})_[A-Za-z0-9_-]{32,}$/.exec(secret);
  return match ? `cog_sk_${match[1]}` : '';
}

export async function listIntegrationApiKeys(db: StagingDatabase, purposes?: IntegrationApiKeyPurpose[]) {
  if (purposes?.length === 0) return [];
  const where = purposes ? `WHERE purpose IN (${purposes.map(() => '?').join(', ')})` : '';
  const rows = await db.database.prepare(`SELECT id, name, purpose, key_prefix, key_hash, scopes_json, status,
      created_by_user_id, created_by_name, created_at, expires_at, last_used_at, revoked_at, revoked_by_name
    FROM integration_api_keys ${where}
    ORDER BY created_at DESC, id DESC`).all(...(purposes ?? [])) as ApiKeyRow[];
  return rows.map(publicApiKey);
}

export async function createIntegrationApiKey(
  db: StagingDatabase,
  input: Record<string, unknown>,
  actor: IntegrationApiKeyActor
) {
  const name = text(input.name);
  if (name.length < 2 || name.length > 80) {
    throw new IntegrationApiKeyError(422, 'API_KEY_NAME_INVALID', '密钥名称需要填写 2 到 80 个字符。');
  }
  const expiryDays = Number(input.expiresInDays ?? defaultExpiryDays);
  if (!allowedExpiryDays.has(expiryDays)) {
    throw new IntegrationApiKeyError(422, 'API_KEY_EXPIRY_INVALID', '密钥有效期只能选择 7、30、90 或 365 天。');
  }
  const purpose = text(input.purpose) || 'external_api';
  if (!allowedPurposes.has(purpose)) {
    throw new IntegrationApiKeyError(422, 'API_KEY_PURPOSE_INVALID', '密钥用途只能是内部 AI 数据分析或对外 API。');
  }

  const randomSecret = randomBytes(32).toString('base64url');
  const prefixPart = randomBytes(8).toString('base64url').slice(0, 10);
  const keyPrefix = `cog_sk_${prefixPart}`;
  const secret = `${keyPrefix}_${randomSecret}`;
  const id = `APIK-${randomUUID().slice(0, 12).toUpperCase()}`;
  const expiresAt = new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000).toISOString();
  const scopes = [SALES_METRICS_READ_SCOPE, INVENTORY_READ_SCOPE, GOODS_SALES_READ_SCOPE];

  return db.transaction(async (transaction) => {
    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`integration-api-keys:user:${actor.id}`]);
    const countResult = await transaction.query<{ active_key_count: string }>(`SELECT COUNT(*) AS active_key_count
      FROM integration_api_keys
      WHERE created_by_user_id = $1 AND status = 'active' AND expires_at > CURRENT_TIMESTAMP`, [actor.id]);
    if (Number(countResult.rows[0]?.active_key_count ?? 0) >= activeKeyLimitPerUser) {
      throw new IntegrationApiKeyError(
        409,
        'API_KEY_USER_LIMIT_REACHED',
        '每个用户最多同时保留 3 个有效 API 密钥；请先撤销现有密钥或等待到期。'
      );
    }

    await transaction.query(`INSERT INTO integration_api_keys
      (id, name, purpose, key_prefix, key_hash, scopes_json, status, created_by_user_id, created_by_name, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9)`,
    [id, name, purpose, keyPrefix, keyHash(secret).toString('hex'), JSON.stringify(scopes), actor.id, actor.name, expiresAt]);

    const result = await transaction.query<ApiKeyRow>(`SELECT id, name, purpose, key_prefix, key_hash, scopes_json, status,
        created_by_user_id, created_by_name, created_at, expires_at, last_used_at, revoked_at, revoked_by_name
      FROM integration_api_keys WHERE id = $1`, [id]);
    return { ...publicApiKey(result.rows[0]), secret };
  });
}

export async function revokeIntegrationApiKey(
  db: StagingDatabase,
  apiKeyId: string,
  actor: IntegrationApiKeyActor
) {
  return db.transaction(async () => {
    const row = await db.database.prepare(`SELECT id, name, purpose, key_prefix, key_hash, scopes_json, status,
        created_by_user_id, created_by_name, created_at, expires_at, last_used_at, revoked_at, revoked_by_name
      FROM integration_api_keys WHERE id = ? FOR UPDATE`).get(apiKeyId) as ApiKeyRow | undefined;
    if (!row) {
      throw new IntegrationApiKeyError(404, 'API_KEY_NOT_FOUND', '找不到这条 API 密钥。');
    }
    if (row.status === 'active') {
      await db.database.prepare(`UPDATE integration_api_keys
        SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP, revoked_by_user_id = ?, revoked_by_name = ?
        WHERE id = ?`).run(actor.id, actor.name, apiKeyId);
    }
    const updated = await db.database.prepare(`SELECT id, name, purpose, key_prefix, key_hash, scopes_json, status,
        created_by_user_id, created_by_name, created_at, expires_at, last_used_at, revoked_at, revoked_by_name
      FROM integration_api_keys WHERE id = ?`).get(apiKeyId) as ApiKeyRow;
    return publicApiKey(updated);
  });
}

export async function authenticateIntegrationApiKey(db: StagingDatabase, secret: string) {
  const keyPrefix = keyPrefixFromSecret(secret);
  if (!keyPrefix) return undefined;
  const row = await db.database.prepare(`SELECT id, name, purpose, key_prefix, key_hash, scopes_json, status,
      created_by_user_id, created_by_name, created_at, expires_at, last_used_at, revoked_at, revoked_by_name
    FROM integration_api_keys WHERE key_prefix = ?`).get(keyPrefix) as ApiKeyRow | undefined;
  if (!row || row.status !== 'active' || new Date(row.expires_at).getTime() <= Date.now() || !secretMatches(secret, row.key_hash)) {
    return undefined;
  }
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: scopesFromJson(row.scopes_json)
  } satisfies AuthenticatedIntegrationApiKey;
}

export async function recordIntegrationApiAccess(
  db: StagingDatabase,
  apiKey: AuthenticatedIntegrationApiKey,
  request: { method: string; path: string; statusCode: number; ip?: string; userAgent?: string; requestId?: string }
) {
  await db.transaction(async () => {
    await db.database.prepare(`UPDATE integration_api_keys SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?`).run(apiKey.id);
    await db.database.prepare(`INSERT INTO integration_api_access_logs
      (id, api_key_id, key_name, key_prefix, method, path, status_code, ip, user_agent, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        `APIL-${randomUUID().slice(0, 12).toUpperCase()}`,
        apiKey.id,
        apiKey.name,
        apiKey.keyPrefix,
        request.method,
        request.path,
        request.statusCode,
        request.ip ?? null,
        request.userAgent ?? null,
        request.requestId ?? null
      );
  });
}

export async function listIntegrationApiAccessLogs(db: StagingDatabase, limit = 100, purposes?: IntegrationApiKeyPurpose[]) {
  if (purposes?.length === 0) return [];
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
  const where = purposes ? `WHERE integration_api_keys.purpose IN (${purposes.map(() => '?').join(', ')})` : '';
  const rows = await db.database.prepare(`SELECT integration_api_access_logs.id, integration_api_access_logs.at,
      api_key_id, key_name, integration_api_access_logs.key_prefix, method, path, status_code, ip, request_id
    FROM integration_api_access_logs
    INNER JOIN integration_api_keys ON integration_api_keys.id = integration_api_access_logs.api_key_id
    ${where}
    ORDER BY integration_api_access_logs.at DESC, integration_api_access_logs.id DESC
    LIMIT ?`).all(...(purposes ?? []), safeLimit) as ApiAccessLogRow[];
  return rows.map((row) => ({
    id: row.id,
    at: row.at,
    apiKeyId: row.api_key_id,
    keyName: row.key_name,
    keyPrefix: row.key_prefix,
    method: row.method,
    path: row.path,
    statusCode: Number(row.status_code),
    ip: row.ip,
    requestId: row.request_id
  }));
}

export function integrationApiRateLimitIdentityHash(input: { identity: string; bucketKind: 'source' | 'api_key' }) {
  const digest = createHash('sha256').update(`${input.bucketKind}\u001f${input.identity}`).digest('hex');
  // Unauthenticated traffic is intentionally mapped into a fixed 65,536-bucket
  // space so rotating source addresses cannot grow the PostgreSQL table without bound.
  return input.bucketKind === 'source' ? `source:${digest.slice(0, 4)}` : digest;
}

export async function consumeIntegrationApiRateLimit(
  db: StagingDatabase,
  input: { identity: string; bucketKind: 'source' | 'api_key'; limit: number; windowSeconds?: number }
) {
  const windowSeconds = input.windowSeconds ?? 60;
  const identityHash = integrationApiRateLimitIdentityHash(input);
  const row = await db.database.prepare(`INSERT INTO integration_api_rate_limits
      (identity_hash, bucket_kind, window_started_at, request_count)
    VALUES (?, ?, CURRENT_TIMESTAMP, 1)
    ON CONFLICT (identity_hash, bucket_kind) DO UPDATE SET
      window_started_at = CASE
        WHEN integration_api_rate_limits.window_started_at <= CURRENT_TIMESTAMP - (? * INTERVAL '1 second')
        THEN CURRENT_TIMESTAMP ELSE integration_api_rate_limits.window_started_at END,
      request_count = CASE
        WHEN integration_api_rate_limits.window_started_at <= CURRENT_TIMESTAMP - (? * INTERVAL '1 second')
        THEN 1 ELSE integration_api_rate_limits.request_count + 1 END
    RETURNING request_count, window_started_at`)
    .get(identityHash, input.bucketKind, windowSeconds, windowSeconds) as { request_count: number; window_started_at: string };
  return {
    allowed: Number(row.request_count) <= input.limit,
    requestCount: Number(row.request_count),
    retryAfterSeconds: windowSeconds
  };
}
