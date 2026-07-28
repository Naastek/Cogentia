export type PlatformCode =
  | 'taobao'
  | 'tmall'
  | 'jd'
  | 'douyin'
  | 'weixin_shop'
  | 'pinduoduo'
  | 'xiaohongshu';

export type AuthMode = 'official_oauth' | 'self_developed' | 'service_provider' | 'file_fallback';

export type AuthorizationStepKey =
  | 'eligibility_confirmed'
  | 'application_created'
  | 'credentials_saved'
  | 'permissions_requested'
  | 'callback_configured'
  | 'shop_authorized'
  | 'data_validated'
  | 'sync_enabled';

export interface CredentialFieldDefinition {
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
}

export interface PermissionGroupDefinition {
  key: string;
  label: string;
  requirement: 'required' | 'conditional';
  note: string;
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

export interface PlatformGuideStep {
  key: AuthorizationStepKey;
  label: string;
  description: string;
  completionMode: 'manual' | 'system' | 'adapter';
  location: string;
  validation: string;
  documentUrl: string | null;
  blocker: string | null;
  /** The official console or documentation page a colleague should open for this step. */
  actionUrl: string | null;
  actionLabel: string | null;
  /** True when the linked destination requires the platform account to be signed in. */
  loginRequired: boolean;
  /** Small, non-sensitive tasks that make a draft safely resumable. */
  checklist: Array<{
    id: string;
    label: string;
    required: boolean;
  }>;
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
  credentialFields: CredentialFieldDefinition[];
  permissionGroups: PermissionGroupDefinition[];
  securityRequirements: PlatformRequirementItem[];
  dataDomains: PlatformDataDomain[];
  officialDocuments: PlatformOfficialDocument[];
  steps: PlatformGuideStep[];
}

interface StepCopy {
  eligibility: { description: string; location: string; validation: string; documentUrl: string };
  application: { description: string; location: string; validation: string; documentUrl: string };
  permissions: { description: string; location: string; validation: string; documentUrl: string };
  callback: { description: string; location: string; validation: string; documentUrl?: string; blocker?: string };
  shop: { description: string; location: string; validation: string; documentUrl?: string; blocker?: string };
  data: { description: string; validation: string };
  sync: { description: string; validation: string };
}

const adapterBlocker = 'Cogentia 当前尚未上线该平台的真实适配器；此步骤只能由服务端验权后完成。';

function field(
  key: string,
  label: string,
  secret: boolean,
  help: string,
  required = true,
  validation?: CredentialFieldDefinition['validation']
): CredentialFieldDefinition {
  return {
    key,
    label,
    secret,
    required,
    placeholder: required ? `请输入 ${label}` : `选填 ${label}`,
    help,
    ...(validation ? { validation } : {})
  };
}

function domain(
  key: string,
  label: string,
  requirement: PlatformDataDomain['requirement'],
  availability: PlatformDataDomain['availability'],
  delivery: string,
  scope: string,
  history: string,
  analytics: string,
  sensitive = false
): PlatformDataDomain {
  return { key, label, requirement, availability, delivery, scope, history, analytics, sensitive };
}

function steps(copy: StepCopy): PlatformGuideStep[] {
  return [
    {
      key: 'eligibility_confirmed',
      label: '确认接入资格与应用类型',
      description: copy.eligibility.description,
      completionMode: 'manual',
      location: copy.eligibility.location,
      validation: copy.eligibility.validation,
      documentUrl: copy.eligibility.documentUrl,
      blocker: null,
      actionUrl: copy.eligibility.documentUrl,
      actionLabel: '打开官方接入说明',
      loginRequired: false,
      checklist: [
        { id: 'eligibility.confirm-identity', label: '已确认申请主体、店铺类型与服务范围', required: true },
        { id: 'eligibility.confirm-mode', label: '已确认使用的平台应用类型与接入模式', required: true }
      ]
    },
    {
      key: 'application_created',
      label: '创建并通过平台应用审核',
      description: copy.application.description,
      completionMode: 'manual',
      location: copy.application.location,
      validation: copy.application.validation,
      documentUrl: copy.application.documentUrl,
      blocker: null,
      actionUrl: copy.application.documentUrl,
      actionLabel: '打开平台应用入口',
      loginRequired: true,
      checklist: [
        { id: 'application.prepare-materials', label: '已备齐平台要求的主体与审核材料', required: true },
        { id: 'application.submit-or-create', label: '已在平台控制台创建或提交应用', required: true }
      ]
    },
    {
      key: 'credentials_saved',
      label: '保存应用身份凭证',
      description: '把平台签发的应用身份字段保存到 Cogentia 加密凭证库；访问令牌不在此处手工粘贴。',
      completionMode: 'system',
      location: 'Cogentia → 平台连接中心 → 当前连接 → 凭证设置',
      validation: '凭证字段完整且按当前版本加密保存；原值不回显。',
      documentUrl: copy.application.documentUrl,
      blocker: null,
      actionUrl: copy.application.documentUrl,
      actionLabel: '查看凭证获取说明',
      loginRequired: true,
      // This step is derived from the encrypted credential record. A second
      // manual checklist would diverge when credentials are saved first.
      checklist: []
    },
    {
      key: 'permissions_requested',
      label: '申请只读数据权限',
      description: copy.permissions.description,
      completionMode: 'manual',
      location: copy.permissions.location,
      validation: copy.permissions.validation,
      documentUrl: copy.permissions.documentUrl,
      blocker: null,
      actionUrl: copy.permissions.documentUrl,
      actionLabel: '打开权限申请说明',
      loginRequired: true,
      checklist: [
        { id: 'permissions.read-only', label: '已申请订单、商品库存与售后等只读权限', required: true },
        { id: 'permissions.record-status', label: '已记录平台审核或开通状态', required: true }
      ]
    },
    {
      key: 'callback_configured',
      label: '配置实时事件与安全校验',
      description: copy.callback.description,
      completionMode: 'adapter',
      location: copy.callback.location,
      validation: copy.callback.validation,
      documentUrl: copy.callback.documentUrl ?? null,
      blocker: copy.callback.blocker ?? adapterBlocker,
      actionUrl: copy.callback.documentUrl ?? null,
      actionLabel: copy.callback.documentUrl ? '查看消息与回调说明' : null,
      loginRequired: true,
      // A platform page may be readable now, but this is not a user-completable
      // task until Cogentia has generated a callback address and adapter.
      checklist: []
    },
    {
      key: 'shop_authorized',
      label: '授权并验证店铺',
      description: copy.shop.description,
      completionMode: 'adapter',
      location: copy.shop.location,
      validation: copy.shop.validation,
      documentUrl: copy.shop.documentUrl ?? null,
      blocker: copy.shop.blocker ?? adapterBlocker,
      actionUrl: copy.shop.documentUrl ?? null,
      actionLabel: copy.shop.documentUrl ? '查看店铺授权说明' : null,
      loginRequired: true,
      checklist: []
    },
    {
      key: 'data_validated',
      label: '逐数据域验读与历史回补',
      description: copy.data.description,
      completionMode: 'adapter',
      location: 'Cogentia 服务端数据接入任务',
      validation: copy.data.validation,
      documentUrl: null,
      blocker: adapterBlocker,
      actionUrl: null,
      actionLabel: null,
      loginRequired: false,
      checklist: []
    },
    {
      key: 'sync_enabled',
      label: '启用自动分析与监控',
      description: copy.sync.description,
      completionMode: 'adapter',
      location: 'Cogentia → 平台连接中心 → 数据质量验收',
      validation: copy.sync.validation,
      documentUrl: null,
      blocker: adapterBlocker,
      actionUrl: null,
      actionLabel: null,
      loginRequired: false,
      checklist: []
    }
  ];
}

const tradePermissions: PermissionGroupDefinition[] = [
  { key: 'trade', label: '订单与交易', requirement: 'required', note: '读取订单及状态变化；不申请发货、改价等写权限。' },
  { key: 'product', label: '商品、SKU 与库存', requirement: 'required', note: '读取商品、规格和库存；库存写入默认关闭。' },
  { key: 'refund', label: '退款与售后', requirement: 'required', note: '读取退款/售后单及状态变化，不执行审核或退款写操作。' },
  { key: 'logistics', label: '物流', requirement: 'conditional', note: '按平台实际开放范围验权，未通过前不显示为可用。' },
  { key: 'customer_service', label: '客服或客诉', requirement: 'conditional', note: '仅在官方接口与应用权限均明确开放时接入，不承诺完整聊天历史。' }
];

const alibabaDocuments: PlatformOfficialDocument[] = [
  {
    title: '自研电商后台系统开发指引',
    url: 'https://developer.alibaba.com/docs/doc.htm?articleId=118848&docType=1&source=search&treeId=796',
    note: '应用资格、部署与数据安全的主要入口。'
  },
  {
    title: '用户授权介绍',
    url: 'https://developer.alibaba.com/docs/doc.htm?articleId=102635&docType=1&treeId=1',
    note: '店铺授权、授权码与令牌处理。'
  },
  {
    title: '应用权限申请说明',
    url: 'https://developer.alibaba.com/docs/doc.htm?articleId=120369&docType=1&source=search&treeId=726',
    note: '数据权限需按应用类型和业务用途逐项申请。'
  },
  {
    title: '消息服务使用介绍',
    url: 'https://developer.alibaba.com/docs/doc.htm?articleId=101663&docType=1&treeId=2',
    note: '实时变化消息用于触发 API 复查。'
  }
];

const alibabaDomains: PlatformDataDomain[] = [
  domain('orders', '订单与交易', 'required', 'documented', 'API 轮询 + 消息触发复查', '订单、支付与状态变化', '首次通常只能回补平台允许的近期开窗，按实际最早返回日期记录覆盖范围。', '销售、客单、渠道与履约监控。', true),
  domain('products_inventory', '商品、SKU 与库存', 'required', 'documented', 'API 轮询', '商品、规格、上下架与库存', '首次全量以接口分页和权限为准。', '商品结构、缺货与动销分析。'),
  domain('refunds', '退款与售后', 'required', 'documented', 'API 轮询 + 可用消息', '退款、退货退款与售后状态', '独立于订单回补，按退款接口实际时间窗执行。', '退款率、售后原因与异常监控。', true),
  domain('logistics', '物流履约', 'recommended', 'documented', 'API 轮询 + 可用消息', '发货与物流状态', '只读取授权接口实际返回的轨迹/节点。', '发货时效、签收与履约异常。', true),
  domain('customer_service', '客服与服务问题', 'optional', 'conditional', '权限探测后决定', '千牛客服、工单或问题摘要', '公开基础电商权限不保证完整历史会话。', '问题主题与服务质量分析；未验权前关闭。', true)
];

const taobaoMainDocument = alibabaDocuments[0].url;

const taobaoProfile: PlatformSetupProfile = {
  profileVersion: 2,
  credentialSchemaVersion: 'taobao-v2',
  recommendedAuthMode: 'official_oauth',
  portalName: '淘宝开放平台',
  applicationPath: {
    title: '开放平台应用 + 逐店授权',
    summary: 'App Key 和 App Secret 只证明应用身份；每家店仍需独立授权，且每个数据域都要单独申请和验权。',
    location: '淘宝开放平台 → 控制台 → 应用管理',
    eligibility: [
      { label: '先确认应用类别', detail: '淘宝集市卖家不要直接套用面向天猫品牌商的“自研电商后台”资格路径，应以控制台可申请的应用类型为准。', requirement: 'required' },
      { label: '应用主体一致', detail: '应用主体、运营店铺与数据用途需满足平台审核要求。', requirement: 'required' },
      { label: '敏感数据部署', detail: '涉及 R2/W2 等敏感数据时，需按聚石塔与奇门出塔规则评估部署和字段范围。', requirement: 'conditional' }
    ],
    alternateRoutes: [
      { title: '天猫品牌商自研后台', detail: '属于另一套资格与部署约束；若主要连接天猫旗舰店，请改选天猫并按其路径申请。', availability: 'separate_product' }
    ]
  },
  authorization: {
    model: '应用身份 + 每店 OAuth 授权 + 分数据域权限',
    perShop: true,
    tokenHandling: '授权码由 Cogentia 服务端回调换取并加密保存访问/刷新令牌；用户不手填店铺 Token。',
    warning: 'App Key 与 App Secret 不足以拉取淘宝全部数据，也不代表店铺、接口包或敏感字段已经授权。'
  },
  credentialFields: [
    field('appKey', 'App Key', false, '在淘宝开放平台应用详情中获取。'),
    field('appSecret', 'App Secret', true, '仅由服务端加密保存，保存后不再回显。')
  ],
  permissionGroups: tradePermissions,
  securityRequirements: [
    { label: '聚石塔与奇门', detail: '敏感交易数据可能要求在聚石塔内处理；出塔数据需按奇门场景和字段审批。', requirement: 'conditional' },
    { label: '最小权限', detail: 'Cogentia 当前只规划只读分析权限，不申请发货、改价或退款写入。', requirement: 'required' }
  ],
  dataDomains: alibabaDomains,
  officialDocuments: alibabaDocuments,
  steps: steps({
    eligibility: { description: '确认控制台可申请的应用类型、主体资格，以及是否触发聚石塔/奇门要求。', location: '淘宝开放平台 → 应用管理 / 资质审核', validation: '应用类型与店铺主体匹配，敏感数据路径已确认。', documentUrl: taobaoMainDocument },
    application: { description: '创建应用并完成平台审核，取得 App Key 与 App Secret。', location: '淘宝开放平台 → 控制台 → 应用管理', validation: '应用状态可用且已取得应用凭证。', documentUrl: taobaoMainDocument },
    permissions: { description: '按订单、商品库存、退款售后、物流逐项申请只读权限；客服能力单独确认。', location: '淘宝开放平台 → 应用 → 权限管理', validation: '所选数据域在控制台显示已开通，最终仍需 API 验读。', documentUrl: taobaoMainDocument },
    callback: { description: '订阅可用的交易/商品消息，并由消息触发 API 复查；不能只依赖消息载荷入库。', location: '淘宝开放平台 → 应用 → 消息服务', validation: '服务端验签、接收测试消息并成功复查对应资源。', documentUrl: alibabaDocuments[3].url },
    shop: { description: '每家店由管理员完成授权，Cogentia 服务端交换并维护访问令牌。', location: 'Cogentia 生成的淘宝授权入口 → 店铺管理员确认', validation: '逐店记录店铺身份、令牌有效期与分域验权结果。', documentUrl: alibabaDocuments[1].url },
    data: { description: '逐域执行只读探测，并记录订单/退款实际最早可回补日期、分页和限流结果。', validation: '订单、商品库存、退款与所选域均有样本；敏感字段符合出塔规则。' },
    sync: { description: '历史回补和增量任务稳定后，才开放销售、商品、退款和履约分析。', validation: '连续同步成功、延迟在阈值内、对账差异可解释，且令牌可刷新。' }
  })
};

const tmallProfile: PlatformSetupProfile = {
  ...taobaoProfile,
  credentialSchemaVersion: 'tmall-v2',
  recommendedAuthMode: 'self_developed',
  applicationPath: {
    title: '品牌商自研后台 + 逐店授权',
    summary: '适合具备自研 ERP/技术团队的天猫商家；平台审核、聚石塔部署、奇门出塔和每店授权是相互独立的前置条件。',
    location: '淘宝开放平台 → 自研电商后台系统申请',
    eligibility: [
      { label: '公司主体', detail: '申请主体需为公司，并满足平台公开的品牌商/天猫商家资格要求。', requirement: 'required' },
      { label: '自研能力证明', detail: '准备产品说明、软件著作权、源代码节选和技术团队材料。', requirement: 'required' },
      { label: '仅服务自有/集团店铺', detail: '公开自研路径面向自有或集团关联店铺，不等同于第三方 SaaS 服务商。', requirement: 'required' },
      { label: '聚石塔与奇门', detail: 'ERP 逻辑及敏感数据处理需满足入塔要求，出塔字段另行审批。', requirement: 'conditional' }
    ],
    alternateRoutes: [
      { title: '第三方服务商应用', detail: '为无关联的外部商家提供 SaaS 属于另一种平台身份，当前 Cogentia 连接尚未实现。', availability: 'not_available' }
    ]
  },
  authorization: {
    ...taobaoProfile.authorization,
    warning: '通过自研应用审核仍不等于获得全部 API、全部店铺或全部敏感字段。'
  },
  credentialFields: [
    field('appKey', 'App Key', false, '在淘宝开放平台已审核应用详情中获取。'),
    field('appSecret', 'App Secret', true, '仅由服务端加密保存，保存后不再回显。')
  ],
  steps: steps({
    eligibility: { description: '核对公司主体、天猫店铺、自研能力证明和仅服务自有/集团店铺等资格。', location: '淘宝开放平台 → 自研电商后台系统申请', validation: '材料齐全且业务范围符合公开准入说明。', documentUrl: taobaoMainDocument },
    application: { description: '提交产品与技术材料，完成自研应用审核并取得 App Key / App Secret。', location: '淘宝开放平台 → 自研应用审核', validation: '应用审核通过，部署和安全要求已明确。', documentUrl: taobaoMainDocument },
    permissions: { description: '按订单、商品库存、退款售后、物流逐项申请只读权限，并确认聚石塔内外边界。', location: '淘宝开放平台 → 应用 → 权限管理', validation: '权限已开通；敏感字段的聚石塔/奇门路径有明确批准。', documentUrl: taobaoMainDocument },
    callback: { description: '订阅可用消息，由事件触发接口复查并避免仅依赖消息载荷。', location: '淘宝开放平台 → 应用 → 消息服务', validation: '消息验签和 API 复查均通过。', documentUrl: alibabaDocuments[3].url },
    shop: { description: '每家自有或集团店铺分别授权，服务端维护令牌和权限有效期。', location: 'Cogentia 生成的天猫授权入口 → 店铺管理员确认', validation: '逐店授权状态、令牌有效期及权限层级可被服务端验证。', documentUrl: alibabaDocuments[1].url },
    data: { description: '在合规部署边界内逐域验读，并记录实际历史覆盖范围。', validation: '样本、分页、限流、敏感字段出塔和对账均通过。' },
    sync: { description: '历史回补和实时/增量任务稳定后，才开放自动分析和监控。', validation: '连续同步成功、延迟达标、令牌可刷新且对账差异可解释。' }
  })
};

const jdDocuments: PlatformOfficialDocument[] = [
  { title: '京东 JOS 开发者中心', url: 'https://jos.jd.com/', note: '当前开发者注册、应用管理、能力与文档入口；登录后页面为准。' },
  { title: 'JOS 当前签名工具', url: 'https://jos.jd.com/commontools?id=2', note: '当前工具明确使用 app_key、app_secret，并在 OAuth 场景使用 access_token。' },
  { title: '自主开发支持申请（旧 POP 帮助页）', url: 'https://help.jd.com/oapihelp/question-459.html', note: '仅作为联系 jos@jd.com 的历史线索；不要据此直接采用旧签名模型。' },
  { title: '旧 POP Merchant Key 验证说明', url: 'https://help.jd.com/oapihelp/question-470.html', note: '仅当京东支持明确要求旧 POP 路径时参考；当前连接不会与 JOS OAuth 凭证混用。' }
];

const jdProfile: PlatformSetupProfile = {
  profileVersion: 2,
  credentialSchemaVersion: 'jd-jos-oauth-v3',
  recommendedAuthMode: 'official_oauth',
  portalName: '京东 JOS 开放平台',
  applicationPath: {
    title: '京东 JOS 应用 + 店铺授权',
    summary: '当前公开 JOS 工具使用 App Key、App Secret 和 OAuth access_token。旧 POP Merchant Key/vender_id 来自早期帮助页，只有京东支持明确要求时才走独立旧路径，不能混入当前凭证。',
    location: '京东 JOS 开发者中心 → 登录后查看当前应用管理与能力申请',
    eligibility: [
      { label: '企业开发者与店铺主体', detail: '使用企业身份登录 JOS，并准备店铺 ID、店铺名称、商家类型和业务用途。', requirement: 'required' },
      { label: '确认当前商家数据能力', detail: '在登录后的能力/API 目录或通过 JOS 支持确认订单、商品、库存、售后等读取接口是否对当前主体开放。', requirement: 'required' },
      { label: '创建当前 JOS 应用', detail: '按当前控制台创建应用，取得 App Key / App Secret；access_token 应通过店铺授权流程由服务端交换，不手工粘贴。', requirement: 'required' },
      { label: '旧 POP 路径单独确认', detail: '如支持人员明确下发 Merchant Key/vender_id，需新建独立旧版适配方案；当前连接不接收这组旧凭证。', requirement: 'conditional' }
    ],
    alternateRoutes: [
      { title: '京东支持下发的旧 POP 商家 Key', detail: '旧帮助页使用 Merchant Key/vender_id 和旧网关。只有京东支持明确确认后再单独实现，当前连接不开放。', availability: 'not_available' },
      { title: '京东工业品 IOP', detail: 'IOP 使用 username/PIN、password、client_id/client_secret 和 24 小时 AccessToken，属于独立接入产品，当前连接不支持。', availability: 'not_available' }
    ]
  },
  authorization: {
    model: 'JOS 应用身份 + 店铺 OAuth 授权 + 分能力验权',
    perShop: true,
    tokenHandling: 'App Secret 只在服务端签名使用；店铺 access_token 由 Cogentia 授权回调交换、刷新和加密保存，不要求同事手工粘贴。',
    warning: '公开页面不足以确认每个商家数据 API 的当前准入。以登录后的 JOS 控制台和支持回复为准，不把旧 POP、当前 JOS 与工业品 IOP 混为一套配置。'
  },
  credentialFields: [
    field('appKey', 'App Key', false, '从当前 JOS 应用详情复制；用于标识 Cogentia 的京东应用。'),
    field('appSecret', 'App Secret', true, '仅由服务端加密保存和签名；保存后不再回显。')
  ],
  permissionGroups: tradePermissions,
  securityRequirements: [
    { label: '服务端时钟', detail: '请求时间需处于平台容许窗口；部署时应启用可靠的时间同步。', requirement: 'required' },
    { label: 'IP 白名单', detail: '仅当实际控制台要求时配置，不在通用页面中假设必填。', requirement: 'conditional' },
    { label: '最小只读范围', detail: '只申请分析所需读取接口，不启用价格、库存、发货等写能力。', requirement: 'required' }
  ],
  dataDomains: [
    domain('orders', '订单与交易', 'required', 'conditional', 'API 轮询 + 可用消息', '当前应用获批的订单与状态字段', '登录后确认接口，再以首次探测记录实际最早返回日期。', '销售、客单、履约与异常监控。', true),
    domain('products_inventory', '商品、SKU 与库存', 'required', 'conditional', 'API 轮询', '当前应用获批的商品、SKU 和库存', '按获批接口分页执行首次同步。', '动销、缺货和商品结构分析。'),
    domain('refunds', '售后与退货', 'required', 'conditional', 'API 轮询', '当前应用获批的售后、退货和退款状态', '独立回补并记录实际时间覆盖。', '售后率与原因监控。', true),
    domain('logistics', '物流履约', 'recommended', 'conditional', 'API / 消息探测', '当前应用获批的物流与配送状态', '以真实验权后的返回范围为准。', '发货与配送时效分析。', true),
    domain('customer_service', '客服会话', 'optional', 'unverified', '尚未确认', '咚咚会话或客服工单', '公开接口目录未确认普通聊天记录可读取。', '保持关闭，直到控制台权限和接口探测均通过。', true)
  ],
  officialDocuments: jdDocuments,
  steps: steps({
    eligibility: { description: '确认使用当前 JOS 应用接入，并在登录后的控制台或支持回复中确认商家数据能力；不要选择 IOP 或直接照搬旧 POP 网关。', location: '京东 JOS 开发者中心 → 当前能力/API 目录', validation: '企业主体、店铺归属、当前应用类型和可申请的数据能力均明确。', documentUrl: jdDocuments[0].url },
    application: { description: '在当前 JOS 控制台创建应用，取得 App Key / App Secret；如找不到商家数据入口，再携带用户 ID、店铺 ID、名称和商家类型联系 JOS 支持。', location: '京东 JOS 开发者中心 → 登录后的应用管理（菜单以当前页面为准）', validation: '当前 JOS 应用已创建并签发 App Key / App Secret；旧 POP Key 未混入。', documentUrl: jdDocuments[0].url },
    permissions: { description: '在当前应用能力/API 目录申请订单、商品库存、售后和物流只读能力；公开页面未提供稳定的精确菜单，客服保持待验证。', location: '登录后的 JOS 应用 → 当前能力或 API 权限页面', validation: '当前应用的读取能力已获批，最终由逐接口探测确认。', documentUrl: jdDocuments[0].url },
    callback: { description: '根据当前应用控制台实际开放的消息能力配置；Cogentia 生成回调地址前不要求同事填写。', location: '登录后的 JOS 应用消息配置（如当前应用开放）', validation: '若平台开放消息，则验签、重试和事件复查通过；否则明确记录轮询模式。', documentUrl: jdDocuments[0].url },
    shop: { description: '由店铺管理员通过 Cogentia 生成的京东授权入口授权；access_token 只由服务端交换和保存。', location: 'Cogentia 生成的京东店铺授权入口 → 京东确认页', validation: '服务端能验证店铺归属、授权范围和令牌有效期。', documentUrl: jdDocuments[1].url },
    data: { description: '逐域探测当前获批接口，记录最早历史日期、分页、限流和字段脱敏情况。', validation: '每个启用域均有真实样本、当前权限证据和可解释的历史边界。' },
    sync: { description: '在授权刷新、轮询/消息、延迟和对账稳定后启用自动分析与监控。', validation: '连续任务成功、令牌可刷新、数据延迟达标且无越权字段。' }
  })
};

const douyinDocuments: PlatformOfficialDocument[] = [
  { title: '开发者认证', url: 'https://op.jinritemai.com/docs/guide-docs/132/15', note: '企业开发者认证与审核要求。' },
  { title: '应用类型与创建', url: 'https://op.jinritemai.com/docs/guide-docs/8/17', note: '自用型应用、工具型应用与创建流程。' },
  { title: '商家自研应用接入', url: 'https://op.jinritemai.com/docs/api/140', note: '自有或关联店铺的接入路径。' },
  { title: '权限申请', url: 'https://op.jinritemai.com/docs/guide-docs/1447', note: '应用权限与增补权限流程。' },
  { title: '消息订阅', url: 'https://op.jinritemai.com/docs/guide-docs/216', note: '订单、商品与售后等事件消息。' }
];

const douyinProfile: PlatformSetupProfile = {
  profileVersion: 2,
  credentialSchemaVersion: 'douyin-v2',
  recommendedAuthMode: 'self_developed',
  portalName: '抖店开放平台',
  applicationPath: {
    title: '商家自研应用（自用型）',
    summary: '连接自有或关联店铺时选商家自研；为外部商家提供 SaaS 则需工具型/服务商应用和服务市场流程，不能混用。',
    location: '抖店开放平台 → 开发者认证 → 应用管理 → 应用中心',
    eligibility: [
      { label: '确认服务对象', detail: '只连接本企业自有或关联店铺时使用商家自研应用。', requirement: 'required' },
      { label: '企业开发者认证', detail: '先准备企业主体、统一社会信用代码和法定代表人等材料，完成开发者认证。', requirement: 'required' },
      { label: '应用审核', detail: '按所选数据域申请权限包并完成平台审核。', requirement: 'required' },
      { label: '服务端签名', detail: '所有调用由服务端使用 App Secret 签名，并保证系统时间准确。', requirement: 'required' }
    ],
    alternateRoutes: [
      { title: '工具型/服务商应用', detail: '面向无关联外部商家，需要服务市场入驻、上架和商家购买授权；当前 Cogentia 连接未实现。', availability: 'not_available' }
    ]
  },
  authorization: {
    model: '应用身份 + 每店授权 + 分权限包验权',
    perShop: true,
    tokenHandling: '授权码由服务端在有效期内一次性换取店铺 access_token/refresh_token，并按响应有效期自动刷新；用户不手填 Token。',
    warning: 'App Key 与 App Secret 仅用于应用身份和签名，不能直接读取任意店铺数据。'
  },
  credentialFields: [
    field('appKey', 'App Key', false, '在抖店开放平台应用详情中获取。'),
    field('appSecret', 'App Secret', true, '仅在 Cogentia 服务端签名使用，保存后不回显。')
  ],
  permissionGroups: tradePermissions,
  securityRequirements: [
    { label: 'HMAC-SHA256 签名', detail: '由服务端完成签名，App Secret 不进入浏览器。', requirement: 'required' },
    { label: '服务端时钟', detail: '平台对请求时间差有限制，生产环境需保持时钟同步。', requirement: 'required' },
    { label: '个人信息权限', detail: 'PII 等敏感字段需单独申请并按最小范围处理。', requirement: 'conditional' }
  ],
  dataDomains: [
    domain('orders', '订单与交易', 'required', 'documented', 'API 回补 + 订单消息', '订单、支付、状态与金额', '按接口时间窗回补；实际最早日期由首次探测记录。', '销售、客单与订单异常监控。', true),
    domain('products_inventory', '商品、SKU 与库存', 'required', 'documented', 'API 回补 + 商品消息', '商品、SKU、上下架与库存', '按接口分页执行首次同步。', '动销、缺货和商品结构分析。'),
    domain('refunds', '售后与退款', 'required', 'documented', 'API 回补 + 售后消息', '售后单、退款与状态变化', '与订单分域回补。', '售后率、原因和处理时效。', true),
    domain('logistics', '物流履约', 'recommended', 'documented', 'API + 可用消息', '发货与物流状态', '以接口权限和实际返回范围为准。', '发货、签收和履约异常。', true),
    domain('finance', '账单', 'optional', 'conditional', 'API 轮询', '平台账单与结算数据', '仅在敏感权限获批后回补。', '对账与结算监控；默认关闭。', true),
    domain('customer_service', '飞鸽/客服能力', 'optional', 'conditional', '权限探测后决定', '飞鸽工具、工单或可用服务数据', '基础权限不保证完整聊天历史。', '服务问题分析；未验权前关闭。', true)
  ],
  officialDocuments: douyinDocuments,
  steps: steps({
    eligibility: { description: '完成企业开发者认证，并确认商家自研应用只服务自有/关联店铺；外部商家 SaaS 需改走服务商路径。', location: '抖店开放平台 → 开发者认证', validation: '开发者认证通过，应用类型与服务对象一致。', documentUrl: douyinDocuments[0].url },
    application: { description: '进入应用中心创建自研应用并完成审核，取得 App Key 与 App Secret。', location: '抖店开放平台 → 应用管理 → 应用中心 → 创建应用', validation: '应用可用且凭证已签发。', documentUrl: douyinDocuments[1].url },
    permissions: { description: '按订单、商品库存、售后、物流和可选账单/飞鸽能力申请权限包。', location: '抖店开放平台 → 应用详情 → 权限管理', validation: '权限包显示已开通，最终由逐接口验读确认。', documentUrl: douyinDocuments[3].url },
    callback: { description: '适配器上线后，在应用详情的消息推送中订阅事件，完成验签、去重和 API 复查。', location: '抖店开放平台 → 应用详情 → 消息推送 → 消息订阅', validation: '消息验签、重试、去重与 API 复查通过。', documentUrl: douyinDocuments[4].url },
    shop: { description: '每家自有/关联店铺完成服务授权，服务端交换并维护店铺级令牌。', location: '抖店商家后台 → 店铺 → 店铺管理 → 服务授权', validation: '逐店 shop_id、令牌有效期、刷新状态和分域验权可见。', documentUrl: douyinDocuments[2].url },
    data: { description: '执行各域只读探测，并并行启动历史回补与消息接收。', validation: '订单、商品库存、售后和所选域均有样本，消息可触发 API 复查。' },
    sync: { description: '令牌自动刷新、历史回补和实时消息稳定后启用分析监控。', validation: '刷新无异常、消息延迟达标、对账差异可解释。' }
  })
};

const weixinDocuments: PlatformOfficialDocument[] = [
  { title: '微信小店开发者使用指南', url: 'https://developers.weixin.qq.com/doc/store/shop/dev_before/guide.html', note: '商家自研与 ISV 两种模式、后台入口和 IP 白名单。' },
  { title: '稳定版 Access Token', url: 'https://developers.weixin.qq.com/doc/store/shop/API/apimgnt/common/api_getstableaccesstoken.html', note: '服务端令牌获取、有效期和白名单错误。' },
  { title: '消息推送配置', url: 'https://developers.weixin.qq.com/doc/store/shop/dev_before/message_push.html', note: '安全模式、JSON、验签和 AES 解密要求。' },
  { title: '订单列表', url: 'https://developers.weixin.qq.com/doc/store/shop/API/channels-shop-order/api_getorderlist.html', note: '权限集、7 天查询窗、分页和历史回补。' },
  { title: '微信小店 API 目录', url: 'https://developers.weixin.qq.com/doc/store/shop/API/', note: '商品、库存、订单、售后、罗盘、会员和客诉工单目录。' }
];

const weixinProfile: PlatformSetupProfile = {
  profileVersion: 2,
  credentialSchemaVersion: 'weixin-self-v2',
  recommendedAuthMode: 'self_developed',
  portalName: '微信小店开放接口',
  applicationPath: {
    title: '商家自研（仅本企业小店）',
    summary: '自研模式用 AppID/AppSecret 调用稳定版凭据接口，服务端获得短期 access_token；ISV 多商家模式使用组件授权，绝不能收取每家商户的 AppSecret。',
    location: '微信小店后台 → 服务市场 → 经营工具 → 自研',
    eligibility: [
      { label: '先选接入模式', detail: '本企业自有小店选择商家自研；为多个独立商家提供 SaaS 必须选择 ISV。', requirement: 'required' },
      { label: '安全消息回调', detail: '微信小店只接受安全模式（AES 加密）与 JSON 消息。', requirement: 'required' },
      { label: '固定出口 IP', detail: '生产环境建议启用 IP 白名单，并提前准备 Cogentia 固定出口 IP。', requirement: 'conditional' }
    ],
    alternateRoutes: [
      { title: '第三方服务商（ISV）', detail: '需服务市场入驻/上架，商家购买后静默授予权限集；保存 authorizer_appid/refresh_token，而不是商户 AppSecret。当前连接未实现。', availability: 'not_available' }
    ]
  },
  authorization: {
    model: '自研 AppID/AppSecret + 服务端 access_token + 安全消息回调',
    perShop: false,
    tokenHandling: '服务端调用稳定版凭据接口获取并刷新 access_token；页面只显示可用性与刷新状态，不要求用户粘贴 Token。',
    warning: '如果 Cogentia 未来服务多个独立商家，必须改为 ISV 组件授权，不能继续复用自研凭证模型。'
  },
  credentialFields: [
    field('appId', 'AppID', false, '在微信小店自研工具页面获取。'),
    field('appSecret', 'AppSecret', true, '仅用于服务端获取 access_token，保存后不回显。')
  ],
  permissionGroups: [
    ...tradePermissions,
    { key: 'business_metrics', label: '经营分析', requirement: 'conditional', note: '罗盘接口验权成功后才启用经营指标。' },
    { key: 'sensitive', label: '资金、会员与营销', requirement: 'conditional', note: '敏感/高权限域默认关闭，需要管理员明确选择。' }
  ],
  securityRequirements: [
    { label: '安全模式 + JSON', detail: '回调必须使用 AES 加密安全模式和 JSON；服务端验证 msg_signature 并校验解密 appid。', requirement: 'required' },
    { label: '回调 Token 与 EncodingAESKey', detail: '适配器上线后由管理员生成并通过独立加密入口保存；当前入口尚未开放，请勿填写到 AppSecret 凭证框。', requirement: 'required' },
    { label: 'IP 白名单', detail: '可选但建议生产启用；最多 200 个，按官方支持的 CIDR 范围配置。', requirement: 'conditional' },
    { label: 'UnionID 统一识别', detail: '如需跨小程序/公众号/小店统一客户身份，再绑定已认证微信开放平台账号。', requirement: 'optional' }
  ],
  dataDomains: [
    domain('orders', '订单与交易', 'required', 'documented', '7 天分片 API 回补 + 订单事件', '订单列表、详情和状态事件', '每次查询时间范围不超过 7 天，按 next_key 分页；需显示分片回补进度。', '销售、客单、履约与结算状态监控。', true),
    domain('products_inventory', '商品、SKU 与库存', 'required', 'documented', 'API 轮询 + 可用事件', '商品、SKU、库存与库存流水', '按接口分页执行首次同步。', '动销、库存和缺货分析。'),
    domain('refunds', '售后与退款', 'required', 'documented', 'API 回补 + 售后事件', '售后单、详情和状态变化', '独立于订单执行历史回补。', '售后率、原因和处理时效。', true),
    domain('logistics', '物流履约', 'recommended', 'conditional', 'API / 事件探测', '发货与可用物流状态', '轨迹范围需在权限探测后确认。', '发货时效与履约异常。', true),
    domain('business_metrics', '经营分析', 'optional', 'conditional', '罗盘 API', '店铺概览、商品、人群、达人和直播等', '仅在罗盘权限和接口探测成功后同步。', '平台经营指标与趋势分析。', true),
    domain('complaints', '客诉工单', 'optional', 'documented', 'API 轮询', '客诉工单列表、详情与处理状态', '按接口实际时间范围回补。', '客诉主题和处理时效分析。', true),
    domain('customer_service', '普通客服会话', 'optional', 'unverified', '尚未确认', '普通聊天记录', '官方小店目录未确认可读取普通客服会话。', '保持关闭，不承诺聊天历史。', true)
  ],
  officialDocuments: weixinDocuments,
  steps: steps({
    eligibility: { description: '确认是“商家自研”还是“ISV”；当前连接只支持本企业自研模式。', location: '微信小店后台 → 服务市场 → 经营工具', validation: '接入模式与 Cogentia 服务对象一致；选错模式需重建连接。', documentUrl: weixinDocuments[0].url },
    application: { description: '在自研入口取得 AppID/AppSecret，并确认小店主体。', location: '微信小店后台 → 服务市场 → 经营工具 → 自研', validation: 'AppID/AppSecret 已签发且小店主体正确。', documentUrl: weixinDocuments[0].url },
    permissions: { description: '按订单、商品库存、售后、物流和可选罗盘/客诉逐接口确认权限集；官方没有统一的“API 权限”后台菜单。', location: '微信小店开发文档 → API 目录 → 逐接口权限集', validation: '服务端 access_token 可用且逐接口探测结果明确。', documentUrl: weixinDocuments[4].url },
    callback: {
      description: '此步骤暂不可操作。适配器上线后，Cogentia 才会生成回调 URL，并提供 Token/EncodingAESKey 的独立加密保存入口。',
      location: 'Cogentia 回调安全配置（尚未开放）→ 微信小店后台消息推送',
      validation: '入口开放后需通过 GET 校验，以及 POST msg_signature、AES 解密、appid 校验和重试测试。',
      documentUrl: weixinDocuments[2].url,
      blocker: 'Cogentia 当前尚未提供微信回调 URL 或 Token/EncodingAESKey 加密保存入口；此步骤暂不可完成。'
    },
    shop: { description: '自研模式验证 AppID 对应小店，并由服务端获取 access_token；不需要用户手填令牌。', location: 'Cogentia 服务端令牌与小店身份检测', validation: 'access_token 可获取、可刷新且应用/小店身份匹配。', documentUrl: weixinDocuments[1].url },
    data: { description: '订单按 7 天分片回补，售后独立回补；实时事件与历史任务并行运行。', validation: '各启用域有样本、回补进度可追踪、事件可接收，对账差异可解释。' },
    sync: { description: '令牌刷新、回调、历史回补和数据质量稳定后启用分析监控。', validation: '连续同步成功、事件延迟达标、订单/售后对账通过。' }
  })
};

const pddDocuments: PlatformOfficialDocument[] = [
  {
    title: '拼多多开放平台应用中心',
    url: 'https://open.yangkeduo.com/application/',
    note: '应用创建、凭证、权限和商家授权以登录后的实际控制台为准。'
  }
];

const pddProfile: PlatformSetupProfile = {
  profileVersion: 2,
  credentialSchemaVersion: 'pdd-v2',
  recommendedAuthMode: 'official_oauth',
  portalName: '拼多多开放平台',
  applicationPath: {
    title: '开放平台应用 + 商家逐店授权',
    summary: '先在应用中心创建应用并申请数据权限，再由每家店铺授权；公开页面不应被解读为“Client ID/Secret 可读取全部数据”。',
    location: '拼多多开放平台 → 应用中心',
    eligibility: [
      { label: '应用类型与主体', detail: '以登录后控制台显示的可申请应用类型、主体和审核材料为准。', requirement: 'required' },
      { label: '逐店授权', detail: '每家店铺独立授权，令牌由服务端回调交换和维护。', requirement: 'required' },
      { label: '控制台实证', detail: '权限、回调、白名单和消息能力只在实际控制台出现时配置，不凭通用经验硬编码。', requirement: 'required' }
    ],
    alternateRoutes: [
      { title: '文件补充', detail: '若某数据域没有官方 API，可后续评估合规文件导入；当前连接不把文件上传伪装成实时同步。', availability: 'not_available' }
    ]
  },
  authorization: {
    model: '应用身份 + 逐店授权 + 控制台权限',
    perShop: true,
    tokenHandling: '授权回调由服务端交换并加密保存店铺令牌；有效期完全以平台实际响应为准，不在页面硬编码。',
    warning: '公开文档入口无法证明全部权限与令牌规则；具体字段必须以用户应用控制台和真实响应验收。'
  },
  credentialFields: [
    field('clientId', 'Client ID', false, '在拼多多开放平台应用详情中获取。'),
    field('clientSecret', 'Client Secret', true, '仅由服务端加密保存和签名使用，保存后不回显。')
  ],
  permissionGroups: tradePermissions,
  securityRequirements: [
    { label: 'HTTPS 回调与 state', detail: '若控制台开放授权回调，必须使用 HTTPS，并由服务端校验 state 防止串号。', requirement: 'required' },
    { label: 'IP 白名单', detail: '仅在应用控制台实际提供时配置和验证。', requirement: 'conditional' },
    { label: '最小权限', detail: '只申请订单、商品库存、售后和物流等只读范围。', requirement: 'required' }
  ],
  dataDomains: [
    domain('orders', '订单与交易', 'required', 'conditional', 'API 轮询', '当前应用获批的订单、支付和状态字段', '登录后确认接口，再以首次探测记录实际最早日期和分页上限。', '销售、客单和订单异常监控。', true),
    domain('products_inventory', '商品、SKU 与库存', 'required', 'conditional', 'API 轮询', '当前应用获批的商品、SKU 和库存', '按真实获批接口分页执行首次同步。', '动销、库存与缺货分析。'),
    domain('refunds', '售后与退款', 'required', 'conditional', 'API 轮询', '当前应用获批的售后/退款状态', '独立于订单执行回补并记录真实边界。', '售后率、原因和时效。', true),
    domain('logistics', '物流履约', 'recommended', 'conditional', 'API 轮询', '当前应用获批的物流与履约状态', '以真实验权后的返回范围为准。', '发货和签收异常。', true),
    domain('business_metrics', '经营指标', 'optional', 'conditional', '权限探测后决定', '平台开放的店铺/商品指标', '只同步控制台实际获批的数据。', '经营趋势分析；未验权前关闭。', true),
    domain('customer_service', '客服会话', 'optional', 'unverified', '尚未确认', '普通客服聊天或问题记录', '未确认公开完整会话接口。', '保持关闭，不承诺完整会话。', true)
  ],
  officialDocuments: pddDocuments,
  steps: steps({
    eligibility: { description: '登录应用中心确认应用类型、主体资格和控制台实际开放能力。', location: '拼多多开放平台 → 应用中心', validation: '应用类型与业务用途一致，审核材料齐全。', documentUrl: pddDocuments[0].url },
    application: { description: '登录应用中心，按当前控制台创建并审核应用；公开资料未披露固定菜单与字段。', location: '拼多多开放平台应用中心（登录后按当前页面确认）', validation: '应用状态可用且控制台已签发身份凭证。', documentUrl: pddDocuments[0].url },
    permissions: { description: '按登录后的实际控制台申请订单、商品库存、售后和物流只读权限；客服保持未确认。', location: '拼多多开放平台应用中心（具体权限菜单以登录后页面为准）', validation: '控制台显示已开通，最终由逐接口验读确认。', documentUrl: pddDocuments[0].url },
    callback: { description: '仅在控制台实际提供授权回调或消息能力时配置 HTTPS 地址、state 和验签。', location: '拼多多开放平台实际应用控制台', validation: '授权回调验 state，消息验签/重试通过；没有消息能力时明确使用轮询。', documentUrl: pddDocuments[0].url },
    shop: { description: '每家店铺由管理员授权，令牌有效期以平台真实响应为准。', location: 'Cogentia 生成的拼多多授权入口 → 店铺管理员确认', validation: '逐店身份、令牌状态和分域权限可被服务端验证。', documentUrl: pddDocuments[0].url },
    data: { description: '逐域只读探测，并记录实际历史范围、分页和限流。', validation: '所选域均有样本，最早历史日期与缺失字段已记录。' },
    sync: { description: '轮询、令牌刷新和数据质量稳定后启用自动分析与监控。', validation: '连续任务成功、延迟达标、令牌可维护且对账通过。' }
  })
};

const xhsDocuments: PlatformOfficialDocument[] = [
  { title: 'ARK 技术支持与申请方式', url: 'https://school.xiaohongshu.com/en/open/contact.html', note: '沙箱与生产测试当前通过技术支持和客户经理协调。' },
  { title: '小红书 ARK 接入流程', url: 'https://school.xiaohongshu.com/en/open/quick-start/workflow.html', note: '沙箱、联调测试、生产申请和上线流程。' },
  { title: '获取 App Key / App Secret', url: 'https://school.xiaohongshu.com/en/open/quick-start/how-to-get-app-key.html', note: '沙箱 ARK 的 Developer → App Key & Secret → Get credential。' },
  { title: '接口签名', url: 'https://school.xiaohongshu.com/en/open/quick-start/sign.html', note: 'App Key/App Secret 与 MD5 签名要求。' },
  { title: '回调通知', url: 'https://school.xiaohongshu.com/en/open/callback.html', note: '事件回调、验签、响应和重试。' },
  { title: 'API 能力概览', url: 'https://school.xiaohongshu.com/en/open/quick-start/summary.html', note: '商品、库存、包裹和订单等公开能力。' },
  { title: '实时包裹查询', url: 'https://school.xiaohongshu.com/en/open/package/latest-packages.html', note: '30 分钟查询窗与建议的 15 分钟采集周期。' }
];

const xhsProfile: PlatformSetupProfile = {
  profileVersion: 2,
  credentialSchemaVersion: 'xhs-ark-v2',
  recommendedAuthMode: 'self_developed',
  portalName: '小红书 ARK 开放平台',
  applicationPath: {
    title: 'ARK 沙箱联调 → 生产申请',
    summary: '公开 ARK 文档采用 App Key/App Secret 服务端签名与事件回调，不应在页面中泛化为店铺 OAuth。',
    location: '联系技术支持申请沙箱 → ARK 沙箱 → 生产测试申请',
    eligibility: [
      { label: '先申请沙箱', detail: '邮件主题使用“【店铺名】+【开通测试环境】”并抄送客户经理；收到平台签发的沙箱账号后再登录。', requirement: 'required' },
      { label: '确认物流模式', detail: '根据店铺履约方式选择物流模式；保税等模式可能需要独立文档和审核。', requirement: 'required' },
      { label: '订单导出影响', detail: '读取/导出订单详情会影响买家取消订单能力，后续启用正式导出前必须单独确认。', requirement: 'required' },
      { label: '敏感字段审批', detail: '买家信息默认脱敏，buyer_id 等字段需额外审批。', requirement: 'conditional' }
    ],
    alternateRoutes: [
      { title: '通用店铺 OAuth', detail: '公开 ARK 文档未证明需要该流程；只有实际控制台明确出现时才另行实现。', availability: 'not_available' }
    ]
  },
  authorization: {
    model: 'App Key/App Secret 服务端签名 + ARK 回调',
    perShop: false,
    tokenHandling: '公开流程不要求用户粘贴 access_token/refresh_token；服务端以应用凭证签名并验证事件回调。',
    warning: '不要添加没有官方依据的 OAuth Token 表单，也不要承诺未公开的退款或客服会话数据。'
  },
  credentialFields: [
    field('appKey', 'App Key', false, '先使用沙箱凭证；生产审核通过后安全替换为生产 App Key。'),
    field('appSecret', 'App Secret', true, '用于服务端 MD5 签名，保存后不回显。')
  ],
  permissionGroups: [
    { key: 'order', label: '包裹与订单', requirement: 'required', note: '读取包裹、订单与履约状态。' },
    { key: 'product', label: '商品、SPU、SKU 与库存', requirement: 'required', note: '读取商品和库存数据。' },
    { key: 'callback', label: '事件回调', requirement: 'required', note: '按事件配置回调 URL，并通过验签和重试测试。' },
    { key: 'refund', label: '退款与售后', requirement: 'conditional', note: '公开资料未充分确认，需以控制台和接口探测为准。' },
    { key: 'customer_service', label: '客服会话', requirement: 'conditional', note: '公开资料未确认普通聊天记录接口，默认关闭。' }
  ],
  securityRequirements: [
    { label: '服务端 MD5 签名', detail: '使用 timestamp、app-key 与 app-secret 完成签名，密钥不进入浏览器。', requirement: 'required' },
    { label: '逐事件回调', detail: '每个事件配置 URL，验签后返回 {success:true}，并处理平台重试。', requirement: 'required' },
    { label: 'PII 最小化', detail: '默认使用脱敏字段；只有额外审批通过后才处理 buyer_id 等敏感标识。', requirement: 'required' }
  ],
  dataDomains: [
    domain('orders', '包裹与订单', 'required', 'documented', 'API 轮询 + ARK 回调', '包裹、订单、取消和履约状态', '实时包裹查询每次最多 30 分钟，官方建议每 15 分钟调用；其他历史范围以实际接口为准。', '销售、订单和履约监控。', true),
    domain('products_inventory', '商品、SPU、SKU 与库存', 'required', 'documented', 'API 轮询 + 可用回调', '商品、规格和库存', '按接口分页执行首次同步。', '动销、库存和商品结构分析。'),
    domain('logistics', '物流履约', 'required', 'documented', 'API + 回调', '发货、取消和物流模式相关状态', '依据已选择物流模式决定可用字段。', '发货时效与履约异常。', true),
    domain('refunds', '退款与售后', 'optional', 'unverified', '尚未确认', '退款、退货与售后单', '公开 ARK 摘要未充分确认可用范围。', '保持关闭，直到控制台和接口探测通过。', true),
    domain('customer_service', '客服会话', 'optional', 'unverified', '尚未确认', '普通客服聊天记录', '公开资料未确认可读取。', '保持关闭，不承诺聊天历史。', true)
  ],
  officialDocuments: xhsDocuments,
  steps: steps({
    eligibility: { description: '向技术支持申请沙箱，确认物流模式、订单导出影响和敏感字段需求。', location: '小红书技术支持邮件 / 客户经理', validation: '已收到沙箱账号，物流模式与数据影响已确认。', documentUrl: xhsDocuments[0].url },
    application: { description: '使用平台签发账号登录沙箱，在 Developer → App Key & Secret → Get credential 获取沙箱凭证；联调完成后联系技术支持安排生产测试。', location: 'ARK 沙箱 → Developer → App Key & Secret → Get credential', validation: '沙箱凭证已签发；生产测试申请状态明确。', documentUrl: xhsDocuments[2].url },
    permissions: { description: '按公开 API 目录确认商品库存、包裹订单和物流范围；保税能力另行向业务方索取，退款/客服保持未确认。', location: '小红书 ARK 开放 API 目录 / 技术支持确认', validation: '公开文档已确认的域可调用，条件域以真实探测为准。', documentUrl: xhsDocuments[5].url },
    callback: { description: '适配器上线并生成专属 HTTPS URL 后，通过技术支持邮件提交各事件 Webhook，再完成验签、成功响应和 10/30 秒重试测试。', location: '小红书技术支持邮件（官方暂无公开回调配置页面）', validation: '事件验签通过、返回 {success:true}、重复消息可去重。', documentUrl: xhsDocuments[4].url, blocker: 'Cogentia 当前尚未生成小红书专属回调 URL；官方也要求通过邮件配置，此步骤暂不可完成。' },
    shop: { description: '验证应用凭证对应的生产主体和可访问店铺范围；不要求手填 OAuth Token。', location: 'Cogentia 服务端 ARK 连通性检测', validation: '应用环境、主体和可访问资源范围一致。', documentUrl: xhsDocuments[1].url },
    data: { description: '逐域验读；最新包裹按短时间窗高频轮询，并记录实际历史范围。', validation: '商品库存、包裹订单和物流均有样本，回调与轮询可以对账。' },
    sync: { description: '生产凭证、回调、高频轮询和数据质量稳定后启用分析监控。', validation: '连续同步成功、窗口无遗漏、回调延迟和对账达标。' }
  })
};

interface OfficialGuideActions {
  portalUrl: string;
  portalLabel: string;
  portalLoginRequired?: boolean;
  applicationUrl?: string;
  applicationLabel?: string;
  applicationLoginRequired?: boolean;
  permissionsUrl?: string;
  permissionsLoginRequired?: boolean;
  callbackUrl?: string;
  callbackLoginRequired?: boolean;
  shopUrl?: string;
  shopLoginRequired?: boolean;
}

/**
 * The displayed menu paths above are deliberately conservative: a number of
 * platforms only expose the current path after sign-in.  These actions always
 * point to an official destination and never fabricate a deep console URL.
 */
function withOfficialGuideActions(profile: PlatformSetupProfile, actions: OfficialGuideActions): PlatformSetupProfile {
  return {
    ...profile,
    steps: profile.steps.map((step) => {
      const actionUrl = step.key === 'application_created' || step.key === 'credentials_saved'
        ? actions.applicationUrl ?? actions.portalUrl
        : step.key === 'permissions_requested'
          ? actions.permissionsUrl ?? actions.applicationUrl ?? actions.portalUrl
          : step.key === 'callback_configured'
            ? actions.callbackUrl ?? step.actionUrl ?? actions.portalUrl
            : step.key === 'shop_authorized'
              ? actions.shopUrl ?? step.actionUrl ?? actions.portalUrl
              : step.key === 'eligibility_confirmed'
                ? actions.portalUrl
                : step.actionUrl;
      const actionLabel = step.key === 'application_created' || step.key === 'credentials_saved'
        ? actions.applicationLabel ?? actions.portalLabel
        : step.key === 'eligibility_confirmed'
          ? actions.portalLabel
          : step.actionLabel;
      const loginRequired = step.key === 'application_created' || step.key === 'credentials_saved'
        ? actions.applicationLoginRequired ?? false
        : step.key === 'permissions_requested'
          ? actions.permissionsLoginRequired ?? false
          : step.key === 'callback_configured'
            ? actions.callbackLoginRequired ?? false
            : step.key === 'shop_authorized'
              ? actions.shopLoginRequired ?? false
              : step.key === 'eligibility_confirmed'
                ? actions.portalLoginRequired ?? false
                : false;
      return {
        ...step,
        actionUrl,
        actionLabel,
        loginRequired
      };
    })
  };
}

export const platformSetupProfiles: Record<PlatformCode, PlatformSetupProfile> = {
  taobao: withOfficialGuideActions(taobaoProfile, {
    portalUrl: 'https://open.taobao.com/',
    portalLabel: '打开淘宝开放平台',
    applicationUrl: 'https://open.taobao.com/',
    applicationLabel: '登录并进入应用管理',
    applicationLoginRequired: true,
    permissionsUrl: 'https://developer.alibaba.com/docs/doc.htm?articleId=120369&docType=1&treeId=726',
    callbackUrl: 'https://work.open.taobao.com/',
    callbackLoginRequired: true,
    shopUrl: 'https://developer.alibaba.com/docs/doc.htm?articleId=102635&docType=1&treeId=1'
  }),
  tmall: withOfficialGuideActions(tmallProfile, {
    portalUrl: 'https://developer.alibaba.com/docs/doc.htm?articleId=120779&docType=1&treeId=478',
    portalLabel: '打开天猫自研资格说明',
    applicationUrl: 'https://open.taobao.com/',
    applicationLabel: '登录并进入自研应用管理',
    applicationLoginRequired: true,
    permissionsUrl: 'https://developer.alibaba.com/docs/doc.htm?articleId=120369&docType=1&treeId=726',
    callbackUrl: 'https://work.open.taobao.com/',
    callbackLoginRequired: true,
    shopUrl: 'https://developer.alibaba.com/docs/doc.htm?articleId=101129&docType=1&treeId=796'
  }),
  jd: withOfficialGuideActions(jdProfile, {
    portalUrl: 'https://jos.jd.com/',
    portalLabel: '打开京东 JOS 开发者中心',
    applicationUrl: 'https://jos.jd.com/',
    applicationLabel: '登录并查看当前应用管理',
    applicationLoginRequired: true,
    permissionsUrl: 'https://jos.jd.com/',
    permissionsLoginRequired: true,
    callbackUrl: 'https://jos.jd.com/',
    callbackLoginRequired: true,
    shopUrl: 'https://jos.jd.com/commontools?id=2'
  }),
  douyin: withOfficialGuideActions(douyinProfile, {
    portalUrl: 'https://op.jinritemai.com/docs/guide/1234',
    portalLabel: '打开抖店开放平台接入指南',
    applicationUrl: 'https://op.jinritemai.com/console/app-manage/center',
    applicationLabel: '登录并进入应用中心',
    applicationLoginRequired: true,
    permissionsUrl: 'https://op.jinritemai.com/docs/guide-docs/1447',
    callbackUrl: 'https://op.jinritemai.com/docs/guide-docs/216',
    shopUrl: 'https://op.jinritemai.com/docs/api/140'
  }),
  weixin_shop: withOfficialGuideActions(weixinProfile, {
    portalUrl: 'https://store.weixin.qq.com/shop',
    portalLabel: '登录微信小店后台',
    portalLoginRequired: true,
    applicationUrl: 'https://store.weixin.qq.com/shop/servicemarket/home',
    applicationLabel: '进入服务市场的自研入口',
    applicationLoginRequired: true,
    permissionsUrl: 'https://developers.weixin.qq.com/doc/store/shop/API/',
    callbackUrl: 'https://developers.weixin.qq.com/doc/store/shop/dev_before/message_push.html',
    shopUrl: 'https://developers.weixin.qq.com/doc/store/shop/API/apimgnt/common/api_getstableaccesstoken.html'
  }),
  pinduoduo: withOfficialGuideActions(pddProfile, {
    portalUrl: 'https://open.yangkeduo.com/application/',
    portalLabel: '登录拼多多开放平台应用中心',
    portalLoginRequired: true,
    applicationUrl: 'https://open.yangkeduo.com/application/',
    applicationLabel: '登录后按当前应用中心创建',
    applicationLoginRequired: true,
    permissionsUrl: 'https://open.yangkeduo.com/application/',
    permissionsLoginRequired: true,
    callbackUrl: 'https://open.yangkeduo.com/application/',
    callbackLoginRequired: true,
    shopUrl: 'https://open.yangkeduo.com/application/',
    shopLoginRequired: true
  }),
  xiaohongshu: withOfficialGuideActions(xhsProfile, {
    portalUrl: 'https://school.xiaohongshu.com/en/open/contact.html',
    portalLabel: '查看小红书 ARK 联络方式',
    applicationUrl: 'https://school.xiaohongshu.com/en/open/contact.html',
    applicationLabel: '联系技术支持获取当前沙箱地址',
    permissionsUrl: 'https://school.xiaohongshu.com/en/open/quick-start/summary.html',
    callbackUrl: 'https://school.xiaohongshu.com/en/open/callback.html',
    shopUrl: 'https://school.xiaohongshu.com/en/open/quick-start/workflow.html'
  })
};
