import cors, { type CorsOptions } from 'cors';
import type { Request, Response } from 'express';
import express from 'express';
import { verifyPassword } from './auth/password.js';
import { signAuthToken } from './auth/token.js';
import { loadConfig, type BackendConfig } from './config.js';
import { openStagingDatabase, type StagingDatabase } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { createSqliteRepositories } from './db/repositories/sqliteRepositories.js';
import { seedStagingDatabase } from './db/seed.js';
import type { AuthenticatedUser, ProductCatalogKind, RepositoryBundle } from './db/types.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { requestContext } from './middleware/requestContext.js';
import { requirePermission } from './middleware/rbac.js';
import { sendData, sendError } from './types.js';
import {
  confirmSalesImport,
  createCorrection,
  createMonthCloseBatch,
  createPerformanceAttribution,
  getMonthCloseBatch,
  lockMonthClose,
  previewCommission,
  previewSalesImport,
  isSettlementMonthLocked,
  snapshotCommission,
  WorkflowError
} from './workflows/trialWorkflows.js';
import {
  createManualSalesOrders,
  createOwnerAssignmentRule,
  listOwnerAssignmentRules,
  listSalesDashboardSummary,
  listSalesOrders,
  listSalesRefunds,
  SalesOperationError,
  updateOwnerAssignmentRule
} from './workflows/salesOperations.js';

interface CreateAppOptions {
  repositories?: RepositoryBundle;
  database?: StagingDatabase;
  dbPath?: string;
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

function createDefaultRepositories(dbPath: string) {
  const database = openStagingDatabase(dbPath);
  runMigrations(database);
  seedStagingDatabase(database);
  return {
    database,
    repositories: createSqliteRepositories(database)
  };
}

function switchOperator(response: Response): AuthenticatedUser | undefined {
  return (response.locals.actorUser as AuthenticatedUser | undefined) ?? response.locals.user;
}

function canSwitchAccount(response: Response, user: AuthenticatedUser | undefined = response.locals.user) {
  const operator = switchOperator(response) ?? user;
  return Boolean(operator && operator.status === '启用' && !operator.passwordResetRequired && operator.permissions.includes('user.manage'));
}

function sanitizeUser(user: AuthenticatedUser, options: { canSwitchAccount?: boolean } = {}) {
  return {
    id: user.id,
    loginAccount: user.loginAccount,
    email: user.email,
    name: user.name,
    roleId: user.roleId,
    roleLabel: user.roleLabel,
    status: user.status,
    permissions: user.permissions,
    passwordSet: user.passwordSet,
    passwordResetRequired: user.passwordResetRequired,
    canSwitchAccount: Boolean(options.canSwitchAccount)
  };
}

function sendCurrentUser(_request: Request, response: Response) {
  if (!response.locals.user) {
    sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
    return;
  }

  sendData(response, sanitizeUser(response.locals.user, { canSwitchAccount: canSwitchAccount(response) }));
}

function signSessionToken(user: AuthenticatedUser, config: BackendConfig, actor?: AuthenticatedUser) {
  const actorClaims =
    actor && actor.id !== user.id
      ? {
          actorSub: actor.id,
          actorRoleId: actor.roleId,
          actorTokenVersion: actor.tokenVersion
        }
      : {};
  return signAuthToken(
    {
      sub: user.id,
      roleId: user.roleId,
      tokenVersion: user.tokenVersion,
      ...actorClaims
    },
    config.authSecret,
    config.authTokenTtlSeconds
  );
}

function operatorName(response: Response) {
  const user = response.locals.user as AuthenticatedUser | undefined;
  const actor = response.locals.actorUser as AuthenticatedUser | undefined;
  if (actor && user && actor.id !== user.id) {
    return `${actor.name}（代 ${user.name}）`;
  }
  return user?.name ?? '系统';
}

function hasForbiddenUserPasswordWrite(input: unknown) {
  if (!input || typeof input !== 'object') {
    return false;
  }
  const payload = input as Record<string, unknown>;
  return (
    Object.prototype.hasOwnProperty.call(payload, 'password') ||
    Object.prototype.hasOwnProperty.call(payload, 'passwordHash') ||
    Object.prototype.hasOwnProperty.call(payload, 'passwordSet') ||
    Object.prototype.hasOwnProperty.call(payload, 'passwordResetRequired')
  );
}

function hasApiPermission(response: Response, permission: string) {
  return Boolean(response.locals.user?.permissions.includes(permission));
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

function sanitizeProductDetail<T extends { costVersions?: SnapshotVersion[]; priceVersions?: SnapshotVersion[] }>(product: T, allowed: boolean) {
  if (allowed) {
    return product;
  }
  return {
    ...product,
    costVersions: sanitizeSnapshotVersions(product.costVersions ?? [], false),
    priceVersions: sanitizeSnapshotVersions(product.priceVersions ?? [], false)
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

function hasInvalidBodyNumberRange(body: unknown, keys: string[], options: { min?: number; max?: number; inclusiveMin?: boolean } = {}) {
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
const inventorySensitiveFieldKeys = ['currentCost', 'remainingValue'];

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

function sanitizeInventoryRows<T extends Record<string, unknown>>(rows: T[], allowed: boolean) {
  if (allowed) {
    return rows;
  }
  return rows.map((row) => {
    const sanitized = { ...row };
    inventorySensitiveFieldKeys.forEach((key) => {
      delete sanitized[key];
    });
    return sanitized;
  });
}

const profitFieldKeys = new Set([
  'netSales',
  'salesAmount',
  'refunds',
  'grossProfit',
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

function sanitizeProfitRecord<T extends Record<string, unknown>>(row: T, allowed: boolean): T {
  if (allowed) {
    return row;
  }
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => {
      if (profitFieldKeys.has(key) && typeof value === 'number') {
        return [key, null];
      }
      if (Array.isArray(value)) {
        return [
          key,
          value.map((item) => (item && typeof item === 'object' && !Array.isArray(item) ? sanitizeProfitRecord(item as Record<string, unknown>, false) : item))
        ];
      }
      if (value && typeof value === 'object') {
        return [key, sanitizeProfitRecord(value as Record<string, unknown>, false)];
      }
      return [key, value];
    })
  ) as T;
}

function sanitizeProfitRows<T extends Record<string, unknown>>(rows: T[], allowed: boolean) {
  return allowed ? rows : rows.map((row) => sanitizeProfitRecord(row, false));
}

const auditAlwaysRedactedKeys = new Set(['password', 'passwordHash', 'initialPassword', 'currentPassword', 'newPassword']);
const auditOmittedKeys = new Set(['raw']);
const auditProductKeys = new Set([...costVersionNumberKeys, ...priceVersionNumberKeys, ...inventorySensitiveFieldKeys]);
const auditQuoteKeys = new Set(quoteFieldKeys);
const auditProfitKeys = profitFieldKeys;

function canViewAuditValue(response: Response, key: string) {
  if (auditAlwaysRedactedKeys.has(key)) {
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

const productCatalogKinds = new Set(['brands', 'categories', 'productCodeSegments', 'specifications', 'lifecycleStages']);

function productCatalogKind(value: string) {
  return productCatalogKinds.has(value) ? (value as ProductCatalogKind) : undefined;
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

function rejectLockedSettlementMonth(database: StagingDatabase | undefined, response: Response, settlementMonth: string) {
  if (!isValidSettlementMonth(settlementMonth)) {
    sendError(response, 400, 'INVALID_SETTLEMENT_MONTH', '结算月份必须是有效的 YYYY-MM。');
    return true;
  }
  if (database && isSettlementMonthLocked(database, settlementMonth)) {
    sendError(response, 409, 'SETTLEMENT_MONTH_LOCKED', `结算月份 ${settlementMonth} 已锁账，不能继续写入。`);
    return true;
  }
  return false;
}

function dataJsonRecord(row: { data_json: string } | undefined) {
  return row ? (JSON.parse(row.data_json) as Record<string, unknown>) : undefined;
}

function quoteMonthsAffectedByPlatformShopCascade(database: StagingDatabase | undefined, shopId: string) {
  if (!database) {
    return [];
  }
  const previous = dataJsonRecord(database.database.prepare('SELECT data_json FROM platform_shops WHERE id = ?').get(shopId) as { data_json: string } | undefined);
  if (!previous) {
    return [];
  }
  const months = new Set<string>();
  for (const tableName of ['channel_quotes', 'quote_history'] as const) {
    const rows = database.database.prepare(`SELECT data_json FROM ${tableName}`).all() as Array<{ data_json: string }>;
    for (const jsonRow of rows) {
      const row = dataJsonRecord(jsonRow);
      if (!row) {
        continue;
      }
      const previousShopCode = bodyText(previous, 'shopCode');
      const rowShopCode = bodyText(row, 'shopCode');
      const matchesByCode = Boolean(previousShopCode) && rowShopCode === previousShopCode;
      const matchesByLegacyName = !row.shopCode && row.shop === previous.shop && row.channel === previous.channel;
      if (!matchesByCode && !matchesByLegacyName) {
        continue;
      }
      const settlementMonth = bodyText(row, 'settlementMonth') || bodyText(row, 'settlement_month');
      if (isValidSettlementMonth(settlementMonth)) {
        months.add(settlementMonth);
      }
    }
  }
  return Array.from(months);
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

function sendWorkflowError(response: Response, error: unknown) {
  if (error instanceof WorkflowError) {
    sendError(response, error.statusCode, error.code, error.publicMessage);
    return true;
  }
  if (error instanceof SalesOperationError) {
    sendError(response, error.statusCode, error.code, error.publicMessage);
    return true;
  }
  return false;
}

export function createApp(options: CreateAppOptions = {}) {
  const config = loadConfig();
  const initialized = options.repositories
    ? { database: options.database, repositories: options.repositories }
    : createDefaultRepositories(options.dbPath ?? options.database?.path ?? config.dbPath);
  const repositories = initialized.repositories;
  const app = express();
  const revokedTokenIds = new Set<string>();
  const failedLoginAttempts = new Map<string, { count: number; lockedUntil?: number }>();
  const maxFailedLoginAttempts = 5;
  const loginLockMs = 15 * 60 * 1000;
  const futureWriteApisEnabled = futureWriteApisEnabledAtStartup();
  app.locals.stagingDatabase = initialized.database;

  app.use(cors({ origin: corsOrigin(config) }));
  app.use(express.json({ limit: '1mb' }));
  app.use(requestContext(repositories.users, config.authSecret, revokedTokenIds));
  app.use((request, _response, next) => {
    if (config.environment !== 'test') {
      console.info(`${request.method} ${request.path}`);
    }
    next();
  });

  app.get('/health', (_request, response) => {
    sendData(response, { status: 'ok', environment: config.environment });
  });

  app.post('/api/auth/login', (request, response) => {
    const { loginAccount, email, password } = request.body as { loginAccount?: unknown; email?: unknown; password?: unknown };
    const account = typeof loginAccount === 'string' ? loginAccount : typeof email === 'string' ? email : '';
    if (typeof password !== 'string' || !account.trim() || !password) {
      sendError(response, 400, 'INVALID_LOGIN_PAYLOAD', '请输入登录账号和密码。');
      return;
    }

    const normalizedAccount = account.trim().toLowerCase();
    const attempt = failedLoginAttempts.get(normalizedAccount);
    if (attempt?.lockedUntil && attempt.lockedUntil <= Date.now()) {
      failedLoginAttempts.delete(normalizedAccount);
    } else if (attempt && attempt.count >= maxFailedLoginAttempts) {
      sendError(response, 429, 'LOGIN_RATE_LIMITED', '登录失败次数过多，请稍后再试。');
      return;
    }

    const user = repositories.users.getUserByLoginAccount(account.trim());
    if (!user || !verifyPassword(password, user.passwordHash)) {
      const previous = failedLoginAttempts.get(normalizedAccount);
      const nextCount = (previous?.count ?? 0) + 1;
      failedLoginAttempts.set(normalizedAccount, {
        count: nextCount,
        lockedUntil: nextCount >= maxFailedLoginAttempts ? Date.now() + loginLockMs : previous?.lockedUntil
      });
      sendError(response, 401, 'INVALID_CREDENTIALS', '登录账号或密码不正确。');
      return;
    }

    failedLoginAttempts.delete(normalizedAccount);
    const token = signSessionToken(user, config);
    sendData(response, { token, user: sanitizeUser(user, { canSwitchAccount: canSwitchAccount(response, user) }) });
  });

  app.get('/api/auth/me', sendCurrentUser);

  app.post('/api/auth/switch-user', (request, response) => {
    const currentUser = response.locals.user as AuthenticatedUser | undefined;
    const operator = switchOperator(response);
    if (!currentUser || !operator) {
      sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再切换账户。');
      return;
    }
    if (operator.passwordResetRequired || !operator.permissions.includes('user.manage')) {
      sendError(response, 403, 'FORBIDDEN', '当前账号没有切换账户权限。');
      return;
    }

    const { userId } = request.body as { userId?: unknown };
    if (typeof userId !== 'string' || !userId.trim()) {
      sendError(response, 400, 'INVALID_SWITCH_PAYLOAD', '请选择要切换的用户。');
      return;
    }

    const targetUser = repositories.users.getUserById(userId.trim());
    if (!targetUser) {
      sendError(response, 404, 'NOT_FOUND', '目标用户不存在。');
      return;
    }
    if (targetUser.status !== '启用') {
      sendError(response, 409, 'TARGET_ACCOUNT_DISABLED', '目标用户已停用，不能切换。');
      return;
    }
    if (!targetUser.passwordSet || targetUser.passwordResetRequired) {
      sendError(response, 409, 'TARGET_PASSWORD_RESET_REQUIRED', '目标用户需要先使用初始密码完成个人密码设置。');
      return;
    }

    const token = signSessionToken(targetUser, config, operator);
    sendData(response, { token, user: sanitizeUser(targetUser, { canSwitchAccount: canSwitchAccount(response, targetUser) }) });
  });

  app.post('/api/auth/password', (request, response) => {
    const currentUser = response.locals.user;
    if (!currentUser) {
      sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再修改密码。');
      return;
    }

    const { currentPassword, newPassword } = request.body as { currentPassword?: unknown; newPassword?: unknown };
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || newPassword.trim().length < 8) {
      sendError(response, 400, 'INVALID_PASSWORD_PAYLOAD', '请输入当前密码和至少 8 位的新密码。');
      return;
    }

    const result = repositories.users.changePassword(currentUser.id, currentPassword, newPassword, operatorName(response));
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
      sendData(response, { token, user: sanitizeUser(result.user, { canSwitchAccount: canSwitchAccount(response, result.user) }) });
    }
  });

  app.post('/api/auth/logout', (_request, response) => {
    if (response.locals.authClaims?.jti) {
      revokedTokenIds.add(response.locals.authClaims.jti);
    }
    sendData(response, { message: '已退出登录，前端已清除本地登录凭证。' });
  });

  app.get('/api/products', requirePermission('product.view'), (_request, response) => {
    const rows = repositories.products.listProducts();
    sendData(response, rows, { total: rows.length });
  });

  app.get('/api/product-catalog/options', requirePermission('product.view'), (_request, response) => {
    sendData(response, repositories.productCatalog.listOptions());
  });

  app.post('/api/product-catalog/:kind', requirePermission('product.edit'), (request, response) => {
    const kind = productCatalogKind(request.params.kind);
    if (!kind) {
      sendError(response, 400, 'INVALID_CATALOG_KIND', '目录类型必须是 brands、categories、productCodeSegments、specifications 或 lifecycleStages。');
      return;
    }
    const option = repositories.productCatalog.createOption(kind, request.body as Record<string, unknown>, operatorName(response));
    response.status(201);
    sendData(response, option);
  });

  app.patch('/api/product-catalog/:kind/:optionId', requirePermission('product.edit'), (request, response) => {
    const kind = productCatalogKind(request.params.kind);
    if (!kind) {
      sendError(response, 400, 'INVALID_CATALOG_KIND', '目录类型必须是 brands、categories、productCodeSegments、specifications 或 lifecycleStages。');
      return;
    }
    const option = repositories.productCatalog.updateOption(kind, request.params.optionId, request.body as Record<string, unknown>, operatorName(response));
    if (!option) {
      sendError(response, 404, 'NOT_FOUND', '目录项不存在。');
      return;
    }
    sendData(response, option);
  });

  app.delete('/api/product-catalog/:kind/:optionId', requirePermission('product.edit'), (request, response) => {
    const kind = productCatalogKind(request.params.kind);
    if (!kind) {
      sendError(response, 400, 'INVALID_CATALOG_KIND', '目录类型必须是 brands、categories、productCodeSegments、specifications 或 lifecycleStages。');
      return;
    }
    const option = repositories.productCatalog.deleteOption(kind, request.params.optionId, operatorName(response));
    if (!option) {
      sendError(response, 404, 'NOT_FOUND', '目录项不存在。');
      return;
    }
    sendData(response, option);
  });

  app.get('/api/platform-shops', requirePermission('system.view'), (_request, response) => {
    const rows = repositories.platformShops.listShops();
    sendData(response, rows, { total: rows.length });
  });

  app.patch('/api/platform-shops/:shopId', requirePermission('platformShop.manage'), (request, response) => {
    if (request.body && typeof request.body === 'object' && 'skuMappings' in request.body && !hasAllFiniteBodyNumbers(request.body, ['skuMappings'])) {
      sendError(response, 400, 'INVALID_PLATFORM_SHOP_PAYLOAD', 'SKU 映射数必须是有效数字；空字段不会按 0 保存。');
      return;
    }
    for (const settlementMonth of quoteMonthsAffectedByPlatformShopCascade(initialized.database, request.params.shopId)) {
      if (rejectLockedSettlementMonth(initialized.database, response, settlementMonth)) {
        return;
      }
    }
    const shop = repositories.platformShops.updateShop(request.params.shopId, request.body as Record<string, unknown>, operatorName(response));
    if (!shop) {
      sendError(response, 404, 'NOT_FOUND', '店铺不存在。');
      return;
    }
    sendData(response, shop);
  });

  app.post('/api/products', requirePermission('product.create'), (request, response) => {
    const product = repositories.products.createProduct(request.body as Record<string, unknown>, operatorName(response));
    response.status(201);
    sendData(response, product);
  });

  app.get('/api/products/:productId', requirePermission('product.view'), (request, response) => {
    const product = repositories.products.findProduct(request.params.productId);
    if (!product) {
      sendError(response, 404, 'NOT_FOUND', 'Product not found');
      return;
    }
    sendData(response, sanitizeProductDetail(product, hasApiPermission(response, 'product.field.view')));
  });

  app.patch('/api/products/:productId', requirePermission('product.edit'), (request, response) => {
    const product = repositories.products.updateProduct(request.params.productId, request.body as Record<string, unknown>, operatorName(response));
    if (!product) {
      sendError(response, 404, 'NOT_FOUND', '产品不存在。');
      return;
    }
    sendData(response, product);
  });

  app.put('/api/products/:productId/relations', requirePermission('product.edit'), (request, response) => {
    const relatedProductIds = Array.isArray(request.body?.relatedProductIds) ? request.body.relatedProductIds.map(String) : [];
    const result = repositories.products.replaceProductRelations(request.params.productId, relatedProductIds, operatorName(response));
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

  app.delete('/api/products/:productId', requirePermission('product.edit'), (request, response) => {
    const product = repositories.products.deleteProduct(request.params.productId, operatorName(response));
    if (!product) {
      sendError(response, 404, 'NOT_FOUND', '产品不存在。');
      return;
    }
    sendData(response, product);
  });

  app.get('/api/products/:productId/cost-versions', requirePermission('product.view'), (request, response) => {
    const product = repositories.products.findProduct(request.params.productId);
    if (!product) {
      sendError(response, 404, 'NOT_FOUND', 'Product not found');
      return;
    }
    const rows = sanitizeSnapshotVersions(repositories.products.listCostVersions(request.params.productId), hasApiPermission(response, 'product.field.view'));
    sendData(response, rows, { total: rows.length });
  });

  app.post('/api/products/:productId/cost-versions', requirePermission('cost.edit'), (request, response) => {
    const product = repositories.products.findProduct(request.params.productId);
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
    const version = repositories.products.addCostVersion(request.params.productId, request.body as Record<string, unknown>, operatorName(response));
    if (!version) {
      sendError(response, 404, 'NOT_FOUND', '产品不存在，无法新增成本版本。');
      return;
    }
    response.status(201);
    sendData(response, sanitizeSnapshotVersions([version], hasApiPermission(response, 'product.field.view'))[0]);
  });

  app.get('/api/products/:productId/price-versions', requirePermission('product.view'), (request, response) => {
    const product = repositories.products.findProduct(request.params.productId);
    if (!product) {
      sendError(response, 404, 'NOT_FOUND', 'Product not found');
      return;
    }
    const rows = sanitizeSnapshotVersions(repositories.products.listPriceVersions(request.params.productId), hasApiPermission(response, 'product.field.view'));
    sendData(response, rows, { total: rows.length });
  });

  app.post('/api/products/:productId/price-versions', requirePermission('price.edit'), (request, response) => {
    const product = repositories.products.findProduct(request.params.productId);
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
    if (
      hasInvalidBodyNumberRange(request.body, priceVersionNumberKeys, { min: 0 }) ||
      hasInvalidBodyNumberRange(request.body, ['expectedDealRate'], { min: 0, max: 1 })
    ) {
      sendError(response, 400, 'INVALID_PRICE_VERSION_PAYLOAD', '价格数字不能小于 0，折扣比例必须在 0 到 1 之间。');
      return;
    }
    const version = repositories.products.addPriceVersion(request.params.productId, request.body as Record<string, unknown>, operatorName(response));
    if (!version) {
      sendError(response, 404, 'NOT_FOUND', '产品不存在，无法新增价格版本。');
      return;
    }
    response.status(201);
    sendData(response, sanitizeSnapshotVersions([version], hasApiPermission(response, 'product.field.view'))[0]);
  });

  app.get('/api/sales-units', requirePermission('salesUnit.view'), (request, response) => {
    const productId = typeof request.query.productId === 'string' ? request.query.productId : undefined;
    const rows = repositories.products.listSalesUnits(productId);
    sendData(response, rows, { total: rows.length });
  });

  app.post('/api/sales-units', requirePermission('salesUnit.edit'), (request, response) => {
    const row = repositories.products.createSalesUnit(request.body as Record<string, unknown>, operatorName(response));
    response.status(201);
    sendData(response, row);
  });

  app.patch('/api/sales-units/:salesUnitId', requirePermission('salesUnit.edit'), (request, response) => {
    const row = repositories.products.updateSalesUnit(request.params.salesUnitId, request.body as Record<string, unknown>, operatorName(response));
    if (!row) {
      sendError(response, 404, 'NOT_FOUND', '销售单元不存在。');
      return;
    }
    sendData(response, row);
  });

  app.delete('/api/sales-units/:salesUnitId', requirePermission('salesUnit.edit'), (request, response) => {
    const row = repositories.products.deleteSalesUnit(request.params.salesUnitId, operatorName(response));
    if (!row) {
      sendError(response, 404, 'NOT_FOUND', '销售单元不存在。');
      return;
    }
    sendData(response, row);
  });

  app.get('/api/inventory/warehouses', requirePermission('inventory.view'), (_request, response) => {
    const rows = repositories.inventory.listWarehouses();
    sendData(response, rows, { total: rows.length });
  });

  app.get('/api/inventory/snapshots', requirePermission('inventory.view'), (request, response) => {
    const cutoffDate = typeof request.query.cutoffDate === 'string' ? request.query.cutoffDate : undefined;
    const warehouseId = typeof request.query.warehouseId === 'string' ? request.query.warehouseId : undefined;
    const rows = sanitizeInventoryRows(
      repositories.inventory.listSnapshots({ cutoffDate, warehouseId }),
      hasApiPermission(response, 'product.field.view')
    );
    sendData(response, rows, { total: rows.length });
  });

  app.post('/api/inventory/snapshots/preview', requirePermission('inventory.manage'), (request, response) => {
    const preview = repositories.inventory.previewSnapshots(request.body as Record<string, unknown>);
    const rows = Array.isArray(preview.rows)
      ? sanitizeInventoryRows(preview.rows as Array<Record<string, unknown>>, hasApiPermission(response, 'product.field.view'))
      : preview.rows;
    sendData(response, { ...preview, rows });
  });

  app.post('/api/inventory/snapshots/confirm', requirePermission('inventory.manage'), (request, response) => {
    const settlementMonth = dateScopedSettlementMonthFromBody(request.body, response, 'cutoffDate');
    if (!settlementMonth || rejectLockedSettlementMonth(initialized.database, response, settlementMonth)) {
      return;
    }
    const rows = sanitizeInventoryRows(
      repositories.inventory.confirmSnapshots(request.body as Record<string, unknown>, operatorName(response)),
      hasApiPermission(response, 'product.field.view')
    );
    response.status(201);
    sendData(response, rows, { total: rows.length });
  });

  app.get('/api/channel-quotes', requirePermission('quote.view'), (_request, response) => {
    const rows = sanitizeQuoteRows(repositories.channelQuotes.listQuotes(), hasApiPermission(response, 'quote.field.view'));
    sendData(response, rows, { total: rows.length });
  });

  app.post('/api/channel-quotes', requirePermission('quote.create'), (request, response) => {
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
    if (
      hasInvalidBodyNumberRange(request.body, quoteRequiredNumberKeys, { min: 0, inclusiveMin: false }) ||
      hasInvalidBodyNumberRange(request.body, ['commissionRate', 'fixedFee', 'commissionEstimate'], { min: 0 }) ||
      hasInvalidBodyNumberRange(request.body, ['commissionRate'], { min: 0, max: 1 })
    ) {
      sendError(response, 400, 'INVALID_QUOTE_PAYLOAD', '报价、底价和佣金字段必须是有效的非负数字，报价和底价必须大于 0。');
      return;
    }
    if (rejectLockedSettlementMonth(initialized.database, response, settlementMonth)) {
      return;
    }
    const quote = repositories.channelQuotes.createQuote({ ...(request.body as Record<string, unknown>), settlementMonth }, operatorName(response));
    response.status(201);
    sendData(response, sanitizeQuoteRows([quote], hasApiPermission(response, 'quote.field.view'))[0]);
  });

  app.get('/api/channel-quotes/history', requirePermission('quote.view'), (_request, response) => {
    const rows = sanitizeQuoteRows(repositories.channelQuotes.listQuoteHistory(), hasApiPermission(response, 'quote.field.view'));
    sendData(response, rows, { total: rows.length });
  });

  app.get('/api/channel-quotes/influencer-commissions', requirePermission('quote.view'), (_request, response) => {
    const rows = sanitizeQuoteRows(repositories.channelQuotes.listInfluencerCommissions(), hasApiPermission(response, 'quote.field.view'));
    sendData(response, rows, { total: rows.length });
  });

  app.get('/api/profit-dashboard/summary', requirePermission('profit.view'), (_request, response) => {
    sendData(response, sanitizeProfitRecord(repositories.profit.getSummary(), hasApiPermission(response, 'profit.field.view')));
  });

  app.get('/api/profit-dashboard/channel-contribution', requirePermission('profit.view'), (_request, response) => {
    const rows = sanitizeProfitRows(repositories.profit.listChannelContribution(), hasApiPermission(response, 'profit.field.view'));
    sendData(response, rows, { total: rows.length });
  });

  app.get('/api/profit-dashboard/influencers', requirePermission('profit.view'), (_request, response) => {
    const rows = sanitizeProfitRows(repositories.profit.listInfluencers(), hasApiPermission(response, 'profit.field.view'));
    sendData(response, rows, { total: rows.length });
  });

  app.get('/api/profit-dashboard/sales-units', requirePermission('profit.view'), (_request, response) => {
    const rows = sanitizeProfitRows(repositories.profit.listSalesUnits(), hasApiPermission(response, 'profit.field.view'));
    sendData(response, rows, { total: rows.length });
  });

  app.get('/api/profit-dashboard/expense-ledger', requirePermission('profit.view'), (_request, response) => {
    const rows = sanitizeProfitRows(repositories.profit.listExpenseLedger(), hasApiPermission(response, 'profit.field.view'));
    sendData(response, rows, { total: rows.length });
  });

  app.post('/api/profit-dashboard/expense-ledger', requirePermission('profit.expense.edit'), (request, response) => {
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
    if (rejectLockedSettlementMonth(initialized.database, response, settlementMonth)) {
      return;
    }
    const row = repositories.profit.addExpenseLedger({ ...(request.body as Record<string, unknown>), settlementMonth }, operatorName(response));
    response.status(201);
    sendData(response, sanitizeProfitRecord(row, hasApiPermission(response, 'profit.field.view')));
  });

  app.post('/api/sales-import/preview', requirePermission('sales.import'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    const batch = previewSalesImport(database, request.body as Record<string, unknown>, operatorName(response));
    response.status(201);
    sendData(response, batch);
  });

  app.post('/api/sales-import/confirm', requirePermission('sales.import'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    let batch: ReturnType<typeof confirmSalesImport>;
    try {
      batch = confirmSalesImport(database, request.body as Record<string, unknown>, operatorName(response));
    } catch (error) {
      if (sendWorkflowError(response, error)) {
        return;
      }
      throw error;
    }
    if (!batch) {
      sendError(response, 404, 'NOT_FOUND', '导入批次不存在。');
      return;
    }
    sendData(response, batch);
  });

  app.get('/api/sales-dashboard/summary', requirePermission('sales.view'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    const rows = listSalesDashboardSummary(database, request.query as Record<string, unknown>);
    sendData(response, rows, { total: rows.length });
  });

  app.get('/api/sales-orders', requirePermission('sales.view'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    const result = listSalesOrders(database, request.query as Record<string, unknown>);
    sendData(response, result.rows, { total: result.total, page: result.page, pageSize: result.pageSize });
  });

  app.post('/api/sales-orders', requirePermission('sales.import'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    try {
      const orders = createManualSalesOrders(database, request.body as Record<string, unknown>, operatorName(response));
      response.status(201);
      sendData(response, orders);
    } catch (error) {
      if (sendWorkflowError(response, error)) {
        return;
      }
      throw error;
    }
  });

  app.get('/api/sales-refunds', requirePermission('sales.view'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    sendData(response, listSalesRefunds(database, request.query as Record<string, unknown>));
  });

  app.get('/api/sales-owner-rules', requirePermission('sales.rule.manage'), (_request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    const rows = listOwnerAssignmentRules(database);
    sendData(response, rows, { total: rows.length });
  });

  app.post('/api/sales-owner-rules', requirePermission('sales.rule.manage'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    try {
      const rule = createOwnerAssignmentRule(database, request.body as Record<string, unknown>, operatorName(response));
      response.status(201);
      sendData(response, rule);
    } catch (error) {
      if (sendWorkflowError(response, error)) {
        return;
      }
      throw error;
    }
  });

  app.patch('/api/sales-owner-rules/:ruleId', requirePermission('sales.rule.manage'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    try {
      const rule = updateOwnerAssignmentRule(database, request.params.ruleId, request.body as Record<string, unknown>, operatorName(response));
      if (!rule) {
        sendError(response, 404, 'NOT_FOUND', '销售负责人规则不存在。');
        return;
      }
      sendData(response, rule);
    } catch (error) {
      if (sendWorkflowError(response, error)) {
        return;
      }
      throw error;
    }
  });

  app.post('/api/corrections', requirePermission('sales.import'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    let row: ReturnType<typeof createCorrection>;
    try {
      row = createCorrection(database, request.body as Record<string, unknown>, operatorName(response));
    } catch (error) {
      if (sendWorkflowError(response, error)) {
        return;
      }
      throw error;
    }
    response.status(201);
    sendData(response, row);
  });

  app.post('/api/month-close', requirePermission('monthClose.lock'), (request, response) => {
    if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
      return;
    }
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    const batch = createMonthCloseBatch(database, request.body as Record<string, unknown>, operatorName(response));
    response.status(201);
    sendData(response, batch);
  });

  app.get('/api/month-close/:settlementMonth', requirePermission('monthClose.view'), (request, response) => {
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    const batch = getMonthCloseBatch(database, request.params.settlementMonth);
    if (!batch) {
      sendError(response, 404, 'NOT_FOUND', '月结批次不存在。');
      return;
    }
    sendData(response, batch);
  });

  app.post('/api/month-close/:settlementMonth/lock', requirePermission('monthClose.lock'), (request, response) => {
    if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
      return;
    }
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    sendData(response, lockMonthClose(database, request.params.settlementMonth, operatorName(response)));
  });

  app.post('/api/performance-attributions', requirePermission('performance.edit'), (request, response) => {
    if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
      return;
    }
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    let row: ReturnType<typeof createPerformanceAttribution>;
    try {
      row = createPerformanceAttribution(database, request.body as Record<string, unknown>, operatorName(response));
    } catch (error) {
      if (sendWorkflowError(response, error)) {
        return;
      }
      throw error;
    }
    response.status(201);
    sendData(response, sanitizeProfitRecord(row, hasApiPermission(response, 'profit.field.view')));
  });

  app.post('/api/commission/preview', requirePermission('commission.preview'), (request, response) => {
    try {
      sendData(response, sanitizeProfitRecord(previewCommission(request.body as Record<string, unknown>), hasApiPermission(response, 'profit.field.view')));
    } catch (error) {
      if (sendWorkflowError(response, error)) {
        return;
      }
      throw error;
    }
  });

  app.post('/api/commission/snapshot', requirePermission('commission.preview'), (request, response) => {
    if (!requireFutureWriteApi(response, futureWriteApisEnabled)) {
      return;
    }
    const database = requireDatabase(initialized.database, response);
    if (!database) {
      return;
    }
    let row: ReturnType<typeof snapshotCommission>;
    try {
      row = snapshotCommission(database, request.body as Record<string, unknown>, operatorName(response));
    } catch (error) {
      if (sendWorkflowError(response, error)) {
        return;
      }
      throw error;
    }
    response.status(201);
    sendData(response, row);
  });

  app.get('/api/users/me', sendCurrentUser);

  app.get('/api/users', requirePermission('system.view'), (_request, response) => {
    const users = repositories.users.listUsers();
    sendData(response, users, { total: users.length });
  });

  app.post('/api/users', requirePermission('user.manage'), (request, response) => {
    if (hasForbiddenUserPasswordWrite(request.body)) {
      sendError(response, 400, 'PASSWORD_UPDATE_NOT_ALLOWED', '管理员只能设置一次性初始密码，不能直接写入用户正式密码。');
      return;
    }
    const user = repositories.users.createUser(request.body as Record<string, unknown>, operatorName(response));
    response.status(201);
    sendData(response, user);
  });

  app.patch('/api/users/:userId', requirePermission('user.manage'), (request, response) => {
    if (hasForbiddenUserPasswordWrite(request.body)) {
      sendError(response, 400, 'PASSWORD_UPDATE_NOT_ALLOWED', '管理员只能设置一次性初始密码，不能直接写入用户正式密码。');
      return;
    }
    const user = repositories.users.updateUser(request.params.userId, request.body as Record<string, unknown>, operatorName(response));
    if (!user) {
      sendError(response, 404, 'NOT_FOUND', '用户不存在。');
      return;
    }
    sendData(response, user);
  });

  app.delete('/api/users/:userId', requirePermission('user.manage'), (request, response) => {
    const user = repositories.users.deleteUser(request.params.userId, operatorName(response));
    if (!user) {
      sendError(response, 404, 'NOT_FOUND', '用户不存在。');
      return;
    }
    sendData(response, user);
  });

  app.get('/api/roles', requirePermission('system.view'), (_request, response) => {
    const roles = repositories.users.listRoles();
    sendData(response, roles, { total: roles.length });
  });

  app.post('/api/roles', requirePermission('role.manage'), (request, response) => {
    const role = repositories.users.createRole(request.body as Record<string, unknown>, operatorName(response));
    response.status(201);
    sendData(response, role);
  });

  app.patch('/api/roles/:roleId', requirePermission('role.manage'), (request, response) => {
    const role = repositories.users.updateRole(request.params.roleId, request.body as Record<string, unknown>, operatorName(response));
    if (!role) {
      sendError(response, 404, 'NOT_FOUND', '角色不存在。');
      return;
    }
    sendData(response, role);
  });

  app.delete('/api/roles/:roleId', requirePermission('role.manage'), (request, response) => {
    const role = repositories.users.deleteRole(request.params.roleId, operatorName(response));
    if (!role) {
      sendError(response, 404, 'NOT_FOUND', '角色不存在。');
      return;
    }
    if (role.deleteBlocked === 'assigned_users') {
      sendError(response, 409, 'ROLE_HAS_ASSIGNED_USERS', `仍有 ${Number(role.assignedUsers ?? 0)} 个启用用户绑定该角色，请先显式迁移或停用用户。`);
      return;
    }
    sendData(response, role);
  });

  app.get('/api/permissions', requirePermission('system.view'), (_request, response) => {
    const permissions = repositories.users.listPermissions();
    sendData(response, permissions, { total: permissions.length });
  });

  app.get('/api/audit-logs', requirePermission('audit.view'), (_request, response) => {
    const rows = repositories.audit.listAuditLogs().map((row) => ({
      ...row,
      payload: sanitizeAuditPayload(row.payload, response)
    }));
    sendData(response, rows, { total: rows.length });
  });

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
