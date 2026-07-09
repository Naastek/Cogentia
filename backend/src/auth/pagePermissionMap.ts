export const pagePermissionMap = {
  'api.view': ['integration.api-keys', 'integration.integration-import-templates', 'integration.integration-export-logs'],
  'audit.view': ['system.system-audit-logs'],
  'commission.preview': ['workbench.performance'],
  'cost.edit': ['product.products'],
  'customer.view': ['sales.sources-attribution', 'sales.sources-business-source'],
  'dashboard.view': ['workbench.workbench', 'workbench.workbench-alerts'],
  'export.excel': [
    'workbench.workbench',
    'workbench.profit-dashboard',
    'product.products',
    'goods.sales-units',
    'sales.sales-quotes',
    'inventory.inventory',
    'inventory.sales-shops'
  ],
  'inventory.manage': ['inventory.inventory', 'inventory.outbound-import', 'inventory.sales-shops'],
  'inventory.view': [
    'product.products',
    'inventory.inventory',
    'inventory.outbound-import',
    'inventory.outbound-dashboard',
    'inventory.sales-shops'
  ],
  'monthClose.lock': ['month-close.month-close'],
  'monthClose.view': ['month-close.month-close', 'sales.sales-quotes'],
  'performance.edit': ['workbench.performance'],
  'performance.view': [
    'workbench.performance',
    'workbench.performance-attribution',
    'workbench.performance-commission-plans',
    'workbench.performance-settlements',
    'sales.sources-attribution',
    'sales.sources-business-source'
  ],
  'platformShop.manage': ['inventory.sales-shops', 'inventory.outbound-import'],
  'price.edit': ['product.products'],
  'product.create': ['product.products'],
  'product.edit': ['product.products'],
  'product.field.view': ['product.products', 'inventory.inventory'],
  'product.view': ['product.products', 'goods.sales-units', 'inventory.inventory'],
  'profit.expense.edit': ['workbench.profit-dashboard'],
  'profit.field.view': ['workbench.profit-dashboard', 'workbench.performance'],
  'profit.view': ['workbench.profit-dashboard', 'workbench.profit-expenses'],
  'quote.create': ['sales.sales-quotes'],
  'quote.field.view': ['sales.sales-quotes'],
  'quote.view': ['sales.sales-quotes'],
  'role.manage': ['system.system-roles'],
  'sales.rule.manage': ['sales.sales-owner-rules'],
  'sales.view': [
    'sales.sales-dashboard',
    'sales.sources-attribution',
    'sales.sources-business-source'
  ],
  'salesUnit.edit': ['goods.sales-units', 'product.products', 'inventory.outbound-import'],
  'salesUnit.view': ['goods.sales-units', 'product.products'],
  'system.view': [
    'system.users',
    'system.system-roles',
    'system.system-audit-logs',
    'system.system-backups',
    'inventory.sales-shops'
  ],
  'user.manage': ['system.users']
} as const satisfies Record<string, readonly string[]>;

export type PageMappedPermission = keyof typeof pagePermissionMap;

export type PermissionMetadata = {
  label: string;
  description: string;
};

export const permissionMetadata = {
  'product.view': {
    label: '产品查看',
    description: '查看产品列表、详情与目录字典。'
  },
  'product.create': {
    label: '产品新增',
    description: '新增产品资料并创建基础商品档案。'
  },
  'product.edit': {
    label: '产品编辑',
    description: '编辑产品资料、组合关系和基础属性。'
  },
  'product.field.view': {
    label: '产品敏感字段查看',
    description: '查看产品成本、价格等敏感字段；缺少时相应字段显示为脱敏。'
  },
  'product.lifecycle.manage': {
    label: '产品生命周期管理',
    description: '管理产品启停用、归档和生命周期状态。'
  },
  'cost.edit': {
    label: '成本版本编辑',
    description: '维护产品成本版本和成本生效信息。'
  },
  'price.edit': {
    label: '价格版本编辑',
    description: '维护产品价格版本和价格生效信息。'
  },
  'salesUnit.view': {
    label: '商品(销售单元)查看',
    description: '查看商品销售单元列表、详情和关联产品。'
  },
  'salesUnit.edit': {
    label: '商品(销售单元)编辑',
    description: '编辑商品销售单元、仓库编码和出库导入关联信息。'
  },
  'inventory.view': {
    label: '库存查看',
    description: '查看库存、出库导入、出库看板和店铺库存相关页面。'
  },
  'inventory.manage': {
    label: '库存管理',
    description: '管理库存快照、出库导入和店铺库存操作。'
  },
  'platformShop.manage': {
    label: '平台店铺管理',
    description: '维护平台店铺、别名和出库导入店铺映射。'
  },
  'quote.view': {
    label: '渠道报价查看',
    description: '查看渠道报价列表、详情和月结关联报价。'
  },
  'quote.create': {
    label: '渠道报价新增',
    description: '新增渠道报价并提交报价基础信息。'
  },
  'quote.edit': {
    label: '渠道报价编辑(暂未使用)',
    description: '编辑渠道报价信息；当前页面能力暂未开放使用。'
  },
  'quote.field.view': {
    label: '报价敏感字段查看',
    description: '查看报价成本、利润等敏感字段；缺少时相应字段显示为脱敏。'
  },
  'profit.view': {
    label: '利润看板查看',
    description: '查看利润看板、费用台账和利润分析数据。'
  },
  'profit.field.view': {
    label: '利润敏感字段查看',
    description: '查看利润、成本、提成等敏感字段；缺少时相应字段显示为脱敏。'
  },
  'profit.expense.edit': {
    label: '费用台账录入',
    description: '新增和维护利润费用台账记录。'
  },
  'sales.view': {
    label: '销售数据查看',
    description: '查看销售看板、销售来源归因和业务来源配置。'
  },
  'sales.import': {
    label: '销售导入入账(页面未开放)',
    description: '执行销售导入入账接口能力；当前没有页面入口。'
  },
  'sales.rule.manage': {
    label: '销售负责人规则管理',
    description: '维护销售负责人归属规则和自动分配配置。'
  },
  'monthClose.view': {
    label: '月结状态查看',
    description: '查看月结状态、月结工作台和报价月结关联信息。'
  },
  'monthClose.lock': {
    label: '月结创建与锁定',
    description: '创建月结批次并锁定结算月份。'
  },
  'performance.view': {
    label: '业绩查看',
    description: '查看业绩、归因、提成方案、结算和来源配置页面。'
  },
  'performance.edit': {
    label: '业绩归因录入',
    description: '新增和维护业绩归因记录。'
  },
  'commission.preview': {
    label: '提成试算与快照',
    description: '执行提成试算并生成提成快照。'
  },
  'system.view': {
    label: '系统信息查看',
    description: '查看系统用户、角色、审计、备份和店铺管理信息。'
  },
  'user.manage': {
    label: '用户管理(含切换账户)',
    description: '创建、编辑、停用用户并使用账户切换能力。'
  },
  'role.manage': {
    label: '角色与权限管理',
    description: '维护角色、角色权限和页面可见性配置。'
  },
  'audit.view': {
    label: '审计日志查看',
    description: '查看系统审计日志；敏感载荷按字段权限脱敏。'
  },
  'dashboard.view': {
    label: '工作台查看',
    description: '查看工作台总览和预警中心。'
  },
  'export.excel': {
    label: 'Excel 导出',
    description: '在支持导出的页面下载 Excel 文件。'
  },
  'api.view': {
    label: '集成配置查看',
    description: '查看 API 密钥、导入模板和导出记录。'
  },
  'customer.view': {
    label: '客户来源查看(预留)',
    description: '查看客户来源、归因和业务来源相关预留能力。'
  }
} as const satisfies Record<string, PermissionMetadata>;

export function metadataForPermission(permission: string): PermissionMetadata {
  return permissionMetadata[permission as keyof typeof permissionMetadata] ?? { label: permission, description: permission };
}

export function mappedPagesForPermission(permission: string) {
  return pagePermissionMap[permission as PageMappedPermission] ?? [];
}

export function effectivePermissionsForPages(permissions: string[], visiblePages?: string[] | null) {
  if (visiblePages == null) {
    return permissions;
  }
  const visiblePageSet = new Set(visiblePages);
  return permissions.filter((permission) => {
    if (permission === 'role.manage') {
      return true;
    }
    const mappedPages: readonly string[] = mappedPagesForPermission(permission);
    if (mappedPages.length === 0) {
      return true;
    }
    return mappedPages.some((page) => visiblePageSet.has(page));
  });
}

export function withEffectivePermissions<T extends { permissions: string[]; visiblePages?: string[] | null }>(user: T): T {
  return {
    ...user,
    permissions: effectivePermissionsForPages(user.permissions, user.visiblePages)
  };
}
