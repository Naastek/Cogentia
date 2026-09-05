import { randomUUID } from 'node:crypto';
import type { StagingDatabase } from '../db/connection.js';
import { createTableViewRepository, type StoredTableView, type TableViewRepository, type TableViewScope } from '../db/repositories/tableViewsRepository.js';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import { isUniqueViolation } from '../db/postgresErrors.js';
import { getTableViewRegistration, type TableViewFilterRule, type TableViewRegistration } from './tableViewRegistry.js';

export interface TableViewActor {
  userId: string;
  name: string;
  roleId: string;
  roleIds?: readonly string[];
  /** Trusted server policy only. Never populate this from a request body. */
  roleDefaultPriority?: readonly string[];
  permissions: readonly string[];
}

export interface TableViewLayout extends Record<string, unknown> {
  columnOrder: string[];
  columnWidths?: Record<string, number>;
  hiddenColumnKeys?: string[];
  frozenColumns?: Array<{ key: string; side: 'left' | 'right' }>;
  pinnedColumns?: string[];
  sorts: Array<{ field: string; direction: 'asc' | 'desc' }>;
}

export interface TableViewRecord {
  viewId: string;
  tableKey: string;
  scope: TableViewScope;
  name: string;
  layout: TableViewLayout;
  filters: Record<string, unknown>;
  version: number;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TableViewListResult {
  tableKey: string;
  pageKey: string;
  views: TableViewRecord[];
  preferredViewId: string | null;
  preferredSource: 'personal' | 'role' | 'system' | 'legacy' | 'code';
}

export class TableViewError extends Error {
  constructor(
    public readonly statusCode: 400 | 403 | 404 | 409,
    public readonly code: string,
    public readonly publicMessage: string
  ) {
    super(code);
    this.name = 'TableViewError';
  }
}

interface TableViewAudit {
  (operator: string, action: string, target: string, payload: Record<string, unknown>): Promise<void>;
}

function fail(code: string, publicMessage: string, statusCode: 400 | 403 | 404 | 409 = 400): never {
  throw new TableViewError(statusCode, code, publicMessage);
}

function registeredTable(tableKeyInput: unknown, actor: TableViewActor) {
  const tableKey = typeof tableKeyInput === 'string' ? tableKeyInput.trim() : '';
  const registration = getTableViewRegistration(tableKey);
  if (!registration) fail('TABLE_VIEW_TABLE_NOT_REGISTERED', '该表格尚未开放具名视图。', 404);
  if (!actor.permissions.includes(registration.requiredPermission) && !registration.requiredAnyPermissions?.some((permission) => actor.permissions.includes(permission))) {
    fail('TABLE_VIEW_PERMISSION_DENIED', '当前账号无权访问该表格视图。', 403);
  }
  return { tableKey, registration };
}

function authorizedColumnKeys(registration: TableViewRegistration, permissions: readonly string[]) {
  return new Set(Object.entries(registration.columns)
    .filter(([, rule]) => (!rule.requiredPermission || permissions.includes(rule.requiredPermission)) && (!rule.requiredAnyPermissions || rule.requiredAnyPermissions.some((permission) => permissions.includes(permission))))
    .map(([key]) => key));
}

function patternAllowsColumn(registration: TableViewRegistration, permissions: readonly string[], key: string) {
  return Boolean(registration.columnPatterns?.some((rule) => rule.pattern.test(key) && (!rule.requiredPermission || permissions.includes(rule.requiredPermission))));
}

function patternKnowsColumn(registration: TableViewRegistration, key: string) {
  return Boolean(registration.columnPatterns?.some((rule) => rule.pattern.test(key)));
}

function stringArray(input: unknown, max = 1024) {
  if (!Array.isArray(input) || input.length > max || input.some((item) => typeof item !== 'string' || !item.trim() || item.length > 160)) {
    fail('INVALID_TABLE_VIEW_LAYOUT', '视图列设置格式无效。');
  }
  return [...new Set(input.map((item) => item.trim()))];
}

function normalizeLayout(input: unknown, registration: TableViewRegistration, permissions: readonly string[], sanitize = false): TableViewLayout {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_TABLE_VIEW_LAYOUT', '视图布局格式无效。');
  const value = input as Record<string, unknown>;
  const allowed = authorizedColumnKeys(registration, permissions);
  const allKnown = new Set(Object.keys(registration.columns));
  const accept = (key: string) => sanitize
    ? allowed.has(key) || patternAllowsColumn(registration, permissions, key)
    : (allKnown.has(key) || patternKnowsColumn(registration, key)) && (allowed.has(key) || patternAllowsColumn(registration, permissions, key));
  const check = (keys: string[]) => {
    if (!sanitize && keys.some((key) => !accept(key))) fail('TABLE_VIEW_COLUMN_FORBIDDEN', '视图包含未授权或不属于该表格的列。', 403);
    return keys.filter(accept);
  };
  const columnOrder = check(stringArray(value.columnOrder));
  const hiddenColumnKeys = value.hiddenColumnKeys === undefined ? undefined : check(stringArray(value.hiddenColumnKeys));
  const pinnedColumns = value.pinnedColumns === undefined ? undefined : check(stringArray(value.pinnedColumns));
  let columnWidths: Record<string, number> | undefined;
  if (value.columnWidths !== undefined) {
    if (!value.columnWidths || typeof value.columnWidths !== 'object' || Array.isArray(value.columnWidths)) fail('INVALID_TABLE_VIEW_LAYOUT', '视图列宽格式无效。');
    const entries = Object.entries(value.columnWidths as Record<string, unknown>);
    if (entries.length > 1024) fail('INVALID_TABLE_VIEW_LAYOUT', '视图列宽数量超出限制。');
    if (!sanitize && entries.some(([key]) => !accept(key))) fail('TABLE_VIEW_COLUMN_FORBIDDEN', '视图包含未授权或不属于该表格的列。', 403);
    if (entries.some(([, width]) => typeof width !== 'number' || !Number.isFinite(width) || width < 48 || width > 1200)) fail('INVALID_TABLE_VIEW_LAYOUT', '视图列宽格式无效。');
    columnWidths = Object.fromEntries(entries.filter(([key]) => accept(key))) as Record<string, number>;
  }
  const frozenInput = value.frozenColumns ?? [];
  if (!Array.isArray(frozenInput) || frozenInput.length > 1024) fail('INVALID_TABLE_VIEW_LAYOUT', '视图固定列格式无效。');
  const frozenColumns = frozenInput.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail('INVALID_TABLE_VIEW_LAYOUT', '视图固定列格式无效。');
    const key = (item as Record<string, unknown>).key;
    const side = (item as Record<string, unknown>).side;
    if (typeof key !== 'string' || (side !== 'left' && side !== 'right')) fail('INVALID_TABLE_VIEW_LAYOUT', '视图固定列格式无效。');
    return { key, side: side as 'left' | 'right' };
  });
  if (!sanitize && frozenColumns.some(({ key }) => !accept(key))) fail('TABLE_VIEW_COLUMN_FORBIDDEN', '视图包含未授权或不属于该表格的列。', 403);
  const sortsInput = value.sorts ?? [];
  if (!Array.isArray(sortsInput) || sortsInput.length > 16) fail('INVALID_TABLE_VIEW_LAYOUT', '视图排序格式无效。');
  const sorts = sortsInput.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail('INVALID_TABLE_VIEW_LAYOUT', '视图排序格式无效。');
    const field = (item as Record<string, unknown>).field;
    const direction = (item as Record<string, unknown>).direction;
    if (typeof field !== 'string' || (direction !== 'asc' && direction !== 'desc')) fail('INVALID_TABLE_VIEW_LAYOUT', '视图排序格式无效。');
    return { field, direction: direction as 'asc' | 'desc' };
  });
  if (!sanitize && sorts.some(({ field }) => !accept(field))) fail('TABLE_VIEW_COLUMN_FORBIDDEN', '视图包含未授权或不属于该表格的列。', 403);
  return {
    columnOrder,
    ...(columnWidths === undefined ? {} : { columnWidths }),
    ...(hiddenColumnKeys === undefined ? {} : { hiddenColumnKeys }),
    frozenColumns: frozenColumns.filter(({ key }) => accept(key)),
    ...(pinnedColumns === undefined ? {} : { pinnedColumns }),
    sorts: sorts.filter(({ field }) => accept(field))
  };
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function normalizedFilterValue(value: unknown, rule: TableViewFilterRule): unknown {
  if (rule.type === 'boolean') {
    if (typeof value !== 'boolean') fail('INVALID_TABLE_VIEW_FILTER', '视图筛选值格式无效。');
    return value;
  }
  if (rule.type === 'date') {
    const parsed = typeof value === 'string' && datePattern.test(value) ? new Date(`${value}T00:00:00Z`) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail('INVALID_TABLE_VIEW_FILTER', '视图日期筛选格式无效。');
    return value;
  }
  if (rule.type === 'dateRange') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_TABLE_VIEW_FILTER', '视图日期范围格式无效。');
    const range = value as Record<string, unknown>;
    if (Object.keys(range).some((key) => key !== 'from' && key !== 'to')) fail('INVALID_TABLE_VIEW_FILTER', '视图日期范围格式无效。');
    const validateDate = (candidate: unknown) => candidate === '' || typeof candidate === 'string' && datePattern.test(candidate)
      && !Number.isNaN(new Date(`${candidate}T00:00:00Z`).getTime())
      && new Date(`${candidate}T00:00:00Z`).toISOString().slice(0, 10) === candidate;
    if (!validateDate(range.from) || !validateDate(range.to)) fail('INVALID_TABLE_VIEW_FILTER', '视图日期范围格式无效。');
    return { from: range.from, to: range.to };
  }
  if (rule.type === 'month') {
    if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) fail('INVALID_TABLE_VIEW_FILTER', '视图月份筛选格式无效。');
    return value;
  }
  if (rule.type === 'enum') {
    if (rule.multiple) {
      if (!Array.isArray(value) || value.length > 100 || value.some((item) => typeof item !== 'string' || !rule.values.includes(item))) fail('INVALID_TABLE_VIEW_FILTER', '视图筛选值不在允许范围内。');
      return [...new Set(value)];
    }
    if (typeof value !== 'string' || (value === '' ? !rule.allowEmpty : !rule.values.includes(value))) fail('INVALID_TABLE_VIEW_FILTER', '视图筛选值不在允许范围内。');
    return value;
  }
  if (rule.type === 'search') {
    if (typeof value !== 'string' || value.trim().length > (rule.maxLength ?? 120)) fail('INVALID_TABLE_VIEW_FILTER', '视图搜索条件格式无效。');
    return value.trim();
  }
  if (rule.type === 'strings') {
    const maxLength = rule.maxLength ?? 80;
    if (!Array.isArray(value) || value.length > 100 || value.some((item) => typeof item !== 'string' || !item.trim() || item.trim().length > maxLength)) fail('INVALID_TABLE_VIEW_FILTER', '视图筛选文本格式无效。');
    return [...new Set(value.map((item) => item.trim()))];
  }
  const validId = (item: unknown) => typeof item === 'string' && (idPattern.test(item) || rule.allowValues?.includes(item));
  if (rule.multiple) {
    if (!Array.isArray(value) || value.length > 100 || value.some((item) => !validId(item))) fail('INVALID_TABLE_VIEW_FILTER', '视图筛选标识格式无效。');
    return [...new Set(value)];
  }
  if (!validId(value)) fail('INVALID_TABLE_VIEW_FILTER', '视图筛选标识格式无效。');
  return value;
}

function normalizeFilters(input: unknown, registration: TableViewRegistration, permissions: readonly string[], sanitize = false) {
  if (input === undefined) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_TABLE_VIEW_FILTER', '视图筛选格式无效。');
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > 32) fail('TABLE_VIEW_FILTER_FORBIDDEN', '视图筛选条件数量超出限制。', 403);
  const allowedEntries = entries.filter(([key]) => {
    const rule = registration.filters[key];
    const allowed = Boolean(rule && (!rule.requiredPermission || permissions.includes(rule.requiredPermission)));
    if (!sanitize && !allowed) fail('TABLE_VIEW_FILTER_FORBIDDEN', '视图包含未授权或不属于该表格的筛选条件。', 403);
    return allowed;
  });
  return Object.fromEntries(allowedEntries.filter(([, value]) => value !== null && value !== undefined).map(([key, value]) => [key, normalizedFilterValue(value, registration.filters[key]!)]));
}

function name(input: unknown) {
  const value = typeof input === 'string' ? input.trim() : '';
  if (!value || value.length > 60) fail('INVALID_TABLE_VIEW_NAME', '视图名称需为 1 至 60 个字符。');
  return value;
}

function version(input: unknown) {
  const parsed = typeof input === 'string' && /^\d+$/.test(input) ? Number(input) : input;
  if (!Number.isInteger(parsed) || Number(parsed) < 1) fail('TABLE_VIEW_VERSION_REQUIRED', '请使用最新视图版本后再保存。', 409);
  return Number(parsed);
}

function roleIds(actor: TableViewActor) {
  return [...new Set((actor.roleIds?.length ? actor.roleIds : [actor.roleId]).filter(Boolean))];
}

function canManage(view: StoredTableView, actor: TableViewActor) {
  if (view.scope === 'personal') return view.ownerId === actor.userId;
  if (view.scope === 'system') return actor.roleId === 'system_admin';
  return actor.roleId === 'system_admin' || actor.permissions.includes('role.manage');
}

function canRead(view: StoredTableView, actor: TableViewActor) {
  return view.scope === 'system' || view.scope === 'personal' && view.ownerId === actor.userId || view.scope === 'role' && roleIds(actor).includes(view.ownerId);
}

function resolveScope(input: unknown, ownerIdInput: unknown, actor: TableViewActor) {
  const scope: TableViewScope = input === 'role' || input === 'system' ? input : 'personal';
  if (scope === 'personal') return { scope, ownerId: actor.userId };
  if (scope === 'system') {
    if (actor.roleId !== 'system_admin') fail('TABLE_VIEW_SCOPE_FORBIDDEN', '只有系统管理员可以创建系统共享视图。', 403);
    return { scope, ownerId: '' };
  }
  if (actor.roleId !== 'system_admin' && !actor.permissions.includes('role.manage')) fail('TABLE_VIEW_SCOPE_FORBIDDEN', '当前账号无权创建角色共享视图。', 403);
  const ownerId = typeof ownerIdInput === 'string' ? ownerIdInput.trim() : '';
  if (!ownerId || !idPattern.test(ownerId)) fail('INVALID_TABLE_VIEW_ROLE', '请选择有效的共享角色。');
  return { scope, ownerId };
}

function visibleView(view: StoredTableView, registration: TableViewRegistration, actor: TableViewActor): TableViewRecord {
  return {
    viewId: view.viewId,
    tableKey: view.tableKey,
    scope: view.scope,
    name: view.name,
    layout: normalizeLayout(view.layout, registration, actor.permissions, true),
    filters: normalizeFilters(view.filters, registration, actor.permissions, true),
    version: view.version,
    isDefault: view.isDefault,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt
  };
}

function canUseBuiltIn(registration: TableViewRegistration, viewId: string, permissions: readonly string[]) {
  if (!registration.builtInViewIds?.includes(viewId)) return false;
  const rule = registration.builtInViewRules?.[viewId];
  return !rule || (!rule.requiredPermission || permissions.includes(rule.requiredPermission))
    && (!rule.requiredAnyPermissions || rule.requiredAnyPermissions.some((permission) => permissions.includes(permission)));
}

function preferredSharedView(views: readonly StoredTableView[], actor: TableViewActor) {
  const systemDefault = views.find((view) => view.scope === 'system' && view.isDefault);
  const roles = roleIds(actor);
  const priority = actor.roleDefaultPriority?.filter((roleId) => roles.includes(roleId));
  if (roles.length === 1) return views.find((view) => view.scope === 'role' && view.ownerId === roles[0] && view.isDefault) ?? systemDefault;
  if (priority?.length) {
    for (const roleId of priority) {
      const match = views.find((view) => view.scope === 'role' && view.ownerId === roleId && view.isDefault);
      if (match) return match;
    }
  }
  return systemDefault;
}

export function createTableViewWorkflow(dependencies: { repository: TableViewRepository; audit: TableViewAudit }) {
  const { repository, audit } = dependencies;
  async function available(tableKeyInput: unknown, actor: TableViewActor): Promise<TableViewListResult> {
    const { tableKey, registration } = registeredTable(tableKeyInput, actor);
    const roles = roleIds(actor);
    const [views, personalDefault, hasLegacyPersonal] = await Promise.all([
      repository.listAvailable(actor.userId, roles, tableKey),
      repository.getPersonalDefault(actor.userId, tableKey),
      repository.hasLegacyPersonalPreference(actor.userId, tableKey)
    ]);
    const selected = personalDefault?.kind === 'saved' ? views.find((view) => view.viewId === personalDefault.viewId) : undefined;
    const selectedBuiltInId = personalDefault?.kind === 'built-in' && canUseBuiltIn(registration, personalDefault.viewId, actor.permissions) ? personalDefault.viewId : null;
    const sharedDefault = !selected && !selectedBuiltInId && !hasLegacyPersonal ? preferredSharedView(views, actor) : undefined;
    return {
      tableKey,
      pageKey: registration.pageKey,
      views: views.map((view) => visibleView(view, registration, actor)),
      preferredViewId: selected?.viewId ?? selectedBuiltInId ?? sharedDefault?.viewId ?? null,
      preferredSource: selected || selectedBuiltInId ? 'personal' : hasLegacyPersonal ? 'legacy' : sharedDefault?.scope === 'role' ? 'role' : sharedDefault ? 'system' : 'code'
    };
  }

  async function create(tableKeyInput: unknown, input: Record<string, unknown>, actor: TableViewActor) {
    const { tableKey, registration } = registeredTable(tableKeyInput, actor);
    const scope = resolveScope(input.scope, input.ownerId, actor);
    const now = new Date().toISOString();
    if (input.viewId !== undefined) fail('INVALID_TABLE_VIEW_ID', '视图标识由系统生成。');
    const view: StoredTableView = {
      viewId: `view_${randomUUID()}`,
      tableKey,
      ...scope,
      name: name(input.name),
      layout: normalizeLayout(input.layout, registration, actor.permissions),
      filters: normalizeFilters(input.filters, registration, actor.permissions),
      version: 1,
      isDefault: input.isDefault === true,
      createdBy: actor.userId,
      updatedBy: actor.userId,
      createdAt: now,
      updatedAt: now
    };
    await repository.transaction(async (transaction) => {
      if (scope.scope === 'role' && !await repository.roleExists(scope.ownerId, transaction)) fail('INVALID_TABLE_VIEW_ROLE', '共享角色不存在。');
      if (view.isDefault) await repository.clearScopeDefault(tableKey, view.scope, view.ownerId, view.viewId, transaction);
      try { await repository.insert(view, transaction); }
      catch (error) {
        if (isUniqueViolation(error)) fail('TABLE_VIEW_CONFLICT', '同名视图或视图标识已存在，请更换后重试。', 409);
        throw error;
      }
      if (view.scope === 'personal' && view.isDefault) await repository.setPersonalDefault(actor.userId, tableKey, view.viewId, transaction);
      await audit(actor.name, '创建表格视图', `${tableKey}/${view.viewId}`, { tableKey, viewId: view.viewId, scope: view.scope, filterKeys: Object.keys(view.filters), columnCount: (view.layout as TableViewLayout).columnOrder.length });
    });
    return visibleView(view, registration, actor);
  }

  async function update(tableKeyInput: unknown, viewId: string, input: Record<string, unknown>, actor: TableViewActor) {
    const { tableKey, registration } = registeredTable(tableKeyInput, actor);
    const expectedVersion = version(input.version);
    return repository.transaction(async (transaction) => {
      const existing = await repository.findById(viewId, transaction);
      if (!existing || existing.tableKey !== tableKey) fail('TABLE_VIEW_NOT_FOUND', '视图不存在或当前账号无权访问。', 404);
      if (!canManage(existing, actor)) fail('TABLE_VIEW_NOT_FOUND', '视图不存在或当前账号无权访问。', 404);
      const next: StoredTableView = {
        ...existing,
        name: input.name === undefined ? existing.name : name(input.name),
        layout: input.layout === undefined ? existing.layout : normalizeLayout(input.layout, registration, actor.permissions),
        filters: input.filters === undefined ? existing.filters : normalizeFilters(input.filters, registration, actor.permissions),
        isDefault: input.isDefault === undefined ? existing.isDefault : input.isDefault === true,
        updatedBy: actor.userId,
        updatedAt: new Date().toISOString(),
        version: existing.version + 1
      };
      if (next.isDefault) await repository.clearScopeDefault(tableKey, next.scope, next.ownerId, next.viewId, transaction);
      let saved: boolean;
      try { saved = await repository.update(next, expectedVersion, transaction); }
      catch (error) {
        if (isUniqueViolation(error)) fail('TABLE_VIEW_CONFLICT', '同名视图已存在，请更换名称。', 409);
        throw error;
      }
      if (!saved) fail('TABLE_VIEW_VERSION_CONFLICT', '该视图已被更新，请刷新后重试。', 409);
      if (next.scope === 'personal' && next.isDefault) await repository.setPersonalDefault(actor.userId, tableKey, next.viewId, transaction);
      if (next.scope === 'personal' && existing.isDefault && !next.isDefault) {
        await repository.clearPersonalDefaultIfView(actor.userId, tableKey, next.viewId, transaction);
      }
      await audit(actor.name, '更新表格视图', `${tableKey}/${viewId}`, { tableKey, viewId, scope: next.scope, filterKeys: Object.keys(next.filters), columnCount: (next.layout as TableViewLayout).columnOrder.length, fromVersion: expectedVersion, toVersion: next.version });
      return visibleView(next, registration, actor);
    });
  }

  async function remove(tableKeyInput: unknown, viewId: string, expectedVersionInput: unknown, actor: TableViewActor) {
    const { tableKey } = registeredTable(tableKeyInput, actor);
    const expectedVersion = version(expectedVersionInput);
    return repository.transaction(async (transaction) => {
      const existing = await repository.findById(viewId, transaction);
      if (!existing || existing.tableKey !== tableKey || !canManage(existing, actor)) fail('TABLE_VIEW_NOT_FOUND', '视图不存在或当前账号无权访问。', 404);
      if (!await repository.delete(viewId, expectedVersion, transaction)) fail('TABLE_VIEW_VERSION_CONFLICT', '该视图已被更新，请刷新后重试。', 409);
      await audit(actor.name, '删除表格视图', `${tableKey}/${viewId}`, { tableKey, viewId, scope: existing.scope, version: expectedVersion });
      return { deleted: true as const, viewId };
    });
  }

  async function setPreferred(tableKeyInput: unknown, viewIdInput: unknown, actor: TableViewActor) {
    const { tableKey, registration } = registeredTable(tableKeyInput, actor);
    if (viewIdInput === null || viewIdInput === '') {
      await repository.transaction(async (transaction) => {
        await repository.clearPersonalDefault(actor.userId, tableKey, transaction);
        await audit(actor.name, '清除表格首选视图', tableKey, { tableKey });
      });
      return available(tableKey, actor);
    }
    if (typeof viewIdInput !== 'string') fail('INVALID_TABLE_VIEW_ID', '请选择有效的视图。');
    const knownBuiltIn = registration.builtInViewIds?.includes(viewIdInput) === true;
    if (knownBuiltIn && !canUseBuiltIn(registration, viewIdInput, actor.permissions)) fail('TABLE_VIEW_PERMISSION_DENIED', '当前账号无权使用该内置视图。', 403);
    const builtIn = knownBuiltIn;
    await repository.transaction(async (transaction) => {
      const savedView = builtIn ? undefined : await repository.findById(viewIdInput, transaction);
      if (!builtIn && (!savedView || savedView.tableKey !== tableKey || !canRead(savedView, actor))) fail('TABLE_VIEW_NOT_FOUND', '视图不存在或当前账号无权访问。', 404);
      if (savedView) await repository.setPersonalDefault(actor.userId, tableKey, viewIdInput, transaction);
      else await repository.setCodeDefault(actor.userId, tableKey, viewIdInput, transaction);
      await audit(actor.name, '设置表格首选视图', `${tableKey}/${viewIdInput}`, { tableKey, viewId: viewIdInput });
    });
    return available(tableKey, actor);
  }

  return { available, create, update, remove, setPreferred };
}

export function createTableViewService(database: StagingDatabase) {
  return createTableViewWorkflow({
    repository: createTableViewRepository(database),
    audit: (operator, action, target, payload) => insertAuditLog(database, operator, action, target, payload)
  });
}

export type TableViewService = ReturnType<typeof createTableViewService>;
