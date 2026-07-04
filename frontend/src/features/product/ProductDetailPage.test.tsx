import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { ProductDetailPage, ProductListPage } from './ProductDetailPage';
import { setRuntimePermissions } from '../../lib/permission';
import { productCostExportHeaders, productExportHeaders, productPriceExportHeaders } from './productBulkMaintenance';

const readExcelFileMock = vi.hoisted(() => vi.fn());

vi.mock('read-excel-file/browser', () => ({
  default: readExcelFileMock
}));

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function dispatchBeforeUnload() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

type ProductTestFetchState = {
  requests: Array<{ method: string; url: string; body?: unknown }>;
  products: typeof product[];
  salesUnits: Array<Record<string, unknown>>;
};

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

function productDetailPayload(row: typeof product) {
  return {
    product: row,
    costVersions: row.productId === product.productId ? [costVersion] : [],
    priceVersions: row.productId === product.productId ? [priceVersion] : [],
    relatedSalesUnits: [],
    productRelations: [],
    inventoryByWarehouse: [],
    salesTrend: [],
    profitSteps: [],
    auditLog: []
  };
}

function productCatalogOptionsPayload(brandName = '测试品牌') {
  return {
    data: {
      brands: [{ id: 'BRAND-TB', kind: 'brands', name: brandName, code: 'TB', status: '启用' }],
      categories: [{ id: 'CAT-TC', kind: 'categories', name: '测试品类', code: 'TC', status: '启用' }],
      productCodeSegments: [{ id: 'SEG-PRICE', kind: 'productCodeSegments', name: '测试产品', code: 'PRICE', status: '启用' }],
      specifications: [{ id: 'SPEC-STD', kind: 'specifications', name: '标准规格', code: 'STD', status: '启用' }],
      lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', status: '启用' }],
      owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
    }
  };
}

function installProductFetch(options: { catalogResponses?: Array<Response | Promise<Response>> } = {}): ProductTestFetchState {
  const catalogResponses = [...(options.catalogResponses ?? [])];
  const state: ProductTestFetchState = {
    requests: [],
    products: [product],
    salesUnits: []
  };
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    state.requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith('/products') && method === 'GET') {
      return jsonResponse({ data: state.products });
    }
    if (url.endsWith('/products') && method === 'POST') {
      const body = init?.body ? (JSON.parse(String(init.body)) as Partial<typeof product>) : {};
      if (body.productCode === 'DUPLICATE-CODE-01') {
        return jsonResponse({ error: { code: 'DUPLICATE_PRODUCT_CODE', message: '后端提示：产品编码已存在，请更换后再保存。' } }, 409);
      }
      const created = {
        ...product,
        ...body,
        productId: 'P-MANUAL-001',
        productCode: String(body.productCode ?? ''),
        productName: String(body.productName ?? ''),
        brandName: String(body.brandName ?? ''),
        category: String(body.category ?? ''),
        productCodeSegment: String(body.productCodeSegment ?? ''),
        specification: String(body.specification ?? ''),
        productOwner: String(body.productOwner ?? ''),
        lifecycleStage: String(body.lifecycleStage ?? '准备上市'),
        productNote: String(body.productNote ?? ''),
        status: '启用'
      };
      state.products = [created, ...state.products];
      return jsonResponse({ data: created }, 201);
    }
    const costVersionMatch = url.match(/\/products\/([^/]+)\/cost-versions$/);
    if (costVersionMatch) {
      const productId = decodeURIComponent(costVersionMatch[1] ?? '');
      if (method === 'POST') {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        return jsonResponse({ data: { id: `COST-${productId}`, versionNo: 'C2', status: '已生效', snapshot: body } }, 201);
      }
      return jsonResponse({ data: productId === product.productId ? [costVersion] : [] });
    }
    const priceVersionMatch = url.match(/\/products\/([^/]+)\/price-versions$/);
    if (priceVersionMatch) {
      const productId = decodeURIComponent(priceVersionMatch[1] ?? '');
      if (method === 'POST') {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        return jsonResponse({ data: { id: `PRICE-${productId}`, versionNo: 'P2', status: '已生效', snapshot: body } }, 201);
      }
      return jsonResponse({ data: productId === product.productId ? [priceVersion] : [] });
    }
    if (url.endsWith(`/products/${product.productId}`) && method === 'PATCH') {
      const body = init?.body ? (JSON.parse(String(init.body)) as Partial<typeof product>) : {};
      const updated = { ...state.products[0], ...body };
      state.products = [updated, ...state.products.slice(1)];
      return jsonResponse({ data: updated });
    }
    if (url.endsWith('/sales-units') && method === 'POST') {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const created = {
        salesUnitId: String(body.salesUnitCode ?? 'SU-CREATED-001'),
        salesUnitCode: String(body.salesUnitCode ?? 'SU-CREATED-001'),
        name: String(body.name ?? ''),
        productId: String(body.productId ?? ''),
        owner: String(body.owner ?? ''),
        components: body.components,
        componentsSummary: Array.isArray(body.components)
          ? body.components.map((row) => `${String((row as Record<string, unknown>).productName ?? (row as Record<string, unknown>).productId)} × ${String((row as Record<string, unknown>).quantity)}`).join(' + ')
          : String(body.componentsSummary ?? ''),
        externalCodes: String(body.externalCodes ?? ''),
        listingStatus: String(body.listingStatus ?? '暂停销售'),
        status: String(body.status ?? '待维护')
      };
      state.salesUnits = [created, ...state.salesUnits];
      return jsonResponse({ data: created }, 201);
    }
    if (url.includes('/sales-units') && method === 'GET') {
      const productId = new URL(url).searchParams.get('productId');
      const rows = productId ? state.salesUnits.filter((row) => row.productId === productId) : state.salesUnits;
      return jsonResponse({ data: rows });
    }
    if (url.endsWith('/product-catalog/options')) {
      return catalogResponses.shift() ?? jsonResponse(productCatalogOptionsPayload());
    }
    const detailProduct = state.products.find((row) => url.endsWith(`/products/${row.productId}`));
    if (detailProduct) {
      return jsonResponse({ data: productDetailPayload(detailProduct) });
    }
    throw new Error(`Unexpected product test fetch: ${url}`);
  }) as typeof fetch;
  return state;
}

describe('ProductListPage price display modes', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['product.view', 'product.field.view', 'product.create', 'product.edit', 'cost.edit', 'price.edit', 'export.excel']);
    installProductFetch();
  });

  afterEach(() => {
    readExcelFileMock.mockReset();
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

  it('creates a product from a grouped workspace with manual code and editable catalog values', async () => {
    const state = installProductFetch();
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '新增产品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增产品' });

    expect(within(drawer).getByRole('button', { name: '基础资料' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(drawer).getByRole('button', { name: '成本版本' })).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: '价格体系' })).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: '毛利预览' })).toBeInTheDocument();
    expect(within(drawer).getByLabelText('产品编码')).toHaveValue('');
    expect(within(drawer).getByLabelText('产品名称')).toHaveValue('');
    expect(within(drawer).getByLabelText('品牌')).toHaveValue('');
    expect(within(drawer).getByLabelText('分类')).toHaveValue('');
    expect(within(drawer).getByLabelText('产品')).toHaveValue('');
    expect(within(drawer).getByLabelText('规格')).toHaveValue('');
    expect(within(drawer).getByLabelText('生命周期')).toHaveValue('');

    fireEvent.change(within(drawer).getByLabelText('产品编码'), { target: { value: 'MANUAL-CODE-01' } });
    fireEvent.change(within(drawer).getByLabelText('产品名称'), { target: { value: '手工编码新品' } });
    fireEvent.change(within(drawer).getByLabelText('品牌'), { target: { value: '测试品牌' } });
    fireEvent.change(within(drawer).getByLabelText('分类'), { target: { value: '新输入分类' } });
    fireEvent.change(within(drawer).getByLabelText('产品'), { target: { value: '新输入产品线' } });
    fireEvent.change(within(drawer).getByLabelText('规格'), { target: { value: '新输入规格' } });
    fireEvent.change(within(drawer).getByLabelText('生命周期'), { target: { value: '试销中' } });
    fireEvent.change(within(drawer).getByLabelText('产品备注'), { target: { value: '字典外新值应保存回显' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '新增产品' }));

    await waitFor(() =>
      expect(state.requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/products',
          body: expect.objectContaining({
            productCode: 'MANUAL-CODE-01',
            productName: '手工编码新品',
            category: '新输入分类',
            productCodeSegment: '新输入产品线',
            specification: '新输入规格',
            lifecycleStage: '试销中'
          })
        })
      )
    );
    expect(await screen.findByText('MANUAL-CODE-01')).toBeInTheDocument();

    fireEvent.click(screen.getByText('MANUAL-CODE-01'));
    const detailDrawer = await screen.findByRole('dialog', { name: '产品详情' });
    expect(within(detailDrawer).getByText('新输入分类')).toBeInTheDocument();
    expect(within(detailDrawer).getByText('新输入规格')).toBeInTheDocument();
  });

  it('rejects invalid manual product codes before creating a product', async () => {
    const state = installProductFetch();
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '新增产品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增产品' });

    fireEvent.change(within(drawer).getByLabelText('产品编码'), { target: { value: 'BAD/CODE-01' } });
    fireEvent.change(within(drawer).getByLabelText('产品名称'), { target: { value: '非法编码新品' } });
    fireEvent.change(within(drawer).getByLabelText('品牌'), { target: { value: '测试品牌' } });
    fireEvent.change(within(drawer).getByLabelText('分类'), { target: { value: '测试品类' } });
    fireEvent.change(within(drawer).getByLabelText('产品'), { target: { value: '测试产品' } });
    fireEvent.change(within(drawer).getByLabelText('规格'), { target: { value: '标准规格' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '新增产品' }));

    expect(await within(drawer).findByText('产品编码需为 1-64 位大写字母、数字或连字符，不能以连字符开头或结尾。')).toBeInTheDocument();
    expect(state.requests.some((request) => request.method === 'POST' && request.url.endsWith('/products'))).toBe(false);
  });

  it('shows duplicate product code errors when creating a product', async () => {
    installProductFetch();
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '新增产品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增产品' });

    fireEvent.change(within(drawer).getByLabelText('产品编码'), { target: { value: 'DUPLICATE-CODE-01' } });
    fireEvent.change(within(drawer).getByLabelText('产品名称'), { target: { value: '重复编码新品' } });
    fireEvent.change(within(drawer).getByLabelText('品牌'), { target: { value: '测试品牌' } });
    fireEvent.change(within(drawer).getByLabelText('分类'), { target: { value: '测试品类' } });
    fireEvent.change(within(drawer).getByLabelText('产品'), { target: { value: '测试产品' } });
    fireEvent.change(within(drawer).getByLabelText('规格'), { target: { value: '标准规格' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '新增产品' }));

    expect(await screen.findByText('后端提示：产品编码已存在，请更换后再保存。')).toBeInTheDocument();
  });

  it('imports cost and price rows for products created earlier in the same workbook', async () => {
    const state = installProductFetch();
    readExcelFileMock.mockResolvedValueOnce([
      {
        sheet: '产品资料',
        data: [
          [...productExportHeaders],
          ['NEW-CODE-01', '同表导入新品', '测试品牌', 'TB', '测试品类', 'TC', '测试产品', 'PRICE', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '已上市', '']
        ]
      },
      {
        sheet: '成本体系',
        data: [
          [...productCostExportHeaders],
          [' new-code-01 ', '同表导入新品', '2026-07-01', 35.3, 42.3, '', '', '', '', '', '', '', '', '', '', '', '同表导入成本']
        ]
      },
      {
        sheet: '价格体系',
        data: [
          [...productPriceExportHeaders],
          ['new-code-01', '同表导入新品', '2026-07-01', 42.3, 200, 0.88, '', '', '', 35.3, 200, '', 150, '', '', '同表导入价格']
        ]
      }
    ]);
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('上传产品资料 XLSX'), {
      target: { files: [new File(['workbook'], 'products.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });

    await waitFor(() =>
      expect(state.requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/products',
          body: expect.objectContaining({ productCode: 'NEW-CODE-01', productName: '同表导入新品' })
        })
      )
    );
    await waitFor(() => expect(state.requests.some((request) => request.method === 'POST' && request.url.endsWith('/products/P-MANUAL-001/cost-versions'))).toBe(true));
    expect(state.requests.some((request) => request.method === 'POST' && request.url.endsWith('/products/P-MANUAL-001/price-versions'))).toBe(true);
    expect(await screen.findByText(/新增成本版本 1 条，新增价格版本 1 条。/)).toBeInTheDocument();
  });

  it('shows product code errors from workbook imports', async () => {
    installProductFetch();
    readExcelFileMock.mockResolvedValueOnce([
      {
        sheet: '产品资料',
        data: [
          [...productExportHeaders],
          ['DUPLICATE-CODE-01', '重复编码导入新品', '测试品牌', 'TB', '测试品类', 'TC', '测试产品', 'PRICE', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '已上市', '']
        ]
      }
    ]);
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('上传产品资料 XLSX'), {
      target: { files: [new File(['workbook'], 'products.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });

    expect(await screen.findByText('导入失败：后端提示：产品编码已存在，请更换后再保存。')).toBeInTheDocument();
  });

  it('does not warn about unsaved changes in the create product drawer until the user edits it', async () => {
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '新增产品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增产品' });
    await waitFor(() => expect(within(drawer).getByLabelText('品牌')).toHaveValue(''));

    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    fireEvent.change(within(drawer).getByLabelText('产品名称'), { target: { value: '实际编辑新品' } });

    await waitFor(() => expect(dispatchBeforeUnload().defaultPrevented).toBe(true));
  });

  it('preserves create product edits made before the catalog refresh finishes', async () => {
    const delayedCatalog = deferred<Response>();
    installProductFetch({
      catalogResponses: [jsonResponse(productCatalogOptionsPayload()), delayedCatalog.promise]
    });
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '新增产品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增产品' });
    fireEvent.change(within(drawer).getByLabelText('产品名称'), { target: { value: '刷新前输入新品' } });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => {
      delayedCatalog.resolve(jsonResponse(productCatalogOptionsPayload('刷新后品牌')));
      await delayedCatalog.promise;
    });

    expect(within(drawer).getByLabelText('产品名称')).toHaveValue('刷新前输入新品');
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
  });

  it('creates a sales unit with editable product composition rows', async () => {
    const state = installProductFetch();
    state.products.push({
      ...product,
      productId: 'P-COMBO-002',
      productCode: 'TB-TC-COMBO-002',
      productName: '组合配方第二产品',
      productCodeSegment: '组合产品',
      specification: '组合规格'
    });
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关联商品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增商品' });

    fireEvent.change(within(drawer).getByLabelText('SKU 名称'), { target: { value: '双产品组合商品' } });
    fireEvent.change(within(drawer).getAllByLabelText('组合产品')[0], { target: { value: '价格口径测试产品' } });
    fireEvent.change(within(drawer).getAllByLabelText('件数')[0], { target: { value: '2' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '添加组合产品' }));
    fireEvent.change(within(drawer).getAllByLabelText('组合产品')[1], { target: { value: '组合配方第二产品' } });
    fireEvent.change(within(drawer).getAllByLabelText('件数')[1], { target: { value: '3' } });
    await waitFor(() => expect(within(drawer).getByLabelText('SKU 名称')).toHaveValue('双产品组合商品'));
    fireEvent.click(within(drawer).getByRole('button', { name: '新增商品' }));

    await waitFor(() =>
      expect(state.requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/sales-units',
          body: expect.objectContaining({
            productId: product.productId,
            name: '双产品组合商品',
            components: [
              expect.objectContaining({ productId: product.productId, quantity: 2 }),
              expect.objectContaining({ productId: 'P-COMBO-002', quantity: 3 })
            ]
          })
        })
      )
    );
  });

  it('rejects unmatched product composition rows before creating a sales unit', async () => {
    const state = installProductFetch();
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关联商品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增商品' });

    fireEvent.change(within(drawer).getByLabelText('SKU 名称'), { target: { value: '错误组合商品' } });
    fireEvent.change(within(drawer).getAllByLabelText('组合产品')[0], { target: { value: '不存在产品' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '新增商品' }));

    expect(await screen.findByText('产品编码/名称 不存在产品 不存在，请检查或留空表示不关联产品')).toBeInTheDocument();
    expect(state.requests.some((request) => request.method === 'POST' && request.url.endsWith('/sales-units'))).toBe(false);
  });

  it('keeps the detail maintenance drawer as an edit-only surface for the current product', async () => {
    const state = installProductFetch();
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '编辑资料' }));
    let drawer = await screen.findByRole('dialog', { name: '产品资料' });
    await waitFor(() => expect(state.requests.filter((request) => request.url.endsWith('/product-catalog/options'))).toHaveLength(3));
    const productCodeInput = within(drawer).getByLabelText('产品编码');

    expect(productCodeInput).toHaveValue('TB-TC-PRICE-001');
    expect(productCodeInput).toHaveAttribute('readonly');
    expect(within(drawer).getByRole('button', { name: '保存产品资料' })).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: '新建产品' })).not.toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '产品资料' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '编辑资料' }));
    drawer = await screen.findByRole('dialog', { name: '产品资料' });
    await waitFor(() => expect(state.requests.filter((request) => request.url.endsWith('/product-catalog/options')).length).toBeGreaterThanOrEqual(5));

    fireEvent.change(within(drawer).getByLabelText('产品名称'), { target: { value: '保存后产品名' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '保存产品资料' }));

    await waitFor(() =>
      expect(state.requests).toContainEqual(
        expect.objectContaining({
          method: 'PATCH',
          url: `http://127.0.0.1:8787/api/products/${product.productId}`,
          body: expect.objectContaining({
            productCode: 'TB-TC-PRICE-001',
            productName: '保存后产品名'
          })
        })
      )
    );
    expect(await screen.findByRole('heading', { name: '保存后产品名' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '产品资料' })).not.toBeInTheDocument();
  });
});
