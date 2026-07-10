import { describe, expect, it } from 'vitest';
import type { NormalizedProductRecord, ProductCatalogDictionaries } from '../../api/services/products';
import * as productBulkMaintenance from './productBulkMaintenance';
import {
  buildProductFinancialImportPlan,
  buildProductImportPlan,
  buildProductWorkbookImportRequest,
  hasProductSpreadsheetHeaders,
  productCostSpreadsheetRowsFromSheet,
  productCostExportHeaders,
  productExportHeaders,
  productImportCompletionMessage,
  productPriceExportHeaders,
  productPriceSpreadsheetRowsFromSheet,
  productRowsForExport,
  productSpreadsheetRowsFromSheet
} from './productBulkMaintenance';

const catalog: ProductCatalogDictionaries = {
  brands: [{ id: 'BRAND-TB', kind: 'brands', name: '测试品牌', code: 'TB', status: '启用' }],
  categories: [{ id: 'CAT-TC', kind: 'categories', name: '测试品类', code: 'TC', status: '启用' }],
  productCodeSegments: [{ id: 'SEG-TS', kind: 'productCodeSegments', name: '测试片段', code: 'TS', status: '启用' }],
  specifications: [{ id: 'SPEC-STD', kind: 'specifications', name: '标准规格', code: 'STD', status: '启用' }],
  lifecycleStages: [{ id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', status: '启用' }],
  owners: [{ id: 'U-PM-01', name: '蔡燕', role: '产品经理', label: 'U-PM-01 / 蔡燕', status: '启用' }]
};

const products: NormalizedProductRecord[] = [
  {
    productId: 'P-TEST-001',
    productCode: 'TB-TC-TS-001',
    productName: '测试产品',
    brandName: '测试品牌',
    productCodeSegment: '测试片段',
    specification: '标准规格',
    category: '测试品类',
    unit: '箱',
    lifecycleStage: '已上市',
    productOwner: 'U-PM-01 / 蔡燕',
    isSellable: true,
    isStockManaged: true,
    isCostRequired: true,
    productNote: '售卖型试喝装备注',
    status: '启用'
  }
];

describe('product bulk maintenance helpers', () => {
  it('builds an editable multi-sheet workbook for product, cost, price, and parameters', () => {
    const buildWorkbook = (productBulkMaintenance as unknown as {
      buildProductMaintenanceWorkbook?: (
        products: NormalizedProductRecord[],
        catalog: ProductCatalogDictionaries,
        detailsById: Record<string, unknown>
      ) => Array<{ sheet: string; data: unknown[][] }>
    }).buildProductMaintenanceWorkbook;

    expect(typeof buildWorkbook).toBe('function');

    const workbook = buildWorkbook?.(products, catalog, {
      'P-TEST-001': {
        costVersions: [
          {
            effectiveFrom: '2026-06-01',
            changeReason: '初始测算成本',
            snapshot: {
              estimatedBomCost: 35.3,
              factoryCost: 35.3,
              onlineCost: 42.3,
              teamCost: 35.3,
              innerMaterialCost: 20,
              innerPackagingCost: 1,
              otherCost: 2.7,
              minimumUnitCost: 28.2,
              packagingCost: 7.1,
              processingCost: 4.5,
              quantitySpec: 1,
              innerBoxCost: 4,
              shippingBoxCost: 3.1,
              otherPackagingCost: 0,
              expressCost: 7
            }
          }
        ],
        priceVersions: [
          {
            effectiveFrom: '2026-06-01',
            changeReason: '初始价格',
            snapshot: {
              msrp: 199,
              expectedDealRate: 0.85,
              expectedDealPrice: 169.15,
              standardPrice: 169.15,
              supplyPrice: 149,
              channelGuidancePrice: 149
            }
          }
        ]
      }
    }) ?? [];

    expect(workbook.map((sheet) => sheet.sheet)).toEqual(['产品资料', '成本体系', '价格体系', '导出参数']);
    expect(workbook.find((sheet) => sheet.sheet === '成本体系')?.data[0]).toEqual([
      '产品编码',
      '产品名称',
      '生效日期',
      '出厂成本',
      '线上成本',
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
      '快递成本',
      '变更原因'
    ]);
    expect(workbook.find((sheet) => sheet.sheet === '成本体系')?.data[1]).toEqual([
      'TB-TC-TS-001',
      '测试产品',
      '2026-06-01',
      { type: 'Formula', value: '=IF(COUNTA(J2,K2,O2)=0,"",ROUND(J2*K2+O2,2))', format: '0.00' },
      { type: 'Formula', value: '=IF(D2="","",ROUND(D2+P2,2))', format: '0.00' },
      20,
      4.5,
      1,
      2.7,
      28.2,
      1,
      4,
      3.1,
      0,
      { type: 'Formula', value: '=IF(COUNTA(L2:N2)=0,"",SUM(L2:N2))', format: '0.00' },
      7,
      '初始测算成本'
    ]);
  });

  it('writes online and offline price modules with a per-product editable 85 percent deal rate', () => {
    const buildWorkbook = (productBulkMaintenance as unknown as {
      buildProductMaintenanceWorkbook?: (
        products: NormalizedProductRecord[],
        catalog: ProductCatalogDictionaries,
        detailsById: Record<string, unknown>
      ) => Array<{ sheet: string; data: unknown[][] }>
    }).buildProductMaintenanceWorkbook;

    expect(typeof buildWorkbook).toBe('function');

    const workbook = buildWorkbook?.(products, catalog, {
      'P-TEST-001': {
        costVersions: [],
        priceVersions: [
          {
            effectiveFrom: '2026-06-01',
            changeReason: '初始价格',
            snapshot: { msrp: 199, expectedDealRate: 0.85, expectedDealPrice: 169.15, standardPrice: 169.15, supplyPrice: 149, channelGuidancePrice: 149 }
          }
        ]
      }
    }) ?? [];
    const priceSheet = workbook.find((sheet) => sheet.sheet === '价格体系');
    const parameterSheet = workbook.find((sheet) => sheet.sheet === '导出参数');

    expect(parameterSheet?.data[0]).toEqual(['参数', '参数值', '说明']);
    expect(parameterSheet?.data[1]).toEqual(['默认预计成交折扣', 0.85, '价格体系每行都可以单独调整该折扣，默认按 85% 生成预计成交价。']);
    expect(priceSheet?.data[0]).toEqual([
      '产品编码',
      '产品名称',
      '生效日期',
      '线上测算成本',
      '线上建议零售价',
      '预计成交折扣',
      '线上预计成交价',
      '总利润%（建议零售价版）',
      '总利润%（预计成交价版）',
      '线下测算成本',
      '线下建议零售价',
      '预计终端成交价',
      '供货价',
      '我方利润%',
      '渠道利润%',
      '变更原因'
    ]);
    expect(priceSheet?.data[1]?.[5]).toBe(0.85);
    expect(priceSheet?.data[1]?.[6]).toEqual({ type: 'Formula', value: '=IF(E2="","",ROUND(E2*F2,2))', format: '0.00' });
    expect(priceSheet?.data[1]?.[7]).toEqual({ type: 'Formula', value: '=IF(OR(E2="",D2=""),"",ROUND((E2-D2)/E2*100,1))', format: '0.0%' });
    expect(priceSheet?.data[1]?.[11]).toEqual({ type: 'Formula', value: '=G2', format: '0.00' });
  });

  it('builds financial import plans from edited cost and price sheets', () => {
    const helpers = productBulkMaintenance as unknown as {
      productCostSpreadsheetRowsFromSheet?: (sheetRows: unknown[][]) => Array<Record<string, unknown>>;
      productPriceSpreadsheetRowsFromSheet?: (sheetRows: unknown[][]) => Array<Record<string, unknown>>;
      buildProductFinancialImportPlan?: (
        costRows: Array<Record<string, unknown>>,
        priceRows: Array<Record<string, unknown>>,
        products: NormalizedProductRecord[]
      ) => {
        costVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        priceVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        skippedRows: number;
      };
    };

    expect(typeof helpers.productCostSpreadsheetRowsFromSheet).toBe('function');
    expect(typeof helpers.productPriceSpreadsheetRowsFromSheet).toBe('function');
    expect(typeof helpers.buildProductFinancialImportPlan).toBe('function');

    const costRows = helpers.productCostSpreadsheetRowsFromSheet?.([
      [...productCostExportHeaders],
      ['TB-TC-TS-001', '测试产品', '2026-07-01', '', '', 20, 4.5, 1, 2.7, '', 1, 4, 3.1, 0, '', 7, '批量维护测算成本']
    ]) ?? [];
    const priceRows = helpers.productPriceSpreadsheetRowsFromSheet?.([
      [...productPriceExportHeaders],
      ['TB-TC-TS-001', '测试产品', '2026-07-01', 42.3, 200, 0.88, '', '', '', 35.3, 200, '', 150, '', '', '批量维护价格']
    ]) ?? [];
    const plan = helpers.buildProductFinancialImportPlan?.(costRows, priceRows, products);

    expect(plan).toEqual({
      costVersionsToCreate: [
        {
          productId: 'P-TEST-001',
          input: {
            effectiveFrom: '2026-07-01',
            estimatedBomCost: 35.3,
            factoryCost: 35.3,
            offlineCost: 35.3,
            onlineCost: 42.3,
            innerMaterialCost: 20,
            materialCost: 28.2,
            innerPackagingCost: 1,
            otherCost: 2.7,
            minimumUnitCost: 28.2,
            packagingCost: 7.1,
            processingCost: 4.5,
            quantitySpec: 1,
            innerBoxCost: 4,
            shippingBoxCost: 3.1,
            otherPackagingCost: 0,
            expressCost: 7,
            changeReason: '批量维护测算成本'
          }
        }
      ],
      priceVersionsToCreate: [
        {
          productId: 'P-TEST-001',
          input: {
            effectiveFrom: '2026-07-01',
            msrp: 200,
            expectedDealRate: 0.88,
            expectedDealPrice: 176,
            standardPrice: 176,
            supplyPrice: 150,
            channelGuidancePrice: 150,
            changeReason: '批量维护价格'
          }
        }
      ],
      skippedRows: 0
    });
  });

  it('normalizes product codes before matching imported cost and price rows', () => {
    const helpers = productBulkMaintenance as unknown as {
      productCostSpreadsheetRowsFromSheet?: (sheetRows: unknown[][]) => Array<Record<string, unknown>>;
      productPriceSpreadsheetRowsFromSheet?: (sheetRows: unknown[][]) => Array<Record<string, unknown>>;
      buildProductFinancialImportPlan?: (
        costRows: Array<Record<string, unknown>>,
        priceRows: Array<Record<string, unknown>>,
        products: NormalizedProductRecord[]
      ) => {
        costVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        priceVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        skippedRows: number;
      };
    };

    const costRows = helpers.productCostSpreadsheetRowsFromSheet?.([
      [...productCostExportHeaders],
      [' tb-tc-ts-001 ', '测试产品', '2026-07-01', 35.3, '', '', '', '', '', '', '', '', '', '', '', '', '小写编码成本']
    ]) ?? [];
    const priceRows = helpers.productPriceSpreadsheetRowsFromSheet?.([
      [...productPriceExportHeaders],
      [' tb-tc-ts-001 ', '测试产品', '2026-07-01', 42.3, 200, 0.88, '', '', '', 35.3, 200, '', 150, '', '', '小写编码价格']
    ]) ?? [];

    const plan = helpers.buildProductFinancialImportPlan?.(costRows, priceRows, products);

    expect(plan?.costVersionsToCreate).toHaveLength(1);
    expect(plan?.priceVersionsToCreate).toHaveLength(1);
    expect(plan?.skippedRows).toBe(0);
  });

  it('skips financial rows whose product code is duplicated in existing products', () => {
    const helpers = productBulkMaintenance as unknown as {
      productCostSpreadsheetRowsFromSheet?: (sheetRows: unknown[][]) => Array<Record<string, unknown>>;
      productPriceSpreadsheetRowsFromSheet?: (sheetRows: unknown[][]) => Array<Record<string, unknown>>;
      buildProductFinancialImportPlan?: (
        costRows: Array<Record<string, unknown>>,
        priceRows: Array<Record<string, unknown>>,
        products: NormalizedProductRecord[]
      ) => {
        costVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        priceVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        skippedRows: number;
      };
    };
    const duplicateProducts: NormalizedProductRecord[] = [
      { ...products[0], productId: 'P-DUP-1', productCode: 'DUP-001', productName: '重复编码产品 A' },
      { ...products[0], productId: 'P-DUP-2', productCode: 'DUP-001', productName: '重复编码产品 B' }
    ];
    const costRows = helpers.productCostSpreadsheetRowsFromSheet?.([
      [...productCostExportHeaders],
      ['DUP-001', '重复编码产品', '2026-07-01', 35.3, '', '', '', '', '', '', '', '', '', '', '', '', '重复编码成本']
    ]) ?? [];
    const priceRows = helpers.productPriceSpreadsheetRowsFromSheet?.([
      [...productPriceExportHeaders],
      ['dup-001', '重复编码产品', '2026-07-01', 42.3, 200, 0.88, '', '', '', 35.3, 200, '', 150, '', '', '重复编码价格']
    ]) ?? [];

    const plan = helpers.buildProductFinancialImportPlan?.(costRows, priceRows, duplicateProducts);

    expect(plan?.costVersionsToCreate).toEqual([]);
    expect(plan?.priceVersionsToCreate).toEqual([]);
    expect(plan?.skippedRows).toBe(2);
  });

  it('keeps imported cost calculation precision until money values are displayed', () => {
    const helpers = productBulkMaintenance as unknown as {
      productCostSpreadsheetRowsFromSheet?: (sheetRows: unknown[][]) => Array<Record<string, unknown>>;
      buildProductFinancialImportPlan?: (
        costRows: Array<Record<string, unknown>>,
        priceRows: Array<Record<string, unknown>>,
        products: NormalizedProductRecord[]
      ) => {
        costVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        priceVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        skippedRows: number;
      };
    };

    const costRows = helpers.productCostSpreadsheetRowsFromSheet?.([
      [...productCostExportHeaders],
      ['TB-TC-TS-001', '测试产品', '2026-07-01', '', '', 0.105, 0.105, 0.105, 0, '', 3, 0.105, 0.105, 0.105, '', 0, '批量维护测算成本']
    ]) ?? [];
    const plan = helpers.buildProductFinancialImportPlan?.(costRows, [], products);

    expect(plan?.costVersionsToCreate[0]?.input).toMatchObject({
      estimatedBomCost: 1.26,
      factoryCost: 1.26,
      onlineCost: 1.26,
      materialCost: 0.315,
      minimumUnitCost: 0.315,
      packagingCost: 0.315
    });
  });

  it('does not turn blank imported cost cells into zero-valued payload fields', () => {
    const helpers = productBulkMaintenance as unknown as {
      productCostSpreadsheetRowsFromSheet?: (sheetRows: unknown[][]) => Array<Record<string, unknown>>;
      buildProductFinancialImportPlan?: (
        costRows: Array<Record<string, unknown>>,
        priceRows: Array<Record<string, unknown>>,
        products: NormalizedProductRecord[]
      ) => {
        costVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        priceVersionsToCreate: Array<{ productId: string; input: Record<string, unknown> }>;
        skippedRows: number;
      };
    };

    const costRows = helpers.productCostSpreadsheetRowsFromSheet?.([
      [...productCostExportHeaders],
      ['TB-TC-TS-001', '测试产品', '2026-07-01', 35.3, '', '', '', '', '', '', '', '', '', '', '', '', '只填出厂成本']
    ]) ?? [];
    const plan = helpers.buildProductFinancialImportPlan?.(costRows, [], products);
    const input = plan?.costVersionsToCreate[0]?.input;

    expect(input).toMatchObject({
      effectiveFrom: '2026-07-01',
      estimatedBomCost: 35.3,
      factoryCost: 35.3,
      onlineCost: 35.3,
      changeReason: '只填出厂成本'
    });
    expect(input).not.toHaveProperty('materialCost');
    expect(input).not.toHaveProperty('minimumUnitCost');
    expect(input).not.toHaveProperty('packagingCost');
    expect(input).not.toHaveProperty('processingCost');
    expect(input).not.toHaveProperty('lossCost');
    expect(input).not.toHaveProperty('quantitySpec');
  });

  it('exports full spreadsheet headers with existing product and catalog codes', () => {
    expect(productExportHeaders).toEqual([
      '产品编码',
      '产品名称',
      '品牌',
      '品牌编码',
      '品类',
      '品类编码',
      '产品',
      '产品参数编码',
      '规格',
      '规格编码',
      '负责人',
      '生命周期',
      '产品备注'
    ]);
    expect(productRowsForExport(products, catalog)).toEqual([
      {
        产品编码: 'TB-TC-TS-001',
        产品名称: '测试产品',
        品牌: '测试品牌',
        品牌编码: 'TB',
        品类: '测试品类',
        品类编码: 'TC',
        产品: '测试片段',
        产品参数编码: 'TS',
        规格: '标准规格',
        规格编码: 'STD',
        负责人: 'U-PM-01 / 蔡燕',
        生命周期: '已上市',
        产品备注: '售卖型试喝装备注'
      }
    ]);
  });

  it('recognizes product workbook rows from the template headers without importing status fields', () => {
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      ['产品资料批量维护'],
      [],
      [...productExportHeaders],
      ['TB-TC-TS-001', '测试产品升级款', '测试品牌', 'TB', '测试品类', 'TC', '测试片段', 'TS', '升级规格', '', 'U-PM-01 / 蔡燕', '准备上市', '升级款备注'],
      ['NEW-OAT-01', '全新燕麦奶', '新品牌', '', '新饮品', '', '燕麦奶', '', '250ml*12 盒/箱', '', 'U-PM-01 / 蔡燕', '准备上市', '新品备注']
    ]);

    const plan = buildProductImportPlan(
      spreadsheetRows,
      products,
      catalog
    );

    expect(plan.productsToUpdate).toEqual([
      {
        productId: 'P-TEST-001',
        input: {
          productCode: 'TB-TC-TS-001',
          productName: '测试产品升级款',
          brandName: '测试品牌',
          category: '测试品类',
          productCodeSegment: '测试片段',
          specification: '升级规格',
          productOwner: 'U-PM-01 / 蔡燕',
          lifecycleStage: '准备上市',
          productNote: '升级款备注'
        }
      }
    ]);
    expect(plan.productsToCreate).toEqual([
      {
        productCode: 'NEW-OAT-01',
        productName: '全新燕麦奶',
        brandName: '新品牌',
        category: '新饮品',
        productCodeSegment: '燕麦奶',
        specification: '250ml*12 盒/箱',
        productOwner: 'U-PM-01 / 蔡燕',
        lifecycleStage: '准备上市',
        productNote: '新品备注'
      }
    ]);
    expect(plan.catalogOptionsToCreate).toEqual([
      { kind: 'specifications', input: { name: '升级规格', code: 'SPEC001', owner: 'U-PM-01 / 蔡燕', status: '启用' } },
      { kind: 'brands', input: { name: '新品牌', code: 'BR001', owner: 'U-PM-01 / 蔡燕', status: '启用' } },
      { kind: 'categories', input: { name: '新饮品', code: 'CAT001', owner: 'U-PM-01 / 蔡燕', status: '启用' } },
      { kind: 'productCodeSegments', input: { name: '燕麦奶', code: 'QXYMN', owner: 'U-PM-01 / 蔡燕', status: '启用' } },
      { kind: 'specifications', input: { name: '250ml*12 盒/箱', code: 'SPEC002', owner: 'U-PM-01 / 蔡燕', status: '启用' } }
    ]);
  });

  it('keeps workbook sheet row locations on planned product and financial import operations', () => {
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      ['产品资料批量维护'],
      [],
      [...productExportHeaders],
      ['NEW-SOURCE-01', '带定位新品', '新品牌', '', '新饮品', '', '燕麦奶', '', '250ml*12 盒/箱', '', 'U-PM-01 / 蔡燕', '准备上市', '']
    ]);
    const costRows = productCostSpreadsheetRowsFromSheet([
      ['成本体系'],
      [...productCostExportHeaders],
      ['NEW-SOURCE-01', '带定位新品', '2026-07-01', 35.3, 42.3, '', '', '', '', '', '', '', '', '', '', '', '带定位成本']
    ]);
    const priceRows = productPriceSpreadsheetRowsFromSheet([
      ['价格体系'],
      [...productPriceExportHeaders],
      ['NEW-SOURCE-01', '带定位新品', '2026-07-01', 42.3, 200, 0.88, '', '', '', 35.3, 200, '', 150, '', '', '带定位价格']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, [], catalog);
    const financialPlan = buildProductFinancialImportPlan(costRows, priceRows, [
      {
        productId: 'P-NEW-SOURCE',
        productCode: 'NEW-SOURCE-01',
        productName: '带定位新品',
        brandName: '新品牌',
        category: '新饮品',
        productCodeSegment: '燕麦奶',
        specification: '250ml*12 盒/箱',
        productOwner: 'U-PM-01 / 蔡燕',
        lifecycleStage: '准备上市',
        productNote: ''
      }
    ]);
    const request = buildProductWorkbookImportRequest(plan, financialPlan);

    expect(request.productPlan.productsToCreate[0]).toMatchObject({
      source: { sheet: '产品资料', row: 4, field: '产品编码' },
      input: expect.objectContaining({ productCode: 'NEW-SOURCE-01' })
    });
    expect(request.productPlan.catalogOptionsToCreate[0]).toMatchObject({ source: { sheet: '产品资料', row: 4 } });
    expect(request.financialPlan.costVersionsToCreate[0]).toMatchObject({
      productCode: 'NEW-SOURCE-01',
      source: { sheet: '成本体系', row: 3, field: '出厂成本' }
    });
    expect(request.financialPlan.priceVersionsToCreate[0]).toMatchObject({
      productCode: 'NEW-SOURCE-01',
      source: { sheet: '价格体系', row: 3, field: '线上建议零售价' }
    });
  });

  it('skips new product import rows without a user-supplied product code', () => {
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      [...productExportHeaders],
      ['', '缺编码新品', '新品牌', '', '新饮品', '', '燕麦奶', '', '250ml*12 盒/箱', '', 'U-PM-01 / 蔡燕', '准备上市', '新品备注']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, products, catalog);

    expect(plan.productsToCreate).toEqual([]);
    expect(plan.catalogOptionsToCreate).toEqual([]);
    expect(plan.skippedRows).toBe(1);
  });

  it('skips product rows whose product code is duplicated in existing products', () => {
    const duplicateProducts: NormalizedProductRecord[] = [
      { ...products[0], productId: 'P-DUP-1', productCode: 'DUP-001', productName: '重复编码产品 A' },
      { ...products[0], productId: 'P-DUP-2', productCode: 'DUP-001', productName: '重复编码产品 B' }
    ];
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      [...productExportHeaders],
      ['dup-001', '重复编码产品改名', '重复品牌', '', '重复品类', '', '重复产品', '', '重复规格', '', 'U-PM-01 / 蔡燕', '准备上市', '重复编码备注']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, duplicateProducts, catalog);

    expect(plan.productsToUpdate).toEqual([]);
    expect(plan.productsToCreate).toEqual([]);
    expect(plan.catalogOptionsToCreate).toEqual([]);
    expect(plan.catalogOptionsToUpdate).toEqual([]);
    expect(plan.skippedRows).toBe(1);
  });

  it('reports skipped rows in the product import completion message', () => {
    expect(
      productImportCompletionMessage(
        {
          catalogOptionsToCreate: [],
          catalogOptionsToUpdate: [],
          productsToCreate: [],
          productsToUpdate: [],
          skippedRows: 2
        },
        {
          costVersionsToCreate: [],
          priceVersionsToCreate: [],
          skippedRows: 1
        }
      )
    ).toContain('跳过产品资料 2 行，跳过成本/价格 1 行');
  });

  it('renders product import completion counts from the backend response', () => {
    expect(
      productImportCompletionMessage({
        catalogOptionsCreated: 2,
        catalogOptionsUpdated: 1,
        productsCreated: 3,
        productsUpdated: 4,
        costVersionsCreated: 5,
        priceVersionsCreated: 6,
        skippedProductRows: 7,
        skippedFinancialRows: 8
      })
    ).toBe('导入完成：新增 3 条，更新 4 条，新增目录项 2 个，更新目录项 1 个，新增成本版本 5 条，新增价格版本 6 条，跳过产品资料 7 行，跳过成本/价格 8 行。');
  });

  it('skips same-file duplicate product codes before creating new products', () => {
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      [...productExportHeaders],
      ['DUPLICATE-CODE-01', '重复编码新品 A', '新品牌 A', '', '新饮品', '', '燕麦奶 A', '', '250ml*12 盒/箱', '', 'U-PM-01 / 蔡燕', '准备上市', '新品 A'],
      ['DUPLICATE-CODE-01', '重复编码新品 B', '新品牌 B', '', '新饮品', '', '燕麦奶 B', '', '250ml*12 盒/箱', '', 'U-PM-01 / 蔡燕', '准备上市', '新品 B']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, products, catalog);

    expect(plan.productsToCreate).toEqual([]);
    expect(plan.productsToUpdate).toEqual([]);
    expect(plan.catalogOptionsToCreate).toEqual([]);
    expect(plan.catalogOptionsToUpdate).toEqual([]);
    expect(plan.skippedRows).toBe(2);
  });

  it('skips product rows with slash codes before planning catalog changes', () => {
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      [...productExportHeaders],
      ['BAD/CODE-01', '非法斜杠编码新品', '斜杠品牌', '', '斜杠品类', '', '斜杠产品', '', '斜杠规格', '', 'U-PM-01 / 蔡燕', '准备上市', '非法编码备注']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, products, catalog);

    expect(plan.productsToCreate).toEqual([]);
    expect(plan.productsToUpdate).toEqual([]);
    expect(plan.catalogOptionsToCreate).toEqual([]);
    expect(plan.catalogOptionsToUpdate).toEqual([]);
    expect(plan.skippedRows).toBe(1);
  });

  it('skips product rows with overlong codes before planning catalog changes', () => {
    const overlongProductCode = 'A'.repeat(65);
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      [...productExportHeaders],
      [overlongProductCode, '超长编码新品', '超长品牌', '', '超长品类', '', '超长产品', '', '超长规格', '', 'U-PM-01 / 蔡燕', '准备上市', '超长编码备注']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, products, catalog);

    expect(plan.productsToCreate).toEqual([]);
    expect(plan.productsToUpdate).toEqual([]);
    expect(plan.catalogOptionsToCreate).toEqual([]);
    expect(plan.catalogOptionsToUpdate).toEqual([]);
    expect(plan.skippedRows).toBe(1);
  });

  it('updates catalog names by uploaded code instead of creating duplicate categories with generated codes', () => {
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      [...productExportHeaders],
      ['TB-TC-TS-001', '测试产品', '测试品牌', 'TB', '用户上传新品类', 'TC', '测试片段', 'TS', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '准备上市']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, products, catalog);

    expect(plan.catalogOptionsToCreate).toEqual([]);
    expect(plan.catalogOptionsToUpdate).toEqual([
      { kind: 'categories', optionId: 'CAT-TC', input: { name: '用户上传新品类', code: 'TC', owner: 'U-PM-01 / 蔡燕', status: '启用' } }
    ]);
    expect(plan.productsToUpdate[0]?.input.category).toBe('用户上传新品类');
  });

  it('derives missing product code segment names and codes from product name initials during import', () => {
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      [...productExportHeaders],
      ['SAMPLE-DRINK-01', 'Sample Drink', '测试品牌', 'TB', '测试品类', 'TC', '', '', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '准备上市']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, [], catalog);

    expect(plan.productsToCreate[0]?.productCodeSegment).toBe('Sample Drink');
    expect(plan.catalogOptionsToCreate).toContainEqual({
      kind: 'productCodeSegments',
      input: { name: 'Sample Drink', code: 'SAMPLEDRINK', owner: 'U-PM-01 / 蔡燕', status: '启用' }
    });
  });

  it('uses uploaded category codes as category identity when category names are blank', () => {
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      [...productExportHeaders],
      ['SAMPLE-DRINK-02', 'Sample Drink', '馥植 Fiteaze', '', '', 'RTD', '', '', '180g*10袋/箱', '', '', '']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, [], catalog);

    expect(plan.productsToCreate[0]).toMatchObject({
      productName: 'Sample Drink',
      category: 'RTD',
      productCodeSegment: 'Sample Drink'
    });
    expect(plan.catalogOptionsToCreate).toContainEqual({
      kind: 'categories',
      input: { name: 'RTD', code: 'RTD', owner: 'U-PM-01 / 蔡燕', status: '启用' }
    });
    expect(plan.catalogOptionsToCreate).toContainEqual({
      kind: 'productCodeSegments',
      input: { name: 'Sample Drink', code: 'SAMPLEDRINK', owner: 'U-PM-01 / 蔡燕', status: '启用' }
    });
  });

  it('recognizes the previous exported empty template without treating status as an import field', () => {
    const previousTemplateRows = [
      [
        '产品编码',
        '产品名称',
        '品牌',
        '品牌编码',
        '品类',
        '品类编码',
        '产品编码片段',
        '产品编码片段编码',
        '规格',
        '规格编码',
        '负责人',
        '生命周期',
        '状态'
      ]
    ];

    expect(hasProductSpreadsheetHeaders(previousTemplateRows)).toBe(true);
    expect(productSpreadsheetRowsFromSheet(previousTemplateRows)).toEqual([]);
  });

  it('imports legacy product code segment headers from previously exported workbooks', () => {
    const spreadsheetRows = productSpreadsheetRowsFromSheet([
      [
        '产品编码',
        '产品名称',
        '品牌',
        '品牌编码',
        '品类',
        '品类编码',
        '产品编码片段',
        '产品编码片段编码',
        '规格',
        '规格编码',
        '负责人',
        '生命周期'
      ],
      ['LEGACY-PRODUCT-01', '传统模板产品', '测试品牌', 'TB', '测试品类', 'TC', '旧模板产品', 'LEGACY', '标准规格', 'STD', 'U-PM-01 / 蔡燕', '准备上市']
    ]);

    const plan = buildProductImportPlan(spreadsheetRows, [], catalog);

    expect(plan.productsToCreate[0]?.productCodeSegment).toBe('旧模板产品');
    expect(plan.catalogOptionsToCreate).toContainEqual({
      kind: 'productCodeSegments',
      input: { name: '旧模板产品', code: 'LEGACY', owner: 'U-PM-01 / 蔡燕', status: '启用' }
    });
  });
});
