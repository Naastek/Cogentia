import { createHash } from 'node:crypto';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { MCP_CONTRACT_VERSION, MCP_DISCOVERY_TOOL } from '../workflows/integrations/mcpContract.js';
import type { McpToolDefinition } from './toolCatalog.js';

/** Preserve the business contract while publishing only callable MCP tools. */
export function mcpDiscoveryData(
  contract: Record<string, unknown>, catalog: McpToolDefinition[], tools: Tool[]
) {
  const names = new Map(catalog.map((tool) => [tool.path, tool.name]));
  const operationNames = new Map(catalog.filter((tool) => tool.path.startsWith('/api/'))
    .map((tool) => [tool.path.split('/').at(-1)!, tool.name]));
  const operationPattern = new RegExp(`(?<![A-Za-z0-9_.])(${[...operationNames.keys()].sort((a, b) => b.length - a.length).join('|')})(?![A-Za-z0-9_.-])`, 'g');
  const available = new Set(tools.map((tool) => tool.name));
  const convert = (value: unknown, field = ''): unknown => {
    if (typeof value === 'string') {
      if (names.has(value)) return names.get(value);
      // Rewrite prose only. Selectors such as groupBy='goods', scope names and
      // sample arguments are machine values and must retain their exact meaning.
      return ['answerRules', 'purpose', 'missingScopeAction'].includes(field)
        ? value.replace(operationPattern, (name) => operationNames.get(name)!)
        : value;
    }
    if (Array.isArray(value)) return value.map((child) => convert(child, field));
    if (value && typeof value === 'object') return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key === 'path' ? 'name' : key === 'lookupPath' ? 'lookupTool' : key, convert(child, key)
      ])
    );
    return value;
  };
  const { endpoints, ...metadata } = contract;
  const operations = new Map((endpoints as Array<{ path: string }>)
    .filter((entry) => available.has(names.get(entry.path) ?? ''))
    .map((entry) => [names.get(entry.path), convert(entry) as Record<string, unknown>]));
  return {
    ...metadata,
    refreshPolicy: '每次报告或新会话先 tools/list，再调用 cogentia_get_capabilities；版本或目录指纹变化时重新发现。',
    tools: tools.map((tool) => ({
      ...operations.get(tool.name),
      name: tool.name,
      purpose: operations.get(tool.name)?.purpose ?? tool.description,
      requiredScope: catalog.find((entry) => entry.name === tool.name)?.scope ?? null
    })),
    answerRules: convert(contract.answerRules, 'answerRules'),
    mcp: mcpCapabilities(tools)
  };
}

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
    authentication: { type: 'api_key', preferredHeader: 'X-API-Key', scheme: 'raw', alternativeHeader: 'Authorization', alternativeScheme: 'Bearer', oauth: false },
    connectionVerification: {
      versionSource: 'data.contractVersion', argument: 'contractVersion',
      legacyHeader: 'X-Cogentia-Contract-Version', simultaneousValues: 'must_match',
      requiredSuccessfulTools: [MCP_DISCOVERY_TOOL, 'one_authorized_business_tool'],
      dynamicHeadersRequired: false
    },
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
    compatibility: { legacyHttpApi: 'retired', scheduledClientsRequireMcpMigration: true, existingCredentialsRemainValid: true, legacyToolsRemainAvailable: true }
  };
}
