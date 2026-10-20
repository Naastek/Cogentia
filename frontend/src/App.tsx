import './app/AccountDialogs.css';
import { type FormEvent, type ReactNode, lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AuthenticatedShell } from './app/AuthenticatedShell';
import { stripAppBasePath, toAppHistoryPath, withAppBasePath } from './app/basePath';
import { appNavCenters, isLegacyRedirect, matchRoute, routeDefinitions, type RouteDefinition } from './app/routes';
import { Input,
  AppNavigationProvider,
  AppShell,
  Button,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  FormField,
  LoadingState,
  NoPermissionState,
  PageHeader,
  TablePreferenceProvider
} from '@ds';
import { resolveAccessDecision, type AccessDecision } from '@ds';
import {
  changePassword as changePasswordRequest,
  exitAuthenticatedUserSwitch,
  getAuthenticatedUser,
  getStoredAuthToken,
  login as loginRequest,
  logout as logoutRequest,
  restoreApiAuthToken,
  switchAuthenticatedUser
} from './api/services/auth';
import { LocalPreviewBar, LocalPreviewFrame } from './app/LocalPreviewBar';
import { isLocalPreviewEnabled, isManualPreviewLogin, listLocalPreviewAccounts, loginLocalPreview, navigatePreviewLogin, type LocalPreviewAccount } from './app/localPreview';
import { clearApiAuthToken, setApiAuthToken } from './api/client';
import { getApiErrorMessage } from './api/errorGuidance';
import { listAccountUsers, type AccountUserDto } from './api/services/users';
import { futureWritesReadOnlyMessage, getCapabilities } from './api/services/capabilities';
import type { CurrentUserDto } from './api/types';
import { zhCN } from './i18n/zhCN';
import { resolveRuntimePermissions, setRuntimeUser } from './lib/permission';
import { installAppNavigation, replaceAppHistory } from './lib/navigation/appNavigation';
import { tablePreferenceAdapter } from './app/tablePreferenceAdapter';
import { AiInsightsAssistant, AiInsightsProvider, type AiInsightsPageContext } from './business-components';

const AssessmentCenterPage = lazy(() => import('./features/assessment/AssessmentCenterPage').then((module) => ({ default: module.AssessmentCenterPage })));
const SupplyChainPage = lazy(() => import('./features/supply-chain/SupplyChainPage').then((module) => ({ default: module.SupplyChainPage })));
const FeishuIntegrationPage = lazy(() => import('./features/integration/FeishuIntegrationPage').then((module) => ({ default: module.FeishuIntegrationPage })));
const ApiKeysPage = lazy(() => import('./features/core/CorePages').then((module) => ({ default: module.ApiKeysPage })));
const CoreDashboardPage = lazy(() => import('./features/core/CorePages').then((module) => ({ default: module.DashboardPage })));
const MonthClosePage = lazy(() => import('./features/core/CorePages').then((module) => ({ default: module.MonthClosePage })));
const MyAccountPage = lazy(() => import('./features/core/CorePages').then((module) => ({ default: module.MyAccountPage })));
const PlatformBrandPage = lazy(() => import('./features/core/CorePages').then((module) => ({ default: module.PlatformBrandPage })));
const PerformanceCommissionPage = lazy(() => import('./features/core/CorePages').then((module) => ({ default: module.PerformanceCommissionPage })));
const RoleManagementPage = lazy(() => import('./features/core/CorePages').then((module) => ({ default: module.RoleManagementPage })));
const SkuChannelPage = lazy(() => import('./features/core/CorePages').then((module) => ({ default: module.SkuChannelPage })));
const UserListPage = lazy(() => import('./features/core/CorePages').then((module) => ({ default: module.UserListPage })));
const ProductDetailPage = lazy(() => import('./features/product/ProductDetailPage').then((module) => ({ default: module.ProductDetailPage })));
const ProductListPage = lazy(() => import('./features/product/ProductDetailPage').then((module) => ({ default: module.ProductListPage })));
const ProfitDashboardPage = lazy(() => import('./features/profit/ProfitDashboardPage').then((module) => ({ default: module.ProfitDashboardPage })));
const OutboundDashboardPage = lazy(() => import('./features/inventory/OutboundDashboardPage').then((module) => ({ default: module.OutboundDashboardPage })));
const OutboundImportConflictPage = lazy(() => import('./features/inventory/OutboundImportConflictPage').then((module) => ({ default: module.OutboundImportConflictPage })));
const OutboundMappingsPage = lazy(() => import('./features/inventory/OutboundMappingsPage').then((module) => ({ default: module.OutboundMappingsPage })));
const ChannelQuotePage = lazy(() => import('./features/sales-ops/ChannelQuotePage').then((module) => ({ default: module.ChannelQuotePage })));
const PriceCalendarPage = lazy(() => import('./features/price-calendar/PriceCalendarPage').then((module) => ({ default: module.PriceCalendarPage })));
const DataImportSettingsPage = lazy(() => import('./features/sales-ops/DataImportSettingsPage').then((module) => ({ default: module.DataImportSettingsPage })));
const SalesDataImportPage = lazy(() => import('./features/sales-ops/SalesDataImportPage').then((module) => ({ default: module.SalesDataImportPage })));
const SalesExceptionPage = lazy(() => import('./features/sales-ops/SalesExceptionPage').then((module) => ({ default: module.SalesExceptionPage })));
const SalesReconciliationPage = lazy(() => import('./features/sales-ops/SalesReconciliationPage').then((module) => ({ default: module.SalesReconciliationPage })));
const SalesAttributionPage = lazy(() => import('./features/sales-ops/SalesAttributionPage').then((module) => ({ default: module.SalesAttributionPage })));
const SalesMonthlyStatsPage = lazy(() => import('./features/sales-ops/SalesMonthlyStatsPage').then((module) => ({ default: module.SalesMonthlyStatsPage })));
const SalesMonthlyStatsImportPage = lazy(() => import('./features/sales-ops/SalesMonthlyStatsImportPage').then((module) => ({ default: module.SalesMonthlyStatsImportPage })));
const RefundWorkbenchPage = lazy(() => import('./features/sales-ops/RefundWorkbenchPage').then((module) => ({ default: module.RefundWorkbenchPage })));
const SystemAuditLogsPage = lazy(() => import('./features/system/SystemAuditLogsPage').then((module) => ({ default: module.SystemAuditLogsPage })));
const ContentManagementPage = lazy(() => import('./features/content/ContentManagementPage').then((module) => ({ default: module.ContentManagementPage })));

const appNavigationAdapter = {
  resolveHref: (path: string) => withAppBasePath(path) ?? path,
  navigate: (href: string) => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } })),
  breadcrumbs: () => {
    const path = currentPath();
    const sourcePath: unknown = window.history.state?.__cogentiaReturnPath;
    if (window.history.state?.__cogentiaReturnContext === true && typeof sourcePath === 'string' && sourcePath.startsWith('/')) {
      const source = new URL(sourcePath, window.location.origin);
      const current = matchRoute(path);
      if (source.origin === window.location.origin && stripAppBasePath(source.pathname) === '/sales/exceptions'
        && path !== '/sales/exceptions' && current && !isLegacyRedirect(current)) {
        return [{ label: '销售异常', href: `${source.pathname}${source.search}${source.hash}` }, { label: current.title }];
      }
    }
    const parents: Array<[RegExp, string]> = [
      [/^\/products\/[^/]+$/, '/products'], [/^\/sales-units\/[^/]+$/, '/goods'],
      [/^\/content\/videos\/[^/]+$/, '/content/videos'],
      [/^\/sales\/volume\/(mappings|import\/conflicts)$/, '/sales/volume'],
      [/^\/sales\/monthly-stats\/import$/, '/sales/monthly-stats'],
      [/^\/month-close\/[^/]+$/, '/month-close']
    ];
    const parentPath = parents.find(([pattern]) => pattern.test(path))?.[1];
    if (!parentPath) return [];
    const parent = routeDefinitions.find((route) => route.path === parentPath);
    const current = matchRoute(path);
    if (!parent || !current || isLegacyRedirect(current)) return [];
    const returnPath: unknown = window.history.state?.__cogentiaReturnPath;
    const href = typeof returnPath === 'string' && stripAppBasePath(returnPath.split('?')[0].split('#')[0]) === parentPath ? returnPath : parentPath;
    return [{ label: parent.title, href }, { label: current.title }];
  }
};

function currentPath() {
  return stripAppBasePath(window.location.pathname);
}

function currentMonthAnalysisRange() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const format = (value: Date) => new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  return { dateFrom: format(start), dateTo: format(now) };
}

const roleLandingPaths: Record<string, string> = {
  product_manager: '/products',
  ecommerce_manager: '/goods',
  sales: '/sales/volume',
  sales_assistant: '/sales/volume',
  marketing_manager: '/sales/quotes',
  supply_chain: '/inventory',
  supervisor: '/workbench',
  finance: '/month-close',
  system_admin: '/workbench'
};

function canUserAccessRoute(user: CurrentUserDto, route: RouteDefinition) {
  const routeCenter = appNavCenters.find((center) => center.id === route.centerId);
  return resolveAccessDecision(
    { ...route, allowedRoleIds: route.allowedRoleIds ?? routeCenter?.allowedRoleIds },
    {
      permissions: resolveRuntimePermissions(user),
      user,
      page: route
    }
  ).allowed;
}

function firstAccessiblePath(user: CurrentUserDto) {
  const preferredPath = roleLandingPaths[user.roleId];
  const candidates = [
    preferredPath,
    '/workbench',
    ...routeDefinitions.filter((route) => route.releaseStatus === 'released').map((route) => route.path)
  ].filter((path): path is string => Boolean(path));
  return candidates.find((path) => {
    const matched = matchRoute(path);
    return Boolean(matched && !isLegacyRedirect(matched) && canUserAccessRoute(user, matched));
  }) ?? '/account/me';
}

type SessionState =
  | { status: 'loading' }
  | { status: 'unauthenticated' }
  | { status: 'authenticated'; user: CurrentUserDto };

function syncRuntimeUser(session: SessionState) {
  if (session.status !== 'authenticated') {
    setRuntimeUser(undefined);
    return;
  }

  setRuntimeUser({
    id: session.user.id,
    roleId: session.user.roleId,
    name: session.user.name,
    label: session.user.roleLabel,
    permissions: session.user.permissions,
    visiblePages: session.user.visiblePages ?? null,
    canSwitchAccount: Boolean(session.user.canSwitchAccount && !session.user.impersonation?.active),
    impersonation: session.user.impersonation,
    source: 'real'
  });
}

function isAuthRejectedError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    ((error as { status?: unknown }).status === 401 || (error as { status?: unknown }).status === 403)
  );
}

function LoginPage({
  error,
  loading,
  onLogin
}: {
  error?: string;
  loading: boolean;
  onLogin: (loginAccount: string, password: string) => Promise<void>;
}) {
  const [loginAccount, setLoginAccount] = useState('');
  const [password, setPassword] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onLogin(loginAccount, password);
  }

  return (
    <main className="auth-page">
      <section className="auth-panel" aria-labelledby="login-title">
        <div className="auth-panel__header">
          <h1 id="login-title">登录 {zhCN.appName}</h1>
        </div>
        <form className="auth-form" onSubmit={submit}>
          <FormField label="登录账号">
            <Input autoComplete="username" name="loginAccount" onChange={(event) => setLoginAccount(event.target.value)} type="text" value={loginAccount} />
          </FormField>
          <FormField label="密码">
            <Input autoComplete="current-password" name="password" onChange={(event) => setPassword(event.target.value)} type="password" value={password} />
          </FormField>
          {error ? <FeedbackNotice tone="error">{error}</FeedbackNotice> : null}
          <Button loading={loading} loadingLabel="正在登录" type="submit" variant="primary">
            登录
          </Button>
        </form>
      </section>
    </main>
  );
}

function AuthLoadingPage() {
  return (
    <main className="auth-page">
      <section className="auth-panel">
        <LoadingState
          description="正在恢复安全会话并读取当前账号。"
          label="正在加载登录状态"
          skeleton={{ rows: 4, variant: 'detail' }}
        />
      </section>
    </main>
  );
}

function InitialPasswordResetDialog({
  user,
  onSave
}: {
  user: CurrentUserDto;
  onSave: (currentPassword: string, newPassword: string) => Promise<void>;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function savePassword() {
    if (newPassword.length < 8) {
      setError('新密码至少需要 8 位。');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致。');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(currentPassword, newPassword);
    } catch {
      setError('当前密码不正确，或新密码未保存成功。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <DetailDrawer
      footerActions={[
        {
          key: 'save',
          label: '保存新密码',
          loading: saving,
          loadingLabel: '正在保存',
          onClick: () => void savePassword(),
          variant: 'primary'
        }
      ]}
      onClose={() => undefined}
      open
      subtitle={`${user.name} / ${user.loginAccount ?? user.id}`}
      title="首次登录修改密码"
      width="md"
    >
      <div className="account-dialog__grid">
        <FormField label="当前密码">
          <Input autoComplete="current-password" onChange={(event) => setCurrentPassword(event.target.value)} type="password" value={currentPassword} />
        </FormField>
        <FormField label="新密码">
          <Input autoComplete="new-password" onChange={(event) => setNewPassword(event.target.value)} type="password" value={newPassword} />
        </FormField>
        <FormField label="确认新密码">
          <Input autoComplete="new-password" onChange={(event) => setConfirmPassword(event.target.value)} type="password" value={confirmPassword} />
        </FormField>
        {error ? <FeedbackNotice tone="error">{error}</FeedbackNotice> : null}
      </div>
    </DetailDrawer>
  );
}

function AccountSwitchDialog({
  currentUser,
  error,
  loading,
  onClose,
  onSwitch,
  open,
  switchingUserId,
  users
}: {
  currentUser: CurrentUserDto;
  error?: string;
  loading: boolean;
  onClose: () => void;
  onSwitch: (userId: string) => Promise<void>;
  open: boolean;
  switchingUserId?: string;
  users: AccountUserDto[];
}) {
  const visibleUsers = users.filter((user) => user.status === '启用');

  return (
    <DetailDrawer
      footerActions={[{ key: 'close', label: '关闭', onClick: onClose }]}
      loading={loading}
      onClose={onClose}
      open={open}
      subtitle="已登录状态下切换，不需要重新输入密码"
      title="切换账户"
      width="md"
    >
      <div className="account-dialog__grid">
        {error ? <FeedbackNotice tone="error">{error}</FeedbackNotice> : null}
        {visibleUsers.map((user) => {
          const passwordUnavailable = !user.passwordSet || Boolean(user.passwordResetRequired);
          const roleDisabled = Boolean(user.roleStatus && user.roleStatus !== '启用');
          const currentPermissionSet = new Set(currentUser.permissions);
          const exceedsPermissionCeiling = (user.permissions ?? []).some((permission) => !currentPermissionSet.has(permission));
          const disabled = passwordUnavailable || roleDisabled || exceedsPermissionCeiling;
          const isCurrent = user.id === currentUser.id;
          return (
            <div className="account-dialog__card" key={user.id}>
              <span className="ds-value ds-value--muted">{user.role}</span>
              <strong>{user.name}</strong>
              <span className="ds-value ds-value--muted">{user.loginAccount ?? user.email ?? user.id}</span>
              <div className="account-dialog__actions">
                <Button
                  disabled={disabled || isCurrent || switchingUserId === user.id}
                  loading={switchingUserId === user.id}
                  loadingLabel="正在切换"
                  onClick={() => void onSwitch(user.id)}
                >
                  {isCurrent ? '当前账户' : `切换到 ${user.name}`}
                </Button>
                {passwordUnavailable ? <span className="ds-value ds-value--muted">需先由本人完成初始密码修改</span> : null}
                {roleDisabled ? <span className="ds-value ds-value--muted">所属角色已停用</span> : null}
                {exceedsPermissionCeiling ? <span className="ds-value ds-value--muted">权限超出当前账号，不能切换</span> : null}
              </div>
            </div>
          );
        })}
        {visibleUsers.length === 0 && !loading ? <span className="ds-value ds-value--muted">暂无可切换账户。</span> : null}
      </div>
    </DetailDrawer>
  );
}

function PlaceholderPage({ route }: { route: RouteDefinition }) {
  return (
    <AppShell
      activeCenter={route.centerId}
      activePage={route.pageId}
      navModel={appNavCenters}
    >
      <PageHeader description={`${zhCN.appName}的预留路由，详细业务流程将在后续阶段补齐。`} title={route.title} />
      <EmptyState description="此中心的业务表格和可接入 API 页面将在后续阶段补齐。" title={`${route.title} 暂未开放`} />
    </AppShell>
  );
}

function PausedIntegrationPage({ route }: { route: RouteDefinition }) {
  function navigateToOutboundImport() {
    window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/sales/data-import' } }));
  }

  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters}>
      <PageHeader
        description="平台数据开放接入暂不作为当前业务流程使用，已保存的配置草稿和加密凭据会继续保留。"
        title="平台连接中心暂未开放"
      />
      <EmptyState
        action={{ label: '前往出库数据导入', onClick: navigateToOutboundImport }}
        description="当前销售额和销量统一以已确认的仓库出库数据为准；后续重新开放平台接入时，可继续使用已保存的配置。"
        title="请使用出库数据完成销售分析"
      />
    </AppShell>
  );
}

function FutureWriteUnavailablePage({ route }: { route: RouteDefinition }) {
  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters}>
      <PageHeader description="该页面依赖尚未正式开放的写接口。" title={route.title} />
      <EmptyState description={futureWritesReadOnlyMessage} title="当前仅支持只读查看" />
    </AppShell>
  );
}

function FutureWriteCapabilityLoadingPage({ route }: { route: RouteDefinition }) {
  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters}>
      <PageHeader description="正在确认当前页面是否可用。" title={route.title} />
      <LoadingState
        description="正在确认当前环境是否开放写入能力。"
        label={`正在加载${route.title}`}
        skeleton={{ rows: 4, variant: 'detail' }}
      />
    </AppShell>
  );
}

function FutureWriteCapabilityErrorPage({ route, onRetry }: { route: RouteDefinition; onRetry: () => void }) {
  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters}>
      <PageHeader description="无法确认当前环境是否开放写接口。" title={route.title} />
      <ErrorState
        description="暂时无法确认页面状态，请稍后重试。"
        errorCode="CAPABILITIES_LOAD_FAILED"
        onRetry={onRetry}
      />
    </AppShell>
  );
}

function NotFoundPage({ user }: { user: CurrentUserDto }) {
  return (
    <AppShell
      activeCenter="workbench"
      activePage="not-found"
      navModel={appNavCenters}
      permissions={resolveRuntimePermissions(user)}
      user={{ id: user.id, name: user.name, role: user.roleLabel, roleId: user.roleId, visiblePages: user.visiblePages ?? null }}
    >
      <PageHeader description="请从左侧导航进入已开放的业务页面。" title="页面不存在" />
      <EmptyState description="当前地址没有匹配到 Cogentia 的业务路由。" title="无法打开该页面" />
    </AppShell>
  );
}

function GuardedNoPermission({ access, route, user }: { access: AccessDecision; route: RouteDefinition; user: CurrentUserDto }) {
  function navigateHome() {
    window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/workbench' } }));
  }

  return (
    <AppShell
      activeCenter={route.centerId}
      activePage={route.pageId}
      navModel={appNavCenters}
      permissions={resolveRuntimePermissions(user)}
      user={{ id: user.id, name: user.name, role: user.roleLabel, roleId: user.roleId, visiblePages: user.visiblePages ?? null }}
    >
      <NoPermissionState
        actions={
          <Button variant="primary" onClick={navigateHome} type="button">
            返回工作台
          </Button>
        }
        description={access.message ?? '当前角色不能使用此功能'}
        requiredPermission={route.permission}
      />
    </AppShell>
  );
}

function AppContent() {
  const localPreviewEnabled = isLocalPreviewEnabled();
  // Keep login testing active for this document even when an authenticated
  // redirect or normal navigation removes the query string.
  const [manualPreviewLogin] = useState(isManualPreviewLogin);
  const localAutoLogin = localPreviewEnabled && !manualPreviewLogin;
  const [previewAccounts, setPreviewAccounts] = useState<LocalPreviewAccount[]>([]);
  const [previewAccountId, setPreviewAccountId] = useState<string>();
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string>();
  const [previewRetry, setPreviewRetry] = useState(0);
  const [session, setSession] = useState<SessionState>(() =>
    (localPreviewEnabled ? localAutoLogin : getStoredAuthToken() || typeof SharedWorker !== 'undefined')
      ? { status: 'loading' }
      : { status: 'unauthenticated' }
  );
  const [loginError, setLoginError] = useState<string | undefined>();
  const [loginLoading, setLoginLoading] = useState(false);
  const [switchDialogOpen, setSwitchDialogOpen] = useState(false);
  const [switchUsers, setSwitchUsers] = useState<AccountUserDto[]>([]);
  const [switchLoading, setSwitchLoading] = useState(false);
  const [switchError, setSwitchError] = useState<string | undefined>();
  const [switchingUserId, setSwitchingUserId] = useState<string | undefined>();
  const [capabilities, setCapabilities] = useState<{ futureWriteApis: boolean; integrationWrites: boolean; status: 'idle' | 'loading' | 'ready' | 'error' }>({
    futureWriteApis: false,
    integrationWrites: false,
    status: 'idle'
  });
  const [capabilityReloadToken, setCapabilityReloadToken] = useState(0);
  const [, setRouteVersion] = useState(0);
  const path = currentPath();
  const routeMatch = matchRoute(path);
  const legacyRedirect = isLegacyRedirect(routeMatch) ? routeMatch : null;
  const route: RouteDefinition | null = routeMatch && !isLegacyRedirect(routeMatch) ? routeMatch : null;
  const currentUser = session.status === 'authenticated' ? session.user : undefined;
  const canSwitchAccount = Boolean(currentUser?.canSwitchAccount && !currentUser.impersonation?.active);
  const currentUserPermissions = resolveRuntimePermissions(currentUser);
  const routeCenter = route ? appNavCenters.find((center) => center.id === route.centerId) : undefined;
  const routeAllowedRoleIds = route?.allowedRoleIds ?? routeCenter?.allowedRoleIds;
  const routeAccess = route
    ? resolveAccessDecision(
        { ...route, allowedRoleIds: routeAllowedRoleIds },
        {
          permissions: currentUserPermissions,
          user: currentUser,
          page: route
        }
      )
    : { allowed: true };
  const canAccessRoute = routeAccess.allowed;
  const productMatch = path.match(/^\/products\/([^/]+)$/);
  const salesUnitMatch = path.match(/^\/sales-units\/([^/]+)$/);
  const monthCloseMatch = path.match(/^\/month-close\/([^/]+)$/);
  const requiresFutureWriteCapability =
    route?.id === 'sales-data-import' ||
    route?.id === 'sales-exceptions' ||
    route?.id === 'sales-refunds' ||
    route?.id === 'sales-shops' ||
    route?.id === 'sales-quotes' ||
    route?.id === 'profit-dashboard' ||
    route?.id === 'month-close' ||
    route?.id === 'month-close-workspace' ||
    route?.id === 'performance';

  const redirectAfterAuthentication = useCallback((user: CurrentUserDto) => {
    const matched = matchRoute(currentPath());
    const landingPath = firstAccessiblePath(user);
    if (matched && !isLegacyRedirect(matched) && canUserAccessRoute(user, matched) && (matched.path !== '/workbench' || landingPath === '/workbench')) {
      return;
    }
    replaceAppHistory(toAppHistoryPath(landingPath));
    setRouteVersion((version) => version + 1);
  }, []);

  syncRuntimeUser(session);

  useEffect(() => {
    if (!localPreviewEnabled) return;
    const controller = new AbortController();
    setPreviewError(undefined);
    setPreviewLoading(true);
    async function initializePreview() {
      try {
        const config = await listLocalPreviewAccounts(controller.signal);
        if (controller.signal.aborted) return;
        setPreviewAccounts(config.accounts);
        if (localAutoLogin) {
          const response = await loginLocalPreview(config.defaultAccountId, controller.signal);
          if (controller.signal.aborted) return;
          await setApiAuthToken(response.data.token);
          if (controller.signal.aborted) return;
          setPreviewAccountId(config.defaultAccountId);
          redirectAfterAuthentication(response.data.user);
          setSession({ status: 'authenticated', user: response.data.user });
        }
      } catch {
        if (!controller.signal.aborted) {
          setPreviewError('本地验收入口暂时不可用，请重试或测试登录页。');
          if (localAutoLogin) setSession({ status: 'unauthenticated' });
        }
      } finally {
        if (!controller.signal.aborted) setPreviewLoading(false);
      }
    }
    void initializePreview();
    return () => controller.abort();
  }, [localAutoLogin, localPreviewEnabled, previewRetry, redirectAfterAuthentication]);

  async function handlePreviewSwitch(accountId: string) {
    if (previewLoading) return;
    setPreviewLoading(true);
    setPreviewError(undefined);
    try {
      const response = await loginLocalPreview(accountId);
      await setApiAuthToken(response.data.token);
      setPreviewAccountId(accountId);
      redirectAfterAuthentication(response.data.user);
      setSession({ status: 'authenticated', user: response.data.user });
      setSwitchDialogOpen(false);
    } catch {
      setPreviewError('角色切换失败，仍保留当前角色，请重试。');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function openPreviewLoginPage() {
    await logoutRequest().catch(() => undefined);
    navigatePreviewLogin(true);
  }

  useEffect(() => {
    if (session.status !== 'authenticated' || !requiresFutureWriteCapability) {
      setCapabilities((current) => (
        current.status !== 'idle' || current.futureWriteApis || current.integrationWrites
          ? { futureWriteApis: false, integrationWrites: false, status: 'idle' }
          : current
      ));
      return undefined;
    }

    let cancelled = false;
    setCapabilities({ futureWriteApis: false, integrationWrites: false, status: 'loading' });
    getCapabilities()
      .then((response) => {
        if (!cancelled) {
          setCapabilities({
            futureWriteApis: response.data.futureWriteApis === true,
            integrationWrites: response.data.integrationWrites === true,
            status: 'ready'
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCapabilities({ futureWriteApis: false, integrationWrites: false, status: 'error' });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [capabilityReloadToken, currentUser?.id, requiresFutureWriteCapability, session.status]);

  useEffect(() => {
    if (!legacyRedirect) {
      return;
    }
    if (stripAppBasePath(window.location.pathname) !== legacyRedirect.from) {
      return;
    }
    const preservedSearch = window.location.search ? (legacyRedirect.to.includes('?') ? `&${window.location.search.slice(1)}` : window.location.search) : '';
    replaceAppHistory(toAppHistoryPath(`${legacyRedirect.to}${preservedSearch}${window.location.hash}`));
    setRouteVersion((version) => version + 1);
  }, [legacyRedirect]);

  useEffect(() => installAppNavigation({
    onNavigate: () => setRouteVersion((version) => version + 1),
    resolvePath: toAppHistoryPath
  }), []);

  useEffect(() => {
    if (localPreviewEnabled) {
      if (!localAutoLogin) {
        void clearApiAuthToken();
        setSession({ status: 'unauthenticated' });
      }
      return;
    }
    if (!getStoredAuthToken() && typeof SharedWorker === 'undefined') {
      return;
    }

    let cancelled = false;
    async function restoreSession() {
      const authToken = await restoreApiAuthToken();
      if (cancelled) {
        return;
      }
      if (!authToken) {
        setSession({ status: 'unauthenticated' });
        return;
      }

      try {
        const response = await getAuthenticatedUser();
        if (!cancelled) {
          const landingPath = firstAccessiblePath(response.data);
          if (currentPath() === '/workbench' && landingPath !== '/workbench') {
            replaceAppHistory(toAppHistoryPath(landingPath));
            setRouteVersion((version) => version + 1);
          }
          setSession({ status: 'authenticated', user: response.data });
        }
      } catch (error: unknown) {
        const authRejected = isAuthRejectedError(error);
        if (authRejected && getStoredAuthToken() === authToken) {
          void clearApiAuthToken();
        }
        if (!cancelled) {
          setLoginError(authRejected ? getApiErrorMessage(error, '登录状态已失效，请重新登录') : undefined);
          setSession({ status: 'unauthenticated' });
        }
      }
    }

    void restoreSession();

    return () => {
      cancelled = true;
    };
  }, [localAutoLogin, localPreviewEnabled]);

  async function handleLogin(loginAccount: string, password: string) {
    setLoginLoading(true);
    setLoginError(undefined);
    try {
      const response = await loginRequest(loginAccount, password);
      setPreviewAccountId(undefined);
      redirectAfterAuthentication(response.data.user);
      setSession({ status: 'authenticated', user: response.data.user });
    } catch (error) {
      setLoginError(getApiErrorMessage(error, '登录账号或密码不正确，请重新输入。'));
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleInitialPasswordSave(currentPassword: string, newPassword: string) {
    const response = await changePasswordRequest(currentPassword, newPassword);
    setSession({ status: 'authenticated', user: response.data.user });
  }

  async function handleAccountSwitch(userId: string) {
    setSwitchingUserId(userId);
    setSwitchError(undefined);
    try {
      const response = await switchAuthenticatedUser(userId);
      setPreviewAccountId(undefined);
      redirectAfterAuthentication(response.data.user);
      setSession({ status: 'authenticated', user: response.data.user });
      setSwitchDialogOpen(false);
    } catch (error) {
      setSwitchError(getApiErrorMessage(error, '账户切换失败，请稍后重试。'));
    } finally {
      setSwitchingUserId(undefined);
    }
  }

  async function handleExitAccountSwitch() {
    const response = await exitAuthenticatedUserSwitch();
    setPreviewAccountId(undefined);
    setSwitchDialogOpen(false);
    redirectAfterAuthentication(response.data.user);
    setSession({ status: 'authenticated', user: response.data.user });
  }

  async function handleLogout() {
    try {
      await logoutRequest();
    } catch {
      // Local session still clears if the logout request is already rejected.
    }
    setSession({ status: 'unauthenticated' });
    if (localPreviewEnabled) navigatePreviewLogin(true);
  }

  useEffect(() => {
    function logoutFromShell() {
      void handleLogout();
    }

    window.addEventListener('rbos:logout', logoutFromShell);
    return () => {
      window.removeEventListener('rbos:logout', logoutFromShell);
    };
  });

  useEffect(() => {
    function openSwitchDialog() {
      setSwitchDialogOpen(true);
    }

    window.addEventListener('rbos:switch-account', openSwitchDialog);
    return () => {
      window.removeEventListener('rbos:switch-account', openSwitchDialog);
    };
  }, []);

  useEffect(() => {
    function updateAuthenticatedUser(event: Event) {
      const user = (event as CustomEvent<CurrentUserDto>).detail;
      if (!user) {
        return;
      }
      setSession({ status: 'authenticated', user });
    }

    window.addEventListener('rbos:auth-user-updated', updateAuthenticatedUser);
    return () => {
      window.removeEventListener('rbos:auth-user-updated', updateAuthenticatedUser);
    };
  }, []);

  useEffect(() => {
    if (!switchDialogOpen || !canSwitchAccount) {
      return;
    }
    let cancelled = false;
    setSwitchLoading(true);
    setSwitchError(undefined);
    listAccountUsers()
      .then((response) => {
        if (!cancelled) {
          setSwitchUsers(response.data);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSwitchError('账户列表加载失败，请检查权限或稍后重试。');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSwitchLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canSwitchAccount, switchDialogOpen]);

  if (session.status === 'loading') {
    return <AuthLoadingPage />;
  }

  if (legacyRedirect) {
    return <AuthLoadingPage />;
  }

  if (session.status !== 'authenticated') {
    if (localAutoLogin) {
      return <main><PageHeader title="本地验收" /><ErrorState description={previewError ?? '本地验收入口暂时不可用。'} onRetry={() => setPreviewRetry((value) => value + 1)} />
        <Button onClick={() => void openPreviewLoginPage()}>测试登录页</Button></main>;
    }
    return <>{localPreviewEnabled ? <Button onClick={() => navigatePreviewLogin(false)}>返回管理员预览</Button> : null}
      <LoginPage error={loginError} loading={loginLoading} onLogin={handleLogin} /></>;
  }

  function renderAuthenticatedPage(page: ReactNode) {
    if (!currentUser) {
      return <AuthLoadingPage />;
    }

    const dialogs = (
      <>
        {canSwitchAccount ? (
          <AccountSwitchDialog
            currentUser={currentUser}
            error={switchError}
            loading={switchLoading}
            onClose={() => setSwitchDialogOpen(false)}
            onSwitch={handleAccountSwitch}
            open={switchDialogOpen}
            switchingUserId={switchingUserId}
            users={switchUsers}
          />
        ) : null}
        {currentUser?.passwordResetRequired ? <InitialPasswordResetDialog user={currentUser} onSave={handleInitialPasswordSave} /> : null}
      </>
    );

    const canUseAiInsights = ['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']
      .some((permission) => currentUserPermissions.includes(permission));
    const aiContext: AiInsightsPageContext = {
      surface: route?.centerId === 'sales' ? 'sales' : 'workbench',
      filters: currentMonthAnalysisRange(),
      pageTitle: route?.title ?? '当前页面',
      pagePath: route?.path ?? path,
      contextLabel: '已识别当前页面；默认使用本月销售数据'
    };

    return (
      <AiInsightsProvider baseContext={aiContext}>
        <AuthenticatedShell key={currentUser.id} dialogs={dialogs} onExitImpersonation={() => void handleExitAccountSwitch()} user={currentUser}>
          <LocalPreviewFrame toolbar={localPreviewEnabled ? <LocalPreviewBar accounts={previewAccounts} currentAccountId={previewAccountId} currentRole={currentUser.roleLabel}
            loading={previewLoading} error={previewError} onSwitch={(id) => void handlePreviewSwitch(id)} onLoginPage={() => void openPreviewLoginPage()} /> : null}>
          <AppShell
            activeCenter={route?.centerId ?? 'workbench'}
            activePage={route?.pageId ?? 'not-found'}
            navModel={appNavCenters}
            permissions={currentUserPermissions}
            user={{ id: currentUser.id, name: currentUser.name, role: currentUser.roleLabel, roleId: currentUser.roleId, visiblePages: currentUser.visiblePages ?? null }}
          >
            <div className="ds-route-surface" data-route={route?.id ?? 'not-found'} key={path}>
              <Suspense fallback={<LoadingState label="正在加载页面" skeleton={{ rows: 4, variant: 'detail' }} />}>
                {page}
              </Suspense>
            </div>
            {canUseAiInsights ? <AiInsightsAssistant /> : null}
          </AppShell>
          </LocalPreviewFrame>
        </AuthenticatedShell>
      </AiInsightsProvider>
    );
  }

  if (route && !canAccessRoute && currentUser) {
    return renderAuthenticatedPage(<GuardedNoPermission access={routeAccess} route={route} user={currentUser} />);
  }

  if (route && requiresFutureWriteCapability && capabilities.status === 'loading') {
    return renderAuthenticatedPage(<FutureWriteCapabilityLoadingPage route={route} />);
  }

  if (route && requiresFutureWriteCapability && capabilities.status === 'error') {
    return renderAuthenticatedPage(
      <FutureWriteCapabilityErrorPage route={route} onRetry={() => setCapabilityReloadToken((value) => value + 1)} />
    );
  }

  if (route?.id === 'workbench') {
    return renderAuthenticatedPage(<CoreDashboardPage route={route} />);
  }

  if (route?.id === 'products') {
    return renderAuthenticatedPage(<ProductListPage />);
  }

  if (route?.id === 'goods') {
    return renderAuthenticatedPage(<SkuChannelPage route={route} />);
  }

  if (route?.id === 'sales-data-import') {
    return renderAuthenticatedPage(<SalesDataImportPage futureWriteApis={capabilities.status === 'ready' && capabilities.futureWriteApis} route={route} />);
  }

  if (route?.id === 'sales-exceptions') {
    return renderAuthenticatedPage(<SalesExceptionPage futureWriteApis={capabilities.status === 'ready' && capabilities.futureWriteApis} route={route} />);
  }

  if (route?.id === 'sales-reconciliation') {
    return renderAuthenticatedPage(<SalesReconciliationPage route={route} />);
  }

  if (route?.id === 'sales-refunds') {
    return renderAuthenticatedPage(<RefundWorkbenchPage futureWriteApis={capabilities.status === 'ready' && capabilities.futureWriteApis} route={route} />);
  }

  if (route?.id === 'sales-attribution') {
    return renderAuthenticatedPage(<SalesAttributionPage />);
  }

  if (route?.id === 'sales-monthly-stats') {
    return renderAuthenticatedPage(<SalesMonthlyStatsPage />);
  }

  if (route?.id === 'sales-monthly-stats-import') {
    return renderAuthenticatedPage(<SalesMonthlyStatsImportPage />);
  }

  if (route?.id === 'sales-quotes') {
    return renderAuthenticatedPage(<ChannelQuotePage futureWriteApis={capabilities.status === 'ready' && capabilities.futureWriteApis} />);
  }

  if (route?.id === 'price-calendar') {
    return renderAuthenticatedPage(<PriceCalendarPage />);
  }

  if (route?.id === 'profit-dashboard') {
    return renderAuthenticatedPage(<ProfitDashboardPage futureWriteApis={capabilities.status === 'ready' && capabilities.futureWriteApis} />);
  }

  if (productMatch) {
    return renderAuthenticatedPage(<ProductDetailPage productId={decodeURIComponent(productMatch[1])} />);
  }

  if (route?.id === 'sales-unit-detail') {
    return renderAuthenticatedPage(<SkuChannelPage route={route} initialSalesUnitId={decodeURIComponent(salesUnitMatch?.[1] ?? '')} />);
  }

  if (route?.id === 'inventory') {
    return renderAuthenticatedPage(<SupplyChainPage route={route} />);
  }

  if (route?.id === 'outbound-import-conflicts') {
    return renderAuthenticatedPage(<OutboundImportConflictPage route={route} />);
  }

  if (route?.id === 'outbound-mappings') {
    return renderAuthenticatedPage(<OutboundMappingsPage route={route} />);
  }

  if (route?.id === 'outbound-dashboard') {
    return renderAuthenticatedPage(<OutboundDashboardPage route={route} />);
  }

  if (
    route?.id === 'content-overview' ||
    route?.id === 'content-products' ||
    route?.id === 'content-videos' ||
    route?.id === 'content-accounts' ||
    route?.id === 'content-imports' ||
    route?.id === 'content-video-detail'
  ) {
    return renderAuthenticatedPage(<ContentManagementPage route={route} />);
  }

  if (route?.id === 'month-close' || route?.id === 'month-close-workspace') {
    if (!capabilities.futureWriteApis) {
      return renderAuthenticatedPage(<FutureWriteUnavailablePage route={route} />);
    }
    return renderAuthenticatedPage(<MonthClosePage route={route} initialSettlementMonth={decodeURIComponent(monthCloseMatch?.[1] ?? '')} />);
  }

  if (route?.id === 'performance') {
    if (!capabilities.futureWriteApis) {
      return renderAuthenticatedPage(<FutureWriteUnavailablePage route={route} />);
    }
    return renderAuthenticatedPage(<PerformanceCommissionPage route={route} />);
  }

  if (route?.id === 'system-roles') {
    return renderAuthenticatedPage(<RoleManagementPage route={route} />);
  }

  if (route?.id === 'my-account') {
    return renderAuthenticatedPage(<MyAccountPage route={route} user={session.user} onPasswordChange={handleInitialPasswordSave} />);
  }

  if (route?.id === 'system-users') {
    return renderAuthenticatedPage(<UserListPage route={route} />);
  }

  if (route?.id === 'system-audit-logs') {
    return renderAuthenticatedPage(<SystemAuditLogsPage route={route} />);
  }

  if (route?.id === 'sales-shops') {
    return renderAuthenticatedPage(<PlatformBrandPage futureWriteApis={capabilities.status === 'ready' && capabilities.futureWriteApis} route={route} />);
  }

  if (route?.id === 'assessment-documents') return renderAuthenticatedPage(<AssessmentCenterPage route={route} />);
  if (route?.id === 'integration-feishu') return renderAuthenticatedPage(<FeishuIntegrationPage route={route} />);

  if (route?.id === 'integration-connectors') {
    return renderAuthenticatedPage(<PausedIntegrationPage route={route} />);
  }

  if (route?.id === 'integration-ai-analysis' || route?.id === 'integration-external-api') {
    return renderAuthenticatedPage(<ApiKeysPage route={route} />);
  }

  if (route?.id === 'integration-import-templates') {
    return renderAuthenticatedPage(<DataImportSettingsPage route={route} />);
  }

  if (route) {
    return renderAuthenticatedPage(<PlaceholderPage route={route} />);
  }

  return renderAuthenticatedPage(<NotFoundPage user={session.user} />);
}

export function App() {
  return (
    <AppNavigationProvider adapter={appNavigationAdapter}>
      <TablePreferenceProvider adapter={tablePreferenceAdapter}>
        <AppContent />
      </TablePreferenceProvider>
    </AppNavigationProvider>
  );
}
