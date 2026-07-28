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

export type CapabilityState = 'supported' | 'conditional' | 'webhook_only' | 'file_fallback' | 'unverified' | 'unavailable';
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

export interface PlatformRequirementItem {
  label: string;
  detail: string;
  requirement: 'required' | 'conditional' | 'optional';
}

export interface PlatformOfficialDocument {
  title: string;
  url: string;
  note: string;
}

export interface PlatformDataDomain {
  key: string;
  label: string;
  requirement: 'required' | 'recommended' | 'optional';
  availability: 'documented' | 'conditional' | 'unverified';
  delivery: string;
  scope: string;
  history: string;
  analytics: string;
  sensitive: boolean;
}

export type SetupDraftStepStatus = 'not_started' | 'in_progress' | 'waiting_review' | 'blocked';

export interface PlatformGuideChecklistItem {
  id: string;
  label: string;
  required: boolean;
}

export interface ConnectorSetupDraftDto {
  version: 1;
  currentStep: AuthorizationStepKey;
  checkedItemIds: string[];
  stepStatuses: Partial<Record<AuthorizationStepKey, SetupDraftStepStatus>>;
  revision: number;
  lastSavedAt: string | null;
}

export interface PlatformSetupProfile {
  profileVersion: number;
  credentialSchemaVersion: string;
  recommendedAuthMode: Extract<AuthMode, 'official_oauth' | 'self_developed'>;
  portalName: string;
  applicationPath: {
    title: string;
    summary: string;
    location: string;
    eligibility: PlatformRequirementItem[];
    alternateRoutes: Array<{
      title: string;
      detail: string;
      availability: 'separate_product' | 'not_available';
    }>;
  };
  authorization: {
    model: string;
    perShop: boolean;
    tokenHandling: string;
    warning: string;
  };
  credentialFields: Array<{
    key: string;
    label: string;
    secret: boolean;
    required: boolean;
    placeholder: string;
    help: string;
    validation?: {
      pattern: string;
      message: string;
    };
  }>;
  permissionGroups: Array<{
    key: string;
    label: string;
    requirement: 'required' | 'conditional';
    note: string;
  }>;
  securityRequirements: PlatformRequirementItem[];
  dataDomains: PlatformDataDomain[];
  officialDocuments: PlatformOfficialDocument[];
  steps: Array<{
    key: AuthorizationStepKey;
    label: string;
    description: string;
    completionMode: 'manual' | 'system' | 'adapter';
    location: string;
    validation: string;
    documentUrl: string | null;
    blocker: string | null;
    actionUrl: string | null;
    actionLabel: string | null;
    loginRequired: boolean;
    checklist: PlatformGuideChecklistItem[];
  }>;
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
  setupProfile: PlatformSetupProfile;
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
  setupProgress?: {
    currentStep: AuthorizationStepKey;
    checkedItemCount: number;
    totalChecklistItemCount: number;
    lastSavedAt: string | null;
  };
  createdAt: string;
  updatedAt: string;
}

export type AuthorizationStepKey =
  | 'eligibility_confirmed'
  | 'application_created'
  | 'credentials_saved'
  | 'permissions_requested'
  | 'callback_configured'
  | 'shop_authorized'
  | 'data_validated'
  | 'sync_enabled';

export interface ConnectorAuthorizationDto {
  connector: IntegrationConnectorDto;
  platform: {
    code: PlatformCode;
    label: string;
    portalName: string;
  };
  setupProfile: PlatformSetupProfile;
  credentialFields: Array<{
    key: string;
    label: string;
    secret: boolean;
    required: boolean;
    placeholder: string;
    help: string;
    validation?: {
      pattern: string;
      message: string;
    };
  }>;
  permissionGroups: Array<{
    key: string;
    label: string;
    requirement: 'required' | 'conditional';
    note: string;
  }>;
  credential: {
    configured: boolean;
    legacyConfigured: boolean;
    maskedValue: string | null;
    updatedAt: string | null;
    schemaVersion: string;
  };
  steps: Array<{
    key: AuthorizationStepKey;
    label: string;
    description: string;
    status: 'pending' | 'completed';
    completionMode: 'manual' | 'system' | 'adapter';
    location: string;
    validation: string;
    documentUrl: string | null;
    blocker: string | null;
    actionUrl: string | null;
    actionLabel: string | null;
    loginRequired: boolean;
    checklist: PlatformGuideChecklistItem[];
  }>;
  setupDraft: ConnectorSetupDraftDto;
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

export function saveConnectorSetupDraft(
  connectorId: string,
  draft: Pick<ConnectorSetupDraftDto, 'currentStep' | 'checkedItemIds' | 'stepStatuses' | 'revision'>
): Promise<ApiResponse<ConnectorAuthorizationDto>> {
  return apiPost(`/integration/connectors/${encodeURIComponent(connectorId)}/setup-draft`, draft);
}
