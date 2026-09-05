import { useEffect, useMemo, useState } from 'react';
import { AppShell, Button, ConfirmDialog, DataTable, ErrorState, FeedbackNotice, Input, KpiCard, LoadingState, Modal, NoPermissionState, OperationNotification, PageHeader, SectionHeader, SegmentedControl, Select, StatusBadge } from '@ds';
import type { Column } from '@ds';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { ApiError } from '../../api/client';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { getOutboundImportBatch, recheckOutboundImport, type OutboundImportPreview } from '../../api/services/outbound';
import {
  confirmSalesUnitWarehouseCodes,
  previewSalesUnitWarehouseCodes,
  type SalesUnitWarehouseCodePreviewRow
} from '../../api/services/products';
import { createPlatformShop, createWarehouseShopMapping, listPlatformShops, type PlatformShopRecord } from '../../api/services/platformShops';
import { getRuntimePermissions, hasAnyPermission, usePermission } from '../../lib/permission';
import './OutboundPages.css';

type ConflictKind = 'sku' | 'shop' | 'field';
type ConflictFilter = 'all' | ConflictKind;

interface ConflictRow extends Record<string, unknown> {
  id: string;
  kind: ConflictKind;
  kindLabel: string;
  subject: string;
  context: string;
  value: string;
  message: string;
  skuCode?: string;
  productName?: string;
  rawShopName?: string;
}

type SkuResolution =
  | { status: 'existing'; message: string; previewRow: SalesUnitWarehouseCodePreviewRow }
  | { status: 'create'; message: string; previewRow: SalesUnitWarehouseCodePreviewRow }
  | { status: 'blocked'; message: string };

type ResolutionDialog =
  | { kind: 'sku-existing'; row: ConflictRow; previewRow: SalesUnitWarehouseCodePreviewRow }
  | { kind: 'sku-create'; row: ConflictRow; previewRow: SalesUnitWarehouseCodePreviewRow }
  | { kind: 'shop-existing'; row: ConflictRow; shop: PlatformShopRecord }
  | { kind: 'shop-create'; row: ConflictRow };

type ShopCreateForm = {
  shopCode: string;
  shop: string;
  shopType: 'self_operated' | 'dealer';
  platform: string;
  channel: string;
};

function outboundBatchStatusLabel(status: OutboundImportPreview['status']) {
  return ({
    previewed: '待确认',
    confirming: '正在确认',
    processing: '正在导入',
    reconciling: '正在核对',
    confirmed: '已确认',
    replaced: '已被后续导入替换',
    voided: '已作废'
  } as Record<string, string>)[status] ?? '历史只读';
}

const filterOptions = [
  { label: '全部', value: 'all' },
  { label: '货品编号', value: 'sku' },
  { label: '店铺', value: 'shop' },
  { label: '字段校验', value: 'field' }
];

const CREATE_PENDING_SALES_UNIT_WARNINGS = new Set([
  '未匹配到现有货品，确认后将创建待校正货品并绑定货品编号',
  '未匹配到现有货品，确认后将建立待校正货品（历史兼容记录）并绑定货品编号'
]);

function errorMessage(error: unknown, fallback: string) {
  return getApiErrorMessage(error, fallback);
}

function hasBlockingWarehouseCodeWarnings(row: SalesUnitWarehouseCodePreviewRow) {
  const warnings = row.warnings ?? [];
  if (warnings.length === 0) {
    return false;
  }
  return !(
    row.action === 'create' &&
    row.next?.createSalesUnit === true &&
    row.next?.unmatchedSalesUnit !== true &&
    warnings.length === 1 &&
    CREATE_PENDING_SALES_UNIT_WARNINGS.has(warnings[0])
  );
}

const baseConflictColumns: Array<Column<ConflictRow>> = [
  {
    key: 'kindLabel',
    title: '类型',
    width: 120,
    render: (row) => (
      <StatusBadge
        label={row.kindLabel}
        size="sm"
        status={row.kind === 'field' ? 'danger' : row.kind === 'shop' ? 'warning' : 'pending'}
      />
    )
  },
  { key: 'subject', title: '冲突项', width: 190 },
  { key: 'context', title: '来源', width: 180 },
  { key: 'value', title: '原始值', width: 180 },
  { key: 'message', title: '处理说明' }
];

function conflictRows(batch: OutboundImportPreview): ConflictRow[] {
  const skuRows = (batch.unmatchedSkuMappings ?? []).map((mapping) => ({
    id: `sku:${mapping.skuCode}`,
    kind: 'sku' as const,
    kindLabel: '货品编号',
    subject: mapping.skuCode,
    context: batch.warehouse.name,
    value: mapping.productName,
    message: '需要绑定现有货品或建立待校正货品。',
    skuCode: mapping.skuCode,
    productName: mapping.productName
  }));
  const shopRows = batch.unmatchedShops.map((rawShopName) => ({
    id: `shop:${rawShopName}`,
    kind: 'shop' as const,
    kindLabel: '店铺',
    subject: '来源店铺待匹配',
    context: batch.warehouse.name,
    value: rawShopName,
    message: '需要把库存来源字段值匹配到系统店铺。',
    rawShopName
  }));
  const fieldRows = batch.validationErrors.map((error, index) => ({
    id: `field:${error.rowNo}:${error.field}:${index}`,
    kind: 'field' as const,
    kindLabel: '字段校验',
    subject: `第 ${error.rowNo} 行 / ${error.field}`,
    context: batch.sourceFilename,
    value: error.value === undefined || error.value === null ? '空值' : String(error.value),
    message: error.message
  }));
  return [...skuRows, ...shopRows, ...fieldRows];
}

function batchIdFromLocation() {
  return new URLSearchParams(window.location.search).get('batchId')?.trim() ?? '';
}

function OutboundImportConflictPageForBatch({ route, batchId }: { route?: RouteDefinition; batchId: string }) {
  const viewPermission = route?.permission ?? 'outbound.view';
  const importRoot = '/sales/volume';
  const canManage = hasAnyPermission(['outbound.import', 'inventory.manage', 'salesData.import']);
  const canView = canManage || hasAnyPermission(['outbound.view', 'inventory.view', 'salesData.view']);
  const canResolveSku = usePermission('salesUnit.edit');
  const canCreateShop = usePermission('platformShop.manage');
  const permissions = getRuntimePermissions();
  const [batch, setBatch] = useState<OutboundImportPreview | null>(null);
  const [filter, setFilter] = useState<ConflictFilter>('all');
  const [loading, setLoading] = useState(Boolean(batchId && canView));
  const [loadError, setLoadError] = useState<{ title: string; message: string } | null>(null);
  const [shops, setShops] = useState<PlatformShopRecord[]>([]);
  const [shopSelections, setShopSelections] = useState<Record<string, string>>({});
  const [skuResolutions, setSkuResolutions] = useState<Record<string, SkuResolution>>({});
  const [resolvedRows, setResolvedRows] = useState<Set<string>>(() => new Set());
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [dialog, setDialog] = useState<ResolutionDialog | null>(null);
  const [shopCreateForm, setShopCreateForm] = useState<ShopCreateForm>({ shopCode: '', shop: '', shopType: 'dealer', platform: '其他平台', channel: 'manual' });
  const [actionError, setActionError] = useState<string | null>(null);
  const rows = useMemo(
    () =>
      batch
        ? conflictRows(batch).map((row) => ({
            ...row,
            message: resolvedRows.has(row.id) ? '待重新检查' : row.skuCode && skuResolutions[row.id] ? skuResolutions[row.id].message : row.message
          }))
        : [],
    [batch, resolvedRows, skuResolutions]
  );
  const visibleRows = useMemo(() => (filter === 'all' ? rows : rows.filter((row) => row.kind === filter)), [filter, rows]);
  const confirmed = batch?.status === 'confirmed';
  const writable = canManage && batch?.status === 'previewed' && batch.recheckable === true;
  const activeShopOptions = useMemo(
    () =>
      shops
        .filter((shop) => shop.status !== '已归档' && shop.status !== 'archived')
        .map((shop) => ({ label: `${shop.platform} / ${shop.shop} / ${shop.shopCode}`, value: shop.id })),
    [shops]
  );

  useEffect(() => {
    if (!canView || !batchId) {
      setLoading(false);
      return undefined;
    }
    let mounted = true;
    setLoading(true);
    setLoadError(null);
    void getOutboundImportBatch(batchId)
      .then((response) => {
        if (mounted) {
          setBatch(response.data);
        }
      })
      .catch((error) => {
        if (!mounted) {
          return;
        }
        const message = errorMessage(error, '导入加载失败，请稍后重试。');
        setLoadError({ title: message === '找不到这次导入。' ? '找不到这次导入' : '导入加载失败', message });
        notifyApiError(error, message, { dedupeKey: `outbound-conflict-load-${batchId}` });
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [batchId, canView]);

  useEffect(() => {
    if (!canManage || confirmed || !batch?.unmatchedShops.length) {
      return undefined;
    }
    let mounted = true;
    void listPlatformShops()
      .then((response) => {
        if (!mounted) {
          return;
        }
        const activeShops = response.data.filter((shop) => shop.status !== '已归档' && shop.status !== 'archived');
        setShops(activeShops);
        const firstShopId = activeShops[0]?.id ?? '';
        setShopSelections((current) => {
          const next = { ...current };
          for (const rawShopName of batch.unmatchedShops) {
            next[rawShopName] ||= firstShopId;
          }
          return next;
        });
      })
      .catch((error) => {
        if (mounted) {
          const message = errorMessage(error, '店铺列表加载失败，请稍后重试。');
          setActionError(message);
          notifyApiError(error, message, { dedupeKey: `outbound-conflict-shops-${batch?.batchId ?? batchId}` });
        }
      });
    return () => {
      mounted = false;
    };
  }, [batch, batchId, canManage, confirmed]);

  async function prepareSkuResolution(row: ConflictRow) {
    if (!batch || !row.skuCode || !row.productName) {
      return;
    }
    setBusyRowId(row.id);
    setActionError(null);
    try {
      const response = await previewSalesUnitWarehouseCodes([
        { rowNo: 1, productName: row.productName, shippingCode: row.skuCode, warehouseName: batch.warehouse.name }
      ]);
      const previewRow = response.data.rows[0];
      const errorMessage = previewRow?.errors?.[0];
      if (!previewRow || previewRow.action === 'error' || errorMessage) {
        setSkuResolutions((current) => ({
          ...current,
          [row.id]: { status: 'blocked', message: errorMessage ?? '当前匹配不唯一或目标不可用，不能自动选择。' }
        }));
        return;
      }
      const warnings = previewRow.warnings ?? [];
      if (previewRow.action !== 'create' || hasBlockingWarehouseCodeWarnings(previewRow)) {
        setSkuResolutions((current) => ({
          ...current,
          [row.id]: {
            status: 'blocked',
            message: warnings.length > 0 ? `需要人工复核：${warnings.join('；')}` : '当前操作会修改已有货品编号，请前往货品中心人工复核。'
          }
        }));
        return;
      }
      if (previewRow.next?.createSalesUnit === true && previewRow.next?.unmatchedSalesUnit !== true) {
        setSkuResolutions((current) => ({ ...current, [row.id]: { status: 'create', message: '未找到可绑定货品', previewRow } }));
        setDialog({ kind: 'sku-create', row, previewRow });
        return;
      }
      if (previewRow.next?.salesUnitId && previewRow.next?.unmatchedSalesUnit !== true) {
        setSkuResolutions((current) => ({
          ...current,
          [row.id]: {
            status: 'existing',
            message: previewRow.next?.formalSalesUnit === true ? '发现唯一同名正式货品' : '发现同名待校正货品（历史兼容）',
            previewRow
          }
        }));
        setDialog({ kind: 'sku-existing', row, previewRow });
        return;
      }
      setSkuResolutions((current) => ({
        ...current,
        [row.id]: { status: 'blocked', message: '当前匹配不唯一或目标不可用，不能自动选择。' }
      }));
    } catch (error) {
      const message = errorMessage(error, '货品编号匹配检查失败，请稍后重试。');
      setSkuResolutions((current) => ({ ...current, [row.id]: { status: 'blocked', message } }));
      notifyApiError(error, message, { dedupeKey: `outbound-conflict-sku-${row.id}` });
    } finally {
      setBusyRowId(null);
    }
  }

  async function confirmResolution() {
    if (!dialog) {
      return;
    }
    if (dialog.kind === 'sku-create' && (!batch || !dialog.row.skuCode || !dialog.row.productName)) {
      setActionError('商品信息已失效，请重新检查后再确认。');
      return;
    }
    setBusyRowId(dialog.row.id);
    setActionError(null);
    const operation = beginAppOperation('正在更新导入冲突的主数据', { dedupeKey: `outbound-conflict-resolve-${dialog.row.id}` });
    try {
      if (dialog.kind === 'sku-existing') {
        await confirmSalesUnitWarehouseCodes([dialog.previewRow]);
      } else if (dialog.kind === 'sku-create') {
        const response = await previewSalesUnitWarehouseCodes([
          { rowNo: 1, productName: dialog.row.productName, shippingCode: dialog.row.skuCode, warehouseName: batch!.warehouse.name }
        ]);
        const signedRow = response.data.rows[0];
        if (
          !signedRow ||
          signedRow.action !== 'create' ||
          signedRow.errors.length > 0 ||
          hasBlockingWarehouseCodeWarnings(signedRow) ||
          signedRow.next?.createSalesUnit !== true ||
          signedRow.next?.unmatchedSalesUnit === true
        ) {
          throw new Error(signedRow?.errors[0] ?? signedRow?.warnings?.[0] ?? '货品状态已变化，请重新检查。');
        }
        await confirmSalesUnitWarehouseCodes([signedRow]);
      } else if (dialog.kind === 'shop-existing') {
        await createWarehouseShopMapping({
          warehouseId: batch!.warehouse.id,
          shopId: dialog.shop.id,
          matchingCode: dialog.row.rawShopName ?? ''
        });
      } else {
        const shopCode = shopCreateForm.shopCode.trim().toUpperCase();
        const shop = shopCreateForm.shop.trim();
        const platform = shopCreateForm.platform.trim();
        const channel = shopCreateForm.channel.trim();
        if (!shopCode || !shop || !platform || !channel) {
          throw new Error('请填写店铺编码、店铺名称、平台和平台标识，并确认店铺类型。');
        }
        const createdShop = await createPlatformShop({
          shopCode,
          shop,
          shopType: shopCreateForm.shopType,
          category: shopCreateForm.shopType === 'self_operated' ? '自营' : '渠道',
          platform,
          channel,
          status: '启用'
        });
        await createWarehouseShopMapping({
          warehouseId: batch!.warehouse.id,
          shopId: createdShop.data.id,
          matchingCode: dialog.row.rawShopName?.trim() ?? ''
        });
      }
      setResolvedRows((current) => new Set(current).add(dialog.row.id));
      setDialog(null);
      setActionError(null);
      operation.update({ message: dialog.kind.startsWith('shop-') ? '来源店铺字段已匹配，请重新检查当前批次。' : '主数据已更新，请重新检查当前批次。', tone: 'success' });
    } catch (error) {
      if (dialog.kind === 'sku-existing') {
        setSkuResolutions((current) => {
          const next = { ...current };
          delete next[dialog.row.id];
          return next;
        });
      }
      const message = errorMessage(error, '冲突处理失败，请稍后重试。');
      setActionError(message);
      operation.dismiss();
      notifyApiError(error, message, { dedupeKey: `outbound-conflict-resolve-${dialog.row.id}` });
      if (dialog.kind !== 'shop-create') {
        setDialog(null);
      }
    } finally {
      setBusyRowId(null);
    }
  }

  function navigateToProductMaintenance() {
    window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/goods' } }));
  }

  function navigateToImport(href: string) {
    window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
  }

  function importHref(batchIdValue = '') {
    const returnPath = window.history.state?.__cogentiaReturnPath;
    const source = typeof returnPath === 'string' ? new URL(returnPath, window.location.origin) : new URL(importRoot, window.location.origin);
    const search = source.pathname.endsWith(importRoot) ? source.searchParams : new URLSearchParams();
    search.set('import', '1');
    if (batchIdValue) {
      search.set('batchId', batchIdValue);
    } else {
      search.delete('batchId');
    }
    const query = search.toString();
    return `${source.pathname.endsWith(importRoot) ? source.pathname : importRoot}${query ? `?${query}` : ''}${source.pathname.endsWith(importRoot) ? source.hash : ''}`;
  }

  async function runRecheck() {
    if (!batch || !writable) {
      return;
    }
    setRechecking(true);
    setActionError(null);
    const operation = beginAppOperation('正在重新检查出库导入', { dedupeKey: `outbound-conflict-recheck-${batch.batchId}` });
    try {
      let refreshed = (await recheckOutboundImport(batch.batchId)).data;
      for (let attempt = 0; refreshed.status === 'processing' && attempt < 2400; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        refreshed = (await getOutboundImportBatch(batch.batchId)).data;
      }
      if (refreshed.status === 'processing') {
        throw new ApiError(504, 'OUTBOUND_IMPORT_PROCESSING_TIMEOUT', '后台重新检查仍在进行，请稍后刷新当前批次。');
      }
      if (refreshed.processing?.stage === 'failed') {
        throw new ApiError(422, refreshed.processing.errorCode ?? 'OUTBOUND_IMPORT_PROCESSING_FAILED', refreshed.processing.errorMessage ?? '后台重新检查失败，请重新上传后再试。');
      }
      if (refreshed.confirmable) {
        operation.update({ message: '重新检查完成，正在返回导入。', tone: 'success' });
        navigateToImport(importHref(refreshed.batchId));
        return;
      }
      setBatch(refreshed);
      setResolvedRows(new Set());
      setSkuResolutions({});
      operation.update({ message: '重新检查完成，冲突列表已刷新。', tone: 'success' });
    } catch (error) {
      const message = errorMessage(error, '重新检查失败，请稍后重试。');
      setActionError(message);
      operation.dismiss();
      notifyApiError(error, message, { dedupeKey: `outbound-conflict-recheck-${batch.batchId}` });
    } finally {
      setRechecking(false);
    }
  }

  const columns: Array<Column<ConflictRow>> = [
    ...baseConflictColumns,
    {
      key: 'actions',
      reorderable: false,
      title: '处理',
      width: 700,
      render: (row) => {
        if (!writable) {
          return <span className="ds-value ds-value--muted">只读</span>;
        }
        if (resolvedRows.has(row.id)) {
          return <StatusBadge label="已处理" size="sm" status="success" />;
        }
        if (row.kind === 'sku') {
          if (!canResolveSku) {
            return <span className="ds-value ds-value--muted">缺少货品维护权限</span>;
          }
          const resolution = skuResolutions[row.id];
          if (resolution?.status === 'blocked') {
            return <Button aria-label={`前往货品中心 ${row.skuCode ?? row.subject}`} onClick={navigateToProductMaintenance}>前往货品中心</Button>;
          }
          return (
            <Button aria-label={`建立或绑定货品 ${row.skuCode}`} loading={busyRowId === row.id} loadingLabel="正在检查" onClick={() => void prepareSkuResolution(row)}>建立或绑定货品</Button>
          );
        }
        if (row.kind === 'shop') {
          const selectedShopId = shopSelections[row.rawShopName ?? ''] ?? '';
          const selectedShop = shops.find((shop) => shop.id === selectedShopId);
          return (
            <div className="outbound-conflict-page__shop-actions">
              <Select
                ariaLabel={`选择 ${row.rawShopName} 的规范店铺`}
                disabled={activeShopOptions.length === 0 || busyRowId === row.id}
                onValueChange={(shopId) => setShopSelections((current) => ({ ...current, [row.rawShopName ?? '']: shopId }))}
                options={activeShopOptions}
                placeholder="选择规范店铺"
                value={selectedShopId}
              />
              <Button
                aria-label={`匹配到现有店铺 ${row.rawShopName}`}
                disabled={!selectedShop}
                onClick={() => selectedShop && setDialog({ kind: 'shop-existing', row, shop: selectedShop })}
              >
                匹配现有店铺
              </Button>
              {canCreateShop ? (
                <Button
                  aria-label={`新建店铺 ${row.rawShopName}`}
                  onClick={() => {
                    setActionError(null);
                    setShopCreateForm({ shopCode: '', shop: row.rawShopName ?? '', shopType: 'dealer', platform: '其他平台', channel: 'manual' });
                    setDialog({ kind: 'shop-create', row });
                  }}
                >
                  新建店铺
                </Button>
              ) : null}
            </div>
          );
        }
        return <Button aria-label={`替换文件 ${row.subject.replace(' /', '')}`} onClick={() => navigateToImport(importHref())}>替换文件</Button>;
      }
    }
  ];

  const pageHeader = (
    <PageHeader
      description="冲突处理只维护主数据；正式出库写入仍只会发生在最终确认导入时。"
      status={
        batch
          ? confirmed
            ? '历史只读'
            : batch.status === 'voided'
              ? '已作废'
              : writable
                ? '待确认'
                : batch.sourceFileRequired
                  ? '需重新上传'
                  : outboundBatchStatusLabel(batch.status)
          : undefined
      }
      subtitle={batch?.sourceFilename}
      title={route?.title ?? '处理导入冲突'}
    />
  );

  let content;
  if (!canView) {
    content = (
      <div className="outbound-page outbound-conflict-page">
        {pageHeader}
        <NoPermissionState description="当前角色不能查看出库导入" requiredPermission={viewPermission} />
      </div>
    );
  } else if (!batchId) {
    content = (
      <div className="outbound-page outbound-conflict-page">
        {pageHeader}
        <ErrorState description="请从出库导入进入冲突处理。" errorCode="BATCH_ID_REQUIRED" title="缺少导入" />
      </div>
    );
  } else if (loadError) {
    content = (
      <div className="outbound-page outbound-conflict-page">
        {pageHeader}
        <ErrorState description={loadError.message} errorCode="OUTBOUND_BATCH_LOAD_FAILED" title={loadError.title} />
      </div>
    );
  } else if (loading || !batch) {
    content = (
      <div className="outbound-page outbound-conflict-page">
        {pageHeader}
        <LoadingState label="正在加载导入" skeleton={{ rows: 6, variant: 'table' }} />
      </div>
    );
  } else {
    content = (
      <div className="outbound-page outbound-conflict-page">
        {pageHeader}
        {confirmed ? <div className="outbound-page__fail-closed">批次已确认，仅供查看</div> : null}
        {!confirmed && batch.status === 'voided' ? <div className="outbound-page__fail-closed">批次已作废，仅供查看</div> : null}
        {!confirmed && batch.status !== 'voided' && !writable ? (
          <div className="outbound-page__fail-closed">
            {batch.sourceFileRequired ? '历史批次缺少原始文件，请返回导入页重新上传。' : `${outboundBatchStatusLabel(batch.status)}，仅供查看。`}
          </div>
        ) : null}
        {rows.some((row) => row.kind === 'shop') ? (
          <FeedbackNotice tone="info" title="按库存来源店铺字段匹配">
            下方店铺值来自文件“{batch.sourceFilename}”的店铺字段；绑定到系统店铺后，只用于 {batch.warehouse.name} 的来源数据识别。
          </FeedbackNotice>
        ) : null}
        <OperationNotification message={dialog?.kind !== 'shop-create' ? actionError : null} title="需要处理" tone="warning" />
        <div className="outbound-page__kpis">
          <KpiCard format="quantity" title="待处理冲突" unit="项" value={rows.length} />
          <KpiCard format="quantity" title="货品编号" unit="项" value={rows.filter((row) => row.kind === 'sku').length} />
          <KpiCard format="quantity" title="店铺" unit="项" value={rows.filter((row) => row.kind === 'shop').length} />
          <KpiCard format="quantity" title="字段校验" unit="项" value={rows.filter((row) => row.kind === 'field').length} />
        </div>
        <section className="outbound-page__panel">
          <SectionHeader
            action={<SegmentedControl
              ariaLabel="冲突类型"
              disabled={rows.length === 0}
              onValueChange={(value) => setFilter(value as ConflictFilter)}
              options={filterOptions}
              value={filter}
            />}
            meta={`${batch.warehouse.name} / ${batch.settlementMonth ?? '未设置月份'} / 有效 ${batch.rowCount} 行`}
            title={`${rows.length} 项待处理`}
          />
          <DataTable
            columns={columns}
            density="compact"
            emptyState={{ title: filter === 'all' ? '当前批次没有待处理冲突' : '当前分类没有待处理冲突', description: filter === 'all' ? '该批次的冲突已全部处理，可以返回导入页继续确认。' : '切换到其他分类查看剩余冲突。' }}
            preferenceKey="outbound-import.conflicts"
            rowKey="id"
            rows={visibleRows}
          />
        </section>
        <div className="outbound-conflict-page__taskbar">
          <span className="ds-value ds-value--muted">
            已处理 {resolvedRows.size} 项 / 剩余 {Math.max(rows.length - resolvedRows.size, 0)} 项
          </span>
          <div className="outbound-conflict-page__taskbar-actions">
            <Button onClick={() => navigateToImport(importHref(batch?.batchId ?? batchId))}>返回导入设置</Button>
            {writable ? (
              <Button loading={rechecking} loadingLabel="正在检查" onClick={() => void runRecheck()} variant="primary">重新检查</Button>
            ) : null}
          </div>
        </div>
        <ConfirmDialog
          confirmText={dialog?.kind === 'sku-existing' ? '确认绑定' : dialog?.kind === 'sku-create' ? '确认新建' : dialog?.kind === 'shop-existing' ? '确认匹配' : '确认创建'}
          description={
            dialog?.kind === 'sku-existing'
              ? `将 ${dialog.row.skuCode} 绑定到${dialog.previewRow.next?.formalSalesUnit === true ? '正式' : '待完善'}货品“${dialog.row.productName}”（历史记录 ${dialog.previewRow.next?.salesUnitId}）。`
              : dialog?.kind === 'sku-create'
                ? `将沿用导入编号 ${dialog.row.skuCode}，以“${dialog.row.productName}”建立待校正货品。创建后会进入货品中心等待电商经理补全组成；缺少产品时再提交产品中心处理。`
                : dialog?.kind === 'shop-existing'
                  ? `将 ${batch.warehouse.name} 库存数据中的店铺字段值“${dialog.row.rawShopName}”匹配到系统店铺“${dialog.shop.shop}”。`
                  : dialog?.kind === 'shop-create'
                    ? `将以“${dialog.row.rawShopName}”创建经销商店铺。`
                    : undefined
          }
          loading={Boolean(dialog && busyRowId === dialog.row.id)}
          onCancel={() => setDialog(null)}
          onConfirm={() => void confirmResolution()}
          open={Boolean(dialog && dialog.kind !== 'shop-create')}
          title={dialog?.kind === 'sku-existing' ? '确认绑定现有货品' : dialog?.kind === 'sku-create' ? '确认建立待校正货品' : dialog?.kind === 'shop-existing' ? '确认匹配现有店铺' : '确认新建店铺'}
        />
        <Modal
          description="先创建系统店铺，再把当前库存来源中的店铺字段值绑定到它；店铺类型会决定后续销售入账与价格维护方式。"
          onOpenChange={(open) => {
            if (!open) {
              setActionError(null);
              setDialog(null);
            }
          }}
          open={dialog?.kind === 'shop-create'}
          title="新建店铺档案"
        >
          <div className="outbound-conflict-page__shop-form-header">
            <h2>新建店铺档案</h2>
            <span className="ds-value ds-value--muted">基础资料确认后再创建，不会直接使用导入原值落库。</span>
          </div>
          <OperationNotification message={actionError} title="无法创建店铺" tone="error" />
          <div className="outbound-conflict-page__shop-form">
            <label className="outbound-conflict-page__shop-field">
              <span>店铺编码</span>
              <Input aria-label="店铺编码" onChange={(event) => setShopCreateForm((current) => ({ ...current, shopCode: event.target.value.toUpperCase() }))} value={shopCreateForm.shopCode} />
            </label>
            <label className="outbound-conflict-page__shop-field">
              <span>店铺名称</span>
              <Input aria-label="店铺名称" onChange={(event) => setShopCreateForm((current) => ({ ...current, shop: event.target.value }))} value={shopCreateForm.shop} />
            </label>
            <label className="outbound-conflict-page__shop-field">
              <span>店铺类型</span>
              <Select
                ariaLabel="店铺类型"
                onValueChange={(value) => setShopCreateForm((current) => ({ ...current, shopType: value as ShopCreateForm['shopType'] }))}
                options={[{ label: '自营店铺', value: 'self_operated' }, { label: '经销商店铺', value: 'dealer' }]}
                value={shopCreateForm.shopType}
              />
            </label>
            <label className="outbound-conflict-page__shop-field">
              <span>平台</span>
              <Input aria-label="平台" onChange={(event) => setShopCreateForm((current) => ({ ...current, platform: event.target.value }))} value={shopCreateForm.platform} />
            </label>
            <label className="outbound-conflict-page__shop-field">
              <span>平台标识</span>
              <Input aria-label="平台标识" onChange={(event) => setShopCreateForm((current) => ({ ...current, channel: event.target.value }))} value={shopCreateForm.channel} />
            </label>
          </div>
          <div className="ds-modal__footer">
            <Button onClick={() => { setActionError(null); setDialog(null); }}>取消</Button>
            <Button loading={Boolean(dialog && busyRowId === dialog.row.id)} loadingLabel="正在创建" onClick={() => void confirmResolution()} variant="primary">创建店铺</Button>
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <AppShell
      activeCenter={route?.centerId ?? 'sales'}
      activePage={route?.pageId ?? 'sales-volume'}
      navModel={appNavCenters}
      permissions={permissions}
    >
      {content}
    </AppShell>
  );
}

export function OutboundImportConflictPage({ route }: { route?: RouteDefinition }) {
  const batchId = batchIdFromLocation();
  return <OutboundImportConflictPageForBatch key={batchId || '__missing__'} route={route} batchId={batchId} />;
}
