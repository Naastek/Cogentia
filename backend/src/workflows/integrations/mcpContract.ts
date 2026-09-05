/** Protocol metadata only; business paths, scopes and loaders remain in the API registry. */
export const EXTERNAL_MCP_PATH = '/api/external/v1/mcp';
export const MCP_DISCOVERY_TOOL = 'cogentia_get_capabilities';
/** Versioned independently: additive MCP coverage does not change existing REST jobs. */
export const MCP_CONTRACT_VERSION = '2026-09-05.1';
/** Internal operation keys, not published HTTP routes. */
export const MCP_OPERATION_PATHS = {
  outboundFilters: 'mcp:outbound-filters',
  outboundSummary: 'mcp:outbound-summary',
  outboundLines: 'mcp:outbound-lines',
  inventoryWarehouses: 'mcp:inventory-warehouses',
  inventoryFactories: 'mcp:inventory-factories',
  inventoryHistory: 'mcp:inventory-snapshot-history',
  factoryInventory: 'mcp:factory-inventory'
} as const;
export const MCP_TOOL_NAMES = [
  MCP_DISCOVERY_TOOL,
  'cogentia_get_sales_metrics', 'cogentia_get_inventory', 'cogentia_get_goods_sales',
  'cogentia_list_users', 'cogentia_list_products', 'cogentia_list_costs', 'cogentia_list_goods',
  'cogentia_get_content_facts', 'cogentia_get_content_entities',
  'cogentia_get_content_analytics', 'cogentia_get_content_sources',
  'cogentia_get_outbound_filters', 'cogentia_get_outbound_summary', 'cogentia_get_outbound_lines',
  'cogentia_list_inventory_warehouses', 'cogentia_list_inventory_factories',
  'cogentia_get_inventory_snapshot_history', 'cogentia_get_factory_inventory'
] as const;
export const MCP_AUDIT_METHODS = ['initialize', 'notifications/initialized', 'ping', 'tools/list', 'tools/call'] as const;
