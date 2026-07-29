import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { readSheet, type Schema } from 'read-excel-file/browser';
import { createPortal } from 'react-dom';
import writeExcelFile from 'write-excel-file/browser';
import { Ban, CheckCircle2, Copy, Eye, KeyRound, Laptop, Moon, MoreHorizontal, PencilLine, ShieldCheck, Sun, Trash2, UserCircle, UsersRound } from 'lucide-react';
import {
  AppShell,
  Combobox,
  ConfirmDialog,
  DataTable,
  DatePicker,
  DateText,
  DetailDrawer,
  EmptyState,
  ErrorState,
  KpiCard,
  InfoTooltip,
  LoadingSkeleton,
  Modal,
  NoPermissionState,
  PageHeader,
  Select,
  showToast,
  StatusBadge,
  Tabs
} from '@ds';
import type { Column, SortState } from '@ds/components';
import { getRuntimeUser, hasAnyPermission, setRuntimeUser, usePermission, type RuntimeUser } from '@lib/permission';
import { useMonthCloseLock } from '@lib/month-close';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import {
  createMonthCloseBatch,
  createPerformanceAttribution,
  lockMonthClose
} from '../../api/services/trialWorkflows';
import {
  createAccountRole,
  createAccountUser,
  deleteAccountRole,
  deleteAccountUser,
  defaultRoleCode,
  normalizeRoleCode,
  listAccountRoles,
  listAccountUsers,
  listPermissions,
  updateAccountRole,
  updateAccountUser,
  type AccountUserDto,
  type AccountRoleDto,
  type OwnerOption
} from '../../api/services/users';
import { getAuthenticatedUser } from '../../api/services/auth';
import {
  createPlatformShop,
  createPlatformShopAlias,
  deletePlatformShop,
  deletePlatformShopAlias,
  listPlatformShopAliases,
  listPlatformShopOwnerOptions,
  listPlatformShops,
  updatePlatformShop,
  updatePlatformShopSettlementType,
  type PlatformShopAliasRecord,
  type PlatformShopRecord,
  type PlatformShopType
} from '../../api/services/platformShops';
import {
  archiveWarehouse,
  confirmInventorySnapshot,
  createWarehouse,
  listInventorySnapshots,
  listWarehouseProducts,
  listWarehouses,
  previewInventorySnapshot,
  updateWarehouse,
  type WarehouseInput,
  type WarehouseProductRecord,
  type WarehouseRecord
} from '../../api/services/inventory';
import {
  createGoods,
  createSalesUnit,
  confirmSalesUnitWarehouseCodes,
  deleteGoods,
  deleteSalesUnit,
  emptyProductCatalog,
  exportSalesUnitWarehouseCodes,
  listProductCatalogOptions,
  listProductReadiness,
  listProducts,
  listGoods,
  listSalesUnits,
  previewSalesUnitWarehouseCodes,
  updateGoods,
  updateSalesUnit,
  type ProductCatalogDictionaries,
  type ProductListRecord,
  type ProductReadinessRecord,
  type ProductTableRow,
  type SalesUnitWarehouseCodeInputRow,
  type SalesUnitWarehouseCodePreview,
  type SalesUnitWarehouseCodePreviewRow
} from '../../api/services/products';
import type { CurrentUserDto, PermissionDto } from '../../api/types';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { navPageKey, roleManagementPageKey } from '@ds/layout/Sidebar';
import { displayRoleLabel } from '@lib/displayRoleLabel';
import { normalizeProductCodeInput } from '@lib/productCodeValidation';
import { DealerPricePanel, normalizedQuantityValue, OwnerSelect, ownerSubmitValue, QuantityStepper, skuOwnerOptions } from '@bc';
import './CorePages.css';

export type CoreRow = Record<string, string | number | boolean | string[] | null>;
type GoodsDetailTab = 'overview' | 'components' | 'packaging' | 'channel-listings' | 'audit-log';
type GoodsComponentForm = {
  id: string;
  productId: string;
  productInput: string;
  quantity: string;
};
type InitialPasswordCopyState = {
  loginAccount: string;
  initialPassword: string;
  copied: boolean;
};
type PrearmedClipboardWrite = {
  complete: (text: string) => Promise<boolean>;
  cancel: () => void;
};
type UserActionMenuState = {
  userId: string;
  left: number;
  top: number;
};
type RoleActionMenuState = {
  roleId: string;
  left: number;
  top: number;
};
type ShopActionMenuState = {
  shopId: string;
  left: number;
  top: number;
};
type AccountThemePreference = 'light' | 'dark' | 'system';
type AccountDensityPreference = 'compact' | 'standard' | 'comfortable';
type AccountPreferences = {
  theme: AccountThemePreference;
  density: AccountDensityPreference;
  reduceMotion: boolean;
};
type LoadErrorState = { message: string; code?: string } | null;
const defaultAccountPreferences: AccountPreferences = {
  theme: 'system',
  density: 'standard',
  reduceMotion: false
};

const goodsDetailTabs: Array<{ key: GoodsDetailTab; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'components', label: '组成结构' },
  { key: 'packaging', label: '包装条码' },
  { key: 'channel-listings', label: '渠道发布' },
  { key: 'audit-log', label: '变更记录' }
];

const warehouseCodeHeaders = ['商品名称', '编码', '所在仓库'] as const;
const warehouseCodeColumns = [{ width: 24 }, { width: 18 }, { width: 18 }];
type WarehouseCodeHeader = (typeof warehouseCodeHeaders)[number];
type WarehouseCodeSheetRow = {
  productName?: string | null;
  shippingCode?: string | null;
  warehouseName?: string | null;
};
const warehouseCodeImportSchema: Schema<WarehouseCodeSheetRow, WarehouseCodeHeader> = {
  productName: { column: '商品名称', type: String },
  shippingCode: { column: '编码', type: String },
  warehouseName: { column: '所在仓库', type: String }
};

const accessLogRows: CoreRow[] = [];
const apiKeyRows: CoreRow[] = [];
const apiScopeRows: CoreRow[] = [];
const attributionRows: CoreRow[] = [];
const commissionRuleRows: CoreRow[] = [];
const correctionBatchRows: CoreRow[] = [];
const expressCorrectionRows: CoreRow[] = [];
const personalPerformanceRows: CoreRow[] = [];
const refundCorrectionRows: CoreRow[] = [];
const roleRows: CoreRow[] = [];
const salesCorrectionRows: CoreRow[] = [];
const settlementRows: CoreRow[] = [];
const userRows: CoreRow[] = [];

function noop() {
  return undefined;
}

function todayDateInputValue(date = new Date()) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 10);
}

function queryState() {
  return new URLSearchParams(window.location.search).get('state');
}

function CoreShell({ route, children }: { route: RouteDefinition; children: React.ReactNode }) {
  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters}>
      {children}
    </AppShell>
  );
}

function CoreStatePage({ route }: { route: RouteDefinition }) {
  const state = queryState();
  if (state === 'loading') {
    return (
      <CoreShell route={route}>
        <div className="core-page">
          <span className="ds-chip">{route.title} 加载中</span>
          <LoadingSkeleton rows={2} variant="detail" />
          <LoadingSkeleton rows={8} variant="table" />
        </div>
      </CoreShell>
    );
  }
  if (state === 'empty') {
    return (
      <CoreShell route={route}>
        <EmptyState description="当前筛选没有命中记录。" title={`暂无 ${route.title} 数据`} />
      </CoreShell>
    );
  }
  if (state === 'error') {
    return (
      <CoreShell route={route}>
        <ErrorState description={`${route.title} 数据加载失败`} errorCode={`${route.id.toUpperCase()}_ERROR`} onRetry={noop} />
      </CoreShell>
    );
  }
  if (state === 'no-permission') {
    return (
      <CoreShell route={route}>
        <NoPermissionState description="当前角色不能进入该页面" requiredPermission={route.permission} />
      </CoreShell>
    );
  }
  return null;
}

function PageFrame({ route, description, children }: { route: RouteDefinition; description: string; children: React.ReactNode }) {
  const statePage = CoreStatePage({ route });
  if (statePage) {
    return statePage;
  }
  return (
    <CoreShell route={route}>
      <div className="core-page">
        <PageHeader description={description} title={route.title} />
        {children}
      </div>
    </CoreShell>
  );
}

function Section({ title, description, action, children }: { title: string; description?: string; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="core-page__panel">
      <div className="core-page__section-header">
        <div className="ds-heading-with-help">
          <h2>{title}</h2>
          {description ? <InfoTooltip content={description} label={`${title}说明`} /> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function boolBadge(value: unknown) {
  return <StatusBadge label={value ? '允许' : '隐藏'} status={value ? '启用' : '停用'} size="sm" />;
}

function statusFor(row: CoreRow) {
  const status = String(row.status ?? '');
  if (status.includes('异常') || status.includes('冲突') || status.includes('失败')) {
    return 'danger' as const;
  }
  if (status.includes('预警') || status.includes('复核')) {
    return 'warning' as const;
  }
  if (status.includes('锁账')) {
    return 'locked' as const;
  }
  if (status.includes('确认')) {
    return 'pending' as const;
  }
  return 'active' as const;
}

function table(preferenceKey: string, rows: CoreRow[], columns: Column<CoreRow>[]) {
  const sortableColumns = columns.map((column) => ({ ...column, sortable: column.sortable ?? !column.render }));
  return <DataTable columns={sortableColumns} density="compact" preferenceKey={preferenceKey} rowKey="id" rowStatus={statusFor} rows={rows} toolbar={{ densityToggle: true }} />;
}

const statusColumn: Column<CoreRow> = { key: 'status', title: '状态', type: 'status', width: 112 };
const createdAtColumn: Column<CoreRow> = {
  key: 'createdAt',
  render: (row) => <DateText format="datetime" value={typeof row.createdAt === 'string' ? row.createdAt : null} />,
  sortable: true,
  title: '添加时间',
  width: 152
};

function accountUsersToRows(users: AccountUserDto[]): CoreRow[] {
  return users.map((user) => ({
    id: user.id,
    name: user.name,
    loginAccount: user.loginAccount ?? user.email ?? '',
    passwordSet: Boolean(user.passwordSet),
    passwordResetRequired: Boolean(user.passwordResetRequired),
    role: user.role,
    roleId: user.roleId ?? '',
    status: user.status
  }));
}

function formatInitialPasswordCredential(credential: InitialPasswordCopyState) {
  return `登录账号: ${credential.loginAccount}\n初始密码: ${credential.initialPassword}`;
}

function copyTextWithSelectionFallback(text: string) {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function' || !document.body) {
    return false;
  }
  const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const selection = document.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_item, index) => selection.getRangeAt(index).cloneRange()) : [];
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  textarea.focus({ preventScroll: true });
  textarea.select();
  try {
    return document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
    if (selection) {
      selection.removeAllRanges();
      ranges.forEach((range) => selection.addRange(range));
    }
    activeElement?.focus({ preventScroll: true });
  }
}

function prearmClipboardWrite(): PrearmedClipboardWrite | null {
  const clipboard = navigator.clipboard as (Clipboard & { write?: (items: ClipboardItem[]) => Promise<void> }) | undefined;
  if (typeof clipboard?.write !== 'function' || typeof globalThis.ClipboardItem !== 'function') {
    return null;
  }
  let resolvePayload: ((payload: Blob) => void) | undefined;
  let rejectPayload: ((error: Error) => void) | undefined;
  let settled = false;
  const payload = new Promise<Blob>((resolve, reject) => {
    resolvePayload = resolve;
    rejectPayload = reject;
  });
  let writeResult: Promise<boolean>;
  try {
    writeResult = clipboard.write([new globalThis.ClipboardItem({ 'text/plain': payload })]).then(
      () => true,
      () => false
    );
  } catch {
    return null;
  }
  return {
    complete(text: string) {
      if (!settled) {
        settled = true;
        resolvePayload?.(new Blob([text], { type: 'text/plain' }));
      }
      return writeResult;
    },
    cancel() {
      if (!settled) {
        settled = true;
        rejectPayload?.(new Error('clipboard write cancelled'));
      }
      void writeResult;
    }
  };
}

async function writeClipboardText(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection-based copy path for browsers that require a user activation window.
  }
  return copyTextWithSelectionFallback(text);
}

function generateNumericInitialPassword() {
  const passwordLength = 16;
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.getRandomValues) {
    const values = new Uint32Array(passwordLength);
    cryptoApi.getRandomValues(values);
    return Array.from(values, (value) => String(value % 10)).join('');
  }
  return Array.from({ length: passwordLength }, () => String(Math.floor(Math.random() * 10))).join('');
}

function accountPreferencesStorageKey(userId: string) {
  return `cogentia:user-preferences:${userId}`;
}

function parseAccountPreferences(value: string | null): AccountPreferences {
  if (!value) {
    return defaultAccountPreferences;
  }
  try {
    const parsed = JSON.parse(value) as Partial<AccountPreferences>;
    return {
      theme: parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system' ? parsed.theme : defaultAccountPreferences.theme,
      density: parsed.density === 'compact' || parsed.density === 'standard' || parsed.density === 'comfortable' ? parsed.density : defaultAccountPreferences.density,
      reduceMotion: Boolean(parsed.reduceMotion)
    };
  } catch {
    return defaultAccountPreferences;
  }
}

function resolvedTheme(theme: AccountThemePreference) {
  if (theme !== 'system') {
    return theme;
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyAccountPreferences(preferences: AccountPreferences) {
  document.documentElement.dataset.theme = resolvedTheme(preferences.theme);
  document.documentElement.dataset.density = preferences.density;
  document.documentElement.dataset.reduceMotion = preferences.reduceMotion ? 'true' : 'false';
}

function loadAccountPreferences(userId: string): AccountPreferences {
  try {
    const storage = window.localStorage as Storage | undefined;
    if (typeof storage?.getItem !== 'function') {
      return defaultAccountPreferences;
    }
    return parseAccountPreferences(storage.getItem(accountPreferencesStorageKey(userId)));
  } catch {
    return defaultAccountPreferences;
  }
}

function saveAccountPreferences(userId: string, preferences: AccountPreferences) {
  try {
    const storage = window.localStorage as Storage | undefined;
    if (typeof storage?.setItem === 'function') {
      storage.setItem(accountPreferencesStorageKey(userId), JSON.stringify(preferences));
    }
  } catch {
    // Preference persistence is optional; the page should remain usable when storage is blocked.
  }
}

function accountRolesToRows(roles: AccountRoleDto[]): CoreRow[] {
  return roles.map((role) => ({
    id: role.id,
    role: role.role,
    label: role.label ?? role.role,
    code: normalizeRoleCode(role.code, defaultRoleCode(role.role, role.id)),
    name: role.name ?? role.role,
    permissions: (role.permissions ?? []).join(','),
    visiblePages: role.visiblePages ?? null,
    users: 0,
    sensitiveProfit: role.sensitiveProfit,
    status: role.status
  }));
}

function nextAccountUserId(users: CoreRow[], roleCode: string) {
  const prefix = `U-${normalizeRoleCode(roleCode)}-`;
  const nextNumber =
    users.reduce((max, user) => {
      const match = String(user.id).match(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`));
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0) + 1;
  return `${prefix}${String(nextNumber).padStart(2, '0')}`;
}

function permissionsForRole(row?: CoreRow | null) {
  const serializedPermissions = String(row?.permissions ?? '')
    .split(',')
    .map((permission) => permission.trim())
    .filter(Boolean);
  return serializedPermissions;
}

function serializePermissions(permissions: string[]) {
  return Array.from(new Set(permissions)).sort().join(',');
}

function permissionRowsForRole(row?: CoreRow, availablePermissions: string[] = []) {
  const rolePermissions = new Set(permissionsForRole(row));
  const allPermissions = Array.from(new Set([...availablePermissions, ...rolePermissions])).sort();
  return allPermissions.map((permission) => ({
    id: `ROLE-PERM-${permission}`,
    permission,
    enabled: rolePermissions.has(permission),
    status: rolePermissions.has(permission) ? '启用' : '停用'
  }));
}

type PermissionInfo = Pick<PermissionDto, 'label' | 'description' | 'dependencies'>;
type PermissionInfoMap = Record<string, PermissionInfo>;

function normalizePermissionData(data: PermissionDto[] | string[] | undefined) {
  const ids: string[] = [];
  const metadata: PermissionInfoMap = {};
  const permissionPageMap: Record<string, string[]> = {};
  for (const item of data ?? []) {
    if (typeof item === 'string') {
      ids.push(item);
      metadata[item] = { label: item, description: item, dependencies: [] };
      continue;
    }
    ids.push(item.id);
    metadata[item.id] = { label: item.label || item.id, description: item.description || item.id, dependencies: item.dependencies ?? [] };
    permissionPageMap[item.id] = item.pages ?? [];
  }
  return { ids, metadata, permissionPageMap };
}

function permissionInfo(permission: string, metadata: PermissionInfoMap): PermissionInfo {
  return metadata[permission] ?? { label: permission, description: permission, dependencies: [] };
}

const reservedRolePermissions = new Set(['user.manage', 'role.manage', 'audit.view']);

function isHighRiskPermission(permission: string) {
  return reservedRolePermissions.has(permission) || permission.endsWith('.field.view');
}

function canRuntimeUserGrantPermission(user: RuntimeUser | undefined, permission: string) {
  if (user?.roleId === 'system_admin') {
    return true;
  }
  return Boolean(user && !isHighRiskPermission(permission) && user.permissions.includes(permission));
}

function roleWithinRuntimeUserCeiling(role: CoreRow | undefined, user: RuntimeUser | undefined) {
  if (!role || !user) {
    return false;
  }
  if (user.roleId === 'system_admin') {
    return true;
  }
  return String(role.id) !== 'system_admin' && permissionsForRole(role).every((permission) => canRuntimeUserGrantPermission(user, permission));
}

const visiblePageLookup = new Map(
  appNavCenters.flatMap((center) =>
    (center.pages ?? []).map((page) => [
      navPageKey(center.id, page.id),
      {
        href: page.href ?? '#',
        label: `${center.label}·${page.label}`
      }
    ])
  )
);

function navigateToPermissionPage(href: string, onNavigate?: () => void) {
  onNavigate?.();
  window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
}

function PermissionPageLinks({
  permission,
  permissionPageMap,
  onNavigate
}: {
  permission: string;
  permissionPageMap: Record<string, string[]>;
  onNavigate?: () => void;
}) {
  const links = (permissionPageMap[permission] ?? []).map((pageKey) => visiblePageLookup.get(pageKey)).filter((page): page is { href: string; label: string } => Boolean(page));
  if (links.length === 0) {
    return <span className="core-page__permission-page-empty">无页面入口(全局能力)</span>;
  }
  return (
    <div className="core-page__permission-pages" aria-label={`${permission} 关联页面`}>
      {links.map((page) => (
        <button className="ds-chip core-page__permission-page-chip" key={`${permission}-${page.href}`} onClick={() => navigateToPermissionPage(page.href, onNavigate)} type="button">
          {page.label}
        </button>
      ))}
    </div>
  );
}

function PermissionSummary({
  permission,
  metadata,
  permissionPageMap,
  onNavigate
}: {
  permission: string;
  metadata: PermissionInfoMap;
  permissionPageMap: Record<string, string[]>;
  onNavigate?: () => void;
}) {
  const info = permissionInfo(permission, metadata);
  return (
    <div className="core-page__permission-summary" title={info.description}>
      <strong>{info.label}</strong>
      <span className="core-page__permission-id">{permission}</span>
      <span className="core-page__permission-description">{info.description}</span>
      {info.dependencies && info.dependencies.length > 0 ? (
        <span className="core-page__permission-description">
          依赖：{info.dependencies.map((dependency) => permissionInfo(dependency, metadata).label).join('、')}
        </span>
      ) : null}
      {isHighRiskPermission(permission) ? <span className="core-page__permission-description">高风险权限，仅系统管理员可授予。</span> : null}
      <PermissionPageLinks permission={permission} permissionPageMap={permissionPageMap} onNavigate={onNavigate} />
    </div>
  );
}

function PermissionImpactList({
  permissions,
  metadata,
  permissionPageMap,
  onNavigate
}: {
  permissions: string[];
  metadata: PermissionInfoMap;
  permissionPageMap: Record<string, string[]>;
  onNavigate?: () => void;
}) {
  return (
    <div className="core-page__permission-impact-list">
      {permissions.map((permission) => (
        <PermissionSummary key={permission} metadata={metadata} onNavigate={onNavigate} permission={permission} permissionPageMap={permissionPageMap} />
      ))}
    </div>
  );
}

function revokedPermissionsForVisiblePages(permissions: string[], selectedPageKeys: string[], permissionPageMap: Record<string, string[]>) {
  const selectedPages = new Set(selectedPageKeys);
  return permissions.filter((permission) => {
    if (permission === 'role.manage') {
      return false;
    }
    const mappedPages = permissionPageMap[permission] ?? [];
    return mappedPages.length > 0 && !mappedPages.some((pageKey) => selectedPages.has(pageKey));
  });
}

function RolePermissionMatrixTable({
  availablePermissions,
  metadata,
  permissionPageMap,
  roleName,
  role,
  onNavigate,
  onToggle,
  canTogglePermission = () => true
}: {
  availablePermissions?: string[];
  metadata: PermissionInfoMap;
  permissionPageMap: Record<string, string[]>;
  roleName: string;
  role?: CoreRow;
  onNavigate?: () => void;
  onToggle: (permission: string, checked: boolean) => void;
  canTogglePermission?: (permission: string) => boolean;
}) {
  const rows = permissionRowsForRole(role, availablePermissions);
  return (
    <DataTable<CoreRow>
      columns={[
        {
          key: 'permission',
          title: '权限',
          sortable: true,
          render: (row) => (
            <PermissionSummary
              metadata={metadata}
              onNavigate={onNavigate}
              permission={String(row.permission)}
              permissionPageMap={permissionPageMap}
            />
          ),
          width: 340
        },
        {
          key: 'enabled',
          title: roleName,
          render: (row) => {
            const permission = String(row.permission);
            const checked = Boolean(row.enabled);
            const label = permissionInfo(permission, metadata).label;
            const canToggle = canTogglePermission(permission);
            return (
              <label className="core-page__permission-toggle">
                <input aria-label={`${label} · ${roleName}`} checked={checked} disabled={!canToggle} onChange={(event) => onToggle(permission, event.target.checked)} type="checkbox" />
                <span>{canToggle ? (checked ? '已开放' : '未开放') : '超出当前授权上限'}</span>
              </label>
            );
          },
          width: 148
        },
        { ...statusColumn, title: '开放状态' }
      ]}
      density="compact"
      emptyState={{ title: '暂无权限项', description: '当前角色没有可配置权限。' }}
      preferenceKey="role-management.permissions"
      rowKey="id"
      rowStatus={statusFor}
      rows={rows}
      toolbar={{ densityToggle: true }}
    />
  );
}

const visiblePageGroups = appNavCenters.map((center) => ({
  id: center.id,
  label: center.label,
  pages: center.pages ?? []
}));
const visiblePageKeys = visiblePageGroups.flatMap((center) => center.pages.map((page) => navPageKey(center.id, page.id)));

function roleVisiblePages(row?: CoreRow) {
  return Array.isArray(row?.visiblePages)
    ? row.visiblePages
        .filter((page): page is string => typeof page === 'string')
        .map((page) => (page === 'inventory.sales-shops' ? 'sales.sales-shops' : page))
    : null;
}

function roleHasRoleManage(row?: CoreRow | null) {
  return permissionsForRole(row).includes('role.manage');
}

function PageVisibilityCenterGroup({
  center,
  selectedKeys,
  forcedKeys,
  onToggleCenter,
  onTogglePage
}: {
  center: (typeof visiblePageGroups)[number];
  selectedKeys: Set<string>;
  forcedKeys: Set<string>;
  onToggleCenter: (centerId: string, checked: boolean) => void;
  onTogglePage: (key: string, checked: boolean) => void;
}) {
  const checkboxRef = useRef<HTMLInputElement | null>(null);
  const pageKeys = center.pages.map((page) => navPageKey(center.id, page.id));
  const selectedCount = pageKeys.filter((key) => selectedKeys.has(key)).length;
  const checked = selectedCount === pageKeys.length;
  const indeterminate = selectedCount > 0 && selectedCount < pageKeys.length;

  useEffect(() => {
    if (checkboxRef.current) {
      checkboxRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <section className="core-page__visibility-group">
      <label className="core-page__visibility-center">
        <input
          checked={checked}
          onChange={(event) => onToggleCenter(center.id, event.target.checked)}
          ref={checkboxRef}
          type="checkbox"
        />
        <span>{center.label}</span>
      </label>
      <div className="core-page__visibility-pages">
        {center.pages.map((page) => {
          const key = navPageKey(center.id, page.id);
          const forced = forcedKeys.has(key);
          return (
            <label className="core-page__visibility-page" key={key}>
              <input checked={selectedKeys.has(key)} disabled={forced} onChange={(event) => onTogglePage(key, event.target.checked)} type="checkbox" />
              <span>{page.label}</span>
              {forced ? <small>具备角色维护权限时必须保留，避免锁死角色管理入口。</small> : null}
            </label>
          );
        })}
      </div>
    </section>
  );
}

function sortedRows<T extends Record<string, unknown>>(rows: T[], sort: SortState) {
  return [...rows].sort((a, b) => {
    const left = a[sort.field];
    const right = b[sort.field];
    const leftValue = typeof left === 'number' ? left : String(left ?? '');
    const rightValue = typeof right === 'number' ? right : String(right ?? '');
    if (leftValue < rightValue) {
      return sort.direction === 'asc' ? -1 : 1;
    }
    if (leftValue > rightValue) {
      return sort.direction === 'asc' ? 1 : -1;
    }
    return 0;
  });
}

type WarehouseFormMode = 'create' | 'edit';
type WarehouseProductTableRow = WarehouseProductRecord & {
  productRowKey: string;
  productDisplayName: string;
  sourceLabel: string;
  shippingCodesText: string;
};

const emptyWarehouseForm: WarehouseInput = {
  name: '',
  code: '',
  status: '启用',
  region: '',
  type: ''
};

function warehouseStatusLabel(status: unknown) {
  const value = String(status ?? '').trim();
  if (value === 'archived' || value === '已归档' || value === '归档') {
    return '已归档';
  }
  if (value === '停用') {
    return '停用';
  }
  if (value === '启用') {
    return '启用';
  }
  return '未知';
}

function warehouseStatusSemantic(status: unknown) {
  const label = warehouseStatusLabel(status);
  if (label === '已归档') {
    return '已归档';
  }
  if (label === '停用') {
    return '停用';
  }
  if (label === '未知') {
    return '停用';
  }
  return '启用';
}

function warehouseRowStatus(row: WarehouseRecord) {
  const label = warehouseStatusLabel(row.status);
  if (label === '已归档') {
    return 'archived' as const;
  }
  if (label === '停用') {
    return 'disabled' as const;
  }
  if (label === '未知') {
    return 'disabled' as const;
  }
  return 'active' as const;
}

function isWarehouseWritableStatus(status: string): status is '启用' | '停用' {
  return status === '启用' || status === '停用';
}

function warehouseErrorMessage(error: unknown) {
  const code = typeof (error as { code?: unknown })?.code === 'string' ? String((error as { code: string }).code) : '';
  const messages: Record<string, string> = {
    WAREHOUSE_NAME_REQUIRED: '仓库名称必填。',
    WAREHOUSE_NAME_TOO_LONG: '仓库名称过长，请控制在后端允许的长度内。',
    WAREHOUSE_CODE_INVALID: '仓库编码格式不正确，请使用字母、数字或连接符。',
    WAREHOUSE_CODE_DUPLICATE: '仓库编码已存在，请换一个编码。',
    WAREHOUSE_NAME_DUPLICATE: '仓库名称已存在，请使用不同名称。',
    WAREHOUSE_STATUS_INVALID: '仓库状态只能选择启用或停用。',
    WAREHOUSE_NOT_FOUND: '仓库不存在或已被归档。',
    FORBIDDEN: '当前账号没有仓库管理权限。'
  };
  if (code && messages[code]) {
    return messages[code];
  }
  return error instanceof Error ? error.message : '仓库操作失败，请稍后重试。';
}

function normalizedWarehouseInput(input: WarehouseInput, options: { includeEmptyProfileFields?: boolean } = {}) {
  const output: WarehouseInput = { name: input.name.trim() };
  const code = input.code?.trim();
  const status = input.status?.trim();
  const region = input.region?.trim() ?? '';
  const type = input.type?.trim() ?? '';
  if (code) {
    output.code = code;
  }
  if (status && isWarehouseWritableStatus(status)) {
    output.status = status;
  }
  if (region || options.includeEmptyProfileFields) {
    output.region = region;
  }
  if (type || options.includeEmptyProfileFields) {
    output.type = type;
  }
  return output;
}

let goodsComponentIdSequence = 0;

function nextGoodsComponentId() {
  goodsComponentIdSequence += 1;
  return `goods-component-${goodsComponentIdSequence}`;
}

function matchGoodsProduct(products: Array<Pick<ProductListRecord, 'productId' | 'productCode' | 'productName'>>, value: string) {
  const normalized = value.trim();
  return products.find(
    (product) =>
      product.productName === normalized ||
      product.productCode.toUpperCase() === normalized.toUpperCase() ||
      product.productId === normalized
  );
}

function salesUnitText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function canonicalSalesUnitStatus(status: unknown, fallback = '') {
  const normalized = salesUnitText(status);
  if (normalized === '已归档') {
    return '已归档';
  }
  if (normalized === '启用' || normalized === '已上架' || normalized === '待发布') {
    return '启用';
  }
  if (normalized === '停用' || normalized === '暂停销售') {
    return '停用';
  }
  return salesUnitText(fallback);
}

function canonicalSalesUnitListingStatus(listingStatus: unknown, fallback = '') {
  const normalized = salesUnitText(listingStatus);
  if (normalized === '启用' || normalized === '已上架' || normalized === '待发布') {
    return '启用';
  }
  if (normalized === '停用' || normalized === '暂停销售') {
    return '停用';
  }
  return salesUnitText(fallback);
}

function salesUnitStatusFromListingStatus(listingStatus: unknown, fallback = '停用') {
  return canonicalSalesUnitListingStatus(listingStatus, canonicalSalesUnitStatus(fallback, fallback)) || '停用';
}

function normalizeSalesUnitListingStatus(listingStatus: unknown, status?: unknown) {
  const normalizedStatus = canonicalSalesUnitStatus(status);
  if (normalizedStatus === '已归档') {
    return '已归档';
  }
  const normalizedListingStatus = canonicalSalesUnitListingStatus(listingStatus);
  if (normalizedListingStatus === '停用') {
    return '停用';
  }
  if (normalizedStatus === '启用' || normalizedStatus === '停用') {
    return normalizedStatus;
  }
  return normalizedListingStatus || '停用';
}

function salesUnitFormStatusState(listingStatus: unknown, status: unknown, fallback = '停用') {
  if (salesUnitText(status) === '已归档') {
    return {
      listingStatus: '已归档',
      status: '已归档'
    };
  }
  const normalizedListingStatus = normalizeSalesUnitListingStatus(listingStatus, status);
  return {
    listingStatus: normalizedListingStatus,
    status: salesUnitStatusFromListingStatus(normalizedListingStatus, salesUnitText(status) || fallback)
  };
}

function salesUnitRowStatus(row: CoreRow) {
  if (row.status === '已归档') {
    return 'archived' as const;
  }
  return salesUnitFormStatusState(row.listingStatus, row.status, '启用').status === '停用' ? 'warning' as const : 'active' as const;
}

function salesUnitDisplayStatus(row?: CoreRow) {
  if (!row) {
    return '';
  }
  if (row?.status === '已归档') {
    return '已归档';
  }
  const salesStatus = salesUnitFormStatusState(row.listingStatus, row.status, '启用');
  if (salesStatus.status === '启用' || salesStatus.status === '停用') {
    return salesStatus.status;
  }
  return canonicalSalesUnitListingStatus(row.listingStatus, '');
}

function salesUnitApiRowToCoreRow(row: ProductTableRow): CoreRow {
  const salesUnitCode = String(row.goodsCode ?? row.salesUnitCode ?? row.salesUnitId ?? row.id ?? '');
  const backendSalesUnitId = String(row.goodsId ?? row.salesUnitId ?? row.id ?? salesUnitCode);
  const productCode = String(row.productCode ?? row.productId ?? '');
  const salesStatus = salesUnitFormStatusState(row.listingStatus, row.goodsStatus ?? row.status, '启用');
  const displayRow = { ...row };
  delete displayRow.externalCodes;
  delete displayRow.warehouseCodes;
  delete displayRow.warehouseCodeSummary;
  delete displayRow.warehouseCodeCount;
  const numberValue = (value: unknown, fallback = 0) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : fallback;
    }
    return fallback;
  };
  return {
    ...displayRow,
    id: backendSalesUnitId,
    backendSalesUnitId,
    salesUnitId: salesUnitCode,
    salesUnitCode,
    productCode,
    productId: String(row.productId ?? productCode),
    productName: String(row.productName ?? ''),
    name: String(row.goodsName ?? row.name ?? salesUnitCode),
    componentsSummary: String(row.componentsSummary ?? ''),
    owner: String(row.owner ?? ''),
    createdAt: String(row.createdAt ?? ''),
    listingStatus: salesStatus.listingStatus,
    status: salesStatus.status,
    salesDisplayStatus: salesUnitDisplayStatus({ listingStatus: salesStatus.listingStatus, status: salesStatus.status }),
    channelCount: numberValue(row.channelCount),
    qty30d: numberValue(row.qty30d),
    netSales30d: numberValue(row.netSales30d),
    grossProfit30d: numberValue(row.grossProfit30d)
  } as unknown as CoreRow;
}

function warehouseCodeCellValue(value: unknown) {
  if (value === null || value === undefined) {
    return '';
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).trim();
}

function warehouseCodeTextCell(value: unknown) {
  return { value: warehouseCodeCellValue(value), type: String };
}

function warehouseCodeShippingCodeCell(value: unknown) {
  return { value: warehouseCodeCellValue(value), type: String, format: '@' };
}

function warehouseCodeInputRowsFromSheetObjects(
  objects: Array<WarehouseCodeSheetRow | null | undefined>
): SalesUnitWarehouseCodeInputRow[] {
  return objects
    .map((rawRow, index) => {
      const inputRow: SalesUnitWarehouseCodeInputRow = { rowNo: index + 2 };
      if (!rawRow || typeof rawRow !== 'object') {
        return inputRow;
      }
      const row = rawRow;
      if (Object.prototype.hasOwnProperty.call(row, 'productName')) {
        inputRow.productName = warehouseCodeCellValue(row.productName);
      }
      if (Object.prototype.hasOwnProperty.call(row, 'shippingCode')) {
        inputRow.shippingCode = warehouseCodeCellValue(row.shippingCode);
      }
      if (Object.prototype.hasOwnProperty.call(row, 'warehouseName')) {
        inputRow.warehouseName = warehouseCodeCellValue(row.warehouseName);
      }
      return inputRow;
    })
    .filter((row) => [row.productName, row.shippingCode, row.warehouseName].some((value) => String(value ?? '').trim()));
}

function warehouseCodePreviewRowKey(row: SalesUnitWarehouseCodePreviewRow) {
  return row.rowId || `${row.rowNo}-${row.action}-${row.shippingCode}`;
}

function warehouseCodeRowIsEligible(row: SalesUnitWarehouseCodePreviewRow) {
  return row.action === 'create' || row.action === 'update';
}

function warehouseCodeActionLabel(action: SalesUnitWarehouseCodePreviewRow['action']) {
  if (action === 'create') {
    return '新增';
  }
  if (action === 'update') {
    return '修改/覆盖';
  }
  if (action === 'unchanged') {
    return '无变化';
  }
  return '错误';
}

function warehouseCodeChangedFields(row: SalesUnitWarehouseCodePreviewRow) {
  if (row.action !== 'update') {
    return [];
  }
  const fields: Array<{ key: keyof Pick<SalesUnitWarehouseCodePreviewRow, 'productName' | 'warehouseName'> | 'salesUnitId'; label: string }> = [
    { key: 'productName', label: '源文件商品名称' },
    { key: 'warehouseName', label: '所在仓库' },
    { key: 'salesUnitId', label: '匹配货品' }
  ];
  return fields.flatMap((field) => {
    const previous = String(row.existing?.[field.key] ?? '');
    const fallbackNext = field.key === 'salesUnitId' ? '' : row[field.key];
    const next = String(row.next?.[field.key] ?? fallbackNext ?? '');
    return previous !== next ? [{ ...field, previous, next }] : [];
  });
}

function warehouseCodeMaintenanceHint(row: SalesUnitWarehouseCodePreviewRow) {
  const issueText = [...(row.errors ?? []), ...(row.warnings ?? [])].join('；');
  const hints: string[] = [];
  if (/未匹配.*商品|商品.*不存在|未找到.*商品/.test(issueText)) {
    hints.push('未匹配货品请先到货品中心维护：/goods');
  }
  if (/未匹配.*仓库|仓库.*不存在|未找到.*仓库/.test(issueText)) {
    hints.push('未匹配仓库请先到库存中心的仓库管理维护。');
  }
  return hints.join('；');
}

type DashboardSnapshot = {
  products: ProductListRecord[];
  salesUnits: ProductTableRow[];
  productReadiness: Map<string, ProductReadinessRecord>;
  readinessUnavailable: boolean;
};

const dashboardProductRequiredFields: Array<keyof ProductListRecord> = [
  'productCode',
  'productName',
  'brandName',
  'specification',
  'category',
  'unit',
  'lifecycleStage',
  'productOwner'
];

function dashboardText(value: unknown) {
  return String(value ?? '').trim();
}

function dashboardTimestamp(value: unknown) {
  if (!value) {
    return null;
  }
  const raw = String(value);
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw;
  const timestamp = Date.parse(normalized);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function latestDashboardTimestamp(values: unknown[]) {
  const timestamps = values.map(dashboardTimestamp).filter((value): value is number => value !== null);
  return timestamps.length > 0 ? Math.max(...timestamps) : null;
}

function dashboardRecordDates(record: Record<string, unknown>) {
  return [record.updatedAt, record.modifiedAt, record.createdAt];
}

function dashboardProductIsComplete(product: ProductListRecord) {
  return dashboardProductRequiredFields.every((field) => dashboardText(product[field]).length > 0);
}

function dashboardSalesUnitIsLinked(salesUnit: ProductTableRow) {
  const components = Array.isArray(salesUnit.components) ? salesUnit.components : [];
  return dashboardText(salesUnit.productId).length > 0 || components.some((component) => dashboardText((component as Record<string, unknown>).productId).length > 0);
}

function dashboardRecentChangeRows(snapshot: DashboardSnapshot): CoreRow[] {
  const productRows = snapshot.products.flatMap((product) => {
    const readiness = snapshot.productReadiness.get(product.productId);
    const timestamp = latestDashboardTimestamp([
      ...dashboardRecordDates(product as ProductListRecord & Record<string, unknown>),
      readiness?.updatedAt
    ]);
    return timestamp === null
      ? []
      : [{ id: `product-change-${product.productId}`, objectType: '核算资料', objectName: product.productName, changedAt: new Date(timestamp).toISOString().slice(0, 10), status: '已维护', timestamp }];
  });
  const salesUnitRows = snapshot.salesUnits.flatMap((salesUnit, index) => {
    const timestamp = latestDashboardTimestamp(dashboardRecordDates(salesUnit));
    const salesUnitId = dashboardText(salesUnit.salesUnitId ?? salesUnit.salesUnitCode ?? salesUnit.id) || String(index);
    return timestamp === null
      ? []
      : [{ id: `sales-unit-change-${salesUnitId}`, objectType: '货品', objectName: dashboardText(salesUnit.name ?? salesUnit.salesUnitCode ?? salesUnitId), changedAt: new Date(timestamp).toISOString().slice(0, 10), status: '已维护', timestamp }];
  });
  return [...productRows, ...salesUnitRows].sort((left, right) => Number(right.timestamp) - Number(left.timestamp)).slice(0, 8);
}

export function DashboardPage({ route }: { route: RouteDefinition }) {
  const canViewProducts = usePermission('product.view');
  const canViewSalesUnits = usePermission('salesUnit.view');
  const [snapshot, setSnapshot] = useState<DashboardSnapshot>({ products: [], salesUnits: [], productReadiness: new Map(), readinessUnavailable: false });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);

    if (!canViewProducts && !canViewSalesUnits) {
      setSnapshot({ products: [], salesUnits: [], productReadiness: new Map(), readinessUnavailable: false });
      setLoading(false);
      return () => {
        active = false;
      };
    }

    const productsRequest = canViewProducts ? listProducts() : Promise.resolve({ data: [] as ProductListRecord[] });
    const salesUnitsRequest = canViewSalesUnits ? listSalesUnits() : Promise.resolve({ data: [] as ProductTableRow[] });
    const readinessRequest = canViewProducts
      ? listProductReadiness()
          .then((response) => ({ rows: response.data, unavailable: false }))
          .catch(() => ({ rows: [] as ProductReadinessRecord[], unavailable: true }))
      : Promise.resolve({ rows: [] as ProductReadinessRecord[], unavailable: false });
    Promise.all([productsRequest, salesUnitsRequest, readinessRequest])
      .then(([productsResponse, salesUnitsResponse, readinessResponse]) => {
        if (!active) {
          return;
        }
        setSnapshot({
          products: productsResponse.data,
          salesUnits: salesUnitsResponse.data,
          productReadiness: new Map(readinessResponse.rows.map((row) => [row.productId, row])),
          readinessUnavailable: readinessResponse.unavailable
        });
      })
      .catch((error) => {
        if (active) {
          setSnapshot({ products: [], salesUnits: [], productReadiness: new Map(), readinessUnavailable: false });
          setLoadError(getApiErrorMessage(error, '核算资料加载失败，请检查权限或稍后重试。'));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [canViewProducts, canViewSalesUnits, reloadVersion]);

  if (loading) {
    return (
      <PageFrame description="基于真实货品与兼容核算资料展示准备度。" route={route}>
        <LoadingSkeleton rows={4} variant="kpi" />
        <LoadingSkeleton rows={6} variant="table" />
      </PageFrame>
    );
  }

  if (loadError) {
    return (
      <PageFrame description="基于真实货品与兼容核算资料展示准备度。" route={route}>
        <ErrorState description={loadError} errorCode="PRODUCT_DOMAIN_DASHBOARD_LOAD_FAILED" onRetry={() => setReloadVersion((value) => value + 1)} />
      </PageFrame>
    );
  }

  const products = snapshot.products.filter((product) => product.status !== '已归档');
  const salesUnits = snapshot.salesUnits.filter((salesUnit) => salesUnit.status !== '已归档');
  const completeProductCount = products.filter(dashboardProductIsComplete).length;
  const missingCostProducts = products.filter(
    (product) => snapshot.productReadiness.get(product.productId)?.costVersionCount === 0
  );
  const missingPriceProducts = products.filter(
    (product) => snapshot.productReadiness.get(product.productId)?.priceVersionCount === 0
  );
  const unlinkedSalesUnits = salesUnits.filter((salesUnit) => !dashboardSalesUnitIsLinked(salesUnit));
  const issueRows: CoreRow[] = [
    ...missingCostProducts.map((product) => ({ id: `missing-cost-${product.productId}`, objectType: '核算资料', objectName: product.productName, issue: '缺失成本版本', status: '待维护' })),
    ...missingPriceProducts.map((product) => ({ id: `missing-price-${product.productId}`, objectType: '核算资料', objectName: product.productName, issue: '缺失价格版本', status: '待维护' })),
    ...unlinkedSalesUnits.map((salesUnit, index) => ({
      id: `unlinked-sales-unit-${dashboardText(salesUnit.salesUnitId ?? salesUnit.salesUnitCode ?? salesUnit.id) || index}`,
      objectType: '货品',
      objectName: dashboardText(salesUnit.name ?? salesUnit.salesUnitCode ?? salesUnit.salesUnitId) || '未命名货品',
      issue: '待补组成资料',
      status: '待维护'
    }))
  ];
  const recentChangeRows = dashboardRecentChangeRows({ ...snapshot, products, salesUnits });

  return (
    <PageFrame description="基于真实货品与兼容核算资料展示完整度、版本缺口和待处理关联。" route={route}>
      {!canViewProducts || !canViewSalesUnits ? (
        <div className="core-page__visibility-impact" role="status">
          <strong>数据权限受限</strong>
          <span>
            当前工作台只读取已授权数据；缺少
            {!canViewProducts && !canViewSalesUnits
              ? ' product.view 与 salesUnit.view'
              : !canViewProducts
                ? ' product.view'
                : ' salesUnit.view'}
            ，对应指标显示为空且不会发起越权请求。
          </span>
        </div>
      ) : null}
      {snapshot.readinessUnavailable ? (
        <div className="core-page__visibility-impact" role="status">
          <strong>版本准备度暂不可用</strong>
          <span>版本聚合接口加载失败；货品与兼容核算资料的基础指标仍保留，缺失成本 / 价格暂不下结论，请刷新后重试。</span>
        </div>
      ) : null}
      <div className="core-page__kpis">
        <KpiCard format="quantity" noData={!canViewProducts} title="核算资料总数" unit="个" value={canViewProducts ? products.length : null} />
        <KpiCard format="percent" noData={!canViewProducts || products.length === 0} title="核算资料完整度" value={!canViewProducts || products.length === 0 ? null : (completeProductCount / products.length) * 100} />
        <KpiCard noData={!canViewProducts || snapshot.readinessUnavailable} title="缺失成本 / 价格" value={canViewProducts && !snapshot.readinessUnavailable ? `${missingCostProducts.length} / ${missingPriceProducts.length}` : null} />
        <KpiCard format="quantity" noData={!canViewSalesUnits} title="待补组成资料货品" unit="个" value={canViewSalesUnits ? unlinkedSalesUnits.length : null} />
      </div>
      <Section description="只列出真实核算版本缺口和待补组成资料的货品。" title="待补齐资料">
        <DataTable
          columns={[
            { key: 'objectType', title: '对象类型', width: 112 },
            { key: 'objectName', title: '名称' },
            { key: 'issue', title: '待补齐项' },
            statusColumn
          ]}
          density="compact"
          emptyState={{ title: '暂无待补齐资料', description: '当前货品与兼容核算资料没有检测到版本或关联缺口。' }}
          noPermission={!canViewProducts && !canViewSalesUnits}
          preferenceKey="workbench.missing-data"
          requiredPermission="product.view 或 salesUnit.view"
          rowKey="id"
          rowStatus={statusFor}
          rows={issueRows}
        />
      </Section>
      <Section description="按接口返回的创建或更新时间排序，不把版本生效日期伪装成变更时间。" title="最近变更">
        <DataTable
          columns={[
            { key: 'changedAt', title: '变更日期', sortable: true, width: 140 },
            { key: 'objectType', title: '对象类型', width: 112 },
            { key: 'objectName', title: '名称' },
            statusColumn
          ]}
          density="compact"
          emptyState={{ title: '暂无变更时间记录', description: '当前接口没有返回可用于排序的真实变更时间。' }}
          noPermission={!canViewProducts && !canViewSalesUnits}
          preferenceKey="workbench.recent-changes"
          requiredPermission="product.view 或 salesUnit.view"
          rowKey="id"
          rowStatus={statusFor}
          rows={recentChangeRows}
        />
      </Section>
    </PageFrame>
  );
}

export function SkuChannelPage({ route, initialSalesUnitId }: { route: RouteDefinition; initialSalesUnitId?: string }) {
  const usesLegacyGoodsApi = route.path.startsWith('/sales-units');
  const canEditSku = usePermission('salesUnit.edit');
  const canViewSku = usePermission('salesUnit.view');
  const canViewProducts = usePermission('product.view');
  const canExportWarehouseCodes = canViewSku;
  const warehouseCodeImportInputRef = useRef<HTMLInputElement>(null);
  const warehouseCodeImportButtonRef = useRef<HTMLButtonElement>(null);
  const skuActionMenuRef = useRef<HTMLDivElement>(null);
  const [skuRows, setSkuRows] = useState<CoreRow[]>([]);
  const [skuRowsLoaded, setSkuRowsLoaded] = useState(false);
  const [selectedSkuId, setSelectedSkuId] = useState(initialSalesUnitId ?? '');
  const [skuMessage, setSkuMessage] = useState<string | null>(null);
  const [warehouseCodePreview, setWarehouseCodePreview] = useState<SalesUnitWarehouseCodePreview | null>(null);
  const [selectedWarehouseCodeRows, setSelectedWarehouseCodeRows] = useState<Set<string>>(() => new Set());
  const [skuDrawerMode, setSkuDrawerMode] = useState<'create' | 'edit' | null>(null);
  const [skuViewDrawerOpen, setSkuViewDrawerOpen] = useState(false);
  const [skuDetailTab, setSkuDetailTab] = useState<GoodsDetailTab>('overview');
  const [skuDeleteTarget, setSkuDeleteTarget] = useState<CoreRow | null>(null);
  const [skuActionMenu, setSkuActionMenu] = useState<{
    row: CoreRow;
    trigger: HTMLElement;
    left: number;
    top: number;
  } | null>(null);
  const [skuForm, setSkuForm] = useState({
    salesUnitId: '',
    name: '',
    components: [] as GoodsComponentForm[],
    owner: '',
    listingStatus: '停用',
    status: '停用'
  });
  const [skuSalesStatusDirty, setSkuSalesStatusDirty] = useState(false);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [sort, setSort] = useState<SortState>({ field: 'createdAt', direction: 'asc' });
  const [productRows, setProductRows] = useState<ProductListRecord[]>([]);
  const [skuCatalogOptions, setSkuCatalogOptions] = useState<ProductCatalogDictionaries>(() => emptyProductCatalog());
  const applySkuRows = useCallback((rows: ProductTableRow[]) => {
    setSkuRows(rows.map(salesUnitApiRowToCoreRow));
  }, []);
  useEffect(() => {
    let active = true;
    setSkuRowsLoaded(false);
    const productsRequest = canViewProducts ? listProducts() : Promise.resolve({ data: [] as ProductListRecord[] });
    Promise.all([usesLegacyGoodsApi ? listSalesUnits() : listGoods(), productsRequest])
      .then(([salesUnitsResponse, productsResponse]) => {
        if (!active) {
          return;
        }
        applySkuRows(salesUnitsResponse.data);
        setProductRows(productsResponse.data);
        setSkuRowsLoaded(true);
      })
      .catch(() => {
        if (!active) {
          return;
        }
        setSkuRows([]);
        setProductRows([]);
        setSkuRowsLoaded(true);
        setSkuMessage('货品列表加载失败，请检查登录状态和权限。');
      });
    return () => {
      active = false;
    };
  }, [applySkuRows, canViewProducts, usesLegacyGoodsApi]);
  useEffect(() => {
    let active = true;
    listProductCatalogOptions()
      .then((response) => {
        if (active) {
          setSkuCatalogOptions(response.data);
        }
      })
      .catch(() => {
        if (active) {
          setSkuCatalogOptions(emptyProductCatalog());
        }
      });
    return () => {
      active = false;
    };
  }, []);
  const skuOwnerSelectOptions = skuOwnerOptions(skuCatalogOptions);
  const filteredSkuRows = sortedRows(
    skuRows.filter((row) => {
      const keyword = String(filters.keyword ?? '').trim();
      const salesDisplayStatus = String(filters.salesDisplayStatus ?? '');
      return (
        (!keyword ||
          String(row.salesUnitId).includes(keyword) ||
          String(row.name).includes(keyword) ||
          String(row.productCode).includes(keyword) ||
          String(row.owner).includes(keyword) ||
          String(row.componentsSummary).includes(keyword)) &&
        (!salesDisplayStatus || row.salesDisplayStatus === salesDisplayStatus)
      );
    }),
    sort
  );
  const skuSalesDisplayStatusOptions = Array.from(new Set(skuRows.map((row) => String(row.salesDisplayStatus ?? '')).filter(Boolean))).map((value) => ({ label: value, value }));
  const selectedSku = filteredSkuRows.find((row) => String(row.salesUnitId) === selectedSkuId) ?? filteredSkuRows[0] ?? skuRows[0];
  useEffect(() => {
    if (initialSalesUnitId) {
      return;
    }

    setSelectedSkuId('');
    setSkuDetailTab('overview');
    setSkuMessage(null);
    setSkuViewDrawerOpen(false);
  }, [initialSalesUnitId]);
  useEffect(() => {
    if (!initialSalesUnitId || !skuRowsLoaded) {
      return;
    }

    const targetSku = skuRows.find((row) =>
      [row.salesUnitId, row.salesUnitCode, row.backendSalesUnitId, row.id].some((value) => String(value ?? '') === initialSalesUnitId)
    );
    if (!targetSku) {
      setSelectedSkuId(initialSalesUnitId);
      setSkuViewDrawerOpen(false);
      setSkuMessage(`未找到货品 ${initialSalesUnitId}`);
      return;
    }

    setSelectedSkuId(String(targetSku.salesUnitId));
    setSkuDetailTab('overview');
    setSkuDrawerMode(null);
    setSkuMessage(null);
    setSkuViewDrawerOpen(true);
  }, [initialSalesUnitId, skuRows, skuRowsLoaded]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('focus') !== 'warehouse-codes') {
      return undefined;
    }
    setSkuMessage('仓库编码映射仅用于历史迁移；统一货品编码已同时用于仓库和平台。');
    const frame = window.requestAnimationFrame(() => {
      warehouseCodeImportButtonRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      warehouseCodeImportButtonRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const productOptions = productRows
    .filter((product) => normalizeProductCodeInput(product.productCode))
    .map((product) => ({ productId: product.productId, productCode: normalizeProductCodeInput(product.productCode), productName: product.productName }));
  function productForSkuForm(productCode: string) {
    const normalizedProductCode = normalizeProductCodeInput(productCode);
    if (!normalizedProductCode) {
      return undefined;
    }
    return productOptions.find((product) => normalizeProductCodeInput(product.productCode) === normalizedProductCode);
  }
  function componentRowsFromSku(row?: ProductTableRow) {
    const components = Array.isArray(row?.goodsComponents)
      ? row.goodsComponents
      : Array.isArray(row?.components)
        ? row.components
        : [];
    if (components.length > 0) {
      return components.map((component) => {
        const record = component && typeof component === 'object' ? (component as Record<string, unknown>) : {};
        const productId = String(record.legacyProductId ?? record.productId ?? '');
        const product = productOptions.find((option) => option.productId === productId);
        return {
          id: nextGoodsComponentId(),
          productId,
          productInput: product?.productName ?? String(record.productName ?? ''),
          quantity: String(record.quantity ?? '1')
        };
      });
    }
    const product = productForSkuForm(String(row?.productCode ?? ''));
    return product
      ? [
          {
            id: nextGoodsComponentId(),
            productId: product.productId,
            productInput: product.productName,
            quantity: '1'
          }
        ]
      : [];
  }
  function componentRowsInput(components: GoodsComponentForm[]) {
    return components
      .map((component) => {
        const product = productOptions.find((option) => option.productId === component.productId) ?? matchGoodsProduct(productOptions, component.productInput);
        return product ? { productId: product.productId, quantity: Number(normalizedQuantityValue(component.quantity)) } : null;
      })
      .filter((component): component is { productId: string; quantity: number } => Boolean(component));
  }
  function componentForProduct(productId: string) {
    return skuForm.components.find((component) => component.productId === productId);
  }
  function toggleSkuProductComponent(product: (typeof productOptions)[number], checked: boolean) {
    setSkuForm((form) => {
      const exists = form.components.some((component) => component.productId === product.productId);
      if (checked && !exists) {
        return {
          ...form,
          components: [
            ...form.components,
            {
              id: nextGoodsComponentId(),
              productId: product.productId,
              productInput: product.productName,
              quantity: '1'
            }
          ]
        };
      }
      if (!checked) {
        return {
          ...form,
          components: form.components.filter((component) => component.productId !== product.productId)
        };
      }
      return form;
    });
  }
  function updateSkuProductQuantity(productId: string, quantity: string) {
    setSkuForm((form) => ({
      ...form,
      components: form.components.map((component) => (component.productId === productId ? { ...component, quantity } : component))
    }));
  }
  const skuColumns: Column<CoreRow>[] = [
    { key: 'salesUnitId', sortable: true, title: '货品编码', width: 132 },
    { key: 'name', sortable: true, title: '货品名称', width: 220 },
    { key: 'componentsSummary', title: '组成货品', width: 260 },
    { key: 'salesDisplayStatus', sortable: true, title: '销售状态', type: 'status', width: 132 },
    { key: 'owner', sortable: true, title: '负责人', width: 180 },
    createdAtColumn
  ];

  function openSkuActionMenu(row: CoreRow, event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 200;
    const menuHeight = 152;
    const pointerX = 'clientX' in event && event.clientX > 0 ? event.clientX : rect.right - 16;
    const pointerY = 'clientY' in event && event.clientY > 0 ? event.clientY : rect.top + rect.height / 2;
    setSelectedSkuId(String(row.salesUnitId));
    setSkuActionMenu({
      row,
      trigger: event.currentTarget,
      left: Math.min(Math.max(pointerX, 12), Math.max(12, window.innerWidth - menuWidth - 12)),
      top: Math.min(Math.max(pointerY + 8, 12), Math.max(12, window.innerHeight - menuHeight - 12))
    });
  }

  function closeSkuActionMenu(options?: { restoreFocus?: boolean }) {
    const trigger = skuActionMenu?.trigger;
    setSkuActionMenu(null);
    if (options?.restoreFocus) {
      trigger?.focus();
    }
  }

  function runSkuMenuAction(action: (row: CoreRow) => void) {
    const row = skuActionMenu?.row;
    setSkuActionMenu(null);
    if (row) {
      action(row);
    }
  }

  function handleSkuActionMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const menuItems = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    const currentIndex = menuItems.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSkuActionMenu({ restoreFocus: true });
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const fallbackIndex = event.key === 'ArrowUp' || event.key === 'End' ? menuItems.length - 1 : 0;
      const nextIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? menuItems.length - 1
            : currentIndex >= 0
              ? (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + menuItems.length) % menuItems.length
              : fallbackIndex;
      menuItems[nextIndex]?.focus();
    }
  }

  useEffect(() => {
    if (!skuActionMenu) return undefined;
    const activeMenu = skuActionMenu;
    const frame = window.requestAnimationFrame(() => skuActionMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus());
    const close = (event: globalThis.KeyboardEvent | PointerEvent) => {
      if (event instanceof globalThis.KeyboardEvent && event.key !== 'Escape') return;
      if (event.type === 'pointerdown' && event.target instanceof Element && event.target.closest('.core-page__row-action-menu')) return;
      setSkuActionMenu(null);
      if (event instanceof globalThis.KeyboardEvent) activeMenu.trigger.focus();
    };
    const closeForViewportChange = () => setSkuActionMenu(null);
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    window.addEventListener('resize', closeForViewportChange);
    window.addEventListener('scroll', closeForViewportChange, true);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
      window.removeEventListener('resize', closeForViewportChange);
      window.removeEventListener('scroll', closeForViewportChange, true);
    };
  }, [skuActionMenu]);

  function openCreateSkuDrawer() {
    setSkuForm({
      salesUnitId: '',
      name: '',
      components: [],
      owner: skuOwnerSelectOptions[0]?.id ?? '',
      listingStatus: '停用',
      status: '停用'
    });
    setSkuSalesStatusDirty(true);
    setSkuMessage(null);
    setSkuDrawerMode('create');
  }

  function openViewSkuDrawer(row?: CoreRow) {
    const targetSku = row ?? selectedSku;
    if (!targetSku) {
      return;
    }
    setSelectedSkuId(String(targetSku.salesUnitId));
    setSkuDetailTab('overview');
    setSkuDrawerMode(null);
    setSkuMessage(null);
    setSkuViewDrawerOpen(true);
  }

  function openEditSkuDrawer(row?: CoreRow) {
    if (!canEditSku) {
      return;
    }
    const targetSku = row ?? selectedSku;
    if (!targetSku) {
      return;
    }
    setSelectedSkuId(String(targetSku.salesUnitId));
    const salesStatus = salesUnitFormStatusState(targetSku.listingStatus, targetSku.status, '启用');
    setSkuForm({
      salesUnitId: String(targetSku.salesUnitId ?? ''),
      name: String(targetSku.name ?? ''),
      components: componentRowsFromSku(targetSku as ProductTableRow),
      owner: String(targetSku.owner ?? ''),
      listingStatus: salesStatus.listingStatus,
      status: salesStatus.status
    });
    setSkuSalesStatusDirty(false);
    setSkuMessage(null);
    setSkuViewDrawerOpen(false);
    setSkuDrawerMode('edit');
  }

  async function saveSkuDrawer() {
    if (!skuForm.name.trim()) {
      setSkuMessage('货品名称为必填项。');
      return;
    }
    const components = componentRowsInput(skuForm.components);
    const primaryProduct = components[0] ? productOptions.find((product) => product.productId === components[0].productId) : undefined;
    const salesStatus = salesUnitFormStatusState(skuForm.listingStatus, skuForm.status);
    const input: {
      salesUnitCode: string;
      name: string;
      productId: string;
      productCode: string;
      components: Array<{ productId: string; quantity: number }>;
      owner: string;
      listingStatus?: string;
      status?: string;
    } = {
      salesUnitCode: skuForm.salesUnitId,
      name: skuForm.name,
      productId: primaryProduct?.productId ?? '',
      productCode: primaryProduct?.productCode ?? '',
      components,
      owner: ownerSubmitValue(skuOwnerSelectOptions, skuForm.owner)
    };
    if (skuDrawerMode === 'create' || skuSalesStatusDirty) {
      input.listingStatus = salesStatus.listingStatus;
      input.status = salesStatus.status;
    }
    const canonicalInput: Record<string, unknown> = {
      goodsCode: input.salesUnitCode,
      goodsName: input.name,
      goodsComponents: components.map((component) => {
        const product = productOptions.find((option) => option.productId === component.productId);
        return {
          legacyProductId: component.productId,
          goodsCode: product?.productCode ?? '',
          goodsName: product?.productName ?? '',
          quantity: component.quantity
        };
      }),
      owner: input.owner
    };
    if (input.listingStatus !== undefined) {
      canonicalInput.listingStatus = input.listingStatus;
    }
    if (input.status !== undefined) {
      canonicalInput.goodsStatus = input.status;
    }
    const writeInput = usesLegacyGoodsApi ? input : canonicalInput;
    if (skuDrawerMode === 'create') {
      try {
        const response = await (usesLegacyGoodsApi ? createSalesUnit(writeInput) : createGoods(writeInput));
        const nextSku = salesUnitApiRowToCoreRow({
          ...response.data,
          productCode: primaryProduct?.productCode ?? String(response.data.productCode ?? ''),
          productName: primaryProduct?.productName ?? String(response.data.productName ?? '')
        });
        setSkuRows((rows) => [nextSku, ...rows.filter((row) => String(row.backendSalesUnitId) !== String(nextSku.backendSalesUnitId))]);
        setSelectedSkuId(String(nextSku.salesUnitId));
        setFilters({});
        setSkuDrawerMode(null);
        setSkuMessage(`${String(nextSku.salesUnitId)} 已新增，可继续维护组成货品和销售状态`);
      } catch (error) {
        setSkuMessage(`货品新增失败：${getApiErrorMessage(error, '请确认货品编码和权限。')}`);
      }
      return;
    }

    if (skuDrawerMode === 'edit' && selectedSku) {
      const backendSalesUnitId = String(selectedSku.backendSalesUnitId ?? selectedSku.id ?? selectedSku.salesUnitId);
      try {
        const response = await (usesLegacyGoodsApi ? updateSalesUnit(backendSalesUnitId, writeInput) : updateGoods(backendSalesUnitId, writeInput));
        const updatedSku = salesUnitApiRowToCoreRow({
          ...response.data,
          productCode: primaryProduct?.productCode ?? String(response.data.productCode ?? ''),
          productName: primaryProduct?.productName ?? String(response.data.productName ?? '')
        });
        setSkuRows((rows) => rows.map((row) => (String(row.backendSalesUnitId) === backendSalesUnitId ? updatedSku : row)));
        setSelectedSkuId(String(updatedSku.salesUnitId));
        setSkuDrawerMode(null);
        setSkuMessage(`${String(updatedSku.salesUnitId)} 的货品资料已保存`);
      } catch (error) {
        setSkuMessage(`货品保存失败：${getApiErrorMessage(error, '请确认货品编码和权限。')}`);
      }
    }
  }

  async function deleteSku(row: CoreRow) {
    const salesUnitId = String(row.salesUnitId ?? '');
    const backendSalesUnitId = String(row.backendSalesUnitId ?? row.id ?? salesUnitId);
    try {
      const response = await (usesLegacyGoodsApi ? deleteSalesUnit(backendSalesUnitId) : deleteGoods(backendSalesUnitId));
      const responseRow = response.data ? salesUnitApiRowToCoreRow(response.data) : null;
      setSkuRows((rows) => {
        if (!responseRow || response.data?.deleteMode === 'hard_deleted') {
          return rows.filter((item) => String(item.backendSalesUnitId) !== backendSalesUnitId);
        }
        return rows.map((item) => (String(item.backendSalesUnitId) === backendSalesUnitId ? responseRow : item));
      });
      setSelectedSkuId((currentId) => {
        if (currentId !== salesUnitId) {
          return currentId;
        }
        return String(skuRows.find((item) => String(item.salesUnitId) !== salesUnitId)?.salesUnitId ?? '');
      });
      setSkuDeleteTarget(null);
      setSkuViewDrawerOpen(false);
      setSkuDrawerMode(null);
      if (response.data?.deleteMode === 'hard_deleted') {
        setSkuMessage(`${salesUnitId} 已彻底删除`);
      } else {
        setSkuMessage(`${salesUnitId} 已归档`);
      }
    } catch (error) {
      setSkuMessage(`货品归档失败：${getApiErrorMessage(error, '请检查引用状态和权限。')}`);
    }
  }

  async function refreshSkuListAfterWarehouseCodeImport() {
    const productsRequest = canViewProducts ? listProducts() : Promise.resolve({ data: [] as ProductListRecord[] });
    const [salesUnitsResponse, productsResponse] = await Promise.all([usesLegacyGoodsApi ? listSalesUnits() : listGoods(), productsRequest]);
    applySkuRows(salesUnitsResponse.data);
    setProductRows(productsResponse.data);
    setSkuRowsLoaded(true);
  }

  async function exportWarehouseCodeTemplate() {
    setSkuMessage('正在导出仓库编码模板...');
    try {
      const response = await exportSalesUnitWarehouseCodes();
      const rows = [
        warehouseCodeHeaders.map(warehouseCodeTextCell),
        ...response.data.map((row) => [warehouseCodeTextCell(row.productName), warehouseCodeShippingCodeCell(row.shippingCode), warehouseCodeTextCell(row.warehouseName)])
      ];
      await writeExcelFile(rows, {
        sheet: '仓库编码',
        columns: warehouseCodeColumns
      }).toFile(`仓库编码_${new Date().toISOString().slice(0, 10)}.xlsx`);
      setSkuMessage(response.data.length > 0 ? `已导出 ${response.data.length} 条仓库编码。` : '已下载仓库编码模板。');
    } catch {
      setSkuMessage('仓库编码导出失败，请检查登录状态和导出权限。');
    }
  }

  async function importWarehouseCodeWorkbook(file: File | undefined) {
    if (!file || !canEditSku) {
      return;
    }
    setSkuMessage('正在检查仓库编码导入内容...');
    try {
      const sheet = await readSheet(file, {
        schema: warehouseCodeImportSchema,
        parseNumber: (value) => value
      });
      if ((sheet.errors ?? []).length > 0) {
        throw new Error('WAREHOUSE_CODE_IMPORT_PARSE_ERROR');
      }
      const rows = warehouseCodeInputRowsFromSheetObjects(sheet.objects ?? []);
      if (rows.length === 0) {
        setSkuMessage('模板中没有可导入的仓库编码行。');
        return;
      }
      const response = await previewSalesUnitWarehouseCodes(rows);
      setWarehouseCodePreview(response.data);
      setSelectedWarehouseCodeRows(new Set(response.data.rows.filter(warehouseCodeRowIsEligible).map(warehouseCodePreviewRowKey)));
      setSkuMessage(
        `仓库编码检查结果：新增 ${response.data.counts.create}，更新 ${response.data.counts.update}，无变化 ${response.data.counts.unchanged}，错误 ${response.data.counts.error}`
      );
    } catch (error) {
      setSkuMessage(`仓库编码导入检查失败：${getApiErrorMessage(error, '请确认文件格式和权限。')}`);
    } finally {
      if (warehouseCodeImportInputRef.current) {
        warehouseCodeImportInputRef.current.value = '';
      }
    }
  }

  function toggleWarehouseCodeRow(row: SalesUnitWarehouseCodePreviewRow, checked: boolean) {
    if (!warehouseCodeRowIsEligible(row)) {
      return;
    }
    const rowKey = warehouseCodePreviewRowKey(row);
    setSelectedWarehouseCodeRows((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(rowKey);
      } else {
        next.delete(rowKey);
      }
      return next;
    });
  }

  function toggleAllWarehouseCodeRows(checked: boolean) {
    const eligibleRows = warehouseCodePreview?.rows.filter(warehouseCodeRowIsEligible) ?? [];
    setSelectedWarehouseCodeRows(checked ? new Set(eligibleRows.map(warehouseCodePreviewRowKey)) : new Set());
  }

  async function confirmWarehouseCodeImport() {
    if (!warehouseCodePreview) {
      return;
    }
    const selectedRows = warehouseCodePreview.rows.filter((row) => warehouseCodeRowIsEligible(row) && selectedWarehouseCodeRows.has(warehouseCodePreviewRowKey(row)));
    if (selectedRows.length === 0) {
      setSkuMessage('请至少选择一行新增或修改记录。');
      return;
    }
    setSkuMessage('正在确认仓库编码导入...');
    try {
      const response = await confirmSalesUnitWarehouseCodes(selectedRows);
      await refreshSkuListAfterWarehouseCodeImport();
      setWarehouseCodePreview(null);
      setSelectedWarehouseCodeRows(new Set());
      setSkuMessage(`仓库编码导入完成：新增 ${response.data.created}，更新 ${response.data.updated}，跳过 ${response.data.skipped}`);
    } catch (error) {
      setSkuMessage(`仓库编码导入确认失败：${getApiErrorMessage(error, '请检查错误行和权限。')}`);
    }
  }

  const eligibleWarehouseCodeRows = warehouseCodePreview?.rows.filter(warehouseCodeRowIsEligible) ?? [];
  const selectedWarehouseCodeRowCount = eligibleWarehouseCodeRows.filter((row) => selectedWarehouseCodeRows.has(warehouseCodePreviewRowKey(row))).length;
  const allEligibleWarehouseCodeRowsSelected = eligibleWarehouseCodeRows.length > 0 && selectedWarehouseCodeRowCount === eligibleWarehouseCodeRows.length;
  const warehouseCodeImportBlockReason =
    warehouseCodePreview && eligibleWarehouseCodeRows.length === 0
      ? '没有可导入的行'
      : warehouseCodePreview && selectedWarehouseCodeRowCount === 0
        ? '请先勾选要导入的行'
        : null;

  return (
    <PageFrame description="货品中心集中维护全局货品编码、组成货品、包装条码和销售状态；该编码同时用于仓库与平台。" route={route}>
      {skuMessage ? <span className="ds-value ds-value--muted">{skuMessage}</span> : null}
      <Section
        action={
          <div className="core-page__section-actions">
            {canViewProducts ? (
              <button className="ds-button" onClick={() => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/products' } }))} type="button">
                货品基础与核算资料（兼容）
              </button>
            ) : null}
            <details>
              <summary>历史仓库编码迁移工具</summary>
              <div className="core-page__section-actions">
                <button className="ds-button" disabled={!canExportWarehouseCodes} onClick={() => void exportWarehouseCodeTemplate()} type="button">
                  导出历史映射
                </button>
                <button className="ds-button" disabled={!canEditSku} onClick={() => warehouseCodeImportInputRef.current?.click()} ref={warehouseCodeImportButtonRef} type="button">
                  导入历史映射
                </button>
                <input
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  aria-label="导入历史仓库编码"
                  className="core-page__file-input"
                  onChange={(event) => void importWarehouseCodeWorkbook(event.target.files?.[0])}
                  ref={warehouseCodeImportInputRef}
                  type="file"
                />
              </div>
            </details>
            <button className="ds-button ds-button--primary" disabled={!canEditSku} onClick={openCreateSkuDrawer} type="button">
              新增货品
            </button>
          </div>
        }
        title="货品列表"
      >
        <DataTable
          columns={skuColumns}
          density="standard"
          filters={[
            {
              key: 'salesDisplayStatus',
              label: '销售状态',
              options: skuSalesDisplayStatusOptions,
              type: 'select'
            }
          ]}
          filterValue={filters}
          frozenLeft={1}
          manualFiltering
          onFilterChange={setFilters}
          onRowClick={openSkuActionMenu}
          onSortChange={setSort}
          preferenceKey="sales-units.main"
          quickSearch
          rowActivationDescription={(row) => `按 Enter 或空格打开 ${String(row.salesUnitId)} 操作选单`}
          rowActivationHasPopup="menu"
          rowKey="salesUnitId"
          rowStatus={salesUnitRowStatus}
          rows={filteredSkuRows}
          sort={sort}
          toolbar={{ columnToggle: true, densityToggle: true, export: { scope: 'sales_units', permission: 'export.excel' } }}
        />
      </Section>
      {skuActionMenu && typeof document !== 'undefined'
        ? createPortal(
            <div
              aria-label={`${String(skuActionMenu.row.salesUnitId)} 操作选单`}
              aria-orientation="vertical"
              className="core-page__row-action-menu"
              onKeyDown={handleSkuActionMenuKeyDown}
              ref={skuActionMenuRef}
              role="menu"
              style={{ left: skuActionMenu.left, top: skuActionMenu.top }}
            >
              <button role="menuitem" type="button" onClick={() => runSkuMenuAction(openViewSkuDrawer)}>
                查看货品
              </button>
              <button disabled={!canEditSku} role="menuitem" type="button" onClick={() => runSkuMenuAction(openEditSkuDrawer)}>
                编辑货品
              </button>
              <button
                className="core-page__row-action-menu-danger"
                disabled={!canEditSku}
                role="menuitem"
                type="button"
                onClick={() => runSkuMenuAction(setSkuDeleteTarget)}
              >
                归档货品
              </button>
            </div>,
            document.body
          )
        : null}
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setSkuViewDrawerOpen(false) },
          ...(canEditSku ? [{ key: 'edit', label: '编辑货品', onClick: () => openEditSkuDrawer(selectedSku), variant: 'primary' as const }] : [])
        ]}
        onClose={() => setSkuViewDrawerOpen(false)}
        open={skuViewDrawerOpen && Boolean(selectedSku)}
        status={salesUnitDisplayStatus(selectedSku)}
        subtitle={String(selectedSku?.salesUnitId ?? '')}
        title="货品详情"
        width="lg"
      >
        <Tabs active={skuDetailTab} items={goodsDetailTabs} onChange={(key) => setSkuDetailTab(key as GoodsDetailTab)} />
        {skuDetailTab === 'overview' ? (
          <div className="core-page__detail-grid">
            <div className="core-page__template-card">
              <span className="ds-value ds-value--muted">货品名称</span>
              <strong>{String(selectedSku?.name ?? '')}</strong>
              <span className="ds-value ds-value--muted">货品编码：{String(selectedSku?.salesUnitId ?? '')}</span>
              <span className="ds-value ds-value--muted">负责人：{String(selectedSku?.owner ?? '')}</span>
            </div>
            <div className="core-page__template-card">
              <span className="ds-value ds-value--muted">组成货品</span>
              <strong>{String(selectedSku?.componentsSummary ?? '') || '未配置组件'}</strong>
              <span className="ds-value ds-value--muted">用于成本测算和库存拆解。</span>
            </div>
            <div className="core-page__template-card">
              <span className="ds-value ds-value--muted">销售状态</span>
              <strong><StatusBadge status={salesUnitDisplayStatus(selectedSku)} size="sm" /></strong>
            </div>
          </div>
        ) : null}
        {skuDetailTab === 'components' ? (
          <div className="core-page__detail-grid">
            <div className="core-page__template-card">
              <span className="ds-value ds-value--muted">组成结构</span>
              <strong>{String(selectedSku?.componentsSummary ?? '')}</strong>
              <span className="ds-value ds-value--muted">用于成本测算和库存拆解。</span>
            </div>
          </div>
        ) : null}
        {skuDetailTab === 'packaging' ? (
          <div className="core-page__detail-grid">
            <div className="core-page__template-card">
              <span className="ds-value ds-value--muted">包装规格</span>
              <strong>{String(selectedSku?.componentsSummary ?? '') || '待维护'}</strong>
              <span className="ds-value ds-value--muted">包装、箱规、重量、体积在货品中心统一补充。</span>
            </div>
            <div className="core-page__template-card">
              <span className="ds-value ds-value--muted">条码</span>
              <strong>待维护</strong>
              <span className="ds-value ds-value--muted">保留给供应链和仓库维护。</span>
            </div>
          </div>
        ) : null}
        {skuDetailTab === 'channel-listings' ? (
          <div className="core-page__detail-grid">
            <div className="core-page__template-card">
              <span className="ds-value ds-value--muted">销售状态</span>
              <strong><StatusBadge status={salesUnitDisplayStatus(selectedSku)} size="sm" /></strong>
            </div>
            <div className="core-page__template-card">
              <span className="ds-value ds-value--muted">组成货品</span>
              <strong>{String(selectedSku?.componentsSummary ?? '') || '未配置组件'}</strong>
              <span className="ds-value ds-value--muted">渠道发布以货品编码为唯一标识。</span>
            </div>
          </div>
        ) : null}
        {skuDetailTab === 'audit-log' ? (
          <div className="core-page__detail-grid">
            <div className="core-page__template-card">
              <span className="ds-value ds-value--muted">最近变更</span>
              <strong>当前会话</strong>
              <span className="ds-value ds-value--muted">{skuMessage ?? '暂无新的货品变更记录。'}</span>
            </div>
          </div>
        ) : null}
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: () => setSkuDrawerMode(null) },
          { key: 'save', label: skuDrawerMode === 'create' ? '新增货品' : '保存货品', onClick: () => void saveSkuDrawer(), variant: 'primary' }
        ]}
        onClose={() => setSkuDrawerMode(null)}
        open={skuDrawerMode !== null}
        subtitle={skuDrawerMode === 'create' ? '补充必要参数；组成货品可留空' : skuForm.salesUnitId}
        title={skuDrawerMode === 'create' ? '新增货品' : '编辑货品'}
        width="lg"
      >
        <div className="core-page__write-grid">
          <label className="core-page__write-field">
            <span>货品名称</span>
            <input className="ds-input" value={skuForm.name} onChange={(event) => setSkuForm((form) => ({ ...form, name: event.target.value }))} />
          </label>
          <label className="core-page__write-field">
            <span>货品编码</span>
            <input className="ds-input" value={skuForm.salesUnitId} onChange={(event) => setSkuForm((form) => ({ ...form, salesUnitId: event.target.value }))} />
          </label>
          <div className="core-page__write-field core-page__write-field--wide">
            <span>组成货品</span>
            <div className="core-page__component-list">
              {productOptions.length === 0 ? <span className="ds-value ds-value--muted">暂无可选货品。</span> : null}
              {productOptions.map((product) => {
                const component = componentForProduct(product.productId);
                const checked = Boolean(component);
                return (
                  <div className="core-page__component-row" key={product.productId}>
                    <label className="core-page__component-choice">
                      <input
                        aria-label={`${product.productName} ${product.productCode}`}
                        checked={checked}
                        onChange={(event) => toggleSkuProductComponent(product, event.target.checked)}
                        type="checkbox"
                      />
                      <span>
                        <strong>{product.productName}</strong>
                        <small>{product.productCode}</small>
                      </span>
                    </label>
                    {checked && component ? (
                      <label className="core-page__write-field">
                        <span>件数</span>
                        <QuantityStepper value={component.quantity} onChange={(value) => updateSkuProductQuantity(product.productId, value)} />
                      </label>
                    ) : (
                      <span className="ds-value ds-value--muted">未选择</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <label className="core-page__write-field">
            <span>负责人</span>
            <OwnerSelect options={skuOwnerSelectOptions} value={skuForm.owner} onChange={(value) => setSkuForm((form) => ({ ...form, owner: value }))} />
          </label>
          <label className="core-page__write-field">
            <span>销售状态</span>
            <Select
              ariaLabel="销售状态"
              onValueChange={(listingStatus) => {
                setSkuSalesStatusDirty(true);
                setSkuForm((form) => ({
                  ...form,
                  listingStatus,
                  status: salesUnitStatusFromListingStatus(listingStatus, form.status)
                }));
              }}
              options={[
                ...(skuForm.status === '已归档' ? [{ label: '已归档', value: '已归档' }] : []),
                { label: '启用', value: '启用' },
                { label: '停用', value: '停用' }
              ]}
              value={skuForm.listingStatus}
            />
          </label>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          {
            key: 'cancel',
            label: '取消',
            onClick: () => {
              setWarehouseCodePreview(null);
              setSelectedWarehouseCodeRows(new Set());
            }
          },
          { key: 'confirm', label: '确认导入', disabled: Boolean(warehouseCodeImportBlockReason), onClick: () => void confirmWarehouseCodeImport(), variant: 'primary' }
        ]}
        onClose={() => {
          setWarehouseCodePreview(null);
          setSelectedWarehouseCodeRows(new Set());
        }}
        open={Boolean(warehouseCodePreview)}
        subtitle={warehouseCodePreview ? `共 ${warehouseCodePreview.counts.total} 行，已选择 ${selectedWarehouseCodeRowCount} 行` : undefined}
        title="导入仓库编码确认"
        width="xl"
      >
        {warehouseCodePreview ? (
          <div className="core-page__warehouse-import">
            <div className="core-page__import-summary">
              <div className="core-page__template-card">
                <span className="ds-value ds-value--muted">总行数</span>
                <strong>{warehouseCodePreview.counts.total}</strong>
              </div>
              <div className="core-page__template-card">
                <span className="ds-value ds-value--muted">新增</span>
                <strong>{warehouseCodePreview.counts.create}</strong>
              </div>
              <div className="core-page__template-card">
                <span className="ds-value ds-value--muted">修改/覆盖</span>
                <strong>{warehouseCodePreview.counts.update}</strong>
              </div>
              <div className="core-page__template-card">
                <span className="ds-value ds-value--muted">错误</span>
                <strong>{warehouseCodePreview.counts.error}</strong>
              </div>
            </div>
            <label className="core-page__checkbox">
              <input checked={allEligibleWarehouseCodeRowsSelected} onChange={(event) => toggleAllWarehouseCodeRows(event.target.checked)} type="checkbox" />
              <span>全选可导入行</span>
            </label>
            {warehouseCodeImportBlockReason ? <span className="ds-value ds-value--muted">{warehouseCodeImportBlockReason}</span> : null}
            <div className="core-page__warehouse-rows">
              {warehouseCodePreview.rows.map((row) => {
                const rowKey = warehouseCodePreviewRowKey(row);
                const eligible = warehouseCodeRowIsEligible(row);
                const checked = eligible && selectedWarehouseCodeRows.has(rowKey);
                const changedFields = warehouseCodeChangedFields(row);
                const maintenanceHint = warehouseCodeMaintenanceHint(row);
                return (
                  <div className={`core-page__warehouse-row core-page__warehouse-row--${row.action}`} key={rowKey}>
                    <label className="core-page__warehouse-row-check">
                      <input
                        aria-label={eligible ? `选择第 ${row.rowNo} 行` : `第 ${row.rowNo} 行不可选择`}
                        checked={checked}
                        disabled={!eligible}
                        onChange={(event) => toggleWarehouseCodeRow(row, event.target.checked)}
                        type="checkbox"
                      />
                    </label>
                    <div className="core-page__warehouse-row-body">
                      <div className="core-page__warehouse-row-head">
                        <strong>第 {row.rowNo} 行</strong>
                        <span className={`core-page__warehouse-action core-page__warehouse-action--${row.action}`}>{warehouseCodeActionLabel(row.action)}</span>
                      </div>
                      <div className="core-page__warehouse-row-values">
                        <span>{row.productName || '—'}</span>
                        <span>{row.shippingCode || '—'}</span>
                        <span>{row.warehouseName || '—'}</span>
                      </div>
                      {changedFields.length > 0 ? (
                        <div className="core-page__warehouse-diffs">
                          {changedFields.map((field) => (
                            <div className="core-page__warehouse-diff" key={field.key}>
                              <span>{field.label}</span>
                              <span>{field.previous || '—'}</span>
                              <span aria-hidden>→</span>
                              <strong>{field.next || '—'}</strong>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {row.warnings && row.warnings.length > 0 ? <div className="core-page__warehouse-warnings">{row.warnings.join('；')}</div> : null}
                      {row.errors.length > 0 ? <div className="core-page__warehouse-errors">{row.errors.join('；')}</div> : null}
                      {maintenanceHint ? <div className="core-page__warehouse-warnings">{maintenanceHint}</div> : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </DetailDrawer>
      <ConfirmDialog
        confirmText="归档货品"
        description={`归档货品：${String(skuDeleteTarget?.salesUnitId ?? '')} 不再出现在默认货品列表，历史销售、库存、报价和兼容映射引用会保留；若后端判定无引用，可能直接物理删除。`}
        onCancel={() => setSkuDeleteTarget(null)}
        onConfirm={() => {
          if (skuDeleteTarget) {
            void deleteSku(skuDeleteTarget);
          }
        }}
        open={Boolean(skuDeleteTarget)}
        risk="danger"
        title="归档货品"
      />
    </PageFrame>
  );
}
export function InventoryFulfillmentPage({ route }: { route: RouteDefinition }) {
  const canManageInventory = usePermission('inventory.manage');
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [sort, setSort] = useState<SortState>({ field: 'productCode', direction: 'asc' });
  const [previewSort, setPreviewSort] = useState<SortState>({ field: 'productName', direction: 'asc' });
  const [warehouseSort, setWarehouseSort] = useState<SortState>({ field: 'name', direction: 'asc' });
  const [warehouseProductSort, setWarehouseProductSort] = useState<SortState>({ field: 'productDisplayName', direction: 'asc' });
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [productRows, setProductRows] = useState<ProductListRecord[]>([]);
  const [warehouseId, setWarehouseId] = useState('all');
  const [showArchivedWarehouses, setShowArchivedWarehouses] = useState(false);
  const [selectedManagedWarehouseId, setSelectedManagedWarehouseId] = useState<string | null>(null);
  const [warehouseProducts, setWarehouseProducts] = useState<WarehouseProductTableRow[]>([]);
  const [warehouseProductsLoading, setWarehouseProductsLoading] = useState(false);
  const [warehouseFormMode, setWarehouseFormMode] = useState<WarehouseFormMode | null>(null);
  const [warehouseForm, setWarehouseForm] = useState<WarehouseInput>(emptyWarehouseForm);
  const [warehouseSaving, setWarehouseSaving] = useState(false);
  const [warehouseArchiveTarget, setWarehouseArchiveTarget] = useState<WarehouseRecord | null>(null);
  const [cutoffDate, setCutoffDate] = useState(() => todayDateInputValue());
  const [snapshotRows, setSnapshotRows] = useState<ProductTableRow[]>([]);
  const [previewRows, setPreviewRows] = useState<ProductTableRow[]>([]);
  const [pasteText, setPasteText] = useState('');
  const [inventoryMessage, setInventoryMessage] = useState<string | null>(null);
  const [warehouseMessage, setWarehouseMessage] = useState<string | null>(null);
  const selectedWarehouseName = warehouseId === 'all' ? '全部仓库' : String(warehouses.find((warehouse) => warehouse.id === warehouseId)?.name ?? warehouseId);
  const selectedManagedWarehouse = selectedManagedWarehouseId ? warehouses.find((warehouse) => warehouse.id === selectedManagedWarehouseId) : null;
  const inventoryRows = sortedRows(
    snapshotRows.filter((row) => {
      const keyword = String(filters.keyword ?? '').trim();
      const status = String(filters.status ?? '');
      const warehouseName = String(filters.warehouseName ?? '');
      return (
        (!keyword || String(row.productName).includes(keyword) || String(row.productCode).includes(keyword)) &&
        (!status || row.status === status) &&
        (!warehouseName || row.warehouseName === warehouseName)
      );
    }),
    sort
  );
  const visiblePreviewRows = sortedRows(previewRows, previewSort);
  const visibleWarehouseRows = sortedRows(warehouses, warehouseSort);
  const visibleWarehouseProducts = sortedRows(warehouseProducts, warehouseProductSort);
  const totalPieces = snapshotRows.reduce((sum, row) => sum + Number(row.pieceQuantity ?? 0), 0);
  const totalBoxes = snapshotRows.reduce((sum, row) => sum + Number(row.boxQuantity ?? 0), 0);
  const valueRows = snapshotRows.filter((row) => typeof row.remainingValue === 'number');
  const totalValue = valueRows.reduce((sum, row) => sum + Number(row.remainingValue ?? 0), 0);
  const productCount = new Set(snapshotRows.map((row) => String(row.productId ?? '')).filter(Boolean)).size;
  const warehouseOptions = [
    { label: '全部仓库', value: 'all' },
    ...warehouses.map((warehouse) => ({ label: String(warehouse.name ?? warehouse.id), value: String(warehouse.id) }))
  ];
  const inventoryProductOptions = productRows
    .filter((product) => product.status !== '归档')
    .map((product) => ({ productId: product.productId, productCode: normalizeProductCodeInput(product.productCode), productName: product.productName }));
  const inventoryComboboxOptions = inventoryProductOptions.map((product) => ({
    label: `${product.productCode} ${product.productName}`,
    value: product.productCode
  }));
  const showWarehouseProductValueColumns = warehouseProducts.some((row) => 'currentCost' in row || 'remainingValue' in row);

  const reloadWarehouses = useCallback(async () => {
    const response = await listWarehouses({ includeArchived: showArchivedWarehouses });
    setWarehouses(response.data);
  }, [showArchivedWarehouses]);

  const reloadInventory = useCallback(async () => {
    const response = await listInventorySnapshots({ cutoffDate, warehouseId: warehouseId === 'all' ? undefined : warehouseId });
    setSnapshotRows(response.data);
  }, [cutoffDate, warehouseId]);

  useEffect(() => {
    void reloadWarehouses()
      .catch(() => setInventoryMessage('仓库主数据加载失败，请检查权限。'));
  }, [reloadWarehouses]);

  useEffect(() => {
    if (!canManageInventory) {
      setProductRows([]);
      return;
    }
    void listProducts()
      .then((response) => setProductRows(response.data))
      .catch(() => setInventoryMessage('产品主数据加载失败，未匹配库存行暂不能手工指定产品。'));
  }, [canManageInventory]);

  useEffect(() => {
    void reloadInventory().catch(() => setInventoryMessage('库存快照加载失败，请检查权限或日期格式。'));
  }, [reloadInventory]);

  async function openWarehouseProducts(warehouse: WarehouseRecord) {
    const id = String(warehouse.id);
    setSelectedManagedWarehouseId(id);
    setWarehouseProductsLoading(true);
    setWarehouseMessage(`正在加载 ${warehouse.name} 的产品清单...`);
    try {
      const response = await listWarehouseProducts(id);
      setWarehouseProducts(
        response.data.map((row, index) => ({
          ...row,
          productRowKey: [
            row.warehouseId,
            row.productId || row.productCode || row.reportProductName || 'warehouse-code',
            Array.isArray(row.shippingCodes) ? row.shippingCodes.join('|') : '',
            index
          ].join('::'),
          productDisplayName: String(row.productName || row.reportProductName || '未匹配产品'),
          sourceLabel: row.source === 'warehouse_code' ? '发货编码映射' : '库存快照',
          shippingCodesText: Array.isArray(row.shippingCodes) && row.shippingCodes.length > 0 ? row.shippingCodes.join('、') : ''
        }))
      );
      setWarehouseMessage(`${warehouse.name} 产品清单已加载。`);
    } catch (error) {
      setWarehouseProducts([]);
      setWarehouseMessage(error instanceof Error ? `仓库产品清单加载失败：${error.message}` : '仓库产品清单加载失败，请检查权限。');
    } finally {
      setWarehouseProductsLoading(false);
    }
  }

  function openCreateWarehouse() {
    setWarehouseForm(emptyWarehouseForm);
    setWarehouseFormMode('create');
    setWarehouseMessage(null);
  }

  function openEditWarehouse(warehouse: WarehouseRecord) {
    const statusLabel = warehouseStatusLabel(warehouse.status);
    setWarehouseForm({
      name: warehouse.name,
      code: warehouse.code ?? '',
      status: statusLabel === '启用' ? '启用' : '停用',
      region: warehouse.region ?? '',
      type: warehouse.type ?? ''
    });
    setWarehouseFormMode('edit');
    setSelectedManagedWarehouseId(String(warehouse.id));
    setWarehouseMessage(null);
  }

  function updateWarehouseForm(field: keyof WarehouseInput, value: string) {
    setWarehouseForm((current) => ({ ...current, [field]: value }));
    setWarehouseMessage(null);
  }

  async function saveWarehouseForm() {
    if (!canManageInventory) {
      setWarehouseMessage('当前账号没有仓库管理权限。');
      return;
    }
    const editingWarehouse = warehouseFormMode === 'edit' && Boolean(selectedManagedWarehouseId);
    const payload = normalizedWarehouseInput(warehouseForm, { includeEmptyProfileFields: editingWarehouse });
    if (!payload.name) {
      setWarehouseMessage('仓库名称必填。');
      return;
    }
    setWarehouseSaving(true);
    try {
      const response =
        editingWarehouse && selectedManagedWarehouseId
          ? await updateWarehouse(selectedManagedWarehouseId, { name: payload.name, status: payload.status, region: payload.region, type: payload.type })
          : await createWarehouse(payload);
      await reloadWarehouses();
      setWarehouseFormMode(null);
      setWarehouseMessage(`${response.data.name} 已保存。`);
    } catch (error) {
      setWarehouseMessage(warehouseErrorMessage(error));
    } finally {
      setWarehouseSaving(false);
    }
  }

  async function confirmArchiveWarehouse() {
    if (!warehouseArchiveTarget) {
      return;
    }
    setWarehouseSaving(true);
    try {
      const response = await archiveWarehouse(warehouseArchiveTarget.id);
      const warehousesResponse = await listWarehouses({ includeArchived: true });
      setShowArchivedWarehouses(true);
      setWarehouses(warehousesResponse.data);
      setWarehouseArchiveTarget(null);
      setWarehouseMessage(`${response.data.name} 已归档，不会被物理删除。`);
    } catch (error) {
      setWarehouseMessage(warehouseErrorMessage(error));
    } finally {
      setWarehouseSaving(false);
    }
  }

  const warehouseColumns: Column<WarehouseRecord>[] = [
    { key: 'name', sortable: true, title: '仓库名称', width: 180 },
    { key: 'code', sortable: true, title: '编码', width: 140 },
    { key: 'region', sortable: true, title: '区域', width: 120 },
    { key: 'type', sortable: true, title: '类型', width: 120 },
    {
      key: 'status',
      sortable: true,
      title: '状态',
      width: 112,
      render: (row) => <StatusBadge label={warehouseStatusLabel(row.status)} status={warehouseStatusSemantic(row.status)} size="sm" />
    },
    { key: 'productCount', sortable: true, title: '产品数', type: 'quantity', width: 112 },
    {
      key: 'actions',
      reorderable: false,
      title: '操作',
      width: 220,
      render: (row) => {
        const archived = warehouseStatusLabel(row.status) === '已归档';
        return (
          <div className="core-page__row-actions">
            <button
              className="ds-button"
              onClick={(event) => {
                event.stopPropagation();
                void openWarehouseProducts(row);
              }}
              type="button"
            >
              查看产品
            </button>
            {canManageInventory && !archived ? (
              <>
                <button
                  className="ds-button ds-button--secondary"
                  onClick={(event) => {
                    event.stopPropagation();
                    openEditWarehouse(row);
                  }}
                  type="button"
                >
                  编辑
                </button>
                <button
                  className="ds-button ds-button--danger"
                  onClick={(event) => {
                    event.stopPropagation();
                    setWarehouseArchiveTarget(row);
                  }}
                  type="button"
                >
                  归档
                </button>
              </>
            ) : null}
          </div>
        );
      }
    }
  ];

  const warehouseProductColumns: Column<WarehouseProductTableRow>[] = [
    { key: 'productCode', sortable: true, title: '产品编码', width: 140 },
    { key: 'productDisplayName', sortable: true, title: '产品', width: 180 },
    { key: 'reportProductName', sortable: true, title: '报表品名', width: 180 },
    { key: 'sourceLabel', sortable: true, title: '来源', width: 128 },
    { key: 'shippingCodesText', sortable: true, title: '发货编码', width: 180 },
    { key: 'pieceQuantity', sortable: true, title: '散件数', type: 'quantity', width: 112 },
    { key: 'boxQuantity', sortable: true, title: '箱数', type: 'quantity', width: 112 },
    { key: 'unitsPerBox', sortable: true, title: '箱规', type: 'quantity', width: 112 },
    { key: 'expiryDate', sortable: true, title: '有效期', width: 120 },
    { key: 'productionDate', sortable: true, title: '生产日期', width: 120 },
    ...(showWarehouseProductValueColumns
      ? ([
          { key: 'currentCost', sortable: true, title: '当前成本', type: 'money', width: 120 },
          { key: 'remainingValue', sortable: true, title: '剩余货值', type: 'money', width: 120 }
        ] as Column<WarehouseProductTableRow>[])
      : []),
    { key: 'remark', title: '备注', width: 180 },
    { key: 'status', sortable: true, title: '状态', type: 'status', width: 112 }
  ];

  function parsedPasteRows() {
    return pasteText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => !line.includes('货物名称') && !line.includes('合计'))
      .map((line) => {
        const cells = line.split(/\t|,/).map((cell) => cell.trim());
        const offset = cells.length >= 8 ? 1 : 0;
        return {
          warehouseName: cells[offset] || selectedWarehouseName,
          productName: cells[offset + 1] ?? '',
          unitsPerBox: cells[offset + 2] || undefined,
          pieceQuantity: cells[offset + 3] ?? '',
          boxQuantity: cells[offset + 4] ?? '',
          expiryDate: cells[offset + 5] ?? '',
          remark: cells[offset + 6] ?? ''
        };
      });
  }

  async function previewInventoryRows() {
    if (!canManageInventory) {
      setInventoryMessage('当前账号没有库存写入权限。');
      return;
    }
    const rows = parsedPasteRows();
    if (rows.length === 0) {
      setInventoryMessage('请先粘贴库存表格行。');
      return;
    }
    try {
      const response = await previewInventorySnapshot({ cutoffDate, rows });
      setPreviewRows(
        Array.isArray(response.data.rows)
          ? (response.data.rows as ProductTableRow[]).map((row, index) => ({
              ...row,
              previewRowId: `${String(row.warehouseId ?? row.warehouseName ?? 'warehouse')}::${String(row.reportProductName ?? row.productName ?? 'product')}::${index}`,
              inventoryProductInput: String(row.productCode ?? row.productId ?? ''),
              skip: false
            }))
          : []
      );
      setInventoryMessage(`检查完成：共 ${Array.isArray(response.data.rows) ? response.data.rows.length : 0} 行；未匹配产品需补充后再确认。`);
    } catch (error) {
      setPreviewRows([]);
      setInventoryMessage(`库存导入检查失败：${getApiErrorMessage(error, '请检查库存表格列格式和权限。')} 请检查列格式。`);
    }
  }

  function productForInventoryInput(value: string) {
    const normalized = normalizeProductCodeInput(value);
    return inventoryProductOptions.find(
      (product) => product.productId === value || normalizeProductCodeInput(product.productCode) === normalized || product.productName === value.trim()
    );
  }

  function updatePreviewProduct(rowId: string, value: string) {
    const product = productForInventoryInput(value);
    setPreviewRows((currentRows) =>
      currentRows.map((row) => {
        if (String(row.previewRowId) !== rowId) {
          return row;
        }
        return product
          ? {
              ...row,
              inventoryProductInput: product.productCode,
              productId: product.productId,
              productCode: product.productCode,
              productName: product.productName,
              matchStatus: row.matchStatus === 'unmatched' ? 'manual' : row.matchStatus,
              skip: false
            }
          : {
              ...row,
              inventoryProductInput: value,
              productId: '',
              productCode: '',
              productName: String(row.reportProductName ?? row.productName ?? ''),
              matchStatus: 'unmatched',
              skip: false
            };
      })
    );
  }

  function togglePreviewSkip(rowId: string, skip: boolean) {
    setPreviewRows((currentRows) =>
      currentRows.map((row) =>
        String(row.previewRowId) === rowId
          ? {
              ...row,
              skip,
              matchStatus: skip ? 'skipped' : row.productId ? (row.matchStatus === 'skipped' ? 'manual' : row.matchStatus) : 'unmatched'
            }
          : row
      )
    );
  }

  function unresolvedPreviewRows() {
    return previewRows.filter((row) => row.skip !== true && row.skip !== 'true' && !String(row.productId ?? '').trim());
  }

  function updateCutoffDate(value: string) {
    setCutoffDate(value);
    if (previewRows.length > 0) {
      setPreviewRows([]);
      setInventoryMessage('截止日期已变更，请重新检查。');
    }
  }

  async function confirmPreviewRows() {
    if (!canManageInventory) {
      setInventoryMessage('当前账号没有库存写入权限。');
      return;
    }
    if (previewRows.length === 0) {
      setInventoryMessage('请先开始导入并完成检查。');
      return;
    }
    const unresolvedRows = unresolvedPreviewRows();
    if (unresolvedRows.length > 0) {
      setInventoryMessage(`还有 ${unresolvedRows.length} 行未处理，请补全匹配产品或将这些行标记为跳过后再确认。`);
      return;
    }
    try {
      await confirmInventorySnapshot({ cutoffDate, rows: previewRows });
      await reloadInventory();
      setPreviewRows([]);
      setInventoryMessage(`${cutoffDate} 库存快照已确认；同仓同日数据已按本次检查结果整体校正。`);
    } catch (error) {
      setInventoryMessage(`库存写入失败：${getApiErrorMessage(error, '请检查待导入行和权限。')}`);
    }
  }

  return (
    <PageFrame description="按产品维度查看每日库存快照，并按仓库校正覆盖。" route={route}>
      <Section title="库存状态总览">
        <div className="core-page__import-summary">
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">当前仓库</span>
            <strong>{selectedWarehouseName}</strong>
            <span className="ds-value ds-value--muted">{cutoffDate}</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">覆盖产品</span>
            <strong>{productCount}</strong>
            <span className="ds-value ds-value--muted">核算编码来自兼容基础资料。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">散件 / 箱数</span>
            <strong>{totalPieces}</strong>
            <span className="ds-value ds-value--muted">{totalBoxes} 箱/盒</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">剩余货值</span>
            <strong>{valueRows.length > 0 ? `¥${totalValue.toFixed(2)}` : '无权限'}</strong>
            <span className="ds-value ds-value--muted">按当前成本版本估算。</span>
          </div>
        </div>
      </Section>
      <Section
        action={
          <div className="core-page__inline">
            <label className="core-page__checkbox">
              <input checked={showArchivedWarehouses} onChange={(event) => setShowArchivedWarehouses(event.target.checked)} type="checkbox" />
              <span>显示已归档</span>
            </label>
            {canManageInventory ? (
              <button className="ds-button ds-button--primary" onClick={openCreateWarehouse} type="button">
                新增仓库
              </button>
            ) : null}
            {warehouseMessage ? <span className="ds-value ds-value--muted">{warehouseMessage}</span> : null}
          </div>
        }
        title="仓库管理"
      >
        <DataTable
          columns={warehouseColumns}
          density="compact"
          emptyState={{ title: '暂无仓库', description: '当前权限或筛选下没有可查看的仓库主数据。' }}
          filters={[
            {
              key: 'status',
              label: '状态',
              match: (row, value) => !value || warehouseStatusLabel(row.status) === String(value),
              options: [
                { label: '启用', value: '启用' },
                { label: '停用', value: '停用' },
                { label: '已归档', value: '已归档' }
              ],
              type: 'select'
            }
          ]}
          onRowClick={openWarehouseProducts}
          onSortChange={setWarehouseSort}
          preferenceKey="inventory.warehouses"
          quickSearch
          rowKey="id"
          rowStatus={warehouseRowStatus}
          rows={visibleWarehouseRows}
          sort={warehouseSort}
          toolbar={{ columnToggle: true, densityToggle: true }}
        />
      </Section>
      <Section
        action={selectedManagedWarehouse ? <StatusBadge label={warehouseStatusLabel(selectedManagedWarehouse.status)} status={warehouseStatusSemantic(selectedManagedWarehouse.status)} size="sm" /> : null}
        title={selectedManagedWarehouse ? `${selectedManagedWarehouse.name} 产品清单` : '仓库产品清单'}
      >
        <DataTable
          columns={warehouseProductColumns}
          density="compact"
          emptyState={{
            title: selectedManagedWarehouse ? '该仓库暂无产品记录' : '请选择仓库',
            description: selectedManagedWarehouse ? '该仓库当前没有库存快照或发货编码映射记录。' : '在仓库管理列表点击“查看产品”后展示该仓库产品。'
          }}
          filters={[
            {
              key: 'sourceLabel',
              label: '来源',
              options: [
                { label: '库存快照', value: '库存快照' },
                { label: '发货编码映射', value: '发货编码映射' }
              ],
              type: 'select'
            },
            {
              key: 'status',
              label: '状态',
              options: Array.from(new Set(warehouseProducts.map((row) => String(row.status ?? '')).filter(Boolean))).map((value) => ({ label: value, value })),
              type: 'select'
            }
          ]}
          loading={warehouseProductsLoading}
          onSortChange={setWarehouseProductSort}
          preferenceKey="inventory.warehouse-products"
          quickSearch
          rowKey="productRowKey"
          rowStatus={(row) => (row.source === 'warehouse_code' ? 'pending' : String(row.status ?? '') === '库存预警' ? 'warning' : 'active')}
          rows={visibleWarehouseProducts}
          sort={warehouseProductSort}
          toolbar={{ columnToggle: true, densityToggle: true }}
        />
      </Section>
      <Section
        action={
          <div className="core-page__inline">
            <label className="core-page__inline-control">
              <span className="ds-value ds-value--muted">截止日期</span>
              <DatePicker ariaLabel="截止日期" onValueChange={updateCutoffDate} value={cutoffDate} />
            </label>
            <label className="core-page__inline-control">
              <span className="ds-value ds-value--muted">仓库</span>
              <Select ariaLabel="仓库" onValueChange={setWarehouseId} options={warehouseOptions} value={warehouseId} />
            </label>
            {inventoryMessage ? <span className="ds-value ds-value--muted">{inventoryMessage}</span> : null}
          </div>
        }
        title="库存"
      >
        <DataTable
          columns={[
            { key: 'productCode', sortable: true, title: '产品编码' },
            { key: 'productName', sortable: true, title: '产品' },
            { key: 'warehouseName', sortable: true, title: '仓库' },
            { key: 'pieceQuantity', sortable: true, title: '散件数', type: 'quantity' },
            { key: 'boxQuantity', sortable: true, title: '箱数', type: 'quantity' },
            { key: 'unitsPerBox', sortable: true, title: '箱规', type: 'quantity' },
            { key: 'expiryDate', sortable: true, title: '有效期' },
            { key: 'productionDate', sortable: true, title: '生产日期' },
            { key: 'remainingValue', sensitive: snapshotRows.some((row) => !('remainingValue' in row)), sortable: true, title: '剩余货值', type: 'money' },
            { key: 'remark', title: '备注' },
            { key: 'status', sortable: true, title: '状态', type: 'status' }
          ]}
          density="compact"
          emptyState={{ title: '暂无库存记录', description: '当前筛选没有命中产品库存。' }}
          filters={[
            {
              key: 'warehouseName',
              label: '仓库',
              type: 'select',
              options: warehouseOptions.filter((option) => option.value !== 'all').map((option) => ({ label: option.label, value: option.label }))
            },
            {
              key: 'status',
              label: '状态',
              type: 'select',
              options: [
                { label: '启用', value: '启用' },
                { label: '库存预警', value: '库存预警' }
              ]
            }
          ]}
          filterValue={filters}
          manualFiltering
          onFilterChange={setFilters}
          onSortChange={setSort}
          preferenceKey="inventory.snapshots"
          quickSearch
          rowKey="id"
          rowStatus={(row) => (String(row.status ?? '') === '库存预警' ? 'warning' : 'active')}
          rows={inventoryRows}
          sort={sort}
          toolbar={{ columnToggle: true, densityToggle: true, export: { scope: 'inventory_products', permission: 'export.excel' } }}
        />
      </Section>
      <Section
        action={
          <div className="core-page__inline">
            <button className="ds-button ds-button--secondary" disabled={!canManageInventory} onClick={() => void previewInventoryRows()} type="button">
              开始导入
            </button>
            <button className="ds-button ds-button--primary" disabled={!canManageInventory} onClick={() => void confirmPreviewRows()} type="button">
              确认导入
            </button>
          </div>
        }
        title="每日库存粘贴导入"
      >
        <textarea
          className="ds-input"
          onChange={(event) => setPasteText(event.target.value)}
          placeholder="粘贴 Excel 行：序号 仓库 货物名称 箱规 瓶&条 箱&盒 有效期 备注"
          rows={5}
          value={pasteText}
        />
        <DataTable
          columns={[
            { key: 'warehouseName', sortable: true, title: '仓库' },
            { key: 'reportProductName', sortable: true, title: '报表品名' },
            { key: 'productCode', sortable: true, title: '匹配产品编码' },
            { key: 'productName', sortable: true, title: '匹配产品' },
            {
              key: 'inventoryProductInput',
              title: '手工处理',
              render: (row) => {
                if (row.matchStatus !== 'unmatched' && row.matchStatus !== 'manual' && row.matchStatus !== 'skipped') {
                  return <span className="ds-value ds-value--muted">自动匹配</span>;
                }
                const rowId = String(row.previewRowId);
                const reportProductName = String(row.reportProductName ?? row.productName ?? '库存行');
                return (
                  <div className="core-page__row-actions">
                    <Combobox
                      ariaLabel={`${reportProductName}匹配产品`}
                      disabled={row.skip === true}
                      onChange={(value) => updatePreviewProduct(rowId, value)}
                      options={inventoryComboboxOptions}
                      placeholder="选择产品"
                      value={String(row.inventoryProductInput ?? row.productId ?? '')}
                    />
                    <label className="core-page__inline-control">
                      <input
                        aria-label={`跳过 ${reportProductName}`}
                        checked={row.skip === true || row.skip === 'true'}
                        onChange={(event) => togglePreviewSkip(rowId, event.target.checked)}
                        type="checkbox"
                      />
                      <span>跳过</span>
                    </label>
                  </div>
                );
              }
            },
            { key: 'pieceQuantity', sortable: true, title: '散件数', type: 'quantity' },
            { key: 'boxQuantity', sortable: true, title: '箱数', type: 'quantity' },
            { key: 'unitsPerBox', sortable: true, title: '箱规', type: 'quantity' },
            { key: 'expiryDate', sortable: true, title: '有效期' },
            { key: 'matchStatus', sortable: true, title: '匹配状态', type: 'status' }
          ]}
          density="compact"
          emptyState={{ title: '暂无检查结果', description: '粘贴库存表格行后开始导入。' }}
          onSortChange={setPreviewSort}
          preferenceKey="inventory.import-preview"
          rowKey="previewRowId"
          rowStatus={(row) => (row.skip === true ? 'disabled' : row.matchStatus === 'unmatched' ? 'warning' : 'active')}
          rows={visiblePreviewRows}
          sort={previewSort}
          toolbar={{ densityToggle: true }}
        />
      </Section>
      <Modal
        closeOnBackdrop={!warehouseSaving}
        closeOnEscape={!warehouseSaving}
        description={warehouseFormMode === 'edit' ? '调整仓库名称、区域、类型和启停状态。' : '创建仓库主数据后可在库存导入和清单中使用。'}
        onOpenChange={(open) => {
          if (!open && !warehouseSaving) {
            setWarehouseFormMode(null);
          }
        }}
        open={warehouseFormMode !== null}
        title={warehouseFormMode === 'edit' ? '编辑仓库' : '新增仓库'}
      >
        <div className="core-page__modal-shell">
          <div className="core-page__modal-header">
            <h2>{warehouseFormMode === 'edit' ? '编辑仓库' : '新增仓库'}</h2>
            <span className="ds-value ds-value--muted">
              {warehouseFormMode === 'edit' ? '仓库资料会直接影响库存筛选与仓库清单展示。' : '编码可留空；保存后由后端做唯一性校验。'}
            </span>
          </div>
          <div className="core-page__modal-body ds-scrollarea">
            <div className="core-page__write-grid">
              <label className="core-page__write-field">
                <span>仓库名称</span>
                <input className="ds-input" onChange={(event) => updateWarehouseForm('name', event.target.value)} value={warehouseForm.name ?? ''} />
              </label>
              <label className="core-page__write-field">
                <span>仓库编码</span>
                <input
                  className="ds-input"
                  disabled={warehouseFormMode === 'edit'}
                  onChange={(event) => updateWarehouseForm('code', event.target.value)}
                  placeholder="可选"
                  value={warehouseForm.code ?? ''}
                />
              </label>
              <label className="core-page__write-field">
                <span>区域</span>
                <input
                  className="ds-input"
                  onChange={(event) => updateWarehouseForm('region', event.target.value)}
                  placeholder="可选"
                  value={warehouseForm.region ?? ''}
                />
              </label>
              <label className="core-page__write-field">
                <span>类型</span>
                <input
                  className="ds-input"
                  onChange={(event) => updateWarehouseForm('type', event.target.value)}
                  placeholder="可选"
                  value={warehouseForm.type ?? ''}
                />
              </label>
              <label className="core-page__write-field">
                <span>状态</span>
                <Select
                  ariaLabel="状态"
                  onValueChange={(nextValue) => updateWarehouseForm('status', nextValue)}
                  options={[
                    { label: '启用', value: '启用' },
                    { label: '停用', value: '停用' }
                  ]}
                  value={warehouseForm.status ?? '启用'}
                />
              </label>
            </div>
            {warehouseMessage ? <span className="ds-value ds-value--muted">{warehouseMessage}</span> : null}
          </div>
          <div className="core-page__modal-footer">
            <button className="ds-button" disabled={warehouseSaving} onClick={() => setWarehouseFormMode(null)} type="button">
              取消
            </button>
            <button className="ds-button ds-button--primary" disabled={warehouseSaving} onClick={() => void saveWarehouseForm()} type="button">
              {warehouseSaving ? '保存中' : '保存仓库'}
            </button>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        confirmText="确认归档"
        description={`归档后 ${String(warehouseArchiveTarget?.name ?? '')} 会保留历史库存与引用，不会被彻底删除；需要查看时可打开“显示已归档”。`}
        loading={warehouseSaving}
        onCancel={() => setWarehouseArchiveTarget(null)}
        onConfirm={() => void confirmArchiveWarehouse()}
        open={Boolean(warehouseArchiveTarget)}
        risk="danger"
        title="归档仓库"
      />
    </PageFrame>
  );
}

function currentLocalSettlementMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

const defaultSettlementMonth = currentLocalSettlementMonth();

export function MonthClosePage({ route, initialSettlementMonth }: { route: RouteDefinition; initialSettlementMonth?: string }) {
  const canLockMonth = usePermission('monthClose.lock');
  const [settlementMonth, setSettlementMonth] = useState(initialSettlementMonth || defaultSettlementMonth);
  const [monthCloseResult, setMonthCloseResult] = useState<Record<string, unknown> | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false);
  const [lockSaving, setLockSaving] = useState(false);
  const monthLock = useMonthCloseLock(settlementMonth);
  useEffect(() => {
    setSettlementMonth(initialSettlementMonth || defaultSettlementMonth);
    setMonthCloseResult(null);
    setMessage(null);
    setLockConfirmOpen(false);
  }, [initialSettlementMonth]);
  // A fresh create/lock action is authoritative for the month the user just acted on;
  // otherwise fall back to the backend state fetched for the queried month.
  const lockedForView =
    monthCloseResult && monthCloseResult.settlementMonth === settlementMonth ? Boolean(monthCloseResult.locked) : monthLock.locked;

  async function createBatch() {
    try {
      const response = await createMonthCloseBatch(settlementMonth);
      setMonthCloseResult(response.data);
      setMessage('月结批次已创建。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '月结批次创建失败。');
    }
  }

  async function lockBatch() {
    setLockSaving(true);
    try {
      const response = await lockMonthClose(settlementMonth);
      setMonthCloseResult(response.data);
      setLockConfirmOpen(false);
      setMessage('月份已锁账。');
    } catch (error) {
      setMessage(`锁账失败：${getApiErrorMessage(error, '请检查锁账权限和月份状态。')}`);
    } finally {
      setLockSaving(false);
    }
  }

  return (
    <PageFrame description="查看月结锁账状态和各类校正批次。" route={route}>
      <Section title="月结试运行">
        <div className="core-page__write-grid">
          <label className="core-page__write-field">
            <span>月份</span>
            <DatePicker ariaLabel="月份" mode="month" onValueChange={setSettlementMonth} value={settlementMonth} />
          </label>
          <div className="core-page__inline">
            <button className="ds-button" disabled={!canLockMonth} onClick={createBatch} type="button">
              创建月结批次
            </button>
            <button className="ds-button ds-button--primary" disabled={!canLockMonth || lockSaving} onClick={() => setLockConfirmOpen(true)} type="button">
              {lockSaving ? '锁定中' : '锁定月份'}
            </button>
          </div>
        </div>
        {monthCloseResult ? (
          <div className="core-page__inline">
            <StatusBadge status={monthCloseResult.locked ? '已锁账' : '待确认'} />
            <span>{String(monthCloseResult.settlementMonth)} · {String(monthCloseResult.status)}</span>
          </div>
        ) : null}
        {message ? <span className="ds-value ds-value--muted">{message}</span> : null}
      </Section>
      <Section title="锁账状态">
        <div className="core-page__inline">
          {monthLock.loading ? (
            <span className="ds-value ds-value--muted">正在查询 {settlementMonth} 锁账状态…</span>
          ) : (
            <>
              <StatusBadge status={lockedForView ? '已锁账' : '待锁账'} />
              <span>
                {lockedForView
                  ? `${settlementMonth} 已锁账，所有校正均以调整记录处理。`
                  : `${settlementMonth} 未锁账，可正常写入。`}
              </span>
            </>
          )}
        </div>
      </Section>
      <Section title="校正批次列表">{table('corrections.batches', correctionBatchRows, [{ key: 'batchType', title: '批次类型' }, { key: 'records', title: '记录数', type: 'quantity' }, { key: 'amount', title: '金额', type: 'money' }, { key: 'settlementMonth', title: '月份' }, statusColumn])}</Section>
      <Section title="销售校正">{table('corrections.sales', salesCorrectionRows, [{ key: 'orderNo', title: '订单' }, { key: 'fieldName', title: '字段' }, { key: 'before', title: '调整前' }, { key: 'after', title: '调整后' }, statusColumn])}</Section>
      <Section title="退款校正">{table('corrections.refunds', refundCorrectionRows, [{ key: 'orderNo', title: '订单' }, { key: 'fieldName', title: '字段' }, { key: 'before', title: '调整前' }, { key: 'after', title: '调整后' }, statusColumn])}</Section>
      <Section title="快递成本校正">{table('corrections.express-costs', expressCorrectionRows, [{ key: 'packageNo', title: '包裹' }, { key: 'before', title: '调整前' }, { key: 'after', title: '调整后' }, statusColumn])}</Section>
      <ConfirmDialog
        confirmText="确认锁定"
        description={`确认锁定 ${settlementMonth}？锁定后该月的报价、费用、校正、归因等写入将被拒绝，相关接口会返回锁账错误。`}
        loading={lockSaving}
        onCancel={() => {
          if (!lockSaving) {
            setLockConfirmOpen(false);
          }
        }}
        onConfirm={() => void lockBatch()}
        open={lockConfirmOpen}
        risk="danger"
        title={`锁定月份 ${settlementMonth}`}
      />
    </PageFrame>
  );
}

export function PerformanceCommissionPage({ route }: { route: RouteDefinition }) {
  const canEditPerformance = usePermission('performance.edit');
  const [attribution, setAttribution] = useState({ owner: '', role: '销售', salesAmount: '', ratio: '', settlementMonth: defaultSettlementMonth });
  const [message, setMessage] = useState<string | null>(null);

  async function saveAttribution() {
    const salesAmount = Number(attribution.salesAmount);
    const ratio = Number(attribution.ratio);
    if (!attribution.owner.trim() || !attribution.salesAmount.trim() || !Number.isFinite(salesAmount) || salesAmount < 0) {
      setMessage('请填写归因人和有效的非负销售金额。');
      return;
    }
    if (!attribution.ratio.trim() || !Number.isFinite(ratio) || ratio < 0 || ratio > 100) {
      setMessage('归因比例必须是 0 到 100 之间的有效数字。');
      return;
    }
    try {
      await createPerformanceAttribution({ ...attribution, salesAmount, ratio });
      setMessage('业绩归因已保存。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '业绩归因保存失败。');
    }
  }

  return (
    <PageFrame description="查看个人业绩、归因、提成规则和结算试算。" route={route}>
      <Section title="业绩归因试运行">
        <div className="core-page__write-grid">
          <label className="core-page__write-field"><span>归因人</span><input className="ds-input" value={attribution.owner} onChange={(event) => setAttribution((form) => ({ ...form, owner: event.target.value }))} /></label>
          <label className="core-page__write-field"><span>销售金额</span><input className="ds-input" value={attribution.salesAmount} onChange={(event) => setAttribution((form) => ({ ...form, salesAmount: event.target.value }))} /></label>
          <label className="core-page__write-field"><span>归因比例</span><input className="ds-input" value={attribution.ratio} onChange={(event) => setAttribution((form) => ({ ...form, ratio: event.target.value }))} /></label>
          <label className="core-page__write-field"><span>归属月份</span><DatePicker ariaLabel="归属月份" mode="month" value={attribution.settlementMonth} onValueChange={(value) => setAttribution((form) => ({ ...form, settlementMonth: value }))} /></label>
        </div>
        <button className="ds-button ds-button--primary" disabled={!canEditPerformance} onClick={saveAttribution} type="button">保存归因</button>
      </Section>
      <Section title="提成试算">
        <EmptyState description="真实提成方案与版本尚未接入，当前不提供手工费率试算或结算快照写入。" title="提成试算暂未开放" />
        {message ? <span className="ds-value ds-value--muted">{message}</span> : null}
      </Section>
      <Section title="个人业绩">{table('commission.personal-performance', personalPerformanceRows, [{ key: 'owner', title: '人员' }, { key: 'role', title: '角色' }, { key: 'netSales', title: '净销售额', type: 'money' }, { key: 'contributionProfit', title: '渠道贡献利润', type: 'money' }, { key: 'commissionEstimate', title: '预估提成', type: 'money' }, statusColumn])}</Section>
      <Section title="归因表">{table('commission.attribution', attributionRows, [{ key: 'orderNo', title: '订单' }, { key: 'owner', title: '归因人' }, { key: 'source', title: '来源' }, { key: 'attributionRate', title: '归因比例', type: 'percent' }, statusColumn])}</Section>
      <Section title="提成规则版本表">{table('commission.rule-versions', commissionRuleRows, [{ key: 'ruleName', title: '规则' }, { key: 'version', title: '版本' }, { key: 'effectiveFrom', title: '生效日', type: 'date' }, statusColumn])}</Section>
      <Section title="结算试算">{table('commission.settlement-trial', settlementRows, [{ key: 'owner', title: '人员' }, { key: 'amount', title: '结算金额', type: 'money' }, { key: 'settlementMonth', title: '月份' }, statusColumn])}</Section>
    </PageFrame>
  );
}

export function MyAccountPage({
  route,
  user,
  onPasswordChange
}: {
  route: RouteDefinition;
  user: CurrentUserDto;
  onPasswordChange: (currentPassword: string, newPassword: string) => Promise<void>;
}) {
  const [preferences, setPreferences] = useState<AccountPreferences>(() => loadAccountPreferences(user.id));
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    applyAccountPreferences(preferences);
    saveAccountPreferences(user.id, preferences);
  }, [preferences, user.id]);

  function updatePreference(nextPreferences: Partial<AccountPreferences>) {
    setPreferences((current) => ({ ...current, ...nextPreferences }));
  }

  async function savePassword(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!currentPassword) {
      setPasswordError('请输入当前密码。');
      setPasswordMessage(null);
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('新密码至少需要 8 位。');
      setPasswordMessage(null);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('两次输入的新密码不一致。');
      setPasswordMessage(null);
      return;
    }
    setSavingPassword(true);
    setPasswordError(null);
    setPasswordMessage(null);
    try {
      await onPasswordChange(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage('密码已更新');
    } catch {
      setPasswordError('密码保存失败，请检查当前密码。');
    } finally {
      setSavingPassword(false);
    }
  }

  const themeOptions: Array<{ value: AccountThemePreference; label: string; icon: React.ReactNode }> = [
    { value: 'light', label: '浅色', icon: <Sun aria-hidden="true" size={14} /> },
    { value: 'dark', label: '深色', icon: <Moon aria-hidden="true" size={14} /> },
    { value: 'system', label: '跟随系统', icon: <Laptop aria-hidden="true" size={14} /> }
  ];
  const densityOptions: Array<{ value: AccountDensityPreference; label: string }> = [
    { value: 'compact', label: '紧凑' },
    { value: 'standard', label: '标准' },
    { value: 'comfortable', label: '宽松' }
  ];

  return (
    <PageFrame description="管理自己的登录密码和界面偏好。" route={route}>
      <Section title="账号概览" description="这里只展示当前登录用户的基本身份，不开放他人账户的密码管理。">
        <div className="core-page__account-summary">
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">姓名</span>
            <strong className="core-page__account-card-title">
              <UserCircle aria-hidden="true" size={18} />
              {user.name}
            </strong>
            <span className="ds-value ds-value--muted">当前登录用户。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">登录账号</span>
            <strong>{user.loginAccount ?? user.email ?? user.id}</strong>
            <span className="ds-value ds-value--muted">用于进入 Cogentia。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">角色</span>
            <strong>{displayRoleLabel(user.roleLabel)}</strong>
            <span className="ds-value ds-value--muted">页面入口和字段权限由角色控制。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">密码状态</span>
            <strong className="core-page__account-card-title">
              <ShieldCheck aria-hidden="true" size={18} />
              {user.passwordResetRequired ? '需修改初始密码' : user.passwordSet ? '已设置' : '未设置'}
            </strong>
            <span className="ds-value ds-value--muted">{user.passwordResetRequired ? '请先完成密码修改。' : '密码仅本人可修改。'}</span>
          </div>
        </div>
        {user.canSwitchAccount && !user.impersonation?.active ? (
          <div className="core-page__account-form-actions">
            <button className="ds-button ds-button--secondary" onClick={() => window.dispatchEvent(new Event('rbos:switch-account'))} type="button">
              <UsersRound aria-hidden="true" size={14} />
              切换账户
            </button>
          </div>
        ) : null}
      </Section>
      <Section title="密码安全" description="修改密码会校验当前密码；管理员不能在用户编辑页直接改你的个人密码。">
        <form className="core-page__account-form" onSubmit={(event) => void savePassword(event)}>
          <label className="core-page__write-field">
            <span>当前密码</span>
            <input className="ds-input" onChange={(event) => setCurrentPassword(event.target.value)} type="password" value={currentPassword} />
          </label>
          <label className="core-page__write-field">
            <span>新密码</span>
            <input className="ds-input" onChange={(event) => setNewPassword(event.target.value)} type="password" value={newPassword} />
          </label>
          <label className="core-page__write-field">
            <span>确认新密码</span>
            <input className="ds-input" onChange={(event) => setConfirmPassword(event.target.value)} type="password" value={confirmPassword} />
          </label>
          <div className="core-page__account-form-actions">
            <button className="ds-button ds-button--primary" disabled={savingPassword} type="submit">
              <KeyRound aria-hidden="true" size={14} />
              {savingPassword ? '保存中' : '保存密码'}
            </button>
            {passwordMessage ? <span className="ds-value ds-value--muted">{passwordMessage}</span> : null}
            {passwordError ? <span className="auth-error">{passwordError}</span> : null}
          </div>
        </form>
      </Section>
      <Section title="个性化设置" description="偏好只保存在本机浏览器，不保存密码、令牌或敏感业务数据。">
        <div className="core-page__preference-grid">
          <div className="core-page__preference-row">
            <div>
              <strong>主题</strong>
              <span className="ds-value ds-value--muted">选择浅色、深色或跟随系统。</span>
            </div>
            <div className="core-page__segmented core-page__segmented--3" role="group" aria-label="主题">
              {themeOptions.map((option) => (
                <button
                  aria-pressed={preferences.theme === option.value}
                  aria-selected={preferences.theme === option.value}
                  className="core-page__segment"
                  key={option.value}
                  onClick={() => updatePreference({ theme: option.value })}
                  type="button"
                >
                  {option.icon}
                  <span>{option.label}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="core-page__preference-row">
            <div>
              <strong>信息密度</strong>
              <span className="ds-value ds-value--muted">控制个人偏好的界面松紧度。</span>
            </div>
            <div className="core-page__segmented core-page__segmented--3" role="group" aria-label="信息密度">
              {densityOptions.map((option) => (
                <button
                  aria-pressed={preferences.density === option.value}
                  aria-selected={preferences.density === option.value}
                  className="core-page__segment"
                  key={option.value}
                  onClick={() => updatePreference({ density: option.value })}
                  type="button"
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <label className="core-page__preference-toggle">
            <input
              checked={preferences.reduceMotion}
              onChange={(event) => updatePreference({ reduceMotion: event.target.checked })}
              type="checkbox"
            />
            <span>
              <strong>减少动效</strong>
              <span className="ds-value ds-value--muted">降低界面过渡和加载动效。</span>
            </span>
          </label>
        </div>
      </Section>
    </PageFrame>
  );
}

export function UserListPage({ route }: { route: RouteDefinition }) {
  const canManageUsers = usePermission('user.manage');
  const [message, setMessage] = useState<string | null>(null);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [userSort, setUserSort] = useState<SortState>({ field: 'name', direction: 'asc' });
  const [usersState, setUsersState] = useState<CoreRow[]>([]);
  const [rolesState, setRolesState] = useState<CoreRow[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState<LoadErrorState>(null);
  const [createUserDrawerOpen, setCreateUserDrawerOpen] = useState(false);
  const [userDrawerMode, setUserDrawerMode] = useState<'view' | 'edit' | null>(null);
  const [selectedUserId, setSelectedUserId] = useState(String(userRows[0]?.id ?? ''));
  const [initialPasswords, setInitialPasswords] = useState<Record<string, InitialPasswordCopyState>>({});
  const [userDeleteTarget, setUserDeleteTarget] = useState<CoreRow | null>(null);
  const [initialPasswordTarget, setInitialPasswordTarget] = useState<CoreRow | null>(null);
  const [initialPasswordDraft, setInitialPasswordDraft] = useState('');
  const [userActionMenu, setUserActionMenu] = useState<UserActionMenuState | null>(null);
  const userActionMenuRef = useRef<HTMLDivElement | null>(null);
  const userActionMenuTriggerRef = useRef<HTMLElement | null>(null);
  const [newUserForm, setNewUserForm] = useState({ name: '新成员', loginAccount: '', initialPassword: generateNumericInitialPassword(), roleId: String(roleRows[0]?.id ?? '') });
  const [userForm, setUserForm] = useState({ name: '', loginAccount: '', roleId: String(roleRows[0]?.id ?? ''), status: '启用' });
  const runtimeUser = getRuntimeUser();
  const assignableRoleRows = rolesState.filter(
    (role) => String(role.status ?? '启用') === '启用' && roleWithinRuntimeUserCeiling(role, runtimeUser)
  );
  const filteredUsers = sortedRows(
    usersState.filter((row) => {
      const keyword = String(filters.keyword ?? '').trim();
      const role = String(filters.role ?? '');
      const status = String(filters.status ?? '');
      return (
        (!keyword || String(row.name).includes(keyword) || String(row.loginAccount).includes(keyword)) &&
        (!role || row.role === role) &&
        (!status || row.status === status)
      );
    }),
    userSort
  );
  const selectedUser = usersState.find((row) => String(row.id) === selectedUserId) ?? usersState[0];
  const userActionMenuRow = userActionMenu ? usersState.find((row) => String(row.id) === userActionMenu.userId) : undefined;
  const userActionMenuRole = rolesState.find((role) => String(role.id) === String(userActionMenuRow?.roleId ?? ''));
  const canManageUserActionRow = canManageUsers && roleWithinRuntimeUserCeiling(userActionMenuRole, runtimeUser);

  function userMenuPositionFromEvent(event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 200;
    const menuHeight = 240;
    const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth;
    const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight;
    const pointerX = 'clientX' in event && event.clientX > 0 ? event.clientX : rect.right - 16;
    const pointerY = 'clientY' in event && event.clientY > 0 ? event.clientY : rect.top + rect.height / 2;

    return {
      left: Math.min(Math.max(pointerX, 12), Math.max(12, viewportWidth - menuWidth - 12)),
      top: Math.min(Math.max(pointerY + 8, 12), Math.max(12, viewportHeight - menuHeight - 12))
    };
  }

  function openUserActionMenu(row: CoreRow, event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    setSelectedUserId(String(row.id));
    userActionMenuTriggerRef.current = event.currentTarget;
    setUserActionMenu({ userId: String(row.id), ...userMenuPositionFromEvent(event) });
  }

  const closeUserActionMenu = useCallback((options?: { restoreFocus?: boolean }) => {
    setUserActionMenu(null);
    if (options?.restoreFocus) {
      userActionMenuTriggerRef.current?.focus();
    }
  }, []);

  function runUserMenuAction(action: () => void | Promise<void>) {
    closeUserActionMenu();
    void action();
  }

  function openCreateUserDrawer() {
    setNewUserForm((form) => ({ ...form, initialPassword: generateNumericInitialPassword() }));
    setCreateUserDrawerOpen(true);
  }

  function handleUserActionMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const menuItems = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    const currentIndex = menuItems.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeUserActionMenu({ restoreFocus: true });
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const fallbackIndex = event.key === 'ArrowUp' || event.key === 'End' ? menuItems.length - 1 : 0;
      const nextIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? menuItems.length - 1
            : currentIndex >= 0
              ? (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + menuItems.length) % menuItems.length
              : fallbackIndex;
      menuItems[nextIndex]?.focus();
    }
  }

  function rememberInitialPassword(user: CoreRow, initialPassword: string, copied = false) {
    const trimmedPassword = initialPassword.trim();
    const userId = String(user.id ?? '');
    if (!userId || !trimmedPassword || !user.passwordResetRequired) {
      return;
    }
    setInitialPasswords((current) => ({
      ...current,
      [userId]: {
        loginAccount: String(user.loginAccount ?? ''),
        initialPassword: trimmedPassword,
        copied
      }
    }));
  }

  function removeInitialPassword(userId: string) {
    setInitialPasswords((current) => {
      if (!current[userId]) {
        return current;
      }
      const next = { ...current };
      delete next[userId];
      return next;
    });
  }

  function initialPasswordFor(row?: CoreRow) {
    if (!row?.passwordResetRequired) {
      return undefined;
    }
    return initialPasswords[String(row.id ?? '')];
  }

  async function copyInitialPasswordCredential(
    row: CoreRow,
    credential: InitialPasswordCopyState,
    messages: { copied: string; failed: string },
    prearmedCopy?: PrearmedClipboardWrite | null
  ) {
    try {
      const credentialText = formatInitialPasswordCredential(credential);
      const copied = prearmedCopy ? (await prearmedCopy.complete(credentialText)) || (await writeClipboardText(credentialText)) : await writeClipboardText(credentialText);
      if (!copied) {
        throw new Error('clipboard unavailable');
      }
      setInitialPasswords((current) => ({
        ...current,
        [String(row.id)]: {
          ...credential,
          copied: true
        }
      }));
      setMessage(messages.copied);
      return true;
    } catch {
      setMessage(messages.failed);
      return false;
    }
  }

  async function copyInitialPassword(row: CoreRow) {
    const credential = initialPasswordFor(row);
    if (!credential) {
      return;
    }
    await copyInitialPasswordCredential(row, credential, {
      copied: `${String(row.name)} 的初始密码已复制`,
      failed: '无法复制初始密码，请手动复制。'
    });
  }

  const reloadAccountUsersAndRoles = useCallback(async () => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const [usersResponse, rolesResponse] = await Promise.all([listAccountUsers(), listAccountRoles()]);
      const loadedUsers = accountUsersToRows(usersResponse.data);
      setUsersState(loadedUsers);
      setInitialPasswords((current) => {
        const visibleUserIds = new Set(loadedUsers.filter((user) => user.passwordResetRequired).map((user) => String(user.id)));
        return Object.fromEntries(Object.entries(current).filter(([userId]) => visibleUserIds.has(userId)));
      });
      const loadedRoles = accountRolesToRows(rolesResponse.data);
      setRolesState(loadedRoles);
      const firstAssignableRole = loadedRoles.find(
        (role) => String(role.status ?? '启用') === '启用' && roleWithinRuntimeUserCeiling(role, getRuntimeUser())
      );
      if (firstAssignableRole) {
        setNewUserForm((form) =>
          loadedRoles.some(
            (role) =>
              String(role.id) === form.roleId &&
              String(role.status ?? '启用') === '启用' &&
              roleWithinRuntimeUserCeiling(role, getRuntimeUser())
          )
            ? form
            : { ...form, roleId: String(firstAssignableRole.id) }
        );
      }
      setSelectedUserId((current) => current || (usersResponse.data[0]?.id ?? ''));
    } catch (error) {
      setUsersState([]);
      setRolesState([]);
      setUsersError({ message: getApiErrorMessage(error, '用户和角色加载失败，请检查登录状态和权限。'), code: 'ACCOUNT_USERS_LOAD_FAILED' });
    } finally {
      setUsersLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadAccountUsersAndRoles();
  }, [reloadAccountUsersAndRoles]);

  useEffect(() => {
    if (!userActionMenu) {
      return undefined;
    }
    const focusFrame = window.requestAnimationFrame(() => {
      userActionMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    });

    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && userActionMenuRef.current?.contains(event.target)) {
        return;
      }
      closeUserActionMenu();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        closeUserActionMenu();
      }
    }

    function handleWindowMenuClose() {
      closeUserActionMenu();
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleWindowMenuClose);
    window.addEventListener('scroll', handleWindowMenuClose, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleWindowMenuClose);
      window.removeEventListener('scroll', handleWindowMenuClose, true);
    };
  }, [closeUserActionMenu, userActionMenu]);

  async function addUser() {
    if (!canManageUsers) {
      setMessage('当前账号只有用户查看权限，不能新增用户。');
      return;
    }
    const selectedRoleForUser = assignableRoleRows.find((row) => String(row.id) === newUserForm.roleId);
    if (!selectedRoleForUser) {
      setMessage('当前没有可分配且未超出授权上限的启用角色。');
      return;
    }
    const roleCode = normalizeRoleCode(selectedRoleForUser?.code, defaultRoleCode(String(selectedRoleForUser.role), String(selectedRoleForUser.id)));
    const initialPassword = newUserForm.initialPassword.trim();
    const input = {
      id: nextAccountUserId(usersState, roleCode),
      name: newUserForm.name,
      loginAccount: newUserForm.loginAccount,
      initialPassword,
      role: String(selectedRoleForUser.role),
      roleId: String(selectedRoleForUser.id),
      status: '启用'
    };
    const pendingCopy = initialPassword ? prearmClipboardWrite() : null;
    let nextUser: CoreRow | undefined;
    try {
      nextUser = accountUsersToRows([(await createAccountUser(input)).data])[0];
    } catch (error) {
      pendingCopy?.cancel();
      setMessage(`${newUserForm.name} 新增失败：${getApiErrorMessage(error, '请检查登录状态和权限。')}`);
      return;
    }
    if (!nextUser) {
      pendingCopy?.cancel();
      return;
    }
    setUsersState((rows) => [nextUser, ...rows]);
    setSelectedUserId(String(nextUser.id));
    rememberInitialPassword(nextUser, initialPassword);
    setNewUserForm((form) => ({ ...form, name: '新成员', loginAccount: '', initialPassword: generateNumericInitialPassword() }));
    setCreateUserDrawerOpen(false);
    if (initialPassword) {
      await copyInitialPasswordCredential(
        nextUser,
        { loginAccount: String(nextUser.loginAccount ?? ''), initialPassword, copied: false },
        {
          copied: `${newUserForm.name} 已新增，初始密码已保存并复制`,
          failed: `${newUserForm.name} 已新增，初始密码已保存；无法自动复制，请手动复制。`
        },
        pendingCopy
      );
      return;
    }
    setMessage(`${newUserForm.name} 已新增，并分配到 ${displayRoleLabel(selectedRoleForUser.role)}`);
  }

  function openViewUser(row: CoreRow) {
    setSelectedUserId(String(row.id));
    setUserDrawerMode('view');
  }

  function openEditUser(row: CoreRow) {
    const currentRole = rolesState.find((role) => String(role.id) === String(row.roleId ?? ''));
    if (!roleWithinRuntimeUserCeiling(currentRole, getRuntimeUser())) {
      setMessage('该用户的角色超出当前账号授权上限，只能查看。');
      return;
    }
    setSelectedUserId(String(row.id));
    setUserForm({
      name: String(row.name ?? ''),
      loginAccount: String(row.loginAccount ?? ''),
      roleId: String(currentRole?.id ?? ''),
      status: String(row.status ?? '启用')
    });
    setUserDrawerMode('edit');
  }

  async function saveUser() {
    if (!canManageUsers) {
      setMessage('当前账号只有用户查看权限，不能编辑用户。');
      return;
    }
    const selectedRoleForUser = assignableRoleRows.find((row) => String(row.id) === userForm.roleId);
    if (!selectedRoleForUser) {
      setMessage('所选角色超出当前账号授权上限或已停用。');
      return;
    }
    const payload: Record<string, unknown> = {
      name: userForm.name,
      loginAccount: userForm.loginAccount,
      role: String(selectedRoleForUser.role),
      roleId: String(selectedRoleForUser.id),
      status: userForm.status
    };
    try {
      const updatedUser = accountUsersToRows([(await updateAccountUser(selectedUserId, payload)).data])[0];
      if (updatedUser && !updatedUser.passwordResetRequired) {
        removeInitialPassword(String(updatedUser.id));
      }
      setUsersState((rows) =>
        rows.map((row) =>
          String(row.id) === selectedUserId
            ? updatedUser ?? {
                ...row,
                ...payload
              }
            : row
        )
      );
      setUserDrawerMode(null);
      setMessage(`${userForm.name} 的用户资料已保存`);
    } catch (error) {
      setMessage(`${userForm.name} 的用户资料保存失败：${getApiErrorMessage(error, '请检查登录状态和权限。')}`);
    }
  }

  function openInitialPasswordReset(row: CoreRow) {
    setInitialPasswordTarget(row);
    setInitialPasswordDraft(generateNumericInitialPassword());
  }

  function closeInitialPasswordReset() {
    setInitialPasswordTarget(null);
    setInitialPasswordDraft('');
  }

  async function saveInitialPassword() {
    if (!canManageUsers) {
      setMessage('当前账号只有用户查看权限，不能设置初始密码。');
      return;
    }
    if (!initialPasswordTarget) {
      return;
    }
    const initialPassword = initialPasswordDraft.trim();
    if (!initialPassword) {
      setMessage('请输入新的初始密码。');
      return;
    }
    const pendingCopy = prearmClipboardWrite();
    try {
      const updatedUser = accountUsersToRows([
        (await updateAccountUser(String(initialPasswordTarget.id), { initialPassword })).data
      ])[0];
      const nextUser = updatedUser ?? {
        ...initialPasswordTarget,
        passwordSet: true,
        passwordResetRequired: true
      };
      rememberInitialPassword(nextUser, initialPassword);
      setUsersState((rows) => rows.map((row) => (row.id === initialPasswordTarget.id ? nextUser : row)));
      setSelectedUserId(String(nextUser.id));
      closeInitialPasswordReset();
      await copyInitialPasswordCredential(
        nextUser,
        { loginAccount: String(nextUser.loginAccount ?? ''), initialPassword, copied: false },
        {
          copied: `${String(nextUser.name)} 的初始密码已保存并复制`,
          failed: `${String(nextUser.name)} 的初始密码已保存；无法自动复制，请手动复制。`
        },
        pendingCopy
      );
    } catch (error) {
      pendingCopy?.cancel();
      setMessage(`${String(initialPasswordTarget.name)} 的初始密码设置失败：${getApiErrorMessage(error, '请检查登录状态和权限。')}`);
    }
  }

  async function deleteUser(row: CoreRow) {
    if (!canManageUsers) {
      setMessage('当前账号只有用户查看权限，不能删除用户。');
      return;
    }
    const userId = String(row.id);
    try {
      await deleteAccountUser(userId);
      setUsersState((rows) => rows.filter((user) => String(user.id) !== userId));
      removeInitialPassword(userId);
      setSelectedUserId((currentId) => {
        if (currentId !== userId) {
          return currentId;
        }
        return String(usersState.find((user) => String(user.id) !== userId)?.id ?? '');
      });
      setUserDeleteTarget(null);
      setUserDrawerMode(null);
      setMessage(`${String(row.name)} 已删除`);
    } catch (error) {
      setMessage(`${String(row.name)} 删除失败：${getApiErrorMessage(error, '请检查登录状态和权限。')}`);
    }
  }

  async function toggleUserStatus(row: CoreRow) {
    if (!canManageUsers) {
      setMessage('当前账号只有用户查看权限，不能变更用户状态。');
      return;
    }
    const nextStatus = row.status === '启用' ? '停用' : '启用';
    try {
      const response = await updateAccountUser(String(row.id), { status: nextStatus });
      const updatedUser = accountUsersToRows([response.data])[0] ?? { ...row, status: nextStatus };
      if (!updatedUser.passwordResetRequired) {
        removeInitialPassword(String(row.id));
      }
      setUsersState((rows) => rows.map((user) => (user.id === row.id ? updatedUser : user)));
      setMessage(`${String(row.name)} 已${nextStatus}`);
    } catch (error) {
      setMessage(`${String(row.name)} 状态更新失败：${getApiErrorMessage(error, '请检查登录状态和权限。')}`);
    }
  }

  function initialPasswordCell(row: CoreRow) {
    const credential = initialPasswordFor(row);
    if (!credential) {
      return <StatusBadge label={row.passwordResetRequired ? '待用户修改' : '已失效'} status={row.passwordResetRequired ? '待确认' : '停用'} size="sm" />;
    }
    return (
      <div className="core-page__initial-password">
        <code>{credential.initialPassword}</code>
        <button className="ds-button" aria-label={`复制 ${String(row.name)} 初始密码`} onClick={() => void copyInitialPassword(row)} type="button">
          <Copy aria-hidden="true" size={14} />
          复制
        </button>
        {credential.copied ? <span className="ds-value ds-value--muted">已复制</span> : null}
      </div>
    );
  }

  return (
    <PageFrame description={canManageUsers ? '账户管理区的用户入口，可新增、停用和分配可管理角色。' : '账户管理区的只读用户目录；需要 user.manage 才能新增、编辑或停用账户。'} route={route}>
      {message ? <span className="ds-value ds-value--muted">{message}</span> : null}
      <Section title="账户管理总览">
        <div className="core-page__import-summary">
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">用户数</span>
            <strong>{usersState.length}</strong>
            <span className="ds-value ds-value--muted">可新增、停用和分配角色。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">角色数</span>
            <strong>{rolesState.length}</strong>
            <span className="ds-value ds-value--muted">{rolesState.map((row) => displayRoleLabel(row.role)).join('、')}</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">启用账户</span>
            <strong>{usersState.filter((row) => row.status === '启用').length}</strong>
            <span className="ds-value ds-value--muted">停用账户不会出现在业务分配中。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">角色权限</span>
            <strong>{new Set(rolesState.flatMap((row) => permissionsForRole(row))).size}</strong>
            <span className="ds-value ds-value--muted">通过角色管理维护功能权限。</span>
          </div>
        </div>
      </Section>
      <Section
        action={canManageUsers ? (
          <button className="ds-button ds-button--primary" disabled={usersLoading || Boolean(usersError) || assignableRoleRows.length === 0} onClick={openCreateUserDrawer} type="button">
            新增用户
          </button>
        ) : undefined}
        title="用户列表"
      >
        {usersError ? (
          <ErrorState description={usersError.message} errorCode={usersError.code} onRetry={() => void reloadAccountUsersAndRoles()} />
        ) : (
          <DataTable<CoreRow>
            columns={[
              { key: 'name', title: '姓名', sortable: true },
              { key: 'loginAccount', title: '登录账号', sortable: true, width: 220 },
              { key: 'role', title: '角色', sortable: true, render: (row) => displayRoleLabel(row.role) },
              {
                key: 'passwordSet',
                title: '密码',
                render: (row) => <StatusBadge label={row.passwordSet ? '已设置' : '未设置'} status={row.passwordSet ? '启用' : '待确认'} size="sm" />,
                width: 112
              },
              {
                key: 'initialPassword',
                title: '初始密码',
                render: initialPasswordCell,
                width: 240
              },
              statusColumn
            ]}
            density="compact"
            emptyState={{ title: '暂无用户', description: '当前筛选条件下没有匹配的账户。' }}
            filters={[
              {
                key: 'role',
                label: '角色',
                options: rolesState.map((row) => ({ label: displayRoleLabel(row.role), value: String(row.role) })),
                type: 'select'
              },
              {
                key: 'status',
                label: '状态',
                options: [
                  { label: '启用', value: '启用' },
                  { label: '停用', value: '停用' }
                ],
                type: 'select'
              }
            ]}
            filterValue={filters}
            loading={usersLoading}
            manualFiltering
            onFilterChange={setFilters}
            onRowClick={openUserActionMenu}
            onSortChange={setUserSort}
            preferenceKey="system-users.main"
            quickSearch
            rowActivationDescription={(row) => `按 Enter 或空格打开 ${String(row.name)} 操作选单`}
            rowActivationHasPopup="menu"
            rowKey="id"
            rowStatus={statusFor}
            rows={usersLoading ? [] : filteredUsers}
            sort={userSort}
            toolbar={{ densityToggle: true }}
          />
        )}
      </Section>
      {userActionMenu && userActionMenuRow && typeof document !== 'undefined'
        ? createPortal(
            <div
              aria-label={`${String(userActionMenuRow.name)} 操作选单`}
              className="core-page__row-action-menu"
              onKeyDown={handleUserActionMenuKeyDown}
              ref={userActionMenuRef}
              role="menu"
              style={{ left: userActionMenu.left, top: userActionMenu.top } as CSSProperties}
            >
              <button role="menuitem" type="button" onClick={() => runUserMenuAction(() => openViewUser(userActionMenuRow))}>
                <Eye aria-hidden="true" size={15} />
                查看用户
              </button>
              {canManageUserActionRow ? (
                <>
                  <button role="menuitem" type="button" onClick={() => runUserMenuAction(() => openEditUser(userActionMenuRow))}>
                    <PencilLine aria-hidden="true" size={15} />
                    编辑用户
                  </button>
                  <button role="menuitem" type="button" onClick={() => runUserMenuAction(() => openInitialPasswordReset(userActionMenuRow))}>
                    <KeyRound aria-hidden="true" size={15} />
                    设置初始密码
                  </button>
                  <button role="menuitem" type="button" onClick={() => runUserMenuAction(() => toggleUserStatus(userActionMenuRow))}>
                    {userActionMenuRow.status === '启用' ? <Ban aria-hidden="true" size={15} /> : <CheckCircle2 aria-hidden="true" size={15} />}
                    {userActionMenuRow.status === '启用' ? '停用用户' : '启用用户'}
                  </button>
                  <button className="core-page__row-action-menu-danger" role="menuitem" type="button" onClick={() => runUserMenuAction(() => setUserDeleteTarget(userActionMenuRow))}>
                    <Trash2 aria-hidden="true" size={15} />
                    删除用户
                  </button>
                </>
              ) : null}
            </div>,
            document.body
          )
        : null}
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: () => setCreateUserDrawerOpen(false) },
          { key: 'create', label: '新增并复制', onClick: () => void addUser(), variant: 'primary' }
        ]}
        onClose={() => setCreateUserDrawerOpen(false)}
        open={canManageUsers && createUserDrawerOpen}
        subtitle="选择角色后，该用户会立即出现在用户列表"
        title="新增用户"
        width="md"
      >
        <div className="core-page__write-grid">
          <label className="core-page__write-field">
            <span>姓名</span>
            <input className="ds-input" value={newUserForm.name} onChange={(event) => setNewUserForm((form) => ({ ...form, name: event.target.value }))} />
          </label>
          <label className="core-page__write-field">
            <span>登录账号</span>
            <input
              className="ds-input"
              type="text"
              value={newUserForm.loginAccount}
              onChange={(event) => setNewUserForm((form) => ({ ...form, loginAccount: event.target.value }))}
            />
          </label>
          <div className="core-page__write-field">
            <span>初始密码</span>
            <div className="core-page__initial-password">
              <code>{newUserForm.initialPassword}</code>
            </div>
          </div>
          <label className="core-page__write-field">
            <span>角色</span>
            <Select
              ariaLabel="角色"
              onValueChange={(nextValue) => setNewUserForm((form) => ({ ...form, roleId: nextValue }))}
              options={assignableRoleRows.map((row) => ({
                label: `${displayRoleLabel(row.role)} / ${normalizeRoleCode(row.code, String(row.id))}`,
                value: String(row.id)
              }))}
              value={newUserForm.roleId}
            />
          </label>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setUserDrawerMode(null) },
          ...(canManageUsers && roleWithinRuntimeUserCeiling(rolesState.find((role) => String(role.id) === String(selectedUser?.roleId ?? '')), runtimeUser)
            ? [{ key: 'edit', label: '编辑用户', onClick: () => selectedUser && openEditUser(selectedUser), variant: 'primary' as const }]
            : [])
        ]}
        onClose={() => setUserDrawerMode(null)}
        open={userDrawerMode === 'view' && Boolean(selectedUser)}
        status={String(selectedUser?.status ?? '')}
        subtitle={String(selectedUser?.id ?? '')}
        title="用户详情"
        width="md"
      >
        <div className="core-page__detail-grid">
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">姓名</span>
            <strong>{String(selectedUser?.name ?? '')}</strong>
            <span className="ds-value ds-value--muted">账户姓名。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">用户编码</span>
            <strong>{String(selectedUser?.id ?? '')}</strong>
            <span className="ds-value ds-value--muted">用于业务负责人、权限和审计关联。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">登录账号</span>
            <strong>{String(selectedUser?.loginAccount ?? '') || '未设置'}</strong>
            <span className="ds-value ds-value--muted">用于系统登录和账号管理。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">密码</span>
            <strong>{selectedUser?.passwordSet ? '已设置' : '未设置'}</strong>
            <span className="ds-value ds-value--muted">{selectedUser?.passwordResetRequired ? '初始密码待用户修改。' : '用户已设置个人密码。'}</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">初始密码</span>
            {selectedUser ? initialPasswordCell(selectedUser) : <strong>不可查看</strong>}
            <span className="ds-value ds-value--muted">仅显示本次创建或重置的初始密码。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">角色</span>
            <strong>{displayRoleLabel(selectedUser?.role)}</strong>
            <span className="ds-value ds-value--muted">角色决定页面、字段和导出权限。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">状态</span>
            <StatusBadge status={String(selectedUser?.status ?? '')} size="sm" />
            <span className="ds-value ds-value--muted">停用账户不会出现在业务分配中。</span>
          </div>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: () => setUserDrawerMode(null) },
          { key: 'save', label: '保存用户', onClick: () => void saveUser(), variant: 'primary' }
        ]}
        onClose={() => setUserDrawerMode(null)}
        open={canManageUsers && userDrawerMode === 'edit'}
        subtitle={String(selectedUser?.id ?? '')}
        title="编辑用户"
        width="md"
      >
        <div className="core-page__write-grid">
          <label className="core-page__write-field">
            <span>姓名</span>
            <input className="ds-input" value={userForm.name} onChange={(event) => setUserForm((form) => ({ ...form, name: event.target.value }))} />
          </label>
          <label className="core-page__write-field">
            <span>登录账号</span>
            <input
              className="ds-input"
              type="text"
              value={userForm.loginAccount}
              onChange={(event) => setUserForm((form) => ({ ...form, loginAccount: event.target.value }))}
            />
          </label>
          <label className="core-page__write-field">
            <span>角色</span>
            <Select
              ariaLabel="角色"
              onValueChange={(nextValue) => setUserForm((form) => ({ ...form, roleId: nextValue }))}
              options={assignableRoleRows.map((row) => ({
                label: `${displayRoleLabel(row.role)} / ${normalizeRoleCode(row.code, String(row.id))}`,
                value: String(row.id)
              }))}
              value={userForm.roleId}
            />
          </label>
          <label className="core-page__write-field">
            <span>状态</span>
            <Select
              ariaLabel="状态"
              onValueChange={(nextValue) => setUserForm((form) => ({ ...form, status: nextValue }))}
              options={[
                { label: '启用', value: '启用' },
                { label: '停用', value: '停用' }
              ]}
              value={userForm.status}
            />
          </label>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: closeInitialPasswordReset },
          { key: 'save', label: '保存并复制', onClick: () => void saveInitialPassword(), variant: 'primary' }
        ]}
        onClose={closeInitialPasswordReset}
        open={canManageUsers && Boolean(initialPasswordTarget)}
        subtitle={initialPasswordTarget ? `${String(initialPasswordTarget.name)} / ${String(initialPasswordTarget.loginAccount ?? '')}` : undefined}
        title="设置初始密码"
        width="md"
      >
        <div className="core-page__write-grid">
          <div className="core-page__write-field core-page__write-field--wide">
            <span>新的初始密码</span>
            <div className="core-page__initial-password">
              <code>{initialPasswordDraft}</code>
            </div>
          </div>
          <div className="core-page__template-card core-page__write-field--wide">
            <span className="ds-value ds-value--muted">使用规则</span>
            <strong>仅用于用户下一次登录</strong>
            <span className="ds-value ds-value--muted">用户用初始密码登录后，需要在自己的账号里改成个人密码；改完后初始密码失效。</span>
          </div>
        </div>
      </DetailDrawer>
      <ConfirmDialog
        confirmText="删除用户"
        description={`删除后 ${String(userDeleteTarget?.name ?? '')} 将从账户目录移除，并不再出现在业务负责人下拉选项中。`}
        onCancel={() => setUserDeleteTarget(null)}
        onConfirm={() => {
          if (userDeleteTarget) {
            void deleteUser(userDeleteTarget);
          }
        }}
        open={canManageUsers && Boolean(userDeleteTarget)}
        risk="danger"
        title="删除用户"
      />
    </PageFrame>
  );
}

export function RoleManagementPage({ route }: { route: RouteDefinition }) {
  const canManageRoles = usePermission('role.manage');
  const [message, setMessage] = useState<string | null>(null);
  const [roleSort, setRoleSort] = useState<SortState>({ field: 'role', direction: 'asc' });
  const [usersState, setUsersState] = useState<CoreRow[]>([]);
  const [rolesState, setRolesState] = useState<CoreRow[]>([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [rolesError, setRolesError] = useState<LoadErrorState>(null);
  const [availablePermissions, setAvailablePermissions] = useState<string[]>([]);
  const [permissionMetadata, setPermissionMetadata] = useState<PermissionInfoMap>({});
  const [permissionPageMap, setPermissionPageMap] = useState<Record<string, string[]>>({});
  const [selectedRoleId, setSelectedRoleId] = useState(String(roleRows[0]?.id ?? ''));
  const [createRoleDrawerOpen, setCreateRoleDrawerOpen] = useState(false);
  const [roleDrawerMode, setRoleDrawerMode] = useState<'view' | 'edit' | 'permissions' | null>(null);
  const [roleVisibilityTarget, setRoleVisibilityTarget] = useState<CoreRow | null>(null);
  const [roleVisibilityDraft, setRoleVisibilityDraft] = useState<string[]>(visiblePageKeys);
  const [roleDeleteTarget, setRoleDeleteTarget] = useState<CoreRow | null>(null);
  const [roleActionMenu, setRoleActionMenu] = useState<RoleActionMenuState | null>(null);
  const roleActionMenuRef = useRef<HTMLDivElement | null>(null);
  const roleActionMenuTriggerRef = useRef<HTMLElement | null>(null);
  const [newRoleForm, setNewRoleForm] = useState({ role: '运营主管', code: 'OPS' });
  const [roleForm, setRoleForm] = useState({ role: '', code: '', status: '启用' });
  const roleRuntimeUser = getRuntimeUser();
  const selectedRole = rolesState.find((row) => String(row.id) === selectedRoleId) ?? rolesState[0];
  const isEditingOwnRole = roleRuntimeUser?.roleId === selectedRoleId;
  const isImmutableSystemRole = String(selectedRole?.id ?? '') === 'system_admin';
  const canManageSelectedRole = canManageRoles && !isImmutableSystemRole && roleWithinRuntimeUserCeiling(selectedRole, roleRuntimeUser);
  const roleActionMenuRow = roleActionMenu ? rolesState.find((row) => String(row.id) === roleActionMenu.roleId) : undefined;
  const isRoleActionImmutable = String(roleActionMenuRow?.id ?? '') === 'system_admin';
  const canManageRoleActionRow = canManageRoles && !isRoleActionImmutable && roleWithinRuntimeUserCeiling(roleActionMenuRow, roleRuntimeUser);
  const roleActionPermissionLabel = isRoleActionImmutable
    ? '权限配置（内置角色不可编辑）'
    : isEditingOwnRole
    ? '权限配置（当前角色不可编辑）'
    : canManageRoleActionRow
      ? '权限配置'
      : '权限配置（超出授权上限）';
  const roleActionVisibilityLabel = isRoleActionImmutable
    ? '页面可见性（内置角色不可编辑）'
    : isEditingOwnRole
    ? '页面可见性（当前角色不可编辑）'
    : canManageRoleActionRow
      ? '页面可见性'
      : '页面可见性（超出授权上限）';
  const selectedRoleName = String(selectedRole?.role ?? '');
  const selectedRoleDisplayName = displayRoleLabel(selectedRoleName);
  const selectedRoleUsers = usersState.filter((row) => String(row.roleId ?? '') === selectedRoleId);
  const selectedRolePermissions = permissionsForRole(selectedRole);
  const roleVisibilityRevokedPermissions = revokedPermissionsForVisiblePages(
    roleVisibilityTarget ? permissionsForRole(roleVisibilityTarget) : [],
    roleVisibilityDraft,
    permissionPageMap
  );
  const visibilityForcedKeys = new Set(
    roleHasRoleManage(roleVisibilityTarget) ? [navPageKey(roleManagementPageKey.centerId, roleManagementPageKey.pageId)] : []
  );
  const roleRowsWithUserCount: CoreRow[] = rolesState.map((row) => ({
    ...row,
    users: usersState.filter((user) => String(user.roleId ?? '') === String(row.id)).length
  }));
  const selectableRoleRows: CoreRow[] = sortedRows(
    roleRowsWithUserCount.map((row) => ({ ...row, __selected: String(row.id) === selectedRoleId })),
    roleSort
  );
  const enabledRoleCount = rolesState.filter((row) => row.status === '启用').length;
  const assignedUserCount = roleRowsWithUserCount.reduce((sum, row) => sum + Number(row.users ?? 0), 0);
  const allRolePermissions = new Set([...availablePermissions, ...rolesState.flatMap((row) => permissionsForRole(row))]);

  function refreshRoles() {
    return listAccountRoles().then((rolesResponse) => {
      setRolesState(accountRolesToRows(rolesResponse.data));
      setSelectedRoleId((current) => current || (rolesResponse.data[0]?.id ?? ''));
      return rolesResponse;
    });
  }

  const reloadRoleManagementData = useCallback(async () => {
    setRolesLoading(true);
    setRolesError(null);
    try {
      const [usersResponse, rolesResponse, permissionsResponse] = await Promise.all([listAccountUsers(), listAccountRoles(), listPermissions()]);
      setUsersState(accountUsersToRows(usersResponse.data));
      setRolesState(accountRolesToRows(rolesResponse.data));
      const normalizedPermissions = normalizePermissionData(permissionsResponse.data);
      setAvailablePermissions(normalizedPermissions.ids);
      setPermissionMetadata(normalizedPermissions.metadata);
      setPermissionPageMap({ ...normalizedPermissions.permissionPageMap, ...(permissionsResponse.meta?.permissionPageMap ?? {}) });
      setSelectedRoleId((current) => current || (rolesResponse.data[0]?.id ?? ''));
    } catch (error) {
      setUsersState([]);
      setRolesState([]);
      setAvailablePermissions([]);
      setPermissionMetadata({});
      setPermissionPageMap({});
      setRolesError({ message: getApiErrorMessage(error, '角色列表加载失败，请检查登录状态和权限。'), code: 'ACCOUNT_ROLES_LOAD_FAILED' });
    } finally {
      setRolesLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadRoleManagementData();
  }, [reloadRoleManagementData]);

  function roleMenuPositionFromEvent(event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 200;
    const menuHeight = 240;
    const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth;
    const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight;
    const pointerX = 'clientX' in event && event.clientX > 0 ? event.clientX : rect.right - 16;
    const pointerY = 'clientY' in event && event.clientY > 0 ? event.clientY : rect.top + rect.height / 2;

    return {
      left: Math.min(Math.max(pointerX, 12), Math.max(12, viewportWidth - menuWidth - 12)),
      top: Math.min(Math.max(pointerY + 8, 12), Math.max(12, viewportHeight - menuHeight - 12))
    };
  }

  function openRoleActionMenu(row: CoreRow, event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    setSelectedRoleId(String(row.id));
    roleActionMenuTriggerRef.current = event.currentTarget;
    setRoleActionMenu({ roleId: String(row.id), ...roleMenuPositionFromEvent(event) });
  }

  const closeRoleActionMenu = useCallback((options?: { restoreFocus?: boolean }) => {
    setRoleActionMenu(null);
    if (options?.restoreFocus) {
      roleActionMenuTriggerRef.current?.focus();
    }
  }, []);

  function runRoleMenuAction(action: () => void | Promise<void>) {
    closeRoleActionMenu();
    void action();
  }

  function handleRoleActionMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const menuItems = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    const currentIndex = menuItems.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeRoleActionMenu({ restoreFocus: true });
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const fallbackIndex = event.key === 'ArrowUp' || event.key === 'End' ? menuItems.length - 1 : 0;
      const nextIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? menuItems.length - 1
            : currentIndex >= 0
              ? (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + menuItems.length) % menuItems.length
              : fallbackIndex;
      menuItems[nextIndex]?.focus();
    }
  }

  useEffect(() => {
    if (!roleActionMenu) {
      return undefined;
    }
    const focusFrame = window.requestAnimationFrame(() => {
      roleActionMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    });

    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && roleActionMenuRef.current?.contains(event.target)) {
        return;
      }
      closeRoleActionMenu();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        closeRoleActionMenu();
      }
    }

    function handleWindowMenuClose() {
      closeRoleActionMenu();
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleWindowMenuClose);
    window.addEventListener('scroll', handleWindowMenuClose, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleWindowMenuClose);
      window.removeEventListener('scroll', handleWindowMenuClose, true);
    };
  }, [closeRoleActionMenu, roleActionMenu]);

  async function addRole() {
    if (!canManageRoles) {
      setMessage('当前账号没有角色维护权限。');
      return;
    }
    const roleId = `role_${normalizeRoleCode(newRoleForm.code, defaultRoleCode(newRoleForm.role)).toLowerCase()}`;
    const roleCode = normalizeRoleCode(newRoleForm.code, defaultRoleCode(newRoleForm.role, roleId));
    const permissions = canRuntimeUserGrantPermission(roleRuntimeUser, 'dashboard.view') ? ['dashboard.view'] : [];
    const nextRole = {
      id: roleId,
      role: newRoleForm.role,
      label: newRoleForm.role,
      code: roleCode,
      name: newRoleForm.role,
      permissions: serializePermissions(permissions),
      users: 0,
      sensitiveProfit: false,
      status: '启用'
    };
    try {
      const response = await createAccountRole({
        id: nextRole.id,
        role: nextRole.role,
        label: nextRole.label,
        code: nextRole.code,
        name: nextRole.name,
        permissions,
        status: nextRole.status
      });
      const createdRole = accountRolesToRows([response.data])[0] ?? nextRole;
      setRolesState((rows) => [createdRole, ...rows]);
      setSelectedRoleId(String(createdRole.id ?? roleId));
      setCreateRoleDrawerOpen(false);
      setMessage(`${displayRoleLabel(createdRole.role ?? newRoleForm.role)} 角色已新增，可继续在权限配置开放权限`);
    } catch {
      setMessage(`${newRoleForm.role} 角色新增失败，请检查登录状态和权限。`);
    }
  }

  function openEditRole(row: CoreRow) {
    if (String(row.id) === 'system_admin') {
      setMessage('内置系统管理员角色不可修改。');
      return;
    }
    if (!roleWithinRuntimeUserCeiling(row, getRuntimeUser())) {
      setMessage('该角色超出当前账号授权上限，只能查看。');
      return;
    }
    setSelectedRoleId(String(row.id));
    setRoleForm({
      role: String(row.role ?? ''),
      code: normalizeRoleCode(row.code, defaultRoleCode(String(row.role ?? ''), String(row.id ?? ''))),
      status: String(row.status ?? '启用')
    });
    setRoleDrawerMode('edit');
  }

  function openViewRole(row: CoreRow) {
    setSelectedRoleId(String(row.id));
    setRoleDrawerMode('view');
  }

  function openRolePermissions(row: CoreRow) {
    if (String(row.id) === 'system_admin') {
      setMessage('内置系统管理员角色不可修改权限。');
      return;
    }
    if (!roleWithinRuntimeUserCeiling(row, getRuntimeUser()) || getRuntimeUser()?.roleId === String(row.id)) {
      setMessage(getRuntimeUser()?.roleId === String(row.id) ? '不能修改当前操作者自身角色的权限。' : '该角色超出当前账号授权上限。');
      return;
    }
    setSelectedRoleId(String(row.id));
    setRoleDrawerMode('permissions');
  }

  function openRoleVisibility(row: CoreRow) {
    if (String(row.id) === 'system_admin') {
      setMessage('内置系统管理员角色不可修改页面可见性。');
      return;
    }
    if (getRuntimeUser()?.roleId === String(row.id)) {
      setMessage('不能修改当前操作者自身角色的页面可见性。');
      return;
    }
    if (!roleWithinRuntimeUserCeiling(row, getRuntimeUser())) {
      setMessage('该角色超出当前账号授权上限，不能修改页面可见性。');
      return;
    }
    setSelectedRoleId(String(row.id));
    setRoleVisibilityTarget(row);
    const visiblePages = roleVisiblePages(row);
    const selected = new Set(visiblePages ?? visiblePageKeys);
    if (roleHasRoleManage(row)) {
      selected.add(navPageKey(roleManagementPageKey.centerId, roleManagementPageKey.pageId));
    }
    setRoleVisibilityDraft(visiblePageKeys.filter((key) => selected.has(key)));
  }

  function closeRoleVisibility() {
    setRoleVisibilityTarget(null);
    setRoleVisibilityDraft(visiblePageKeys);
  }

  function setRoleVisibilityKeys(updater: (current: Set<string>) => Set<string>) {
    setRoleVisibilityDraft((current) => {
      const next = updater(new Set(current));
      for (const forcedKey of visibilityForcedKeys) {
        next.add(forcedKey);
      }
      return visiblePageKeys.filter((key) => next.has(key));
    });
  }

  function toggleVisiblePage(key: string, checked: boolean) {
    if (visibilityForcedKeys.has(key)) {
      return;
    }
    setRoleVisibilityKeys((current) => {
      if (checked) {
        current.add(key);
      } else {
        current.delete(key);
      }
      return current;
    });
  }

  function toggleVisibleCenter(centerId: string, checked: boolean) {
    const pageKeys = visiblePageGroups.find((center) => center.id === centerId)?.pages.map((page) => navPageKey(centerId, page.id)) ?? [];
    setRoleVisibilityKeys((current) => {
      for (const key of pageKeys) {
        if (visibilityForcedKeys.has(key)) {
          current.add(key);
        } else if (checked) {
          current.add(key);
        } else {
          current.delete(key);
        }
      }
      return current;
    });
  }

  function selectAllVisiblePages() {
    setRoleVisibilityKeys(() => new Set(visiblePageKeys));
  }

  function clearVisiblePages() {
    setRoleVisibilityKeys(() => new Set(visibilityForcedKeys));
  }

  async function refreshCurrentUserAfterRoleWrite(roleId: string) {
    const runtimeUser = getRuntimeUser();
    if (runtimeUser?.roleId !== roleId) {
      return;
    }
    const response = await getAuthenticatedUser();
    setRuntimeUser({
      id: response.data.id,
      roleId: response.data.roleId,
      name: response.data.name,
      label: response.data.roleLabel,
      permissions: response.data.permissions,
      visiblePages: response.data.visiblePages ?? null,
      canSwitchAccount: response.data.canSwitchAccount,
      impersonation: response.data.impersonation,
      source: 'real'
    });
    window.dispatchEvent(new CustomEvent<CurrentUserDto>('rbos:auth-user-updated', { detail: response.data }));
  }

  async function saveRoleVisibility() {
    if (!canManageRoles || !roleVisibilityTarget || getRuntimeUser()?.roleId === String(roleVisibilityTarget.id)) {
      setMessage(getRuntimeUser()?.roleId === String(roleVisibilityTarget?.id ?? '') ? '不能修改当前操作者自身角色的页面可见性。' : '当前账号没有角色维护权限。');
      return;
    }
    const roleId = String(roleVisibilityTarget.id);
    const selected = new Set(roleVisibilityDraft);
    for (const forcedKey of visibilityForcedKeys) {
      selected.add(forcedKey);
    }
    const visiblePages = visiblePageKeys.every((key) => selected.has(key)) ? null : visiblePageKeys.filter((key) => selected.has(key));
    try {
      await updateAccountRole(roleId, { visiblePages });
      await refreshRoles();
      await refreshCurrentUserAfterRoleWrite(roleId);
      closeRoleVisibility();
      setMessage(`${displayRoleLabel(roleVisibilityTarget.role)} 的页面可见性已保存`);
    } catch {
      setMessage(`${displayRoleLabel(roleVisibilityTarget.role)} 的页面可见性保存失败，请检查登录状态和权限。`);
    }
  }

  async function saveRole() {
    if (!canManageSelectedRole) {
      setMessage(canManageRoles ? '该角色超出当前账号授权上限。' : '当前账号没有角色维护权限。');
      return;
    }
    const oldRole = String(selectedRole?.role ?? '');
    const previousPermissions = permissionsForRole(selectedRole);
    const nextRole = {
      role: roleForm.role,
      label: roleForm.role,
      code: normalizeRoleCode(roleForm.code, defaultRoleCode(roleForm.role, selectedRoleId)),
      name: roleForm.role,
      permissions: serializePermissions(previousPermissions),
      sensitiveProfit: previousPermissions.includes('profit.field.view'),
      status: roleForm.status
    };
    try {
      const response = await updateAccountRole(selectedRoleId, {
        role: nextRole.role,
        label: nextRole.label,
        code: nextRole.code,
        name: nextRole.name,
        status: nextRole.status
      });
      const updatedRole = accountRolesToRows([response.data])[0] ?? nextRole;
      setRolesState((rows) => rows.map((row) => (String(row.id) === selectedRoleId ? { ...row, ...updatedRole } : row)));
      if (oldRole && oldRole !== roleForm.role) {
        setUsersState((rows) => rows.map((row) => (String(row.roleId ?? '') === selectedRoleId ? { ...row, role: roleForm.role } : row)));
      }
      await refreshCurrentUserAfterRoleWrite(selectedRoleId);
      setRoleDrawerMode(null);
      setMessage(`${roleForm.role} 的角色资料已保存`);
    } catch {
      setMessage(`${roleForm.role} 的角色资料保存失败，请检查登录状态和权限。`);
    }
  }

  function toggleRolePermission(permission: string, checked: boolean) {
    if (!canManageSelectedRole || isEditingOwnRole || !canRuntimeUserGrantPermission(roleRuntimeUser, permission)) {
      return;
    }
    setRolesState((rows) =>
      rows.map((row) => {
        if (String(row.id) !== selectedRoleId) {
          return row;
        }
        const permissions = new Set(permissionsForRole(row));
        if (checked) {
          permissions.add(permission);
          const pending = [...(permissionMetadata[permission]?.dependencies ?? [])];
          const addedDependencies: string[] = [];
          while (pending.length > 0) {
            const dependency = pending.shift();
            if (!dependency || permissions.has(dependency)) {
              continue;
            }
            permissions.add(dependency);
            addedDependencies.push(dependency);
            pending.push(...(permissionMetadata[dependency]?.dependencies ?? []));
          }
          if (addedDependencies.length > 0) {
            setMessage(`已自动补齐依赖：${addedDependencies.map((dependency) => permissionInfo(dependency, permissionMetadata).label).join('、')}`);
          }
        } else {
          permissions.delete(permission);
          const removedDependents: string[] = [];
          let changed = true;
          while (changed) {
            changed = false;
            for (const enabledPermission of Array.from(permissions)) {
              const dependencies = permissionMetadata[enabledPermission]?.dependencies ?? [];
              if (dependencies.some((dependency) => !permissions.has(dependency))) {
                permissions.delete(enabledPermission);
                removedDependents.push(enabledPermission);
                changed = true;
              }
            }
          }
          if (removedDependents.length > 0) {
            setMessage(`已同时收回依赖该权限的：${removedDependents.map((dependent) => permissionInfo(dependent, permissionMetadata).label).join('、')}`);
          }
        }
        const nextPermissions = Array.from(permissions);
        return {
          ...row,
          permissions: serializePermissions(nextPermissions),
          sensitiveProfit: nextPermissions.includes('profit.field.view')
        };
      })
    );
  }

  async function saveRolePermissions() {
    if (!canManageSelectedRole || isEditingOwnRole) {
      setMessage(isEditingOwnRole ? '不能修改当前操作者自身角色的权限。' : canManageRoles ? '该角色超出当前账号授权上限。' : '当前账号没有角色维护权限。');
      return;
    }
    if (!selectedRole) {
      return;
    }
    const permissions = permissionsForRole(selectedRole);
    const payload = {
      role: selectedRoleName,
      label: selectedRoleName,
      code: normalizeRoleCode(selectedRole.code, defaultRoleCode(selectedRoleName, selectedRoleId)),
      name: String(selectedRole.name ?? selectedRoleName),
      permissions,
      sensitiveProfit: permissions.includes('profit.field.view'),
      status: String(selectedRole.status ?? '启用')
    };
    try {
      const response = await updateAccountRole(selectedRoleId, payload);
      const updatedRole = accountRolesToRows([response.data])[0];
      if (updatedRole) {
        setRolesState((rows) => rows.map((row) => (String(row.id) === selectedRoleId ? { ...row, ...updatedRole } : row)));
      }
      await refreshCurrentUserAfterRoleWrite(selectedRoleId);
      setRoleDrawerMode(null);
      setMessage(`${selectedRoleName} 的权限已保存`);
    } catch {
      setMessage(`${selectedRoleName} 的权限保存失败，请检查登录状态和权限。`);
    }
  }

  async function deleteRole(row: CoreRow) {
    if (String(row.id) === 'system_admin') {
      setMessage('内置系统管理员角色不可删除。');
      return;
    }
    if (!canManageRoles || !roleWithinRuntimeUserCeiling(row, getRuntimeUser())) {
      setMessage(canManageRoles ? '该角色超出当前账号授权上限。' : '当前账号没有角色维护权限。');
      return;
    }
    const roleId = String(row.id);
    const roleName = displayRoleLabel(row.role);
    try {
      await deleteAccountRole(roleId);
      setRolesState((rows) => rows.filter((role) => String(role.id) !== roleId));
      setUsersState((rows) => rows.map((user) => (String(user.roleId ?? '') === roleId ? { ...user, role: '未分配', roleId: '' } : user)));
      setSelectedRoleId((currentId) => {
        if (currentId !== roleId) {
          return currentId;
        }
        return String(rolesState.find((role) => String(role.id) !== roleId)?.id ?? '');
      });
      setRoleDeleteTarget(null);
      setRoleDrawerMode(null);
      setMessage(`${roleName} 已删除`);
    } catch (error) {
      setMessage(`${roleName} 删除失败：${getApiErrorMessage(error, '请检查登录状态和权限。')}`);
    }
  }

  return (
    <PageFrame description="账户管理区的角色入口，用于维护角色、用户数和角色权限配置。" route={route}>
      {message ? <span className="ds-value ds-value--muted">{message}</span> : null}
      <Section title="角色管理总览">
        <div className="core-page__import-summary">
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">角色数</span>
            <strong>{rolesState.length}</strong>
            <span className="ds-value ds-value--muted">{enabledRoleCount} 个启用角色。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">已分配用户</span>
            <strong>{assignedUserCount}</strong>
            <span className="ds-value ds-value--muted">统计启用与停用的全部绑定账户。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">权限项</span>
            <strong>{allRolePermissions.size}</strong>
            <span className="ds-value ds-value--muted">按角色独立维护。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">敏感字段角色</span>
            <strong>{rolesState.filter((row) => row.sensitiveProfit).length}</strong>
            <span className="ds-value ds-value--muted">利润、成本字段需显式开放。</span>
          </div>
        </div>
      </Section>
      <Section
        action={
          canManageRoles ? <button className="ds-button ds-button--primary" disabled={rolesLoading || Boolean(rolesError)} onClick={() => setCreateRoleDrawerOpen(true)} type="button">
            新增角色
          </button> : undefined
        }
        title="角色列表"
      >
        {rolesError ? (
          <ErrorState description={rolesError.message} errorCode={rolesError.code} onRetry={() => void reloadRoleManagementData()} />
        ) : (
          <DataTable<CoreRow>
            columns={[
              { key: 'role', title: '角色', sortable: true, render: (row) => displayRoleLabel(row.role) },
              { key: 'code', title: '角色编码', sortable: true, width: 120 },
              { key: 'users', title: '用户数', sortable: true, type: 'quantity' },
              { key: 'sensitiveProfit', title: '利润敏感字段', render: (row) => boolBadge(row.sensitiveProfit) },
              statusColumn,
              {
                key: 'action',
                reorderable: false,
                title: '操作',
                width: 72,
                render: (row) => (
                  <div className="core-page__row-actions core-page__row-actions--menu">
                    <button
                      aria-expanded={roleActionMenu?.roleId === String(row.id)}
                      aria-haspopup="menu"
                      aria-label={`打开 ${displayRoleLabel(row.role)} 操作选单`}
                      className="core-page__row-action-trigger"
                      onClick={(event) => {
                        event.stopPropagation();
                        openRoleActionMenu(row, event);
                      }}
                      title="操作"
                      type="button"
                    >
                      <MoreHorizontal aria-hidden="true" size={16} />
                    </button>
                  </div>
                )
              }
            ]}
            density="compact"
            emptyState={{ title: '暂无角色', description: '当前没有可管理的角色。' }}
            loading={rolesLoading}
            onRowClick={openRoleActionMenu}
            onSortChange={setRoleSort}
            preferenceKey="role-management.roles"
            rowActivationDescription={(row) => `按 Enter 或空格打开 ${displayRoleLabel(row.role)} 操作选单`}
            rowActivationHasPopup="menu"
            rowKey="id"
            rowStatus={statusFor}
            rows={rolesLoading ? [] : selectableRoleRows}
            sort={roleSort}
            toolbar={{ densityToggle: true }}
          />
        )}
      </Section>
      {roleActionMenu && roleActionMenuRow && typeof document !== 'undefined'
        ? createPortal(
            <div
              aria-label={`${displayRoleLabel(roleActionMenuRow.role)} 操作选单`}
              className="core-page__row-action-menu"
              onKeyDown={handleRoleActionMenuKeyDown}
              ref={roleActionMenuRef}
              role="menu"
              style={{ left: roleActionMenu.left, top: roleActionMenu.top } as CSSProperties}
            >
              <button role="menuitem" type="button" onClick={() => runRoleMenuAction(() => openViewRole(roleActionMenuRow))}>
                <Eye aria-hidden="true" size={15} />
                查看角色
              </button>
              {canManageRoles ? (
                <>
                  <button
                    aria-label={roleActionPermissionLabel}
                    disabled={isEditingOwnRole || isRoleActionImmutable || !canManageRoleActionRow}
                    role="menuitem"
                    title={isRoleActionImmutable ? '内置系统管理员角色不可修改' : isEditingOwnRole ? '不能修改当前操作者自身角色的权限' : !canManageRoleActionRow ? '该角色超出当前账号授权上限' : undefined}
                    type="button"
                    onClick={() => runRoleMenuAction(() => openRolePermissions(roleActionMenuRow))}
                  >
                    <ShieldCheck aria-hidden="true" size={15} />
                    {roleActionPermissionLabel}
                  </button>
                  <button
                    aria-label={roleActionVisibilityLabel}
                    disabled={isEditingOwnRole || isRoleActionImmutable || !canManageRoleActionRow}
                    role="menuitem"
                    title={isRoleActionImmutable ? '内置系统管理员角色不可修改' : isEditingOwnRole ? '不能修改当前操作者自身角色的页面可见性' : !canManageRoleActionRow ? '该角色超出当前账号授权上限' : undefined}
                    type="button"
                    onClick={() => runRoleMenuAction(() => openRoleVisibility(roleActionMenuRow))}
                  >
                    <Eye aria-hidden="true" size={15} />
                    {roleActionVisibilityLabel}
                  </button>
                  <button disabled={!canManageRoleActionRow} role="menuitem" type="button" onClick={() => runRoleMenuAction(() => openEditRole(roleActionMenuRow))}>
                    <PencilLine aria-hidden="true" size={15} />
                    {isRoleActionImmutable ? '编辑角色（内置角色不可编辑）' : canManageRoleActionRow ? '编辑角色' : '编辑角色（超出授权上限）'}
                  </button>
                  <button className="core-page__row-action-menu-danger" disabled={!canManageRoleActionRow} role="menuitem" type="button" onClick={() => runRoleMenuAction(() => setRoleDeleteTarget(roleActionMenuRow))}>
                    <Trash2 aria-hidden="true" size={15} />
                    {isRoleActionImmutable ? '删除角色（内置角色不可删除）' : canManageRoleActionRow ? '删除角色' : '删除角色（超出授权上限）'}
                  </button>
                </>
              ) : null}
            </div>,
            document.body
          )
        : null}
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: () => setCreateRoleDrawerOpen(false) },
          { key: 'create', label: '新增角色', onClick: () => void addRole(), variant: 'primary' }
        ]}
        onClose={() => setCreateRoleDrawerOpen(false)}
        open={canManageRoles && createRoleDrawerOpen}
        subtitle="角色创建后，可继续在本页开放具体权限"
        title="新增角色"
        width="md"
      >
        <div className="core-page__write-grid">
          <label className="core-page__write-field">
            <span>角色名称</span>
            <input
              className="ds-input"
              value={newRoleForm.role}
              onChange={(event) =>
                setNewRoleForm((form) => {
                  const previousDefaultCode = defaultRoleCode(form.role);
                  const nextDefaultCode = defaultRoleCode(event.target.value);
                  return {
                    ...form,
                    role: event.target.value,
                    code: !form.code || form.code === previousDefaultCode || form.code === 'ROLE' ? nextDefaultCode : form.code
                  };
                })
              }
            />
          </label>
          <label className="core-page__write-field">
            <span>角色编码</span>
            <input className="ds-input" value={newRoleForm.code} onChange={(event) => setNewRoleForm((form) => ({ ...form, code: normalizeRoleCode(event.target.value) }))} />
          </label>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: () => setRoleDrawerMode(null) },
          { key: 'save', label: '保存角色', onClick: () => void saveRole(), variant: 'primary' }
        ]}
        onClose={() => setRoleDrawerMode(null)}
        open={canManageSelectedRole && roleDrawerMode === 'edit'}
        subtitle={String(selectedRole?.id ?? '')}
        title="编辑角色"
        width="md"
      >
        <div className="core-page__write-grid">
          <label className="core-page__write-field">
            <span>角色名称</span>
            <input className="ds-input" value={displayRoleLabel(roleForm.role)} onChange={(event) => setRoleForm((form) => ({ ...form, role: event.target.value }))} />
          </label>
          <label className="core-page__write-field">
            <span>角色编码</span>
            <input className="ds-input" value={roleForm.code} onChange={(event) => setRoleForm((form) => ({ ...form, code: normalizeRoleCode(event.target.value) }))} />
          </label>
          <label className="core-page__write-field">
            <span>状态</span>
            <Select
              ariaLabel="状态"
              disabled={isEditingOwnRole}
              onValueChange={(nextValue) => setRoleForm((form) => ({ ...form, status: nextValue }))}
              options={[
                { label: '启用', value: '启用' },
                { label: '停用', value: '停用' }
              ]}
              value={roleForm.status}
            />
            {isEditingOwnRole ? <span className="ds-value ds-value--muted">当前角色不能修改自身；内置系统管理员角色不可修改或删除。</span> : null}
          </label>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setRoleDrawerMode(null) },
          ...(canManageSelectedRole && !isEditingOwnRole
            ? [
                { key: 'permissions', label: '权限配置', onClick: () => setRoleDrawerMode('permissions') },
                { key: 'edit', label: '编辑角色', onClick: () => selectedRole && openEditRole(selectedRole), variant: 'primary' as const }
              ]
            : [])
        ]}
        onClose={() => setRoleDrawerMode(null)}
        open={roleDrawerMode === 'view' && Boolean(selectedRole)}
        status={String(selectedRole?.status ?? '')}
        subtitle={String(selectedRole?.id ?? '')}
        title="角色详情"
        width="lg"
      >
        <div className="core-page__role-detail">
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">角色</span>
            <strong>{selectedRoleDisplayName}</strong>
            <span className="ds-value ds-value--muted">角色用于控制页面、字段、导出和系统管理权限。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">角色编码</span>
            <strong>{normalizeRoleCode(selectedRole?.code, defaultRoleCode(selectedRoleName, String(selectedRole?.id ?? '')))}</strong>
            <span className="ds-value ds-value--muted">用于账号自动编码和业务识别。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">当前用户</span>
            <strong>{selectedRoleUsers.length}</strong>
            <span className="ds-value ds-value--muted">{selectedRoleUsers.map((row) => String(row.name)).join('、') || '暂无用户'}</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">开放权限</span>
            <strong>{selectedRolePermissions.length}</strong>
            <span className="ds-value ds-value--muted">{selectedRolePermissions.join('、') || '暂无权限'}</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">敏感字段</span>
            <strong>{selectedRole?.sensitiveProfit ? '允许' : '隐藏'}</strong>
            <span className="ds-value ds-value--muted">利润、成本等字段跟随角色权限控制。</span>
          </div>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: () => setRoleDrawerMode(null) },
          { key: 'save', label: '保存权限', onClick: () => void saveRolePermissions(), variant: 'primary' }
        ]}
        onClose={() => setRoleDrawerMode(null)}
        open={canManageSelectedRole && !isEditingOwnRole && roleDrawerMode === 'permissions' && Boolean(selectedRole)}
        subtitle={selectedRoleDisplayName}
        title="权限配置"
        width="lg"
      >
        <div className="core-page__visibility-impact" role="note">
          <strong>高风险权限</strong>
          <span>用户管理、角色管理、审计读取及字段查看权限只能由系统管理员授予；勾选写权限时会自动补齐对应查看权限。</span>
        </div>
        <RolePermissionMatrixTable
          availablePermissions={availablePermissions}
          metadata={permissionMetadata}
          onNavigate={() => setRoleDrawerMode(null)}
          onToggle={toggleRolePermission}
          canTogglePermission={(permission) => canRuntimeUserGrantPermission(roleRuntimeUser, permission)}
          permissionPageMap={permissionPageMap}
          role={selectedRole}
          roleName={selectedRoleDisplayName}
        />
      </DetailDrawer>
      <Modal
        description="隐藏页面将同时收回该页面对应的数据权限,相关接口调用将被拒绝;被多个可见页面共享的权限仍会保留。"
        onOpenChange={(open) => {
          if (!open) {
            closeRoleVisibility();
          }
        }}
        open={canManageSelectedRole && !isEditingOwnRole && Boolean(roleVisibilityTarget)}
        title="页面可见性"
      >
        <div className="core-page__visibility-modal">
          <div className="core-page__visibility-header">
            <div>
              <h2>页面可见性</h2>
              <span className="ds-value ds-value--muted">{displayRoleLabel(roleVisibilityTarget?.role)}</span>
            </div>
            <div className="core-page__inline">
              <button className="ds-button" onClick={selectAllVisiblePages} type="button">
                全选
              </button>
              <button className="ds-button" onClick={clearVisiblePages} type="button">
                清空
              </button>
            </div>
          </div>
          <div className="core-page__visibility-impact" role="status">
            <strong>将收回权限</strong>
            {roleVisibilityRevokedPermissions.length > 0 ? (
              <PermissionImpactList
                metadata={permissionMetadata}
                onNavigate={closeRoleVisibility}
                permissionPageMap={permissionPageMap}
                permissions={roleVisibilityRevokedPermissions}
              />
            ) : (
              <span>当前勾选不会收回此角色已分配权限。</span>
            )}
          </div>
          <div className="core-page__visibility-tree">
            {visiblePageGroups.map((center) => (
              <PageVisibilityCenterGroup
                center={center}
                forcedKeys={visibilityForcedKeys}
                key={center.id}
                onToggleCenter={toggleVisibleCenter}
                onTogglePage={toggleVisiblePage}
                selectedKeys={new Set(roleVisibilityDraft)}
              />
            ))}
          </div>
          <div className="core-page__visibility-footer">
            <button className="ds-button" onClick={closeRoleVisibility} type="button">
              取消
            </button>
            <button className="ds-button ds-button--primary" onClick={() => void saveRoleVisibility()} type="button">
              保存页面可见性
            </button>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        confirmText="删除角色"
        description={`若 ${displayRoleLabel(roleDeleteTarget?.role)} 仍绑定任何用户（包括停用用户），系统会拒绝删除；请先将全部关联用户迁移到其他角色。`}
        onCancel={() => setRoleDeleteTarget(null)}
        onConfirm={() => {
          if (roleDeleteTarget) {
            void deleteRole(roleDeleteTarget);
          }
        }}
        open={canManageRoles && Boolean(roleDeleteTarget)}
        risk="danger"
        title="删除角色"
      />
    </PageFrame>
  );
}

type ShopFormState = {
  shopCode: string;
  channel: string;
  category: string;
  shopType: PlatformShopType;
  platform: string;
  shop: string;
  owner: string;
  skuMappings: string;
  frontStoreUrl: string;
  importTemplate: string;
  salesReportScope: string;
  settlementEntity: string;
  status: string;
};

type ShopEditSection = 'profile' | 'frontStore' | 'sync';

type ShopOwnerOptionsState =
  | { status: 'idle' | 'loading' | 'ready' | 'empty' }
  | { status: 'error'; message: string };

const platformShopTypeOptions = [
  { label: '自营店铺', value: 'self_operated' },
  { label: '经销商店铺', value: 'dealer' }
];

const shopEditSections: Array<{ key: ShopEditSection; label: string; meta: string; hint: string }> = [
  { key: 'profile', label: '基础资料', meta: '编码 / 名称', hint: '店铺唯一编码和展示名称' },
  { key: 'frontStore', label: '前台归属', meta: '渠道 / 链接', hint: '与产品前台渠道数据同源' },
  { key: 'sync', label: '同步规则', meta: '导入 / 报表', hint: '销售导入、结算和映射口径' }
];

const emptyShopForm: ShopFormState = {
  shopCode: '',
  channel: '',
  category: '自营',
  shopType: 'self_operated',
  platform: '',
  shop: '',
  owner: '',
  skuMappings: '0',
  frontStoreUrl: '',
  importTemplate: '',
  salesReportScope: '',
  settlementEntity: '',
  status: '启用'
};

function normalizePlatformShopRow(row: CoreRow | PlatformShopRecord): CoreRow {
  const shopCode = String(row.shopCode ?? row.id ?? '');
  const shopType = String(row.shopType ?? (String(row.category ?? '自营') === '自营' ? 'self_operated' : 'unclassified')) as PlatformShopType;
  return {
    ...row,
    id: shopCode,
    shopCode,
    channel: String(row.channel ?? ''),
    category: String(row.category ?? '自营'),
    shopType,
    shopTypeLabel: platformShopTypeOptions.find((option) => option.value === shopType)?.label ?? '待确认类型',
    platform: String(row.platform ?? ''),
    shop: String(row.shop ?? ''),
    owner: String(row.owner ?? ''),
    skuMappings: Number(row.skuMappings ?? 0),
    frontStoreUrl: String(row.frontStoreUrl ?? ''),
    importTemplate: String(row.importTemplate ?? ''),
    salesReportScope: String(row.salesReportScope ?? ''),
    settlementEntity: String(row.settlementEntity ?? ''),
    createdAt: String(row.createdAt ?? ''),
    status: String(row.status ?? '启用')
  };
}

function shopFormFromRow(row: CoreRow | undefined): ShopFormState {
  const category = String(row?.category ?? '自营');
  return {
    shopCode: String(row?.shopCode ?? row?.id ?? ''),
    channel: String(row?.channel ?? ''),
    category,
    shopType: String(row?.shopType ?? (category === '自营' ? 'self_operated' : 'unclassified')) as PlatformShopType,
    platform: String(row?.platform ?? ''),
    shop: String(row?.shop ?? ''),
    owner: String(row?.owner ?? ''),
    skuMappings: String(row?.skuMappings ?? 0),
    frontStoreUrl: String(row?.frontStoreUrl ?? ''),
    importTemplate: String(row?.importTemplate ?? ''),
    salesReportScope: String(row?.salesReportScope ?? ''),
    settlementEntity: String(row?.settlementEntity ?? ''),
    status: String(row?.status ?? '启用')
  };
}

function parseShopSkuMappings(value: string) {
  const normalized = value.trim();
  if (!normalized) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function shopFormInput(form: ShopFormState) {
  const category = form.shopType === 'self_operated' ? '自营' : '渠道';
  return {
    ...form,
    shopCode: form.shopCode.trim().toUpperCase(),
    category,
    shop: form.shop.trim(),
    skuMappings: parseShopSkuMappings(form.skuMappings)
  };
}

function platformShopWriteInput(input: ReturnType<typeof shopFormInput>, canManageShopSettlement: boolean) {
  if (canManageShopSettlement && input.shopType !== 'unclassified') {
    return input;
  }
  const profileInput: Record<string, unknown> = { ...input };
  delete profileInput.shopType;
  return profileInput;
}

function validPlatformShopCategory(value: string) {
  return value === '自营' || value === '渠道';
}

function isArchivedPlatformShop(row: CoreRow | null | undefined) {
  const status = String(row?.status ?? '');
  return status === '已归档' || status === 'archived';
}

function canHardDeletePlatformShop(row: CoreRow | null | undefined) {
  return isArchivedPlatformShop(row) && row?.canHardDelete === true;
}

function shopOwnerOptionsBlockedMessage(state: ShopOwnerOptionsState) {
  if (state.status === 'loading') {
    return '店铺负责人候选加载中，加载完成前不能新增或保存店铺。';
  }
  if (state.status === 'empty') {
    return '暂无可用店铺负责人，需先启用电商经理账号后才能新增或保存店铺。';
  }
  if (state.status === 'error') {
    return state.message;
  }
  return '店铺负责人候选尚未就绪，暂不能新增或保存店铺。';
}

function ShopOwnerOptionsNotice({ state }: { state: ShopOwnerOptionsState }) {
  if (state.status === 'idle' || state.status === 'ready') {
    return null;
  }
  const title = state.status === 'loading' ? '负责人候选加载中' : state.status === 'empty' ? '暂无可用店铺负责人' : '负责人候选加载失败';
  return (
    <div className="core-page__visibility-impact" role={state.status === 'error' ? 'alert' : 'status'}>
      <strong>{title}</strong>
      <span>{shopOwnerOptionsBlockedMessage(state)}</span>
    </div>
  );
}

function ShopEditorContent({
  mode,
  section,
  form,
  rows,
  selectedShopId,
  ownerOptions,
  ownerOptionsReady,
  ownerOptionsState,
  canManageShopSettlement,
  defaultOwner,
  onSectionChange,
  onFormChange,
  onSelectShop,
  onSave,
  onCancelEdit
}: {
  mode: 'create' | 'edit';
  section: ShopEditSection;
  form: ShopFormState;
  rows: CoreRow[];
  selectedShopId?: string;
  ownerOptions: OwnerOption[];
  ownerOptionsReady: boolean;
  ownerOptionsState: ShopOwnerOptionsState;
  canManageShopSettlement: boolean;
  defaultOwner: string;
  onSectionChange: (section: ShopEditSection) => void;
  onFormChange: (updater: (form: ShopFormState) => ShopFormState) => void;
  onSelectShop?: (row: CoreRow) => void;
  onSave: () => void;
  onCancelEdit: () => void;
}) {
  const selectedSection = shopEditSections.find((item) => item.key === section) ?? shopEditSections[0];
  const directoryRows = rows.map((row) => ({ ...row, __selected: String(row.id) === selectedShopId }));
  return (
    <div className="core-page__management-editor">
      <nav aria-label="店铺资料类型" className="core-page__catalog-nav">
        {shopEditSections.map((item) => {
          const selected = item.key === section;
          return (
            <button
              aria-label={item.label}
              aria-pressed={selected}
              className="core-page__catalog-nav-item"
              data-selected={selected || undefined}
              key={item.key}
              onClick={() => onSectionChange(item.key)}
              type="button"
            >
              <span className="core-page__catalog-nav-label">{item.label}</span>
              <span className="core-page__catalog-nav-meta">{item.meta}</span>
              <span className="core-page__catalog-nav-hint">{item.hint}</span>
            </button>
          );
        })}
      </nav>
      <div className="core-page__catalog-workspace">
        <section aria-label={`${selectedSection.label}编辑区`} className="core-page__catalog-editor">
          <div className="core-page__catalog-editor-header">
            <div>
              <strong>{mode === 'edit' ? '编辑店铺档案' : '新增店铺档案'}</strong>
              <span>保存编码会同步渠道报价、销售导入和店铺目录引用。</span>
            </div>
            <span className="ds-chip">{mode === 'edit' ? '编辑中' : '新增'}</span>
          </div>
          <ShopOwnerOptionsNotice state={ownerOptionsState} />
          {section === 'profile' ? (
            <div className="core-page__catalog-form">
              <label className="core-page__write-field">
                <span>店铺编码</span>
                <input className="ds-input" value={form.shopCode} onChange={(event) => onFormChange((current) => ({ ...current, shopCode: event.target.value.toUpperCase() }))} />
              </label>
              <label className="core-page__write-field">
                <span>店铺名称</span>
                <input className="ds-input" value={form.shop} onChange={(event) => onFormChange((current) => ({ ...current, shop: event.target.value }))} />
              </label>
              <label className="core-page__write-field">
                <span>负责人</span>
                <Select
                  ariaLabel="负责人"
                  disabled={!ownerOptionsReady}
                  loading={ownerOptionsState.status === 'loading'}
                  loadingLabel="负责人候选加载中"
                  onValueChange={(nextValue) => onFormChange((current) => ({ ...current, owner: nextValue }))}
                  options={ownerOptions.map((option) => ({ label: option.label, value: option.label }))}
                  placeholder={ownerOptionsState.status === 'empty' ? '暂无可用负责人' : '负责人候选不可用'}
                  value={ownerOptionsReady ? form.owner || (mode === 'create' ? defaultOwner : '') : ''}
                />
              </label>
              <label className="core-page__write-field">
                <span>店铺类型</span>
                <Select
                  ariaLabel="店铺类型"
                  disabled={!canManageShopSettlement}
                  onValueChange={(nextValue) => onFormChange((current) => ({ ...current, shopType: nextValue as PlatformShopType }))}
                  options={platformShopTypeOptions}
                  value={form.shopType}
                />
              </label>
              <label className="core-page__write-field">
                <span>状态</span>
                <Select
                  ariaLabel="状态"
                  onValueChange={(nextValue) => onFormChange((current) => ({ ...current, status: nextValue }))}
                  options={[
                    { label: '启用', value: '启用' },
                    { label: '停用', value: '停用' }
                  ]}
                  value={form.status}
                />
              </label>
            </div>
          ) : null}
          {section === 'frontStore' ? (
            <div className="core-page__catalog-form">
              <label className="core-page__write-field">
                <span>平台</span>
                <input className="ds-input" value={form.platform} onChange={(event) => onFormChange((current) => ({ ...current, platform: event.target.value }))} />
              </label>
              <label className="core-page__write-field">
                <span>渠道 Key</span>
                <input className="ds-input" value={form.channel} onChange={(event) => onFormChange((current) => ({ ...current, channel: event.target.value }))} />
              </label>
              <label className="core-page__write-field core-page__write-field--wide">
                <span>前台店铺链接</span>
                <input className="ds-input" value={form.frontStoreUrl} onChange={(event) => onFormChange((current) => ({ ...current, frontStoreUrl: event.target.value }))} />
              </label>
            </div>
          ) : null}
          {section === 'sync' ? (
            <div className="core-page__catalog-form">
              <label className="core-page__write-field">
                <span>数据导入设置</span>
                <input className="ds-input" value={form.importTemplate} onChange={(event) => onFormChange((current) => ({ ...current, importTemplate: event.target.value }))} />
              </label>
              <label className="core-page__write-field">
                <span>报表口径</span>
                <input className="ds-input" value={form.salesReportScope} onChange={(event) => onFormChange((current) => ({ ...current, salesReportScope: event.target.value }))} />
              </label>
              <label className="core-page__write-field">
                <span>结算主体</span>
                <input className="ds-input" value={form.settlementEntity} onChange={(event) => onFormChange((current) => ({ ...current, settlementEntity: event.target.value }))} />
              </label>
            </div>
          ) : null}
          <div className="core-page__catalog-actions">
            <button className="ds-button ds-button--primary" disabled={!ownerOptionsReady} onClick={onSave} type="button">
              保存店铺档案
            </button>
            {mode === 'edit' ? (
              <button className="ds-button" onClick={onCancelEdit} type="button">
                取消编辑
              </button>
            ) : null}
          </div>
        </section>
        <section aria-label="店铺目录列表" className="core-page__catalog-list">
          <div className="core-page__catalog-list-header">
            <div>
              <strong>店铺目录</strong>
              <span>{rows.length} 条记录，编码变更后会同步前台引用。</span>
            </div>
          </div>
          <DataTable<CoreRow>
            columns={[
              { key: 'shopCode', title: '店铺编码', width: 164 },
              { key: 'shopTypeLabel', title: '店铺类型', width: 120 },
              { key: 'platform', title: '平台', width: 112 },
              { key: 'shop', title: '店铺', width: 180 },
              { key: 'status', title: '状态', type: 'status', width: 96 }
            ]}
            density="compact"
            emptyState={{ title: '暂无店铺目录', description: '新增店铺后会进入同一套前台渠道数据源。' }}
            onRowClick={mode === 'edit' ? onSelectShop : undefined}
            preferenceKey="platform-shops.editor-directory"
            rowKey="id"
            rows={directoryRows}
            toolbar={{ densityToggle: true }}
          />
        </section>
      </div>
    </div>
  );
}

export function PlatformBrandPage({ route, futureWriteApis = false }: { route: RouteDefinition; futureWriteApis?: boolean }) {
  const [message, setMessage] = useState<string | null>(null);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [trafficSort, setTrafficSort] = useState<SortState>({ field: 'month', direction: 'desc' });
  const [shopSort, setShopSort] = useState<SortState>({ field: 'createdAt', direction: 'asc' });
  const [shopsState, setShopsState] = useState<CoreRow[]>([]);
  const [selectedShopId, setSelectedShopId] = useState('');
  const [shopsLoading, setShopsLoading] = useState(true);
  const [shopsError, setShopsError] = useState<LoadErrorState>(null);
  const [shopAliases, setShopAliases] = useState<PlatformShopAliasRecord[]>([]);
  const [aliasShopId, setAliasShopId] = useState('');
  const [aliasRawShopName, setAliasRawShopName] = useState('');
  const [aliasSaving, setAliasSaving] = useState(false);
  const [aliasDeletingId, setAliasDeletingId] = useState<string | null>(null);
  const [shopDrawerMode, setShopDrawerMode] = useState<'create' | 'view' | 'edit' | 'settlement' | null>(null);
  const [settlementShopType, setSettlementShopType] = useState<PlatformShopType>('unclassified');
  const [shopEditSection, setShopEditSection] = useState<ShopEditSection>('profile');
  const [shopDeleteTarget, setShopDeleteTarget] = useState<CoreRow | null>(null);
  const [shopActionMenu, setShopActionMenu] = useState<ShopActionMenuState | null>(null);
  const shopActionMenuRef = useRef<HTMLDivElement | null>(null);
  const shopActionMenuTriggerRef = useRef<HTMLElement | null>(null);
  const [newShopForm, setNewShopForm] = useState<ShopFormState>(emptyShopForm);
  const [shopOwnerOptions, setShopOwnerOptions] = useState<OwnerOption[]>([]);
  const [shopOwnerOptionsState, setShopOwnerOptionsState] = useState<ShopOwnerOptionsState>({ status: 'loading' });
  const [trafficRows] = useState<CoreRow[]>([]);
  const defaultShopOwner = shopOwnerOptions[0]?.label ?? '';
  const filteredShops = shopsState.filter((row) => {
    const keyword = String(filters.keyword ?? '').trim();
    const platform = String(filters.platform ?? '');
    const status = String(filters.status ?? '');
    return (
      (!keyword ||
        String(row.shopCode).includes(keyword) ||
        String(row.id).includes(keyword) ||
        String(row.shop).includes(keyword) ||
        String(row.owner).includes(keyword) ||
        String(row.shopTypeLabel).includes(keyword)) &&
      (!platform || row.platform === platform) &&
      (!status || row.status === status)
    );
  });
  const selectedShop = shopsState.find((row) => String(row.id) === selectedShopId) ?? shopsState[0];
  const shopActionMenuRow = shopActionMenu ? shopsState.find((row) => String(row.id) === shopActionMenu.shopId) : undefined;
  const shopActionMenuDeleteBlocked = isArchivedPlatformShop(shopActionMenuRow) && !canHardDeletePlatformShop(shopActionMenuRow);
  const shopDeleteTargetIsArchived = isArchivedPlatformShop(shopDeleteTarget);
  const shopDeleteTargetCanHardDelete = canHardDeletePlatformShop(shopDeleteTarget);
  const canViewShopList = hasAnyPermission(['sales.view', 'salesData.view', 'dealerPrice.manage', 'platformShop.manage', 'inventory.view', 'inventory.manage']);
  const canManageShopProfiles = usePermission('platformShop.manage');
  const canManageDealerPrices = usePermission('dealerPrice.manage');
  const canManageShopSettlement = canManageShopProfiles || canManageDealerPrices || getRuntimeUser()?.roleId === 'system_admin';
  const canManageInventory = usePermission('inventory.manage');
  const canManageAliases = canManageShopProfiles || canManageInventory;
  const shopOwnerOptionsReady =
    canManageShopProfiles && shopOwnerOptionsState.status === 'ready' && shopOwnerOptions.length > 0;
  const selectableShops: CoreRow[] = sortedRows(
    filteredShops.map((row) => ({
      ...row,
      aliases: shopAliases.filter((alias) => alias.shopId === String(row.id) && alias.status !== '已归档' && alias.status !== 'archived').map((alias) => alias.rawShopName).join('、'),
      __selected: String(row.id) === selectedShopId
    })),
    shopSort
  );
  const activeShopOptions = shopsState
    .filter((shop) => String(shop.status) !== '已归档' && String(shop.status) !== 'archived')
    .map((shop) => ({ label: `${String(shop.shop)} / ${String(shop.shopCode)}`, value: String(shop.id) }));

  function shopMenuPositionFromEvent(event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 200;
    const menuHeight = 220;
    const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth;
    const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight;
    const pointerX = 'clientX' in event && event.clientX > 0 ? event.clientX : rect.right - 16;
    const pointerY = 'clientY' in event && event.clientY > 0 ? event.clientY : rect.top + rect.height / 2;

    return {
      left: Math.min(Math.max(pointerX, 12), Math.max(12, viewportWidth - menuWidth - 12)),
      top: Math.min(Math.max(pointerY + 8, 12), Math.max(12, viewportHeight - menuHeight - 12))
    };
  }

  function openShopActionMenu(row: CoreRow, event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    setSelectedShopId(String(row.id));
    shopActionMenuTriggerRef.current = event.currentTarget;
    setShopActionMenu({ shopId: String(row.id), ...shopMenuPositionFromEvent(event) });
  }

  const closeShopActionMenu = useCallback((options?: { restoreFocus?: boolean }) => {
    setShopActionMenu(null);
    if (options?.restoreFocus) {
      shopActionMenuTriggerRef.current?.focus();
    }
  }, []);

  function runShopMenuAction(action: () => void | Promise<void>) {
    closeShopActionMenu();
    void action();
  }

  function handleShopActionMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const menuItems = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    const currentIndex = menuItems.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeShopActionMenu({ restoreFocus: true });
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const fallbackIndex = event.key === 'ArrowUp' || event.key === 'End' ? menuItems.length - 1 : 0;
      const nextIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? menuItems.length - 1
            : currentIndex >= 0
              ? (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + menuItems.length) % menuItems.length
              : fallbackIndex;
      menuItems[nextIndex]?.focus();
    }
  }

  const applyPlatformShopRows = useCallback((rows: Array<CoreRow | PlatformShopRecord>, preferredShopId?: string) => {
    const normalizedRows = rows.map(normalizePlatformShopRow);
    setShopsState(normalizedRows);
    setSelectedShopId((currentId) => {
      const requestedId = preferredShopId || currentId;
      return normalizedRows.some((row) => String(row.id) === requestedId) ? requestedId : String(normalizedRows[0]?.id ?? '');
    });
    return normalizedRows;
  }, []);

  const refreshPlatformShops = useCallback(async (preferredShopId?: string) => {
    const response = await listPlatformShops();
    return applyPlatformShopRows(response.data, preferredShopId);
  }, [applyPlatformShopRows]);

  const refreshPlatformShopAliases = useCallback(async () => {
    const response = await listPlatformShopAliases();
    setShopAliases(response.data);
    return response.data;
  }, []);

  useEffect(() => {
    if (!canViewShopList) {
      setShopsLoading(false);
      return undefined;
    }
    let isMounted = true;
    setShopsLoading(true);
    setShopsError(null);
    void listPlatformShops()
      .then((response) => {
        if (!isMounted) {
          return;
        }
        applyPlatformShopRows(response.data);
        setShopsLoading(false);
      })
      .catch((error) => {
        if (!isMounted) {
          return;
        }
        setShopsState([]);
        setSelectedShopId('');
        setShopsError({ message: getApiErrorMessage(error, '店铺主数据加载失败，请检查登录状态和权限。'), code: 'PLATFORM_SHOPS_LOAD_FAILED' });
        setShopsLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, [applyPlatformShopRows, canViewShopList]);

  useEffect(() => {
    if (!canViewShopList) {
      return undefined;
    }
    let isMounted = true;
    void listPlatformShopAliases()
      .then((response) => {
        if (!isMounted) {
          return;
        }
        setShopAliases(response.data);
      })
      .catch(() => undefined);
    return () => {
      isMounted = false;
    };
  }, [canViewShopList]);

  useEffect(() => {
    if (!aliasShopId && activeShopOptions[0]?.value) {
      setAliasShopId(activeShopOptions[0].value);
      return;
    }
    if (aliasShopId && activeShopOptions.length > 0 && !activeShopOptions.some((option) => option.value === aliasShopId)) {
      setAliasShopId(activeShopOptions[0]?.value ?? '');
    }
  }, [activeShopOptions, aliasShopId]);

  useEffect(() => {
    if (!canManageShopProfiles) {
      setShopOwnerOptions([]);
      setShopOwnerOptionsState({ status: 'idle' });
      return undefined;
    }
    let requestActive = true;
    setShopOwnerOptions([]);
    setShopOwnerOptionsState({ status: 'loading' });
    void listPlatformShopOwnerOptions()
      .then((response) => {
        if (!requestActive) {
          return;
        }
        const approvedOwners = response.data.map((owner) => ({
          ...owner,
          label: `${owner.id} / ${owner.name}`
        }));
        setShopOwnerOptions(approvedOwners);
        if (approvedOwners.length === 0) {
          setShopOwnerOptionsState({ status: 'empty' });
          return;
        }
        setShopOwnerOptionsState({ status: 'ready' });
      })
      .catch((error) => {
        if (requestActive) {
          const errorMessage = getApiErrorMessage(error, '店铺负责人候选加载失败，暂不能新增或修改店铺。');
          setShopOwnerOptions([]);
          setShopOwnerOptionsState({ status: 'error', message: errorMessage });
          setMessage(errorMessage);
        }
      });
    return () => {
      requestActive = false;
    };
  }, [canManageShopProfiles]);

  useEffect(() => {
    if (!shopActionMenu) {
      return undefined;
    }
    const focusFrame = window.requestAnimationFrame(() => {
      shopActionMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    });

    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && shopActionMenuRef.current?.contains(event.target)) {
        return;
      }
      closeShopActionMenu();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        closeShopActionMenu();
      }
    }

    function handleWindowMenuClose() {
      closeShopActionMenu();
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleWindowMenuClose);
    window.addEventListener('scroll', handleWindowMenuClose, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleWindowMenuClose);
      window.removeEventListener('scroll', handleWindowMenuClose, true);
    };
  }, [closeShopActionMenu, shopActionMenu]);

  function openCreateShopDrawer() {
    if (!shopOwnerOptionsReady) {
      const errorMessage = shopOwnerOptionsBlockedMessage(shopOwnerOptionsState);
      setMessage(errorMessage);
      showToast('error', errorMessage);
      return;
    }
    setShopEditSection('profile');
    setNewShopForm({ ...emptyShopForm, owner: defaultShopOwner });
    setShopDrawerMode('create');
  }

  function openViewShopDrawer(row: CoreRow) {
    setSelectedShopId(String(row.id));
    setShopDrawerMode('view');
  }

  function openEditShopDrawer(row: CoreRow) {
    setSelectedShopId(String(row.id));
    setShopEditSection('profile');
    setNewShopForm(shopFormFromRow(row));
    setShopDrawerMode('edit');
  }

  function openSettlementShopDrawer(row: CoreRow) {
    setSelectedShopId(String(row.id));
    setSettlementShopType(String(row.shopType ?? 'unclassified') as PlatformShopType);
    setShopDrawerMode('settlement');
  }

  function selectShopInEditor(row: CoreRow) {
    setSelectedShopId(String(row.id));
    setNewShopForm(shopFormFromRow(row));
  }

  async function saveShop() {
    if (!shopOwnerOptionsReady) {
      const errorMessage = shopOwnerOptionsBlockedMessage(shopOwnerOptionsState);
      setMessage(errorMessage);
      showToast('error', errorMessage);
      return;
    }
    const input = shopFormInput({
      ...newShopForm,
      owner: newShopForm.owner || (shopDrawerMode === 'create' ? defaultShopOwner : '')
    });
    if (input.skuMappings === null) {
      setMessage('历史货品映射数必须是有效数字，空字段不会按 0 保存');
      showToast('error', '历史货品映射数必须是有效数字，空字段不会按 0 保存');
      return;
    }
    if (!input.shop) {
      setMessage('店铺名称不能为空。');
      showToast('error', '店铺名称不能为空。');
      return;
    }
    if (!validPlatformShopCategory(input.category)) {
      setMessage('店铺类别必须是自营或渠道。');
      showToast('error', '店铺类别必须是自营或渠道。');
      return;
    }
    if (shopDrawerMode === 'edit') {
      try {
        const response = await updatePlatformShop(selectedShopId, platformShopWriteInput(input, canManageShopSettlement));
        await refreshPlatformShops(response.data.id);
        setShopDrawerMode(null);
        setMessage(`${input.shop} 的店铺资料已保存，相关前台引用会同步更新`);
        showToast('success', `${input.shop} 的店铺资料已保存`);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : `${input.shop} 的店铺资料保存失败，请检查登录状态和权限`;
        setMessage(errorMessage);
        showToast('error', errorMessage);
      }
      return;
    }
    try {
      const response = await createPlatformShop(platformShopWriteInput(input, canManageShopSettlement));
      await refreshPlatformShops(response.data.id);
      setShopDrawerMode(null);
      setMessage(`已新增店铺 ${response.data.shop}`);
      showToast('success', `已新增店铺 ${response.data.shop}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '新增店铺失败，请检查登录状态和权限';
      setMessage(errorMessage);
      showToast('error', errorMessage);
    }
  }

  async function saveShopSettlementType() {
    if (!selectedShop || !canManageShopSettlement) {
      return;
    }
    try {
      const response = await updatePlatformShopSettlementType(String(selectedShop.id), settlementShopType);
      await refreshPlatformShops(response.data.id);
      setShopDrawerMode(null);
      setMessage(`${response.data.shop} 的店铺类型已保存`);
      showToast('success', `${response.data.shop} 的店铺类型已保存`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '店铺类型保存失败，请检查权限和写入能力。';
      setMessage(errorMessage);
      showToast('error', errorMessage);
    }
  }

  async function deleteShop(row: CoreRow, hard = false) {
    const shopName = String(row.shop ?? '');
    const shopId = String(row.id ?? row.shopCode ?? '');
    setShopDeleteTarget(null);
    try {
      const response = await deletePlatformShop(shopId, { hard });
      await Promise.all([refreshPlatformShops(response.data.deleteMode === 'hard_deleted' ? undefined : shopId), refreshPlatformShopAliases()]);
      setShopDrawerMode(null);
      if (response.data.deleteMode === 'hard_deleted') {
        setSelectedShopId((currentId) => (currentId === shopId ? '' : currentId));
        setMessage(`已永久删除店铺 ${shopName}`);
        showToast('success', `已永久删除店铺 ${shopName}`);
        return;
      }
      setMessage(`已归档店铺 ${shopName}，不会被物理删除。`);
      showToast('success', `已归档店铺 ${shopName}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : `删除店铺 ${shopName} 失败，请检查引用状态和权限。`;
      setMessage(errorMessage);
      showToast('error', errorMessage);
    }
  }

  async function createAliasMapping() {
    const rawShopName = aliasRawShopName.trim();
    if (!aliasShopId || !rawShopName) {
      setMessage('请选择规范店铺并填写原始店铺名。');
      showToast('error', '请选择规范店铺并填写原始店铺名。');
      return;
    }
    setAliasSaving(true);
    try {
      const response = await createPlatformShopAlias({ shopId: aliasShopId, rawShopName });
      await refreshPlatformShopAliases();
      setAliasRawShopName('');
      setMessage(`已新增店铺别名 ${response.data.rawShopName} -> ${response.data.shop}`);
      showToast('success', `已新增店铺别名 ${response.data.rawShopName}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '店铺别名新增失败，请检查是否重复或权限不足。';
      setMessage(errorMessage);
      showToast('error', errorMessage);
    } finally {
      setAliasSaving(false);
    }
  }

  async function deleteAliasMapping(alias: PlatformShopAliasRecord) {
    setAliasDeletingId(alias.id);
    try {
      await deletePlatformShopAlias(alias.id);
      setShopAliases((rows) => rows.filter((row) => row.id !== alias.id));
      setMessage(`已删除店铺别名 ${alias.rawShopName}`);
      showToast('success', `已删除店铺别名 ${alias.rawShopName}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '店铺别名删除失败，请检查登录状态和权限。';
      setMessage(errorMessage);
      showToast('error', errorMessage);
    } finally {
      setAliasDeletingId(null);
    }
  }

  return (
    <PageFrame description="统一管理各店铺档案、别名、销售导入路径、渠道报价归属和销售报表口径。" route={route}>
      {message ? <span className="ds-value ds-value--muted">{message}</span> : null}
      {canManageShopProfiles ? <ShopOwnerOptionsNotice state={shopOwnerOptionsState} /> : null}
      <Section title="店铺管理总览">
        <div className="core-page__import-summary">
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">接入平台</span>
            <strong>{new Set(shopsState.map((row) => String(row.platform))).size}</strong>
            <span className="ds-value ds-value--muted">{Array.from(new Set(shopsState.map((row) => String(row.platform)))).join('、')}</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">店铺</span>
            <strong>{shopsState.length}</strong>
            <span className="ds-value ds-value--muted">用于销售导入和渠道报价归属。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">店铺别名</span>
            <strong>{shopAliases.filter((alias) => alias.status !== '已归档' && alias.status !== 'archived').length}</strong>
            <span className="ds-value ds-value--muted">同一店铺编码可维护多个导入原始名。</span>
          </div>
        </div>
      </Section>
      <Section
        action={canManageShopProfiles ? <button className="ds-button ds-button--primary" disabled={!shopOwnerOptionsReady} onClick={openCreateShopDrawer} type="button">新增店铺</button> : undefined}
        title="店铺列表"
      >
        {shopsError ? (
          <ErrorState description={shopsError.message} errorCode={shopsError.code} onRetry={() => void refreshPlatformShops().then(() => setShopsError(null)).catch((error) => setShopsError({ message: getApiErrorMessage(error, '店铺主数据加载失败，请检查登录状态和权限。'), code: 'PLATFORM_SHOPS_LOAD_FAILED' }))} />
        ) : (
          <DataTable<CoreRow>
            columns={[
              { key: 'shop', title: '店铺', sortable: true, width: 180 },
              { key: 'aliases', title: '店铺别名', sortable: true, width: 240 },
              { key: 'shopTypeLabel', title: '店铺类型', sortable: true, width: 120 },
              { key: 'platform', title: '平台', sortable: true, width: 132 },
              { key: 'shopCode', title: '编码', sortable: true, width: 164 },
              { key: 'owner', title: '负责人', sortable: true },
              statusColumn,
              createdAtColumn,
              {
                key: 'action',
                reorderable: false,
                title: '操作',
                width: 72,
                render: (row) => (
                  <div className="core-page__row-actions core-page__row-actions--menu">
                    <button
                      aria-expanded={shopActionMenu?.shopId === String(row.id)}
                      aria-haspopup="menu"
                      aria-label={`打开 ${String(row.shop)} 操作选单`}
                      className="core-page__row-action-trigger"
                      onClick={(event) => {
                        event.stopPropagation();
                        openShopActionMenu(row, event);
                      }}
                      title="操作"
                      type="button"
                    >
                      <MoreHorizontal aria-hidden="true" size={16} />
                    </button>
                  </div>
                )
              }
            ]}
            density="compact"
            emptyState={{ title: '暂无店铺平台', description: '当前筛选条件下没有匹配的店铺平台。' }}
            filters={[
              {
                key: 'platform',
                label: '平台',
                options: Array.from(new Set(shopsState.map((shop) => String(shop.platform)))).map((platform) => ({ label: platform, value: platform })),
                type: 'select'
              },
              {
                key: 'status',
                label: '状态',
                options: [
                  { label: '启用', value: '启用' },
                  { label: '停用', value: '停用' }
                ],
                type: 'select'
              }
            ]}
            filterValue={filters}
            loading={shopsLoading}
            manualFiltering
            onFilterChange={setFilters}
            onRowClick={openShopActionMenu}
            onSortChange={setShopSort}
            preferenceKey="platform-shops.main"
            quickSearch
            rowActivationDescription={(row) => `按 Enter 或空格打开 ${String(row.shop)} 操作选单`}
            rowActivationHasPopup="menu"
            rowKey="id"
            rowStatus={statusFor}
            rows={shopsLoading ? [] : selectableShops}
            sort={shopSort}
            toolbar={{ densityToggle: true }}
          />
        )}
      </Section>
      <Section
        description="出库导入会读取这些映射，把仓库原档中的原始店铺名解析为系统中已维护的规范店铺。"
        title="店铺别名 / 原始名映射"
      >
        {canManageAliases ? (
          <div className="core-page__component-row">
            <Select
              ariaLabel="选择规范店铺"
              disabled={activeShopOptions.length === 0 || aliasSaving}
              onValueChange={setAliasShopId}
              options={activeShopOptions}
              placeholder="选择规范店铺"
              value={aliasShopId}
            />
            <label className="core-page__form-field">
              <span>原始店铺名</span>
              <input
                aria-label="原始店铺名"
                className="ds-input"
                onChange={(event) => setAliasRawShopName(event.target.value)}
                placeholder="仓库原档中的店铺名"
                type="text"
                value={aliasRawShopName}
              />
            </label>
            <button className="ds-button ds-button--primary" disabled={aliasSaving || !aliasShopId || !aliasRawShopName.trim()} onClick={() => void createAliasMapping()} type="button">
              {aliasSaving ? '新增中' : '新增别名'}
            </button>
          </div>
        ) : null}
        <DataTable<PlatformShopAliasRecord>
          columns={[
            { key: 'rawShopName', title: '原始店铺名', sortable: true },
            { key: 'shop', title: '规范店铺', sortable: true },
            { key: 'shopCode', title: '规范编码', sortable: true, width: 168 },
            { key: 'platform', title: '平台', sortable: true, width: 132 },
            { key: 'normalizedRawShopName', title: '归一化键', sortable: true },
            ...(canManageAliases
              ? [
                  {
                    key: 'action',
                    reorderable: false,
                    title: '操作',
                    width: 96,
                    render: (alias: PlatformShopAliasRecord) => (
                      <button
                        aria-label={`删除别名 ${alias.rawShopName}`}
                        className="core-page__row-action-trigger"
                        disabled={aliasDeletingId === alias.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          void deleteAliasMapping(alias);
                        }}
                        title="删除别名"
                        type="button"
                      >
                        <Trash2 aria-hidden="true" size={16} />
                      </button>
                    )
                  } satisfies Column<PlatformShopAliasRecord>
                ]
              : [])
          ]}
          density="compact"
          emptyState={{ title: '暂无店铺别名', description: canManageAliases ? '新增原始店铺名后，出库导入检查会用同一归一化规则匹配。' : '当前没有店铺别名映射。' }}
          preferenceKey="platform-shops.aliases"
          rowKey="id"
          rows={shopAliases}
          toolbar={{ densityToggle: true }}
        />
      </Section>
      {shopActionMenu && shopActionMenuRow && typeof document !== 'undefined'
        ? createPortal(
            <div
              aria-label={`${String(shopActionMenuRow.shop)} 操作选单`}
              className="core-page__row-action-menu"
              onKeyDown={handleShopActionMenuKeyDown}
              ref={shopActionMenuRef}
              role="menu"
              style={{ left: shopActionMenu.left, top: shopActionMenu.top } as CSSProperties}
            >
              <button role="menuitem" type="button" onClick={() => runShopMenuAction(() => openViewShopDrawer(shopActionMenuRow))}>
                <Eye aria-hidden="true" size={15} />
                查看店铺
              </button>
              {canManageShopProfiles ? (
                <>
                  <button role="menuitem" type="button" onClick={() => runShopMenuAction(() => openEditShopDrawer(shopActionMenuRow))}>
                    <PencilLine aria-hidden="true" size={15} />
                    编辑店铺
                  </button>
                  <button disabled role="menuitem" title="暂未开放" type="button">
                    {shopActionMenuRow.status === '启用' ? <Ban aria-hidden="true" size={15} /> : <CheckCircle2 aria-hidden="true" size={15} />}
                    {shopActionMenuRow.status === '启用' ? '停用店铺（暂未开放）' : '启用店铺（暂未开放）'}
                  </button>
                  <button
                    className="core-page__row-action-menu-danger"
                    disabled={shopActionMenuDeleteBlocked}
                    role="menuitem"
                    title={shopActionMenuDeleteBlocked ? '存在业务引用，仅可保持归档。' : '删除店铺'}
                    type="button"
                    onClick={() => runShopMenuAction(() => setShopDeleteTarget(shopActionMenuRow))}
                  >
                    <Trash2 aria-hidden="true" size={15} />
                    {shopActionMenuDeleteBlocked ? '存在引用，仅可保持归档' : '删除店铺'}
                  </button>
                </>
              ) : null}
              {!canManageShopProfiles && canManageShopSettlement ? (
                <button role="menuitem" type="button" onClick={() => runShopMenuAction(() => openSettlementShopDrawer(shopActionMenuRow))}>
                  <PencilLine aria-hidden="true" size={15} />
                  设置店铺类型
                </button>
              ) : null}
            </div>,
            document.body
          )
        : null}
      <Section
        action={<button className="ds-button ds-button--primary" disabled type="button">导入投流数据（开发中）</button>}
        title="投流数据导入"
      >
        <DataTable<CoreRow>
          columns={[
            { key: 'month', title: '月份', sortable: true },
            { key: 'platform', title: '平台', sortable: true },
            { key: 'shop', title: '店铺', sortable: true },
            { key: 'influencer', title: '达人', sortable: true },
            { key: 'spend', title: '投流花费', sortable: true, type: 'money' },
            { key: 'orders', title: '归因订单', sortable: true, type: 'quantity' },
            statusColumn
          ]}
          density="compact"
          emptyState={{ title: '暂无投流数据', description: '导入平台投流文件后可在这里查看店铺和达人表现。' }}
          onSortChange={setTrafficSort}
          preferenceKey="platform-shops.traffic"
          rowKey="id"
          rowStatus={statusFor}
          rows={sortedRows(trafficRows, trafficSort)}
          sort={trafficSort}
          toolbar={{ densityToggle: true, export: { scope: 'platform_traffic', permission: 'export.excel' } }}
        />
      </Section>
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setShopDrawerMode(null) }
        ]}
        onClose={() => setShopDrawerMode(null)}
        open={shopDrawerMode === 'create' || shopDrawerMode === 'edit'}
        subtitle="店铺用于销售导入、历史货品映射和渠道报价归属"
        title={shopDrawerMode === 'edit' ? '编辑店铺' : '新增店铺'}
        width="lg"
      >
        <ShopEditorContent
          canManageShopSettlement={canManageShopSettlement}
          defaultOwner={defaultShopOwner}
          form={newShopForm}
          mode={shopDrawerMode === 'edit' ? 'edit' : 'create'}
          onCancelEdit={() => selectedShop && setNewShopForm(shopFormFromRow(selectedShop))}
          onFormChange={setNewShopForm}
          onSelectShop={selectShopInEditor}
          onSave={() => {
            void saveShop();
          }}
          onSectionChange={setShopEditSection}
          ownerOptions={shopOwnerOptions}
          ownerOptionsReady={shopOwnerOptionsReady}
          ownerOptionsState={shopOwnerOptionsState}
          rows={shopsState}
          section={shopEditSection}
          selectedShopId={selectedShopId}
        />
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setShopDrawerMode(null) },
          ...(canManageShopProfiles ? [{ key: 'edit', label: '编辑店铺', onClick: () => selectedShop && openEditShopDrawer(selectedShop), variant: 'primary' as const }] : [])
        ]}
        onClose={() => setShopDrawerMode(null)}
        open={shopDrawerMode === 'view' && Boolean(selectedShop)}
        status={String(selectedShop?.status ?? '')}
        subtitle={String(selectedShop?.platform ?? '')}
        title="店铺详情"
        width="lg"
      >
        <div className="core-page__detail-grid">
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">店铺编码</span>
            <strong>{String(selectedShop?.shopCode ?? selectedShop?.id ?? '')}</strong>
            <span className="ds-value ds-value--muted">用于销售导入、渠道报价和历史货品映射。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">平台</span>
            <strong>{String(selectedShop?.platform ?? '')}</strong>
            <span className="ds-value ds-value--muted">影响销售数据导入设置。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">店铺类型</span>
            <strong>{String(selectedShop?.shopTypeLabel ?? '待确认类型')}</strong>
            <span className="ds-value ds-value--muted">决定自营仓库金额或经销商货品价格口径。</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">店铺</span>
            <strong>{String(selectedShop?.shop ?? '')}</strong>
            <span className="ds-value ds-value--muted">负责人：{String(selectedShop?.owner ?? '')}</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">历史货品映射</span>
            <strong>{Number(selectedShop?.skuMappings ?? 0)}</strong>
            <span className="ds-value ds-value--muted">仅用于兼容旧平台字段，不作为新的货品身份。</span>
          </div>
        </div>
        {selectedShop ? (
          <DealerPricePanel
            futureWriteApis={futureWriteApis}
            shopId={String(selectedShop.id)}
            shopType={String(selectedShop.shopType ?? 'unclassified')}
          />
        ) : null}
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setShopDrawerMode(null) },
          { key: 'save', label: '保存店铺类型', onClick: () => void saveShopSettlementType(), variant: 'primary' }
        ]}
        onClose={() => setShopDrawerMode(null)}
        open={shopDrawerMode === 'settlement' && Boolean(selectedShop) && canManageShopSettlement}
        subtitle={String(selectedShop?.shop ?? '')}
        title="设置店铺类型"
        width="md"
      >
        <div className="core-page__catalog-form">
          <label className="core-page__write-field">
            <span>店铺类型</span>
            <Select
              ariaLabel="店铺类型"
              onValueChange={(nextValue) => setSettlementShopType(nextValue as PlatformShopType)}
              options={platformShopTypeOptions}
              value={settlementShopType}
            />
          </label>
          <div className="core-page__visibility-impact" role="note">
            <strong>结算口径</strong>
            <span>自营店铺读取仓库销售额字段；经销商店铺按店铺专属货品价目表结算；待确认类型不会进入正式销售入账。</span>
          </div>
        </div>
      </DetailDrawer>
      <ConfirmDialog
        confirmText={shopDeleteTargetIsArchived && shopDeleteTargetCanHardDelete ? '永久删除店铺' : '归档店铺'}
        description={
          shopDeleteTargetIsArchived && shopDeleteTargetCanHardDelete
            ? `二次确认后将永久删除 ${String(shopDeleteTarget?.shop ?? '')} 及其店铺别名；仅已归档且无业务引用的店铺允许执行此操作。`
            : `归档后 ${String(shopDeleteTarget?.shop ?? '')} 会保留历史资料和业务引用，不会物理删除，也不再参与新的销售导入和历史货品映射。`
        }
        onCancel={() => setShopDeleteTarget(null)}
        onConfirm={() => {
          if (shopDeleteTarget) {
            void deleteShop(shopDeleteTarget, shopDeleteTargetIsArchived && shopDeleteTargetCanHardDelete);
          }
        }}
        open={Boolean(shopDeleteTarget) && (!shopDeleteTargetIsArchived || shopDeleteTargetCanHardDelete)}
        risk="danger"
        title={shopDeleteTargetIsArchived && shopDeleteTargetCanHardDelete ? '永久删除店铺' : '归档店铺'}
      />
    </PageFrame>
  );
}

export function ApiKeysPage({ route }: { route: RouteDefinition }) {
  return (
    <PageFrame description="展示 API 密钥标识、授权范围和访问日志的信息架构；当前未接入真实密钥管理后端。" route={route}>
      <div className="core-page__visibility-impact" role="note">
        <strong>尚未开放编辑</strong>
        <span>当前页面不创建、不展示也不保存真实密钥；正式密钥管理 API 开放后再启用写入口。</span>
      </div>
      <Section title="API 密钥列表">{table('api-management.keys', apiKeyRows, [{ key: 'keyName', title: '名称' }, { key: 'keyPreview', title: '密钥标识' }, { key: 'owner', title: '负责人' }, { key: 'scopes', title: '授权范围' }, statusColumn])}</Section>
      <Section title="授权范围表">{table('api-management.scopes', apiScopeRows, [{ key: 'scope', title: '授权范围' }, { key: 'description', title: '说明' }, statusColumn])}</Section>
      <Section title="访问日志">{table('api-management.access-logs', accessLogRows, [{ key: 'at', title: '时间' }, { key: 'keyName', title: '密钥' }, { key: 'endpoint', title: '接口路径' }, statusColumn])}</Section>
    </PageFrame>
  );
}
