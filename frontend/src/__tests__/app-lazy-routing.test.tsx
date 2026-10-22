import { act, cleanup, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { App } from '../App';
import { routeDefinitions } from '../app/routes';
import { setApiAuthToken, clearApiAuthToken } from '../api/services/auth';
import { setRuntimeUser } from '../lib/permission';

const portalProbe = vi.hoisted(() => ({
  wait: null as Promise<void> | null,
  release: null as (() => void) | null,
}));
// Only the shell/loading test delays Portal; every other route uses the real implementation.
vi.mock('../design-system/overlays/Portal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../design-system/overlays/Portal')>();
  const { useEffect, useState } = await import('react');
  function DeferredPortal(props: Parameters<typeof actual.Portal>[0]) {
    const [ready, setReady] = useState(false);
    useEffect(() => {
      let active = true;
      void portalProbe.wait?.then(() => { if (active) setReady(true); });
      return () => { active = false; };
    }, []);
    return ready ? <actual.Portal {...props} /> : null;
  }
  return {
    ...actual,
    Portal: (props: Parameters<typeof actual.Portal>[0]) => portalProbe.wait
      ? <DeferredPortal {...props} />
      : <actual.Portal {...props} />,
  };
});

const loading = vi.hoisted(() => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  return { ready, release, loaded: vi.fn() };
});
vi.mock('../features/assessment/AssessmentCenterPage', async () => { await loading.ready; loading.loaded(); return {
  AssessmentCenterPage: () => <div data-testid="route-page">AssessmentCenterPage</div>,
}; });
vi.mock('../features/supply-chain/SupplyChainPage', () => ({
  SupplyChainPage: () => <div data-testid="route-page">SupplyChainPage</div>,
}));
vi.mock('../features/integration/FeishuIntegrationPage', () => ({
  FeishuIntegrationPage: () => <div data-testid="route-page">FeishuIntegrationPage</div>,
}));
vi.mock('../features/core/CorePages', () => ({
  ApiKeysPage: () => <div data-testid="route-page">ApiKeysPage</div>,
  DashboardPage: () => <div data-testid="route-page">DashboardPage</div>,
  MonthClosePage: () => <div data-testid="route-page">MonthClosePage</div>,
  MyAccountPage: () => <div data-testid="route-page">MyAccountPage</div>,
  PlatformBrandPage: () => <div data-testid="route-page">PlatformBrandPage</div>,
  PerformanceCommissionPage: () => <div data-testid="route-page">PerformanceCommissionPage</div>,
  RoleManagementPage: () => <div data-testid="route-page">RoleManagementPage</div>,
  SkuChannelPage: () => <div data-testid="route-page">SkuChannelPage</div>,
  UserListPage: () => <div data-testid="route-page">UserListPage</div>,
}));
vi.mock('../features/product/ProductDetailPage', () => ({
  ProductDetailPage: () => <div data-testid="route-page">ProductDetailPage</div>,
  ProductListPage: () => <div data-testid="route-page">ProductListPage</div>,
}));
vi.mock('../features/profit/ProfitDashboardPage', () => ({
  ProfitDashboardPage: () => <div data-testid="route-page">ProfitDashboardPage</div>,
}));
vi.mock('../features/inventory/OutboundDashboardPage', () => ({
  OutboundDashboardPage: () => <div data-testid="route-page">OutboundDashboardPage</div>,
}));
vi.mock('../features/inventory/OutboundImportConflictPage', () => ({
  OutboundImportConflictPage: () => <div data-testid="route-page">OutboundImportConflictPage</div>,
}));
vi.mock('../features/inventory/OutboundMappingsPage', () => ({
  OutboundMappingsPage: () => <div data-testid="route-page">OutboundMappingsPage</div>,
}));
vi.mock('../features/sales-ops/ChannelQuotePage', () => ({
  ChannelQuotePage: () => <div data-testid="route-page">ChannelQuotePage</div>,
}));
vi.mock('../features/price-calendar/PriceCalendarPage', () => ({
  PriceCalendarPage: () => <div data-testid="route-page">PriceCalendarPage</div>,
}));
vi.mock('../features/sales-ops/DataImportSettingsPage', () => ({
  DataImportSettingsPage: () => <div data-testid="route-page">DataImportSettingsPage</div>,
}));
vi.mock('../features/sales-ops/SalesDataImportPage', () => ({
  SalesDataImportPage: () => <div data-testid="route-page">SalesDataImportPage</div>,
}));
vi.mock('../features/sales-ops/SalesExceptionPage', () => ({
  SalesExceptionPage: () => <div data-testid="route-page">SalesExceptionPage</div>,
}));
vi.mock('../features/sales-ops/SalesReconciliationPage', () => ({
  SalesReconciliationPage: () => <div data-testid="route-page">SalesReconciliationPage</div>,
}));
vi.mock('../features/sales-ops/SalesAttributionPage', () => ({
  SalesAttributionPage: () => <div data-testid="route-page">SalesAttributionPage</div>,
}));
vi.mock('../features/sales-ops/SalesMonthlyStatsPage', () => ({
  SalesMonthlyStatsPage: () => <div data-testid="route-page">SalesMonthlyStatsPage</div>,
}));
vi.mock('../features/sales-ops/SalesMonthlyStatsImportPage', () => ({
  SalesMonthlyStatsImportPage: () => <div data-testid="route-page">SalesMonthlyStatsImportPage</div>,
}));
vi.mock('../features/sales-ops/RefundWorkbenchPage', () => ({
  RefundWorkbenchPage: () => <div data-testid="route-page">RefundWorkbenchPage</div>,
}));
vi.mock('../features/system/SystemAuditLogsPage', () => ({
  SystemAuditLogsPage: () => <div data-testid="route-page">SystemAuditLogsPage</div>,
}));
vi.mock('../features/content/ContentManagementPage', () => ({
  ContentManagementPage: () => <div data-testid="route-page">ContentManagementPage</div>,
}));

let permissions: string[];
let visiblePages: string[] | null;
let roleId: string;
let passwordResetRequired: boolean;
beforeEach(async () => {
  permissions = [...new Set(routeDefinitions.flatMap((route) => [route.permission, ...(route.anyPermissions ?? [])]).filter((value): value is string => Boolean(value)))];
  visiblePages = null;
  roleId = 'system_admin';
  passwordResetRequired = false;
  await setApiAuthToken('lazy-routing-test');
  vi.stubGlobal('fetch', vi.fn(async (input) => new Response(JSON.stringify(String(input).endsWith('/auth/me') ? {
    data: { id: 'lazy-user', name: '路由测试', roleId, roleLabel: '测试角色', permissions, visiblePages, passwordResetRequired }
  } : String(input).endsWith('/capabilities') ? { data: { futureWriteApis: true, integrationWrites: true } } : { data: [] }), { headers: { 'Content-Type': 'application/json' } })));
});
afterEach(async () => {
  portalProbe.release?.();
  loading.release();
  cleanup();
  portalProbe.wait = null;
  portalProbe.release = null;
  await clearApiAuthToken();
  setRuntimeUser(undefined);
  vi.unstubAllGlobals();
});

it('keeps the shell visible while the requested page module loads', async () => {
  // The Suspense fallback can appear before its sibling password dialog reaches Portal.
  portalProbe.wait = new Promise<void>((resolve) => { portalProbe.release = resolve; });
  passwordResetRequired = true;
  window.history.replaceState({}, '', '/assessment/documents');
  try {
    render(<App />);
    expect(await screen.findByText('正在加载页面')).toBeInTheDocument();
    expect(document.querySelector('.ds-app-shell')).toBeInTheDocument();
    expect(loading.loaded).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('当前密码')).not.toBeInTheDocument();
    await act(async () => portalProbe.release?.());
    const passwordDialog = await screen.findByRole('dialog', { name: '首次登录修改密码' });
    expect(within(passwordDialog).getByLabelText('当前密码').closest('.account-dialog__grid')).toBeInTheDocument();
    expect(screen.getByText('正在加载页面')).toBeInTheDocument();
    expect(loading.loaded).not.toHaveBeenCalled();
    await act(async () => loading.release());
    expect(await screen.findByTestId('route-page', undefined, { timeout: 15_000 })).toHaveTextContent('AssessmentCenterPage');
  } finally {
    // A failed assertion must not leave this file's shared lazy module promise pending.
    await act(async () => { portalProbe.release?.(); loading.release(); });
  }
});

const pages: Array<[string, string]> = [
  ['workbench', 'DashboardPage'],
  ['products', 'ProductListPage'],
  ['goods', 'SkuChannelPage'],
  ['sales-data-import', 'SalesDataImportPage'],
  ['sales-exceptions', 'SalesExceptionPage'],
  ['sales-reconciliation', 'SalesReconciliationPage'],
  ['sales-refunds', 'RefundWorkbenchPage'],
  ['sales-attribution', 'SalesAttributionPage'],
  ['sales-monthly-stats', 'SalesMonthlyStatsPage'],
  ['sales-monthly-stats-import', 'SalesMonthlyStatsImportPage'],
  ['sales-quotes', 'ChannelQuotePage'],
  ['price-calendar', 'PriceCalendarPage'],
  ['profit-dashboard', 'ProfitDashboardPage'],
  ['inventory', 'SupplyChainPage'],
  ['outbound-import-conflicts', 'OutboundImportConflictPage'],
  ['outbound-mappings', 'OutboundMappingsPage'],
  ['outbound-dashboard', 'OutboundDashboardPage'],
  ['system-roles', 'RoleManagementPage'],
  ['my-account', 'MyAccountPage'],
  ['system-users', 'UserListPage'],
  ['system-audit-logs', 'SystemAuditLogsPage'],
  ['sales-shops', 'PlatformBrandPage'],
  ['integration-import-templates', 'DataImportSettingsPage'],
  ['month-close', 'MonthClosePage'],
  ['performance', 'PerformanceCommissionPage'],
  ['assessment-documents', 'AssessmentCenterPage'],
  ['integration-feishu', 'FeishuIntegrationPage'],
  ['integration-external-api', 'ApiKeysPage'],
  ['content-videos', 'ContentManagementPage'],
 ];
it.each(pages)('renders the lazy page for %s', async (id, component) => {
  if (id === 'assessment-documents') loading.release();
  const route = routeDefinitions.find((item) => item.id === id)!;
  window.history.replaceState({}, '', route.path);
  render(<App />);
  expect(await screen.findByTestId('route-page', undefined, { timeout: 15_000 })).toHaveTextContent(component);
});

it.each(['permission', 'visibility', 'role'])('guards lazy pages by %s', async (gate) => {
  window.history.replaceState({}, '', gate === 'role' ? '/system/audit-logs' : '/products');
  roleId = 'product_manager';
  if (gate === 'permission') permissions = [];
  if (gate === 'visibility') visiblePages = ['workbench.workbench'];
  if (gate === 'role') roleId = 'sales';
  render(<App />);
  const message = gate === 'permission' ? '当前角色没有所需权限，请联系系统管理员。'
    : gate === 'visibility' ? '当前角色未分配此页面，请联系系统管理员。'
    : '当前角色不能使用此功能，请联系系统管理员调整角色。';
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.queryByTestId('route-page')).not.toBeInTheDocument();
});

it.each([
  ['/products/test-product', 'ProductDetailPage'],
  ['/sales-units/test-sku', 'SkuChannelPage'],
  ['/month-close/2026-10', 'MonthClosePage'],
  ['/content/videos/test-video', 'ContentManagementPage'],
  ['/sales/dashboard?period=month#summary', 'OutboundDashboardPage']
])('resolves detail and legacy route %s', async (path, component) => {
  window.history.replaceState({}, '', path);
  render(<App />);
  expect(await screen.findByTestId('route-page', undefined, { timeout: 15_000 })).toHaveTextContent(component);
  if (path.startsWith('/sales/dashboard')) {
    expect(window.location.pathname).toBe('/sales/volume');
    expect(window.location.search).toBe('?view=overview&period=month');
    expect(window.location.hash).toBe('#summary');
  }
});
