import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render as testingLibraryRender, screen, waitFor, within, type RenderOptions } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { tablePreferenceAdapter } from '../../app/tablePreferenceAdapter';
import { configureApiClient } from '../../api/client';
import { getNotifications, resetNotificationsForTests, TablePreferenceProvider } from '../../design-system';
import { ProductDetailPage, ProductListPage } from './ProductDetailPage';
import { setRuntimePermissions, setRuntimeUser } from '../../lib/permission';
import { productCostExportHeaders, productExportHeaders, productPriceExportHeaders } from './productBulkMaintenance';

const readExcelFileMock = vi.hoisted(() => vi.fn());

async function expectFloatingNotification(text: string) {
  await waitFor(() => expect(getNotifications().some((notice) => String(notice.message).includes(text))).toBe(true));
}
const writeExcelFileMocks = vi.hoisted(() => {
  const toFile = vi.fn(() => Promise.resolve());
  return {
    toFile,
    writeExcelFile: vi.fn(() => ({ toFile }))
  };
});

vi.mock('read-excel-file/browser', () => ({
  default: readExcelFileMock
}));

vi.mock('write-excel-file/browser', () => ({
  default: writeExcelFileMocks.writeExcelFile
}));

const originalFetch = globalThis.fetch;

function render(ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  return testingLibraryRender(ui, {
    ...options,
    wrapper: ({ children }) => (
      <TablePreferenceProvider adapter={tablePreferenceAdapter}>
        {children}
      </TablePreferenceProvider>
    )
  });
}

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

function openSelect(select: HTMLElement) {
  fireEvent.click(select);
}

function cssRule(selector: string, filePath = 'src/features/product/ProductDetailPage.css') {
  const css = readFileSync(filePath, 'utf8');
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]+)\\}`))?.groups?.body ?? '';
}

async function confirmProductImport(fileName = 'products.xlsx') {
  const dialog = await screen.findByRole('dialog', { name: '确认导入产品资料' });
  expect(within(dialog).getByText(new RegExp(`文件：${fileName}`))).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认导入' }));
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
  specification: '标准规格',
  category: '测试品类',
  unit: '箱',
  lifecycleStage: '已上市',
  productOwner: 'U-PM-01 / 蔡燕',
  productNote: '价格口径测试',
  status: '启用',
  isSellable: true,
  isStockManaged: true,
  isCostRequired: true,
  createdAt: '2026-07-11T08:00:00.000Z'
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

function productDetailPayload(
  row: typeof product,
  inventoryByWarehouse: Array<Record<string, unknown>> = [],
  versions: { costVersions?: Array<typeof costVersion>; priceVersions?: Array<typeof priceVersion> } = {},
  relatedSalesUnits: Array<Record<string, unknown>> = []
) {
  return {
    product: row,
    costVersions: row.productId === product.productId ? (versions.costVersions ?? [costVersion]) : [],
    priceVersions: row.productId === product.productId ? (versions.priceVersions ?? [priceVersion]) : [],
    relatedSalesUnits,
    productRelations: [],
    inventoryByWarehouse
  };
}

function productCatalogOptionsPayload(brandName = '测试品牌') {
  return {
    data: {
      brands: [{ id: 'BRAND-TB', kind: 'brands', name: brandName, code: 'TB', status: '启用' }],
      categories: [{ id: 'CAT-TC', kind: 'categories', name: '测试品类', code: 'TC', status: '启用' }],
      specifications: [{ id: 'SPEC-STD', kind: 'specifications', name: '标准规格', code: 'STD', status: '启用' }],
      lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', status: '启用' }],
      owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }],
      salesUnitOwners: [
        { id: 'U-ECM-01', name: '陈君权', role: '电商经理', label: 'U-ECM-01 / 陈君权', status: '启用' },
        { id: 'U-SCM-01', name: '刘晓阳', role: '供应链经理', label: 'U-SCM-01 / 刘晓阳', status: '启用' }
      ]
    }
  };
}

function installProductFetch(
  options: {
    catalogResponses?: Array<Response | Promise<Response>>;
    costVersions?: Array<typeof costVersion>;
    importWorkbookResponse?: Response | Promise<Response>;
    inventoryByWarehouse?: Array<Record<string, unknown>>;
    priceVersions?: Array<typeof priceVersion>;
    productListResponses?: Array<Response | Promise<Response>>;
    productUpdateResponse?: Response | Promise<Response>;
    salesUnitCreateResponse?: Response | Promise<Response>;
    salesUnitListResponses?: Array<Response | Promise<Response>>;
    tablePreferenceResponse?: Response | Promise<Response>;
  } = {}
): ProductTestFetchState {
  const catalogResponses = [...(options.catalogResponses ?? [])];
  const productListResponses = [...(options.productListResponses ?? [])];
  const salesUnitListResponses = [...(options.salesUnitListResponses ?? [])];
  const state: ProductTestFetchState = {
    requests: [],
    products: [product],
    salesUnits: []
  };
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    state.requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith('/products/list-projection') && method === 'GET') {
      return productListResponses.shift() ?? jsonResponse({
        data: state.products.map((row) => ({
          product: row,
          ...(row.productId === product.productId ? { latestCostVersion: costVersion, latestPriceVersion: priceVersion } : {})
        }))
      });
    }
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
        specification: String(body.specification ?? ''),
        productOwner: String(body.productOwner ?? ''),
        lifecycleStage: String(body.lifecycleStage ?? '准备上市'),
        productNote: String(body.productNote ?? ''),
        status: '启用'
      };
      state.products = [created, ...state.products];
      return jsonResponse({ data: created }, 201);
    }
    if (url.endsWith('/products/import-workbook') && method === 'POST') {
      if (options.importWorkbookResponse) {
        return options.importWorkbookResponse;
      }
      const body = init?.body
        ? (JSON.parse(String(init.body)) as {
            productPlan?: {
              productsToCreate?: Array<{ input?: Partial<typeof product>; source?: { sheet?: string; row?: number; field?: string } }>;
              productsToUpdate?: Array<{ productId?: string; input?: Partial<typeof product> }>;
              catalogOptionsToCreate?: unknown[];
              catalogOptionsToUpdate?: unknown[];
              skippedRows?: number;
            };
            financialPlan?: { costVersionsToCreate?: unknown[]; priceVersionsToCreate?: unknown[]; skippedRows?: number };
          })
        : {};
      if (body.productPlan?.productsToCreate?.some((row) => row.input?.productCode === 'DUPLICATE-CODE-01')) {
        return jsonResponse(
          {
            error: {
              code: 'PRODUCT_IMPORT_VALIDATION_FAILED',
              message: '产品资料 第 2 行 产品编码：产品编码已存在，请更换后再导入。',
              details: [
                { sheet: '产品资料', row: 2, field: '产品编码', reason: '产品编码已存在，请更换后再导入。' },
                { sheet: '价格体系', row: 4, field: '建议零售价', reason: '必须是有效金额。' }
              ]
            }
          },
          400
        );
      }
      if (body.productPlan?.productsToCreate?.some((row) => row.input?.productCode === 'SERVER-LIMIT-001')) {
        return jsonResponse(
          {
            error: {
              code: 'PRODUCT_IMPORT_TOO_LARGE',
              message: '单次产品导入最多支持 1000 行。'
            }
          },
          400
        );
      }
      const createdRows = body.productPlan?.productsToCreate ?? [];
      const createdProducts = createdRows.map((row, index) => ({
        ...product,
        ...row.input,
        productId: `P-MANUAL-${String(index + 1).padStart(3, '0')}`,
        productCode: String(row.input?.productCode ?? ''),
        productName: String(row.input?.productName ?? ''),
        brandName: String(row.input?.brandName ?? ''),
        category: String(row.input?.category ?? ''),
        specification: String(row.input?.specification ?? ''),
        productOwner: String(row.input?.productOwner ?? ''),
        lifecycleStage: String(row.input?.lifecycleStage ?? '准备上市'),
        productNote: String(row.input?.productNote ?? ''),
        status: '启用'
      }));
      state.products = [...createdProducts, ...state.products];
      return jsonResponse(
        {
          data: {
            counts: {
              catalogOptionsCreated: body.productPlan?.catalogOptionsToCreate?.length ?? 0,
              catalogOptionsUpdated: body.productPlan?.catalogOptionsToUpdate?.length ?? 0,
              productsCreated: createdRows.length,
              productsUpdated: body.productPlan?.productsToUpdate?.length ?? 0,
              costVersionsCreated: body.financialPlan?.costVersionsToCreate?.length ?? 0,
              priceVersionsCreated: body.financialPlan?.priceVersionsToCreate?.length ?? 0,
              skippedProductRows: body.productPlan?.skippedRows ?? 0,
              skippedFinancialRows: body.financialPlan?.skippedRows ?? 0
            }
          }
        },
        201
      );
    }
    const costVersionMatch = url.match(/\/products\/([^/]+)\/cost-versions$/);
    if (costVersionMatch) {
      const productId = decodeURIComponent(costVersionMatch[1] ?? '');
      if (method === 'POST') {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        return jsonResponse({ data: { id: `COST-${productId}`, versionNo: 'C2', status: '已生效', snapshot: body } }, 201);
      }
      return jsonResponse({ data: productId === product.productId ? (options.costVersions ?? [costVersion]) : [] });
    }
    const priceVersionMatch = url.match(/\/products\/([^/]+)\/price-versions$/);
    if (priceVersionMatch) {
      const productId = decodeURIComponent(priceVersionMatch[1] ?? '');
      if (method === 'POST') {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        return jsonResponse({ data: { id: `PRICE-${productId}`, versionNo: 'P2', status: '已生效', snapshot: body } }, 201);
      }
      return jsonResponse({ data: productId === product.productId ? (options.priceVersions ?? [priceVersion]) : [] });
    }
    if (url.endsWith(`/products/${product.productId}`) && method === 'PATCH') {
      const body = init?.body ? (JSON.parse(String(init.body)) as Partial<typeof product>) : {};
      const updated = { ...state.products[0], ...body };
      state.products = [updated, ...state.products.slice(1)];
      return options.productUpdateResponse ?? jsonResponse({ data: updated });
    }
    if (url.endsWith('/sales-units') && method === 'POST') {
      if (options.salesUnitCreateResponse) {
        return options.salesUnitCreateResponse;
      }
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
		        listingStatus: String(body.listingStatus ?? '停用'),
        status: String(body.status ?? '停用')
      };
      state.salesUnits = [created, ...state.salesUnits];
      return jsonResponse({ data: created }, 201);
    }
    const salesUnitMatch = url.match(/\/sales-units\/([^/?]+)$/);
    if (salesUnitMatch && method === 'PATCH') {
      const salesUnitId = decodeURIComponent(salesUnitMatch[1] ?? '');
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const index = state.salesUnits.findIndex((row) => String(row.salesUnitId ?? row.salesUnitCode) === salesUnitId);
      const updated = {
        ...(index >= 0 ? state.salesUnits[index] : { salesUnitId, salesUnitCode: salesUnitId }),
        ...body
      };
      if (index >= 0) {
        state.salesUnits = state.salesUnits.map((row, rowIndex) => (rowIndex === index ? updated : row));
      }
      return jsonResponse({ data: updated });
    }
    if (url.includes('/sales-units') && method === 'GET') {
      const queuedResponse = salesUnitListResponses.shift();
      if (queuedResponse) {
        return queuedResponse;
      }
      const productId = new URL(url).searchParams.get('productId');
      const rows = productId ? state.salesUnits.filter((row) => row.productId === productId) : state.salesUnits;
      return jsonResponse({ data: rows });
    }
    if (url.endsWith('/product-catalog/options')) {
      return catalogResponses.shift() ?? jsonResponse(productCatalogOptionsPayload());
    }
    if (url.includes('/table-preferences/')) {
      return options.tablePreferenceResponse ?? jsonResponse({ data: { source: 'code', tableKey: 'products-table', value: null } });
    }
    const detailProduct = state.products.find((row) => url.endsWith(`/products/${row.productId}`));
    if (detailProduct) {
      return jsonResponse({
        data: productDetailPayload(
          detailProduct,
          options.inventoryByWarehouse,
          options,
          state.salesUnits.filter((row) => row.productId === detailProduct.productId)
        )
      });
    }
    throw new Error(`Unexpected product test fetch: ${url}`);
  }) as typeof fetch;
  return state;
}

describe('ProductListPage price display modes', () => {
  beforeEach(() => {
    resetNotificationsForTests();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['product.view', 'product.field.view', 'product.create', 'product.edit', 'cost.edit', 'price.edit', 'salesUnit.view', 'export.excel']);
    writeExcelFileMocks.writeExcelFile.mockClear();
    writeExcelFileMocks.toFile.mockClear();
    installProductFetch();
  });

  it('keeps product list scrolling on the page rather than clipping the table body', () => {
    const pageRule = cssRule('.product-detail--product-list');

    expect(pageRule).toContain('display: flex');
    expect(pageRule).toContain('flex-direction: column');
    expect(pageRule).toContain('gap: var(--space-4)');
    expect(pageRule).toContain('min-height: calc(100dvh - var(--product-list-viewport-offset, 40px))');
    expect(cssRule('.product-detail__panel--product-list .ds-data-table')).not.toContain('overflow: hidden');
    expect(cssRule('.product-detail__panel--product-list .ds-table-shell')).not.toContain('overflow: hidden');
    expect(cssRule('.product-detail__panel--product-list .ds-table-wrap')).toContain(
      'max-height: var(--ds-table-max-height, calc(100dvh - var(--product-list-table-offset, 240px)))'
    );
  });

  it('delegates product maintenance navigation alignment to the Design System', () => {
    const source = readFileSync('src/features/product/ProductDetailPage.tsx', 'utf8');
    const navigationItemRule = cssRule('.ds-section-nav__item', 'src/design-system/styles.css');

    expect(source).toContain('<SectionNav');
    expect(source).not.toContain('product-detail__catalog-nav-item');
    expect(navigationItemRule).toContain('align-items: center');
    expect(navigationItemRule).toContain("grid-template-areas: 'label meta'");
  });

  it('keeps sales unit composition rows in separate product choice and quantity columns', () => {
    const componentRowRule = cssRule('.product-detail__component-row');
    const componentChoiceRule = cssRule('.product-detail__component-choice');
    const quantityStepperRule = cssRule('.sales-unit-form-controls__quantity-stepper', 'src/business-components/SalesUnitFormControls/styles.css');

    expect(componentRowRule).toContain('grid-template-columns: minmax(0, 1fr) minmax(120px, max-content)');
    expect(componentChoiceRule).toContain('display: inline-flex');
    expect(quantityStepperRule).toContain('width: 72px');
    expect(quantityStepperRule).not.toContain('grid-template-columns');
  });

  afterEach(() => {
    cleanup();
    readExcelFileMock.mockReset();
    writeExcelFileMocks.writeExcelFile.mockClear();
    writeExcelFileMocks.toFile.mockClear();
    setRuntimePermissions([]);
    setRuntimeUser(undefined);
    globalThis.fetch = originalFetch;
    window.history.pushState({}, '', '/');
  });

  it('keeps unavailable headers inert and recovers the product list through the shared retry lifecycle', async () => {
    const firstListResponse = deferred<Response>();
    const retryListResponse = deferred<Response>();
    installProductFetch({
      productListResponses: [firstListResponse.promise, retryListResponse.promise]
    });

    render(<ProductListPage />);

    expect(screen.getByRole('heading', { name: '产品中心' })).toBeInTheDocument();
    expect(screen.getByLabelText('产品资料加载中')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新增产品' })).not.toBeInTheDocument();

    await act(async () => {
      firstListResponse.resolve(jsonResponse({ error: { code: 'PRODUCTS_DOWN', message: '产品资料暂时不可用。' } }, 503));
    });

    expect(await screen.findByText('产品资料加载失败，请稍后重试。')).toBeInTheDocument();
    expect(screen.queryByText('PRODUCT_LIST_API_ERROR')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看错误编号' }));
    expect(screen.getByText('PRODUCT_LIST_API_ERROR')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新增产品' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(screen.getByLabelText('产品资料加载中')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新增产品' })).not.toBeInTheDocument();

    await act(async () => {
      retryListResponse.resolve(jsonResponse({ data: [{ product, latestCostVersion: costVersion, latestPriceVersion: priceVersion }] }));
    });

    expect(await screen.findByText('价格口径测试产品')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增产品' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看错误编号' })).not.toBeInTheDocument();
  });

  it('defaults the product list to online pricing and switches to offline pricing', async () => {
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '线上版' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('columnheader', { name: /^线上测算成本/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^线上建议零售价/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^预计成交价/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^总利润（建议零售价版）/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^总利润（预计成交价版）/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '供货价' })).not.toBeInTheDocument();
    expect(screen.getByText('¥42.30')).toBeInTheDocument();
    expect(screen.getByText('75.1%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '线下版' }));

    expect(screen.getByRole('button', { name: '线下版' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('columnheader', { name: /^出厂成本/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^建议线上零售价/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^供货价/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^总利润（线下版）/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '线上测算成本' })).not.toBeInTheDocument();
    expect(screen.getByText('¥35.30')).toBeInTheDocument();
    expect(screen.getByText('76.5%')).toBeInTheDocument();
  });

  it('summarizes the visible product range without turning maintenance rules into persistent copy', async () => {
    const state = installProductFetch();
    state.products = [
      product,
      {
        ...product,
        brandName: '',
        category: '',
        productCode: 'TB-MISSING-001',
        productId: 'P-MISSING-001',
        productName: '待补齐资料产品'
      }
    ];

    render(<ProductListPage />);

    const summary = await screen.findByRole('region', { name: '产品资料面板' });
    expect(summary).toHaveClass('ds-summary-panel');
    expect(summary).toHaveClass('ds-summary-panel--compact');
    expect(within(summary).getByText('当前范围产品')).toBeInTheDocument();
    expect(within(summary).getByText('2')).toBeInTheDocument();
    expect(within(summary).getByText('品牌数')).toBeInTheDocument();
    expect(within(summary).getByText('分类数')).toBeInTheDocument();
    expect(within(summary).getByText('基础资料待补齐')).toBeInTheDocument();
    expect(within(summary).getByText('1 个产品')).toBeInTheDocument();
    expect(within(summary).queryByText('编码、名称、品牌、分类或规格缺失或为“待补充”的产品；成本与价格体系分别维护。')).not.toBeInTheDocument();

    fireEvent.click(within(summary).getByRole('button', { name: '基础资料待补齐' }));
    expect(await screen.findByText('编码、名称、品牌、分类或规格缺失或为“待补充”的产品；成本与价格体系分别维护。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '打开表格搜索' }));
    fireEvent.change(screen.getByRole('textbox', { name: '表格关键词搜索' }), { target: { value: '价格口径' } });
    await waitFor(() => expect(within(summary).getByText('0 个产品')).toBeInTheDocument());
    expect(within(summary).getByText('当前范围产品').parentElement).toHaveTextContent('当前范围产品1');
  });

  it('opens a product row action menu and launches editing from its edit item', async () => {
    render(<ProductListPage />);

    const productCell = await screen.findByText('价格口径测试产品');
    fireEvent.click(productCell.closest('tr') as HTMLElement);

    const actionMenu = await screen.findByRole('menu', { name: '价格口径测试产品 操作选单' });
    expect(within(actionMenu).getByRole('menuitem', { name: '查看产品资料' })).toBeInTheDocument();
    expect(within(actionMenu).getByRole('menuitem', { name: '编辑产品资料' })).toBeEnabled();
    expect(within(actionMenu).getByRole('menuitem', { name: '归档产品资料' })).toBeInTheDocument();

    fireEvent.scroll(window);
    await waitFor(() => expect(screen.queryByRole('menu', { name: '价格口径测试产品 操作选单' })).not.toBeInTheDocument());

    fireEvent.click(productCell.closest('tr') as HTMLElement);
    const reopenedMenu = await screen.findByRole('menu', { name: '价格口径测试产品 操作选单' });
    fireEvent.click(within(reopenedMenu).getByRole('menuitem', { name: '编辑产品资料' }));

    expect(await screen.findByRole('dialog', { name: '编辑产品资料' })).toBeInTheDocument();
    expect(screen.queryByRole('menu', { name: '价格口径测试产品 操作选单' })).not.toBeInTheDocument();
  });

  it('loads list financials in one projection request and defers full product detail until it is opened', async () => {
    const state = installProductFetch();

    render(<ProductListPage />);

    expect(await screen.findByText('价格口径测试产品')).toBeInTheDocument();
    const detailRequests = () => state.requests.filter((request) => /\/products\/(?!list-projection$)[^/?]+$/.test(request.url));
    expect(state.requests.some((request) => request.url.endsWith('/products/list-projection'))).toBe(true);
    expect(detailRequests()).toHaveLength(0);

    fireEvent.click(screen.getByText('价格口径测试产品').closest('tr') as HTMLElement);
    fireEvent.click(await screen.findByRole('menuitem', { name: '查看产品资料' }));

    await waitFor(() => expect(detailRequests()).toHaveLength(1));
    expect(await screen.findByRole('dialog', { name: '价格口径测试产品' })).toBeInTheDocument();
  });

  it('shows the product list without waiting for catalog or sales-unit options', async () => {
    const delayedCatalog = deferred<Response>();
    const delayedSalesUnits = deferred<Response>();
    installProductFetch({
      catalogResponses: [delayedCatalog.promise],
      salesUnitListResponses: [delayedSalesUnits.promise]
    });

    render(<ProductListPage />);

    expect(await screen.findByText('价格口径测试产品')).toBeInTheDocument();
    expect(screen.queryByLabelText('产品资料加载中')).not.toBeInTheDocument();

    await act(async () => {
      delayedCatalog.resolve(jsonResponse(productCatalogOptionsPayload()));
      delayedSalesUnits.resolve(jsonResponse({ data: [] }));
    });
  });

  it('shows authoritative creation time before actions, defaults oldest-first, and then applies a saved preference', async () => {
    const preferenceResponse = deferred<Response>();
    const state = installProductFetch({ tablePreferenceResponse: preferenceResponse.promise });
    state.products = [
      {
        ...product,
        productId: 'P-NEWER',
        productCode: 'A-NEWER',
        productName: '较新产品',
        createdAt: '2026-07-12T00:00:00.000Z'
      },
      {
        ...product,
        productId: 'P-OLDER',
        productCode: 'Z-OLDER',
        productName: '较早产品',
        createdAt: '2026-07-10T16:05:45.000Z'
      }
    ];
    window.history.pushState({}, '', '/products');
    setRuntimeUser({
      id: 'U-PM-01',
      label: '产品经理',
      name: '蔡燕',
      permissions: ['product.view', 'product.field.view'],
      roleId: 'product_manager',
      source: 'real'
    });

    render(<ProductListPage />);

    await screen.findByText('较早产品');
    const createdAtHeader = document.querySelector('th[data-column-key="createdAt"]') as HTMLTableCellElement;
    expect(createdAtHeader).toHaveTextContent('添加时间');
    const table = createdAtHeader.closest('table') as HTMLTableElement;
    const columnKeys = Array.from(table.querySelectorAll('thead th[data-column-key]'), (header) => header.getAttribute('data-column-key'));
    const rowTexts = () => Array.from(table.querySelectorAll('tbody tr'), (row) => row.textContent ?? '');
    expect(columnKeys.at(-1)).toBe('createdAt');
    expect(columnKeys).not.toContain('action');
    expect(rowTexts()[0]).toContain('较早产品');
    expect(within(table).getByText('2026-07-11 00:05')).toBeInTheDocument();

    await act(async () => {
      preferenceResponse.resolve(
        jsonResponse({
          data: {
            source: 'personal',
            tableKey: '/products:productId:createdAt',
            value: { columnOrder: [], sorts: [{ field: 'createdAt', direction: 'desc' }] }
          }
        })
      );
    });

    await waitFor(() => expect(rowTexts()[0]).toContain('较新产品'));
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
    expect(within(drawer).getByRole('button', { name: '参数管理' })).toHaveClass('product-detail__catalog-management-button');
    expect(within(drawer).getByLabelText('产品编码')).toHaveValue('');
    expect(within(drawer).getByLabelText('产品名称')).toHaveValue('');
    expect(within(drawer).getByLabelText('品牌')).toHaveValue('');
    expect(within(drawer).getByLabelText('分类')).toHaveValue('');
    expect(within(drawer).queryByLabelText('产品')).not.toBeInTheDocument();
    expect(within(drawer).getByLabelText('规格')).toHaveValue('');
    expect(within(drawer).getByLabelText('生命周期')).toHaveValue('');

    fireEvent.change(within(drawer).getByLabelText('产品编码'), { target: { value: 'MANUAL-CODE-01' } });
    fireEvent.change(within(drawer).getByLabelText('产品名称'), { target: { value: '手工编码新品' } });
    fireEvent.change(within(drawer).getByLabelText('品牌'), { target: { value: '测试品牌' } });
    fireEvent.change(within(drawer).getByLabelText('分类'), { target: { value: '新输入分类' } });
    fireEvent.change(within(drawer).getByLabelText('规格'), { target: { value: '新输入规格' } });
    fireEvent.change(within(drawer).getByLabelText('生命周期'), { target: { value: '试销中' } });
    fireEvent.change(within(drawer).getByLabelText('核算备注'), { target: { value: '字典外新值应保存回显' } });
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
            specification: '新输入规格',
            lifecycleStage: '试销中'
          })
        })
      )
    );
    expect(await screen.findByText('MANUAL-CODE-01')).toBeInTheDocument();

    fireEvent.click(screen.getByText('MANUAL-CODE-01'));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看产品资料' }));
    const detailDrawer = await screen.findByRole('dialog', { name: '手工编码新品' });
    expect(within(detailDrawer).getByText('新输入分类')).toBeInTheDocument();
    expect(within(detailDrawer).getByText('新输入规格')).toBeInTheDocument();
  });

  it('suggests a product code from brand, category, product name and specification', async () => {
    installProductFetch();
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '新增产品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增产品' });

    expect(within(drawer).queryByRole('button', { name: /建议编码/ })).not.toBeInTheDocument();

    fireEvent.change(within(drawer).getByLabelText('产品名称'), { target: { value: '测试产品' } });
    fireEvent.change(within(drawer).getByLabelText('品牌'), { target: { value: '测试品牌' } });
    fireEvent.change(within(drawer).getByLabelText('分类'), { target: { value: '测试品类' } });
    fireEvent.change(within(drawer).getByLabelText('规格'), { target: { value: '标准规格' } });

    const suggestion = await within(drawer).findByRole('button', { name: '建议编码：TB-TC-CSCP-STD-001（点击填入）' });
    fireEvent.click(suggestion);

    expect(within(drawer).getByLabelText('产品编码')).toHaveValue('TB-TC-CSCP-STD-001');
    expect(within(drawer).queryByRole('button', { name: /建议编码/ })).not.toBeInTheDocument();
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
    fireEvent.change(within(drawer).getByLabelText('规格'), { target: { value: '标准规格' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '新增产品' }));

    await expectFloatingNotification('后端提示：产品编码已存在，请更换后再保存。');
  });

  it('imports cost and price rows for products created earlier in the same workbook', async () => {
    const state = installProductFetch();
    readExcelFileMock.mockResolvedValueOnce([
      {
        sheet: '产品资料',
        data: [
          [...productExportHeaders],
          ['NEW-CODE-01', '同表导入新品', '测试品牌', 'TB', '测试品类', 'TC', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '已上市', '']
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

    fireEvent.change(await screen.findByLabelText('上传产品资料 XLSX'), {
      target: { files: [new File(['workbook'], 'products.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await confirmProductImport();

    await waitFor(() =>
      expect(state.requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/products/import-workbook',
          body: expect.objectContaining({
            productPlan: expect.objectContaining({
              productsToCreate: [expect.objectContaining({ input: expect.objectContaining({ productCode: 'NEW-CODE-01', productName: '同表导入新品' }) })]
            }),
            financialPlan: expect.objectContaining({
              costVersionsToCreate: [expect.objectContaining({ productCode: 'NEW-CODE-01' })],
              priceVersionsToCreate: [expect.objectContaining({ productCode: 'NEW-CODE-01' })]
            })
          })
        })
      )
    );
    expect(state.requests.some((request) => request.method === 'POST' && request.url.endsWith('/cost-versions'))).toBe(false);
    expect(state.requests.some((request) => request.method === 'POST' && request.url.endsWith('/price-versions'))).toBe(false);
    await expectFloatingNotification('新增成本版本 1 条，新增价格版本 1 条。');
  });

  it('disables product import cancellation once the write request starts', async () => {
    const delayedImport = deferred<Response>();
    installProductFetch({ importWorkbookResponse: delayedImport.promise });
    readExcelFileMock.mockResolvedValueOnce([
      {
        sheet: '产品资料',
        data: [
          [...productExportHeaders],
          ['NEW-CODE-02', '取消禁用导入新品', '测试品牌', 'TB', '测试品类', 'TC', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '已上市', '']
        ]
      }
    ]);
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText('上传产品资料 XLSX'), {
      target: { files: [new File(['workbook'], 'products.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    const dialog = await screen.findByRole('dialog', { name: '确认导入产品资料' });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认导入' }));

    await waitFor(() => expect(within(dialog).getByRole('button', { name: '取消' })).toBeDisabled());

    await act(async () => {
      delayedImport.resolve(jsonResponse({ data: { counts: { productsCreated: 1 } } }));
      await delayedImport.promise;
    });
  });

  it('allows more than 1000 parsed workbook rows when the effective import operations stay within the backend limit', async () => {
    const state = installProductFetch();
    readExcelFileMock.mockResolvedValueOnce([
      {
        sheet: '产品资料',
        data: [
          [...productExportHeaders],
          ...Array.from({ length: 1000 }, (_, index) => [
            '',
            `跳过空编码产品 ${index + 1}`,
            '测试品牌',
            'TB',
            '测试品类',
            'TC',
            '标准规格',
            'STD',
            'U-PM-01 / 蔡燕',
            '已上市',
            ''
          ]),
          ['LIMIT-OK-001', '有效导入新品', '测试品牌', 'TB', '测试品类', 'TC', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '已上市', '']
        ]
      }
    ]);
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText('上传产品资料 XLSX'), {
      target: { files: [new File(['workbook'], 'products.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await confirmProductImport();

    await waitFor(() =>
      expect(state.requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/products/import-workbook',
          body: expect.objectContaining({
            productPlan: expect.objectContaining({
              productsToCreate: [expect.objectContaining({ input: expect.objectContaining({ productCode: 'LIMIT-OK-001' }) })],
              skippedRows: 1000
            })
          })
        })
      )
    );
    await expectFloatingNotification('新增 1 条，更新 0 条');
  });

  it('uses the backend limit copy when product update and financial import operations are above 1000', async () => {
    const state = installProductFetch();
    readExcelFileMock.mockResolvedValueOnce([
      {
        sheet: '产品资料',
        data: [
          [...productExportHeaders],
          [product.productCode, '有效更新产品', '测试品牌', 'TB', '测试品类', 'TC', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '已上市', '']
        ]
      },
      {
        sheet: '成本体系',
        data: [
          [...productCostExportHeaders],
          ...Array.from({ length: 500 }, (_, index) => [
            product.productCode,
            product.productName,
            '2026-07-01',
            35.3 + index / 100,
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            `批量成本 ${index + 1}`
          ])
        ]
      },
      {
        sheet: '价格体系',
        data: [
          [...productPriceExportHeaders],
          ...Array.from({ length: 500 }, (_, index) => [
            product.productCode,
            product.productName,
            '2026-07-01',
            42.3,
            200 + index / 100,
            0.88,
            '',
            '',
            '',
            35.3,
            200,
            '',
            150,
            '',
            '',
            `批量价格 ${index + 1}`
          ])
        ]
      }
    ]);
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText('上传产品资料 XLSX'), {
      target: { files: [new File(['workbook'], 'products.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });

    await expectFloatingNotification('导入失败：单次产品导入最多支持 1000 行。');
    expect(state.requests.some((request) => request.method === 'POST' && request.url.endsWith('/products/import-workbook'))).toBe(false);
  });

  it('shows the backend too-large copy when the workbook import API returns PRODUCT_IMPORT_TOO_LARGE', async () => {
    installProductFetch();
    readExcelFileMock.mockResolvedValueOnce([
      {
        sheet: '产品资料',
        data: [
          [...productExportHeaders],
          [
            'SERVER-LIMIT-001',
            '服务端限制新品',
            '测试品牌',
            'TB',
            '测试品类',
            'TC',
            '标准规格',
            'STD',
            'U-PM-01 / 蔡燕',
            '已上市',
            ''
          ]
        ]
      }
    ]);
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText('上传产品资料 XLSX'), {
      target: { files: [new File(['workbook'], 'products.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await confirmProductImport();

    await expectFloatingNotification('导入失败：单次产品导入最多支持 1000 行。');
  });

  it('shows product code errors from workbook imports', async () => {
    installProductFetch();
    readExcelFileMock.mockResolvedValueOnce([
      {
        sheet: '产品资料',
        data: [
          [...productExportHeaders],
          ['DUPLICATE-CODE-01', '重复编码导入新品', '测试品牌', 'TB', '测试品类', 'TC', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '已上市', '']
        ]
      }
    ]);
    render(<ProductListPage />);

    expect(await screen.findByRole('heading', { name: '产品中心' })).toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText('上传产品资料 XLSX'), {
      target: { files: [new File(['workbook'], 'products.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await confirmProductImport();

    await expectFloatingNotification('导入失败：产品资料 第 2 行 产品编码：产品编码已存在，请更换后再导入。');
    expect(await screen.findByText('价格体系 第 4 行 建议零售价：必须是有效金额。')).toBeInTheDocument();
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
      specification: '组合规格'
    });
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关联货品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增货品' });
    await waitFor(() => expect(within(drawer).getByRole('combobox', { name: '维护负责人' })).toHaveTextContent('U-ECM-01 / 陈君权'));

    fireEvent.change(within(drawer).getByLabelText('货品名称'), { target: { value: '双产品组合商品' } });
    const primaryProduct = within(drawer).getByRole('checkbox', { name: /价格口径测试产品.*TB-TC-PRICE-001/i });
    expect(primaryProduct).toBeChecked();
    const primaryRow = primaryProduct.closest('.product-detail__component-row') as HTMLElement;
    expect(within(primaryRow).getByRole('spinbutton', { name: '件数' })).toHaveAttribute('step', '1');
    expect(within(primaryRow).queryByRole('button', { name: '减少件数' })).not.toBeInTheDocument();
    expect(within(primaryRow).queryByRole('button', { name: '增加件数' })).not.toBeInTheDocument();
    fireEvent.change(within(primaryRow).getByRole('spinbutton', { name: '件数' }), { target: { value: '2' } });
    const secondaryProduct = within(drawer).getByRole('checkbox', { name: /组合配方第二产品.*TB-TC-COMBO-002/i });
    fireEvent.click(secondaryProduct);
    const secondaryRow = secondaryProduct.closest('.product-detail__component-row') as HTMLElement;
    fireEvent.change(within(secondaryRow).getByRole('spinbutton', { name: '件数' }), { target: { value: '3' } });
    await waitFor(() => expect(within(drawer).getByLabelText('货品名称')).toHaveValue('双产品组合商品'));
    fireEvent.click(within(drawer).getByRole('button', { name: '新增货品' }));

    await waitFor(() =>
      expect(state.requests).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          url: 'http://127.0.0.1:8787/api/sales-units',
          body: expect.objectContaining({
            productId: product.productId,
            name: '双产品组合商品',
            owner: 'U-ECM-01',
            listingStatus: '停用',
            status: '停用',
            components: [
              expect.objectContaining({ productId: product.productId, quantity: 2 }),
              expect.objectContaining({ productId: 'P-COMBO-002', quantity: 3 })
            ]
          })
        })
      )
    );
    const createRequest = state.requests.find((request) => request.method === 'POST' && request.url.endsWith('/sales-units'));
    expect(createRequest?.body).not.toHaveProperty('externalCodes');
  });

  it('preserves sales-unit name and composition edits made before the catalog refresh finishes', async () => {
    const delayedCatalog = deferred<Response>();
    const state = installProductFetch({ catalogResponses: [delayedCatalog.promise] });
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    await waitFor(() => expect(state.requests.filter((request) => request.url.endsWith('/product-catalog/options'))).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '关联货品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增货品' });
    fireEvent.change(within(drawer).getByLabelText('货品名称'), { target: { value: '目录加载前输入货品' } });
    const primaryProduct = within(drawer).getByRole('checkbox', { name: /价格口径测试产品.*TB-TC-PRICE-001/i });
    const primaryRow = primaryProduct.closest('.product-detail__component-row') as HTMLElement;
    fireEvent.change(within(primaryRow).getByRole('spinbutton', { name: '件数' }), { target: { value: '2' } });

    await act(async () => {
      delayedCatalog.resolve(jsonResponse(productCatalogOptionsPayload()));
      await delayedCatalog.promise;
    });

    expect(within(drawer).getByLabelText('货品名称')).toHaveValue('目录加载前输入货品');
    expect(within(primaryRow).getByRole('spinbutton', { name: '件数' })).toHaveValue(2);
  });

  it('locks the product-detail sales-unit drawer while a create request is pending', async () => {
    const delayedCreate = deferred<Response>();
    const state = installProductFetch({ salesUnitCreateResponse: delayedCreate.promise });
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    await waitFor(() =>
      expect(state.requests.filter((request) => request.url.endsWith('/product-catalog/options'))).toHaveLength(1)
    );
    fireEvent.click(screen.getByRole('button', { name: '关联货品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增货品' });
    fireEvent.change(within(drawer).getByRole('textbox', { name: '货品名称' }), { target: { value: '待处理货品' } });
    await waitFor(() => expect(within(drawer).getByRole('textbox', { name: '货品名称' })).toHaveValue('待处理货品'));

    fireEvent.click(within(drawer).getByRole('button', { name: '新增货品' }));
    fireEvent.click(within(drawer).getByRole('button', { name: '新增货品' }));

    await waitFor(() => expect(state.requests.filter((request) => request.method === 'POST' && request.url.endsWith('/sales-units'))).toHaveLength(1));
    expect(within(drawer).getByRole('button', { name: '新增货品' })).toBeDisabled();
    expect(within(drawer).getByRole('button', { name: '取消' })).toBeDisabled();
    expect(within(drawer).getByRole('button', { name: '关闭' })).toBeDisabled();

    await act(async () => {
      delayedCreate.resolve(jsonResponse({ data: { salesUnitId: 'SU-PENDING-001', salesUnitCode: 'SU-PENDING-001' } }, 201));
      await delayedCreate.promise;
    });

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '新增货品' })).not.toBeInTheDocument());
  });

  it('requires at least one checked product composition before creating a sales unit', async () => {
    const state = installProductFetch();
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关联货品' }));
    const drawer = await screen.findByRole('dialog', { name: '新增货品' });

    fireEvent.change(within(drawer).getByLabelText('货品名称'), { target: { value: '错误组合商品' } });
    const primaryProduct = within(drawer).getByRole('checkbox', { name: /价格口径测试产品.*TB-TC-PRICE-001/i });
    fireEvent.click(primaryProduct);
    await waitFor(() => expect(primaryProduct).not.toBeChecked());
    fireEvent.click(within(drawer).getByRole('button', { name: '新增货品' }));

    await expectFloatingNotification('至少选择一个组成产品。');
    expect(state.requests.some((request) => request.method === 'POST' && request.url.endsWith('/sales-units'))).toBe(false);
  });

  it('keeps archived rows visually archived while sales status remains limited to enabled or disabled', async () => {
    const state = installProductFetch();
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    state.salesUnits.push({
      salesUnitId: 'SU-ARCHIVED-001',
      salesUnitCode: 'SU-ARCHIVED-001',
      name: '已归档商品',
      productId: product.productId,
      owner: 'U-ECM-01 / 陈君权',
      componentsSummary: '价格口径测试产品 × 1',
      externalCodes: '',
      listingStatus: '已上架',
      status: '已归档',
      qty30d: 0,
      netSales30d: 0,
      grossProfit30d: 0
    });
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /关联货品/ }));

    const archivedCell = await screen.findByText('已归档商品');
    const archivedRow = archivedCell.closest('tr') as HTMLElement;
    expect(archivedRow).toHaveAttribute('data-status', 'archived');
    expect(within(archivedRow).getByText('停用')).toBeInTheDocument();

    fireEvent.click(archivedRow);
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    const archivedDrawer = await screen.findByRole('dialog', { name: '已归档商品' });
    expect(within(archivedDrawer).getByTestId('status-badge')).toHaveTextContent('停用');
    const salesStatusSelect = within(archivedDrawer).getByLabelText('销售状态');
    expect(salesStatusSelect).toHaveValue('停用');
    openSelect(salesStatusSelect);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['启用', '停用']);
  });

  it('marks legacy disabled sales units as warning even when their listing status is still listed', async () => {
    const state = installProductFetch();
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    state.salesUnits.push({
      salesUnitId: 'SU-LEGACY-DISABLED',
      salesUnitCode: 'SU-LEGACY-DISABLED',
      name: '存量停用商品',
      productId: product.productId,
      owner: 'U-ECM-01 / 陈君权',
      componentsSummary: '价格口径测试产品 × 1',
      externalCodes: '',
      listingStatus: '已上架',
      status: '停用',
      qty30d: 0,
      netSales30d: 0,
      grossProfit30d: 0
    });
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /关联货品/ }));

    const disabledCell = await screen.findByText('存量停用商品');
    const disabledRow = disabledCell.closest('tr');
    expect(disabledRow).toHaveAttribute('data-status', 'warning');
    expect(within(disabledRow as HTMLElement).getByText('停用')).toBeInTheDocument();

    fireEvent.click(disabledRow as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    const detailDrawer = await screen.findByRole('dialog', { name: '存量停用商品' });
    expect(within(detailDrawer).getAllByTestId('status-badge').some((badge) => badge.textContent?.includes('停用'))).toBe(true);
    expect(within(detailDrawer).getByRole('checkbox', { name: /价格口径测试产品.*TB-TC-PRICE-001/i })).toBeChecked();

    fireEvent.change(within(detailDrawer).getByLabelText('货品名称'), { target: { value: '存量停用商品已改名' } });
    fireEvent.click(within(detailDrawer).getByRole('button', { name: '保存货品' }));

    await waitFor(() =>
      expect(state.requests).toContainEqual(
        expect.objectContaining({
          method: 'PATCH',
          url: 'http://127.0.0.1:8787/api/sales-units/SU-LEGACY-DISABLED',
          body: expect.objectContaining({ name: '存量停用商品已改名' })
        })
      )
    );
    const patchRequest = state.requests.find((request) => request.method === 'PATCH' && request.url.endsWith('/sales-units/SU-LEGACY-DISABLED'));
    expect(patchRequest?.body).not.toHaveProperty('listingStatus');
    expect(patchRequest?.body).not.toHaveProperty('status');
    expect(patchRequest?.body).not.toHaveProperty('externalCodes');
    expect(patchRequest?.body).toMatchObject({ components: [expect.objectContaining({ productId: product.productId, quantity: 1 })] });
  });

  it('marks legacy paused sales units as disabled even when their stored status is enabled', async () => {
    const state = installProductFetch();
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    state.salesUnits.push({
      salesUnitId: 'SU-LEGACY-PAUSED',
      salesUnitCode: 'SU-LEGACY-PAUSED',
      name: '存量暂停商品',
      productId: product.productId,
      owner: 'U-ECM-01 / 陈君权',
      componentsSummary: '价格口径测试产品 × 1',
      externalCodes: '',
      listingStatus: '暂停销售',
      status: '启用',
      qty30d: 0,
      netSales30d: 0,
      grossProfit30d: 0
    });
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /关联货品/ }));

    const pausedCell = await screen.findByText('存量暂停商品');
    const pausedRow = pausedCell.closest('tr');
    expect(pausedRow).toHaveAttribute('data-status', 'warning');
    expect(within(pausedRow as HTMLElement).getByText('停用')).toBeInTheDocument();

    fireEvent.click(pausedRow as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    const detailDrawer = await screen.findByRole('dialog', { name: '存量暂停商品' });
    expect(within(detailDrawer).getAllByTestId('status-badge').some((badge) => badge.textContent?.includes('停用'))).toBe(true);
    expect(within(detailDrawer).getByLabelText('销售状态')).toHaveValue('停用');
  });

  it('does not rewrite legacy disabled inline sales unit status from the product list drawer', async () => {
    const state = installProductFetch();
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    state.salesUnits.push({
      salesUnitId: 'SU-INLINE-LEGACY-DISABLED',
      salesUnitCode: 'SU-INLINE-LEGACY-DISABLED',
      name: '行内存量停用商品',
      productId: product.productId,
      owner: 'U-ECM-01 / 陈君权',
      componentsSummary: '价格口径测试产品 × 1',
      externalCodes: '',
      listingStatus: '已上架',
      status: '停用',
      qty30d: 0,
      netSales30d: 0,
      grossProfit30d: 0
    });
    render(<ProductListPage />);

    const productCell = await screen.findByText('价格口径测试产品');
    fireEvent.click(productCell.closest('tr') as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: '查看产品资料' }));
    const productDrawer = await screen.findByRole('dialog', { name: '价格口径测试产品' });
    fireEvent.click(within(productDrawer).getByRole('button', { name: '关联货品' }));

    const skuListDrawer = await screen.findByRole('dialog', { name: '产品资料关联货品' });
    const disabledCell = await within(skuListDrawer).findByText('行内存量停用商品');
    const disabledRow = disabledCell.closest('tr') as HTMLElement;
    expect(disabledRow).toHaveAttribute('data-status', 'warning');
    expect(within(disabledRow).getByText('停用')).toBeInTheDocument();

    fireEvent.click(disabledRow);
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    const editDrawer = await screen.findByRole('dialog', { name: '编辑货品' });
    expect(within(editDrawer).getByLabelText('销售状态')).toHaveValue('停用');
    expect(within(editDrawer).getByRole('checkbox', { name: /价格口径测试产品.*TB-TC-PRICE-001/i })).toBeChecked();
    fireEvent.change(within(editDrawer).getByLabelText('货品名称'), { target: { value: '行内存量停用商品已改名' } });
    fireEvent.click(within(editDrawer).getByRole('button', { name: '保存货品' }));

    await waitFor(() =>
      expect(state.requests).toContainEqual(
        expect.objectContaining({
          method: 'PATCH',
          url: 'http://127.0.0.1:8787/api/sales-units/SU-INLINE-LEGACY-DISABLED',
          body: expect.objectContaining({ name: '行内存量停用商品已改名' })
        })
      )
    );
    const patchRequest = state.requests.find((request) => request.method === 'PATCH' && request.url.endsWith('/sales-units/SU-INLINE-LEGACY-DISABLED'));
    expect(patchRequest?.body).not.toHaveProperty('listingStatus');
    expect(patchRequest?.body).not.toHaveProperty('status');
    expect(patchRequest?.body).not.toHaveProperty('externalCodes');
    expect(patchRequest?.body).toMatchObject({ components: [expect.objectContaining({ productId: product.productId, quantity: 1 })] });
  });

  it('normalizes legacy pending sales status to enabled in the inline sales unit edit drawer', async () => {
    const state = installProductFetch();
    setRuntimePermissions(['product.view', 'product.field.view', 'salesUnit.view', 'salesUnit.edit']);
    state.salesUnits.push({
      salesUnitId: 'SU-PENDING-LISTING',
      salesUnitCode: 'SU-PENDING-LISTING',
      name: '待发布商品',
      productId: product.productId,
      owner: 'U-ECM-01 / 陈君权',
      componentsSummary: '价格口径测试产品 × 1',
      externalCodes: '',
      listingStatus: '待发布',
      status: '启用',
      qty30d: 0,
      netSales30d: 0,
      grossProfit30d: 0
    });
    render(<ProductListPage />);

    const productCell = await screen.findByText('价格口径测试产品');
    fireEvent.click(productCell.closest('tr') as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: '查看产品资料' }));
    const productDrawer = await screen.findByRole('dialog', { name: '价格口径测试产品' });
    fireEvent.click(within(productDrawer).getByRole('button', { name: '关联货品' }));

    const skuListDrawer = await screen.findByRole('dialog', { name: '产品资料关联货品' });
    const pendingCell = await within(skuListDrawer).findByText('待发布商品');
    const pendingRow = pendingCell.closest('tr') as HTMLElement;
    expect(within(pendingRow).getByText('启用')).toBeInTheDocument();

    fireEvent.click(pendingRow);
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    const editDrawer = await screen.findByRole('dialog', { name: '编辑货品' });
    const salesStatusSelect = within(editDrawer).getByLabelText('销售状态');
    expect(salesStatusSelect).toHaveValue('启用');
    openSelect(salesStatusSelect);
    expect(screen.getByRole('option', { name: '启用' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '停用' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '待发布' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '已上架' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '暂停销售' })).not.toBeInTheDocument();
    fireEvent.keyDown(salesStatusSelect, { key: 'Escape' });
  });

  it('keeps the detail maintenance drawer as an edit-only surface for the current product', async () => {
    const state = installProductFetch();
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    expect(screen.queryByText('产品维护状态')).not.toBeInTheDocument();
    expect(screen.queryByText('未接入')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '编辑资料' }));
    let drawer = await screen.findByRole('dialog', { name: '产品资料' });
    await waitFor(() => expect(state.requests.filter((request) => request.url.endsWith('/product-catalog/options'))).toHaveLength(1));
    const productCodeInput = within(drawer).getByLabelText('产品编码');

    expect(productCodeInput).toHaveValue('TB-TC-PRICE-001');
    expect(productCodeInput).toHaveAttribute('readonly');
    expect(within(drawer).getByRole('button', { name: '保存产品资料' })).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: '新建产品' })).not.toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '产品资料' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '编辑资料' }));
    drawer = await screen.findByRole('dialog', { name: '产品资料' });
    await waitFor(() => expect(state.requests.filter((request) => request.url.endsWith('/product-catalog/options'))).toHaveLength(1));

    fireEvent.change(within(drawer).getByLabelText('货品名称'), { target: { value: '保存后产品名' } });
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

  it('keeps canonical product saves single-flight and exposes the shared loading state', async () => {
    const pendingUpdate = deferred<Response>();
    const state = installProductFetch({ productUpdateResponse: pendingUpdate.promise });
    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '编辑资料' }));
    const drawer = await screen.findByRole('dialog', { name: '产品资料' });
    await waitFor(() => {
      expect(state.requests.filter((request) => request.url.endsWith('/product-catalog/options'))).toHaveLength(1);
    });
    const catalogRequestCountBeforeSave = state.requests.filter((request) => request.url.endsWith('/product-catalog/options')).length;

    const saveButton = within(drawer).getByRole('button', { name: '保存产品资料' });
    fireEvent.click(saveButton);
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(state.requests.filter((request) => request.method === 'PATCH' && request.url.endsWith(`/products/${product.productId}`))).toHaveLength(1);
      expect(within(drawer).getByRole('button', { name: '保存产品资料' })).toHaveAttribute('aria-busy', 'true');
      expect(within(drawer).getByRole('button', { name: '取消' })).toBeDisabled();
    });

    await act(async () => {
      pendingUpdate.resolve(jsonResponse({ data: product }));
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '产品资料' })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(state.requests.filter((request) => request.method === 'GET' && request.url.endsWith(`/products/${product.productId}`))).toHaveLength(2);
    });
    await waitFor(() => {
      expect(state.requests.filter((request) => request.url.endsWith('/product-catalog/options')).length).toBeGreaterThan(catalogRequestCountBeforeSave);
    });
    expect(screen.getByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
  });

  it('shows an inventory permission state instead of hiding inventory by role', async () => {
    window.history.pushState({}, '', `/products/${product.productId}?tab=inventory`);
    setRuntimePermissions(['product.view']);
    installProductFetch();

    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByText('无权限查看')).toBeInTheDocument();
    expect(screen.getByText('如需使用，请联系系统管理员调整角色权限。')).toBeInTheDocument();
  });

  it('does not fetch or present empty sales-unit data when salesUnit.view is missing', async () => {
    window.history.pushState({}, '', `/products/${product.productId}?tab=sales-units`);
    setRuntimePermissions(['product.view']);
    const state = installProductFetch();

    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByText('无权限查看')).toBeInTheDocument();
    expect(screen.getByText('如需使用，请联系系统管理员调整角色权限。')).toBeInTheDocument();
    expect(state.requests.some((request) => request.url.includes('/sales-units?productId='))).toBe(false);
  });

  it('loads product detail from the consolidated endpoint without duplicate version or sales-unit reads', async () => {
    window.history.pushState({}, '', `/products/${product.productId}`);
    setRuntimePermissions(['product.view', 'salesUnit.view', 'cost.field.view', 'price.field.view']);
    const state = installProductFetch();

    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    expect(state.requests.filter((request) => request.url.endsWith(`/products/${product.productId}`))).toHaveLength(1);
    expect(state.requests.some((request) => request.url.endsWith(`/products/${product.productId}/cost-versions`))).toBe(false);
    expect(state.requests.some((request) => request.url.endsWith(`/products/${product.productId}/price-versions`))).toBe(false);
    expect(state.requests.some((request) => request.url.includes(`/sales-units?productId=${product.productId}`))).toBe(false);
  });

  it('keeps internal product and version identifiers in the closed traceability disclosure', async () => {
    window.history.pushState({}, '', `/products/${product.productId}`);
    setRuntimePermissions(['product.view', 'cost.field.view', 'price.field.view']);
    installProductFetch();

    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('heading', { name: '价格口径测试产品' })).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: '产品资料' });
    expect(summary).toHaveClass('ds-summary-panel');
    expect(within(summary).getByText('产品名称')).toBeInTheDocument();
    expect(within(summary).getByRole('heading', { name: '产品属性' })).toBeInTheDocument();
    expect(within(summary).getByText('维护负责人')).toBeInTheDocument();
    expect(within(summary).getByText('产品编码')).toBeInTheDocument();
    expect(within(summary).getByText('是否可售')).toBeInTheDocument();
    expect(screen.queryByText(product.productId)).not.toBeInTheDocument();
    const traceability = screen.getByRole('button', { name: '追溯信息' });
    fireEvent.click(traceability);
    expect(screen.getByText(product.productId)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /测算成本/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'C1' }));
    const versionDrawer = await screen.findByRole('dialog', { name: '成本版本 C1' });
    expect(within(versionDrawer).getByText(product.productCode)).toBeInTheDocument();
    expect(within(versionDrawer).queryByText(costVersion.id)).not.toBeInTheDocument();
    fireEvent.click(within(versionDrawer).getByRole('button', { name: '追溯信息' }));
    expect(within(versionDrawer).getByText(costVersion.id)).toBeInTheDocument();
  });

  it('shows a real empty state when inventory permission exists but the backend has no rows', async () => {
    window.history.pushState({}, '', `/products/${product.productId}?tab=inventory`);
    setRuntimePermissions(['product.view', 'inventory.view']);
    installProductFetch();

    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByText('暂无库存数据')).toBeInTheDocument();
    expect(screen.queryByText('无权限查看')).not.toBeInTheDocument();
  });

  it('exports a real product-detail workbook without implying unavailable month-close data', async () => {
    window.history.pushState({}, '', `/products/${product.productId}`);
    setRuntimePermissions(['product.view', 'inventory.view', 'export.excel']);
    installProductFetch({
      inventoryByWarehouse: [
        {
          warehouseId: 'WH-REAL-01',
          warehouseName: '真实仓库',
          productId: product.productId,
          productCode: product.productCode,
          productName: product.productName,
          pieceQuantity: 18,
          status: '正常'
        }
      ]
    });

    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByText('18 件')).toBeInTheDocument();
    expect(screen.queryByText(/当前还没有可显示的月结状态/)).not.toBeInTheDocument();
    expect(screen.queryByText('18 箱')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '导出' }));

    await waitFor(() => expect(writeExcelFileMocks.writeExcelFile).toHaveBeenCalled());
    expect(writeExcelFileMocks.toFile).toHaveBeenCalledWith(expect.stringContaining(product.productCode));
  });

  it('uses product.edit as the real lifecycle maintenance permission', async () => {
    window.history.pushState({}, '', `/products/${product.productId}`);
    setRuntimePermissions(['product.view', 'product.edit']);
    installProductFetch();

    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByRole('button', { name: '生命周期变更' })).toBeInTheDocument();
  });

  it('shows an actionable empty state when a product has no cost version', async () => {
    window.history.pushState({}, '', `/products/${product.productId}?tab=cost`);
    setRuntimePermissions(['product.view', 'cost.edit']);
    installProductFetch({ costVersions: [] });

    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByText('暂无成本版本')).toBeInTheDocument();
    expect(screen.getByText('先新增成本版本，才能查看成本快照和版本历史。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增成本版本' })).toBeInTheDocument();
  });

  it('shows an actionable empty state when a product has no price version', async () => {
    window.history.pushState({}, '', `/products/${product.productId}?tab=price`);
    setRuntimePermissions(['product.view', 'price.edit']);
    installProductFetch({ priceVersions: [] });

    render(<ProductDetailPage productId={product.productId} />);

    expect(await screen.findByText('暂无价格版本')).toBeInTheDocument();
    expect(screen.getByText('先新增价格版本，才能查看价格体系和版本历史。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增价格版本' })).toBeInTheDocument();
  });

  it('exports the price system through a real workbook download', async () => {
    window.history.pushState({}, '', `/products/${product.productId}?tab=price`);
    setRuntimePermissions(['product.view', 'product.field.view', 'export.excel']);
    const state = installProductFetch();

    render(<ProductDetailPage productId={product.productId} />);

    expect((await screen.findAllByText('标准售价')).length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(state.requests.some((request) => request.url.endsWith('/product-catalog/options'))).toBe(true)
    );
    expect(screen.getAllByText('供货价').length).toBeGreaterThan(0);
    expect(screen.getAllByText('最低允许价').length).toBeGreaterThan(0);
    expect(screen.queryByText('集采价格')).not.toBeInTheDocument();
    expect(screen.queryByText('一件代发价格')).not.toBeInTheDocument();
    expect(screen.queryByText('活动价格')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '导出价格体系' }));

    await waitFor(() => expect(writeExcelFileMocks.writeExcelFile).toHaveBeenCalled());
    expect(writeExcelFileMocks.toFile).toHaveBeenCalledWith(expect.stringContaining('price_system'));
  });
});
