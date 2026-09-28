import { apiGet, apiPost, apiPut } from '../client';
import type { ApiResponse } from '../types';

export type SupplyChainTableIds = {
  warehouses?: string | null;
  batches?: string | null;
  periods?: string | null;
  policies?: string | null;
  arrivals?: string | null;
};

export type SupplyChainSyncStatus = 'idle' | 'running' | 'success' | 'partial' | 'failed' | null;

/** The Feishu binding deliberately contains no application secret: supply-chain reuses its configured integration credential. */
export type SupplyChainIntegrationConfig = {
  configured: boolean;
  enabled: boolean;
  sourceUrl: string | null;
  tableIds: SupplyChainTableIds;
  revision: number;
  syncIntervalMinutes: number | null;
  lastSyncedAt: string | null;
  lastSyncStatus: SupplyChainSyncStatus;
  lastSyncMessage: string | null;
  writesEnabled?: boolean;
  credentialsConfigured?: boolean;
};

export type SaveSupplyChainIntegrationInput = {
  expectedRevision: number;
  enabled: boolean;
  sourceUrl: string | null;
  tableIds: SupplyChainTableIds;
  syncIntervalMinutes: number;
};

export type SupplyChainSyncResult = {
  syncedAt: string | null;
  versionId: string | null;
  unchanged: boolean;
  issueCount: number;
};

export type SupplyChainDashboard = {
  configured: boolean;
  asOfDate: string | null;
  lastSyncedAt: string | null;
  versionId: string | null;
  sourceUrl?: string | null;
  versionSourceUrl?: string | null;
  lastSyncStatus?: SupplyChainSyncStatus;
  lastSyncMessage?: string | null;
  dataStatus?: 'current' | 'stale' | 'source_changed' | SupplyChainSyncStatus;
  sourceChanged?: boolean;
  summary: { warehouseCount: number; goodCount: number; batchCount: number; confirmedPeriodCount: number; alertCount: number; readyForecastCount: number } | null;
  warehouses?: Array<{ id: string; name: string; frequency?: string; status?: string }>;
  products?: Array<{ id: string; code?: string; name: string; unit: string }>;
  policies?: Array<{ productId: string; leadDays?: number | null; transportDays?: number | null; safetyDays?: number | null; targetDays?: number | null; minProduction?: number | null; multiple?: number | null; thresholds?: number[] | null }>;
  arrivals?: Array<{ id: string; productId: string; warehouseId: string; quantity: number | null; arrivalDate: string | null; status: string }>;
  /** Server evaluation. Null means unknown; the client must never turn it into zero. */
  periods?: Array<Record<string, unknown> & { id: string; batchId: string; sourceRecordUrl?: string | null; startDate?: string | null; endDate?: string | null; opening?: number | null; inbound?: number | null; salesOutbound?: number | null; otherOutbound?: number | null; adjustment?: number | null; closing?: number | null; expectedClosing?: number | null; confirmed?: boolean; validForForecast?: boolean }>;
  batches?: Array<Record<string, unknown> & { id: string; warehouseId?: string | null; goodsName?: string | null; goodsCode?: string | null; batchNo?: string | null; unit?: string | null; unitValue?: number | null; inventoryValue?: number | null; currency?: string | null; latestClosing?: number | null; latestClosingDate?: string | null; latestClosingStatus?: 'current' | 'stale' | 'unavailable'; productionDate?: string | null; expiryDate?: string | null; shelfLifeProgress?: number | null; expired?: boolean | null; sourceRecordId?: string | null; sourceRecordUrl?: string | null }>;
  alerts?: Array<Record<string, unknown> & { batchId: string; warehouseId: string; goodsCode: string; level: 'one_third' | 'one_half' | 'two_thirds' | 'expired'; shelfLifeProgress: number | null; productionDate: string | null; expiryDate: string | null; sourceUrl?: string | null; recordUrl?: string | null }>;
  forecasts?: Array<Record<string, unknown> & { productId: string; productName: string | null; warehouseId: string; status: 'ready' | 'insufficient' | 'blocked' | 'emergency_stockout'; reliable: boolean; averageDailyDemand: number | null; availableQuantity: number | null; arrivalsBeforeReplenishment: number | null; reorderPoint: number | null; suggestedProduction: number | null; expectedCoverageDays?: number | null; projectedStockoutDate?: string | null; projectedStockoutStatus?: 'projected' | 'not_in_horizon' | 'unavailable'; replenishmentDate?: string | null; projectedQuantityAtReplenishment?: number | null; suggestedStartDate?: string | null; calculationBasis?: 'confirmed_sales_outbound_daily_average' | 'unavailable'; demandPeriodCount: number | null; demandDays: number | null; reasons: string[]; unit?: string | null }>;
  issues?: Array<{ code: string; message: string; severity: 'warning' | 'error'; entityType: string; entityId?: string }>;
  reliable?: boolean;
};

export function getSupplyChainDashboard(filters: { asOfDate?: string } = {}): Promise<ApiResponse<SupplyChainDashboard>> {
  const query = filters.asOfDate ? `?asOfDate=${encodeURIComponent(filters.asOfDate)}` : '';
  return apiGet(`/inventory/supply-chain${query}`, { cacheTtlMs: 60_000, cacheWarmDomain: 'inventory-dashboard' });
}

export function getSupplyChainIntegration(): Promise<ApiResponse<SupplyChainIntegrationConfig>> {
  return apiGet('/integration/feishu/supply-chain');
}

export function saveSupplyChainIntegration(input: SaveSupplyChainIntegrationInput): Promise<ApiResponse<SupplyChainIntegrationConfig>> {
  return apiPut('/integration/feishu/supply-chain', input);
}

export function syncSupplyChainIntegration(): Promise<ApiResponse<SupplyChainSyncResult>> {
  return apiPost('/inventory/supply-chain/sync', {});
}
