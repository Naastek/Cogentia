import type { NavCenter } from './types';
import { zhCN } from '../../../i18n/zhCN';

const sourceCenterRoles = [
  zhCN.roles.sales,
  zhCN.roles.marketing_manager,
  zhCN.roles.sales_assistant,
  zhCN.roles.supervisor,
  zhCN.roles.system_admin
];

export const reservedCenters: NavCenter[] = [
  {
    id: 'workbench',
    label: zhCN.nav.workbench,
    description: '查看经营摘要、月结状态、预警和待办',
    developmentStage: '1.0',
    developmentOrder: 1,
    permission: 'dashboard.view',
    pages: [
      { id: 'workbench', label: zhCN.nav.dashboardOverview, href: '/workbench', permission: 'dashboard.view' },
      { id: 'workbench-alerts', label: zhCN.nav.alertCenter, href: '/workbench/alerts', permission: 'dashboard.view' }
    ]
  },
  {
    id: 'product',
    label: zhCN.nav.product,
    description: '维护产品资料、BOM 测算、价格体系和生命周期',
    developmentStage: '1.0',
    developmentOrder: 2,
    permission: 'product.view',
    pages: [{ id: 'products', label: zhCN.nav.productList, href: '/products', permission: 'product.view' }]
  },
  {
    id: 'goods',
    label: zhCN.nav.goods,
    description: '维护商品 SKU、组合结构、平台编码、包装和发布状态',
    developmentStage: '1.0',
    developmentOrder: 3,
    permission: 'salesUnit.view',
    pages: [{ id: 'sales-units', label: zhCN.nav.goodsList, href: '/sales-units', permission: 'salesUnit.view' }]
  },
  {
    id: 'sales',
    label: zhCN.nav.sales,
    description: '导入销售数据、管理订单明细、退款、报价和达人合作规则',
    developmentStage: '1.0',
    developmentOrder: 4,
    pages: [
      { id: 'sales-import', label: zhCN.nav.salesImport, href: '/sales/import', permission: 'sales.view' },
      { id: 'sales-import-batches', label: zhCN.nav.importBatches, href: '/sales/import-batches', permission: 'sales.view' },
      { id: 'sales-orders', label: zhCN.nav.salesOrders, href: '/sales/orders', permission: 'sales.view' },
      { id: 'sales-order-items', label: zhCN.nav.salesOrderItems, href: '/sales/order-items', permission: 'sales.view' },
      { id: 'sales-refunds', label: zhCN.nav.refunds, href: '/sales/refunds', permission: 'sales.view' },
      { id: 'sales-quotes', label: zhCN.nav.channelQuotes, href: '/sales/quotes', permission: 'quote.view' },
      { id: 'sales-commission-rules', label: zhCN.nav.influencerCommissionRules, href: '/sales/commission-rules', permission: 'performance.view' }
    ]
  },
  {
    id: 'sources',
    label: zhCN.nav.sources,
    description: '维护业务来源、客户归属和业绩归属配置',
    developmentStage: '2.0',
    developmentOrder: 5,
    permission: 'performance.view',
    allowedRoleLabels: sourceCenterRoles,
    pages: [
      { id: 'sources-attribution', label: zhCN.nav.sourceAttribution, href: '/sources/attribution', permission: 'performance.view' },
      { id: 'sources-business-source', label: zhCN.nav.businessSource, href: '/sources/business-source', permission: 'performance.view' }
    ]
  },
  {
    id: 'inventory',
    label: zhCN.nav.inventory,
    description: '查看库存、履约、发货、快递成本和生产批次实际成本',
    developmentStage: '1.0',
    developmentOrder: 6,
    permission: 'inventory.view',
    pages: [
      { id: 'inventory', label: zhCN.nav.inventory, href: '/inventory', permission: 'inventory.view' },
      { id: 'inventory-production-batches', label: zhCN.nav.productionBatches, href: '/inventory/production-batches', permission: 'inventory.view' }
    ]
  },
  {
    id: 'profit',
    label: zhCN.nav.profit,
    description: '查看利润、费用账本和成本快照',
    developmentStage: '2.0',
    developmentOrder: 7,
    permission: 'profit.view',
    pages: [
      { id: 'profit-dashboard', label: zhCN.nav.profitDashboard, href: '/profit', permission: 'profit.view' },
      { id: 'profit-expenses', label: zhCN.nav.expenses, href: '/profit/expenses', permission: 'profit.view' }
    ]
  },
  {
    id: 'performance',
    label: zhCN.nav.performance,
    description: '查看业绩归属、提成规则和结算状态',
    developmentStage: '2.0',
    developmentOrder: 8,
    permission: 'performance.view',
    pages: [
      { id: 'performance', label: zhCN.nav.performanceDashboard, href: '/performance', permission: 'performance.view' },
      { id: 'performance-attribution', label: zhCN.nav.performanceAttribution, href: '/performance/attribution', permission: 'performance.view' },
      { id: 'performance-commission-plans', label: zhCN.nav.commissionPlans, href: '/performance/commission-plans', permission: 'performance.view' },
      { id: 'performance-settlements', label: zhCN.nav.commissionSettlements, href: '/performance/settlements', permission: 'performance.view' }
    ]
  },
  {
    id: 'month-close',
    label: zhCN.nav.monthClose,
    description: '执行月结锁定、差异校正和回溯检查',
    developmentStage: '4.0',
    developmentOrder: 9,
    permission: 'monthClose.view',
    pages: [{ id: 'month-close', label: zhCN.nav.monthClose, href: '/month-close', permission: 'monthClose.view' }]
  },
  {
    id: 'integration',
    label: zhCN.nav.dataIntegration,
    description: '管理 API 密钥、导入模板、外部系统映射和导出记录',
    developmentStage: '3.0',
    developmentOrder: 10,
    pages: [
      { id: 'api-keys', label: zhCN.nav.apiKeys, href: '/integration/api-keys', permission: 'api.view' },
      { id: 'integration-import-templates', label: zhCN.nav.importTemplates, href: '/integration/import-templates', permission: 'api.view' },
      { id: 'integration-connectors', label: zhCN.nav.connectors, href: '/integration/connectors', permission: 'system.view' },
      { id: 'integration-export-logs', label: zhCN.nav.exportLogs, href: '/integration/export-logs', permission: 'api.view' }
    ]
  },
  {
    id: 'system',
    label: zhCN.nav.systemAdmin,
    description: '管理个人账号、用户、角色、权限、日志、规则和备份',
    developmentStage: '1.0',
    developmentOrder: 11,
    pages: [
      { id: 'my-account', label: zhCN.nav.myAccount, href: '/account/me' },
      { id: 'users', label: zhCN.nav.userList, href: '/system/users', permission: 'system.view' },
      { id: 'system-roles', label: zhCN.nav.roles, href: '/system/roles', permission: 'system.view' },
      { id: 'permissions', label: zhCN.nav.permissionMatrix, href: '/system/permissions', permission: 'system.view' },
      { id: 'system-audit-logs', label: zhCN.nav.auditLogs, href: '/system/audit-logs', permission: 'system.view' },
      { id: 'system-business-rules', label: zhCN.nav.businessRules, href: '/system/business-rules', permission: 'system.view' },
      { id: 'system-backups', label: zhCN.nav.backups, href: '/system/backups', permission: 'system.view' },
      { id: 'design-system', label: zhCN.nav.designSystemPreview, href: '/dev/design-system', permission: 'system.view' }
    ]
  }
];
