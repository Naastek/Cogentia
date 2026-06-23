import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { ProductListPage } from './ProductDetailPage';
import { setRuntimePermissions } from '../../lib/permission';

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

const product = {
  productId: 'P-PRICE-001',
  productCode: 'TB-TC-PRICE-001',
  productName: '价格口径测试产品',
  brandName: '测试品牌',
  productCodeSegment: '测试产品',
  specification: '标准规格',
  category: '测试品类',
  unit: '箱',
  lifecycleStage: '已上市',
  productOwner: 'U-PM-01 / 蔡燕',
  productNote: '价格口径测试',
  status: '启用',
  isSellable: true,
  isStockManaged: true,
  isCostRequired: true
};

const costVersion = {
  id: 'COST-PRICE-001',
  versionNo: 'C1',
  status: '已生效',
  effectiveFrom: '2026-06-01',
  effectiveTo: null,
  changeReason: '初始测算成本',
  snapshot: {
    factoryCost: 35.3,
    estimatedBomCost: 35.3,
    onlineCost: 42.3,
    materialCost: 20,
    packagingCost: 7.1,
    processingCost: 4.5,
    lossCost: 3.7,
    minimumUnitCost: 28.2,
    quantitySpec: 1,
    innerBoxCost: 4,
    shippingBoxCost: 3.1,
    otherPackagingCost: 0,
    expressCost: 7
  }
};

const priceVersion = {
  id: 'PRICE-PRICE-001',
  versionNo: 'P1',
  status: '已生效',
  effectiveFrom: '2026-06-01',
  effectiveTo: null,
  changeReason: '初始价格',
  snapshot: {
    msrp: 200,
    expectedDealRate: 0.85,
    expectedDealPrice: 170,
    standardPrice: 170,
    supplyPrice: 150,
    channelGuidancePrice: 150,
    onlineMsrpProfitRate: 78.9,
    onlineDealProfitRate: 75.1,
    ownProfitRate: 76.5,
    channelProfitRate: 11.8,
    floorPrice: 150,
    internalReferencePrice: 170
  }
};

function installProductFetch() {
  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url.endsWith('/products')) {
      return jsonResponse({ data: [product] });
    }
    if (url.endsWith('/sales-units')) {
      return jsonResponse({ data: [] });
    }
    if (url.endsWith('/product-catalog/options')) {
      return jsonResponse({
        data: {
          brands: [{ id: 'BRAND-TB', kind: 'brands', name: '测试品牌', code: 'TB', status: '启用' }],
          categories: [{ id: 'CAT-TC', kind: 'categories', name: '测试品类', code: 'TC', status: '启用' }],
          productCodeSegments: [{ id: 'SEG-PRICE', kind: 'productCodeSegments', name: '测试产品', code: 'PRICE', status: '启用' }],
          specifications: [{ id: 'SPEC-STD', kind: 'specifications', name: '标准规格', code: 'STD', status: '启用' }],
          lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', status: '启用' }],
          owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
        }
      });
    }
    if (url.endsWith('/products/P-PRICE-001')) {
      return jsonResponse({
        data: {
          product,
          costVersions: [costVersion],
          priceVersions: [priceVersion],
          relatedSalesUnits: [],
          productRelations: [],
          inventoryByWarehouse: [],
          salesTrend: [],
          profitSteps: [],
          auditLog: []
        }
      });
    }
    throw new Error(`Unexpected product test fetch: ${url}`);
  }) as typeof fetch;
}

describe('ProductListPage price display modes', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['product.view', 'product.field.view', 'product.create', 'product.edit', 'cost.edit', 'price.edit', 'export.excel']);
    installProductFetch();
  });

  afterEach(() => {
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('defaults the product list to online pricing and switches to offline pricing', async () => {
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '线上版' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('columnheader', { name: '线上测算成本' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '线上建议零售价' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '预计成交价' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '总利润（建议零售价版）' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '总利润（预计成交价版）' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '供货价' })).not.toBeInTheDocument();
    expect(screen.getByText('¥42.30')).toBeInTheDocument();
    expect(screen.getByText('75.1%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '线下版' }));

    expect(screen.getByRole('button', { name: '线下版' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('columnheader', { name: '出厂成本' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '建议线上零售价' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '供货价' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '总利润（线下版）' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '线上测算成本' })).not.toBeInTheDocument();
    expect(screen.getByText('¥35.30')).toBeInTheDocument();
    expect(screen.getByText('76.5%')).toBeInTheDocument();
  });

  it('switches online and offline columns inside the price system drawer', async () => {
    render(<ProductListPage />);

    await screen.findByRole('heading', { name: '产品中心' });
    const openPriceWorkbenchButton = screen.getAllByRole('button', { name: '价格体系' })[0];
    expect(openPriceWorkbenchButton).toBeDefined();
    fireEvent.click(openPriceWorkbenchButton as HTMLElement);
    const drawer = await screen.findByRole('dialog', { name: '价格体系' });

    expect(within(drawer).getByRole('button', { name: '线上版' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(drawer).getByText('线上测算成本')).toBeInTheDocument();
    expect(within(drawer).getByText('线上建议零售价')).toBeInTheDocument();
    expect(within(drawer).getByText('¥42.30')).toBeInTheDocument();
    expect(within(drawer).queryByText('供货价')).not.toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('button', { name: '线下版' }));

    await waitFor(() => expect(within(drawer).getByRole('button', { name: '线下版' })).toHaveAttribute('aria-pressed', 'true'));
    expect(within(drawer).getByText('出厂成本')).toBeInTheDocument();
    expect(within(drawer).getByText('建议线上零售价')).toBeInTheDocument();
    expect(within(drawer).getByText('供货价')).toBeInTheDocument();
    expect(within(drawer).getByText('总利润（线下版）')).toBeInTheDocument();
    expect(within(drawer).getByText('¥35.30')).toBeInTheDocument();
    expect(within(drawer).queryByText('线上测算成本')).not.toBeInTheDocument();
  });
});
