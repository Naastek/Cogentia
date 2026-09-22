import { useEffect, useRef, useState } from 'react';
import './styles.css';
import { acknowledgement, Button, ConfirmDialog, ContextNote, DataTable, ErrorState, LoadingState, Modal, notification } from '@ds';
import type { Column } from '@ds';
import { MappingCell } from './MappingCell';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { type WarehouseRecord } from '../../api/services/inventory';
import { isWarehouseShopMappingOutcomeUnknown, listShopMappingWarehouses, listPlatformShops, listWarehouseShopFieldValues, saveWarehouseShopFieldMappings, type PlatformShopRecord, type WarehouseShopFieldValueRecord } from '../../api/services/platformShops';

export type ShopMappingContext = { warehouseId: string; sourceValues: string[] };
type Props = { open: boolean; onClose: () => void; canManage: boolean; context?: ShopMappingContext; recheckAfterSave?: boolean; onSaved?: () => void | Promise<void> };
type WarehouseFields = { warehouse: WarehouseRecord; rows: WarehouseShopFieldValueRecord[] };
type Drafts = Record<string, Record<string, string>>;

export function ShopWarehouseMappingModal({ open, onClose, canManage, context, recheckAfterSave = true, onSaved }: Props) {
  const [shops, setShops] = useState<PlatformShopRecord[]>([]);
  const [fields, setFields] = useState<WarehouseFields[]>([]);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [editingCell, setEditingCell] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'save' | 'close' | null>(null);
  const savingRef = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    generation.current += 1;
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    setDrafts({});
    setEditingCell(null);
    setConfirm(null);
    void Promise.all([listPlatformShops(), listShopMappingWarehouses()]).then(async ([shopResponse, warehouseResponse]) => {
      const nextFields = await Promise.all(warehouseResponse.data
        .filter((warehouse) => !['archived', '已归档'].includes(warehouse.status))
        .map(async (warehouse) => ({ warehouse, rows: (await listWarehouseShopFieldValues(warehouse.id)).data })));
      if (active) {
        setShops(shopResponse.data);
        setFields(nextFields);
      }
    }).catch((loadError) => {
      if (active) setError(getApiErrorMessage(loadError, '店铺与仓库店铺编码加载失败，请重试。'));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; generation.current += 1; };
  }, [open, reload, context]);

  const changes = fields.flatMap(({ warehouse, rows }) => rows.flatMap((row) => {
    const shopId = drafts[warehouse.id]?.[row.normalizedSourceShopValue];
    return shopId && shopId !== row.shopId ? [{ warehouse, row, shopId, expectedShopId: row.shopId }] : [];
  }));
  const activeShops = shops.filter((shop) => !['archived', '已归档'].includes(shop.status));
  const shopName = (id: string) => shops.find((shop) => shop.id === id)?.shop ?? id;

  function close() {
    if (savingRef.current) return;
    if (changes.length) setConfirm('close');
    else onClose();
  }

  async function save() {
    if (!canManage || savingRef.current || !changes.length) return;
    savingRef.current = true;
    setSaving(true);
    setEditingCell(null);
    setConfirm(null);
    const saved: string[] = [];
    const requestGeneration = generation.current;
    try {
      // Each warehouse is an existing atomic operation. Retain failed drafts for retry.
      for (const { warehouse } of fields) {
        const assignments = changes.filter((change) => change.warehouse.id === warehouse.id);
        if (!assignments.length) continue;
        const response = await saveWarehouseShopFieldMappings(warehouse.id, assignments.map(({ row, shopId, expectedShopId }) => ({
          sourceShopValue: row.sourceShopValue,
          shopId,
          expectedShopId
        })));
        if (generation.current !== requestGeneration) return;
        setFields((current) => current.map((entry) => entry.warehouse.id === warehouse.id ? { ...entry, rows: response.data } : entry));
        setDrafts((current) => { const next = { ...current }; delete next[warehouse.id]; return next; });
        saved.push(warehouse.name);
      }
      notification.success('仓库店铺匹配已保存。');
      await onSaved?.();
    } catch (saveError) {
      if (generation.current !== requestGeneration) return;
      const outcomeUnknown = isWarehouseShopMappingOutcomeUnknown(saveError);
      acknowledgement.error(`${saved.length ? `${saved.join('、')}已保存；其余修改${outcomeUnknown ? '尚待确认' : '尚未保存'}。` : ''}${getApiErrorMessage(saveError, '匹配保存失败，请重试。')}`, { title: outcomeUnknown ? '保存结果待确认' : '匹配未全部保存' });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const columns: Column<PlatformShopRecord>[] = [
    { key: 'shop', title: '系统店铺', width: 280, align: 'left', render: (shop) => <div className="shop-warehouse-mapping__shop"><strong>{shop.shop}</strong><span>{shop.platform} · {shop.shopCode}</span></div> },
    ...fields.map(({ warehouse, rows }): Column<PlatformShopRecord> => ({
      key: warehouse.id,
      title: `${warehouse.name} · 店铺名称／编码`,
      width: 340,
      align: 'left',
      render: (shop) => {
        const cellKey = JSON.stringify([warehouse.id, shop.id]);
        const candidates = context ? rows.filter((row) => warehouse.id === context.warehouseId && context.sourceValues.some((value) => row.sourceShopValue === value || row.sourceVariants.includes(value))) : rows;
        return <MappingCell
          shopId={shop.id} shop={shop.shop} warehouse={warehouse.name}
          rows={rows} candidates={candidates} drafts={drafts[warehouse.id] ?? {}}
          canManage={canManage && (!context || warehouse.id === context.warehouseId)}
          saving={saving} open={editingCell === cellKey && !saving && canManage}
          unavailable={context ? '本次来源值不可用，请重新检查' : '暂无历史来源值'}
          shopName={shopName}
          onOpenChange={(next) => setEditingCell(next ? cellKey : null)}
          onAssign={(value) => setDrafts((current) => ({ ...current, [warehouse.id]: { ...current[warehouse.id], [value]: shop.id } }))}
        />;
      }
    }))
  ];

  return <>
    <Modal open={open} onOpenChange={(next) => { if (!next) close(); }} closeOnBackdrop={!saving} closeOnEscape={!saving && editingCell === null} size="workspace" title="仓库店铺匹配">
      <div className="shop-warehouse-mapping__shell">
        <div className="shop-warehouse-mapping__header"><h2>仓库店铺匹配</h2><p>每个仓库可关联多个来源值，分别维护。</p></div>
        <div className="shop-warehouse-mapping__body ds-scrollarea">
          {loading ? <LoadingState label="正在加载店铺与仓库店铺编码" /> : error ? <ErrorState description={error} onRetry={() => setReload((value) => value + 1)} /> : <>
            {context ? <ContextNote>本次待匹配：{context.sourceValues.join('、')}。{recheckAfterSave ? '保存后将重新检查当前导入。' : '保存后需由有导入权限的账号重新检查当前导入。'}</ContextNote> : null}
            {!canManage ? <ContextNote>当前账号仅可查看匹配关系。</ContextNote> : null}
            {fields.length ? <DataTable frozenLeft={1} preferences={false} preferenceKey="platform-shops.warehouse-mappings" columns={columns} rows={activeShops} rowKey="id" density="compact" quickSearch emptyState={{ title: '暂无可匹配店铺' }} /> : <ContextNote>暂无可用仓库，请先维护仓库资料。</ContextNote>}
          </>}
        </div>
        <div className="shop-warehouse-mapping__footer">
          <p className="shop-warehouse-mapping__footer-note">调整归属会同步更正历史记录，含已锁定月份，并保留操作审计。</p>
          <Button disabled={saving} onClick={close} variant="secondary">关闭</Button>
          {canManage ? <>
            <Button disabled={saving || changes.length === 0} onClick={() => { setDrafts({}); setEditingCell(null); }} variant="secondary">撤销未保存修改</Button>
            <Button disabled={loading || Boolean(error) || changes.length === 0} loading={saving} loadingLabel="正在保存" onClick={() => setConfirm('save')} variant="primary">保存匹配{changes.length ? `（${changes.length}）` : ''}</Button>
          </> : null}
        </div>
      </div>
    </Modal>
    <ConfirmDialog open={confirm !== null} title={confirm === 'close' ? '放弃未保存的匹配？' : '确认保存店铺匹配'} description={confirm === 'close'
      ? '关闭后将放弃本次尚未保存的修改。'
      : `${changes.map(({ warehouse, row, shopId, expectedShopId }) => `${warehouse.name} / ${row.sourceShopValue}：${expectedShopId ? shopName(expectedShopId) : '未匹配'} → ${shopName(shopId)}`).join('；')}。保存会更正该仓库对应来源编码的历史店铺归属，包括已锁定月份；相关统计会按更正后的归属重新计算。系统会保留本次更正的操作审计。确认后保存。`} confirmText={confirm === 'close' ? '放弃并关闭' : '确认保存'} onCancel={() => setConfirm(null)} onConfirm={() => { if (confirm === 'close') { setConfirm(null); onClose(); } else void save(); }} />
  </>;
}
