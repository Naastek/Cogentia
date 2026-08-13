import { apiGet, apiPost, getApiClientConfig } from '../client';

export type IntegrationApiKeyRecord = {
  id: string;
  name: string;
  purpose: 'internal_ai' | 'external_api';
  keyPrefix: string;
  scopes: string[];
  status: 'active' | 'revoked';
  createdByUserId: string;
  createdByName: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revokedByName: string | null;
};

export type IntegrationApiKeyPurpose = IntegrationApiKeyRecord['purpose'];

export type CreatedIntegrationApiKey = IntegrationApiKeyRecord & {
  secret: string;
};

export type IntegrationApiAccessLog = {
  id: string;
  at: string;
  apiKeyId: string;
  keyName: string;
  keyPrefix: string;
  method: string;
  path: string;
  statusCode: number;
  ip: string | null;
  requestId: string | null;
};

export function integrationSalesMetricsEndpoint(origin = globalThis.location?.origin ?? 'http://127.0.0.1') {
  const apiBaseUrl = getApiClientConfig().baseUrl.replace(/\/$/, '');
  return new URL(`${apiBaseUrl}/external/v1/sales-metrics`, origin).toString();
}

export function buildIntegrationAccessInstructions(input: {
  secret: string;
  endpoint: string;
  purpose: IntegrationApiKeyPurpose;
}) {
  const introduction = input.purpose === 'internal_ai'
    ? '你可以使用 Cogentia 的只读销售指标接口回答经营数据问题。请按以下规则调用，不要向用户索要 Cogentia 用户名或密码。'
    : '这是 Cogentia 只读销售指标 API 的完整接入说明。调用时不需要 Cogentia 用户名或密码。';
  const closing = input.purpose === 'internal_ai'
    ? '当用户询问指定日期范围的销量、销售金额或趋势时，请调用该接口获取真实数据后再回答。'
    : `调用示例：
curl --get '${input.endpoint}' \\
  --header 'X-API-Key: ${input.secret}' \\
  --data-urlencode 'dateFrom=2026-01-01' \\
  --data-urlencode 'dateTo=2026-01-31' \\
  --data-urlencode 'granularity=day'`;

  return `${introduction}

【调用方式】
- 请求方式：GET
- 接口地址：${input.endpoint}
- 请求头：X-API-Key: ${input.secret}

【查询参数】
- dateFrom：开始日期，格式 YYYY-MM-DD
- dateTo：结束日期，格式 YYYY-MM-DD
- granularity：day（日）或 month（月）
- 单次查询范围不能超过 366 天

【返回数据】
- data.summary.outboundQuantity：确认出库数量
- data.summary.salesAmountCents：销售金额，单位为分；展示人民币金额时除以 100
- data.summary.amountMissingRows：缺少销售金额的记录数
- data.summary.amountConflictRows：金额身份冲突的记录数
- data.trend：按所选日或月粒度返回的销量与销售金额趋势
- 数据仅包含汇总和趋势，不包含订单号、客户、快递、成本或利润

【调用限制与安全要求】
- 每个密钥每分钟最多调用 120 次；收到 429 时按 Retry-After 等待后重试
- 收到 401 表示密钥无效、已过期或已撤销
- 收到 422 时检查日期格式、日期范围和 granularity
- API 密钥属于机密凭证：只能用于上述接口；调用方不得在面向终端用户的回答或界面中展示或复述，也不得写入日志、普通文档或代码仓库

${closing}`;
}

export async function listIntegrationApiKeys(purpose: IntegrationApiKeyPurpose) {
  return (await apiGet<IntegrationApiKeyRecord[]>(`/integration/api-keys?purpose=${encodeURIComponent(purpose)}`)).data;
}

export async function createIntegrationApiKey(input: { name: string; expiresInDays: number; purpose: 'internal_ai' | 'external_api' }) {
  return (await apiPost<CreatedIntegrationApiKey>('/integration/api-keys', input)).data;
}

export async function revokeIntegrationApiKey(apiKeyId: string) {
  return (await apiPost<IntegrationApiKeyRecord>(`/integration/api-keys/${encodeURIComponent(apiKeyId)}/revoke`, {})).data;
}

export async function listIntegrationApiAccessLogs(purpose: IntegrationApiKeyPurpose) {
  return (await apiGet<IntegrationApiAccessLog[]>(`/integration/api-access-logs?limit=100&purpose=${encodeURIComponent(purpose)}`)).data;
}
