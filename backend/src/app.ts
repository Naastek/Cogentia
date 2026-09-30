import { registerSalesApprovalRoutes } from './http/salesApprovalRoutes.js';
import type { SalesApprovalApiFactory } from './workflows/salesApproval/service.js';
import { registerAssessmentRoutes } from './http/assessmentRoutes.js';
import { registerSupplyChainRoutes } from './http/supplyChainRoutes.js';
import cors, { type CorsOptions } from 'cors';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import express from 'express';
import { accessCapabilities, applyAccessProfile, deriveAccessProfile, type AccessProfile } from './auth/accessProfile.js';
import { canonicalPermissions } from './auth/permissionCatalog.js';
import { defaultRoleTemplates } from './auth/defaultRoleTemplates.js';
import { verifyPassword } from './auth/password.js';
import { effectivePermissionsForPages, mappedPagesForPermission, metadataForPermission, missingPermissionDependencies, permissionDependencies, resolveAuditActionPage, withEffectivePermissions } from './auth/pagePermissionMap.js';
import { signAuthToken, verifyAuthToken } from './auth/token.js';
import { updateAuditContext } from './audit/requestAuditContext.js';
import { OUTBOUND_AMOUNT_GRANULARITY } from './data/salesAmountPolicy.js';
import { loadConfig, type AiAnalysisConfig, type BackendConfig } from './config.js';
import { registerLocalPreviewHealth } from './localPreview.js';
import { openStagingDatabase, type StagingDatabase } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { isUniqueViolation, SettlementMonthLockedError } from './db/postgresErrors.js';
import { createPostgresRepositories } from './db/repositories/postgresRepositories.js';
import { seedStagingDatabase } from './db/seed.js';
import type { AuthenticatedUser, PlatformShopType, ProductCatalogKind, ProductListProjection, RepositoryBundle } from './db/types.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { requestContext } from './middleware/requestContext.js';
import { requireAnyPermission, requirePermission, requirePermissionOrRoleIds, requireRoleIds } from './middleware/rbac.js';
import { backendLogger, safeErrorMetadata } from './observability/logger.js';
import { loggableRequestId, requestIdContext } from './observability/requestId.js';
import { requestLogging } from './observability/requestLogging.js';
import { sendData, sendError } from './types.js';
import { createMcpHttpHandler } from './mcp/http.js';
import { createMcpReadOperations } from './workflows/integrations/mcpOperations.js';
import { createTableViewService, TableViewError, type TableViewActor } from './workflows/tableViews.js';
import { getWorkbenchTasks, WorkbenchTaskQueryError } from './workflows/workbenchTasks.js';
import type { ExternalReadOperation } from './workflows/integrations/externalReadOperation.js';
import { EXTERNAL_MCP_PATH } from './workflows/integrations/mcpContract.js';
import { confirmSalesImport, createCorrection, createMonthCloseBatch, createPerformanceAttribution, getMonthCloseBatch, lockMonthClose, previewCommission, previewSalesImport, snapshotCommission, WorkflowError } from './workflows/trialWorkflows.js';
import { createManualSalesOrders, createOwnerAssignmentRule, listOwnerAssignmentRules, listSalesDashboardSummary, listSalesOrders, listSalesRefunds, SalesOperationError, updateOwnerAssignmentRule } from './workflows/salesOperations.js';
import { assignSalesAttributions, getSalesMonthClosePreflight, listSalesAttributions, listSalesAttributionUsers, previewSalesAttributions, SalesAttributionError } from './workflows/salesAttribution.js';
import {
    confirmSalesMonthlyStatsPreview,
    deleteSalesMonthlyStatsPerson,
    getSalesMonthlyStatsOverview,
    getPendingSalesMonthlyStatsPreview,
    getSalesMonthlyStatsPersonSourceFile,
    listSalesMonthlyStatsSalespeople,
    listPendingSalesMonthlyStatsPreviews,
    previewSalesMonthlyStatsImport,
    replaceSalesMonthlyStatsFees
} from './workflows/salesMonthlyStats.js';
import { captureOutboundReconciliationSnapshot, confirmOutboundImport, finalizeOutboundImportConfirmation, getOutboundDashboardSummary, getOutboundImportBatch, getOutboundReconciliationSummary, getSalesDataWorkspaceAmounts, listOutboundImportTaskHistory, listPendingOutboundImports, listOutboundDashboardFilters, listOutboundDashboardLines, listOutboundDashboardProduct, listOutboundDashboardRegions, listOutboundDashboardShopProduct, listOutboundDashboardShopSku, listOutboundDashboardSku, listOutboundDashboardWarehouse, listOutboundRegionCorrections, OUTBOUND_ASYNC_CONFIRM_ROW_THRESHOLD, OUTBOUND_ASYNC_PREVIEW_ROW_THRESHOLD, previewOutboundImport, queueOutboundImportConfirmation, queueOutboundImportPreview, queueOutboundImportRecheck, readOnlyOutboundImportBatch, recheckOutboundImport, resolveOutboundDuplicateIssue, resumeOutboundImportConfirmations, resumeOutboundImportPreviews, sanitizeOutboundImportBatch, saveOutboundRegionCorrection, scheduleOutboundImportConfirmation, scheduleOutboundImportPreview } from './workflows/outboundImport.js';
import { createOutboundRemarkOption, listOutboundRemarkOptions, saveOutboundLineRemark, updateOutboundRemarkOption } from './workflows/outboundReconciliation.js';
import { buildOutboundReconciliationWorkbook, outboundReconciliationFilename } from './workflows/outboundReconciliationXlsx.js';
import { listSalesRegionOptions } from './workflows/salesRegions.js';
import { completeProductCreationRequest, createProductCreationRequest, deleteProductCreationRequest, listGoodsCorrectionTasks, listProductCreationRequests, rejectProductCreationRequest, saveGoodsCorrectionTask } from './workflows/masterDataCorrections.js';
import { OUTBOUND_WORKBOOK_UPLOAD_LIMITS, inspectOutboundWorkbookBuffer, parseOutboundWorkbookBuffer, reconcileOutboundFieldMapping, type OutboundWorkbookSelection } from './workflows/outboundXlsx.js';
import { archiveOutboundSourceFile, appendOutboundSourceFileAttempt, completeOutboundSourceFileAttempt, getOutboundSourceFileContent, getOutboundSourceFileIdForBatch, listOutboundSourceFiles, OutboundSourceFileError, OUTBOUND_SOURCE_FILE_MAX_BYTES, rearchiveOutboundSourceFileForWarehouse, type OutboundSourceFileMetadata } from './workflows/outboundSourceFiles.js';
import { buildOutboundMonthlyDataWorkbook, listOutboundMonthlyData } from './workflows/outboundMonthlyData.js';
import { bindWarehouseImportTemplate, createImportTemplate, getImportTemplate, getWarehouseImportTemplateBinding, ImportTemplateError, inspectImportTemplateFile, listImportTemplates, outboundSettingsFromTemplate, parseInventoryImportData, updateWarehouseImportTemplate, validateImportColumns, validateImportFieldMapping, validateWarehouseImportTemplateUsage } from './workflows/importTemplates.js';
import { archiveDealerPriceVersion, checkDealerPriceImport, confirmDealerPriceImport, createDealerPriceVersion, DealerPriceError, listDealerPrices, parseDealerPriceWorkbookBuffer, type CreateDealerPriceInput, type DealerPriceRecord } from './workflows/salesData/dealerPrices.js';
import { checkPlatformOrderImport, confirmPlatformOrderImport, getPlatformOrder, listPlatformOrderBatches, parsePlatformOrderWorkbookBuffer, PlatformOrderImportError } from './workflows/salesData/platformOrders.js';
import { listSalesReconciliationHistory, listSalesReconciliationOrders, reaggregateAffectedOrders, reconcileSalesOrder, SalesReconciliationError, sanitizeSalesReconciliationOrder } from './workflows/salesData/reconciliation.js';
import { getSalesException, listSalesExceptionFilterOptions, listSalesExceptions, recalculateSalesException, SalesExceptionError } from './workflows/salesData/exceptions.js';
import { getNetSalesDataQuality, getNetSalesSummary, listNetSalesDimensions, listNetSalesFilterOptions, listNetSalesTrend } from './workflows/salesData/dashboard.js';
import { confirmRefundRecord, correctRefundRecord, approveRefundAdjustment, createRefundDraft, getRefundWorkbenchOrder, listRefundWorkbenchOrders, reverseRefundRecord, SalesRefundError, submitRefundDraft, updateRefundDraft } from './workflows/salesData/refunds.js';
import { getRefundWorkbenchSummary } from './workflows/salesData/refundSummary.js';
import {
    createIntegrationConnector,
    getConnectorAuthorization,
    IntegrationConnectorError,
    listIntegrationConnectors,
    listIntegrationPlatforms,
    saveConnectorCredentials,
    saveConnectorSetupDraft,
    updateConnectorAuthorizationStep
} from './workflows/integrations/platformConnectors.js';
import {
    createIntegrationApiKey,
    accessOwnIntegrationApiKeySecret,
    deleteIntegrationApiKey,
    COSTS_READ_SCOPE,
    CONTENT_METRICS_READ_SCOPE,
    CONTENT_READ_SCOPE,
    GOODS_READ_SCOPE,
    IntegrationApiKeyError,
    integrationApiKeyScopeDefinitions,
    isIntegrationApiKeyPurpose,
    listIntegrationApiAccessLogPage,
    listIntegrationApiKeys,
    revokeIntegrationApiKey,
    updateIntegrationApiKeyScopes,
    GOODS_SALES_READ_SCOPE,
    INVENTORY_READ_SCOPE,
    PRODUCTS_READ_SCOPE,
    SALES_METRICS_READ_SCOPE,
    USERS_READ_SCOPE,
    externalApiCapabilities,
    type IntegrationApiKeyPurpose
} from './workflows/integrations/apiKeys.js';
import { ExternalSalesMetricsError, getExternalSalesMetrics } from './workflows/integrations/externalSalesMetrics.js';
import { ExternalInventoryError, getExternalInventory } from './workflows/integrations/externalInventory.js';
import { ExternalGoodsSalesError, getExternalGoodsSales } from './workflows/integrations/externalGoodsSales.js';
import { ExternalContentError, getExternalContentAnalytics, getExternalContentEntities, getExternalContentFacts, getExternalContentSources } from './workflows/integrations/externalContent.js';
import { paginateExternalRows, parseExternalSearch } from './workflows/integrations/externalReadContract.js';
import { AiAnalysisError, runBusinessAnalysis } from './workflows/ai/businessAnalysis.js';
import { ContentManagementError, createContentAccountGroup, createContentLabel, createContentPromotionScene, createContentSavedView, getContentDashboard, getContentVideo, getGroupAnalysis, listContentAccountGroups, listContentAccounts, listContentLabels, listContentOptions, listContentPromotionScenes, listContentSavedViews, listContentVideos, updateContentAccountGroup, updateContentVideo } from './workflows/contentManagement.js';
import { checkContentImportFile, confirmContentImport, ContentImportError, getContentImportSummary, listContentImportBatches, recordContentImportTransportFailure } from './workflows/contentImports.js';
import { ContentAnalysisError, getContentAnalysisCatalog, getContentAnalysisSummary, listContentAnalysisFacts, listContentCanonicalEntities } from './workflows/contentAnalysis.js';
import { ContentObjectClassificationError, updateContentObjectClassification } from './workflows/contentObjectClassification.js';
import { ContentProductWorkbenchError, getContentProductWorkbench, updateContentShopProductMap } from './workflows/contentProductWorkbench.js';
import { getWarehouseShopMappingJob, queueWarehouseShopMappingJob, resumeWarehouseShopMappingJobs, scheduleWarehouseShopMappingJob } from './workflows/warehouseShopMappingJobs.js';
interface CreateAppOptions {
    salesApprovalApiFactory?: SalesApprovalApiFactory;
    repositories?: RepositoryBundle;
    database?: StagingDatabase;
    databaseUrl?: string;
    futureWriteApisEnabled?: boolean;
    integrationWritesEnabled?: boolean;
    integrationCredentialsKey?: Uint8Array;
    commissionPreviewTtlMs?: number;
    commissionPreviewCacheMaxEntries?: number;
    commissionPreviewCacheMaxEntriesPerSession?: number;
    aiAnalysisConfig?: AiAnalysisConfig;
    aiFetch?: typeof fetch;
}
type CommissionPreview = Awaited<ReturnType<typeof previewCommission>>;
type CommissionPreviewCacheEntry = {
    preview: CommissionPreview;
    userId: string;
    sessionJti: string;
    expiresAt: number;
};
const defaultCommissionPreviewTtlMs = 15 * 60 * 1000;
const defaultCommissionPreviewCacheMaxEntries = 500;
const defaultCommissionPreviewCacheMaxEntriesPerSession = 5;
const outboundDashboardExportMaxRows = 50_000;
const externalApiRateLimitPerMinute = 120;
const externalApiSourceRateLimitPerMinute = 180;
const aiAnalysisRateLimitPerMinute = 12;

function externalSearchText(value: unknown) {
    return parseExternalSearch(value);
}

function matchesExternalSearch(row: unknown, query: Record<string, unknown>) {
    const search = externalSearchText(query.q);
    if (!search) return true;
    return JSON.stringify(row).toLocaleLowerCase('zh-CN').includes(search);
}

function paginateExternalPayload<T extends Record<string, unknown> & { rows: unknown[] }>(
    payload: T,
    query: Record<string, unknown>
) {
    const { rows, pagination } = paginateExternalRows(payload.rows.filter((row) => matchesExternalSearch(row, query)), query);
    return { ...payload, rows, pagination };
}
function asyncHandler(handler: RequestHandler): RequestHandler {
    return (request: Request, response: Response, next: NextFunction) => {
        Promise.resolve(handler(request, response, next)).catch(next);
    };
}
function installAsyncRouteErrorHandling(app: express.Express) {
    type RoutePath = string | RegExp | Array<string | RegExp>;
    type RouteRegistrar = (path: RoutePath, ...handlers: RequestHandler[]) => express.Express;
    type RouteMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';
    const routes = app as unknown as Record<RouteMethod, RouteRegistrar>;
    for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
        const register = routes[method].bind(app);
        routes[method] = (path, ...handlers) => register(path, ...handlers.map(asyncHandler));
    }
}
function corsOrigin(config: BackendConfig): CorsOptions['origin'] {
    const configuredOrigins = config.corsOrigin
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
    const localViteOrigin = /^http:\/\/(127\.0\.0\.1|localhost):517\d$/;
    return (origin, callback) => {
        if (!origin) {
            callback(null, true);
            return;
        }
        if (configuredOrigins.includes(origin) || (config.environment === 'development' && localViteOrigin.test(origin))) {
            callback(null, true);
            return;
        }
        callback(null, false);
    };
}
function externalApiSecret(request: Request) {
    const explicit = request.header('x-api-key')?.trim();
    if (explicit) return explicit;
    const authorization = request.header('authorization')?.trim() ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    return match?.[1]?.trim() ?? '';
}
function integrationPurposesForUser(user: AuthenticatedUser): IntegrationApiKeyPurpose[] {
    if (user.visiblePages == null) {
        return ['internal_ai', 'external_api'];
    }
    const visiblePages = new Set(user.visiblePages.map((page) => page === 'integration.api-keys' ? 'integration.external-api' : page));
    const purposes: IntegrationApiKeyPurpose[] = [];
    if (visiblePages.has('integration.ai-data-analysis')) purposes.push('internal_ai');
    if (visiblePages.has('integration.external-api')) purposes.push('external_api');
    return purposes;
}
function requestedIntegrationPurpose(value: unknown) {
    const candidate = typeof value === 'string' ? value.trim() : '';
    return candidate && isIntegrationApiKeyPurpose(candidate) ? candidate : undefined;
}
function grantableIntegrationApiKeyScopes(user: AuthenticatedUser) {
    if (user.roleId === 'system_admin') return integrationApiKeyScopeDefinitions.map((scope) => scope.id);
    const permissions = new Set(user.permissions);
    return integrationApiKeyScopeDefinitions
        .filter((scope) => scope.grantPermissions.some((permission) => permissions.has(permission)))
        .map((scope) => scope.id);
}
async function createDefaultRepositories(databaseUrl: string) {
    const database = openStagingDatabase(databaseUrl);
    try {
        await runMigrations(database);
        await seedStagingDatabase(database);
        return {
            database,
            repositories: createPostgresRepositories(database)
        };
    } catch (error) {
        await database.close().catch(() => undefined);
        throw error;
    }
}
function switchOperator(response: Response): AuthenticatedUser | undefined {
    return (response.locals.actorUser as AuthenticatedUser | undefined) ?? response.locals.user;
}
function isImpersonatedUser(response: Response, user: AuthenticatedUser | undefined = response.locals.user) {
    const actor = response.locals.actorUser as AuthenticatedUser | undefined;
    return Boolean(actor && user && actor.id !== user.id);
}
function canSwitchAccount(response: Response, user: AuthenticatedUser | undefined = response.locals.user, actor: AuthenticatedUser | undefined = response.locals.actorUser as AuthenticatedUser | undefined) {
    if (actor && user && actor.id !== user.id) {
        return false;
    }
    const operator = actor ?? switchOperator(response) ?? user;
    return Boolean(operator &&
        operator.status === '启用' &&
        operator.roleStatus === '启用' &&
        !operator.passwordResetRequired &&
        effectivePermissionsForPages(operator.permissions, operator.visiblePages).includes('user.manage'));
}
type ImpersonationSummary = {
    active: true;
    readOnly: true;
    actorId: string;
    actorName: string;
};
function impersonationSummary(actor: AuthenticatedUser | undefined, target: AuthenticatedUser | undefined): ImpersonationSummary | undefined {
    if (!actor || !target || actor.id === target.id) {
        return undefined;
    }
    return {
        active: true,
        readOnly: true,
        actorId: actor.id,
        actorName: actor.name
    };
}
function currentImpersonationSummary(response: Response, user: AuthenticatedUser | undefined = response.locals.user) {
    const actor = response.locals.actorUser as AuthenticatedUser | undefined;
    return actor && user && actor.id !== user.id ? impersonationSummary(actor, user) : undefined;
}
function sanitizeUser(user: AuthenticatedUser, options: {
    canSwitchAccount?: boolean;
    impersonation?: ImpersonationSummary;
} = {}) {
    const effectiveUser = withEffectivePermissions(user);
    return {
        id: effectiveUser.id,
        loginAccount: effectiveUser.loginAccount,
        email: effectiveUser.email,
        name: effectiveUser.name,
        roleId: effectiveUser.roleId,
        roleLabel: effectiveUser.roleLabel,
        roleStatus: effectiveUser.roleStatus,
        status: effectiveUser.status,
        permissions: effectiveUser.permissions,
        visiblePages: effectiveUser.visiblePages ?? null,
        passwordSet: effectiveUser.passwordSet,
        passwordResetRequired: effectiveUser.passwordResetRequired,
        canSwitchAccount: Boolean(options.canSwitchAccount),
        ...(options.impersonation ? { impersonation: options.impersonation } : {})
    };
}
function sendCurrentUser(_request: Request, response: Response) {
    if (!response.locals.user) {
        sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
        return;
    }
    sendData(response, sanitizeUser(response.locals.user, { canSwitchAccount: canSwitchAccount(response), impersonation: currentImpersonationSummary(response) }));
}
function signSessionToken(user: AuthenticatedUser, config: BackendConfig, actor?: AuthenticatedUser) {
    const actorClaims = actor && actor.id !== user.id
        ? {
            actorSub: actor.id,
            actorRoleId: actor.roleId,
            actorTokenVersion: actor.tokenVersion,
            impersonation: true as const
        }
        : {};
    return signAuthToken({
        sub: user.id,
        roleId: user.roleId,
        tokenVersion: user.tokenVersion,
        ...actorClaims
    }, config.authSecret, config.authTokenTtlSeconds);
}
function operatorName(response: Response) {
    const user = response.locals.user as AuthenticatedUser | undefined;
    const actor = response.locals.actorUser as AuthenticatedUser | undefined;
    if (actor && user && actor.id !== user.id) {
        return `${actor.name}（代 ${user.name}）`;
    }
    return user?.name ?? '系统';
}

const productCenterRoleIds = new Set(['product_manager', 'supply_chain', 'system_admin']);
const requireProductCenterRole: RequestHandler = (_request, response, next) => {
    const user = response.locals.user as AuthenticatedUser | undefined;
    if (!user) {
        next();
        return;
    }
    if (!productCenterRoleIds.has(user.roleId)) {
        sendError(response, 403, 'PRODUCT_CENTER_ROLE_REQUIRED', '产品中心仅对产品经理、供应链和系统管理员开放。');
        return;
    }
    next();
};
function hasForbiddenUserPasswordWrite(input: unknown) {
    if (!input || typeof input !== 'object') {
        return false;
    }
    const payload = input as Record<string, unknown>;
    return (Object.prototype.hasOwnProperty.call(payload, 'password') ||
        Object.prototype.hasOwnProperty.call(payload, 'passwordHash') ||
        Object.prototype.hasOwnProperty.call(payload, 'passwordSet') ||
        Object.prototype.hasOwnProperty.call(payload, 'passwordResetRequired'));
}
function hasApiPermission(response: Response, permission: string) {
    return Boolean(response.locals.user?.permissions.includes(permission));
}
function canViewProductCost(response: Response) {
    return hasApiPermission(response, 'product.field.view') || hasApiPermission(response, 'cost.field.view');
}
function canViewProductPrice(response: Response) {
    return hasApiPermission(response, 'product.field.view') || hasApiPermission(response, 'price.field.view');
}
function canViewProductFinancials(response: Response) {
    return canViewProductCost(response) && canViewProductPrice(response);
}
type ManageableRole = Awaited<ReturnType<RepositoryBundle['users']['listRoles']>>[number];
const reservedRolePermissions = new Set(['user.manage', 'role.manage', 'audit.view']);
function isReservedRolePermission(permission: string) {
    return reservedRolePermissions.has(permission) || permission.endsWith('.field.view');
}
function findManageableRole(roles: ManageableRole[], value: unknown) {
    if (typeof value !== 'string' || !value.trim()) {
        return undefined;
    }
    const normalized = value.trim();
    return roles.find((role) => role.id === normalized) ?? roles.find((role) => role.label === normalized || role.role === normalized);
}
function findManageableRoleById(roles: ManageableRole[], value: unknown) {
    return typeof value === 'string' ? roles.find((role) => role.id === value) : undefined;
}
function roleFromUserInput(roles: ManageableRole[], input: Record<string, unknown>) {
    if (Object.prototype.hasOwnProperty.call(input, 'roleId')) {
        if (typeof input.roleId !== 'string' || !input.roleId.trim()) {
            return undefined;
        }
        return findManageableRoleById(roles, input.roleId.trim());
    }
    return findManageableRole(roles, input.role);
}
function hasExplicitUserRole(input: Record<string, unknown>) {
    return [input.roleId, input.role].some((value) => typeof value === 'string' && Boolean(value.trim()));
}
function permissionsFromRoleInput(input: Record<string, unknown>, previous?: ManageableRole) {
    return Array.isArray(input.permissions) ? Array.from(new Set(input.permissions.map(String))) : [...(previous?.permissions ?? ['dashboard.view'])];
}
function validateRolePermissionInput(response: Response, input: Record<string, unknown>, previous?: ManageableRole) {
    if (!Object.prototype.hasOwnProperty.call(input, 'permissions')) return true;
    if (!Array.isArray(input.permissions) || input.permissions.length > 200 ||
        input.permissions.some((permission) => typeof permission !== 'string' || !permission.trim())) {
        sendError(response, 400, 'INVALID_ROLE_PERMISSIONS', '权限必须是有效的权限列表。');
        return false;
    }
    // Existing legacy grants can be preserved or removed, but never newly assigned.
    const allowed = new Set([...canonicalPermissions, ...(previous?.permissions ?? [])]);
    if (input.permissions.some((permission) => !allowed.has(permission as string))) {
        sendError(response, 400, 'UNKNOWN_ROLE_PERMISSION', '包含系统未定义的权限，请刷新权限目录后重试。');
        return false;
    }
    return true;
}
function assignedPermissionsForActor(_roles: ManageableRole[], actor: AuthenticatedUser) {
    return actor.permissions;
}
function permissionsWithinActorCeiling(actor: AuthenticatedUser, actorPermissions: readonly string[], permissions: readonly string[]) {
    if (actor.roleId === 'system_admin') {
        return true;
    }
    const actorPermissionSet = new Set(actorPermissions);
    return !permissions.some(isReservedRolePermission) && permissions.every((permission) => actorPermissionSet.has(permission));
}
function roleWithinActorCeiling(actor: AuthenticatedUser, actorPermissions: readonly string[], role: ManageableRole) {
    return actor.roleId === 'system_admin' || (role.id !== 'system_admin' && permissionsWithinActorCeiling(actor, actorPermissions, role.permissions));
}
function sendRoleDependencyError(response: Response, permissions: readonly string[]) {
    const violations = missingPermissionDependencies(permissions);
    if (violations.length === 0) {
        return false;
    }
    sendError(response, 400, 'PERMISSION_DEPENDENCY_MISSING', '写权限必须同时包含对应的查看权限。', violations);
    return true;
}
type SnapshotVersion = {
    snapshot?: Record<string, unknown>;
};
function sanitizeSnapshotVersions<T extends SnapshotVersion>(rows: T[], allowed: boolean) {
    if (allowed) {
        return rows;
    }
    return rows.map((row) => ({ ...row, snapshot: {} }));
}
function sanitizeProductDetail<T extends {
    costVersions?: SnapshotVersion[];
    priceVersions?: SnapshotVersion[];
    inventoryByWarehouse?: Array<Record<string, unknown>>;
    relatedSalesUnits?: Array<Record<string, unknown>>;
}>(product: T, canViewCost: boolean, canViewPrice: boolean, canViewInventory: boolean, canViewSalesUnits: boolean, canViewSalesUnitFinancials: boolean) {
    return {
        ...product,
        costVersions: canViewCost ? (product.costVersions ?? []) : sanitizeSnapshotVersions(product.costVersions ?? [], false),
        priceVersions: canViewPrice ? (product.priceVersions ?? []) : sanitizeSnapshotVersions(product.priceVersions ?? [], false),
        inventoryByWarehouse: canViewInventory ? sanitizeInventoryRows(product.inventoryByWarehouse ?? [], { cost: canViewCost, price: canViewPrice }) : [],
        relatedSalesUnits: canViewSalesUnits ? sanitizeSalesUnitRows(product.relatedSalesUnits ?? [], canViewSalesUnitFinancials) : []
    };
}
function sanitizeProductListProjection(row: ProductListProjection, canViewCost: boolean, canViewPrice: boolean) {
    return {
        product: row.product,
        ...(row.latestCostVersion
            ? { latestCostVersion: sanitizeSnapshotVersions([row.latestCostVersion], canViewCost)[0] }
            : {}),
        ...(row.latestPriceVersion
            ? { latestPriceVersion: sanitizeSnapshotVersions([row.latestPriceVersion], canViewPrice)[0] }
            : {})
    };
}
function finiteBodyNumber(value: unknown) {
    if (typeof value === 'number') {
        return Number.isFinite(value);
    }
    if (typeof value === 'string' && value.trim()) {
        return Number.isFinite(Number(value));
    }
    return false;
}
function hasFiniteBodyNumber(body: unknown, keys: string[]) {
    if (!body || typeof body !== 'object') {
        return false;
    }
    const record = body as Record<string, unknown>;
    return keys.some((key) => finiteBodyNumber(record[key]));
}
function hasAllFiniteBodyNumbers(body: unknown, keys: string[]) {
    if (!body || typeof body !== 'object') {
        return false;
    }
    const record = body as Record<string, unknown>;
    return keys.every((key) => finiteBodyNumber(record[key]));
}
const platformShopCategories = new Set(['自营', '渠道']);
const confirmedPlatformShopTypes = new Set(['self_operated', 'dealer']);
function hasValidPlatformShopCategory(body: unknown) {
    if (!body || typeof body !== 'object' || !('category' in body)) {
        return true;
    }
    return platformShopCategories.has(text((body as Record<string, unknown>).category));
}
function hasOwnBodyField(body: unknown, field: string) {
    return Boolean(body && typeof body === 'object' && Object.prototype.hasOwnProperty.call(body, field));
}
function platformShopCategoryForType(shopType: string) {
    return shopType === 'self_operated' ? '自营' : '渠道';
}
function sendInvalidConfirmedPlatformShopType(response: Response) {
    sendError(response, 400, 'INVALID_PLATFORM_SHOP_TYPE', '确认后的店铺类型只能是自营店铺或经销商店铺；待确认类型仅用于兼容历史数据。');
}
function bodyNumberValue(value: unknown) {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === 'string' && value.trim()) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}
function isBlankBodyNumber(value: unknown) {
    return value === undefined || value === null || (typeof value === 'string' && !value.trim());
}
function hasMalformedBodyNumbers(body: unknown, keys: string[]) {
    if (!body || typeof body !== 'object') {
        return false;
    }
    const record = body as Record<string, unknown>;
    return keys.some((key) => key in record && !isBlankBodyNumber(record[key]) && bodyNumberValue(record[key]) === undefined);
}
function hasInvalidBodyNumberRange(body: unknown, keys: string[], options: {
    min?: number;
    max?: number;
    inclusiveMin?: boolean;
} = {}) {
    if (!body || typeof body !== 'object') {
        return false;
    }
    const record = body as Record<string, unknown>;
    return keys.some((key) => {
        if (!(key in record)) {
            return false;
        }
        const value = bodyNumberValue(record[key]);
        if (value === undefined) {
            return false;
        }
        if (options.min !== undefined) {
            const belowMin = options.inclusiveMin === false ? value <= options.min : value < options.min;
            if (belowMin) {
                return true;
            }
        }
        if (options.max !== undefined && value > options.max) {
            return true;
        }
        return false;
    });
}
const costVersionNumberKeys = [
    'estimatedBomCost',
    'factoryCost',
    'offlineCost',
    'onlineCost',
    'teamCost',
    'materialCost',
    'minimumUnitCost',
    'innerMaterialCost',
    'processingCost',
    'innerPackagingCost',
    'otherCost',
    'otherMaterialCost',
    'lossCost',
    'packagingCost',
    'quantitySpec',
    'innerBoxCost',
    'shippingBoxCost',
    'otherPackagingCost',
    'expressCost'
];
const priceVersionNumberKeys = [
    'msrp',
    'expectedDealRate',
    'expectedDealPrice',
    'standardPrice',
    'supplyPrice',
    'channelGuidancePrice',
    'floorPrice',
    'internalReferencePrice',
    'onlineMsrpProfitRate',
    'onlineDealProfitRate',
    'ownProfitRate',
    'channelProfitRate'
];
const quoteFieldKeys = [
    'quotePrice',
    'floorPrice',
    'vsFloorPct',
    'quotedGrossProfit',
    'quotedGrossProfitRate',
    'commissionRate',
    'rate',
    'commissionAmount',
    'fixedFee',
    'commissionEstimate',
    'estimatedProductCost',
    'estimatedFulfillmentCost',
    'estimatedProfit',
    'estimatedProfitRate',
    'belowFloor',
    'status'
];
const quoteRequiredNumberKeys = ['quotePrice', 'floorPrice'];
const inventoryCostFieldKeys = ['currentCost', 'costValue', 'remainingValue'];
const inventoryPriceFieldKeys = ['currentSalesPrice', 'salesPriceValue'];
const inventorySensitiveFieldKeys = [...inventoryCostFieldKeys, ...inventoryPriceFieldKeys];
function sanitizeQuoteRows<T extends Record<string, unknown>>(rows: T[], allowed: boolean) {
    if (allowed) {
        return rows;
    }
    return rows.map((row) => {
        const sanitized = { ...row };
        quoteFieldKeys.forEach((key) => {
            delete sanitized[key];
        });
        return sanitized;
    });
}
function sanitizeInventoryRows<T extends Record<string, unknown>>(rows: T[], permissions: boolean | { cost: boolean; price: boolean }) {
    const access = typeof permissions === 'boolean' ? { cost: permissions, price: permissions } : permissions;
    return rows.map((row) => {
        const sanitized = { ...row };
        if (!access.cost) inventoryCostFieldKeys.forEach((key) => {
            delete sanitized[key];
        });
        if (!access.price) inventoryPriceFieldKeys.forEach((key) => {
            delete sanitized[key];
        });
        return sanitized;
    });
}
const profitFieldKeys = new Set([
    'netSales',
    'netSales30d',
    'salesAmount',
    'refunds',
    'grossProfit',
    'grossProfit30d',
    'grossProfitRate',
    'grossProfitTrend',
    'avgContributionMargin',
    'totalExpense',
    'expenseAmount',
    'expenseRatio',
    'refundRatio',
    'expense',
    'amount',
    'contribution',
    'contributionProfit',
    'contributionMargin',
    'productGrossProfit',
    'fulfillmentProfit',
    'channelProfit',
    'channelContributionProfit',
    'roi',
    'refundAmount',
    'estimatedCommission',
    'commission',
    'expressCost',
    'platformCommission',
    'influencerCommission',
    'adSpend',
    'salesCommission',
    'otherChannelExpenses',
    'attributionAmount',
    'ratio',
    'baseAmount',
    'appliedRate',
    'commissionAmount',
    'threshold',
    'rate'
]);
const salesUnitSensitiveFieldKeys = new Set([
    ...profitFieldKeys,
    ...costVersionNumberKeys,
    ...priceVersionNumberKeys,
    ...inventorySensitiveFieldKeys
]);
function sanitizeSalesUnitValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(sanitizeSalesUnitValue);
    }
    if (!value || typeof value !== 'object') {
        return value;
    }
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        salesUnitSensitiveFieldKeys.has(key) ? null : sanitizeSalesUnitValue(item)
    ]));
}
function sanitizeSalesUnitRecord<T extends Record<string, unknown>>(row: T, allowed: boolean): T {
    return allowed ? row : (sanitizeSalesUnitValue(row) as T);
}
function sanitizeSalesUnitRows<T extends Record<string, unknown>>(rows: T[], allowed: boolean) {
    return allowed ? rows : rows.map((row) => sanitizeSalesUnitRecord(row, false));
}
function sanitizeGoodsCorrectionResult<T extends Record<string, unknown>>(result: T, allowed: boolean): T {
    const goods = result.goods;
    if (!goods || typeof goods !== 'object' || Array.isArray(goods)) return result;
    return { ...result, goods: sanitizeSalesUnitRecord(goods as Record<string, unknown>, allowed) };
}
function canonicalGoodsRecord(row: Record<string, unknown>) {
    const goodsCode = text(row.salesUnitCode ?? row.goodsCode ?? row.salesUnitId ?? row.id);
    const goodsId = text(row.salesUnitId ?? row.goodsId ?? row.id ?? goodsCode);
    const components = Array.isArray(row.components) ? row.components : [];
    return {
        ...row,
        goodsId,
        goodsCode,
        goodsName: text(row.name ?? row.goodsName, goodsCode),
        goodsStatus: text(row.status),
        goodsComponents: components.map((component) => {
            const record = component && typeof component === 'object' ? component as Record<string, unknown> : {};
            return {
                legacyProductId: text(record.productId),
                goodsCode: text(record.productCode ?? record.productId),
                goodsName: text(record.productName ?? record.productCode ?? record.productId),
                quantity: record.quantity
            };
        }),
        legacySalesUnitId: goodsId,
        legacySalesUnitCode: goodsCode
    };
}
function canonicalGoodsInput(input: unknown) {
    const record = input && typeof input === 'object' ? input as Record<string, unknown> : {};
    const result = { ...record };
    if ('goodsCode' in record || 'salesUnitCode' in record) {
        result.salesUnitCode = text(record.goodsCode ?? record.salesUnitCode);
    }
    if ('goodsName' in record || 'name' in record) {
        result.name = text(record.goodsName ?? record.name);
    }
    if ('goodsStatus' in record || 'status' in record) {
        result.status = text(record.goodsStatus ?? record.status);
    }
    if ('goodsComponents' in record) {
        result.components = Array.isArray(record.goodsComponents)
            ? record.goodsComponents.map((component) => {
                const item = component && typeof component === 'object' ? component as Record<string, unknown> : {};
                return {
                    productId: text(item.legacyProductId ?? item.productId),
                    quantity: item.quantity
                };
            })
            : record.goodsComponents;
    }
    return result;
}
function resolveCanonicalGoods(rows: Array<ReturnType<typeof canonicalGoodsRecord>>, identity: string, allowCode: boolean) {
    const normalizedIdentity = identity.toLocaleUpperCase();
    const matches = rows.filter((candidate) => (
        candidate.goodsId.toLocaleUpperCase() === normalizedIdentity ||
        (allowCode && candidate.goodsCode.toLocaleUpperCase() === normalizedIdentity)
    ));
    return {
        row: matches.length === 1 ? matches[0] : undefined,
        ambiguous: matches.length > 1
    };
}
function sanitizeProfitValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(sanitizeProfitValue);
    }
    if (!value || typeof value !== 'object') {
        return value;
    }
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => {
        if (profitFieldKeys.has(key)) {
            return [key, null];
        }
        return [key, sanitizeProfitValue(item)];
    }));
}
function sanitizeProfitRecord<T extends Record<string, unknown>>(row: T, allowed: boolean): T {
    return allowed ? row : (sanitizeProfitValue(row) as T);
}
function sanitizeProfitRows<T extends Record<string, unknown>>(rows: T[], allowed: boolean) {
    return allowed ? rows : rows.map((row) => sanitizeProfitRecord(row, false));
}
const auditAlwaysRedactedKeys = new Set([
    'password',
    'passwordhash',
    'initialpassword',
    'currentpassword',
    'newpassword',
    'appsecret',
    'clientsecret',
    'verificationtoken',
    'encodingaeskey',
    'privatekey',
    'accesstoken',
    'refreshtoken'
]);
const auditOmittedKeys = new Set(['raw']);
const auditProductKeys = new Set([...costVersionNumberKeys, ...priceVersionNumberKeys, ...inventorySensitiveFieldKeys]);
const auditQuoteKeys = new Set([
    ...quoteFieldKeys,
    'amountCents',
    'importedAllocationCents',
    'amountInputCents',
    'reconciledAmountCents',
    'reconciliationDifferenceCents',
    'sourceAmountCents'
]);
const auditProfitKeys = profitFieldKeys;
function canViewAuditValue(response: Response, key: string) {
    const normalizedKey = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
    if (
        auditAlwaysRedactedKeys.has(normalizedKey)
        || normalizedKey.endsWith('secret')
        || normalizedKey.endsWith('token')
        || normalizedKey.endsWith('privatekey')
    ) {
        return false;
    }
    if (auditProductKeys.has(key)) {
        return hasApiPermission(response, 'product.field.view');
    }
    if (auditQuoteKeys.has(key)) {
        return hasApiPermission(response, 'quote.field.view');
    }
    if (auditProfitKeys.has(key)) {
        return hasApiPermission(response, 'profit.field.view');
    }
    if (key === 'permissions') {
        return hasApiPermission(response, 'role.manage');
    }
    return true;
}
function redactAuditValue(value: unknown) {
    return typeof value === 'number' ? null : '[redacted]';
}
function sanitizeAuditPayload(value: unknown, response: Response): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => sanitizeAuditPayload(item, response));
    }
    if (!value || typeof value !== 'object') {
        return value;
    }
    const sanitized: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (auditOmittedKeys.has(key)) {
            continue;
        }
        sanitized[key] = canViewAuditValue(response, key) ? sanitizeAuditPayload(item, response) : redactAuditValue(item);
    }
    return sanitized;
}
const productCatalogKinds = new Set(['brands', 'categories', 'specifications', 'lifecycleStages']);
function productCatalogKind(value: string) {
    return productCatalogKinds.has(value) ? (value as ProductCatalogKind) : undefined;
}
function text(value: unknown, fallback = '') {
    const normalized = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    return normalized || fallback;
}
function strictIsoCalendarDate(value: unknown) {
    const candidate = text(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
        return undefined;
    }
    const parsed = new Date(`${candidate}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate ? candidate : undefined;
}
function boundedQueryInt(value: unknown, fallback: number, max: number, min = 0) {
    const parsed = typeof value === 'string' && value.trim() ? Number(value) : NaN;
    if (!Number.isInteger(parsed) || parsed < min) {
        return fallback;
    }
    return Math.min(parsed, max);
}
function queryText(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
const minutePrecisionDateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?:$|Z$|[+-]\d{2}:?\d{2}$)/;
function normalizedAuditTimeFilter(value: unknown, boundary: 'from' | 'to') {
    const raw = queryText(value);
    if (!raw) {
        return undefined;
    }
    const timestamp = Date.parse(raw);
    if (Number.isNaN(timestamp)) {
        return null;
    }
    const inclusiveTimestamp = boundary === 'to' && minutePrecisionDateTimePattern.test(raw) ? timestamp + 59999 : timestamp;
    return new Date(inclusiveTimestamp).toISOString();
}
function requestAuditPayload(request: Request, extra: Record<string, unknown> = {}) {
    return {
        ip: request.ip,
        userAgent: request.get('user-agent') ?? '',
        ...extra
    };
}
function sessionJtiFromToken(token: string, config: BackendConfig) {
    return verifyAuthToken(token, config.authSecret)?.jti ?? null;
}
type ProductImportSource = {
    sheet: string;
    row: number;
    field?: string;
};
type ProductImportErrorDetail = ProductImportSource & {
    reason: string;
    permission?: string;
};
type ProductImportOperation = {
    kind?: unknown;
    optionId?: unknown;
    productId?: unknown;
    productCode?: unknown;
    input?: unknown;
    source?: unknown;
};
class ProductImportValidationError extends Error {
    readonly details: ProductImportErrorDetail[];
    constructor(details: ProductImportErrorDetail[]) {
        super('PRODUCT_IMPORT_VALIDATION_FAILED');
        this.details = details;
    }
}
function plainBodyRecord(value: unknown) {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
function importOperations(value: unknown): ProductImportOperation[] {
    return Array.isArray(value) ? (value.filter((item) => item && typeof item === 'object') as ProductImportOperation[]) : [];
}
function importInput(operation: ProductImportOperation) {
    const input = plainBodyRecord(operation.input);
    if (!input) {
        throw new ProductImportValidationError([
            {
                ...importSource(operation.source),
                reason: '导入行缺少结构化 input 数据。'
            }
        ]);
    }
    return input;
}
function importSource(value: unknown, fallback: Partial<ProductImportSource> = {}): ProductImportSource {
    const source = plainBodyRecord(value);
    const rawRow = source?.row;
    const row = typeof rawRow === 'number' && Number.isFinite(rawRow) ? rawRow : typeof rawRow === 'string' && rawRow.trim() ? Number(rawRow) : NaN;
    const detail: ProductImportSource = {
        sheet: text(source?.sheet, fallback.sheet ?? '产品资料'),
        row: Number.isFinite(row) ? row : fallback.row ?? 0
    };
    const field = text(source?.field, fallback.field);
    return field ? { ...detail, field } : detail;
}
function productImportPlan(body: unknown) {
    const payload = plainBodyRecord(body);
    const productPlan = plainBodyRecord(payload?.productPlan) ?? {};
    const financialPlan = plainBodyRecord(payload?.financialPlan) ?? {};
    return {
        catalogOptionsToCreate: importOperations(productPlan.catalogOptionsToCreate),
        catalogOptionsToUpdate: importOperations(productPlan.catalogOptionsToUpdate),
        productsToCreate: importOperations(productPlan.productsToCreate),
        productsToUpdate: importOperations(productPlan.productsToUpdate),
        costVersionsToCreate: importOperations(financialPlan.costVersionsToCreate),
        priceVersionsToCreate: importOperations(financialPlan.priceVersionsToCreate),
        skippedProductRows: Number(productPlan.skippedRows ?? 0) || 0,
        skippedFinancialRows: Number(financialPlan.skippedRows ?? 0) || 0
    };
}
function importPlanRowCount(plan: ReturnType<typeof productImportPlan>) {
    return plan.productsToCreate.length + plan.productsToUpdate.length + plan.costVersionsToCreate.length + plan.priceVersionsToCreate.length;
}
function importPermissions(plan: ReturnType<typeof productImportPlan>) {
    const permissions = new Set<string>();
    if (plan.catalogOptionsToCreate.length > 0 || plan.catalogOptionsToUpdate.length > 0 || plan.productsToUpdate.length > 0) {
        permissions.add('product.edit');
    }
    if (plan.productsToCreate.length > 0) {
        permissions.add('product.create');
    }
    if (plan.costVersionsToCreate.length > 0) {
        permissions.add('cost.edit');
    }
    if (plan.priceVersionsToCreate.length > 0) {
        permissions.add('price.edit');
    }
    return Array.from(permissions);
}
function operationSheetForPermission(permission: string) {
    if (permission === 'cost.edit') {
        return '成本体系';
    }
    if (permission === 'price.edit') {
        return '价格体系';
    }
    return '产品资料';
}
function importPermissionDetails(response: Response, permissions: string[]) {
    return permissions
        .filter((permission) => !hasApiPermission(response, permission))
        .map((permission) => ({
        sheet: operationSheetForPermission(permission),
        field: '权限',
        permission,
        reason: `当前账号缺少导入所需权限：${permission}`
    }));
}
function collectNumberValidationDetails(operations: ProductImportOperation[], keys: string[], options: {
    sheet: string;
    label: string;
    rangeMessage: string;
    ratioKeys?: string[];
}) {
    const details: ProductImportErrorDetail[] = [];
    for (const operation of operations) {
        const input = importInput(operation);
        const source = importSource(operation.source, { sheet: options.sheet });
        const malformedKey = keys.find((key) => key in input && !isBlankBodyNumber(input[key]) && bodyNumberValue(input[key]) === undefined);
        if (malformedKey) {
            details.push({ ...source, field: source.field ?? malformedKey, reason: `${options.label}数字必须是有效数字；空字段不会按 0 保存。` });
            continue;
        }
        if (!hasFiniteBodyNumber(input, keys)) {
            details.push({ ...source, reason: `请至少填写一个有效的${options.label}数字；空字段不会按 0 保存。` });
            continue;
        }
        if (hasInvalidBodyNumberRange(input, keys, { min: 0 })) {
            details.push({ ...source, reason: options.rangeMessage });
            continue;
        }
        if (options.ratioKeys?.length && hasInvalidBodyNumberRange(input, options.ratioKeys, { min: 0, max: 1 })) {
            details.push({ ...source, reason: options.rangeMessage });
        }
    }
    return details;
}
function importCatalogKind(operation: ProductImportOperation) {
    return typeof operation.kind === 'string' ? productCatalogKind(operation.kind) : undefined;
}
function importOperationProductCode(operation: ProductImportOperation, input?: Record<string, unknown>) {
    return typeof operation.productCode === 'string' && operation.productCode.trim()
        ? operation.productCode.trim().toUpperCase()
        : typeof input?.productCode === 'string'
            ? input.productCode.trim().toUpperCase()
            : '';
}
function importFailureFromRepositoryError(error: unknown, operation: ProductImportOperation, fallbackSheet: string): ProductImportErrorDetail {
    const source = importSource(operation.source, { sheet: fallbackSheet });
    if (error instanceof Error) {
        const reasons: Record<string, string> = {
            PRODUCT_CODE_REQUIRED: '产品编码为必填项。',
            PRODUCT_NAME_REQUIRED: '产品名称为必填项。',
            INVALID_PRODUCT_CODE: '产品编码只能包含大写字母、数字和连字符，且不能以连字符开头或结尾。',
            DUPLICATE_PRODUCT_CODE: '产品编码已存在，请更换后再导入。',
            INVALID_NUMERIC_VALUE: '数字必须是有效数字且不能小于 0；空字段不会按 0 保存。'
        };
        return { ...source, reason: reasons[error.message] ?? error.message };
    }
    return { ...source, reason: '导入行写入失败。' };
}
async function findCatalogOptionByCode(repositories: RepositoryBundle, kind: ProductCatalogKind, code: string) {
    const dictionaries = await repositories.productCatalog.listOptions();
    return dictionaries[kind].find((option) => option.code.toUpperCase() === code.toUpperCase());
}
type ProductCodeLookupValue = {
    productId: string;
    ambiguous: boolean;
};
function productCodeLookupKey(productCode: string) {
    return productCode.toUpperCase();
}
function markProductCodeLookup(lookup: Map<string, ProductCodeLookupValue>, product: {
    productCode: string;
    productId: string;
}) {
    const key = productCodeLookupKey(product.productCode);
    const existing = lookup.get(key);
    if (!existing) {
        lookup.set(key, { productId: product.productId, ambiguous: false });
        return;
    }
    lookup.set(key, { productId: existing.productId, ambiguous: existing.ambiguous || existing.productId !== product.productId });
}
function productCodeLookup(products: Array<{
    productCode: string;
    productId: string;
}>) {
    const lookup = new Map<string, ProductCodeLookupValue>();
    for (const product of products) {
        markProductCodeLookup(lookup, product);
    }
    return lookup;
}
function financialImportProductId(operation: ProductImportOperation, input: Record<string, unknown>, lookup: Map<string, ProductCodeLookupValue>, sheet: string) {
    const explicitProductId = text(operation.productId);
    if (explicitProductId) {
        return explicitProductId;
    }
    const productCode = importOperationProductCode(operation, input);
    const resolved = lookup.get(productCodeLookupKey(productCode));
    if (resolved?.ambiguous) {
        throw new ProductImportValidationError([
            { ...importSource(operation.source, { sheet }), field: '产品编码', reason: '产品编码存在重复，无法唯一定位。' }
        ]);
    }
    return text(resolved?.productId ?? '');
}
function requireDatabase(database: StagingDatabase | undefined, response: Response) {
    if (!database) {
        sendError(response, 500, 'DATABASE_UNAVAILABLE', '当前应用实例未挂载预发数据库。');
        return undefined;
    }
    return database;
}
function bodyText(body: unknown, key: string) {
    if (!body || typeof body !== 'object') {
        return '';
    }
    const value = (body as Record<string, unknown>)[key];
    return typeof value === 'string' && value.trim() ? value.trim() : '';
}
function isValidSettlementMonth(value: string) {
    if (!/^\d{4}-\d{2}$/.test(value)) {
        return false;
    }
    const monthNumber = Number(value.slice(5, 7));
    return monthNumber >= 1 && monthNumber <= 12;
}
function dateScopedSettlementMonthFromBody(body: unknown, response: Response, dateKey: string) {
    const explicitMonth = bodyText(body, 'settlementMonth');
    const date = bodyText(body, dateKey);
    const derivedMonth = date.length >= 7 ? date.slice(0, 7) : new Date().toISOString().slice(0, 7);
    if (explicitMonth && !isValidSettlementMonth(explicitMonth)) {
        sendError(response, 400, 'INVALID_SETTLEMENT_MONTH', '结算月份必须是有效的 YYYY-MM。');
        return undefined;
    }
    if (explicitMonth && isValidSettlementMonth(derivedMonth) && explicitMonth !== derivedMonth) {
        sendError(response, 400, 'SETTLEMENT_MONTH_MISMATCH', '显式结算月份必须与业务日期所属月份一致。');
        return undefined;
    }
    return derivedMonth;
}
function sendSettlementMonthLockedError(response: Response, error: unknown, fallbackMonth = '') {
    if (!(error instanceof SettlementMonthLockedError) && (!(error instanceof Error) || error.message !== 'SETTLEMENT_MONTH_LOCKED')) {
        return false;
    }
    const settlementMonth = error instanceof SettlementMonthLockedError ? error.settlementMonth : fallbackMonth;
    sendError(response, 409, 'SETTLEMENT_MONTH_LOCKED', `结算月份 ${settlementMonth} 已锁账，不能继续写入。`);
    return true;
}
function futureWriteApisEnabledAtStartup() {
    return process.env.ENABLE_FUTURE_WRITE_APIS === 'true';
}
function requireFutureWriteApi(response: Response, enabled: boolean) {
    if (!enabled) {
        sendError(response, 404, 'FUTURE_MODULE_NOT_ENABLED', '该阶段写接口尚未正式开放。');
        return false;
    }
    return true;
}
function requireIntegrationWriteApi(response: Response, enabled: boolean) {
    if (!enabled) {
        sendError(response, 404, 'INTEGRATION_WRITES_NOT_ENABLED', '当前环境未开放平台连接写入。');
        return false;
    }
    return true;
}
function sendWorkflowError(response: Response, error: unknown) {
    if (error instanceof WorkflowError) {
        sendError(response, error.statusCode, error.code, error.publicMessage, error.details);
        return true;
    }
    if (error instanceof SalesOperationError) {
        sendError(response, error.statusCode, error.code, error.publicMessage);
        return true;
    }
    if (error instanceof SalesAttributionError) {
        sendError(response, error.statusCode, error.code, error.publicMessage);
        return true;
    }
    return false;
}
function sendImportTemplateError(response: Response, error: unknown) {
    if (!(error instanceof ImportTemplateError)) return false;
    sendError(response, error.statusCode, error.code, error.publicMessage);
    return true;
}
function sendWarehouseSalesRuleError(response: Response, error: unknown) {
    if (!(error instanceof Error)) {
        return false;
    }
    const errors: Record<string, {
        status: number;
        message: string;
    }> = {
        WAREHOUSE_NOT_FOUND: { status: 404, message: '仓库不存在或已归档。' },
        INVALID_WAREHOUSE_SALES_TEMPLATE: { status: 400, message: '导入模板不在仓库销售规则允许范围内。' },
        INVALID_WAREHOUSE_SALES_AMOUNT_FIELD: { status: 400, message: '销售额字段不在所选模板的允许字段中。' },
        INVALID_WAREHOUSE_SALES_AMOUNT_GRANULARITY: { status: 400, message: '销售金额固定按同一订单和包裹只计算一次。' },
        INVALID_WAREHOUSE_SALES_EFFECTIVE_FROM: { status: 400, message: '生效日期必须是有效的 YYYY-MM-DD。' },
        INVALID_WAREHOUSE_SALES_STATUS: { status: 400, message: '规则状态必须是 active 或 archived。' },
        WAREHOUSE_SALES_RULE_IDENTITY_IMMUTABLE: { status: 400, message: '仓库和导入模板属于规则身份，不能通过版本更新修改。' },
        WAREHOUSE_SALES_RULE_STALE_VERSION: { status: 409, message: '该规则已有后续版本，请刷新后再操作。' }
    };
    const mapped = errors[error.message];
    if (!mapped) {
        return false;
    }
    sendError(response, mapped.status, error.message, mapped.message);
    return true;
}
function sendDealerPriceError(response: Response, error: unknown) {
    if (!(error instanceof DealerPriceError))
        return false;
    sendError(response, error.statusCode, error.code, error.publicMessage);
    return true;
}
function sendPlatformOrderImportError(response: Response, error: unknown) {
    if (!(error instanceof PlatformOrderImportError))
        return false;
    sendError(response, error.statusCode, error.code, error.publicMessage);
    return true;
}
function sanitizeDealerPrice(record: DealerPriceRecord, allowed: boolean) {
    return allowed ? record : { ...record, priceCents: null, priceMasked: true };
}
function sendTablePreferenceError(response: Response, error: unknown) {
    if (!(error instanceof Error)) {
        return false;
    }
    if (error.message === 'INVALID_TABLE_KEY') {
        sendError(response, 400, 'INVALID_TABLE_KEY', '表格标识格式无效。');
        return true;
    }
    if (error.message === 'INVALID_TABLE_PREFERENCE') {
        sendError(response, 400, 'INVALID_TABLE_PREFERENCE', '列顺序、列宽、列显示或排序规则格式无效。');
        return true;
    }
    return false;
}
export async function createApp(options: CreateAppOptions = {}) {
    const config = loadConfig();
    const aiAnalysisConfig = options.aiAnalysisConfig ?? config.aiAnalysis;
    const aiRequestWindows = new Map<string, number[]>();
    const initialized = options.repositories
        ? { database: options.database, repositories: options.repositories }
        : await createDefaultRepositories(options.databaseUrl ?? options.database?.databaseUrl ?? config.databaseUrl);
    const repositories = initialized.repositories;
    const app = express();
    const saveWarehouseShopMappingJob = repositories.platformShops.saveWarehouseShopFieldMappings;
    const reconcileConfirmedOutboundImport = async (batchId: string, operator: string) => {
        if (!initialized.database) throw new Error('Outbound confirmation database is unavailable.');
        await reaggregateAffectedOrders(initialized.database, { type: 'outbound_batch', batchId }, { name: operator });
    };
    installAsyncRouteErrorHandling(app);
    const revokedTokenIds = new Set<string>();
    const failedLoginAttempts = new Map<string, {
        count: number;
        lockedUntil?: number;
    }>();
    const inFlightLoginAttempts = new Map<string, number>();
    const maxFailedLoginAttempts = 5;
    const loginLockMs = 3 * 60 * 1000;
    const futureWriteApisEnabled = options.futureWriteApisEnabled ?? futureWriteApisEnabledAtStartup();
    const integrationWritesEnabled = options.integrationWritesEnabled ?? config.integrationWritesEnabled;
    const integrationCredentialsKey = options.integrationCredentialsKey ?? config.integrationCredentialsKey;
    const recoverableApiKeyStorageReady = config.environment !== 'production'
        || Boolean(options.integrationCredentialsKey || process.env.INTEGRATION_CREDENTIALS_KEY?.trim());
    const commissionPreviewTtlMs = typeof options.commissionPreviewTtlMs === 'number' && Number.isFinite(options.commissionPreviewTtlMs) && options.commissionPreviewTtlMs > 0
        ? Math.floor(options.commissionPreviewTtlMs)
        : defaultCommissionPreviewTtlMs;
    const commissionPreviewCacheMaxEntries = typeof options.commissionPreviewCacheMaxEntries === 'number' &&
        Number.isInteger(options.commissionPreviewCacheMaxEntries) &&
        options.commissionPreviewCacheMaxEntries > 0
        ? options.commissionPreviewCacheMaxEntries
        : defaultCommissionPreviewCacheMaxEntries;
    const commissionPreviewCacheMaxEntriesPerSession = typeof options.commissionPreviewCacheMaxEntriesPerSession === 'number' &&
        Number.isInteger(options.commissionPreviewCacheMaxEntriesPerSession) &&
        options.commissionPreviewCacheMaxEntriesPerSession > 0
        ? options.commissionPreviewCacheMaxEntriesPerSession
        : defaultCommissionPreviewCacheMaxEntriesPerSession;
    const commissionPreviews = new Map<string, CommissionPreviewCacheEntry>();
    const pruneExpiredCommissionPreviews = (now = Date.now()) => {
        for (const [previewId, entry] of commissionPreviews) {
            if (entry.expiresAt <= now) {
                commissionPreviews.delete(previewId);
            }
        }
    };
    const cacheCommissionPreview = (preview: CommissionPreview, response: Response) => {
        const userId = (response.locals.user as AuthenticatedUser | undefined)?.id;
        const sessionJti = response.locals.authClaims?.jti as string | undefined;
        if (!userId || !sessionJti) {
            return false;
        }
        const now = Date.now();
        pruneExpiredCommissionPreviews(now);
        const sameSessionPreviewIds = Array.from(commissionPreviews.entries())
            .filter(([, entry]) => entry.userId === userId && entry.sessionJti === sessionJti)
            .map(([previewId]) => previewId);
        const sessionEntriesToEvict = Math.max(0, sameSessionPreviewIds.length - commissionPreviewCacheMaxEntriesPerSession + 1);
        for (const previewId of sameSessionPreviewIds.slice(0, sessionEntriesToEvict)) {
            commissionPreviews.delete(previewId);
        }
        while (commissionPreviews.size >= commissionPreviewCacheMaxEntries) {
            const oldestPreviewId = commissionPreviews.keys().next().value as string | undefined;
            if (!oldestPreviewId) {
                break;
            }
            commissionPreviews.delete(oldestPreviewId);
        }
        commissionPreviews.set(preview.previewId, {
            preview,
            userId,
            sessionJti,
            expiresAt: now + commissionPreviewTtlMs
        });
        return true;
    };
    app.locals.stagingDatabase = initialized.database;
    app.set('trust proxy', ['loopback', 'linklocal', 'uniquelocal']);
    app.use(requestIdContext);
    app.use(requestLogging());
    app.use(cors({ origin: corsOrigin(config), exposedHeaders: ['x-renewed-auth-token'] }));
    app.use(express.json({ limit: '1mb' }));
    app.use(requestContext(repositories.users, config.authSecret, revokedTokenIds));
    app.use((request, response, next) => {
        const isWriteMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method);
        const isAllowedImpersonationControl = request.path === '/api/auth/logout' || request.path === '/api/auth/switch-user' || request.path === '/api/auth/exit-switch';
        const actor = response.locals.actorUser as AuthenticatedUser | undefined;
        const user = response.locals.user as AuthenticatedUser | undefined;
        const switchedSession = response.locals.authClaims?.impersonation === true || Boolean(actor && user && actor.id !== user.id);
        if (isWriteMethod && switchedSession && !isAllowedImpersonationControl) {
            sendError(response, 403, 'IMPERSONATION_READ_ONLY', '模拟观察模式为只读，不能执行写入操作。');
            return;
        }
        next();
    });
    registerAssessmentRoutes(app, initialized.database, integrationCredentialsKey, integrationWritesEnabled);
    registerSalesApprovalRoutes(app, initialized.database, integrationCredentialsKey, integrationWritesEnabled, options.salesApprovalApiFactory);
    registerSupplyChainRoutes(app, initialized.database, integrationCredentialsKey, integrationWritesEnabled);
    app.get('/live', (_request, response) => {
        sendData(response, { status: 'ok', environment: config.environment });
    });
    app.get('/health', async (_request, response) => {
        if (!initialized.database) {
            sendError(response, 503, 'DATABASE_UNAVAILABLE', '数据库暂不可用，请稍后重试。');
            return;
        }
        try {
            await initialized.database.query('SELECT 1');
            sendData(response, { status: 'ready', environment: config.environment });
        } catch (error) {
            if (config.environment !== 'test') {
                backendLogger.error({
                    event: 'postgres_readiness_failed',
                    requestId: loggableRequestId(response.locals.requestId),
                    error: safeErrorMetadata(error)
                });
            }
            sendError(response, 503, 'DATABASE_UNAVAILABLE', '数据库暂不可用，请稍后重试。');
        }
    });
    registerLocalPreviewHealth(app, config, initialized.database);
    app.get('/api/capabilities', (_request, response) => {
        sendData(response, {
            futureWriteApis: futureWriteApisEnabled,
            integrationWrites: integrationWritesEnabled
        });
    });
    const tableViews = initialized.database ? createTableViewService(initialized.database) : null;
    function tableViewHandler(action: (request: Request, actor: TableViewActor, service: NonNullable<typeof tableViews>) => Promise<unknown>): RequestHandler {
        return async (request, response) => {
            const user = response.locals.user as AuthenticatedUser | undefined;
            if (!user) { sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。'); return; }
            if (!tableViews) { sendError(response, 503, 'DATABASE_UNAVAILABLE', '数据库暂不可用，请稍后重试。'); return; }
            if (['POST', 'PATCH', 'PUT'].includes(request.method) && (!request.body || typeof request.body !== 'object' || Array.isArray(request.body))) {
                sendError(response, 400, 'INVALID_TABLE_VIEW_PAYLOAD', '视图请求格式无效。'); return;
            }
            const actor: TableViewActor = { userId: user.id, name: user.name, roleId: user.roleId, roleIds: [user.roleId], permissions: user.permissions };
            try { sendData(response, await action(request, actor, tableViews)); }
            catch (error) {
                if (error instanceof TableViewError) { sendError(response, error.statusCode, error.code, error.publicMessage); return; }
                throw error;
            }
        };
    }
    app.get('/api/table-views/:tableKey', tableViewHandler((request, actor, service) => service.available(request.params.tableKey, actor)));
    app.post('/api/table-views/:tableKey', tableViewHandler((request, actor, service) => service.create(request.params.tableKey, request.body, actor)));
    app.put('/api/table-views/:tableKey/preferred', tableViewHandler((request, actor, service) => service.setPreferred(request.params.tableKey, request.body.viewId, actor)));
    app.patch('/api/table-views/:tableKey/:viewId', tableViewHandler((request, actor, service) => service.update(request.params.tableKey, String(request.params.viewId), request.body, actor)));
    app.delete('/api/table-views/:tableKey/:viewId', tableViewHandler((request, actor, service) => service.remove(request.params.tableKey, String(request.params.viewId), request.query.version, actor)));
    app.get('/api/workbench/tasks', requirePermission('dashboard.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        if (Object.keys(request.query).some((key) => key !== 'month')) { sendError(response, 400, 'INVALID_WORKBENCH_QUERY', '只支持 month 筛选。'); return; }
        try { sendData(response, await getWorkbenchTasks(database, response.locals.user as AuthenticatedUser, { month: request.query.month })); }
        catch (error) {
            if (error instanceof WorkbenchTaskQueryError) { sendError(response, 400, 'INVALID_WORKBENCH_QUERY', error.message); return; }
            throw error;
        }
    });
    app.get('/api/table-preferences/:tableKey', async (request, response) => {
        const user = response.locals.user as AuthenticatedUser | undefined;
        if (!user) {
            sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
            return;
        }
        try {
            sendData(response, await repositories.tablePreferences.resolve(user.id, request.params.tableKey));
        }
        catch (error) {
            if (!sendTablePreferenceError(response, error)) {
                throw error;
            }
        }
    });
    app.put('/api/table-preferences/:tableKey/system', async (request, response) => {
        const user = response.locals.user as AuthenticatedUser | undefined;
        if (!user) {
            sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
            return;
        }
        if (user.roleId !== 'system_admin') {
            sendError(response, 403, 'FORBIDDEN', '只有系统管理员可以设置系统默认。');
            return;
        }
        try {
            await repositories.tablePreferences.saveSystem(request.params.tableKey, request.body, user.id);
            sendData(response, await repositories.tablePreferences.resolve(user.id, request.params.tableKey));
        }
        catch (error) {
            if (!sendTablePreferenceError(response, error)) {
                throw error;
            }
        }
    });
    app.put('/api/table-preferences/:tableKey', async (request, response) => {
        const user = response.locals.user as AuthenticatedUser | undefined;
        if (!user) {
            sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
            return;
        }
        try {
            await repositories.tablePreferences.savePersonal(user.id, request.params.tableKey, request.body);
            sendData(response, await repositories.tablePreferences.resolve(user.id, request.params.tableKey));
        }
        catch (error) {
            if (!sendTablePreferenceError(response, error)) {
                throw error;
            }
        }
    });
    app.delete('/api/table-preferences/:tableKey', async (request, response) => {
        const user = response.locals.user as AuthenticatedUser | undefined;
        if (!user) {
            sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
            return;
        }
        try {
            await repositories.tablePreferences.deletePersonal(user.id, request.params.tableKey);
            sendData(response, await repositories.tablePreferences.resolve(user.id, request.params.tableKey));
        }
        catch (error) {
            if (!sendTablePreferenceError(response, error)) {
                throw error;
            }
        }
    });
    app.post('/api/auth/login', async (request, response) => {
        const { loginAccount, email, password } = request.body as {
            loginAccount?: unknown;
            email?: unknown;
            password?: unknown;
        };
        const account = typeof loginAccount === 'string' ? loginAccount : typeof email === 'string' ? email : '';
        if (typeof password !== 'string' || !account.trim() || !password) {
            sendError(response, 400, 'INVALID_LOGIN_PAYLOAD', '请输入登录账号和密码。');
            return;
        }
        const normalizedAccount = account.trim().toLowerCase();
        const attempt = failedLoginAttempts.get(normalizedAccount);
        if (attempt?.lockedUntil && attempt.lockedUntil <= Date.now()) {
            failedLoginAttempts.delete(normalizedAccount);
        }
        const activeAttempt = failedLoginAttempts.get(normalizedAccount);
        const inFlightAttempts = inFlightLoginAttempts.get(normalizedAccount) ?? 0;
        if ((activeAttempt?.count ?? 0) + inFlightAttempts >= maxFailedLoginAttempts) {
            await repositories.audit.record(account.trim() || '匿名', 'auth.login.failed', account.trim(), requestAuditPayload(request, { reason: 'LOGIN_RATE_LIMITED' }));
            sendError(response, 429, 'LOGIN_RATE_LIMITED', '登录失败次数过多，请稍后再试。');
            return;
        }
        // Reserve a verification slot synchronously so concurrent requests cannot all pass the pre-await rate-limit check.
        inFlightLoginAttempts.set(normalizedAccount, inFlightAttempts + 1);
        try {
            const user = await repositories.users.getUserByLoginAccount(account.trim());
            if (!user || user.roleStatus !== '启用' || !verifyPassword(password, user.passwordHash)) {
                const previous = failedLoginAttempts.get(normalizedAccount);
                const nextCount = (previous?.count ?? 0) + 1;
                failedLoginAttempts.set(normalizedAccount, {
                    count: nextCount,
                    lockedUntil: nextCount >= maxFailedLoginAttempts ? Date.now() + loginLockMs : previous?.lockedUntil
                });
                await repositories.audit.record(account.trim() || '匿名', 'auth.login.failed', account.trim(), requestAuditPayload(request, { reason: 'INVALID_CREDENTIALS' }));
                sendError(response, 401, 'INVALID_CREDENTIALS', '登录账号或密码不正确。');
                return;
            }
            failedLoginAttempts.delete(normalizedAccount);
            const token = signSessionToken(user, config);
            updateAuditContext({ sessionJti: sessionJtiFromToken(token, config) });
            await repositories.audit.record(user.name, 'auth.login', user.loginAccount, requestAuditPayload(request, { userId: user.id, loginAccount: user.loginAccount }));
            sendData(response, { token, user: sanitizeUser(user, { canSwitchAccount: canSwitchAccount(response, user) }) });
        }
        finally {
            const remaining = (inFlightLoginAttempts.get(normalizedAccount) ?? 1) - 1;
            if (remaining > 0) {
                inFlightLoginAttempts.set(normalizedAccount, remaining);
            }
            else {
                inFlightLoginAttempts.delete(normalizedAccount);
            }
        }
    });
    app.get('/api/auth/me', sendCurrentUser);
    app.post('/api/auth/switch-user', async (request, response) => {
        const currentUser = response.locals.user as AuthenticatedUser | undefined;
        const operator = switchOperator(response);
        if (!currentUser || !operator) {
            sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再切换账户。');
            return;
        }
        if (response.locals.authClaims?.impersonation === true || isImpersonatedUser(response, currentUser)) {
            sendError(response, 409, 'IMPERSONATION_EXIT_REQUIRED', '请先退出当前模拟观察，再切换到其他账户。');
            return;
        }
        if (operator.passwordResetRequired || !operator.permissions.includes('user.manage')) {
            sendError(response, 403, 'FORBIDDEN', '当前账号没有切换账户权限。');
            return;
        }
        const { userId } = request.body as {
            userId?: unknown;
        };
        if (typeof userId !== 'string' || !userId.trim()) {
            sendError(response, 400, 'INVALID_SWITCH_PAYLOAD', '请选择要切换的用户。');
            return;
        }
        const targetUser = await repositories.users.getUserById(userId.trim());
        if (!targetUser) {
            sendError(response, 404, 'NOT_FOUND', '目标用户不存在。');
            return;
        }
        if (targetUser.status !== '启用') {
            sendError(response, 409, 'TARGET_ACCOUNT_DISABLED', '目标用户已停用，不能切换。');
            return;
        }
        if (targetUser.roleStatus !== '启用') {
            sendError(response, 409, 'TARGET_ROLE_DISABLED', '目标用户的角色已停用，不能切换。');
            return;
        }
        if (!targetUser.passwordSet || targetUser.passwordResetRequired) {
            sendError(response, 409, 'TARGET_PASSWORD_RESET_REQUIRED', '目标用户需要先使用初始密码完成个人密码设置。');
            return;
        }
        const effectiveTarget = withEffectivePermissions(targetUser);
        const operatorPermissions = new Set(operator.permissions);
        if (effectiveTarget.permissions.some((permission) => !operatorPermissions.has(permission))) {
            sendError(response, 403, 'SWITCH_TARGET_PERMISSION_ESCALATION', '目标账户的权限超出当前操作者，不能切换。');
            return;
        }
        const token = signSessionToken(effectiveTarget, config, operator);
        updateAuditContext({ sessionJti: sessionJtiFromToken(token, config) });
        await repositories.audit.record(operator.name, 'auth.switch-user', targetUser.loginAccount, requestAuditPayload(request, {
            actorId: operator.id,
            actorName: operator.name,
            targetUserId: targetUser.id,
            targetUserName: targetUser.name,
            impersonation: true,
            previousSessionJti: response.locals.authClaims?.jti
        }));
        sendData(response, {
            token,
            user: sanitizeUser(effectiveTarget, {
                canSwitchAccount: canSwitchAccount(response, effectiveTarget, operator),
                impersonation: impersonationSummary(operator, effectiveTarget)
            })
        });
    });
    app.post('/api/auth/exit-switch', async (request, response) => {
        const currentUser = response.locals.user as AuthenticatedUser | undefined;
        const actor = response.locals.actorUser as AuthenticatedUser | undefined;
        if (!currentUser) {
            sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再退出模拟观察。');
            return;
        }
        if (!actor || actor.id === currentUser.id) {
            sendError(response, 400, 'NOT_IN_SWITCH', '当前会话不在模拟观察模式。');
            return;
        }
        const token = signSessionToken(actor, config);
        updateAuditContext({ sessionJti: sessionJtiFromToken(token, config) });
        await repositories.audit.record(actor.name, 'auth.exit-switch', currentUser.loginAccount, requestAuditPayload(request, {
            actorId: actor.id,
            actorName: actor.name,
            targetUserId: currentUser.id,
            targetUserName: currentUser.name,
            restoredSession: true,
            previousSessionJti: response.locals.authClaims?.jti
        }));
        sendData(response, { token, user: sanitizeUser(actor, { canSwitchAccount: canSwitchAccount(response, actor) }) });
    });
    app.post('/api/auth/password', async (request, response) => {
        const currentUser = response.locals.user;
        if (!currentUser) {
            sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再修改密码。');
            return;
        }
        const { currentPassword, newPassword } = request.body as {
            currentPassword?: unknown;
            newPassword?: unknown;
        };
        if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || newPassword.trim().length < 8) {
            sendError(response, 400, 'INVALID_PASSWORD_PAYLOAD', '请输入当前密码和至少 8 位的新密码。');
            return;
        }
        const result = await repositories.users.changePassword(currentUser.id, currentPassword, newPassword, operatorName(response));
        if (result.status === 'not_found') {
            sendError(response, 404, 'NOT_FOUND', '用户不存在。');
            return;
        }
        if (result.status === 'invalid_current_password') {
            sendError(response, 401, 'INVALID_CURRENT_PASSWORD', '当前密码不正确。');
            return;
        }
        if (result.status === 'ok') {
            const token = signSessionToken(result.user, config, switchOperator(response));
            sendData(response, {
                token,
                user: sanitizeUser(result.user, {
                    canSwitchAccount: canSwitchAccount(response, result.user),
                    impersonation: currentImpersonationSummary(response, result.user)
                })
            });
        }
    });
    app.post('/api/auth/logout', async (request, response) => {
        const user = response.locals.user as AuthenticatedUser | undefined;
        const actor = response.locals.actorUser as AuthenticatedUser | undefined;
        if (response.locals.authClaims?.jti && user) {
            const operator = actor && actor.id !== user.id ? actor : user;
            await repositories.audit.record(operator.name, 'auth.logout', user.loginAccount, requestAuditPayload(request, {
                userId: user.id,
                actorId: actor && actor.id !== user.id ? actor.id : undefined,
                impersonation: Boolean(actor && actor.id !== user.id)
            }));
        }
        if (response.locals.authClaims?.jti) {
            revokedTokenIds.add(response.locals.authClaims.jti);
        }
        sendData(response, { message: '已退出登录，前端已清除本地登录凭证。' });
    });
    app.get('/api/integration/api-keys', requirePermissionOrRoleIds('api.view', ['system_admin']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const user = response.locals.user as AuthenticatedUser;
        const allowedPurposes = integrationPurposesForUser(user);
        const purpose = requestedIntegrationPurpose(request.query.purpose);
        if (request.query.purpose !== undefined && !purpose) {
            sendError(response, 422, 'API_KEY_PURPOSE_INVALID', '密钥用途只能是内部 AI 数据分析或对外 API。');
            return;
        }
        if (purpose && !allowedPurposes.includes(purpose)) {
            sendError(response, 403, 'INTEGRATION_PURPOSE_FORBIDDEN', '当前角色没有该集成模块的访问权限。');
            return;
        }
        const rows = await listIntegrationApiKeys(database, purpose ? [purpose] : allowedPurposes);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/integration/api-key-scopes', requirePermissionOrRoleIds('api.view', ['system_admin']), (_request, response) => {
        const user = response.locals.user as AuthenticatedUser;
        const grantable = new Set(grantableIntegrationApiKeyScopes(user));
        sendData(response, integrationApiKeyScopeDefinitions.map((scope) => ({
            id: scope.id,
            label: scope.label,
            description: scope.description,
            sensitive: scope.sensitive,
            requiresScopes: scope.requiresScopes ?? [],
            grantable: grantable.has(scope.id)
        })));
    });
    app.post('/api/integration/api-keys', requirePermissionOrRoleIds('api.manage', ['system_admin']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const user = response.locals.user as AuthenticatedUser;
        try {
            const purpose = requestedIntegrationPurpose((request.body as Record<string, unknown>).purpose ?? 'external_api');
            if (!purpose) {
                sendError(response, 422, 'API_KEY_PURPOSE_INVALID', '密钥用途只能是内部 AI 数据分析或对外 API。');
                return;
            }
            if (!integrationPurposesForUser(user).includes(purpose)) {
                sendError(response, 403, 'INTEGRATION_PURPOSE_FORBIDDEN', '当前角色没有该集成模块的管理权限。');
                return;
            }
            if (!recoverableApiKeyStorageReady) {
                sendError(response, 503, 'API_KEY_SECRET_STORAGE_NOT_CONFIGURED', '密钥存储尚未配置，请联系管理员配置后再创建凭证。');
                return;
            }
            const apiKey = await createIntegrationApiKey(
                database,
                request.body as Record<string, unknown>,
                { id: user.id, name: user.name },
                integrationCredentialsKey,
                grantableIntegrationApiKeyScopes(user)
            );
            await repositories.audit.record(user.name, '创建 API 密钥', apiKey.name, requestAuditPayload(request, {
                apiKeyId: apiKey.id,
                keyPrefix: apiKey.keyPrefix,
                scopes: apiKey.scopes,
                expiresAt: apiKey.expiresAt
            }));
            response.status(201);
            sendData(response, apiKey);
        }
        catch (error) {
            if (error instanceof IntegrationApiKeyError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    for (const operation of ['secret', 'secret/store'] as const) {
        app.post(`/api/integration/api-keys/:apiKeyId/${operation}`, requirePermissionOrRoleIds('api.view', ['system_admin']), async (request, response) => {
            response.set('Cache-Control', 'no-store');
            const database = requireDatabase(initialized.database, response);
            if (!database) return;
            const user = response.locals.user as AuthenticatedUser;
            if (isImpersonatedUser(response, user) || response.locals.authClaims?.impersonation === true) {
                sendError(response, 403, 'API_KEY_SECRET_IMPERSONATION_FORBIDDEN', '切换账号期间无法查看或补存密钥，请使用本人账号登录。');
                return;
            }
            try {
                const stored = operation === 'secret/store';
                if (stored && !recoverableApiKeyStorageReady) {
                    sendError(response, 503, 'API_KEY_SECRET_STORAGE_NOT_CONFIGURED', '密钥存储尚未配置，请联系管理员配置后再补存。');
                    return;
                }
                const credential = await accessOwnIntegrationApiKeySecret(database, request.params.apiKeyId, user.id,
                    integrationPurposesForUser(user), integrationCredentialsKey, stored ? request.body.secret ?? null : undefined);
                await repositories.audit.record(user.name, stored ? '补存本人 API 密钥' : '查看本人 API 密钥', credential.name,
                    requestAuditPayload(request, { apiKeyId: credential.id }));
                sendData(response, stored ? { id: credential.id, secretAvailable: true } : { secret: credential.secret });
            } catch (error) {
                if (error instanceof IntegrationApiKeyError) {
                    sendError(response, error.statusCode, error.code, error.publicMessage);
                    return;
                }
                throw error;
            }
        });
    }
    app.patch('/api/integration/api-keys/:apiKeyId/scopes', requirePermissionOrRoleIds('api.manage', ['system_admin']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const user = response.locals.user as AuthenticatedUser;
        try {
            const existing = (await listIntegrationApiKeys(database)).find((apiKey) => apiKey.id === request.params.apiKeyId);
            if (existing && !integrationPurposesForUser(user).includes(existing.purpose)) {
                sendError(response, 403, 'INTEGRATION_PURPOSE_FORBIDDEN', '当前角色没有该集成模块的管理权限。');
                return;
            }
            const updated = await updateIntegrationApiKeyScopes(
                database,
                request.params.apiKeyId,
                request.body as Record<string, unknown>,
                grantableIntegrationApiKeyScopes(user)
            );
            await repositories.audit.record(user.name, '修改 API 密钥权限', updated.apiKey.name, requestAuditPayload(request, {
                apiKeyId: updated.apiKey.id,
                keyPrefix: updated.apiKey.keyPrefix,
                previousScopes: updated.previousScopes,
                scopes: updated.apiKey.scopes
            }));
            sendData(response, updated.apiKey);
        }
        catch (error) {
            if (error instanceof IntegrationApiKeyError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.post('/api/integration/api-keys/:apiKeyId/revoke', requirePermissionOrRoleIds('api.manage', ['system_admin']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const user = response.locals.user as AuthenticatedUser;
        try {
            const existing = (await listIntegrationApiKeys(database)).find((apiKey) => apiKey.id === request.params.apiKeyId);
            if (existing && !integrationPurposesForUser(user).includes(existing.purpose)) {
                sendError(response, 403, 'INTEGRATION_PURPOSE_FORBIDDEN', '当前角色没有该集成模块的管理权限。');
                return;
            }
            const apiKey = await revokeIntegrationApiKey(database, request.params.apiKeyId, { id: user.id, name: user.name });
            await repositories.audit.record(user.name, '撤销 API 密钥', apiKey.name, requestAuditPayload(request, {
                apiKeyId: apiKey.id,
                keyPrefix: apiKey.keyPrefix
            }));
            sendData(response, apiKey);
        }
        catch (error) {
            if (error instanceof IntegrationApiKeyError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.delete('/api/integration/api-keys/:apiKeyId', requirePermissionOrRoleIds('api.manage', ['system_admin']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const user = response.locals.user as AuthenticatedUser;
        try {
            const existing = (await listIntegrationApiKeys(database)).find((apiKey) => apiKey.id === request.params.apiKeyId);
            if (existing && !integrationPurposesForUser(user).includes(existing.purpose)) {
                sendError(response, 403, 'INTEGRATION_PURPOSE_FORBIDDEN', '当前角色没有该集成模块的管理权限。');
                return;
            }
            const apiKey = await deleteIntegrationApiKey(database, request.params.apiKeyId, { id: user.id, name: user.name });
            await repositories.audit.record(user.name, '删除 API 密钥记录', apiKey.name, requestAuditPayload(request, {
                apiKeyId: apiKey.id,
                keyPrefix: apiKey.keyPrefix
            }));
            sendData(response, { id: apiKey.id });
        }
        catch (error) {
            if (error instanceof IntegrationApiKeyError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.get('/api/integration/api-access-logs', requirePermissionOrRoleIds('api.view', ['system_admin']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const user = response.locals.user as AuthenticatedUser;
        const allowedPurposes = integrationPurposesForUser(user);
        const purpose = requestedIntegrationPurpose(request.query.purpose);
        if (request.query.purpose !== undefined && !purpose) {
            sendError(response, 422, 'API_KEY_PURPOSE_INVALID', '密钥用途只能是内部 AI 数据分析或对外 API。');
            return;
        }
        if (purpose && !allowedPurposes.includes(purpose)) {
            sendError(response, 403, 'INTEGRATION_PURPOSE_FORBIDDEN', '当前角色没有该集成模块的访问权限。');
            return;
        }
        try {
            const page = await listIntegrationApiAccessLogPage(database, {
                page: request.query.page === undefined ? undefined : Number(request.query.page),
                pageSize: request.query.pageSize === undefined && request.query.limit === undefined
                    ? undefined
                    : Number(request.query.pageSize ?? request.query.limit),
                purposes: purpose ? [purpose] : allowedPurposes,
                snapshot: typeof request.query.snapshot === 'string'
                    ? request.query.snapshot
                    : request.query.snapshot === undefined ? undefined : '__invalid__'
            });
            sendData(response, page.rows, page.pagination);
        } catch (error) {
            if (error instanceof IntegrationApiKeyError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    const externalReadOperations: ExternalReadOperation[] = [{
        path: '/api/external/v1/sales-metrics',
        scope: SALES_METRICS_READ_SCOPE,
        scopeMessage: '该密钥没有读取销售指标的授权范围。',
        loader: getExternalSalesMetrics,
        isValidationError: (error): error is ExternalSalesMetricsError => error instanceof ExternalSalesMetricsError,
        requireSettledOutbound: true
    }];
    const registerExternalReadOperation = (
        path: string,
        scope: string | undefined,
        scopeMessage: string,
        loader: (database: StagingDatabase, query: Record<string, unknown>, scopes: readonly string[]) => Promise<unknown>,
        isValidationError: (error: unknown) => error is { code: string; publicMessage: string },
        requireSettledOutbound = false
    ) => {
        externalReadOperations.push({ path, scope, scopeMessage, loader, isValidationError, requireSettledOutbound });
    };
    registerExternalReadOperation(
        '/api/external/v1/capabilities',
        undefined,
        '该密钥没有读取 API 能力说明的授权范围。',
        async () => externalApiCapabilities(),
        (error): error is never => {
            void error;
            return false;
        }
    );
    registerExternalReadOperation(
        '/api/external/v1/users',
        USERS_READ_SCOPE,
        '该密钥没有读取用户列表的授权范围。',
        async (_database, query) => {
            const rows = (await repositories.users.listUsers()).map((user) => ({
                id: user.id,
                name: user.name,
                role: { id: user.roleId, label: user.roleLabel, status: user.roleStatus },
                status: user.status
            })).sort((left, right) => left.id.localeCompare(right.id));
            return paginateExternalPayload({ rows }, query);
        },
        (error): error is never => {
            void error;
            return false;
        }
    );
    registerExternalReadOperation(
        '/api/external/v1/products',
        PRODUCTS_READ_SCOPE,
        '该密钥没有读取产品档案的授权范围。',
        async (database, query) => {
            const rows = await database.database.prepare(`SELECT
                product_id AS id,
                product_code AS code,
                product_name AS name,
                data_json ->> 'brandName' AS brand,
                data_json ->> 'specification' AS specification,
                data_json ->> 'category' AS category,
                data_json ->> 'unit' AS unit,
                data_json ->> 'lifecycleStage' AS "lifecycleStage",
                data_json ->> 'productOwner' AS owner,
                status,
                updated_at AS "updatedAt"
              FROM products ORDER BY product_code`).all();
            return paginateExternalPayload({ rows }, query);
        },
        (error): error is never => {
            void error;
            return false;
        }
    );
    registerExternalReadOperation(
        '/api/external/v1/costs',
        COSTS_READ_SCOPE,
        '该密钥没有读取成本版本的授权范围。',
        async (database, query) => {
            const sourceRows = await database.database.prepare(`SELECT DISTINCT ON (products.product_id)
                products.product_id AS "productId",
                products.product_code AS "productCode",
                products.product_name AS "productName",
                product_cost_versions.data_json::text AS "latestCostVersionJson"
              FROM products
              INNER JOIN product_cost_versions ON product_cost_versions.product_id = products.product_id
              ORDER BY products.product_id, product_cost_versions.effective_from DESC, product_cost_versions.created_at DESC`).all() as Array<{
                productId: string;
                productCode: string;
                productName: string;
                latestCostVersionJson: string;
              }>;
            const rows = sourceRows.map((row) => ({
                product: { id: row.productId, code: row.productCode, name: row.productName },
                latestCostVersion: JSON.parse(row.latestCostVersionJson) as unknown
            }));
            return paginateExternalPayload({ rows, amountUnit: 'CNY' }, query);
        },
        (error): error is never => {
            void error;
            return false;
        }
    );
    registerExternalReadOperation(
        '/api/external/v1/goods',
        GOODS_READ_SCOPE,
        '该密钥没有读取货品档案的授权范围。',
        async (database, query) => {
            const rows = await database.database.prepare(`WITH all_goods AS (
                SELECT id, sales_unit_code, status, data_json FROM sales_units
                UNION ALL
                SELECT id, sales_unit_code, status, data_json FROM sales_units_optional
              )
              SELECT all_goods.id,
                     all_goods.sales_unit_code AS code,
                     COALESCE(NULLIF(all_goods.data_json ->> 'name', ''), all_goods.sales_unit_code) AS name,
                     all_goods.status,
                     COALESCE(
                       jsonb_agg(jsonb_build_object(
                         'productId', products.product_id,
                         'productCode', products.product_code,
                         'productName', products.product_name,
                         'quantity', sales_unit_components.quantity
                       ) ORDER BY products.product_code) FILTER (WHERE sales_unit_components.product_id IS NOT NULL),
                       '[]'::jsonb
                     ) AS components
              FROM all_goods
              LEFT JOIN sales_unit_components ON sales_unit_components.sales_unit_id = all_goods.id
              LEFT JOIN products ON products.product_id = sales_unit_components.product_id
              GROUP BY all_goods.id, all_goods.sales_unit_code, all_goods.status, all_goods.data_json
              ORDER BY all_goods.sales_unit_code`).all();
            return paginateExternalPayload({ rows, excludedFields: ['cost', 'price', 'profit', 'salesAmount'] }, query);
        },
        (error): error is never => {
            void error;
            return false;
        }
    );
    registerExternalReadOperation(
        '/api/external/v1/inventory',
        INVENTORY_READ_SCOPE,
        '该密钥没有读取库存与货值的授权范围。',
        async (database, query) => paginateExternalPayload(await getExternalInventory(database, query), { ...query, q: undefined }),
        (error): error is ExternalInventoryError => error instanceof ExternalInventoryError
    );
    registerExternalReadOperation(
        '/api/external/v1/goods-sales',
        GOODS_SALES_READ_SCOPE,
        '该密钥没有读取货品销售数据的授权范围。',
        getExternalGoodsSales,
        (error): error is ExternalGoodsSalesError => error instanceof ExternalGoodsSalesError,
        true
    );
    registerExternalReadOperation(
        '/api/external/v1/content-facts',
        CONTENT_READ_SCOPE,
        '该密钥没有读取内容数据的授权范围。',
        (database, query, scopes) => getExternalContentFacts(database, query, scopes.includes(CONTENT_METRICS_READ_SCOPE)),
        (error): error is ExternalContentError => error instanceof ExternalContentError || error instanceof ContentAnalysisError
    );
    registerExternalReadOperation(
        '/api/external/v1/content-entities',
        CONTENT_READ_SCOPE,
        '该密钥没有读取内容数据的授权范围。',
        (database, query, scopes) => getExternalContentEntities(database, query, scopes.includes(CONTENT_METRICS_READ_SCOPE)),
        (error): error is ExternalContentError => error instanceof ExternalContentError || error instanceof ContentAnalysisError
    );
    registerExternalReadOperation(
        '/api/external/v1/content-analytics',
        CONTENT_READ_SCOPE,
        '该密钥没有读取内容数据的授权范围。',
        (database, query, scopes) => getExternalContentAnalytics(database, query, scopes.includes(CONTENT_METRICS_READ_SCOPE)),
        (error): error is ExternalContentError => error instanceof ExternalContentError || error instanceof ContentAnalysisError
    );
    registerExternalReadOperation(
        '/api/external/v1/content-sources',
        CONTENT_READ_SCOPE,
        '该密钥没有读取内容数据的授权范围。',
        getExternalContentSources,
        (error): error is never => {
            void error;
            return false;
        }
    );
    const mcpHandler = createMcpHttpHandler({
        database: () => initialized.database,
        operations: [...externalReadOperations, ...createMcpReadOperations()],
        allowedOrigins: config.corsOrigin.split(',').map((origin) => origin.trim()).filter(Boolean),
        secret: externalApiSecret,
        sourceLimit: externalApiSourceRateLimitPerMinute,
        keyLimit: externalApiRateLimitPerMinute
    });
    app.post(EXTERNAL_MCP_PATH, mcpHandler);
    app.get(EXTERNAL_MCP_PATH, mcpHandler);
    app.delete(EXTERNAL_MCP_PATH, mcpHandler);
    // Retired read URLs never fall through to personnel authentication or data loaders.
    for (const operation of externalReadOperations) {
        app.all(operation.path, (_request, response) => {
            response.setHeader('Cache-Control', 'no-store');
            sendError(response, 410, 'EXTERNAL_HTTP_API_RETIRED',
                `对外 HTTP API 已停用，请使用 MCP：${EXTERNAL_MCP_PATH}，先 tools/list，再调用 cogentia_get_capabilities。`);
        });
    }
    app.get('/api/ai/status', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), (_request, response) => {
        sendData(response, {
            enabled: Boolean(aiAnalysisConfig.apiKey),
            model: aiAnalysisConfig.apiKey ? aiAnalysisConfig.model : null
        });
    });
    app.post('/api/ai/analyze', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const user = response.locals.user as AuthenticatedUser;
        const now = Date.now();
        const recent = (aiRequestWindows.get(user.id) ?? []).filter((timestamp) => now - timestamp < 60_000);
        if (recent.length >= aiAnalysisRateLimitPerMinute) {
            response.setHeader('Retry-After', '60');
            sendError(response, 429, 'AI_ANALYSIS_RATE_LIMITED', 'AI 分析请求过于频繁，请稍后重试。');
            return;
        }
        recent.push(now);
        aiRequestWindows.set(user.id, recent);
        try {
            sendData(response, await runBusinessAnalysis(
                database,
                aiAnalysisConfig,
                request.body as Record<string, unknown>,
                {
                    canViewOutbound: ['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view']
                        .some((permission) => hasApiPermission(response, permission)),
                    canViewAmounts: hasApiPermission(response, 'sales.view'),
                    fetchImpl: options.aiFetch
                }
            ));
        }
        catch (error) {
            if (error instanceof AiAnalysisError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.get('/api/integration/platforms', requirePermission('integration.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const rows = await listIntegrationPlatforms(database);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/integration/connectors', requirePermission('integration.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const rows = await listIntegrationConnectors(database);
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/integration/connectors', requirePermission('integration.manage'), async (request, response) => {
        if (!requireIntegrationWriteApi(response, integrationWritesEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            const connector = await createIntegrationConnector(database, request.body as Record<string, unknown>, operatorName(response));
            response.status(201);
            sendData(response, connector);
        }
        catch (error) {
            if (error instanceof IntegrationConnectorError) {
                sendError(response, error.status, error.code, error.message);
                return;
            }
            throw error;
        }
    });
    app.get('/api/integration/connectors/:connectorId/authorization', requirePermission('integration.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await getConnectorAuthorization(database, request.params.connectorId));
        }
        catch (error) {
            if (error instanceof IntegrationConnectorError) {
                sendError(response, error.status, error.code, error.message);
                return;
            }
            throw error;
        }
    });
    app.post('/api/integration/connectors/:connectorId/credentials', requirePermission('integration.credentials.manage'), async (request, response) => {
        if (!requireIntegrationWriteApi(response, integrationWritesEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await saveConnectorCredentials(
                database,
                request.params.connectorId,
                (request.body ?? {}) as Record<string, unknown>,
                operatorName(response),
                integrationCredentialsKey
            ));
        }
        catch (error) {
            if (error instanceof IntegrationConnectorError) {
                sendError(response, error.status, error.code, error.message);
                return;
            }
            throw error;
        }
    });
    app.post('/api/integration/connectors/:connectorId/setup-draft', requirePermission('integration.manage'), async (request, response) => {
        if (!requireIntegrationWriteApi(response, integrationWritesEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await saveConnectorSetupDraft(
                database,
                request.params.connectorId,
                (request.body ?? {}) as Record<string, unknown>,
                operatorName(response)
            ));
        }
        catch (error) {
            if (error instanceof IntegrationConnectorError) {
                sendError(response, error.status, error.code, error.message);
                return;
            }
            throw error;
        }
    });
    app.post('/api/integration/connectors/:connectorId/authorization/steps', requirePermission('integration.manage'), async (request, response) => {
        if (!requireIntegrationWriteApi(response, integrationWritesEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await updateConnectorAuthorizationStep(
                database,
                request.params.connectorId,
                (request.body ?? {}) as Record<string, unknown>,
                operatorName(response)
            ));
        }
        catch (error) {
            if (error instanceof IntegrationConnectorError) {
                sendError(response, error.status, error.code, error.message);
                return;
            }
            throw error;
        }
    });
    // 内容管理独立于集成中心：这里只消费已确认的手工报表导入与其事实投影，
    // 不表达平台授权、凭证、连接器或同步状态。
    const contentMetricsPermission = (response: Response) => ({ canViewMetrics: hasApiPermission(response, 'content.metrics.field.view') });
    const sendContentError = (error: unknown, response: Response) => {
        if (error instanceof ContentManagementError) {
            sendError(response, error.status, error.code, error.message);
            return true;
        }
        if (error instanceof ContentImportError) {
            sendError(response, error.status, error.code, error.message, error.details);
            return true;
        }
        if (error instanceof ContentAnalysisError) {
            sendError(response, error.status, error.code, error.message, error.details);
            return true;
        }
        if (error instanceof ContentObjectClassificationError) {
            sendError(response, error.status, error.code, error.message);
            return true;
        }
        if (error instanceof ContentProductWorkbenchError) {
            sendError(response, error.status, error.code, error.message);
            return true;
        }
        return false;
    };
    app.get('/api/content/filter-options', requirePermission('content.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        sendData(response, await listContentOptions(database));
    });
    app.get('/api/content/videos', requirePermission('content.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        const result = await listContentVideos(database, request.query as Record<string, unknown>, contentMetricsPermission(response));
        sendData(response, result.rows, {
            page: result.page,
            pageSize: result.pageSize,
            total: result.total,
            fieldAccess: { contentMetrics: result.permissions.canViewMetrics }
        });
    });
    app.get('/api/content/videos/:videoId', requirePermission('content.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try { sendData(response, await getContentVideo(database, request.params.videoId, contentMetricsPermission(response))); }
        catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.patch('/api/content/videos/:videoId', requirePermission('content.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const result = await updateContentVideo(database, request.params.videoId, (request.body ?? {}) as Record<string, unknown>, operatorName(response));
            await repositories.audit.record(operatorName(response), 'content.video.updated', request.params.videoId, requestAuditPayload(request, { fields: Object.keys((request.body ?? {}) as Record<string, unknown>).filter((key) => !/spend|payment|roi|raw/i.test(key)) }));
            sendData(response, result);
        } catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/dashboard', requirePermission('content.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try { sendData(response, await getContentDashboard(database, request.query as Record<string, unknown>, contentMetricsPermission(response))); }
        catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/analysis/catalog', requirePermission('content.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        sendData(response, await getContentAnalysisCatalog(database));
    });
    app.get('/api/content/analysis/facts', requirePermission('content.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try { sendData(response, await listContentAnalysisFacts(database, request.query as Record<string, unknown>, hasApiPermission(response, 'content.metrics.field.view'))); }
        catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/entities', requirePermission('content.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try { sendData(response, await listContentCanonicalEntities(database, request.query as Record<string, unknown>, hasApiPermission(response, 'content.metrics.field.view'))); }
        catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/analysis/summary', requirePermission('content.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try { sendData(response, await getContentAnalysisSummary(database, request.query as Record<string, unknown>, hasApiPermission(response, 'content.metrics.field.view'))); }
        catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/product-workbench', requirePermission('content.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try { sendData(response, await getContentProductWorkbench(database, request.query as Record<string, unknown>)); }
        catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.patch('/api/content/shop-product-maps', requirePermission('content.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const result = await updateContentShopProductMap(database, (request.body ?? {}) as Record<string, unknown>, operatorName(response));
            await repositories.audit.record(operatorName(response), 'content.shop-product-map.updated', result.shopProductId, requestAuditPayload(request, {
                shopProductId: result.shopProductId,
                productId: { before: result.productIdBefore, after: result.productId }
            }));
            sendData(response, {
                shopProductId: result.shopProductId,
                shopProductName: result.shopProductName,
                productId: result.productId,
                productName: result.productName,
                status: result.status
            });
        } catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.patch('/api/content/object-classifications', requirePermission('content.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const result = await updateContentObjectClassification(database, (request.body ?? {}) as Record<string, unknown>, operatorName(response));
            await repositories.audit.record(operatorName(response), 'content.object-classification.updated', `${result.objectKind}:${result.objectKey}`, requestAuditPayload(request, {
                objectKind: result.objectKind,
                objectKey: result.objectKey,
                productId: result.productId
            }));
            sendData(response, result);
        } catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/groups', requirePermission('content.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try { sendData(response, await getGroupAnalysis(database, request.query as Record<string, unknown>, contentMetricsPermission(response))); }
        catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/accounts', requirePermission('content.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        sendData(response, await listContentAccounts(database));
    });
    app.get('/api/content/account-groups', requirePermission('content.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        sendData(response, await listContentAccountGroups(database));
    });
    app.post('/api/content/account-groups', requirePermission('content.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const result = await createContentAccountGroup(database, (request.body ?? {}) as Record<string, unknown>, operatorName(response));
            await repositories.audit.record(operatorName(response), 'content.account-group.created', result.id, requestAuditPayload(request, { name: result.name, accountCount: result.accountIds.length }));
            sendData(response, result);
        } catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.patch('/api/content/account-groups/:groupId', requirePermission('content.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const result = await updateContentAccountGroup(database, request.params.groupId, (request.body ?? {}) as Record<string, unknown>, operatorName(response));
            await repositories.audit.record(operatorName(response), 'content.account-group.updated', result.id, requestAuditPayload(request, { fields: Object.keys((request.body ?? {}) as Record<string, unknown>) }));
            sendData(response, result);
        } catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/promotion-scenes', requirePermission('content.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        sendData(response, await listContentPromotionScenes(database));
    });
    app.post('/api/content/promotion-scenes', requirePermission('content.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const result = await createContentPromotionScene(database, (request.body ?? {}) as Record<string, unknown>);
            await repositories.audit.record(operatorName(response), 'content.promotion-scene.created', result.id, requestAuditPayload(request, { name: result.name }));
            sendData(response, result);
        } catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/labels', requirePermission('content.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        sendData(response, await listContentLabels(database));
    });
    app.post('/api/content/labels', requirePermission('content.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const result = await createContentLabel(database, (request.body ?? {}) as Record<string, unknown>);
            await repositories.audit.record(operatorName(response), 'content.label.created', result.id, requestAuditPayload(request, { name: result.name }));
            sendData(response, result);
        } catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/saved-views', requirePermission('content.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        const user = response.locals.user as AuthenticatedUser;
        sendData(response, await listContentSavedViews(database, user.id));
    });
    app.post('/api/content/saved-views', requirePermission('content.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const user = response.locals.user as AuthenticatedUser;
            const result = await createContentSavedView(database, user.id, (request.body ?? {}) as Record<string, unknown>);
            await repositories.audit.record(operatorName(response), 'content.saved-view.created', result.id, requestAuditPayload(request, { name: result.name, viewKind: result.viewKind }));
            sendData(response, result);
        } catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.get('/api/content/imports/summary', requirePermission('content.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        sendData(response, await getContentImportSummary(database));
    });
    app.get('/api/content/imports', requirePermission('content.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        sendData(response, await listContentImportBatches(database, request.query.limit));
    });
    const contentImportRawBody = express.raw({ type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'], limit: '20mb' });
    const contentImportFileBody: RequestHandler = (request, response, next) => contentImportRawBody(request, response, (error?: unknown) => {
        if (!error) { next(); return; }
        const database = initialized.database;
        const sourceFilename = request.query.sourceFilename ?? request.header('x-source-filename');
        const code = (error as { status?: number; type?: string }).status === 413 || (error as { type?: string }).type === 'entity.too.large'
            ? 'CONTENT_IMPORT_UPLOAD_TOO_LARGE' as const
            : 'CONTENT_IMPORT_UPLOAD_INVALID' as const;
        if (!database) { next(error); return; }
        void recordContentImportTransportFailure(database, sourceFilename, operatorName(response), response.locals.requestId, code)
            .catch(() => undefined)
            .finally(() => next(error));
    });
    app.post('/api/content/imports/check-file', requirePermission('content.sync.manage'), contentImportFileBody, async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const result = await checkContentImportFile(database, Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0), request.query.sourceFilename ?? request.header('x-source-filename'), operatorName(response), request.query.reportType);
            response.status(201);
            sendData(response, result);
        } catch (error) {
            if (sendContentError(error, response)) return;
            // Only parser-originated workbook faults are client errors. Do not turn a
            // database outage or an unexpected programming error into a misleading 422.
            if (error instanceof Error && (error.message.startsWith('XLSX ') || error.message === 'INVALID_XLSX_ZIP')) {
                sendError(response, 422, 'CONTENT_IMPORT_XLSX_INVALID', error.message === 'INVALID_XLSX_ZIP' ? 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。' : error.message);
                return;
            }
            throw error;
        }
    });
    app.post('/api/content/imports/:batchId/confirm', requirePermission('content.sync.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response); if (!database) return;
        try {
            const result = await confirmContentImport(database, request.params.batchId, (request.body ?? {}) as Record<string, unknown>, operatorName(response));
            await repositories.audit.record(operatorName(response), 'content.import.confirmed', result.id, requestAuditPayload(request, {
                transport: result.transport, originPlatform: result.originPlatform, reportType: result.reportType, storageStage: result.storageStage,
                acceptedRows: result.acceptedRows, rejectedRows: result.rejectedRows
            }));
            sendData(response, result);
        } catch (error) { if (!sendContentError(error, response)) throw error; }
    });
    app.use(['/api/products', '/api/products-readiness', '/api/product-catalog'], requireProductCenterRole);
    app.get('/api/products', requirePermission('product.view'), async (_request, response) => {
        const rows = await repositories.products.listProducts();
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/products/list-projection', requirePermission('product.view'), async (_request, response) => {
        const rows = (await repositories.products.listProductListProjections()).map((row) => sanitizeProductListProjection(
            row,
            canViewProductCost(response),
            canViewProductPrice(response)
        ));
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/sales-data/readiness', requirePermission('salesData.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const count = async (sql: string) => Number((await database.database.prepare(sql).get() as {
            count: number;
        }).count);
        sendData(response, {
            platformOrders: await count(`SELECT COUNT(*) AS count FROM (
        SELECT platform, shop_id, COALESCE(normalized_order_no, order_no) AS order_identity FROM platform_orders AS current
        WHERE source_version = (
          SELECT MAX(candidate.source_version) FROM platform_orders AS candidate
          WHERE candidate.platform = current.platform AND candidate.shop_id = current.shop_id
            AND COALESCE(candidate.normalized_order_no, candidate.order_no) = COALESCE(current.normalized_order_no, current.order_no)
        ) AND status NOT IN ('archived', 'superseded')
        GROUP BY platform, shop_id, order_identity
      )`),
            stagedOrders: await count(`SELECT COUNT(*) AS count FROM (
        SELECT platform, shop_id, COALESCE(normalized_order_no, order_no) AS order_identity FROM staged_sales_orders
        WHERE status NOT IN ('archived', 'superseded')
        GROUP BY platform, shop_id, order_identity
      )`),
            postedOrders: await count(`SELECT COUNT(*) AS count FROM (
        SELECT staged.platform, staged.shop_id, COALESCE(staged.normalized_order_no, staged.order_no) AS order_identity
        FROM posted_sales_lines AS posted
        JOIN staged_sales_orders AS staged ON staged.id = posted.staged_order_id
        WHERE posted.status = 'active'
        GROUP BY staged.platform, staged.shop_id, order_identity
      )`),
            blockingExceptions: await count(`SELECT COUNT(*) AS count FROM (
        SELECT exception_type, order_key FROM sales_data_exceptions
        WHERE severity = 'blocking' AND status NOT IN ('resolved', 'archived')
        GROUP BY exception_type, order_key
      )`)
        });
    });
    app.get('/api/refund-workbench/summary', requirePermission('salesData.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const canViewAmounts = hasApiPermission(response, 'salesRefund.manage') || hasApiPermission(response, 'quote.field.view');
        sendData(response, await getRefundWorkbenchSummary(database, request.query, canViewAmounts));
    });
    app.get('/api/refund-workbench/orders', requirePermission('salesData.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const canViewAmounts = hasApiPermission(response, 'salesRefund.manage') || hasApiPermission(response, 'quote.field.view');
        const result = await listRefundWorkbenchOrders(database, request.query, canViewAmounts);
        sendData(response, result.rows, { total: result.total, page: result.page, pageSize: result.pageSize });
    });
    app.get('/api/refund-workbench/orders/:orderId', requirePermission('salesData.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            const canViewAmounts = hasApiPermission(response, 'salesRefund.manage') || hasApiPermission(response, 'quote.field.view');
            sendData(response, await getRefundWorkbenchOrder(database, request.params.orderId, canViewAmounts));
        }
        catch (error) {
            if (error instanceof SalesRefundError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.post('/api/sales-refund-records', requirePermission('salesRefund.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await createRefundDraft(database, request.body, {
                id: (response.locals.user as AuthenticatedUser | undefined)?.id,
                name: operatorName(response)
            }));
        }
        catch (error) {
            if (error instanceof SalesRefundError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.patch('/api/sales-refund-records/:id', requirePermission('salesRefund.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await updateRefundDraft(database, request.params.id, request.body, {
                id: (response.locals.user as AuthenticatedUser | undefined)?.id,
                name: operatorName(response)
            }));
        }
        catch (error) {
            if (error instanceof SalesRefundError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.post('/api/sales-refund-records/:id/submit', requirePermission('salesRefund.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await submitRefundDraft(database, request.params.id, {
                id: (response.locals.user as AuthenticatedUser | undefined)?.id,
                name: operatorName(response)
            }));
        }
        catch (error) {
            if (error instanceof SalesRefundError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.post('/api/sales-refund-records/:id/confirm', requirePermission('salesRefund.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await confirmRefundRecord(database, request.params.id, request.body, {
                id: (response.locals.user as AuthenticatedUser | undefined)?.id,
                name: operatorName(response)
            }));
        }
        catch (error) {
            if (error instanceof SalesRefundError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.post('/api/sales-refund-adjustments/:id/approve', requirePermission('salesRefund.approve'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await approveRefundAdjustment(database, request.params.id, request.body, {
                id: (response.locals.user as AuthenticatedUser | undefined)?.id,
                name: operatorName(response)
            }));
        }
        catch (error) {
            if (error instanceof SalesRefundError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.post('/api/sales-refund-records/:id/reverse', requirePermission('salesRefund.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await reverseRefundRecord(database, request.params.id, request.body, {
                id: (response.locals.user as AuthenticatedUser | undefined)?.id,
                name: operatorName(response)
            }));
        }
        catch (error) {
            if (error instanceof SalesRefundError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.post('/api/sales-refund-records/:id/correct', requirePermission('salesRefund.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await correctRefundRecord(database, request.params.id, request.body, {
                id: (response.locals.user as AuthenticatedUser | undefined)?.id,
                name: operatorName(response)
            }));
        }
        catch (error) {
            if (error instanceof SalesRefundError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.get('/api/sales-exceptions', requirePermission('salesData.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const canViewAmounts = hasApiPermission(response, 'salesData.import') && hasApiPermission(response, 'quote.field.view');
        const result = await listSalesExceptions(database, request.query, canViewAmounts);
        response.json({
            data: result.rows,
            meta: { requestId: response.locals.requestId, total: result.total, page: result.page, pageSize: result.pageSize },
            summary: result.summary
        });
    });
    app.get('/api/sales-exceptions/filter-options', requirePermission('salesData.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        sendData(response, await listSalesExceptionFilterOptions(database, hasApiPermission(response, 'quote.field.view')));
    });
    app.get('/api/sales-exceptions/:id', requirePermission('salesData.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            const canViewAmounts = hasApiPermission(response, 'salesData.import') && hasApiPermission(response, 'quote.field.view');
            sendData(response, await getSalesException(database, request.params.id, canViewAmounts));
        }
        catch (error) {
            if (error instanceof SalesExceptionError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.post('/api/sales-exceptions/:id/recalculate', requirePermission('salesData.import'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            const actor = {
                name: operatorName(response),
                id: (response.locals.user as AuthenticatedUser | undefined)?.id,
                auditAction: '重新计算销售异常' as const
            };
            const canViewAmounts = hasApiPermission(response, 'quote.field.view');
            sendData(response, await recalculateSalesException(database, request.params.id, actor, canViewAmounts));
        }
        catch (error) {
            if (error instanceof SalesExceptionError || error instanceof SalesReconciliationError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.get('/api/sales-data/reconciliation', requirePermission('salesData.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const canViewAmounts = hasApiPermission(response, 'salesData.import') && hasApiPermission(response, 'quote.field.view');
        const rows = await listSalesReconciliationOrders(database, canViewAmounts);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/sales-data/reconciliation/history', requirePermission('salesData.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const canViewAmounts = hasApiPermission(response, 'salesData.import') && hasApiPermission(response, 'quote.field.view');
        const rows = await listSalesReconciliationHistory(database, canViewAmounts);
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/sales-data/reconciliation/recalculate', requirePermission('salesData.import'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const body = (request.body ?? {}) as Record<string, unknown>;
        const key = { platform: text(body.platform), shopId: text(body.shopId), orderNo: text(body.orderNo) };
        if (!key.platform || !key.shopId || !key.orderNo) {
            sendError(response, 400, 'SALES_RECONCILIATION_KEY_REQUIRED', '平台、店铺和平台订单号不能为空。');
            return;
        }
        const actor = {
            name: operatorName(response),
            id: (response.locals.user as AuthenticatedUser | undefined)?.id,
            auditAction: '重新计算经销商销售订单' as const
        };
        try {
            const canViewAmounts = hasApiPermission(response, 'quote.field.view');
            sendData(response, sanitizeSalesReconciliationOrder(await reconcileSalesOrder(database, key, actor), canViewAmounts));
        }
        catch (error) {
            if (error instanceof SalesReconciliationError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
    });
    app.get('/api/platform-order-import/batches', requirePermission('salesData.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const canViewSource = hasApiPermission(response, 'salesData.import');
        const rows = (await listPlatformOrderBatches(database)).map((row) => canViewSource ? row : { ...row, sourceFilename: undefined, sourceMasked: true });
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/platform-order-import/order', requirePermission('salesData.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const platform = text(request.query.platform);
        const shopId = text(request.query.shopId);
        const orderNo = text(request.query.orderNo);
        if (!platform || !shopId || !orderNo) {
            sendError(response, 400, 'PLATFORM_ORDER_KEY_REQUIRED', '平台、店铺和平台订单号不能为空。');
            return;
        }
        const canViewSensitive = hasApiPermission(response, 'salesData.import') && hasApiPermission(response, 'quote.field.view');
        const order = await getPlatformOrder(database, { platform, shopId, orderNo }, canViewSensitive);
        if (!order) {
            sendError(response, 404, 'PLATFORM_ORDER_NOT_FOUND', '平台订单不存在。');
            return;
        }
        sendData(response, order);
    });
    app.post('/api/platform-order-import/check-file', requirePermission('salesData.import'), express.raw({ type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'], limit: '20mb' }), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
            sendError(response, 400, 'PLATFORM_ORDER_IMPORT_FILE_REQUIRED', '请上传 xlsx 文件。');
            return;
        }
        let rows;
        try {
            rows = parsePlatformOrderWorkbookBuffer(request.body);
        }
        catch (error) {
            const message = error instanceof Error && error.message.startsWith('XLSX ')
                ? error.message
                : 'XLSX 文件读取失败，请确认文件包含“平台订单”工作表。';
            sendError(response, 422, 'PLATFORM_ORDER_IMPORT_XLSX_INVALID', message);
            return;
        }
        try {
            const checked = await checkPlatformOrderImport(database, rows, {
                platform: request.query.platform ?? request.header('x-platform'),
                shopId: request.query.shopId ?? request.header('x-shop-id'),
                settlementMonth: request.query.settlementMonth ?? request.header('x-settlement-month'),
                amountField: request.query.amountField ?? request.header('x-amount-field')
            }, { name: operatorName(response) }, request.query.sourceFilename ?? request.header('x-source-filename'));
            response.status(201);
            sendData(response, checked);
        }
        catch (error) {
            if (!sendPlatformOrderImportError(response, error))
                throw error;
        }
    });
    app.post('/api/platform-order-import/:batchId/confirm', requirePermission('salesData.import'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            const actor = { name: operatorName(response), id: (response.locals.user as AuthenticatedUser | undefined)?.id };
            const confirmed = await confirmPlatformOrderImport(database, request.params.batchId, actor);
            await reaggregateAffectedOrders(database, {
                type: 'platform_orders',
                platform: confirmed.platform,
                shopId: confirmed.shopId,
                orderNos: confirmed.rows.map((row) => row.orderNo)
            }, actor);
            sendData(response, confirmed);
        }
        catch (error) {
            if (!sendPlatformOrderImportError(response, error))
                throw error;
        }
    });
    app.post('/api/products/import-workbook', async (request, response) => {
        const user = response.locals.user as AuthenticatedUser | undefined;
        if (!user) {
            sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再导入产品资料。');
            return;
        }
        if (user.passwordResetRequired) {
            sendError(response, 403, 'PASSWORD_RESET_REQUIRED', '请先修改初始密码后再访问业务接口。');
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        let plan: Awaited<ReturnType<typeof productImportPlan>>;
        try {
            plan = productImportPlan(request.body);
            if (importPlanRowCount(plan) > 1000) {
                sendError(response, 400, 'PRODUCT_IMPORT_TOO_LARGE', '单次产品导入最多支持 1000 行。');
                return;
            }
            const missingPermissions = importPermissionDetails(response, importPermissions(plan));
            if (missingPermissions.length > 0) {
                sendError(response, 403, 'PRODUCT_IMPORT_PERMISSION_DENIED', '导入包含当前账号无权限维护的 sheet。', missingPermissions);
                return;
            }
            const validationDetails = [
                ...collectNumberValidationDetails(plan.costVersionsToCreate, costVersionNumberKeys, {
                    sheet: '成本体系',
                    label: '成本',
                    rangeMessage: '成本数字不能小于 0。'
                }),
                ...collectNumberValidationDetails(plan.priceVersionsToCreate, priceVersionNumberKeys, {
                    sheet: '价格体系',
                    label: '价格',
                    rangeMessage: '价格数字不能小于 0，折扣比例必须在 0 到 1 之间。',
                    ratioKeys: ['expectedDealRate']
                })
            ];
            if (validationDetails.length > 0) {
                sendError(response, 400, 'PRODUCT_IMPORT_VALIDATION_FAILED', '产品导入校验失败，已全部回滚。', validationDetails);
                return;
            }
        }
        catch (error) {
            if (error instanceof ProductImportValidationError) {
                sendError(response, 400, 'PRODUCT_IMPORT_VALIDATION_FAILED', '产品导入校验失败，已全部回滚。', error.details);
                return;
            }
            throw error;
        }
        const counts = {
            catalogOptionsCreated: 0,
            catalogOptionsUpdated: 0,
            productsCreated: 0,
            productsUpdated: 0,
            costVersionsCreated: 0,
            priceVersionsCreated: 0,
            skippedProductRows: plan.skippedProductRows,
            skippedFinancialRows: plan.skippedFinancialRows
        };
        const productIdsByCode = productCodeLookup(await repositories.products.listProducts());
        try {
            await database.transaction(async () => {
            // One import-scoped advisory lock serializes cross-sheet lookup/create/update decisions.
            await database.query("SELECT pg_advisory_xact_lock(hashtextextended('product-import', 0))");
            for (const operation of plan.catalogOptionsToUpdate) {
                const kind = importCatalogKind(operation);
                const optionId = text(operation.optionId);
                if (!kind || !optionId) {
                    throw new ProductImportValidationError([{ ...importSource(operation.source), reason: '目录项更新缺少合法 kind 或 optionId。' }]);
                }
                const option = await repositories.productCatalog.updateOption(kind, optionId, importInput(operation), operatorName(response));
                if (!option) {
                    throw new ProductImportValidationError([{ ...importSource(operation.source), reason: '目录项不存在，无法更新。' }]);
                }
                counts.catalogOptionsUpdated += 1;
            }
            for (const operation of plan.catalogOptionsToCreate) {
                const kind = importCatalogKind(operation);
                if (!kind) {
                    throw new ProductImportValidationError([{ ...importSource(operation.source), reason: '目录类型不合法。' }]);
                }
                const input = importInput(operation);
                const existing = await findCatalogOptionByCode(repositories, kind, text(input.code));
                await repositories.productCatalog.createOption(kind, input, operatorName(response));
                if (existing) {
                    counts.catalogOptionsUpdated += 1;
                }
                else {
                    counts.catalogOptionsCreated += 1;
                }
            }
            for (const operation of plan.productsToCreate) {
                try {
                    const product = await repositories.products.createProduct(importInput(operation), operatorName(response));
                    markProductCodeLookup(productIdsByCode, product);
                    counts.productsCreated += 1;
                }
                catch (error) {
                    throw new ProductImportValidationError([importFailureFromRepositoryError(error, operation, '产品资料')]);
                }
            }
            for (const operation of plan.productsToUpdate) {
                try {
                    const productId = text(operation.productId);
                    const product = productId ? await repositories.products.updateProduct(productId, importInput(operation), operatorName(response)) : undefined;
                    if (!product) {
                        throw new Error('产品不存在，无法更新。');
                    }
                    markProductCodeLookup(productIdsByCode, product);
                    counts.productsUpdated += 1;
                }
                catch (error) {
                    throw new ProductImportValidationError([importFailureFromRepositoryError(error, operation, '产品资料')]);
                }
            }
            for (const operation of plan.costVersionsToCreate) {
                const input = importInput(operation);
                const productId = financialImportProductId(operation, input, productIdsByCode, '成本体系');
                if (!productId) {
                    throw new ProductImportValidationError([{ ...importSource(operation.source, { sheet: '成本体系' }), reason: '产品编码未匹配到可维护产品。' }]);
                }
                try {
                    const version = await repositories.products.addCostVersion(productId, input, operatorName(response));
                    if (!version) {
                        throw new Error('产品不存在，无法新增成本版本。');
                    }
                    counts.costVersionsCreated += 1;
                }
                catch (error) {
                    throw new ProductImportValidationError([importFailureFromRepositoryError(error, operation, '成本体系')]);
                }
            }
            for (const operation of plan.priceVersionsToCreate) {
                const input = importInput(operation);
                const productId = financialImportProductId(operation, input, productIdsByCode, '价格体系');
                if (!productId) {
                    throw new ProductImportValidationError([{ ...importSource(operation.source, { sheet: '价格体系' }), reason: '产品编码未匹配到可维护产品。' }]);
                }
                try {
                    const version = await repositories.products.addPriceVersion(productId, input, operatorName(response));
                    if (!version) {
                        throw new Error('产品不存在，无法新增价格版本。');
                    }
                    counts.priceVersionsCreated += 1;
                }
                catch (error) {
                    throw new ProductImportValidationError([importFailureFromRepositoryError(error, operation, '价格体系')]);
                }
            }
            });
        }
        catch (error) {
            if (error instanceof ProductImportValidationError) {
                sendError(response, 400, 'PRODUCT_IMPORT_VALIDATION_FAILED', '产品导入校验失败，已全部回滚。', error.details);
                return;
            }
            throw error;
        }
        response.status(201);
        sendData(response, { counts });
    });
    app.get('/api/product-catalog/options', requirePermission('product.view'), async (_request, response) => {
        sendData(response, await repositories.productCatalog.listOptions());
    });
    app.post('/api/product-catalog/:kind', requirePermission('product.edit'), async (request, response) => {
        const kind = productCatalogKind(request.params.kind);
        if (!kind) {
            sendError(response, 400, 'INVALID_CATALOG_KIND', '目录类型必须是 brands、categories、specifications 或 lifecycleStages。');
            return;
        }
        const option = await repositories.productCatalog.createOption(kind, request.body as Record<string, unknown>, operatorName(response));
        response.status(201);
        sendData(response, option);
    });
    app.patch('/api/product-catalog/:kind/:optionId', requirePermission('product.edit'), async (request, response) => {
        const kind = productCatalogKind(request.params.kind);
        if (!kind) {
            sendError(response, 400, 'INVALID_CATALOG_KIND', '目录类型必须是 brands、categories、specifications 或 lifecycleStages。');
            return;
        }
        const option = await repositories.productCatalog.updateOption(kind, request.params.optionId, request.body as Record<string, unknown>, operatorName(response));
        if (!option) {
            sendError(response, 404, 'NOT_FOUND', '目录项不存在。');
            return;
        }
        sendData(response, option);
    });
    app.delete('/api/product-catalog/:kind/:optionId', requirePermission('product.edit'), async (request, response) => {
        const kind = productCatalogKind(request.params.kind);
        if (!kind) {
            sendError(response, 400, 'INVALID_CATALOG_KIND', '目录类型必须是 brands、categories、specifications 或 lifecycleStages。');
            return;
        }
        const option = await repositories.productCatalog.deleteOption(kind, request.params.optionId, operatorName(response));
        if (!option) {
            sendError(response, 404, 'NOT_FOUND', '目录项不存在。');
            return;
        }
        sendData(response, option);
    });
    app.get('/api/platform-shops', requireAnyPermission(['sales.view', 'salesData.view', 'outbound.view', 'inventory.view', 'platformShop.manage', 'inventory.manage']), async (_request, response) => {
        const rows = await repositories.platformShops.listShops();
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/platform-shops/:shopId/dealer-prices', requirePermission('salesData.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const shop = await (await repositories.platformShops.listShops()).find((row) => row.id === request.params.shopId);
        if (!shop) {
            sendError(response, 404, 'DEALER_PRICE_SHOP_NOT_FOUND', '店铺不存在。');
            return;
        }
        const canViewPrice = hasApiPermission(response, 'dealerPrice.manage') || hasApiPermission(response, 'quote.field.view');
        const rows = (await listDealerPrices(database, request.params.shopId)).map((row) => sanitizeDealerPrice(row, canViewPrice));
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/platform-shops/:shopId/dealer-prices', requirePermission('dealerPrice.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            const record = await createDealerPriceVersion(database, { ...(request.body as Record<string, unknown>), shopId: request.params.shopId } as CreateDealerPriceInput, { name: operatorName(response) });
            response.status(201);
            sendData(response, record);
        }
        catch (error) {
            if (!sendDealerPriceError(response, error))
                throw error;
        }
    });
    app.post('/api/dealer-prices/:priceId/archive', requirePermission('dealerPrice.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await archiveDealerPriceVersion(database, request.params.priceId, (request.body as Record<string, unknown> | undefined)?.reason, {
                name: operatorName(response)
            }));
        }
        catch (error) {
            if (!sendDealerPriceError(response, error))
                throw error;
        }
    });
    app.post('/api/dealer-price-import/check-file', requirePermission('dealerPrice.manage'), express.raw({ type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'], limit: '20mb' }), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const shopId = text(request.query.shopId ?? request.header('x-shop-id'));
        if (!shopId) {
            sendError(response, 400, 'DEALER_PRICE_SHOP_REQUIRED', '店铺不能为空。');
            return;
        }
        if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
            sendError(response, 400, 'DEALER_PRICE_IMPORT_FILE_REQUIRED', '请上传 xlsx 文件。');
            return;
        }
        let rows;
        try {
            rows = parseDealerPriceWorkbookBuffer(request.body);
        }
        catch (error) {
            const message = error instanceof Error && error.message.startsWith('XLSX ')
                ? error.message
                : 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。';
            sendError(response, 422, 'DEALER_PRICE_IMPORT_XLSX_INVALID', message);
            return;
        }
        try {
            const checked = await checkDealerPriceImport(database, rows, shopId, { name: operatorName(response) }, request.query.sourceFilename ?? request.header('x-source-filename'));
            response.status(201);
            sendData(response, checked);
        }
        catch (error) {
            if (!sendDealerPriceError(response, error))
                throw error;
        }
    });
    app.post('/api/dealer-price-import/:batchId/confirm', requirePermission('dealerPrice.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled))
            return;
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        try {
            sendData(response, await confirmDealerPriceImport(database, request.params.batchId, { name: operatorName(response) }));
        }
        catch (error) {
            if (!sendDealerPriceError(response, error))
                throw error;
        }
    });
    app.get('/api/platform-shops/owner-options', requirePermission('platformShop.manage'), async (_request, response) => {
        const rows = await (await (await repositories.users
            .listUsers()).filter((user) => user.status === '启用' && user.roleStatus === '启用' && user.roleId === 'ecommerce_manager')).map((user) => ({ id: user.id, name: user.name, role: user.roleLabel, status: user.status }));
        sendData(response, rows, { total: rows.length });
    });
    app.patch('/api/platform-shops/:shopId/settlement-type', requireAnyPermission(['platformShop.manage', 'dealerPrice.manage']), async (request, response) => {
        const shopType = text((request.body as Record<string, unknown> | undefined)?.shopType);
        if (!confirmedPlatformShopTypes.has(shopType)) {
            sendInvalidConfirmedPlatformShopType(response);
            return;
        }
        const shop = await repositories.platformShops.updateShopSettlementType(request.params.shopId, shopType as PlatformShopType, operatorName(response));
        if (!shop) {
            sendError(response, 404, 'NOT_FOUND', '店铺不存在。');
            return;
        }
        sendData(response, shop);
    });
    app.get('/api/warehouse-sales-rules', requirePermission('salesData.view'), async (_request, response) => {
        const rows = await repositories.warehouseSalesRules.listRules();
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/warehouse-sales-rules', requirePermission('dealerPrice.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        try {
            const rule = await repositories.warehouseSalesRules.createRule(request.body as Record<string, unknown>, operatorName(response));
            response.status(201);
            sendData(response, rule);
        }
        catch (error) {
            if (!sendWarehouseSalesRuleError(response, error)) {
                throw error;
            }
        }
    });
    app.patch('/api/warehouse-sales-rules', requirePermission('dealerPrice.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const input = request.body as Record<string, unknown>;
        const ruleId = text(input?.ruleId ?? input?.id);
        if (!ruleId) {
            sendError(response, 400, 'WAREHOUSE_SALES_RULE_ID_REQUIRED', '更新仓库销售规则时必须提供 ruleId。');
            return;
        }
        try {
            const rule = await repositories.warehouseSalesRules.updateRule(ruleId, input, operatorName(response));
            if (!rule) {
                sendError(response, 404, 'WAREHOUSE_SALES_RULE_NOT_FOUND', '仓库销售规则不存在。');
                return;
            }
            sendData(response, rule);
        }
        catch (error) {
            if (!sendWarehouseSalesRuleError(response, error)) {
                throw error;
            }
        }
    });
    app.patch('/api/warehouse-sales-rules/:ruleId', requirePermission('dealerPrice.manage'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        try {
            const rule = await repositories.warehouseSalesRules.updateRule(request.params.ruleId, request.body as Record<string, unknown>, operatorName(response));
            if (!rule) {
                sendError(response, 404, 'WAREHOUSE_SALES_RULE_NOT_FOUND', '仓库销售规则不存在。');
                return;
            }
            sendData(response, rule);
        }
        catch (error) {
            if (!sendWarehouseSalesRuleError(response, error)) {
                throw error;
            }
        }
    });
    app.post('/api/platform-shops', requirePermission('platformShop.manage'), async (request, response) => {
        const input = request.body as Record<string, unknown> | undefined;
        const hasShopType = hasOwnBodyField(input, 'shopType');
        const shopType = text(input?.shopType);
        if (!hasShopType) {
            sendError(response, 400, 'PLATFORM_SHOP_TYPE_REQUIRED', '新建店铺必须选择自营店铺或经销商店铺。');
            return;
        }
        if (!confirmedPlatformShopTypes.has(shopType)) {
            sendInvalidConfirmedPlatformShopType(response);
            return;
        }
        if (!hasValidPlatformShopCategory(request.body)) {
            sendError(response, 400, 'INVALID_PLATFORM_SHOP_PAYLOAD', '店铺类别必须是自营或渠道。');
            return;
        }
        if (hasShopType && hasOwnBodyField(input, 'category') && text(input?.category) !== platformShopCategoryForType(shopType)) {
            sendError(response, 400, 'PLATFORM_SHOP_SETTLEMENT_MISMATCH', '店铺类别与确认后的店铺类型不一致。');
            return;
        }
        if (request.body && typeof request.body === 'object' && 'skuMappings' in request.body && !hasAllFiniteBodyNumbers(request.body, ['skuMappings'])) {
            sendError(response, 400, 'INVALID_PLATFORM_SHOP_PAYLOAD', '货品映射数必须是有效数字；空字段不会按 0 保存。');
            return;
        }
        if (!text((request.body as Record<string, unknown> | undefined)?.shop)) {
            sendError(response, 400, 'INVALID_PLATFORM_SHOP_PAYLOAD', '店铺名称不能为空。');
            return;
        }
        try {
            const result = await repositories.platformShops.createShop(request.body as Record<string, unknown>, operatorName(response));
            if (result.status === 'duplicate') {
                sendError(response, 409, 'PLATFORM_SHOP_DUPLICATE_NAME', '已存在多个同名店铺，请先整理店铺档案后再匹配。', {
                    shops: result.conflicts.map((shop) => ({ id: shop.id, shopCode: shop.shopCode, shop: shop.shop, platform: shop.platform, channel: shop.channel }))
                });
                return;
            }
            response.status(result.status === 'created' ? 201 : 200);
            sendData(response, result.shop);
        }
        catch (error) {
            if (error instanceof Error && error.message === 'INVALID_PLATFORM_SHOP_OWNER') {
                sendError(response, 400, 'INVALID_PLATFORM_SHOP_OWNER', '店铺负责人必须是启用的电商经理。');
                return;
            }
            if (error instanceof Error && error.message === 'PLATFORM_SHOP_DUPLICATE_NAME') {
                sendError(response, 409, 'PLATFORM_SHOP_DUPLICATE_NAME', '已存在同名启用店铺，请刷新店铺档案后重试。');
                return;
            }
            if (isUniqueViolation(error)) {
                sendError(response, 409, 'PLATFORM_SHOP_DUPLICATE', '店铺编码已存在，请更换后再保存。');
                return;
            }
            throw error;
        }
    });
    app.get('/api/platform-shop-aliases', requireAnyPermission(['sales.view', 'salesData.view', 'outbound.view', 'inventory.view', 'platformShop.manage', 'inventory.manage']), async (_request, response) => {
        const rows = await repositories.platformShops.listShopAliases();
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/platform-shop-aliases', requireAnyPermission(['platformShop.manage', 'inventory.manage']), async (request, response) => {
        const result = await repositories.platformShops.createShopAlias(request.body as {
            shopId?: unknown;
            rawShopName?: unknown;
        }, operatorName(response));
        if (result.status === 'raw_shop_name_required') {
            sendError(response, 400, 'INVALID_SHOP_ALIAS_PAYLOAD', '原始店铺名不能为空。');
            return;
        }
        if (result.status === 'shop_not_found') {
            sendError(response, 404, 'SHOP_ALIAS_TARGET_NOT_FOUND', '规范店铺不存在。');
            return;
        }
        if (result.status === 'shop_archived') {
            sendError(response, 409, 'SHOP_ALIAS_TARGET_ARCHIVED', '规范店铺已归档，不能新增别名。');
            return;
        }
        if (result.status === 'duplicate') {
            sendError(response, 409, 'SHOP_ALIAS_DUPLICATE', '原始店铺名已存在别名映射。', {
                id: result.conflict.id,
                shopId: result.conflict.shopId,
                shopCode: result.conflict.shopCode,
                shop: result.conflict.shop,
                rawShopName: result.conflict.rawShopName,
                normalizedRawShopName: result.conflict.normalizedRawShopName,
                status: result.conflict.status
            });
            return;
        }
        if (result.status === 'archived_conflict') {
            sendError(response, 409, 'SHOP_ALIAS_ARCHIVED_CONFLICT', '原始店铺名曾绑定到其他店铺且已归档，请先到店铺别名管理处理后再新增。', {
                id: result.conflict.id,
                shopId: result.conflict.shopId,
                shopCode: result.conflict.shopCode,
                shop: result.conflict.shop,
                rawShopName: result.conflict.rawShopName,
                normalizedRawShopName: result.conflict.normalizedRawShopName,
                status: result.conflict.status
            });
            return;
        }
        if (result.status === 'created') {
            response.status(201);
            sendData(response, result.alias);
        }
    });
    app.delete('/api/platform-shop-aliases/:id', requireAnyPermission(['platformShop.manage', 'inventory.manage']), async (request, response) => {
        const alias = await repositories.platformShops.deleteShopAlias(request.params.id, operatorName(response));
        if (!alias) {
            sendError(response, 404, 'NOT_FOUND', '店铺别名不存在。');
            return;
        }
        sendData(response, alias);
    });
    app.get('/api/warehouse-shop-mappings/warehouses', requireAnyPermission(['sales.view', 'salesData.view', 'outbound.view', 'inventory.view', 'platformShop.manage', 'inventory.manage']), async (_request, response) => {
        const warehouses = await repositories.inventory.listWarehouses({ includeArchived: false });
        const rows = warehouses.map(({ id, name, status }) => ({ id, name, status }));
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/warehouse-shop-mappings', requireAnyPermission(['sales.view', 'salesData.view', 'outbound.view', 'inventory.view', 'platformShop.manage', 'inventory.manage']), async (request, response) => {
        const warehouseId = text(request.query.warehouseId);
        const rows = await repositories.platformShops.listWarehouseShopMappings(warehouseId || undefined);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/inventory/warehouses/:warehouseId/shop-field-values', requireAnyPermission(['sales.view', 'salesData.view', 'outbound.view', 'inventory.view', 'platformShop.manage', 'inventory.manage']), async (request, response) => {
        const rows = await repositories.platformShops.listWarehouseShopFieldValues(request.params.warehouseId);
        if (!rows) {
            sendError(response, 404, 'WAREHOUSE_NOT_FOUND', '仓库不存在。');
            return;
        }
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/inventory/warehouses/:warehouseId/shop-field-mapping-jobs', requireAnyPermission(['platformShop.manage', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const job = await queueWarehouseShopMappingJob(database, {
                id: (request.body as Record<string, unknown> | undefined)?.id,
                warehouseId: request.params.warehouseId,
                assignments: (request.body as Record<string, unknown> | undefined)?.assignments
            }, operatorName(response));
            if (job.status === 'pending' || job.status === 'running') {
                scheduleWarehouseShopMappingJob(database, job.id, saveWarehouseShopMappingJob);
                response.status(202);
            }
            sendData(response, job);
        } catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.get('/api/inventory/warehouses/:warehouseId/shop-field-mapping-jobs/:jobId', requireAnyPermission(['platformShop.manage', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const job = await getWarehouseShopMappingJob(database, request.params.jobId);
        if (!job || job.warehouseId !== request.params.warehouseId) {
            sendError(response, 404, 'WAREHOUSE_SHOP_MAPPING_JOB_NOT_FOUND', '找不到本次店铺匹配任务。');
            return;
        }
        if (job.status === 'pending' || job.status === 'running') {
            scheduleWarehouseShopMappingJob(database, job.id, saveWarehouseShopMappingJob);
        }
        sendData(response, job);
    });
    app.put('/api/inventory/warehouses/:warehouseId/shop-field-mappings', requireAnyPermission(['platformShop.manage', 'inventory.manage']), async (request, response) => {
        const assignments = Array.isArray((request.body as Record<string, unknown> | undefined)?.assignments)
            ? (request.body as { assignments: Array<{ sourceShopValue?: unknown; shopId?: unknown }> }).assignments
            : [];
        let result;
        try {
            result = await repositories.platformShops.saveWarehouseShopFieldMappings(request.params.warehouseId, assignments, operatorName(response));
        } catch (error) {
            if (sendWorkflowError(response, error)) return;
            if (error instanceof SalesReconciliationError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
        if (result.status === 'invalid_assignments') {
            sendError(response, 400, 'INVALID_WAREHOUSE_SHOP_FIELD_ASSIGNMENTS', '请选择至少一个历史店铺字段值及其对应的系统店铺。');
            return;
        }
        if (result.status === 'warehouse_not_found') {
            sendError(response, 404, 'WAREHOUSE_NOT_FOUND', '仓库不存在。');
            return;
        }
        if (result.status === 'warehouse_archived') {
            sendError(response, 409, 'WAREHOUSE_ARCHIVED', '仓库已归档，不能修改店铺字段匹配。');
            return;
        }
        if (result.status === 'source_value_not_found') {
            sendError(response, 409, 'WAREHOUSE_SHOP_FIELD_VALUE_STALE', `来源店铺字段值“${result.sourceShopValue ?? ''}”已不在当前仓库历史记录中，请刷新后重试。`);
            return;
        }
        if (result.status === 'shop_not_found' || result.status === 'shop_archived') {
            sendError(response, result.status === 'shop_not_found' ? 404 : 409, result.status === 'shop_not_found' ? 'SHOP_NOT_FOUND' : 'SHOP_ARCHIVED', result.status === 'shop_not_found'
                ? '所选系统店铺不存在。'
                : '所选系统店铺已归档，请重新选择。');
            return;
        }
        if (result.status !== 'saved') {
            return;
        }
        sendData(response, result.rows, { total: result.rows.length });
    });
    app.post('/api/warehouse-shop-mappings', requireAnyPermission(['platformShop.manage', 'inventory.manage']), async (request, response) => {
        let result;
        try {
            result = await repositories.platformShops.createWarehouseShopMapping(request.body as {
                warehouseId?: unknown;
                shopId?: unknown;
                matchingCode?: unknown;
            }, operatorName(response));
        } catch (error) {
            if (sendWorkflowError(response, error)) return;
            if (error instanceof SalesReconciliationError) {
                sendError(response, error.statusCode, error.code, error.publicMessage);
                return;
            }
            throw error;
        }
        if (result.status === 'matching_code_required') {
            sendError(response, 400, 'INVALID_WAREHOUSE_SHOP_MAPPING_PAYLOAD', '来源店铺字段值不能为空。');
            return;
        }
        if (result.status === 'warehouse_not_found') {
            sendError(response, 404, 'WAREHOUSE_SHOP_MAPPING_WAREHOUSE_NOT_FOUND', '仓库不存在。');
            return;
        }
        if (result.status === 'warehouse_archived') {
            sendError(response, 409, 'WAREHOUSE_SHOP_MAPPING_WAREHOUSE_ARCHIVED', '仓库已归档，不能新增店铺匹配编码。');
            return;
        }
        if (result.status === 'shop_not_found') {
            sendError(response, 404, 'WAREHOUSE_SHOP_MAPPING_TARGET_NOT_FOUND', '后台店铺不存在。');
            return;
        }
        if (result.status === 'shop_archived') {
            sendError(response, 409, 'WAREHOUSE_SHOP_MAPPING_TARGET_ARCHIVED', '后台店铺已归档，不能新增匹配编码。');
            return;
        }
        if (result.status === 'duplicate' || result.status === 'archived_conflict') {
            sendError(response, 409, result.status === 'duplicate' ? 'WAREHOUSE_SHOP_MAPPING_DUPLICATE' : 'WAREHOUSE_SHOP_MAPPING_ARCHIVED_CONFLICT', result.status === 'duplicate'
                ? '该来源店铺字段值在这个仓库中已经存在映射。'
                : '该来源店铺字段值在这个仓库中曾绑定到其他店铺，请先核对历史映射。', result.conflict);
            return;
        }
        if (result.status !== 'created') {
            return;
        }
        response.status(201);
        sendData(response, result.mapping);
    });
    app.delete('/api/warehouse-shop-mappings/:id', requireAnyPermission(['platformShop.manage', 'inventory.manage']), async (request, response) => {
        const mapping = await repositories.platformShops.deleteWarehouseShopMapping(request.params.id, operatorName(response));
        if (!mapping) {
            sendError(response, 404, 'WAREHOUSE_SHOP_MAPPING_NOT_FOUND', '仓库店铺匹配编码不存在。');
            return;
        }
        sendData(response, mapping);
    });
    app.get('/api/platform-shops/:shopId/deletion-check', requirePermission('platformShop.manage'), async (request, response) => {
        const shop = await repositories.platformShops.getShopDeletionCheck(request.params.shopId);
        if (!shop) {
            sendError(response, 404, 'NOT_FOUND', '店铺不存在。');
            return;
        }
        // Advisory only: DELETE still rereads status and references under its transaction lock.
        sendData(response, shop);
    });
    app.delete('/api/platform-shops/:shopId', requirePermission('platformShop.manage'), async (request, response) => {
        const result = await repositories.platformShops.deleteShop(request.params.shopId, operatorName(response), { hard: request.query.hard === 'true' });
        if (result.status === 'not_found') {
            sendError(response, 404, 'NOT_FOUND', '店铺不存在。');
            return;
        }
        if (result.status === 'requires_archive') {
            sendError(response, 409, 'PLATFORM_SHOP_ARCHIVE_REQUIRED', `店铺 ${result.shop.shop} 仍处于启用状态，请先归档后再执行永久删除。`, result.referenceCounts);
            return;
        }
        if (result.status === 'referenced') {
            const counts = result.referenceCounts;
            const totalReferences = counts.warehouseOutboundLines +
                counts.previewedWarehouseOutboundImportBatches +
                counts.salesOrders +
                counts.channelQuotes +
                counts.quoteHistory +
                counts.ownerAssignmentRules;
            sendError(response, 409, 'PLATFORM_SHOP_HAS_REFERENCES', `店铺 ${result.shop.shop} 已被业务数据引用 ${totalReferences} 条：出库明细 ${counts.warehouseOutboundLines} 条（启用中 ${counts.activeWarehouseOutboundLines} 条）、未确认的出库导入 ${counts.previewedWarehouseOutboundImportBatches} 个、销售订单 ${counts.salesOrders} 条、店铺报价 ${counts.channelQuotes} 条、报价历史 ${counts.quoteHistory} 条、负责人规则 ${counts.ownerAssignmentRules} 条。建议保持归档状态，而不是彻底删除。`, counts);
            return;
        }
        sendData(response, result.shop, {
            deletedAliases: result.deletedAliases,
            referenceCounts: result.referenceCounts
        });
    });
    app.patch('/api/platform-shops/:shopId', requirePermission('platformShop.manage'), async (request, response) => {
        const input = { ...(request.body as Record<string, unknown> | undefined) };
        if (!hasValidPlatformShopCategory(input)) {
            sendError(response, 400, 'INVALID_PLATFORM_SHOP_PAYLOAD', '店铺类别必须是自营或渠道。');
            return;
        }
        const currentShop = await (await repositories.platformShops.listShops()).find((shop) => shop.id === request.params.shopId);
        if (!currentShop) {
            sendError(response, 404, 'NOT_FOUND', '店铺不存在。');
            return;
        }
        const hasShopType = hasOwnBodyField(input, 'shopType');
        const requestedShopType = text(input.shopType);
        if (hasShopType && !confirmedPlatformShopTypes.has(requestedShopType)) {
            sendInvalidConfirmedPlatformShopType(response);
            return;
        }
        const hasCategory = hasOwnBodyField(input, 'category');
        const requestedCategory = text(input.category, currentShop.category);
        const categoryChangesSettlement = hasCategory &&
            requestedCategory !== currentShop.category &&
            (requestedCategory === '自营' ? 'self_operated' : 'unclassified') !== currentShop.shopType;
        const typeNeedsConfirmation = hasShopType && (requestedShopType !== currentShop.shopType || !currentShop.shopTypeConfirmedAt);
        if (categoryChangesSettlement && !hasShopType) {
            sendInvalidConfirmedPlatformShopType(response);
            return;
        }
        if (hasShopType && hasCategory && requestedCategory !== platformShopCategoryForType(requestedShopType)) {
            sendError(response, 400, 'PLATFORM_SHOP_SETTLEMENT_MISMATCH', '店铺类别与确认后的店铺类型不一致。');
            return;
        }
        if (hasShopType && !typeNeedsConfirmation && !categoryChangesSettlement) {
            delete input.shopType;
        }
        if (request.body && typeof request.body === 'object' && 'skuMappings' in request.body && !hasAllFiniteBodyNumbers(request.body, ['skuMappings'])) {
            sendError(response, 400, 'INVALID_PLATFORM_SHOP_PAYLOAD', '货品映射数必须是有效数字；空字段不会按 0 保存。');
            return;
        }
        let shop;
        try {
            shop = await repositories.platformShops.updateShop(request.params.shopId, input, operatorName(response));
        }
        catch (error) {
            if (error instanceof Error && error.message === 'INVALID_PLATFORM_SHOP_OWNER') {
                sendError(response, 400, 'INVALID_PLATFORM_SHOP_OWNER', '店铺负责人必须是启用的电商经理。');
                return;
            }
            if (error instanceof Error && error.message === 'PLATFORM_SHOP_DUPLICATE_NAME') {
                sendError(response, 409, 'PLATFORM_SHOP_DUPLICATE_NAME', '已存在同名启用店铺，请刷新店铺档案后重试。');
                return;
            }
            if (sendSettlementMonthLockedError(response, error)) {
                return;
            }
            if (isUniqueViolation(error, ['idx_platform_shops_active_name_unique'])) {
                sendError(response, 409, 'PLATFORM_SHOP_DUPLICATE_NAME', '已存在同名启用店铺，请刷新店铺档案后重试。');
                return;
            }
            throw error;
        }
        if (!shop) {
            sendError(response, 404, 'NOT_FOUND', '店铺不存在。');
            return;
        }
        sendData(response, shop);
    });
    app.get('/api/master-data-corrections/goods', requireAnyPermission(['outbound.import', 'salesData.import', 'salesUnit.edit']), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        sendData(response, await listGoodsCorrectionTasks(database));
    });
    app.patch('/api/master-data-corrections/goods/:goodsId', requirePermission('salesUnit.edit'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const result = await saveGoodsCorrectionTask(
                database,
                request.params.goodsId,
                request.body as Record<string, unknown>,
                operatorName(response),
                (goodsId, input, operator) => repositories.products.updateSalesUnit(goodsId, input, operator, false)
            );
            sendData(response, sanitizeGoodsCorrectionResult(result, canViewProductFinancials(response)));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.post('/api/master-data-corrections/goods/:goodsId/product-requests', requirePermission('salesUnit.edit'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const result = await createProductCreationRequest(
                database,
                request.params.goodsId,
                request.body as Record<string, unknown>,
                operatorName(response),
                (goodsId, input, operator) => repositories.products.updateSalesUnit(goodsId, input, operator, false)
            );
            response.status(201);
            sendData(response, sanitizeGoodsCorrectionResult(result, canViewProductFinancials(response)));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.get('/api/master-data-corrections/product-requests', requirePermission('product.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        sendData(response, await listProductCreationRequests(database));
    });
    app.post('/api/master-data-corrections/product-requests/:requestId/complete', requirePermission('product.create'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const result = await completeProductCreationRequest(
                database,
                request.params.requestId,
                request.body as Record<string, unknown>,
                operatorName(response),
                (input, operator) => repositories.products.createProduct(input, operator),
                (goodsId, input, operator) => repositories.products.updateSalesUnit(goodsId, input, operator, false)
            );
            sendData(response, sanitizeGoodsCorrectionResult(result, canViewProductFinancials(response)));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.post('/api/master-data-corrections/product-requests/:requestId/reject', requirePermission('product.edit'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await rejectProductCreationRequest(database, request.params.requestId, text(request.body?.reason), operatorName(response)));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.delete('/api/master-data-corrections/product-requests/:requestId', requireProductCenterRole, requirePermission('product.edit'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await deleteProductCreationRequest(database, request.params.requestId, operatorName(response)));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.post('/api/products', requirePermission('product.create'), async (request, response) => {
        const product = await repositories.products.createProduct(request.body as Record<string, unknown>, operatorName(response));
        response.status(201);
        sendData(response, product);
    });
    app.get('/api/products-readiness', requirePermission('product.view'), async (_request, response) => {
        const rows = await repositories.products.listProductReadiness();
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/products/:productId', requirePermission('product.view'), async (request, response) => {
        const product = await repositories.products.findProduct(request.params.productId);
        if (!product) {
            sendError(response, 404, 'NOT_FOUND', '产品不存在');
            return;
        }
        sendData(response, sanitizeProductDetail(
            product,
            canViewProductCost(response),
            canViewProductPrice(response),
            hasApiPermission(response, 'inventory.view'),
            hasApiPermission(response, 'salesUnit.view'),
            canViewProductFinancials(response)
        ));
    });
    app.patch('/api/products/:productId', requirePermission('product.edit'), async (request, response) => {
        const product = await repositories.products.updateProduct(request.params.productId, request.body as Record<string, unknown>, operatorName(response));
        if (!product) {
            sendError(response, 404, 'NOT_FOUND', '产品不存在。');
            return;
        }
        sendData(response, product);
    });
    app.put('/api/products/:productId/relations', requirePermission('product.edit'), async (request, response) => {
        const relatedProductIds = Array.isArray(request.body?.relatedProductIds) ? request.body.relatedProductIds.map(String) : [];
        const result = await repositories.products.replaceProductRelations(request.params.productId, relatedProductIds, operatorName(response));
        if (result.status !== 'ok') {
            if (result.status === 'not_found') {
                sendError(response, 404, 'NOT_FOUND', '产品不存在。');
                return;
            }
            if (result.status === 'invalid_self_relation') {
                sendError(response, 400, 'INVALID_PRODUCT_RELATION', '产品不能关联自身。');
                return;
            }
            sendError(response, 400, 'INVALID_PRODUCT_RELATION', '关联产品不存在。');
            return;
        }
        sendData(response, result.relations);
    });
    app.delete('/api/products/:productId', requirePermission('product.edit'), async (request, response) => {
        const product = await repositories.products.deleteProduct(request.params.productId, operatorName(response));
        if (!product) {
            sendError(response, 404, 'NOT_FOUND', '产品不存在。');
            return;
        }
        sendData(response, product);
    });
    app.get('/api/products/:productId/cost-versions', requirePermission('product.view'), async (request, response) => {
        const product = await repositories.products.findProduct(request.params.productId);
        if (!product) {
            sendError(response, 404, 'NOT_FOUND', '产品不存在');
            return;
        }
        const rows = sanitizeSnapshotVersions(await repositories.products.listCostVersions(request.params.productId), canViewProductCost(response));
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/products/:productId/cost-versions', requirePermission('cost.edit'), async (request, response) => {
        const product = await repositories.products.findProduct(request.params.productId);
        if (!product) {
            sendError(response, 404, 'NOT_FOUND', '产品不存在，无法新增成本版本。');
            return;
        }
        if (hasMalformedBodyNumbers(request.body, costVersionNumberKeys)) {
            sendError(response, 400, 'INVALID_COST_VERSION_PAYLOAD', '成本数字必须是有效数字；空字段不会按 0 保存。');
            return;
        }
        if (!hasFiniteBodyNumber(request.body, costVersionNumberKeys)) {
            sendError(response, 400, 'INVALID_COST_VERSION_PAYLOAD', '请至少填写一个有效的成本数字；空字段不会按 0 保存。');
            return;
        }
        if (hasInvalidBodyNumberRange(request.body, costVersionNumberKeys, { min: 0 })) {
            sendError(response, 400, 'INVALID_COST_VERSION_PAYLOAD', '成本数字不能小于 0。');
            return;
        }
        const version = await repositories.products.addCostVersion(request.params.productId, request.body as Record<string, unknown>, operatorName(response));
        if (!version) {
            sendError(response, 404, 'NOT_FOUND', '产品不存在，无法新增成本版本。');
            return;
        }
        response.status(201);
        sendData(response, sanitizeSnapshotVersions([version], canViewProductCost(response))[0]);
    });
    app.get('/api/products/:productId/price-versions', requirePermission('product.view'), async (request, response) => {
        const product = await repositories.products.findProduct(request.params.productId);
        if (!product) {
            sendError(response, 404, 'NOT_FOUND', '产品不存在');
            return;
        }
        const rows = sanitizeSnapshotVersions(await repositories.products.listPriceVersions(request.params.productId), canViewProductPrice(response));
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/products/:productId/price-versions', requirePermission('price.edit'), async (request, response) => {
        const product = await repositories.products.findProduct(request.params.productId);
        if (!product) {
            sendError(response, 404, 'NOT_FOUND', '产品不存在，无法新增价格版本。');
            return;
        }
        if (hasMalformedBodyNumbers(request.body, priceVersionNumberKeys)) {
            sendError(response, 400, 'INVALID_PRICE_VERSION_PAYLOAD', '价格数字必须是有效数字；空字段不会按 0 保存。');
            return;
        }
        if (!hasFiniteBodyNumber(request.body, priceVersionNumberKeys)) {
            sendError(response, 400, 'INVALID_PRICE_VERSION_PAYLOAD', '请至少填写一个有效的价格数字；空字段不会按 0 保存。');
            return;
        }
        if (hasInvalidBodyNumberRange(request.body, priceVersionNumberKeys, { min: 0 }) ||
            hasInvalidBodyNumberRange(request.body, ['expectedDealRate'], { min: 0, max: 1 })) {
            sendError(response, 400, 'INVALID_PRICE_VERSION_PAYLOAD', '价格数字不能小于 0，折扣比例必须在 0 到 1 之间。');
            return;
        }
        const version = await repositories.products.addPriceVersion(request.params.productId, request.body as Record<string, unknown>, operatorName(response));
        if (!version) {
            sendError(response, 404, 'NOT_FOUND', '产品不存在，无法新增价格版本。');
            return;
        }
        response.status(201);
        sendData(response, sanitizeSnapshotVersions([version], canViewProductPrice(response))[0]);
    });
    app.get('/api/sales-units', requirePermission('salesUnit.view'), async (request, response) => {
        const productId = typeof request.query.productId === 'string' ? request.query.productId : undefined;
        const rows = sanitizeSalesUnitRows(await repositories.products.listSalesUnits(productId), canViewProductFinancials(response));
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/goods', requireAnyPermission(['product.view', 'salesUnit.view']), async (_request, response) => {
        const rows = sanitizeSalesUnitRows(
            (await repositories.products.listSalesUnits()).map(canonicalGoodsRecord),
            canViewProductFinancials(response)
        );
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/goods/product-options', requirePermission('salesUnit.view'), async (_request, response) => {
        const rows = (await repositories.products.listProducts()).map((product) => ({
            productId: text(product.productId),
            productCode: text(product.productCode),
            productName: text(product.productName),
            status: text(product.status)
        }));
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/goods/:goodsId', requireAnyPermission(['product.view', 'salesUnit.view']), async (request, response) => {
        const resolved = resolveCanonicalGoods(
            (await repositories.products.listSalesUnits()).map(canonicalGoodsRecord),
            request.params.goodsId,
            true
        );
        if (resolved.ambiguous) {
            sendError(response, 409, 'AMBIGUOUS_GOODS_IDENTITY', '货品 ID 与货品编号存在冲突，请使用货品中心确认后再操作。');
            return;
        }
        if (!resolved.row) {
            sendError(response, 404, 'NOT_FOUND', '货品不存在。');
            return;
        }
        sendData(response, sanitizeSalesUnitRecord(resolved.row, canViewProductFinancials(response)));
    });
    app.post('/api/goods', requirePermission('salesUnit.edit'), async (request, response) => {
        const input = canonicalGoodsInput(request.body);
        if (!text(input.salesUnitCode)) {
            sendError(response, 400, 'GOODS_CODE_REQUIRED', '货品编号为必填项。');
            return;
        }
        if (!text(input.name)) {
            sendError(response, 400, 'GOODS_NAME_REQUIRED', '货品名称为必填项。');
            return;
        }
        const row = canonicalGoodsRecord(await repositories.products.createSalesUnit(input, operatorName(response)));
        response.status(201);
        sendData(response, sanitizeSalesUnitRecord(row, canViewProductFinancials(response)));
    });
    app.patch('/api/goods/:goodsId', requirePermission('salesUnit.edit'), async (request, response) => {
        const resolved = resolveCanonicalGoods(
            (await repositories.products.listSalesUnits()).map(canonicalGoodsRecord),
            request.params.goodsId,
            false
        );
        if (resolved.ambiguous) {
            sendError(response, 409, 'AMBIGUOUS_GOODS_IDENTITY', '货品 ID 存在冲突，请使用货品中心确认后再操作。');
            return;
        }
        if (!resolved.row) {
            sendError(response, 404, 'NOT_FOUND', '货品不存在。');
            return;
        }
        let updated;
        try {
            updated = await repositories.products.updateSalesUnit(resolved.row.goodsId, canonicalGoodsInput(request.body), operatorName(response), false);
        }
        catch (error) {
            if (error instanceof Error && error.message === 'SALES_UNIT_COMPONENTS_REQUIRED_FOR_CONFIRMATION') {
                sendError(response, 400, 'GOODS_COMPONENTS_REQUIRED', '人工校正货品时，必须至少选择一个组成产品。');
                return;
            }
            throw error;
        }
        if (!updated) {
            sendError(response, 404, 'NOT_FOUND', '货品不存在。');
            return;
        }
        sendData(response, sanitizeSalesUnitRecord(canonicalGoodsRecord(updated), canViewProductFinancials(response)));
    });
    app.delete('/api/goods/:goodsId', requirePermission('salesUnit.edit'), async (request, response) => {
        const resolved = resolveCanonicalGoods(
            (await repositories.products.listSalesUnits()).map(canonicalGoodsRecord),
            request.params.goodsId,
            false
        );
        if (resolved.ambiguous) {
            sendError(response, 409, 'AMBIGUOUS_GOODS_IDENTITY', '货品 ID 存在冲突，请使用货品中心确认后再操作。');
            return;
        }
        if (!resolved.row) {
            sendError(response, 404, 'NOT_FOUND', '货品不存在。');
            return;
        }
        const deleted = await repositories.products.deleteSalesUnit(resolved.row.goodsId, operatorName(response), false);
        if (!deleted) {
            sendError(response, 404, 'NOT_FOUND', '货品不存在。');
            return;
        }
        sendData(response, sanitizeSalesUnitRecord(canonicalGoodsRecord(deleted), canViewProductFinancials(response)));
    });
    app.get('/api/sales-units/warehouse-codes', requireAnyPermission(['salesData.view', 'outbound.view', 'inventory.view', 'inventory.manage']), async (_request, response) => {
        const rows = await repositories.salesUnitWarehouseCodes.listMappings();
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/sales-units/warehouse-codes/preview', requirePermission('salesUnit.edit'), async (request, response) => {
        const preview = await repositories.salesUnitWarehouseCodes.previewImport(request.body as Record<string, unknown>);
        sendData(response, preview);
    });
    app.post('/api/sales-units/warehouse-codes/confirm', requirePermission('salesUnit.edit'), async (request, response) => {
        const result = await repositories.salesUnitWarehouseCodes.confirmImport(request.body as Record<string, unknown>, operatorName(response));
        sendData(response, result);
    });
    app.post('/api/sales-units', requirePermission('salesUnit.edit'), async (request, response) => {
        const row = await repositories.products.createSalesUnit(request.body as Record<string, unknown>, operatorName(response));
        response.status(201);
        sendData(response, sanitizeSalesUnitRecord(row, canViewProductFinancials(response)));
    });
    app.patch('/api/sales-units/:salesUnitId', requirePermission('salesUnit.edit'), async (request, response) => {
        const row = await repositories.products.updateSalesUnit(request.params.salesUnitId, request.body as Record<string, unknown>, operatorName(response));
        if (!row) {
            sendError(response, 404, 'NOT_FOUND', '货品不存在。');
            return;
        }
        sendData(response, sanitizeSalesUnitRecord(row, canViewProductFinancials(response)));
    });
    app.delete('/api/sales-units/:salesUnitId', requirePermission('salesUnit.edit'), async (request, response) => {
        const row = await repositories.products.deleteSalesUnit(request.params.salesUnitId, operatorName(response));
        if (!row) {
            sendError(response, 404, 'NOT_FOUND', '货品不存在。');
            return;
        }
        sendData(response, sanitizeSalesUnitRecord(row, canViewProductFinancials(response)));
    });
    const importTemplateFileBody = express.raw({
        type: ['text/csv', 'application/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'],
        limit: '20mb'
    });
    app.get('/api/import-templates', requireAnyPermission(['salesData.view', 'salesData.import', 'outbound.view', 'outbound.import', 'inventory.view', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const rows = await listImportTemplates(database, request.query.kind);
            sendData(response, rows, { total: rows.length });
        }
        catch (error) {
            if (sendImportTemplateError(response, error)) return;
            throw error;
        }
    });
    app.post('/api/import-templates/inspect-file', requireAnyPermission(['salesData.import', 'outbound.import', 'inventory.manage']), importTemplateFileBody, async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const sourceFilename = text(request.query.sourceFilename ?? request.header('x-source-filename'));
        if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
            sendError(response, 400, 'IMPORT_TEMPLATE_FILE_REQUIRED', '请上传模板文件。');
            return;
        }
        try {
            const inspection = inspectImportTemplateFile(request.body, sourceFilename, request.query.kind);
            const templateId = text(request.query.templateId);
            const template = templateId ? await getImportTemplate(database, templateId) : undefined;
            if (templateId && !template) throw new ImportTemplateError(404, 'IMPORT_TEMPLATE_NOT_FOUND', '所选模板不存在或已经归档。');
            if (template && template.kind !== request.query.kind) throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_KIND_MISMATCH', '所选模板与当前导入类型不一致。');
            const inventoryData = template?.kind === 'inventory'
                ? parseInventoryImportData(request.body, sourceFilename, template)
                : undefined;
            const validatedInspection = template ? {
                ...inspection,
                sheets: inspection.sheets.map((sheet) => ({
                    ...sheet,
                    headerCandidates: sheet.headerCandidates.map((candidate) => template.kind === 'inventory'
                        && (sheet.name !== template.sheetName || candidate.rowNo !== template.headerRow)
                        ? candidate
                        : {
                            ...candidate,
                            validation: validateImportColumns(template, candidate.columns)
                        })
                }))
            } : inspection;
            sendData(response, inventoryData ? { ...validatedInspection, inventoryData } : validatedInspection);
        }
        catch (error) {
            if (sendImportTemplateError(response, error)) return;
            throw error;
        }
    });
    app.post('/api/import-templates', requirePermission('inventory.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const template = await createImportTemplate(database, request.body as Record<string, unknown>, operatorName(response));
            response.status(201);
            sendData(response, template);
        }
        catch (error) {
            if (sendImportTemplateError(response, error)) return;
            throw error;
        }
    });
    app.get('/api/inventory/warehouses/:warehouseId/import-template-bindings/:kind', requireAnyPermission(['salesData.view', 'salesData.import', 'outbound.view', 'outbound.import', 'inventory.view', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await getWarehouseImportTemplateBinding(database, request.params.warehouseId, request.params.kind) ?? null);
        }
        catch (error) {
            if (sendImportTemplateError(response, error)) return;
            throw error;
        }
    });
    app.put('/api/inventory/warehouses/:warehouseId/import-template-bindings/:kind', requirePermission('inventory.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const binding = await bindWarehouseImportTemplate(database, request.params.warehouseId, request.params.kind, request.body as Record<string, unknown>, operatorName(response));
            sendData(response, binding);
        }
        catch (error) {
            if (sendImportTemplateError(response, error)) return;
            throw error;
        }
    });
    app.put('/api/inventory/warehouses/:warehouseId/import-templates/:kind/current', requirePermission('inventory.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await updateWarehouseImportTemplate(database, request.params.warehouseId, request.params.kind, request.body as Record<string, unknown>, operatorName(response)));
        }
        catch (error) {
            if (sendImportTemplateError(response, error)) return;
            throw error;
        }
    });
    app.get('/api/inventory/warehouses', requireAnyPermission(['reconciliation.view', 'salesData.view', 'outbound.view', 'inventory.view', 'inventory.manage']), async (request, response) => {
        const includeArchived = request.query.includeArchived === 'true';
        const rows = await repositories.inventory.listWarehouses({ includeArchived });
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/inventory/warehouses', requirePermission('inventory.manage'), async (request, response) => {
        let warehouse;
        try {
            warehouse = await repositories.inventory.createWarehouse(request.body as Record<string, unknown>, operatorName(response));
        }
        catch (error) {
            if (error instanceof Error && error.message === 'WAREHOUSE_NAME_DUPLICATE') {
                sendError(response, 409, 'WAREHOUSE_NAME_DUPLICATE', '仓库名称已存在，请更换后再保存。');
                return;
            }
            if (error instanceof Error && error.message === 'WAREHOUSE_CODE_DUPLICATE') {
                sendError(response, 409, 'WAREHOUSE_CODE_DUPLICATE', '仓库编号已存在，请更换后再保存。');
                return;
            }
            throw error;
        }
        response.status(201);
        sendData(response, warehouse);
    });
    app.patch('/api/inventory/warehouses/:warehouseId', requirePermission('inventory.manage'), async (request, response) => {
        let warehouse;
        try {
            warehouse = await repositories.inventory.updateWarehouse(request.params.warehouseId, request.body as Record<string, unknown>, operatorName(response));
        }
        catch (error) {
            const messages: Record<string, string> = {
                WAREHOUSE_IMPORT_TEMPLATE_INVALID: '请选择受支持的仓库导入模板。',
                WAREHOUSE_IMPORT_SHEET_NAME_INVALID: '工作表名称不能超过 80 个字符。',
                WAREHOUSE_IMPORT_REQUIRED_FIELD_MISSING: '系统单号、明细子单号、货品编号、数量和出库日期必须完成字段匹配。',
                WAREHOUSE_IMPORT_FIELD_TOO_LONG: '表格字段名不能超过 120 个字符。',
                WAREHOUSE_IMPORT_FIELD_DUPLICATE: '同一个表格字段不能重复匹配到多个系统字段。',
                WAREHOUSE_INVENTORY_IMPORT_REQUIRED_FIELD_MISSING: '货品编号、货品名称和库存数量必须完成字段匹配。',
                WAREHOUSE_INVENTORY_IMPORT_FIELD_TOO_LONG: '库存表格字段名不能超过 120 个字符。',
                WAREHOUSE_INVENTORY_IMPORT_FIELD_DUPLICATE: '同一个库存表格字段不能重复匹配到多个系统字段。'
            };
            if (error instanceof Error && messages[error.message]) {
                sendError(response, 400, error.message, messages[error.message]);
                return;
            }
            throw error;
        }
        if (!warehouse) {
            sendError(response, 404, 'WAREHOUSE_NOT_FOUND', '仓库不存在。');
            return;
        }
        sendData(response, warehouse);
    });
    app.delete('/api/inventory/warehouses/:warehouseId', requirePermission('inventory.manage'), async (request, response) => {
        const warehouse = await repositories.inventory.archiveWarehouse(request.params.warehouseId, operatorName(response));
        if (!warehouse) {
            sendError(response, 404, 'WAREHOUSE_NOT_FOUND', '仓库不存在。');
            return;
        }
        sendData(response, warehouse);
    });
    app.get('/api/inventory/warehouses/:warehouseId/products', requirePermission('inventory.view'), async (request, response) => {
        const rows = await repositories.inventory.listWarehouseProducts(request.params.warehouseId);
        if (!rows) {
            sendError(response, 404, 'WAREHOUSE_NOT_FOUND', '仓库不存在。');
            return;
        }
        const sanitizedRows = sanitizeInventoryRows(rows, { cost: canViewProductCost(response), price: canViewProductPrice(response) });
        sendData(response, sanitizedRows, { total: sanitizedRows.length });
    });
    app.get('/api/inventory/snapshots', requirePermission('inventory.view'), async (request, response) => {
        const cutoffDate = typeof request.query.cutoffDate === 'string' ? request.query.cutoffDate : undefined;
        const warehouseId = typeof request.query.warehouseId === 'string' ? request.query.warehouseId : undefined;
        const rows = sanitizeInventoryRows(await repositories.inventory.listSnapshots({ cutoffDate, warehouseId }), { cost: canViewProductCost(response), price: canViewProductPrice(response) });
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/inventory/goods-snapshots', requirePermission('inventory.view'), async (request, response) => {
        const cutoffDate = typeof request.query.cutoffDate === 'string' ? request.query.cutoffDate : undefined;
        const warehouseId = typeof request.query.warehouseId === 'string' ? request.query.warehouseId : undefined;
        const rows = await repositories.inventory.listGoodsSnapshots({ cutoffDate, warehouseId });
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/inventory/goods-snapshots/preview', requirePermission('inventory.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const body = request.body as Record<string, unknown>;
            const warehouseId = text(body.warehouseId);
            const importTemplateSnapshot = await validateWarehouseImportTemplateUsage(database, warehouseId, 'inventory', body.importTemplate);
            const preview = await repositories.inventory.previewGoodsSnapshots({ ...body, importTemplateSnapshot });
            sendData(response, preview);
        } catch (error) {
            if (sendImportTemplateError(response, error)) return;
            throw error;
        }
    });
    app.post('/api/inventory/goods-snapshots/confirm', requirePermission('inventory.manage'), async (request, response) => {
        const settlementMonth = dateScopedSettlementMonthFromBody(request.body, response, 'cutoffDate');
        if (!settlementMonth) return;
        try {
            const database = requireDatabase(initialized.database, response);
            if (!database) return;
            const body = request.body as Record<string, unknown>;
            const warehouseId = text(body.warehouseId);
            const importTemplateSnapshot = await validateWarehouseImportTemplateUsage(database, warehouseId, 'inventory', body.importTemplate);
            const rows = await repositories.inventory.confirmGoodsSnapshots({ ...body, importTemplateSnapshot }, operatorName(response));
            response.status(201);
            sendData(response, rows, { total: rows.length });
        } catch (error) {
            if (sendImportTemplateError(response, error)) return;
            if (sendSettlementMonthLockedError(response, error, settlementMonth)) return;
            throw error;
        }
    });
    app.post('/api/inventory/snapshots/preview', requirePermission('inventory.manage'), async (request, response) => {
        const preview = await repositories.inventory.previewSnapshots(request.body as Record<string, unknown>);
        const rows = Array.isArray(preview.rows)
            ? sanitizeInventoryRows(preview.rows as Array<Record<string, unknown>>, { cost: canViewProductCost(response), price: canViewProductPrice(response) })
            : preview.rows;
        sendData(response, { ...preview, rows });
    });
    app.post('/api/inventory/snapshots/confirm', requirePermission('inventory.manage'), async (request, response) => {
        const settlementMonth = dateScopedSettlementMonthFromBody(request.body, response, 'cutoffDate');
        if (!settlementMonth) {
            return;
        }
        let confirmedRows;
        try {
            confirmedRows = await repositories.inventory.confirmSnapshots(request.body as Record<string, unknown>, operatorName(response));
        }
        catch (error) {
            if (sendSettlementMonthLockedError(response, error, settlementMonth)) return;
            throw error;
        }
        const rows = sanitizeInventoryRows(confirmedRows, { cost: canViewProductCost(response), price: canViewProductPrice(response) });
        response.status(201);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/inventory/factories', requirePermission('inventory.view'), async (request, response) => {
        const rows = await repositories.inventory.listFactories({ includeArchived: request.query.includeArchived === 'true' });
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/inventory/factories', requirePermission('inventory.manage'), async (request, response) => {
        const row = await repositories.inventory.createFactory(request.body as Record<string, unknown>, operatorName(response));
        response.status(201);
        sendData(response, row);
    });
    app.patch('/api/inventory/factories/:factoryId', requirePermission('inventory.manage'), async (request, response) => {
        const row = await repositories.inventory.updateFactory(request.params.factoryId, request.body as Record<string, unknown>, operatorName(response));
        if (!row) return sendError(response, 404, 'FACTORY_NOT_FOUND', '工厂不存在。');
        sendData(response, row);
    });
    app.delete('/api/inventory/factories/:factoryId', requirePermission('inventory.manage'), async (request, response) => {
        const row = await repositories.inventory.archiveFactory(request.params.factoryId, operatorName(response));
        if (!row) return sendError(response, 404, 'FACTORY_NOT_FOUND', '工厂不存在。');
        sendData(response, row);
    });
    app.get('/api/inventory/factory-snapshots', requirePermission('inventory.view'), async (request, response) => {
        const cutoffDate = typeof request.query.cutoffDate === 'string' ? request.query.cutoffDate : undefined;
        const factoryId = typeof request.query.factoryId === 'string' ? request.query.factoryId : undefined;
        const rows = await repositories.inventory.listFactorySnapshots({ cutoffDate, factoryId });
        const visible = sanitizeInventoryRows(rows, { cost: canViewProductCost(response), price: canViewProductPrice(response) });
        sendData(response, visible, { total: visible.length });
    });
    app.post('/api/inventory/factory-snapshots/preview', requirePermission('inventory.manage'), async (request, response) => {
        const preview = await repositories.inventory.previewFactorySnapshots(request.body as Record<string, unknown>);
        const rows = sanitizeInventoryRows(preview.rows as Array<Record<string, unknown>>, { cost: canViewProductCost(response), price: canViewProductPrice(response) });
        sendData(response, { ...preview, rows });
    });
    app.post('/api/inventory/factory-snapshots/confirm', requirePermission('inventory.manage'), async (request, response) => {
        const settlementMonth = dateScopedSettlementMonthFromBody(request.body, response, 'cutoffDate');
        if (!settlementMonth) return;
        try {
            const confirmed = await repositories.inventory.confirmFactorySnapshots(request.body as Record<string, unknown>, operatorName(response));
            const rows = sanitizeInventoryRows(confirmed, { cost: canViewProductCost(response), price: canViewProductPrice(response) });
            response.status(201);
            sendData(response, rows, { total: rows.length });
        } catch (error) {
            if (sendSettlementMonthLockedError(response, error, settlementMonth)) return;
            throw error;
        }
    });
    app.get('/api/channel-quotes', requirePermission('quote.view'), async (_request, response) => {
        const rows = sanitizeQuoteRows(await repositories.channelQuotes.listQuotes(), hasApiPermission(response, 'quote.field.view'));
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/channel-quotes', requirePermission('quote.create'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const settlementMonth = dateScopedSettlementMonthFromBody(request.body, response, 'effectiveFrom');
        if (!settlementMonth) {
            return;
        }
        if (hasMalformedBodyNumbers(request.body, [...quoteRequiredNumberKeys, 'commissionRate', 'fixedFee', 'commissionEstimate'])) {
            sendError(response, 400, 'INVALID_QUOTE_PAYLOAD', '报价、底价和佣金字段必须是有效数字；空字段不会按 0 保存。');
            return;
        }
        if (!hasAllFiniteBodyNumbers(request.body, quoteRequiredNumberKeys)) {
            sendError(response, 400, 'INVALID_QUOTE_PAYLOAD', '报价金额和底价必须是有效数字；空字段不会按 0 保存。');
            return;
        }
        if (hasInvalidBodyNumberRange(request.body, quoteRequiredNumberKeys, { min: 0, inclusiveMin: false }) ||
            hasInvalidBodyNumberRange(request.body, ['commissionRate', 'fixedFee', 'commissionEstimate'], { min: 0 }) ||
            hasInvalidBodyNumberRange(request.body, ['commissionRate'], { min: 0, max: 1 })) {
            sendError(response, 400, 'INVALID_QUOTE_PAYLOAD', '报价、底价和佣金字段必须是有效的非负数字，报价和底价必须大于 0。');
            return;
        }
        let quote;
        try {
            quote = await repositories.channelQuotes.createQuote({ ...(request.body as Record<string, unknown>), settlementMonth }, operatorName(response));
        }
        catch (error) {
            if (sendSettlementMonthLockedError(response, error, settlementMonth)) return;
            throw error;
        }
        response.status(201);
        sendData(response, sanitizeQuoteRows([quote], hasApiPermission(response, 'quote.field.view'))[0]);
    });
    app.get('/api/channel-quotes/history', requirePermission('quote.view'), async (_request, response) => {
        const rows = sanitizeQuoteRows(await repositories.channelQuotes.listQuoteHistory(), hasApiPermission(response, 'quote.field.view'));
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/channel-quotes/influencer-commissions', requirePermission('quote.view'), async (_request, response) => {
        const rows = sanitizeQuoteRows(await repositories.channelQuotes.listInfluencerCommissions(), hasApiPermission(response, 'quote.field.view'));
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/profit-dashboard/resource', requirePermission('profit.view'), async (request, response) => {
        if (Object.keys(request.query).some((key) => key !== 'month') || (request.query.month !== undefined && (typeof request.query.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(request.query.month)))) {
            sendError(response, 400, 'INVALID_PROFIT_SCOPE', '请选择有效的统计月份。');
            return;
        }
        const resource = await repositories.profit.getResource(request.query.month as string | undefined);
        const context = resource.context as Record<string, unknown>;
        if (!hasApiPermission(response, 'monthClose.view')) {
            context.monthClose = (context.monthClose as Array<{ month: string }>).map(({ month }) => ({ month, state: 'unavailable_by_permission' }));
        }
        sendData(response, sanitizeProfitRecord(resource, hasApiPermission(response, 'profit.field.view')));
    });
    app.get('/api/profit-dashboard/summary', requirePermission('profit.view'), async (_request, response) => {
        sendData(response, sanitizeProfitRecord(await repositories.profit.getSummary(), hasApiPermission(response, 'profit.field.view')));
    });
    app.get('/api/profit-dashboard/channel-contribution', requirePermission('profit.view'), async (_request, response) => {
        const rows = sanitizeProfitRows(await repositories.profit.listChannelContribution(), hasApiPermission(response, 'profit.field.view'));
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/profit-dashboard/influencers', requirePermission('profit.view'), async (_request, response) => {
        const rows = sanitizeProfitRows(await repositories.profit.listInfluencers(), hasApiPermission(response, 'profit.field.view'));
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/profit-dashboard/sales-units', requirePermission('profit.view'), async (_request, response) => {
        const rows = sanitizeProfitRows(await repositories.profit.listSalesUnits(), hasApiPermission(response, 'profit.field.view'));
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/profit-dashboard/expense-ledger', requirePermission('profit.view'), async (_request, response) => {
        const rows = sanitizeProfitRows(await repositories.profit.listExpenseLedger(), hasApiPermission(response, 'profit.field.view'));
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/profit-dashboard/expense-ledger', requirePermission('profit.expense.edit'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const settlementMonth = dateScopedSettlementMonthFromBody(request.body, response, 'expenseDate');
        if (!settlementMonth) {
            return;
        }
        if (!hasAllFiniteBodyNumbers(request.body, ['amount'])) {
            sendError(response, 400, 'INVALID_EXPENSE_PAYLOAD', '费用金额必须是有效数字；空字段不会按 0 保存。');
            return;
        }
        if (hasInvalidBodyNumberRange(request.body, ['amount'], { min: 0, inclusiveMin: false })) {
            sendError(response, 400, 'INVALID_EXPENSE_PAYLOAD', '费用金额必须大于 0。');
            return;
        }
        let row;
        try {
            row = await repositories.profit.addExpenseLedger({ ...(request.body as Record<string, unknown>), settlementMonth }, operatorName(response));
        }
        catch (error) {
            if (sendSettlementMonthLockedError(response, error, settlementMonth)) return;
            throw error;
        }
        response.status(201);
        sendData(response, sanitizeProfitRecord(row, hasApiPermission(response, 'profit.field.view')));
    });
    app.post('/api/sales-import/preview', requirePermission('sales.import'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        let batch: Awaited<ReturnType<typeof previewSalesImport>>;
        try {
            batch = await previewSalesImport(database, request.body as Record<string, unknown>, operatorName(response));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
        response.status(201);
        sendData(response, batch);
    });
    app.post('/api/sales-import/confirm', requirePermission('sales.import'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        let batch: Awaited<ReturnType<typeof confirmSalesImport>>;
        try {
            batch = await confirmSalesImport(database, request.body as Record<string, unknown>, operatorName(response));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
        if (!batch) {
            sendError(response, 404, 'NOT_FOUND', '找不到这次导入。');
            return;
        }
        sendData(response, batch);
    });
    app.post('/api/outbound-import/preview', requireAnyPermission(['outbound.import', 'salesData.import', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        try {
            const input = request.body as Record<string, unknown>;
            const queued = Array.isArray(input.rows) && input.rows.length > OUTBOUND_ASYNC_PREVIEW_ROW_THRESHOLD;
            const batch = queued
                ? await queueOutboundImportPreview(database, input, operatorName(response))
                : await previewOutboundImport(database, input, operatorName(response));
            response.status(queued ? 202 : 201);
            if (queued) scheduleOutboundImportPreview(database, batch.batchId);
            sendData(response, sanitizeOutboundImportBatch(batch, hasApiPermission(response, 'quote.field.view')));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
    });
    const outboundImportFileBody = express.raw({ type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'], limit: OUTBOUND_SOURCE_FILE_MAX_BYTES });
    const outboundSourceFilePermissions = ['outbound.import', 'salesData.import', 'inventory.manage'];
    function outboundSourceOperator(response: Response) {
        const user = response.locals.user as AuthenticatedUser;
        return { id: user.id, name: user.name };
    }
    function canDownloadOutboundSource(response: Response) {
        return response.locals.user?.roleId === 'system_admin' && hasApiPermission(response, 'quote.field.view');
    }
    function sendOutboundSourceFileError(response: Response, error: unknown) {
        if (!(error instanceof OutboundSourceFileError)) return false;
        sendError(response, error.status, error.code, error.message);
        return true;
    }
    function sendOutboundSourceProcessingError(response: Response, error: unknown, sourceFileId: string) {
        const sourceDetails = { sourceFileId };
        if (error instanceof OutboundSourceFileError) {
            sendError(response, error.status, error.code, error.message, sourceDetails);
            return true;
        }
        if (error instanceof WorkflowError) {
            const details = error.details && typeof error.details === 'object' && !Array.isArray(error.details)
                ? { ...(error.details as Record<string, unknown>), sourceFileId }
                : sourceDetails;
            sendError(response, error.statusCode, error.code, error.publicMessage, details);
            return true;
        }
        if (error instanceof ImportTemplateError) {
            sendError(response, error.statusCode, error.code, error.publicMessage, sourceDetails);
            return true;
        }
        return false;
    }
    async function resolveOutboundSource(request: Request, response: Response, database: StagingDatabase) {
        const sourceFileId = text(request.query.sourceFileId);
        const requestedWarehouseId = text(request.query.warehouseId ?? request.query.warehouse_id ?? request.header('x-warehouse-id'));
        if (sourceFileId) {
            let source = await getOutboundSourceFileContent(database, sourceFileId);
            if (!source) throw new OutboundSourceFileError(404, 'OUTBOUND_SOURCE_FILE_NOT_FOUND', '未找到保存的原始文件，请刷新导入文件列表。');
            const suppliedFilename = text(request.query.sourceFilename ?? request.header('x-source-filename'));
            if ((suppliedFilename && suppliedFilename !== source.metadata.sourceFilename)
                || (Buffer.isBuffer(request.body) && request.body.length > 0 && !request.body.equals(source.content))) {
                throw new OutboundSourceFileError(409, 'OUTBOUND_SOURCE_FILE_MISMATCH', '当前文件与保存的原件不一致，请重新选择文件。');
            }
            if (requestedWarehouseId && source.metadata.warehouseId && requestedWarehouseId !== source.metadata.warehouseId) {
                throw new OutboundSourceFileError(409, 'OUTBOUND_SOURCE_FILE_WAREHOUSE_MISMATCH', '保存的原件属于另一仓库，请按当前仓库重新上传。');
            }
            if (requestedWarehouseId && !source.metadata.warehouseId) {
                source = await rearchiveOutboundSourceFileForWarehouse(database, sourceFileId, requestedWarehouseId, outboundSourceOperator(response));
            }
            return source;
        }
        const sourceFilename = text(request.query.sourceFilename ?? request.header('x-source-filename'));
        if (!sourceFilename) throw new OutboundSourceFileError(400, 'OUTBOUND_IMPORT_FILENAME_REQUIRED', 'source_filename 不能为空。');
        if (!Buffer.isBuffer(request.body) || request.body.length === 0) throw new OutboundSourceFileError(400, 'OUTBOUND_IMPORT_FILE_REQUIRED', '请上传 xlsx 文件。');
        const metadata = await archiveOutboundSourceFile(database, {
            content: request.body,
            sourceFilename,
            warehouseId: requestedWarehouseId || undefined,
            operator: outboundSourceOperator(response)
        });
        return { metadata, content: request.body as Buffer };
    }
    function outboundSourceAttempt(request: Request, response: Response, stage: 'inspect' | 'preview') {
        const requestedMode = text(request.query.scopeMode ?? request.query.scope_mode);
        const requestedStart = text(request.query.dateFrom ?? request.query.date_from ?? request.query.settlementMonth ?? request.query.settlement_month);
        const requestedEnd = text(request.query.dateTo ?? request.query.date_to ?? request.query.settlementMonth ?? request.query.settlement_month);
        const mode: 'month_range' | 'exact_date' = requestedMode === 'exact_date' ? 'exact_date' : 'month_range';
        const start = strictIsoCalendarDate(/^\d{4}-\d{2}$/.test(requestedStart) ? `${requestedStart}-01` : requestedStart);
        let end = strictIsoCalendarDate(/^\d{4}-\d{2}$/.test(requestedEnd) ? `${requestedEnd}-01` : requestedEnd);
        if (end && /^\d{4}-\d{2}$/.test(requestedEnd)) {
            const date = new Date(`${end}T00:00:00Z`);
            date.setUTCMonth(date.getUTCMonth() + 1);
            date.setUTCDate(0);
            end = date.toISOString().slice(0, 10);
        }
        const scope = start && end && start <= end ? { mode, start, end } : undefined;
        return {
            stage,
            operator: outboundSourceOperator(response),
            template: { id: text(request.query.templateId) || undefined },
            ...(scope ? { scope } : {})
        };
    }
    function outboundSourceFailureCode(error: unknown, fallback: string) {
        return error instanceof WorkflowError || error instanceof OutboundSourceFileError || error instanceof ImportTemplateError
            ? error.code
            : fallback;
    }
    async function beginOutboundBatchSourceAttempt(database: StagingDatabase, response: Response, batchId: string, stage: 'recheck' | 'confirm') {
        const sourceFileId = await getOutboundSourceFileIdForBatch(database, batchId);
        if (!sourceFileId) return undefined;
        return (await appendOutboundSourceFileAttempt(database, sourceFileId, {
            stage,
            status: 'started',
            operator: outboundSourceOperator(response),
            batchId
        })).attemptId;
    }
    app.post('/api/outbound-import/source-files', requireAnyPermission(outboundSourceFilePermissions), outboundImportFileBody, async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            // Uploading is its own durable operation. Parsing can fail later without
            // losing the exact bytes that the operator supplied.
            const metadata = await archiveOutboundSourceFile(database, {
                content: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
                sourceFilename: text(request.query.sourceFilename ?? request.header('x-source-filename')),
                warehouseId: text(request.query.warehouseId) || undefined,
                operator: outboundSourceOperator(response)
            });
            response.status(201);
            sendData(response, metadata);
        } catch (error) {
            if (sendOutboundSourceFileError(response, error)) return;
            throw error;
        }
    });
    app.get('/api/outbound-import/source-files', requireAnyPermission(outboundSourceFilePermissions), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const page = request.query.page === undefined ? 1 : Number(request.query.page);
        if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) {
            sendError(response, 400, 'INVALID_PAGE', '请选择有效的页码。');
            return;
        }
        const result = await listOutboundSourceFiles(database, { page, pageSize: 20 });
        response.setHeader('Cache-Control', 'no-store');
        sendData(response, { files: result.files.map((file) => ({ ...file, canDownload: canDownloadOutboundSource(response) })), total: result.total });
    });
    app.get('/api/outbound-import/monthly-data', requireAnyPermission(outboundSourceFilePermissions), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const page = request.query.page === undefined ? 1 : Number(request.query.page);
        if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) {
            sendError(response, 400, 'INVALID_PAGE', '请选择有效的页码。');
            return;
        }
        const result = await listOutboundMonthlyData(database, page);
        const canExport = hasApiPermission(response, 'export.excel') || hasApiPermission(response, 'reconciliation.export');
        response.setHeader('Cache-Control', 'no-store');
        sendData(response, { ...result, months: result.months.map((month) => ({ ...month, canExport })) });
    });
    app.get('/api/outbound-import/monthly-data/export', requireAnyPermission(outboundSourceFilePermissions), requireAnyPermission(['export.excel', 'reconciliation.export']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const warehouseId = text(request.query.warehouseId);
        const month = text(request.query.month);
        try {
            const workbook = await buildOutboundMonthlyDataWorkbook(database, warehouseId, month, hasApiPermission(response, 'quote.field.view'));
            await repositories.audit.record(operatorName(response), 'outbound.monthly-data.export', warehouseId, { warehouseId, month });
            response.setHeader('Cache-Control', 'private, no-store');
            response.setHeader('X-Content-Type-Options', 'nosniff');
            response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`已确认月度出库_${warehouseId}_${month}.xlsx`)}`);
            response.send(workbook);
        } catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.get('/api/outbound-import/source-files/:sourceFileId/download', requireAnyPermission(outboundSourceFilePermissions), requireRoleIds(['system_admin'], '原始文件可能包含未脱敏信息，仅系统管理员可下载。'), requirePermission('quote.field.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const source = await getOutboundSourceFileContent(database, request.params.sourceFileId);
            if (!source) {
                sendError(response, 404, 'OUTBOUND_SOURCE_FILE_NOT_FOUND', '未找到保存的原始文件。');
                return;
            }
            await repositories.audit.record(operatorName(response), 'outbound.source-file.download', source.metadata.sourceFileId, { sourceFileId: source.metadata.sourceFileId });
            response.setHeader('Cache-Control', 'no-store');
            response.setHeader('X-Content-Type-Options', 'nosniff');
            response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            response.setHeader('Content-Disposition', `attachment; filename="outbound-source.xlsx"; filename*=UTF-8''${encodeURIComponent(source.metadata.sourceFilename).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)}`);
            response.send(source.content);
        } catch (error) {
            if (sendOutboundSourceFileError(response, error)) return;
            throw error;
        }
    });
    function outboundWorkbookSelection(request: express.Request): OutboundWorkbookSelection {
        const fieldsJson = text(request.query.fields ?? request.header('x-outbound-fields'));
        let fields: OutboundWorkbookSelection['fields'];
        if (fieldsJson) {
            try {
                const parsed = JSON.parse(fieldsJson);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length === 0) throw new Error('invalid');
                const allowed = new Set(['systemOrderNo', 'sourceDocumentNo', 'sourceSubOrderNo', 'shopName', 'skuCode', 'productName', 'quantity', 'orderNo', 'expressNo', 'paidAt', 'shippedAt', 'salesAmount', 'shippingAddress', 'shippingProvince', 'shippingCity', 'shippingDistrict']);
                if (Object.keys(parsed).some((key) => !allowed.has(key)) || Object.values(parsed).some((value) => typeof value !== 'string')) throw new Error('invalid');
                fields = parsed as OutboundWorkbookSelection['fields'];
            }
            catch {
                throw new Error('XLSX 字段映射格式无效。');
            }
        }
        const headerRowRaw = text(request.query.headerRow ?? request.query.header_row ?? request.header('x-outbound-header-row'));
        const headerRow = headerRowRaw ? Number(headerRowRaw) : undefined;
        if (headerRowRaw && (!Number.isInteger(headerRow) || headerRow! < 1)) {
            throw new Error('XLSX 表头行必须是正整数。');
        }
        return { sheetName: text(request.query.sheetName ?? request.query.sheet_name ?? request.header('x-outbound-sheet-name')), headerRow, fields };
    }
    app.post('/api/outbound-import/inspect-file', requireAnyPermission(['outbound.import', 'salesData.import', 'inventory.manage']), outboundImportFileBody, async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        let source: { metadata: OutboundSourceFileMetadata; content: Buffer } | undefined;
        let sourceAttemptId: string | undefined;
        const attempt = outboundSourceAttempt(request, response, 'inspect');
        try {
            source = await resolveOutboundSource(request, response, database);
            sourceAttemptId = (await appendOutboundSourceFileAttempt(database, source.metadata.sourceFileId, { ...attempt, status: 'started' })).attemptId;
            const sourceFilename = source.metadata.sourceFilename;
            const warehouseId = text(request.query.warehouseId ?? request.query.warehouse_id ?? request.header('x-warehouse-id'));
            const templateId = text(request.query.templateId);
            const template = templateId ? await getImportTemplate(database, templateId) : undefined;
            if (templateId && !template) throw new ImportTemplateError(404, 'IMPORT_TEMPLATE_NOT_FOUND', '所选模板不存在或已经归档。');
            const storedSettings = !template && warehouseId ? await repositories.inventory.getWarehouseImportSettings(warehouseId) : undefined;
            const importSettings = template
                ? outboundSettingsFromTemplate(template)
                : storedSettings && Object.keys(storedSettings).length > 0 ? storedSettings as Parameters<typeof inspectOutboundWorkbookBuffer>[3] : undefined;
            const inspection = inspectOutboundWorkbookBuffer(source.content, sourceFilename, OUTBOUND_WORKBOOK_UPLOAD_LIMITS, importSettings);
            if (template) {
                const selectedSheet = inspection.sheets.find((sheet) => sheet.name === template.sheetName);
                const selectedHeader = selectedSheet?.headerCandidates.find((candidate) => candidate.rowNo === template.headerRow);
                const validation = selectedHeader ? validateImportColumns(template, selectedHeader.columns) : undefined;
                if (validation && !validation.valid) {
                    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_COLUMNS_MISSING', `缺少关键列：${validation.missing.map((item) => `“${item.label}”（模板列“${item.expectedColumn}”）`).join('、')}。请补齐后重新上传。`);
                }
            }
            const visibleInspection = hasApiPermission(response, 'quote.field.view') ? inspection : {
                ...inspection,
                sheets: inspection.sheets.map((sheet) => ({
                    ...sheet,
                    headerCandidates: sheet.headerCandidates.map((candidate) => ({
                        ...candidate,
                        sampleRows: candidate.sampleRows.map((sample) => Object.fromEntries(Object.entries(sample).map(([key, value]) => [key, candidate.detectedAmountColumns.includes(key) ? null : value])))
                    }))
                }))
            };
            await completeOutboundSourceFileAttempt(database, sourceAttemptId, { status: 'succeeded' });
            sourceAttemptId = undefined;
            sendData(response, { ...visibleInspection, sourceFileId: source.metadata.sourceFileId });
        }
        catch (error) {
            if (sourceAttemptId) await completeOutboundSourceFileAttempt(database, sourceAttemptId, { status: 'failed', errorCode: error instanceof ImportTemplateError || error instanceof OutboundSourceFileError ? error.code : 'OUTBOUND_IMPORT_XLSX_INVALID' });
            if (source && sendOutboundSourceProcessingError(response, error, source.metadata.sourceFileId)) return;
            if (sendOutboundSourceFileError(response, error)) return;
            const message = error instanceof Error && error.message.startsWith('XLSX ') ? error.message : 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。';
            sendError(response, 422, 'OUTBOUND_IMPORT_XLSX_INVALID', message, source ? { sourceFileId: source.metadata.sourceFileId } : undefined);
        }
    });
    app.post('/api/outbound-import/preview-file', requireAnyPermission(['outbound.import', 'salesData.import', 'inventory.manage']), outboundImportFileBody, async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        let source: { metadata: OutboundSourceFileMetadata; content: Buffer };
        let sourceAttemptId: string | undefined;
        const attempt = outboundSourceAttempt(request, response, 'preview');
        try {
            source = await resolveOutboundSource(request, response, database);
            sourceAttemptId = (await appendOutboundSourceFileAttempt(database, source.metadata.sourceFileId, { ...attempt, status: 'started' })).attemptId;
        } catch (error) {
            if (sendOutboundSourceFileError(response, error)) return;
            throw error;
        }
        const sourceFilename = source.metadata.sourceFilename;
        let parsed: Awaited<ReturnType<typeof parseOutboundWorkbookBuffer>>;
        let templateSnapshot: { templateId: string; templateVersion: number; templateBindingVersion?: number; templateOverride: boolean } | undefined;
        try {
            const warehouseId = text(request.query.warehouseId ?? request.query.warehouse_id ?? request.header('x-warehouse-id'));
            const templateId = text(request.query.templateId);
            const templateOverride = text(request.query.templateOverride) === 'true';
            if (templateOverride) throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_OVERRIDE_DISABLED', '导入只能使用该仓库当前出库模板；如需调整，请先在仓库设置中更新模板。');
            const template = templateId ? await getImportTemplate(database, templateId) : undefined;
            if (templateId && !template) throw new ImportTemplateError(404, 'IMPORT_TEMPLATE_NOT_FOUND', '所选模板不存在或已经归档。');
            const bindingVersionRaw = text(request.query.templateBindingVersion);
            const bindingVersion = bindingVersionRaw ? Number(bindingVersionRaw) : undefined;
            if (bindingVersionRaw && (!Number.isInteger(bindingVersion) || bindingVersion! < 1)) {
                throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_BINDING_VERSION_INVALID', '模板绑定版本无效，请重新选择仓库。');
            }
            if (template && !templateOverride && (!warehouseId || bindingVersion === undefined)) {
                throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_BINDING_REQUIRED', '当前模板校验信息不完整，请重新选择仓库后再导入。');
            }
            if (template && !templateOverride) {
                const binding = await getWarehouseImportTemplateBinding(database, warehouseId, 'outbound');
                if (!binding || binding.templateId !== template.id || binding.bindingVersion !== bindingVersion) {
                    throw new ImportTemplateError(409, 'IMPORT_TEMPLATE_BINDING_CHANGED', '该仓库的当前模板已经更新，请重新加载后再导入。');
                }
            }
            if (template) templateSnapshot = { templateId: template.id, templateVersion: template.version, ...(bindingVersion !== undefined ? { templateBindingVersion: bindingVersion } : {}), templateOverride };
            const storedSettings = !template && warehouseId ? await repositories.inventory.getWarehouseImportSettings(warehouseId) : undefined;
            const importSettings = template
                ? outboundSettingsFromTemplate(template)
                : storedSettings && Object.keys(storedSettings).length > 0 ? storedSettings as Parameters<typeof parseOutboundWorkbookBuffer>[3] : undefined;
            const requestedSelection = outboundWorkbookSelection(request);
            const selection: OutboundWorkbookSelection = template && !templateOverride
                ? { sheetName: template.sheetName, headerRow: template.headerRow, fields: template.fields }
                : requestedSelection;
            const inspection = inspectOutboundWorkbookBuffer(source.content, sourceFilename, OUTBOUND_WORKBOOK_UPLOAD_LIMITS, importSettings);
            if (template) {
                const templateSheet = inspection.sheets.find((sheet) => sheet.name === template.sheetName);
                const templateHeader = templateSheet?.headerCandidates.find((candidate) => candidate.rowNo === template.headerRow);
                if (!templateSheet || !templateHeader) {
                    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_STRUCTURE_MISMATCH', `上传文件与当前模板不一致：需要工作表“${template.sheetName}”第 ${template.headerRow} 行作为表头。请更新模板或更换文件。`);
                }
                const validation = validateImportColumns(template, templateHeader.columns);
                if (!validation.valid) throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_COLUMNS_MISSING', `缺少关键列：${validation.missing.map((item) => `“${item.label}”（模板列“${item.expectedColumn}”）`).join('、')}。请补齐后重新上传。`);
            }
            const clientFingerprint = text(request.query.workbookFingerprint ?? request.header('x-workbook-fingerprint'));
            if (clientFingerprint && clientFingerprint !== inspection.fingerprint) {
                throw new WorkflowError(409, 'OUTBOUND_IMPORT_WORKBOOK_CHANGED', '上传文件已变化，请重新读取工作簿并确认字段映射。');
            }
            if (selection.fields && (!selection.sheetName || !selection.headerRow)) {
                throw new WorkflowError(422, 'OUTBOUND_IMPORT_SELECTION_INVALID', '字段映射必须同时指定工作表和表头行，请重新读取工作簿。');
            }
            const selectedSheet = inspection.sheets.find((sheet) => sheet.name === selection.sheetName);
            const selectedHeader = selectedSheet?.headerCandidates.find((candidate) => candidate.rowNo === selection.headerRow);
            if (selection.fields && (!selectedSheet || !selectedHeader)) {
                throw new WorkflowError(422, 'OUTBOUND_IMPORT_SELECTION_INVALID', '所选工作表或表头行不在当前上传文件中，请重新读取工作簿。');
            }
            const fallbackSheet = inspection.sheets.find((sheet) => sheet.name === importSettings?.sheetName) ?? inspection.sheets[0];
            const fallbackHeader = fallbackSheet?.headerCandidates[0];
            const rawEffectiveSelection: OutboundWorkbookSelection = selection.fields
                ? selection
                : {
                    sheetName: fallbackSheet?.name,
                    headerRow: fallbackHeader?.rowNo,
                    fields: {
                        ...(fallbackHeader?.recommendedFields ?? {}),
                        ...(importSettings?.fields ?? {})
                    }
                };
            const effectiveHeader = inspection.sheets
                .find((sheet) => sheet.name === rawEffectiveSelection.sheetName)
                ?.headerCandidates.find((candidate) => candidate.rowNo === rawEffectiveSelection.headerRow);
            const effectiveSelection: OutboundWorkbookSelection = rawEffectiveSelection.fields && effectiveHeader
                ? { ...rawEffectiveSelection, fields: reconcileOutboundFieldMapping(effectiveHeader.columns, rawEffectiveSelection.fields) }
                : rawEffectiveSelection;
            if (!effectiveSelection.sheetName || !effectiveSelection.headerRow || !effectiveSelection.fields) {
                throw new WorkflowError(422, 'OUTBOUND_IMPORT_MAPPING_REQUIRED', '无法从工作簿识别完整字段映射，请读取工作簿后选择工作表、表头行和必填字段。');
            }
            if (template) validateImportFieldMapping('outbound', effectiveSelection.fields as Record<string, string>);
            // Let the existing warehouse template retain its established missing-header semantics;
            // only a user-supplied selection is treated as a strict one-off mapping.
            const parserSelection = selection.fields ? effectiveSelection : { sheetName: effectiveSelection.sheetName, headerRow: effectiveSelection.headerRow };
            parsed = parseOutboundWorkbookBuffer(source.content, sourceFilename, OUTBOUND_WORKBOOK_UPLOAD_LIMITS, importSettings, parserSelection);
            const regionFieldKeys = ['shippingAddress', 'shippingProvince', 'shippingCity', 'shippingDistrict'] as const;
            const hasCombinedRegion = Boolean(text(effectiveSelection.fields?.shippingAddress));
            const hasAnyStructuredRegion = regionFieldKeys.slice(1).some((key) => text(effectiveSelection.fields?.[key]));
            if (hasCombinedRegion && hasAnyStructuredRegion) {
                throw new WorkflowError(422, 'OUTBOUND_IMPORT_REGION_MODE_CONFLICT', '完整地址与省、市、区分列只能选择一种。');
            }
            (parsed as typeof parsed & { workbookInspection?: typeof inspection; selection?: OutboundWorkbookSelection }).workbookInspection = inspection;
            (parsed as typeof parsed & { workbookInspection?: typeof inspection; selection?: OutboundWorkbookSelection }).selection = effectiveSelection;
        }
        catch (error) {
            await completeOutboundSourceFileAttempt(database, sourceAttemptId!, { status: 'failed', errorCode: error instanceof ImportTemplateError || error instanceof WorkflowError ? error.code : 'OUTBOUND_IMPORT_XLSX_INVALID' });
            if (sendOutboundSourceProcessingError(response, error, source.metadata.sourceFileId)) return;
            const message = error instanceof Error && error.message.startsWith('XLSX ')
                ? error.message
                : 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。';
            sendError(response, 422, 'OUTBOUND_IMPORT_XLSX_INVALID', message, { sourceFileId: source.metadata.sourceFileId });
            return;
        }
        try {
            const requestedAmountGranularity = text(request.query.amountGranularity ?? request.header('x-outbound-amount-granularity'));
            if (requestedAmountGranularity && requestedAmountGranularity !== OUTBOUND_AMOUNT_GRANULARITY) {
                throw new WorkflowError(422, 'OUTBOUND_IMPORT_AMOUNT_GRANULARITY_FIXED', '销售金额固定按同一订单和包裹只计算一次。');
            }
            const previewInput = {
                sourceFilename,
                templateType: parsed.templateType,
                warehouseId: text(request.query.warehouseId ?? request.query.warehouse_id ?? request.header('x-warehouse-id')),
                settlementMonth: text(request.query.settlementMonth ?? request.query.settlement_month ?? request.header('x-settlement-month')),
                dateFrom: text(request.query.dateFrom ?? request.query.date_from),
                dateTo: text(request.query.dateTo ?? request.query.date_to),
                scopeMode: text(request.query.scopeMode ?? request.query.scope_mode),
                writeMode: text(request.query.writeMode ?? request.query.write_mode ?? request.header('x-outbound-write-mode')),
                sourceType: text(request.query.sourceType ?? request.query.source_type ?? request.header('x-source-type')),
                rows: parsed.rows,
                workbookFingerprint: (parsed as typeof parsed & { workbookInspection?: { fingerprint: string } }).workbookInspection?.fingerprint,
                mappingSnapshot: {
                    ...(parsed as typeof parsed & { selection?: OutboundWorkbookSelection }).selection,
                    ...templateSnapshot,
                    detectedAmountColumns: (() => {
                        const inspected = parsed as typeof parsed & { workbookInspection?: Awaited<ReturnType<typeof inspectOutboundWorkbookBuffer>>; selection?: OutboundWorkbookSelection };
                        return inspected.workbookInspection?.sheets.find((sheet) => sheet.name === inspected.selection?.sheetName)?.headerCandidates.find((candidate) => candidate.rowNo === inspected.selection?.headerRow)?.detectedAmountColumns ?? [];
                    })(),
                    amountGranularity: OUTBOUND_AMOUNT_GRANULARITY
                }
            };
            const queued = parsed.rows.length > OUTBOUND_ASYNC_PREVIEW_ROW_THRESHOLD;
            const batch = queued
                ? await queueOutboundImportPreview(database, previewInput, operatorName(response), source.metadata.sourceFileId, sourceAttemptId)
                : await previewOutboundImport(database, previewInput, operatorName(response), source.metadata.sourceFileId, sourceAttemptId);
            sourceAttemptId = undefined;
            response.status(queued ? 202 : 201);
            sendData(response, { ...sanitizeOutboundImportBatch(batch, hasApiPermission(response, 'quote.field.view')), sourceFileId: source.metadata.sourceFileId });
        }
        catch (error) {
            await completeOutboundSourceFileAttempt(database, sourceAttemptId!, { status: 'failed', errorCode: error instanceof WorkflowError || error instanceof OutboundSourceFileError ? error.code : 'OUTBOUND_IMPORT_PREVIEW_FAILED' });
            if (sendOutboundSourceProcessingError(response, error, source.metadata.sourceFileId)) return;
            throw error;
        }
    });
    app.get('/api/sales-data/tasks', requirePermission('salesData.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const canViewSource = hasApiPermission(response, 'salesData.import');
        const platformRows = (await listPlatformOrderBatches(database)).map((row) => ({
            batchId: row.batchId,
            taskType: 'platform_order' as const,
            taskLabel: '平台订单',
            status: row.status,
            sourceFilename: canViewSource ? row.sourceFilename ?? '未记录源文件' : '源文件已隐藏',
            ...(!canViewSource ? { sourceMasked: true } : {}),
            settlementMonth: row.settlementMonth,
            platform: row.platform,
            shopId: row.shopId,
            shopName: row.shopName,
            rowCount: row.rowCount,
            issueCount: row.issueCount,
            createdAt: row.createdAt,
            ...(row.confirmedAt ? { postedAt: row.confirmedAt } : {})
        }));
        const rows = [...await listOutboundImportTaskHistory(database), ...platformRows]
            .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.batchId.localeCompare(left.batchId))
            .slice(0, 100);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/outbound-import/pending', requireAnyPermission(['outbound.view', 'salesData.view', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const page = request.query.page === undefined ? 1 : Number(request.query.page);
        if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) {
            sendError(response, 400, 'INVALID_PAGE', '请选择有效的页码。');
            return;
        }
        const view = request.query.view === undefined ? 'actionable' : text(request.query.view);
        if (view !== 'actionable' && view !== 'history') {
            sendError(response, 400, 'INVALID_OUTBOUND_IMPORT_TASK_VIEW', '任务视图只能选择待处理或历史核对。');
            return;
        }
        sendData(response, await listPendingOutboundImports(database, page, view));
    });
    app.get('/api/outbound-import/batches/:batchId', requireAnyPermission(['outbound.view', 'salesData.view', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        try {
            const batch = await getOutboundImportBatch(database, request.params.batchId);
            if (!batch) {
                sendError(response, 404, 'NOT_FOUND', '找不到这次导入。');
                return;
            }
            if (batch.status === 'processing') scheduleOutboundImportPreview(database, batch.batchId);
            if (batch.status === 'confirming' || batch.status === 'reconciling') {
                scheduleOutboundImportConfirmation(database, batch.batchId, reconcileConfirmedOutboundImport);
            }
            const visibleBatch = hasApiPermission(response, 'outbound.import') || hasApiPermission(response, 'salesData.import') || hasApiPermission(response, 'inventory.manage')
                ? batch
                : {
                    ...readOnlyOutboundImportBatch(batch),
                    ...(hasApiPermission(response, 'platformShop.manage') ? {
                        unmatchedShops: batch.unmatchedShops,
                        // Batch eligibility only; recheck and confirmation still require import permission.
                        recheckable: batch.recheckable
                    } : {})
                };
            sendData(response, sanitizeOutboundImportBatch(visibleBatch, hasApiPermission(response, 'quote.field.view')));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
    });
    app.post('/api/outbound-import/batches/:batchId/recheck', requireAnyPermission(['outbound.import', 'salesData.import', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        let sourceAttemptId: string | undefined;
        try {
            const current = await getOutboundImportBatch(database, request.params.batchId);
            if (current?.recoveryTask?.taskState === 'completed_elsewhere' && current.recoveryTask.relatedBatchId) {
                sendError(response, 409, 'OUTBOUND_IMPORT_COMPLETED_ELSEWHERE', '相同原件及导入设置已经由另一个批次完成，请查看完成记录，不要重复检查。', {
                    relatedBatchId: current.recoveryTask.relatedBatchId
                });
                return;
            }
            const queued = Boolean(current && current.rowCount > OUTBOUND_ASYNC_PREVIEW_ROW_THRESHOLD);
            if (current?.status === 'previewed') {
                sourceAttemptId = await beginOutboundBatchSourceAttempt(database, response, request.params.batchId, 'recheck');
            }
            const batch = queued
                ? await queueOutboundImportRecheck(database, request.params.batchId, operatorName(response), sourceAttemptId)
                : await recheckOutboundImport(database, request.params.batchId, operatorName(response), sourceAttemptId);
            if (!batch) {
                sendError(response, 404, 'NOT_FOUND', '找不到这次导入。');
                return;
            }
            sourceAttemptId = undefined;
            if (queued) response.status(202);
            sendData(response, sanitizeOutboundImportBatch(batch, hasApiPermission(response, 'quote.field.view')));
        }
        catch (error) {
            if (sourceAttemptId) await completeOutboundSourceFileAttempt(database, sourceAttemptId, { status: 'failed', errorCode: outboundSourceFailureCode(error, 'OUTBOUND_IMPORT_RECHECK_FAILED') });
            if (sendOutboundSourceFileError(response, error)) return;
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
    });
    app.post('/api/outbound-import/confirm', requireAnyPermission(['outbound.import', 'salesData.import', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        let sourceAttemptId: string | undefined;
        try {
            const input = request.body as Record<string, unknown>;
            const id = text(input.batchId ?? input.batch_id);
            const current = id ? await getOutboundImportBatch(database, id) : undefined;
            if (current?.recoveryTask?.taskState === 'completed_elsewhere' && current.recoveryTask.relatedBatchId) {
                sendError(response, 409, 'OUTBOUND_IMPORT_COMPLETED_ELSEWHERE', '相同原件及导入设置已经由另一个批次完成，请查看完成记录，不要重复确认。', {
                    relatedBatchId: current.recoveryTask.relatedBatchId
                });
                return;
            }
            const queued = Boolean(current && current.rowCount > OUTBOUND_ASYNC_CONFIRM_ROW_THRESHOLD
                && ['previewed', 'confirming', 'reconciling'].includes(current.status));
            if (!queued && id && current?.status === 'previewed') {
                sourceAttemptId = await beginOutboundBatchSourceAttempt(database, response, id, 'confirm');
            }
            let batch = queued
                ? await queueOutboundImportConfirmation(database, input, operatorName(response), outboundSourceOperator(response))
                : await confirmOutboundImport(database, { ...input, backgroundConfirmation: true, sourceAttemptId }, operatorName(response));
            if (!batch) {
                sendError(response, 404, 'NOT_FOUND', '找不到这次导入。');
                return;
            }
            // Outbound confirmation is already a live write path. Monthly replacement can
            // physically remove orders that are absent from the new full snapshot, so their
            // reconciliation projection must be refreshed regardless of the future-write gate.
            if (queued) {
                scheduleOutboundImportConfirmation(database, batch.batchId, reconcileConfirmedOutboundImport);
                sourceAttemptId = undefined;
                response.status(202);
            }
            else {
                await reaggregateAffectedOrders(database, {
                    type: 'outbound_batch',
                    batchId: id
                }, {
                    name: operatorName(response),
                    id: (response.locals.user as AuthenticatedUser | undefined)?.id
                });
                if (batch.status === 'confirmed') {
                    if (sourceAttemptId) await completeOutboundSourceFileAttempt(database, sourceAttemptId, { status: 'succeeded', batchId: id });
                }
                else {
                    await finalizeOutboundImportConfirmation(database, id, sourceAttemptId);
                }
                sourceAttemptId = undefined;
                batch = { ...batch, status: 'confirmed', processing: undefined };
            }
            sendData(response, sanitizeOutboundImportBatch(batch, hasApiPermission(response, 'quote.field.view')));
        }
        catch (error) {
            if (sourceAttemptId) await completeOutboundSourceFileAttempt(database, sourceAttemptId, { status: 'failed', errorCode: outboundSourceFailureCode(error, 'OUTBOUND_IMPORT_CONFIRM_FAILED') });
            if (sendOutboundSourceFileError(response, error)) return;
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
    });
    app.get('/api/outbound-dashboard/shop-sku', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const rows = await listOutboundDashboardShopSku(database, request.query as Record<string, unknown>);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/outbound-dashboard/sku', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const rows = await listOutboundDashboardSku(database, request.query as Record<string, unknown>);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/outbound-dashboard/summary', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        sendData(response, await getOutboundDashboardSummary(database, request.query as Record<string, unknown>));
    });
    app.get('/api/outbound-dashboard/regions', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        sendData(response, await listOutboundDashboardRegions(
            database,
            request.query as Record<string, unknown>,
            hasApiPermission(response, 'sales.view') && request.query.includeAmounts !== 'false'
        ));
    });
    app.get('/api/outbound-dashboard/region-corrections', requireAnyPermission(['outbound.import', 'salesData.import', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const rows = await listOutboundRegionCorrections(database, request.query as Record<string, unknown>);
        sendData(response, rows, { total: rows.length });
    });
    app.patch('/api/outbound-dashboard/region-corrections/:lineId', requireAnyPermission(['outbound.import', 'salesData.import', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await saveOutboundRegionCorrection(database, request.params.lineId, request.body as Record<string, unknown>, operatorName(response)));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.get('/api/sales-regions/options', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), (request, response) => {
        const level = text(request.query.level);
        if (!['province', 'city', 'district'].includes(level)) {
            sendError(response, 422, 'REGION_LEVEL_INVALID', '地域层级必须是省、市或区县。');
            return;
        }
        sendData(response, listSalesRegionOptions(level as 'province' | 'city' | 'district', text(request.query.parentCode ?? request.query.parent_code)));
    });
    app.get('/api/outbound-dashboard/warehouse', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const rows = await listOutboundDashboardWarehouse(database, request.query as Record<string, unknown>);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/outbound-dashboard/product', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const rows = await listOutboundDashboardProduct(database, request.query as Record<string, unknown>);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/outbound-dashboard/shop-product', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const rows = await listOutboundDashboardShopProduct(database, request.query as Record<string, unknown>);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/outbound-dashboard/filters', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        sendData(response, await listOutboundDashboardFilters(database));
    });
    app.get('/api/outbound-dashboard/lines', requireAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const result = await listOutboundDashboardLines(database, request.query as Record<string, unknown>, {
            canViewSourceValues: hasApiPermission(response, 'sales.view'),
            canViewQuoteAmounts: hasApiPermission(response, 'quote.field.view'),
            canViewCost: hasApiPermission(response, 'cost.field.view'),
            canViewPrice: hasApiPermission(response, 'price.field.view'),
            canViewProfit: hasApiPermission(response, 'profit.field.view')
        });
        sendData(response, result.rows, { total: result.total, page: result.page, pageSize: result.pageSize });
    });
    app.get('/api/reconciliation/filters', requirePermission('reconciliation.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        sendData(response, await listOutboundDashboardFilters(database));
    });
    app.get('/api/reconciliation/lines', requirePermission('reconciliation.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const result = await listOutboundDashboardLines(database, request.query as Record<string, unknown>, {
            canViewSourceValues: hasApiPermission(response, 'reconciliation.source.field.view'),
            canViewQuoteAmounts: hasApiPermission(response, 'reconciliation.amount.field.view'),
            canViewCost: hasApiPermission(response, 'cost.field.view'),
            canViewPrice: hasApiPermission(response, 'price.field.view'),
            canViewProfit: hasApiPermission(response, 'profit.field.view')
        });
        sendData(response, result.rows, { total: result.total, page: result.page, pageSize: result.pageSize });
    });
    app.get('/api/outbound-dashboard/reconciliation-summary', requirePermission('reconciliation.view'), requirePermission('reconciliation.amount.field.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        sendData(response, await getOutboundReconciliationSummary(database, request.query as Record<string, unknown>, {
            canViewSourceValues: hasApiPermission(response, 'reconciliation.source.field.view'),
            canViewQuoteAmounts: true,
            canViewCost: false,
            canViewPrice: false,
            canViewProfit: false
        }));
    });
    app.get('/api/outbound-dashboard/lines/export', requirePermission('reconciliation.view'), requirePermission('reconciliation.export'), async (request, response) => {
        const dateFrom = strictIsoCalendarDate(request.query.dateFrom ?? request.query.date_from);
        const dateTo = strictIsoCalendarDate(request.query.dateTo ?? request.query.date_to);
        if (!dateFrom || !dateTo || dateFrom > dateTo || dateFrom.slice(0, 7) !== dateTo.slice(0, 7)) {
            sendError(response, 422, 'OUTBOUND_EXPORT_DATE_RANGE_INVALID', '导出必须指定同一自然月内的有效开始和结束日期。');
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const canViewAmounts = hasApiPermission(response, 'reconciliation.amount.field.view');
            const result = await listOutboundDashboardLines(
                database,
                { ...request.query, dateFrom, dateTo } as Record<string, unknown>,
                {
                    canViewSourceValues: hasApiPermission(response, 'reconciliation.source.field.view'),
                    canViewQuoteAmounts: canViewAmounts,
                    canViewCost: hasApiPermission(response, 'cost.field.view'),
                    canViewPrice: hasApiPermission(response, 'price.field.view'),
                    canViewProfit: hasApiPermission(response, 'profit.field.view')
                },
                { allRows: true, maxRows: outboundDashboardExportMaxRows }
            );
            const workbook = await buildOutboundReconciliationWorkbook(result.rows, canViewAmounts);
            const filename = outboundReconciliationFilename(dateFrom.slice(0, 7));
            response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
            response.setHeader('Cache-Control', 'private, no-store');
            response.send(workbook);
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.get('/api/outbound-dashboard/remark-options', requirePermission('reconciliation.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        sendData(response, await listOutboundRemarkOptions(database));
    });
    app.post('/api/outbound-dashboard/remark-options', requirePermission('reconciliation.settings.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const body = request.body as Record<string, unknown>;
        try {
            sendData(response, await createOutboundRemarkOption(database, body, operatorName(response)));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.patch('/api/outbound-dashboard/remark-options/:optionId', requirePermission('reconciliation.settings.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await updateOutboundRemarkOption(database, request.params.optionId, request.body as Record<string, unknown>, operatorName(response)));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.patch('/api/outbound-dashboard/lines/:lineId/remark', requirePermission('reconciliation.edit'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const canManageAmounts = hasApiPermission(response, 'reconciliation.amount.field.view');
        const body = request.body as Record<string, unknown>;
        if (!canManageAmounts && ['amountInputCents', 'amount_input_cents', 'reconciledAmountCents', 'reconciled_amount_cents'].some((key) => key in body)) {
            sendError(response, 403, 'PERMISSION_DENIED', '当前账号不能维护对账金额。');
            return;
        }
        try {
            sendData(response, await saveOutboundLineRemark(database, request.params.lineId, body, operatorName(response), { canManageAmounts }));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.put('/api/outbound-dashboard/amount-groups/:groupId/allocations', requirePermission('reconciliation.edit'), (_request, response) => {
        sendError(response, 410, 'OUTBOUND_ALLOCATION_RETIRED', '手动拆分包裹金额功能已停用，历史分配和锁账金额保持不变。');
    });
    app.post('/api/outbound-dashboard/duplicate-issues/:issueId/resolve', requirePermission('sales.view'), requireAnyPermission(['outbound.import', 'salesData.import', 'inventory.manage']), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await resolveOutboundDuplicateIssue(database, {
                ...(request.body as Record<string, unknown>), issueId: request.params.issueId
            }, operatorName(response)));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) return;
            throw error;
        }
    });
    app.get('/api/sales-data-workspace/amounts', requirePermission('sales.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        sendData(response, await getSalesDataWorkspaceAmounts(database, request.query as Record<string, unknown>));
    });
    app.get('/api/sales-dashboard/summary', requirePermission('sales.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const rows = await listSalesDashboardSummary(database, request.query as Record<string, unknown>);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/sales-dashboard-v2/summary', requirePermission('sales.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        sendData(response, await getNetSalesSummary(database, request.query as Record<string, unknown>));
    });
    app.get('/api/sales-dashboard-v2/filter-options', requireAnyPermission(['sales.view', 'salesData.view']), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        sendData(response, await listNetSalesFilterOptions(database));
    });
    app.get('/api/sales-dashboard-v2/trend', requirePermission('sales.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const rows = await listNetSalesTrend(database, request.query as Record<string, unknown>);
        sendData(response, rows, { total: rows.length });
    });
    app.get('/api/sales-dashboard-v2/dimensions', requirePermission('sales.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        const result = await listNetSalesDimensions(database, request.query as Record<string, unknown>, hasApiPermission(response, 'quote.field.view'));
        sendData(response, result.rows, {
            total: result.total,
            page: result.page,
            pageSize: result.pageSize
        });
    });
    app.get('/api/sales-dashboard-v2/data-quality', requirePermission('sales.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database)
            return;
        sendData(response, await getNetSalesDataQuality(database, request.query as Record<string, unknown>));
    });
    app.get('/api/sales-orders', requirePermission('sales.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const result = await listSalesOrders(database, request.query as Record<string, unknown>);
        sendData(response, result.rows, { total: result.total, page: result.page, pageSize: result.pageSize });
    });
    app.post('/api/sales-orders', requirePermission('sales.import'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        try {
            const orders = await createManualSalesOrders(database, request.body as Record<string, unknown>, operatorName(response));
            response.status(201);
            sendData(response, orders);
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
    });
    app.get('/api/sales-refunds', requirePermission('sales.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        sendData(response, await listSalesRefunds(database, request.query as Record<string, unknown>));
    });
    app.get('/api/sales-owner-rules', requirePermission('sales.rule.manage'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const rows = await listOwnerAssignmentRules(database);
        sendData(response, rows, { total: rows.length });
    });
    app.post('/api/sales-owner-rules', requirePermission('sales.rule.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        try {
            const rule = await createOwnerAssignmentRule(database, request.body as Record<string, unknown>, operatorName(response));
            response.status(201);
            sendData(response, rule);
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
    });
    app.patch('/api/sales-owner-rules/:ruleId', requirePermission('sales.rule.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        try {
            const rule = await updateOwnerAssignmentRule(database, request.params.ruleId, request.body as Record<string, unknown>, operatorName(response));
            if (!rule) {
                sendError(response, 404, 'NOT_FOUND', '销售负责人规则不存在。');
                return;
            }
            sendData(response, rule);
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
    });
    app.post('/api/corrections', requirePermission('sales.import'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        let row: Awaited<ReturnType<typeof createCorrection>>;
        try {
            row = await createCorrection(database, request.body as Record<string, unknown>, operatorName(response));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
        response.status(201);
        sendData(response, row);
    });
    app.post('/api/month-close', requirePermission('monthClose.lock'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const batch = await createMonthCloseBatch(database, request.body as Record<string, unknown>, operatorName(response));
        response.status(201);
        sendData(response, batch);
    });
    app.get('/api/month-close/:settlementMonth', requirePermission('monthClose.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        const batch = await getMonthCloseBatch(database, request.params.settlementMonth);
        if (!batch) {
            sendError(response, 404, 'NOT_FOUND', '月结批次不存在。');
            return;
        }
        sendData(response, batch);
    });
    app.get('/api/month-close/:settlementMonth/preflight', requirePermission('monthClose.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await getSalesMonthClosePreflight(database, request.params.settlementMonth));
        } catch (error) {
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.post('/api/month-close/:settlementMonth/lock', requirePermission('monthClose.lock'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        try {
            sendData(response, await lockMonthClose(database, request.params.settlementMonth, operatorName(response), captureOutboundReconciliationSnapshot));
        } catch (error) {
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.get('/api/sales-attributions/user-options', requirePermission('sales.attribution.view'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        sendData(response, await listSalesAttributionUsers(database));
    });
    app.get('/api/sales-attributions', requirePermission('sales.attribution.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await listSalesAttributions(database, request.query.month));
        } catch (error) {
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.post('/api/sales-attributions/preview', requirePermission('sales.attribution.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await previewSalesAttributions(database, request.body as Record<string, unknown>));
        } catch (error) {
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.post('/api/sales-attributions/assign', requirePermission('sales.attribution.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await assignSalesAttributions(database, request.body as Record<string, unknown>, operatorName(response)));
        } catch (error) {
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.get('/api/sales-monthly-stats/salespeople', requirePermission('salesMonthlyStats.manage'), async (_request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        sendData(response, await listSalesMonthlyStatsSalespeople(database));
    });
    app.get('/api/sales-monthly-stats', requirePermission('salesMonthlyStats.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await getSalesMonthlyStatsOverview(database, queryText(request.query.settlementMonth) ?? request.query.month));
        } catch (error) {
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.get('/api/sales-monthly-stats/previews', requirePermission('salesMonthlyStats.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const result = await listPendingSalesMonthlyStatsPreviews(database, {
                settlementMonth: queryText(request.query.settlementMonth),
                page: queryText(request.query.page),
                pageSize: queryText(request.query.pageSize)
            });
            sendData(response, result.rows, result.meta);
        } catch (error) {
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.get('/api/sales-monthly-stats/previews/:previewId', requirePermission('salesMonthlyStats.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            sendData(response, await getPendingSalesMonthlyStatsPreview(database, request.params.previewId));
        } catch (error) {
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    const salesMonthlyStatsRawBody = express.raw({
        type: (request) => {
            const contentType = String(request.headers['content-type'] ?? '').toLowerCase();
            return contentType.length === 0
                || contentType.includes('octet-stream')
                || contentType.includes('spreadsheet')
                || contentType.includes('excel')
                || contentType.includes('zip');
        },
        limit: '20mb'
    });
    app.post('/api/sales-monthly-stats/previews', requirePermission('salesMonthlyStats.manage'), salesMonthlyStatsRawBody, async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const operator = response.locals.user as AuthenticatedUser;
        try {
            const result = await previewSalesMonthlyStatsImport(
                database,
                Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
                {
                    settlementMonth: queryText(request.query.settlementMonth),
                    salespersonUserId: queryText(request.query.salespersonUserId),
                    sourceFilename: queryText(request.query.sourceFilename) ?? request.header('x-source-filename')
                },
                { id: operator.id, name: operatorName(response) }
            );
            response.status(201);
            sendData(response, result);
        } catch (error) {
            if (sendSettlementMonthLockedError(response, error, queryText(request.query.settlementMonth) ?? '')) return;
            if (sendWorkflowError(response, error)) return;
            if (error instanceof Error && (error.message.startsWith('XLSX ') || error.message === 'INVALID_XLSX_ZIP')) {
                sendError(response, 422, 'SALES_MONTHLY_STATS_XLSX_INVALID', error.message === 'INVALID_XLSX_ZIP' ? 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。' : error.message);
                return;
            }
            throw error;
        }
    });
    app.post('/api/sales-monthly-stats/previews/:previewId/confirm', requirePermission('salesMonthlyStats.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const operator = response.locals.user as AuthenticatedUser;
        try {
            sendData(response, await confirmSalesMonthlyStatsPreview(database, request.params.previewId, { id: operator.id, name: operatorName(response) }));
        } catch (error) {
            if (sendSettlementMonthLockedError(response, error)) return;
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.put('/api/sales-monthly-stats/people/:personId/fees', requirePermission('salesMonthlyStats.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const operator = response.locals.user as AuthenticatedUser;
        try {
            const body = (request.body ?? {}) as Record<string, unknown>;
            sendData(response, await replaceSalesMonthlyStatsFees(database, request.params.personId, body.fees, { id: operator.id, name: operatorName(response) }));
        } catch (error) {
            if (sendSettlementMonthLockedError(response, error)) return;
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.delete('/api/sales-monthly-stats/people/:personId', requirePermission('salesMonthlyStats.manage'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        const operator = response.locals.user as AuthenticatedUser;
        try {
            sendData(response, await deleteSalesMonthlyStatsPerson(database, request.params.personId, { id: operator.id, name: operatorName(response) }));
        } catch (error) {
            if (sendSettlementMonthLockedError(response, error)) return;
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.get('/api/sales-monthly-stats/people/:personId/source-file', requirePermission('salesMonthlyStats.view'), async (request, response) => {
        const database = requireDatabase(initialized.database, response);
        if (!database) return;
        try {
            const file = await getSalesMonthlyStatsPersonSourceFile(database, request.params.personId);
            if (!file) {
                sendError(response, 404, 'SOURCE_FILE_NOT_RETAINED', '该月度统计记录未保留原始上传附件，请使用导出表格功能。');
                return;
            }
            const encodedFilename = encodeURIComponent(file.sourceFilename);
            response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            response.setHeader('Content-Disposition', `attachment; filename="${encodedFilename}"; filename*=UTF-8''${encodedFilename}`);
            response.send(file.buffer);
        } catch (error) {
            if (!sendWorkflowError(response, error)) throw error;
        }
    });
    app.post('/api/performance-attributions', requirePermission('performance.edit'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        let row: Awaited<ReturnType<typeof createPerformanceAttribution>>;
        try {
            row = await createPerformanceAttribution(database, request.body as Record<string, unknown>, operatorName(response));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
        response.status(201);
        sendData(response, sanitizeProfitRecord(row, hasApiPermission(response, 'profit.field.view')));
    });
    app.post('/api/commission/preview', requirePermission('commission.preview'), (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        try {
            const preview = previewCommission(request.body as Record<string, unknown>);
            if (!cacheCommissionPreview(preview, response)) {
                sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再执行提成试算。');
                return;
            }
            sendData(response, sanitizeProfitRecord(preview, hasApiPermission(response, 'profit.field.view')));
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
    });
    app.post('/api/commission/snapshot', requirePermission('commission.preview'), async (request, response) => {
        if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
            return;
        }
        const database = requireDatabase(initialized.database, response);
        if (!database) {
            return;
        }
        let row: Awaited<ReturnType<typeof snapshotCommission>>;
        try {
            const input = request.body as Record<string, unknown>;
            const previewId = bodyText(input, 'previewId');
            const userId = (response.locals.user as AuthenticatedUser | undefined)?.id;
            const sessionJti = response.locals.authClaims?.jti as string | undefined;
            pruneExpiredCommissionPreviews();
            const previewEntry = commissionPreviews.get(previewId);
            if (!previewEntry || !userId || !sessionJti || previewEntry.userId !== userId || previewEntry.sessionJti !== sessionJti) {
                sendError(response, 400, 'INVALID_COMMISSION_PREVIEW', '提成试算不存在或已失效，请重新试算。');
                return;
            }
            row = await snapshotCommission(database, { ...input, preview: previewEntry.preview }, operatorName(response));
            commissionPreviews.delete(previewId);
        }
        catch (error) {
            if (sendWorkflowError(response, error)) {
                return;
            }
            throw error;
        }
        response.status(201);
        sendData(response, sanitizeProfitRecord(row, hasApiPermission(response, 'profit.field.view')));
    });
    app.get('/api/users/me', sendCurrentUser);
    app.get('/api/users', requirePermission('system.view'), async (_request, response) => {
        const users = await (await repositories.users.listUsers()).map((user) => withEffectivePermissions(user));
        sendData(response, users, { total: users.length });
    });
    app.post('/api/users', requirePermission('user.manage'), async (request, response) => {
        if (hasForbiddenUserPasswordWrite(request.body)) {
            sendError(response, 400, 'PASSWORD_UPDATE_NOT_ALLOWED', '管理员只能设置一次性初始密码，不能直接写入用户正式密码。');
            return;
        }
        const input = request.body as Record<string, unknown>;
        if (!hasExplicitUserRole(input)) {
            sendError(response, 400, 'USER_ROLE_REQUIRED', '新建用户必须显式选择有效角色。');
            return;
        }
        const operator = switchOperator(response);
        const roles = await repositories.users.listRoles();
        const requestedRole = roleFromUserInput(roles, input);
        if (!requestedRole) {
            sendError(response, 400, 'INVALID_USER_ROLE', '用户角色不存在，请选择有效角色。');
            return;
        }
        if (requestedRole.status !== '启用') {
            sendError(response, 409, 'TARGET_ROLE_DISABLED', '目标角色已停用，不能分配给用户。');
            return;
        }
        if (!operator || !roleWithinActorCeiling(operator, assignedPermissionsForActor(roles, operator), requestedRole)) {
            sendError(response, 403, 'USER_ROLE_ASSIGNMENT_FORBIDDEN', '不能分配超出当前操作者授权上限的角色。');
            return;
        }
        const user = await repositories.users.createUser(input, operatorName(response), { actorId: operator?.id ?? '' });
        response.status(201);
        sendData(response, user);
    });
    app.patch('/api/users/:userId', requirePermission('user.manage'), async (request, response) => {
        if (hasForbiddenUserPasswordWrite(request.body)) {
            sendError(response, 400, 'PASSWORD_UPDATE_NOT_ALLOWED', '管理员只能设置一次性初始密码，不能直接写入用户正式密码。');
            return;
        }
        const input = request.body as Record<string, unknown>;
        const operator = switchOperator(response);
        const roles = await repositories.users.listRoles();
        const existingUser = await (await repositories.users.listUsers()).find((user) => user.id === request.params.userId);
        if (!existingUser) {
            sendError(response, 404, 'NOT_FOUND', '用户不存在。');
            return;
        }
        const currentRole = findManageableRoleById(roles, existingUser.roleId);
        const actorPermissions = operator ? assignedPermissionsForActor(roles, operator) : [];
        if (!operator || (currentRole && !roleWithinActorCeiling(operator, actorPermissions, currentRole))) {
            sendError(response, 403, 'USER_ROLE_ASSIGNMENT_FORBIDDEN', '不能管理超出当前操作者授权上限的用户。');
            return;
        }
        if (hasExplicitUserRole(input)) {
            const requestedRole = roleFromUserInput(roles, input);
            if (!requestedRole) {
                sendError(response, 400, 'INVALID_USER_ROLE', '用户角色不存在，请选择有效角色。');
                return;
            }
            if (requestedRole.status !== '启用') {
                sendError(response, 409, 'TARGET_ROLE_DISABLED', '目标角色已停用，不能分配给用户。');
                return;
            }
            if (!roleWithinActorCeiling(operator, actorPermissions, requestedRole)) {
                sendError(response, 403, 'USER_ROLE_ASSIGNMENT_FORBIDDEN', '不能分配超出当前操作者授权上限的角色。');
                return;
            }
        }
        else if (Object.prototype.hasOwnProperty.call(input, 'role') || Object.prototype.hasOwnProperty.call(input, 'roleId')) {
            sendError(response, 400, 'INVALID_USER_ROLE', '用户角色不存在，请选择有效角色。');
            return;
        }
        if (operator?.id === existingUser.id && (
            (Object.prototype.hasOwnProperty.call(input, 'status') && input.status !== existingUser.status) ||
            (hasExplicitUserRole(input) && roleFromUserInput(roles, input)?.id !== existingUser.roleId) ||
            Object.prototype.hasOwnProperty.call(input, 'initialPassword')
        )) {
            sendError(response, 409, 'SELF_USER_SECURITY_UPDATE_FORBIDDEN', '不能修改自己的角色、启停状态或初始密码；个人密码请在我的账号修改，授权调整请交由其他管理员处理。');
            return;
        }
        const user = await repositories.users.updateUser(request.params.userId, input, operatorName(response), { actorId: operator?.id ?? '' });
        if (!user) {
            sendError(response, 404, 'NOT_FOUND', '用户不存在。');
            return;
        }
        sendData(response, user);
    });
    app.delete('/api/users/:userId', requirePermission('user.manage'), async (request, response) => {
        const operator = switchOperator(response);
        if (operator?.id === request.params.userId) {
            sendError(response, 409, 'SELF_USER_DELETE_FORBIDDEN', '不能删除当前登录账号。');
            return;
        }
        const roles = await repositories.users.listRoles();
        const existingUser = await (await repositories.users.listUsers()).find((user) => user.id === request.params.userId);
        const currentRole = existingUser ? findManageableRoleById(roles, existingUser.roleId) : undefined;
        if (existingUser && (!operator || (currentRole && !roleWithinActorCeiling(operator, assignedPermissionsForActor(roles, operator), currentRole)))) {
            sendError(response, 403, 'USER_ROLE_ASSIGNMENT_FORBIDDEN', '不能管理超出当前操作者授权上限的用户。');
            return;
        }
        const user = await repositories.users.deleteUser(request.params.userId, operatorName(response), { actorId: operator?.id ?? '' });
        if (!user) {
            sendError(response, 404, 'NOT_FOUND', '用户不存在。');
            return;
        }
        sendData(response, user);
    });
    app.get('/api/roles', requirePermission('system.view'), async (_request, response) => {
        const roles = await repositories.users.listRoles();
        sendData(response, roles.map((role) => ({ ...role,
            effectivePermissions: role.status === '启用' ? effectivePermissionsForPages(role.permissions, role.visiblePages) : []
        })), { total: roles.length });
    });
    app.get('/api/role-templates', requirePermission('system.view'), (_request, response) => {
        sendData(response, defaultRoleTemplates);
    });
    app.get('/api/access-capabilities', requirePermission('system.view'), async (_request, response) => {
        sendData(response, accessCapabilities.map(({ id, group, label, description, levels }) => ({
            id,
            group,
            label,
            description,
            levels
        })));
    });
    app.get('/api/roles/:roleId/access-profile', requirePermission('system.view'), async (request, response) => {
        const roles = await repositories.users.listRoles();
        const role = findManageableRoleById(roles, request.params.roleId);
        if (!role) {
            sendError(response, 404, 'NOT_FOUND', '角色不存在。');
            return;
        }
        sendData(response, {
            role,
            profile: deriveAccessProfile(role.permissions)
        });
    });
    app.patch('/api/roles/:roleId/access-profile', requirePermission('role.manage'), async (request, response) => {
        const input = request.body as Record<string, unknown>;
        const operator = switchOperator(response);
        const roles = await repositories.users.listRoles();
        const existingRole = findManageableRoleById(roles, request.params.roleId);
        if (!existingRole) {
            sendError(response, 404, 'NOT_FOUND', '角色不存在。');
            return;
        }
        if (existingRole.id === 'system_admin') {
            sendError(response, 403, 'SYSTEM_ROLE_IMMUTABLE', '内置系统管理员角色不可修改；请创建受限管理员角色承接日常授权。');
            return;
        }
        if (operator?.roleId === existingRole.id) {
            sendError(response, 403, 'SELF_ROLE_PERMISSION_UPDATE_FORBIDDEN', '不能修改当前操作者自身角色的权限。');
            return;
        }
        const actorPermissions = operator ? assignedPermissionsForActor(roles, operator) : [];
        if (!operator || !roleWithinActorCeiling(operator, actorPermissions, existingRole)) {
            sendError(response, 403, 'ROLE_PERMISSION_ESCALATION', '不能维护超出当前操作者授权上限的角色。');
            return;
        }
        if (!input.profile || typeof input.profile !== 'object' || Array.isArray(input.profile)) {
            sendError(response, 400, 'INVALID_ACCESS_PROFILE', '请通过业务权限矩阵提交有效的权限档位。');
            return;
        }
        if (Object.entries(input.profile).some(([id, level]) =>
            !accessCapabilities.some((capability) => capability.id === id && capability.levels.includes(level)))) {
            sendError(response, 400, 'INVALID_ACCESS_PROFILE', '权限档位或业务能力不存在，请刷新后重试。');
            return;
        }
        const next = applyAccessProfile(existingRole.permissions, input.profile as AccessProfile, existingRole.visiblePages ?? null);
        if (sendRoleDependencyError(response, next.permissions)) {
            return;
        }
        if (!permissionsWithinActorCeiling(operator, actorPermissions, next.permissions)) {
            sendError(response, 403, 'ROLE_PERMISSION_ESCALATION', '不能授予当前操作者未拥有或无权维护的权限。');
            return;
        }
        const role = await repositories.users.updateRole(request.params.roleId, {
            permissions: next.permissions,
            visiblePages: next.visiblePages,
            accessProfile: next.profile
        }, operatorName(response), { actorId: operator?.id ?? '' });
        if (!role) {
            sendError(response, 404, 'NOT_FOUND', '角色不存在。');
            return;
        }
        sendData(response, {
            role,
            profile: deriveAccessProfile(next.permissions)
        });
    });
    app.post('/api/roles', requirePermission('role.manage'), async (request, response) => {
        const input = request.body as Record<string, unknown>;
        if (!validateRolePermissionInput(response, input)) return;
        const permissions = permissionsFromRoleInput(input);
        if (sendRoleDependencyError(response, permissions)) {
            return;
        }
        const operator = switchOperator(response);
        const roles = await repositories.users.listRoles();
        if (!operator || !permissionsWithinActorCeiling(operator, assignedPermissionsForActor(roles, operator), permissions)) {
            sendError(response, 403, 'ROLE_PERMISSION_ESCALATION', '不能授予当前操作者未拥有或无权维护的权限。');
            return;
        }
        const role = await repositories.users.createRole(input, operatorName(response), { actorId: operator?.id ?? '' });
        response.status(201);
        sendData(response, role);
    });
    app.patch('/api/roles/:roleId', requirePermission('role.manage'), async (request, response) => {
        const input = request.body as Record<string, unknown>;
        const operator = switchOperator(response);
        const roles = await repositories.users.listRoles();
        const existingRole = findManageableRoleById(roles, request.params.roleId);
        if (!existingRole) {
            sendError(response, 404, 'NOT_FOUND', '角色不存在。');
            return;
        }
        if (operator?.roleId === existingRole.id && Object.prototype.hasOwnProperty.call(input, 'permissions')) {
            sendError(response, 403, 'SELF_ROLE_PERMISSION_UPDATE_FORBIDDEN', '不能修改当前操作者自身角色的权限。');
            return;
        }
        if (operator?.roleId === existingRole.id && Object.prototype.hasOwnProperty.call(input, 'visiblePages')) {
            sendError(response, 403, 'SELF_ROLE_VISIBILITY_UPDATE_FORBIDDEN', '不能修改当前操作者自身角色的页面可见性，请由另一名系统管理员处理。');
            return;
        }
        if (operator?.roleId === existingRole.id &&
            Object.prototype.hasOwnProperty.call(input, 'status') &&
            String(input.status) !== String(existingRole.status ?? '启用')) {
            sendError(response, 403, 'SELF_ROLE_STATUS_UPDATE_FORBIDDEN', '不能修改当前操作者自身角色的启停状态，请由另一名系统管理员处理。');
            return;
        }
        if (existingRole.id === 'system_admin') {
            sendError(response, 403, 'SYSTEM_ROLE_IMMUTABLE', '内置系统管理员角色不可修改；请创建受限管理员角色承接日常授权。');
            return;
        }
        const actorPermissions = operator ? assignedPermissionsForActor(roles, operator) : [];
        if (!operator || !roleWithinActorCeiling(operator, actorPermissions, existingRole)) {
            sendError(response, 403, 'ROLE_PERMISSION_ESCALATION', '不能维护超出当前操作者授权上限的角色。');
            return;
        }
        if (!validateRolePermissionInput(response, input, existingRole)) return;
        const permissions = permissionsFromRoleInput(input, existingRole);
        if (sendRoleDependencyError(response, permissions)) {
            return;
        }
        if (!permissionsWithinActorCeiling(operator, actorPermissions, permissions)) {
            sendError(response, 403, 'ROLE_PERMISSION_ESCALATION', '不能授予当前操作者未拥有或无权维护的权限。');
            return;
        }
        const role = await repositories.users.updateRole(request.params.roleId, input, operatorName(response), { actorId: operator?.id ?? '' });
        if (!role) {
            sendError(response, 404, 'NOT_FOUND', '角色不存在。');
            return;
        }
        sendData(response, role);
    });
    app.delete('/api/roles/:roleId', requirePermission('role.manage'), async (request, response) => {
        const operator = switchOperator(response);
        const roles = await repositories.users.listRoles();
        const existingRole = findManageableRoleById(roles, request.params.roleId);
        if (existingRole?.id === 'system_admin') {
            sendError(response, 403, 'SYSTEM_ROLE_IMMUTABLE', '内置系统管理员角色不可删除。');
            return;
        }
        if (existingRole && (!operator || !roleWithinActorCeiling(operator, assignedPermissionsForActor(roles, operator), existingRole))) {
            sendError(response, 403, 'ROLE_PERMISSION_ESCALATION', '不能管理超出当前操作者授权上限的角色。');
            return;
        }
        const role = await repositories.users.deleteRole(request.params.roleId, operatorName(response), { actorId: operator?.id ?? '' });
        if (!role) {
            sendError(response, 404, 'NOT_FOUND', '角色不存在。');
            return;
        }
        if (role.deleteBlocked === 'assigned_users') {
            sendError(response, 409, 'ROLE_HAS_ASSIGNED_USERS', `仍有 ${Number(role.assignedUsers ?? 0)} 个用户绑定该角色，请先将全部关联用户迁移到其他角色。`);
            return;
        }
        sendData(response, role);
    });
    app.get('/api/permissions', requirePermission('system.view'), async (_request, response) => {
        const permissions = canonicalPermissions;
        const permissionPageMap = Object.fromEntries(permissions.map((permission) => [permission, [...mappedPagesForPermission(permission)]]));
        const dependencies = Object.fromEntries(permissions.map((permission) => [permission, [...(permissionDependencies[permission as keyof typeof permissionDependencies] ?? [])]]));
        sendData(response, permissions.map((permission) => ({
            id: permission,
            pages: permissionPageMap[permission],
            dependencies: dependencies[permission],
            ...metadataForPermission(permission)
        })), { total: permissions.length, permissionPageMap });
    });
    app.get('/api/audit-logs', requirePermission('audit.view'), requireRoleIds(['system_admin'], '只有系统管理员可以查看操作日志。'), async (request, response) => {
        const limit = boundedQueryInt(request.query.limit, 200, 500, 1);
        const offset = boundedQueryInt(request.query.offset, 0, Number.MAX_SAFE_INTEGER);
        const from = normalizedAuditTimeFilter(request.query.from, 'from');
        const to = normalizedAuditTimeFilter(request.query.to, 'to');
        if (from === null || to === null) {
            sendError(response, 400, 'INVALID_AUDIT_TIME_FILTER', '操作日志时间筛选必须是有效日期时间。');
            return;
        }
        const result = await repositories.audit.listAuditLogs({
            limit,
            offset,
            from,
            to,
            operator: queryText(request.query.operator),
            actionPrefix: queryText(request.query.action)
        });
        const rows = result.rows.map((row) => ({
            ...row,
            page: resolveAuditActionPage(row.action),
            payload: sanitizeAuditPayload(row.payload, response)
        }));
        sendData(response, rows, { total: result.total, pageSize: limit, page: Math.floor(offset / limit) + 1 });
    });
    app.get('/api/login-records', requirePermission('audit.view'), requireRoleIds(['system_admin'], '只有系统管理员可以查看操作日志。'), async (request, response) => {
        const limit = boundedQueryInt(request.query.limit, 200, 500, 1);
        const offset = boundedQueryInt(request.query.offset, 0, Number.MAX_SAFE_INTEGER);
        const result = await repositories.audit.listLoginRecords({ limit, offset, user: queryText(request.query.user) });
        sendData(response, result.rows, { total: result.total, pageSize: limit, page: Math.floor(offset / limit) + 1 });
    });
    app.get('/api/login-records/:jti/actions', requirePermission('audit.view'), requireRoleIds(['system_admin'], '只有系统管理员可以查看操作日志。'), async (request, response) => {
        const sessionJti = request.params.jti.trim();
        if (!sessionJti) {
            sendError(response, 400, 'INVALID_SESSION_JTI', '会话标识不能为空。');
            return;
        }
        const rows = await (await repositories.audit.listSessionActions(sessionJti)).map((row) => ({
            ...row,
            page: resolveAuditActionPage(row.action),
            payload: sanitizeAuditPayload(row.payload, response)
        }));
        sendData(response, rows, { total: rows.length });
    });
    app.use(notFound);
    app.use(errorHandler);
    if (initialized.database) void resumeOutboundImportPreviews(initialized.database).catch((error) => {
        backendLogger.error({ event: 'outbound_import_resume_failed', phase: 'preview', error: safeErrorMetadata(error) });
    });
    if (initialized.database) void resumeOutboundImportConfirmations(initialized.database, reconcileConfirmedOutboundImport).catch((error) => {
        backendLogger.error({ event: 'outbound_import_resume_failed', phase: 'confirmation', error: safeErrorMetadata(error) });
    });
    if (initialized.database) void resumeWarehouseShopMappingJobs(initialized.database, saveWarehouseShopMappingJob).catch((error) => {
        backendLogger.error({ event: 'warehouse_shop_mapping_jobs_resume_failed', error: safeErrorMetadata(error) });
    });
    return app;
}
