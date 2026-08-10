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
  listWarehouseShopMappings,
  type WarehouseShopMappingRecord
} from '../../api/services/platformShops';
import './OutboundPages.css';

type MappingTabKey = 'sku' | 'shop' | 'warehouse';
type AmountGranularity = '' | 'line' | 'package';

interface ShopMappingRow extends Record<string, unknown> {
  id: string;
  sourceShopValue: string;
  warehouseName: string;
  systemShop: string;
  systemShopCode: string;
  platform: string;
  status: string;
}

const mappingTabOptions = [
  { label: '货品编号匹配', value: 'sku' },
  { label: '店铺匹配', value: 'shop' },
  { label: '仓库匹配', value: 'warehouse' }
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
  { key: 'salesAmount', label: '销售金额', description: '与出库数量一同进入销售数据', required: true },
  { key: 'shippingAddress', label: '合并地域', description: '一个字段包含省市区时使用，由服务器拆分和标准化' },
  { key: 'shippingProvince', label: '收货省份', description: '结构化省份列，由服务器标准化' },
  { key: 'shippingCity', label: '收货城市', description: '结构化城市列，由服务器结合省份识别' },
  { key: 'shippingDistrict', label: '收货区县', description: '结构化区县列，用于精确到区县' }
];

const sampleFieldOrder: OutboundImportFieldKey[] = ['orderNo', 'shopName', 'skuCode', 'productName', 'quantity', 'salesAmount', 'shippedAt'];
const regionFieldOrder: OutboundImportFieldKey[] = ['shippingProvince', 'shippingCity', 'shippingDistrict', 'shippingAddress'];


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
  { key: 'warehouseName', title: '来源仓库', width: 200 },
  { key: 'sourceShopValue', title: '来源店铺字段值', width: 220 },
  { key: 'systemShop', title: '系统店铺', width: 220 },
  { key: 'systemShopCode', title: '系统店铺编码', width: 180 },
  { key: 'platform', title: '平台', width: 140 },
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
  open,
  onClose,
  onConfirm,
  onRepreview,
  preview,
  repreviewing
}: {
  canRepreview: boolean;
  canWrite: boolean;
  confirming: boolean;
  embedded?: boolean;
  open: boolean;
  onClose: () => void;
  onConfirm: (confirmedPendingGoodsCodes: string[]) => void;
  onRepreview: () => void;
  preview: OutboundImportPreview | null;
  repreviewing: boolean;
}) {
  const [confirmedPendingGoodsCodes, setConfirmedPendingGoodsCodes] = useState<string[]>([]);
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
        <KpiCard title="将替换原记录" value={preview.overwriteImpact.totalRows} format="quantity" status={preview.overwriteImpact.totalRows > 0 ? 'warning' : 'normal'} unit="行" />
        <KpiCard title="原数据数量" value={preview.overwriteImpact.totalQuantity} format="quantity" unit="件" />
      </div>
      <section className="outbound-page__check-card" aria-label="出库导入检查结果">
        <div className="outbound-page__check-card-heading">
          <div>
            <h4>本次检查结果</h4>
            <p>{preview.sourceFilename} / {preview.batchId}</p>
          </div>
          <StatusBadge
            label={preview.status === 'replaced' ? '已被后续导入替换' : preview.status === 'confirmed' ? '批次已确认' : blockedSkuCount > 0 ? `${blockedSkuCount} 个货品编号需人工处理` : autoCreatableSkuCount > 0 ? `${confirmedPendingGoodsCodes.length}/${autoCreatableSkuCount} 个待创建货品已确认` : '全部匹配，可导入'}
            status={preview.status === 'replaced' || preview.status === 'confirmed' ? 'locked' : blockedSkuCount > 0 ? 'danger' : autoCreatableSkuCount > 0 ? 'warning' : 'success'}
            size="sm"
          />
        </div>
        <dl className="outbound-page__check-details">
          <div><dt>数据范围</dt><dd>{preview.settlementMonth ?? '未选择'} · {periodText(preview)}</dd></div>
          <div><dt>仓库</dt><dd>{preview.warehouse.name}</dd></div>
          <div><dt>工作表／表头</dt><dd>{preview.mapping?.sheetName ?? '历史批次'} · {preview.mapping?.headerRow ? `第 ${preview.mapping.headerRow} 行` : '未保留'}</dd></div>
          <div className="outbound-page__check-details-wide"><dt>字段映射</dt><dd>{preview.mapping ? Object.entries(preview.mapping.fields).map(([key, value]) => `${importFieldLabel(key)}→${value}`).join('；') : '历史批次未保存字段映射'}</dd></div>
          <div className="outbound-page__check-details-result"><dt>金额识别</dt><dd><strong>{amountReceipt(preview).title}</strong><span>{amountReceipt(preview).body}</span></dd></div>
          {preview.region ? <div className="outbound-page__check-details-result"><dt>地域识别</dt><dd><strong>已识别 {preview.region.exact + preview.region.partial}/{preview.rowCount} 行</strong><span>精确到区县 {preview.region.exact} 行，识别到省市 {preview.region.partial} 行，待识别 {preview.region.ambiguous + preview.region.unmatched + preview.region.missing} 行；确认后只写入省市区快照（{preview.region.datasetVersion}）。</span></dd></div> : null}
          <div className="outbound-page__check-details-wide"><dt>处理状态</dt><dd>{preview.status === 'replaced'
            ? '该月明细已被后续上传替换，当前仅保留导入审计摘要。'
            : preview.status === 'confirmed'
            ? '该批次已确认，当前仅展示最终结果。'
            : blockedSkuCount > 0
                ? '存在跨仓、归档或身份歧义的货品编号，需先到货品中心处理。'
                : autoCreatableSkuCount > 0
                ? '逐条确认下方的新货品编号后，才能导入。'
                : '当前批次已全部匹配，最终确认后才会写入正式数据。'}</dd></div>
          {preview.settlementMonth ? <div className="outbound-page__check-details-wide"><dt>覆盖影响</dt><dd><strong>{preview.warehouse.name} · {preview.settlementMonth} 数据将整体替换</strong><span>确认后，该月只保留本文件的逐行销量、金额和地域事实；校验失败不会覆盖现有数据。</span></dd></div> : null}
          <div><dt>已跳过</dt><dd>空行 {preview.skippedRows.byReason.empty} / 无效值 {preview.skippedRows.byReason.na}</dd></div>
          <div><dt>仓库识别依据</dt><dd>{preview.warehouse.matchedBy}</dd></div>
        </dl>
      </section>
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
      <div className="outbound-page__actions">
        {canWrite && canRepreview ? <Button leadingIcon={<RefreshCw aria-hidden size={16} />} loading={repreviewing} loadingLabel="正在重新检查" onClick={onRepreview}>重新检查</Button> : null}
        {canWrite && preview.status !== 'replaced' ? (
          <Button disabled={preview.status === 'confirmed' || preview.status === 'replaced' || !preview.confirmable || !allPendingGoodsConfirmed} leadingIcon={<CheckCircle2 aria-hidden size={16} />} loading={confirming} loadingLabel="正在确认" onClick={() => onConfirm(confirmedPendingGoodsCodes)} variant="primary">{preview.status === 'confirmed' ? '已确认导入' : autoCreatableSkuCount > 0 ? `确认导入并创建 ${autoCreatableSkuCount} 个待校正货品` : '确认导入'}</Button>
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
      status={preview?.status === 'replaced' || preview?.status === 'confirmed' ? '历史只读' : '待确认'}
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
  const [shopMappings, setShopMappings] = useState<WarehouseShopMappingRecord[]>([]);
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
    void Promise.all([listSalesUnitWarehouseCodeMappings(), listWarehouseShopMappings(), listWarehouses({ includeArchived: true })])
      .then(([mappingResponse, shopMappingResponse, warehouseResponse]) => {
        if (!isMounted) {
          return;
        }
        setSkuMappings(mappingResponse.data);
        setShopMappings(shopMappingResponse.data);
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
    return shopMappings.map((mapping) => ({
      id: mapping.id,
      sourceShopValue: mapping.matchingCode,
      warehouseName: mapping.warehouseName,
      systemShop: mapping.shop,
      systemShopCode: mapping.shopCode,
      platform: mapping.platform,
      status: mapping.status
    }));
  }, [shopMappings]);

  const filteredSkuMappings = useMemo(
    () => skuMappings.filter((row) => keywordIncludes([row.shippingCode, row.warehouseName, row.salesUnitName, row.salesUnitId], keyword)),
    [keyword, skuMappings]
  );
  const filteredShopRows = useMemo(
    () => shopRows.filter((row) => keywordIncludes([row.sourceShopValue, row.warehouseName, row.systemShop, row.systemShopCode, row.platform, row.status], keyword)),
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
            <div className="outbound-page__mapping-note">
              这里展示库存来源文件中出现过并已确认的店铺字段值。未匹配值会在检查文件后进入冲突处理，由你选择对应的系统店铺。
            </div>
            <DataTable
              columns={shopMappingColumns}
              density="compact"
              emptyState={{ title: '暂无来源店铺匹配', description: keyword ? '没有符合当前关键字的店铺匹配。' : '检查库存来源文件后，未识别的店铺字段值会进入冲突处理。' }}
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
  const [amountGranularity, setAmountGranularity] = useState<AmountGranularity>('');
  const [recognitionSettingsOpen, setRecognitionSettingsOpen] = useState(false);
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
  const sampleColumns = useMemo<Array<Column<Record<string, unknown>>>>(() => {
    if (!selectedHeader) return [];
    const mappedColumns = sampleFieldOrder
      .map((key) => ({ key, column: fields[key] }))
      .filter((item): item is { key: OutboundImportFieldKey; column: string } => Boolean(item.column))
      .map(({ key, column }) => ({
      key: column,
      title: importFieldLabel(key),
      render: (row: Record<string, unknown>) => String(row[column] ?? '—')
    }));
    const regionColumns = regionFieldOrder.map((key) => fields[key]).filter((column): column is string => Boolean(column));
    const regionColumn: Column<Record<string, unknown>> | undefined = regionColumns.length > 0 ? {
      key: '_regionPreview',
      title: '收货地域',
      render: (row) => regionColumns.map((column) => String(row[column] ?? '').trim()).filter(Boolean).join(' / ') || '—'
    } : undefined;
    return [
      ...mappedColumns.slice(0, 2),
      ...(regionColumn ? [regionColumn] : []),
      ...mappedColumns.slice(2)
    ].slice(0, 8);
  }, [fields, selectedHeader]);
  const requiredMappingComplete = importFieldDefinitions.filter((field) => field.required).every((field) => Boolean(fields[field.key]));
  const regionMappingComplete = regionFieldOrder.some((key) => Boolean(fields[key]));
  const hasDuplicateMapping = Object.values(fields).filter(Boolean).some((value, index, values) => values.indexOf(value) !== index);
  const amountMappingComplete = Boolean(fields.salesAmount && amountGranularity);
  const recognitionComplete = Boolean(inspection && selectedHeader && requiredMappingComplete && regionMappingComplete && !hasDuplicateMapping && amountMappingComplete);
  const canGeneratePreview = Boolean(sourceFile && settlementMonth && warehouseId && recognitionComplete) && !loading;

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
    setFields(candidate?.recommendedFields ?? {});
    setAmountGranularity(candidate?.recommendedAmountGranularity ?? '');
    invalidatePreview();
  }

  function selectHeaderRow(value: string) {
    const nextHeader = selectedSheet?.headerCandidates.find((candidate) => candidate.rowNo === Number(value));
    setHeaderRow(nextHeader?.rowNo);
    setFields(nextHeader?.recommendedFields ?? {});
    setAmountGranularity(nextHeader?.recommendedAmountGranularity ?? '');
    invalidatePreview();
  }

  function changeField(key: OutboundImportFieldKey, value: string) {
    setFields((current) => ({ ...current, [key]: value }));
    if (key === 'salesAmount') {
      setAmountGranularity(value ? selectedHeader?.recommendedAmountGranularity ?? '' : '');
    }
    invalidatePreview();
  }

  function changeWarehouse(value: string) {
    setWarehouseId(value);
    setInspection(null);
    setSheetName('');
    setHeaderRow(undefined);
    setFields({});
    setAmountGranularity('');
    setRecognitionSettingsOpen(false);
    invalidatePreview();
    if (sourceFile && sourceFilename) {
      void inspectWorkbook(sourceFile, sourceFilename, value);
    }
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
        setAmountGranularity(restored.mapping?.amount.granularity ?? '');
        setSettlementMonth(restored.settlementMonth ?? '');
        setWarehouseId(restored.warehouse.id);
        setSourceFilename(restored.sourceFilename);
        if (!canImport) {
          setPreviewOpen(true);
          setMessage('已恢复历史导入；当前角色不能重新检查或确认导入。');
          return;
        }
        if (restored.status === 'confirmed' || restored.status === 'replaced') {
          setPreviewOpen(true);
          setMessage(restored.status === 'replaced' ? '已恢复被后续月度上传替换的批次；当前仅保留审计摘要。' : '已恢复已确认批次，仅供查看。');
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
    setAmountGranularity('');
    setRecognitionSettingsOpen(false);
    setSourceFilename(file.name);
    setSourceFile(file);
    setMessage(warehouseId ? '正在自动读取工作簿。' : `已选择 ${file.name}，选择导入仓库后将自动读取。`);
    if (inputRef.current) {
      inputRef.current.value = '';
    }
    if (warehouseId) {
      await inspectWorkbook(file, file.name, warehouseId);
    }
  }

  async function inspectWorkbook(file = sourceFile, filename = sourceFilename, targetWarehouseId = warehouseId) {
    if (!file || !filename) {
      setMessage('请先选择仓库出库 xlsx 文件。');
      return;
    }
    if (!targetWarehouseId) {
      setMessage('选择导入仓库后，系统会自动读取工作簿。');
      return;
    }
    setLoading(true);
    const revision = requestRevision.current + 1;
    requestRevision.current = revision;
    setMessage('正在读取工作簿结构；不会写入任何出库记录。');
    try {
      const response = await inspectOutboundImportFile({ sourceFilename: filename, warehouseId: targetWarehouseId, file });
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
      setAmountGranularity(firstHeader?.recommendedAmountGranularity ?? '');
      const nextFields = firstHeader?.recommendedFields ?? {};
      const nextRequiredComplete = importFieldDefinitions.filter((field) => field.required).every((field) => Boolean(nextFields[field.key]));
      const nextRegionComplete = regionFieldOrder.some((key) => Boolean(nextFields[key]));
      const nextValues = Object.values(nextFields).filter(Boolean);
      const nextDuplicate = nextValues.some((value, index) => nextValues.indexOf(value) !== index);
      const nextAmountComplete = Boolean(nextFields.salesAmount && firstHeader?.recommendedAmountGranularity);
      const needsAdjustment = !firstHeader || !nextRequiredComplete || !nextRegionComplete || nextDuplicate || !nextAmountComplete;
      setRecognitionSettingsOpen(needsAdjustment);
      setMessage(firstHeader ? needsAdjustment ? '工作簿已读取，请补充未识别的设置。' : '工作簿已自动识别，可以检查数据。' : '工作簿中没有可识别的表头行，请更换文件。');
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
    if (!regionMappingComplete) {
      setMessage('请匹配合并地域列，或分别匹配省、市、区列。');
      notification.warning('请完成收货地域匹配。', { dedupeKey: 'outbound-import-region-mapping-required' });
      return;
    }
    if (!fields.salesAmount) {
      setMessage('请为系统字段“销售金额”选择来源列。');
      notification.warning('请完成销售金额匹配。', { dedupeKey: 'outbound-import-amount-mapping-required' });
      return;
    }
    if (!amountGranularity) {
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
        sheetName,
        headerRow,
        fields,
        amountGranularity: amountGranularity || undefined,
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
      const completedMessage = `出库导入完成：写入 ${response.data.insertedRows ?? 0} 行，覆盖当前有效数据 ${response.data.supersededRows ?? 0} 行，清理旧明细 ${response.data.removedRows ?? 0} 行、旧批次 ${response.data.replacedBatchCount ?? 0} 个；${receipt.title}。`;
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
  }

  const content = canView ? (
    <div className={`outbound-page${embedded ? ' outbound-page--embedded' : ''}`}>
      {embedded ? (
        <div aria-label="出库导入说明" className="outbound-page__section-header">
          <p>{canImport ? '选择范围和 xlsx 文件，系统会自动读取。' : '当前仅可查看已恢复的出库导入。'}</p>
          {!canImport ? <StatusBadge label="历史只读" status="locked" size="sm" /> : null}
        </div>
      ) : (
        <PageHeader
          description={canImport ? '选择数据范围并上传 xlsx，系统会自动识别工作表和字段。' : '查看历史仓库出库导入；上传、重新检查和确认操作需要出库导入操作权限。'}
          status={canImport ? undefined : '历史只读'}
          title={route?.title ?? '仓库出库导入'}
        />
      )}
      {message ? <FeedbackNotice tone={loading || confirming ? 'loading' : 'info'}>{message}</FeedbackNotice> : null}
      {warehouseError ? <FeedbackNotice tone="warning" title="仓库列表暂不可用">{warehouseError}</FeedbackNotice> : null}
      {canImport ? <section className="outbound-page__panel outbound-page__import-flow">
        <div className="outbound-page__section-header">
          <div>
            <h2>导入出库数据</h2>
            <p>正常文件无需设置识别规则；遇到识别问题时再调整。</p>
          </div>
          <StatusBadge label="确认后写入" status="locked" size="sm" />
        </div>
        <ol aria-label="导入步骤" className="outbound-page__steps">
          <li className={sourceFile && settlementMonth && warehouseId ? 'is-complete' : 'is-current'}><span>1</span><div><strong>选择范围和文件</strong><small>月份、仓库、xlsx</small></div></li>
          <li className={recognitionComplete ? 'is-complete' : sourceFile ? 'is-current' : ''}><span>2</span><div><strong>自动识别</strong><small>仅异常时调整</small></div></li>
          <li className={preview ? 'is-complete' : canGeneratePreview ? 'is-current' : ''}><span>3</span><div><strong>检查并确认</strong><small>确认后写入</small></div></li>
        </ol>

        <section className="outbound-page__flow-section" aria-labelledby="outbound-step-upload">
          <div className="outbound-page__section-header">
            <div><h3 id="outbound-step-upload">1. 选择范围和文件</h3><p>文件选好后会自动读取。</p></div>
          </div>
          <div className="outbound-page__batch-grid">
            <label className="outbound-page__field"><span>数据月份</span><DatePicker ariaLabel="数据月份" mode="month" onValueChange={(value) => { setSettlementMonth(value); invalidatePreview(); }} value={settlementMonth} /></label>
            <label className="outbound-page__field"><span>导入仓库</span><Select ariaLabel="导入仓库" loading={warehouseLoading} loadingLabel="加载仓库中" onValueChange={changeWarehouse} options={warehouseOptions} placeholder={warehouseError ? '仓库加载失败' : '选择导入仓库'} value={warehouseId} /></label>
          </div>
          <div className="outbound-page__file-card">
            <div><strong>{sourceFilename || '选择出库工作簿'}</strong><span>{sourceFilename ? loading ? '正在读取并识别工作簿。' : inspection ? '已自动读取。' : '等待选择导入仓库。' : '支持 .xlsx。'}</span></div>
            <div className="outbound-page__upload-row">
              <Button leadingIcon={<FileUp aria-hidden size={16} />} onClick={() => inputRef.current?.click()}>{sourceFile ? '更换 xlsx 文件' : '选择 xlsx 文件'}</Button>
              <input accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="选择仓库出库 xlsx 文件" className="outbound-page__file-input" onChange={(event) => void readWorkbook(event)} ref={inputRef} type="file" />
              {sourceFile && warehouseId && !inspection && !loading ? <Button leadingIcon={<Eye aria-hidden size={16} />} onClick={() => void inspectWorkbook()}>重新读取</Button> : null}
            </div>
          </div>
        </section>
        {inspection ? <div className="outbound-page__mapping-workspace" aria-label="工作簿字段映射">
          <section className="outbound-page__recognition-summary" aria-label="自动识别结果">
            <div className="outbound-page__section-header">
              <div><h3>2. 自动识别结果</h3><p>{sheetName} · 第 {headerRow ?? '—'} 行表头</p></div>
              <StatusBadge label={recognitionComplete ? '识别完成' : '需要调整'} status={recognitionComplete ? 'success' : 'warning'} size="sm" />
            </div>
            <dl className="outbound-page__recognition-details">
              <div><dt>业务字段</dt><dd>{importFieldDefinitions.filter((field) => field.required && fields[field.key]).length}/{importFieldDefinitions.filter((field) => field.required).length} 已识别</dd></div>
              <div><dt>销售金额</dt><dd>{fields.salesAmount ? `${fields.salesAmount} · ${amountGranularity === 'package' ? '按包裹' : amountGranularity === 'line' ? '按行' : '待确认口径'}` : '未识别'}</dd></div>
              <div><dt>收货地域</dt><dd>{regionFieldOrder.map((key) => fields[key]).filter(Boolean).join(' / ') || '未识别'}</dd></div>
            </dl>
            <div className="outbound-page__recognition-actions">
              <Button leadingIcon={<Eye aria-hidden size={16} />} onClick={() => setRecognitionSettingsOpen((open) => !open)}>{recognitionSettingsOpen ? '收起识别设置' : '调整识别'}</Button>
              {recognitionSettingsOpen ? <Button onClick={() => setMappingDrawerOpen(true)}>查看已有规则</Button> : null}
            </div>
          </section>
          {recognitionSettingsOpen ? <div className="outbound-page__recognition-settings" aria-label="识别设置">
          <div className="outbound-page__section-header">
            <div><h3>识别设置</h3><p>只在自动识别不正确时修改。</p></div>
            <StatusBadge label={hasDuplicateMapping ? '存在重复映射' : requiredMappingComplete && regionMappingComplete ? '业务与地域字段已映射' : '请完成必填与地域映射'} status={hasDuplicateMapping ? 'danger' : requiredMappingComplete && regionMappingComplete ? 'success' : 'warning'} size="sm" />
          </div>
          <div className="outbound-page__workbook-grid">
            <label className="outbound-page__field"><span>工作表</span><Select ariaLabel="工作表" onValueChange={selectSheet} options={inspection.sheets.map((sheet) => ({ label: sheet.name, value: sheet.name }))} value={sheetName} /></label>
            <label className="outbound-page__field"><span>表头行</span><Select ariaLabel="表头行" onValueChange={selectHeaderRow} options={(selectedSheet?.headerCandidates ?? []).map((candidate) => ({ label: `${candidate.matchLevel === 'recommended' ? '建议 · ' : '手动 · '}第 ${candidate.rowNo} 行：${candidate.columns.slice(0, 3).join(' / ')}`, value: String(candidate.rowNo) }))} placeholder="选择表头所在行" value={headerRow ? String(headerRow) : ''} /></label>
          </div>
          {selectedHeader ? <section className="outbound-page__mapping-section" aria-labelledby="outbound-step-fields">
            <div className="outbound-page__section-header"><div><h3 id="outbound-step-fields">字段映射</h3><p>系统字段对应工作簿中的来源列。</p></div></div>
            <div className="outbound-page__field-mapping-list">
              {importFieldDefinitions.map((field) => {
                const value = fields[field.key] ?? '';
                const automatic = value && selectedHeader.recommendedFields[field.key] === value;
                return <div className={`outbound-page__field-mapping-row${field.key === 'salesAmount' ? ' is-amount' : ''}`} key={field.key}>
                  <div><strong>{field.label}{field.required || field.key === 'salesAmount' ? <span aria-hidden className="outbound-page__required"> *</span> : null}</strong><small>{field.description}</small></div>
                  <Select ariaLabel={field.label} onValueChange={(nextValue) => changeField(field.key, nextValue)} options={[{ label: '不匹配', value: '' }, ...selectedHeader.columns.map((column) => ({ label: column, value: column }))]} placeholder="请选择来源列" value={value} />
                  <StatusBadge label={value ? automatic ? '系统建议，已确认' : '手动选择' : field.required ? '需要选择' : '本次不导入'} status={value ? 'success' : field.required ? 'warning' : 'disabled'} size="sm" />
                </div>;
              })}
            </div>
          </section> : <FeedbackNotice tone="warning" title="请选择表头行">所选工作表没有自动建议，但仍可从表头行列表中手动选择。</FeedbackNotice>}
          <div className="outbound-page__amount-decision" aria-label="金额设置">
            <div><h3>金额设置</h3><p>销量和销售金额会在同一次月度替换中写入。</p></div>
            <label className="outbound-page__field"><span>金额口径</span><Select ariaLabel="金额口径" onValueChange={(value) => { setAmountGranularity(value as AmountGranularity); invalidatePreview(); }} options={amountGranularityOptions} placeholder="请选择金额口径" value={amountGranularity} /></label>
            {fields.salesAmount && amountGranularity
              ? <FeedbackNotice tone="success" title="金额已设置">“{fields.salesAmount}”{amountGranularity === 'package' ? '按包裹计入' : '按行计入'}。</FeedbackNotice>
              : <FeedbackNotice tone="warning" title="金额未设置">选择来源列与口径后继续。</FeedbackNotice>}
          </div>
          {selectedHeader?.sampleRows.length ? <section className="outbound-page__mapping-section" aria-label="工作表样例">
            <div className="outbound-page__section-header"><div><h3>样例数据</h3><p>按已匹配的关键字段排序，便于在检查前快速核对。</p></div></div>
            <DataTable columns={sampleColumns} density="compact" emptyState={{ title: '没有样例数据', description: '所选表头行之后没有数据行。' }} preferenceKey="outbound-import.workbook-sample" rowKey="_sampleId" rows={selectedHeader.sampleRows.map((row, index) => ({ ...row, _sampleId: `sample-${index}` })) as Array<Record<string, unknown>>} />
          </section> : null}
          </div> : null}
          <div className="outbound-page__check-bar"><div><strong>3. 检查并确认</strong><span>{canGeneratePreview ? '先检查结果，确认后才会写入数据。' : '请调整未识别的必填设置。'}</span></div><Button disabled={!canGeneratePreview} leadingIcon={<FileUp aria-hidden size={16} />} loading={loading && Boolean(inspection)} loadingLabel="正在检查数据" onClick={() => void runPreview()} variant="primary">检查数据</Button></div>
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

      {!preview && !canImport ? (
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
        open={previewOpen}
        preview={preview}
        repreviewing={loading && previewOpen && Boolean(preview)}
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
