import { apiDelete, apiGet, apiPatch, apiPost, getApiClientConfig } from '../client';

export type IntegrationApiKeyRecord = {
  id: string;
  name: string;
  purpose: 'internal_ai' | 'external_api';
  keyPrefix: string;
  secretAvailable?: boolean;
  scopes: string[];
  status: 'active' | 'revoked';
  createdByUserId: string;
  createdByName: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  connectionStatus: 'unverified' | 'connected' | 'stale';
  lastCapabilitiesAt: string | null;
  lastBusinessCallAt: string | null;
  revokedAt: string | null;
  revokedByName: string | null;
};

export type IntegrationApiKeyPurpose = IntegrationApiKeyRecord['purpose'];

/** Returned only on creation or an explicit owner request; kept in volatile page state. */
export type IntegrationApiKeyCredential = {
  secret: string;
};

export type CreatedIntegrationApiKey = IntegrationApiKeyRecord & IntegrationApiKeyCredential;

export type IntegrationApiKeyScopeOption = {
  id: string;
  label: string;
  description: string;
  sensitive: boolean;
  grantable: boolean;
  requiresScopes?: string[];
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
  requestQuery: Record<string, string | number>;
  clientContractVersion: string | null;
};

export type IntegrationApiAccessLogPage = {
  rows: IntegrationApiAccessLog[];
  pagination: {
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
    returned: number;
    hasMore: boolean;
    nextPage: number | null;
    snapshot: string | null;
  };
};

/**
 * Returns the Streamable HTTP MCP endpoint under the same configured API base
 * path as the internal application API.
 */
export function integrationMcpEndpoint(origin = globalThis.location?.origin ?? 'http://127.0.0.1') {
  const apiBaseUrl = getApiClientConfig().baseUrl.replace(/\/$/, '');
  return new URL(`${apiBaseUrl}/external/v1/mcp`, origin).toString();
}

/** Common JSON configuration shape; host applications may use a different wrapper. */
export function buildIntegrationMcpConfiguration(input: { endpoint: string; secret?: string }) {
  return JSON.stringify({
    mcpServers: {
      cogentia: {
        type: 'http',
        url: input.endpoint,
        headers: { 'X-API-Key': input.secret || '<API_KEY>' }
      }
    }
  }, null, 2);
}

export async function listIntegrationApiKeys(purpose?: IntegrationApiKeyPurpose) {
  const query = purpose ? `?purpose=${encodeURIComponent(purpose)}` : '';
  return (await apiGet<IntegrationApiKeyRecord[]>(`/integration/api-keys${query}`)).data;
}

export async function listIntegrationApiKeyScopes() {
  return (await apiGet<IntegrationApiKeyScopeOption[]>('/integration/api-key-scopes')).data;
}

export async function createIntegrationApiKey(input: { name: string; expiresInDays: number; purpose: 'internal_ai' | 'external_api'; scopes: string[] }) {
  return (await apiPost<CreatedIntegrationApiKey>('/integration/api-keys', input)).data;
}

export async function updateIntegrationApiKeyScopes(apiKeyId: string, scopes: string[]) {
  return (await apiPatch<IntegrationApiKeyRecord>(`/integration/api-keys/${encodeURIComponent(apiKeyId)}/scopes`, { scopes })).data;
}

export async function revokeIntegrationApiKey(apiKeyId: string) {
  return (await apiPost<IntegrationApiKeyRecord>(`/integration/api-keys/${encodeURIComponent(apiKeyId)}/revoke`, {})).data;
}

export async function deleteIntegrationApiKey(apiKeyId: string) {
  return (await apiDelete<{ id: string }>(`/integration/api-keys/${encodeURIComponent(apiKeyId)}`)).data;
}

export async function listIntegrationApiAccessLogs(
  purpose?: IntegrationApiKeyPurpose,
  page = 1,
  pageSize = 100,
  snapshot?: string | null
): Promise<IntegrationApiAccessLogPage> {
  const purposeQuery = purpose ? `&purpose=${encodeURIComponent(purpose)}` : '';
  const snapshotQuery = snapshot ? `&snapshot=${encodeURIComponent(snapshot)}` : '';
  const response = await apiGet<IntegrationApiAccessLog[]>(
    `/integration/api-access-logs?page=${page}&pageSize=${pageSize}${purposeQuery}${snapshotQuery}`
  );
  const total = response.meta?.total ?? response.data.length;
  const totalPages = response.meta?.totalPages ?? (total === 0 ? 0 : Math.ceil(total / pageSize));
  const hasMore = response.meta?.hasMore ?? page < totalPages;
  return {
    rows: response.data,
    pagination: {
      total,
      page: response.meta?.page ?? page,
      pageSize: response.meta?.pageSize ?? pageSize,
      totalPages,
      returned: response.meta?.returned ?? response.data.length,
      hasMore,
      nextPage: response.meta?.nextPage ?? (hasMore ? page + 1 : null),
      snapshot: response.meta?.snapshot ?? snapshot ?? null
    }
  };
}

export async function revealIntegrationApiKeySecret(apiKeyId: string) {
  return (await apiPost<IntegrationApiKeyCredential>(`/integration/api-keys/${encodeURIComponent(apiKeyId)}/secret`, {})).data;
}

export async function storeIntegrationApiKeySecret(apiKeyId: string, secret: string) {
  return (await apiPost<{ id: string; secretAvailable: boolean }>(`/integration/api-keys/${encodeURIComponent(apiKeyId)}/secret/store`, { secret })).data;
}
