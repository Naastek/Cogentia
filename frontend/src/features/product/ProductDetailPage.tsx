import { Fragment, type ComponentProps, type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Check, FileDown, FileUp, Lock, Pin, PinOff, Plus, Settings, Unlock } from 'lucide-react';
import readExcelFile from 'read-excel-file/browser';
import writeExcelFile from 'write-excel-file/browser';
import { ApiError } from '../../api/client';
import { ProfitWaterfall } from '@bc';
import {
  AppShell,
  AuditLogTimeline,
  Button,
  ChangeDiffPanel,
  Combobox,
  ConfirmDialog,
  DataTable,
  DatePicker,
  DateText,
  DetailDrawer,
  DropdownMenu,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  FilterBar,
  InfoTooltip,
  KpiCard,
  LoadingState,
  MoneyText,
  NoPermissionState,
  OperationButton,
  PageHeader,
  PercentText,
  Popover,
  QuantityText,
  SegmentedControl,
  Select,
  StatusBadge,
  VersionTimeline,
  writePermissionDisabledReason
} from '@ds';
import type { Column, DataTableRowActivationEvent, SortState, VersionNode } from '@ds';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { hasAnyPermission, usePermission } from '@lib/permission';
import { useUnsavedChangesWarning } from '@lib/navigation/useUnsavedChangesWarning';
import { appNavCenters } from '../../app/routes';
import {
  addProductCostVersion,
  addProductPriceVersion,
  createProductCatalogOption,
  createProduct,
  createSalesUnit,
  deleteProduct as deleteProductRequest,
  deleteSalesUnit,
  deleteProductCatalogOption,
  emptyProductCatalog,
  generateProductCodePrefixFromCatalog,
  getProduct,
  importProductWorkbookPlan,
  listProductListProjections,
  listProducts,
  listProductCatalogOptions,
  listSalesUnits,
  previewProductCode,
  replaceProductRelations,
  updateProductCatalogOption,
  updateProduct,
  updateSalesUnit,
  withProductDetailDefaults,
  type ProductCatalogDictionaries,
  type ProductCatalogKind,
  type ProductCatalogOption,
  type ProductDetail,
  type ProductListProjection,
  type ProductListRecord,
  type NormalizedProductRecord,
  type ProductRecord,
  type ProductInventoryByWarehouseRecord,
  type ProductSalesTrendPoint,
  type ProductTabKey,
  type ProductTableRow
} from '../../api/services/products';
import {
  buildProductFinancialImportPlan,
  buildProductImportPlan,
  buildProductMaintenanceWorkbook,
  buildProductWorkbookImportRequest,
  hasProductSpreadsheetHeaders,
  productCostSpreadsheetRowsFromSheet,
  productImportCompletionMessage,
  productPriceSpreadsheetRowsFromSheet,
  productSpreadsheetRowsFromSheet
} from './productBulkMaintenance';
import { validateProductCodeInput } from '@lib/productCodeValidation';
import {
  calculateCostSheetRow,
  costSheetCellKeys,
  defaultCostSheetFormulas,
  roundFinalCost,
  type CostSheetCellKey,
  type CostSheetCellInputs,
  type CostSheetCellValues,
  type CostSheetFormulaKey
} from './costModel';
import {
  normalizedQuantityValue,
  ownerSelectValue,
  ownerSubmitValue,
  ownerText,
  skuOwnerOptions,
  type OwnerSelectOption
} from '@bc/SalesUnitFormControls';
import { OwnerSelect, QuantityStepper } from '@bc/SalesUnitFormControls';
import { ProductCreationRequestsPanel } from './ProductCreationRequestsPanel';
import './ProductDetailPage.css';

const productImportOperationLimit = 1000;
const productImportTooLargeMessage = `导入失败：单次产品导入最多支持 ${productImportOperationLimit} 行。`;

const productTabs: Array<{ key: ProductTabKey; label: string; count?: number }> = [
  { key: 'overview', label: '概览' },
  { key: 'cost', label: '测算成本' },
  { key: 'price', label: '价格体系' },
  { key: 'sales-units', label: '关联货品' },
  { key: 'inventory', label: '库存' },
  { key: 'sales-trend', label: '销售趋势' },
  { key: 'audit-log', label: '操作记录' }
];

const tabKeys = new Set<ProductTabKey>(productTabs.map((tab) => tab.key));
const catalogKindLabels: Record<ProductCatalogKind, string> = {
  brands: '品牌',
  categories: '品类',
  specifications: '规格',
  lifecycleStages: '生命周期'
};
const catalogKinds: ProductCatalogKind[] = ['brands', 'categories', 'specifications', 'lifecycleStages'];
const catalogManagementButtonLabel = '参数管理';
const catalogKindDetails: Record<ProductCatalogKind, { nameLabel: string; codeLabel: string; helper: string; navHint: string; namePlaceholder: string; codePlaceholder: string }> = {
  brands: {
    nameLabel: '品牌名称',
    codeLabel: '品牌编码',
    helper: '品牌编码会作为产品编码第一段，建议保持 2-6 位大写字母。',
    navHint: '产品编码第一段',
    namePlaceholder: '例如：馥植 Fiteaze',
    codePlaceholder: '例如：FZ'
  },
  categories: {
    nameLabel: '品类名称',
    codeLabel: '品类编码',
    helper: '品类编码会作为产品编码第二段，用于区分产品所属业务类别。',
    navHint: '产品编码第二段',
    namePlaceholder: '例如：植物蛋白饮品',
    codePlaceholder: '例如：RTD'
  },
  specifications: {
    nameLabel: '规格名称',
    codeLabel: '规格编码',
    helper: '规格编码会作为产品编码第四段，用于区分整箱装、试喝装、小规格或组合规格。',
    navHint: '产品编码第四段',
    namePlaceholder: '例如：180g*10 袋/箱',
    codePlaceholder: '例如：180G10'
  },
  lifecycleStages: {
    nameLabel: '生命周期名称',
    codeLabel: '生命周期编码',
    helper: '生命周期用于产品筛选和状态维护，不参与产品编码生成。',
    navHint: '产品阶段下拉',
    namePlaceholder: '例如：试销期',
    codePlaceholder: '例如：TRIAL'
  }
};

const defaultLifecycleStageOptions: ProductCatalogOption[] = [
  { id: 'LIFE-READY', kind: 'lifecycleStages', name: '准备上市', code: 'READY', status: '启用' },
  { id: 'LIFE-LAUNCHED', kind: 'lifecycleStages', name: '已上市', code: 'LAUNCHED', status: '启用' },
  { id: 'LIFE-CLEARANCE', kind: 'lifecycleStages', name: '清货', code: 'CLEARANCE', status: '启用' }
];

type CatalogFormState = Pick<ProductCatalogOption, 'name' | 'code' | 'status'> & { owner: string };

type PriceSheetEdit = {
  msrp: string;
  expectedDealRate: string;
  expectedDealPriceFormula: string;
  supplyPrice: string;
  onlineMsrpProfitRateFormula: string;
  onlineDealProfitRateFormula: string;
  ownProfitRateFormula: string;
  channelProfitRateFormula: string;
};

type CostSheetEdit = CostSheetCellInputs;

type CostColumnFormulaKey = CostSheetFormulaKey;

type CostSheetRow = {
  id: string;
  rowNumber: number;
  brandName: string;
  productCode: string;
  productName: string;
  productNote: string;
  inputs: CostSheetCellInputs;
  values: CostSheetCellValues;
  costMaintenanceDate: string | null;
};

type PriceColumnFormulaKey = 'expectedDealPrice' | 'onlineMsrpProfitRate' | 'onlineDealProfitRate' | 'ownProfitRate' | 'channelProfitRate';

type PriceSheetRow = {
  id: string;
  rowNumber: number;
  brandName: string;
  productCode: string;
  productName: string;
  productNote: string;
  onlineCostInput: string;
  onlineCost: number | null;
  offlineCostInput: string;
  offlineCost: number | null;
  msrpInput: string;
  msrp: number | null;
  expectedDealRateInput: string;
  expectedDealRate: number;
  expectedDealPriceFormula: string;
  expectedDealPrice: number | null;
  offlineMsrp: number | null;
  terminalDealPrice: number | null;
  supplyPriceInput: string;
  supplyPrice: number | null;
  onlineMsrpProfitRateFormula: string;
  onlineMsrpProfitRate: number | null;
  onlineDealProfitRateFormula: string;
  onlineDealProfitRate: number | null;
  ownProfitRateFormula: string;
  ownProfitRate: number | null;
  channelProfitRateFormula: string;
  channelProfitRate: number | null;
  formulaStatus: string;
};

type PriceDisplayMode = 'online' | 'offline';

const priceDisplayModes: Array<{ key: PriceDisplayMode; label: string }> = [
  { key: 'online', label: '线上版' },
  { key: 'offline', label: '线下版' }
];

const defaultExpectedDealRateInput = '0.85';
const defaultCostColumnFormulas: Record<CostColumnFormulaKey, string> = { ...defaultCostSheetFormulas };
const defaultPriceColumnFormulas: Record<PriceColumnFormulaKey, string> = {
  expectedDealPrice: '=ROUND(F*G,2)',
  onlineMsrpProfitRate: '=ROUND((F-E)/F*100,1)',
  onlineDealProfitRate: '=ROUND((H-E)/H*100,1)',
  ownProfitRate: '=ROUND((N-K)/N*100,1)',
  channelProfitRate: '=ROUND((M-N)/M*100,1)'
};
const costColumnFormulaKeys = Object.keys(defaultCostColumnFormulas) as CostColumnFormulaKey[];
const priceColumnFormulaKeys = Object.keys(defaultPriceColumnFormulas) as PriceColumnFormulaKey[];
const priceFormulaEditKeyByColumn: Record<PriceColumnFormulaKey, keyof PriceSheetEdit> = {
  expectedDealPrice: 'expectedDealPriceFormula',
  onlineMsrpProfitRate: 'onlineMsrpProfitRateFormula',
  onlineDealProfitRate: 'onlineDealProfitRateFormula',
  ownProfitRate: 'ownProfitRateFormula',
  channelProfitRate: 'channelProfitRateFormula'
};

type SheetCellSourceKind = 'formula' | 'number';

function sheetSourceKindFromInput(input: string | undefined, hasFormulaFallback = false): SheetCellSourceKind {
  const normalized = input?.trim() ?? '';
  return normalized.startsWith('=') || (!normalized && hasFormulaFallback) ? 'formula' : 'number';
}

function SheetSourceIndicator({ kind }: { kind: SheetCellSourceKind }) {
  const label = kind === 'formula' ? '公式' : '数字';
  const symbol = kind === 'formula' ? 'fx' : '#';
  return (
    <span aria-label={`来源：${label}`} className="product-detail__sheet-source-indicator" data-source-kind={kind} title={`来源：${label}`}>
      {symbol}
    </span>
  );
}

function PriceDisplayModeSwitch({
  label,
  onChange,
  value
}: {
  label: string;
  onChange: (mode: PriceDisplayMode) => void;
  value: PriceDisplayMode;
}) {
  return (
    <SegmentedControl
      ariaLabel={label}
      onValueChange={(mode) => onChange(mode as PriceDisplayMode)}
      options={priceDisplayModes.map((mode) => ({ label: mode.label, value: mode.key }))}
      value={value}
    />
  );
}

function SheetHeaderInspector({
  editable,
  formula,
  label,
  meta,
  onFormulaChange
}: {
  editable: boolean;
  formula?: string;
  label: string;
  meta: string;
  onFormulaChange?: (value: string) => void;
}) {
  const isFormulaColumn = formula !== undefined && onFormulaChange;
  const closeTimerRef = useRef<number | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  useEffect(() => () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
  }, []);
  const openPopover = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setPopoverOpen(true);
  };
  const closePopoverSoon = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      setPopoverOpen(false);
      closeTimerRef.current = null;
    }, 80);
  };
  return (
    <span className="product-detail__sheet-label-trigger">
      <Popover
        ariaLabel={`${label}字段说明`}
        className="product-detail__sheet-header-popover"
        onOpenChange={setPopoverOpen}
        open={popoverOpen}
        placement="bottom"
        trigger={(
          <button
            aria-label={`${label}字段说明`}
            className="product-detail__sheet-label-info"
            onBlur={closePopoverSoon}
            onClick={(event) => {
              event.preventDefault();
              openPopover();
            }}
            onFocus={openPopover}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openPopover();
              }
            }}
            onMouseEnter={openPopover}
            onMouseLeave={closePopoverSoon}
            type="button"
          >
            <span>{label}</span>
            {isFormulaColumn ? <SheetSourceIndicator kind="formula" /> : null}
          </button>
        )}
      >
        <div onBlur={closePopoverSoon} onFocusCapture={openPopover} onMouseEnter={openPopover} onMouseLeave={closePopoverSoon}>
          <div className="product-detail__sheet-header-popover-title">
            <strong>{label}</strong>
            {isFormulaColumn ? <span>默认列公式</span> : null}
          </div>
          {isFormulaColumn ? (
            <>
              <label className="product-detail__sheet-header-formula-field">
                <span>{editable ? '修改默认列公式' : '进入编辑模式后可修改'}</span>
                <input
                  aria-label={`${label}列公式`}
                  className="ds-input product-detail__sheet-param-input"
                  disabled={!editable}
                  onChange={(event) => onFormulaChange(event.target.value)}
                  value={formula}
                />
              </label>
              <span className="product-detail__sheet-header-hint">
                默认按列公式计算；已单独修改的行会继续使用自己的公式。
              </span>
            </>
          ) : (
            <span className="product-detail__sheet-header-hint">{meta}</span>
          )}
        </div>
      </Popover>
    </span>
  );
}

function SheetValueWithSource({ children, kind }: { children: ReactNode; kind: SheetCellSourceKind }) {
  return (
    <>
      <SheetSourceIndicator kind={kind} />
      <span className="product-detail__sheet-result-value">{children}</span>
    </>
  );
}

function FormulaCellLockButton({
  disabled,
  label,
  locked,
  onClick
}: {
  disabled: boolean;
  label: string;
  locked: boolean;
  onClick: () => void;
}) {
  const Icon = locked ? Lock : Unlock;
  return (
    <button
      aria-label={`${locked ? '解锁' : '锁定'}${label}公式`}
      aria-pressed={!locked}
      className="product-detail__sheet-cell-lock-button"
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      title={locked ? '解锁本行公式' : '锁定本行公式'}
      type="button"
    >
      <Icon aria-hidden size={12} />
    </button>
  );
}

const costSheetColumns = [
  { key: 'brandName', label: '品牌', meta: '资料字段' },
  { key: 'productName', label: '产品名称', meta: '资料字段' },
  { key: 'productNote', label: '备注', meta: '资料字段' },
  { key: 'productCode', label: '产品编码', meta: '引用字段' },
  { key: 'innerMaterialCost', label: '内料成本', meta: '最小单位' },
  { key: 'processingCost', label: '加工费用', meta: '最小单位' },
  { key: 'innerPackagingCost', label: '内包装成本', meta: '最小单位' },
  { key: 'otherCost', label: '其他成本', meta: '最小单位' },
  { key: 'minimumUnitCost', label: '总最小单位成本', meta: '公式/可覆盖' },
  { key: 'quantitySpec', label: '箱规/盒规', meta: '数量规格' },
  { key: 'innerBoxCost', label: '内盒成本', meta: '包材' },
  { key: 'shippingBoxCost', label: '快递箱成本', meta: '包材' },
  { key: 'otherPackagingCost', label: '其他包材成本', meta: '包材' },
  { key: 'packagingCost', label: '总包材成本', meta: '公式/可覆盖' },
  { key: 'factoryCost', label: '出厂成本', meta: '单位*数量+包材' },
  { key: 'expressCost', label: '快递成本', meta: '线上测算' },
  { key: 'onlineCost', label: '线上成本', meta: '出厂+快递' },
  { key: 'costMaintenanceDate', label: '维护日期', meta: '确认维护' }
] as const;

const priceSheetColumns = [
  { key: 'brandName', label: '品牌', meta: '资料字段' },
  { key: 'productName', label: '产品名称', meta: '资料字段' },
  { key: 'productNote', label: '备注', meta: '资料字段' },
  { key: 'productCode', label: '产品编码', meta: '引用字段' },
  { key: 'onlineCost', label: '线上测算成本', meta: '含快递费' },
  { key: 'msrp', label: '线上建议零售价', meta: '手填金额' },
  { key: 'expectedDealRate', label: '预计成交折扣', meta: '默认 85%' },
  { key: 'expectedDealPrice', label: '线上预计成交价', meta: '公式' },
  { key: 'onlineMsrpProfitRate', label: '总利润%（建议零售价版）', meta: '公式' },
  { key: 'onlineDealProfitRate', label: '总利润%（预计成交价版）', meta: '公式' },
  { key: 'offlineCost', label: '线下测算成本', meta: '不含快递' },
  { key: 'offlineMsrp', label: '线下建议零售价', meta: '同线上建议零售价' },
  { key: 'terminalDealPrice', label: '预计终端成交价', meta: '同线上预计成交价' },
  { key: 'supplyPrice', label: '供货价', meta: '手填金额' },
  { key: 'ownProfitRate', label: '我方利润%', meta: '公式' },
  { key: 'channelProfitRate', label: '经销商利润%', meta: '公式' },
  { key: 'formulaStatus', label: '公式状态', meta: '校验' }
] as const;

type CostSheetColumnKey = (typeof costSheetColumns)[number]['key'];
type PriceSheetColumnKey = (typeof priceSheetColumns)[number]['key'];

const onlinePriceSheetColumnKeys: PriceSheetColumnKey[] = [
  'brandName',
  'productName',
  'productNote',
  'productCode',
  'onlineCost',
  'msrp',
  'expectedDealRate',
  'expectedDealPrice',
  'onlineMsrpProfitRate',
  'onlineDealProfitRate',
  'formulaStatus'
];
const offlinePriceSheetColumnKeys: PriceSheetColumnKey[] = ['brandName', 'productName', 'productNote', 'productCode', 'offlineCost', 'offlineMsrp', 'supplyPrice', 'ownProfitRate', 'formulaStatus'];
const priceSheetColumnLabelsByMode: Record<PriceDisplayMode, Partial<Record<PriceSheetColumnKey, string>>> = {
  online: {},
  offline: {
    offlineCost: '出厂成本',
    offlineMsrp: '建议线上零售价',
    ownProfitRate: '总利润（线下版）'
  }
};

function priceSheetColumnsForDisplayMode(mode: PriceDisplayMode) {
  const visibleKeys = new Set(mode === 'online' ? onlinePriceSheetColumnKeys : offlinePriceSheetColumnKeys);
  const labels = priceSheetColumnLabelsByMode[mode];
  return priceSheetColumns
    .filter((column) => visibleKeys.has(column.key))
    .map((column) => ({
      ...column,
      label: labels[column.key] ?? column.label
    }));
}

const defaultFrozenCostSheetColumns: CostSheetColumnKey[] = ['brandName', 'productName'];
const defaultFrozenPriceSheetColumns: PriceSheetColumnKey[] = ['brandName', 'productName'];
const minimumUnitCostColumnKeys = new Set<CostSheetColumnKey>(['innerMaterialCost', 'processingCost', 'innerPackagingCost', 'otherCost', 'minimumUnitCost']);
const packagingCostColumnKeys = new Set<CostSheetColumnKey>(['innerBoxCost', 'shippingBoxCost', 'otherPackagingCost', 'packagingCost']);
const costTotalColumnKeys = new Set<CostSheetColumnKey>(['minimumUnitCost', 'packagingCost']);
const costHighlightColumnKeys = new Set<CostSheetColumnKey>(['factoryCost', 'onlineCost']);
const costFinalResultColumnKeys = new Set<CostSheetColumnKey>(['onlineCost']);
const priceFinalResultColumnKeys = new Set<PriceSheetColumnKey>(['onlineCost', 'offlineCost']);

const costSheetColumnWidthLimits: Record<CostSheetColumnKey, { min: number; max: number; charWidth: number }> = {
  brandName: { min: 132, max: 220, charWidth: 8 },
  productName: { min: 132, max: 240, charWidth: 8 },
  productNote: { min: 116, max: 280, charWidth: 8 },
  productCode: { min: 220, max: 380, charWidth: 8 },
  innerMaterialCost: { min: 116, max: 170, charWidth: 8 },
  processingCost: { min: 116, max: 170, charWidth: 8 },
  innerPackagingCost: { min: 128, max: 180, charWidth: 8 },
  otherCost: { min: 116, max: 170, charWidth: 8 },
  minimumUnitCost: { min: 148, max: 220, charWidth: 7 },
  quantitySpec: { min: 104, max: 148, charWidth: 8 },
  innerBoxCost: { min: 116, max: 170, charWidth: 8 },
  shippingBoxCost: { min: 128, max: 180, charWidth: 8 },
  otherPackagingCost: { min: 132, max: 190, charWidth: 8 },
  packagingCost: { min: 148, max: 220, charWidth: 7 },
  factoryCost: { min: 128, max: 168, charWidth: 7 },
  expressCost: { min: 116, max: 170, charWidth: 8 },
  onlineCost: { min: 128, max: 144, charWidth: 7 },
  costMaintenanceDate: { min: 144, max: 172, charWidth: 8 }
};

const priceSheetColumnWidthLimits: Record<PriceSheetColumnKey, { min: number; max: number; charWidth: number }> = {
  brandName: { min: 132, max: 220, charWidth: 8 },
  productName: { min: 132, max: 240, charWidth: 8 },
  productNote: { min: 116, max: 280, charWidth: 8 },
  productCode: { min: 220, max: 380, charWidth: 8 },
  onlineCost: { min: 116, max: 132, charWidth: 8 },
  msrp: { min: 116, max: 170, charWidth: 8 },
  expectedDealRate: { min: 120, max: 168, charWidth: 8 },
  expectedDealPrice: { min: 180, max: 300, charWidth: 7 },
  onlineMsrpProfitRate: { min: 200, max: 340, charWidth: 7 },
  onlineDealProfitRate: { min: 220, max: 360, charWidth: 7 },
  offlineCost: { min: 116, max: 132, charWidth: 8 },
  offlineMsrp: { min: 136, max: 190, charWidth: 8 },
  terminalDealPrice: { min: 148, max: 210, charWidth: 8 },
  supplyPrice: { min: 116, max: 170, charWidth: 8 },
  ownProfitRate: { min: 160, max: 260, charWidth: 7 },
  channelProfitRate: { min: 160, max: 260, charWidth: 7 },
  formulaStatus: { min: 100, max: 128, charWidth: 8 }
};

function CatalogManagementIcon() {
  return <Settings aria-hidden className="ds-operation-button__icon" />;
}

function CatalogManagementButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="ds-button" onClick={onClick} type="button">
      <CatalogManagementIcon />
      <span>{catalogManagementButtonLabel}</span>
    </button>
  );
}

function CatalogManagerContent({
  catalogOptions,
  catalogKind,
  catalogEditId,
  catalogForm,
  onCatalogKindChange,
  onCatalogFormChange,
  onSave,
  onCancelEdit,
  onEditOption,
  onDeleteOption,
  busy = false
}: {
  catalogOptions: ProductCatalogDictionaries;
  catalogKind: ProductCatalogKind;
  catalogEditId: string | null;
  catalogForm: CatalogFormState;
  onCatalogKindChange: (kind: ProductCatalogKind) => void;
  onCatalogFormChange: (updater: (form: CatalogFormState) => CatalogFormState) => void;
  onSave: () => void;
  onCancelEdit: () => void;
  onEditOption: (option: ProductCatalogOption) => void;
  onDeleteOption: (option: ProductCatalogOption) => void;
  busy?: boolean;
}) {
  const details = catalogKindDetails[catalogKind];
  const rows = catalogOptions[catalogKind] ?? [];

  return (
    <div className="product-detail__catalog-manager">
      <nav aria-label="目录类型" className="product-detail__catalog-nav ds-scrollarea">
        {catalogKinds.map((kind) => {
          const selected = catalogKind === kind;
          return (
            <button
              aria-label={catalogKindLabels[kind]}
              aria-current={selected ? 'page' : undefined}
              aria-pressed={selected}
              className="product-detail__catalog-nav-item"
              data-selected={selected || undefined}
              disabled={busy}
              key={kind}
              onClick={() => onCatalogKindChange(kind)}
              type="button"
            >
              <span className="product-detail__catalog-nav-label">{catalogKindLabels[kind]}</span>
              <span className="product-detail__catalog-nav-meta">{(catalogOptions[kind] ?? []).length} 项</span>
              <span className="product-detail__catalog-nav-hint">{catalogKindDetails[kind].navHint}</span>
            </button>
          );
        })}
      </nav>
      <div className="product-detail__catalog-workspace">
        <div className="product-detail__catalog-fixed">
          <section aria-label={`${catalogKindLabels[catalogKind]}编辑区`} className="product-detail__catalog-editor">
            <div className="product-detail__catalog-editor-header">
              <div>
                <strong>{catalogEditId ? `编辑${catalogKindLabels[catalogKind]}` : `新增${catalogKindLabels[catalogKind]}`}</strong>
                <span>{details.helper}</span>
              </div>
              {catalogEditId ? <span className="ds-chip">编辑中</span> : <span className="ds-chip">新增</span>}
            </div>
            <div className="product-detail__catalog-form">
              <label className="product-detail__write-field">
                <span>{details.nameLabel}</span>
                <input
                  className="ds-input"
                  disabled={busy}
                  onChange={(event) => onCatalogFormChange((form) => ({ ...form, name: event.target.value }))}
                  placeholder={details.namePlaceholder}
                  value={catalogForm.name}
                />
              </label>
              <label className="product-detail__write-field">
                <span>{details.codeLabel}</span>
                <input
                  className="ds-input"
                  disabled={busy}
                  onChange={(event) => onCatalogFormChange((form) => ({ ...form, code: catalogCodeKey(event.target.value) }))}
                  placeholder={details.codePlaceholder}
                  value={catalogForm.code}
                />
              </label>
              <label className="product-detail__write-field">
                <span>维护负责人</span>
                <Select
                  ariaLabel="维护负责人"
                  disabled={busy}
                  onValueChange={(nextValue) => onCatalogFormChange((form) => ({ ...form, owner: nextValue }))}
                  options={catalogOptions.owners.map((owner) => ({ label: owner.label, value: owner.label }))}
                  value={catalogForm.owner}
                />
              </label>
              <label className="product-detail__write-field">
                <span>状态</span>
                <Select
                  ariaLabel="状态"
                  disabled={busy}
                  onValueChange={(nextValue) => onCatalogFormChange((form) => ({ ...form, status: nextValue }))}
                  options={[
                    { label: '启用', value: '启用' },
                    { label: '停用', value: '停用' }
                  ]}
                  value={catalogForm.status}
                />
              </label>
            </div>
            <div className="product-detail__catalog-actions">
              <Button loading={busy} loadingLabel="正在保存目录项" onClick={onSave} variant="primary">
                {catalogEditId ? '保存修改' : '新增目录项'}
              </Button>
              {catalogEditId ? (
                <button className="ds-button" disabled={busy} onClick={onCancelEdit} type="button">
                  取消编辑
                </button>
              ) : null}
            </div>
          </section>
        </div>
        <div className="product-detail__catalog-scroll">
          <section aria-label={`${catalogKindLabels[catalogKind]}目录列表`} className="product-detail__catalog-list">
            <div className="product-detail__catalog-list-header">
              <div>
                <strong>{catalogKindLabels[catalogKind]}目录</strong>
                <span>{rows.length} 条记录，保存后会同步当前下拉源。</span>
              </div>
            </div>
            <DataTable<ProductTableRow>
              columns={[
                { key: 'name', sortable: true, title: details.nameLabel, width: 190 },
                { key: 'code', sortable: true, title: details.codeLabel, width: 112 },
                { key: 'owner', sortable: true, title: '维护负责人', width: 144 },
                { key: 'status', sortable: true, title: '状态', type: 'status', width: 88 },
                {
                  key: 'action',
                  reorderable: false,
                  title: '操作',
                  render: (row) => (
                    <div className="product-detail__row-actions">
                      <OperationButton ariaLabel="编辑目录项" disabled={busy} kind="edit" onClick={() => onEditOption(row as unknown as ProductCatalogOption)} />
                      <OperationButton ariaLabel="删除目录项" disabled={busy} kind="delete" onClick={() => onDeleteOption(row as unknown as ProductCatalogOption)} />
                    </div>
                  ),
                  width: 144
                }
              ]}
              density="compact"
              emptyState={{ title: `暂无${catalogKindLabels[catalogKind]}`, description: `新增${catalogKindLabels[catalogKind]}后会出现在产品表单下拉中。` }}
              preferenceKey="product.catalog-options"
              rowKey="id"
              rows={rows as unknown as ProductTableRow[]}
              toolbar={{ densityToggle: true }}
            />
          </section>
        </div>
      </div>
    </div>
  );
}

function cloneCatalogOptions(): ProductCatalogDictionaries {
  return emptyProductCatalog();
}

function lifecycleStageOptions(catalog: ProductCatalogDictionaries, currentValues: string[] = []) {
  const configured = (catalog.lifecycleStages ?? []).filter((option) => option.status !== '停用');
  const options = configured.length > 0 ? configured : defaultLifecycleStageOptions;
  const seen = new Set<string>();
  return [
    ...options,
    ...currentValues
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => ({ id: `LIFE-CURRENT-${value}`, kind: 'lifecycleStages' as const, name: value, code: value, status: '启用' }))
  ].filter((option) => {
    if (seen.has(option.name)) {
      return false;
    }
    seen.add(option.name);
    return true;
  });
}

function catalogCodeKey(value: unknown) {
  return String(value ?? '').trim().toUpperCase();
}

function defaultProductOwnerLabel(catalog: ProductCatalogDictionaries, requestedOwner?: unknown) {
  const requested = typeof requestedOwner === 'string' ? requestedOwner : '';
  return catalog.owners.find((owner) => owner.label === requested)?.label ?? catalog.owners[0]?.label ?? requested;
}

function emptyCatalogForm(catalog: ProductCatalogDictionaries, requestedOwner?: unknown): CatalogFormState {
  return { name: '', code: '', owner: defaultProductOwnerLabel(catalog, requestedOwner), status: '启用' };
}

function catalogFormInput(form: CatalogFormState): CatalogFormState {
  return {
    name: form.name.trim(),
    code: catalogCodeKey(form.code),
    owner: form.owner,
    status: form.status
  };
}

function mergeCatalogOption(options: ProductCatalogOption[], option: ProductCatalogOption) {
  const optionCode = catalogCodeKey(option.code);
  const deduped = options.filter((item) => item.id !== option.id && catalogCodeKey(item.code) !== optionCode);
  return [option, ...deduped];
}

function catalogOptionsWithSavedOption(catalog: ProductCatalogDictionaries, kind: ProductCatalogKind, option: ProductCatalogOption): ProductCatalogDictionaries {
  return {
    ...catalog,
    [kind]: mergeCatalogOption(catalog[kind] ?? [], option)
  };
}

function canonicalSalesUnitStatus(status: unknown, fallback = '') {
  const normalized = ownerText(status);
  if (normalized === '已归档') {
    return '已归档';
  }
  if (normalized === '启用' || normalized === '已上架' || normalized === '待发布') {
    return '启用';
  }
  if (normalized === '停用' || normalized === '暂停销售') {
    return '停用';
  }
  return ownerText(fallback);
}

function canonicalSalesUnitListingStatus(listingStatus: unknown, fallback = '') {
  const normalized = ownerText(listingStatus);
  if (normalized === '启用' || normalized === '已上架' || normalized === '待发布') {
    return '启用';
  }
  if (normalized === '停用' || normalized === '暂停销售') {
    return '停用';
  }
  return ownerText(fallback);
}

function salesUnitStatusFromListingStatus(listingStatus: unknown, fallback = '停用') {
  return canonicalSalesUnitListingStatus(listingStatus, canonicalSalesUnitStatus(fallback, fallback)) || '停用';
}

function normalizeSalesUnitListingStatus(listingStatus: unknown, status?: unknown) {
  const normalizedStatus = canonicalSalesUnitStatus(status);
  if (normalizedStatus === '已归档') {
    return '停用';
  }
  const normalizedListingStatus = canonicalSalesUnitListingStatus(listingStatus);
  if (normalizedListingStatus === '停用') {
    return '停用';
  }
  if (normalizedStatus === '启用' || normalizedStatus === '停用') {
    return normalizedStatus;
  }
  return normalizedListingStatus || '停用';
}

function salesUnitFormInput<T extends InlineSkuForm | { owner: string; listingStatus: string; status?: string }>(
  form: T,
  owners: OwnerSelectOption[],
  options: { includeSalesStatus?: boolean } = {}
) {
  const listingStatus = normalizeSalesUnitListingStatus(form.listingStatus, form.status);
  const baseInput: Record<string, unknown> = {
    ...form,
    owner: ownerSubmitValue(owners, form.owner)
  };
  delete baseInput.componentsSummary;
  if (!(options.includeSalesStatus ?? true)) {
    const input: Record<string, unknown> = { ...baseInput };
    delete input.listingStatus;
    delete input.status;
    return input as Omit<T, 'listingStatus' | 'status'> & { owner: string };
  }
  return {
    ...baseInput,
    listingStatus,
    status: salesUnitStatusFromListingStatus(listingStatus, form.status ?? '停用')
  };
}

function salesUnitFormStatusState(listingStatus: unknown, status: unknown, fallback = '停用') {
  if (ownerText(status) === '已归档') {
    return {
      listingStatus: '停用',
      status: '已归档'
    };
  }
  const normalizedListingStatus = normalizeSalesUnitListingStatus(listingStatus, status);
  return {
    listingStatus: normalizedListingStatus,
    status: salesUnitStatusFromListingStatus(normalizedListingStatus, ownerText(status) || fallback)
  };
}

function salesUnitDisplayStatus(row?: Record<string, unknown>) {
  if (!row) {
    return '';
  }
  const salesStatus = salesUnitFormStatusState(row.listingStatus, row.status, '启用');
  if (salesStatus.listingStatus === '启用' || salesStatus.listingStatus === '停用') {
    return salesStatus.listingStatus;
  }
  return canonicalSalesUnitListingStatus(row.listingStatus, '');
}

function normalizeSalesUnitDisplayRow<T extends ProductTableRow>(row: T): T {
  const salesStatus = salesUnitFormStatusState(row.listingStatus, row.status, '启用');
  const displayRow = {
    ...row,
    listingStatus: salesStatus.listingStatus,
    status: salesStatus.status
  };
  delete displayRow.externalCodes;
  delete displayRow.warehouseCodes;
  delete displayRow.warehouseCodeSummary;
  delete displayRow.warehouseCodeCount;
  return {
    ...displayRow,
    salesDisplayStatus: salesUnitDisplayStatus(displayRow)
  } as T;
}

function salesUnitRowStatus(row: Record<string, unknown>) {
  if (row.status === '已归档') {
    return 'archived' as const;
  }
  return salesUnitFormStatusState(row.listingStatus, row.status, '启用').status === '停用' ? 'warning' as const : 'active' as const;
}

function catalogComboboxOptions(options: ProductCatalogOption[]) {
  return options.map((option) => ({ value: option.name }));
}

function productCodeApiErrorMessage(error: unknown) {
  if (!(error instanceof ApiError)) {
    return null;
  }

  const fallbackMessages: Record<string, string> = {
    PRODUCT_CODE_REQUIRED: '产品编码为必填项。',
    PRODUCT_NAME_REQUIRED: '产品名称为必填项。',
    INVALID_PRODUCT_CODE: '产品编码只能包含大写字母、数字和连字符，且不能以连字符开头或结尾。',
    DUPLICATE_PRODUCT_CODE: '产品编码已存在，请更换后再保存。'
  };
  const fallback = fallbackMessages[error.code];
  if (!fallback) {
    return null;
  }
  return error.message.trim() || fallback;
}

function productImportErrorMessage(error: unknown) {
  if (error instanceof ApiError && Array.isArray(error.details) && error.details.length > 0) {
    const firstDetail = error.details[0] as { sheet?: unknown; row?: unknown; field?: unknown; reason?: unknown };
    const sheet = typeof firstDetail.sheet === 'string' && firstDetail.sheet.trim() ? firstDetail.sheet.trim() : '产品资料';
    const row = typeof firstDetail.row === 'number' && Number.isFinite(firstDetail.row) ? ` 第 ${firstDetail.row} 行` : '';
    const field = typeof firstDetail.field === 'string' && firstDetail.field.trim() ? ` ${firstDetail.field.trim()}` : '';
    const reason = typeof firstDetail.reason === 'string' && firstDetail.reason.trim() ? firstDetail.reason.trim() : error.message;
    return `导入失败：${sheet}${row}${field}：${reason}`;
  }
  if (error instanceof ApiError && error.code === 'PRODUCT_IMPORT_TOO_LARGE') {
    const message = error.message.trim();
    return message ? `导入失败：${message}` : productImportTooLargeMessage;
  }
  const productCodeMessage = productCodeApiErrorMessage(error);
  return productCodeMessage ? `导入失败：${productCodeMessage}` : '导入失败：请确认上传的是按“导出 XLSX”生成的产品资料表格。';
}

function productImportDetailMessages(error: unknown) {
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) {
    return [];
  }
  return error.details
    .map((detail) => {
      const item = typeof detail === 'object' && detail !== null ? (detail as { sheet?: unknown; row?: unknown; field?: unknown; reason?: unknown }) : {};
      const sheet = typeof item.sheet === 'string' && item.sheet.trim() ? item.sheet.trim() : '产品资料';
      const row = typeof item.row === 'number' && Number.isFinite(item.row) ? ` 第 ${item.row} 行` : '';
      const field = typeof item.field === 'string' && item.field.trim() ? ` ${item.field.trim()}` : '';
      const reason = typeof item.reason === 'string' && item.reason.trim() ? item.reason.trim() : error.message;
      return `${sheet}${row}${field}：${reason}`;
    })
    .filter((message) => message.trim().length > 0);
}

type PendingProductImport = {
  fileName: string;
  request: ReturnType<typeof buildProductWorkbookImportRequest>;
  summary: {
    productsToCreate: number;
    productsToUpdate: number;
    catalogOptionsToCreate: number;
    catalogOptionsToUpdate: number;
    costVersionsToCreate: number;
    priceVersionsToCreate: number;
    skippedProductRows: number;
    skippedFinancialRows: number;
  };
};

function productImportConfirmationDescription(importState: PendingProductImport | null) {
  if (!importState) {
    return '';
  }
  const { summary } = importState;
  return [
    `文件：${importState.fileName}`,
    `将批量写入真实产品数据：新增产品 ${summary.productsToCreate} 条，更新产品 ${summary.productsToUpdate} 条，新增目录项 ${summary.catalogOptionsToCreate} 个，更新目录项 ${summary.catalogOptionsToUpdate} 个，新增成本版本 ${summary.costVersionsToCreate} 条，新增价格版本 ${summary.priceVersionsToCreate} 条。`,
    `跳过产品资料 ${summary.skippedProductRows} 行，跳过成本/价格 ${summary.skippedFinancialRows} 行。`
  ].join(' ');
}

type ProductProfileForm = Pick<NormalizedProductRecord, 'productCode' | 'productName' | 'category' | 'specification' | 'productOwner' | 'lifecycleStage' | 'productNote' | 'createdAt'> & {
  brandName: string;
  status?: string;
  canHardDelete?: boolean;
  hasReferences?: boolean;
};

type NewProductForm = Pick<ProductProfileForm, 'productCode' | 'productName' | 'brandName' | 'category' | 'specification' | 'productOwner' | 'lifecycleStage' | 'productNote'>;

type ProductWriteProfileForm = ProductProfileForm & Pick<ProductRecord, 'status'>;

type InlineSkuForm = {
  name: string;
  componentsSummary: string;
  components: SalesUnitComponentForm[];
  owner: string;
  listingStatus: string;
  status: string;
};

type SalesUnitComponentForm = {
  id: string;
  productId: string;
  productInput: string;
  quantity: string;
};

type ProductEditSection = 'profile' | 'cost' | 'price' | 'margin';

type ProductFinancialForm = {
  costEffectiveFrom: string;
  estimatedBomCost: string;
  materialCost: string;
  packagingCost: string;
  processingCost: string;
  lossCost: string;
  costChangeReason: string;
  priceEffectiveFrom: string;
  msrp: string;
  standardPrice: string;
  channelGuidancePrice: string;
  floorPrice: string;
  internalReferencePrice: string;
  priceChangeReason: string;
};

type ProductFinancialDirtyState = {
  cost: boolean;
  price: boolean;
};

type ProductMaintenanceAction = 'product' | 'cost' | 'price' | 'sku';
type ProductMaintenanceRequest = { id: number; type: ProductMaintenanceAction } | null;

const productProfileFormKeys: Array<keyof ProductProfileForm> = [
  'productCode',
  'productName',
  'brandName',
  'category',
  'specification',
  'productOwner',
  'lifecycleStage',
  'productNote'
];

function productProfileFormHasChanges(form: ProductProfileForm, baseline: ProductProfileForm) {
  return productProfileFormKeys.some((key) => String(form[key] ?? '') !== String(baseline[key] ?? ''));
}

function newProductFormFromCatalog(catalog: ProductCatalogDictionaries): NewProductForm {
  void catalog;
  return {
    productCode: '',
    productName: '',
    brandName: '',
    category: '',
    specification: '',
    productOwner: '',
    lifecycleStage: '',
    productNote: ''
  };
}

let salesUnitComponentIdSequence = 0;

function nextSalesUnitComponentId() {
  salesUnitComponentIdSequence += 1;
  return `component-${salesUnitComponentIdSequence}`;
}

type SalesUnitProductOption = Pick<ProductListRecord, 'productId' | 'productCode' | 'productName'>;

function productDisplayName(products: SalesUnitProductOption[], productId: string) {
  return products.find((product) => product.productId === productId)?.productName ?? '';
}

function matchProductInput(products: SalesUnitProductOption[], value: string) {
  const normalized = value.trim();
  return products.find(
    (product) =>
      product.productName === normalized ||
      product.productCode.toUpperCase() === normalized.toUpperCase() ||
      product.productId === normalized
  );
}

function defaultSalesUnitComponents(product: Pick<ProductRecord, 'productId' | 'productName'>): SalesUnitComponentForm[] {
  return [
    {
      id: nextSalesUnitComponentId(),
      productId: product.productId,
      productInput: product.productName,
      quantity: '1'
    }
  ];
}

function salesUnitComponentsFromRow(row: ProductTableRow, products: SalesUnitProductOption[], fallbackProduct?: Pick<ProductRecord, 'productId' | 'productName'>) {
  if (Array.isArray(row.components)) {
    return row.components.map((component) => {
      const record = component && typeof component === 'object' ? (component as Record<string, unknown>) : {};
      const productId = String(record.productId ?? '');
      return {
        id: nextSalesUnitComponentId(),
        productId,
        productInput: productDisplayName(products, productId) || String(record.productName ?? ''),
        quantity: String(record.quantity ?? '1')
      };
    });
  }
  const productId = String(row.productId ?? fallbackProduct?.productId ?? '');
  if (!productId) {
    return [];
  }
  return [
    {
      id: nextSalesUnitComponentId(),
      productId,
      productInput: productDisplayName(products, productId) || String(row.productName ?? fallbackProduct?.productName ?? ''),
      quantity: '1'
    }
  ];
}

function salesUnitComponentsInput(components: SalesUnitComponentForm[], products: SalesUnitProductOption[]) {
  return components
    .map((component) => {
      const product = products.find((item) => item.productId === component.productId) ?? matchProductInput(products, component.productInput);
      if (!product) {
        return null;
      }
      return {
        productId: product.productId,
        quantity: Number(component.quantity)
      };
    })
    .filter((component): component is { productId: string; quantity: number } => Boolean(component));
}

function normalizedComponentQuantity(value: unknown) {
  return normalizedQuantityValue(value);
}

function SalesUnitComponentsEditor({
  products,
  components,
  onChange
}: {
  products: SalesUnitProductOption[];
  components: SalesUnitComponentForm[];
  onChange: (components: SalesUnitComponentForm[]) => void;
}) {
  const componentForProduct = (productId: string) => components.find((component) => component.productId === productId);
  const toggleProductComponent = (product: SalesUnitProductOption, checked: boolean) => {
    if (!checked) {
      onChange(components.filter((component) => component.productId !== product.productId));
      return;
    }
    if (componentForProduct(product.productId)) {
      return;
    }
    onChange([
      ...components,
      {
        id: nextSalesUnitComponentId(),
        productId: product.productId,
        productInput: product.productName,
        quantity: '1'
      }
    ]);
  };
  const updateComponentQuantity = (product: SalesUnitProductOption, value: string) => {
    const nextQuantity = normalizedComponentQuantity(value);
    if (!componentForProduct(product.productId)) {
      onChange([
        ...components,
        {
          id: nextSalesUnitComponentId(),
          productId: product.productId,
          productInput: product.productName,
          quantity: nextQuantity
        }
      ]);
      return;
    }
    onChange(components.map((component) => (component.productId === product.productId ? { ...component, productInput: product.productName, quantity: nextQuantity } : component)));
  };

  return (
    <div className="product-detail__write-field product-detail__write-field--wide">
      <span>组成产品</span>
      <div className="product-detail__component-list">
        {products.map((product) => {
          const component = componentForProduct(product.productId);
          const checked = Boolean(component);
          return (
            <div className="product-detail__component-row" key={product.productId}>
              <label className="product-detail__component-choice">
                <input
                  checked={checked}
                  type="checkbox"
                  onChange={(event) => toggleProductComponent(product, event.target.checked)}
                />
                <span>
                  <strong>{product.productName}</strong>
                  <small>{product.productCode}</small>
                </span>
              </label>
              {checked ? (
                <label className="product-detail__component-quantity">
                  <span>件数</span>
                  <QuantityStepper value={component?.quantity ?? '1'} onChange={(value) => updateComponentQuantity(product, value)} />
                </label>
              ) : null}
            </div>
          );
        })}
        {products.length === 0 ? <span className="product-detail__subtle">暂无可选择货品</span> : null}
      </div>
    </div>
  );
}

function selectedSalesUnitComponents(components: SalesUnitComponentForm[], products: SalesUnitProductOption[]) {
  return salesUnitComponentsInput(components, products);
}

function salesUnitComponentsRequiredMessage(components: SalesUnitComponentForm[], products: SalesUnitProductOption[]) {
  return selectedSalesUnitComponents(components, products).length === 0 ? '至少选择一个组成产品。' : null;
}

type ProductWriteCostForm = {
  effectiveFrom: string;
  estimatedBomCost: string;
  materialCost: string;
  packagingCost: string;
  processingCost: string;
  lossCost: string;
  changeReason: string;
};

type ProductWritePriceForm = {
  effectiveFrom: string;
  msrp: string;
  standardPrice: string;
  channelGuidancePrice: string;
  floorPrice: string;
  internalReferencePrice: string;
  changeReason: string;
};

type DrawerState =
  | { type: 'cost' | 'price'; version: VersionNode }
  | { type: 'sales-unit'; row: ProductTableRow }
  | null;

function isProductTabKey(value: string | null): value is ProductTabKey {
  return value !== null && tabKeys.has(value as ProductTabKey);
}

function initialTab() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab');
  return isProductTabKey(tab) ? tab : 'overview';
}

function setUrlTab(tab: ProductTabKey) {
  const url = new URL(window.location.href);
  url.searchParams.set('tab', tab);
  window.history.replaceState({}, '', `${url.pathname}${url.search}`);
}

function ProductShell({ children, activePage = 'product-detail' }: { children: React.ReactNode; activePage?: string }) {
  return (
    <AppShell
      activeCenter="product"
      activePage={activePage}
      navModel={appNavCenters}
    >
      {children}
    </AppShell>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={['product-detail__field', className].filter(Boolean).join(' ')}>
      <span className="product-detail__field-label">{label}</span>
      <span className="product-detail__field-value">{children}</span>
    </div>
  );
}

function productWriteProfileFormFromDetail(detail: ProductDetail): ProductWriteProfileForm {
  return {
    productCode: detail.product.productCode,
    productName: detail.product.productName,
    brandName: detail.product.brandName,
    specification: detail.product.specification,
    category: detail.product.category,
    productOwner: detail.product.productOwner,
    lifecycleStage: detail.product.lifecycleStage,
    productNote: detail.product.productNote,
    status: detail.product.status
  };
}

function productWriteCostFormFromDetail(detail: ProductDetail): ProductWriteCostForm {
  const costVersion = detail.costVersions[0];
  return {
    effectiveFrom: costVersion?.effectiveFrom ?? todayInputValue(),
    estimatedBomCost: numberInputValue(costModelTotalFromVersion(costVersion) ?? snapshotNumber(costVersion, 'factoryCost')),
    materialCost: numberInputValue(snapshotNumber(costVersion, 'materialCost') ?? snapshotNumber(costVersion, 'minimumUnitCost')),
    packagingCost: numberInputValue(snapshotNumber(costVersion, 'packagingCost')),
    processingCost: numberInputValue(snapshotNumber(costVersion, 'processingCost')),
    lossCost: numberInputValue(snapshotNumber(costVersion, 'lossCost')),
    changeReason: costVersion?.changeReason ?? '新增成本版本'
  };
}

function productWritePriceFormFromDetail(detail: ProductDetail): ProductWritePriceForm {
  const priceVersion = detail.priceVersions[0];
  return {
    effectiveFrom: priceVersion?.effectiveFrom ?? todayInputValue(),
    msrp: numberInputValue(snapshotNumber(priceVersion, 'msrp')),
    standardPrice: numberInputValue(snapshotNumber(priceVersion, 'standardPrice') ?? snapshotNumber(priceVersion, 'expectedDealPrice')),
    channelGuidancePrice: numberInputValue(snapshotNumber(priceVersion, 'channelGuidancePrice') ?? snapshotNumber(priceVersion, 'supplyPrice')),
    floorPrice: numberInputValue(snapshotNumber(priceVersion, 'floorPrice')),
    internalReferencePrice: numberInputValue(snapshotNumber(priceVersion, 'internalReferencePrice')),
    changeReason: priceVersion?.changeReason ?? '新增价格版本'
  };
}

function PanelHeader({
  title,
  description,
  action
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="product-detail__panel-header">
      <div className="product-detail__panel-title">
        <div className="ds-heading-with-help">
          <h2>{title}</h2>
          {description ? <InfoTooltip content={description} label={`${title}说明`} /> : null}
        </div>
      </div>
      {action}
    </div>
  );
}

function ProductWritePanel({
  detail,
  products,
  canEditProduct,
  canManageCost,
  canManagePrice,
  canManageSalesUnit,
  requestedAction,
  renderPanel,
  onRequestedActionHandled,
  onSaved
}: {
  detail: ProductDetail;
  products: ProductListRecord[];
  canEditProduct: boolean;
  canManageCost: boolean;
  canManagePrice: boolean;
  canManageSalesUnit: boolean;
  requestedAction?: ProductMaintenanceRequest;
  renderPanel: boolean;
  onRequestedActionHandled?: (requestId: number) => void;
  onSaved: () => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [maintenanceDrawer, setMaintenanceDrawer] = useState<'product' | 'cost' | 'price' | 'sku' | null>(null);
  const [catalogOptions, setCatalogOptions] = useState<ProductCatalogDictionaries>(() => cloneCatalogOptions());
  const [catalogDrawerOpen, setCatalogDrawerOpen] = useState(false);
  const [catalogKind, setCatalogKind] = useState<ProductCatalogKind>('brands');
  const [catalogEditId, setCatalogEditId] = useState<string | null>(null);
  const [catalogDeleteTarget, setCatalogDeleteTarget] = useState<ProductCatalogOption | null>(null);
  const [catalogForm, setCatalogForm] = useState({ name: '', code: '', owner: '', status: '启用' });
  const [catalogSaving, setCatalogSaving] = useState(false);
  const [catalogDeleting, setCatalogDeleting] = useState(false);
  const [productForm, setProductForm] = useState<ProductWriteProfileForm>(() => productWriteProfileFormFromDetail(detail));
  const [productFormDirty, setProductFormDirty] = useState(false);
  const [costForm, setCostForm] = useState<ProductWriteCostForm>(() => productWriteCostFormFromDetail(detail));
  const [costFormDirty, setCostFormDirty] = useState(false);
  const [priceForm, setPriceForm] = useState<ProductWritePriceForm>(() => productWritePriceFormFromDetail(detail));
  const [priceFormDirty, setPriceFormDirty] = useState(false);
  const [productWriteSaving, setProductWriteSaving] = useState(false);
  const [costWriteSaving, setCostWriteSaving] = useState(false);
  const [priceWriteSaving, setPriceWriteSaving] = useState(false);
  const writeOperationInFlightRef = useRef(new Set<'product' | 'cost' | 'price'>());
  const handledMaintenanceRequestIdRef = useRef<number | null>(null);
  const [salesUnitForm, setSalesUnitForm] = useState({
    salesUnitCode: '',
    name: '',
    owner: '',
    listingStatus: '停用',
    status: '停用',
    components: defaultSalesUnitComponents(detail.product)
  });
  const [salesUnitFormDirty, setSalesUnitFormDirty] = useState(false);
  const [salesUnitSaving, setSalesUnitSaving] = useState(false);
  const salesUnitProducts = useMemo(() => {
    return products.some((product) => product.productId === detail.product.productId)
      ? products
      : [detail.product as ProductListRecord, ...products];
  }, [detail.product, products]);

  function updateProductField(key: keyof ProductWriteProfileForm, value: string) {
    setProductFormDirty(true);
    setProductForm((form) => ({ ...form, [key]: value }));
  }

  function updateCostField(key: keyof typeof costForm, value: string) {
    setCostFormDirty(true);
    setCostForm((form) => {
      const next = { ...form, [key]: value };
      if (['materialCost', 'packagingCost', 'processingCost', 'lossCost'].includes(key)) {
        next.estimatedBomCost = numberInputValue(writeCostFormTotal(next));
      }
      return next;
    });
  }

  function writeCostFormTotal(form: typeof costForm) {
    return sumCostModelValues([
      parseFinancialNumber(form.materialCost),
      parseFinancialNumber(form.packagingCost),
      parseFinancialNumber(form.processingCost),
      parseFinancialNumber(form.lossCost)
    ]);
  }

  function updatePriceField(key: keyof typeof priceForm, value: string) {
    setPriceFormDirty(true);
    setPriceForm((form) => ({ ...form, [key]: value }));
  }

  const refreshCatalogOptions = useCallback(() => {
    return listProductCatalogOptions()
      .then((response) => {
        setCatalogOptions(response.data);
        return response.data;
      });
  }, []);

  const openProductMaintenanceDrawer = useCallback(() => {
    void refreshCatalogOptions();
    setProductForm(productWriteProfileFormFromDetail(detail));
    setProductFormDirty(false);
    setMaintenanceDrawer('product');
  }, [detail, refreshCatalogOptions]);

  const openMaintenanceDrawer = useCallback((type: ProductMaintenanceAction) => {
    if (type === 'product') {
      openProductMaintenanceDrawer();
      return;
    }
    if (type === 'cost') {
      setCostForm(productWriteCostFormFromDetail(detail));
      setCostFormDirty(false);
    }
    if (type === 'price') {
      setPriceForm(productWritePriceFormFromDetail(detail));
      setPriceFormDirty(false);
    }
    if (type === 'sku') {
      setSalesUnitForm({
        salesUnitCode: '',
        name: '',
        owner: skuOwnerOptions(catalogOptions)[0]?.id ?? '',
        listingStatus: '停用',
        status: '停用',
        components: defaultSalesUnitComponents(detail.product)
      });
      setSalesUnitFormDirty(false);
    }
    setMaintenanceDrawer(type);
  }, [catalogOptions, detail, openProductMaintenanceDrawer]);

  useEffect(() => {
    if (requestedAction && handledMaintenanceRequestIdRef.current !== requestedAction.id) {
      handledMaintenanceRequestIdRef.current = requestedAction.id;
      openMaintenanceDrawer(requestedAction.type);
      onRequestedActionHandled?.(requestedAction.id);
    }
  }, [onRequestedActionHandled, openMaintenanceDrawer, requestedAction]);


  useEffect(() => {
    if (!productFormDirty) {
      setProductForm(productWriteProfileFormFromDetail(detail));
    }
    if (!costFormDirty) {
      setCostForm(productWriteCostFormFromDetail(detail));
    }
    if (!priceFormDirty) {
      setPriceForm(productWritePriceFormFromDetail(detail));
    }
    if (!salesUnitFormDirty) {
      setSalesUnitForm({
        salesUnitCode: '',
        name: '',
        owner: skuOwnerOptions(catalogOptions)[0]?.id ?? '',
        listingStatus: '停用',
        status: '停用',
        components: defaultSalesUnitComponents(detail.product)
      });
    }
  }, [catalogOptions, costFormDirty, detail, priceFormDirty, productFormDirty, salesUnitFormDirty]);

  useEffect(() => {
    void refreshCatalogOptions();
  }, [refreshCatalogOptions]);

  useEffect(() => {
    if (maintenanceDrawer === 'product' || catalogDrawerOpen) {
      void refreshCatalogOptions();
    }
  }, [catalogDrawerOpen, maintenanceDrawer, refreshCatalogOptions]);

  const hasUnsavedMaintenanceChanges = Boolean(
    (maintenanceDrawer === 'product' && productFormDirty) ||
      (maintenanceDrawer === 'cost' && costFormDirty) ||
      (maintenanceDrawer === 'price' && priceFormDirty) ||
      (maintenanceDrawer === 'sku' && salesUnitFormDirty)
  );
  useUnsavedChangesWarning(hasUnsavedMaintenanceChanges, '当前产品维护窗口有未保存改动，离开后这些内容将丢失。');

  function openCatalogManager(kind: ProductCatalogKind = 'brands') {
    void refreshCatalogOptions().then((options) =>
      setCatalogForm((form) => ({ ...form, owner: defaultProductOwnerLabel(options, form.owner) }))
    );
    setCatalogKind(kind);
    setCatalogEditId(null);
    setCatalogForm(emptyCatalogForm(catalogOptions));
    setMaintenanceDrawer(null);
    setCatalogDrawerOpen(true);
  }

  function changeCatalogKind(kind: ProductCatalogKind) {
    setCatalogKind(kind);
    setCatalogEditId(null);
    setCatalogForm(emptyCatalogForm(catalogOptions, catalogForm.owner));
  }

  function editCatalogOption(option: ProductCatalogOption) {
    setCatalogEditId(option.id);
    setCatalogForm({
      name: option.name,
      code: option.code,
      owner: defaultProductOwnerLabel(catalogOptions, option.owner ?? catalogOptions.owners[0]?.label),
      status: option.status
    });
  }

  async function saveCatalogOption() {
    if (catalogSaving || catalogDeleting) {
      return;
    }
    const input = catalogFormInput(catalogForm);
    if (!input.name || !input.code) {
      setMessage('请填写目录名称和编码');
      return;
    }
    const pendingMessage = '正在保存目录项...';
    const operation = beginAppOperation(pendingMessage, { dedupeKey: `product-write-catalog-save:${catalogKind}:${catalogEditId ?? input.code}` });
    setCatalogSaving(true);
    setMessage(pendingMessage);
    try {
      const response = catalogEditId
        ? await updateProductCatalogOption(catalogKind, catalogEditId, input)
        : await createProductCatalogOption(catalogKind, input);
      const nextCatalogOptions = catalogOptionsWithSavedOption(catalogOptions, catalogKind, response.data);
      setCatalogOptions(nextCatalogOptions);
      setCatalogEditId(null);
      setCatalogForm(emptyCatalogForm(nextCatalogOptions, response.data.owner));
      onSaved();
      const message = `${catalogKindLabels[catalogKind]} ${response.data.name} 已保存`;
      setMessage(message);
      operation.update({ message, tone: 'success' });
    } catch (error) {
      const message = getApiErrorMessage(error, '目录项保存失败，请检查登录状态和权限。');
      setMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setCatalogSaving(false);
    }
  }

  async function deleteCatalogOption(option: ProductCatalogOption) {
    if (catalogSaving || catalogDeleting) {
      return;
    }
    const pendingMessage = `正在删除${catalogKindLabels[catalogKind]}...`;
    const operation = beginAppOperation(pendingMessage, { dedupeKey: `product-write-catalog-delete:${catalogKind}:${option.id}` });
    setCatalogDeleting(true);
    setMessage(pendingMessage);
    try {
      await deleteProductCatalogOption(catalogKind, option.id);
      setCatalogOptions((current) => ({
        ...current,
        [catalogKind]: current[catalogKind].filter((item) => item.id !== option.id)
      }));
      setCatalogDeleteTarget(null);
      setCatalogEditId((current) => (current === option.id ? null : current));
      const message = `${catalogKindLabels[catalogKind]} ${option.name} 已删除`;
      setMessage(message);
      operation.update({ message, tone: 'success' });
    } catch (error) {
      const message = getApiErrorMessage(error, '删除目录项失败，请检查登录状态和权限。');
      setMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setCatalogDeleting(false);
    }
  }

  async function runWrite(type: 'product' | 'cost' | 'price', label: string, action: () => Promise<unknown>) {
    if (writeOperationInFlightRef.current.has(type)) {
      return false;
    }
    writeOperationInFlightRef.current.add(type);
    const setSaving = type === 'product' ? setProductWriteSaving : type === 'cost' ? setCostWriteSaving : setPriceWriteSaving;
    const pendingMessage = `正在保存${label}...`;
    const operation = beginAppOperation(pendingMessage, {
      dedupeKey: `product-write-${type}:${detail.product.productId}`
    });
    setSaving(true);
    setMessage(pendingMessage);
    try {
      await action();
      const message = `${label}已保存`;
      setMessage(message);
      setMaintenanceDrawer(null);
      onSaved();
      operation.update({ message, tone: 'success' });
      return true;
    } catch (error) {
      const message = getApiErrorMessage(error, `${label}保存失败，请检查登录状态和权限。`);
      setMessage(message);
      operation.update({ message, tone: 'error' });
      return false;
    } finally {
      writeOperationInFlightRef.current.delete(type);
      setSaving(false);
    }
  }

  async function saveWriteCostVersion() {
    const estimatedBomCost = writeCostFormTotal(costForm) ?? parseFinancialNumber(costForm.estimatedBomCost);
    const materialCost = parseFinancialNumber(costForm.materialCost);
    const packagingCost = parseFinancialNumber(costForm.packagingCost);
    const processingCost = parseFinancialNumber(costForm.processingCost);
    const lossCost = parseFinancialNumber(costForm.lossCost);
    if ([estimatedBomCost, materialCost, packagingCost, processingCost, lossCost].some((value) => value === null)) {
      setMessage('保存失败：成本字段必须是有效数字，空字段不会按 0 保存。');
      return;
    }
    const saved = await runWrite('cost', '成本版本', () =>
      addProductCostVersion(detail.product.productId, {
        effectiveFrom: costForm.effectiveFrom,
        estimatedBomCost,
        materialCost,
        packagingCost,
        processingCost,
        lossCost,
        changeReason: costForm.changeReason
      })
    );
    if (saved) {
      setCostFormDirty(false);
    }
  }

  async function saveWritePriceVersion() {
    const msrp = parseFinancialNumber(priceForm.msrp);
    const standardPrice = parseFinancialNumber(priceForm.standardPrice);
    const channelGuidancePrice = parseFinancialNumber(priceForm.channelGuidancePrice);
    const floorPrice = parseFinancialNumber(priceForm.floorPrice);
    const internalReferencePrice = parseFinancialNumber(priceForm.internalReferencePrice);
    if ([msrp, standardPrice, channelGuidancePrice, floorPrice, internalReferencePrice].some((value) => value === null)) {
      setMessage('保存失败：价格字段必须是有效数字，空字段不会按 0 保存。');
      return;
    }
    const saved = await runWrite('price', '价格版本', () =>
      addProductPriceVersion(detail.product.productId, {
        effectiveFrom: priceForm.effectiveFrom,
        msrp,
        standardPrice,
        channelGuidancePrice,
        floorPrice,
        internalReferencePrice,
        changeReason: priceForm.changeReason
      })
    );
    if (saved) {
      setPriceFormDirty(false);
    }
  }

  async function saveWriteSalesUnit() {
    if (salesUnitSaving) {
      return;
    }
    if (!salesUnitForm.name.trim()) {
      setMessage('货品名称为必填项。');
      return;
    }
    const components = selectedSalesUnitComponents(salesUnitForm.components, salesUnitProducts);
    const componentRequiredMessage = components.length === 0 ? '至少选择一个组成产品。' : null;
    if (componentRequiredMessage) {
      setMessage(componentRequiredMessage);
      return;
    }
    const operation = beginAppOperation('正在新增货品...', { dedupeKey: `product-write-sales-unit-create:${detail.product.productId}` });
    setSalesUnitSaving(true);
    setMessage('正在新增货品...');
    try {
      await createSalesUnit({
        ...salesUnitFormInput(salesUnitForm, skuOwnerOptions(catalogOptions)),
        productId: detail.product.productId,
        components
      });
      setSalesUnitFormDirty(false);
      setMaintenanceDrawer(null);
      onSaved();
      const message = '货品已新增';
      setMessage(message);
      operation.update({ message, tone: 'success' });
    } catch (error) {
      const message = getApiErrorMessage(error, '新增货品失败，请检查登录状态和权限。');
      setMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setSalesUnitSaving(false);
    }
  }

  if (!canEditProduct && !canManageCost && !canManagePrice && !canManageSalesUnit) {
    return null;
  }

  return (
    <>
      {renderPanel ? (
        <section className="product-detail__panel">
          <PanelHeader description="维护产品基础信息；货品编号是店铺和仓库共用的唯一标识。" title="产品资料" />
          <div className="product-detail__action-grid">
            {canEditProduct ? (
              <button className="product-detail__action-card" onClick={openProductMaintenanceDrawer} type="button">
                <strong>产品资料</strong>
                <span>维护产品编码、名称、规格、分类和状态。</span>
              </button>
            ) : null}
            {canManageCost ? (
              <button className="product-detail__action-card" onClick={() => openMaintenanceDrawer('cost')} type="button">
                <strong>成本版本</strong>
                <span>新增货品测算成本和明细成本版本。</span>
              </button>
            ) : null}
            {canManagePrice ? (
              <button className="product-detail__action-card" onClick={() => openMaintenanceDrawer('price')} type="button">
                <strong>价格版本</strong>
                <span>新增建议零售价、标准售价和供货价。</span>
              </button>
            ) : null}
            {canManageSalesUnit ? (
              <button aria-label="关联货品" className="product-detail__action-card" onClick={() => openMaintenanceDrawer('sku')} type="button">
                <strong>关联货品</strong>
                <span>为当前产品资料创建货品，并维护组成产品。</span>
              </button>
            ) : null}
          </div>
          {message ? <FeedbackNotice tone={productFeedbackTone(message)}>{message}</FeedbackNotice> : null}
        </section>
      ) : null}
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', disabled: productWriteSaving, onClick: () => setMaintenanceDrawer(null) },
          ...(canEditProduct
            ? [
                {
                  key: 'save-product',
                  label: '保存产品资料',
                  onClick: () =>
                    void runWrite('product', '产品资料', () =>
                      updateProduct(detail.product.productId, {
                        ...productForm,
                        productOwner: ownerSubmitValue(catalogOptions.owners, productForm.productOwner)
                      })
                    ),
                  variant: 'primary' as const,
                  loading: productWriteSaving,
                  loadingLabel: '正在保存产品资料'
                }
              ]
            : [])
        ]}
        onClose={() => {
          if (!productWriteSaving) {
            setMaintenanceDrawer(null);
          }
        }}
        open={maintenanceDrawer === 'product'}
        subtitle={detail.product.productCode}
        title="产品资料"
        width="lg"
      >
        <div className="product-detail__write-grid">
            <label className="product-detail__write-field">
              <span>货品名称</span>
              <input className="ds-input" value={productForm.productName} onChange={(event) => updateProductField('productName', event.target.value)} />
            </label>
            <label className="product-detail__write-field">
              <span>产品编码</span>
              <input className="ds-input" readOnly value={productForm.productCode} />
            </label>
            <label className="product-detail__write-field">
              <span>品牌</span>
              <Combobox options={catalogComboboxOptions(catalogOptions.brands)} value={productForm.brandName} onChange={(value) => updateProductField('brandName', value)} />
            </label>
            <label className="product-detail__write-field">
              <span>分类</span>
              <Combobox options={catalogComboboxOptions(catalogOptions.categories)} value={productForm.category} onChange={(value) => updateProductField('category', value)} />
            </label>
            <label className="product-detail__write-field">
              <span>规格</span>
              <Combobox options={catalogComboboxOptions(catalogOptions.specifications)} value={productForm.specification} onChange={(value) => updateProductField('specification', value)} />
            </label>
            <label className="product-detail__write-field">
              <span>维护负责人</span>
              <OwnerSelect options={catalogOptions.owners} value={productForm.productOwner} onChange={(value) => updateProductField('productOwner', value)} />
            </label>
            <label className="product-detail__write-field">
              <span>生命周期</span>
              <Combobox options={catalogComboboxOptions(lifecycleStageOptions(catalogOptions, [productForm.lifecycleStage]))} value={productForm.lifecycleStage} onChange={(value) => updateProductField('lifecycleStage', value)} />
            </label>
            <label className="product-detail__write-field">
              <span>状态</span>
              <Select
                ariaLabel="状态"
                onValueChange={(nextValue) => updateProductField('status', nextValue)}
                options={[
                  { label: '启用', value: '启用' },
                  { label: '停用', value: '停用' }
                ]}
                value={productForm.status}
              />
            </label>
            <label className="product-detail__write-field product-detail__write-field--wide">
              <span>核算备注</span>
              <textarea className="ds-input" value={productForm.productNote} onChange={(event) => updateProductField('productNote', event.target.value)} />
            </label>
            <div className="product-detail__write-actions">
              <CatalogManagementButton onClick={() => openCatalogManager()} />
            </div>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[{ key: 'close', label: '关闭', disabled: catalogSaving || catalogDeleting, onClick: () => setCatalogDrawerOpen(false) }]}
        onClose={() => {
          if (!catalogSaving && !catalogDeleting) {
            setCatalogDrawerOpen(false);
          }
        }}
        open={catalogDrawerOpen}
        subtitle="新增或编辑后可立即在产品表单下拉中选择"
        title={catalogManagementButtonLabel}
        layout="workspace"
        width="xl"
      >
        <CatalogManagerContent
          catalogEditId={catalogEditId}
          catalogForm={catalogForm}
          catalogKind={catalogKind}
          catalogOptions={catalogOptions}
          onCancelEdit={() => {
            setCatalogEditId(null);
            setCatalogForm(emptyCatalogForm(catalogOptions, catalogForm.owner));
          }}
          onCatalogFormChange={setCatalogForm}
          onCatalogKindChange={changeCatalogKind}
          onDeleteOption={setCatalogDeleteTarget}
          onEditOption={editCatalogOption}
          onSave={() => void saveCatalogOption()}
          busy={catalogSaving || catalogDeleting}
        />
      </DetailDrawer>
      <ConfirmDialog
        cancelDisabled={catalogDeleting}
        confirmText="删除目录项"
        description={`删除后 ${catalogDeleteTarget?.name ?? ''} 将从当前目录下拉中移除。`}
        loading={catalogDeleting}
        onCancel={() => {
          if (!catalogDeleting) {
            setCatalogDeleteTarget(null);
          }
        }}
        onConfirm={() => {
          if (catalogDeleteTarget) {
            void deleteCatalogOption(catalogDeleteTarget);
          }
        }}
        open={Boolean(catalogDeleteTarget)}
        risk="danger"
        title="删除目录项"
      />
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', disabled: costWriteSaving, onClick: () => setMaintenanceDrawer(null) },
          {
            key: 'create-cost',
            label: '新增成本版本',
            loading: costWriteSaving,
            loadingLabel: '正在新增成本版本',
            onClick: () => void saveWriteCostVersion(),
            variant: 'primary'
          }
        ]}
        onClose={() => {
          if (!costWriteSaving) {
            setMaintenanceDrawer(null);
          }
        }}
        open={maintenanceDrawer === 'cost'}
        subtitle={detail.product.productName}
        title="新增成本版本"
        width="lg"
      >
        <div className="product-detail__write-grid">
            <label className="product-detail__write-field">
              <span>生效日期</span>
              <DatePicker ariaLabel="生效日期" value={costForm.effectiveFrom} onValueChange={(value) => updateCostField('effectiveFrom', value)} />
            </label>
            <label className="product-detail__write-field">
              <span>测算成本</span>
              <input className="ds-input" readOnly value={numberInputValue(writeCostFormTotal(costForm) ?? parseFinancialNumber(costForm.estimatedBomCost))} />
            </label>
            <label className="product-detail__write-field">
              <span>原料成本</span>
              <input className="ds-input" value={costForm.materialCost} onChange={(event) => updateCostField('materialCost', event.target.value)} />
            </label>
            <label className="product-detail__write-field">
              <span>包材成本</span>
              <input className="ds-input" value={costForm.packagingCost} onChange={(event) => updateCostField('packagingCost', event.target.value)} />
            </label>
            <label className="product-detail__write-field">
              <span>加工成本</span>
              <input className="ds-input" value={costForm.processingCost} onChange={(event) => updateCostField('processingCost', event.target.value)} />
            </label>
            <label className="product-detail__write-field">
              <span>损耗成本</span>
              <input className="ds-input" value={costForm.lossCost} onChange={(event) => updateCostField('lossCost', event.target.value)} />
            </label>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', disabled: priceWriteSaving, onClick: () => setMaintenanceDrawer(null) },
          {
            key: 'create-price',
            label: '新增价格版本',
            loading: priceWriteSaving,
            loadingLabel: '正在新增价格版本',
            onClick: () => void saveWritePriceVersion(),
            variant: 'primary'
          }
        ]}
        onClose={() => {
          if (!priceWriteSaving) {
            setMaintenanceDrawer(null);
          }
        }}
        open={maintenanceDrawer === 'price'}
        subtitle={detail.product.productName}
        title="新增价格版本"
        width="lg"
      >
        <div className="product-detail__write-grid">
            <label className="product-detail__write-field">
              <span>生效日期</span>
              <DatePicker ariaLabel="生效日期" value={priceForm.effectiveFrom} onValueChange={(value) => updatePriceField('effectiveFrom', value)} />
            </label>
            <label className="product-detail__write-field">
              <span>建议零售价</span>
              <input className="ds-input" value={priceForm.msrp} onChange={(event) => updatePriceField('msrp', event.target.value)} />
            </label>
            <label className="product-detail__write-field">
              <span>标准售价</span>
              <input className="ds-input" value={priceForm.standardPrice} onChange={(event) => updatePriceField('standardPrice', event.target.value)} />
            </label>
            <label className="product-detail__write-field">
              <span>供货价</span>
              <input className="ds-input" value={priceForm.channelGuidancePrice} onChange={(event) => updatePriceField('channelGuidancePrice', event.target.value)} />
            </label>
            <label className="product-detail__write-field">
              <span>最低允许价</span>
              <input className="ds-input" value={priceForm.floorPrice} onChange={(event) => updatePriceField('floorPrice', event.target.value)} />
            </label>
            <label className="product-detail__write-field">
              <span>内部参考价</span>
              <input className="ds-input" value={priceForm.internalReferencePrice} onChange={(event) => updatePriceField('internalReferencePrice', event.target.value)} />
            </label>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', disabled: salesUnitSaving, onClick: () => setMaintenanceDrawer(null) },
          {
            key: 'create-sku',
            label: '新增货品',
            loading: salesUnitSaving,
            loadingLabel: '正在新增货品',
            onClick: () => void saveWriteSalesUnit(),
            variant: 'primary'
          }
        ]}
        onClose={() => {
          if (!salesUnitSaving) {
            setMaintenanceDrawer(null);
          }
        }}
        open={maintenanceDrawer === 'sku'}
        subtitle={detail.product.productName}
        title="新增货品"
        width="md"
      >
        <div className="product-detail__write-grid">
            <label className="product-detail__write-field">
              <span>货品名称</span>
              <input className="ds-input" value={salesUnitForm.name} onChange={(event) => { setSalesUnitFormDirty(true); setSalesUnitForm((form) => ({ ...form, name: event.target.value })); }} />
            </label>
            <label className="product-detail__write-field">
              <span>货品编号</span>
              <input className="ds-input" value={salesUnitForm.salesUnitCode} onChange={(event) => { setSalesUnitFormDirty(true); setSalesUnitForm((form) => ({ ...form, salesUnitCode: event.target.value })); }} />
            </label>
            <label className="product-detail__write-field">
              <span>维护负责人</span>
              <OwnerSelect
                options={skuOwnerOptions(catalogOptions)}
                value={salesUnitForm.owner}
                onChange={(value) => {
                  setSalesUnitFormDirty(true);
                  setSalesUnitForm((form) => ({ ...form, owner: value }));
                }}
              />
            </label>
            <label className="product-detail__write-field">
              <span>销售状态</span>
              <Select
                ariaLabel="销售状态"
                onValueChange={(listingStatus) => {
                  setSalesUnitFormDirty(true);
                  setSalesUnitForm((form) => ({
                    ...form,
                    listingStatus,
                    status: salesUnitStatusFromListingStatus(listingStatus)
                  }));
                }}
                options={[
                  { label: '启用', value: '启用' },
                  { label: '停用', value: '停用' }
                ]}
                value={salesUnitForm.listingStatus}
              />
            </label>
            <SalesUnitComponentsEditor
              components={salesUnitForm.components}
              products={salesUnitProducts}
              onChange={(components) => {
                setSalesUnitFormDirty(true);
                setSalesUnitForm((form) => ({ ...form, components }));
              }}
            />
        </div>
      </DetailDrawer>
    </>
  );
}

function snapshotNumber(version: VersionNode | undefined, key: string) {
  const value = version?.snapshot?.[key];
  return typeof value === 'number' ? value : null;
}

function snapshotStringMap<T extends string>(version: VersionNode | undefined, key: string, allowedKeys: readonly T[]) {
  const value = version?.snapshot?.[key];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {} as Partial<Record<T, string>>;
  }
  const allowed = new Set<string>(allowedKeys);
  return Object.entries(value as Record<string, unknown>).reduce<Partial<Record<T, string>>>((record, [entryKey, entryValue]) => {
    if (allowed.has(entryKey) && typeof entryValue === 'string' && entryValue.trim()) {
      record[entryKey as T] = entryValue.trim();
    }
    return record;
  }, {});
}

function costInputSourcesFromVersion(version: VersionNode | undefined) {
  return snapshotStringMap(version, 'costInputSources', costSheetCellKeys);
}

function costCellNotesFromVersion(version: VersionNode | undefined) {
  return snapshotStringMap(version, 'costCellNotes', costSheetCellKeys);
}

function costColumnFormulasFromVersion(version: VersionNode | undefined) {
  return snapshotStringMap(version, 'costColumnFormulas', costColumnFormulaKeys);
}

function costFormulaOverridesFromVersion(version: VersionNode | undefined) {
  return snapshotStringMap(version, 'costFormulaOverrides', costColumnFormulaKeys);
}

function priceColumnFormulasFromVersion(version: VersionNode | undefined) {
  return snapshotStringMap(version, 'priceColumnFormulas', priceColumnFormulaKeys);
}

function priceFormulaOverridesFromVersion(version: VersionNode | undefined) {
  return snapshotStringMap(version, 'priceFormulaOverrides', priceColumnFormulaKeys);
}

function priceInputSourcesFromVersion(version: VersionNode | undefined) {
  return snapshotStringMap(version, 'priceInputSources', priceColumnFormulaKeys);
}

function latestVersion(versions: VersionNode[]): VersionNode | undefined {
  return versions[0];
}

const costModelComponentKeys = ['materialCost', 'packagingCost', 'processingCost', 'lossCost'] as const;

function sumCostModelValues(values: Array<number | null>, requireComplete = false) {
  const numericValues = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (requireComplete && numericValues.length !== values.length) {
    return null;
  }
  if (numericValues.length === 0) {
    return null;
  }
  return numericValues.reduce((sum, value) => sum + value, 0);
}

function costModelTotalFromVersion(version: VersionNode | undefined) {
  const snapshotTotal = snapshotNumber(version, 'factoryCost') ?? snapshotNumber(version, 'estimatedBomCost');
  if (snapshotTotal !== null) {
    return snapshotTotal;
  }
  const componentTotal = sumCostModelValues(costModelComponentKeys.map((key) => snapshotNumber(version, key)));
  return componentTotal;
}

function costModelTotalFromForm(form: ProductFinancialForm, requireComplete = false) {
  return sumCostModelValues(
    [
      productFinancialInputNumber(form, 'materialCost'),
      productFinancialInputNumber(form, 'packagingCost'),
      productFinancialInputNumber(form, 'processingCost'),
      productFinancialInputNumber(form, 'lossCost')
    ],
    requireComplete
  );
}

function numberInputValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function parseFinancialNumber(value: string) {
  const normalized = value.trim();
  if (!normalized) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFormulaRateInput(value: string) {
  const normalized = value.trim().replace(/^=/, '');
  if (!normalized) {
    return null;
  }
  const isPercent = normalized.endsWith('%');
  const parsed = Number(normalized.replace(/%$/, ''));
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return isPercent ? parsed / 100 : parsed;
}

function spreadsheetColumnName(index: number) {
  let current = index + 1;
  let label = '';
  while (current > 0) {
    const remainder = (current - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    current = Math.floor((current - 1) / 26);
  }
  return label;
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function weightedTextLength(value: string) {
  return Array.from(value).reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 2 : 1), 0);
}

function splitFormulaArgs(input: string) {
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if ((char === '"' || char === "'") && input[index - 1] !== '\\') {
      quote = quote === char ? null : quote ?? char;
      continue;
    }
    if (quote) {
      continue;
    }
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    } else if (char === ',' && depth === 0) {
      args.push(input.slice(start, index).trim());
      start = index + 1;
    }
  }
  args.push(input.slice(start).trim());
  return args;
}

function parseFormulaLiteral(value: string) {
  const normalized = value.trim().replace(/[¥,]/g, '');
  if (!normalized) {
    return null;
  }
  const isPercent = normalized.endsWith('%');
  const parsed = Number(normalized.replace(/%$/, ''));
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return isPercent ? parsed / 100 : parsed;
}

function evaluateArithmeticExpression(expression: string, cells: Record<string, number | null>) {
  type Token = { type: 'number'; value: number } | { type: 'operator' | 'paren'; value: string };
  const tokens: Token[] = [];
  const source = expression.replace(/\$/g, '');
  let cursor = 0;

  while (cursor < source.length) {
    const char = source[cursor];
    if (/\s/.test(char)) {
      cursor += 1;
      continue;
    }
    if ('+-*/()'.includes(char)) {
      tokens.push({ type: char === '(' || char === ')' ? 'paren' : 'operator', value: char });
      cursor += 1;
      continue;
    }
    const numberMatch = source.slice(cursor).match(/^\d+(?:\.\d+)?%?/);
    if (numberMatch) {
      const raw = numberMatch[0];
      const isPercent = raw.endsWith('%');
      const parsed = Number(raw.replace(/%$/, ''));
      if (!Number.isFinite(parsed)) {
        return null;
      }
      tokens.push({ type: 'number', value: isPercent ? parsed / 100 : parsed });
      cursor += raw.length;
      continue;
    }
    const cellMatch = source.slice(cursor).match(/^([A-Z]+)(\d+)?\b/);
    if (cellMatch) {
      const column = cellMatch[1] ?? '';
      const value = cells[column];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return null;
      }
      tokens.push({ type: 'number', value });
      cursor += cellMatch[0].length;
      continue;
    }
    return null;
  }

  let index = 0;
  const peek = () => tokens[index];
  const consume = () => tokens[index++];

  const parseFactor = (): number | null => {
    const token = peek();
    if (!token) {
      return null;
    }
    if (token.type === 'operator' && (token.value === '+' || token.value === '-')) {
      consume();
      const value = parseFactor();
      return value === null ? null : token.value === '-' ? -value : value;
    }
    if (token.type === 'number') {
      consume();
      return token.value;
    }
    if (token.type === 'paren' && token.value === '(') {
      consume();
      const value = parseExpression();
      const close = consume();
      return close?.type === 'paren' && close.value === ')' ? value : null;
    }
    return null;
  };

  const parseTerm = (): number | null => {
    let value = parseFactor();
    while (value !== null && peek()?.type === 'operator' && (peek()?.value === '*' || peek()?.value === '/')) {
      const operator = consume().value;
      const right = parseFactor();
      if (right === null) {
        return null;
      }
      value = operator === '*' ? value * right : value / right;
      if (!Number.isFinite(value)) {
        return null;
      }
    }
    return value;
  };

  function parseExpression(): number | null {
    let value = parseTerm();
    while (value !== null && peek()?.type === 'operator' && (peek()?.value === '+' || peek()?.value === '-')) {
      const operator = consume().value;
      const right = parseTerm();
      if (right === null) {
        return null;
      }
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  }

  const result = parseExpression();
  if (result === null || index !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

function evaluateSheetFormula(input: string, cells: Record<string, number | null>): number | null {
  const normalized = input.trim();
  if (!normalized) {
    return null;
  }
  if (!normalized.startsWith('=')) {
    return parseFormulaLiteral(normalized);
  }

  const expression = normalized.slice(1).trim();
  const roundMatch = expression.match(/^ROUND\((.*)\)$/i);
  if (roundMatch) {
    const [valueExpression, precisionExpression = '0'] = splitFormulaArgs(roundMatch[1] ?? '');
    const value = evaluateSheetFormula(`=${valueExpression}`, cells);
    const precision = evaluateSheetFormula(`=${precisionExpression}`, cells);
    if (typeof value !== 'number' || typeof precision !== 'number') {
      return null;
    }
    const factor = 10 ** Math.trunc(precision);
    return Math.round(value * factor) / factor;
  }

  return evaluateArithmeticExpression(expression, cells);
}

function priceSheetEditValue(
  edits: Record<string, Partial<PriceSheetEdit>>,
  productId: string,
  key: keyof PriceSheetEdit,
  fallback: string
) {
  return edits[productId]?.[key] ?? fallback;
}

function costSheetEditValue(
  edits: Record<string, Partial<CostSheetEdit>>,
  productId: string,
  key: keyof CostSheetEdit,
  fallback: string
) {
  return edits[productId]?.[key] ?? fallback;
}

function numberSheetInput(value: number | null) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function todayInputValue() {
  return new Date().toISOString().slice(0, 10);
}

function productFinancialFormFromDetail(detail?: ProductDetail): ProductFinancialForm {
  const costVersion = detail?.costVersions[0];
  const priceVersion = detail?.priceVersions[0];
  const estimatedBomCost = costModelTotalFromVersion(costVersion);
  return {
    costEffectiveFrom: costVersion?.effectiveFrom ?? todayInputValue(),
    estimatedBomCost: numberInputValue(estimatedBomCost),
    materialCost: numberInputValue(snapshotNumber(costVersion, 'materialCost')),
    packagingCost: numberInputValue(snapshotNumber(costVersion, 'packagingCost')),
    processingCost: numberInputValue(snapshotNumber(costVersion, 'processingCost')),
    lossCost: numberInputValue(snapshotNumber(costVersion, 'lossCost')),
    costChangeReason: costVersion?.changeReason ?? '产品资料入口维护成本版本',
    priceEffectiveFrom: priceVersion?.effectiveFrom ?? todayInputValue(),
    msrp: numberInputValue(snapshotNumber(priceVersion, 'msrp')),
    standardPrice: numberInputValue(snapshotNumber(priceVersion, 'standardPrice')),
    channelGuidancePrice: numberInputValue(snapshotNumber(priceVersion, 'channelGuidancePrice')),
    floorPrice: numberInputValue(snapshotNumber(priceVersion, 'floorPrice')),
    internalReferencePrice: numberInputValue(snapshotNumber(priceVersion, 'internalReferencePrice')),
    priceChangeReason: priceVersion?.changeReason ?? '产品资料入口维护价格版本'
  };
}

function productFinancialInputNumber(form: ProductFinancialForm, key: keyof ProductFinancialForm) {
  return parseFinancialNumber(form[key]);
}

function financialInputHasValue(value: string) {
  return value.trim() !== '';
}

function assignFinancialInputNumber(
  input: Record<string, string | number>,
  form: ProductFinancialForm,
  key: keyof ProductFinancialForm,
  targetKey: string = key
) {
  if (!financialInputHasValue(form[key])) {
    return true;
  }
  const value = productFinancialInputNumber(form, key);
  if (value === null) {
    return false;
  }
  input[targetKey] = value;
  return true;
}

function productCostVersionInput(form: ProductFinancialForm) {
  const input: Record<string, string | number> = {
    effectiveFrom: form.costEffectiveFrom,
    changeReason: form.costChangeReason
  };
  const costKeys = ['materialCost', 'packagingCost', 'processingCost', 'lossCost'] as const;
  for (const key of costKeys) {
    if (!assignFinancialInputNumber(input, form, key)) {
      return undefined;
    }
  }
  const estimatedBomCost = costModelTotalFromForm(form) ?? productFinancialInputNumber(form, 'estimatedBomCost');
  if (estimatedBomCost !== null) {
    input.estimatedBomCost = estimatedBomCost;
  } else if (financialInputHasValue(form.estimatedBomCost)) {
    return undefined;
  }
  return Object.keys(input).some((key) => key !== 'effectiveFrom' && key !== 'changeReason') ? input : undefined;
}

function productPriceVersionInput(form: ProductFinancialForm) {
  const input: Record<string, string | number> = {
    effectiveFrom: form.priceEffectiveFrom,
    changeReason: form.priceChangeReason
  };
  const priceKeys = ['msrp', 'standardPrice', 'channelGuidancePrice', 'floorPrice', 'internalReferencePrice'] as const;
  for (const key of priceKeys) {
    if (!assignFinancialInputNumber(input, form, key)) {
      return undefined;
    }
  }
  return Object.keys(input).some((key) => key !== 'effectiveFrom' && key !== 'changeReason') ? input : undefined;
}

function marginFromFinancialForm(form: ProductFinancialForm) {
  const standardPrice = parseFinancialNumber(form.standardPrice);
  const bomCost = costModelTotalFromForm(form) ?? parseFinancialNumber(form.estimatedBomCost);
  if (standardPrice === null || bomCost === null || standardPrice <= 0) {
    return { grossProfit: null, grossProfitRate: null };
  }
  const grossProfit = standardPrice - bomCost;
  return { grossProfit, grossProfitRate: (grossProfit / standardPrice) * 100 };
}

function rowMargin(standardPrice: number | null, cost: number | null) {
  if (typeof standardPrice !== 'number' || typeof cost !== 'number' || standardPrice <= 0) {
    return { grossProfit: null, grossProfitRate: null };
  }
  const grossProfit = standardPrice - cost;
  return { grossProfit, grossProfitRate: (grossProfit / standardPrice) * 100 };
}

async function readProductDetail(productId: string) {
  try {
    const response = await getProduct(productId);
    return response.data ? withProductDetailDefaults(response.data) : undefined;
  } catch {
    return undefined;
  }
}

function productDetailFromListProjection(row: ProductListProjection) {
  return withProductDetailDefaults({
    product: {
      ...row.product,
      isCostRequired: true
    },
    costVersions: row.latestCostVersion ? [row.latestCostVersion] : [],
    priceVersions: row.latestPriceVersion ? [row.latestPriceVersion] : []
  });
}

function productDetailMapFromListProjections(rows: ProductListProjection[]) {
  return Object.fromEntries(rows.map((row) => [row.product.productId, productDetailFromListProjection(row)]));
}

function productProfilesFromListProjections(rows: ProductListProjection[]) {
  return rows.map(({ product }) => ({
    productId: product.productId,
    productCode: product.productCode,
    productName: product.productName,
    brandName: product.brandName,
    category: product.category,
    specification: product.specification,
    productOwner: product.productOwner,
    createdAt: product.createdAt,
    lifecycleStage: product.lifecycleStage,
    productNote: product.productNote ?? '',
    status: product.status ?? '启用',
    canHardDelete: Boolean(product.canHardDelete),
    hasReferences: Boolean(product.hasReferences)
  }));
}

const snapshotLabels: Record<string, string> = {
  estimatedBomCost: '产品测算成本',
  materialCost: '原料成本',
  packagingCost: '包材成本',
  processingCost: '加工成本',
  lossCost: '损耗成本',
  hitSalesCount: '命中销售记录',
  msrp: '建议零售价（MSRP）',
  standardPrice: '标准售价',
  channelGuidancePrice: '供货价',
  floorPrice: '最低允许价',
  internalReferencePrice: '内部参考价'
};

function snapshotLabel(key: string) {
  return snapshotLabels[key] ?? key;
}

function productFeedbackTone(message: string): 'success' | 'error' | 'warning' | 'info' | 'loading' {
  if (/正在|加载中|保存中|上传中|导入中|处理中/.test(message)) {
    return 'loading';
  }
  if (/失败|错误|异常/.test(message)) {
    return 'error';
  }
  if (/不能|不可|无权限|必填|有效数字|请先|至少/.test(message)) {
    return 'warning';
  }
  if (/成功|完成|已保存|已新增|已删除|已归档|已更新/.test(message)) {
    return 'success';
  }
  return 'info';
}

function boolStatus(value: boolean) {
  return <StatusBadge label={value ? '是' : '否'} status={value ? '启用' : '停用'} size="sm" />;
}

function ProductDetailStateLayout({ children, productId }: { children: ReactNode; productId: string }) {
  return (
    <ProductShell>
      <div className="product-detail">
        <PageHeader
          code={productId}
          description="读取产品基础资料、成本、价格与关联货品。"
          title="产品详情"
        />
        {children}
      </div>
    </ProductShell>
  );
}

function ProductListStateLayout({ children, header }: { children: ReactNode; header: ComponentProps<typeof PageHeader> }) {
  return (
    <ProductShell activePage="products">
      <div className="product-detail product-detail--product-list">
        <PageHeader {...header} />
        {children}
      </div>
    </ProductShell>
  );
}

function ProductStatePage({ productId }: { productId: string }) {
  if (productId === 'P-LOADING') {
    return (
      <ProductDetailStateLayout productId={productId}>
        <LoadingState
          description="正在读取产品资料、成本、价格和关联货品。"
          label="产品资料详情加载中"
          skeleton={{ rows: 8, variant: 'table' }}
        />
      </ProductDetailStateLayout>
    );
  }

  if (productId === 'P-ERR') {
    return (
      <ProductDetailStateLayout productId={productId}>
        <ErrorState description="产品资料加载失败" errorCode="PRODUCT_500" onRetry={() => undefined} />
      </ProductDetailStateLayout>
    );
  }

  if (productId === 'P-NOPERM') {
    return (
      <ProductDetailStateLayout productId={productId}>
        <NoPermissionState description="当前角色不能进入产品资料详情页面" requiredPermission="product.view" />
      </ProductDetailStateLayout>
    );
  }

  if (productId === 'P-EMPTY') {
    return (
      <ProductDetailStateLayout productId={productId}>
        <EmptyState description="当前产品资料 ID 没有可展示的明细" title="暂无产品资料明细" />
      </ProductDetailStateLayout>
    );
  }

  return null;
}

function ProductKpis({
  detail,
  canViewSensitive,
  canViewInventory,
  setActiveTab
}: {
  detail: ProductDetail;
  canViewSensitive: boolean;
  canViewInventory: boolean;
  setActiveTab: (tab: ProductTabKey) => void;
}) {
  const { kpi } = detail;
  return (
    <div className="product-detail__kpis">
      <KpiCard
        format="money"
        onClick={() => setActiveTab('cost')}
        sensitive={!canViewSensitive}
        title="当前测算成本"
        value={canViewSensitive ? kpi.currentBomCost : 0}
      />
      <KpiCard
        format="money"
        onClick={() => setActiveTab('price')}
        sensitive={!canViewSensitive}
        status={kpi.floorPrice === null ? 'warning' : 'normal'}
        title="当前标准售价 / 底价"
        value={canViewSensitive ? kpi.standardPrice : 0}
      >
        <div className="product-detail__money-row">
          <span className="product-detail__subtle">底价</span>
          <MoneyText sensitive={!canViewSensitive} value={kpi.floorPrice} />
        </div>
      </KpiCard>
      <KpiCard
        format="quantity"
        onClick={() => setActiveTab('inventory')}
        status={kpi.stockWarning ? 'warning' : 'normal'}
        title="总库存"
        unit="件"
        value={canViewInventory ? kpi.totalStock : null}
      >
        {!canViewInventory ? <span className="product-detail__subtle">当前账号不能查看分仓库存</span> : null}
      </KpiCard>
      <KpiCard format="quantity" onClick={() => setActiveTab('sales-trend')} title="近 30 天销量" unit={detail.product.unit} value={kpi.qty30d} />
      <KpiCard
        format="money"
        onClick={() => setActiveTab('sales-trend')}
        sensitive={!canViewSensitive}
        status={typeof kpi.grossProfit30d === 'number' && kpi.grossProfit30d < 0 ? 'danger' : 'normal'}
        title="近 30 天产品毛利"
        trend={
          typeof kpi.grossProfitTrend === 'number'
            ? { direction: kpi.grossProfitTrend >= 0 ? 'up' : 'down', label: '较上月', value: kpi.grossProfitTrend }
            : undefined
        }
        value={canViewSensitive ? kpi.grossProfit30d : 0}
      />
    </div>
  );
}

export function ProductListPage() {
  const canViewPage = usePermission('product.view');
  const canViewSalesUnits = usePermission('salesUnit.view');
  const canViewSensitive = hasAnyPermission(['product.field.view', 'cost.field.view', 'price.field.view']);
  const canCreateProduct = usePermission('product.create');
  const canEditProduct = usePermission('product.edit');
  const canManageCost = usePermission('cost.edit');
  const canManagePrice = usePermission('price.edit');
  const canExportProducts = usePermission('export.excel');
  const canBulkImportProducts = canCreateProduct && canEditProduct;
  const canMaintainProduct = canEditProduct || canManageCost || canManagePrice;
  const productImportInputRef = useRef<HTMLInputElement | null>(null);
  const productActionMenuAnchorRef = useRef<HTMLElement | null>(null);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [productActionMenu, setProductActionMenu] = useState<{
    profile: ProductProfileForm & { productId: string };
  } | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [inlineMessage, setInlineMessage] = useState<string | null>(null);
  const [newProductCodeError, setNewProductCodeError] = useState<string | null>(null);
  const [productImporting, setProductImporting] = useState(false);
  const [productImportDetailErrors, setProductImportDetailErrors] = useState<string[]>([]);
  const [pendingProductImport, setPendingProductImport] = useState<PendingProductImport | null>(null);
  const [newProductSaving, setNewProductSaving] = useState(false);
  const [createDrawer, setCreateDrawer] = useState<'product' | 'product-view' | 'product-edit' | 'cost-workbench' | 'price-workbench' | 'product-sku-list' | 'sku-create' | 'sku-edit' | null>(null);
  const [catalogDrawerOpen, setCatalogDrawerOpen] = useState(false);
  const [catalogOptions, setCatalogOptions] = useState<ProductCatalogDictionaries>(() => cloneCatalogOptions());
  const [catalogKind, setCatalogKind] = useState<ProductCatalogKind>('brands');
  const [catalogEditId, setCatalogEditId] = useState<string | null>(null);
  const [catalogDeleteTarget, setCatalogDeleteTarget] = useState<ProductCatalogOption | null>(null);
  const [catalogForm, setCatalogForm] = useState({ name: '', code: '', owner: '', status: '启用' });
  const [catalogSaving, setCatalogSaving] = useState(false);
  const [catalogDeleting, setCatalogDeleting] = useState(false);
  const [productDeleteTarget, setProductDeleteTarget] = useState<(ProductProfileForm & { productId: string }) | null>(null);
  const [productDeleting, setProductDeleting] = useState(false);
  const [skuDeleteTarget, setSkuDeleteTarget] = useState<ProductTableRow | null>(null);
  const [skuDeleting, setSkuDeleting] = useState(false);
  const defaultNewProductForm = newProductFormFromCatalog(catalogOptions);
  const defaultLifecycle = defaultNewProductForm.lifecycleStage;
  const skuManagerOptions = skuOwnerOptions(catalogOptions);
  const defaultSkuOwner = skuManagerOptions[0]?.id ?? '';
  const [newProductForm, setNewProductForm] = useState<NewProductForm>(defaultNewProductForm);
  const [newProductFormBaseline, setNewProductFormBaseline] = useState<NewProductForm>(defaultNewProductForm);
  const newProductFormEditedRef = useRef(false);
  const newProductCatalogRefreshIdRef = useRef(0);
  const [productEditForm, setProductEditForm] = useState<ProductProfileForm>({
    productCode: '',
    productName: '',
    brandName: '',
    category: '',
    specification: '',
    productOwner: '',
    lifecycleStage: defaultLifecycle,
    productNote: ''
  });
  const [productFilters, setProductFilters] = useState<Record<string, unknown>>({});
  const [productSort, setProductSort] = useState<SortState>({ field: 'createdAt', direction: 'asc' });
  const [costColumnFormulas, setCostColumnFormulas] = useState<Record<CostColumnFormulaKey, string>>(() => defaultCostColumnFormulas);
  const [costSheetEdits, setCostSheetEdits] = useState<Record<string, Partial<CostSheetEdit>>>({});
  const [activeCostFormulaCell, setActiveCostFormulaCell] = useState<{ productId: string; key: CostSheetCellKey } | null>(null);
  const [costCellNotes, setCostCellNotes] = useState<Record<string, Partial<Record<CostSheetColumnKey, string>>>>({});
  const [activeCostNoteCell, setActiveCostNoteCell] = useState<{ productId: string; key: CostSheetColumnKey } | null>(null);
  const [activeCostNoteDraft, setActiveCostNoteDraft] = useState('');
  const [unlockedCostFormulaCells, setUnlockedCostFormulaCells] = useState<string[]>([]);
  const [costFrozenColumns, setCostFrozenColumns] = useState<CostSheetColumnKey[]>(() => defaultFrozenCostSheetColumns);
  const [priceColumnFormulas, setPriceColumnFormulas] = useState<Record<PriceColumnFormulaKey, string>>(() => defaultPriceColumnFormulas);
  const [priceSheetEdits, setPriceSheetEdits] = useState<Record<string, Partial<PriceSheetEdit>>>({});
  const [activePriceFormulaCell, setActivePriceFormulaCell] = useState<{ productId: string; key: PriceColumnFormulaKey } | null>(null);
  const [unlockedPriceFormulaCells, setUnlockedPriceFormulaCells] = useState<string[]>([]);
  const [priceFrozenColumns, setPriceFrozenColumns] = useState<PriceSheetColumnKey[]>(() => defaultFrozenPriceSheetColumns);
  const [costWorkbenchEditing, setCostWorkbenchEditing] = useState(false);
  const [costWorkbenchSaving, setCostWorkbenchSaving] = useState(false);
  const [priceWorkbenchEditing, setPriceWorkbenchEditing] = useState(false);
  const [priceWorkbenchSaving, setPriceWorkbenchSaving] = useState(false);
  const [priceDisplayMode, setPriceDisplayMode] = useState<PriceDisplayMode>('online');
  const [inlineSkuFilters, setInlineSkuFilters] = useState<Record<string, unknown>>({});
  const [inlineSkuSort, setInlineSkuSort] = useState<SortState>({ field: 'salesUnitId', direction: 'asc' });
  const [productEditSection, setProductEditSection] = useState<ProductEditSection>('profile');
  const [inlineSkuForm, setInlineSkuForm] = useState<InlineSkuForm>({
    name: '',
    componentsSummary: '',
    components: [],
    owner: defaultSkuOwner,
    listingStatus: '停用',
    status: '停用'
  });
  const [inlineSkuSalesStatusDirty, setInlineSkuSalesStatusDirty] = useState(false);
  const [inlineSkuSaving, setInlineSkuSaving] = useState(false);
  const [productFinancialForm, setProductFinancialForm] = useState<ProductFinancialForm>(() => productFinancialFormFromDetail());
  const [productFinancialDirty, setProductFinancialDirty] = useState<ProductFinancialDirtyState>({ cost: false, price: false });
  const [productProfileRows, setProductProfileRows] = useState<Array<ProductProfileForm & { productId: string }>>([]);
  const [productDetailsById, setProductDetailsById] = useState<Record<string, ProductDetail>>({});
  const [inlineSkuRows, setInlineSkuRows] = useState<ProductTableRow[]>([]);
  const [selectedInlineSkuId, setSelectedInlineSkuId] = useState('');
  const selectedInlineSkuRows = inlineSkuRows.filter((row) => row.productId === selectedProductId);
  const filteredInlineSkuRows = selectedInlineSkuRows.filter((row) => {
    const keyword = String(inlineSkuFilters.keyword ?? '').trim();
    const salesDisplayStatus = String(inlineSkuFilters.salesDisplayStatus ?? '');
    return (
      (!keyword ||
        String(row.salesUnitId).includes(keyword) ||
        String(row.name).includes(keyword) ||
        String(row.componentsSummary).includes(keyword)) &&
      (!salesDisplayStatus || row.salesDisplayStatus === salesDisplayStatus)
    );
  });
  const selectedInlineSku =
    selectedInlineSkuRows.find((row) => String(row.salesUnitId) === selectedInlineSkuId) ?? selectedInlineSkuRows[0];
  const selectedProductProfile =
    productProfileRows.find((profile) => profile.productId === selectedProductId) ?? {
      productId: selectedProductId,
      productCode: '',
      productName: '',
      brandName: '',
      category: '',
      specification: '',
      productOwner: '',
      lifecycleStage: defaultLifecycle,
      productNote: '',
      status: '启用',
      canHardDelete: false,
      hasReferences: false
    };
  const hasUnsavedCostWorkbenchChanges = Boolean(
    costWorkbenchEditing &&
      (Object.keys(costSheetEdits).some((productId) => hasWorkbenchEdit<CostSheetEdit>(costSheetEdits, productId)) ||
        Object.keys(costCellNotes).some((productId) => costCellNotesChanged(productId)) ||
        hasFormulaChange(costColumnFormulas, savedCostColumnFormulas()))
  );
  const hasUnsavedPriceWorkbenchChanges = Boolean(
    priceWorkbenchEditing &&
      (Object.keys(priceSheetEdits).some((productId) => hasWorkbenchEdit<PriceSheetEdit>(priceSheetEdits, productId)) ||
        hasFormulaChange(priceColumnFormulas, savedPriceColumnFormulas()))
  );
  const hasUnsavedProductDrawerChanges = Boolean(
    createDrawer === 'product-edit' &&
      (productProfileFormHasChanges(productEditForm, selectedProductProfile) || productFinancialDirty.cost || productFinancialDirty.price)
  );
  const hasUnsavedNewProductChanges = Boolean(createDrawer === 'product' && productProfileFormHasChanges(newProductForm, newProductFormBaseline));
  useUnsavedChangesWarning(
    hasUnsavedCostWorkbenchChanges || hasUnsavedPriceWorkbenchChanges || hasUnsavedProductDrawerChanges || hasUnsavedNewProductChanges,
    '当前产品资料有未保存改动，离开后这些内容将丢失。'
  );

  function productDetailFor(productId: string): ProductDetail | undefined {
    return productDetailsById[productId];
  }

  function savedCostColumnFormulas() {
    for (const profile of productProfileRows) {
      const saved = costColumnFormulasFromVersion(productDetailFor(profile.productId)?.costVersions[0]);
      if (Object.keys(saved).length > 0) {
        return { ...defaultCostColumnFormulas, ...saved };
      }
    }
    return { ...defaultCostColumnFormulas };
  }

  function savedPriceColumnFormulas() {
    for (const profile of productProfileRows) {
      const saved = priceColumnFormulasFromVersion(productDetailFor(profile.productId)?.priceVersions[0]);
      if (Object.keys(saved).length > 0) {
        return { ...defaultPriceColumnFormulas, ...saved };
      }
    }
    return { ...defaultPriceColumnFormulas };
  }

  function productMaintenanceIssues(profile: ProductProfileForm & { productId: string }, detail?: ProductDetail) {
    const issues: string[] = [];
    const requiredFields: Array<keyof ProductProfileForm> = ['productCode', 'productName', 'brandName', 'category', 'specification'];
    if (requiredFields.some((field) => !String(profile[field] ?? '').trim() || String(profile[field]) === '待补充')) {
      issues.push('基础资料未维护');
    }
    if (!detail?.costVersions[0] || costModelTotalFromVersion(detail.costVersions[0]) === null) {
      issues.push('成本未维护');
    }
    const latestPrice = detail?.priceVersions[0];
    if (!latestPrice || snapshotNumber(latestPrice, 'standardPrice') === null || snapshotNumber(latestPrice, 'floorPrice') === null) {
      issues.push('价格体系未维护');
    }
    return issues;
  }

  const rows = productProfileRows.map((profile) => {
    const detail = productDetailFor(profile.productId);
    const maintenanceIssues = productMaintenanceIssues(profile, detail);
    const costVersion = detail?.costVersions[0];
    const priceVersion = detail?.priceVersions[0];
    const offlineCost = costVersion ? costModelTotalFromVersion(costVersion) : null;
    const onlineCost = snapshotNumber(costVersion, 'onlineCost') ?? offlineCost;
    const msrp = snapshotNumber(priceVersion, 'msrp');
    const expectedDealPrice = snapshotNumber(priceVersion, 'expectedDealPrice') ?? snapshotNumber(priceVersion, 'standardPrice');
    const supplyPrice = snapshotNumber(priceVersion, 'supplyPrice') ?? snapshotNumber(priceVersion, 'channelGuidancePrice');
    const floorPrice = snapshotNumber(priceVersion, 'floorPrice');
    const onlineMsrpMargin = rowMargin(msrp, onlineCost);
    const onlineDealMargin = rowMargin(expectedDealPrice, onlineCost);
    const offlineMargin = rowMargin(supplyPrice, offlineCost);
    const standardPrice = expectedDealPrice;
    const margin = rowMargin(standardPrice, offlineCost);
    return {
      __selected: profile.productId === selectedProductId,
      id: profile.productId,
      productId: profile.productId,
      productCode: profile.productCode,
      productName: profile.productName,
      brandName: profile.brandName,
      category: profile.category,
      specification: profile.specification,
      productNote: profile.productNote,
      productOwner: profile.productOwner,
      createdAt: profile.createdAt,
      cost: offlineCost,
      onlineCost,
      onlineMsrp: msrp,
      expectedDealPrice,
      onlineMsrpProfitRate: snapshotNumber(priceVersion, 'onlineMsrpProfitRate') ?? onlineMsrpMargin.grossProfitRate,
      onlineDealProfitRate: snapshotNumber(priceVersion, 'onlineDealProfitRate') ?? onlineDealMargin.grossProfitRate,
      offlineCost,
      supplyPrice,
      offlineProfitRate: snapshotNumber(priceVersion, 'ownProfitRate') ?? offlineMargin.grossProfitRate,
      standardPrice,
      floorPrice,
      grossProfit: margin.grossProfit,
      grossProfitRate: margin.grossProfitRate,
      priceSystem: maintenanceIssues.some((issue) => issue.includes('价格体系') || issue.includes('成本')) ? '待维护' : '成本与价格已配置',
      lifecycleStage: profile.lifecycleStage,
      status: profile.status ?? '启用',
      canHardDelete: Boolean(profile.canHardDelete),
      hasReferences: Boolean(profile.hasReferences),
      maintenanceIssues: maintenanceIssues.join('、') || '已维护',
      maintenanceIssueCount: maintenanceIssues.length
    };
  });
  const selectedProductRow = rows.find((row) => String(row.productId) === selectedProductId);
  const selectedProductDetail = productDetailFor(selectedProductId);
  const selectedCostVersion = selectedProductDetail?.costVersions[0];
  const selectedPriceVersion = selectedProductDetail?.priceVersions[0];
  const selectedProductMaintenanceText = String(selectedProductRow?.maintenanceIssues ?? '已维护');
  const selectedProductHasMaintenanceIssues = selectedProductMaintenanceText !== '已维护';
  const selectedProductPriceSystem = String(selectedProductRow?.priceSystem ?? '待维护');
  const filteredRows = rows.filter((row) => {
    const keyword = String(productFilters.keyword ?? '').trim();
    const lifecycleStage = String(productFilters.lifecycleStage ?? '');
    const brandName = String(productFilters.brandName ?? '');
    return (
      (!keyword ||
        String(row.productName).includes(keyword) ||
        String(row.productCode).includes(keyword) ||
        String(row.brandName).includes(keyword) ||
        String(row.productOwner).includes(keyword)) &&
      (!lifecycleStage || row.lifecycleStage === lifecycleStage) &&
      (!brandName || row.brandName === brandName)
    );
  });
  const costSheetRows: CostSheetRow[] = productProfileRows.map((profile, index) => {
    const detail = productDetailFor(profile.productId);
    const costVersion = detail?.costVersions[0];
    const rowNumber = index + 2;
    const legacyMaterialCost = snapshotNumber(costVersion, 'materialCost');
    const savedMinimumUnitCost = snapshotNumber(costVersion, 'minimumUnitCost');
    const savedPackagingCost = snapshotNumber(costVersion, 'packagingCost');
    const savedCostInputSources = costInputSourcesFromVersion(costVersion);
    const savedCostFormulaOverrides = costFormulaOverridesFromVersion(costVersion);
    const hasMinimumUnitDetail = [
      'innerMaterialCost',
      'processingCost',
      'innerPackagingCost',
      'otherCost',
      'otherMaterialCost',
      'lossCost'
    ].some((key) => snapshotNumber(costVersion, key) !== null);
    const hasPackagingDetail = ['innerBoxCost', 'shippingBoxCost', 'otherPackagingCost'].some((key) => snapshotNumber(costVersion, key) !== null);
    const hasStructuredCostInput =
      savedMinimumUnitCost !== null ||
      legacyMaterialCost !== null ||
      savedPackagingCost !== null ||
      hasMinimumUnitDetail ||
      hasPackagingDetail ||
      snapshotNumber(costVersion, 'quantitySpec') !== null ||
      snapshotNumber(costVersion, 'expressCost') !== null;
    const inputs = costSheetCellKeys.reduce<CostSheetCellInputs>((record, key) => {
      let fallback = '';
      switch (key) {
        case 'innerMaterialCost':
          fallback = numberSheetInput(snapshotNumber(costVersion, 'innerMaterialCost') ?? (savedMinimumUnitCost === null ? legacyMaterialCost : null));
          break;
        case 'processingCost':
          fallback = numberSheetInput(snapshotNumber(costVersion, 'processingCost'));
          break;
        case 'innerPackagingCost':
          fallback = numberSheetInput(snapshotNumber(costVersion, 'innerPackagingCost'));
          break;
        case 'otherCost':
          fallback = numberSheetInput(snapshotNumber(costVersion, 'otherCost') ?? snapshotNumber(costVersion, 'otherMaterialCost') ?? snapshotNumber(costVersion, 'lossCost'));
          break;
        case 'minimumUnitCost':
          fallback =
            savedCostFormulaOverrides.minimumUnitCost ??
            (savedCostInputSources.minimumUnitCost === 'manual' || !hasMinimumUnitDetail
              ? numberSheetInput(savedMinimumUnitCost ?? legacyMaterialCost)
              : '');
          break;
        case 'quantitySpec':
          fallback = costVersion ? numberSheetInput(snapshotNumber(costVersion, 'quantitySpec') ?? 1) : '';
          break;
        case 'innerBoxCost':
          fallback = numberSheetInput(snapshotNumber(costVersion, 'innerBoxCost'));
          break;
        case 'shippingBoxCost':
          fallback = numberSheetInput(snapshotNumber(costVersion, 'shippingBoxCost'));
          break;
        case 'otherPackagingCost':
          fallback = numberSheetInput(snapshotNumber(costVersion, 'otherPackagingCost'));
          break;
        case 'packagingCost':
          fallback = savedCostFormulaOverrides.packagingCost ?? (savedCostInputSources.packagingCost === 'manual' || !hasPackagingDetail ? numberSheetInput(savedPackagingCost) : '');
          break;
        case 'expressCost':
          fallback = numberSheetInput(snapshotNumber(costVersion, 'expressCost'));
          break;
        case 'factoryCost':
          fallback =
            savedCostFormulaOverrides.factoryCost ??
            (savedCostInputSources.factoryCost === 'manual' || !hasStructuredCostInput
              ? numberSheetInput(snapshotNumber(costVersion, 'factoryCost') ?? snapshotNumber(costVersion, 'estimatedBomCost'))
              : '');
          break;
        case 'onlineCost':
          fallback = savedCostFormulaOverrides.onlineCost ?? (savedCostInputSources.onlineCost === 'manual' || !hasStructuredCostInput ? numberSheetInput(snapshotNumber(costVersion, 'onlineCost')) : '');
          break;
      }
      record[key] = costSheetEditValue(costSheetEdits, profile.productId, key, fallback);
      return record;
    }, {} as CostSheetCellInputs);
    const calculation = calculateCostSheetRow(inputs, costColumnFormulas);
    return {
      id: profile.productId,
      rowNumber,
      brandName: profile.brandName,
      productCode: profile.productCode,
      productName: profile.productName,
      productNote: profile.productNote,
      inputs,
      values: calculation.values,
      costMaintenanceDate: costVersion?.effectiveFrom ?? null
    };
  });
  const costSheetRowsByProductId = new Map(costSheetRows.map((row) => [row.id, row]));
  const costSheetColumnWidths = costSheetColumns.map((column) => {
    const limits = costSheetColumnWidthLimits[column.key];
    const values = costSheetRows.map((row) => {
      switch (column.key) {
        case 'brandName':
          return row.brandName;
        case 'productName':
          return row.productName;
        case 'productNote':
          return row.productNote;
        case 'productCode':
          return row.productCode;
        case 'costMaintenanceDate':
          return costMaintenanceDateForRow(row);
        default: {
          const key = column.key as CostSheetCellKey;
          return row.inputs[key] || numberSheetInput(row.values[key]) || (key in costColumnFormulas ? costColumnFormulas[key as CostColumnFormulaKey] : '0.00');
        }
      }
    });
    const longest = Math.max(weightedTextLength(column.label), weightedTextLength(column.meta), ...values.map((value) => weightedTextLength(String(value))));
    return clampNumber(Math.ceil(longest * limits.charWidth + 44), limits.min, limits.max);
  });
  const costSheetTableWidth = costSheetColumnWidths.reduce((sum, width) => sum + width, 0);
  let costFrozenOffset = 0;
  const costFrozenColumnSet = new Set(costFrozenColumns);
  const costSheetStickyColumns = costSheetColumns.map((column, index) => {
    const frozen = costFrozenColumnSet.has(column.key);
    const left = frozen ? costFrozenOffset : undefined;
    if (frozen) {
      costFrozenOffset += costSheetColumnWidths[index] ?? 0;
    }
    return { frozen, left };
  });

  function updateCostSheetCell(productId: string, key: keyof CostSheetEdit, value: string) {
    setCostSheetEdits((current) => ({
      ...current,
      [productId]: {
        ...current[productId],
        [key]: value
      }
    }));
  }

  function updateCostColumnFormula(key: CostColumnFormulaKey, value: string) {
    setCostColumnFormulas((current) => ({ ...current, [key]: value }));
  }

  function costFormulaCellUnlocked(productId: string, key: CostColumnFormulaKey) {
    return unlockedCostFormulaCells.includes(formulaCellId(productId, key));
  }

  function toggleCostFormulaCellLock(productId: string, key: CostColumnFormulaKey) {
    const id = formulaCellId(productId, key);
    setUnlockedCostFormulaCells((current) => {
      if (current.includes(id)) {
        setActiveCostFormulaCell((cell) => (cell?.productId === productId && cell.key === key ? null : cell));
        return current.filter((cellId) => cellId !== id);
      }
      return [...current, id];
    });
  }

  function hasOwnRecordKey<T extends string>(record: Partial<Record<T, unknown>> | undefined, key: T) {
    return Boolean(record && Object.prototype.hasOwnProperty.call(record, key));
  }

  function currentCostCellNotes(productId: string) {
    const versionNotes = costCellNotesFromVersion(productDetailFor(productId)?.costVersions[0]);
    const noteEdits = costCellNotes[productId] ?? {};
    const merged: Partial<Record<CostSheetCellKey, string>> = { ...versionNotes };
    for (const key of costSheetCellKeys) {
      if (hasOwnRecordKey(noteEdits as Partial<Record<CostSheetCellKey, string>>, key)) {
        const note = noteEdits[key]?.trim() ?? '';
        if (note) {
          merged[key] = note;
        } else {
          delete merged[key];
        }
      }
    }
    return merged;
  }

  function costCellNotesChanged(productId: string) {
    const noteEdits = costCellNotes[productId];
    if (!noteEdits) {
      return false;
    }
    const versionNotes = costCellNotesFromVersion(productDetailFor(productId)?.costVersions[0]);
    return costSheetCellKeys.some((key) => hasOwnRecordKey(noteEdits as Partial<Record<CostSheetCellKey, string>>, key) && (noteEdits[key]?.trim() ?? '') !== (versionNotes[key]?.trim() ?? ''));
  }

  function costCellNote(productId: string, key: CostSheetColumnKey) {
    if (!costSheetCellKeys.includes(key as CostSheetCellKey)) {
      return '';
    }
    return currentCostCellNotes(productId)[key as CostSheetCellKey]?.trim() ?? '';
  }

  function updateCostCellNote(productId: string, key: CostSheetColumnKey, value: string) {
    setCostCellNotes((current) => ({
      ...current,
      [productId]: {
        ...current[productId],
        [key]: value
      }
    }));
  }

  function openCostCellNoteEditor(productId: string, key: CostSheetColumnKey) {
    setActiveCostNoteCell({ productId, key });
    setActiveCostNoteDraft(costCellNote(productId, key));
  }

  function closeCostCellNoteEditor() {
    setActiveCostNoteCell(null);
    setActiveCostNoteDraft('');
  }

  function saveCostCellNote(productId: string, key: CostSheetColumnKey) {
    updateCostCellNote(productId, key, activeCostNoteDraft.trim());
    closeCostCellNoteEditor();
  }

  function toggleCostFrozenColumn(key: CostSheetColumnKey) {
    setCostFrozenColumns((current) => {
      const selected = new Set(current);
      if (selected.has(key)) {
        selected.delete(key);
      } else {
        selected.add(key);
      }
      return costSheetColumns.map((column) => column.key).filter((columnKey) => selected.has(columnKey));
    });
  }

  function costSheetColumnToneClassName(key: CostSheetColumnKey) {
    const classNames: string[] = [];
    if (minimumUnitCostColumnKeys.has(key)) {
      classNames.push('product-detail__sheet-cell--minimum-group');
    }
    if (packagingCostColumnKeys.has(key)) {
      classNames.push('product-detail__sheet-cell--packaging-group');
    }
    if (costTotalColumnKeys.has(key)) {
      classNames.push('product-detail__sheet-cell--cost-total');
    }
    if (costHighlightColumnKeys.has(key)) {
      classNames.push('product-detail__sheet-cell--cost-highlight');
    }
    if (costFinalResultColumnKeys.has(key)) {
      classNames.push('product-detail__sheet-cell--final-result');
    }
    return classNames.join(' ');
  }

  function costSheetCellClassName(index: number, key?: CostSheetColumnKey, className?: string) {
    const frozenClassName = costSheetStickyColumns[index]?.frozen ? 'product-detail__sheet-cell--frozen' : '';
    const toneClassName = key ? costSheetColumnToneClassName(key) : '';
    return [className, toneClassName, frozenClassName].filter(Boolean).join(' ') || undefined;
  }

  function costSheetCellStyle(index: number): CSSProperties | undefined {
    const stickyColumn = costSheetStickyColumns[index];
    return stickyColumn?.frozen ? { left: stickyColumn.left } : undefined;
  }

  const defaultExpectedDealRate = parseFormulaRateInput(defaultExpectedDealRateInput) ?? 0.85;
  const priceSheetRows: PriceSheetRow[] = productProfileRows.map((profile, index) => {
    const detail = productDetailFor(profile.productId);
    const priceVersion = detail?.priceVersions[0];
    const savedPriceInputSources = priceInputSourcesFromVersion(priceVersion);
    const savedPriceFormulaOverrides = priceFormulaOverridesFromVersion(priceVersion);
    const rowNumber = index + 2;
    const costRow = costSheetRowsByProductId.get(profile.productId);
    const costVersion = detail?.costVersions[0];
    const onlineCost = snapshotNumber(costVersion, 'onlineCost') ?? costRow?.values.onlineCost ?? null;
    const offlineCost = costModelTotalFromVersion(costVersion) ?? costRow?.values.factoryCost ?? null;
    const msrpInput = priceSheetEditValue(priceSheetEdits, profile.productId, 'msrp', numberSheetInput(snapshotNumber(priceVersion, 'msrp')));
    const expectedDealRateInput = priceSheetEditValue(
      priceSheetEdits,
      profile.productId,
      'expectedDealRate',
      numberSheetInput(snapshotNumber(priceVersion, 'expectedDealRate')) || defaultExpectedDealRateInput
    );
    const savedExpectedDealPrice = snapshotNumber(priceVersion, 'expectedDealPrice') ?? snapshotNumber(priceVersion, 'standardPrice');
    const expectedDealPriceFormula = priceSheetEditValue(
      priceSheetEdits,
      profile.productId,
      'expectedDealPriceFormula',
      savedPriceFormulaOverrides.expectedDealPrice ??
        (savedPriceInputSources.expectedDealPrice === 'manual' ? numberSheetInput(savedExpectedDealPrice) : priceColumnFormulas.expectedDealPrice)
    );
    const supplyPriceInput = priceSheetEditValue(
      priceSheetEdits,
      profile.productId,
      'supplyPrice',
      numberSheetInput(snapshotNumber(priceVersion, 'supplyPrice') ?? snapshotNumber(priceVersion, 'channelGuidancePrice'))
    );
    const onlineMsrpProfitRateFormula = priceSheetEditValue(
      priceSheetEdits,
      profile.productId,
      'onlineMsrpProfitRateFormula',
      savedPriceFormulaOverrides.onlineMsrpProfitRate ??
        (savedPriceInputSources.onlineMsrpProfitRate === 'manual' ? numberSheetInput(snapshotNumber(priceVersion, 'onlineMsrpProfitRate')) : priceColumnFormulas.onlineMsrpProfitRate)
    );
    const onlineDealProfitRateFormula = priceSheetEditValue(
      priceSheetEdits,
      profile.productId,
      'onlineDealProfitRateFormula',
      savedPriceFormulaOverrides.onlineDealProfitRate ??
        (savedPriceInputSources.onlineDealProfitRate === 'manual' ? numberSheetInput(snapshotNumber(priceVersion, 'onlineDealProfitRate')) : priceColumnFormulas.onlineDealProfitRate)
    );
    const ownProfitRateFormula = priceSheetEditValue(
      priceSheetEdits,
      profile.productId,
      'ownProfitRateFormula',
      savedPriceFormulaOverrides.ownProfitRate ??
        (savedPriceInputSources.ownProfitRate === 'manual' ? numberSheetInput(snapshotNumber(priceVersion, 'ownProfitRate')) : priceColumnFormulas.ownProfitRate)
    );
    const channelProfitRateFormula = priceSheetEditValue(
      priceSheetEdits,
      profile.productId,
      'channelProfitRateFormula',
      savedPriceFormulaOverrides.channelProfitRate ??
        (savedPriceInputSources.channelProfitRate === 'manual' ? numberSheetInput(snapshotNumber(priceVersion, 'channelProfitRate')) : priceColumnFormulas.channelProfitRate)
    );
    const msrp = evaluateSheetFormula(msrpInput, {});
    const expectedDealRate = parseFormulaRateInput(expectedDealRateInput) ?? defaultExpectedDealRate;
    const supplyPrice = evaluateSheetFormula(supplyPriceInput, {});
    const baseCells: Record<string, number | null> = { E: onlineCost, F: msrp, G: expectedDealRate, K: offlineCost, L: msrp };
    const expectedDealPrice = evaluateSheetFormula(expectedDealPriceFormula, baseCells);
    const priceCells = { ...baseCells, H: expectedDealPrice, M: expectedDealPrice, N: supplyPrice };
    const onlineMsrpProfitRate = evaluateSheetFormula(onlineMsrpProfitRateFormula, priceCells);
    const onlineDealProfitRate = evaluateSheetFormula(onlineDealProfitRateFormula, priceCells);
    const ownProfitRate = evaluateSheetFormula(ownProfitRateFormula, priceCells);
    const channelProfitRate = evaluateSheetFormula(channelProfitRateFormula, priceCells);
    const formulaStatus = parseFormulaRateInput(expectedDealRateInput) === null ? '金额异常' : typeof onlineCost === 'number' && typeof offlineCost === 'number' && typeof expectedDealPrice === 'number' ? '已维护' : '待维护';
    return {
      id: profile.productId,
      rowNumber,
      brandName: profile.brandName,
      productCode: profile.productCode,
      productName: profile.productName,
      productNote: profile.productNote,
      onlineCostInput: numberSheetInput(onlineCost),
      onlineCost,
      offlineCostInput: numberSheetInput(offlineCost),
      offlineCost,
      msrpInput,
      msrp,
      expectedDealRateInput,
      expectedDealRate: expectedDealRate * 100,
      expectedDealPriceFormula,
      expectedDealPrice,
      offlineMsrp: msrp,
      terminalDealPrice: expectedDealPrice,
      supplyPriceInput,
      supplyPrice,
      onlineMsrpProfitRateFormula,
      onlineMsrpProfitRate,
      onlineDealProfitRateFormula,
      onlineDealProfitRate,
      ownProfitRateFormula,
      ownProfitRate,
      channelProfitRateFormula,
      channelProfitRate,
      formulaStatus
    };
  });
  const visiblePriceSheetColumns = priceSheetColumnsForDisplayMode(priceDisplayMode);
  const priceSheetColumnWidths = visiblePriceSheetColumns.map((column) => {
    const limits = priceSheetColumnWidthLimits[column.key];
    const values = priceSheetRows.map((row) => {
      switch (column.key) {
        case 'brandName': return row.brandName;
        case 'productName': return row.productName;
        case 'productNote': return row.productNote;
        case 'productCode': return row.productCode;
        case 'onlineCost': return row.onlineCostInput || '0.00';
        case 'msrp': return row.msrpInput || '0.00';
        case 'expectedDealRate': return row.expectedDealRateInput;
        case 'expectedDealPrice': return row.expectedDealPriceFormula;
        case 'onlineMsrpProfitRate': return row.onlineMsrpProfitRateFormula;
        case 'onlineDealProfitRate': return row.onlineDealProfitRateFormula;
        case 'offlineCost': return row.offlineCostInput || '0.00';
        case 'offlineMsrp': return numberSheetInput(row.offlineMsrp) || '0.00';
        case 'terminalDealPrice': return numberSheetInput(row.terminalDealPrice) || '0.00';
        case 'supplyPrice': return row.supplyPriceInput || '0.00';
        case 'ownProfitRate': return row.ownProfitRateFormula;
        case 'channelProfitRate': return row.channelProfitRateFormula;
        case 'formulaStatus': return row.formulaStatus;
        default: return '';
      }
    });
    const longest = Math.max(weightedTextLength(column.label), weightedTextLength(column.meta), ...values.map((value) => weightedTextLength(String(value))));
    return clampNumber(Math.ceil(longest * limits.charWidth + 44), limits.min, limits.max);
  });
  const priceSheetTableWidth = priceSheetColumnWidths.reduce((sum, width) => sum + width, 0);
  let priceFrozenOffset = 0;
  const priceFrozenColumnSet = new Set(priceFrozenColumns);
  const priceSheetStickyColumns = visiblePriceSheetColumns.map((column, index) => {
    const frozen = priceFrozenColumnSet.has(column.key);
    const left = frozen ? priceFrozenOffset : undefined;
    if (frozen) {
      priceFrozenOffset += priceSheetColumnWidths[index] ?? 0;
    }
    return { frozen, left };
  });

  function updatePriceSheetCell(productId: string, key: keyof PriceSheetEdit, value: string) {
    setPriceSheetEdits((current) => ({
      ...current,
      [productId]: {
        ...current[productId],
        [key]: value
      }
    }));
  }

  function updatePriceColumnFormula(key: PriceColumnFormulaKey, value: string) {
    setPriceColumnFormulas((current) => ({ ...current, [key]: value }));
  }

  function priceFormulaCellUnlocked(productId: string, key: PriceColumnFormulaKey) {
    return unlockedPriceFormulaCells.includes(formulaCellId(productId, key));
  }

  function togglePriceFormulaCellLock(productId: string, key: PriceColumnFormulaKey) {
    const id = formulaCellId(productId, key);
    setUnlockedPriceFormulaCells((current) => {
      if (current.includes(id)) {
        setActivePriceFormulaCell((cell) => (cell?.productId === productId && cell.key === key ? null : cell));
        return current.filter((cellId) => cellId !== id);
      }
      return [...current, id];
    });
  }

  function togglePriceFrozenColumn(key: PriceSheetColumnKey) {
    setPriceFrozenColumns((current) => {
      const selected = new Set(current);
      if (selected.has(key)) {
        selected.delete(key);
      } else {
        selected.add(key);
      }
      return visiblePriceSheetColumns.map((column) => column.key).filter((columnKey) => selected.has(columnKey));
    });
  }

  function priceSheetColumnToneClassName(key: PriceSheetColumnKey) {
    return priceFinalResultColumnKeys.has(key) ? 'product-detail__sheet-cell--final-result' : '';
  }

  function priceSheetCellClassName(index: number, key?: PriceSheetColumnKey, className?: string) {
    const frozenClassName = priceSheetStickyColumns[index]?.frozen ? 'product-detail__sheet-cell--frozen' : '';
    const toneClassName = key ? priceSheetColumnToneClassName(key) : '';
    return [className, toneClassName, frozenClassName].filter(Boolean).join(' ') || undefined;
  }

  function priceSheetCellStyle(index: number): CSSProperties | undefined {
    const stickyColumn = priceSheetStickyColumns[index];
    return stickyColumn?.frozen ? { left: stickyColumn.left } : undefined;
  }

function hasWorkbenchEdit<T extends object>(edits: Record<string, Partial<T>>, productId: string) {
  return Object.keys(edits[productId] ?? {}).length > 0;
}

function hasFormulaChange<T extends string>(current: Record<T, string>, defaults: Record<T, string>) {
  return (Object.keys(defaults) as T[]).some((key) => current[key] !== defaults[key]);
}

function stringRecordChanged<T extends string>(current: Partial<Record<T, string>>, saved: Partial<Record<T, string>>, keys: readonly T[]) {
  return keys.some((key) => (current[key]?.trim() ?? '') !== (saved[key]?.trim() ?? ''));
}

function formulaCellId(productId: string, key: string) {
  return `${productId}:${key}`;
}

  function sheetInputHasValue(value: string | undefined) {
    return Boolean(value?.trim());
  }

  function finiteSheetNumber(value: number | null) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  function finalSheetNumber(value: number | null) {
    const number = finiteSheetNumber(value);
    return number === undefined ? undefined : roundFinalCost(number);
  }

  function assignSheetNumber(payload: Record<string, unknown>, key: string, value: number | null | undefined) {
    const number = finiteSheetNumber(value ?? null);
    if (number !== undefined) {
      payload[key] = number;
    }
  }

  function assignSheetFinalCostNumber(payload: Record<string, unknown>, key: string, value: number | null | undefined) {
    const number = finalSheetNumber(value ?? null);
    if (number !== undefined) {
      payload[key] = number;
    }
  }

  const minimumUnitInputKeys: CostSheetCellKey[] = ['innerMaterialCost', 'processingCost', 'innerPackagingCost', 'otherCost'];
  const packagingInputKeys: CostSheetCellKey[] = ['innerBoxCost', 'shippingBoxCost', 'otherPackagingCost'];

  function costRowHasInput(row: CostSheetRow) {
    return costSheetCellKeys.some((key) => sheetInputHasValue(row.inputs[key]));
  }

  function costRowHasPendingMaintenance(row: CostSheetRow) {
    return (
      hasWorkbenchEdit<CostSheetEdit>(costSheetEdits, row.id) ||
      costFormulaOverridesChanged(row) ||
      (hasFormulaChange(costColumnFormulas, savedCostColumnFormulas()) && costRowHasInput(row))
    );
  }

  function costMaintenanceDateForRow(row: CostSheetRow) {
    if (costRowHasPendingMaintenance(row)) {
      return todayInputValue();
    }
    return row.costMaintenanceDate ?? '未维护';
  }

  function priceRowHasInput(row: PriceSheetRow) {
    return Boolean(
      productDetailFor(row.id)?.priceVersions[0] ||
      sheetInputHasValue(row.msrpInput) ||
      sheetInputHasValue(row.supplyPriceInput)
    );
  }

  function costInputSourcesForRow(row: CostSheetRow) {
    const sources: Partial<Record<CostSheetCellKey, string>> = {
      ...costInputSourcesFromVersion(productDetailFor(row.id)?.costVersions[0])
    };
    const rowEdits = costSheetEdits[row.id] ?? {};
    for (const key of costSheetCellKeys) {
      if (hasOwnRecordKey(rowEdits, key)) {
        if (sheetInputHasValue(rowEdits[key])) {
          const editedValue = rowEdits[key]?.trim() ?? '';
          if (key in costColumnFormulas && editedValue.startsWith('=')) {
            delete sources[key];
          } else {
            sources[key] = 'manual';
          }
        } else {
          delete sources[key];
        }
      }
    }
    return sources;
  }

  function costFormulaOverridesForRow(row: CostSheetRow) {
    return costColumnFormulaKeys.reduce<Partial<Record<CostColumnFormulaKey, string>>>((record, key) => {
      const value = row.inputs[key]?.trim() ?? '';
      if (value.startsWith('=')) {
        record[key] = value;
      }
      return record;
    }, {});
  }

  function costFormulaOverridesChanged(row: CostSheetRow) {
    return stringRecordChanged(
      costFormulaOverridesForRow(row),
      costFormulaOverridesFromVersion(productDetailFor(row.id)?.costVersions[0]),
      costColumnFormulaKeys
    );
  }

  function priceInputSourcesForRow(row: PriceSheetRow) {
    const priceVersion = productDetailFor(row.id)?.priceVersions[0];
    const sources: Partial<Record<PriceColumnFormulaKey, string>> = {
      ...priceInputSourcesFromVersion(priceVersion)
    };
    const rowEdits = priceSheetEdits[row.id] ?? {};
    for (const key of priceColumnFormulaKeys) {
      const editKey = priceFormulaEditKeyByColumn[key];
      if (hasOwnRecordKey(rowEdits, editKey)) {
        const editedValue = rowEdits[editKey]?.trim() ?? '';
        if (editedValue && !editedValue.startsWith('=')) {
          sources[key] = 'manual';
        } else {
          delete sources[key];
        }
      }
    }
    return sources;
  }

  function priceFormulaValueForKey(row: PriceSheetRow, key: PriceColumnFormulaKey) {
    switch (key) {
      case 'expectedDealPrice':
        return row.expectedDealPriceFormula;
      case 'onlineMsrpProfitRate':
        return row.onlineMsrpProfitRateFormula;
      case 'onlineDealProfitRate':
        return row.onlineDealProfitRateFormula;
      case 'ownProfitRate':
        return row.ownProfitRateFormula;
      case 'channelProfitRate':
        return row.channelProfitRateFormula;
    }
  }

  function priceFormulaOverridesForRow(row: PriceSheetRow) {
    const savedOverrides = priceFormulaOverridesFromVersion(productDetailFor(row.id)?.priceVersions[0]);
    const rowEdits = priceSheetEdits[row.id] ?? {};
    return priceColumnFormulaKeys.reduce<Partial<Record<PriceColumnFormulaKey, string>>>((record, key) => {
      const editKey = priceFormulaEditKeyByColumn[key];
      const value = priceFormulaValueForKey(row, key).trim();
      const hasRowEdit = hasOwnRecordKey(rowEdits, editKey);
      if (value.startsWith('=') && (hasRowEdit || savedOverrides[key] || value !== priceColumnFormulas[key])) {
        record[key] = value;
      }
      return record;
    }, {});
  }

  function priceFormulaOverridesChanged(row: PriceSheetRow) {
    return stringRecordChanged(
      priceFormulaOverridesForRow(row),
      priceFormulaOverridesFromVersion(productDetailFor(row.id)?.priceVersions[0]),
      priceColumnFormulaKeys
    );
  }

  function assignSheetMetadata(payload: Record<string, unknown>, key: string, value: Record<string, string | undefined>, options?: { includeEmpty?: boolean }) {
    const entries = Object.entries(value).filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()));
    if (entries.length > 0) {
      payload[key] = Object.fromEntries(entries);
    } else if (options?.includeEmpty) {
      payload[key] = {};
    }
  }

  function costVersionInputFromSheetRow(row: CostSheetRow) {
    const estimatedBomCost = row.values.factoryCost;
    if (typeof estimatedBomCost !== 'number' || !Number.isFinite(estimatedBomCost)) {
      return undefined;
    }
    const hasMinimumUnitBasis = sheetInputHasValue(row.inputs.minimumUnitCost) || minimumUnitInputKeys.some((key) => sheetInputHasValue(row.inputs[key]));
    const hasPackagingBasis = sheetInputHasValue(row.inputs.packagingCost) || packagingInputKeys.some((key) => sheetInputHasValue(row.inputs[key]));
    const hasFactoryBasis = sheetInputHasValue(row.inputs.factoryCost) || hasMinimumUnitBasis || sheetInputHasValue(row.inputs.quantitySpec) || hasPackagingBasis;
    const hasOnlineBasis = sheetInputHasValue(row.inputs.onlineCost) || hasFactoryBasis || sheetInputHasValue(row.inputs.expressCost);
    if (!hasFactoryBasis) {
      return undefined;
    }
    const payload: Record<string, unknown> = {
      effectiveFrom: todayInputValue(),
      changeReason: '工作台保存测算成本'
    };
    assignSheetFinalCostNumber(payload, 'estimatedBomCost', estimatedBomCost);
    assignSheetFinalCostNumber(payload, 'factoryCost', estimatedBomCost);
    assignSheetFinalCostNumber(payload, 'offlineCost', estimatedBomCost);
    if (hasOnlineBasis) {
      assignSheetFinalCostNumber(payload, 'onlineCost', row.values.onlineCost);
    }
    if (hasMinimumUnitBasis) {
      assignSheetNumber(payload, 'materialCost', row.values.minimumUnitCost);
      assignSheetNumber(payload, 'minimumUnitCost', row.values.minimumUnitCost);
    }
    if (hasPackagingBasis) {
      assignSheetNumber(payload, 'packagingCost', row.values.packagingCost);
    }
    for (const key of minimumUnitInputKeys) {
      if (sheetInputHasValue(row.inputs[key])) {
        assignSheetNumber(payload, key, row.values[key]);
      }
    }
    if (sheetInputHasValue(row.inputs.quantitySpec)) {
      assignSheetNumber(payload, 'quantitySpec', row.values.quantitySpec);
    }
    for (const key of packagingInputKeys) {
      if (sheetInputHasValue(row.inputs[key])) {
        assignSheetNumber(payload, key, row.values[key]);
      }
    }
    if (sheetInputHasValue(row.inputs.expressCost)) {
      assignSheetNumber(payload, 'expressCost', row.values.expressCost);
    }
    assignSheetMetadata(payload, 'costInputSources', costInputSourcesForRow(row));
    assignSheetMetadata(payload, 'costCellNotes', currentCostCellNotes(row.id), { includeEmpty: costCellNotesChanged(row.id) });
    assignSheetMetadata(payload, 'costColumnFormulas', costColumnFormulas);
    assignSheetMetadata(payload, 'costFormulaOverrides', costFormulaOverridesForRow(row), { includeEmpty: costFormulaOverridesChanged(row) });
    return payload;
  }

  function costMaintenanceInputFromSheetRow(row: CostSheetRow) {
    const input = costVersionInputFromSheetRow(row);
    return input
      ? {
          ...input,
          effectiveFrom: todayInputValue(),
          changeReason: '工作台确认维护日期'
        }
      : undefined;
  }

  function priceVersionInputFromSheetRow(row: PriceSheetRow) {
    if (
      typeof row.msrp !== 'number' ||
      typeof row.expectedDealPrice !== 'number' ||
      typeof row.supplyPrice !== 'number' ||
      !Number.isFinite(row.msrp) ||
      !Number.isFinite(row.expectedDealPrice) ||
      !Number.isFinite(row.supplyPrice)
    ) {
      return undefined;
    }
    const priceVersion = productDetailFor(row.id)?.priceVersions[0];
    const payload: Record<string, unknown> = {
      effectiveFrom: todayInputValue(),
      msrp: row.msrp,
      expectedDealRate: row.expectedDealRate / 100,
      expectedDealPrice: row.expectedDealPrice,
      standardPrice: row.expectedDealPrice,
      supplyPrice: row.supplyPrice,
      channelGuidancePrice: row.supplyPrice,
      floorPrice: snapshotNumber(priceVersion, 'floorPrice') ?? row.supplyPrice,
      internalReferencePrice: snapshotNumber(priceVersion, 'internalReferencePrice') ?? row.expectedDealPrice,
      changeReason: '工作台保存价格体系'
    };
    assignSheetMetadata(payload, 'priceColumnFormulas', priceColumnFormulas);
    assignSheetMetadata(payload, 'priceInputSources', priceInputSourcesForRow(row));
    assignSheetMetadata(payload, 'priceFormulaOverrides', priceFormulaOverridesForRow(row), { includeEmpty: priceFormulaOverridesChanged(row) });
    assignSheetNumber(payload, 'onlineMsrpProfitRate', row.onlineMsrpProfitRate);
    assignSheetNumber(payload, 'onlineDealProfitRate', row.onlineDealProfitRate);
    assignSheetNumber(payload, 'ownProfitRate', row.ownProfitRate);
    assignSheetNumber(payload, 'channelProfitRate', row.channelProfitRate);
    return payload;
  }

  function openCostWorkbench() {
    setCostWorkbenchEditing(false);
    setCostColumnFormulas(savedCostColumnFormulas());
    setUnlockedCostFormulaCells([]);
    setActiveCostFormulaCell(null);
    closeCostCellNoteEditor();
    setCreateDrawer('cost-workbench');
  }

  function closeCostWorkbench() {
    if (hasUnsavedCostWorkbenchChanges) {
      setInlineMessage('测算成本有未保存改动，请先保存或取消编辑。');
      return;
    }
    setCostWorkbenchEditing(false);
    setUnlockedCostFormulaCells([]);
    setActiveCostFormulaCell(null);
    closeCostCellNoteEditor();
    setCreateDrawer(null);
  }

  function cancelCostWorkbenchEdit() {
    setCostSheetEdits({});
    setCostColumnFormulas(savedCostColumnFormulas());
    setUnlockedCostFormulaCells([]);
    setActiveCostFormulaCell(null);
    setCostWorkbenchEditing(false);
  }

  async function saveCostWorkbench() {
    if (costWorkbenchSaving) {
      return;
    }
    const formulaChanged = hasFormulaChange(costColumnFormulas, savedCostColumnFormulas());
    const changedRows = costSheetRows.filter(
      (row) => hasWorkbenchEdit<CostSheetEdit>(costSheetEdits, row.id) || costCellNotesChanged(row.id) || costFormulaOverridesChanged(row) || (formulaChanged && costRowHasInput(row))
    );
    if (changedRows.length === 0) {
      setInlineMessage('没有需要保存的测算成本改动。');
      return;
    }
    const inputs = changedRows.map((row) => ({ row, input: costVersionInputFromSheetRow(row) }));
    const invalidRow = inputs.find((item) => !item.input)?.row;
    if (invalidRow) {
      setInlineMessage(`${invalidRow.productName} 的测算成本公式结果无效，未保存。`);
      return;
    }
    setCostWorkbenchSaving(true);
    setInlineMessage('正在保存测算成本...');
    try {
      for (const item of inputs) {
        await addProductCostVersion(item.row.id, item.input as Record<string, unknown>);
      }
      setCostSheetEdits({});
      setUnlockedCostFormulaCells([]);
      setActiveCostFormulaCell(null);
      closeCostCellNoteEditor();
      setCostWorkbenchEditing(false);
      await reloadProductList(selectedProductId);
      setInlineMessage(`已保存 ${inputs.length} 条测算成本版本。`);
    } catch {
      setInlineMessage('测算成本保存失败，请检查登录状态和权限。');
    } finally {
      setCostWorkbenchSaving(false);
    }
  }

  async function confirmCostMaintenanceDate(row: CostSheetRow) {
    if (costWorkbenchSaving) {
      return;
    }
    const input = costMaintenanceInputFromSheetRow(row);
    if (!input) {
      setInlineMessage(`${row.productName} 的测算成本公式结果无效，无法确认维护日期。`);
      return;
    }
    setCostWorkbenchSaving(true);
    setInlineMessage(`正在确认 ${row.productName} 维护日期...`);
    try {
      await addProductCostVersion(row.id, input);
      await reloadProductList(selectedProductId);
      setInlineMessage(`已确认${row.productName}维护日期。`);
    } catch {
      setInlineMessage('维护日期确认失败，请检查登录状态和权限。');
    } finally {
      setCostWorkbenchSaving(false);
    }
  }

  function openPriceWorkbench() {
    setPriceWorkbenchEditing(false);
    setPriceColumnFormulas(savedPriceColumnFormulas());
    setUnlockedPriceFormulaCells([]);
    setActivePriceFormulaCell(null);
    setCreateDrawer('price-workbench');
  }

  function closePriceWorkbench() {
    if (hasUnsavedPriceWorkbenchChanges) {
      setInlineMessage('价格体系有未保存改动，请先保存或取消编辑。');
      return;
    }
    setPriceWorkbenchEditing(false);
    setUnlockedPriceFormulaCells([]);
    setActivePriceFormulaCell(null);
    setCreateDrawer(null);
  }

  function cancelPriceWorkbenchEdit() {
    setPriceSheetEdits({});
    setPriceColumnFormulas(savedPriceColumnFormulas());
    setUnlockedPriceFormulaCells([]);
    setActivePriceFormulaCell(null);
    setPriceWorkbenchEditing(false);
  }

  async function savePriceWorkbench() {
    if (priceWorkbenchSaving) {
      return;
    }
    const formulaChanged = hasFormulaChange(priceColumnFormulas, savedPriceColumnFormulas());
    const changedRows = priceSheetRows.filter((row) => hasWorkbenchEdit<PriceSheetEdit>(priceSheetEdits, row.id) || priceFormulaOverridesChanged(row) || (formulaChanged && priceRowHasInput(row)));
    if (changedRows.length === 0) {
      setInlineMessage('没有需要保存的价格体系改动。');
      return;
    }
    const inputs = changedRows.map((row) => ({ row, input: priceVersionInputFromSheetRow(row) }));
    const invalidRow = inputs.find((item) => !item.input)?.row;
    if (invalidRow) {
      setInlineMessage(`${invalidRow.productName} 的价格体系公式结果无效，未保存。`);
      return;
    }
    setPriceWorkbenchSaving(true);
    setInlineMessage('正在保存价格体系...');
    try {
      for (const item of inputs) {
        await addProductPriceVersion(item.row.id, item.input as Record<string, unknown>);
      }
      setPriceSheetEdits({});
      setUnlockedPriceFormulaCells([]);
      setActivePriceFormulaCell(null);
      setPriceWorkbenchEditing(false);
      await reloadProductList(selectedProductId);
      setInlineMessage(`已保存 ${inputs.length} 条价格体系版本。`);
    } catch {
      setInlineMessage('价格体系保存失败，请检查登录状态和权限。');
    } finally {
      setPriceWorkbenchSaving(false);
    }
  }

  function sheetReferenceCellClassName(numeric = false) {
    return ['product-detail__sheet-reference-cell', numeric ? 'product-detail__sheet-reference-cell--number' : undefined].filter(Boolean).join(' ');
  }

  function renderSheetReferenceValue(children: ReactNode, numeric = false, sourceKind?: SheetCellSourceKind) {
    return (
      <div className={sheetReferenceCellClassName(numeric)} data-source-kind={sourceKind}>
        {sourceKind ? <SheetValueWithSource kind={sourceKind}>{children}</SheetValueWithSource> : children}
      </div>
    );
  }

  function renderCostSheetCellValue(row: CostSheetRow, key: CostSheetCellKey) {
    if (key === 'quantitySpec') {
      return <QuantityText value={row.values[key]} />;
    }
    return <MoneyText sensitive={!canViewSensitive} value={row.values[key]} />;
  }

  function costSheetInputValue(row: CostSheetRow, key: CostSheetCellKey) {
    return row.inputs[key] || (key in costColumnFormulas ? costColumnFormulas[key as CostColumnFormulaKey] : '');
  }

  function renderCostSheetDataCell(row: CostSheetRow, column: (typeof costSheetColumns)[number], index: number) {
    const commonProps = { className: costSheetCellClassName(index, column.key), style: costSheetCellStyle(index) };
    switch (column.key) {
      case 'brandName': return <td {...commonProps}><div className={sheetReferenceCellClassName()}>{row.brandName || '—'}</div></td>;
      case 'productName': return <td {...commonProps}><div className={sheetReferenceCellClassName()}>{row.productName || '—'}</div></td>;
      case 'productNote': return <td {...commonProps}><div className={sheetReferenceCellClassName()}>{row.productNote || '—'}</div></td>;
      case 'productCode': return <td {...commonProps}><div className={sheetReferenceCellClassName()}>{row.productCode || '—'}</div></td>;
      case 'costMaintenanceDate': {
        const maintenanceDate = costMaintenanceDateForRow(row);
        const canConfirmMaintenance = Boolean(canManageCost && !costWorkbenchEditing && costMaintenanceInputFromSheetRow(row));
        return (
          <td {...commonProps}>
            <div className="product-detail__sheet-maintenance-cell">
              <span className="product-detail__sheet-maintenance-date">
                {maintenanceDate === '未维护' ? <span className="ds-value ds-value--empty">未维护</span> : <DateText value={maintenanceDate} />}
              </span>
              {canManageCost ? (
                <button
                  aria-label={`确认维护${row.productName || row.productCode || '该产品'}成本日期`}
                  className="product-detail__sheet-maintenance-confirm"
                  disabled={!canConfirmMaintenance || costWorkbenchSaving}
                  onClick={() => void confirmCostMaintenanceDate(row)}
                  title={costWorkbenchEditing ? '保存测算成本后再确认维护日期' : '确认维护日期'}
                  type="button"
                >
                  <Check aria-hidden size={14} />
                </button>
              ) : null}
            </div>
          </td>
        );
      }
      default: {
        const key = column.key as CostSheetCellKey;
        const sourceKind = sheetSourceKindFromInput(row.inputs[key], key in costColumnFormulas);
        const isActive = activeCostFormulaCell?.productId === row.id && activeCostFormulaCell.key === key;
        const formulaKey = key in costColumnFormulas ? (key as CostColumnFormulaKey) : undefined;
        const formulaCellUnlocked = !formulaKey || costFormulaCellUnlocked(row.id, formulaKey);
        const isNoteEditorActive = activeCostNoteCell?.productId === row.id && activeCostNoteCell.key === column.key;
        const note = costCellNote(row.id, column.key);
        const formulaLockLabel = `${row.productName || row.productCode || '该产品'}${column.label}`;
        return (
          <td
            {...commonProps}
            onContextMenu={(event) => {
              event.preventDefault();
              if (!costWorkbenchEditing) {
                return;
              }
              openCostCellNoteEditor(row.id, column.key);
            }}
          >
            <div
              className="product-detail__sheet-formula-cell"
              data-has-note={Boolean(note) || undefined}
              data-note-editor-open={isNoteEditorActive || undefined}
            >
              {isActive && formulaCellUnlocked ? (
                <div className="product-detail__sheet-cell-action-row">
                  {formulaKey ? (
                    <FormulaCellLockButton
                      disabled={!costWorkbenchEditing}
                      label={formulaLockLabel}
                      locked={!formulaCellUnlocked}
                      onClick={() => toggleCostFormulaCellLock(row.id, formulaKey)}
                    />
                  ) : null}
                  <div className="product-detail__sheet-input-cell" data-source-kind={sourceKind}>
                    <SheetSourceIndicator kind={sourceKind} />
                    <input autoFocus className="ds-input product-detail__sheet-input product-detail__sheet-input--formula" onBlur={() => setActiveCostFormulaCell(null)} onChange={(event) => updateCostSheetCell(row.id, key, event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur(); }} value={costSheetInputValue(row, key)} />
                  </div>
                </div>
              ) : (
                <div className="product-detail__sheet-cell-action-row">
                  {formulaKey ? (
                    <FormulaCellLockButton
                      disabled={!costWorkbenchEditing}
                      label={formulaLockLabel}
                      locked={!formulaCellUnlocked}
                      onClick={() => toggleCostFormulaCellLock(row.id, formulaKey)}
                    />
                  ) : null}
                  <button
                    aria-label={costWorkbenchEditing ? `编辑${column.label}` : `试算${column.label}`}
                    className="product-detail__sheet-result-button"
                    data-formula-locked={formulaKey && !formulaCellUnlocked ? true : undefined}
                    data-source-kind={sourceKind}
                    disabled={!costWorkbenchEditing}
                    onClick={() => {
                      if (formulaKey && !formulaCellUnlocked) {
                        setInlineMessage(`${column.label}为公式单元格，请先解锁本行后再修改。`);
                        return;
                      }
                      setActiveCostFormulaCell({ productId: row.id, key });
                    }}
                    type="button"
                  >
                    <SheetValueWithSource kind={sourceKind}>{renderCostSheetCellValue(row, key)}</SheetValueWithSource>
                  </button>
                </div>
              )}
              {note ? <span aria-hidden className="product-detail__sheet-note-dot" /> : null}
              <div className="product-detail__sheet-note-popover" onMouseDown={(event) => event.stopPropagation()}>
                {isNoteEditorActive ? (
                  <div className="product-detail__sheet-note-editor">
                    <textarea
                      aria-label={`${column.label}备注`}
                      autoFocus
                      className="product-detail__sheet-note-textarea"
                      onChange={(event) => setActiveCostNoteDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                          saveCostCellNote(row.id, column.key);
                        }
                        if (event.key === 'Escape') {
                          closeCostCellNoteEditor();
                        }
                      }}
                      placeholder="填写备注"
                      value={activeCostNoteDraft}
                    />
                    <div className="product-detail__sheet-note-actions">
                      <button className="product-detail__sheet-note-action" onClick={closeCostCellNoteEditor} type="button">
                        取消
                      </button>
                      <button className="product-detail__sheet-note-action product-detail__sheet-note-action--primary" onClick={() => saveCostCellNote(row.id, column.key)} type="button">
                        保存
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    aria-label={`${note ? '编辑' : '添加'}${column.label}备注`}
                    className="product-detail__sheet-note-bubble"
                    data-empty={!note || undefined}
                    disabled={!costWorkbenchEditing}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!costWorkbenchEditing) {
                        return;
                      }
                      openCostCellNoteEditor(row.id, column.key);
                    }}
                    type="button"
                  >
                    {note || '填写备注'}
                  </button>
                )}
              </div>
            </div>
          </td>
        );
      }
    }
  }

  function renderPriceFormulaDataCell(
    row: PriceSheetRow,
    column: ReturnType<typeof priceSheetColumnsForDisplayMode>[number],
    index: number,
    formulaKey: PriceColumnFormulaKey,
    formulaValue: string,
    result: ReactNode
  ) {
    const commonProps = { className: priceSheetCellClassName(index, column.key), style: priceSheetCellStyle(index) };
    const sourceKind = sheetSourceKindFromInput(formulaValue);
    const unlocked = priceFormulaCellUnlocked(row.id, formulaKey);
    const editKey = priceFormulaEditKeyByColumn[formulaKey];
    const isActive = activePriceFormulaCell?.productId === row.id && activePriceFormulaCell.key === formulaKey;
    const formulaLockLabel = `${row.productName || row.productCode || '该产品'}${column.label}`;
    return (
      <td {...commonProps}>
        <div className="product-detail__sheet-formula-cell">
          {priceWorkbenchEditing && unlocked && isActive ? (
            <div className="product-detail__sheet-cell-action-row">
              <FormulaCellLockButton
                disabled={!priceWorkbenchEditing}
                label={formulaLockLabel}
                locked={!unlocked}
                onClick={() => togglePriceFormulaCellLock(row.id, formulaKey)}
              />
              <div className="product-detail__sheet-input-cell" data-source-kind={sourceKind}>
                <SheetSourceIndicator kind={sourceKind} />
                <input
                  autoFocus
                  className="ds-input product-detail__sheet-input product-detail__sheet-input--formula"
                  onBlur={() => setActivePriceFormulaCell(null)}
                  onChange={(event) => updatePriceSheetCell(row.id, editKey, event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur(); }}
                  value={formulaValue}
                />
              </div>
            </div>
          ) : (
            <div className="product-detail__sheet-cell-action-row">
              <FormulaCellLockButton
                disabled={!priceWorkbenchEditing}
                label={formulaLockLabel}
                locked={!unlocked}
                onClick={() => togglePriceFormulaCellLock(row.id, formulaKey)}
              />
              <button
                aria-label={priceWorkbenchEditing ? `编辑${column.label}` : `试算${column.label}`}
                className="product-detail__sheet-result-button"
                data-formula-locked={!unlocked ? true : undefined}
                data-source-kind={sourceKind}
                disabled={!priceWorkbenchEditing}
                onClick={() => {
                  if (!unlocked) {
                    setInlineMessage(`${column.label}为公式单元格，请先解锁本行后再修改。`);
                    return;
                  }
                  setActivePriceFormulaCell({ productId: row.id, key: formulaKey });
                }}
                type="button"
              >
                <SheetValueWithSource kind={sourceKind}>{result}</SheetValueWithSource>
              </button>
            </div>
          )}
          {priceWorkbenchEditing && unlocked && isActive ? result : null}
          </div>
      </td>
    );
  }

  function renderPriceSheetDataCell(row: PriceSheetRow, column: ReturnType<typeof priceSheetColumnsForDisplayMode>[number], index: number) {
    const commonProps = { className: priceSheetCellClassName(index, column.key), style: priceSheetCellStyle(index) };
    switch (column.key) {
      case 'brandName': return <td {...commonProps}>{renderSheetReferenceValue(row.brandName || '—')}</td>;
      case 'productName': return <td {...commonProps}>{renderSheetReferenceValue(row.productName || '—')}</td>;
      case 'productNote': return <td {...commonProps}>{renderSheetReferenceValue(row.productNote || '—')}</td>;
      case 'productCode': return <td {...commonProps}>{renderSheetReferenceValue(row.productCode || '—')}</td>;
      case 'onlineCost': return <td {...commonProps}>{renderSheetReferenceValue(<MoneyText sensitive={!canViewSensitive} value={row.onlineCost} />, true)}</td>;
      case 'offlineCost': return <td {...commonProps}>{renderSheetReferenceValue(<MoneyText sensitive={!canViewSensitive} value={row.offlineCost} />, true)}</td>;
      case 'offlineMsrp': return <td {...commonProps}>{renderSheetReferenceValue(<MoneyText value={row.offlineMsrp} />, true)}</td>;
      case 'terminalDealPrice': return <td {...commonProps}>{renderSheetReferenceValue(<MoneyText value={row.terminalDealPrice} />, true)}</td>;
      case 'msrp':
        return priceWorkbenchEditing ? (
          <td {...commonProps}>
            <div className="product-detail__sheet-input-cell" data-source-kind="number">
              <SheetSourceIndicator kind="number" />
              <input className="ds-input product-detail__sheet-input product-detail__sheet-input--number" inputMode="decimal" onChange={(event) => updatePriceSheetCell(row.id, 'msrp', event.target.value)} value={row.msrpInput} />
            </div>
          </td>
        ) : (
          <td {...commonProps}>{renderSheetReferenceValue(<MoneyText value={row.msrp} />, true, 'number')}</td>
        );
      case 'expectedDealRate':
        return priceWorkbenchEditing ? (
          <td {...commonProps}>
            <div className="product-detail__sheet-input-cell" data-source-kind="number">
              <SheetSourceIndicator kind="number" />
              <input className="ds-input product-detail__sheet-input product-detail__sheet-input--number" onChange={(event) => updatePriceSheetCell(row.id, 'expectedDealRate', event.target.value)} placeholder="0.85 或 85%" value={row.expectedDealRateInput} />
            </div>
          </td>
        ) : (
          <td {...commonProps}>{renderSheetReferenceValue(<PercentText value={row.expectedDealRate} />, true, 'number')}</td>
        );
      case 'expectedDealPrice': {
        return renderPriceFormulaDataCell(row, column, index, 'expectedDealPrice', row.expectedDealPriceFormula, <MoneyText value={row.expectedDealPrice} />);
      }
      case 'onlineMsrpProfitRate': {
        return renderPriceFormulaDataCell(row, column, index, 'onlineMsrpProfitRate', row.onlineMsrpProfitRateFormula, <PercentText sensitive={!canViewSensitive} value={row.onlineMsrpProfitRate} />);
      }
      case 'onlineDealProfitRate': {
        return renderPriceFormulaDataCell(row, column, index, 'onlineDealProfitRate', row.onlineDealProfitRateFormula, <PercentText sensitive={!canViewSensitive} value={row.onlineDealProfitRate} />);
      }
      case 'supplyPrice':
        return priceWorkbenchEditing ? (
          <td {...commonProps}>
            <div className="product-detail__sheet-input-cell" data-source-kind="number">
              <SheetSourceIndicator kind="number" />
              <input className="ds-input product-detail__sheet-input product-detail__sheet-input--number" inputMode="decimal" onChange={(event) => updatePriceSheetCell(row.id, 'supplyPrice', event.target.value)} value={row.supplyPriceInput} />
            </div>
          </td>
        ) : (
          <td {...commonProps}>{renderSheetReferenceValue(<MoneyText value={row.supplyPrice} />, true, 'number')}</td>
        );
      case 'ownProfitRate': {
        return renderPriceFormulaDataCell(row, column, index, 'ownProfitRate', row.ownProfitRateFormula, <PercentText sensitive={!canViewSensitive} value={row.ownProfitRate} />);
      }
      case 'channelProfitRate': {
        return renderPriceFormulaDataCell(row, column, index, 'channelProfitRate', row.channelProfitRateFormula, <PercentText sensitive={!canViewSensitive} value={row.channelProfitRate} />);
      }
      case 'formulaStatus': return <td {...commonProps}><StatusBadge status={row.formulaStatus} size="sm" /></td>;
    }
  }

  const productEditMargin = marginFromFinancialForm(productFinancialForm);
  const productEditSections: Array<{ key: ProductEditSection; label: string; meta: string; hint: string }> = [
    { key: 'profile', label: '基础资料', meta: canEditProduct ? '可编辑' : '只读', hint: '编码、名称、品牌、分类' },
    { key: 'cost', label: '成本版本', meta: canManageCost ? (productFinancialDirty.cost ? '已修改' : '可编辑') : '只读', hint: '测算和明细成本' },
    { key: 'price', label: '价格体系', meta: canManagePrice ? (productFinancialDirty.price ? '已修改' : '可编辑') : '只读', hint: '标准售价、指导价、底价' },
    { key: 'margin', label: '毛利预览', meta: '自动计算', hint: '按标准售价 - 测算成本' }
  ];
  const productViewSections: Array<{ key: ProductEditSection; label: string; meta: string; hint: string }> = [
    { key: 'profile', label: '基础资料', meta: selectedProductProfile.lifecycleStage || '只读', hint: '编码、名称、品牌、分类' },
    { key: 'cost', label: '成本版本', meta: typeof selectedProductRow?.cost === 'number' ? '已配置' : '待维护', hint: '测算和明细成本' },
    { key: 'price', label: '价格体系', meta: selectedProductPriceSystem, hint: '标准售价、指导价、底价' },
    { key: 'margin', label: '毛利预览', meta: '自动计算', hint: '按标准售价 - 测算成本' }
  ];
  const profileColumns: Column<ProductTableRow>[] = [
    { key: 'brandName', sortable: true, title: '品牌', width: 'auto' },
    { frozen: 'left', key: 'productName', sortable: true, title: '产品名称', width: 'auto' },
    { key: 'category', sortable: true, title: '分类', width: 'auto' },
    { key: 'specification', sortable: true, title: '规格', width: 'auto' },
    { key: 'productCode', sortable: true, title: '产品编码', width: 'auto' },
    { key: 'productNote', sortable: true, title: '备注', width: 'auto' },
    { key: 'productOwner', sortable: true, title: '维护负责人', width: 'auto' }
  ];
  const onlinePriceColumns: Column<ProductTableRow>[] = [
    { key: 'onlineCost', sensitive: !canViewSensitive, sortable: true, title: '线上测算成本', type: 'money', width: 'auto' },
    { key: 'onlineMsrp', sensitive: !canViewSensitive, sortable: true, title: '线上建议零售价', type: 'money', width: 'auto' },
    { key: 'expectedDealPrice', sensitive: !canViewSensitive, sortable: true, title: '预计成交价', type: 'money', width: 'auto' },
    { key: 'onlineMsrpProfitRate', sensitive: !canViewSensitive, sortable: true, title: '总利润（建议零售价版）', type: 'percent', width: 'auto' },
    { key: 'onlineDealProfitRate', sensitive: !canViewSensitive, sortable: true, title: '总利润（预计成交价版）', type: 'percent', width: 'auto' }
  ];
  const offlinePriceColumns: Column<ProductTableRow>[] = [
    { key: 'offlineCost', sensitive: !canViewSensitive, sortable: true, title: '出厂成本', type: 'money', width: 'auto' },
    { key: 'onlineMsrp', sensitive: !canViewSensitive, sortable: true, title: '建议线上零售价', type: 'money', width: 'auto' },
    { key: 'supplyPrice', sensitive: !canViewSensitive, sortable: true, title: '供货价', type: 'money', width: 'auto' },
    { key: 'offlineProfitRate', sensitive: !canViewSensitive, sortable: true, title: '总利润（线下版）', type: 'percent', width: 'auto' }
  ];
  const statusColumns: Column<ProductTableRow>[] = [
    { key: 'priceSystem', sortable: true, title: '价格体系', width: 'auto' },
    { key: 'lifecycleStage', sortable: true, title: '生命周期', type: 'status', width: 'auto' },
    { key: 'status', sortable: true, title: '状态', type: 'status', width: 'auto' }
  ];
  const createdAtColumn: Column<ProductTableRow> = {
    key: 'createdAt',
    render: (row) => <DateText format="datetime" value={typeof row.createdAt === 'string' ? row.createdAt : null} />,
    sortable: true,
    title: '添加时间',
    width: 152
  };
  const actionColumn: Column<ProductTableRow> = {
    key: 'action',
    reorderable: false,
    title: '操作',
    render: (row) => {
      const profile = profileFromRow(row);
      return (
        <div className="product-detail__row-actions">
          <OperationButton
            ariaLabel="查看产品资料"
            kind="view"
            onClick={(event) => {
              event.stopPropagation();
              openViewProductDrawer(profile);
            }}
          />
          <OperationButton
            ariaLabel="编辑产品资料"
            disabled={!canMaintainProduct}
            kind="edit"
            onClick={(event) => {
              event.stopPropagation();
              openEditProductDrawer(profile);
            }}
          />
          <OperationButton
            ariaLabel={profile.status === '已归档' && profile.canHardDelete ? '彻底删除产品资料' : '归档产品资料'}
            disabled={!canEditProduct}
            kind="delete"
            onClick={(event) => {
              event.stopPropagation();
              setProductDeleteTarget(profile);
            }}
          />
        </div>
      );
    },
    width: 248
  };
  const columns = [...profileColumns, ...(priceDisplayMode === 'online' ? onlinePriceColumns : offlinePriceColumns), ...statusColumns, createdAtColumn, actionColumn];

  function selectProduct(productId: string) {
    setSelectedProductId(productId);
    setSelectedInlineSkuId(String(inlineSkuRows.find((row) => row.productId === productId)?.salesUnitId ?? ''));
    setInlineSkuFilters({});
    setInlineMessage(null);
    setNewProductCodeError(null);
    setCreateDrawer(null);
  }

  function profileFromRow(row: ProductTableRow) {
    return productProfileRows.find((profile) => profile.productId === String(row.productId)) ?? selectedProductProfile;
  }

  function openProductActionMenu(row: ProductTableRow, event: DataTableRowActivationEvent) {
    const profile = profileFromRow(row);
    productActionMenuAnchorRef.current = event.currentTarget;
    selectProduct(profile.productId);
    setProductActionMenu({ profile });
  }

  function runProductActionMenuAction(action: (profile: ProductProfileForm & { productId: string }) => void) {
    const profile = productActionMenu?.profile;
    setProductActionMenu(null);
    if (profile) {
      action(profile);
    }
  }

  const refreshCatalogOptions = useCallback(() => {
    return listProductCatalogOptions()
      .then((response) => {
        setCatalogOptions(response.data);
        return response.data;
      });
  }, []);

  useEffect(() => {
    let active = true;
    setListLoading(true);
    setListError(null);
    listProductListProjections()
      .then((productsResponse) => {
        if (!active) {
          return;
        }
        const profiles = productProfilesFromListProjections(productsResponse.data);
        setProductProfileRows(profiles);
        setProductDetailsById(productDetailMapFromListProjections(productsResponse.data));
        setSelectedProductId((current) => current || (profiles[0]?.productId ?? ''));
        setListLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setListLoading(false);
        setListError(getApiErrorMessage(error, '产品资料加载失败，请稍后重试。'));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const request = canViewSalesUnits ? listSalesUnits() : Promise.resolve({ data: [] as ProductTableRow[] });
    request
      .then((salesUnitsResponse) => {
        if (!active) return;
        const rows = salesUnitsResponse.data.map(normalizeSalesUnitDisplayRow);
        setInlineSkuRows(rows);
        setSelectedInlineSkuId((current) => current || String(rows[0]?.salesUnitId ?? ''));
      })
      .catch(() => {
        if (active) setInlineSkuRows([]);
      });
    return () => {
      active = false;
    };
  }, [canViewSalesUnits]);

  useEffect(() => {
    let active = true;
    listProductCatalogOptions()
      .then((response) => {
        if (active) setCatalogOptions(response.data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const productListStateHeader: ComponentProps<typeof PageHeader> = {
    description: '产品是成本、价格、单位和库存绑定所依附的最小单元；由产品经理维护，供应链可只读查看测算成本。',
    title: '产品中心'
  };
  const productListHeader: ComponentProps<typeof PageHeader> = {
    ...productListStateHeader,
    primaryAction: canCreateProduct && productProfileRows.length > 0 ? {
      key: 'create-product',
      icon: <Plus aria-hidden className="ds-operation-button__icon" />,
      label: '新增产品',
      onClick: openCreateProductDrawer,
      variant: 'primary'
    } : undefined,
    secondaryActions: [
      {
        key: 'open-cost-workbench',
        icon: <Calculator aria-hidden className="ds-operation-button__icon" />,
        label: '测算成本',
        onClick: openCostWorkbench
      },
      {
        key: 'open-price-workbench',
        icon: <Calculator aria-hidden className="ds-operation-button__icon" />,
        label: '价格体系',
        onClick: openPriceWorkbench
      },
      {
        key: 'manage-product-catalog',
        icon: <CatalogManagementIcon />,
        label: catalogManagementButtonLabel,
        disabled: !canEditProduct,
        disabledReason: !canEditProduct ? writePermissionDisabledReason : undefined,
        onClick: () => openCatalogManager()
      }
    ]
  };

  if (!canViewPage) {
    return <ProductListStateLayout header={productListStateHeader}><NoPermissionState requiredPermission="product.view" /></ProductListStateLayout>;
  }

  if (listLoading) {
    return (
      <ProductListStateLayout header={productListStateHeader}>
        <LoadingState
          description="正在读取产品资料。"
          label="产品资料加载中"
          skeleton={{ rows: 8, variant: 'table' }}
        />
      </ProductListStateLayout>
    );
  }

  if (listError) {
    return (
      <ProductListStateLayout header={productListStateHeader}>
        <ErrorState description={listError} errorCode="PRODUCT_LIST_API_ERROR" onRetry={() => void retryProductList()} />
      </ProductListStateLayout>
    );
  }

  function updateNewProductField(key: keyof typeof newProductForm, value: string) {
    if (key === 'productCode') {
      setNewProductCodeError(null);
    }
    newProductFormEditedRef.current = true;
    setNewProductForm((form) => ({ ...form, [key]: value }));
  }

  function updateEditProductField(key: keyof ProductProfileForm, value: string) {
    setProductEditForm((form) => ({ ...form, [key]: value }));
  }

  function updateProductFinancialField(key: keyof ProductFinancialForm, value: string) {
    setProductFinancialForm((form) => {
      const next = { ...form, [key]: value };
      if (costModelComponentKeys.includes(key as (typeof costModelComponentKeys)[number])) {
        next.estimatedBomCost = numberInputValue(costModelTotalFromForm(next));
      }
      return next;
    });
    const dirtyKey: keyof ProductFinancialDirtyState =
      key === 'priceEffectiveFrom' ||
      key === 'msrp' ||
      key === 'standardPrice' ||
      key === 'channelGuidancePrice' ||
      key === 'floorPrice' ||
      key === 'internalReferencePrice' ||
      key === 'priceChangeReason'
        ? 'price'
        : 'cost';
    setProductFinancialDirty((current) => ({ ...current, [dirtyKey]: true }));
  }

  function openCatalogManager(kind: ProductCatalogKind = 'brands') {
    void refreshCatalogOptions().then((options) =>
      setCatalogForm((form) => ({ ...form, owner: defaultProductOwnerLabel(options, form.owner) }))
    );
    setCatalogKind(kind);
    setCatalogEditId(null);
    setCatalogForm(emptyCatalogForm(catalogOptions));
    setCreateDrawer(null);
    setCatalogDrawerOpen(true);
  }

  function changeCatalogKind(kind: ProductCatalogKind) {
    setCatalogKind(kind);
    setCatalogEditId(null);
    setCatalogForm(emptyCatalogForm(catalogOptions, catalogForm.owner));
  }

  function editCatalogOption(option: ProductCatalogOption) {
    setCatalogEditId(option.id);
    setCatalogForm({
      name: option.name,
      code: option.code,
      owner: defaultProductOwnerLabel(catalogOptions, option.owner ?? catalogOptions.owners[0]?.label),
      status: option.status
    });
  }

  async function saveCatalogOption() {
    if (catalogSaving || catalogDeleting) {
      return;
    }
    const input = catalogFormInput(catalogForm);
    if (!input.name || !input.code) {
      setInlineMessage('请填写目录名称和编码');
      return;
    }
    const pendingMessage = '正在保存目录项...';
    const operation = beginAppOperation(pendingMessage, { dedupeKey: `product-list-catalog-save:${catalogKind}:${catalogEditId ?? input.code}` });
    setCatalogSaving(true);
    setInlineMessage(pendingMessage);
    try {
      const response = catalogEditId
        ? await updateProductCatalogOption(catalogKind, catalogEditId, input)
        : await createProductCatalogOption(catalogKind, input);
      const nextCatalogOptions = catalogOptionsWithSavedOption(catalogOptions, catalogKind, response.data);
      setCatalogOptions(nextCatalogOptions);
      setCatalogEditId(null);
      setCatalogForm(emptyCatalogForm(nextCatalogOptions, response.data.owner));
      await reloadProductList();
      const message = `${catalogKindLabels[catalogKind]} ${response.data.name} 已保存`;
      setInlineMessage(message);
      operation.update({ message, tone: 'success' });
    } catch (error) {
      const message = getApiErrorMessage(error, '目录项保存失败，请检查登录状态和权限。');
      setInlineMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setCatalogSaving(false);
    }
  }

  async function deleteCatalogOption(option: ProductCatalogOption) {
    if (catalogSaving || catalogDeleting) {
      return;
    }
    const pendingMessage = `正在删除${catalogKindLabels[catalogKind]}...`;
    const operation = beginAppOperation(pendingMessage, { dedupeKey: `product-list-catalog-delete:${catalogKind}:${option.id}` });
    setCatalogDeleting(true);
    setInlineMessage(pendingMessage);
    try {
      await deleteProductCatalogOption(catalogKind, option.id);
      setCatalogOptions((current) => ({
        ...current,
        [catalogKind]: current[catalogKind].filter((item) => item.id !== option.id)
      }));
      setCatalogDeleteTarget(null);
      setCatalogEditId((current) => (current === option.id ? null : current));
      const message = `${catalogKindLabels[catalogKind]} ${option.name} 已删除`;
      setInlineMessage(message);
      operation.update({ message, tone: 'success' });
    } catch (error) {
      const message = getApiErrorMessage(error, '删除目录项失败，请检查登录状态和权限。');
      setInlineMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setCatalogDeleting(false);
    }
  }

  async function reloadProductList(preferredProductId?: string) {
    const salesUnitsRequest = canViewSalesUnits ? listSalesUnits() : Promise.resolve({ data: [] as ProductTableRow[] });
    const [productsResponse, salesUnitsResponse, catalogResponse] = await Promise.all([listProductListProjections(), salesUnitsRequest, listProductCatalogOptions()]);
    const profiles = productProfilesFromListProjections(productsResponse.data);
    setProductProfileRows(profiles);
    setProductDetailsById(productDetailMapFromListProjections(productsResponse.data));
    setInlineSkuRows(salesUnitsResponse.data.map(normalizeSalesUnitDisplayRow));
    setCatalogOptions(catalogResponse.data);
    setSelectedProductId((current) => {
      const nextId = preferredProductId ?? current;
      return profiles.some((profile) => profile.productId === nextId) ? nextId : profiles[0]?.productId ?? '';
    });
    setSelectedInlineSkuId((current) =>
      salesUnitsResponse.data.some((row) => String(row.salesUnitId) === current) ? current : String(salesUnitsResponse.data[0]?.salesUnitId ?? '')
    );
  }

  async function retryProductList() {
    setListError(null);
    setListLoading(true);
    try {
      const productsResponse = await listProductListProjections();
      const profiles = productProfilesFromListProjections(productsResponse.data);
      setProductProfileRows(profiles);
      setProductDetailsById(productDetailMapFromListProjections(productsResponse.data));
      setSelectedProductId((current) => profiles.some((profile) => profile.productId === current) ? current : profiles[0]?.productId ?? '');
    } catch (error) {
      setListError(getApiErrorMessage(error, '产品资料加载失败，请稍后重试。'));
    } finally {
      setListLoading(false);
    }
  }

  const suggestedNewProductCodePrefix = generateProductCodePrefixFromCatalog(
    catalogOptions,
    newProductForm.brandName,
    newProductForm.category,
    newProductForm.productName,
    newProductForm.specification
  );
  const suggestedNewProductCode = suggestedNewProductCodePrefix
    ? previewProductCode(
        catalogOptions,
        newProductForm.brandName,
        newProductForm.category,
        newProductForm.productName,
        newProductForm.specification,
        productProfileRows.map((profile) => profile.productCode)
      )
    : '';

  async function addProduct() {
    if (newProductSaving) {
      return;
    }
    const productCodeValidation = validateProductCodeInput(newProductForm.productCode);
    if (productCodeValidation.error) {
      setProductEditSection('profile');
      setNewProductCodeError(productCodeValidation.error);
      setInlineMessage(productCodeValidation.error);
      return;
    }
    if (!newProductForm.productName.trim()) {
      setProductEditSection('profile');
      setInlineMessage('产品名称为必填项。');
      return;
    }

    const productInput = {
      ...newProductForm,
      productCode: productCodeValidation.productCode,
      productOwner: ownerSubmitValue(catalogOptions.owners, newProductForm.productOwner)
    };
    setNewProductCodeError(null);
    setInlineMessage('正在新增产品...');
    setNewProductSaving(true);
    try {
      const response = await createProduct(productInput);
      await reloadProductList(response.data.productId);
      setSelectedInlineSkuId('');
      setCreateDrawer(null);
      setInlineMessage(`${response.data.productName} 已新增，可继续补充产品资料、成本和价格体系`);
    } catch (error) {
      setInlineMessage(productCodeApiErrorMessage(error) ?? '新增产品失败，请检查登录状态和权限。');
    } finally {
      setNewProductSaving(false);
    }
  }

  function openViewProductDrawer(profile: ProductProfileForm & { productId: string } = selectedProductProfile) {
    selectProduct(profile.productId);
    setProductEditSection('profile');
    setCreateDrawer('product-view');
    void readProductDetail(profile.productId).then((detail) => {
      if (detail) {
        setProductDetailsById((current) => ({ ...current, [profile.productId]: detail }));
      }
    });
  }

  function openCreateProductDrawer() {
    newProductCatalogRefreshIdRef.current += 1;
    const refreshId = newProductCatalogRefreshIdRef.current;
    newProductFormEditedRef.current = false;
    const currentDefaults = newProductFormFromCatalog(catalogOptions);
    setNewProductForm(currentDefaults);
    setNewProductFormBaseline(currentDefaults);
    void refreshCatalogOptions().then((options) => {
      if (newProductCatalogRefreshIdRef.current !== refreshId || newProductFormEditedRef.current) {
        return;
      }
      const nextForm = newProductFormFromCatalog(options);
      setNewProductForm(nextForm);
      setNewProductFormBaseline(nextForm);
    });
    setNewProductCodeError(null);
    setProductEditSection('profile');
    setCreateDrawer('product');
  }

  function openEditProductDrawer(profile: ProductProfileForm & { productId: string } = selectedProductProfile, section: ProductEditSection = 'profile') {
    void refreshCatalogOptions();
    selectProduct(profile.productId);
    setProductEditSection(section);
    setProductEditForm({
      productCode: profile.productCode,
      productName: profile.productName,
      brandName: profile.brandName,
      category: profile.category,
      specification: profile.specification,
      productOwner: profile.productOwner,
      lifecycleStage: profile.lifecycleStage,
      productNote: profile.productNote
    });
    setProductFinancialForm(productFinancialFormFromDetail(productDetailsById[profile.productId]));
    setProductFinancialDirty({ cost: false, price: false });
    setCreateDrawer('product-edit');
  }

  async function saveProductProfile() {
    setInlineMessage('正在保存产品维护信息...');
    const costInput = productFinancialDirty.cost ? productCostVersionInput(productFinancialForm) : undefined;
    const priceInput = productFinancialDirty.price ? productPriceVersionInput(productFinancialForm) : undefined;
    if (productFinancialDirty.cost && !costInput) {
      setInlineMessage('保存失败：成本字段必须是有效数字。');
      setProductEditSection('cost');
      return;
    }
    if (productFinancialDirty.price && !priceInput) {
      setInlineMessage('保存失败：价格字段必须是有效数字。');
      setProductEditSection('price');
      return;
    }
    try {
      let savedProductName = productEditForm.productName;
      const savedParts: string[] = [];
      if (canEditProduct) {
        const response = await updateProduct(selectedProductId, {
          ...productEditForm,
          productOwner: ownerSubmitValue(catalogOptions.owners, productEditForm.productOwner)
        });
        savedProductName = response.data.productName;
        savedParts.push('产品资料');
      }
      if (canManageCost && costInput) {
        await addProductCostVersion(selectedProductId, costInput);
        savedParts.push('成本版本');
      }
      if (canManagePrice && priceInput) {
        await addProductPriceVersion(selectedProductId, priceInput);
        savedParts.push('价格版本');
      }
      await reloadProductList(selectedProductId);
      setCreateDrawer(null);
      setProductFinancialDirty({ cost: false, price: false });
      setInlineMessage(`${savedProductName} 的${savedParts.join('、') || '产品维护信息'}已保存`);
    } catch {
      setInlineMessage('保存产品维护信息失败，请检查登录状态和权限。');
    }
  }

  async function exportProductWorkbook() {
    const workbook = buildProductMaintenanceWorkbook(productProfileRows, catalogOptions, productDetailsById);
    await writeExcelFile(workbook).toFile(`产品资料批量维护_${new Date().toISOString().slice(0, 10)}.xlsx`);
    setInlineMessage(`已导出 ${productProfileRows.length} 条产品资料，包含产品资料、成本体系、价格体系和导出参数 sheet。`);
  }

  async function importProductWorkbook(file: File) {
    setProductImporting(true);
    setInlineMessage('正在导入产品资料...');
    setProductImportDetailErrors([]);
    setPendingProductImport(null);
    try {
      const workbookSheets = await readExcelFile(file);
      const productSheetRows = workbookSheets.find((sheet) => sheet.sheet === '产品资料')?.data ?? workbookSheets[0]?.data ?? [];
      const costSheetRows = workbookSheets.find((sheet) => sheet.sheet === '成本体系')?.data ?? [];
      const priceSheetRows = workbookSheets.find((sheet) => sheet.sheet === '价格体系')?.data ?? [];
      const sheetRows = productSheetRows as unknown[][];

      const spreadsheetRows = productSpreadsheetRowsFromSheet(sheetRows as unknown[][], '产品资料');
      if (!hasProductSpreadsheetHeaders(sheetRows as unknown[][])) {
        setInlineMessage('导入失败：请确认上传的是按“导出 XLSX”生成的产品资料表格。');
        return;
      }
      if (spreadsheetRows.length === 0) {
        setInlineMessage('模板识别成功：没有可导入的产品行，请填写产品数据后再上传。');
        return;
      }
      const costSpreadsheetRows = productCostSpreadsheetRowsFromSheet(costSheetRows as unknown[][], '成本体系');
      const priceSpreadsheetRows = productPriceSpreadsheetRowsFromSheet(priceSheetRows as unknown[][], '价格体系');
      const plan = buildProductImportPlan(spreadsheetRows, productProfileRows, catalogOptions);
      const productsForFinancialImport = new Map(productProfileRows.map((profile) => [profile.productCode, profile]));
      for (const update of plan.productsToUpdate) {
        const existing = productProfileRows.find((profile) => profile.productId === update.productId);
        productsForFinancialImport.set(update.input.productCode, {
          ...(existing ?? {}),
          productId: update.productId,
          productCode: update.input.productCode,
          productName: update.input.productName,
          brandName: update.input.brandName,
          category: update.input.category,
          specification: update.input.specification,
          productOwner: update.input.productOwner,
          lifecycleStage: update.input.lifecycleStage,
          productNote: update.input.productNote
        });
      }
      for (const input of plan.productsToCreate) {
        productsForFinancialImport.set(input.productCode, {
          productId: '',
          productCode: input.productCode,
          productName: input.productName,
          brandName: input.brandName,
          category: input.category,
          specification: input.specification,
          productOwner: input.productOwner,
          lifecycleStage: input.lifecycleStage,
          productNote: input.productNote
        });
      }
      const financialPlan = buildProductFinancialImportPlan(costSpreadsheetRows, priceSpreadsheetRows, Array.from(productsForFinancialImport.values()));
      const importOperationCount =
        plan.productsToCreate.length + plan.productsToUpdate.length + financialPlan.costVersionsToCreate.length + financialPlan.priceVersionsToCreate.length;
      if (importOperationCount > productImportOperationLimit) {
        setInlineMessage(productImportTooLargeMessage);
        return;
      }
      setPendingProductImport({
        fileName: file.name,
        request: buildProductWorkbookImportRequest(plan, financialPlan),
        summary: {
          productsToCreate: plan.productsToCreate.length,
          productsToUpdate: plan.productsToUpdate.length,
          catalogOptionsToCreate: plan.catalogOptionsToCreate.length,
          catalogOptionsToUpdate: plan.catalogOptionsToUpdate.length,
          costVersionsToCreate: financialPlan.costVersionsToCreate.length,
          priceVersionsToCreate: financialPlan.priceVersionsToCreate.length,
          skippedProductRows: plan.skippedRows,
          skippedFinancialRows: financialPlan.skippedRows
        }
      });
      setInlineMessage('文件检查完成，请确认后导入产品资料。');
    } catch (error) {
      setInlineMessage(productImportErrorMessage(error));
      setProductImportDetailErrors(productImportDetailMessages(error));
    } finally {
      setProductImporting(false);
      if (productImportInputRef.current) {
        productImportInputRef.current.value = '';
      }
    }
  }

  async function confirmProductWorkbookImport() {
    if (!pendingProductImport) {
      return;
    }
    setProductImporting(true);
    setInlineMessage('正在写入产品资料...');
    setProductImportDetailErrors([]);
    try {
      const importResponse = await importProductWorkbookPlan(pendingProductImport.request);
      setPendingProductImport(null);
      await reloadProductList();
      setInlineMessage(productImportCompletionMessage(importResponse.data.counts));
    } catch (error) {
      setPendingProductImport(null);
      setInlineMessage(productImportErrorMessage(error));
      setProductImportDetailErrors(productImportDetailMessages(error));
    } finally {
      setProductImporting(false);
    }
  }

  async function deleteProduct(profile: ProductProfileForm & { productId: string }) {
    if (productDeleting) {
      return;
    }
    const pendingMessage = profile.status === '已归档' && profile.canHardDelete ? '正在彻底删除产品资料...' : '正在归档产品资料...';
    const operation = beginAppOperation(pendingMessage, { dedupeKey: `product-delete:${profile.productId}` });
    setProductDeleting(true);
    setInlineMessage(pendingMessage);
    try {
      const response = await deleteProductRequest(profile.productId);
      setProductDeleteTarget(null);
      setCreateDrawer(null);
      await reloadProductList(profile.productId === selectedProductId ? undefined : selectedProductId);
      if (response.data?.deleteMode === 'hard_deleted') {
        const message = `${profile.productName} 已彻底删除。`;
        setInlineMessage(message);
        operation.update({ message, tone: 'success' });
      } else {
        const message =
          response.data?.canHardDelete
            ? `${profile.productName} 已归档。当前无业务引用，可再次确认后彻底删除。`
            : `${profile.productName} 已归档。存在业务引用，已保留历史成本、价格和关联货品。`;
        setInlineMessage(message);
        operation.update({ message, tone: 'success' });
      }
    } catch (error) {
      setProductDeleteTarget(null);
      const message = getApiErrorMessage(error, '归档或删除产品资料失败，请检查登录状态、权限或关联数据。');
      setInlineMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setProductDeleting(false);
    }
  }

  function openCreateInlineSkuDrawer() {
    setInlineSkuForm({
      name: '',
      componentsSummary: selectedProductProfile.productName,
      components: defaultSalesUnitComponents(selectedProductProfile),
      owner: defaultSkuOwner,
      listingStatus: '停用',
      status: '停用'
    });
    setInlineSkuSalesStatusDirty(true);
    setInlineMessage(null);
    setCreateDrawer('sku-create');
  }

  function openEditInlineSkuDrawer(row: ProductTableRow) {
    setSelectedInlineSkuId(String(row.salesUnitId));
    const salesStatus = salesUnitFormStatusState(row.listingStatus, row.status);
    setInlineSkuForm({
      name: String(row.name ?? ''),
      componentsSummary: String(row.componentsSummary ?? ''),
      components: salesUnitComponentsFromRow(row, productProfileRows, selectedProductProfile),
      owner: ownerSelectValue(skuManagerOptions, String(row.owner ?? defaultSkuOwner)),
      listingStatus: salesStatus.listingStatus,
      status: salesStatus.status
    });
    setInlineSkuSalesStatusDirty(false);
    setInlineMessage(null);
    setCreateDrawer('sku-edit');
  }

  async function addInlineSku() {
    if (inlineSkuSaving) {
      return;
    }
    if (!inlineSkuForm.name.trim()) {
      setInlineMessage('货品名称为必填项。');
      return;
    }
    const components = selectedSalesUnitComponents(inlineSkuForm.components, productProfileRows);
    const componentRequiredMessage = salesUnitComponentsRequiredMessage(inlineSkuForm.components, productProfileRows);
    if (componentRequiredMessage) {
      setInlineMessage(componentRequiredMessage);
      return;
    }
    const pendingMessage = '正在新增货品...';
    const operation = beginAppOperation(pendingMessage, { dedupeKey: `product-list-sales-unit-create:${selectedProductId}` });
    setInlineSkuSaving(true);
    setInlineMessage(pendingMessage);
    try {
      const response = await createSalesUnit({
        productId: selectedProductId,
        salesUnitCode: `${selectedProductProfile.productCode}-${inlineSkuRows.length + 1}`,
        ...salesUnitFormInput(inlineSkuForm, skuManagerOptions),
        components
      });
      await reloadProductList();
      setSelectedInlineSkuId(String(response.data.salesUnitId ?? response.data.salesUnitCode ?? ''));
      setInlineSkuFilters({});
      setCreateDrawer(null);
      const message = `${String(response.data.salesUnitId ?? response.data.salesUnitCode ?? '货品')} 已新增`;
      setInlineMessage(message);
      operation.update({ message, tone: 'success' });
    } catch (error) {
      const message = getApiErrorMessage(error, '新增货品失败，请检查登录状态和权限。');
      setInlineMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setInlineSkuSaving(false);
    }
  }

  async function saveInlineSku() {
    if (inlineSkuSaving) {
      return;
    }
    if (!selectedInlineSku) {
      return;
    }
    if (!inlineSkuForm.name.trim()) {
      setInlineMessage('货品名称为必填项。');
      return;
    }
    const components = selectedSalesUnitComponents(inlineSkuForm.components, productProfileRows);
    const componentRequiredMessage = salesUnitComponentsRequiredMessage(inlineSkuForm.components, productProfileRows);
    if (componentRequiredMessage) {
      setInlineMessage(componentRequiredMessage);
      return;
    }
    const rowId = String(selectedInlineSku.salesUnitId);
    const pendingMessage = '正在保存货品...';
    const operation = beginAppOperation(pendingMessage, { dedupeKey: `product-list-sales-unit-save:${rowId}` });
    setInlineSkuSaving(true);
    setInlineMessage(pendingMessage);
    try {
      const response = await updateSalesUnit(rowId, {
        ...salesUnitFormInput(inlineSkuForm, skuManagerOptions, { includeSalesStatus: inlineSkuSalesStatusDirty }),
        components
      });
      await reloadProductList(selectedProductId);
      setSelectedInlineSkuId(String(response.data.salesUnitId ?? rowId));
      setCreateDrawer(null);
      const message = `${String(response.data.salesUnitId ?? rowId)} 已保存`;
      setInlineMessage(message);
      operation.update({ message, tone: 'success' });
    } catch (error) {
      const message = getApiErrorMessage(error, '保存货品失败，请检查登录状态和权限。');
      setInlineMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setInlineSkuSaving(false);
    }
  }

  async function deleteInlineSku(row: ProductTableRow) {
    if (skuDeleting) {
      return;
    }
    const salesUnitId = String(row.salesUnitId ?? '');
    const pendingMessage = row.status === '已归档' && Boolean(row.canHardDelete) ? '正在彻底删除货品...' : '正在归档货品...';
    const operation = beginAppOperation(pendingMessage, { dedupeKey: `sales-unit-delete:${salesUnitId}` });
    setSkuDeleting(true);
    setInlineMessage(pendingMessage);
    try {
      const response = await deleteSalesUnit(salesUnitId);
      await reloadProductList(selectedProductId);
      setSkuDeleteTarget(null);
      setCreateDrawer(null);
      const message = response.data?.deleteMode === 'hard_deleted' ? `${salesUnitId} 已彻底删除` : `${salesUnitId} 已归档，可再次确认后彻底删除`;
      setInlineMessage(message);
      operation.update({ message, tone: 'success' });
    } catch (error) {
      setSkuDeleteTarget(null);
      const message = getApiErrorMessage(error, '归档或删除货品失败，请检查登录状态和权限。');
      setInlineMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setSkuDeleting(false);
    }
  }

  return (
    <ProductListStateLayout header={productListHeader}>
        <input
          ref={productImportInputRef}
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          aria-label="上传产品资料 XLSX"
          className="product-detail__file-input"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              void importProductWorkbook(file);
            }
          }}
          type="file"
        />
        {inlineMessage ? <FeedbackNotice tone={productFeedbackTone(inlineMessage)}>{inlineMessage}</FeedbackNotice> : null}
        {productImportDetailErrors.length > 0 ? (
          <FeedbackNotice className="product-detail__import-errors ds-scrollarea" title="导入错误明细" tone="error">
            <ul>
              {productImportDetailErrors.map((message, index) => (
                <li key={`${index}-${message}`}>{message}</li>
              ))}
            </ul>
          </FeedbackNotice>
        ) : null}
        {canCreateProduct ? <ProductCreationRequestsPanel onResolved={() => void reloadProductList()} /> : null}
        <section className="product-detail__panel product-detail__panel--product-list">
          <PanelHeader
            action={
              <div className="product-detail__panel-actions">
                {canExportProducts ? (
                  <button className="ds-button" disabled={productImporting} onClick={() => void exportProductWorkbook()} type="button">
                    <FileDown aria-hidden className="ds-operation-button__icon" />
                    <span>导出 XLSX</span>
                  </button>
                ) : null}
                {canBulkImportProducts ? (
                  <Button
                    leadingIcon={<FileUp aria-hidden className="ds-operation-button__icon" />}
                    loading={productImporting}
                    loadingLabel="正在上传"
                    onClick={() => productImportInputRef.current?.click()}
                  >
                    导入 XLSX
                  </Button>
                ) : null}
              </div>
            }
            description="按品牌、产品名称、分类、规格、产品编码、单位、维护负责人、测算成本和标准售价呈现。"
            title="产品列表"
          />
          <DataTable
            columns={columns}
            density="standard"
            fit="content"
            emptyState={{
              title: '暂无产品',
              description: canCreateProduct ? '新增产品或导入 XLSX 后，资料会显示在这里。' : '当前还没有可查看的产品资料。',
              action: canCreateProduct ? { label: '新增产品', onClick: openCreateProductDrawer } : undefined
            }}
            filters={[
              {
                key: 'brandName',
                label: '品牌',
                options: catalogOptions.brands.map((row) => ({ label: row.name, value: row.name })),
                type: 'select'
              },
              {
                key: 'lifecycleStage',
                label: '生命周期',
                options: lifecycleStageOptions(catalogOptions, rows.map((row) => String(row.lifecycleStage ?? ''))).map((row) => ({ label: row.name, value: row.name })),
                type: 'select'
              }
            ]}
            filterValue={productFilters}
            manualFiltering
            onRowClick={openProductActionMenu}
            onFilterChange={setProductFilters}
            onSortChange={setProductSort}
            preferenceKey="products.main"
            quickSearch
            rowActivationDescription={(row) => `按 Enter 或空格打开 ${String(row.productName)} 操作选单`}
            rowActivationHasPopup="menu"
            rowKey="productId"
            rowStatus={(row) => (row.lifecycleStage === '清货' ? 'warning' : 'active')}
            rows={filteredRows}
            sort={productSort}
            toolbar={{
              accessory: <PriceDisplayModeSwitch label="产品价格口径" value={priceDisplayMode} onChange={setPriceDisplayMode} />,
              columnToggle: true,
              densityToggle: true
            }}
          />
        </section>
      <DetailDrawer
        footerActions={
          costWorkbenchEditing
            ? [
                { key: 'cancel', label: '取消编辑', onClick: cancelCostWorkbenchEdit },
                {
                  key: 'save',
                  label: '保存测算成本',
                  loading: costWorkbenchSaving,
                  loadingLabel: '正在保存',
                  onClick: () => void saveCostWorkbench(),
                  variant: 'primary'
                }
              ]
            : [
                { key: 'close', label: '关闭', onClick: closeCostWorkbench },
                { key: 'edit', label: '编辑测算成本', onClick: () => setCostWorkbenchEditing(true), variant: 'primary' }
              ]
        }
        onClose={closeCostWorkbench}
        open={createDrawer === 'cost-workbench'}
        title="测算成本"
        layout="workspace"
        width="xl"
      >
        <div className="product-detail__drawer-body">
          {inlineMessage ? <FeedbackNotice tone={productFeedbackTone(inlineMessage)}>{inlineMessage}</FeedbackNotice> : null}
          <div className="product-detail__sheet-shell ds-scrollarea" role="region" aria-label="测算成本模型可编辑表格">
            <table className="product-detail__sheet-table" style={{ width: costSheetTableWidth }}>
              <colgroup>
                {costSheetColumnWidths.map((width, index) => (
                  <col key={costSheetColumns[index]?.key ?? index} style={{ width }} />
                ))}
              </colgroup>
              <thead>
                <tr className="product-detail__sheet-letter-row">
                  {costSheetColumns.map((column, index) => (
                    <th className={costSheetCellClassName(index, column.key)} key={column.key} style={costSheetCellStyle(index)}>
                      <span className="product-detail__sheet-letter-label">{spreadsheetColumnName(index)}</span>
                    </th>
                  ))}
                </tr>
                <tr className="product-detail__sheet-label-row">
                  {costSheetColumns.map((column, index) => {
                    const frozen = costSheetStickyColumns[index]?.frozen ?? false;
                    const formulaKey = column.key in costColumnFormulas ? (column.key as CostColumnFormulaKey) : undefined;
                    return (
                      <th className={costSheetCellClassName(index, column.key)} key={column.key} style={costSheetCellStyle(index)}>
                        <span className="product-detail__sheet-header-cell">
                          <SheetHeaderInspector
                            editable={costWorkbenchEditing}
                            formula={formulaKey ? costColumnFormulas[formulaKey] : undefined}
                            label={column.label}
                            meta={column.meta}
                            onFormulaChange={formulaKey ? (value) => updateCostColumnFormula(formulaKey, value) : undefined}
                          />
                          <button
                            aria-label={`${frozen ? '取消冻结' : '冻结'}${column.label}列`}
                            aria-pressed={frozen}
                            className="product-detail__sheet-freeze-button"
                            data-active={frozen || undefined}
                            onClick={() => toggleCostFrozenColumn(column.key)}
                            title={`${frozen ? '取消冻结' : '冻结'}${column.label}列`}
                            type="button"
                          >
                            {frozen ? <Pin aria-hidden size={14} /> : <PinOff aria-hidden size={14} />}
                          </button>
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {costSheetRows.map((row) => (
                  <tr key={row.id}>
                    {costSheetColumns.map((column, index) => (
                      <Fragment key={column.key}>{renderCostSheetDataCell(row, column, index)}</Fragment>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={
          priceWorkbenchEditing
            ? [
                { key: 'cancel', label: '取消编辑', onClick: cancelPriceWorkbenchEdit },
                {
                  key: 'save',
                  label: '保存价格体系',
                  loading: priceWorkbenchSaving,
                  loadingLabel: '正在保存',
                  onClick: () => void savePriceWorkbench(),
                  variant: 'primary'
                }
              ]
            : [
                { key: 'close', label: '关闭', onClick: closePriceWorkbench },
                { key: 'edit', label: '编辑价格体系', onClick: () => setPriceWorkbenchEditing(true), variant: 'primary' }
              ]
        }
        onClose={closePriceWorkbench}
        open={createDrawer === 'price-workbench'}
        title="价格体系"
        layout="workspace"
        width="xl"
      >
        <div className="product-detail__drawer-body">
          {inlineMessage ? <FeedbackNotice tone={productFeedbackTone(inlineMessage)}>{inlineMessage}</FeedbackNotice> : null}
          <div className="product-detail__sheet-toolbar">
            <PriceDisplayModeSwitch label="价格体系价格口径" value={priceDisplayMode} onChange={setPriceDisplayMode} />
          </div>
          <div className="product-detail__sheet-shell ds-scrollarea" role="region" aria-label="价格体系可编辑表格">
            <table className="product-detail__sheet-table" style={{ width: priceSheetTableWidth }}>
              <colgroup>
                {priceSheetColumnWidths.map((width, index) => (
                  <col key={visiblePriceSheetColumns[index]?.key ?? index} style={{ width }} />
                ))}
              </colgroup>
              <thead>
                <tr className="product-detail__sheet-letter-row">
                  {visiblePriceSheetColumns.map((column, index) => (
                    <th className={priceSheetCellClassName(index, column.key)} key={column.key} style={priceSheetCellStyle(index)}>
                      <span className="product-detail__sheet-letter-label">{spreadsheetColumnName(index)}</span>
                    </th>
                  ))}
                </tr>
                <tr className="product-detail__sheet-label-row">
                  {visiblePriceSheetColumns.map((column, index) => {
                    const frozen = priceSheetStickyColumns[index]?.frozen ?? false;
                    const formulaKey = column.key in priceColumnFormulas ? (column.key as PriceColumnFormulaKey) : undefined;
                    return (
                      <th className={priceSheetCellClassName(index, column.key)} key={column.key} style={priceSheetCellStyle(index)}>
                        <span className="product-detail__sheet-header-cell">
                          <SheetHeaderInspector
                            editable={priceWorkbenchEditing}
                            formula={formulaKey ? priceColumnFormulas[formulaKey] : undefined}
                            label={column.label}
                            meta={column.meta}
                            onFormulaChange={formulaKey ? (value) => updatePriceColumnFormula(formulaKey, value) : undefined}
                          />
                          <button
                            aria-label={`${frozen ? '取消冻结' : '冻结'}${column.label}列`}
                            aria-pressed={frozen}
                            className="product-detail__sheet-freeze-button"
                            data-active={frozen || undefined}
                            onClick={() => togglePriceFrozenColumn(column.key)}
                            title={`${frozen ? '取消冻结' : '冻结'}${column.label}列`}
                            type="button"
                          >
                            {frozen ? <Pin aria-hidden size={14} /> : <PinOff aria-hidden size={14} />}
                          </button>
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {priceSheetRows.map((row) => (
                  <tr key={row.id}>
                    {visiblePriceSheetColumns.map((column, index) => (
                      <Fragment key={column.key}>{renderPriceSheetDataCell(row, column, index)}</Fragment>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setCreateDrawer(null) },
          { key: 'create', label: '新增货品', onClick: openCreateInlineSkuDrawer, variant: 'primary' }
        ]}
        onClose={() => setCreateDrawer(null)}
        open={createDrawer === 'product-sku-list'}
        subtitle={selectedProductProfile.productCode}
        title="产品资料关联货品"
        width="lg"
      >
        <div className="product-detail__drawer-body">
          <DataTable
            columns={[
              { key: 'salesUnitId', sortable: true, title: '货品编号', width: 140 },
              { key: 'name', sortable: true, title: '货品名称', width: 220 },
              { key: 'owner', sortable: true, title: '维护负责人', width: 180 },
              { key: 'componentsSummary', sortable: true, title: '组成产品', width: 240 },
              { key: 'salesDisplayStatus', sortable: true, title: '销售状态', type: 'status', width: 132 },
              {
                key: 'action',
                reorderable: false,
                title: '操作',
                render: (row) => (
                  <div className="product-detail__row-actions">
                    <OperationButton
                      kind="edit"
                      onClick={(event) => {
                        event.stopPropagation();
                        openEditInlineSkuDrawer(row);
                      }}
                    />
                    <OperationButton
                      kind="delete"
                      onClick={(event) => {
                        event.stopPropagation();
                        setSkuDeleteTarget(row);
                      }}
                    />
                  </div>
                ),
                width: 212
              }
            ]}
            density="compact"
            emptyState={{ title: '暂无关联货品', description: '当前筛选没有命中该产品资料的货品。' }}
            filters={[
              {
                key: 'salesDisplayStatus',
                label: '销售状态',
                options: [
                  { label: '启用', value: '启用' },
                  { label: '停用', value: '停用' }
                ],
                type: 'select'
              }
            ]}
            filterValue={inlineSkuFilters}
            manualFiltering
            onFilterChange={setInlineSkuFilters}
            onSortChange={setInlineSkuSort}
            onRowClick={openEditInlineSkuDrawer}
            preferenceKey="products.associated-sales-units"
            quickSearch
            rowStatus={salesUnitRowStatus}
            rowKey="salesUnitId"
            rows={filteredInlineSkuRows.map((row) => ({ ...row, __selected: String(row.salesUnitId) === String(selectedInlineSku?.salesUnitId) })) as ProductTableRow[]}
            sort={inlineSkuSort}
            toolbar={{ densityToggle: true }}
          />
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', disabled: newProductSaving, onClick: () => setCreateDrawer(null) },
          {
            key: 'create',
            label: '新增产品',
            loading: newProductSaving,
            loadingLabel: '正在保存产品',
            onClick: addProduct,
            variant: 'primary'
          }
        ]}
        onClose={() => setCreateDrawer(null)}
        open={createDrawer === 'product'}
        subtitle="手工输入产品编码，创建后继续维护成本和价格体系"
        title="新增产品"
        layout="workspace"
        width="xl"
      >
        <div className="product-detail__maintenance-editor">
          <nav aria-label="产品维护类型" className="product-detail__catalog-nav ds-scrollarea">
            {productEditSections.map((section) => {
              const selected = productEditSection === section.key;
              return (
                <button
                  aria-label={section.label}
                  aria-pressed={selected}
                  className="product-detail__catalog-nav-item"
                  data-selected={selected || undefined}
                  key={section.key}
                  onClick={() => setProductEditSection(section.key)}
                  type="button"
                >
                  <span className="product-detail__catalog-nav-label">{section.label}</span>
                  <span className="product-detail__catalog-nav-meta">{section.key === 'profile' ? '必填' : '创建后维护'}</span>
                  <span className="product-detail__catalog-nav-hint">{section.hint}</span>
                </button>
              );
            })}
          </nav>
          <div className="product-detail__maintenance-workspace">
            {productEditSection === 'profile' ? (
              <section aria-label="基础资料编辑区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>基础资料</strong>
                    <span>产品编码可手工录入；目录字段支持选择已有项或直接键入新值。货品编号请在货品中心维护。</span>
                  </div>
                  <CatalogManagementButton onClick={() => openCatalogManager()} />
                </div>
                <div className="product-detail__compact-grid product-detail__compact-grid--editor">
                  <Field label="产品名称">
                    <input aria-label="产品名称" className="ds-input" value={newProductForm.productName} onChange={(event) => updateNewProductField('productName', event.target.value)} />
                  </Field>
                  <Field label="产品编码">
                    <input
                      aria-describedby={newProductCodeError ? 'new-product-code-error' : undefined}
                      aria-invalid={Boolean(newProductCodeError)}
                      aria-label="产品编码"
                      className="ds-input"
                      value={newProductForm.productCode}
                      onChange={(event) => updateNewProductField('productCode', event.target.value)}
                    />
                    {newProductCodeError ? (
                      <span className="product-detail__field-error" id="new-product-code-error" role="alert">
                        {newProductCodeError}
                      </span>
                    ) : null}
                    {suggestedNewProductCode && suggestedNewProductCode !== newProductForm.productCode ? (
                      <button
                        className="product-detail__code-suggestion"
                        onClick={() => updateNewProductField('productCode', suggestedNewProductCode)}
                        type="button"
                      >
                        建议编码：{suggestedNewProductCode}（点击填入）
                      </button>
                    ) : null}
                  </Field>
                  <Field label="品牌">
                    <Combobox ariaLabel="品牌" options={catalogComboboxOptions(catalogOptions.brands)} value={newProductForm.brandName} onChange={(value) => updateNewProductField('brandName', value)} />
                  </Field>
                  <Field label="分类">
                    <Combobox ariaLabel="分类" options={catalogComboboxOptions(catalogOptions.categories)} value={newProductForm.category} onChange={(value) => updateNewProductField('category', value)} />
                  </Field>
                  <Field label="规格">
                    <Combobox ariaLabel="规格" options={catalogComboboxOptions(catalogOptions.specifications)} value={newProductForm.specification} onChange={(value) => updateNewProductField('specification', value)} />
                  </Field>
                  <Field label="维护负责人">
                    <OwnerSelect includeEmpty options={catalogOptions.owners} value={newProductForm.productOwner} onChange={(value) => updateNewProductField('productOwner', value)} />
                  </Field>
                  <Field label="生命周期">
                    <Combobox ariaLabel="生命周期" options={catalogComboboxOptions(lifecycleStageOptions(catalogOptions, [newProductForm.lifecycleStage]))} value={newProductForm.lifecycleStage} onChange={(value) => updateNewProductField('lifecycleStage', value)} />
                  </Field>
                  <Field label="核算备注" className="product-detail__field--wide">
                    <textarea aria-label="核算备注" className="ds-input" value={newProductForm.productNote} onChange={(event) => updateNewProductField('productNote', event.target.value)} />
                  </Field>
                </div>
              </section>
            ) : null}
            {productEditSection === 'cost' ? (
              <section aria-label="成本版本编辑区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>成本版本</strong>
                    <span>创建产品资料后从详情维护成本版本。</span>
                  </div>
                  <span className="ds-chip">创建后维护</span>
                </div>
              </section>
            ) : null}
            {productEditSection === 'price' ? (
              <section aria-label="价格体系编辑区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>价格体系</strong>
                    <span>创建产品资料后从详情维护价格版本。</span>
                  </div>
                  <span className="ds-chip">创建后维护</span>
                </div>
              </section>
            ) : null}
            {productEditSection === 'margin' ? (
              <section aria-label="毛利预览区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>毛利预览</strong>
                    <span>创建产品并维护成本、价格后展示。</span>
                  </div>
                  <span className="ds-chip">派生值</span>
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'close', label: '关闭', onClick: () => setCreateDrawer(null) },
          { key: 'sku', label: '查看关联货品', onClick: () => setCreateDrawer('product-sku-list') },
          { key: 'edit', label: '编辑产品资料', onClick: () => openEditProductDrawer(selectedProductProfile, productEditSection), variant: 'primary' },
          {
            key: 'delete',
            label: '删除产品资料',
            onClick: () => {
              setProductDeleteTarget(selectedProductProfile);
              setCreateDrawer(null);
            },
            variant: 'danger'
          }
        ]}
        onClose={() => setCreateDrawer(null)}
        open={createDrawer === 'product-view'}
        subtitle={selectedProductProfile.productCode}
        title="产品资料详情"
        layout="workspace"
        width="xl"
      >
        <div className="product-detail__maintenance-editor product-detail__maintenance-editor--readonly">
          <nav aria-label="产品维护类型" className="product-detail__catalog-nav ds-scrollarea">
            {productViewSections.map((section) => {
              const selected = productEditSection === section.key;
              return (
                <button
                  aria-label={section.label}
                  aria-pressed={selected}
                  className="product-detail__catalog-nav-item"
                  data-selected={selected || undefined}
                  key={section.key}
                  onClick={() => setProductEditSection(section.key)}
                  type="button"
                >
                  <span className="product-detail__catalog-nav-label">{section.label}</span>
                  <span className="product-detail__catalog-nav-meta">{section.meta}</span>
                  <span className="product-detail__catalog-nav-hint">{section.hint}</span>
                </button>
              );
            })}
          </nav>
          <div className="product-detail__maintenance-workspace">
            {selectedProductHasMaintenanceIssues ? (
              <section aria-label="维护提示" className="product-detail__maintenance-banner">
                <span>待维护项</span>
                <strong>{selectedProductMaintenanceText}</strong>
              </section>
            ) : null}

            {productEditSection === 'profile' ? (
              <section aria-label="基础资料详情区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>基础资料</strong>
                    <span>产品编码创建后只读；目录字段来自参数管理，也保留录入值。</span>
                  </div>
                  <StatusBadge status={selectedProductProfile.lifecycleStage} size="sm" />
                </div>
                <div className="product-detail__compact-grid">
                  <Field label="产品编码">{selectedProductProfile.productCode}</Field>
                  <Field label="产品名称">{selectedProductProfile.productName}</Field>
                  <Field label="品牌">{selectedProductProfile.brandName}</Field>
                  <Field label="分类">{selectedProductProfile.category}</Field>
                  <Field label="规格">{selectedProductProfile.specification}</Field>
                  <Field label="维护负责人">{selectedProductProfile.productOwner}</Field>
                  <Field label="生命周期">
                    <StatusBadge status={selectedProductProfile.lifecycleStage} size="sm" />
                  </Field>
                  <Field label="产品备注">{selectedProductProfile.productNote || '—'}</Field>
                </div>
              </section>
            ) : null}

            {productEditSection === 'cost' ? (
              <section aria-label="成本版本详情区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>成本版本</strong>
                    <span>当前产品成本口径和明细成本。</span>
                  </div>
                  <span className="ds-chip">{typeof selectedProductRow?.cost === 'number' ? '已配置' : '待维护'}</span>
                </div>
                <div className="product-detail__compact-grid">
                  <Field label="生效日期">{selectedCostVersion?.effectiveFrom ?? '—'}</Field>
                  <Field label="测算成本">
                    <MoneyText sensitive={!canViewSensitive} value={costModelTotalFromVersion(selectedCostVersion)} />
                  </Field>
                  <Field label="原料成本">
                    <MoneyText sensitive={!canViewSensitive} value={snapshotNumber(selectedCostVersion, 'materialCost')} />
                  </Field>
                  <Field label="包材成本">
                    <MoneyText sensitive={!canViewSensitive} value={snapshotNumber(selectedCostVersion, 'packagingCost')} />
                  </Field>
                  <Field label="加工成本">
                    <MoneyText sensitive={!canViewSensitive} value={snapshotNumber(selectedCostVersion, 'processingCost')} />
                  </Field>
                  <Field label="损耗成本">
                    <MoneyText sensitive={!canViewSensitive} value={snapshotNumber(selectedCostVersion, 'lossCost')} />
                  </Field>
                  <Field label="变更原因">{selectedCostVersion?.changeReason ?? '—'}</Field>
                </div>
              </section>
            ) : null}

            {productEditSection === 'price' ? (
              <section aria-label="价格体系详情区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>价格体系</strong>
                    <span>当前生效价格口径，店铺报价继续读取该版本。</span>
                  </div>
                  <StatusBadge status={selectedProductPriceSystem} size="sm" />
                </div>
                <div className="product-detail__compact-grid">
                  <Field label="生效日期">{selectedPriceVersion?.effectiveFrom ?? '—'}</Field>
                  <Field label="建议零售价">
                    <MoneyText value={snapshotNumber(selectedPriceVersion, 'msrp')} />
                  </Field>
                  <Field label="标准售价">
                    <MoneyText value={snapshotNumber(selectedPriceVersion, 'standardPrice')} />
                  </Field>
                  <Field label="供货价">
                    <MoneyText value={snapshotNumber(selectedPriceVersion, 'channelGuidancePrice')} />
                  </Field>
                  <Field label="最低允许价">
                    <MoneyText sensitive={!canViewSensitive} value={snapshotNumber(selectedPriceVersion, 'floorPrice')} />
                  </Field>
                  <Field label="内部参考价">
                    <MoneyText sensitive={!canViewSensitive} value={snapshotNumber(selectedPriceVersion, 'internalReferencePrice')} />
                  </Field>
                  <Field label="变更原因">{selectedPriceVersion?.changeReason ?? '—'}</Field>
                </div>
              </section>
            ) : null}

            {productEditSection === 'margin' ? (
              <section aria-label="毛利预览区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>毛利预览</strong>
                    <span>按当前测算成本和标准售价计算。</span>
                  </div>
                  <span className="ds-chip">派生值</span>
                </div>
                <div className="product-detail__metric-grid">
                  <div className="product-detail__metric-tile">
                    <span className="product-detail__field-label">测算成本</span>
                    <MoneyText sensitive={!canViewSensitive} value={typeof selectedProductRow?.cost === 'number' ? selectedProductRow.cost : null} />
                  </div>
                  <div className="product-detail__metric-tile">
                    <span className="product-detail__field-label">标准售价</span>
                    <MoneyText value={typeof selectedProductRow?.standardPrice === 'number' ? selectedProductRow.standardPrice : null} />
                  </div>
                  <div className="product-detail__metric-tile">
                    <span className="product-detail__field-label">单位毛利</span>
                    <MoneyText sensitive={!canViewSensitive} value={typeof selectedProductRow?.grossProfit === 'number' ? selectedProductRow.grossProfit : null} />
                  </div>
                  <div className="product-detail__metric-tile">
                    <span className="product-detail__field-label">毛利率</span>
                    <PercentText sensitive={!canViewSensitive} value={typeof selectedProductRow?.grossProfitRate === 'number' ? selectedProductRow.grossProfitRate : null} />
                  </div>
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', onClick: () => setCreateDrawer(null) },
          { key: 'save', label: '保存产品', onClick: saveProductProfile, variant: 'primary' }
        ]}
        onClose={() => setCreateDrawer(null)}
        open={createDrawer === 'product-edit'}
        subtitle={selectedProductProfile.productCode}
        title="编辑产品资料"
        layout="workspace"
        width="xl"
      >
        <div className="product-detail__maintenance-editor">
          <nav aria-label="产品维护类型" className="product-detail__catalog-nav ds-scrollarea">
            {productEditSections.map((section) => {
              const selected = productEditSection === section.key;
              return (
                <button
                  aria-label={section.label}
                  aria-pressed={selected}
                  className="product-detail__catalog-nav-item"
                  data-selected={selected || undefined}
                  key={section.key}
                  onClick={() => setProductEditSection(section.key)}
                  type="button"
                >
                  <span className="product-detail__catalog-nav-label">{section.label}</span>
                  <span className="product-detail__catalog-nav-meta">{section.meta}</span>
                  <span className="product-detail__catalog-nav-hint">{section.hint}</span>
                </button>
              );
            })}
          </nav>
          <div className="product-detail__maintenance-workspace">
            {selectedProductHasMaintenanceIssues ? (
              <section aria-label="维护提示" className="product-detail__maintenance-banner">
                <span>待维护项</span>
                <strong>{selectedProductMaintenanceText}</strong>
              </section>
            ) : null}

            {productEditSection === 'profile' ? (
              <section aria-label="基础资料编辑区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>基础资料</strong>
                    <span>产品编码创建后只读；目录字段支持选择已有项或直接键入新值。</span>
                  </div>
                  <CatalogManagementButton onClick={() => openCatalogManager()} />
                </div>
                <div className="product-detail__compact-grid product-detail__compact-grid--editor">
                  <Field label="产品名称">
                    <input aria-label="产品名称" className="ds-input" disabled={!canEditProduct} value={productEditForm.productName} onChange={(event) => updateEditProductField('productName', event.target.value)} />
                  </Field>
                  <Field label="产品编码">
                    <input aria-label="产品编码" className="ds-input" readOnly value={productEditForm.productCode} onChange={(event) => updateEditProductField('productCode', event.target.value)} />
                  </Field>
                  <Field label="品牌">
                    <Combobox ariaLabel="品牌" disabled={!canEditProduct} options={catalogComboboxOptions(catalogOptions.brands)} value={productEditForm.brandName} onChange={(value) => updateEditProductField('brandName', value)} />
                  </Field>
                  <Field label="分类">
                    <Combobox ariaLabel="分类" disabled={!canEditProduct} options={catalogComboboxOptions(catalogOptions.categories)} value={productEditForm.category} onChange={(value) => updateEditProductField('category', value)} />
                  </Field>
                  <Field label="规格">
                    <Combobox ariaLabel="规格" disabled={!canEditProduct} options={catalogComboboxOptions(catalogOptions.specifications)} value={productEditForm.specification} onChange={(value) => updateEditProductField('specification', value)} />
                  </Field>
                  <Field label="维护负责人">
                    <OwnerSelect disabled={!canEditProduct} options={catalogOptions.owners} value={productEditForm.productOwner} onChange={(value) => updateEditProductField('productOwner', value)} />
                  </Field>
                  <Field label="生命周期">
                    <Combobox ariaLabel="生命周期" disabled={!canEditProduct} options={catalogComboboxOptions(lifecycleStageOptions(catalogOptions, [productEditForm.lifecycleStage]))} value={productEditForm.lifecycleStage} onChange={(value) => updateEditProductField('lifecycleStage', value)} />
                  </Field>
                  <Field label="产品备注" className="product-detail__field--wide">
                    <textarea aria-label="产品备注" className="ds-input" disabled={!canEditProduct} value={productEditForm.productNote} onChange={(event) => updateEditProductField('productNote', event.target.value)} />
                  </Field>
                </div>
              </section>
            ) : null}
            {productEditSection === 'cost' ? (
              <section aria-label="成本版本编辑区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>成本版本</strong>
                    <span>保存时会新增一条成本版本，保留历史测算和明细成本口径。</span>
                  </div>
                  <span className="ds-chip">{canManageCost ? '可编辑' : '只读'}</span>
                </div>
                <div className="product-detail__compact-grid product-detail__compact-grid--editor">
                  <Field label="生效日期">
                    <DatePicker ariaLabel="生效日期" disabled={!canManageCost} value={productFinancialForm.costEffectiveFrom} onValueChange={(value) => updateProductFinancialField('costEffectiveFrom', value)} />
                  </Field>
                  <Field label="测算成本">
                    <input aria-label="测算成本" className="ds-input" readOnly value={numberInputValue(costModelTotalFromForm(productFinancialForm) ?? parseFinancialNumber(productFinancialForm.estimatedBomCost))} />
                  </Field>
                  <Field label="原料成本">
                    <input aria-label="原料成本" className="ds-input" disabled={!canManageCost} inputMode="decimal" value={productFinancialForm.materialCost} onChange={(event) => updateProductFinancialField('materialCost', event.target.value)} />
                  </Field>
                  <Field label="包材成本">
                    <input aria-label="包材成本" className="ds-input" disabled={!canManageCost} inputMode="decimal" value={productFinancialForm.packagingCost} onChange={(event) => updateProductFinancialField('packagingCost', event.target.value)} />
                  </Field>
                  <Field label="加工成本">
                    <input aria-label="加工成本" className="ds-input" disabled={!canManageCost} inputMode="decimal" value={productFinancialForm.processingCost} onChange={(event) => updateProductFinancialField('processingCost', event.target.value)} />
                  </Field>
                  <Field label="损耗成本">
                    <input aria-label="损耗成本" className="ds-input" disabled={!canManageCost} inputMode="decimal" value={productFinancialForm.lossCost} onChange={(event) => updateProductFinancialField('lossCost', event.target.value)} />
                  </Field>
                  <Field label="变更原因" className="product-detail__field--wide">
                    <input aria-label="变更原因" className="ds-input" disabled={!canManageCost} value={productFinancialForm.costChangeReason} onChange={(event) => updateProductFinancialField('costChangeReason', event.target.value)} />
                  </Field>
                </div>
              </section>
            ) : null}
            {productEditSection === 'price' ? (
              <section aria-label="价格体系编辑区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>价格体系</strong>
                    <span>保存时会新增一条价格版本，店铺报价继续读取当前生效口径。</span>
                  </div>
                  <span className="ds-chip">{canManagePrice ? '可编辑' : '只读'}</span>
                </div>
                <div className="product-detail__compact-grid product-detail__compact-grid--editor">
                  <Field label="生效日期">
                    <DatePicker ariaLabel="生效日期" disabled={!canManagePrice} value={productFinancialForm.priceEffectiveFrom} onValueChange={(value) => updateProductFinancialField('priceEffectiveFrom', value)} />
                  </Field>
                  <Field label="建议零售价">
                    <input aria-label="建议零售价" className="ds-input" disabled={!canManagePrice} inputMode="decimal" value={productFinancialForm.msrp} onChange={(event) => updateProductFinancialField('msrp', event.target.value)} />
                  </Field>
                  <Field label="标准售价">
                    <input aria-label="标准售价" className="ds-input" disabled={!canManagePrice} inputMode="decimal" value={productFinancialForm.standardPrice} onChange={(event) => updateProductFinancialField('standardPrice', event.target.value)} />
                  </Field>
                  <Field label="供货价">
                    <input aria-label="供货价" className="ds-input" disabled={!canManagePrice} inputMode="decimal" value={productFinancialForm.channelGuidancePrice} onChange={(event) => updateProductFinancialField('channelGuidancePrice', event.target.value)} />
                  </Field>
                  <Field label="最低允许价">
                    <input aria-label="最低允许价" className="ds-input" disabled={!canManagePrice} inputMode="decimal" value={productFinancialForm.floorPrice} onChange={(event) => updateProductFinancialField('floorPrice', event.target.value)} />
                  </Field>
                  <Field label="内部参考价">
                    <input aria-label="内部参考价" className="ds-input" disabled={!canManagePrice} inputMode="decimal" value={productFinancialForm.internalReferencePrice} onChange={(event) => updateProductFinancialField('internalReferencePrice', event.target.value)} />
                  </Field>
                  <Field label="变更原因" className="product-detail__field--wide">
                    <input aria-label="变更原因" className="ds-input" disabled={!canManagePrice} value={productFinancialForm.priceChangeReason} onChange={(event) => updateProductFinancialField('priceChangeReason', event.target.value)} />
                  </Field>
                </div>
              </section>
            ) : null}
            {productEditSection === 'margin' ? (
              <section aria-label="毛利预览区" className="product-detail__maintenance-section">
                <div className="product-detail__catalog-editor-header">
                  <div>
                    <strong>毛利预览</strong>
                    <span>按当前编辑中的测算成本和标准售价实时计算，不单独写入产品资料。</span>
                  </div>
                  <span className="ds-chip">派生值</span>
                </div>
                <div className="product-detail__metric-grid">
                  <div className="product-detail__metric-tile">
                    <span className="product-detail__field-label">测算成本</span>
                    <MoneyText sensitive={!canViewSensitive} value={costModelTotalFromForm(productFinancialForm) ?? parseFinancialNumber(productFinancialForm.estimatedBomCost)} />
                  </div>
                  <div className="product-detail__metric-tile">
                    <span className="product-detail__field-label">标准售价</span>
                    <MoneyText value={parseFinancialNumber(productFinancialForm.standardPrice)} />
                  </div>
                  <div className="product-detail__metric-tile">
                    <span className="product-detail__field-label">单位毛利</span>
                    <MoneyText sensitive={!canViewSensitive} value={productEditMargin.grossProfit} />
                  </div>
                  <div className="product-detail__metric-tile">
                    <span className="product-detail__field-label">毛利率</span>
                    <PercentText sensitive={!canViewSensitive} value={productEditMargin.grossProfitRate} />
                  </div>
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </DetailDrawer>
      <DetailDrawer
        footerActions={[{ key: 'close', label: '关闭', disabled: catalogSaving || catalogDeleting, onClick: () => setCatalogDrawerOpen(false) }]}
        onClose={() => {
          if (!catalogSaving && !catalogDeleting) {
            setCatalogDrawerOpen(false);
          }
        }}
        open={catalogDrawerOpen}
        subtitle="新增或编辑后可立即在产品表单下拉中选择"
        title={catalogManagementButtonLabel}
        layout="workspace"
        width="xl"
      >
        <CatalogManagerContent
          catalogEditId={catalogEditId}
          catalogForm={catalogForm}
          catalogKind={catalogKind}
          catalogOptions={catalogOptions}
          onCancelEdit={() => {
            setCatalogEditId(null);
            setCatalogForm(emptyCatalogForm(catalogOptions, catalogForm.owner));
          }}
          onCatalogFormChange={setCatalogForm}
          onCatalogKindChange={changeCatalogKind}
          onDeleteOption={setCatalogDeleteTarget}
          onEditOption={editCatalogOption}
          onSave={() => void saveCatalogOption()}
          busy={catalogSaving || catalogDeleting}
        />
      </DetailDrawer>
      <ConfirmDialog
        cancelDisabled={catalogDeleting}
        confirmText="删除目录项"
        description={`删除后 ${catalogDeleteTarget?.name ?? ''} 将从当前目录下拉中移除。`}
        loading={catalogDeleting}
        onCancel={() => {
          if (!catalogDeleting) {
            setCatalogDeleteTarget(null);
          }
        }}
        onConfirm={() => {
          if (catalogDeleteTarget) {
            void deleteCatalogOption(catalogDeleteTarget);
          }
        }}
        open={Boolean(catalogDeleteTarget)}
        risk="danger"
        title="删除目录项"
      />
      <DetailDrawer
        footerActions={[
          { key: 'cancel', label: '取消', disabled: inlineSkuSaving, onClick: () => setCreateDrawer(null) },
          {
            key: 'save',
            label: createDrawer === 'sku-edit' ? '保存货品' : '新增货品',
            loading: inlineSkuSaving,
            loadingLabel: createDrawer === 'sku-edit' ? '正在保存货品' : '正在新增货品',
            onClick: createDrawer === 'sku-edit' ? saveInlineSku : addInlineSku,
            variant: 'primary'
          }
        ]}
        onClose={() => {
          if (!inlineSkuSaving) {
            setCreateDrawer(null);
          }
        }}
        open={createDrawer === 'sku-create' || createDrawer === 'sku-edit'}
        subtitle={createDrawer === 'sku-edit' ? String(selectedInlineSku?.salesUnitId ?? '') : selectedProductProfile.productName}
        title={createDrawer === 'sku-edit' ? '编辑货品' : '新增货品'}
        width="lg"
      >
        <div className="product-detail__write-grid">
          <label className="product-detail__write-field">
            <span>货品名称</span>
            <input className="ds-input" value={inlineSkuForm.name} onChange={(event) => setInlineSkuForm((form) => ({ ...form, name: event.target.value }))} />
          </label>
          <label className="product-detail__write-field">
            <span>货品编号</span>
            <input
              className="ds-input"
              readOnly
              value={createDrawer === 'sku-edit' ? String(selectedInlineSku?.salesUnitId ?? '') : `${selectedProductProfile.productCode}-${inlineSkuRows.length + 1}`}
            />
          </label>
          <SalesUnitComponentsEditor
            components={inlineSkuForm.components}
            products={productProfileRows}
            onChange={(components) => setInlineSkuForm((form) => ({ ...form, components }))}
          />
          <label className="product-detail__write-field">
            <span>维护负责人</span>
            <OwnerSelect options={skuManagerOptions} value={inlineSkuForm.owner} onChange={(value) => setInlineSkuForm((form) => ({ ...form, owner: value }))} />
          </label>
          <label className="product-detail__write-field">
            <span>销售状态</span>
            <Select
              ariaLabel="销售状态"
              onValueChange={(listingStatus) => {
                setInlineSkuSalesStatusDirty(true);
                setInlineSkuForm((form) => ({
                  ...form,
                  listingStatus,
                  status: salesUnitStatusFromListingStatus(listingStatus)
                }));
              }}
              options={[
                { label: '启用', value: '启用' },
                { label: '停用', value: '停用' }
              ]}
              value={inlineSkuForm.listingStatus}
            />
          </label>
        </div>
      </DetailDrawer>
      <ConfirmDialog
        cancelDisabled={productImporting}
        confirmText="确认导入"
        description={productImportConfirmationDescription(pendingProductImport)}
        loading={productImporting}
        onCancel={() => setPendingProductImport(null)}
        onConfirm={() => void confirmProductWorkbookImport()}
        open={Boolean(pendingProductImport)}
        risk="danger"
        title="确认导入产品资料"
      />
      <ConfirmDialog
        cancelDisabled={productDeleting}
        confirmText={productDeleteTarget?.status === '已归档' && productDeleteTarget.canHardDelete ? '彻底删除产品' : '归档产品'}
        description={
          productDeleteTarget?.status === '已归档' && productDeleteTarget.canHardDelete
            ? `确认彻底删除 ${String(productDeleteTarget.productName ?? '')}。仅已归档且无业务引用的产品允许执行此操作。`
            : `归档后 ${String(productDeleteTarget?.productName ?? '')} 会保留历史成本、价格和业务引用，不会物理删除。`
        }
        loading={productDeleting}
        onCancel={() => setProductDeleteTarget(null)}
        onConfirm={() => {
          if (productDeleteTarget) {
            void deleteProduct(productDeleteTarget);
          }
        }}
        open={Boolean(productDeleteTarget)}
        risk="danger"
        title={productDeleteTarget?.status === '已归档' && productDeleteTarget.canHardDelete ? '彻底删除产品' : '归档产品'}
      />
      <ConfirmDialog
        cancelDisabled={skuDeleting}
        confirmText={skuDeleteTarget?.status === '已归档' && Boolean(skuDeleteTarget.canHardDelete) ? '彻底删除货品' : '归档货品'}
        description={
          skuDeleteTarget?.status === '已归档' && Boolean(skuDeleteTarget.canHardDelete)
            ? `确认彻底删除 ${String(skuDeleteTarget.salesUnitId ?? '')}。仅已归档且无外部引用的货品允许执行此操作。`
            : `归档后 ${String(skuDeleteTarget?.salesUnitId ?? '')} 会继续保留历史引用，不会物理删除。`
        }
        loading={skuDeleting}
        onCancel={() => setSkuDeleteTarget(null)}
        onConfirm={() => {
          if (skuDeleteTarget) {
            void deleteInlineSku(skuDeleteTarget);
          }
        }}
        open={Boolean(skuDeleteTarget)}
        risk="danger"
        title={skuDeleteTarget?.status === '已归档' && Boolean(skuDeleteTarget.canHardDelete) ? '彻底删除货品' : '归档货品'}
      />
      {productActionMenu ? (
        <DropdownMenu
          anchorRef={productActionMenuAnchorRef}
          ariaLabel={`${productActionMenu.profile.productName} 操作选单`}
          className="product-detail__row-action-menu"
          closeOnViewportChange
          onOpenChange={(open) => {
            if (!open) {
              setProductActionMenu(null);
            }
          }}
          open
          placement="bottom-end"
        >
          <button role="menuitem" type="button" onClick={() => runProductActionMenuAction(openViewProductDrawer)}>
            查看产品资料
          </button>
          <button disabled={!canMaintainProduct} role="menuitem" type="button" onClick={() => runProductActionMenuAction(openEditProductDrawer)}>
            编辑产品资料
          </button>
          <button
            className="product-detail__row-action-menu-danger"
            disabled={!canEditProduct}
            role="menuitem"
            type="button"
            onClick={() => runProductActionMenuAction(setProductDeleteTarget)}
          >
            {productActionMenu.profile.status === '已归档' && productActionMenu.profile.canHardDelete ? '彻底删除产品资料' : '归档产品资料'}
          </button>
        </DropdownMenu>
      ) : null}
    </ProductListStateLayout>
  );
}

function OverviewTab({
  detail,
  canEditProduct,
  allProducts,
  relationDraftIds,
  relationCandidateId,
  relationMessage,
  relationSaving,
  onRelationCandidateChange,
  onAddRelation,
  onRemoveRelation,
  onSaveRelations
}: {
  detail: ProductDetail;
  canEditProduct: boolean;
  allProducts: ProductListRecord[];
  relationDraftIds: string[];
  relationCandidateId: string;
  relationMessage: string | null;
  relationSaving: boolean;
  onRelationCandidateChange: (productId: string) => void;
  onAddRelation: () => void;
  onRemoveRelation: (productId: string) => void;
  onSaveRelations: () => void;
}) {
  const relationRows = relationDraftIds.map((relatedProductId) => {
    const product = allProducts.find((item) => item.productId === relatedProductId);
    const savedRelation = detail.productRelations.find((item) => item.relatedProductId === relatedProductId);
    return {
      productId: relatedProductId,
      productCode: product?.productCode ?? savedRelation?.relatedProductCode ?? relatedProductId,
      productName: product?.productName ?? savedRelation?.relatedProductName ?? relatedProductId,
      specification: product?.specification ?? savedRelation?.relatedSpecification ?? ''
    };
  });
  const relationOptions = allProducts.filter((product) => product.productId !== detail.product.productId && !relationDraftIds.includes(product.productId));

  return (
    <div className="product-detail__panel">
      <PanelHeader description="产品资料继续支持成本、库存和历史记录；店铺和仓库统一以货品编号识别货品。" title="产品资料" />
      <div className="product-detail__grid">
        <Field label="产品 ID">{detail.product.productId}</Field>
        <Field label="产品编码">{detail.product.productCode}</Field>
        <Field label="品牌">{detail.product.brandName}</Field>
        <Field label="规格">{detail.product.specification}</Field>
        <Field label="分类">{detail.product.category}</Field>
        <Field label="单位">{detail.product.unit}</Field>
        <Field label="维护负责人">{detail.product.productOwner}</Field>
        <Field label="生命周期">
          <StatusBadge status={detail.product.lifecycleStage} size="sm" />
        </Field>
        <Field label="主状态">
          <StatusBadge status={detail.product.status} size="sm" />
        </Field>
        <Field label="是否可售">{boolStatus(detail.product.isSellable)}</Field>
        <Field label="库存管理">{boolStatus(detail.product.isStockManaged)}</Field>
        <Field label="成本必填">{boolStatus(detail.product.isCostRequired)}</Field>
        <Field label="核算备注">{detail.product.productNote || '—'}</Field>
      </div>

      <div className="product-detail__card">
        <h3>产品维护状态</h3>
        <div className="product-detail__lock-row">
          {detail.monthClose ? (
            <StatusBadge status={detail.monthClose.status} size="sm" />
          ) : (
            <StatusBadge label="未接入" status="停用" size="sm" />
          )}
          <span className="product-detail__subtle">
            {detail.monthClose?.reason ?? '当前还没有可显示的月结状态；系统会按实际状态决定是否允许维护。'}
          </span>
        </div>
      </div>

      <div className="product-detail__card">
        <div className="product-detail__panel-header">
          <div className="product-detail__panel-title">
            <h3>关联产品</h3>
          </div>
          {canEditProduct ? (
            <Button loading={relationSaving} loadingLabel="正在保存关联" onClick={onSaveRelations} variant="primary">
              保存关联
            </Button>
          ) : null}
        </div>
        {relationMessage ? <FeedbackNotice tone={productFeedbackTone(relationMessage)}>{relationMessage}</FeedbackNotice> : null}
        {relationRows.length > 0 ? (
          <div className="product-detail__relation-list">
            {relationRows.map((product) => (
              <div className="product-detail__relation-row" key={product.productId}>
                <div>
                  <strong>{product.productName}</strong>
                  <span className="product-detail__subtle">{[product.productCode, product.specification].filter(Boolean).join(' / ')}</span>
                </div>
                {canEditProduct ? (
                  <button className="ds-button" onClick={() => onRemoveRelation(product.productId)} type="button">
                    移除
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <span className="product-detail__subtle">暂无关联产品。</span>
        )}
        {canEditProduct ? (
          <div className="product-detail__write-grid">
            <label className="product-detail__write-field">
              <span>新增关联产品</span>
              <Select
                ariaLabel="新增关联产品"
                onValueChange={onRelationCandidateChange}
                options={relationOptions.map((product) => ({ label: `${product.productName} / ${product.specification}`, value: product.productId }))}
                placeholder={relationOptions.length > 0 ? '选择产品' : '暂无可选产品'}
                value={relationCandidateId}
              />
            </label>
            <div className="product-detail__write-actions">
              <button className="ds-button" disabled={!relationCandidateId} onClick={onAddRelation} type="button">
                添加关联
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function CostTab({
  detail,
  currentVersion,
  canManageVersions,
  canViewSensitive,
  onCreateVersion,
  onOpenVersion
}: {
  detail: ProductDetail;
  currentVersion: VersionNode | undefined;
  canManageVersions: boolean;
  canViewSensitive: boolean;
  onCreateVersion: () => void;
  onOpenVersion: (version: VersionNode) => void;
}) {
  if (!currentVersion) {
    return (
      <div className="product-detail__panel">
        <PanelHeader
          action={
            canManageVersions ? (
              <button className="ds-button ds-button--primary" onClick={onCreateVersion} type="button">
                新增成本版本
              </button>
            ) : null
          }
          description="成本版本创建后会保留历史记录，不静默覆盖。"
          title="产品测算成本历史"
        />
        <EmptyState description="先新增成本版本，才能查看成本快照和版本历史。" title="暂无成本版本" />
      </div>
    );
  }

  const previous = detail.costVersions[1];
  const diffRows = [
    {
      field: '单位测算成本',
      before: snapshotNumber(previous, 'estimatedBomCost'),
      after: snapshotNumber(currentVersion, 'estimatedBomCost'),
      reason: currentVersion.changeReason
    },
    {
      field: '包材成本',
      before: snapshotNumber(previous, 'packagingCost'),
      after: snapshotNumber(currentVersion, 'packagingCost'),
      reason: '包材供应商报价同步'
    }
  ];

  return (
    <div className="product-detail__split">
      <div className="product-detail__panel">
        <PanelHeader
          action={
            canManageVersions ? (
              <button className="ds-button ds-button--primary" onClick={onCreateVersion} type="button">
                新增成本版本
              </button>
            ) : null
          }
          description="当前版本置顶；历史版本只读，不静默覆盖。"
          title="产品测算成本历史"
        />
        <VersionTimeline comparable currentId={currentVersion.id} onSelect={onOpenVersion} versions={detail.costVersions} />
      </div>
      <div className="product-detail__panel">
        <PanelHeader description="导入销售记录会保留当时命中的成本版本与成本快照。" title="当前测算成本快照" />
        <div className="product-detail__grid">
          <Field label="单位测算成本">
            <MoneyText sensitive={!canViewSensitive} value={snapshotNumber(currentVersion, 'estimatedBomCost')} />
          </Field>
          <Field label="原料成本">
            <MoneyText sensitive={!canViewSensitive} value={snapshotNumber(currentVersion, 'materialCost')} />
          </Field>
          <Field label="包材成本">
            <MoneyText sensitive={!canViewSensitive} value={snapshotNumber(currentVersion, 'packagingCost')} />
          </Field>
          <Field label="命中销售记录">
            <QuantityText value={snapshotNumber(currentVersion, 'hitSalesCount')} unit="条" />
          </Field>
        </div>
        <ChangeDiffPanel onlyChanged rows={diffRows} valueType="money" />
      </div>
    </div>
  );
}

function PriceTab({
  detail,
  currentVersion,
  canManageVersions,
  canExport,
  canViewSensitive,
  onCreateVersion,
  onOpenVersion
}: {
  detail: ProductDetail;
  currentVersion: VersionNode | undefined;
  canManageVersions: boolean;
  canExport: boolean;
  canViewSensitive: boolean;
  onCreateVersion: () => void;
  onOpenVersion: (version: VersionNode) => void;
}) {
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [sort, setSort] = useState<SortState>({ field: 'label', direction: 'asc' });
  const [hideCostOnExport, setHideCostOnExport] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  if (!currentVersion) {
    return (
      <div className="product-detail__panel">
        <PanelHeader
          action={
            canManageVersions ? (
              <button className="ds-button ds-button--primary" onClick={onCreateVersion} type="button">
                新增价格版本
              </button>
            ) : null
          }
          description="价格版本创建后只影响后续报价和试算。"
          title="产品价格体系"
        />
        <EmptyState description="先新增价格版本，才能查看价格体系和版本历史。" title="暂无价格版本" />
      </div>
    );
  }

  const prices = [
    { key: 'msrp', label: '建议零售价（MSRP）', value: snapshotNumber(currentVersion, 'msrp') },
    { key: 'standardPrice', label: '标准售价', value: snapshotNumber(currentVersion, 'standardPrice') },
    { key: 'channelGuidancePrice', label: '供货价', value: snapshotNumber(currentVersion, 'channelGuidancePrice') },
    { key: 'floorPrice', label: '最低允许价', value: snapshotNumber(currentVersion, 'floorPrice') },
    { key: 'internalReferencePrice', label: '内部参考价', value: snapshotNumber(currentVersion, 'internalReferencePrice') }
  ];
  const priceSystemRows = [
    { id: 'cost', label: '测算成本', value: snapshotNumber(latestVersion(detail.costVersions), 'estimatedBomCost'), visibility: '可选隐藏', status: currentVersion.status },
    { id: 'standard', label: '标准售价', value: snapshotNumber(currentVersion, 'standardPrice'), visibility: '默认导出', status: currentVersion.status },
    { id: 'channel-guidance', label: '供货价', value: snapshotNumber(currentVersion, 'channelGuidancePrice'), visibility: '默认导出', status: currentVersion.status },
    { id: 'msrp', label: '建议零售价', value: snapshotNumber(currentVersion, 'msrp'), visibility: '默认导出', status: currentVersion.status },
    { id: 'floor', label: '最低允许价', value: snapshotNumber(currentVersion, 'floorPrice'), visibility: '默认导出', status: currentVersion.status }
  ] as ProductTableRow[];
  const visiblePriceSystemRows = priceSystemRows.filter((row) => {
    const keyword = String(filters.keyword ?? '').trim();
    const status = String(filters.status ?? '');
    const visibility = String(filters.visibility ?? '');
    return (
      (!hideCostOnExport || row.id !== 'cost') &&
      (!keyword || String(row.label).includes(keyword) || String(row.visibility).includes(keyword)) &&
      (!status || row.status === status) &&
      (!visibility || row.visibility === visibility)
    );
  });

  async function exportPriceSystem() {
    if (exporting) {
      return;
    }
    const operation = beginAppOperation('正在导出价格体系...', {
      dedupeKey: `product-price-export:${detail.product.productId}`
    });
    setExporting(true);
    const exportFields = [
      hideCostOnExport ? null : '测算成本',
      '标准售价',
      '供货价',
      '建议零售价',
      '最低允许价'
    ].filter(Boolean);
    try {
      const rows = [
        ['价格类型', '金额', '可见性', '状态'],
        ...visiblePriceSystemRows.map((row) => [row.label, row.value, row.visibility, row.status])
      ].map((row) => row.map(productDetailExportCell));
      await writeExcelFile(rows, {
        sheet: '价格体系',
        columns: [{ width: 24 }, { width: 16 }, { width: 16 }, { width: 14 }]
      }).toFile(`price_system_${detail.product.productCode}_${new Date().toISOString().slice(0, 10)}.xlsx`);
      const successMessage = `${detail.product.productName} 价格体系已导出：${exportFields.join('、')}`;
      setMessage(successMessage);
      operation.update({ message: successMessage, tone: 'success' });
    } catch (error) {
      const errorMessage = getApiErrorMessage(error, '价格体系导出失败，请稍后重试。');
      setMessage(errorMessage);
      operation.update({ message: errorMessage, tone: 'error' });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="product-detail__split">
      <div className="product-detail__panel">
        <PanelHeader
          action={
            canManageVersions ? (
              <button className="ds-button ds-button--primary" onClick={onCreateVersion} type="button">
                新增价格版本
              </button>
            ) : null
          }
          description="新价格只影响生效后的报价和试算，历史报价不重算。"
          title="产品价格体系"
        />
        <VersionTimeline currentId={currentVersion.id} onSelect={onOpenVersion} versions={detail.priceVersions} />
      </div>
      <div className="product-detail__panel">
        <PanelHeader description={currentVersion.changeReason} title="当前价格版本" />
        <div className="product-detail__price-grid">
          {prices.map((price) => (
            <div className="product-detail__metric-tile" key={price.key}>
              <span className="product-detail__field-label">{price.label}</span>
              <MoneyText sensitive={!canViewSensitive} value={price.value} />
            </div>
          ))}
        </div>
        <div className="product-detail__card">
          <div className="product-detail__panel-header">
            <div className="product-detail__panel-title">
              <div className="ds-heading-with-help">
                <h2>完整价格体系</h2>
                <InfoTooltip content="导出包含可查看的测算成本、标准售价、供货价、建议零售价和最低允许价。" label="完整价格体系说明" />
              </div>
            </div>
            <div className="product-detail__write-actions">
              {canExport ? (
                <>
                  <label className="product-detail__checkbox">
                    <input checked={hideCostOnExport} onChange={(event) => setHideCostOnExport(event.target.checked)} type="checkbox" />
                    <span>导出时隐藏测算成本</span>
                  </label>
                  <Button loading={exporting} loadingLabel="正在导出价格体系" onClick={() => void exportPriceSystem()}>
                    导出价格体系
                  </Button>
                </>
              ) : null}
            </div>
          </div>
          {message ? <FeedbackNotice tone={productFeedbackTone(message)}>{message}</FeedbackNotice> : null}
          <DataTable<ProductTableRow>
            columns={[
              { key: 'label', sortable: true, title: '价格项' },
              { key: 'value', sortable: true, title: '金额', type: 'money' },
              { key: 'visibility', sortable: true, title: '导出控制' },
              { key: 'status', sortable: true, title: '状态', type: 'status' }
            ]}
            density="compact"
            emptyState={{ title: '暂无价格项', description: '当前筛选条件下没有匹配的价格项。' }}
            filters={[
              {
                key: 'visibility',
                label: '导出控制',
                options: [
                  { label: '可选隐藏', value: '可选隐藏' },
                  { label: '默认导出', value: '默认导出' }
                ],
                type: 'select'
              },
              {
                key: 'status',
                label: '状态',
                options: Array.from(new Set(priceSystemRows.map((row) => String(row.status)))).map((status) => ({ label: status, value: status })),
                type: 'select'
              }
            ]}
            filterValue={filters}
            manualFiltering
            onFilterChange={setFilters}
            onSortChange={setSort}
            preferenceKey="product-detail.price-system"
            quickSearch
            rowKey="id"
            rowStatus={(row) => (row.status === '已生效' ? 'active' : 'pending')}
            rows={visiblePriceSystemRows}
            sort={sort}
            toolbar={{ densityToggle: true, export: { scope: 'product_price_system', permission: 'export.excel' } }}
          />
        </div>
      </div>
    </div>
  );
}

function SalesUnitsTab({
  rows,
  canView,
  canViewSensitive,
  onOpenSalesUnit
}: {
  rows: ProductTableRow[];
  canView: boolean;
  canViewSensitive: boolean;
  onOpenSalesUnit: (row: ProductTableRow) => void;
}) {
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [sort, setSort] = useState<SortState>({ field: 'salesUnitId', direction: 'asc' });
  if (!canView) {
    return <NoPermissionState description="当前账号无权查看该产品资料的关联货品。" requiredPermission="salesUnit.view" />;
  }
  const baseColumns: Column<ProductTableRow>[] = [
    { key: 'salesUnitId', sortable: true, title: '货品编号', width: 140 },
    { key: 'name', sortable: true, title: '货品名称', width: 220 },
    { key: 'owner', sortable: true, title: '维护负责人', width: 180 },
    { key: 'componentsSummary', sortable: true, title: '组成产品', width: 240 },
    { key: 'salesDisplayStatus', sortable: true, title: '销售状态', type: 'status', width: 132 }
  ];
  const operationsColumns: Column<ProductTableRow>[] = [
    { key: 'qty30d', sortable: true, title: '近 30 天销量', type: 'quantity', width: 120 },
    { key: 'netSales30d', sensitive: !canViewSensitive, sortable: true, title: '净销售额', type: 'money', width: 140 },
    { key: 'grossProfit30d', sensitive: !canViewSensitive, sortable: true, title: '产品毛利', type: 'money', width: 140 }
  ];
  const actionColumn: Column<ProductTableRow> = {
    key: 'action',
    reorderable: false,
    title: '操作',
    render: (row) => (
      <OperationButton
        kind="edit"
        onClick={(event) => {
          event.stopPropagation();
          onOpenSalesUnit(row);
        }}
      />
    ),
    width: 100
  };
  const columns = [...baseColumns, ...operationsColumns, actionColumn];
  const filterOptions = {
    salesDisplayStatuses: Array.from(new Set(rows.map((row) => String(row.salesDisplayStatus ?? '')).filter(Boolean))).map((value) => ({ label: value, value }))
  };
  const filteredRows = rows.filter((row) => {
    const keyword = String(filters.keyword ?? '').trim();
    const salesDisplayStatus = String(filters.salesDisplayStatus ?? '');
    const haystack = [row.salesUnitId, row.name, row.owner, row.componentsSummary].join(' ');
    return (
      (!keyword || haystack.includes(keyword)) &&
      (!salesDisplayStatus || row.salesDisplayStatus === salesDisplayStatus)
    );
  });

  return (
    <div className="product-detail__panel">
      <PanelHeader description="所有店铺和仓库都使用同一货品编号；组合关系按组成产品版本化。" title="关联货品" />
      <DataTable
        columns={columns}
        density="standard"
        emptyState={{ title: '暂无关联货品', description: '当前筛选下没有匹配的货品。' }}
        filters={[
          { key: 'salesDisplayStatus', label: '销售状态', options: filterOptions.salesDisplayStatuses, type: 'select' }
        ]}
        filterValue={filters}
        frozenLeft={1}
        frozenRight={1}
        manualFiltering
        onFilterChange={setFilters}
        onSortChange={setSort}
        onRowClick={onOpenSalesUnit}
        preferenceKey="product-detail.sales-units"
        quickSearch
        rowKey="salesUnitId"
        rowStatus={salesUnitRowStatus}
        rows={filteredRows}
        sort={sort}
        toolbar={{ columnToggle: true, densityToggle: true, export: { scope: 'product_sales_units', permission: 'export.excel' } }}
      />
    </div>
  );
}

function InventoryTab({ canView, rows }: { canView: boolean; rows: ProductInventoryByWarehouseRecord[] }) {
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [sort, setSort] = useState<SortState>({ field: 'warehouseName', direction: 'asc' });
  const showValueColumns = rows.some((row) => 'currentCost' in row || 'remainingValue' in row);
  const columns: Column<ProductInventoryByWarehouseRecord>[] = [
    { key: 'warehouseName', sortable: true, title: '仓库', width: 160 },
    { key: 'cutoffDate', sortable: true, title: '快照日期', type: 'date', width: 120 },
    { key: 'productCode', sortable: true, title: '产品编码', width: 140 },
    { key: 'productName', sortable: true, title: '货品名称', width: 180 },
    { key: 'pieceQuantity', sortable: true, title: '散件数', type: 'quantity', width: 120 },
    { key: 'boxQuantity', sortable: true, title: '箱数', type: 'quantity', width: 120 },
    { key: 'expiryDate', sortable: true, title: '有效期', type: 'date', width: 120 },
    ...(showValueColumns
      ? ([
          { key: 'currentCost', sortable: true, title: '当前成本', type: 'money', width: 120 },
          { key: 'remainingValue', sortable: true, title: '剩余货值', type: 'money', width: 120 }
        ] as Column<ProductInventoryByWarehouseRecord>[])
      : []),
    { key: 'status', sortable: true, title: '状态', type: 'status', width: 120 }
  ];

  const filteredRows = rows.filter((row) => {
    const keyword = String(filters.keyword ?? '').trim();
    const warehouse = String(filters.warehouse ?? '');
    const status = String(filters.status ?? '');
    const haystack = [row.warehouseId, row.warehouseName, row.status].join(' ');
    return (
      (!keyword || haystack.includes(keyword)) &&
      (!warehouse || row.warehouseId === warehouse) &&
      (!status || row.status === status)
    );
  });

  if (!canView) {
    return <NoPermissionState description="当前账号无权查看该产品的分仓库存。" requiredPermission="inventory.view" />;
  }

  if (rows.length === 0) {
    return (
      <div className="product-detail__panel">
        <PanelHeader description="按最新仓库快照展示；当前产品没有库存记录。" title="分仓库存" />
        <EmptyState description="该产品暂无分仓库存。" title="暂无库存数据" />
      </div>
    );
  }

  return (
    <div className="product-detail__panel">
      <PanelHeader description="按最新仓库快照展示；成本和货值仅对有权限的角色显示。" title="分仓库存" />
      <DataTable
        columns={columns}
        density="compact"
        emptyState={{ title: '暂无库存数据', description: '该产品暂无分仓库存。' }}
        filters={[
          {
            key: 'warehouse',
            field: 'warehouseName',
            label: '仓库',
            options: rows.map((row) => ({ label: String(row.warehouseName), value: String(row.warehouseId) })),
            type: 'select'
          },
          {
            key: 'status',
            label: '状态',
            options: Array.from(new Set(rows.map((row) => String(row.status ?? '')).filter(Boolean))).map((value) => ({ label: value, value })),
            type: 'select'
          }
        ]}
        filterValue={filters}
        manualFiltering
        onFilterChange={setFilters}
        onSortChange={setSort}
        preferenceKey="product-detail.inventory"
        quickSearch
        rowKey="warehouseId"
        rowStatus={(row) => (row.status === '库存预警' ? 'warning' : row.status === '已下架' ? 'archived' : 'active')}
        rows={filteredRows}
        sort={sort}
        toolbar={{ densityToggle: true, export: { scope: 'product_inventory', permission: 'export.excel' } }}
      />
    </div>
  );
}

function SalesTrendChart({ points }: { points: ProductSalesTrendPoint[] }) {
  const maxQuantity = Math.max(...points.map((point) => point.quantity), 1);

  if (points.length === 0) {
    return <EmptyState description="该产品近期暂无销售趋势点。" title="暂无销售趋势" />;
  }

  return (
    <div className="product-detail__chart" aria-label="销售趋势占位图">
      {points.map((point) => (
        <div className="product-detail__trend-point" key={point.month}>
          <div className="product-detail__trend-bar" style={{ height: `${Math.max(8, (point.quantity / maxQuantity) * 100)}%` }} />
          <div className="product-detail__trend-label">
            <strong>{point.month}</strong>
            <QuantityText value={point.quantity} unit="件" />
            <MoneyText abbreviate value={point.netSales} />
          </div>
        </div>
      ))}
    </div>
  );
}

function SalesTrendTab({ detail, canViewSensitive }: { detail: ProductDetail; canViewSensitive: boolean }) {
  const [filters, setFilters] = useState<Record<string, unknown>>({ channel: 'all', range: 'last-6-months' });
  if (!detail.salesTrend || !detail.profitSteps) {
    return <EmptyState description="当前还没有可展示的产品销售趋势和利润拆解数据。" title="暂无销售趋势" />;
  }
  return (
    <div className="product-detail__panel">
      <PanelHeader description="按月查看销售与利润变化。" title="销售趋势与利润" />
      <FilterBar
        filters={[
          {
            key: 'range',
            label: '时间范围',
            options: [
              { label: '近 6 个月', value: 'last-6-months' },
              { label: '近 12 个月', value: 'last-12-months' }
            ],
            type: 'select'
          },
          {
            key: 'channel',
            label: '平台',
            options: [
              { label: '全部平台', value: 'all' },
              { label: '天猫', value: 'tmall' },
              { label: '抖音', value: 'douyin' }
            ],
            type: 'select'
          }
        ]}
        onChange={setFilters}
        value={filters}
      />
      <SalesTrendChart points={detail.salesTrend} />
      <ProfitWaterfall mode="amount" sensitive={!canViewSensitive} steps={detail.profitSteps} />
    </div>
  );
}

function AuditTab({ detail }: { detail: ProductDetail }) {
  if (!detail.auditLog) {
    return <EmptyState description="当前还没有可查看的产品操作记录。" title="暂无操作记录" />;
  }
  return (
    <div className="product-detail__panel">
      <PanelHeader description="关键产品资料、成本、价格和导出操作会保留记录，便于追溯。" title="操作记录" />
      <AuditLogTimeline entries={detail.auditLog} />
    </div>
  );
}

function VersionDrawerContent({ version, canViewSensitive }: { version: VersionNode; canViewSensitive: boolean }) {
  const snapshotEntries = Object.entries(version.snapshot ?? {}).filter(([key]) => key !== 'teamCost');
  return (
    <div className="product-detail__drawer-grid">
      <div className="product-detail__grid">
        <Field label="版本号">{version.versionNo}</Field>
        <Field label="生效区间">
          <DateText range={[version.effectiveFrom, version.effectiveTo]} />
        </Field>
        <Field label="创建人">{version.createdBy ?? '—'}</Field>
        <Field label="确认人">{version.approvedBy ?? '—'}</Field>
        <Field label="创建时间">
          <DateText format="datetime" value={version.createdAt ?? null} />
        </Field>
        <Field label="变更原因">{version.changeReason ?? '—'}</Field>
      </div>
      <div className="product-detail__card">
        <h3>快照字段</h3>
        <div className="product-detail__grid">
          {snapshotEntries.map(([key, value]) => (
            <Field key={key} label={snapshotLabel(key)}>
              {typeof value === 'number' ? <MoneyText sensitive={!canViewSensitive && key.toLowerCase().includes('cost')} value={value} /> : String(value)}
            </Field>
          ))}
        </div>
      </div>
    </div>
  );
}

function SalesUnitDrawerContent({
  row,
  products,
  canEdit,
  canViewSensitive,
  onSaved
}: {
  row: ProductTableRow;
  products: SalesUnitProductOption[];
  canEdit: boolean;
  canViewSensitive: boolean;
  onSaved: (salesUnitId: string) => void;
}) {
  const initialSalesStatus = salesUnitFormStatusState(row.listingStatus, row.status, '启用');
  const [form, setForm] = useState({
    name: String(row.name ?? ''),
    components: salesUnitComponentsFromRow(row, products),
    owner: String(row.owner ?? ''),
    listingStatus: initialSalesStatus.listingStatus,
    status: initialSalesStatus.status
  });
  const [catalogOptions, setCatalogOptions] = useState<ProductCatalogDictionaries>(() => cloneCatalogOptions());
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [salesStatusDirty, setSalesStatusDirty] = useState(false);
  const drawerOwnerOptions = useMemo(() => skuOwnerOptions(catalogOptions), [catalogOptions]);

  useEffect(() => {
    const salesStatus = salesUnitFormStatusState(row.listingStatus, row.status, '启用');
    setForm({
      name: String(row.name ?? ''),
      components: salesUnitComponentsFromRow(row, products),
      owner: String(row.owner ?? ''),
      listingStatus: salesStatus.listingStatus,
      status: salesStatus.status
    });
    setSalesStatusDirty(false);
    setMessage(null);
  }, [products, row]);

  useEffect(() => {
    void listProductCatalogOptions().then((response) => setCatalogOptions(response.data));
  }, []);

  function updateField(field: 'name' | 'owner' | 'listingStatus' | 'status', value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setMessage(null);
  }

  async function saveSalesUnit() {
    const salesUnitId = String(row.salesUnitId);
    setSaving(true);
    setMessage('正在保存货品...');
    try {
      const components = selectedSalesUnitComponents(form.components, products);
      const componentRequiredMessage = salesUnitComponentsRequiredMessage(form.components, products);
      if (componentRequiredMessage) {
        setMessage(componentRequiredMessage);
        return;
      }
      await updateSalesUnit(salesUnitId, {
        ...salesUnitFormInput(form, drawerOwnerOptions, { includeSalesStatus: salesStatusDirty }),
        components
      });
      setMessage(`${salesUnitId} 的货品内容已保存`);
      onSaved(salesUnitId);
    } catch {
      setMessage('保存货品失败，请检查登录状态和权限。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="product-detail__drawer-grid">
      <div className="product-detail__card">
        <div className="product-detail__panel-header">
          <div className="product-detail__panel-title">
            <div className="ds-heading-with-help">
              <h2>编辑货品资料</h2>
              <InfoTooltip content="货品编号是店铺销售与仓库匹配的统一入口，可在这里维护名称、组成产品和销售状态。" label="编辑货品资料说明" />
            </div>
          </div>
          {canEdit ? (
            <Button loading={saving} loadingLabel="正在保存货品" onClick={() => void saveSalesUnit()} variant="primary">
              保存货品
            </Button>
          ) : null}
        </div>
        {message ? <FeedbackNotice tone={productFeedbackTone(message)}>{message}</FeedbackNotice> : null}
        <div className="product-detail__write-grid">
          <label className="product-detail__write-field">
            <span>货品名称</span>
            <input className="ds-input" value={form.name} onChange={(event) => updateField('name', event.target.value)} />
          </label>
          <label className="product-detail__write-field">
            <span>货品编号</span>
            <input className="ds-input" readOnly value={String(row.salesUnitId)} />
          </label>
          <SalesUnitComponentsEditor
            components={form.components}
            products={products}
            onChange={(components) => {
              setForm((current) => ({ ...current, components }));
              setMessage(null);
            }}
          />
          <label className="product-detail__write-field">
            <span>维护负责人</span>
            <OwnerSelect disabled={!canEdit} options={drawerOwnerOptions} value={form.owner} onChange={(value) => updateField('owner', value)} />
          </label>
          <label className="product-detail__write-field">
            <span>销售状态</span>
            <Select
              ariaLabel="销售状态"
              disabled={!canEdit}
              onValueChange={(listingStatus) => {
                setSalesStatusDirty(true);
                setForm((current) => ({
                  ...current,
                  listingStatus,
                  status: salesUnitStatusFromListingStatus(listingStatus)
                }));
                setMessage(null);
              }}
              options={[
                { label: '启用', value: '启用' },
                { label: '停用', value: '停用' }
              ]}
              value={form.listingStatus}
            />
          </label>
        </div>
      </div>
      <div className="product-detail__grid">
        <Field label="近 30 天销量">
          <QuantityText value={typeof row.qty30d === 'number' ? row.qty30d : null} unit="件" />
        </Field>
        <Field label="净销售额">
          <MoneyText sensitive={!canViewSensitive} value={typeof row.netSales30d === 'number' ? row.netSales30d : null} />
        </Field>
        <Field label="产品毛利">
          <MoneyText sensitive={!canViewSensitive} value={typeof row.grossProfit30d === 'number' ? row.grossProfit30d : null} />
        </Field>
      </div>
    </div>
  );
}

function ProductDrawer({
  drawer,
  products,
  canEditSalesUnit,
  canViewSensitive,
  onClose,
  onSalesUnitSaved
}: {
  drawer: DrawerState;
  products: SalesUnitProductOption[];
  canEditSalesUnit: boolean;
  canViewSensitive: boolean;
  onClose: () => void;
  onSalesUnitSaved: (salesUnitId: string) => void;
}) {
  if (!drawer) {
    return null;
  }

  if (drawer.type === 'sales-unit') {
    return (
      <DetailDrawer
        onClose={onClose}
        open
        status={salesUnitDisplayStatus(drawer.row)}
        subtitle={String(drawer.row.salesUnitId)}
        title={String(drawer.row.name)}
        width="md"
      >
        <SalesUnitDrawerContent canEdit={canEditSalesUnit} canViewSensitive={canViewSensitive} products={products} row={drawer.row} onSaved={onSalesUnitSaved} />
      </DetailDrawer>
    );
  }

  return (
    <DetailDrawer
      onClose={onClose}
      open
      status={String(drawer.version.status)}
      subtitle={drawer.version.id}
      title={`${drawer.type === 'cost' ? '成本版本' : '价格版本'} ${drawer.version.versionNo}`}
      width="lg"
    >
      <VersionDrawerContent canViewSensitive={canViewSensitive} version={drawer.version} />
    </DetailDrawer>
  );
}

type ProductDetailExportCell = string | number | boolean | Date | null;

function productDetailExportCell(value: unknown): ProductDetailExportCell {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) {
    return value;
  }
  return JSON.stringify(value);
}

async function exportProductDetailWorkbook(detail: ProductDetail, canViewSensitive: boolean) {
  const product = detail.product;
  const workbook = [
    {
      sheet: '产品资料',
      data: [
        ['字段', '值'],
        ['产品 ID', product.productId],
        ['产品编码', product.productCode],
        ['产品名称', product.productName],
        ['品牌', product.brandName],
        ['分类', product.category],
        ['规格', product.specification],
        ['单位', product.unit],
        ['生命周期', product.lifecycleStage],
        ['维护负责人', product.productOwner],
        ['状态', product.status],
        ['产品备注', product.productNote]
      ].map((row) => row.map(productDetailExportCell))
    },
    {
      sheet: '分仓库存',
      data: [
        ['仓库', '快照日期', '产品编码', '产品名称', '散件数', '箱数', '有效期', ...(canViewSensitive ? ['当前成本', '剩余货值'] : []), '状态'],
        ...detail.inventoryByWarehouse.map((row) => [
          row.warehouseName,
          row.cutoffDate,
          row.productCode,
          row.productName,
          row.pieceQuantity,
          row.boxQuantity,
          row.expiryDate,
          ...(canViewSensitive ? [row.currentCost, row.remainingValue] : []),
          row.status
        ])
      ].map((row) => row.map(productDetailExportCell))
    }
  ];

  await writeExcelFile(workbook).toFile(`product_${product.productCode}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function ProductDetailPage({ productId }: { productId: string }) {
  const canViewPage = usePermission('product.view');
  const canViewSensitive = hasAnyPermission(['product.field.view', 'cost.field.view', 'price.field.view']);
  const canEditProduct = usePermission('product.edit');
  const canManageCost = usePermission('cost.edit');
  const canManagePrice = usePermission('price.edit');
  const canManageSalesUnit = usePermission('salesUnit.edit');
  const canViewSalesUnits = usePermission('salesUnit.view');
  const canManageLifecycle = canEditProduct;
  const canViewInventory = usePermission('inventory.view');
  const canExport = usePermission('export.excel');
  const [activeTab, setActiveTabState] = useState<ProductTabKey>(initialTab);
  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [maintenanceRequest, setMaintenanceRequest] = useState<ProductMaintenanceRequest>(null);
  const nextMaintenanceRequestIdRef = useRef(0);
  const [pageMessage, setPageMessage] = useState<string | null>(null);
  const [pageExporting, setPageExporting] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [allProducts, setAllProducts] = useState<ProductListRecord[]>([]);
  const [relationDraftIds, setRelationDraftIds] = useState<string[]>([]);
  const [relationCandidateId, setRelationCandidateId] = useState('');
  const [relationMessage, setRelationMessage] = useState<string | null>(null);
  const [relationSaving, setRelationSaving] = useState(false);
  const [resource, setResource] = useState<{ detail: ProductDetail | null; loading: boolean; error: string | null }>(() => ({
    detail: null,
    loading: true,
    error: null
  }));

  useEffect(() => {
    let active = true;
    setResource((value) => ({ ...value, loading: true, error: null }));
    Promise.all([getProduct(productId), listProducts()])
      .then(([productResponse, productsResponse]) => {
        if (!active) {
          return;
        }
        const detail = productResponse.data
          ? withProductDetailDefaults({
              ...productResponse.data,
              relatedSalesUnits: (productResponse.data.relatedSalesUnits ?? []).map(normalizeSalesUnitDisplayRow)
          })
          : null;
        setAllProducts(productsResponse.data);
        setRelationDraftIds(detail?.productRelations.map((relation) => relation.relatedProductId) ?? []);
        setRelationCandidateId('');
        setRelationMessage(null);
        setResource({
          detail,
          loading: false,
          error: null
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setResource({
          detail: null,
          loading: false,
          error: getApiErrorMessage(error, '产品详情加载失败，请稍后重试。')
        });
      });

    return () => {
      active = false;
    };
  }, [canViewSalesUnits, productId, reloadToken]);

  const clearHandledMaintenanceRequest = useCallback((requestId: number) => {
    setMaintenanceRequest((current) => (current?.id === requestId ? null : current));
  }, []);

  const statePage = ProductStatePage({ productId });
  if (statePage) {
    return statePage;
  }

  if (!canViewPage) {
    return (
      <ProductDetailStateLayout productId={productId}>
        <NoPermissionState requiredPermission="product.view" />
      </ProductDetailStateLayout>
    );
  }

  if (resource.loading) {
    return (
      <ProductDetailStateLayout productId={productId}>
        <LoadingState
          description="正在读取产品资料、版本记录和销售表现。"
          label="产品资料详情加载中"
          skeleton={{ rows: 8, variant: 'table' }}
        />
      </ProductDetailStateLayout>
    );
  }

  if (resource.error) {
    return (
      <ProductDetailStateLayout productId={productId}>
        <ErrorState description={resource.error} errorCode="PRODUCT_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} />
      </ProductDetailStateLayout>
    );
  }

  const detail = resource.detail;
  if (!detail) {
    return (
      <ProductDetailStateLayout productId={productId}>
        <EmptyState description="当前产品 ID 没有可展示的产品明细" title="暂无产品明细" />
      </ProductDetailStateLayout>
    );
  }

  const currentCostVersion = latestVersion(detail.costVersions);
  const currentPriceVersion = latestVersion(detail.priceVersions);
  const tabs = productTabs.map((tab) => {
    if (tab.key === 'cost') {
      return { ...tab, count: detail.costVersions.length };
    }
    if (tab.key === 'sales-units') {
      return canViewSalesUnits ? { ...tab, count: detail.relatedSalesUnits.length } : tab;
    }
    if (tab.key === 'inventory') {
      return canViewInventory ? { ...tab, count: detail.inventoryByWarehouse.length } : tab;
    }
    return tab;
  });

  function setActiveTab(tab: ProductTabKey) {
    setActiveTabState(tab);
    setUrlTab(tab);
  }

  function requestMaintenance(type: ProductMaintenanceAction, message?: string) {
    setDrawer(null);
    setPageMessage(message ?? null);
    nextMaintenanceRequestIdRef.current += 1;
    setMaintenanceRequest({ id: nextMaintenanceRequestIdRef.current, type });
  }

  function addRelationDraft() {
    if (!relationCandidateId || relationDraftIds.includes(relationCandidateId) || relationCandidateId === productId) {
      return;
    }
    setRelationDraftIds((current) => [...current, relationCandidateId]);
    setRelationCandidateId('');
    setRelationMessage(null);
  }

  function removeRelationDraft(relatedProductId: string) {
    setRelationDraftIds((current) => current.filter((value) => value !== relatedProductId));
    setRelationMessage(null);
  }

  async function saveProductRelations() {
    if (relationSaving) {
      return;
    }
    const operation = beginAppOperation('正在保存关联产品...', { dedupeKey: `product-relations:${productId}` });
    setRelationSaving(true);
    setRelationMessage('正在保存关联产品...');
    try {
      const response = await replaceProductRelations(productId, relationDraftIds);
      setRelationDraftIds(response.data.map((relation) => relation.relatedProductId));
      setRelationCandidateId('');
      setRelationMessage('关联产品已保存');
      operation.update({ message: '关联产品已保存', tone: 'success' });
      setReloadToken((value) => value + 1);
    } catch (error) {
      const message = getApiErrorMessage(error, '关联产品保存失败，请检查登录状态和权限。');
      setRelationMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setRelationSaving(false);
    }
  }

  function navigateToProductList() {
    window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/products' } }));
  }

  async function exportProductWorkbook(productDetail: ProductDetail) {
    if (pageExporting) {
      return;
    }
    const operation = beginAppOperation('正在导出产品资料...', {
      dedupeKey: `product-detail-export:${productDetail.product.productId}`
    });
    setPageExporting(true);
    try {
      await exportProductDetailWorkbook(productDetail, canViewSensitive);
      const message = `${productDetail.product.productName} 产品资料已导出。`;
      setPageMessage(message);
      operation.update({ message, tone: 'success' });
    } catch (error) {
      const message = getApiErrorMessage(error, '产品资料导出失败，请稍后重试。');
      setPageMessage(message);
      operation.update({ message, tone: 'error' });
    } finally {
      setPageExporting(false);
    }
  }

  const primaryAction = {
    key: 'edit',
    label: '编辑资料',
    disabled: !canEditProduct,
    disabledReason: !canEditProduct ? writePermissionDisabledReason : undefined,
    onClick: () => requestMaintenance('product'),
    variant: 'primary' as const
  };

  const secondaryActions = [
    {
      key: 'back-to-products',
      label: '返回产品资料',
      onClick: navigateToProductList
    },
    {
      key: 'lifecycle',
      label: '生命周期变更',
      disabled: !canManageLifecycle,
      disabledReason: !canManageLifecycle ? writePermissionDisabledReason : undefined,
      onClick: () => requestMaintenance('product', '生命周期可在产品资料窗口中调整。')
    },
    {
      key: 'export',
      label: '导出',
      disabled: !canExport,
      disabledReason: !canExport ? writePermissionDisabledReason : undefined,
      loading: pageExporting,
      loadingLabel: '正在导出产品资料',
      onClick: () => void exportProductWorkbook(detail)
    }
  ];

  const titleMeta = (
    <InfoTooltip
      content={detail.monthClose?.reason ?? '当前还没有可显示的月结状态；系统会按实际状态决定是否允许维护。'}
      label="产品维护状态说明"
    />
  );

  let content: React.ReactNode = (
    <>
      <OverviewTab
        allProducts={allProducts}
        canEditProduct={canEditProduct}
        detail={detail}
        relationCandidateId={relationCandidateId}
        relationDraftIds={relationDraftIds}
        relationMessage={relationMessage}
        relationSaving={relationSaving}
        onAddRelation={addRelationDraft}
        onRelationCandidateChange={setRelationCandidateId}
        onRemoveRelation={removeRelationDraft}
        onSaveRelations={() => void saveProductRelations()}
      />
    </>
  );
  if (activeTab === 'cost') {
    content = (
      <CostTab
        canManageVersions={canManageCost}
        canViewSensitive={canViewSensitive}
        currentVersion={currentCostVersion}
        detail={detail}
        onCreateVersion={() => requestMaintenance('cost')}
        onOpenVersion={(version) => setDrawer({ type: 'cost', version })}
      />
    );
  } else if (activeTab === 'price') {
    content = (
      <PriceTab
        canExport={canExport}
        canManageVersions={canManagePrice}
        canViewSensitive={canViewSensitive}
        currentVersion={currentPriceVersion}
        detail={detail}
        onCreateVersion={() => requestMaintenance('price')}
        onOpenVersion={(version) => setDrawer({ type: 'price', version })}
      />
    );
  } else if (activeTab === 'sales-units') {
    content = (
      <SalesUnitsTab
        canView={canViewSalesUnits}
        canViewSensitive={canViewSensitive}
        onOpenSalesUnit={(row) => setDrawer({ row, type: 'sales-unit' })}
        rows={detail.relatedSalesUnits}
      />
    );
  } else if (activeTab === 'inventory') {
    content = <InventoryTab canView={canViewInventory} rows={detail.inventoryByWarehouse} />;
  } else if (activeTab === 'sales-trend') {
    content = <SalesTrendTab canViewSensitive={canViewSensitive} detail={detail} />;
  } else if (activeTab === 'audit-log') {
    content = <AuditTab detail={detail} />;
  }

  return (
    <ProductShell>
      <div className="product-detail">
        <PageHeader
          code={detail.product.productCode}
          meta={titleMeta}
          primaryAction={primaryAction}
          secondaryActions={secondaryActions}
          status={detail.product.lifecycleStage}
          tabs={{ active: activeTab, items: tabs, onChange: (tab) => setActiveTab(tab as ProductTabKey), syncUrl: true }}
          title={detail.product.productName}
        />
        {pageMessage ? <FeedbackNotice tone={productFeedbackTone(pageMessage)}>{pageMessage}</FeedbackNotice> : null}
        {activeTab === 'overview' ? (
          <ProductKpis
            canViewInventory={canViewInventory}
            canViewSensitive={canViewSensitive}
            detail={detail}
            setActiveTab={setActiveTab}
          />
        ) : null}
        <ProductWritePanel
          canEditProduct={canEditProduct}
          canManageCost={canManageCost}
          canManagePrice={canManagePrice}
          canManageSalesUnit={canManageSalesUnit}
          detail={detail}
          products={allProducts}
          renderPanel={activeTab === 'overview'}
          requestedAction={maintenanceRequest}
          onRequestedActionHandled={clearHandledMaintenanceRequest}
          onSaved={() => setReloadToken((value) => value + 1)}
        />
        {content}
      </div>
      <ProductDrawer
        canEditSalesUnit={canManageSalesUnit}
        canViewSensitive={canViewSensitive}
        drawer={drawer}
        products={allProducts}
        onClose={() => setDrawer(null)}
        onSalesUnitSaved={(salesUnitId) => {
          setDrawer(null);
          setPageMessage(`${salesUnitId} 的货品内容已保存`);
          setReloadToken((value) => value + 1);
        }}
      />
    </ProductShell>
  );
}
