import {
  productNameInitialCode,
  type NormalizedProductRecord,
  type ProductCatalogDictionaries,
  type ProductCatalogKind,
  type ProductCatalogOption
} from '../../api/services/products';
import {
  calculateCostSheetRow,
  costSheetCellKeys,
  defaultCostSheetFormulas,
  type CostSheetCellInputs
} from './costModel';
import { normalizeProductCodeInput, validateProductCodeInput } from '@lib/productCodeValidation';

type ProductCodeCatalogKind = Exclude<ProductCatalogKind, 'lifecycleStages'>;

type ProductBulkProfile = Pick<
  NormalizedProductRecord,
  'productId' | 'productCode' | 'productName' | 'brandName' | 'category' | 'productCodeSegment' | 'specification' | 'productOwner' | 'lifecycleStage' | 'productNote'
>;

type ProductProfileInput = Pick<
  NormalizedProductRecord,
  'productCode' | 'productName' | 'brandName' | 'category' | 'productCodeSegment' | 'specification' | 'productOwner' | 'lifecycleStage' | 'productNote'
>;

export type ProductSpreadsheetRow = Record<string, unknown>;
export type WorkbookCell =
  | string
  | number
  | boolean
  | Date
  | null
  | undefined
  | {
      value?: string | number | boolean | Date;
      type?: StringConstructor | NumberConstructor | BooleanConstructor | DateConstructor | 'Formula';
      format?: string;
    };

export interface ProductMaintenanceWorkbookSheet {
  sheet: string;
  data: WorkbookCell[][];
  columns: Array<{ width: number }>;
}

type SnapshotVersionLike = {
  effectiveFrom?: string | null;
  changeReason?: string | null;
  snapshot?: Record<string, unknown>;
};

type ProductFinancialDetailLike = {
  costVersions?: SnapshotVersionLike[];
  priceVersions?: SnapshotVersionLike[];
};

export interface ProductMaintenanceWorkbookOptions {
  standardPriceDiscount?: number;
}

export interface ProductCatalogCreation {
  kind: ProductCodeCatalogKind;
  input: Pick<ProductCatalogOption, 'name' | 'code' | 'status'> & { owner: string };
}

export interface ProductCatalogUpdate {
  kind: ProductCodeCatalogKind;
  optionId: string;
  input: Pick<ProductCatalogOption, 'name' | 'code' | 'status'> & { owner: string };
}

export interface ProductImportPlan {
  catalogOptionsToCreate: ProductCatalogCreation[];
  catalogOptionsToUpdate: ProductCatalogUpdate[];
  productsToUpdate: Array<{ productId: string; input: ProductProfileInput }>;
  productsToCreate: ProductProfileInput[];
  skippedRows: number;
}

export interface ProductFinancialImportPlan {
  costVersionsToCreate: Array<{ productId?: string; productCode?: string; input: Record<string, number | string> }>;
  priceVersionsToCreate: Array<{ productId?: string; productCode?: string; input: Record<string, number | string> }>;
  skippedRows: number;
}

export interface ProductImportSource {
  sheet: string;
  row: number;
  field?: string;
}

const sourceProperty = '__source';
const productCodeProperty = '__productCode';

function withHiddenProperty<T extends object, K extends string, V>(value: T, key: K, propertyValue: V): T & { [P in K]?: V } {
  Object.defineProperty(value, key, {
    configurable: true,
    enumerable: false,
    value: propertyValue,
    writable: true
  });
  return value as T & { [P in K]?: V };
}

function withSource<T extends object>(value: T, source: ProductImportSource) {
  return withHiddenProperty(value, sourceProperty, source);
}

function withProductCode<T extends object>(value: T, productCode: string) {
  return withHiddenProperty(value, productCodeProperty, productCode);
}

function sourceOf(value: unknown): ProductImportSource | undefined {
  const source = value && typeof value === 'object' ? (value as { [sourceProperty]?: ProductImportSource })[sourceProperty] : undefined;
  return source?.sheet && typeof source.row === 'number' ? source : undefined;
}

function sourceWithField(row: ProductSpreadsheetRow, sheet: string, field: string) {
  const source = sourceOf(row);
  return {
    sheet: source?.sheet ?? sheet,
    row: source?.row ?? 0,
    field
  };
}

function hiddenProductCode(value: unknown) {
  return value && typeof value === 'object' ? (value as { [productCodeProperty]?: string })[productCodeProperty] : undefined;
}

export interface ProductImportCompletionCounts {
  catalogOptionsCreated: number;
  catalogOptionsUpdated: number;
  productsCreated: number;
  productsUpdated: number;
  costVersionsCreated: number;
  priceVersionsCreated: number;
  skippedProductRows: number;
  skippedFinancialRows: number;
}

export function productImportCompletionMessage(counts: ProductImportCompletionCounts): string;
export function productImportCompletionMessage(plan: ProductImportPlan, financialPlan: ProductFinancialImportPlan): string;
export function productImportCompletionMessage(planOrCounts: ProductImportPlan | ProductImportCompletionCounts, financialPlan?: ProductFinancialImportPlan) {
  const counts = financialPlan
    ? {
      catalogOptionsCreated: (planOrCounts as ProductImportPlan).catalogOptionsToCreate.length,
      catalogOptionsUpdated: (planOrCounts as ProductImportPlan).catalogOptionsToUpdate.length,
      productsCreated: (planOrCounts as ProductImportPlan).productsToCreate.length,
      productsUpdated: (planOrCounts as ProductImportPlan).productsToUpdate.length,
      costVersionsCreated: financialPlan.costVersionsToCreate.length,
      priceVersionsCreated: financialPlan.priceVersionsToCreate.length,
      skippedProductRows: (planOrCounts as ProductImportPlan).skippedRows,
      skippedFinancialRows: financialPlan.skippedRows
    }
    : (planOrCounts as ProductImportCompletionCounts);
  const skippedParts = [
    counts.skippedProductRows > 0 ? `跳过产品资料 ${counts.skippedProductRows} 行` : '',
    counts.skippedFinancialRows > 0 ? `跳过成本/价格 ${counts.skippedFinancialRows} 行` : ''
  ].filter(Boolean);
  const skippedSummary = skippedParts.length > 0 ? `，${skippedParts.join('，')}` : '';

  return `导入完成：新增 ${counts.productsCreated} 条，更新 ${counts.productsUpdated} 条，新增目录项 ${counts.catalogOptionsCreated} 个，更新目录项 ${counts.catalogOptionsUpdated} 个，新增成本版本 ${counts.costVersionsCreated} 条，新增价格版本 ${counts.priceVersionsCreated} 条${skippedSummary}。`;
}

export const productExportHeaders = [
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
] as const;

export const productCostExportHeaders = [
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
] as const;

export const productPriceExportHeaders = [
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
] as const;

export const productParameterExportHeaders = ['参数', '参数值', '说明'] as const;
export const defaultStandardPriceDiscount = 0.85;

const legacyProductHeaders = ['产品编码片段', '产品编码片段编码'] as const;
const legacyProductCostHeaders = ['测算成本', '原料成本', '包材成本'] as const;
const requiredTemplateHeaderSets = [
  ['产品名称', '品牌', '品类', '产品', '规格'],
  ['产品名称', '品牌', '品类', '产品编码片段', '规格']
] as const;
const recognizedProductHeaders = [...productExportHeaders, ...legacyProductHeaders] as const;
const recognizedCostHeaders = [...productCostExportHeaders, ...legacyProductCostHeaders] as const;
const costValueHeaders = productCostExportHeaders.filter((header) => !['产品编码', '产品名称', '生效日期', '变更原因'].includes(header));
const legacyProductPriceHeaders = ['建议零售价', '标准售价折扣', '标准售价', '渠道指导价', '最低允许价', '内部参考价'] as const;
const recognizedPriceHeaders = [...productPriceExportHeaders, ...legacyProductPriceHeaders] as const;
const requiredPriceTemplateHeaderSets = [
  ['产品编码', '线上建议零售价', '预计成交折扣', '供货价'],
  ['产品编码', '建议零售价', '标准售价折扣', '标准售价']
] as const;

const generatedCodePrefixes: Record<ProductCodeCatalogKind, string> = {
  brands: 'BR',
  categories: 'CAT',
  productCodeSegments: 'PROD',
  specifications: 'SPEC'
};

const catalogFieldMap: Record<ProductCodeCatalogKind, { nameHeaders: readonly string[]; codeHeaders: readonly string[] }> = {
  brands: { nameHeaders: ['品牌'], codeHeaders: ['品牌编码'] },
  categories: { nameHeaders: ['品类'], codeHeaders: ['品类编码'] },
  productCodeSegments: { nameHeaders: ['产品', '产品编码片段'], codeHeaders: ['产品参数编码', '产品编码片段编码'] },
  specifications: { nameHeaders: ['规格'], codeHeaders: ['规格编码'] }
};

export function spreadsheetCellText(value: unknown) {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value).trim() : '';
}

function text(value: unknown, fallback = '') {
  const normalized = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return normalized || fallback;
}

function codeText(value: unknown) {
  return text(value).replace(/\s+/g, '').toUpperCase();
}

function textFromHeaders(row: ProductSpreadsheetRow, headers: readonly string[], fallback = '') {
  for (const header of headers) {
    const value = text(row[header]);
    if (value) {
      return value;
    }
  }
  return fallback;
}

function codeTextFromHeaders(row: ProductSpreadsheetRow, headers: readonly string[]) {
  return codeText(textFromHeaders(row, headers));
}

function findCatalogOption(options: ProductCatalogOption[], name: string) {
  const normalized = name.trim();
  return options.find((option) => option.name === normalized || option.code.toUpperCase() === normalized.toUpperCase());
}

function findCatalogOptionByCode(options: ProductCatalogOption[], code: string) {
  const normalized = code.trim().toUpperCase();
  return normalized ? options.find((option) => option.code.toUpperCase() === normalized) : undefined;
}

function catalogCode(options: ProductCatalogOption[], name: string) {
  return findCatalogOption(options, name)?.code ?? '';
}

function nextCatalogCode(kind: ProductCodeCatalogKind, usedCodes: Set<string>) {
  const prefix = generatedCodePrefixes[kind];
  for (let index = 1; index < 10000; index += 1) {
    const code = `${prefix}${String(index).padStart(3, '0')}`;
    if (!usedCodes.has(code)) {
      usedCodes.add(code);
      return code;
    }
  }
  return `${prefix}${Date.now()}`;
}

function cloneCatalog(catalog: ProductCatalogDictionaries): Record<ProductCodeCatalogKind, ProductCatalogOption[]> {
  return {
    brands: [...catalog.brands],
    categories: [...catalog.categories],
    productCodeSegments: [...catalog.productCodeSegments],
    specifications: [...catalog.specifications]
  };
}

function catalogNameFromRow(
  row: ProductSpreadsheetRow,
  catalog: ProductCatalogDictionaries,
  kind: ProductCodeCatalogKind,
  fallback = ''
) {
  const { nameHeaders, codeHeaders } = catalogFieldMap[kind];
  const name = textFromHeaders(row, nameHeaders);
  if (name) {
    return name;
  }
  const code = codeTextFromHeaders(row, codeHeaders);
  if (code) {
    return findCatalogOptionByCode(catalog[kind], code)?.name ?? code;
  }
  return fallback;
}

function productSegmentNameFromRow(row: ProductSpreadsheetRow, productName: string, existing?: ProductBulkProfile) {
  return textFromHeaders(row, catalogFieldMap.productCodeSegments.nameHeaders, productName || existing?.productCodeSegment || '');
}

function profileInput(row: ProductSpreadsheetRow, existing: ProductBulkProfile | undefined, catalog: ProductCatalogDictionaries): ProductProfileInput {
  const productName = text(row.产品名称, existing?.productName ?? '未命名产品');
  const productCode = normalizeProductCodeInput(row.产品编码) || existing?.productCode || '';
  return {
    productCode,
    productName,
    brandName: catalogNameFromRow(row, catalog, 'brands', existing?.brandName ?? ''),
    category: catalogNameFromRow(row, catalog, 'categories', existing?.category ?? ''),
    productCodeSegment: productSegmentNameFromRow(row, productName, existing),
    specification: catalogNameFromRow(row, catalog, 'specifications', existing?.specification ?? '未填写'),
    productOwner: text(row.负责人, existing?.productOwner ?? catalog.owners[0]?.label ?? ''),
    lifecycleStage: text(row.生命周期, existing?.lifecycleStage ?? '准备上市'),
    productNote: text(row.产品备注, existing?.productNote ?? '')
  };
}

function productSpreadsheetHeaderRowIndex(sheetRows: unknown[][]) {
  return sheetRows.findIndex((row) => {
    const headers = new Set(row.map(spreadsheetCellText));
    return requiredTemplateHeaderSets.some((requiredHeaders) => requiredHeaders.every((header) => headers.has(header)));
  });
}

function costSpreadsheetHeaderRowIndex(sheetRows: unknown[][]) {
  return sheetRows.findIndex((row) => {
    const headers = new Set(row.map(spreadsheetCellText));
    return headers.has('产品编码') && costValueHeaders.some((header) => headers.has(header));
  });
}

function priceSpreadsheetHeaderRowIndex(sheetRows: unknown[][]) {
  return sheetRows.findIndex((row) => {
    const headers = new Set(row.map(spreadsheetCellText));
    return requiredPriceTemplateHeaderSets.some((requiredHeaders) => requiredHeaders.every((header) => headers.has(header)));
  });
}

export function hasProductSpreadsheetHeaders(sheetRows: unknown[][]) {
  return productSpreadsheetHeaderRowIndex(sheetRows) >= 0;
}

export function productSpreadsheetRowsFromSheet(sheetRows: unknown[][], sheet = '产品资料'): ProductSpreadsheetRow[] {
  const headerRowIndex = productSpreadsheetHeaderRowIndex(sheetRows);
  if (headerRowIndex < 0) {
    return [];
  }

  const headers = (sheetRows[headerRowIndex] ?? []).map(spreadsheetCellText);
  return sheetRows
    .slice(headerRowIndex + 1)
    .map((row, offset) =>
      withSource(
        headers.reduce<ProductSpreadsheetRow>((record, header, index) => {
          if (header) {
            record[header] = spreadsheetCellText(row[index]);
          }
          return record;
        }, {}),
        { sheet, row: headerRowIndex + offset + 2 }
      )
    )
    .filter((row) => recognizedProductHeaders.some((header) => spreadsheetCellText(row[header])));
}

export function productCostSpreadsheetRowsFromSheet(sheetRows: unknown[][], sheet = '成本体系'): ProductSpreadsheetRow[] {
  const headerRowIndex = costSpreadsheetHeaderRowIndex(sheetRows);
  if (headerRowIndex < 0) {
    return [];
  }

  const headers = (sheetRows[headerRowIndex] ?? []).map(spreadsheetCellText);
  return sheetRows
    .slice(headerRowIndex + 1)
    .map((row, offset) =>
      withSource(
        headers.reduce<ProductSpreadsheetRow>((record, header, index) => {
          if (header) {
            record[header] = spreadsheetCellText(row[index]);
          }
          return record;
        }, {}),
        { sheet, row: headerRowIndex + offset + 2 }
      )
    )
    .filter((row) => recognizedCostHeaders.some((header) => spreadsheetCellText(row[header])));
}

export function productPriceSpreadsheetRowsFromSheet(sheetRows: unknown[][], sheet = '价格体系'): ProductSpreadsheetRow[] {
  const headerRowIndex = priceSpreadsheetHeaderRowIndex(sheetRows);
  if (headerRowIndex < 0) {
    return [];
  }

  const headers = (sheetRows[headerRowIndex] ?? []).map(spreadsheetCellText);
  return sheetRows
    .slice(headerRowIndex + 1)
    .map((row, offset) =>
      withSource(
        headers.reduce<ProductSpreadsheetRow>((record, header, index) => {
        if (header) {
          record[header] = spreadsheetCellText(row[index]);
        }
        return record;
        }, {}),
        { sheet, row: headerRowIndex + offset + 2 }
      )
    )
    .filter((row) => recognizedPriceHeaders.some((header) => spreadsheetCellText(row[header])));
}

export function productRowsForExport(products: ProductBulkProfile[], catalog: ProductCatalogDictionaries) {
  return products.map((product) => ({
    产品编码: product.productCode,
    产品名称: product.productName,
    品牌: product.brandName,
    品牌编码: catalogCode(catalog.brands, product.brandName),
    品类: product.category,
    品类编码: catalogCode(catalog.categories, product.category),
    产品: product.productCodeSegment,
    产品参数编码: catalogCode(catalog.productCodeSegments, product.productCodeSegment),
    规格: product.specification,
    规格编码: catalogCode(catalog.specifications, product.specification),
    负责人: product.productOwner,
    生命周期: product.lifecycleStage,
    产品备注: product.productNote
  }));
}

function latestSnapshotVersion(versions: SnapshotVersionLike[] | undefined) {
  return versions?.[0];
}

function snapshotNumeric(version: SnapshotVersionLike | undefined, key: string) {
  const value = version?.snapshot?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function snapshotNumber(version: SnapshotVersionLike | undefined, key: string) {
  return snapshotNumeric(version, key) ?? '';
}

function snapshotCostNumber(version: SnapshotVersionLike | undefined, key: string, fallbackKey?: string) {
  return snapshotNumeric(version, key) ?? (fallbackKey ? snapshotNumeric(version, fallbackKey) : undefined) ?? '';
}

function snapshotText(version: SnapshotVersionLike | undefined, key: keyof SnapshotVersionLike) {
  const value = version?.[key];
  return typeof value === 'string' ? value : '';
}

function formula(value: string, format?: string): WorkbookCell {
  return format ? { type: 'Formula', value, format } : { type: 'Formula', value };
}

function sheetColumns(headers: readonly string[]) {
  return headers.map((header) => ({ width: Math.max(14, header.length + 8) }));
}

function costRowForProduct(product: ProductBulkProfile, detail: ProductFinancialDetailLike | undefined, rowNumber: number): WorkbookCell[] {
  const costVersion = latestSnapshotVersion(detail?.costVersions);
  const minimumUnitCost = formula(`=IF(COUNTA(F${rowNumber}:I${rowNumber})=0,"",SUM(F${rowNumber}:I${rowNumber}))`, '0.00');
  const packagingCost = formula(`=IF(COUNTA(L${rowNumber}:N${rowNumber})=0,"",SUM(L${rowNumber}:N${rowNumber}))`, '0.00');
  const factoryCost = formula(`=IF(COUNTA(J${rowNumber},K${rowNumber},O${rowNumber})=0,"",ROUND(J${rowNumber}*K${rowNumber}+O${rowNumber},2))`, '0.00');
  const onlineCost = formula(`=IF(D${rowNumber}="","",ROUND(D${rowNumber}+P${rowNumber},2))`, '0.00');
  const otherCost = snapshotCostNumber(costVersion, 'otherCost', 'otherMaterialCost');
  const legacyLossCost = snapshotNumber(costVersion, 'lossCost');
  const savedMinimumUnitCost = snapshotCostNumber(costVersion, 'minimumUnitCost', 'materialCost');
  return [
    product.productCode,
    product.productName,
    snapshotText(costVersion, 'effectiveFrom'),
    factoryCost,
    onlineCost,
    snapshotNumber(costVersion, 'innerMaterialCost'),
    snapshotNumber(costVersion, 'processingCost'),
    snapshotNumber(costVersion, 'innerPackagingCost'),
    otherCost === '' ? legacyLossCost : otherCost,
    savedMinimumUnitCost === '' ? minimumUnitCost : savedMinimumUnitCost,
    snapshotNumber(costVersion, 'quantitySpec'),
    snapshotNumber(costVersion, 'innerBoxCost'),
    snapshotNumber(costVersion, 'shippingBoxCost'),
    snapshotNumber(costVersion, 'otherPackagingCost'),
    packagingCost,
    snapshotNumber(costVersion, 'expressCost'),
    snapshotText(costVersion, 'changeReason')
  ];
}

function priceRowForProduct(product: ProductBulkProfile, detail: ProductFinancialDetailLike | undefined, rowNumber: number): WorkbookCell[] {
  const priceVersion = latestSnapshotVersion(detail?.priceVersions);
  const costVersion = latestSnapshotVersion(detail?.costVersions);
  const expectedDealRate = snapshotNumeric(priceVersion, 'expectedDealRate') ?? snapshotNumeric(priceVersion, 'standardPriceDiscount') ?? defaultStandardPriceDiscount;
  const supplyPrice = snapshotNumeric(priceVersion, 'supplyPrice') ?? snapshotNumeric(priceVersion, 'channelGuidancePrice') ?? '';
  return [
    product.productCode,
    product.productName,
    snapshotText(priceVersion, 'effectiveFrom'),
    snapshotNumber(costVersion, 'onlineCost') || snapshotNumber(costVersion, 'estimatedBomCost'),
    snapshotNumber(priceVersion, 'msrp'),
    expectedDealRate,
    formula(`=IF(E${rowNumber}="","",ROUND(E${rowNumber}*F${rowNumber},2))`, '0.00'),
    formula(`=IF(OR(E${rowNumber}="",D${rowNumber}=""),"",ROUND((E${rowNumber}-D${rowNumber})/E${rowNumber}*100,1))`, '0.0%'),
    formula(`=IF(OR(G${rowNumber}="",D${rowNumber}=""),"",ROUND((G${rowNumber}-D${rowNumber})/G${rowNumber}*100,1))`, '0.0%'),
    snapshotNumber(costVersion, 'factoryCost') || snapshotNumber(costVersion, 'estimatedBomCost'),
    formula(`=E${rowNumber}`, '0.00'),
    formula(`=G${rowNumber}`, '0.00'),
    supplyPrice,
    formula(`=IF(OR(M${rowNumber}="",J${rowNumber}=""),"",ROUND((M${rowNumber}-J${rowNumber})/M${rowNumber}*100,1))`, '0.0%'),
    formula(`=IF(OR(L${rowNumber}="",M${rowNumber}=""),"",ROUND((L${rowNumber}-M${rowNumber})/L${rowNumber}*100,1))`, '0.0%'),
    snapshotText(priceVersion, 'changeReason')
  ];
}

export function buildProductMaintenanceWorkbook(
  products: ProductBulkProfile[],
  catalog: ProductCatalogDictionaries,
  detailsById: Record<string, ProductFinancialDetailLike | undefined> = {},
  options: ProductMaintenanceWorkbookOptions = {}
): ProductMaintenanceWorkbookSheet[] {
  const productRows = productRowsForExport(products, catalog);
  const standardPriceDiscount = options.standardPriceDiscount ?? defaultStandardPriceDiscount;
  return [
    {
      sheet: '产品资料',
      data: [
        [...productExportHeaders],
        ...productRows.map((row) => productExportHeaders.map((header) => spreadsheetCellText(row[header])))
      ],
      columns: sheetColumns(productExportHeaders)
    },
    {
      sheet: '成本体系',
      data: [
        [...productCostExportHeaders],
        ...products.map((product, index) => costRowForProduct(product, detailsById[product.productId], index + 2))
      ],
      columns: sheetColumns(productCostExportHeaders)
    },
    {
      sheet: '价格体系',
      data: [
        [...productPriceExportHeaders],
        ...products.map((product, index) => priceRowForProduct(product, detailsById[product.productId], index + 2))
      ],
      columns: sheetColumns(productPriceExportHeaders)
    },
    {
      sheet: '导出参数',
      data: [
        [...productParameterExportHeaders],
        ['默认预计成交折扣', standardPriceDiscount, '价格体系每行都可以单独调整该折扣，默认按 85% 生成预计成交价。']
      ],
      columns: sheetColumns(productParameterExportHeaders)
    }
  ];
}

function numberFromSpreadsheetCell(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  const raw = spreadsheetCellText(value);
  if (!raw) {
    return null;
  }
  const isPercent = raw.endsWith('%');
  const parsed = Number(raw.replace(/%$/, ''));
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return isPercent ? parsed / 100 : parsed;
}

function roundedMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function cellInputFromHeaders(row: ProductSpreadsheetRow, headers: readonly string[]) {
  return textFromHeaders(row, headers);
}

function legacyCostTotal(row: ProductSpreadsheetRow) {
  const hasLegacyAggregateColumns = Boolean(spreadsheetCellText(row.原料成本) || spreadsheetCellText(row.包材成本) || spreadsheetCellText(row.测算成本));
  if (!hasLegacyAggregateColumns) {
    return null;
  }
  const legacyMaterialCost = numberFromSpreadsheetCell(row.原料成本);
  const legacyPackagingCost = numberFromSpreadsheetCell(row.包材成本);
  const legacyProcessingCost = numberFromSpreadsheetCell(row.加工成本);
  const legacyLossCost = numberFromSpreadsheetCell(row.损耗成本);
  const legacyValues = [legacyMaterialCost, legacyPackagingCost, legacyProcessingCost, legacyLossCost].filter((value): value is number => value !== null);
  if (legacyValues.length === 0) {
    return null;
  }
  return legacyValues.reduce((sum, value) => sum + (value ?? 0), 0);
}

function costInputsFromSpreadsheetRow(row: ProductSpreadsheetRow): Partial<CostSheetCellInputs> {
  const factoryCostInput = cellInputFromHeaders(row, ['出厂成本', '测算成本']);
  const legacyFactoryCost = legacyCostTotal(row);
  return {
    innerMaterialCost: cellInputFromHeaders(row, ['内料成本']),
    processingCost: cellInputFromHeaders(row, ['加工费用', '加工成本']),
    innerPackagingCost: cellInputFromHeaders(row, ['内包装成本']),
    otherCost: cellInputFromHeaders(row, ['其他成本', '损耗成本']),
    minimumUnitCost: cellInputFromHeaders(row, ['总最小单位成本', '原物料成本', '原料成本']),
    quantitySpec: cellInputFromHeaders(row, ['箱规/盒规']),
    innerBoxCost: cellInputFromHeaders(row, ['内盒成本']),
    shippingBoxCost: cellInputFromHeaders(row, ['快递箱成本']),
    otherPackagingCost: cellInputFromHeaders(row, ['其他包材成本']),
    packagingCost: cellInputFromHeaders(row, ['总包材成本', '包装成本', '包材成本']),
    expressCost: cellInputFromHeaders(row, ['快递成本']),
    factoryCost: factoryCostInput || numberInputText(legacyFactoryCost),
    onlineCost: cellInputFromHeaders(row, ['线上成本'])
  };
}

function numberInputText(value: number | null) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function costInputHasValue(inputs: Partial<CostSheetCellInputs>, key: keyof CostSheetCellInputs) {
  return Boolean(inputs[key]?.trim());
}

function assignCalculatedCostInput(input: Record<string, number | string>, key: string, value: number | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    input[key] = value;
  }
}

function indexUniqueProductsByCode(products: ProductBulkProfile[]) {
  const productsByCode = new Map<string, ProductBulkProfile>();
  const duplicateCodes = new Set<string>();

  for (const product of products) {
    const productCode = normalizeProductCodeInput(product.productCode);
    if (!productCode || duplicateCodes.has(productCode)) {
      continue;
    }
    if (productsByCode.has(productCode)) {
      productsByCode.delete(productCode);
      duplicateCodes.add(productCode);
      continue;
    }
    productsByCode.set(productCode, product);
  }

  return { productsByCode, duplicateCodes };
}

export function buildProductFinancialImportPlan(
  costRows: ProductSpreadsheetRow[],
  priceRows: ProductSpreadsheetRow[],
  existingProducts: ProductBulkProfile[]
): ProductFinancialImportPlan {
  const { productsByCode, duplicateCodes } = indexUniqueProductsByCode(existingProducts);
  const costVersionsToCreate: ProductFinancialImportPlan['costVersionsToCreate'] = [];
  const priceVersionsToCreate: ProductFinancialImportPlan['priceVersionsToCreate'] = [];
  let skippedRows = 0;

  for (const row of costRows) {
    const productCode = normalizeProductCodeInput(row.产品编码);
    const product = productsByCode.get(productCode);
    const costInputs = costInputsFromSpreadsheetRow(row);
    const hasCostInput = costSheetCellKeys.some((key) => Boolean(costInputs[key]?.trim()));
    const costCalculation = calculateCostSheetRow(costInputs, defaultCostSheetFormulas);
    const factoryCost = costCalculation.values.factoryCost;
    if (duplicateCodes.has(productCode) || !product || !hasCostInput || typeof factoryCost !== 'number') {
      skippedRows += 1;
      continue;
    }
    const estimatedBomCost = factoryCost;
    const onlineCost = typeof costCalculation.values.onlineCost === 'number' ? costCalculation.values.onlineCost : estimatedBomCost;
    const minimumUnitInputKeys: Array<keyof CostSheetCellInputs> = ['innerMaterialCost', 'processingCost', 'innerPackagingCost', 'otherCost'];
    const packagingInputKeys: Array<keyof CostSheetCellInputs> = ['innerBoxCost', 'shippingBoxCost', 'otherPackagingCost'];
    const hasMinimumUnitBasis = costInputHasValue(costInputs, 'minimumUnitCost') || minimumUnitInputKeys.some((key) => costInputHasValue(costInputs, key));
    const hasPackagingBasis = costInputHasValue(costInputs, 'packagingCost') || packagingInputKeys.some((key) => costInputHasValue(costInputs, key));
    const hasFactoryBasis = costInputHasValue(costInputs, 'factoryCost') || hasMinimumUnitBasis || costInputHasValue(costInputs, 'quantitySpec') || hasPackagingBasis;
    const hasOnlineBasis = costInputHasValue(costInputs, 'onlineCost') || hasFactoryBasis || costInputHasValue(costInputs, 'expressCost');
    const input: Record<string, number | string> = {
      effectiveFrom: text(row.生效日期, new Date().toISOString().slice(0, 10)),
      estimatedBomCost,
      factoryCost: estimatedBomCost,
      offlineCost: estimatedBomCost,
      changeReason: text(row.变更原因, '批量维护测算成本')
    };
    if (hasOnlineBasis) {
      assignCalculatedCostInput(input, 'onlineCost', onlineCost);
    }
    if (hasMinimumUnitBasis) {
      assignCalculatedCostInput(input, 'materialCost', costCalculation.values.minimumUnitCost);
      assignCalculatedCostInput(input, 'minimumUnitCost', costCalculation.values.minimumUnitCost);
    }
    for (const key of minimumUnitInputKeys) {
      if (costInputHasValue(costInputs, key)) {
        assignCalculatedCostInput(input, key, costCalculation.values[key]);
      }
    }
    if (costInputHasValue(costInputs, 'quantitySpec')) {
      assignCalculatedCostInput(input, 'quantitySpec', costCalculation.values.quantitySpec);
    }
    if (hasPackagingBasis) {
      assignCalculatedCostInput(input, 'packagingCost', costCalculation.values.packagingCost);
    }
    for (const key of packagingInputKeys) {
      if (costInputHasValue(costInputs, key)) {
        assignCalculatedCostInput(input, key, costCalculation.values[key]);
      }
    }
    if (costInputHasValue(costInputs, 'expressCost')) {
      assignCalculatedCostInput(input, 'expressCost', costCalculation.values.expressCost);
    }
    costVersionsToCreate.push(
      withProductCode(
        withSource(
          {
            productId: product.productId,
            input
          },
          sourceWithField(row, '成本体系', '出厂成本')
        ),
        product.productCode
      )
    );
  }

  for (const row of priceRows) {
    const productCode = normalizeProductCodeInput(row.产品编码);
    const product = productsByCode.get(productCode);
    const msrp = numberFromSpreadsheetCell(row.线上建议零售价) ?? numberFromSpreadsheetCell(row.建议零售价);
    const expectedDealRate = numberFromSpreadsheetCell(row.预计成交折扣) ?? numberFromSpreadsheetCell(row.标准售价折扣) ?? defaultStandardPriceDiscount;
    const expectedDealPrice =
      numberFromSpreadsheetCell(row.线上预计成交价) ??
      numberFromSpreadsheetCell(row.预计终端成交价) ??
      numberFromSpreadsheetCell(row.标准售价) ??
      (msrp === null ? null : roundedMoney(msrp * expectedDealRate));
    const supplyPrice = numberFromSpreadsheetCell(row.供货价) ?? numberFromSpreadsheetCell(row.渠道指导价);
    if (duplicateCodes.has(productCode) || !product || msrp === null || expectedDealPrice === null || supplyPrice === null) {
      skippedRows += 1;
      continue;
    }
    priceVersionsToCreate.push(
      withProductCode(
        withSource(
          {
            productId: product.productId,
            input: {
              effectiveFrom: text(row.生效日期, new Date().toISOString().slice(0, 10)),
              msrp,
              expectedDealRate,
              expectedDealPrice,
              standardPrice: expectedDealPrice,
              supplyPrice,
              channelGuidancePrice: supplyPrice,
              changeReason: text(row.变更原因, '批量维护价格体系')
            }
          },
          sourceWithField(row, '价格体系', '线上建议零售价')
        ),
        product.productCode
      )
    );
  }

  return { costVersionsToCreate, priceVersionsToCreate, skippedRows };
}

export function buildProductImportPlan(
  spreadsheetRows: ProductSpreadsheetRow[],
  existingProducts: ProductBulkProfile[],
  catalog: ProductCatalogDictionaries
): ProductImportPlan {
  const workingCatalog = cloneCatalog(catalog);
  const usedCodesByKind = Object.fromEntries(
    (Object.keys(workingCatalog) as ProductCodeCatalogKind[]).map((kind) => [kind, new Set(workingCatalog[kind].map((option) => option.code.toUpperCase()))])
  ) as Record<ProductCodeCatalogKind, Set<string>>;
  const { productsByCode: existingByCode, duplicateCodes: duplicateExistingCodes } = indexUniqueProductsByCode(existingProducts);
  const uploadedCodeCounts = new Map<string, number>();
  const catalogOptionsToCreate: ProductCatalogCreation[] = [];
  const catalogOptionsToUpdate: ProductCatalogUpdate[] = [];
  const productsToUpdate: ProductImportPlan['productsToUpdate'] = [];
  const productsToCreate: ProductProfileInput[] = [];
  const queuedCatalogUpdates = new Set<string>();
  let skippedRows = 0;

  function catalogSourceField(kind: ProductCodeCatalogKind) {
    return catalogFieldMap[kind].nameHeaders[0] ?? '产品资料';
  }

  function queueCatalogUpdate(kind: ProductCodeCatalogKind, option: ProductCatalogOption, input: ProductCatalogUpdate['input'], source: ProductImportSource) {
    const updateKey = `${kind}:${option.id}`;
    if (!queuedCatalogUpdates.has(updateKey)) {
      catalogOptionsToUpdate.push(withSource({ kind, optionId: option.id, input }, source));
      queuedCatalogUpdates.add(updateKey);
    } else {
      const existingUpdate = catalogOptionsToUpdate.find((update) => update.kind === kind && update.optionId === option.id);
      if (existingUpdate) {
        existingUpdate.input = input;
        withSource(existingUpdate, source);
      }
    }
  }

  function ensureCatalogOption(kind: ProductCodeCatalogKind, row: ProductSpreadsheetRow, owner: string, preferredName?: string, preferredCode?: string) {
    const { nameHeaders, codeHeaders } = catalogFieldMap[kind];
    const name = text(preferredName, textFromHeaders(row, nameHeaders, codeTextFromHeaders(row, codeHeaders)));
    if (!name) {
      return;
    }
    const requestedCode = codeText(preferredCode) || codeTextFromHeaders(row, codeHeaders);
    const usedCodes = usedCodesByKind[kind];
    const source = sourceWithField(row, '产品资料', catalogSourceField(kind));
    const existingByCode = requestedCode ? findCatalogOptionByCode(workingCatalog[kind], requestedCode) : undefined;
    if (existingByCode) {
      const input = { name, code: requestedCode, owner, status: '启用' };
      if (existingByCode.name !== name || existingByCode.code.toUpperCase() !== requestedCode || existingByCode.status !== '启用') {
        queueCatalogUpdate(kind, existingByCode, input, source);
        Object.assign(existingByCode, input);
      }
      return;
    }

    const existingByName = findCatalogOption(workingCatalog[kind], name);
    if (existingByName) {
      if (requestedCode && existingByName.code.toUpperCase() !== requestedCode && !usedCodes.has(requestedCode)) {
        const previousCode = existingByName.code.toUpperCase();
        const input = { name, code: requestedCode, owner, status: '启用' };
        usedCodes.delete(previousCode);
        usedCodes.add(requestedCode);
        queueCatalogUpdate(kind, existingByName, input, source);
        Object.assign(existingByName, input);
      }
      return;
    }

    const code = requestedCode && !usedCodes.has(requestedCode) ? requestedCode : nextCatalogCode(kind, usedCodes);
    usedCodes.add(code);
    const option: ProductCatalogOption = {
      id: `${kind.toUpperCase()}-IMPORT-${workingCatalog[kind].length + 1}`,
      kind,
      name,
      code,
      owner,
      status: '启用'
    };
    workingCatalog[kind].push(option);
    catalogOptionsToCreate.push(withSource({ kind, input: { name, code, owner, status: '启用' } }, source));
  }

  for (const row of spreadsheetRows) {
    const productCode = normalizeProductCodeInput(row.产品编码);
    if (productCode) {
      uploadedCodeCounts.set(productCode, (uploadedCodeCounts.get(productCode) ?? 0) + 1);
    }
  }

  for (const row of spreadsheetRows) {
    const productCodeValidation = validateProductCodeInput(row.产品编码);
    const productCode = productCodeValidation.productCode;

    if (productCodeValidation.error) {
      skippedRows += 1;
      continue;
    }
    if ((uploadedCodeCounts.get(productCode) ?? 0) > 1) {
      skippedRows += 1;
      continue;
    }
    if (duplicateExistingCodes.has(productCode)) {
      skippedRows += 1;
      continue;
    }

    const existing = existingByCode.get(productCode);
    const input = profileInput(row, existing, catalog);

    ensureCatalogOption('brands', row, input.productOwner, input.brandName);
    ensureCatalogOption('categories', row, input.productOwner, input.category);
    ensureCatalogOption('productCodeSegments', row, input.productOwner, input.productCodeSegment, codeTextFromHeaders(row, catalogFieldMap.productCodeSegments.codeHeaders) || productNameInitialCode(input.productName));
    ensureCatalogOption('specifications', row, input.productOwner, input.specification);

    if (existing) {
      productsToUpdate.push(withSource({ productId: existing.productId, input }, sourceWithField(row, '产品资料', '产品编码')));
    } else {
      productsToCreate.push(withSource(input, sourceWithField(row, '产品资料', '产品编码')));
    }
  }

  return { catalogOptionsToCreate, catalogOptionsToUpdate, productsToUpdate, productsToCreate, skippedRows };
}

function materializeSource(value: unknown, fallback: ProductImportSource): ProductImportSource {
  return sourceOf(value) ?? fallback;
}

function materializeCatalogCreate(operation: ProductCatalogCreation) {
  return {
    kind: operation.kind,
    input: operation.input,
    source: materializeSource(operation, { sheet: '产品资料', row: 0 })
  };
}

function materializeCatalogUpdate(operation: ProductCatalogUpdate) {
  return {
    kind: operation.kind,
    optionId: operation.optionId,
    input: operation.input,
    source: materializeSource(operation, { sheet: '产品资料', row: 0 })
  };
}

function materializeProductUpdate(operation: ProductImportPlan['productsToUpdate'][number]) {
  return {
    productId: operation.productId,
    input: operation.input,
    source: materializeSource(operation, { sheet: '产品资料', row: 0, field: '产品编码' })
  };
}

function materializeFinancialOperation(operation: ProductFinancialImportPlan['costVersionsToCreate'][number], fallback: ProductImportSource) {
  const productCode = operation.productCode ?? hiddenProductCode(operation);
  return {
    ...(operation.productId ? { productId: operation.productId } : {}),
    ...(productCode ? { productCode } : {}),
    input: operation.input,
    source: materializeSource(operation, fallback)
  };
}

export function buildProductWorkbookImportRequest(productPlan: ProductImportPlan, financialPlan: ProductFinancialImportPlan) {
  return {
    productPlan: {
      catalogOptionsToCreate: productPlan.catalogOptionsToCreate.map(materializeCatalogCreate),
      catalogOptionsToUpdate: productPlan.catalogOptionsToUpdate.map(materializeCatalogUpdate),
      productsToCreate: productPlan.productsToCreate.map((input) => ({
        input,
        source: materializeSource(input, { sheet: '产品资料', row: 0, field: '产品编码' })
      })),
      productsToUpdate: productPlan.productsToUpdate.map(materializeProductUpdate),
      skippedRows: productPlan.skippedRows
    },
    financialPlan: {
      costVersionsToCreate: financialPlan.costVersionsToCreate.map((operation) =>
        materializeFinancialOperation(operation, { sheet: '成本体系', row: 0, field: '出厂成本' })
      ),
      priceVersionsToCreate: financialPlan.priceVersionsToCreate.map((operation) =>
        materializeFinancialOperation(operation, { sheet: '价格体系', row: 0, field: '线上建议零售价' })
      ),
      skippedRows: financialPlan.skippedRows
    }
  };
}
