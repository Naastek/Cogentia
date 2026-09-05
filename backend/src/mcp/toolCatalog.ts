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
  USERS_READ_SCOPE
} from '../workflows/integrations/apiKeys.js';
import { contentAnalysisMetricCatalog, contentAnalysisReportProfiles } from '../workflows/contentAnalysis.js';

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
 * The MCP transport uses native JSON values, while the existing external API
 * receives query strings.  This catalog keeps the HTTP routes authoritative
 * for business validation and only describes safe, strict tool parameters.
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

  return [
    {
      name: 'cogentia_get_capabilities',
      title: '读取 Cogentia 外部数据能力',
      description: '读取当前外部数据契约、动态内容目录与访问范围。版本变化后需重新读取；dataRevision 用于同一版本的连续读取。',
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
      description: '读取仓库库存及成本/销售价货值，可按截止日、仓库、货品和文本筛选。货值为 null 且 status=not_configured 表示“没有配置”，不可按 0 处理；列表需翻至 hasMore=false。',
      path: '/api/external/v1/inventory',
      scope: INVENTORY_READ_SCOPE,
      inputSchema: inventoryInput
    },
    {
      name: 'cogentia_get_goods_sales',
      title: '读取货品销售',
      description: '按货品、平台、店铺、店铺类型或仓库汇总销量和销售金额；单次最多 366 天。金额为分，未配置金额为 null；按分页连续读取至 hasMore=false，返回的 metricBasis 说明正式或当前动态口径。',
      path: '/api/external/v1/goods-sales',
      scope: GOODS_SALES_READ_SCOPE,
      inputSchema: goodsSalesInput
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
}
