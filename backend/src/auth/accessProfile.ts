export type AccessLevel = 'none' | 'read' | 'manage';

export type AccessCapabilityId =
  | 'reconciliation'
  | 'reconciliationSource'
  | 'reconciliationAmounts'
  | 'reconciliationEdit'
  | 'reconciliationSettings'
  | 'reconciliationExport'
  | 'profit'
  | 'performance'
  | 'quotes'
  | 'salesExceptions'
  | 'salesRefunds'
  | 'dashboard'
  | 'productBase'
  | 'productCost'
  | 'productPrice'
  | 'goods'
  | 'salesAnalytics'
  | 'salesAttribution'
  | 'salesMonthlyStats'
  | 'outbound'
  | 'inventory'
  | 'shops'
  | 'integrations'
  | 'contentManagement'
  | 'contentMetrics'
  | 'systemUsers'
  | 'systemRoles'
  | 'audit';

export type AccessProfile = Partial<Record<AccessCapabilityId, AccessLevel>>;

export interface AccessCapability {
  id: AccessCapabilityId;
  group: string;
  label: string;
  description: string;
  levels: AccessLevel[];
  readPermissions: string[];
  managePermissions: string[];
}

export const accessCapabilities: AccessCapability[] = [
  {
    id: 'dashboard',
    group: '工作台',
    label: '工作台',
    description: '查看销售额、销量、排行和业务待办。',
    levels: ['none', 'read'],
    readPermissions: ['dashboard.view'],
    managePermissions: []
  },
  {
    id: 'profit',
    group: '工作台',
    label: '成本与利润',
    description: '查看成本与利润页面；可操作同时授予利润金额查看和费用维护。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['profit.view'],
    managePermissions: ['profit.field.view', 'profit.expense.edit']
  },
  {
    id: 'performance',
    group: '工作台',
    label: '业绩与提成',
    description: '查看业绩；操作档可维护业绩和试算提成。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['performance.view'],
    managePermissions: ['performance.edit', 'commission.preview']
  },
  {
    id: 'productBase',
    group: '产品中心',
    label: '产品基础资料',
    description: '查看或维护产品编码、名称、规格和生命周期；页面仅开放给产品经理、供应链经理和系统管理员角色。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['product.view'],
    managePermissions: ['product.create', 'product.edit']
  },
  {
    id: 'productCost',
    group: '产品中心',
    label: '产品测算成本',
    description: '查看或维护产品经理使用的测算成本版本。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['product.view', 'cost.field.view'],
    managePermissions: ['cost.edit']
  },
  {
    id: 'productPrice',
    group: '产品中心',
    label: '产品价格',
    description: '查看或维护产品价格版本。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['product.view', 'price.field.view'],
    managePermissions: ['price.edit']
  },
  {
    id: 'goods',
    group: '货品中心',
    label: '货品资料与组成',
    description: '查看或维护货品编号、组成产品和销售状态。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['salesUnit.view'],
    managePermissions: ['salesUnit.edit']
  },
  {
    id: 'salesAnalytics',
    group: '销售运营',
    label: '销售金额查看',
    description: '查看销售额、退款、净销售额和经营维度。',
    levels: ['none', 'read'],
    readPermissions: ['sales.view'],
    managePermissions: []
  },
  {
    id: 'outbound',
    group: '销售运营',
    label: '销售数据',
    description: '查看出库数据；可操作时允许检查、预览和确认旺店通出库文件。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['outbound.view'],
    managePermissions: ['outbound.import']
  },
  {
    id: 'reconciliation',
    group: '销售运营',
    label: '月度出库对账 · 查看明细',
    description: '仅作用于月度出库对账；金额查看单独授权。',
    levels: ['none', 'read'],
    readPermissions: ['reconciliation.view'],
    managePermissions: []
  },
  {
    id: 'reconciliationSource',
    group: '销售运营',
    label: '月度出库对账 · 查看原表字段与搜索',
    description: '允许查看、搜索和导出原表中的业务字段；其中金额、成本、价格和利润仍分别校验对应查看权限。',
    levels: ['none', 'read'],
    readPermissions: ['reconciliation.view', 'reconciliation.source.field.view'],
    managePermissions: []
  },
  {
    id: 'reconciliationAmounts',
    group: '销售运营',
    label: '月度出库对账 · 查看金额',
    description: '仅作用于月度出库对账；金额查看单独授权。',
    levels: ['none', 'read'],
    readPermissions: ['reconciliation.view', 'reconciliation.amount.field.view'],
    managePermissions: []
  },
  {
    id: 'reconciliationEdit',
    group: '销售运营',
    label: '月度出库对账 · 编辑对账',
    description: '仅作用于月度出库对账；金额查看单独授权。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['reconciliation.view'],
    managePermissions: ['reconciliation.edit']
  },
  {
    id: 'reconciliationSettings',
    group: '销售运营',
    label: '月度出库对账 · 管理对账项目',
    description: '仅作用于月度出库对账；金额查看单独授权。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['reconciliation.view'],
    managePermissions: ['reconciliation.settings.manage']
  },
  {
    id: 'reconciliationExport',
    group: '销售运营',
    label: '月度出库对账 · 导出对账单',
    description: '仅作用于月度出库对账；金额查看单独授权。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['reconciliation.view'],
    managePermissions: ['reconciliation.export']
  },
  {
    id: 'salesExceptions',
    group: '销售运营',
    label: '销售异常中心',
    description: '与退款处理共用销售明细查看权限，异常处理独立授权。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['salesData.view'],
    managePermissions: ['salesException.manage']
  },
  {
    id: 'salesRefunds',
    group: '销售运营',
    label: '退款处理',
    description: '与销售异常中心共用销售明细查看权限，退款处理独立授权。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['salesData.view'],
    managePermissions: ['salesRefund.manage', 'salesRefund.approve']
  },
  {
    id: 'quotes',
    group: '销售运营',
    label: '店铺报价',
    description: '查看报价；可操作允许查看金额及维护报价，创建同时需要货品查看。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['quote.view'],
    managePermissions: ['quote.field.view', 'quote.create', 'quote.edit', 'quote.void', 'salesUnit.view']
  },
  {
    id: 'salesAttribution',
    group: '销售运营',
    label: '销售归属',
    description: '查看或维护订单按月份归属的系统用户。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['sales.attribution.view'],
    managePermissions: ['sales.attribution.manage']
  },
  {
    id: 'salesMonthlyStats',
    group: '销售运营',
    label: '销售月度统计',
    description: '查看或导入销量附件，维护加减费用并生成提成计算底数。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['salesMonthlyStats.view'],
    managePermissions: ['salesMonthlyStats.manage']
  },
  {
    id: 'inventory',
    group: '库存中心',
    label: '库存与仓库',
    description: '查看或维护库存快照和仓库资料。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['inventory.view'],
    managePermissions: ['inventory.manage']
  },
  {
    id: 'shops',
    group: '销售运营',
    label: '店铺管理',
    description: '查看店铺；可操作时允许维护店铺、别名和映射。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['sales.view'],
    managePermissions: ['platformShop.manage']
  },
  {
    id: 'integrations',
    group: '集成中心',
    label: 'AI 数据分析 / 外部 API 接入',
    description: '两个页面共用 API 权限，统一设置。可操作允许创建和撤销只读密钥；销售金额、库存货值等数据范围须单独授权。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['api.view'],
    managePermissions: ['api.manage']
  },
  {
    id: 'contentManagement',
    group: '内容数据',
    label: '数据分析 / 产品工作台 / 多维表格 / 账号与达人 / 数据导入',
    description: '以上五个页面共用内容查看和维护权限，统一设置；原有页面可见范围继续生效。可操作包括维护视频标记和导入报表。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['content.view'],
    managePermissions: ['content.manage', 'content.sync.manage']
  },
  {
    id: 'contentMetrics',
    group: '内容数据',
    label: '投流与支付指标',
    description: '查看投流消耗、归因支付金额、订单数和平台支付 ROI。',
    levels: ['none', 'read'],
    readPermissions: ['content.metrics.field.view'],
    managePermissions: []
  },
  {
    id: 'systemUsers',
    group: '系统管理',
    label: '用户管理',
    description: '查看系统用户；可操作时允许创建、编辑和停用用户。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['system.view'],
    managePermissions: ['user.manage']
  },
  {
    id: 'systemRoles',
    group: '系统管理',
    label: '角色权限',
    description: '查看角色；可操作时允许通过业务权限矩阵维护角色。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['system.view'],
    managePermissions: ['role.manage']
  },
  {
    id: 'audit',
    group: '系统管理',
    label: '操作日志',
    description: '查看登录和业务操作日志；页面当前仅允许系统管理员角色访问。',
    levels: ['none', 'read'],
    readPermissions: ['audit.view'],
    managePermissions: []
  }
];

// Keep the configuration order aligned with the released sidebar pages.
const capabilityOrder: AccessCapabilityId[] = ['dashboard', 'profit', 'performance', 'productBase', 'productCost', 'productPrice',
  'goods', 'outbound', 'salesAnalytics', 'reconciliation', 'reconciliationSource', 'reconciliationAmounts', 'reconciliationEdit', 'reconciliationSettings', 'reconciliationExport',
  'salesExceptions', 'salesRefunds', 'salesMonthlyStats', 'shops', 'salesAttribution', 'quotes', 'contentManagement', 'contentMetrics',
  'inventory', 'integrations', 'systemUsers', 'systemRoles', 'audit'];
accessCapabilities.sort((left, right) => capabilityOrder.indexOf(left.id) - capabilityOrder.indexOf(right.id));

const capabilityById = new Map(accessCapabilities.map((capability) => [capability.id, capability]));
const managedPermissionSet = new Set(
  [...accessCapabilities.flatMap((capability) => [...capability.readPermissions, ...capability.managePermissions]), 'product.field.view']
);

function validLevel(capability: AccessCapability, value: unknown): AccessLevel {
  return capability.levels.includes(value as AccessLevel) ? value as AccessLevel : 'none';
}

export function normalizeAccessProfile(input: AccessProfile): Record<AccessCapabilityId, AccessLevel> {
  const normalized = Object.fromEntries(
    accessCapabilities.map((capability) => [capability.id, validLevel(capability, input[capability.id])])
  ) as Record<AccessCapabilityId, AccessLevel>;

  if (normalized.productCost !== 'none' || normalized.productPrice !== 'none') {
    if (normalized.productBase === 'none') {
      normalized.productBase = 'read';
    }
  }
  if (['reconciliationSource', 'reconciliationAmounts', 'reconciliationEdit', 'reconciliationSettings', 'reconciliationExport']
    .some((id) => normalized[id as AccessCapabilityId] !== 'none')) {
    normalized.reconciliation = 'read';
  }
  return normalized;
}

export function deriveAccessProfile(permissions: readonly string[]): Record<AccessCapabilityId, AccessLevel> {
  const permissionSet = new Set(permissions);
  if (permissionSet.has('product.field.view')) {
    permissionSet.add('cost.field.view');
    permissionSet.add('price.field.view');
  }
  const profile = Object.fromEntries(
    accessCapabilities.map((capability) => {
      const canRead = capability.readPermissions.every((permission) => permissionSet.has(permission));
      const canManage = capability.managePermissions.length > 0 &&
        canRead &&
        capability.managePermissions.every((permission) => permissionSet.has(permission));
      return [capability.id, canManage ? 'manage' : canRead ? 'read' : 'none'];
    })
  ) as Record<AccessCapabilityId, AccessLevel>;
  return normalizeAccessProfile(profile);
}

export function applyAccessProfile(existingPermissions: readonly string[], input: AccessProfile, visiblePages: string[] | null = null) {
  const previous = deriveAccessProfile(existingPermissions);
  const profile = normalizeAccessProfile({ ...previous, ...input });
  const changed = accessCapabilities.filter((capability) => profile[capability.id] !== previous[capability.id]);
  const changedPermissions = new Set(changed.flatMap((capability) => [...capability.readPermissions, ...capability.managePermissions]));
  const permissions = new Set(existingPermissions.filter((permission) => !changedPermissions.has(permission)));
  for (const [capabilityId, level] of Object.entries(profile) as Array<[AccessCapabilityId, AccessLevel]>) {
    if (level === 'none') continue;
    const capability = capabilityById.get(capabilityId);
    if (!capability) continue;
    capability.readPermissions.forEach((permission) => permissions.add(permission));
    if (level === 'manage') {
      capability.managePermissions.forEach((permission) => permissions.add(permission));
    }
  }
  // Revoking the API entry also revokes its dependent fields. Ordinary management
  // changes preserve separately assigned fields and never grant them implicitly.
  if (changed.some((capability) => capability.id === 'integrations') && profile.integrations === 'none') {
    permissions.delete('api.salesAmount.field.view');
    permissions.delete('api.inventoryValue.field.view');
  }
  return {
    profile,
    permissions: Array.from(permissions).sort(),
    visiblePages
  };
}

export function isManagedAccessPermission(permission: string) {
  return managedPermissionSet.has(permission);
}
