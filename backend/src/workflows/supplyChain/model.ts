export type SupplyChainFrequency = 'day' | 'week';
export type SupplyChainIssueSeverity = 'error' | 'warning';

export type SupplyChainIssue = {
  code: string;
  message: string;
  severity: SupplyChainIssueSeverity;
  entityType: 'warehouse' | 'good' | 'batch' | 'period' | 'policy' | 'arrival' | 'source';
  entityId?: string;
};

export type Warehouse = {
  id: string;
  name: string;
  frequency: SupplyChainFrequency;
  status: string;
};

export type SupplyChainProduct = {
  id: string;
  code?: string;
  name: string;
  unit: string;
};

export type SupplyChainGoodComponent = {
  productId: string;
  quantity: number;
};

export type SupplyChainGood = {
  id: string;
  code: string;
  name: string;
  components: SupplyChainGoodComponent[];
  unit: string;
};

export type SupplyChainBatch = {
  id: string;
  warehouseId: string;
  goodsCode: string;
  batchNo: string;
  productionDate: string;
  expiryDate: string;
  unitValue: number | null;
  currency?: string | null;
  status: string;
  /** Feishu batch-table record_id. The synchronizer owns its persistence. */
  sourceRecordId?: string | null;
};

export type SupplyChainPeriod = {
  id: string;
  batchId: string;
  startDate: string;
  endDate: string;
  opening: number | null;
  inbound: number | null;
  salesOutbound: number | null;
  otherOutbound: number | null;
  adjustment: number | null;
  closing: number | null;
  confirmed: boolean;
  adjustmentReason?: string | null;
};

export type ProductionPolicy = {
  productId: string;
  leadDays?: number | null;
  transportDays?: number | null;
  safetyDays?: number | null;
  targetDays?: number | null;
  minProduction?: number | null;
  multiple?: number | null;
  thresholds?: Array<number> | null;
};

export type SupplyChainArrival = {
  id: string;
  productId: string;
  warehouseId: string;
  quantity: number;
  arrivalDate: string;
  status: string;
};

export type SupplyChainInput = {
  warehouses: Warehouse[];
  goods: SupplyChainGood[];
  /** Product master data comes from Cogentia; Feishu must not overwrite it. */
  products?: SupplyChainProduct[];
  batches: SupplyChainBatch[];
  periods: SupplyChainPeriod[];
  policies: ProductionPolicy[];
  arrivals: SupplyChainArrival[];
};

export type EvaluatedPeriod = SupplyChainPeriod & {
  expectedClosing: number | null;
  validForForecast: boolean;
};

export type EvaluatedBatch = SupplyChainBatch & {
  goodsName: string | null;
  unit: string | null;
  latestClosing: number | null;
  latestClosingDate: string | null;
  latestClosingStatus: 'current' | 'stale' | 'unavailable';
  shelfLifeProgress: number | null;
  expired: boolean | null;
  inventoryValue: number | null;
};

export type SupplyChainAlert = {
  batchId: string;
  warehouseId: string;
  goodsCode: string;
  level: 'one_third' | 'one_half' | 'two_thirds' | 'expired';
  shelfLifeProgress: number;
  productionDate: string;
  expiryDate: string;
};

export type ProductionForecast = {
  productId: string;
  productName: string | null;
  warehouseId: string;
  status: 'ready' | 'insufficient' | 'blocked' | 'emergency_stockout';
  reliable: boolean;
  averageDailyDemand: number | null;
  availableQuantity: number | null;
  arrivalsBeforeReplenishment: number | null;
  reorderPoint: number | null;
  suggestedProduction: number | null;
  expectedCoverageDays: number | null;
  projectedStockoutDate: string | null;
  projectedStockoutStatus: 'projected' | 'not_in_horizon' | 'unavailable';
  replenishmentDate: string | null;
  projectedQuantityAtReplenishment: number | null;
  suggestedStartDate: string | null;
  calculationBasis: 'confirmed_sales_outbound_daily_average' | 'unavailable';
  demandPeriodCount: number;
  demandDays: number;
  reasons: string[];
};

export type SupplyChainEvaluation = {
  periods: EvaluatedPeriod[];
  batches: EvaluatedBatch[];
  alerts: SupplyChainAlert[];
  forecasts: ProductionForecast[];
  summary: {
    warehouseCount: number;
    goodCount: number;
    batchCount: number;
    confirmedPeriodCount: number;
    alertCount: number;
    readyForecastCount: number;
    inventoryValueByCurrency: Array<{ currency: string; total: number }>;
    unknownInventoryValueCount: number;
  };
  issues: SupplyChainIssue[];
  reliable: boolean;
};
