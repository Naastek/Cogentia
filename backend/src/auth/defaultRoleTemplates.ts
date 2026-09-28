import { canonicalPermissions } from './permissionCatalog.js';

// Every standard employee role can open only its explicitly bound assessment
// history.  Broader assessment access remains an explicit HR/admin grant.
const ownAssessmentPermission = 'assessment.view';

export interface DefaultRoleTemplate {
  id: string;
  label: string;
  code: string;
  description: string;
  permissions: string[];
}

/**
 * Suggested starting points for a newly created role. They are not a policy
 * migration: existing roles retain their stored grants until an administrator
 * explicitly saves a change for that role.
 */
export const defaultRoleTemplates: DefaultRoleTemplate[] = [
  {
    id: 'product_manager',
    label: '产品经理',
    code: 'PM',
    description: '维护产品基础资料、成本和价格版本，并查看关联货品及销售、出库概况。',
    permissions: ['dashboard.view', 'product.view', 'cost.field.view', 'price.field.view', 'product.create', 'product.edit', 'cost.edit', 'price.edit', 'salesUnit.view', 'sales.view', 'outbound.view', ownAssessmentPermission]
  },
  {
    id: 'ecommerce_manager',
    label: '电商经理',
    code: 'ECM',
    description: '维护货品、店铺、报价、内容数据和销售运营配置；默认仅查看平台连接，不管理连接或凭证。',
    permissions: ['dashboard.view', 'sales.view', 'sales.rule.manage', 'quote.view', 'quote.field.view', 'quote.create', 'quote.edit', 'performance.view', 'salesUnit.view', 'salesUnit.edit', 'platformShop.manage', 'outbound.view', 'integration.view', 'content.view', 'content.metrics.field.view', 'content.manage', 'content.sync.manage', 'salesMonthlyStats.view', 'salesMonthlyStats.manage', ownAssessmentPermission]
  },
  {
    id: 'sales',
    label: '销售',
    code: 'SALES',
    description: '查看销售运营、客户来源、报价、销售归属和月度统计。',
    permissions: ['dashboard.view', 'sales.view', 'sales.attribution.view', 'customer.view', 'quote.view', 'salesMonthlyStats.view', ownAssessmentPermission]
  },
  {
    id: 'sales_assistant',
    label: '销售助理',
    code: 'SA',
    description: '处理订单导入、异常、归属、退款制单和月度统计；可编辑对账明细，但默认不看原表或金额、不导出、不审批退款、不锁月结。',
    permissions: ['reconciliation.view', 'reconciliation.edit', 'dashboard.view', 'sales.view', 'salesData.view', 'salesData.import', 'outbound.view', 'outbound.import', 'sales.attribution.view', 'sales.attribution.manage', 'monthClose.view', 'salesRefund.manage', 'salesException.manage', 'quote.view', 'salesUnit.view', 'salesMonthlyStats.view', 'salesMonthlyStats.manage', ownAssessmentPermission]
  },
  {
    id: 'marketing_manager',
    label: '市场经理',
    code: 'MKT',
    description: '维护内容数据及投流、支付指标，查看报价、业绩和月度统计；默认不查看利润或外部 API 配置。',
    permissions: ['dashboard.view', 'quote.view', 'performance.view', 'content.view', 'content.metrics.field.view', 'content.manage', 'content.sync.manage', 'salesMonthlyStats.view', ownAssessmentPermission]
  },
  {
    id: 'supply_chain',
    label: '供应链经理',
    code: 'SCM',
    description: '查看产品测算成本，维护库存和仓库资料，并查看货品、出库和月结状态。',
    permissions: ['dashboard.view', 'product.view', 'cost.field.view', 'inventory.view', 'inventory.manage', 'outbound.view', 'monthClose.view', 'salesUnit.view', ownAssessmentPermission]
  },
  {
    id: 'supervisor',
    label: '主管',
    code: 'SUP',
    description: '只读查看业务总览、销售、出库、货品、报价、库存、业绩、内容、归属和月度统计；成本、价格、报价、利润等敏感字段与导出均需专项授权。',
    permissions: ['dashboard.view', 'sales.view', 'outbound.view', 'salesUnit.view', 'quote.view', 'inventory.view', 'performance.view', 'content.view', 'sales.attribution.view', 'salesMonthlyStats.view', ownAssessmentPermission]
  },
  {
    id: 'finance',
    label: '财务',
    code: 'FIN',
    description: '处理利润费用、对账金额和导出、退款审批及月结锁定，并查看销售、库存、业绩和月度统计。',
    permissions: ['dashboard.view', 'sales.view', 'sales.attribution.view', 'salesData.view', 'inventory.view', 'profit.view', 'profit.field.view', 'performance.view', 'monthClose.view', 'monthClose.lock', 'profit.expense.edit', 'commission.preview', 'export.excel', 'salesMonthlyStats.view', 'salesMonthlyStats.manage', 'reconciliation.view', 'reconciliation.amount.field.view', 'reconciliation.edit', 'reconciliation.export', 'salesRefund.manage', 'salesRefund.approve', ownAssessmentPermission]
  },
  {
    id: 'human_resources',
    label: '人事',
    code: 'HR',
    description: '仅查看全员考核文档并打印归档，不开放其他业务中心或考核维护、同步权限。',
    permissions: ['assessment.view', 'assessment.viewAll', 'assessment.export', 'assessment.confirmation.manage']
  },
  {
    id: 'system_admin',
    label: '系统管理员',
    code: 'ADMIN',
    description: '管理系统、用户、角色、审计及全部已发布业务权限。',
    permissions: [...canonicalPermissions]
  }
];
