import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import { queryOne, queryRows, type PostgresExecutor, type StagingDatabase } from '../db/connection.js';
import { encryptCredentialPayload } from './integrations/credentialVault.js';

export class ContentManagementError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message); }
}

export type ContentMetricsPermission = { canViewMetrics: boolean };
export const contentSources = [
  { key: 'douyin_open', label: '抖音开放平台', capability: '账号与自营视频指标', status: 'not_configured' },
  { key: 'oceanengine', label: '巨量引擎／千川', capability: '投流消耗与平台支付归因', status: 'not_configured' },
  { key: 'douyin_shop', label: '抖店', capability: '商品与支付订单归因', status: 'not_configured' },
  { key: 'selected_alliance', label: '精选联盟', capability: '达人分销视频与结算关联', status: 'not_configured' },
  { key: 'douyin_miniprogram', label: '抖音小程序推广', capability: '小程序任务内容与转化关联', status: 'not_configured' },
  { key: 'manual', label: '手工录入／导入', capability: '已明确标记的本地补录数据', status: 'available' }
] as const;

const contentSourceScopeDefinitions = {
  douyin_open: [
    { id: 'account_profile', label: '账号基础', description: '账号资料；以平台审批后实际提供的信息为准。' },
    { id: 'video_performance', label: '视频表现', description: '视频列表与视频表现；以平台审批后实际提供的指标为准。' },
    { id: 'engagement_metrics', label: '互动数据', description: '随平台获批的视频数据读取实际返回的互动指标，不承诺平台未返回字段。' },
    { id: 'follower_metrics', label: '粉丝数据', description: '粉丝数量、增长与画像汇总；是否可用以账号资格和平台审批为准。' }
  ],
  oceanengine: [
    { id: 'campaign_performance', label: '投放表现', description: '计划、单元与素材的投放表现汇总。' },
    { id: 'ad_spend', label: '投流消耗', description: '平台投放消耗与预算执行数据。' },
    { id: 'attributed_payment', label: '支付归因', description: '平台口径的支付与转化归因数据。' }
  ],
  douyin_shop: [
    { id: 'product_catalog', label: '商品数据', description: '商品目录、SKU 与上下架状态。' },
    { id: 'order_attribution', label: '订单归因', description: '支付订单与内容、商品的归因关系。' },
    { id: 'payment_metrics', label: '支付指标', description: '支付金额、订单数与转化汇总。' }
  ],
  selected_alliance: [
    { id: 'creator_profile', label: '达人资料', description: '达人身份、合作关系与账号基础资料。' },
    { id: 'distribution_videos', label: '分销视频', description: '达人分销视频及其关联商品。' },
    { id: 'settlement_attribution', label: '结算归因', description: '佣金结算与内容转化的关联数据。' }
  ],
  douyin_miniprogram: [
    { id: 'task_content', label: '任务内容', description: '小程序推广任务及其关联内容。' },
    { id: 'conversion_metrics', label: '转化指标', description: '任务访问、下单与支付转化汇总。' }
  ],
  manual: [
    { id: 'local_import', label: '本地导入', description: '上传或填写经人工确认的本地补录数据。' }
  ]
} as const satisfies Record<(typeof contentSources)[number]['key'], readonly { id: string; label: string; description: string }[]>;

type ContentSourceKey = keyof typeof contentSourceScopeDefinitions;
type ContentSourceCredentialField = {
  key: string;
  label: string;
  secret: boolean;
};
type ContentSourceApplicationProfile = {
  configurable: boolean;
  ownerSourceKey: ContentSourceKey | null;
  applicationLabel: string;
  credentialFields: ContentSourceCredentialField[];
  publicIdentifierKey: string | null;
};
type ContentSourceConfiguration = {
  mode: 'standalone' | 'included' | 'manual';
  groupKey: string;
  groupLabel: string;
  setupOwnerKey: ContentSourceKey | null;
  setupOwnerLabel: string | null;
  badgeLabel: string;
  summary: string;
  includedCapabilities: string[];
  sharedSetup: string[];
  additionalSetup: string[];
  officialReference: { label: string; url: string; verifiedAt: string } | null;
};

const contentSourceApplicationProfiles: Record<ContentSourceKey, ContentSourceApplicationProfile> = {
  douyin_open: {
    configurable: true,
    ownerSourceKey: 'douyin_open',
    applicationLabel: '抖音开放平台内容应用',
    credentialFields: [
      { key: 'clientKey', label: 'Client Key', secret: false },
      { key: 'clientSecret', label: 'Client Secret', secret: true }
    ],
    publicIdentifierKey: 'clientKey'
  },
  oceanengine: {
    configurable: true,
    ownerSourceKey: 'oceanengine',
    applicationLabel: '巨量商业开放平台应用',
    credentialFields: [
      { key: 'appId', label: 'APP ID', secret: false },
      { key: 'appSecret', label: 'Secret', secret: true }
    ],
    publicIdentifierKey: 'appId'
  },
  douyin_shop: {
    configurable: true,
    ownerSourceKey: 'douyin_shop',
    applicationLabel: '抖店开放平台应用',
    credentialFields: [
      { key: 'appKey', label: 'App Key', secret: false },
      { key: 'appSecret', label: 'App Secret', secret: true }
    ],
    publicIdentifierKey: 'appKey'
  },
  selected_alliance: {
    configurable: false,
    ownerSourceKey: 'douyin_shop',
    applicationLabel: '抖店开放平台应用',
    credentialFields: [
      { key: 'appKey', label: 'App Key', secret: false },
      { key: 'appSecret', label: 'App Secret', secret: true }
    ],
    publicIdentifierKey: 'appKey'
  },
  douyin_miniprogram: {
    configurable: true,
    ownerSourceKey: 'douyin_miniprogram',
    applicationLabel: '抖音小程序应用',
    credentialFields: [
      { key: 'appId', label: 'AppID', secret: false },
      { key: 'appSecret', label: 'AppSecret', secret: true }
    ],
    publicIdentifierKey: 'appId'
  },
  manual: {
    configurable: false,
    ownerSourceKey: null,
    applicationLabel: '无需应用配置',
    credentialFields: [],
    publicIdentifierKey: null
  }
};

const contentSourceConfigurations: Record<ContentSourceKey, ContentSourceConfiguration> = {
  douyin_open: {
    mode: 'standalone',
    groupKey: 'douyin_content_application',
    groupLabel: '抖音内容移动／网站应用',
    setupOwnerKey: 'douyin_open',
    setupOwnerLabel: '抖音开放平台',
    badgeLabel: '单独配置',
    summary: '需要单独准备抖音开放平台移动／网站应用，并由每个内容账号完成授权；该应用不能代替巨量、抖店或小程序应用。',
    includedCapabilities: [],
    sharedSetup: [],
    additionalSetup: ['创建移动／网站应用', '申请内容数据只读权限', '逐个内容账号授权并完成真实验读'],
    officialReference: { label: '抖音开放平台视频数据能力', url: 'https://developer.open-douyin.com/capacity-center-page/capacity-detail/7180522194714230845', verifiedAt: '2026-08-31' }
  },
  oceanengine: {
    mode: 'standalone',
    groupKey: 'oceanengine_application',
    groupLabel: '巨量商业开放平台',
    setupOwnerKey: 'oceanengine',
    setupOwnerLabel: '巨量商业开放平台',
    badgeLabel: '单独配置',
    summary: '巨量商业开放平台统一承载巨量营销、千川等投放能力，但它仍是独立连接，不能复用抖音内容账号或抖店授权。',
    includedCapabilities: [],
    sharedSetup: [],
    additionalSetup: ['创建商业开放平台应用', '申请所需报表只读能力', '逐个投放账户授权并完成真实验读'],
    officialReference: { label: '巨量商业开放平台', url: 'https://open.oceanengine.com/', verifiedAt: '2026-08-31' }
  },
  douyin_shop: {
    mode: 'standalone',
    groupKey: 'douyin_shop_application',
    groupLabel: '抖店开放平台应用',
    setupOwnerKey: 'douyin_shop',
    setupOwnerLabel: '抖店',
    badgeLabel: '单独配置',
    summary: '需要单独配置抖店开放平台应用并逐店授权；同一应用可承载商品、订单以及获批的精选联盟达人分销与结算数据。',
    includedCapabilities: ['精选联盟达人分销与结算（需额外权限与授权）'],
    sharedSetup: [],
    additionalSetup: ['创建抖店开放平台应用', '申请订单、商品及所需精选联盟权限包', '逐店授权并完成真实验读'],
    officialReference: { label: '抖店开放平台应用接入', url: 'https://op.jinritemai.com/docs/api/140', verifiedAt: '2026-08-31' }
  },
  selected_alliance: {
    mode: 'included',
    groupKey: 'douyin_shop_application',
    groupLabel: '抖店开放平台内的精选联盟能力',
    setupOwnerKey: 'douyin_shop',
    setupOwnerLabel: '抖店',
    badgeLabel: '复用抖店应用',
    summary: '无需再创建一套开发者应用；复用抖店开放平台应用，但仍需申请精选联盟权限包，并按接口要求完成达人、抖客、机构或团长授权。',
    includedCapabilities: [],
    sharedSetup: ['抖店开放平台应用', '应用 App Key 与服务端签名配置', '应用级安全与回调配置'],
    additionalSetup: ['申请对应精选联盟 API 权限包', '完成接口要求的达人／抖客等授权', '对联盟订单与结算数据完成真实验读和对账'],
    officialReference: { label: '抖店开放平台精选联盟 API', url: 'https://op.jinritemai.com/docs/api-docs/61', verifiedAt: '2026-08-31' }
  },
  douyin_miniprogram: {
    mode: 'standalone',
    groupKey: 'douyin_miniprogram_application',
    groupLabel: '抖音小程序应用',
    setupOwnerKey: 'douyin_miniprogram',
    setupOwnerLabel: '抖音小程序推广',
    badgeLabel: '小程序单独配置',
    summary: '虽然同属抖音开放平台，但推广计划依赖目标小程序应用和 appid，不能继承当前内容移动／网站应用的完成状态。',
    includedCapabilities: [],
    sharedSetup: [],
    additionalSetup: ['准备并上线目标抖音小程序', '开通达人推广挂载并入驻小程序推广计划', '使用小程序应用凭证验读任务与投稿视频数据'],
    officialReference: { label: '抖音小程序推广计划', url: 'https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/open-capacity/business/advertiser/popularize', verifiedAt: '2026-08-31' }
  },
  manual: {
    mode: 'manual',
    groupKey: 'manual_import',
    groupLabel: '手工录入／导入',
    setupOwnerKey: null,
    setupOwnerLabel: null,
    badgeLabel: '无需平台配置',
    summary: '不需要开发者应用或外部账号授权；只有完成正式导入并通过校验后，手工来源才会显示为可用。',
    includedCapabilities: [],
    sharedSetup: [],
    additionalSetup: ['使用正式导入模板', '核对来源、字段和导入结果'],
    officialReference: null
  }
};
const setupProgressKeys = [
  'developerIdentityVerified',
  'applicationCreated',
  'callbackConfigured',
  'permissionsRequested'
] as const;
type SetupProgressKey = (typeof setupProgressKeys)[number];
type ContentSourceReadiness = {
  setupProgress: Record<SetupProgressKey, boolean>;
  updatedAt: string | null;
};

const emptySetupProgress = (): Record<SetupProgressKey, boolean> => ({
  developerIdentityVerified: false,
  applicationCreated: false,
  callbackConfigured: false,
  permissionsRequested: false
});

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

type ContentSourceApplicationRow = {
  sourceKey: string;
  displayName: string;
  publicIdentifier: string;
  credentialConfigured: boolean;
  updatedAt: string;
};

function sourceApplicationSetup(sourceKey: ContentSourceKey, applications: Map<string, ContentSourceApplicationRow>, canViewCredentialMetadata: boolean) {
  const profile = contentSourceApplicationProfiles[sourceKey];
  const application = profile.ownerSourceKey ? applications.get(profile.ownerSourceKey) : undefined;
  return {
    configurable: profile.configurable,
    ownerSourceKey: profile.ownerSourceKey,
    applicationLabel: profile.applicationLabel,
    credentialFields: profile.credentialFields.map((field) => ({ ...field })),
    credentialConfigured: application?.credentialConfigured === true,
    saved: application && canViewCredentialMetadata
      ? {
          displayName: application.displayName,
          publicIdentifier: application.publicIdentifier,
          credentialConfigured: application.credentialConfigured,
          updatedAt: application.updatedAt
        }
      : null,
    // Application credentials are only preparation. Authorization starts when
    // a future server-side OAuth/adapter implementation is available.
    authorizationAvailable: false
  };
}

async function listContentSourceApplications(database: StagingDatabase) {
  const rows = await queryRows<ContentSourceApplicationRow>(database, `SELECT
      application.source_key AS "sourceKey",
      application.display_name AS "displayName",
      application.public_identifier AS "publicIdentifier",
      application.updated_at AS "updatedAt",
      EXISTS(
        SELECT 1 FROM content_source_application_credentials AS credential
        WHERE credential.source_key = application.source_key
          AND credential.credential_kind = 'application'
          AND credential.status = 'active'
      ) AS "credentialConfigured"
    FROM content_source_applications AS application`);
  return new Map(rows.map((row) => [row.sourceKey, row]));
}

function contentSourceApplicationProfile(sourceKey: ContentSourceKey) {
  const profile = contentSourceApplicationProfiles[sourceKey];
  if (!profile.configurable || profile.ownerSourceKey !== sourceKey || !profile.publicIdentifierKey) {
    throw new ContentManagementError(
      409,
      'CONTENT_SOURCE_APPLICATION_NOT_CONFIGURABLE',
      sourceKey === 'selected_alliance'
        ? '精选联盟复用抖店应用，请在抖店数据源保存应用资料。'
        : '该数据源不需要单独保存平台应用资料。'
    );
  }
  return profile;
}

function validateContentSourceApplicationInput(sourceKey: ContentSourceKey, input: unknown) {
  const profile = contentSourceApplicationProfile(sourceKey);
  const publicIdentifierKey = profile.publicIdentifierKey;
  if (!publicIdentifierKey) {
    throw new ContentManagementError(409, 'CONTENT_SOURCE_APPLICATION_NOT_CONFIGURABLE', '该数据源不需要单独保存平台应用资料。');
  }
  if (!isPlainRecord(input)) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_APPLICATION_INVALID', '应用资料格式不正确。');
  }
  let serialized = '';
  try { serialized = JSON.stringify(input); } catch { /* rejected below */ }
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > 8 * 1024) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_APPLICATION_TOO_LARGE', '应用资料不能超过 8 KB。');
  }
  const topLevelKeys = Object.keys(input).sort();
  if (topLevelKeys.join(',') !== 'displayName,fields') {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_APPLICATION_INVALID', '应用资料只能包含名称和当前平台要求的凭证字段。');
  }
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (displayName.length < 2 || displayName.length > 80) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_APPLICATION_NAME_INVALID', '应用名称长度必须为 2 到 80 个字符。');
  }
  if (!isPlainRecord(input.fields)) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_APPLICATION_FIELDS_INVALID', '请填写完整的平台应用资料。');
  }
  const expectedKeys = profile.credentialFields.map((field) => field.key).sort();
  const submittedKeys = Object.keys(input.fields).sort();
  if (submittedKeys.length !== expectedKeys.length || submittedKeys.some((key, index) => key !== expectedKeys[index])) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_APPLICATION_FIELDS_INVALID', '应用资料字段不属于当前数据源。');
  }
  const fields: Record<string, string> = {};
  for (const field of profile.credentialFields) {
    const value = input.fields[field.key];
    if (typeof value !== 'string' || value.trim().length < 2 || value.length > 512) {
      throw new ContentManagementError(422, 'CONTENT_SOURCE_APPLICATION_FIELDS_INVALID', '平台应用资料格式无效。');
    }
    fields[field.key] = value.trim();
  }
  return { profile, displayName, fields, publicIdentifier: fields[publicIdentifierKey] };
}

export async function saveContentSourceApplication(
  database: StagingDatabase,
  sourceKeyInput: unknown,
  input: unknown,
  encryptionKey: Uint8Array,
  audit: { operator: string; request: Record<string, unknown> }
) {
  const sourceKey = contentSourceKey(sourceKeyInput);
  const { profile, displayName, fields, publicIdentifier } = validateContentSourceApplicationInput(sourceKey, input);
  const encrypted = encryptCredentialPayload(fields, encryptionKey, `content-source:${sourceKey}`);
  const now = new Date().toISOString();
  await database.transaction(async (transaction) => {
    await transaction.query(
      `INSERT INTO content_source_applications(source_key, display_name, public_identifier, created_at, updated_at)
       VALUES($1, $2, $3, $4, $4)
       ON CONFLICT(source_key) DO UPDATE
       SET display_name = EXCLUDED.display_name,
           public_identifier = EXCLUDED.public_identifier,
           updated_at = EXCLUDED.updated_at`,
      [sourceKey, displayName, publicIdentifier, now]
    );
    await transaction.query(
      `UPDATE content_source_application_credentials
       SET status = 'superseded', updated_at = $1
       WHERE source_key = $2 AND credential_kind = 'application' AND status = 'active'`,
      [now, sourceKey]
    );
    await transaction.query(
      `INSERT INTO content_source_application_credentials
       (id, source_key, credential_kind, encrypted_payload, key_version, status, created_at, updated_at)
       VALUES($1, $2, 'application', $3, $4, 'active', $5, $5)`,
      [`CONTENT-CRED-${randomUUID()}`, sourceKey, encrypted.encryptedPayload, encrypted.keyVersion, now]
    );
    await insertAuditLog(database, audit.operator, 'content.source-application.saved', sourceKey, {
      ...audit.request,
      sourceKey,
      applicationLabel: profile.applicationLabel,
      credentialConfigured: true
    });
  });
  return {
    sourceKey,
    saved: {
      displayName,
      publicIdentifier,
      credentialConfigured: true,
      updatedAt: now
    },
    authorizationAvailable: false,
    applicationLabel: profile.applicationLabel
  };
}

function parseStoredReadiness(row: Record<string, unknown> | undefined): ContentSourceReadiness {
  let storedProgress: unknown = row?.setupProgress;
  if (typeof storedProgress === 'string') {
    try { storedProgress = JSON.parse(storedProgress); } catch { storedProgress = null; }
  }
  const setupProgress = emptySetupProgress();
  if (isPlainRecord(storedProgress)) {
    for (const key of setupProgressKeys) setupProgress[key] = storedProgress[key] === true;
  }
  return {
    setupProgress,
    updatedAt: typeof row?.updatedAt === 'string' ? row.updatedAt : null
  };
}

function contentSourceKey(value: unknown): ContentSourceKey {
  const key = typeof value === 'string' ? value : '';
  if (!(key in contentSourceScopeDefinitions)) {
    throw new ContentManagementError(404, 'CONTENT_SOURCE_NOT_FOUND', '未找到该数据源。');
  }
  return key as ContentSourceKey;
}

function validateReadinessInput(sourceKey: ContentSourceKey, input: unknown) {
  if (!isPlainRecord(input)) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_READINESS_INVALID', '接入准备内容格式不正确。');
  }
  let serialized = '';
  try { serialized = JSON.stringify(input); } catch { /* rejected below */ }
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > 4 * 1024) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_READINESS_TOO_LARGE', '接入准备内容不能超过 4 KB。');
  }
  const inputKeys = Object.keys(input);
  if (inputKeys.length !== 1 || inputKeys[0] !== 'setupProgress') {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_READINESS_INVALID', '请求只能包含 setupProgress；不接受密钥、令牌、授权码或账号密码。');
  }
  if (!isPlainRecord(input.setupProgress)) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_SETUP_PROGRESS_INVALID', '接入步骤格式不正确。');
  }
  const progressKeys = Object.keys(input.setupProgress);
  if (progressKeys.length !== setupProgressKeys.length || progressKeys.some((key) => !setupProgressKeys.includes(key as SetupProgressKey))) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_SETUP_PROGRESS_INVALID', '接入步骤必须完整且不能包含其他字段。');
  }
  const setupProgress = emptySetupProgress();
  for (const key of setupProgressKeys) {
    if (typeof input.setupProgress[key] !== 'boolean') {
      throw new ContentManagementError(422, 'CONTENT_SOURCE_SETUP_PROGRESS_INVALID', '接入步骤必须使用布尔值。');
    }
    setupProgress[key] = input.setupProgress[key];
  }
  const writableProgressKeys = new Set(contentSourceSetupGuides[sourceKey].steps
    .filter((step) => step.completionMode === 'manual' && step.progressKey && !step.blocker)
    .map((step) => step.progressKey));
  const invalidCompletedKey = setupProgressKeys.find((key) => setupProgress[key] && !writableProgressKeys.has(key));
  if (invalidCompletedKey) {
    throw new ContentManagementError(422, 'CONTENT_SOURCE_SETUP_PROGRESS_NOT_WRITABLE', '只能标记指南中可人工确认且未受阻的步骤；系统连接状态不能手工改写。');
  }
  return { setupProgress };
}

type SetupGuideProgressKey = SetupProgressKey | null;
type SetupGuide = {
  status: 'verified' | 'unavailable' | 'manual';
  verifiedAt: string | null;
  summary: string;
  portal: { label: string; url: string | null; loginRequired: boolean };
  securityNotice: string;
  steps: Array<{
    key: string;
    progressKey: SetupGuideProgressKey;
    title: string;
    location: string;
    description: string;
    validation: string;
    actionUrl: string | null;
    actionLabel: string | null;
    blocker: string | null;
    completionMode: 'manual' | 'adapter';
    requiredInputs: Array<{ label: string; kind: 'platform_input' | 'copy_to_cogentia' | 'secret_server_only'; description: string }>;
  }>;
};

const douyinPortal = 'https://developer.open-douyin.com/';
const contentSourceSetupGuides: Record<ContentSourceKey, SetupGuide> = {
  douyin_open: {
    status: 'verified',
    verifiedAt: '2026-08-30',
    summary: '按抖音开放平台完成开发者入驻、创建网站应用、设置回调地址并申请数据权限。平台控制台标签可能随平台更新调整；以链接中的官方说明为准。',
    portal: { label: '抖音开放平台', url: douyinPortal, loginRequired: true },
    securityNotice: '为保障账号安全，请不要在此页面填写密钥、令牌、授权码或账号密码。',
    steps: [
      {
        key: 'developer_identity', progressKey: 'developerIdentityVerified', title: '完成开发者身份认证', location: '账号 → 账号中心 → 身份&角色',
        description: '登录抖音开放平台，按开发者入驻要求完成主体身份与角色认证。', validation: '在“身份&角色”中确认认证状态已通过。',
        actionUrl: 'https://developer.open-douyin.com/docs/resource/zh-CN/developer/join/join-into-developer-platform', actionLabel: '查看官方开发者入驻说明', blocker: null, completionMode: 'manual',
        requiredInputs: [{ label: '主体认证材料', kind: 'platform_input', description: '在抖音开放平台按当前入驻表单提交真实主体资料；具体字段和证明材料以账号类型与官方页面为准。' }]
      },
      {
        key: 'website_application', progressKey: 'applicationCreated', title: '创建网站应用', location: '控制台 → 网站应用 → 创建网站应用',
        description: '创建与 Cogentia 对接的网站应用，并按官方说明填写应用基础资料。', validation: '应用已创建且可进入应用详情页。',
        actionUrl: 'https://developer.open-douyin.com/docs/resource/zh-CN/developer/introduction/apps', actionLabel: '查看官方应用类型与创建说明', blocker: null, completionMode: 'manual',
        requiredInputs: [
          { label: '应用基础资料', kind: 'platform_input', description: '在“创建网站应用”页面按当前表单填写真实应用与网站资料；未在官方说明中固定的字段以页面实际必填项为准。' },
          { label: 'Client Key（应用标识）', kind: 'copy_to_cogentia', description: '应用创建后记录平台展示的 Client Key；仅在系统后续开放的安全配置页面提交，且不提交密钥、令牌、授权码或账号密码。' }
        ]
      },
      {
        key: 'callback', progressKey: 'callbackConfigured', title: '配置授权回调地址', location: '应用 → 设置 → 开发配置 → 授权回调地址',
        description: '系统尚未提供可填写的有效回调地址，因此当前不能继续后续授权。', validation: '待系统提供有效地址后，再在开放平台保存该地址。',
        actionUrl: 'https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/account-permission/douyin-get-permission-code/', actionLabel: '查看官方回调设置说明', blocker: '系统尚未提供有效回调地址，当前不能继续。', completionMode: 'adapter', requiredInputs: []
      },
      {
        key: 'permissions', progressKey: 'permissionsRequested', title: '申请内容数据权限', location: '应用 → 能力管理',
        description: '申请账号资料、视频列表、视频表现、互动和粉丝等全部当前可申请的只读内容数据权限；最终以平台审批结果为准。', validation: '在“能力管理”中确认申请已提交，并以平台审批状态为准。',
        actionUrl: 'https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/sdk/mobile-app/permission/overall-permission/', actionLabel: '查看官方权限与回调总说明', blocker: null, completionMode: 'manual',
        requiredInputs: [{ label: '申请权限', kind: 'platform_input', description: '申请全部当前可申请的只读内容数据权限；粉丝数据是否可用以账号资格和平台审批为准。' }]
      }
    ]
  },
  oceanengine: unavailableGuide('巨量引擎／千川'),
  douyin_shop: unavailableGuide('抖店'),
  selected_alliance: unavailableGuide('精选联盟'),
  douyin_miniprogram: unavailableGuide('抖音小程序推广'),
  manual: {
    status: 'manual', verifiedAt: null, summary: '该来源不需要平台授权；请通过正式手工导入流程录入已人工确认的本地数据。',
    portal: { label: 'Cogentia 内容管理', url: null, loginRequired: true },
    securityNotice: '手工导入只接受业务数据文件；请不要在文件或备注中填写密钥、令牌、授权码或账号密码。',
    steps: [{
      key: 'manual_import', progressKey: null, title: '导入经确认的本地数据', location: '内容管理 → 数据源与同步 → 手工录入／导入',
      description: '使用正式导入流程上传或补录已核对的数据，并保留来源与人工确认记录。', validation: '成功导入记录存在后，手工来源才会显示可用。',
      actionUrl: null, actionLabel: null, blocker: null, completionMode: 'manual', requiredInputs: [{ label: '本地业务数据', kind: 'platform_input', description: '上传或填写经过人工确认的业务数据，不包含密钥、令牌、授权码或账号密码。' }]
    }]
  }
};

function unavailableGuide(label: string): SetupGuide {
  return {
    status: 'unavailable', verifiedAt: null, summary: `${label} 当前尚未提供经过验证的系统接入流程，不能提供平台控制台操作路径。`,
    portal: { label, url: null, loginRequired: true },
    securityNotice: '为保障账号安全，请不要在此页面填写密钥、令牌、授权码或账号密码。',
    steps: [{
      key: 'adapter_required', progressKey: null, title: '当前不能继续接入', location: 'Cogentia 数据源与同步',
      description: '待平台规则、授权范围、系统安全配置和实际数据读取均验证后，系统才会提供对应的平台操作指引。', validation: '授权和一次实际数据读取均通过后，接入状态才会变更。',
      actionUrl: null, actionLabel: null, blocker: '当前没有可继续执行的系统接入流程；保存准备进度不能建立连接。', completionMode: 'adapter', requiredInputs: []
    }]
  };
}
export function contentPaymentRoi(adSpendCents: number, attributedPaymentCents: number) {
  return adSpendCents > 0 ? Number((attributedPaymentCents / adSpendCents).toFixed(4)) : null;
}

function contentFreshnessStatus(value: unknown) {
  if (typeof value !== 'string' || !value) return 'unavailable';
  const observedAt = Date.parse(value);
  if (!Number.isFinite(observedAt)) return 'unavailable';
  const ageHours = Math.max(0, (Date.now() - observedAt) / 3_600_000);
  if (ageHours <= 6) return 'fresh';
  if (ageHours <= 48) return 'delayed';
  return 'stale';
}

const groupFields = new Set(['account', 'accountGroup', 'creator', 'ownershipType', 'product', 'promotionScene', 'label', 'reviewStatus', 'promotionStatus', 'owner', 'source', 'identityStatus', 'publishedDay', 'publishedMonth']);
const filterFields = new Set(['accountId', 'accountGroupId', 'creatorId', 'ownershipType', 'productId', 'promotionSceneId', 'labelId', 'reviewStatus', 'promotionStatus', 'ownerName', 'source', 'identityStatus', 'keyword', 'publishedFrom', 'publishedTo']);
const contentReviewStatuses = new Set(['pending', 'reviewed', 'approved']);
const contentPromotionStatuses = new Set(['pending_mapping', 'none', 'confirmed', 'promoting', 'promoted', 'paused', 'organic']);
type Filter = Record<string, string[] | undefined>;

function stringValue(value: unknown, max = 240) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function stringArray(value: unknown, max = 30) { return Array.isArray(value) ? Array.from(new Set(value.map((item) => stringValue(item, 100)).filter(Boolean))).slice(0, max) : []; }
function jsonArray(value: unknown) { if (Array.isArray(value)) return value; if (typeof value !== 'string') return []; try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; } }
function uniqueViolation(error: unknown) { return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505'); }
function masked<T extends Record<string, unknown>>(row: T, canViewMetrics: boolean): T {
  if (canViewMetrics) return row;
  const result = { ...row } as Record<string, unknown>;
  for (const key of ['adSpendCents', 'attributedPaymentCents', 'ordersCount', 'paymentRoi']) result[key] = null;
  return result as T;
}
function queryValues(value: unknown) {
  const raw = Array.isArray(value) ? value : [value];
  return Array.from(new Set(raw.flatMap((item) => typeof item === 'string' ? item.split(',') : []).map((item) => item.trim()).filter(Boolean))).slice(0, 100);
}
export function normalizeContentFilters(input: Record<string, unknown>): Filter {
  const result: Filter = {};
  const aliases: Record<string, string> = { search: 'keyword', dateFrom: 'publishedFrom', dateTo: 'publishedTo', scene: 'promotionSceneId', label: 'labelId', ownership: 'ownershipType' };
  for (const field of filterFields) {
    const values = queryValues(input[field] ?? input[`${field}s`]);
    if (values.length) result[field] = values;
  }
  for (const [from, to] of Object.entries(aliases)) {
    const values = queryValues(input[from]);
    if (values.length) result[to] = [...new Set([...(result[to] ?? []), ...values])];
  }
  return result;
}
function where(filters: Filter, values: unknown[]) {
  const clauses = ["v.status <> 'archived'"];
  const addAny = (column: string, list?: string[]) => { if (list?.length) { values.push(list); clauses.push(`${column} = ANY($${values.length}::text[])`); } };
  addAny('v.account_id', filters.accountId); addAny('v.creator_id', filters.creatorId); addAny('v.ownership_type', filters.ownershipType); addAny('v.product_id', filters.productId); addAny('v.review_status', filters.reviewStatus); addAny('v.promotion_status', filters.promotionStatus); addAny('v.owner_name', filters.ownerName);
  if (filters.source?.length) {
    values.push(filters.source);
    clauses.push(`(v.source_primary = ANY($${values.length}::text[]) OR EXISTS (SELECT 1 FROM content_metric_daily source_metric WHERE source_metric.video_id=v.id AND source_metric.source_key = ANY($${values.length}::text[])) OR EXISTS (SELECT 1 FROM content_video_external_identities source_identity WHERE source_identity.video_id=v.id AND source_identity.source_key = ANY($${values.length}::text[])))`);
  }
  if (filters.publishedFrom?.[0]) { values.push(filters.publishedFrom[0]); clauses.push(`SUBSTR(v.published_at, 1, 10) >= $${values.length}`); }
  if (filters.publishedTo?.[0]) { values.push(filters.publishedTo[0]); clauses.push(`SUBSTR(v.published_at, 1, 10) <= $${values.length}`); }
  if (filters.keyword?.length) { values.push(filters.keyword.map((item) => `%${item}%`)); clauses.push(`(v.id ILIKE ANY($${values.length}::text[]) OR v.title ILIKE ANY($${values.length}::text[]) OR a.account_name ILIKE ANY($${values.length}::text[]) OR COALESCE(c.creator_name, '') ILIKE ANY($${values.length}::text[]) OR COALESCE(p.product_name, '') ILIKE ANY($${values.length}::text[]))`); }
  if (filters.accountGroupId?.length) { values.push(filters.accountGroupId); clauses.push(`EXISTS (SELECT 1 FROM content_account_group_members agm WHERE agm.account_id = v.account_id AND agm.group_id = ANY($${values.length}::text[]))`); }
  if (filters.promotionSceneId?.length) { values.push(filters.promotionSceneId); clauses.push(`EXISTS (SELECT 1 FROM content_video_promotion_scenes vs WHERE vs.video_id = v.id AND vs.scene_id = ANY($${values.length}::text[]))`); }
  if (filters.labelId?.length) { values.push(filters.labelId); clauses.push(`EXISTS (SELECT 1 FROM content_video_labels vl WHERE vl.video_id = v.id AND vl.label_id = ANY($${values.length}::text[]))`); }
  if (filters.identityStatus?.length) {
    values.push(filters.identityStatus);
    clauses.push(`${identityStatusExpression} = ANY($${values.length}::text[])`);
  }
  return clauses.join(' AND ');
}
// Metric aggregates fail closed per field: a total is only authoritative when
// every effective daily row supplies that field. This keeps an unavailable
// natural or financial metric as NULL while preserving an explicit zero.
type AggregateMetricField = 'play_count' | 'like_count' | 'comment_count' | 'share_count' | 'ad_spend_cents' | 'attributed_payment_cents' | 'orders_count';
const completeMetricSumSql = (field: AggregateMetricField) =>
  `CASE WHEN COUNT(m.metric_exists) = 0 OR COUNT(m.${field}) <> COUNT(m.metric_exists) THEN NULL ELSE SUM(m.${field})::bigint END`;
const metricSql = `${completeMetricSumSql('play_count')} AS play_count, ${completeMetricSumSql('like_count')} AS like_count, ${completeMetricSumSql('comment_count')} AS comment_count, ${completeMetricSumSql('share_count')} AS share_count, ${completeMetricSumSql('ad_spend_cents')} AS ad_spend_cents, ${completeMetricSumSql('attributed_payment_cents')} AS attributed_payment_cents, ${completeMetricSumSql('orders_count')} AS orders_count, MAX(m.source_fresh_at) AS fresh_at, CASE WHEN COUNT(m.metric_exists) = 0 THEN 'not_available' WHEN BOOL_AND(m.coverage_status = 'complete') THEN 'complete' ELSE 'partial' END AS coverage_status`;
const contentSourcePriority = `CASE v.ownership_type WHEN 'self_operated' THEN 'douyin_open' WHEN 'selected_alliance' THEN 'selected_alliance' WHEN 'douyin_miniprogram' THEN 'douyin_miniprogram' ELSE 'manual' END`;
// One canonical effective row is produced for every video/day. A source only wins a
// metric when it actually supplies that field (NULL means unavailable; 0 is a real zero).
// This prevents official and manual rows for the same day from being summed twice.
const effectiveMetricDailyJoin = `LEFT JOIN LATERAL (
  SELECT d.metric_date,
    (array_agg(d.play_count ORDER BY d.content_priority, d.source_key) FILTER (WHERE d.play_count IS NOT NULL))[1] AS play_count,
    (array_agg(d.like_count ORDER BY d.content_priority, d.source_key) FILTER (WHERE d.like_count IS NOT NULL))[1] AS like_count,
    (array_agg(d.comment_count ORDER BY d.content_priority, d.source_key) FILTER (WHERE d.comment_count IS NOT NULL))[1] AS comment_count,
    (array_agg(d.share_count ORDER BY d.content_priority, d.source_key) FILTER (WHERE d.share_count IS NOT NULL))[1] AS share_count,
    (array_agg(d.ad_spend_cents ORDER BY d.spend_priority, d.source_key) FILTER (WHERE d.ad_spend_cents IS NOT NULL))[1] AS ad_spend_cents,
    (array_agg(d.attributed_payment_cents ORDER BY d.payment_priority, d.source_key) FILTER (WHERE d.attributed_payment_cents IS NOT NULL))[1] AS attributed_payment_cents,
    (array_agg(d.orders_count ORDER BY d.payment_priority, d.source_key) FILTER (WHERE d.orders_count IS NOT NULL))[1] AS orders_count,
    MAX(d.source_fresh_at) AS source_fresh_at,
    CASE WHEN BOOL_AND(d.coverage_status = 'complete') THEN 'complete' ELSE 'partial' END AS coverage_status,
    1 AS metric_exists
  FROM (
    SELECT raw.*,
      CASE raw.source_key WHEN ${contentSourcePriority} THEN 1 WHEN 'douyin_open' THEN 2 WHEN 'manual' THEN 3 ELSE 9 END AS content_priority,
      CASE raw.source_key WHEN 'oceanengine' THEN 1 WHEN ${contentSourcePriority} THEN 2 WHEN 'manual' THEN 3 ELSE 9 END AS spend_priority,
      CASE raw.source_key WHEN 'douyin_shop' THEN 1 WHEN 'oceanengine' THEN 2 WHEN ${contentSourcePriority} THEN 3 WHEN 'manual' THEN 4 ELSE 9 END AS payment_priority
    FROM content_metric_daily raw WHERE raw.video_id = v.id
  ) d
  GROUP BY d.metric_date
) m ON TRUE`;
const joins = `FROM content_videos v JOIN content_accounts a ON a.id = v.account_id LEFT JOIN content_creators c ON c.id = v.creator_id LEFT JOIN products p ON p.product_id = v.product_id ${effectiveMetricDailyJoin}`;
const identityStatusExpression = `(CASE WHEN NOT EXISTS (SELECT 1 FROM content_video_external_identities identity_any WHERE identity_any.video_id=v.id) THEN 'unmatched' WHEN EXISTS (SELECT 1 FROM content_video_external_identities identity_pending WHERE identity_pending.video_id=v.id AND COALESCE(identity_pending.verification_status, CASE WHEN identity_pending.verified_at IS NOT NULL THEN 'confirmed' ELSE 'pending' END) <> 'confirmed') THEN 'pending' ELSE 'confirmed' END)`;

function videoSelect() {
  return `SELECT v.id, v.title, v.account_id, v.creator_id, v.ownership_type, v.product_id, v.promotion_status, v.review_status, v.owner_name, v.published_at, v.cover_url, v.source_primary, v.source_fresh_at, v.note, a.account_name, c.creator_name, p.product_code, p.product_name,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', scene.id, 'name', scene.name) ORDER BY scene.name) FROM content_video_promotion_scenes vps JOIN content_promotion_scenes scene ON scene.id=vps.scene_id WHERE vps.video_id=v.id), '[]'::jsonb) AS promotion_scenes,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', label.id, 'name', label.name, 'color', label.color) ORDER BY label.name) FROM content_video_labels vl JOIN content_labels label ON label.id=vl.label_id WHERE vl.video_id=v.id), '[]'::jsonb) AS labels,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', account_group.id, 'name', account_group.name) ORDER BY account_group.name) FROM content_account_group_members account_group_member JOIN content_account_groups account_group ON account_group.id=account_group_member.group_id WHERE account_group_member.account_id=v.account_id AND account_group.status='active'), '[]'::jsonb) AS account_groups,
    COALESCE((SELECT array_agg(DISTINCT content_source.source_key ORDER BY content_source.source_key) FROM (SELECT v.source_primary AS source_key UNION SELECT source_metric.source_key FROM content_metric_daily source_metric WHERE source_metric.video_id=v.id UNION SELECT source_identity.source_key FROM content_video_external_identities source_identity WHERE source_identity.video_id=v.id) content_source), ARRAY[v.source_primary]) AS source_kinds,
    ${identityStatusExpression} AS identity_status,
    ${metricSql}
    ${joins}`;
}
const videoGroupBy = 'v.id, a.account_name, c.creator_name, p.product_code, p.product_name, v.title, v.account_id, v.creator_id, v.ownership_type, v.product_id, v.promotion_status, v.review_status, v.owner_name, v.published_at, v.cover_url, v.source_primary, v.source_fresh_at, v.note';
async function readContentVideoBusinessFields(database: PostgresExecutor, id: string) {
  const row = await queryOne<Record<string, unknown>>(database, `SELECT v.title, v.product_id, v.promotion_status, v.review_status, v.owner_name, v.note,
    COALESCE((SELECT array_agg(scene_id ORDER BY scene_id) FROM content_video_promotion_scenes WHERE video_id=v.id), ARRAY[]::text[]) AS scene_ids,
    COALESCE((SELECT array_agg(label_id ORDER BY label_id) FROM content_video_labels WHERE video_id=v.id), ARRAY[]::text[]) AS label_ids
    FROM content_videos v WHERE v.id=$1`, [id]);
  if (!row) return null;
  return {
    title: row.title ?? null,
    productId: row.product_id ?? null,
    promotionStatus: row.promotion_status ?? null,
    reviewStatus: row.review_status ?? null,
    ownerName: row.owner_name ?? null,
    note: row.note ?? null,
    sceneIds: Array.isArray(row.scene_ids) ? row.scene_ids : [],
    labelIds: Array.isArray(row.label_ids) ? row.label_ids : []
  };
}
function mapVideo(row: Record<string, unknown>) {
  const playCount = row.play_count == null ? null : Number(row.play_count);
  const likeCount = row.like_count == null ? null : Number(row.like_count);
  const commentCount = row.comment_count == null ? null : Number(row.comment_count);
  const shareCount = row.share_count == null ? null : Number(row.share_count);
  const spend = row.ad_spend_cents == null ? null : Number(row.ad_spend_cents);
  const payment = row.attributed_payment_cents == null ? null : Number(row.attributed_payment_cents);
  const orders = row.orders_count == null ? null : Number(row.orders_count);
  return {
    id: row.id, title: row.title, accountId: row.account_id, accountName: row.account_name, creatorId: row.creator_id, creatorName: row.creator_name,
    ownershipType: row.ownership_type, productId: row.product_id, productCode: row.product_code, productName: row.product_name, promotionStatus: row.promotion_status,
    reviewStatus: row.review_status, ownerName: row.owner_name, publishedAt: row.published_at, coverUrl: row.cover_url, source: row.source_primary,
    freshnessAt: row.fresh_at ?? row.source_fresh_at, coverage: row.coverage_status, note: row.note,
    promotionScenes: jsonArray(row.promotion_scenes), labels: jsonArray(row.labels), accountGroups: jsonArray(row.account_groups), sourceKinds: Array.isArray(row.source_kinds) ? row.source_kinds : [row.source_primary].filter(Boolean), identityStatus: row.identity_status,
    playCount, likeCount, commentCount, shareCount,
    adSpendCents: spend, attributedPaymentCents: payment, ordersCount: orders,
    paymentRoi: spend == null || payment == null ? null : contentPaymentRoi(spend, payment)
  };
}

export async function listContentVideos(database: StagingDatabase, input: Record<string, unknown>, permissions: ContentMetricsPermission) {
  const filters = normalizeContentFilters(input); const values: unknown[] = []; const clause = where(filters, values);
  const page = Math.max(1, Number(input.page ?? 1) || 1); const pageSize = Math.min(200, Math.max(1, Number(input.pageSize ?? 50) || 50));
  const sortBy = stringValue(input.sortBy, 40);
  const sortDirection = stringValue(input.sortDirection, 8).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const sortExpression = ({
    publishedAt: 'v.published_at',
    views: completeMetricSumSql('play_count'),
    paymentRoi: `CASE WHEN COUNT(m.metric_exists)>0 AND COUNT(m.ad_spend_cents)=COUNT(m.metric_exists) AND COUNT(m.attributed_payment_cents)=COUNT(m.metric_exists) AND SUM(m.ad_spend_cents)>0 THEN SUM(m.attributed_payment_cents)::numeric / SUM(m.ad_spend_cents)::numeric ELSE NULL END`
  } as Record<string, string>)[sortBy] ?? 'v.published_at';
  values.push(pageSize, (page - 1) * pageSize);
  const rows = await queryRows<Record<string, unknown>>(database, `${videoSelect()} WHERE ${clause} GROUP BY ${videoGroupBy} ORDER BY ${sortExpression} ${sortDirection} NULLS LAST, v.published_at DESC NULLS LAST, v.created_at DESC, v.id ASC LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
  const countValues: unknown[] = []; const countClause = where(filters, countValues);
  const count = await queryOne<{ count: number }>(database, `SELECT COUNT(*)::int AS count FROM content_videos v JOIN content_accounts a ON a.id=v.account_id LEFT JOIN content_creators c ON c.id=v.creator_id LEFT JOIN products p ON p.product_id=v.product_id WHERE ${countClause}`, countValues);
  return { rows: rows.map(mapVideo).map((row) => masked(row, permissions.canViewMetrics)), page, pageSize, total: count?.count ?? 0, permissions };
}

export async function getContentVideo(database: StagingDatabase, id: string, permissions: ContentMetricsPermission) {
  const row = await queryOne<Record<string, unknown>>(database, `${videoSelect()} WHERE v.id = $1 GROUP BY ${videoGroupBy}`, [id]);
  if (!row) throw new ContentManagementError(404, 'CONTENT_VIDEO_NOT_FOUND', '未找到该视频。');
  const [scenes, labels, identities, trend] = await Promise.all([
    queryRows<{ id: string; name: string }>(database, 'SELECT s.id, s.name FROM content_promotion_scenes s JOIN content_video_promotion_scenes vs ON vs.scene_id=s.id WHERE vs.video_id=$1 ORDER BY s.name', [id]),
    queryRows<{ id: string; name: string; color: string | null }>(database, 'SELECT l.id, l.name, l.color FROM content_labels l JOIN content_video_labels vl ON vl.label_id=l.id WHERE vl.video_id=$1 ORDER BY l.name', [id]),
    queryRows<Record<string, unknown>>(database, `SELECT source_key AS "source", external_video_id AS "externalVideoId", external_url AS "externalUrl", verified_at AS "verifiedAt", COALESCE(verification_status, CASE WHEN verified_at IS NOT NULL THEN 'confirmed' ELSE 'pending' END) AS status, verification_method AS "verificationMethod", verified_by AS "verifiedBy" FROM content_video_external_identities WHERE video_id=$1 ORDER BY source_key`, [id]),
    queryRows<Record<string, unknown>>(database, `SELECT m.metric_date AS "date", m.play_count AS "playCount", m.like_count AS "likeCount", m.comment_count AS "commentCount", m.share_count AS "shareCount", m.ad_spend_cents AS "adSpendCents", m.attributed_payment_cents AS "attributedPaymentCents" FROM content_videos v ${effectiveMetricDailyJoin} WHERE v.id=$1 ORDER BY m.metric_date`, [id])
  ]);
  return { video: masked(mapVideo(row), permissions.canViewMetrics), scenes, labels, identities, trend: permissions.canViewMetrics ? trend : trend.map((item) => ({ ...item, adSpendCents: null, attributedPaymentCents: null })), permissions };
}

export async function updateContentVideo(database: StagingDatabase, id: string, input: Record<string, unknown>, actor: string) {
  const existing = await queryOne<{ id: string }>(database, 'SELECT id FROM content_videos WHERE id=$1 AND status <> $2', [id, 'archived']);
  if (!existing) throw new ContentManagementError(404, 'CONTENT_VIDEO_NOT_FOUND', '未找到该视频。');
  const title = stringValue(input.title, 500); const note = stringValue(input.note, 3000); const ownerName = stringValue(input.ownerName, 120);
  const productId = input.productId === null ? null : stringValue(input.productId, 120) || undefined;
  if (productId) { const product = await queryOne(database, 'SELECT product_id FROM products WHERE product_id=$1 AND status NOT IN ($2, $3)', [productId, 'archived', '已归档']); if (!product) throw new ContentManagementError(422, 'CONTENT_PRODUCT_INVALID', '关联产品不存在或已归档。'); }
  const updateSql: string[] = []; const values: unknown[] = [];
  const add = (column: string, value: unknown) => { values.push(value); updateSql.push(`${column}=$${values.length}`); };
  if (title) add('title', title); if ('note' in input) add('note', note || null); if ('ownerName' in input) add('owner_name', ownerName || null); if ('productId' in input) add('product_id', productId ?? null);
  for (const field of ['promotionStatus', 'reviewStatus'] as const) {
    if (!(field in input)) continue;
    const value = stringValue(input[field], 80);
    const allowed = field === 'promotionStatus' ? contentPromotionStatuses : contentReviewStatuses;
    if (!allowed.has(value)) throw new ContentManagementError(422, 'CONTENT_STATUS_INVALID', '复盘或推广状态不受支持。');
    add(field === 'promotionStatus' ? 'promotion_status' : 'review_status', value);
  }
  const sceneIds = stringArray(input.sceneIds); const labelIds = stringArray(input.labelIds);
  await database.transaction(async (tx) => {
    const locked = await queryOne<{ id: string }>(tx, "SELECT id FROM content_videos WHERE id=$1 AND status <> 'archived' FOR UPDATE", [id]);
    if (!locked) throw new ContentManagementError(404, 'CONTENT_VIDEO_NOT_FOUND', '未找到该视频。');
    const before = await readContentVideoBusinessFields(tx, id);
    const validateIds = async (table: 'content_promotion_scenes' | 'content_labels', ids: string[], code: string, message: string) => {
      if (!ids.length) return;
      const found = await queryRows<{ id: string }>(tx, `SELECT id FROM ${table} WHERE id = ANY($1::text[]) AND status = 'active'`, [ids]);
      if (found.length !== ids.length) throw new ContentManagementError(422, code, message);
    };
    if ('sceneIds' in input) await validateIds('content_promotion_scenes', sceneIds, 'CONTENT_SCENE_INVALID', '存在不存在或已停用的推广场景。');
    if ('labelIds' in input) await validateIds('content_labels', labelIds, 'CONTENT_LABEL_INVALID', '存在不存在或已停用的数据标签。');
    if (updateSql.length) { updateSql.push('updated_at=CURRENT_TIMESTAMP'); values.push(id); await tx.query(`UPDATE content_videos SET ${updateSql.join(', ')} WHERE id=$${values.length}`, values); }
    if ('sceneIds' in input) { await tx.query('DELETE FROM content_video_promotion_scenes WHERE video_id=$1', [id]); for (const sceneId of sceneIds) await tx.query('INSERT INTO content_video_promotion_scenes(video_id, scene_id) SELECT $1, id FROM content_promotion_scenes WHERE id=$2 AND status=$3 ON CONFLICT DO NOTHING', [id, sceneId, 'active']); }
    if ('labelIds' in input) { await tx.query('DELETE FROM content_video_labels WHERE video_id=$1', [id]); for (const labelId of labelIds) await tx.query('INSERT INTO content_video_labels(video_id, label_id) SELECT $1, id FROM content_labels WHERE id=$2 AND status=$3 ON CONFLICT DO NOTHING', [id, labelId, 'active']); }
    const after = await readContentVideoBusinessFields(tx, id);
    await tx.query('INSERT INTO content_change_logs(id, video_id, action, actor_name, summary_json) VALUES($1,$2,$3,$4,$5)', [randomUUID(), id, 'content.video.updated', actor, JSON.stringify({ changedFields: Object.keys(input).filter((key) => !['adSpendCents', 'attributedPaymentCents'].includes(key)), before, after })]);
  });
  return { id, updated: true };
}

export async function getContentDashboard(database: StagingDatabase, input: Record<string, unknown>, permissions: ContentMetricsPermission) {
  const filters = normalizeContentFilters(input); const values: unknown[] = []; const clause = where(filters, values);
  const summary = await queryOne<Record<string, unknown>>(database, `SELECT COUNT(DISTINCT v.id)::int AS videos, COUNT(DISTINCT v.account_id)::int AS accounts, ${metricSql} ${joins} WHERE ${clause}`, values);
  const trendValues: unknown[] = []; const trendClause = where(filters, trendValues);
  const trend = await queryRows<Record<string, unknown>>(database, `SELECT m.metric_date AS "date", ${completeMetricSumSql('play_count')} AS "playCount", ${completeMetricSumSql('ad_spend_cents')} AS "adSpendCents", ${completeMetricSumSql('attributed_payment_cents')} AS "attributedPaymentCents" ${joins} WHERE ${trendClause} AND m.metric_date IS NOT NULL GROUP BY m.metric_date ORDER BY m.metric_date`, trendValues);
  const groupRows = await getGroupAnalysis(database, { ...input, groupBy: stringValue(input.groupBy) || 'account' }, permissions);
  const rankValues: unknown[] = []; const rankClause = where(filters, rankValues);
  const rankings = await queryRows<Record<string, unknown>>(database, `${videoSelect()} WHERE ${rankClause} GROUP BY ${videoGroupBy} ORDER BY ${completeMetricSumSql('play_count')} DESC NULLS LAST, v.published_at DESC NULLS LAST, v.id ASC LIMIT 8`, rankValues);
  const base = summary ?? {};
  const spend = base.ad_spend_cents == null ? null : Number(base.ad_spend_cents);
  const payment = base.attributed_payment_cents == null ? null : Number(base.attributed_payment_cents);
  const orders = base.orders_count == null ? null : Number(base.orders_count);
  const safeSummary = masked({ videos: Number(base.videos ?? 0), accounts: Number(base.accounts ?? 0), playCount: base.play_count == null ? null : Number(base.play_count), likeCount: base.like_count == null ? null : Number(base.like_count), commentCount: base.comment_count == null ? null : Number(base.comment_count), shareCount: base.share_count == null ? null : Number(base.share_count), adSpendCents: spend, attributedPaymentCents: payment, ordersCount: orders, paymentRoi: spend == null || payment == null ? null : contentPaymentRoi(spend, payment) }, permissions.canViewMetrics);
  return { summary: safeSummary, trend: permissions.canViewMetrics ? trend : trend.map((item) => ({ ...item, adSpendCents: null, attributedPaymentCents: null })), groupRows: groupRows.rows, rankings: rankings.map(mapVideo).map((row) => masked(row, permissions.canViewMetrics)), freshness: { latestAt: base.fresh_at ?? null, status: contentFreshnessStatus(base.fresh_at), sources: 'source_primary + daily metrics' }, coverage: { status: base.coverage_status ?? 'not_available', note: '以各已接入或手工补录源的最近同步时间与覆盖状态为准。' }, permissions };
}

export async function getGroupAnalysis(database: StagingDatabase, input: Record<string, unknown>, permissions: ContentMetricsPermission) {
  const groupBy = stringValue(input.groupBy) || 'account'; if (!groupFields.has(groupBy)) throw new ContentManagementError(422, 'CONTENT_GROUP_FIELD_INVALID', '该字段暂不支持分组。');
  const filters = normalizeContentFilters(input); const values: unknown[] = []; const clause = where(filters, values);
  const identityExpression = identityStatusExpression;
  const group = ({
    account: ['a.id', 'a.account_name'],
    accountGroup: ["COALESCE(ag.id, '__ungrouped__')", "COALESCE(ag.name, '未分组')"],
    creator: ["COALESCE(c.id, '__self_operated__')", "COALESCE(c.creator_name, '自营账号')"],
    ownershipType: ['v.ownership_type', 'v.ownership_type'],
    product: ["COALESCE(p.product_id, '__unlinked__')", "COALESCE(p.product_name, '待关联产品')"],
    promotionScene: ["COALESCE(s.id, '__unmarked_scene__')", "COALESCE(s.name, '未标记场景')"],
    label: ["COALESCE(l.id, '__unmarked_label__')", "COALESCE(l.name, '未标记标签')"],
    reviewStatus: ['v.review_status', 'v.review_status'],
    promotionStatus: ['v.promotion_status', 'v.promotion_status'],
    owner: ["COALESCE(v.owner_name, '未分配负责人')", "COALESCE(v.owner_name, '未分配负责人')"],
    source: ['source_dimension.value', 'source_dimension.value'],
    identityStatus: [identityExpression, identityExpression],
    publishedDay: ["COALESCE(SUBSTR(v.published_at,1,10), '未发布')", "COALESCE(SUBSTR(v.published_at,1,10), '未发布')"],
    publishedMonth: ["COALESCE(SUBSTR(v.published_at,1,7), '未发布')", "COALESCE(SUBSTR(v.published_at,1,7), '未发布')"]
  } as Record<string, [string, string]>)[groupBy];
  const extraJoins = groupBy === 'accountGroup' ? " LEFT JOIN content_account_group_members agm ON agm.account_id=v.account_id LEFT JOIN content_account_groups ag ON ag.id=agm.group_id AND ag.status='active'" : groupBy === 'promotionScene' ? " LEFT JOIN content_video_promotion_scenes vps ON vps.video_id=v.id LEFT JOIN content_promotion_scenes s ON s.id=vps.scene_id AND s.status='active'" : groupBy === 'label' ? " LEFT JOIN content_video_labels vl ON vl.video_id=v.id LEFT JOIN content_labels l ON l.id=vl.label_id AND l.status='active'" : groupBy === 'source' ? ' CROSS JOIN LATERAL (SELECT v.source_primary AS value UNION SELECT source_metric.source_key FROM content_metric_daily source_metric WHERE source_metric.video_id=v.id UNION SELECT source_identity.source_key FROM content_video_external_identities source_identity WHERE source_identity.video_id=v.id) source_dimension' : '';
  const groupExpressions = group[0] === group[1] ? group[0] : `${group[0]}, ${group[1]}`;
  const rows = await queryRows<Record<string, unknown>>(database, `SELECT ${group[0]} AS "key", ${group[1]} AS "value", COUNT(DISTINCT v.id)::int AS "videos", ${completeMetricSumSql('play_count')} AS "playCount", ${completeMetricSumSql('like_count')} AS "likeCount", ${completeMetricSumSql('comment_count')} AS "commentCount", ${completeMetricSumSql('share_count')} AS "shareCount", ${completeMetricSumSql('ad_spend_cents')} AS "adSpendCents", ${completeMetricSumSql('attributed_payment_cents')} AS "attributedPaymentCents", CASE WHEN COUNT(m.metric_exists)>0 AND COUNT(m.ad_spend_cents)=COUNT(m.metric_exists) AND COUNT(m.attributed_payment_cents)=COUNT(m.metric_exists) AND SUM(m.ad_spend_cents)>0 THEN ROUND((SUM(m.attributed_payment_cents)::numeric / SUM(m.ad_spend_cents)::numeric),4) ELSE NULL END AS "paymentRoi", MAX(m.source_fresh_at) AS "freshnessAt", CASE WHEN COUNT(m.metric_exists)=0 THEN 'not_available' WHEN BOOL_AND(m.coverage_status='complete') THEN 'complete' ELSE 'partial' END AS coverage ${joins}${extraJoins} WHERE ${clause} GROUP BY ${groupExpressions} ORDER BY "playCount" DESC NULLS LAST, "value" ASC` , values);
  const overlap = groupBy === 'accountGroup' || groupBy === 'promotionScene' || groupBy === 'label' || groupBy === 'source';
  return { groupBy, rows: rows.map((row) => masked(row, permissions.canViewMetrics)), warning: overlap ? '该多选字段的分组会重复计入同一视频；各分组之和不可直接相加。' : null, permissions };
}

export async function listContentOptions(database: StagingDatabase) {
  const [accounts, groups, creators, products, scenes, labels, sourceKinds, owners] = await Promise.all([
    queryRows(database, "SELECT id, account_name AS \"name\", account_handle AS \"handle\" FROM content_accounts WHERE status='active' ORDER BY account_name"),
    queryRows(database, "SELECT id, name FROM content_account_groups WHERE status='active' ORDER BY name"),
    queryRows(database, "SELECT id, creator_name AS \"name\", creator_type AS \"type\" FROM content_creators WHERE status='active' ORDER BY creator_name"),
    queryRows(database, "SELECT product_id AS id, product_name AS \"name\", product_code AS \"code\" FROM products WHERE status NOT IN ('archived','已归档') ORDER BY product_code"),
    queryRows(database, "SELECT id, name FROM content_promotion_scenes WHERE status='active' ORDER BY name"),
    queryRows(database, "SELECT id, name, color FROM content_labels WHERE status='active' ORDER BY name"),
    queryRows(database, `SELECT source_key AS id, source_key AS name FROM (
      SELECT source_primary AS source_key FROM content_videos WHERE status <> 'archived'
      UNION
      SELECT source_key FROM content_metric_daily
      UNION
      SELECT source_key FROM content_video_external_identities
    ) content_source_kinds WHERE source_key <> '' ORDER BY source_key`),
    queryRows(database, "SELECT DISTINCT owner_name AS id, owner_name AS name FROM content_videos WHERE status <> 'archived' AND COALESCE(owner_name, '') <> '' ORDER BY owner_name")
  ]);
  return { accounts, groups, creators, products, scenes, labels, sourceKinds, owners, filterFields: [...filterFields], groupFields: [...groupFields], ownershipTypes: ['self_operated', 'selected_alliance', 'douyin_miniprogram'] };
}
export async function listContentAccounts(database: StagingDatabase) {
  const [rows, creators] = await Promise.all([
    queryRows<Record<string, unknown>>(database, `SELECT a.id, a.platform, a.account_name AS "accountName", a.account_handle AS "accountHandle", a.status, ARRAY_REMOVE(ARRAY_AGG(DISTINCT g.name),NULL) AS groups, COUNT(DISTINCT v.id)::int AS "videoCount", MAX(m.source_fresh_at) AS "freshnessAt" FROM content_accounts a LEFT JOIN content_account_group_members gm ON gm.account_id=a.id LEFT JOIN content_account_groups g ON g.id=gm.group_id LEFT JOIN content_videos v ON v.account_id=a.id AND v.status <> 'archived' LEFT JOIN content_metric_daily m ON m.video_id=v.id GROUP BY a.id ORDER BY a.account_name`),
    queryRows<Record<string, unknown>>(database, `SELECT c.id, c.creator_name AS "creatorName", c.creator_handle AS "creatorHandle", c.creator_type AS "creatorType", c.status, COUNT(DISTINCT v.id)::int AS "videoCount", MAX(m.source_fresh_at) AS "freshnessAt" FROM content_creators c LEFT JOIN content_videos v ON v.creator_id=c.id AND v.status <> 'archived' LEFT JOIN content_metric_daily m ON m.video_id=v.id GROUP BY c.id ORDER BY c.creator_name`)
  ]);
  return { rows, creators };
}
export async function listContentAccountGroups(database: StagingDatabase) {
  return { rows: await queryRows(database, `SELECT g.id, g.name, g.status, COUNT(gm.account_id)::int AS "accountCount", ARRAY_REMOVE(ARRAY_AGG(gm.account_id),NULL) AS "accountIds" FROM content_account_groups g LEFT JOIN content_account_group_members gm ON gm.group_id=g.id GROUP BY g.id ORDER BY g.name`) };
}
export async function createContentAccountGroup(database: StagingDatabase, input: Record<string, unknown>, actor: string) {
  const name = stringValue(input.name, 80); if (!name) throw new ContentManagementError(422, 'CONTENT_ACCOUNT_GROUP_NAME_REQUIRED', '请输入账号组名称。');
  const accountIds = stringArray(input.accountIds, 200); const id = randomUUID();
  if (!accountIds.length) throw new ContentManagementError(422, 'CONTENT_ACCOUNT_GROUP_MEMBERS_REQUIRED', '请至少选择一个账号。');
  try {
    await database.transaction(async (tx) => {
      const accounts = await queryRows<{ id: string }>(tx, "SELECT id FROM content_accounts WHERE id = ANY($1::text[]) AND status='active'", [accountIds]);
      if (accounts.length !== accountIds.length) throw new ContentManagementError(422, 'CONTENT_ACCOUNT_GROUP_MEMBER_INVALID', '存在不存在或已停用的账号。');
      await tx.query('INSERT INTO content_account_groups(id,name,status) VALUES($1,$2,$3)', [id, name, 'active']);
      for (const accountId of accountIds) await tx.query('INSERT INTO content_account_group_members(group_id,account_id) SELECT $1,id FROM content_accounts WHERE id=$2 AND status=$3 ON CONFLICT DO NOTHING', [id, accountId, 'active']);
      await tx.query('INSERT INTO content_change_logs(id, action, actor_name, summary_json) VALUES($1,$2,$3,$4)', [randomUUID(), 'content.account-group.created', actor, JSON.stringify({ groupId: id, accountCount: accountIds.length })]);
    });
  } catch (error) {
    if (error instanceof ContentManagementError) throw error;
    throw new ContentManagementError(409, 'CONTENT_ACCOUNT_GROUP_DUPLICATE', '账号组名称已存在。');
  }
  return { id, name, accountIds };
}
export async function updateContentAccountGroup(database: StagingDatabase, id: string, input: Record<string, unknown>, actor: string) {
  const name = stringValue(input.name, 80); const accountIds = stringArray(input.accountIds, 200);
  if ('name' in input && !name) throw new ContentManagementError(422, 'CONTENT_ACCOUNT_GROUP_NAME_REQUIRED', '请输入账号组名称。');
  if ('accountIds' in input && !accountIds.length) throw new ContentManagementError(422, 'CONTENT_ACCOUNT_GROUP_MEMBERS_REQUIRED', '请至少选择一个账号。');
  const existing = await queryOne<{ id: string }>(database, "SELECT id FROM content_account_groups WHERE id=$1 AND status='active'", [id]);
  if (!existing) throw new ContentManagementError(404, 'CONTENT_ACCOUNT_GROUP_NOT_FOUND', '未找到该账号组。');
  try {
    await database.transaction(async (tx) => {
      if (name) await tx.query('UPDATE content_account_groups SET name=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2', [name, id]);
      if ('accountIds' in input) {
        const accounts = await queryRows<{ id: string }>(tx, "SELECT id FROM content_accounts WHERE id = ANY($1::text[]) AND status='active'", [accountIds]);
        if (accounts.length !== accountIds.length) throw new ContentManagementError(422, 'CONTENT_ACCOUNT_GROUP_MEMBER_INVALID', '存在不存在或已停用的账号。');
        await tx.query('DELETE FROM content_account_group_members WHERE group_id=$1', [id]);
        for (const accountId of accountIds) await tx.query('INSERT INTO content_account_group_members(group_id,account_id) SELECT $1,id FROM content_accounts WHERE id=$2 AND status=$3 ON CONFLICT DO NOTHING', [id, accountId, 'active']);
      }
      await tx.query('INSERT INTO content_change_logs(id, action, actor_name, summary_json) VALUES($1,$2,$3,$4)', [randomUUID(), 'content.account-group.updated', actor, JSON.stringify({ groupId: id, renamed: Boolean(name), accountCount: 'accountIds' in input ? accountIds.length : undefined })]);
    });
  } catch (error) {
    if (error instanceof ContentManagementError) throw error;
    if (uniqueViolation(error)) throw new ContentManagementError(409, 'CONTENT_ACCOUNT_GROUP_DUPLICATE', '账号组名称已存在。');
    throw error;
  }
  return { id, updated: true };
}
export async function listContentPromotionScenes(database: StagingDatabase) {
  return { rows: await queryRows(database, "SELECT id,name,status,created_at AS \"createdAt\" FROM content_promotion_scenes WHERE status='active' ORDER BY name") };
}
export async function createContentPromotionScene(database: StagingDatabase, input: Record<string, unknown>) {
  const name = stringValue(input.name, 80); if (!name) throw new ContentManagementError(422, 'CONTENT_SCENE_NAME_REQUIRED', '请输入推广场景名称。');
  const id = randomUUID();
  try { await database.query('INSERT INTO content_promotion_scenes(id,name,status) VALUES($1,$2,$3)', [id, name, 'active']); }
  catch { throw new ContentManagementError(409, 'CONTENT_SCENE_DUPLICATE', '该推广场景已存在。'); }
  return { id, name };
}
export async function listContentSources(database: StagingDatabase, canViewCredentialMetadata = false) {
  const [runs, readinessRows, applications] = await Promise.all([
    queryRows<Record<string, unknown>>(database, `SELECT DISTINCT ON (source_key) source_key AS "sourceKey", status, started_at AS "startedAt", finished_at AS "finishedAt", freshness_at AS "freshnessAt", coverage_status AS coverage FROM content_sync_runs ORDER BY source_key, started_at DESC`),
    queryRows<Record<string, unknown>>(database, `SELECT source_key AS "sourceKey", setup_progress_json AS "setupProgress", updated_at AS "updatedAt" FROM content_source_readiness`),
    listContentSourceApplications(database)
  ]);
  const runBySource = new Map(runs.map((run) => [String(run.sourceKey), run]));
  const readinessBySource = new Map(readinessRows.map((row) => [String(row.sourceKey), parseStoredReadiness(row)]));
  return contentSources.map((source) => {
    const run = runBySource.get(source.key);
    const successfulManualRun = source.key === 'manual' && (run?.status === 'completed' || run?.status === 'success');
    return {
      ...source,
      configuration: contentSourceConfigurations[source.key],
      applicationSetup: sourceApplicationSetup(source.key, applications, canViewCredentialMetadata),
      dataCoverage: { mode: 'all_supported' as const, scopes: contentSourceScopeDefinitions[source.key] },
      setupGuide: contentSourceSetupGuides[source.key],
      status: successfulManualRun ? 'available' : 'not_configured',
      integration: source.key === 'manual' ? 'manual' : 'unconfigured',
      lastRunStatus: run?.status ?? null,
      startedAt: run?.startedAt ?? null,
      finishedAt: run?.finishedAt ?? null,
      freshnessAt: run?.freshnessAt ?? null,
      coverage: run?.coverage ?? (source.key === 'manual' ? 'not_imported' : 'not_configured'),
      summary: syncRunSummary(run?.status, run?.coverage),
      readiness: readinessBySource.get(source.key) ?? parseStoredReadiness(undefined)
    };
  });
}

export async function saveContentSourceReadiness(database: StagingDatabase, sourceKeyInput: unknown, input: unknown) {
  const sourceKey = contentSourceKey(sourceKeyInput);
  const readiness = validateReadinessInput(sourceKey, input);
  const row = await queryOne<Record<string, unknown>>(database, `INSERT INTO content_source_readiness(source_key, setup_progress_json)
    VALUES($1,$2)
    ON CONFLICT(source_key) DO UPDATE SET setup_progress_json=EXCLUDED.setup_progress_json, updated_at=CURRENT_TIMESTAMP
    RETURNING source_key AS "sourceKey", setup_progress_json AS "setupProgress", updated_at AS "updatedAt"`, [sourceKey, JSON.stringify(readiness.setupProgress)]);
  return { sourceKey, readiness: parseStoredReadiness(row) };
}
function syncRunSummary(status: unknown, coverage: unknown) {
  const normalizedStatus = stringValue(status, 40) || 'not_configured';
  const normalizedCoverage = stringValue(coverage, 40) || 'not_configured';
  const coverageLabel = ({ complete: '完整覆盖', partial: '部分覆盖', manual_only: '仅手工录入', not_imported: '尚未导入', not_available: '暂无可用指标', not_configured: '未配置' } as Record<string, string>)[normalizedCoverage] ?? '待验证';
  if (normalizedStatus === 'completed' || normalizedStatus === 'success') return `同步完成；覆盖状态：${coverageLabel}。`;
  if (normalizedStatus === 'failed' || normalizedStatus === 'error') return '同步未完成；请由具备同步管理权限的人员检查配置。';
  if (normalizedStatus === 'running') return '同步进行中。';
  return `尚未配置或未执行同步；覆盖状态：${coverageLabel}。`;
}
export async function listContentSyncRuns(database: StagingDatabase) {
  const rows = await queryRows<Record<string, unknown>>(database, 'SELECT id, source_key AS "sourceKey", status, started_at AS "startedAt", finished_at AS "finishedAt", freshness_at AS "freshnessAt", coverage_status AS coverage, records_read AS "recordsRead", records_written AS "recordsWritten" FROM content_sync_runs ORDER BY started_at DESC LIMIT 100');
  return { rows: rows.map((row) => ({ ...row, summary: syncRunSummary(row.status, row.coverage) })) };
}
export async function createContentLabel(database: StagingDatabase, input: Record<string, unknown>) { const name = stringValue(input.name, 80); if (!name) throw new ContentManagementError(422, 'CONTENT_LABEL_NAME_REQUIRED', '请输入标签名称。'); const id = randomUUID(); try { await database.query('INSERT INTO content_labels(id,name,color,status) VALUES($1,$2,$3,$4)', [id, name, stringValue(input.color, 30) || null, 'active']); } catch { throw new ContentManagementError(409, 'CONTENT_LABEL_DUPLICATE', '该标签已存在。'); } return { id, name }; }
export async function listContentLabels(database: StagingDatabase) { return { rows: await queryRows(database, "SELECT id,name,color,status,created_at AS \"createdAt\" FROM content_labels WHERE status='active' ORDER BY name") }; }
export async function listContentSavedViews(database: StagingDatabase, userId: string) { return { rows: await queryRows(database, 'SELECT id,name,view_kind AS "viewKind",config_json AS "config",false AS "isShared",updated_at AS "updatedAt" FROM content_saved_views WHERE user_id=$1 ORDER BY updated_at DESC', [userId]) }; }
export async function createContentSavedView(database: StagingDatabase, userId: string, input: Record<string, unknown>) {
  const name=stringValue(input.name,80); const viewKind=stringValue(input.viewKind,80) || 'videos';
  if (!name) throw new ContentManagementError(422,'CONTENT_VIEW_NAME_REQUIRED','请输入视图名称。');
  if (!['videos', 'dashboard'].includes(viewKind)) throw new ContentManagementError(422, 'CONTENT_VIEW_KIND_INVALID', '该视图类型不受支持。');
  if (input.isShared === true) throw new ContentManagementError(422, 'CONTENT_VIEW_SHARING_UNSUPPORTED', '当前版本仅支持个人保存视图。');
  if (!input.config || typeof input.config !== 'object' || Array.isArray(input.config)) throw new ContentManagementError(422, 'CONTENT_VIEW_CONFIG_INVALID', '保存视图配置格式不正确。');
  const config = input.config as Record<string, unknown>; const serializedConfig = JSON.stringify(config);
  if (Buffer.byteLength(serializedConfig, 'utf8') > 16 * 1024) throw new ContentManagementError(422, 'CONTENT_VIEW_CONFIG_TOO_LARGE', '保存视图配置过大。');
  const id=randomUUID(); const isShared=false;
  await database.query('INSERT INTO content_saved_views(id,user_id,name,view_kind,config_json,is_shared) VALUES($1,$2,$3,$4,$5,$6)', [id,userId,name,viewKind,serializedConfig,isShared]);
  return {id,name,viewKind,config,isShared};
}
