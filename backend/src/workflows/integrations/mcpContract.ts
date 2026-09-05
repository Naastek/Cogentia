/** Protocol metadata only; business paths, scopes and loaders remain in the API registry. */
export const EXTERNAL_MCP_PATH = '/api/external/v1/mcp';
export const MCP_DISCOVERY_TOOL = 'cogentia_get_capabilities';
export const MCP_TOOL_NAMES = [
  MCP_DISCOVERY_TOOL,
  'cogentia_get_sales_metrics', 'cogentia_get_inventory', 'cogentia_get_goods_sales',
  'cogentia_list_users', 'cogentia_list_products', 'cogentia_list_costs', 'cogentia_list_goods',
  'cogentia_get_content_facts', 'cogentia_get_content_entities',
  'cogentia_get_content_analytics', 'cogentia_get_content_sources'
] as const;
export const MCP_AUDIT_METHODS = ['initialize', 'notifications/initialized', 'ping', 'tools/list', 'tools/call'] as const;
