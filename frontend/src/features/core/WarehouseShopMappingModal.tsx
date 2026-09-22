import { useEffect, useMemo, useState } from 'react';
import { acknowledgement, Button, ConfirmDialog, DataTable, ErrorState, FeedbackNotice, LoadingState, Modal, Select, StatusBadge } from '@ds';
import type { Column } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  listPlatformShops,
  listWarehouseShopFieldValues,
  isWarehouseShopMappingOutcomeUnknown,
  saveWarehouseShopFieldMappings,
  type PlatformShopRecord,
  type WarehouseShopFieldValueRecord
} from '../../api/services/platformShops';
import type { WarehouseRecord } from '../../api/services/inventory';

type Props = {
  canManage: boolean;
  onClose: () => void;
  readOnlyReason?: string;
  warehouse: WarehouseRecord | null;
};

function activeShopOptions(shops: PlatformShopRecord[]) {
  return shops
    .filter((shop) => shop.status !== 'archived' && shop.status !== '已归档')
    .map((shop) => ({ label: `${shop.shop} / ${shop.shopCode}`, value: shop.id }));
}

function seenDate(value: string | null) {
  return value ? value.slice(0, 10) : '历史匹配保留';
}

export function WarehouseShopMappingModal({ canManage, onClose, readOnlyReason, warehouse }: Props) {
  const [rows, setRows] = useState<WarehouseShopFieldValueRecord[]>([]);
  const [shops, setShops] = useState<PlatformShopRecord[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveConfirmationOpen, setSaveConfirmationOpen] = useState(false);

  const shopOptions = useMemo(() => activeShopOptions(shops), [shops]);
  const dirtyRows = useMemo(() => rows.filter((row) => {
    const draft = drafts[row.normalizedSourceShopValue] ?? '';
    return Boolean(draft) && draft !== (row.shopId ?? '');
  }), [drafts, rows]);

  useEffect(() => {
    if (!warehouse) {
      setRows([]);
      setShops([]);
      setDrafts({});
      setError(null);
      setSaveConfirmationOpen(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError(null);
    void Promise.all([listWarehouseShopFieldValues(warehouse.id), listPlatformShops()])
      .then(([fieldValuesResponse, shopsResponse]) => {
        if (!active) return;
        setRows(fieldValuesResponse.data);
        setShops(shopsResponse.data);
        setDrafts(Object.fromEntries(fieldValuesResponse.data.map((row) => [row.normalizedSourceShopValue, row.shopId ?? ''])));
        setSaveConfirmationOpen(false);
      })
      .catch((loadError) => {
        if (active) setError(getApiErrorMessage(loadError, '仓库历史店铺字段加载失败，请稍后重试。'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [warehouse]);

  async function save() {
    if (!warehouse || dirtyRows.length === 0) return;
    setSaving(true);
    try {
      const response = await saveWarehouseShopFieldMappings(warehouse.id, dirtyRows.map((row) => ({
        sourceShopValue: row.sourceShopValue,
        shopId: drafts[row.normalizedSourceShopValue]!,
        expectedShopId: row.shopId
      })));
      setRows(response.data);
      setDrafts(Object.fromEntries(response.data.map((row) => [row.normalizedSourceShopValue, row.shopId ?? ''])));
      acknowledgement.success(`已保存 ${dirtyRows.length} 个店铺字段匹配。`, {
        dedupeKey: `warehouse-shop-mappings-saved:${warehouse.id}`,
        title: '店铺字段匹配已保存'
      });
    } catch (saveError) {
      acknowledgement.error(getApiErrorMessage(saveError, '店铺字段匹配保存失败，请刷新后重试。'), {
        dedupeKey: `warehouse-shop-mappings-save-error:${warehouse.id}`,
        title: isWarehouseShopMappingOutcomeUnknown(saveError) ? '保存结果待确认' : '店铺字段匹配未能保存'
      });
    } finally {
      setSaving(false);
    }
  }

  const columns: Column<WarehouseShopFieldValueRecord>[] = [
    {
      key: 'sourceShopValue',
      title: '历史店铺字段值',
      sortable: true,
      width: 260,
      render: (row) => (
        <div className="core-page__shop-field-value">
          <span>{row.sourceShopValue}</span>
          {row.sourceVariants.length > 1 ? (
            <span className="ds-value ds-value--muted">历史写法：{row.sourceVariants.join('、')}</span>
          ) : null}
        </div>
      )
    },
    { key: 'occurrenceCount', title: '历史出现次数', sortable: true, type: 'quantity', width: 132 },
    {
      key: 'lastSeenAt',
      title: '最近出现',
      sortable: true,
      width: 132,
      render: (row) => <span className="ds-value ds-value--muted">{seenDate(row.lastSeenAt)}</span>
    },
    {
      key: 'mappingStatus',
      title: '状态',
      width: 104,
      render: (row) => <StatusBadge label={row.shopId ? '已匹配' : '待匹配'} status={row.shopId ? 'active' : 'pending'} size="sm" />
    },
    {
      key: 'shopId',
      title: '对应系统店铺',
      width: 300,
      render: (row) => (
        <Select
          ariaLabel={`${row.sourceShopValue} 对应系统店铺`}
          disabled={!canManage || saving || shopOptions.length === 0}
          onValueChange={(shopId) => {
            setDrafts((current) => ({ ...current, [row.normalizedSourceShopValue]: shopId }));
          }}
          options={shopOptions}
          placeholder="选择对应店铺"
          value={drafts[row.normalizedSourceShopValue] ?? ''}
        />
      )
    }
  ];

  return (
    <Modal
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      description="查看该仓库当前实际生效的店铺归属并进行更正；保存将同步更正历史归属。"
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      open={Boolean(warehouse)}
      size="workspace"
      title={warehouse ? `${warehouse.name} · 店铺字段匹配` : '仓库店铺字段匹配'}
    >
      {warehouse ? (
        <div className="core-page__modal-shell core-page__warehouse-shop-mappings">
          <div className="core-page__modal-header">
            <div>
              <h2>{warehouse.name} · 店铺字段匹配</h2>
              <span className="ds-value ds-value--muted">字段值包含当前可恢复的历史数据；从现在起，每次检查过的来源值都会持续保留。选择系统店铺后统一保存。</span>
            </div>
            <StatusBadge label={`${rows.length} 个字段值`} status={rows.some((row) => !row.shopId) ? 'pending' : 'active'} size="sm" />
          </div>
          <div className="core-page__modal-body ds-scrollarea">
            {loading ? <LoadingState label="正在加载仓库历史店铺字段" /> : null}
            {error && !loading ? <ErrorState description={error} errorCode="WAREHOUSE_SHOP_FIELDS_LOAD_FAILED" /> : null}
            {!loading && !error ? (
              <DataTable
                columns={columns}
                density="compact"
                emptyState={{ title: '暂无历史店铺字段', description: '该仓库尚未检查或确认包含店铺字段的出库数据。' }}
                preferenceKey="inventory.warehouse-shop-field-mappings"
                quickSearch
                rowKey="normalizedSourceShopValue"
                rowStatus={(row) => row.shopId ? 'active' : 'pending'}
                rows={rows}
                toolbar={{ densityToggle: true }}
              />
            ) : null}
            {canManage ? <FeedbackNotice tone="warning">保存会更正该仓库对应来源编码的历史店铺归属，包括已锁定月份；相关统计会按更正后的归属重新计算，并保留操作审计。</FeedbackNotice> : null}
            {!canManage ? <FeedbackNotice tone="info">{readOnlyReason ?? '当前账号可以查看历史字段，但没有仓库管理权限，不能修改匹配。'}</FeedbackNotice> : null}
          </div>
          <div className="core-page__modal-footer">
            <Button disabled={saving} onClick={onClose} variant="secondary">关闭</Button>
            {canManage ? (
              <Button
                disabled={dirtyRows.length === 0}
                disabledReason={dirtyRows.length === 0 ? '请先选择或修改对应店铺' : undefined}
                loading={saving}
                loadingLabel="正在保存"
                onClick={() => setSaveConfirmationOpen(true)}
                variant="primary"
              >
                保存匹配{dirtyRows.length > 0 ? `（${dirtyRows.length}）` : ''}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <ConfirmDialog
        confirmText="确认保存"
        description={`将保存 ${dirtyRows.length} 个来源编码的店铺归属。保存会更正该仓库对应来源编码的历史店铺归属，包括已锁定月份；相关统计会按更正后的归属重新计算。系统会保留本次更正的操作审计。确认后保存。`}
        onCancel={() => setSaveConfirmationOpen(false)}
        onConfirm={() => { setSaveConfirmationOpen(false); void save(); }}
        open={saveConfirmationOpen}
        title="确认保存店铺匹配"
      />
    </Modal>
  );
}
