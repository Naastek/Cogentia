import { reservedCenters, type NavCenter } from '@ds/layout/Sidebar';
import { withAppBasePath } from './basePath';
import { zhCN } from '../i18n/zhCN';

export interface RouteDefinition {
  id: string;
  path: string;
  title: string;
  centerId: string;
  pageId: string;
  permission?: string;
}

export const routeDefinitions: RouteDefinition[] = [
  { id: 'dashboard-root', path: '/', title: zhCN.nav.dashboard, centerId: 'dashboard', pageId: 'dashboard', permission: 'dashboard.view' },
  { id: 'dashboard', path: '/dashboard', title: zhCN.nav.dashboard, centerId: 'dashboard', pageId: 'dashboard', permission: 'dashboard.view' },
  { id: 'products', path: '/products', title: zhCN.nav.product, centerId: 'product', pageId: 'products', permission: 'product.view' },
  { id: 'design-system', path: '/dev/design-system', title: zhCN.nav.designSystemPreview, centerId: 'account-admin', pageId: 'design-system', permission: 'system.view' },
  { id: 'sales-units', path: '/sales-units', title: zhCN.nav.goods, centerId: 'goods', pageId: 'sales-units', permission: 'salesUnit.view' },
  { id: 'sales-dashboard', path: '/sales-dashboard', title: zhCN.nav.salesDashboard, centerId: 'sales-operations', pageId: 'sales-dashboard', permission: 'sales.view' },
  { id: 'sales-import', path: '/sales-import', title: zhCN.nav.salesImport, centerId: 'sales-operations', pageId: 'sales-import', permission: 'sales.import' },
  {
    id: 'sales-owner-rules',
    path: '/sales-owner-rules',
    title: zhCN.nav.salesOwnerRules,
    centerId: 'sales-operations',
    pageId: 'sales-owner-rules',
    permission: 'sales.rule.manage'
  },
  { id: 'channel-quotes', path: '/channel-quotes', title: zhCN.nav.channelQuotes, centerId: 'sales-operations', pageId: 'channel-quotes', permission: 'quote.view' },
  { id: 'profit-dashboard', path: '/profit-dashboard', title: zhCN.nav.profitDashboard, centerId: 'profit-dashboard', pageId: 'profit-dashboard', permission: 'profit.view' },
  { id: 'inventory', path: '/inventory', title: zhCN.nav.inventory, centerId: 'inventory', pageId: 'inventory', permission: 'inventory.view' },
  { id: 'month-close', path: '/month-close', title: zhCN.nav.monthClose, centerId: 'month-close', pageId: 'month-close', permission: 'monthClose.view' },
  { id: 'performance', path: '/performance', title: zhCN.nav.performance, centerId: 'performance', pageId: 'performance', permission: 'performance.view' },
  { id: 'my-account', path: '/account/me', title: zhCN.nav.myAccount, centerId: 'account-admin', pageId: 'my-account' },
  { id: 'users', path: '/account/users', title: zhCN.nav.userList, centerId: 'account-admin', pageId: 'users', permission: 'system.view' },
  { id: 'permissions', path: '/account/permissions', title: zhCN.nav.permissionMatrix, centerId: 'account-admin', pageId: 'permissions', permission: 'system.view' },
  { id: 'platform-brands', path: '/settings/platform-brands', title: zhCN.nav.platformBrands, centerId: 'platform-admin', pageId: 'platform-brands', permission: 'system.view' },
  { id: 'users-roles', path: '/system/users-roles', title: zhCN.nav.usersRolesPermissions, centerId: 'account-admin', pageId: 'users-roles', permission: 'system.view' },
  { id: 'api-keys', path: '/data-integration/api-keys', title: 'API 密钥与数据集成', centerId: 'api-keys', pageId: 'api-keys', permission: 'api.view' }
];

export const appNavCenters: NavCenter[] = reservedCenters.map((center) => ({
  ...center,
  pages: center.pages?.map((page) => ({
    ...page,
    href: withAppBasePath(page.href)
  }))
}));

export function matchRoute(pathname: string): RouteDefinition | null {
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
      permission: 'product.view'
    };
  }

  return null;
}
