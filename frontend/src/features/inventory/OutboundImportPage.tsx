import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { readSheet } from 'read-excel-file/browser';
import { CheckCircle2, FileUp, RefreshCw, Settings2 } from 'lucide-react';
import { AppShell, DataTable, DetailDrawer, EmptyState, KpiCard, NoPermissionState, PageHeader, Select, StatusBadge } from '@ds';
import type { Column } from '@ds/components';
import { getRuntimePermissions, hasAnyPermission, usePermission } from '@lib/permission';
import { withAppBasePath } from '../../app/basePath';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import {
  confirmOutboundImport,
  previewOutboundImport,
  type OutboundImportPreview,
  type OutboundValidationError,
  type StandardOutboundImportRow
} from '../../api/services/outbound';
import { createPlatformShopAlias, listPlatformShops, type PlatformShopRecord } from '../../api/services/platformShops';
import './OutboundPages.css';

type TemplateConfig = {
  requiredHeaders: string[];
  mapping: Record<keyof Omit<StandardOutboundImportRow, 'rowNo'>, string>;
};

type UnmatchedRow = {
  id: string;
  value: string;
};

const templateConfigs: TemplateConfig[] = [
  {
    requiredHeaders: ['原始单号', '仓库', '店铺', '货品编号', '货品名称', '货品数量', '物流单号', '付款时间', '发货时间'],
    mapping: {
      shopName: '店铺',
      skuCode: '货品编号',
      productName: '货品名称',
      quantity: '货品数量',
      orderNo: '原始单号',
      expressNo: '物流单号',
      paidAt: '付款时间',
      shippedAt: '发货时间'
    }
  },
  {
    requiredHeaders: ['序号', '店铺', '平台订单号', '付款时间', '发货时间', '快递单号', '货品编号', '规格名称', '货品数量'],
    mapping: {
      shopName: '店铺',
      skuCode: '货品编号',
      productName: '规格名称',
      quantity: '货品数量',
      orderNo: '平台订单号',
      expressNo: '快递单号',
      paidAt: '付款时间',
      shippedAt: '发货时间'
    }
  }
];

const unmatchedColumns: Array<Column<UnmatchedRow>> = [
  { key: 'value', title: '原始值', sortable: true }
];

const validationColumns: Array<Column<OutboundValidationError & { id: string }>> = [
  { key: 'rowNo', title: '行号', type: 'quantity', width: 84 },
  { key: 'field', title: '字段', width: 132 },
  { key: 'message', title: '异常' }
];

function text(value: unknown) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function templateForHeaders(headers: string[]) {
  const headerSet = new Set(headers);
  return templateConfigs.find((template) => template.requiredHeaders.every((header) => headerSet.has(header)));
}

function cellByHeader(row: unknown[], headerIndexes: Map<string, number>, header: string) {
  const index = headerIndexes.get(header);
  return index === undefined ? undefined : row[index];
}

function parseOutboundRows(sheetRows: unknown[][]): StandardOutboundImportRow[] {
  const headerRowIndex = sheetRows.findIndex((row) => row.some((cell) => text(cell)));
  if (headerRowIndex < 0) {
    throw new Error('XLSX sheet 原档 is empty');
  }
  const headers = (sheetRows[headerRowIndex] ?? []).map(text);
  const template = templateForHeaders(headers);
  if (!template) {
    throw new Error('XLSX sheet 原档 does not match a supported outbound template');
  }
  const headerIndexes = new Map<string, number>();
  headers.forEach((header, index) => {
    if (header) {
      headerIndexes.set(header, index);
    }
  });
  return sheetRows.slice(headerRowIndex + 1).map((row, index) => ({
    rowNo: headerRowIndex + index + 2,
    shopName: text(cellByHeader(row, headerIndexes, template.mapping.shopName)),
    skuCode: text(cellByHeader(row, headerIndexes, template.mapping.skuCode)),
    productName: text(cellByHeader(row, headerIndexes, template.mapping.productName)),
    quantity: cellByHeader(row, headerIndexes, template.mapping.quantity),
    orderNo: text(cellByHeader(row, headerIndexes, template.mapping.orderNo)),
    expressNo: text(cellByHeader(row, headerIndexes, template.mapping.expressNo)),
    paidAt: cellByHeader(row, headerIndexes, template.mapping.paidAt),
    shippedAt: cellByHeader(row, headerIndexes, template.mapping.shippedAt)
  }));
}

function unmatchedRows(values: string[], prefix: string): UnmatchedRow[] {
  return values.map((value) => ({ id: `${prefix}-${value}`, value }));
}

function periodText(preview: OutboundImportPreview) {
  if (preview.period.start && preview.period.end) {
    return preview.period.start === preview.period.end ? preview.period.start : `${preview.period.start} 至 ${preview.period.end}`;
  }
  return '未识别';
}

function unresolvedCount(preview: OutboundImportPreview) {
  return preview.unmatchedShops.length + preview.unmatchedSkuCodes.length + preview.validationErrors.length;
}

function ImportPreviewWindow({
  confirming,
  open,
  onClose,
  onConfirm,
  onRepreview,
  preview
}: {
  confirming: boolean;
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onRepreview: () => void;
  preview: OutboundImportPreview | null;
}) {
  const canManageShopAliases = hasAnyPermission(['platformShop.manage', 'inventory.manage']);
  const [shops, setShops] = useState<PlatformShopRecord[]>([]);
  const [aliasShopIds, setAliasShopIds] = useState<Record<string, string>>({});
  const [aliasSavingShop, setAliasSavingShop] = useState<string | null>(null);
  const [aliasMessage, setAliasMessage] = useState<string | null>(null);
  const validationRows = useMemo(
    () => (preview?.validationErrors ?? []).map((row, index) => ({ ...row, id: `${row.rowNo}-${row.field}-${index}` })),
    [preview]
  );
  const blockedCount = preview ? unresolvedCount(preview) : 0;
  const activeShopOptions = shops
    .filter((shop) => shop.status !== '已归档' && shop.status !== 'archived')
    .map((shop) => ({ label: `${shop.shop} / ${shop.shopCode}`, value: shop.id }));

  useEffect(() => {
    if (!open || !preview?.unmatchedShops.length || !canManageShopAliases) {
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
        setAliasShopIds((current) => {
          const next = { ...current };
          for (const rawShopName of preview.unmatchedShops) {
            if (!next[rawShopName]) {
              next[rawShopName] = firstShopId;
            }
          }
          return next;
        });
      })
      .catch(() => setAliasMessage('规范店铺列表加载失败，暂不能就地新增别名。'));
    return () => {
      isMounted = false;
    };
  }, [canManageShopAliases, open, preview?.unmatchedShops]);

  async function createAliasForUnmatchedShop(rawShopName: string) {
    const shopId = aliasShopIds[rawShopName] ?? '';
    if (!shopId) {
      setAliasMessage('请选择规范店铺后再新增别名。');
      return;
    }
    setAliasSavingShop(rawShopName);
    setAliasMessage(null);
    try {
      await createPlatformShopAlias({ shopId, rawShopName });
      setAliasMessage(`已新增 ${rawShopName} 的店铺别名，请重新预览刷新匹配结果。`);
    } catch (error) {
      setAliasMessage(error instanceof Error ? error.message : '店铺别名新增失败，请检查是否重复或权限不足。');
    } finally {
      setAliasSavingShop(null);
    }
  }

  return (
    <DetailDrawer
      onClose={onClose}
      open={open && Boolean(preview)}
      status={preview?.confirmable ? '待确认' : '数据冲突'}
      subtitle={preview ? `${preview.sourceFilename} / ${preview.batchId}` : undefined}
      title="出库导入确认"
      width="xl"
    >
      {preview ? (
        <div className="outbound-page__preview">
          <div className="outbound-page__kpis">
            <KpiCard title="有效行数" value={preview.rowCount} format="quantity" unit="行" />
            <KpiCard title="已跳过" value={preview.skippedRows.total} format="quantity" status={preview.skippedRows.total > 0 ? 'warning' : 'normal'} unit="行" />
            <KpiCard title="覆盖已有记录" value={preview.overwriteImpact.totalRows} format="quantity" status={preview.overwriteImpact.totalRows > 0 ? 'warning' : 'normal'} unit="行" />
            <KpiCard title="覆盖数量" value={preview.overwriteImpact.totalQuantity} format="quantity" unit="件" />
          </div>

          <div className="outbound-page__summary-strip" aria-label="出库导入预览摘要">
            <span>仓库：{preview.warehouse.name}</span>
            <span>识别依据：{preview.warehouse.matchedBy}</span>
            <span>发货日期：{periodText(preview)}</span>
            <span>空行 {preview.skippedRows.byReason.empty} / NA {preview.skippedRows.byReason.na}</span>
            <StatusBadge label={preview.confirmable ? '全部匹配，可导入' : `先解决 ${blockedCount} 个未匹配`} status={preview.confirmable ? 'success' : 'danger'} size="sm" />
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
                  店铺别名
                </a>
              </div>
              <DataTable
                columns={unmatchedColumns}
                density="compact"
                emptyState={{ title: '店铺已全部匹配' }}
                rowKey="id"
                rows={unmatchedRows(preview.unmatchedShops, 'shop')}
              />
              {canManageShopAliases && preview.unmatchedShops.length > 0 ? (
                <div className="outbound-page__alias-resolver">
                  {preview.unmatchedShops.map((rawShopName) => (
                    <div className="outbound-page__alias-row" key={rawShopName}>
                      <span className="ds-value">{rawShopName}</span>
                      <Select
                        ariaLabel={`选择 ${rawShopName} 的规范店铺`}
                        disabled={activeShopOptions.length === 0 || aliasSavingShop === rawShopName}
                        onValueChange={(shopId) => setAliasShopIds((current) => ({ ...current, [rawShopName]: shopId }))}
                        options={activeShopOptions}
                        placeholder="选择规范店铺"
                        value={aliasShopIds[rawShopName] ?? ''}
                      />
                      <button
                        className="ds-button"
                        disabled={!aliasShopIds[rawShopName] || aliasSavingShop === rawShopName}
                        onClick={() => void createAliasForUnmatchedShop(rawShopName)}
                        type="button"
                      >
                        {aliasSavingShop === rawShopName ? '创建中' : `创建店铺别名 ${rawShopName}`}
                      </button>
                    </div>
                  ))}
                  {aliasMessage ? <span className="ds-value ds-value--muted" role="status">{aliasMessage}</span> : null}
                </div>
              ) : null}
            </section>

            <section className="outbound-page__panel">
              <div className="outbound-page__section-header">
                <div>
                  <h2>货品编号匹配</h2>
                  <p>已匹配 {preview.matched.skuCodes} 行，未匹配 {preview.unmatchedSkuCodes.length} 个货品编号。</p>
                </div>
                <a className="ds-button" href={withAppBasePath('/sales-units')}>
                  <Settings2 aria-hidden size={16} />
                  仓库编码
                </a>
              </div>
              <DataTable
                columns={unmatchedColumns}
                density="compact"
                emptyState={{ title: '货品编号已全部匹配' }}
                rowKey="id"
                rows={unmatchedRows(preview.unmatchedSkuCodes, 'sku')}
              />
            </section>
          </div>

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
            {preview.confirmable ? '当前批次已全部匹配。确认后后端会按仓库和发货日期覆盖既有 active 出库记录，再写入本批次。' : `未匹配或校验异常未解决前不可导入；本批次不会部分导入。先解决 ${blockedCount} 个未匹配后重新预览。`}
          </div>
          <div className="outbound-page__actions">
            <button className="ds-button" onClick={onRepreview} type="button">
              <RefreshCw aria-hidden size={16} />
              重新预览
            </button>
            <button className="ds-button ds-button--primary" disabled={!preview.confirmable || confirming} onClick={onConfirm} type="button">
              <CheckCircle2 aria-hidden size={16} />
              {confirming ? '确认中' : '确认导入'}
            </button>
          </div>
        </div>
      ) : null}
    </DetailDrawer>
  );
}

export function OutboundImportPage({ route }: { route?: RouteDefinition }) {
  const canImport = usePermission('inventory.manage');
  const permissions = getRuntimePermissions();
  const inputRef = useRef<HTMLInputElement>(null);
  const [sourceFilename, setSourceFilename] = useState('');
  const [sourceRows, setSourceRows] = useState<StandardOutboundImportRow[]>([]);
  const [preview, setPreview] = useState<OutboundImportPreview | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function readWorkbook(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    setPreview(null);
    setMessage('正在读取原档 sheet...');
    try {
      const rows = parseOutboundRows((await readSheet(file, '原档', { parseNumber: (value) => value })) as unknown[][]);
      setSourceFilename(file.name);
      setSourceRows(rows);
      setMessage(`已读取 ${file.name}，共 ${rows.length} 行待预览。`);
    } catch (error) {
      setSourceFilename('');
      setSourceRows([]);
      setMessage(error instanceof Error ? error.message : '读取失败，请确认文件包含原档 sheet 和支持的出库模板。');
    } finally {
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  }

  async function runPreview() {
    if (!sourceFilename || sourceRows.length === 0) {
      setMessage('请先选择仓库出库 xlsx 文件。');
      return;
    }
    setLoading(true);
    setMessage('正在请求后端预览，确认前不会写入出库记录。');
    try {
      const response = await previewOutboundImport({ sourceFilename, rows: sourceRows });
      setPreview(response.data);
      setPreviewOpen(true);
      setMessage(response.data.confirmable ? '预览通过，可打开确认窗口确认导入。' : `预览存在未匹配，先解决 ${unresolvedCount(response.data)} 个问题。`);
    } catch (error) {
      setPreview(null);
      setMessage(error instanceof Error ? error.message : '出库导入预览失败，请检查文件名、权限或模板。');
    } finally {
      setLoading(false);
    }
  }

  async function runConfirm() {
    if (!preview?.confirmable) {
      setMessage(preview ? `先解决 ${unresolvedCount(preview)} 个未匹配。` : '请先生成可确认预览。');
      return;
    }
    setConfirming(true);
    setMessage('正在确认出库导入...');
    try {
      const response = await confirmOutboundImport(preview.batchId);
      setPreview(response.data);
      setMessage(`出库导入完成：新增 ${response.data.insertedRows ?? 0} 行，覆盖 ${response.data.supersededRows ?? 0} 行。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '确认导入失败，请检查批次状态或锁账状态。');
    } finally {
      setConfirming(false);
    }
  }

  const content = canImport ? (
    <div className="outbound-page">
      <PageHeader description="上传仓库导出的 xlsx 原档，后端预览全部匹配后才允许确认写入。" title={route?.title ?? '仓库出库导入'} />
      {message ? <span className="ds-value ds-value--muted" role="status">{message}</span> : null}
      <section className="outbound-page__panel">
        <div className="outbound-page__section-header">
          <div>
            <h2>上传出库文件</h2>
            <p>文件名用于识别仓库，读取 xlsx 的“原档”sheet 后提交标准行给后端预览。</p>
          </div>
          <StatusBadge label="未匹配不可导入" status="locked" size="sm" />
        </div>
        <div className="outbound-page__upload-row">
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
          <button className="ds-button ds-button--primary" disabled={loading || sourceRows.length === 0} onClick={() => void runPreview()} type="button">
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
              <p>{preview.warehouse.name} / {periodText(preview)} / 有效 {preview.rowCount} 行。</p>
            </div>
            <button className="ds-button ds-button--primary" onClick={() => setPreviewOpen(true)} type="button">
              打开确认窗口
            </button>
          </div>
        </section>
      ) : (
        <EmptyState description="选择 xlsx 并生成预览后，会展示仓库、发货日期、跳过行、覆盖影响和未匹配清单。" title="等待出库预览" />
      )}

      <ImportPreviewWindow
        confirming={confirming}
        onClose={() => setPreviewOpen(false)}
        onConfirm={() => void runConfirm()}
        onRepreview={() => void runPreview()}
        open={previewOpen}
        preview={preview}
      />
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
