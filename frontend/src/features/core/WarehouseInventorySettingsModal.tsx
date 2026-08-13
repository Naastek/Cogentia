import { useEffect, useMemo, useState } from 'react';
import { Button, FeedbackNotice, Modal, Select, StatusBadge } from '@ds';
import { appApiErrorMessage } from '../../app/feedbackAdapter';
import {
  updateWarehouse,
  type WarehouseInventoryImportSettings,
  type WarehouseRecord
} from '../../api/services/inventory';

const presets: Array<{ label: string; value: string; settings: WarehouseInventoryImportSettings }> = [
  { label: '通用库存表', value: 'standard', settings: { fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '库存' } } },
  { label: '郴州景发库存表', value: 'jingfa', settings: { fields: { goodsCode: '库存编码', goodsName: '库存名称', quantity: '正品库存' } } },
  { label: '润佳库存表', value: 'runjia', settings: { fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '仓储库存' } } }
];

function initialSettings(warehouse: WarehouseRecord) {
  return structuredClone(warehouse.inventoryImportSettings ?? (/湖南|郴州|景发/.test(warehouse.name)
    ? presets[1].settings
    : presets[0].settings));
}

export function WarehouseInventorySettingsModal({ canManage, onClose, onSaved, warehouse }: {
  canManage: boolean;
  onClose: () => void;
  onSaved: (warehouse: WarehouseRecord) => void;
  warehouse: WarehouseRecord | null;
}) {
  const [settings, setSettings] = useState<WarehouseInventoryImportSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setSettings(warehouse ? initialSettings(warehouse) : null);
    setMessage(null);
  }, [warehouse]);

  const presetValue = useMemo(() => presets.find((preset) => settings && JSON.stringify(preset.settings) === JSON.stringify(settings))?.value ?? 'custom', [settings]);
  const validationMessage = useMemo(() => {
    if (!settings) return null;
    const values = Object.values(settings.fields).map((value) => value.trim());
    if (values.some((value) => !value)) return '三个字段都需要填写对应的文件列名。';
    if (new Set(values).size !== values.length) return '同一个文件列不能对应多个系统字段。';
    return null;
  }, [settings]);

  function setField(key: keyof WarehouseInventoryImportSettings['fields'], value: string) {
    setSettings((current) => current ? { ...current, fields: { ...current.fields, [key]: value } } : current);
    setMessage(null);
  }

  async function save() {
    if (!warehouse || !settings || validationMessage) return;
    setSaving(true);
    try {
      const response = await updateWarehouse(warehouse.id, {
        inventoryImportSettings: {
          fields: Object.fromEntries(Object.entries(settings.fields).map(([key, value]) => [key, value.trim()])) as WarehouseInventoryImportSettings['fields']
        }
      });
      onSaved(response.data);
    } catch (error) {
      setMessage(appApiErrorMessage(error, '库存导入设置保存失败，请稍后重试。'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      description="设置该仓库库存文件的列名。实际导入时仍可根据本次文件临时调整。"
      onOpenChange={(open) => !open && !saving && onClose()}
      open={Boolean(warehouse)}
      title={warehouse ? `${warehouse.name} · 库存导入设置` : '库存导入设置'}
    >
      {warehouse && settings ? (
        <div className="core-page__modal-shell">
          <div className="core-page__modal-header">
            <div><h2>库存文件字段</h2><span className="ds-value ds-value--muted">所有匹配都以货品编号为中心。</span></div>
            <StatusBadge label={warehouse.inventoryImportSettings ? '已配置' : '使用推荐值'} status={warehouse.inventoryImportSettings ? 'active' : 'pending'} size="sm" />
          </div>
          <div className="core-page__modal-body ds-scrollarea">
            <label className="core-page__write-field"><span>列名预设</span><Select ariaLabel="库存列名预设" disabled={!canManage} onValueChange={(value) => {
              const preset = presets.find((item) => item.value === value);
              if (preset) setSettings(structuredClone(preset.settings));
            }} options={[...presets.map(({ label, value }) => ({ label, value })), { label: '自定义', value: 'custom', disabled: true }]} value={presetValue} /></label>
            <div className="core-page__write-grid">
              <label className="core-page__write-field"><span>货品编号对应列名</span><input aria-label="库存货品编号对应列名" className="ds-input" disabled={!canManage} onChange={(event) => setField('goodsCode', event.target.value)} value={settings.fields.goodsCode} /></label>
              <label className="core-page__write-field"><span>货品名称对应列名</span><input aria-label="库存货品名称对应列名" className="ds-input" disabled={!canManage} onChange={(event) => setField('goodsName', event.target.value)} value={settings.fields.goodsName} /></label>
              <label className="core-page__write-field"><span>库存数量对应列名</span><input aria-label="库存数量对应列名" className="ds-input" disabled={!canManage} onChange={(event) => setField('quantity', event.target.value)} value={settings.fields.quantity} /></label>
            </div>
            {validationMessage ? <FeedbackNotice tone="warning">{validationMessage}</FeedbackNotice> : null}
            {message ? <FeedbackNotice tone="error">{message}</FeedbackNotice> : null}
          </div>
          <div className="core-page__modal-footer">
            <Button disabled={saving} onClick={onClose} variant="secondary">关闭</Button>
            {canManage ? <Button disabled={Boolean(validationMessage)} loading={saving} loadingLabel="正在保存" onClick={() => void save()} variant="primary">保存库存导入设置</Button> : null}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
