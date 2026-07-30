import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eye, FileUp, RefreshCw } from 'lucide-react';
import { AppShell, Button, DataTable, DatePicker, DetailDrawer, EmptyState, ErrorState, FeedbackNotice, KpiCard, LoadingState, NoPermissionState, PageHeader, Select, SegmentedControl, StatusBadge, notification } from '@ds';
import type { Column } from '@ds/components';
import { getRuntimePermissions, hasAnyPermission } from '@lib/permission';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  confirmOutboundImport,
  getOutboundImportBatch,
  previewOutboundImportFile,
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
  sourceType
}: {
  canRepreview: boolean;
  canWrite: boolean;
  confirming: boolean;
  embedded?: boolean;
  onSourceTypeChange: (value: OutboundSourceType) => void;
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onRepreview: () => void;
  preview: OutboundImportPreview | null;
  repreviewing: boolean;
  sourceType: OutboundSourceType;
}) {
  const sourceTypeChanged = preview ? previewSourceType(preview) !== sourceType : false;
  const autoCreatableSkuCount = preview?.autoCreatableSkuCodes?.length ?? 0;
  const blockedSkuCount = preview?.blockedSkuCodes?.length ?? 0;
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
          label={sourceTypeChanged ? '导入设定已变更，需重新检查' : preview.status === 'confirmed' ? '批次已确认' : blockedSkuCount > 0 ? `${blockedSkuCount} 个货品编号需人工处理` : autoCreatableSkuCount > 0 ? `将自动创建 ${autoCreatableSkuCount} 个待校正货品` : '全部匹配，可导入'}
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
              ? '确认导入时会自动建立停用的待校正货品，并保留原始货品编号；电商负责人需在货品中心校正货品编号和组成产品。'
              : '当前批次已全部匹配。最终确认是唯一会正式写入出库记录的操作。'}
      </div>
      <div className="outbound-page__actions">
        {canWrite && canRepreview ? <Button leadingIcon={<RefreshCw aria-hidden size={16} />} loading={repreviewing} loadingLabel="正在重新检查" onClick={onRepreview}>重新检查</Button> : null}
        {canWrite ? (
          <Button disabled={preview.status === 'confirmed' || !preview.confirmable || sourceTypeChanged} leadingIcon={<CheckCircle2 aria-hidden size={16} />} loading={confirming} loadingLabel="正在确认" onClick={onConfirm} variant="primary">确认导入</Button>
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
              导入时以页面选择的仓库优先；未选择仓库时，后端会按文件名识别模板和仓库。当前文件名识别关键字包括“润佳/山药米饮”和“郴州/豆奶/景发”，仓库主数据用于确认最终仓库名称。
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
  const importRoot = '/inventory/outbound/import';
  const canImport = hasAnyPermission(['outbound.import', 'inventory.manage', 'salesData.import']);
  const canView = canImport || hasAnyPermission(['outbound.view', 'inventory.view', 'salesData.view']);
  const inputRef = useRef<HTMLInputElement>(null);
  const [sourceType, setSourceType] = useState<OutboundSourceType>('manual_order');
  const [settlementMonth, setSettlementMonth] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [warehouseLoading, setWarehouseLoading] = useState(false);
  const [warehouseError, setWarehouseError] = useState<string | null>(null);
  const [sourceFilename, setSourceFilename] = useState('');
  const [sourceFile, setSourceFile] = useState<File | null>(null);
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
  const canGeneratePreview = Boolean(sourceFile && settlementMonth && warehouseId) && !loading;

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
    setPreview(null);
    setPreviewOpen(false);
    setSourceType('manual_order');
    setSourceFilename(file.name);
    setSourceFile(file);
    setMessage(`已选择 ${file.name}，点击检查文件后由系统读取原档工作表。`);
    if (inputRef.current) {
      inputRef.current.value = '';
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
    setLoading(true);
    setMessage('正在上传并检查原始文件；检查不会写入正式出库记录。');
    const operation = beginAppOperation('正在上传并检查出库文件', { dedupeKey: 'outbound-import-preview' });
    try {
      const response = await previewOutboundImportFile({ sourceFilename, file: sourceFile, warehouseId, settlementMonth, sourceType });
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
    } catch (error) {
      const errorMessage = getApiErrorMessage(error, '出库导入检查失败，请检查文件名、权限或模板。');
      setPreview(null);
      setPreviewOpen(false);
      setMessage(errorMessage);
      operation.dismiss();
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-preview' });
    } finally {
      setLoading(false);
    }
  }

  async function runConfirm() {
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
      const response = await confirmOutboundImport(preview.batchId);
      setPreview(response.data);
      setMessage(`出库导入完成：新增 ${response.data.insertedRows ?? 0} 行，覆盖 ${response.data.supersededRows ?? 0} 行。`);
      operation.update({ message: `出库导入完成：新增 ${response.data.insertedRows ?? 0} 行，覆盖 ${response.data.supersededRows ?? 0} 行。`, tone: 'success' });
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
          <p>{canImport ? '选择月份、仓库和 xlsx 原档后检查；确认前不会写入正式出库记录。' : '当前仅可查看已恢复的出库导入。'}</p>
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
      {canImport ? <section className="outbound-page__panel">
        <div className="outbound-page__section-header">
          <div>
            <h2>导入设置</h2>
            <p>这些设定随本次文件一起进入系统检查；仓库以页面选择为准，文件模板由 xlsx 原档识别。</p>
          </div>
          <StatusBadge label="未匹配不可导入" status="locked" size="sm" />
        </div>
        <div className="outbound-page__batch-grid">
          <label className="outbound-page__field">
            <span>数据月份</span>
            <DatePicker ariaLabel="数据月份" mode="month" onValueChange={setSettlementMonth} value={settlementMonth} />
          </label>
          <label className="outbound-page__field">
            <span>月份起止时间</span>
            <output aria-label="月份起止时间" className="ds-input outbound-page__period-output">{monthRangeText(settlementMonth)}</output>
          </label>
          <label className="outbound-page__field">
            <span>导入仓库</span>
            <Select
              ariaLabel="导入仓库"
              loading={warehouseLoading}
              loadingLabel="加载仓库中"
              onValueChange={setWarehouseId}
              options={warehouseOptions}
              placeholder={warehouseError ? '仓库加载失败' : '选择导入仓库'}
              value={warehouseId}
            />
          </label>
        </div>
        <div className="outbound-page__upload-row">
          <Button leadingIcon={<Eye aria-hidden size={16} />} onClick={() => setMappingDrawerOpen(true)}>查看已匹配映射</Button>
          <Button leadingIcon={<FileUp aria-hidden size={16} />} onClick={() => inputRef.current?.click()}>选择 xlsx 文件</Button>
          <input
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label="选择仓库出库 xlsx 文件"
            className="outbound-page__file-input"
            onChange={(event) => void readWorkbook(event)}
            ref={inputRef}
            type="file"
          />
          <Button disabled={!canGeneratePreview} leadingIcon={<FileUp aria-hidden size={16} />} loading={loading && !previewOpen} loadingLabel="正在检查文件" onClick={() => void runPreview()} variant="primary">检查文件</Button>
          <span className="ds-value ds-value--muted">{sourceFilename || '尚未选择文件'}</span>
        </div>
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
      ) : (
        <EmptyState
          description={canImport ? '完成数据月份、月份起止时间、仓库和 xlsx 文件选择后，会展示仓库、发货日期、跳过行、覆盖影响和未匹配清单。' : '请返回销售数据导入中心，从历史导入中选择一次导入查看。'}
          title={canImport ? '等待检查文件' : '尚未选择历史导入'}
        />
      )}

      <ImportPreviewWindow
        canRepreview={Boolean(sourceFile)}
        canWrite={canImport}
        confirming={confirming}
        embedded={embedded}
        onClose={closePreviewWindow}
        onConfirm={() => void runConfirm()}
        onRepreview={() => void runPreview()}
        onSourceTypeChange={setSourceType}
        open={previewOpen}
        preview={preview}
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
    <AppShell activeCenter={route?.centerId ?? 'inventory'} activePage={route?.pageId ?? 'outbound-import'} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <OutboundImportWorkspace key={restoreBatchId || '__new__'} restoreBatchId={restoreBatchId} route={route} />
    </AppShell>
  );
}
