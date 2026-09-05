import { createHash } from 'node:crypto';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { MCP_CONTRACT_VERSION, MCP_DISCOVERY_TOOL } from '../workflows/integrations/mcpContract.js';

/** Fingerprint includes the actual scoped schemas/descriptions seen by this client. */
export function mcpContractMeta(tools: Tool[]) {
  return {
    version: MCP_CONTRACT_VERSION,
    catalogFingerprint: `sha256:${createHash('sha256').update(JSON.stringify(tools)).digest('hex')}`,
    discoveryTool: MCP_DISCOVERY_TOOL,
    listChangedNotifications: false,
    refreshPolicy: 'before_each_report' as const
  };
}

export function mcpCapabilities(tools: Tool[]) {
  const authorized = new Set(tools.map((tool) => tool.name));
  const available = (names: string[]) => names.filter((name) => authorized.has(name));
  return {
    ...mcpContractMeta(tools),
    tools: tools.map(({ name, title }) => ({ name, title })),
    transport: { type: 'streamable_http', stateless: true, method: 'POST' },
    refresh: {
      steps: ['tools/list', MCP_DISCOVERY_TOOL, 'compare meta.mcpContract.version and catalogFingerprint', 'review current parameters and metricBasis before business queries'],
      notifications: 'not_emitted',
      cachedClients: 'Refresh or reconnect when the client caches tool definitions. This server does not push tools/list_changed.',
      credentialChanges: 'The same endpoint and authentication continue to work. Additional scopes require an explicit grant.',
      semantics: 'Discovery does not automatically rewrite an existing report or repair changed business assumptions.'
    },
    reportingProfile: {
      name: 'outbound_and_inventory',
      amountBasis: 'confirmed_active_outbound_imported_amount',
      quantityBasis: 'confirmed_active_warehouse_outbound_quantity',
      outboundTools: available(['cogentia_get_outbound_filters', 'cogentia_get_outbound_summary', 'cogentia_get_outbound_lines']),
      inventoryTools: available(['cogentia_list_inventory_warehouses', 'cogentia_get_inventory', 'cogentia_get_inventory_snapshot_history', 'cogentia_list_inventory_factories', 'cogentia_get_factory_inventory']),
      notUsed: ['content', 'staff_performance', 'refund_reconciliation'],
      rules: [
        'Use outbound_summary for this profile, rather than the legacy goods_sales mixed formal sales report.',
        'Read sourceCoverage and amount completeness. Observed imports do not prove the source is complete.',
        'Null is unavailable, never zero. knownAmountCents is only the known portion when importedAmountCents is null.',
        'Package amounts are deduplicated; goods amounts require a defensible allocation.',
        'Snapshot dates are actual observations. Different dates are balances and must not be summed as inventory.',
        'Inventory valuation uses current configured cost and price versions, not a historical valuation.',
        'Factory quantities retain their units. Use summary.quantityByUnit; mixed or unknown units have no overall total. Valuation requires a known matching product unit.',
        'Page until hasMore=false. Carry the first meta.dataRevision across related reads; restart all reads on 409.'
      ]
    },
    compatibility: { existingRestRoutesUnchanged: true, existingScheduledClientsUnchanged: true, legacyToolsRemainAvailable: true }
  };
}
