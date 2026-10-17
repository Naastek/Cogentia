export const pagePermissionMap = {
  'salesApproval.view': ['sales.sales-monthly-stats'],
  'salesApproval.submit': ['sales.sales-monthly-stats'],
  'salesApproval.submitForOthers': ['sales.sales-monthly-stats'],
  'salesApproval.amount.field.view': ['sales.sales-monthly-stats'],
  'assessment.view': ['assessment.documents'],
  'assessment.viewAll': ['assessment.documents'],
  'assessment.viewDirectReports': ['assessment.documents'],
  'assessment.viewAllReports': ['assessment.documents'],
  'assessment.manage': ['assessment.documents'],
  'assessment.confirmation.manage': ['assessment.documents'],
  'assessment.export': ['assessment.documents'],
  'reconciliation.view': ['sales.sales-reconciliation'],
  'reconciliation.amount.field.view': ['sales.sales-reconciliation'],
  'reconciliation.source.field.view': ['sales.sales-reconciliation'],
  'reconciliation.edit': ['sales.sales-reconciliation'],
  'reconciliation.settings.manage': ['sales.sales-reconciliation'],
  'reconciliation.export': ['sales.sales-reconciliation'],

  'content.view': ['content.content-overview', 'content.content-products', 'content.content-videos', 'content.content-accounts', 'content.content-imports'],
  'content.manage': ['content.content-products', 'content.content-videos', 'content.content-accounts', 'content.content-imports'],
  'content.metrics.field.view': ['content.content-overview', 'content.content-products', 'content.content-videos'],
  'content.sync.manage': ['content.content-imports'],
  'api.view': ['integration.ai-data-analysis', 'integration.external-api', 'integration.integration-import-templates', 'integration.integration-export-logs'],
  'api.manage': ['integration.ai-data-analysis', 'integration.external-api'],
  'api.salesAmount.field.view': ['integration.ai-data-analysis', 'integration.external-api'],
  'api.inventoryValue.field.view': ['integration.ai-data-analysis', 'integration.external-api'],
  'integration.view': ['integration.integration-connectors', 'integration.feishu'],
  'integration.manage': ['integration.integration-connectors', 'integration.feishu'],
  'integration.credentials.manage': ['integration.integration-connectors', 'integration.feishu'],
  'audit.view': ['system.system-audit-logs'],
  'commission.preview': ['workbench.performance'],
  'cost.field.view': ['product.products', 'inventory.inventory'],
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
    'sales.sales-shops'
  ],
  'inventory.manage': ['inventory.inventory', 'sales.sales-volume', 'sales.sales-shops'],
  'inventory.view': [
    'product.products',
    'inventory.inventory',
    'sales.sales-volume',
    'sales.sales-shops'
  ],
  'monthClose.lock': ['month-close.month-close'],
  'monthClose.view': ['month-close.month-close', 'sales.sales-quotes'],
  'outbound.import': ['sales.sales-volume'],
  'outbound.view': ['sales.sales-volume'],
  'performance.edit': ['workbench.performance'],
  'performance.view': [
    'workbench.performance',
    'workbench.performance-attribution',
    'workbench.performance-commission-plans',
    'workbench.performance-settlements',
    'sales.sources-attribution',
    'sales.sources-business-source'
  ],
  'platformShop.manage': ['sales.sales-shops', 'sales.sales-data-import'],
  'price.edit': ['product.products'],
  'price.field.view': ['product.products', 'inventory.inventory'],
  'product.create': ['product.products'],
  'product.edit': ['product.products'],
  'product.field.view': ['product.products', 'inventory.inventory'],
  'product.view': ['product.products', 'goods.sales-units', 'inventory.inventory'],
  'profit.expense.edit': ['workbench.profit-dashboard'],
  'profit.field.view': ['workbench.profit-dashboard', 'workbench.performance'],
  'profit.view': ['workbench.profit-dashboard', 'workbench.profit-expenses'],
  'quote.create': ['sales.sales-quotes'],
  'quote.edit': ['sales.sales-quotes'],
  'quote.field.view': ['sales.sales-quotes'],
  'quote.void': ['sales.sales-quotes'],
  'quote.view': ['sales.sales-quotes'],
  'role.manage': ['system.system-roles'],
  'sales.rule.manage': [],
  'sales.attribution.view': ['sales.sales-attribution'],
  'sales.attribution.manage': ['sales.sales-attribution'],
  'salesMonthlyStats.view': ['sales.sales-monthly-stats'],
  'salesMonthlyStats.manage': ['sales.sales-monthly-stats'],
  'sales.import': [],
  'salesData.view': ['sales.sales-data-import', 'sales.sales-exceptions', 'sales.sales-refunds', 'sales.sales-volume'],
  'salesData.import': ['sales.sales-data-import', 'sales.sales-exceptions', 'sales.sales-volume'],
  'dealerPrice.manage': ['sales.sales-data-import', 'sales.sales-shops'],
  'salesRefund.manage': ['sales.sales-refunds'],
  'salesRefund.approve': ['sales.sales-refunds'],
  'salesException.manage': ['sales.sales-exceptions'],
  'sales.view': [
    'sales.sales-volume',
    'sales.sales-shops',
    'sales.sources-attribution',
    'sales.sources-business-source'
  ],
  'salesUnit.edit': ['goods.sales-units', 'product.products', 'sales.sales-data-import'],
  'salesUnit.view': ['goods.sales-units', 'product.products'],
  'system.view': [
    'system.users',
    'system.system-roles',
    'system.system-backups'
  ],
  'user.manage': ['system.users']
} as const satisfies Record<string, readonly string[]>;

export type PageMappedPermission = keyof typeof pagePermissionMap;

export type PermissionMetadata = {
  label: string;
  description: string;
};

export const permissionMetadata = {
  'salesApproval.view': { label: '商务销售审批 · 查看本人', description: '查看本人创建的商务销售审批状态。' },
  'salesApproval.submitForOthers': { label: '商务销售审批 · 历史代填记录', description: '查看当前账号过去为其他人员创建的审批记录；新审批只能由本人发起。' },
  'salesApproval.submit': { label: '商务销售审批 · 提交', description: '填写、上传资料并以本人绑定的飞书身份提交现有流程。' },
  'salesApproval.amount.field.view': { label: '商务销售审批 · 查看金额', description: '查看本人审批的销售、提成金额及附件信息。' },
  'assessment.view': { label: '考核文档 · 查看本人', description: '查看已绑定账号的月度目标与考核文档。' },
  'assessment.viewDirectReports': { label: '考核文档 · 查看直属下属', description: '查看当前直属下属绑定的全部月份考核文档，包含历史月份。' },
  'assessment.viewAllReports': { label: '考核文档 · 查看全部下属', description: '查看当前直属及各级间接下属绑定的全部月份考核文档。' },
  'assessment.viewAll': { label: '考核文档 · 查看全员', description: '查看所有已拉取人员的考核文档。' },
  'assessment.manage': { label: '考核文档 · 管理账号绑定', description: '将系统账号绑定到明确的来源人员。' },
  'assessment.confirmation.manage': { label: '考核文档 · 拉取已归档月份', description: '兼容既有角色，可为选定员工的已归档月份重新拉取飞书数据。' },
  'assessment.export': { label: '考核文档 · 历史导出授权', description: '仅保留旧角色配置；打印归档由已绑定的被考核人本人执行。' },
  'reconciliation.source.field.view': { label: '月度出库对账 · 查看原表字段与搜索', description: '允许查看、搜索和导出已授权原表字段；金额字段另行校验。' },
  'reconciliation.view': { label: '月度出库对账 · 查看明细', description: '月度出库对账的查看明细权限。' },
  'reconciliation.amount.field.view': { label: '月度出库对账 · 查看金额', description: '月度出库对账的查看金额权限。' },
  'reconciliation.edit': { label: '月度出库对账 · 编辑对账', description: '月度出库对账的编辑对账权限。' },
  'reconciliation.settings.manage': { label: '月度出库对账 · 管理项目', description: '月度出库对账的管理项目权限。' },
  'reconciliation.export': { label: '月度出库对账 · 导出', description: '月度出库对账的导出权限。' },

  'content.view': {
    label: '内容管理查看',
    description: '查看内容总览、产品工作台、账号、达人、视频多维表、导入覆盖状态和非敏感内容指标。'
  },
  'content.manage': {
    label: '内容管理维护',
    description: '维护视频、素材和投放计划的单一产品关联，确认店品 ID 到产品中心的映射，以及推广场景、数据标签、审核状态和备注。'
  },
  'content.metrics.field.view': {
    label: '内容投流与支付指标查看',
    description: '查看投流消耗、归因支付金额、订单数和平台支付 ROI；缺少时这些字段脱敏。'
  },
  'content.sync.manage': {
    label: '内容报表导入管理',
    description: '上传、校验并确认内容手工报表导入记录。'
  },
  'product.view': {
    label: '产品资料查看',
    description: '查看产品基础、成本、价格、单位与库存绑定资料。'
  },
  'product.create': {
    label: '货品核算资料新增',
    description: '新增货品基础与核算兼容资料。'
  },
  'product.edit': {
    label: '货品核算资料编辑',
    description: '编辑货品基础、核算、组成关系和兼容属性。'
  },
  'product.field.view': {
    label: '货品敏感字段查看',
    description: '查看货品成本、价格等敏感字段；缺少时相应字段显示为脱敏。'
  },
  'cost.edit': {
    label: '成本版本编辑',
    description: '维护产品成本版本和成本生效信息。'
  },
  'cost.field.view': {
    label: '产品测算成本查看',
    description: '查看产品经理维护的测算成本和库存成本字段。'
  },
  'price.edit': {
    label: '价格版本编辑',
    description: '维护产品价格版本和价格生效信息。'
  },
  'price.field.view': {
    label: '产品价格查看',
    description: '查看产品价格版本和定价字段。'
  },
  'salesUnit.view': {
    label: '货品查看',
    description: '查看货品列表、详情和组成产品。'
  },
  'salesUnit.edit': {
    label: '货品编辑',
    description: '编辑货品编号、组成、销售状态和历史兼容信息。'
  },
  'inventory.view': {
    label: '库存查看',
    description: '查看库存、库存快照和店铺库存相关页面；销售数据中的销量按原有授权继续可见，金额仍需销售查看权限。'
  },
  'inventory.manage': {
    label: '库存管理',
    description: '管理库存快照、仓库资料，并按原有授权处理仓库出库导入。'
  },
  'outbound.view': {
    label: '出库数据查看',
    description: '查看旺店通出库任务、导入结果和出库分析。'
  },
  'outbound.import': {
    label: '出库数据导入',
    description: '检查、预览、重新校验并确认旺店通出库文件。'
  },
  'platformShop.manage': {
    label: '平台店铺管理',
    description: '维护平台店铺、别名和销售数据导入店铺映射。'
  },
  'quote.view': {
    label: '店铺报价查看',
    description: '查看店铺报价列表、详情和月结关联报价。'
  },
  'quote.create': {
    label: '店铺报价新增',
    description: '新增店铺报价并提交报价基础信息。'
  },
  'quote.edit': {
    label: '店铺报价编辑',
    description: '编辑价格日历的上架价、促销活动和计算顺序；还需报价查看及字段查看权限。'
  },
  'quote.void': {
    label: '店铺报价作废(暂未使用)',
    description: '作废店铺报价；当前页面能力暂未开放使用。'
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
  'sales.attribution.view': {
    label: '销售归属查看',
    description: '查看订单在结算月份内的销售归属和分配进度。'
  },
  'sales.attribution.manage': {
    label: '销售归属管理',
    description: '按结算月份批量把订单归属到指定系统用户。'
  },
  'salesMonthlyStats.view': {
    label: '销售月度统计查看',
    description: '查看销售业绩统计与流程的附件销售额、加减费用和结算单文案。'
  },
  'salesMonthlyStats.manage': {
    label: '销售月度统计管理',
    description: '导入销量附件、核对各 Sheet 金额合计，并维护加减费用后生成提成计算底数。'
  },
  'salesData.view': {
    label: '销售数据运营查看',
    description: '查看销售数据导入、异常和退款工作台。'
  },
  'salesData.import': {
    label: '销售数据导入',
    description: '导入、检查并确认平台订单和仓库出库销售数据。'
  },
  'dealerPrice.manage': {
    label: '经销商价格管理',
    description: '维护经销商店铺的货品价格版本和导入规则。'
  },
  'salesRefund.manage': {
    label: '销售退款管理',
    description: '创建、编辑并提交销售退款和退货记录。'
  },
  'salesRefund.approve': {
    label: '销售退款审批',
    description: '审批锁账月份的退款后续调整版本；未锁账退款确认由退款管理权限控制。'
  },
  'salesException.manage': {
    label: '销售异常管理',
    description: '重新计算并处理销售数据异常。'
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
    description: '查看系统用户、角色和备份等系统管理信息；操作日志与店铺管理使用独立权限。'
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
    label: '操作日志查看',
    description: '查看系统操作日志；敏感载荷按字段权限脱敏。'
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
  'api.manage': {
    label: 'API 接入管理',
    description: '创建和撤销外部只读 API 密钥；密钥仅在创建成功时显示一次。'
  },
  'api.salesAmount.field.view': {
    label: 'API 销售金额查看',
    description: '允许外部只读 API 返回销售金额汇总；不开放订单、客户、成本或利润明细。'
  },
  'api.inventoryValue.field.view': {
    label: 'API 库存货值查看',
    description: '允许外部只读 API 返回库存成本货值与销售价货值；未配置时只返回“没有配置”。'
  },
  'integration.view': {
    label: '平台连接查看',
    description: '查看电商平台连接状态、数据能力和同步健康。'
  },
  'integration.manage': {
    label: '平台连接管理',
    description: '创建平台连接、发起授权并管理同步任务。'
  },
  'integration.credentials.manage': {
    label: '平台凭证管理',
    description: '填写或替换电商平台应用密钥；凭证内容不会回显。'
  },
  'customer.view': {
    label: '客户来源查看(预留)',
    description: '查看客户来源、归因和业务来源相关预留能力。'
  }
} as const satisfies Record<string, PermissionMetadata>;

export type PermissionDependencyViolation = {
  permission: string;
  requires: string[];
  missing: string[];
};

export const permissionDependencies = {
  'assessment.viewAll': ['assessment.view'],
  'assessment.viewDirectReports': ['assessment.view'],
  'assessment.viewAllReports': ['assessment.view'],
  'assessment.manage': ['assessment.view', 'assessment.viewAll'],
  'assessment.confirmation.manage': ['assessment.view', 'assessment.viewAll'],
  'assessment.export': ['assessment.view'],
  'reconciliation.source.field.view': ['reconciliation.view'],
  'reconciliation.amount.field.view': ['reconciliation.view'],
  'reconciliation.edit': ['reconciliation.view'],
  'reconciliation.settings.manage': ['reconciliation.view'],
  'reconciliation.export': ['reconciliation.view'],

  'product.create': ['product.view'],
  'product.edit': ['product.view'],
  'product.field.view': ['product.view'],
  'cost.edit': ['product.view'],
  'cost.field.view': ['product.view'],
  'price.edit': ['product.view'],
  'price.field.view': ['product.view'],
  'salesUnit.edit': ['salesUnit.view'],
  'inventory.manage': ['inventory.view'],
  'outbound.import': ['outbound.view'],
  'quote.create': ['quote.view', 'salesUnit.view'],
  'quote.edit': ['quote.view'],
  'quote.field.view': ['quote.view'],
  'quote.void': ['quote.view'],
  'profit.expense.edit': ['profit.view'],
  'profit.field.view': ['profit.view'],
  'sales.import': ['sales.view'],
  'sales.rule.manage': ['sales.view'],
  'sales.attribution.manage': ['sales.attribution.view'],
  'salesMonthlyStats.manage': ['salesMonthlyStats.view'],
  'salesData.import': ['salesData.view'],
  'dealerPrice.manage': ['salesData.view', 'salesUnit.view'],
  'salesRefund.manage': ['salesData.view'],
  'salesRefund.approve': ['salesData.view', 'salesRefund.manage'],
  'salesException.manage': ['salesData.view'],
  'monthClose.lock': ['monthClose.view'],
  'performance.edit': ['performance.view'],
  'commission.preview': ['performance.view'],
  'content.manage': ['content.view'],
  'content.metrics.field.view': ['content.view'],
  'content.sync.manage': ['content.view'],
  'user.manage': ['system.view'],
  'role.manage': ['system.view'],
  'api.manage': ['api.view'],
  'api.salesAmount.field.view': ['api.view'],
  'api.inventoryValue.field.view': ['api.view'],
  'integration.manage': ['integration.view'],
  'integration.credentials.manage': ['integration.view', 'integration.manage']
} as const satisfies Record<string, readonly string[]>;

export function missingPermissionDependencies(permissions: readonly string[]): PermissionDependencyViolation[] {
  const permissionSet = new Set(permissions);
  return Object.entries(permissionDependencies).flatMap(([permission, requires]) => {
    if (!permissionSet.has(permission)) {
      return [];
    }
    const missing = requires.filter((dependency) => !permissionSet.has(dependency));
    return missing.length > 0 ? [{ permission, requires: [...requires], missing }] : [];
  });
}

export interface AuditActionPageMapping {
  prefix: string;
  pageKey?: string;
  fallbackLabel: string;
}

export const auditActionPageMappings: readonly AuditActionPageMapping[] = [
  { prefix: '创建产品', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '编辑产品', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '归档产品', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '彻底删除产品', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '新增成本版本', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '新增价格版本', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '维护产品关联', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '回填产品目录项稳定 ID', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '创建产品目录项', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '更新产品目录项', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '编辑产品目录项', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '删除产品目录项', pageKey: 'product.products', fallbackLabel: '产品中心' },
  { prefix: '创建销售单元', pageKey: 'goods.sales-units', fallbackLabel: '货品中心' },
  { prefix: '编辑销售单元', pageKey: 'goods.sales-units', fallbackLabel: '货品中心' },
  { prefix: '归档销售单元', pageKey: 'goods.sales-units', fallbackLabel: '货品中心' },
  { prefix: '彻底删除销售单元', pageKey: 'goods.sales-units', fallbackLabel: '货品中心' },
  { prefix: '停用或恢复销售单元', pageKey: 'goods.sales-units', fallbackLabel: '货品中心' },
  { prefix: '确认货品编号导入', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '确认销售单元仓库编码导入', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '预览仓库出库导入', pageKey: 'sales.sales-volume', fallbackLabel: '销售数据' },
  { prefix: '检查仓库出库文件', pageKey: 'sales.sales-volume', fallbackLabel: '销售数据' },
  { prefix: '重新检查仓库出库文件', pageKey: 'sales.sales-volume', fallbackLabel: '销售数据' },
  { prefix: '确认仓库出库导入', pageKey: 'sales.sales-volume', fallbackLabel: '销售数据' },
  { prefix: '创建出库备注选项', pageKey: 'sales.sales-reconciliation', fallbackLabel: '月度出库对账' },
  { prefix: '更新出库行备注', pageKey: 'sales.sales-reconciliation', fallbackLabel: '月度出库对账' },
  { prefix: '清除出库行备注', pageKey: 'sales.sales-reconciliation', fallbackLabel: '月度出库对账' },
  { prefix: '创建出库对账项目', pageKey: 'sales.sales-reconciliation', fallbackLabel: '月度出库对账' },
  { prefix: '更新出库对账项目', pageKey: 'sales.sales-reconciliation', fallbackLabel: '月度出库对账' },
  { prefix: '更新出库行对账', pageKey: 'sales.sales-reconciliation', fallbackLabel: '月度出库对账' },
  { prefix: '分配出库包裹金额', pageKey: 'sales.sales-reconciliation', fallbackLabel: '月度出库对账' },
  { prefix: '预览销售月度统计导入', pageKey: 'sales.sales-monthly-stats', fallbackLabel: '销售业绩统计与流程' },
  { prefix: '确认销售月度统计导入', pageKey: 'sales.sales-monthly-stats', fallbackLabel: '销售业绩统计与流程' },
  { prefix: '更新销售月度统计费用', pageKey: 'sales.sales-monthly-stats', fallbackLabel: '销售业绩统计与流程' },
  { prefix: '确认平台订单导入', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '自动对账销售订单', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '确认自营销售入账', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '确认经销商销售入账', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '重新计算经销商销售订单', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '重新计算销售异常', pageKey: 'sales.sales-exceptions', fallbackLabel: '销售异常中心' },
  { prefix: '创建历史销售来源调整请求', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '确认店铺类型', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '新增仓库销售规则', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '更新仓库销售规则', pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' },
  { prefix: '创建销售退款草稿', pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' },
  { prefix: '更新销售退款草稿', pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' },
  { prefix: '提交销售退款待核实', pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' },
  { prefix: '确认销售退款', pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' },
  { prefix: '审批历史月份销售退款调整', pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' },
  { prefix: '冲销销售退款', pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' },
  { prefix: '更正销售退款并冲销原记录', pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' },
  { prefix: '创建销售退款更正草稿', pageKey: 'sales.sales-refunds', fallbackLabel: '退款处理' },
  { prefix: '新增经销商价格版本', pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' },
  { prefix: '归档经销商价格版本', pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' },
  { prefix: '导入经销商价格', pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' },
  { prefix: '创建仓库', pageKey: 'inventory.inventory', fallbackLabel: '库存管理' },
  { prefix: '更新仓库', pageKey: 'inventory.inventory', fallbackLabel: '库存管理' },
  { prefix: '归档仓库', pageKey: 'inventory.inventory', fallbackLabel: '库存管理' },
  { prefix: '确认库存快照', pageKey: 'inventory.inventory', fallbackLabel: '库存管理' },
  { prefix: '新增店铺档案', pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' },
  { prefix: '编辑店铺档案', pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' },
  { prefix: '新增店铺别名', pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' },
  { prefix: '恢复店铺别名', pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' },
  { prefix: '删除店铺别名', pageKey: 'sales.sales-shops', fallbackLabel: '店铺管理' },
  { prefix: '创建店铺报价', pageKey: 'sales.sales-quotes', fallbackLabel: '店铺报价' },
  { prefix: '创建渠道报价', pageKey: 'sales.sales-quotes', fallbackLabel: '店铺报价' },
  { prefix: '新增费用台账', pageKey: 'workbench.profit-dashboard', fallbackLabel: '成本与利润' },
  { prefix: '新增业绩归因', pageKey: 'workbench.performance', fallbackLabel: '业绩与提成' },
  { prefix: '生成提成快照', pageKey: 'workbench.performance', fallbackLabel: '业绩与提成' },
  { prefix: '创建月结批次', pageKey: 'month-close.month-close', fallbackLabel: '月结' },
  { prefix: '锁定月结', pageKey: 'month-close.month-close', fallbackLabel: '月结' },
  { prefix: '创建用户', pageKey: 'system.users', fallbackLabel: '用户管理' },
  { prefix: '编辑用户', pageKey: 'system.users', fallbackLabel: '用户管理' },
  { prefix: '删除用户', pageKey: 'system.users', fallbackLabel: '用户管理' },
  { prefix: '修改密码', pageKey: 'system.users', fallbackLabel: '用户管理' },
  { prefix: '创建角色', pageKey: 'system.system-roles', fallbackLabel: '角色权限' },
  { prefix: '编辑角色', pageKey: 'system.system-roles', fallbackLabel: '角色权限' },
  { prefix: '删除角色', pageKey: 'system.system-roles', fallbackLabel: '角色权限' },
  { prefix: '拒绝删除角色', pageKey: 'system.system-roles', fallbackLabel: '角色权限' },
  { prefix: '授予平台连接权限', pageKey: 'system.system-roles', fallbackLabel: '角色权限' },
  { prefix: '创建平台连接草稿', pageKey: 'integration.integration-connectors', fallbackLabel: '平台连接中心' },
  { prefix: '保存平台接入草稿', pageKey: 'integration.integration-connectors', fallbackLabel: '平台连接中心' },
  { prefix: '保存平台授权凭证', pageKey: 'integration.integration-connectors', fallbackLabel: '平台连接中心' },
  { prefix: '更新平台人工授权步骤', pageKey: 'integration.integration-connectors', fallbackLabel: '平台连接中心' },
  { prefix: 'content.video.', pageKey: 'content.content-videos', fallbackLabel: '内容管理·视频数据' },
  { prefix: 'content.object-classification.', pageKey: 'content.content-videos', fallbackLabel: '内容管理·视频数据' },
  { prefix: 'content.shop-product-map.', pageKey: 'content.content-products', fallbackLabel: '内容管理·产品工作台' },
  { prefix: 'content.account-group.', pageKey: 'content.content-accounts', fallbackLabel: '内容管理·账号与达人' },
  { prefix: 'content.promotion-scene.', pageKey: 'content.content-videos', fallbackLabel: '内容管理·视频数据' },
  { prefix: 'content.label.', pageKey: 'content.content-videos', fallbackLabel: '内容管理·视频数据' },
  { prefix: 'content.saved-view.', pageKey: 'content.content-videos', fallbackLabel: '内容管理·视频数据' },
  { prefix: '预览销售导入', fallbackLabel: '销售入账(未开放页面)' },
  { prefix: '检查销售导入文件', fallbackLabel: '销售入账(未开放页面)' },
  { prefix: '保存销售导入记录', fallbackLabel: '销售入账(未开放页面)' },
  { prefix: '新增手工销售订单', fallbackLabel: '销售入账(未开放页面)' },
  { prefix: '新增退款校正', fallbackLabel: '销售入账(未开放页面)' },
  { prefix: '创建销售负责人规则', pageKey: 'sales.sales-owner-rules', fallbackLabel: '负责人规则' },
  { prefix: '更新销售负责人规则', pageKey: 'sales.sales-owner-rules', fallbackLabel: '负责人规则' }
];

export function resolveAuditActionPage(action: string): { pageKey?: string; fallbackLabel: string } {
  const mapping = auditActionPageMappings.find((item) => action.startsWith(item.prefix));
  return mapping ? { pageKey: mapping.pageKey, fallbackLabel: mapping.fallbackLabel } : { fallbackLabel: '其他' };
}

export function auditActionDisplayLabel(action: string) {
  if (action === '预览仓库出库导入') {
    return '检查仓库出库文件';
  }
  if (action === '预览销售导入') {
    return '检查销售导入文件';
  }
  return action;
}

export function metadataForPermission(permission: string): PermissionMetadata {
  return permissionMetadata[permission as keyof typeof permissionMetadata] ?? { label: permission, description: permission };
}

export function mappedPagesForPermission(permission: string) {
  return pagePermissionMap[permission as PageMappedPermission] ?? [];
}

export function effectivePermissionsForPages(permissions: string[], visiblePages?: string[] | null) {
  function normalizeVisiblePageKey(page: string) {
    if (page === 'integration.api-keys') {
      return 'integration.external-api';
    }
    if (page === 'inventory.sales-shops') {
      return 'sales.sales-shops';
    }
    if (page === 'inventory.outbound-import' || page === 'inventory.outbound-dashboard') {
      return 'sales.sales-volume';
    }
    if (page === 'sales.sales-dashboard') {
      return 'sales.sales-volume';
    }
    return page;
  }
  const visiblePageSet =
    visiblePages == null
      ? null
      : new Set(visiblePages.map(normalizeVisiblePageKey));
  const effective = new Set(
    permissions.filter((permission) => {
      if (visiblePageSet === null) {
        return true;
      }
      const mappedPages: readonly string[] = mappedPagesForPermission(permission);
      if (mappedPages.length === 0) {
        return true;
      }
      if (permission === 'outbound.view' && visiblePageSet.has('sales.sales-data-import')) {
        return true;
      }
      return mappedPages.some((page) => visiblePageSet.has(page));
    })
  );
  let changed = true;
  while (changed) {
    changed = false;
    for (const permission of Array.from(effective)) {
      for (const dependency of permissionDependencies[permission as keyof typeof permissionDependencies] ?? []) {
        if (permissions.includes(dependency) && !effective.has(dependency)) {
          effective.add(dependency);
          changed = true;
        }
      }
    }
  }
  changed = true;
  while (changed) {
    changed = false;
    for (const permission of Array.from(effective)) {
      const dependencies = permissionDependencies[permission as keyof typeof permissionDependencies] ?? [];
      if (dependencies.some((dependency) => !effective.has(dependency))) {
        effective.delete(permission);
        changed = true;
      }
    }
  }
  return permissions.filter((permission) => effective.has(permission));
}

export function withEffectivePermissions<T extends { permissions: string[]; visiblePages?: string[] | null }>(user: T): T {
  return {
    ...user,
    permissions: effectivePermissionsForPages(user.permissions, user.visiblePages)
  };
}
