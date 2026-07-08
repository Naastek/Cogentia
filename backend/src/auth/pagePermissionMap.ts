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
    'system.permissions',
    'system.system-audit-logs',
    'system.system-backups',
    'inventory.sales-shops'
  ],
  'user.manage': ['system.users']
} as const satisfies Record<string, readonly string[]>;

export type PageMappedPermission = keyof typeof pagePermissionMap;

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
