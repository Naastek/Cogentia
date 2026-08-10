import { render, screen, within } from '@testing-library/react';
import { configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimeUser } from '../../lib/permission';
import { DashboardPage } from './CorePages';

const originalFetch = globalThis.fetch;
const dashboardRoute = routeDefinitions.find((route) => route.id === 'workbench');

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function productFixture(productId: string, productName: string, overrides: Record<string, unknown> = {}) {
  return {
    productId,
    productCode: `${productId}-CODE`,
    productName,
    brandName: '馥植 Fiteaze',
    specification: '180g*10 袋/箱',
    category: '植物蛋白饮品',
    unit: '箱',
    lifecycleStage: '已上市',
    productOwner: 'U-PM-01 / 蔡燕',
    isSellable: true,
    isStockManaged: true,
    productNote: '',
    status: '启用',
    ...overrides
  };
}

describe('CoreDashboardPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimeUser({
      id: 'U-PM-01',
      roleId: 'product_manager',
      name: '蔡燕',
      label: '产品经理',
      permissions: ['dashboard.view', 'product.view', 'salesUnit.view'],
      source: 'real'
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimeUser(undefined);
  });

  it('summarizes real product-domain readiness without static sales or finance data', async () => {
    if (!dashboardRoute) {
      throw new Error('workbench route is missing');
    }

    const products = [
      productFixture('P-001', '鹰嘴豆奶', { updatedAt: '2026-07-09T08:00:00.000Z' }),
      productFixture('P-002', '山药米饮', { productOwner: '', updatedAt: '2026-07-08T08:00:00.000Z' }),
      productFixture('P-003', '黑豆豆奶', { updatedAt: '2026-07-07T08:00:00.000Z' })
    ];
    const readiness = [
      { productId: 'P-001', costVersionCount: 1, priceVersionCount: 1, updatedAt: '2026-07-09 08:00:00' },
      { productId: 'P-002', costVersionCount: 1, priceVersionCount: 0, updatedAt: '2026-07-08 08:00:00' },
      { productId: 'P-003', costVersionCount: 0, priceVersionCount: 1, updatedAt: '2026-07-07 08:00:00' }
    ];
    const salesUnits = [
      {
        salesUnitId: 'SU-001',
        salesUnitCode: 'SU-001',
        name: '鹰嘴豆奶 10 袋装',
        productId: 'P-001',
        productName: '鹰嘴豆奶',
        components: [{ productId: 'P-001', productName: '鹰嘴豆奶', quantity: 1 }],
        status: '启用',
        updatedAt: '2026-07-10T08:00:00.000Z'
      },
      {
        salesUnitId: 'SU-UNLINKED',
        salesUnitCode: 'SU-UNLINKED',
        name: '待关联组合装',
        productId: '',
        components: [],
        status: '启用',
        updatedAt: '2026-07-06T08:00:00.000Z'
      }
    ];
    const requests: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      requests.push(url);
      if (url.endsWith('/products')) {
        return jsonResponse({ data: products, meta: { total: products.length } });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: salesUnits, meta: { total: salesUnits.length } });
      }
      if (url.endsWith('/products-readiness')) {
        return jsonResponse({ data: readiness, meta: { total: readiness.length } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    const productCountCard = (await screen.findByText('产品总数')).closest('.ds-kpi-card');
    const completenessCard = screen.getByText('产品资料完整度').closest('.ds-kpi-card');
    const versionGapCard = screen.getByText('缺失成本 / 价格').closest('.ds-kpi-card');
    const unlinkedCard = screen.getByText('待补组成资料货品').closest('.ds-kpi-card');
    expect(productCountCard).not.toBeNull();
    expect(completenessCard).not.toBeNull();
    expect(versionGapCard).not.toBeNull();
    expect(unlinkedCard).not.toBeNull();
    expect(within(productCountCard as HTMLElement).getByText('3 个')).toBeInTheDocument();
    expect(within(completenessCard as HTMLElement).getByText('66.7%')).toBeInTheDocument();
    expect(within(versionGapCard as HTMLElement).getByText('1 / 1')).toBeInTheDocument();
    expect(within(unlinkedCard as HTMLElement).getByText('1 个')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: '资料待办' })).toBeInTheDocument();
    expect(screen.getAllByText('山药米饮').length).toBeGreaterThan(0);
    expect(screen.getByText('缺失价格版本')).toBeInTheDocument();
    expect(screen.getAllByText('黑豆豆奶').length).toBeGreaterThan(0);
    expect(screen.getByText('缺失成本版本')).toBeInTheDocument();
    expect(screen.getAllByText('待关联组合装').length).toBeGreaterThan(0);
    expect(screen.getByText('待补组成资料')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: '最近变更' })).toBeInTheDocument();
    expect(screen.getByText('鹰嘴豆奶 10 袋装')).toBeInTheDocument();
    expect(requests.filter((url) => url.endsWith('/products'))).toHaveLength(1);
    expect(requests.filter((url) => url.endsWith('/sales-units'))).toHaveLength(1);
    expect(requests.filter((url) => url.endsWith('/products-readiness'))).toHaveLength(1);
    expect(requests.filter((url) => /\/products\/P-\d+$/.test(url))).toHaveLength(0);

    expect(screen.queryByRole('heading', { name: '经营数据表' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '最近导入销售记录' })).not.toBeInTheDocument();
    expect(screen.queryByText(/利润|月结|提成/)).not.toBeInTheDocument();
  });

  it('does not call product-domain APIs when a dashboard-only user lacks their permissions', async () => {
    if (!dashboardRoute) {
      throw new Error('workbench route is missing');
    }
    setRuntimeUser({
      id: 'U-SALES-01',
      roleId: 'sales',
      name: '销售同事',
      label: '销售',
      permissions: ['dashboard.view'],
      source: 'real'
    });
    const fetchStub = vi.fn<typeof fetch>(async () => jsonResponse({ error: { code: 'FORBIDDEN' } }, 403));
    globalThis.fetch = fetchStub as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByRole('heading', { name: '经营总览' })).toBeInTheDocument();
    expect(screen.queryByText('产品总数')).not.toBeInTheDocument();
    expect(screen.queryByText('资料待办')).not.toBeInTheDocument();
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('does not present an empty formal-sales period as real zero sales', async () => {
    if (!dashboardRoute) {
      throw new Error('workbench route is missing');
    }
    setRuntimeUser({
      id: 'U-SA-01',
      roleId: 'sales_assistant',
      name: '销售助理',
      label: '销售助理',
      permissions: ['dashboard.view', 'sales.view', 'outbound.view'],
      source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/sales-dashboard-v2/summary')) {
        return jsonResponse({
          data: {
            lineCount: 0,
            grossSalesCents: 0,
            grossQuantity: 0,
            confirmedRefundCents: 0,
            returnedQuantity: 0,
            netSalesCents: 0,
            netQuantity: 0
          }
        });
      }
      if (url.pathname.endsWith('/sales-dashboard-v2/dimensions')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.pathname.endsWith('/outbound-dashboard/product')) {
        return jsonResponse({ data: [{ productId: 'P-001', productCode: 'P-001', productName: '组合装展开产品', quantity: 5 }] });
      }
      if (url.pathname.endsWith('/outbound-dashboard/summary')) {
        return jsonResponse({
          data: { totalQuantity: 2, goodsCount: 0, shopsCount: 1, warehousesCount: 1, latestOutboundDate: '2026-08-09', latestConfirmedAt: '2026-08-09T10:00:00.000Z' }
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByText('本周期尚无正式销售数据')).toBeInTheDocument();
    expect(screen.queryByText('净销量')).not.toBeInTheDocument();
    const netSalesCard = screen.getByText('净销售额').closest('.ds-kpi-card');
    const refundCard = screen.getByText('退款金额').closest('.ds-kpi-card');
    const outboundCard = screen.getByText('出库量').closest('.ds-kpi-card');
    expect(within(netSalesCard as HTMLElement).getByText('—')).toBeInTheDocument();
    expect(within(refundCard as HTMLElement).getByText('—')).toBeInTheDocument();
    expect(within(outboundCard as HTMLElement).getByText('2 件')).toBeInTheDocument();
    expect(screen.getByText('5 件')).toBeInTheDocument();
    expect(screen.queryByText('¥0.00')).not.toBeInTheDocument();
    expect(screen.queryByText('0 件')).not.toBeInTheDocument();
  });

  it('keeps base KPIs available when the aggregate readiness endpoint fails', async () => {
    if (!dashboardRoute) {
      throw new Error('workbench route is missing');
    }
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/products')) {
        return jsonResponse({ data: [productFixture('P-UTC', 'UTC 产品', { updatedAt: '2026-06-20 04:04:54' })], meta: { total: 1 } });
      }
      if (url.endsWith('/sales-units')) {
        return jsonResponse({ data: [], meta: { total: 0 } });
      }
      if (url.endsWith('/products-readiness')) {
        return jsonResponse({ error: { code: 'READINESS_DOWN', message: 'readiness down' } }, 500);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DashboardPage route={dashboardRoute} />);

    expect(await screen.findByText('产品完整度暂不可用')).toBeInTheDocument();
    const productCountCard = screen.getByText('产品总数').closest('.ds-kpi-card');
    expect(within(productCountCard as HTMLElement).getByText('1 个')).toBeInTheDocument();
    expect(screen.getAllByText('UTC 产品').length).toBeGreaterThan(0);
  });
});
