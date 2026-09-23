const FEISHU_API_ORIGIN = 'https://open.feishu.cn';
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const TOKEN_REFRESH_SKEW_MS = 60_000;

export interface FeishuField {
  field_id: string;
  field_name: string;
  type: number;
  property?: unknown;
}

export interface FeishuRecord {
  record_id: string;
  fields: Record<string, unknown>;
  created_time?: string;
  last_modified_time?: string;
}

export interface FeishuTable {
  table_id: string;
  name: string;
  revision?: number;
}

export interface FeishuWikiNode {
  objToken: string;
  objType: string;
  nodeToken: string | null;
}

export interface FeishuClient {
  resolveWikiToken(wikiToken: string): Promise<FeishuWikiNode>;
  listTables(appToken: string): Promise<FeishuTable[]>;
  listFields(appToken: string, tableId: string): Promise<FeishuField[]>;
  listRecords(appToken: string, tableId: string): Promise<FeishuRecord[]>;
}

export class FeishuClientError extends Error {
  constructor(
    readonly code: string,
    readonly statusCode: number,
    readonly publicMessage: string,
    readonly sourceCode: number | null = null
  ) {
    super(code);
  }
}

interface FeishuEnvelope {
  code?: unknown;
  msg?: unknown;
  data?: unknown;
  tenant_access_token?: unknown;
  expire?: unknown;
}

interface ClientOptions {
  appId: string;
  appSecret: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function requiredCredential(value: string, label: string) {
  const normalized = value.trim();
  if (!normalized || normalized.length > 512) {
    throw new FeishuClientError('FEISHU_CREDENTIAL_INVALID', 503, `飞书${label}尚未正确配置。`);
  }
  return normalized;
}

function resourceId(value: string, label: string) {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9_-]{3,128}$/.test(normalized)) {
    throw new FeishuClientError('FEISHU_RESOURCE_ID_INVALID', 422, `${label}格式无效。`);
  }
  return normalized;
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function finiteInteger(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

async function jsonResponse(response: Response): Promise<FeishuEnvelope> {
  const contentLength = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new FeishuClientError('FEISHU_RESPONSE_TOO_LARGE', 502, '飞书返回的数据量过大，请缩小数据范围后重试。');
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new FeishuClientError('FEISHU_RESPONSE_TOO_LARGE', 502, '飞书返回的数据量过大，请缩小数据范围后重试。');
      }
      chunks.push(value);
    }
  }
  const body = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), totalBytes).toString('utf8');
  try {
    const parsed = JSON.parse(body) as unknown;
    const envelope = object(parsed);
    if (!envelope) throw new Error('invalid envelope');
    return envelope;
  } catch {
    throw new FeishuClientError('FEISHU_RESPONSE_INVALID', 502, '飞书返回了无法识别的数据，请稍后重试。');
  }
}

export function parseFeishuSource(sourceUrl: string): { kind: 'wiki' | 'base'; token: string } {
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    throw new FeishuClientError('FEISHU_SOURCE_URL_INVALID', 422, '飞书来源地址格式无效。');
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || (host !== 'feishu.cn' && !host.endsWith('.feishu.cn'))) {
    throw new FeishuClientError('FEISHU_SOURCE_URL_INVALID', 422, '飞书来源必须是可信的 HTTPS 飞书知识库地址。');
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length !== 2 || (segments[0] !== 'wiki' && segments[0] !== 'base')) {
    throw new FeishuClientError('FEISHU_SOURCE_URL_INVALID', 422, '飞书来源必须指向知识库节点或多维表格。');
  }
  return { kind: segments[0] as 'wiki' | 'base', token: resourceId(segments[1]!, '飞书来源') };
}

export function extractFeishuWikiToken(sourceUrl: string) {
  const source = parseFeishuSource(sourceUrl);
  if (source.kind !== 'wiki') {
    throw new FeishuClientError('FEISHU_SOURCE_URL_INVALID', 422, '飞书来源不是知识库节点。');
  }
  return source.token;
}

export function createFeishuClient(options: ClientOptions): FeishuClient {
  const appId = requiredCredential(options.appId, 'App ID');
  const appSecret = requiredCredential(options.appSecret, 'App Secret');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1_000), 60_000);
  let cachedToken: { value: string; expiresAt: number } | null = null;
  let pendingToken: Promise<string> | null = null;

  async function fetchJson(path: string, init: RequestInit, authenticated: boolean) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = new Headers(init.headers);
      headers.set('Accept', 'application/json');
      if (authenticated) headers.set('Authorization', `Bearer ${await tenantAccessToken()}`);
      const response = await fetchImpl(new URL(path, FEISHU_API_ORIGIN), {
        ...init,
        headers,
        signal: controller.signal,
        redirect: 'error'
      });
      const envelope = await jsonResponse(response);
      const sourceCode = finiteInteger(envelope.code);
      if (!response.ok || (sourceCode !== null && sourceCode !== 0)) {
        throw new FeishuClientError(
          response.status === 401 || response.status === 403 ? 'FEISHU_AUTHORIZATION_FAILED' : 'FEISHU_API_ERROR',
          response.status === 401 || response.status === 403 ? 502 : 502,
          response.status === 401 || response.status === 403
            ? '飞书授权无效或应用无权读取该数据源。'
            : '飞书接口暂时无法完成请求，请稍后重试。',
          sourceCode
        );
      }
      return envelope;
    } catch (error) {
      if (error instanceof FeishuClientError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new FeishuClientError('FEISHU_REQUEST_TIMEOUT', 504, '读取飞书数据超时，请稍后重试。');
      }
      throw new FeishuClientError('FEISHU_UNREACHABLE', 502, '暂时无法连接飞书，请稍后重试。');
    } finally {
      clearTimeout(timeout);
    }
  }

  async function acquireTenantAccessToken() {
    const envelope = await fetchJson('/open-apis/auth/v3/tenant_access_token/internal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: appId, app_secret: appSecret })
    }, false);
    const token = typeof envelope.tenant_access_token === 'string' ? envelope.tenant_access_token : '';
    const expireSeconds = finiteInteger(envelope.expire);
    if (!token || token.length > 4096 || !expireSeconds || expireSeconds <= 0) {
      throw new FeishuClientError('FEISHU_TOKEN_RESPONSE_INVALID', 502, '飞书授权响应无效，请检查应用配置。');
    }
    cachedToken = { value: token, expiresAt: Date.now() + expireSeconds * 1000 };
    return token;
  }

  async function tenantAccessToken() {
    if (cachedToken && cachedToken.expiresAt - TOKEN_REFRESH_SKEW_MS > Date.now()) return cachedToken.value;
    if (!pendingToken) pendingToken = acquireTenantAccessToken();
    try {
      return await pendingToken;
    } finally {
      pendingToken = null;
    }
  }

  async function paginated<T>(path: string, parseItem: (item: Record<string, unknown>) => T | null, pageSize: number) {
    const results: T[] = [];
    let pageToken = '';
    const seenTokens = new Set<string>();
    do {
      const url = new URL(path, FEISHU_API_ORIGIN);
      url.searchParams.set('page_size', String(pageSize));
      if (pageToken) url.searchParams.set('page_token', pageToken);
      const envelope = await fetchJson(`${url.pathname}${url.search}`, { method: 'GET' }, true);
      const data = object(envelope.data);
      if (!data) throw new FeishuClientError('FEISHU_RESPONSE_INVALID', 502, '飞书返回了无法识别的数据，请稍后重试。');
      if (!Array.isArray(data.items) || typeof data.has_more !== 'boolean') {
        throw new FeishuClientError('FEISHU_RESPONSE_INVALID', 502, '飞书分页响应缺少必要字段，请稍后重试。');
      }
      for (const rawItem of array(data.items)) {
        const item = object(rawItem);
        if (!item) throw new FeishuClientError('FEISHU_RESPONSE_INVALID', 502, '飞书返回了无法识别的数据，请稍后重试。');
        const parsed = parseItem(item);
        if (!parsed) throw new FeishuClientError('FEISHU_RESPONSE_INVALID', 502, '飞书返回了无法识别的数据，请稍后重试。');
        results.push(parsed);
      }
      const hasMore = data.has_more;
      const nextPageToken = typeof data.page_token === 'string' ? data.page_token : '';
      if (hasMore && (!nextPageToken || seenTokens.has(nextPageToken))) {
        throw new FeishuClientError('FEISHU_PAGINATION_INVALID', 502, '飞书分页响应无效，请稍后重试。');
      }
      pageToken = hasMore ? nextPageToken : '';
      if (pageToken) seenTokens.add(pageToken);
    } while (pageToken);
    return results;
  }

  return {
    async resolveWikiToken(rawWikiToken) {
      const wikiToken = resourceId(rawWikiToken, '飞书知识库节点');
      const url = new URL('/open-apis/wiki/v2/spaces/get_node', FEISHU_API_ORIGIN);
      url.searchParams.set('token', wikiToken);
      const envelope = await fetchJson(`${url.pathname}${url.search}`, { method: 'GET' }, true);
      const node = object(object(envelope.data)?.node);
      const objToken = typeof node?.obj_token === 'string' ? node.obj_token : '';
      const objType = typeof node?.obj_type === 'string' ? node.obj_type : '';
      if (!objToken || !objType) {
        throw new FeishuClientError('FEISHU_WIKI_NODE_INVALID', 502, '飞书知识库节点没有返回可读取的数据源。');
      }
      return {
        objToken: resourceId(objToken, '飞书多维表格'),
        objType,
        nodeToken: typeof node?.node_token === 'string' ? node.node_token : null
      };
    },
    async listTables(rawAppToken) {
      const appToken = resourceId(rawAppToken, '飞书多维表格');
      return paginated(`/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables`, (item) => {
        if (typeof item.table_id !== 'string' || typeof item.name !== 'string') return null;
        return { table_id: item.table_id, name: item.name, revision: finiteInteger(item.revision) ?? undefined };
      }, 100);
    },
    async listFields(rawAppToken, rawTableId) {
      const appToken = resourceId(rawAppToken, '飞书多维表格');
      const tableId = resourceId(rawTableId, '飞书数据表');
      return paginated(`/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/fields`, (item) => {
        if (typeof item.field_id !== 'string' || typeof item.field_name !== 'string') return null;
        const type = finiteInteger(item.type);
        if (type === null) return null;
        return { field_id: item.field_id, field_name: item.field_name, type, property: item.property };
      }, 100);
    },
    async listRecords(rawAppToken, rawTableId) {
      const appToken = resourceId(rawAppToken, '飞书多维表格');
      const tableId = resourceId(rawTableId, '飞书数据表');
      return paginated(`/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records`, (item) => {
        const fields = object(item.fields);
        if (typeof item.record_id !== 'string' || !fields) return null;
        return {
          record_id: item.record_id,
          fields,
          created_time: typeof item.created_time === 'string' ? item.created_time : undefined,
          last_modified_time: typeof item.last_modified_time === 'string' ? item.last_modified_time : undefined
        };
      }, 500);
    }
  };
}
