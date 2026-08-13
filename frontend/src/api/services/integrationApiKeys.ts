import { apiGet, apiPost } from '../client';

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
