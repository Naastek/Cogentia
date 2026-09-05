import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, Pencil, RefreshCw } from 'lucide-react';
import {
  AppShell,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  Input,
  KpiCard,
  LoadingState,
  Modal,
  NoPermissionState,
  OperationNotification,
  PageHeader,
  SectionHeader,
  Select,
  StatusBadge
} from '@ds';
import type { Column } from '@ds';
import { getRuntimePermissions, hasAnyPermission } from '@lib/permission';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  confirmSalesUnitWarehouseCodes,
  listGoods,
  listSalesUnitWarehouseCodeMappings,
  previewSalesUnitWarehouseCodes,
  type ProductTableRow,
  type SalesUnitWarehouseCodeMappingRecord
} from '../../api/services/products';
import './OutboundPages.css';

type MappingFilter = 'all' | 'matched' | 'pending' | 'different';

function navigate(href: string) {
  window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
}

function parentSalesVolumeHref() {
  const fallback = '/sales/volume';
  const returnPath = window.history.state?.__cogentiaReturnPath;
  if (typeof returnPath !== 'string') return fallback;
  const parent = new URL(returnPath, window.location.origin);
  return parent.pathname.endsWith(fallback) ? `${parent.pathname}${parent.search}${parent.hash}` : fallback;
}

function text(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function goodsId(row: ProductTableRow) {
  return text(row.salesUnitId ?? row.id);
}

function goodsName(row: ProductTableRow) {
  return text(row.name ?? row.salesUnitName ?? row.salesUnitCode ?? goodsId(row));
}

function goodsLabel(row: ProductTableRow) {
  const code = text(row.salesUnitCode);
  const name = goodsName(row);
  return code && code !== name ? `${code} · ${name}` : name;
}

function formatDateTime(value: string) {
  if (!value) return '尚无销量记录';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).format(parsed);
}

function mappingStatus(row: SalesUnitWarehouseCodeMappingRecord) {
  if (row.salesUnitKind === 'unmatched') return { label: '未关联货品', status: 'warning' as const };
  if (row.salesUnitKind === 'archived') return { label: '货品已归档', status: 'locked' as const };
  if (row.codeReviewStatus === 'pending') return { label: '待校正货品', status: 'pending' as const };
  return { label: '已匹配', status: 'success' as const };
}

export function OutboundMappingsPage({ route }: { route?: RouteDefinition }) {
  const canView = hasAnyPermission(['outbound.view', 'inventory.view', 'inventory.manage', 'salesData.view']);
  const canEdit = hasAnyPermission(['salesUnit.edit']);
  const [rows, setRows] = useState<SalesUnitWarehouseCodeMappingRecord[]>([]);
  const [goods, setGoods] = useState<ProductTableRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [keyword, setKeyword] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [statusFilter, setStatusFilter] = useState<MappingFilter>('all');
  const [editing, setEditing] = useState<SalesUnitWarehouseCodeMappingRecord | null>(null);
  const [selectedGoodsId, setSelectedGoodsId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!canView) {
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([listSalesUnitWarehouseCodeMappings(), canEdit ? listGoods() : Promise.resolve({ data: [] as ProductTableRow[] })])
      .then(([mappingResponse, goodsResponse]) => {
        if (!active) return;
        setRows(mappingResponse.data);
        setGoods(goodsResponse.data.filter((row) => text(row.status) !== '已归档' && text(row.status) !== 'archived'));
      })
      .catch((loadError) => {
        if (!active) return;
        const message = getApiErrorMessage(loadError, '货品匹配数据加载失败，请稍后重试。');
        setError(message);
        notifyApiError(loadError, message, { dedupeKey: 'outbound-mappings-load' });
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [canEdit, canView, reloadToken]);

  const warehouses = useMemo(() => Array.from(new Map(rows.map((row) => [row.warehouseId, row.warehouseName])).entries()), [rows]);
  const filteredRows = useMemo(() => {
    const normalizedKeyword = keyword.trim().toLocaleLowerCase();
    return rows.filter((row) => {
      if (warehouseId && row.warehouseId !== warehouseId) return false;
      const status = mappingStatus(row);
      if (statusFilter === 'matched' && status.status !== 'success') return false;
      if (statusFilter === 'pending' && status.status === 'success') return false;
      if (statusFilter === 'different' && row.historicalDifferentCount === 0) return false;
      if (!normalizedKeyword) return true;
      return [row.shippingCode, row.warehouseName, row.salesUnitName, row.goodsCode, row.latestBatchId]
        .some((value) => text(value).toLocaleLowerCase().includes(normalizedKeyword));
    });
  }, [keyword, rows, statusFilter, warehouseId]);

  const activeRecordCount = rows.reduce((sum, row) => sum + row.activeRecordCount, 0);
  const pendingCount = rows.filter((row) => mappingStatus(row).status !== 'success').length;
  const historicalDifferentCount = rows.reduce((sum, row) => sum + row.historicalDifferentCount, 0);

  const columns = useMemo<Array<Column<SalesUnitWarehouseCodeMappingRecord>>>(() => [
    { key: 'shippingCode', title: '导入货品编号', width: 170 },
    { key: 'warehouseName', title: '仓库', width: 150 },
    {
      key: 'salesUnitName',
      title: '当前匹配到货品中心',
      render: (row) => (
        <div className="outbound-mappings__goods-cell">
          <strong>{row.salesUnitName}</strong>
          <span>{row.goodsCode || '尚未关联货品编号'}</span>
        </div>
      )
    },
    {
      key: 'mappingStatus',
      title: '匹配状态',
      width: 130,
      render: (row) => {
        const status = mappingStatus(row);
        return <StatusBadge label={status.label} status={status.status} size="sm" />;
      }
    },
    { key: 'activeRecordCount', title: '当前销量行', width: 110, render: (row) => row.activeRecordCount.toLocaleString('zh-CN') },
    {
      key: 'historicalDifferentCount',
      title: '历史绑定',
      width: 130,
      render: (row) => row.historicalDifferentCount > 0
        ? <StatusBadge label={`${row.historicalDifferentCount} 行不同`} status="warning" size="sm" />
        : <span className="ds-value ds-value--muted">一致</span>
    },
    { key: 'latestImportedAt', title: '最近导入', width: 170, render: (row) => formatDateTime(row.latestImportedAt) },
    {
      key: 'actions',
      title: '操作',
      width: 110,
      render: (row) => (
        <Button
          disabled={!canEdit}
          disabledReason={!canEdit ? '当前账号只能查看货品匹配，不能保存修改。' : undefined}
          leadingIcon={<Pencil aria-hidden size={15} />}
          onClick={() => {
            setEditing(row);
            setSelectedGoodsId(row.salesUnitId);
            setSaveError(null);
          }}
          variant="ghost"
        >修改</Button>
      )
    }
  ], [canEdit]);

  async function saveMapping() {
    if (!editing || !selectedGoodsId) return;
    const selectedGoods = goods.find((row) => goodsId(row) === selectedGoodsId);
    if (!selectedGoods) {
      setSaveError('请选择一个有效货品。');
      return;
    }
    setSaving(true);
    setSaveError(null);
    const operation = beginAppOperation('正在保存货品匹配', { dedupeKey: 'outbound-mapping-save' });
    try {
      const previewResponse = await previewSalesUnitWarehouseCodes([{
        rowNo: 1,
        productName: goodsName(selectedGoods),
        shippingCode: editing.shippingCode,
        warehouseName: editing.warehouseName,
        salesUnitId: selectedGoodsId
      }]);
      const previewRow = previewResponse.data.rows[0];
      if (!previewRow || previewRow.errors.length > 0 || previewRow.action === 'error') {
        throw new Error(previewRow?.errors.join('；') || '匹配检查未通过。');
      }
      await confirmSalesUnitWarehouseCodes([previewRow]);
      operation.update({ message: '货品匹配已保存，后续导入将使用新规则。', tone: 'success' });
      setEditing(null);
      setReloadToken((value) => value + 1);
    } catch (saveFailure) {
      const message = getApiErrorMessage(saveFailure, '货品匹配保存失败，请稍后重试。');
      setSaveError(message);
      operation.dismiss();
      notifyApiError(saveFailure, message, { dedupeKey: 'outbound-mapping-save-failed' });
    } finally {
      setSaving(false);
    }
  }

  const shell = (content: ReactNode) => (
    <AppShell activeCenter={route?.centerId ?? 'sales'} activePage={route?.pageId ?? 'sales-volume'} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      {content}
    </AppShell>
  );

  if (!canView) {
    return shell(<NoPermissionState description="当前角色不能查看销量货品匹配" requiredPermission="outbound.view" />);
  }
  if (loading) {
    return shell(<div className="outbound-page"><LoadingState label="正在加载货品匹配" skeleton={{ rows: 8, variant: 'table' }} /></div>);
  }
  if (error) {
    return shell(<div className="outbound-page"><ErrorState description={error} errorCode="OUTBOUND_MAPPING_LOAD_FAILED" onRetry={() => setReloadToken((value) => value + 1)} /></div>);
  }

  return shell(
    <div className="outbound-page">
      <PageHeader
        description="查看已导入货品编号当前匹配到哪个货品，并维护后续导入使用的匹配规则。"
        secondaryActions={[
          { key: 'back', label: '返回销售数据', icon: <ArrowLeft aria-hidden size={16} />, onClick: () => navigate(parentSalesVolumeHref()) },
          { key: 'refresh', label: '刷新', icon: <RefreshCw aria-hidden size={16} />, onClick: () => setReloadToken((value) => value + 1) }
        ]}
        title={route?.title ?? '货品匹配管理'}
      />

      <FeedbackNotice tone="info" title="匹配规则与历史销量分开管理">
        此修改仅对后续导入生效；已结算月份不受影响。若需调整历史数据，请提交审核。
      </FeedbackNotice>

      <div className="outbound-page__kpis">
        <KpiCard title="匹配规则" value={rows.length} format="quantity" unit="条" />
        <KpiCard title="当前销量行" value={activeRecordCount} format="quantity" unit="行" />
        <KpiCard title="需校正匹配" value={pendingCount} format="quantity" unit="个" status={pendingCount > 0 ? 'warning' : 'normal'} />
        <KpiCard title="历史绑定不同" value={historicalDifferentCount} format="quantity" unit="行" status={historicalDifferentCount > 0 ? 'warning' : 'normal'} />
      </div>

      <section className="outbound-page__panel">
        <SectionHeader
          action={!canEdit ? <StatusBadge label="只读" status="locked" size="sm" /> : null}
          meta="按导入货品编号查看货品中心绑定、销量记录和最近一次导入；选择一行可打开修改操作。"
          title="已导入货品的匹配关系"
        />
        <div className="outbound-mappings__filters" aria-label="匹配筛选">
          <label className="ds-field">
            <span>搜索</span>
            <Input aria-label="搜索货品匹配" onChange={(event) => setKeyword(event.target.value)} placeholder="货品编号、名称、批次" type="search" value={keyword} />
          </label>
          <label className="ds-field">
            <span>仓库</span>
            <Select ariaLabel="筛选仓库" onValueChange={setWarehouseId} options={warehouses.map(([value, label]) => ({ value, label }))} placeholder="全部仓库" value={warehouseId} />
          </label>
          <label className="ds-field">
            <span>状态</span>
            <Select
              ariaLabel="筛选匹配状态"
              onValueChange={(value) => setStatusFilter(value as MappingFilter)}
              options={[
                { value: 'all', label: '全部状态' },
                { value: 'matched', label: '已匹配' },
                { value: 'pending', label: '需校正匹配' },
                { value: 'different', label: '历史绑定不同' }
              ]}
              value={statusFilter}
            />
          </label>
        </div>
        {filteredRows.length === 0 ? (
          <EmptyState title="没有符合条件的匹配" description={rows.length === 0 ? '完成一次出库导入后，货品编号匹配会显示在这里。' : '请调整搜索、仓库或状态筛选。'} />
        ) : (
          <DataTable
            columns={columns}
            density="compact"
            preferenceKey="outbound-mappings.workspace"
            rowKey="shippingCode"
            rows={filteredRows}
            toolbar={{ densityToggle: true }}
          />
        )}
      </section>

      <Modal
        closeOnBackdrop={!saving}
        closeOnEscape={!saving}
        description={editing ? `${editing.shippingCode} / ${editing.warehouseName}` : undefined}
        onOpenChange={(open) => !open && !saving && setEditing(null)}
        open={Boolean(editing)}
        title="修改货品匹配"
      >
        {editing ? (
          <div className="outbound-mappings__editor">
            <div className="outbound-mappings__editor-summary">
              <span>当前匹配</span>
              <strong>{editing.salesUnitName}</strong>
              <small>{editing.goodsCode || '尚未关联货品编号'} · 当前销量 {editing.activeRecordCount} 行</small>
            </div>
            <label className="ds-field">
              <span>改为货品中心货品</span>
              <Select
                ariaLabel="选择新的匹配货品"
                disabled={saving}
                onValueChange={setSelectedGoodsId}
                options={goods.map((row) => ({ value: goodsId(row), label: goodsLabel(row) })).filter((option) => option.value)}
                placeholder="选择货品"
                value={selectedGoodsId}
              />
            </label>
            <FeedbackNotice tone="warning" title="此次保存不会改写历史销量">
              保存后只更新后续导入识别规则。历史绑定不同的记录仍按原确认结果统计；如需更正锁账或历史数据，应走独立的审核更正流程。
            </FeedbackNotice>
            <OperationNotification message={saveError} tone="error" />
            <footer className="ds-modal__footer">
              <Button disabled={saving} onClick={() => setEditing(null)}>取消</Button>
              <Button disabled={!selectedGoodsId || selectedGoodsId === editing.salesUnitId} loading={saving} loadingLabel="正在保存" onClick={() => void saveMapping()} variant="primary">保存匹配</Button>
            </footer>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
