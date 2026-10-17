import type { ProductDetailRecord, ProductRecord, ProductRelationRecord, RoleRecord, VersionRecord } from '../data/seed.js';
import type { OutboundAmountGranularity } from '../data/salesAmountPolicy.js';
export type DeleteMode = 'archived' | 'hard_deleted';
export type DeletionMetadata = {
    canHardDelete?: boolean;
    deleteMode?: DeleteMode;
    hasReferences?: boolean;
};
export type ProductListRecord = ProductRecord & DeletionMetadata;
export type ProductListProjection = {
    product: ProductListRecord;
    latestCostVersion?: VersionRecord;
    latestPriceVersion?: VersionRecord;
};
export interface ProductReadinessRecord {
    productId: string;
    costVersionCount: number;
    priceVersionCount: number;
    updatedAt: string;
}
export interface AuthenticatedUser {
    id: string;
    managerUserId?: string | null;
    loginAccount: string;
    email?: string;
    name: string;
    roleId: string;
    roleLabel: string;
    roleStatus: string;
    status: string;
    permissions: string[];
    visiblePages?: string[] | null;
    tokenVersion: number;
    passwordSet?: boolean;
    passwordResetRequired?: boolean;
}
export type TablePreferenceValue = {
    columnOrder: string[];
    columnWidths?: Record<string, number>;
    hiddenColumnKeys?: string[];
    frozenColumns?: Array<{ key: string; side: 'left' | 'right' }>;
    pinnedColumns?: string[];
    sorts: Array<{
        field: string;
        direction: 'asc' | 'desc';
    }>;
};
export type ResolvedTablePreference = {
    tableKey: string;
    source: 'personal' | 'system' | 'code';
    value: TablePreferenceValue | null;
};
export interface TablePreferenceRepository {
    resolve: (userId: string, tableKey: string) => Promise<ResolvedTablePreference>;
    savePersonal: (userId: string, tableKey: string, value: unknown) => Promise<TablePreferenceValue>;
    saveSystem: (tableKey: string, value: unknown, userIdToReset?: string) => Promise<TablePreferenceValue>;
    deletePersonal: (userId: string, tableKey: string) => Promise<boolean>;
}
export interface UserWithPassword extends AuthenticatedUser {
    passwordHash: string | null;
}
export interface ProductRepository {
    listProducts: () => Promise<ProductListRecord[]>;
    listProductListProjections: () => Promise<ProductListProjection[]>;
    listProductReadiness: () => Promise<ProductReadinessRecord[]>;
    findProduct: (productId: string) => Promise<ProductDetailRecord | undefined>;
    listSalesUnits: (productId?: string) => Promise<Array<Record<string, unknown>>>;
    listProductRelations: (productId: string) => Promise<ProductRelationRecord[]>;
    replaceProductRelations: (productId: string, relatedProductIds: string[], operator: string) => Promise<{
        status: 'ok';
        relations: ProductRelationRecord[];
    } | {
        status: 'not_found' | 'invalid_self_relation' | 'invalid_related_product';
    }>;
    listCostVersions: (productId: string) => Promise<VersionRecord[]>;
    listPriceVersions: (productId: string) => Promise<VersionRecord[]>;
    createProduct: (input: Record<string, unknown>, operator: string) => Promise<ProductRecord>;
    updateProduct: (productId: string, input: Record<string, unknown>, operator: string) => Promise<ProductRecord | undefined>;
    deleteProduct: (productId: string, operator: string) => Promise<(ProductRecord & DeletionMetadata) | undefined>;
    addCostVersion: (productId: string, input: Record<string, unknown>, operator: string) => Promise<VersionRecord | undefined>;
    addPriceVersion: (productId: string, input: Record<string, unknown>, operator: string) => Promise<VersionRecord | undefined>;
    createSalesUnit: (input: Record<string, unknown>, operator: string) => Promise<Record<string, unknown>>;
    updateSalesUnit: (salesUnitId: string, input: Record<string, unknown>, operator: string, allowCodeMatch?: boolean) => Promise<Record<string, unknown> | undefined>;
    deleteSalesUnit: (salesUnitId: string, operator: string, allowCodeMatch?: boolean) => Promise<Record<string, unknown> | undefined>;
    updateSalesUnitStatus: (salesUnitId: string, status: string, operator: string) => Promise<Record<string, unknown> | undefined>;
}
export type ProductCatalogKind = 'brands' | 'categories' | 'specifications' | 'lifecycleStages';
export interface ProductCatalogOption {
    id: string;
    kind: ProductCatalogKind;
    name: string;
    code: string;
    owner?: string;
    status: string;
}
export interface ProductCatalogRepository {
    listOptions: () => Promise<{
        brands: ProductCatalogOption[];
        categories: ProductCatalogOption[];
        specifications: ProductCatalogOption[];
        lifecycleStages: ProductCatalogOption[];
        owners: Array<{
            id: string;
            name: string;
            role: string;
            label: string;
            status: string;
        }>;
        salesUnitOwners: Array<{
            id: string;
            name: string;
            role: string;
            label: string;
            status: string;
        }>;
    }>;
    createOption: (kind: ProductCatalogKind, input: Record<string, unknown>, operator: string) => Promise<ProductCatalogOption>;
    updateOption: (kind: ProductCatalogKind, optionId: string, input: Record<string, unknown>, operator: string) => Promise<ProductCatalogOption | undefined>;
    deleteOption: (kind: ProductCatalogKind, optionId: string, operator: string) => Promise<ProductCatalogOption | undefined>;
    backfillProductCatalogOptionIds: (operator: string) => Promise<{
        updated: number;
        skipped: number;
        warnings: string[];
    }>;
}
export interface ChannelQuoteRepository {
    listQuotes: () => Promise<Array<Record<string, unknown>>>;
    listQuoteHistory: () => Promise<Array<Record<string, unknown>>>;
    listInfluencerCommissions: () => Promise<Array<Record<string, unknown>>>;
    createQuote: (input: Record<string, unknown>, operator: string) => Promise<Record<string, unknown>>;
}
export interface PlatformShopRecord extends Record<string, unknown> {
    id: string;
    shopCode: string;
    channel: string;
    category: string;
    platform: string;
    shop: string;
    owner: string;
    skuMappings: number;
    frontStoreUrl: string;
    importTemplate: string;
    salesReportScope: string;
    settlementEntity: string;
    status: string;
    shopType?: PlatformShopType;
    shopTypeConfirmedAt?: string;
    shopTypeConfirmedBy?: string;
}
export type PlatformShopType = 'self_operated' | 'dealer' | 'unclassified';
export type PlatformShopDeletionCheck = PlatformShopRecord & DeletionMetadata;
export interface PlatformShopAliasRecord extends Record<string, unknown> {
    id: string;
    shopId: string;
    shopCode: string;
    platform: string;
    shop: string;
    rawShopName: string;
    normalizedRawShopName: string;
    status: string;
}
export interface WarehouseShopMappingRecord extends Record<string, unknown> {
    id: string;
    warehouseId: string;
    warehouseName: string;
    shopId: string;
    shopCode: string;
    platform: string;
    shop: string;
    matchingCode: string;
    normalizedMatchingCode: string;
    status: string;
}
export interface WarehouseShopFieldValueRecord extends Record<string, unknown> {
    sourceShopValue: string;
    sourceVariants: string[];
    normalizedSourceShopValue: string;
    occurrenceCount: number;
    firstSeenAt: string | null;
    lastSeenAt: string | null;
    mappingId: string | null;
    shopId: string | null;
    shopCode: string | null;
    platform: string | null;
    shop: string | null;
}
export type CreateWarehouseShopMappingResult = {
    status: 'created';
    mapping: WarehouseShopMappingRecord;
} | {
    status: 'matching_code_required' | 'warehouse_not_found' | 'warehouse_archived' | 'shop_not_found' | 'shop_archived';
} | {
    status: 'duplicate' | 'archived_conflict';
    conflict: WarehouseShopMappingRecord;
};
export type CreatePlatformShopAliasResult = {
    status: 'created';
    alias: PlatformShopAliasRecord;
} | {
    status: 'raw_shop_name_required' | 'shop_not_found' | 'shop_archived';
} | {
    status: 'duplicate';
    conflict: PlatformShopAliasRecord;
} | {
    status: 'archived_conflict';
    conflict: PlatformShopAliasRecord;
};
export type CreatePlatformShopResult = {
    status: 'created';
    shop: PlatformShopRecord;
} | {
    status: 'existing';
    shop: PlatformShopRecord;
} | {
    status: 'duplicate';
    conflicts: PlatformShopRecord[];
};
export type PlatformShopReferenceCounts = {
    priceCalendars: number;
    warehouseOutboundLines: number;
    activeWarehouseOutboundLines: number;
    previewedWarehouseOutboundImportBatches: number;
    salesOrders: number;
    channelQuotes: number;
    quoteHistory: number;
    ownerAssignmentRules: number;
};
export type DeletePlatformShopResult = {
    status: 'deleted';
    shop: PlatformShopRecord & DeletionMetadata;
    deletedAliases: number;
    referenceCounts: PlatformShopReferenceCounts;
} | {
    status: 'archived';
    shop: PlatformShopRecord & DeletionMetadata;
    deletedAliases: number;
    referenceCounts: PlatformShopReferenceCounts;
} | {
    status: 'not_found';
} | {
    status: 'requires_archive';
    shop: PlatformShopRecord;
    referenceCounts: PlatformShopReferenceCounts;
} | {
    status: 'referenced';
    shop: PlatformShopRecord;
    referenceCounts: PlatformShopReferenceCounts;
};
export interface PlatformShopRepository {
    listShops: () => Promise<PlatformShopRecord[]>;
    getShopDeletionCheck: (shopId: string) => Promise<PlatformShopDeletionCheck | undefined>;
    listShopAliases: () => Promise<PlatformShopAliasRecord[]>;
    listWarehouseShopMappings: (warehouseId?: string) => Promise<WarehouseShopMappingRecord[]>;
    listWarehouseShopFieldValues: (warehouseId: string) => Promise<WarehouseShopFieldValueRecord[] | undefined>;
    createShop: (input: Record<string, unknown>, operator: string) => Promise<CreatePlatformShopResult>;
    createShopAlias: (input: {
        shopId?: unknown;
        rawShopName?: unknown;
    }, operator: string) => Promise<CreatePlatformShopAliasResult>;
    deleteShopAlias: (id: string, operator: string) => Promise<PlatformShopAliasRecord | undefined>;
    createWarehouseShopMapping: (input: {
        warehouseId?: unknown;
        shopId?: unknown;
        matchingCode?: unknown;
    }, operator: string) => Promise<CreateWarehouseShopMappingResult>;
    saveWarehouseShopFieldMappings: (warehouseId: string, assignments: Array<{
        sourceShopValue?: unknown;
        shopId?: unknown;
        expectedShopId?: unknown;
    }>, operator: string) => Promise<{
        status: 'saved';
        rows: WarehouseShopFieldValueRecord[];
    } | {
        status: 'warehouse_not_found' | 'warehouse_archived' | 'invalid_assignments' | 'source_value_not_found' | 'shop_not_found' | 'shop_archived';
        sourceShopValue?: string;
        shopId?: string;
    }>;
    deleteWarehouseShopMapping: (id: string, operator: string) => Promise<WarehouseShopMappingRecord | undefined>;
    deleteShop: (shopId: string, operator: string, options?: {
        hard?: boolean;
    }) => Promise<DeletePlatformShopResult>;
    updateShop: (shopId: string, input: Record<string, unknown>, operator: string) => Promise<PlatformShopRecord | undefined>;
    updateShopSettlementType: (shopId: string, shopType: PlatformShopType, operator: string) => Promise<PlatformShopRecord | undefined>;
}
export type WarehouseSalesAmountGranularity = OutboundAmountGranularity;
export type WarehouseSalesRuleStatus = 'active' | 'archived';
export interface WarehouseSalesRuleRecord extends Record<string, unknown> {
    id: string;
    warehouseId: string;
    warehouseName: string;
    templateType: string;
    amountField: string;
    amountGranularity: WarehouseSalesAmountGranularity;
    effectiveFrom: string;
    version: number;
    status: WarehouseSalesRuleStatus;
    createdAt: string;
    createdBy: string;
}
export interface WarehouseSalesRuleRepository {
    listRules: () => Promise<WarehouseSalesRuleRecord[]>;
    resolveRule: (warehouseId: string, templateType: 'runjia_chuzhou' | 'jingfa_chenzhou', businessDate: string) => Promise<WarehouseSalesRuleRecord | undefined>;
    createRule: (input: Record<string, unknown>, operator: string) => Promise<WarehouseSalesRuleRecord>;
    updateRule: (ruleId: string, input: Record<string, unknown>, operator: string) => Promise<WarehouseSalesRuleRecord | undefined>;
}
export interface ProfitRepository {
    getResource: (settlementMonth?: string) => Promise<Record<string, unknown>>;
    getSummary: () => Promise<Record<string, unknown>>;
    listChannelContribution: () => Promise<Array<Record<string, unknown>>>;
    listInfluencers: () => Promise<Array<Record<string, unknown>>>;
    listSalesUnits: () => Promise<Array<Record<string, unknown>>>;
    listExpenseLedger: () => Promise<Array<Record<string, unknown>>>;
    addExpenseLedger: (input: Record<string, unknown>, operator: string) => Promise<Record<string, unknown>>;
}
export interface AuditLogRecord {
    id: string;
    at: string;
    operator: string;
    action: string;
    target: string;
    sessionJti: string | null;
    payload: Record<string, unknown>;
}
export interface AuditPageSummary {
    pageKey?: string;
    fallbackLabel: string;
    count: number;
}
export interface LoginRecord {
    id: string;
    at: string;
    operator: string;
    action: string;
    account: string;
    sessionType: 'normal' | 'switch-user' | 'exit-switch' | 'failed';
    sessionTypeLabel: '正常登录' | '切换账户' | '退出切换(恢复会话)' | '登录失败';
    ip?: string;
    userAgent?: string;
    sessionJti: string | null;
    isFailed: boolean;
    isImpersonated: boolean;
    pageSummaries: AuditPageSummary[];
}
export interface AuditListOptions {
    limit: number;
    offset: number;
    from?: string;
    to?: string;
    operator?: string;
    actionPrefix?: string;
}
export interface AuditRepository {
    record: (operator: string, action: string, target: string, payload: Record<string, unknown>) => Promise<void>;
    listAuditLogs: (options?: AuditListOptions) => Promise<{
        rows: AuditLogRecord[];
        total: number;
    }>;
    listLoginRecords: (options?: {
        limit: number;
        offset: number;
        user?: string;
    }) => Promise<{
        rows: LoginRecord[];
        total: number;
    }>;
    listSessionActions: (sessionJti: string) => Promise<AuditLogRecord[]>;
}
export interface InventoryRepository {
    listWarehouses: (filters?: {
        includeArchived?: boolean;
    }) => Promise<Array<Record<string, unknown>>>;
    createWarehouse: (input: Record<string, unknown>, operator: string) => Promise<Record<string, unknown>>;
    updateWarehouse: (warehouseId: string, input: Record<string, unknown>, operator: string) => Promise<Record<string, unknown> | undefined>;
    getWarehouseImportSettings: (warehouseId: string) => Promise<Record<string, unknown> | undefined>;
    archiveWarehouse: (warehouseId: string, operator: string) => Promise<Record<string, unknown> | undefined>;
    listWarehouseProducts: (warehouseId: string) => Promise<Array<Record<string, unknown>> | undefined>;
    listSnapshots: (filters?: {
        cutoffDate?: string;
        warehouseId?: string;
    }) => Promise<Array<Record<string, unknown>>>;
    previewSnapshots: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
    confirmSnapshots: (input: Record<string, unknown>, operator: string) => Promise<Array<Record<string, unknown>>>;
    listGoodsSnapshots: (filters?: {
        cutoffDate?: string;
        warehouseId?: string;
    }) => Promise<Array<Record<string, unknown>>>;
    previewGoodsSnapshots: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
    confirmGoodsSnapshots: (input: Record<string, unknown>, operator: string) => Promise<Array<Record<string, unknown>>>;
    listFactories: (filters?: { includeArchived?: boolean }) => Promise<Array<Record<string, unknown>>>;
    createFactory: (input: Record<string, unknown>, operator: string) => Promise<Record<string, unknown>>;
    updateFactory: (factoryId: string, input: Record<string, unknown>, operator: string) => Promise<Record<string, unknown> | undefined>;
    archiveFactory: (factoryId: string, operator: string) => Promise<Record<string, unknown> | undefined>;
    listFactorySnapshots: (filters?: { cutoffDate?: string; factoryId?: string }) => Promise<Array<Record<string, unknown>>>;
    previewFactorySnapshots: (input: Record<string, unknown>) => Promise<Record<string, unknown> & { rows: Array<Record<string, unknown>> }>;
    confirmFactorySnapshots: (input: Record<string, unknown>, operator: string) => Promise<Array<Record<string, unknown>>>;
}
export type SalesUnitWarehouseCodeAction = 'create' | 'update' | 'unchanged' | 'error';
export interface SalesUnitWarehouseCodeMapping {
    productName: string;
    shippingCode: string;
    warehouseName: string;
    warehouseId: string;
    salesUnitId?: string;
    formalSalesUnit?: boolean;
    unmatchedSalesUnit?: boolean;
    createSalesUnit?: boolean;
}
export interface SalesUnitWarehouseCodePreviewRow {
    rowId: string;
    rowNo: number;
    action: SalesUnitWarehouseCodeAction;
    productName: string;
    shippingCode: string;
    warehouseName: string;
    salesUnitId?: string;
    warehouseId?: string;
    errors: string[];
    warnings?: string[];
    unmatchedSalesUnit?: boolean;
    existing?: SalesUnitWarehouseCodeMapping;
    next?: SalesUnitWarehouseCodeMapping;
    previewSignature?: string;
}
export interface SalesUnitWarehouseCodePreview {
    rows: SalesUnitWarehouseCodePreviewRow[];
    counts: {
        total: number;
        create: number;
        update: number;
        unchanged: number;
        error: number;
    };
}
export interface SalesUnitWarehouseCodeRepository {
    listMappings: () => Promise<Array<{
        shippingCode: string;
        warehouseId: string;
        warehouseName: string;
        salesUnitId: string;
        goodsCode: string;
        salesUnitName: string;
        salesUnitKind: 'formal' | 'optional' | 'unmatched' | 'archived';
        codeReviewStatus: 'pending' | 'confirmed' | '';
        mappingStatus: string;
        activeRecordCount: number;
        historicalRecordCount: number;
        historicalDifferentCount: number;
        latestImportedAt: string;
        latestBatchId: string;
    }>>;
    previewImport: (input: Record<string, unknown>) => Promise<SalesUnitWarehouseCodePreview>;
    confirmImport: (input: Record<string, unknown>, operator: string) => Promise<{
        created: number;
        updated: number;
        skipped: number;
    }>;
}
export interface ManagementAuthorization {
    actorId: string;
}
export interface UserRepository {
    getUserById: (userId: string) => Promise<AuthenticatedUser | undefined>;
    getUserByLoginAccount: (loginAccount: string) => Promise<UserWithPassword | undefined>;
    getUserByEmail: (email: string) => Promise<UserWithPassword | undefined>;
    listUsers: () => Promise<AuthenticatedUser[]>;
    createUser: (input: Record<string, unknown>, operator: string, authorization?: ManagementAuthorization) => Promise<Record<string, unknown>>;
    updateUser: (userId: string, input: Record<string, unknown>, operator: string, authorization?: ManagementAuthorization) => Promise<Record<string, unknown> | undefined>;
    changePassword: (userId: string, currentPassword: string, newPassword: string, operator: string) => Promise<{
        status: 'ok';
        user: AuthenticatedUser;
    } | {
        status: 'not_found' | 'invalid_current_password';
    }>;
    deleteUser: (userId: string, operator: string, authorization?: ManagementAuthorization) => Promise<Record<string, unknown> | undefined>;
    listRoles: () => Promise<Array<RoleRecord & {
        role?: string;
        sensitiveProfit?: boolean;
        status?: string;
        visiblePages?: string[] | null;
    }>>;
    createRole: (input: Record<string, unknown>, operator: string, authorization?: ManagementAuthorization) => Promise<Record<string, unknown>>;
    updateRole: (roleId: string, input: Record<string, unknown>, operator: string, authorization?: ManagementAuthorization) => Promise<Record<string, unknown> | undefined>;
    deleteRole: (roleId: string, operator: string, authorization?: ManagementAuthorization) => Promise<Record<string, unknown> | undefined>;
    listPermissions: () => Promise<string[]>;
}
export interface RepositoryBundle {
    tablePreferences: TablePreferenceRepository;
    products: ProductRepository;
    productCatalog: ProductCatalogRepository;
    inventory: InventoryRepository;
    salesUnitWarehouseCodes: SalesUnitWarehouseCodeRepository;
    platformShops: PlatformShopRepository;
    warehouseSalesRules: WarehouseSalesRuleRepository;
    channelQuotes: ChannelQuoteRepository;
    profit: ProfitRepository;
    users: UserRepository;
    audit: AuditRepository;
}
