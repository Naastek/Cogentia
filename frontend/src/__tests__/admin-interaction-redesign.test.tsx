import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { onTestFinished } from 'vitest';
import { App } from '../App';
import { clearApiAuthToken, setApiAuthToken } from '../api/services/auth';
import { configureApiClient } from '../api/client';
import { routeDefinitions } from '../app/routes';
import { getNotifications, resetNotificationsForTests } from '../design-system';
import { PlatformBrandPage, RoleManagementPage, UserListPage } from '../features/core/CorePages';
import { getRuntimeUser, setRuntimeUser } from '../lib/permission';

const originalFetch = globalThis.fetch;
const originalClipboard = navigator.clipboard;
const originalClipboardItem = globalThis.ClipboardItem;
const originalExecCommand = document.execCommand;
const generatedInitialPasswordPattern = /^(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])(?=.*[!@#$%*+\-=?])[A-Za-z0-9!@#$%*+\-=?]{16}$/;

async function expectFloatingNotification(text: string) {
  await waitFor(() => expect(getNotifications().some((notice) => String(notice.message).includes(text))).toBe(true));
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function platformShopFixtures() {
  return [
    { id: 'SHOP-WEIXIN-VIDEO', shopCode: 'SHOP-WEIXIN-VIDEO', channel: 'weixin_video', category: '自营', platform: '微信视频号', shop: '馥植 Fiteaze', owner: '陈君权', skuMappings: 0, frontStoreUrl: 'https://channels.example.test/weixin-video/fiteaze', importTemplate: '微信视频号订单模板', salesReportScope: '视频号小店销售报表', settlementEntity: '微信视频号', status: '启用' },
    { id: 'SHOP-PDD', shopCode: 'SHOP-PDD', channel: 'pdd', category: '自营', platform: '拼多多', shop: '馥植旗舰店', owner: '陈君权', skuMappings: 0, frontStoreUrl: 'https://channels.example.test/pdd/fiteaze', importTemplate: '拼多多订单模板', salesReportScope: '拼多多店铺销售报表', settlementEntity: '拼多多', status: '启用' },
    { id: 'SHOP-TMALL', shopCode: 'SHOP-TMALL', channel: 'tmall', category: '自营', platform: '天猫', shop: '馥植旗舰店', owner: '陈君权', skuMappings: 0, frontStoreUrl: 'https://channels.example.test/tmall/fiteaze', importTemplate: '天猫订单模板', salesReportScope: '天猫店铺销售报表', settlementEntity: '天猫', status: '启用' },
    { id: 'SHOP-TAOBAO', shopCode: 'SHOP-TAOBAO', channel: 'taobao', category: '自营', platform: '淘宝', shop: '馥植Fiteaze官方店', owner: '陈君权', skuMappings: 0, frontStoreUrl: 'https://channels.example.test/taobao/fiteaze', importTemplate: '淘宝订单模板', salesReportScope: '淘宝店铺销售报表', settlementEntity: '淘宝', status: '启用' },
    { id: 'SHOP-DOUYIN', shopCode: 'SHOP-DOUYIN', channel: 'douyin_shop', category: '渠道', platform: '抖音店铺', shop: '馥植广荟食品专卖店', owner: '陈君权', skuMappings: 0, frontStoreUrl: 'https://channels.example.test/douyin/fzgh', importTemplate: '抖音店铺订单模板', salesReportScope: '抖音店铺销售报表', settlementEntity: '抖音', status: '启用' },
    { id: 'SHOP-JD', shopCode: 'SHOP-JD', channel: 'jd', category: '自营', platform: '京东店铺', shop: '馥植官方旗舰店', owner: '陈君权', skuMappings: 0, frontStoreUrl: 'https://channels.example.test/jd/fiteaze', importTemplate: '京东订单模板', salesReportScope: '京东店铺销售报表', settlementEntity: '京东', status: '启用' },
    { id: 'SHOP-XIAOHONGSHU', shopCode: 'SHOP-XIAOHONGSHU', channel: 'xiaohongshu', category: '自营', platform: '小红书', shop: '馥植旗舰店', owner: '陈君权', skuMappings: 0, frontStoreUrl: 'https://channels.example.test/xiaohongshu/fiteaze', importTemplate: '小红书店铺销售报表', salesReportScope: '小红书店铺销售报表', settlementEntity: '小红书', status: '启用' }
  ];
}

function accessCapabilityFixtures() {
  return [
    {
      id: 'dashboard',
      group: '仪表盘',
      label: '经营仪表盘',
      description: '查看经营总览和趋势。',
      levels: ['none', 'read']
    },
    {
      id: 'productBase',
      group: '产品中心',
      label: '产品基本资料',
      description: '查看或维护产品基础信息。',
      levels: ['none', 'read', 'manage']
    },
    {
      id: 'productCost',
      group: '产品中心',
      label: '产品测算成本',
      description: '查看或维护产品经理测算成本。',
      levels: ['none', 'read', 'manage']
    },
    {
      id: 'systemUsers',
      group: '系统管理',
      label: '用户管理',
      description: '查看或维护系统用户。',
      levels: ['none', 'read', 'manage']
    },
    {
      id: 'systemRoles',
      group: '系统管理',
      label: '角色权限',
      description: '查看或维护角色业务权限矩阵。',
      levels: ['none', 'read', 'manage']
    }
  ];
}

describe('admin interaction shell', () => {
  beforeEach(() => {
    resetNotificationsForTests();
    clearApiAuthToken();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimeUser({
      id: 'U-ADMIN-01',
      label: '系统管理员',
      name: '王钧宇',
      permissions: ['system.view', 'user.manage', 'sales.view', 'platformShop.manage'],
      roleId: 'system_admin',
      source: 'real'
    });
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiAuthToken();
    setRuntimeUser(undefined);
    globalThis.fetch = originalFetch;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard });
    Object.defineProperty(globalThis, 'ClipboardItem', { configurable: true, value: originalClipboardItem });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: originalExecCommand });
  });

  it('renders login before authenticated backend data is available', () => {
    window.history.pushState({}, '', '/products');

    render(<App />);

    expect(screen.getByRole('heading', { name: '登录 Cogentia' })).toBeInTheDocument();
  });

  it('uses effective permissions from auth/me for route access', async () => {
    window.history.pushState({}, '', '/products');
    setApiAuthToken('effective-permission-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-LIMITED-01',
            loginAccount: 'limited',
            name: '页面受限用户',
            roleId: 'limited_role',
            roleLabel: '页面受限角色',
            permissions: ['dashboard.view'],
            visiblePages: ['product.products'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByText('当前角色不能使用此功能，请联系系统管理员调整角色。')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '产品资料' })).not.toBeInTheDocument();
  });

  it('renders the owned platform shop list with explicit shop codes', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({ data: platformShopFixtures(), meta: { total: platformShopFixtures().length } });
      }
      if (url.endsWith('/platform-shop-aliases') || url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<PlatformBrandPage futureWriteApis route={route} />);

    const shopListSection = (await screen.findByRole('heading', { name: '店铺列表' })).closest('section');
    if (!shopListSection) {
      throw new Error('shop list section is missing');
    }
    const shopList = within(shopListSection);
    expect(await shopList.findByText('微信视频号')).toBeInTheDocument();
    expect(shopList.getByText('馥植 Fiteaze')).toBeInTheDocument();
    expect(shopList.getAllByText('馥植旗舰店')).toHaveLength(3);
    expect(shopList.getByText('馥植Fiteaze官方店')).toBeInTheDocument();
    expect(shopList.getByText('馥植广荟食品专卖店')).toBeInTheDocument();
    expect(shopList.getByText('馥植官方旗舰店')).toBeInTheDocument();
    expect(shopList.getByText('7 条记录')).toBeInTheDocument();
    const shopHeaders = within(shopListSection.querySelector('table') as HTMLTableElement)
      .getAllByRole('columnheader')
      .map((header) => (header.textContent?.replace(/\s+/g, '') ?? '').replace(/[↑↓]\d*$/, ''));
    expect(shopHeaders.slice(0, 6)).toEqual(['店铺', '其他匹配编码', '店铺类型', '平台', '主编码', '负责人']);
    expect(shopList.getByRole('columnheader', { name: /^店铺类型/ })).toBeInTheDocument();
    expect(shopList.getAllByText('自营店铺').length).toBeGreaterThan(0);
    expect(shopList.getByText('待确认类型')).toBeInTheDocument();
    expect(shopList.getByRole('columnheader', { name: /^主编码/ })).toBeInTheDocument();
    expect(shopList.getByText('SHOP-WEIXIN-VIDEO')).toBeInTheDocument();
    expect(shopList.getByText('SHOP-PDD')).toBeInTheDocument();
    expect(shopList.getByText('SHOP-TMALL')).toBeInTheDocument();
    expect(shopList.getByText('SHOP-TAOBAO')).toBeInTheDocument();
    expect(shopList.getByText('SHOP-DOUYIN')).toBeInTheDocument();
    expect(shopList.getByText('SHOP-JD')).toBeInTheDocument();
    expect(shopList.getByText('SHOP-XIAOHONGSHU')).toBeInTheDocument();

    const weixinRow = shopList.getByRole('row', { name: /馥植 Fiteaze.*微信视频号.*SHOP-WEIXIN-VIDEO/ });
    expect(screen.queryByRole('columnheader', { name: '操作' })).not.toBeInTheDocument();
    fireEvent.click(weixinRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '查看店铺' }));
    expect(screen.getAllByText(/SHOP-/).length).toBeGreaterThan(0);
  });

  it('keeps platform shop write controls hidden for read-only system viewers', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    setRuntimeUser({
      id: 'U-AUDIT-01',
      label: '只读管理员',
      name: '审计员',
      permissions: ['sales.view'],
      roleId: 'readonly_admin',
      source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({ data: platformShopFixtures(), meta: { total: platformShopFixtures().length } });
      }
      if (url.endsWith('/platform-shop-aliases') || url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    const shopListSection = (await screen.findByRole('heading', { name: '店铺列表' })).closest('section');
    if (!shopListSection) {
      throw new Error('shop list section is missing');
    }
    const shopList = within(shopListSection);
    expect(await shopList.findByText('SHOP-DOUYIN')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增店铺' })).toBeDisabled();
    expect(shopList.queryByLabelText('编辑店铺')).not.toBeInTheDocument();
    expect(shopList.queryByLabelText('停用店铺')).not.toBeInTheDocument();
    expect(shopList.queryByLabelText('删除店铺')).not.toBeInTheDocument();

    const douyinRow = shopList.getByRole('row', { name: /馥植广荟食品专卖店.*抖音店铺.*SHOP-DOUYIN/ });
    fireEvent.click(douyinRow);
    const actionMenu = screen.getByRole('menu', { name: '馥植广荟食品专卖店 操作选单' });
    expect(within(actionMenu).queryByRole('menuitem', { name: '编辑店铺' })).not.toBeInTheDocument();
    expect(within(actionMenu).queryByRole('menuitem', { name: /停用店铺/ })).not.toBeInTheDocument();
    expect(within(actionMenu).queryByRole('menuitem', { name: '删除店铺' })).not.toBeInTheDocument();
    fireEvent.click(within(actionMenu).getByRole('menuitem', { name: '查看店铺' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: '编辑档案' })).not.toBeInTheDocument();
  });

  it('lets a dealer price manager confirm only the shop settlement type', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    setRuntimeUser({
      id: 'U-SA-01',
      label: '销售助理',
      name: '王娇娇',
      permissions: ['salesData.view', 'dealerPrice.manage'],
      roleId: 'sales_assistant',
      source: 'real'
    });
    const legacyShop = { ...platformShopFixtures()[4], shopType: 'unclassified' };
    const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      requests.push({ method, url, body });
      if (url.endsWith('/platform-shops') && method === 'GET') {
        return jsonResponse({ data: [legacyShop], meta: { total: 1 } });
      }
      if (url.endsWith('/platform-shop-aliases')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/platform-shops/SHOP-DOUYIN/settlement-type') && method === 'PATCH') {
        return jsonResponse({ data: { ...legacyShop, shopType: body?.shopType, shopTypeConfirmedBy: '王娇娇' } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<PlatformBrandPage futureWriteApis route={route} />);

    const row = await screen.findByRole('row', { name: /馥植广荟食品专卖店.*待确认类型.*抖音店铺.*SHOP-DOUYIN/ });
    fireEvent.click(row);
    fireEvent.click(screen.getByRole('menuitem', { name: '设置店铺类型' }));
    const dialog = screen.getByRole('dialog');
    const shopTypeSelect = within(dialog).getByRole('combobox', { name: '店铺类型' });
    fireEvent.click(shopTypeSelect);
    expect(screen.queryByRole('option', { name: '待确认类型' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: '经销商店铺' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存店铺类型' }));

    await waitFor(() =>
      expect(requests).toContainEqual({
        method: 'PATCH',
        url: 'http://127.0.0.1:8787/api/platform-shops/SHOP-DOUYIN/settlement-type',
        body: { shopType: 'dealer' }
      })
    );
    expect(requests.some((entry) => entry.method === 'PATCH' && entry.url.endsWith('/platform-shops/SHOP-DOUYIN'))).toBe(false);
  });

  it('keeps shop type editing available when unrelated future sales writes are off', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    setRuntimeUser({
      id: 'U-SA-01',
      label: '销售助理',
      name: '王娇娇',
      permissions: ['salesData.view', 'dealerPrice.manage'],
      roleId: 'sales_assistant',
      source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops')) return jsonResponse({ data: [{ ...platformShopFixtures()[4], shopType: 'unclassified' }] });
      if (url.endsWith('/platform-shop-aliases')) return jsonResponse({ data: [] });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<PlatformBrandPage futureWriteApis={false} route={route} />);

    const row = await screen.findByRole('row', { name: /馥植广荟食品专卖店.*待确认类型.*抖音店铺.*SHOP-DOUYIN/ });
    fireEvent.click(row);
    const menu = screen.getByRole('menu', { name: '馥植广荟食品专卖店 操作选单' });
    expect(within(menu).getByRole('menuitem', { name: '设置店铺类型' })).toBeInTheDocument();
  });

  it('defaults shop owner selection to the first enabled ecommerce manager', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/platform-shops/owner-options')) {
        return jsonResponse({
          data: [
            { id: 'U-ECM-01', name: '陈君权', role: '电商经理', roleId: 'ecommerce_manager', status: '启用' },
            { id: 'U-ECM-02', name: '李晓', role: '电商经理', roleId: 'ecommerce_manager', status: '启用' }
          ]
        });
      }
      return jsonResponse({ data: [] });
    });
    globalThis.fetch = fetchStub as typeof fetch;

    render(<PlatformBrandPage route={route} />);
    await waitFor(() => expect(fetchStub).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: '新增店铺' }));

    const ownerSelect = screen.getByRole('combobox', { name: '负责人' });
    expect(ownerSelect.tagName).not.toBe('SELECT');
    expect(ownerSelect).toHaveValue('U-ECM-01 / 陈君权');
    fireEvent.click(ownerSelect);
    expect(screen.getByRole('option', { name: 'U-ECM-01 / 陈君权' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /U-ECOMMERCE-/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'U-ECM-01 / 陈君权' }));
  });

  it('keeps a legacy shop with an empty owner unchanged after owner candidates load and the shop is saved', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    const legacyShop = {
      id: 'SHOP-LEGACY',
      shopCode: 'SHOP-LEGACY',
      channel: 'legacy_channel',
      category: '自营',
      platform: '历史平台',
      shop: '旧店铺',
      owner: '',
      skuMappings: 0,
      frontStoreUrl: '',
      importTemplate: '',
      salesReportScope: '',
      settlementEntity: '',
      status: '启用'
    };
    let resolveOwnerOptions: ((response: Response) => void) | undefined;
    const ownerOptionsResponse = new Promise<Response>((resolve) => {
      resolveOwnerOptions = resolve;
    });
    const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      requests.push({ method, url, body });
      if (url.endsWith('/platform-shops/owner-options')) {
        return ownerOptionsResponse;
      }
      if (url.endsWith('/platform-shops/SHOP-LEGACY') && method === 'PATCH') {
        return jsonResponse({ data: { ...legacyShop, ...body, owner: '' } });
      }
      if (url.endsWith('/platform-shops') && method === 'GET') {
        return jsonResponse({ data: [legacyShop], meta: { total: 1 } });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    expect(await screen.findByRole('row', { name: /旧店铺.*历史平台.*SHOP-LEGACY/ })).not.toHaveTextContent('陈君权');
    resolveOwnerOptions?.(
      jsonResponse({ data: [{ id: 'U-ECM-01', name: '陈君权', role: '电商经理', roleId: 'ecommerce_manager', status: '启用' }] })
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '新增店铺' })).toBeEnabled());

    const legacyRow = screen.getByRole('row', { name: /旧店铺.*历史平台.*SHOP-LEGACY/ });
    expect(legacyRow).not.toHaveTextContent('陈君权');
    fireEvent.click(legacyRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑店铺' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('combobox', { name: '负责人' })).toHaveValue('');
    fireEvent.click(within(dialog).getByRole('button', { name: '保存店铺档案' }));

    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'PATCH',
          url: 'http://127.0.0.1:8787/api/platform-shops/SHOP-LEGACY',
          body: expect.objectContaining({ owner: '' })
        })
      )
    );
  });

  it('blocks shop creation while owner candidates are still loading', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    let resolveOwnerOptions: ((response: Response) => void) | undefined;
    const ownerOptionsResponse = new Promise<Response>((resolve) => {
      resolveOwnerOptions = resolve;
    });
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops/owner-options')) {
        return ownerOptionsResponse;
      }
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({ data: platformShopFixtures(), meta: { total: platformShopFixtures().length } });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    expect(screen.getByRole('button', { name: '新增店铺' })).toBeDisabled();
    expect(screen.getByRole('region', { name: '负责人候选加载中' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('加载完成后可新增或保存店铺。')).toBeInTheDocument();

    resolveOwnerOptions?.(
      jsonResponse({ data: [{ id: 'U-ECM-01', name: '陈君权', role: '电商经理', roleId: 'ecommerce_manager', status: '启用' }] })
    );

    await waitFor(() => expect(screen.getByRole('button', { name: '新增店铺' })).toBeEnabled());
    expect(screen.queryByRole('region', { name: '负责人候选加载中' })).not.toBeInTheDocument();
  });

  it('blocks editing and saving when no approved shop owner candidate exists', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops/owner-options')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({ data: platformShopFixtures(), meta: { total: platformShopFixtures().length } });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    expect(await screen.findByText('暂无可用店铺负责人，需先启用电商经理账号后才能新增或保存店铺。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增店铺' })).toBeDisabled();

    const douyinRow = await screen.findByRole('row', { name: /馥植广荟食品专卖店.*抖音店铺.*SHOP-DOUYIN/ });
    fireEvent.click(douyinRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑店铺' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('combobox', { name: '负责人' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '保存店铺档案' })).toBeDisabled();
    expect(within(dialog).getByText('暂无可用店铺负责人')).toBeInTheDocument();
  });

  it('clears previously approved owners and blocks saving when a later owner request fails', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    let ownerRequestMode: 'success' | 'failure' = 'success';
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops/owner-options')) {
        if (ownerRequestMode === 'failure') {
          return jsonResponse({ error: { code: 'OWNER_OPTIONS_DOWN', message: '负责人候选服务暂不可用' } }, 503);
        }
        return jsonResponse({ data: [{ id: 'U-ECM-01', name: '陈君权', role: '电商经理', roleId: 'ecommerce_manager', status: '启用' }] });
      }
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({ data: platformShopFixtures(), meta: { total: platformShopFixtures().length } });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    const view = render(<PlatformBrandPage route={route} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '新增店铺' })).toBeEnabled());

    setRuntimeUser({
      id: 'U-AUDIT-01',
      label: '只读管理员',
      name: '审计员',
      permissions: ['sales.view'],
      roleId: 'readonly_admin',
      source: 'real'
    });
    view.rerender(<PlatformBrandPage route={route} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '新增店铺' })).toBeDisabled());

    ownerRequestMode = 'failure';
    setRuntimeUser({
      id: 'U-ADMIN-01',
      label: '系统管理员',
      name: '王钧宇',
      permissions: ['system.view', 'user.manage', 'sales.view', 'platformShop.manage'],
      roleId: 'system_admin',
      source: 'real'
    });
    view.rerender(<PlatformBrandPage route={route} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('店铺负责人暂时无法加载，暂不能新增或修改店铺，请稍后重试。');
    expect(screen.getByRole('button', { name: '新增店铺' })).toBeDisabled();

    const douyinRow = await screen.findByRole('row', { name: /馥植广荟食品专卖店.*抖音店铺.*SHOP-DOUYIN/ });
    fireEvent.click(douyinRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑店铺' }));

    const dialog = screen.getByRole('dialog');
    const ownerSelect = within(dialog).getByRole('combobox', { name: '负责人' });
    expect(ownerSelect).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '保存店铺档案' })).toBeDisabled();
    expect(screen.queryByRole('option', { name: 'U-ECM-01 / 陈君权' })).not.toBeInTheDocument();
  });

  it('keeps backend-approved shop owner candidates visible after the role display name changes', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops/owner-options')) {
        return jsonResponse({
          data: [{ id: 'U-ECM-01', name: '陈君权', role: '渠道运营负责人', status: '启用' }]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    const createShopButton = await screen.findByRole('button', { name: '新增店铺' });
    await waitFor(() => expect(createShopButton).toBeEnabled());
    fireEvent.click(createShopButton);

    const ownerSelect = screen.getByRole('combobox', { name: '负责人' });
    expect(ownerSelect).toHaveValue('U-ECM-01 / 陈君权');
    fireEvent.click(ownerSelect);
    expect(screen.getByRole('option', { name: 'U-ECM-01 / 陈君权' })).toBeInTheDocument();
  });

  it('creates a platform shop through the backend with a validated settlement type', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    setRuntimeUser({
      id: 'U-ADMIN-01',
      label: '系统管理员',
      name: '王钧宇',
      permissions: ['system.view', 'user.manage', 'sales.view', 'platformShop.manage', 'dealerPrice.manage'],
      roleId: 'system_admin',
      source: 'real'
    });
    let createdShop: Record<string, unknown> | null = null;
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    const shopRows = () => (createdShop ? [createdShop] : []);
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, url, body });
      if (url.endsWith('/platform-shops') && method === 'GET') {
        return jsonResponse({ data: shopRows(), meta: { total: shopRows().length } });
      }
      if (url.endsWith('/platform-shops') && method === 'POST') {
        createdShop = {
          id: body.shopCode,
          shopCode: body.shopCode,
          channel: body.channel,
          category: body.category,
          platform: body.platform,
          shop: body.shop,
          shopType: body.shopType,
          owner: body.owner,
          skuMappings: body.skuMappings,
          status: body.status
        };
        return jsonResponse({ data: createdShop }, 201);
      }
      if (url.endsWith('/platform-shops/owner-options')) {
        return jsonResponse({ data: [{ id: 'U-ECM-01', name: '陈君权', role: '电商经理', roleId: 'ecommerce_manager', status: '启用' }] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage futureWriteApis route={route} />);

    const createShopButton = await screen.findByRole('button', { name: '新增店铺' });
    await waitFor(() => expect(createShopButton).toBeEnabled());
    fireEvent.click(createShopButton);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('店铺编码'), { target: { value: 'SHOP-NEW-REAL' } });
    fireEvent.change(within(dialog).getByLabelText('店铺名称'), { target: { value: '新增测试店铺' } });
    fireEvent.click(within(dialog).getByRole('combobox', { name: '店铺类型' }));
    fireEvent.click(screen.getByRole('option', { name: '经销商店铺' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存店铺档案' }));

    await expectFloatingNotification('已新增店铺 新增测试店铺');
    expect(screen.getAllByText('SHOP-NEW-REAL').length).toBeGreaterThan(0);
    expect(screen.getAllByText('经销商店铺').length).toBeGreaterThan(0);
    expect(requests).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/platform-shops',
        body: expect.objectContaining({
          shopCode: 'SHOP-NEW-REAL',
          shop: '新增测试店铺',
          category: '渠道',
          shopType: 'dealer',
          owner: 'U-ECM-01 / 陈君权'
        })
      })
    );
    expect(requests.some((entry) => entry.method === 'PATCH')).toBe(false);
  });

  it('shows a retryable error instead of sample shops when the shop API fails', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    let fail = true;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops')) {
        if (fail) {
          return jsonResponse({ error: { code: 'SHOP_API_DOWN', message: '店铺主数据暂不可用' } }, 500);
        }
        return jsonResponse({ data: [platformShopFixtures()[0]], meta: { total: 1 } });
      }
      if (url.endsWith('/platform-shop-aliases') || url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    expect(await screen.findByText('店铺列表暂时无法加载，请稍后重试。')).toBeInTheDocument();
    expect(screen.queryByText('SHOP-DOUYIN')).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByText('SHOP-WEIXIN-VIDEO')).toBeInTheDocument();
  });

  it('shows retryable user loading errors instead of an empty user state', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    let fail = true;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/users')) {
        if (fail) {
          return jsonResponse({ error: { code: 'USERS_DOWN', message: '用户接口暂不可用' } }, 500);
        }
        return jsonResponse({ data: [{ id: 'U-FIN-01', name: '田娜', loginAccount: 'tina', role: '财务', roleId: 'finance', passwordSet: true, passwordResetRequired: false, status: '启用' }] });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({ data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    expect(await screen.findByText('用户列表暂时无法加载，请稍后重试。')).toBeInTheDocument();
    expect(screen.queryByText('暂无用户')).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByRole('row', { name: /田娜.*tina.*财务/ })).toBeInTheDocument();
  });

  it('keeps user mutations hidden for system viewers without user.manage', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    setRuntimeUser({
      id: 'U-AUDIT-01',
      label: '只读管理员',
      name: '审计员',
      permissions: ['system.view'],
      roleId: 'readonly_admin',
      source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            {
              id: 'U-FIN-01',
              name: '田娜',
              loginAccount: 'tina',
              role: '财务',
              roleId: 'finance',
              passwordSet: true,
              passwordResetRequired: false,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    const row = await screen.findByRole('row', { name: /田娜.*tina.*财务/ });
    expect(screen.getByRole('button', { name: '新增用户' })).toBeDisabled();
    fireEvent.click(row);
    const menu = screen.getByRole('menu', { name: '田娜 操作选单' });
    expect(within(menu).getByRole('menuitem', { name: '查看用户' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: '编辑用户' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: '设置初始密码' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: '停用用户' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: '删除用户' })).not.toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: '查看用户' }));
    expect(within(screen.getByRole('dialog', { name: '用户详情' })).queryByRole('button', { name: '编辑用户' })).not.toBeInTheDocument();
  });

  it('keeps self-service password, status, and deletion actions unavailable to the current administrator', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) throw new Error('system-users route is missing');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [{ id: 'U-ADMIN-01', name: '王钧宇', loginAccount: 'admin', role: '系统管理员', roleId: 'system_admin', passwordSet: true, passwordResetRequired: false, status: '启用' }] });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({ data: [{ id: 'system_admin', role: '系统管理员', label: '系统管理员', code: 'ADMIN', permissions: ['system.view', 'user.manage'], status: '启用' }] });
      }
      if (url.endsWith('/permissions')) return jsonResponse({ data: [] });
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    fireEvent.click(await screen.findByRole('row', { name: /王钧宇.*admin.*系统管理员/ }));
    const menu = screen.getByRole('menu', { name: '王钧宇 操作选单' });
    expect(within(menu).getByRole('menuitem', { name: '设置初始密码' })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: '停用用户' })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: '删除用户' })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: '设置初始密码' })).toHaveAttribute('title', '个人密码请在我的账号修改');
  });

  it('refreshes the runtime identity after the current user changes their name or login account', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) throw new Error('system-users route is missing');
    const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    const identityUpdates: Array<{ name: string; loginAccount: string }> = [];
    const onIdentityUpdate = (event: Event) => {
      const user = (event as CustomEvent<{ name: string; loginAccount: string }>).detail;
      identityUpdates.push({ name: user.name, loginAccount: user.loginAccount });
    };
    window.addEventListener('rbos:auth-user-updated', onIdentityUpdate);
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      requests.push({ method, url, body });
      if (url.endsWith('/users/U-ADMIN-01') && method === 'PATCH') {
        return jsonResponse({ data: { id: 'U-ADMIN-01', name: body?.name, loginAccount: body?.loginAccount, role: '系统管理员', roleId: 'system_admin', passwordSet: true, passwordResetRequired: false, status: '启用' } });
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse({ data: { id: 'U-ADMIN-01', name: '王钧宇（已更新）', loginAccount: 'admin-renamed', roleId: 'system_admin', roleLabel: '系统管理员', permissions: ['system.view', 'user.manage'], passwordSet: true, passwordResetRequired: false } });
      }
      if (url.endsWith('/users')) return jsonResponse({ data: [{ id: 'U-ADMIN-01', name: '王钧宇', loginAccount: 'admin', role: '系统管理员', roleId: 'system_admin', passwordSet: true, passwordResetRequired: false, status: '启用' }] });
      if (url.endsWith('/roles')) return jsonResponse({ data: [{ id: 'system_admin', role: '系统管理员', label: '系统管理员', code: 'ADMIN', permissions: ['system.view', 'user.manage'], status: '启用' }] });
      if (url.endsWith('/permissions')) return jsonResponse({ data: [] });
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    try {
      render(<UserListPage route={route} />);
      fireEvent.click(await screen.findByRole('row', { name: /王钧宇.*admin.*系统管理员/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: '编辑用户' }));
      const dialog = screen.getByRole('dialog', { name: '编辑用户' });
      fireEvent.change(within(dialog).getByLabelText('姓名'), { target: { value: '王钧宇（已更新）' } });
      fireEvent.change(within(dialog).getByLabelText('登录账号'), { target: { value: 'admin-renamed' } });
      fireEvent.click(within(dialog).getByRole('button', { name: '保存用户' }));

      await waitFor(() => expect(requests.some((request) => request.method === 'PATCH' && request.url.endsWith('/users/U-ADMIN-01'))).toBe(true));
      await waitFor(() => expect(requests.some((request) => request.url.endsWith('/auth/me'))).toBe(true));
      expect(getRuntimeUser()).toMatchObject({ id: 'U-ADMIN-01', name: '王钧宇（已更新）', label: '系统管理员' });
      expect(identityUpdates).toEqual([{ name: '王钧宇（已更新）', loginAccount: 'admin-renamed' }]);
    } finally {
      window.removeEventListener('rbos:auth-user-updated', onIdentityUpdate);
    }
  });

  it('shows retryable role loading errors instead of an empty role state', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-roles');
    if (!route) {
      throw new Error('system-roles route is missing');
    }
    let fail = true;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles')) {
        if (fail) {
          return jsonResponse({ error: { code: 'ROLES_DOWN', message: '角色接口暂不可用' } }, 500);
        }
        return jsonResponse({ data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }] });
      }
      if (url.endsWith('/permissions')) {
        return jsonResponse({ data: ['system.view'] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<RoleManagementPage route={route} />);

    expect(await screen.findByText('角色列表暂时无法加载，请稍后重试。')).toBeInTheDocument();
    expect(screen.queryByText('暂无角色')).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    expect(await within(screen.getByRole('navigation', { name: '选择角色' })).findByRole('button', { name: '财务' })).toBeInTheDocument();
  });

  it('creates roles with dependency-safe baseline permissions and no duplicate sensitive-field switch', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-roles');
    if (!route) {
      throw new Error('system-roles route is missing');
    }
    setRuntimeUser({
      id: 'U-ADMIN-01',
      label: '系统管理员',
      name: '王钧宇',
      permissions: ['system.view', 'role.manage'],
      roleId: 'system_admin',
      source: 'real'
    });
    const posts: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/roles') && method === 'POST') {
        const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        posts.push(payload);
        return jsonResponse({ data: { ...payload, id: 'role_ops', sensitiveProfit: false, status: '启用' } }, 201);
      }
      if (url.endsWith('/roles') || url.endsWith('/users') || url.endsWith('/permissions')) {
        return jsonResponse({
          data: url.endsWith('/permissions') ? [
            { id: 'salesData.view', label: '销售数据运营查看', description: '查看销售数据导入、异常和退款工作台。', pages: ['sales.sales-data-import', 'sales.sales-exceptions', 'sales.sales-refunds'], dependencies: [] },
            { id: 'salesRefund.manage', label: '销售退款管理', description: '创建、编辑并提交销售退款和退货记录。', pages: ['sales.sales-refunds'], dependencies: ['salesData.view'] }
          ] : []
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<RoleManagementPage route={route} />);

    fireEvent.click(await screen.findByRole('button', { name: '新增角色' }));
    const dialog = screen.getByRole('dialog', { name: '新增角色' });
    expect(within(dialog).queryByLabelText('利润敏感字段')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '新增角色' }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.permissions).toEqual(['dashboard.view']);
    expect(posts[0]).not.toHaveProperty('sensitiveProfit');
  });

  it('submits the selected stable role id when role display names collide', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const requests: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/users') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        requests.push(body);
        return jsonResponse({
          data: {
            ...body,
            id: 'U-DUPLICATE-ROLE',
            passwordSet: true,
            passwordResetRequired: true
          }
        }, 201);
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles/ops_manager/access-profile')) {
        return jsonResponse({
          data: {
            role: { id: 'ops_manager', role: '运营主管', label: '运营主管', code: 'OPS', permissions: ['system.view', 'role.manage', 'cost.edit'], visiblePages: null, sensitiveProfit: false, status: '启用' },
            profile: {}
          }
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [
            { id: 'duplicate_role_a', role: '重复角色', label: '重复角色', code: 'DRA', permissions: ['dashboard.view'], status: '启用' },
            { id: 'duplicate_role_b', role: '重复角色', label: '重复角色', code: 'DRB', permissions: ['dashboard.view'], status: '启用' }
          ]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    fireEvent.click(await screen.findByRole('button', { name: '新增用户' }));
    const dialog = screen.getByRole('dialog', { name: '新增用户' });
    fireEvent.change(within(dialog).getByLabelText('登录账号'), { target: { value: 'duplicate-role-user' } });
    fireEvent.click(within(dialog).getByRole('combobox', { name: '角色' }));
    expect(screen.getByRole('option', { name: '重复角色 / DRA' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: '重复角色 / DRB' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '新增并复制' }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toEqual(expect.objectContaining({ role: '重复角色', roleId: 'duplicate_role_b' }));
  });

  it('saves and copies the generated initial password after creating a user', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
    const secureRandom = vi.spyOn(globalThis.crypto, 'getRandomValues');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/users') && method === 'POST') {
        return jsonResponse({
          data: {
            id: 'U-FIN-99',
            name: '新成员',
            loginAccount: 'copy-user',
            role: '财务',
            roleId: 'finance',
            passwordSet: true,
            passwordResetRequired: true,
            status: '启用'
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    fireEvent.click(await screen.findByRole('button', { name: '新增用户' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('登录账号'), { target: { value: 'copy-user' } });
    expect(within(dialog).queryByLabelText('初始密码')).not.toBeInTheDocument();
    const generatedPassword = within(dialog).getByText(generatedInitialPasswordPattern).textContent ?? '';
    expect(secureRandom).toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: '新增并复制' }));

    expect(await screen.findByText(generatedPassword)).toBeInTheDocument();
    await waitFor(() => expect(clipboard.writeText).toHaveBeenCalledWith(`登录账号: copy-user\n初始密码: ${generatedPassword}`));
    await expectFloatingNotification('新成员 已新增，初始密码已保存并复制');
    const createRequest = requests.find((request) => request.method === 'POST' && request.url.endsWith('/users'));
    expect(createRequest?.body).toEqual(expect.objectContaining({ initialPassword: generatedPassword }));
  });

  it('prearms generated initial password copy before the create request completes', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    const operations: string[] = [];
    class TestClipboardItem {
      constructor(readonly items: Record<string, unknown>) {}
    }
    const clipboard = {
      write: vi.fn().mockImplementation(() => {
        operations.push('clipboard.write');
        return Promise.resolve();
      }),
      writeText: vi.fn().mockResolvedValue(undefined)
    };
    Object.defineProperty(globalThis, 'ClipboardItem', { configurable: true, value: TestClipboardItem });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/users') && method === 'POST') {
        operations.push('fetch.create');
        return jsonResponse({
          data: {
            id: 'U-FIN-97',
            name: '新成员',
            loginAccount: 'prearm-user',
            role: '财务',
            roleId: 'finance',
            passwordSet: true,
            passwordResetRequired: true,
            status: '启用'
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    fireEvent.click(await screen.findByRole('button', { name: '新增用户' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('登录账号'), { target: { value: 'prearm-user' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '新增并复制' }));

    await expectFloatingNotification('新成员 已新增，初始密码已保存并复制');
    expect(operations.slice(0, 2)).toEqual(['clipboard.write', 'fetch.create']);
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it('sends only the user status when the assigned role is disabled', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      requests.push({ method, url, body });
      if (url.endsWith('/users/U-FIN-01') && method === 'PATCH') {
        return jsonResponse({
          data: {
            id: 'U-FIN-01',
            name: '田娜',
            loginAccount: 'tina',
            role: '财务',
            roleId: 'finance',
            passwordSet: true,
            passwordResetRequired: true,
            status: '停用'
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            {
              id: 'U-FIN-01',
              name: '田娜',
              loginAccount: 'tina',
              role: '财务',
              roleId: 'finance',
              passwordSet: true,
              passwordResetRequired: true,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '停用' }]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    const tinaRow = await screen.findByRole('row', { name: /田娜.*tina.*财务/ });
    const userListSection = screen
      .getAllByRole('heading', { name: '用户管理' })
      .find((heading) => heading.tagName === 'H2')
      ?.closest('section');
    if (!userListSection) {
      throw new Error('user list section is missing');
    }
    const userHeaders = within(userListSection)
      .getAllByRole('columnheader')
      .map((header) => (header.textContent?.replace(/\s+/g, '') ?? '').replace(/[↑↓]\d*$/, ''));
    expect(userHeaders).not.toContain('操作');
    expect(within(tinaRow).queryByRole('button', { name: '打开 田娜 操作选单' })).not.toBeInTheDocument();
    expect(within(tinaRow).queryByLabelText('编辑用户')).not.toBeInTheDocument();
    expect(within(tinaRow).queryByRole('button', { name: '停用' })).not.toBeInTheDocument();
    expect(tinaRow).toHaveAttribute('tabindex', '0');
    expect(tinaRow).toHaveAttribute('aria-haspopup', 'menu');
    expect(tinaRow).toHaveAccessibleName(/田娜.*tina.*财务.*已设置.*待用户修改.*启用/);
    expect(tinaRow).toHaveAttribute('aria-description', '按 Enter 或空格打开 田娜 操作选单');
    fireEvent.keyDown(tinaRow, { key: 'Enter' });
    const userMenu = screen.getByRole('menu', { name: '田娜 操作选单' });
    await waitFor(() => expect(screen.getByRole('menuitem', { name: '查看用户' })).toHaveFocus());
    fireEvent.keyDown(userMenu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu', { name: '田娜 操作选单' })).not.toBeInTheDocument());
    expect(tinaRow).toHaveFocus();

    fireEvent.keyDown(tinaRow, { key: 'Enter' });
    const reopenedUserMenu = screen.getByRole('menu', { name: '田娜 操作选单' });
    await waitFor(() => expect(screen.getByRole('menuitem', { name: '查看用户' })).toHaveFocus());
    fireEvent.keyDown(reopenedUserMenu, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: '编辑用户' })).toHaveFocus();
    fireEvent.click(screen.getByRole('menuitem', { name: '停用用户' }));

    await waitFor(() => expect(requests.some((request) => request.method === 'PATCH')).toBe(true));
    const patchRequest = requests.find((request) => request.method === 'PATCH');
    expect(patchRequest?.body).toEqual({ status: '停用' });
  });

  it('keeps a created initial password visible when automatic copy is unavailable', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    const clipboard = { writeText: vi.fn().mockRejectedValue(new Error('blocked')) };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn().mockReturnValue(false) });
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/users') && method === 'POST') {
        return jsonResponse({
          data: {
            id: 'U-FIN-98',
            name: '新成员',
            loginAccount: 'manual-copy-user',
            role: '财务',
            roleId: 'finance',
            passwordSet: true,
            passwordResetRequired: true,
            status: '启用'
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    const createUserButton = await waitFor(() => {
      const button = screen.getByRole('button', { name: '新增用户' });
      expect(button).toBeEnabled();
      return button;
    });
    fireEvent.click(createUserButton);
    const dialog = await waitFor(() => {
      const drawer = screen.getByRole('dialog', { name: '新增用户' });
      expect(drawer).toBeVisible();
      return drawer;
    });
    fireEvent.change(within(dialog).getByLabelText('登录账号'), { target: { value: 'manual-copy-user' } });
    const generatedPassword = within(dialog).getByText(generatedInitialPasswordPattern).textContent ?? '';
    fireEvent.click(within(dialog).getByRole('button', { name: '新增并复制' }));

    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.url.endsWith('/users'))).toBe(true));
    expect(await screen.findByText(generatedPassword)).toBeInTheDocument();
    await expectFloatingNotification('新成员 已新增，初始密码已保存；无法自动复制，请手动复制。');
  });

  it('keeps initial password reset out of the edit user drawer and uses a separate action', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    const clipboard = { writeText: vi.fn().mockRejectedValue(new Error('blocked')) };
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      requests.push({ method, url, body });
      if (url.endsWith('/users/U-FIN-01') && method === 'PATCH') {
        return jsonResponse({
          data: {
            id: 'U-FIN-01',
            name: '田娜',
            loginAccount: 'tina',
            role: '财务',
            roleId: 'finance',
            passwordSet: true,
            passwordResetRequired: true,
            status: '启用'
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            {
              id: 'U-FIN-01',
              name: '田娜',
              loginAccount: 'tina',
              role: '财务',
              roleId: 'finance',
              passwordSet: true,
              passwordResetRequired: false,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    const tinaRow = await screen.findByRole('row', { name: /田娜.*tina.*财务/ });
    fireEvent.click(tinaRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑用户' }));
    const editDialog = screen.getByRole('dialog');
    expect(within(editDialog).getByText('编辑用户')).toBeInTheDocument();
    expect(within(editDialog).queryByLabelText('重置密码')).not.toBeInTheDocument();
    expect(within(editDialog).queryByLabelText('初始密码')).not.toBeInTheDocument();
    fireEvent.click(within(editDialog).getByRole('button', { name: '取消' }));

    fireEvent.click(tinaRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '设置初始密码' }));
    const passwordDialog = screen.getByRole('dialog', { name: '设置初始密码' });
    expect(within(passwordDialog).queryByLabelText('新的初始密码')).not.toBeInTheDocument();
    const generatedPassword = within(passwordDialog).getByText(generatedInitialPasswordPattern).textContent ?? '';
    fireEvent.click(within(passwordDialog).getByRole('button', { name: '保存并复制' }));

    await waitFor(() => expect(requests.some((request) => request.body?.initialPassword === generatedPassword)).toBe(true));
    expect(await screen.findByText(generatedPassword)).toBeInTheDocument();
    await waitFor(() => expect(clipboard.writeText).toHaveBeenCalledWith(`登录账号: tina\n初始密码: ${generatedPassword}`));
    expect(execCommand).toHaveBeenCalledWith('copy');
    await expectFloatingNotification('田娜 的初始密码已保存并复制');
  });

  it('keeps a reset initial password visible when automatic copy is unavailable', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    const clipboard = { writeText: vi.fn().mockRejectedValue(new Error('blocked')) };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn().mockReturnValue(false) });
    const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      requests.push({ method, url, body });
      if (url.endsWith('/users/U-FIN-01') && method === 'PATCH') {
        return jsonResponse({
          data: {
            id: 'U-FIN-01',
            name: '田娜',
            loginAccount: 'tina',
            role: '财务',
            roleId: 'finance',
            passwordSet: true,
            passwordResetRequired: true,
            status: '启用'
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            {
              id: 'U-FIN-01',
              name: '田娜',
              loginAccount: 'tina',
              role: '财务',
              roleId: 'finance',
              passwordSet: true,
              passwordResetRequired: false,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    const tinaRow = await screen.findByRole('row', { name: /田娜.*tina.*财务/ });
    fireEvent.click(tinaRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '设置初始密码' }));
    const passwordDialog = screen.getByRole('dialog', { name: '设置初始密码' });
    const generatedPassword = within(passwordDialog).getByText(generatedInitialPasswordPattern).textContent ?? '';
    fireEvent.click(within(passwordDialog).getByRole('button', { name: '保存并复制' }));

    await waitFor(() => expect(requests.some((request) => request.body?.initialPassword === generatedPassword)).toBe(true));
    expect(await screen.findByText(generatedPassword)).toBeInTheDocument();
    await expectFloatingNotification('田娜 的初始密码已保存；无法自动复制，请手动复制。');
  });

  it('cancels a prearmed reset copy when the password save response is invalid', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-users');
    if (!route) {
      throw new Error('system-users route is missing');
    }
    const operations: string[] = [];
    let clipboardPayload: Promise<Blob> | undefined;
    class TestClipboardItem {
      constructor(readonly items: Record<string, unknown>) {
        clipboardPayload = items['text/plain'] as Promise<Blob>;
      }
    }
    const clipboard = {
      write: vi.fn().mockImplementation(() => {
        operations.push('clipboard.write');
        void clipboardPayload?.then(
          () => operations.push('clipboard.completed'),
          () => operations.push('clipboard.cancelled')
        );
        return Promise.resolve();
      }),
      writeText: vi.fn().mockResolvedValue(undefined)
    };
    Object.defineProperty(globalThis, 'ClipboardItem', { configurable: true, value: TestClipboardItem });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/users/U-FIN-01') && method === 'PATCH') {
        return jsonResponse({ data: null });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            {
              id: 'U-FIN-01',
              name: '田娜',
              loginAccount: 'tina',
              role: '财务',
              roleId: 'finance',
              passwordSet: true,
              passwordResetRequired: false,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={route} />);

    const tinaRow = await screen.findByRole('row', { name: /田娜.*tina.*财务/ });
    fireEvent.click(tinaRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '设置初始密码' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '设置初始密码' })).getByRole('button', { name: '保存并复制' }));

    await expectFloatingNotification('田娜 的初始密码设置失败，请检查后重试。');
    await waitFor(() => expect(operations).toContain('clipboard.cancelled'));
    expect(operations).not.toContain('clipboard.completed');
  });

  it('keeps role tables on the role management page instead of the user list', async () => {
    const usersRoute = routeDefinitions.find((item) => item.id === 'system-users');
    if (!usersRoute) {
      throw new Error('system-users route is missing');
    }
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            {
              id: 'U-FIN-01',
              name: '田娜',
              loginAccount: 'tina',
              role: '财务',
              roleId: 'finance',
              passwordSet: true,
              passwordResetRequired: false,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [
            { id: 'finance', role: '财务', label: '财务', code: 'FIN', permissions: ['system.view'], sensitiveProfit: false, status: '启用' },
            { id: 'ops_manager', role: '运营主管', label: '运营主管', code: 'OPS', permissions: ['system.view'], sensitiveProfit: true, status: '启用' }
          ]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<UserListPage route={usersRoute} />);

    expect(await screen.findByRole('heading', { level: 2, name: '用户管理' })).toBeInTheDocument();
    expect(await screen.findByRole('row', { name: /田娜.*tina.*财务/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2, name: '角色列表' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新增角色' })).not.toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /运营主管.*OPS/ })).not.toBeInTheDocument();
  });

  it('renders backend role data on the role management route', async () => {
    window.history.pushState({}, '', '/system/roles');
    setApiAuthToken('system-token');
    const requests: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      requests.push(url);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'admin',
            name: '系统管理员',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['system.view'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({
          data: [
            { id: 'U-OPS-01', name: '运营同事', loginAccount: 'ops01', role: '运营主管', roleId: 'ops_manager', passwordSet: true, passwordResetRequired: false, status: '启用' }
          ]
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [
            { id: 'ops_manager', role: '运营主管', label: '运营主管', code: 'OPS', permissions: ['system.view', 'profit.field.view'], sensitiveProfit: true, status: '启用' }
          ]
        });
      }
      if (url.endsWith('/roles/ops_manager/access-profile')) {
        return jsonResponse({
          data: {
            role: { id: 'ops_manager', role: '运营主管', label: '运营主管', code: 'OPS', permissions: ['system.view', 'profit.field.view'], sensitiveProfit: true, status: '启用' },
            profile: {}
          }
        });
      }
      if (url.endsWith('/permissions')) {
        return jsonResponse({
          data: [
            { id: 'system.view', label: '系统信息查看', description: '查看系统用户、角色、审计、备份和店铺管理信息。', pages: ['system.users', 'system.system-roles'] },
            { id: 'role.manage', label: '角色与权限管理', description: '维护角色、角色权限和页面可见性配置。', pages: ['system.system-roles'] },
            { id: 'profit.field.view', label: '利润敏感字段查看', description: '查看利润、成本、提成等敏感字段；缺少时相应字段显示为脱敏。', pages: ['workbench.profit-dashboard'] },
            { id: 'cost.edit', label: '成本版本编辑', description: '维护产品成本版本和成本生效信息。', pages: ['product.products'] }
          ],
          meta: {
            permissionPageMap: {
              'system.view': ['system.users', 'system.system-roles'],
              'role.manage': ['system.system-roles'],
              'profit.field.view': ['workbench.profit-dashboard'],
              'cost.edit': ['product.products']
            }
          }
        });
      }
      if (url.endsWith('/role-templates')) return jsonResponse({ data: [] });
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    expect(await screen.findByRole('heading', { level: 2, name: '角色管理' })).toBeInTheDocument();
    expect(await within(screen.getByRole('navigation', { name: '选择角色' })).findByRole('button', { name: '运营主管' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2, name: '用户管理' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增角色' })).toBeDisabled();
    expect(screen.queryByRole('dialog', { name: '业务权限矩阵' })).not.toBeInTheDocument();
    await waitFor(() => expect(requests.some((url) => url.endsWith('/roles'))).toBe(true));
    await waitFor(() => expect(requests.some((url) => url.endsWith('/permissions'))).toBe(true));
    await waitFor(() => expect(requests.some((url) => url.endsWith('/role-templates'))).toBe(true));
  });

  it('uses role ids for duplicate-name user counts, details, and rename updates', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-roles');
    if (!route) {
      throw new Error('system-roles route is missing');
    }
    setRuntimeUser({
      id: 'U-ADMIN-01',
      label: '系统管理员',
      name: '王钧宇',
      permissions: ['system.view', 'role.manage'],
      roleId: 'system_admin',
      source: 'real'
    });
    const roles = [
      { id: 'duplicate_role_a', role: '同名角色', label: '同名角色', code: 'RA', permissions: ['dashboard.view'], sensitiveProfit: false, status: '启用' },
      { id: 'duplicate_role_b', role: '同名角色', label: '同名角色', code: 'RB', permissions: ['dashboard.view'], sensitiveProfit: false, status: '启用' }
    ];
    const users = [
      { id: 'U-ROLE-A', name: '角色甲用户', loginAccount: 'role-a-user', role: '同名角色', roleId: 'duplicate_role_a', passwordSet: true, passwordResetRequired: false, status: '启用' },
      { id: 'U-ROLE-B', name: '角色乙用户', loginAccount: 'role-b-user', role: '同名角色', roleId: 'duplicate_role_b', passwordSet: true, passwordResetRequired: false, status: '启用' }
    ];
    let releaseRoleAProfile = () => {};
    const roleAProfileGate = new Promise<void>((resolve) => { releaseRoleAProfile = resolve; });
    onTestFinished(() => releaseRoleAProfile());
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/users')) {
        return jsonResponse({ data: users });
      }
      if (url.endsWith('/roles/duplicate_role_a') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        roles[0] = { ...roles[0], ...body, role: String(body.role), label: String(body.label) };
        return jsonResponse({ data: roles[0] });
      }
      const accessRoleId = url.match(/\/roles\/(duplicate_role_[ab])\/access-profile$/)?.[1];
      if (accessRoleId) {
        if (accessRoleId === 'duplicate_role_a') await roleAProfileGate;
        return jsonResponse({ data: { role: roles.find((role) => role.id === accessRoleId), profile: {} } });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({ data: roles });
      }
      if (url.endsWith('/permissions')) {
        return jsonResponse({ data: [{ id: 'dashboard.view', label: '工作台查看', description: '查看工作台。', pages: ['workbench.workbench'] }] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<RoleManagementPage route={route} />);

    const roleList = screen.getByRole('navigation', { name: '选择角色' });
    const roleAChoice = await within(roleList).findByRole('button', { name: '同名角色 · RA' });
    fireEvent.click(roleAChoice);
    const roleAActionTrigger = screen.getByRole('button', { name: '打开 同名角色 操作选单' });
    expect(roleAActionTrigger).toBeDisabled();
    expect(screen.queryByRole('menu', { name: '同名角色 操作选单' })).not.toBeInTheDocument();
    releaseRoleAProfile();
    await waitFor(() => expect(roleAActionTrigger).toBeEnabled());
    fireEvent.click(roleAActionTrigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: '查看角色' }));
    let dialog = await screen.findByRole('dialog', { name: '角色详情' });
    expect(within(dialog).getByText('角色甲用户')).toBeInTheDocument();
    expect(within(dialog).queryByText('角色乙用户')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByText('关闭').closest('button') as HTMLButtonElement);

    fireEvent.click(roleAChoice);
    fireEvent.click(await screen.findByRole('button', { name: '打开 同名角色 操作选单' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '编辑角色' }));
    dialog = await screen.findByRole('dialog', { name: '编辑角色' });
    fireEvent.change(within(dialog).getByLabelText('角色名称'), { target: { value: '角色甲已改名' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存角色' }));

    await within(roleList).findByRole('button', { name: '角色甲已改名' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑角色' })).not.toBeInTheDocument());
    const refreshedRoleBChoice = within(roleList).getByRole('button', { name: '同名角色' });
    fireEvent.click(refreshedRoleBChoice);
    await waitFor(() => expect(refreshedRoleBChoice).toHaveAttribute('aria-pressed', 'true'));
    await screen.findByText('所有修改已保存');
    const roleBActionTrigger = await screen.findByRole('button', { name: '打开 同名角色 操作选单' });
    expect(roleBActionTrigger).toBeEnabled();
    fireEvent.click(roleBActionTrigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: '查看角色' }));
    dialog = await screen.findByRole('dialog', { name: '角色详情' });
    expect(within(dialog).getByText('角色乙用户')).toBeInTheDocument();
    expect(within(dialog).queryByText('角色甲用户')).not.toBeInTheDocument();
  });

  it('opens role row actions in a menu and keeps permissions available there', async () => {
    window.history.pushState({}, '', '/system/roles');
    setApiAuthToken('role-manager-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'admin',
            name: '系统管理员',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['system.view', 'role.manage'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [
            { id: 'ops_manager', role: '运营主管', label: '运营主管', code: 'OPS', permissions: ['system.view'], sensitiveProfit: false, status: '启用' }
          ]
        });
      }
      if (url.endsWith('/access-capabilities')) {
        return jsonResponse({ data: accessCapabilityFixtures() });
      }
      if (url.endsWith('/roles/ops_manager/access-profile')) {
        return jsonResponse({
          data: {
            role: { id: 'ops_manager', role: '运营主管', label: '运营主管', code: 'OPS', permissions: ['system.view'], sensitiveProfit: false, status: '启用' },
            profile: { dashboard: 'none', productBase: 'none', productCost: 'none', systemUsers: 'read', systemRoles: 'none' }
          }
        });
      }
      if (url.endsWith('/permissions')) {
        return jsonResponse({
          data: [
            { id: 'system.view', label: '系统信息查看', description: '查看系统用户、角色、审计、备份和店铺管理信息。', pages: ['system.users', 'system.system-roles'] },
            { id: 'role.manage', label: '角色与权限管理', description: '维护角色、角色权限和页面可见性配置。', pages: ['system.system-roles'] },
            { id: 'profit.field.view', label: '利润敏感字段查看', description: '查看利润、成本、提成等敏感字段；缺少时相应字段显示为脱敏。', pages: ['workbench.profit-dashboard'] },
            { id: 'cost.edit', label: '成本版本编辑', description: '维护产品成本版本和成本生效信息。', pages: ['product.products'] }
          ],
          meta: {
            permissionPageMap: {
              'system.view': ['system.users', 'system.system-roles'],
              'role.manage': ['system.system-roles'],
              'profit.field.view': ['workbench.profit-dashboard'],
              'cost.edit': ['product.products']
            }
          }
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    const roleChoice = await within(await screen.findByRole('navigation', { name: '选择角色' })).findByRole('button', { name: '运营主管' });
    expect(screen.getByRole('button', { name: '新增角色' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '业务权限矩阵' })).not.toBeInTheDocument();

    fireEvent.click(roleChoice);
    const actionTrigger = await screen.findByRole('button', { name: '打开 运营主管 操作选单' });
    await waitFor(() => expect(actionTrigger).toBeEnabled());
    fireEvent.click(actionTrigger);
    let actionMenu = await screen.findByRole('menu', { name: '运营主管 操作选单' });
    expect(within(actionMenu).getByRole('menuitem', { name: '查看角色' })).toBeInTheDocument();
    fireEvent.keyDown(actionMenu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu', { name: '运营主管 操作选单' })).not.toBeInTheDocument());
    expect(actionTrigger).toHaveFocus();

    fireEvent.click(actionTrigger);
    actionMenu = await screen.findByRole('menu', { name: '运营主管 操作选单' });
    const viewItem = within(actionMenu).getByRole('menuitem', { name: '查看角色' });
    const permissionItem = within(actionMenu).getByRole('menuitem', { name: '权限配置' });
    const deleteItem = within(actionMenu).getByRole('menuitem', { name: '删除角色' });
    await waitFor(() => expect(viewItem).toHaveFocus());
    fireEvent.keyDown(actionMenu, { key: 'ArrowDown' });
    expect(permissionItem).toHaveFocus();
    fireEvent.keyDown(actionMenu, { key: 'End' });
    expect(deleteItem).toHaveFocus();
    fireEvent.keyDown(actionMenu, { key: 'Home' });
    expect(viewItem).toHaveFocus();
    fireEvent.keyDown(actionMenu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu', { name: '运营主管 操作选单' })).not.toBeInTheDocument());
    expect(actionTrigger).toHaveFocus();

    fireEvent.click(actionTrigger);
    actionMenu = await screen.findByRole('menu', { name: '运营主管 操作选单' });
    fireEvent.click(within(actionMenu).getByRole('menuitem', { name: '权限配置' }));
    expect(screen.queryByRole('dialog', { name: '业务权限矩阵' })).not.toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: /业务权限/ })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /系统信息查看/ })).toBeChecked();
    fireEvent.click(screen.getByRole('tab', { name: /敏感字段/ }));
    expect(screen.getByRole('checkbox', { name: /利润敏感字段查看/ })).toBeInTheDocument();
  });

  it('saves editable atomic permissions in one role patch', async () => {
    window.history.pushState({}, '', '/system/roles');
    setApiAuthToken('role-manager-token');
    const patches: Array<Record<string, unknown>> = [];
    let rolePermissions = ['system.view', 'role.manage', 'product.view'];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'admin',
            name: '系统管理员',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['system.view', 'role.manage'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles/admin_backup') && method === 'PATCH') {
        const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        patches.push(payload);
        rolePermissions = payload.permissions as string[];
        return jsonResponse({ data: { id: 'admin_backup', role: '备用管理员', label: '备用管理员', code: 'ADMIN2', permissions: rolePermissions, visiblePages: payload.visiblePages ?? null, sensitiveProfit: false, status: '启用' } });
      }
      if (url.endsWith('/roles/admin_backup/access-profile')) {
        return jsonResponse({
          data: {
            role: {
              id: 'admin_backup',
              role: '备用管理员',
              label: '备用管理员',
              code: 'ADMIN2',
              permissions: rolePermissions,
              sensitiveProfit: false,
              status: '启用'
            },
            profile: { dashboard: 'none', productBase: 'read', productCost: 'none', systemUsers: 'none', systemRoles: 'manage' }
          }
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [
            {
              id: 'admin_backup',
              role: '备用管理员',
              label: '备用管理员',
              code: 'ADMIN2',
              permissions: rolePermissions,
              sensitiveProfit: false,
              status: '启用'
            }
          ]
        });
      }
      if (url.endsWith('/access-capabilities')) {
        return jsonResponse({ data: accessCapabilityFixtures() });
      }
      if (url.endsWith('/permissions')) {
        return jsonResponse({
          data: [
            { id: 'system.view', label: '系统信息查看', description: '查看系统信息。', pages: ['system.system-roles'], dependencies: [] },
            { id: 'role.manage', label: '角色与权限管理', description: '维护角色权限。', pages: ['system.system-roles'], dependencies: ['system.view'] },
            { id: 'product.view', label: '产品查看', description: '查看产品。', pages: ['product.products'], dependencies: [] },
            { id: 'cost.edit', label: '成本版本编辑', description: '维护成本。', pages: ['product.products'], dependencies: ['product.view'] }
          ]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    const roleChoice = await within(await screen.findByRole('navigation', { name: '选择角色' })).findByRole('button', { name: '备用管理员' });
    fireEvent.click(roleChoice);
    fireEvent.click(await screen.findByRole('checkbox', { name: /成本版本编辑/ }));
    fireEvent.click(screen.getByRole('button', { name: '保存权限' }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({ permissions: ['system.view', 'role.manage', 'product.view', 'cost.edit'], visiblePages: null });
  });

  it('keeps delegated role grants within the runtime permission ceiling', async () => {
    const route = routeDefinitions.find((item) => item.id === 'system-roles');
    if (!route) {
      throw new Error('system-roles route is missing');
    }
    setRuntimeUser({
      id: 'U-DM-01',
      label: '受限管理员',
      name: '受限管理员',
      permissions: ['dashboard.view', 'system.view', 'role.manage', 'product.view'],
      roleId: 'delegated_manager',
      source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'catalog_viewer', role: '目录查看员', label: '目录查看员', code: 'CAT', permissions: ['dashboard.view'], sensitiveProfit: false, status: '启用' }]
        });
      }
      if (url.endsWith('/access-capabilities')) {
        return jsonResponse({ data: accessCapabilityFixtures() });
      }
      if (url.endsWith('/roles/catalog_viewer/access-profile')) {
        return jsonResponse({
          data: {
            role: { id: 'catalog_viewer', role: '目录查看员', label: '目录查看员', code: 'CAT', permissions: ['dashboard.view'], sensitiveProfit: false, status: '启用' },
            profile: { dashboard: 'read', productBase: 'none', productCost: 'none', systemUsers: 'none', systemRoles: 'none' }
          }
        });
      }
      if (url.endsWith('/permissions')) {
        return jsonResponse({
          data: [
            { id: 'dashboard.view', label: '工作台查看', description: '查看工作台。', pages: ['workbench.workbench'], dependencies: [] },
            { id: 'product.view', label: '产品查看', description: '查看产品。', pages: ['product.products'], dependencies: [] },
            { id: 'user.manage', label: '用户管理', description: '维护用户。', pages: ['system.users'], dependencies: ['system.view'] }
          ]
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<RoleManagementPage route={route} />);

    fireEvent.click(await within(screen.getByRole('navigation', { name: '选择角色' })).findByRole('button', { name: '目录查看员' }));
    expect(await screen.findByRole('checkbox', { name: /产品查看/ })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: /用户管理/ })).toBeDisabled();
    expect(screen.queryByRole('dialog', { name: '业务权限矩阵' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存权限' })).toBeDisabled();
  });

  it('keeps every write action disabled for the immutable built-in system role', async () => {
    window.history.pushState({}, '', '/system/roles');
    setApiAuthToken('system-admin-token');
    let authMeCalls = 0;
    let rolePatchCalls = 0;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/auth/me')) {
        authMeCalls += 1;
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'admin',
            name: '系统管理员',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['system.view', 'role.manage'],
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles/system_admin') && method === 'PATCH') {
        rolePatchCalls += 1;
        return jsonResponse({
          data: { id: 'system_admin', role: '系统管理员', label: '系统管理员', code: 'ADMIN', permissions: ['system.view', 'role.manage'], sensitiveProfit: false, status: '启用' }
        });
      }
      if (url.endsWith('/roles/system_admin/access-profile')) {
        return jsonResponse({
          data: {
            role: { id: 'system_admin', role: '系统管理员', label: '系统管理员', code: 'ADMIN', permissions: ['system.view', 'role.manage'], sensitiveProfit: false, status: '启用' },
            profile: {}
          }
        });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [{ id: 'system_admin', role: '系统管理员', label: '系统管理员', code: 'ADMIN', permissions: ['system.view', 'role.manage'], sensitiveProfit: false, status: '启用' }]
        });
      }
      if (url.endsWith('/permissions')) {
        return jsonResponse({ data: ['system.view', 'role.manage'] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    fireEvent.click(await within(await screen.findByRole('navigation', { name: '选择角色' })).findByRole('button', { name: '系统管理员' }));
    const actionTrigger = await screen.findByRole('button', { name: '打开 系统管理员 操作选单' });
    await waitFor(() => expect(actionTrigger).toBeEnabled());
    fireEvent.click(actionTrigger);
    const actionMenu = await screen.findByRole('menu', { name: '系统管理员 操作选单' });
    expect(within(actionMenu).getByRole('menuitem', { name: '权限配置（内置角色不可编辑）' })).toBeDisabled();
    expect(within(actionMenu).queryByRole('menuitem', { name: /页面可见性/ })).not.toBeInTheDocument();
    expect(within(actionMenu).getByRole('menuitem', { name: '编辑角色（内置角色不可编辑）' })).toBeDisabled();
    expect(within(actionMenu).getByRole('menuitem', { name: '删除角色（内置角色不可删除）' })).toBeDisabled();
    expect(authMeCalls).toBe(1);
    expect(rolePatchCalls).toBe(0);
  });

  it('does not expose a separate page visibility editor', async () => {
    window.history.pushState({}, '', '/system/roles');
    setApiAuthToken('role-manager-token');
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          data: {
            id: 'U-ADMIN-01',
            loginAccount: 'admin',
            name: '系统管理员',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['system.view', 'role.manage'],
            visiblePages: null,
            passwordSet: true,
            passwordResetRequired: false
          }
        });
      }
      if (url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/roles')) {
        return jsonResponse({
          data: [
            { id: 'ops_manager', role: '运营主管', label: '运营主管', code: 'OPS', permissions: ['system.view', 'role.manage', 'cost.edit'], visiblePages: null, sensitiveProfit: false, status: '启用' }
          ]
        });
      }
      if (url.endsWith('/permissions')) {
        return jsonResponse({
          data: [
            { id: 'system.view', label: '系统信息查看', description: '查看系统用户、角色、审计、备份和店铺管理信息。', pages: ['system.users', 'system.system-roles'] },
            { id: 'role.manage', label: '角色与权限管理', description: '维护角色、角色权限和页面可见性配置。', pages: ['system.system-roles'] },
            { id: 'cost.edit', label: '成本版本编辑', description: '维护产品成本版本和成本生效信息。', pages: ['product.products'] }
          ],
          meta: {
            permissionPageMap: {
              'system.view': ['system.users', 'system.system-roles'],
              'role.manage': ['system.system-roles'],
              'cost.edit': ['product.products']
            }
          }
        });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<App />);

    fireEvent.click(await within(await screen.findByRole('navigation', { name: '选择角色' })).findByRole('button', { name: '运营主管' }));
    expect(screen.queryByRole('button', { name: /页面可见性/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '页面可见性' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存权限' })).toBeInTheDocument();
  });

  it('edits a platform shop code from a parameter-style drawer and refreshes the shared shop source', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    let shopUpdated = false;
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    const shopRows = () => [
      { id: 'SHOP-WEIXIN-VIDEO', shopCode: 'SHOP-WEIXIN-VIDEO', channel: 'weixin_video', platform: '微信视频号', shop: '馥植 Fiteaze', owner: 'U-ECM-01 / 陈君权', skuMappings: 0, frontStoreUrl: 'https://store.example.test/weixin', importTemplate: '微信视频号订单模板', salesReportScope: '视频号小店销售报表', settlementEntity: '微信视频号', status: '启用' },
      { id: shopUpdated ? 'SHOP-DY-FZGH' : 'SHOP-DOUYIN', shopCode: shopUpdated ? 'SHOP-DY-FZGH' : 'SHOP-DOUYIN', channel: 'douyin_shop', platform: '抖音店铺', shop: shopUpdated ? '馥植广荟官方旗舰店' : '馥植广荟食品专卖店', owner: 'U-ECM-01 / 陈君权', skuMappings: 2, frontStoreUrl: 'https://store.example.test/douyin', importTemplate: '抖音店铺订单模板', salesReportScope: '抖音店铺销售报表', settlementEntity: '抖音', status: '启用' }
    ];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      requests.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({ data: shopRows(), meta: { total: shopRows().length } });
      }
      if (url.endsWith('/platform-shops/SHOP-DOUYIN')) {
        shopUpdated = true;
        return jsonResponse({ data: shopRows()[1] });
      }
      if (url.endsWith('/platform-shops/owner-options')) {
        return jsonResponse({ data: [{ id: 'U-ECM-01', name: '陈君权', role: '电商经理', roleId: 'ecommerce_manager', status: '启用' }] });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    expect(await screen.findByText('SHOP-DOUYIN')).toBeInTheDocument();
    const douyinRow = screen.getByRole('row', { name: /馥植广荟食品专卖店.*抖音店铺.*SHOP-DOUYIN/ });
    fireEvent.click(douyinRow);
    let shopMenu = screen.getByRole('menu', { name: '馥植广荟食品专卖店 操作选单' });
    fireEvent.keyDown(shopMenu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu', { name: '馥植广荟食品专卖店 操作选单' })).not.toBeInTheDocument());
    expect(douyinRow).toHaveFocus();

    fireEvent.click(douyinRow);
    shopMenu = screen.getByRole('menu', { name: '馥植广荟食品专卖店 操作选单' });
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑店铺' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: '基础资料' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '前台归属' })).toBeInTheDocument();
    expect(within(dialog).getByText('店铺目录')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('店铺编码'), { target: { value: 'SHOP-DY-FZGH' } });
    fireEvent.change(within(dialog).getByLabelText('店铺名称'), { target: { value: '馥植广荟官方旗舰店' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存店铺档案' }));

    await waitFor(() => expect(screen.getAllByText('SHOP-DY-FZGH').length).toBeGreaterThan(0));
    expect(screen.queryByText('SHOP-DOUYIN')).not.toBeInTheDocument();
    expect(requests.filter((request) => request.method === 'GET' && request.url === 'http://127.0.0.1:8787/api/platform-shops')).toHaveLength(2);
    expect(requests).toContainEqual(
      expect.objectContaining({
        method: 'PATCH',
        url: 'http://127.0.0.1:8787/api/platform-shops/SHOP-DOUYIN',
        body: expect.objectContaining({ shopCode: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店' })
      })
    );
  });

  it('switches the edited shop from the shop directory inside the drawer', async () => {
    const route = routeDefinitions.find((item) => item.id === 'sales-shops');
    if (!route) {
      throw new Error('sales-shops route is missing');
    }
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({ data: platformShopFixtures(), meta: { total: platformShopFixtures().length } });
      }
      if (url.endsWith('/platform-shop-aliases') || url.endsWith('/users')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<PlatformBrandPage route={route} />);

    const douyinRow = await screen.findByRole('row', { name: /馥植广荟食品专卖店.*抖音店铺.*SHOP-DOUYIN/ });
    fireEvent.click(douyinRow);
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑店铺' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('店铺编码')).toHaveValue('SHOP-DOUYIN');
    const weixinDirectoryRow = within(dialog).getByRole('row', { name: /SHOP-WEIXIN-VIDEO.*微信视频号.*馥植 Fiteaze/ });
    fireEvent.click(weixinDirectoryRow);

    expect(within(dialog).getByLabelText('店铺编码')).toHaveValue('SHOP-WEIXIN-VIDEO');
    expect(within(dialog).getByLabelText('店铺名称')).toHaveValue('馥植 Fiteaze');
  });
});
