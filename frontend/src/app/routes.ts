import { reservedCenters, type NavCenter } from '@ds/layout/Sidebar';
import { withAppBasePath } from './basePath';
import { zhCN } from '../i18n/zhCN';

export type PagePatternType = 'list' | 'object-detail' | 'analytics' | 'workflow' | 'settings';

export interface LegacyRedirect {
  from: string;
  to: string;
  replace: true;
}

export interface RouteDefinition {
  id: string;
  path: string;
  title: string;
  centerId: string;
  pageId: string;
  type: PagePatternType;
  permission?: string;
}

export interface CogentiaModule {
  center: NavCenter;
  pages: RouteDefinition[];
  legacyRedirects?: LegacyRedirect[];
  permissions?: string[];
}

function center(id: string) {
  const found = reservedCenters.find((item) => item.id === id);
  if (!found) {
    throw new Error(`[routes] Missing center "${id}" in reservedCenters.`);
  }
  return found;
}

export const cogentiaModules: CogentiaModule[] = [
  {
    center: center('workbench'),
    permissions: ['dashboard.view'],
    pages: [
      { id: 'workbench', path: '/workbench', title: zhCN.nav.workbench, centerId: 'workbench', pageId: 'workbench', type: 'analytics', permission: 'dashboard.view' },
      { id: 'workbench-alerts', path: '/workbench/alerts', title: zhCN.nav.alertCenter, centerId: 'workbench', pageId: 'workbench-alerts', type: 'list', permission: 'dashboard.view' }
    ],
    legacyRedirects: [
      { from: '/', to: '/workbench', replace: true },
      { from: '/dashboard', to: '/workbench', replace: true }
    ]
  },
  {
    center: center('product'),
    permissions: ['product.view'],
    pages: [{ id: 'products', path: '/products', title: zhCN.nav.productList, centerId: 'product', pageId: 'products', type: 'list', permission: 'product.view' }]
  },
  {
    center: center('goods'),
    permissions: ['salesUnit.view'],
    pages: [{ id: 'sales-units', path: '/sales-units', title: zhCN.nav.goodsList, centerId: 'goods', pageId: 'sales-units', type: 'list', permission: 'salesUnit.view' }]
  },
  {
    center: center('sales'),
    permissions: ['sales.view', 'sales.import', 'sales.rule.manage', 'quote.view'],
    pages: [
      { id: 'sales-dashboard', path: '/sales/dashboard', title: zhCN.nav.salesDashboard, centerId: 'sales', pageId: 'sales-dashboard', type: 'analytics', permission: 'sales.view' },
      { id: 'sales-shops', path: '/sales/shops', title: zhCN.nav.storeManagement, centerId: 'sales', pageId: 'sales-shops', type: 'settings', permission: 'sales.view' },
      { id: 'sales-import', path: '/sales/import', title: zhCN.nav.salesImport, centerId: 'sales', pageId: 'sales-import', type: 'workflow', permission: 'sales.import' },
      { id: 'sales-owner-rules', path: '/sales/owner-rules', title: zhCN.nav.salesOwnerRules, centerId: 'sales', pageId: 'sales-owner-rules', type: 'settings', permission: 'sales.rule.manage' },
      { id: 'sales-quotes', path: '/sales/quotes', title: zhCN.nav.channelQuotes, centerId: 'sales', pageId: 'sales-quotes', type: 'list', permission: 'quote.view' }
    ],
    legacyRedirects: [
      { from: '/sales-dashboard', to: '/sales/dashboard', replace: true },
      { from: '/sales-import', to: '/sales/import', replace: true },
      { from: '/sales-owner-rules', to: '/sales/owner-rules', replace: true },
      { from: '/channel-quotes', to: '/sales/quotes', replace: true },
      { from: '/integration/connectors', to: '/sales/shops', replace: true },
      { from: '/settings/platform-brands', to: '/sales/shops', replace: true }
    ]
  },
  {
    center: center('sources'),
    permissions: ['performance.view'],
    pages: [
      { id: 'sources-attribution', path: '/sources/attribution', title: zhCN.nav.sourceAttribution, centerId: 'sources', pageId: 'sources-attribution', type: 'settings', permission: 'performance.view' },
      { id: 'sources-business-source', path: '/sources/business-source', title: zhCN.nav.businessSource, centerId: 'sources', pageId: 'sources-business-source', type: 'settings', permission: 'performance.view' }
    ]
  },
  {
    center: center('inventory'),
    permissions: ['inventory.view', 'inventory.manage'],
    pages: [
      { id: 'inventory', path: '/inventory', title: zhCN.nav.inventory, centerId: 'inventory', pageId: 'inventory', type: 'list', permission: 'inventory.view' },
      { id: 'outbound-import', path: '/inventory/outbound/import', title: zhCN.nav.outboundImport, centerId: 'inventory', pageId: 'outbound-import', type: 'workflow', permission: 'inventory.manage' },
      { id: 'outbound-dashboard-shop-sku', path: '/inventory/outbound/shop-sku', title: zhCN.nav.outboundShopSkuDashboard, centerId: 'inventory', pageId: 'outbound-dashboard-shop-sku', type: 'analytics', permission: 'inventory.view' },
      { id: 'outbound-dashboard-sku', path: '/inventory/outbound/sku', title: zhCN.nav.outboundSkuDashboard, centerId: 'inventory', pageId: 'outbound-dashboard-sku', type: 'analytics', permission: 'inventory.view' },
      { id: 'outbound-dashboard-product', path: '/inventory/outbound/product', title: zhCN.nav.outboundProductDashboard, centerId: 'inventory', pageId: 'outbound-dashboard-product', type: 'analytics', permission: 'inventory.view' },
      { id: 'inventory-production-batches', path: '/inventory/production-batches', title: zhCN.nav.productionBatches, centerId: 'inventory', pageId: 'inventory-production-batches', type: 'list', permission: 'inventory.view' }
    ]
  },
  {
    center: center('profit'),
    permissions: ['profit.view'],
    pages: [
      { id: 'profit-dashboard', path: '/profit', title: zhCN.nav.profitDashboard, centerId: 'profit', pageId: 'profit-dashboard', type: 'analytics', permission: 'profit.view' },
      { id: 'profit-expenses', path: '/profit/expenses', title: zhCN.nav.expenses, centerId: 'profit', pageId: 'profit-expenses', type: 'list', permission: 'profit.view' }
    ],
    legacyRedirects: [{ from: '/profit-dashboard', to: '/profit', replace: true }]
  },
  {
    center: center('performance'),
    permissions: ['performance.view'],
    pages: [
      { id: 'performance', path: '/performance', title: zhCN.nav.performanceDashboard, centerId: 'performance', pageId: 'performance', type: 'analytics', permission: 'performance.view' },
      { id: 'performance-attribution', path: '/performance/attribution', title: zhCN.nav.performanceAttribution, centerId: 'performance', pageId: 'performance-attribution', type: 'workflow', permission: 'performance.view' },
      { id: 'performance-commission-plans', path: '/performance/commission-plans', title: zhCN.nav.commissionPlans, centerId: 'performance', pageId: 'performance-commission-plans', type: 'settings', permission: 'performance.view' },
      { id: 'performance-settlements', path: '/performance/settlements', title: zhCN.nav.commissionSettlements, centerId: 'performance', pageId: 'performance-settlements', type: 'workflow', permission: 'performance.view' }
    ]
  },
  {
    center: center('month-close'),
    permissions: ['monthClose.view'],
    pages: [{ id: 'month-close', path: '/month-close', title: zhCN.nav.monthClose, centerId: 'month-close', pageId: 'month-close', type: 'workflow', permission: 'monthClose.view' }]
  },
  {
    center: center('integration'),
    permissions: ['api.view', 'system.view'],
    pages: [
      { id: 'integration-api-keys', path: '/integration/api-keys', title: zhCN.nav.apiKeys, centerId: 'integration', pageId: 'api-keys', type: 'settings', permission: 'api.view' },
      { id: 'integration-import-templates', path: '/integration/import-templates', title: zhCN.nav.importTemplates, centerId: 'integration', pageId: 'integration-import-templates', type: 'settings', permission: 'api.view' },
      { id: 'integration-export-logs', path: '/integration/export-logs', title: zhCN.nav.exportLogs, centerId: 'integration', pageId: 'integration-export-logs', type: 'list', permission: 'api.view' }
    ],
    legacyRedirects: [
      { from: '/data-integration/api-keys', to: '/integration/api-keys', replace: true }
    ]
  },
  {
    center: center('system'),
    permissions: ['system.view'],
    pages: [
      { id: 'my-account', path: '/account/me', title: zhCN.nav.myAccount, centerId: 'system', pageId: 'my-account', type: 'settings' },
      { id: 'system-users', path: '/system/users', title: zhCN.nav.userList, centerId: 'system', pageId: 'users', type: 'settings', permission: 'system.view' },
      { id: 'system-roles', path: '/system/roles', title: zhCN.nav.roles, centerId: 'system', pageId: 'system-roles', type: 'settings', permission: 'system.view' },
      { id: 'system-permissions', path: '/system/permissions', title: zhCN.nav.permissionMatrix, centerId: 'system', pageId: 'permissions', type: 'settings', permission: 'system.view' },
      { id: 'system-audit-logs', path: '/system/audit-logs', title: zhCN.nav.auditLogs, centerId: 'system', pageId: 'system-audit-logs', type: 'list', permission: 'system.view' },
      { id: 'system-backups', path: '/system/backups', title: zhCN.nav.backups, centerId: 'system', pageId: 'system-backups', type: 'settings', permission: 'system.view' }
    ],
    legacyRedirects: [
      { from: '/account/users', to: '/system/users', replace: true },
      { from: '/account/permissions', to: '/system/permissions', replace: true },
      { from: '/system/users-roles', to: '/system/roles', replace: true }
    ]
  }
];

export const routeDefinitions: RouteDefinition[] = cogentiaModules.flatMap((module) => module.pages);
export const legacyRedirects: LegacyRedirect[] = cogentiaModules.flatMap((module) => module.legacyRedirects ?? []);

export const appNavCenters: NavCenter[] = cogentiaModules.map((module) => ({
  ...module.center,
  pages: module.center.pages?.map((page) => ({
    ...page,
    href: page.href ? withAppBasePath(page.href) : undefined
  }))
}));

export function isLegacyRedirect(route: RouteDefinition | LegacyRedirect | null): route is LegacyRedirect {
  return Boolean(route && 'to' in route && route.replace);
}

export function matchRoute(pathname: string): RouteDefinition | LegacyRedirect | null {
  const redirect = legacyRedirects.find((route) => route.from === pathname);
  if (redirect) {
    return redirect;
  }

  const exact = routeDefinitions.find((route) => route.path === pathname);
  if (exact) {
    return exact;
  }

  if (/^\/products\/[^/]+$/.test(pathname)) {
    return {
      id: 'product-detail',
      path: pathname,
      title: zhCN.nav.productDetail,
      centerId: 'product',
      pageId: 'product-detail',
      type: 'object-detail',
      permission: 'product.view'
    };
  }

  if (pathname !== '/sales-units/external-codes' && /^\/sales-units\/[^/]+$/.test(pathname)) {
    return {
      id: 'sales-unit-detail',
      path: pathname,
      title: zhCN.nav.salesUnitDetail,
      centerId: 'goods',
      pageId: 'sales-unit-detail',
      type: 'object-detail',
      permission: 'salesUnit.view'
    };
  }

  if (/^\/month-close\/[^/]+$/.test(pathname)) {
    return {
      id: 'month-close-workspace',
      path: pathname,
      title: zhCN.nav.monthCloseWorkspace,
      centerId: 'month-close',
      pageId: 'month-close-workspace',
      type: 'workflow',
      permission: 'monthClose.view'
    };
  }

  return null;
}
