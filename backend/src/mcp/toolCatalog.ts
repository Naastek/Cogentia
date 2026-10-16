import { z } from 'zod/v4';
import {
  CONTENT_READ_SCOPE,
  COSTS_READ_SCOPE,
  EXTERNAL_API_DISCOVERY_PATH,
  GOODS_READ_SCOPE,
  GOODS_SALES_READ_SCOPE,
  INVENTORY_READ_SCOPE,
  PRODUCTS_READ_SCOPE,
  SALES_METRICS_READ_SCOPE,
  sanitizeIntegrationApiClientContractVersion,
  USERS_READ_SCOPE
} from '../workflows/integrations/apiKeys.js';
import { contentAnalysisMetricCatalog, contentAnalysisReportProfiles } from '../workflows/contentAnalysis.js';
import { MCP_OPERATION_PATHS } from '../workflows/integrations/mcpContract.js';

export type McpToolDefinition = {
  name: string;
  title: string;
  description: string;
  path: string;
  scope?: string;
  inputSchema: z.ZodObject;
};

const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('有效的 YYYY-MM-DD 日期').refine((value) => {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!matched) return false;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}, '必须是有效的 YYYY-MM-DD 日期');

const dataRevision = z.string().regex(
  /^v1\.[A-Za-z0-9_-]{32,64}$/,
  '必须原样使用上一响应的 meta.dataRevision'
);
const page = z.number().int().min(1).max(10_000);
const standardPage = z.number().int().min(1);
const pageSize = z.number().int().min(1).max(100);
const search = z.string().max(200);
const optionalRevision = dataRevision.optional();
const optionalPagination = { page: standardPage.optional(), pageSize: pageSize.optional(), dataRevision: optionalRevision };
const contentPagination = { page: page.optional(), pageSize: pageSize.optional(), dataRevision: optionalRevision };

const reportTypes = contentAnalysisReportProfiles.map((profile) => profile.reportType);
const metricKeys = contentAnalysisMetricCatalog.map((metric) => metric.key);
const reportType = z.enum(reportTypes as [string, ...string[]]);
const metricKey = z.enum(metricKeys as [string, ...string[]]);

function hasValidDateRange(input: { dateFrom?: string; dateTo?: string }) {
  return !input.dateFrom || !input.dateTo || input.dateFrom <= input.dateTo;
}

function hasAtMost366Days(input: { dateFrom?: string; dateTo?: string }) {
  if (!input.dateFrom || !input.dateTo) return true;
  return (Date.parse(`${input.dateTo}T00:00:00Z`) - Date.parse(`${input.dateFrom}T00:00:00Z`)) / 86_400_000 + 1 <= 366;
}

/**
 * MCP uses native JSON values. Shared business loaders retain their query
 * representation; path fields are internal identifiers for migrated operations,
 * not callable HTTP routes. Tool parameters supplement business validation.
 */
export function createMcpToolCatalog(): McpToolDefinition[] {
  const capabilitiesInput = z.object({ dataRevision: optionalRevision }).strict();
  const listInput = z.object({ q: search.optional(), ...optionalPagination }).strict();
  const salesMetricsInput = z.object({
    dateFrom: calendarDate,
    dateTo: calendarDate,
    granularity: z.enum(['day', 'month']),
    dataRevision: optionalRevision
  }).strict().refine(hasValidDateRange, { message: 'dateFrom 不能晚于 dateTo' })
    .refine(hasAtMost366Days, { message: '单次查询范围不能超过 366 天' });
  const inventoryInput = z.object({
    cutoffDate: calendarDate.optional(),
    warehouseId: z.string().optional(),
    goodsId: z.string().optional(),
    q: search.optional(),
    ...optionalPagination
  }).strict();
  const goodsSalesInput = z.object({
    dateFrom: calendarDate,
    dateTo: calendarDate,
    groupBy: z.enum(['goods', 'platform', 'shop', 'shopType', 'warehouse']).optional(),
    goodsId: z.string().optional(),
    ...optionalPagination,
    sortBy: z.enum(['grossSalesCents', 'grossQuantity', 'netSalesCents', 'netQuantity']).optional(),
    sortDirection: z.enum(['asc', 'desc']).optional()
  }).strict().refine(hasValidDateRange, { message: 'dateFrom 不能晚于 dateTo' })
    .refine(hasAtMost366Days, { message: '单次查询范围不能超过 366 天' });
  const contentFactsInput = z.object({
    reportType: reportType.optional(),
    contentId: z.string().optional(),
    entity: z.string().optional(),
    dateFrom: calendarDate.optional(),
    dateTo: calendarDate.optional(),
    ...contentPagination
  }).strict().refine(
    (input) => Boolean(input.reportType || input.contentId),
    { message: '必须提供 reportType 或 contentId' }
  ).refine(hasValidDateRange, { message: 'dateFrom 不能晚于 dateTo' });
  const contentEntitiesInput = z.object({
    q: search.optional(),
    contentId: z.string().max(200).optional(),
    ...contentPagination
  }).strict();
  const contentAnalyticsInput = z.object({
    reportType,
    metricKey,
    groupBy: z.enum(['date', 'entity']).optional(),
    dateFrom: calendarDate.optional(),
    dateTo: calendarDate.optional(),
    ...contentPagination
  }).strict().refine(
    (input) => contentAnalysisReportProfiles
      .find((profile) => profile.reportType === input.reportType)
      ?.metricKeys.includes(input.metricKey) === true,
    { message: 'metricKey 不属于指定 reportType' }
  ).refine(hasValidDateRange, { message: 'dateFrom 不能晚于 dateTo' });
  const contentSourcesInput = z.object({ dataRevision: optionalRevision }).strict();
  const identifier = z.string().trim().min(1).max(200);
  const outboundSelectors = {
    dateFrom: calendarDate, dateTo: calendarDate,
    warehouseId: identifier.optional(), shopId: identifier.optional(),
    goodsId: identifier.optional(), productId: identifier.optional(), platform: identifier.optional()
  };
  const outboundFiltersInput = z.object({
    dimension: z.enum(['warehouse', 'shop', 'goods', 'platform']).optional(),
    q: search.optional(), ...optionalPagination
  }).strict();
  const outboundSummaryInput = z.object({
    ...outboundSelectors,
    granularity: z.enum(['day', 'week', 'month']).optional(),
    groupBy: z.enum(['goods', 'shop', 'platform', 'warehouse']).optional(),
    sortBy: z.enum(['quantity', 'importedAmountCents']).optional(),
    sortDirection: z.enum(['asc', 'desc']).optional(), ...optionalPagination
  }).strict().refine(hasValidDateRange, { message: 'dateFrom 不能晚于 dateTo' })
    .refine(hasAtMost366Days, { message: '单次查询范围不能超过 366 天' });
  const outboundLinesInput = z.object({ ...outboundSelectors, amountStatus: z.enum(['conflict','missing','unallocated','package_shared','any']).optional(), ...optionalPagination }).strict()
    .refine(hasValidDateRange, { message: 'dateFrom 不能晚于 dateTo' })
    .refine(hasAtMost366Days, { message: '单次查询范围不能超过 366 天' });
  const inventoryHistoryInput = z.object({
    dateFrom: calendarDate, dateTo: calendarDate,
    warehouseId: identifier.optional(), goodsId: identifier.optional(),
    q: search.optional(), ...optionalPagination
  }).strict().refine(hasValidDateRange, { message: 'dateFrom 不能晚于 dateTo' })
    .refine(hasAtMost366Days, { message: '单次查询范围不能超过 366 天' });
  const factoryInventoryInput = z.object({
    cutoffDate: calendarDate.optional(), factoryId: identifier.optional(), productId: identifier.optional(),
    materialType: z.enum(['原料', '包材', '成品', '其他']).optional(),
    q: search.optional(), ...optionalPagination
  }).strict();

  const catalog: McpToolDefinition[] = [
    {
      name: 'cogentia_get_capabilities',
      title: '读取 Cogentia 外部数据能力',
      description: '读取当前外部数据契约及 data.mcp 工具版本、授权工具目录、出库日报和库存查询流程。每次日报先刷新 tools/list 并调用本工具；版本变化后重新核对参数与口径。dataRevision 用于同一数据版本的连续读取。',
      path: EXTERNAL_API_DISCOVERY_PATH,
      inputSchema: capabilitiesInput
    },
    {
      name: 'cogentia_get_sales_metrics',
      title: '读取销售汇总',
      description: '按日期和日/月粒度读取销售汇总。金额单位为分；单次最多 366 天。必须结合 coverage、金额完整性和未解析行说明口径，覆盖状态不改变汇总。',
      path: '/api/external/v1/sales-metrics',
      scope: SALES_METRICS_READ_SCOPE,
      inputSchema: salesMetricsInput
    },
    {
      name: 'cogentia_get_inventory',
      title: '读取库存与货值',
      description: '读取仓库库存及当前成本/销售价货值。cutoffDate 是精确快照日，省略时取每仓最新快照；可按仓库、货品和文本筛选。货值按当前版本估算，不是历史快照日估值。null 且 status=not_configured 表示“没有配置”，不可按 0 处理；列表需翻至 hasMore=false。',
      path: '/api/external/v1/inventory',
      scope: INVENTORY_READ_SCOPE,
      inputSchema: inventoryInput
    },
    {
      name: 'cogentia_get_goods_sales',
      title: '读取货品销售',
      description: '兼容既有正式销售/退款与当前动态销售的货品报表，metricBasis 说明口径。按出库金额做日报时使用 cogentia_get_outbound_summary。单次最多 366 天；金额为分，不可用为 null，分页读取至 hasMore=false。',
      path: '/api/external/v1/goods-sales',
      scope: GOODS_SALES_READ_SCOPE,
      inputSchema: goodsSalesInput
    },
    {
      name: 'cogentia_get_outbound_filters', title: '查找出库查询维度',
      description: '从已确认且当前有效的出库记录查找仓库、店铺、货品或平台标识。dimension 默认 warehouse，支持文本搜索和分页；先确认标识再查询销量，名称不是关联键。',
      path: MCP_OPERATION_PATHS.outboundFilters, scope: SALES_METRICS_READ_SCOPE, inputSchema: outboundFiltersInput
    },
    {
      name: 'cogentia_get_outbound_summary', title: '读取出库销量、金额与趋势',
      description: '出库日报首选：按日期范围、仓库、店铺、货品、平台查询出库数量和导入金额，返回日/周/月趋势及货品/店铺/平台/仓库排名。仅当前有效已确认出库，不扣退款，不读取人员业绩。金额单位分；包裹金额去重，缺失、冲突或无法分摊时完整金额为 null，knownAmountCents 仅为已知部分。sourceCoverage.reportReadiness 核验逐日应到覆盖；formalReportEligible 仅在覆盖、总额、分组和趋势金额完整时成立；groups 分页不改变全范围 summary，不能重复累加 summary 或跨粒度累加。',
      path: MCP_OPERATION_PATHS.outboundSummary, scope: SALES_METRICS_READ_SCOPE, inputSchema: outboundSummaryInput
    },
    {
      name: 'cogentia_get_outbound_lines', title: '读取出库明细与金额完整性',
      description: '按日期及出库维度分页读取安全明细，包含仓库、店铺、货品、数量、金额状态、安全原因和包裹关联摘要。amountStatus 可筛选冲突、缺失、未分配（含共享包裹）或全部待核对。金额缺失/冲突/包裹未分摊为 null；不可用零替代。无状态筛选时 completeness 仅覆盖当前页；有状态筛选时覆盖业务筛选范围，具体看 scope。关联摘要最多100行，packagePeersTruncated表明截断，计算仍保留完整上下文；用于解释汇总，包裹行金额不可盲目相加；不含订单号、运单号、收件信息、人员业绩或对账金额。',
      path: MCP_OPERATION_PATHS.outboundLines, scope: SALES_METRICS_READ_SCOPE, inputSchema: outboundLinesInput
    },
    {
      name: 'cogentia_list_inventory_warehouses', title: '列出库存仓库与快照覆盖',
      description: '查找仓库稳定 ID、名称、状态及实际最新快照日期，包含尚无库存快照的仓库。no_snapshot 表示未提供库存，不能解释为零库存。支持文本搜索与分页。',
      path: MCP_OPERATION_PATHS.inventoryWarehouses, scope: INVENTORY_READ_SCOPE, inputSchema: listInput
    },
    {
      name: 'cogentia_list_inventory_factories', title: '列出工厂与快照覆盖',
      description: '查找工厂稳定 ID、名称、状态及实际最新快照日期，包含无快照工厂。no_snapshot 不等于零库存。不返回联系人。支持文本搜索与分页。',
      path: MCP_OPERATION_PATHS.inventoryFactories, scope: INVENTORY_READ_SCOPE, inputSchema: listInput
    },
    {
      name: 'cogentia_get_inventory_snapshot_history', title: '读取仓库库存快照历史',
      description: '按最多 366 天的日期范围读取实际存在的仓库/货品库存余额，支持仓库、货品与文本筛选。每仓每日优先货品快照，旧产品快照仅补位；不同日期余额不能相加作为总库存。未采集的日期不补零；只返回数量，不重建历史货值。分页读取至 hasMore=false。',
      path: MCP_OPERATION_PATHS.inventoryHistory, scope: INVENTORY_READ_SCOPE, inputSchema: inventoryHistoryInput
    },
    {
      name: 'cogentia_get_factory_inventory', title: '读取工厂批次库存与当前货值',
      description: '读取工厂产品、物料类型、批次和库存数量及单位，可按工厂、产品、物料及文本筛选。cutoffDate 精确匹配快照日，省略时每工厂取最新快照。数量按 summary.quantityByUnit 分组，不同或未知单位不能相加。只有库存单位与产品单位明确一致时才估值；当前成本/售价货值不是历史估值，不可估值返回 null。不含在途库存。分页读取至 hasMore=false。',
      path: MCP_OPERATION_PATHS.factoryInventory, scope: INVENTORY_READ_SCOPE, inputSchema: factoryInventoryInput
    },
    {
      name: 'cogentia_list_users',
      title: '列出用户目录',
      description: '读取脱敏后的用户姓名、角色和状态。使用原生数字 page/pageSize 分页，并在 hasMore=false 前不得称为全量。',
      path: '/api/external/v1/users',
      scope: USERS_READ_SCOPE,
      inputSchema: listInput
    },
    {
      name: 'cogentia_list_products',
      title: '列出产品档案',
      description: '读取产品编码、名称、规格、分类、负责人和生命周期。使用原生数字 page/pageSize 分页，并在 hasMore=false 前不得称为全量。',
      path: '/api/external/v1/products',
      scope: PRODUCTS_READ_SCOPE,
      inputSchema: listInput
    },
    {
      name: 'cogentia_list_costs',
      title: '列出最新成本版本',
      description: '读取产品最新成本版本和成本快照，属于敏感经营数据。使用原生数字 page/pageSize 分页，并在 hasMore=false 前不得称为全量。',
      path: '/api/external/v1/costs',
      scope: COSTS_READ_SCOPE,
      inputSchema: listInput
    },
    {
      name: 'cogentia_list_goods',
      title: '列出货品档案',
      description: '读取货品编号、名称、状态和组成产品，不含价格、成本与利润。使用原生数字 page/pageSize 分页，并在 hasMore=false 前不得称为全量。',
      path: '/api/external/v1/goods',
      scope: GOODS_READ_SCOPE,
      inputSchema: listInput
    },
    {
      name: 'cogentia_get_content_facts',
      title: '读取内容事实',
      description: '读取已确认手工 Excel 内容报表的当前事实。必须指定动态目录中的 reportType 或 canonical contentId；未确认来源时空结果不代表零值，敏感指标缺少内容指标范围时为 null。',
      path: '/api/external/v1/content-facts',
      scope: CONTENT_READ_SCOPE,
      inputSchema: contentFactsInput
    },
    {
      name: 'cogentia_get_content_entities',
      title: '读取规范内容实体',
      description: '按显式内容 ID 读取规范内容主档和最新来源字段；标题不是归并键。未确认来源时空结果不代表零值，随后可用 contentId 查询关联事实。',
      path: '/api/external/v1/content-entities',
      scope: CONTENT_READ_SCOPE,
      inputSchema: contentEntitiesInput
    },
    {
      name: 'cogentia_get_content_analytics',
      title: '读取内容指标分析',
      description: '按动态目录中相互匹配的 reportType 和 metricKey 读取汇总或逐事实序列，不跨报表类型混算。比例与快照指标 totals 为 null；未确认来源时空序列不代表零值。',
      path: '/api/external/v1/content-analytics',
      scope: CONTENT_READ_SCOPE,
      inputSchema: contentAnalyticsInput
    },
    {
      name: 'cogentia_get_content_sources',
      title: '读取内容来源可用性',
      description: '读取已确认手工 Excel 内容导入的可用状态和事实覆盖。status=not_available 表示没有可读的已确认当前事实，不表示业务指标为零。',
      path: '/api/external/v1/content-sources',
      scope: CONTENT_READ_SCOPE,
      inputSchema: contentSourcesInput
    }
  ];
  return catalog.map((tool) => ({
    ...tool,
    inputSchema: tool.inputSchema.safeExtend({
      contractVersion: z.string().min(1).max(64)
        .refine((value) => sanitizeIntegrationApiClientContractVersion(value) === value)
        .describe('从 cogentia_get_capabilities 的 data.contractVersion 原样回传，确认已读取数据契约；首次发现可省略。此参数不是密钥，无需修改 HTTP 请求头。')
        .optional()
    })
  }));
}
