export type TableViewFilterRule = ({ requiredPermission?: string } & (
  | { type: 'boolean' }
  | { type: 'date' }
  | { type: 'dateRange' }
  | { type: 'month' }
  | { type: 'enum'; values: readonly string[]; multiple?: boolean; allowEmpty?: boolean }
  | { type: 'id'; multiple?: boolean; allowValues?: readonly string[] }
  | { type: 'strings'; multiple: true; maxLength?: number }
  | { type: 'search'; maxLength?: number }
));

export interface TableViewColumnRule {
  requiredPermission?: string;
  requiredAnyPermissions?: readonly string[];
}

export interface TableViewRegistration {
  pageKey: string;
  requiredPermission: string;
  requiredAnyPermissions?: readonly string[];
  columns: Readonly<Record<string, TableViewColumnRule>>;
  columnPatterns?: ReadonlyArray<{ pattern: RegExp; requiredPermission?: string }>;
  filters: Readonly<Record<string, TableViewFilterRule>>;
  builtInViewIds?: readonly string[];
  builtInViewRules?: Readonly<Record<string, TableViewColumnRule>>;
}

export const standardTaskViewIds = ['task.daily', 'task.amount-review', 'task.source-trace'] as const;

const commonIdentifierColumns = {
  action: {},
  id: {},
  status: {},
  updatedAt: {},
  createdAt: {}
} as const;

/**
 * Security registry for account-backed named views. A table must be registered
 * here before its layouts or filters can be persisted. This keeps the named
 * view API from becoming a generic authenticated JSON store.
 */
export const tableViewRegistry = {
  'products.main': {
    pageKey: 'product.products',
    requiredPermission: 'product.view',
    builtInViewIds: standardTaskViewIds,
    builtInViewRules: {
      'task.amount-review': { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }
    },
    columns: {
      ...commonIdentifierColumns,
      productId: {}, productCode: {}, productName: {}, brandName: {}, category: {}, categoryName: {}, specification: {}, unit: {}, lifecycleStage: {}, owner: {}, ownerName: {}, productOwner: {}, productNote: {}, priceSystem: {},
      onlineCost: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }, onlineMsrp: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }, expectedDealPrice: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }, onlineMsrpProfitRate: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }, onlineDealProfitRate: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }, offlineCost: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }, supplyPrice: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }, offlineProfitRate: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }, standardCost: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }, standardPrice: { requiredAnyPermissions: ['product.field.view', 'cost.field.view', 'price.field.view'] }
    },
    filters: {
      brandName: { type: 'search', maxLength: 80 },
      lifecycleStage: { type: 'search', maxLength: 80 },
      keyword: { type: 'search', maxLength: 120 }
    }
  },
  'sales-units.main': {
    pageKey: 'goods.sales-units',
    requiredPermission: 'salesUnit.view',
    builtInViewIds: ['task.daily', 'task.source-trace'],
    columns: {
      ...commonIdentifierColumns,
      salesUnitId: {}, salesUnitCode: {}, salesUnitName: {}, name: {}, warehouseName: {}, warehouseCode: {}, composition: {}, componentsSummary: {}, products: {}, productName: {}, salesStatus: {}, salesDisplayStatus: {}, codeReviewStatus: {}, codeReviewLabel: {}, source: {}, sourceIdentifier: {}, owner: {}
    },
    filters: {
      codeReviewStatus: { type: 'enum', values: ['pending', 'confirmed'] },
      salesDisplayStatus: { type: 'search', maxLength: 40 },
      keyword: { type: 'search', maxLength: 120 }
    }
  },
  'sales-volume.lines': {
    pageKey: 'sales.sales-volume',
    requiredPermission: 'outbound.view',
    requiredAnyPermissions: ['inventory.view', 'inventory.manage', 'salesData.view', 'sales.view'],
    builtInViewIds: standardTaskViewIds,
    builtInViewRules: { 'task.amount-review': { requiredPermission: 'sales.view' } },
    columns: {
      ...commonIdentifierColumns,
      orderNo: {}, sourceDocumentNo: {}, sourceSubOrderNo: {}, expressNo: {}, outboundDate: {}, warehouseName: {}, shopName: {}, salesUnitCode: {}, salesUnitName: {}, sourceSkuCode: {}, sourceProductName: {}, attributedUserName: {}, quantity: {}, sourceFilename: {}, traceId: {}, amountStatus: { requiredPermission: 'sales.view' }, amountCents: { requiredPermission: 'sales.view' }, allocatedAmount: { requiredPermission: 'sales.view' }
    },
    filters: {
      dateFrom: { type: 'date' },
      dateTo: { type: 'date' },
      warehouseId: { type: 'id' },
      shopId: { type: 'id', allowValues: ['__unlinked__'] },
      salesUnitId: { type: 'id' },
      amountIssue: { type: 'enum', values: ['missing', 'conflict'], requiredPermission: 'sales.view' },
      q: { type: 'search', maxLength: 200 }
    }
  },
  'sales-ops.monthly-outbound-reconciliation': {
    pageKey: 'sales.sales-reconciliation',
    requiredPermission: 'reconciliation.view',
    builtInViewIds: standardTaskViewIds,
    builtInViewRules: {
      'task.amount-review': { requiredPermission: 'reconciliation.amount.field.view' },
      'task.source-trace': { requiredPermission: 'reconciliation.source.field.view' }
    },
    columns: {
      ...commonIdentifierColumns,
      warehouseName: {}, systemOrderNo: {}, sourceSubOrderNo: {}, sourceDocumentNo: {}, orderNo: {}, outboundDate: {}, shopName: {}, expressNo: {}, salesUnitCode: {}, salesUnitName: {}, quantity: {}, remarkUpdatedBy: {}, remarkUpdatedAt: {}, sourceFilename: {}, remarkLabel: {},
      importedAllocationCents: { requiredPermission: 'reconciliation.amount.field.view' }, amountStatus: { requiredPermission: 'reconciliation.amount.field.view' }, reconciledAmountCents: { requiredPermission: 'reconciliation.amount.field.view' }, reconciliationDifferenceCents: { requiredPermission: 'reconciliation.amount.field.view' }
    },
    columnPatterns: [{ pattern: /^sourceValue-[a-f0-9]+-[a-f0-9]{16}$/, requiredPermission: 'reconciliation.source.field.view' }],
    filters: {
      month: { type: 'month' },
      warehouseId: { type: 'id' },
      shopId: { type: 'id' },
      salesUnitId: { type: 'id' },
      remarkOptionId: { type: 'id', allowValues: ['__set__', '__none__'] },
      amountIssue: { type: 'enum', values: ['any', 'missing', 'conflict'], requiredPermission: 'reconciliation.amount.field.view' },
      search: { type: 'search', maxLength: 200 }
    }
  },
  'content.videos.multidimensional': {
    pageKey: 'content.content-videos',
    requiredPermission: 'content.view',
    builtInViewIds: standardTaskViewIds,
    builtInViewRules: { 'task.amount-review': { requiredPermission: 'content.metrics.field.view' } },
    columns: {
      ...commonIdentifierColumns,
      title: {}, accountName: {}, creatorName: {}, productName: {}, promotionScenes: {}, labels: {}, ownerName: {}, reviewStatus: {}, promotionStatus: {}, publishedAt: {}, views: {}, likes: {}, comments: {}, shares: {}, sourceKinds: {}, identityStatus: {},
      adSpendCents: { requiredPermission: 'content.metrics.field.view' }, paymentCents: { requiredPermission: 'content.metrics.field.view' }, paymentRoi: { requiredPermission: 'content.metrics.field.view' }
    },
    filters: {
      search: { type: 'search', maxLength: 120 },
      accountIds: { type: 'id', multiple: true },
      accountGroupIds: { type: 'id', multiple: true },
      creatorIds: { type: 'id', multiple: true },
      ownerIds: { type: 'strings', multiple: true, maxLength: 80 },
      productIds: { type: 'id', multiple: true },
      scenes: { type: 'id', multiple: true },
      labels: { type: 'id', multiple: true },
      ownerships: { type: 'enum', values: ['self_operated', 'selected_alliance', 'douyin_miniprogram'], multiple: true },
      reviewStatuses: { type: 'enum', values: ['pending', 'reviewed', 'approved'], multiple: true },
      promotionStatuses: { type: 'enum', values: ['pending_mapping', 'none', 'confirmed', 'promoting', 'promoted', 'paused', 'organic'], multiple: true },
      sources: { type: 'strings', multiple: true, maxLength: 80 },
      identityStatus: { type: 'enum', values: ['confirmed', 'pending', 'unmatched'], allowEmpty: true },
      dateRange: { type: 'dateRange' },
      groupBy: { type: 'enum', values: ['account', 'accountGroup', 'creator', 'owner', 'ownershipType', 'product', 'promotionScene', 'label', 'reviewStatus', 'promotionStatus', 'source', 'identityStatus', 'publishedDay', 'publishedMonth'] }
    }
  }
} as const satisfies Record<string, TableViewRegistration>;

export type RegisteredTableViewKey = keyof typeof tableViewRegistry;

export function getTableViewRegistration(tableKey: string): TableViewRegistration | undefined {
  const exact = tableViewRegistry[tableKey as RegisteredTableViewKey];
  if (exact) return exact;
  if (/^sales-volume\.dimensions\.(product|sku|shop-product|shop-sku)\.(total|day|week|biweek|month|quarter|year)$/.test(tableKey)) {
    return {
      pageKey: 'sales.sales-volume',
      requiredPermission: 'outbound.view',
      requiredAnyPermissions: ['inventory.view', 'inventory.manage', 'salesData.view', 'sales.view'],
      builtInViewIds: standardTaskViewIds,
      builtInViewRules: { 'task.amount-review': { requiredPermission: 'sales.view' } },
      columns: {
        ...commonIdentifierColumns,
        periodStart: {}, shop: {}, productCode: {}, productName: {}, salesUnitCode: {}, salesUnitName: {}, quantity: {},
        salesAmount: { requiredPermission: 'sales.view' }
      },
      filters: {
        dateFrom: { type: 'date' }, dateTo: { type: 'date' }, warehouseId: { type: 'id' }, shopId: { type: 'id', allowValues: ['__unlinked__'] }, salesUnitId: { type: 'id' }
      }
    };
  }
  return undefined;
}
