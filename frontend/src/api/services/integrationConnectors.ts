import { apiGet, apiPost } from '../client';
import type { ApiResponse } from '../types';

export type PlatformCode =
  | 'taobao'
  | 'tmall'
  | 'jd'
  | 'douyin'
  | 'weixin_shop'
  | 'pinduoduo'
  | 'xiaohongshu';

export type CapabilityState = 'supported' | 'conditional' | 'webhook_only' | 'file_fallback' | 'unavailable';
export type ConnectorStatus = 'unconfigured' | 'draft' | 'authorizing' | 'active' | 'expiring' | 'reauth_required' | 'degraded' | 'paused';
export type ConnectorHealth = 'not_started' | 'healthy' | 'delayed' | 'failed';
export type AuthMode = 'official_oauth' | 'self_developed' | 'service_provider' | 'file_fallback';

export interface PlatformCapabilities {
  orders: CapabilityState;
  products: CapabilityState;
  sku: CapabilityState;
  refunds: CapabilityState;
  customerService: CapabilityState;
}

export interface IntegrationPlatformDto {
  code: PlatformCode;
  label: string;
  connectionCount: number;
  shopCount: number;
  status: ConnectorStatus;
  health: ConnectorHealth;
  lastSuccessfulSyncAt: string | null;
  capabilities: PlatformCapabilities;
  customerServiceNote: string;
}

export interface IntegrationConnectorDto {
  id: string;
  platform: PlatformCode;
  displayName: string;
  authMode: AuthMode;
  status: Exclude<ConnectorStatus, 'unconfigured'>;
  health: ConnectorHealth;
  shopCount: number;
  authorizedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  credentialConfigured: boolean;
  createdAt: string;
  updatedAt: string;
}

export type AuthorizationStepKey =
  | 'application_created'
  | 'credentials_saved'
  | 'permissions_requested'
  | 'callback_configured'
  | 'shop_authorized';

export interface ConnectorAuthorizationDto {
  connector: IntegrationConnectorDto;
  platform: {
    code: PlatformCode;
    label: string;
    portalName: string;
  };
  credentialFields: Array<{
    key: string;
    label: string;
    secret: boolean;
    placeholder: string;
    help: string;
  }>;
  permissionGroups: Array<{
    key: string;
    label: string;
    requirement: 'required' | 'conditional';
    note: string;
  }>;
  credential: {
    configured: boolean;
    maskedValue: string | null;
    updatedAt: string | null;
  };
  steps: Array<{
    key: AuthorizationStepKey;
    label: string;
    description: string;
    status: 'pending' | 'completed';
    completionMode: 'manual' | 'system' | 'adapter';
  }>;
}

export interface CreateIntegrationConnectorInput extends Record<string, unknown> {
  platform: PlatformCode;
  displayName: string;
  authMode: AuthMode;
}

export function listIntegrationPlatforms(): Promise<ApiResponse<IntegrationPlatformDto[]>> {
  return apiGet('/integration/platforms');
}

export function listIntegrationConnectors(): Promise<ApiResponse<IntegrationConnectorDto[]>> {
  return apiGet('/integration/connectors');
}

export function createIntegrationConnector(input: CreateIntegrationConnectorInput): Promise<ApiResponse<IntegrationConnectorDto>> {
  return apiPost('/integration/connectors', input);
}

export function getConnectorAuthorization(connectorId: string): Promise<ApiResponse<ConnectorAuthorizationDto>> {
  return apiGet(`/integration/connectors/${encodeURIComponent(connectorId)}/authorization`);
}

export function saveConnectorCredentials(
  connectorId: string,
  fields: Record<string, string>
): Promise<ApiResponse<ConnectorAuthorizationDto['credential'] & { keyVersion: string }>> {
  return apiPost(`/integration/connectors/${encodeURIComponent(connectorId)}/credentials`, { fields });
}

export function updateConnectorAuthorizationStep(
  connectorId: string,
  step: AuthorizationStepKey,
  completed: boolean
): Promise<ApiResponse<ConnectorAuthorizationDto>> {
  return apiPost(`/integration/connectors/${encodeURIComponent(connectorId)}/authorization/steps`, { step, completed });
}
