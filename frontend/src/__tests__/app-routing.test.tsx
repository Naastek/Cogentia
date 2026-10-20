import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { App } from '../App';
import { appNavCenters, matchRoute, routeDefinitions } from '../app/routes';
import { tablePreferenceAdapter } from '../app/tablePreferenceAdapter';
import { clearApiAuthToken, getStoredAuthToken, setApiAuthToken } from '../api/services/auth';
import { configureApiClient } from '../api/client';
import { getNotifications, NotificationProvider, resetNotificationsForTests } from '../design-system';
import { TablePreferenceProvider } from '../design-system/components/DataTable';
import { InventoryFulfillmentPage, MonthClosePage, PlatformBrandPage, SkuChannelPage } from '../features/core/CorePages';
import { setRuntimePermissions, setRuntimeUser } from '../lib/permission';

const writeExcelFileMocks = vi.hoisted(() => {
  const toFile = vi.fn(() => Promise.resolve());
  return {
    toFile,
    writeExcelFile: vi.fn(() => ({ toFile }))
  };
});

vi.mock('write-excel-file/browser', () => ({
  default: writeExcelFileMocks.writeExcelFile
}));

const originalFetch = globalThis.fetch;
const preferenceStorage = new Map<string, string>();

async function expectFloatingNotification(text: string) {
  await waitFor(() => expect(getNotifications().some((notice) => String(notice.message).includes(text))).toBe(true));
}
const preferenceLocalStorage = {
  getItem: (key: string) => preferenceStorage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    preferenceStorage.set(key, value);
  },
  removeItem: (key: string) => {
    preferenceStorage.delete(key);
  },
  clear: () => preferenceStorage.clear()
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function productListProjectionResponse(
  payload: { data: Array<Record<string, unknown>>; meta?: unknown },
  financials: Record<string, Record<string, unknown>> = {}
) {
  return jsonResponse({
    ...payload,
    data: payload.data.map((product) => ({
      product,
      ...financials[String(product.productId ?? '')]
    }))
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function requestAuthHeader(init?: RequestInit) {
  return init?.headers ? new Headers(init.headers).get('Authorization') ?? undefined : undefined;
}

function dispatchBeforeUnload() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

function addCompositionRow(container: HTMLElement, productInput: string, quantity = '1') {
  const normalizedInput = productInput.trim().toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const checkbox = within(container).getByRole('checkbox', { name: new RegExp(normalizedInput, 'i') });
  if (!(checkbox as HTMLInputElement).checked) {
    fireEvent.click(checkbox);
  }
  const componentRow = checkbox.closest('.core-page__component-row') as HTMLElement;
  fireEvent.change(within(componentRow).getByRole('spinbutton', { name: '件数' }), { target: { value: quantity } });
}

function setInventoryCutoffDate(value = '2026-06-28') {
  fireEvent.change(screen.getByLabelText('截止日期'), { target: { value } });
}

async function findTableRowByText(text: string) {
  const row = (await screen.findAllByText(text)).map((element) => element.closest('tr')).find(Boolean);
  if (!row) {
    throw new Error(`No table row found for ${text}`);
  }
  return row as HTMLElement;
}

function getTableRowByText(text: string) {
  const row = screen.getAllByText(text).map((element) => element.closest('tr')).find(Boolean);
  if (!row) {
    throw new Error(`No table row found for ${text}`);
  }
  return row as HTMLElement;
}

function visibleColumnHeaderLabels(container: ParentNode = document) {
  return Array.from(container.querySelectorAll('.ds-table thead th')).map((header) => header.textContent?.replace(/[↑↓0-9]/g, '').replace(/\s+/g, '').trim() ?? '');
}

function cssRule(selector: string, filePath = 'src/features/core/CorePages.css') {
  const css = readFileSync(filePath, 'utf8');
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]+)\\}`))?.groups?.body ?? '';
}

function chooseSelectOption(select: HTMLElement, optionName: string) {
  if (select.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(select);
  }
  const listboxId = select.getAttribute('aria-controls');
  const listbox = listboxId ? document.getElementById(listboxId) : screen.getByRole('listbox', { name: select.getAttribute('aria-label') ?? undefined });
  if (!listbox) {
    throw new Error(`No listbox found for ${select.getAttribute('aria-label') ?? 'select'}`);
  }
  fireEvent.click(within(listbox).getByRole('option', { name: optionName }));
}

describe('app routing', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/');
    resetNotificationsForTests();
    clearApiAuthToken();
    setRuntimePermissions([]);
    setRuntimeUser(undefined);
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    globalThis.fetch = originalFetch;
    Object.defineProperty(window, 'localStorage', { configurable: true, value: preferenceLocalStorage });
    window.localStorage.clear();
    writeExcelFileMocks.writeExcelFile.mockClear();
    writeExcelFileMocks.toFile.mockClear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-density');
    document.documentElement.removeAttribute('data-reduce-motion');
  });

  afterEach(() => {
    clearApiAuthToken();
    setRuntimePermissions([]);
    setRuntimeUser(undefined);
    globalThis.fetch = originalFetch;
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-density');
    document.documentElement.removeAttribute('data-reduce-motion');
  });

  it('exposes separate product and goods centers while preserving the legacy sales-unit path', () => {
    expect(routeDefinitions.find((route) => route.id === 'products')).toEqual(
      expect.objectContaining({
        path: '/products',
        centerId: 'product',
        title: '产品列表',
        allowedRoleIds: ['product_manager', 'supply_chain', 'system_admin']
      })
    );
    expect(routeDefinitions.find((route) => route.id === 'goods')).toEqual(
      expect.objectContaining({ path: '/goods', centerId: 'goods', pageId: 'sales-units', title: '货品列表' })
    );
    expect(appNavCenters.filter((center) => center.id === 'goods')).toHaveLength(1);
    expect(appNavCenters.find((center) => center.id === 'product')).toEqual(
      expect.objectContaining({ allowedRoleIds: ['product_manager', 'supply_chain', 'system_admin'] })
    );
    expect(matchRoute('/sales-units')).toEqual({ from: '/sales-units', to: '/goods', replace: true });
  });

  it('loads the goods list without requesting product records for a sales-unit-only user', async () => {
    const route = routeDefinitions.find((item) => item.id === 'goods');
    if (!route) {
      throw new Error('goods route is missing');
    }
    setRuntimePermissions(['salesUnit.view']);
    const requests: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      requests.push(url);
      if (url.endsWith('/goods')) {
        return jsonResponse({ data: [{ salesUnitId: 'HP-001', name: '权限兼容货品', status: '启用' }] });
      }
      if (url.endsWith('/goods/product-options')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'FORBIDDEN' } }, 403);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    expect(await screen.findByText('权限兼容货品')).toBeInTheDocument();
    expect(requests.some((url) => url.endsWith('/products'))).toBe(false);
    expect(screen.queryByRole('button', { name: '产品中心' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '已归档 (0)' })).not.toBeInTheDocument();
  });

  it('shows the goods list without waiting for product options to finish loading', async () => {
    const route = routeDefinitions.find((item) => item.id === 'goods');
    if (!route) {
      throw new Error('goods route is missing');
    }
    setRuntimePermissions(['salesUnit.view', 'salesUnit.edit', 'product.view']);
    const productsResponse = deferred<Response>();
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/goods')) {
        return jsonResponse({ data: [{ salesUnitId: 'HP-FAST-001', name: '先显示的货品', status: '启用' }] });
      }
      if (url.endsWith('/products')) {
        return productsResponse.promise;
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({ data: { brands: [], categories: [], specifications: [], lifecycleStages: [], owners: [], salesUnitOwners: [] } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    expect(await screen.findByText('先显示的货品')).toBeInTheDocument();
    expect(screen.queryByLabelText('货品列表加载中')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('先显示的货品').closest('tr') as HTMLElement);
    const actionMenu = await screen.findByRole('menu', { name: 'HP-FAST-001 操作选单' });
    expect(within(actionMenu).getByRole('menuitem', { name: '编辑货品' })).toBeDisabled();

    await act(async () => {
      productsResponse.resolve(jsonResponse({ data: [] }));
    });
    await waitFor(() => expect(within(actionMenu).getByRole('menuitem', { name: '编辑货品' })).toBeEnabled());
  });

  it('uses shared loading and retryable error states while the goods list is unavailable', async () => {
    const route = routeDefinitions.find((item) => item.id === 'goods');
    if (!route) {
      throw new Error('goods route is missing');
    }
    setRuntimePermissions(['salesUnit.view']);
    const firstGoodsResponse = deferred<Response>();
    let goodsRequestCount = 0;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/goods')) {
        goodsRequestCount += 1;
        return goodsRequestCount === 1
          ? firstGoodsResponse.promise
          : jsonResponse({ data: [{ salesUnitId: 'HP-RETRY-01', name: '重试后的货品', status: '启用' }] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({ data: { brands: [], categories: [], specifications: [], lifecycleStages: [], owners: [], salesUnitOwners: [] } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    expect(screen.getByRole('heading', { level: 1, name: '货品列表' })).toBeInTheDocument();
    expect(screen.getByLabelText('货品列表加载中')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const loadingSummary = screen.getByRole('region', { name: '货品资料面板' });
    expect(within(loadingSummary).getByText('货品列表正在加载，数量暂不可用。')).toBeInTheDocument();
    expect(within(loadingSummary).getAllByText('—')).toHaveLength(3);

    await act(async () => {
      firstGoodsResponse.resolve(jsonResponse({ error: { code: 'GOODS_DOWN', message: 'goods down' } }, 500));
    });
    expect(await screen.findByText('货品列表加载失败')).toBeInTheDocument();
    const failedSummary = screen.getByRole('region', { name: '货品资料面板' });
    expect(within(failedSummary).getByText('货品列表加载失败，数量暂不可用。')).toBeInTheDocument();
    expect(within(failedSummary).getAllByText('—')).toHaveLength(3);
    expect(screen.queryByText('GOODS_LIST_LOAD_FAILED')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看错误编号' }));
    expect(screen.getByText('GOODS_LIST_LOAD_FAILED')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('重试后的货品')).toBeInTheDocument();
    expect(goodsRequestCount).toBe(2);
  });

  it('does not expose the retired permission matrix route', () => {
    expect(routeDefinitions.find((route) => route.id === 'system-permissions')).toBeUndefined();
    expect(matchRoute('/system/permissions')).toBeNull();
    expect(matchRoute('/account/permissions')).toBeNull();
  });

  it('routes sales operations pages and moved store management with their own permissions', () => {
    expect(routeDefinitions.find((route) => route.id === 'sales-dashboard')).toBeUndefined();
    expect(routeDefinitions.find((route) => route.id === 'sales-import')).toBeUndefined();
    expect(routeDefinitions.find((route) => route.id === 'sales-shops')).toEqual(
      expect.objectContaining({
        path: '/sales/shops',
        centerId: 'sales',
        pageId: 'sales-shops',
        permission: 'sales.view',
        anyPermissions: ['platformShop.manage', 'inventory.view', 'inventory.manage'],
        releaseStatus: 'released',
        title: '店铺管理'
      })
    );
    expect(routeDefinitions.find((route) => route.id === 'outbound-dashboard')).toEqual(
      expect.objectContaining({
        path: '/sales/volume',
        centerId: 'sales',
        pageId: 'sales-volume',
        permission: 'outbound.view',
        anyPermissions: ['inventory.view', 'inventory.manage', 'salesData.view', 'sales.view'],
        title: '销售数据'
      })
    );
    expect(routeDefinitions.find((route) => route.id === 'sales-attribution')).toEqual(
      expect.objectContaining({
        path: '/sales/attribution',
        centerId: 'sales',
        pageId: 'sales-attribution',
        permission: 'sales.attribution.view',
        title: '销售归属'
      })
    );
    expect(routeDefinitions.find((route) => route.id === 'sales-monthly-stats')).toEqual(
      expect.objectContaining({
        path: '/sales/monthly-stats',
        centerId: 'sales',
        pageId: 'sales-monthly-stats',
        permission: 'salesMonthlyStats.view',
        title: '销售业绩统计与流程'
      })
    );
    expect(routeDefinitions.find((route) => route.id === 'sales-monthly-stats-import')).toEqual(
      expect.objectContaining({
        path: '/sales/monthly-stats/import',
        centerId: 'sales',
        pageId: 'sales-monthly-stats',
        visibilityPageKey: 'sales.sales-monthly-stats',
        permission: 'salesMonthlyStats.manage'
      })
    );
    expect(routeDefinitions.find((route) => route.id === 'sales-quotes')).toEqual(
      expect.objectContaining({ path: '/sales/quotes', centerId: 'sales', pageId: 'sales-quotes', permission: 'quote.view' })
    );
    expect(routeDefinitions.some((route) => route.centerId === 'channel')).toBe(false);
    expect(routeDefinitions.find((route) => route.id === 'sales-commission-rules')).toBeUndefined();
    expect(matchRoute('/sales-dashboard')).toEqual({ from: '/sales-dashboard', to: '/sales/volume?view=overview', replace: true });
    expect(matchRoute('/sales-import')).toBeNull();
    expect(matchRoute('/sales/import')).toBeNull();
    expect(matchRoute('/inventory/outbound/shop-sku')).toEqual({ from: '/inventory/outbound/shop-sku', to: '/sales/volume?tab=shop-sku', replace: true });
    expect(matchRoute('/inventory/outbound/sku')).toEqual({ from: '/inventory/outbound/sku', to: '/sales/volume?tab=sku', replace: true });
    expect(matchRoute('/inventory/outbound/product')).toEqual({ from: '/inventory/outbound/product', to: '/sales/volume?tab=product', replace: true });
    expect(matchRoute('/sales-owner-rules')).toEqual({ from: '/sales-owner-rules', to: '/sales/attribution', replace: true });
    expect(matchRoute('/sales/dashboard')).toEqual({ from: '/sales/dashboard', to: '/sales/volume?view=overview', replace: true });
    expect(matchRoute('/settings/platform-brands')).toEqual({ from: '/settings/platform-brands', to: '/sales/shops', replace: true });
    expect(matchRoute('/sales/owner-rules')).toEqual({ from: '/sales/owner-rules', to: '/sales/attribution', replace: true });
    expect(matchRoute('/sales/attribution')).toEqual(expect.objectContaining({ centerId: 'sales', pageId: 'sales-attribution' }));
    expect(matchRoute('/sales/monthly-stats')).toEqual(expect.objectContaining({ centerId: 'sales', pageId: 'sales-monthly-stats', permission: 'salesMonthlyStats.view' }));
    expect(matchRoute('/sales/monthly-stats/import')).toEqual(expect.objectContaining({ id: 'sales-monthly-stats-import', permission: 'salesMonthlyStats.manage' }));
  });

  it('keeps sales data workflows and owns outbound volume inside sales operations', () => {
    expect(matchRoute('/sales/data-import')).toEqual(expect.objectContaining({
      id: 'sales-data-import', centerId: 'sales', permission: 'salesData.view'
    }));
    expect(matchRoute('/sales/exceptions')).toEqual(expect.objectContaining({
      id: 'sales-exceptions', centerId: 'sales', permission: 'salesData.view'
    }));
    expect(matchRoute('/sales/refunds')).toEqual(expect.objectContaining({
      id: 'sales-refunds', centerId: 'sales', permission: 'salesData.view'
    }));
    expect(appNavCenters.find((center) => center.id === 'sales')?.pages?.filter((page) =>
      ['sales-data-import', 'sales-exceptions', 'sales-refunds'].includes(page.id)
    )).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'sales-data-import', permission: 'salesData.view' }),
      expect.objectContaining({ id: 'sales-exceptions', permission: 'salesData.view' }),
      expect.objectContaining({ id: 'sales-refunds', permission: 'salesData.view' })
    ]));
    expect(routeDefinitions.find((route) => route.id === 'outbound-import')).toBeUndefined();
    expect(matchRoute('/inventory/outbound/import')).toEqual({
      from: '/inventory/outbound/import',
      to: '/sales/volume?import=1',
      replace: true
    });
    expect(matchRoute('/inventory/outbound/import/conflicts')).toEqual(
      { from: '/inventory/outbound/import/conflicts', to: '/sales/volume/import/conflicts', replace: true }
    );
    expect(matchRoute('/sales/volume/import/conflicts')).toEqual(expect.objectContaining({
      id: 'outbound-import-conflicts',
      centerId: 'sales',
      pageId: 'sales-volume',
      permission: 'outbound.view',
      releaseStatus: 'released',
      visibilityPageKey: 'sales.sales-volume'
    }));
    expect(matchRoute('/sales/data-import/outbound')).toEqual({
      from: '/sales/data-import/outbound',
      to: '/sales/volume?import=1',
      replace: true
    });
    expect(matchRoute('/sales/data-import/outbound/conflicts')).toEqual({
      from: '/sales/data-import/outbound/conflicts',
      to: '/sales/volume/import/conflicts',
      replace: true
    });
    expect(appNavCenters.flatMap((center) => center.pages ?? []).some((page) => page.id === 'outbound-import-conflicts')).toBe(false);
    expect(appNavCenters.find((center) => center.id === 'sales')?.pages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'sales-volume',
          href: '/sales/volume',
          permission: 'outbound.view',
          anyPermissions: ['inventory.view', 'inventory.manage', 'salesData.view', 'sales.view']
        })
      ])
    );
    expect(appNavCenters.flatMap((center) => center.pages ?? []).some((page) => page.id === 'outbound-import')).toBe(false);
  });

  it('renders the outbound import conflict route through App', async () => {
    window.history.pushState({}, '', '/sales/volume/import/conflicts?batchId=OBI-ROUTING-01');
    setApiAuthToken('sales-data-token');
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method ?? 'GET', url });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-SA-01',
            loginAccount: 'wangjiaojiao',
            name: '王娇娇',
            roleId: 'supply_chain',
            roleLabel: '供应链经理',
            permissions: ['inventory.view', 'inventory.manage'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/outbound-import/batches/OBI-ROUTING-01')) {
        return jsonResponse({
          data: {
            batchId: 'OBI-ROUTING-01',
            status: 'previewed',
            sourceFilename: '路由测试出库.xlsx',
            templateType: 'manual_order',
            warehouse: { id: 'WH-ROUTING', name: '路由测试仓', matchedBy: '页面选择' },
            period: { start: '2026-07-01', end: '2026-07-01' },
            rowCount: 1,
            skippedRows: { total: 0, byReason: {} },
            unmatchedSkuCodes: [],
            unmatchedSkuMappings: [],
            unmatchedShops: [],
            validationErrors: [],
            matched: { rows: 1, skuCodes: 1, shops: 1 },
            overwriteImpact: { totalRows: 0, totalQuantity: 0, scopes: [] },
            confirmable: true
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '处理导入冲突' })).toBeInTheDocument();
    expect(await screen.findByText('路由测试出库.xlsx')).toBeInTheDocument();
    expect(await screen.findByText(/路由测试仓/)).toBeInTheDocument();
    expect(requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'GET', url: expect.stringMatching(/\/outbound-import\/batches\/OBI-ROUTING-01$/) })
      ])
    );
  });

  it('redirects both historical sales-dashboard URLs into the unified volume overview', () => {
    expect(matchRoute('/sales/dashboard')).toEqual({ from: '/sales/dashboard', to: '/sales/volume?view=overview', replace: true });
    expect(matchRoute('/sales-dashboard')).toEqual({ from: '/sales-dashboard', to: '/sales/volume?view=overview', replace: true });
  });

  it('blocks direct access to a route hidden by role page visibility', async () => {
    window.history.pushState({}, '', '/products');
    window.localStorage.setItem(
      'cogentia:user-preferences:U-LIMITED-01',
      JSON.stringify({ theme: 'dark', density: 'compact', reduceMotion: true })
    );
    setApiAuthToken('limited-page-token');
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-LIMITED-01',
            loginAccount: 'limited',
            name: '页面受限用户',
            roleId: 'limited',
            roleLabel: '页面受限角色',
            permissions: ['product.view', 'cost.field.view'],
            visiblePages: ['workbench.workbench'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.includes('/products')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('当前角色不能使用此功能，请联系系统管理员调整角色。')).toBeInTheDocument();
    expect(requests.some((request) => request.url.includes('/products'))).toBe(false);
    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
      expect(document.documentElement).toHaveAttribute('data-density', 'compact');
      expect(document.documentElement).toHaveAttribute('data-reduce-motion', 'true');
    });
  });

  it('blocks direct access to product details hidden by role page visibility', async () => {
    window.history.pushState({}, '', '/products/P-HIDDEN-01');
    setApiAuthToken('limited-product-detail-token');
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-LIMITED-PRODUCT-01',
            loginAccount: 'limited-product',
            name: '产品受限用户',
            roleId: 'limited_product',
            roleLabel: '产品受限角色',
            permissions: ['product.view'],
            visiblePages: ['workbench.workbench'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.includes('/products')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('当前角色不能使用此功能，请联系系统管理员调整角色。')).toBeInTheDocument();
    expect(requests.some((request) => request.url.includes('/products/P-HIDDEN-01'))).toBe(false);
  });

  it('allows supply chain to read the product center without granting product writes', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('supply-chain-product-token');
    const requests: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      requests.push(url);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-SCM-01',
            loginAccount: 'supply-chain',
            name: '供应链经理',
            roleId: 'supply_chain',
            roleLabel: '供应链经理',
            permissions: ['product.view'],
            visiblePages: null,
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({ data: { brands: [], categories: [], specifications: [], lifecycleStages: [], owners: [] } });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();
    await waitFor(() => expect(requests.some((url) => url.endsWith('/products/list-projection'))).toBe(true));
  });

  it('blocks direct access to goods details hidden by role page visibility', async () => {
    window.history.pushState({}, '', '/sales-units/SU-HIDDEN-01');
    setApiAuthToken('limited-goods-detail-token');
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-LIMITED-GOODS-01',
            loginAccount: 'limited-goods',
            name: '商品受限用户',
            roleId: 'limited_goods',
            roleLabel: '商品受限角色',
            permissions: ['salesUnit.view'],
            visiblePages: ['workbench.workbench'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.includes('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('当前角色未分配此页面，请联系系统管理员。')).toBeInTheDocument();
    expect(requests.some((request) => request.url.endsWith('/sales-units'))).toBe(false);
  });

  it('does not filter goods detail routes when role page visibility is unrestricted', async () => {
    window.history.pushState({}, '', '/sales-units/SU-VISIBLE-01');
    setApiAuthToken('unrestricted-goods-detail-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-UNRESTRICTED-GOODS-01',
            loginAccount: 'unrestricted-goods',
            name: '商品可见用户',
            roleId: 'unrestricted_goods',
            roleLabel: '商品可见角色',
            permissions: ['salesUnit.view'],
            visiblePages: null,
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({
          data: [
            {
              id: 'SU-VISIBLE-01',
              salesUnitId: 'SU-VISIBLE-01',
              salesUnitCode: 'SU-VISIBLE-01',
              name: '可见商品',
              productCode: 'P-VISIBLE-01',
              productName: '可见产品',
              componentsSummary: '可见组成',
              externalCodes: 'DY-VISIBLE',
              owner: 'U-GOODS-01 / 商品用户',
              listingStatus: '已上架',
              quoteStatus: '已生效',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    const detail = await screen.findByRole('dialog', { name: '货品详情' });
    expect(within(detail).getByText('可见商品')).toBeInTheDocument();
    expect(screen.queryByText('当前角色不能进入该路由')).not.toBeInTheDocument();
  });

  it('renders store management for inventory operators and loads platform shops', async () => {
    window.history.pushState({}, '', '/sales/shops');
    setApiAuthToken('inventory-token');
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-SCM-01',
            loginAccount: 'liuxiaoyang',
            name: '刘晓阳',
            roleId: 'supply_chain',
            roleLabel: '供应链经理',
            permissions: ['inventory.view', 'inventory.manage'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/capabilities')) {
        return jsonResponse({ data: { futureWriteApis: true } });
      }
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({
          data: [
            {
              id: 'SHOP-DY-FZGH',
              shopCode: 'SHOP-DY-FZGH',
              channel: 'douyin_shop',
              platform: '抖音店铺',
              shop: '馥植广荟官方旗舰店',
              owner: 'U-ECM-01 / 陈君权',
              skuMappings: 2,
              frontStoreUrl: '',
              importTemplate: '抖音店铺订单模板',
              salesReportScope: '抖音店铺销售报表',
              settlementEntity: '抖音',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ error: { code: 'FORBIDDEN' } }, 403);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    await waitFor(() => expect(screen.getByRole('heading', { name: '店铺管理' })).toBeInTheDocument());
    expect((await screen.findAllByText('SHOP-DY-FZGH')).length).toBeGreaterThan(0);
    expect(requests.some((request) => request.url.endsWith('/platform-shops'))).toBe(true);
  });

  it('shows shop creation time before actions, defaults oldest-first, and lets a system preference override it', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    const preferenceResponse = deferred<Response>();
    window.history.pushState({}, '', '/sales/shops');
    setRuntimeUser({
      id: 'U-SCM-01',
      label: '供应链经理',
      name: '刘晓阳',
      permissions: ['inventory.view'],
      roleId: 'supply_chain',
      source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({
          data: [
            {
              id: 'SHOP-NEWER',
              shopCode: 'A-NEWER',
              category: '自营',
              channel: 'online',
              platform: 'A平台',
              shop: '较新店铺',
              owner: 'U-ECM-01 / 陈君权',
              skuMappings: 1,
              frontStoreUrl: '',
              importTemplate: '',
              salesReportScope: '',
              settlementEntity: '',
              status: '启用',
              createdAt: '2026-07-12T00:00:00.000Z'
            },
            {
              id: 'SHOP-OLDER',
              shopCode: 'Z-OLDER',
              category: '渠道',
              channel: 'offline',
              platform: 'Z平台',
              shop: '较早店铺',
              owner: 'U-SCM-01 / 刘晓阳',
              skuMappings: 2,
              frontStoreUrl: '',
              importTemplate: '',
              salesReportScope: '',
              settlementEntity: '',
              status: '启用',
              createdAt: '2026-07-10T16:05:45.000Z'
            }
          ]
        });
      }
      if (url.endsWith('/platform-shop-aliases')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes('/table-preferences/') && url.includes('platform-shops.main')) {
        return preferenceResponse.promise;
      }
      if (url.includes('/table-preferences/')) {
        return jsonResponse({ data: { source: 'code', tableKey: 'other-table', value: null } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(
      <TablePreferenceProvider adapter={tablePreferenceAdapter}>
        <PlatformBrandPage route={route} />
      </TablePreferenceProvider>
    );

    await screen.findByText('较早店铺');
    const createdAtHeader = document.querySelector('th[data-column-key="createdAt"]') as HTMLTableCellElement;
    expect(createdAtHeader).toHaveTextContent('添加时间');
    const table = createdAtHeader.closest('table') as HTMLTableElement;
    const columnKeys = Array.from(table.querySelectorAll('thead th[data-column-key]'), (header) => header.getAttribute('data-column-key'));
    const rowTexts = () => Array.from(table.querySelectorAll('tbody tr'), (row) => row.textContent ?? '');
    expect(columnKeys.at(-1)).toBe('createdAt');
    expect(columnKeys).not.toContain('action');
    expect(rowTexts()[0]).toContain('较早店铺');
    expect(within(table).getByText('2026-07-11 00:05')).toBeInTheDocument();

    await act(async () => {
      preferenceResponse.resolve(
        jsonResponse({
          data: {
            source: 'system',
            tableKey: 'platform-shops.main',
            value: { columnOrder: [], sorts: [{ field: 'createdAt', direction: 'desc' }] }
          }
        })
      );
    });
    await waitFor(() => expect(rowTexts()[0]).toContain('较新店铺'));
  });

  it('guards the sales attribution route with sales.attribution.view before page fetches', async () => {
    window.history.pushState({}, '', '/sales/attribution');
    setApiAuthToken('sales-token');
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-SA-01',
            loginAccount: 'sales01',
            name: '销售同事',
            roleId: 'sales_assistant',
            roleLabel: '销售助理',
            permissions: ['sales.view'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('当前角色没有所需权限，请联系系统管理员。')).toBeInTheDocument();
    expect(screen.getByText('如需使用，请联系系统管理员调整角色权限。')).toBeInTheDocument();
    expect(requests.some((request) => request.url.includes('/sales-attributions'))).toBe(false);
  });

  it('guards the sales monthly stats route with salesMonthlyStats.view before page fetches', async () => {
    window.history.pushState({}, '', '/sales/monthly-stats');
    setApiAuthToken('sales-token');
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-SA-01',
            loginAccount: 'sales01',
            name: '销售同事',
            roleId: 'sales_assistant',
            roleLabel: '销售助理',
            permissions: ['sales.view'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('当前角色没有所需权限，请联系系统管理员。')).toBeInTheDocument();
    expect(requests.some((request) => request.url.includes('/sales-monthly-stats'))).toBe(false);
  });

  it('opens goods detail deep links in the goods detail drawer', async () => {
    window.history.pushState({}, '', '/sales-units/SU-BACKEND-01');
    setApiAuthToken('admin-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'salesUnit.view']
          }
        });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({
          data: [
            {
              id: 'SU-BACKEND-01',
              salesUnitId: 'SU-BACKEND-01',
              salesUnitCode: 'SU-BACKEND-01',
              name: '后端商品',
              productCode: 'P-COMBO-01',
              productName: '组合货品',
              componentsSummary: '后端组成',
              externalCodes: 'DY-BE',
              owner: 'U-ECM-01 / 陈君权',
              listingStatus: '已上架',
              quoteStatus: '已生效',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    const detail = await screen.findByRole('dialog', { name: '货品详情' });
    expect(within(detail).getByText('后端商品')).toBeInTheDocument();
    expect(within(detail).getByText('货品编号：SU-BACKEND-01')).toBeInTheDocument();
  });

  it('closes goods detail drawers when navigating from a deep link back to the list route', async () => {
    window.history.pushState({}, '', '/sales-units/SU-BACKEND-01');
    setApiAuthToken('admin-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'salesUnit.view']
          }
        });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({
          data: [
            {
              id: 'SU-BACKEND-01',
              salesUnitId: 'SU-BACKEND-01',
              salesUnitCode: 'SU-BACKEND-01',
              name: '后端商品',
              productCode: 'P-COMBO-01',
              productName: '组合货品',
              componentsSummary: '后端组成',
              externalCodes: 'DY-BE',
              owner: 'U-ECM-01 / 陈君权',
              listingStatus: '已上架',
              quoteStatus: '已生效',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('dialog', { name: '货品详情' })).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/goods' } }));
    });

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '货品详情' })).not.toBeInTheDocument());
    expect(window.location.pathname).toBe('/goods');
  });

  it('clears missing goods deep-link errors when returning to the list route', async () => {
    window.history.pushState({}, '', '/sales-units/SU-MISSING-99');
    setApiAuthToken('admin-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'salesUnit.view']
          }
        });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    await expectFloatingNotification('未找到货品 SU-MISSING-99');

    act(() => {
      window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/goods' } }));
    });

    await waitFor(() => expect(screen.queryByText('未找到货品 SU-MISSING-99')).not.toBeInTheDocument());
    expect(window.location.pathname).toBe('/goods');
  });

  it('clears missing goods deep-link errors after opening a valid SKU', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-units');
    if (!route) {
      throw new Error('Missing sales-units route fixture');
    }
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/sales-units')) {
        return jsonResponse({
          data: [
            {
              id: 'SU-BACKEND-01',
              salesUnitId: 'SU-BACKEND-01',
              salesUnitCode: 'SU-BACKEND-01',
              name: '后端商品',
              productCode: 'P-COMBO-01',
              productName: '组合货品',
              componentsSummary: '后端组成',
              externalCodes: 'DY-BE',
              owner: 'U-ECM-01 / 陈君权',
              listingStatus: '已上架',
              quoteStatus: '已生效',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage initialSalesUnitId="SU-MISSING-99" route={route} />);

    await expectFloatingNotification('未找到货品 SU-MISSING-99');
    fireEvent.click(screen.getAllByRole('row').at(-1)!);
    fireEvent.click(within(screen.getByRole('menu', { name: 'SU-BACKEND-01 操作选单' })).getByRole('menuitem', { name: '查看货品' }));

    await waitFor(() => expect(screen.queryByText('未找到货品 SU-MISSING-99')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: '货品详情' })).toBeInTheDocument();
  });

  it('pre-fills month-close workspace deep links from the path month and resets on the list route', async () => {
    window.history.pushState({}, '', '/month-close/2026-07');
    setApiAuthToken('admin-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-FIN-01',
            loginAccount: 'tina',
            name: 'Tina',
            roleId: 'finance',
            roleLabel: '财务',
            permissions: ['dashboard.view', 'monthClose.view']
          }
        });
      }
      if (url.endsWith('/capabilities')) {
        return jsonResponse({ data: { futureWriteApis: true } });
      }
      if (url.endsWith('/month-close/2026-07')) {
        return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('button', { name: /月份.*2026-07/ })).toHaveAttribute('value', '2026-07');
    expect(screen.getByRole('heading', { name: '月结记录' })).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/month-close' } }));
    });

    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    await waitFor(() => expect(screen.getByRole('button', { name: new RegExp(`月份.*${currentMonth}`) })).toHaveAttribute('value', currentMonth));
    expect(window.location.pathname).toBe('/month-close');
  });

  it('loads enabled backend capabilities for sales data import and shop settlement controls', async () => {
    window.history.pushState({}, '', '/sales/data-import');
    setApiAuthToken('sales-settlement-capability-token');
    const requests: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      requests.push(url);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-SA-01',
            loginAccount: 'wangjiaojiao',
            name: '王娇娇',
            roleId: 'sales_assistant',
            roleLabel: '销售助理',
            permissions: ['sales.view', 'salesData.view', 'dealerPrice.manage']
          }
        });
      }
      if (url.endsWith('/capabilities')) {
        return jsonResponse({ data: { futureWriteApis: true } });
      }
      if (url.endsWith('/sales-data/readiness')) {
        return jsonResponse({ data: { platformOrders: 0, stagedOrders: 0, postedOrders: 0, blockingExceptions: 0 } });
      }
      if (url.endsWith('/sales-data/tasks') || url.endsWith('/inventory/warehouses') || url.endsWith('/warehouse-sales-rules')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({
          data: [
            {
              id: 'SHOP-CAPABILITY-DEALER',
              shopCode: 'SHOP-CAPABILITY-DEALER',
              channel: 'manual',
              category: '渠道',
              shopType: 'unclassified',
              platform: '手工渠道',
              shop: '能力测试店铺',
              owner: 'U-ECM-01 / 陈君权',
              skuMappings: 0,
              frontStoreUrl: '',
              importTemplate: '',
              salesReportScope: '',
              settlementEntity: '',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.endsWith('/platform-shop-aliases')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '销售数据导入中心' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '新增仓库规则' })).toBeEnabled();
    expect(requests.filter((url) => url.endsWith('/capabilities'))).toHaveLength(1);

    act(() => {
      window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/sales/shops' } }));
    });

    const shopRow = await screen.findByRole('row', { name: /能力测试店铺.*待确认类型.*手工渠道.*SHOP-CAPABILITY-DEALER/ });
    fireEvent.click(shopRow);
    expect(screen.getByRole('menuitem', { name: '设置店铺类型' })).toBeInTheDocument();
    expect(requests.filter((url) => url.endsWith('/capabilities'))).toHaveLength(1);
  });

  it('uses backend capabilities to replace unavailable month-close and commission writes with one read-only state', async () => {
    window.history.pushState({}, '', '/month-close');
    setApiAuthToken('finance-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-FIN-01',
            loginAccount: 'tina',
            name: 'Tina',
            roleId: 'finance',
            roleLabel: '财务',
            permissions: ['dashboard.view', 'monthClose.view', 'performance.view']
          }
        });
      }
      if (url.endsWith('/capabilities')) {
        return jsonResponse({ data: { futureWriteApis: false } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '月结记录' })).toBeInTheDocument();
      expect(screen.getByText('当前仅支持查看，编辑功能尚未开放。')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '锁定月份' })).not.toBeInTheDocument();
    });

    act(() => {
      window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/performance' } }));
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '业绩与提成' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /新增|保存|结算/ })).not.toBeInTheDocument();
    });
  });

  it('does not misreport a capabilities request failure as a disabled environment', async () => {
    window.history.pushState({}, '', '/month-close');
    setApiAuthToken('finance-token');
    let capabilityCalls = 0;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-FIN-01',
            loginAccount: 'tina',
            name: 'Tina',
            roleId: 'finance',
            roleLabel: '财务',
            permissions: ['dashboard.view', 'monthClose.view']
          }
        });
      }
      if (url.endsWith('/capabilities')) {
        capabilityCalls += 1;
        return capabilityCalls === 1
          ? jsonResponse({ error: { code: 'CAPABILITY_DOWN', message: '能力接口不可用' } }, 500)
          : jsonResponse({ data: { futureWriteApis: false } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText(/暂时无法确认页面状态/)).toBeInTheDocument();
    expect(screen.queryByText('当前仅支持查看，编辑功能尚未开放。')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByText('当前仅支持查看，编辑功能尚未开放。')).toBeInTheDocument();
    expect(capabilityCalls).toBe(2);
  });

  it.each([true, false])('reads month-close history and preflight without write actions (history: %s)', async (hasHistory) => {
    const route = routeDefinitions.find((item) => item.id === 'month-close')!;
    setRuntimePermissions(['monthClose.view']);
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method ?? 'GET', url });
      if (url.endsWith('/month-close/2026-07/preflight')) {
        return jsonResponse({ data: { settlementMonth: '2026-07', locked: true, canClose: true, confirmedImportBatches: 1, pendingImportBatches: 0, totalOrders: 2, assignedOrders: 2, unassignedOrders: 0, missingOrderNumberLines: 0, latestConfirmedAt: null, blockers: [] } });
      }
      if (url.endsWith('/month-close/2026-07') && hasHistory) {
        return jsonResponse({ data: { id: 'MC-HISTORY-07', settlementMonth: '2026-07', locked: true, status: '历史快照', lockedBy: '历史操作人' } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;
    render(<MonthClosePage initialSettlementMonth="2026-07" route={route} />);
    expect(await screen.findByText(hasHistory ? '记录编号：MC-HISTORY-07' : '无历史月结记录')).toBeInTheDocument();
    expect(await screen.findByText('已确认导入 1 个 · 订单 2 个 · 已归属 2 个 · 未归属 0 个')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认月结' })).not.toBeInTheDocument();
    expect(screen.queryByText('锁账状态')).not.toBeInTheDocument();
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
    expect(requests.some((request) => request.url.endsWith('/month-close/2026-07'))).toBe(true);
    expect(requests.some((request) => request.url.endsWith('/month-close/2026-07/preflight'))).toBe(true);
  });

  it.each(['verified', 'unverified', 'legacy'] as const)('shows persistent month-close coverage status for %s responses', async (mode) => {
    const route = routeDefinitions.find((item) => item.id === 'month-close')!;
    setRuntimePermissions(['monthClose.view']);
    globalThis.fetch = (async (input) => {
      if (String(input).endsWith('/preflight')) return jsonResponse({ data: {
        settlementMonth: '2026-07', canClose: false, confirmedImportBatches: 1, totalOrders: 2, assignedOrders: 1, unassignedOrders: 1,
        blockers: ['仍有订单未归属'], warnings: ['请核对迟到来源'],
        ...(mode === 'legacy' ? {} : { coverage: { verified: mode === 'verified', status: mode === 'verified' ? 'verified_expected_coverage' : 'unverified_expected_coverage', reasonCodes: [], reason: mode === 'verified' ? '应到仓库和业务日已核对' : '缺少应到仓库清单' } })
      } });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;
    render(<MonthClosePage initialSettlementMonth="2026-07" route={route} />);
    expect(await screen.findByText(mode === 'verified' ? '覆盖已核验' : '覆盖未核验')).toBeInTheDocument();
    expect(screen.getByText(mode === 'verified' ? '应到仓库和业务日已核对' : mode === 'unverified' ? '缺少应到仓库清单' : '当前响应未提供覆盖核验依据。')).toBeInTheDocument();
    if (mode === 'verified') expect(screen.queryByText('覆盖未核验，不可作为正式全仓日报。')).not.toBeInTheDocument();
    else expect(screen.getByText('覆盖未核验，不可作为正式全仓日报。')).toBeInTheDocument();
    expect(screen.getByText('请核对迟到来源')).toBeInTheDocument();
    expect(screen.getByText('仍有订单未归属。')).toBeInTheDocument();
    expect(screen.getByText('已确认导入 1 个 · 订单 2 个 · 已归属 1 个 · 未归属 1 个')).toBeInTheDocument();
  });

  it('does not mistake a history read failure for an absent month-close record', async () => {
    const route = routeDefinitions.find((item) => item.id === 'month-close')!;
    setRuntimePermissions(['monthClose.view']);
    globalThis.fetch = (async (input) => {
      if (String(input).endsWith('/preflight')) {
        return jsonResponse({ data: { settlementMonth: '2026-07', canClose: true, confirmedImportBatches: 1, totalOrders: 2, assignedOrders: 2, unassignedOrders: 0, blockers: [] } });
      }
      return jsonResponse({ error: { code: 'INTERNAL_ERROR' } }, 500);
    }) as typeof fetch;
    render(<MonthClosePage initialSettlementMonth="2026-07" route={route} />);
    expect(await screen.findByText('历史月结记录读取失败。')).toBeInTheDocument();
    expect(await screen.findByText('已确认导入 1 个 · 订单 2 个 · 已归属 2 个 · 未归属 0 个')).toBeInTheDocument();
    expect(screen.queryByText('无历史月结记录')).not.toBeInTheDocument();
  });

  it('applies source route role gating after source pages move under sales operations', async () => {
    window.history.pushState({}, '', '/sources/attribution');
    setApiAuthToken('finance-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-FIN-01',
            loginAccount: 'tina',
            name: 'Tina',
            roleId: 'finance',
            roleLabel: '财务',
            permissions: ['dashboard.view', 'performance.view']
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('无权限查看')).toBeInTheDocument();
    expect(screen.getByText('当前角色不能使用此功能，请联系系统管理员调整角色。')).toBeInTheDocument();
  });

  it('allows seeded sales assistant permissions to open source routes under sales operations', async () => {
    window.history.pushState({}, '', '/sources/attribution');
    setApiAuthToken('sales-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-SA-01',
            loginAccount: 'sales-assistant',
            name: '王娇娇',
            roleId: 'sales_assistant',
            roleLabel: '销售助理',
            permissions: ['dashboard.view', 'sales.view', 'quote.view'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '业绩归属配置' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '销售运营中心' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('无权限查看')).not.toBeInTheDocument();
  });

  it('gates the data import settings route on api.view', async () => {
    window.history.pushState({}, '', '/integration/import-templates');
    setApiAuthToken('sales-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-SALES-01',
            loginAccount: 'sales01',
            name: '销售同事',
            roleId: 'sales_operator',
            roleLabel: '销售运营',
            permissions: ['dashboard.view', 'sales.view', 'sales.import'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('无权限查看')).toBeInTheDocument();
    expect(screen.getByText('当前角色没有所需权限，请联系系统管理员。')).toBeInTheDocument();
    expect(screen.getByText('如需使用，请联系系统管理员调整角色权限。')).toBeInTheDocument();
  });

  it('renders the data import settings route for integration viewers', async () => {
    window.history.pushState({}, '', '/integration/import-templates');
    setApiAuthToken('integration-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-OPS-01',
            loginAccount: 'ops01',
            name: '运营同事',
            roleId: 'ops_admin',
            roleLabel: '运营管理员',
            permissions: ['dashboard.view', 'api.view'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '数据导入设置' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '字段规范' })).toBeInTheDocument();
    expect(screen.queryByText('当前角色不能进入该路由')).not.toBeInTheDocument();
  });

  it('keeps the paused platform connector route read-only and points users to outbound data', async () => {
    window.history.pushState({}, '', '/integration/connectors');
    setApiAuthToken('integration-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ECOMMERCE-01',
            loginAccount: 'ecommerce01',
            name: '电商经理',
            roleId: 'ecommerce_manager',
            roleLabel: '电商经理',
            permissions: ['dashboard.view', 'integration.view', 'salesData.view'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '平台连接中心暂未开放' })).toBeInTheDocument();
    expect(screen.getByText(/销售额和销量统一以已确认的仓库出库数据为准/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '前往出库数据导入' })).toBeInTheDocument();
    expect(screen.queryByText('选择平台')).not.toBeInTheDocument();
  });

  it('loads and persists goods center sales units through the API', async () => {
    const route = routeDefinitions.find((item) => item.id === 'goods');
    if (!route) {
      throw new Error('goods route is missing');
    }
    setRuntimePermissions(['salesUnit.edit', 'product.view', 'export.excel']);
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    const createGoodsResponse = deferred<Response>();
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/master-data-corrections/goods') && method === 'GET') {
        return jsonResponse({
          data: [{
            taskId: 'MDC-001', persisted: true, goodsId: 'SU-BACKEND-01', goodsCode: 'SU-API-01', goodsName: '后端商品',
            sourceBatchId: 'OBI-001', status: 'pending', components: [], productRequests: [], createdAt: '2026-08-11', updatedAt: '2026-08-11'
          }]
        });
      }
      if (url.endsWith('/goods/product-options') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/goods') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'SU-BACKEND-01',
              salesUnitId: 'SU-BACKEND-01',
              salesUnitCode: 'SU-API-01',
              name: '后端商品',
              productId: 'P-COMBO-01',
              productCode: 'P-COMBO-01',
              productName: '组合货品',
              componentsSummary: '后端组成',
              externalCodes: 'DY-BE/TM-BE',
              warehouseCodeCount: 0,
              owner: 'U-ECM-01 / 陈君权',
              listingStatus: '已上架',
              status: '启用',
              codeReviewStatus: 'pending',
              codeReviewLabel: '待校正货品编号与组成产品'
            },
            {
              id: 'SU-BACKEND-02',
              salesUnitId: 'SU-BACKEND-02',
              salesUnitCode: 'GOODS-CONFIRMED-01',
              name: '已维护货品',
              status: '启用',
              codeReviewStatus: 'confirmed',
              codeReviewLabel: '已人工校正'
            },
            {
              id: 'SU-LEGACY-ARCHIVED',
              salesUnitId: 'SU-LEGACY-ARCHIVED',
              salesUnitCode: 'SU-LEGACY-ARCHIVED',
              name: '已归档旧占位货品',
              status: '已归档'
            }
          ]
        });
      }
      if (url.endsWith('/products') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              productId: 'P-COMBO-01',
              productCode: 'P-COMBO-01',
              productName: '组合货品',
              status: '启用'
            },
            {
              productId: 'P-COMBO-02',
              productCode: 'P-COMBO-02',
              productName: '加赠产品',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [],
            categories: [],
            specifications: [],
            lifecycleStages: [],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }],
            salesUnitOwners: [
              { id: 'U-ECM-01', name: '陈君权', role: '电商经理', label: 'U-ECM-01 / 陈君权', status: '启用' },
              { id: 'U-SCM-01', name: '刘晓阳', role: '供应链经理', label: 'U-SCM-01 / 刘晓阳', status: '启用' }
            ]
          }
        });
      }
      if (url.endsWith('/goods') && method === 'POST') {
        return createGoodsResponse.promise;
      }
      if (url.endsWith('/goods/SU-CREATED-01') && method === 'PATCH') {
        return jsonResponse({
          data: {
            id: 'SU-CREATED-01',
            salesUnitId: 'SU-CREATED-01',
            salesUnitCode: 'SU-TAB-01',
            name: '组合装商品',
            components: [
              { productId: 'P-COMBO-01', productCode: 'P-COMBO-01', productName: '组合货品', quantity: 2 },
              { productId: 'P-COMBO-02', productCode: 'P-COMBO-02', productName: '加赠产品', quantity: 1 }
            ],
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '停用',
            status: '停用'
          }
        });
      }
      if (url.endsWith('/master-data-corrections/goods/SU-CREATED-01/product-requests') && method === 'POST') {
        return jsonResponse({ data: {
          requestId: 'PCR-TEMP-001',
          requestedName: '新赠品',
          quantity: 3,
          goods: {
            id: 'SU-CREATED-01',
            salesUnitId: 'SU-CREATED-01',
            salesUnitCode: 'SU-TAB-01',
            name: '组合装商品',
            components: [
              { productId: 'P-COMBO-01', productCode: 'P-COMBO-01', productName: '组合货品', quantity: 2 },
              { productId: 'P-COMBO-02', productCode: 'P-COMBO-02', productName: '加赠产品', quantity: 1 }
            ],
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '停用',
            status: '停用',
            codeReviewStatus: 'pending'
          }
        } }, 201);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    expect(screen.getByRole('heading', { level: 1, name: '货品列表' })).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: '待校正 (1)' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '全部货品 (2)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '已归档 (1)' })).toBeInTheDocument();
    const goodsSummary = screen.getByRole('region', { name: '货品资料面板' });
    expect(goodsSummary).toHaveClass('ds-summary-panel');
    expect(within(goodsSummary).getByText('全部货品')).toBeInTheDocument();
    expect(within(goodsSummary).getByText('待校正货品')).toBeInTheDocument();
    expect(within(goodsSummary).getByText('已人工确认')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: '待校正货品' })).toBeInTheDocument();
    expect(screen.queryByText('商品总数')).not.toBeInTheDocument();
    expect(screen.queryByText('仓库SKU编码')).not.toBeInTheDocument();
    expect(screen.queryByText('组成货品')).not.toBeInTheDocument();
    expect(screen.queryByText('已上架商品')).not.toBeInTheDocument();
    expect(screen.queryByText('渠道报价关系')).not.toBeInTheDocument();
    expect(screen.queryByText('报价状态')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /清单/ })).not.toBeInTheDocument();
    expect(await screen.findByText('SU-API-01')).toBeInTheDocument();
    expect(visibleColumnHeaderLabels().slice(0, 6)).toEqual(['货品编号', '货品名称', '组成产品', '校正状态', '销售状态', '维护负责人']);
    const pendingRow = screen.getByText('SU-API-01').closest('tr');
    expect(pendingRow).toHaveAttribute('data-status', 'pending');
    expect(within(pendingRow as HTMLElement).getByText('待校正货品编号与组成产品')).toBeInTheDocument();
    expect(screen.queryByText('GOODS-CONFIRMED-01')).not.toBeInTheDocument();
    expect(screen.queryByText('SU-LEGACY-ARCHIVED')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '处理待校正' }));
    expect(await screen.findByRole('heading', { level: 2, name: '待校正处理' })).toBeInTheDocument();
    expect(await screen.findByText('电商经理处理货品校正')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '全部货品 (2)' }));
    expect(await screen.findByText('GOODS-CONFIRMED-01')).toBeInTheDocument();
    expect(screen.queryByText('SU-LEGACY-ARCHIVED')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '已归档 (1)' }));
    expect(await screen.findByText('SU-LEGACY-ARCHIVED')).toBeInTheDocument();
    expect(screen.queryByText('SU-API-01')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '待校正 (1)' }));

    fireEvent.click(screen.getByRole('button', { name: '新增货品' }));
    const createDialog = screen.getByRole('dialog');
    expect(within(createDialog).getByLabelText('销售状态')).toHaveValue('停用');
    expect(within(createDialog).queryByLabelText('渠道发布状态')).not.toBeInTheDocument();
    expect(within(createDialog).queryByLabelText('资料状态')).not.toBeInTheDocument();
    fireEvent.change(within(createDialog).getByLabelText('货品名称'), { target: { value: '组合装商品' } });
    expect(
      Array.from(createDialog.querySelectorAll('.core-page__write-grid > .ds-field > label'))
        .map((label) => label.textContent)
        .slice(0, 2)
    ).toEqual(['货品名称', '货品编号']);
    expect(within(createDialog).getByLabelText('货品编号')).toBeInTheDocument();
    const createOwnerSelect = within(createDialog).getByRole('combobox', { name: '维护负责人' });
    expect(createOwnerSelect).toHaveTextContent('U-ECM-01 / 陈君权');
    fireEvent.click(createOwnerSelect);
    expect(screen.getByRole('option', { name: 'U-ECM-01 / 陈君权' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'U-SCM-01 / 刘晓阳' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'U-PM-01 / 蔡燕' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'U-ECM-01 / 陈君权' }));
    fireEvent.change(within(createDialog).getByLabelText('货品编号'), { target: { value: 'SU-TAB-01' } });
    addCompositionRow(createDialog, 'P-COMBO-01', '2');
    addCompositionRow(createDialog, 'P-COMBO-02', '1');
    expect(within(createDialog).getByRole('checkbox', { name: /组合货品.*P-COMBO-01/i })).toBeChecked();
    expect(within(createDialog).getByRole('checkbox', { name: /加赠产品.*P-COMBO-02/i })).toBeChecked();
    const componentRow = within(createDialog).getByRole('checkbox', { name: /组合货品.*P-COMBO-01/i }).closest('.core-page__component-row');
    expect(componentRow).toHaveClass('core-page__component-row');
    expect(cssRule('.core-page__component-row')).toContain('grid-template-columns: minmax(220px, 360px) max-content');
    expect(cssRule('.core-page__component-row')).toContain('justify-content: start');
    expect(cssRule('.core-page__component-row')).toContain('gap: var(--space-2)');
    expect(componentRow?.querySelector('.sales-unit-form-controls__quantity-stepper')).toBeInTheDocument();
    expect(within(componentRow as HTMLElement).getByRole('spinbutton', { name: '件数' })).toHaveValue(2);
    expect(within(componentRow as HTMLElement).getByRole('spinbutton', { name: '件数' })).toHaveAttribute('step', '1');
    expect(within(componentRow as HTMLElement).queryByRole('button', { name: '减少件数' })).not.toBeInTheDocument();
    expect(within(componentRow as HTMLElement).queryByRole('button', { name: '增加件数' })).not.toBeInTheDocument();
    expect(within(createDialog).queryByLabelText('仓库SKU编码')).not.toBeInTheDocument();
    fireEvent.click(within(createDialog).getByRole('button', { name: '新增货品' }));

    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/goods',
          body: expect.objectContaining({
            goodsCode: 'SU-TAB-01',
            goodsName: '组合装商品',
            listingStatus: '停用',
            goodsStatus: '停用',
            owner: 'U-ECM-01',
            goodsComponents: [
              { legacyProductId: 'P-COMBO-01', goodsCode: 'P-COMBO-01', goodsName: '组合货品', quantity: 2 },
              { legacyProductId: 'P-COMBO-02', goodsCode: 'P-COMBO-02', goodsName: '加赠产品', quantity: 1 }
            ]
          })
        })
      )
    );
    expect(within(createDialog).getByRole('button', { name: '新增货品' })).toBeDisabled();
    expect(within(createDialog).getByRole('button', { name: '新增货品' })).toHaveAttribute('aria-busy', 'true');
    expect(within(createDialog).getByRole('button', { name: '取消' })).toBeDisabled();
    fireEvent.click(within(createDialog).getByRole('button', { name: '新增货品' }));
    expect(requests.filter((request) => request.method === 'POST' && request.url.endsWith('/goods'))).toHaveLength(1);

    await act(async () => {
      createGoodsResponse.resolve(
        jsonResponse({
          data: {
            id: 'SU-CREATED-01',
            salesUnitId: 'SU-CREATED-01',
            salesUnitCode: 'SU-TAB-01',
            name: '组合装商品',
            productId: '',
            productCode: '',
            productName: '',
            components: [
              { productId: 'P-COMBO-01', productCode: 'P-COMBO-01', productName: '组合货品', quantity: 2 },
              { productId: 'P-COMBO-02', productCode: 'P-COMBO-02', productName: '加赠产品', quantity: 1 }
            ],
            componentsSummary: '组合货品 × 2 + 加赠产品 × 1',
            externalCodes: '',
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '停用',
            status: '停用'
          }
        }, 201)
      );
    });
    expect(await screen.findByText('SU-TAB-01')).toBeInTheDocument();

    fireEvent.click(screen.getByText('SU-TAB-01'));
    const actionMenu = screen.getByRole('menu', { name: 'SU-TAB-01 操作选单' });
    expect(within(actionMenu).getByRole('menuitem', { name: '查看货品' })).toBeInTheDocument();
    fireEvent.scroll(window);
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'SU-TAB-01 操作选单' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByText('SU-TAB-01'));
    fireEvent.click(within(screen.getByRole('menu', { name: 'SU-TAB-01 操作选单' })).getByRole('menuitem', { name: '编辑货品' }));
    const editDialog = screen.getByRole('dialog', { name: '编辑货品' });
    expect(screen.queryByRole('dialog', { name: '货品详情' })).not.toBeInTheDocument();
    expect(within(editDialog).getByText('组成产品')).toBeInTheDocument();
    expect(within(editDialog).queryByText('仓库SKU编码')).not.toBeInTheDocument();
    expect(within(editDialog).getByRole('checkbox', { name: /组合货品.*P-COMBO-01/i })).toBeChecked();
    expect(within(editDialog).getByRole('checkbox', { name: /加赠产品.*P-COMBO-02/i })).toBeChecked();
    expect(within(editDialog).getByText('新增临时产品时只填写名称和组成数量；保存后申请会进入产品中心，正式编码和详细资料由产品经理补齐。')).toBeInTheDocument();
    fireEvent.click(within(editDialog).getByRole('button', { name: '新增临时产品' }));
    const temporaryProductName = within(editDialog).getByLabelText('临时产品名称');
    fireEvent.change(temporaryProductName, { target: { value: '新赠品' } });
    const temporaryProductRow = temporaryProductName.closest('.core-page__temporary-product-row');
    fireEvent.change(within(temporaryProductRow as HTMLElement).getByRole('spinbutton', { name: '组成数量' }), { target: { value: '3' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: '保存货品' }));
    await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/master-data-corrections/goods/SU-CREATED-01/product-requests',
      body: {
        requestedName: '新赠品',
        quantity: 3,
        goodsName: '组合装商品',
        goodsCode: 'SU-TAB-01',
        owner: 'U-ECM-01',
        components: [
          { kind: 'product', productId: 'P-COMBO-01', quantity: 2 },
          { kind: 'product', productId: 'P-COMBO-02', quantity: 1 }
        ]
      }
    })));
    expect(requests.some((request) => request.method === 'PATCH' && request.url.endsWith('/goods/SU-CREATED-01'))).toBe(false);
    expect(screen.getByRole('tab', { name: /待校正/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows goods creation time before actions, defaults oldest-first, and lets a personal preference override it', async () => {
    const route = routeDefinitions.find((item) => item.id === 'goods');
    if (!route) {
      throw new Error('goods route is missing');
    }
    const preferenceResponse = deferred<Response>();
    window.history.pushState({}, '', '/goods');
    setRuntimeUser({
      id: 'U-ECM-01',
      label: '电商经理',
      name: '陈君权',
      permissions: ['salesUnit.view'],
      roleId: 'ecommerce_manager',
      source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/goods')) {
        return jsonResponse({
          data: [
            {
              id: 'SU-NEWER',
              salesUnitId: 'A-NEWER',
              salesUnitCode: 'A-NEWER',
              name: '较新商品',
              componentsSummary: '组合 A',
              owner: 'U-ECM-01 / 陈君权',
              listingStatus: '启用',
              status: '启用',
              createdAt: '2026-07-12T00:00:00.000Z'
            },
            {
              id: 'SU-OLDER',
              salesUnitId: 'Z-OLDER',
              salesUnitCode: 'Z-OLDER',
              name: '较早商品',
              componentsSummary: '组合 Z',
              owner: 'U-SCM-01 / 刘晓阳',
              listingStatus: '启用',
              status: '启用',
              createdAt: '2026-07-10T16:05:45.000Z'
            }
          ]
        });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({ data: { brands: [], categories: [], specifications: [], lifecycleStages: [], owners: [], salesUnitOwners: [] } });
      }
      if (url.includes('/table-preferences/') && url.includes('sales-units.main')) {
        return preferenceResponse.promise;
      }
      if (url.includes('/table-preferences/')) {
        return jsonResponse({ data: { source: 'code', tableKey: 'goods-table', value: null } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(
      <TablePreferenceProvider adapter={tablePreferenceAdapter}>
        <SkuChannelPage route={route} />
      </TablePreferenceProvider>
    );

    await screen.findByText('较早商品');
    const createdAtHeader = document.querySelector('th[data-column-key="createdAt"]') as HTMLTableCellElement;
    expect(createdAtHeader).toHaveTextContent('添加时间');
    const table = createdAtHeader.closest('table') as HTMLTableElement;
    const columnKeys = Array.from(table.querySelectorAll('thead th[data-column-key]'), (header) => header.getAttribute('data-column-key'));
    const rowTexts = () => Array.from(table.querySelectorAll('tbody tr'), (row) => row.textContent ?? '');
    expect(columnKeys.at(-1)).toBe('createdAt');
    expect(columnKeys).not.toContain('action');
    expect(rowTexts()[0]).toContain('较早商品');
    expect(within(table).getByText('2026-07-11 00:05')).toBeInTheDocument();

    fireEvent.click(within(table).getByText('较早商品').closest('tr')!);
    const readOnlyMenu = screen.getByRole('menu', { name: 'Z-OLDER 操作选单' });
    expect(within(readOnlyMenu).getByRole('menuitem', { name: '编辑货品' })).toBeDisabled();
    fireEvent.click(within(readOnlyMenu).getByRole('menuitem', { name: '查看货品' }));
    const readOnlyDetail = screen.getByRole('dialog', { name: '货品详情' });
    expect(within(readOnlyDetail).queryByRole('button', { name: '编辑货品' })).not.toBeInTheDocument();
    fireEvent.click(within(readOnlyDetail).getAllByRole('button', { name: '关闭' }).at(-1)!);

    await act(async () => {
      preferenceResponse.resolve(
        jsonResponse({
          data: {
            source: 'personal',
            tableKey: 'sales-units.main',
            value: { columnOrder: [], sorts: [{ field: 'createdAt', direction: 'desc' }] }
          }
        })
      );
    });
    await waitFor(() => expect(rowTexts()[0]).toContain('较新商品'));
  });


  it('normalizes manually typed product codes before creating goods center sales units', async () => {
    const route = routeDefinitions.find((item) => item.id === 'goods');
    if (!route) {
      throw new Error('goods route is missing');
    }
    setRuntimePermissions(['salesUnit.edit', 'product.view']);
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, url, body });
      if (url.endsWith('/goods') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/products') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              productId: 'P-COMBO-01',
              productCode: ' p-combo-01 ',
              productName: '组合货品',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/goods') && method === 'POST') {
        return jsonResponse({
          data: {
            id: 'SU-NORMALIZED-01',
            salesUnitId: 'SU-NORMALIZED-01',
            salesUnitCode: 'SU-NORMALIZED-01',
            name: '规范化关联商品',
            productId: 'P-COMBO-01',
            productCode: 'P-COMBO-01',
            productName: '组合货品',
            componentsSummary: '',
            externalCodes: '',
            owner: '',
            listingStatus: '暂停销售',
            status: '停用'
          }
        }, 201);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    await screen.findByRole('heading', { level: 1, name: '货品列表' });
    fireEvent.click(screen.getByRole('button', { name: '新增货品' }));
    const createDialog = screen.getByRole('dialog');
    fireEvent.change(within(createDialog).getByLabelText('货品编号'), { target: { value: 'SU-NORMALIZED-01' } });
    fireEvent.change(within(createDialog).getByLabelText('货品名称'), { target: { value: '规范化关联商品' } });
    addCompositionRow(createDialog, '  p-combo-01  ');
    fireEvent.click(within(createDialog).getByRole('button', { name: '新增货品' }));

    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/goods',
          body: expect.objectContaining({
            goodsCode: 'SU-NORMALIZED-01',
            goodsName: '规范化关联商品',
            goodsComponents: [
              { legacyProductId: 'P-COMBO-01', goodsCode: 'P-COMBO-01', goodsName: '组合货品', quantity: 1 }
            ]
          })
        })
      )
    );
    expect(await screen.findByText('SU-NORMALIZED-01')).toBeInTheDocument();
  });

  it('allows empty composition and prevents arbitrary product-code entry when creating goods center sales units', async () => {
    const route = routeDefinitions.find((item) => item.id === 'goods');
    if (!route) {
      throw new Error('goods route is missing');
    }
    setRuntimePermissions(['salesUnit.edit', 'product.view']);
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/goods') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/products') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              productId: 'P-COMBO-01',
              productCode: 'P-COMBO-01',
              productName: '组合货品',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/goods') && method === 'POST') {
        return jsonResponse({
          data: {
            id: 'SU-UNKNOWN-01',
            salesUnitId: 'SU-UNKNOWN-01',
            salesUnitCode: 'SU-UNKNOWN-01',
            name: '未选组成商品',
            productId: '',
            productCode: '',
            productName: '',
            components: [],
            componentsSummary: '',
            externalCodes: '',
            owner: '',
            listingStatus: '暂停销售',
            status: '停用'
          }
        }, 201);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    await screen.findByRole('heading', { level: 1, name: '货品列表' });
    fireEvent.click(screen.getByRole('button', { name: '新增货品' }));
    const createDialog = screen.getByRole('dialog');
    fireEvent.change(within(createDialog).getByLabelText('货品编号'), { target: { value: 'SU-UNKNOWN-01' } });
    fireEvent.change(within(createDialog).getByLabelText('货品名称'), { target: { value: '未选组成商品' } });
    expect(within(createDialog).getByRole('checkbox', { name: /组合货品.*P-COMBO-01/i })).toBeInTheDocument();
    expect(within(createDialog).queryByRole('checkbox', { name: /MISSING-CODE-01/i })).not.toBeInTheDocument();
    expect(within(createDialog).queryByRole('combobox', { name: '组合货品' })).not.toBeInTheDocument();
    fireEvent.click(within(createDialog).getByRole('button', { name: '新增货品' }));

    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/goods',
          body: expect.objectContaining({
            goodsCode: 'SU-UNKNOWN-01',
            goodsName: '未选组成商品',
            goodsComponents: []
          })
        })
      )
    );
  });

  it('does not offer product codes that only exist on another sales unit as composition choices', async () => {
    const route = routeDefinitions.find((item) => item.id === 'goods');
    if (!route) {
      throw new Error('goods route is missing');
    }
    setRuntimePermissions(['salesUnit.edit', 'product.view']);
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/goods') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'SU-ORPHAN-ROW',
              salesUnitId: 'SU-ORPHAN-ROW',
              salesUnitCode: 'SU-ORPHAN-ROW',
              name: '孤儿关联商品',
              productId: '',
              productCode: 'ORPHAN-CODE-01',
              productName: '',
              componentsSummary: '未配置组成产品',
              externalCodes: '',
              owner: '',
              listingStatus: '暂停销售',
              status: '停用'
            }
          ]
        });
      }
      if (url.endsWith('/products') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              productId: 'P-COMBO-01',
              productCode: 'P-COMBO-01',
              productName: '组合货品',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/goods') && method === 'POST') {
        return jsonResponse({
          data: {
            id: 'SU-ORPHAN-COPY',
            salesUnitId: 'SU-ORPHAN-COPY',
            salesUnitCode: 'SU-ORPHAN-COPY',
            name: '复用已有产品商品',
            productId: 'P-COMBO-01',
            productCode: 'P-COMBO-01',
            productName: '组合货品',
            components: [{ productId: 'P-COMBO-01', productCode: 'P-COMBO-01', productName: '组合货品', quantity: 1 }],
            componentsSummary: '组合货品 × 1',
            externalCodes: '',
            owner: '',
            listingStatus: '暂停销售',
            status: '停用'
          }
        }, 201);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    expect(await screen.findByText('SU-ORPHAN-ROW')).toBeInTheDocument();
    const unconfiguredRow = screen.getByText('SU-ORPHAN-ROW').closest('tr');
    const unconfiguredBadge = within(unconfiguredRow as HTMLElement).getByText('还未配置').closest('[data-testid="status-badge"]');
    expect(unconfiguredBadge).toHaveAttribute('data-status', 'warning');
    fireEvent.click(unconfiguredRow as HTMLElement);
    fireEvent.click(within(screen.getByRole('menu', { name: 'SU-ORPHAN-ROW 操作选单' })).getByRole('menuitem', { name: '查看货品' }));
    const detail = await screen.findByRole('dialog', { name: '货品详情' });
    const goodsDetailSummary = within(detail).getByRole('region', { name: '货品概览' });
    expect(goodsDetailSummary).toHaveClass('ds-summary-panel');
    expect(within(goodsDetailSummary).getByText('货品名称')).toBeInTheDocument();
    expect(within(goodsDetailSummary).getByText('组成产品')).toBeInTheDocument();
    expect(within(goodsDetailSummary).getByText('销售状态')).toBeInTheDocument();
    expect(within(detail).getByText('还未配置')).toBeInTheDocument();
    expect(within(detail).queryByText('未配置组成产品')).not.toBeInTheDocument();
    fireEvent.click(within(detail).getByRole('tab', { name: '组成结构' }));
    expect(within(detail).getByText('还未配置')).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole('tab', { name: '包装条码' }));
    expect(within(detail).getAllByText('还未配置')).toHaveLength(2);
    expect(within(detail).queryByText('待维护')).not.toBeInTheDocument();
    fireEvent.click(within(detail).getByRole('tab', { name: '店铺发布' }));
    expect(within(detail).getByText('还未配置')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(detail).getAllByRole('button', { name: '关闭' }).at(-1) as HTMLElement);
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '货品详情' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '新增货品' }));
    const createDialog = screen.getByRole('dialog');
    fireEvent.change(within(createDialog).getByLabelText('货品编号'), { target: { value: 'SU-ORPHAN-COPY' } });
    fireEvent.change(within(createDialog).getByLabelText('货品名称'), { target: { value: '复用已有产品商品' } });
    expect(within(createDialog).queryByRole('checkbox', { name: /ORPHAN-CODE-01/i })).not.toBeInTheDocument();
    addCompositionRow(createDialog, ' P-COMBO-01 ');
    fireEvent.click(within(createDialog).getByRole('button', { name: '新增货品' }));

    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/goods',
          body: expect.objectContaining({
            goodsCode: 'SU-ORPHAN-COPY',
            goodsName: '复用已有产品商品',
            goodsComponents: [
              {
                legacyProductId: 'P-COMBO-01',
                goodsCode: 'P-COMBO-01',
                goodsName: '组合货品',
                quantity: 1
              }
            ]
          })
        })
      )
    );
  });

  it('updates goods center sales-unit composition through the product checklist', async () => {
    const route = routeDefinitions.find((item) => item.id === 'goods');
    if (!route) {
      throw new Error('goods route is missing');
    }
    setRuntimePermissions(['salesUnit.edit', 'product.view']);
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/goods') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'SU-BACKEND-01',
              salesUnitId: 'SU-BACKEND-01',
              salesUnitCode: 'SU-API-01',
              name: '后端商品',
              productId: 'P-COMBO-01',
              productCode: 'P-COMBO-01',
              productName: '组合货品',
              componentsSummary: '后端组成',
              externalCodes: 'DY-BE',
              owner: 'U-ECM-01 / 陈君权',
              listingStatus: '已上架',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/products') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              productId: 'P-COMBO-01',
              productCode: 'P-COMBO-01',
              productName: '组合货品',
              status: '启用'
            },
            {
              productId: 'P-COMBO-02',
              productCode: 'P-COMBO-02',
              productName: '加赠产品',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/goods/SU-BACKEND-01') && method === 'PATCH') {
        return jsonResponse({
          data: {
            id: 'SU-BACKEND-01',
            salesUnitId: 'SU-BACKEND-01',
            salesUnitCode: 'SU-API-01',
            name: '后端商品',
            productId: 'P-COMBO-02',
            productCode: 'P-COMBO-02',
            productName: '加赠产品',
            components: [{ productId: 'P-COMBO-02', productCode: 'P-COMBO-02', productName: '加赠产品', quantity: 3 }],
            componentsSummary: '加赠产品 × 3',
            externalCodes: '',
            owner: 'U-ECM-01 / 陈君权',
            listingStatus: '已上架',
            status: '启用'
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    expect(await screen.findByText('SU-API-01')).toBeInTheDocument();
    fireEvent.click(screen.getByText('SU-API-01').closest('tr')!);
    fireEvent.click(within(screen.getByRole('menu', { name: 'SU-API-01 操作选单' })).getByRole('menuitem', { name: '编辑货品' }));
    const editDialog = screen.getByRole('dialog');
    expect(within(editDialog).queryByRole('combobox', { name: '组合货品' })).not.toBeInTheDocument();
    const primaryCheckbox = within(editDialog).getByRole('checkbox', { name: /组合货品.*P-COMBO-01/i });
    expect(primaryCheckbox).toBeChecked();
    fireEvent.click(primaryCheckbox);
    addCompositionRow(editDialog, 'P-COMBO-02', '3');
    fireEvent.click(within(editDialog).getByRole('button', { name: '保存货品' }));

    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'PATCH',
          url: 'http://127.0.0.1:8787/api/goods/SU-BACKEND-01',
          body: expect.objectContaining({
            goodsCode: 'SU-API-01',
            goodsName: '后端商品',
            codeReviewStatus: 'confirmed',
            goodsComponents: [
              {
                legacyProductId: 'P-COMBO-02',
                goodsCode: 'P-COMBO-02',
                goodsName: '加赠产品',
                quantity: 3
              }
            ]
          })
        })
      )
    );
  });

  it('does not rewrite legacy disabled goods center sales status on unrelated edits', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-units');
    if (!route) {
      throw new Error('sales-units route is missing');
    }
    setRuntimePermissions(['salesUnit.edit']);
    const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/sales-units') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'SU-LEGACY-DISABLED',
              salesUnitId: 'SU-LEGACY-DISABLED',
              salesUnitCode: 'SU-LEGACY-DISABLED',
              name: '存量停用商品',
              productId: '',
              productCode: '',
              productName: '',
              componentsSummary: '',
              externalCodes: 'DY-LEGACY',
              owner: '存量手填负责人',
              listingStatus: '已上架',
              status: '停用'
            }
          ]
        });
      }
      if (url.endsWith('/goods/product-options') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [],
            categories: [],
            specifications: [],
            lifecycleStages: [],
            owners: [],
            salesUnitOwners: [
              { id: 'U-ECM-01', name: '陈君权', role: '电商经理', label: 'U-ECM-01 / 陈君权', status: '启用' },
              { id: 'U-SCM-01', name: '刘晓阳', role: '供应链经理', label: 'U-SCM-01 / 刘晓阳', status: '启用' }
            ]
          }
        });
      }
      if (url.endsWith('/sales-units/SU-LEGACY-DISABLED') && method === 'PATCH') {
        return jsonResponse({
          data: {
            id: 'SU-LEGACY-DISABLED',
            salesUnitId: 'SU-LEGACY-DISABLED',
            salesUnitCode: 'SU-LEGACY-DISABLED',
            name: String(requests.at(-1)?.body?.name ?? '存量停用商品'),
            productId: '',
            productCode: '',
            productName: '',
            componentsSummary: '',
            externalCodes: 'DY-LEGACY',
            owner: '存量手填负责人',
            listingStatus: '已上架',
            status: '停用'
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    expect(await screen.findByText('SU-LEGACY-DISABLED')).toBeInTheDocument();
    const row = screen.getByText('存量停用商品').closest('tr') as HTMLElement;
    expect(row).toHaveAttribute('data-status', 'warning');
    expect(within(row).getByText('停用')).toBeInTheDocument();

    fireEvent.click(row);
    const editMenuItem = within(screen.getByRole('menu', { name: 'SU-LEGACY-DISABLED 操作选单' })).getByRole('menuitem', { name: '编辑货品' });
    await waitFor(() => expect(editMenuItem).toBeEnabled());
    fireEvent.click(editMenuItem);
    const editDialog = screen.getByRole('dialog', { name: '编辑货品' });
    expect(
      Array.from(editDialog.querySelectorAll('.core-page__write-grid > .ds-field > label'))
        .map((label) => label.textContent)
        .slice(0, 2)
    ).toEqual(['货品名称', '货品编号']);
    expect(within(editDialog).getByLabelText('销售状态')).toHaveValue('停用');
    const editOwnerSelect = within(editDialog).getByRole('combobox', { name: '维护负责人' });
    expect(editOwnerSelect).toHaveTextContent('存量手填负责人');
    fireEvent.click(editOwnerSelect);
    expect(screen.getByRole('option', { name: '存量手填负责人' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'U-ECM-01 / 陈君权' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: '存量手填负责人' }));
    fireEvent.change(within(editDialog).getByLabelText('货品名称'), { target: { value: '存量停用商品已改名' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: '保存货品' }));

    await waitFor(() => expect(requests.some((request) => request.method === 'PATCH')).toBe(true));
    const patchRequest = requests.find((request) => request.method === 'PATCH');
    expect(patchRequest?.body).toEqual(expect.objectContaining({ name: '存量停用商品已改名', owner: '存量手填负责人' }));
    expect(patchRequest?.body).not.toHaveProperty('listingStatus');
    expect(patchRequest?.body).not.toHaveProperty('status');
  });

  it('normalizes legacy pending goods center sales status to enabled in the edit drawer', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-units');
    if (!route) {
      throw new Error('sales-units route is missing');
    }
    setRuntimePermissions(['salesUnit.edit']);
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/sales-units') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'SU-PENDING-GOODS',
              salesUnitId: 'SU-PENDING-GOODS',
              salesUnitCode: 'SU-PENDING-GOODS',
              name: '待发布核心商品',
              productId: '',
              productCode: '',
              productName: '',
              componentsSummary: '',
              externalCodes: '',
              owner: 'U-ECM-01 / 陈君权',
              listingStatus: '待发布',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/goods/product-options') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [],
            categories: [],
            specifications: [],
            lifecycleStages: [],
            owners: [],
            salesUnitOwners: [{ id: 'U-ECM-01', name: '陈君权', role: '电商经理', label: 'U-ECM-01 / 陈君权', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    expect(await screen.findByText('SU-PENDING-GOODS')).toBeInTheDocument();
    const row = screen.getByText('待发布核心商品').closest('tr') as HTMLElement;
    expect(within(row).getByText('启用')).toBeInTheDocument();

    fireEvent.click(row);
    const editMenuItem = within(screen.getByRole('menu', { name: 'SU-PENDING-GOODS 操作选单' })).getByRole('menuitem', { name: '编辑货品' });
    await waitFor(() => expect(editMenuItem).toBeEnabled());
    fireEvent.click(editMenuItem);
    const editDialog = screen.getByRole('dialog', { name: '编辑货品' });
    const salesStatusSelect = within(editDialog).getByLabelText('销售状态');
    expect(salesStatusSelect).toHaveValue('启用');
    fireEvent.click(salesStatusSelect);
    expect(screen.getByRole('option', { name: '启用' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '停用' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '待发布' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '已上架' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '暂停销售' })).not.toBeInTheDocument();
    fireEvent.keyDown(salesStatusSelect, { key: 'Escape' });
  });

  it('normalizes legacy paused goods center sales status to disabled in the edit drawer', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-units');
    if (!route) {
      throw new Error('sales-units route is missing');
    }
    setRuntimePermissions(['salesUnit.edit']);
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/sales-units') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'SU-PAUSED-GOODS',
              salesUnitId: 'SU-PAUSED-GOODS',
              salesUnitCode: 'SU-PAUSED-GOODS',
              name: '存量暂停核心商品',
              productId: '',
              productCode: '',
              productName: '',
              componentsSummary: '',
              externalCodes: '',
              owner: 'U-ECM-01 / 陈君权',
              listingStatus: '暂停销售',
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/goods/product-options') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [],
            categories: [],
            specifications: [],
            lifecycleStages: [],
            owners: [],
            salesUnitOwners: [{ id: 'U-ECM-01', name: '陈君权', role: '电商经理', label: 'U-ECM-01 / 陈君权', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    expect(await screen.findByText('SU-PAUSED-GOODS')).toBeInTheDocument();
    const row = screen.getByText('存量暂停核心商品').closest('tr') as HTMLElement;
    expect(row).toHaveAttribute('data-status', 'warning');
    expect(within(row).getByText('停用')).toBeInTheDocument();

    fireEvent.click(row);
    const editMenuItem = within(screen.getByRole('menu', { name: 'SU-PAUSED-GOODS 操作选单' })).getByRole('menuitem', { name: '编辑货品' });
    await waitFor(() => expect(editMenuItem).toBeEnabled());
    fireEvent.click(editMenuItem);
    const editDialog = screen.getByRole('dialog', { name: '编辑货品' });
    const salesStatusSelect = within(editDialog).getByLabelText('销售状态');
    expect(salesStatusSelect).toHaveValue('停用');
    fireEvent.click(salesStatusSelect);
    expect(screen.getByRole('option', { name: '启用' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '停用' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '待发布' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '已上架' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '暂停销售' })).not.toBeInTheDocument();
    fireEvent.keyDown(salesStatusSelect, { key: 'Escape' });
  });

  it('keeps archived goods center sales units visually archived after sales status unification', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-units');
    if (!route) {
      throw new Error('sales-units route is missing');
    }
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/sales-units') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'SU-ARCHIVED-LEGACY',
              salesUnitId: 'SU-ARCHIVED-LEGACY',
              salesUnitCode: 'SU-ARCHIVED-LEGACY',
              name: '已归档商品',
              productId: '',
              productCode: '',
              productName: '',
              componentsSummary: '',
              externalCodes: 'DY-ARCHIVED',
              owner: 'U-ECM-01 / 陈君权',
              listingStatus: '已上架',
              status: '已归档'
            }
          ]
        });
      }
      if (url.endsWith('/products') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<SkuChannelPage route={route} />);

    fireEvent.click(await screen.findByRole('tab', { name: '已归档 (1)' }));
    expect(await screen.findByText('SU-ARCHIVED-LEGACY')).toBeInTheDocument();
    const row = screen.getByText('已归档商品').closest('tr') as HTMLElement;
    expect(row).toHaveAttribute('data-status', 'archived');
    expect(within(row).getByText('已归档')).toBeInTheDocument();

    fireEvent.click(row);
    fireEvent.click(within(screen.getByRole('menu', { name: 'SU-ARCHIVED-LEGACY 操作选单' })).getByRole('menuitem', { name: '查看货品' }));
    const detailDialog = await screen.findByRole('dialog', { name: '货品详情' });
    expect(within(detailDialog).getAllByText('已归档').length).toBeGreaterThan(0);
    expect(within(detailDialog).getAllByTestId('status-badge').some((badge) => badge.getAttribute('data-status') === 'archived')).toBe(true);
  });

  it('applies the inventory table warehouse filter to visible and exported rows in the all-warehouse view', async () => {
    const route = routeDefinitions.find((item) => item.id === 'inventory');
    if (!route) {
      throw new Error('inventory route is missing');
    }
    setRuntimePermissions(['inventory.view', 'export.excel']);
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/inventory/warehouses')) {
        return jsonResponse({
          data: [
            { id: 'WH-AH-CZ', name: '滁州润佳', status: '启用' },
            { id: 'WH-HN-CZ', name: '湖南郴州', status: '启用' }
          ]
        });
      }
      if (url.includes('/inventory/goods-snapshots?') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.includes('/inventory/snapshots?') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              id: 'INV-AH-01',
              cutoffDate: '2026-06-28',
              warehouseId: 'WH-AH-CZ',
              warehouseName: '滁州润佳',
              productId: 'P-AH-01',
              productCode: 'P-AH-01',
              productName: '滁州库存产品',
              pieceQuantity: 12,
              boxQuantity: 1,
              unitsPerBox: 12,
              status: '启用'
            },
            {
              id: 'INV-HN-01',
              cutoffDate: '2026-06-28',
              warehouseId: 'WH-HN-CZ',
              warehouseName: '湖南郴州',
              productId: 'P-HN-01',
              productCode: 'P-HN-01',
              productName: '湖南库存产品',
              pieceQuantity: 6,
              boxQuantity: 1,
              unitsPerBox: 6,
              status: '启用'
            }
          ]
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<InventoryFulfillmentPage route={route} />);

    await screen.findByText('库存状态总览');
    setInventoryCutoffDate();
    expect(await screen.findAllByText('滁州库存产品')).toHaveLength(2);
    expect(screen.getAllByText('湖南库存产品')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: '仓库列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '筛选…' }));
    const filterLayer = await screen.findByRole('group', { name: '仓库筛选选单' });
    chooseSelectOption(within(filterLayer).getByRole('combobox', { name: '仓库' }), '滁州润佳');

    await waitFor(() => expect(screen.queryAllByText('湖南库存产品')).toHaveLength(0));
    expect(screen.getAllByText('滁州库存产品')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: '导出' }));
    await waitFor(() => expect(writeExcelFileMocks.writeExcelFile).toHaveBeenCalled());
    const writeCalls = writeExcelFileMocks.writeExcelFile.mock.calls as unknown as Array<[unknown]>;
    const exportedRows = JSON.stringify(writeCalls[0]?.[0]);
    expect(exportedRows).toContain('滁州库存产品');
    expect(exportedRows).not.toContain('湖南库存产品');
  });

  it('keeps uploaded and Cogentia goods names in separate final inventory columns', async () => {
    const route = routeDefinitions.find((item) => item.id === 'inventory');
    if (!route) throw new Error('inventory route is missing');
    setRuntimePermissions(['inventory.view']);
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/inventory/warehouses')) {
        return jsonResponse({ data: [{ id: 'WH-AH-CZ', name: '滁州润佳', status: '启用' }] });
      }
      if (url.includes('/inventory/goods-snapshots?') && method === 'GET') {
        return jsonResponse({ data: [{
          id: 'GINV-NAME-COMPARE',
          cutoffDate: '2026-06-28',
          warehouseId: 'WH-AH-CZ',
          warehouseName: '滁州润佳',
          importedGoodsCode: 'WH-GOODS-001',
          importedGoodsName: '仓库文件名称',
          importedGoodsIdentities: [
            { code: 'WH-GOODS-001', name: '仓库文件名称' },
            { code: 'WH-GOODS-ALIAS', name: '仓库文件名称' }
          ],
          importedGoodsCodes: ['WH-GOODS-001', 'WH-GOODS-ALIAS'],
          importedGoodsNames: ['仓库文件名称', '仓库文件名称'],
          goodsId: 'GOODS-001',
          goodsCode: 'GOODS-001',
          goodsName: 'Cogentia 货品名称',
          quantity: 8,
          updatedAt: '2026-08-15T02:20:00.000Z',
          status: '启用'
        }] });
      }
      if (url.includes('/inventory/snapshots?') && method === 'GET') return jsonResponse({ data: [] });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<InventoryFulfillmentPage route={route} />);
    await screen.findByText('库存状态总览');
    setInventoryCutoffDate();

    expect(await screen.findByRole('columnheader', { name: /货品名称（上传文件）/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /货品名称（Cogentia）/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /货品编号（上传文件）/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /货品编号（Cogentia）/ })).toBeInTheDocument();
    const row = (await screen.findByText('仓库文件名称、仓库文件名称')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Cogentia 货品名称');
    expect(row).toHaveTextContent('WH-GOODS-001');
    expect(row).toHaveTextContent('WH-GOODS-ALIAS');
    expect(row).toHaveTextContent('GOODS-001');
    expect(row).toHaveTextContent('仓库文件名称、仓库文件名称');
    expect(screen.getByText(/最近库存写入/)).toBeInTheDocument();
    expect(screen.getByText('2026-08-15 10:20')).toBeInTheDocument();
    expect(screen.queryByText('覆盖货品')).not.toBeInTheDocument();
    expect(screen.queryByText('散件 / 箱数')).not.toBeInTheDocument();
  });

  it('defaults the inventory cutoff date to the current browser date', async () => {
    const route = routeDefinitions.find((item) => item.id === 'inventory');
    if (!route) {
      throw new Error('inventory route is missing');
    }
    setRuntimePermissions(['inventory.view']);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-04T08:00:00+08:00'));
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/inventory/warehouses')) {
        return jsonResponse({ data: [{ id: 'WH-AH-CZ', name: '滁州润佳', status: '启用' }] });
      }
      if (url.includes('/inventory/snapshots?')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    try {
      await act(async () => {
        render(<InventoryFulfillmentPage route={route} />);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByText('库存状态总览')).toBeInTheDocument();
      expect(screen.getByLabelText('截止日期')).toHaveAttribute('value', '2026-07-04');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not fetch product master data for read-only inventory users', async () => {
    const route = routeDefinitions.find((item) => item.id === 'inventory');
    if (!route) {
      throw new Error('inventory route is missing');
    }
    setRuntimePermissions(['inventory.view']);
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url });
      if (url.endsWith('/inventory/warehouses')) {
        return jsonResponse({ data: [{ id: 'WH-AH-CZ', name: '滁州润佳', status: '启用' }] });
      }
      if (url.includes('/inventory/snapshots?') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ error: { code: 'FORBIDDEN' } }, 403);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<InventoryFulfillmentPage route={route} />);

    await screen.findByText('库存状态总览');
    setInventoryCutoffDate();
    await waitFor(() => expect(requests.some((request) => request.url.endsWith('/inventory/snapshots?cutoffDate=2026-06-28'))).toBe(true));
    expect(requests.some((request) => request.url.endsWith('/products'))).toBe(false);
    expect(screen.queryByText('产品主数据加载失败，未匹配库存行暂不能手工指定产品。')).not.toBeInTheDocument();
  });

  it('keeps inventory valuation status unavailable until both snapshot sources succeed', async () => {
    const route = routeDefinitions.find((item) => item.id === 'inventory');
    if (!route) throw new Error('inventory route is missing');
    setRuntimePermissions(['inventory.view']);
    const productSnapshotsResponse = deferred<Response>();
    const goodsSnapshotsResponse = deferred<Response>();
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/inventory/warehouses')) {
        return jsonResponse({ data: [{ id: 'WH-AH-CZ', name: '滁州润佳', status: '启用' }] });
      }
      if (url.includes('/inventory/goods-snapshots?')) return goodsSnapshotsResponse.promise;
      if (url.includes('/inventory/snapshots?')) return productSnapshotsResponse.promise;
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<InventoryFulfillmentPage route={route} />);

    const loadingSummary = screen.getByRole('region', { name: '当前库存摘要' });
    expect(within(loadingSummary).getByText('库存快照正在加载，数量暂不可用。')).toBeInTheDocument();
    expect(within(loadingSummary).getByText('货品级库存正在加载，估值状态暂不可用。')).toBeInTheDocument();
    expect(within(loadingSummary).queryByText('当前范围内没有待估值的货品级库存。')).not.toBeInTheDocument();

    await act(async () => {
      productSnapshotsResponse.resolve(jsonResponse({ data: [] }));
      goodsSnapshotsResponse.resolve(jsonResponse({ error: { code: 'SNAPSHOTS_DOWN' } }, 500));
    });

    const failedSummary = await screen.findByRole('region', { name: '当前库存摘要' });
    expect(within(failedSummary).getByText('库存快照加载失败，当前筛选结果不可用。')).toBeInTheDocument();
    expect(within(failedSummary).getByText('货品级库存加载失败，估值状态暂不可用。')).toBeInTheDocument();
    expect(within(failedSummary).queryByText('当前范围内没有待估值的货品级库存。')).not.toBeInTheDocument();
  });

  it('manages warehouses and loads warehouse product lists from inventory APIs', async () => {
    const route = routeDefinitions.find((item) => item.id === 'inventory');
    if (!route) {
      throw new Error('inventory route is missing');
    }
    setRuntimePermissions(['inventory.view', 'inventory.manage']);
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    let warehouses = [
      { id: 'WH-AH-CZ', code: 'WH-AH-CZ', name: '滁州润佳', status: '启用', region: '华东', type: '三方仓', productCount: 2 },
      { id: 'WH-HN-CZ', code: 'WH-HN-CZ', name: '湖南郴州', status: '停用', region: '华中', type: '自营仓', productCount: 0 },
      { id: 'WH-UNKNOWN', code: 'WH-UNKNOWN', name: '未知状态仓', status: '异常状态', region: '华北', type: '三方仓', productCount: 0 }
    ];
    const importTemplates = {
      outbound: [
        { id: 'IT-OUT-1', templateKey: 'IT-OUT', version: 1, name: '润佳出库模板', kind: 'outbound', status: 'active', sourceFilename: '润佳.xlsx', sheetName: '原档', headerRow: 1, columns: [], fields: {}, amountGranularity: 'package', createdAt: '2026-08-13', createdBy: '系统初始化' },
        { id: 'IT-OUT-2', templateKey: 'IT-OUT-ALT', version: 1, name: '景发出库模板', kind: 'outbound', status: 'active', sourceFilename: '景发.xlsx', sheetName: '原档', headerRow: 1, columns: [], fields: {}, amountGranularity: 'package', createdAt: '2026-08-13', createdBy: '系统初始化' }
      ],
      inventory: [
        { id: 'IT-INV-1', templateKey: 'IT-INV', version: 1, name: '标准库存模板', kind: 'inventory', status: 'active', sourceFilename: '标准.csv', sheetName: 'CSV', headerRow: 1, columns: [], fields: {}, createdAt: '2026-08-13', createdBy: '系统初始化' },
        { id: 'IT-INV-2', templateKey: 'IT-INV-ALT', version: 1, name: '三方仓库存模板', kind: 'inventory', status: 'active', sourceFilename: '三方仓.csv', sheetName: 'CSV', headerRow: 1, columns: [], fields: {}, createdAt: '2026-08-13', createdBy: '系统初始化' }
      ]
    } as const;
    let importBindings = {
      outbound: { warehouseId: 'WH-AH-CZ', kind: 'outbound', templateId: 'IT-OUT-1', bindingVersion: 1, updatedAt: '2026-08-13', updatedBy: '系统初始化', template: importTemplates.outbound[0] },
      inventory: { warehouseId: 'WH-AH-CZ', kind: 'inventory', templateId: 'IT-INV-1', bindingVersion: 1, updatedAt: '2026-08-13', updatedBy: '系统初始化', template: importTemplates.inventory[0] }
    };
    let shopFieldRows = [
      {
        sourceShopValue: '润佳旗舰店-库存字段',
        sourceVariants: ['润佳旗舰店-库存字段'],
        normalizedSourceShopValue: '润佳旗舰店-库存字段',
        occurrenceCount: 18,
        firstSeenAt: '2026-05-01T00:00:00.000Z',
        lastSeenAt: '2026-06-30T00:00:00.000Z',
        mappingId: null,
        shopId: null,
        shopCode: null,
        platform: null,
        shop: null
      },
      {
        sourceShopValue: '润佳历史店',
        sourceVariants: ['润佳历史店'],
        normalizedSourceShopValue: '润佳历史店',
        occurrenceCount: 6,
        firstSeenAt: '2026-04-01T00:00:00.000Z',
        lastSeenAt: '2026-05-31T00:00:00.000Z',
        mappingId: 'WH-SHOP-OLD',
        shopId: 'SHOP-OLD',
        shopCode: 'SHOP-OLD',
        platform: '天猫',
        shop: '历史系统店铺'
      }
    ];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, url, body });
      const templateKind = url.endsWith('?kind=outbound') ? 'outbound' : url.endsWith('?kind=inventory') ? 'inventory' : null;
      if (url.includes('/import-templates?kind=') && method === 'GET' && templateKind) {
        return jsonResponse({ data: importTemplates[templateKind] });
      }
      const bindingMatch = url.match(/\/inventory\/warehouses\/WH-AH-CZ\/import-template-bindings\/(outbound|inventory)$/);
      if (bindingMatch && method === 'GET') {
        return jsonResponse({ data: importBindings[bindingMatch[1] as 'outbound' | 'inventory'] });
      }
      if (bindingMatch && method === 'PUT') {
        const kind = bindingMatch[1] as 'outbound' | 'inventory';
        const template = importTemplates[kind].find((candidate) => candidate.id === body.templateId)!;
        importBindings = { ...importBindings, [kind]: { ...importBindings[kind], templateId: template.id, template, bindingVersion: importBindings[kind].bindingVersion + 1, updatedBy: '测试管理员' } };
        return jsonResponse({ data: importBindings[kind] });
      }
      if (url.endsWith('/inventory/warehouses/WH-AH-CZ/shop-field-values') && method === 'GET') {
        return jsonResponse({ data: shopFieldRows });
      }
      if (url.endsWith('/inventory/warehouses/WH-AH-CZ/shop-field-mapping-jobs') && method === 'POST') {
        const assignment = (body as { assignments?: Array<{ sourceShopValue: string; shopId: string }> } | undefined)?.assignments?.[0];
        shopFieldRows = shopFieldRows.map((row) => row.sourceShopValue === assignment?.sourceShopValue
          ? { ...row, mappingId: 'WH-SHOP-NEW', shopId: assignment.shopId, shopCode: 'SHOP-DY-FZGH', platform: '抖音', shop: '馥植广荟官方旗舰店' }
          : row);
        return jsonResponse({ data: { id: body.id, warehouseId: 'WH-AH-CZ', status: 'succeeded', rows: shopFieldRows } });
      }
      if (url.endsWith('/platform-shops') && method === 'GET') {
        return jsonResponse({
          data: [
            { id: 'SHOP-DY-FZGH', shopCode: 'SHOP-DY-FZGH', channel: 'douyin_shop', category: '自营店铺', platform: '抖音', shop: '馥植广荟官方旗舰店', owner: 'U-ECM-01 / 陈君权', skuMappings: 0, frontStoreUrl: '', importTemplate: '', salesReportScope: '', settlementEntity: '', status: '启用', shopType: 'self_operated' },
            { id: 'SHOP-OLD', shopCode: 'SHOP-OLD', channel: 'tmall', category: '自营店铺', platform: '天猫', shop: '历史系统店铺', owner: 'U-ECM-01 / 陈君权', skuMappings: 0, frontStoreUrl: '', importTemplate: '', salesReportScope: '', settlementEntity: '', status: '启用', shopType: 'self_operated' }
          ]
        });
      }
      if (url.includes('/inventory/warehouses/WH-AH-CZ/products') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              warehouseId: 'WH-AH-CZ',
              warehouseName: '滁州润佳',
              productId: 'P-AH-01',
              productCode: 'P-AH-01',
              productName: '滁州库存产品',
              reportProductName: '滁州库存产品',
              unitsPerBox: 12,
              pieceQuantity: 24,
              boxQuantity: 2,
              expiryDate: '2027-11-28',
              productionDate: '2026-06-01',
              remark: '测试库存',
              status: '启用',
              shippingCodes: ['SHIP-AH-01'],
              currentCost: 3.5,
              remainingValue: 84
            },
            {
              warehouseId: 'WH-AH-CZ',
              warehouseName: '滁州润佳',
              productId: '',
              productCode: '',
              productName: '',
              reportProductName: '编码映射产品',
              pieceQuantity: null,
              boxQuantity: null,
              status: '待确认',
              source: 'warehouse_code',
              shippingCodes: ['SHIP-CODE-ONLY']
            }
          ]
        });
      }
      if (url.endsWith('/inventory/warehouses') && method === 'GET') {
        return jsonResponse({ data: warehouses.filter((warehouse) => warehouse.status !== 'archived') });
      }
      if (url.endsWith('/inventory/warehouses?includeArchived=true') && method === 'GET') {
        return jsonResponse({ data: warehouses });
      }
      if (url.endsWith('/inventory/warehouses') && method === 'POST') {
        const created = { id: 'WH-NEW', code: body.code, name: body.name, status: body.status, region: body.region, type: body.type, productCount: 0 };
        warehouses = [...warehouses, created];
        return jsonResponse({ data: created }, 201);
      }
      if (url.endsWith('/inventory/warehouses/WH-AH-CZ') && method === 'PATCH') {
        warehouses = warehouses.map((warehouse) =>
          warehouse.id === 'WH-AH-CZ' ? { ...warehouse, ...body } : warehouse
        );
        return jsonResponse({ data: warehouses[0] });
      }
      if (url.endsWith('/inventory/warehouses/WH-AH-CZ') && method === 'DELETE') {
        warehouses = warehouses.map((warehouse) => (warehouse.id === 'WH-AH-CZ' ? { ...warehouse, status: 'archived' } : warehouse));
        return jsonResponse({ data: warehouses[0] });
      }
      if (url.includes('/inventory/snapshots?') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(
      <NotificationProvider>
        <InventoryFulfillmentPage route={route} />
      </NotificationProvider>
    );

    await screen.findByText('库存状态总览');
    expect(screen.getByRole('tab', { name: '库存概览' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '仓库设置' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '工厂模块' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '仓库库存导入' })).not.toBeInTheDocument();
    expect(screen.queryByText('每日库存粘贴导入')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '仓库设置' }));
    await screen.findByText('仓库管理');
    expect(screen.getByRole('heading', { name: '工厂仓库' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导入仓库库存' })).not.toBeInTheDocument();
    const unknownStatusRow = await findTableRowByText('未知状态仓');
    expect(within(unknownStatusRow).getByText('未知')).toBeInTheDocument();
    expect(within(unknownStatusRow).queryByText('启用')).not.toBeInTheDocument();
    const warehouseRow = await findTableRowByText('滁州润佳');
    fireEvent.click(warehouseRow);
    expect(screen.getByRole('menu', { name: '滁州润佳 仓库操作' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: '店铺匹配' }));
    const shopMappingDialog = await screen.findByRole('dialog', { name: '滁州润佳 · 店铺字段匹配' });
    expect(await within(shopMappingDialog).findByText('润佳旗舰店-库存字段')).toBeInTheDocument();
    expect(await within(shopMappingDialog).findByText('润佳历史店')).toBeInTheDocument();
    expect(await within(shopMappingDialog).findByText('18')).toBeInTheDocument();
    chooseSelectOption(await within(shopMappingDialog).findByRole('combobox', { name: '润佳旗舰店-库存字段 对应系统店铺' }), '馥植广荟官方旗舰店 / SHOP-DY-FZGH');
    fireEvent.click(within(shopMappingDialog).getByRole('button', { name: '保存匹配（1）' }));
    const shopMappingConfirmation = await screen.findByRole('dialog', { name: '确认保存店铺匹配' });
    expect(within(shopMappingConfirmation).getByText(/包括已锁定月份/)).toBeInTheDocument();
    expect(requests.some((request) => request.method === 'POST' && request.url.endsWith('/shop-field-mapping-jobs'))).toBe(false);
    fireEvent.click(within(shopMappingConfirmation).getByRole('button', { name: '确认保存' }));
    await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/inventory/warehouses/WH-AH-CZ/shop-field-mapping-jobs',
      body: expect.objectContaining({ id: expect.stringMatching(/^WSMJ-/), assignments: [{ sourceShopValue: '润佳旗舰店-库存字段', shopId: 'SHOP-DY-FZGH', expectedShopId: null }] })
    })));
    const savedAcknowledgement = await screen.findByRole('alertdialog', { name: '店铺字段匹配已保存' });
    expect(savedAcknowledgement).toHaveTextContent('已保存 1 个店铺字段匹配。');
    fireEvent.click(within(savedAcknowledgement).getByRole('button', { name: '知道了' }));
    fireEvent.click(within(shopMappingDialog).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '滁州润佳 · 店铺字段匹配' })).not.toBeInTheDocument());

    fireEvent.click(getTableRowByText('滁州润佳'));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看 / 拆解产品' }));
    expect((await screen.findAllByText('滁州库存产品')).length).toBeGreaterThan(0);
    expect(screen.getByText('货品编号映射')).toBeInTheDocument();
    expect(screen.getByText('SHIP-CODE-ONLY')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^当前成本/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^成本货值/ })).toBeInTheDocument();

    fireEvent.click(getTableRowByText('滁州润佳'));
    fireEvent.click(screen.getByRole('menuitem', { name: '出库导入设置' }));
    const importSettingsDialog = await screen.findByRole('dialog', { name: '滁州润佳 · 出库模板设置' });
    expect(importSettingsDialog).not.toHaveClass('ds-overlay-surface--modal-workspace');
    expect(within(importSettingsDialog).getByLabelText('出库模板设置当前模板')).toHaveTextContent('润佳出库模板V1');
    expect(within(importSettingsDialog).queryByRole('combobox', { name: /默认模板/ })).not.toBeInTheDocument();
    expect(within(importSettingsDialog).getByRole('button', { name: '编辑模板内容' })).toBeInTheDocument();
    fireEvent.click(within(importSettingsDialog).getByRole('button', { name: '关闭' }));

    fireEvent.click(getTableRowByText('滁州润佳'));
    fireEvent.click(screen.getByRole('menuitem', { name: '库存导入设置' }));
    const inventorySettingsDialog = await screen.findByRole('dialog', { name: '滁州润佳 · 库存模板设置' });
    await waitFor(() => expect(within(inventorySettingsDialog).getByLabelText('库存模板设置当前模板')).toHaveTextContent('标准库存模板V1'));
    expect(within(inventorySettingsDialog).queryByRole('combobox', { name: /默认模板/ })).not.toBeInTheDocument();
    expect(within(inventorySettingsDialog).getByRole('button', { name: '编辑模板内容' })).toBeInTheDocument();
    fireEvent.click(within(inventorySettingsDialog).getByRole('button', { name: '关闭' }));

    fireEvent.click(screen.getByRole('button', { name: '新增仓库' }));
    const createDialog = await screen.findByRole('dialog', { name: '新增仓库' });
    fireEvent.change(within(createDialog).getByLabelText('仓库名称'), { target: { value: '新增测试仓' } });
    fireEvent.change(within(createDialog).getByLabelText('仓库编号'), { target: { value: 'WH-NEW' } });
    fireEvent.change(within(createDialog).getByLabelText('区域'), { target: { value: '华南' } });
    chooseSelectOption(within(createDialog).getByRole('combobox', { name: '类型' }), '前置仓库');
    fireEvent.click(within(createDialog).getByRole('button', { name: '保存仓库' }));
    await findTableRowByText('新增测试仓');
    expect(requests.some((request) => request.method === 'POST' && request.url.endsWith('/inventory/warehouses'))).toBe(true);

    fireEvent.click(getTableRowByText('滁州润佳'));
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑仓库' }));
    const editDialog = await screen.findByRole('dialog', { name: '编辑仓库' });
    expect(within(editDialog).getByLabelText('区域')).not.toBeDisabled();
    expect(within(editDialog).getByLabelText('类型')).not.toBeDisabled();
    fireEvent.change(within(editDialog).getByLabelText('仓库名称'), { target: { value: '安徽滁州润佳' } });
    fireEvent.change(within(editDialog).getByLabelText('区域'), { target: { value: '安徽滁州' } });
    chooseSelectOption(within(editDialog).getByRole('combobox', { name: '类型' }), '履约仓库');
    fireEvent.click(within(editDialog).getByRole('button', { name: '保存仓库' }));
    await findTableRowByText('安徽滁州润佳');
    expect(getTableRowByText('安徽滁州润佳')).toHaveTextContent('安徽滁州');
    expect(getTableRowByText('安徽滁州润佳')).toHaveTextContent('履约仓库');
    expect(requests.find((request) =>
      request.method === 'PATCH' &&
      request.url.endsWith('/inventory/warehouses/WH-AH-CZ') &&
      (request.body as { name?: string } | undefined)?.name === '安徽滁州润佳'
    )?.body).toMatchObject({
      name: '安徽滁州润佳',
      status: '启用',
      region: '安徽滁州',
      type: '履约仓库'
    });

    const archiveRow = getTableRowByText('安徽滁州润佳');
    fireEvent.click(archiveRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '归档仓库' }));
    const archiveDialog = await screen.findByRole('dialog', { name: '归档仓库' });
    expect(within(archiveDialog).getByText(/不会被彻底删除/)).toBeInTheDocument();
    fireEvent.click(within(archiveDialog).getByRole('button', { name: '确认归档' }));
    await waitFor(() => expect(screen.getAllByLabelText('显示已归档')[0]).toBeChecked());
    const archivedRow = getTableRowByText('安徽滁州润佳');
    expect(within(archivedRow).getByText('已归档')).toBeInTheDocument();
    expect(requests.some((request) => request.method === 'DELETE' && request.url.endsWith('/inventory/warehouses/WH-AH-CZ'))).toBe(true);
    fireEvent.click(archivedRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '店铺匹配' }));
    const archivedMappingDialog = await screen.findByRole('dialog', { name: '安徽滁州润佳 · 店铺字段匹配' });
    expect(within(archivedMappingDialog).getByText('仓库已归档，仅可查看历史店铺字段匹配。')).toBeInTheDocument();
    expect(await within(archivedMappingDialog).findByRole('combobox', { name: '润佳旗舰店-库存字段 对应系统店铺' })).toBeDisabled();
    expect(within(archivedMappingDialog).queryByRole('button', { name: /保存匹配/ })).not.toBeInTheDocument();
  });

  it('keeps warehouse management read-only without manage permission and hides masked value columns', async () => {
    const route = routeDefinitions.find((item) => item.id === 'inventory');
    if (!route) {
      throw new Error('inventory route is missing');
    }
    setRuntimePermissions(['inventory.view']);
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/inventory/warehouses') && method === 'GET') {
        return jsonResponse({ data: [{ id: 'WH-AH-CZ', code: 'WH-AH-CZ', name: '滁州润佳', status: '启用', productCount: 1 }] });
      }
      if (url.includes('/inventory/warehouses/WH-AH-CZ/products') && method === 'GET') {
        return jsonResponse({
          data: [
            {
              warehouseId: 'WH-AH-CZ',
              warehouseName: '滁州润佳',
              productId: 'P-AH-01',
              productCode: 'P-AH-01',
              productName: '脱敏库存产品',
              pieceQuantity: 12,
              boxQuantity: 1,
              status: '启用',
              shippingCodes: ['SHIP-AH-01']
            }
          ]
        });
      }
      if (url.includes('/inventory/snapshots?') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<InventoryFulfillmentPage route={route} />);

    await screen.findByText('库存状态总览');
    fireEvent.click(screen.getByRole('tab', { name: '仓库设置' }));
    await screen.findByText('仓库管理');
    expect(screen.queryByRole('button', { name: '新增仓库' })).not.toBeInTheDocument();
    const warehouseRow = getTableRowByText('滁州润佳');
    expect(within(warehouseRow).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument();
    expect(within(warehouseRow).queryByRole('button', { name: '归档' })).not.toBeInTheDocument();

    fireEvent.click(warehouseRow);
    expect(screen.queryByRole('menuitem', { name: '编辑仓库' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '归档仓库' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: '查看 / 拆解产品' }));
    expect(await screen.findByText('脱敏库存产品')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '当前成本' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '成本货值' })).not.toBeInTheDocument();
  });

  it('routes protected pages through authentication', () => {
    window.history.pushState({}, '', '/products/P-RTD-CP');

    render(<App />);

    expect(screen.getByRole('heading', { name: '登录 Cogentia' })).toBeInTheDocument();
    expect(screen.queryByText('使用公司内部账号登录。')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '登录账号' })).toHaveValue('');
  });

  it('shows the real login rate-limit guidance', async () => {
    window.history.pushState({}, '', '/workbench');
    globalThis.fetch = (async (input) => {
      if (String(input).endsWith('/auth/login')) {
        return jsonResponse(
          {
            error: {
              code: 'LOGIN_RATE_LIMITED',
              message: '登录失败次数过多，请稍后再试。',
              requestId: 'req-login-rate-limit'
            }
          },
          429
        );
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    fireEvent.change(screen.getByRole('textbox', { name: '登录账号' }), { target: { value: 'junyu' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByText('登录失败次数过多，请稍后再试。')).toBeInTheDocument();
  });

  it('takes a newly signed-in user to the first page their role can use', async () => {
    window.history.pushState({}, '', '/workbench');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) {
        return jsonResponse({
          data: {
            token: 'product-manager-token',
            user: {
              id: 'U-PM-LOGIN',
              loginAccount: 'product-manager',
              name: '产品经理',
              roleId: 'product_manager',
              roleLabel: '产品经理',
              permissions: ['dashboard.view', 'product.view'],
              visiblePages: null,
              passwordSet: true,
              passwordResetRequired: false
            }
          }
        });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({ data: { brands: [], categories: [], specifications: [], lifecycleStages: [], owners: [] } });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    fireEvent.change(screen.getByRole('textbox', { name: '登录账号' }), { target: { value: 'product-manager' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'Product123!' } });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/products');
    expect(screen.queryByText('无权限查看')).not.toBeInTheDocument();
  });

  it('takes a restored session from the generic workbench to the role landing page', async () => {
    window.history.pushState({}, '', '/workbench');
    setApiAuthToken('restored-product-manager-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-PM-RESTORED',
            loginAccount: 'product-manager',
            name: '产品经理',
            roleId: 'product_manager',
            roleLabel: '产品经理',
            permissions: ['dashboard.view', 'product.view'],
            visiblePages: null,
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({ data: { brands: [], categories: [], specifications: [], lifecycleStages: [], owners: [] } });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/products');
  });

  it('renders a not-found page for unknown authenticated routes', async () => {
    window.history.pushState({}, '', '/unknown-admin-path');
    window.localStorage.setItem(
      'cogentia:user-preferences:U-ADMIN-01',
      JSON.stringify({ theme: 'dark', density: 'comfortable', reduceMotion: true })
    );
    setApiAuthToken('admin-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view']
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '页面不存在' })).toBeInTheDocument();
    expect(screen.queryByText('今日经营看板')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
      expect(document.documentElement).toHaveAttribute('data-density', 'comfortable');
      expect(document.documentElement).toHaveAttribute('data-reduce-motion', 'true');
    });
  });

  it('renders my account page for any authenticated user and saves password plus theme preferences', async () => {
    window.history.pushState({}, '', '/account/me');
    setApiAuthToken('user-token');
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-SA-01',
            loginAccount: 'sales01',
            name: '销售同事',
            roleId: 'sales_assistant',
            roleLabel: '销售助理',
            permissions: ['sales.view'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/auth/password')) {
        return jsonResponse({
          data: {
            token: 'changed-password-token',
            user: {
              id: 'U-SA-01',
              loginAccount: 'sales01',
              name: '销售同事',
              roleId: 'sales_assistant',
              roleLabel: '销售助理',
              permissions: ['sales.view'],
              passwordSet: true,
              passwordResetRequired: false
            }
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '我的账号' })).toBeInTheDocument();
    expect(screen.getByText('sales01')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '深色' }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(window.localStorage.getItem('cogentia:user-preferences:U-SA-01')).toContain('"theme":"dark"');

    fireEvent.change(screen.getByLabelText('当前密码'), { target: { value: 'Initial123!' } });
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'Personal123!' } });
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'Personal123!' } });
    fireEvent.click(screen.getByRole('button', { name: '保存密码' }));

    await expectFloatingNotification('密码已更新');
    expect(getStoredAuthToken()).toBe('changed-password-token');
    expect(requests).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/auth/password',
        body: { currentPassword: 'Initial123!', newPassword: 'Personal123!' }
      })
    );
  });

  it('switches accounts from the authenticated shell without returning to the login form', async () => {
    window.history.pushState({}, '', '/account/me');
    setApiAuthToken('admin-token');
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'system.view', 'user.manage'],
            passwordSet: true,
            passwordResetRequired: false,
            canSwitchAccount: true
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            {
              id: 'U-ADMIN-01',
              loginAccount: 'junyu',
              name: '王钧宇',
              role: '系统管理员',
              roleId: 'system_admin',
              passwordSet: true,
              passwordResetRequired: false,
              status: '启用'
            },
            {
              id: 'U-PM-01',
              loginAccount: 'caiyan',
              name: '蔡燕',
              role: '产品经理',
              roleId: 'product_manager',
              passwordSet: true,
              passwordResetRequired: false,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/auth/switch-user')) {
        return jsonResponse({
          data: {
            token: 'target-token',
            user: {
              id: 'U-PM-01',
              loginAccount: 'caiyan',
              name: '蔡燕',
              roleId: 'product_manager',
              roleLabel: '产品经理',
              permissions: ['dashboard.view', 'product.view'],
              passwordSet: true,
              passwordResetRequired: false,
              canSwitchAccount: true
            }
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '我的账号' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '切换账户' }));
    const switchDialog = await screen.findByRole('dialog', { name: '切换账户' });
    expect(within(switchDialog).queryByLabelText('密码')).not.toBeInTheDocument();
    fireEvent.click(within(switchDialog).getByRole('button', { name: '切换到 蔡燕' }));

    await waitFor(() => expect(getStoredAuthToken()).toBe('target-token'));
    expect((await screen.findAllByText('蔡燕')).length).toBeGreaterThan(0);
    expect(await screen.findByText('caiyan')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '登录 Cogentia' })).not.toBeInTheDocument();
    expect(requests).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/auth/switch-user',
        body: { userId: 'U-PM-01' }
      })
    );
  });

  it('disables account-switch targets with a stopped role or permissions above the actor ceiling', async () => {
    window.history.pushState({}, '', '/account/me');
    setApiAuthToken('delegated-token');
    const switchRequests: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-DM-01',
            loginAccount: 'delegated',
            name: '受限管理员',
            roleId: 'delegated_manager',
            roleLabel: '受限管理员',
            permissions: ['dashboard.view', 'system.view', 'user.manage'],
            passwordSet: true,
            passwordResetRequired: false,
            canSwitchAccount: true
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            {
              id: 'U-HIGH-01',
              loginAccount: 'high',
              name: '高权限用户',
              role: '高权限角色',
              roleStatus: '启用',
              permissions: ['dashboard.view', 'system.view', 'user.manage', 'role.manage'],
              passwordSet: true,
              status: '启用'
            },
            {
              id: 'U-STOP-01',
              loginAccount: 'stopped',
              name: '停用角色用户',
              role: '停用角色',
              roleStatus: '停用',
              permissions: ['dashboard.view'],
              passwordSet: true,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/auth/switch-user')) {
        switchRequests.push(url);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);
    expect(await screen.findByRole('heading', { name: '我的账号' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '切换账户' }));
    const dialog = await screen.findByRole('dialog', { name: '切换账户' });

    expect(within(dialog).getByRole('button', { name: '切换到 高权限用户' })).toBeDisabled();
    expect(within(dialog).getByText('权限超出当前账号，不能切换')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '切换到 停用角色用户' })).toBeDisabled();
    expect(within(dialog).getByText('所属角色已停用')).toBeInTheDocument();
    expect(switchRequests).toEqual([]);
  });

  it('clears the in-memory auth token when restoring /auth/me is rejected', async () => {
    window.history.pushState({}, '', '/account/me');
    setApiAuthToken('expired-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ error: { code: 'UNAUTHORIZED', message: '登录已失效' } }, 401);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '登录 Cogentia' })).toBeInTheDocument();
    expect(screen.getByText('登录状态已失效，请重新登录')).toBeInTheDocument();
    expect(getStoredAuthToken()).toBeUndefined();
  });

  it('restores the authenticated page after a browser refresh from volatile session memory', async () => {
    const originalSharedWorker = Object.getOwnPropertyDescriptor(globalThis, 'SharedWorker');
    const requests: Array<{ auth?: string; url: string }> = [];

    class InMemorySharedWorker {
      static token: string | undefined = 'refresh-session-token';
      readonly port: MessagePort;

      addEventListener() {}

      constructor() {
        const port = {
          onmessage: null as ((event: MessageEvent) => void) | null,
          postMessage(message: { action: 'clear' | 'get' | 'set'; id: number; token?: string }) {
            if (message.action === 'set') {
              InMemorySharedWorker.token = message.token;
            } else if (message.action === 'clear') {
              InMemorySharedWorker.token = undefined;
            }
            queueMicrotask(() => {
              port.onmessage?.(new MessageEvent('message', {
                data: { id: message.id, token: InMemorySharedWorker.token }
              }));
            });
          },
          start() {}
        };
        this.port = port as unknown as MessagePort;
      }
    }

    Object.defineProperty(globalThis, 'SharedWorker', {
      configurable: true,
      value: InMemorySharedWorker
    });
    window.history.pushState({}, '', '/account/me');
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ auth: requestAuthHeader(init), url });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['product.view', 'product.field.view'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    try {
      render(<App />);

      expect(await screen.findByRole('heading', { name: '我的账号' })).toBeInTheDocument();
      expect(requests).toContainEqual({
        auth: 'Bearer refresh-session-token',
        url: 'http://127.0.0.1:8787/api/auth/me'
      });
      expect(screen.queryByRole('heading', { name: '登录 Cogentia' })).not.toBeInTheDocument();
    } finally {
      if (originalSharedWorker) {
        Object.defineProperty(globalThis, 'SharedWorker', originalSharedWorker);
      } else {
        Reflect.deleteProperty(globalThis, 'SharedWorker');
      }
    }
  });

  it('remounts product detail and refetches sensitive state after account switching', async () => {
    window.history.pushState({}, '', '/products/P-SWITCH-01');
    setApiAuthToken('admin-token');
    const requests: Array<{ auth?: string; method: string; url: string; body?: unknown }> = [];
    const productDetailRequests: Array<{ auth?: string; productName: string }> = [];
    const productFor = (productName: string) => ({
      productId: 'P-SWITCH-01',
      productCode: 'TB-SWITCH-001',
      productName,
      brandName: '测试品牌',
      specification: '标准规格',
      category: '测试品类',
      unit: '箱',
      lifecycleStage: '已上市',
      productOwner: 'U-PM-01 / 蔡燕',
      isSellable: true,
      isStockManaged: true,
      isCostRequired: true,
      productNote: '',
      status: '启用'
    });

    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const auth = requestAuthHeader(init);
      requests.push({ auth, method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'system.view', 'user.manage'],
            passwordSet: true,
            passwordResetRequired: false,
            canSwitchAccount: true
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            {
              id: 'U-ADMIN-01',
              loginAccount: 'junyu',
              name: '王钧宇',
              role: '系统管理员',
              roleId: 'system_admin',
              passwordSet: true,
              passwordResetRequired: false,
              status: '启用'
            },
            {
              id: 'U-PM-01',
              loginAccount: 'caiyan',
              name: '蔡燕',
              role: '产品经理',
              roleId: 'product_manager',
              passwordSet: true,
              passwordResetRequired: false,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/auth/switch-user')) {
        return jsonResponse({
          data: {
            token: 'target-token',
            user: {
              id: 'U-PM-01',
              loginAccount: 'caiyan',
              name: '蔡燕',
              roleId: 'product_manager',
              roleLabel: '产品经理',
              permissions: ['dashboard.view', 'product.view', 'product.field.view'],
              passwordSet: true,
              passwordResetRequired: false,
              canSwitchAccount: true
            }
          }
        });
      }
      if (url.endsWith('/products/P-SWITCH-01') && method === 'GET') {
        const productName = auth === 'Bearer target-token' ? '蔡燕可见产品' : '管理员残留产品';
        productDetailRequests.push({ auth, productName });
        return jsonResponse({
          data: {
            product: productFor(productName),
            costVersions: [],
            priceVersions: [],
            relatedSalesUnits: [],
            productRelations: [],
            inventoryByWarehouse: [],
            salesTrend: [],
            profitSteps: [],
            auditLog: []
          }
        });
      }
      if (url.endsWith('/products/P-SWITCH-01/cost-versions') || url.endsWith('/products/P-SWITCH-01/price-versions')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [],
            categories: [],
            specifications: [],
            lifecycleStages: [],
            owners: [],
            salesUnitOwners: []
          }
        });
      }
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [productFor(auth === 'Bearer target-token' ? '蔡燕可见产品' : '管理员残留产品')] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { name: '管理员残留产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '快速切换账户' }));
    const switchDialog = await screen.findByRole('dialog', { name: '切换账户' });
    fireEvent.click(within(switchDialog).getByRole('button', { name: '切换到 蔡燕' }));

    await waitFor(() => expect(getStoredAuthToken()).toBe('target-token'));
    expect(screen.queryByRole('heading', { name: '管理员残留产品' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '蔡燕可见产品' })).toBeInTheDocument();
    expect(productDetailRequests).toEqual([
      { auth: 'Bearer admin-token', productName: '管理员残留产品' },
      { auth: 'Bearer target-token', productName: '蔡燕可见产品' }
    ]);
    expect(requests).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/auth/switch-user',
        body: { userId: 'U-PM-01' }
      })
    );
  });

  it('shows switched-account simulation as read-only and exits back to the actor session', async () => {
    window.history.pushState({}, '', '/account/me');
    setApiAuthToken('simulation-token');
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-PM-01',
            loginAccount: 'caiyan',
            name: '蔡燕',
            roleId: 'product_manager',
            roleLabel: '产品经理',
            permissions: ['dashboard.view', 'product.view', 'product.create', 'product.edit', 'cost.edit', 'price.edit'],
            passwordSet: true,
            passwordResetRequired: false,
            canSwitchAccount: true,
            impersonation: { active: true, readOnly: true, actorId: 'U-ADMIN-01', actorName: '王钧宇' }
          }
        });
      }
      if (url.endsWith('/auth/exit-switch')) {
        return jsonResponse({
          data: {
            token: 'actor-token',
            user: {
              id: 'U-ADMIN-01',
              loginAccount: 'junyu',
              name: '王钧宇',
              roleId: 'system_admin',
              roleLabel: '系统管理员',
              permissions: ['dashboard.view', 'system.view', 'user.manage'],
              passwordSet: true,
              passwordResetRequired: false,
              canSwitchAccount: true
            }
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('模拟观察(只读)')).toBeInTheDocument();
    expect(screen.getByText('以 蔡燕 视角查看，所有写入操作已禁用。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '切换账户' })).not.toBeInTheDocument();

    await act(async () => {
      window.dispatchEvent(new Event('rbos:switch-account'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByRole('dialog', { name: '切换账户' })).not.toBeInTheDocument();
    expect(requests.some((entry) => entry.url.endsWith('/users'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '退出模拟' }));

    await waitFor(() => expect(getStoredAuthToken()).toBe('actor-token'));
    await waitFor(() => expect(screen.queryByText('模拟观察(只读)')).not.toBeInTheDocument());
    expect(screen.getAllByText('王钧宇').length).toBeGreaterThan(0);
    expect(requests).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/auth/exit-switch'
      })
    );
  });

  it('preserves search and hash state when replacing legacy routes', async () => {
    window.history.pushState({}, '', '/channel-quotes?state=edit#draft');

    render(<App />);

    await waitFor(() => expect(window.location.pathname).toBe('/sales/quotes'));
    expect(window.location.search).toBe('?state=edit');
    expect(window.location.hash).toBe('#draft');
  });

  it('applies query-bearing legacy redirects once under strict effects', async () => {
    window.history.pushState({}, '', '/sales/dashboard');

    render(<App />);

    await waitFor(() => expect(window.location.pathname).toBe('/sales/volume'));
    expect(window.location.search).toBe('?view=overview');
  });

  it('clears stale hash state when in-app navigation targets the same path without a fragment', async () => {
    window.history.pushState({}, '', '/sales/quotes#draft');

    render(<App />);

    act(() => {
      window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/sales/quotes' } }));
    });

    expect(window.location.pathname).toBe('/sales/quotes');
    expect(window.location.hash).toBe('');
  });

  it('keeps the authenticated admin identity in the product shell', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('admin-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'product.create', 'product.edit']
          }
        });
      }
      if (url.endsWith('/products/list-projection')) {
        return productListProjectionResponse({
          data: [
            {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '原始备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [{ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            categories: [{ id: 'CAT-RTD', kind: 'categories', name: '植物蛋白饮品', code: 'RTD', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            specifications: [{ id: 'SPEC-180G10', kind: 'specifications', name: '180g*10 袋/箱', code: '180G10', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    await waitFor(() => expect(screen.getByText('王钧宇')).toBeInTheDocument());
    expect(screen.getByText('系统管理员')).toBeInTheDocument();
    expect(screen.queryByText('产品经理')).not.toBeInTheDocument();
    const catalogButton = await screen.findByRole('button', { name: '参数管理' });
    expect(catalogButton.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '管理品牌/品类/产品/规格' })).not.toBeInTheDocument();
  });

  it('uses DataTable header filters on the product list route', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('admin-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'product.create', 'product.edit', 'export.excel']
          }
        });
      }
      if (url.endsWith('/products/list-projection')) {
        return productListProjectionResponse({
          data: [
            {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '原始备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            },
            {
              productId: 'P-FZ-XRN',
              productCode: 'BR-RTD-ALT-BOX-002',
              productName: '杏仁奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '200g*12 袋/箱',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '试销期',
              status: '启用'
            }
          ],
          meta: { total: 2 }
        });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [{ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            categories: [{ id: 'CAT-RTD', kind: 'categories', name: '植物蛋白饮品', code: 'RTD', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            specifications: [{ id: 'SPEC-180G10', kind: 'specifications', name: '180g*10 袋/箱', code: '180G10', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            lifecycleStages: [
              { id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', owner: 'U-PM-01 / 蔡燕', status: '启用' },
              { id: 'LIFE-TRIAL', kind: 'lifecycleStages', name: '试销期', code: 'TRIAL', owner: 'U-PM-01 / 蔡燕', status: '启用' }
            ],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    const { container } = render(<App />);

    await waitFor(() => expect(screen.getByText('鹰嘴豆奶')).toBeInTheDocument());
    expect(screen.queryByText('产品总数')).not.toBeInTheDocument();
    expect(screen.queryByText('未维护项')).not.toBeInTheDocument();
    expect(screen.queryByText('价格体系完整')).not.toBeInTheDocument();

    const productTable = container.querySelector('.product-detail__panel table');
    if (!productTable) {
      throw new Error('product list table is missing');
    }
    const productHeaders = Array.from(productTable.querySelectorAll('thead th')).map((header) => (header.textContent?.replace(/\s+/g, '') ?? '').replace(/[↑↓]\d*$/, ''));
    expect(productHeaders.slice(0, 9)).toEqual(['品牌', '产品名称', '分类', '规格', '产品编码', '备注', '维护负责人', '线上测算成本', '线上建议零售价']);
    expect(productHeaders).not.toContain('底价');
    const productNameHeader = Array.from(productTable.querySelectorAll('thead th')).find((header) => header.textContent?.includes('产品名称'));
    const brandHeader = Array.from(productTable.querySelectorAll('thead th')).find((header) => header.textContent?.includes('品牌'));
    expect(productNameHeader).toHaveAttribute('data-frozen', 'left');
    expect(productNameHeader).toHaveAttribute('data-align', 'center');
    expect(brandHeader).not.toHaveAttribute('data-frozen');
    expect(brandHeader).toHaveAttribute('data-align', 'center');
    expect(within(productTable as HTMLElement).getByText('鹰嘴豆奶').closest('td')).toHaveAttribute('data-align', 'center');
    expect(productNameHeader).toHaveAttribute('data-fixed-mode', 'in-place');
    expect(brandHeader).not.toHaveAttribute('data-fixed-mode');
    expect(screen.queryByRole('button', { name: '设置冻结列' })).not.toBeInTheDocument();
    expect(within(productTable as HTMLElement).getByText('原始备注')).toBeInTheDocument();
    expect(container.querySelector('.ds-filter-bar')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '生命周期列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '筛选…' }));
    const lifecycleSelect = screen.getByRole('combobox', { name: '生命周期' });
    chooseSelectOption(lifecycleSelect, '试销期');

    expect(screen.queryByText('鹰嘴豆奶')).not.toBeInTheDocument();
    expect(screen.getByText('杏仁奶')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移除筛选 生命周期: 试销期' })).toBeInTheDocument();
  });

  it('opens a cost model sheet and references the summed cost in the price system', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('admin-token');
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'product.edit', 'cost.edit', 'price.edit']
          }
        });
      }
      if (url.endsWith('/products/list-projection')) {
        return productListProjectionResponse({
          data: [
            {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '试算备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        }, {
          'P-RTD-CP': {
            latestCostVersion: {
              id: 'CV-001',
              versionNo: 'v1',
              status: '已生效',
              effectiveFrom: '2026-06-01',
              effectiveTo: null,
              changeReason: '初始成本',
              snapshot: {
                estimatedBomCost: 99,
                teamCost: 45.1,
                materialCost: 28.2,
                packagingCost: 7.1,
                processingCost: 4.5,
                lossCost: 2.7
              }
            },
            latestPriceVersion: {
              id: 'PV-001',
              versionNo: 'v1',
              status: '已生效',
              effectiveFrom: '2026-06-01',
              effectiveTo: null,
              changeReason: '初始价格',
              snapshot: { msrp: 199, standardPrice: 159, channelGuidancePrice: 149, floorPrice: 99 }
            }
          }
        });
      }
      if (url.endsWith('/products/P-RTD-CP')) {
        return jsonResponse({
          data: {
            product: {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '试算备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            },
            costVersions: [
              {
                id: 'CV-001',
                versionNo: 'v1',
                status: '已生效',
                effectiveFrom: '2026-06-01',
                effectiveTo: null,
                changeReason: '初始成本',
                snapshot: {
                  estimatedBomCost: 99,
                  teamCost: 45.1,
                  materialCost: 28.2,
                  packagingCost: 7.1,
                  processingCost: 4.5,
                  lossCost: 2.7
                }
              }
            ],
            priceVersions: [
              {
                id: 'PV-001',
                versionNo: 'v1',
                status: '已生效',
                effectiveFrom: '2026-06-01',
                effectiveTo: null,
                changeReason: '初始价格',
                snapshot: { msrp: 199, standardPrice: 159, channelGuidancePrice: 149, floorPrice: 99 }
              }
            ],
            relatedSalesUnits: []
          }
        });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/products/P-RTD-CP/price-versions')) {
        return jsonResponse({ data: { id: 'PV-002', snapshot: { standardPrice: 159.2 } } }, 201);
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [{ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            categories: [{ id: 'CAT-RTD', kind: 'categories', name: '植物蛋白饮品', code: 'RTD', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            specifications: [{ id: 'SPEC-180G10', kind: 'specifications', name: '180g*10 袋/箱', code: '180G10', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    const { container } = render(<App />);

    await screen.findByText('鹰嘴豆奶');
    const pageHeaderActions = container.querySelector('.ds-page-header__actions');
    if (!pageHeaderActions) {
      throw new Error('product page header actions are missing');
    }
    fireEvent.click(within(pageHeaderActions as HTMLElement).getByRole('button', { name: '测算成本' }));

    const costDialog = await screen.findByRole('dialog');
    expect(within(costDialog).queryByText('离开产品列表查看全产品成本模型与公式汇总')).not.toBeInTheDocument();
    expect(within(costDialog).queryByText('公式已试算')).not.toBeInTheDocument();
    expect(within(costDialog).queryByText('产品数')).not.toBeInTheDocument();
    expect(within(costDialog).queryByText('原料成本合计')).not.toBeInTheDocument();
    expect(within(costDialog).queryByText('包材成本合计')).not.toBeInTheDocument();
    expect(within(costDialog).queryByText('测算成本合计')).not.toBeInTheDocument();
    expect(within(costDialog).queryByLabelText('测算成本参数栏')).not.toBeInTheDocument();
    const costRegion = within(costDialog).getByRole('region', { name: '测算成本模型可编辑表格' });
    const costHeaders = Array.from(costRegion.querySelectorAll('thead tr:nth-child(2) th')).map(
      (header) => header.querySelector('.product-detail__sheet-label-info > span:first-child')?.textContent?.replace(/\s+/g, '') ?? ''
    );
    expect(costHeaders.slice(0, 17)).toEqual([
      '品牌',
      '产品名称',
      '备注',
      '产品编码',
      '内料成本',
      '加工费用',
      '内包装成本',
      '其他成本',
      '总最小单位成本',
      '箱规/盒规',
      '内盒成本',
      '快递箱成本',
      '其他包材成本',
      '总包材成本',
      '出厂成本',
      '快递成本',
      '线上成本'
    ]);
    expect(costRegion.querySelector('thead tr:nth-child(2) th:nth-child(5)')).toHaveClass('product-detail__sheet-cell--minimum-group');
    expect(costRegion.querySelector('thead tr:nth-child(2) th:nth-child(9)')).toHaveClass('product-detail__sheet-cell--cost-total');
    expect(costRegion.querySelector('thead tr:nth-child(2) th:nth-child(11)')).toHaveClass('product-detail__sheet-cell--packaging-group');
    expect(costRegion.querySelector('thead tr:nth-child(2) th:nth-child(14)')).toHaveClass('product-detail__sheet-cell--cost-total');
    expect(costRegion.querySelector('thead tr:nth-child(2) th:nth-child(15)')).toHaveClass('product-detail__sheet-cell--cost-highlight');
    expect(costRegion.querySelector('thead tr:nth-child(2) th:nth-child(17)')).toHaveClass('product-detail__sheet-cell--cost-highlight');
    expect(costRegion.querySelector('thead tr:nth-child(1) th:nth-child(12) .product-detail__sheet-header-popover')).not.toBeInTheDocument();
    const shippingBoxHeader = costRegion.querySelector('thead tr:nth-child(2) th:nth-child(12)');
    expect(shippingBoxHeader).toBeTruthy();
    expect(within(shippingBoxHeader as HTMLElement).getByRole('button', { name: '快递箱成本字段说明' })).toBeInTheDocument();
    const quantitySpecHeader = costRegion.querySelector('thead tr:nth-child(2) th:nth-child(10)');
    expect(quantitySpecHeader).toBeTruthy();
    const quantitySpecTrigger = within(quantitySpecHeader as HTMLElement).getByRole('button', { name: '箱规/盒规字段说明' });
    fireEvent.mouseEnter(quantitySpecTrigger);
    const quantitySpecTooltipText = document.body.querySelector('.product-detail__sheet-header-popover')?.textContent ?? '';
    expect(quantitySpecTooltipText.match(/数量规格/g)?.length).toBe(1);
    fireEvent.mouseLeave(quantitySpecTrigger);
    await waitFor(() => expect(document.body.querySelector('.product-detail__sheet-header-popover')).not.toBeInTheDocument());
    const onlineCostWidth = Number.parseInt((costRegion.querySelector('colgroup col:nth-child(17)') as HTMLTableColElement).style.width, 10);
    expect(onlineCostWidth).toBeLessThanOrEqual(144);
    await waitFor(() => expect(within(costRegion).getAllByText('¥42.50').length).toBeGreaterThan(0));
    const minimumUnitHeader = costRegion.querySelector('thead tr:nth-child(2) th:nth-child(9)');
    expect(minimumUnitHeader).toBeTruthy();
    fireEvent.mouseEnter(within(minimumUnitHeader as HTMLElement).getByRole('button', { name: '总最小单位成本字段说明' }));
    const minimumUnitFormulaInput = (await screen.findByLabelText('总最小单位成本列公式')) as HTMLInputElement;
    expect(minimumUnitFormulaInput).toHaveValue('=E+F+G+H');
    expect(minimumUnitFormulaInput).toBeDisabled();
    expect(costRegion.querySelector('tbody tr:first-child td:nth-child(5) .product-detail__sheet-source-indicator[data-source-kind="number"]')).toBeInTheDocument();
    expect(costRegion.querySelector('tbody tr:first-child td:nth-child(9) .product-detail__sheet-source-indicator[data-source-kind="formula"]')).toBeInTheDocument();

    fireEvent.click(within(costDialog).getByRole('button', { name: '编辑测算成本' }));
    expect(minimumUnitFormulaInput).not.toBeDisabled();
    const minimumUnitButton = costRegion.querySelector('tbody tr:first-child td:nth-child(9) button.product-detail__sheet-result-button');
    const minimumUnitCell = costRegion.querySelector('tbody tr:first-child td:nth-child(9)');
    expect(minimumUnitButton).toBeTruthy();
    expect(minimumUnitCell).toBeTruthy();
    fireEvent.click(minimumUnitButton as HTMLButtonElement);
    await expectFloatingNotification('总最小单位成本为公式单元格，请先解锁本行后再修改。');
    fireEvent.click(within(minimumUnitCell as HTMLElement).getByRole('button', { name: '解锁鹰嘴豆奶总最小单位成本公式' }));
    fireEvent.click(minimumUnitButton as HTMLButtonElement);
    const rowMinimumFormulaInput = await within(minimumUnitCell as HTMLElement).findByDisplayValue('=E+F+G+H');
    fireEvent.change(rowMinimumFormulaInput, { target: { value: '=E+F+G+H+1' } });
    fireEvent.blur(rowMinimumFormulaInput);
    fireEvent.change(minimumUnitFormulaInput, { target: { value: '=E+F+G+H+2' } });
    await waitFor(() => expect(within(costRegion).getAllByText('¥43.50').length).toBeGreaterThan(0));
    const innerMaterialCellButton = costRegion.querySelector('tbody tr:first-child td:nth-child(5) button');
    expect(innerMaterialCellButton).toBeTruthy();
    fireEvent.click(innerMaterialCellButton as HTMLButtonElement);
    const innerMaterialInput = await within(costRegion).findByDisplayValue('28.2');
    fireEvent.change(innerMaterialInput, { target: { value: '30' } });
    await waitFor(() => expect(within(costRegion).getAllByText('¥45.30').length).toBeGreaterThan(0));
    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValue(null);
    const innerMaterialCell = costRegion.querySelector('tbody tr:first-child td:nth-child(5)');
    expect(innerMaterialCell).toBeTruthy();
    fireEvent.contextMenu(innerMaterialCell as HTMLTableCellElement);
    const noteTextarea = within(innerMaterialCell as HTMLTableCellElement).getByLabelText('内料成本备注');
    fireEvent.change(noteTextarea, { target: { value: '工厂全包报价' } });
    fireEvent.click(within(innerMaterialCell as HTMLTableCellElement).getByRole('button', { name: '保存' }));
    expect(promptSpy).not.toHaveBeenCalled();
    expect(within(innerMaterialCell as HTMLTableCellElement).getByRole('button', { name: '编辑内料成本备注' })).toHaveTextContent('工厂全包报价');
    expect((innerMaterialCell as HTMLTableCellElement).querySelector('.product-detail__sheet-note-dot')).toBeInTheDocument();
    promptSpy.mockRestore();

    fireEvent.click(within(costDialog).getAllByRole('button', { name: '关闭' }).at(-1) as HTMLButtonElement);
    fireEvent.click(within(pageHeaderActions as HTMLElement).getByRole('button', { name: '价格体系' }));

    const priceDialog = await screen.findByRole('dialog');
    expect(within(priceDialog).queryByText('离开产品列表查看全产品成本、价格与公式试算')).not.toBeInTheDocument();
    expect(within(priceDialog).queryByText('公式已试算')).not.toBeInTheDocument();
    expect(within(priceDialog).queryByText('产品数')).not.toBeInTheDocument();
    expect(within(priceDialog).queryByText('测算成本合计')).not.toBeInTheDocument();
    expect(within(priceDialog).queryByText('标准售价试算合计')).not.toBeInTheDocument();
    expect(within(priceDialog).queryByText('单位毛利合计')).not.toBeInTheDocument();
    expect(within(priceDialog).queryByLabelText('价格体系参数栏')).not.toBeInTheDocument();
    const priceRegion = within(priceDialog).getByRole('region', { name: '价格体系可编辑表格' });
    const priceCostCell = priceRegion.querySelector('tbody tr:first-child td:nth-child(5)');
    const legacyRowToken = ['{', 'row', '}'].join('');
    const expectedDealHeader = priceRegion.querySelector('thead tr:nth-child(2) th:nth-child(8)');
    expect(expectedDealHeader).toBeTruthy();
    const expectedDealHeaderTrigger = within(expectedDealHeader as HTMLElement).getByRole('button', { name: '线上预计成交价字段说明' });
    fireEvent.mouseEnter(expectedDealHeaderTrigger);
    const expectedDealFormulaInput = (await screen.findByLabelText('线上预计成交价列公式')) as HTMLInputElement;
    expect(expectedDealFormulaInput).toHaveValue('=ROUND(F*G,2)');
    expect(expectedDealFormulaInput.value.includes(legacyRowToken)).toBe(false);
    expect(expectedDealFormulaInput).toBeDisabled();
    expect(priceRegion.querySelector('thead tr:nth-child(1) th:nth-child(8) .product-detail__sheet-header-popover')).not.toBeInTheDocument();
    expect(within(priceRegion.querySelector('thead tr:nth-child(2) th:nth-child(8)') as HTMLElement).getByRole('button', { name: '线上预计成交价字段说明' })).toBeInTheDocument();
    const priceOnlineCostWidth = Number.parseInt((priceRegion.querySelector('colgroup col:nth-child(5)') as HTMLTableColElement).style.width, 10);
    expect(priceOnlineCostWidth).toBeLessThanOrEqual(132);
    expect(within(priceRegion).getAllByText('线上测算成本').length).toBeGreaterThan(0);
    expect(priceCostCell).toBeTruthy();
    await waitFor(() => expect(within(priceCostCell as HTMLElement).getByText('¥45.30')).toBeInTheDocument());
    expect(within(priceCostCell as HTMLElement).queryByRole('textbox')).not.toBeInTheDocument();
    expect(priceRegion.querySelector('tbody tr:first-child td:nth-child(8) .product-detail__sheet-source-indicator[data-source-kind="formula"]')).toBeInTheDocument();
    expect(priceRegion.querySelector('tbody tr:first-child td:nth-child(9) .product-detail__sheet-source-indicator[data-source-kind="formula"]')).toBeInTheDocument();
    fireEvent.click(within(priceDialog).getByRole('button', { name: '编辑价格体系' }));
    expect(expectedDealFormulaInput).not.toBeDisabled();
    const expectedDealCell = priceRegion.querySelector('tbody tr:first-child td:nth-child(8)');
    const expectedDealButton = expectedDealCell?.querySelector('button.product-detail__sheet-result-button');
    expect(expectedDealCell).toBeTruthy();
    expect(expectedDealButton).toBeTruthy();
    fireEvent.click(expectedDealButton as HTMLButtonElement);
    await expectFloatingNotification('线上预计成交价为公式单元格，请先解锁本行后再修改。');
    fireEvent.click(within(expectedDealCell as HTMLElement).getByRole('button', { name: '解锁鹰嘴豆奶线上预计成交价公式' }));
    fireEvent.click(expectedDealButton as HTMLButtonElement);
    const expectedDealRowInput = await within(expectedDealCell as HTMLElement).findByDisplayValue('=ROUND(F*G,2)');
    fireEvent.change(expectedDealRowInput, { target: { value: '=ROUND(F*0.8,2)' } });
    fireEvent.blur(expectedDealRowInput);
    fireEvent.change(expectedDealFormulaInput, { target: { value: '=ROUND(F*0.75,2)' } });
    await waitFor(() => expect(within(expectedDealCell as HTMLElement).getByText('¥159.20')).toBeInTheDocument());

    fireEvent.click(within(priceDialog).getByRole('button', { name: '保存价格体系' }));
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.url.endsWith('/products/P-RTD-CP/price-versions'))).toBe(true));
    const priceVersionRequest = requests.find((request) => request.method === 'POST' && request.url.endsWith('/products/P-RTD-CP/price-versions'));
    const priceBody = priceVersionRequest?.body as Record<string, unknown>;
    expect(priceBody.priceColumnFormulas).toMatchObject({ expectedDealPrice: '=ROUND(F*0.75,2)' });
    expect(priceBody.priceFormulaOverrides).toMatchObject({ expectedDealPrice: '=ROUND(F*0.8,2)' });
    expect((priceBody.priceInputSources as Record<string, unknown> | undefined) ?? {}).not.toHaveProperty('expectedDealPrice');
  });

  it('shows cost maintenance dates and confirms maintenance without cost changes', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('admin-token');
    const today = new Date().toISOString().slice(0, 10);
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'product.edit', 'cost.edit']
          }
        });
      }
      if (url.endsWith('/products/list-projection')) {
        return productListProjectionResponse({
          data: [
            {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '试算备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        }, {
          'P-RTD-CP': {
            latestCostVersion: {
              id: 'CV-001',
              versionNo: 'v1',
              status: '已生效',
              effectiveFrom: '2026-06-01',
              effectiveTo: null,
              changeReason: '初始成本',
              snapshot: {
                estimatedBomCost: 42.5,
                materialCost: 28.2,
                packagingCost: 7.1,
                processingCost: 4.5,
                lossCost: 2.7
              }
            }
          }
        });
      }
      if (url.endsWith('/products/P-RTD-CP') && (init?.method ?? 'GET') === 'GET') {
        return jsonResponse({
          data: {
            product: {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '试算备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            },
            costVersions: [
              {
                id: 'CV-001',
                versionNo: 'v1',
                status: '已生效',
                effectiveFrom: '2026-06-01',
                effectiveTo: null,
                changeReason: '初始成本',
                snapshot: {
                  estimatedBomCost: 42.5,
                  materialCost: 28.2,
                  packagingCost: 7.1,
                  processingCost: 4.5,
                  lossCost: 2.7
                }
              }
            ],
            priceVersions: [],
            relatedSalesUnits: []
          }
        });
      }
      if (url.endsWith('/products/P-RTD-CP/cost-versions')) {
        return jsonResponse({ data: { id: 'CV-002', snapshot: { estimatedBomCost: 42.5 } } }, 201);
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [{ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            categories: [{ id: 'CAT-RTD', kind: 'categories', name: '植物蛋白饮品', code: 'RTD', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            specifications: [{ id: 'SPEC-180G10', kind: 'specifications', name: '180g*10 袋/箱', code: '180G10', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    const { container } = render(<App />);

    await screen.findByText('鹰嘴豆奶');
    const pageHeaderActions = container.querySelector('.ds-page-header__actions');
    if (!pageHeaderActions) {
      throw new Error('product page header actions are missing');
    }
    fireEvent.click(within(pageHeaderActions as HTMLElement).getByRole('button', { name: '测算成本' }));

    const costDialog = await screen.findByRole('dialog');
    const costRegion = within(costDialog).getByRole('region', { name: '测算成本模型可编辑表格' });
    const costHeaders = Array.from(costRegion.querySelectorAll('thead tr:nth-child(2) th')).map(
      (header) => header.querySelector('.product-detail__sheet-label-info > span:first-child')?.textContent?.replace(/\s+/g, '') ?? ''
    );
    expect(costHeaders).toContain('维护日期');
    expect(costHeaders).not.toContain('成本状态');
    expect(within(costRegion).getByText('2026-06-01')).toBeInTheDocument();

    fireEvent.click(within(costRegion).getByRole('button', { name: '确认维护鹰嘴豆奶成本日期' }));

    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.url.endsWith('/products/P-RTD-CP/cost-versions'))).toBe(true));
    const manualCostVersionRequest = requests.find((request) => request.method === 'POST' && request.url.endsWith('/products/P-RTD-CP/cost-versions'));
    const manualCostVersionBody = manualCostVersionRequest?.body as Record<string, unknown>;
    expect(manualCostVersionBody).toEqual(
      expect.objectContaining({
        effectiveFrom: today,
        changeReason: '工作台确认维护日期'
      })
    );
    expect(Number(manualCostVersionBody.estimatedBomCost)).toBeCloseTo(42.5);
  });

  it('updates the cost maintenance date automatically when cost inputs change', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('admin-token');
    const today = new Date().toISOString().slice(0, 10);
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'product.edit', 'cost.edit']
          }
        });
      }
      if (url.endsWith('/products/list-projection')) {
        return productListProjectionResponse({
          data: [
            {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '试算备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        }, {
          'P-RTD-CP': {
            latestCostVersion: {
              id: 'CV-001',
              versionNo: 'v1',
              status: '已生效',
              effectiveFrom: '2026-06-01',
              effectiveTo: null,
              changeReason: '初始成本',
              snapshot: {
                estimatedBomCost: 42.5,
                materialCost: 28.2,
                packagingCost: 7.1,
                processingCost: 4.5,
                lossCost: 2.7
              }
            }
          }
        });
      }
      if (url.endsWith('/products/P-RTD-CP') && (init?.method ?? 'GET') === 'GET') {
        return jsonResponse({
          data: {
            product: {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '试算备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            },
            costVersions: [
              {
                id: 'CV-001',
                versionNo: 'v1',
                status: '已生效',
                effectiveFrom: '2026-06-01',
                effectiveTo: null,
                changeReason: '初始成本',
                snapshot: {
                  estimatedBomCost: 42.5,
                  materialCost: 28.2,
                  packagingCost: 7.1,
                  processingCost: 4.5,
                  lossCost: 2.7
                }
              }
            ],
            priceVersions: [],
            relatedSalesUnits: []
          }
        });
      }
      if (url.endsWith('/products/P-RTD-CP/cost-versions')) {
        return jsonResponse({ data: { id: 'CV-002', snapshot: { estimatedBomCost: 44.3 } } }, 201);
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [{ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            categories: [{ id: 'CAT-RTD', kind: 'categories', name: '植物蛋白饮品', code: 'RTD', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            specifications: [{ id: 'SPEC-180G10', kind: 'specifications', name: '180g*10 袋/箱', code: '180G10', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    const { container } = render(<App />);

    await screen.findByText('鹰嘴豆奶');
    const pageHeaderActions = container.querySelector('.ds-page-header__actions');
    if (!pageHeaderActions) {
      throw new Error('product page header actions are missing');
    }
    fireEvent.click(within(pageHeaderActions as HTMLElement).getByRole('button', { name: '测算成本' }));

    const costDialog = await screen.findByRole('dialog');
    const costRegion = within(costDialog).getByRole('region', { name: '测算成本模型可编辑表格' });
    fireEvent.click(within(costDialog).getByRole('button', { name: '编辑测算成本' }));
    const innerMaterialCellButton = costRegion.querySelector('tbody tr:first-child td:nth-child(5) button');
    expect(innerMaterialCellButton).toBeTruthy();
    fireEvent.click(innerMaterialCellButton as HTMLButtonElement);
    const innerMaterialInput = await within(costRegion).findByDisplayValue('28.2');
    fireEvent.change(innerMaterialInput, { target: { value: '30' } });

    expect(within(costRegion).getByText(today)).toBeInTheDocument();
    fireEvent.click(within(costDialog).getByRole('button', { name: '保存测算成本' }));

    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.url.endsWith('/products/P-RTD-CP/cost-versions'))).toBe(true));
    const savedCostVersionRequest = requests.find((request) => request.method === 'POST' && request.url.endsWith('/products/P-RTD-CP/cost-versions'));
    const savedCostVersionBody = savedCostVersionRequest?.body as Record<string, unknown>;
    expect(savedCostVersionBody).toEqual(expect.objectContaining({ effectiveFrom: today }));
    expect(Number(savedCostVersionBody.estimatedBomCost)).toBeCloseTo(44.3);
  });

  it('keeps calculated cost columns formula-backed and carries cell notes when saving detail edits', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('admin-token');
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'product.edit', 'cost.edit']
          }
        });
      }
      if (url.endsWith('/products/list-projection')) {
        return productListProjectionResponse({
          data: [
            {
              productId: 'P-WH-RD',
              productCode: 'FZ-WH-RD-001',
              productName: '五黑红枣饮',
              brandName: '馥植 Fiteaze',
              category: '冲调饮品',
              specification: '10 袋/盒',
              productNote: '试算备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        }, {
          'P-WH-RD': {
            latestCostVersion: {
              id: 'CV-WH-001',
              versionNo: 'v1',
              status: '已生效',
              effectiveFrom: '2026-06-01',
              effectiveTo: null,
              changeReason: '初始成本',
              snapshot: {
                innerMaterialCost: 28.2,
                processingCost: 4.5,
                innerPackagingCost: 0,
                otherCost: 2.7,
                minimumUnitCost: 35.4,
                materialCost: 35.4,
                quantitySpec: 1,
                innerBoxCost: 4,
                shippingBoxCost: 3.1,
                otherPackagingCost: 0,
                packagingCost: 7.1,
                factoryCost: 42.5,
                estimatedBomCost: 42.5,
                onlineCost: 42.5,
                costInputSources: {
                  innerMaterialCost: 'manual',
                  processingCost: 'manual',
                  innerPackagingCost: 'manual',
                  otherCost: 'manual',
                  quantitySpec: 'manual',
                  innerBoxCost: 'manual',
                  shippingBoxCost: 'manual',
                  otherPackagingCost: 'manual'
                },
                costCellNotes: { otherCost: '原有其他成分备注' }
              }
            }
          }
        });
      }
      if (url.endsWith('/products/P-WH-RD') && (init?.method ?? 'GET') === 'GET') {
        return jsonResponse({
          data: {
            product: {
              productId: 'P-WH-RD',
              productCode: 'FZ-WH-RD-001',
              productName: '五黑红枣饮',
              brandName: '馥植 Fiteaze',
              category: '冲调饮品',
              specification: '10 袋/盒',
              productNote: '试算备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            },
            costVersions: [
              {
                id: 'CV-WH-001',
                versionNo: 'v1',
                status: '已生效',
                effectiveFrom: '2026-06-01',
                effectiveTo: null,
                changeReason: '初始成本',
                snapshot: {
                  innerMaterialCost: 28.2,
                  processingCost: 4.5,
                  innerPackagingCost: 0,
                  otherCost: 2.7,
                  minimumUnitCost: 35.4,
                  materialCost: 35.4,
                  quantitySpec: 1,
                  innerBoxCost: 4,
                  shippingBoxCost: 3.1,
                  otherPackagingCost: 0,
                  packagingCost: 7.1,
                  factoryCost: 42.5,
                  estimatedBomCost: 42.5,
                  onlineCost: 42.5,
                  costInputSources: {
                    innerMaterialCost: 'manual',
                    processingCost: 'manual',
                    innerPackagingCost: 'manual',
                    otherCost: 'manual',
                    quantitySpec: 'manual',
                    innerBoxCost: 'manual',
                    shippingBoxCost: 'manual',
                    otherPackagingCost: 'manual'
                  },
                  costCellNotes: { otherCost: '原有其他成分备注' }
                }
              }
            ],
            priceVersions: [],
            relatedSalesUnits: []
          }
        });
      }
      if (url.endsWith('/products/P-WH-RD/cost-versions')) {
        return jsonResponse({ data: { id: 'CV-WH-002', snapshot: { estimatedBomCost: 43.5 } } }, 201);
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [{ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            categories: [{ id: 'CAT-DRINK', kind: 'categories', name: '冲调饮品', code: 'DRINK', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            specifications: [{ id: 'SPEC-10', kind: 'specifications', name: '10 袋/盒', code: '10', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    const { container } = render(<App />);

    await screen.findByText('五黑红枣饮');
    const pageHeaderActions = container.querySelector('.ds-page-header__actions');
    if (!pageHeaderActions) {
      throw new Error('product page header actions are missing');
    }
    fireEvent.click(within(pageHeaderActions as HTMLElement).getByRole('button', { name: '测算成本' }));

    const costDialog = await screen.findByRole('dialog');
    const costRegion = within(costDialog).getByRole('region', { name: '测算成本模型可编辑表格' });
    expect(costRegion.querySelector('tbody tr:first-child td:nth-child(9) .product-detail__sheet-source-indicator[data-source-kind="formula"]')).toBeInTheDocument();
    expect(within(costRegion).getByRole('button', { name: '编辑其他成本备注' })).toHaveTextContent('原有其他成分备注');

    fireEvent.click(within(costDialog).getByRole('button', { name: '编辑测算成本' }));
    const minimumUnitButton = costRegion.querySelector('tbody tr:first-child td:nth-child(9) button.product-detail__sheet-result-button');
    expect(minimumUnitButton).toBeTruthy();
    const minimumUnitCell = costRegion.querySelector('tbody tr:first-child td:nth-child(9)');
    expect(minimumUnitCell).toBeTruthy();
    fireEvent.click(minimumUnitButton as HTMLButtonElement);
    expect((minimumUnitCell as HTMLTableCellElement).querySelector('.product-detail__sheet-input--formula')).not.toBeInTheDocument();
    await expectFloatingNotification('总最小单位成本为公式单元格，请先解锁本行后再修改。');
    fireEvent.click(within(minimumUnitCell as HTMLTableCellElement).getByRole('button', { name: '解锁五黑红枣饮总最小单位成本公式' }));
    fireEvent.click(minimumUnitButton as HTMLButtonElement);
    const minimumUnitInput = await within(minimumUnitCell as HTMLTableCellElement).findByDisplayValue('=E+F+G+H');
    fireEvent.change(minimumUnitInput, { target: { value: '=E+F+G+H+1' } });
    fireEvent.blur(minimumUnitInput);
    const otherCostButton = costRegion.querySelector('tbody tr:first-child td:nth-child(8) button');
    expect(otherCostButton).toBeTruthy();
    fireEvent.click(otherCostButton as HTMLButtonElement);
    const otherCostInput = await within(costRegion).findByDisplayValue('2.7');
    fireEvent.change(otherCostInput, { target: { value: '3.7' } });
    await waitFor(() => expect(within(costRegion).getAllByText('¥44.50').length).toBeGreaterThan(0));

    fireEvent.click(within(costDialog).getByRole('button', { name: '保存测算成本' }));
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.url.endsWith('/products/P-WH-RD/cost-versions'))).toBe(true));
    const costVersionRequest = requests.find((request) => request.method === 'POST' && request.url.endsWith('/products/P-WH-RD/cost-versions'));
    const body = costVersionRequest?.body as Record<string, unknown>;
    expect(body.costCellNotes).toMatchObject({ otherCost: '原有其他成分备注' });
    expect(body.costColumnFormulas).toMatchObject({ minimumUnitCost: '=E+F+G+H' });
    expect(body.costFormulaOverrides).toMatchObject({ minimumUnitCost: '=E+F+G+H+1' });
    expect(body.costInputSources).toMatchObject({ otherCost: 'manual' });
    expect(body.costInputSources as Record<string, unknown>).not.toHaveProperty('minimumUnitCost');
    expect(Number(body.estimatedBomCost)).toBeCloseTo(44.5);
  });

  it('opens product details from table rows instead of a page header product profile action', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('admin-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'product.create', 'product.edit']
          }
        });
      }
      if (url.endsWith('/products/list-projection')) {
        return productListProjectionResponse({
          data: [
            {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '原始备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.endsWith('/products/P-RTD-CP')) {
        return jsonResponse({
          data: {
            product: {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '原始备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            },
            costVersions: [],
            priceVersions: [],
            relatedSalesUnits: []
          }
        });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [{ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            categories: [{ id: 'CAT-RTD', kind: 'categories', name: '植物蛋白饮品', code: 'RTD', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            specifications: [{ id: 'SPEC-180G10', kind: 'specifications', name: '180g*10 袋/箱', code: '180G10', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('产品列表')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /清单/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '产品资料' })).not.toBeInTheDocument();

    fireEvent.click(await screen.findByText('鹰嘴豆奶'));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看产品资料' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('鹰嘴豆奶');
    expect(within(dialog).getAllByText('BR-RTD-CP-BOX-001').length).toBeGreaterThan(0);
    const profileSummary = within(dialog).getByRole('region', { name: '基础资料' });
    expect(profileSummary).toHaveClass('ds-summary-panel');
    expect(within(profileSummary).getByText('产品名称')).toBeInTheDocument();
    expect(within(profileSummary).getByText('产品属性')).toBeInTheDocument();
    expect(within(profileSummary).getByText('维护负责人')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '基础资料' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByRole('button', { name: '成本版本' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '价格体系' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '毛利预览' })).toBeInTheDocument();
    expect(within(dialog).getByText('待维护项')).toBeInTheDocument();
    expect(within(dialog).getByText('成本未维护、价格体系未维护')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '价格体系' }));
    expect(within(dialog).getByRole('button', { name: '价格体系' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(dialog).getByRole('button', { name: '编辑产品资料' }));
    const editDialog = await screen.findByRole('dialog');
    expect(within(editDialog).getByText('编辑产品资料')).toBeInTheDocument();
    expect(within(editDialog).getByRole('button', { name: '价格体系' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(editDialog).getByText('待维护项')).toBeInTheDocument();
    expect(within(editDialog).getByText('成本未维护、价格体系未维护')).toBeInTheDocument();
  });

  it('edits product financial maintenance from the product list drawer', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('admin-token');
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'product.create', 'product.edit', 'cost.edit', 'price.edit']
          }
        });
      }
      if (url.endsWith('/products/list-projection')) {
        return productListProjectionResponse({
          data: [
            {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            }
          ],
          meta: { total: 1 }
        });
      }
      if (url.endsWith('/products/P-RTD-CP') && (init?.method ?? 'GET') === 'GET') {
        return jsonResponse({
          data: {
            product: {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            },
            costVersions: [
              {
                id: 'CV-001',
                versionNo: 'v1',
                status: '已生效',
                effectiveFrom: '2026-06-01',
                effectiveTo: null,
                changeReason: '初始成本',
                snapshot: { estimatedBomCost: 42.5, materialCost: 28.2, packagingCost: 7.1 }
              }
            ],
            priceVersions: [
              {
                id: 'PV-001',
                versionNo: 'v1',
                status: '已生效',
                effectiveFrom: '2026-06-01',
                effectiveTo: null,
                changeReason: '初始价格',
                snapshot: { msrp: 199, standardPrice: 159, channelGuidancePrice: 149, floorPrice: 99 }
              }
            ],
            relatedSalesUnits: []
          }
        });
      }
      if (url.endsWith('/products/P-RTD-CP/cost-versions')) {
        return jsonResponse({ data: { id: 'CV-002', snapshot: { estimatedBomCost: 51.2 } } }, 201);
      }
      if (url.endsWith('/products/P-RTD-CP/price-versions')) {
        return jsonResponse({ data: { id: 'PV-002', snapshot: { standardPrice: 168, floorPrice: 108 } } }, 201);
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [{ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            categories: [{ id: 'CAT-RTD', kind: 'categories', name: '植物蛋白饮品', code: 'RTD', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            specifications: [{ id: 'SPEC-180G10', kind: 'specifications', name: '180g*10 袋/箱', code: '180G10', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
          }
        });
      }
      if (url.endsWith('/products/P-RTD-CP') && init?.method === 'PATCH') {
        return jsonResponse({
          data: {
            productId: 'P-RTD-CP',
            productCode: 'BR-RTD-CP-BOX-001',
            productName: '鹰嘴豆奶升级',
            brandName: '馥植 Fiteaze',
            category: '植物蛋白饮品',
            specification: '180g*10 袋/箱',
            productNote: '售卖型试喝装备注',
            productOwner: 'U-PM-01 / 蔡燕',
            lifecycleStage: '已上市',
            status: '启用'
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    fireEvent.click((await screen.findByText('鹰嘴豆奶')).closest('tr')!);
    fireEvent.click(await screen.findByRole('menuitem', { name: '编辑产品资料' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('产品备注'), { target: { value: '售卖型试喝装备注' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '成本版本' }));
    fireEvent.change(within(dialog).getByLabelText('原料成本'), { target: { value: '31.2' } });
    fireEvent.change(within(dialog).getByLabelText('包材成本'), { target: { value: '8' } });
    fireEvent.change(within(dialog).getByLabelText('加工成本'), { target: { value: '7' } });
    fireEvent.change(within(dialog).getByLabelText('损耗成本'), { target: { value: '5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '价格体系' }));
    fireEvent.change(within(dialog).getByLabelText('标准售价'), { target: { value: '168' } });
    fireEvent.change(within(dialog).getByLabelText('最低允许价'), { target: { value: '108' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '毛利预览' }));
    expect(within(dialog).getByText('单位毛利')).toBeInTheDocument();
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    fireEvent.click(within(dialog).getByRole('button', { name: '保存产品' }));

    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/products/P-RTD-CP/cost-versions',
          body: expect.objectContaining({ estimatedBomCost: 51.2 })
        })
      )
    );
    const costVersionRequest = requests.find((request) => request.method === 'POST' && request.url === 'http://127.0.0.1:8787/api/products/P-RTD-CP/cost-versions');
    expect(costVersionRequest?.body).not.toHaveProperty('teamCost');
    expect(requests).toContainEqual(
      expect.objectContaining({
        method: 'PATCH',
        url: 'http://127.0.0.1:8787/api/products/P-RTD-CP',
        body: expect.objectContaining({ productNote: '售卖型试喝装备注' })
      })
    );
    expect(requests).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/products/P-RTD-CP/price-versions',
        body: expect.objectContaining({ standardPrice: 168, floorPrice: 108 })
      })
    );
    await waitFor(() => expect(dispatchBeforeUnload().defaultPrevented).toBe(false));
  });

  it('keeps product identity fields read-only in cost and price workbench drawers', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('admin-token');
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'product.view', 'product.field.view', 'product.create', 'product.edit', 'cost.edit', 'price.edit']
          }
        });
      }
      if (url.endsWith('/products/list-projection')) {
        return productListProjectionResponse({
          data: [
            {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              productNote: '售卖型试喝装备注'
            }
          ],
          meta: { total: 1 }
        }, {
          'P-RTD-CP': {
            latestCostVersion: {
              id: 'CV-001',
              versionNo: 'v1',
              status: '已生效',
              effectiveFrom: '2026-06-01',
              effectiveTo: null,
              changeReason: '初始成本',
              snapshot: { estimatedBomCost: 42.5, teamCost: 48, materialCost: 28.2, packagingCost: 7.1, processingCost: 4.5, lossCost: 2.7 }
            },
            latestPriceVersion: {
              id: 'PV-001',
              versionNo: 'v1',
              status: '已生效',
              effectiveFrom: '2026-06-01',
              effectiveTo: null,
              changeReason: '初始价格',
              snapshot: { msrp: 199, standardPrice: 159, channelGuidancePrice: 149, floorPrice: 99 }
            }
          }
        });
      }
      if (url.endsWith('/products/P-RTD-CP') && (init?.method ?? 'GET') === 'GET') {
        return jsonResponse({
          data: {
            product: {
              productId: 'P-RTD-CP',
              productCode: 'BR-RTD-CP-BOX-001',
              productName: '鹰嘴豆奶',
              brandName: '馥植 Fiteaze',
              category: '植物蛋白饮品',
              specification: '180g*10 袋/箱',
              productNote: '售卖型试喝装备注',
              productOwner: 'U-PM-01 / 蔡燕',
              lifecycleStage: '已上市',
              status: '启用'
            },
            costVersions: [
              {
                id: 'CV-001',
                versionNo: 'v1',
                status: '已生效',
                effectiveFrom: '2026-06-01',
                effectiveTo: null,
                changeReason: '初始成本',
                snapshot: { estimatedBomCost: 42.5, teamCost: 48, materialCost: 28.2, packagingCost: 7.1, processingCost: 4.5, lossCost: 2.7 }
              }
            ],
            priceVersions: [
              {
                id: 'PV-001',
                versionNo: 'v1',
                status: '已生效',
                effectiveFrom: '2026-06-01',
                effectiveTo: null,
                changeReason: '初始价格',
                snapshot: { msrp: 199, standardPrice: 159, channelGuidancePrice: 149, floorPrice: 99 }
              }
            ],
            relatedSalesUnits: []
          }
        });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/product-catalog/options')) {
        return jsonResponse({
          data: {
            brands: [{ id: 'BR-FZ', kind: 'brands', name: '馥植 Fiteaze', code: 'FZ', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            categories: [{ id: 'CAT-RTD', kind: 'categories', name: '植物蛋白饮品', code: 'RTD', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            specifications: [{ id: 'SPEC-180G10', kind: 'specifications', name: '180g*10 袋/箱', code: '180G10', owner: 'U-PM-01 / 蔡燕', status: '启用' }],
            lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', status: '启用' }],
            owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
          }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);
    await screen.findByText('鹰嘴豆奶');

    fireEvent.click(screen.getAllByRole('button', { name: '测算成本' })[0]);
    const costDialog = screen.getByRole('dialog');
    expect(within(costDialog).queryByDisplayValue('鹰嘴豆奶')).not.toBeInTheDocument();
    expect(within(costDialog).queryByDisplayValue('BR-RTD-CP-BOX-001')).not.toBeInTheDocument();
    expect(within(costDialog).queryByText('团队成本')).not.toBeInTheDocument();
    fireEvent.click(within(costDialog).getByRole('button', { name: '编辑测算成本' }));
    const innerMaterialButton = costDialog.querySelector('tbody tr:first-child td:nth-child(5) button');
    expect(innerMaterialButton).toBeTruthy();
    fireEvent.click(innerMaterialButton as HTMLButtonElement);
    const innerMaterialInput = await within(costDialog).findByDisplayValue('28.2');
    fireEvent.change(innerMaterialInput, { target: { value: '30' } });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    fireEvent.click(within(costDialog).getByRole('button', { name: '取消编辑' }));
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
    fireEvent.click(within(costDialog).getAllByRole('button', { name: '关闭' }).at(-1) as HTMLButtonElement);
    fireEvent.click(screen.getAllByRole('button', { name: '价格体系' })[0]);
    const priceDialog = screen.getByRole('dialog');
    expect(within(priceDialog).queryByDisplayValue('鹰嘴豆奶')).not.toBeInTheDocument();
    expect(within(priceDialog).queryByDisplayValue('BR-RTD-CP-BOX-001')).not.toBeInTheDocument();
    fireEvent.click(within(priceDialog).getByRole('button', { name: '编辑价格体系' }));
    fireEvent.change(within(priceDialog).getByDisplayValue('199'), { target: { value: '188' } });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
  });

  it('refreshes the profit dashboard from backend data instead of using a placeholder action', async () => {
    window.history.pushState({}, '', '/profit-dashboard');
    setApiAuthToken('admin-token');
    let summaryCalls = 0;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'profit.view', 'profit.field.view', 'profit.expense.edit', 'export.excel']
          }
        });
      }
      if (url.endsWith('/capabilities')) {
        return jsonResponse({ data: { futureWriteApis: false } });
      }
      if (url.endsWith('/profit-dashboard/resource')) {
        summaryCalls += 1;
        return jsonResponse({
          data: { channelContribution: [], influencers: [], salesUnits: [], expenseLedger: [], summary: {
            salesAmount: summaryCalls * 1000,
            refunds: 0,
            netSales: summaryCalls * 1000,
            productGrossProfit: summaryCalls * 500,
            fulfillmentProfit: summaryCalls * 400,
            channelContributionProfit: summaryCalls * 300,
            contributionMargin: 30,
            expenseRatio: 10,
            refundRatio: 0
          } }
        });
      }
      if (url.endsWith('/profit-dashboard/channel-contribution')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.endsWith('/profit-dashboard/influencers')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.endsWith('/profit-dashboard/sales-units')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.endsWith('/profit-dashboard/expense-ledger')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<App />);

    await waitFor(() => expect(screen.getByRole('heading', { name: '成本与利润' })).toBeInTheDocument());
    expect(await screen.findByText(/当前仅支持查看，编辑功能尚未开放。/)).toBeInTheDocument();
    expect(screen.getByText(/退款口径尚未完整纳入/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新增费用记录' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '刷新数据' }));

    await waitFor(() => expect(summaryCalls).toBeGreaterThanOrEqual(2));
  });
});
