import { reservedCenters, type NavCenter, type ReleaseStatus } from '@ds';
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
  visibilityPageKey?: string;
  type: PagePatternType;
  releaseStatus: ReleaseStatus;
  permission?: string;
  anyPermissions?: string[];
  allowedRoleIds?: string[];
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
  { center: center('assessment'), permissions: ['assessment.view', 'assessment.viewAll', 'assessment.manage', 'assessment.confirmation.manage', 'assessment.export'], pages: [
    { id: 'assessment-documents', path: '/assessment/documents', title: '月度考核文档', centerId: 'assessment', pageId: 'documents', type: 'workflow', permission: 'assessment.view', releaseStatus: 'released' }
  ] },
  {
    center: center('workbench'),
    permissions: ['dashboard.view', 'profit.view', 'performance.view'],
    pages: [
      { id: 'workbench', path: '/workbench', title: zhCN.nav.dashboardOverview, centerId: 'workbench', pageId: 'workbench', type: 'analytics', permission: 'dashboard.view', releaseStatus: 'released' },
      { id: 'workbench-alerts', path: '/workbench/alerts', title: zhCN.nav.alertCenter, centerId: 'workbench', pageId: 'workbench-alerts', type: 'list', permission: 'dashboard.view', releaseStatus: 'reserved' },
      { id: 'profit-dashboard', path: '/profit', title: zhCN.nav.profit, centerId: 'workbench', pageId: 'profit-dashboard', type: 'analytics', permission: 'profit.view', releaseStatus: 'released' },
      { id: 'profit-expenses', path: '/profit/expenses', title: zhCN.nav.expenses, centerId: 'workbench', pageId: 'profit-expenses', type: 'list', permission: 'profit.view', releaseStatus: 'reserved' },
      { id: 'performance', path: '/performance', title: zhCN.nav.performance, centerId: 'workbench', pageId: 'performance', type: 'analytics', permission: 'performance.view', releaseStatus: 'released' },
      { id: 'performance-attribution', path: '/performance/attribution', title: zhCN.nav.performanceAttribution, centerId: 'workbench', pageId: 'performance-attribution', type: 'workflow', permission: 'performance.view', releaseStatus: 'reserved' },
      { id: 'performance-commission-plans', path: '/performance/commission-plans', title: zhCN.nav.commissionPlans, centerId: 'workbench', pageId: 'performance-commission-plans', type: 'settings', permission: 'performance.view', releaseStatus: 'reserved' },
      { id: 'performance-settlements', path: '/performance/settlements', title: zhCN.nav.commissionSettlements, centerId: 'workbench', pageId: 'performance-settlements', type: 'workflow', permission: 'performance.view', releaseStatus: 'reserved' }
    ],
    legacyRedirects: [
      { from: '/', to: '/workbench', replace: true },
      { from: '/dashboard', to: '/workbench', replace: true },
      { from: '/profit-dashboard', to: '/profit', replace: true }
    ]
  },
  {
    center: center('product'),
    permissions: ['product.view'],
    pages: [{ id: 'products', path: '/products', title: zhCN.nav.productList, centerId: 'product', pageId: 'products', type: 'list', permission: 'product.view', allowedRoleIds: ['product_manager', 'supply_chain', 'system_admin'], releaseStatus: 'released' }]
  },
  {
    center: center('goods'),
    permissions: ['salesUnit.view'],
    pages: [
      { id: 'goods', path: '/goods', title: zhCN.nav.goodsList, centerId: 'goods', pageId: 'sales-units', visibilityPageKey: 'goods.sales-units', type: 'list', permission: 'salesUnit.view', releaseStatus: 'released' },
      { id: 'sales-units', path: '/sales-units', title: zhCN.nav.goodsList, centerId: 'goods', pageId: 'sales-units', visibilityPageKey: 'goods.sales-units', type: 'list', permission: 'salesUnit.view', releaseStatus: 'reserved' }
    ],
    legacyRedirects: [{ from: '/sales-units', to: '/goods', replace: true }]
  },
  {
    center: center('sales'),
    permissions: ['reconciliation.view', 'sales.view', 'salesData.view', 'salesData.import', 'sales.attribution.view', 'sales.attribution.manage', 'salesMonthlyStats.view', 'salesMonthlyStats.manage', 'quote.view', 'performance.view'],
    pages: [
      { id: 'outbound-dashboard', path: '/sales/volume', title: zhCN.nav.outboundDashboard, centerId: 'sales', pageId: 'sales-volume', type: 'analytics', permission: 'outbound.view', anyPermissions: ['inventory.view', 'inventory.manage', 'salesData.view', 'sales.view'], releaseStatus: 'released' },
      { id: 'sales-reconciliation', path: '/sales/reconciliation', title: zhCN.nav.salesReconciliation, centerId: 'sales', pageId: 'sales-reconciliation', type: 'list', permission: 'reconciliation.view', releaseStatus: 'released' },
      { id: 'outbound-mappings', path: '/sales/volume/mappings', title: '货品匹配管理', centerId: 'sales', pageId: 'sales-volume', visibilityPageKey: 'sales.sales-volume', type: 'workflow', permission: 'outbound.view', anyPermissions: ['inventory.view', 'inventory.manage', 'salesData.view'], releaseStatus: 'released' },
      { id: 'outbound-import-conflicts', path: '/sales/volume/import/conflicts', title: '处理导入冲突', centerId: 'sales', pageId: 'sales-volume', visibilityPageKey: 'sales.sales-volume', type: 'workflow', permission: 'outbound.view', anyPermissions: ['inventory.manage', 'salesData.view'], releaseStatus: 'released' },
      { id: 'sales-data-import', path: '/sales/data-import', title: zhCN.nav.salesDataImport, centerId: 'sales', pageId: 'sales-data-import', type: 'workflow', permission: 'salesData.view', releaseStatus: 'preview' },
      { id: 'sales-exceptions', path: '/sales/exceptions', title: '销售异常中心', centerId: 'sales', pageId: 'sales-exceptions', type: 'workflow', permission: 'salesData.view', releaseStatus: 'released' },
      { id: 'sales-refunds', path: '/sales/refunds', title: '退款处理', centerId: 'sales', pageId: 'sales-refunds', type: 'workflow', permission: 'salesData.view', releaseStatus: 'released' },
      { id: 'sales-monthly-stats', path: '/sales/monthly-stats', title: zhCN.nav.salesMonthlyStats, centerId: 'sales', pageId: 'sales-monthly-stats', type: 'analytics', permission: 'salesMonthlyStats.view', releaseStatus: 'released' },
      { id: 'sales-monthly-stats-import', path: '/sales/monthly-stats/import', title: '导入销量附件', centerId: 'sales', pageId: 'sales-monthly-stats', visibilityPageKey: 'sales.sales-monthly-stats', type: 'workflow', permission: 'salesMonthlyStats.manage', releaseStatus: 'released' },
      { id: 'sales-shops', path: '/sales/shops', title: zhCN.nav.storeManagement, centerId: 'sales', pageId: 'sales-shops', type: 'settings', permission: 'sales.view', anyPermissions: ['platformShop.manage', 'inventory.view', 'inventory.manage'], releaseStatus: 'released' },
      { id: 'sales-attribution', path: '/sales/attribution', title: zhCN.nav.salesAttribution, centerId: 'sales', pageId: 'sales-attribution', type: 'workflow', permission: 'sales.attribution.view', releaseStatus: 'released' },
      { id: 'sales-quotes', path: '/sales/quotes', title: zhCN.nav.channelQuotes, centerId: 'sales', pageId: 'sales-quotes', type: 'list', permission: 'quote.view', releaseStatus: 'released' },
      { id: 'price-calendar', path: '/sales/quotes/calendar', title: '电商价格日历', centerId: 'sales', pageId: 'sales-quotes', visibilityPageKey: 'sales.sales-quotes', type: 'object-detail', permission: 'quote.view', releaseStatus: 'released' },
      { id: 'sources-attribution', path: '/sources/attribution', title: zhCN.nav.sourceAttribution, centerId: 'sales', pageId: 'sources-attribution', type: 'settings', permission: 'performance.view', anyPermissions: ['sales.view', 'customer.view'], allowedRoleIds: center('sales').pages?.find((page) => page.id === 'sources-attribution')?.allowedRoleIds, releaseStatus: 'reserved' },
      { id: 'sources-business-source', path: '/sources/business-source', title: zhCN.nav.businessSource, centerId: 'sales', pageId: 'sources-business-source', type: 'settings', permission: 'performance.view', anyPermissions: ['sales.view', 'customer.view'], allowedRoleIds: center('sales').pages?.find((page) => page.id === 'sources-business-source')?.allowedRoleIds, releaseStatus: 'reserved' }
    ],
    legacyRedirects: [
      { from: '/sales-dashboard', to: '/sales/volume?view=overview', replace: true },
      { from: '/sales/dashboard', to: '/sales/volume?view=overview', replace: true },
      { from: '/sales-owner-rules', to: '/sales/attribution', replace: true },
      { from: '/sales/owner-rules', to: '/sales/attribution', replace: true },
      { from: '/channel-quotes', to: '/sales/quotes', replace: true },
      { from: '/settings/platform-brands', to: '/sales/shops', replace: true },
      { from: '/sales/data-import/outbound', to: '/sales/volume?import=1', replace: true },
      { from: '/sales/data-import/outbound/conflicts', to: '/sales/volume/import/conflicts', replace: true }
    ]
  },
  {
    center: center('inventory'),
    permissions: ['inventory.view', 'inventory.manage'],
    pages: [{ id: 'inventory', path: '/inventory', title: zhCN.nav.inventory, centerId: 'inventory', pageId: 'inventory', type: 'list', permission: 'inventory.view', releaseStatus: 'released' }],
    legacyRedirects: [
      { from: '/inventory/outbound/dashboard', to: '/sales/volume', replace: true },
      { from: '/inventory/outbound/import', to: '/sales/volume?import=1', replace: true },
      { from: '/inventory/outbound/import/conflicts', to: '/sales/volume/import/conflicts', replace: true },
      { from: '/inventory/outbound/shop-sku', to: '/sales/volume?tab=shop-sku', replace: true },
      { from: '/inventory/outbound/sku', to: '/sales/volume?tab=sku', replace: true },
      { from: '/inventory/outbound/product', to: '/sales/volume?tab=product', replace: true }
    ]
  },
  {
    center: center('month-close'),
    permissions: ['monthClose.view'],
    pages: [{ id: 'month-close', path: '/month-close', title: zhCN.nav.monthClose, centerId: 'month-close', pageId: 'month-close', type: 'workflow', permission: 'monthClose.view', releaseStatus: 'reserved' }]
  },
  {
    center: center('content'),
    permissions: ['content.view', 'content.manage', 'content.metrics.field.view', 'content.sync.manage'],
    pages: [
      { id: 'content-overview', path: '/content', title: zhCN.nav.contentOverview, centerId: 'content', pageId: 'content-overview', type: 'analytics', permission: 'content.view', releaseStatus: 'released' },
      { id: 'content-products', path: '/content/products', title: zhCN.nav.contentProducts, centerId: 'content', pageId: 'content-products', type: 'list', permission: 'content.view', releaseStatus: 'released' },
      { id: 'content-videos', path: '/content/videos', title: zhCN.nav.contentVideos, centerId: 'content', pageId: 'content-videos', type: 'list', permission: 'content.view', releaseStatus: 'released' },
      { id: 'content-accounts', path: '/content/accounts', title: zhCN.nav.contentAccounts, centerId: 'content', pageId: 'content-accounts', type: 'settings', permission: 'content.view', releaseStatus: 'released' },
      { id: 'content-imports', path: '/content/imports', title: zhCN.nav.contentImports, centerId: 'content', pageId: 'content-imports', type: 'workflow', permission: 'content.view', releaseStatus: 'released' }
    ],
    legacyRedirects: [
      { from: '/content/groups', to: '/content', replace: true },
      { from: '/content/roi', to: '/content', replace: true },
      { from: '/content/sources', to: '/content/imports', replace: true }
    ]
  },
  {
    center: center('integration'),
    permissions: ['integration.view', 'integration.manage', 'integration.credentials.manage', 'api.view', 'api.manage', 'api.salesAmount.field.view', 'api.inventoryValue.field.view', 'system.view'],
    pages: [
      { id: 'integration-feishu', path: '/integration/feishu', title: '飞书集成', centerId: 'integration', pageId: 'feishu', type: 'settings', permission: 'integration.view', releaseStatus: 'released' },
      { id: 'integration-connectors', path: '/integration/connectors', title: zhCN.nav.connectors, centerId: 'integration', pageId: 'integration-connectors', type: 'settings', permission: 'integration.view', releaseStatus: 'reserved' },
      { id: 'integration-ai-analysis', path: '/integration/ai-analysis', title: zhCN.nav.aiDataAnalysis, centerId: 'integration', pageId: 'ai-data-analysis', type: 'settings', permission: 'api.view', releaseStatus: 'released' },
      { id: 'integration-external-api', path: '/integration/external-api', title: zhCN.nav.externalApi, centerId: 'integration', pageId: 'external-api', type: 'settings', permission: 'api.view', releaseStatus: 'released' },
      { id: 'integration-import-templates', path: '/integration/import-templates', title: zhCN.nav.importTemplates, centerId: 'integration', pageId: 'integration-import-templates', type: 'settings', permission: 'api.view', releaseStatus: 'preview' },
      { id: 'integration-export-logs', path: '/integration/export-logs', title: zhCN.nav.exportLogs, centerId: 'integration', pageId: 'integration-export-logs', type: 'list', permission: 'api.view', releaseStatus: 'reserved' }
    ],
    legacyRedirects: [
      { from: '/data-integration/api-keys', to: '/integration/external-api', replace: true },
      { from: '/integration/api-keys', to: '/integration/external-api', replace: true }
    ]
  },
  {
    center: center('system'),
    permissions: ['system.view', 'audit.view'],
    pages: [
      { id: 'my-account', path: '/account/me', title: zhCN.nav.myAccount, centerId: 'system', pageId: 'my-account', type: 'settings', releaseStatus: 'released' },
      { id: 'system-users', path: '/system/users', title: zhCN.nav.userList, centerId: 'system', pageId: 'users', type: 'settings', permission: 'system.view', releaseStatus: 'released' },
      { id: 'system-roles', path: '/system/roles', title: zhCN.nav.roles, centerId: 'system', pageId: 'system-roles', type: 'settings', permission: 'system.view', releaseStatus: 'released' },
      { id: 'system-audit-logs', path: '/system/audit-logs', title: zhCN.nav.auditLogs, centerId: 'system', pageId: 'system-audit-logs', type: 'list', permission: 'audit.view', allowedRoleIds: ['system_admin'], releaseStatus: 'released' },
      { id: 'system-backups', path: '/system/backups', title: zhCN.nav.backups, centerId: 'system', pageId: 'system-backups', type: 'settings', permission: 'system.view', releaseStatus: 'reserved' }
    ],
    legacyRedirects: [
      { from: '/account/users', to: '/system/users', replace: true },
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
    groupLabel: module.center.id === 'sales' ? (['sales-volume', 'sales-monthly-stats'].includes(page.id) ? '分析' : ['sales-shops', 'sales-attribution', 'sales-quotes'].includes(page.id) ? '配置' : '处理') : undefined,
    href: page.href ? withAppBasePath(page.href) : undefined
  })).sort((left, right) => {
    const groupOrder: Record<string, number> = { 分析: 0, 处理: 1, 配置: 2 };
    return (groupOrder[left.groupLabel ?? ''] ?? 0) - (groupOrder[right.groupLabel ?? ''] ?? 0);
  })
})).sort((left, right) => {
  const order: Record<string, number> = { workbench: 1, product: 2, goods: 3, sales: 4, content: 5, inventory: 6, 'month-close': 7, assessment: 8, integration: 9, system: 10 };
  return (order[left.id] ?? 99) - (order[right.id] ?? 99);
});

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
      visibilityPageKey: 'product.products',
      type: 'object-detail',
      permission: 'product.view',
      allowedRoleIds: ['product_manager', 'supply_chain', 'system_admin'],
      releaseStatus: 'released'
    };
  }

  if (pathname !== '/sales-units/external-codes' && /^\/sales-units\/[^/]+$/.test(pathname)) {
    return {
      id: 'sales-unit-detail',
      path: pathname,
      title: zhCN.nav.salesUnitDetail,
      centerId: 'goods',
      pageId: 'sales-unit-detail',
      visibilityPageKey: 'goods.sales-units',
      type: 'object-detail',
      permission: 'salesUnit.view',
      releaseStatus: 'released'
    };
  }

  if (/^\/month-close\/[^/]+$/.test(pathname)) {
    return {
      id: 'month-close-workspace',
      path: pathname,
      title: zhCN.nav.monthCloseWorkspace,
      centerId: 'month-close',
      pageId: 'month-close-workspace',
      visibilityPageKey: 'month-close.month-close',
      type: 'workflow',
      permission: 'monthClose.view',
      releaseStatus: 'preview'
    };
  }

  if (/^\/content\/videos\/[^/]+$/.test(pathname)) {
    return {
      id: 'content-video-detail', path: pathname, title: '单视频分析', centerId: 'content', pageId: 'content-videos', type: 'object-detail', permission: 'content.view', releaseStatus: 'released'
    };
  }

  return null;
}
