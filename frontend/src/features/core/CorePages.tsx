import { UserOrganizationChart } from './UserOrganizationChart';
import { tableTaskView } from '../../business-components/tableTaskViews';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { Icons } from '@ds';
import { Textarea,
  AppShell,
  ActionGroup,
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  standardDataTableTaskViewIds,
  DatePicker,
  DateText,
  Disclosure,
  ContextNote,
  DetailDrawer,
  DropdownMenu,
  EChart,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  Input,
  KpiCard,
  KpiGroup,
  LoadingState,
  FormField,
  Modal,
  MoneyText,
  NoPermissionState,
  OperationNotification,
  PageHeader,
  SegmentedControl,
  Select,
  SectionHeader,
  SectionNav,
  SummaryFact,
  SummaryMetric,
  SummaryPanel,
  SummaryRow,
  QuantityText,
  acknowledgement,
  notification,
  resolveAccessDecision,
  StatusBadge,
  Tabs,
  writePermissionDisabledReason
} from '@ds';
import { WorkbenchTasks } from '../../business-components/WorkbenchTasks/Component';
import { RegionMap, useProvideAiInsightsContext } from '@bc';
import type { ChartTheme, Column, SortState } from '@ds';
import { RolePermissionsEditor, type RolePermissionDraft } from './RolePermissionsEditor';
import { RoleAccessSummary } from './RoleAccessSummary';
import { IntegrationScopePicker, IntegrationScopeSummary } from './IntegrationScopePicker';
import { PlatformShopDeleteDialog } from './PlatformShopDeleteDialog';
import type { PermissionDto } from '../../api/types';
import { getRuntimeUser, hasAnyPermission, setRuntimeUser, usePermission, type RuntimeUser } from '@lib/permission';
import { useMonthCloseLock } from '@lib/month-close';
import { useUnsavedChangesWarning } from '../../lib/navigation/useUnsavedChangesWarning';
import { useNavigationGuard, type PendingNavigation } from '../../lib/navigation/useNavigationGuard';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { createPerformanceAttribution, getMonthClosePreflight, lockMonthClose, type MonthClosePreflight } from '../../api/services/trialWorkflows';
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
  listRoleTemplates,
  getRoleAccessProfile,
  updateAccountRole,
  updateAccountUser,
  type RoleTemplateDto,
  type AccountUserDto,
  type AccountRoleDto,
  type OwnerOption
} from '../../api/services/users';
import { getAuthenticatedUser } from '../../api/services/auth';
import {
  buildIntegrationMcpConfiguration,
  createIntegrationApiKey,
  deleteIntegrationApiKey,
  integrationMcpEndpoint,
  listIntegrationApiAccessLogs,
  listIntegrationApiKeyScopes,
  listIntegrationApiKeys,
  revokeIntegrationApiKey,
  revealIntegrationApiKeySecret,
  storeIntegrationApiKeySecret,
  updateIntegrationApiKeyScopes,
  type CreatedIntegrationApiKey,
  type IntegrationApiAccessLog,
  type IntegrationApiKeyRecord,
  type IntegrationApiKeyScopeOption
} from '../../api/services/integrationApiKeys';
import {
  createPlatformShop,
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
  createWarehouse,
  listGoodsInventorySnapshots,
  listInventorySnapshots,
  listWarehouseProducts,
  listWarehouses,
  updateWarehouse,
  type WarehouseInput,
  type InventorySnapshotRecord,
  type WarehouseProductRecord,
  type WarehouseRecord
} from '../../api/services/inventory';
import {
  createGoods,
  createSalesUnit,
  deleteGoods,
  deleteSalesUnit,
  emptyProductCatalog,
  listProductCatalogOptions,
  listProducts,
  listGoods,
  listGoodsProductOptions,
  listSalesUnits,
  updateGoods,
  updateSalesUnit,
  type ProductCatalogDictionaries,
  type ProductListRecord,
  type ProductTableRow
} from '../../api/services/products';
import {
  getSalesDashboardV2FilterOptions,
  getSalesDashboardV2Summary,
  listSalesDashboardV2Trend,
  type NetSalesFilterOptions,
  type NetSalesSummary,
  type NetSalesTrendRow,
  type SalesDashboardV2Filters
} from '../../api/services/salesData';
import {
  getOutboundDashboardSummary,
  listOutboundDashboardFilters,
  listOutboundDashboardRegions,
  listOutboundDashboardShopSku,
  type OutboundDashboardSummary,
  type OutboundDashboardFilterOptions,
  type OutboundRegionDashboard
} from '../../api/services/outbound';
import type { CurrentUserDto } from '../../api/types';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { ApiError } from '../../api/client';
import { createProductCreationRequest } from '../../api/services/masterDataCorrections';
import { displayRoleLabel } from '@lib/displayRoleLabel';
import { normalizeProductCodeInput } from '@lib/productCodeValidation';
import { loadUiPreferences, saveUiPreferences, type UiDensityPreference, type UiPreferences, type UiThemePreference } from '@lib/uiPreferences';
import { DealerPricePanel, GoodsCorrectionWorkspace, normalizedQuantityValue, OwnerSelect, ownerSubmitValue, QuantityStepper, skuOwnerOptions } from '@bc';
import './CorePages.css';
import { WarehouseImportSettingsModal } from './WarehouseImportSettingsModal';
import { WarehouseInventorySettingsModal } from './WarehouseInventorySettingsModal';
import { WarehouseShopMappingModal } from './WarehouseShopMappingModal';
import { ShopWarehouseMappingModal } from '../../business-components/ShopWarehouseMappingModal';
import { FactoryInventoryPanel } from './FactoryInventoryPanel';
import { WarehouseInventoryImportModal } from './WarehouseInventoryImportModal';

export type CoreRow = Record<string, string | number | boolean | string[] | null>;
type GoodsDetailTab = 'overview' | 'components' | 'packaging' | 'channel-listings' | 'audit-log';
type GoodsWorkspace = 'pending' | 'active' | 'archived';
type GoodsComponentForm = {
  id: string;
  productId: string;
  productInput: string;
  quantity: string;
};
type GoodsProductRequestForm = {
  id: string;
  requestedName: string;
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
};
type RoleActionMenuState = {
  roleId: string;
};
type ShopActionMenuState = {
  shopId: string;
};
type LoadErrorState = { message: string; code?: string } | null;

const goodsDetailTabs: Array<{ key: GoodsDetailTab; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'components', label: '组成结构' },
  { key: 'packaging', label: '包装条码' },
  { key: 'channel-listings', label: '店铺发布' },
  { key: 'audit-log', label: '变更记录' }
];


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

function feedbackToneForText(message: string): 'success' | 'error' | 'warning' | 'info' | 'loading' {
  if (/正在|加载中|保存中|导入中|查询中|处理中|锁定中/.test(message)) {
    return 'loading';
  }
  if (/失败|错误|异常/.test(message)) {
    return 'error';
  }
  if (/不能|不可|无权限|缺少|必填|至少|请先|超出/.test(message)) {
    return 'warning';
  }
  if (/成功|完成|已保存|已新增|已删除|已复制|已归档|已更新/.test(message)) {
    return 'success';
  }
  return 'info';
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
          <LoadingState
            description={`正在读取 ${route.title} 的页面配置和业务数据。`}
            label={`${route.title} 加载中`}
            skeleton={{ rows: 8, variant: 'table' }}
          />
        </div>
      </CoreShell>
    );
  }
  if (state === 'empty') {
    return (
      <CoreShell route={route}>
        <EmptyState title={`暂无 ${route.title} 数据`} />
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

function PageFrame({ route, description, children, workspace = false }: { route: RouteDefinition; description?: string; children: React.ReactNode; workspace?: boolean }) {
  const statePage = CoreStatePage({ route });
  if (statePage) {
    return statePage;
  }
  return (
    <CoreShell route={route}>
      <div className={workspace ? "core-page core-page--workspace" : "core-page"}>
        {!workspace && <PageHeader description={description} title={route.title} />}
        {children}
      </div>
    </CoreShell>
  );
}

function Section({ title, description, action, children }: { title: string; description?: string; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="core-page__panel">
      <SectionHeader action={action} description={description} title={title} />
      {children}
    </section>
  );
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

function table(preferenceKey: string, rows: CoreRow[], columns: Column<CoreRow>[], emptyState?: { title: string; description: string }) {
  const sortableColumns = columns.map((column) => ({ ...column, sortable: column.sortable ?? !column.render }));
  return <DataTable columns={sortableColumns} density="compact" emptyState={emptyState} preferenceKey={preferenceKey} rowKey="id" rowStatus={statusFor} rows={rows} toolbar={{ densityToggle: true }} />;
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
    managerUserId: user.managerUserId ?? null,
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

function generateInitialPassword() {
  const characterGroups = [
    'ABCDEFGHJKLMNPQRSTUVWXYZ',
    'abcdefghijkmnopqrstuvwxyz',
    '23456789',
    '!@#$%*+-=?'
  ];
  const alphabet = characterGroups.join('');
  const randomIndex = (length: number) => {
    const limit = Math.floor(0x100000000 / length) * length;
    const value = new Uint32Array(1);
    do {
      globalThis.crypto.getRandomValues(value);
    } while (value[0] >= limit);
    return value[0] % length;
  };
  const characters = characterGroups.map((group) => group[randomIndex(group.length)]);
  while (characters.length < 16) {
    characters.push(alphabet[randomIndex(alphabet.length)]);
  }
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swapIndex = randomIndex(index + 1);
    [characters[index], characters[swapIndex]] = [characters[swapIndex], characters[index]];
  }
  return characters.join('');
}

function accountRolesToRows(roles: AccountRoleDto[]): CoreRow[] {
  return roles.map((role) => ({
    id: role.id,
    role: role.role,
    label: role.label ?? role.role,
    code: normalizeRoleCode(role.code, defaultRoleCode(role.role, role.id)),
    name: role.name ?? role.role,
    permissions: (role.permissions ?? []).join(','),
    effectivePermissions: role.effectivePermissions ?? null,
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
    WAREHOUSE_NAME_TOO_LONG: '仓库名称过长，请缩短后重试。',
    WAREHOUSE_CODE_INVALID: '仓库编号格式不正确，请使用字母、数字或连接符。',
    WAREHOUSE_CODE_DUPLICATE: '仓库编号已存在，请换一个编号。',
    WAREHOUSE_NAME_DUPLICATE: '仓库名称已存在，请使用不同名称。',
    WAREHOUSE_STATUS_INVALID: '仓库状态只能选择启用或停用。',
    WAREHOUSE_NOT_FOUND: '仓库不存在或已被归档。',
    FORBIDDEN: '当前账号没有仓库管理权限。'
  };
  if (code && messages[code]) {
    return messages[code];
  }
  return getApiErrorMessage(error, '仓库操作失败，请稍后重试。');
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
  if (row.codeReviewStatus === 'pending') {
    return 'pending' as const;
  }
  if (row.status === '已归档') {
    return 'archived' as const;
  }
  return salesUnitFormStatusState(row.listingStatus, row.status, '启用').status === '停用' ? 'warning' as const : 'active' as const;
}

function salesUnitComponentsDisplay(row?: CoreRow) {
  const summary = String(row?.componentsSummary ?? '').trim();
  return summary && summary !== '未配置组成产品'
    ? summary
    : <StatusBadge label="还未配置" size="sm" status="warning" />;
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

function GoodsDetailSummary({ row, tab, message }: { row?: CoreRow; tab: GoodsDetailTab; message?: string | null }) {
  const goodsName = String(row?.name ?? '');
  const goodsCode = String(row?.salesUnitId ?? '');
  const owner = String(row?.owner ?? '未分配');
  const status = salesUnitDisplayStatus(row);
  const reviewStatus = String(row?.codeReviewLabel ?? '已人工校正');
  const sourceCode = String(row?.sourceWarehouseCode ?? goodsCode);
  const sourceName = String(row?.sourceWarehouseName ?? goodsName);
  const pendingReview = row?.codeReviewStatus === 'pending';

  if (tab === 'components') {
    return (
      <SummaryPanel
        metadata={<SummaryFact label="维护负责人">{owner}</SummaryFact>}
        primaryDescription={`货品编号：${goodsCode}`}
        primaryKind="identity"
        primaryLabel="货品名称"
        primaryValue={goodsName}
        title="组成结构"
      >
        <SummaryRow icon={<Icons.PackageCheck size={18} />} label="组成产品" tooltip="用于成本测算和库存拆解。">
          {salesUnitComponentsDisplay(row)}
        </SummaryRow>
      </SummaryPanel>
    );
  }

  if (tab === 'packaging') {
    return (
      <SummaryPanel
        metadata={<SummaryFact label="维护负责人">{owner}</SummaryFact>}
        primaryDescription={`货品编号：${goodsCode}`}
        primaryKind="identity"
        primaryLabel="货品名称"
        primaryValue={goodsName}
        title="包装条码"
      >
        <SummaryRow icon={<Icons.PackageCheck size={18} />} label="包装规格" tooltip="包装、箱规、重量、体积在货品中心统一补充。">
          {salesUnitComponentsDisplay(row)}
        </SummaryRow>
        <SummaryRow label="条码" tooltip="保留给供应链和仓库维护。">
          <StatusBadge label="还未配置" size="sm" status="warning" />
        </SummaryRow>
      </SummaryPanel>
    );
  }

  if (tab === 'channel-listings') {
    return (
      <SummaryPanel
        tooltip="店铺发布以货品编号为唯一标识。"
        metadata={<SummaryFact label="维护负责人">{owner}</SummaryFact>}
        primaryDescription={`货品编号：${goodsCode}`}
        primaryKind="identity"
        primaryLabel="货品名称"
        primaryValue={goodsName}
        title="店铺发布"
      >
        <SummaryRow label="销售状态"><StatusBadge status={status} size="sm" /></SummaryRow>
        <SummaryRow icon={<Icons.PackageCheck size={18} />} label="组成产品">{salesUnitComponentsDisplay(row)}</SummaryRow>
      </SummaryPanel>
    );
  }

  if (tab === 'audit-log') {
    return (
      <SummaryPanel
        tooltip="仅显示当前会话内已返回的货品变更提示。"
        metadata={<><SummaryFact label="货品名称">{goodsName}</SummaryFact><SummaryFact label="货品编号">{goodsCode}</SummaryFact></>}
        primaryKind="identity"
        primaryLabel="记录范围"
        primaryValue="当前会话"
        title="操作记录"
      >
        <SummaryRow label="最近变更">{message ?? '暂无新的货品变更记录。'}</SummaryRow>
      </SummaryPanel>
    );
  }

  return (
    <SummaryPanel
      tooltip={pendingReview ? '校正前保留导入时的货品编号与名称。' : '货品编号与组成产品已由人工确认。'}
      metadata={pendingReview ? <><SummaryFact label="来源货品编号">{sourceCode}</SummaryFact><SummaryFact label="来源货品名称">{sourceName}</SummaryFact></> : undefined}
      metrics={<><SummaryMetric label="销售状态"><StatusBadge status={status} size="sm" /></SummaryMetric><SummaryMetric label="校正状态">{reviewStatus}</SummaryMetric></>}
      primaryDescription={`货品编号：${goodsCode}`}
      primaryKind="identity"
      primaryLabel="货品名称"
      primaryValue={goodsName}
      title="货品概览"
    >
      <SummaryRow icon={<Icons.PackageCheck size={18} />} label="组成产品" tooltip="用于成本测算和库存拆解。">
        {salesUnitComponentsDisplay(row)}
      </SummaryRow>
      <SummaryRow label="维护负责人">{owner}</SummaryRow>
    </SummaryPanel>
  );
}

function SummaryMetricValue({ error, format, noData, noPermission, unit, value }: {
  error?: string | null;
  format: 'money' | 'quantity';
  noData?: boolean;
  noPermission?: boolean;
  unit?: string;
  value: number | null;
}) {
  if (noPermission) {
    return <span aria-label="无权限查看该指标" className="ds-value ds-value--muted" title="如需查看，请联系系统管理员调整角色权限。">••••</span>;
  }
  if (error) {
    return <span className="ds-value ds-value--negative" role="alert">{error}</span>;
  }
  if (noData || value === null) {
    return <span className="ds-value ds-value--empty">—</span>;
  }
  return format === 'money' ? <MoneyText value={value} /> : <QuantityText unit={unit} value={value} />;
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
    grossProfit30d: numberValue(row.grossProfit30d),
    codeReviewStatus: String(row.codeReviewStatus ?? 'confirmed'),
    codeReviewLabel: String(row.codeReviewLabel ?? '已人工校正')
  } as unknown as CoreRow;
}

type DashboardPeriod = 'day' | 'week' | 'month' | 'quarter' | 'year';

type OperatingDashboardSnapshot = {
  summary: NetSalesSummary | null;
  outboundSummary: OutboundDashboardSummary | null;
  regions: OutboundRegionDashboard | null;
  regionError: string | null;
  regionLoading: boolean;
  inventoryRows: InventorySnapshotRecord[];
  inventoryError: string | null;
  inventoryLoading: boolean;
  salesLoading: boolean;
  salesError: string | null;
  outboundLoading: boolean;
  outboundError: string | null;
};

const emptyOperatingDashboard: OperatingDashboardSnapshot = {
  summary: null,
  outboundSummary: null,
  regions: null,
  regionError: null,
  regionLoading: false,
  inventoryRows: [],
  inventoryError: null,
  inventoryLoading: false,
  salesLoading: false,
  salesError: null,
  outboundLoading: false,
  outboundError: null
};

type DashboardTrendMetric = 'outboundQuantity' | 'netSalesCents' | 'grossSalesCents' | 'confirmedRefundCents' | 'netQuantity' | 'grossQuantity' | 'returnedQuantity';
type DashboardTrendScope = 'platform' | 'shopId' | 'shopType' | 'sku' | 'combination' | 'warehouse';
type DashboardTrendSeriesConfig = {
  id: string;
  metric: DashboardTrendMetric;
  filters: Partial<Record<DashboardTrendScope, string>>;
};
type DashboardTrendSeriesResult = {
  config: DashboardTrendSeriesConfig;
  rows: Array<{ period: string } & Partial<Record<DashboardTrendMetric, number>>>;
  error: string | null;
};
type DashboardTrendChartRow = { period: string } & Record<string, string | number>;

const emptyDashboardTrendOptions: NetSalesFilterOptions = {
  platforms: [], shops: [], salesUnits: [], combinations: [], warehouses: []
};

function mergeDashboardTrendOptions(formal: NetSalesFilterOptions | null, outbound: OutboundDashboardFilterOptions | null): NetSalesFilterOptions {
  const unique = (options: NetSalesFilterOptions['shops']) => [...new Map(options.map((option) => [option.value, option])).values()];
  const outboundShops = outbound?.shops.map((option) => ({ value: option.id, label: option.name, platform: option.platform })) ?? [];
  const outboundPlatforms = unique(outboundShops.flatMap((option) => option.platform ? [{ value: option.platform, label: option.platform }] : []));
  return {
    platforms: unique([...(formal?.platforms ?? []), ...outboundPlatforms]),
    shops: unique([...(formal?.shops ?? []), ...outboundShops]),
    salesUnits: unique([...(formal?.salesUnits ?? []), ...(outbound?.salesUnits.map((option) => ({ value: option.id, label: option.name })) ?? [])]),
    combinations: formal?.combinations ?? [],
    warehouses: unique([...(formal?.warehouses ?? []), ...(outbound?.warehouses.map((option) => ({ value: option.id, label: option.name })) ?? [])])
  };
}
const dashboardTrendMetricOptions: Array<{ label: string; value: DashboardTrendMetric; unit: 'money' | 'quantity' }> = [
  { label: '出库销量', value: 'outboundQuantity', unit: 'quantity' },
  { label: '净销售额', value: 'netSalesCents', unit: 'money' },
  { label: '原销售额', value: 'grossSalesCents', unit: 'money' },
  { label: '退款金额', value: 'confirmedRefundCents', unit: 'money' },
  { label: '净销量', value: 'netQuantity', unit: 'quantity' },
  { label: '原始销量', value: 'grossQuantity', unit: 'quantity' },
  { label: '退货数量', value: 'returnedQuantity', unit: 'quantity' }
];
const outboundTrendScopes = new Set<DashboardTrendScope>(['platform', 'shopId', 'sku', 'warehouse']);
const dashboardTrendScopeOptions: Array<{ label: string; value: DashboardTrendScope }> = [
  { label: '平台', value: 'platform' },
  { label: '店铺', value: 'shopId' },
  { label: '店铺类型', value: 'shopType' },
  { label: '货品', value: 'sku' },
  { label: '组合货品', value: 'combination' },
  { label: '仓库', value: 'warehouse' }
];
const dashboardTrendColors = [
  'var(--chart-categorical-1)',
  'var(--chart-categorical-2)',
  'var(--chart-categorical-3)',
  'var(--chart-categorical-4)',
  'var(--chart-categorical-5)'
];

function dashboardDate(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function dashboardPeriodRange(period: DashboardPeriod) {
  const now = new Date();
  const start = new Date(now);
  if (period === 'week') {
    start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  } else if (period === 'month') {
    start.setDate(1);
  } else if (period === 'quarter') {
    start.setMonth(Math.floor(now.getMonth() / 3) * 3, 1);
  } else if (period === 'year') {
    start.setMonth(0, 1);
  }
  return { dateFrom: dashboardDate(start), dateTo: dashboardDate(now) };
}

function formatDashboardTrendDate(period: string) {
  const [, month = '', day = ''] = period.split('-');
  return month && day ? `${month}/${day}` : period;
}

const dashboardTrendMoneyFormatter = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', minimumFractionDigits: 2 });

function formatDashboardTrendAxisMoney(value: number) {
  return `¥${Math.round(value / 100).toLocaleString('zh-CN')}`;
}

function formatDashboardTrendMoney(value: number) {
  return dashboardTrendMoneyFormatter.format(value / 100);
}

function dashboardTrendMetric(metric: DashboardTrendMetric) {
  return dashboardTrendMetricOptions.find((option) => option.value === metric) ?? dashboardTrendMetricOptions[0];
}

function dashboardTrendScopeLabel(config: DashboardTrendSeriesConfig, options: NetSalesFilterOptions) {
  const labels = Object.entries(config.filters).map(([scope, value]) => {
    const candidates = scope === 'platform'
    ? options.platforms
    : scope === 'shopId'
      ? options.shops
      : scope === 'sku'
        ? options.salesUnits
        : scope === 'combination'
          ? options.combinations
          : scope === 'warehouse'
            ? options.warehouses
            : [{ value: 'self_operated', label: '自营店铺' }, { value: 'dealer', label: '经销商店铺' }];
    return String(candidates.find((option) => option.value === value)?.label ?? value ?? '未选择');
  });
  return labels.length > 0 ? labels.join(' + ') : '全部业务';
}

function dashboardTrendSeriesLabel(config: DashboardTrendSeriesConfig, options: NetSalesFilterOptions) {
  return `${dashboardTrendScopeLabel(config, options)} · ${dashboardTrendMetric(config.metric).label}`;
}

function dashboardTrendFilterOptions(scope: DashboardTrendScope, options: NetSalesFilterOptions) {
  if (scope === 'platform') return options.platforms;
  if (scope === 'shopId') return options.shops;
  if (scope === 'shopType') return [{ value: 'self_operated', label: '自营店铺' }, { value: 'dealer', label: '经销商店铺' }];
  if (scope === 'sku') return options.salesUnits;
  if (scope === 'combination') return options.combinations;
  if (scope === 'warehouse') return options.warehouses;
  return [];
}

function dashboardTrendFilters(config: DashboardTrendSeriesConfig, range: { dateFrom: string; dateTo: string }): SalesDashboardV2Filters {
  return { ...range, ...config.filters };
}

async function loadOutboundTrend(config: DashboardTrendSeriesConfig, range: { dateFrom: string; dateTo: string }) {
  const response = await listOutboundDashboardShopSku({
    ...range,
    granularity: 'day',
    shopId: config.filters.shopId,
    salesUnitId: config.filters.sku,
    warehouseId: config.filters.warehouse
  });
  const quantities = new Map<string, number>();
  for (const row of response.data) {
    if (config.filters.platform && row.platform !== config.filters.platform) continue;
    const period = String(row.periodStart ?? '');
    if (!period) continue;
    quantities.set(period, (quantities.get(period) ?? 0) + Number(row.quantity ?? 0));
  }
  return [...quantities.entries()].sort(([left], [right]) => left.localeCompare(right))
    .map(([period, outboundQuantity]) => ({ period, outboundQuantity }));
}

function dashboardTrendValue(value: number, metric: DashboardTrendMetric) {
  return dashboardTrendMetric(metric).unit === 'money' ? formatDashboardTrendMoney(value) : `${value.toLocaleString('zh-CN')} 件`;
}

function DashboardSalesTrend({ hiddenSeriesIds, onToggleSeries, options, results }: {
  hiddenSeriesIds: string[];
  onToggleSeries: (seriesId: string) => void;
  options: NetSalesFilterOptions;
  results: DashboardTrendSeriesResult[];
}) {
  const chartRows = useMemo<DashboardTrendChartRow[]>(() => {
    const byPeriod = new Map<string, DashboardTrendChartRow>();
    for (const result of results) {
      for (const row of result.rows) {
        const point = byPeriod.get(row.period) ?? { period: row.period };
        point[result.config.id] = Number(row[result.config.metric] ?? 0);
        byPeriod.set(row.period, point);
      }
    }
    return [...byPeriod.values()].sort((left, right) => String(left.period).localeCompare(String(right.period)));
  }, [results]);
  const visibleResults = results.filter((result) => result.rows.length > 0 && !hiddenSeriesIds.includes(result.config.id));
  const hasMoney = visibleResults.some((result) => dashboardTrendMetric(result.config.metric).unit === 'money');
  const hasQuantity = visibleResults.some((result) => dashboardTrendMetric(result.config.metric).unit === 'quantity');
  const chartOption = useMemo(() => (theme: ChartTheme) => ({
    aria: { description: `销售趋势折线图，共 ${chartRows.length} 个日期点、${visibleResults.length} 条可见折线。`, enabled: true },
    dataZoom: chartRows.length > 31 ? [{ end: 100, start: Math.max(0, 100 - (31 / chartRows.length) * 100), type: 'inside' }, { bottom: 4, height: 18, type: 'slider' }] : undefined,
    grid: { bottom: chartRows.length > 31 ? 54 : 30, left: 12, outerBoundsContain: 'axisLabel', outerBoundsMode: 'same', right: 156, top: 28 },
    series: visibleResults.map((result) => {
      const seriesIndex = results.findIndex((candidate) => candidate.config.id === result.config.id);
      const color = dashboardTrendColors[seriesIndex];
      return {
        data: chartRows.map((row) => row[result.config.id] ?? null),
        emphasis: { focus: 'series' },
        endLabel: { color, formatter: dashboardTrendSeriesLabel(result.config, options), show: true },
        itemStyle: { color },
        labelLayout: { hideOverlap: true, moveOverlap: 'shiftY' },
        lineStyle: { color, type: seriesIndex % 3 === 1 ? 'dashed' : seriesIndex % 3 === 2 ? 'dotted' : 'solid', width: seriesIndex === 0 ? 3 : 2 },
        name: dashboardTrendSeriesLabel(result.config, options),
        showSymbol: chartRows.length <= 7,
        smooth: 0.18,
        symbolSize: 6,
        tooltip: { valueFormatter: (value: number) => dashboardTrendValue(Number(value), result.config.metric) },
        type: 'line',
        yAxisIndex: dashboardTrendMetric(result.config.metric).unit === 'quantity' && hasMoney ? 1 : 0
      };
    }),
    tooltip: {
      backgroundColor: theme.surface,
      borderColor: theme.tooltipBorder,
      order: 'valueDesc',
      textStyle: { color: theme.tooltipText, fontFamily: theme.fontFamily },
      trigger: 'axis'
    },
    xAxis: { axisLabel: { color: theme.textMuted, formatter: formatDashboardTrendDate, hideOverlap: true }, axisLine: { lineStyle: { color: theme.axis } }, axisTick: { show: false }, data: chartRows.map((row) => row.period), type: 'category' },
    yAxis: [
      ...(hasMoney ? [{ axisLabel: { color: theme.textMuted, formatter: (value: number) => formatDashboardTrendAxisMoney(Number(value)) }, axisLine: { show: false }, name: '销售额', splitLine: { lineStyle: { color: theme.gridline } }, type: 'value' }] : []),
      ...(hasQuantity ? [{ axisLabel: { color: theme.textMuted, formatter: (value: number) => Number(value).toLocaleString('zh-CN') }, axisLine: { show: false }, name: '销量', position: hasMoney ? 'right' : 'left', splitLine: { lineStyle: { color: theme.gridline } }, type: 'value' }] : [])
    ]
  }), [chartRows, hasMoney, hasQuantity, options, results, visibleResults]);
  return (
    <>
      <div aria-label="销售趋势图例" className="core-page__dashboard-trend-legend" role="group">
        {results.map((result, index) => {
          const visible = !hiddenSeriesIds.includes(result.config.id);
          return <Button aria-pressed={visible} className="core-page__dashboard-trend-legend-item" data-active={visible} key={result.config.id} onClick={() => onToggleSeries(result.config.id)} variant="ghost"><span aria-hidden="true" className="core-page__dashboard-trend-swatch" data-pattern={index % 3} style={{ '--dashboard-trend-color': dashboardTrendColors[index] } as CSSProperties} />{dashboardTrendSeriesLabel(result.config, options)}</Button>;
        })}
      </div>
      <div
        aria-label={`销售趋势折线图，共 ${chartRows.length} 个日期点、${visibleResults.length} 条可见折线`}
        className="core-page__dashboard-trend-chart"
        data-empty={chartRows.length === 0}
        data-periods={chartRows.map((row) => row.period).join('|')}
        data-series-count={visibleResults.length}
        role="group"
      >
        {chartRows.length > 0 ? <EChart ariaLabel={`销售趋势折线图，共 ${chartRows.length} 个日期点、${visibleResults.length} 条可见折线`} height={360} option={chartOption} /> : null}
        {chartRows.length === 0 ? <div className="core-page__dashboard-trend-empty" role="status"><strong>当前周期暂无趋势数据</strong><span>请检查时间范围、数据指标和业务筛选条件。</span></div> : null}
        <ol aria-label="销售趋势明细" className="core-page__dashboard-trend-details">
          {chartRows.map((row) => <li key={row.period}>{row.period}：{visibleResults.map((result) => `${dashboardTrendSeriesLabel(result.config, options)} ${row[result.config.id] == null ? '无数据' : dashboardTrendValue(Number(row[result.config.id]), result.config.metric)}`).join('；')}</li>)}
        </ol>
      </div>
    </>
  );
}

export function DashboardPage({ route }: { route: RouteDefinition }) {
  const canViewSales = usePermission('sales.view');
  const canViewInventory = usePermission('inventory.view');
  const canViewOutbound = hasAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view']);
  const [overviewPeriod, setOverviewPeriod] = useState<DashboardPeriod>('month');
  const [trendPeriod, setTrendPeriod] = useState<DashboardPeriod>('month');
  const [operating, setOperating] = useState<OperatingDashboardSnapshot>(emptyOperatingDashboard);
  const [trendOptions, setTrendOptions] = useState<NetSalesFilterOptions>(emptyDashboardTrendOptions);
  const [trendOptionsLoading, setTrendOptionsLoading] = useState(false);
  const [trendOptionsError, setTrendOptionsError] = useState<string | null>(null);
  const [trendSeries, setTrendSeries] = useState<DashboardTrendSeriesConfig[]>([{ id: 'trend-0', metric: canViewOutbound ? 'outboundQuantity' : 'netSalesCents', filters: {} }]);
  const [trendResults, setTrendResults] = useState<DashboardTrendSeriesResult[]>([]);
  const [trendLoading, setTrendLoading] = useState(false);
  const [hiddenTrendSeriesIds, setHiddenTrendSeriesIds] = useState<string[]>([]);
  const nextTrendSeriesId = useRef(1);
  const [reloadVersion, setReloadVersion] = useState(0);
  const primaryTrendFilters = trendSeries[0]?.filters ?? {};
  useProvideAiInsightsContext({
    surface: 'workbench',
    filters: {
      ...dashboardPeriodRange(trendPeriod),
      platform: primaryTrendFilters.platform,
      shopId: primaryTrendFilters.shopId,
      shopType: primaryTrendFilters.shopType,
      sku: primaryTrendFilters.sku,
      combination: primaryTrendFilters.combination,
      warehouse: primaryTrendFilters.warehouse
    },
    pageTitle: route.title,
    pagePath: route.path,
    contextLabel: '已采用销售趋势当前周期与第 1 条折线筛选'
  });

  useEffect(() => {
    if (!canViewSales) {
      setOperating((current) => ({ ...current, summary: null, salesLoading: false, salesError: null }));
      return undefined;
    }
    let active = true;
    const range = dashboardPeriodRange(overviewPeriod);
    setOperating((current) => ({ ...current, summary: null, salesLoading: true, salesError: null }));
    void getSalesDashboardV2Summary(range)
      .then((response) => {
        if (active) setOperating((current) => ({ ...current, summary: response.data, salesLoading: false, salesError: null }));
      })
      .catch((error) => {
        if (active) setOperating((current) => ({ ...current, summary: null, salesLoading: false, salesError: getApiErrorMessage(error, '销售金额汇总失败，请稍后重试。') }));
      });
    return () => {
      active = false;
    };
  }, [canViewSales, overviewPeriod, reloadVersion]);

  useEffect(() => {
    if (!canViewOutbound) {
      setOperating((current) => ({ ...current, outboundSummary: null, outboundLoading: false, outboundError: null }));
      return undefined;
    }
    let active = true;
    const range = dashboardPeriodRange(overviewPeriod);
    setOperating((current) => ({ ...current, outboundSummary: null, outboundLoading: true, outboundError: null }));
    void getOutboundDashboardSummary(range)
      .then((response) => {
        if (active) setOperating((current) => ({ ...current, outboundSummary: response.data, outboundLoading: false, outboundError: null }));
      })
      .catch((error) => {
        if (active) setOperating((current) => ({ ...current, outboundSummary: null, outboundLoading: false, outboundError: getApiErrorMessage(error, '出库量汇总失败，请稍后重试。') }));
      });
    return () => {
      active = false;
    };
  }, [canViewOutbound, overviewPeriod, reloadVersion]);

  useEffect(() => {
    if (!canViewOutbound) {
      setOperating((current) => ({ ...current, regions: null, regionError: null, regionLoading: false }));
      return undefined;
    }
    let active = true;
    const range = dashboardPeriodRange(overviewPeriod);
    setOperating((current) => ({ ...current, regions: null, regionError: null, regionLoading: true }));
    void listOutboundDashboardRegions({ ...range, granularity: 'total', level: 'province', includeAmounts: false })
      .then((response) => {
        if (active) setOperating((current) => ({ ...current, regions: response.data, regionError: null, regionLoading: false }));
      })
      .catch((error) => {
        if (active) setOperating((current) => ({ ...current, regions: null, regionError: getApiErrorMessage(error, '销售地域加载失败，请稍后重试。'), regionLoading: false }));
      });
    return () => {
      active = false;
    };
  }, [canViewOutbound, overviewPeriod, reloadVersion]);

  useEffect(() => {
    if (!canViewInventory) {
      setOperating((current) => ({ ...current, inventoryRows: [], inventoryError: null, inventoryLoading: false }));
      return undefined;
    }
    let active = true;
    setOperating((current) => ({ ...current, inventoryError: null, inventoryLoading: true }));
    void listInventorySnapshots()
      .then((response) => {
        if (active) setOperating((current) => ({ ...current, inventoryRows: response.data, inventoryError: null, inventoryLoading: false }));
      })
      .catch((error) => {
        if (active) setOperating((current) => ({ ...current, inventoryRows: [], inventoryError: getApiErrorMessage(error, '库存概况加载失败，请稍后重试。'), inventoryLoading: false }));
      });
    return () => {
      active = false;
    };
  }, [canViewInventory, reloadVersion]);

  useEffect(() => {
    if (!canViewSales && !canViewOutbound) {
      setTrendOptions(emptyDashboardTrendOptions);
      return undefined;
    }
    let active = true;
    setTrendOptionsLoading(true);
    setTrendOptionsError(null);
    Promise.allSettled([
      canViewSales ? getSalesDashboardV2FilterOptions().then((response) => response.data) : Promise.resolve(null),
      canViewOutbound ? listOutboundDashboardFilters().then((response) => response.data) : Promise.resolve(null)
    ])
      .then(([formalResult, outboundResult]) => {
        if (!active) return;
        const formal = formalResult.status === 'fulfilled' ? formalResult.value : null;
        const outbound = outboundResult.status === 'fulfilled' ? outboundResult.value : null;
        setTrendOptions(mergeDashboardTrendOptions(formal, outbound));
        const failed = [formalResult, outboundResult].find((result) => result.status === 'rejected');
        if (failed?.status === 'rejected') setTrendOptionsError(getApiErrorMessage(failed.reason, '部分销售趋势筛选项加载失败。'));
      })
      .finally(() => {
        if (active) setTrendOptionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canViewOutbound, canViewSales]);

  useEffect(() => {
    if (!canViewSales && !canViewOutbound) {
      setTrendResults([]);
      return undefined;
    }
    const validSeries = trendSeries.filter((series) => Object.values(series.filters).every(Boolean));
    let active = true;
    const range = dashboardPeriodRange(trendPeriod);
    setTrendResults([]);
    setTrendLoading(true);
    Promise.all(validSeries.map(async (config): Promise<DashboardTrendSeriesResult> => {
      try {
        if (config.metric === 'outboundQuantity') {
          if (!canViewOutbound) return { config, rows: [], error: '当前角色无出库销量查看权限。' };
          return { config, rows: await loadOutboundTrend(config, range), error: null };
        }
        if (!canViewSales) return { config, rows: [], error: '当前角色无正式销售数据查看权限。' };
        const response = await listSalesDashboardV2Trend(dashboardTrendFilters(config, range));
        return { config, rows: response.data as NetSalesTrendRow[], error: null };
      } catch (error) {
        return { config, rows: [], error: getApiErrorMessage(error, `${dashboardTrendMetric(config.metric).label}趋势加载失败。`) };
      }
    })).then((results) => {
      if (active) setTrendResults(results);
    }).finally(() => {
      if (active) setTrendLoading(false);
    });
    return () => {
      active = false;
    };
  }, [canViewOutbound, canViewSales, trendPeriod, trendSeries]);

  useEffect(() => {
    const periodOrder: DashboardPeriod[] = ['day', 'week', 'month', 'quarter', 'year'];
    const adjacentPeriods = (period: DashboardPeriod) => {
      const index = periodOrder.indexOf(period);
      return [periodOrder[index - 1], periodOrder[index + 1]].filter((value): value is DashboardPeriod => Boolean(value));
    };
    const preload = () => {
      for (const period of adjacentPeriods(overviewPeriod)) {
        const range = dashboardPeriodRange(period);
        if (canViewSales) void getSalesDashboardV2Summary(range).catch(() => undefined);
        if (canViewOutbound) void getOutboundDashboardSummary(range).catch(() => undefined);
      }
      for (const period of adjacentPeriods(trendPeriod)) {
        const range = dashboardPeriodRange(period);
        if (canViewOutbound) void loadOutboundTrend({ id: 'trend-preload', metric: 'outboundQuantity', filters: {} }, range).catch(() => undefined);
        else if (canViewSales) void listSalesDashboardV2Trend(dashboardTrendFilters({ id: 'trend-preload', metric: 'netSalesCents', filters: {} }, range)).catch(() => undefined);
      }
    };
    const idleWindow = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (idleWindow.requestIdleCallback) {
      const idleId = idleWindow.requestIdleCallback(preload, { timeout: 2_500 });
      return () => idleWindow.cancelIdleCallback?.(idleId);
    }
    const timeoutId = window.setTimeout(preload, 2_000);
    return () => window.clearTimeout(timeoutId);
  }, [canViewOutbound, canViewSales, overviewPeriod, trendPeriod]);

  function updateTrendSeries(seriesId: string, patch: Partial<DashboardTrendSeriesConfig>) {
    setTrendSeries((current) => current.map((series) => {
      if (series.id !== seriesId) return series;
      const next = { ...series, ...patch };
      if (patch.metric === 'outboundQuantity') {
        next.filters = Object.fromEntries(Object.entries(next.filters).filter(([scope]) => outboundTrendScopes.has(scope as DashboardTrendScope)));
      }
      return next;
    }));
  }

  function addTrendSeries() {
    if (trendSeries.length >= dashboardTrendColors.length) return;
    const usedMetrics = new Set(trendSeries.map((series) => series.metric));
    const metric = dashboardTrendMetricOptions.find((option) => !usedMetrics.has(option.value))?.value ?? 'netSalesCents';
    const id = `trend-${nextTrendSeriesId.current}`;
    nextTrendSeriesId.current += 1;
    setTrendSeries((current) => [...current, { id, metric, filters: {} }]);
  }

  function addTrendFilter(seriesId: string) {
    setTrendSeries((current) => current.map((series) => {
      if (series.id !== seriesId) return series;
      const scope = dashboardTrendScopeOptions.find((option) => (series.metric !== 'outboundQuantity' || outboundTrendScopes.has(option.value)) && !(option.value in series.filters))?.value;
      return scope ? { ...series, filters: { ...series.filters, [scope]: '' } } : series;
    }));
  }

  function updateTrendFilter(seriesId: string, currentScope: DashboardTrendScope, nextScope: DashboardTrendScope, value = '') {
    setTrendSeries((current) => current.map((series) => {
      if (series.id !== seriesId) return series;
      const filters = { ...series.filters };
      delete filters[currentScope];
      filters[nextScope] = value;
      return { ...series, filters };
    }));
  }

  function removeTrendFilter(seriesId: string, scope: DashboardTrendScope) {
    setTrendSeries((current) => current.map((series) => {
      if (series.id !== seriesId) return series;
      const filters = { ...series.filters };
      delete filters[scope];
      return { ...series, filters };
    }));
  }

  function removeTrendSeries(seriesId: string) {
    setTrendSeries((current) => current.filter((series) => series.id !== seriesId));
    setHiddenTrendSeriesIds((current) => current.filter((id) => id !== seriesId));
  }

  function toggleTrendSeries(seriesId: string) {
    setHiddenTrendSeriesIds((current) => current.includes(seriesId) ? current.filter((id) => id !== seriesId) : [...current, seriesId]);
  }

  const outboundHasData = Number(operating.outboundSummary?.totalQuantity ?? 0) > 0;
  const recognizedRegions = operating.regions?.groups.filter((group) => group.code !== '__unknown__') ?? [];
  const topRegions = [...recognizedRegions].sort((left, right) => right.quantity - left.quantity).slice(0, 5);
  const latestInventoryDateByWarehouse = operating.inventoryRows.reduce((latest, row) => {
    const warehouseId = String(row.warehouseId ?? '');
    const cutoffDate = String(row.cutoffDate ?? '');
    if (warehouseId && cutoffDate > (latest.get(warehouseId) ?? '')) latest.set(warehouseId, cutoffDate);
    return latest;
  }, new Map<string, string>());
  const latestInventoryRows = operating.inventoryRows.filter((row) => latestInventoryDateByWarehouse.get(String(row.warehouseId ?? '')) === String(row.cutoffDate ?? ''));
  const inventoryDates = [...new Set(latestInventoryRows.map((row) => String(row.cutoffDate ?? '')).filter(Boolean))].sort();
  const inventoryDateLabel = inventoryDates.length <= 1 ? `最新库存日期：${inventoryDates[0] ?? ''}` : `各仓库最近快照：${inventoryDates[0]} 至 ${inventoryDates.at(-1)}`;
  const inventoryProductCount = new Set(latestInventoryRows.map((row) => String(row.productId ?? '')).filter(Boolean)).size;
  const inventoryWarehouseCount = new Set(latestInventoryRows.map((row) => String(row.warehouseId ?? '')).filter(Boolean)).size;
  const inventoryPieceQuantity = latestInventoryRows.reduce((sum, row) => sum + Number(row.pieceQuantity ?? 0), 0);
  const inventoryBoxQuantity = latestInventoryRows.reduce((sum, row) => sum + Number(row.boxQuantity ?? 0), 0);
  const trendErrors = trendResults.map((result) => result.error).filter((error): error is string => Boolean(error));
  const availableTrendMetricOptions = dashboardTrendMetricOptions.filter((option) => option.value === 'outboundQuantity' ? canViewOutbound : canViewSales);

  return (
    <PageFrame route={route}>
      <Section
        action={
          <ActionGroup>
            <Select
              ariaLabel="销售概况时间周期"
              onValueChange={(value) => setOverviewPeriod(value as DashboardPeriod)}
              options={[
                { label: '今天', value: 'day' },
                { label: '本周', value: 'week' },
                { label: '本月', value: 'month' },
                { label: '本季度', value: 'quarter' },
                { label: '本年', value: 'year' }
              ]}
              value={overviewPeriod}
            />
            <Button aria-label="刷新销售概况" leadingIcon={<Icons.RefreshCw size={16} />} onClick={() => setReloadVersion((value) => value + 1)} variant="ghost">刷新</Button>
          </ActionGroup>
        }
        description="当前周期的净销售额、退款金额与已确认出库量。"
        title="销售概况"
      >
        <KpiGroup variant="compact" secondary={<span>销售额、退款：正式销售单；出库量：已确认出库记录。各自按所选周期统计。</span>}>
          <KpiCard error={operating.salesError ? { message: operating.salesError } : null} format="money" loading={operating.salesLoading} noPermission={!canViewSales} noData={canViewSales && !operating.summary} title="净销售额" value={operating.summary ? Number(operating.summary.netSalesCents ?? 0) / 100 : null} />
          <KpiCard error={operating.outboundError ? { message: operating.outboundError } : null} format="quantity" loading={operating.outboundLoading} noPermission={!canViewOutbound} noData={canViewOutbound && !outboundHasData} title="出库量" unit="件" value={outboundHasData ? Number(operating.outboundSummary?.totalQuantity ?? 0) : null} />
          <KpiCard error={operating.salesError ? { message: operating.salesError } : null} format="money" loading={operating.salesLoading} noPermission={!canViewSales} noData={canViewSales && !operating.summary} status={Number(operating.summary?.confirmedRefundCents ?? 0) > 0 ? 'warning' : 'normal'} title="退款金额" value={operating.summary ? Number(operating.summary.confirmedRefundCents ?? 0) / 100 : null} />
        </KpiGroup>
      </Section>
      <WorkbenchTasks enabled={hasAnyPermission(['dashboard.view'])} onNavigate={(href) => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }))} />
      {canViewSales || canViewOutbound ? (
        <Section
          action={<ActionGroup>
            <Select
              ariaLabel="销售趋势时间周期"
              onValueChange={(value) => setTrendPeriod(value as DashboardPeriod)}
              options={[
                { label: '今天', value: 'day' },
                { label: '本周', value: 'week' },
                { label: '本月', value: 'month' },
                { label: '本季度', value: 'quarter' },
                { label: '本年', value: 'year' }
              ]}
              value={trendPeriod}
            />
          </ActionGroup>}
          description="每条折线都可以独立选择指标和业务对象；图例可点击显示或隐藏。"
          title="销售趋势"
        >
          <Disclosure title="调整指标与对比">
            <Button disabled={trendSeries.length >= dashboardTrendColors.length} leadingIcon={<Icons.CirclePlus size={16} />} onClick={addTrendSeries} variant="secondary">添加折线</Button>
          <div aria-label="销售趋势折线配置" className="core-page__dashboard-trend-builder">
            {trendSeries.map((series, index) => {
              return <div aria-label={`折线 ${index + 1} 配置`} className="core-page__dashboard-trend-series-editor" key={series.id} role="group">
                <span className="core-page__dashboard-trend-series-index" style={{ '--dashboard-trend-color': dashboardTrendColors[index] } as CSSProperties}>折线 {index + 1}</span>
                <Select ariaLabel={`折线 ${index + 1} 指标`} onValueChange={(metric) => updateTrendSeries(series.id, { metric: metric as DashboardTrendMetric })} options={availableTrendMetricOptions} value={series.metric} />
                <div className="core-page__dashboard-trend-filters">
                  {Object.entries(series.filters).map(([scopeValue, value], filterIndex) => {
                    const scope = scopeValue as DashboardTrendScope;
                    const scopeOptions = dashboardTrendScopeOptions.filter((option) => (series.metric !== 'outboundQuantity' || outboundTrendScopes.has(option.value)) && (option.value === scope || !(option.value in series.filters)));
                    return <div className="core-page__dashboard-trend-filter" key={scope}>
                      <Select ariaLabel={`折线 ${index + 1} 筛选 ${filterIndex + 1} 维度`} loading={trendOptionsLoading} onValueChange={(nextScope) => updateTrendFilter(series.id, scope, nextScope as DashboardTrendScope)} options={scopeOptions} value={scope} />
                      <Select ariaLabel={`折线 ${index + 1} 筛选 ${filterIndex + 1} 对象`} disabled={dashboardTrendFilterOptions(scope, trendOptions).length === 0} loading={trendOptionsLoading} onValueChange={(nextValue) => updateTrendFilter(series.id, scope, scope, nextValue)} options={dashboardTrendFilterOptions(scope, trendOptions)} placeholder="选择对象" value={value ?? ''} />
                      <Button aria-label={`移除折线 ${index + 1} 筛选 ${filterIndex + 1}`} leadingIcon={<Icons.Trash2 size={16} />} onClick={() => removeTrendFilter(series.id, scope)} variant="ghost">移除筛选</Button>
                    </div>;
                  })}
                  <div aria-label={`折线 ${index + 1} 筛选操作`} className="core-page__dashboard-trend-filter-actions">
                    {Object.keys(series.filters).length === 0 ? <span className="core-page__dashboard-trend-all-scope">汇总全部业务</span> : null}
                    <Button disabled={Object.keys(series.filters).length >= (series.metric === 'outboundQuantity' ? outboundTrendScopes.size : dashboardTrendScopeOptions.length)} leadingIcon={<Icons.CirclePlus size={16} />} onClick={() => addTrendFilter(series.id)} variant="ghost">添加筛选条件</Button>
                  </div>
                </div>
                <Button aria-label={`移除折线 ${index + 1}`} disabled={trendSeries.length === 1} leadingIcon={<Icons.Trash2 size={16} />} onClick={() => removeTrendSeries(series.id)} variant="ghost">移除</Button>
              </div>;
            })}
            <span className="ds-value ds-value--muted">最多同时对比 {dashboardTrendColors.length} 条折线</span>
          </div>
          </Disclosure>
          <OperationNotification message={trendOptionsError} title="部分筛选暂不可用" tone="warning" />
          {trendErrors.length > 0 ? <FeedbackNotice title="部分折线加载失败" tone="warning">{trendErrors.join('；')}</FeedbackNotice> : null}
          {trendLoading ? <LoadingState label="正在加载销售趋势" skeleton={{ rows: 4, variant: 'table' }} /> : null}
          {!trendLoading && trendResults.length === 0 ? <EmptyState description="请选择完整的筛选条件；出库销量按已确认出库日期展示，销售额按正式销售单展示。" title="暂无销售趋势" /> : null}
          {!trendLoading && trendResults.length > 0 ? <DashboardSalesTrend hiddenSeriesIds={hiddenTrendSeriesIds} onToggleSeries={toggleTrendSeries} options={trendOptions} results={trendResults} /> : null}
        </Section>
      ) : null}
      {canViewOutbound ? <Section description="按已确认出库记录统计省级地域分布。" title="销售地域">
        {operating.regionLoading ? <LoadingState label="正在加载销售地域" skeleton={{ rows: 3, variant: 'table' }} /> : null}
        {operating.regionError ? <FeedbackNotice title="销售地域暂不可用" tone="warning">{operating.regionError}</FeedbackNotice> : null}
        {!operating.regionLoading && !operating.regionError && operating.regions?.groups.length === 0 ? <EmptyState description="导入包含收货地域的出库数据后即可查看分布。" title="暂无销售地域数据" /> : null}
        {operating.regions && operating.regions.groups.length > 0 ? <div className="core-page__dashboard-region-grid">
          <RegionMap groups={operating.regions.groups} level="province" metric="quantity" onSelect={() => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/sales/volume?view=regions' } }))} />
          <ol className="core-page__dashboard-region-ranking" aria-label="销售地域排行">
            {topRegions.map((region, index) => <li key={region.code}><span className="core-page__dashboard-region-rank">{index + 1}</span><strong>{region.name}</strong><em className="core-page__dashboard-region-value">{region.quantity.toLocaleString('zh-CN')} 件</em></li>)}
          </ol>
        </div> : null}
      </Section> : null}
      {canViewInventory ? <Section description="展示最新库存快照，不以销售或出库数据推算库存。" title="库存概况">
        {operating.inventoryLoading ? <LoadingState label="正在加载库存概况" skeleton={{ rows: 4, variant: 'kpi' }} /> : null}
        {operating.inventoryError ? <FeedbackNotice title="库存概况暂不可用" tone="warning">{operating.inventoryError}</FeedbackNotice> : null}
        {!operating.inventoryLoading && !operating.inventoryError && latestInventoryRows.length === 0 ? <EmptyState description="形成库存快照后，这里会展示最新库存规模。" title="暂无库存快照" /> : null}
        {latestInventoryRows.length > 0 ? <>
          <KpiGroup>
            <KpiCard format="quantity" title="库存散件" unit="件" value={inventoryPieceQuantity} />
            <KpiCard format="quantity" title="库存箱数" unit="箱/盒" value={inventoryBoxQuantity} />
            <KpiCard format="quantity" title="覆盖产品" unit="个" value={inventoryProductCount} />
            <KpiCard format="quantity" title="覆盖仓库" unit="个" value={inventoryWarehouseCount} />
          </KpiGroup>
          <p className="core-page__dashboard-inventory-date">{inventoryDateLabel}</p>
        </> : null}
      </Section> : null}
    </PageFrame>
  );
}

export function SkuChannelPage({ route, initialSalesUnitId }: { route: RouteDefinition; initialSalesUnitId?: string }) {
  const usesLegacyGoodsApi = route.path.startsWith('/sales-units');
  const canEditSku = usePermission('salesUnit.edit');
  const canViewProducts = usePermission('product.view');
  const skuActionMenuTriggerRef = useRef<HTMLElement | null>(null);
  const [skuRows, setSkuRows] = useState<CoreRow[]>([]);
  const [skuRowsLoaded, setSkuRowsLoaded] = useState(false);
  const [skuLoadError, setSkuLoadError] = useState<LoadErrorState>(null);
  const [skuLoadVersion, setSkuLoadVersion] = useState(0);
  const [skuMutationPending, setSkuMutationPending] = useState<'create' | 'edit' | 'archive' | null>(null);
  const skuMutationPendingRef = useRef<'create' | 'edit' | 'archive' | null>(null);
  const [selectedSkuId, setSelectedSkuId] = useState(initialSalesUnitId ?? '');
  const [skuMessage, setSkuMessage] = useState<string | null>(null);
  const [skuDrawerMode, setSkuDrawerMode] = useState<'create' | 'edit' | null>(null);
  const [skuViewDrawerOpen, setSkuViewDrawerOpen] = useState(false);
  const [skuDetailTab, setSkuDetailTab] = useState<GoodsDetailTab>('overview');
  const [skuDeleteTarget, setSkuDeleteTarget] = useState<CoreRow | null>(null);
  const [skuActionMenu, setSkuActionMenu] = useState<{
    row: CoreRow;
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
  const [skuProductRequest, setSkuProductRequest] = useState<GoodsProductRequestForm | null>(null);
  const [skuWorkspace, setSkuWorkspace] = useState<GoodsWorkspace>(() => {
    const requested = new URLSearchParams(window.location.search).get('workspace');
    return requested === 'active' || requested === 'archived' ? requested : 'pending';
  });
  const [goodsCorrectionWorkspaceOpen, setGoodsCorrectionWorkspaceOpen] = useState(false);
  const skuWorkspaceInitializedRef = useRef(['pending', 'active', 'archived'].includes(new URLSearchParams(window.location.search).get('workspace') ?? ''));
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [sort, setSort] = useState<SortState>({ field: 'createdAt', direction: 'asc' });
  const [productRows, setProductRows] = useState<ProductListRecord[]>([]);
  const [productRowsState, setProductRowsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [skuCatalogOptions, setSkuCatalogOptions] = useState<ProductCatalogDictionaries>(() => emptyProductCatalog());
  const applySkuRows = useCallback((rows: ProductTableRow[]) => {
    setSkuRows(rows.map(salesUnitApiRowToCoreRow));
  }, []);
  useEffect(() => {
    let active = true;
    setSkuRowsLoaded(false);
    setSkuLoadError(null);
    (usesLegacyGoodsApi ? listSalesUnits() : listGoods())
      .then((salesUnitsResponse) => {
        if (!active) {
          return;
        }
        applySkuRows(salesUnitsResponse.data);
        setSkuRowsLoaded(true);
      })
      .catch(() => {
        if (!active) {
          return;
        }
        setSkuRows([]);
        setSkuRowsLoaded(true);
        setSkuLoadError({
          message: '货品列表加载失败，请检查登录状态和权限。',
          code: 'GOODS_LIST_LOAD_FAILED'
        });
      });
    return () => {
      active = false;
    };
  }, [applySkuRows, skuLoadVersion, usesLegacyGoodsApi]);
  useEffect(() => {
    let active = true;
    setProductRowsState('loading');
    (canViewProducts ? listProducts() : listGoodsProductOptions())
      .then((response) => {
        if (active) {
          setProductRows(response.data);
          setProductRowsState('ready');
        }
      })
      .catch(() => {
        if (active) {
          setProductRows([]);
          setProductRowsState('error');
        }
      });
    return () => {
      active = false;
    };
  }, [canViewProducts, skuLoadVersion]);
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
  const activeSkuRows = skuRows.filter((row) => row.status !== '已归档');
  const archivedSkuRows = skuRows.filter((row) => row.status === '已归档');
  const pendingSkuRows = activeSkuRows.filter((row) => row.codeReviewStatus === 'pending');
  const pendingSkuCount = pendingSkuRows.length;
  const skuSummaryUnavailable = !skuRowsLoaded || Boolean(skuLoadError);
  const skuSummaryDescription = !skuRowsLoaded
    ? '货品列表正在加载，数量暂不可用。'
    : skuLoadError
      ? '货品列表加载失败，数量暂不可用。'
      : '包含启用、停用及待校正货品，不含已归档记录。';
  const workspaceSkuRows = skuWorkspace === 'pending'
    ? pendingSkuRows
    : skuWorkspace === 'archived'
      ? archivedSkuRows
      : activeSkuRows;
  const filteredSkuRows = sortedRows(
    workspaceSkuRows.filter((row) => {
      const keyword = String(filters.keyword ?? '').trim();
      const salesDisplayStatus = String(filters.salesDisplayStatus ?? '');
      const codeReviewStatus = String(filters.codeReviewStatus ?? '');
      return (
        (!keyword ||
          String(row.salesUnitId).includes(keyword) ||
          String(row.name).includes(keyword) ||
          String(row.productCode).includes(keyword) ||
          String(row.owner).includes(keyword) ||
          String(row.componentsSummary).includes(keyword)) &&
        (!salesDisplayStatus || row.salesDisplayStatus === salesDisplayStatus) &&
        (!codeReviewStatus || row.codeReviewStatus === codeReviewStatus)
      );
    }),
    sort
  );
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('workspace', skuWorkspace);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [skuWorkspace]);
  const skuSalesDisplayStatusOptions = Array.from(new Set(skuRows.map((row) => String(row.salesDisplayStatus ?? '')).filter(Boolean))).map((value) => ({ label: value, value }));
  useEffect(() => {
    if (!skuRowsLoaded || skuWorkspaceInitializedRef.current) {
      return;
    }
    setSkuWorkspace(pendingSkuCount > 0 ? 'pending' : 'active');
    skuWorkspaceInitializedRef.current = true;
  }, [pendingSkuCount, skuRowsLoaded]);
  useEffect(() => {
    if (skuWorkspace !== 'archived' || archivedSkuRows.length > 0) {
      return;
    }
    setSkuWorkspace(pendingSkuCount > 0 ? 'pending' : 'active');
    setSelectedSkuId('');
  }, [archivedSkuRows.length, pendingSkuCount, skuWorkspace]);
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
    setSkuWorkspace(targetSku.status === '已归档' ? 'archived' : targetSku.codeReviewStatus === 'pending' ? 'pending' : 'active');
    setSkuDetailTab('overview');
    setSkuDrawerMode(null);
    setSkuMessage(null);
    setSkuViewDrawerOpen(true);
  }, [initialSalesUnitId, skuRows, skuRowsLoaded]);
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
        const productId = product?.productId ?? component.productId.trim();
        return productId ? { productId, quantity: Number(normalizedQuantityValue(component.quantity)) } : null;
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
  function addSkuProductRequest() {
    setSkuProductRequest({ id: nextGoodsComponentId(), requestedName: '', quantity: '1' });
  }
  const skuColumns: Column<CoreRow>[] = [
    { key: 'salesUnitId', sortable: true, title: '货品编号', width: 132 },
    { key: 'name', sortable: true, title: '货品名称', width: 220 },
    {
      key: 'componentsSummary',
      title: '组成产品',
      render: salesUnitComponentsDisplay,
      width: 260
    },
    {
      key: 'codeReviewLabel',
      sortable: true,
      title: '校正状态',
      render: (row) => (
        <StatusBadge
          label={String(row.codeReviewLabel ?? '已人工校正')}
          status={row.codeReviewStatus === 'pending' ? 'pending' : 'active'}
          size="sm"
        />
      ),
      width: 180
    },
    { key: 'salesDisplayStatus', sortable: true, title: '销售状态', type: 'status', width: 132 },
    { key: 'owner', sortable: true, title: '维护负责人', width: 180 },
    createdAtColumn
  ];

  function openSkuActionMenu(row: CoreRow, event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    setSelectedSkuId(String(row.salesUnitId));
    skuActionMenuTriggerRef.current = event.currentTarget;
    setSkuActionMenu({ row });
  }

  function closeSkuActionMenu(options?: { restoreFocus?: boolean }) {
    setSkuActionMenu(null);
    if (options?.restoreFocus) {
      skuActionMenuTriggerRef.current?.focus();
    }
  }

  function runSkuMenuAction(action: (row: CoreRow) => void) {
    const row = skuActionMenu?.row;
    setSkuActionMenu(null);
    if (row) {
      action(row);
    }
  }

  function openCreateSkuDrawer() {
    if (productRowsState !== 'ready') {
      notification.warning('可关联产品仍在加载，请稍后再新增货品。', { dedupeKey: 'goods-products-not-ready' });
      return;
    }
    setSkuForm({
      salesUnitId: '',
      name: '',
      components: [],
      owner: skuOwnerSelectOptions[0]?.id ?? '',
      listingStatus: '停用',
      status: '停用'
    });
    setSkuSalesStatusDirty(true);
    setSkuProductRequest(null);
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
    if (!canEditSku || productRowsState !== 'ready') {
      if (canEditSku) {
        notification.warning('可关联产品仍在加载，请稍后再编辑货品。', { dedupeKey: 'goods-products-not-ready' });
      }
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
    setSkuProductRequest(null);
    setSkuMessage(null);
    setSkuViewDrawerOpen(false);
    setSkuDrawerMode('edit');
  }

  async function saveSkuDrawer() {
    if (skuMutationPendingRef.current) {
      return;
    }
    if (productRowsState !== 'ready') {
      setSkuMessage('可关联产品尚未加载完成，已阻止保存以保护现有组成。');
      notification.warning('可关联产品尚未加载完成，暂不能保存货品。', { dedupeKey: 'goods-products-not-ready' });
      return;
    }
    if (!skuForm.name.trim()) {
      setSkuMessage('货品名称为必填项。');
      notification.warning('货品名称为必填项。', { dedupeKey: 'goods-form-name-required' });
      return;
    }
    const components = componentRowsInput(skuForm.components);
    const requestedProductName = skuProductRequest?.requestedName.trim() ?? '';
    const requestedProductQuantity = skuProductRequest ? Number(normalizedQuantityValue(skuProductRequest.quantity)) : 0;
    if (skuProductRequest && !requestedProductName) {
      setSkuMessage('请填写临时产品名称。');
      notification.warning('请填写临时产品名称。', { dedupeKey: 'goods-product-request-name-required' });
      return;
    }
    if (skuProductRequest && (!Number.isInteger(requestedProductQuantity) || requestedProductQuantity <= 0)) {
      setSkuMessage('临时产品组成数量必须是正整数。');
      notification.warning('临时产品组成数量必须是正整数。', { dedupeKey: 'goods-product-request-quantity-invalid' });
      return;
    }
    const primaryComponent = components[0];
    const primaryProduct = primaryComponent ? productOptions.find((product) => product.productId === primaryComponent.productId) : undefined;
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
      productId: primaryProduct?.productId ?? primaryComponent?.productId ?? '',
      productCode: primaryProduct?.productCode ?? String(selectedSku?.productCode ?? ''),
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
        const componentForm = skuForm.components.find((row) => row.productId === component.productId);
        return {
          legacyProductId: component.productId,
          goodsCode: product?.productCode ?? '',
          goodsName: product?.productName ?? componentForm?.productInput ?? '',
          quantity: component.quantity
        };
      }),
      owner: input.owner,
      ...(skuDrawerMode === 'edit' && components.length > 0 ? { codeReviewStatus: 'confirmed' } : {})
    };
    if (input.listingStatus !== undefined) {
      canonicalInput.listingStatus = input.listingStatus;
    }
    if (input.status !== undefined) {
      canonicalInput.goodsStatus = input.status;
    }
    const writeInput = usesLegacyGoodsApi ? input : canonicalInput;
    if (skuDrawerMode === 'create') {
      skuMutationPendingRef.current = 'create';
      setSkuMutationPending('create');
      const operation = beginAppOperation('正在新增货品...', { dedupeKey: 'goods-create' });
      try {
        const response = await (usesLegacyGoodsApi ? createSalesUnit(writeInput) : createGoods(writeInput));
        const nextSku = salesUnitApiRowToCoreRow({
          ...response.data,
          productCode: primaryProduct?.productCode ?? String(response.data.productCode ?? ''),
          productName: primaryProduct?.productName ?? String(response.data.productName ?? '')
        });
        setSkuRows((rows) => [nextSku, ...rows.filter((row) => String(row.backendSalesUnitId) !== String(nextSku.backendSalesUnitId))]);
        setSelectedSkuId(String(nextSku.salesUnitId));
        setSkuWorkspace(nextSku.codeReviewStatus === 'pending' ? 'pending' : 'active');
        setFilters({});
        setSkuDrawerMode(null);
        operation.update({ message: `${String(nextSku.salesUnitId)} 已新增`, tone: 'success' });
      } catch (error) {
        operation.dismiss();
        notifyApiError(error, '货品新增失败，请确认货品编号和权限。', { dedupeKey: 'goods-create' });
      } finally {
        skuMutationPendingRef.current = null;
        setSkuMutationPending(null);
      }
      return;
    }

    if (skuDrawerMode === 'edit' && selectedSku) {
      const backendSalesUnitId = String(selectedSku.backendSalesUnitId ?? selectedSku.id ?? selectedSku.salesUnitId);
      skuMutationPendingRef.current = 'edit';
      setSkuMutationPending('edit');
      const operation = beginAppOperation('正在保存货品...', { dedupeKey: `goods-save:${backendSalesUnitId}` });
      try {
        const savedData = skuProductRequest
          ? (await createProductCreationRequest(backendSalesUnitId, {
            requestedName: requestedProductName,
            quantity: requestedProductQuantity,
            goodsName: skuForm.name.trim(),
            goodsCode: skuForm.salesUnitId,
            owner: input.owner,
            ...(input.listingStatus !== undefined ? { listingStatus: input.listingStatus } : {}),
            ...(input.status !== undefined ? { goodsStatus: input.status } : {}),
            components: components.map((component) => ({ kind: 'product' as const, ...component }))
          })).data.goods
          : (await (usesLegacyGoodsApi ? updateSalesUnit(backendSalesUnitId, writeInput) : updateGoods(backendSalesUnitId, writeInput))).data;
        const updatedSku = salesUnitApiRowToCoreRow({
          ...savedData,
          ...(skuProductRequest ? { codeReviewStatus: 'pending', codeReviewLabel: '待校正货品编号与组成产品' } : {}),
          productCode: primaryProduct?.productCode ?? String(savedData.productCode ?? ''),
          productName: primaryProduct?.productName ?? String(savedData.productName ?? '')
        });
        setSkuRows((rows) => rows.map((row) => (String(row.backendSalesUnitId) === backendSalesUnitId ? updatedSku : row)));
        setSelectedSkuId(String(updatedSku.salesUnitId));
        if (skuProductRequest) {
          setSkuWorkspace('pending');
          setFilters({});
        }
        setSkuDrawerMode(null);
        operation.update({ message: skuProductRequest ? `${String(updatedSku.salesUnitId)} 已保存，临时产品已进入产品中心` : `${String(updatedSku.salesUnitId)} 的货品资料已保存`, tone: 'success' });
      } catch (error) {
        operation.dismiss();
        notifyApiError(error, '货品保存失败，请确认货品编号和权限。', { dedupeKey: `goods-save:${backendSalesUnitId}` });
      } finally {
        skuMutationPendingRef.current = null;
        setSkuMutationPending(null);
      }
    }
  }

  async function deleteSku(row: CoreRow) {
    if (skuMutationPendingRef.current) {
      return;
    }
    const salesUnitId = String(row.salesUnitId ?? '');
    const backendSalesUnitId = String(row.backendSalesUnitId ?? row.id ?? salesUnitId);
    skuMutationPendingRef.current = 'archive';
    setSkuMutationPending('archive');
    const operation = beginAppOperation('正在归档货品...', { dedupeKey: `goods-archive:${backendSalesUnitId}` });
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
        operation.update({ message: `${salesUnitId} 已彻底删除`, tone: 'success' });
      } else {
        operation.update({ message: `${salesUnitId} 已归档`, tone: 'success' });
      }
    } catch (error) {
      operation.dismiss();
      notifyApiError(error, '货品归档失败，请检查引用状态和权限。', { dedupeKey: `goods-archive:${backendSalesUnitId}` });
    } finally {
      skuMutationPendingRef.current = null;
      setSkuMutationPending(null);
    }
  }

  return (
    <PageFrame description="货品中心维护货品编号及其组成产品；出库导入自动建立的新货品进入待校正，由电商经理处理。" route={route}>
          <OperationNotification message={skuMessage} tone={feedbackToneForText(skuMessage ?? '')} />
      <SummaryPanel
        density="compact"
        primaryDescription={skuSummaryDescription}
        primaryLabel="全部货品"
        primaryValue={skuSummaryUnavailable ? '—' : activeSkuRows.length}
        title="货品资料面板"
      >
        <SectionHeader headingLevel={3} title="资料维护状态" description="待校正货品需补齐货品编号和组成产品；确认后计入已人工确认，来源信息仍保留。" />
        <SummaryRow icon={<Icons.PackageCheck size={18} />} label="待校正货品">
          {skuSummaryUnavailable ? '—' : pendingSkuCount}
        </SummaryRow>
        <SummaryRow icon={<Icons.CheckCircle2 size={18} />} label="已人工确认">
          {skuSummaryUnavailable ? '—' : activeSkuRows.length - pendingSkuCount}
        </SummaryRow>
      </SummaryPanel>
      <Section
        action={
          canEditSku && workspaceSkuRows.length > 0 ? (
            <ActionGroup>
              {skuWorkspace === 'pending' && pendingSkuCount > 0 ? (
                <Button onClick={() => setGoodsCorrectionWorkspaceOpen(true)} variant="primary">处理待校正</Button>
              ) : null}
              <Button disabled={Boolean(skuMutationPending) || productRowsState !== 'ready'} onClick={openCreateSkuDrawer} variant="primary">新增货品</Button>
            </ActionGroup>
          ) : null
        }
        title={skuWorkspace === 'pending' ? '待校正货品' : skuWorkspace === 'archived' ? '已归档货品' : '全部货品'}
      >
        {canEditSku && productRowsState === 'loading' ? <LoadingState label="可关联产品正在加载" description="货品列表已可查看；待产品选项就绪后开放新增与编辑。" /> : null}
        {canEditSku && productRowsState === 'error' ? (
          <FeedbackNotice title="可关联产品加载失败" tone="warning" action={{ label: '重试产品资料', onClick: () => setSkuLoadVersion((version) => version + 1) }}>
            当前已暂停货品新增与编辑，请重试产品资料加载。
          </FeedbackNotice>
        ) : null}
        <Tabs
          active={skuWorkspace}
          items={[
            { key: 'pending', label: `待校正 (${pendingSkuCount})` },
            { key: 'active', label: `全部货品 (${activeSkuRows.length})` },
            ...(archivedSkuRows.length > 0 ? [{ key: 'archived', label: `已归档 (${archivedSkuRows.length})` }] : [])
          ]}
          onChange={(key) => {
            setSkuWorkspace(key as GoodsWorkspace);
            setSelectedSkuId('');
            if (key !== 'pending') setGoodsCorrectionWorkspaceOpen(false);
          }}
        />
        {!skuRowsLoaded ? (
          <LoadingState
            description="正在读取货品主数据和可关联的基础货品。"
            label="货品列表加载中"
            skeleton={{ rows: 8, variant: 'table' }}
          />
        ) : skuLoadError ? (
          <ErrorState
            description="货品列表暂时无法加载，请稍后重试。"
            errorCode={skuLoadError.code}
            onRetry={() => setSkuLoadVersion((version) => version + 1)}
            title="货品列表加载失败"
          />
        ) : (
          <DataTable
            columns={skuColumns}
            savedViews={{ builtInViews: [
              tableTaskView(skuColumns, standardDataTableTaskViewIds.daily, '日常校正', ['salesUnitId', 'name', 'codeReviewLabel', 'owner', 'salesDisplayStatus']),
              tableTaskView(skuColumns, standardDataTableTaskViewIds.sourceTrace, '身份与组成', ['salesUnitId', 'name', 'componentsSummary', 'owner', 'createdAt'])
            ] }}
            density="standard"
            emptyState={{
              title: skuWorkspace === 'pending' ? '暂无待校正货品' : skuWorkspace === 'archived' ? '暂无已归档货品' : '暂无货品',
              description: skuWorkspace === 'pending'
                ? '出库导入新货品或关联临时产品时，将在此生成校正任务。'
                : canEditSku
                  ? '新增货品后，可维护货品编号和组成产品。'
                  : '当前还没有可查看的货品资料。',
              action: skuWorkspace === 'active' && canEditSku && productRowsState === 'ready' ? { label: '新增货品', onClick: openCreateSkuDrawer } : undefined
            }}
            filters={[
              {
                key: 'codeReviewStatus',
                label: '资料任务',
                options: [
                  { label: '待校正货品', value: 'pending' },
                  { label: '已人工确认', value: 'confirmed' }
                ],
                type: 'select'
              },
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
        )}
      </Section>
      {goodsCorrectionWorkspaceOpen && skuWorkspace === 'pending' && canEditSku ? (
        <Section title="待校正处理">
          <GoodsCorrectionWorkspace
            onCompleted={() => {
              setSkuLoadVersion((version) => version + 1);
              setGoodsCorrectionWorkspaceOpen(false);
            }}
            showSummary={false}
            surface="goods"
          />
        </Section>
      ) : null}
      {skuActionMenu ? (
          <DropdownMenu
            anchorRef={skuActionMenuTriggerRef}
            ariaLabel={`${String(skuActionMenu.row.salesUnitId)} 操作选单`}
            className="core-page__row-action-menu"
            closeOnViewportChange
            onOpenChange={(open) => {
              if (!open) {
                closeSkuActionMenu({ restoreFocus: true });
              }
            }}
            open
            placement="bottom-end"
          >
              <button role="menuitem" type="button" onClick={() => runSkuMenuAction(openViewSkuDrawer)}>
                查看货品
              </button>
              <button disabled={!canEditSku || Boolean(skuMutationPending) || productRowsState !== 'ready'} role="menuitem" type="button" onClick={() => runSkuMenuAction(openEditSkuDrawer)}>
                编辑货品
              </button>
              <button
                className="core-page__row-action-menu-danger"
                disabled={!canEditSku || Boolean(skuMutationPending)}
                role="menuitem"
                type="button"
                onClick={() => runSkuMenuAction(setSkuDeleteTarget)}
              >
                归档货品
              </button>
          </DropdownMenu>
        ) : null}
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setSkuViewDrawerOpen(false) },
          ...(canEditSku ? [{ key: 'edit', label: '编辑货品', disabled: Boolean(skuMutationPending) || productRowsState !== 'ready', onClick: () => openEditSkuDrawer(selectedSku), variant: 'primary' as const }] : [])
        ]}
        onClose={() => setSkuViewDrawerOpen(false)}
        open={skuViewDrawerOpen && Boolean(selectedSku)}
        status={salesUnitDisplayStatus(selectedSku)}
        subtitle={String(selectedSku?.salesUnitId ?? '')}
        title="货品详情"
        width="lg"
      >
        <Tabs active={skuDetailTab} items={goodsDetailTabs} onChange={(key) => setSkuDetailTab(key as GoodsDetailTab)} />
        <GoodsDetailSummary message={skuMessage} row={selectedSku} tab={skuDetailTab} />
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', disabled: Boolean(skuMutationPending), onClick: () => setSkuDrawerMode(null) },
          {
            key: 'save',
            label: skuDrawerMode === 'create' ? '新增货品' : '保存货品',
            disabled: productRowsState !== 'ready',
            loading: skuMutationPending === 'create' || skuMutationPending === 'edit',
            loadingLabel: skuMutationPending === 'create' ? '正在新增' : '正在保存',
            onClick: () => void saveSkuDrawer(),
            variant: 'primary'
          }
        ]}
        onClose={() => {
          if (!skuMutationPending) {
            setSkuDrawerMode(null);
          }
        }}
        open={skuDrawerMode !== null}
        subtitle={skuDrawerMode === 'create' ? '补充货品编号；组成产品可稍后维护' : skuForm.salesUnitId}
        title={skuDrawerMode === 'create' ? '新增货品' : '编辑货品'}
        width="lg"
      >
        <div className="core-page__write-grid">
          <FormField label="货品名称">
            <Input value={skuForm.name} onChange={(event) => setSkuForm((form) => ({ ...form, name: event.target.value }))} />
          </FormField>
          <FormField label="货品编号">
            <Input value={skuForm.salesUnitId} onChange={(event) => setSkuForm((form) => ({ ...form, salesUnitId: event.target.value }))} />
          </FormField>
          <div className="core-page__write-field core-page__write-field--wide">
            <span>组成产品</span>
            {skuDrawerMode === 'edit' ? <FeedbackNotice title="找不到对应产品？" tone="info">
              新增临时产品时只填写名称和组成数量；保存后申请会进入产品中心，正式编码和详细资料由产品经理补齐。
            </FeedbackNotice> : null}
            <div className="core-page__component-list">
              {productOptions.length === 0 ? <span className="ds-value ds-value--muted">{skuDrawerMode === 'edit' ? '暂无可选产品，可新增临时产品并提交产品中心。' : '暂无可选产品。'}</span> : null}
              {productOptions.map((product) => {
                const component = componentForProduct(product.productId);
                const checked = Boolean(component);
                return (
                  <div className="core-page__component-row" key={product.productId}>
                    <label className="core-page__component-choice">
                      <Checkbox
                        aria-label={`${product.productName} ${product.productCode}`}
                        checked={checked}
                        onChange={(event) => toggleSkuProductComponent(product, event.target.checked)}
                      />
                      <span>
                        <strong>{product.productName}</strong>
                        <small>{product.productCode}</small>
                      </span>
                    </label>
                    {checked && component ? (
                      <FormField label="件数">
                        <QuantityStepper value={component.quantity} onChange={(value) => updateSkuProductQuantity(product.productId, value)} />
                      </FormField>
                    ) : (
                      <span className="ds-value ds-value--muted">未选择</span>
                    )}
                  </div>
                );
              })}
              {skuDrawerMode === 'edit' && skuProductRequest ? (
                <div className="core-page__temporary-product-row">
                  <FormField label="临时产品名称">
                    <Input
                      aria-label="临时产品名称"

                      value={skuProductRequest.requestedName}
                      onChange={(event) => setSkuProductRequest((current) => current ? { ...current, requestedName: event.target.value } : current)}
                    />
                  </FormField>
                  <FormField label="组成数量">
                    <QuantityStepper
                      value={skuProductRequest.quantity}
                      onChange={(quantity) => setSkuProductRequest((current) => current ? { ...current, quantity } : current)}
                    />
                  </FormField>
                  <Button leadingIcon={<Icons.Trash2 aria-hidden size={15} />} onClick={() => setSkuProductRequest(null)} variant="ghost">移除临时产品</Button>
                </div>
              ) : skuDrawerMode === 'edit' ? (
                <Button leadingIcon={<Icons.CirclePlus aria-hidden size={16} />} onClick={addSkuProductRequest} variant="secondary">新增临时产品</Button>
              ) : null}
            </div>
          </div>
          <FormField label="维护负责人">
            <OwnerSelect options={skuOwnerSelectOptions} value={skuForm.owner} onChange={(value) => setSkuForm((form) => ({ ...form, owner: value }))} />
          </FormField>
          <FormField label="销售状态">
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
          </FormField>
        </div>
      </DetailDrawer>
      <ConfirmDialog
        confirmText="归档货品"
        cancelDisabled={skuMutationPending === 'archive'}
        description={`归档货品：${String(skuDeleteTarget?.salesUnitId ?? '')} 不再出现在默认货品列表，历史销售、库存、报价和兼容映射引用会保留；确认没有历史引用时，系统可能直接删除记录。`}
        loading={skuMutationPending === 'archive'}
        onCancel={() => {
          if (skuMutationPending !== 'archive') {
            setSkuDeleteTarget(null);
          }
        }}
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
  const canEditGoods = usePermission('salesUnit.edit');
  const canViewCostValue = hasAnyPermission(['product.field.view', 'cost.field.view']);
  const canViewSalesPriceValue = hasAnyPermission(['product.field.view', 'price.field.view']);
  const [inventoryWorkspace, setInventoryWorkspace] = useState<'overview' | 'warehouses'>(() => new URLSearchParams(window.location.search).get('workspace') === 'warehouses' ? 'warehouses' : 'overview');
  const [missingSnapshotOnly, setMissingSnapshotOnly] = useState(() => new URLSearchParams(window.location.search).get('snapshot') === 'missing');
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [sort, setSort] = useState<SortState>({ field: 'productCode', direction: 'asc' });
  const [warehouseSort, setWarehouseSort] = useState<SortState>({ field: 'name', direction: 'asc' });
  const [warehouseProductSort, setWarehouseProductSort] = useState<SortState>({ field: 'productDisplayName', direction: 'asc' });
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [productRows, setProductRows] = useState<ProductListRecord[]>([]);
  const [goodsMasterRows, setGoodsMasterRows] = useState<ProductTableRow[]>([]);
  const [warehouseId, setWarehouseId] = useState('all');
  const [showArchivedWarehouses, setShowArchivedWarehouses] = useState(false);
  const [selectedManagedWarehouseId, setSelectedManagedWarehouseId] = useState<string | null>(null);
  const [warehouseProducts, setWarehouseProducts] = useState<WarehouseProductTableRow[]>([]);
  const [warehouseProductsLoading, setWarehouseProductsLoading] = useState(false);
  const [warehouseFormMode, setWarehouseFormMode] = useState<WarehouseFormMode | null>(null);
  const [warehouseForm, setWarehouseForm] = useState<WarehouseInput>(emptyWarehouseForm);
  const [warehouseSaving, setWarehouseSaving] = useState(false);
  const [warehouseArchiveTarget, setWarehouseArchiveTarget] = useState<WarehouseRecord | null>(null);
  const [warehouseImportSettingsTarget, setWarehouseImportSettingsTarget] = useState<WarehouseRecord | null>(null);
  const [warehouseInventorySettingsTarget, setWarehouseInventorySettingsTarget] = useState<WarehouseRecord | null>(null);
  const [warehouseShopMappingTarget, setWarehouseShopMappingTarget] = useState<WarehouseRecord | null>(null);
  const [warehouseActionTarget, setWarehouseActionTarget] = useState<WarehouseRecord | null>(null);
  const [warehouseActionPoint, setWarehouseActionPoint] = useState<{ x: number; y: number }>();
  const warehouseActionAnchorRef = useRef<HTMLElement | null>(null);
  const [cutoffDate, setCutoffDate] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('cutoffDate') ?? '';
    return /^\d{4}-\d{2}-\d{2}$/.test(requested) && Number.isFinite(Date.parse(requested)) && new Date(requested).toISOString().slice(0, 10) === requested ? requested : todayDateInputValue();
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('workspace', inventoryWorkspace);
    if (missingSnapshotOnly) url.searchParams.set('snapshot', 'missing'); else url.searchParams.delete('snapshot');
    url.searchParams.set('cutoffDate', cutoffDate);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [inventoryWorkspace, missingSnapshotOnly, cutoffDate]);
  useEffect(() => {
    const restoreInventoryScope = () => {
      const query = new URLSearchParams(window.location.search);
      setInventoryWorkspace(query.get('workspace') === 'warehouses' ? 'warehouses' : 'overview');
      setMissingSnapshotOnly(query.get('snapshot') === 'missing');
      const date = query.get('cutoffDate') ?? '';
      setCutoffDate(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date ? date : todayDateInputValue());
    };
    window.addEventListener('popstate', restoreInventoryScope);
    return () => window.removeEventListener('popstate', restoreInventoryScope);
  }, []);
  const [snapshotRows, setSnapshotRows] = useState<ProductTableRow[]>([]);
  const [goodsSnapshotRows, setGoodsSnapshotRows] = useState<ProductTableRow[]>([]);
  const [inventoryImportOpen, setInventoryImportOpen] = useState(false);
  const [warehouseLoadIssue, setWarehouseLoadIssue] = useState<string | null>(null);
  const [productLoadIssue, setProductLoadIssue] = useState<string | null>(null);
  const [goodsLoadIssue, setGoodsLoadIssue] = useState<string | null>(null);
  const [inventoryLoadError, setInventoryLoadError] = useState<string | null>(null);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  const [inventoryLoaded, setInventoryLoaded] = useState(false);
  const [warehouseMessage, setWarehouseMessage] = useState<string | null>(null);
  const selectedWarehouseName = warehouseId === 'all' ? '全部仓库' : String(warehouses.find((warehouse) => warehouse.id === warehouseId)?.name ?? warehouseId);
  const inventoryPersistentNotice = [warehouseLoadIssue, productLoadIssue, goodsLoadIssue].filter(Boolean).join(' ') || null;
  const selectedManagedWarehouse = selectedManagedWarehouseId ? warehouses.find((warehouse) => warehouse.id === selectedManagedWarehouseId) : null;
  const goodsSnapshotWarehouseIds = new Set(goodsSnapshotRows.map((row) => String(row.warehouseId ?? '')).filter(Boolean));
  // A goods-level import is the authoritative snapshot for its warehouse and day.
  // Keep legacy product-level rows only for warehouses that have not migrated yet.
  const authoritativeProductSnapshotRows = snapshotRows.filter((row) => !goodsSnapshotWarehouseIds.has(String(row.warehouseId ?? '')));
  const displayedSnapshotRows: ProductTableRow[] = [
    ...goodsSnapshotRows.map((row, index) => {
      const pairedIdentities = Array.isArray(row.importedGoodsIdentities)
        ? row.importedGoodsIdentities.map((identity) => ({
            code: String((identity as { code?: unknown }).code ?? ''),
            name: String((identity as { name?: unknown }).name ?? '')
          })).filter((identity) => identity.code)
        : Array.from({ length: Math.max(
            Array.isArray(row.importedGoodsCodes) ? row.importedGoodsCodes.length : 0,
            Array.isArray(row.importedGoodsNames) ? row.importedGoodsNames.length : 0,
            1
          ) }, (_, identityIndex) => ({
            code: String((Array.isArray(row.importedGoodsCodes) ? row.importedGoodsCodes[identityIndex] : undefined) ?? row.importedGoodsCode ?? row.goodsCode ?? ''),
            name: String((Array.isArray(row.importedGoodsNames) ? row.importedGoodsNames[identityIndex] : undefined) ?? row.importedGoodsName ?? row.goodsName ?? '')
          })).filter((identity) => identity.code);
      return {
          ...row,
          id: String(row.id ?? `goods-inventory-${index}`),
          productCode: String(row.goodsCode ?? ''),
          productName: String(row.goodsName ?? ''),
          sourceGoodsCode: pairedIdentities.map((identity) => identity.code).join('、'),
          cogentiaGoodsCode: String(row.goodsCode ?? ''),
          sourceGoodsName: pairedIdentities.map((identity) => identity.name).join('、'),
          cogentiaGoodsName: String(row.goodsName ?? ''),
          pieceQuantity: Number(row.quantity ?? 0)
        };
      }),
    ...authoritativeProductSnapshotRows.map((row) => ({
      ...row,
      sourceGoodsCode: String(row.productCode ?? ''),
      cogentiaGoodsCode: String(row.productCode ?? ''),
      sourceGoodsName: String(row.productName ?? ''),
      cogentiaGoodsName: String(row.productName ?? '')
    }))
  ];
  const inventoryRows = sortedRows(
    displayedSnapshotRows.filter((row) => {
      const keyword = String(filters.keyword ?? '').trim();
      const status = String(filters.status ?? '');
      const warehouseName = String(filters.warehouseName ?? '');
      return (
        (!keyword || String(row.productName).includes(keyword) || String(row.productCode).includes(keyword) || String(row.sourceGoodsCode).includes(keyword) || String(row.cogentiaGoodsCode).includes(keyword) || String(row.sourceGoodsName).includes(keyword) || String(row.cogentiaGoodsName).includes(keyword)) &&
        (!status || row.status === status) &&
        (!warehouseName || row.warehouseName === warehouseName)
      );
    }),
    sort
  );
  const snapshotWarehouseIdsOnDate = new Set([...snapshotRows, ...goodsSnapshotRows].filter((row) => String(row.cutoffDate ?? '') === cutoffDate).map((row) => String(row.warehouseId ?? '')));
  const visibleWarehouseRows = sortedRows(warehouses.filter((row) => !missingSnapshotOnly || (warehouseStatusLabel(row.status) === '启用' && !snapshotWarehouseIdsOnDate.has(row.id))), warehouseSort);
  const visibleWarehouseProducts = sortedRows(warehouseProducts, warehouseProductSort);
  const totalInventoryQuantity = inventoryRows.length ? inventoryRows.reduce((sum, row) => sum + Number(row.pieceQuantity ?? 0), 0) : null;
  const totalCostValue = inventoryRows.reduce((sum, row) => sum + Number(row.costValue ?? row.remainingValue ?? 0), 0);
  const totalSalesPriceValue = inventoryRows.reduce((sum, row) => sum + Number(row.salesPriceValue ?? 0), 0);
  const hasCostValuation = inventoryRows.some((row) => typeof (row.costValue ?? row.remainingValue) === 'number' && Number.isFinite(row.costValue ?? row.remainingValue));
  const hasSalesValuation = inventoryRows.some((row) => typeof row.salesPriceValue === 'number' && Number.isFinite(row.salesPriceValue));
  const unvaluedGoodsQuantity = goodsSnapshotRows.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0);
  const inventorySummaryUnavailable = inventoryLoading || !inventoryLoaded || Boolean(inventoryLoadError);
  const inventorySummaryDescription = inventoryLoading
    ? '库存快照正在加载，数量暂不可用。'
    : inventoryLoadError || !inventoryLoaded
      ? '库存快照加载失败，当前筛选结果不可用。'
      : undefined;
  const inventoryValuationStatus = inventoryLoading
    ? '货品级库存正在加载，估值状态暂不可用。'
    : inventoryLoadError || !inventoryLoaded
      ? '货品级库存加载失败，估值状态暂不可用。'
      : unvaluedGoodsQuantity > 0
        ? `${unvaluedGoodsQuantity} 件货品级库存尚未估值。`
        : '当前范围内没有待估值的货品级库存。';
  const lastUpdatedAt = inventoryRows
    .map((row) => String(row.updatedAt ?? ''))
    .filter(Boolean)
    .sort((left, right) => right.localeCompare(left))[0] ?? '';
  const warehouseOptions = [
    { label: '全部仓库', value: 'all' },
    ...warehouses.map((warehouse) => ({ label: String(warehouse.name ?? warehouse.id), value: String(warehouse.id) }))
  ];
  const showWarehouseProductCostColumns = warehouseProducts.some((row) => 'currentCost' in row || 'costValue' in row || 'remainingValue' in row);
  const showWarehouseProductPriceColumns = warehouseProducts.some((row) => 'currentSalesPrice' in row || 'salesPriceValue' in row);

  const reloadWarehouses = useCallback(async () => {
    const response = await listWarehouses({ includeArchived: showArchivedWarehouses });
    setWarehouses(response.data);
    setWarehouseLoadIssue(null);
  }, [showArchivedWarehouses]);

  const reloadInventory = useCallback(async () => {
    setInventoryLoading(true);
    setInventoryLoadError(null);
    const filters = { cutoffDate, warehouseId: warehouseId === 'all' ? undefined : warehouseId };
    try {
      const [productResponse, goodsResponse] = await Promise.all([
        listInventorySnapshots(filters),
        listGoodsInventorySnapshots(filters)
      ]);
      setSnapshotRows(productResponse.data);
      setGoodsSnapshotRows(goodsResponse.data);
      setInventoryLoaded(true);
    } catch {
      setSnapshotRows([]);
      setGoodsSnapshotRows([]);
      setInventoryLoaded(false);
      setInventoryLoadError('库存快照加载失败，当前筛选结果不可用，请检查权限或稍后重试。');
    } finally {
      setInventoryLoading(false);
    }
  }, [cutoffDate, warehouseId]);

  useEffect(() => {
    void reloadWarehouses()
      .catch(() => setWarehouseLoadIssue('仓库主数据加载失败，请检查权限。'));
  }, [reloadWarehouses]);

  useEffect(() => {
    if (!canManageInventory) {
      setProductRows([]);
      setProductLoadIssue(null);
      return;
    }
    void listProducts()
      .then((response) => {
        setProductRows(response.data);
        setProductLoadIssue(null);
      })
      .catch(() => setProductLoadIssue('产品主数据加载失败，工厂库存导入暂不能选择产品。'));
  }, [canManageInventory]);

  useEffect(() => {
    if (!canManageInventory) {
      setGoodsMasterRows([]);
      setGoodsLoadIssue(null);
      return;
    }
    void listGoods()
      .then((response) => {
        setGoodsMasterRows(response.data);
        setGoodsLoadIssue(null);
      })
      .catch(() => setGoodsLoadIssue('货品主数据加载失败，暂不能进行库存匹配。'));
  }, [canManageInventory]);

  useEffect(() => {
    void reloadInventory();
  }, [reloadInventory]);

  async function openWarehouseProducts(warehouse: WarehouseRecord) {
    const id = String(warehouse.id);
    setSelectedManagedWarehouseId(id);
    setWarehouseProductsLoading(true);
    setWarehouseMessage(null);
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
          sourceLabel: row.source === 'warehouse_code' ? '货品编号映射' : '库存快照',
          shippingCodesText: Array.isArray(row.shippingCodes) && row.shippingCodes.length > 0 ? row.shippingCodes.join('、') : ''
        }))
      );
      notification.success(`${warehouse.name} 产品清单已加载。`);
    } catch {
      setWarehouseProducts([]);
      notification.error('仓库货品列表暂时无法加载，请稍后重试。');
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
    const normalizedType = warehouse.type === '履约仓'
      ? '履约仓库'
      : warehouse.type === '前置仓'
        ? '前置仓库'
        : warehouse.type ?? '';
    setWarehouseForm({
      name: warehouse.name,
      code: warehouse.code ?? '',
      status: statusLabel === '启用' ? '启用' : '停用',
      region: warehouse.region ?? '',
      type: normalizedType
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
      setWarehouseMessage(null);
      notification.success(`${response.data.name} 已保存。`);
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
      notification.success(`${response.data.name} 已归档，不会被物理删除。`);
    } catch (error) {
      notification.error(warehouseErrorMessage(error));
    } finally {
      setWarehouseSaving(false);
    }
  }

  const warehouseColumns: Column<WarehouseRecord>[] = [
    { key: 'name', sortable: true, title: '仓库名称', width: 180 },
    { key: 'code', sortable: true, title: '仓库编号', width: 140 },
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
      key: 'outboundImportSettings',
      title: '出库导入',
      width: 112,
      render: (row) => <StatusBadge label={row.outboundImportSettings ? '已配置' : '推荐值'} status={row.outboundImportSettings ? 'active' : 'pending'} size="sm" />
    },
    {
      key: 'inventoryImportSettings',
      title: '库存导入',
      width: 112,
      render: (row) => <StatusBadge label={row.inventoryImportSettings ? '已配置' : '推荐值'} status={row.inventoryImportSettings ? 'active' : 'pending'} size="sm" />
    }
  ];

  const warehouseProductColumns: Column<WarehouseProductTableRow>[] = [
    { key: 'productCode', sortable: true, title: '产品编码', width: 140 },
    { key: 'productDisplayName', sortable: true, title: '产品', width: 180 },
    { key: 'reportProductName', sortable: true, title: '报表品名', width: 180 },
    { key: 'sourceLabel', sortable: true, title: '来源', width: 128 },
    { key: 'shippingCodesText', sortable: true, title: '货品编号', width: 180 },
    { key: 'pieceQuantity', sortable: true, title: '散件数', type: 'quantity', width: 112 },
    { key: 'boxQuantity', sortable: true, title: '箱数', type: 'quantity', width: 112 },
    { key: 'unitsPerBox', sortable: true, title: '箱规', type: 'quantity', width: 112 },
    { key: 'expiryDate', sortable: true, title: '有效期', width: 120 },
    { key: 'productionDate', sortable: true, title: '生产日期', width: 120 },
    ...(showWarehouseProductCostColumns
      ? ([
          { key: 'currentCost', sortable: true, title: '当前成本', type: 'money', width: 120 },
          { key: 'costValue', sortable: true, title: '成本货值', type: 'money', width: 120 }
        ] as Column<WarehouseProductTableRow>[])
      : []),
    ...(showWarehouseProductPriceColumns
      ? ([
          { key: 'currentSalesPrice', sortable: true, title: '销售单价', type: 'money', width: 120 },
          { key: 'salesPriceValue', sortable: true, title: '销售价货值', type: 'money', width: 132 }
        ] as Column<WarehouseProductTableRow>[])
      : []),
    { key: 'remark', title: '备注', width: 180 },
    { key: 'status', sortable: true, title: '状态', type: 'status', width: 112 }
  ];

  return (
    <PageFrame route={route}>
      <Tabs
        active={inventoryWorkspace}
        items={[
          { key: 'overview', label: '库存概览' },
          { key: 'warehouses', label: '仓库设置' }
        ]}
        onChange={(key) => setInventoryWorkspace(key as 'overview' | 'warehouses')}
      />
      {inventoryWorkspace === 'overview' ? (
      <>
      <Section title="库存状态总览" action={<ActionGroup>
        <FormField label="截止日期">
          <DatePicker ariaLabel="截止日期" onValueChange={setCutoffDate} value={cutoffDate} />
        </FormField>
        <Select ariaLabel="仓库" onValueChange={setWarehouseId} options={warehouseOptions} value={warehouseId} />
        {canManageInventory ? <Button leadingIcon={<Icons.CirclePlus aria-hidden size={16} />} onClick={() => setInventoryImportOpen(true)} variant="primary">导入库存</Button> : null}
      </ActionGroup>}>
        <SummaryPanel
          tooltip="数量为所选范围内的产品级库存散件总数，按截止日期前各仓库最近的快照汇总；成本和售价按最新维护版本估算。"
          metadata={<><SummaryFact label="最近库存写入">{lastUpdatedAt ? <DateText format="datetime" value={lastUpdatedAt} /> : '暂无库存快照'}</SummaryFact>{inventoryPersistentNotice ? <SummaryFact label="数据说明">{inventoryPersistentNotice}</SummaryFact> : null}</>}
          metrics={<><SummaryMetric label="成本货值估算"><SummaryMetricValue error={inventoryLoadError} format="money" noData={inventorySummaryUnavailable || !hasCostValuation} noPermission={!canViewCostValue} value={hasCostValuation ? totalCostValue : null} /></SummaryMetric><SummaryMetric label="售价货值估算"><SummaryMetricValue error={inventoryLoadError} format="money" noData={inventorySummaryUnavailable || !hasSalesValuation} noPermission={!canViewSalesPriceValue} value={hasSalesValuation ? totalSalesPriceValue : null} /></SummaryMetric></>}
          primaryDescription={inventorySummaryDescription}
          primaryLabel="库存数量"
          primaryValue={<SummaryMetricValue error={inventoryLoadError} format="quantity" noData={inventorySummaryUnavailable || inventoryRows.length === 0} unit="件" value={totalInventoryQuantity} />}
          title="当前库存摘要"
        >
          <SummaryRow icon={<Icons.PackageCheck size={18} />} label="库存范围">
            {selectedWarehouseName} · 截至 {cutoffDate}
          </SummaryRow>
          <SummaryRow label="估值状态">
            {inventoryValuationStatus}
          </SummaryRow>
        </SummaryPanel>
        <OperationNotification message={inventoryLoadError} tone="error" />
      </Section>
      <Section
        title="库存明细"
      >
        <DataTable
          columns={[
            { key: 'sourceGoodsCode', sortable: true, title: '货品编号（上传文件）', width: 180 },
            { key: 'cogentiaGoodsCode', sortable: true, title: '货品编号（Cogentia）', width: 180 },
            { key: 'sourceGoodsName', sortable: true, title: '货品名称（上传文件）', width: 220 },
            { key: 'cogentiaGoodsName', sortable: true, title: '货品名称（Cogentia）', width: 220 },
            { key: 'warehouseName', sortable: true, title: '仓库', width: 160 },
            { key: 'pieceQuantity', sortable: true, title: '库存', type: 'quantity', width: 104 },
            { key: 'boxQuantity', sortable: true, title: '箱数', type: 'quantity', width: 104 },
            { key: 'unitsPerBox', sortable: true, title: '箱规', type: 'quantity', width: 104 },
            { key: 'expiryDate', sortable: true, title: '有效期', width: 120 },
            { key: 'productionDate', sortable: true, title: '生产日期', width: 120 },
            { key: 'costValue', sensitive: !canViewCostValue, sortable: true, title: '成本货值', type: 'money', width: 132 },
            { key: 'salesPriceValue', sensitive: !canViewSalesPriceValue, sortable: true, title: '销售价货值', type: 'money', width: 144 },
            { key: 'remark', title: '备注', width: 180 },
            { key: 'status', sortable: true, title: '状态', type: 'status', width: 112 }
          ]}
          density="compact"
          emptyState={{ title: '暂无库存记录', description: '所选日期和仓库还没有库存快照。' }}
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
                { label: '有效', value: '有效' },
                { label: '启用', value: '启用' },
                { label: '库存预警', value: '库存预警' }
              ]
            }
          ]}
          filterValue={filters}
          fit="content"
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
      <WarehouseInventoryImportModal
        canEditGoods={canEditGoods}
        cutoffDate={cutoffDate}
        defaultWarehouseId={warehouseId}
        goods={goodsMasterRows}
        onConfirmed={async (confirmedWarehouseId, confirmedCutoffDate) => {
          setWarehouseId(confirmedWarehouseId);
          setCutoffDate(confirmedCutoffDate);
          const filters = { cutoffDate: confirmedCutoffDate, warehouseId: confirmedWarehouseId };
          try {
            const [productResponse, goodsResponse] = await Promise.all([
              listInventorySnapshots(filters),
              listGoodsInventorySnapshots(filters)
            ]);
            setSnapshotRows(productResponse.data);
            setGoodsSnapshotRows(goodsResponse.data);
            setInventoryLoaded(true);
            setInventoryLoadError(null);
            acknowledgement.success('仓库库存已导入，可在库存明细中查看。', {
              dedupeKey: `warehouse-inventory-imported:${confirmedWarehouseId}:${confirmedCutoffDate}`,
              title: '仓库库存已导入'
            });
          } catch (error) {
            setSnapshotRows([]);
            setGoodsSnapshotRows([]);
            setInventoryLoaded(false);
            setInventoryLoadError('库存已写入，但明细刷新失败。请勿重复导入，稍后重新加载页面。');
            throw error;
          }
        }}
        onGoodsChanged={(savedGoods) => {
          const savedId = String(savedGoods.goodsId ?? savedGoods.salesUnitId ?? '');
          setGoodsMasterRows((rows) => [savedGoods, ...rows.filter((row) => String(row.goodsId ?? row.salesUnitId ?? '') !== savedId)]);
        }}
        onOpenChange={setInventoryImportOpen}
        open={inventoryImportOpen}
        warehouses={warehouses}
      />
      </>
      ) : null}
      {inventoryWorkspace === 'warehouses' ? (
      <>
      <Section
        action={
          <div className="core-page__inline">
            <label className="core-page__checkbox"><Checkbox checked={missingSnapshotOnly} onChange={(event) => setMissingSnapshotOnly(event.target.checked)} /><span>仅看 {cutoffDate} 缺少快照的启用仓库</span></label>
            <DatePicker ariaLabel="仓库快照日期" onValueChange={setCutoffDate} value={cutoffDate} />
            <label className="core-page__checkbox">
              <Checkbox checked={showArchivedWarehouses} onChange={(event) => setShowArchivedWarehouses(event.target.checked)} />
              <span>显示已归档</span>
            </label>
            {canManageInventory ? <Button onClick={openCreateWarehouse} variant="primary">新增仓库</Button> : null}
          </div>
        }
        title="仓库管理"
      >
        {missingSnapshotOnly ? <ContextNote>按产品级与货品级库存快照共同核对 {cutoffDate}；没有该日快照表示尚未覆盖，不代表库存为零。</ContextNote> : null}
        <OperationNotification message={warehouseLoadIssue ?? inventoryLoadError} tone="error" />
        <DataTable
          columns={warehouseColumns}
          density="compact"
          emptyState={missingSnapshotOnly && inventoryLoadError ? { title: '无法核对缺失快照', description: '快照加载失败，请重试后再判断仓库覆盖。' } : { title: '暂无仓库' }}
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
          fit="content"
          onRowClick={(row, event) => {
            warehouseActionAnchorRef.current = event.currentTarget;
            setWarehouseActionPoint('clientX' in event && event.clientX > 0 ? { x: event.clientX, y: event.clientY } : undefined);
            setWarehouseActionTarget(row);
          }}
          onSortChange={setWarehouseSort}
          preferenceKey="inventory.warehouses"
          quickSearch
          rowActivationDescription={(row) => `按 Enter 或空格打开 ${row.name} 仓库操作`}
          rowActivationHasPopup="menu"
          rowKey="id"
          rowStatus={warehouseRowStatus}
          rows={missingSnapshotOnly && inventoryLoadError ? [] : visibleWarehouseRows}
          sort={warehouseSort}
          toolbar={{ columnToggle: true, densityToggle: true }}
        />
      </Section>
      {warehouseActionTarget ? (
        <DropdownMenu
          anchorRef={warehouseActionAnchorRef}
          anchorPoint={warehouseActionPoint}
          ariaLabel={`${warehouseActionTarget.name} 仓库操作`}
          className="core-page__row-action-menu"
          closeOnViewportChange
          onOpenChange={(open) => !open && setWarehouseActionTarget(null)}
          open
          placement="bottom-end"
        >
          <button onClick={() => { setWarehouseShopMappingTarget(warehouseActionTarget); setWarehouseActionTarget(null); }} role="menuitem" type="button">店铺匹配</button>
          <button onClick={() => { void openWarehouseProducts(warehouseActionTarget); setWarehouseActionTarget(null); }} role="menuitem" type="button">查看 / 拆解产品</button>
          {warehouseStatusLabel(warehouseActionTarget.status) !== '已归档' ? <button onClick={() => { setWarehouseImportSettingsTarget(warehouseActionTarget); setWarehouseActionTarget(null); }} role="menuitem" type="button">出库导入设置</button> : null}
          {warehouseStatusLabel(warehouseActionTarget.status) !== '已归档' ? <button onClick={() => { setWarehouseInventorySettingsTarget(warehouseActionTarget); setWarehouseActionTarget(null); }} role="menuitem" type="button">库存导入设置</button> : null}
          {canManageInventory && warehouseStatusLabel(warehouseActionTarget.status) !== '已归档' ? <button onClick={() => { openEditWarehouse(warehouseActionTarget); setWarehouseActionTarget(null); }} role="menuitem" type="button">编辑仓库</button> : null}
          {canManageInventory && warehouseStatusLabel(warehouseActionTarget.status) !== '已归档' ? <button className="core-page__row-action-menu-danger" onClick={() => { setWarehouseArchiveTarget(warehouseActionTarget); setWarehouseActionTarget(null); }} role="menuitem" type="button">归档仓库</button> : null}
        </DropdownMenu>
      ) : null}
      <Section
        action={selectedManagedWarehouse ? <StatusBadge label={warehouseStatusLabel(selectedManagedWarehouse.status)} status={warehouseStatusSemantic(selectedManagedWarehouse.status)} size="sm" /> : null}
        title={selectedManagedWarehouse ? `${selectedManagedWarehouse.name} 产品清单` : '仓库产品清单'}
      >
        <DataTable
          columns={warehouseProductColumns}
          density="compact"
          emptyState={{
            title: selectedManagedWarehouse ? '该仓库暂无产品记录' : '请选择仓库',
            description: selectedManagedWarehouse ? '该仓库当前没有库存快照或货品编号映射记录。' : '在仓库管理列表点击“查看产品”后展示该仓库产品。'
          }}
          filters={[
            {
              key: 'sourceLabel',
              label: '来源',
              options: [
                { label: '库存快照', value: '库存快照' },
                { label: '货品编号映射', value: '货品编号映射' }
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
      <FactoryInventoryPanel products={productRows} />
      </>
      ) : null}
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
              {warehouseFormMode === 'edit' ? '仓库资料会直接影响库存筛选与仓库清单展示。' : '仓库编号可留空；如有重复，保存时会提示。'}
            </span>
          </div>
          <div className="core-page__modal-body ds-scrollarea">
            <div className="core-page__write-grid">
              <FormField label="仓库名称">
                <Input onChange={(event) => updateWarehouseForm('name', event.target.value)} value={warehouseForm.name ?? ''} />
              </FormField>
              <FormField label="仓库编号">
                <Input

                  disabled={warehouseFormMode === 'edit'}
                  onChange={(event) => updateWarehouseForm('code', event.target.value)}
                  placeholder="可选"
                  value={warehouseForm.code ?? ''}
                />
              </FormField>
              <FormField label="区域">
                <Input

                  onChange={(event) => updateWarehouseForm('region', event.target.value)}
                  placeholder="可选"
                  value={warehouseForm.region ?? ''}
                />
              </FormField>
              <FormField label="类型">
                <Select
                  ariaLabel="类型"
                  onValueChange={(value) => updateWarehouseForm('type', value)}
                  options={[
                    { label: '履约仓库', value: '履约仓库' },
                    { label: '工厂仓库', value: '工厂仓库' },
                    { label: '前置仓库', value: '前置仓库' }
                  ]}
                  placeholder="请选择仓库类型"
                  value={warehouseForm.type ?? ''}
                />
              </FormField>
              <FormField label="状态">
                <Select
                  ariaLabel="状态"
                  onValueChange={(nextValue) => updateWarehouseForm('status', nextValue)}
                  options={[
                    { label: '启用', value: '启用' },
                    { label: '停用', value: '停用' }
                  ]}
                  value={warehouseForm.status ?? '启用'}
                />
              </FormField>
            </div>
            <OperationNotification message={warehouseMessage} tone={feedbackToneForText(warehouseMessage ?? '')} />
          </div>
          <div className="core-page__modal-footer">
            <Button disabled={warehouseSaving} onClick={() => setWarehouseFormMode(null)} type="button">
              取消
            </Button>
            <Button loading={warehouseSaving} loadingLabel="正在保存" onClick={() => void saveWarehouseForm()} variant="primary">
              保存仓库
            </Button>
          </div>
        </div>
      </Modal>
      <WarehouseImportSettingsModal
        canManage={canManageInventory}
        onClose={() => setWarehouseImportSettingsTarget(null)}
        onSaved={(savedWarehouse) => {
          setWarehouses((current) => current.map((warehouse) => warehouse.id === savedWarehouse.id ? savedWarehouse : warehouse));
          setWarehouseImportSettingsTarget(null);
        }}
        warehouse={warehouseImportSettingsTarget}
      />
      <WarehouseInventorySettingsModal
        canManage={canManageInventory}
        onClose={() => setWarehouseInventorySettingsTarget(null)}
        onSaved={(savedWarehouse) => {
          setWarehouses((current) => current.map((warehouse) => warehouse.id === savedWarehouse.id ? savedWarehouse : warehouse));
          setWarehouseInventorySettingsTarget(null);
        }}
        warehouse={warehouseInventorySettingsTarget}
      />
      <WarehouseShopMappingModal
        canManage={canManageInventory && warehouseStatusLabel(warehouseShopMappingTarget?.status ?? '') !== '已归档'}
        onClose={() => setWarehouseShopMappingTarget(null)}
        readOnlyReason={warehouseStatusLabel(warehouseShopMappingTarget?.status ?? '') === '已归档' ? '仓库已归档，仅可查看历史店铺字段匹配。' : undefined}
        warehouse={warehouseShopMappingTarget}
      />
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
  const [preflight, setPreflight] = useState<MonthClosePreflight | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(true);
  const monthLock = useMonthCloseLock(settlementMonth);
  useEffect(() => {
    setSettlementMonth(initialSettlementMonth || defaultSettlementMonth);
    setMonthCloseResult(null);
    setMessage(null);
    setLockConfirmOpen(false);
  }, [initialSettlementMonth]);
  useEffect(() => {
    let active = true;
    setPreflightLoading(true);
    getMonthClosePreflight(settlementMonth)
      .then((response) => active && setPreflight(response.data))
      .catch((error) => {
        if (active) {
          setPreflight(null);
          setMessage(getApiErrorMessage(error, '月结检查失败。'));
        }
      })
      .finally(() => active && setPreflightLoading(false));
    return () => { active = false; };
  }, [monthCloseResult, settlementMonth]);
  // A fresh create/lock action is authoritative for the month the user just acted on;
  // otherwise fall back to the backend state fetched for the queried month.
  const lockedForView =
    monthCloseResult && monthCloseResult.settlementMonth === settlementMonth ? Boolean(monthCloseResult.locked) : monthLock.locked;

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
    <PageFrame route={route}>
      <Section title="月结">
        <div className="core-page__write-grid">
          <FormField label="月份">
            <DatePicker ariaLabel="月份" mode="month" onValueChange={setSettlementMonth} value={settlementMonth} />
          </FormField>
          <Button disabled={!canLockMonth || lockSaving || preflightLoading || !preflight?.canClose} loading={lockSaving} loadingLabel="正在月结" onClick={() => setLockConfirmOpen(true)} variant="primary">
            确认月结
          </Button>
        </div>
        {monthCloseResult ? (
          <div className="core-page__inline">
            <StatusBadge status={monthCloseResult.locked ? '已锁账' : '待确认'} />
            <span>{String(monthCloseResult.settlementMonth)} · {String(monthCloseResult.status)}</span>
          </div>
        ) : null}
        <OperationNotification message={message} tone={feedbackToneForText(message ?? '')} />
      </Section>
      <Section title="月结前检查">
        {preflightLoading ? <LoadingState label="正在检查本月销售数据和销售归属…" /> : preflight ? (
          <div className="core-page__stack">
            <div className="core-page__inline">
              <StatusBadge status={preflight.locked ? '已锁账' : preflight.canClose ? '校验通过' : '待复核'} />
              <span>已确认导入 {preflight.confirmedImportBatches} 个 · 订单 {preflight.totalOrders} 个 · 已归属 {preflight.assignedOrders} 个 · 未归属 {preflight.unassignedOrders} 个</span>
            </div>
            {preflight.blockers.length > 0 ? <FeedbackNotice tone="warning">{preflight.blockers.join('；')}。</FeedbackNotice> : (
              <div className="core-page__inline">
                <StatusBadge status="success" />
                <span>本月销售数据已完成导入，所有订单均已设置销售归属，可以月结。</span>
              </div>
            )}
          </div>
        ) : null}
      </Section>
      <Section title="锁账状态">
        <div className="core-page__inline">
          {monthLock.loading ? (
            <LoadingState label={`正在查询 ${settlementMonth} 锁账状态…`} />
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
      <Section title="校正批次列表">{table('corrections.batches', correctionBatchRows, [{ key: 'batchType', title: '批次类型' }, { key: 'records', title: '记录数', type: 'quantity' }, { key: 'amount', title: '金额', type: 'money' }, { key: 'settlementMonth', title: '月份' }, statusColumn], { title: '暂无校正批次', description: '创建月结批次或发起校正后，会显示在这里。' })}</Section>
      <Section title="销售校正">{table('corrections.sales', salesCorrectionRows, [{ key: 'orderNo', title: '订单' }, { key: 'fieldName', title: '字段' }, { key: 'before', title: '调整前' }, { key: 'after', title: '调整后' }, statusColumn], { title: '暂无销售校正', description: '当前月份没有销售数据调整记录。' })}</Section>
      <Section title="退款校正">{table('corrections.refunds', refundCorrectionRows, [{ key: 'orderNo', title: '订单' }, { key: 'fieldName', title: '字段' }, { key: 'before', title: '调整前' }, { key: 'after', title: '调整后' }, statusColumn], { title: '暂无退款校正', description: '当前月份没有退款数据调整记录。' })}</Section>
      <Section title="快递成本校正">{table('corrections.express-costs', expressCorrectionRows, [{ key: 'packageNo', title: '包裹' }, { key: 'before', title: '调整前' }, { key: 'after', title: '调整后' }, statusColumn], { title: '暂无快递成本校正', description: '当前月份没有快递成本调整记录。' })}</Section>
      <ConfirmDialog
        confirmText="确认月结"
        description={`确认对 ${settlementMonth} 执行月结？月结后该月销售数据和销售归属不能直接修改，差异只能通过校正记录处理。`}
        loading={lockSaving}
        onCancel={() => {
          if (!lockSaving) {
            setLockConfirmOpen(false);
          }
        }}
        onConfirm={() => void lockBatch()}
        open={lockConfirmOpen}
        risk="danger"
        title={`确认月结 ${settlementMonth}`}
      />
    </PageFrame>
  );
}

export function PerformanceCommissionPage({ route }: { route: RouteDefinition }) {
  const canEditPerformance = usePermission('performance.edit');
  const [attribution, setAttribution] = useState({ owner: '', role: '销售', salesAmount: '', ratio: '', settlementMonth: defaultSettlementMonth });
  const [message, setMessage] = useState<string | null>(null);
  const [attributionSaving, setAttributionSaving] = useState(false);

  async function saveAttribution() {
    if (attributionSaving) {
      return;
    }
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
    setAttributionSaving(true);
    try {
      await createPerformanceAttribution({ ...attribution, salesAmount, ratio });
      setMessage('业绩归因已保存。');
    } catch (error) {
      setMessage(getApiErrorMessage(error, '业绩归因保存失败。'));
    } finally {
      setAttributionSaving(false);
    }
  }

  return (
    <PageFrame route={route}>
      <Section title="业绩归因试运行">
        <div className="core-page__write-grid">
          <FormField label="归因人">
            <Input value={attribution.owner} onChange={(event) => setAttribution((form) => ({ ...form, owner: event.target.value }))} />
          </FormField>
          <FormField label="销售金额">
            <Input value={attribution.salesAmount} onChange={(event) => setAttribution((form) => ({ ...form, salesAmount: event.target.value }))} />
          </FormField>
          <FormField label="归因比例">
            <Input value={attribution.ratio} onChange={(event) => setAttribution((form) => ({ ...form, ratio: event.target.value }))} />
          </FormField>
          <FormField label="归属月份">
            <DatePicker ariaLabel="归属月份" mode="month" value={attribution.settlementMonth} onValueChange={(value) => setAttribution((form) => ({ ...form, settlementMonth: value }))} />
          </FormField>
        </div>
        <Button disabled={!canEditPerformance} loading={attributionSaving} loadingLabel="正在保存" onClick={saveAttribution} variant="primary">保存归因</Button>
      </Section>
      <Section title="提成试算">
        <EmptyState description="提成方案尚未配置，当前不能进行试算或生成结算快照。" title="提成试算暂未开放" />
        <OperationNotification message={message} tone={feedbackToneForText(message ?? '')} />
      </Section>
      <Section title="个人业绩">{table('commission.personal-performance', personalPerformanceRows, [{ key: 'owner', title: '人员' }, { key: 'role', title: '角色' }, { key: 'netSales', title: '净销售额', type: 'money' }, { key: 'contributionProfit', title: '店铺贡献利润', type: 'money' }, { key: 'commissionEstimate', title: '预估提成', type: 'money' }, statusColumn])}</Section>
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
  const [preferences, setPreferences] = useState<UiPreferences>(() => loadUiPreferences(user.id));
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    saveUiPreferences(user.id, preferences);
  }, [preferences, user.id]);

  function updatePreference(nextPreferences: Partial<UiPreferences>) {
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

  const themeOptions: Array<{ value: UiThemePreference; label: string; icon: React.ReactNode }> = [
    { value: 'light', label: '浅色', icon: <Icons.Sun aria-hidden="true" size={14} /> },
    { value: 'dark', label: '深色', icon: <Icons.Moon aria-hidden="true" size={14} /> },
    { value: 'system', label: '跟随系统', icon: <Icons.Laptop aria-hidden="true" size={14} /> }
  ];
  const densityOptions: Array<{ value: UiDensityPreference; label: string }> = [
    { value: 'compact', label: '紧凑' },
    { value: 'standard', label: '标准' },
    { value: 'comfortable', label: '宽松' }
  ];

  return (
    <PageFrame route={route}>
      <Section title="账号概览">
        <div className="core-page__account-summary">
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">姓名</span>
            <strong className="core-page__account-card-title">
              <Icons.UserCircle aria-hidden="true" size={18} />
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
              <Icons.ShieldCheck aria-hidden="true" size={18} />
              {user.passwordResetRequired ? '需修改初始密码' : user.passwordSet ? '已设置' : '未设置'}
            </strong>
            <span className="ds-value ds-value--muted">{user.passwordResetRequired ? '请先完成密码修改。' : '密码仅本人可修改。'}</span>
          </div>
        </div>
        {user.canSwitchAccount && !user.impersonation?.active ? (
          <div className="core-page__account-form-actions">
            <Button variant="secondary" onClick={() => window.dispatchEvent(new Event('rbos:switch-account'))} type="button">
              <Icons.UsersRound aria-hidden="true" size={14} />
              切换账户
            </Button>
          </div>
        ) : null}
      </Section>
      <Section title="密码安全">
        <form className="core-page__account-form" onSubmit={(event) => void savePassword(event)}>
          <FormField label="当前密码">
            <Input onChange={(event) => setCurrentPassword(event.target.value)} type="password" value={currentPassword} />
          </FormField>
          <FormField label="新密码">
            <Input onChange={(event) => setNewPassword(event.target.value)} type="password" value={newPassword} />
          </FormField>
          <FormField label="确认新密码">
            <Input onChange={(event) => setConfirmPassword(event.target.value)} type="password" value={confirmPassword} />
          </FormField>
          <div className="core-page__account-form-actions">
            <Button
              leadingIcon={<Icons.KeyRound aria-hidden="true" size={14} />}
              loading={savingPassword}
              loadingLabel="正在保存"
              type="submit"
              variant="primary"
            >
              保存密码
            </Button>
            <OperationNotification message={passwordMessage} tone={feedbackToneForText(passwordMessage ?? '')} />
            <OperationNotification message={passwordError} tone="error" />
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
            <SegmentedControl
              ariaLabel="主题"
              onValueChange={(value) => updatePreference({ theme: value as UiThemePreference })}
              options={themeOptions.map((option) => ({
                label: <span className="core-page__segment-label">{option.icon}{option.label}</span>,
                value: option.value
              }))}
              value={preferences.theme}
            />
          </div>
          <div className="core-page__preference-row">
            <div>
              <strong>信息密度</strong>
              <span className="ds-value ds-value--muted">调整界面布局松紧度。</span>
            </div>
            <SegmentedControl
              ariaLabel="信息密度"
              onValueChange={(value) => updatePreference({ density: value as UiDensityPreference })}
              options={densityOptions.map((option) => ({ label: option.label, value: option.value }))}
              value={preferences.density}
            />
          </div>
          <label className="core-page__preference-toggle">
            <Checkbox
              checked={preferences.reduceMotion}
              onChange={(event) => updatePreference({ reduceMotion: event.target.checked })}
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

async function refreshRuntimeSessionUser() {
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

export function UserListPage({ route }: { route: RouteDefinition }) {
  const canManageUsers = usePermission('user.manage');
  const [message, setMessage] = useState<string | null>(null);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [userView, setUserView] = useState('list');
  const [confirmManagerChange, setConfirmManagerChange] = useState(false);
  const [hierarchyDraft, setHierarchyDraft] = useState<{ userId: string; managerUserId: string; expectedManagerUserId: string | null } | null>(null);
  const [hierarchyError, setHierarchyError] = useState<string | null>(null);
  const [hierarchyStale, setHierarchyStale] = useState(false);
  const [userSort, setUserSort] = useState<SortState>({ field: 'name', direction: 'asc' });
  const [usersState, setUsersState] = useState<CoreRow[]>([]);
  const [rolesState, setRolesState] = useState<CoreRow[]>([]);
  const [userPermissionCatalog, setUserPermissionCatalog] = useState<PermissionDto[]>([]);
  const [userSaving, setUserSaving] = useState(false);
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
  const userActionMenuTriggerRef = useRef<HTMLElement | null>(null);
  const [newUserForm, setNewUserForm] = useState({ name: '新成员', loginAccount: '', initialPassword: generateInitialPassword(), managerUserId: '', roleId: String(roleRows[0]?.id ?? '') });
  const [userForm, setUserForm] = useState({ name: '', loginAccount: '', managerUserId: '', expectedManagerUserId: null as string | null, roleId: String(roleRows[0]?.id ?? ''), status: '启用' });
  const runtimeUser = getRuntimeUser();
  const assignableRoleRows = rolesState.filter(
    (role) => String(role.status ?? '启用') === '启用' && roleWithinRuntimeUserCeiling(role, runtimeUser)
  );
  const filteredUsers = sortedRows(
    usersState.filter((row) => {
      const keyword = String(filters.keyword ?? '').trim().toLocaleLowerCase();
      const roleId = String(filters.role ?? '');
      const status = String(filters.status ?? '');
      return (
        (!keyword || String(row.name).toLocaleLowerCase().includes(keyword) || String(row.loginAccount).toLocaleLowerCase().includes(keyword)) &&
        (!roleId || row.roleId === roleId) &&
        (!status || row.status === status)
      );
    }),
    userSort
  );
  const selectedUser = usersState.find((row) => String(row.id) === selectedUserId) ?? usersState[0];
  const selectedUserRole = rolesState.find((role) => String(role.id) === String(selectedUser?.roleId ?? ''));
  const canManageHierarchy = canManageUsers && (runtimeUser?.roleId === 'system_admin' || runtimeUser?.permissions.includes('assessment.viewAll'));
  const managerName = (id: unknown) => usersState.find(user => user.id === id)?.name as string | undefined;
  const descendantIds = (userId: string) => {
    const ids = new Set<string>([userId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const user of usersState) if (ids.has(String(user.managerUserId)) && !ids.has(String(user.id))) { ids.add(String(user.id)); changed = true; }
    }
    return ids;
  };
  const managerOptions = (userId?: string) => {
    const excluded = userId ? descendantIds(userId) : new Set<string>();
    return [{ value: '', label: '未设置上级' }, ...usersState.filter(user => !excluded.has(String(user.id))).map(user => ({ value: String(user.id), label: `${String(user.name)} · ${String(user.id)}${user.status === '启用' ? '' : ' · 已停用'}` }))];
  };

  const canManageChartUser = (id: string) => {
    const user = usersState.find(row => String(row.id) === id);
    return Boolean(canManageHierarchy && !userSaving && user && roleWithinRuntimeUserCeiling(rolesState.find(role => String(role.id) === String(user.roleId)), runtimeUser));
  };
  function openHierarchyEditor(userId: string, managerUserId?: string) {
    if (!canManageChartUser(userId)) return;
    const user = usersState.find(row => String(row.id) === userId)!;
    if (managerUserId && (descendantIds(userId).has(managerUserId) || !usersState.some(row => row.id === managerUserId))) return;
    const currentManager = typeof user.managerUserId === 'string' ? user.managerUserId : null;
    setHierarchyError(null);
    setHierarchyStale(false);
    setHierarchyDraft({ userId, managerUserId: managerUserId ?? currentManager ?? '', expectedManagerUserId: currentManager });
  }
  async function saveHierarchy() {
    if (!hierarchyDraft || hierarchyStale || !canManageChartUser(hierarchyDraft.userId)) return;
    const draft = hierarchyDraft;
    if ((draft.managerUserId || null) === draft.expectedManagerUserId) return;
    if (draft.managerUserId && descendantIds(draft.userId).has(draft.managerUserId)) return;
    setUserSaving(true);
    setHierarchyError(null);
    try {
      const updated = accountUsersToRows([(await updateAccountUser(draft.userId, {
        managerUserId: draft.managerUserId || null,
        expectedManagerUserId: draft.expectedManagerUserId
      })).data])[0];
      setUsersState(rows => rows.map(row => String(row.id) === draft.userId ? updated : row));
      setHierarchyDraft(null);
      setMessage('汇报关系已更新，考核查看范围同步生效。');
    } catch (error) {
      const stale = error instanceof ApiError && error.status === 409;
      setHierarchyStale(stale);
      setHierarchyError(stale ? '汇报关系已变化，请关闭面板后重新调整，以核对最新关系。' : getApiErrorMessage(error, '汇报关系保存失败，请稍后重试。'));
      // Never silently overwrite a concurrent edit: a stale draft must be reopened.
      await reloadAccountUsersAndRoles();
    } finally {
      setUserSaving(false);
    }
  }

  const roleSummary = (role: CoreRow | undefined, defaultOpen = true) => role ? <RoleAccessSummary defaultOpen={defaultOpen} roleId={String(role.id)} status={String(role.status)} permissions={permissionsForRole(role)}
    effectivePermissions={Array.isArray(role.effectivePermissions) ? role.effectivePermissions as string[] : undefined}
    visiblePages={Array.isArray(role.visiblePages) ? role.visiblePages as string[] : null} catalog={userPermissionCatalog}
    onOpenRole={resolveAccessDecision({ permission: 'system.view' }, { permissions: runtimeUser?.permissions ?? [], user: runtimeUser,
      page: { centerId: 'system', pageId: 'system-roles' } }).allowed
      ? () => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: `/system/roles?roleId=${encodeURIComponent(String(role.id))}` } })) : undefined} /> : null;
  const userActionMenuRow = userActionMenu ? usersState.find((row) => String(row.id) === userActionMenu.userId) : undefined;
  const userActionMenuRole = rolesState.find((role) => String(role.id) === String(userActionMenuRow?.roleId ?? ''));
  const canManageUserActionRow = canManageUsers && roleWithinRuntimeUserCeiling(userActionMenuRole, runtimeUser);

  function openUserActionMenu(row: CoreRow, event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    setSelectedUserId(String(row.id));
    userActionMenuTriggerRef.current = event.currentTarget;
    setUserActionMenu({ userId: String(row.id) });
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
    setNewUserForm((form) => ({ ...form, initialPassword: generateInitialPassword() }));
    setCreateUserDrawerOpen(true);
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
    } catch {
      setUsersState([]);
      setRolesState([]);
      setUsersError({ message: '用户和角色暂时无法加载，请稍后重试。', code: 'ACCOUNT_USERS_LOAD_FAILED' });
    } finally {
      setUsersLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadAccountUsersAndRoles();
  }, [reloadAccountUsersAndRoles]);

  useEffect(() => {
    let active = true;
    void listPermissions().then(({ data }) => {
      if (active) setUserPermissionCatalog(data.filter((permission): permission is PermissionDto => typeof permission !== 'string'));
    }).catch(() => { if (active) setUserPermissionCatalog([]); });
    return () => { active = false; };
  }, []);

  async function addUser() {
    if (userSaving) return;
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
      status: '启用',
      ...(canManageHierarchy ? { managerUserId: newUserForm.managerUserId || null } : {})
    };
    const pendingCopy = initialPassword ? prearmClipboardWrite() : null;
    setUserSaving(true);
    try {
      const nextUser = accountUsersToRows([(await createAccountUser(input)).data])[0];
      if (!nextUser) {
        pendingCopy?.cancel();
        return;
      }
      setUsersState((rows) => [nextUser, ...rows]);
      setSelectedUserId(String(nextUser.id));
      rememberInitialPassword(nextUser, initialPassword);
      setNewUserForm((form) => ({ ...form, name: '新成员', loginAccount: '', managerUserId: '', initialPassword: generateInitialPassword() }));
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
      } else {
        setMessage(`${newUserForm.name} 已新增，并分配到 ${displayRoleLabel(selectedRoleForUser.role)}`);
      }
    } catch (error) {
      pendingCopy?.cancel();
      setMessage(getApiErrorMessage(error, `${newUserForm.name} 新增失败，请检查后重试。`));
    } finally {
      setUserSaving(false);
    }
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
      status: String(row.status ?? '启用'),
      managerUserId: String(row.managerUserId ?? ''),
      expectedManagerUserId: typeof row.managerUserId === 'string' ? row.managerUserId : null
    });
    setUserDrawerMode('edit');
  }

  async function saveUser() {
    if (userSaving) return;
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
      status: userForm.status,
      ...(canManageHierarchy && (userForm.managerUserId || null) !== userForm.expectedManagerUserId ? { managerUserId: userForm.managerUserId || null, expectedManagerUserId: userForm.expectedManagerUserId } : {})
    };
    setUserSaving(true);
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
      if (selectedUserId === getRuntimeUser()?.id) {
        try {
          await refreshRuntimeSessionUser();
        } catch {
          setMessage('用户资料已保存，当前账号信息刷新失败，请刷新页面。');
          return;
        }
      }
      setMessage(`${userForm.name} 的用户资料已保存`);
    } catch (error) {
      setMessage(getApiErrorMessage(error, `${userForm.name} 的用户资料保存失败，请检查后重试。`));
    } finally {
      setUserSaving(false);
    }
  }

  function openInitialPasswordReset(row: CoreRow) {
    setInitialPasswordTarget(row);
    setInitialPasswordDraft(generateInitialPassword());
  }

  function closeInitialPasswordReset() {
    setInitialPasswordTarget(null);
    setInitialPasswordDraft('');
  }

  async function saveInitialPassword() {
    if (userSaving) return;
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
    setUserSaving(true);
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
      setMessage(getApiErrorMessage(error, `${String(initialPasswordTarget.name)} 的初始密码设置失败，请检查后重试。`));
    } finally {
      setUserSaving(false);
    }
  }

  async function deleteUser(row: CoreRow) {
    if (userSaving) return;
    if (!canManageUsers) {
      setMessage('当前账号只有用户查看权限，不能删除用户。');
      return;
    }
    const userId = String(row.id);
    setUserSaving(true);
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
      setMessage(getApiErrorMessage(error, `${String(row.name)} 删除失败，请检查后重试。`));
    } finally {
      setUserSaving(false);
    }
  }

  async function toggleUserStatus(row: CoreRow) {
    if (userSaving) return;
    if (!canManageUsers) {
      setMessage('当前账号只有用户查看权限，不能变更用户状态。');
      return;
    }
    const nextStatus = row.status === '启用' ? '停用' : '启用';
    setUserSaving(true);
    try {
      const response = await updateAccountUser(String(row.id), { status: nextStatus });
      const updatedUser = accountUsersToRows([response.data])[0] ?? { ...row, status: nextStatus };
      if (!updatedUser.passwordResetRequired) {
        removeInitialPassword(String(row.id));
      }
      setUsersState((rows) => rows.map((user) => (user.id === row.id ? updatedUser : user)));
      setMessage(`${String(row.name)} 已${nextStatus}`);
    } catch (error) {
      setMessage(getApiErrorMessage(error, `${String(row.name)} 状态更新失败，请检查后重试。`));
    } finally {
      setUserSaving(false);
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
        <Button aria-label={`复制 ${String(row.name)} 初始密码`} onClick={() => void copyInitialPassword(row)} type="button">
          <Icons.Copy aria-hidden="true" size={14} />
          复制
        </Button>
        {credential.copied ? <span className="ds-value ds-value--muted">已复制</span> : null}
      </div>
    );
  }

  return (
    <PageFrame description={canManageUsers ? undefined : '当前为只读；新增、编辑和停用账户需要管理权限。'} route={route}>
      <OperationNotification message={message} tone={feedbackToneForText(message ?? '')} />
      <Section title="账户管理总览">
        <KpiGroup variant="compact" secondary={<span>{rolesState.length} 个角色；账户启停与首次密码设置状态独立维护。</span>}>
          <KpiCard title="用户数" value={usersState.length} loading={usersLoading} error={usersError ? { message: '用户数据加载失败' } : null} />
          <KpiCard title="启用账户" value={usersState.filter((row) => row.status === '启用').length} loading={usersLoading} error={usersError ? { message: '用户数据加载失败' } : null} />
          <KpiCard title="停用账户" value={usersState.filter((row) => row.status === '停用').length} loading={usersLoading} error={usersError ? { message: '用户数据加载失败' } : null} />
          <KpiCard title="尚未设置密码" value={usersState.filter((row) => row.passwordSet === false).length} loading={usersLoading} error={usersError ? { message: '用户数据加载失败' } : null} />
        </KpiGroup>
      </Section>
      <Section
        action={
          <Button
            disabled={!canManageUsers || usersLoading || Boolean(usersError) || assignableRoleRows.length === 0}
            disabledReason={!canManageUsers ? writePermissionDisabledReason : undefined}
            onClick={openCreateUserDrawer}
            variant="primary"
          >
            新增用户
          </Button>
        }
        title="用户管理"
        description="人员离职或暂停使用时，请优先停用账号。"
      >
        <SegmentedControl ariaLabel="用户管理视图" value={userView} onValueChange={setUserView} options={[{ value: 'list', label: '用户列表' }, { value: 'organization', label: '组织架构' }]} />
        {usersError ? (
          <ErrorState description="用户列表暂时无法加载，请稍后重试。" errorCode={usersError.code} onRetry={() => void reloadAccountUsersAndRoles()} />
        ) : userView === 'organization' ? usersLoading ? <LoadingState label="正在加载组织架构" /> : (
          <UserOrganizationChart users={usersState.map(user => ({ id: String(user.id), name: String(user.name), loginAccount: String(user.loginAccount ?? ''), role: displayRoleLabel(user.role), status: String(user.status), managerUserId: typeof user.managerUserId === 'string' ? user.managerUserId : null }))} canManageUser={canManageChartUser} onManageUser={id => openHierarchyEditor(id)} onMoveUser={(id, managerId) => openHierarchyEditor(id, managerId)} onSelectUser={id => { const user = usersState.find(row => row.id === id); if (user) openViewUser(user); }} />
        ) : (
          <DataTable<CoreRow>
            columns={[
              { key: 'name', title: '姓名', sortable: true },
              { key: 'loginAccount', title: '登录账号', sortable: true, width: 220 },
              { key: 'managerUserId', title: '直属上级', render: row => managerName(row.managerUserId) ?? '未设置上级' },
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
            emptyState={{ title: '暂无用户' }}
            filters={[
              {
                key: 'role',
                label: '角色',
                options: rolesState.map((row) => ({ label: displayRoleLabel(row.role), value: String(row.id) })),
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
      {userActionMenu && userActionMenuRow ? (
          <DropdownMenu
            anchorRef={userActionMenuTriggerRef}
            ariaLabel={`${String(userActionMenuRow.name)} 操作选单`}
            className="core-page__row-action-menu"
            closeOnViewportChange
            onOpenChange={(open) => {
              if (!open) {
                closeUserActionMenu({ restoreFocus: true });
              }
            }}
            open
            placement="bottom-end"
          >
              <button role="menuitem" type="button" onClick={() => runUserMenuAction(() => openViewUser(userActionMenuRow))}>
                <Icons.Eye aria-hidden="true" size={15} />
                查看用户
              </button>
              {canManageUserActionRow ? (
                <>
                  <button role="menuitem" type="button" onClick={() => runUserMenuAction(() => openEditUser(userActionMenuRow))}>
                    <Icons.PencilLine aria-hidden="true" size={15} />
                    编辑用户
                  </button>
                  <button role="menuitem" type="button" disabled={userSaving || String(userActionMenuRow.id) === runtimeUser?.id} title={String(userActionMenuRow.id) === runtimeUser?.id ? '个人密码请在我的账号修改' : undefined} onClick={() => runUserMenuAction(() => openInitialPasswordReset(userActionMenuRow))}>
                    <Icons.KeyRound aria-hidden="true" size={15} />
                    设置初始密码
                  </button>
                  <button role="menuitem" type="button" disabled={userSaving || String(userActionMenuRow.id) === runtimeUser?.id} onClick={() => runUserMenuAction(() => toggleUserStatus(userActionMenuRow))}>
                    {userActionMenuRow.status === '启用' ? <Icons.Ban aria-hidden="true" size={15} /> : <Icons.CheckCircle2 aria-hidden="true" size={15} />}
                    {userActionMenuRow.status === '启用' ? '停用用户' : '启用用户'}
                  </button>
                  <button className="core-page__row-action-menu-danger" role="menuitem" type="button" disabled={userSaving || String(userActionMenuRow.id) === runtimeUser?.id} onClick={() => runUserMenuAction(() => setUserDeleteTarget(userActionMenuRow))}>
                    <Icons.Trash2 aria-hidden="true" size={15} />
                    删除用户
                  </button>
                </>
              ) : null}
          </DropdownMenu>
        ) : null}
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: () => setCreateUserDrawerOpen(false) },
          { key: 'create', label: '新增并复制', disabled: userSaving, loading: userSaving, onClick: () => void addUser(), variant: 'primary' }
        ]}
        onClose={() => { if (!userSaving) setCreateUserDrawerOpen(false); }}
        open={canManageUsers && createUserDrawerOpen}
        subtitle="填写用户信息并分配所属角色。"
        title="新增用户"
        width="md"
      >
        <div className="core-page__write-grid">
          <FormField label="姓名">
            <Input value={newUserForm.name} onChange={(event) => setNewUserForm((form) => ({ ...form, name: event.target.value }))} />
          </FormField>
          <FormField label="登录账号">
            <Input

              type="text"
              value={newUserForm.loginAccount}
              onChange={(event) => setNewUserForm((form) => ({ ...form, loginAccount: event.target.value }))}
            />
          </FormField>
          <div className="core-page__write-field">
            <span className="core-page__write-field-label">初始密码</span>
            <div className="core-page__initial-password">
              <code>{newUserForm.initialPassword}</code>
            </div>
          </div>
          <FormField label="角色">
            <Select
              ariaLabel="角色"
              onValueChange={(nextValue) => setNewUserForm((form) => ({ ...form, roleId: nextValue }))}
              options={assignableRoleRows.map((row) => ({
                label: `${displayRoleLabel(row.role)} / ${normalizeRoleCode(row.code, String(row.id))}`,
                value: String(row.id)
              }))}
              value={newUserForm.roleId}
            />
          </FormField>
          <FormField label="直属上级" hint={canManageHierarchy ? '汇报关系用于组织架构和考核查看范围。' : '调整关系需要用户管理及考核全员查看权限。'}>
            <Select ariaLabel="直属上级" options={managerOptions()} value={newUserForm.managerUserId} disabled={!canManageHierarchy || userSaving} onValueChange={managerUserId => setNewUserForm(form => ({ ...form, managerUserId }))} />
          </FormField>
          <div className="core-page__write-field--wide">{roleSummary(rolesState.find((role) => String(role.id) === newUserForm.roleId))}</div>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setUserDrawerMode(null) },
          ...(canManageUsers && roleWithinRuntimeUserCeiling(rolesState.find((role) => String(role.id) === String(selectedUser?.roleId ?? '')), runtimeUser)
            ? [{ key: 'edit', label: '编辑用户', onClick: () => selectedUser && openEditUser(selectedUser), variant: 'primary' as const }]
            : [])
        ]}
        onClose={() => { if (!userSaving) setUserDrawerMode(null); }}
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
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">直属上级</span>
            <strong>{managerName(selectedUser?.managerUserId) ?? '未设置上级'}</strong>
            <span>直属下属 {usersState.filter(user => user.managerUserId === selectedUser?.id).length} 人 · 全部下属 {selectedUser ? descendantIds(String(selectedUser.id)).size - 1 : 0} 人</span>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">用户编码</span>
            <strong>{String(selectedUser?.id ?? '')}</strong>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">登录账号</span>
            <strong>{String(selectedUser?.loginAccount ?? '') || '未设置'}</strong>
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
            {roleSummary(selectedUserRole, false)}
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
          { key: 'save', label: '保存用户', disabled: userSaving, loading: userSaving, onClick: () => { if ((userForm.managerUserId || null) !== userForm.expectedManagerUserId) setConfirmManagerChange(true); else void saveUser(); }, variant: 'primary' }
        ]}
        onClose={() => { if (!userSaving) setUserDrawerMode(null); }}
        open={canManageUsers && userDrawerMode === 'edit'}
        subtitle={String(selectedUser?.id ?? '')}
        title="编辑用户"
        width="md"
      >
        <div className="core-page__write-grid">
          <FormField label="姓名">
            <Input value={userForm.name} onChange={(event) => setUserForm((form) => ({ ...form, name: event.target.value }))} />
          </FormField>
          <FormField label="登录账号">
            <Input

              type="text"
              value={userForm.loginAccount}
              onChange={(event) => setUserForm((form) => ({ ...form, loginAccount: event.target.value }))}
            />
          </FormField>
          <FormField label="角色">
            <Select
              ariaLabel="角色"
              onValueChange={(nextValue) => setUserForm((form) => ({ ...form, roleId: nextValue }))}
              options={assignableRoleRows.map((row) => ({
                label: `${displayRoleLabel(row.role)} / ${normalizeRoleCode(row.code, String(row.id))}`,
                value: String(row.id)
              }))}
              disabled={userSaving || selectedUserId === runtimeUser?.id}
              value={userForm.roleId}
            />
          </FormField>
          <FormField label="直属上级" hint={canManageHierarchy ? '变更后，主管对当前下属全部月份（含历史月份）的查看范围同步更新。' : '调整关系需要用户管理及考核全员查看权限。'}>
            <Select ariaLabel="直属上级" options={managerOptions(selectedUserId)} value={userForm.managerUserId} disabled={!canManageHierarchy || userSaving} onValueChange={managerUserId => setUserForm(form => ({ ...form, managerUserId }))} />
          </FormField>
          <div className="core-page__write-field--wide">{roleSummary(rolesState.find((role) => String(role.id) === userForm.roleId))}</div>
          <FormField label="状态">
            <Select
              ariaLabel="状态"
              onValueChange={(nextValue) => setUserForm((form) => ({ ...form, status: nextValue }))}
              options={[
                { label: '启用', value: '启用' },
                { label: '停用', value: '停用' }
              ]}
              disabled={userSaving || selectedUserId === runtimeUser?.id}
              value={userForm.status}
            />
          </FormField>
        </div>
      </DetailDrawer>
      <DetailDrawer open={Boolean(hierarchyDraft)} title="调整直属上级" width="md"
        subtitle={hierarchyDraft ? String(usersState.find(user => user.id === hierarchyDraft.userId)?.name ?? '') : undefined}
        onClose={() => { if (!userSaving) setHierarchyDraft(null); }}
        footerActions={[
          { key: 'cancel', label: '取消', disabled: userSaving, onClick: () => setHierarchyDraft(null) },
          { key: 'save', label: '确认调整', variant: 'primary', loading: userSaving,
            disabled: hierarchyStale || !hierarchyDraft || !canManageChartUser(hierarchyDraft.userId) || (hierarchyDraft.managerUserId || null) === hierarchyDraft.expectedManagerUserId,
            onClick: () => void saveHierarchy() }
        ]}>
        {hierarchyDraft && <div className="core-page__write-grid">
          <FormField label="直属上级" hint={`原上级：${managerName(hierarchyDraft.expectedManagerUserId) ?? '未设置上级'}`}>
            <Select ariaLabel="新的直属上级" options={managerOptions(hierarchyDraft.userId)} value={hierarchyDraft.managerUserId}
              disabled={userSaving} onValueChange={managerUserId => setHierarchyDraft(draft => draft ? { ...draft, managerUserId } : draft)} />
          </FormField>
          <p className="core-page__write-field--wide">确认后，该用户及其下属的主管查看范围同步更新，覆盖历史及后续考核月份；原上级如无其他授权将失去相应访问权限。</p>
          {hierarchyError && <p role="alert" className="core-page__write-field--wide">{hierarchyError}</p>}
        </div>}
      </DetailDrawer>
      <ConfirmDialog open={confirmManagerChange} onCancel={() => setConfirmManagerChange(false)} title="确认调整汇报关系"
        description={`${userForm.name} 的直属上级将由「${managerName(userForm.expectedManagerUserId) ?? '未设置上级'}」改为「${managerName(userForm.managerUserId) ?? '未设置上级'}」。该用户及其 ${Math.max(0, descendantIds(selectedUserId).size - 1)} 位下属的主管查看范围会同步更新，覆盖历史及后续考核月份；原上级如无其他授权将失去相应访问权限。`}
        confirmText="确认调整" onConfirm={() => { setConfirmManagerChange(false); void saveUser(); }} />
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: closeInitialPasswordReset },
          { key: 'save', label: '保存并复制', disabled: userSaving, loading: userSaving, onClick: () => void saveInitialPassword(), variant: 'primary' }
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
            <span className="ds-value ds-value--muted">用户首次登录须修改密码，原初始密码随即失效。</span>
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
  const [roleSearch, setRoleSearch] = useState('');
  const [savedRoleAccess, setSavedRoleAccess] = useState<RolePermissionDraft>({ permissions: [], visiblePages: null });
  const [loadedRoleId, setLoadedRoleId] = useState('');
  const [roleAccessError, setRoleAccessError] = useState<string | null>(null);
  const [profileReload, setProfileReload] = useState(0);
  const [pendingRoleId, setPendingRoleId] = useState<string | null>(null);
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigation | null>(null);
  const [usersState, setUsersState] = useState<CoreRow[]>([]);
  const [rolesState, setRolesState] = useState<CoreRow[]>([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [rolesError, setRolesError] = useState<LoadErrorState>(null);
  const [permissionCatalog, setPermissionCatalog] = useState<PermissionDto[]>([]);
  const [roleTemplates, setRoleTemplates] = useState<RoleTemplateDto[]>([]);
  const [roleAccess, setRoleAccess] = useState<RolePermissionDraft>({ permissions: [], visiblePages: null });
  const [roleAccessLoading, setRoleAccessLoading] = useState(false);
  const [roleAccessSaving, setRoleAccessSaving] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState(() => new URLSearchParams(window.location.search).get('roleId') || 'sales_assistant');
  const [createRoleDrawerOpen, setCreateRoleDrawerOpen] = useState(false);
  const [roleDrawerMode, setRoleDrawerMode] = useState<'view' | 'edit' | null>(null);
  const [roleDeleteTarget, setRoleDeleteTarget] = useState<CoreRow | null>(null);
  const [roleActionMenu, setRoleActionMenu] = useState<RoleActionMenuState | null>(null);
  const roleActionMenuTriggerRef = useRef<HTMLElement | null>(null);
  const [newRoleForm, setNewRoleForm] = useState({ role: '运营主管', code: 'OPS' });
  const [roleForm, setRoleForm] = useState({ role: '', code: '', status: '启用' });
  const roleRuntimeUser = getRuntimeUser();
  const selectedRole = rolesState.find((row) => String(row.id) === selectedRoleId);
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
  const selectedRoleName = String(selectedRole?.role ?? '');
  const selectedRoleDisplayName = displayRoleLabel(selectedRoleName);
  const selectedRoleUsers = usersState.filter((row) => String(row.roleId ?? '') === selectedRoleId);
  const roleRowsWithUserCount: CoreRow[] = rolesState.map((row) => ({
    ...row,
    users: usersState.filter((user) => String(user.roleId ?? '') === String(row.id)).length
  }));
  const visibleRoleRows = roleRowsWithUserCount.filter((row) =>
    `${displayRoleLabel(row.role)} ${String(row.code ?? '')}`.toLocaleLowerCase().includes(roleSearch.trim().toLocaleLowerCase())
  );
  const roleChoiceLabel = (row: CoreRow) => {
    const label = displayRoleLabel(row.role);
    return rolesState.filter((item) => displayRoleLabel(item.role) === label).length > 1
      ? `${label} · ${String(row.code || row.id)}` : label;
  };
  const roleAccessReady = loadedRoleId === selectedRoleId && !roleAccessLoading && !roleAccessError;
  const roleAccessDirty = roleAccessReady && (
    serializePermissions(roleAccess.permissions) !== serializePermissions(savedRoleAccess.permissions) ||
    JSON.stringify(roleAccess.visiblePages === null ? null : [...roleAccess.visiblePages].sort()) !==
      JSON.stringify(savedRoleAccess.visiblePages === null ? null : [...savedRoleAccess.visiblePages].sort())
  );
  const roleAccessReadonly = !canManageSelectedRole || isEditingOwnRole;
  const roleAccessReadonlyReason = isImmutableSystemRole ? '内置系统管理员权限固定，仅可查看。'
    : isEditingOwnRole ? '不能修改当前操作者自身角色的权限。'
      : !canManageRoles ? '当前账号只有查看权限。'
        : !canManageSelectedRole ? '此角色超出当前账号的授权上限，仅可查看。' : null;
  useUnsavedChangesWarning(roleAccessDirty);
  useNavigationGuard(roleAccessDirty || roleAccessSaving, setPendingNavigation);
  useEffect(() => {
    if (pendingNavigation && roleAccessReady && !roleAccessDirty && !roleAccessSaving) {
      pendingNavigation.proceed();
      setPendingNavigation(null);
    }
  }, [pendingNavigation, roleAccessReady, roleAccessDirty, roleAccessSaving]);

  const reloadRoleManagementData = useCallback(async () => {
    setRolesLoading(true);
    setRolesError(null);
    try {
      const [usersResponse, rolesResponse, permissionsResponse, templatesResponse] = await Promise.all([
        listAccountUsers(),
        listAccountRoles(),
        listPermissions(),
        listRoleTemplates()
      ]);
      setUsersState(accountUsersToRows(usersResponse.data));
      setRolesState(accountRolesToRows(rolesResponse.data));
      setPermissionCatalog(permissionsResponse.data.map((permission) => typeof permission === 'string'
        ? { id: permission, label: permission, description: '', pages: [], dependencies: [] } : permission));
      setRoleTemplates(templatesResponse.data);
      setSelectedRoleId((current) => rolesResponse.data.some((role) => role.id === current) ? current : (rolesResponse.data[0]?.id ?? ''));
    } catch {
      setUsersState([]);
      setRolesState([]);
      setPermissionCatalog([]);
      setRoleTemplates([]);
      setRolesError({ message: '角色列表暂时无法加载，请稍后重试。', code: 'ACCOUNT_ROLES_LOAD_FAILED' });
    } finally {
      setRolesLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadRoleManagementData();
  }, [reloadRoleManagementData]);

  useEffect(() => {
    if (rolesLoading || rolesError || !selectedRoleId) return;
    let cancelled = false;
    setRoleAccessLoading(true);
    setRoleAccessError(null);
    setLoadedRoleId('');
    void getRoleAccessProfile(selectedRoleId).then((response) => {
      if (cancelled) return;
      const access = { permissions: response.data.role.permissions ?? [], visiblePages: response.data.role.visiblePages ?? null };
      setRoleAccess(access);
      setSavedRoleAccess(access);
      setLoadedRoleId(selectedRoleId);
    }).catch((error: unknown) => {
      if (!cancelled) setRoleAccessError(getApiErrorMessage(error, '权限加载失败，请重试。'));
    }).finally(() => {
      if (!cancelled) setRoleAccessLoading(false);
    });
    return () => { cancelled = true; };
  }, [selectedRoleId, rolesLoading, rolesError, profileReload]);

  function selectRole(roleId: string) {
    if (roleAccessSaving || roleId === selectedRoleId) return;
    if (roleAccessDirty) {
      setPendingRoleId(roleId);
      return;
    }
    setSelectedRoleId(roleId);
  }

  function openRoleActionMenu(row: CoreRow, event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    roleActionMenuTriggerRef.current = event.currentTarget;
    setRoleActionMenu({ roleId: String(row.id) });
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
    setRoleDrawerMode(null);
    selectRole(String(row.id));
  }

  async function refreshCurrentUserAfterRoleWrite(roleId: string) {
    const runtimeUser = getRuntimeUser();
    if (runtimeUser?.roleId !== roleId) {
      return;
    }
    await refreshRuntimeSessionUser();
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

  async function saveRolePermissions() {
    if (!canManageSelectedRole || isEditingOwnRole) {
      setMessage(isEditingOwnRole ? '不能修改当前操作者自身角色的权限。' : canManageRoles ? '该角色超出当前账号授权上限。' : '当前账号没有角色维护权限。');
      return;
    }
    if (!selectedRole) {
      return;
    }
    if (roleAccessSaving || !roleAccessReady || !roleAccessDirty) return;
    setRoleAccessSaving(true);
    try {
      const response = await updateAccountRole(selectedRoleId, { permissions: roleAccess.permissions, visiblePages: roleAccess.visiblePages });
      const updatedRole = accountRolesToRows([response.data])[0];
      if (updatedRole) {
        setRolesState((rows) => rows.map((row) => (String(row.id) === selectedRoleId ? { ...row, ...updatedRole } : row)));
      }
      await refreshCurrentUserAfterRoleWrite(selectedRoleId);
      const access = { permissions: response.data.permissions ?? [], visiblePages: response.data.visiblePages ?? null };
      setRoleAccess(access);
      setSavedRoleAccess(access);
      setMessage(`${selectedRoleName} 的权限已保存`);
    } catch (error) {
      setMessage(getApiErrorMessage(error, `${selectedRoleName} 的权限保存失败，请检查登录状态和权限。`));
    } finally {
      setRoleAccessSaving(false);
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
    } catch {
      setMessage(`${roleName} 删除失败，请检查后重试。`);
    }
  }

  return (
    <PageFrame route={route} workspace>
      <OperationNotification message={message} tone={feedbackToneForText(message ?? '')} />
      {rolesError ? (
        <ErrorState description="角色列表暂时无法加载，请稍后重试。" errorCode={rolesError.code} onRetry={() => void reloadRoleManagementData()} />
      ) : (
        <div className="core-page__role-workspace">
          <aside className="core-page__role-sidebar" aria-label="角色列表">
            <div className="core-page__role-sidebar-heading">
              <h2>角色管理</h2>
              <Button aria-label="新增角色" title="新增角色" leadingIcon={<Icons.CirclePlus size={18} />} variant="ghost"
                disabled={!canManageRoles || rolesLoading || roleAccessSaving || roleAccessDirty}
                onClick={() => setCreateRoleDrawerOpen(true)} />
            </div>
            <Input aria-label="搜索角色" placeholder="搜索角色" value={roleSearch} onChange={(event) => setRoleSearch(event.target.value)} />
            <div className="core-page__role-mobile-picker">
              <Select ariaLabel="当前角色" value={selectedRoleId} onValueChange={selectRole}
                disabled={rolesLoading || roleAccessSaving}
                options={rolesState.map((row) => ({ value: String(row.id), label: roleChoiceLabel(row) }))} />
            </div>
            <nav className="core-page__role-list ds-scrollarea" aria-label="选择角色">
              {rolesLoading ? <LoadingState label="正在加载角色" /> : visibleRoleRows.map((row) => (
                <Button key={String(row.id)} variant="ghost" className="core-page__role-choice"
                  aria-label={roleChoiceLabel(row)}
                  aria-pressed={String(row.id) === selectedRoleId} disabled={roleAccessSaving}
                  onClick={() => selectRole(String(row.id))}>
                  <span className="core-page__role-choice-label">{roleChoiceLabel(row)}<small aria-hidden="true">{String(row.users)} 人</small></span>
                  {row.status !== '启用' && <small>已停用</small>}
                </Button>
              ))}
              {!rolesLoading && visibleRoleRows.length === 0 && <EmptyState title={rolesState.length ? '未找到角色' : '暂无角色'}
                action={roleSearch ? { label: '清空搜索', onClick: () => setRoleSearch('') } : undefined} />}
            </nav>
          </aside>
          <section className="core-page__role-editor" aria-label="角色权限设置">
            <header className="core-page__role-editor-heading">
              <div>
                <h1>{selectedRoleDisplayName || '角色权限'}</h1>
              </div>
              {selectedRole && <Button aria-label={`打开 ${selectedRoleDisplayName} 操作选单`} leadingIcon={<Icons.MoreHorizontal size={18} />}
                disabled={roleAccessSaving || roleAccessDirty || roleAccessLoading}
                onClick={(event) => openRoleActionMenu(selectedRole, event)} variant="ghost">角色资料</Button>}
            </header>
            <div className="core-page__role-editor-content ds-scrollarea">
              {rolesLoading || (selectedRole && !roleAccessReady && !roleAccessError)
                ? <LoadingState label="正在加载角色权限" />
                : roleAccessError ? <ErrorState description={roleAccessError} onRetry={() => setProfileReload((value) => value + 1)} />
                  : selectedRole ? <>
                    {roleAccessReadonlyReason && <FeedbackNotice tone="info" title="仅可查看">{roleAccessReadonlyReason}</FeedbackNotice>}
                    <p>授权项、敏感字段和页面范围分别设置，保存后应用于此角色的 {selectedRoleUsers.length} 个用户。</p>
                    <RolePermissionsEditor key={selectedRoleId} permissions={permissionCatalog} templates={roleTemplates}
                      roleId={selectedRoleId} value={roleAccess} loading={roleAccessSaving} readonly={roleAccessReadonly}
                      canGrant={(permission) => canRuntimeUserGrantPermission(roleRuntimeUser, permission)}
                      onChange={setRoleAccess} />
                  </> : <EmptyState title="选择一个角色查看权限" />}
            </div>
            <footer className="core-page__role-editor-footer">
              <span role="status">{roleAccessSaving ? '正在保存权限…' : !roleAccessReady ? '权限尚未加载' : roleAccessDirty ? '有未保存的修改' : roleAccessReadonly ? '仅查看' : '所有修改已保存'}</span>
              <ActionGroup>
                <Button disabled={!roleAccessDirty || roleAccessSaving} onClick={() => setRoleAccess(savedRoleAccess)}>取消</Button>
                <Button variant="primary" loading={roleAccessSaving} loadingLabel="正在保存"
                  disabled={roleAccessReadonly || !roleAccessReady || !roleAccessDirty || roleAccessSaving}
                  onClick={() => void saveRolePermissions()}>保存权限</Button>
              </ActionGroup>
            </footer>
          </section>
        </div>
      )}
      {roleActionMenu && roleActionMenuRow ? (
          <DropdownMenu
            anchorRef={roleActionMenuTriggerRef}
            ariaLabel={`${displayRoleLabel(roleActionMenuRow.role)} 操作选单`}
            className="core-page__row-action-menu"
            closeOnViewportChange
            onOpenChange={(open) => {
              if (!open) {
                closeRoleActionMenu({ restoreFocus: true });
              }
            }}
            open
            placement="bottom-end"
          >
              <button role="menuitem" type="button" onClick={() => runRoleMenuAction(() => openViewRole(roleActionMenuRow))}>
                <Icons.Eye aria-hidden="true" size={15} />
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
                    <Icons.ShieldCheck aria-hidden="true" size={15} />
                    {roleActionPermissionLabel}
                  </button>
                  <button disabled={!canManageRoleActionRow} role="menuitem" type="button" onClick={() => runRoleMenuAction(() => openEditRole(roleActionMenuRow))}>
                    <Icons.PencilLine aria-hidden="true" size={15} />
                    {isRoleActionImmutable ? '编辑角色（内置角色不可编辑）' : canManageRoleActionRow ? '编辑角色' : '编辑角色（超出授权上限）'}
                  </button>
                  <button className="core-page__row-action-menu-danger" disabled={!canManageRoleActionRow} role="menuitem" type="button" onClick={() => runRoleMenuAction(() => setRoleDeleteTarget(roleActionMenuRow))}>
                    <Icons.Trash2 aria-hidden="true" size={15} />
                    {isRoleActionImmutable ? '删除角色（内置角色不可删除）' : canManageRoleActionRow ? '删除角色' : '删除角色（超出授权上限）'}
                  </button>
                </>
              ) : null}
          </DropdownMenu>
        ) : null}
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
          <FormField label="角色名称">
            <Input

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
          </FormField>
          <FormField label="角色编码">
            <Input value={newRoleForm.code} onChange={(event) => setNewRoleForm((form) => ({ ...form, code: normalizeRoleCode(event.target.value) }))} />
          </FormField>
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
          <FormField label="角色名称">
            <Input value={displayRoleLabel(roleForm.role)} onChange={(event) => setRoleForm((form) => ({ ...form, role: event.target.value }))} />
          </FormField>
          <FormField label="角色编码">
            <Input value={roleForm.code} onChange={(event) => setRoleForm((form) => ({ ...form, code: normalizeRoleCode(event.target.value) }))} />
          </FormField>
          <FormField label="状态" hint={isEditingOwnRole ? <span className="ds-value ds-value--muted">当前角色不能修改自身；内置系统管理员角色不可修改或删除。</span> : null}>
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
          </FormField>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setRoleDrawerMode(null) },
          ...(canManageSelectedRole && !isEditingOwnRole
            ? [
                { key: 'permissions', label: '权限配置', onClick: () => selectedRole && void openRolePermissions(selectedRole) },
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
            <span className="ds-value ds-value--muted">业务权限</span>
            <strong>按页面配置</strong>
          </div>
          <div className="core-page__template-card">
            <span className="ds-value ds-value--muted">敏感字段</span>
            <strong>{selectedRole?.sensitiveProfit ? '允许' : '隐藏'}</strong>
            <span className="ds-value ds-value--muted">利润、成本等字段跟随角色权限控制。</span>
          </div>
        </div>
      </DetailDrawer>
      <ConfirmDialog
        open={pendingNavigation !== null} title="离开权限页？"
        description={pendingNavigation?.canCancel === false
          ? '当前历史记录无法恢复，未保存的权限修改仍保留在此页面。继续离开将放弃这些修改。'
          : '当前角色有未保存的权限修改，离开后将丢失。'}
        confirmText="放弃修改并离开"
        loading={roleAccessSaving}
        cancelDisabled={pendingNavigation?.canCancel === false}
        onCancel={() => { pendingNavigation?.cancel(); setPendingNavigation(null); }}
        onConfirm={() => { pendingNavigation?.proceed(); setPendingNavigation(null); }}
      />
      <ConfirmDialog
        open={pendingRoleId !== null} title="放弃未保存的权限修改？"
        description="切换角色后，当前角色未保存的修改将丢失。"
        confirmText="放弃修改并切换"
        onCancel={() => setPendingRoleId(null)}
        onConfirm={() => { if (pendingRoleId) setSelectedRoleId(pendingRoleId); setPendingRoleId(null); }}
      />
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
  { key: 'frontStore', label: '前台归属', meta: '平台 / 链接', hint: '与产品前台平台数据同源' },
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
  if (state.status === 'loading') {
    return <LoadingState label="负责人候选加载中" description="加载完成后可新增或保存店铺。" />;
  }
  const title = state.status === 'empty' ? '暂无可用店铺负责人' : '负责人候选加载失败';
  return (
    <FeedbackNotice
      className="core-page__visibility-impact"
      title={title}
      tone={state.status === 'error' ? 'error' : 'warning'}
    >
      <span>{shopOwnerOptionsBlockedMessage(state)}</span>
    </FeedbackNotice>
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
    <div className="core-page__management-editor ds-scrollarea">
      <SectionNav
        active={section}
        ariaLabel="店铺资料类型"
        className="core-page__catalog-nav"
        items={shopEditSections}
        onChange={onSectionChange}
        variant="detailed"
      />
      <div className="core-page__catalog-workspace">
        <section aria-label={`${selectedSection.label}编辑区`} className="core-page__catalog-editor">
          <div className="core-page__catalog-editor-header">
            <div>
              <strong>{mode === 'edit' ? '编辑店铺档案' : '新增店铺档案'}</strong>
              <span>保存编码会同步店铺报价、销售导入和店铺目录引用。</span>
            </div>
            <span className="ds-chip">{mode === 'edit' ? '编辑中' : '新增'}</span>
          </div>
          <ShopOwnerOptionsNotice state={ownerOptionsState} />
          {section === 'profile' ? (
            <div className="core-page__catalog-form">
              <FormField label="店铺编码">
                <Input value={form.shopCode} onChange={(event) => onFormChange((current) => ({ ...current, shopCode: event.target.value.toUpperCase() }))} />
              </FormField>
              <FormField label="店铺名称">
                <Input value={form.shop} onChange={(event) => onFormChange((current) => ({ ...current, shop: event.target.value }))} />
              </FormField>
              <FormField label="负责人">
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
              </FormField>
              <FormField label="店铺类型">
                <Select
                  ariaLabel="店铺类型"
                  disabled={!canManageShopSettlement}
                  onValueChange={(nextValue) => onFormChange((current) => ({ ...current, shopType: nextValue as PlatformShopType }))}
                  options={platformShopTypeOptions}
                  value={form.shopType}
                />
              </FormField>
              <FormField label="状态">
                <Select
                  ariaLabel="状态"
                  onValueChange={(nextValue) => onFormChange((current) => ({ ...current, status: nextValue }))}
                  options={[
                    { label: '启用', value: '启用' },
                    { label: '停用', value: '停用' }
                  ]}
                  value={form.status}
                />
              </FormField>
            </div>
          ) : null}
          {section === 'frontStore' ? (
            <div className="core-page__catalog-form">
              <FormField label="平台">
                <Input value={form.platform} onChange={(event) => onFormChange((current) => ({ ...current, platform: event.target.value }))} />
              </FormField>
              <FormField label="平台标识">
                <Input value={form.channel} onChange={(event) => onFormChange((current) => ({ ...current, channel: event.target.value }))} />
              </FormField>
              <FormField className="core-page__write-field--wide" label="前台店铺链接">
                <Input value={form.frontStoreUrl} onChange={(event) => onFormChange((current) => ({ ...current, frontStoreUrl: event.target.value }))} />
              </FormField>
            </div>
          ) : null}
          {section === 'sync' ? (
            <div className="core-page__catalog-form">
              <FormField label="数据导入设置">
                <Input value={form.importTemplate} onChange={(event) => onFormChange((current) => ({ ...current, importTemplate: event.target.value }))} />
              </FormField>
              <FormField label="报表口径">
                <Input value={form.salesReportScope} onChange={(event) => onFormChange((current) => ({ ...current, salesReportScope: event.target.value }))} />
              </FormField>
              <FormField label="结算主体">
                <Input value={form.settlementEntity} onChange={(event) => onFormChange((current) => ({ ...current, settlementEntity: event.target.value }))} />
              </FormField>
            </div>
          ) : null}
          <div className="core-page__catalog-actions">
            <Button variant="primary" disabled={!ownerOptionsReady} onClick={onSave} type="button">
              保存店铺档案
            </Button>
            {mode === 'edit' ? (
              <Button onClick={onCancelEdit} type="button">
                取消编辑
              </Button>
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
            emptyState={{ title: '暂无店铺目录', description: '新增店铺后会进入同一套前台平台数据源。' }}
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
  const [warehouseMappingOpen, setWarehouseMappingOpen] = useState(false);
  const canViewWarehouseMappings = hasAnyPermission(['sales.view', 'salesData.view', 'outbound.view', 'inventory.view', 'platformShop.manage', 'inventory.manage']);
  const canManageWarehouseMappings = hasAnyPermission(['platformShop.manage', 'inventory.manage']);
  const [message, setMessage] = useState<string | null>(null);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [trafficSort, setTrafficSort] = useState<SortState>({ field: 'month', direction: 'desc' });
  const [shopSort, setShopSort] = useState<SortState>({ field: 'createdAt', direction: 'asc' });
  const [shopsState, setShopsState] = useState<CoreRow[]>([]);
  const [selectedShopId, setSelectedShopId] = useState('');
  const [shopsLoading, setShopsLoading] = useState(true);
  const [shopsError, setShopsError] = useState<LoadErrorState>(null);
  const [shopAliases, setShopAliases] = useState<PlatformShopAliasRecord[]>([]);
  const [shopDrawerMode, setShopDrawerMode] = useState<'create' | 'view' | 'edit' | 'settlement' | null>(null);
  const [settlementShopType, setSettlementShopType] = useState<PlatformShopType>('unclassified');
  const [shopEditSection, setShopEditSection] = useState<ShopEditSection>('profile');
  const [shopDeleteTarget, setShopDeleteTarget] = useState<CoreRow | null>(null);
  const [shopActionMenu, setShopActionMenu] = useState<ShopActionMenuState | null>(null);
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
  const canViewShopList = hasAnyPermission(['sales.view', 'salesData.view', 'dealerPrice.manage', 'platformShop.manage', 'inventory.view', 'inventory.manage']);
  const canManageShopProfiles = usePermission('platformShop.manage');
  const canManageDealerPrices = usePermission('dealerPrice.manage');
  const canManageShopSettlement = canManageShopProfiles || canManageDealerPrices || getRuntimeUser()?.roleId === 'system_admin';
  const shopOwnerOptionsReady =
    canManageShopProfiles && shopOwnerOptionsState.status === 'ready' && shopOwnerOptions.length > 0;
  const selectableShops: CoreRow[] = sortedRows(
    filteredShops.map((row) => ({
      ...row,
      aliases: shopAliases
        .filter((alias) => alias.shopId === String(row.id) && alias.status !== '已归档' && alias.status !== 'archived')
        .map((alias) => alias.rawShopName)
        .join('、'),
      __selected: String(row.id) === selectedShopId
    })),
    shopSort
  );

  function openShopActionMenu(row: CoreRow, event: ReactKeyboardEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) {
    setSelectedShopId(String(row.id));
    shopActionMenuTriggerRef.current = event.currentTarget;
    setShopActionMenu({ shopId: String(row.id) });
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
      .catch(() => {
        if (!isMounted) {
          return;
        }
        setShopsState([]);
        setSelectedShopId('');
        setShopsError({ message: '店铺列表暂时无法加载，请稍后重试。', code: 'PLATFORM_SHOPS_LOAD_FAILED' });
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
      .then((aliasResponse) => {
        if (!isMounted) {
          return;
        }
        setShopAliases(aliasResponse.data);
      })
      .catch(() => undefined);
    return () => {
      isMounted = false;
    };
  }, [canViewShopList]);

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
      .catch(() => {
        if (requestActive) {
          const errorMessage = '店铺负责人暂时无法加载，暂不能新增或修改店铺，请稍后重试。';
          setShopOwnerOptions([]);
          setShopOwnerOptionsState({ status: 'error', message: errorMessage });
          setMessage(errorMessage);
        }
      });
    return () => {
      requestActive = false;
    };
  }, [canManageShopProfiles]);

  function openCreateShopDrawer() {
    if (!shopOwnerOptionsReady) {
      const errorMessage = shopOwnerOptionsBlockedMessage(shopOwnerOptionsState);
      setMessage(errorMessage);
      notification.error(errorMessage);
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
      notification.error(errorMessage);
      return;
    }
    const input = shopFormInput({
      ...newShopForm,
      owner: newShopForm.owner || (shopDrawerMode === 'create' ? defaultShopOwner : '')
    });
    if (input.skuMappings === null) {
      setMessage('历史货品映射数必须是有效数字，空字段不会按 0 保存');
      notification.error('历史货品映射数必须是有效数字，空字段不会按 0 保存');
      return;
    }
    if (!input.shop) {
      setMessage('店铺名称不能为空。');
      notification.error('店铺名称不能为空。');
      return;
    }
    if (!validPlatformShopCategory(input.category)) {
      setMessage('店铺类别必须是自营店铺或经销商店铺。');
      notification.error('店铺类别必须是自营店铺或经销商店铺。');
      return;
    }
    if (shopDrawerMode === 'edit') {
      try {
        const response = await updatePlatformShop(selectedShopId, platformShopWriteInput(input, canManageShopSettlement));
        await refreshPlatformShops(response.data.id);
        setShopDrawerMode(null);
        setMessage(`${input.shop} 的店铺资料已保存，相关前台引用会同步更新`);
        notification.success(`${input.shop} 的店铺资料已保存`);
      } catch {
        const errorMessage = `${input.shop} 的店铺资料保存失败，请检查后重试。`;
        setMessage(errorMessage);
        notification.error(errorMessage);
      }
      return;
    }
    try {
      const response = await createPlatformShop(platformShopWriteInput(input, canManageShopSettlement));
      await refreshPlatformShops(response.data.id);
      setShopDrawerMode(null);
      setMessage(`已新增店铺 ${response.data.shop}`);
      notification.success(`已新增店铺 ${response.data.shop}`);
    } catch {
      const errorMessage = '新增店铺失败，请检查后重试。';
      setMessage(errorMessage);
      notification.error(errorMessage);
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
      notification.success(`${response.data.shop} 的店铺类型已保存`);
    } catch {
      const errorMessage = '店铺类型保存失败，请检查后重试。';
      setMessage(errorMessage);
      notification.error(errorMessage);
    }
  }

  async function handleShopDeleted(shop: PlatformShopRecord) {
    setShopDeleteTarget(null);
    setShopDrawerMode(null);
    const hardDeleted = shop.deleteMode === 'hard_deleted';
    const successMessage = hardDeleted ? `已永久删除店铺 ${shop.shop}` : `已归档店铺 ${shop.shop}，不会被物理删除。`;
    setMessage(successMessage);
    notification.success(successMessage);
    try {
      await Promise.all([
        refreshPlatformShops(hardDeleted ? undefined : shop.id),
        refreshPlatformShopAliases()
      ]);
    } catch {
      setShopsError({ message: '操作已完成，但店铺列表刷新失败，请重试。', code: 'PLATFORM_SHOPS_REFRESH_FAILED' });
    }
  }

  return (
    <PageFrame description="在店铺列表中通过“仓库店铺匹配”，维护各仓库来源编码与系统店铺的对应关系。" route={route}>
      <OperationNotification message={message} tone={feedbackToneForText(message ?? '')} />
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
            <span className="ds-value ds-value--muted">用于销售导入和店铺报价归属。</span>
          </div>
        </div>
      </Section>
      <Section
        action={
          <div className="core-page__catalog-actions">
          {canViewWarehouseMappings ? <Button onClick={() => setWarehouseMappingOpen(true)} variant="secondary">仓库店铺匹配</Button> : null}
          <Button
            disabled={!canManageShopProfiles || !shopOwnerOptionsReady}
            disabledReason={!canManageShopProfiles ? writePermissionDisabledReason : undefined}
            onClick={openCreateShopDrawer}
            variant="primary"
          >
            新增店铺
          </Button>
          </div>
        }
        title="店铺列表"
      >
        {shopsError ? (
          <ErrorState description="店铺列表暂时无法加载，请稍后重试。" errorCode={shopsError.code} onRetry={() => void refreshPlatformShops().then(() => setShopsError(null)).catch(() => setShopsError({ message: '店铺列表暂时无法加载，请稍后重试。', code: 'PLATFORM_SHOPS_LOAD_FAILED' }))} />
        ) : !canViewShopList ? (
          <NoPermissionState description="当前角色不能查看店铺平台列表" />
        ) : (
          <DataTable<CoreRow>
            columns={[
              { key: 'shop', title: '店铺', sortable: true, width: 180 },
              { key: 'aliases', title: '其他匹配编码', sortable: true, width: 240 },
              { key: 'shopTypeLabel', title: '店铺类型', sortable: true, width: 120 },
              { key: 'platform', title: '平台', sortable: true, width: 132 },
              { key: 'shopCode', title: '主编码', sortable: true, width: 164 },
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
                      <Icons.MoreHorizontal aria-hidden="true" size={16} />
                    </button>
                  </div>
                )
              }
            ]}
            density="compact"
            emptyState={{ title: '暂无店铺平台' }}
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
      <ShopWarehouseMappingModal open={warehouseMappingOpen} onClose={() => setWarehouseMappingOpen(false)} canManage={canManageWarehouseMappings} />
      {shopActionMenu && shopActionMenuRow ? (
          <DropdownMenu
            anchorRef={shopActionMenuTriggerRef}
            ariaLabel={`${String(shopActionMenuRow.shop)} 操作选单`}
            className="core-page__row-action-menu"
            closeOnViewportChange
            onOpenChange={(open) => {
              if (!open) {
                closeShopActionMenu({ restoreFocus: true });
              }
            }}
            open
            placement="bottom-end"
          >
              <button role="menuitem" type="button" onClick={() => runShopMenuAction(() => openViewShopDrawer(shopActionMenuRow))}>
                <Icons.Eye aria-hidden="true" size={15} />
                查看店铺
              </button>
              {canManageShopProfiles ? (
                <>
                  <button role="menuitem" type="button" onClick={() => runShopMenuAction(() => openEditShopDrawer(shopActionMenuRow))}>
                    <Icons.PencilLine aria-hidden="true" size={15} />
                    编辑店铺
                  </button>
                  <button disabled role="menuitem" title="暂未开放" type="button">
                    {shopActionMenuRow.status === '启用' ? <Icons.Ban aria-hidden="true" size={15} /> : <Icons.CheckCircle2 aria-hidden="true" size={15} />}
                    {shopActionMenuRow.status === '启用' ? '停用店铺（暂未开放）' : '启用店铺（暂未开放）'}
                  </button>
                  <button
                    className="core-page__row-action-menu-danger"
                    role="menuitem"
                    title="删除店铺"
                    type="button"
                    onClick={() => {
                      closeShopActionMenu({ restoreFocus: true });
                      setShopDeleteTarget(shopActionMenuRow);
                    }}
                  >
                    <Icons.Trash2 aria-hidden="true" size={15} />
                    删除店铺
                  </button>
                </>
              ) : null}
              {!canManageShopProfiles && canManageShopSettlement ? (
                <button role="menuitem" type="button" onClick={() => runShopMenuAction(() => openSettlementShopDrawer(shopActionMenuRow))}>
                  <Icons.PencilLine aria-hidden="true" size={15} />
                  设置店铺类型
                </button>
              ) : null}
          </DropdownMenu>
        ) : null}
      <Section
        action={<Button aria-label="投流数据导入暂未开放" variant="primary" disabled title="投流数据导入暂未开放" type="button">投流数据导入</Button>}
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
        subtitle="店铺用于销售导入、历史货品映射和店铺报价归属"
        title={shopDrawerMode === 'edit' ? '编辑店铺' : '新增店铺'}
        width="xl"
        layout="workspace"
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
            <span className="ds-value ds-value--muted">用于销售导入、店铺报价和历史货品映射。</span>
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
          <FormField label="店铺类型">
            <Select
              ariaLabel="店铺类型"
              onValueChange={(nextValue) => setSettlementShopType(nextValue as PlatformShopType)}
              options={platformShopTypeOptions}
              value={settlementShopType}
            />
          </FormField>
          <div className="core-page__visibility-impact" role="note">
            <strong>结算口径</strong>
            <span>自营店铺读取仓库销售额字段；经销商店铺按店铺专属货品价目表结算；待确认类型不会进入正式销售入账。</span>
          </div>
        </div>
      </DetailDrawer>
      {shopDeleteTarget ? (
        <PlatformShopDeleteDialog
          key={String(shopDeleteTarget.id)}
          shop={{ id: String(shopDeleteTarget.id), shop: String(shopDeleteTarget.shop), status: String(shopDeleteTarget.status) }}
          onClose={() => setShopDeleteTarget(null)}
          onDeleted={(shop) => void handleShopDeleted(shop)}
        />
      ) : null}
    </PageFrame>
  );
}

function McpConfigurationPreview({ configuration }: { configuration: string }) {
  return (
    <FormField label="JSON 配置">
      <Textarea aria-label="MCP JSON 配置" className="ds-scrollarea" readOnly rows={12} value={configuration} />
    </FormField>
  );
}

export function ApiKeysPage({ route }: { route: RouteDefinition }) {
  const purpose = route.id === 'integration-ai-analysis' ? 'internal_ai' : 'external_api';
  const isInternalAi = purpose === 'internal_ai';
  const runtimeUser = getRuntimeUser();
  const callerName = runtimeUser?.name ?? '当前用户';
  const runtimeVisiblePages = runtimeUser?.visiblePages?.map((page) => page === 'integration.api-keys' ? 'integration.external-api' : page);
  const canSeeBothIntegrationPurposes = runtimeVisiblePages == null || (
    runtimeVisiblePages.includes('integration.ai-data-analysis') && runtimeVisiblePages.includes('integration.external-api')
  );
  const isGlobalAdminView = !isInternalAi && runtimeUser?.roleId === 'system_admin' && canSeeBothIntegrationPurposes;
  const defaultKeyName = isInternalAi ? 'AI 经营数据读取' : `${callerName} 的接入凭证`;
  const accessLabel = 'MCP';
  const setupTitle = `配置 ${accessLabel} 接入`;
  const canManageApiKeys = usePermission('api.manage') || runtimeUser?.roleId === 'system_admin';
  const canManageRoles = usePermission('role.manage') || runtimeUser?.roleId === 'system_admin';
  const [apiKeys, setApiKeys] = useState<IntegrationApiKeyRecord[]>([]);
  const [accessLogs, setAccessLogs] = useState<IntegrationApiAccessLog[]>([]);
  const [accessLogNextPage, setAccessLogNextPage] = useState<number | null>(null);
  const [accessLogSnapshot, setAccessLogSnapshot] = useState<string | null>(null);
  const [loadingMoreAccessLogs, setLoadingMoreAccessLogs] = useState(false);
  const [scopeOptions, setScopeOptions] = useState<IntegrationApiKeyScopeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [setupStep, setSetupStep] = useState(1);
  const [creating, setCreating] = useState(false);
  const [keyName, setKeyName] = useState(defaultKeyName);
  const [expiresInDays, setExpiresInDays] = useState(isInternalAi ? '90' : '365');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['sales.metrics.read', 'inventory.read', 'goods.sales.read']);
  const [createdKey, setCreatedKey] = useState<CreatedIntegrationApiKey | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<IntegrationApiKeyRecord | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<IntegrationApiKeyRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [scopeTarget, setScopeTarget] = useState<IntegrationApiKeyRecord | null>(null);
  const [savingScopes, setSavingScopes] = useState(false);
  const [secretTarget, setSecretTarget] = useState<IntegrationApiKeyRecord | null>(null);
  const [ownerSecret, setOwnerSecret] = useState('');
  const [secretVisible, setSecretVisible] = useState(false);
  const [secretLoading, setSecretLoading] = useState(false);
  const [secretError, setSecretError] = useState('');

  function closeOwnerSecret() {
    if (secretLoading) return;
    setSecretTarget(null);
    setOwnerSecret('');
    setSecretVisible(false);
    setSecretError('');
  }

  async function openOwnerSecret(apiKey: IntegrationApiKeyRecord) {
    setSecretTarget(apiKey);
    setOwnerSecret('');
    setSecretVisible(false);
    setSecretError('');
    if (!apiKey.secretAvailable) return;
    setSecretLoading(true);
    try {
      setOwnerSecret((await revealIntegrationApiKeySecret(apiKey.id)).secret);
    } catch (error) {
      setSecretError(getApiErrorMessage(error, '密钥读取失败，请重试。'));
    } finally {
      setSecretLoading(false);
    }
  }

  async function saveOwnerSecret() {
    if (!secretTarget || secretLoading) return;
    setSecretLoading(true);
    setSecretError('');
    try {
      await storeIntegrationApiKeySecret(secretTarget.id, ownerSecret.trim());
      setOwnerSecret(ownerSecret.trim());
      setSecretTarget({ ...secretTarget, secretAvailable: true });
      setApiKeys((current) => current.map((key) => key.id === secretTarget.id ? { ...key, secretAvailable: true } : key));
      setMessage('密钥已加密保存，之后可在这条凭证中查看。');
    } catch (error) {
      setSecretError(getApiErrorMessage(error, '密钥补存失败，请检查原文后重试。'));
    } finally {
      setSecretLoading(false);
    }
  }

  async function copyOwnerSecret(configuration: boolean) {
    if (!ownerSecret || !secretTarget?.secretAvailable || secretLoading) return;
    const value = configuration ? buildIntegrationMcpConfiguration({ endpoint: integrationMcpEndpoint(), secret: ownerSecret }) : ownerSecret;
    const copied = await writeClipboardText(value);
    setMessage(copied ? configuration ? '完整 MCP 配置已复制，包含密钥。' : '密钥已复制。' : '浏览器未允许复制，请显示密钥后手动复制。');
  }


  const formatIntegrationDate = useCallback((value: string | null | undefined, fallback = '从未调用') => {
    if (!value) return fallback;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).format(date);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [nextKeys, nextLogPage, nextScopeOptions] = await Promise.all([
        listIntegrationApiKeys(isGlobalAdminView ? undefined : purpose),
        listIntegrationApiAccessLogs(isGlobalAdminView ? undefined : purpose),
        listIntegrationApiKeyScopes()
      ]);
      setApiKeys(nextKeys);
      setAccessLogs(nextLogPage.rows);
      setAccessLogNextPage(nextLogPage.pagination.nextPage);
      setAccessLogSnapshot(nextLogPage.pagination.snapshot);
      setScopeOptions(nextScopeOptions);
    } catch (error) {
      setLoadError(getApiErrorMessage(error, '集成配置加载失败，请检查登录状态和权限。'));
    } finally {
      setLoading(false);
    }
  }, [isGlobalAdminView, purpose]);

  const loadMoreAccessLogs = useCallback(async () => {
    if (!accessLogNextPage || loadingMoreAccessLogs) return;
    setLoadingMoreAccessLogs(true);
    try {
      const nextLogPage = await listIntegrationApiAccessLogs(
        isGlobalAdminView ? undefined : purpose,
        accessLogNextPage,
        100,
        accessLogSnapshot
      );
      setAccessLogs((current) => [...current, ...nextLogPage.rows.filter((row) => !current.some((item) => item.id === row.id))]);
      setAccessLogNextPage(nextLogPage.pagination.nextPage);
    } catch (error) {
      setMessage(getApiErrorMessage(error, '更多访问记录加载失败，请稍后重试。'));
    } finally {
      setLoadingMoreAccessLogs(false);
    }
  }, [accessLogNextPage, accessLogSnapshot, isGlobalAdminView, loadingMoreAccessLogs, purpose]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const displayedApiKeys = useMemo(
    () => isGlobalAdminView ? apiKeys : apiKeys.filter((apiKey) => apiKey.purpose === purpose),
    [apiKeys, isGlobalAdminView, purpose]
  );
  const displayStatus = useCallback((apiKey: IntegrationApiKeyRecord) => {
    if (apiKey.status === 'revoked') return '已撤销';
    if (new Date(apiKey.expiresAt).getTime() <= Date.now()) return '已过期';
    return '启用';
  }, []);

  const displayApiKeyScopes = useCallback((scopes: string[]) => {
    if (scopes.length === 0) return '未授予可识别的数据权限';
    const labels = Object.fromEntries(scopeOptions.map((scope) => [scope.id, scope.label]));
    const allKnownReadScopes = scopes.every((scope) => scope in labels);
    const scopeLabels = scopes.map((scope) => labels[scope] ?? `未识别权限：${scope}`);
    return `${scopeLabels.join('、')}${allKnownReadScopes ? '（只读）' : ''}`;
  }, [scopeOptions]);

  const keyRows = useMemo<CoreRow[]>(() => displayedApiKeys.map((apiKey) => ({
    id: apiKey.id,
    name: apiKey.name,
    purpose: apiKey.purpose === 'internal_ai' ? '内部 AI' : '外部系统',
    keyPrefix: `${apiKey.keyPrefix}…`,
    scope: displayApiKeyScopes(apiKey.scopes),
    owner: apiKey.createdByName,
    createdAt: formatIntegrationDate(apiKey.createdAt, '—'),
    expiresAt: formatIntegrationDate(apiKey.expiresAt, '—'),
    lastUsedAt: formatIntegrationDate(apiKey.lastUsedAt),
    connection: apiKey.connectionStatus === 'connected' ? '已连接' : apiKey.connectionStatus === 'stale' ? '待升级' : '待验证',
    connectionAt: formatIntegrationDate(apiKey.lastBusinessCallAt ?? apiKey.lastCapabilitiesAt),
    status: displayStatus(apiKey)
  })), [displayedApiKeys, displayApiKeyScopes, displayStatus, formatIntegrationDate]);

  const accessLogRows = useMemo<CoreRow[]>(() => accessLogs.map((log) => ({
    id: log.id,
    at: formatIntegrationDate(log.at, '—'),
    keyName: log.keyName,
    keyPrefix: `${log.keyPrefix}…`,
    transport: log.path.endsWith('/external/v1/mcp') ? 'MCP' : '历史 HTTP API',
    endpoint: log.path.endsWith('/external/v1/mcp')
      ? String(log.requestQuery.mcpTool ?? log.requestQuery.mcpMethod ?? 'MCP 请求')
      : `${log.method} ${log.path}`,
    query: Object.keys(log.requestQuery).length > 0 ? JSON.stringify(log.requestQuery) : '—',
    contractVersion: log.clientContractVersion ?? '未声明',
    statusCode: log.statusCode,
    requestId: log.requestId ?? '—',
    status: log.statusCode < 400 ? '成功' : '失败'
  })), [accessLogs, formatIntegrationDate]);

  async function submitCreate() {
    if (!canManageApiKeys || creating) return;
    const pendingCopy = prearmClipboardWrite();
    setCreating(true);
    setMessage('');
    try {
      const apiKey = await createIntegrationApiKey({ name: keyName.trim(), expiresInDays: Number(expiresInDays), purpose, scopes: selectedScopes });
      const { secret, ...apiKeyRecord } = apiKey;
      setCreatedKey(apiKey);
      setCreateOpen(false);
      setApiKeys((current) => [apiKeyRecord, ...current]);
      const configuration = buildIntegrationMcpConfiguration({ endpoint: integrationMcpEndpoint(), secret });
      const copied = pendingCopy
        ? (await pendingCopy.complete(configuration)) || (await writeClipboardText(configuration))
        : await writeClipboardText(configuration);
      setMessage(copied
        ? '凭证已创建，完整 MCP 配置已复制，包含密钥。'
        : '凭证已创建；浏览器未允许自动复制，请点击“复制完整配置（含密钥）”。');
    } catch (error) {
      pendingCopy?.cancel();
      setMessage(getApiErrorMessage(error, 'API 密钥创建失败，请检查名称和权限。'));
    } finally {
      setCreating(false);
    }
  }

  async function confirmRevoke() {
    if (!revokeTarget || !canManageApiKeys || revoking) return;
    setRevoking(true);
    try {
      const revoked = await revokeIntegrationApiKey(revokeTarget.id);
      setApiKeys((current) => current.map((apiKey) => apiKey.id === revoked.id ? {
        ...revoked,
        connectionStatus: apiKey.connectionStatus,
        lastCapabilitiesAt: apiKey.lastCapabilitiesAt,
        lastBusinessCallAt: apiKey.lastBusinessCallAt
      } : apiKey));
      setMessage(`${revoked.name} 已撤销，后续调用会立即拒绝。`);
      setRevokeTarget(null);
    } catch (error) {
      setMessage(getApiErrorMessage(error, 'API 密钥撤销失败，请稍后重试。'));
    } finally {
      setRevoking(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || !canManageApiKeys || deleting) return;
    setDeleting(true);
    try {
      await deleteIntegrationApiKey(deleteTarget.id);
      setApiKeys((current) => current.filter((apiKey) => apiKey.id !== deleteTarget.id));
      setMessage(`${deleteTarget.name} 已从密钥列表删除；历史访问记录仍保留。`);
      setDeleteTarget(null);
    } catch (error) {
      setMessage(getApiErrorMessage(error, 'API 密钥删除失败，请稍后重试。'));
    } finally {
      setDeleting(false);
    }
  }

  async function saveScopeChanges() {
    if (!scopeTarget || !canManageApiKeys || savingScopes || selectedScopes.length === 0) return;
    setSavingScopes(true);
    setMessage('');
    try {
      const updated = await updateIntegrationApiKeyScopes(scopeTarget.id, selectedScopes);
      setApiKeys((current) => current.map((apiKey) => apiKey.id === updated.id ? {
        ...updated,
        connectionStatus: apiKey.connectionStatus,
        lastCapabilitiesAt: apiKey.lastCapabilitiesAt,
        lastBusinessCallAt: apiKey.lastBusinessCallAt
      } : apiKey));
      setMessage(`${updated.name} 的可读取数据已更新，后续请求立即按新权限执行。`);
      setScopeTarget(null);
    } catch (error) {
      setMessage(getApiErrorMessage(error, 'API 密钥权限更新失败，请检查所选数据模块。'));
    } finally {
      setSavingScopes(false);
    }
  }

  const [accessSetupOpen, setAccessSetupOpen] = useState(false);
  const [existingSecret, setExistingSecret] = useState('');
  const accessEndpoint = integrationMcpEndpoint();
  const accessConfiguration = buildIntegrationMcpConfiguration({ endpoint: accessEndpoint, secret: existingSecret.trim() });
  const createdConfiguration = createdKey
    ? buildIntegrationMcpConfiguration({ endpoint: accessEndpoint, secret: createdKey.secret })
    : '';

  function changeAccessSetupOpen(open: boolean) {
    setAccessSetupOpen(open);
    if (!open) setExistingSecret('');
  }

  async function copyAccessConfiguration() {
    const copied = await writeClipboardText(accessConfiguration);
    if (!copied) setAccessSetupOpen(true);
    setMessage(copied
      ? existingSecret.trim() ? '完整 MCP 配置已复制，包含密钥。' : 'MCP 配置模板已复制，请替换 <API_KEY>。'
      : '浏览器未允许复制，请手动选择并复制 JSON 配置。');
  }

  async function copyCreatedSecret() {
    if (!createdKey) return;
    const copied = await writeClipboardText(createdKey.secret);
    setMessage(copied ? '密钥已复制。' : '浏览器未允许复制，请手动选择密钥。');
  }

  async function copyCreatedConfiguration() {
    if (!createdKey) return;
    const copied = await writeClipboardText(createdConfiguration);
    setMessage(copied
      ? '完整 MCP 配置已复制，包含密钥。'
      : '浏览器未允许复制，请手动选择并复制 JSON 配置。');
  }

  function openSetup() {
    if (!canManageApiKeys) return;
    setSetupStep(1);
    setKeyName(defaultKeyName);
    setExpiresInDays(isInternalAi ? '90' : '365');
    setSelectedScopes(['sales.metrics.read', 'inventory.read'].filter((scope) => scopeOptions.some((option) => option.id === scope && option.grantable)));
    setCreateOpen(true);
  }

  function openScopeEditor(apiKey: IntegrationApiKeyRecord) {
    setScopeTarget(apiKey);
    setSelectedScopes(apiKey.scopes);
  }

  function toggleScope(scopeId: string, checked: boolean) {
    setSelectedScopes((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(scopeId);
        for (const requiredScope of scopeOptions.find((scope) => scope.id === scopeId)?.requiresScopes ?? []) {
          next.add(requiredScope);
        }
      } else {
        next.delete(scopeId);
        for (const dependent of scopeOptions.filter((scope) => (scope.requiresScopes ?? []).includes(scopeId))) {
          next.delete(dependent.id);
        }
      }
      return Array.from(next);
    });
  }

  function openRolePermissions() {
    window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/system/roles' } }));
  }

  const setupSteps = [
    { title: '确认数据范围', description: '按需授权出库日报、库存或其他数据。' },
    { title: '创建接入凭证', description: '设置名称与有效期，创建后可在自己的凭证中查看密钥。' },
    { title: '创建并复制', description: `生成含密钥的 ${accessLabel} 配置。` }
  ];

  return (
    <PageFrame
      route={route}
    >
      <OperationNotification message={message} tone={feedbackToneForText(message ?? '')} />
      {!canManageApiKeys ? (
        <div className="core-page__visibility-impact" role="note">
          <strong>当前账号只有查看权限</strong>
          <span>创建、撤销或删除凭证需要“外部数据接入—管理”权限。请让系统管理员在角色权限中授权。</span>
          {canManageRoles ? <Button onClick={openRolePermissions} variant="secondary">前往角色权限</Button> : null}
        </div>
      ) : null}
      <Section
        action={(
          <Button
            disabled={!canManageApiKeys || loading}
            disabledReason={!canManageApiKeys ? '需要“外部数据接入—管理”权限；系统管理员可直接配置。' : undefined}
            leadingIcon={isInternalAi ? <Icons.BrainCircuit aria-hidden size={16} /> : <Icons.Braces aria-hidden size={16} />}
            onClick={openSetup}
            variant="primary"
          >
            新建接入凭证
          </Button>
        )}
        title={setupTitle}
      >
        <p>通过 MCP 只读访问已授权的数据。添加以下地址并配置密钥即可接入，无需额外提示词。</p>
        <FormField label="MCP 地址" hint={<>Streamable HTTP · X-API-Key 认证</>}>
          <Input aria-label="MCP 地址" readOnly value={accessEndpoint} />
        </FormField>
        <div className="core-page__row-actions">
          <Button onClick={() => changeAccessSetupOpen(true)} leadingIcon={<Icons.Copy aria-hidden size={16} />} variant="secondary">复制接入配置</Button>
        </div>
      </Section>
      <Section
        title={isGlobalAdminView ? '全部接入凭证' : isInternalAi ? '内部 AI 凭证' : '外部系统凭证'}
      >
        {loadError ? (
          <ErrorState description={loadError} errorCode="INTEGRATION_API_KEYS_LOAD_FAILED" onRetry={() => void reload()} />
        ) : (
          <DataTable<CoreRow>
            columns={[
              { key: 'name', title: '名称', sortable: true, width: 160 },
              ...(isGlobalAdminView ? [{ key: 'purpose', title: '用途', sortable: true, width: 110 } as Column<CoreRow>] : []),
              { key: 'credential', title: '密钥', width: 100, render: (row) => {
                const key = displayedApiKeys.find((item) => item.id === row.id);
                return key && key.createdByUserId === runtimeUser?.id && row.status === '启用'
                  ? <Button disabled={runtimeUser?.impersonation?.active} onClick={() => void openOwnerSecret(key)} variant="ghost">查看密钥</Button>
                  : <span className="ds-value ds-value--muted">—</span>;
              } },
              { key: 'keyPrefix', title: '密钥标识', width: 180 },
              { key: 'scope', title: '可读取数据', width: 190 },
              { key: 'owner', title: '创建人', sortable: true, width: 120 },
              { key: 'expiresAt', title: '到期时间', sortable: true, width: 150 },
              { key: 'connection', title: '凭证验证', sortable: true, width: 110 },
              { key: 'connectionAt', title: '最近验证', sortable: true, width: 180 },
              { key: 'lastUsedAt', title: '最近调用', sortable: true, width: 150 },
              statusColumn,
              {
                key: 'action',
                frozen: 'right',
                reorderable: false,
                title: '操作',
                width: 150,
                render: (row) => {
                  const apiKey = displayedApiKeys.find((item) => item.id === row.id);
                  if (!apiKey) return <span className="ds-value ds-value--muted">—</span>;
                  return row.status === '启用' ? (
                    <div className="core-page__row-actions">
                      <Button disabled={!canManageApiKeys} leadingIcon={<Icons.PencilLine aria-hidden size={16} />} onClick={() => openScopeEditor(apiKey)} variant="ghost">权限</Button>
                      <Button disabled={!canManageApiKeys} onClick={() => setRevokeTarget(apiKey)} variant="ghost">撤销</Button>
                    </div>
                  ) : (
                    <Button disabled={!canManageApiKeys} leadingIcon={<Icons.Trash2 aria-hidden size={16} />} onClick={() => setDeleteTarget(apiKey)} variant="ghost">删除</Button>
                  );
                }
              }
            ]}
            defaultHiddenColumnKeys={['keyPrefix', 'owner', 'connectionAt']}
            density="compact"
            emptyState={{ title: isInternalAi ? '暂无内部 AI 凭证' : '暂无外部系统凭证', description: canManageApiKeys ? '点击“新建接入凭证”，选择需要读取的数据。' : '当前还没有可查看的凭证。' }}
            loading={loading}
            preferenceKey={`integration.api-keys.${isGlobalAdminView ? 'all' : purpose}`}
            rowKey="id"
            rowStatus={(row) => row.status === '启用' ? 'active' : 'archived'}
            rows={keyRows}
            toolbar={{ densityToggle: true, columnToggle: true }}
          />
        )}
      </Section>
      <Section
        action={(
          <div className="core-page__row-actions">
            <Button disabled={loading} onClick={() => void reload()} variant="secondary">刷新验证与访问记录</Button>
            {accessLogNextPage ? (
              <Button loading={loadingMoreAccessLogs} loadingLabel="正在加载" onClick={() => void loadMoreAccessLogs()} variant="secondary">加载更多</Button>
            ) : null}
          </div>
        )}
        title="最近访问"
      >
        <Disclosure title="连接与验证">
          <p>保存配置不代表连接成功。客户端读取能力说明后，通过工具参数确认版本并完成一次业务查询，凭证才显示已连接；无需动态修改请求头。历史 HTTP 调用记录仍保留。</p>
          <p>待验证：完成接入并查询数据。待升级：刷新工具目录后重新查询。已连接：曾通过服务端验证，最近验证时间见凭证列表。</p>
        <ol className="core-page__integration-steps" aria-label="连接验证步骤">
          <li className="core-page__integration-step"><span className="core-page__integration-step-index" aria-hidden>1</span><span><strong>在调用端配置</strong><small>按接入说明填写地址，并从安全凭证库注入 API Key。</small></span></li>
          <li className="core-page__integration-step"><span className="core-page__integration-step-index" aria-hidden>2</span><span><strong>发现并查询</strong><small>刷新工具目录并读取能力说明，回传契约版本后完成一次已授权查询；检查工具结果，不能只看 HTTP 200。</small></span></li>
          <li className="core-page__integration-step"><span className="core-page__integration-step-index" aria-hidden>3</span><span><strong>核对访问记录</strong><small>检查下方调用方式、工具或接口及结果；待升级时刷新能力说明后重试。</small></span></li>
        </ol>
        </Disclosure>
        <DataTable<CoreRow>
          columns={[
            { key: 'at', title: '时间', sortable: true, width: 180 },
            { key: 'keyName', title: '密钥', sortable: true, width: 200 },
            { key: 'keyPrefix', title: '标识', width: 170 },
            { key: 'transport', title: '调用方式', width: 110 },
            { key: 'endpoint', title: '工具 / 接口', width: 280 },
            { key: 'query', title: '脱敏查询', width: 260 },
            { key: 'contractVersion', title: '客户端契约', width: 160 },
            { key: 'statusCode', title: '结果码', type: 'quantity', width: 90 },
            { key: 'requestId', title: '请求编号', width: 220 },
            { key: 'status', title: '状态', width: 112, render: (row) => <StatusBadge label={String(row.status)} status={row.status === '成功' ? 'success' : 'danger'} size="sm" /> }
          ]}
          defaultHiddenColumnKeys={['keyPrefix', 'query', 'contractVersion', 'statusCode', 'requestId']}
          density="compact"
          emptyState={{ title: '暂无访问记录', description: '外部工具首次调用成功或被密钥权限拒绝后，会在这里留下记录。' }}
          loading={loading}
          preferenceKey={`integration.api-access-logs.${purpose}`}
          rowKey="id"
          rowStatus={(row) => row.status === '成功' ? 'active' : 'danger'}
          rows={accessLogRows}
          toolbar={{ densityToggle: true, columnToggle: true }}
        />
      </Section>
      <Modal
        closeOnBackdrop={!creating}
        closeOnEscape={!creating}
        ariaDescribedBy={`mcp-${purpose}-create-description`}
        onOpenChange={(open) => !creating && setCreateOpen(open)}
        open={createOpen}
        size="lg"
        title={setupTitle}
      >
        <div className="core-page__modal-shell core-page__integration-modal-shell">
          <div className="core-page__modal-body ds-scrollarea">
            <div className="core-page__modal-header">
              <h2>{setupTitle}</h2>
              <p id={`mcp-${purpose}-create-description`}>第 {setupStep} 步，共 3 步 · {setupSteps[setupStep - 1]?.title}</p>
            </div>
            <ol className="core-page__integration-progress" aria-label="当前配置进度">
              {setupSteps.map((step, index) => (
                <li aria-current={setupStep === index + 1 ? 'step' : undefined} data-complete={setupStep > index + 1} key={step.title}>
                  <span>{index + 1}</span><small>{step.title}</small>
                </li>
              ))}
            </ol>
            {setupStep === 1 ? (
              <div className="core-page__integration-review">
                <FeedbackNotice tone="info">该接入固定为只读，不会创建、修改或删除 Cogentia 业务数据。</FeedbackNotice>
                <IntegrationScopePicker scopes={scopeOptions} selected={selectedScopes} onToggle={toggleScope} idPrefix="integration-create-scope" />
              </div>
            ) : null}
            {setupStep === 2 ? (
              <div className="core-page__write-grid">
                <FormField htmlFor="integration-key-name" label={isInternalAi ? 'AI 工具名称' : '凭证名称'}>
                  <Input
                    id="integration-key-name"
                    aria-label={isInternalAi ? 'AI 工具名称' : '凭证名称'}
                    autoFocus

                    maxLength={80}
                    onChange={(event) => setKeyName(event.target.value)}
                    value={keyName}
                  />
                </FormField>
                <FormField label="有效期" hint={<>{isInternalAi ? '内部 AI 默认 90 天；确认仍在使用后再轮换续期。' : 'MCP 接入凭证默认一年。'}每个用户最多同时保留 3 个有效 API 密钥。</>}>
                  <Select
                    ariaLabel="密钥有效期"
                    onValueChange={setExpiresInDays}
                    options={[
                      { label: '7 天', value: '7' },
                      { label: '30 天', value: '30' },
                      { label: '90 天', value: '90' },
                      { label: '365 天', value: '365' }
                    ]}
                    value={expiresInDays}
                  />
                </FormField>
              </div>
            ) : null}
            {setupStep === 3 ? (
              <div className="core-page__integration-review">
                <FeedbackNotice tone="warning">点击“创建并复制配置”后，会生成密钥并复制完整 MCP 配置；之后可在自己的凭证中查看密钥。</FeedbackNotice>
                <dl>
                  <div><dt>用途</dt><dd>{isInternalAi ? 'AI 数据分析（内部）' : '外部系统'}</dd></div>
                  <div><dt>接入方式</dt><dd>{accessLabel}</dd></div>
                  <div><dt>调用方</dt><dd>{callerName}</dd></div>
                  <div><dt>名称</dt><dd>{keyName.trim()}</dd></div>
                  <div><dt>有效期</dt><dd>{expiresInDays} 天</dd></div>
                </dl>
                <IntegrationScopeSummary scopes={scopeOptions.filter((scope) => selectedScopes.includes(scope.id))} />
              </div>
            ) : null}
          </div>
          <div className="core-page__modal-footer">
            <Button disabled={creating} onClick={() => setCreateOpen(false)} variant="secondary">取消</Button>
            {setupStep > 1 ? <Button disabled={creating} leadingIcon={<Icons.ChevronLeft aria-hidden size={16} />} onClick={() => setSetupStep((step) => step - 1)} variant="ghost">上一步</Button> : null}
            {setupStep < 3 ? (
              <Button
                disabled={(setupStep === 1 && selectedScopes.length === 0) || (setupStep === 2 && keyName.trim().length < 2)}
                onClick={() => setSetupStep((step) => step + 1)}
                trailingIcon={<Icons.ChevronRight aria-hidden size={16} />}
                variant="primary"
              >
                下一步
              </Button>
            ) : (
              <Button loading={creating} loadingLabel="正在创建" leadingIcon={<Icons.Copy aria-hidden size={16} />} onClick={() => void submitCreate()} variant="primary">创建并复制配置</Button>
            )}
          </div>
        </div>
      </Modal>
      <Modal
        closeOnBackdrop={!savingScopes}
        closeOnEscape={!savingScopes}
        ariaDescribedBy={`mcp-${purpose}-scope-description`}
        onOpenChange={(open) => !open && !savingScopes && setScopeTarget(null)}
        open={scopeTarget !== null}
        size="lg"
        title="修改可读取数据"
      >
        <div className="core-page__modal-shell core-page__integration-modal-shell">
          <div className="core-page__modal-body ds-scrollarea">
            <div className="core-page__modal-header">
              <h2>修改可读取数据</h2>
              <p id={`mcp-${purpose}-scope-description`}>{scopeTarget?.name ?? '该密钥'} · {scopeTarget?.keyPrefix ?? ''}…</p>
            </div>
            <FeedbackNotice tone="info">保存后无需重新生成密钥；服务器会从下一次请求开始按新权限执行。</FeedbackNotice>
            <IntegrationScopePicker scopes={scopeOptions} selected={selectedScopes} onToggle={toggleScope} idPrefix="integration-edit-scope" disabled={savingScopes} />
            {selectedScopes.length === 0 ? <FeedbackNotice tone="warning">至少保留一个数据模块；如需停止全部访问，请撤销密钥。</FeedbackNotice> : null}
          </div>
          <div className="core-page__modal-footer">
            <Button disabled={savingScopes} onClick={() => setScopeTarget(null)} variant="secondary">取消</Button>
            <Button disabled={selectedScopes.length === 0} loading={savingScopes} loadingLabel="正在保存" onClick={() => void saveScopeChanges()} variant="primary">保存权限</Button>
          </div>
        </div>
      </Modal>
      <Modal
        ariaDescribedBy={`mcp-${purpose}-instructions-description`}
        onOpenChange={changeAccessSetupOpen}
        open={accessSetupOpen}
        size="lg"
        title="MCP 接入配置"
      >
        <div className="core-page__modal-shell core-page__integration-modal-shell">
          <div className="core-page__modal-body ds-scrollarea">
            <div className="core-page__modal-header">
              <h2>MCP 接入配置</h2>
              <p id={`mcp-${purpose}-instructions-description`}>选择 Streamable HTTP，填写 MCP 地址，并在 X-API-Key 请求头中填入完整密钥，无需加 Bearer 前缀。</p>
            </div>
            <FormField label="已有密钥" hint={<>自己的凭证可从列表中查看密钥；也可粘贴密钥生成完整配置。</>}>
              <Input aria-label="已有密钥" autoComplete="off" type="password" onChange={(event) => setExistingSecret(event.target.value)} value={existingSecret} placeholder="粘贴已保存的密钥" />
            </FormField>
            <McpConfigurationPreview configuration={accessConfiguration} />
            <p>这是常见的 JSON 配置格式，配置字段以接入端要求为准。仅提供 Bearer Token 设置的接入端，也可使用 Authorization: Bearer &lt;密钥&gt;。</p>
            <p>{existingSecret.trim() ? '完整配置含密钥，请妥善保存，仅用于授权接入。' : '模板中的 <API_KEY> 需要替换为有效密钥。'}</p>
          </div>
          <div className="core-page__modal-footer">
            <Button onClick={() => changeAccessSetupOpen(false)} variant="secondary">关闭</Button>
            <Button leadingIcon={<Icons.Copy aria-hidden size={16} />} onClick={() => void copyAccessConfiguration()} variant="primary">{existingSecret.trim() ? '复制完整配置（含密钥）' : '复制配置模板'}</Button>
          </div>
        </div>
      </Modal>
      <Modal
        closeOnBackdrop={false}
        closeOnEscape={false}
        ariaDescribedBy={`mcp-${purpose}-created-description`}
        onOpenChange={(open) => !open && setCreatedKey(null)}
        open={createdKey !== null}
        size="lg"
        title="接入凭证已创建"
      >
        <div className="core-page__modal-shell core-page__integration-modal-shell">
          <div className="core-page__modal-body ds-scrollarea">
            <div className="core-page__modal-header">
              <h2>接入凭证已创建</h2>
              <p id={`mcp-${purpose}-created-description`}>复制完整配置，即可一并保存 MCP 地址和密钥。</p>
            </div>
            <FeedbackNotice tone="warning">配置包含密钥，请仅用于授权接入。关闭后可从自己的凭证列表再次查看。</FeedbackNotice>
            <FormField label="API 密钥">
              <Input aria-label="API 密钥" readOnly value={createdKey?.secret ?? ''} />
            </FormField>
            <McpConfigurationPreview configuration={createdConfiguration} />
            <p>传输方式为 Streamable HTTP。JSON 使用常见配置格式，字段以接入端要求为准。</p>
            <p>完成数据查询后，可刷新本页查看凭证验证与访问记录。</p>
          </div>
          <div className="core-page__modal-footer">
            <Button onClick={() => setCreatedKey(null)} variant="secondary">完成</Button>
            <Button leadingIcon={<Icons.Copy aria-hidden size={16} />} onClick={() => void copyCreatedSecret()} variant="secondary">仅复制密钥</Button>
            <Button leadingIcon={<Icons.Copy aria-hidden size={16} />} onClick={() => void copyCreatedConfiguration()} variant="primary">复制完整配置（含密钥）</Button>
          </div>
        </div>
      </Modal>
      <Modal
        open={secretTarget !== null}
        onOpenChange={(open) => !open && closeOwnerSecret()}
        closeOnBackdrop={!secretLoading}
        closeOnEscape={!secretLoading}
        size="lg"
        title="查看自己的 API 密钥"
        ariaDescribedBy={`mcp-${purpose}-owner-secret-description`}
      >
        <div className="core-page__modal-shell core-page__integration-modal-shell">
          <div className="core-page__modal-body ds-scrollarea">
            <div className="core-page__modal-header">
              <h2>查看自己的 API 密钥</h2>
              <p id={`mcp-${purpose}-owner-secret-description`}>{secretTarget?.name} · 完整密钥仅供本人查看，请妥善保管。</p>
            </div>
            {!secretTarget?.secretAvailable ? <FeedbackNotice tone="warning">这条旧凭证仅保存了密钥哈希，无法恢复原文。如果仍保留原密钥，可在这里补存；没有原文时需新建凭证，现有接入不会自动替换。</FeedbackNotice> : null}
            {secretError ? <FeedbackNotice tone="error" action={{ label: secretTarget?.secretAvailable ? '重试' : '重试补存', onClick: () => { if (secretLoading) return; if (secretTarget?.secretAvailable) void openOwnerSecret(secretTarget); else if (ownerSecret.trim()) void saveOwnerSecret(); } }}>{secretError}</FeedbackNotice> : null}
            <FormField label={secretTarget?.secretAvailable ? 'API 密钥' : '原密钥'}>
              {secretVisible ? <Input aria-label="本人 API 密钥" autoComplete="off" type="text"
                readOnly={secretTarget?.secretAvailable} disabled={secretLoading}
                value={ownerSecret} onChange={(event) => setOwnerSecret(event.target.value)} />
                : <Input aria-label="本人 API 密钥" autoComplete="off" type="password"
                  readOnly={secretTarget?.secretAvailable} disabled={secretLoading}
                  value={ownerSecret} onChange={(event) => setOwnerSecret(event.target.value)} />}

            </FormField>
            <Button disabled={secretLoading || !ownerSecret} onClick={() => setSecretVisible((visible) => !visible)} variant="ghost">{secretVisible ? '隐藏密钥' : '显示密钥'}</Button>
            {secretVisible && secretTarget?.secretAvailable && ownerSecret ? <McpConfigurationPreview configuration={buildIntegrationMcpConfiguration({ endpoint: accessEndpoint, secret: ownerSecret })} /> : null}
          </div>
          <div className="core-page__modal-footer">
            <Button disabled={secretLoading} onClick={closeOwnerSecret} variant="secondary">关闭</Button>
            {secretTarget?.secretAvailable ? <>
              <Button disabled={!ownerSecret || secretLoading} onClick={() => void copyOwnerSecret(false)} variant="secondary">仅复制密钥</Button>
              <Button disabled={!ownerSecret || secretLoading} onClick={() => void copyOwnerSecret(true)} variant="primary">复制完整配置（含密钥）</Button>
            </> : <Button disabled={!ownerSecret.trim()} loading={secretLoading} loadingLabel="正在保存" onClick={() => void saveOwnerSecret()} variant="primary">验证并补存密钥</Button>}
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        confirmText="确认撤销"
        description={`撤销后 ${revokeTarget?.name ?? '该密钥'} 的所有调用会立即失败，且无法恢复；需要继续接入时必须创建新密钥。`}
        loading={revoking}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => void confirmRevoke()}
        open={revokeTarget !== null}
        risk="danger"
        title="撤销 API 密钥"
      />
      <ConfirmDialog
        confirmText="确认删除"
        description={`删除后 ${deleteTarget?.name ?? '该密钥'} 将不再显示在密钥列表中，且无法恢复；历史访问记录仍会保留用于审计。`}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
        open={deleteTarget !== null}
        risk="danger"
        title="删除 API 密钥记录"
      />
    </PageFrame>
  );
}
