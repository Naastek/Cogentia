import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../client';
import { clearApiAuthToken, exitAuthenticatedUserSwitch, getStoredAuthToken, login, logout, setApiAuthToken } from '../services/auth';
import {
  createProductCatalogOption,
  deleteProduct,
  deleteProductCatalogOption,
  listSalesUnitWarehouseCodeMappings,
  deleteSalesUnit,
  listProductCatalogOptions,
  listGoods,
  listProducts,
  importProductWorkbookPlan,
  updateSalesUnit,
  withProductDetailDefaults
} from '../services/products';
import { createPlatformShopAlias, createWarehouseShopMapping, deletePlatformShop, deletePlatformShopAlias, deleteWarehouseShopMapping, getPlatformShopDeletionCheck, listPlatformShopAliases, listPlatformShops, listWarehouseShopFieldValues, listWarehouseShopMappings, saveWarehouseShopFieldMappings, updatePlatformShop } from '../services/platformShops';
import { createAccountUser, deleteAccountUser, filterOwnerOptionsByRole, listAccountUsers } from '../services/users';
import {
  archiveWarehouse,
  archiveFactory,
  confirmFactoryInventorySnapshot,
  confirmInventorySnapshot,
  createFactory,
  createWarehouse,
  listFactories,
  listFactoryInventorySnapshots,
  listInventorySnapshots,
  listWarehouseProducts,
  listWarehouses,
  previewInventorySnapshot,
  previewFactoryInventorySnapshot,
  updateFactory,
  updateWarehouse
} from '../services/inventory';
import {
  confirmOutboundImport,
  getOutboundImportBatch,
  listOutboundDashboardFilters,
  listOutboundDashboardLines,
  listOutboundDashboardProduct,
  listOutboundDashboardShopSku,
  listOutboundDashboardSku,
  previewOutboundImport,
  recheckOutboundImport
} from '../services/outbound';
import { listAuditLogs, listLoginRecordActions, listLoginRecords } from '../services/audit';
import type { ProductRecord } from '../services/products';
import {
  deleteTablePreference,
  getTablePreference,
  saveSystemTablePreference,
  saveTablePreference
} from '../services/tablePreferences';

type FetchCall = Parameters<typeof fetch>;
type FetchHandler = (input: FetchCall[0], init?: FetchCall[1]) => Response | Promise<Response>;

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function installFetch(handler: FetchHandler) {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input, init) => {
    calls.push([input, init]);
    return handler(input, init);
  }) as typeof fetch;
  return calls;
}

function installFetchQueue(responses: Response[]) {
  return installFetch(() => {
    const response = responses.shift();
    if (!response) {
      throw new Error('No queued response for fetch call');
    }
    return response;
  });
}

describe('API services', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  });

  afterEach(() => {
    clearApiAuthToken();
    globalThis.fetch = originalFetch;
  });

  it('loads and writes resolved table preferences through the account-backed endpoints', async () => {
    const personalValue = {
      columnOrder: ['status', 'name', 'action'],
      pinnedColumns: ['status'],
      sorts: [
        { field: 'status', direction: 'desc' as const },
        { field: 'name', direction: 'asc' as const }
      ]
    };
    const systemValue = {
      columnOrder: ['name', 'status', 'action'],
      pinnedColumns: [],
      sorts: [{ field: 'name', direction: 'asc' as const }]
    };
    const calls = installFetchQueue([
      jsonResponse({ data: { tableKey: '/quotes:id:name,status,action', source: 'personal', value: personalValue } }),
      jsonResponse({ data: { tableKey: '/quotes:id:name,status,action', source: 'personal', value: personalValue } }),
      jsonResponse({ data: { tableKey: '/quotes:id:name,status,action', source: 'system', value: systemValue } }),
      jsonResponse({ data: { tableKey: '/quotes:id:name,status,action', source: 'system', value: systemValue } })
    ]);

    await expect(getTablePreference('/quotes:id:name,status,action')).resolves.toMatchObject({ data: { source: 'personal', value: personalValue } });
    await expect(saveTablePreference('/quotes:id:name,status,action', personalValue)).resolves.toMatchObject({ data: { source: 'personal', value: personalValue } });
    await expect(deleteTablePreference('/quotes:id:name,status,action')).resolves.toMatchObject({ data: { source: 'system', value: systemValue } });
    await expect(saveSystemTablePreference('/quotes:id:name,status,action', systemValue)).resolves.toMatchObject({ data: { source: 'system', value: systemValue } });

    const encodedKey = '%2Fquotes%3Aid%3Aname%2Cstatus%2Caction';
    expect(calls).toEqual([
      [`http://127.0.0.1:8787/api/table-preferences/${encodedKey}`, expect.objectContaining({ method: 'GET' })],
      [
        `http://127.0.0.1:8787/api/table-preferences/${encodedKey}`,
        expect.objectContaining({ body: JSON.stringify(personalValue), method: 'PUT' })
      ],
      [`http://127.0.0.1:8787/api/table-preferences/${encodedKey}`, expect.objectContaining({ method: 'DELETE' })],
      [
        `http://127.0.0.1:8787/api/table-preferences/${encodedKey}/system`,
        expect.objectContaining({ body: JSON.stringify(systemValue), method: 'PUT' })
      ]
    ]);
  });

  it('calls product endpoints through the normalized API envelope', async () => {
    const calls = installFetch(() => jsonResponse({ data: [{ productCode: 'TB-TC-TS-001' }], meta: { total: 1 } }));

    const products = await listProducts();

    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/products', expect.objectContaining({ method: 'GET' })]);
    expect(products.data[0]?.productCode).toBe('TB-TC-TS-001');
  });

  it('calls the canonical goods endpoint through the normalized API envelope', async () => {
    const calls = installFetch(() => jsonResponse({ data: [{ salesUnitId: 'HP-001', name: '测试货品' }], meta: { total: 1 } }));

    const goods = await listGoods();

    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/goods', expect.objectContaining({ method: 'GET' })]);
    expect(goods.data[0]?.salesUnitId).toBe('HP-001');
  });

  it('derives product inventory totals from real warehouse rows without inventing month-close or trend data', () => {
    const detail = withProductDetailDefaults({
      product: {
        productId: 'P-REAL-01',
        productCode: 'REAL-01',
        productName: '真实库存产品',
        brandName: '测试品牌',
        specification: '标准规格',
        category: '测试品类',
        unit: '件',
        lifecycleStage: '已上市',
        productOwner: 'U-PM-01 / 蔡燕',
        isSellable: true,
        isStockManaged: true,
        isCostRequired: true,
        productNote: '',
        status: '启用'
      },
      inventoryByWarehouse: [
        {
          warehouseId: 'WH-01',
          warehouseName: '一号仓',
          productId: 'P-REAL-01',
          productCode: 'REAL-01',
          productName: '真实库存产品',
          pieceQuantity: 12,
          status: '正常'
        },
        {
          warehouseId: 'WH-02',
          warehouseName: '二号仓',
          productId: 'P-REAL-01',
          productCode: 'REAL-01',
          productName: '真实库存产品',
          pieceQuantity: 8,
          status: '库存预警'
        }
      ]
    });

    expect(detail.kpi.totalStock).toBe(20);
    expect(detail.kpi.stockWarning).toBe(true);
    expect(detail.monthClose).toBeUndefined();
    expect(detail.salesTrend).toBeUndefined();
    expect(detail.profitSteps).toBeUndefined();
    expect(detail.auditLog).toBeUndefined();
  });

  it('prefers warehouse-derived stock metrics over stale detail KPI values when warehouse rows exist', () => {
    const detail = withProductDetailDefaults({
      product: {
        productId: 'P-STALE-KPI',
        productCode: 'STALE-KPI',
        productName: '库存指标优先级产品',
        specification: '标准规格',
        category: '测试品类',
        unit: '件',
        lifecycleStage: '已上市',
        productOwner: 'U-PM-01 / 蔡燕',
        isSellable: true,
        isStockManaged: true,
        isCostRequired: true,
        status: '启用'
      },
      kpi: {
        currentBomCost: null,
        floorPrice: null,
        standardPrice: null,
        totalStock: 999,
        stockWarning: false,
        qty30d: null,
        grossProfit30d: null,
        grossProfitTrend: null
      },
      inventoryByWarehouse: [
        {
          warehouseId: 'WH-01',
          warehouseName: '一号仓',
          productId: 'P-STALE-KPI',
          productCode: 'STALE-KPI',
          productName: '库存指标优先级产品',
          pieceQuantity: 12,
          status: '正常'
        },
        {
          warehouseId: 'WH-02',
          warehouseName: '二号仓',
          productId: 'P-STALE-KPI',
          productCode: 'STALE-KPI',
          productName: '库存指标优先级产品',
          pieceQuantity: 8,
          status: '库存预警'
        }
      ]
    });

    expect(detail.kpi.totalStock).toBe(20);
    expect(detail.kpi.stockWarning).toBe(true);
  });

  it('distinguishes an explicitly empty warehouse source from an omitted inventory source', () => {
    const product: ProductRecord = {
      productId: 'P-NO-WAREHOUSE-ROWS',
      productCode: 'NO-WAREHOUSE-ROWS',
      productName: '无分仓明细产品',
      specification: '标准规格',
      category: '测试品类',
      unit: '件',
      lifecycleStage: '已上市',
      productOwner: 'U-PM-01 / 蔡燕',
      isSellable: true,
      isStockManaged: true,
      isCostRequired: true,
      status: '启用'
    };
    const backendKpi = {
      currentBomCost: null,
      floorPrice: null,
      standardPrice: null,
      totalStock: 37,
      stockWarning: true,
      qty30d: null,
      grossProfit30d: null,
      grossProfitTrend: null
    };

    const withEmptyRows = withProductDetailDefaults({ product, kpi: backendKpi, inventoryByWarehouse: [] });
    const withoutInventoryField = withProductDetailDefaults({ product, kpi: backendKpi });
    const missingFieldWithoutKpi = withProductDetailDefaults({ product });

    expect(withEmptyRows.kpi).toMatchObject({ totalStock: 0, stockWarning: false });
    expect(withoutInventoryField.kpi).toMatchObject({ totalStock: 37, stockWarning: true });
    expect(missingFieldWithoutKpi.kpi).toMatchObject({ totalStock: null, stockWarning: false });
  });

  it('normalizes optional legacy product fields to stable display strings', () => {
    const backendProduct: ProductRecord = {
      productId: 'P-LEGACY-01',
      productCode: 'LEGACY-01',
      productName: '遗留产品',
      specification: '标准规格',
      category: '测试品类',
      unit: '件',
      lifecycleStage: '已上市',
      productOwner: 'U-PM-01 / 蔡燕',
      isSellable: true,
      isStockManaged: true,
      isCostRequired: true,
      status: '启用'
    };

    const detail = withProductDetailDefaults({ product: backendProduct, inventoryByWarehouse: [] });

    expect(detail.product.brandName).toBe('');
    expect(detail.product.productNote).toBe('');
  });

  it('treats empty optional product arrays as unavailable rather than connected data', () => {
    const detail = withProductDetailDefaults({
      product: {
        productId: 'P-EMPTY-OPTIONAL',
        productCode: 'EMPTY-OPTIONAL',
        productName: '空数组产品',
        specification: '标准规格',
        category: '测试品类',
        unit: '箱',
        lifecycleStage: '已上市',
        productOwner: 'U-PM-01 / 蔡燕',
        isSellable: true,
        isStockManaged: true,
        isCostRequired: true,
        status: '启用'
      },
      salesTrend: [],
      profitSteps: [],
      auditLog: []
    });

    expect(detail.salesTrend).toBeUndefined();
    expect(detail.profitSteps).toBeUndefined();
    expect(detail.auditLog).toBeUndefined();
  });

  it('calls account and catalog write endpoints', async () => {
    const calls = installFetch(() => jsonResponse({ data: { id: 'ok', role: '销售助理', name: '周舟', status: '启用' } }));

    await createAccountUser({ name: '周舟', role: '销售助理', status: '启用' });
    await deleteAccountUser('U-QA-01');
    await createProductCatalogOption('categories', { name: '测试品类', code: 'TEST' });
    await deleteProductCatalogOption('categories', 'CAT-QA-01');
    await deleteProduct('P-QA-01');
    await listSalesUnitWarehouseCodeMappings();
    await updateSalesUnit('SU-QA-01', { name: '更新 SKU', status: '启用' });
    await deleteSalesUnit('SU-QA-01');

    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/users', expect.objectContaining({ method: 'POST' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/users/U-QA-01', expect.objectContaining({ method: 'DELETE' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/product-catalog/categories', expect.objectContaining({ method: 'POST' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/product-catalog/categories/CAT-QA-01', expect.objectContaining({ method: 'DELETE' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/products/P-QA-01', expect.objectContaining({ method: 'DELETE' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/sales-units/warehouse-codes', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/sales-units/SU-QA-01', expect.objectContaining({ method: 'PATCH' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/sales-units/SU-QA-01', expect.objectContaining({ method: 'DELETE' })]);
  });

  it('filters owner options from returned account users', () => {
    const owners = filterOwnerOptionsByRole(
      [
        { id: 'U-PM-01', name: '蔡燕', role: '产品经理', status: '启用' },
        { id: 'U-PM-02', name: '周舟', role: '产品经理', status: '停用' },
        { id: 'U-ECM-01', name: '陈君权', role: '电商经理', status: '启用' }
      ],
      '产品经理'
    );

    expect(owners.map((owner) => owner.label)).toEqual(['U-PM-01 / 蔡燕']);
  });

  it('stores the auth token and sends it on API requests', async () => {
    const calls = installFetchQueue([
      jsonResponse({
        data: {
          token: 'token-123',
          user: { id: 'U-ADMIN-01', loginAccount: 'junyu', name: '王钧宇', roleId: 'system_admin', roleLabel: '系统管理员', permissions: ['dashboard.view'] }
        }
      }),
      jsonResponse({ data: [{ id: 'U-ADMIN-01', name: '王钧宇', role: '系统管理员', status: '启用' }] }),
      jsonResponse({ data: { message: '已退出登录，前端已清除本地登录凭证。' } })
    ]);

    const session = await login('junyu', 'Admin123321');
    await listAccountUsers();
    await logout();

    expect(session.data.user.roleLabel).toBe('系统管理员');
    expect(calls[1]).toEqual(['http://127.0.0.1:8787/api/users', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer token-123' }) })]);
    expect(getStoredAuthToken()).toBeUndefined();
  });

  it('stores the restored actor token when exiting switched-account simulation', async () => {
    setApiAuthToken('simulation-token');
    const calls = installFetch(() =>
      jsonResponse({
        data: {
          token: 'actor-token',
          user: {
            id: 'U-ADMIN-01',
            loginAccount: 'junyu',
            name: '王钧宇',
            roleId: 'system_admin',
            roleLabel: '系统管理员',
            permissions: ['dashboard.view', 'user.manage'],
            canSwitchAccount: true
          }
        }
      })
    );

    const response = await exitAuthenticatedUserSwitch();

    expect(response.data.token).toBe('actor-token');
    expect(getStoredAuthToken()).toBe('actor-token');
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/auth/exit-switch', expect.objectContaining({ method: 'POST' })]);
  });

  it('submits product workbook import plans to the transactional backend endpoint', async () => {
    const calls = installFetch(() => jsonResponse({ data: { counts: { productsCreated: 1 } } }));

    const response = await importProductWorkbookPlan({
      productPlan: {
        catalogOptionsToCreate: [],
        catalogOptionsToUpdate: [],
        productsToCreate: [{ input: { productCode: 'IMPORT-001', productName: '导入产品' }, source: { sheet: '产品资料', row: 2, field: '产品编码' } }],
        productsToUpdate: [],
        skippedRows: 0
      },
      financialPlan: { costVersionsToCreate: [], priceVersionsToCreate: [], skippedRows: 0 }
    });

    expect(response.data.counts.productsCreated).toBe(1);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/products/import-workbook',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('IMPORT-001')
      })
    ]);
  });

  it('stores auth tokens in memory without Node web storage warnings during tests', async () => {
    const warnings: Error[] = [];
    const onWarning = (warning: Error) => warnings.push(warning);
    process.on('warning', onWarning);

    try {
      setApiAuthToken('browser-token');
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(getStoredAuthToken()).toBe('browser-token');
      expect(warnings.map((warning) => warning.message)).not.toContain('`--localstorage-file` was provided without a valid path');
    } finally {
      process.off('warning', onWarning);
    }
  });

  it('does not persist auth tokens to browser localStorage', () => {
    const originalProcess = (globalThis as typeof globalThis & { process?: unknown }).process;
    const originalStorage = window.localStorage;
    const setItem = vi.fn();
    const getItem = vi.fn();
    const removeItem = vi.fn();

    Object.defineProperty(globalThis, 'process', { configurable: true, value: undefined });
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: { getItem, removeItem, setItem }
    });

    try {
      setApiAuthToken('browser-token');

      expect(getStoredAuthToken()).toBe('browser-token');
      expect(setItem).not.toHaveBeenCalled();
      expect(getItem).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, 'process', { configurable: true, value: originalProcess });
      Object.defineProperty(window, 'localStorage', { configurable: true, value: originalStorage });
    }
  });

  it('loads catalog dictionaries from the configured backend', async () => {
    installFetch(() => jsonResponse({ data: { brands: [], categories: [], specifications: [], owners: [] } }));

    const catalog = await listProductCatalogOptions();

    expect(catalog.data.specifications).toEqual([]);
  });

  it('preserves backend error status, code, and message for business failures', async () => {
    installFetch(() =>
      jsonResponse(
        {
          error: {
            code: 'SETTLEMENT_MONTH_LOCKED',
            message: '结算月份 2026-05 已锁账，不能继续写入。'
          }
        },
        409
      )
    );

    await expect(listProducts()).rejects.toMatchObject({
      status: 409,
      code: 'SETTLEMENT_MONTH_LOCKED',
      message: '结算月份 2026-05 已锁账，不能继续写入。'
    });
  });

  it('calls platform shop endpoints through the normalized API envelope', async () => {
    let mappingJobId = '';
    const calls = installFetch((input, init) => {
      const url = String(input);
      if (url.endsWith('/shop-field-mapping-jobs') && init?.method === 'POST') {
        mappingJobId = String((JSON.parse(String(init.body)) as { id: string }).id);
        return jsonResponse({ data: { id: mappingJobId, warehouseId: 'WH-RUNJIA', status: 'pending' } }, 202);
      }
      if (url.endsWith(`/shop-field-mapping-jobs/${mappingJobId}`) && init?.method === 'GET') {
        return jsonResponse({ data: { id: mappingJobId, warehouseId: 'WH-RUNJIA', status: 'succeeded', rows: [] } });
      }
      return jsonResponse({ data: { id: 'SHOP-DY-FZGH', shopCode: 'SHOP-DY-FZGH', channel: 'douyin_shop', platform: '抖音店铺', shop: '馥植广荟官方旗舰店', status: '启用' } });
    });

    await listPlatformShops();
    await getPlatformShopDeletionCheck('SHOP/待检查');
    await updatePlatformShop('SHOP-DOUYIN', { shopCode: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店' });
    await listPlatformShopAliases();
    await createPlatformShopAlias({ shopId: 'SHOP-DY-FZGH', rawShopName: '原始店铺名' });
    await deletePlatformShopAlias('ALIAS-001');
    await listWarehouseShopMappings();
    await listWarehouseShopMappings('WH-RUNJIA');
    await listWarehouseShopFieldValues('WH-RUNJIA');
    await saveWarehouseShopFieldMappings('WH-RUNJIA', [{ sourceShopValue: '润佳旗舰店', shopId: 'SHOP-DY-FZGH' }]);
    await createWarehouseShopMapping({ warehouseId: 'WH-RUNJIA', shopId: 'SHOP-DY-FZGH', matchingCode: 'RJ-001' });
    await deleteWarehouseShopMapping('WH-SHOP-001');
    await deletePlatformShop('SHOP-DOUYIN');
    await deletePlatformShop('SHOP-DOUYIN', { hard: true });

    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/platform-shops', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/platform-shops/SHOP%2F%E5%BE%85%E6%A3%80%E6%9F%A5/deletion-check', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/platform-shops/SHOP-DOUYIN',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ shopCode: 'SHOP-DY-FZGH', shop: '馥植广荟官方旗舰店' }) })
    ]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/platform-shop-aliases', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/platform-shop-aliases',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ shopId: 'SHOP-DY-FZGH', rawShopName: '原始店铺名' }) })
    ]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/platform-shop-aliases/ALIAS-001', expect.objectContaining({ method: 'DELETE' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/warehouse-shop-mappings', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/warehouse-shop-mappings?warehouseId=WH-RUNJIA', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/warehouses/WH-RUNJIA/shop-field-values', expect.objectContaining({ method: 'GET' })]);
    expect(mappingJobId).toMatch(/^WSMJ-/);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/inventory/warehouses/WH-RUNJIA/shop-field-mapping-jobs',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ id: mappingJobId, assignments: [{ sourceShopValue: '润佳旗舰店', shopId: 'SHOP-DY-FZGH' }] }) })
    ]);
    expect(calls).toContainEqual([
      `http://127.0.0.1:8787/api/inventory/warehouses/WH-RUNJIA/shop-field-mapping-jobs/${mappingJobId}`,
      expect.objectContaining({ method: 'GET' })
    ]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/warehouse-shop-mappings',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ warehouseId: 'WH-RUNJIA', shopId: 'SHOP-DY-FZGH', matchingCode: 'RJ-001' }) })
    ]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/warehouse-shop-mappings/WH-SHOP-001', expect.objectContaining({ method: 'DELETE' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/platform-shops/SHOP-DOUYIN', expect.objectContaining({ method: 'DELETE' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/platform-shops/SHOP-DOUYIN?hard=true', expect.objectContaining({ method: 'DELETE' })]);
  });

  it('recovers a shop-mapping result by operation id when the queue response is interrupted', async () => {
    let operationId = '';
    const calls = installFetch((input, init) => {
      const url = String(input);
      if (init?.method === 'POST') {
        operationId = String((JSON.parse(String(init.body)) as { id: string }).id);
        throw new TypeError('connection closed after request');
      }
      expect(url).toContain(`/shop-field-mapping-jobs/${operationId}`);
      return jsonResponse({ data: {
        id: operationId,
        warehouseId: 'WH-RUNJIA',
        status: 'succeeded',
        rows: [{ sourceShopValue: '润佳旗舰店', normalizedSourceShopValue: '润佳旗舰店', sourceVariants: ['润佳旗舰店'], occurrenceCount: 1, firstSeenAt: null, lastSeenAt: null, mappingId: 'M1', shopId: 'SHOP-DY-FZGH', shopCode: 'SHOP-DY-FZGH', platform: '抖音店铺', shop: '馥植旗舰店' }]
      } });
    });

    const response = await saveWarehouseShopFieldMappings('WH-RUNJIA', [{ sourceShopValue: '润佳旗舰店', shopId: 'SHOP-DY-FZGH', expectedShopId: null }]);
    expect(response.data).toContainEqual(expect.objectContaining({ shopId: 'SHOP-DY-FZGH' }));
    expect(calls.map((call) => call[1]?.method)).toEqual(['POST', 'GET']);
  });

  it('calls inventory warehouse and snapshot endpoints through normalized envelopes', async () => {
    const calls = installFetch(() =>
      jsonResponse({
        data: {
          rows: [
            {
              warehouseName: '滁州润佳',
              productName: '鹰嘴豆奶箱装 (180g*10袋)',
              productId: 'P-MILK-001',
              matchStatus: 'matched'
            }
          ]
        }
      })
    );

    await listWarehouses();
    await listWarehouses({ includeArchived: true });
    await createWarehouse({ name: '安徽滁州润佳', code: 'WH-AH-CZ', status: '启用', region: '华东', type: '三方仓' });
    await updateWarehouse('WH-AH-CZ', { name: '安徽滁州润佳', status: '启用', region: '华东', type: '三方仓' });
    await archiveWarehouse('WH-AH-CZ');
    await listWarehouseProducts('WH-AH-CZ');
    await listInventorySnapshots({ cutoffDate: '2026-06-28', warehouseId: 'WH-AH-CZ' });
    await previewInventorySnapshot({ cutoffDate: '2026-06-28', rows: [{ warehouseName: '滁州润佳', productName: '鹰嘴豆奶箱装 (180g*10袋)' }] });
    await confirmInventorySnapshot({ cutoffDate: '2026-06-28', rows: [{ warehouseId: 'WH-AH-CZ', productId: 'P-MILK-001', unitsPerBox: 10, pieceQuantity: 80 }] });

    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/warehouses', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/warehouses?includeArchived=true', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/inventory/warehouses',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: '安徽滁州润佳', code: 'WH-AH-CZ', status: '启用', region: '华东', type: '三方仓' })
      })
    ]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/inventory/warehouses/WH-AH-CZ',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ name: '安徽滁州润佳', status: '启用', region: '华东', type: '三方仓' }) })
    ]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/warehouses/WH-AH-CZ', expect.objectContaining({ method: 'DELETE' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/warehouses/WH-AH-CZ/products', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/snapshots?cutoffDate=2026-06-28&warehouseId=WH-AH-CZ', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/inventory/snapshots/preview',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ cutoffDate: '2026-06-28', rows: [{ warehouseName: '滁州润佳', productName: '鹰嘴豆奶箱装 (180g*10袋)' }] }) })
    ]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/inventory/snapshots/confirm',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ cutoffDate: '2026-06-28', rows: [{ warehouseId: 'WH-AH-CZ', productId: 'P-MILK-001', unitsPerBox: 10, pieceQuantity: 80 }] }) })
    ]);
  });

  it('calls factory master-data and inventory snapshot endpoints', async () => {
    const calls = installFetch(() => jsonResponse({ data: { rows: [] } }));
    await listFactories({ includeArchived: true });
    await createFactory({ name: '滁州工厂', code: 'FA-CZ', status: '启用', region: '安徽', materialScope: '原料、包材' });
    await updateFactory('FA-CZ', { name: '滁州生产工厂' });
    await archiveFactory('FA-CZ');
    await listFactoryInventorySnapshots({ cutoffDate: '2026-08-10', factoryId: 'FA-CZ' });
    await previewFactoryInventorySnapshot({ cutoffDate: '2026-08-10', rows: [{ factoryId: 'FA-CZ', productName: '燕麦粉', materialType: '原料', quantity: 10 }] });
    await confirmFactoryInventorySnapshot({ cutoffDate: '2026-08-10', rows: [{ factoryId: 'FA-CZ', productId: 'P-OAT', materialType: '原料', quantity: 10 }] });
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/factories?includeArchived=true', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/factories', expect.objectContaining({ method: 'POST' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/factories/FA-CZ', expect.objectContaining({ method: 'PATCH' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/factories/FA-CZ', expect.objectContaining({ method: 'DELETE' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/factory-snapshots?cutoffDate=2026-08-10&factoryId=FA-CZ', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/factory-snapshots/preview', expect.objectContaining({ method: 'POST' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/inventory/factory-snapshots/confirm', expect.objectContaining({ method: 'POST' })]);
  });

  it('calls outbound import and dashboard endpoints through normalized envelopes', async () => {
    const calls = installFetch(() => jsonResponse({ data: [] }));

    await previewOutboundImport({ sourceFilename: '润佳出库.xlsx', rows: [{ rowNo: 2, shopName: '原始店铺', skuCode: 'SKU-1', quantity: 1, orderNo: 'SO-1' }] });
    await confirmOutboundImport('OBI-001', ['SKU-NEW']);
    await getOutboundImportBatch('OBI-123');
    await recheckOutboundImport('OBI-123');
    await listOutboundDashboardShopSku({ dateFrom: '2026-06-01', dateTo: '2026-06-30', warehouseId: 'WH-1', shopId: 'SHOP-1', productId: 'P-1' });
    await listOutboundDashboardSku({});
    await listOutboundDashboardProduct({ productId: 'P-1', granularity: 'biweek' });
    await listOutboundDashboardLines({ dateFrom: '2026-06-01', page: 2, pageSize: 50, amountIssue: 'conflict', remarkOptionId: 'ORO-1' });
    await listOutboundDashboardFilters();

    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/outbound-import/preview',
      expect.objectContaining({ method: 'POST', body: expect.stringContaining('润佳出库.xlsx') })
    ]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/outbound-import/confirm',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ batchId: 'OBI-001', confirmedPendingGoodsCodes: ['SKU-NEW'] }) })
    ]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/outbound-import/batches/OBI-123',
      expect.objectContaining({ method: 'GET' })
    ]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/outbound-import/batches/OBI-123/recheck',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({}) })
    ]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/outbound-dashboard/shop-sku?dateFrom=2026-06-01&dateTo=2026-06-30&warehouseId=WH-1&shopId=SHOP-1&productId=P-1',
      expect.objectContaining({ method: 'GET' })
    ]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/outbound-dashboard/sku', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/outbound-dashboard/product?productId=P-1&granularity=biweek', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/outbound-dashboard/lines?dateFrom=2026-06-01&page=2&pageSize=50&amountIssue=conflict&remarkOptionId=ORO-1', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/outbound-dashboard/filters', expect.objectContaining({ method: 'GET' })]);
  });

  it('calls audit log and login record endpoints with filters', async () => {
    const calls = installFetch(() => jsonResponse({ data: [], meta: { total: 0 } }));

    await listLoginRecords({ limit: 50, offset: 0 });
    await listLoginRecordActions('jti-123');
    await listAuditLogs({ limit: 50, offset: 100, operator: '王钧宇', action: '创建', from: '2026-07-01T00:00', to: '2026-07-09T23:59' });

    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/login-records?limit=50&offset=0', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual(['http://127.0.0.1:8787/api/login-records/jti-123/actions', expect.objectContaining({ method: 'GET' })]);
    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/audit-logs?limit=50&offset=100&operator=%E7%8E%8B%E9%92%A7%E5%AE%87&action=%E5%88%9B%E5%BB%BA&from=2026-07-01T00%3A00&to=2026-07-09T23%3A59',
      expect.objectContaining({ method: 'GET' })
    ]);
  });
});
