import type { WaterfallStep } from '@bc/ProfitWaterfall';
import type { AuditEntry, VersionNode } from '@ds';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '../client';
import type { ApiResponse } from '../types';
import type { OwnerOption } from './users';

const CENTER_READ_CACHE_TTL_MS = 30_000;
const CATALOG_READ_CACHE_TTL_MS = 60_000;

export type ProductCatalogKind = 'brands' | 'categories' | 'specifications' | 'lifecycleStages';

export interface ProductCatalogOption {
  id: string;
  kind?: ProductCatalogKind;
  name: string;
  code: string;
  owner?: string;
  status: string;
}

export interface ProductCatalogDictionaries {
  brands: ProductCatalogOption[];
  categories: ProductCatalogOption[];
  specifications: ProductCatalogOption[];
  lifecycleStages: ProductCatalogOption[];
  owners: OwnerOption[];
  salesUnitOwners?: OwnerOption[];
}

export interface ProductRecord {
  productId: string;
  productCode: string;
  productName: string;
  brandName?: string | null;
  specification: string;
  category: string;
  unit: string;
  lifecycleStage: string;
  productOwner: string;
  isSellable: boolean;
  isStockManaged: boolean;
  isCostRequired: boolean;
  productNote?: string | null;
  status: string;
  archivedAt?: string;
  archivedBy?: string;
  archiveReason?: string;
  createdAt?: string;
  updatedAt?: string;
  canHardDelete?: boolean;
  deleteMode?: 'archived' | 'hard_deleted';
  hasReferences?: boolean;
}

export interface NormalizedProductRecord extends ProductRecord {
  brandName: string;
  productNote: string;
}

export type ProductListRecord = Omit<NormalizedProductRecord, 'isCostRequired'>;

export interface ProductListProjection {
  product: ProductListRecord;
  latestCostVersion?: VersionNode;
  latestPriceVersion?: VersionNode;
}

export interface ProductRelationRecord {
  relationId: string;
  productId: string;
  relatedProductId: string;
  relatedProductCode: string;
  relatedProductName: string;
  relatedSpecification: string;
}

export interface ProductKpi {
  currentBomCost: number | null;
  floorPrice: number | null;
  standardPrice: number | null;
  totalStock: number | null;
  stockWarning: boolean;
  qty30d: number | null;
  grossProfit30d: number | null;
  grossProfitTrend: number | null;
}

export interface ProductTableRow extends Record<string, unknown> {
  createdAt?: string;
}

export interface ProductInventoryByWarehouseRecord extends Record<string, unknown> {
  warehouseId: string;
  warehouseName: string;
  cutoffDate?: string;
  productId: string;
  productCode: string;
  productName: string;
  pieceQuantity?: number | null;
  boxQuantity?: number | null;
  expiryDate?: string | null;
  status?: string;
  currentCost?: number | null;
  remainingValue?: number | null;
}

export interface ProductSalesTrendPoint {
  month: string;
  quantity: number;
  netSales: number;
  grossProfit: number;
}

export interface ProductDetail {
  product: NormalizedProductRecord;
  kpi: ProductKpi;
  monthClose?: {
    month: string;
    status: string;
    locked: boolean;
    reason: string;
  };
  costVersions: VersionNode[];
  priceVersions: VersionNode[];
  relatedSalesUnits: ProductTableRow[];
  productRelations: ProductRelationRecord[];
  inventoryByWarehouse: ProductInventoryByWarehouseRecord[];
  salesTrend?: ProductSalesTrendPoint[];
  profitSteps?: WaterfallStep[];
  auditLog?: AuditEntry[];
}

export type ProductDetailResponse = Omit<Partial<ProductDetail>, 'product'> & { product: ProductRecord };

export interface ProductReadinessRecord {
  productId: string;
  costVersionCount: number;
  priceVersionCount: number;
  updatedAt: string;
}

export type ProductTabKey = 'overview' | 'cost' | 'price' | 'sales-units' | 'inventory' | 'sales-trend' | 'audit-log';

export function normalizeProductRecord(product: ProductRecord): NormalizedProductRecord {
  return {
    ...product,
    brandName: product.brandName ?? '',
    productNote: product.productNote ?? ''
  };
}

function snapshotNumber(version: VersionNode | undefined, key: string) {
  const value = version?.snapshot?.[key];
  return typeof value === 'number' ? value : null;
}

export function withProductDetailDefaults(detail: Omit<Partial<ProductDetail>, 'product'> & { product: ProductRecord }): ProductDetail {
  const costVersions = detail.costVersions ?? [];
  const priceVersions = detail.priceVersions ?? [];
  const inventoryByWarehouse = detail.inventoryByWarehouse ?? [];
  const hasInventorySource = Array.isArray(detail.inventoryByWarehouse);
  const totalStock = hasInventorySource
    ? inventoryByWarehouse.reduce(
        (sum, row) => sum + (typeof row.pieceQuantity === 'number' && Number.isFinite(row.pieceQuantity) ? row.pieceQuantity : 0),
        0
      )
    : null;
  const currentCost = costVersions[0];
  const currentPrice = priceVersions[0];
  return {
    product: {
      ...normalizeProductRecord(detail.product),
      isSellable: detail.product.isSellable ?? true,
      isStockManaged: detail.product.isStockManaged ?? true,
      isCostRequired: detail.product.isCostRequired ?? true,
      productNote: detail.product.productNote ?? '',
      unit: detail.product.unit ?? '箱'
    },
    kpi: {
      currentBomCost: snapshotNumber(currentCost, 'factoryCost') ?? snapshotNumber(currentCost, 'estimatedBomCost'),
      floorPrice: snapshotNumber(currentPrice, 'floorPrice'),
      standardPrice: snapshotNumber(currentPrice, 'expectedDealPrice') ?? snapshotNumber(currentPrice, 'standardPrice'),
      totalStock,
      stockWarning: inventoryByWarehouse.some((row) => row.status === '库存预警'),
      qty30d: null,
      grossProfit30d: null,
      grossProfitTrend: null,
      ...detail.kpi,
      ...(hasInventorySource
        ? {
            totalStock,
            stockWarning: inventoryByWarehouse.some((row) => row.status === '库存预警')
          }
        : {})
    },
    costVersions,
    priceVersions,
    relatedSalesUnits: detail.relatedSalesUnits ?? [],
    productRelations: detail.productRelations ?? [],
    inventoryByWarehouse,
    ...(detail.monthClose ? { monthClose: detail.monthClose } : {}),
    ...(detail.salesTrend?.length ? { salesTrend: detail.salesTrend } : {}),
    ...(detail.profitSteps?.length ? { profitSteps: detail.profitSteps } : {}),
    ...(detail.auditLog?.length ? { auditLog: detail.auditLog } : {})
  };
}

export function generateProductCodePrefixFromCatalog(
  catalog: ProductCatalogDictionaries,
  brandName: string,
  categoryName: string,
  productName: string,
  specification: string
) {
  const brand = findCatalogOptionByNameOrCode(catalog.brands, brandName);
  const category = findCatalogOptionByNameOrCode(catalog.categories, categoryName);
  const spec = findCatalogOptionByNameOrCode(catalog.specifications, specification);
  return [brand?.code, category?.code, productNameInitialCode(productName), spec?.code ?? productNameInitialCode(specification)]
    .map((part) => String(part ?? '').trim().toUpperCase())
    .filter(Boolean)
    .join('-');
}

const pinyinInitialBoundaries = [
  ['A', '阿'],
  ['B', '芭'],
  ['C', '嚓'],
  ['D', '咑'],
  ['E', '妸'],
  ['F', '发'],
  ['G', '旮'],
  ['H', '哈'],
  ['J', '击'],
  ['K', '喀'],
  ['L', '垃'],
  ['M', '妈'],
  ['N', '拿'],
  ['O', '噢'],
  ['P', '啪'],
  ['Q', '七'],
  ['R', '然'],
  ['S', '撒'],
  ['T', '他'],
  ['W', '挖'],
  ['X', '昔'],
  ['Y', '压'],
  ['Z', '匝']
] as const;

const pinyinCollator = new Intl.Collator('zh-CN-u-co-pinyin');

function findCatalogOptionByNameOrCode(options: ProductCatalogOption[], value: string) {
  const normalized = value.trim();
  return options.find((item) => item.name === normalized || item.code.toUpperCase() === normalized.toUpperCase());
}

function characterInitial(character: string) {
  if (/^[a-z0-9]$/i.test(character)) {
    return character.toUpperCase();
  }
  if (!/[\u3400-\u9fff]/.test(character)) {
    return '';
  }
  let initial = 'Z';
  for (const [letter, boundary] of pinyinInitialBoundaries) {
    if (pinyinCollator.compare(character, boundary) >= 0) {
      initial = letter;
    } else {
      break;
    }
  }
  return initial;
}

export function productNameInitialCode(value: string) {
  return Array.from(value).map(characterInitial).join('').replace(/[^A-Z0-9]/g, '');
}

export function nextProductCodeSequence(existingProductCodes: string[], prefix: string) {
  const nextSequence = existingProductCodes.reduce((max, productCode) => {
    const match = productCode.match(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`));
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return nextSequence + 1;
}

export function previewProductCode(
  catalog: ProductCatalogDictionaries,
  brandName: string,
  categoryName: string,
  productName: string,
  specification: string,
  existingProductCodes: string[]
) {
  const prefix = generateProductCodePrefixFromCatalog(catalog, brandName, categoryName, productName, specification);
  return [prefix, String(nextProductCodeSequence(existingProductCodes, prefix)).padStart(3, '0')].filter(Boolean).join('-');
}

export function emptyProductCatalog(): ProductCatalogDictionaries {
  return {
    brands: [],
    categories: [],
    specifications: [],
    lifecycleStages: [],
    owners: [],
    salesUnitOwners: []
  };
}

export async function listProducts(): Promise<ApiResponse<ProductListRecord[]>> {
  const response = await apiGet<ProductRecord[]>('/products', { cacheTtlMs: CENTER_READ_CACHE_TTL_MS });
  return { ...response, data: response.data.map(normalizeProductRecord) };
}

export async function listProductListProjections(): Promise<ApiResponse<ProductListProjection[]>> {
  const response = await apiGet<Array<{
    product: ProductRecord;
    latestCostVersion?: VersionNode;
    latestPriceVersion?: VersionNode;
  }>>('/products/list-projection', { cacheTtlMs: CENTER_READ_CACHE_TTL_MS });
  return {
    ...response,
    data: response.data.map((row) => ({
      ...row,
      product: normalizeProductRecord(row.product)
    }))
  };
}

export function listProductReadiness(): Promise<ApiResponse<ProductReadinessRecord[]>> {
  return apiGet('/products-readiness');
}

export function getProduct(productId: string): Promise<ApiResponse<ProductDetailResponse | null>> {
  return apiGet(`/products/${encodeURIComponent(productId)}`, { cacheTtlMs: CENTER_READ_CACHE_TTL_MS });
}

export function getProductCostVersions(productId: string): Promise<ApiResponse<VersionNode[]>> {
  return apiGet(`/products/${encodeURIComponent(productId)}/cost-versions`);
}

export function getProductPriceVersions(productId: string): Promise<ApiResponse<VersionNode[]>> {
  return apiGet(`/products/${encodeURIComponent(productId)}/price-versions`);
}

export function listSalesUnits(productId?: string): Promise<ApiResponse<ProductTableRow[]>> {
  const query = productId ? `?productId=${encodeURIComponent(productId)}` : '';
  return apiGet(`/sales-units${query}`, { cacheTtlMs: CENTER_READ_CACHE_TTL_MS });
}

/** Canonical unified goods master-data API. Legacy sales-unit calls remain for transition-only screens. */
export function listGoods(): Promise<ApiResponse<ProductTableRow[]>> {
  return apiGet('/goods', { cacheTtlMs: CENTER_READ_CACHE_TTL_MS });
}

export function listGoodsProductOptions(): Promise<ApiResponse<ProductListRecord[]>> {
  return apiGet('/goods/product-options', { cacheTtlMs: CENTER_READ_CACHE_TTL_MS });
}

export function createGoods(input: Record<string, unknown>): Promise<ApiResponse<ProductTableRow>> {
  return apiPost('/goods', input);
}

export function updateGoods(goodsId: string, input: Record<string, unknown>): Promise<ApiResponse<ProductTableRow>> {
  return apiPatch(`/goods/${encodeURIComponent(goodsId)}`, input);
}

export function deleteGoods(goodsId: string): Promise<ApiResponse<ProductTableRow | null>> {
  return apiDelete(`/goods/${encodeURIComponent(goodsId)}`);
}

export async function createProduct(input: Record<string, unknown>): Promise<ApiResponse<NormalizedProductRecord>> {
  const response = await apiPost<ProductRecord>('/products', input);
  return { ...response, data: normalizeProductRecord(response.data) };
}

export async function updateProduct(productId: string, input: Record<string, unknown>): Promise<ApiResponse<NormalizedProductRecord>> {
  const response = await apiPatch<ProductRecord>(`/products/${encodeURIComponent(productId)}`, input);
  return { ...response, data: normalizeProductRecord(response.data) };
}

export function replaceProductRelations(productId: string, relatedProductIds: string[]): Promise<ApiResponse<ProductRelationRecord[]>> {
  return apiPut(`/products/${encodeURIComponent(productId)}/relations`, { relatedProductIds });
}

export function deleteProduct(productId: string): Promise<ApiResponse<(ProductRecord & { deleteMode?: 'archived' | 'hard_deleted'; canHardDelete?: boolean }) | null>> {
  return apiDelete(`/products/${encodeURIComponent(productId)}`);
}

export function addProductCostVersion(productId: string, input: Record<string, unknown>): Promise<ApiResponse<VersionNode>> {
  return apiPost(`/products/${encodeURIComponent(productId)}/cost-versions`, input);
}

export function addProductPriceVersion(productId: string, input: Record<string, unknown>): Promise<ApiResponse<VersionNode>> {
  return apiPost(`/products/${encodeURIComponent(productId)}/price-versions`, input);
}

export interface ProductWorkbookImportResult {
  counts: {
    catalogOptionsCreated: number;
    catalogOptionsUpdated: number;
    productsCreated: number;
    productsUpdated: number;
    costVersionsCreated: number;
    priceVersionsCreated: number;
    skippedProductRows: number;
    skippedFinancialRows: number;
  };
}

export interface SalesUnitWarehouseCodeInputRow {
  rowNo?: number;
  productName?: string;
  shippingCode?: string;
  warehouseName?: string;
  salesUnitId?: string;
}

export interface SalesUnitWarehouseCodeRecord {
  productName: string;
  shippingCode: string;
  warehouseName: string;
  warehouseId?: string;
  salesUnitId?: string;
  formalSalesUnit?: boolean;
  unmatchedSalesUnit?: boolean;
  createSalesUnit?: boolean;
}

export type SalesUnitWarehouseCodePreviewAction = 'create' | 'update' | 'unchanged' | 'error';

export interface SalesUnitWarehouseCodePreviewRow extends SalesUnitWarehouseCodeInputRow {
  rowId: string;
  rowNo: number;
  action: SalesUnitWarehouseCodePreviewAction;
  productName: string;
  shippingCode: string;
  warehouseName: string;
  warehouseId?: string;
  errors: string[];
  warnings?: string[];
  unmatchedSalesUnit?: boolean;
  existing?: SalesUnitWarehouseCodeRecord;
  next?: SalesUnitWarehouseCodeRecord;
  previewSignature?: string;
}

export interface SalesUnitWarehouseCodePreviewCounts {
  total: number;
  create: number;
  update: number;
  unchanged: number;
  error: number;
}

export interface SalesUnitWarehouseCodePreview {
  rows: SalesUnitWarehouseCodePreviewRow[];
  counts: SalesUnitWarehouseCodePreviewCounts;
}

export interface SalesUnitWarehouseCodeConfirmResult {
  created: number;
  updated: number;
  skipped: number;
}

export interface SalesUnitWarehouseCodeMappingRecord extends Record<string, unknown> {
  shippingCode: string;
  warehouseId: string;
  warehouseName: string;
  salesUnitId: string;
  goodsCode: string;
  salesUnitName: string;
  salesUnitKind?: 'formal' | 'optional' | 'unmatched' | 'archived';
  codeReviewStatus: 'pending' | 'confirmed' | '';
  mappingStatus?: string;
  activeRecordCount: number;
  historicalRecordCount: number;
  historicalDifferentCount: number;
  latestImportedAt: string;
  latestBatchId: string;
}

export function importProductWorkbookPlan(input: Record<string, unknown>): Promise<ApiResponse<ProductWorkbookImportResult>> {
  return apiPost('/products/import-workbook', input);
}

export function listSalesUnitWarehouseCodeMappings(): Promise<ApiResponse<SalesUnitWarehouseCodeMappingRecord[]>> {
  return apiGet('/sales-units/warehouse-codes');
}

export function previewSalesUnitWarehouseCodes(rows: SalesUnitWarehouseCodeInputRow[]): Promise<ApiResponse<SalesUnitWarehouseCodePreview>> {
  return apiPost('/sales-units/warehouse-codes/preview', { rows });
}

export function confirmSalesUnitWarehouseCodes(rows: SalesUnitWarehouseCodePreviewRow[]): Promise<ApiResponse<SalesUnitWarehouseCodeConfirmResult>> {
  return apiPost('/sales-units/warehouse-codes/confirm', { rows });
}

export function createSalesUnit(input: Record<string, unknown>): Promise<ApiResponse<ProductTableRow>> {
  return apiPost('/sales-units', input);
}

export function updateSalesUnit(salesUnitId: string, input: Record<string, unknown>): Promise<ApiResponse<ProductTableRow>> {
  return apiPatch(`/sales-units/${encodeURIComponent(salesUnitId)}`, input);
}

export function deleteSalesUnit(salesUnitId: string): Promise<ApiResponse<ProductTableRow | null>> {
  return apiDelete(`/sales-units/${encodeURIComponent(salesUnitId)}`);
}

export function listProductCatalogOptions(): Promise<ApiResponse<ProductCatalogDictionaries>> {
  return apiGet('/product-catalog/options', { cacheTtlMs: CATALOG_READ_CACHE_TTL_MS });
}

export function createProductCatalogOption(
  kind: ProductCatalogKind,
  input: Pick<ProductCatalogOption, 'name' | 'code'> & Partial<ProductCatalogOption>
): Promise<ApiResponse<ProductCatalogOption>> {
  return apiPost(`/product-catalog/${kind}`, input);
}

export function updateProductCatalogOption(
  kind: ProductCatalogKind,
  optionId: string,
  input: Partial<ProductCatalogOption>
): Promise<ApiResponse<ProductCatalogOption>> {
  return apiPatch(`/product-catalog/${kind}/${encodeURIComponent(optionId)}`, input);
}

export function deleteProductCatalogOption(kind: ProductCatalogKind, optionId: string): Promise<ApiResponse<ProductCatalogOption | null>> {
  return apiDelete(`/product-catalog/${kind}/${encodeURIComponent(optionId)}`);
}
