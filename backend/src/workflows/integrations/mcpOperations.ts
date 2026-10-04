import { INVENTORY_READ_SCOPE, SALES_METRICS_READ_SCOPE } from './apiKeys.js';
import type { ExternalReadOperation } from './externalReadOperation.js';
import { MCP_OPERATION_PATHS } from './mcpContract.js';
import {
  getMcpOutboundFilters, getMcpOutboundSummary, getMcpOutboundLines, isMcpOutboundValidationError
} from './mcpOutbound.js';
import {
  getMcpInventoryWarehouses, getMcpInventoryFactories, getMcpInventorySnapshotHistory,
  getMcpFactoryInventory, isMcpInventoryValidationError
} from './mcpInventory.js';

/** Additive MCP operations use the existing authentication and consistent-read boundary. */
export function createMcpReadOperations(): ExternalReadOperation[] {
  const outbound = [
    [MCP_OPERATION_PATHS.outboundFilters, getMcpOutboundFilters],
    [MCP_OPERATION_PATHS.outboundSummary, getMcpOutboundSummary],
    [MCP_OPERATION_PATHS.outboundLines, getMcpOutboundLines]
  ] as const;
  const inventory = [
    [MCP_OPERATION_PATHS.inventoryWarehouses, getMcpInventoryWarehouses],
    [MCP_OPERATION_PATHS.inventoryFactories, getMcpInventoryFactories],
    [MCP_OPERATION_PATHS.inventoryHistory, getMcpInventorySnapshotHistory],
    [MCP_OPERATION_PATHS.factoryInventory, getMcpFactoryInventory]
  ] as const;
  return [
    ...outbound.map(([path, loader]) => ({
      path, loader, scope: SALES_METRICS_READ_SCOPE,
      scopeMessage: '该密钥没有读取出库销量与金额的授权范围。',
      isValidationError: isMcpOutboundValidationError, requireSettledOutbound: true,
      allowWarehouseIsolation: path !== MCP_OPERATION_PATHS.outboundFilters
    })),
    ...inventory.map(([path, loader]) => ({
      path, loader, scope: INVENTORY_READ_SCOPE,
      scopeMessage: '该密钥没有读取库存与货值的授权范围。',
      isValidationError: isMcpInventoryValidationError
    }))
  ];
}
