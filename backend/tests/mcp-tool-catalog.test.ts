import { describe, expect, it } from 'vitest';
import { contentAnalysisMetricCatalog, contentAnalysisReportProfiles } from '../src/workflows/contentAnalysis.js';
import { externalApiCapabilities } from '../src/workflows/integrations/apiKeys.js';
import { createMcpToolCatalog } from '../src/mcp/toolCatalog.js';

const revision = `v1.${'a'.repeat(32)}`;

function tool(name: string) {
  const found = createMcpToolCatalog().find((candidate) => candidate.name === name);
  if (!found) throw new Error(`missing tool ${name}`);
  return found;
}

describe('MCP tool catalog', () => {
  it('covers every published external read capability exactly once', () => {
    const catalog = createMcpToolCatalog();
    const capabilityPaths = externalApiCapabilities().endpoints.map((endpoint) => endpoint.path).sort();

    expect(catalog.map((definition) => definition.path).sort()).toEqual(capabilityPaths);
    expect(new Set(catalog.map((definition) => definition.name)).size).toBe(catalog.length);
    expect(catalog.map((definition) => definition.name).sort()).toEqual([
      'cogentia_get_capabilities', 'cogentia_get_content_analytics', 'cogentia_get_content_entities',
      'cogentia_get_content_facts', 'cogentia_get_content_sources', 'cogentia_get_goods_sales',
      'cogentia_get_inventory', 'cogentia_get_sales_metrics', 'cogentia_list_costs',
      'cogentia_list_goods', 'cogentia_list_products', 'cogentia_list_users'
    ]);
  });

  it('uses strict native MCP parameters and rejects invalid selectors', () => {
    expect(tool('cogentia_list_users').inputSchema.safeParse({ page: 2, pageSize: 100, dataRevision: revision }).success).toBe(true);
    expect(tool('cogentia_list_users').inputSchema.safeParse({ page: '2' }).success).toBe(false);
    expect(tool('cogentia_list_users').inputSchema.safeParse({ page: 1, pageSize: 101 }).success).toBe(false);
    expect(tool('cogentia_list_users').inputSchema.safeParse({ page: 1, untrusted: true }).success).toBe(false);
    expect(tool('cogentia_get_sales_metrics').inputSchema.safeParse({ dateFrom: '2026-08-01', dateTo: '2026-08-31', granularity: 'month', dataRevision: revision }).success).toBe(true);
    expect(tool('cogentia_get_sales_metrics').inputSchema.safeParse({ dateFrom: '2026-02-31', dateTo: '2026-08-31', granularity: 'month' }).success).toBe(false);
    expect(tool('cogentia_get_sales_metrics').inputSchema.safeParse({ dateFrom: '2025-08-01', dateTo: '2026-08-02', granularity: 'month' }).success).toBe(false);
    expect(tool('cogentia_get_goods_sales').inputSchema.safeParse({ dateFrom: '2026-08-01', dateTo: '2026-08-31', groupBy: 'shop', sortBy: 'netSalesCents', sortDirection: 'desc', page: 2, pageSize: 50 }).success).toBe(true);
    expect(tool('cogentia_get_goods_sales').inputSchema.safeParse({ dateFrom: '2026-08-01', dateTo: '2026-08-31', groupBy: 'channel' }).success).toBe(false);
  });

  it('derives content selectors from the current content catalog', () => {
    const profile = contentAnalysisReportProfiles.find((candidate) => candidate.metricKeys.length > 0);
    if (!profile) throw new Error('content report profile fixture is required');
    const metric = profile.metricKeys[0];
    const unrelatedMetric = contentAnalysisMetricCatalog.find((candidate) => !profile.metricKeys.includes(candidate.key));

    expect(tool('cogentia_get_content_facts').inputSchema.safeParse({ reportType: profile.reportType, page: 1, pageSize: 100, dataRevision: revision }).success).toBe(true);
    expect(tool('cogentia_get_content_facts').inputSchema.safeParse({ contentId: 'douyin-video-1', entity: '示例', dateFrom: '2026-08-01', dateTo: '2026-08-31' }).success).toBe(true);
    expect(tool('cogentia_get_content_facts').inputSchema.safeParse({}).success).toBe(false);
    expect(tool('cogentia_get_content_analytics').inputSchema.safeParse({ reportType: profile.reportType, metricKey: metric, groupBy: 'entity', page: 2, pageSize: 50 }).success).toBe(true);
    expect(tool('cogentia_get_content_analytics').inputSchema.safeParse({ reportType: profile.reportType, metricKey: 'not_a_metric' }).success).toBe(false);
    if (unrelatedMetric) expect(tool('cogentia_get_content_analytics').inputSchema.safeParse({ reportType: profile.reportType, metricKey: unrelatedMetric.key }).success).toBe(false);
    expect(tool('cogentia_get_content_entities').inputSchema.safeParse({ q: '视频', contentId: 'video-1', page: 10_000, pageSize: 100, dataRevision: revision }).success).toBe(true);
    expect(tool('cogentia_get_content_entities').inputSchema.safeParse({ page: 10_001 }).success).toBe(false);
  });

  it('states pagination, null, and data-basis semantics in tool descriptions', () => {
    expect(tool('cogentia_get_inventory').description).toContain('null');
    expect(tool('cogentia_get_goods_sales').description).toContain('metricBasis');
    expect(tool('cogentia_get_content_analytics').description).toContain('totals 为 null');
    expect(tool('cogentia_list_products').description).toContain('hasMore=false');
    expect(tool('cogentia_get_sales_metrics').description).toContain('coverage');
  });
});
