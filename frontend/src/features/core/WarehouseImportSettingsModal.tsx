import { useEffect, useMemo, useState } from 'react';
import { Button, FeedbackNotice, FormField, Input, Modal, Select, StatusBadge } from '@ds';
import { appApiErrorMessage } from '../../app/feedbackAdapter';
import {
  updateWarehouse,
  type WarehouseOutboundImportFieldKey,
  type WarehouseOutboundImportSettings,
  type WarehouseRecord
} from '../../api/services/inventory';

type FieldDefinition = {
  key: WarehouseOutboundImportFieldKey;
  label: string;
  description: string;
  required: boolean;
};

const fieldDefinitions: FieldDefinition[] = [
  { key: 'sourceDocumentNo', label: '出库单定位 ID', description: '同一仓库内稳定识别一张 CK 出库单，用于增量新增或更新', required: true },
  { key: 'sourceSubOrderNo', label: '子单定位 ID', description: '与货品编号共同稳定识别 CK 出库单内的一条明细', required: true },
  { key: 'shopName', label: '店铺', description: '用于匹配系统店铺及别名', required: true },
  { key: 'skuCode', label: '货品编号', description: '匹配货品中心的统一编号', required: true },
  { key: 'productName', label: '货品名称', description: '用于未匹配行的人工确认', required: false },
  { key: 'quantity', label: '出库数量', description: '写入销量与库存出库数量', required: true },
  { key: 'orderNo', label: '订单号', description: '识别同一业务订单', required: true },
  { key: 'expressNo', label: '快递单号', description: '用于包裹级金额去重', required: false },
  { key: 'paidAt', label: '付款日期', description: '作为销售日期的辅助依据', required: false },
  { key: 'shippedAt', label: '出库日期', description: '归属出库期间与结算月份', required: true },
  { key: 'salesAmount', label: '销售金额', description: '仅在仓库销售额规则启用时读取', required: false },
  { key: 'shippingAddress', label: '合并地域', description: '适用于一个字段同时包含省市区，由服务器拆分和标准化', required: false },
  { key: 'shippingProvince', label: '收货省份', description: '结构化省份列，由服务器标准化为省级快照', required: false },
  { key: 'shippingCity', label: '收货城市', description: '结构化城市列，由服务器在所属省份内匹配', required: false },
  { key: 'shippingDistrict', label: '收货区县', description: '结构化区县列，用于精确到区县', required: false }
];

const regionFieldKeys: WarehouseOutboundImportFieldKey[] = ['shippingAddress', 'shippingProvince', 'shippingCity', 'shippingDistrict'];

const templateOptions = [
  { label: '润佳 · 合并地域 / 行金额', value: 'runjia_chuzhou' },
  { label: '郴州景发 · 省市区分列 / 包裹金额', value: 'jingfa_chenzhou' }
];

const templateProfiles = {
  runjia_chuzhou: {
    title: '合并地域模式',
    description: '读取“收货地区”并在服务器拆分省、市、区；“收货地址”不作为默认来源。金额来源为“货品成交总价”，按行计算。'
  },
  jingfa_chenzhou: {
    title: '结构化地域模式',
    description: '服务器组合“收件人省份 / 城市 / 区县”识别地域；“收件人详细地址”默认忽略，不参与地域识别或写入正式数据。金额来源为“买家实付”，按订单或包裹计算一次。'
  }
} satisfies Record<WarehouseOutboundImportSettings['templateType'], { title: string; description: string }>;

const sourceColumnsByTemplate: Record<WarehouseOutboundImportSettings['templateType'], string[]> = {
  runjia_chuzhou: ['出库单编号', '子单原始单号', '原始单号', '仓库', '店铺', '商家编码', '货品编号', '货品名称', '规格名称', '货品数量', '货品成交总价', '收件人', '收货地区', '收货地址', '物流单号', '付款时间', '发货时间'],
  jingfa_chenzhou: ['推单单号', '平台子单号', '序号', '店铺', '平台订单号', '客服备注', '付款时间', '发货时间', '买家实付', '快递单号', '收件人姓名', '收件人电话', '收件人省份', '收件人城市', '收件人区县', '收件人详细地址', '货品编号', '规格名称', '货品数量']
};

const settingsByTemplate: Record<WarehouseOutboundImportSettings['templateType'], WarehouseOutboundImportSettings> = {
  runjia_chuzhou: {
    templateType: 'runjia_chuzhou',
    sheetName: '原档',
    fields: {
      sourceDocumentNo: '出库单编号',
      sourceSubOrderNo: '子单原始单号',
      shopName: '店铺',
      skuCode: '货品编号',
      productName: '货品名称',
      quantity: '货品数量',
      orderNo: '原始单号',
      expressNo: '物流单号',
      paidAt: '付款时间',
      shippedAt: '发货时间',
      salesAmount: '货品成交总价',
      shippingAddress: '收货地区',
      shippingProvince: '',
      shippingCity: '',
      shippingDistrict: ''
    }
  },
  jingfa_chenzhou: {
    templateType: 'jingfa_chenzhou',
    sheetName: '原档',
    fields: {
      sourceDocumentNo: '推单单号',
      sourceSubOrderNo: '平台子单号',
      shopName: '店铺',
      skuCode: '货品编号',
      productName: '规格名称',
      quantity: '货品数量',
      orderNo: '平台订单号',
      expressNo: '快递单号',
      paidAt: '付款时间',
      shippedAt: '发货时间',
      salesAmount: '买家实付',
      shippingAddress: '',
      shippingProvince: '收件人省份',
      shippingCity: '收件人城市',
      shippingDistrict: '收件人区县'
    }
  }
};

function defaultSettings(warehouse: WarehouseRecord) {
  if (warehouse.outboundImportSettings) {
    const stored = structuredClone(warehouse.outboundImportSettings);
    const preset = settingsByTemplate[stored.templateType];
    const hasStoredRegion = regionFieldKeys.some((key) => Boolean(stored.fields[key]?.trim()));
    return {
      ...stored,
      fields: Object.fromEntries(fieldDefinitions.map((field) => [
        field.key,
        stored.fields[field.key] ?? (!hasStoredRegion ? preset.fields[field.key] : '')
      ])) as WarehouseOutboundImportSettings['fields']
    };
  }
  const templateType = /湖南|郴州|景发/.test(warehouse.name) ? 'jingfa_chenzhou' : 'runjia_chuzhou';
  return structuredClone(settingsByTemplate[templateType]);
}

export function WarehouseImportSettingsModal({
  canManage,
  onClose,
  onSaved,
  warehouse
}: {
  canManage: boolean;
  onClose: () => void;
  onSaved: (warehouse: WarehouseRecord) => void;
  warehouse: WarehouseRecord | null;
}) {
  const [settings, setSettings] = useState<WarehouseOutboundImportSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [customColumnName, setCustomColumnName] = useState('');
  const [knownCustomColumns, setKnownCustomColumns] = useState<string[]>([]);

  useEffect(() => {
    const nextSettings = warehouse ? defaultSettings(warehouse) : null;
    setSettings(nextSettings);
    const presetColumns = new Set(nextSettings ? sourceColumnsByTemplate[nextSettings.templateType] : []);
    setKnownCustomColumns(nextSettings
      ? Object.values(nextSettings.fields).filter((column) => column && !presetColumns.has(column))
      : []);
    setCustomColumnName('');
    setMessage(null);
  }, [warehouse]);

  const validationMessage = useMemo(() => {
    if (!settings) return null;
    const missing = fieldDefinitions.filter((field) => field.required && !settings.fields[field.key].trim());
    if (missing.length > 0) return `请完成必填匹配：${missing.map((field) => field.label).join('、')}。`;
    if (!regionFieldKeys.some((key) => settings.fields[key].trim())) return '请匹配合并地域列，或至少匹配省、市、区中的一个字段。';
    const configured = fieldDefinitions.map((field) => settings.fields[field.key].trim()).filter(Boolean);
    if (new Set(configured).size !== configured.length) return '同一个表格字段不能重复匹配到多个系统字段。';
    if (!settings.sheetName.trim()) return '请填写工作表名称。';
    return null;
  }, [settings]);

  function applyPreset(templateType: string) {
    if (templateType !== 'runjia_chuzhou' && templateType !== 'jingfa_chenzhou') return;
    setSettings((current) => current
      ? {
          ...current,
          templateType,
          sheetName: settingsByTemplate[templateType].sheetName,
          fields: structuredClone(settingsByTemplate[templateType].fields)
        }
      : current);
    setMessage(null);
  }

  function availableSourceColumns(current: WarehouseOutboundImportSettings) {
    return Array.from(new Set([
      ...sourceColumnsByTemplate[current.templateType],
      ...knownCustomColumns,
      ...Object.values(current.fields).filter(Boolean)
    ]));
  }

  function fieldOptions(field: FieldDefinition, current: WarehouseOutboundImportSettings) {
    const selectedByOtherFields = new Set(
      fieldDefinitions
        .filter((candidate) => candidate.key !== field.key)
        .map((candidate) => current.fields[candidate.key])
        .filter(Boolean)
    );
    const options = availableSourceColumns(current).map((column) => ({
      disabled: selectedByOtherFields.has(column),
      label: column,
      value: column
    }));
    return field.required ? options : [{ label: '不读取此列', value: '' }, ...options];
  }

  function addCustomSourceColumn() {
    const column = customColumnName.trim();
    if (!column) {
      setMessage('请先填写要补充的仓库表格列名。');
      return;
    }
    if (column.length > 120) {
      setMessage('仓库表格列名不能超过 120 个字符。');
      return;
    }
    setKnownCustomColumns((current) => current.includes(column) ? current : [...current, column]);
    setCustomColumnName('');
    setMessage(null);
  }

  function changeField(key: WarehouseOutboundImportFieldKey, value: string) {
    setSettings((current) => current ? { ...current, fields: { ...current.fields, [key]: value } } : current);
    setMessage(null);
  }

  async function save() {
    if (!warehouse || !settings || validationMessage) {
      setMessage(validationMessage ?? '导入字段设置不完整。');
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const response = await updateWarehouse(warehouse.id, {
        outboundImportSettings: {
          ...settings,
          sheetName: settings.sheetName.trim(),
          fields: Object.fromEntries(
            Object.entries(settings.fields).map(([key, value]) => [key, value.trim()])
          ) as WarehouseOutboundImportSettings['fields']
        }
      });
      onSaved(response.data);
    } catch (error) {
      setMessage(appApiErrorMessage(error, '仓库导入字段设置保存失败，请稍后重试。'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      description="把该仓库导出表中的列名匹配到系统字段；保存后，下次检查文件会自动使用此配置。"
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      open={Boolean(warehouse)}
      size="workspace"
      title={warehouse ? `${warehouse.name} · 出库导入设置` : '出库导入设置'}
    >
      {warehouse && settings ? (
        <div className="core-page__modal-shell core-page__warehouse-import-settings">
          <div className="core-page__modal-header">
            <div>
              <h2>{warehouse.name} · 出库导入设置</h2>
              <span className="ds-value ds-value--muted">不同仓库可以使用不同列名；系统字段及业务含义保持一致。</span>
            </div>
            <StatusBadge label={warehouse.outboundImportSettings ? '已配置' : '使用推荐值'} status={warehouse.outboundImportSettings ? 'active' : 'pending'} size="sm" />
          </div>
          <div className="core-page__modal-body ds-scrollarea">
            <div className="core-page__write-grid">
              <label className="core-page__write-field">
                <span>列名预设</span>
                <Select
                  ariaLabel="列名预设"
                  disabled={!canManage}
                  onValueChange={applyPreset}
                  options={templateOptions}
                  value={settings.templateType}
                />
              </label>
              <FormField
                className="core-page__write-field"
                error={!settings.sheetName.trim() ? '工作表名称必填。' : undefined}
                label="工作表名称"
                required
              >
                <Input
                  disabled={!canManage}
                  onChange={(event) => setSettings({ ...settings, sheetName: event.target.value })}
                  value={settings.sheetName}
                />
              </FormField>
            </div>
            <FeedbackNotice tone="info" title={templateProfiles[settings.templateType].title}>
              {templateProfiles[settings.templateType].description}
            </FeedbackNotice>
            {canManage ? (
              <div className="core-page__source-column-setup">
                <FormField label="补充仓库表格列名">
                  <Input
                    onChange={(event) => setCustomColumnName(event.target.value)}
                    placeholder="预设中没有时，在这里添加一次"
                    value={customColumnName}
                  />
                </FormField>
                <Button disabled={!customColumnName.trim()} onClick={addCustomSourceColumn} variant="secondary">
                  添加到下拉选单
                </Button>
                <span className="ds-value ds-value--muted">添加后，下方字段仍通过下拉选单完成匹配。</span>
              </div>
            ) : null}
            <div className="core-page__field-mapping" role="table" aria-label="仓库导入字段匹配">
              <div className="core-page__field-mapping-head" role="row">
                <span role="columnheader">系统字段</span>
                <span role="columnheader">仓库表格列名</span>
                <span role="columnheader">用途</span>
              </div>
              {fieldDefinitions.map((field) => (
                <div className="core-page__field-mapping-row" key={field.key} role="row">
                  <span className="core-page__field-mapping-label" role="cell">
                    {field.label}
                    {field.required ? <em>必填</em> : <small>可选</small>}
                  </span>
                  <span role="cell">
                    <FormField
                      error={field.required && !settings.fields[field.key].trim() ? `${field.label}对应列名必填。` : undefined}
                      label={`${field.label}对应列名`}
                      required={field.required}
                    >
                      <Select
                        ariaLabel={`${field.label}对应列名`}
                        disabled={!canManage}
                        onValueChange={(value) => changeField(field.key, value)}
                        options={fieldOptions(field, settings)}
                        value={settings.fields[field.key]}
                      />
                    </FormField>
                  </span>
                  <span className="ds-value ds-value--muted" role="cell">{field.description}</span>
                </div>
              ))}
            </div>
            <div className="core-page__ignored-source-columns" aria-live="polite">
              <strong>自动不读取的仓库列</strong>
              <span className="ds-value ds-value--muted">
                {availableSourceColumns(settings)
                  .filter((column) => !Object.values(settings.fields).includes(column))
                  .join('、') || '无；当前预设中的所有列都会读取。'} 未分配给任何系统字段的列会自动忽略。
              </span>
            </div>
            {validationMessage && canManage ? <FeedbackNotice tone="warning">{validationMessage}</FeedbackNotice> : null}
            {message ? <FeedbackNotice tone="error">{message}</FeedbackNotice> : null}
            {!canManage ? <FeedbackNotice tone="info">当前账号可查看设置，但没有仓库管理权限，不能修改。</FeedbackNotice> : null}
          </div>
          <div className="core-page__modal-footer">
            <Button disabled={saving} onClick={onClose} variant="secondary">关闭</Button>
            {canManage ? (
              <Button disabled={Boolean(validationMessage)} loading={saving} loadingLabel="正在保存" onClick={() => void save()} variant="primary">
                保存出库导入设置
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
