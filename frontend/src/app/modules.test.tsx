import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppNavigationProvider, AppShell } from '../design-system/layout/AppShell';
import { setRuntimeUser } from '../lib/permission';
import {
  appNavCenters,
  cogentiaModules,
  isLegacyRedirect,
  legacyRedirects,
  matchRoute,
  routeDefinitions
} from './routes';

describe('Cogentia module registry', () => {
  it('defines the current top-level centers without legacy or nested centers', () => {
    expect(cogentiaModules.map((module) => module.center.id)).toEqual([
      'assessment',
      'workbench',
      'product',
      'goods',
      'sales',
      'inventory',
      'month-close',
      'content',
      'integration',
      'system'
    ]);

    // Product and goods are separate top-level centers with independent role gates.
    expect(appNavCenters).toHaveLength(10);
    expect(appNavCenters.map((center) => center.id)).toEqual([
      'workbench',
      'product',
      'goods',
      'sales',
      'content',
      'inventory',
      'month-close',
      'assessment',
      'integration',
      'system'
    ]);
    expect(appNavCenters.find((center) => center.id === 'product')).toEqual(
      expect.objectContaining({ allowedRoleIds: ['product_manager', 'supply_chain', 'system_admin'] })
    );
    expect(appNavCenters.map((center) => center.id)).not.toContain('dashboard');
    expect(appNavCenters.map((center) => center.id)).not.toContain('channel');
    expect(appNavCenters.map((center) => center.id)).not.toContain('sources');
    expect(appNavCenters.map((center) => center.id)).not.toContain('profit');
    expect(appNavCenters.map((center) => center.id)).not.toContain('performance');
    expect(appNavCenters.map((center) => center.id)).not.toContain('platform-admin');
    expect(appNavCenters.map((center) => center.id)).not.toContain('account-admin');
  });

  it('keeps route, permission, and page pattern metadata in one registry-backed source', () => {
    expect(routeDefinitions.find((route) => route.id === 'workbench')).toEqual(
      expect.objectContaining({ path: '/workbench', centerId: 'workbench', pageId: 'workbench', type: 'analytics', releaseStatus: 'released' })
    );
    expect(routeDefinitions.find((route) => route.id === 'sales-quotes')).toEqual(
      expect.objectContaining({ path: '/sales/quotes', centerId: 'sales', permission: 'quote.view', type: 'list' })
    );
    expect(routeDefinitions.find((route) => route.id === 'sales-monthly-stats')).toEqual(
      expect.objectContaining({ path: '/sales/monthly-stats', centerId: 'sales', permission: 'salesMonthlyStats.view', type: 'analytics' })
    );
    expect(routeDefinitions.find((route) => route.id === 'sources-attribution')).toEqual(
      expect.objectContaining({ path: '/sources/attribution', centerId: 'sales', permission: 'performance.view', anyPermissions: ['sales.view', 'customer.view'], type: 'settings' })
    );
    expect(routeDefinitions.find((route) => route.id === 'profit-dashboard')).toEqual(
      expect.objectContaining({ path: '/profit', centerId: 'workbench', pageId: 'profit-dashboard', title: '成本与利润', permission: 'profit.view', type: 'analytics' })
    );
    expect(routeDefinitions.find((route) => route.id === 'performance')).toEqual(
      expect.objectContaining({ path: '/performance', centerId: 'workbench', pageId: 'performance', title: '业绩与提成', permission: 'performance.view', type: 'analytics' })
    );
    expect(routeDefinitions.find((route) => route.id === 'sales-shops')).toEqual(
      expect.objectContaining({ path: '/sales/shops', centerId: 'sales', pageId: 'sales-shops', permission: 'sales.view', anyPermissions: ['platformShop.manage', 'inventory.view', 'inventory.manage'], type: 'settings', releaseStatus: 'released' })
    );
    expect(routeDefinitions.find((route) => route.id === 'content-videos')).toEqual(
      expect.objectContaining({ path: '/content/videos', centerId: 'content', pageId: 'content-videos', permission: 'content.view', type: 'list', releaseStatus: 'released' })
    );
    expect(routeDefinitions.find((route) => route.id === 'content-imports')).toEqual(
      expect.objectContaining({ path: '/content/imports', centerId: 'content', pageId: 'content-imports', permission: 'content.view', type: 'workflow', releaseStatus: 'released' })
    );
    expect(matchRoute('/content/sources')).toEqual(
      expect.objectContaining({ to: '/content/imports', replace: true })
    );
    expect(routeDefinitions.filter((route) => route.centerId === 'content')).toHaveLength(5);
    expect(routeDefinitions.find((route) => route.id === 'content-products')).toEqual(
      expect.objectContaining({ path: '/content/products', centerId: 'content', pageId: 'content-products', permission: 'content.view', type: 'list', releaseStatus: 'released' })
    );
    expect(matchRoute('/content/videos/video-fixture-001')).toEqual(
      expect.objectContaining({ id: 'content-video-detail', centerId: 'content', pageId: 'content-videos', permission: 'content.view', releaseStatus: 'released' })
    );
    expect(routeDefinitions.find((route) => route.id === 'sales-data-import')).toEqual(
      expect.objectContaining({
        path: '/sales/data-import',
        centerId: 'sales',
        pageId: 'sales-data-import',
        permission: 'salesData.view',
        type: 'workflow',
        releaseStatus: 'preview'
      })
    );
    expect(routeDefinitions.find((route) => route.id === 'system-audit-logs')).toEqual(
      expect.objectContaining({ path: '/system/audit-logs', centerId: 'system', pageId: 'system-audit-logs', permission: 'audit.view', allowedRoleIds: ['system_admin'], type: 'list' })
    );
    expect(routeDefinitions.find((route) => route.id === 'sales-import')).toBeUndefined();
    expect(routeDefinitions.find((route) => route.id === 'outbound-dashboard')).toEqual(
      expect.objectContaining({
        path: '/sales/volume',
        centerId: 'sales',
        pageId: 'sales-volume',
        permission: 'outbound.view',
        anyPermissions: ['inventory.view', 'inventory.manage', 'salesData.view', 'sales.view'],
        type: 'analytics'
      })
    );
    expect(appNavCenters.find((center) => center.id === 'sales')?.pages?.find((page) => page.id === 'sales-reconciliation'))
      .toEqual(expect.objectContaining({ permission: 'reconciliation.view' }));
    expect(routeDefinitions.find((route) => route.id === 'sales-reconciliation')).toEqual(
      expect.objectContaining({
        path: '/sales/reconciliation',
        centerId: 'sales',
        pageId: 'sales-reconciliation',
        permission: 'reconciliation.view',
        type: 'list',
        releaseStatus: 'released'
      })
    );
    expect(routeDefinitions.find((route) => route.id === 'outbound-import')).toBeUndefined();
    expect(routeDefinitions.find((route) => route.id === 'outbound-mappings')).toEqual(
      expect.objectContaining({
        path: '/sales/volume/mappings',
        centerId: 'sales',
        pageId: 'sales-volume',
        visibilityPageKey: 'sales.sales-volume',
        permission: 'outbound.view',
        type: 'workflow',
        releaseStatus: 'released'
      })
    );
    expect(routeDefinitions.find((route) => route.id === 'outbound-import-conflicts')).toEqual(
      expect.objectContaining({
        path: '/sales/volume/import/conflicts',
        centerId: 'sales',
        pageId: 'sales-volume',
        visibilityPageKey: 'sales.sales-volume',
        permission: 'outbound.view',
        type: 'workflow',
        releaseStatus: 'released'
      })
    );
    expect(appNavCenters.find((center) => center.id === 'inventory')?.pages?.some((page) => page.id === 'outbound-import')).toBe(false);
    expect(routeDefinitions.find((route) => route.id === 'outbound-dashboard-shop-sku')).toBeUndefined();
    expect(routeDefinitions.find((route) => route.id === 'outbound-dashboard-sku')).toBeUndefined();
    expect(routeDefinitions.find((route) => route.id === 'outbound-dashboard-product')).toBeUndefined();
    expect(routeDefinitions.find((route) => route.id === 'month-close')?.releaseStatus).toBe('reserved');
    expect(routeDefinitions.find((route) => route.id === 'workbench-alerts')?.releaseStatus).toBe('reserved');
    expect(cogentiaModules.find((module) => module.center.id === 'goods')?.pages).toHaveLength(2);
    expect(routeDefinitions.find((route) => route.id === 'sales-unit-external-codes')).toBeUndefined();
    expect(matchRoute('/sales-units/external-codes')).toBeNull();
    expect(routeDefinitions.find((route) => route.id === 'system-business-rules')).toBeUndefined();
    expect(routeDefinitions.find((route) => route.id === 'design-system')).toBeUndefined();
    expect(matchRoute('/system/business-rules')).toBeNull();
    expect(matchRoute('/dev/design-system')).toBeNull();
    expect(routeDefinitions.find((route) => route.id === 'integration-ai-analysis')).toEqual(
      expect.objectContaining({ path: '/integration/ai-analysis', title: 'AI 集成', centerId: 'integration', permission: 'api.view', type: 'settings', releaseStatus: 'released' })
    );
    expect(routeDefinitions.find((route) => route.id === 'integration-external-api')).toEqual(
      expect.objectContaining({ path: '/integration/external-api', title: 'MCP 集成', centerId: 'integration', permission: 'api.view', type: 'settings', releaseStatus: 'released' })
    );
    expect(routeDefinitions.find((route) => route.id === 'integration-import-templates')).toEqual(
      expect.objectContaining({ path: '/integration/import-templates', centerId: 'integration', permission: 'api.view', type: 'settings', releaseStatus: 'preview' })
    );
    expect(matchRoute('/integration/import-templates')).toEqual(
      expect.objectContaining({ id: 'integration-import-templates', centerId: 'integration', pageId: 'integration-import-templates', permission: 'api.view' })
    );
    expect(routeDefinitions.find((route) => route.id === 'integration-connectors')).toEqual(
      expect.objectContaining({
        path: '/integration/connectors',
        centerId: 'integration',
        pageId: 'integration-connectors',
        permission: 'integration.view',
        type: 'settings',
        releaseStatus: 'reserved'
      })
    );
    expect(matchRoute('/products/P-RTD-CP')).toEqual(
      expect.objectContaining({ id: 'product-detail', centerId: 'product', pageId: 'product-detail', type: 'object-detail' })
    );
  });

  it('gives every navigation page and route an explicit release status', () => {
    const validStatuses = new Set(['released', 'preview', 'reserved']);

    expect(routeDefinitions.length).toBeGreaterThan(0);
    expect(routeDefinitions.every((route) => validStatuses.has(route.releaseStatus))).toBe(true);
    expect(appNavCenters.flatMap((center) => center.pages ?? []).every((page) => validStatuses.has(page.releaseStatus))).toBe(true);
  });

  it('keeps navigation release status aligned with the route at the same path', () => {
    for (const page of appNavCenters.flatMap((center) => center.pages ?? [])) {
      if (!page.href) continue;
      const route = routeDefinitions.find((candidate) => candidate.path === page.href);
      if (route) expect(page.releaseStatus).toBe(route.releaseStatus);
    }
  });

  it('keeps every released navigation entry on a dedicated App page', () => {
    const appSource = readFileSync(`${process.cwd()}/src/App.tsx`, 'utf8');
    const releasedPages = appNavCenters.flatMap((center) => (center.pages ?? []).filter((page) => page.releaseStatus === 'released').map((page) => ({ centerId: center.id, page })));

    expect(releasedPages.length).toBeGreaterThan(0);
    for (const { centerId, page } of releasedPages) {
      const route = routeDefinitions.find((candidate) => candidate.centerId === centerId && candidate.pageId === page.id);
      expect(route?.releaseStatus).toBe('released');
      expect(appSource).toContain(`route?.id === '${route?.id}'`);
    }

    expect(appNavCenters.find((center) => center.id === 'system')?.pages?.some((page) => page.id === 'my-account')).toBe(false);
    expect(routeDefinitions.find((route) => route.id === 'my-account')?.releaseStatus).toBe('released');
  });

  it('does not retain the retired historical warehouse-code migration surface', () => {
    const corePagesSource = readFileSync(`${process.cwd()}/src/features/core/CorePages.tsx`, 'utf8');
    const productServiceSource = readFileSync(`${process.cwd()}/src/api/services/products.ts`, 'utf8');
    const conflictPageSource = readFileSync(`${process.cwd()}/src/features/inventory/OutboundImportConflictPage.tsx`, 'utf8');

    expect(corePagesSource).not.toContain('历史货品编号迁移工具');
    expect(corePagesSource).not.toContain('导入历史映射');
    expect(productServiceSource).not.toContain('/sales-units/warehouse-codes/export');
    expect(conflictPageSource).not.toContain('focus=warehouse-codes');
    expect(conflictPageSource).toContain("href: '/goods'");
  });

  it('keeps released, preview, and reserved routes addressable with accurate navigation status', () => {
    expect(matchRoute('/profit')).toEqual(expect.objectContaining({ id: 'profit-dashboard', releaseStatus: 'released' }));
    expect(matchRoute('/month-close')).toEqual(expect.objectContaining({ id: 'month-close', releaseStatus: 'reserved' }));
    expect(matchRoute('/integration/ai-analysis')).toEqual(expect.objectContaining({ id: 'integration-ai-analysis', releaseStatus: 'released' }));
    expect(matchRoute('/integration/external-api')).toEqual(expect.objectContaining({ id: 'integration-external-api', releaseStatus: 'released' }));
    expect(matchRoute('/workbench/alerts')).toEqual(expect.objectContaining({ id: 'workbench-alerts', releaseStatus: 'reserved' }));
    expect(matchRoute('/integration/connectors')).toEqual(expect.objectContaining({ id: 'integration-connectors', releaseStatus: 'reserved' }));
  });

  it('matches old routes as client-side replace redirects', () => {
    expect(legacyRedirects).toContainEqual({ from: '/dashboard', to: '/workbench', replace: true });
    expect(matchRoute('/integration/api-keys')).toEqual({ from: '/integration/api-keys', to: '/integration/external-api', replace: true });
    expect(matchRoute('/content/groups')).toEqual({ from: '/content/groups', to: '/content', replace: true });
    expect(matchRoute('/content/roi')).toEqual({ from: '/content/roi', to: '/content', replace: true });
    expect(matchRoute('/channel-quotes')).toEqual({ from: '/channel-quotes', to: '/sales/quotes', replace: true });
    expect(matchRoute('/integration/connectors')).toEqual(
      expect.objectContaining({ id: 'integration-connectors', centerId: 'integration', permission: 'integration.view' })
    );
    expect(matchRoute('/settings/platform-brands')).toEqual({ from: '/settings/platform-brands', to: '/sales/shops', replace: true });
    expect(matchRoute('/sales-import')).toBeNull();
    expect(matchRoute('/sales/import')).toBeNull();
    expect(matchRoute('/sales/data-import/outbound')).toEqual({ from: '/sales/data-import/outbound', to: '/sales/volume?import=1', replace: true });
    expect(matchRoute('/sales/data-import/outbound/conflicts')).toEqual({ from: '/sales/data-import/outbound/conflicts', to: '/sales/volume/import/conflicts', replace: true });
    expect(matchRoute('/inventory/outbound/shop-sku')).toEqual({ from: '/inventory/outbound/shop-sku', to: '/sales/volume?tab=shop-sku', replace: true });
    expect(matchRoute('/inventory/outbound/sku')).toEqual({ from: '/inventory/outbound/sku', to: '/sales/volume?tab=sku', replace: true });
    expect(matchRoute('/inventory/outbound/product')).toEqual({ from: '/inventory/outbound/product', to: '/sales/volume?tab=product', replace: true });
    expect(matchRoute('/system/users-roles')).toEqual({ from: '/system/users-roles', to: '/system/roles', replace: true });
    expect(isLegacyRedirect(matchRoute('/profit-dashboard'))).toBe(true);
  });
});

describe('AppShell layout contract', () => {
  afterEach(() => {
    setRuntimeUser(undefined);
  });

  it('renders the sidebar shell without the retired topbar when no page passes live status data', () => {
    render(
      <AppShell activeCenter="workbench" activePage="workbench" navModel={appNavCenters}>
        <div>content</div>
      </AppShell>
    );

    expect(screen.getByRole('complementary')).toHaveClass('ds-sidebar');
    expect(screen.getByRole('main')).toHaveClass('ds-app-content');
    expect(screen.getByRole('link', { name: '跳至主要内容' })).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开月结仪表盘' })).not.toBeInTheDocument();
    expect(screen.queryByText('同步中')).not.toBeInTheDocument();
    expect(screen.queryByText('未开始')).not.toBeInTheDocument();
  });

  it('gives the collapsed navigation rail enough width for its icon targets', () => {
    const { container } = render(
      <AppShell activeCenter="workbench" activePage="workbench" collapsed navModel={appNavCenters}>
        <div>content</div>
      </AppShell>
    );

    const shell = container.querySelector('.ds-app-shell');
    expect(shell).toHaveClass('ds-app-shell--collapsed');
    expect(shell).toHaveStyle({ '--sidebar-width': '64px' });
    expect(screen.getByRole('button', { name: '展开侧边栏' })).toBeInTheDocument();
  });

  it('uses read-only simulation runtime permissions for fallback sidebar navigation', () => {
    setRuntimeUser({
      id: 'U-SALES-01',
      roleId: 'sales_operator',
      name: '销售同事',
      label: '销售运营',
      permissions: ['dashboard.view', 'sales.view', 'sales.import', 'sales.rule.manage'],
      impersonation: { active: true, readOnly: true, actorId: 'U-ADMIN-01', actorName: '王钧宇' },
      source: 'real'
    });

    render(
      <AppShell activeCenter="sales" activePage="sales-volume" navModel={appNavCenters}>
        <div>content</div>
      </AppShell>
    );

    expect(screen.getByRole('button', { name: '销售运营中心' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('link', { name: '数据导入' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '负责人规则' })).not.toBeInTheDocument();
  });

  it('resolves shell-owned account links through the application navigation adapter', () => {
    render(
      <AppNavigationProvider adapter={{ resolveHref: (path) => `/cogentia${path}` }}>
        <AppShell activeCenter="workbench" activePage="workbench" navModel={appNavCenters}>
          <div>content</div>
        </AppShell>
      </AppNavigationProvider>
    );

    expect(screen.getByRole('link', { name: '个人账户' })).toHaveAttribute('href', '/cogentia/account/me');
  });

  it('does not expose retired system administration utility pages', () => {
    render(
      <AppShell activeCenter="system" activePage="system-roles" navModel={appNavCenters}>
        <div>content</div>
      </AppShell>
    );

    expect(screen.queryByRole('link', { name: '业务规则' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '设计系统预览' })).not.toBeInTheDocument();
  });

  it('does not render the retired month-close topbar status when live status data is provided', () => {
    render(
      <AppShell activeCenter="workbench" activePage="workbench" monthClose={{ month: '2026-07', status: '历史月结记录' }} navModel={appNavCenters}>
        <div>content</div>
      </AppShell>
    );

    expect(screen.getByRole('complementary')).toHaveClass('ds-sidebar');
    expect(screen.queryByRole('button', { name: /月结状态/ })).not.toBeInTheDocument();
    expect(screen.queryByText('历史月结记录')).not.toBeInTheDocument();
  });

  it('keeps mobile content in the single-row shell after topbar removal', () => {
    const styles = readFileSync(`${process.cwd()}/src/design-system/styles.css`, 'utf8');

    expect(styles).toMatch(
      /@media \(max-width: 720px\)[\s\S]*\.ds-app-shell\s*{[^}]*grid-template-columns:\s*1fr;[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\);/
    );
    expect(styles).not.toContain('.ds-app-shell--with-topbar');
  });

  it('opens a labelled mobile navigation drawer and closes it after navigation', async () => {
    const onNavigate = vi.fn();
    render(
      <AppShell activeCenter="product" activePage="products" navModel={appNavCenters} onNavigate={onNavigate} permissions={['dashboard.view', 'profit.view']}>
        <div>content</div>
      </AppShell>
    );

    fireEvent.click(screen.getByRole('button', { name: '打开主导航' }));
    const drawer = screen.getByRole('dialog', { name: '主导航' });
    expect(drawer).toHaveAttribute('data-side', 'left');
    expect(within(drawer).getByRole('complementary')).toHaveAttribute('data-variant', 'mobile');

    fireEvent.click(within(drawer).getByRole('button', { name: '经营工作台' }));
    expect(onNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: '主导航' })).toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('link', { name: '公司总览' }));
    expect(onNavigate).toHaveBeenCalledWith('/workbench');
    expect(screen.getByRole('dialog', { name: '主导航' })).toHaveAttribute('data-state', 'closing');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '主导航' })).not.toBeInTheDocument());
  });
});
