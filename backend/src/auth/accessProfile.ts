export type AccessLevel = 'none' | 'read' | 'manage';

export type AccessCapabilityId =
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
    group: '仪表盘',
    label: '经营仪表盘',
    description: '查看销售额、销量、排行和业务待办。',
    levels: ['none', 'read'],
    readPermissions: ['dashboard.view'],
    managePermissions: []
  },
  {
    id: 'productBase',
    group: '产品中心',
    label: '产品基础资料',
    description: '查看或维护产品编码、名称、规格和生命周期。',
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
    label: '销售额与销量',
    description: '查看销售额、退款、净销售额和经营维度。',
    levels: ['none', 'read'],
    readPermissions: ['sales.view'],
    managePermissions: []
  },
  {
    id: 'outbound',
    group: '库存与出库',
    label: '出库数据',
    description: '查看出库数据；可操作时允许检查、预览和确认旺店通出库文件。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['outbound.view'],
    managePermissions: ['outbound.import']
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
    group: '库存与出库',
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
    label: '外部 API 接入',
    description: '查看 API 密钥与访问记录；可管理时同时授予销售金额、库存货值查看权，并允许创建和撤销只读密钥。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['api.view'],
    managePermissions: ['api.manage', 'api.salesAmount.field.view', 'api.inventoryValue.field.view']
  },
  {
    id: 'contentManagement',
    group: '内容管理',
    label: '内容管理与报表导入',
    description: '查看内容、账号与趋势；可操作时允许维护视频标记并管理报表导入。',
    levels: ['none', 'read', 'manage'],
    readPermissions: ['content.view'],
    managePermissions: ['content.manage', 'content.sync.manage']
  },
  {
    id: 'contentMetrics',
    group: '内容管理',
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
    description: '查看登录和业务操作日志。',
    levels: ['none', 'read'],
    readPermissions: ['audit.view'],
    managePermissions: []
  }
];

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

export function applyAccessProfile(existingPermissions: readonly string[], input: AccessProfile) {
  const profile = normalizeAccessProfile(input);
  const permissions = new Set(existingPermissions.filter((permission) => !managedPermissionSet.has(permission)));
  for (const [capabilityId, level] of Object.entries(profile) as Array<[AccessCapabilityId, AccessLevel]>) {
    if (level === 'none') continue;
    const capability = capabilityById.get(capabilityId);
    if (!capability) continue;
    capability.readPermissions.forEach((permission) => permissions.add(permission));
    if (level === 'manage') {
      capability.managePermissions.forEach((permission) => permissions.add(permission));
    }
  }
  return {
    profile,
    permissions: Array.from(permissions).sort(),
    visiblePages: null
  };
}

export function isManagedAccessPermission(permission: string) {
  return managedPermissionSet.has(permission);
}
