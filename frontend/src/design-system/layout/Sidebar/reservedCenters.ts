import type { NavCenter } from './types';
import { zhCN } from '../../../i18n/zhCN';

const sourceCenterRoleIds = ['sales', 'marketing_manager', 'sales_assistant', 'supervisor', 'system_admin'];
const productCenterRoleIds = ['product_manager', 'supply_chain', 'system_admin'];

export const reservedCenters: NavCenter[] = [
  { id: 'assessment', label: '考核中心', description: '按月查看目标与考核文档，打印签字归档', developmentStage: '1.0', developmentOrder: 8, permission: 'assessment.view', pages: [
    { id: 'documents', label: '月度考核文档', href: '/assessment/documents', permission: 'assessment.view', releaseStatus: 'released' }
  ] },
  {
    id: 'workbench',
    label: zhCN.nav.workbench,
    description: '按日、周、月、季度和年度查看销售额、销量与经营排行',
    developmentStage: '1.0',
    developmentOrder: 1,
    permission: 'dashboard.view',
    anyPermissions: ['profit.view', 'performance.view'],
    pages: [
      { id: 'workbench', label: zhCN.nav.dashboardOverview, href: '/workbench', permission: 'dashboard.view', releaseStatus: 'released' },
      { id: 'workbench-alerts', label: zhCN.nav.alertCenter, href: '/workbench/alerts', permission: 'dashboard.view', releaseStatus: 'reserved' },
      { id: 'profit-dashboard', label: zhCN.nav.profit, href: '/profit', permission: 'profit.view', releaseStatus: 'released' },
      { id: 'profit-expenses', label: zhCN.nav.expenses, href: '/profit/expenses', permission: 'profit.view', releaseStatus: 'reserved' },
      { id: 'performance', label: zhCN.nav.performance, href: '/performance', permission: 'performance.view', releaseStatus: 'released' },
      { id: 'performance-attribution', label: zhCN.nav.performanceAttribution, href: '/performance/attribution', permission: 'performance.view', releaseStatus: 'reserved' },
      { id: 'performance-commission-plans', label: zhCN.nav.commissionPlans, href: '/performance/commission-plans', permission: 'performance.view', releaseStatus: 'reserved' },
      { id: 'performance-settlements', label: zhCN.nav.commissionSettlements, href: '/performance/settlements', permission: 'performance.view', releaseStatus: 'reserved' }
    ]
  },
  {
    id: 'product',
    label: zhCN.nav.product,
    description: '维护产品资料、BOM 测算、价格体系和生命周期',
    developmentStage: '1.0',
    developmentOrder: 2,
    permission: 'product.view',
    allowedRoleIds: productCenterRoleIds,
    pages: [{ id: 'products', label: zhCN.nav.productList, href: '/products', permission: 'product.view', allowedRoleIds: productCenterRoleIds, releaseStatus: 'released' }]
  },
  {
    id: 'goods',
    label: zhCN.nav.goods,
    description: '维护货品编号、组成产品和待校正状态',
    developmentStage: '1.0',
    developmentOrder: 3,
    permission: 'salesUnit.view',
    pages: [{ id: 'sales-units', label: zhCN.nav.goodsList, href: '/goods', permission: 'salesUnit.view', releaseStatus: 'released' }]
  },
  {
    id: 'sales',
    label: zhCN.nav.sales,
    description: '查看销售额与销量，管理销售数据、销售业绩统计与流程、销售归属、店铺和店铺报价',
    developmentStage: '1.0',
    developmentOrder: 4,
    pages: [
      { id: 'sales-volume', label: zhCN.nav.outboundDashboard, href: '/sales/volume', permission: 'outbound.view', anyPermissions: ['inventory.view', 'inventory.manage', 'salesData.view', 'sales.view'], releaseStatus: 'released' },
      { id: 'sales-reconciliation', label: zhCN.nav.salesReconciliation, href: '/sales/reconciliation', permission: 'reconciliation.view', releaseStatus: 'released' },
      { id: 'sales-data-import', label: zhCN.nav.salesDataImport, href: '/sales/data-import', permission: 'salesData.view', releaseStatus: 'preview' },
      { id: 'sales-exceptions', label: '销售异常中心', href: '/sales/exceptions', permission: 'salesData.view', releaseStatus: 'released' },
      { id: 'sales-refunds', label: '退款处理', href: '/sales/refunds', permission: 'salesData.view', releaseStatus: 'released' },
      { id: 'sales-monthly-stats', label: zhCN.nav.salesMonthlyStats, href: '/sales/monthly-stats', permission: 'salesMonthlyStats.view', releaseStatus: 'released' },
      { id: 'sales-shops', label: zhCN.nav.storeManagement, href: '/sales/shops', permission: 'sales.view', anyPermissions: ['platformShop.manage', 'inventory.view', 'inventory.manage'], releaseStatus: 'released' },
      { id: 'sales-attribution', label: zhCN.nav.salesAttribution, href: '/sales/attribution', permission: 'sales.attribution.view', releaseStatus: 'released' },
      { id: 'sales-quotes', label: zhCN.nav.channelQuotes, href: '/sales/quotes', permission: 'quote.view', releaseStatus: 'released' },
      { id: 'sources-attribution', label: zhCN.nav.sourceAttribution, href: '/sources/attribution', permission: 'performance.view', anyPermissions: ['sales.view', 'customer.view'], allowedRoleIds: sourceCenterRoleIds, releaseStatus: 'reserved' },
      { id: 'sources-business-source', label: zhCN.nav.businessSource, href: '/sources/business-source', permission: 'performance.view', anyPermissions: ['sales.view', 'customer.view'], allowedRoleIds: sourceCenterRoleIds, releaseStatus: 'reserved' }
    ]
  },
  {
    id: 'inventory',
    label: zhCN.nav.inventory,
    description: '查看分仓库存、维护库存快照并处理库存预警',
    developmentStage: '1.0',
    developmentOrder: 6,
    pages: [{ id: 'inventory', label: zhCN.nav.inventory, href: '/inventory', permission: 'inventory.view', releaseStatus: 'released' }]
  },
  {
    id: 'month-close',
    label: zhCN.nav.monthClose,
    description: '查看历史月结记录、差异校正和数据检查',
    developmentStage: '1.0',
    developmentOrder: 7,
    permission: 'monthClose.view',
    pages: [{ id: 'month-close', label: zhCN.nav.monthClose, href: '/month-close', permission: 'monthClose.view', releaseStatus: 'reserved' }]
  },
  {
    id: 'content',
    label: zhCN.nav.contentManagement,
    description: '以统一视频为数据对象，集中完成内容分析、字段管理与报表导入',
    developmentStage: '1.0',
    developmentOrder: 5,
    permission: 'content.view',
    pages: [
      { id: 'content-overview', label: zhCN.nav.contentOverview, href: '/content', permission: 'content.view', releaseStatus: 'released' },
      { id: 'content-products', label: zhCN.nav.contentProducts, href: '/content/products', permission: 'content.view', releaseStatus: 'released' },
      { id: 'content-videos', label: zhCN.nav.contentVideos, href: '/content/videos', permission: 'content.view', releaseStatus: 'released' },
      { id: 'content-accounts', label: zhCN.nav.contentAccounts, href: '/content/accounts', permission: 'content.view', releaseStatus: 'released' },
      { id: 'content-imports', label: zhCN.nav.contentImports, href: '/content/imports', permission: 'content.view', releaseStatus: 'released' }
    ]
  },
  {
    id: 'integration',
    label: zhCN.nav.dataIntegration,
    description: '配置内部 AI 数据分析与对外只读 API',
    developmentStage: '3.0',
    developmentOrder: 8,
    pages: [
      { id: 'feishu', label: '飞书集成', href: '/integration/feishu', permission: 'integration.view', releaseStatus: 'released' },
      { id: 'integration-connectors', label: zhCN.nav.connectors, href: '/integration/connectors', permission: 'integration.view', releaseStatus: 'reserved' },
      { id: 'ai-data-analysis', label: zhCN.nav.aiDataAnalysis, href: '/integration/ai-analysis', permission: 'api.view', releaseStatus: 'released' },
      { id: 'external-api', label: zhCN.nav.externalApi, href: '/integration/external-api', permission: 'api.view', releaseStatus: 'released' },
      { id: 'integration-import-templates', label: zhCN.nav.importTemplates, href: '/integration/import-templates', permission: 'api.view', releaseStatus: 'preview' },
      { id: 'integration-export-logs', label: zhCN.nav.exportLogs, href: '/integration/export-logs', permission: 'api.view', releaseStatus: 'reserved' }
    ]
  },
  {
    id: 'system',
    label: zhCN.nav.systemAdmin,
    description: '管理用户、角色、权限、日志和备份',
    developmentStage: '1.0',
    developmentOrder: 9,
    pages: [
      { id: 'users', label: zhCN.nav.userList, href: '/system/users', permission: 'system.view', releaseStatus: 'released' },
      { id: 'system-roles', label: zhCN.nav.roles, href: '/system/roles', permission: 'system.view', releaseStatus: 'released' },
      { id: 'system-audit-logs', label: zhCN.nav.auditLogs, href: '/system/audit-logs', permission: 'audit.view', allowedRoleIds: ['system_admin'], releaseStatus: 'released' },
      { id: 'system-backups', label: zhCN.nav.backups, href: '/system/backups', permission: 'system.view', releaseStatus: 'reserved' }
    ]
  }
];
