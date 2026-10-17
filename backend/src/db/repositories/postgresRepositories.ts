import { correctWarehouseShopHistory } from '../../workflows/warehouseShopCorrection.js';
import { WorkflowError } from '../../workflows/trialWorkflows.js';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import { deriveAccessProfile } from '../../auth/accessProfile.js';
import { hashPassword, verifyPassword } from '../../auth/password.js';
import { auditActionDisplayLabel, effectivePermissionsForPages, resolveAuditActionPage } from '../../auth/pagePermissionMap.js';
import { canonicalPermissions } from '../../auth/permissionCatalog.js';
import { OUTBOUND_AMOUNT_GRANULARITY } from '../../data/salesAmountPolicy.js';
import type { ProductRecord, RoleRecord, VersionRecord } from '../../data/seed.js';
import { normalizeLookupValue, resolveWarehouseShopValues } from '../../workflows/warehouseShopResolution.js';
import { businessDateInShanghai } from '../../workflows/salesData/businessDate.js';
import { acquireAdvisoryTransactionLocks, type StagingDatabase } from '../connection.js';
import { isUniqueViolation, SettlementMonthLockedError } from '../postgresErrors.js';
import type { AuthenticatedUser, AuditListOptions, AuditLogRecord, AuditPageSummary, CreatePlatformShopAliasResult, CreateWarehouseShopMappingResult, LoginRecord, ManagementAuthorization, PlatformShopAliasRecord, PlatformShopDeletionCheck, PlatformShopRecord, PlatformShopType, ProductCatalogKind, ProductCatalogOption, ProductListProjection, ProductListRecord, RepositoryBundle, SalesUnitWarehouseCodeMapping, SalesUnitWarehouseCodePreview, SalesUnitWarehouseCodePreviewRow, WarehouseSalesAmountGranularity, WarehouseSalesRuleRecord, WarehouseSalesRuleStatus, WarehouseShopFieldValueRecord, WarehouseShopMappingRecord, TablePreferenceValue, UserWithPassword } from '../types.js';
type JsonRow = {
    data_json: unknown;
};
type ProductCatalogOptionIds = Partial<Record<ProductCatalogKind, string>>;
type ProductRecordWithCatalogOptionIds = ProductRecord & {
    catalogOptionIds?: ProductCatalogOptionIds;
};
type UserAuthRow = {
    id: string;
    manager_user_id: string | null;
    email: string;
    name: string;
    role_id: string;
    status: string;
    password_hash: string | null;
    role_label: string;
    permissions_json: unknown;
    role_data_json?: unknown;
    data_json: unknown;
};
type AuditLogRow = {
    id: string;
    at: string;
    operator: string;
    action: string;
    target: string;
    data_json: unknown;
    session_jti: string | null;
};
type TablePreferenceRow = {
    scope: 'personal' | 'system';
    value_json: string;
};
const processLocalPreviewSignatureSecret = randomUUID();
const systemAdminMembershipLockKey = 'system-admin-membership';
const productVersionNumericOrderSql = "CASE WHEN version_no ~ '^[Vv][0-9]+$' THEN CAST(SUBSTR(version_no, 2) AS NUMERIC) ELSE -1 END";
function jsonValue<T>(value: unknown): T {
    return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}
function parseJson<T>(row: JsonRow | undefined) {
    return row ? jsonValue<T>(row.data_json) : undefined;
}
function listJson<T>(rows: JsonRow[]) {
    return rows.map((row) => jsonValue<T>(row.data_json));
}
function json(value: unknown) {
    return JSON.stringify(value);
}
function text(value: unknown, fallback = '') {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}
function optionalNumberValue(value: unknown) {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === 'string' && value.trim()) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}
function isBlankNumberInput(value: unknown) {
    return value === undefined || value === null || (typeof value === 'string' && !value.trim());
}
function optionalNonNegativeNumberValue(value: unknown, options: {
    rejectMalformed?: boolean;
} = {}) {
    const parsed = optionalNumberValue(value);
    if (parsed === undefined) {
        if (options.rejectMalformed && !isBlankNumberInput(value)) {
            throw new Error('INVALID_NUMERIC_VALUE');
        }
        return undefined;
    }
    if (parsed !== undefined && parsed < 0) {
        throw new Error('INVALID_NUMERIC_VALUE');
    }
    return parsed;
}
function snapshotNumberValue(snapshot: Record<string, unknown> | undefined, key: string) {
    const value = snapshot?.[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function assignSnapshotNumber(snapshot: Record<string, unknown>, key: string, value: number | undefined) {
    if (value !== undefined) {
        snapshot[key] = value;
    }
}
function roundFinalCost(value: number | undefined) {
    return value === undefined ? undefined : Math.round((value + Number.EPSILON) * 100) / 100;
}
function plainRecord(value: unknown) {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
function stringRecord(value: unknown, allowedKeys: readonly string[]) {
    const record = plainRecord(value);
    if (!record) {
        return undefined;
    }
    const sanitized: Record<string, string> = {};
    const allowed = new Set(allowedKeys);
    for (const [key, rawValue] of Object.entries(record)) {
        if (allowed.has(key) && typeof rawValue === 'string' && rawValue.trim()) {
            sanitized[key] = rawValue.trim();
        }
    }
    return Object.keys(sanitized).length > 0 ? sanitized : undefined;
}
function firstNumberValue(...values: Array<number | undefined>) {
    return values.find((value) => value !== undefined);
}
async function latestVersionRow(db: StagingDatabase, table: 'product_cost_versions' | 'product_price_versions', productId: string) {
    return parseJson<VersionRecord>(await db.database
        .prepare(`SELECT data_json FROM ${table} WHERE product_id = ? ORDER BY effective_from DESC, ${productVersionNumericOrderSql} DESC, version_no DESC LIMIT 1`)
        .get(productId) as JsonRow | undefined);
}
function slug(value: string) {
    return value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_\u4e00-\u9fa5]+/g, '_')
        .replace(/^_+|_+$/g, '');
}
const defaultRoleCodes: Record<string, string> = {
    product_manager: 'PM',
    产品经理: 'PM',
    ecommerce_manager: 'ECM',
    电商经理: 'ECM',
    sales: 'SALES',
    销售: 'SALES',
    sales_assistant: 'SA',
    销售助理: 'SA',
    marketing_manager: 'MKT',
    市场经理: 'MKT',
    supply_chain: 'SCM',
    供应链经理: 'SCM',
    system_admin: 'ADMIN',
    系统管理员: 'ADMIN',
    零售总监: 'ADMIN',
    supervisor: 'SUP',
    Supervisor: 'SUP',
    主管: 'SUP',
    finance: 'FIN',
    财务: 'FIN'
};
function normalizeRoleCode(value: unknown, fallback = 'ROLE') {
    const code = text(value)
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '');
    return code || fallback;
}
function defaultRoleCode(label: string, roleId = '') {
    return normalizeRoleCode(defaultRoleCodes[label] ?? defaultRoleCodes[roleId] ?? roleId, 'ROLE');
}
function nowIso() {
    return new Date().toISOString();
}
const tablePreferenceKeyPattern = /^(?=.{1,200}$)(?=.*[A-Za-z0-9])[A-Za-z0-9._:/,|=-]+$/;
const tableColumnKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
function validatedTableKey(value: string) {
    if (typeof value !== 'string' || !tablePreferenceKeyPattern.test(value)) {
        throw new Error('INVALID_TABLE_KEY');
    }
    return value;
}
function validatedTablePreferenceValue(value: unknown): TablePreferenceValue {
    const record = plainRecord(value);
    if (!record || !Array.isArray(record.columnOrder) || !Array.isArray(record.sorts) || record.columnOrder.length > 1024 || record.sorts.length > 20) {
        throw new Error('INVALID_TABLE_PREFERENCE');
    }
    const columnOrder = record.columnOrder.filter((column): column is string => typeof column === 'string');
    if (columnOrder.length !== record.columnOrder.length ||
        columnOrder.some((column) => !tableColumnKeyPattern.test(column)) ||
        new Set(columnOrder).size !== columnOrder.length) {
        throw new Error('INVALID_TABLE_PREFERENCE');
    }
    const sorts = record.sorts.map((sort) => {
        const entry = plainRecord(sort);
        if (!entry ||
            typeof entry.field !== 'string' ||
            !tableColumnKeyPattern.test(entry.field) ||
            entry.field === 'action' ||
            (entry.direction !== 'asc' && entry.direction !== 'desc')) {
            throw new Error('INVALID_TABLE_PREFERENCE');
        }
        const direction: 'asc' | 'desc' = entry.direction;
        return { field: entry.field, direction };
    });
    if (new Set(sorts.map((sort) => sort.field)).size !== sorts.length) {
        throw new Error('INVALID_TABLE_PREFERENCE');
    }
    const rawHiddenColumnKeys = record.hiddenColumnKeys ?? [];
    if (!Array.isArray(rawHiddenColumnKeys) || rawHiddenColumnKeys.length > 1024) {
        throw new Error('INVALID_TABLE_PREFERENCE');
    }
    const hiddenColumnKeys = rawHiddenColumnKeys.filter((column): column is string => typeof column === 'string');
    if (hiddenColumnKeys.length !== rawHiddenColumnKeys.length ||
        hiddenColumnKeys.some((column) => !tableColumnKeyPattern.test(column) || column === 'action') ||
        new Set(hiddenColumnKeys).size !== hiddenColumnKeys.length) {
        throw new Error('INVALID_TABLE_PREFERENCE');
    }
    const result: TablePreferenceValue = { columnOrder, sorts };
    if (record.hiddenColumnKeys !== undefined) result.hiddenColumnKeys = hiddenColumnKeys;
    if (record.frozenColumns !== undefined) {
        if (!Array.isArray(record.frozenColumns) || record.frozenColumns.length > 1024) {
            throw new Error('INVALID_TABLE_PREFERENCE');
        }
        const frozenKeys = new Set<string>();
        result.frozenColumns = record.frozenColumns.map((selection) => {
            const entry = plainRecord(selection);
            if (!entry || typeof entry.key !== 'string' || !tableColumnKeyPattern.test(entry.key)
                || !columnOrder.includes(entry.key) || frozenKeys.has(entry.key)
                || (entry.side !== 'left' && entry.side !== 'right')) {
                throw new Error('INVALID_TABLE_PREFERENCE');
            }
            frozenKeys.add(entry.key);
            return { key: entry.key, side: entry.side };
        });
    }
    if (record.pinnedColumns !== undefined) {
        if (!Array.isArray(record.pinnedColumns) || record.pinnedColumns.length > 1024) {
            throw new Error('INVALID_TABLE_PREFERENCE');
        }
        const pinnedColumns = record.pinnedColumns.filter((column): column is string => typeof column === 'string');
        if (pinnedColumns.length !== record.pinnedColumns.length
            || pinnedColumns.some((column) => !tableColumnKeyPattern.test(column) || column === 'action' || !columnOrder.includes(column))
            || new Set(pinnedColumns).size !== pinnedColumns.length
            || result.frozenColumns?.some((selection) => pinnedColumns.includes(selection.key))) {
            throw new Error('INVALID_TABLE_PREFERENCE');
        }
        result.pinnedColumns = pinnedColumns;
    }
    if (record.columnWidths === undefined) return result;
    const rawColumnWidths = plainRecord(record.columnWidths);
    if (!rawColumnWidths || Object.keys(rawColumnWidths).length > 1024) {
        throw new Error('INVALID_TABLE_PREFERENCE');
    }
    const columnWidths = Object.fromEntries(Object.entries(rawColumnWidths).map(([column, width]) => {
        if (!tableColumnKeyPattern.test(column) || typeof width !== 'number' || !Number.isFinite(width) || width < 48 || width > 1200) {
            throw new Error('INVALID_TABLE_PREFERENCE');
        }
        return [column, Math.round(width)];
    }));
    return { ...result, columnWidths };
}
function parseStoredTablePreference(valueJson: string) {
    try {
        return validatedTablePreferenceValue(JSON.parse(valueJson));
    }
    catch {
        return undefined;
    }
}
async function audit(db: StagingDatabase, operator: string, action: string, target: string, payload: Record<string, unknown>) {
    await insertAuditLog(db, operator, action, target, payload);
}
const minutePrecisionDateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?:$|Z$|[+-]\d{2}:?\d{2}$)/;
function normalizeAuditTimeFilter(value: string, boundary: 'from' | 'to') {
    const timestamp = Date.parse(value);
    if (Number.isNaN(timestamp)) {
        throw new Error('INVALID_AUDIT_TIME_FILTER');
    }
    const inclusiveTimestamp = boundary === 'to' && minutePrecisionDateTimePattern.test(value) ? timestamp + 59999 : timestamp;
    return new Date(inclusiveTimestamp).toISOString();
}
function toUser(row: UserAuthRow | undefined): UserWithPassword | undefined {
    if (!row) {
        return undefined;
    }
    const data = jsonValue(row.data_json) as Record<string, unknown>;
    const roleData = row.role_data_json ? (jsonValue(row.role_data_json) as Record<string, unknown>) : {};
    const loginAccount = text(data.loginAccount ?? row.email, row.email);
    const email = typeof data.legacyEmail === 'string' ? data.legacyEmail : typeof data.email === 'string' && data.email.includes('@') ? data.email : undefined;
    const visiblePages = Array.isArray(roleData.visiblePages) ? roleData.visiblePages.filter((page): page is string => typeof page === 'string') : null;
    return {
        id: row.id,
        managerUserId: row.manager_user_id ?? null,
        loginAccount,
        email,
        name: row.name,
        roleId: row.role_id,
        roleLabel: row.role_label,
        roleStatus: text(roleData.status, '启用'),
        status: row.status,
        permissions: jsonValue<string[]>(row.permissions_json),
        visiblePages,
        tokenVersion: typeof data.tokenVersion === 'number' ? data.tokenVersion : 0,
        passwordSet: Boolean(row.password_hash),
        passwordResetRequired: data.passwordResetRequired === true,
        passwordHash: row.password_hash
    };
}
function withoutPassword(user: UserWithPassword | undefined): AuthenticatedUser | undefined {
    if (!user) {
        return undefined;
    }
    return {
        id: user.id,
        managerUserId: user.managerUserId ?? null,
        loginAccount: user.loginAccount,
        email: user.email,
        name: user.name,
        roleId: user.roleId,
        roleLabel: user.roleLabel,
        roleStatus: user.roleStatus,
        status: user.status,
        permissions: user.permissions,
        visiblePages: user.visiblePages ?? null,
        tokenVersion: user.tokenVersion,
        passwordSet: user.passwordSet,
        passwordResetRequired: user.passwordResetRequired
    };
}
export function createPostgresRepositories(db: StagingDatabase): RepositoryBundle {
    const archivedStatus = '已归档';
    const legacyUnconfiguredComponentsSummary = ['未配置', '组件'].join('');
    const userSelect = `SELECT
    users.id,
    users.manager_user_id,
    users.email,
    users.name,
    users.role_id,
    users.status,
    users.password_hash,
    roles.label AS role_label,
    roles.permissions_json,
    roles.data_json AS role_data_json,
    users.data_json
  FROM users
  JOIN roles ON roles.id = users.role_id`;
    async function listRoleRows() {
        return listJson<Array<RoleRecord & {
            role?: string;
            sensitiveProfit?: boolean;
            status?: string;
            visiblePages?: string[] | null;
        }>[number]>(await db.database.prepare('SELECT data_json FROM roles ORDER BY label').all() as JsonRow[]).map((role) => ({
            ...role,
            code: normalizeRoleCode(role.code, defaultRoleCode(role.label, role.id)),
            role: role.role ?? role.label,
            sensitiveProfit: role.permissions.includes('profit.field.view'),
            visiblePages: Array.isArray(role.visiblePages) ? role.visiblePages : null,
            status: role.status ?? '启用'
        }));
    }
    async function ownerOptionsByRole(roleLabel: string) {
        return (await db.database.prepare(`${userSelect} WHERE users.status = '启用' AND roles.label = ? ORDER BY users.id`).all(roleLabel) as UserAuthRow[]).map((row) => {
            const data = jsonValue(row.data_json) as Record<string, unknown>;
            return {
                id: row.id,
                name: row.name,
                loginAccount: text(data.loginAccount ?? row.email, row.email),
                role: row.role_label,
                label: `${row.id} / ${row.name}`,
                status: row.status
            };
        });
    }
    async function ownerOptionsByRoles(roleLabels: string[]) {
        const uniqueRoleLabels = [...new Set(roleLabels)];
        if (uniqueRoleLabels.length === 0) return [];
        return (await db.database.prepare(`${userSelect} WHERE users.status = '启用' AND roles.label IN (${uniqueRoleLabels.map(() => '?').join(', ')}) ORDER BY users.id`)
            .all(...uniqueRoleLabels) as UserAuthRow[]).map((row) => {
            const data = jsonValue(row.data_json) as Record<string, unknown>;
            return {
                id: row.id,
                name: row.name,
                loginAccount: text(data.loginAccount ?? row.email, row.email),
                role: row.role_label,
                label: `${row.id} / ${row.name}`,
                status: row.status
            };
        });
    }
    async function platformShopOwnerOptions() {
        return (await db.database
            .prepare(`${userSelect} WHERE users.status = '启用' AND roles.id = 'ecommerce_manager' ORDER BY users.id`)
            .all() as UserAuthRow[])
            .filter((row) => {
            const role = row.role_data_json ? (jsonValue(row.role_data_json) as Record<string, unknown>) : {};
            return text(role.status, '启用') === '启用';
        })
            .map((row) => {
            const data = jsonValue(row.data_json) as Record<string, unknown>;
            return {
                id: row.id,
                name: row.name,
                loginAccount: text(data.loginAccount ?? row.email, row.email),
                role: row.role_label,
                label: `${row.id} / ${row.name}`,
                status: row.status
            };
        });
    }
    function publicOwnerOptions(owners: Array<Awaited<ReturnType<typeof ownerOptionsByRole>>[number]>) {
        return owners.map((owner) => ({
            id: owner.id,
            name: owner.name,
            role: owner.role,
            label: owner.label,
            status: owner.status
        }));
    }
    async function withTransaction<T>(operation: () => Promise<T>): Promise<T> {
        if (db.database.isTransaction) {
            return operation();
        }
        return db.transaction(async () => operation());
    }
    async function lockOpenSettlementMonth(settlementMonth: string) {
        // Advisory lock covers absent month rows; FOR UPDATE makes the month check atomic with repository writes.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`settlement-month:${settlementMonth}`]);
        const batch = await db.database.prepare('SELECT locked FROM month_close_batches WHERE settlement_month = ? FOR UPDATE').get<{ locked: number }>(settlementMonth);
        const snapshot = await db.database.prepare("SELECT locked FROM month_close_snapshots WHERE settlement_month = ? AND snapshot_type = 'month_close' FOR UPDATE").get<{ locked: number }>(settlementMonth);
        if (batch?.locked || snapshot?.locked)
            throw new SettlementMonthLockedError(settlementMonth);
    }
    async function ownerLabelByRole(roleLabel: string, requestedOwner: unknown, fallback = '') {
        const owners = await ownerOptionsByRole(roleLabel);
        const requested = text(requestedOwner);
        const matched = owners.find((owner) => owner.label === requested || owner.id === requested || owner.loginAccount === requested);
        return matched?.label ?? (requested || owners[0]?.label || fallback);
    }
    async function ownerLabelByRoles(roleLabels: string[], requestedOwner: unknown, fallback = '') {
        const owners = await ownerOptionsByRoles(roleLabels);
        const requested = text(requestedOwner);
        const matched = owners.find((owner) => owner.label === requested || owner.id === requested || owner.loginAccount === requested);
        return matched?.label ?? (requested || owners[0]?.label || fallback);
    }
    function canonicalSalesUnitStatus(status: unknown, fallback = '') {
        const normalized = text(status);
        if (normalized === archivedStatus) {
            return archivedStatus;
        }
        if (normalized === '启用' || normalized === '已上架' || normalized === '待发布') {
            return '启用';
        }
        if (normalized === '停用' || normalized === '暂停销售') {
            return '停用';
        }
        return text(fallback);
    }
    function canonicalSalesUnitListingStatus(listingStatus: unknown, fallback = '') {
        const normalized = text(listingStatus);
        if (normalized === '启用' || normalized === '已上架' || normalized === '待发布') {
            return '启用';
        }
        if (normalized === '停用' || normalized === '暂停销售') {
            return '停用';
        }
        return text(fallback);
    }
    function salesUnitStatusForListingStatus(listingStatus: unknown, fallback: string) {
        return canonicalSalesUnitListingStatus(listingStatus, canonicalSalesUnitStatus(fallback, fallback));
    }
    function listingStatusForSalesUnitStatus(status: unknown, fallback = '启用') {
        const normalized = canonicalSalesUnitStatus(status);
        if (normalized === '启用') {
            return '启用';
        }
        if (normalized === '停用') {
            return '停用';
        }
        return canonicalSalesUnitListingStatus(fallback, '启用');
    }
    function hasInputField(input: Record<string, unknown>, field: string) {
        return Object.prototype.hasOwnProperty.call(input, field);
    }
    function normalizedSalesUnitStatus(status: unknown, listingStatus: unknown, fallback: string) {
        if (fallback === archivedStatus) {
            return archivedStatus;
        }
        const requestedStatus = canonicalSalesUnitStatus(status, fallback);
        if (requestedStatus === archivedStatus) {
            return archivedStatus;
        }
        return requestedStatus === '停用' || salesUnitStatusForListingStatus(listingStatus, requestedStatus) === '停用' ? '停用' : '启用';
    }
    function normalizedSalesUnitState(input: Record<string, unknown>, currentListingStatus: unknown, currentStatus: unknown) {
        const hasListingStatus = hasInputField(input, 'listingStatus');
        const hasStatus = hasInputField(input, 'status');
        const currentStatusText = canonicalSalesUnitStatus(currentStatus, '启用');
        const currentListingStatusText = canonicalSalesUnitListingStatus(currentListingStatus, listingStatusForSalesUnitStatus(currentStatusText, '启用'));
        if (currentStatusText === archivedStatus) {
            return {
                listingStatus: currentListingStatusText,
                status: archivedStatus
            };
        }
        if (!hasListingStatus && !hasStatus) {
            const status = currentStatusText === '停用' || currentListingStatusText === '停用' ? '停用' : '启用';
            return {
                listingStatus: listingStatusForSalesUnitStatus(status, currentListingStatusText),
                status
            };
        }
        if (hasStatus) {
            const requestedStatus = canonicalSalesUnitStatus(input.status, currentStatusText);
            const requestedListingStatus = hasListingStatus
                ? canonicalSalesUnitListingStatus(input.listingStatus, listingStatusForSalesUnitStatus(requestedStatus, currentListingStatusText))
                : listingStatusForSalesUnitStatus(requestedStatus, currentListingStatusText);
            if (requestedStatus === archivedStatus) {
                return {
                    listingStatus: requestedListingStatus,
                    status: archivedStatus
                };
            }
            if (requestedStatus === '停用' || requestedListingStatus === '停用') {
                return {
                    listingStatus: '停用',
                    status: '停用'
                };
            }
            return {
                listingStatus: '启用',
                status: '启用'
            };
        }
        const requestedListingStatus = canonicalSalesUnitListingStatus(input.listingStatus, currentListingStatusText);
        const requestedStatus = salesUnitStatusForListingStatus(requestedListingStatus, currentStatusText);
        return {
            listingStatus: requestedListingStatus,
            status: requestedStatus === '停用' ? '停用' : '启用'
        };
    }
    async function normalizeProductRecord(product: ProductRecord) {
        const hasProductOwner = Object.prototype.hasOwnProperty.call(product, 'productOwner');
        return {
            ...product,
            productOwner: hasProductOwner && text(product.productOwner) === '' ? '' : await ownerLabelByRole('产品经理', product.productOwner, product.productOwner)
        };
    }
    function productListRecordFromRow(
        row: JsonRow & { has_references: boolean },
        owners: Awaited<ReturnType<typeof ownerOptionsByRole>>
    ) {
        const product = jsonValue(row.data_json) as ProductRecord;
        const hasOwner = Object.prototype.hasOwnProperty.call(product, 'productOwner');
        const requestedOwner = text(product.productOwner);
        const matchedOwner = owners.find((owner) => owner.label === requestedOwner || owner.id === requestedOwner || owner.loginAccount === requestedOwner);
        const listRecord: ProductListRecord & Record<string, unknown> = {
            ...product,
            productOwner: hasOwner && requestedOwner === '' ? '' : matchedOwner?.label ?? (requestedOwner || owners[0]?.label || product.productOwner),
            hasReferences: row.has_references,
            canHardDelete: product.status === archivedStatus && !row.has_references
        };
        delete listRecord.isCostRequired;
        delete listRecord.maintenanceStatus;
        return listRecord as ProductListRecord;
    }
    async function productReferenceCounts(productId: string) {
        const count = async (sql: string) => Number((await db.database.prepare(sql).get(productId, productId) as {
            count: number;
        } | undefined)?.count ?? 0);
        const singleCount = async (sql: string) => Number((await db.database.prepare(sql).get(productId) as {
            count: number;
        } | undefined)?.count ?? 0);
        return {
            priceCalendars: await singleCount('SELECT COUNT(*) AS count FROM price_calendar_product_links WHERE product_id = ?'),
            costVersions: await singleCount('SELECT COUNT(*) AS count FROM product_cost_versions WHERE product_id = ?'),
            priceVersions: await singleCount('SELECT COUNT(*) AS count FROM product_price_versions WHERE product_id = ?'),
            salesUnits: await singleCount('SELECT COUNT(*) AS count FROM sales_units WHERE product_id = ?') + await singleCount('SELECT COUNT(*) AS count FROM sales_units_optional WHERE product_id = ?'),
            salesUnitComponents: await singleCount('SELECT COUNT(*) AS count FROM sales_unit_components WHERE product_id = ?'),
            inventorySnapshots: await singleCount('SELECT COUNT(*) AS count FROM inventory_snapshots WHERE product_id = ?'),
            productRelations: await count('SELECT COUNT(*) AS count FROM product_relations WHERE product_id = ? OR related_product_id = ?')
        };
    }
    async function productHasReferences(productId: string) {
        const counts = await productReferenceCounts(productId);
        return Object.values(counts).some((count) => count > 0);
    }
    async function normalizeSalesUnitRecord(row: Record<string, unknown>) {
        const referenceCounts = await salesUnitReferenceCounts(row);
        const hasReferences = Object.values(referenceCounts).some((count) => count > 0);
        const components = await salesUnitComponentsForRecord(row);
        const firstComponent = components[0];
        const salesUnitRow = { ...row };
        delete salesUnitRow.externalCodes;
        delete salesUnitRow.warehouseCodes;
        delete salesUnitRow.warehouseCodeSummary;
        delete salesUnitRow.warehouseCodeCount;
        const status = canonicalSalesUnitStatus(row.status, '启用');
        const salesStatus = status === archivedStatus ? archivedStatus : normalizedSalesUnitStatus(status, row.listingStatus, '启用');
        const listingStatus = salesStatus === archivedStatus
            ? '停用'
            : listingStatusForSalesUnitStatus(salesStatus, canonicalSalesUnitListingStatus(row.listingStatus, '启用'));
        const codeReviewStatus = text(row.codeReviewStatus) === 'pending' ? 'pending' : 'confirmed';
        const storedComponentsSummary = text(row.componentsSummary);
        return {
            ...salesUnitRow,
            listingStatus,
            status: salesStatus,
            productId: firstComponent?.productId ?? text(row.productId),
            salesUnitCode: text(row.salesUnitCode),
            codeReviewStatus,
            codeReviewLabel: text(row.codeReviewLabel, codeReviewStatus === 'pending' ? '待校正货品编号与组成产品' : '已人工校正'),
            productCode: firstComponent?.productCode ?? text(row.productCode, text(row.productId)),
            productName: firstComponent?.productName ?? text(row.productName, ''),
            components,
            componentsSummary: storedComponentsSummary === legacyUnconfiguredComponentsSummary
                ? componentsSummary(components)
                : text(storedComponentsSummary, componentsSummary(components)),
            owner: await ownerLabelByRoles(['电商经理', '供应链经理'], row.owner, ''),
            hasReferences,
            canHardDelete: salesStatus === archivedStatus && !hasReferences
        };
    }
    async function salesUnitReferenceCounts(row: Record<string, unknown>) {
        const salesUnitCode = text(row.salesUnitCode);
        const salesUnitId = text(row.salesUnitId ?? row.id);
        const salesUnitName = text(row.name);
        const codeCount = async (sql: string) => Number(salesUnitCode ? (await db.database.prepare(sql).get(salesUnitCode) as {
            count: number;
        } | undefined)?.count ?? 0 : 0);
        const idCount = async (sql: string) => Number(salesUnitId ? (await db.database.prepare(sql).get(salesUnitId) as {
            count: number;
        } | undefined)?.count ?? 0 : 0);
        const warehouseCodeCount = salesUnitId || salesUnitName
            ? Number((await db.database
                .prepare(`SELECT COUNT(*) AS count
                 FROM sales_unit_warehouse_codes
                 WHERE (? <> '' AND sales_unit_id = ?)
                    OR (
                      ? <> ''
                      AND sales_unit_id IS NULL
                      AND product_name = ?
                      AND COALESCE((data_json ->> 'unmatchedSalesUnit')::boolean, false) = false
                    )`)
                .get(salesUnitId, salesUnitId, salesUnitName, salesUnitName) as {
                count: number;
            } | undefined)?.count ?? 0)
            : 0;
        return {
            channelQuotes: await codeCount('SELECT COUNT(*) AS count FROM channel_quotes WHERE sales_unit_code = ?'),
            quoteHistory: await codeCount("SELECT COUNT(*) AS count FROM quote_history WHERE data_json ->> 'salesUnitCode' = ?"),
            salesOrders: await codeCount('SELECT COUNT(*) AS count FROM sales_orders WHERE sales_unit_code = ?'),
            ownerAssignmentRules: await codeCount('SELECT COUNT(*) AS count FROM owner_assignment_rules WHERE sales_unit_code = ?'),
            warehouseCodes: warehouseCodeCount,
            warehouseGoodsInventorySnapshots: await idCount('SELECT COUNT(*) AS count FROM warehouse_goods_inventory_snapshots WHERE goods_id = ?'),
            warehouseOutboundLines: await idCount('SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE sales_unit_id = ?'),
            postedSalesLines: await idCount('SELECT COUNT(*) AS count FROM posted_sales_lines WHERE sales_unit_id = ?'),
            dealerPriceVersions: await idCount('SELECT COUNT(*) AS count FROM dealer_price_versions WHERE sales_unit_id = ?')
        };
    }
    async function listPlatformShopRows() {
        return listJson<PlatformShopRecord>(await db.database
            .prepare(`SELECT (data_json::jsonb - 'canHardDelete' - 'hasReferences' - 'deleteMode') || jsonb_build_object('createdAt',
              to_char(created_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS data_json
              FROM platform_shops ORDER BY channel, shop`)
            .all() as JsonRow[]).map(normalizePlatformShopRecord);
    }
    function normalizePlatformShopRecord(row: PlatformShopRecord): PlatformShopRecord {
        const explicitType = text(row.shopType);
        const shopType: PlatformShopType = explicitType === 'self_operated' || explicitType === 'dealer' || explicitType === 'unclassified'
            ? explicitType
            : text(row.category, '自营') === '自营'
                ? 'self_operated'
                : 'unclassified';
        return {
            ...row,
            category: text(row.category, '自营'),
            shopType
        };
    }
    const warehouseSalesTemplateAmountFields: Record<string, readonly string[]> = {
        runjia_chuzhou: ['订单支付金额'],
        jingfa_chenzhou: ['买家实付']
    };
    async function configuredWarehouseAmountField(warehouseId: string, templateType: string) {
        const row = await db.database.prepare(`SELECT template.data_json
          FROM warehouse_import_template_bindings binding
          INNER JOIN import_template_versions template ON template.id = binding.template_id
          WHERE binding.warehouse_id = ?
            AND binding.import_kind = 'outbound'
            AND template.status = 'active'
          LIMIT 1`).get(warehouseId) as JsonRow | undefined;
        const template = parseJson<{ legacyTemplateType?: string; fields?: { salesAmount?: string } }>(row);
        if (!template) return undefined;
        if (text(template.legacyTemplateType) !== templateType) {
            throw new Error('INVALID_WAREHOUSE_SALES_TEMPLATE');
        }
        return text(template.fields?.salesAmount);
    }
    async function warehouseSalesRuleRows() {
        return listJson<WarehouseSalesRuleRecord>(await db.database
            .prepare(`SELECT current.data_json
           FROM warehouse_sales_rules current
           WHERE current.version_no = (
             SELECT MAX(versioned.version_no)
             FROM warehouse_sales_rules versioned
             WHERE versioned.warehouse_id = current.warehouse_id
               AND versioned.template_type = current.template_type
           )
           ORDER BY current.warehouse_id, current.template_type`)
            .all() as JsonRow[]).map((rule) => ({ ...rule, amountGranularity: OUTBOUND_AMOUNT_GRANULARITY }));
    }
    async function warehouseSalesRuleInput(input: Record<string, unknown>, previous?: WarehouseSalesRuleRecord) {
        if (previous &&
            ((Object.prototype.hasOwnProperty.call(input, 'warehouseId') && text(input.warehouseId) !== previous.warehouseId) ||
                (Object.prototype.hasOwnProperty.call(input, 'templateType') && text(input.templateType) !== previous.templateType))) {
            throw new Error('WAREHOUSE_SALES_RULE_IDENTITY_IMMUTABLE');
        }
        const warehouseId = text(input.warehouseId, previous?.warehouseId ?? '');
        const templateType = text(input.templateType, previous?.templateType ?? '');
        const amountField = text(input.amountField, previous?.amountField ?? '');
        const requestedAmountGranularity = text(input.amountGranularity);
        if (requestedAmountGranularity && requestedAmountGranularity !== OUTBOUND_AMOUNT_GRANULARITY) {
            throw new Error('INVALID_WAREHOUSE_SALES_AMOUNT_GRANULARITY');
        }
        const amountGranularity: WarehouseSalesAmountGranularity = OUTBOUND_AMOUNT_GRANULARITY;
        const effectiveFrom = text(input.effectiveFrom, previous?.effectiveFrom ?? businessDateInShanghai());
        const status = text(input.status, previous?.status ?? 'active') as WarehouseSalesRuleStatus;
        const warehouse = await db.database
            .prepare("SELECT id, name, status FROM warehouses WHERE id = ? AND status <> 'archived' AND status <> '已归档' LIMIT 1")
            .get(warehouseId) as {
            id: string;
            name: string;
            status: string;
        } | undefined;
        if (!warehouse) {
            throw new Error('WAREHOUSE_NOT_FOUND');
        }
        const fallbackFields = warehouseSalesTemplateAmountFields[templateType];
        if (!fallbackFields) {
            throw new Error('INVALID_WAREHOUSE_SALES_TEMPLATE');
        }
        const configuredAmountField = await configuredWarehouseAmountField(warehouseId, templateType);
        const amountFieldMatchesCurrentTemplate = configuredAmountField
            ? amountField === configuredAmountField
            : fallbackFields.includes(amountField);
        const archivesUnchangedHistoricalField = Boolean(previous && status === 'archived' && amountField === previous.amountField);
        if (!amountFieldMatchesCurrentTemplate && !archivesUnchangedHistoricalField) {
            throw new Error('INVALID_WAREHOUSE_SALES_AMOUNT_FIELD');
        }
        const effectiveDate = new Date(`${effectiveFrom}T00:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom) ||
            Number.isNaN(effectiveDate.getTime()) ||
            effectiveDate.toISOString().slice(0, 10) !== effectiveFrom) {
            throw new Error('INVALID_WAREHOUSE_SALES_EFFECTIVE_FROM');
        }
        if (status !== 'active' && status !== 'archived') {
            throw new Error('INVALID_WAREHOUSE_SALES_STATUS');
        }
        return { warehouseId, warehouseName: warehouse.name, templateType, amountField, amountGranularity, effectiveFrom, status };
    }
    async function insertWarehouseSalesRule(input: Record<string, unknown>, operator: string, action: string, previous?: WarehouseSalesRuleRecord) {
        const validated = await warehouseSalesRuleInput(input, previous);
        const versionRow = await db.database
            .prepare('SELECT MAX(version_no) AS version FROM warehouse_sales_rules WHERE warehouse_id = ? AND template_type = ?')
            .get(validated.warehouseId, validated.templateType) as {
            version: number | null;
        } | undefined;
        const version = Number(versionRow?.version ?? 0) + 1;
        const id = `WSR-${randomUUID().slice(0, 12).toUpperCase()}`;
        const createdAt = nowIso();
        const rule: WarehouseSalesRuleRecord = {
            id,
            ...validated,
            version,
            createdAt,
            createdBy: operator
        };
        await db.database
            .prepare(`INSERT INTO warehouse_sales_rules
           (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, rule.warehouseId, rule.templateType, rule.amountField, rule.amountGranularity, rule.effectiveFrom, rule.version, rule.status, json(rule), createdAt, createdAt);
        await audit(db, operator, action, `${rule.warehouseName} / ${rule.templateType}`, {
            ruleId: rule.id,
            previousRuleId: previous?.id ?? null,
            warehouseId: rule.warehouseId,
            templateType: rule.templateType,
            amountField: rule.amountField,
            amountGranularity: rule.amountGranularity,
            effectiveFrom: rule.effectiveFrom,
            status: rule.status,
            version: rule.version
        });
        return rule;
    }
    function normalizeShopCode(value: unknown, fallback = '') {
        return text(value, fallback)
            .toUpperCase()
            .replace(/[^A-Z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '');
    }
    async function resolvePlatformShopOwner(input: Record<string, unknown>, previous?: PlatformShopRecord) {
        const hasRequestedOwner = Object.prototype.hasOwnProperty.call(input, 'owner');
        if (!hasRequestedOwner && previous) {
            return previous.owner;
        }
        const requestedOwner = text(input.owner);
        if (previous && requestedOwner === previous.owner) {
            return previous.owner;
        }
        const owners = await platformShopOwnerOptions();
        if (!hasRequestedOwner) {
            const defaultOwner = owners[0]?.label;
            if (defaultOwner) {
                return defaultOwner;
            }
            throw new Error('INVALID_PLATFORM_SHOP_OWNER');
        }
        const matched = owners.find((owner) => owner.label === requestedOwner || owner.id === requestedOwner || owner.loginAccount === requestedOwner);
        if (!matched) {
            throw new Error('INVALID_PLATFORM_SHOP_OWNER');
        }
        return matched.label;
    }
    function platformShopPayload(input: Record<string, unknown>, owner: string, operator: string, previous?: PlatformShopRecord): PlatformShopRecord {
        const platform = text(input.platform, previous?.platform ?? text(input.channelLabel, '手工渠道'));
        const shop = text(input.shop, previous?.shop ?? '未填写店铺');
        const shopCode = normalizeShopCode(input.shopCode ?? input.id, previous?.shopCode ?? previous?.id ?? `SHOP-${slug(`${platform}-${shop}`).toUpperCase()}`);
        const requestedShopType = text(input.shopType);
        const confirmedShopType = requestedShopType === 'self_operated' || requestedShopType === 'dealer' ? requestedShopType : undefined;
        const category = confirmedShopType === 'self_operated' ? '自营' : confirmedShopType === 'dealer' ? '渠道' : text(input.category, previous?.category ?? '自营');
        return {
            id: shopCode,
            shopCode,
            channel: text(input.channel, previous?.channel ?? 'manual'),
            category,
            platform,
            shop,
            owner,
            skuMappings: optionalNumberValue(input.skuMappings) ?? previous?.skuMappings ?? 0,
            frontStoreUrl: text(input.frontStoreUrl, previous?.frontStoreUrl ?? ''),
            importTemplate: text(input.importTemplate, previous?.importTemplate ?? `${platform}订单模板`),
            salesReportScope: text(input.salesReportScope, previous?.salesReportScope ?? `${platform}销售报表`),
            settlementEntity: text(input.settlementEntity, previous?.settlementEntity ?? platform),
            status: text(input.status, previous?.status ?? '启用'),
            ...(confirmedShopType
                ? {
                    shopType: confirmedShopType,
                    shopTypeConfirmedAt: nowIso(),
                    shopTypeConfirmedBy: operator
                }
                : previous?.shopTypeConfirmedAt && previous.shopType
                    ? {
                        shopType: previous.shopType,
                        shopTypeConfirmedAt: previous.shopTypeConfirmedAt,
                        shopTypeConfirmedBy: previous.shopTypeConfirmedBy
                    }
                    : { shopType: previous?.shopType ?? ('unclassified' as const) })
        };
    }
    async function generatedPlatformShopCode() {
        for (let attempt = 0; attempt < 5; attempt += 1) {
            const shopCode = `SHOP-${randomUUID().slice(0, 8).toUpperCase()}`;
            const existing = await db.database.prepare('SELECT id FROM platform_shops WHERE id = ?').get(shopCode);
            if (!existing) {
                return shopCode;
            }
        }
        return `SHOP-${randomUUID().replace(/-/g, '').toUpperCase()}`;
    }
    async function activePlatformShopsByExactName(shopName: string) {
        return listJson<PlatformShopRecord>(await db.database
            .prepare("SELECT data_json FROM platform_shops WHERE shop = ? AND status <> 'archived' AND status <> '已归档' ORDER BY id LIMIT 2")
            .all(shopName) as JsonRow[]).map(normalizePlatformShopRecord);
    }
    function isArchivedStatus(value: unknown) {
        const status = text(value);
        return status === 'archived' || status === '已归档';
    }
    type PlatformShopAliasRow = {
        id: string;
        shop_id: string;
        raw_shop_name: string;
        normalized_raw_shop_name: string;
        status: string;
        shop_data_json?: string | null;
    };
    function platformShopAliasRecord(row: PlatformShopAliasRow): PlatformShopAliasRecord {
        const shop = row.shop_data_json ? jsonValue<Partial<PlatformShopRecord>>(row.shop_data_json) : {};
        return {
            id: row.id,
            shopId: row.shop_id,
            shopCode: text(shop.shopCode, row.shop_id),
            platform: text(shop.platform),
            shop: text(shop.shop),
            rawShopName: row.raw_shop_name,
            normalizedRawShopName: row.normalized_raw_shop_name,
            status: row.status
        };
    }
    async function findPlatformShopAliasRowByNormalized(normalizedRawShopName: string) {
        return await db.database
            .prepare(`SELECT alias.id, alias.shop_id, alias.raw_shop_name, alias.normalized_raw_shop_name, alias.status, shop.data_json AS shop_data_json
         FROM platform_shop_aliases alias
         LEFT JOIN platform_shops shop ON shop.id = alias.shop_id
         WHERE alias.normalized_raw_shop_name = ?
         LIMIT 1`)
            .get(normalizedRawShopName) as PlatformShopAliasRow | undefined;
    }
    async function findPlatformShopForAlias(shopId: string) {
        const row = await db.database.prepare(`SELECT id, status, data_json FROM platform_shops WHERE id = ?${db.database.isTransaction ? ' FOR SHARE' : ''}`).get(shopId) as {
            id: string;
            status: string;
            data_json: string;
        } | undefined;
        return row ? { id: row.id, status: row.status, shop: normalizePlatformShopRecord(jsonValue(row.data_json) as PlatformShopRecord) } : undefined;
    }
    async function listPlatformShopAliasRows() {
        const rows = await db.database
            .prepare(`SELECT alias.id, alias.shop_id, alias.raw_shop_name, alias.normalized_raw_shop_name, alias.status, shop.data_json AS shop_data_json
         FROM platform_shop_aliases alias
         LEFT JOIN platform_shops shop ON shop.id = alias.shop_id
         WHERE alias.status <> 'archived'
           AND alias.status <> '已归档'
         ORDER BY alias.raw_shop_name, alias.id`)
            .all() as PlatformShopAliasRow[];
        return rows.map(platformShopAliasRecord);
    }
    type WarehouseShopMappingRow = {
        id: string;
        warehouse_id: string;
        shop_id: string;
        matching_code: string;
        normalized_matching_code: string;
        status: string;
        warehouse_name?: string | null;
        shop_data_json?: string | null;
    };
    function warehouseShopMappingRecord(row: WarehouseShopMappingRow): WarehouseShopMappingRecord {
        const shop = row.shop_data_json ? jsonValue<Partial<PlatformShopRecord>>(row.shop_data_json) : {};
        return {
            id: row.id,
            warehouseId: row.warehouse_id,
            warehouseName: text(row.warehouse_name, row.warehouse_id),
            shopId: row.shop_id,
            shopCode: text(shop.shopCode, row.shop_id),
            platform: text(shop.platform),
            shop: text(shop.shop),
            matchingCode: row.matching_code,
            normalizedMatchingCode: row.normalized_matching_code,
            status: row.status
        };
    }
    async function findWarehouseShopMappingRow(warehouseId: string, normalizedMatchingCode: string, forUpdate = false) {
        return await db.database
            .prepare(`SELECT mapping.id, mapping.warehouse_id, mapping.shop_id, mapping.matching_code,
                mapping.normalized_matching_code, mapping.status, warehouse.name AS warehouse_name,
                shop.data_json AS shop_data_json
              FROM warehouse_shop_mappings mapping
              LEFT JOIN warehouses warehouse ON warehouse.id = mapping.warehouse_id
              LEFT JOIN platform_shops shop ON shop.id = mapping.shop_id
              WHERE mapping.warehouse_id = ? AND mapping.normalized_matching_code = ?
              LIMIT 1${forUpdate ? ' FOR UPDATE OF mapping' : ''}`)
            .get(warehouseId, normalizedMatchingCode) as WarehouseShopMappingRow | undefined;
    }
    async function listWarehouseShopMappingRows(warehouseId?: string) {
        const rows = await db.database
            .prepare(`SELECT mapping.id, mapping.warehouse_id, mapping.shop_id, mapping.matching_code,
                mapping.normalized_matching_code, mapping.status, warehouse.name AS warehouse_name,
                shop.data_json AS shop_data_json
              FROM warehouse_shop_mappings mapping
              LEFT JOIN warehouses warehouse ON warehouse.id = mapping.warehouse_id
              LEFT JOIN platform_shops shop ON shop.id = mapping.shop_id
              WHERE mapping.status <> 'archived' AND mapping.status <> '已归档'
                ${warehouseId ? 'AND mapping.warehouse_id = ?' : ''}
              ORDER BY warehouse.name, mapping.matching_code, mapping.id`)
            .all(...(warehouseId ? [warehouseId] : [])) as WarehouseShopMappingRow[];
        return rows.map(warehouseShopMappingRecord);
    }
    type HistoricalWarehouseShopValueRow = {
        source_shop_value: string;
        occurrence_count: number | string;
        first_seen_at: string | null;
        last_seen_at: string | null;
    };
    async function listWarehouseShopFieldValueRows(warehouseId: string): Promise<WarehouseShopFieldValueRecord[] | undefined> {
        const warehouse = await storedWarehouseById(warehouseId);
        if (!warehouse) {
            return undefined;
        }
        const historicalRows = await db.database
            .prepare(`SELECT source_shop_value, SUM(occurrence_count) AS occurrence_count,
                MIN(first_seen_at) AS first_seen_at, MAX(last_seen_at) AS last_seen_at
              FROM warehouse_shop_field_history
              WHERE warehouse_id = ?
              GROUP BY source_shop_value
              ORDER BY MAX(last_seen_at) DESC, source_shop_value`)
            .all(warehouseId) as HistoricalWarehouseShopValueRow[];
        const mappings = await listWarehouseShopMappingRows(warehouseId);
        const aggregates = new Map<string, {
            sourceShopValue: string;
            sourceVariants: string[];
            occurrenceCount: number;
            firstSeenAt: string | null;
            lastSeenAt: string | null;
        }>();
        for (const row of historicalRows) {
            const sourceShopValue = text(row.source_shop_value);
            const normalizedSourceShopValue = normalizeLookupValue(sourceShopValue);
            if (!normalizedSourceShopValue) {
                continue;
            }
            const current = aggregates.get(normalizedSourceShopValue);
            const firstSeenAt = row.first_seen_at ? String(row.first_seen_at) : null;
            const lastSeenAt = row.last_seen_at ? String(row.last_seen_at) : null;
            if (!current) {
                aggregates.set(normalizedSourceShopValue, {
                    sourceShopValue,
                    sourceVariants: [sourceShopValue],
                    occurrenceCount: Number(row.occurrence_count) || 0,
                    firstSeenAt,
                    lastSeenAt
                });
                continue;
            }
            current.occurrenceCount += Number(row.occurrence_count) || 0;
            if (!current.sourceVariants.includes(sourceShopValue)) current.sourceVariants.push(sourceShopValue);
            if (firstSeenAt && (!current.firstSeenAt || firstSeenAt < current.firstSeenAt)) {
                current.firstSeenAt = firstSeenAt;
            }
            if (lastSeenAt && (!current.lastSeenAt || lastSeenAt > current.lastSeenAt)) {
                current.lastSeenAt = lastSeenAt;
                current.sourceShopValue = sourceShopValue;
            }
        }
        const mappingsByValue = new Map(mappings.map((mapping) => [mapping.normalizedMatchingCode, mapping]));
        for (const mapping of mappings) {
            if (!aggregates.has(mapping.normalizedMatchingCode)) {
                aggregates.set(mapping.normalizedMatchingCode, {
                    sourceShopValue: mapping.matchingCode,
                    sourceVariants: [mapping.matchingCode],
                    occurrenceCount: 0,
                    firstSeenAt: null,
                    lastSeenAt: null
                });
            }
        }
        const effectiveIds = await resolveWarehouseShopValues(db, warehouseId, Array.from(aggregates.values()).flatMap((row) => row.sourceVariants));
        const shopsById = new Map((await listPlatformShopRows()).map((shop) => [shop.id, shop]));
        return Array.from(aggregates.entries())
            .map(([normalizedSourceShopValue, aggregate]) => {
                const mapping = mappingsByValue.get(normalizedSourceShopValue);
                const candidates = new Set(aggregate.sourceVariants.map((value) => effectiveIds.get(value)));
                const effectiveId = candidates.size === 1 ? candidates.values().next().value : undefined;
                const effectiveShop = effectiveId ? shopsById.get(effectiveId) : undefined;
                return {
                    sourceShopValue: aggregate.sourceShopValue,
                    sourceVariants: aggregate.sourceVariants.sort((left, right) => left.localeCompare(right, 'zh-CN')),
                    normalizedSourceShopValue,
                    occurrenceCount: aggregate.occurrenceCount,
                    firstSeenAt: aggregate.firstSeenAt,
                    lastSeenAt: aggregate.lastSeenAt,
                    mappingId: mapping?.id ?? null,
                    shopId: effectiveShop?.id ?? null,
                    shopCode: effectiveShop?.shopCode ?? null,
                    platform: effectiveShop?.platform ?? null,
                    shop: effectiveShop?.shop ?? null
                };
            })
            .sort((left, right) => (right.lastSeenAt ?? '').localeCompare(left.lastSeenAt ?? '') || left.sourceShopValue.localeCompare(right.sourceShopValue, 'zh-CN'));
    }
    async function findPlatformShop(input: {
        shopCode?: unknown;
        shop?: unknown;
        channel?: unknown;
    }) {
        const requestedCode = normalizeShopCode(input.shopCode);
        const requestedShop = text(input.shop);
        const requestedChannel = text(input.channel);
        const rows = await listPlatformShopRows();
        if (requestedCode) {
            const byCode = rows.find((shop) => shop.shopCode === requestedCode);
            if (byCode) {
                return isArchivedStatus(byCode.status) ? undefined : byCode;
            }
        }
        if (!requestedShop || !requestedChannel) {
            return undefined;
        }
        return rows.find((shop) => !isArchivedStatus(shop.status) && shop.shop === requestedShop && shop.channel === requestedChannel);
    }
    async function findArchivedPlatformShop(input: {
        shopCode?: unknown;
        shop?: unknown;
        channel?: unknown;
    }) {
        const requestedCode = normalizeShopCode(input.shopCode);
        const requestedShop = text(input.shop);
        const requestedChannel = text(input.channel);
        const rows = await listPlatformShopRows();
        if (requestedCode) {
            const byCode = rows.find((shop) => shop.shopCode === requestedCode);
            if (byCode) {
                return isArchivedStatus(byCode.status) ? byCode : undefined;
            }
        }
        if (!requestedShop || !requestedChannel) {
            return undefined;
        }
        return rows.find((shop) => isArchivedStatus(shop.status) && shop.shop === requestedShop && shop.channel === requestedChannel);
    }
    type PlatformShopIdentity = {
        id: string;
        shopCode: string;
        channel: string;
        platform: string;
        shop: string;
    };
    function platformShopIdentity(value: Record<string, unknown> | undefined): PlatformShopIdentity | undefined {
        if (!value) {
            return undefined;
        }
        const id = text(value.id ?? value.shopId ?? value.shopCode);
        const shopCode = text(value.shopCode ?? value.id ?? value.shopId);
        const shop = text(value.shop);
        const channel = text(value.channel);
        const platform = text(value.platform ?? value.channelLabel);
        if (!id && !shopCode && !shop) {
            return undefined;
        }
        return { id, shopCode, channel, platform, shop };
    }
    function platformShopIdentityKey(identity: PlatformShopIdentity) {
        return [identity.id, identity.shopCode, identity.channel, identity.platform, identity.shop].join('\u001f');
    }
    function mergePlatformShopIdentities(...groups: Array<Array<PlatformShopIdentity | undefined> | PlatformShopIdentity | undefined>) {
        const identities: PlatformShopIdentity[] = [];
        const seen = new Set<string>();
        for (const group of groups) {
            const values = Array.isArray(group) ? group : [group];
            for (const identity of values) {
                if (!identity) {
                    continue;
                }
                const key = platformShopIdentityKey(identity);
                if (seen.has(key)) {
                    continue;
                }
                seen.add(key);
                identities.push(identity);
            }
        }
        return identities;
    }
    function storedPreviousShopIdentities(shop: PlatformShopRecord) {
        const values = Array.isArray(shop.previousIdentities) ? shop.previousIdentities : [];
        return values
            .map((value) => platformShopIdentity(plainRecord(value)))
            .filter((identity): identity is PlatformShopIdentity => Boolean(identity));
    }
    function identitiesIntersect(left: PlatformShopIdentity, right: PlatformShopIdentity) {
        const leftIds = new Set([left.id, left.shopCode].filter(Boolean));
        const rightIds = [right.id, right.shopCode].filter(Boolean);
        if (rightIds.some((value) => leftIds.has(value))) {
            return true;
        }
        return Boolean(left.shop && right.shop && left.shop === right.shop && left.channel === right.channel && left.platform === right.platform);
    }
    async function auditPlatformShopIdentities(seed: PlatformShopIdentity[]) {
        const rows = await db.database
            .prepare("SELECT data_json FROM audit_logs WHERE action = '编辑店铺档案' ORDER BY at, id")
            .all() as JsonRow[];
        const auditPairs = rows
            .map((row) => {
            try {
                const payload = jsonValue(row.data_json) as Record<string, unknown>;
                return {
                    before: platformShopIdentity(plainRecord(payload.before)),
                    after: platformShopIdentity(plainRecord(payload.after))
                };
            }
            catch {
                return { before: undefined, after: undefined };
            }
        })
            .filter((pair) => pair.before || pair.after);
        let identities = mergePlatformShopIdentities(seed);
        let changed = true;
        while (changed) {
            changed = false;
            for (const pair of auditPairs) {
                const pairIdentities = [pair.before, pair.after].filter((identity): identity is PlatformShopIdentity => Boolean(identity));
                if (!pairIdentities.some((identity) => identities.some((known) => identitiesIntersect(identity, known)))) {
                    continue;
                }
                const nextIdentities = mergePlatformShopIdentities(identities, pairIdentities);
                if (nextIdentities.length !== identities.length) {
                    identities = nextIdentities;
                    changed = true;
                }
            }
        }
        return identities;
    }
    async function platformShopIdentities(shop: PlatformShopRecord) {
        const current = platformShopIdentity(shop);
        const stored = storedPreviousShopIdentities(shop);
        return await auditPlatformShopIdentities(mergePlatformShopIdentities(current, stored));
    }
    function platformShopIdentityChanged(previous: PlatformShopRecord, next: PlatformShopRecord) {
        const previousIdentity = platformShopIdentity(previous);
        const nextIdentity = platformShopIdentity(next);
        if (!previousIdentity || !nextIdentity) {
            return false;
        }
        return platformShopIdentityKey(previousIdentity) !== platformShopIdentityKey(nextIdentity);
    }
    function platformShopWithPreviousIdentities(previous: PlatformShopRecord, next: PlatformShopRecord) {
        const currentIdentity = platformShopIdentity(next);
        const previousIdentity = platformShopIdentity(previous);
        const previousIdentities = mergePlatformShopIdentities(storedPreviousShopIdentities(previous), platformShopIdentityChanged(previous, next) ? previousIdentity : undefined).filter((identity) => !currentIdentity || platformShopIdentityKey(identity) !== platformShopIdentityKey(currentIdentity));
        return {
            ...next,
            ...(previousIdentities.length > 0 ? { previousIdentities } : {})
        };
    }
    function uniqueText(values: Array<string | undefined>) {
        return Array.from(new Set(values.map((value) => text(value)).filter(Boolean)));
    }
    function placeholders(values: unknown[]) {
        return values.map(() => '?').join(', ');
    }
    async function cascadePlatformShopUpdate(previous: PlatformShopRecord, next: PlatformShopRecord) {
        const updateJsonTable = async (tableName: 'channel_quotes' | 'quote_history') => {
            // Identity cascades rewrite whole quote JSON records; row locks preserve concurrent fields even beyond the shared shop-lock discipline.
            const rows = listJson<Record<string, unknown>>(await db.database.prepare(`SELECT data_json FROM ${tableName} ORDER BY id FOR UPDATE`).all() as JsonRow[]);
            const update = tableName === 'channel_quotes'
                ? db.database.prepare(`UPDATE channel_quotes
               SET channel = ?, channel_label = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`)
                : db.database.prepare('UPDATE quote_history SET status = ?, data_json = ? WHERE id = ?');
            let changed = 0;
            for (const row of rows) {
                const previousShopCode = text(previous.shopCode);
                const rowShopCode = text(row.shopCode);
                const matchesByCode = Boolean(previousShopCode) && rowShopCode === previousShopCode;
                const matchesByLegacyName = !row.shopCode && row.shop === previous.shop && row.channel === previous.channel;
                if (!matchesByCode && !matchesByLegacyName) {
                    continue;
                }
                const nextRow: Record<string, unknown> = {
                    ...row,
                    shopCode: next.shopCode,
                    channel: next.channel,
                    channelLabel: next.platform,
                    shop: next.shop
                };
                if (tableName === 'channel_quotes') {
                    await update.run(next.channel, next.platform, String(nextRow.status ?? ''), json(nextRow), String(row.id));
                }
                else {
                    await update.run(String(nextRow.status ?? ''), json(nextRow), String(row.id));
                }
                changed += 1;
            }
            return changed;
        };
        const aliasResult = previous.id === next.id
            ? { changes: 0 }
            : (await db.database
                .prepare('UPDATE platform_shop_aliases SET shop_id = ?, updated_at = CURRENT_TIMESTAMP WHERE shop_id = ?')
                .run(next.id, previous.id) as {
                changes?: number;
            });
        const outboundResult = previous.id === next.id
            ? { changes: 0 }
            : (await db.database
                .prepare('UPDATE warehouse_outbound_lines SET shop_id = ? WHERE shop_id = ?')
                .run(next.id, previous.id) as {
                changes?: number;
            });
        return {
            channelQuotes: await updateJsonTable('channel_quotes'),
            quoteHistory: await updateJsonTable('quote_history'),
            platformShopAliases: aliasResult.changes ?? 0,
            warehouseOutboundLines: outboundResult.changes ?? 0
        };
    }
    async function settlementMonthsAffectedByPlatformShopCascade(previous: PlatformShopRecord, next: PlatformShopRecord) {
        const months = new Set<string>();
        for (const tableName of ['channel_quotes', 'quote_history'] as const) {
            const rows = listJson<Record<string, unknown>>(await db.database.prepare(`SELECT data_json FROM ${tableName}`).all() as JsonRow[]);
            for (const row of rows) {
                const matchesByCode = Boolean(previous.shopCode) && text(row.shopCode) === previous.shopCode;
                const matchesByLegacyName = !row.shopCode && row.shop === previous.shop && row.channel === previous.channel;
                if (matchesByCode || matchesByLegacyName) {
                    const month = text(row.settlementMonth ?? row.settlement_month);
                    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) months.add(month);
                }
            }
        }
        if (previous.id !== next.id) {
            const rows = await db.database
                .prepare("SELECT DISTINCT substr(outbound_date, 1, 7) AS settlement_month FROM warehouse_outbound_lines WHERE shop_id = ?")
                .all(previous.id) as Array<{ settlement_month: string | null }>;
            for (const row of rows) {
                const month = text(row.settlement_month);
                if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) months.add(month);
            }
        }
        return Array.from(months).sort();
    }
    async function countPlatformShopReferences(shop: PlatformShopRecord) {
        const identities = await platformShopIdentities(shop);
        const identityIds = uniqueText(identities.flatMap((identity) => [identity.id, identity.shopCode]));
        const channels = uniqueText(identities.map((identity) => identity.channel));
        const platforms = uniqueText(identities.flatMap((identity) => [identity.platform, identity.channel]));
        const aliasNames = identityIds.length > 0
            ? uniqueText((await db.database
                .prepare(`SELECT raw_shop_name FROM platform_shop_aliases WHERE shop_id IN (${placeholders(identityIds)})`)
                .all(...identityIds) as Array<{
                raw_shop_name: string;
            }>).map((row) => row.raw_shop_name))
            : [];
        const shopNames = uniqueText([...identities.map((identity) => identity.shop), ...aliasNames]);
        const singleCount = async (sql: string, ...params: Array<string | number | null>) => Number((await db.database.prepare(sql).get(...params) as {
            count: number;
        } | undefined)?.count ?? 0);
        const idParams = identityIds.length > 0 ? identityIds : [''];
        const shopNameParams = shopNames.length > 0 ? shopNames : [''];
        const channelParams = channels.length > 0 ? channels : [''];
        const platformParams = platforms.length > 0 ? platforms : [''];
        const warehouseWhere = `
      (
        shop_id IN (${placeholders(idParams)})
        OR (
          (shop_id IS NULL OR TRIM(shop_id) = '')
          AND raw_shop_name IN (${placeholders(shopNameParams)})
        )
      )
    `;
        const textShopWhere = `
      shop IN (${placeholders(shopNameParams)})
      AND (
        channel IN (${placeholders(channelParams)})
        OR platform IN (${placeholders(platformParams)})
      )
    `;
        const quotedShopWhere = `
      (
        data_json ->> 'shopCode' IN (${placeholders(idParams)})
        OR data_json ->> 'shopId' IN (${placeholders(idParams)})
        OR (
          COALESCE(data_json ->> 'shopCode', '') = ''
          AND data_json ->> 'shop' IN (${placeholders(shopNameParams)})
          AND (
            data_json ->> 'channel' IN (${placeholders(channelParams)})
            OR data_json ->> 'channelLabel' IN (${placeholders(platformParams)})
          )
        )
      )
    `;
        return {
            priceCalendars: await singleCount(`SELECT COUNT(*) AS count FROM price_calendar_plans WHERE shop_id IN (${placeholders(idParams)})`, ...idParams),
            warehouseOutboundLines: await singleCount(`SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE ${warehouseWhere}`, ...idParams, ...shopNameParams),
            activeWarehouseOutboundLines: await singleCount(`SELECT COUNT(*) AS count FROM warehouse_outbound_lines WHERE status = 'active' AND ${warehouseWhere}`, ...idParams, ...shopNameParams),
            previewedWarehouseOutboundImportBatches: await singleCount(`SELECT COUNT(DISTINCT batch.id) AS count
         FROM warehouse_outbound_import_batches batch
         WHERE batch.status = 'previewed'
           AND jsonb_array_length(COALESCE(batch.validation_json::jsonb -> 'unmatchedSkuCodes', '[]'::jsonb)) = 0
           AND jsonb_array_length(COALESCE(batch.validation_json::jsonb -> 'unmatchedSkuMappings', '[]'::jsonb)) = 0
           AND jsonb_array_length(COALESCE(batch.validation_json::jsonb -> 'unmatchedShops', '[]'::jsonb)) = 0
           AND jsonb_array_length(COALESCE(batch.validation_json::jsonb -> 'validationErrors', '[]'::jsonb)) = 0
           AND (
             EXISTS (
               SELECT 1 FROM warehouse_outbound_import_rows import_row
               WHERE import_row.batch_id = batch.id
                 AND (
                   import_row.matched_json::jsonb ->> 'shopId' IN (${placeholders(idParams)})
                   OR (
                     COALESCE(import_row.matched_json::jsonb ->> 'shopId', '') = ''
                     AND import_row.matched_json::jsonb ->> 'shopName' IN (${placeholders(shopNameParams)})
                   )
                 )
             )
             OR EXISTS (
               SELECT 1
               FROM jsonb_array_elements(COALESCE(batch.data_json -> 'rows', '[]'::jsonb)) AS legacy_row(value)
               WHERE legacy_row.value ->> 'shopId' IN (${placeholders(idParams)})
                 OR (
                   COALESCE(legacy_row.value ->> 'shopId', '') = ''
                   AND legacy_row.value ->> 'shopName' IN (${placeholders(shopNameParams)})
                 )
             )
           )`, ...idParams, ...shopNameParams, ...idParams, ...shopNameParams),
            salesOrders: await singleCount(`SELECT COUNT(*) AS count FROM sales_orders WHERE ${textShopWhere}`, ...shopNameParams, ...channelParams, ...platformParams),
            channelQuotes: await singleCount(`SELECT COUNT(*) AS count FROM channel_quotes WHERE ${quotedShopWhere}`, ...idParams, ...idParams, ...shopNameParams, ...channelParams, ...platformParams),
            quoteHistory: await singleCount(`SELECT COUNT(*) AS count FROM quote_history WHERE ${quotedShopWhere}`, ...idParams, ...idParams, ...shopNameParams, ...channelParams, ...platformParams),
            ownerAssignmentRules: await singleCount(`SELECT COUNT(*) AS count
         FROM owner_assignment_rules
         WHERE shop IN (${placeholders(shopNameParams)})
           AND (platform IN (${placeholders(platformParams)}) OR platform IS NULL OR TRIM(platform) = '')`, ...shopNameParams, ...platformParams)
        };
    }
    function hasPlatformShopReferences(referenceCounts: Awaited<ReturnType<typeof countPlatformShopReferences>>) {
        return Object.values(referenceCounts).some((count) => count > 0);
    }
    async function platformShopWithDeletionMetadata(shop: PlatformShopRecord): Promise<PlatformShopDeletionCheck> {
        const referenceCounts = await countPlatformShopReferences(shop);
        const hasReferences = hasPlatformShopReferences(referenceCounts);
        return {
            ...shop,
            canHardDelete: isArchivedStatus(shop.status) && !hasReferences,
            hasReferences
        };
    }
    async function archivePlatformShopAliases(shopId: string) {
        const aliasRows = await db.database
            .prepare(`SELECT alias.id, alias.shop_id, alias.raw_shop_name, alias.normalized_raw_shop_name, alias.status, shop.data_json AS shop_data_json
         FROM platform_shop_aliases alias
         LEFT JOIN platform_shops shop ON shop.id = alias.shop_id
         WHERE alias.shop_id = ?
           AND alias.status <> 'archived'
           AND alias.status <> '已归档'
         FOR UPDATE OF alias`)
            .all(shopId) as PlatformShopAliasRow[];
        const updateAlias = db.database.prepare('UPDATE platform_shop_aliases SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
        for (const aliasRow of aliasRows) {
            const archivedAlias = platformShopAliasRecord({ ...aliasRow, status: archivedStatus });
            await updateAlias.run(archivedStatus, json(archivedAlias), aliasRow.id);
        }
        return aliasRows.length;
    }
    async function archiveWarehouseShopMappings(shopId: string) {
        const mappingRows = await db.database
            .prepare(`SELECT mapping.id, mapping.warehouse_id, mapping.shop_id, mapping.matching_code,
                mapping.normalized_matching_code, mapping.status, warehouse.name AS warehouse_name,
                shop.data_json AS shop_data_json
              FROM warehouse_shop_mappings mapping
              LEFT JOIN warehouses warehouse ON warehouse.id = mapping.warehouse_id
              LEFT JOIN platform_shops shop ON shop.id = mapping.shop_id
              WHERE mapping.shop_id = ?
                AND mapping.status <> 'archived'
                AND mapping.status <> '已归档'
              FOR UPDATE OF mapping`)
            .all(shopId) as WarehouseShopMappingRow[];
        const updateMapping = db.database.prepare('UPDATE warehouse_shop_mappings SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
        for (const mappingRow of mappingRows) {
            const archivedMapping = warehouseShopMappingRecord({ ...mappingRow, status: archivedStatus });
            await updateMapping.run(archivedStatus, json(archivedMapping), mappingRow.id);
        }
        return mappingRows.length;
    }
    async function findRoleByIdOrLabel(value: string) {
        const roles = await listRoleRows();
        return roles.find((role) => role.id === value) ?? roles.find((role) => role.label === value || role.role === value);
    }
    async function roleForUserInput(input: Record<string, unknown>, previous?: Record<string, unknown>) {
        const hasRequestedRoleId = Object.prototype.hasOwnProperty.call(input, 'roleId');
        if (hasRequestedRoleId && (typeof input.roleId !== 'string' || !input.roleId.trim())) {
            throw new Error('INVALID_USER_ROLE');
        }
        const requestedRoleId = hasRequestedRoleId ? (input.roleId as string).trim() : '';
        const requestedRole = requestedRoleId || text(input.role, typeof previous?.roleId === 'string' ? previous.roleId : '');
        const role = requestedRoleId ? (await listRoleRows()).find((candidate) => candidate.id === requestedRoleId) : await findRoleByIdOrLabel(requestedRole);
        if (!role) {
            throw new Error('INVALID_USER_ROLE');
        }
        return role;
    }
    async function loginAccountExists(loginAccount: string, excludeUserId = '') {
        return Boolean(await db.database
            .prepare(`SELECT id
           FROM users
           WHERE id <> ?
             AND (
               lower(email) = lower(?)
               OR lower(data_json ->> 'loginAccount') = lower(?)
               OR lower(data_json ->> 'legacyEmail') = lower(?)
               OR lower(data_json ->> 'email') = lower(?)
             )
           LIMIT 1`)
            .get(excludeUserId, loginAccount, loginAccount, loginAccount, loginAccount) as {
            id: string;
        } | undefined);
    }
    async function roleIdExists(roleId: string) {
        return Boolean(await db.database.prepare('SELECT id FROM roles WHERE id = ? LIMIT 1').get(roleId) as {
            id: string;
        } | undefined);
    }
    function normalizeVisiblePages(input: Record<string, unknown>, previous?: RoleRecord & {
        visiblePages?: string[] | null;
    }) {
        if (!Object.prototype.hasOwnProperty.call(input, 'visiblePages')) {
            return previous?.visiblePages ?? null;
        }
        const value = input.visiblePages;
        if (value === null) {
            return null;
        }
        if (!Array.isArray(value)) {
            throw new Error('INVALID_VISIBLE_PAGES');
        }
        const unique = Array.from(new Set(value.map((page) => (page === 'inventory.sales-shops' ? 'sales.sales-shops' : page))));
        if (unique.length > 200 || !unique.every((page) => typeof page === 'string' && /^[a-z0-9-]+\.[a-z0-9-]+$/.test(page))) {
            throw new Error('INVALID_VISIBLE_PAGES');
        }
        return unique;
    }
    function managedRecordStatus(input: Record<string, unknown>, previous: string | undefined, invalidStatusCode: string) {
        if (!Object.prototype.hasOwnProperty.call(input, 'status')) {
            return previous ?? '启用';
        }
        if (input.status !== '启用' && input.status !== '停用') {
            throw new Error(invalidStatusCode);
        }
        return input.status;
    }
    function rolePayload(input: Record<string, unknown>, previous?: RoleRecord & {
        role?: string;
        sensitiveProfit?: boolean;
        status?: string;
        visiblePages?: string[] | null;
        accessProfile?: Record<string, 'none' | 'read' | 'manage'>;
    }) {
        const label = text(input.role ?? input.label, previous?.label ?? '新角色');
        if (previous && Object.prototype.hasOwnProperty.call(input, 'id') && input.id !== previous.id) {
            throw new Error('ROLE_ID_IMMUTABLE');
        }
        const id = previous?.id ?? text(input.id, `role_${slug(label) || randomUUID().slice(0, 8)}`);
        const code = normalizeRoleCode(input.code, previous?.code ?? defaultRoleCode(label, id));
        const permissions = Array.isArray(input.permissions)
            ? Array.from(new Set(input.permissions.map(String)))
            : [...(previous?.permissions ?? ['dashboard.view'])];
        return {
            id,
            label,
            code,
            role: label,
            name: text(input.name, previous?.name ?? label),
            permissions,
            visiblePages: normalizeVisiblePages(input, previous),
            accessProfile: deriveAccessProfile(permissions),
            sensitiveProfit: permissions.includes('profit.field.view'),
            status: managedRecordStatus(input, previous?.status, 'INVALID_ROLE_STATUS')
        };
    }
    async function lockSystemAdminMembership() {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [systemAdminMembershipLockKey]);
    }
    async function assertActiveSystemAdminRemains(previous: { roleId?: unknown; status?: unknown }, next?: { roleId?: unknown; status?: unknown }) {
        const wasActiveSystemAdmin = previous.roleId === 'system_admin' && previous.status === '启用';
        const remainsActiveSystemAdmin = next?.roleId === 'system_admin' && next.status === '启用';
        if (!wasActiveSystemAdmin || remainsActiveSystemAdmin) return;
        const activeSystemAdmins = await db.database
            .prepare("SELECT id FROM users WHERE role_id = 'system_admin' AND status = '启用' ORDER BY id FOR UPDATE")
            .all() as Array<{ id: string }>;
        if (activeSystemAdmins.length <= 1) throw new Error('LAST_ACTIVE_ADMIN');
    }
    type ManagementRoleState = {
        id: string;
        status: string;
        permissions: string[];
        visiblePages: string[] | null;
    };
    type ManagementActorState = ManagementRoleState & {
        actorId: string;
        roleId: string;
        effectivePermissions: string[];
    };
    const reservedRolePermissions = new Set(['user.manage', 'role.manage', 'audit.view']);
    const canonicalRolePermissions = new Set(canonicalPermissions);
    function isReservedRolePermission(permission: string) {
        return reservedRolePermissions.has(permission) || permission.endsWith('.field.view');
    }
    function managementRoleState(id: string, permissionsValue: unknown, dataValue: unknown): ManagementRoleState {
        const data = jsonValue<Record<string, unknown>>(dataValue);
        const permissions = jsonValue<unknown>(permissionsValue);
        return {
            id,
            status: text(data.status, '启用'),
            permissions: Array.isArray(permissions) ? permissions.filter((permission): permission is string => typeof permission === 'string') : [],
            visiblePages: Array.isArray(data.visiblePages) ? data.visiblePages.filter((page): page is string => typeof page === 'string') : null
        };
    }
    async function loadManagementRole(roleId: string, forUpdate = false) {
        const row = await db.database.prepare(`SELECT id, permissions_json, data_json FROM roles WHERE id = ?${forUpdate ? ' FOR UPDATE' : ''}`).get(roleId) as {
            id: string;
            permissions_json: unknown;
            data_json: unknown;
        } | undefined;
        return row ? managementRoleState(row.id, row.permissions_json, row.data_json) : undefined;
    }
    async function requireManagementActor(authorization: ManagementAuthorization | undefined, permission: 'user.manage' | 'role.manage', forbiddenCode: string) {
        if (!authorization) return undefined;
        const actorId = text(authorization.actorId);
        const row = actorId ? await db.database.prepare(`SELECT users.id, users.role_id, users.status AS user_status,
              roles.permissions_json, roles.data_json AS role_data_json
            FROM users
            JOIN roles ON roles.id = users.role_id
            WHERE users.id = ?
            FOR UPDATE OF users, roles`).get(actorId) as {
            id: string;
            role_id: string;
            user_status: string;
            permissions_json: unknown;
            role_data_json: unknown;
        } | undefined : undefined;
        if (!row || row.user_status !== '启用') throw new Error(forbiddenCode);
        const role = managementRoleState(row.role_id, row.permissions_json, row.role_data_json);
        if (role.status !== '启用') throw new Error(forbiddenCode);
        const effectivePermissions = effectivePermissionsForPages(role.permissions, role.visiblePages);
        if (!effectivePermissions.includes(permission)) throw new Error(forbiddenCode);
        return { ...role, actorId: row.id, roleId: row.role_id, effectivePermissions } satisfies ManagementActorState;
    }
    function permissionsWithinActorCeiling(actor: ManagementActorState, permissions: readonly string[]) {
        if (actor.roleId === 'system_admin') return true;
        const actorPermissions = new Set(actor.effectivePermissions);
        return !permissions.some(isReservedRolePermission) && permissions.every((permission) => actorPermissions.has(permission));
    }
    function roleWithinActorCeiling(actor: ManagementActorState, role: ManagementRoleState | undefined) {
        return Boolean(role && (actor.roleId === 'system_admin' || (role.id !== 'system_admin' && permissionsWithinActorCeiling(actor, role.permissions))));
    }
    function assertKnownRolePermissions(previous: ManagementRoleState | undefined, permissions: readonly string[]) {
        const allowed = new Set([...canonicalRolePermissions, ...(previous?.permissions ?? [])]);
        if (permissions.some((permission) => !allowed.has(permission))) throw new Error('UNKNOWN_ROLE_PERMISSION');
    }
    async function authorizeUserCreate(authorization: ManagementAuthorization | undefined, user: { roleId: string }) {
        const actor = await requireManagementActor(authorization, 'user.manage', 'USER_MANAGEMENT_FORBIDDEN');
        if (!actor) return;
        const requestedRole = await loadManagementRole(user.roleId, true);
        if (!requestedRole || requestedRole.status !== '启用' || !roleWithinActorCeiling(actor, requestedRole)) {
            throw new Error('USER_ROLE_ASSIGNMENT_FORBIDDEN');
        }
    }
    async function authorizeUserUpdate(authorization: ManagementAuthorization | undefined, userId: string, input: Record<string, unknown>, previous: { roleId: string; status: string }, next: { roleId: string; status: string }) {
        const actor = await requireManagementActor(authorization, 'user.manage', 'USER_MANAGEMENT_FORBIDDEN');
        if (!actor) return;
        if (actor.actorId === userId && (previous.roleId !== next.roleId || previous.status !== next.status || Object.prototype.hasOwnProperty.call(input, 'initialPassword'))) {
            throw new Error('SELF_USER_SECURITY_UPDATE_FORBIDDEN');
        }
        const currentRole = await loadManagementRole(previous.roleId, true);
        if (!roleWithinActorCeiling(actor, currentRole)) throw new Error('USER_ROLE_ASSIGNMENT_FORBIDDEN');
        if (previous.roleId !== next.roleId) {
            const requestedRole = await loadManagementRole(next.roleId, true);
            if (!requestedRole || requestedRole.status !== '启用' || !roleWithinActorCeiling(actor, requestedRole)) {
                throw new Error('USER_ROLE_ASSIGNMENT_FORBIDDEN');
            }
        }
    }
    async function authorizeUserDelete(authorization: ManagementAuthorization | undefined, userId: string, roleId: string) {
        const actor = await requireManagementActor(authorization, 'user.manage', 'USER_MANAGEMENT_FORBIDDEN');
        if (!actor) return;
        if (actor.actorId === userId) throw new Error('SELF_USER_DELETE_FORBIDDEN');
        if (!roleWithinActorCeiling(actor, await loadManagementRole(roleId, true))) throw new Error('USER_ROLE_ASSIGNMENT_FORBIDDEN');
    }
    async function requireRoleManagementActor(authorization: ManagementAuthorization | undefined) {
        return requireManagementActor(authorization, 'role.manage', 'ROLE_PERMISSION_ESCALATION');
    }
    function authorizeRoleCreate(actor: ManagementActorState | undefined, role: ManagementRoleState) {
        if (!actor) return;
        if (role.id === 'system_admin') throw new Error('SYSTEM_ROLE_IMMUTABLE');
        assertKnownRolePermissions(undefined, role.permissions);
        if (!permissionsWithinActorCeiling(actor, role.permissions)) throw new Error('ROLE_PERMISSION_ESCALATION');
    }
    function authorizeRoleUpdate(actor: ManagementActorState | undefined, input: Record<string, unknown>, previous: ManagementRoleState, next: ManagementRoleState) {
        if (!actor) return;
        if (previous.id === 'system_admin') throw new Error('SYSTEM_ROLE_IMMUTABLE');
        if (actor.roleId === previous.id) {
            if (Object.prototype.hasOwnProperty.call(input, 'permissions')) throw new Error('SELF_ROLE_PERMISSION_UPDATE_FORBIDDEN');
            if (Object.prototype.hasOwnProperty.call(input, 'visiblePages')) throw new Error('SELF_ROLE_VISIBILITY_UPDATE_FORBIDDEN');
            if (Object.prototype.hasOwnProperty.call(input, 'status') && previous.status !== next.status) throw new Error('SELF_ROLE_STATUS_UPDATE_FORBIDDEN');
        }
        if (!roleWithinActorCeiling(actor, previous)) throw new Error('ROLE_PERMISSION_ESCALATION');
        assertKnownRolePermissions(previous, next.permissions);
        if (!permissionsWithinActorCeiling(actor, next.permissions)) throw new Error('ROLE_PERMISSION_ESCALATION');
    }
    function authorizeRoleDelete(actor: ManagementActorState | undefined, role: ManagementRoleState) {
        if (!actor) return;
        if (role.id === 'system_admin') throw new Error('SYSTEM_ROLE_IMMUTABLE');
        if (!roleWithinActorCeiling(actor, role)) throw new Error('ROLE_PERMISSION_ESCALATION');
    }
    async function nextUserIdForRole(role?: RoleRecord & {
        code?: string;
    }) {
        const roleCode = normalizeRoleCode(role?.code, defaultRoleCode(role?.label ?? '', role?.id ?? ''));
        const prefix = `U-${roleCode}-`;
        const rows = await db.database.prepare('SELECT id FROM users WHERE id LIKE ?').all(`${prefix}%`) as Array<{
            id: string;
        }>;
        const nextNumber = rows.reduce((max, row) => {
            const match = row.id.match(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`));
            return match ? Math.max(max, Number(match[1])) : max;
        }, 0) + 1;
        return `${prefix}${String(nextNumber).padStart(2, '0')}`;
    }
    // Called only while holding the global user/role management transaction lock.
    async function validateManagerChange(input: Record<string, unknown>, userId: string, previous: string | null, authorization?: ManagementAuthorization, creating = false) {
        if (!Object.prototype.hasOwnProperty.call(input, 'managerUserId')) return previous;
        const next = input.managerUserId;
        if (next !== null && (typeof next !== 'string' || !next.trim() || next !== next.trim())) throw new Error('INVALID_USER_MANAGER');
        if (!creating && input.expectedManagerUserId !== previous) throw new Error('USER_MANAGER_CHANGED');
        if (next === previous) return previous;
        const actor = await requireManagementActor(authorization, 'user.manage', 'USER_MANAGEMENT_FORBIDDEN');
        if (actor && actor.roleId !== 'system_admin' && !actor.effectivePermissions.includes('assessment.viewAll')) throw new Error('USER_HIERARCHY_FORBIDDEN');
        if (next === null) return null;
        const ancestry = await db.query<{ id: string }>(`WITH RECURSIVE ancestors AS (
            SELECT id, manager_user_id FROM users WHERE id = $1
            UNION
            SELECT u.id, u.manager_user_id FROM users u JOIN ancestors a ON u.id = a.manager_user_id
        ) SELECT id FROM ancestors`, [next]);
        if (!ancestry.rows.length) throw new Error('INVALID_USER_MANAGER');
        if (next === userId || ancestry.rows.some(row => row.id === userId)) throw new Error('USER_HIERARCHY_CYCLE');
        return next;
    }
    async function userPayload(input: Record<string, unknown>, previous?: Record<string, unknown>) {
        const role = await roleForUserInput(input, previous);
        const id = text(input.id, String(previous?.id ?? await nextUserIdForRole(role)));
        const name = text(input.name, String(previous?.name ?? role?.name ?? '新成员'));
        const previousLoginAccount = typeof previous?.loginAccount === 'string'
            ? previous.loginAccount
            : typeof previous?.email === 'string'
                ? previous.email
                : '';
        const loginAccount = text(input.loginAccount ?? input.email, previousLoginAccount);
        const hasInitialPassword = text(input.initialPassword).length > 0;
        const previousTokenVersion = typeof previous?.tokenVersion === 'number' ? previous.tokenVersion : 0;
        const passwordResetRequired = hasInitialPassword ? true : previous?.passwordResetRequired === true;
        return {
            id,
            loginAccount,
            email: loginAccount,
            legacyEmail: typeof previous?.legacyEmail === 'string' ? previous.legacyEmail : undefined,
            name,
            roleId: role.id,
            role: role.label,
            roleLabel: role.label,
            roleCode: normalizeRoleCode(role.code, defaultRoleCode(role.label, role.id)),
            status: managedRecordStatus(input, typeof previous?.status === 'string' ? previous.status : undefined, 'INVALID_USER_STATUS'),
            tokenVersion: previous ? previousTokenVersion + (hasInitialPassword ? 1 : 0) : 0,
            passwordResetRequired
        };
    }
    function productCatalogField(kind: ProductCatalogKind): keyof Pick<ProductRecord, 'brandName' | 'category' | 'specification' | 'lifecycleStage'> {
        if (kind === 'brands') {
            return 'brandName';
        }
        if (kind === 'categories') {
            return 'category';
        }
        if (kind === 'lifecycleStages') {
            return 'lifecycleStage';
        }
        return 'specification';
    }
    const productCatalogKindList = ['brands', 'categories', 'specifications', 'lifecycleStages'] as const satisfies readonly ProductCatalogKind[];
    function catalogOptionIdsFrom(value: unknown): ProductCatalogOptionIds {
        const record = plainRecord(value);
        if (!record) {
            return {};
        }
        const ids: ProductCatalogOptionIds = {};
        for (const kind of productCatalogKindList) {
            const id = text(record[kind]);
            if (id) {
                ids[kind] = id;
            }
        }
        return ids;
    }
    async function productCatalogOptionById(kind: ProductCatalogKind, optionId: string) {
        return parseJson<ProductCatalogOption>(await db.database.prepare('SELECT data_json FROM product_catalog_options WHERE id = ? AND kind = ?').get(optionId, kind) as JsonRow | undefined);
    }
    async function catalogOptionsByName(kind: ProductCatalogKind, name: string) {
        return listJson<ProductCatalogOption>(await db.database.prepare('SELECT data_json FROM product_catalog_options WHERE kind = ? AND name = ? ORDER BY id LIMIT 2').all(kind, name) as JsonRow[]);
    }
    async function catalogOptionsByCode(kind: ProductCatalogKind, code: string) {
        return listJson<ProductCatalogOption>(await db.database.prepare('SELECT data_json FROM product_catalog_options WHERE kind = ? AND upper(code) = ? ORDER BY id LIMIT 2').all(kind, code.toUpperCase()) as JsonRow[]);
    }
    async function uniqueCatalogOptionByValue(kind: ProductCatalogKind, value: unknown) {
        const normalized = text(value);
        if (!normalized) {
            return { option: undefined, ambiguous: false };
        }
        const codeMatches = await catalogOptionsByCode(kind, normalized);
        if (codeMatches.length === 1) {
            return { option: codeMatches[0], ambiguous: false };
        }
        if (codeMatches.length > 1) {
            return { option: undefined, ambiguous: true };
        }
        const nameMatches = await catalogOptionsByName(kind, normalized);
        if (nameMatches.length === 1) {
            return { option: nameMatches[0], ambiguous: false };
        }
        return { option: undefined, ambiguous: nameMatches.length > 1 };
    }
    function catalogOptionMatchesValue(option: ProductCatalogOption | undefined, value: unknown) {
        if (!option) {
            return false;
        }
        const normalized = text(value);
        if (!normalized) {
            return false;
        }
        return option.name === normalized || Boolean(option.code && option.code.toUpperCase() === normalized.toUpperCase());
    }
    async function productCatalogOptionIdsForInput(input: Record<string, unknown>, previous?: ProductRecordWithCatalogOptionIds) {
        const ids: ProductCatalogOptionIds = previous ? { ...catalogOptionIdsFrom(previous.catalogOptionIds) } : {};
        const explicitIds = catalogOptionIdsFrom(input.catalogOptionIds);
        for (const kind of productCatalogKindList) {
            const explicitId = explicitIds[kind];
            const field = productCatalogField(kind);
            if (explicitId) {
                if (await productCatalogOptionById(kind, explicitId)) {
                    ids[kind] = explicitId;
                }
                continue;
            }
            if (!previous || hasInputField(input, field)) {
                if (hasInputField(input, field) && catalogOptionMatchesValue(await productCatalogOptionById(kind, ids[kind] ?? ''), input[field])) {
                    continue;
                }
                const resolved = await uniqueCatalogOptionByValue(kind, input[field]);
                if (resolved.option) {
                    ids[kind] = resolved.option.id;
                }
                else if (hasInputField(input, field)) {
                    delete ids[kind];
                }
            }
        }
        return ids;
    }
    async function assignCatalogOptionIds(product: ProductRecord, input: Record<string, unknown>, previous?: ProductRecordWithCatalogOptionIds): Promise<ProductRecordWithCatalogOptionIds> {
        const catalogOptionIds = await productCatalogOptionIdsForInput(input, previous);
        const nextProduct = { ...product } as ProductRecordWithCatalogOptionIds;
        if (Object.keys(catalogOptionIds).length === 0) {
            delete nextProduct.catalogOptionIds;
            return nextProduct;
        }
        return {
            ...nextProduct,
            catalogOptionIds
        };
    }
    async function writeProductData(product: ProductRecordWithCatalogOptionIds) {
        await db.database
            .prepare(`UPDATE products
         SET product_code = ?, product_name = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
         WHERE product_id = ?`)
            .run(product.productCode, product.productName, product.status, json(product), product.productId);
    }
    async function legacyCatalogReferenceMatches(kind: ProductCatalogKind, product: ProductRecordWithCatalogOptionIds, previous: ProductCatalogOption) {
        const currentValue = text(product[productCatalogField(kind)]);
        if (!currentValue) {
            return false;
        }
        if (previous.code && currentValue.toUpperCase() === previous.code.toUpperCase()) {
            return (await catalogOptionsByCode(kind, previous.code)).filter((option) => option.id !== previous.id).length === 0;
        }
        if (currentValue === previous.name) {
            return (await catalogOptionsByName(kind, previous.name)).filter((option) => option.id !== previous.id).length === 0;
        }
        return false;
    }
    async function syncProductsForCatalogOptionUpdate(kind: ProductCatalogKind, previous: ProductCatalogOption, next: ProductCatalogOption) {
        const field = productCatalogField(kind);
        const productIds = await db.database.prepare('SELECT product_id FROM products ORDER BY product_code, product_id').all() as Array<{ product_id: string }>;
        let updatedCount = 0;
        for (const { product_id: productId } of productIds) {
            // Catalog cascades are whole-record merges, so every product is reread under a row lock before applying the option change.
            const product = parseJson<ProductRecordWithCatalogOptionIds>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ? FOR UPDATE').get(productId) as JsonRow | undefined);
            if (!product) continue;
            const catalogOptionIds = catalogOptionIdsFrom(product.catalogOptionIds);
            const explicitId = catalogOptionIds[kind];
            if (explicitId && explicitId !== previous.id) {
                continue;
            }
            if (!explicitId && !await legacyCatalogReferenceMatches(kind, product, previous)) {
                continue;
            }
            const nextProduct = {
                ...product,
                [field]: next.name,
                catalogOptionIds: {
                    ...catalogOptionIds,
                    [kind]: next.id
                }
            } as ProductRecordWithCatalogOptionIds;
            if (kind === 'lifecycleStages') {
                await db.database
                    .prepare(`UPDATE products
             SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
             WHERE product_id = ?`)
                    .run(nextProduct.status, json(nextProduct), nextProduct.productId);
                updatedCount += 1;
                continue;
            }
            await writeProductData(nextProduct);
            updatedCount += 1;
        }
        return updatedCount;
    }
    async function backfillProductCatalogOptionIds(operator: string) {
        return withTransaction(async () => {
        const productIds = await db.database.prepare('SELECT product_id FROM products ORDER BY product_code, product_id').all() as Array<{ product_id: string }>;
        const warnings: string[] = [];
        let updated = 0;
        let skipped = 0;
        for (const { product_id: productId } of productIds) {
            // Backfill is also read-merge-write; lock and reread so it cannot erase a concurrent product edit.
            const product = parseJson<ProductRecordWithCatalogOptionIds>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ? FOR UPDATE').get(productId) as JsonRow | undefined);
            if (!product) continue;
            const nextIds = { ...catalogOptionIdsFrom(product.catalogOptionIds) };
            let changed = false;
            for (const kind of productCatalogKindList) {
                if (nextIds[kind]) {
                    continue;
                }
                const field = productCatalogField(kind);
                const value = text(product[field]);
                if (!value) {
                    continue;
                }
                const resolved = await uniqueCatalogOptionByValue(kind, value);
                if (resolved.ambiguous) {
                    skipped += 1;
                    warnings.push(`产品 ${product.productCode} 的 ${kind} 值「${value}」匹配到同 kind 重名目录项，跳过稳定 optionId 回填。`);
                    continue;
                }
                if (resolved.option) {
                    nextIds[kind] = resolved.option.id;
                    changed = true;
                }
            }
            if (!changed) {
                continue;
            }
            await writeProductData({ ...product, catalogOptionIds: nextIds });
            updated += 1;
        }
        for (const warning of warnings) {
            console.warn(warning);
        }
        if (updated > 0) {
            await audit(db, operator, '回填产品目录项稳定 ID', '产品目录', { updated, skipped });
        }
        return { updated, skipped, warnings };
        });
    }
    function relationKey(productId: string, relatedProductId: string) {
        return [productId, relatedProductId].sort().join('__');
    }
    async function productById(productId: string) {
        return parseJson<ProductRecord>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ?').get(productId) as JsonRow | undefined);
    }
    function normalizeProductCodeInput(value: unknown) {
        const code = text(value).toUpperCase();
        if (!code) {
            throw new Error('PRODUCT_CODE_REQUIRED');
        }
        if (!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(code) || code.length > 64) {
            throw new Error('INVALID_PRODUCT_CODE');
        }
        return code;
    }
    async function productCodeExists(productCode: string, excludeProductId?: string) {
        const row = await db.database
            .prepare('SELECT product_id FROM products WHERE upper(product_code) = upper(?) AND product_id <> ? LIMIT 1')
            .get(productCode, excludeProductId ?? '') as {
            product_id: string;
        } | undefined;
        return Boolean(row);
    }
    async function productSummary(productId: string) {
        const product = await productById(productId);
        return product ? { productId: product.productId, productCode: product.productCode, productName: product.productName } : undefined;
    }
    type SalesUnitComponent = {
        productId: string;
        productCode: string;
        productName: string;
        quantity: number;
    };
    function componentsSummary(components: SalesUnitComponent[]) {
        return components.length > 0 ? components.map((component) => `${component.productName} × ${component.quantity}`).join(' + ') : '未配置组成产品';
    }
    function salesUnitComponentsSummary(input: Record<string, unknown>, components: SalesUnitComponent[], previous?: Record<string, unknown>) {
        const hasStructuredComponents = Object.prototype.hasOwnProperty.call(input, 'components');
        if (!hasStructuredComponents) {
            const explicitSummary = text(input.componentsSummary);
            if (explicitSummary) {
                return explicitSummary;
            }
            const previousSummary = text(previous?.componentsSummary);
            if (previousSummary) {
                return previousSummary;
            }
        }
        return componentsSummary(components);
    }
    async function salesUnitComponentsForRecord(row: Record<string, unknown>): Promise<SalesUnitComponent[]> {
        const salesUnitId = text(row.salesUnitId ?? row.id);
        const componentRows = salesUnitId
            ? (await db.database
                .prepare(`SELECT component.product_id, component.quantity, component.data_json
             FROM sales_unit_components component
             WHERE component.sales_unit_id = ?
             ORDER BY COALESCE((component.data_json ->> 'sortOrder')::integer, 9999), component.created_at, component.id`)
                .all(salesUnitId) as Array<{
                product_id: string;
                quantity: number;
                data_json: string;
            }>)
            : [];
        const storedComponents = (await Promise.all(componentRows
            .map(async (componentRow) => {
            const product = await productSummary(componentRow.product_id);
            if (!product) {
                return undefined;
            }
            const data = jsonValue(componentRow.data_json) as Record<string, unknown>;
            return {
                productId: product.productId,
                productCode: product.productCode,
                productName: product.productName,
                quantity: optionalNumberValue(data.quantity) ?? componentRow.quantity
            };
        })))
            .filter((component): component is SalesUnitComponent => Boolean(component));
        if (storedComponents.length > 0) {
            return storedComponents;
        }
        const embeddedComponents = Array.isArray(row.components) ? row.components : [];
        const parsedEmbedded = (await Promise.all(embeddedComponents
            .map(async (component) => {
            const record = plainRecord(component);
            const product = await productSummary(text(record?.productId));
            if (!record || !product) {
                return undefined;
            }
            return {
                productId: product.productId,
                productCode: product.productCode,
                productName: product.productName,
                quantity: optionalNumberValue(record.quantity) ?? 1
            };
        })))
            .filter((component): component is SalesUnitComponent => Boolean(component));
        if (parsedEmbedded.length > 0) {
            return parsedEmbedded;
        }
        const legacyProduct = await productSummary(text(row.productId));
        return legacyProduct ? [{ ...legacyProduct, quantity: 1 }] : [];
    }
    async function normalizeSalesUnitComponents(input: Record<string, unknown>, previous?: Record<string, unknown>) {
        const hasComponents = Object.prototype.hasOwnProperty.call(input, 'components');
        const rawComponents = hasComponents ? input.components : undefined;
        const componentRecords = Array.isArray(rawComponents) ? rawComponents : undefined;
        const components: SalesUnitComponent[] = [];
        const seenProductIds = new Set<string>();
        if (componentRecords) {
            for (const rawComponent of componentRecords) {
                const record = plainRecord(rawComponent);
                const productId = text(record?.productId);
                if (!record || !productId) {
                    throw new Error('INVALID_SALES_UNIT_PRODUCT');
                }
                const product = await productSummary(productId);
                if (!product) {
                    throw new Error('INVALID_SALES_UNIT_PRODUCT');
                }
                if (seenProductIds.has(product.productId)) {
                    throw new Error('DUPLICATE_SALES_UNIT_COMPONENT');
                }
                const quantity = optionalNumberValue(record.quantity);
                if (quantity === undefined || quantity <= 0 || !Number.isInteger(quantity)) {
                    throw new Error('INVALID_SALES_UNIT_COMPONENT_QUANTITY');
                }
                seenProductIds.add(product.productId);
                components.push({ ...product, quantity });
            }
            return components;
        }
        if (hasComponents) {
            throw new Error('INVALID_SALES_UNIT_PRODUCT');
        }
        if (Object.prototype.hasOwnProperty.call(input, 'productId')) {
            const productId = text(input.productId);
            if (!productId) {
                return [];
            }
            const product = await productSummary(productId);
            if (!product) {
                throw new Error('INVALID_SALES_UNIT_PRODUCT');
            }
            return [{ ...product, quantity: 1 }];
        }
        if (previous) {
            return await salesUnitComponentsForRecord(previous);
        }
        return [];
    }
    async function writeSalesUnitComponents(salesUnitId: string, components: SalesUnitComponent[]) {
        await db.database.prepare('DELETE FROM sales_unit_components WHERE sales_unit_id = ?').run(salesUnitId);
        if (components.length === 0) {
            return;
        }
        const insert = db.database.prepare(`INSERT INTO sales_unit_components (id, sales_unit_id, product_id, quantity, data_json)
       VALUES (?, ?, ?, ?, ?)`);
        for (const [index, component] of components.entries()) {
            await insert.run(`${salesUnitId}-${component.productId}`, salesUnitId, component.productId, component.quantity, json({
                productId: component.productId,
                productCode: component.productCode,
                productName: component.productName,
                quantity: component.quantity,
                sortOrder: index
            }));
        }
    }
    type SalesUnitTable = 'sales_units' | 'sales_units_optional';
    const optionalSalesUnitJson = `(
    CASE
      WHEN product_id IS NOT NULL AND product_id <> '' THEN data_json::jsonb || jsonb_build_object('productId', product_id)
      ELSE data_json::jsonb
    END
    || jsonb_build_object('createdAt', to_char(created_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                          'updatedAt', updated_at)
  ) AS data_json`;
    async function salesUnitRowsFromTable(table: SalesUnitTable, productId?: string) {
        if (productId && table === 'sales_units') {
            return listJson<Record<string, unknown>>(await db.database
                .prepare(`SELECT DISTINCT sales_units.sales_unit_code, sales_units.data_json::jsonb || jsonb_build_object('createdAt', to_char(sales_units.created_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'updatedAt', sales_units.updated_at) AS data_json
             FROM sales_units
             LEFT JOIN sales_unit_components components ON components.sales_unit_id = sales_units.id
             WHERE sales_units.product_id = ? OR components.product_id = ?
             ORDER BY sales_units.sales_unit_code`)
                .all(productId, productId) as JsonRow[]);
        }
        if (productId && table === 'sales_units_optional') {
            return listJson<Record<string, unknown>>(await db.database
                .prepare(`SELECT ${optionalSalesUnitJson}
             FROM sales_units_optional
             WHERE product_id = ?
                OR ((product_id IS NULL OR product_id = '') AND data_json ->> 'productId' = ?)
             ORDER BY sales_unit_code`)
                .all(productId, productId) as JsonRow[]);
        }
        if (table === 'sales_units_optional') {
            const statement = productId
                ? db.database.prepare(`SELECT ${optionalSalesUnitJson} FROM sales_units_optional WHERE product_id = ? ORDER BY sales_unit_code`)
                : db.database.prepare(`SELECT ${optionalSalesUnitJson} FROM sales_units_optional ORDER BY sales_unit_code`);
            return listJson<Record<string, unknown>>(await (productId ? statement.all(productId) : statement.all()) as JsonRow[]);
        }
        const statement = productId
            ? db.database.prepare(`SELECT data_json::jsonb || jsonb_build_object('createdAt', to_char(created_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'updatedAt', updated_at) AS data_json FROM ${table} WHERE product_id = ? ORDER BY sales_unit_code`)
            : db.database.prepare(`SELECT data_json::jsonb || jsonb_build_object('createdAt', to_char(created_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'updatedAt', updated_at) AS data_json FROM ${table} ORDER BY sales_unit_code`);
        return listJson<Record<string, unknown>>(await (productId ? statement.all(productId) : statement.all()) as JsonRow[]);
    }
    async function findSalesUnitStorage(salesUnitId: string, forUpdate = false, allowCodeMatch = true) {
        for (const table of ['sales_units', 'sales_units_optional'] as SalesUnitTable[]) {
            const stored = await db.database
                .prepare(`SELECT data_json::jsonb || jsonb_build_object('createdAt', to_char(created_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'updatedAt', updated_at) AS data_json,
                  created_at AS "createdAt"
           FROM ${table}
           WHERE id = ?${allowCodeMatch ? ' OR sales_unit_code = ?' : ''}${forUpdate ? ' FOR UPDATE' : ''}`)
                .get(...(allowCodeMatch ? [salesUnitId, salesUnitId] : [salesUnitId])) as (JsonRow & {
                createdAt: string;
            }) | undefined;
            const row = parseJson<Record<string, unknown>>(stored);
            if (row) {
                return { createdAt: stored?.createdAt ?? '', table, row };
            }
        }
        return undefined;
    }
    async function salesUnitCodeExists(salesUnitCode: string, excludeSalesUnitId?: string) {
        const matches = async (table: SalesUnitTable) => await db.database
            .prepare(`SELECT id FROM ${table} WHERE upper(sales_unit_code) = upper(?) AND id <> ? LIMIT 1`)
            .get(salesUnitCode, excludeSalesUnitId ?? '') as {
            id: string;
        } | undefined;
        return Boolean(await matches('sales_units') || await matches('sales_units_optional'));
    }
    function salesUnitCodeLockKey(salesUnitCode: string) {
        return `sales-unit-code:${salesUnitCode.toLocaleUpperCase()}`;
    }
    function salesUnitWarehouseCodeLockKey(shippingCode: string) {
        return `sales-unit-warehouse-code:${shippingCode.toLocaleUpperCase()}`;
    }
    async function lockProductCatalogWrite(kind: ProductCatalogKind, codes: string[]) {
        // Catalog maintenance is low-volume; one write-domain lock establishes a deadlock-free order across create, recode, and delete paths.
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended('product-catalog-options', 0))");
        await acquireAdvisoryTransactionLocks(db, codes.map((value) => text(value).toUpperCase()).filter(Boolean).map((code) => `product-catalog-code:${kind}:${code}`));
    }
    function normalizeDateInput(value: unknown, errorCode = 'INVALID_INVENTORY_DATE') {
        const raw = text(value);
        const match = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/) ?? raw.match(/^(\d{4})(\d{2})(\d{2})$/);
        if (!match) {
            throw new Error(errorCode);
        }
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        const date = new Date(Date.UTC(year, month - 1, day));
        if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
            throw new Error(errorCode);
        }
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    function optionalDateInput(value: unknown) {
        return text(value) ? normalizeDateInput(value) : '';
    }
    function nonNegativeInventoryNumber(value: unknown, fallback = 0) {
        if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
            return fallback;
        }
        const parsed = optionalNumberValue(value);
        if (parsed === undefined || parsed < 0) {
            throw new Error('INVALID_INVENTORY_QUANTITY');
        }
        return parsed;
    }
    function optionalPositiveInteger(value: unknown) {
        if (value === undefined || value === null || text(value) === '') {
            return null;
        }
        const parsed = optionalNumberValue(value);
        if (parsed === undefined || parsed <= 0 || !Number.isInteger(parsed)) {
            throw new Error('INVALID_INVENTORY_QUANTITY');
        }
        return parsed;
    }
    async function warehouseByIdOrName(input: {
        warehouseId?: unknown;
        warehouseName?: unknown;
    }) {
        const warehouseId = text(input.warehouseId);
        const warehouseName = text(input.warehouseName);
        const row = parseJson<Record<string, unknown>>(warehouseId
            ? (await db.database.prepare('SELECT data_json FROM warehouses WHERE id = ?').get(warehouseId) as JsonRow | undefined)
            : warehouseName
                ? (await db.database.prepare('SELECT data_json FROM warehouses WHERE name = ?').get(warehouseName) as JsonRow | undefined)
                : undefined);
        return row;
    }
    async function warehouseByIdOrNameForImport(input: {
        warehouseId?: unknown;
        warehouseName?: unknown;
    }) {
        const warehouse = await warehouseByIdOrName(input);
        if (warehouse && text(warehouse.status) === 'archived') {
            throw new Error('INVENTORY_ARCHIVED_WAREHOUSE');
        }
        return warehouse;
    }
    async function warehouseByExactName(warehouseName: string) {
        const row = await db.database.prepare('SELECT id, name, status, data_json FROM warehouses WHERE name = ?').get(warehouseName) as StoredWarehouseRow | undefined;
        return row ? warehouseRecordFromStored(row) : undefined;
    }
    function normalizedWarehouseLookupValue(value: unknown) {
        return text(value).replace(/\s+/g, '').toLocaleLowerCase();
    }
    async function warehouseByImportName(warehouseName: string): Promise<{
        warehouse?: Record<string, unknown>;
        aliasMatched: boolean;
    }> {
        const exact = await warehouseByExactName(warehouseName);
        if (exact) {
            return { warehouse: exact, aliasMatched: false };
        }
        const normalizedImportName = normalizedWarehouseLookupValue(warehouseName);
        if (normalizedImportName.length < 4) {
            return { aliasMatched: false };
        }
        const rows = await db.database
            .prepare("SELECT id, name, status, data_json FROM warehouses WHERE status <> 'archived' ORDER BY id")
            .all() as StoredWarehouseRow[];
        const matches = rows.filter((row) => {
            const normalizedStoredName = normalizedWarehouseLookupValue(row.name);
            return (normalizedStoredName.length >= 4 &&
                (normalizedImportName.includes(normalizedStoredName) || normalizedStoredName.includes(normalizedImportName)));
        });
        return matches.length === 1 ? { warehouse: warehouseRecordFromStored(matches[0]), aliasMatched: true } : { aliasMatched: false };
    }
    type StoredWarehouseRow = {
        id: string;
        name: string;
        status: string;
        data_json: string;
    };
    async function storedWarehouseById(warehouseId: string) {
        return await db.database.prepare('SELECT id, name, status, data_json FROM warehouses WHERE id = ?').get(warehouseId) as StoredWarehouseRow | undefined;
    }
    function warehouseRecordFromStored(row: StoredWarehouseRow) {
        const data = jsonValue(row.data_json) as Record<string, unknown>;
        return {
            ...data,
            id: row.id,
            code: text(data.code, row.id),
            name: row.name,
            status: row.status
        };
    }
    type StoredFactoryRow = StoredWarehouseRow;
    async function storedFactoryById(factoryId: string) {
        return await db.database.prepare('SELECT id, name, status, data_json FROM factories WHERE id = ?').get(factoryId) as StoredFactoryRow | undefined;
    }
    function factoryRecordFromStored(row: StoredFactoryRow) {
        const data = jsonValue(row.data_json) as Record<string, unknown>;
        return {
            ...data,
            id: row.id,
            code: text(data.code, row.id),
            name: row.name,
            status: row.status
        };
    }
    async function factoryByIdOrNameForImport(input: { factoryId?: unknown; factoryName?: unknown }) {
        const factoryId = text(input.factoryId);
        const factoryName = text(input.factoryName);
        const row = factoryId
            ? await storedFactoryById(factoryId)
            : factoryName
                ? await db.database.prepare('SELECT id, name, status, data_json FROM factories WHERE name = ?').get(factoryName) as StoredFactoryRow | undefined
                : undefined;
        if (row?.status === 'archived') throw new Error('INVENTORY_ARCHIVED_FACTORY');
        return row ? factoryRecordFromStored(row) : undefined;
    }
    function normalizeWarehouseName(value: unknown) {
        const name = text(value);
        if (!name) {
            throw new Error('WAREHOUSE_NAME_REQUIRED');
        }
        if (name.length > 80) {
            throw new Error('WAREHOUSE_NAME_TOO_LONG');
        }
        return name;
    }
    function normalizeWarehouseStatus(value: unknown, fallback = '启用') {
        const status = text(value, fallback);
        if (!['启用', '停用'].includes(status)) {
            throw new Error('WAREHOUSE_STATUS_INVALID');
        }
        return status;
    }
    function normalizeWarehouseCode(value: unknown) {
        const raw = text(value);
        if (!raw) {
            return `WH-${randomUUID().slice(0, 8).toUpperCase()}`;
        }
        const code = raw.toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9-]{1,38}[A-Z0-9]$/.test(code)) {
            throw new Error('WAREHOUSE_CODE_INVALID');
        }
        return code.startsWith('WH-') ? code : `WH-${code}`;
    }
    function normalizeFactoryName(value: unknown) {
        const name = text(value);
        if (!name) throw new Error('FACTORY_NAME_REQUIRED');
        if (name.length > 80) throw new Error('FACTORY_NAME_TOO_LONG');
        return name;
    }
    function normalizeFactoryCode(value: unknown) {
        const raw = text(value);
        if (!raw) return `FA-${randomUUID().slice(0, 8).toUpperCase()}`;
        const code = raw.toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9-]{1,38}[A-Z0-9]$/.test(code)) throw new Error('FACTORY_CODE_INVALID');
        return code.startsWith('FA-') ? code : `FA-${code}`;
    }
    function normalizeFactoryStatus(value: unknown, fallback = '启用') {
        const status = text(value, fallback);
        if (!['启用', '停用'].includes(status)) throw new Error('FACTORY_STATUS_INVALID');
        return status;
    }
    async function factoryNameExists(name: string, excludeFactoryId = '') {
        return Boolean(await db.database.prepare('SELECT id FROM factories WHERE name = ? AND id <> ? LIMIT 1').get(name, excludeFactoryId));
    }
    const warehouseImportFieldKeys = [
        'systemOrderNo',
        'sourceDocumentNo',
        'sourceSubOrderNo',
        'shopName',
        'skuCode',
        'productName',
        'quantity',
        'orderNo',
        'expressNo',
        'paidAt',
        'shippedAt',
        'salesAmount',
        'shippingAddress',
        'shippingProvince',
        'shippingCity',
        'shippingDistrict'
    ] as const;
    const requiredWarehouseImportFieldKeys = ['systemOrderNo', 'sourceSubOrderNo', 'skuCode', 'quantity', 'shippedAt'] as const;
    function normalizeWarehouseImportSettings(value: unknown) {
        const input = plainRecord(value) ?? {};
        const templateType = text(input.templateType);
        if (templateType !== 'runjia_chuzhou' && templateType !== 'jingfa_chenzhou') {
            throw new Error('WAREHOUSE_IMPORT_TEMPLATE_INVALID');
        }
        const sheetName = text(input.sheetName, '原档');
        if (sheetName.length > 80) {
            throw new Error('WAREHOUSE_IMPORT_SHEET_NAME_INVALID');
        }
        const inputFields = plainRecord(input.fields) ?? {};
        const fields = Object.fromEntries(warehouseImportFieldKeys
            .filter((key) => Object.prototype.hasOwnProperty.call(inputFields, key))
            .map((key) => [key, text(inputFields[key])])) as Record<(typeof warehouseImportFieldKeys)[number], string>;
        if (requiredWarehouseImportFieldKeys.some((key) => !fields[key])) {
            throw new Error('WAREHOUSE_IMPORT_REQUIRED_FIELD_MISSING');
        }
        if (Object.values(fields).some((header) => header.length > 120)) {
            throw new Error('WAREHOUSE_IMPORT_FIELD_TOO_LONG');
        }
        const configuredHeaders = Object.values(fields).filter(Boolean);
        if (new Set(configuredHeaders).size !== configuredHeaders.length) {
            throw new Error('WAREHOUSE_IMPORT_FIELD_DUPLICATE');
        }
        return { templateType, sheetName, fields };
    }
    function normalizeWarehouseInventoryImportSettings(value: unknown) {
        const input = plainRecord(value) ?? {};
        const inputFields = plainRecord(input.fields) ?? {};
        const fields = {
            goodsCode: text(inputFields.goodsCode),
            goodsName: text(inputFields.goodsName),
            quantity: text(inputFields.quantity)
        };
        if (Object.values(fields).some((header) => !header)) {
            throw new Error('WAREHOUSE_INVENTORY_IMPORT_REQUIRED_FIELD_MISSING');
        }
        if (Object.values(fields).some((header) => header.length > 120)) {
            throw new Error('WAREHOUSE_INVENTORY_IMPORT_FIELD_TOO_LONG');
        }
        if (new Set(Object.values(fields)).size !== Object.values(fields).length) {
            throw new Error('WAREHOUSE_INVENTORY_IMPORT_FIELD_DUPLICATE');
        }
        return { fields };
    }
    async function warehouseNameExists(name: string, excludeWarehouseId = '') {
        return Boolean(await db.database
            .prepare('SELECT id FROM warehouses WHERE name = ? AND id <> ? LIMIT 1')
            .get(name, excludeWarehouseId) as {
            id: string;
        } | undefined);
    }
    function warehouseNameLockKey(name: string) {
        return `warehouse-name:${name.toLocaleLowerCase()}`;
    }
    function platformShopNameLockKey(name: string) {
        return `platform-shop-name:${normalizeLookupValue(name)}`;
    }
    async function warehouseProductCount(warehouseId: string) {
        const productKeys = new Set<string>();
        const latest = await db.database
            .prepare('SELECT MAX(cutoff_date) AS cutoff_date FROM inventory_snapshots WHERE warehouse_id = ?')
            .get(warehouseId) as {
            cutoff_date: string | null;
        } | undefined;
        if (latest?.cutoff_date) {
            const snapshotRows = await db.database
                .prepare('SELECT DISTINCT product_id, product_name FROM inventory_snapshots WHERE warehouse_id = ? AND cutoff_date = ?')
                .all(warehouseId, latest.cutoff_date) as Array<{
                product_id: string;
                product_name: string;
            }>;
            for (const row of snapshotRows) {
                productKeys.add((await warehouseProductIdentityFromSnapshot(row)).key);
            }
        }
        const codeRows = await db.database
            .prepare("SELECT DISTINCT sales_unit_id, product_name FROM sales_unit_warehouse_codes WHERE warehouse_id = ? AND status <> 'archived'")
            .all(warehouseId) as Array<{
            sales_unit_id: string | null;
            product_name: string;
        }>;
        for (const row of codeRows) {
            productKeys.add((await warehouseProductIdentityFromWarehouseCode(row)).key);
        }
        return productKeys.size;
    }
    type WarehouseProductIdentity = {
        key: string;
        product?: Pick<ProductRecord, 'productId' | 'productCode' | 'productName'>;
    };
    function warehouseProductIdentityFromProduct(product: Pick<ProductRecord, 'productId' | 'productCode' | 'productName'>): WarehouseProductIdentity {
        return {
            key: `product:${product.productId}`,
            product: {
                productId: product.productId,
                productCode: product.productCode,
                productName: product.productName
            }
        };
    }
    async function warehouseProductIdentityFromSnapshot(row: {
        product_id?: string | null;
        product_name?: string | null;
    } | Record<string, unknown>): Promise<WarehouseProductIdentity> {
        const productId = text((row as Record<string, unknown>).productId ?? (row as {
            product_id?: string | null;
        }).product_id);
        if (productId) {
            const product = await productSummary(productId);
            return product ? warehouseProductIdentityFromProduct(product) : { key: `product:${productId}` };
        }
        const productCode = text((row as Record<string, unknown>).productCode);
        if (productCode) {
            return { key: `code:${productCode.toUpperCase()}` };
        }
        return { key: `name:${text((row as Record<string, unknown>).productName ?? (row as {
                product_name?: string | null;
            }).product_name)}` };
    }
    async function warehouseProductIdentityFromWarehouseCode(row: {
        sales_unit_id?: string | null;
        product_name: string;
    }): Promise<WarehouseProductIdentity> {
        const salesUnitId = text(row.sales_unit_id);
        if (salesUnitId) {
            const salesUnit = await findSalesUnitStorage(salesUnitId);
            if (salesUnit) {
                const components = await salesUnitComponentsForRecord(salesUnit.row);
                if (components.length === 1) {
                    return warehouseProductIdentityFromProduct(components[0]);
                }
            }
            return { key: `sales-unit:${salesUnitId}` };
        }
        const product = await productByIdOrExactName({ productName: row.product_name });
        if (product) {
            return warehouseProductIdentityFromProduct(product);
        }
        return { key: `name:${text(row.product_name)}` };
    }
    async function salesUnitIdsByExactName(productName: string, filters: {
        activeOnly?: boolean;
    } = {}) {
        const ids: string[] = [];
        for (const table of ['sales_units', 'sales_units_optional'] as SalesUnitTable[]) {
            const statement = filters.activeOnly
                ? db.database.prepare(`SELECT id, data_json FROM ${table} WHERE status = '启用' AND data_json ->> 'name' = ? ORDER BY id`)
                : db.database.prepare(`SELECT id, data_json FROM ${table} WHERE data_json ->> 'name' = ? ORDER BY id`);
            const rows = await statement.all(productName) as Array<{
                id: string;
            } & JsonRow>;
            for (const row of rows) {
                const data = jsonValue(row.data_json) as Record<string, unknown>;
                ids.push(text(data.salesUnitId ?? data.id, row.id));
            }
        }
        return ids;
    }
    async function activeSalesUnitIdsByExactName(productName: string) {
        return await salesUnitIdsByExactName(productName, { activeOnly: true });
    }
    async function activeFormalSalesUnitIdsByExactName(productName: string) {
        const rows = await db.database
            .prepare("SELECT id, data_json FROM sales_units WHERE status = '启用' AND data_json ->> 'name' = ? ORDER BY id")
            .all(productName) as Array<{
            id: string;
        } & JsonRow>;
        return rows.map((row) => {
            const data = jsonValue(row.data_json) as Record<string, unknown>;
            return text(data.salesUnitId ?? data.id, row.id);
        });
    }
    async function warehouseCodeImportSalesUnitResolution(productName: string): Promise<Pick<SalesUnitWarehouseCodeMapping, 'salesUnitId' | 'formalSalesUnit' | 'unmatchedSalesUnit' | 'createSalesUnit'>> {
        const allIds = await salesUnitIdsByExactName(productName);
        const activeIds = await activeSalesUnitIdsByExactName(productName);
        if (allIds.length === 1 && activeIds.length === 1 && allIds[0] === activeIds[0]) {
            const formalSalesUnit = (await activeFormalSalesUnitIdsByExactName(productName)).includes(activeIds[0]);
            return { salesUnitId: activeIds[0], ...(formalSalesUnit ? { formalSalesUnit: true } : {}) };
        }
        if (allIds.length === 0) {
            return { createSalesUnit: true };
        }
        return { unmatchedSalesUnit: true };
    }
    async function createOptionalSalesUnitForWarehouseCode(mapping: SalesUnitWarehouseCodeMapping, operator: string) {
        const name = text(mapping.productName);
        if (!name) {
            return undefined;
        }
        const activeSalesUnitIds = await activeSalesUnitIdsByExactName(name);
        if (activeSalesUnitIds.length === 1) {
            return activeSalesUnitIds[0];
        }
        if ((await salesUnitIdsByExactName(name)).length > 0) {
            return undefined;
        }
        const salesUnitId = `SU-${randomUUID().slice(0, 8).toUpperCase()}`;
        const requestedSalesUnitCode = text(mapping.shippingCode, salesUnitId);
        // Use the same code-scoped lock as normal sales-unit creation before choosing the imported unit code.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [salesUnitCodeLockKey(requestedSalesUnitCode)]);
        // Repeat the name-resolution decision after waiting for the code lock; names are intentionally non-unique, so this is a workflow check rather than an index constraint.
        const lockedActiveSalesUnitIds = await activeSalesUnitIdsByExactName(name);
        if (lockedActiveSalesUnitIds.length === 1) {
            return lockedActiveSalesUnitIds[0];
        }
        if ((await salesUnitIdsByExactName(name)).length > 0) {
            return undefined;
        }
        const salesUnitCode = await salesUnitCodeExists(requestedSalesUnitCode) ? salesUnitId : requestedSalesUnitCode;
        if (salesUnitCode !== requestedSalesUnitCode) {
            await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [salesUnitCodeLockKey(salesUnitCode)]);
        }
        const row = {
            salesUnitId,
            salesUnitCode,
            name,
            productId: '',
            productCode: '',
            productName: '',
            components: [],
            componentsSummary: '',
            owner: await ownerLabelByRoles(['电商经理', '供应链经理'], '', operator),
            listingStatus: '停用',
            status: '停用',
            codeReviewStatus: 'pending',
            codeReviewLabel: '待校正货品编号与组成产品',
            importedSourceCode: requestedSalesUnitCode,
            importedWarehouseId: text(mapping.warehouseId),
            createdFrom: 'warehouse_code_import',
            qty30d: 0,
            netSales30d: 0,
            grossProfit30d: 0
        } as Record<string, unknown>;
        await db.database
            .prepare(`INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
            .run(salesUnitId, '', salesUnitCode, '停用', json(row));
        await audit(db, operator, '创建待校正货品', `货品 ${salesUnitCode}`, {
            goodsCode: salesUnitCode,
            source: 'warehouse_code_import'
        });
        return salesUnitId;
    }
    async function salesUnitNameById(salesUnitId: string) {
        const stored = await findSalesUnitStorage(salesUnitId);
        return stored ? text(stored.row.name) : '';
    }
    type StoredWarehouseCodeRow = {
        id: string;
        shipping_code: string;
        product_name: string;
        warehouse_id: string;
        sales_unit_id: string | null;
        status: string;
        data_json: string;
    };
    async function salesUnitWarehouseCodeRowsByShippingCode(shippingCode: string) {
        return await db.database
            .prepare(`SELECT id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json
         FROM sales_unit_warehouse_codes
         WHERE upper(shipping_code) = upper(?)
         ORDER BY id`)
            .all(shippingCode) as StoredWarehouseCodeRow[];
    }
    async function warehouseCodeMappingFromRow(row: StoredWarehouseCodeRow): Promise<SalesUnitWarehouseCodeMapping> {
        const data = jsonValue(row.data_json) as Record<string, unknown>;
        const warehouse = parseJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM warehouses WHERE id = ?').get(row.warehouse_id) as JsonRow | undefined);
        const salesUnitId = text(row.sales_unit_id);
        return {
            productName: (salesUnitId ? await salesUnitNameById(salesUnitId) : '') || row.product_name,
            shippingCode: row.shipping_code,
            warehouseName: text(warehouse?.name ?? data.warehouseName),
            warehouseId: row.warehouse_id,
            ...(salesUnitId ? { salesUnitId } : {}),
            ...(data.unmatchedSalesUnit === true ? { unmatchedSalesUnit: true } : {})
        };
    }
    function hasOwnField(record: Record<string, unknown>, field: string) {
        return Object.prototype.hasOwnProperty.call(record, field);
    }
    function importRowNo(record: Record<string, unknown> | undefined, index: number) {
        const parsed = optionalNumberValue(record?.rowNo);
        return parsed !== undefined && Number.isInteger(parsed) && parsed > 0 ? parsed : index + 1;
    }
    function importRowId(record: Record<string, unknown> | undefined, rowNo: number) {
        return text(record?.rowId, String(rowNo));
    }
    function selectedImportRow(record: Record<string, unknown> | undefined) {
        return record?.selected !== false && record?.selected !== 'false';
    }
    async function previewSalesUnitWarehouseCodeImport(input: Record<string, unknown>, options: {
        selectedOnly?: boolean;
        preferWarehouseId?: boolean;
    } = {}): Promise<SalesUnitWarehouseCodePreview> {
        const rawRows = Array.isArray(input.rows) ? input.rows : [];
        const sourceRows = options.selectedOnly ? rawRows.filter((row) => selectedImportRow(plainRecord(row))) : rawRows;
        const normalizedRecords = sourceRows.map((rawRow, index) => {
            const record = plainRecord(rawRow);
            const shippingCode = text(record?.shippingCode);
            return { rawRow, record, index, shippingCode };
        });
        const codeCounts = new Map<string, number>();
        for (const row of normalizedRecords) {
            if (row.shippingCode) {
                codeCounts.set(row.shippingCode, (codeCounts.get(row.shippingCode) ?? 0) + 1);
            }
        }
        const rows: SalesUnitWarehouseCodePreviewRow[] = [];
        // A transaction is bound to one pg Client, so preview rows must query it sequentially rather than overlap client.query calls.
        for (const { record, index, shippingCode } of normalizedRecords) {
            const rowNo = importRowNo(record, index);
            const rowId = importRowId(record, rowNo);
            const errors: string[] = [];
            if (!record) {
                errors.push('缺列：productName、shippingCode、warehouseName。');
            }
            const missingColumns = record ? ['productName', 'shippingCode', 'warehouseName'].filter((field) => !hasOwnField(record, field)) : [];
            if (missingColumns.length > 0) {
                errors.push(`缺列：${missingColumns.join('、')}。`);
            }
            const productName = text(record?.productName);
            const warehouseName = text(record?.warehouseName);
            const requestedWarehouseId = text(record?.warehouseId);
            const submittedNext = plainRecord(record?.next);
            const hasValidSubmittedPreviewSignature = verifyWarehouseCodePreviewSignature(record);
            const requiresPreviewSignature = options.preferWarehouseId && record
                ? hasOwnField(record, 'existing') || hasOwnField(record, 'next') || hasOwnField(record, 'previewSignature')
                : false;
            const canUseStableWarehouseId = Boolean(options.preferWarehouseId && requestedWarehouseId && hasValidSubmittedPreviewSignature && text(record?.action)) &&
                text(submittedNext?.warehouseId) === requestedWarehouseId &&
                text(submittedNext?.warehouseName) === warehouseName;
            const warnings: string[] = [];
            if (requiresPreviewSignature && !hasValidSubmittedPreviewSignature) {
                errors.push('导入数据已变化，请重新检查。');
            }
            if (!productName) {
                errors.push('货品名称不能为空。');
            }
            if (!shippingCode) {
                errors.push('货品编号不能为空。');
            }
            if (!warehouseName && !canUseStableWarehouseId) {
                errors.push('仓库名称不能为空。');
            }
            if (shippingCode && (codeCounts.get(shippingCode) ?? 0) > 1) {
                errors.push('货品编号在导入文件中重复。');
            }
            const warehouseResolution = canUseStableWarehouseId
                ? { warehouse: await warehouseByIdOrName({ warehouseId: requestedWarehouseId }), aliasMatched: false }
                : warehouseName
                    ? await warehouseByImportName(warehouseName) : { warehouse: undefined, aliasMatched: false };
            const warehouse = warehouseResolution.warehouse;
            if ((warehouseName || canUseStableWarehouseId) && !warehouse) {
                errors.push('仓库不存在。');
            }
            else if (text(warehouse?.status) === 'archived') {
                errors.push('仓库已归档，无法导入。');
            }
            else if (warehouseResolution.aliasMatched) {
                warnings.push(`仓库名称已按系统仓库“${text(warehouse?.name)}”匹配`);
            }
            const existingRows = shippingCode ? await salesUnitWarehouseCodeRowsByShippingCode(shippingCode) : [];
            if (existingRows.length > 1) {
                errors.push('系统中已存在重复货品编号，请先清理后再导入。');
            }
            const existingRow = existingRows.length === 1 ? existingRows[0] : undefined;
            const existing = existingRow ? await warehouseCodeMappingFromRow(existingRow) : undefined;
            const warehouseId = text(warehouse?.id);
            const resolvedWarehouseName = text(warehouse?.name ?? warehouseName);
            const requestedSalesUnitId = text(record?.salesUnitId);
            const requestedSalesUnit = requestedSalesUnitId ? await findSalesUnitStorage(requestedSalesUnitId, false, false) : undefined;
            if (requestedSalesUnitId && (!requestedSalesUnit || text(requestedSalesUnit.row.status) === archivedStatus)) {
                errors.push('选择的货品不存在或已归档。');
            }
            const requestedSalesUnitRow = requestedSalesUnit && text(requestedSalesUnit.row.status) !== archivedStatus ? requestedSalesUnit.row : undefined;
            const requestedSalesUnitName = requestedSalesUnitRow ? text(requestedSalesUnitRow.name) : '';
            if (requestedSalesUnitId && requestedSalesUnitName && requestedSalesUnitName !== productName) {
                errors.push('选择的货品与货品名称不一致，请重新选择。');
            }
            const salesUnitResolution = requestedSalesUnit
                ? {
                    salesUnitId: requestedSalesUnitId,
                    ...(requestedSalesUnit.table === 'sales_units' ? { formalSalesUnit: true } : {})
                }
                : productName ? await warehouseCodeImportSalesUnitResolution(productName) : {};
            const salesUnitId = salesUnitResolution.salesUnitId;
            const formalSalesUnit = salesUnitResolution.formalSalesUnit === true;
            const createSalesUnit = salesUnitResolution.createSalesUnit === true;
            const unmatchedSalesUnit = Boolean(productName && salesUnitResolution.unmatchedSalesUnit === true);
            if (createSalesUnit) {
                warnings.push('未匹配到现有货品，确认后将创建待校正货品并绑定货品编号');
            }
            if (unmatchedSalesUnit) {
                warnings.push('未匹配到唯一启用货品，将不关联货品编号');
            }
            const next: SalesUnitWarehouseCodeMapping | undefined = errors.length === 0
                ? {
                    productName,
                    shippingCode,
                    warehouseName: resolvedWarehouseName,
                    warehouseId,
                    ...(salesUnitId ? { salesUnitId } : {}),
                    ...(formalSalesUnit ? { formalSalesUnit } : {}),
                    ...(createSalesUnit ? { createSalesUnit } : {}),
                    ...(unmatchedSalesUnit ? { unmatchedSalesUnit } : {})
                }
                : undefined;
            let action: SalesUnitWarehouseCodePreviewRow['action'] = 'error';
            if (next) {
                if (!existing) {
                    action = 'create';
                }
                else if (!next.createSalesUnit &&
                    existing.productName === next.productName &&
                    existing.warehouseId === next.warehouseId &&
                    text(existing.salesUnitId) === text(next.salesUnitId) &&
                    (existing.unmatchedSalesUnit === true) === (next.unmatchedSalesUnit === true)) {
                    action = 'unchanged';
                }
                else {
                    action = 'update';
                }
            }
            const previewRow: SalesUnitWarehouseCodePreviewRow = {
                rowId,
                rowNo,
                action,
                productName,
                shippingCode,
                warehouseName: resolvedWarehouseName || warehouseName,
                ...(requestedSalesUnitId ? { salesUnitId: requestedSalesUnitId } : {}),
                ...(warehouseId ? { warehouseId } : {}),
                errors,
                ...(warnings.length > 0 ? { warnings } : {}),
                ...(unmatchedSalesUnit ? { unmatchedSalesUnit } : {}),
                ...(existing ? { existing } : {}),
                ...(next ? { next } : {})
            };
            rows.push({
                ...previewRow,
                previewSignature: signWarehouseCodePreviewRow(previewRow as unknown as Record<string, unknown>)
            });
        }
        const counts = rows.reduce((sum, row) => {
            sum[row.action] += 1;
            return sum;
        }, { total: rows.length, create: 0, update: 0, unchanged: 0, error: 0 });
        return { rows, counts };
    }
    function warehouseCodeDataJson(input: SalesUnitWarehouseCodeMapping & {
        id: string;
        status: string;
    }) {
        return json({
            id: input.id,
            productName: input.productName,
            shippingCode: input.shippingCode,
            warehouseId: input.warehouseId,
            warehouseName: input.warehouseName,
            salesUnitId: input.salesUnitId ?? null,
            unmatchedSalesUnit: input.unmatchedSalesUnit === true,
            status: input.status
        });
    }
    function previewSignatureSecret() {
        return process.env.AUTH_SECRET || processLocalPreviewSignatureSecret;
    }
    function warehouseCodePreviewMappingSignaturePayload(input: Record<string, unknown> | SalesUnitWarehouseCodeMapping | undefined) {
        const record = plainRecord(input);
        if (!record) {
            return null;
        }
        return {
            productName: text(record.productName),
            shippingCode: text(record.shippingCode),
            warehouseName: text(record.warehouseName),
            warehouseId: text(record.warehouseId),
            salesUnitId: text(record.salesUnitId),
            unmatchedSalesUnit: record.unmatchedSalesUnit === true,
            createSalesUnit: record.createSalesUnit === true
        };
    }
    function warehouseCodePreviewSignaturePayload(input: Record<string, unknown>) {
        const rowNo = optionalNumberValue(input.rowNo);
        return JSON.stringify({
            rowId: text(input.rowId),
            rowNo: rowNo !== undefined && Number.isInteger(rowNo) ? rowNo : 0,
            action: text(input.action),
            productName: text(input.productName),
            shippingCode: text(input.shippingCode),
            warehouseName: text(input.warehouseName),
            warehouseId: text(input.warehouseId),
            existing: warehouseCodePreviewMappingSignaturePayload(input.existing as Record<string, unknown> | undefined),
            next: warehouseCodePreviewMappingSignaturePayload(input.next as Record<string, unknown> | undefined)
        });
    }
    function signWarehouseCodePreviewRow(input: Record<string, unknown>) {
        return createHmac('sha256', previewSignatureSecret()).update(warehouseCodePreviewSignaturePayload(input)).digest('base64url');
    }
    function verifyWarehouseCodePreviewSignature(input: Record<string, unknown> | undefined) {
        const signature = text(input?.previewSignature);
        if (!input || !signature) {
            return false;
        }
        try {
            const expected = Buffer.from(signWarehouseCodePreviewRow(input), 'base64url');
            const actual = Buffer.from(signature, 'base64url');
            return expected.length === actual.length && timingSafeEqual(expected, actual);
        }
        catch {
            return false;
        }
    }
    function warehouseCodePreviewMappingMatches(left: Record<string, unknown> | undefined, right: SalesUnitWarehouseCodeMapping | undefined) {
        if (!left || !right) {
            return false;
        }
        const leftWarehouseId = text(left.warehouseId);
        const rightWarehouseId = text(right.warehouseId);
        const warehouseMatches = leftWarehouseId || rightWarehouseId ? leftWarehouseId === rightWarehouseId : text(left.warehouseName) === text(right.warehouseName);
        return (text(left.productName) === text(right.productName) &&
            text(left.shippingCode) === text(right.shippingCode) &&
            warehouseMatches &&
            text(left.salesUnitId) === text(right.salesUnitId) &&
            (left.unmatchedSalesUnit === true) === (right.unmatchedSalesUnit === true) &&
            (left.createSalesUnit === true) === (right.createSalesUnit === true));
    }
    async function productByIdOrExactName(input: {
        productId?: unknown;
        productName?: unknown;
    }) {
        const productId = text(input.productId);
        if (productId) {
            return await productById(productId);
        }
        const productName = text(input.productName);
        if (!productName) {
            return undefined;
        }
        const matches = listJson<ProductRecord>(await db.database.prepare('SELECT data_json FROM products WHERE product_name = ? ORDER BY product_code LIMIT 2').all(productName) as JsonRow[]);
        return matches.length === 1 ? matches[0] : undefined;
    }
    function costFromVersion(version: VersionRecord | undefined) {
        const snapshot = version?.snapshot ?? {};
        return firstNumberValue(snapshotNumberValue(snapshot, 'factoryCost'), snapshotNumberValue(snapshot, 'estimatedBomCost'), snapshotNumberValue(snapshot, 'offlineCost'), snapshotNumberValue(snapshot, 'onlineCost'));
    }
    function priceFromVersion(version: VersionRecord | undefined) {
        const snapshot = version?.snapshot ?? {};
        return firstNumberValue(snapshotNumberValue(snapshot, 'standardPrice'), snapshotNumberValue(snapshot, 'expectedDealPrice'), snapshotNumberValue(snapshot, 'msrp'));
    }
    async function currentProductCost(productId: string) {
        return costFromVersion(await latestVersionRow(db, 'product_cost_versions', productId));
    }
    async function currentProductSalesPrice(productId: string) {
        return priceFromVersion(await latestVersionRow(db, 'product_price_versions', productId));
    }
    type InventoryGoodsStorage = {
        id: string;
        code: string;
        name: string;
        status: string;
        row: Record<string, unknown>;
    };
    async function inventoryGoodsStorage(input: { goodsId?: unknown; goodsCode?: unknown }) {
        const goodsId = text(input.goodsId);
        const goodsCode = text(input.goodsCode);
        const candidates: InventoryGoodsStorage[] = [];
        for (const table of ['sales_units', 'sales_units_optional'] as SalesUnitTable[]) {
            const storedRows = await db.database
                .prepare(`SELECT id, sales_unit_code, status, data_json
                  FROM ${table}
                  WHERE (? <> '' AND id = ?)
                     OR (? = '' AND ? <> '' AND upper(sales_unit_code) = upper(?))
                  ORDER BY id`)
                .all(goodsId, goodsId, goodsId, goodsCode, goodsCode) as Array<{
                id: string;
                sales_unit_code: string;
                status: string;
                data_json: string;
            }>;
            for (const stored of storedRows) {
                const data = jsonValue(stored.data_json) as Record<string, unknown>;
                candidates.push({
                    id: stored.id,
                    code: stored.sales_unit_code,
                    name: text(data.name ?? data.goodsName, stored.sales_unit_code),
                    status: stored.status,
                    row: { ...data, id: stored.id, salesUnitId: stored.id, salesUnitCode: stored.sales_unit_code, status: stored.status }
                });
            }
        }
        if (candidates.length > 1) throw new Error('DUPLICATE_INVENTORY_GOODS_CODE');
        return candidates[0];
    }
    async function normalizeGoodsInventoryInputRow(rawRow: unknown, fallbackCutoffDate: string, options: { requireGoods: boolean }) {
        const record = plainRecord(rawRow);
        if (!record) throw new Error('INVALID_INVENTORY_QUANTITY');
        const cutoffDate = normalizeDateInput(record.cutoffDate ?? fallbackCutoffDate);
        if (cutoffDate !== fallbackCutoffDate) throw new Error('INVALID_INVENTORY_DATE');
        const warehouse = await warehouseByIdOrNameForImport(record);
        if (!warehouse) throw new Error('INVALID_INVENTORY_WAREHOUSE');
        const importedGoodsCode = text(record.importedGoodsCode ?? record.goodsCode);
        const importedGoodsName = text(record.importedGoodsName ?? record.goodsName);
        const quantity = nonNegativeInventoryNumber(record.quantity ?? record.pieceQuantity, 0);
        if (!Number.isInteger(quantity)) throw new Error('INVALID_INVENTORY_QUANTITY');
        let storage: InventoryGoodsStorage | undefined;
        try {
            storage = await inventoryGoodsStorage({ goodsId: record.goodsId, goodsCode: importedGoodsCode });
        } catch (error) {
            if (options.requireGoods || quantity !== 0) throw error;
        }
        if (!storage && options.requireGoods) throw new Error('INVENTORY_UNMATCHED_GOODS');
        if (storage && options.requireGoods && !text(record.goodsId)) throw new Error('INVENTORY_GOODS_ID_REQUIRED');
        if (storage && (storage.status === 'archived' || storage.status === '已归档')) {
            if (options.requireGoods || quantity !== 0) throw new Error('INVALID_INVENTORY_GOODS');
            storage = undefined;
        }
        const components = storage ? await salesUnitComponentsForRecord(storage.row) : [];
        return {
            cutoffDate,
            warehouseId: text(warehouse.id),
            warehouseName: text(warehouse.name),
            importedGoodsCode,
            importedGoodsName,
            importedGoodsIdentities: importedGoodsCode ? [{ code: importedGoodsCode, name: importedGoodsName }] : [],
            importedGoodsCodes: importedGoodsCode ? [importedGoodsCode] : [],
            importedGoodsNames: importedGoodsName ? [importedGoodsName] : [],
            goodsId: storage?.id ?? '',
            goodsCode: storage?.code ?? '',
            goodsName: storage?.name ?? '',
            quantity,
            componentCount: components.length,
            missingProductData: Boolean(storage && components.length === 0),
            nameMismatch: Boolean(storage && importedGoodsName && importedGoodsName !== storage.name),
            matchStatus: storage ? (text(record.goodsId) ? 'manual' : 'matched') : 'unmatched',
            status: storage ? '有效' : '待匹配'
        };
    }
    async function listGoodsInventorySnapshotRows(filters: { cutoffDate?: string; warehouseId?: string } = {}) {
        const cutoffDate = filters.cutoffDate ? normalizeDateInput(filters.cutoffDate) : '';
        const warehouseId = text(filters.warehouseId);
        const rowJson = "snapshots.data_json::jsonb || jsonb_build_object('updatedAt', snapshots.updated_at) AS data_json";
        const rows = cutoffDate && warehouseId
            ? await db.database.prepare(`SELECT ${rowJson}
                FROM warehouse_goods_inventory_snapshots snapshots
                WHERE snapshots.warehouse_id = ?
                  AND snapshots.cutoff_date = (
                    SELECT MAX(cutoff_date)
                    FROM warehouse_goods_inventory_snapshots
                    WHERE warehouse_id = ? AND cutoff_date <= ?
                  )
                ORDER BY snapshots.goods_code`).all(warehouseId, warehouseId, cutoffDate)
            : cutoffDate
                ? await db.database.prepare(`SELECT ${rowJson}
                    FROM warehouse_goods_inventory_snapshots snapshots
                    JOIN (
                      SELECT warehouse_id, MAX(cutoff_date) AS cutoff_date
                      FROM warehouse_goods_inventory_snapshots
                      WHERE cutoff_date <= ?
                      GROUP BY warehouse_id
                    ) latest
                      ON latest.warehouse_id = snapshots.warehouse_id
                     AND latest.cutoff_date = snapshots.cutoff_date
                    ORDER BY snapshots.warehouse_id, snapshots.goods_code`).all(cutoffDate)
                : warehouseId
                    ? await db.database.prepare(`SELECT ${rowJson}
                        FROM warehouse_goods_inventory_snapshots snapshots
                        WHERE snapshots.warehouse_id = ?
                          AND snapshots.cutoff_date = (
                            SELECT MAX(cutoff_date)
                            FROM warehouse_goods_inventory_snapshots
                            WHERE warehouse_id = ?
                          )
                        ORDER BY snapshots.goods_code`).all(warehouseId, warehouseId)
                    : await db.database.prepare(`SELECT ${rowJson}
                        FROM warehouse_goods_inventory_snapshots snapshots
                        JOIN (
                          SELECT warehouse_id, MAX(cutoff_date) AS cutoff_date
                          FROM warehouse_goods_inventory_snapshots
                          GROUP BY warehouse_id
                        ) latest
                          ON latest.warehouse_id = snapshots.warehouse_id
                         AND latest.cutoff_date = snapshots.cutoff_date
                        ORDER BY snapshots.warehouse_id, snapshots.goods_code`).all();
        return listJson<Record<string, unknown>>(rows as JsonRow[]);
    }
    async function normalizeInventoryInputRow(rawRow: unknown, fallbackCutoffDate: string, options: {
        requireProduct: boolean;
        requireExplicitProductId?: boolean;
    }) {
        const record = plainRecord(rawRow);
        if (!record) {
            throw new Error('INVALID_INVENTORY_QUANTITY');
        }
        const cutoffDate = normalizeDateInput(record.cutoffDate ?? fallbackCutoffDate);
        const warehouse = await warehouseByIdOrNameForImport(record);
        if (!warehouse) {
            throw new Error('INVALID_INVENTORY_WAREHOUSE');
        }
        if (options.requireExplicitProductId && !text(record.productId)) {
            throw new Error('INVENTORY_UNMATCHED_PRODUCT');
        }
        const product = await productByIdOrExactName(record);
        if (!product && options.requireProduct) {
            throw new Error(text(record.productId) ? 'INVALID_INVENTORY_PRODUCT' : 'INVENTORY_UNMATCHED_PRODUCT');
        }
        const unitsPerBox = optionalPositiveInteger(record.unitsPerBox);
        const pieceQuantity = nonNegativeInventoryNumber(record.pieceQuantity ?? record.pieces ?? record.quantity, 0);
        const boxQuantity = nonNegativeInventoryNumber(record.boxQuantity ?? record.boxes, 0);
        const normalizedProduct = product
            ? {
                productId: product.productId,
                productCode: product.productCode,
                productName: product.productName,
                matchStatus: 'matched'
            }
            : {
                productId: '',
                productCode: '',
                productName: text(record.productName),
                matchStatus: 'unmatched'
            };
        return {
            cutoffDate,
            warehouseId: text(warehouse.id),
            warehouseName: text(warehouse.name),
            reportProductName: text(record.reportProductName ?? record.productName),
            ...normalizedProduct,
            unitsPerBox,
            pieceQuantity,
            boxQuantity,
            expiryDate: optionalDateInput(record.expiryDate ?? record.expirationDate),
            productionDate: optionalDateInput(record.productionDate),
            remark: text(record.remark ?? record.note),
            status: text(record.status, '有效')
        };
    }
    function inventorySnapshotWithValues<T extends Record<string, unknown>>(row: T, currentCost: number | undefined, currentSalesPrice: number | undefined) {
        const pieceQuantity = optionalNumberValue(row.pieceQuantity) ?? 0;
        const costValue = currentCost === undefined ? null : round2(pieceQuantity * currentCost);
        return {
            ...row,
            currentCost: currentCost ?? null,
            costValue,
            remainingValue: costValue,
            currentSalesPrice: currentSalesPrice ?? null,
            salesPriceValue: currentSalesPrice === undefined ? null : round2(pieceQuantity * currentSalesPrice)
        };
    }
    async function enrichedInventorySnapshot<T extends Record<string, unknown>>(row: T) {
        const productId = text(row.productId);
        return inventorySnapshotWithValues(row,
            productId ? await currentProductCost(productId) : undefined,
            productId ? await currentProductSalesPrice(productId) : undefined);
    }
    // Request-local projections: never cache prices or costs across reads/transactions.
    async function enrichedInventorySnapshots(rows: Array<Record<string, unknown>>, kind: 'warehouse' | 'factory') {
        if (rows.length === 0) return [];
        const productIds = [...new Set(rows.map(row => text(row.productId)).filter(Boolean))];
        const locationIds = [...new Set(rows.map(row => text(row[`${kind}Id`])).filter(Boolean))];
        const latestVersions = async (table: 'product_cost_versions' | 'product_price_versions') => {
            if (productIds.length === 0) return new Map<string, VersionRecord>();
            const result = await db.query<JsonRow & { product_id: string }>(`
                SELECT DISTINCT ON (product_id) product_id, data_json FROM ${table}
                WHERE product_id = ANY($1::text[])
                ORDER BY product_id, effective_from DESC, ${productVersionNumericOrderSql} DESC, version_no DESC`, [productIds]);
            return new Map(result.rows.map(row => [row.product_id, jsonValue<VersionRecord>(row.data_json)]));
        };
        // Serialize the three bounded reads: a transaction shares one pg Client.
        const costs = await latestVersions('product_cost_versions');
        const prices = await latestVersions('product_price_versions');
        const locations = locationIds.length > 0
            ? await db.query<{ id: string; name: string }>(`SELECT id, name FROM ${kind === 'warehouse' ? 'warehouses' : 'factories'} WHERE id = ANY($1::text[])`, [locationIds])
            : { rows: [] };
        const names = new Map(locations.rows.map(row => [row.id, row.name]));
        return rows.map(row => inventorySnapshotWithValues({
            ...row,
            [`${kind}Name`]: names.get(text(row[`${kind}Id`])) ?? text(row[`${kind}Name`])
        }, costFromVersion(costs.get(text(row.productId))), priceFromVersion(prices.get(text(row.productId)))));
    }
    async function listLatestWarehouseProductRows(warehouseId: string) {
        const warehouse = await storedWarehouseById(warehouseId);
        if (!warehouse) {
            return undefined;
        }
        const latest = await db.database
            .prepare('SELECT MAX(cutoff_date) AS cutoff_date FROM inventory_snapshots WHERE warehouse_id = ?')
            .get(warehouseId) as {
            cutoff_date: string | null;
        } | undefined;
        const rowsByKey = new Map<string, Record<string, unknown>>();
        if (latest?.cutoff_date) {
            const snapshotRows = listJson<Record<string, unknown>>(await db.database
                .prepare('SELECT data_json FROM inventory_snapshots WHERE warehouse_id = ? AND cutoff_date = ? ORDER BY product_code, product_name')
                .all(warehouseId, latest.cutoff_date) as JsonRow[]);
            for (const enriched of await enrichedInventorySnapshots(snapshotRows.map(row => ({ ...row, shippingCodes: [] })), 'warehouse')) {
                rowsByKey.set((await warehouseProductIdentityFromSnapshot(enriched)).key, enriched);
            }
        }
        const codeRows = await db.database
            .prepare(`SELECT id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json
         FROM sales_unit_warehouse_codes
         WHERE warehouse_id = ? AND status <> 'archived'
         ORDER BY product_name, shipping_code`)
            .all(warehouseId) as StoredWarehouseCodeRow[];
        for (const codeRow of codeRows) {
            const mapping = await warehouseCodeMappingFromRow(codeRow);
            const identity = await warehouseProductIdentityFromWarehouseCode({ sales_unit_id: mapping.salesUnitId ?? null, product_name: mapping.productName });
            const existing = rowsByKey.get(identity.key);
            if (existing) {
                const shippingCodes = Array.isArray(existing.shippingCodes) ? existing.shippingCodes : [];
                existing.shippingCodes = Array.from(new Set([...shippingCodes.map(String), mapping.shippingCode])).sort();
                continue;
            }
            rowsByKey.set(identity.key, {
                warehouseId,
                warehouseName: warehouse.name,
                productId: identity.product?.productId ?? '',
                productCode: identity.product?.productCode ?? '',
                productName: identity.product?.productName ?? mapping.productName,
                pieceQuantity: null,
                boxQuantity: null,
                expiryDate: '',
                productionDate: '',
                status: codeRow.status,
                shippingCodes: [mapping.shippingCode],
                source: 'warehouse_code'
            });
        }
        return Array.from(rowsByKey.values()).sort((left, right) => String(left.productCode || left.productName).localeCompare(String(right.productCode || right.productName), 'zh-CN'));
    }
    async function listProductInventoryByWarehouse(productId: string) {
        const rows = listJson<Record<string, unknown>>(await db.database
            .prepare(`SELECT snapshots.data_json
           FROM inventory_snapshots snapshots
           JOIN (
             SELECT warehouse_id, MAX(cutoff_date) AS cutoff_date
             FROM inventory_snapshots
             WHERE product_id = ?
             GROUP BY warehouse_id
           ) latest
             ON latest.warehouse_id = snapshots.warehouse_id
            AND latest.cutoff_date = snapshots.cutoff_date
           WHERE snapshots.product_id = ?
           ORDER BY snapshots.warehouse_id`)
            .all(productId, productId) as JsonRow[]);
        return enrichedInventorySnapshots(rows, 'warehouse');
    }
    async function listInventorySnapshotRows(filters: {
        cutoffDate?: string;
        warehouseId?: string;
    } = {}) {
        const cutoffDate = filters.cutoffDate ? normalizeDateInput(filters.cutoffDate) : '';
        const warehouseId = text(filters.warehouseId);
        const rowJson = "snapshots.data_json::jsonb || jsonb_build_object('updatedAt', snapshots.updated_at) AS data_json";
        const rows = cutoffDate && warehouseId
            ? listJson<Record<string, unknown>>(await db.database
                .prepare(`SELECT ${rowJson}
                    FROM inventory_snapshots snapshots
                    WHERE snapshots.warehouse_id = ?
                      AND snapshots.cutoff_date = (
                        SELECT MAX(cutoff_date)
                        FROM inventory_snapshots
                        WHERE warehouse_id = ? AND cutoff_date <= ?
                      )
                    ORDER BY snapshots.product_code`)
                .all(warehouseId, warehouseId, cutoffDate) as JsonRow[])
            : cutoffDate
                ? listJson<Record<string, unknown>>(await db.database.prepare(`SELECT ${rowJson}
                    FROM inventory_snapshots snapshots
                    JOIN (
                      SELECT warehouse_id, MAX(cutoff_date) AS cutoff_date
                      FROM inventory_snapshots
                      WHERE cutoff_date <= ?
                      GROUP BY warehouse_id
                    ) latest
                      ON latest.warehouse_id = snapshots.warehouse_id
                     AND latest.cutoff_date = snapshots.cutoff_date
                    ORDER BY snapshots.warehouse_id, snapshots.product_code`).all(cutoffDate) as JsonRow[])
                : warehouseId
                    ? listJson<Record<string, unknown>>(await db.database
                        .prepare(`SELECT ${rowJson}
                            FROM inventory_snapshots snapshots
                            WHERE snapshots.warehouse_id = ?
                              AND snapshots.cutoff_date = (
                                SELECT MAX(cutoff_date)
                                FROM inventory_snapshots
                                WHERE warehouse_id = ?
                              )
                            ORDER BY snapshots.product_code`)
                        .all(warehouseId, warehouseId) as JsonRow[])
                    : listJson<Record<string, unknown>>(await db.database.prepare(`SELECT ${rowJson}
                        FROM inventory_snapshots snapshots
                        JOIN (
                          SELECT warehouse_id, MAX(cutoff_date) AS cutoff_date
                          FROM inventory_snapshots
                          GROUP BY warehouse_id
                        ) latest
                          ON latest.warehouse_id = snapshots.warehouse_id
                         AND latest.cutoff_date = snapshots.cutoff_date
                        ORDER BY snapshots.warehouse_id, snapshots.product_code`).all() as JsonRow[]);
        return enrichedInventorySnapshots(rows, 'warehouse');
    }
    async function normalizeFactoryInventoryInputRow(rawRow: unknown, fallbackCutoffDate: string, options: { requireProduct: boolean; requireExplicitProductId?: boolean }) {
        const record = plainRecord(rawRow);
        if (!record) throw new Error('INVALID_INVENTORY_QUANTITY');
        const cutoffDate = normalizeDateInput(record.cutoffDate ?? fallbackCutoffDate);
        const factory = await factoryByIdOrNameForImport(record);
        if (!factory) throw new Error('INVALID_INVENTORY_FACTORY');
        if (options.requireExplicitProductId && !text(record.productId)) throw new Error('INVENTORY_UNMATCHED_PRODUCT');
        const product = await productByIdOrExactName(record);
        if (!product && options.requireProduct) throw new Error(text(record.productId) ? 'INVALID_INVENTORY_PRODUCT' : 'INVENTORY_UNMATCHED_PRODUCT');
        const materialType = text(record.materialType ?? record.category, '其他');
        if (!['原料', '包材', '成品', '其他'].includes(materialType)) throw new Error('INVALID_FACTORY_MATERIAL_TYPE');
        const quantity = nonNegativeInventoryNumber(record.quantity ?? record.pieceQuantity, 0);
        return {
            cutoffDate,
            factoryId: text(factory.id),
            factoryName: text(factory.name),
            reportProductName: text(record.reportProductName ?? record.productName),
            productId: product?.productId ?? '',
            productCode: product?.productCode ?? '',
            productName: product?.productName ?? text(record.productName),
            matchStatus: product ? 'matched' : 'unmatched',
            materialType,
            quantity,
            pieceQuantity: quantity,
            unit: text(record.unit, product?.unit ? text(product.unit) : '件'),
            batchNo: text(record.batchNo),
            expiryDate: optionalDateInput(record.expiryDate ?? record.expirationDate),
            remark: text(record.remark ?? record.note),
            status: text(record.status, '启用')
        };
    }
    async function listFactoryInventorySnapshotRows(filters: { cutoffDate?: string; factoryId?: string } = {}) {
        const cutoffDate = filters.cutoffDate ? normalizeDateInput(filters.cutoffDate) : '';
        const factoryId = text(filters.factoryId);
        const rows = cutoffDate && factoryId
            ? listJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM factory_inventory_snapshots WHERE cutoff_date = ? AND factory_id = ? ORDER BY product_code').all(cutoffDate, factoryId) as JsonRow[])
            : cutoffDate
                ? listJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM factory_inventory_snapshots WHERE cutoff_date = ? ORDER BY factory_id, product_code').all(cutoffDate) as JsonRow[])
                : factoryId
                    ? listJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM factory_inventory_snapshots WHERE factory_id = ? ORDER BY cutoff_date DESC, product_code').all(factoryId) as JsonRow[])
                    : listJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM factory_inventory_snapshots ORDER BY cutoff_date DESC, factory_id, product_code').all() as JsonRow[]);
        return enrichedInventorySnapshots(rows, 'factory');
    }
    async function listProductRelations(productId: string) {
        const rows = await db.database
            .prepare(`SELECT id, product_id, related_product_id
         FROM product_relations
         WHERE product_id = ? OR related_product_id = ?
         ORDER BY created_at, id`)
            .all(productId, productId) as Array<{
            id: string;
            product_id: string;
            related_product_id: string;
        }>;
        return (await Promise.all(rows
            .map(async (row) => {
            const relatedProductId = row.product_id === productId ? row.related_product_id : row.product_id;
            const related = await productById(relatedProductId);
            if (!related) {
                return null;
            }
            return {
                relationId: row.id,
                productId,
                relatedProductId,
                relatedProductCode: related.productCode,
                relatedProductName: related.productName,
                relatedSpecification: related.specification
            };
        })))
            .filter((row): row is NonNullable<typeof row> => Boolean(row));
    }
    function profitNumber(value: unknown): number {
        const num = typeof value === 'number' ? value : Number(value);
        return Number.isFinite(num) ? num : 0;
    }
    function round2(value: number): number {
        return Math.round((value + Number.EPSILON) * 100) / 100;
    }
    function profitRatio(numerator: number, denominator: number): number {
        return denominator > 0 ? round2(numerator / denominator) : 0;
    }
    function profitRatio4(numerator: number, denominator: number): number {
        return denominator > 0 ? Math.round(((numerator / denominator) + Number.EPSILON) * 10000) / 10000 : 0;
    }
    type ExpenseBucketKey = 'platformCommission' | 'influencerCommission' | 'adSpend' | 'salesCommission' | 'otherChannelExpenses';
    // 费用台账分类 -> 渠道贡献费用桶（与 addExpenseLedger 的归一化分类保持一致）
    const expenseBucketByCategory: Record<string, ExpenseBucketKey> = {
        平台服务费: 'platformCommission',
        达人合作费用: 'influencerCommission',
        投放费用: 'adSpend',
        销售提成: 'salesCommission',
        其他费用: 'otherChannelExpenses'
    };
    // Keep the existing latest-version trial calculation; effective-date policy is a separate business decision.
    async function unitCostForSalesUnit(salesUnitCode: string): Promise<{
        productCost: number;
        expressCost: number;
        costMissing: boolean;
        expressMissing: boolean;
    }> {
        if (!salesUnitCode) {
            return { productCost: 0, expressCost: 0, costMissing: true, expressMissing: true };
        }
        const unitRow = parseJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM sales_units WHERE sales_unit_code = ? ORDER BY id LIMIT 1').get(salesUnitCode) as JsonRow | undefined) ??
            parseJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM sales_units_optional WHERE sales_unit_code = ? ORDER BY id LIMIT 1').get(salesUnitCode) as JsonRow | undefined);
        if (!unitRow) {
            return { productCost: 0, expressCost: 0, costMissing: true, expressMissing: true };
        }
        const components = await salesUnitComponentsForRecord(unitRow);
        let totals = { productCost: 0, expressCost: 0, costMissing: components.length === 0, expressMissing: components.length === 0 };
        for (const component of components) {
            const costVersion = await latestVersionRow(db, 'product_cost_versions', component.productId);
            const snapshot = (costVersion?.snapshot ?? {}) as Record<string, unknown>;
            const quantity = component.quantity > 0 ? component.quantity : 1;
            totals = {
                productCost: totals.productCost + profitNumber(snapshot.onlineCost ?? snapshot.offlineCost ?? snapshot.factoryCost) * quantity,
                expressCost: totals.expressCost + profitNumber(snapshot.expressCost) * quantity,
                costMissing: totals.costMissing || optionalNumberValue(snapshot.onlineCost ?? snapshot.offlineCost ?? snapshot.factoryCost) === undefined,
                expressMissing: totals.expressMissing || optionalNumberValue(snapshot.expressCost) === undefined
            };
        }
        return totals;
    }
    // 利润看板聚合：从真实写入（店铺报价 + 费用台账 + 成本版本）按需在读取时派生，
    // 不依赖任何 profit_dashboard 快照。脱敏由 app.ts 的 sanitizeProfitRecord 负责。
    async function buildProfitDashboard(settlementMonth?: string) {
        const monthWhere = settlementMonth ? " WHERE data_json->>'settlementMonth' = ?" : '';
        const parameters = settlementMonth ? [settlementMonth] : [];
        const quotes = listJson<Record<string, unknown>>(await db.database.prepare(`SELECT data_json FROM channel_quotes${monthWhere}`).all(...parameters) as JsonRow[]);
        const activeQuotes = quotes.filter((quote) => text(quote.quoteStatus, 'active') === 'active');
        const expenses = listJson<Record<string, unknown>>(await db.database.prepare(`SELECT data_json FROM profit_expense_ledger${monthWhere} ORDER BY expense_date, id`).all(...parameters) as JsonRow[]);
        const attributions = listJson<Record<string, unknown>>(await db.database.prepare(`SELECT data_json FROM performance_attributions${monthWhere} ORDER BY created_at, id`).all(...parameters) as JsonRow[]);
        const costByUnit = new Map<string, Awaited<ReturnType<typeof unitCostForSalesUnit>>>();
        const sourceRows = [...activeQuotes, ...expenses, ...attributions];
        const months = [...new Set(sourceRows.map((row) => text(row.settlementMonth)).filter((month) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month)))].sort();
        const coverage = {
            quoteCount: activeQuotes.length,
            expenseCount: expenses.length,
            attributionCount: attributions.length,
            unscopedCount: sourceRows.filter((row) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(text(row.settlementMonth))).length,
            missingQuoteAmounts: activeQuotes.filter((row) => optionalNumberValue(row.quotePrice) === undefined).length,
            missingExpenseAmounts: expenses.filter((row) => optionalNumberValue(row.amount) === undefined).length,
            missingAttributionAmounts: attributions.filter((row) => optionalNumberValue(row.salesAmount) === undefined || optionalNumberValue(row.attributionAmount) === undefined).length,
            missingCostQuotes: 0,
            missingExpressQuotes: 0,
            refundCoverage: 'not_integrated' as const,
            feeCoverage: 'recorded_only' as const
        };
        if (activeQuotes.length === 0 && expenses.length === 0 && attributions.length === 0) {
            return {
                months,
                coverage,
                expenseLedger: expenses,
                summary: {} as Record<string, unknown>,
                channelContribution: [] as Array<Record<string, unknown>>,
                influencers: [] as Array<Record<string, unknown>>,
                salesUnits: [] as Array<Record<string, unknown>>
            };
        }
        type ChannelAgg = {
            channel: string;
            channelLabel: string;
            shop: string;
            settlementMonth: string;
            owner: string;
            netSales: number;
            productCost: number;
            expressCost: number;
            platformCommission: number;
            influencerCommission: number;
            adSpend: number;
            salesCommission: number;
            otherChannelExpenses: number;
        };
        const channelAggs = new Map<string, ChannelAgg>();
        const ensureChannel = (channel: string, label?: string): ChannelAgg => {
            let agg = channelAggs.get(channel);
            if (!agg) {
                agg = {
                    channel,
                    channelLabel: label ?? channel,
                    shop: '',
                    settlementMonth: '',
                    owner: '',
                    netSales: 0,
                    productCost: 0,
                    expressCost: 0,
                    platformCommission: 0,
                    influencerCommission: 0,
                    adSpend: 0,
                    salesCommission: 0,
                    otherChannelExpenses: 0
                };
                channelAggs.set(channel, agg);
            }
            if (label && (!agg.channelLabel || agg.channelLabel === channel)) {
                agg.channelLabel = label;
            }
            return agg;
        };
        type SalesUnitAgg = {
            salesUnitCode: string;
            salesUnitName: string;
            owner: string;
            status: string;
            quantity: number;
            netSales: number;
            productCost: number;
            expressCost: number;
        };
        const salesUnitAggs = new Map<string, SalesUnitAgg>();
        for (const quote of activeQuotes) {
            const channel = text(quote.channel, 'manual');
            const channelLabel = text(quote.channelLabel, channel);
            const agg = ensureChannel(channel, channelLabel);
            const netSales = profitNumber(quote.quotePrice);
            const salesUnitCode = text(quote.salesUnitCode);
            if (!costByUnit.has(salesUnitCode)) costByUnit.set(salesUnitCode, await unitCostForSalesUnit(salesUnitCode));
            const { productCost, expressCost, costMissing, expressMissing } = costByUnit.get(salesUnitCode)!;
            if (costMissing) coverage.missingCostQuotes += 1;
            if (expressMissing) coverage.missingExpressQuotes += 1;
            agg.netSales += netSales;
            agg.productCost += productCost;
            agg.expressCost += expressCost;
            if (!agg.shop) {
                agg.shop = text(quote.shop);
            }
            if (!agg.settlementMonth) {
                agg.settlementMonth = text(quote.settlementMonth);
            }
            if (!agg.owner) {
                agg.owner = text(quote.ownerUser);
            }
            const unitKey = salesUnitCode || text(quote.salesUnitName, text(quote.id, 'UNKNOWN'));
            let unitAgg = salesUnitAggs.get(unitKey);
            if (!unitAgg) {
                unitAgg = {
                    salesUnitCode: salesUnitCode || unitKey,
                    salesUnitName: text(quote.salesUnitName, salesUnitCode || unitKey),
                    owner: text(quote.ownerUser),
                    status: '已核算',
                    quantity: 0,
                    netSales: 0,
                    productCost: 0,
                    expressCost: 0
                };
                salesUnitAggs.set(unitKey, unitAgg);
            }
            unitAgg.quantity += 1;
            unitAgg.netSales += netSales;
            unitAgg.productCost += productCost;
            unitAgg.expressCost += expressCost;
        }
        type InfluencerAgg = {
            influencer: string;
            channel: string;
            campaign: string;
            influencerCommission: number;
        };
        const influencerAggs = new Map<string, InfluencerAgg>();
        let totalExpense = 0;
        for (const expense of expenses) {
            const amount = profitNumber(expense.amount);
            totalExpense += amount;
            const channel = text(expense.channel, '未归属');
            const agg = ensureChannel(channel);
            const category = text(expense.category, '其他费用');
            const bucket = expenseBucketByCategory[category] ?? 'otherChannelExpenses';
            agg[bucket] += amount;
            if (!agg.settlementMonth) {
                agg.settlementMonth = text(expense.settlementMonth);
            }
            if (category === '达人合作费用') {
                const influencer = text(expense.source, '未命名达人');
                const key = `${channel}__${influencer}`;
                let inf = influencerAggs.get(key);
                if (!inf) {
                    inf = { influencer, channel, campaign: text(expense.source, influencer), influencerCommission: 0 };
                    influencerAggs.set(key, inf);
                }
                inf.influencerCommission += amount;
            }
        }
        const channelContribution = Array.from(channelAggs.values())
            .map((agg) => {
            const productGrossProfit = round2(agg.netSales - agg.productCost);
            const fulfillmentProfit = round2(productGrossProfit - agg.expressCost);
            const totalChannelExpense = agg.platformCommission + agg.influencerCommission + agg.adSpend + agg.salesCommission + agg.otherChannelExpenses;
            const channelContributionProfit = round2(fulfillmentProfit - totalChannelExpense);
            return {
                id: `CC-${agg.channel}`,
                channel: agg.channel,
                channelLabel: agg.channelLabel,
                shop: agg.shop || '多店铺',
                settlementMonth: agg.settlementMonth,
                netSales: round2(agg.netSales),
                productGrossProfit,
                expressCost: round2(agg.expressCost),
                fulfillmentProfit,
                platformCommission: round2(agg.platformCommission),
                influencerCommission: round2(agg.influencerCommission),
                adSpend: round2(agg.adSpend),
                salesCommission: round2(agg.salesCommission),
                otherChannelExpenses: round2(agg.otherChannelExpenses),
                channelContributionProfit,
                contributionMargin: profitRatio(channelContributionProfit, agg.netSales),
                status: '已核算',
                owner: agg.owner || '未指派'
            };
        })
            .sort((left, right) => left.channel.localeCompare(right.channel));
        const expenseInfluencers = Array.from(influencerAggs.values())
            .map((inf, index) => {
            const channelAgg = channelAggs.get(inf.channel);
            const channelInfluencerCommission = channelAgg?.influencerCommission ?? inf.influencerCommission;
            const share = channelInfluencerCommission > 0 ? inf.influencerCommission / channelInfluencerCommission : 0;
            const netSales = round2((channelAgg?.netSales ?? 0) * share);
            const adSpend = round2((channelAgg?.adSpend ?? 0) * share);
            const contributionProfit = round2(netSales - inf.influencerCommission - adSpend);
            return {
                id: `INF-${index + 1}`,
                influencer: inf.influencer,
                channel: inf.channel,
                campaign: inf.campaign,
                netSales,
                influencerCommission: round2(inf.influencerCommission),
                adSpend,
                contributionProfit,
                contributionMargin: profitRatio(contributionProfit, netSales),
                status: '已核算'
            };
        })
            .sort((left, right) => left.influencer.localeCompare(right.influencer));
        const attributionInfluencers = attributions
            .map((attribution, index) => {
            const salesAmount = profitNumber(attribution.salesAmount);
            const attributionAmount = profitNumber(attribution.attributionAmount);
            return {
                id: text(attribution.id, `ATTR-INF-${index + 1}`),
                influencer: text(attribution.owner, '未指派归因人'),
                channel: '业绩归因',
                campaign: text(attribution.role, '业绩归因'),
                salesAmount: round2(salesAmount),
                netSales: round2(salesAmount),
                attributionAmount: round2(attributionAmount),
                influencerCommission: 0,
                adSpend: 0,
                contributionProfit: round2(attributionAmount),
                contributionMargin: profitRatio(attributionAmount, salesAmount),
                status: text(attribution.status, '待确认')
            };
        })
            .sort((left, right) => left.influencer.localeCompare(right.influencer));
        const influencers = [...expenseInfluencers, ...attributionInfluencers];
        const salesUnits = Array.from(salesUnitAggs.values())
            .map((unit) => {
            const productGrossProfit = round2(unit.netSales - unit.productCost);
            const fulfillmentProfit = round2(productGrossProfit - unit.expressCost);
            const contributionProfit = fulfillmentProfit;
            return {
                id: `SUP-${unit.salesUnitCode}`,
                salesUnitCode: unit.salesUnitCode,
                salesUnitName: unit.salesUnitName,
                quantity: unit.quantity,
                netSales: round2(unit.netSales),
                productGrossProfit,
                fulfillmentProfit,
                contributionProfit,
                contributionMargin: profitRatio(contributionProfit, unit.netSales),
                status: unit.status,
                owner: unit.owner
            };
        })
            .sort((left, right) => left.salesUnitCode.localeCompare(right.salesUnitCode));
        const totalNetSales = round2(Array.from(channelAggs.values()).reduce((sum, agg) => sum + agg.netSales, 0));
        const totalProductCost = Array.from(channelAggs.values()).reduce((sum, agg) => sum + agg.productCost, 0);
        const totalExpressCost = Array.from(channelAggs.values()).reduce((sum, agg) => sum + agg.expressCost, 0);
        const productGrossProfit = round2(totalNetSales - totalProductCost);
        const fulfillmentProfit = round2(productGrossProfit - totalExpressCost);
        const channelContributionProfit = round2(fulfillmentProfit - totalExpense);
        const refunds = 0;
        const salesAmount = round2(totalNetSales + refunds);
        const summaryMonth = settlementMonth ?? (months.length === 1 ? months[0] : '');
        const summary = {
            settlementMonth: summaryMonth,
            salesAmount,
            refunds,
            netSales: totalNetSales,
            productGrossProfit,
            fulfillmentProfit,
            channelContributionProfit,
            contributionMargin: profitRatio(channelContributionProfit, totalNetSales),
            totalExpense: round2(totalExpense),
            expenseRatio: profitRatio(totalExpense, totalNetSales),
            refundRatio: profitRatio(refunds, salesAmount)
        } as Record<string, unknown>;
        return { summary, channelContribution, influencers, salesUnits, expenseLedger: expenses, months, coverage };
    }
    return {
        tablePreferences: {
            async resolve(userId: string, tableKey: string) {
                const resolvedTableKey = validatedTableKey(tableKey);
                if (!text(userId)) {
                    throw new Error('INVALID_USER_ID');
                }
                const rows = await db.database
                    .prepare(`SELECT scope, value_json
             FROM table_preferences
             WHERE table_key = ?
               AND ((scope = 'personal' AND user_id = ?) OR (scope = 'system' AND user_id = ''))
             ORDER BY CASE scope WHEN 'personal' THEN 0 ELSE 1 END`)
                    .all(resolvedTableKey, userId) as TablePreferenceRow[];
                for (const row of rows) {
                    const value = parseStoredTablePreference(row.value_json);
                    if (value) {
                        return { tableKey: resolvedTableKey, source: row.scope, value };
                    }
                }
                return { tableKey: resolvedTableKey, source: 'code', value: null };
            },
            async savePersonal(userId: string, tableKey: string, value: unknown) {
                const resolvedUserId = text(userId);
                if (!resolvedUserId) {
                    throw new Error('INVALID_USER_ID');
                }
                const resolvedTableKey = validatedTableKey(tableKey);
                const resolvedValue = validatedTablePreferenceValue(value);
                await db.database
                    .prepare(`INSERT INTO table_preferences (scope, user_id, table_key, value_json)
             VALUES ('personal', ?, ?, ?)
             ON CONFLICT(scope, user_id, table_key) DO UPDATE SET
               value_json = excluded.value_json,
               updated_at = CURRENT_TIMESTAMP`)
                    .run(resolvedUserId, resolvedTableKey, json(resolvedValue));
                return resolvedValue;
            },
            async saveSystem(tableKey: string, value: unknown, userIdToReset?: string) {
                const resolvedTableKey = validatedTableKey(tableKey);
                const resolvedValue = validatedTablePreferenceValue(value);
                const resolvedUserId = userIdToReset === undefined ? undefined : text(userIdToReset);
                if (userIdToReset !== undefined && !resolvedUserId) {
                    throw new Error('INVALID_USER_ID');
                }
                await withTransaction(async () => {
                    // Table-key advisory lock serializes system preference upsert and optional personal reset.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`table-preference:${resolvedTableKey}`]);
                    await db.database
                        .prepare(`INSERT INTO table_preferences (scope, user_id, table_key, value_json)
               VALUES ('system', '', ?, ?)
               ON CONFLICT(scope, user_id, table_key) DO UPDATE SET
                 value_json = excluded.value_json,
                 updated_at = CURRENT_TIMESTAMP`)
                        .run(resolvedTableKey, json(resolvedValue));
                    if (resolvedUserId) {
                        await db.database
                            .prepare("DELETE FROM table_preferences WHERE scope = 'personal' AND user_id = ? AND table_key = ?")
                            .run(resolvedUserId, resolvedTableKey);
                    }
                });
                return resolvedValue;
            },
            async deletePersonal(userId: string, tableKey: string) {
                const resolvedUserId = text(userId);
                if (!resolvedUserId) {
                    throw new Error('INVALID_USER_ID');
                }
                const result = await db.database
                    .prepare("DELETE FROM table_preferences WHERE scope = 'personal' AND user_id = ? AND table_key = ?")
                    .run(resolvedUserId, validatedTableKey(tableKey));
                return Number(result.changes) > 0;
            }
        },
        products: {
            async listProducts() {
                const [rows, owners] = await Promise.all([
                    db.database.prepare(`WITH referenced_products AS (
                      SELECT product_id FROM product_cost_versions
                      UNION SELECT product_id FROM product_price_versions
                      UNION SELECT product_id FROM price_calendar_product_links
                      UNION SELECT product_id FROM sales_units
                      UNION SELECT product_id FROM sales_units_optional WHERE product_id IS NOT NULL
                      UNION SELECT product_id FROM sales_unit_components
                      UNION SELECT product_id FROM inventory_snapshots
                      UNION SELECT product_id FROM product_relations
                      UNION SELECT related_product_id AS product_id FROM product_relations
                    )
                    SELECT products.data_json::jsonb || jsonb_build_object(
                             'createdAt', to_char(products.created_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                             'updatedAt', products.updated_at
                           ) AS data_json,
                           (referenced_products.product_id IS NOT NULL) AS has_references
                    FROM products
                    LEFT JOIN referenced_products ON referenced_products.product_id = products.product_id
                    ORDER BY products.product_code`).all() as Promise<Array<JsonRow & { has_references: boolean }>>,
                    ownerOptionsByRole('产品经理')
                ]);
                return rows.map((row) => productListRecordFromRow(row, owners));
            },
            async listProductListProjections() {
                const [rows, owners] = await Promise.all([
                    db.database.prepare(`WITH referenced_products AS (
                      SELECT product_id FROM product_cost_versions
                      UNION SELECT product_id FROM product_price_versions
                      UNION SELECT product_id FROM price_calendar_product_links
                      UNION SELECT product_id FROM sales_units
                      UNION SELECT product_id FROM sales_units_optional WHERE product_id IS NOT NULL
                      UNION SELECT product_id FROM sales_unit_components
                      UNION SELECT product_id FROM inventory_snapshots
                      UNION SELECT product_id FROM product_relations
                      UNION SELECT related_product_id AS product_id FROM product_relations
                    ), latest_cost_versions AS (
                      SELECT DISTINCT ON (product_id) product_id, data_json
                      FROM product_cost_versions
                      ORDER BY product_id, effective_from DESC, ${productVersionNumericOrderSql} DESC, version_no DESC
                    ), latest_price_versions AS (
                      SELECT DISTINCT ON (product_id) product_id, data_json
                      FROM product_price_versions
                      ORDER BY product_id, effective_from DESC, ${productVersionNumericOrderSql} DESC, version_no DESC
                    )
                    SELECT products.data_json::jsonb || jsonb_build_object(
                             'createdAt', to_char(products.created_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                             'updatedAt', products.updated_at
                           ) AS data_json,
                           (referenced_products.product_id IS NOT NULL) AS has_references,
                           latest_cost_versions.data_json AS latest_cost_json,
                           latest_price_versions.data_json AS latest_price_json
                    FROM products
                    LEFT JOIN referenced_products ON referenced_products.product_id = products.product_id
                    LEFT JOIN latest_cost_versions ON latest_cost_versions.product_id = products.product_id
                    LEFT JOIN latest_price_versions ON latest_price_versions.product_id = products.product_id
                    ORDER BY products.product_code`).all() as Promise<Array<JsonRow & {
                        has_references: boolean;
                        latest_cost_json: unknown | null;
                        latest_price_json: unknown | null;
                    }>>,
                    ownerOptionsByRole('产品经理')
                ]);
                return rows.map((row): ProductListProjection => ({
                    product: productListRecordFromRow(row, owners),
                    ...(row.latest_cost_json ? { latestCostVersion: jsonValue<VersionRecord>(row.latest_cost_json) } : {}),
                    ...(row.latest_price_json ? { latestPriceVersion: jsonValue<VersionRecord>(row.latest_price_json) } : {})
                }));
            },
            async listProductReadiness() {
                return (await db.database
                    .prepare(`SELECT
                 products.product_id AS "productId",
                 (SELECT COUNT(*) FROM product_cost_versions WHERE product_id = products.product_id) AS "costVersionCount",
                 (SELECT COUNT(*) FROM product_price_versions WHERE product_id = products.product_id) AS "priceVersionCount",
                 GREATEST(
                   products.updated_at,
                   COALESCE((SELECT MAX(created_at) FROM product_cost_versions WHERE product_id = products.product_id), products.updated_at),
                   COALESCE((SELECT MAX(created_at) FROM product_price_versions WHERE product_id = products.product_id), products.updated_at)
                 ) AS "updatedAt"
               FROM products
               ORDER BY products.product_code`)
                    .all() as Array<{
                    productId: string;
                    costVersionCount: number;
                    priceVersionCount: number;
                    updatedAt: string;
                }>).map((row) => ({
                    productId: row.productId,
                    costVersionCount: Number(row.costVersionCount),
                    priceVersionCount: Number(row.priceVersionCount),
                    updatedAt: row.updatedAt
                }));
            },
            async findProduct(productId: string) {
                const product = parseJson<ProductRecord>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ?').get(productId) as JsonRow | undefined);
                if (!product) {
                    return undefined;
                }
                const hasReferences = await productHasReferences(productId);
                return {
                    product: {
                        ...await normalizeProductRecord(product),
                        hasReferences,
                        canHardDelete: product.status === archivedStatus && !hasReferences
                    },
                    costVersions: await this.listCostVersions(productId),
                    priceVersions: await this.listPriceVersions(productId),
                    relatedSalesUnits: await this.listSalesUnits(productId),
                    productRelations: await this.listProductRelations(productId),
                    inventoryByWarehouse: await listProductInventoryByWarehouse(productId)
                };
            },
            async listSalesUnits(productId?: string): Promise<Array<Record<string, unknown>>> {
                return (await Promise.all([...await salesUnitRowsFromTable('sales_units', productId), ...await salesUnitRowsFromTable('sales_units_optional', productId)]
                    .map(normalizeSalesUnitRecord)))
                    .sort((left, right) => String(left.salesUnitCode ?? '').localeCompare(String(right.salesUnitCode ?? ''), 'zh-CN'));
            },
            async listProductRelations(productId: string) {
                return await listProductRelations(productId);
            },
            async replaceProductRelations(productId: string, relatedProductIds: string[], operator: string) {
                const dedupedRelatedIds = Array.from(new Set(relatedProductIds.map((id) => text(id)).filter(Boolean)));
                if (dedupedRelatedIds.includes(productId)) {
                    return { status: 'invalid_self_relation' as const };
                }
                try {
                    return await withTransaction(async () => {
                        // One relation-domain lock serializes every symmetric replace, including inverse A→B and B→A requests that touch the same canonical row.
                        await db.query("SELECT pg_advisory_xact_lock(hashtextextended('product-relations-domain', 0))");
                        if (!await db.database.prepare('SELECT product_id FROM products WHERE product_id = ? FOR SHARE').get(productId)) return { status: 'not_found' as const };
                        for (const relatedProductId of dedupedRelatedIds) {
                            if (!await db.database.prepare('SELECT product_id FROM products WHERE product_id = ? FOR SHARE').get(relatedProductId)) return { status: 'invalid_related_product' as const };
                        }
                        const previousRows = await db.database
                            .prepare('SELECT product_id, related_product_id FROM product_relations WHERE product_id = ? OR related_product_id = ? ORDER BY relation_key FOR UPDATE')
                            .all(productId, productId) as Array<{ product_id: string; related_product_id: string }>;
                        const previousRelatedProductIds = previousRows.map((row) => row.product_id === productId ? row.related_product_id : row.product_id);
                        const replacementPairs = dedupedRelatedIds.map((relatedProductId) => [productId, relatedProductId].sort() as [string, string]);
                        await db.database.prepare('DELETE FROM product_relations WHERE product_id = ? OR related_product_id = ?').run(productId, productId);
                        const insert = db.database.prepare(`INSERT INTO product_relations (id, relation_key, product_id, related_product_id, data_json)
             VALUES (?, ?, ?, ?, ?)`);
                        for (const [leftProductId, rightProductId] of replacementPairs) {
                            const id = `PR-${randomUUID().slice(0, 8).toUpperCase()}`;
                            await insert.run(id, relationKey(leftProductId, rightProductId), leftProductId, rightProductId, json({ relationId: id, productId: leftProductId, relatedProductId: rightProductId }));
                        }
                        await audit(db, operator, '维护产品关联', `产品 ${productId}`, { productId, previousRelatedProductIds, relatedProductIds: dedupedRelatedIds });
                        return { status: 'ok' as const, relations: await listProductRelations(productId) };
                    });
                }
                catch (error) {
                    if (isUniqueViolation(error, ['product_relations_relation_key_key', 'product_relations_pkey'])) {
                        throw new Error('PRODUCT_RELATION_CONFLICT');
                    }
                    throw error;
                }
            },
            async listCostVersions(productId: string) {
                return listJson<VersionRecord>(await db.database
                    .prepare(`SELECT data_json FROM product_cost_versions WHERE product_id = ? ORDER BY effective_from DESC, ${productVersionNumericOrderSql} DESC, version_no DESC`)
                    .all(productId) as JsonRow[]);
            },
            async listPriceVersions(productId: string) {
                return listJson<VersionRecord>(await db.database
                    .prepare(`SELECT data_json FROM product_price_versions WHERE product_id = ? ORDER BY effective_from DESC, ${productVersionNumericOrderSql} DESC, version_no DESC`)
                    .all(productId) as JsonRow[]);
            },
            async createProduct(input: Record<string, unknown>, operator: string) {
                const productId = text(input.productId, `P-${randomUUID().slice(0, 8).toUpperCase()}`);
                const productName = text(input.productName);
                if (!productName) {
                    throw new Error('PRODUCT_NAME_REQUIRED');
                }
                const brandName = text(input.brandName, '未填写品牌');
                const category = text(input.category, '未分类');
                const specification = text(input.specification, '未填写');
                const productCode = normalizeProductCodeInput(input.productCode);
                if (await productCodeExists(productCode)) {
                    throw new Error('DUPLICATE_PRODUCT_CODE');
                }
                const hasProductOwner = Object.prototype.hasOwnProperty.call(input, 'productOwner');
                const productOwner = hasProductOwner && text(input.productOwner) === '' ? '' : await ownerLabelByRole('产品经理', input.productOwner, operator);
                const product = await assignCatalogOptionIds({
                    productId,
                    productCode,
                    productName,
                    brandName,
                    specification,
                    category,
                    unit: text(input.unit, '箱'),
                    lifecycleStage: text(input.lifecycleStage, '准备上市'),
                    productOwner,
                    productNote: text(input.productNote),
                    status: text(input.status, '启用'),
                    isSellable: true,
                    isStockManaged: true,
                    isCostRequired: true
                } as ProductRecord, input);
                return withTransaction(async () => {
                    // Product-code advisory lock plus reread complements the duplicate-aware unique index.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`product-code:${productCode.toLocaleUpperCase()}`]);
                    if (await productCodeExists(productCode)) throw new Error('DUPLICATE_PRODUCT_CODE');
                    await db.database
                        .prepare(`INSERT INTO products (product_id, product_code, product_name, status, data_json, updated_at)
               VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
                        .run(product.productId, product.productCode, product.productName, product.status, json(product));
                    await audit(db, operator, '创建产品', `产品 ${product.productId}`, { productId: product.productId });
                    return product;
                });
            },
            async updateProduct(productId: string, input: Record<string, unknown>, operator: string) {
                const product = parseJson<ProductRecord>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ?').get(productId) as JsonRow | undefined);
                if (!product) {
                    return undefined;
                }
                return withTransaction(async () => {
                    // Product edits are whole-record merges; FOR UPDATE and locked reread prevent stale edits from reviving an archived product.
                    const lockedProduct = parseJson<ProductRecord>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ? FOR UPDATE').get(productId) as JsonRow | undefined);
                    if (!lockedProduct) return undefined;
                    if (Object.prototype.hasOwnProperty.call(input, 'productName') && !text(input.productName)) throw new Error('PRODUCT_NAME_REQUIRED');
                    const hasProductOwner = Object.prototype.hasOwnProperty.call(input, 'productOwner');
                    const productOwner = hasProductOwner && text(input.productOwner) === '' ? '' : await ownerLabelByRole('产品经理', input.productOwner, lockedProduct.productOwner);
                    const nextProduct = await assignCatalogOptionIds({
                        ...lockedProduct,
                        productCode: lockedProduct.productCode,
                        productName: text(input.productName, lockedProduct.productName),
                        brandName: text(input.brandName, lockedProduct.brandName),
                        specification: text(input.specification, lockedProduct.specification),
                        category: text(input.category, lockedProduct.category),
                        productOwner,
                        lifecycleStage: text(input.lifecycleStage, lockedProduct.lifecycleStage),
                        unit: text(input.unit, lockedProduct.unit),
                        productNote: text(input.productNote, lockedProduct.productNote ?? ''),
                        status: text(input.status, lockedProduct.status)
                    }, input, lockedProduct as ProductRecordWithCatalogOptionIds);
                    delete (nextProduct as unknown as Record<string, unknown>).productCodeSegment;
                    await writeProductData(nextProduct);
                    await audit(db, operator, '编辑产品', `产品 ${productId}`, { before: lockedProduct, after: nextProduct });
                    return nextProduct;
                });
            },
            async deleteProduct(productId: string, operator: string) {
                const product = parseJson<ProductRecord>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ?').get(productId) as JsonRow | undefined);
                if (!product) {
                    return undefined;
                }
                return withTransaction(async () => {
                    // Product row lock plus locked state/reference reread closes the preflight archive/delete race.
                    const lockedProduct = parseJson<ProductRecord>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ? FOR UPDATE').get(productId) as JsonRow | undefined);
                    if (!lockedProduct) return undefined;
                    const hasReferences = await productHasReferences(productId);
                    const referenceCounts = await productReferenceCounts(productId);
                    if (lockedProduct.status === archivedStatus && !hasReferences) {
                        await db.database.prepare('DELETE FROM products WHERE product_id = ?').run(productId);
                        await audit(db, operator, '彻底删除产品', `产品 ${productId}`, { productId, previousStatus: lockedProduct.status });
                        return {
                            ...await normalizeProductRecord(lockedProduct),
                            deleteMode: 'hard_deleted' as const,
                            canHardDelete: true,
                            hasReferences: false
                        };
                    }
                    const archivedAt = nowIso();
                    const archivedProduct = {
                        ...lockedProduct,
                        status: archivedStatus,
                        archivedAt,
                        archivedBy: operator,
                        archiveReason: hasReferences ? '存在业务引用，执行归档保护。' : '首次删除先归档，二次确认后才允许彻底删除。'
                    };
                    const salesUnits = [
                        ...(await salesUnitRowsFromTable('sales_units', productId)).map((row) => ({ table: 'sales_units' as const, row })),
                        ...(await salesUnitRowsFromTable('sales_units_optional', productId)).map((row) => ({ table: 'sales_units_optional' as const, row }))
                    ];
                    await db.database
                        .prepare('UPDATE products SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ?')
                        .run(archivedProduct.status, json(archivedProduct), productId);
                    for (const { row, table } of salesUnits) {
                        const salesUnitId = String(row.salesUnitId ?? '');
                        if (!salesUnitId) {
                            continue;
                        }
                        // Product archival cascades are whole-record writes; lock and reread each unit so a concurrent unit PATCH is never lost.
                        const lockedSalesUnit = parseJson<Record<string, unknown>>(await db.database.prepare(`SELECT data_json FROM ${table} WHERE id = ? FOR UPDATE`).get(salesUnitId) as JsonRow | undefined);
                        if (!lockedSalesUnit) continue;
                        const lockedComponents = await salesUnitComponentsForRecord(lockedSalesUnit);
                        if (!lockedComponents.some((component) => component.productId === productId) && text(lockedSalesUnit.productId) !== productId) continue;
                        const archivedSalesUnit = { ...lockedSalesUnit, listingStatus: '停用', status: archivedStatus, archivedAt, archivedBy: operator };
                        await db.database
                            .prepare(`UPDATE ${table} SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
                            .run(archivedStatus, json(archivedSalesUnit), salesUnitId);
                    }
                    await audit(db, operator, '归档产品', `产品 ${productId}`, { productId, referenceCounts, canHardDelete: !hasReferences });
                    return {
                        ...await normalizeProductRecord(archivedProduct),
                        deleteMode: 'archived' as const,
                        canHardDelete: !hasReferences,
                        hasReferences
                    };
                });
            },
            async addCostVersion(productId: string, input: Record<string, unknown>, operator: string) {
                const product = parseJson<ProductRecord>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ?').get(productId) as JsonRow | undefined);
                if (!product) {
                    return undefined;
                }
                return withTransaction(async () => {
                // Product/version-kind advisory lock keeps previous-snapshot reads, version allocation, insert, and audit in one transaction.
                await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`product-cost-version:${productId}`]);
                const count = Number((await db.database.prepare('SELECT COUNT(*) AS count FROM product_cost_versions WHERE product_id = ?').get(productId) as {
                    count: number;
                }).count);
                const previous = await latestVersionRow(db, 'product_cost_versions', productId);
                const snapshot: Record<string, unknown> = { ...(previous?.snapshot ?? {}) };
                const inputNumber = (key: string) => optionalNonNegativeNumberValue(input[key], { rejectMalformed: true });
                const inputHasNumber = (key: string) => inputNumber(key) !== undefined;
                const minimumDetailKeys = ['innerMaterialCost', 'processingCost', 'innerPackagingCost', 'otherCost'] as const;
                const packagingDetailKeys = ['innerBoxCost', 'shippingBoxCost', 'otherPackagingCost'] as const;
                const costSheetCellKeys = [
                    'innerMaterialCost',
                    'processingCost',
                    'innerPackagingCost',
                    'otherCost',
                    'minimumUnitCost',
                    'quantitySpec',
                    'innerBoxCost',
                    'shippingBoxCost',
                    'otherPackagingCost',
                    'packagingCost',
                    'expressCost',
                    'factoryCost',
                    'onlineCost'
                ] as const;
                const costColumnFormulaKeys = ['minimumUnitCost', 'packagingCost', 'factoryCost', 'onlineCost'] as const;
                const otherMaterialCostInput = inputNumber('otherMaterialCost');
                const otherCostInput = firstNumberValue(inputNumber('otherCost'), otherMaterialCostInput);
                assignSnapshotNumber(snapshot, 'innerMaterialCost', inputNumber('innerMaterialCost'));
                assignSnapshotNumber(snapshot, 'processingCost', inputNumber('processingCost'));
                assignSnapshotNumber(snapshot, 'innerPackagingCost', inputNumber('innerPackagingCost'));
                assignSnapshotNumber(snapshot, 'otherCost', otherCostInput);
                assignSnapshotNumber(snapshot, 'otherMaterialCost', otherMaterialCostInput);
                assignSnapshotNumber(snapshot, 'lossCost', inputNumber('lossCost'));
                const minimumUnitCostInput = firstNumberValue(inputNumber('minimumUnitCost'), inputNumber('materialCost'));
                const hasMinimumUnitBasis = minimumUnitCostInput !== undefined ||
                    inputHasNumber('innerMaterialCost') ||
                    inputHasNumber('processingCost') ||
                    inputHasNumber('innerPackagingCost') ||
                    inputHasNumber('otherCost') ||
                    inputHasNumber('otherMaterialCost');
                if (minimumUnitCostInput !== undefined) {
                    snapshot.minimumUnitCost = minimumUnitCostInput;
                    snapshot.materialCost = minimumUnitCostInput;
                }
                else if (hasMinimumUnitBasis) {
                    const detailValues = minimumDetailKeys
                        .map((key) => snapshotNumberValue(snapshot, key))
                        .filter((value): value is number => value !== undefined);
                    if (detailValues.length > 0) {
                        const minimumUnitCost = detailValues.reduce((sum, value) => sum + value, 0);
                        snapshot.minimumUnitCost = minimumUnitCost;
                        snapshot.materialCost = minimumUnitCost;
                    }
                }
                assignSnapshotNumber(snapshot, 'quantitySpec', inputNumber('quantitySpec'));
                assignSnapshotNumber(snapshot, 'innerBoxCost', inputNumber('innerBoxCost'));
                assignSnapshotNumber(snapshot, 'shippingBoxCost', inputNumber('shippingBoxCost'));
                assignSnapshotNumber(snapshot, 'otherPackagingCost', inputNumber('otherPackagingCost'));
                const packagingCostInput = inputNumber('packagingCost');
                const hasPackagingBasis = packagingCostInput !== undefined ||
                    inputHasNumber('innerBoxCost') ||
                    inputHasNumber('shippingBoxCost') ||
                    inputHasNumber('otherPackagingCost');
                if (packagingCostInput !== undefined) {
                    snapshot.packagingCost = packagingCostInput;
                }
                else if (hasPackagingBasis) {
                    const detailValues = packagingDetailKeys
                        .map((key) => snapshotNumberValue(snapshot, key))
                        .filter((value): value is number => value !== undefined);
                    if (detailValues.length > 0) {
                        snapshot.packagingCost = detailValues.reduce((sum, value) => sum + value, 0);
                    }
                }
                const explicitFactoryCost = firstNumberValue(inputNumber('factoryCost'), inputNumber('estimatedBomCost'));
                const hasFactoryBasis = explicitFactoryCost !== undefined || hasMinimumUnitBasis || inputHasNumber('quantitySpec') || hasPackagingBasis;
                let factoryCost = firstNumberValue(snapshotNumberValue(snapshot, 'factoryCost'), snapshotNumberValue(snapshot, 'estimatedBomCost'));
                if (explicitFactoryCost !== undefined) {
                    factoryCost = explicitFactoryCost;
                }
                else if (hasFactoryBasis) {
                    const minimumUnitCost = firstNumberValue(snapshotNumberValue(snapshot, 'minimumUnitCost'), snapshotNumberValue(snapshot, 'materialCost'));
                    const quantitySpec = snapshotNumberValue(snapshot, 'quantitySpec');
                    const packagingCost = snapshotNumberValue(snapshot, 'packagingCost');
                    if (minimumUnitCost !== undefined && quantitySpec !== undefined && packagingCost !== undefined) {
                        factoryCost = minimumUnitCost * quantitySpec + packagingCost;
                    }
                }
                assignSnapshotNumber(snapshot, 'estimatedBomCost', roundFinalCost(factoryCost));
                assignSnapshotNumber(snapshot, 'factoryCost', roundFinalCost(factoryCost));
                assignSnapshotNumber(snapshot, 'offlineCost', roundFinalCost(factoryCost));
                const teamCost = inputNumber('teamCost');
                assignSnapshotNumber(snapshot, 'teamCost', teamCost);
                const expressCost = inputNumber('expressCost');
                assignSnapshotNumber(snapshot, 'expressCost', expressCost);
                const onlineCost = firstNumberValue(inputNumber('onlineCost'), expressCost !== undefined && factoryCost !== undefined ? factoryCost + expressCost : undefined);
                assignSnapshotNumber(snapshot, 'onlineCost', roundFinalCost(onlineCost));
                const costInputSources = stringRecord(input.costInputSources, costSheetCellKeys);
                if (costInputSources) {
                    snapshot.costInputSources = costInputSources;
                }
                else if ('costInputSources' in input) {
                    delete snapshot.costInputSources;
                }
                const costCellNotes = stringRecord(input.costCellNotes, costSheetCellKeys);
                if (costCellNotes) {
                    snapshot.costCellNotes = costCellNotes;
                }
                else if ('costCellNotes' in input) {
                    delete snapshot.costCellNotes;
                }
                const costColumnFormulas = stringRecord(input.costColumnFormulas, costColumnFormulaKeys);
                if (costColumnFormulas) {
                    snapshot.costColumnFormulas = costColumnFormulas;
                }
                else if ('costColumnFormulas' in input) {
                    delete snapshot.costColumnFormulas;
                }
                const costFormulaOverrides = stringRecord(input.costFormulaOverrides, costColumnFormulaKeys);
                if (costFormulaOverrides) {
                    snapshot.costFormulaOverrides = costFormulaOverrides;
                }
                else if ('costFormulaOverrides' in input) {
                    delete snapshot.costFormulaOverrides;
                }
                const version = {
                    id: `CV-${randomUUID().slice(0, 8).toUpperCase()}`,
                    versionNo: `v${count + 1}`,
                    status: '已生效',
                    effectiveFrom: text(input.effectiveFrom, new Date().toISOString().slice(0, 10)),
                    effectiveTo: text(input.effectiveTo, '') || null,
                    changeReason: text(input.changeReason, '新增成本版本'),
                    createdBy: operator,
                    createdAt: nowIso(),
                    snapshot
                } as VersionRecord;
                await db.database
                    .prepare(`INSERT INTO product_cost_versions (id, product_id, version_no, status, effective_from, effective_to, data_json)
               VALUES (?, ?, ?, ?, ?, ?, ?)`)
                    .run(version.id, product.productId, version.versionNo, version.status, version.effectiveFrom, version.effectiveTo, json(version));
                await audit(db, operator, '新增成本版本', `产品 ${productId}`, { versionId: version.id });
                return version;
                });
            },
            async addPriceVersion(productId: string, input: Record<string, unknown>, operator: string) {
                const product = parseJson<ProductRecord>(await db.database.prepare('SELECT data_json FROM products WHERE product_id = ?').get(productId) as JsonRow | undefined);
                if (!product) {
                    return undefined;
                }
                return withTransaction(async () => {
                // Product/version-kind advisory lock keeps previous-snapshot reads, version allocation, insert, and audit in one transaction.
                await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`product-price-version:${productId}`]);
                const count = Number((await db.database.prepare('SELECT COUNT(*) AS count FROM product_price_versions WHERE product_id = ?').get(productId) as {
                    count: number;
                }).count);
                const previous = await latestVersionRow(db, 'product_price_versions', productId);
                const snapshot: Record<string, unknown> = { ...(previous?.snapshot ?? {}) };
                const inputNumber = (key: string) => optionalNonNegativeNumberValue(input[key], { rejectMalformed: true });
                const priceColumnFormulaKeys = ['expectedDealPrice', 'onlineMsrpProfitRate', 'onlineDealProfitRate', 'ownProfitRate', 'channelProfitRate'] as const;
                assignSnapshotNumber(snapshot, 'msrp', inputNumber('msrp'));
                assignSnapshotNumber(snapshot, 'expectedDealRate', inputNumber('expectedDealRate'));
                const expectedDealPrice = firstNumberValue(inputNumber('expectedDealPrice'), inputNumber('standardPrice'));
                if (expectedDealPrice !== undefined) {
                    snapshot.expectedDealPrice = expectedDealPrice;
                    snapshot.standardPrice = expectedDealPrice;
                }
                const supplyPrice = firstNumberValue(inputNumber('supplyPrice'), inputNumber('channelGuidancePrice'));
                if (supplyPrice !== undefined) {
                    snapshot.supplyPrice = supplyPrice;
                    snapshot.channelGuidancePrice = supplyPrice;
                }
                assignSnapshotNumber(snapshot, 'floorPrice', inputNumber('floorPrice'));
                assignSnapshotNumber(snapshot, 'internalReferencePrice', inputNumber('internalReferencePrice'));
                const priceColumnFormulas = stringRecord(input.priceColumnFormulas, priceColumnFormulaKeys);
                if (priceColumnFormulas) {
                    snapshot.priceColumnFormulas = priceColumnFormulas;
                }
                else if ('priceColumnFormulas' in input) {
                    delete snapshot.priceColumnFormulas;
                }
                const priceFormulaOverrides = stringRecord(input.priceFormulaOverrides, priceColumnFormulaKeys);
                if (priceFormulaOverrides) {
                    snapshot.priceFormulaOverrides = priceFormulaOverrides;
                }
                else if ('priceFormulaOverrides' in input) {
                    delete snapshot.priceFormulaOverrides;
                }
                const priceInputSources = stringRecord(input.priceInputSources, priceColumnFormulaKeys);
                if (priceInputSources) {
                    snapshot.priceInputSources = priceInputSources;
                }
                else if ('priceInputSources' in input) {
                    delete snapshot.priceInputSources;
                }
                assignSnapshotNumber(snapshot, 'onlineMsrpProfitRate', inputNumber('onlineMsrpProfitRate'));
                assignSnapshotNumber(snapshot, 'onlineDealProfitRate', inputNumber('onlineDealProfitRate'));
                assignSnapshotNumber(snapshot, 'ownProfitRate', inputNumber('ownProfitRate'));
                assignSnapshotNumber(snapshot, 'channelProfitRate', inputNumber('channelProfitRate'));
                const version = {
                    id: `PV-${randomUUID().slice(0, 8).toUpperCase()}`,
                    versionNo: `v${count + 1}`,
                    status: '已生效',
                    effectiveFrom: text(input.effectiveFrom, new Date().toISOString().slice(0, 10)),
                    effectiveTo: text(input.effectiveTo, '') || null,
                    changeReason: text(input.changeReason, '新增价格版本'),
                    createdBy: operator,
                    createdAt: nowIso(),
                    snapshot
                } as VersionRecord;
                await db.database
                    .prepare(`INSERT INTO product_price_versions (id, product_id, version_no, status, effective_from, effective_to, data_json)
               VALUES (?, ?, ?, ?, ?, ?, ?)`)
                    .run(version.id, product.productId, version.versionNo, version.status, version.effectiveFrom, version.effectiveTo, json(version));
                await audit(db, operator, '新增价格版本', `产品 ${productId}`, { versionId: version.id });
                return version;
                });
            },
            async createSalesUnit(input: Record<string, unknown>, operator: string) {
                const salesUnitId = text(input.salesUnitId, `SU-${randomUUID().slice(0, 8).toUpperCase()}`);
                const salesUnitCode = text(input.salesUnitCode, salesUnitId);
                if (await salesUnitCodeExists(salesUnitCode)) {
                    throw new Error('DUPLICATE_SALES_UNIT_CODE');
                }
                const name = text(input.name);
                if (!name) {
                    throw new Error('SALES_UNIT_NAME_REQUIRED');
                }
                const components = await normalizeSalesUnitComponents(input);
                const primaryProduct = components[0];
                const salesUnitState = normalizedSalesUnitState(input, '启用', '启用');
                const listingStatus = text(salesUnitState.listingStatus, '启用');
                const status = text(salesUnitState.status, '启用');
                const row = {
                    salesUnitId,
                    salesUnitCode,
                    name,
                    productId: primaryProduct?.productId ?? '',
                    productCode: primaryProduct?.productCode ?? '',
                    productName: primaryProduct?.productName ?? '',
                    components,
                    componentsSummary: salesUnitComponentsSummary(input, components),
                    owner: await ownerLabelByRoles(['电商经理', '供应链经理'], input.owner, operator),
                    listingStatus,
                    status,
                    qty30d: 0,
                    netSales30d: 0,
                    grossProfit30d: 0
                } as Record<string, unknown>;
                const table: SalesUnitTable = components.length > 0 ? 'sales_units' : 'sales_units_optional';
                await withTransaction(async () => {
                    // Sales-unit-code advisory lock plus locked recheck serializes cross-table uniqueness and component creation.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [salesUnitCodeLockKey(salesUnitCode)]);
                    if (await salesUnitCodeExists(salesUnitCode)) {
                        throw new Error('DUPLICATE_SALES_UNIT_CODE');
                    }
                    await db.database
                        .prepare(`INSERT INTO ${table} (id, product_id, sales_unit_code, status, data_json, updated_at)
               VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
                        .run(salesUnitId, String(row.productId ?? ''), String(row.salesUnitCode ?? ''), String(row.status ?? '启用'), json(row));
                    if (table === 'sales_units') {
                        await writeSalesUnitComponents(salesUnitId, components);
                    }
                    await audit(db, operator, '创建销售单元', `销售单元 ${salesUnitId}`, { salesUnitId, components });
                });
                return await normalizeSalesUnitRecord((await findSalesUnitStorage(salesUnitId))?.row ?? row);
            },
            async updateSalesUnit(salesUnitId: string, input: Record<string, unknown>, operator: string, allowCodeMatch = true) {
                const stored = await findSalesUnitStorage(salesUnitId, false, allowCodeMatch);
                if (!stored) {
                    return undefined;
                }
                const storedId = String(stored.row.salesUnitId ?? salesUnitId);
                if (Object.prototype.hasOwnProperty.call(input, 'name') && !text(input.name)) {
                    throw new Error('SALES_UNIT_NAME_REQUIRED');
                }
                const nextRow = await withTransaction(async () => {
                    // Unit lock comes first; every merged field, storage-table choice, and code check is derived from the locked current record.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit:${storedId}`]);
                    const lockedStored = await findSalesUnitStorage(storedId, true, false);
                    if (!lockedStored) return undefined;
                    const { row, table } = lockedStored;
                    const salesUnitCode = text(input.salesUnitCode, String(row.salesUnitCode ?? salesUnitId));
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [salesUnitCodeLockKey(salesUnitCode)]);
                    if (await salesUnitCodeExists(salesUnitCode, storedId)) throw new Error('DUPLICATE_SALES_UNIT_CODE');
                    const components = await normalizeSalesUnitComponents(input, row);
                    const primaryProduct = components[0];
                    const nextTable: SalesUnitTable = components.length > 0 ? 'sales_units' : 'sales_units_optional';
                    const previousComponents = await salesUnitComponentsForRecord(row);
                    const associationChanged = nextTable !== table ||
                        JSON.stringify(previousComponents.map((component) => [component.productId, component.quantity])) !==
                            JSON.stringify(components.map((component) => [component.productId, component.quantity]));
                    const salesUnitState = normalizedSalesUnitState(input, row.listingStatus, row.status);
                    const mergedRow = {
                        ...row,
                        salesUnitCode,
                        name: text(input.name, String(row.name ?? '')),
                        productId: primaryProduct?.productId ?? '',
                        productCode: primaryProduct?.productCode ?? '',
                        productName: primaryProduct?.productName ?? '',
                        components,
                        componentsSummary: salesUnitComponentsSummary(input, components, row),
                        owner: await ownerLabelByRoles(['电商经理', '供应链经理'], input.owner, String(row.owner ?? operator)),
                        listingStatus: salesUnitState.listingStatus,
                        status: salesUnitState.status
                    } as Record<string, unknown>;
                    if (input.codeReviewStatus === 'pending') {
                        mergedRow.codeReviewStatus = 'pending';
                        mergedRow.codeReviewLabel = '待校正货品编号与组成产品';
                        delete mergedRow.codeReviewedAt;
                        delete mergedRow.codeReviewedBy;
                    }
                    else if (input.codeReviewStatus === 'confirmed') {
                        if (components.length === 0) {
                            throw new Error('SALES_UNIT_COMPONENTS_REQUIRED_FOR_CONFIRMATION');
                        }
                        mergedRow.codeReviewStatus = 'confirmed';
                        mergedRow.codeReviewLabel = '已人工校正';
                        mergedRow.codeReviewedAt = nowIso();
                        mergedRow.codeReviewedBy = operator;
                    }
                    if (nextTable === table) {
                        await db.database
                            .prepare(`UPDATE ${table}
                 SET product_id = ?, sales_unit_code = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`)
                            .run(String(mergedRow.productId ?? ''), String(mergedRow.salesUnitCode ?? ''), String(mergedRow.status ?? '启用'), json(mergedRow), storedId);
                    }
                    else {
                        await db.database.prepare('DELETE FROM sales_unit_components WHERE sales_unit_id = ?').run(storedId);
                        await db.database.prepare(`DELETE FROM ${table} WHERE id = ?`).run(storedId);
                        await db.database
                            .prepare(`INSERT INTO ${nextTable} (id, product_id, sales_unit_code, status, data_json, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
                            .run(storedId, String(mergedRow.productId ?? ''), String(mergedRow.salesUnitCode ?? ''), String(mergedRow.status ?? '启用'), json(mergedRow), lockedStored.createdAt);
                    }
                    if (associationChanged || nextTable === 'sales_units') {
                        await writeSalesUnitComponents(storedId, nextTable === 'sales_units' ? components : []);
                    }
                    await audit(db, operator, '编辑销售单元', `销售单元 ${salesUnitId}`, { before: row, after: mergedRow });
                    return mergedRow;
                });
                if (!nextRow) return undefined;
                return await normalizeSalesUnitRecord((await findSalesUnitStorage(storedId, false, false))?.row ?? nextRow);
            },
            async deleteSalesUnit(salesUnitId: string, operator: string, allowCodeMatch = true) {
                const stored = await findSalesUnitStorage(salesUnitId, false, allowCodeMatch);
                if (!stored) {
                    return undefined;
                }
                const storedId = text(stored.row.salesUnitId ?? stored.row.id, salesUnitId);
                return withTransaction(async () => {
                    // Sales-unit advisory lock plus locked reread keeps archive/delete eligibility current.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit:${storedId}`]);
                    const lockedStored = await findSalesUnitStorage(storedId, true, false);
                    if (!lockedStored) return undefined;
                    const { row, table } = lockedStored;
                    const referenceCounts = await salesUnitReferenceCounts(row);
                    const hasReferences = Object.values(referenceCounts).some((count) => count > 0);
                    if (row.status === archivedStatus && !hasReferences) {
                        await db.database.prepare('DELETE FROM sales_unit_components WHERE sales_unit_id = ?').run(storedId);
                        await db.database.prepare(`DELETE FROM ${table} WHERE id = ?`).run(storedId);
                        await audit(db, operator, '彻底删除销售单元', `销售单元 ${salesUnitId}`, { salesUnitId, previousStatus: row.status });
                        return { ...row, deleteMode: 'hard_deleted', canHardDelete: true };
                    }
                    const archivedRow = { ...row, listingStatus: '停用', status: archivedStatus, archivedAt: nowIso(), archivedBy: operator };
                    await db.database
                        .prepare(`UPDATE ${table} SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
                        .run(archivedStatus, json(archivedRow), storedId);
                    await audit(db, operator, '归档销售单元', `销售单元 ${salesUnitId}`, { salesUnitId, referenceCounts, canHardDelete: !hasReferences });
                    return { ...archivedRow, deleteMode: 'archived', canHardDelete: !hasReferences, hasReferences };
                });
            },
            async updateSalesUnitStatus(salesUnitId: string, status: string, operator: string) {
                const stored = await findSalesUnitStorage(salesUnitId);
                if (!stored) {
                    return undefined;
                }
                const storedId = text(stored.row.salesUnitId ?? stored.row.id, salesUnitId);
                return withTransaction(async () => {
                    // The shared sales-unit lock and reread prevent status changes from overwriting a concurrent edit/delete.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`sales-unit:${storedId}`]);
                    const lockedStored = await findSalesUnitStorage(storedId, true);
                    if (!lockedStored) return undefined;
                    const { row, table } = lockedStored;
                    const requestedStatus = text(status, text(row.status, '启用'));
                    const listingStatus = row.status === archivedStatus
                        ? canonicalSalesUnitListingStatus(row.listingStatus, listingStatusForSalesUnitStatus(row.status, '启用'))
                        : listingStatusForSalesUnitStatus(requestedStatus, canonicalSalesUnitListingStatus(row.listingStatus, '启用'));
                    const nextStatus = normalizedSalesUnitStatus(requestedStatus, listingStatus, text(row.status, '启用'));
                    const nextRow = { ...row, listingStatus, status: nextStatus };
                    await db.database
                        .prepare(`UPDATE ${table} SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
                        .run(nextRow.status, json(nextRow), storedId);
                    await audit(db, operator, '停用或恢复销售单元', `销售单元 ${salesUnitId}`, { before: row.status, after: nextRow.status });
                    return nextRow;
                });
            }
        },
        productCatalog: {
            async listOptions() {
                // listOptions is also used inside workbook transactions; keep constant batch queries sequential on the bound client.
                const storedRows = await db.database.prepare('SELECT data_json FROM product_catalog_options ORDER BY kind, name').all();
                const allOwnerRows = await ownerOptionsByRoles(['产品经理', '电商经理', '供应链经理']);
                const productOwnerRows = allOwnerRows.filter((owner) => owner.role === '产品经理');
                const salesUnitOwnerRows = allOwnerRows.filter((owner) => owner.role === '电商经理' || owner.role === '供应链经理');
                const rows = listJson<ProductCatalogOption>(storedRows as JsonRow[]).map((row) => {
                    const requested = text(row.owner);
                    const matched = productOwnerRows.find((owner) => owner.label === requested || owner.id === requested || owner.loginAccount === requested);
                    return { ...row, owner: matched?.label ?? (requested || productOwnerRows[0]?.label || row.owner) };
                });
                const owners = publicOwnerOptions(productOwnerRows);
                const salesUnitOwners = publicOwnerOptions(salesUnitOwnerRows);
                return {
                    brands: rows.filter((row) => row.kind === 'brands'),
                    categories: rows.filter((row) => row.kind === 'categories'),
                    specifications: rows.filter((row) => row.kind === 'specifications'),
                    lifecycleStages: rows.filter((row) => row.kind === 'lifecycleStages'),
                    owners,
                    salesUnitOwners
                };
            },
            async createOption(kind: ProductCatalogKind, input: Record<string, unknown>, operator: string) {
                const code = text(input.code, 'NEW').toUpperCase();
                try {
                    return await withTransaction(async () => {
                        // The shared catalog/code locks make the locked reread decide atomically between first insert and existing-by-code update.
                        await lockProductCatalogWrite(kind, [code]);
                        const lockedOption = parseJson<ProductCatalogOption>(await db.database.prepare('SELECT data_json FROM product_catalog_options WHERE kind = ? AND upper(code) = ? ORDER BY updated_at DESC LIMIT 1 FOR UPDATE').get(kind, code) as JsonRow | undefined);
                        if (lockedOption) {
                            const nextOption: ProductCatalogOption = {
                                ...lockedOption,
                                name: text(input.name, lockedOption.name),
                                code,
                                owner: await ownerLabelByRole('产品经理', input.owner, lockedOption.owner ?? operator),
                                status: text(input.status, lockedOption.status)
                            };
                            await db.database
                                .prepare(`UPDATE product_catalog_options
                 SET name = ?, code = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND kind = ?`)
                                .run(nextOption.name, nextOption.code, nextOption.status, json(nextOption), lockedOption.id, kind);
                            const syncedProducts = await syncProductsForCatalogOptionUpdate(kind, lockedOption, nextOption);
                            await audit(db, operator, '更新产品目录项', `${kind} ${lockedOption.id}`, { before: lockedOption, after: nextOption, syncedProducts });
                            return nextOption;
                        }
                        const option: ProductCatalogOption = {
                            id: text(input.id, `${kind.toUpperCase()}-${randomUUID().slice(0, 8).toUpperCase()}`),
                            kind,
                            name: text(input.name, '未命名字典项'),
                            code,
                            owner: await ownerLabelByRole('产品经理', input.owner, operator),
                            status: text(input.status, '启用')
                        };
                        await db.database
                            .prepare(`INSERT INTO product_catalog_options (id, kind, name, code, status, data_json, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
                            .run(option.id, option.kind, option.name, option.code, option.status, json(option));
                        await audit(db, operator, '创建产品目录项', `${kind} ${option.name}`, { option });
                        return option;
                    });
                }
                catch (error) {
                    if (isUniqueViolation(error, ['idx_product_catalog_options_code_unique', 'product_catalog_options_pkey'])) {
                        throw new Error('DUPLICATE_PRODUCT_CATALOG_OPTION');
                    }
                    throw error;
                }
            },
            async updateOption(kind: ProductCatalogKind, optionId: string, input: Record<string, unknown>, operator: string) {
                try {
                    return await withTransaction(async () => {
                        // Catalog PATCH is read-merge-write; construct both option and product cascades from the locked row.
                        await lockProductCatalogWrite(kind, []);
                        const currentOption = parseJson<ProductCatalogOption>(await db.database.prepare('SELECT data_json FROM product_catalog_options WHERE id = ? AND kind = ?').get(optionId, kind) as JsonRow | undefined);
                        if (!currentOption) return undefined;
                        const requestedCode = text(input.code, currentOption.code).toUpperCase();
                        await lockProductCatalogWrite(kind, [currentOption.code, requestedCode]);
                        const lockedOption = parseJson<ProductCatalogOption>(await db.database.prepare('SELECT data_json FROM product_catalog_options WHERE id = ? AND kind = ? FOR UPDATE').get(optionId, kind) as JsonRow | undefined);
                        if (!lockedOption) return undefined;
                        const nextOption: ProductCatalogOption = {
                            ...lockedOption,
                            name: text(input.name, lockedOption.name),
                            code: text(input.code, lockedOption.code).toUpperCase(),
                            owner: await ownerLabelByRole('产品经理', input.owner, lockedOption.owner ?? operator),
                            status: text(input.status, lockedOption.status)
                        };
                        await db.database
                            .prepare(`UPDATE product_catalog_options
               SET name = ?, code = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND kind = ?`)
                            .run(nextOption.name, nextOption.code, nextOption.status, json(nextOption), optionId, kind);
                        const syncedProducts = await syncProductsForCatalogOptionUpdate(kind, lockedOption, nextOption);
                        await audit(db, operator, '编辑产品目录项', `${kind} ${optionId}`, { before: lockedOption, after: nextOption, syncedProducts });
                        return nextOption;
                    });
                }
                catch (error) {
                    if (isUniqueViolation(error, ['idx_product_catalog_options_code_unique', 'product_catalog_options_pkey'])) {
                        throw new Error('DUPLICATE_PRODUCT_CATALOG_OPTION');
                    }
                    throw error;
                }
            },
            async deleteOption(kind: ProductCatalogKind, optionId: string, operator: string) {
                return withTransaction(async () => {
                    await lockProductCatalogWrite(kind, []);
                    const currentOption = parseJson<ProductCatalogOption>(await db.database.prepare('SELECT data_json FROM product_catalog_options WHERE id = ? AND kind = ?').get(optionId, kind) as JsonRow | undefined);
                    if (!currentOption) return undefined;
                    await lockProductCatalogWrite(kind, [currentOption.code]);
                    const lockedOption = parseJson<ProductCatalogOption>(await db.database.prepare('SELECT data_json FROM product_catalog_options WHERE id = ? AND kind = ? FOR UPDATE').get(optionId, kind) as JsonRow | undefined);
                    if (!lockedOption) return undefined;
                    await db.database.prepare('DELETE FROM product_catalog_options WHERE id = ? AND kind = ?').run(optionId, kind);
                    await audit(db, operator, '删除产品目录项', `${kind} ${lockedOption.name}`, { option: lockedOption });
                    return lockedOption;
                });
            },
            async backfillProductCatalogOptionIds(operator: string) {
                return await backfillProductCatalogOptionIds(operator);
            }
        },
        salesUnitWarehouseCodes: {
            async listMappings() {
                const rows = await db.database
                    .prepare(`WITH unit_candidates AS (
               SELECT id, sales_unit_code AS unit_code, data_json ->> 'name' AS unit_name,
                      data_json ->> 'codeReviewStatus' AS code_review_status,
                      status, 'formal' AS unit_type, 0 AS unit_priority
               FROM sales_units
               UNION ALL
               SELECT id, sales_unit_code AS unit_code, data_json ->> 'name' AS unit_name,
                      data_json ->> 'codeReviewStatus' AS code_review_status,
                      status, 'optional' AS unit_type, 1 AS unit_priority
               FROM sales_units_optional
             ), all_units AS (
               SELECT DISTINCT ON (id) id, unit_code, unit_name, code_review_status, status, unit_type
               FROM unit_candidates
               ORDER BY id, unit_priority
             )
             SELECT codes.shipping_code AS "shippingCode",
                    codes.warehouse_id AS "warehouseId",
                    warehouses.name AS "warehouseName",
                    COALESCE(codes.sales_unit_id, '') AS "salesUnitId",
                    COALESCE(unit.unit_code, '') AS "goodsCode",
                    COALESCE(unit.unit_name, codes.product_name, '') AS "salesUnitName",
                    CASE
                      WHEN unit.id IS NULL THEN ''
                      WHEN unit.code_review_status = 'pending' THEN 'pending'
                      ELSE 'confirmed'
                    END AS "codeReviewStatus",
                    CASE
                      WHEN unit.id IS NULL THEN 'unmatched'
                      WHEN unit.status = 'archived' OR unit.status = '已归档' THEN 'archived'
                      ELSE unit.unit_type
                    END AS "salesUnitKind",
                    CASE
                      WHEN unit.id IS NULL THEN '未关联货品'
                      WHEN unit.status = 'archived' OR unit.status = '已归档' THEN '货品已归档'
                      WHEN unit.code_review_status = 'pending' THEN '待校正货品'
                      ELSE '已匹配'
                    END AS "mappingStatus",
                    COUNT(line.id) FILTER (WHERE line.status = 'active') AS "activeRecordCount",
                    COUNT(line.id) AS "historicalRecordCount",
                    COUNT(line.id) FILTER (
                      WHERE line.status = 'active'
                        AND line.sales_unit_id IS DISTINCT FROM codes.sales_unit_id
                    ) AS "historicalDifferentCount",
                    COALESCE(MAX(line.created_at), '') AS "latestImportedAt",
                    COALESCE((ARRAY_AGG(line.batch_id ORDER BY line.created_at DESC, line.id DESC)
                      FILTER (WHERE line.id IS NOT NULL))[1], '') AS "latestBatchId"
             FROM sales_unit_warehouse_codes codes
             LEFT JOIN warehouses ON warehouses.id = codes.warehouse_id
             LEFT JOIN all_units unit ON unit.id = codes.sales_unit_id
             LEFT JOIN warehouse_outbound_lines line
               ON line.warehouse_id = codes.warehouse_id
              AND upper(line.source_sku_code) = upper(codes.shipping_code)
             WHERE codes.status <> 'archived'
               AND codes.status <> '已归档'
             GROUP BY codes.shipping_code, codes.warehouse_id, warehouses.name, codes.sales_unit_id,
                      codes.product_name, unit.id, unit.unit_code, unit.unit_name, unit.code_review_status, unit.status, unit.unit_type
             ORDER BY codes.shipping_code`)
                    .all() as Array<{
                    shippingCode: string;
                    warehouseId: string;
                    warehouseName: string | null;
                    salesUnitId: string;
                    goodsCode: string | null;
                    salesUnitName: string | null;
                    salesUnitKind: 'formal' | 'optional' | 'unmatched' | 'archived';
                    codeReviewStatus: 'pending' | 'confirmed' | '';
                    mappingStatus: string;
                    activeRecordCount: number;
                    historicalRecordCount: number;
                    historicalDifferentCount: number;
                    latestImportedAt: string | null;
                    latestBatchId: string | null;
                }>;
                return rows.map((row) => ({
                    shippingCode: row.shippingCode,
                    warehouseId: row.warehouseId,
                    warehouseName: text(row.warehouseName),
                    salesUnitId: row.salesUnitId,
                    goodsCode: text(row.goodsCode),
                    salesUnitName: text(row.salesUnitName),
                    salesUnitKind: row.salesUnitKind,
                    codeReviewStatus: row.codeReviewStatus,
                    mappingStatus: row.mappingStatus,
                    activeRecordCount: Number(row.activeRecordCount),
                    historicalRecordCount: Number(row.historicalRecordCount),
                    historicalDifferentCount: Number(row.historicalDifferentCount),
                    latestImportedAt: text(row.latestImportedAt),
                    latestBatchId: text(row.latestBatchId)
                }));
            },
            async previewImport(input: Record<string, unknown>) {
                return await previewSalesUnitWarehouseCodeImport(input);
            },
            async confirmImport(input: Record<string, unknown>, operator: string) {
                const selectedRecords = (Array.isArray(input.rows) ? input.rows : [])
                    .map((row) => plainRecord(row))
                    .filter((record) => selectedImportRow(record));
                const hasInvalidSignedPreview = selectedRecords.some((record) => record &&
                    (hasOwnField(record, 'existing') || hasOwnField(record, 'next') || hasOwnField(record, 'previewSignature')) &&
                    !verifyWarehouseCodePreviewSignature(record));
                if (hasInvalidSignedPreview) {
                    throw new Error('SALES_UNIT_WAREHOUSE_CODE_IMPORT_STALE');
                }
                const preview = await previewSalesUnitWarehouseCodeImport(input, { selectedOnly: true, preferWarehouseId: true });
                if (preview.counts.error > 0) {
                    throw new Error('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
                }
                const previewStateDrifted = preview.rows.some((row, index) => {
                    const requestedAction = text(selectedRecords[index]?.action);
                    if (requestedAction && requestedAction !== row.action) {
                        return true;
                    }
                    const requestedExisting = plainRecord(selectedRecords[index]?.existing);
                    if ((requestedAction === 'update' || requestedAction === 'unchanged') && requestedExisting) {
                        return !warehouseCodePreviewMappingMatches(requestedExisting, row.existing);
                    }
                    const requestedNext = plainRecord(selectedRecords[index]?.next);
                    if ((requestedAction === 'create' || requestedAction === 'update' || requestedAction === 'unchanged') && requestedNext) {
                        return !warehouseCodePreviewMappingMatches(requestedNext, row.next);
                    }
                    return false;
                });
                if (previewStateDrifted) {
                    throw new Error('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
                }
                let created = 0;
                let updated = 0;
                let skipped = 0;
                await withTransaction(async () => {
                    // Import-wide advisory lock serializes shipping-code revalidation and upserts.
                    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('sales-unit-warehouse-code-import', 0))");
                    const lockedPreview = await previewSalesUnitWarehouseCodeImport(input, { selectedOnly: true, preferWarehouseId: true });
                    const lockedPreviewDrifted = lockedPreview.counts.error > 0 || lockedPreview.rows.some((row, index) => {
                        const requestedAction = text(selectedRecords[index]?.action);
                        if (requestedAction && requestedAction !== row.action) return true;
                        const requestedExisting = plainRecord(selectedRecords[index]?.existing);
                        if ((requestedAction === 'update' || requestedAction === 'unchanged') && requestedExisting && !warehouseCodePreviewMappingMatches(requestedExisting, row.existing)) return true;
                        const requestedNext = plainRecord(selectedRecords[index]?.next);
                        return Boolean((requestedAction === 'create' || requestedAction === 'update' || requestedAction === 'unchanged') && requestedNext && !warehouseCodePreviewMappingMatches(requestedNext, row.next));
                    });
                    if (lockedPreviewDrifted) {
                        throw new Error('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
                    }
                    const insert = db.database.prepare(`INSERT INTO sales_unit_warehouse_codes
               (id, shipping_code, product_name, warehouse_id, sales_unit_id, status, data_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`);
                    const update = db.database.prepare(`UPDATE sales_unit_warehouse_codes
             SET product_name = ?,
                 warehouse_id = ?,
                 sales_unit_id = ?,
                 status = ?,
                 data_json = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`);
                    for (const row of lockedPreview.rows) {
                        if (row.action === 'unchanged') {
                            skipped += 1;
                            continue;
                        }
                        if (!row.next) {
                            throw new Error('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
                        }
                        // Match outbound auto-provisioning's lock order so both warehouse-code
                        // write paths revalidate from one serialized identity.
                        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [salesUnitCodeLockKey(row.next.shippingCode)]);
                        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [salesUnitWarehouseCodeLockKey(row.next.shippingCode)]);
                        const existingRows = await salesUnitWarehouseCodeRowsByShippingCode(row.next.shippingCode);
                        if (existingRows.length > 1) {
                            throw new Error('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
                        }
                        const existingRow = existingRows[0];
                        const id = existingRow?.id ?? `SUWC-${randomUUID().slice(0, 8).toUpperCase()}`;
                        const status = '有效';
                        const salesUnitId = text(row.next.salesUnitId) || (row.next.createSalesUnit ? text(await createOptionalSalesUnitForWarehouseCode(row.next, operator)) : '');
                        if (row.next.createSalesUnit && !salesUnitId) {
                            throw new Error('SALES_UNIT_WAREHOUSE_CODE_IMPORT_INVALID');
                        }
                        const persistedNext: SalesUnitWarehouseCodeMapping = {
                            productName: row.next.productName,
                            shippingCode: row.next.shippingCode,
                            warehouseName: row.next.warehouseName,
                            warehouseId: row.next.warehouseId,
                            ...(salesUnitId ? { salesUnitId } : {}),
                            ...(!salesUnitId && row.next.unmatchedSalesUnit ? { unmatchedSalesUnit: true } : {})
                        };
                        const dataJson = warehouseCodeDataJson({ ...persistedNext, id, status });
                        if (existingRow) {
                            await update.run(persistedNext.productName, persistedNext.warehouseId, persistedNext.salesUnitId ?? null, status, dataJson, id);
                            updated += 1;
                        }
                        else {
                            await insert.run(id, persistedNext.shippingCode, persistedNext.productName, persistedNext.warehouseId, persistedNext.salesUnitId ?? null, status, dataJson);
                            created += 1;
                        }
                    }
                    await audit(db, operator, '确认货品编号导入', '货品编号', { created, updated, skipped });
                });
                return { created, updated, skipped };
            }
        },
        inventory: {
            async listWarehouses(filters: {
                includeArchived?: boolean;
            } = {}) {
                const rows = await db.database
                    .prepare(filters.includeArchived
                    ? 'SELECT id, name, status, data_json FROM warehouses ORDER BY id'
                    : "SELECT id, name, status, data_json FROM warehouses WHERE status <> 'archived' ORDER BY id")
                    .all() as StoredWarehouseRow[];
                return Promise.all(rows.map(async (row) => ({
                    ...warehouseRecordFromStored(row),
                    productCount: await warehouseProductCount(row.id)
                })));
            },
            async createWarehouse(input: Record<string, unknown>, operator: string) {
                const name = normalizeWarehouseName(input.name);
                if (await warehouseNameExists(name)) {
                    throw new Error('WAREHOUSE_NAME_DUPLICATE');
                }
                const id = normalizeWarehouseCode(input.code ?? input.id);
                const status = normalizeWarehouseStatus(input.status);
                const warehouse = {
                    id,
                    code: id,
                    name,
                    status,
                    region: text(input.region),
                    type: text(input.type, '履约仓库')
                };
                try {
                    await withTransaction(async () => {
                    // Warehouse-name advisory lock plus locked reread serializes name uniqueness and creation.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [warehouseNameLockKey(name)]);
                    if (await warehouseNameExists(name)) {
                        throw new Error('WAREHOUSE_NAME_DUPLICATE');
                    }
                    await db.database
                        .prepare(`INSERT INTO warehouses (id, name, status, data_json, updated_at)
               VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`)
                        .run(id, name, status, json(warehouse));
                    await audit(db, operator, '创建仓库', `仓库 ${id}`, { warehouseId: id, name, status });
                    });
                }
                catch (error) {
                    if (isUniqueViolation(error, ['idx_warehouses_name_unique'])) {
                        throw new Error('WAREHOUSE_NAME_DUPLICATE');
                    }
                    if (isUniqueViolation(error, ['warehouses_pkey'])) {
                        throw new Error('WAREHOUSE_CODE_DUPLICATE');
                    }
                    throw error;
                }
                return warehouseRecordFromStored(await storedWarehouseById(id) as StoredWarehouseRow);
            },
            async updateWarehouse(warehouseId: string, input: Record<string, unknown>, operator: string) {
                const existing = await storedWarehouseById(warehouseId);
                if (!existing) {
                    return undefined;
                }
                if (existing.status === 'archived') {
                    throw new Error('WAREHOUSE_ARCHIVED');
                }
                const current = warehouseRecordFromStored(existing) as Record<string, unknown>;
                const hasName = Object.prototype.hasOwnProperty.call(input, 'name');
                const hasStatus = Object.prototype.hasOwnProperty.call(input, 'status');
                const hasRegion = Object.prototype.hasOwnProperty.call(input, 'region');
                const hasType = Object.prototype.hasOwnProperty.call(input, 'type');
                const hasOutboundImportSettings = Object.prototype.hasOwnProperty.call(input, 'outboundImportSettings');
                const hasInventoryImportSettings = Object.prototype.hasOwnProperty.call(input, 'inventoryImportSettings');
                const name = hasName ? normalizeWarehouseName(input.name) : existing.name;
                const status = hasStatus ? normalizeWarehouseStatus(input.status, existing.status) : existing.status;
                const region = hasRegion ? text(input.region) : current.region;
                const type = hasType ? text(input.type) : current.type;
                const outboundImportSettings = hasOutboundImportSettings ? normalizeWarehouseImportSettings(input.outboundImportSettings) : current.outboundImportSettings;
                const inventoryImportSettings = hasInventoryImportSettings ? normalizeWarehouseInventoryImportSettings(input.inventoryImportSettings) : current.inventoryImportSettings;
                if (name !== existing.name && await warehouseNameExists(name, warehouseId)) {
                    throw new Error('WAREHOUSE_NAME_DUPLICATE');
                }
                const nextWarehouse = {
                    ...current,
                    name,
                    status,
                    region,
                    type,
                    outboundImportSettings,
                    inventoryImportSettings
                };
                let persistedWarehouse = nextWarehouse;
                try {
                    await withTransaction(async () => {
                    // Target-name lock precedes the row lock on every rename path, matching create and preventing lock-order cycles.
                    if (hasName) {
                        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [warehouseNameLockKey(name)]);
                    }
                    await db.database.prepare('SELECT id FROM warehouses WHERE id = ? FOR UPDATE').get(warehouseId);
                    const lockedExisting = await storedWarehouseById(warehouseId);
                    if (!lockedExisting) return;
                    if (lockedExisting.status === 'archived') throw new Error('WAREHOUSE_ARCHIVED');
                    const lockedCurrent = warehouseRecordFromStored(lockedExisting) as Record<string, unknown>;
                    const lockedName = hasName ? normalizeWarehouseName(input.name) : lockedExisting.name;
                    if (lockedName !== lockedExisting.name && await warehouseNameExists(lockedName, warehouseId)) throw new Error('WAREHOUSE_NAME_DUPLICATE');
                    persistedWarehouse = {
                        ...lockedCurrent,
                        name: lockedName,
                        status: hasStatus ? normalizeWarehouseStatus(input.status, lockedExisting.status) : lockedExisting.status,
                        region: hasRegion ? text(input.region) : lockedCurrent.region,
                        type: hasType ? text(input.type) : lockedCurrent.type,
                        outboundImportSettings: hasOutboundImportSettings ? normalizeWarehouseImportSettings(input.outboundImportSettings) : lockedCurrent.outboundImportSettings,
                        inventoryImportSettings: hasInventoryImportSettings ? normalizeWarehouseInventoryImportSettings(input.inventoryImportSettings) : lockedCurrent.inventoryImportSettings
                    };
                    await db.database
                        .prepare(`UPDATE warehouses
               SET name = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`)
                        .run(persistedWarehouse.name, persistedWarehouse.status, json(persistedWarehouse), warehouseId);
                    await audit(db, operator, '更新仓库', `仓库 ${warehouseId}`, {
                        warehouseId,
                        name: persistedWarehouse.name,
                        status: persistedWarehouse.status,
                        region: persistedWarehouse.region,
                        type: persistedWarehouse.type,
                        importSettingsUpdated: hasOutboundImportSettings,
                        inventoryImportSettingsUpdated: hasInventoryImportSettings
                    });
                    });
                }
                catch (error) {
                    if (isUniqueViolation(error, ['idx_warehouses_name_unique'])) {
                        throw new Error('WAREHOUSE_NAME_DUPLICATE');
                    }
                    throw error;
                }
                return warehouseRecordFromStored(await storedWarehouseById(warehouseId) as StoredWarehouseRow);
            },
            async getWarehouseImportSettings(warehouseId: string) {
                const stored = await storedWarehouseById(warehouseId);
                if (!stored || stored.status === 'archived') {
                    return undefined;
                }
                const warehouse = warehouseRecordFromStored(stored) as Record<string, unknown>;
                return plainRecord(warehouse.outboundImportSettings);
            },
            async archiveWarehouse(warehouseId: string, operator: string) {
                const existing = await storedWarehouseById(warehouseId);
                if (!existing) {
                    return undefined;
                }
                let archived = { ...warehouseRecordFromStored(existing), status: 'archived', archivedAt: new Date().toISOString(), archivedBy: operator };
                await withTransaction(async () => {
                    // Warehouse row lock plus reread serializes archival with concurrent edits without overwriting a newer profile.
                    await db.database.prepare('SELECT id FROM warehouses WHERE id = ? FOR UPDATE').get(warehouseId);
                    const lockedExisting = await storedWarehouseById(warehouseId);
                    if (!lockedExisting) return;
                    archived = { ...warehouseRecordFromStored(lockedExisting), status: 'archived', archivedAt: new Date().toISOString(), archivedBy: operator };
                    await db.database
                        .prepare(`UPDATE warehouses
               SET status = 'archived', data_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`)
                        .run(json(archived), warehouseId);
                    await audit(db, operator, '归档仓库', `仓库 ${warehouseId}`, { warehouseId, status: 'archived' });
                });
                return warehouseRecordFromStored(await storedWarehouseById(warehouseId) as StoredWarehouseRow);
            },
            async listWarehouseProducts(warehouseId: string) {
                return await listLatestWarehouseProductRows(warehouseId);
            },
            async listSnapshots(filters: {
                cutoffDate?: string;
                warehouseId?: string;
            } = {}) {
                return await listInventorySnapshotRows(filters);
            },
            async listGoodsSnapshots(filters: { cutoffDate?: string; warehouseId?: string } = {}) {
                return await listGoodsInventorySnapshotRows(filters);
            },
            async previewGoodsSnapshots(input: Record<string, unknown>) {
                const cutoffDate = normalizeDateInput(input.cutoffDate);
                const warehouse = await warehouseByIdOrNameForImport(input);
                if (!warehouse) throw new Error('INVALID_INVENTORY_WAREHOUSE');
                const rows = Array.isArray(input.rows) ? input.rows : [];
                return {
                    cutoffDate,
                    warehouseId: text(warehouse.id),
                    warehouseName: text(warehouse.name),
                    rows: await Promise.all(rows.map(async (row) => await normalizeGoodsInventoryInputRow({
                        ...(plainRecord(row) ?? {}),
                        warehouseId: text(warehouse.id)
                    }, cutoffDate, { requireGoods: false })))
                };
            },
            async confirmGoodsSnapshots(input: Record<string, unknown>, operator: string) {
                const cutoffDate = normalizeDateInput(input.cutoffDate);
                const warehouse = await warehouseByIdOrNameForImport(input);
                if (!warehouse) throw new Error('INVALID_INVENTORY_WAREHOUSE');
                const warehouseId = text(warehouse.id);
                const rawRows = Array.isArray(input.rows) ? input.rows : [];
                if (rawRows.length === 0) throw new Error('EMPTY_INVENTORY_GOODS_ROWS');
                const previewEntries = await Promise.all(rawRows.map(async (row) => {
                    const record = plainRecord(row);
                    const skip = record?.skip === true || record?.skip === 'true';
                    if (skip) {
                        const rowCutoffDate = normalizeDateInput(record?.cutoffDate ?? cutoffDate);
                        if (rowCutoffDate !== cutoffDate) throw new Error('INVALID_INVENTORY_DATE');
                        const quantity = nonNegativeInventoryNumber(record?.quantity ?? record?.pieceQuantity, 0);
                        if (!Number.isInteger(quantity)) throw new Error('INVALID_INVENTORY_QUANTITY');
                        if (quantity !== 0) throw new Error('INVENTORY_SKIP_REQUIRES_ZERO_QUANTITY');
                        return { skip: true, row: undefined };
                    }
                    const normalized = await normalizeGoodsInventoryInputRow({ ...(record ?? {}), warehouseId }, cutoffDate, { requireGoods: true });
                    return {
                        skip: false,
                        row: normalized
                    };
                }));
                const previewRows = previewEntries.filter((entry): entry is { skip: false; row: Awaited<ReturnType<typeof normalizeGoodsInventoryInputRow>> } => !entry.skip).map((entry) => entry.row);
                if (previewRows.length === 0) throw new Error('EMPTY_INVENTORY_GOODS_ROWS');
                let confirmedRows: Record<string, unknown>[] = [];
                await withTransaction(async () => {
                    await lockOpenSettlementMonth(cutoffDate.slice(0, 7));
                    await acquireAdvisoryTransactionLocks(db, [
                        `goods-inventory-snapshot:${cutoffDate}:${warehouseId}`,
                        ...previewRows.map((row) => `sales-unit:${row.goodsId}`)
                    ]);
                    // Re-resolve goods while holding the same locks used by sales-unit deletion.
                    // This prevents an archived good from being hard-deleted between preview and write.
                    const normalizedRows: Awaited<ReturnType<typeof normalizeGoodsInventoryInputRow>>[] = [];
                    for (const row of rawRows.filter((candidate) => {
                        const record = plainRecord(candidate);
                        return record?.skip !== true && record?.skip !== 'true';
                    })) {
                        normalizedRows.push(await normalizeGoodsInventoryInputRow({
                            ...(plainRecord(row) ?? {}),
                            warehouseId
                        }, cutoffDate, { requireGoods: true }));
                    }
                    const lockedGoodsIds = new Set(previewRows.map((row) => row.goodsId));
                    if (normalizedRows.some((row) => !lockedGoodsIds.has(row.goodsId))) {
                        throw new Error('INVENTORY_GOODS_CHANGED_DURING_CONFIRM');
                    }
                    const aggregatedByGoods = new Map<string, Record<string, unknown>>();
                    for (const row of normalizedRows) {
                        const existing = aggregatedByGoods.get(row.goodsId);
                        const importedGoodsIdentities = [
                            ...(Array.isArray(existing?.importedGoodsIdentities)
                                ? existing.importedGoodsIdentities.map((identity) => {
                                    const record = plainRecord(identity);
                                    return { code: text(record?.code), name: text(record?.name) };
                                })
                                : []),
                            { code: row.importedGoodsCode, name: row.importedGoodsName }
                        ].filter((identity, index, identities) => identity.code && identities.findIndex((candidate) => candidate.code === identity.code && candidate.name === identity.name) === index);
                        // Keep the legacy scalar and array fields for older clients while the
                        // paired identities remain the source of truth for code/name alignment.
                        const importedGoodsCodes = importedGoodsIdentities.map((identity) => identity.code);
                        const importedGoodsNames = importedGoodsIdentities.map((identity) => identity.name);
                        aggregatedByGoods.set(row.goodsId, existing
                            ? {
                                ...existing,
                                quantity: Number(existing.quantity ?? 0) + row.quantity,
                                sourceRowCount: Number(existing.sourceRowCount ?? 1) + 1,
                                nameMismatch: Boolean(existing.nameMismatch || row.nameMismatch),
                                importedGoodsIdentities,
                                importedGoodsCodes,
                                importedGoodsNames
                            }
                            : { ...row, importedGoodsIdentities, importedGoodsCodes, importedGoodsNames, sourceRowCount: 1 });
                    }
                    confirmedRows = Array.from(aggregatedByGoods.values());
                    await db.database.prepare('DELETE FROM warehouse_goods_inventory_snapshots WHERE cutoff_date = ? AND warehouse_id = ?').run(cutoffDate, warehouseId);
                    const insert = db.database.prepare(`INSERT INTO warehouse_goods_inventory_snapshots
                      (id, cutoff_date, warehouse_id, goods_id, goods_code, goods_name, quantity, status, data_json, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`);
                    for (const row of confirmedRows) {
                        const id = `GINV-${randomUUID()}`;
                        const snapshot = { ...row, id, cutoffDate, warehouseId, warehouseName: text(warehouse.name), status: '有效' };
                        await insert.run(id, cutoffDate, warehouseId, row.goodsId, row.goodsCode, row.goodsName, row.quantity, '有效', json(snapshot));
                    }
                    await audit(db, operator, '确认货品库存快照', `货品库存 ${cutoffDate}`, {
                        cutoffDate,
                        warehouseId,
                        sourceRowCount: normalizedRows.length,
                        goodsCount: confirmedRows.length,
                        importTemplate: plainRecord(input.importTemplateSnapshot)
                    });
                });
                return await listGoodsInventorySnapshotRows({ cutoffDate, warehouseId });
            },
            async previewSnapshots(input: Record<string, unknown>) {
                const cutoffDate = normalizeDateInput(input.cutoffDate);
                const rows = Array.isArray(input.rows) ? input.rows : [];
                return {
                    cutoffDate,
                    rows: await Promise.all(rows.map(async (row) => await enrichedInventorySnapshot(await normalizeInventoryInputRow(row, cutoffDate, { requireProduct: false }))))
                };
            },
            async confirmSnapshots(input: Record<string, unknown>, operator: string) {
                const cutoffDate = normalizeDateInput(input.cutoffDate);
                const rawRows = Array.isArray(input.rows) ? input.rows : [];
                const normalizedRows = await Promise.all(rawRows.map(async (row) => {
                    const record = plainRecord(row);
                    return {
                        row: await normalizeInventoryInputRow(row, cutoffDate, {
                            requireProduct: !(record?.skip === true || record?.skip === 'true'),
                            requireExplicitProductId: !(record?.skip === true || record?.skip === 'true')
                        }),
                        skip: record?.skip === true || record?.skip === 'true'
                    };
                }));
                for (const normalized of normalizedRows) {
                    if (normalized.row.cutoffDate !== cutoffDate) {
                        throw new Error('INVALID_INVENTORY_DATE');
                    }
                }
                const rows = normalizedRows
                    .filter((row) => !row.skip)
                    .map((row) => row.row);
                const scopes = Array.from(new Set(normalizedRows.map((row) => row.row.warehouseId))).sort();
                const uniqueKeys = new Set<string>();
                for (const row of rows) {
                    const key = `${row.cutoffDate}::${row.warehouseId}::${row.productId}`;
                    if (uniqueKeys.has(key)) {
                        throw new Error('DUPLICATE_INVENTORY_SNAPSHOT');
                    }
                    uniqueKeys.add(key);
                }
                await withTransaction(async () => {
                    await lockOpenSettlementMonth(cutoffDate.slice(0, 7));
                    // Cutoff/warehouse advisory locks serialize replace-all inventory snapshot scopes.
                    await acquireAdvisoryTransactionLocks(db, scopes.map((warehouseId) => `inventory-snapshot:${cutoffDate}:${warehouseId}`));
                    for (const warehouseId of scopes) {
                        await db.database.prepare('DELETE FROM inventory_snapshots WHERE cutoff_date = ? AND warehouse_id = ?').run(cutoffDate, warehouseId);
                    }
                    const insert = db.database.prepare(`INSERT INTO inventory_snapshots
               (id, cutoff_date, warehouse_id, product_id, product_code, product_name, status, data_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`);
                    for (const row of rows) {
                        const id = `INV-${row.cutoffDate}-${row.warehouseId}-${row.productId}`;
                        const snapshot = {
                            id,
                            cutoffDate: row.cutoffDate,
                            warehouseId: row.warehouseId,
                            warehouseName: row.warehouseName,
                            productId: row.productId,
                            productCode: row.productCode,
                            productName: row.productName,
                            reportProductName: row.reportProductName,
                            unitsPerBox: row.unitsPerBox,
                            pieceQuantity: row.pieceQuantity,
                            boxQuantity: row.boxQuantity,
                            expiryDate: row.expiryDate,
                            productionDate: row.productionDate,
                            remark: row.remark,
                            status: row.status
                        };
                        await insert.run(id, row.cutoffDate, row.warehouseId, row.productId, row.productCode, row.productName, row.status, json(snapshot));
                    }
                    await audit(db, operator, '确认库存快照', `库存 ${cutoffDate}`, { cutoffDate, warehouseIds: scopes, rowCount: rows.length });
                });
                return await listInventorySnapshotRows({ cutoffDate });
            },
            async listFactories(filters: { includeArchived?: boolean } = {}) {
                const rows = await db.database.prepare(filters.includeArchived
                    ? 'SELECT id, name, status, data_json FROM factories ORDER BY id'
                    : "SELECT id, name, status, data_json FROM factories WHERE status <> 'archived' ORDER BY id").all() as StoredFactoryRow[];
                return Promise.all(rows.map(async (row) => {
                    const latest = await db.database.prepare('SELECT MAX(cutoff_date) AS cutoff_date FROM factory_inventory_snapshots WHERE factory_id = ?').get(row.id) as { cutoff_date: string | null } | undefined;
                    const count = latest?.cutoff_date
                        ? Number((await db.database.prepare('SELECT COUNT(DISTINCT product_id) AS count FROM factory_inventory_snapshots WHERE factory_id = ? AND cutoff_date = ?').get(row.id, latest.cutoff_date) as { count: number }).count)
                        : 0;
                    return { ...factoryRecordFromStored(row), productCount: count, latestInventoryDate: latest?.cutoff_date ?? null };
                }));
            },
            async createFactory(input: Record<string, unknown>, operator: string) {
                const name = normalizeFactoryName(input.name);
                if (await factoryNameExists(name)) throw new Error('FACTORY_NAME_DUPLICATE');
                const id = normalizeFactoryCode(input.code ?? input.id);
                const status = normalizeFactoryStatus(input.status);
                const factory = { id, code: id, name, status, region: text(input.region), materialScope: text(input.materialScope, '原料、包材、成品') };
                try {
                    await withTransaction(async () => {
                        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`factory-name:${name.toLocaleLowerCase()}`]);
                        if (await factoryNameExists(name)) throw new Error('FACTORY_NAME_DUPLICATE');
                        await db.database.prepare('INSERT INTO factories (id, name, status, data_json, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)').run(id, name, status, json(factory));
                        await audit(db, operator, '创建工厂', `工厂 ${id}`, { factoryId: id, name, status });
                    });
                } catch (error) {
                    if (isUniqueViolation(error, ['idx_factories_name_unique'])) throw new Error('FACTORY_NAME_DUPLICATE');
                    if (isUniqueViolation(error, ['factories_pkey'])) throw new Error('FACTORY_CODE_DUPLICATE');
                    throw error;
                }
                return factoryRecordFromStored(await storedFactoryById(id) as StoredFactoryRow);
            },
            async updateFactory(factoryId: string, input: Record<string, unknown>, operator: string) {
                const existing = await storedFactoryById(factoryId);
                if (!existing) return undefined;
                if (existing.status === 'archived') throw new Error('FACTORY_ARCHIVED');
                const current = factoryRecordFromStored(existing) as Record<string, unknown>;
                const name = Object.prototype.hasOwnProperty.call(input, 'name') ? normalizeFactoryName(input.name) : existing.name;
                if (name !== existing.name && await factoryNameExists(name, factoryId)) throw new Error('FACTORY_NAME_DUPLICATE');
                let persisted = current;
                try {
                    await withTransaction(async () => {
                        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`factory-name:${name.toLocaleLowerCase()}`]);
                        await db.database.prepare('SELECT id FROM factories WHERE id = ? FOR UPDATE').get(factoryId);
                        const locked = await storedFactoryById(factoryId);
                        if (!locked) return;
                        if (locked.status === 'archived') throw new Error('FACTORY_ARCHIVED');
                        const lockedCurrent = factoryRecordFromStored(locked) as Record<string, unknown>;
                        if (await factoryNameExists(name, factoryId)) throw new Error('FACTORY_NAME_DUPLICATE');
                        persisted = {
                            ...lockedCurrent,
                            name,
                            status: Object.prototype.hasOwnProperty.call(input, 'status') ? normalizeFactoryStatus(input.status, locked.status) : locked.status,
                            region: Object.prototype.hasOwnProperty.call(input, 'region') ? text(input.region) : lockedCurrent.region,
                            materialScope: Object.prototype.hasOwnProperty.call(input, 'materialScope') ? text(input.materialScope) : lockedCurrent.materialScope
                        };
                        await db.database.prepare('UPDATE factories SET name = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(persisted.name, persisted.status, json(persisted), factoryId);
                        await audit(db, operator, '更新工厂', `工厂 ${factoryId}`, { factoryId, name: persisted.name, status: persisted.status });
                    });
                } catch (error) {
                    if (isUniqueViolation(error, ['idx_factories_name_unique'])) throw new Error('FACTORY_NAME_DUPLICATE');
                    throw error;
                }
                return factoryRecordFromStored(await storedFactoryById(factoryId) as StoredFactoryRow);
            },
            async archiveFactory(factoryId: string, operator: string) {
                const existing = await storedFactoryById(factoryId);
                if (!existing) return undefined;
                const archived = { ...factoryRecordFromStored(existing), status: 'archived', archivedAt: nowIso(), archivedBy: operator };
                await withTransaction(async () => {
                    await db.database.prepare('SELECT id FROM factories WHERE id = ? FOR UPDATE').get(factoryId);
                    await db.database.prepare("UPDATE factories SET status = 'archived', data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(json(archived), factoryId);
                    await audit(db, operator, '归档工厂', `工厂 ${factoryId}`, { factoryId, status: 'archived' });
                });
                return factoryRecordFromStored(await storedFactoryById(factoryId) as StoredFactoryRow);
            },
            async listFactorySnapshots(filters: { cutoffDate?: string; factoryId?: string } = {}) {
                return await listFactoryInventorySnapshotRows(filters);
            },
            async previewFactorySnapshots(input: Record<string, unknown>) {
                const cutoffDate = normalizeDateInput(input.cutoffDate);
                const rows = Array.isArray(input.rows) ? input.rows : [];
                return { cutoffDate, rows: await Promise.all(rows.map(async (row) => await enrichedInventorySnapshot(await normalizeFactoryInventoryInputRow(row, cutoffDate, { requireProduct: false })))) };
            },
            async confirmFactorySnapshots(input: Record<string, unknown>, operator: string) {
                const cutoffDate = normalizeDateInput(input.cutoffDate);
                const rawRows = Array.isArray(input.rows) ? input.rows : [];
                const normalizedRows = await Promise.all(rawRows.map(async (row) => {
                    const record = plainRecord(row);
                    const skip = record?.skip === true || record?.skip === 'true';
                    const normalized = await normalizeFactoryInventoryInputRow(row, cutoffDate, { requireProduct: !skip, requireExplicitProductId: !skip });
                    // The month lock, replacement scope and inserted rows must refer to the same date.
                    if (normalized.cutoffDate !== cutoffDate) throw new Error('INVENTORY_SNAPSHOT_SCOPE_MISMATCH');
                    return { skip, row: normalized };
                }));
                const rows = normalizedRows.filter((entry) => !entry.skip).map((entry) => entry.row);
                const scopes = Array.from(new Set(rows.map((row) => row.factoryId))).sort();
                const uniqueKeys = new Set<string>();
                for (const row of rows) {
                    const key = `${row.cutoffDate}::${row.factoryId}::${row.productId}::${row.batchNo}`;
                    if (uniqueKeys.has(key)) throw new Error('DUPLICATE_FACTORY_INVENTORY_SNAPSHOT');
                    uniqueKeys.add(key);
                }
                await withTransaction(async () => {
                    await lockOpenSettlementMonth(cutoffDate.slice(0, 7));
                    await acquireAdvisoryTransactionLocks(db, scopes.map((factoryId) => `factory-inventory:${cutoffDate}:${factoryId}`));
                    for (const factoryId of scopes) await db.database.prepare('DELETE FROM factory_inventory_snapshots WHERE cutoff_date = ? AND factory_id = ?').run(cutoffDate, factoryId);
                    const insert = db.database.prepare(`INSERT INTO factory_inventory_snapshots
                        (id, cutoff_date, factory_id, product_id, product_code, product_name, material_type, batch_no, status, data_json, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`);
                    for (const row of rows) {
                        const id = `FINV-${randomUUID().slice(0, 12).toUpperCase()}`;
                        const snapshot = { id, ...row };
                        await insert.run(id, row.cutoffDate, row.factoryId, row.productId, row.productCode, row.productName, row.materialType, row.batchNo, row.status, json(snapshot));
                    }
                    await audit(db, operator, '确认工厂库存快照', `工厂库存 ${cutoffDate}`, { cutoffDate, factoryIds: scopes, rowCount: rows.length });
                });
                return await listFactoryInventorySnapshotRows({ cutoffDate });
            }
        },
        platformShops: {
            async listShops() {
                return listPlatformShopRows();
            },
            async getShopDeletionCheck(shopId: string) {
                const row = parseJson<PlatformShopRecord>(await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ?').get(shopId) as JsonRow | undefined);
                return row ? platformShopWithDeletionMetadata(normalizePlatformShopRecord(row)) : undefined;
            },
            async listShopAliases() {
                return await listPlatformShopAliasRows();
            },
            async listWarehouseShopMappings(warehouseId?: string) {
                return await listWarehouseShopMappingRows(text(warehouseId) || undefined);
            },
            async listWarehouseShopFieldValues(warehouseId: string) {
                return await listWarehouseShopFieldValueRows(text(warehouseId));
            },
            async createShop(input: Record<string, unknown>, operator: string) {
                const inputWithShopCode = { ...input };
                const owner = await resolvePlatformShopOwner(inputWithShopCode);
                const requestedShop = text(inputWithShopCode.shop);
                const existingShops = await activePlatformShopsByExactName(requestedShop);
                if (existingShops.length === 1) {
                    return { status: 'existing', shop: existingShops[0] };
                }
                if (existingShops.length > 1) {
                    return { status: 'duplicate', conflicts: existingShops };
                }
                if (!text(inputWithShopCode.shopCode) && !text(inputWithShopCode.id)) {
                    inputWithShopCode.shopCode = await generatedPlatformShopCode();
                }
                const nextShop = platformShopPayload(inputWithShopCode, owner, operator);
                return withTransaction(async () => {
                    // Normalized shop-name advisory lock plus locked reread closes the duplicate-name check/create race.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [platformShopNameLockKey(nextShop.shop)]);
                    const lockedExistingShops = await activePlatformShopsByExactName(nextShop.shop);
                    if (lockedExistingShops.length === 1) {
                        return { status: 'existing' as const, shop: lockedExistingShops[0] };
                    }
                    if (lockedExistingShops.length > 1) {
                        return { status: 'duplicate' as const, conflicts: lockedExistingShops };
                    }
                    await db.database
                        .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
               VALUES (?, ?, ?, ?, ?, ?)`)
                        .run(nextShop.id, nextShop.channel, nextShop.platform, nextShop.shop, nextShop.status, json(nextShop));
                    await audit(db, operator, '新增店铺档案', nextShop.shop, { shopId: nextShop.id, shop: nextShop.shop, platform: nextShop.platform, channel: nextShop.channel });
                    if (nextShop.shopTypeConfirmedAt && (nextShop.shopType === 'self_operated' || nextShop.shopType === 'dealer')) {
                        await audit(db, operator, '确认店铺类型', `${nextShop.id} / ${nextShop.shopType}`, {
                            shopId: nextShop.id,
                            before: null,
                            after: nextShop.shopType,
                            confirmedAt: nextShop.shopTypeConfirmedAt
                        });
                    }
                    return { status: 'created', shop: nextShop };
                });
            },
            async createShopAlias(input: {
                shopId?: unknown;
                rawShopName?: unknown;
            }, operator: string): Promise<CreatePlatformShopAliasResult> {
                const shopId = text(input.shopId);
                const rawShopName = text(input.rawShopName);
                const normalizedRawShopName = normalizeLookupValue(rawShopName);
                return withTransaction(async () => {
                    // Alias-key advisory lock serializes restore/create/duplicate decisions for one normalized alias.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`platform-shop-alias:${normalizedRawShopName}`]);
                    if (!rawShopName || !normalizedRawShopName) {
                        return { status: 'raw_shop_name_required' };
                    }
                    const shop = await findPlatformShopForAlias(shopId);
                    if (!shop) {
                        return { status: 'shop_not_found' };
                    }
                    if (isArchivedStatus(shop.status)) {
                        return { status: 'shop_archived' };
                    }
                    const existing = await findPlatformShopAliasRowByNormalized(normalizedRawShopName);
                    if (existing && !isArchivedStatus(existing.status)) {
                        return { status: 'duplicate', conflict: platformShopAliasRecord(existing) };
                    }
                    if (existing) {
                        if (existing.shop_id !== shop.id) {
                            return { status: 'archived_conflict', conflict: platformShopAliasRecord(existing) };
                        }
                        const alias: PlatformShopAliasRecord = {
                            id: existing.id,
                            shopId: shop.id,
                            shopCode: shop.shop.shopCode,
                            platform: shop.shop.platform,
                            shop: shop.shop.shop,
                            rawShopName,
                            normalizedRawShopName,
                            status: '启用'
                        };
                        await db.database
                            .prepare(`UPDATE platform_shop_aliases
                 SET shop_id = ?, raw_shop_name = ?, normalized_raw_shop_name = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`)
                            .run(shop.id, rawShopName, normalizedRawShopName, alias.status, json(alias), existing.id);
                        await audit(db, operator, '恢复店铺别名', rawShopName, { id: existing.id, shopId: shop.id, rawShopName, normalizedRawShopName });
                        return { status: 'created', alias };
                    }
                    const id = `SHOP-ALIAS-${randomUUID().slice(0, 10).toUpperCase()}`;
                    const alias: PlatformShopAliasRecord = {
                        id,
                        shopId: shop.id,
                        shopCode: shop.shop.shopCode,
                        platform: shop.shop.platform,
                        shop: shop.shop.shop,
                        rawShopName,
                        normalizedRawShopName,
                        status: '启用'
                    };
                    await db.database
                        .prepare(`INSERT INTO platform_shop_aliases (id, shop_id, raw_shop_name, normalized_raw_shop_name, status, data_json)
               VALUES (?, ?, ?, ?, ?, ?)`)
                        .run(id, shop.id, rawShopName, normalizedRawShopName, alias.status, json(alias));
                    await audit(db, operator, '新增店铺别名', rawShopName, { id, shopId: shop.id, rawShopName, normalizedRawShopName });
                    return { status: 'created', alias };
                });
            },
            async deleteShopAlias(id: string, operator: string) {
                const previous = await db.database
                    .prepare(`SELECT alias.id, alias.shop_id, alias.raw_shop_name, alias.normalized_raw_shop_name, alias.status, shop.data_json AS shop_data_json
             FROM platform_shop_aliases alias
             LEFT JOIN platform_shops shop ON shop.id = alias.shop_id
             WHERE alias.id = ?
               AND alias.status <> 'archived'
               AND alias.status <> '已归档'
             LIMIT 1`)
                    .get(id) as PlatformShopAliasRow | undefined;
                if (!previous) {
                    return undefined;
                }
                return withTransaction(async () => {
                    // Alias row lock plus locked reread serializes archival with concurrent restore/delete.
                    const lockedPrevious = await db.database
                        .prepare(`SELECT alias.id, alias.shop_id, alias.raw_shop_name, alias.normalized_raw_shop_name, alias.status, shop.data_json AS shop_data_json
             FROM platform_shop_aliases alias
             LEFT JOIN platform_shops shop ON shop.id = alias.shop_id
             WHERE alias.id = ?
             FOR UPDATE OF alias`)
                        .get(id) as PlatformShopAliasRow | undefined;
                    if (!lockedPrevious || isArchivedStatus(lockedPrevious.status)) {
                        return undefined;
                    }
                    const archived = platformShopAliasRecord({ ...lockedPrevious, status: '已归档' });
                    await db.database
                        .prepare('UPDATE platform_shop_aliases SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
                        .run('已归档', json(archived), id);
                    await audit(db, operator, '删除店铺别名', lockedPrevious.raw_shop_name, { id, shopId: lockedPrevious.shop_id, rawShopName: lockedPrevious.raw_shop_name });
                    return archived;
                });
            },
            async createWarehouseShopMapping(input: {
                warehouseId?: unknown;
                shopId?: unknown;
                matchingCode?: unknown;
            }, operator: string): Promise<CreateWarehouseShopMappingResult> {
                const warehouseId = text(input.warehouseId);
                const shopId = text(input.shopId);
                const matchingCode = text(input.matchingCode);
                const normalizedMatchingCode = normalizeLookupValue(matchingCode);
                return withTransaction(async () => {
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-outbound:${warehouseId}`]);
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-shop-mapping:${warehouseId}:${normalizedMatchingCode}`]);
                    if (!matchingCode || !normalizedMatchingCode) {
                        return { status: 'matching_code_required' };
                    }
                    const warehouse = await storedWarehouseById(warehouseId);
                    if (!warehouse) {
                        return { status: 'warehouse_not_found' };
                    }
                    if (isArchivedStatus(warehouse.status)) {
                        return { status: 'warehouse_archived' };
                    }
                    const shop = await findPlatformShopForAlias(shopId);
                    if (!shop) {
                        return { status: 'shop_not_found' };
                    }
                    if (isArchivedStatus(shop.status)) {
                        return { status: 'shop_archived' };
                    }
                    const existing = await findWarehouseShopMappingRow(warehouseId, normalizedMatchingCode, true);
                    if (existing && !isArchivedStatus(existing.status)) {
                        return { status: 'duplicate', conflict: warehouseShopMappingRecord(existing) };
                    }
                    if (existing) {
                        if (existing.shop_id !== shop.id) {
                            return { status: 'archived_conflict', conflict: warehouseShopMappingRecord(existing) };
                        }
                        const mapping = warehouseShopMappingRecord({
                            ...existing,
                            matching_code: matchingCode,
                            normalized_matching_code: normalizedMatchingCode,
                            status: '启用',
                            warehouse_name: warehouse.name,
                            shop_data_json: json(shop.shop)
                        });
                        await db.database
                            .prepare(`UPDATE warehouse_shop_mappings
                              SET shop_id = ?, matching_code = ?, normalized_matching_code = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
                              WHERE id = ?`)
                            .run(shop.id, matchingCode, normalizedMatchingCode, mapping.status, json(mapping), existing.id);
                        await correctWarehouseShopHistory(db, warehouseId, [{ normalizedSourceShopValue: normalizedMatchingCode, shopId: shop.id }], operator);
                        await audit(db, operator, '恢复仓库店铺匹配编码', `${warehouse.name} / ${matchingCode}`, { id: existing.id, warehouseId, shopId: shop.id, matchingCode });
                        return { status: 'created', mapping };
                    }
                    const id = `WH-SHOP-${randomUUID().slice(0, 10).toUpperCase()}`;
                    const mapping: WarehouseShopMappingRecord = {
                        id,
                        warehouseId,
                        warehouseName: warehouse.name,
                        shopId: shop.id,
                        shopCode: shop.shop.shopCode,
                        platform: shop.shop.platform,
                        shop: shop.shop.shop,
                        matchingCode,
                        normalizedMatchingCode,
                        status: '启用'
                    };
                    await db.database
                        .prepare(`INSERT INTO warehouse_shop_mappings
                          (id, warehouse_id, shop_id, matching_code, normalized_matching_code, status, data_json)
                          VALUES (?, ?, ?, ?, ?, ?, ?)`)
                        .run(id, warehouseId, shop.id, matchingCode, normalizedMatchingCode, mapping.status, json(mapping));
                    await correctWarehouseShopHistory(db, warehouseId, [{ normalizedSourceShopValue: normalizedMatchingCode, shopId: shop.id }], operator);
                    await audit(db, operator, '新增仓库店铺匹配编码', `${warehouse.name} / ${matchingCode}`, { id, warehouseId, shopId: shop.id, matchingCode });
                    return { status: 'created', mapping };
                });
            },
            async saveWarehouseShopFieldMappings(warehouseIdInput: string, assignmentsInput: Array<{
                sourceShopValue?: unknown;
                shopId?: unknown;
                expectedShopId?: unknown;
            }>, operator: string) {
                const warehouseId = text(warehouseIdInput);
                if (!Array.isArray(assignmentsInput) || assignmentsInput.length === 0 || assignmentsInput.length > 500) {
                    return { status: 'invalid_assignments' as const };
                }
                const assignments = assignmentsInput.map((assignment) => ({
                    sourceShopValue: text(assignment?.sourceShopValue),
                    normalizedSourceShopValue: normalizeLookupValue(assignment?.sourceShopValue),
                    shopId: text(assignment?.shopId),
                    expectedShopId: assignment?.expectedShopId
                }));
                const normalizedValues = assignments.map((assignment) => assignment.normalizedSourceShopValue);
                if (assignments.some((assignment) => !assignment.sourceShopValue || !assignment.normalizedSourceShopValue || !assignment.shopId)
                    || new Set(normalizedValues).size !== assignments.length) {
                    return { status: 'invalid_assignments' as const };
                }
                return withTransaction(async () => {
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-outbound:${warehouseId}`]);
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-shop-field-mappings:${warehouseId}`]);
                    await acquireAdvisoryTransactionLocks(db, assignments.map((assignment) =>
                        `warehouse-shop-mapping:${warehouseId}:${assignment.normalizedSourceShopValue}`
                    ));
                    const warehouse = await storedWarehouseById(warehouseId);
                    if (!warehouse) {
                        return { status: 'warehouse_not_found' as const };
                    }
                    if (isArchivedStatus(warehouse.status)) {
                        return { status: 'warehouse_archived' as const };
                    }
                    const fieldValues = await listWarehouseShopFieldValueRows(warehouseId) ?? [];
                    for (const assignment of assignments) {
                        if (assignment.expectedShopId !== undefined && assignment.expectedShopId !== (fieldValues.find((row) => row.normalizedSourceShopValue === assignment.normalizedSourceShopValue)?.shopId ?? null)) {
                            throw new WorkflowError(409, 'WAREHOUSE_SHOP_MAPPING_STALE', '店铺匹配已被其他操作修改，请刷新后重新核对。');
                        }
                    }
                    const availableValues = new Set(fieldValues.map((row) => row.normalizedSourceShopValue));
                    for (const assignment of assignments) {
                        if (!availableValues.has(assignment.normalizedSourceShopValue)) {
                            return { status: 'source_value_not_found' as const, sourceShopValue: assignment.sourceShopValue };
                        }
                    }
                    const resolvedShops = new Map<string, Awaited<ReturnType<typeof findPlatformShopForAlias>>>();
                    for (const assignment of assignments) {
                        if (resolvedShops.has(assignment.shopId)) {
                            continue;
                        }
                        const shop = await findPlatformShopForAlias(assignment.shopId);
                        if (!shop) {
                            return { status: 'shop_not_found' as const, shopId: assignment.shopId };
                        }
                        if (isArchivedStatus(shop.status)) {
                            return { status: 'shop_archived' as const, shopId: assignment.shopId };
                        }
                        resolvedShops.set(assignment.shopId, shop);
                    }
                    for (const assignment of assignments) {
                        const shop = resolvedShops.get(assignment.shopId)!;
                        const existing = await findWarehouseShopMappingRow(warehouseId, assignment.normalizedSourceShopValue, true);
                        const mappingId = existing?.id ?? `WH-SHOP-${randomUUID().slice(0, 10).toUpperCase()}`;
                        const mapping: WarehouseShopMappingRecord = {
                            id: mappingId,
                            warehouseId,
                            warehouseName: warehouse.name,
                            shopId: shop.id,
                            shopCode: shop.shop.shopCode,
                            platform: shop.shop.platform,
                            shop: shop.shop.shop,
                            matchingCode: assignment.sourceShopValue,
                            normalizedMatchingCode: assignment.normalizedSourceShopValue,
                            status: '启用'
                        };
                        if (existing) {
                            await db.database.prepare(`UPDATE warehouse_shop_mappings
                              SET shop_id = ?, matching_code = ?, normalized_matching_code = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
                              WHERE id = ?`)
                                .run(shop.id, assignment.sourceShopValue, assignment.normalizedSourceShopValue, mapping.status, json(mapping), existing.id);
                            if (existing.shop_id !== shop.id || isArchivedStatus(existing.status)) {
                                await audit(db, operator, '更新仓库店铺字段匹配', `${warehouse.name} / ${assignment.sourceShopValue}`, {
                                    id: existing.id,
                                    warehouseId,
                                    previousShopId: existing.shop_id,
                                    shopId: shop.id,
                                    sourceShopValue: assignment.sourceShopValue
                                });
                            }
                            continue;
                        }
                        await db.database.prepare(`INSERT INTO warehouse_shop_mappings
                          (id, warehouse_id, shop_id, matching_code, normalized_matching_code, status, data_json)
                          VALUES (?, ?, ?, ?, ?, ?, ?)`)
                            .run(mapping.id, warehouseId, shop.id, assignment.sourceShopValue, assignment.normalizedSourceShopValue, mapping.status, json(mapping));
                        await audit(db, operator, '新增仓库店铺字段匹配', `${warehouse.name} / ${assignment.sourceShopValue}`, {
                            id: mapping.id,
                            warehouseId,
                            shopId: shop.id,
                            sourceShopValue: assignment.sourceShopValue
                        });
                    }
                    await correctWarehouseShopHistory(db, warehouseId, assignments, operator);
                    return { status: 'saved' as const, rows: await listWarehouseShopFieldValueRows(warehouseId) ?? [] };
                });
            },
            async deleteWarehouseShopMapping(id: string, operator: string) {
                return withTransaction(async () => {
                    const current = await db.database
                        .prepare('SELECT warehouse_id, normalized_matching_code FROM warehouse_shop_mappings WHERE id = ?')
                        .get(id) as Pick<WarehouseShopMappingRow, 'warehouse_id' | 'normalized_matching_code'> | undefined;
                    if (!current) return undefined;
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
                        `warehouse-shop-mapping:${current.warehouse_id}:${current.normalized_matching_code}`
                    ]);
                    const row = await db.database
                        .prepare(`SELECT mapping.id, mapping.warehouse_id, mapping.shop_id, mapping.matching_code,
                            mapping.normalized_matching_code, mapping.status, warehouse.name AS warehouse_name,
                            shop.data_json AS shop_data_json
                          FROM warehouse_shop_mappings mapping
                          LEFT JOIN warehouses warehouse ON warehouse.id = mapping.warehouse_id
                          LEFT JOIN platform_shops shop ON shop.id = mapping.shop_id
                          WHERE mapping.id = ? FOR UPDATE OF mapping`)
                        .get(id) as WarehouseShopMappingRow | undefined;
                    if (!row || isArchivedStatus(row.status)) {
                        return undefined;
                    }
                    const archived = warehouseShopMappingRecord({ ...row, status: '已归档' });
                    await db.database
                        .prepare('UPDATE warehouse_shop_mappings SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
                        .run('已归档', json(archived), id);
                    await audit(db, operator, '删除仓库店铺匹配编码', `${archived.warehouseName} / ${archived.matchingCode}`, { id, warehouseId: archived.warehouseId, shopId: archived.shopId, matchingCode: archived.matchingCode });
                    return archived;
                });
            },
            async deleteShop(shopId: string, operator: string, options: {
                hard?: boolean;
            } = {}) {
                const previousRow = parseJson<PlatformShopRecord>(await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ?').get(shopId) as JsonRow | undefined);
                if (!previousRow) {
                    return { status: 'not_found' };
                }
                const previous = normalizePlatformShopRecord(previousRow);
                const referenceCounts = await countPlatformShopReferences(previous);
                const hasReferences = hasPlatformShopReferences(referenceCounts);
                const hardDelete = options.hard === true;
                if (hardDelete && !isArchivedStatus(previous.status)) {
                    return { status: 'requires_archive', shop: previous, referenceCounts };
                }
                if (isArchivedStatus(previous.status) && hasReferences && hardDelete) {
                    return { status: 'referenced', shop: previous, referenceCounts };
                }
                if (isArchivedStatus(previous.status) && !hardDelete) {
                    return {
                        status: 'archived',
                        shop: {
                            ...previous,
                            deleteMode: 'archived' as const,
                            canHardDelete: !hasReferences,
                            hasReferences
                        },
                        deletedAliases: 0,
                        referenceCounts
                    };
                }
                return withTransaction(async () => {
                    // Shop row lock plus locked state/reference reread closes the preflight/delete race.
                    const lockedRow = parseJson<PlatformShopRecord>(await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ? FOR UPDATE').get(previous.id) as JsonRow | undefined);
                    if (!lockedRow) {
                        return { status: 'not_found' as const };
                    }
                    const lockedPrevious = normalizePlatformShopRecord(lockedRow);
                    const lockedReferenceCounts = await countPlatformShopReferences(lockedPrevious);
                    const lockedHasReferences = hasPlatformShopReferences(lockedReferenceCounts);
                    if (hardDelete && !isArchivedStatus(lockedPrevious.status)) {
                        return { status: 'requires_archive' as const, shop: lockedPrevious, referenceCounts: lockedReferenceCounts };
                    }
                    if (isArchivedStatus(lockedPrevious.status) && lockedHasReferences && hardDelete) {
                        return { status: 'referenced' as const, shop: lockedPrevious, referenceCounts: lockedReferenceCounts };
                    }
                    if (isArchivedStatus(lockedPrevious.status) && !hardDelete) {
                        // Another request may have archived the shop after our preflight.
                        // An archive request never gains permission to physically delete it.
                        return {
                            status: 'archived' as const,
                            shop: { ...lockedPrevious, deleteMode: 'archived' as const, canHardDelete: !lockedHasReferences, hasReferences: lockedHasReferences },
                            deletedAliases: 0,
                            referenceCounts: lockedReferenceCounts
                        };
                    }
                    if (isArchivedStatus(lockedPrevious.status)) {
                        const aliasResult = await db.database.prepare('DELETE FROM platform_shop_aliases WHERE shop_id = ?').run(lockedPrevious.id) as {
                            changes?: number;
                        };
                        await db.database.prepare('DELETE FROM warehouse_shop_mappings WHERE shop_id = ?').run(lockedPrevious.id);
                        await db.database.prepare('DELETE FROM platform_shops WHERE id = ?').run(lockedPrevious.id);
                        const deletedAliases = aliasResult.changes ?? 0;
                        await audit(db, operator, '删除店铺档案', lockedPrevious.shop, {
                            shopId: lockedPrevious.id,
                            shopCode: lockedPrevious.shopCode,
                            shop: lockedPrevious.shop,
                            platform: lockedPrevious.platform,
                            channel: lockedPrevious.channel,
                            deletedAliases,
                            referenceCounts: lockedReferenceCounts
                        });
                        return {
                            status: 'deleted',
                            shop: {
                                ...lockedPrevious,
                                deleteMode: 'hard_deleted' as const,
                                canHardDelete: true,
                                hasReferences: false
                            },
                            deletedAliases,
                            referenceCounts: lockedReferenceCounts
                        };
                    }
                    const archivedAt = nowIso();
                    const archivedShop = {
                        ...lockedPrevious,
                        status: archivedStatus,
                        archivedAt,
                        archivedBy: operator,
                        archiveReason: '首次删除先归档，二次确认后才允许彻底删除。'
                    };
                    await db.database
                        .prepare('UPDATE platform_shops SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
                        .run(archivedStatus, json(archivedShop), lockedPrevious.id);
                    const archivedAliases = await archivePlatformShopAliases(lockedPrevious.id);
                    await archiveWarehouseShopMappings(lockedPrevious.id);
                    await audit(db, operator, '归档店铺档案', lockedPrevious.shop, {
                        shopId: lockedPrevious.id,
                        shopCode: lockedPrevious.shopCode,
                        shop: lockedPrevious.shop,
                        platform: lockedPrevious.platform,
                        channel: lockedPrevious.channel,
                        archivedAliases,
                        referenceCounts: lockedReferenceCounts
                    });
                    return {
                        status: 'archived',
                        shop: {
                            ...archivedShop,
                            deleteMode: 'archived' as const,
                            canHardDelete: !lockedHasReferences,
                            hasReferences: lockedHasReferences
                        },
                        deletedAliases: archivedAliases,
                        referenceCounts: lockedReferenceCounts
                    };
                });
            },
            async updateShop(shopId: string, input: Record<string, unknown>, operator: string) {
                const previousRow = parseJson<PlatformShopRecord>(await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ?').get(shopId) as JsonRow | undefined);
                if (!previousRow) {
                    return undefined;
                }
                const hasShopName = Object.prototype.hasOwnProperty.call(input, 'shop');
                const requestedShopName = text(input.shop, normalizePlatformShopRecord(previousRow).shop);
                return withTransaction(async () => {
                    // Renames take the same normalized name lock as create before the row lock; non-name PATCHes need only the row lock.
                    if (hasShopName) {
                        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [platformShopNameLockKey(requestedShopName)]);
                    }
                    const lockedRow = parseJson<PlatformShopRecord>(await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ? FOR UPDATE').get(shopId) as JsonRow | undefined);
                    if (!lockedRow) return undefined;
                    const previous = normalizePlatformShopRecord(lockedRow);
                    const owner = await resolvePlatformShopOwner(input, previous);
                    const nextShop = platformShopWithPreviousIdentities(previous, platformShopPayload(input, owner, operator, previous));
                    if (nextShop.shop !== previous.shop) {
                        const nameConflicts = (await activePlatformShopsByExactName(nextShop.shop)).filter((shop) => shop.id !== shopId);
                        if (nameConflicts.length > 0) throw new Error('PLATFORM_SHOP_DUPLICATE_NAME');
                    }
                    // Month-scoped advisory/status-row locks keep every quote/outbound cascade in the same transaction as its lock checks.
                    for (const settlementMonth of await settlementMonthsAffectedByPlatformShopCascade(previous, nextShop)) {
                        await lockOpenSettlementMonth(settlementMonth);
                    }
                    await db.database
                        .prepare(`UPDATE platform_shops
               SET id = ?, channel = ?, platform = ?, shop = ?, status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`)
                        .run(nextShop.id, nextShop.channel, nextShop.platform, nextShop.shop, nextShop.status, json(nextShop), shopId);
                    const cascadedRecords = await cascadePlatformShopUpdate(previous, nextShop);
                    await audit(db, operator, '编辑店铺档案', `${previous.shopCode} -> ${nextShop.shopCode}`, { before: previous, after: nextShop, cascadedRecords });
                    if (input.shopType === 'self_operated' || input.shopType === 'dealer') {
                        await audit(db, operator, '确认店铺类型', `${nextShop.id} / ${nextShop.shopType}`, {
                            shopId: nextShop.id,
                            before: previous.shopType,
                            after: nextShop.shopType,
                            confirmedAt: nextShop.shopTypeConfirmedAt
                        });
                    }
                    return nextShop;
                });
            },
            async updateShopSettlementType(shopId: string, shopType: PlatformShopType, operator: string) {
                const previousRow = parseJson<PlatformShopRecord>(await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ?').get(shopId) as JsonRow | undefined);
                if (!previousRow) {
                    return undefined;
                }
                return withTransaction(async () => {
                    // Shop row lock plus locked reread serializes settlement-type confirmation without stale overwrites.
                    const lockedRow = parseJson<PlatformShopRecord>(await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ? FOR UPDATE').get(shopId) as JsonRow | undefined);
                    if (!lockedRow) return undefined;
                    const previous = normalizePlatformShopRecord(lockedRow);
                    const nextShop: PlatformShopRecord = {
                        ...lockedRow,
                        category: shopType === 'self_operated' ? '自营' : '渠道',
                        shopType,
                        shopTypeConfirmedAt: nowIso(),
                        shopTypeConfirmedBy: operator
                    };
                    await db.database
                        .prepare('UPDATE platform_shops SET data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
                        .run(json(nextShop), shopId);
                    await audit(db, operator, '确认店铺类型', `${previous.shop} / ${shopType}`, {
                        shopId,
                        before: previous.shopType,
                        after: shopType,
                        confirmedAt: nextShop.shopTypeConfirmedAt
                    });
                    return normalizePlatformShopRecord(nextShop);
                });
            }
        },
        warehouseSalesRules: {
            async listRules() {
                return await warehouseSalesRuleRows();
            },
            async resolveRule(warehouseId: string, templateType: 'runjia_chuzhou' | 'jingfa_chenzhou', businessDate: string) {
                const row = await db.database
                    .prepare(`SELECT data_json
             FROM warehouse_sales_rules
             WHERE warehouse_id = ?
               AND template_type = ?
               AND effective_from <= ?
             ORDER BY effective_from DESC, version_no DESC
             LIMIT 1`)
                    .get(warehouseId, templateType, businessDate) as JsonRow | undefined;
                const rule = parseJson<WarehouseSalesRuleRecord>(row);
                return rule?.status === 'active' ? { ...rule, amountGranularity: OUTBOUND_AMOUNT_GRANULARITY } : undefined;
            },
            async createRule(input: Record<string, unknown>, operator: string) {
                return withTransaction(async () => {
                    // Rule-scope advisory lock serializes version allocation and overlap validation.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-sales-rule:${text(input.warehouseId)}:${text(input.templateType)}`]);
                    const rule = await insertWarehouseSalesRule(input, operator, '新增仓库销售规则');
                    return rule;
                });
            },
            async updateRule(ruleId: string, input: Record<string, unknown>, operator: string) {
                const previous = parseJson<WarehouseSalesRuleRecord>(await db.database.prepare('SELECT data_json FROM warehouse_sales_rules WHERE id = ?').get(ruleId) as JsonRow | undefined);
                if (!previous) {
                    return undefined;
                }
                return withTransaction(async () => {
                    // Rule-scope advisory lock must precede the latest-version reread so a queued stale editor cannot overwrite a newer version.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-sales-rule:${previous.warehouseId}:${previous.templateType}`]);
                    const latest = await db.database
                        .prepare('SELECT MAX(version_no) AS version FROM warehouse_sales_rules WHERE warehouse_id = ? AND template_type = ?')
                        .get(previous.warehouseId, previous.templateType) as { version: number | null } | undefined;
                    if (previous.version !== Number(latest?.version ?? 0)) {
                        throw new Error('WAREHOUSE_SALES_RULE_STALE_VERSION');
                    }
                    const rule = await insertWarehouseSalesRule(input, operator, '更新仓库销售规则', previous);
                    return rule;
                });
            }
        },
        channelQuotes: {
            async listQuotes() {
                return listJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM channel_quotes ORDER BY id').all() as JsonRow[]);
            },
            async listQuoteHistory() {
                return listJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM quote_history ORDER BY quote_id, quote_version DESC').all() as JsonRow[]);
            },
            async listInfluencerCommissions() {
                return listJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM influencer_commissions ORDER BY id').all() as JsonRow[]);
            },
            async createQuote(input: Record<string, unknown>, operator: string) {
                const quotePrice = optionalNonNegativeNumberValue(input.quotePrice);
                const floorPrice = optionalNonNegativeNumberValue(input.floorPrice);
                if (quotePrice === undefined || floorPrice === undefined || quotePrice <= 0 || floorPrice <= 0) {
                    throw new Error('INVALID_QUOTE_PAYLOAD');
                }
                const belowFloor = quotePrice < floorPrice;
                const salesUnitCode = text(input.salesUnitCode);
                const channel = text(input.channel, 'manual');
                const effectiveFrom = text(input.effectiveFrom, new Date().toISOString().slice(0, 10));
                const platformShop = await findPlatformShop({ shopCode: input.shopCode, shop: input.shop, channel });
                if (!platformShop && await findArchivedPlatformShop({ shopCode: input.shopCode, shop: input.shop, channel })) {
                    throw new Error('QUOTE_PLATFORM_SHOP_ARCHIVED');
                }
                const { productCost, expressCost } = await unitCostForSalesUnit(salesUnitCode);
                const estimatedProfit = round2(quotePrice - productCost - expressCost);
                const estimatedProfitRate = profitRatio4(estimatedProfit, quotePrice);
                const id = `Q-${randomUUID().slice(0, 8).toUpperCase()}`;
                const quote = {
                    id,
                    channel: platformShop?.channel ?? channel,
                    channelLabel: platformShop?.platform ?? text(input.channelLabel, channel),
                    shopCode: platformShop?.shopCode ?? normalizeShopCode(input.shopCode),
                    shop: platformShop?.shop ?? text(input.shop, '未填写店铺 / 客户'),
                    salesUnitCode,
                    salesUnitName: text(input.salesUnitName, salesUnitCode),
                    productRef: text(input.productRef, salesUnitCode),
                    quotePrice,
                    floorPrice,
                    belowFloor,
                    vsFloorPct: floorPrice > 0 ? (quotePrice - floorPrice) / floorPrice : 0,
                    discountType: text(input.discountType, '无优惠'),
                    discountValue: text(input.discountValue, '无'),
                    commissionMode: text(input.commissionMode, 'none'),
                    commissionModeLabel: text(input.commissionModeLabel, '未配置佣金'),
                    commissionRate: optionalNonNegativeNumberValue(input.commissionRate, { rejectMalformed: true }) ?? 0,
                    fixedFee: optionalNonNegativeNumberValue(input.fixedFee, { rejectMalformed: true }) ?? 0,
                    commissionEstimate: optionalNonNegativeNumberValue(input.commissionEstimate, { rejectMalformed: true }) ?? 0,
                    estimatedProductCost: round2(productCost),
                    estimatedFulfillmentCost: round2(expressCost),
                    estimatedProfit,
                    estimatedProfitRate,
                    quotedGrossProfit: estimatedProfit,
                    quotedGrossProfitRate: estimatedProfitRate,
                    commissionBase: '报价金额',
                    settlementMethod: '线下结算',
                    effectiveFrom,
                    effectiveTo: text(input.effectiveTo, '') || null,
                    ownerUser: text(input.ownerUser, operator),
                    quoteStatus: 'active',
                    status: belowFloor ? '低于底价' : '已生效',
                    settlementMonth: text(input.settlementMonth, effectiveFrom.slice(0, 7)),
                    currentVersionId: `${id}-v1`,
                    versions: [],
                    auditLog: []
                };
                await withTransaction(async () => {
                    await lockOpenSettlementMonth(quote.settlementMonth);
                    if (platformShop) {
                        // Shop FOR SHARE plus locked reread keeps the active identity stable until the quote insert commits.
                        const lockedShopRow = parseJson<PlatformShopRecord>(await db.database.prepare('SELECT data_json FROM platform_shops WHERE id = ? FOR SHARE').get(platformShop.id) as JsonRow | undefined);
                        if (!lockedShopRow || isArchivedStatus(lockedShopRow.status)) {
                            throw new Error('QUOTE_PLATFORM_SHOP_ARCHIVED');
                        }
                        const lockedShop = normalizePlatformShopRecord(lockedShopRow);
                        quote.channel = lockedShop.channel;
                        quote.channelLabel = lockedShop.platform;
                        quote.shopCode = lockedShop.shopCode;
                        quote.shop = lockedShop.shop;
                    }
                    // Quote-scope advisory lock serializes expiry of the prior active quote and new version insertion.
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`channel-quote:${quote.channel}:${salesUnitCode}`]);
                    const existingRows = listJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM channel_quotes').all() as JsonRow[]);
                    const updateQuote = db.database.prepare('UPDATE channel_quotes SET status = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
                    for (const row of existingRows) {
                        if (row.salesUnitCode === salesUnitCode && row.channel === quote.channel && row.quoteStatus === 'active') {
                            const expired = { ...row, quoteStatus: 'expired', status: '已失效', effectiveTo: effectiveFrom };
                            await updateQuote.run('已失效', json(expired), String(row.id));
                        }
                    }
                    await db.database
                        .prepare(`INSERT INTO channel_quotes (id, channel, channel_label, sales_unit_code, status, data_json, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
                        .run(id, quote.channel, quote.channelLabel, quote.salesUnitCode, quote.status, json(quote));
                    await db.database
                        .prepare(`INSERT INTO quote_history (id, quote_id, quote_version, status, data_json)
               VALUES (?, ?, ?, ?, ?)`)
                        .run(`${id}-v1`, id, 'v1', quote.status, json({ ...quote, quoteId: id, quoteVersion: 'v1', createdBy: operator, changeReason: '新增报价' }));
                    await audit(db, operator, '创建店铺报价', `报价 ${id}`, { quoteId: id, belowFloor });
                });
                return quote;
            }
        },
        profit: {
            async getResource(settlementMonth?: string) {
                if (settlementMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(settlementMonth)) throw new Error('INVALID_SETTLEMENT_MONTH');
                return db.transaction(async (transaction) => {
                    await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
                    const projection = await buildProfitDashboard(settlementMonth);
                    const months = settlementMonth ? [settlementMonth] : projection.months;
                    const lockedRows = await transaction.query<{ settlement_month: string; locked: number }>(
                        `SELECT settlement_month, MAX(locked) AS locked FROM (
                          SELECT settlement_month, locked FROM month_close_batches WHERE settlement_month = ANY($1::text[])
                          UNION ALL
                          SELECT settlement_month, locked FROM month_close_snapshots WHERE snapshot_type = 'month_close' AND settlement_month = ANY($1::text[])
                        ) states GROUP BY settlement_month`, [months]
                    );
                    const knownStates = new Map(lockedRows.rows.map((row) => [row.settlement_month, Boolean(row.locked)]));
                    const hasInput = projection.coverage.quoteCount + projection.coverage.expenseCount + projection.coverage.attributionCount > 0;
                    const hasMissingQuoteAmount = projection.coverage.missingQuoteAmounts > 0;
                    const hasMissingExpenseAmount = projection.coverage.missingExpenseAmounts > 0;
                    const hasMissingAttributionAmount = projection.coverage.missingAttributionAmounts > 0;
                    const hasMissingCost = projection.coverage.missingCostQuotes > 0;
                    const hasMissingExpress = projection.coverage.missingExpressQuotes > 0;
                    const summary: Record<string, unknown> = { ...projection.summary, refunds: null, refundRatio: null };
                    if (!(profitNumber(summary.salesAmount) > 0)) {
                        summary.expenseRatio = null;
                        summary.contributionMargin = null;
                    }
                    if (hasMissingCost) {
                        summary.productGrossProfit = null;
                        summary.fulfillmentProfit = null;
                        summary.channelContributionProfit = null;
                        summary.contributionMargin = null;
                    } else if (hasMissingExpress) {
                        summary.fulfillmentProfit = null;
                        summary.channelContributionProfit = null;
                        summary.contributionMargin = null;
                    }
                    if (hasMissingQuoteAmount) {
                        for (const key of ['salesAmount', 'netSales', 'productGrossProfit', 'fulfillmentProfit', 'channelContributionProfit', 'contributionMargin', 'expenseRatio']) summary[key] = null;
                    }
                    if (hasMissingExpenseAmount) {
                        for (const key of ['expenseAmount', 'totalExpense', 'channelContributionProfit', 'contributionMargin', 'expenseRatio']) summary[key] = null;
                    }
                    const unknownDependentMetrics = (quote: boolean, expense: boolean, attribution = false) => {
                        const result: Record<string, null> = {};
                        if (quote || attribution) for (const key of ['netSales', 'salesAmount', 'productGrossProfit', 'fulfillmentProfit', 'contributionProfit', 'channelContributionProfit', 'contributionMargin', 'attributionAmount']) result[key] = null;
                        if (expense) for (const key of ['platformCommission', 'influencerCommission', 'adSpend', 'salesCommission', 'otherChannelExpenses', 'contributionProfit', 'channelContributionProfit', 'contributionMargin']) result[key] = null;
                        return result;
                    };
                    const generatedAt = new Date().toISOString();
                    return {
                        ...projection,
                        summary,
                        expenseLedger: projection.expenseLedger.map((row) => ({ ...row, amount: optionalNumberValue(row.amount) ?? null })),
                        // Unknown inputs must not produce apparently calculated profit in details either.
                        channelContribution: projection.channelContribution.map((row) => ({ ...row, shop: '平台汇总（不分配至店铺）', owner: '多来源汇总', ...unknownDependentMetrics(hasMissingQuoteAmount, hasMissingExpenseAmount), settlementMonth: settlementMonth ?? (projection.months.length === 1 && projection.coverage.unscopedCount === 0 ? projection.months[0] : '全部期间汇总'), status: '试算', ...(hasMissingCost ? { productGrossProfit: null } : {}), ...(hasMissingExpress ? { expressCost: null } : {}), ...(hasMissingCost || hasMissingExpress ? { fulfillmentProfit: null, channelContributionProfit: null, contributionMargin: null } : {}), ...(!(profitNumber(row.netSales) > 0) ? { contributionMargin: null } : {}) })),
                        salesUnits: projection.salesUnits.map((row) => ({ ...row, ...unknownDependentMetrics(hasMissingQuoteAmount, false), status: '试算', ...(hasMissingCost ? { productGrossProfit: null } : {}), ...(hasMissingCost || hasMissingExpress ? { fulfillmentProfit: null, contributionProfit: null, contributionMargin: null } : {}) })),
                        influencers: projection.influencers.map((row) => ({ ...row, ...unknownDependentMetrics(hasMissingQuoteAmount, hasMissingExpenseAmount, hasMissingAttributionAmount), status: '试算分摊' })),
                        context: {
                            scopeKey: `quote-trial:${settlementMonth ?? 'all'}`,
                            selectedMonth: settlementMonth ?? null,
                            months,
                            dateBasis: 'settlementMonth',
                            source: 'active_quotes_and_recorded_expenses',
                            calculation: 'trial',
                            aggregationGrain: 'channel',
                            costBasis: 'latest_version_at_read_time',
                            completeness: hasInput ? 'incomplete' : 'no_data',
                            generatedAt,
                            missingInputs: hasInput ? ['refunds', 'fee_coverage', ...(hasMissingCost ? ['product_cost'] : []), ...(hasMissingExpress ? ['express_cost'] : []), ...(projection.coverage.unscopedCount ? ['settlement_month'] : []), ...(hasMissingQuoteAmount ? ['quote_amount'] : []), ...(hasMissingExpenseAmount ? ['expense_amount'] : []), ...(hasMissingAttributionAmount ? ['attribution_amount'] : [])] : [],
                            monthClose: months.map((month) => ({ month, state: knownStates.has(month) ? knownStates.get(month) ? 'locked' : 'unlocked' : 'no_close_record' }))
                        }
                    };
                });
            },
            async getSummary() {
                return (await buildProfitDashboard()).summary;
            },
            async listChannelContribution() {
                return (await buildProfitDashboard()).channelContribution;
            },
            async listInfluencers() {
                return (await buildProfitDashboard()).influencers;
            },
            async listSalesUnits() {
                return (await buildProfitDashboard()).salesUnits;
            },
            async listExpenseLedger() {
                return listJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM profit_expense_ledger ORDER BY expense_date, id').all() as JsonRow[]);
            },
            async addExpenseLedger(input: Record<string, unknown>, operator: string) {
                const categoryAliases: Record<string, string> = {
                    平台佣金: '平台服务费',
                    达人佣金: '达人合作费用'
                };
                const allowedCategories = new Set(['平台服务费', '达人合作费用', '投放费用', '销售提成', '其他费用']);
                const rawCategory = text(input.category, '其他费用');
                const normalizedCategory = categoryAliases[rawCategory] ?? rawCategory;
                const category = allowedCategories.has(normalizedCategory) ? normalizedCategory : '其他费用';
                const id = `EXP-${randomUUID().slice(0, 8).toUpperCase()}`;
                const amount = optionalNonNegativeNumberValue(input.amount);
                if (amount === undefined || amount <= 0) {
                    throw new Error('INVALID_EXPENSE_PAYLOAD');
                }
                const expenseDate = text(input.expenseDate, new Date().toISOString().slice(0, 10));
                const row = {
                    id,
                    expenseDate,
                    category,
                    source: text(input.source, '手工录入'),
                    channel: text(input.channel, '未归属'),
                    amount,
                    settlementMonth: text(input.settlementMonth, expenseDate.slice(0, 7)),
                    status: '待复核',
                    owner: text(input.owner, operator),
                    locked: false
                };
                await withTransaction(async () => {
                    await lockOpenSettlementMonth(row.settlementMonth);
                    await db.database
                        .prepare(`INSERT INTO profit_expense_ledger (id, expense_date, category, amount, status, data_json)
               VALUES (?, ?, ?, ?, ?, ?)`)
                        .run(id, row.expenseDate, row.category, row.amount, row.status, json(row));
                    await audit(db, operator, '新增费用台账', `费用 ${id}`, { expenseId: id, category: row.category, amount: row.amount });
                });
                return row;
            }
        },
        users: {
            async getUserById(userId: string) {
                const row = await db.database.prepare(`${userSelect} WHERE users.id = ? AND users.status = '启用'`).get(userId) as UserAuthRow | undefined;
                return withoutPassword(toUser(row));
            },
            async getUserByLoginAccount(loginAccount: string) {
                return toUser(await db.database
                    .prepare(`${userSelect}
               WHERE (
                 lower(users.email) = lower(?)
                 OR lower(users.data_json ->> 'loginAccount') = lower(?)
                 OR lower(users.data_json ->> 'legacyEmail') = lower(?)
                 OR lower(users.data_json ->> 'email') = lower(?)
               )
               AND users.status = '启用'`)
                    .get(loginAccount, loginAccount, loginAccount, loginAccount) as UserAuthRow | undefined);
            },
            getUserByEmail(email: string) {
                return this.getUserByLoginAccount(email);
            },
            async listUsers() {
                return (await db.database.prepare(`${userSelect} ORDER BY users.name, users.id`).all() as UserAuthRow[])
                    .map((row) => withoutPassword(toUser(row)))
                    .filter((user): user is NonNullable<typeof user> => Boolean(user))
                    .map((user) => ({ ...user, role: user.roleLabel }));
            },
            async createUser(input: Record<string, unknown>, operator: string, authorization?: ManagementAuthorization) {
                const requestedRole = await roleForUserInput(input);
                const requestedLogin = text(input.loginAccount ?? input.email).toLocaleLowerCase();
                try {
                return await withTransaction(async () => {
                    await lockSystemAdminMembership();
                    // Stable multi-lock ordering preserves prefix allocation and normalized-login uniqueness without cross-request cycles.
                    await acquireAdvisoryTransactionLocks(db, [`user-id-role:${requestedRole.id}`, `user-login:${requestedLogin}`]);
                    const user = await userPayload(input);
                    await authorizeUserCreate(authorization, user);
                    const managerUserId = await validateManagerChange(input, user.id, null, authorization, true);
                    if (await loginAccountExists(user.loginAccount)) throw new Error('DUPLICATE_LOGIN_ACCOUNT');
                    const password = text(input.initialPassword);
                    const passwordHash = password ? hashPassword(password) : null;
                    await db.database
                        .prepare(`INSERT INTO users (id, email, name, role_id, password_hash, status, data_json, manager_user_id, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
                        .run(user.id, user.email, user.name, user.roleId, passwordHash, user.status, json(user), managerUserId);
                    await audit(db, operator, '创建用户', `用户 ${user.name}`, { user: { ...user, managerUserId } });
                    return { ...user, managerUserId, passwordSet: Boolean(passwordHash) };
                });
                }
                catch (error) {
                    if (isUniqueViolation(error, ['idx_users_normalized_login_unique', 'idx_users_email_unique'])) throw new Error('DUPLICATE_LOGIN_ACCOUNT');
                    throw error;
                }
            },
            async updateUser(userId: string, input: Record<string, unknown>, operator: string, authorization?: ManagementAuthorization) {
                const existingRow = await db.database.prepare('SELECT data_json, password_hash FROM users WHERE id = ?').get(userId) as (JsonRow & {
                    password_hash: string | null;
                }) | undefined;
                if (!parseJson<Record<string, unknown>>(existingRow)) return undefined;
                try {
                return await withTransaction(async () => {
                    // Serialize administrator membership changes before reading the latest target row.
                    await lockSystemAdminMembership();
                    // User PATCH and password change share one row-lock discipline so neither hash nor tokenVersion can move backward.
                    const lockedRow = await db.database.prepare('SELECT role_id, status, data_json, password_hash, manager_user_id FROM users WHERE id = ? FOR UPDATE').get(userId) as (JsonRow & { role_id: string; status: string; password_hash: string | null; manager_user_id: string | null }) | undefined;
                    const storedExisting = parseJson<Record<string, unknown>>(lockedRow);
                    if (!storedExisting || !lockedRow) return undefined;
                    const existing = { ...storedExisting, roleId: lockedRow.role_id, status: lockedRow.status, managerUserId: lockedRow.manager_user_id };
                    const user = await userPayload(input, existing);
                    await authorizeUserUpdate(authorization, userId, input, existing, user);
                    const managerUserId = await validateManagerChange(input, userId, lockedRow.manager_user_id, authorization);
                    await assertActiveSystemAdminRemains(existing, user);
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`user-login:${user.loginAccount.toLocaleLowerCase()}`]);
                    if (await loginAccountExists(user.loginAccount, userId)) throw new Error('DUPLICATE_LOGIN_ACCOUNT');
                    const password = text(input.initialPassword);
                    const passwordHash = password ? hashPassword(password) : lockedRow?.password_hash ?? null;
                    await db.database
                        .prepare(`UPDATE users
               SET email = ?, name = ?, role_id = ?, password_hash = ?, status = ?, data_json = ?, manager_user_id = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`)
                        .run(user.email, user.name, user.roleId, passwordHash, user.status, json(user), managerUserId, userId);
                    await audit(db, operator, '编辑用户', `用户 ${user.name}`, { before: existing, after: { ...user, managerUserId } });
                    return { ...user, managerUserId, passwordSet: Boolean(passwordHash) };
                });
                }
                catch (error) {
                    if (isUniqueViolation(error, ['idx_users_normalized_login_unique', 'idx_users_email_unique'])) throw new Error('DUPLICATE_LOGIN_ACCOUNT');
                    throw error;
                }
            },
            async changePassword(userId: string, currentPassword: string, newPassword: string, operator: string) {
                return withTransaction(async () => {
                    // Password verification, token-version increment, hash replacement, and audit all use the locked latest user row.
                    const existingRow = await db.database.prepare(`${userSelect} WHERE users.id = ? FOR UPDATE OF users`).get(userId) as UserAuthRow | undefined;
                    const existingUser = toUser(existingRow);
                    if (!existingRow || !existingUser) return { status: 'not_found' as const };
                    if (!verifyPassword(currentPassword, existingRow.password_hash)) return { status: 'invalid_current_password' as const };
                    const existing = jsonValue(existingRow.data_json) as Record<string, unknown>;
                    const user = {
                        ...existing,
                        loginAccount: existingUser.loginAccount,
                        email: existingUser.loginAccount,
                        name: existingUser.name,
                        roleId: existingUser.roleId,
                        role: existingUser.roleLabel,
                        roleLabel: existingUser.roleLabel,
                        status: existingUser.status,
                        tokenVersion: existingUser.tokenVersion + 1,
                        passwordResetRequired: false
                    };
                    const passwordHash = hashPassword(newPassword);
                    await db.database
                    .prepare(`UPDATE users
             SET password_hash = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`)
                    .run(passwordHash, json(user), userId);
                    await audit(db, operator, '修改密码', `用户 ${existingUser.name}`, { userId });
                    const updated = await db.database.prepare(`${userSelect} WHERE users.id = ?`).get(userId) as UserAuthRow | undefined;
                    return { status: 'ok' as const, user: withoutPassword(toUser(updated)) as AuthenticatedUser };
                });
            },
            async deleteUser(userId: string, operator: string, authorization?: ManagementAuthorization) {
                const existing = parseJson<Record<string, unknown>>(await db.database.prepare('SELECT data_json FROM users WHERE id = ?').get(userId) as JsonRow | undefined);
                if (!existing) {
                    return undefined;
                }
                return withTransaction(async () => {
                    await lockSystemAdminMembership();
                    const lockedRow = await db.database.prepare('SELECT role_id, status, data_json FROM users WHERE id = ? FOR UPDATE').get(userId) as (JsonRow & { role_id: string; status: string }) | undefined;
                    const storedExisting = parseJson<Record<string, unknown>>(lockedRow);
                    if (!storedExisting || !lockedRow) return undefined;
                    const lockedExisting = { ...storedExisting, roleId: lockedRow.role_id, status: lockedRow.status };
                    await authorizeUserDelete(authorization, userId, lockedRow.role_id);
                    await assertActiveSystemAdminRemains(lockedExisting);
                    if ((await db.query('SELECT id FROM users WHERE manager_user_id = $1 LIMIT 1', [userId])).rows.length) throw new Error('USER_HAS_REPORTS');
                    await db.database.prepare('DELETE FROM users WHERE id = ?').run(userId);
                    await audit(db, operator, '删除用户', `用户 ${String(storedExisting.name ?? userId)}`, { user: lockedExisting });
                    return lockedExisting;
                });
            },
            async listRoles() {
                return await listRoleRows();
            },
            async createRole(input: Record<string, unknown>, operator: string, authorization?: ManagementAuthorization) {
                const role = rolePayload(input);
                if (await roleIdExists(role.id)) {
                    throw new Error('DUPLICATE_ROLE_ID');
                }
                await withTransaction(async () => {
                    await lockSystemAdminMembership();
                    const actor = await requireRoleManagementActor(authorization);
                    authorizeRoleCreate(actor, role);
                    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`role-id:${role.id}`]);
                    if (await roleIdExists(role.id)) throw new Error('DUPLICATE_ROLE_ID');
                    await db.database
                        .prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json, updated_at)
               VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`)
                        .run(role.id, role.label, role.name, json(role.permissions), json(role));
                    for (const permission of role.permissions) {
                        await db.database.prepare('INSERT INTO permissions (id, description) VALUES (?, ?) ON CONFLICT (id) DO NOTHING').run(permission, null);
                    }
                    await audit(db, operator, '创建角色', `角色 ${role.label}`, { role });
                });
                return role;
            },
            async updateRole(roleId: string, input: Record<string, unknown>, operator: string, authorization?: ManagementAuthorization) {
                const existing = parseJson<RoleRecord & {
                    role?: string;
                    sensitiveProfit?: boolean;
                    status?: string;
                    visiblePages?: string[] | null;
                }>(await db.database.prepare('SELECT data_json FROM roles WHERE id = ?').get(roleId) as JsonRow | undefined);
                if (!existing) {
                    return undefined;
                }
                return withTransaction(async () => {
                    await lockSystemAdminMembership();
                    const actor = await requireRoleManagementActor(authorization);
                    // Authorization PATCH is merged only from the row-locked latest permissions and visible-page configuration.
                    const lockedRow = await db.database.prepare('SELECT permissions_json, data_json FROM roles WHERE id = ? FOR UPDATE').get(roleId) as (JsonRow & { permissions_json: unknown }) | undefined;
                    const storedExisting = parseJson<RoleRecord & { role?: string; sensitiveProfit?: boolean; status?: string; visiblePages?: string[] | null }>(lockedRow);
                    if (!storedExisting || !lockedRow) return undefined;
                    const previousAuthorizationRole = managementRoleState(roleId, lockedRow.permissions_json, lockedRow.data_json);
                    const lockedExisting = { ...storedExisting, permissions: previousAuthorizationRole.permissions };
                    const role = rolePayload(input, lockedExisting);
                    authorizeRoleUpdate(actor, input, previousAuthorizationRole, {
                        id: role.id,
                        status: role.status,
                        permissions: role.permissions,
                        visiblePages: role.visiblePages
                    });
                    if (roleId === 'system_admin' && role.status !== '启用') throw new Error('LAST_ACTIVE_ADMIN');
                    await db.database
                        .prepare(`UPDATE roles
               SET label = ?, name = ?, permissions_json = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`)
                        .run(role.label, role.name, json(role.permissions), json(role), roleId);
                    for (const permission of role.permissions) {
                        await db.database.prepare('INSERT INTO permissions (id, description) VALUES (?, ?) ON CONFLICT (id) DO NOTHING').run(permission, null);
                    }
                    await db.database
                        .prepare(`UPDATE users
               SET data_json = jsonb_set(jsonb_set(jsonb_set(data_json, '{role}', to_jsonb(?::text)), '{roleLabel}', to_jsonb(?::text)), '{roleCode}', to_jsonb(?::text)), updated_at = CURRENT_TIMESTAMP
               WHERE role_id = ?`)
                        .run(role.label, role.label, role.code, roleId);
                    await audit(db, operator, '编辑角色', `角色 ${role.label}`, { before: lockedExisting, after: role });
                    return role;
                });
            },
            async deleteRole(roleId: string, operator: string, authorization?: ManagementAuthorization) {
                const existing = parseJson<RoleRecord & {
                    role?: string;
                    sensitiveProfit?: boolean;
                    status?: string;
                    visiblePages?: string[] | null;
                }>(await db.database.prepare('SELECT data_json FROM roles WHERE id = ?').get(roleId) as JsonRow | undefined);
                if (!existing) {
                    return undefined;
                }
                return withTransaction(async () => {
                    await lockSystemAdminMembership();
                    const actor = await requireRoleManagementActor(authorization);
                    const lockedRow = await db.database.prepare('SELECT permissions_json, data_json FROM roles WHERE id = ? FOR UPDATE').get(roleId) as (JsonRow & { permissions_json: unknown }) | undefined;
                    const storedExisting = parseJson<RoleRecord & { role?: string; sensitiveProfit?: boolean; status?: string; visiblePages?: string[] | null }>(lockedRow);
                    if (!storedExisting || !lockedRow) return undefined;
                    const authorizationRole = managementRoleState(roleId, lockedRow.permissions_json, lockedRow.data_json);
                    authorizeRoleDelete(actor, authorizationRole);
                    const lockedExisting = { ...storedExisting, permissions: authorizationRole.permissions };
                    const assignedUsers = Number((await db.database.prepare('SELECT COUNT(*) AS count FROM users WHERE role_id = ?').get(roleId) as { count: number }).count);
                    if (assignedUsers > 0) {
                        await audit(db, operator, '拒绝删除角色', `角色 ${lockedExisting.label}`, { roleId, assignedUsers });
                        return { deleteBlocked: 'assigned_users', assignedUsers, roleId, role: lockedExisting.label };
                    }
                    await db.database.prepare('DELETE FROM roles WHERE id = ?').run(roleId);
                    await audit(db, operator, '删除角色', `角色 ${lockedExisting.label}`, { roleId, role: lockedExisting.label });
                    return { ...lockedExisting, role: lockedExisting.role ?? lockedExisting.label, status: lockedExisting.status ?? '启用' };
                });
            },
            async listPermissions() {
                return (await db.database.prepare('SELECT id FROM permissions ORDER BY id').all() as Array<{
                    id: string;
                }>).map((row) => row.id);
            }
        },
        audit: {
            async record(operator: string, action: string, target: string, payload: Record<string, unknown>) {
                await audit(db, operator, action, target, payload);
            },
            async listAuditLogs(options: AuditListOptions = { limit: 200, offset: 0 }) {
                const where: string[] = [];
                const params: Array<string | number> = [];
                if (options.from) {
                    where.push('at >= ?');
                    params.push(normalizeAuditTimeFilter(options.from, 'from'));
                }
                if (options.to) {
                    where.push('at <= ?');
                    params.push(normalizeAuditTimeFilter(options.to, 'to'));
                }
                if (options.operator) {
                    where.push('operator LIKE ?');
                    params.push(`%${options.operator}%`);
                }
                if (options.actionPrefix) {
                    const actionPatterns = new Set([`${options.actionPrefix}%`]);
                    const actionAliases = [
                        { display: '检查仓库出库文件', legacy: '预览仓库出库导入' },
                        { display: '检查销售导入文件', legacy: '预览销售导入' }
                    ];
                    for (const alias of actionAliases) {
                        if (alias.display.startsWith(options.actionPrefix)) {
                            actionPatterns.add(`${alias.legacy}%`);
                        }
                        if (alias.legacy.startsWith(options.actionPrefix)) {
                            actionPatterns.add(`${alias.display}%`);
                        }
                    }
                    where.push(`(${Array.from(actionPatterns, () => 'action LIKE ?').join(' OR ')})`);
                    params.push(...actionPatterns);
                }
                const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
                const total = Number((await db.database.prepare(`SELECT COUNT(*) AS count FROM audit_logs ${whereSql}`).get(...params) as {
                    count: number;
                }).count);
                const rows = await db.database
                    .prepare(`SELECT id, at, operator, action, target, data_json, session_jti
             FROM audit_logs
             ${whereSql}
             ORDER BY at DESC, id DESC
             LIMIT ? OFFSET ?`)
                    .all(...params, options.limit, options.offset) as AuditLogRow[];
                return { rows: rows.map(toAuditLogRecord), total };
            },
            async listLoginRecords(options = { limit: 200, offset: 0 }) {
                const sessionStartActions = "('auth.login', 'auth.login.failed', 'auth.switch-user', 'auth.exit-switch')";
                const userFilter = options.user?.trim();
                const whereSql = userFilter
                    ? `WHERE action IN ${sessionStartActions} AND (lower(operator) LIKE lower(?) OR lower(target) LIKE lower(?))`
                    : `WHERE action IN ${sessionStartActions}`;
                const filterParams = userFilter ? [`%${userFilter}%`, `%${userFilter}%`] : [];
                const total = Number((await db.database
                    .prepare(`SELECT COUNT(*) AS count FROM audit_logs ${whereSql}`)
                    .get(...filterParams) as {
                    count: number;
                }).count);
                const rows = await db.database
                    .prepare(`SELECT id, at, operator, action, target, data_json, session_jti
             FROM audit_logs
             ${whereSql}
             ORDER BY at DESC, id DESC
             LIMIT ? OFFSET ?`)
                    .all(...filterParams, options.limit, options.offset) as AuditLogRow[];
                const pageSummariesByJti = await sessionPageSummariesByJti(db, rows
                    .map((row) => row.session_jti)
                    .filter((sessionJti): sessionJti is string => Boolean(sessionJti)));
                return {
                    rows: rows.map((row): LoginRecord => {
                        const payload = jsonValue(row.data_json) as Record<string, unknown>;
                        return {
                            id: row.id,
                            at: row.at,
                            operator: row.operator,
                            action: row.action,
                            account: row.target,
                            sessionType: loginSessionType(row.action),
                            sessionTypeLabel: loginSessionTypeLabel(row.action),
                            ip: typeof payload.ip === 'string' ? payload.ip : undefined,
                            userAgent: typeof payload.userAgent === 'string' ? payload.userAgent : undefined,
                            sessionJti: row.session_jti,
                            isFailed: row.action === 'auth.login.failed',
                            isImpersonated: row.action === 'auth.switch-user' || payload.impersonation === true,
                            pageSummaries: row.session_jti ? pageSummariesByJti.get(row.session_jti) ?? [] : []
                        };
                    }),
                    total
                };
            },
            async listSessionActions(sessionJti: string) {
                const rows = await db.database
                    .prepare(`SELECT id, at, operator, action, target, data_json, session_jti
             FROM audit_logs
             WHERE session_jti = ? AND action NOT LIKE 'auth.%'
             ORDER BY at DESC, id DESC`)
                    .all(sessionJti) as AuditLogRow[];
                return rows.map(toAuditLogRecord);
            }
        }
    };
}
function loginSessionType(action: string): LoginRecord['sessionType'] {
    if (action === 'auth.login.failed') {
        return 'failed';
    }
    if (action === 'auth.switch-user') {
        return 'switch-user';
    }
    if (action === 'auth.exit-switch') {
        return 'exit-switch';
    }
    return 'normal';
}
function loginSessionTypeLabel(action: string): LoginRecord['sessionTypeLabel'] {
    if (action === 'auth.login.failed') {
        return '登录失败';
    }
    if (action === 'auth.switch-user') {
        return '切换账户';
    }
    if (action === 'auth.exit-switch') {
        return '退出切换(恢复会话)';
    }
    return '正常登录';
}
function toAuditLogRecord(row: AuditLogRow): AuditLogRecord {
    return {
        id: row.id,
        at: row.at,
        operator: row.operator,
        action: auditActionDisplayLabel(row.action),
        target: row.target,
        sessionJti: row.session_jti,
        payload: jsonValue(row.data_json) as Record<string, unknown>
    };
}
async function sessionPageSummariesByJti(db: StagingDatabase, requestedSessionJtis: string[]): Promise<Map<string, AuditPageSummary[]>> {
    const sessionJtis = Array.from(new Set(requestedSessionJtis));
    const result = new Map<string, AuditPageSummary[]>(sessionJtis.map((sessionJti) => [sessionJti, []]));
    if (sessionJtis.length === 0) return result;
    const actionCounts = await db.database
        .prepare(`SELECT session_jti, action, COUNT(*) AS count
       FROM audit_logs
       WHERE session_jti IN (${sessionJtis.map(() => '?').join(', ')}) AND action NOT LIKE 'auth.%'
       GROUP BY session_jti, action`)
        .all(...sessionJtis) as Array<{
        session_jti: string;
        action: string;
        count: number;
    }>;
    const groupedByJti = new Map<string, Map<string, AuditPageSummary>>();
    for (const row of actionCounts) {
        const page = resolveAuditActionPage(row.action);
        const key = page.pageKey ?? `label:${page.fallbackLabel}`;
        const grouped = groupedByJti.get(row.session_jti) ?? new Map<string, AuditPageSummary>();
        groupedByJti.set(row.session_jti, grouped);
        const existing = grouped.get(key);
        if (existing) {
            existing.count += Number(row.count);
        }
        else {
            grouped.set(key, { pageKey: page.pageKey, fallbackLabel: page.fallbackLabel, count: Number(row.count) });
        }
    }
    for (const sessionJti of sessionJtis) {
        result.set(sessionJti, Array.from(groupedByJti.get(sessionJti)?.values() ?? [])
            .sort((left, right) => right.count - left.count || left.fallbackLabel.localeCompare(right.fallbackLabel, 'zh-Hans-CN')));
    }
    return result;
}
