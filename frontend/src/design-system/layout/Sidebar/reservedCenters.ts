import type { NavCenter } from './types';
import { zhCN } from '../../../i18n/zhCN';

export const reservedCenters: NavCenter[] = [
  { id: 'dashboard', label: zhCN.nav.dashboard, description: '查看核心经营指标、销售状态和近期数据导入结果', developmentStage: '2.0', developmentOrder: 6, permission: 'dashboard.view', pages: [{ id: 'dashboard', label: zhCN.nav.dashboardOverview, href: '/dashboard', permission: 'dashboard.view' }] },
  {
    id: 'product',
    label: zhCN.nav.product,
    description: '维护产品资料、BOM 测算、价格体系和生命周期',
    developmentStage: '1.0',
    developmentOrder: 1,
    pages: [{ id: 'products', label: zhCN.nav.productList, href: '/products', permission: 'product.view' }]
  },
  {
    id: 'goods',
    label: zhCN.nav.goods,
    description: '维护商品 SKU、组合结构、平台编码、包装和发布状态',
    developmentStage: '1.0',
    developmentOrder: 2,
    permission: 'salesUnit.view',
    pages: [{ id: 'sales-units', label: zhCN.nav.goodsList, href: '/sales-units', permission: 'salesUnit.view' }]
  },
  {
    id: 'sales-operations',
    label: zhCN.nav.salesOperationsCenter,
    description: '查看销售看板、导入销售数据、维护负责人规则和渠道报价',
    developmentStage: '1.0',
    developmentOrder: 5,
    pages: [
      { id: 'sales-dashboard', label: zhCN.nav.salesDashboard, href: '/sales-dashboard', permission: 'sales.view' },
      { id: 'sales-import', label: zhCN.nav.salesImport, href: '/sales-import', permission: 'sales.import' },
      { id: 'sales-owner-rules', label: zhCN.nav.salesOwnerRules, href: '/sales-owner-rules', permission: 'sales.rule.manage' },
      { id: 'channel-quotes', label: zhCN.nav.channelQuotes, href: '/channel-quotes', permission: 'quote.view' }
    ]
  },
  { id: 'inventory', label: zhCN.nav.inventory, description: '按产品维度查看与校正每日库存快照', developmentStage: '1.0', developmentOrder: 3, permission: 'inventory.view', pages: [{ id: 'inventory', label: zhCN.nav.inventory, href: '/inventory', permission: 'inventory.view' }] },
  { id: 'platform-admin', label: zhCN.nav.platformAdmin, description: '管理平台店铺信息和投流数据', developmentStage: '1.0', developmentOrder: 4, permission: 'system.view', pages: [{ id: 'platform-brands', label: zhCN.nav.platformBrands, href: '/settings/platform-brands', permission: 'system.view' }] },
  {
    id: 'account-admin',
    label: zhCN.nav.accountAdmin,
    description: '管理个人账号、用户、角色和权限配置',
    developmentStage: '1.0',
    developmentOrder: 6,
    pages: [
      { id: 'my-account', label: zhCN.nav.myAccount, href: '/account/me' },
      { id: 'users', label: zhCN.nav.userList, href: '/account/users', permission: 'system.view' },
      { id: 'users-roles', label: zhCN.nav.usersRolesPermissions, href: '/system/users-roles', permission: 'system.view' },
      { id: 'permissions', label: zhCN.nav.permissionMatrix, href: '/account/permissions', permission: 'system.view' }
    ]
  },
  { id: 'performance', label: zhCN.nav.performance, description: '查看业绩归属、提成试算和结算状态', developmentStage: '2.0', developmentOrder: 8, permission: 'performance.view', pages: [{ id: 'performance', label: zhCN.nav.performance, href: '/performance', permission: 'performance.view' }] },
  { id: 'profit-dashboard', label: zhCN.nav.profitDashboard, description: '查看成本、费用、渠道利润和履约后利润结构', developmentStage: '2.0', developmentOrder: 9, permission: 'profit.view', pages: [{ id: 'profit-dashboard', label: zhCN.nav.profitDashboard, href: '/profit-dashboard', permission: 'profit.view' }] },
  { id: 'api-keys', label: zhCN.nav.apiKeys, description: '管理 API 密钥和数据集成权限', developmentStage: '3.0', developmentOrder: 10, permission: 'api.view', pages: [{ id: 'api-keys', label: zhCN.nav.apiKeys, href: '/data-integration/api-keys', permission: 'api.view' }] },
  { id: 'month-close', label: zhCN.nav.monthClose, description: '执行月结锁定、差异校正和回溯检查', developmentStage: '4.0', developmentOrder: 11, permission: 'monthClose.view', pages: [{ id: 'month-close', label: zhCN.nav.monthClose, href: '/month-close', permission: 'monthClose.view' }] }
];
