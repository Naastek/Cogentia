import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesDashboardPage } from './SalesDashboardPage';

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status });
}

function installFetch() {
  const requests: string[] = [];
  globalThis.fetch = (async (input) => {
    const url = String(input);
    requests.push(url);
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/sales-dashboard-v2/filter-options')) {
      return jsonResponse({ data: {
        platforms: [{ label: '抖音', value: '抖音' }],
        shops: [{ label: '自营旗舰店', value: 'SHOP-SELF', platform: '抖音' }],
        salesUnits: [{ label: '山药米饮 · SKU-A', value: 'SKU-A' }],
        combinations: [{ label: '早餐组合 · SU-SKU-COMBO', value: 'SU-SKU-COMBO' }],
        warehouses: [{ label: '华东仓', value: 'WH-A' }]
      } });
    }
    if (parsed.pathname.endsWith('/sales-dashboard-v2/summary')) {
      return jsonResponse({ data: {
        grossSalesCents: 26500, grossQuantity: 6, confirmedRefundCents: 4000,
        returnedQuantity: 1, netSalesCents: 22500, netQuantity: 5
      } });
    }
    if (parsed.pathname.endsWith('/sales-dashboard-v2/trend')) {
      return jsonResponse({ data: [
        { period: '2026-06-10', grossSalesCents: 10000, grossQuantity: 2, confirmedRefundCents: 2500, returnedQuantity: 1, netSalesCents: 7500, netQuantity: 1 },
        { period: '2026-06-11', grossSalesCents: 4500, grossQuantity: 3, confirmedRefundCents: 1500, returnedQuantity: 0, netSalesCents: 3000, netQuantity: 3 }
      ] });
    }
    if (parsed.pathname.endsWith('/sales-dashboard-v2/dimensions')) {
      return jsonResponse({ data: [
        {
          key: 'SU-SKU-COMBO', label: '早餐组合', dimension: parsed.searchParams.get('dimension') ?? 'platform', combination: true,
          grossSalesCents: 12000, grossQuantity: 1, confirmedRefundCents: 0, returnedQuantity: 0, netSalesCents: 12000,
          netQuantity: 1, unitPriceCents: null, unitPriceMasked: true
        },
        {
          key: 'SU-SKU-A', label: '山药米饮', dimension: parsed.searchParams.get('dimension') ?? 'platform', combination: false,
          grossSalesCents: 10000, grossQuantity: 2, confirmedRefundCents: 2500, returnedQuantity: 1, netSalesCents: 7500,
          netQuantity: 1
        }
      ], meta: { total: 3, page: Number(parsed.searchParams.get('page') ?? 1), pageSize: 20 } });
    }
    if (parsed.pathname.endsWith('/sales-dashboard-v2/data-quality')) {
      return jsonResponse({ data: {
        missingPriceOrders: 1, missingPriceSkus: 2, blockingOrders: 3, fallbackDateOrders: 4, excludedGrossQuantity: 9
      } });
    }
    throw new Error(`Unexpected dashboard request: ${url}`);
  }) as typeof fetch;
  return requests;
}

function chooseSelectOption(label: string, option: string) {
  const trigger = screen.getByRole('combobox', { name: label });
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('SalesDashboardPage v2', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/sales-dashboard');
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['sales.view']);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('gates every dashboard request behind sales.view', () => {
    const requests = installFetch();
    setRuntimePermissions([]);
    render(<SalesDashboardPage />);
    expect(screen.getByText('当前角色不能进入销售看板')).toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });

  it('leads with net sales and net quantity, preserves the decomposition, and exposes incomplete-data counts', async () => {
    installFetch();
    render(<SalesDashboardPage />);

    expect(await screen.findByRole('heading', { name: '销售看板' })).toBeInTheDocument();
    const kpis = screen.getByLabelText('净销售指标');
    expect(kpis.textContent).toMatch(/净销售额.*225\.00.*净销量.*5/s);
    expect(kpis.textContent).toMatch(/原销售额.*265\.00.*原始销量.*6.*退款金额.*40\.00.*退货数量.*1/s);
    expect(screen.getByText('待补价订单')).toBeInTheDocument();
    expect(screen.getByText('1 单 / 2 个货品')).toBeInTheDocument();
    expect(screen.getByText('阻断异常订单')).toBeInTheDocument();
    expect(screen.getByText('3 单')).toBeInTheDocument();
    expect(screen.getByText('未计入正式净销量：9 件')).toBeInTheDocument();
    expect(screen.getByText('日期兜底订单')).toBeInTheDocument();
    expect(screen.getByText('4 单')).toBeInTheDocument();
  });

  it('sends all business filters plus server-owned dimension sorting and paging, and explains masked combination prices', async () => {
    const requests = installFetch();
    render(<SalesDashboardPage />);
    expect(await screen.findByText('早餐组合')).toBeInTheDocument();
    expect(screen.getByText('价格权限受限')).toBeInTheDocument();

    chooseSelectOption('平台', '抖音');
    chooseSelectOption('店铺', '自营旗舰店');
    chooseSelectOption('店铺类型', '自营店铺');
    chooseSelectOption('货品', '山药米饮 · SKU-A');
    chooseSelectOption('组合货品', '早餐组合 · SU-SKU-COMBO');
    chooseSelectOption('仓库', '华东仓');
    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    expect(screen.getByRole('tab', { name: '月度' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: '周度' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '季度' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '半年度' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '年度' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '2026年6月，2026-06-01 至 2026-06-30' }));
    chooseSelectOption('分析维度', '货品');
    chooseSelectOption('排序指标', '净销量');
    chooseSelectOption('排序方向', '升序');

    await waitFor(() => {
      const dimensionRequest = requests.map((url) => new URL(url)).find((url) =>
        url.pathname.endsWith('/sales-dashboard-v2/dimensions') &&
        url.searchParams.get('platform') === '抖音' &&
        url.searchParams.get('shopId') === 'SHOP-SELF' &&
        url.searchParams.get('shopType') === 'self_operated' &&
        url.searchParams.get('sku') === 'SKU-A' &&
        url.searchParams.get('combination') === 'SU-SKU-COMBO' &&
        url.searchParams.get('warehouse') === 'WH-A' &&
        url.searchParams.get('dateFrom') === '2026-06-01' &&
        url.searchParams.get('dateTo') === '2026-06-30' &&
        url.searchParams.get('dimension') === 'sku' &&
        url.searchParams.get('sortBy') === 'netQuantity' &&
        url.searchParams.get('sortDirection') === 'asc' &&
        url.searchParams.get('page') === '1'
      );
      expect(dimensionRequest).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => expect(requests.some((url) => {
      const parsed = new URL(url);
      return parsed.pathname.endsWith('/sales-dashboard-v2/dimensions') && parsed.searchParams.get('page') === '2';
    })).toBe(true));
  });
});
