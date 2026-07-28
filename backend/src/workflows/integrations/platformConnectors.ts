import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import { queryRows, type StagingDatabase } from '../../db/connection.js';
import { encryptCredentialPayload } from './credentialVault.js';
import {
  platformSetupProfiles,
  type AuthMode,
  type AuthorizationStepKey,
  type PlatformCode,
  type PlatformSetupProfile
} from './platformRequirements.js';

export type {
  AuthMode,
  AuthorizationStepKey,
  CredentialFieldDefinition,
  PermissionGroupDefinition,
  PlatformCode,
  PlatformSetupProfile
} from './platformRequirements.js';

export type CapabilityState = 'supported' | 'conditional' | 'webhook_only' | 'file_fallback' | 'unverified' | 'unavailable';
export type ConnectorStatus = 'draft' | 'authorizing' | 'active' | 'expiring' | 'reauth_required' | 'degraded' | 'paused';
export type ConnectorHealth = 'not_started' | 'healthy' | 'delayed' | 'failed';
export type SetupDraftStepStatus = 'not_started' | 'in_progress' | 'waiting_review' | 'blocked';

export interface ConnectorSetupDraft {
  version: 1;
  currentStep: AuthorizationStepKey;
  checkedItemIds: string[];
  stepStatuses: Record<AuthorizationStepKey, SetupDraftStepStatus>;
  revision: number;
  lastSavedAt: string | null;
}

export interface PlatformCapabilities {
  orders: CapabilityState;
  products: CapabilityState;
  sku: CapabilityState;
  refunds: CapabilityState;
  customerService: CapabilityState;
}

export interface PlatformCatalogItem {
  code: PlatformCode;
  label: string;
  connectionCount: number;
  shopCount: number;
  status: 'unconfigured' | ConnectorStatus;
  health: ConnectorHealth;
  lastSuccessfulSyncAt: string | null;
  capabilities: PlatformCapabilities;
  customerServiceNote: string;
  setupProfile: PlatformSetupProfile;
}

export interface IntegrationConnector {
  id: string;
  platform: PlatformCode;
  displayName: string;
  authMode: AuthMode;
  status: ConnectorStatus;
  health: ConnectorHealth;
  shopCount: number;
  authorizedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  credentialConfigured: boolean;
  setupProgress: {
    currentStep: AuthorizationStepKey;
    checkedItemCount: number;
    totalChecklistItemCount: number;
    lastSavedAt: string | null;
  };
  createdAt: string;
  updatedAt: string;
}

interface ConnectorRow {
  id: string;
  platform_code: PlatformCode;
  display_name: string;
  auth_mode: AuthMode;
  status: ConnectorStatus;
  data_json: string;
  created_at: string;
  updated_at: string;
}

const supportedTradeCapabilities = {
  orders: 'supported',
  products: 'supported',
  sku: 'supported',
  refunds: 'supported'
} as const;

export const platformCatalog: ReadonlyArray<Omit<PlatformCatalogItem, 'connectionCount' | 'shopCount' | 'status' | 'health' | 'lastSuccessfulSyncAt'>> = [
  {
    code: 'taobao',
    label: '淘宝',
    capabilities: { ...supportedTradeCapabilities, customerService: 'conditional' },
    customerServiceNote: '千牛客服或服务工单需单独验权；基础应用不保证完整历史会话。',
    setupProfile: platformSetupProfiles.taobao
  },
  {
    code: 'tmall',
    label: '天猫',
    capabilities: { ...supportedTradeCapabilities, customerService: 'conditional' },
    customerServiceNote: '与淘宝共用开放平台能力，但客服、敏感字段和出塔范围仍需单独验权。',
    setupProfile: platformSetupProfiles.tmall
  },
  {
    code: 'jd',
    label: '京东',
    capabilities: {
      orders: 'conditional',
      products: 'conditional',
      sku: 'conditional',
      refunds: 'conditional',
      customerService: 'unverified'
    },
    customerServiceNote: '当前公开 JOS 页面未确认每个商家数据 API 与普通咚咚会话；以登录后的能力目录、支持回复和真实验读为准。',
    setupProfile: platformSetupProfiles.jd
  },
  {
    code: 'douyin',
    label: '抖音店铺',
    capabilities: { ...supportedTradeCapabilities, customerService: 'conditional' },
    customerServiceNote: '飞鸽工具、工单和日志能力分开授权；完整会话不是基础权限。',
    setupProfile: platformSetupProfiles.douyin
  },
  {
    code: 'weixin_shop',
    label: '微信小店',
    capabilities: { ...supportedTradeCapabilities, customerService: 'unverified' },
    customerServiceNote: '官方目录确认客诉工单，但未确认普通客服聊天记录接口；两者不会混为同一能力。',
    setupProfile: platformSetupProfiles.weixin_shop
  },
  {
    code: 'pinduoduo',
    label: '拼多多',
    capabilities: {
      orders: 'conditional',
      products: 'conditional',
      sku: 'conditional',
      refunds: 'conditional',
      customerService: 'unverified'
    },
    customerServiceNote: '未确认公开完整客服会话接口，实际能力以应用控制台和接口探测为准。',
    setupProfile: platformSetupProfiles.pinduoduo
  },
  {
    code: 'xiaohongshu',
    label: '小红书',
    capabilities: { ...supportedTradeCapabilities, refunds: 'unverified', customerService: 'unverified' },
    customerServiceNote: '公开 ARK 文档未确认普通客服会话或完整售后接口，未验读前保持关闭。',
    setupProfile: platformSetupProfiles.xiaohongshu
  }
];

const platformCodes = new Set<PlatformCode>(platformCatalog.map((platform) => platform.code));
const authModes = new Set<AuthMode>(['official_oauth', 'self_developed', 'service_provider', 'file_fallback']);
const supportedManualAuthModes = new Set<AuthMode>(['official_oauth', 'self_developed']);
const platformCreateAuthModes: Record<PlatformCode, ReadonlySet<AuthMode>> = {
  taobao: new Set(['official_oauth']),
  tmall: new Set(['self_developed']),
  jd: new Set(['official_oauth']),
  douyin: new Set(['self_developed']),
  weixin_shop: new Set(['self_developed']),
  pinduoduo: new Set(['official_oauth']),
  xiaohongshu: new Set(['self_developed'])
};
const platformReadableAuthModes: Record<PlatformCode, ReadonlySet<AuthMode>> = {
  // Earlier versions accepted both implemented labels for every platform.
  // Keep those persisted drafts readable and resumable; only new creation is
  // constrained to the platform-specific mode above.
  taobao: supportedManualAuthModes,
  tmall: supportedManualAuthModes,
  jd: supportedManualAuthModes,
  douyin: supportedManualAuthModes,
  weixin_shop: supportedManualAuthModes,
  pinduoduo: supportedManualAuthModes,
  xiaohongshu: supportedManualAuthModes
};
const connectorDraftFields = new Set(['platform', 'displayName', 'authMode']);
const forbiddenSecretKeys = /secret|token|password|credential|private.?key/i;
const manualAuthorizationSteps = new Set<AuthorizationStepKey>([
  'eligibility_confirmed',
  'application_created',
  'permissions_requested'
]);
const setupDraftStepStatuses = new Set<SetupDraftStepStatus>([
  'not_started',
  'in_progress',
  'waiting_review',
  'blocked'
]);
const setupDraftFields = new Set(['currentStep', 'checkedItemIds', 'stepStatuses', 'revision']);
const fixedMaskedValue = '••••••••';

function authorizationDefinition(platform: PlatformCode, authMode: AuthMode) {
  if (!supportedManualAuthModes.has(authMode)) {
    throw new IntegrationConnectorError(
      'INTEGRATION_AUTH_MODE_NOT_IMPLEMENTED',
      409,
      '当前版本仅支持官方 OAuth / 店铺授权和商家自研应用；服务商与文件补充需要单独配置真实契约。'
    );
  }
  if (!platformReadableAuthModes[platform].has(authMode)) {
    throw new IntegrationConnectorError(
      'INTEGRATION_AUTH_MODE_PLATFORM_MISMATCH',
      409,
      '此接入方式不适用于当前平台；请按平台配置指引新建连接。'
    );
  }
  return platformSetupProfiles[platform];
}

export class IntegrationConnectorError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function parseData(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function optionalText(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function stepKeys(profile: PlatformSetupProfile) {
  return profile.steps.map((step) => step.key);
}

function checklistIds(profile: PlatformSetupProfile) {
  return new Set(profile.steps.flatMap((step) => step.checklist.map((item) => item.id)));
}

function defaultSetupDraft(profile: PlatformSetupProfile): ConnectorSetupDraft {
  const stepStatuses = Object.fromEntries(
    stepKeys(profile).map((step) => [step, 'not_started'])
  ) as Record<AuthorizationStepKey, SetupDraftStepStatus>;
  return {
    version: 1,
    currentStep: profile.steps[0].key,
    checkedItemIds: [],
    stepStatuses,
    revision: 0,
    lastSavedAt: null
  };
}

/** Read legacy connector JSON safely without making the old record unusable. */
function normalizeSetupDraft(profile: PlatformSetupProfile, data: Record<string, unknown>): ConnectorSetupDraft {
  const fallback = defaultSetupDraft(profile);
  const raw = data.setupDraft;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const source = raw as Record<string, unknown>;
  const keys = new Set(stepKeys(profile));
  const allowedChecklistIds = checklistIds(profile);
  const statuses = { ...fallback.stepStatuses };
  if (source.stepStatuses && typeof source.stepStatuses === 'object' && !Array.isArray(source.stepStatuses)) {
    for (const [key, value] of Object.entries(source.stepStatuses as Record<string, unknown>)) {
      if (keys.has(key as AuthorizationStepKey) && typeof value === 'string' && setupDraftStepStatuses.has(value as SetupDraftStepStatus)) {
        statuses[key as AuthorizationStepKey] = value as SetupDraftStepStatus;
      }
    }
  }
  const checkedItemIds = Array.isArray(source.checkedItemIds)
    ? [...new Set(source.checkedItemIds.filter((value): value is string => typeof value === 'string' && allowedChecklistIds.has(value)))].slice(0, 128)
    : [];
  const currentStep = typeof source.currentStep === 'string' && keys.has(source.currentStep as AuthorizationStepKey)
    ? source.currentStep as AuthorizationStepKey
    : fallback.currentStep;
  return {
    version: 1,
    currentStep,
    checkedItemIds,
    stepStatuses: statuses,
    revision: Number.isSafeInteger(source.revision) && Number(source.revision) >= 0 ? Number(source.revision) : 0,
    lastSavedAt: optionalText(source.lastSavedAt)
  };
}

function setupProgress(profile: PlatformSetupProfile, data: Record<string, unknown>) {
  const draft = normalizeSetupDraft(profile, data);
  return {
    currentStep: draft.currentStep,
    checkedItemCount: draft.checkedItemIds.length,
    totalChecklistItemCount: profile.steps.reduce((count, step) => count + step.checklist.length, 0),
    lastSavedAt: draft.lastSavedAt
  };
}

function connectorFromRow(row: ConnectorRow): IntegrationConnector {
  const data = parseData(row.data_json);
  const profile = platformSetupProfiles[row.platform_code];
  const credentialSchemaCurrent = data.credentialSchemaVersion === profile.credentialSchemaVersion;
  return {
    id: row.id,
    platform: row.platform_code,
    displayName: row.display_name,
    authMode: row.auth_mode,
    status: row.status,
    health: data.health === 'healthy' || data.health === 'delayed' || data.health === 'failed' ? data.health : 'not_started',
    shopCount: typeof data.shopCount === 'number' && data.shopCount >= 0 ? data.shopCount : 0,
    authorizedAt: optionalText(data.authorizedAt),
    lastSuccessfulSyncAt: optionalText(data.lastSuccessfulSyncAt),
    credentialConfigured: data.credentialConfigured === true && credentialSchemaCurrent,
    setupProgress: setupProgress(profile, data),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function listIntegrationConnectors(db: StagingDatabase): Promise<IntegrationConnector[]> {
  const rows = await queryRows<ConnectorRow>(
    db,
    `SELECT id, platform_code, display_name, auth_mode, status, data_json, created_at, updated_at
     FROM integration_connectors
     ORDER BY created_at, id`
  );
  return rows.map(connectorFromRow);
}

function platformStatus(connectors: IntegrationConnector[]) {
  if (connectors.length === 0) return 'unconfigured' as const;
  const priority: ConnectorStatus[] = ['reauth_required', 'expiring', 'degraded', 'active', 'authorizing', 'draft', 'paused'];
  return priority.find((status) => connectors.some((connector) => connector.status === status)) ?? connectors[0].status;
}

function platformHealth(connectors: IntegrationConnector[]): ConnectorHealth {
  if (connectors.some((connector) => connector.health === 'failed')) return 'failed';
  if (connectors.some((connector) => connector.health === 'delayed')) return 'delayed';
  if (connectors.some((connector) => connector.health === 'healthy')) return 'healthy';
  return 'not_started';
}

export async function listIntegrationPlatforms(db: StagingDatabase): Promise<PlatformCatalogItem[]> {
  const connectors = await listIntegrationConnectors(db);
  return platformCatalog.map((platform) => {
    const platformConnectors = connectors.filter((connector) => connector.platform === platform.code);
    const lastSuccessfulSyncAt = platformConnectors
      .map((connector) => connector.lastSuccessfulSyncAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null;
    return {
      ...platform,
      connectionCount: platformConnectors.length,
      shopCount: platformConnectors.reduce((sum, connector) => sum + connector.shopCount, 0),
      status: platformStatus(platformConnectors),
      health: platformHealth(platformConnectors),
      lastSuccessfulSyncAt
    };
  });
}

export async function createIntegrationConnector(
  db: StagingDatabase,
  input: Record<string, unknown>,
  operator: string
): Promise<IntegrationConnector> {
  const unexpectedFields = Object.keys(input).filter((key) => !connectorDraftFields.has(key));
  if (unexpectedFields.length > 0) {
    const containsSecretField = unexpectedFields.some((key) => forbiddenSecretKeys.test(key));
    throw new IntegrationConnectorError(
      containsSecretField ? 'INTEGRATION_SECRET_ENDPOINT_REQUIRED' : 'INTEGRATION_CONNECTOR_FIELDS_INVALID',
      400,
      containsSecretField
        ? '连接草稿接口不接收密钥；请在后续授权步骤中单独提交。'
        : '连接草稿包含不支持的字段。'
    );
  }
  const platform = optionalText(input.platform) as PlatformCode | null;
  if (!platform || !platformCodes.has(platform)) {
    throw new IntegrationConnectorError('INTEGRATION_PLATFORM_UNSUPPORTED', 400, '不支持该电商平台。');
  }
  const displayName = optionalText(input.displayName);
  if (!displayName || displayName.length < 2 || displayName.length > 80) {
    throw new IntegrationConnectorError('INTEGRATION_DISPLAY_NAME_INVALID', 400, '连接名称长度必须为 2 到 80 个字符。');
  }
  const authMode = optionalText(input.authMode) as AuthMode | null;
  if (!authMode || !authModes.has(authMode)) {
    throw new IntegrationConnectorError('INTEGRATION_AUTH_MODE_INVALID', 400, '请选择有效的接入方式。');
  }
  if (!supportedManualAuthModes.has(authMode)) {
    throw new IntegrationConnectorError(
      'INTEGRATION_AUTH_MODE_NOT_IMPLEMENTED',
      400,
      '当前版本仅支持官方 OAuth / 店铺授权和商家自研应用。'
    );
  }
  if (!platformCreateAuthModes[platform].has(authMode)) {
    throw new IntegrationConnectorError(
      'INTEGRATION_AUTH_MODE_PLATFORM_MISMATCH',
      400,
      '所选接入方式与当前平台的配置指引不一致。'
    );
  }
  const profile = authorizationDefinition(platform, authMode);
  const id = `CONN-${randomUUID()}`;
  const now = new Date().toISOString();
  const setupDraft = defaultSetupDraft(profile);
  const data: IntegrationConnector = {
    id,
    platform,
    displayName,
    authMode,
    status: 'draft',
    health: 'not_started',
    shopCount: 0,
    authorizedAt: null,
    lastSuccessfulSyncAt: null,
    credentialConfigured: false,
    setupProgress: setupProgress(profile, { setupDraft }),
    createdAt: now,
    updatedAt: now
  };

  await db.transaction(async (transaction) => {
    await transaction.query(
      `INSERT INTO integration_connectors
       (id, platform_code, display_name, auth_mode, status, data_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'draft', $5, $6, $6)`,
      [id, platform, displayName, authMode, JSON.stringify({ ...data, setupDraft }), now]
    );
    const capabilities = platformCatalog.find((item) => item.code === platform)!.capabilities;
    for (const [capability, state] of Object.entries(capabilities)) {
      await transaction.query(
        `INSERT INTO integration_capability_snapshots
         (id, connector_id, platform_code, capability, state, data_json, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          `CAP-${randomUUID()}`,
          id,
          platform,
          capability,
          state,
          JSON.stringify({ source: 'platform_catalog', checkedAt: now }),
          now
        ]
      );
    }
    await insertAuditLog(db, operator, '创建平台连接草稿', displayName, { connectorId: id, platform, authMode });
  });

  return data;
}

interface CredentialRow {
  created_at: string;
  key_version: string;
}

async function requireConnector(db: StagingDatabase, connectorId: string) {
  const rows = await queryRows<ConnectorRow>(
    db,
    `SELECT id, platform_code, display_name, auth_mode, status, data_json, created_at, updated_at
     FROM integration_connectors
     WHERE id = $1`,
    [connectorId]
  );
  const row = rows[0];
  if (!row) {
    throw new IntegrationConnectorError('INTEGRATION_CONNECTOR_NOT_FOUND', 404, '平台连接不存在。');
  }
  return { row, connector: connectorFromRow(row), data: parseData(row.data_json) };
}

function authorizationSteps(
  profile: PlatformSetupProfile,
  data: Record<string, unknown>,
  credentialConfigured: boolean,
  shopAuthorized: boolean
) {
  const setupDraft = normalizeSetupDraft(profile, data);
  const completed = new Set(
    Array.isArray(data.completedAuthorizationSteps)
      ? data.completedAuthorizationSteps.filter((value): value is AuthorizationStepKey => typeof value === 'string')
      : []
  );
  return profile.steps.map((step) => {
    const complete =
      step.key === 'credentials_saved'
        ? credentialConfigured
        : step.key === 'shop_authorized'
          ? shopAuthorized
          : step.completionMode === 'manual'
            && completed.has(step.key)
            && step.checklist
              .filter((item) => item.required)
              .every((item) => setupDraft.checkedItemIds.includes(item.id));
    return {
      ...step,
      status: complete ? 'completed' as const : 'pending' as const
    };
  });
}

export async function getConnectorAuthorization(db: StagingDatabase, connectorId: string) {
  const { connector, data } = await requireConnector(db, connectorId);
  const latestCredentials = await queryRows<CredentialRow>(
    db,
    `SELECT created_at, key_version
     FROM integration_credentials
     WHERE connector_id = $1 AND status = 'active'
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [connectorId]
  );
  const latest = latestCredentials[0];
  const definition = authorizationDefinition(connector.platform, connector.authMode);
  const credentialSchemaCurrent =
    Boolean(latest) && data.credentialSchemaVersion === definition.credentialSchemaVersion;
  return {
    connector,
    platform: {
      code: connector.platform,
      label: platformCatalog.find((item) => item.code === connector.platform)!.label,
      portalName: definition.portalName
    },
    setupProfile: definition,
    credentialFields: definition.credentialFields,
    permissionGroups: definition.permissionGroups,
    credential: {
      configured: credentialSchemaCurrent,
      legacyConfigured: Boolean(latest) && !credentialSchemaCurrent,
      maskedValue: latest ? fixedMaskedValue : null,
      updatedAt: latest?.created_at ?? null,
      schemaVersion: definition.credentialSchemaVersion
    },
    setupDraft: normalizeSetupDraft(definition, data),
    steps: authorizationSteps(definition, data, credentialSchemaCurrent, connector.status === 'active')
  };
}

function validateCredentialFields(platform: PlatformCode, authMode: AuthMode, input: Record<string, unknown>) {
  const topLevelFields = Object.keys(input);
  if (topLevelFields.length !== 1 || topLevelFields[0] !== 'fields') {
    throw new IntegrationConnectorError('INTEGRATION_CREDENTIAL_FIELDS_INVALID', 400, '凭证请求字段无效。');
  }
  const submitted = input.fields;
  if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) {
    throw new IntegrationConnectorError('INTEGRATION_CREDENTIAL_FIELDS_INVALID', 400, '请填写完整的平台应用凭证。');
  }
  const definition = authorizationDefinition(platform, authMode);
  const expectedKeys = definition.credentialFields.map((item) => item.key);
  const requiredKeys = definition.credentialFields.filter((item) => item.required).map((item) => item.key);
  const actualKeys = Object.keys(submitted).sort();
  if (
    actualKeys.some((key) => !expectedKeys.includes(key))
    || requiredKeys.some((key) => !actualKeys.includes(key))
  ) {
    throw new IntegrationConnectorError('INTEGRATION_CREDENTIAL_FIELDS_INVALID', 400, '请填写当前平台要求的全部凭证字段。');
  }
  const fields: Record<string, string> = {};
  for (const key of actualKeys) {
    const value = (submitted as Record<string, unknown>)[key];
    if (typeof value !== 'string' || value.trim().length < 2 || value.length > 512) {
      throw new IntegrationConnectorError('INTEGRATION_CREDENTIAL_FIELDS_INVALID', 400, '平台应用凭证格式无效。');
    }
    const trimmedValue = value.trim();
    const fieldDefinition = definition.credentialFields.find((item) => item.key === key);
    if (fieldDefinition?.validation && !new RegExp(fieldDefinition.validation.pattern).test(value)) {
      throw new IntegrationConnectorError(
        'INTEGRATION_CREDENTIAL_FIELDS_INVALID',
        400,
        fieldDefinition.validation.message
      );
    }
    fields[key] = trimmedValue;
  }
  if (platform === 'jd' && Boolean(fields.appKey) !== Boolean(fields.appSecret)) {
    throw new IntegrationConnectorError(
      'INTEGRATION_CREDENTIAL_FIELDS_INVALID',
      400,
      '京东 App Key 与 App Secret 仅在平台实际签发时成对填写。'
    );
  }
  return fields;
}

export async function saveConnectorCredentials(
  db: StagingDatabase,
  connectorId: string,
  input: Record<string, unknown>,
  operator: string,
  encryptionKey: Uint8Array
) {
  const { connector } = await requireConnector(db, connectorId);
  const definition = authorizationDefinition(connector.platform, connector.authMode);
  const fields = validateCredentialFields(connector.platform, connector.authMode, input);
  const encrypted = encryptCredentialPayload(fields, encryptionKey, connectorId);
  const id = `CRED-${randomUUID()}`;
  const now = new Date().toISOString();
  await db.transaction(async (transaction) => {
    await transaction.query(
      'SELECT id FROM integration_connectors WHERE id = $1 FOR UPDATE',
      [connectorId]
    );
    await transaction.query(
      `UPDATE integration_credentials
       SET status = 'superseded', updated_at = $1
       WHERE connector_id = $2 AND credential_kind = 'application' AND status = 'active'`,
      [now, connectorId]
    );
    await transaction.query(
      `INSERT INTO integration_credentials
       (id, connector_id, credential_kind, encrypted_payload, key_version, status, created_at, updated_at)
       VALUES ($1, $2, 'application', $3, $4, 'active', $5, $5)`,
      [id, connectorId, encrypted.encryptedPayload, encrypted.keyVersion, now]
    );
    await transaction.query(
      `UPDATE integration_connectors
       SET status = 'authorizing',
           data_json = data_json || $1::jsonb,
           updated_at = $2
       WHERE id = $3`,
      [
        JSON.stringify({
          credentialConfigured: true,
          credentialSchemaVersion: definition.credentialSchemaVersion
        }),
        now,
        connectorId
      ]
    );
    await insertAuditLog(db, operator, '保存平台授权凭证', connector.displayName, {
      connectorId,
      platform: connector.platform,
      credentialKind: 'application',
      fieldNames: Object.keys(fields)
    });
  });
  return {
    configured: true,
    maskedValue: fixedMaskedValue,
    updatedAt: now,
    keyVersion: encrypted.keyVersion
  };
}

function validateSetupDraftInput(profile: PlatformSetupProfile, input: Record<string, unknown>) {
  const fields = Object.keys(input);
  const unexpected = fields.filter((field) => !setupDraftFields.has(field));
  if (unexpected.length > 0) {
    throw new IntegrationConnectorError(
      unexpected.some((field) => forbiddenSecretKeys.test(field))
        ? 'INTEGRATION_SECRET_ENDPOINT_REQUIRED'
        : 'INTEGRATION_SETUP_DRAFT_INVALID',
      400,
      unexpected.some((field) => forbiddenSecretKeys.test(field))
        ? '接入草稿不接收密钥、令牌或其他敏感字段。'
        : '接入草稿包含不支持的字段。'
    );
  }
  if (fields.length !== setupDraftFields.size || [...setupDraftFields].some((field) => !(field in input))) {
    throw new IntegrationConnectorError('INTEGRATION_SETUP_DRAFT_INVALID', 400, '请提交完整的接入草稿进度。');
  }
  const keys = new Set(stepKeys(profile));
  const currentStep = input.currentStep;
  if (typeof currentStep !== 'string' || !keys.has(currentStep as AuthorizationStepKey)) {
    throw new IntegrationConnectorError('INTEGRATION_SETUP_DRAFT_INVALID', 400, '当前接入步骤无效。');
  }
  if (!Array.isArray(input.checkedItemIds) || input.checkedItemIds.length > 128 || input.checkedItemIds.some((value) => typeof value !== 'string')) {
    throw new IntegrationConnectorError('INTEGRATION_SETUP_DRAFT_INVALID', 400, '草稿检查项格式无效。');
  }
  const allowedChecklistIds = checklistIds(profile);
  const checkedItemIds = input.checkedItemIds as string[];
  if (new Set(checkedItemIds).size !== checkedItemIds.length || checkedItemIds.some((value) => !allowedChecklistIds.has(value))) {
    throw new IntegrationConnectorError('INTEGRATION_SETUP_DRAFT_INVALID', 400, '草稿检查项不属于当前平台接入流程。');
  }
  const rawStatuses = input.stepStatuses;
  if (!rawStatuses || typeof rawStatuses !== 'object' || Array.isArray(rawStatuses)) {
    throw new IntegrationConnectorError('INTEGRATION_SETUP_DRAFT_INVALID', 400, '草稿步骤状态格式无效。');
  }
  const statusEntries = Object.entries(rawStatuses as Record<string, unknown>);
  if (statusEntries.length !== keys.size || statusEntries.some(([key, value]) => !keys.has(key as AuthorizationStepKey) || typeof value !== 'string' || !setupDraftStepStatuses.has(value as SetupDraftStepStatus))) {
    throw new IntegrationConnectorError('INTEGRATION_SETUP_DRAFT_INVALID', 400, '草稿步骤状态不属于当前平台接入流程。');
  }
  if (!Number.isSafeInteger(input.revision) || (input.revision as number) < 0) {
    throw new IntegrationConnectorError('INTEGRATION_SETUP_DRAFT_INVALID', 400, '草稿版本号无效。');
  }
  return {
    currentStep: currentStep as AuthorizationStepKey,
    checkedItemIds,
    stepStatuses: Object.fromEntries(statusEntries) as Record<AuthorizationStepKey, SetupDraftStepStatus>,
    revision: input.revision as number
  };
}

/**
 * Persist only non-sensitive onboarding progress.  A revision check prevents a
 * later browser tab from silently replacing a colleague's more recent draft.
 */
export async function saveConnectorSetupDraft(
  db: StagingDatabase,
  connectorId: string,
  input: Record<string, unknown>,
  operator: string
) {
  const now = new Date().toISOString();
  await db.transaction(async (transaction) => {
    const locked = await transaction.query<ConnectorRow>(
      `SELECT id, platform_code, display_name, auth_mode, status, data_json, created_at, updated_at
       FROM integration_connectors
       WHERE id = $1
       FOR UPDATE`,
      [connectorId]
    );
    const row = locked.rows[0];
    if (!row) {
      throw new IntegrationConnectorError('INTEGRATION_CONNECTOR_NOT_FOUND', 404, '平台连接不存在。');
    }
    const profile = authorizationDefinition(row.platform_code, row.auth_mode);
    const draftInput = validateSetupDraftInput(profile, input);
    const data = parseData(row.data_json);
    const current = normalizeSetupDraft(profile, data);
    if (draftInput.revision !== current.revision) {
      throw new IntegrationConnectorError('INTEGRATION_SETUP_DRAFT_STALE', 409, '这份接入草稿已被其他窗口更新，请刷新后继续。');
    }
    const completed = new Set(
      Array.isArray(data.completedAuthorizationSteps)
        ? data.completedAuthorizationSteps.filter((value): value is AuthorizationStepKey => typeof value === 'string')
        : []
    );
    const inconsistentCompletedStep = profile.steps.find((step) =>
      step.completionMode === 'manual'
      && completed.has(step.key)
      && step.checklist
        .filter((item) => item.required)
        .every((item) => current.checkedItemIds.includes(item.id))
      && step.checklist
        .filter((item) => item.required)
        .some((item) => !draftInput.checkedItemIds.includes(item.id))
    );
    if (inconsistentCompletedStep) {
      throw new IntegrationConnectorError(
        'INTEGRATION_SETUP_DRAFT_COMPLETED_STEP_INCONSISTENT',
        400,
        `“${inconsistentCompletedStep.label}”已完成人工确认；请先撤销人工确认，再修改必需检查项。`
      );
    }
    const setupDraft: ConnectorSetupDraft = {
      version: 1,
      currentStep: draftInput.currentStep,
      checkedItemIds: draftInput.checkedItemIds,
      stepStatuses: draftInput.stepStatuses,
      revision: current.revision + 1,
      lastSavedAt: now
    };
    await transaction.query(
      `UPDATE integration_connectors
       SET data_json = data_json || $1::jsonb, updated_at = $2
       WHERE id = $3`,
      [JSON.stringify({ setupDraft }), now, connectorId]
    );
    await insertAuditLog(db, operator, '保存平台接入草稿', row.display_name, {
      connectorId,
      platform: row.platform_code,
      currentStep: setupDraft.currentStep,
      checkedItemCount: setupDraft.checkedItemIds.length,
      stepStatuses: setupDraft.stepStatuses
    });
  });
  return getConnectorAuthorization(db, connectorId);
}

export async function updateConnectorAuthorizationStep(
  db: StagingDatabase,
  connectorId: string,
  input: Record<string, unknown>,
  operator: string
) {
  const topLevelFields = Object.keys(input).sort();
  if (topLevelFields.join(',') !== 'completed,step') {
    throw new IntegrationConnectorError('INTEGRATION_AUTHORIZATION_STEP_INVALID', 400, '授权步骤请求字段无效。');
  }
  const step = optionalText(input.step) as AuthorizationStepKey | null;
  if (!step || !manualAuthorizationSteps.has(step) || typeof input.completed !== 'boolean') {
    throw new IntegrationConnectorError('INTEGRATION_AUTHORIZATION_STEP_INVALID', 400, '只能更新允许人工确认的授权步骤。');
  }
  const now = new Date().toISOString();
  await db.transaction(async (transaction) => {
    const locked = await transaction.query<ConnectorRow>(
      `SELECT id, platform_code, display_name, auth_mode, status, data_json, created_at, updated_at
       FROM integration_connectors
       WHERE id = $1
       FOR UPDATE`,
      [connectorId]
    );
    const row = locked.rows[0];
    if (!row) {
      throw new IntegrationConnectorError('INTEGRATION_CONNECTOR_NOT_FOUND', 404, '平台连接不存在。');
    }
    const connector = connectorFromRow(row);
    const data = parseData(row.data_json);
    const profile = authorizationDefinition(connector.platform, connector.authMode);
    const setupDraft = normalizeSetupDraft(profile, data);
    if (input.completed) {
      const requiredChecklistIds = profile.steps.find((item) => item.key === step)!.checklist
        .filter((item) => item.required)
        .map((item) => item.id);
      if (requiredChecklistIds.some((item) => !setupDraft.checkedItemIds.includes(item))) {
        throw new IntegrationConnectorError(
          'INTEGRATION_AUTHORIZATION_STEP_CHECKLIST_INCOMPLETE',
          400,
          '请先完成此步骤要求的检查项，再标记为已完成。'
        );
      }
    }
    const completed = new Set(
      Array.isArray(data.completedAuthorizationSteps)
        ? data.completedAuthorizationSteps.filter((value): value is string => typeof value === 'string')
        : []
    );
    if (input.completed) completed.add(step);
    else completed.delete(step);
    await transaction.query(
      `UPDATE integration_connectors
       SET data_json = data_json || $1::jsonb, updated_at = $2
       WHERE id = $3`,
      [JSON.stringify({ completedAuthorizationSteps: [...completed] }), now, connectorId]
    );
    await insertAuditLog(db, operator, '更新平台人工授权步骤', connector.displayName, {
      connectorId,
      platform: connector.platform,
      step,
      completed: input.completed
    });
  });
  return getConnectorAuthorization(db, connectorId);
}
