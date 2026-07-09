import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eye, FileUp, Link2, Plus, RefreshCw, Settings2 } from 'lucide-react';
import { AppShell, DataTable, DetailDrawer, EmptyState, KpiCard, NoPermissionState, PageHeader, Select, SegmentedControl, showToast, StatusBadge } from '@ds';
import type { Column } from '@ds/components';
import { getRuntimePermissions, hasAnyPermission, usePermission } from '@lib/permission';
import { withAppBasePath } from '../../app/basePath';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import {
  confirmOutboundImport,
  previewOutboundImportFile,
  type OutboundImportPreview,
  type OutboundValidationError
} from '../../api/services/outbound';
import { listWarehouses, type WarehouseRecord } from '../../api/services/inventory';
import {
  confirmSalesUnitWarehouseCodes,
  listSalesUnitWarehouseCodeMappings,
  previewSalesUnitWarehouseCodes,
  type SalesUnitWarehouseCodeMappingRecord
} from '../../api/services/products';
import {
  createPlatformShop,
  createPlatformShopAlias,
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

const validationColumns: Array<Column<OutboundValidationError & { id: string }>> = [
  { key: 'rowNo', title: '行号', type: 'quantity', width: 84 },
  { key: 'field', title: '字段', width: 132 },
  { key: 'message', title: '异常' }
];

const skuMappingColumns: Array<Column<SalesUnitWarehouseCodeMappingRecord>> = [
  { key: 'shippingCode', title: '发货编码', width: 180 },
  { key: 'warehouseName', title: '所属仓库', width: 180 },
  { key: 'salesUnitName', title: '匹配到的销售单元/产品名' },
  {
    key: 'mappingStatus',
    title: '状态',
    width: 150,
    render: (row) => (
      <StatusBadge
        label={row.mappingStatus ?? (row.salesUnitKind === 'optional' ? '待完善产品成分' : '已匹配')}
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
  { key: 'code', title: '仓库编码', width: 160 },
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

function nonEmptyText(value: string | undefined, fallback: string) {
  const next = (value ?? '').trim();
  return next || fallback;
}

function keywordIncludes(values: unknown[], keyword: string) {
  const normalized = keyword.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  return values.some((value) => String(value ?? '').toLowerCase().includes(normalized));
}

function ImportPreviewWindow({
  confirming,
  onSourceTypeChange,
  open,
  onClose,
  onConfirm,
  onRepreview,
  onShopResolved,
  onSkuResolved,
  preview,
  repreviewing,
  sourceType
}: {
  confirming: boolean;
  onSourceTypeChange: (value: OutboundSourceType) => void;
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onRepreview: () => void;
  onShopResolved: (rawShopName: string) => void;
  onSkuResolved: (skuCode: string) => void;
  preview: OutboundImportPreview | null;
  repreviewing: boolean;
  sourceType: OutboundSourceType;
}) {
  const canMatchExistingShop = hasAnyPermission(['platformShop.manage', 'inventory.manage']);
  const canCreateShop = usePermission('platformShop.manage');
  const canResolveSku = usePermission('salesUnit.edit');
  const [shops, setShops] = useState<PlatformShopRecord[]>([]);
  const [shopSelections, setShopSelections] = useState<Record<string, string>>({});
  const [savingShopKey, setSavingShopKey] = useState<string | null>(null);
  const [savingSkuCode, setSavingSkuCode] = useState<string | null>(null);
  const [creatingSkuRow, setCreatingSkuRow] = useState<{ skuCode: string; productName: string } | null>(null);
  const [newSkuProductName, setNewSkuProductName] = useState('');
  const [resolverMessage, setResolverMessage] = useState<string | null>(null);
  const validationRows = useMemo(
    () => (preview?.validationErrors ?? []).map((row, index) => ({ ...row, id: `${row.rowNo}-${row.field}-${index}` })),
    [preview]
  );
  const skuMappingRows = useMemo(() => {
    if (!preview) {
      return [];
    }
    const bySkuCode = new Map((preview.unmatchedSkuMappings ?? []).map((row) => [row.skuCode, row.productName]));
    return preview.unmatchedSkuCodes.map((skuCode) => ({
      skuCode,
      productName: nonEmptyText(bySkuCode.get(skuCode), skuCode)
    }));
  }, [preview]);
  const blockedCount = preview ? unresolvedCount(preview) : 0;
  const sourceTypeChanged = preview ? previewSourceType(preview) !== sourceType : false;
  const activeShopOptions = useMemo(
    () =>
      shops
        .filter((shop) => shop.status !== '已归档' && shop.status !== 'archived')
        .map((shop) => ({ label: `${shop.shop} / ${shop.shopCode}`, value: shop.id })),
    [shops]
  );

  useEffect(() => {
    setResolverMessage(null);
  }, [preview?.batchId]);

  useEffect(() => {
    if (!open || !preview?.unmatchedShops.length || !canMatchExistingShop) {
      return undefined;
    }
    let isMounted = true;
    void listPlatformShops()
      .then((response) => {
        if (!isMounted) {
          return;
        }
        setShops(response.data);
        const firstShopId = response.data.find((shop) => shop.status !== '已归档' && shop.status !== 'archived')?.id ?? '';
        setShopSelections((current) => {
          const next = { ...current };
          for (const rawShopName of preview.unmatchedShops) {
            if (!next[rawShopName]) {
              next[rawShopName] = firstShopId;
            }
          }
          return next;
        });
      })
      .catch(() => {
        setResolverMessage('店铺列表加载失败，暂不能选择现有店铺匹配。');
        showToast('error', '店铺列表加载失败，暂不能选择现有店铺匹配。');
      });
    return () => {
      isMounted = false;
    };
  }, [canMatchExistingShop, open, preview?.batchId, preview?.unmatchedShops]);

  async function matchExistingShop(rawShopName: string) {
    const shopId = shopSelections[rawShopName] ?? '';
    if (!shopId) {
      setResolverMessage('请选择要匹配到的后台店铺。');
      showToast('error', '请选择要匹配到的后台店铺。');
      return;
    }
    setSavingShopKey(`match:${rawShopName}`);
    setResolverMessage(null);
    try {
      await createPlatformShopAlias({ shopId, rawShopName });
      onShopResolved(rawShopName);
      setResolverMessage(`已匹配 ${rawShopName} 到后台店铺，请重新预览刷新结果。`);
      showToast('success', `已匹配店铺 ${rawShopName}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '店铺匹配失败，请检查是否重复或权限不足。';
      setResolverMessage(errorMessage);
      showToast('error', errorMessage);
    } finally {
      setSavingShopKey(null);
    }
  }

  async function createShopForUnmatchedName(rawShopName: string) {
    setSavingShopKey(`create:${rawShopName}`);
    setResolverMessage(null);
    try {
      const response = await createPlatformShop({ shop: rawShopName, category: '渠道', platform: '手工渠道', channel: 'manual', status: '启用' });
      setShops((current) => [response.data, ...current.filter((shop) => shop.id !== response.data.id)]);
      setShopSelections((current) => ({ ...current, [rawShopName]: response.data.id }));
      onShopResolved(rawShopName);
      setResolverMessage(`已创建经销商 ${rawShopName}，请重新预览刷新结果。`);
      showToast('success', `已创建经销商 ${rawShopName}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '经销商创建失败，请检查是否重复或权限不足。';
      setResolverMessage(errorMessage);
      showToast('error', errorMessage);
    } finally {
      setSavingShopKey(null);
    }
  }

  async function resolveSkuMapping(row: { skuCode: string; productName: string }) {
    if (!preview) {
      return;
    }
    setSavingSkuCode(row.skuCode);
    setResolverMessage(null);
    try {
      const response = await previewSalesUnitWarehouseCodes([
        {
          rowNo: 1,
          productName: row.productName,
          shippingCode: row.skuCode,
          warehouseName: preview.warehouse.name
        }
      ]);
      const errorRow = response.data.rows.find((item) => item.action === 'error' || item.errors.length > 0);
      if (errorRow) {
        const errorMessage = errorRow.errors[0] ?? `${row.skuCode} 暂不能自动匹配，请到仓库编码处理。`;
        setResolverMessage(errorMessage);
        showToast('error', errorMessage);
        return;
      }
      const safeCreateRows = response.data.rows.filter(
        (item) =>
          item.action === 'create' &&
          (item.warnings ?? []).length === 0 &&
          item.next?.formalSalesUnit === true &&
          item.next?.createSalesUnit !== true &&
          item.next?.unmatchedSalesUnit !== true
      );
      if (safeCreateRows.length !== response.data.rows.length || safeCreateRows.length !== 1) {
        const errorMessage = `${row.skuCode} 需要到仓库编码页确认新增或覆盖后，再重新预览出库导入。`;
        setResolverMessage(errorMessage);
        showToast('error', errorMessage);
        return;
      }
      await confirmSalesUnitWarehouseCodes(response.data.rows);
      onSkuResolved(row.skuCode);
      setResolverMessage(`已匹配货品编号 ${row.skuCode}，请重新预览刷新结果。`);
      showToast('success', `已匹配货品编号 ${row.skuCode}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '货品编号匹配失败，请检查货品名称、仓库或权限。';
      setResolverMessage(errorMessage);
      showToast('error', errorMessage);
    } finally {
      setSavingSkuCode(null);
    }
  }

  function openCreateSkuMapping(row: { skuCode: string; productName: string }) {
    setCreatingSkuRow(row);
    setNewSkuProductName(nonEmptyText(row.productName, row.skuCode));
    setResolverMessage(null);
  }

  async function createSkuMapping() {
    if (!preview || !creatingSkuRow) {
      return;
    }
    const productName = nonEmptyText(newSkuProductName, creatingSkuRow.skuCode);
    setSavingSkuCode(creatingSkuRow.skuCode);
    setResolverMessage(null);
    try {
      const response = await previewSalesUnitWarehouseCodes([
        {
          rowNo: 1,
          productName,
          shippingCode: creatingSkuRow.skuCode,
          warehouseName: preview.warehouse.name
        }
      ]);
      const row = response.data.rows[0];
      if (!row || row.action === 'error' || row.errors.length > 0 || row.next?.createSalesUnit !== true || row.next?.unmatchedSalesUnit === true) {
        const errorMessage = row?.errors[0] ?? `${creatingSkuRow.skuCode} 暂不能新建，请到仓库编码页处理。`;
        setResolverMessage(errorMessage);
        showToast('error', errorMessage);
        return;
      }
      await confirmSalesUnitWarehouseCodes(response.data.rows);
      onSkuResolved(creatingSkuRow.skuCode);
      setCreatingSkuRow(null);
      setNewSkuProductName('');
      setResolverMessage(`已新建待完善销售单元 ${productName} 并绑定 ${creatingSkuRow.skuCode}，正在重新预览。`);
      showToast('success', `已绑定 ${creatingSkuRow.skuCode}`);
      onRepreview();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '新建商品并绑定货品编号失败，请检查名称、仓库或权限。';
      setResolverMessage(errorMessage);
      showToast('error', errorMessage);
    } finally {
      setSavingSkuCode(null);
    }
  }

  return (
    <DetailDrawer
      onClose={onClose}
      open={open && Boolean(preview)}
      status={preview?.confirmable && !sourceTypeChanged ? '待确认' : '数据冲突'}
      subtitle={preview ? `${preview.sourceFilename} / ${preview.batchId}` : undefined}
      title="出库导入确认"
      width="xl"
    >
      {preview ? (
        <div className={`outbound-page__preview${repreviewing ? ' outbound-page__preview--loading' : ''}`}>
          {repreviewing ? <div className="outbound-page__preview-loading" role="status">正在重新预览...</div> : null}
          <div className="outbound-page__kpis">
            <KpiCard title="有效行数" value={preview.rowCount} format="quantity" unit="行" />
            <KpiCard title="已跳过" value={preview.skippedRows.total} format="quantity" status={preview.skippedRows.total > 0 ? 'warning' : 'normal'} unit="行" />
            <KpiCard title="覆盖已有记录" value={preview.overwriteImpact.totalRows} format="quantity" status={preview.overwriteImpact.totalRows > 0 ? 'warning' : 'normal'} unit="行" />
            <KpiCard title="覆盖数量" value={preview.overwriteImpact.totalQuantity} format="quantity" unit="件" />
          </div>

          <div className="outbound-page__summary-strip" aria-label="出库导入预览摘要">
            <div className="outbound-page__summary-setting">
              <span>导入设定</span>
              <SegmentedControl
                ariaLabel="导入设定"
                onValueChange={(value) => onSourceTypeChange(value as OutboundSourceType)}
                options={sourceTypeOptions}
                value={sourceType}
              />
            </div>
            <span>数据月份：{preview.settlementMonth ?? '未选择'}</span>
            <span>仓库：{preview.warehouse.name}</span>
            <span>识别依据：{preview.warehouse.matchedBy}</span>
            <span>发货日期：{periodText(preview)}</span>
            <span>空行 {preview.skippedRows.byReason.empty} / NA {preview.skippedRows.byReason.na}</span>
            <StatusBadge
              label={sourceTypeChanged ? '导入设定已变更，需重新预览' : preview.confirmable ? '全部匹配，可导入' : `先解决 ${blockedCount} 个未匹配`}
              status={preview.confirmable && !sourceTypeChanged ? 'success' : 'danger'}
              size="sm"
            />
          </div>

          <div className="outbound-page__match-grid">
            <section className="outbound-page__panel">
              <div className="outbound-page__section-header">
                <div>
                  <h2>店铺匹配</h2>
                  <p>已匹配 {preview.matched.shops} 行，未匹配 {preview.unmatchedShops.length} 个原始店铺名。</p>
                </div>
                <a className="ds-button" href={withAppBasePath('/sales/shops')}>
                  <Settings2 aria-hidden size={16} />
                  店铺管理
                </a>
              </div>
              {preview.unmatchedShops.length > 0 ? (
                <div className="outbound-page__resolver-list" aria-label="未匹配店铺处理">
                  {preview.unmatchedShops.map((rawShopName) => (
                    <div className="outbound-page__resolver-row" key={rawShopName}>
                      <div className="outbound-page__resolver-copy">
                        <span>原始店铺名称</span>
                        <strong>{rawShopName}</strong>
                      </div>
                      {canMatchExistingShop ? (
                        <Select
                          ariaLabel={`选择 ${rawShopName} 的规范店铺`}
                          disabled={activeShopOptions.length === 0 || savingShopKey === `match:${rawShopName}`}
                          onValueChange={(shopId) => setShopSelections((current) => ({ ...current, [rawShopName]: shopId }))}
                          options={activeShopOptions}
                          placeholder="选择后台店铺"
                          value={shopSelections[rawShopName] ?? ''}
                        />
                      ) : (
                        <span className="ds-value ds-value--muted">无店铺匹配权限</span>
                      )}
                      <div className="outbound-page__resolver-actions">
                        <button
                          aria-label={`匹配到此店铺 ${rawShopName}`}
                          className="ds-button"
                          disabled={!shopSelections[rawShopName] || savingShopKey === `match:${rawShopName}`}
                          onClick={() => void matchExistingShop(rawShopName)}
                          title={`匹配到此店铺 ${rawShopName}`}
                          type="button"
                        >
                          <Link2 aria-hidden size={16} />
                          {savingShopKey === `match:${rawShopName}` ? '匹配中' : '匹配'}
                        </button>
                        {canCreateShop ? (
                          <button
                            aria-label={`创建经销商 ${rawShopName}`}
                            className="ds-button"
                            disabled={savingShopKey === `create:${rawShopName}`}
                            onClick={() => void createShopForUnmatchedName(rawShopName)}
                            title={`创建经销商 ${rawShopName}`}
                            type="button"
                          >
                            <Plus aria-hidden size={16} />
                            {savingShopKey === `create:${rawShopName}` ? '创建中' : '创建经销商'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState title="店铺已全部匹配" />
              )}
            </section>

            <section className="outbound-page__panel">
              <div className="outbound-page__section-header">
                <div>
                  <h2>货品编号匹配</h2>
                  <p>已匹配 {preview.matched.skuCodes} 行，未匹配 {preview.unmatchedSkuCodes.length} 个货品编号；需到 商品中心→商品列表 的「导入仓库编码」确认新增或覆盖。</p>
                </div>
                <button
                  className="ds-button"
                  onClick={() => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href: '/sales-units?focus=warehouse-codes' } }))}
                  type="button"
                >
                  <Settings2 aria-hidden size={16} />
                  前往商品列表维护仓库编码
                </button>
              </div>
              {skuMappingRows.length > 0 ? (
                <div className="outbound-page__resolver-list" aria-label="未匹配货品编号处理">
                  {skuMappingRows.map((row) => (
                    <div className="outbound-page__resolver-row outbound-page__resolver-row--sku" key={row.skuCode}>
                      <div className="outbound-page__resolver-copy">
                        <span>原始货品编号</span>
                        <strong>{row.skuCode}</strong>
                      </div>
                      <div className="outbound-page__resolver-meta">
                        <span>{row.productName}</span>
                        <small>{preview.warehouse.name}</small>
                      </div>
                      <div className="outbound-page__resolver-actions">
                        <button
                          aria-label={`新建货品编号 ${row.skuCode}`}
                          className="ds-button"
                          disabled={!canResolveSku || savingSkuCode === row.skuCode}
                          onClick={() => openCreateSkuMapping(row)}
                          title={`新建商品并绑定 ${row.skuCode}`}
                          type="button"
                        >
                          <Plus aria-hidden size={16} />
                          新建
                        </button>
                        <button
                          aria-label={`匹配货品编号 ${row.skuCode}`}
                          className="ds-button"
                          disabled={!canResolveSku || savingSkuCode === row.skuCode}
                          onClick={() => void resolveSkuMapping(row)}
                          title={`匹配货品编号 ${row.skuCode}`}
                          type="button"
                        >
                          <Link2 aria-hidden size={16} />
                          {savingSkuCode === row.skuCode ? '匹配中' : '匹配'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState title="货品编号已全部匹配" />
              )}
            </section>
          </div>

          {resolverMessage ? <span className="ds-value ds-value--muted" role="status">{resolverMessage}</span> : null}

          {validationRows.length > 0 ? (
            <section className="outbound-page__panel">
              <div className="outbound-page__section-header">
                <div>
                  <h2>字段校验</h2>
                  <p>以下行存在格式错误，后端不会部分导入。</p>
                </div>
              </div>
              <DataTable columns={validationColumns} density="compact" rowKey="id" rows={validationRows} />
            </section>
          ) : null}

          <div className="outbound-page__fail-closed">
            {sourceTypeChanged
              ? '导入设定变更后必须重新预览；确认前不会使用旧批次写入。'
              : preview.confirmable
                ? '当前批次已全部匹配。确认后后端会按仓库、订单编号和出库单号/快递单号覆盖相同 active 出库记录，再写入本批次最新数据。'
                : `未匹配或校验异常未解决前不可导入；本批次不会部分导入。先解决 ${blockedCount} 个未匹配后重新预览。`}
          </div>
          <div className="outbound-page__actions">
            <button className="ds-button" onClick={onRepreview} type="button">
              <RefreshCw aria-hidden size={16} />
              重新预览
            </button>
            <button className="ds-button ds-button--primary" disabled={!preview.confirmable || sourceTypeChanged || confirming} onClick={onConfirm} type="button">
              <CheckCircle2 aria-hidden size={16} />
              {confirming ? '确认中' : '确认导入'}
            </button>
          </div>
          {creatingSkuRow ? (
            <div className="outbound-page__modal-backdrop" role="presentation">
              <div aria-labelledby="outbound-create-sku-title" aria-modal="true" className="outbound-page__modal" role="dialog">
                <div className="outbound-page__modal-header">
                  <div>
                    <h2 id="outbound-create-sku-title">新建待完善销售单元</h2>
                    <p>{creatingSkuRow.skuCode} / {preview.warehouse.name}</p>
                  </div>
                </div>
                <label className="outbound-page__field">
                  <span>商品名称</span>
                  <input className="ds-input" onChange={(event) => setNewSkuProductName(event.target.value)} value={newSkuProductName} />
                </label>
                <div className="outbound-page__modal-actions">
                  <button className="ds-button" disabled={savingSkuCode === creatingSkuRow.skuCode} onClick={() => setCreatingSkuRow(null)} type="button">
                    取消
                  </button>
                  <button
                    className="ds-button ds-button--primary"
                    disabled={!newSkuProductName.trim() || savingSkuCode === creatingSkuRow.skuCode}
                    onClick={() => void createSkuMapping()}
                    type="button"
                  >
                    <Plus aria-hidden size={16} />
                    {savingSkuCode === creatingSkuRow.skuCode ? '新建中' : '新建并刷新预览'}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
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
        setError(loadError instanceof Error ? loadError.message : '已匹配映射加载失败，请检查权限或稍后重试。');
      })
      .finally(() => {
        if (isMounted) {
          setLoading(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, [open]);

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
      error={error ? { message: error } : undefined}
      loading={loading}
      onClose={onClose}
      open={open}
      subtitle="出库导入识别依据"
      title="已匹配映射"
      width="xl"
    >
      <div className="outbound-page__mapping-drawer">
        <div className="outbound-page__mapping-toolbar">
          <SegmentedControl ariaLabel="映射分区" onValueChange={(value) => setActiveTab(value as MappingTabKey)} options={mappingTabOptions} value={activeTab} />
          <label className="outbound-page__mapping-search">
            <span>关键字过滤</span>
            <input aria-label="关键字过滤" className="ds-input" onChange={(event) => setKeyword(event.target.value)} placeholder="输入编码、店铺、仓库或平台" value={keyword} />
          </label>
        </div>

        {activeTab === 'sku' ? (
          <section className="outbound-page__mapping-section" aria-label="货品编号匹配">
            <DataTable
              columns={skuMappingColumns}
              density="compact"
              emptyState={{ title: '暂无货品编号映射', description: keyword ? '没有符合当前关键字的映射。' : '系统还没有已确认的发货编码映射。' }}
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
              rowKey="id"
              rows={filteredWarehouses}
            />
          </section>
        ) : null}
      </div>
    </DetailDrawer>
  );
}

export function OutboundImportPage({ route }: { route?: RouteDefinition }) {
  const canImport = usePermission('inventory.manage');
  const permissions = getRuntimePermissions();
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
    setMessage(`已选择 ${file.name}，点击生成预览后由后端读取原档 sheet。`);
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  }

  async function runPreview() {
    if (!settlementMonth) {
      setMessage('请先选择数据月份。');
      showToast('error', '请先选择数据月份。');
      return;
    }
    if (!warehouseId) {
      setMessage('请先选择导入仓库。');
      showToast('error', '请先选择导入仓库。');
      return;
    }
    if (!sourceFilename || !sourceFile) {
      setMessage('请先选择仓库出库 xlsx 文件。');
      showToast('error', '请先选择仓库出库 xlsx 文件。');
      return;
    }
    setLoading(true);
    setMessage('正在上传并读取原档 sheet，确认前不会写入出库记录。');
    try {
      const response = await previewOutboundImportFile({ sourceFilename, file: sourceFile, warehouseId, settlementMonth, sourceType });
      setPreview(response.data);
      setPreviewOpen(true);
      setMessage(response.data.confirmable ? '预览通过，可打开确认窗口确认导入。' : `预览存在未匹配，先解决 ${unresolvedCount(response.data)} 个问题。`);
      showToast(response.data.confirmable ? 'success' : 'error', response.data.confirmable ? '预览通过，可打开确认窗口确认导入。' : `预览存在未匹配，先解决 ${unresolvedCount(response.data)} 个问题。`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '出库导入预览失败，请检查文件名、权限或模板。';
      setPreview(null);
      setPreviewOpen(false);
      setMessage(errorMessage);
      showToast('error', errorMessage);
    } finally {
      setLoading(false);
    }
  }

  async function runConfirm() {
    if (!preview?.confirmable) {
      setMessage(preview ? `先解决 ${unresolvedCount(preview)} 个未匹配。` : '请先生成可确认预览。');
      showToast('error', preview ? `先解决 ${unresolvedCount(preview)} 个未匹配。` : '请先生成可确认预览。');
      return;
    }
    setConfirming(true);
    setMessage('正在确认出库导入...');
    try {
      const response = await confirmOutboundImport(preview.batchId);
      setPreview(response.data);
      setMessage(`出库导入完成：新增 ${response.data.insertedRows ?? 0} 行，覆盖 ${response.data.supersededRows ?? 0} 行。`);
      showToast('success', `出库导入完成：新增 ${response.data.insertedRows ?? 0} 行，覆盖 ${response.data.supersededRows ?? 0} 行。`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '确认导入失败，请检查批次状态或锁账状态。';
      setMessage(errorMessage);
      showToast('error', errorMessage);
    } finally {
      setConfirming(false);
    }
  }

  function closePreviewWindow() {
    setPreviewOpen(false);
    setSourceType(preview ? previewSourceType(preview) : 'manual_order');
  }

  function markShopResolved(rawShopName: string) {
    setPreview((current) =>
      current
        ? {
            ...current,
            confirmable: false,
            unmatchedShops: current.unmatchedShops.filter((item) => item !== rawShopName)
          }
        : current
    );
  }

  function markSkuResolved(skuCode: string) {
    setPreview((current) =>
      current
        ? {
            ...current,
            confirmable: false,
            unmatchedSkuCodes: current.unmatchedSkuCodes.filter((item) => item !== skuCode),
            unmatchedSkuMappings: (current.unmatchedSkuMappings ?? []).filter((item) => item.skuCode !== skuCode)
          }
        : current
    );
  }

  const content = canImport ? (
    <div className="outbound-page">
      <PageHeader description="先选择数据月份和仓库，确认月份起止时间后再上传仓库导出的 xlsx 原档生成预览。" title={route?.title ?? '仓库出库导入'} />
      {message ? <span className="ds-value ds-value--muted" role="status">{message}</span> : null}
      {warehouseError ? <span className="ds-value ds-value--danger" role="status">{warehouseError}</span> : null}
      <section className="outbound-page__panel">
        <div className="outbound-page__section-header">
          <div>
            <h2>导入批次设定</h2>
            <p>这些设定随本次文件一起进入后端预览；仓库以页面选择为准，文件模板由 xlsx 原档识别。</p>
          </div>
          <StatusBadge label="未匹配不可导入" status="locked" size="sm" />
        </div>
        <div className="outbound-page__batch-grid">
          <label className="outbound-page__field">
            <span>数据月份</span>
            <input aria-label="数据月份" className="ds-input" onChange={(event) => setSettlementMonth(event.target.value)} type="month" value={settlementMonth} />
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
          <button className="ds-button" onClick={() => setMappingDrawerOpen(true)} type="button">
            <Eye aria-hidden size={16} />
            查看已匹配映射
          </button>
          <button className="ds-button" onClick={() => inputRef.current?.click()} type="button">
            <FileUp aria-hidden size={16} />
            选择 xlsx 文件
          </button>
          <input
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label="选择仓库出库 xlsx 文件"
            className="outbound-page__file-input"
            onChange={(event) => void readWorkbook(event)}
            ref={inputRef}
            type="file"
          />
          <button className="ds-button ds-button--primary" disabled={!canGeneratePreview} onClick={() => void runPreview()} type="button">
            <FileUp aria-hidden size={16} />
            {loading ? '预览中' : '生成预览'}
          </button>
          <span className="ds-value ds-value--muted">{sourceFilename || '尚未选择文件'}</span>
        </div>
      </section>

      {preview ? (
        <section className="outbound-page__panel">
          <div className="outbound-page__section-header">
            <div>
              <h2>最近预览</h2>
              <p>{preview.settlementMonth ?? '未选择月份'} / {preview.warehouse.name} / {periodText(preview)} / 有效 {preview.rowCount} 行。</p>
            </div>
            <button className="ds-button ds-button--primary" onClick={() => setPreviewOpen(true)} type="button">
              打开确认窗口
            </button>
          </div>
        </section>
      ) : (
        <EmptyState description="完成数据月份、月份起止时间、仓库和 xlsx 文件选择后，会展示仓库、发货日期、跳过行、覆盖影响和未匹配清单。" title="等待出库预览" />
      )}

      <ImportPreviewWindow
        confirming={confirming}
        onClose={closePreviewWindow}
        onConfirm={() => void runConfirm()}
        onRepreview={() => void runPreview()}
        onShopResolved={markShopResolved}
        onSourceTypeChange={setSourceType}
        onSkuResolved={markSkuResolved}
        open={previewOpen}
        preview={preview}
        repreviewing={loading && previewOpen && Boolean(preview)}
        sourceType={sourceType}
      />
      <MatchedMappingsDrawer onClose={() => setMappingDrawerOpen(false)} open={mappingDrawerOpen} />
    </div>
  ) : (
    <div className="outbound-page">
      <NoPermissionState description="当前角色不能上传或确认仓库出库导入" requiredPermission="inventory.manage" />
    </div>
  );

  return (
    <AppShell activeCenter={route?.centerId ?? 'inventory'} activePage={route?.pageId ?? 'outbound-import'} navModel={appNavCenters} permissions={permissions}>
      {content}
    </AppShell>
  );
}
