import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import { queryRows, type StagingDatabase } from '../../db/connection.js';
import { encryptCredentialPayload } from './credentialVault.js';

export type PlatformCode =
  | 'taobao'
  | 'tmall'
  | 'jd'
  | 'douyin'
  | 'weixin_shop'
  | 'pinduoduo'
  | 'xiaohongshu';

export type CapabilityState = 'supported' | 'conditional' | 'webhook_only' | 'file_fallback' | 'unavailable';
export type ConnectorStatus = 'draft' | 'authorizing' | 'active' | 'expiring' | 'reauth_required' | 'degraded' | 'paused';
export type ConnectorHealth = 'not_started' | 'healthy' | 'delayed' | 'failed';
export type AuthMode = 'official_oauth' | 'self_developed' | 'service_provider' | 'file_fallback';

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
  createdAt: string;
  updatedAt: string;
}

export type AuthorizationStepKey =
  | 'application_created'
  | 'credentials_saved'
  | 'permissions_requested'
  | 'callback_configured'
  | 'shop_authorized';

export interface CredentialFieldDefinition {
  key: string;
  label: string;
  secret: boolean;
  placeholder: string;
  help: string;
}

export interface PermissionGroupDefinition {
  key: string;
  label: string;
  requirement: 'required' | 'conditional';
  note: string;
}

interface PlatformAuthorizationDefinition {
  portalName: string;
  credentialFields: CredentialFieldDefinition[];
  permissionGroups: PermissionGroupDefinition[];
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
    customerServiceNote: '千牛客服或服务工单需要单独申请权限，不保证完整历史会话。'
  },
  {
    code: 'tmall',
    label: '天猫',
    capabilities: { ...supportedTradeCapabilities, customerService: 'conditional' },
    customerServiceNote: '与淘宝共用阿里开放平台适配器，客服能力仍需单独验权。'
  },
  {
    code: 'jd',
    label: '京东',
    capabilities: { ...supportedTradeCapabilities, customerService: 'conditional' },
    customerServiceNote: '咚咚和客服工单按应用权限开放，连接后逐项检测。'
  },
  {
    code: 'douyin',
    label: '抖音店铺',
    capabilities: { ...supportedTradeCapabilities, customerService: 'conditional' },
    customerServiceNote: '飞鸽工具、工单和日志能力分开授权，完整会话不是基础权限。'
  },
  {
    code: 'weixin_shop',
    label: '微信视频号',
    capabilities: { ...supportedTradeCapabilities, customerService: 'webhook_only' },
    customerServiceNote: '自研客服切换后从回调开始采集，历史工作台会话不可回溯。'
  },
  {
    code: 'pinduoduo',
    label: '拼多多',
    capabilities: { ...supportedTradeCapabilities, customerService: 'file_fallback' },
    customerServiceNote: '未确认公开完整客服会话接口，保留合规服务商或问题摘要导入。'
  },
  {
    code: 'xiaohongshu',
    label: '小红书',
    capabilities: { ...supportedTradeCapabilities, customerService: 'conditional' },
    customerServiceNote: '标准电商权限不默认包含完整客服会话，需要额外授权或服务商。'
  }
];

const platformCodes = new Set<PlatformCode>(platformCatalog.map((platform) => platform.code));
const authModes = new Set<AuthMode>(['official_oauth', 'self_developed', 'service_provider', 'file_fallback']);
const supportedManualAuthModes = new Set<AuthMode>(['official_oauth', 'self_developed']);
const connectorDraftFields = new Set(['platform', 'displayName', 'authMode']);
const forbiddenSecretKeys = /secret|token|password|credential|private.?key/i;
const manualAuthorizationSteps = new Set<AuthorizationStepKey>([
  'application_created',
  'permissions_requested',
  'callback_configured'
]);
const fixedMaskedValue = '••••••••';

const commonPermissionGroups: PermissionGroupDefinition[] = [
  { key: 'trade', label: '订单与交易', requirement: 'required', note: '用于订单、支付状态和每日销售变化同步。' },
  { key: 'product', label: '商品与 SKU', requirement: 'required', note: '用于商品、规格、上下架和库存标识同步。' },
  { key: 'refund', label: '退款与售后', requirement: 'required', note: '用于退款单、退货退款和售后状态同步。' },
  { key: 'customer_service', label: '客服与客户疑问', requirement: 'conditional', note: '需平台额外开放、回调或合规服务商支持；不会把条件能力显示为已完成。' }
];

function field(key: string, label: string, secret: boolean, help: string): CredentialFieldDefinition {
  return { key, label, secret, placeholder: `请输入 ${label}`, help };
}

const platformAuthorizationDefinitions: Record<PlatformCode, PlatformAuthorizationDefinition> = {
  taobao: {
    portalName: '淘宝开放平台',
    credentialFields: [
      field('appKey', 'App Key', false, '在淘宝开放平台应用详情中获取。'),
      field('appSecret', 'App Secret', true, '仅通过安全接口保存，保存后不再回显。')
    ],
    permissionGroups: commonPermissionGroups
  },
  tmall: {
    portalName: '淘宝开放平台',
    credentialFields: [
      field('appKey', 'App Key', false, '天猫店铺与淘宝共用阿里开放平台应用配置。'),
      field('appSecret', 'App Secret', true, '仅通过安全接口保存，保存后不再回显。')
    ],
    permissionGroups: commonPermissionGroups
  },
  jd: {
    portalName: '京东开放平台',
    credentialFields: [
      field('appKey', 'App Key', false, '在京东开放平台应用管理中获取。'),
      field('appSecret', 'App Secret', true, '仅通过安全接口保存，保存后不再回显。')
    ],
    permissionGroups: commonPermissionGroups
  },
  douyin: {
    portalName: '抖店开放平台',
    credentialFields: [
      field('appId', 'App ID', false, '在抖店开放平台应用详情中获取。'),
      field('appSecret', 'App Secret', true, '仅通过安全接口保存，保存后不再回显。')
    ],
    permissionGroups: commonPermissionGroups
  },
  weixin_shop: {
    portalName: '微信视频号小店开放平台',
    credentialFields: [
      field('appId', 'App ID', false, '填写已获视频号小店能力的应用标识。'),
      field('appSecret', 'App Secret', true, '仅通过安全接口保存，保存后不再回显。'),
      field('verificationToken', '回调 Token', true, '用于验证平台回调请求。'),
      field('encodingAesKey', 'EncodingAESKey', true, '用于解密平台加密回调。')
    ],
    permissionGroups: commonPermissionGroups
  },
  pinduoduo: {
    portalName: '拼多多开放平台',
    credentialFields: [
      field('clientId', 'Client ID', false, '在拼多多开放平台应用详情中获取。'),
      field('clientSecret', 'Client Secret', true, '仅通过安全接口保存，保存后不再回显。')
    ],
    permissionGroups: commonPermissionGroups
  },
  xiaohongshu: {
    portalName: '小红书开放平台',
    credentialFields: [
      field('appKey', 'App Key', false, '在小红书开放平台应用详情中获取。'),
      field('appSecret', 'App Secret', true, '仅通过安全接口保存，保存后不再回显。')
    ],
    permissionGroups: commonPermissionGroups
  }
};

function authorizationDefinition(platform: PlatformCode, authMode: AuthMode) {
  if (!supportedManualAuthModes.has(authMode)) {
    throw new IntegrationConnectorError(
      'INTEGRATION_AUTH_MODE_NOT_IMPLEMENTED',
      409,
      '当前版本仅支持官方 OAuth / 店铺授权和商家自研应用；服务商与文件补充需要单独配置真实契约。'
    );
  }
  return platformAuthorizationDefinitions[platform];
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

function connectorFromRow(row: ConnectorRow): IntegrationConnector {
  const data = parseData(row.data_json);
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
    credentialConfigured: data.credentialConfigured === true,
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

  const id = `CONN-${randomUUID()}`;
  const now = new Date().toISOString();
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
    createdAt: now,
    updatedAt: now
  };

  await db.transaction(async (transaction) => {
    await transaction.query(
      `INSERT INTO integration_connectors
       (id, platform_code, display_name, auth_mode, status, data_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'draft', $5, $6, $6)`,
      [id, platform, displayName, authMode, JSON.stringify(data), now]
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
  data: Record<string, unknown>,
  credentialConfigured: boolean,
  shopAuthorized: boolean
) {
  const completed = new Set(
    Array.isArray(data.completedAuthorizationSteps)
      ? data.completedAuthorizationSteps.filter((value): value is AuthorizationStepKey => typeof value === 'string')
      : []
  );
  const definitions: Array<{
    key: AuthorizationStepKey;
    label: string;
    description: string;
    completionMode: 'manual' | 'system' | 'adapter';
    complete: boolean;
  }> = [
    { key: 'application_created', label: '创建平台应用', description: '在平台开放后台创建或选择应用，并确认应用主体。', completionMode: 'manual', complete: completed.has('application_created') },
    { key: 'credentials_saved', label: '安全保存应用凭证', description: '把应用标识和密钥保存到 Cogentia 加密凭证库。', completionMode: 'system', complete: credentialConfigured },
    { key: 'permissions_requested', label: '申请数据权限', description: '在平台后台申请订单、商品、退款及可用的客服权限。', completionMode: 'manual', complete: completed.has('permissions_requested') },
    { key: 'callback_configured', label: '配置平台回调', description: '在平台后台填写 Cogentia 回调地址；适配器开放后系统会自动验签。', completionMode: 'manual', complete: completed.has('callback_configured') },
    { key: 'shop_authorized', label: '授权店铺', description: '由平台适配器验证真实授权结果，不能手工标记为已授权。', completionMode: 'adapter', complete: shopAuthorized }
  ];
  return definitions.map(({ complete, ...step }) => ({
    ...step,
    status: complete ? 'completed' as const : 'pending' as const
  }));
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
  return {
    connector,
    platform: {
      code: connector.platform,
      label: platformCatalog.find((item) => item.code === connector.platform)!.label,
      portalName: definition.portalName
    },
    credentialFields: definition.credentialFields,
    permissionGroups: definition.permissionGroups,
    credential: {
      configured: Boolean(latest),
      maskedValue: latest ? fixedMaskedValue : null,
      updatedAt: latest?.created_at ?? null
    },
    steps: authorizationSteps(data, Boolean(latest), connector.status === 'active')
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
  const expectedKeys = definition.credentialFields.map((item) => item.key).sort();
  const actualKeys = Object.keys(submitted).sort();
  if (expectedKeys.length !== actualKeys.length || expectedKeys.some((key, index) => key !== actualKeys[index])) {
    throw new IntegrationConnectorError('INTEGRATION_CREDENTIAL_FIELDS_INVALID', 400, '请填写当前平台要求的全部凭证字段。');
  }
  const fields: Record<string, string> = {};
  for (const key of expectedKeys) {
    const value = (submitted as Record<string, unknown>)[key];
    if (typeof value !== 'string' || value.trim().length < 2 || value.length > 512) {
      throw new IntegrationConnectorError('INTEGRATION_CREDENTIAL_FIELDS_INVALID', 400, '平台应用凭证格式无效。');
    }
    fields[key] = value.trim();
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
      [JSON.stringify({ credentialConfigured: true }), now, connectorId]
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
