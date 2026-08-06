import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eye, FileUp, RefreshCw } from 'lucide-react';
import { AppShell, Button, Checkbox, DataTable, DatePicker, DetailDrawer, EmptyState, ErrorState, FeedbackNotice, KpiCard, LoadingState, NoPermissionState, PageHeader, Select, SegmentedControl, StatusBadge, notification } from '@ds';
import type { Column } from '@ds';
import { getRuntimePermissions, hasAnyPermission } from '@lib/permission';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  confirmOutboundImport,
  getOutboundImportBatch,
  inspectOutboundImportFile,
  previewOutboundImportFile,
  type OutboundImportFieldKey,
  type OutboundWorkbookInspection,
  type OutboundImportPreview
} from '../../api/services/outbound';
import { listWarehouses, type WarehouseRecord } from '../../api/services/inventory';
import { listSalesUnitWarehouseCodeMappings, type SalesUnitWarehouseCodeMappingRecord } from '../../api/services/products';
import {
  listPlatformShopAliases,
  listPlatformShops,
  type PlatformShopAliasRecord,
  type PlatformShopRecord
} from '../../api/services/platformShops';
import './OutboundPages.css';

type OutboundSourceType = 'manual_order' | 'offline_shop';
type MappingTabKey = 'sku' | 'shop' | 'warehouse';
type AmountImportMode = 'amount' | 'quantity_only';
type AmountGranularity = '' | 'line' | 'package';

interface ShopMappingRow extends Record<string, unknown> {
  id: string;
  rawShopName: string;
  platformShop: string;
  platform: string;
  matchBasis: string;
  status: string;
}

const sourceTypeOptions = [
  { label: '导入手工订单', value: 'manual_order' },
  { label: '线下店铺', value: 'offline_shop' }
];

const mappingTabOptions = [
  { label: '货品编号匹配', value: 'sku' },
  { label: '店铺匹配', value: 'shop' },
  { label: '仓库匹配', value: 'warehouse' }
];

const amountImportModeOptions = [
  { label: '导入金额', value: 'amount' },
  { label: '仅导入数量', value: 'quantity_only' }
];

const amountGranularityOptions = [
  { label: '每一行都是独立金额', value: 'line' },
  { label: '同一订单/包裹只计算一次', value: 'package' }
];

const importFieldDefinitions: Array<{ key: OutboundImportFieldKey; label: string; description: string; required?: boolean }> = [
  { key: 'shopName', label: '店铺', description: '用于匹配系统店铺', required: true },
  { key: 'skuCode', label: '货品编号', description: '用于匹配货品主数据', required: true },
  { key: 'quantity', label: '出库数量', description: '进入销量统计', required: true },
  { key: 'orderNo', label: '订单号', description: '识别业务订单；拆单不会只按订单号合并', required: true },
  { key: 'shippedAt', label: '出库日期', description: '决定数据月份与锁账范围', required: true },
  { key: 'productName', label: '货品名称', description: '辅助核对，可不匹配' },
  { key: 'expressNo', label: '快递单号', description: '与仓库、订单号共同识别包裹；跨仓或不同快递单都会保留' },
  { key: 'paidAt', label: '付款日期', description: '用于销售时间核对，可不匹配' },
  { key: 'salesAmount', label: '销售金额', description: '进入销售金额看板；不匹配就不会导入金额' },
  { key: 'shippingAddress', label: '收货详细地址', description: '仅在检查时用于地域匹配，原始地址不会保存' },
  { key: 'shippingProvince', label: '收货省份', description: '有独立省份列时优先用于地域匹配' },
  { key: 'shippingCity', label: '收货城市', description: '有独立城市列时优先用于地域匹配' },
  { key: 'shippingDistrict', label: '收货区县', description: '有独立区县列时优先用于地域匹配' }
];


const skuMappingColumns: Array<Column<SalesUnitWarehouseCodeMappingRecord>> = [
  { key: 'shippingCode', title: '货品编号', width: 180 },
  { key: 'warehouseName', title: '所属仓库', width: 180 },
  { key: 'salesUnitName', title: '匹配到的货品名称' },
  {
    key: 'mappingStatus',
    title: '状态',
    width: 150,
    render: (row) => (
      <StatusBadge
        label={row.mappingStatus ?? (row.salesUnitKind === 'optional' ? '待校正组成产品' : '已匹配')}
        status={row.salesUnitKind === 'optional' ? 'pending' : 'success'}
        size="sm"
      />
    )
  }
];

const shopMappingColumns: Array<Column<ShopMappingRow>> = [
  { key: 'rawShopName', title: '原始店铺名/依据', width: 220 },
  { key: 'platformShop', title: '匹配到的规范店铺', width: 220 },
  { key: 'platform', title: '平台', width: 140 },
  { key: 'matchBasis', title: '匹配依据', width: 140 }
];

const warehouseMappingColumns: Array<Column<WarehouseRecord>> = [
  { key: 'name', title: '仓库名称', width: 220 },
  { key: 'code', title: '仓库编号', width: 160 },
  { key: 'region', title: '区域', width: 140 },
  { key: 'type', title: '仓库类型', width: 140 },
  { key: 'status', title: '状态', width: 100 }
];

function periodText(preview: OutboundImportPreview) {
  if (preview.period.start && preview.period.end) {
    return preview.period.start === preview.period.end ? preview.period.start : `${preview.period.start} 至 ${preview.period.end}`;
  }
  return '未识别';
}

function unresolvedCount(preview: OutboundImportPreview) {
  return preview.unmatchedShops.length + preview.unmatchedSkuCodes.length + preview.validationErrors.length;
}

function navigateOutboundImport(href: string) {
  window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
}

function outboundConflictHref(importRoot: string, batchId: string) {
  return `${importRoot}/conflicts?batchId=${encodeURIComponent(batchId)}`;
}

function previewSourceType(preview: OutboundImportPreview) {
  return preview.sourceType === 'offline_shop' ? 'offline_shop' : 'manual_order';
}

function monthRangeText(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return '选择月份后自动显示';
  }
  const [yearText, monthText] = month.split('-');
  const year = Number(yearText);
  const monthNumber = Number(monthText);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return `${month}-01 至 ${month}-${String(lastDay).padStart(2, '0')}`;
}

function importFieldLabel(key: string) {
  return importFieldDefinitions.find((field) => field.key === key)?.label ?? key;
}

function amountReceipt(preview: OutboundImportPreview) {
  if (preview.mapping?.quantityOnly) {
    return { title: preview.status === 'confirmed' ? '数量已导入，金额未导入' : '本次只会导入数量', tone: 'warning' as const, body: '这是本次明确选择的结果；销售数据看板不会出现该批次金额。' };
  }
  if (preview.mapping?.amount.mapped) {
    const amount = preview.mapping.amount;
    return {
      title: preview.status === 'confirmed' ? `金额已导入 ${amount.snapshotRows} 行` : `金额可导入 ${amount.snapshotRows} 行`,
      tone: amount.missingRows > 0 ? 'warning' as const : 'success' as const,
      body: `${amount.sourceColumn ? `来源列“${amount.sourceColumn}”` : '金额来源列已脱敏'}，${amount.granularity === 'package' ? '同一订单/包裹只计算一次' : '按每行记录计算'}；${amount.missingRows > 0 ? `另有 ${amount.missingRows} 行缺少有效金额。` : '没有缺失金额。'}${preview.status === 'confirmed' ? ' 已进入销售数据看板。' : ''}`
    };
  }
  return { title: '本批次没有金额快照', tone: 'warning' as const, body: '金额不会出现在销售数据看板；请返回字段匹配，选择销售金额来源列和金额口径后重新检查。' };
}


function keywordIncludes(values: unknown[], keyword: string) {
  const normalized = keyword.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  return values.some((value) => String(value ?? '').toLowerCase().includes(normalized));
}

function ImportPreviewWindow({
  canRepreview,
  canWrite,
  confirming,
  embedded = false,
  onSourceTypeChange,
  open,
  onClose,
  onConfirm,
  onRepreview,
  preview,
  repreviewing,
  sourceType,
  quantityOnly
}: {
  canRepreview: boolean;
  canWrite: boolean;
  confirming: boolean;
  embedded?: boolean;
  onSourceTypeChange: (value: OutboundSourceType) => void;
  open: boolean;
  onClose: () => void;
  onConfirm: (confirmedPendingGoodsCodes: string[]) => void;
  onRepreview: () => void;
  preview: OutboundImportPreview | null;
  repreviewing: boolean;
  sourceType: OutboundSourceType;
  quantityOnly: boolean;
}) {
  const [confirmedPendingGoodsCodes, setConfirmedPendingGoodsCodes] = useState<string[]>([]);
  const sourceTypeChanged = preview ? previewSourceType(preview) !== sourceType : false;
  const autoCreatableSkuCount = preview?.autoCreatableSkuCodes?.length ?? 0;
  const blockedSkuCount = preview?.blockedSkuCodes?.length ?? 0;
  const pendingGoodsRequireConfirmation = preview?.status !== 'confirmed' && autoCreatableSkuCount > 0;
  const allPendingGoodsConfirmed = !pendingGoodsRequireConfirmation || Boolean(preview?.autoCreatableSkuCodes.every((code) => confirmedPendingGoodsCodes.includes(code)));

  useEffect(() => {
    setConfirmedPendingGoodsCodes([]);
  }, [preview?.batchId]);

  function togglePendingGoodsConfirmation(code: string, checked: boolean) {
    setConfirmedPendingGoodsCodes((current) => checked
      ? current.includes(code) ? current : [...current, code]
      : current.filter((item) => item !== code));
  }
  const previewContent = preview ? (
    <div className={`outbound-page__preview${repreviewing ? ' outbound-page__preview--loading' : ''}`}>
      {repreviewing ? <LoadingState className="outbound-page__preview-loading" label="正在重新检查" description="系统正在使用当前设定重新校验原始文件。" /> : null}
      <div className="outbound-page__kpis">
        <KpiCard title="有效行数" value={preview.rowCount} format="quantity" unit="行" />
        <KpiCard title="已跳过" value={preview.skippedRows.total} format="quantity" status={preview.skippedRows.total > 0 ? 'warning' : 'normal'} unit="行" />
        <KpiCard title="覆盖已有记录" value={preview.overwriteImpact.totalRows} format="quantity" status={preview.overwriteImpact.totalRows > 0 ? 'warning' : 'normal'} unit="行" />
        <KpiCard title="覆盖数量" value={preview.overwriteImpact.totalQuantity} format="quantity" unit="件" />
      </div>
      <div className="outbound-page__summary-strip" aria-label="出库导入检查结果">
        <div className="outbound-page__summary-setting">
          <span>导入设定</span>
          <SegmentedControl ariaLabel="导入设定" disabled={!canRepreview} onValueChange={(value) => onSourceTypeChange(value as OutboundSourceType)} options={sourceTypeOptions} value={sourceType} />
        </div>
        <span>数据月份：{preview.settlementMonth ?? '未选择'}</span>
        <span>仓库：{preview.warehouse.name}</span>
        <span>识别依据：{preview.warehouse.matchedBy}</span>
        <span>发货日期：{periodText(preview)}</span>
        <span>空行 {preview.skippedRows.byReason.empty} / 无效值 {preview.skippedRows.byReason.na}</span>
        <StatusBadge
          label={sourceTypeChanged ? '导入设定已变更，需重新检查' : preview.status === 'confirmed' ? '批次已确认' : blockedSkuCount > 0 ? `${blockedSkuCount} 个货品编号需人工处理` : autoCreatableSkuCount > 0 ? `${confirmedPendingGoodsCodes.length}/${autoCreatableSkuCount} 个待创建货品已确认` : '全部匹配，可导入'}
          status={preview.status === 'confirmed' ? 'locked' : sourceTypeChanged || blockedSkuCount > 0 ? 'danger' : autoCreatableSkuCount > 0 ? 'warning' : 'success'}
          size="sm"
        />
      </div>
      <div className="outbound-page__fail-closed">
        {preview.status === 'confirmed'
          ? '该批次已经确认，当前仅展示最终结果。'
          : sourceTypeChanged
            ? '导入设定变更后必须重新检查；确认前不会使用旧批次写入。'
            : blockedSkuCount > 0
              ? '当前存在跨仓、归档或身份歧义的货品编号，不能自动创建；请先到货品中心核对货品编号及历史映射。'
              : autoCreatableSkuCount > 0
              ? '请逐条确认每个新货品编号。全部确认后，导入才会建立停用的待校正货品，并保留原始货品编号。'
              : '当前批次已全部匹配。最终确认是唯一会正式写入出库记录的操作。'}
      </div>
      {pendingGoodsRequireConfirmation ? (
        <FeedbackNotice tone="warning" title={`将创建 ${autoCreatableSkuCount} 个待校正货品`}>
          每个编码都需要由你手动确认；未全部确认时不会创建货品，也不会写入本次销售数据。
        </FeedbackNotice>
      ) : null}
      {pendingGoodsRequireConfirmation ? (
        <section aria-label="逐条确认待创建货品" className="outbound-page__pending-goods-confirmations">
          {preview.autoCreatableSkuCodes.map((code, index) => {
            const mapping = preview.unmatchedSkuMappings.find((item) => item.skuCode === code);
            return (
              <Checkbox
                checked={confirmedPendingGoodsCodes.includes(code)}
                description={mapping?.productName || '文件中未提供货品名称'}
                id={`pending-good-confirmation-${index}`}
                key={code}
                label={`确认创建货品编号 ${code}`}
                onChange={(event) => togglePendingGoodsConfirmation(code, event.target.checked)}
              />
            );
          })}
        </section>
      ) : null}
      <div className="outbound-page__summary-strip" aria-label="本次字段与金额快照">
        <span>工作表：{preview.mapping?.sheetName ?? '历史批次'}</span>
        <span>表头：{preview.mapping?.headerRow ? `第 ${preview.mapping.headerRow} 行` : '历史批次'}</span>
        <span>字段映射：{preview.mapping ? Object.entries(preview.mapping.fields).map(([key, value]) => `${importFieldLabel(key)}→${value}`).join('；') : '历史批次未保存字段映射'}</span>
        {quantityOnly ? <span>本次仅导入数量</span> : preview.mapping?.amount.mapped ? <span>金额快照 {preview.mapping.amount.snapshotRows}/{preview.rowCount} 行</span> : <span>金额未进入本批次</span>}
      </div>
      {(() => {
        const receipt = amountReceipt(preview);
        return <FeedbackNotice tone={receipt.tone} title={receipt.title}>{receipt.body}</FeedbackNotice>;
      })()}
      {preview.region ? <FeedbackNotice
        tone={preview.region.ambiguous + preview.region.unmatched + preview.region.missing > 0 ? 'warning' : 'success'}
        title={`地域已识别 ${preview.region.exact + preview.region.partial}/${preview.rowCount} 行`}
      >
        精确到区县 {preview.region.exact} 行，识别到省市 {preview.region.partial} 行；待识别 {preview.region.ambiguous + preview.region.unmatched + preview.region.missing} 行。详细收货地址不会保存，确认后只写入省市区快照（{preview.region.datasetVersion}）。
      </FeedbackNotice> : null}
      <div className="outbound-page__actions">
        {canWrite && canRepreview ? <Button leadingIcon={<RefreshCw aria-hidden size={16} />} loading={repreviewing} loadingLabel="正在重新检查" onClick={onRepreview}>重新检查</Button> : null}
        {canWrite ? (
          <Button disabled={preview.status === 'confirmed' || !preview.confirmable || sourceTypeChanged || !allPendingGoodsConfirmed} leadingIcon={<CheckCircle2 aria-hidden size={16} />} loading={confirming} loadingLabel="正在确认" onClick={() => onConfirm(confirmedPendingGoodsCodes)} variant="primary">{preview.status === 'confirmed' ? '已确认导入' : autoCreatableSkuCount > 0 ? `确认导入并创建 ${autoCreatableSkuCount} 个待校正货品` : '确认导入'}</Button>
        ) : null}
      </div>
    </div>
  ) : null;

  if (embedded) {
    return open && preview ? (
      <section aria-label="出库导入确认" className="outbound-page__panel">
        <div className="outbound-page__section-header">
          <div>
            <h3>检查并确认</h3>
            <p>{preview.sourceFilename} / {preview.batchId}</p>
          </div>
          <Button onClick={onClose}>收起检查结果</Button>
        </div>
        {previewContent}
      </section>
    ) : null;
  }

  return (
    <DetailDrawer
      onClose={onClose}
      open={open && Boolean(preview)}
      status={preview?.status === 'confirmed' ? '历史只读' : '待确认'}
      subtitle={preview ? `${preview.sourceFilename} / ${preview.batchId}` : undefined}
      title="出库导入确认"
      width="xl"
    >
      {previewContent}
    </DetailDrawer>
  );
}

function MatchedMappingsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [activeTab, setActiveTab] = useState<MappingTabKey>('sku');
  const [keyword, setKeyword] = useState('');
  const [skuMappings, setSkuMappings] = useState<SalesUnitWarehouseCodeMappingRecord[]>([]);
  const [shopAliases, setShopAliases] = useState<PlatformShopAliasRecord[]>([]);
  const [shops, setShops] = useState<PlatformShopRecord[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadVersion, setLoadVersion] = useState(0);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    let isMounted = true;
    setLoading(true);
    setError(null);
    void Promise.all([listSalesUnitWarehouseCodeMappings(), listPlatformShopAliases(), listPlatformShops(), listWarehouses({ includeArchived: true })])
      .then(([mappingResponse, aliasResponse, shopResponse, warehouseResponse]) => {
        if (!isMounted) {
          return;
        }
        setSkuMappings(mappingResponse.data);
        setShopAliases(aliasResponse.data);
        setShops(shopResponse.data);
        setWarehouses(warehouseResponse.data);
      })
      .catch((loadError) => {
        if (!isMounted) {
          return;
        }
        const message = getApiErrorMessage(loadError, '已匹配映射加载失败，请检查权限或稍后重试。');
        setError(message);
        notifyApiError(loadError, '已匹配映射加载失败，请检查权限或稍后重试。', { dedupeKey: 'outbound-import-mappings-load' });
      })
      .finally(() => {
        if (isMounted) {
          setLoading(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, [loadVersion, open]);

  const shopRows = useMemo<ShopMappingRow[]>(() => {
    const aliasRows = shopAliases.map((alias) => ({
      id: `alias:${alias.id}`,
      rawShopName: alias.rawShopName,
      platformShop: alias.shop,
      platform: alias.platform,
      matchBasis: '别名匹配',
      status: alias.status
    }));
    const directRows = shops.map((shop) => ({
      id: `shop:${shop.id}`,
      rawShopName: shop.shop,
      platformShop: shop.shop,
      platform: shop.platform,
      matchBasis: '规范店铺名',
      status: shop.status
    }));
    return [...aliasRows, ...directRows];
  }, [shopAliases, shops]);

  const filteredSkuMappings = useMemo(
    () => skuMappings.filter((row) => keywordIncludes([row.shippingCode, row.warehouseName, row.salesUnitName, row.salesUnitId], keyword)),
    [keyword, skuMappings]
  );
  const filteredShopRows = useMemo(
    () => shopRows.filter((row) => keywordIncludes([row.rawShopName, row.platformShop, row.platform, row.matchBasis, row.status], keyword)),
    [keyword, shopRows]
  );
  const filteredWarehouses = useMemo(
    () => warehouses.filter((row) => keywordIncludes([row.name, row.code, row.region, row.type, row.status], keyword)),
    [keyword, warehouses]
  );

  return (
    <DetailDrawer
      onClose={onClose}
      open={open}
      subtitle="出库导入识别依据"
      title="已匹配映射"
      width="xl"
    >
      {loading ? <LoadingState label="正在加载已匹配映射" description="正在汇集货品编号、店铺和仓库的识别依据。" skeleton={{ rows: 6, variant: 'table' }} /> : error ? (
        <ErrorState description={error} errorCode="OUTBOUND_MAPPING_LOAD_FAILED" onRetry={() => setLoadVersion((value) => value + 1)} title="已匹配映射加载失败" />
      ) : <div className="outbound-page__mapping-drawer">
        <div className="outbound-page__mapping-toolbar">
          <SegmentedControl ariaLabel="映射分区" onValueChange={(value) => setActiveTab(value as MappingTabKey)} options={mappingTabOptions} value={activeTab} />
          <label className="outbound-page__mapping-search">
            <span>关键字过滤</span>
            <input aria-label="关键字过滤" className="ds-input" onChange={(event) => setKeyword(event.target.value)} placeholder="输入编号、店铺、仓库或平台" value={keyword} />
          </label>
        </div>

        {activeTab === 'sku' ? (
          <section className="outbound-page__mapping-section" aria-label="货品编号匹配">
            <DataTable
              columns={skuMappingColumns}
              density="compact"
              emptyState={{ title: '暂无货品编号映射', description: keyword ? '没有符合当前关键字的映射。' : '系统还没有已确认的货品编号映射。' }}
              preferenceKey="outbound-import.mappings.sku"
              rowKey="shippingCode"
              rows={filteredSkuMappings}
            />
          </section>
        ) : null}

        {activeTab === 'shop' ? (
          <section className="outbound-page__mapping-section" aria-label="店铺匹配">
            <DataTable
              columns={shopMappingColumns}
              density="compact"
              emptyState={{ title: '暂无店铺匹配', description: keyword ? '没有符合当前关键字的店铺匹配。' : '系统还没有店铺别名或规范店铺。' }}
              preferenceKey="outbound-import.mappings.shops"
              rowKey="id"
              rows={filteredShopRows}
            />
          </section>
        ) : null}

        {activeTab === 'warehouse' ? (
          <section className="outbound-page__mapping-section" aria-label="仓库匹配">
            <div className="outbound-page__mapping-note">
              页面选择的仓库优先；未选择时，系统会按文件名识别模板和仓库。当前可识别“润佳/山药米饮”和“郴州/豆奶/景发”，最终名称以仓库资料为准。
            </div>
            <DataTable
              columns={warehouseMappingColumns}
              density="compact"
              emptyState={{ title: '暂无仓库字典', description: keyword ? '没有符合当前关键字的仓库。' : '系统还没有可用于识别的仓库主数据。' }}
              preferenceKey="outbound-import.mappings.warehouses"
              rowKey="id"
              rows={filteredWarehouses}
            />
          </section>
        ) : null}
      </div>}
    </DetailDrawer>
  );
}

export type OutboundImportWorkspaceProps = {
  route?: RouteDefinition;
  restoreBatchId?: string;
  embedded?: boolean;
  onConfirmed?: (preview: OutboundImportPreview) => void;
};

export function OutboundImportWorkspace({ route, restoreBatchId = '', embedded = false, onConfirmed }: OutboundImportWorkspaceProps) {
  const viewPermission = route?.permission ?? 'outbound.view';
  const importRoot = '/sales/volume/import';
  const canImport = hasAnyPermission(['outbound.import', 'inventory.manage', 'salesData.import']);
  const canView = canImport || hasAnyPermission(['outbound.view', 'inventory.view', 'salesData.view']);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRevision = useRef(0);
  const previewOperationRef = useRef<{ revision: number; operation: ReturnType<typeof beginAppOperation> } | null>(null);
  const [sourceType, setSourceType] = useState<OutboundSourceType>('manual_order');
  const [settlementMonth, setSettlementMonth] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [warehouseLoading, setWarehouseLoading] = useState(false);
  const [warehouseError, setWarehouseError] = useState<string | null>(null);
  const [sourceFilename, setSourceFilename] = useState('');
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<OutboundWorkbookInspection | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState<number | undefined>();
  const [fields, setFields] = useState<Partial<Record<OutboundImportFieldKey, string>>>({});
  const [amountImportMode, setAmountImportMode] = useState<AmountImportMode>('amount');
  const [amountGranularity, setAmountGranularity] = useState<AmountGranularity>('');
  const [preview, setPreview] = useState<OutboundImportPreview | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [mappingDrawerOpen, setMappingDrawerOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const warehouseOptions = useMemo(
    () =>
      warehouses
        .filter((warehouse) => warehouse.status !== '已归档' && warehouse.status !== 'archived')
        .map((warehouse) => ({ label: warehouse.name, value: warehouse.id })),
    [warehouses]
  );
  const selectedSheet = inspection?.sheets.find((sheet) => sheet.name === sheetName);
  const selectedHeader = selectedSheet?.headerCandidates.find((candidate) => candidate.rowNo === headerRow);
  const sampleColumns = useMemo<Array<Column<Record<string, unknown>>>>(() => (selectedHeader?.columns ?? []).slice(0, 8).map((column) => ({ key: column, title: selectedHeader?.detectedAmountColumns.includes(column) ? '金额样例' : column, render: (row) => String(row[column] ?? '—') })), [selectedHeader]);
  const requiredMappingComplete = importFieldDefinitions.filter((field) => field.required).every((field) => Boolean(fields[field.key]));
  const hasDuplicateMapping = Object.values(fields).filter(Boolean).some((value, index, values) => values.indexOf(value) !== index);
  const quantityOnly = amountImportMode === 'quantity_only';
  const amountMappingComplete = quantityOnly || Boolean(fields.salesAmount && amountGranularity);
  const canGeneratePreview = Boolean(sourceFile && settlementMonth && warehouseId && inspection && selectedHeader && requiredMappingComplete && !hasDuplicateMapping && amountMappingComplete) && !loading;

  function invalidatePreview() {
    requestRevision.current += 1;
    previewOperationRef.current?.operation.dismiss();
    previewOperationRef.current = null;
    setLoading(false);
    if (preview) {
      setPreview(null);
      setPreviewOpen(false);
      setMessage('导入范围、文件或字段映射已变更，请重新检查。');
    } else if (loading) {
      setMessage(null);
    }
  }

  function selectSheet(nextSheetName: string) {
    const nextSheet = inspection?.sheets.find((sheet) => sheet.name === nextSheetName);
    const candidate = nextSheet?.headerCandidates[0];
    setSheetName(nextSheetName);
    setHeaderRow(candidate?.rowNo);
    const recommendedFields = candidate?.recommendedFields ?? {};
    setFields(quantityOnly ? { ...recommendedFields, salesAmount: '' } : recommendedFields);
    setAmountGranularity(quantityOnly ? '' : candidate?.recommendedAmountGranularity ?? '');
    invalidatePreview();
  }

  function selectHeaderRow(value: string) {
    const nextHeader = selectedSheet?.headerCandidates.find((candidate) => candidate.rowNo === Number(value));
    setHeaderRow(nextHeader?.rowNo);
    const recommendedFields = nextHeader?.recommendedFields ?? {};
    setFields(quantityOnly ? { ...recommendedFields, salesAmount: '' } : recommendedFields);
    setAmountGranularity(quantityOnly ? '' : nextHeader?.recommendedAmountGranularity ?? '');
    invalidatePreview();
  }

  function changeField(key: OutboundImportFieldKey, value: string) {
    setFields((current) => ({ ...current, [key]: value }));
    if (key === 'salesAmount') {
      setAmountGranularity(value ? selectedHeader?.recommendedAmountGranularity ?? '' : '');
    }
    invalidatePreview();
  }

  function changeAmountImportMode(value: string) {
    const nextMode = value as AmountImportMode;
    if (nextMode === amountImportMode) return;
    setAmountImportMode(nextMode);
    if (nextMode === 'quantity_only') {
      setFields((current) => ({ ...current, salesAmount: '' }));
      setAmountGranularity('');
    } else {
      setFields((current) => ({ ...current, salesAmount: selectedHeader?.recommendedFields.salesAmount ?? '' }));
      setAmountGranularity(selectedHeader?.recommendedAmountGranularity ?? '');
    }
    invalidatePreview();
  }

  function changeWarehouse(value: string) {
    setWarehouseId(value);
    setInspection(null);
    setSheetName('');
    setHeaderRow(undefined);
    setFields({});
    setAmountImportMode('amount');
    setAmountGranularity('');
    invalidatePreview();
  }

  useEffect(() => {
    if (!canImport) {
      return undefined;
    }
    let isMounted = true;
    setWarehouseLoading(true);
    setWarehouseError(null);
    void listWarehouses()
      .then((response) => {
        if (!isMounted) {
          return;
        }
        setWarehouses(response.data);
      })
      .catch(() => {
        if (!isMounted) {
          return;
        }
        setWarehouseError('仓库列表加载失败，请检查库存查看权限或稍后重试。');
      })
      .finally(() => {
        if (isMounted) {
          setWarehouseLoading(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, [canImport]);

  useEffect(() => {
    if (!canView || !restoreBatchId) {
      return undefined;
    }
    let mounted = true;
    setLoading(true);
    setMessage('正在恢复出库导入...');
    void getOutboundImportBatch(restoreBatchId)
      .then((response) => {
        if (!mounted) {
          return;
        }
        const restored = response.data;
        setPreview(restored);
        setSourceType(previewSourceType(restored));
        setAmountImportMode(restored.mapping?.quantityOnly ? 'quantity_only' : 'amount');
        setAmountGranularity(restored.mapping?.amount.granularity ?? '');
        setSettlementMonth(restored.settlementMonth ?? '');
        setWarehouseId(restored.warehouse.id);
        setSourceFilename(restored.sourceFilename);
        if (!canImport) {
          setPreviewOpen(true);
          setMessage('已恢复历史导入；当前角色不能重新检查或确认导入。');
          return;
        }
        if (restored.status === 'confirmed') {
          setPreviewOpen(true);
          setMessage('已恢复已确认批次，仅供查看。');
          return;
        }
        if (restored.status !== 'previewed') {
          setPreviewOpen(false);
          navigateOutboundImport(outboundConflictHref(importRoot, restored.batchId));
          return;
        }
        if (restored.sourceFileRequired || !restored.recheckable) {
          setPreviewOpen(false);
          setMessage('这次历史导入缺少原始文件，请重新上传文件。');
          return;
        }
        if (!restored.confirmable) {
          setPreviewOpen(false);
          navigateOutboundImport(outboundConflictHref(importRoot, restored.batchId));
          return;
        }
        setPreviewOpen(true);
        setMessage('已恢复可确认批次，请核对后确认导入。');
      })
      .catch((error) => {
        if (mounted) {
          const errorMessage = getApiErrorMessage(error, '导入恢复失败，请稍后重试。');
          setMessage(errorMessage);
          notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-restore' });
        }
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [canImport, canView, importRoot, restoreBatchId]);

  async function readWorkbook(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    requestRevision.current += 1;
    previewOperationRef.current?.operation.dismiss();
    previewOperationRef.current = null;
    setLoading(false);
    setPreview(null);
    setPreviewOpen(false);
    setInspection(null);
    setSheetName('');
    setHeaderRow(undefined);
    setFields({});
    setAmountImportMode('amount');
    setAmountGranularity('');
    setSourceFilename(file.name);
    setSourceFile(file);
    setMessage(`已选择 ${file.name}，请先读取工作簿并确认工作表与字段映射。`);
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  }

  async function inspectWorkbook() {
    if (!sourceFile || !sourceFilename) {
      setMessage('请先选择仓库出库 xlsx 文件。');
      return;
    }
    if (!warehouseId) {
      setMessage('请先选择导入仓库，再读取工作簿以应用该仓库的默认映射。');
      notification.warning('请先选择导入仓库。', { dedupeKey: 'outbound-import-inspect-warehouse-required' });
      return;
    }
    setLoading(true);
    const revision = requestRevision.current + 1;
    requestRevision.current = revision;
    setMessage('正在读取工作簿结构；不会写入任何出库记录。');
    try {
      const response = await inspectOutboundImportFile({ sourceFilename, warehouseId, file: sourceFile });
      if (revision !== requestRevision.current) return;
      const nextInspection = response.data;
      const firstSheet = nextInspection.sheets.find((sheet) => sheet.headerCandidates.some((candidate) => candidate.matchLevel === 'recommended'))
        ?? nextInspection.sheets.find((sheet) => sheet.headerCandidates.length > 0)
        ?? nextInspection.sheets[0];
      const firstHeader = firstSheet?.headerCandidates[0];
      setInspection(nextInspection);
      setSheetName(firstSheet?.name ?? '');
      setHeaderRow(firstHeader?.rowNo);
      setFields(firstHeader?.recommendedFields ?? {});
      setAmountImportMode('amount');
      setAmountGranularity(firstHeader?.recommendedAmountGranularity ?? '');
      setMessage(firstHeader ? '已读取工作簿，请确认工作表、表头行和字段映射后检查数据。' : '工作簿中没有可识别的表头行，请更换文件。');
    } catch (error) {
      if (revision !== requestRevision.current) return;
      const errorMessage = getApiErrorMessage(error, '工作簿读取失败，请确认文件为有效 xlsx。');
      setMessage(errorMessage);
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-inspect' });
    } finally {
      if (revision === requestRevision.current) setLoading(false);
    }
  }

  async function runPreview() {
    if (!settlementMonth) {
      setMessage('请先选择数据月份。');
      notification.warning('请先选择数据月份。', { dedupeKey: 'outbound-import-month-required' });
      return;
    }
    if (!warehouseId) {
      setMessage('请先选择导入仓库。');
      notification.warning('请先选择导入仓库。', { dedupeKey: 'outbound-import-warehouse-required' });
      return;
    }
    if (!sourceFilename || !sourceFile) {
      setMessage('请先选择仓库出库 xlsx 文件。');
      notification.warning('请先选择仓库出库 xlsx 文件。', { dedupeKey: 'outbound-import-file-required' });
      return;
    }
    if (!quantityOnly && !fields.salesAmount) {
      setMessage('请为系统字段“销售金额”选择来源列，或者明确选择“仅导入数量”。');
      notification.warning('请完成销售金额匹配。', { dedupeKey: 'outbound-import-amount-mapping-required' });
      return;
    }
    if (!quantityOnly && !amountGranularity) {
      setMessage('请确认金额口径：每行独立金额，或同一订单/包裹只计算一次。');
      notification.warning('请确认金额口径。', { dedupeKey: 'outbound-import-amount-granularity-required' });
      return;
    }
    setLoading(true);
    const revision = requestRevision.current + 1;
    requestRevision.current = revision;
    setMessage('正在上传并检查原始文件；检查不会写入正式出库记录。');
    previewOperationRef.current?.operation.dismiss();
    const operation = beginAppOperation('正在上传并检查出库文件', { dedupeKey: 'outbound-import-preview' });
    previewOperationRef.current = { revision, operation };
    try {
      const response = await previewOutboundImportFile({
        sourceFilename,
        file: sourceFile,
        warehouseId,
        settlementMonth,
        sourceType,
        sheetName,
        headerRow,
        fields,
        quantityOnly,
        amountGranularity: quantityOnly ? undefined : amountGranularity || undefined,
        workbookFingerprint: inspection?.fingerprint,
        detectedAmountColumns: selectedHeader?.detectedAmountColumns
      });
      if (revision !== requestRevision.current) {
        if (previewOperationRef.current?.revision === revision) {
          operation.dismiss();
          previewOperationRef.current = null;
        }
        return;
      }
      setAmountImportMode(response.data.mapping?.quantityOnly ? 'quantity_only' : 'amount');
      setPreview(response.data);
      setPreviewOpen(response.data.confirmable);
      setMessage(response.data.confirmable ? '检查通过，可打开确认窗口确认导入。' : `发现待处理问题，先解决 ${unresolvedCount(response.data)} 个问题。`);
      operation.update({
        durationMs: response.data.confirmable ? undefined : 6_000,
        message: response.data.confirmable ? '检查通过，可打开确认窗口确认导入。' : `发现待处理问题，先解决 ${unresolvedCount(response.data)} 个问题。`,
        tone: response.data.confirmable ? 'success' : 'warning'
      });
      if (!response.data.confirmable) {
        navigateOutboundImport(outboundConflictHref(importRoot, response.data.batchId));
      }
      if (previewOperationRef.current?.revision === revision) {
        previewOperationRef.current = null;
      }
    } catch (error) {
      if (revision !== requestRevision.current) {
        if (previewOperationRef.current?.revision === revision) {
          operation.dismiss();
          previewOperationRef.current = null;
        }
        return;
      }
      const errorMessage = getApiErrorMessage(error, '出库导入检查失败，请检查文件名、权限或模板。');
      setPreview(null);
      setPreviewOpen(false);
      setMessage(errorMessage);
      operation.dismiss();
      if (previewOperationRef.current?.revision === revision) {
        previewOperationRef.current = null;
      }
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-preview' });
    } finally {
      if (revision === requestRevision.current) setLoading(false);
    }
  }

  async function runConfirm(confirmedPendingGoodsCodes: string[]) {
    if (!preview?.confirmable) {
      setMessage(preview ? `先解决 ${unresolvedCount(preview)} 个未匹配。` : '请先检查文件并完成检查。');
      notification.warning(preview ? `先解决 ${unresolvedCount(preview)} 个未匹配。` : '请先检查文件并完成检查。', { dedupeKey: 'outbound-import-confirm-blocked' });
      return;
    }
    setConfirming(true);
    setMessage('正在确认出库导入...');
    const operation = beginAppOperation('正在确认出库导入', { dedupeKey: 'outbound-import-confirm' });
    let confirmedPreview: OutboundImportPreview | null = null;
    try {
      const response = await confirmOutboundImport(preview.batchId, confirmedPendingGoodsCodes);
      setPreview(response.data);
      const receipt = amountReceipt(response.data);
      const completedMessage = `出库导入完成：新增 ${response.data.insertedRows ?? 0} 行，覆盖 ${response.data.supersededRows ?? 0} 行；${receipt.title}。`;
      setMessage(completedMessage);
      operation.update({ message: completedMessage, tone: 'success' });
      confirmedPreview = response.data;
    } catch (error) {
      const errorMessage = getApiErrorMessage(error, '确认导入失败，请检查批次状态或锁账状态。');
      setMessage(errorMessage);
      operation.dismiss();
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-confirm' });
    } finally {
      setConfirming(false);
    }
    if (confirmedPreview) {
      onConfirmed?.(confirmedPreview);
    }
  }

  function closePreviewWindow() {
    setPreviewOpen(false);
    setSourceType(preview ? previewSourceType(preview) : 'manual_order');
  }

  const content = canView ? (
    <div className={`outbound-page${embedded ? ' outbound-page--embedded' : ''}`}>
      {embedded ? (
        <div aria-label="出库导入说明" className="outbound-page__section-header">
          <p>{canImport ? '选择月份、仓库和 xlsx 原档后开始检查。' : '当前仅可查看已恢复的出库导入。'}</p>
          {!canImport ? <StatusBadge label="历史只读" status="locked" size="sm" /> : null}
        </div>
      ) : (
        <PageHeader
          description={canImport ? '先选择数据月份和仓库，确认月份起止时间后再上传仓库导出的 xlsx 原档进行检查。' : '查看历史仓库出库导入；上传、重新检查和确认操作需要出库导入操作权限。'}
          status={canImport ? undefined : '历史只读'}
          title={route?.title ?? '仓库出库导入'}
        />
      )}
      {message ? <FeedbackNotice tone={loading || confirming ? 'loading' : 'info'}>{message}</FeedbackNotice> : null}
      {warehouseError ? <FeedbackNotice tone="warning" title="仓库列表暂不可用">{warehouseError}</FeedbackNotice> : null}
      {canImport ? <section className="outbound-page__panel outbound-page__import-flow">
        <div className="outbound-page__section-header">
          <div>
            <h2>上传并匹配出库工作簿</h2>
            <p>系统会预填工作表、表头和来源列，你可以在检查前逐项调整。</p>
          </div>
          <StatusBadge label="确认后写入" status="locked" size="sm" />
        </div>
        <ol aria-label="导入步骤" className="outbound-page__steps">
          <li className={sourceFile && settlementMonth && warehouseId ? 'is-complete' : 'is-current'}><span>1</span><div><strong>上传范围</strong><small>月份、仓库、文件</small></div></li>
          <li className={inspection ? 'is-complete' : sourceFile ? 'is-current' : ''}><span>2</span><div><strong>选择工作表</strong><small>工作表与表头行</small></div></li>
          <li className={requiredMappingComplete && !hasDuplicateMapping && amountMappingComplete ? 'is-complete' : inspection ? 'is-current' : ''}><span>3</span><div><strong>匹配字段</strong><small>系统字段与来源列</small></div></li>
          <li className={preview ? 'is-complete' : canGeneratePreview ? 'is-current' : ''}><span>4</span><div><strong>检查并确认</strong><small>数量与金额回执</small></div></li>
        </ol>

        <section className="outbound-page__flow-section" aria-labelledby="outbound-step-upload">
          <div className="outbound-page__section-header">
            <div><h3 id="outbound-step-upload">1. 上传范围</h3><p>先确定数据月份和仓库，再选择本次工作簿。</p></div>
            <Button leadingIcon={<Eye aria-hidden size={16} />} onClick={() => setMappingDrawerOpen(true)}>查看系统已有映射</Button>
          </div>
          <div className="outbound-page__batch-grid">
            <label className="outbound-page__field"><span>数据月份</span><DatePicker ariaLabel="数据月份" mode="month" onValueChange={(value) => { setSettlementMonth(value); invalidatePreview(); }} value={settlementMonth} /></label>
            <label className="outbound-page__field"><span>月份起止时间</span><output aria-label="月份起止时间" className="ds-input outbound-page__period-output">{monthRangeText(settlementMonth)}</output></label>
            <label className="outbound-page__field"><span>导入仓库</span><Select ariaLabel="导入仓库" loading={warehouseLoading} loadingLabel="加载仓库中" onValueChange={changeWarehouse} options={warehouseOptions} placeholder={warehouseError ? '仓库加载失败' : '选择导入仓库'} value={warehouseId} /></label>
          </div>
          <div className="outbound-page__file-card">
            <div><strong>{sourceFilename || '选择出库工作簿'}</strong><span>{sourceFilename ? '文件已选择，下一步读取并核对字段。' : '支持 .xlsx，自动匹配后仍可手动调整。'}</span></div>
            <div className="outbound-page__upload-row">
              <Button leadingIcon={<FileUp aria-hidden size={16} />} onClick={() => inputRef.current?.click()}>{sourceFile ? '更换 xlsx 文件' : '选择 xlsx 文件'}</Button>
              <input accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="选择仓库出库 xlsx 文件" className="outbound-page__file-input" onChange={(event) => void readWorkbook(event)} ref={inputRef} type="file" />
              <Button disabled={!sourceFile || loading} leadingIcon={<Eye aria-hidden size={16} />} loading={loading && !inspection} loadingLabel="正在读取工作簿" onClick={() => void inspectWorkbook()} variant="primary">读取工作簿</Button>
            </div>
          </div>
        </section>
        {inspection ? <div className="outbound-page__mapping-workspace" aria-label="工作簿字段映射">
          <div className="outbound-page__section-header">
            <div><h3>2. 选择工作表与表头</h3><p>系统优先展示建议表头，也会保留可手动选择的表头行。</p></div>
            <StatusBadge label={hasDuplicateMapping ? '存在重复映射' : requiredMappingComplete ? '必填字段已映射' : '请完成必填映射'} status={hasDuplicateMapping ? 'danger' : requiredMappingComplete ? 'success' : 'warning'} size="sm" />
          </div>
          <div className="outbound-page__workbook-grid">
            <label className="outbound-page__field"><span>工作表</span><Select ariaLabel="工作表" onValueChange={selectSheet} options={inspection.sheets.map((sheet) => ({ label: sheet.name, value: sheet.name }))} value={sheetName} /></label>
            <label className="outbound-page__field"><span>表头行</span><Select ariaLabel="表头行" onValueChange={selectHeaderRow} options={(selectedSheet?.headerCandidates ?? []).map((candidate) => ({ label: `${candidate.matchLevel === 'recommended' ? '建议 · ' : '手动 · '}第 ${candidate.rowNo} 行：${candidate.columns.slice(0, 3).join(' / ')}`, value: String(candidate.rowNo) }))} placeholder="选择表头所在行" value={headerRow ? String(headerRow) : ''} /></label>
          </div>
          {selectedHeader ? <section className="outbound-page__mapping-section" aria-labelledby="outbound-step-fields">
            <div className="outbound-page__section-header"><div><h3 id="outbound-step-fields">3. 匹配系统字段</h3><p>左侧是系统字段，右侧选择工作簿来源列。自动匹配只是默认值，可逐项修改。</p></div></div>
            <div className="outbound-page__field-mapping-list">
              {importFieldDefinitions.map((field) => {
                const value = fields[field.key] ?? '';
                const automatic = value && selectedHeader.recommendedFields[field.key] === value;
                return <div className={`outbound-page__field-mapping-row${field.key === 'salesAmount' ? ' is-amount' : ''}`} key={field.key}>
                  <div><strong>{field.label}{field.required || field.key === 'salesAmount' ? <span aria-hidden className="outbound-page__required"> *</span> : null}</strong><small>{field.description}</small></div>
                  <Select ariaLabel={field.label} disabled={field.key === 'salesAmount' && quantityOnly} onValueChange={(nextValue) => changeField(field.key, nextValue)} options={[{ label: '不匹配', value: '' }, ...selectedHeader.columns.map((column) => ({ label: column, value: column }))]} placeholder="请选择来源列" value={value} />
                  <StatusBadge label={value ? automatic ? '系统建议，已确认' : '手动选择' : field.required || field.key === 'salesAmount' && !quantityOnly ? '需要选择' : '本次不导入'} status={value ? 'success' : field.required || field.key === 'salesAmount' && !quantityOnly ? 'warning' : 'disabled'} size="sm" />
                </div>;
              })}
            </div>
          </section> : <FeedbackNotice tone="warning" title="请选择表头行">所选工作表没有自动建议，但仍可从表头行列表中手动选择。</FeedbackNotice>}
          <div className="outbound-page__amount-decision" aria-label="金额导入方式">
            <div><h3>金额导入</h3><p>本次选择会随导入记录保存。</p></div>
            <SegmentedControl ariaLabel="金额导入方式" onValueChange={changeAmountImportMode} options={amountImportModeOptions} value={amountImportMode} />
            {!quantityOnly ? <label className="outbound-page__field"><span>金额口径</span><Select ariaLabel="金额口径" onValueChange={(value) => { setAmountGranularity(value as AmountGranularity); invalidatePreview(); }} options={amountGranularityOptions} placeholder="请选择金额口径" value={amountGranularity} /></label> : null}
            {quantityOnly
              ? <FeedbackNotice tone="warning" title="仅导入数量">销售数据只增加出库量。</FeedbackNotice>
              : fields.salesAmount && amountGranularity
                ? <FeedbackNotice tone="success" title="金额已设置">“{fields.salesAmount}”{amountGranularity === 'package' ? '按包裹计入' : '按行计入'}。</FeedbackNotice>
                : <FeedbackNotice tone="warning" title="金额未设置">选择来源列与口径后继续。</FeedbackNotice>}
          </div>
          {selectedHeader?.sampleRows.length ? <section className="outbound-page__mapping-section" aria-label="工作表样例">
            <h3>样例数据</h3>
            <DataTable columns={sampleColumns} density="compact" emptyState={{ title: '没有样例数据', description: '所选表头行之后没有数据行。' }} preferenceKey="outbound-import.workbook-sample" rowKey="_sampleId" rows={selectedHeader.sampleRows.map((row, index) => ({ ...row, _sampleId: `sample-${index}` })) as Array<Record<string, unknown>>} />
          </section> : null}
          <div className="outbound-page__check-bar"><div><strong>4. 检查并确认</strong><span>{canGeneratePreview ? '检查只生成核对结果；在确认窗口提交后才会写入正式数据。' : '完成必填字段与金额设置后即可检查。'}</span></div><Button disabled={!canGeneratePreview} leadingIcon={<FileUp aria-hidden size={16} />} loading={loading && Boolean(inspection)} loadingLabel="正在检查数据" onClick={() => void runPreview()} variant="primary">检查数据</Button></div>
        </div> : null}
      </section> : (
        <section className="outbound-page__panel">
          <div className="outbound-page__section-header">
            <div>
              <h2>历史导入</h2>
              <p>请从销售数据导入中心选择一次导入；这里不会展示源文件行、签名或敏感标识字段。</p>
            </div>
            <Button onClick={() => navigateOutboundImport('/sales/data-import')}>返回导入</Button>
          </div>
        </section>
      )}

      {preview ? (
        <section className="outbound-page__panel">
          <div className="outbound-page__section-header">
            <div>
              <h2>最近导入</h2>
              <p>{preview.sourceFilename} / {preview.settlementMonth ?? '未选择月份'} / {preview.warehouse.name} / {periodText(preview)} / 有效 {preview.rowCount} 行。</p>
            </div>
            {preview.status === 'confirmed' || (preview.status === 'previewed' && preview.confirmable) ? (
              <Button onClick={() => setPreviewOpen(true)} variant="primary">{canImport && preview.status !== 'confirmed' ? '打开确认窗口' : '查看任务摘要'}</Button>
            ) : null}
          </div>
        </section>
      ) : !canImport ? (
        <EmptyState
          description="请返回销售数据导入中心，从历史导入中选择一次导入查看。"
          title="尚未选择历史导入"
        />
      ) : null}

      <ImportPreviewWindow
        canRepreview={Boolean(sourceFile)}
        canWrite={canImport}
        confirming={confirming}
        embedded={embedded}
        onClose={closePreviewWindow}
        onConfirm={(confirmedPendingGoodsCodes) => void runConfirm(confirmedPendingGoodsCodes)}
        onRepreview={() => void runPreview()}
        onSourceTypeChange={setSourceType}
        open={previewOpen}
        preview={preview}
        quantityOnly={Boolean(preview?.mapping?.quantityOnly)}
        repreviewing={loading && previewOpen && Boolean(preview)}
        sourceType={sourceType}
      />
      {canImport ? <MatchedMappingsDrawer onClose={() => setMappingDrawerOpen(false)} open={mappingDrawerOpen} /> : null}
    </div>
  ) : (
    <div className="outbound-page">
      <NoPermissionState description="当前角色不能查看仓库出库导入" requiredPermission={viewPermission} />
    </div>
  );

  return content;
}

export function OutboundImportPage({ route }: { route?: RouteDefinition }) {
  const restoreBatchId = new URLSearchParams(window.location.search).get('batchId')?.trim() ?? '';
  return (
    <AppShell activeCenter={route?.centerId ?? 'sales'} activePage={route?.pageId ?? 'sales-volume'} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <OutboundImportWorkspace key={restoreBatchId || '__new__'} restoreBatchId={restoreBatchId} route={route} />
    </AppShell>
  );
}
